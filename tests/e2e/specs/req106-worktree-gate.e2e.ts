import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { installGateRecorder, invokeFromPage, readCapturedIpc, readGateRecord, report, setIpcCapture, shot, waitForAppMounted, type CapturedIpc } from '../gate-helpers';

/**
 * 要件106 (a session in a git worktree outside its repository's folder is shown in the Main Area too) — the device
 * gate of AC-106-8, against the live webviews of a webdriver build on a real screen (docs/requirements/req-106.md
 * 契約1〜5). The rows of the Agents window are pressed with REAL clicks (scripts/gate-device/realinput.swift, the pid of
 * the build under test only; after each click the pointer is moved off the button, to the Agents window's title, so no
 * tooltip window of the app stays under it). Which of the app's own windows is in front is read by AX — the window
 * with AXMain among the app's windows (never "AX window 0": a tooltip is a window too), the pid of the build under test
 * only — or, when AX gives nothing, by the app's own key window (`plugin:window|is_focused`). tmux is read on the
 * gate's own throwaway server. Nothing of the user's is brought to the front.
 *
 * Fixtures (run-gate-spec.sh req106: the preparation of req102, then scripts/gate-device/req106-fixtures.sh; the paths,
 * pids and panes are in `<home>/.req106/expect.json`): the first window's root is ~/w/notes (req102's); ~/w/theta is a
 * git repository R with no window at the start; ~/w/theta-wt is a `git worktree add` of R made BESIDE it (outside R's
 * folder, and outside the throwaway home's ~/.claude); a fake `claude` in the home's ~/.local/bin lists
 *   p106-wt-tmux   cwd ~/w/theta-wt/src (in the worktree)   a pane of tmux session `theta` (window `agent`, pane 1)
 *   p106-wt-bg     cwd ~/w/theta-wt     (in the worktree)   Background
 *   p106-r-bg      cwd ~/w/theta        (R itself)          Background
 *   p106-n-other   cwd ~/w/notes/docs                       Other — a row outside ~/w/theta (~/w/notes is not a git
 *                  repository in these fixtures, so its card is "docs", root ~/w/notes/docs: the cwd as written)
 *
 * The user's environment: the app's tmux client and this spec use ONLY the throwaway server (TMUX_TMPDIR =
 * /private/tmp/v102.XXXXXX/tmux; every tmux command here is `tmux -S <that socket>` and refuses any other); TMUX /
 * TMUX_PANE are dropped by run-gate-spec.sh. No real claude / codex runs (the app's PATH holds no folder with one and its
 * login shell finds none — checked before the app starts). ~/.claude, ~/.codex, ~/.config/vellis/settings.json and
 * ~/.ssh are the throwaway home's. Only rows of the fixtures (by their names) are pressed. The gate never closes the
 * window `main`; the windows it closes are ones it opened (webdriver's close). The one window it opens itself (the
 * worktree's window) is opened with the product's own command `new_window` (what File ▸ Open Folder in New Window
 * runs) on ~/w/theta-wt of the throwaway home. When the screen is locked it waits; when another application holds the
 * front, or the real input cannot be sent, the gate records `environment` (never green).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req106-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact, `environment` = the environment stopped that gate — never green; the last line of a run,
 * `gate: "count"`, has the number of judgements and how many passed):
 *   S0  the fixtures are what the gate assumes (~/w/theta-wt is a worktree of ~/w/theta beside it: its .git is a FILE
 *       naming ~/w/theta/.git/worktrees/theta-wt); the Agents window lists the four rows, the worktree's rows in the card
 *       of the repository (要件94 契約16), at the place the gate assumes
 *   W1  契約4 の 2: before any press (no window of ~/w/theta or ~/w/theta-wt) the three rows of the repository say
 *       `Open theta in Vellis`
 *   W2  (b) 契約3 の 1・契約4 の 1: the worktree's window is open (opened by the gate) — the worktree's rows say
 *       `Show theta-wt`, the row of R itself still `Open theta in Vellis`; a press on the tmux row brings THAT window
 *       forward (AXMain) and shows a `theta` tab there (要件111 契約11: a tmux tab's title is the session's name only;
 *       `tmux: theta` before) (the agent's pane active on the throwaway server); a press on
 *       the Background row brings it forward and shows a `claude: p106-wt-bg` tab (the fake claude got `attach`); no
 *       window is added; that window asked agent_panel_open with the row's key only; no one line in any form
 *   W3  契約1 の 2・契約2 の 3: the worktree's window's Sessions panel (要件111 契約1; the Agents panel before it) lists the
 *       worktree's two sessions only (not the row of R, not the row of notes): since 要件111 契約2 の 1 the tmux session
 *       `theta` (under the window's root) is ONE row that holds its one agent p106-wt-tmux (no row of the agent's own),
 *       its folder `src` (its front pane: the agent's, made active by W2's press); the Background row with the worktree
 *       mark (data-testid agents-worktree-<key>) and the folder `.` as before. Before 要件111: two agent rows, each with
 *       the mark (`src`, `.`)
 *   W4  (a) 契約3 の 2・契約1 の 4: no window of the worktree or the repository — a press on the tmux row opens ONE window
 *       on file://~/w/theta (the repository, not the worktree), in front, with a `theta` tab (the hand-off at its
 *       start); then the rows say `Show theta`; a press on the Background row (main in front first) brings that window
 *       forward with a `claude: p106-wt-bg` tab (the event's way); then the window is closed and the other order is run:
 *       Background opens the window (hand-off), tmux brings it forward (event). No one line on any of the four
 *   W5  契約1 の 1・契約2 の 2: the repository's window's Sessions panel lists the worktree's rows mixed with the row of R —
 *       `theta-wt/src` and `theta-wt` with the worktree mark, `.` without it — and not the row of notes; no other row
 *       (要件111 契約6: the tmux session `theta` lives in ~/w/theta-wt, outside this window's root, so it is no session
 *       row here and its agent p106-wt-tmux stays a row of its own, as the agents' range of 要件106 has it)
 *   W6  契約3 の 1 with both windows open: the worktree's rows say `Show theta-wt` and the row of R `Show theta`; with no
 *       tab of the row open anywhere (the gate first closes the one W4 left in the repository's window: with it open the
 *       product brings THAT tab forward and answers `shown` — one claude-attach tab per session), a press
 *       on the Background row of the worktree (the repository's window in front) brings the WORKTREE's window forward
 *       with a `claude: p106-wt-bg` tab; a press on the row of R brings the repository's window forward, not the
 *       worktree's; no window is added; no one line
 *   the last `it` fails when any judgement failed or any gate was stopped by the environment
 * Every press is also judged as G13 of 要件103 is (契約6 の 1): the Agents page sent agents_mark_read and agents_open_root
 * with the row's key only, and otherwise only agents_root_windows / agents_snapshot without an argument.
 * "No one line" = the Sessions panel of the window that shows the session shows no click notice (`agents-click-notice`)
 * at all while the session's tab comes and for 5 s after it — neither `This session can't be shown here.` (契約5 の 2)
 * nor 要件103's `Not running under this folder — it can't be shown here.` (契約5 の 1).
 * Not here (tmux, the worktree's window and the repository's window both open): a press on the tmux row then goes to
 * the worktree's window, whose page finds the session's tab in the repository's window and has Rust bring THAT window
 * forward (要件95 契約6 の 1, `tmux_reveal`: one tab per tmux session) — so the tmux row's (b) is judged with the
 * worktree's window alone open (W2), where nothing else has the tab.
 *
 * The number of judgements of a run in which everything passes (counted by reading the spec; the last line of the
 * report has the real one): S0 4, W1 3, W2 27, W3 5, W4 47, W5 7, W6 26 = 119. An environment stop takes judgements
 * away, so a smaller number with `environments` above 0 is not a failed judgement.
 *
 * Build and run (from the repository root; no screen lock; the terminal needs the Accessibility permission for AX and
 * the real clicks):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate106          # outside src-tauri/target, not named vellis (lib.sh)
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput
 *   export VELLIS_GATE_BIN=<out>/vellis-gate106 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_REALINPUT=<out>/realinput VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req106
 *   (afterwards delete ~/Library/Preferences/vellis-gate106.plist — lib.sh)
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise. Without VELLIS_GATE_REALINPUT (or when no real click reaches the page) the rows are pressed
 * by webdriver's click instead, and the run is stopped as `environment` — never green. Not run on a device when written
 * (2026-12-12, 要件106 周回3): the red / green verdict belongs to the test runner.
 * 要件111 ステージ1 (2026-12-18, 仕様の変更に合わせる; req-111.md 契約1・2・6・11): the Agents panel and the tmux panel are one
 * Sessions panel (`panel-sessions`), a tmux session is one row that holds its one agent, a tmux tab's title is the
 * session's name only (a tmux tab is told by the throwaway server's session names). Not run on a device when written.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ106_HOME ?? '';
const BASE = process.env.VELLIS_GATE_REQ106_BASE ?? '';
const REPORT = 'req106-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const LOCK_WAIT_MS = Number(process.env.VELLIS_GATE_LOCK_WAIT ?? '600') * 1000;
const COVER_WAIT_MS = Number(process.env.VELLIS_GATE_COVER_WAIT ?? '120') * 1000;

const MAIN = 'main';
const AGENTS = 'agents';
const pause = (ms: number) => browser.pause(ms);

/** 契約5 の 2 (質問 9): the one line that is left (src/lib/agents/agent-root.ts NOT_UNDER_THIS_FOLDER_NOTICE). */
const SESSION_NOT_SHOWN_NOTICE = "This session can't be shown here.";
/** 契約5 の 1: 要件103's one line for a row outside the window's folder — it must not come any more. */
const OLD_NOT_UNDER_ROOT_NOTICE = "Not running under this folder — it can't be shown here.";
const showHint = (name: string) => `Show ${name}`;
const openHint = (name: string) => `Open ${name} in Vellis`;
const REPO_NAME = 'theta';
const WT_NAME = 'theta-wt';
/** 要件111 契約11: the tmux tab's title is the session's name only (`tmux: theta` before). */
const TMUX_TITLE = 'theta';
const WT_BG_TITLE = 'claude: p106-wt-bg';
const R_BG_TITLE = 'claude: p106-r-bg';
const NAMES = ['p106-wt-tmux', 'p106-wt-bg', 'p106-r-bg', 'p106-n-other'];
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
/** What the recorder keeps with arguments and answers: in a document window, in the Agents window. */
const DOC_CAPTURE = ['agent_panel_open', 'tmux_open', 'tmux_reveal', 'claude_attach_open', 'agent_root_pending'];
const AGENTS_CAPTURE = ['agents_mark_read', 'agents_open_root', 'agents_root_windows', 'agents_snapshot'];

