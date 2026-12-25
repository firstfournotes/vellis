import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcBlock,
	setIpcCapture,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Requirement #76 stage 2 (the terminal's file links, OSC 8, Open in Terminal, the terminal of an ssh root) —
 * AC-76-36, the device gate (docs/requirements/req-76.md「ステージ2 の見直し」振る舞い 1〜11).
 *
 * A webdriver build on a real, unlocked screen. The spec itself:
 *  - opens terminals: in a local root's window every terminal is a tmux session since 要件111 (契約9: no tmux-less
 *    terminal tab is made there any more) — File ▸ New Session… (the menu's own event `menu_new_session`) opens the
 *    Sessions panel's kind menu and Terminal is chosen by webdriver (契約7: no name asked, the default name), and Open
 *    in Terminal (the tree row's context menu, opened by a `contextmenu` event and pressed by webdriver) makes a
 *    Terminal session in that folder (契約8); both open a tmux tab (TerminalView, `tmux_open`). In an ssh root's
 *    window Open in Terminal still opens a terminal tab whose login shell runs `ssh -t` (`terminal_spawn`; 要件111
 *    ステージ2 turns it into the machine's tmux),
 *  - types into them through the same command the keyboard goes through (`terminal_write`, the session id read
 *    from the `tmux_open` / `terminal_spawn` answer): `printf` prints the paths, the line-numbered paths and an
 *    OSC 8 hyperlink,
 *  - reads the terminal's rows from the DOM (the WebGL context is refused to the page for this run, so xterm.js
 *    falls back to its DOM renderer — the app's own `catch` — and the rows are text; 判断の記録 1), finds the
 *    link's characters with a Range and
 *  - sends a REAL Command + click there (scripts/gate-device/realinput.swift, pinned to the pid of the build
 *    under test; the hover first, as a person's pointer does: xterm.js picks the link under the pointer on
 *    mousemove and opens it on mouseup). The page's own mousedown record tells whether the click (and the
 *    Command flag) arrived; when it did not, the row is `environment`, never a verdict.
 *
 * `local` (VELLIS_GATE_VARIANT, run-gate-spec.sh req76 local; root = <base>/root of req76-fixtures.sh):
 *  - L1  New Session… ▸ Terminal: `tmux_new_session` with no name (`''`) and `shell`, its answer names the session
 *        (the default name: the root folder's, `root`); a tab titled with that name only (契約11) in front in the
 *        focused group (a new tab, or the empty tab the window starts with taken over under the same id — both count,
 *        see openedTerminalTab); a new `tmux_open` session; the shell's `pwd -P` is the root
 *  - L2  a click WITHOUT Command on a path link opens nothing (no tab, no window, no alert, no open command)
 *  - L3  `docs/guide.md:12` (relative Markdown with a line): a new tab in the terminal's group right of the
 *        terminal tab, in front, the terminal tab kept; the rendered face (an `h1`, no Raw Source, no code face);
 *        from the top (nothing scrolled — a Markdown file ignores the line, 振る舞い 5)
 *  - L4  `<root>/docs/abs.md` (absolute Markdown): the same, rendered
 *  - L5  `src/a.ts:140:5`: a new tab, the code face, the cursor at line 140 column 5 and line 140 on screen
 *  - L6  `./docs/guide.md` while guide.md is open: no new tab, the guide.md tab comes to the front
 *  - L7  `src/a.ts:20` while a.ts is open: no new tab, the a.ts tab in front, the cursor jumps to line 20 (seen)
 *  - L8  `./sub/deep` (a folder): no tab, no window, no alert; the Explorer shows and selects that row; the
 *        terminal tab stays in front
 *  - L9  `docs/missing.md`: exactly one alert with the requirement #60 text (`File or folder not found`), no tab,
 *        the terminal's text unchanged (the pane's rows; tmux's own status line — its clock — is not the terminal's
 *        text and is kept as a fact)
 *  - L10 an OSC 8 hyperlink (`file://<root>/src/b.ts#L12`, shown as `open-b12`): b.ts opens at line 12
 *  - L11 a tmux tab of a session made outside Vellis: a session on the THROWAWAY tmux server (TMUX_TMPDIR under the
 *        base, the spec's `tmux -S`), opened from its row in the Sessions panel; the app's client is attached to that
 *        server; after `cd sub` in the pane, `deep/inner.md` opens <root>/sub/deep/inner.md (the pane's current
 *        folder is the base: from the root the file would not exist), rendered; `tmux_pane_path` answered the sub
 *        folder
 *  - L12 Open in Terminal on the `docs` row: the item is there and enabled; `tmux_new_session` got that folder with
 *        no name and `shell` (契約8), its answer names the session `docs` (the folder's name); a tab titled `docs`
 *        right of the tab in front, `tmux_open` answered; the shell's `pwd -P` is <root>/docs
 *  - L13 `<base>/out/outside.md` (outside the root): one more window (AX standard windows), `new_window` once
 *        with that file and its folder as the root; this window's tabs and its tab in front unchanged
 *        (last: the new window would cover this one for the real clicks)
 *
 * `ssh` (run-gate-spec.sh req76 ssh; the root is the disposable sshd's `ssh://vellis-e2e<dir>/root`):
 *  - (S1, the File menu's tmux-less terminal on the ssh root, is gone with its menu item: 要件111 契約7・9 / (e). New Session… on an ssh
 *    root makes the machine's tmux session — 要件108・要件111 ステージ2 —, not a terminal tab; not judged here)
 *  - (S3・S2・S4, the `ssh -t` terminal that Open in Terminal made on the ssh root, are gone with it: 要件111 ステージ2 契約19 makes
 *    the machine's tmux session instead. They are judged in tests/e2e/specs/req111-stage2-gate.e2e.ts G2・G6 — see the note at
 *    the variant's its)
 *  - S5  the real ~/.ssh/known_hosts and ~/.ssh/config were not written (their size and mtime are unchanged)
 *
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/req76-report.jsonl` (`pass`; a line without `pass` is a
 * fact; `gate: "environment"` = the environment stopped that gate, not the product). The last `it` fails when
 * any judgement failed, any gate was stopped by the environment or any gate was never judged, so the wdio exit
 * status is the verdict — an environment stop is never green.
 *
 * The user's environment (判断の記録 2〜4): no tmux command here runs without `-S <throwaway socket>`, and the
 * app's tmux client finds the same throwaway server through TMUX_TMPDIR (run-gate-spec.sh sets it and drops
 * TMUX / TMUX_PANE) — the sessions New Session… and Open in Terminal make are made there too, and a gate that
 * would make one without TMUX_TMPDIR under the base stops as `environment`; `after` kills that server (with them). The ssh terminal runs the wrapper ssh with the disposable
 * `-F` config (req76-fixtures.sh: the throwaway home's .zprofile / .bash_profile); the account's login shell
 * must be zsh or bash for that, otherwise the ssh gates stop as `environment`. Nothing opens a browser: no
 * http(s) link is clicked.
 *
 * Build and run (from the repository root):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate76
 *   xcrun swiftc -O scripts/gate-device/axtool.swift    -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput     # Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate76 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> VELLIS_GATE_REALINPUT=<out>/realinput
 *   scripts/gate-device/req76-gate.sh all        # local, then ssh (the driver starts and removes the sshd)
 *   scripts/gate-device/req76-gate.sh local
 *   scripts/gate-device/req76-gate.sh ssh
 *   scripts/gate-device/req76-gate.sh tui        # Issue #978: the G gates, described at their `describe` at the end of
 *                                                #   this file (`all` runs them between local and ssh; their http(s)
 *                                                #   links never reach a browser: the opener is blocked for that run)
 * Optional, for a machine where another application's window covers the test app's (Issue #978, the trial's
 * machine). Both are preparation: neither judges anything, and without them the run is what it was.
 *   VELLIS_GATE_WINDOW_AT="x,y" | "x,y,w,h"       the gate moves its OWN window there before the calibration click
 *                                                 (placeWindow below: one fact row `window_placed`, or one
 *                                                 `environment` row and no real input in that run — never green)
 *   VELLIS_GATE_IGNORE_OVERLAY_OWNERS="ChatGPT"   realinput looks past those applications' windows above the normal
 *                                                 window level when it decides the topmost window at a click's
 *                                                 point (a click-through overlay); the windows it looked past are
 *                                                 in every click's facts (`ignored_overlays`: the `calibration`
 *                                                 row's attempts, the `real click sent` rows)
 * Runs only under those scripts (VELLIS_GATE_DEVICE=1). Not run on a device when written (2026-12-09): the
 * red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'local';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ76_BASE ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';
const sshRootDir = process.env.VELLIS_E2E_SSH_ROOT ?? '';
const sshUri = process.env.VELLIS_E2E_SSH_URI ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const REPORT = 'req76-report.jsonl';

const localRoot = base ? path.join(base, 'root') : '';
const probeDir = base ? path.join(base, 'probe') : '';
const fileUri = (abs: string) => `file://${abs}`;
/** One word for the shell: single quotes, a `'` as `'\''`. */
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const pause = (ms: number) => browser.pause(ms);

/** The words of the product (src/lib/go-to-path.ts GO_TO_NOT_FOUND_MESSAGE, src/lib/context-menu.ts). */
const NOT_FOUND = 'File or folder not found';
const OPEN_IN_TERMINAL = 'Open in Terminal';
/** The empty tab's title (src/lib/layout/tab-content.ts EMPTY_TAB_TITLE). */
const EMPTY_TAB_TITLE = 'New Tab';
/** File ▸ New Session… (src/lib/layout/tab-menu.ts MENU_NEW_SESSION_EVENT) and its kind (src/lib/tmux-panel.ts TMUX_LAUNCH_LABELS). */
const NEW_SESSION_EVENT = 'menu_new_session';
const TERMINAL_KIND = 'Terminal';
/** The Sessions panel's kind menu and its items (src/components/SessionsPanel.svelte). */
const LAUNCH_MENU = '.sessions-menu-launch[role="menu"]';
const LAUNCH_ITEM = `${LAUNCH_MENU} button.sessions-menu-item[role="menuitem"]`;
/** The prompt of the throwaway home's shell settings (req76-fixtures.sh). */
const PROMPT = 'g76$';
const TMUX_SESSION = 'req76gate';
const OPEN_CMDS = ['open_document', 'open_binary_document'];
const CAPTURE = ['tmux_new_session', 'tmux_open', 'terminal_spawn', 'tmux_pane_path', 'new_window', ...OPEN_CMDS];

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, variant: VARIANT, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, variant: VARIANT, item, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`), the `it` ends. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
/** A product judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

// --- the tools (pid-pinned child processes, as req83) -------------------------------------------

function tool(exe: string, args: string[]): Record<string, unknown>[] {
	let out: string;
	try {
		out = execFileSync(exe, args, {
			encoding: 'utf8',
			timeout: 30_000,
			env: { ...process.env, AXTOOL_EXPECT_EXE: bin, REALINPUT_EXPECT_EXE: bin },
		});
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		throw new Error(`${path.basename(exe)} ${args.join(' ')} failed: ${err.stderr?.trim() || err.message}`);
	}
	return out
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}
const ax = (args: string[]) => tool(axtool, args);
const ri = (args: string[]) => tool(realinput, args);

function appPid(): number {
	const pids = ax(['pids-of-exe', bin]).map((r) => r.pid as number);
	if (pids.length !== 1) throw new Error(`expected one app process of ${bin}, found ${JSON.stringify(pids)}`);
	return pids[0]!;
}

/** The app's standard windows by AX. */
function standardWindows(pid: number): Array<Record<string, unknown>> {
	try {
		return ax(['axwins', String(pid)]).filter((w) => w.subrole === 'AXStandardWindow');
	} catch {
		return [];
	}
}

function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}

interface FrontInfo {
	ok: boolean;
	frontmost: boolean;
	focused_window: { title: string } | null;
}

async function ensureFront(gate: string, pid: number): Promise<void> {
	let f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
	if (!f.ok) {
		ax(['raise', String(pid), '0']);
		const deadline = Date.now() + 5_000;
		while (Date.now() < deadline) {
			await pause(200);
			f = ri(['front', String(pid)])[0] as unknown as FrontInfo;
			if (f.ok) break;
		}
	}
	if (!f.ok) environment(gate, 'the app could not be made frontmost with a focused window', { front: f });
}

// --- real input: the screen ---------------------------------------------------------------------

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}
interface Screen {
	pid: number;
	frame: { x: number; y: number; w: number; h: number; number: number };
	dx: number;
	dy: number;
	route: 'pid' | 'hid';
}
let screen: Screen | null = null;
let realInputBlocked: string | null = null;
let lastOwnInput = 0;

function toScreen(clientX: number, clientY: number): { x: number; y: number } {
	if (!screen) throw new Error('screen not calibrated');
	return { x: Math.round(screen.frame.x + screen.dx + clientX), y: Math.round(screen.frame.y + screen.dy + clientY) };
}
function refreshFrame(pid: number): void {
	if (!screen) return;
	const wins = ax(['cgwins', String(pid)]).filter((w) => w.onscreen === true);
	const w = wins.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
	if (w) screen.frame = { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, number: w.number as number };
}

interface MouseRec {
	type: string;
	clientX: number;
	clientY: number;
	meta: boolean;
	target: string;
	/** The target is inside an xterm.js terminal (`.xterm`). */
	inXterm: boolean;
}
async function installMouseHook(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate76mouse?: MouseRec[] };
		if (w.__gate76mouse) return;
		const list: MouseRec[] = [];
		w.__gate76mouse = list;
		const describe = (t: EventTarget | null) => (t instanceof Element ? `${t.tagName.toLowerCase()}.${(t.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}` : String(t));
		for (const type of ['mousedown', 'mouseup'] as const) {
			window.addEventListener(type, (e) => list.push({ type, clientX: e.clientX, clientY: e.clientY, meta: e.metaKey, target: describe(e.target), inXterm: e.target instanceof Element && e.target.closest('.xterm') !== null }), true);
		}
	});
}
async function mouseRecs(): Promise<MouseRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate76mouse?: MouseRec[] }).__gate76mouse ?? [])) as MouseRec[]);
}

async function rectOf(selector: string): Promise<Rect | null> {
	return browser.execute((s) => {
		const el = document.querySelector(s);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	}, selector);
}

// --- the window's place (optional: VELLIS_GATE_WINDOW_AT) ------------------------------------------

/**
 * Where the test app's window goes before anything is clicked, when the run asks for it:
 * `VELLIS_GATE_WINDOW_AT="x,y"` (the size kept) or `"x,y,w,h"` — the global coordinates of AX and of the window
 * list (points; 0,0 = the top-left corner of the main display, so a display above or left of it has negative
 * ones; `axtool axwins <pid>` prints a window's). Not set, or empty: nothing of this section runs.
 * Why (Issue #978, the trial's machine): a real click on the HID route goes to the topmost window at its point,
 * and another application's window covered the main display above every normal window, so realinput refused every
 * click and every gate stopped as `environment`. That application is the user's: the gate never moves, hides or
 * closes it. It moves its OWN window (axtool `setframe`, pinned to the pid and the executable of the build under
 * test) to a display where nothing covers it.
 */
const WINDOW_AT = (process.env.VELLIS_GATE_WINDOW_AT ?? '').trim();

interface Frame {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** VELLIS_GATE_WINDOW_AT's text as numbers: `x,y` or `x,y,w,h` (w and h above 0); null when it is neither. */
function parseWindowAt(text: string): { x: number; y: number; w: number | null; h: number | null } | null {
	const parts = text.split(',').map((p) => p.trim());
	if ((parts.length !== 2 && parts.length !== 4) || !parts.every((p) => /^-?\d+(\.\d+)?$/.test(p))) return null;
	const n = parts.map(Number);
	const sized = n.length === 4;
	if (sized && !(n[2]! > 0 && n[3]! > 0)) return null;
	return { x: n[0]!, y: n[1]!, w: sized ? n[2]! : null, h: sized ? n[3]! : null };
}

/** x, y, w, h of a row of axtool (`axwins`, `cgwins`); null when there is no row or one of them is not a number. */
function frameOf(row: Record<string, unknown> | undefined): Frame | null {
	if (!row) return null;
	const f: Frame = { x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h) };
	return [f.x, f.y, f.w, f.h].every((v) => Number.isFinite(v)) ? f : null;
}

/** The same frame within 1 pt on every side. */
function sameFrame(a: Frame | null, b: Frame): boolean {
	return a !== null && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
}

/**
 * The displays' frames in the same coordinates. NSScreen, read through `osascript -l JavaScript` — a read of this
 * process's own view of the screens, nothing is sent to any application (no System Events). NSScreen's y grows
 * upward from the bottom of the main display (screens[0]), so it is turned over here. Null when it cannot be read.
 */
function displayFrames(): Frame[] | null {
	const script =
		'ObjC.import("AppKit"); var s = $.NSScreen.screens, out = []; ' +
		'var top = s.count > 0 ? s.objectAtIndex(0).frame.size.height : 0; ' +
		'for (var i = 0; i < s.count; i++) { var f = s.objectAtIndex(i).frame; ' +
		'out.push({ x: f.origin.x, y: top - f.origin.y - f.size.height, w: f.size.width, h: f.size.height }); } ' +
		'JSON.stringify(out)';
	try {
		const out = execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8', timeout: 15_000 });
		const list = (JSON.parse(out) as Array<Record<string, unknown>>).map((d) => frameOf(d));
		return list.length > 0 && list.every((d) => d !== null) ? (list as Frame[]) : null;
	} catch {
		return null;
	}
}

/** How much of `f` (0〜1) lies on the displays. */
function shareOnDisplays(f: Frame, displays: Frame[]): number {
	const area = f.w * f.h;
	if (!(area > 0)) return 0;
	let covered = 0;
	for (const d of displays) {
		const w = Math.min(f.x + f.w, d.x + d.w) - Math.max(f.x, d.x);
		const h = Math.min(f.y + f.h, d.y + d.h) - Math.max(f.y, d.y);
		if (w > 0 && h > 0) covered += w * h;
	}
	return Math.min(1, covered / area);
}

/** The app's largest on-screen window in the window list — the one calibrate and refreshFrame take. */
function largestOnScreen(pid: number): Record<string, unknown> | undefined {
	return ax(['cgwins', String(pid)])
		.filter((w) => w.onscreen === true)
		.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
}

/**
 * Put the test app's AX window 0 where VELLIS_GATE_WINDOW_AT asks, before anything is clicked. True = go on to the
 * calibration — also when nothing was asked: then nothing is done, read or written. Never throws; judges nothing.
 * The window counts as placed when
 *  (1) the whole frame asked for lies on the displays — checked BEFORE the move: a point outside every display is
 *      clamped by the window server, so a real click sent there would land on whatever is at the clamped point
 *      (somebody else's window, the menu bar); a place that is not on a display is refused and nothing moves,
 *  (2) AX reads the frame asked for back within 1 pt (set up to three times, as lib.sh's set_frame: the first AX
 *      resize of a fresh window sometimes keeps the old width), and
 *  (3) the window list shows the app's largest on-screen window at that frame — what calibrate and refreshFrame
 *      read next, so `screen.frame` is the place after the move.
 * Then one fact row `window_placed` (what was asked, the frame before, the frame placed, the displays).
 * Otherwise the window is not where the run asked: one `environment` row (`for: "window_placed"`) that the verdict
 * counts (never green), no real input is sent in this run — every gate that needs a real click stops as
 * `environment` — and the calibration click is not sent either.
 */
async function placeWindow(pid: number): Promise<boolean> {
	if (!WINDOW_AT) return true;
	const stop = (reason: string, extra: Record<string, unknown> = {}): boolean => {
		realInputBlocked = `the test app’s window was not placed where VELLIS_GATE_WINDOW_AT asked — ${reason}`;
		environments.push(`window_placed: ${reason}`);
		report(REPORT, { gate: 'environment', for: 'window_placed', variant: VARIANT, reason, asked_text: WINDOW_AT, pid, ...extra });
		return false;
	};
	try {
		const asked = parseWindowAt(WINDOW_AT);
		if (!asked) return stop('VELLIS_GATE_WINDOW_AT is neither `x,y` nor `x,y,w,h` (numbers; w and h above 0); the window was not moved');
		const before = frameOf(ax(['axwins', String(pid)])[0]);
		if (!before) return stop('the test app has no AX window 0 to move');
		const target: Frame = { x: asked.x, y: asked.y, w: asked.w ?? before.w, h: asked.h ?? before.h };
		const displays = displayFrames();
		if (!displays) {
			return stop('the displays could not be read (osascript, NSScreen), so whether the place is on a display cannot be told; the window was not moved', { target, before });
		}
		const share = shareOnDisplays(target, displays);
		if (share < 0.999) {
			return stop(
				`the place asked for is not on the displays in whole (${Math.floor(share * 100)} % of the window would be): a real click at a point outside every display is clamped by the window server and would land on something else; the window was not moved`,
				{ target, before, displays },
			);
		}
		const args = ['setframe', String(pid), '0', String(asked.x), String(asked.y), ...(asked.w !== null && asked.h !== null ? [String(asked.w), String(asked.h)] : [])];
		const attempts: Array<{ set: unknown; read: Frame | null }> = [];
		let placed: Frame | null = null;
		for (let i = 0; i < 3 && !sameFrame(placed, target); i++) {
			const set = ax(args)[0];
			await pause(500);
			placed = frameOf(ax(['axwins', String(pid)])[0]);
			attempts.push({ set, read: placed });
		}
		if (!sameFrame(placed, target)) {
			return stop('AX did not put the window there (the frame read back is not the one asked for)', { target, before, attempts, displays });
		}
		const listed = await waitFor(async () => largestOnScreen(pid), (w) => sameFrame(frameOf(w), target), 5_000);
		if (!listed.ok) {
			return stop('the window list does not show the app’s largest on-screen window at the frame AX reads, so the calibration would measure another place', { target, before, attempts, window_list: listed.value ?? null, displays });
		}
		report(REPORT, { gate: 'window_placed', variant: VARIANT, pid, asked_text: WINDOW_AT, target, before, placed, window: listed.value, attempts, displays });
		return true;
	} catch (e) {
		return stop(`placing the window failed: ${String(e)}`);
	}
}

/**
 * Find the window and measure the WKWebView's offset in it with one real left click on the status bar (a click
 * there does nothing), as req88 / req83 do. Never throws: when no real input can go out, the reason is kept and
 * every gate that needs a real click stops as `environment`.
 * First, when VELLIS_GATE_WINDOW_AT asks for it, the window is put there (placeWindow): the window is then found
 * and measured at its new place; when it could not be put there, nothing is clicked.
 */
async function calibrate(pid: number): Promise<void> {
	if (!(await placeWindow(pid))) return;
	try {
		await ensureFront('calibration', pid);
	} catch (e) {
		realInputBlocked = String(e);
		return;
	}
	const wins = ax(['cgwins', String(pid)]).filter((w) => w.onscreen === true);
	const w = wins.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
	if (!w) {
		realInputBlocked = 'the test app has no on-screen window';
		report(REPORT, { gate: 'environment', for: 'calibration', variant: VARIANT, reason: realInputBlocked });
		return;
	}
	const inner = await browser.execute(() => ({ innerWidth: window.innerWidth, innerHeight: window.innerHeight }));
	const guess = { dx: Math.round(((w.w as number) - inner.innerWidth) / 2), dy: (w.h as number) - inner.innerHeight };
	screen = { pid, frame: { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, number: w.number as number }, dx: guess.dx, dy: guess.dy, route: 'hid' };
	const bar = await rectOf('footer.status-bar');
	if (!bar) {
		realInputBlocked = 'no status bar for the calibration click';
		report(REPORT, { gate: 'environment', for: 'calibration', variant: VARIANT, reason: realInputBlocked });
		return;
	}
	const client = { x: Math.round(bar.x + bar.width / 2), y: Math.round(bar.y + bar.height / 2) };
	const s = toScreen(client.x, client.y);
	let md: MouseRec | undefined;
	const attempts: Array<{ route: string; facts: unknown }> = [];
	for (const route of ['hid', 'pid'] as const) {
		const before = (await mouseRecs()).length;
		try {
			attempts.push({ route, facts: ri(['click', String(pid), String(s.x), String(s.y), route])[0] });
		} catch (e) {
			attempts.push({ route, facts: String(e) });
			continue;
		}
		lastOwnInput = Date.now();
		await pause(400);
		md = (await mouseRecs()).slice(before).find((m) => m.type === 'mousedown');
		if (md) {
			screen.route = route;
			break;
		}
	}
	if (!md) {
		realInputBlocked = 'the calibration click was not seen by the page on either route';
		report(REPORT, { gate: 'environment', for: 'calibration', variant: VARIANT, reason: realInputBlocked, attempts });
		return;
	}
	const measured = { dx: s.x - screen.frame.x - md.clientX, dy: s.y - screen.frame.y - md.clientY };
	const drift = { dx: measured.dx - guess.dx, dy: measured.dy - guess.dy };
	screen.dx = measured.dx;
	screen.dy = measured.dy;
	report(REPORT, { gate: 'calibration', variant: VARIANT, pid, window: w, inner, guess, measured, drift, mousedown: md, attempts });
	if (Math.abs(drift.dx) > 4 || Math.abs(drift.dy) > 4) {
		realInputBlocked = `the calibration click drifted by ${JSON.stringify(drift)}`;
		report(REPORT, { gate: 'environment', for: 'calibration', variant: VARIANT, reason: realInputBlocked });
	}
}

/** Stop when the user is at the keyboard or the mouse (HID idle short while our own last input is old). */
function userIdleCheck(gate: string): void {
	let idle = Number.POSITIVE_INFINITY;
	try {
		idle = Number(ri(['idle'])[0]?.idle_seconds ?? Number.POSITIVE_INFINITY);
	} catch {
		return;
	}
	if (idle < 2 && Date.now() - lastOwnInput > 4_000) {
		environment(gate, `the user was at the keyboard or the mouse (HID idle ${idle.toFixed(1)} s); no real input was sent`);
	}
}

interface RealClick {
	screen: { x: number; y: number };
	down: MouseRec | undefined;
	facts: unknown;
}

/**
 * A real left click at a viewport point of the terminal of tab `tabId`, with `mods` (`cmd` or none). The pointer
 * first rests on an empty corner of the terminal, then on the point (xterm.js finds the link under the pointer on
 * mousemove), then the click. The page's mousedown must arrive on the terminal with the Command flag as asked;
 * otherwise the click is the environment's failure, not the product's.
 */
async function realClick(gate: string, pid: number, tabId: string, client: { x: number; y: number }, mods: string[]): Promise<RealClick> {
	if (realInputBlocked) environment(gate, `no real input in this run: ${realInputBlocked}`);
	if (screenLocked()) environment(gate, 'the screen is locked (CGSSessionScreenIsLocked)');
	await ensureFront(gate, pid);
	refreshFrame(pid);
	userIdleCheck(gate);
	const route = screen!.route;
	const panel = await terminalRect(tabId);
	if (!panel) environment(gate, `the terminal of tab ${tabId} is not on screen`);
	const away = toScreen(Math.round(panel.x + panel.width - 14), Math.round(panel.y + panel.height - 14));
	const s = toScreen(client.x, client.y);
	let facts: unknown;
	const before = (await mouseRecs()).length;
	try {
		ri(['move', String(pid), String(away.x), String(away.y), route]);
		await pause(200);
		ri(['move', String(pid), String(s.x), String(s.y), route]);
		await pause(700);
		facts = ri(['click', String(pid), String(s.x), String(s.y), ...mods, route])[0];
	} catch (e) {
		environment(gate, `realinput refused the click: ${String(e)}`, { screen: s, client });
	}
	lastOwnInput = Date.now();
	await pause(300);
	const down = (await mouseRecs()).slice(before).find((m) => m.type === 'mousedown');
	const click: RealClick = { screen: s, down, facts };
	fact(gate, `real click sent (${mods.length ? mods.join('+') + ' + ' : ''}click)`, { client, screen: s, route, down, facts });
	if (!down) environment(gate, 'the page saw no mousedown from the real click', { client, screen: s, facts });
	if (!down.inXterm) environment(gate, `the real click landed on ${down.target}, not on the terminal`, { client, screen: s, down });
	const wantMeta = mods.includes('cmd');
	if (down.meta !== wantMeta) environment(gate, `the click arrived with metaKey=${down.meta}, asked ${wantMeta}`, { down });
	return click;
}

// --- the page: tabs, terminals, faces -------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	selected: boolean;
	group: string;
	focused: boolean;
	index: number;
}
async function tabs(): Promise<TabInfo[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.group[data-group-id] .tab-strip .tab[data-tab-id]')).map((el) => {
			const g = el.closest<HTMLElement>('.group[data-group-id]');
			const strip = el.parentElement;
			return {
				id: el.dataset.tabId ?? '',
				title: (el.querySelector('.tab-title')?.textContent ?? '').trim(),
				selected: el.getAttribute('aria-selected') === 'true',
				group: g?.dataset.groupId ?? '',
				focused: g?.dataset.focused === 'true',
				index: strip ? Array.from(strip.children).indexOf(el) : -1,
			};
		}),
	);
}
const frontTab = (list: TabInfo[]) => list.find((t) => t.focused && t.selected) ?? null;

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}

/**
 * The first tab not in `before` (within `timeout`), or null. For a document opened from a terminal's link: the tab
 * in front is then the terminal, which is never replaced (req-76.md 契約1「置き換えてよいか=いいえ」), so it is a
 * new tab. Terminals are found by openedTerminalTab (an empty tab in front is replaced in place).
 */
async function newTab(before: TabInfo[], timeout: number): Promise<TabInfo | null> {
	const ids = new Set(before.map((t) => t.id));
	const r = await waitFor(tabs, (list) => list.some((t) => !ids.has(t.id)), timeout);
	return r.value.find((t) => !ids.has(t.id)) ?? null;
}

async function activateTab(id: string): Promise<boolean> {
	await browser.execute((tid) => {
		document.querySelector<HTMLElement>(`.tab-strip .tab[data-tab-id="${tid}"]`)?.click();
	}, id);
	const r = await waitFor(tabs, (list) => frontTab(list)?.id === id, 5_000);
	return r.ok;
}

async function terminalRect(tabId: string): Promise<Rect | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-screen`);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
	}, tabId);
}

/** The terminal's rows as text (the DOM renderer); null when there are no DOM rows (WebGL, or not drawn). */
async function rows(tabId: string): Promise<string[] | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
		if (!el) return null;
		return Array.from(el.children).map((r) => (r.textContent ?? '').replace(/ /g, ' ').replace(/\s+$/, ''));
	}, tabId);
}
async function renderer(tabId: string): Promise<{ domRows: boolean; canvases: number }> {
	return browser.execute((tid) => {
		const panel = document.querySelector(`.tab-panel[data-tab-id="${tid}"]`);
		return { domRows: !!panel?.querySelector('.xterm-rows'), canvases: panel?.querySelectorAll('canvas').length ?? 0 };
	}, tabId);
}

async function waitRows(tabId: string, ok: (rs: string[]) => boolean, timeout: number): Promise<{ rows: string[] | null; ok: boolean }> {
	const r = await waitFor(() => rows(tabId), (rs) => rs !== null && ok(rs), timeout);
	return { rows: r.value, ok: r.ok };
}
const hasPrompt = (rs: string[]) => rs.some((r) => r.startsWith(PROMPT));

/** Type `line` + Return into terminal session `sid` (the bytes go where the keyboard's go: `terminal_write`). */
async function typeLine(gate: string, sid: number, line: string): Promise<void> {
	const r = await invokeFromPage('terminal_write', { id: sid, data: Array.from(Buffer.from(`${line}\r`, 'utf8')) });
	if (!r.ok) throw new Error(`${gate}: terminal_write failed: ${r.error}`);
}

/** The clear-screen the prompt line is wiped with before the output (no terminfo needed: tmux panes too). */
const CLEAR = `printf '\\033[H\\033[2J'`;

interface Pwd {
	file: string | null;
	screen: string | null;
	remote: boolean | null;
	rows: string[] | null;
}
/** The shell's `pwd -P`, written to a probe file and printed; `$SSH_CONNECTION` tells a remote shell. */
async function probePwd(tabId: string, sid: number, name: string, timeout = 20_000): Promise<Pwd> {
	const file = path.join(probeDir, `${name}.txt`);
	fs.rmSync(file, { force: true });
	await typeLine(name, sid, `${CLEAR}; pwd -P > ${sq(file)}; printf 'PWD=%s\\nSSHC=%s\\n' "$(pwd -P)" "\${SSH_CONNECTION:+remote}"`);
	const r = await waitRows(tabId, (rs) => rs.some((x) => x.startsWith('SSHC=')) && fs.existsSync(file), timeout);
	const pwdRow = r.rows?.find((x) => x.startsWith('PWD=')) ?? null;
	const sshRow = r.rows?.find((x) => x.startsWith('SSHC=')) ?? null;
	return {
		file: fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null,
		screen: pwdRow ? pwdRow.slice('PWD='.length) : null,
		remote: sshRow === null ? null : sshRow === 'SSHC=remote',
		rows: r.rows,
	};
}

/**
 * The probe says the shell is in `want`: the file holds it exactly, and the screen's `PWD=` row shows it (its
 * start, when a long folder wraps onto the next row).
 */
function pwdIs(p: Pwd, want: string): boolean {
	return p.file === want && p.screen !== null && p.screen.length >= Math.min(want.length, 20) && want.startsWith(p.screen);
}

interface LinkPoint {
	ok: boolean;
	why?: string;
	row?: number;
	text?: string;
	x?: number;
	y?: number;
	char?: Rect;
	rows?: string[];
}
/**
 * Where to click the link `linkText` printed in the row that holds `needle`: the middle of its character
 * `charIndex`, measured with a Range over the row's text nodes (the DOM renderer).
 */
async function linkPoint(tabId: string, needle: string, linkText: string, charIndex = 2): Promise<LinkPoint> {
	return browser.execute(
		(tid, nd, lt, ci) => {
			const rowsEl = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
			if (!rowsEl) return { ok: false, why: 'no DOM rows (.xterm-rows)' };
			const rowEls = Array.from(rowsEl.children) as HTMLElement[];
			const texts = rowEls.map((r) => (r.textContent ?? '').replace(/ /g, ' '));
			for (let r = 0; r < rowEls.length; r++) {
				const text = texts[r]!;
				const at = text.indexOf(nd);
				if (at < 0) continue;
				const target = at + nd.indexOf(lt) + Math.min(ci, lt.length - 1);
				const walker = document.createTreeWalker(rowEls[r]!, NodeFilter.SHOW_TEXT);
				let seen = 0;
				let node: Text | null = null;
				let offset = 0;
				for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
					if (target < seen + n.data.length) {
						node = n;
						offset = target - seen;
						break;
					}
					seen += n.data.length;
				}
				if (!node) return { ok: false, why: 'the character is not in a text node', row: r, text };
				const range = document.createRange();
				range.setStart(node, offset);
				range.setEnd(node, offset + 1);
				const c = range.getBoundingClientRect();
				const rr = rowEls[r]!.getBoundingClientRect();
				if (c.width <= 0) return { ok: false, why: 'the character has no width', row: r, text };
				return { ok: true, row: r, text, x: c.x + c.width / 2, y: rr.y + rr.height / 2, char: { x: c.x, y: c.y, width: c.width, height: c.height } };
			}
			return { ok: false, why: 'the needle is not on screen (wrapped or scrolled away)', rows: texts.map((t) => t.replace(/\s+$/, '')).filter(Boolean) };
		},
		tabId,
		needle,
		linkText,
		charIndex,
	);
}

