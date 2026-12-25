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
 * Requirement #131 (a Git host's link opens in the default browser with Command + Option + click) — AC-131-9, the
 * device gate (docs/requirements/req-131.md 契約2 の 1・2・周回0).
 *
 * The same place, tools and links as the gate of requirement #99 (req99-gate.e2e.ts): a webdriver build on a real,
 * unlocked screen; the root, throwaway home and tmux server of req76-fixtures.sh; REAL clicks (realinput, pinned to
 * the pid of the build under test) on the link's own characters.
 *
 * Nothing leaves the machine. For the whole run the page's IPC is wrapped at the fetch layer (gate-helpers):
 * `plugin:opener|open_url`, `web_tab_create` and `web_tab_navigate` are BLOCKED and their calls kept. No browser opens
 * and nothing is loaded from github.com; the URL handed over is read from the blocked call.
 *
 * The links (the same text in scripts/gate-device/req99-fake-tui.py):
 *   Q1 https://github.com/firstfournotes/vellis-gate-99/issues/1      a plain GitHub URL
 *   Q2 open-gh-99   (OSC 8 → https://github.com/firstfournotes/vellis-gate-99/pull/2)
 *
 * `local` (VELLIS_GATE_VARIANT; run-gate-spec.sh req131 local): a plain shell in a Terminal session's tab prints the rows.
 *  - W0  File ▸ New Session… ▸ Terminal: its tab (`tmux_open` answered) with the shell's prompt; the control of the instruments: a real drag over the words of Q4 makes a
 *        selection the gate can see, a plain click takes it away, and the line typed by the gate is seen as `terminal_write`
 *  - W1  Command + Option + click on Q1: `open_url` exactly once with exactly Q1's URL; no new tab, no `web_tab_create`;
 *        no selection is left, also after the pointer moved on; nothing was sent to the shell (no `terminal_write`:
 *        xterm.js answers an Option + click with arrow keys that move the cursor)
 *  - W2  the same on Q2 (OSC 8), with the target's URL
 *  - W3  Command + click on Q1: a Web tab only (as requirement #99), no `open_url`
 *  - W4  Command + click on Q2: the same
 *
 * `tui` (run-gate-spec.sh req131 tui): the fake TUI (alternate screen, mouse reporting `?1003h` `?1006h`, as Claude
 * Code; every byte it receives goes to a file) in the tab of a Terminal session made by New Session… ▸ Terminal (T0〜T4) and in
 * the tab of a session the spec made outside Vellis, opened from its row in the Sessions panel (T0t〜T4t); both on the
 * throwaway tmux server. T1・T2 = W1・W2 (the "nothing sent" part is: no button press / release reached the TUI), T3・T4 =
 * W3・W4. T0 / T0t send one click WITHOUT any key on Q1 as the control: it must reach the TUI and open nothing.
 *
 * One JSON line per judgement in `$VELLIS_GATE_SHOTS/req131-report.jsonl` (`pass`; a line without `pass` is a fact;
 * `gate: "environment"` = the environment stopped that gate, not the product). The last `it` of each variant fails when
 * any judgement failed, any gate was stopped by the environment or any gate was never judged.
 *
 * 判断の記録 (test-writer 2026-12-23):
 *  1. A spec of its own (as req99's note 1 and 4: a spec file cannot be imported, so the helpers are copies). The fake
 *     TUI, the fixtures and the run-gate-spec.sh branch are req99's, shared.
 *  2. https://example.com/… with Command + Option is not clicked here: it stays as it is (契約2 の 3) and is judged by the
 *     unit test (src/components/TerminalView.req131.wiring.test.ts).
 *  3. The Markdown surfaces are not in AC-131-9; their clicks are the component tests' (Viewer.req131-link.wiring.test.ts).
 *  4. (要件111 ステージ1 と main の取り込み, 2026-12-24) The tmux-less terminal tab (`terminal_spawn`) and File ▸ New tmux Session are gone
 *     (req-111.md 契約1・7・9): W0 and T0 make a Terminal session, T0t opens the row of the Sessions panel, as
 *     req99-gate.e2e.ts does since 要件111 (its helpers are copied). What the clicks are judged by is the same.
 *
 * Build and run (from the repository root): as req99-gate.e2e.ts, then `scripts/gate-device/req131-gate.sh all`.
 * Runs only under those scripts (VELLIS_GATE_DEVICE=1). Not run on a device when written (2026-12-23): the red / green
 * verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'local';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ99_BASE ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';
const REPORT = 'req131-report.jsonl';

const localRoot = base ? path.join(base, 'root') : '';
const probeDir = base ? path.join(base, 'probe') : '';
const fileUri = (abs: string) => `file://${abs}`;
/** One word for the shell: single quotes, a `'` as `'\''`. */
const sq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const pause = (ms: number) => browser.pause(ms);

const URL_GH = 'https://github.com/firstfournotes/vellis-gate-99/issues/1';
const URL_GH_OSC8 = 'https://github.com/firstfournotes/vellis-gate-99/pull/2';
const OSC8_LABEL = 'open-gh-99';
const URL_OTHER = 'https://example.com/vellis-gate-99';
/** The rows, as they read on the terminal (the shell's printf and the fake TUI print the same text). */
const ROW = {
	gh: `Q1 ${URL_GH}`,
	osc8: `Q2 ${OSC8_LABEL}`,
	other: `Q3 ${URL_OTHER}`,
	words: 'Q4 plain words',
};

const OPEN_URL = 'plugin:opener|open_url';
const WEB_CREATE = 'web_tab_create';
const WEB_NAVIGATE = 'web_tab_navigate';
const TERMINAL_WRITE = 'terminal_write';
const BLOCK = [OPEN_URL, WEB_CREATE, WEB_NAVIGATE];
const CAPTURE = ['tmux_new_session', 'tmux_open', OPEN_URL, WEB_CREATE, WEB_NAVIGATE, TERMINAL_WRITE];
/** File ▸ New Session… (src/lib/layout/tab-menu.ts MENU_NEW_SESSION_EVENT) and its kind (src/lib/tmux-panel.ts TMUX_LAUNCH_LABELS). */
const NEW_SESSION_EVENT = 'menu_new_session';
const TERMINAL_KIND = 'Terminal';
/** The Sessions panel's kind menu and its items (src/components/SessionsPanel.svelte). */
const LAUNCH_MENU = '.sessions-menu-launch[role="menu"]';
const LAUNCH_ITEM = `${LAUNCH_MENU} button.sessions-menu-item[role="menuitem"]`;
/** The prompt of the throwaway home's shell settings (req76-fixtures.sh). */
const PROMPT = 'g76$';
const EMPTY_TAB_TITLE = 'New Tab';
const TUI_PYTHON = '/usr/bin/python3';
const TUI_TMUX_SESSION = 'req131gate';
/** The keys of the click this requirement adds. */
const CMD_OPT = ['cmd', 'opt'];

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
function verdict(gates: string[]): void {
	const never = gates.filter((g) => !judged.has(g));
	report(REPORT, { gate: 'verdict', variant: VARIANT, fails, environments, never_judged: never });
	if (fails.length || environments.length || never.length) {
		throw new Error(`req131 ${VARIANT}: ${fails.length} failed, ${environments.length} stopped by the environment, never judged: ${never.join(', ') || 'none'}`);
	}
}

// --- the tools (pid-pinned child processes) -------------------------------------------------------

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
function frontOk(pid: number): boolean {
	try {
		return (ri(['front', String(pid)])[0] as unknown as FrontInfo).ok;
	} catch {
		return false;
	}
}
/** Who has the front (axtool `frontapp`); never throws. */
function frontApp(pid: number): { pid: number; name: string; app: boolean; error?: string } {
	try {
		const a = ax(['frontapp'])[0] ?? {};
		const p = Number(a.pid ?? 0);
		return { pid: p, name: String(a.name ?? ''), app: p === pid };
	} catch (e) {
		return { pid: 0, name: '', app: false, error: String(e) };
	}
}
/** Ask the front back for the app (axtool `raise`, then `activate`); never throws, writes no row. */
async function takeFront(pid: number, timeout: number): Promise<boolean> {
	for (const how of [['raise', String(pid), '0'], ['activate', String(pid)]]) {
		try {
			ax(how);
		} catch {
			// the wait below tells
		}
		const deadline = Date.now() + timeout / 2;
		while (Date.now() < deadline) {
			await pause(200);
			if (frontOk(pid)) return true;
		}
	}
	return frontOk(pid);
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
	const w = largestOnScreen(pid);
	if (w) screen.frame = { x: w.x as number, y: w.y as number, w: w.w as number, h: w.h as number, number: w.number as number };
}

interface MouseRec {
	type: string;
	clientX: number;
	clientY: number;
	meta: boolean;
	alt: boolean;
	target: string;
	inXterm: boolean;
}
async function installMouseHook(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate99mouse?: MouseRec[] };
		if (w.__gate99mouse) return;
		const list: MouseRec[] = [];
		w.__gate99mouse = list;
		const describe = (t: EventTarget | null) => (t instanceof Element ? `${t.tagName.toLowerCase()}.${(t.getAttribute('class') ?? '').trim().split(/\s+/).join('.')}` : String(t));
		for (const type of ['mousedown', 'mouseup'] as const) {
			window.addEventListener(type, (e) => list.push({ type, clientX: e.clientX, clientY: e.clientY, meta: e.metaKey, alt: e.altKey, target: describe(e.target), inXterm: e.target instanceof Element && e.target.closest('.xterm') !== null }), true);
		}
	});
}
async function mouseRecs(): Promise<MouseRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate99mouse?: MouseRec[] }).__gate99mouse ?? [])) as MouseRec[]);
}