// --- judgement (as req103) ------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
let judged = 0;
let passed = 0;
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, variant: VARIANT, ...extra });
	judged += 1;
	if (pass) passed += 1;
	else fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, variant: VARIANT, ...extra });
}
/** The environment, not the product, stopped `gate` (or a part of it): one `environment` row (no `pass`); never green. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
}
/** A judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

async function waitFor<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, timeout: number, step = 300): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}
/** `read`, or `fallback` while the page cannot answer (a window that is still loading). */
async function safe<T>(read: () => Promise<T>, fallback: T): Promise<T> {
	try {
		return await read();
	} catch {
		return fallback;
	}
}
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const trimSlash = (s: string) => s.replace(/\/+$/, '');

// --- the fixtures --------------------------------------------------------------------------------

interface Expect {
	home: string;
	notes: string;
	repository: string;
	worktree: string;
	worktree_src: string;
	worktree_git_line: string;
	tmux_bin: string;
	tmux_tmpdir: string;
	socket: string;
	calls: string;
	local: string;
	tmux: { session: string; window: string; pane: string };
	pids: { wt_tmux: number; n_other: number };
}
function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req106', 'expect.json'), 'utf8')) as Expect;
}

/** The fake claude's calls (`<ts> <side> <args>`), as the text after the side. */
function calls(file: string): string[] {
	try {
		return fs
			.readFileSync(file, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((l) => l.split(' ').slice(2).join(' '));
	} catch {
		return [];
	}
}
const attaches = (file: string, id: string) => calls(file).filter((c) => c === `attach ${id}`).length;

/** The gate's tmux: always `-S <the throwaway socket>` (refused unless it is under the gate's base). */
function tmux(ex: Expect, args: string[]): string {
	if (!BASE || !BASE.startsWith('/private/tmp/v102.') || !ex.socket.startsWith(`${BASE}/`)) {
		throw new Error(`refusing tmux: the socket ${ex.socket} is not under the gate's base ${BASE}`);
	}
	return execFileSync(ex.tmux_bin, ['-S', ex.socket, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: ex.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', TMUX_TMPDIR: ex.tmux_tmpdir },
	}).trim();
}
function tmuxOr(ex: Expect, args: string[]): string {
	try {
		return tmux(ex, args);
	} catch (e) {
		return `ERROR: ${String(e)}`;
	}
}
const clientsOf = (ex: Expect) => tmuxOr(ex, ['list-clients', '-F', '#{session_name}']).split('\n').filter(Boolean);
const activeOf = (ex: Expect, pane: string) => tmuxOr(ex, ['display-message', '-p', '-t', pane, '#{window_active} #{pane_active}']);
/** Make window 0 and pane 0 of the session the active ones again (the gate's own server), so the next press is a change. */
function resetActive(ex: Expect): void {
	tmuxOr(ex, ['select-window', '-t', `${ex.tmux.session}:0`]);
	tmuxOr(ex, ['select-pane', '-t', `${ex.tmux.window}.0`]);
}

// --- the tools (pid-pinned child processes) ---------------------------------------------------------

/** One JSON object per line from axtool / realinput; throws with the tool's reason. */
function tool(exe: string, args: string[]): Record<string, unknown>[] {
	let out: string;
	try {
		out = execFileSync(exe, args, { encoding: 'utf8', timeout: 30_000, env: { ...process.env, AXTOOL_EXPECT_EXE: bin, REALINPUT_EXPECT_EXE: bin } });
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		throw new Error(`${path.basename(exe)} ${args.join(' ')} failed: ${err.stderr?.trim() || err.message}`);
	}
	return out
		.trim()
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l) as Record<string, unknown>);
}
/** axtool; null when it cannot be run or fails. */
function ax(args: string[]): Record<string, unknown>[] | null {
	if (!axtool || !bin) return null;
	try {
		return tool(axtool, args);
	} catch {
		return null;
	}
}
const ri = (args: string[]) => tool(realinput, args);

/** The app (not the relays the app started on the throwaway tmux: `<bin> --agents-tmux-relay`). */
function appPid(): number | null {
	const pids = (ax(['pids-of-exe', bin]) ?? []).map((r) => Number(r.pid)).filter((p) => Number.isInteger(p) && p > 0);
	const apps = pids.filter((p) => {
		try {
			return !execFileSync('ps', ['-p', String(p), '-o', 'args='], { encoding: 'utf8', timeout: 10_000 }).includes('--agents-tmux-relay');
		} catch {
			return false;
		}
	});
	return apps.length === 1 ? apps[0]! : null;
}
function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}
interface AxWin {
	index: number;
	title: string;
	x: number;
	y: number;
	w: number;
	h: number;
	main: boolean;
	focused: boolean;
	subrole: string;
}
/** The app's AX windows big enough to be its windows (tooltips — about 131 × 21 — and other small ones left out); null when AX cannot be asked. */
function axWins(pid: number): AxWin[] | null {
	const rows = ax(['axwins', String(pid)]);
	if (rows === null) return null;
	return rows
		.map((r) => ({ index: Number(r.index), title: String(r.title ?? ''), x: Number(r.x), y: Number(r.y), w: Number(r.w), h: Number(r.h), main: r.main === true, focused: r.focused === true, subrole: String(r.subrole ?? '') }))
		.filter((w) => w.w > 100 && w.h > 100);
}
function frontmostPid(): number | null {
	const p = Number(ax(['frontmost'])?.[0]?.pid);
	return Number.isInteger(p) && p > 0 ? p : null;
}
function frontAppName(): string {
	const a = ax(['frontapp'])?.[0];
	return a ? `${String(a.name ?? '?')} (${String(a.bundle_id ?? '?')})` : 'unknown';
}

// --- the windows -----------------------------------------------------------------------------------

/** The window the webdriver session looks at (a switch of the session, not of the screen). */
let current = MAIN;
let pid: number | null = null;
let agentsShown = false;

async function switchTo(label: string): Promise<void> {
	await browser.switchToWindow(label);
	current = label;
}
async function inWindow<T>(label: string, run: () => Promise<T>): Promise<T> {
	const prev = current;
	if (prev !== label) await switchTo(label);
	try {
		return await run();
	} finally {
		if (prev !== label) await switchTo(prev).catch(() => {});
	}
}
const isDoc = (h: string) => h === MAIN || /^vellis-\d+$/.test(h);
async function docWindows(): Promise<string[]> {
	return (await browser.getWindowHandles()).filter(isDoc).sort();
}
async function waitNewDoc(before: string[], timeout = 20_000): Promise<string | null> {
	const r = await waitFor(docWindows, (l) => l.some((h) => !before.includes(h)), timeout, 200);
	return r.value.find((h) => !before.includes(h)) ?? null;
}
interface WindowSnap {
	label: string;
	root: string | null;
	initialPath: string | null;
}
/** Rust's own list of the document windows and what each was opened with (a webdriver build's command). */
async function listWindows(): Promise<WindowSnap[]> {
	const r = await inWindow(MAIN, () => invokeFromPage<WindowSnap[]>('__test_list_windows'));
	return r.value ?? [];
}

type Frame = { x: number; y: number; w: number; h: number };
interface WinState {
	focused: boolean | null;
	minimized: boolean | null;
	title: string | null;
	/** The outer frame in points (physical px / scale factor), as AX gives a window's. */
	frame: Frame | null;
}
interface RawState {
	focused: unknown;
	minimized: unknown;
	title: unknown;
	pos: unknown;
	size: unknown;
	scale: unknown;
}
/** What the app itself says of its windows (`plugin:window|…`, read-only, asked from main). */
async function winStates(labels: string[]): Promise<Record<string, WinState>> {
	const raw = await inWindow(MAIN, () =>
		browser.executeAsync<Record<string, RawState>, [string[]]>((ls, done) => {
			const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
			const ask = (cmd: string, label: string) =>
				internals.invoke(`plugin:window|${cmd}`, { label }).then(
					(v) => v,
					() => null,
				);
			Promise.all(
				ls.map((label) =>
					Promise.all([ask('is_focused', label), ask('is_minimized', label), ask('title', label), ask('outer_position', label), ask('outer_size', label), ask('scale_factor', label)]).then(
						([focused, minimized, title, pos, size, scale]) => [label, { focused, minimized, title, pos, size, scale }] as const,
					),
				),
			).then(
				(entries) => done(Object.fromEntries(entries)),
				() => done({}),
			);
		}, labels),
	);
	const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
	const out: Record<string, WinState> = {};
	for (const [label, r] of Object.entries(raw)) {
		const pos = r.pos as { x?: unknown; y?: unknown } | null;
		const size = r.size as { width?: unknown; height?: unknown } | null;
		const scale = typeof r.scale === 'number' && r.scale > 0 ? r.scale : null;
		const nums = [pos?.x, pos?.y, size?.width, size?.height];
		out[label] = {
			focused: bool(r.focused),
			minimized: bool(r.minimized),
			title: typeof r.title === 'string' ? r.title : null,
			frame: scale !== null && nums.every((n) => typeof n === 'number') ? { x: (nums[0] as number) / scale, y: (nums[1] as number) / scale, w: (nums[2] as number) / scale, h: (nums[3] as number) / scale } : null,
		};
	}
	return out;
}

// --- which window is in front (among the app's own; AXMain, as req103) -------------------------------------