interface MdFace {
	h1: string[];
	raw: boolean;
	code: boolean;
	maxScroll: number;
	shown: boolean;
}
async function mdFace(tabId: string): Promise<MdFace | null> {
	return browser.execute((tid) => {
		const vm = document.querySelector<HTMLElement>(`.viewer-main[data-tab-id="${tid}"]`);
		if (!vm) return null;
		let maxScroll = 0;
		for (const el of Array.from(vm.querySelectorAll<HTMLElement>('*'))) {
			if (el.scrollHeight > el.clientHeight + 1) maxScroll = Math.max(maxScroll, el.scrollTop);
		}
		const r = vm.getBoundingClientRect();
		return {
			h1: Array.from(vm.querySelectorAll('h1')).map((h) => (h.textContent ?? '').trim()),
			raw: vm.querySelector('[data-testid="raw-source-editor"]') !== null,
			code: vm.querySelector('[data-testid="code-editor"]') !== null,
			maxScroll,
			shown: r.width > 0 && r.height > 0,
		};
	}, tabId);
}

interface CodeFace {
	via: string;
	cursor: { line: number; column: number; lines: number } | null;
	visibleLines: number[];
}
/** The CodeMirror face of tab `tabId`: the cursor (EditorView's state, else the DOM selection) and the lines fully on screen. */
async function codeFace(tabId: string, marker: string): Promise<CodeFace | null> {
	return browser.execute(
		(tid, mk) => {
			const vm = document.querySelector(`.viewer-main[data-tab-id="${tid}"]`);
			const host = vm?.querySelector('[data-testid="code-editor"]');
			if (!host) return null;
			type View = { state: { selection: { main: { head: number } }; doc: { lines: number; lineAt(p: number): { number: number; from: number } } } };
			const content = host.querySelector('.cm-content') as (HTMLElement & { cmTile?: { root?: { view?: View } }; cmView?: { rootView?: { view?: View } } }) | null;
			const view = content?.cmTile?.root?.view ?? content?.cmView?.rootView?.view ?? null;
			const escaped = mk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			const lineRe = new RegExp(escaped + '(\\d+)$');
			let via = 'none';
			let cursor: { line: number; column: number; lines: number } | null = null;
			if (view) {
				const head = view.state.selection.main.head;
				const line = view.state.doc.lineAt(head);
				cursor = { line: line.number, column: head - line.from + 1, lines: view.state.doc.lines };
				via = 'view';
			} else {
				const sel = window.getSelection();
				const anchor = sel?.anchorNode ?? null;
				if (sel && anchor && content?.contains(anchor)) {
					const lineEl = (anchor instanceof Element ? anchor : anchor.parentElement)?.closest('.cm-line');
					if (lineEl) {
						const m = lineRe.exec((lineEl.textContent ?? '').trim());
						const range = document.createRange();
						range.setStart(lineEl, 0);
						range.setEnd(anchor, sel.anchorOffset);
						cursor = { line: m ? Number(m[1]) : -1, column: range.toString().length + 1, lines: -1 };
						via = 'dom-selection';
					}
				}
			}
			const sr = host.querySelector('.cm-scroller')?.getBoundingClientRect();
			const visibleLines = sr
				? Array.from(host.querySelectorAll('.cm-line'))
						.filter((l) => {
							const r = l.getBoundingClientRect();
							return r.height > 0 && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1;
						})
						.map((l) => lineRe.exec((l.textContent ?? '').trim()))
						.filter((m): m is RegExpExecArray => m !== null)
						.map((m) => Number(m[1]))
				: [];
			return { via, cursor, visibleLines };
		},
		tabId,
		marker,
	);
}