async function rectOf(selector: string): Promise<Rect | null> {
	return browser.execute((s) => {
		const el = document.querySelector(s);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	}, selector);
}

// --- the window's place (optional: VELLIS_GATE_WINDOW_AT; as req76's) -------------------------------

const WINDOW_AT = (process.env.VELLIS_GATE_WINDOW_AT ?? '').trim();

interface Frame {
	x: number;
	y: number;
	w: number;
	h: number;
}
function parseWindowAt(text: string): { x: number; y: number; w: number | null; h: number | null } | null {
	const parts = text.split(',').map((p) => p.trim());
	if ((parts.length !== 2 && parts.length !== 4) || !parts.every((p) => /^-?\d+(\.\d+)?$/.test(p))) return null;
	const n = parts.map(Number);
	const sized = n.length === 4;
	if (sized && !(n[2]! > 0 && n[3]! > 0)) return null;
	return { x: n[0]!, y: n[1]!, w: sized ? n[2]! : null, h: sized ? n[3]! : null };
}
function frameOf(row: Record<string, unknown> | undefined): Frame | null {
	if (!row) return null;
	const f: Frame = { x: Number(row.x), y: Number(row.y), w: Number(row.w), h: Number(row.h) };
	return [f.x, f.y, f.w, f.h].every((v) => Number.isFinite(v)) ? f : null;
}
function sameFrame(a: Frame | null, b: Frame): boolean {
	return a !== null && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
}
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
function largestOnScreen(pid: number): Record<string, unknown> | undefined {
	return ax(['cgwins', String(pid)])
		.filter((w) => w.onscreen === true)
		.sort((a, b) => (b.w as number) * (b.h as number) - (a.w as number) * (a.h as number))[0];
}
/** req76's placeWindow: true = go on to the calibration; never throws; judges nothing. */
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
		if (!asked) return stop('VELLIS_GATE_WINDOW_AT is neither `x,y` nor `x,y,w,h`; the window was not moved');
		const before = frameOf(ax(['axwins', String(pid)])[0]);
		if (!before) return stop('the test app has no AX window 0 to move');
		const target: Frame = { x: asked.x, y: asked.y, w: asked.w ?? before.w, h: asked.h ?? before.h };
		const displays = displayFrames();
		if (!displays) return stop('the displays could not be read; the window was not moved', { target, before });
		const share = shareOnDisplays(target, displays);
		if (share < 0.999) return stop(`the place asked for is not on the displays in whole (${Math.floor(share * 100)} %); the window was not moved`, { target, before, displays });
		const args = ['setframe', String(pid), '0', String(asked.x), String(asked.y), ...(asked.w !== null && asked.h !== null ? [String(asked.w), String(asked.h)] : [])];
		let placed: Frame | null = null;
		for (let i = 0; i < 3 && !sameFrame(placed, target); i++) {
			ax(args);
			await pause(500);
			placed = frameOf(ax(['axwins', String(pid)])[0]);
		}
		if (!sameFrame(placed, target)) return stop('AX did not put the window there', { target, before, placed, displays });
		const listed = await waitFor(async () => largestOnScreen(pid), (w) => sameFrame(frameOf(w), target), 5_000);
		if (!listed.ok) return stop('the window list does not show the app’s window at the frame AX reads', { target, before, placed, displays });
		report(REPORT, { gate: 'window_placed', variant: VARIANT, pid, asked_text: WINDOW_AT, target, before, placed, displays });
		return true;
	} catch (e) {
		return stop(`placing the window failed: ${String(e)}`);
	}
}