interface Front {
	ax: AxWin[];
	/** AX answered with at least one window of the app. */
	axReadable: boolean;
	/** The frontmost application's pid: the app's windows can be main / key only when it is the app. */
	frontmostPid: number | null;
	states: Record<string, WinState>;
}
async function readFront(): Promise<Front> {
	const ls = [...(await docWindows()), ...(agentsShown ? [AGENTS] : [])];
	const states = await winStates(ls);
	const wins = pid !== null ? (axWins(pid) ?? []) : [];
	return { ax: wins, axReadable: wins.length > 0, frontmostPid: pid !== null ? frontmostPid() : null, states };
}
/** The AX window of the app's window `label`: by its title when one window has it, else by its frame. */
function axWinOf(f: Front, label: string): AxWin | null {
	const st = f.states[label];
	if (!st) return null;
	const byTitle = st.title !== null && st.title !== '' ? f.ax.filter((w) => w.title === st.title) : [];
	if (byTitle.length === 1) return byTitle[0]!;
	const fr = st.frame;
	if (fr) {
		const pool = byTitle.length > 1 ? byTitle : f.ax;
		const byFrame = pool.filter((w) => Math.abs(w.x - fr.x) <= 3 && Math.abs(w.y - fr.y) <= 3 && Math.abs(w.w - fr.w) <= 3 && Math.abs(w.h - fr.h) <= 3);
		if (byFrame.length === 1) return byFrame[0]!;
	}
	return null;
}
interface FrontVerdict {
	/** `label` is the app's front window: THE window with AXMain among the app's, or (AX not readable) the app's key window. */
	front: boolean;
	/** It holds the focus: AX's focused window or the app's key window. null = another application holds the front. */
	focus: boolean | null;
	by: 'ax' | 'app';
}
function verdictFor(f: Front, label: string): FrontVerdict {
	const key = f.states[label]?.focused === true;
	const me = f.axReadable ? axWinOf(f, label) : null;
	const appInFront = f.frontmostPid === null || f.frontmostPid === pid;
	if (me === null) return { front: key, focus: key ? true : appInFront ? false : null, by: 'app' };
	const front = me.main && f.ax.filter((w) => w.main).length === 1;
	return { front, focus: me.focused || key ? true : appInFront ? false : null, by: 'ax' };
}
function frontBrief(f: Front, label: string): Record<string, unknown> {
	return {
		window: label,
		title: f.states[label]?.title ?? null,
		ax_readable: f.axReadable,
		ax_windows: f.ax.map((w) => w.title),
		ax_main: f.ax.filter((w) => w.main).map((w) => w.title),
		ax_focused: f.ax.filter((w) => w.focused).map((w) => w.title),
		app_key_windows: Object.entries(f.states)
			.filter(([, s]) => s.focused === true)
			.map(([l]) => l),
		frontmost_is_the_app: f.frontmostPid === null ? null : f.frontmostPid === pid,
	};
}
async function waitFront(label: string, timeout: number): Promise<{ value: Front; ok: boolean }> {
	return waitFor(
		() => readFront(),
		(f) => verdictFor(f, label).front,
		timeout,
		400,
	);
}
/** Judge "`what` (the window `label`) is in front and holds the focus"; the environment's stops are not failures. */
function judgeFront(gate: string, what: string, r: { value: Front }, label: string): boolean {
	const f = r.value;
	const v = verdictFor(f, label);
	const extra = { ...frontBrief(f, label), read_by: v.by };
	if (!v.front && screenLocked()) {
		environment(gate, `the screen is locked: which window is in front cannot be read (${what})`, extra);
		return false;
	}
	if (!v.front && f.frontmostPid !== null && f.frontmostPid !== pid) {
		environment(gate, `another application holds the front (${frontAppName()}): no window of the build under test can be main or key, so "${what} is in front" cannot be read`, extra);
		return false;
	}
	const how = v.by === 'ax' ? 'AXMain, the pid of the build under test' : 'the app’s key window, plugin:window|is_focused — AX gave no window';
	judge(gate, `${what} is the front window among the app’s own windows (${how})`, v.front, extra);
	if (v.focus === null) environment(gate, `another application holds the front (${frontAppName()}): whether ${what} holds the focus cannot be read`, extra);
	else judge(gate, `${what} holds the focus (AX’s focused window or the app’s key window)`, v.focus, extra);
	return v.front;
}
/** Before a press: the Agents window gets the focus (`agents_show_window` = unminimize → show → set_focus of the gate's OWN window). */
async function agentsToFront(gate: string): Promise<boolean> {
	const shown = await inWindow(MAIN, () => invokeFromPage<null>('agents_show_window'));
	const r = await waitFor(
		() => readFront(),
		(f) => verdictFor(f, AGENTS).front,
		8_000,
		400,
	);
	if (r.ok) return true;
	const extra = { ...frontBrief(r.value, AGENTS), agents_show_window: { ok: shown.ok, error: shown.error } };
	if (screenLocked()) environment(gate, 'the screen is locked: the Agents window could not be put in front before the press', extra);
	else if (r.value.frontmostPid !== null && r.value.frontmostPid !== pid) environment(gate, `another application holds the front (${frontAppName()}): the Agents window could not be put in front before the press`, extra);
	else environment(gate, 'the Agents window could not be made the app’s front window before the press (agents_show_window)', extra);
	return false;
}
/** Setup: a document window of the gate's own app is put in front by AX (`axtool raise`, the pid of the build under test). */
async function bringDocFront(gate: string, label: string): Promise<boolean> {
	const f = await readFront();
	const me = f.axReadable && pid !== null ? axWinOf(f, label) : null;
	const raised = me !== null && pid !== null ? ax(['raise', String(pid), String(me.index)]) : null;
	const r = raised !== null ? await waitFront(label, 6_000) : { value: f, ok: verdictFor(f, label).front };
	fact(gate, `setup: the window ${label} put in front by AX (axtool raise)`, { done: r.ok, raised, ...frontBrief(r.value, label) });
	return r.ok;
}

// --- a document window's page ------------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	/** The tab's hover text (its `title` attribute); null when it has none. */
	tooltip: string | null;
	selected: boolean;
	group: string;
	focused: boolean;
}
async function tabs(): Promise<TabInfo[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.group[data-group-id] .tab-strip .tab[data-tab-id]')).map((el) => {
			const g = el.closest<HTMLElement>('.group[data-group-id]');
			return {
				id: el.dataset.tabId ?? '',
				title: (el.querySelector('.tab-title')?.textContent ?? '').trim(),
				tooltip: el.getAttribute('title'),
				selected: el.getAttribute('aria-selected') === 'true',
				group: g?.dataset.groupId ?? '',
				focused: g?.dataset.focused === 'true',
			};
		}),
	);
}
const frontTab = (list: TabInfo[]) => list.find((t) => t.focused && t.selected) ?? null;
/**
 * The names of the sessions on the gate's throwaway tmux server (set in `before`). 要件111 契約11: a tmux tab's title is
 * its session's name only, so a tab is told for a tmux tab by these names.
 */
let tmuxSessionNames: () => string[] = () => [];
let tmuxNamesRead = { at: 0, names: [] as string[] };
function knownTmuxNames(): string[] {
	if (Date.now() - tmuxNamesRead.at > 2_000) tmuxNamesRead = { at: Date.now(), names: tmuxSessionNames() };
	return tmuxNamesRead.names;
}
/** A tmux tab: titled with a session's name on the throwaway server, or a remote one (its hover text `tmux: <name> on <host>`). */
const isTmuxTab = (t: TabInfo) => (t.tooltip ?? '').startsWith('tmux: ') || knownTmuxNames().includes(t.title);
const isSessionTab = (t: TabInfo) => isTmuxTab(t) || t.title.startsWith('claude:');
async function activateTab(id: string): Promise<boolean> {
	await browser.execute((tid) => {
		document.querySelector<HTMLElement>(`.tab-strip .tab[data-tab-id="${tid}"]`)?.click();
	}, id);
	return (await waitFor(tabs, (list) => frontTab(list)?.id === id, 5_000)).ok;
}
/** Emit an event to ONE window's listeners, as Rust's `emit_to(label, …)` of a native menu item does. */
async function emitTo(label: string, event: string, payload: unknown = null): Promise<void> {
	const r = await invokeFromPage<null>('plugin:event|emit_to', { target: { kind: 'AnyLabel', label }, event, payload });
	if (!r.ok) throw new Error(`emit_to ${label} ${event} failed: ${r.error}`);
}
/** Setup, in the window `label` (the current one): a tab that is not a session's tab is in front (a new empty one when there is none). */
async function plainTabToFront(label: string): Promise<boolean> {
	const list = await tabs();
	const front = frontTab(list);
	if (front && !isSessionTab(front)) return true;
	const other = list.find((t) => !isSessionTab(t) && (!front || t.group === front.group));
	if (other) return activateTab(other.id);
	await emitTo(label, MENU_NEW_TAB_EVENT);
	return (await waitFor(tabs, (l) => !!frontTab(l) && !isSessionTab(frontTab(l)!), 5_000)).ok;
}
interface PanelRow {
	/** An agent's row: its key (`agents-row-<key>`); a tmux session's row: `tmux:<session id>` (`tmux-row-<id>`). */
	key: string;
	/** 要件111 契約2 の 1: a tmux session's row (one row per session, holding the agent of its pane). */
	tmux: boolean;
	/** A tmux session's row: the session's name (`.tmux-row-name`); null for an agent's row. */
	session: string | null;
	/** A tmux session's row: the name of the agent it holds (`.session-agent-name`); null when it shows none. */
	agentName: string | null;
	/** The folder field's text (`.agents-row-folder`, a tmux session's `.tmux-row-folder`); null when the row shows none. */
	folder: string | null;
	/** The worktree mark (data-testid agents-worktree-<key>) is in the row. */
	mark: boolean;
	markTitle: string | null;
}
interface PanelFacts {
	present: boolean;
	rows: PanelRow[];
	clickNotice: string | null;
}
/** The Sessions panel of the current window (要件111 契約1; the Agents panel before it): every row, child rows too. */
async function panelFacts(): Promise<PanelFacts> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const panel = document.querySelector('[data-testid="panel-sessions"] .sessions-panel');
		const line = panel?.querySelector('[data-testid="agents-click-notice"]') ?? null;
		return {
			present: panel !== null,
			rows: panel
				? Array.from(panel.querySelectorAll<HTMLElement>('.session-row[data-testid^="agents-row-"], .session-row[data-testid^="tmux-row-"]')).map((b) => {
						const testid = b.getAttribute('data-testid') ?? '';
						const tmux = testid.startsWith('tmux-row-');
						const key = tmux ? `tmux:${testid.replace(/^tmux-row-/, '')}` : testid.replace(/^agents-row-/, '');
						const folder = b.querySelector(tmux ? '.tmux-row-folder' : '.agents-row-folder');
						const mark = b.querySelector('[data-testid^="agents-worktree-"]');
						const name = b.querySelector('.tmux-row-name');
						const agentName = b.querySelector('.session-agent-name');
						return {
							key,
							tmux,
							session: tmux && name ? collapse(name.textContent) : null,
							agentName: agentName ? collapse(agentName.textContent) : null,
							folder: folder ? collapse(folder.textContent) : null,
							mark: mark !== null,
							markTitle: mark?.getAttribute('title') ?? null,
						};
					})
				: [],
			clickNotice: line ? collapse(line.textContent) : null,
		};
	});
}
/** The page of the current window drew its Main Area (or the history picker). */
async function pageReady(timeout: number): Promise<boolean> {
	return (await waitFor(() => safe(() => browser.execute(() => document.querySelector('.group[data-group-id]') !== null || document.querySelector('.root-picker') !== null), false), (v) => v, timeout, 200)).ok;
}
/** The root the current window shows NOW: its status bar's root (null when it shows none). */
const rootShownNow = () => browser.execute(() => document.querySelector('.status-bar .status-root')?.getAttribute('title') || null);
/** The recorder of this window's IPC (a page loaded again has none). */
async function prepareDoc(): Promise<void> {
	await installGateRecorder();
	await setIpcCapture(DOC_CAPTURE);
}
const capturedSince = async (mark: number, cmd: string) => (await readCapturedIpc()).slice(mark).filter((c) => c.cmd === cmd);
/** Close a window the gate opened (webdriver's close = the window is destroyed). Never `main`. */
async function closeDoc(label: string): Promise<boolean> {
	if (!isDoc(label) || label === MAIN) throw new Error(`the gate does not close the window ${label}`);
	await switchTo(label);
	await browser.closeWindow();
	current = MAIN;
	await browser.switchToWindow(MAIN);
	return (await waitFor(docWindows, (l) => !l.includes(label), 10_000)).ok;
}