async function explorerRow(uri: string): Promise<{ row: boolean; active: boolean; explorerShown: boolean; activeRows: string[] }> {
	return browser.execute((u) => {
		const all = Array.from(document.querySelectorAll<HTMLElement>('.explorer-item'));
		const row = all.find((r) => r.title === u);
		const ex = document.querySelector('.explorer')?.getBoundingClientRect();
		return {
			row: !!row,
			active: row?.classList.contains('active') ?? false,
			explorerShown: !!ex && ex.width > 0 && ex.height > 0,
			activeRows: all.filter((r) => r.classList.contains('active')).map((r) => r.title),
		};
	}, uri);
}

async function alerts(): Promise<string[]> {
	return (await readGateRecord()).dialogs.filter((d) => d.startsWith('alert:'));
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
/** The started terminal's session id from the first `cmd` answer captured after `mark`. */
function sessionOf(list: CapturedIpc[], cmd: string): { id: number | null; entry: CapturedIpc | null } {
	const entry = list.find((c) => c.cmd === cmd) ?? null;
	const body = entry?.body as { id?: unknown } | null | undefined;
	return { id: typeof body?.id === 'number' ? body.id : null, entry };
}

/** Refuse the page a WebGL context so the terminals use xterm.js's DOM renderer (判断の記録 1). */
async function forceDomRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate76getContext?: unknown };
		if (w.__gate76getContext) return;
		const proto = HTMLCanvasElement.prototype as unknown as { getContext: (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown };
		const original = proto.getContext;
		w.__gate76getContext = original;
		proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
			if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
			return original.call(this, type, ...rest);
		};
	});
}
async function restoreRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate76getContext?: unknown };
		if (!w.__gate76getContext) return;
		(HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = w.__gate76getContext;
		delete w.__gate76getContext;
	});
}

/** Open the tree's context menu on `uri`'s row and press Open in Terminal (webdriver). */
async function openInTerminalFromTree(gate: string, uri: string): Promise<void> {
	await waitForExplorerRow(uri, { timeout: 30_000 });
	const opened = await browser.execute((u) => {
		const row = Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).find((r) => r.title === u);
		if (!row) return false;
		const r = row.getBoundingClientRect();
		row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.x + 12, clientY: r.y + r.height / 2 }));
		return true;
	}, uri);
	must(gate, `the context menu opened on ${uri}`, opened);
	const item = await waitFor(
		() =>
			browser.execute((label) => {
				const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu .context-menu-item'));
				const it = items.find((b) => (b.textContent ?? '').trim() === label);
				return { present: !!it, enabled: it ? !it.disabled : false, items: items.map((b) => (b.textContent ?? '').trim()) };
			}, OPEN_IN_TERMINAL),
		(v) => v.present,
		5_000,
	);
	must(gate, 'the folder row’s menu has Open in Terminal, enabled', item.value.present && item.value.enabled, { items: item.value.items });
	await browser.execute((label) => {
		Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu .context-menu-item'))
			.find((b) => (b.textContent ?? '').trim() === label)
			?.click();
	}, OPEN_IN_TERMINAL);
}

/** Common setup of both variants. */
async function setup(): Promise<number> {
	if (screenLocked()) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked): AX and real clicks do not work');
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	await setIpcCapture(CAPTURE);
	await installMouseHook();
	await forceDomRenderer();
	return appPid();
}