/** req76's calibrate: one real left click on the status bar measures the web view's offset. Never throws. */
async function calibrate(pid: number): Promise<void> {
	if (!(await placeWindow(pid))) return;
	try {
		await ensureFront('calibration', pid);
	} catch (e) {
		realInputBlocked = String(e);
		return;
	}
	const w = largestOnScreen(pid);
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

/**
 * req76's realClick: a real left click at a viewport point of the terminal of tab `tabId`, with `mods` (`cmd`, `cmd` + `opt`
 * or none). The pointer first rests on an empty corner of the terminal, then on the point (xterm.js finds the link
 * under the pointer on mousemove), then the click. The page's mousedown must arrive on the terminal with the Command
 * and Option flags as asked; otherwise the click is the environment's failure, not the product's.
 */
async function realClick(gate: string, pid: number, tabId: string, client: { x: number; y: number }, mods: string[]): Promise<void> {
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
	fact(gate, `real click sent (${mods.length ? mods.join('+') + ' + ' : ''}click)`, { client, screen: s, route, down, facts });
	if (!down) environment(gate, 'the page saw no mousedown from the real click', { client, screen: s, facts });
	if (!down.inXterm) environment(gate, `the real click landed on ${down.target}, not on the terminal`, { client, screen: s, down });
	const wantMeta = mods.includes('cmd');
	const wantAlt = mods.includes('opt');
	if (down.meta !== wantMeta || down.alt !== wantAlt) environment(gate, `the click arrived with metaKey=${down.meta} altKey=${down.alt}, asked ${wantMeta} ${wantAlt}`, { down });
}

// --- the page: tabs, terminals --------------------------------------------------------------------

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

/** The terminal's rows as text (the DOM renderer); null when there are no DOM rows. */
async function rows(tabId: string): Promise<string[] | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
		if (!el) return null;
		return Array.from(el.children).map((r) => (r.textContent ?? '').replace(/ /g, ' ').replace(/\s+$/, ''));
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

/** xterm.js sends mouse reports to the application (`.xterm.enable-mouse-events`). */
async function mouseReporting(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm`)?.classList.contains('enable-mouse-events') ?? false, tabId);
}

/** The panel of tab `tabId` holds a Web tab (WebTabView). */
async function holdsWebTab(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] [data-testid="web-tab"]`) !== null, tabId);
}

/** Type `line` + Return into terminal session `sid` (the bytes go where the keyboard's go: `terminal_write`). */
async function typeLine(gate: string, sid: number, line: string): Promise<void> {
	const r = await invokeFromPage('terminal_write', { id: sid, data: Array.from(Buffer.from(`${line}\r`, 'utf8')) });
	if (!r.ok) throw new Error(`${gate}: terminal_write failed: ${r.error}`);
}
const CLEAR = `printf '\\033[H\\033[2J'`;

interface LinkPoint {
	ok: boolean;
	why?: string;
	row?: number;
	text?: string;
	x?: number;
	y?: number;
	rows?: string[];
}
/** Where to click the link `linkText` printed in the row that holds `needle`: the middle of its character `charIndex`. */
async function linkPoint(tabId: string, needle: string, linkText: string, charIndex = 10): Promise<LinkPoint> {
	return browser.execute(
		(tid, nd, lt, ci) => {
			const rowsEl = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
			if (!rowsEl) return { ok: false, why: 'no DOM rows (.xterm-rows)' };
			const rowEls = Array.from(rowsEl.children) as HTMLElement[];
			const texts = rowEls.map((r) => (r.textContent ?? '').replace(/ /g, ' '));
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
				return { ok: true, row: r, text, x: c.x + c.width / 2, y: rr.y + rr.height / 2 };
			}
			return { ok: false, why: 'the needle is not on screen (wrapped or scrolled away)', rows: texts.map((t) => t.replace(/\s+$/, '')).filter(Boolean) };
		},
		tabId,
		needle,
		linkText,
		charIndex,
	);
}