interface SessionWatch {
	/** The tab titled `title` was in front of the window within the time. */
	tabOk: boolean;
	tabs: TabInfo[];
	/** Every text the Sessions panel's click notice showed while watched (none = no one line). */
	notices: string[];
	after_ms: number | null;
}
/**
 * Watch the current window until the tab `title` is in front (at most `ms`), and `settle` ms more: the session's tab,
 * and every one line its Sessions panel shows (the line stays 4 s, so it is watched from the moment the window is there).
 */
async function watchSession(title: string, ms: number, settle = 5_000): Promise<SessionWatch> {
	const start = Date.now();
	const out: SessionWatch = { tabOk: false, tabs: [], notices: [], after_ms: null };
	let until = start + ms;
	while (Date.now() < until) {
		const p = await safe(panelFacts, null);
		if (p?.clickNotice && !out.notices.includes(p.clickNotice)) out.notices.push(p.clickNotice);
		const list = await safe(tabs, [] as TabInfo[]);
		out.tabs = list;
		if (!out.tabOk && frontTab(list)?.title === title) {
			out.tabOk = true;
			out.after_ms = Date.now() - start;
			// The line, when one comes, comes with the session's tab or right after it (and stays 4 s): watched `settle` more.
			until = Date.now() + settle;
		}
		await pause(150);
	}
	return out;
}
function judgeNoLine(gate: string, what: string, w: SessionWatch): void {
	judge(
		gate,
		`${what}: no one line in that window’s Sessions panel (neither "${SESSION_NOT_SHOWN_NOTICE}" nor "${OLD_NOT_UNDER_ROOT_NOTICE}" nor any other)`,
		w.notices.length === 0,
		{ notices: w.notices, new_words_seen: w.notices.includes(SESSION_NOT_SHOWN_NOTICE), old_words_seen: w.notices.includes(OLD_NOT_UNDER_ROOT_NOTICE) },
	);
}

// --- the Agents window ---------------------------------------------------------------------------------

interface ARow {
	key: string;
	name: string;
	remote: boolean;
	/** The name of the root's card; null outside a card. */
	rootName: string | null;
	/** The card's path (its heading's title); null for the Other card. */
	rootPath: string | null;
	place: string;
	/** The title of the row's first button; null when it has none. */
	hint: string | null;
	hasButton: boolean;
}
/** The rows of the Agents window (the current window must be it). */
async function agentsRowsHere(): Promise<ARow[]> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		return Array.from(document.querySelectorAll<HTMLElement>('li[data-testid^="agent-row-"]')).map((li) => {
			const machine = li.closest<HTMLElement>('[data-testid="agents-machine"]');
			const root = li.closest<HTMLElement>('[data-testid="agents-root"]');
			const heading = root?.querySelector<HTMLElement>('[data-testid="agents-root-heading"]') ?? null;
			const first = li.querySelector<HTMLElement>(':scope > button');
			return {
				key: (li.getAttribute('data-testid') ?? '').replace(/^agent-row-/, ''),
				name: collapse(li.querySelector('.agent-name')?.textContent),
				remote: machine?.dataset.remote === 'true',
				rootName: root ? collapse(root.querySelector('.agents-root-name')?.textContent) : null,
				rootPath: heading?.getAttribute('title') ?? null,
				place: collapse(li.querySelector('.agent-place')?.textContent),
				hint: first ? first.getAttribute('title') : null,
				hasButton: first !== null,
			};
		});
	});
}
const agentsRows = () => inWindow(AGENTS, agentsRowsHere);
const briefRow = (r: ARow | undefined) => (r ? { key: r.key, name: r.name, root: r.rootName, root_path: r.rootPath, place: r.place, hint: r.hint } : null);
/** Each row's hover text (the title of its first button), one judgement a row. */
async function judgeHints(gate: string, when: string, wants: Record<string, string>, timeout: number): Promise<void> {
	const r = await waitFor(agentsRows, (l) => Object.entries(wants).every(([name, want]) => l.some((x) => x.name === name && x.hasButton && x.hint === want)), timeout, 500);
	for (const [name, want] of Object.entries(wants)) {
		const row = r.value.find((x) => x.name === name);
		judge(gate, `${when}: ${name} says "${want}"`, !!row && row.hasButton && row.hint === want, { row: briefRow(row) });
	}
}

async function openAgentsWindow(gate: string): Promise<boolean> {
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window (the command Window ▸ Agents runs)', { ok: shown.ok, error: shown.error });
	const found = await waitFor(() => browser.getWindowHandles(), (h) => h.includes(AGENTS), 15_000, 300);
	if (!found.ok) {
		environment(gate, 'the window labelled "agents" did not appear after agents_show_window', { handles: found.value });
		return false;
	}
	agentsShown = true;
	await switchTo(AGENTS);
	const view = await waitFor(() => safe(() => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), false), (v) => v, 20_000, 300);
	if (!view.ok) environment(gate, 'the Agents window did not show its view (data-testid=agents-window-view)');
	return view.ok;
}

// --- real clicks on the Agents window (realinput, the pid of the build under test; as req105) ---------------

interface Calibration {
	dx: number;
	dy: number;
	route: 'hid' | 'pid';
}
let calib: Calibration | null = null;
/** Why no real click can be sent in this run (null = they can). */
let realInputBlocked: string | null = null;
let lastOwnInput = 0;

interface MouseRec {
	type: string;
	clientX: number;
	clientY: number;
	/** The key of the row (li[data-testid=agent-row-<key>]) the event's target is in; null outside a row. */
	row: string | null;
	/** The target is in the row's first button. */
	inButton: boolean;
}
/** A recorder of the Agents page's mouse downs and ups (capture phase; it changes nothing). */
async function installMouseHook(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate106mouse?: unknown[] };
		if (w.__gate106mouse) return;
		const list: unknown[] = [];
		w.__gate106mouse = list;
		for (const type of ['mousedown', 'mouseup'] as const) {
			window.addEventListener(
				type,
				(e) => {
					const t = e.target instanceof Element ? e.target : null;
					const li = t?.closest('li[data-testid^="agent-row-"]') ?? null;
					const first = li?.querySelector(':scope > button') ?? null;
					list.push({ type, clientX: e.clientX, clientY: e.clientY, row: li ? (li.getAttribute('data-testid') ?? '').replace(/^agent-row-/, '') : null, inButton: !!first && !!t && first.contains(t) });
				},
				true,
			);
		}
	});
}
async function mouseRecs(): Promise<MouseRec[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate106mouse?: unknown[] }).__gate106mouse ?? [])) as MouseRec[]);
}
/** The Agents window's outer frame (points), as the app says it. */
async function agentsFrame(): Promise<Frame | null> {
	return (await winStates([AGENTS]))[AGENTS]?.frame ?? null;
}
/**
 * A spot of the Agents window that shows no tooltip and takes no press: the window's title (`.agents-title`, the
 * heading "Agents" in the sticky header) — nothing with a `title`, no control, no row up to the view. Client px.
 */