/** The panel of tab `tabId` holds an xterm.js terminal. */
async function holdsTerminal(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm`) !== null, tabId);
}

interface OpenedTerminal {
	tab: TabInfo;
	/** The empty tab in front was replaced in place (same id) rather than a new tab added. */
	replaced: boolean;
}
/**
 * The tab a terminal opened in (within `timeout`): a tab not in `before`, or — when the tab in front of the focused
 * group was empty (`New Tab`) — that same tab, now holding the terminal under the SAME id. A terminal may take over
 * an empty tab in front instead of leaving it behind (要件92 第2段「空のタブを取り残さない」・req-76.md 判断の記録「今の
 * タブが空のとき=置き換える」), and a window starts with one empty tab, so the first terminal right after the start
 * may keep the id (要件111: whether a session's tab does is the page's; both count). A replaced tab counts only when it was the empty
 * tab in front, its title is no longer `New Tab` and its panel holds an xterm.js terminal; no other tab that was
 * there before ever counts (a document or a terminal tab taken over would stay red).
 */
async function openedTerminalTab(before: TabInfo[], timeout: number): Promise<OpenedTerminal | null> {
	const ids = new Set(before.map((t) => t.id));
	const front = frontTab(before);
	const emptyFront = front && front.title === EMPTY_TAB_TITLE ? front.id : null;
	const read = async (): Promise<OpenedTerminal | null> => {
		const list = await tabs();
		const added = list.find((t) => !ids.has(t.id));
		if (added) return { tab: added, replaced: false };
		if (emptyFront === null) return null;
		const same = list.find((t) => t.id === emptyFront);
		if (!same || same.title === EMPTY_TAB_TITLE) return null;
		return (await holdsTerminal(same.id)) ? { tab: same, replaced: true } : null;
	};
	return (await waitFor(read, (v) => v !== null, timeout)).value;
}

/** The app's tmux must reach the gate's throwaway server only (TMUX_TMPDIR under the base); else the gate stops. */
function requireThrowawayTmux(gate: string): void {
	if (!['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].some((p) => fs.existsSync(p))) environment(gate, 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux): a terminal of a local root is a tmux session (要件111 契約9)');
	if (!tmuxTmp || !base || !tmuxTmp.startsWith(base)) environment(gate, `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder; refusing to let the app make a tmux session`);
}

const launchMenuShown = () => browser.execute((sel) => document.querySelector(sel) !== null, LAUNCH_MENU);

/**
 * File ▸ New Session… (要件111 契約7): the Sessions panel (revealed when hidden) opens its kind menu. The panel opens it
 * only once tmux answered its first read, so the event is sent again until the menu is up.
 */
async function openLaunchMenu(gate: string): Promise<void> {
	const shown = await waitFor(
		async () => {
			if (await launchMenuShown()) return true;
			await emitMenu(NEW_SESSION_EVENT);
			await pause(700);
			return launchMenuShown();
		},
		(v) => v,
		20_000,
		300,
	);
	must(gate, 'File ▸ New Session… opened the Sessions panel’s kind menu', shown.ok);
}

/** The kind menu goes without a choice (Escape, as a person's). */
async function closeLaunchMenu(): Promise<void> {
	await browser.execute(() => {
		document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	});
}

/**
 * New Session… ▸ Terminal (要件111 契約7・9): Terminal is chosen in the kind menu; no name is asked — the page sends
 * `tmux_new_session` with name '' and launch `shell`, Rust makes the session with the default name on the throwaway
 * server and the page opens its tmux tab (the caller waits for it: `startTerminal(…, 'tmux_open', …)`).
 */
async function newTerminalSession(gate: string): Promise<void> {
	requireThrowawayTmux(gate);
	await openLaunchMenu(gate);
	const clicked = await browser.execute(
		(sel, label) => {
			const b = Array.from(document.querySelectorAll<HTMLButtonElement>(sel)).find((x) => (x.textContent ?? '').trim() === label);
			if (!b || b.disabled) return false;
			b.click();
			return true;
		},
		LAUNCH_ITEM,
		TERMINAL_KIND,
	);
	must(gate, `the kind menu’s ${TERMINAL_KIND} item was chosen`, clicked);
}

/** What `tmux_new_session` was asked and answered (要件111 契約7・8). */
function madeSession(made: CapturedIpc | null): { args: { name?: unknown; launch?: unknown; folder?: unknown } | null; name: string | null } {
	const body = made?.body as { name?: unknown } | null | undefined;
	return {
		args: (made?.args as { name?: unknown; launch?: unknown; folder?: unknown } | null | undefined) ?? null,
		name: made?.ok && typeof body?.name === 'string' ? body.name : null,
	};
}

/**
 * Open a terminal tab by `start` and wait for its prompt; the tab (read again once the prompt is there), whether it
 * replaced the empty tab in front, the session id, the `cmd` answer and — for a Terminal session — the
 * `tmux_new_session` call (`made`). The session must be a NEW one: the first `cmd` answer captured after `start`.
 */
async function startTerminal(gate: string, start: () => Promise<void>, cmd: 'terminal_spawn' | 'tmux_open', promptTimeout: number): Promise<{ tab: TabInfo; replaced: boolean; sid: number; spawn: CapturedIpc | null; made: CapturedIpc | null }> {
	const before = await tabs();
	const mark = (await captured()).length;
	await start();
	const opened = await openedTerminalTab(before, 15_000);
	must(gate, 'a terminal tab opened (a new tab, or the empty tab in front replaced in place)', opened !== null, { before });
	const tab = opened!.tab;
	fact(gate, opened!.replaced ? 'the empty tab in front became the terminal (same id)' : 'a new tab was added for the terminal', { tab });
	const xt = await waitFor(() => holdsTerminal(tab.id), (v) => v, 15_000);
	must(gate, 'the tab holds a terminal (xterm.js)', xt.ok, { tab });
	const s = await waitFor(async () => sessionOf((await captured()).slice(mark), cmd), (v) => v.id !== null, 15_000);
	must(gate, `${cmd} answered a session`, s.value.id !== null, { entry: s.value.entry });
	const r = await waitFor(() => renderer(tab.id), (v) => v.domRows, 15_000);
	if (!r.ok) environment(gate, 'the terminal is not drawn by the DOM renderer, so its text cannot be read', { renderer: r.value });
	const p = await waitRows(tab.id, hasPrompt, promptTimeout);
	must(gate, `the shell’s prompt (${PROMPT}) appeared`, p.ok, { rows: p.rows });
	const now = (await tabs()).find((t) => t.id === tab.id) ?? tab;
	const made = (await captured()).slice(mark).find((c) => c.cmd === 'tmux_new_session') ?? null;
	return { tab: now, replaced: opened!.replaced, sid: s.value.id!, spawn: s.value.entry, made };
}

// =======================================================================================
describe('Requirement #76 stage 2 AC-76-36 — terminal links on a local root (real Command + click)', function () {
	this.timeout(900_000);
	let pid = 0;
	let term: { tab: TabInfo; sid: number } | null = null;
	const root = localRoot;
	const realRoot = () => fs.realpathSync(root);
	const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';
	const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';

	/** The gate's tmux: always `-S <throwaway socket>`, never TMUX from this process (判断の記録 3). */
	function tmux(args: string[]): string {
		if (!tmuxSock || !base || !tmuxSock.startsWith(base)) throw new Error(`refusing tmux: the socket ${tmuxSock} is not under the gate's base ${base}`);
		return execFileSync(tmuxBin, ['-S', tmuxSock, ...args], {
			encoding: 'utf8',
			timeout: 15_000,
			env: {
				HOME: appHome,
				PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
				LANG: 'en_US.UTF-8',
				TERM: 'xterm-256color',
				SHELL: os.userInfo().shell ?? '/bin/zsh',
				TMUX_TMPDIR: tmuxTmp,
			},
		});
	}

	const LINKS = () => [
		{ label: 'P1', text: 'docs/guide.md:12' },
		{ label: 'P2', text: `${root}/docs/abs.md` },
		{ label: 'P3', text: 'src/a.ts:140:5' },
		{ label: 'P4', text: './docs/guide.md' },
		{ label: 'P5', text: 'src/a.ts:20' },
		{ label: 'P6', text: './sub/deep' },
		{ label: 'P7', text: 'docs/missing.md' },
		{ label: 'P9', text: `${base}/out/outside.md` },
	];
	const OSC8_TEXT = 'open-b12';
	const osc8Uri = () => `file://${root}/src/b.ts#L12`;

	/** Bring the terminal tab to the front and print every link again (the rows move when panels open or close). */
	async function printLinks(gate: string): Promise<void> {
		must(gate, 'precondition: the terminal tab of L1 exists', term !== null);
		must(gate, 'precondition: the terminal tab comes to the front', await activateTab(term!.tab.id));
		const pairs = LINKS()
			.map((l) => `${l.label} ${sq(l.text)}`)
			.join(' ');
		await typeLine(gate, term!.sid, `${CLEAR}; printf '%s> %s\\n' ${pairs}; printf '%s> \\033]8;;%s\\033\\\\%s\\033]8;;\\033\\\\\\n' P8 ${sq(osc8Uri())} ${OSC8_TEXT}`);
		const r = await waitRows(term!.tab.id, (rs) => rs.some((x) => x === `P9> ${base}/out/outside.md`) && rs.some((x) => x === `P8> ${OSC8_TEXT}`) && hasPrompt(rs), 15_000);
		if (!r.ok) environment(gate, 'the printed links did not all appear on their own rows (a row too narrow?)', { rows: r.rows });
	}

	interface Before {
		tabs: TabInfo[];
		alerts: number;
		mark: number;
		windows: number;
		rows: string[] | null;
	}
	async function snapshot(): Promise<Before> {
		return { tabs: await tabs(), alerts: (await alerts()).length, mark: (await captured()).length, windows: standardWindows(pid).length, rows: term ? await rows(term.tab.id) : null };
	}

	/** Print the links, then a real click on the printed `label`'s link (`mods` = ['cmd'] or []). */
	async function clickLink(gate: string, label: string, text: string, mods: string[]): Promise<Before> {
		await printLinks(gate);
		const pt = await linkPoint(term!.tab.id, `${label}> ${text}`, text);
		if (!pt.ok) environment(gate, `the link ${text} is not on screen: ${pt.why}`, { point: pt });
		const before = await snapshot();
		await realClick(gate, pid, term!.tab.id, { x: pt.x!, y: pt.y! }, mods);
		return before;
	}

	/** A new tab of the terminal's group, right of the terminal tab, in front; the terminal tab kept. */
	function judgeNewTabBesideTerminal(gate: string, opened: TabInfo | null, after: TabInfo[], title: string): void {
		const termNow = after.find((t) => t.id === term!.tab.id);
		must(gate, `a new tab opened (${title})`, opened !== null, { after });
		judge(gate, `the new tab is ${title}, in the terminal’s group, in front`, opened!.title === title && opened!.group === termNow?.group && frontTab(after)?.id === opened!.id, { opened, terminal: termNow });
		judge(gate, 'the new tab sits right after the terminal tab', !!termNow && opened!.index === termNow.index + 1, { opened, terminal: termNow });
		judge(gate, 'the terminal tab is still there', !!termNow, { terminal: termNow });
	}

	async function judgeRendered(gate: string, tabId: string, heading: string, fromTop: boolean): Promise<void> {
		const face = await waitFor(() => mdFace(tabId), (v) => !!v && v.h1.includes(heading), 10_000);
		judge(gate, `the rendered face (h1 “${heading}”), not Raw Source nor the code face`, !!face.value && face.value.h1.includes(heading) && !face.value.raw && !face.value.code, { face: face.value });
		if (fromTop) judge(gate, 'shown from the top (nothing scrolled)', !!face.value && face.value.maxScroll <= 1, { face: face.value });
	}

	async function judgeCursor(gate: string, tabId: string, marker: string, line: number, column: number | null): Promise<void> {
		const r = await waitFor(() => codeFace(tabId, marker), (v) => !!v && v.cursor?.line === line && v.visibleLines.includes(line), 10_000);
		const f = r.value;
		judge(gate, `the code face’s cursor is on line ${line}${column !== null ? ` column ${column}` : ''}`, !!f && f.cursor?.line === line && (column === null || f.cursor?.column === column), { face: f });
		judge(gate, `line ${line} is on screen`, !!f && f.visibleLines.includes(line), { visible: f?.visibleLines });
	}

	before(async function () {
		if (!DEVICE || VARIANT !== 'local') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_GATE_REQ76_BASE: base, VELLIS_E2E_APP_HOME: appHome })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/req76-gate.sh)`);
		}
		for (const f of ['docs/guide.md', 'docs/abs.md', 'src/a.ts', 'src/b.ts', 'sub/deep/inner.md']) {
			if (!fs.existsSync(path.join(root, f))) throw new Error(`fixture ${f} is missing in ${root} (req76-fixtures.sh)`);
		}
		pid = await setup();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, root, base, tmuxTmp, tmuxSock, tmuxBin, shell: os.userInfo().shell });
		await waitForExplorerRow(fileUri(`${root}/docs`), { timeout: 30_000 });
		await calibrate(pid);
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'local') return;
		try {
			if (tmuxBin && tmuxSock && fs.existsSync(tmuxSock)) tmux(['kill-server']);
		} catch (e) {
			fact('teardown', 'tmux kill-server failed', { error: String(e) });
		}
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('L1: File ▸ New Session… ▸ Terminal opens a Terminal session’s tab whose shell starts in the root', async () => {
		const t = await startTerminal('L1', () => newTerminalSession('L1'), 'tmux_open', 20_000);
		term = { tab: t.tab, sid: t.sid };
		const list = await tabs();
		const made = madeSession(t.made);
		judge('L1', 'tmux_new_session was asked with no name and launch shell (no name asked — 要件111 契約7 (f))', made.args?.name === '' && made.args?.launch === 'shell' && made.args?.folder === undefined, { made: t.made });
		judge('L1', `the session has the default name: the root folder’s (${path.basename(root)})`, made.name === path.basename(root), { name: made.name });
		judge('L1', 'a tab titled with the session’s name only, in front of the focused group', made.name !== null && t.tab.title === made.name && t.tab.focused && frontTab(list)?.id === t.tab.id, { tab: t.tab, replaced: t.replaced, name: made.name });
		const p = await probePwd(t.tab.id, t.sid, 'local-new');
		judge('L1', 'the shell’s pwd -P is the root', pwdIs(p, realRoot()), { pwd: p, expected: realRoot() });
	});

	it('L2: a click without Command on a path link opens nothing', async () => {
		const before = await clickLink('L2', 'P1', 'docs/guide.md:12', []);
		await pause(2_500);
		const after = await tabs();
		const ipc = (await captured()).slice(before.mark).filter((c) => c.cmd === 'new_window' || OPEN_CMDS.includes(c.cmd));
		judge('L2', 'no tab opened, the terminal tab still in front', after.length === before.tabs.length && frontTab(after)?.id === term!.tab.id, { after });
		judge('L2', 'no open command, no new window, no alert', ipc.length === 0 && (await alerts()).length === before.alerts && standardWindows(pid).length === before.windows, { ipc });
	});

	it('L3: Command + click on docs/guide.md:12 (relative Markdown) opens it rendered, from the top, right of the terminal tab', async () => {
		const before = await clickLink('L3', 'P1', 'docs/guide.md:12', ['cmd']);
		const opened = await newTab(before.tabs, 10_000);
		judgeNewTabBesideTerminal('L3', opened, await tabs(), 'guide.md');
		await judgeRendered('L3', opened!.id, 'req76 guide', true);
		judge('L3', 'no alert, no new window', (await alerts()).length === before.alerts && standardWindows(pid).length === before.windows);
	});

	it('L4: Command + click on <root>/docs/abs.md (absolute Markdown) opens it rendered in the same group', async () => {
		const before = await clickLink('L4', 'P2', `${root}/docs/abs.md`, ['cmd']);
		const opened = await newTab(before.tabs, 10_000);
		judgeNewTabBesideTerminal('L4', opened, await tabs(), 'abs.md');
		await judgeRendered('L4', opened!.id, 'req76 abs', false);
		judge('L4', 'no alert, no new window', (await alerts()).length === before.alerts && standardWindows(pid).length === before.windows);
	});

	it('L5: Command + click on src/a.ts:140:5 opens the code at line 140 column 5, on screen', async () => {
		const before = await clickLink('L5', 'P3', 'src/a.ts:140:5', ['cmd']);
		const opened = await newTab(before.tabs, 10_000);
		judgeNewTabBesideTerminal('L5', opened, await tabs(), 'a.ts');
		await judgeCursor('L5', opened!.id, 'req76 a.ts line ', 140, 5);
	});

	it('L6: Command + click on ./docs/guide.md while it is open brings its tab to the front (no new tab)', async () => {
		const guide = (await tabs()).find((t) => t.title === 'guide.md');
		must('L6', 'precondition: guide.md is open (L3)', !!guide);
		const before = await clickLink('L6', 'P4', './docs/guide.md', ['cmd']);
		const r = await waitFor(tabs, (list) => frontTab(list)?.id === guide!.id, 10_000);
		judge('L6', 'the guide.md tab is in front', r.ok, { front: frontTab(r.value) });
		judge('L6', 'no new tab', r.value.length === before.tabs.length, { before: before.tabs.length, after: r.value.length });
	});

	it('L7: Command + click on src/a.ts:20 while a.ts is open brings it to the front and moves the cursor to line 20', async () => {
		const a = (await tabs()).find((t) => t.title === 'a.ts');
		must('L7', 'precondition: a.ts is open (L5)', !!a);
		const before = await clickLink('L7', 'P5', 'src/a.ts:20', ['cmd']);
		const r = await waitFor(tabs, (list) => frontTab(list)?.id === a!.id, 10_000);
		judge('L7', 'the a.ts tab is in front', r.ok, { front: frontTab(r.value) });
		judge('L7', 'no new tab', r.value.length === before.tabs.length);
		await judgeCursor('L7', a!.id, 'req76 a.ts line ', 20, null);
	});

	it('L8: Command + click on ./sub/deep (a folder) selects its row in the Explorer; nothing opens', async () => {
		const before = await clickLink('L8', 'P6', './sub/deep', ['cmd']);
		const uri = fileUri(`${root}/sub/deep`);
		const r = await waitFor(() => explorerRow(uri), (v) => v.row && v.active, 10_000);
		judge('L8', 'the Explorer shows the folder’s row, selected', r.value.row && r.value.active && r.value.explorerShown, { explorer: r.value });
		const after = await tabs();
		judge('L8', 'no tab opened, the terminal tab still in front', after.length === before.tabs.length && frontTab(after)?.id === term!.tab.id, { after });
		judge('L8', 'no alert, no new window', (await alerts()).length === before.alerts && standardWindows(pid).length === before.windows);
	});

	it('L9: Command + click on docs/missing.md shows the requirement #60 message once; the terminal text is unchanged', async () => {
		const before = await clickLink('L9', 'P7', 'docs/missing.md', ['cmd']);
		const r = await waitFor(alerts, (list) => list.length > before.alerts, 10_000);
		await pause(1_500);
		const added = (await alerts()).slice(before.alerts);
		judge('L9', `exactly one alert: ${NOT_FOUND}`, added.length === 1 && added[0] === `alert:${NOT_FOUND}`, { added, waited: r.ok });
		const after = await tabs();
		judge('L9', 'no tab opened', after.length === before.tabs.length, { after });
		const rowsAfter = await rows(term!.tab.id);
		// The terminal is a tmux session (要件111 契約9): its last row is tmux's status line, whose clock may turn in
		// between. That row is not the terminal's text; it is kept as a fact, the pane's rows are judged.
		const pane = (r: string[] | null) => (r ? r.slice(0, -1) : null);
		const status = (r: string[] | null) => (r && r.length > 0 ? r[r.length - 1] : null);
		fact('L9', 'tmux’s status line before and after (not judged)', { before: status(before.rows), after: status(rowsAfter) });
		judge('L9', 'the terminal’s text did not change (the pane’s rows)', JSON.stringify(pane(rowsAfter)) === JSON.stringify(pane(before.rows)), { before: before.rows, after: rowsAfter });
	});

	it('L10: Command + click on an OSC 8 hyperlink (file://…/src/b.ts#L12) opens b.ts at line 12', async () => {
		const before = await clickLink('L10', 'P8', OSC8_TEXT, ['cmd']);
		const opened = await newTab(before.tabs, 10_000);
		judgeNewTabBesideTerminal('L10', opened, await tabs(), 'b.ts');
		await judgeCursor('L10', opened!.id, 'req76 b.ts line ', 12, null);
	});

	it('L11: in the tmux tab of a session made outside Vellis, a relative path after `cd sub` opens from the pane’s folder', async () => {
		if (!tmuxBin) environment('L11', 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux)');
		if (!tmuxTmp || !tmuxTmp.startsWith(base)) environment('L11', `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder; refusing to touch tmux`);
		tmux(['-f', path.join(base, 'tmux.conf'), 'new-session', '-d', '-s', TMUX_SESSION, '-x', '120', '-y', '32', '-c', root]);
		fact('L11', 'the sessions on the throwaway tmux server', { sessions: tmux(['list-sessions', '-F', '#{session_name}\t#{session_path}']) });
		// The Sessions panel: New Session… reveals it with its kind menu; the menu is not used (Escape).
		await openLaunchMenu('L11');
		await closeLaunchMenu();
		const row = await waitFor(
			() =>
				browser.execute(
					(name) => Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"] .tmux-row-name')).some((e) => (e.textContent ?? '').trim() === name),
					TMUX_SESSION,
				),
			(v) => v,
			20_000,
		);
		must('L11', 'the Sessions panel lists the session', row.ok);
		const t = await startTerminal(
			'L11',
			async () => {
				await browser.execute((name) => {
					Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"]'))
						.find((r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === name)
						?.click();
				}, TMUX_SESSION);
			},
			'tmux_open',
			20_000,
		);
		const clients = tmux(['list-clients', '-F', '#{session_name}']);
		judge('L11', 'the app’s tmux client is attached to the throwaway server', clients.split('\n').includes(TMUX_SESSION), { clients });
		await typeLine('L11', t.sid, `cd sub && ${CLEAR} && printf 'T1> %s\\n' deep/inner.md`);
		const printed = await waitRows(t.tab.id, (rs) => rs.some((x) => x === 'T1> deep/inner.md'), 15_000);
		if (!printed.ok) environment('L11', 'the printed path did not appear in the tmux tab', { rows: printed.rows });
		const pt = await linkPoint(t.tab.id, 'T1> deep/inner.md', 'deep/inner.md');
		if (!pt.ok) environment('L11', `the link is not on screen: ${pt.why}`, { point: pt });
		const before = await snapshot();
		await realClick('L11', pid, t.tab.id, { x: pt.x!, y: pt.y! }, ['cmd']);
		const opened = await newTab(before.tabs, 10_000);
		const after = await tabs();
		const tmuxNow = after.find((x) => x.id === t.tab.id);
		must('L11', 'a new tab opened (inner.md)', opened !== null, { after });
		judge('L11', 'inner.md (under the pane’s folder sub/), in front, right of the tmux tab, same group', opened!.title === 'inner.md' && frontTab(after)?.id === opened!.id && !!tmuxNow && opened!.group === tmuxNow.group && opened!.index === tmuxNow.index + 1, { opened, tmux: tmuxNow });
		await judgeRendered('L11', opened!.id, 'req76 inner', false);
		const pane = (await captured()).slice(before.mark).find((c) => c.cmd === 'tmux_pane_path');
		judge('L11', 'tmux_pane_path answered the sub folder', !!pane && pane.ok && pane.body === path.join(realRoot(), 'sub'), { pane, expected: path.join(realRoot(), 'sub') });
		judge('L11', 'no alert', (await alerts()).length === before.alerts);
	});

	it('L12: Open in Terminal on the docs folder makes a Terminal session whose shell is in that folder', async () => {
		requireThrowawayTmux('L12');
		const front = frontTab(await tabs());
		const folder = fileUri(`${root}/docs`);
		const t = await startTerminal('L12', () => openInTerminalFromTree('L12', folder), 'tmux_open', 20_000);
		const after = await tabs();
		const frontBefore = after.find((x) => x.id === front?.id);
		const made = madeSession(t.made);
		// The tab in front is a document here (L11's inner.md, or L10's b.ts), so a new tab right of it. Were it the
		// empty tab, it is taken over in place (openedTerminalTab): then the same tab, now the session's, in front.
		const placed = t.replaced ? !!front && t.tab.id === front.id && front.title === EMPTY_TAB_TITLE : !!frontBefore && t.tab.group === frontBefore.group && t.tab.index === frontBefore.index + 1;
		judge('L12', 'tmux_new_session got the folder, with no name and launch shell (要件111 契約8)', made.args?.folder === folder && made.args?.name === '' && made.args?.launch === 'shell', { made: t.made });
		judge('L12', 'the session has the default name: the folder’s (docs)', made.name === 'docs', { name: made.name });
		judge('L12', 'a tab titled with the session’s name only in front, right of the tab that was in front (or that empty tab taken over), same group', made.name !== null && t.tab.title === made.name && frontTab(after)?.id === t.tab.id && placed, { tab: t.tab, replaced: t.replaced, previous: frontBefore ?? front, name: made.name });
		const p = await probePwd(t.tab.id, t.sid, 'local-oit');
		const want = path.join(realRoot(), 'docs');
		judge('L12', 'the shell’s pwd -P is the folder', pwdIs(p, want), { pwd: p, expected: want });
	});

	it('L13: Command + click on a file outside the root opens a new window; this window’s tabs stay', async () => {
		const outside = `${base}/out/outside.md`;
		const before = await clickLink('L13', 'P9', outside, ['cmd']);
		const w = await waitFor(async () => standardWindows(pid).length, (n) => n > before.windows, 15_000);
		judge('L13', 'one more window', w.value === before.windows + 1, { before: before.windows, after: w.value });
		const nw = (await captured()).slice(before.mark).filter((c) => c.cmd === 'new_window');
		const args = nw[0]?.args as { path?: unknown; root?: unknown } | undefined;
		judge('L13', 'new_window once, with the file and its folder as the root', nw.length === 1 && nw[0]!.ok && args?.path === fileUri(outside) && String(args?.root ?? '').replace(/\/+$/, '') === fileUri(`${base}/out`), { new_window: nw });
		const after = await tabs();
		judge('L13', 'this window: no tab added, the terminal tab still in front', JSON.stringify(after.map((t) => t.id)) === JSON.stringify(before.tabs.map((t) => t.id)) && frontTab(after)?.id === term!.tab.id, { after });
		judge('L13', 'no alert', (await alerts()).length === before.alerts);
	});

	it('local verdict: every gate judged, none failed, none stopped by the environment', () => {
		const expected = ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13'];
		const missing = expected.filter((g) => !judged.has(g));
		report(REPORT, { gate: 'verdict', variant: VARIANT, pass: fails.length === 0 && environments.length === 0 && missing.length === 0, fails, environments, missing });
		if (fails.length || environments.length || missing.length) {
			throw new Error(`req76 local: ${fails.length} failed, ${environments.length} environment, ${missing.length} not judged — ${JSON.stringify({ fails, environments, missing })}`);
		}
	});
});

// =======================================================================================
describe('Requirement #76 stage 2 AC-76-36 — the terminal of an ssh root (the disposable sshd on localhost)', function () {
	this.timeout(900_000);
	let pid = 0;
	let oit: { tab: TabInfo; sid: number } | null = null;
	const realSshRoot = () => fs.realpathSync(sshRootDir);
	const wrapperLog = () => path.join(probeDir, 'ssh-wrapper.log');
	const sshFiles = ['known_hosts', 'config'].map((n) => path.join(os.homedir(), '.ssh', n));
	const statOf = (f: string) => (fs.existsSync(f) ? { size: fs.statSync(f).size, mtimeMs: fs.statSync(f).mtimeMs } : null);
	let sshStatBefore: Array<ReturnType<typeof statOf>> = [];
	let shellOk = false;

	function requireShell(gate: string): void {
		if (!shellOk) environment(gate, `the account’s login shell (${os.userInfo().shell}) is not zsh or bash: the throwaway .zprofile / .bash_profile that puts the disposable ssh first would not be read, and the real ~/.ssh would be used`);
	}

	before(async function () {
		if (!DEVICE || VARIANT !== 'ssh') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_GATE_REQ76_BASE: base, VELLIS_E2E_SSH_ROOT: sshRootDir, VELLIS_E2E_SSH_URI: sshUri, VELLIS_E2E_SSH_HOME: sshHome })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/req76-gate.sh ssh)`);
		}
		shellOk = /\/(zsh|bash)$/.test(os.userInfo().shell ?? '');
		sshStatBefore = sshFiles.map(statOf);
		pid = await setup();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, sshUri, sshRootDir, shell: os.userInfo().shell, sshStatBefore });
		await waitForExplorerRow(`${sshUri}/docs`, { timeout: 60_000 });
		await calibrate(pid);
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'ssh') return;
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	// S1 (the File menu's tmux-less terminal on the ssh root) is gone with its menu item (要件111 契約7・9 / (e)). The ssh root's terminal
	// tab is now made by Open in Terminal only (S3, first), and S2 clicks in that terminal.
	//
	// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる。根拠= req-111.md 契約19・AC-111-15、影響「要件76: ssh の
	// root の `ssh -t` のターミナル(契約6)は、接続先の tmux のセッションに替わる」): ssh の root の窓に、この Mac のログインシェルが
	// `ssh -t` するターミナルのタブを作る道が無くなった。S3・S2・S4 はそのターミナルの振る舞い(terminal_spawn・`-t` のラッパーの行・
	// `exit 0` でタブが閉じる)なので、この variant から消した(振る舞いが仕様から無くなった)。
	//   前: S3(Open in Terminal on docs → terminal_spawn に folder・`Terminal` のタブ・リモートの pwd -P が docs・ラッパーに `-t vellis-e2e`)
	//       S2(そのターミナルで ./guide.md を Command + クリック → `<root>/docs/guide.md` が描かれて開く。2026-12-19 の注記の区分は
	//       「期待を変えない整理〔spec の誤り〕」と書いていたが、main との差は A=仕様の変更に合わせる〔req-111.md 判断の記録 ステージ1 の
	//       テストの変更・21 の申し送り〕。`guide.md` → `./guide.md` は 契約13 のリンクの決まりに合わせたもの)
	//       S4(`exit 0` でタブが閉じる)
	//   後: この variant は S5 だけ。ssh の root の Open in Terminal(接続先の tmux のセッション・そのペインが docs・`ssh -t` の
	//       ログインシェルが無い)と、相対のリンクの起点(そのペインの今のフォルダ= `<root>/docs`。S2 の期待「`./guide.md` は
	//       `<root>/docs/guide.md`」を引き継ぐ)は tests/e2e/specs/req111-stage2-gate.e2e.ts の G2・G6(接続先の tmux を使い捨ての
	//       サーバーで動かす=この variant の sshd は TMUX_TMPDIR を渡さないので、ここで接続先の tmux を作ると利用者の既定の tmux に届く)
	it('S5: the real ~/.ssh/known_hosts and ~/.ssh/config were not written', () => {
		const now = sshFiles.map(statOf);
		judge('S5', 'their size and mtime are unchanged (or they still do not exist)', JSON.stringify(now) === JSON.stringify(sshStatBefore), { files: sshFiles, before: sshStatBefore, after: now });
	});

	it('ssh verdict: every gate judged, none failed, none stopped by the environment', () => {
		// 要件111 ステージ2(A): 前= ['S3', 'S2', 'S4', 'S5']・後= ['S5'](S3・S2・S4 は上の注記のとおり req111-stage2-gate へ)
		const expected = ['S5'];
		const missing = expected.filter((g) => !judged.has(g));
		report(REPORT, { gate: 'verdict', variant: VARIANT, pass: fails.length === 0 && environments.length === 0 && missing.length === 0, fails, environments, missing });
		if (fails.length || environments.length || missing.length) {
			throw new Error(`req76 ssh: ${fails.length} failed, ${environments.length} environment, ${missing.length} not judged — ${JSON.stringify({ fails, environments, missing })}`);
		}
	});
});