/** The boxes xterm.js draws for the selection of tab `tabId` (`.xterm-selection`, the DOM renderer). */
async function selectionBoxes(tabId: string): Promise<number> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-selection`)?.childElementCount ?? 0, tabId);
}
/** Move the real pointer (no button) to the terminal's middle: a press that was never let go would select on the way. */
async function movePointerOn(gate: string, pid: number, tabId: string): Promise<void> {
	const panel = await terminalRect(tabId);
	if (!panel) environment(gate, `the terminal of tab ${tabId} is not on screen`);
	const s = toScreen(Math.round(panel.x + panel.width / 2), Math.round(panel.y + panel.height / 2));
	try {
		ri(['move', String(pid), String(s.x), String(s.y), screen!.route]);
	} catch (e) {
		environment(gate, `realinput refused the move: ${String(e)}`);
	}
	lastOwnInput = Date.now();
	await pause(400);
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
function sessionOf(list: CapturedIpc[], cmd: string): { id: number | null; entry: CapturedIpc | null } {
	const entry = list.find((c) => c.cmd === cmd) ?? null;
	const body = entry?.body as { id?: unknown } | null | undefined;
	return { id: typeof body?.id === 'number' ? body.id : null, entry };
}
const urlArg = (c: CapturedIpc) => ((c.args as { url?: unknown } | null)?.url ?? null) as string | null;

/** Refuse the page a WebGL context so the terminals use xterm.js's DOM renderer (as req76's). */
async function forceDomRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate99getContext?: unknown };
		if (w.__gate99getContext) return;
		const proto = HTMLCanvasElement.prototype as unknown as { getContext: (this: HTMLCanvasElement, type: string, ...rest: unknown[]) => unknown };
		const original = proto.getContext;
		w.__gate99getContext = original;
		proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
			if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') return null;
			return original.call(this, type, ...rest);
		};
	});
}
async function restoreRenderer(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate99getContext?: unknown };
		if (!w.__gate99getContext) return;
		(HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = w.__gate99getContext;
		delete w.__gate99getContext;
	});
}

async function holdsTerminal(tabId: string): Promise<boolean> {
	return browser.execute((tid) => document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm`) !== null, tabId);
}

/** The tab a terminal opened in: a tab not in `before`, or the empty tab in front replaced in place (as req76's). */
async function openedTerminalTab(before: TabInfo[], timeout: number): Promise<TabInfo | null> {
	const ids = new Set(before.map((t) => t.id));
	const front = frontTab(before);
	const emptyFront = front && front.title === EMPTY_TAB_TITLE ? front.id : null;
	const read = async (): Promise<TabInfo | null> => {
		const list = await tabs();
		const added = list.find((t) => !ids.has(t.id));
		if (added) return added;
		if (emptyFront === null) return null;
		const same = list.find((t) => t.id === emptyFront);
		if (!same || same.title === EMPTY_TAB_TITLE) return null;
		return (await holdsTerminal(same.id)) ? same : null;
	};
	return (await waitFor(read, (v) => v !== null, timeout)).value;
}

// --- the throwaway tmux server and the Terminal sessions (要件111) ------------------------------------

const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';
const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';

/** The app's tmux must reach the gate's throwaway server only (TMUX_TMPDIR under the base); else the gate stops. */
function requireThrowawayTmux(gate: string): void {
	if (!tmuxBin) environment(gate, 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux): a terminal is a tmux session (要件111 契約9)');
	if (!tmuxTmp || !base || !tmuxTmp.startsWith(base) || !tmuxSock.startsWith(base)) environment(gate, `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder; refusing to touch tmux`);
}

/** The gate's tmux: always `-S <throwaway socket>`, never TMUX from this process (as req76's). */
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

/** The throwaway server and every session on it (the spec's and the ones New Session… made) go at the end. */
function killTmuxServer(): void {
	try {
		if (tmuxBin && tmuxSock && fs.existsSync(tmuxSock)) tmux(['kill-server']);
	} catch (e) {
		fact('teardown', 'tmux kill-server failed', { error: String(e) });
	}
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
 * `tmux_new_session` with name '' and launch `shell`, Rust makes the session with the default name and the page opens
 * its tmux tab (the caller waits for it: `startTerminal(…, 'tmux_open')`).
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

/** Open a terminal tab by `start` and wait for its prompt; the tab and the new session's id. */
async function startTerminal(gate: string, start: () => Promise<void>, cmd: 'tmux_open'): Promise<{ tab: TabInfo; sid: number }> {
	const before = await tabs();
	const mark = (await captured()).length;
	await start();
	const opened = await openedTerminalTab(before, 15_000);
	must(gate, 'a terminal tab opened', opened !== null, { before });
	const xt = await waitFor(() => holdsTerminal(opened!.id), (v) => v, 15_000);
	must(gate, 'the tab holds a terminal (xterm.js)', xt.ok, { tab: opened });
	const s = await waitFor(async () => sessionOf((await captured()).slice(mark), cmd), (v) => v.id !== null, 15_000);
	must(gate, `${cmd} answered a session`, s.value.id !== null, { entry: s.value.entry });
	const made = (await captured()).slice(mark).find((c) => c.cmd === 'tmux_new_session');
	if (made) fact(gate, 'the session New Session… made (tmux_new_session)', { args: made.args, answer: made.body, ok: made.ok, tab: opened });
	const r = await waitFor(() => renderer(opened!.id), (v) => v.domRows, 15_000);
	if (!r.ok) environment(gate, 'the terminal is not drawn by the DOM renderer, so its text cannot be read', { renderer: r.value });
	const p = await waitRows(opened!.id, hasPrompt, 20_000);
	must(gate, `the shell’s prompt (${PROMPT}) appeared`, p.ok, { rows: p.rows });
	const now = (await tabs()).find((t) => t.id === opened!.id) ?? opened!;
	return { tab: now, sid: s.value.id! };
}

/** Common setup of both variants: the recorder (open_url and the Web tab's loads blocked), the hooks, the pid. */
async function setup(): Promise<number> {
	if (screenLocked()) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked): AX and real clicks do not work');
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	// Nothing may leave the machine: no browser (open_url), no page of github.com (web_tab_create / navigate).
	await setIpcBlock(BLOCK);
	await setIpcCapture(CAPTURE);
	await installMouseHook();
	await forceDomRenderer();
	return appPid();
}