async function quietSpot(): Promise<{ x: number; y: number } | null> {
	return browser.execute(() => {
		const h = document.querySelector('[data-testid="agents-window-view"] .agents-title');
		if (!h) return null;
		const r = h.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) return null;
		const x = Math.round(r.left + Math.min(r.width / 2, 20));
		const y = Math.round(r.top + r.height / 2);
		const hit = document.elementFromPoint(x, y);
		for (let el: Element | null = hit; el; el = el.parentElement) {
			if (el.hasAttribute('title') || el.matches('button, a, input, select, [role="button"], li[data-testid^="agent-row-"]')) return null;
		}
		return hit && h.contains(hit) ? { x, y } : null;
	});
}
function toScreen(frame: Frame, c: { x: number; y: number }): { x: number; y: number } {
	return { x: Math.round(frame.x + calib!.dx + c.x), y: Math.round(frame.y + calib!.dy + c.y) };
}
/** Wait while the screen is locked (up to LOCK_WAIT_MS); false when it stayed locked. */
async function waitUnlocked(gate: string): Promise<boolean> {
	if (!screenLocked()) return true;
	fact(gate, 'the screen is locked (CGSSessionScreenIsLocked); waiting before any AX read or real click', { wait_s: LOCK_WAIT_MS / 1000 });
	const r = await waitFor(screenLocked, (l) => !l, LOCK_WAIT_MS, 5_000);
	if (!r.ok) environment(gate, `the screen stayed locked for ${LOCK_WAIT_MS / 1000} s: AX windows and real clicks do not work while locked`);
	else await pause(1_500);
	return r.ok;
}
/** Wait while the user is at the keyboard or the mouse (HID idle short while our own last input is old); false after a minute. */
async function waitUserIdle(gate: string): Promise<boolean> {
	const deadline = Date.now() + 60_000;
	for (;;) {
		let idle = Number.POSITIVE_INFINITY;
		try {
			idle = Number(ri(['idle'])[0]?.idle_seconds ?? Number.POSITIVE_INFINITY);
		} catch {
			return true;
		}
		if (!(idle < 2 && Date.now() - lastOwnInput > 4_000)) return true;
		if (Date.now() >= deadline) {
			environment(gate, `the user was at the keyboard or the mouse for a minute (HID idle ${idle.toFixed(1)} s); no real input was sent`);
			return false;
		}
		await pause(2_000);
	}
}
/**
 * Find how the Agents window's page sits in its frame with one real left click on its title (a click there does
 * nothing), as req105 does on the status bar. Never throws: when no real input can go out, the reason is kept and
 * every press is made by webdriver's click with an `environment` row (never green).
 */
async function calibrate(): Promise<void> {
	if (!realinput) {
		realInputBlocked = 'VELLIS_GATE_REALINPUT is not set (scripts/gate-device/realinput.swift built): the rows cannot be pressed with real clicks';
		return;
	}
	if (pid === null) {
		realInputBlocked = 'the pid of the build under test was not found (axtool pids-of-exe)';
		return;
	}
	if (!(await waitUnlocked('calibration')) || !(await agentsToFront('calibration'))) {
		realInputBlocked = 'the Agents window could not be put in front for the calibration click';
		return;
	}
	await switchTo(AGENTS);
	await installMouseHook();
	const frame = await agentsFrame();
	const inner = await browser.execute(() => ({ w: window.innerWidth, h: window.innerHeight }));
	const spot = await quietSpot();
	if (!frame || !spot) {
		realInputBlocked = `no frame of the Agents window or no quiet spot on its title for the calibration click (frame ${JSON.stringify(frame)}, spot ${JSON.stringify(spot)})`;
		return;
	}
	const guess = { dx: Math.round((frame.w - inner.w) / 2), dy: Math.round(frame.h - inner.h) };
	const attempts: Array<{ route: string; facts: unknown }> = [];
	let md: MouseRec | undefined;
	for (const route of ['hid', 'pid'] as const) {
		calib = { ...guess, route };
		const s = toScreen(frame, spot);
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
		if (md) break;
	}
	if (!md) {
		calib = null;
		realInputBlocked = 'the calibration click on the Agents window’s title was not seen by its page on either route';
		report(REPORT, { gate: 'calibration', reason: realInputBlocked, attempts, frame, inner, spot });
		return;
	}
	const s = toScreen(frame, spot);
	const measured = { dx: s.x - frame.x - md.clientX, dy: s.y - frame.y - md.clientY };
	const drift = { dx: measured.dx - guess.dx, dy: measured.dy - guess.dy };
	calib = { dx: measured.dx, dy: measured.dy, route: calib!.route };
	report(REPORT, { gate: 'calibration', pid, frame, inner, guess, measured, drift, mousedown: md, attempts });
	if (Math.abs(drift.dx) > 4 || Math.abs(drift.dy) > 4) {
		realInputBlocked = `the calibration click drifted by ${JSON.stringify(drift)}`;
		calib = null;
	}
}
/**
 * After a real click the pointer is moved off the row's button (its `title` would come up as a tooltip — a small window
 * of the app — under a pointer resting there): to the Agents window's title. Best effort: a refusal is a record.
 */
async function parkPointer(gate: string, frame: Frame, spot: { x: number; y: number } | null): Promise<void> {
	if (!calib || pid === null) return;
	if (!spot) {
		fact(gate, 'the pointer was not moved off the button after the click: no quiet spot on the Agents window’s title (a record)');
		return;
	}
	const s = toScreen(frame, spot);
	try {
		ri(['move', String(pid), String(s.x), String(s.y), calib.route]);
		lastOwnInput = Date.now();
	} catch (e) {
		fact(gate, 'the pointer could not be moved off the button after the click (a record)', { detail: String(e), client: spot, screen: s });
	}
}
/**
 * A real left click on the first button of the row `key` in the Agents window (the current window must be it). The
 * page's mousedown must arrive in that button; otherwise the click is the environment's failure, not the product's. A
 * refusal because another window is on top of the point (or the app lost the front) is retried every 5 s for
 * COVER_WAIT_MS. Returns how it went; `ok` false = no real click reached the row (then webdriver clicks instead).
 */
async function realClickRow(gate: string, key: string): Promise<{ ok: boolean; how: string }> {
	if (realInputBlocked || !calib || pid === null) return { ok: false, how: `no real input in this run: ${realInputBlocked ?? 'not calibrated'}` };
	const deadline = Date.now() + COVER_WAIT_MS;
	for (;;) {
		if (!(await waitUnlocked(gate))) return { ok: false, how: 'the screen stayed locked' };
		if (!(await waitUserIdle(gate))) return { ok: false, how: 'the user was at the keyboard or the mouse' };
		const point = await browser.execute((k) => {
			const b = document.querySelector<HTMLElement>(`[data-testid="agent-row-${k}"] > button`);
			if (!b) return null;
			b.scrollIntoView({ block: 'center', inline: 'nearest' });
			const r = b.getBoundingClientRect();
			if (r.width <= 0 || r.height <= 0) return null;
			const x = Math.round(r.left + Math.min(r.width / 2, 60));
			const y = Math.round(r.top + r.height / 2);
			const hit = document.elementFromPoint(x, y);
			return { x, y, onButton: !!hit && b.contains(hit) };
		}, key);
		const frame = await agentsFrame();
		const spot = await quietSpot();
		if (!point || !point.onButton || !frame) {
			environment(gate, `the row ${key}’s button is not on screen in the Agents window for a real click`, { point, frame });
			return { ok: false, how: 'the row’s button is not on screen' };
		}
		const s = toScreen(frame, point);
		const before = (await mouseRecs()).length;
		let facts: unknown;
		try {
			ri(['move', String(pid), String(s.x), String(s.y), calib.route]);
			await pause(150);
			facts = ri(['click', String(pid), String(s.x), String(s.y), calib.route])[0];
		} catch (e) {
			const msg = String(e);
			if (/topmost window|not frontmost|no on-screen window|focused window/.test(msg) && Date.now() < deadline) {
				fact(gate, `the real click on the row ${key} was refused (another window on top, or the app lost the front); waiting and trying again`, { detail: msg });
				await pause(5_000);
				await agentsToFront(gate);
				await switchTo(AGENTS);
				continue;
			}
			environment(gate, `realinput refused the click on the row ${key}: ${msg}`, { client: point, screen: s });
			return { ok: false, how: `realinput refused: ${msg}` };
		}
		lastOwnInput = Date.now();
		// Off the button at once (its tooltip would be a window of the app under the pointer).
		await parkPointer(gate, frame, spot);
		await pause(250);
		const down = (await safe(mouseRecs, [] as MouseRec[])).slice(before).find((m) => m.type === 'mousedown');
		fact(gate, `real click sent on the row ${key}`, { client: point, screen: s, route: calib.route, down, facts });
		if (!down) {
			environment(gate, `the Agents page saw no mousedown from the real click on the row ${key}`, { client: point, screen: s, facts });
			return { ok: false, how: 'no mousedown seen' };
		}
		if (down.row !== key || !down.inButton) {
			environment(gate, `the real click meant for the row ${key} landed elsewhere (row ${String(down.row)}, in its button: ${down.inButton})`, { client: point, screen: s, down });
			return { ok: true, how: 'real click (landed elsewhere)' };
		}
		return { ok: true, how: `real click (${calib.route})` };
	}
}

interface IpcMark {
	names: number;
	captured: number;
}
interface Pressed {
	how: string;
	mark: IpcMark;
	/** The `agents_open_root` round trip of this press (null when none came). */
	answer: CapturedIpc | null;
}
const actionOf = (c: CapturedIpc | null | undefined) => (c?.body as { action?: unknown } | null | undefined)?.action ?? null;
/** Press a row of the Agents window: a real click on its first button (webdriver's click when no real click can be sent). */
async function press(gate: string, row: ARow): Promise<Pressed> {
	await agentsToFront(gate);
	await switchTo(AGENTS);
	const mark: IpcMark = { names: (await readGateRecord()).ipc.length, captured: (await readCapturedIpc()).length };
	const real = await realClickRow(gate, row.key);
	let how = real.how;
	if (!real.ok) {
		if (realInputBlocked === null) environment(gate, `the row ${row.name} was pressed by webdriver’s click, not a real click (${real.how})`);
		const sel = `[data-testid="agent-row-${row.key}"] > button`;
		try {
			await browser.$(sel).click();
			how = `webdriver click (${real.how})`;
		} catch (e) {
			const done = await browser.execute((s) => {
				const el = document.querySelector<HTMLElement>(s);
				el?.click();
				return el !== null;
			}, sel);
			how = done ? `page click (${real.how}; webdriver click threw: ${String(e)})` : 'no such row';
		}
	}
	const a = await waitFor(
		() => inWindow(AGENTS, () => capturedSince(mark.captured, 'agents_open_root')),
		(l) => l.length > 0 && l[0]!.body !== null,
		20_000,
		200,
	);
	return { how, mark, answer: a.value[0] ?? null };
}
const emptyArgs = (a: unknown) => a === null || a === undefined || (typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 0);
/** 契約6 の 1 at one press (as G13 of 要件103): what the Agents page sent. */
async function judgeIpc(gate: string, row: ARow, mark: IpcMark): Promise<void> {
	const { commands, captured } = await inWindow(AGENTS, async () => ({
		commands: (await readGateRecord()).ipc.slice(mark.names).filter((c) => !c.startsWith('plugin:')),
		captured: (await readCapturedIpc()).slice(mark.captured),
	}));
	const of = (cmd: string) => captured.filter((c) => c.cmd === cmd);
	const keyOnly = (c: CapturedIpc | undefined) => !!c && canon(c.args) === canon({ key: row.key });
	const markRead = of('agents_mark_read');
	const openRoot = of('agents_open_root');
	const bare = [...of('agents_root_windows'), ...of('agents_snapshot')].every((c) => emptyArgs(c.args));
	const other = commands.filter((c) => !['agents_mark_read', 'agents_open_root', 'agents_root_windows', 'agents_snapshot'].includes(c));
	judge(
		gate,
		`${row.name}: the Agents page sent agents_mark_read and agents_open_root once each with the row’s key only, and besides them only agents_root_windows / agents_snapshot without an argument (契約6 の 1)`,
		markRead.length === 1 && keyOnly(markRead[0]) && openRoot.length === 1 && keyOnly(openRoot[0]) && other.length === 0 && bare,
		{ key: row.key, commands, mark_read: markRead.map((c) => c.args), open_root: openRoot.map((c) => c.args), other },
	);
}