// =======================================================================================
/**
 * Issue #978 (要件76 の試用, 2026-12-09) — Command + click inside Claude Code. The three symptoms 由谷 met:
 *   1. the file opens as a Vellis tab AND its content also appears inside Claude Code,
 *   2. JSON files (anything but Markdown / HTML) do not open as a Vellis tab,
 *   3. an outside URL does not open in the browser.
 * AC-76-36's gates above print paths from a plain shell; they miss what Claude Code does: it runs on the alternate
 * screen with mouse reporting on (any-event `?1003h`, SGR `?1006h`), so xterm.js sends the Command + click to the
 * application as well, and it writes its tool calls as `⏺ Read(package.json)`.
 *
 * Variant `tui` (run-gate-spec.sh req76 tui; the root and the throwaway tmux server of `local`, an app of its own).
 * The real Claude Code is never run: a FAKE TUI (scripts/gate-device/req76-fake-tui.py, copied to <base>/faketui.py)
 * enters the alternate screen, turns `?1003h` `?1006h` on, writes every byte it receives to a file under
 * <base>/probe and shows these rows (the same text as TUI_ROW below):
 *     ⏺ Read(package.json)                              a name without `/` inside a tool call's parentheses
 *     K2 src/data/config.json                           a JSON file with a `/`
 *     K3 https://example.com/vellis-gate-978            a plain URL
 *     K4 open-osc8-978                                  an OSC 8 hyperlink to https://example.com/vellis-gate-978-osc8
 *     K5 docs/guide.md                                  a Markdown path
 *     K6 plain words                                    no link
 *     参照: https://example.com/vellis-gate-978-ja です    a URL after full-width characters
 *     更新: docs/abs.md                                  a path after full-width characters
 *     CLICKS <n>                                        the number of button presses the TUI has received
 * On every button press and release it receives, the TUI writes all its rows again (the same text) and the CLICKS
 * row — an application that redraws when it is clicked, as Claude Code does.
 * It runs in a Terminal session's tab made by New Session… ▸ Terminal (G0〜G5; 要件111 契約9: there is no tmux-less
 * terminal tab in a local root's window any more) and in the tab of a session the spec made outside Vellis, opened from
 * its row in the Sessions panel (G0t〜G5t). Both are sessions of the throwaway tmux server, which G0 starts first with
 * the spec's settings (<base>/tmux.conf; the session of G0t), so both run under the same server; its `mouse` option is
 * left at its default, so tmux relays the pane's mouse mode out and the clicks in.
 *
 *  - G0 / G0t  the control (what stays as it is — decision (A)): a click WITHOUT Command on a link, and a Command +
 *              click where there is no link, each reach the TUI as one SGR press (`ESC[<b;x;yM`) and its release
 *              (`…m`), and open nothing. It also proves the instrument: when it fails, “not sent” below is judged false.
 *  - G1 / G1t  symptom 1: Command + click on `docs/guide.md` opens guide.md as a Vellis tab, rendered, AND no press /
 *              release of that click is in the TUI's input (decision (A): a Command + click on a link is not sent to
 *              the application, as iTerm2). Pointer motion reports (b with 32) are not judged.
 *  - G2 / G2t  symptom 2: Command + click on `package.json` of `⏺ Read(package.json)` (decision (B)) and on
 *              `src/data/config.json` each bring that file to the front as a Vellis tab showing its text.
 *  - G3 / G3t  symptom 3: Command + click on the plain URL and on the OSC 8 label each call
 *              `plugin:opener|open_url` exactly once with that URL. The command is BLOCKED at the fetch layer for the
 *              whole run (setIpcBlock, as req88), so no browser ever opens; the call is what is judged. What Rust and
 *              macOS do with an allowed call is not seen here (判断の記録 3).
 *  - G4 / G4t  a candidate for symptom 3 (found by reading TerminalView.svelte: the link's range is built from the
 *              character index, xterm.js counts cells, a full-width character is two cells — so a link after n
 *              full-width characters is shifted n cells to the left): Command + click on the LAST character of the URL
 *              after `参照: ` calls open_url, and on the last character of `docs/abs.md` after `更新: ` opens abs.md.
 *  - G5 / G5t  (round 3) the press with NO move of the pointer onto its cell first — what G1t met when a person moved
 *              the mouse, made on purpose: the pointer rests on the corner of the terminal, then the Command +
 *              click goes straight to `docs/guide.md`. guide.md comes to the front as a Vellis tab, rendered, AND no
 *              press / release of that click is in the TUI's input. The gate's own condition is checked from the
 *              page's record of moves and presses: a press that did come after a move of the pointer off its resting
 *              corner is not this gate's case, and the gate is then `environment`, never green.
 * In G2〜G4 “(A) not sent to the app” is judged for a click only when its link opened; when it did not, the click was
 * not a click on a link for the terminal and what the TUI received is kept as a fact.
 *
 * Every click leaves a fact row with what tells the reason of a red: the SGR events the TUI received, its `CLICKS`
 * row before and after, what xterm.js showed under the pointer before the click (the pointer cursor class and the
 * underlined text — `hover_without_command`: realinput's move carries no modifier) and the page's mousedown (or its
 * pointerdown, when a fix cancels pointerdown on a link and WebKit fires no mousedown).
 *
 * 判断の記録 (test-writer 2026-12-09):
 *  1. A variant and a `describe` of its own, not `it`s inside `local`: L1〜L13 and their verdict stay untouched, and
 *     the G gates can be run alone while the fix is made (`req76-gate.sh tui`).
 *  2. “Opens as a Vellis tab” = after the click the tab in front is that file's (the TUI's tab was in front before)
 *     and it shows the file's text. The tmux phase clicks the same names again; the tabs the plain phase opened come
 *     to the front then (L6 judges that rule), so a new tab is not asked for.
 *  3. The browser: open_url is blocked, so a refusal by the opener's scope or a failure of `open` would not be seen.
 *     When G3 is green before any fix, symptom 3 is not in what the page asks for under these conditions; the facts
 *     of G3 / G4 and the app's log are where to look next.
 *  4. OSC 8 in the tmux tab is judged like the plain tab (as asked). tmux only passes hyperlinks on to a client whose
 *     terminal has the `hyperlinks` feature; the client's features are kept as a fact in G0t for that case.
 *  5. The real click carries Command as the mouse event's modifier flag only (no key event) — the fix must look at
 *     the mouse event's `metaKey`. The G gates send their clicks with hoverAndClick (realClick's steps and guards,
 *     the hover read in between, pointerdown accepted as the arrival): realClick itself is left as it is.
 *
 * Round 2 (test-writer 2026-12-09, after the first run on a device: Google Chrome had the front, G0t was red three
 * times):
 *  6. G0t and the front. The TMUX panel lists again only while its window is in front (req-95.md 契約4 の 5,
 *     `shouldPollTmux`), and G0t waited for its row without looking at the front — a row that did not come because
 *     another application had the front read as the product's failure. Now the app is brought to the front before the
 *     wait (ensureFront: `environment` when it cannot be) and the front is read at every step of the wait
 *     (waitForInFront); a lost front is kept as a fact (who had it, when) and asked back. The judgement is not weaker:
 *     the row must be in the panel within 20 s of the app being in front without a break. Still missing after such
 *     20 s = the product's (red). Missing while the front could not be kept for 20 s (60 s at most in all) =
 *     `environment`, never green. The row there after a loss = judged as before, the losses kept as a fact. Asked was
 *     “a lost front is `environment`”; a loss the app recovered from with 20 s in front afterwards is read as the
 *     product having had its time, so that a real failure is not filed under the environment.
 *     L11 (variant `local`) waits for the same panel the same way as G0t did; it is left as it is here (AC-76-36's).
 *  7. Who is in front around a click. Right after a real Command + click another application (Google Chrome) had the
 *     front, for a reason not known. Every click now keeps the application in front (pid, name) when the gate comes
 *     to click, just before the click, 0.3 s and 1.5 s after it, and every row of that click says whether the front
 *     left the app with no open_url call by then (`front_left_without_open_url`) and names every IPC command the page
 *     called after the click (`ipc_after_click`): open_url is blocked in this run and cannot bring a browser to the
 *     front, so whatever does is another route. `after` adds the run's IPC commands by name. These are facts only:
 *     no judgement reads them.
 *
 * Round 3 (test-writer 2026-12-09, after the second run on a device: G1t was red, and its rows said a person had
 * moved the mouse between the gate's hover and its click — realinput's `pointer_before` of the click was
 * (1985, −2160) against the target (3571, −1656), the hover read no link, and the TUI had received motion reports
 * walking away from the link before the press):
 *  8. A click a person got into is the environment's, not the product's. Two things are looked at for every click
 *     of the G gates (hoverAndClick), and either makes that click's gate an `environment` row with the facts:
 *      - while the pointer rests on the point (the hover wait; in G5, on the corner), nothing but the gate may
 *        touch the keyboard or the mouse: just before the click the HID idle time must be at least the time since the gate's own hover
 *        returned (hoverIdle; realinput's own HID events reset the idle time too, and they were sent before that).
 *        When it is shorter, the click is NOT sent (as userIdleCheck: no real input goes out under a person's hand);
 *      - when the click is sent, the real pointer must be where the hover left it: realinput's `pointer_before` of
 *        the click against the target on the `hid` route (the hover's mouseMoved put the pointer there), against
 *        where the pointer was when the hover was sent on the `pid` route (those events do not move the real
 *        pointer). More than 2 px off = something else moved it. The click has gone out by then, so what the TUI
 *        received and what the page did are still read and kept in the `environment` row.
 *     No judgement is weaker: a click nobody got into is judged exactly as before, and an `environment` row is never
 *     green (the verdict). Since the fix of round 3 the product finds the link under a press with no hover of that
 *     cell first, so such a click may well have opened its link — the gate still does not judge it, because what the
 *     click met is not what the gate set up. Every row of a click now also carries `pointer_at_click` and
 *     `hover_idle`. Only the G gates: realClick (L1〜L13, S1〜S5 — AC-76-36's) is left as it is.
 *  9. (A) after a control the environment stopped. “Not sent to the app” is judged false when the control of G0 / G0t
 *     did not pass. With 8, a person's hand can stop the control click itself as `environment` — it was then never
 *     judged, and the later “not sent” rows of that tab read as the product's failure. Now, when the control was
 *     never judged in that tab, (A) is an `environment` row for its gate (not a judgement; the rest of that `it`
 *     goes on). A control that was judged and failed makes (A) false as before.
 * 10. G5 / G5t, the fix of round 3 on a device. xterm.js asks for the link under the pointer only when the pointer
 *     moves onto another cell, so G1〜G4 (the pointer rests on the link first, as a person's does) never meet a press
 *     with no such move — G1 was green for the plain tab before that fix, and G1t's red came with a person's hand on
 *     the mouse. G5 rests the pointer on the terminal's corner and sends the click straight to the link: realinput's
 *     press carries its own position, and WebKit dispatches no mousemove for it (in G1t's red run the last motion
 *     report the TUI got before the press at 6;5 was at 27;2, where the person's hand was). Whether that held is
 *     read from the page's own record (installMoveHook: every mousemove / mousedown / pointerdown at the window,
 *     with `isTrusted`):
 *     every trusted mousemove between the rest and the press must be on the resting corner (WebKit's own repeated
 *     move after a layout change is there too). `moves_before_press` is in every click's rows as a fact; only G5
 *     reads it, and only as its condition. The mousemoves the product dispatches itself are not trusted and are
 *     counted apart (`untrusted`: a fact, not judged — how the product finds the link is its own business).
 *     9 and 10 were not asked for by the orchestrator (asked: 8). 10 was added because without it no gate on a
 *     device meets the case the fix is for. To drop it: the two `it`s G5 / G5t and their names in the verdict's
 *     `expected`.
 *
 * 要件111 ステージ1 (test-writer 2026-12-19; 区分 A, 根拠 = req-111.md 契約7・9・11 / AC-111-6・8・11):
 * 11. The plain terminal tab of G0〜G5 (the File menu's tmux-less terminal, `terminal_spawn`) cannot be made any more: G0 makes a
 *     Terminal session with New Session… ▸ Terminal (no name asked) and runs the fake TUI in its tmux tab; the judgements
 *     of G0〜G5 are unchanged. The two halves now differ in how the session came (made by Vellis / made outside and
 *     opened from its row), no longer in whether tmux is between — the condition 由谷 works in (Claude Code in tmux) is
 *     met by both. The TMUX panel of 6 is the Sessions panel now (the same rows, `tmux-row-<id>`, the same rule of
 *     reading only while its window is in front); G0t reveals it with New Session… and leaves the kind menu by Escape
 *     (no name field is left to close). The notes 1〜10 above are kept as they were written.
 *
 * Run (the build and the tools as in the header of this file; never while the screen is locked):
 *   scripts/gate-device/req76-gate.sh tui
 * Not run on a device when written (2026-12-09): the red / green verdict belongs to the test runner.
 */
const OPEN_URL = 'plugin:opener|open_url';
const TUI_PYTHON = '/usr/bin/python3';
const TUI_TMUX_SESSION = 'req978gate';
/** G0t: the Sessions panel must list the session within this long of the app being in front without a break… */
const TMUX_ROW_HOLD_MS = 20_000;
/** …and the wait for it ends after this long in all (the front lost and taken back in between). */
const TMUX_ROW_CAP_MS = 60_000;
const TUI_URL = 'https://example.com/vellis-gate-978';
const TUI_URL_OSC8 = 'https://example.com/vellis-gate-978-osc8';
const TUI_OSC8_LABEL = 'open-osc8-978';
const TUI_URL_WIDE = 'https://example.com/vellis-gate-978-ja';
/** The rows of scripts/gate-device/req76-fake-tui.py (ROWS), as they read on the terminal. */
const TUI_ROW = {
	read: 'Read(package.json)',
	config: 'K2 src/data/config.json',
	url: `K3 ${TUI_URL}`,
	osc8: `K4 ${TUI_OSC8_LABEL}`,
	guide: 'K5 docs/guide.md',
	words: 'K6 plain words',
	wideUrl: `参照: ${TUI_URL_WIDE} です`,
	widePath: '更新: docs/abs.md',
};

/** One mouse report in SGR encoding (`ESC [ < code ; col ; row M|m`). */
interface Sgr {
	code: number;
	col: number;
	row: number;
	final: 'M' | 'm';
}
function sgrIn(bytes: Buffer): Sgr[] {
	return Array.from(bytes.toString('latin1').matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g), (m) => ({ code: Number(m[1]), col: Number(m[2]), row: Number(m[3]), final: m[4] as 'M' | 'm' }));
}
/** A button press or release: neither pointer motion (32) nor the wheel (64). */
const isButton = (e: Sgr) => (e.code & 96) === 0;
const sgrBrief = (list: Sgr[]) => list.map((e) => `${e.code};${e.col};${e.row}${e.final}`);
/** One press of the left button and its release, nothing else. */
const isPressRelease = (b: Sgr[]) => b.length === 2 && b[0]!.final === 'M' && b[1]!.final === 'm' && (b[0]!.code & 3) === 0 && (b[1]!.code & 3) === 0;