async function teardown(): Promise<void> {
	try {
		fact('teardown', 'the blocked calls of the run (open_url, web_tab_create, web_tab_navigate) with their URLs', {
			calls: (await captured()).filter((c) => BLOCK.includes(c.cmd)).map((c) => ({ seq: c.seq, cmd: c.cmd, url: urlArg(c), ok: c.ok })),
		});
	} catch (e) {
		fact('teardown', 'the IPC log could not be read', { error: String(e) });
	}
	await setIpcBlock([]).catch(() => undefined);
	await restoreRenderer().catch(() => undefined);
	await restoreGateRecorder().catch(() => undefined);
}

// --- one click on a link and its judgement ---------------------------------------------------------

interface Before {
	tabs: TabInfo[];
	mark: number;
	ipc: number;
}
async function snapshot(): Promise<Before> {
	return { tabs: await tabs(), mark: (await captured()).length, ipc: (await readGateRecord()).ipc.length };
}

/**
 * After a Command + click on a Git host's link from the terminal tab `term`: a new tab right after the terminal tab,
 * in front, holding a Web tab; `web_tab_create` asked for exactly `url` (blocked); no `open_url`; the terminal tab
 * still there. Then the terminal tab is brought back to the front for the next click.
 */
async function judgeWebTab(gate: string, term: TabInfo, before: Before, url: string): Promise<void> {
	const ids = new Set(before.tabs.map((t) => t.id));
	const r = await waitFor(tabs, (list) => list.some((t) => !ids.has(t.id)), 6_000);
	await pause(1_200);
	const after = await tabs();
	const opened = after.find((t) => !ids.has(t.id)) ?? null;
	const termNow = after.find((t) => t.id === term.id) ?? null;
	const ipc = (await captured()).slice(before.mark);
	const creates = ipc.filter((c) => c.cmd === WEB_CREATE);
	const opens = ipc.filter((c) => c.cmd === OPEN_URL);
	fact(gate, 'what the click did', { new_tab: opened, tabs_after: after, web_tab_create: creates.map(urlArg), open_url: opens.map(urlArg), waited_ok: r.ok });
	judge(gate, 'a new tab opened, right after the terminal tab, in front', opened !== null && !!termNow && opened.group === termNow.group && opened.index === termNow.index + 1 && frontTab(after)?.id === opened.id, { opened, terminal: termNow });
	judge(gate, 'the new tab holds a Web tab', opened !== null && (await holdsWebTab(opened.id)), { opened });
	judge(gate, `the Web tab asked to load exactly ${url} (web_tab_create, blocked here)`, creates.length >= 1 && creates.every((c) => urlArg(c) === url), { web_tab_create: creates.map(urlArg) });
	judge(gate, 'the default browser was not asked (no open_url)', opens.length === 0, { open_url: opens.map(urlArg) });
	judge(gate, 'the terminal tab is still there', termNow !== null, { terminal: termNow });
	if (opened) fact(gate, 'the Web tab’s title in the tab strip', { title: opened.title });
	if (!(await activateTab(term.id))) environment(gate, 'the terminal tab could not be brought back to the front for the next click', { terminal: term });
}

/**
 * After a Command + Option + click on a Git host's link in the terminal tab `term`: `open_url` exactly once with exactly
 * `url` (blocked); no new tab, no Web tab load; the terminal tab still in front; no selection left.
 */
async function judgeBrowser(gate: string, pid: number, term: TabInfo, before: Before, url: string): Promise<void> {
	await waitFor(async () => (await captured()).slice(before.mark).some((c) => c.cmd === OPEN_URL || c.cmd === WEB_CREATE), (v) => v, 6_000);
	await pause(1_200);
	const atClick = await selectionBoxes(term.id);
	const after = await tabs();
	const ipc = (await captured()).slice(before.mark);
	const opens = ipc.filter((c) => c.cmd === OPEN_URL);
	const loads = ipc.filter((c) => c.cmd === WEB_CREATE || c.cmd === WEB_NAVIGATE);
	fact(gate, 'what the click did', { tabs_after: after, open_url: opens.map(urlArg), web_tab: loads.map(urlArg), selection_boxes: atClick });
	judge(gate, `open_url exactly once with ${url} (blocked here, so no browser opened)`, opens.length === 1 && urlArg(opens[0]!) === url, { open_url: opens.map(urlArg) });
	judge(gate, 'no new tab, the terminal tab stays in front', after.length === before.tabs.length && frontTab(after)?.id === term.id, { before: before.tabs, after });
	judge(gate, 'no Web tab load (no web_tab_create / web_tab_navigate)', loads.length === 0, { web_tab: loads.map(urlArg) });
	if (frontTab(after)?.id !== term.id) {
		judge(gate, 'no selection is left', false, { why: 'the terminal tab is not in front any more' });
		if (!(await activateTab(term.id))) environment(gate, 'the terminal tab could not be brought back to the front for the next click', { terminal: term });
		return;
	}
	await movePointerOn(gate, pid, term.id);
	const afterMove = await selectionBoxes(term.id);
	judge(gate, 'no selection is left (nor made by moving the pointer after the click)', atClick === 0 && afterMove === 0, { at_click: atClick, after_move: afterMove });
}