// --- the run -------------------------------------------------------------------------------------

describe('要件106 gate: a session in a git worktree outside its repository shows in the repository’s window, or the worktree’s', function () {
	this.timeout(900_000);
	let ex: Expect | null = null;
	/** The screen is not locked: the gates can run. */
	let usable = false;
	/** S0 passed: the fixtures are what the gate assumes and the Agents window lists the rows. */
	let ready = false;
	const byName: Record<string, ARow> = {};
	const R = (name: string): ARow => {
		const row = byName[name];
		if (!row) throw new Error(`no row named ${name} (S0)`);
		return row;
	};
	/** A gate that cannot run because S0 failed: one failed judgement, so the count shows it. */
	const notReady = (gate: string): boolean => {
		if (ready) return false;
		judge(gate, 'not run: the fixtures or the rows of the Agents window are not what the gate assumes (S0)', false);
		return true;
	};
	/** The windows the gate opened and has not closed yet (closed at the end, whatever happened). */
	const opened: string[] = [];
	const repoUri = () => `file://${ex!.repository}`;
	const wtUri = () => `file://${ex!.worktree}`;
	/**
	 * Setup: main is the app's front document window, by AX. No row's press brings main forward in these fixtures (the
	 * row of notes/docs has the root ~/w/notes/docs, not main's ~/w/notes), so when AX cannot raise it the press after
	 * this goes on from where the windows are; the judgements of that press still read which window came forward.
	 */
	const mainToFront = async (gate: string): Promise<boolean> => bringDocFront(gate, MAIN);
	/** Setup: the document window `label` is in front — by AX, else by a press on `row` (a row whose press brings it forward). */
	const docToFront = async (gate: string, label: string, row: string): Promise<boolean> => {
		if (label === MAIN) return mainToFront(gate);
		if (await bringDocFront(gate, label)) return true;
		await press(gate, R(row));
		const r = await waitFront(label, 8_000);
		fact(gate, `setup: the window ${label} put in front by a press on the row ${row} (AX did not raise it)`, { done: r.ok, ...frontBrief(r.value, label) });
		return r.ok;
	};
	/** After a pause: the number of document windows is `before` plus `delta`. */
	const judgeCount = async (gate: string, item: string, before: string[], delta: number): Promise<boolean> => {
		await pause(2_000);
		const after = await docWindows();
		return judge(gate, item, after.length === before.length + delta && before.every((h) => after.includes(h)), { before, after });
	};
	/** Open the worktree's window with the product's own command (File ▸ Open Folder in New Window runs `new_window`). */
	const openWorktreeWindow = async (gate: string): Promise<string | null> => {
		const before = await docWindows();
		const made = await inWindow(MAIN, () => invokeFromPage<string>('new_window', { root: wtUri() }));
		const label = await waitNewDoc(before);
		if (label === null) {
			must(gate, `setup: a window on ${wtUri()} was opened (new_window with that root, the product’s own command)`, false, { made, after: await docWindows() });
			return null;
		}
		opened.push(label);
		await switchTo(label);
		await pageReady(30_000);
		const shows = await waitFor(() => safe(rootShownNow, null), (v) => trimSlash(v ?? '') === wtUri(), 30_000);
		must(gate, `setup: the window ${label} opened by new_window shows the worktree’s folder (its status bar’s root is ${wtUri()})`, shows.ok, { made, label, root: shows.value });
		await prepareDoc();
		await switchTo(MAIN);
		return label;
	};
	/** A press whose window is open already (the event's way) and the session's tab it must show there. */
	const pressShows = async (
		gate: string,
		what: string,
		row: ARow,
		target: string,
		title: string,
		answer: Record<string, unknown>,
	): Promise<{ watch: SessionWatch; mark: IpcMark }> => {
		const before = await docWindows();
		const docMark = await inWindow(target, async () => (await readCapturedIpc()).length);
		const p = await press(gate, row);
		judge(gate, `${what}: agents_open_root answered focused (the window is open)`, actionOf(p.answer) === 'focused', { how: p.how, answer: p.answer });
		judgeFront(gate, `${what}: the window ${target}`, await waitFront(target, 10_000), target);
		await switchTo(target);
		const w = await watchSession(title, 20_000);
		judge(gate, `${what}: a "${title}" tab is in front in that window`, w.tabOk, { tabs: w.tabs, after_ms: w.after_ms });
		judgeNoLine(gate, what, w);
		const asked = await capturedSince(docMark, 'agent_panel_open');
		judge(gate, `${what}: that window asked agent_panel_open once, with the row’s key only, and got ${JSON.stringify(answer)} (契約1 の 4)`, asked.length === 1 && canon(asked[0]!.args) === canon({ key: row.key }) && canon(asked[0]!.body) === canon(answer), { asked });
		await judgeCount(gate, `${what}: no document window was added`, before, 0);
		await judgeIpc(gate, row, p.mark);
		return { watch: w, mark: p.mark };
	};
	/** A press that opens the window of the repository (no window of it): the session comes through the hand-off at its start. */
	const pressOpens = async (gate: string, what: string, row: ARow, title: string): Promise<string | null> => {
		const before = await docWindows();
		const p = await press(gate, row);
		judge(gate, `${what}: agents_open_root answered opened (no window of the repository)`, actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
		const label = await waitNewDoc(before);
		must(gate, `${what}: a new document window appeared`, label !== null, { before, after: await docWindows() });
		opened.push(label!);
		await switchTo(label!);
		const w = await watchSession(title, 30_000);
		judge(gate, `${what}: the hand-off at the window’s start — a "${title}" tab is in front in the new window`, w.tabOk, { tabs: w.tabs, after_ms: w.after_ms });
		judgeNoLine(gate, what, w);
		const entry = (await listWindows()).find((x) => x.label === label);
		judge(gate, `${what}: it was opened on the row’s root ${repoUri()} (the repository — not the worktree’s folder) and with no file`, !!entry && trimSlash(entry.root ?? '') === repoUri() && (entry.initialPath ?? null) === null, { entry, want: repoUri() });
		judgeFront(gate, `${what}: the new window of ~/w/theta`, await waitFront(label!, 10_000), label!);
		await judgeCount(gate, `${what}: exactly one document window was added`, before, 1);
		await judgeIpc(gate, row, p.mark);
		await switchTo(label!);
		await prepareDoc();
		return label;
	};

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		current = await browser.getWindowHandle();
		ex = readExpect();
		const tmuxEx = ex;
		tmuxSessionNames = () => {
			const out = tmuxOr(tmuxEx, ['list-sessions', '-F', '#{session_name}']);
			return out.startsWith('ERROR:') ? [] : out.split('\n').filter(Boolean);
		};
		pid = appPid();
		await installGateRecorder();
		await setIpcCapture(DOC_CAPTURE);
		// A locked screen empties the windows' AX: wait for it, then stop (never green).
		const lock = await waitFor(screenLocked, (l) => !l, 120_000, 5_000);
		usable = !lock.value && current === MAIN;
		if (lock.value) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked) for 2 minutes: the windows’ AX is empty and no window can come to the front; nothing was run');
		else if (current !== MAIN) environment('setup', `the session’s first window is ${current}, not main; nothing was run`);
		const ax0 = pid !== null ? axWins(pid) : null;
		fact('setup', 'the app is up with the fixtures', {
			home: FX_HOME,
			base: BASE,
			expect: ex,
			pid,
			first_window: current,
			ax_windows: ax0,
			front_is_read_by: ax0 !== null && ax0.length > 0 ? 'AXMain (axtool axwins, the pid of the build under test)' : 'the app’s key window (plugin:window|is_focused): AX gave no window',
			realinput: realinput || null,
			tmux: tmuxOr(ex, ['list-panes', '-a', '-F', '#{session_name} #{window_id} #{pane_id} #{pane_pid} #{window_active}#{pane_active}']),
		});
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
		await switchTo(MAIN).catch(() => {});
	});
	after(async function () {
		if (!DEVICE) return;
		for (const label of [...opened].reverse()) await safe(() => closeDoc(label), false);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments });
	});

	it('S0: the fixtures are what the gate assumes, and the Agents window lists the worktree’s rows in the repository’s card', async function () {
		if (!usable) return this.skip();
		const e = ex!;
		const repo = e.repository;
		const wt = e.worktree;
		const want = `gitdir: ${repo}/.git/worktrees/${path.basename(wt)}`;
		let gitLine: string | null = null;
		try {
			if (fs.lstatSync(path.join(wt, '.git')).isFile()) gitLine = (fs.readFileSync(path.join(wt, '.git'), 'utf8').split('\n')[0] ?? '').trim();
		} catch {
			gitLine = null;
		}
		const inHome = FX_HOME !== '' && fs.realpathSync(FX_HOME) === fs.realpathSync(e.home);
		const shaped = judge(
			'S0',
			'the fixtures’ ~/w/theta-wt is a git worktree of ~/w/theta beside it (its .git is a FILE whose first line names ~/w/theta/.git/worktrees/theta-wt; not under ~/w/theta, not under the home’s ~/.claude), all in the throwaway home',
			inHome && path.dirname(wt) === path.dirname(repo) && !`${wt}/`.startsWith(`${repo}/`) && !`${wt}/`.startsWith(`${path.join(e.home, '.claude')}/`) && gitLine === want && path.basename(repo) === REPO_NAME && path.basename(wt) === WT_NAME,
			{ repository: repo, worktree: wt, git_file_first_line: gitLine, want },
		);
		if (!(await openAgentsWindow('S0'))) return;
		await installGateRecorder();
		await setIpcCapture(AGENTS_CAPTURE);
		const r = await waitFor(agentsRowsHere, (l) => NAMES.every((n) => l.some((x) => x.name === n)), 60_000, 500);
		must('S0', `within 60 s the Agents window lists the rows ${NAMES.join(', ')}`, r.ok, { rows: r.value.map(briefRow) });
		for (const n of NAMES) byName[n] = r.value.find((x) => x.name === n)!;
		const inRepoCard = ['p106-wt-tmux', 'p106-wt-bg', 'p106-r-bg'].every((n) => byName[n]!.rootName === REPO_NAME && trimSlash(byName[n]!.rootPath ?? '').endsWith('/w/theta'));
		judge('S0', 'the worktree’s two rows sit in the card of the repository "theta" (要件94 契約16) with the row of the repository itself, and there is no card of the worktree’s folder "theta-wt"', inRepoCard && !r.value.some((x) => x.rootName === WT_NAME), { rows: NAMES.map((n) => briefRow(byName[n])) });
		const places: Record<string, string> = { 'p106-wt-tmux': 'tmux', 'p106-wt-bg': 'Background', 'p106-r-bg': 'Background', 'p106-n-other': 'Other' };
		ready = judge('S0', 'each row is on This Mac at the place the gate assumes (tmux, Background, Background, Other) and the row of notes/docs in the card "docs" (root ~/w/notes/docs: ~/w/notes is no repository here)', Object.entries(places).every(([n, p]) => !byName[n]!.remote && byName[n]!.place.includes(p)) && byName['p106-n-other']!.rootName === 'docs' && trimSlash(byName['p106-n-other']!.rootPath ?? '').endsWith('/w/notes/docs') && inRepoCard, {
			rows: NAMES.map((n) => briefRow(byName[n])),
		}) && shaped;
		fact('S0', 'screenshot of the Agents window', { file: await shot('req106-s0-agents') });
		await calibrate();
		if (realInputBlocked) environment('S0', `no real click can be sent: ${realInputBlocked} — the rows are pressed by webdriver’s click instead`);
		else fact('S0', 'the real clicks are calibrated on the Agents window', { calib });
	});

	it('W1: before any press, the repository’s rows say Open theta in Vellis', async function () {
		if (!usable) return this.skip();
		if (notReady('W1')) return;
		await judgeHints('W1', 'no window of ~/w/theta or ~/w/theta-wt', { 'p106-wt-tmux': openHint(REPO_NAME), 'p106-wt-bg': openHint(REPO_NAME), 'p106-r-bg': openHint(REPO_NAME) }, 20_000);
	});

	it('W2・W3 (b): the worktree’s window is open — its rows bring THAT window forward and show the session there', async function () {
		if (!usable) return this.skip();
		if (notReady('W2')) return;
		const e = ex!;
		const wtWin = await openWorktreeWindow('W2');
		if (wtWin === null) return;
		await judgeHints('W2', 'with the worktree’s window open (契約4 の 1)', { 'p106-wt-tmux': showHint(WT_NAME), 'p106-wt-bg': showHint(WT_NAME), 'p106-r-bg': openHint(REPO_NAME) }, 25_000);

		// tmux: main in front first, so the worktree's window coming forward is a change.
		await mainToFront('W2');
		resetActive(e);
		const activeBefore = activeOf(e, e.tmux.pane);
		await pressShows('W2', '(b) the tmux row', R('p106-wt-tmux'), wtWin, TMUX_TITLE, { action: 'tmux', session: e.tmux.session });
		const client = await waitFor(() => clientsOf(e), (c) => c.includes(e.tmux.session), 20_000, 500);
		judge('W2', `(b) the tmux row: the app’s tmux client is attached to ${e.tmux.session} on the throwaway server`, client.ok, { clients: client.value });
		const act = await waitFor(() => activeOf(e, e.tmux.pane), (a) => a === '1 1', 5_000);
		judge('W2', '(b) the tmux row: the agent’s window and pane are the active ones (1 1; 0 0 before the press)', act.ok && activeBefore === '0 0', { before: activeBefore, after: act.value });
		fact('W2', 'screenshot of the worktree’s window with the tmux tab', { file: await inWindow(wtWin, () => shot('req106-w2-wt-tmux')) });

		// Background: main in front first, a tab that is not a session's in front of the worktree's window.
		await inWindow(wtWin, () => plainTabToFront(wtWin));
		await mainToFront('W2');
		const n0 = attaches(e.calls, 'p106-wt-bg');
		await pressShows('W2', '(b) the Background row', R('p106-wt-bg'), wtWin, WT_BG_TITLE, { action: 'attach', id: 'p106-wt-bg', name: 'p106-wt-bg' });
		const got = await waitFor(() => attaches(e.calls, 'p106-wt-bg'), (n) => n >= n0 + 1, 20_000, 500);
		judge('W2', '(b) the Background row: the fake claude got `attach p106-wt-bg` once', got.value === n0 + 1, { before: n0, calls: calls(e.calls) });
		await switchTo(wtWin);
		const end = await tabs();
		judge('W2', '(b) the worktree’s window has one tmux tab and one claude-attach tab of the rows', end.filter((t) => t.title === TMUX_TITLE).length === 1 && end.filter((t) => t.title === WT_BG_TITLE).length === 1, { tabs: end });

		// W3: the worktree's window's Sessions panel (要件111 契約1) — the worktree's sessions only. 要件111 契約2 の 1: the tmux
		// session `theta` (under this window's root) is one row that holds its one agent p106-wt-tmux — no row of the agent's
		// own (before 要件111: the agent's row, folder "src" with the worktree mark). Its folder is its front pane's (要件95):
		// the agent's pane, made active by the press above.
		const kT = R('p106-wt-tmux').key;
		const kB = R('p106-wt-bg').key;
		const isTheta = (x: PanelRow) => x.tmux && x.session === e.tmux.session;
		const panel = await waitFor(() => safe(panelFacts, null), (p) => !!p && p.rows.some(isTheta) && p.rows.some((x) => x.key === kB), 20_000, 500);
		const rows = panel.value?.rows ?? [];
		judge('W3', `契約1 の 2・要件111 契約2: the worktree’s window’s Sessions panel lists the worktree’s two sessions and no other — the tmux session ${e.tmux.session} and the Background row (not the row of ~/w/theta, not the row of notes)`, panel.ok && rows.length === 2, { rows });
		const rT = rows.find(isTheta);
		const rB = rows.find((x) => x.key === kB);
		judge('W3', `要件111 契約2 の 1・契約4: the tmux session ${e.tmux.session}’s row holds its agent p106-wt-tmux (its name shown, no row of the agent’s own) and its folder is "src" (relative to the window’s root)`, !!rT && rT.agentName === 'p106-wt-tmux' && rT.folder === 'src' && !rows.some((x) => x.key === kT), { row: rT });
		fact('W3', 'the tmux session’s row and the worktree mark (要件111 契約4 does not list the mark for a tmux session’s row: recorded, not judged)', { mark: rT?.mark ?? null, markTitle: rT?.markTitle ?? null });
		judge('W3', '契約2 の 3: the Background row’s folder is "." with the worktree mark', !!rB && rB.folder === '.' && rB.mark, { row: rB });
		judge('W3', 'the mark says Worktree on hover (title, 質問 11)', !!rB && rB.markTitle === 'Worktree', { background: rB });
		judge('W3', 'nothing in that panel is the row of ~/w/theta itself', !rows.some((x) => x.key === R('p106-r-bg').key), { rows });
		fact('W3', 'screenshot of the worktree’s window', { file: await shot('req106-w3-wt-panel') });

		// Closed again: the rows are the repository's once more.
		must('W2', 'setup: the worktree’s window was closed (webdriver’s close)', await closeDoc(wtWin));
		opened.splice(opened.indexOf(wtWin), 1);
		await judgeHints('W2', 'after the worktree’s window was closed (no window of ~/w/theta)', { 'p106-wt-tmux': openHint(REPO_NAME), 'p106-wt-bg': openHint(REPO_NAME) }, 25_000);
	});

	it('W4・W5 (a): no window of the worktree — the repository’s window opens or comes forward and shows the session', async function () {
		if (!usable) return this.skip();
		if (notReady('W4')) return;
		const e = ex!;
		const tmuxRow = R('p106-wt-tmux');
		const bgRow = R('p106-wt-bg');

		// 1) tmux opens the window (hand-off), Background brings it forward (event).
		resetActive(e);
		const activeBefore = activeOf(e, e.tmux.pane);
		const win1 = await pressOpens('W4', '(a) the tmux row, no window', tmuxRow, TMUX_TITLE);
		if (win1 === null) return;
		const client = await waitFor(() => clientsOf(e), (c) => c.includes(e.tmux.session), 20_000, 500);
		judge('W4', `(a) the tmux row: the app’s tmux client is attached to ${e.tmux.session}`, client.ok, { clients: client.value });
		const act = await waitFor(() => activeOf(e, e.tmux.pane), (a) => a === '1 1', 5_000);
		judge('W4', '(a) the tmux row: the agent’s window and pane are the active ones (1 1; 0 0 before the press)', act.ok && activeBefore === '0 0', { before: activeBefore, after: act.value });
		await judgeHints('W4', 'after the press opened the repository’s window (契約4 の 1)', { 'p106-wt-tmux': showHint(REPO_NAME), 'p106-wt-bg': showHint(REPO_NAME), 'p106-r-bg': showHint(REPO_NAME) }, 25_000);
		fact('W4', 'screenshot of the repository’s window with the tmux tab', { file: await inWindow(win1, () => shot('req106-w4-repo-tmux')) });

		// W5: the repository's window's Sessions panel — the worktree's rows mixed with the row of R, with the worktree's name
		// and mark. 要件111 契約6: the tmux session `theta` lives in ~/w/theta-wt, outside this window's root (要件95 契約4 の 1),
		// so it is no session row here; its agent p106-wt-tmux is in the agents' range (要件106) and stays a row of its own.
		await switchTo(win1);
		const kT = tmuxRow.key;
		const kB = bgRow.key;
		const kR = R('p106-r-bg').key;
		const panel = await waitFor(() => safe(panelFacts, null), (p) => !!p && [kT, kB, kR].every((k) => p.rows.some((x) => x.key === k)), 20_000, 500);
		const rows = panel.value?.rows ?? [];
		judge('W5', '契約1 の 1: the repository’s window’s Sessions panel lists the worktree’s two rows and the row of ~/w/theta itself', panel.ok, { rows });
		const rT = rows.find((x) => x.key === kT);
		const rB = rows.find((x) => x.key === kB);
		const rR = rows.find((x) => x.key === kR);
		judge('W5', '契約2 の 2: the row of p106-wt-tmux (an agent’s row here: its tmux session is outside this root) has the folder "theta-wt/src" (the worktree’s folder name and the rest) with the worktree mark', !!rT && rT.folder === `${WT_NAME}/src` && rT.mark, { row: rT });
		judge('W5', '契約2 の 2: the Background row’s folder is "theta-wt" with the worktree mark', !!rB && rB.folder === WT_NAME && rB.mark, { row: rB });
		judge('W5', 'the mark says Worktree on hover (title)', !!rT && !!rB && rT.markTitle === 'Worktree' && rB.markTitle === 'Worktree', { tmux: rT, background: rB });
		judge('W5', '契約2 の 3: the row of ~/w/theta itself says "." without the mark', !!rR && rR.folder === '.' && !rR.mark, { row: rR });
		judge('W5', 'the row of notes/docs is not in it (cwd outside ~/w/theta, root ~/w/notes/docs)', !rows.some((x) => x.key === R('p106-n-other').key), { rows });
		judge('W5', 'the worktree’s rows are mixed in the one list (契約1 の 3: no list of their own): the panel has exactly these three rows (no tmux session’s row: theta is outside this root)', rows.length === 3 && !rows.some((x) => x.tmux), { rows });
		fact('W5', 'screenshot of the repository’s window’s Sessions panel', { file: await shot('req106-w5-repo-panel') });

		await mainToFront('W4');
		const n0 = attaches(e.calls, 'p106-wt-bg');
		await pressShows('W4', '(a) the Background row, the repository’s window open', bgRow, win1, WT_BG_TITLE, { action: 'attach', id: 'p106-wt-bg', name: 'p106-wt-bg' });
		const got = await waitFor(() => attaches(e.calls, 'p106-wt-bg'), (n) => n >= n0 + 1, 20_000, 500);
		judge('W4', '(a) the Background row: the fake claude got `attach p106-wt-bg` once', got.value === n0 + 1, { before: n0, calls: calls(e.calls) });

		// 2) The other order: the window closed, Background opens it (hand-off), tmux brings it forward (event).
		must('W4', 'setup: the repository’s window was closed (webdriver’s close)', await closeDoc(win1));
		opened.splice(opened.indexOf(win1), 1);
		await judgeHints('W4', 'after the repository’s window was closed', { 'p106-wt-tmux': openHint(REPO_NAME), 'p106-wt-bg': openHint(REPO_NAME) }, 25_000);
		const n1 = attaches(e.calls, 'p106-wt-bg');
		const win2 = await pressOpens('W4', '(a) the Background row, no window', bgRow, WT_BG_TITLE);
		if (win2 === null) return;
		const got2 = await waitFor(() => attaches(e.calls, 'p106-wt-bg'), (n) => n >= n1 + 1, 20_000, 500);
		judge('W4', '(a) the Background row, no window: the fake claude got `attach p106-wt-bg` once', got2.value === n1 + 1, { before: n1, calls: calls(e.calls) });
		await judgeHints('W4', 'after the Background row opened the repository’s window', { 'p106-wt-tmux': showHint(REPO_NAME), 'p106-wt-bg': showHint(REPO_NAME) }, 25_000);

		await mainToFront('W4');
		resetActive(e);
		const activeBefore2 = activeOf(e, e.tmux.pane);
		await pressShows('W4', '(a) the tmux row, the repository’s window open', tmuxRow, win2, TMUX_TITLE, { action: 'tmux', session: e.tmux.session });
		const act2 = await waitFor(() => activeOf(e, e.tmux.pane), (a) => a === '1 1', 5_000);
		judge('W4', '(a) the tmux row, the window open: the agent’s window and pane are the active ones (1 1; 0 0 before the press)', act2.ok && activeBefore2 === '0 0', { before: activeBefore2, after: act2.value });
	});

	it('W6: both windows open — the worktree’s row goes to the worktree’s window, the repository’s row to the repository’s', async function () {
		if (!usable) return this.skip();
		if (notReady('W6')) return;
		const e = ex!;
		const repoWin = (await listWindows()).find((w) => opened.includes(w.label) && trimSlash(w.root ?? '') === repoUri())?.label ?? null;
		if (repoWin === null) {
			judge('W6', 'not run: the repository’s window that W4 left open is not there', false, { opened, windows: await listWindows() });
			return;
		}
		const wtWin = await openWorktreeWindow('W6');
		if (wtWin === null) return;
		await judgeHints('W6', 'with both windows open (契約3 の 1: the worktree’s window first)', { 'p106-wt-tmux': showHint(WT_NAME), 'p106-wt-bg': showHint(WT_NAME), 'p106-r-bg': showHint(REPO_NAME) }, 25_000);

		// The worktree's Background row with the repository's window in front: the WORKTREE's window comes forward.
		// The scene is "no tab of the row anywhere" (AC-106-8 (b)): the `claude: p106-wt-bg` tab W4 left in the repository's
		// window is closed first (its close button). With that tab open the product brings IT forward instead and answers
		// `shown` (src-tauri/src/commands/agent_panel.rs `attached.locate`: one claude-attach tab per session, 要件103) —
		// the repository's window comes forward and no tab is made in the worktree's (gate run 2 of 2026-12-12).
		const leftTabs = (await inWindow(repoWin, tabs)).filter((t) => t.title === WT_BG_TITLE);
		for (const t of leftTabs) {
			await inWindow(repoWin, () =>
				browser.execute((id) => {
					document.querySelector<HTMLElement>(`[data-testid="tab-close-${id}"]`)?.click();
				}, t.id),
			);
		}
		const closedLeft = await waitFor(() => inWindow(repoWin, tabs), (l) => !l.some((t) => t.title === WT_BG_TITLE), 10_000, 300);
		must('W6', `setup: no "${WT_BG_TITLE}" tab is open anywhere — the one W4 left in the repository’s window was closed (its close button)`, closedLeft.ok && !(await inWindow(wtWin, tabs)).some((t) => t.title === WT_BG_TITLE), { closed: leftTabs, repo_tabs: closedLeft.value });
		// The app lets go of the closed tab's session (its PTY ends) before the press.
		await pause(2_000);
		// By AX only: a press on p106-r-bg would make its tab before the press judged below (then agent_panel_open answers shown).
		await bringDocFront('W6', repoWin);
		const repoTabsBefore = await inWindow(repoWin, tabs);
		const n0 = attaches(e.calls, 'p106-wt-bg');
		await pressShows('W6', 'the worktree’s Background row, both windows open', R('p106-wt-bg'), wtWin, WT_BG_TITLE, { action: 'attach', id: 'p106-wt-bg', name: 'p106-wt-bg' });
		const fr = await readFront();
		judge('W6', '...and the repository’s window is not the front one', !verdictFor(fr, repoWin).front, frontBrief(fr, repoWin));
		const repoTabsAfter = await inWindow(repoWin, tabs);
		judge('W6', '...and no tab was added in the repository’s window', repoTabsAfter.length === repoTabsBefore.length, { before: repoTabsBefore, after: repoTabsAfter });
		const got = await waitFor(() => attaches(e.calls, 'p106-wt-bg'), (n) => n >= n0 + 1, 20_000, 500);
		judge('W6', '...and the fake claude got `attach p106-wt-bg` once more (the worktree’s window’s own tab)', got.value === n0 + 1, { before: n0, calls: calls(e.calls) });

		// The repository's own row with the worktree's window in front: the repository's window comes forward.
		const wtTabsBefore = await inWindow(wtWin, tabs);
		await pressShows('W6', 'the row of ~/w/theta itself, both windows open', R('p106-r-bg'), repoWin, R_BG_TITLE, { action: 'attach', id: 'p106-r-bg', name: 'p106-r-bg' });
		const fr2 = await readFront();
		judge('W6', '...and the worktree’s window is not the front one (契約3 の 2: the row of the repository itself goes to the repository’s window)', !verdictFor(fr2, wtWin).front, frontBrief(fr2, wtWin));
		const wtTabsAfter = await inWindow(wtWin, tabs);
		judge('W6', '...and no tab was added in the worktree’s window', wtTabsAfter.length === wtTabsBefore.length, { before: wtTabsBefore, after: wtTabsAfter });
		fact('W6', 'screenshot of the repository’s window at the end', { file: await inWindow(repoWin, () => shot('req106-w6-repo')) });
	});

	it('verdict: every judgement passed and no gate was stopped by the environment', () => {
		if (!DEVICE) return;
		report(REPORT, { gate: 'count', variant: VARIANT, judged, passed, environments: environments.length });
		if (environments.length > 0 || fails.length > 0 || judged === 0) {
			throw new Error(`req106 gate: ${fails.length} failed, ${environments.length} environment stop(s), ${judged} judged\n${[...fails, ...environments.map((x) => `environment ${x}`)].join('\n')}`);
		}
	});
});