interface HoverState {
	/** xterm.js shows the pointer cursor: a link is under the pointer (`.xterm-screen.xterm-cursor-pointer`). */
	pointer: boolean;
	/** The text xterm.js underlines for the link under the pointer (the DOM renderer's inline underline), by row. */
	underlined: Array<{ row: number; text: string }>;
	/** xterm.js sends mouse reports to the application (`.xterm.enable-mouse-events`). */
	mouse_reporting: boolean;
}
async function hoverState(tabId: string): Promise<HoverState | null> {
	return browser.execute((tid) => {
		const panel = document.querySelector(`.tab-panel[data-tab-id="${tid}"]`);
		if (!panel) return null;
		const underlined: Array<{ row: number; text: string }> = [];
		Array.from(panel.querySelectorAll<HTMLElement>('.xterm-rows > div')).forEach((rowEl, row) => {
			const text = Array.from(rowEl.querySelectorAll<HTMLElement>('span'))
				.filter((s) => s.style.textDecoration.includes('underline'))
				.map((s) => s.textContent ?? '')
				.join('');
			if (text) underlined.push({ row, text });
		});
		return {
			pointer: panel.querySelector('.xterm-screen')?.classList.contains('xterm-cursor-pointer') ?? false,
			underlined,
			mouse_reporting: panel.querySelector('.xterm')?.classList.contains('enable-mouse-events') ?? false,
		};
	}, tabId);
}

/**
 * The page's own record of `pointerdown` (window, capture), next to installMouseHook's mousedown / mouseup: a fix
 * may cancel `pointerdown` on a link, and WebKit then fires no mousedown for that click — the click still arrived.
 */
async function installPointerHook(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate978pointer?: MouseRec[] };
		if (w.__gate978pointer) return;
		const list: MouseRec[] = [];
		w.__gate978pointer = list;
		const describe = (t: EventTarget | null) => (t instanceof Element ? `${t.tagName.toLowerCase()}.${(t.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}` : String(t));
		window.addEventListener('pointerdown', (e) => list.push({ type: 'pointerdown', clientX: e.clientX, clientY: e.clientY, meta: e.metaKey, target: describe(e.target), inXterm: e.target instanceof Element && e.target.closest('.xterm') !== null }), true);
	});
}
async function pointerRecs(): Promise<MouseRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate978pointer?: MouseRec[] }).__gate978pointer ?? [])) as MouseRec[]);
}

/**
 * The page's own record of the ORDER of pointer moves and presses (window, capture; round 3, 10): every `mousemove`,
 * `mousedown` and `pointerdown`, where it was and whether the browser made it (`isTrusted` — a mousemove the page
 * dispatches itself is not trusted). It tells whether a press came with no move of the pointer before it.
 */
interface MoveRec {
	seq: number;
	type: 'mousemove' | 'mousedown' | 'pointerdown';
	clientX: number;
	clientY: number;
	trusted: boolean;
}
async function installMoveHook(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate978moves?: { seq: number; list: MoveRec[] } };
		if (w.__gate978moves) return;
		const state: { seq: number; list: MoveRec[] } = { seq: 0, list: [] };
		w.__gate978moves = state;
		for (const type of ['mousemove', 'mousedown', 'pointerdown'] as const) {
			window.addEventListener(
				type,
				(e) => {
					state.seq += 1;
					state.list.push({ seq: state.seq, type, clientX: e.clientX, clientY: e.clientY, trusted: e.isTrusted });
					if (state.list.length > 4_000) state.list.splice(0, 2_000);
				},
				true,
			);
		}
	});
}
/** The sequence number of the last event of that record (0 before any). */
async function moveSeq(): Promise<number> {
	return browser.execute(() => (window as unknown as { __gate978moves?: { seq: number } }).__gate978moves?.seq ?? 0);
}
async function moveRecsSince(seq: number): Promise<MoveRec[]> {
	return browser.execute((from) => {
		const list = (window as unknown as { __gate978moves?: { list: MoveRec[] } }).__gate978moves?.list ?? [];
		return JSON.parse(JSON.stringify(list.filter((r) => r.seq > from))) as MoveRec[];
	}, seq);
}

/** A trusted mousemove may be this far (px) from a point the gate itself put the pointer on and still count as the gate's. */
const MOVE_OWN_SLACK_PX = 4;
/** What the page saw between the gate resting the pointer and the press of its click. */
interface MovesBeforePress {
	/** The record holds the press (a trusted mousedown or pointerdown). */
	press_seen: boolean;
	/** Trusted mousemoves before the press (all of them, when the press is not in the record). */
	trusted: number;
	/** …of those, the ones not on a point the gate itself put the pointer on: a person's, or the browser's own. */
	off_own: number;
	/** The last trusted mousemove before the press. */
	last: { x: number; y: number } | null;
	/** Mousemoves the page dispatched itself (not trusted) in the record: the product's own, a fact only. */
	untrusted: number;
}
function movesBeforePress(recs: MoveRec[], own: Array<{ x: number; y: number }>): MovesBeforePress {
	const press = recs.findIndex((r) => r.trusted && (r.type === 'mousedown' || r.type === 'pointerdown'));
	const before = (press < 0 ? recs : recs.slice(0, press)).filter((r) => r.type === 'mousemove' && r.trusted);
	const last = before[before.length - 1];
	return {
		press_seen: press >= 0,
		trusted: before.length,
		off_own: before.filter((r) => !own.some((p) => Math.hypot(r.clientX - p.x, r.clientY - p.y) <= MOVE_OWN_SLACK_PX)).length,
		last: last ? { x: last.clientX, y: last.clientY } : null,
		untrusted: recs.filter((r) => r.type === 'mousemove' && !r.trusted).length,
	};
}

// --- the application in front (Issue #978, round 2) -------------------------------------------------

/** The application in front right now: its pid and name. */
interface FrontApp {
	pid: number;
	name: string;
	bundle_id?: string;
	exe?: string;
	/** It is the build under test. */
	app: boolean;
	error?: string;
}
/**
 * Who has the front (axtool `frontapp`: NSWorkspace's frontmost application). Never throws: with an axtool that has
 * no `frontapp`, the pid comes from `frontmost` and the name from ps; when nothing can tell, `error` says why.
 */
function frontApp(pid: number): FrontApp {
	try {
		const a = ax(['frontapp'])[0] ?? {};
		const p = Number(a.pid ?? 0);
		return { pid: p, name: String(a.name ?? ''), bundle_id: String(a.bundle_id ?? ''), exe: String(a.exe ?? ''), app: p === pid };
	} catch {
		try {
			const p = Number(ax(['frontmost'])[0]?.pid ?? 0);
			const name = p > 0 ? execFileSync('/bin/ps', ['-p', String(p), '-o', 'comm='], { encoding: 'utf8', timeout: 5_000 }).trim() : '';
			return { pid: p, name, app: p === pid };
		} catch (e) {
			return { pid: 0, name: '', app: false, error: String(e) };
		}
	}
}
/** ensureFront's own test, without a verdict: the app is frontmost with a focused window. */
function frontOk(pid: number): boolean {
	try {
		return (ri(['front', String(pid)])[0] as unknown as FrontInfo).ok;
	} catch {
		return false;
	}
}
/**
 * Ask the front back for the app the ways a background process has (axtool `raise`, then `activate`) and wait up
 * to `timeout` for it. Never throws and writes no row: the caller says what a front that did not come back means.
 */
async function takeFront(pid: number, timeout: number): Promise<boolean> {
	for (const how of [['raise', String(pid), '0'], ['activate', String(pid)]]) {
		try {
			ax(how);
		} catch {
			// The wait below tells.
		}
		const deadline = Date.now() + timeout / 2;
		while (Date.now() < deadline) {
			await pause(200);
			if (frontOk(pid)) return true;
		}
	}
	return frontOk(pid);
}
/** `document.hasFocus()` of the page (a fact next to the AX front: the page's own view of its window). */
async function pageHasFocus(): Promise<boolean | null> {
	try {
		return await browser.execute(() => document.hasFocus());
	} catch {
		return null;
	}
}

interface FrontLoss {
	/** ms since the wait began. */
	at_ms: number;
	/** Who had the front instead. */
	front: FrontApp;
	page_has_focus: boolean | null;
	/** The front came back after it was asked for. */
	back: boolean;
}
interface InFront<T> {
	value: T;
	ok: boolean;
	losses: FrontLoss[];
	/** How long the app had been in front without a break when the wait ended. */
	held_ms: number;
	waited_ms: number;
}
/**
 * waitFor, for something the product does only while its window is in front. The wait ends when `ok`, or when the
 * app has been in front for `hold` ms WITHOUT A BREAK and it is still not `ok` (the product had its time), or after
 * `cap` ms in all. Every step first reads the front (ensureFront's test); each time the app is not in front, who has
 * the front is kept, the front is asked back and the clock of `hold` starts again when it is back. So `!ok` with
 * `held_ms >= hold` is the product's, and `!ok` with `held_ms < hold` is the environment's (the front could not be
 * kept for that long).
 */
async function waitForInFront<T>(pid: number, read: () => Promise<T>, ok: (v: T) => boolean, hold: number, cap: number, step = 500): Promise<InFront<T>> {
	const began = Date.now();
	/** Since when the app has been in front without a break; null while it is not. */
	let heldSince: number | null = null;
	const held = () => (heldSince === null ? 0 : Date.now() - heldSince);
	const losses: FrontLoss[] = [];
	let value: T;
	for (;;) {
		if (frontOk(pid)) {
			heldSince ??= Date.now();
		} else {
			const loss: FrontLoss = { at_ms: Date.now() - began, front: frontApp(pid), page_has_focus: await pageHasFocus(), back: false };
			losses.push(loss);
			loss.back = await takeFront(pid, 5_000);
			heldSince = loss.back ? Date.now() : null;
		}
		value = await read();
		if (ok(value) || held() >= hold || Date.now() - began >= cap) break;
		await pause(step);
	}
	return { value, ok: ok(value), losses, held_ms: held(), waited_ms: Date.now() - began };
}

// --- a click a person got into (Issue #978, round 3) ------------------------------------------------

/** The real pointer may be this far (px) from where the gate left it and still count as not moved. */
const POINTER_SLACK_PX = 2;
/** The HID idle time may be this much (s) shorter than the time since the gate's own hover and still count as untouched. */
const HOVER_IDLE_SLACK_S = 0.05;

interface GlobalPoint {
	x: number;
	y: number;
}
/** A global point out of realinput's facts (`pointer_before`, `mouse`), when it is there. */
function pointOf(v: unknown): GlobalPoint | null {
	const p = v as { x?: unknown; y?: unknown } | null | undefined;
	return p && typeof p.x === 'number' && typeof p.y === 'number' ? { x: p.x, y: p.y } : null;
}
/** Where the real pointer is now (realinput `mouse`); null when it cannot be read. */
function pointerNow(): GlobalPoint | null {
	try {
		return pointOf(ri(['mouse'])[0]);
	} catch {
		return null;
	}
}

/** Whether anything but the gate touched the keyboard or the mouse while the pointer rested on the point. */
interface HoverIdle {
	/** Seconds since the last HID input (realinput `idle`), read just before the click; null when it cannot be read. */
	idle_seconds: number | null;
	/** Seconds since the gate's own hover (`realinput move`) returned, taken just before that reading. */
	since_hover_seconds: number;
	/** The idle time is shorter than that: an input that is not the gate's came in between. */
	touched: boolean;
}
/**
 * `since` = Date.now() right after the gate's hover returned. With no other input, the last HID input is the gate's
 * own (sent before `since`; realinput's HID events reset the idle time too) or an older one, so an idle time read
 * from now on is at least now − `since`. A shorter one = something else touched the keyboard or the mouse in
 * between. Never throws: an idle time that cannot be read is `touched: false` with `idle_seconds: null` (the
 * pointer's own check, pointerAtClick, still stands).
 */
function hoverIdle(since: number): HoverIdle {
	const sinceHover = (Date.now() - since) / 1000;
	let idle: number | null = null;
	try {
		const v = Number(ri(['idle'])[0]?.idle_seconds);
		idle = Number.isFinite(v) ? v : null;
	} catch {
		idle = null;
	}
	return { idle_seconds: idle, since_hover_seconds: sinceHover, touched: idle !== null && idle < sinceHover - HOVER_IDLE_SLACK_S };
}

/** Where the real pointer was when the click was sent, against where the gate's hover had left it. */
interface PointerAtClick {
	/** Where it is when nothing but the gate moved it since the hover; null when realinput did not say. */
	expected: GlobalPoint | null;
	/** realinput's `pointer_before` of the click (read just before the press is posted). */
	before: GlobalPoint | null;
	off_px: number | null;
	/** false = something else moved the pointer between the hover and the click; null = not known. */
	ok: boolean | null;
}
/**
 * `hid`: the hover's mouseMoved put the real pointer on `target`, and nothing of the gate moves it before the click.
 * `pid`: the events go to the process only, the real pointer stays where it was when the hover was sent (the
 * hover's own `pointer_before`).
 */
function pointerAtClick(route: 'pid' | 'hid', target: GlobalPoint, hoverFacts: Record<string, unknown> | undefined, clickFacts: unknown): PointerAtClick {
	const expected = route === 'hid' ? target : pointOf(hoverFacts?.pointer_before);
	const before = pointOf((clickFacts as Record<string, unknown> | null | undefined)?.pointer_before);
	if (!expected || !before) return { expected, before, off_px: null, ok: null };
	const off = Math.hypot(before.x - expected.x, before.y - expected.y);
	return { expected, before, off_px: Math.round(off * 10) / 10, ok: off <= POINTER_SLACK_PX };
}

/** Why a click that was sent is not read as the product's: a person got into it. The gate's row is `environment`. */
interface Disturbed {
	reason: string;
	facts: Record<string, unknown>;
}

/** Which application was in front around one real click. */
interface FrontAround {
	/** When the gate came to click, before it asked for the front (what happened since the click before). */
	on_entry: FrontApp;
	/** After the hover, just before the click was sent. */
	before_click: FrontApp;
	/** 0.3 s after the click. */
	after_click: FrontApp;
	/** 1.5 s after the click. */
	after_wait: FrontApp | null;
}

/** The IPC commands of `names` by name, with how often each was called. */
function ipcCounts(names: string[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const n of names) counts[n] = (counts[n] ?? 0) + 1;
	return counts;
}

/** The text a document tab shows (its start). */
async function docText(tabId: string): Promise<string | null> {
	return browser.execute((tid) => {
		const vm = document.querySelector(`.viewer-main[data-tab-id="${tid}"]`);
		return vm ? (vm.textContent ?? '').slice(0, 4_000) : null;
	}, tabId);
}