// =======================================================================================
describe('Requirement #131 AC-131-9 — a Git host’s link in a plain shell (real Command + Option + click)', function () {
	this.timeout(900_000);
	let pid = 0;
	let term: { tab: TabInfo; sid: number } | null = null;
	const root = localRoot;

	/** Bring the terminal tab to the front and print the rows again. */
	async function printLinks(gate: string): Promise<void> {
		must(gate, 'precondition: the terminal tab of W0 exists', term !== null);
		must(gate, 'precondition: the terminal tab comes to the front', await activateTab(term!.tab.id));
		await typeLine(
			gate,
			term!.sid,
			`${CLEAR}; printf '%s\\n' ${sq(ROW.gh)}; printf 'Q2 \\033]8;;%s\\033\\\\%s\\033]8;;\\033\\\\\\n' ${sq(URL_GH_OSC8)} ${OSC8_LABEL}; printf '%s\\n' ${sq(ROW.words)}`,
		);
		const r = await waitRows(term!.tab.id, (rs) => rs.includes(ROW.gh) && rs.includes(ROW.osc8) && rs.includes(ROW.words) && hasPrompt(rs), 15_000);
		if (!r.ok) environment(gate, 'the printed links did not all appear on their own rows (a row too narrow?)', { rows: r.rows });
	}

	async function clickRow(gate: string, row: string, linkText: string, mods: string[]): Promise<Before> {
		await printLinks(gate);
		const pt = await linkPoint(term!.tab.id, row, linkText);
		if (!pt.ok) environment(gate, `the link ${linkText} is not on screen: ${pt.why}`, { point: pt });
		const before = await snapshot();
		await realClick(gate, pid, term!.tab.id, { x: pt.x!, y: pt.y! }, mods);
		return before;
	}

	before(async function () {
		if (!DEVICE || VARIANT !== 'local') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_GATE_REQ99_BASE: base, VELLIS_E2E_APP_HOME: appHome })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/req131-gate.sh)`);
		}
		pid = await setup();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, root, base, blocked: BLOCK, shell: os.userInfo().shell });
		await waitForExplorerRow(fileUri(`${root}/docs`), { timeout: 30_000 });
		await calibrate(pid);
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'local') return;
		killTmuxServer();
		await teardown();
	});

	/** W1・W2: Command + Option + click opens the browser only, and the shell gets nothing. */
	async function browserClick(gate: string, row: string, linkText: string, url: string): Promise<void> {
		const before = await clickRow(gate, row, linkText, CMD_OPT);
		await judgeBrowser(gate, pid, term!.tab, before, url);
		const writes = (await captured()).slice(before.mark).filter((c) => c.cmd === TERMINAL_WRITE);
		judge(gate, 'nothing was sent to the shell (no terminal_write: an Option + click sends arrow keys)', writes.length === 0, { terminal_write: writes.map((c) => c.args) });
	}

	it('W0: a Terminal session’s tab (File ▸ New Session… ▸ Terminal) with the shell’s prompt; the gate sees a selection and what is sent to the shell', async () => {
		const t = await startTerminal('W0', () => newTerminalSession('W0'), 'tmux_open');
		term = { tab: t.tab, sid: t.sid };
		judge('W0', 'the terminal tab is in front', frontTab(await tabs())?.id === t.tab.id, { tab: t.tab });

		const mark = (await captured()).length;
		await printLinks('W0');
		must('W0', 'control: the line the gate typed is seen as terminal_write', (await captured()).slice(mark).some((c) => c.cmd === TERMINAL_WRITE));

		const from = await linkPoint(t.tab.id, ROW.words, 'plain words', 0);
		const to = await linkPoint(t.tab.id, ROW.words, 'plain words', 10);
		if (!from.ok || !to.ok) environment('W0', 'the words of Q4 are not on screen', { from, to });
		if (realInputBlocked) environment('W0', `no real input in this run: ${realInputBlocked}`);
		await ensureFront('W0', pid);
		refreshFrame(pid);
		userIdleCheck('W0');
		const a = toScreen(from.x!, from.y!);
		const b = toScreen(to.x!, to.y!);
		try {
			ri(['drag', String(pid), String(a.x), String(a.y), String(b.x), String(b.y), 'left', screen!.route]);
		} catch (e) {
			environment('W0', `realinput refused the drag: ${String(e)}`);
		}
		lastOwnInput = Date.now();
		const drawn = await waitFor(() => selectionBoxes(t.tab.id), (n) => n > 0, 3_000);
		if (!drawn.ok) environment('W0', 'the control drag made no selection the gate can see (.xterm-selection)');
		await realClick('W0', pid, t.tab.id, { x: from.x!, y: from.y! }, []);
		const cleared = await waitFor(() => selectionBoxes(t.tab.id), (n) => n === 0, 3_000);
		judge('W0', 'control: a drag selects (seen as .xterm-selection boxes) and a plain click clears it', cleared.ok, { drawn: drawn.value, after_click: cleared.value });
	});

	it('W1: Command + Option + click on a GitHub URL hands it to the browser; no Web tab, no selection, nothing to the shell', async () => {
		await browserClick('W1', ROW.gh, URL_GH, URL_GH);
	});

	it('W2: the same on an OSC 8 hyperlink to GitHub', async () => {
		await browserClick('W2', ROW.osc8, OSC8_LABEL, URL_GH_OSC8);
	});

	it('W3: Command + click on the GitHub URL opens a Web tab only, as before', async () => {
		const before = await clickRow('W3', ROW.gh, URL_GH, ['cmd']);
		await judgeWebTab('W3', term!.tab, before, URL_GH);
	});

	it('W4: Command + click on the OSC 8 hyperlink opens a Web tab only, as before', async () => {
		const before = await clickRow('W4', ROW.osc8, OSC8_LABEL, ['cmd']);
		await judgeWebTab('W4', term!.tab, before, URL_GH_OSC8);
	});

	it('local verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['W0', 'W1', 'W2', 'W3', 'W4']);
	});
});

// =======================================================================================
describe('Requirement #131 AC-131-9 — inside a TUI with mouse reporting (a fake Claude Code), in a Terminal session’s tab and the tab of a session made outside Vellis', function () {
	this.timeout(900_000);
	let pid = 0;
	const root = localRoot;
	const tuiScript = base ? path.join(base, 'faketui99.py') : '';

	interface Tui {
		/** `session` = the Terminal session New Session… made; `tmux` = the session the spec made outside Vellis. */
		name: 'session' | 'tmux';
		tab: TabInfo;
		sid: number;
		/** Every byte the TUI received (its stdin), as it came. */
		log: string;
	}
	let viaSession: Tui | null = null;
	let viaTmux: Tui | null = null;
	const controlPassed: Record<Tui['name'], boolean> = { session: false, tmux: false };

	const logSize = (t: Tui) => (fs.existsSync(t.log) ? fs.statSync(t.log).size : 0);
	/** The button presses / releases (neither motion=32 nor wheel=64) the TUI received after byte `from`. */
	function buttonsSince(t: Tui, from: number): string[] {
		if (!fs.existsSync(t.log)) return [];
		const bytes = fs.readFileSync(t.log).subarray(from).toString('latin1');
		return Array.from(bytes.matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g))
			.filter((m) => (Number(m[1]) & 96) === 0)
			.map((m) => `${m[1]};${m[2]};${m[3]}${m[4]}`);
	}

	async function startTui(gate: string, name: Tui['name'], tab: TabInfo, sid: number): Promise<Tui> {
		if (!fs.existsSync(TUI_PYTHON)) environment(gate, `${TUI_PYTHON} is missing: the fake TUI cannot run`);
		const log = path.join(probeDir, `tui131-${name}.in`);
		fs.rmSync(log, { force: true });
		fs.rmSync(`${log}.ready`, { force: true });
		await typeLine(gate, sid, `${CLEAR}; ${TUI_PYTHON} ${sq(tuiScript)} ${sq(log)}`);
		const drawn = await waitRows(tab.id, (rs) => rs.includes(ROW.gh) && rs.includes(ROW.osc8) && rs.includes(ROW.other) && rs.includes('CLICKS 0') && fs.existsSync(`${log}.ready`), 20_000);
		if (!drawn.ok) environment(gate, 'the fake TUI did not draw its screen in the terminal', { rows: drawn.rows, ready: fs.existsSync(`${log}.ready`) });
		const mouse = await waitFor(() => mouseReporting(tab.id), (v) => v, 5_000);
		if (!mouse.ok) environment(gate, 'the terminal did not turn mouse reporting on after the TUI asked for it (`?1003h` `?1006h`)', { rows: drawn.rows });
		fact(gate, `the fake TUI runs in the ${name} tab: its rows are on screen and xterm.js reports the mouse`, { tab, rows: drawn.rows, log });
		return { name, tab, sid, log };
	}

	/** A real click on `linkText` in the TUI's row `row`, the TUI's tab in front first. */
	async function clickTui(gate: string, t: Tui, row: string, linkText: string, mods: string[]): Promise<{ before: Before; logFrom: number }> {
		if (!(await activateTab(t.tab.id))) environment(gate, `the ${t.name} tab could not be brought to the front`);
		const pt = await linkPoint(t.tab.id, row, linkText);
		if (!pt.ok) environment(gate, `the link ${linkText} is not on screen: ${pt.why}`, { point: pt });
		const before = await snapshot();
		const logFrom = logSize(t);
		await realClick(gate, pid, t.tab.id, { x: pt.x!, y: pt.y! }, mods);
		return { before, logFrom };
	}

	/** The control: a click WITHOUT any key on Q1 reaches the TUI (press and release) and opens nothing. */
	async function control(gate: string, t: Tui): Promise<void> {
		const { before, logFrom } = await clickTui(gate, t, ROW.gh, URL_GH, []);
		await pause(1_500);
		const buttons = buttonsSince(t, logFrom);
		const ipc = (await captured()).slice(before.mark).filter((c) => c.cmd === OPEN_URL || c.cmd === WEB_CREATE);
		const after = await tabs();
		controlPassed[t.name] = judge(gate, 'control: a click without Command on the GitHub URL reaches the TUI as one press and one release', buttons.length === 2 && buttons[0]!.endsWith('M') && buttons[1]!.endsWith('m'), { buttons });
		judge(gate, 'control: it opens nothing (no tab, no open_url, no web_tab_create)', after.length === before.tabs.length && ipc.length === 0, { after, ipc: ipc.map((c) => ({ cmd: c.cmd, url: urlArg(c) })) });
	}

	/** No press / release of the click reached the TUI (judged only when the control passed in that tab). */
	function judgeNotSent(gate: string, t: Tui, logFrom: number): void {
		const buttons = buttonsSince(t, logFrom);
		if (!controlPassed[t.name]) {
			judge(gate, 'the click was not sent to the TUI — not readable: the control of this tab did not pass', false, { buttons });
			return;
		}
		judge(gate, 'the click was not sent to the TUI (no button press / release in its input)', buttons.length === 0, { buttons });
	}

	/** T1・T2: Command + Option + click → the browser only. */
	async function inBrowser(gate: string, t: Tui | null, row: string, linkText: string, url: string): Promise<void> {
		must(gate, 'precondition: the TUI runs in this tab', t !== null);
		const { before, logFrom } = await clickTui(gate, t!, row, linkText, CMD_OPT);
		await judgeBrowser(gate, pid, t!.tab, before, url);
		judgeNotSent(gate, t!, logFrom);
	}

	/** T3・T4: Command + click → a Web tab only, as before. */
	async function inWebTab(gate: string, t: Tui | null, row: string, linkText: string, url: string): Promise<void> {
		must(gate, 'precondition: the TUI runs in this tab', t !== null);
		const { before, logFrom } = await clickTui(gate, t!, row, linkText, ['cmd']);
		await judgeWebTab(gate, t!.tab, before, url);
		judgeNotSent(gate, t!, logFrom);
	}

	before(async function () {
		if (!DEVICE || VARIANT !== 'tui') this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REALINPUT: realinput, VELLIS_GATE_REQ99_BASE: base, VELLIS_E2E_APP_HOME: appHome })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/req131-gate.sh tui)`);
		}
		if (!fs.existsSync(tuiScript)) throw new Error(`the fake TUI ${tuiScript} is missing (run-gate-spec.sh req131 copies scripts/gate-device/req99-fake-tui.py)`);
		pid = await setup();
		report(REPORT, { gate: 'setup', variant: VARIANT, pid, root, base, tmuxTmp, tmuxSock, tmuxBin, tuiScript, blocked: BLOCK, shell: os.userInfo().shell });
		await waitForExplorerRow(fileUri(`${root}/docs`), { timeout: 30_000 });
		await calibrate(pid);
	});

	after(async function () {
		if (!DEVICE || VARIANT !== 'tui') return;
		for (const t of [viaSession, viaTmux]) {
			if (t) await invokeFromPage('terminal_write', { id: t.sid, data: [0x71] }).catch(() => undefined);
		}
		killTmuxServer();
		await teardown();
	});

	it('T0: in a Terminal session’s tab (New Session… ▸ Terminal), the fake TUI turns mouse reporting on; a click without Command reaches it and opens nothing', async () => {
		requireThrowawayTmux('T0');
		// The spec starts the throwaway server first with its settings (and the session of T0t), so the session New
		// Session… makes runs under the same server as T0t's.
		tmux(['-f', path.join(base, 'tmux.conf'), 'new-session', '-d', '-s', TUI_TMUX_SESSION, '-x', '120', '-y', '32', '-c', root]);
		const t = await startTerminal('T0', () => newTerminalSession('T0'), 'tmux_open');
		viaSession = await startTui('T0', 'session', t.tab, t.sid);
		await control('T0', viaSession);
	});

	it('T1: Command + Option + click on the GitHub URL hands it to the browser; no Web tab, no selection, nothing sent to the TUI', async () => {
		await inBrowser('T1', viaSession, ROW.gh, URL_GH, URL_GH);
	});

	it('T2: the same on the OSC 8 hyperlink to GitHub', async () => {
		await inBrowser('T2', viaSession, ROW.osc8, OSC8_LABEL, URL_GH_OSC8);
	});

	it('T3: Command + click on the GitHub URL opens a Web tab only, as before', async () => {
		await inWebTab('T3', viaSession, ROW.gh, URL_GH, URL_GH);
	});

	it('T4: Command + click on the OSC 8 hyperlink opens a Web tab only, as before', async () => {
		await inWebTab('T4', viaSession, ROW.osc8, OSC8_LABEL, URL_GH_OSC8);
	});

	it('T0t: in the tab of a session made outside Vellis, the fake TUI turns mouse reporting on through tmux; a click without Command reaches it', async () => {
		requireThrowawayTmux('T0t');
		const sessions = (() => {
			try {
				return tmux(['list-sessions', '-F', '#{session_name}']).split('\n');
			} catch {
				return [];
			}
		})();
		if (!sessions.includes(TUI_TMUX_SESSION)) {
			tmux(['-f', path.join(base, 'tmux.conf'), 'new-session', '-d', '-s', TUI_TMUX_SESSION, '-x', '120', '-y', '32', '-c', root]);
		}
		// The Sessions panel reads again only while its window is in front (req-95.md 契約4 の 5): bring the app to the
		// front first, and wait for the row only as long as the app stays in front.
		if (!frontOk(pid)) await takeFront(pid, 5_000);
		await ensureFront('T0t', pid);
		// The Sessions panel: New Session… reveals it with its kind menu; the menu is not used (Escape).
		await openLaunchMenu('T0t');
		await closeLaunchMenu();
		const began = Date.now();
		let listed = false;
		let lostFront = 0;
		while (Date.now() - began < 20_000) {
			if (!frontOk(pid)) {
				lostFront++;
				if (!(await takeFront(pid, 5_000))) break;
			}
			listed = await browser.execute(
				(name) => Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"] .tmux-row-name')).some((e) => (e.textContent ?? '').trim() === name),
				TUI_TMUX_SESSION,
			);
			if (listed) break;
			await pause(500);
		}
		if (!listed && lostFront > 0) environment('T0t', 'the app lost the front while the Sessions panel’s row was waited for (the panel reads only while its window is in front)', { lost_front: lostFront, front: frontApp(pid) });
		must('T0t', 'the Sessions panel lists the session', listed, { lost_front: lostFront });
		const t = await startTerminal(
			'T0t',
			async () => {
				await browser.execute((name) => {
					Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"]'))
						.find((r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === name)
						?.click();
				}, TUI_TMUX_SESSION);
			},
			'tmux_open',
		);
		viaTmux = await startTui('T0t', 'tmux', t.tab, t.sid);
		fact('T0t', 'the pane as tmux sees it and the client’s terminal features (OSC 8 needs `hyperlinks`)', {
			pane: tmux(['list-panes', '-t', TUI_TMUX_SESSION, '-F', '#{mouse_any_flag} #{mouse_sgr_flag} #{alternate_on} #{pane_current_command}']).trim(),
			clients: tmux(['list-clients', '-F', '#{session_name}\t#{client_termname}\t#{client_termfeatures}']),
		});
		await control('T0t', viaTmux);
	});

	it('T1t: in the tmux tab, Command + Option + click on the GitHub URL hands it to the browser; no Web tab, no selection, nothing sent to the TUI', async () => {
		await inBrowser('T1t', viaTmux, ROW.gh, URL_GH, URL_GH);
	});

	it('T2t: in the tmux tab, the same on the OSC 8 hyperlink to GitHub', async () => {
		await inBrowser('T2t', viaTmux, ROW.osc8, OSC8_LABEL, URL_GH_OSC8);
	});

	it('T3t: in the tmux tab, Command + click on the GitHub URL opens a Web tab only, as before', async () => {
		await inWebTab('T3t', viaTmux, ROW.gh, URL_GH, URL_GH);
	});

	it('T4t: in the tmux tab, Command + click on the OSC 8 hyperlink opens a Web tab only, as before', async () => {
		await inWebTab('T4t', viaTmux, ROW.osc8, OSC8_LABEL, URL_GH_OSC8);
	});

	it('tui verdict: every gate judged, none failed, none stopped by the environment', () => {
		verdict(['T0', 'T1', 'T2', 'T3', 'T4', 'T0t', 'T1t', 'T2t', 'T3t', 'T4t']);
	});
});