describe('Issue #978 — Command + click inside a TUI with mouse reporting (a fake Claude Code), in a Terminal session’s tab and a tmux tab', function () {
	this.timeout(900_000);
	let pid = 0;
	const root = localRoot;
	const tuiScript = base ? path.join(base, 'faketui.py') : '';
	const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';
	const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';

	/** The gate's tmux: always `-S <throwaway socket>`, never TMUX from this process (as the local gates). */
	function tmux(args: string[]): string {
		if (!tmuxSock || !base || !tmuxSock.startsWith(base)) throw new Error(`refusing tmux: the socket ${tmuxSock} is not under the gate's base ${base}`);
		return execFileSync(tmuxBin, ['-S', tmuxSock, ...args], {
			encoding: 'utf8',
			timeout: 15_000,
			env: {
				HOME: appHome,
				PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
				LANG: 'en_US.UTF-8',
				TERM: 'xterm-256color',
				SHELL: os.userInfo().shell ?? '/bin/zsh',
				TMUX_TMPDIR: tmuxTmp,
			},
		});
	}

	/** A terminal tab the fake TUI runs in. */
	interface Tui {
		/** `session` = the Terminal session New Session… made (G0〜G5); `tmux` = the session made outside Vellis (G0t〜G5t). */
		name: 'session' | 'tmux';
		tab: TabInfo;
		sid: number;
		/** Every byte the TUI received (its stdin), as it came. */
		log: string;
	}
	let viaSession: Tui | null = null;
	let viaTmux: Tui | null = null;
	/** G0 / G0t passed its first judgement: a click without Command is seen in the TUI's input. */
	const controlPassed: Record<Tui['name'], boolean> = { session: false, tmux: false };
	/** G0 / G0t came as far as judging that (passed or not). Not judged = the environment stopped the gate before it (round 3, 9). */
	const controlJudged: Record<Tui['name'], boolean> = { session: false, tmux: false };

	const logSize = (t: Tui) => (fs.existsSync(t.log) ? fs.statSync(t.log).size : 0);
	const clicksRow = async (t: Tui) => (await rows(t.tab.id))?.find((x) => x.startsWith('CLICKS ')) ?? null;

	/** Start the fake TUI in the terminal of `tab` and wait for its screen and for mouse reporting. */
	async function startTui(gate: string, name: Tui['name'], tab: TabInfo, sid: number): Promise<Tui> {
		if (!fs.existsSync(TUI_PYTHON)) environment(gate, `${TUI_PYTHON} is missing: the fake TUI cannot run`);
		const log = path.join(probeDir, `tui-${name}.in`);
		fs.rmSync(log, { force: true });
		fs.rmSync(`${log}.ready`, { force: true });
		await typeLine(gate, sid, `${CLEAR}; ${TUI_PYTHON} ${sq(tuiScript)} ${sq(log)}`);
		const drawn = await waitRows(tab.id, (rs) => rs.some((x) => x.includes(TUI_ROW.read)) && rs.some((x) => x === TUI_ROW.guide) && rs.some((x) => x === 'CLICKS 0') && fs.existsSync(`${log}.ready`), 20_000);
		if (!drawn.ok) environment(gate, 'the fake TUI did not draw its screen in the terminal', { rows: drawn.rows, ready: fs.existsSync(`${log}.ready`) });
		const mouse = await waitFor(() => hoverState(tab.id), (v) => !!v && v.mouse_reporting, 5_000);
		if (!mouse.ok) environment(gate, 'the terminal did not turn mouse reporting on after the TUI asked for it (`?1003h` `?1006h`): the condition of the symptoms is not there', { state: mouse.value, rows: drawn.rows });
		fact(gate, `the fake TUI runs in the ${name} tab: its rows are on screen and xterm.js reports the mouse`, { tab, rows: drawn.rows, log });
		return { name, tab, sid, log };
	}

	interface Shot {
		tabs: TabInfo[];
		alerts: number;
		mark: number;
		/** The length of the page's log of every IPC command before the click. */
		ipc: number;
		windows: number;
		logSize: number;
		clicksRow: string | null;
	}
	interface Clicked {
		tui: Tui;
		before: Shot;
		point: LinkPoint;
		/** Under the pointer resting on the point, just before the click (no modifier held). */
		hover: HoverState | null;
		click: RealClick;
		/** Every mouse report the TUI received from the hover to 1.2 s after the click. */
		sgr: Sgr[];
		/** The presses and releases among them. */
		buttons: Sgr[];
		clicksRow: string | null;
		/** Which application was in front around the click (round 2: another application took the front after a click). */
		front: FrontAround;
		/** `plugin:opener|open_url` calls from the click to 1.5 s after it (blocked in this run). */
		openUrlCalls: number;
		/** Every IPC command the page called from the click to 1.5 s after it, by name. */
		ipcAfter: Record<string, number>;
		/** Where the real pointer was when the click was sent, against where the hover had left it (round 3, 8). */
		pointer: PointerAtClick;
		/** The HID idle time just before the click against the time since the gate's hover (round 3, 8). */
		hoverIdle: HoverIdle | null;
		/** The page's mousemoves between the gate resting the pointer and the press (round 3, 10). */
		moves: MovesBeforePress;
	}
	/** What hoverAndClick hands back: the click, and why it is not read as the product's when a person got into it. */
	interface Hovered {
		hover: HoverState | null;
		click: RealClick;
		front: FrontAround;
		pointer: PointerAtClick;
		hoverIdle: HoverIdle | null;
		moves: MovesBeforePress;
		disturbed: Disturbed | null;
	}
	/**
	 * Where the pointer rests before the click: on the click's own point (`target`: xterm.js picks the link under the
	 * pointer on that move, as when a person points and clicks) or on the terminal's corner (`away`: the press then
	 * comes with no move of the pointer onto its cell — G5).
	 */
	type Rest = 'target' | 'away';

	/**
	 * Rest the real pointer on a viewport point of the TUI's terminal, read what xterm.js shows there, then send a real
	 * left click with `mods` — realClick's steps and guards, with the hover read in between. The click counts as arrived
	 * when the page saw its mousedown or, failing that, its pointerdown (a fix may cancel pointerdown on a link, and
	 * WebKit then fires no mousedown); it must have landed on the terminal with the Command flag as asked, otherwise it
	 * is the environment's failure, not the product's.
	 * The application in front is read when the gate comes to click (before the front is asked for), just before the
	 * click is sent and 0.3 s after it: in round 1 another application (Google Chrome) had the front right after a
	 * real Command + click, for a reason not known, and the rows did not say when it came.
	 * A click a person got into is not the product's (round 3, 8). When the keyboard or the mouse was touched while the
	 * pointer rested on the point (hoverIdle), the click is not sent and the gate stops here as `environment`. When the
	 * click went out with the real pointer somewhere else than where the hover had left it (pointerAtClick), `disturbed`
	 * says so and the caller stops as `environment` once it has read what that click did (clickOn).
	 * `rest` = `away` (G5): the pointer rests on the terminal's corner instead, for as long, and the click goes
	 * straight to the point; `hover` is then what xterm.js shows with the pointer on that corner, and the pointer
	 * must be there when the click is sent.
	 */
	async function hoverAndClick(gate: string, t: Tui, client: { x: number; y: number }, mods: string[], rest: Rest = 'target'): Promise<Hovered> {
		if (realInputBlocked) environment(gate, `no real input in this run: ${realInputBlocked}`);
		if (screenLocked()) environment(gate, 'the screen is locked (CGSSessionScreenIsLocked)');
		const onEntry = frontApp(pid);
		if (!onEntry.app) fact(gate, 'another application had the front when the gate came to click (the front is asked back next)', { front_on_entry: onEntry, page_has_focus: await pageHasFocus(), tab: t.name });
		await ensureFront(gate, pid);
		refreshFrame(pid);
		userIdleCheck(gate);
		const route = screen!.route;
		const panel = await terminalRect(t.tab.id);
		if (!panel) environment(gate, `the terminal of the TUI’s tab (${t.name}) is not on screen`);
		const awayClient = { x: Math.round(panel.x + panel.width - 14), y: Math.round(panel.y + panel.height - 14) };
		const away = toScreen(awayClient.x, awayClient.y);
		const s = toScreen(client.x, client.y);
		/** Where the gate leaves the real pointer before the click (screen), and every point it puts it on (viewport). */
		const restAt = rest === 'away' ? away : s;
		const ownPoints = rest === 'away' ? [awayClient] : [awayClient, client];
		const beforeMouse = (await mouseRecs()).length;
		const beforePointer = (await pointerRecs()).length;
		let beforeMoves = 0;
		let hover: HoverState | null = null;
		let hoverFacts: Record<string, unknown> | undefined;
		let idle: HoverIdle | null = null;
		let facts: unknown;
		let beforeClick: FrontApp = onEntry;
		try {
			hoverFacts = ri(['move', String(pid), String(away.x), String(away.y), route])[0];
			await pause(200);
			// From here on the page's trusted mousemoves are the gate's own (on `ownPoints`) or somebody else's.
			beforeMoves = await moveSeq();
			if (rest === 'target') hoverFacts = ri(['move', String(pid), String(s.x), String(s.y), route])[0];
			const hoverSince = Date.now();
			await pause(700);
			hover = await hoverState(t.tab.id);
			beforeClick = frontApp(pid);
			// Round 3, 8: a person at the keyboard or the mouse while the pointer rested here — the click is not sent.
			idle = hoverIdle(hoverSince);
			if (!idle.touched) facts = ri(['click', String(pid), String(s.x), String(s.y), ...mods, route])[0];
		} catch (e) {
			environment(gate, `realinput refused the hover or the click: ${String(e)}`, { screen: s, client, front: { on_entry: onEntry, now: frontApp(pid) } });
		}
		lastOwnInput = Date.now();
		if (idle?.touched) {
			environment(
				gate,
				`the keyboard or the mouse was touched while the gate’s pointer rested before its click: the HID idle time was ${idle.idle_seconds?.toFixed(2)} s only ${idle.since_hover_seconds.toFixed(2)} s after the gate’s own move of the pointer (a person at the machine); the ${mods.length ? mods.join('+') + ' + ' : ''}click was not sent`,
				{ tab: t.name, rest, client, screen: s, route, hover_idle: idle, pointer_now: pointerNow(), hover_facts: hoverFacts, hover_without_command: hover, moves_before_press: movesBeforePress(await moveRecsSince(beforeMoves), ownPoints), front: { on_entry: onEntry, before_click: beforeClick, now: frontApp(pid) } },
			);
		}
		await pause(300);
		const front: FrontAround = { on_entry: onEntry, before_click: beforeClick, after_click: frontApp(pid), after_wait: null };
		const mousedown = (await mouseRecs()).slice(beforeMouse).find((m) => m.type === 'mousedown');
		const pointerdown = (await pointerRecs()).slice(beforePointer).find((m) => m.type === 'pointerdown');
		const down = mousedown ?? pointerdown;
		const pointer = pointerAtClick(route, restAt, hoverFacts, facts);
		const moves = movesBeforePress(await moveRecsSince(beforeMoves), ownPoints);
		fact(gate, `real click sent (${mods.length ? mods.join('+') + ' + ' : ''}click${rest === 'away' ? ', the pointer resting on the terminal’s corner: no move onto the point first' : ''})`, { rest, client, screen: s, route, mousedown, pointerdown, facts, front, pointer_at_click: pointer, hover_idle: idle, moves_before_press: moves });
		const click: RealClick = { screen: s, down, facts };
		if (pointer.ok === false) {
			// Round 3, 8: the click went out under a pointer something else had moved. Not judged; the caller reads what
			// it did and stops as `environment`.
			const at = (p: GlobalPoint | null) => (p ? `(${Math.round(p.x)}, ${Math.round(p.y)})` : '?');
			const reason = `the real pointer was not where the gate had left it when the click was sent: ${at(pointer.before)} against ${at(pointer.expected)}, ${pointer.off_px} px off (realinput’s pointer_before) — something else moved the mouse between the gate’s move and its click (a person at the machine), so what the click met is not what the gate set up`;
			return { hover, click, front, pointer, hoverIdle: idle, moves, disturbed: { reason, facts: { rest, client, screen: s, route, pointer_at_click: pointer, hover_idle: idle, hover_facts: hoverFacts } } };
		}
		if (!down) environment(gate, 'the page saw neither a mousedown nor a pointerdown from the real click', { client, screen: s, facts });
		if (!down.inXterm) environment(gate, `the real click landed on ${down.target}, not on the terminal`, { client, screen: s, down });
		const wantMeta = mods.includes('cmd');
		if (down.meta !== wantMeta) environment(gate, `the click arrived with metaKey=${down.meta}, asked ${wantMeta}`, { down });
		return { hover, click, front, pointer, hoverIdle: idle, moves, disturbed: null };
	}

	/**
	 * A real click (with `mods`) on character `charIndex` of `text` in the TUI's row that holds `needle`. The TUI's
	 * tab is brought to the front first. What the TUI received is read from its input file from before the hover.
	 * A click a person got into (hoverAndClick's `disturbed`) ends here as `environment`, after its fact row: no
	 * judgement of the caller reads it.
	 */
	async function clickOn(gate: string, t: Tui | null, needle: string, text: string, mods: string[], charIndex = 2, rest: Rest = 'target'): Promise<Clicked> {
		if (!t) environment(gate, 'the fake TUI is not running in this tab (its G0 did not get that far)');
		if (!(await activateTab(t.tab.id))) environment(gate, `the TUI’s tab (${t.name}) did not come to the front`);
		const shown = await waitRows(t.tab.id, (rs) => rs.some((x) => x.includes(needle)), 8_000);
		if (!shown.ok) environment(gate, `the TUI’s row “${needle}” is not on the terminal’s rows (the TUI ended, or the row did not survive: in tmux, a client without UTF-8 or a narrow pane)`, { rows: shown.rows });
		const pt = await linkPoint(t.tab.id, needle, text, charIndex);
		if (!pt.ok) environment(gate, `“${text}” is not on screen: ${pt.why}`, { point: pt });
		const before: Shot = { tabs: await tabs(), alerts: (await alerts()).length, mark: (await captured()).length, ipc: (await readGateRecord()).ipc.length, windows: standardWindows(pid).length, logSize: logSize(t), clicksRow: await clicksRow(t) };
		const client = { x: pt.x!, y: pt.y! };
		const { hover, click, front, pointer, hoverIdle: idle, moves, disturbed } = await hoverAndClick(gate, t, client, mods, rest);
		await pause(1_200);
		front.after_wait = frontApp(pid);
		const openUrlCalls = (await captured()).slice(before.mark).filter((x) => x.cmd === OPEN_URL).length;
		const ipcAfter = ipcCounts((await readGateRecord()).ipc.slice(before.ipc));
		const bytes = fs.existsSync(t.log) ? fs.readFileSync(t.log).subarray(before.logSize) : Buffer.alloc(0);
		const sgr = sgrIn(bytes);
		const clicked: Clicked = { tui: t, before, point: pt, hover, click, sgr, buttons: sgr.filter(isButton), clicksRow: await clicksRow(t), front, openUrlCalls, ipcAfter, pointer, hoverIdle: idle, moves };
		fact(gate, `what the app (the fake TUI, ${t.name} tab) received around the ${mods.length ? mods.join('+') + ' + ' : ''}click on “${text}” (character ${charIndex})`, evidence(clicked));
		if (disturbed) environment(gate, disturbed.reason, { ...disturbed.facts, tabs_after: await tabs(), ...evidence(clicked) });
		return clicked;
	}

	/**
	 * What every row of a click carries. The front: `front_left_the_app` = the app was in front just before the click and
	 * another application was in front 0.3 s or 1.5 s after it; `front_left_without_open_url` = that, with no
	 * `plugin:opener|open_url` call by then (the call is blocked in this run, so it cannot bring a browser to the front
	 * either way; `ipc_after_click` names every command the page did call). `front_at_this_row` is read when the row is
	 * written (a judgement comes seconds after its click). `pointer_at_click` / `hover_idle` (round 3, 8): where the real
	 * pointer was when the click was sent against where the hover had left it, and the HID idle time just before the
	 * click against the time since the hover — a judged click has `ok` true (or not known) and `touched` false.
	 * `moves_before_press` (round 3, 10): the page's trusted mousemoves between the gate resting the pointer and the
	 * press, how many of them were not on the gate's own points, and the mousemoves the page dispatched itself.
	 * `hover_without_command` is read with the pointer where the gate rested it: on the click's point, or (G5) on the
	 * terminal's corner.
	 */
	function evidence(c: Clicked): Record<string, unknown> {
		const left = c.front.before_click.app && (!c.front.after_click.app || (c.front.after_wait !== null && !c.front.after_wait.app));
		return {
			tab: c.tui.name,
			app_received_buttons: sgrBrief(c.buttons),
			app_received_all: sgrBrief(c.sgr),
			clicks_row: { before: c.before.clicksRow, after: c.clicksRow },
			hover_without_command: c.hover,
			down: c.click.down,
			control_passed: controlPassed[c.tui.name],
			front: c.front,
			front_left_the_app: left,
			open_url_calls: c.openUrlCalls,
			front_left_without_open_url: left && c.openUrlCalls === 0,
			ipc_after_click: c.ipcAfter,
			front_at_this_row: frontApp(pid),
			pointer_at_click: c.pointer,
			hover_idle: c.hoverIdle,
			moves_before_press: c.moves,
		};
	}

	/**
	 * (A): the click on a link left no press / release in the TUI's input. False when the control did not pass.
	 * When the control was never judged in this tab (the environment stopped G0 / G0t before it — round 3, 9), an empty
	 * input proves nothing and that is not the product's either: one `environment` row for this gate, no judgement;
	 * the `it` goes on with its other judgements. Never green (the verdict counts the row).
	 */
	function judgeNotSent(gate: string, c: Clicked, what: string): void {
		if (!controlJudged[c.tui.name]) {
			const reason = `(A) for the Command + click on ${what} cannot be judged: the control of the ${c.tui.name} tab (${c.tui.name === 'tmux' ? 'G0t' : 'G0'}) was stopped by the environment before it was judged, so no press / release in the fake TUI’s input proves nothing`;
			environments.push(`${gate}: ${reason}`);
			report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...evidence(c) });
			return;
		}
		judge(gate, `(A) the Command + click on ${what} was NOT sent to the app: no SGR press / release (ESC[<…M / m) in the fake TUI’s input (the control of G0 passed in this tab)`, controlPassed[c.tui.name] && c.buttons.length === 0, evidence(c));
	}
	/** In G2〜G4: (A) is judged only for a click whose link opened. */
	function judgeNotSentIfOpened(gate: string, c: Clicked, opened: boolean, what: string): void {
		if (opened) judgeNotSent(gate, c, what);
		else fact(gate, `not judged: whether the click on ${what} reached the app — its link did not open, so for the terminal it was not a click on a link`, evidence(c));
	}

	async function judgeNothingOpened(gate: string, c: Clicked, what: string): Promise<void> {
		await pause(1_500);
		const after = await tabs();
		const ipc = (await captured()).slice(c.before.mark).filter((x) => x.cmd === 'new_window' || x.cmd === OPEN_URL || OPEN_CMDS.includes(x.cmd));
		judge(gate, `${what} opens nothing: no tab, no window, no alert, no open command, the TUI’s tab still in front`, after.length === c.before.tabs.length && frontTab(after)?.id === c.tui.tab.id && ipc.length === 0 && (await alerts()).length === c.before.alerts && standardWindows(pid).length === c.before.windows, { tab: c.tui.name, after, ipc: ipc.map((x) => x.cmd) });
	}

	/** The tab in front is `title`'s and not the TUI's (within 10 s). */
	async function waitFrontDoc(c: Clicked, title: string): Promise<{ ok: boolean; front: TabInfo | null; after: TabInfo[] }> {
		const r = await waitFor(tabs, (list) => {
			const f = frontTab(list);
			return !!f && f.title === title && f.id !== c.tui.tab.id;
		}, 10_000);
		return { ok: r.ok, front: frontTab(r.value), after: r.value };
	}

	/**
	 * After a Command + click: the file `rel` (under the root) is in front as a Vellis tab and shows `marker`. When it
	 * is not, the row keeps what happened instead: the open commands, the alerts and the file's row in the tree.
	 */
	async function judgeDoc(gate: string, c: Clicked, rel: string, marker: string, what: string): Promise<boolean> {
		const title = path.basename(rel);
		const o = await waitFrontDoc(c, title);
		const text = o.ok && o.front ? (await waitFor(() => docText(o.front!.id), (v) => !!v && v.includes(marker), 10_000)).value : null;
		const opens = (await captured()).slice(c.before.mark).filter((x) => x.cmd === 'new_window' || OPEN_CMDS.includes(x.cmd));
		return judge(gate, `${what}: Command + click brings ${title} to the front as a Vellis tab, showing its text (“${marker}”)`, o.ok && !!text && text.includes(marker), {
			front: o.front,
			was_open_before: c.before.tabs.some((x) => x.title === title),
			text: text?.slice(0, 160) ?? null,
			open_commands: opens.map((x) => ({ cmd: x.cmd, ok: x.ok, args: x.args })),
			alerts_added: (await alerts()).slice(c.before.alerts),
			tree: await explorerRow(fileUri(path.join(root, rel))),
			...evidence(c),
		});
	}

	/** After a Command + click: the page asked the opener for `url` exactly once (blocked here: no browser). */
	async function judgeBrowser(gate: string, c: Clicked, url: string, what: string): Promise<boolean> {
		const read = async () => (await captured()).slice(c.before.mark).filter((x) => x.cmd === OPEN_URL);
		await waitFor(read, (v) => v.length > 0, 8_000);
		await pause(800);
		const opens = await read();
		const urlOf = (x: CapturedIpc) => ((x.args as { url?: unknown } | null)?.url ?? null) as string | null;
		return judge(gate, `${what}: Command + click asks for the browser — ${OPEN_URL} exactly once with ${url} (blocked at the fetch layer in this run, so no browser opens)`, opens.length === 1 && urlOf(opens[0]!) === url && opens[0]!.ok === false, {
			open_url: opens.map((x) => ({ url: urlOf(x), ok: x.ok })),
			alerts_added: (await alerts()).slice(c.before.alerts),
			front_after: frontTab(await tabs()),
			...evidence(c),
		});
	}

	// --- the gates, for either tab -------------------------------------------------------------

	async function control(gate: string, t: Tui): Promise<void> {
		const without = await clickOn(gate, t, TUI_ROW.guide, 'docs/guide.md', []);
		controlPassed[t.name] = isPressRelease(without.buttons);
		controlJudged[t.name] = true;
		must(gate, 'the control: a click WITHOUT Command on a link reaches the app as before — one SGR press and its release in the fake TUI’s input', controlPassed[t.name], evidence(without));
		await judgeNothingOpened(gate, without, 'the click without Command on the link');
		const off = await clickOn(gate, t, TUI_ROW.words, 'plain', ['cmd']);
		judge(gate, 'a Command + click where there is NO link reaches the app as before — one SGR press and its release', isPressRelease(off.buttons), evidence(off));
		await judgeNothingOpened(gate, off, 'the Command + click off a link');
	}

	async function symptom1(gate: string, t: Tui | null): Promise<void> {
		const c = await clickOn(gate, t, TUI_ROW.guide, 'docs/guide.md', ['cmd']);
		const o = await waitFrontDoc(c, 'guide.md');
		const face = o.ok && o.front ? (await waitFor(() => mdFace(o.front!.id), (v) => !!v && v.h1.includes('req76 guide'), 10_000)).value : null;
		judge(gate, 'symptom 1: Command + click on docs/guide.md brings guide.md to the front as a Vellis tab, rendered (h1 “req76 guide”, not Raw Source nor the code face)', o.ok && !!face && face.h1.includes('req76 guide') && !face.raw && !face.code, { front: o.front, was_open_before: c.before.tabs.some((x) => x.title === 'guide.md'), face, ...evidence(c) });
		judgeNotSent(gate, c, 'docs/guide.md');
	}

	/**
	 * G5 / G5t (round 3, 10): symptom 1 for a press with NO move of the pointer onto its cell first. The pointer rests
	 * on the terminal's corner; the Command + click goes straight to `docs/guide.md`. The gate's condition — the
	 * page saw the press, and no trusted mousemove off that corner before it — is checked first: without it the click
	 * was G1's case again (or a person's hand), and the gate is `environment`. guide.md is open since G1 / G1t, so
	 * “opens” = its tab comes to the front (判断の記録 2).
	 */
	async function noMoveFirst(gate: string, t: Tui | null): Promise<void> {
		const c = await clickOn(gate, t, TUI_ROW.guide, 'docs/guide.md', ['cmd'], 2, 'away');
		if (!c.moves.press_seen || c.moves.off_own > 0) {
			environment(
				gate,
				c.moves.press_seen
					? `the press did not come with no move of the pointer first: the page saw ${c.moves.off_own} trusted mousemove(s) off the corner the gate rested the pointer on before the press (a person at the mouse, or the browser moving the pointer for the press) — not this gate’s case`
					: 'the page’s record of moves and presses does not hold the press of the click, so whether a move came before it cannot be told',
				evidence(c),
			);
		}
		const o = await waitFrontDoc(c, 'guide.md');
		const face = o.ok && o.front ? (await waitFor(() => mdFace(o.front!.id), (v) => !!v && v.h1.includes('req76 guide'), 10_000)).value : null;
		judge(gate, 'a Command + click on docs/guide.md with NO move of the pointer onto it first (the pointer rested on the terminal’s corner) brings guide.md to the front as a Vellis tab, rendered (h1 “req76 guide”, not Raw Source nor the code face)', o.ok && !!face && face.h1.includes('req76 guide') && !face.raw && !face.code, { front: o.front, was_open_before: c.before.tabs.some((x) => x.title === 'guide.md'), face, ...evidence(c) });
		judgeNotSent(gate, c, 'docs/guide.md (no move onto it first)');
	}

	async function symptom2(gate: string, t: Tui | null): Promise<void> {
		const read = await clickOn(gate, t, TUI_ROW.read, 'package.json', ['cmd']);
		judgeNotSentIfOpened(gate, read, await judgeDoc(gate, read, 'package.json', 'req76-gate-978-package', 'symptom 2 (B) — `⏺ Read(package.json)`, a name without `/` inside the parentheses'), 'package.json');
		const config = await clickOn(gate, t, TUI_ROW.config, 'src/data/config.json', ['cmd']);
		judgeNotSentIfOpened(gate, config, await judgeDoc(gate, config, 'src/data/config.json', 'req76-gate-978-config', 'symptom 2 — `src/data/config.json`, a JSON file with a `/`'), 'src/data/config.json');
	}

	async function symptom3(gate: string, t: Tui | null): Promise<void> {
		const url = await clickOn(gate, t, TUI_ROW.url, TUI_URL, ['cmd'], 12);
		judgeNotSentIfOpened(gate, url, await judgeBrowser(gate, url, TUI_URL, 'symptom 3 — the plain URL'), 'the plain URL');
		const osc8 = await clickOn(gate, t, TUI_ROW.osc8, TUI_OSC8_LABEL, ['cmd'], 4);
		judgeNotSentIfOpened(gate, osc8, await judgeBrowser(gate, osc8, TUI_URL_OSC8, `symptom 3 — the OSC 8 hyperlink shown as “${TUI_OSC8_LABEL}”`), 'the OSC 8 hyperlink');
	}

	async function afterWide(gate: string, t: Tui | null): Promise<void> {
		const url = await clickOn(gate, t, TUI_ROW.wideUrl, TUI_URL_WIDE, ['cmd'], TUI_URL_WIDE.length - 1);
		judgeNotSentIfOpened(gate, url, await judgeBrowser(gate, url, TUI_URL_WIDE, 'a candidate for symptom 3 — the LAST character of a URL after full-width characters (`参照: `)'), 'the URL after full-width characters');
		const pathLink = await clickOn(gate, t, TUI_ROW.widePath, 'docs/abs.md', ['cmd'], 'docs/abs.md'.length - 1);
		judgeNotSentIfOpened(gate, pathLink, await judgeDoc(gate, pathLink, 'docs/abs.md', 'req76 abs', 'the LAST character of a path after full-width characters (`更新: docs/abs.md`)'), 'the path after full-width characters');
	}

	before(async function () {
		if (!DEVICE || VARIANT !== 'tui') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_GATE_REQ76_BASE: base, VELLIS_E2E_APP_HOME: appHome })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/req76-gate.sh tui)`);
		}
		for (const f of ['docs/guide.md', 'docs/abs.md', 'package.json', 'src/data/config.json']) {
			if (!fs.existsSync(path.join(root, f))) throw new Error(`fixture ${f} is missing in ${root} (req76-fixtures.sh)`);
		}
		if (!fs.existsSync(tuiScript)) throw new Error(`the fake TUI ${tuiScript} is missing (req76-fixtures.sh copies scripts/gate-device/req76-fake-tui.py)`);
		pid = await setup();
		// No http(s) link may reach a browser from a gate: the opener is blocked for the whole run, its calls kept.
		await setIpcBlock([OPEN_URL]);
		await setIpcCapture([...CAPTURE, OPEN_URL]);
		await installPointerHook();
		await installMoveHook();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, root, base, tmuxTmp, tmuxSock, tmuxBin, tuiScript, python: TUI_PYTHON, shell: os.userInfo().shell });
		await waitForExplorerRow(fileUri(`${root}/docs`), { timeout: 30_000 });
		await calibrate(pid);
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'tui') return;
		// For reading a front that changed (round 2): every IPC command of the run by name — an opener other than
		// open_url would be here — every open_url call (all blocked) and who has the front at the end.
		try {
			const urlOf = (x: CapturedIpc) => ((x.args as { url?: unknown } | null)?.url ?? null) as string | null;
			fact('teardown', 'every IPC command the page called in this run, by name; the open_url calls; the application in front at the end', {
				ipc: ipcCounts((await readGateRecord()).ipc),
				open_url: (await captured()).filter((x) => x.cmd === OPEN_URL).map((x) => ({ seq: x.seq, url: urlOf(x), ok: x.ok })),
				front: pid ? frontApp(pid) : null,
			});
		} catch (e) {
			fact('teardown', 'the IPC log could not be read', { error: String(e) });
		}
		// `q` ends the fake TUIs (they put the terminal back); the tabs and the tmux server go with the app.
		for (const t of [viaSession, viaTmux]) {
			if (t) await invokeFromPage('terminal_write', { id: t.sid, data: [0x71] }).catch(() => undefined);
		}
		try {
			if (tmuxBin && tmuxSock && fs.existsSync(tmuxSock)) tmux(['kill-server']);
		} catch (e) {
			fact('teardown', 'tmux kill-server failed', { error: String(e) });
		}
		await setIpcBlock([]).catch(() => undefined);
		await restoreRenderer().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
	});

	it('G0: in a Terminal session’s tab (New Session… ▸ Terminal), the fake TUI turns mouse reporting on; a click without Command and a Command + click off a link reach it', async () => {
		requireThrowawayTmux('G0');
		// The spec starts the throwaway server first with its settings (and the session of G0t), so the session New
		// Session… makes runs under the same server as G0t's.
		tmux(['-f', path.join(base, 'tmux.conf'), 'new-session', '-d', '-s', TUI_TMUX_SESSION, '-x', '120', '-y', '32', '-c', root]);
		const t = await startTerminal('G0', () => newTerminalSession('G0'), 'tmux_open', 20_000);
		fact('G0', 'the session New Session… made (tmux_new_session)', { made: t.made, tab: t.tab });
		viaSession = await startTui('G0', 'session', t.tab, t.sid);
		await control('G0', viaSession);
	});

	it('G1: symptom 1 — Command + click on docs/guide.md opens it as a Vellis tab and is not sent to the TUI', async () => {
		await symptom1('G1', viaSession);
	});

	it('G2: symptom 2 — Command + click on Read(package.json) and on src/data/config.json opens each JSON file as a Vellis tab', async () => {
		await symptom2('G2', viaSession);
	});

	it('G3: symptom 3 — Command + click on a plain URL and on an OSC 8 hyperlink asks for the browser (open_url, blocked here)', async () => {
		await symptom3('G3', viaSession);
	});

	it('G4: after full-width characters, a URL and a path open when their last character is Command + clicked', async () => {
		await afterWide('G4', viaSession);
	});

	it('G5: a Command + click on docs/guide.md with no move of the pointer onto it first opens it and is not sent to the TUI', async () => {
		await noMoveFirst('G5', viaSession);
	});

	it('G0t: in the tab of a session made outside Vellis, the fake TUI turns mouse reporting on through tmux; the same two clicks reach it', async () => {
		if (!tmuxBin) environment('G0t', 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux)');
		if (!tmuxTmp || !tmuxTmp.startsWith(base)) environment('G0t', `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder; refusing to touch tmux`);
		// Made by G0 (the server's first session); made here when G0 did not get that far.
		const have = fs.existsSync(tmuxSock) ? tmux(['list-sessions', '-F', '#{session_name}']).split('\n') : [];
		if (!have.includes(TUI_TMUX_SESSION)) tmux(['-f', path.join(base, 'tmux.conf'), 'new-session', '-d', '-s', TUI_TMUX_SESSION, '-x', '120', '-y', '32', '-c', root]);
		fact('G0t', 'the sessions on the throwaway tmux server; its `mouse` option is the default', { sessions: tmux(['list-sessions', '-F', '#{session_name}\t#{session_path}']), mouse: tmux(['show-options', '-gv', 'mouse']).trim() });
		// The Sessions panel reads again only while its window is in front (req-95.md 契約4 の 5), so a row that does not
		// come while another application has the front is not the product's. As G1〜G4 do before a click, the app is
		// brought to the front first (it stops as `environment` when it cannot be), and the front is watched while the
		// row is waited for.
		const frontOnEntry = frontApp(pid);
		if (!frontOnEntry.app) await takeFront(pid, 5_000);
		await ensureFront('G0t', pid);
		fact('G0t', 'the app is in front before the Sessions panel’s row is waited for', { front_on_entry: frontOnEntry, front: frontApp(pid), page_has_focus: await pageHasFocus() });
		const ipcMark = (await readGateRecord()).ipc.length;
		// The Sessions panel: New Session… reveals it with its kind menu; the menu is not used (Escape).
		await openLaunchMenu('G0t');
		await closeLaunchMenu();
		// The judgement is the same as before (the row is in the panel within 20 s); the 20 s now are 20 s of the app
		// in front without a break (60 s at most in all, when the front is lost and taken back in between).
		const row = await waitForInFront(
			pid,
			() =>
				browser.execute(
					(name) => Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"] .tmux-row-name')).some((e) => (e.textContent ?? '').trim() === name),
					TUI_TMUX_SESSION,
				),
			(v) => v,
			TMUX_ROW_HOLD_MS,
			TMUX_ROW_CAP_MS,
		);
		const waited = {
			held_ms: row.held_ms,
			waited_ms: row.waited_ms,
			front_losses: row.losses,
			front: frontApp(pid),
			page_has_focus: await pageHasFocus(),
			/** How often the panel asked for the list since it was revealed (0 = it never listed again). */
			tmux_list_calls: (await readGateRecord()).ipc.slice(ipcMark).filter((c) => c === 'tmux_list').length,
			rows: await browser.execute(() => Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"]')).map((r) => (r.textContent ?? '').trim().slice(0, 80))),
		};
		if (!row.ok && row.held_ms < TMUX_ROW_HOLD_MS) {
			environment('G0t', `the app did not stay frontmost with a focused window for ${TMUX_ROW_HOLD_MS / 1000} s while the Sessions panel’s row was waited for (front_losses says who had the front); the panel reads again only while its window is in front, so the missing row is not the product’s`, waited);
		}
		if (row.losses.length) fact('G0t', 'the app lost the front while the Sessions panel’s row was waited for; the front was asked back each time', waited);
		must('G0t', 'the Sessions panel lists the session', row.ok, waited);
		const t = await startTerminal(
			'G0t',
			async () => {
				await browser.execute((name) => {
					Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"]'))
						.find((r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === name)
						?.click();
				}, TUI_TMUX_SESSION);
			},
			'tmux_open',
			20_000,
		);
		const clients = tmux(['list-clients', '-F', '#{session_name}\t#{client_termname}\t#{client_termfeatures}']);
		must('G0t', 'the app’s tmux client is attached to the throwaway server', clients.split('\n').some((l) => l.split('\t')[0] === TUI_TMUX_SESSION), { clients });
		viaTmux = await startTui('G0t', 'tmux', t.tab, t.sid);
		fact('G0t', 'the pane as tmux sees it (mouse_any_flag mouse_sgr_flag alternate_on command) and the client’s terminal features (OSC 8 needs `hyperlinks`)', {
			pane: tmux(['list-panes', '-t', TUI_TMUX_SESSION, '-F', '#{mouse_any_flag} #{mouse_sgr_flag} #{alternate_on} #{pane_current_command}']).trim(),
			clients,
		});
		await control('G0t', viaTmux);
	});

	it('G1t: symptom 1 in the tmux tab — Command + click on docs/guide.md opens it and is not relayed to the TUI', async () => {
		await symptom1('G1t', viaTmux);
	});

	it('G2t: symptom 2 in the tmux tab — Read(package.json) and src/data/config.json open as Vellis tabs', async () => {
		await symptom2('G2t', viaTmux);
	});

	it('G3t: symptom 3 in the tmux tab — a plain URL and an OSC 8 hyperlink ask for the browser (open_url, blocked here)', async () => {
		await symptom3('G3t', viaTmux);
	});

	it('G4t: in the tmux tab, a URL and a path after full-width characters open when their last character is Command + clicked', async () => {
		await afterWide('G4t', viaTmux);
	});

	it('G5t: in the tmux tab, a Command + click on docs/guide.md with no move of the pointer onto it first opens it and is not relayed to the TUI', async () => {
		await noMoveFirst('G5t', viaTmux);
	});

	it('tui verdict: every gate judged, none failed, none stopped by the environment', () => {
		const expected = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G0t', 'G1t', 'G2t', 'G3t', 'G4t', 'G5t'];
		const missing = expected.filter((g) => !judged.has(g));
		report(REPORT, { gate: 'verdict', variant: VARIANT, pass: fails.length === 0 && environments.length === 0 && missing.length === 0, fails, environments, missing });
		if (fails.length || environments.length || missing.length) {
			throw new Error(`req76 tui (Issue #978): ${fails.length} failed, ${environments.length} environment, ${missing.length} not judged — ${JSON.stringify({ fails, environments, missing })}`);
		}
	});
});
