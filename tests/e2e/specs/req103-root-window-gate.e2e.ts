import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	explorerNames,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	readGateRecord,
	report,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件103 (a row of the Agents window opens the Vellis window of its root) — the device gate, against the live
 * webviews of a webdriver build on a real screen (docs/requirements/req-103.md 契約1〜5; AC-103-3〜7 as the device
 * sees them). No operator and no real input: rows and buttons are pressed by webdriver, the menu events are emitted to
 * ONE window the way the native items emit them (`plugin:event|emit_to`, target = that window's label), which of the
 * app's own windows is in front is read by AX (`axtool axwins`, the pid of the build under test only) or, when AX gives
 * nothing, by the app's own key window (`plugin:window|is_focused`), and tmux is read on the gate's own throwaway
 * server. "In front" always means among the windows of the build under test — never the frontmost window of the
 * screen, and the CG window list is not used for an order. Nothing of the user's is brought to the front.
 *
 * Fixtures, `main` (run-gate-spec.sh req103 main: the preparation of req102, then scripts/gate-device/req103-fixtures.sh;
 * the paths, pids and panes are in `<home>/.req103/expect.json`): eight roots under the throwaway home, each a git
 * repository, a git worktree of one of them made beside it (outside the repository's folder), one more root that is a
 * folder which does not exist, and a fake `claude` in the home's ~/.local/bin whose `claude agents --json` lists
 *   p103-a-tmux   ~/w/notes (the first window's root; cwd notes/src)   a pane of tmux session `notes`
 *   p103-a-bg     ~/w/notes                                            Background
 *   p103-a-other  ~/w/notes (cwd notes/docs)                           a `sleep` whose parent is launchd (Other)
 *   p103-b-tmux   ~/w/beta  (cwd beta/src; no window at the start)     a pane of tmux session `beta`
 *   p103-c-bg     ~/w/gamma (no window at the start)                   Background
 *   p103-d-other  ~/w/delta (cwd delta/docs; no window at the start)   Other
 *   p103-e-other  ~/w/epsilon (no window at the start)                 Other
 *   p103-p-bg     ~/w/launch — the folder the app is launched from     Background
 *   p103-z-bg     ~/w/zeta  (no window at the start)                   Background  (G15 only)
 *   p103-z-bg2    ~/w/zeta  (cwd zeta/src: the same root)              Background  (G15 only)
 *   p103-g-bg     ~/w/gone — a folder that does NOT exist (its root    Background  (G14 only; the gate makes the
 *                 is the cwd as written: no repository above it)                    folder late in G14)
 *   p103-h-wt-bg  ~/w/eta (no window at the start) — its cwd is        Background  (G16 only)
 *                 ~/w/eta-wt, a `git worktree add` of ~/w/eta made
 *                 BESIDE it: the root is the repository (要件94 契約16),
 *                 the cwd is not under it
 *   p103-nocwd    no cwd: the Other card, a row without a root
 * (S0 and the gates G1–G13 look at the first eight and p103-nocwd only; G14, G15 and G16 find their own rows, so a
 * wrong assumption about the four new ones stops those three gates and no other.)
 * Fixtures, `ssh` (run-gate-spec.sh req103 ssh: the preparation of `req94s2b ssh`, then req103-fixtures.sh setup-ssh):
 * the first window's root is ssh://vellis-e2e<sshd>/root; the disposable sshd is a remote machine whose sessions are
 * r-main and r-wt (root ~/w/product-vellis, a repository and its worktree), r-x, r-nocwd (no root) and r103-root
 * (root = the first window's).
 *
 * The user's environment: the app's tmux client and this spec use ONLY the throwaway server (TMUX_TMPDIR =
 * /private/tmp/v102.XXXXXX/tmux; every tmux command here is `tmux -S <that socket>` and refuses any other); TMUX /
 * TMUX_PANE are dropped by run-gate-spec.sh. No real claude / codex runs (the app's PATH holds no folder with one and
 * its login shell finds none — checked before the app starts; in `ssh` the sshd's session is checked too, and it looks
 * at the throwaway tmux folder). ~/.claude, ~/.codex, ~/.config/vellis/settings.json and ~/.ssh are the throwaway
 * home's. ssh goes to the disposable sshd on 127.0.0.1 only. Only rows of the fixtures (by their names) are pressed.
 * The gate never closes the window `main`; the windows it closes are ones it opened (webdriver's close). When
 * run-gate-spec.sh refuses before the app starts (a real claude / codex would be reached, no tmux, the fixtures could
 * not be made) it writes one `environment` row into the same report and this spec is not run.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req103-report.jsonl`; `pass` true / false, a
 * line without `pass` is a fact, `environment` = the environment stopped that gate — never green; the last line of a
 * run, `gate: "count"`, has the number of judgements and how many passed):
 *   S0   the Agents window lists the fixtures' rows, each in the card of its root and at the place the gate assumes
 *   G1   AC-103-3 契約1 の 2: a root that has a window — the press adds no document window and that window is the front
 *        one of the app and holds the focus; also with another document window last in front; a minimised window is
 *        back (`unminimize`)
 *   G2   AC-103-3: a root without a window — exactly one document window is added, opened on that root with no file,
 *        in front; pressed again nothing is added
 *   G3   AC-103-4 契約1 の 2: the session in that window — tmux: a `tmux: <session>` tab in front (one, also after a
 *        second press), the agent's window and pane active on the throwaway server; Background: a `claude: <name>` tab
 *        and the fake `claude` got `attach <id>` once (no second one on a second press); another place (Other): the
 *        window only, its Agents panel says `Running in Other — it can't be shown here.` (no tab, no tmux client, no
 *        attach). Each on BOTH ways: a window that was open (the event) and a window just opened (the hand-off at
 *        its start)
 *   G4   the hand-off happens once: asked again from the new window `agent_root_pending` answers nothing; after the
 *        page of a new window is loaded again there is no second tab and the one line does not come again
 *   G5   with the Agents panel hidden: tmux and Background open their tabs and the panel stays hidden; only the row
 *        of another place shows the panel with its one line — also in a window just opened
 *   G6   Go ▸ Dashboard up in the root's window: the press closes it and the session (or the one line) shows
 *   G7   AC-103-5 (`ssh`): a remote row opens ONE window on ssh://<host><root> in front; a second row of that root
 *        adds none and brings it forward; the row of the first window's root brings `main` forward; no tmux tab, no
 *        claude-attach tab and no line
 *   G8   a row without a root: no window is added, none comes forward; only agents_mark_read is sent
 *   G9   AC-103-7 契約3 の 2: the title of the row's first button — `Open <root> in Vellis` without a window of the root,
 *        `Show <root>` with one; `Show …` after a press opened the window; `Open … in Vellis` again after that window
 *        was closed; none on the Vellis group's row and on a row without a root
 *   G10  a row of the Vellis group as before: its window and terminal tab come forward, no window is added, the page
 *        sends agents_focus_session (never agents_open_root)
 *   G11  契約2 の 6: a window on the history picker whose folder behind the picker is the row's root is not taken for
 *        the root's window (the row says `Open …`, the press opens another window, the picker stays); once the folder
 *        is chosen in the picker that window is the root's
 *   G12  契約5 の 3: with Always on Top on, the Agents window keeps its level above the document window brought forward
 *   G13  AC-103-6 契約4: at a press the Agents page sends only agents_mark_read {key}, agents_open_root {key} and
 *        agents_root_windows (no argument); a document window may not ask agents_open_root, the Agents window may not
 *        ask agent_root_pending; a key that is not a row (also a path or a URI) opens nothing — no window is added,
 *        none was opened on another root, and none SHOWS another root than before (each window's status bar)
 *   G14  契約2 の 6・契約1 の 5 (`main`): a window that could not open its root (the folder does not exist) tells so in
 *        the window (the history picker with `Could not open the folder: …`) and is not taken for the root's window —
 *        the row goes on saying `Open <root> in Vellis` and a second press opens another window (answer `opened`);
 *        once the folder exists and the first window's page is loaded again, that window is the root's (`Show <root>`,
 *        a press answers `focused` and brings IT forward, not the window that still shows the note)
 *   G15  AC-103-3 (`main`): four `agents_open_root` sent together from the Agents page (one script, Promise.all) —
 *        the same row four times, then two rows of one root twice each — add exactly ONE document window; one ask
 *        answers `opened`, the three others `focused`
 *   G16  AC-103-4 契約1 の 2 の 2 (`main`; 周回4, the fix of M-1 of the second check; rewritten by 要件106 R1, 2026-12-12):
 *        a row whose cwd is a git worktree made OUTSIDE its repository's folder sits in the repository's card; the press
 *        opens — pressed again, brings forward — the repository's window; that window has the row (要件106 契約1 の 1・4:
 *        `agent_panel_open` with the row's key answers the attach of the row, or `shown` once its tab is there), so a `claude: p103-h-wt-bg` tab is in
 *        front there and the fake claude got `attach p103-h-wt-bg` once — on BOTH ways (the hand-off at a new window's
 *        start, the event to a window that is open; pressed again the tab comes forward, no second one) and also with
 *        the panel hidden (it stays hidden, as a Background row's does in G5); no one line in any of them (neither
 *        `This session can't be shown here.` nor `Not running under this folder — it can't be shown here.`), no tmux
 *        tab. Before 要件106: no tab, and that window's Agents panel said `Not running under this folder — …`
 *   G18  試用での確認項目 2, judged (2026-12-11, 由谷「機械で確認できるものが多くないですか？」; `main`): the window brought
 *        forward keeps its frame (±2 pt) and is whole on one screen's visible area; a new window opens 24 pt right of
 *        and below the front document window (cascade_from), 1280 × 800, whole on one screen; with the front window
 *        8 pt from the bottom-right corner of its screen the new window is still whole on it (main is put back after)
 *   G17  試用での確認項目 3, judged (the same day; `main`): main's display is moved one Space over with Mission Control's
 *        own key (scripts/gate-device/spaces.swift `switch`: the pointer on that display, Control + → / ←, the
 *        pointer put back), the Agents window is closed and opened there; a press on main's row brings main's Space
 *        back on that display, main in front with the focus and on screen. Every display is put back on the Space it
 *        showed before, also when a check fails. Needs VELLIS_GATE_SPACES (the built spaces tool) and a display with
 *        two Spaces or more (else an environment stop). Space ids, the screens and the switches are in the report
 *   the last `it` fails when any judgement failed or any gate was stopped by the environment
 *
 * The number of judgements of a run in which everything passes (counted by reading the spec; the last line of the
 * report has the real one): `main` 303 (300 on the device 2026-12-11: 279 + G18 10 + G17 11; 要件106 R1 made G16 27, three
 * more) — S0 4, G1 22, G2 36, G3 28, G4 6, G5 7, G6 9, G8 3, G9 23, G10 5, G11 18,
 * G12 6, G13 54, G14 23, G15 11, G16 27 (251 on the device before G16 — run 3 of 2026-12-11; G16 adds 27 of its own
 * — 24 before 要件106 R1 — and 4 of G13, two at each of its first two presses) — and `ssh` 52 — S0 4, G7 20, G8 3, G9 11, G13 14 (as before:
 * nothing of 周回4 is judged in `ssh`). An environment stop takes its judgements away, so a smaller number with
 * `environments` above 0 is not a failed judgement.
 *
 * Build and run (from the repository root; no screen lock; the terminal needs the Accessibility permission for the AX
 * readings — without it the app's own key window is read instead and G12's level is recorded as a fact):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate103          # outside src-tauri/target, not named vellis (lib.sh)
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate103 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req103 main
 *   scripts/gate-device/run-gate-spec.sh req103 ssh
 *   (afterwards delete ~/Library/Preferences/vellis-gate103.plist — lib.sh)
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise. Not run on a device when written (2026-12-11): the red / green verdict belongs to the
 * test runner. G14, G15 and the last judgement of G13 were added for 周回3 (2026-12-11, the three fixes after the
 * first check) and were not run on a device when written either. G16 and its fixture (the worktree beside ~/w/eta)
 * were added for 周回4 (2026-12-11, the fix of M-1 of the second check) and were not run on a device when written.
 * G16 was rewritten by 要件106 R1 (2026-12-12, 要件106 周回3; the fixture is the same) and not run on a device when written.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const SSH = VARIANT === 'ssh';
const FX_HOME = process.env.VELLIS_GATE_REQ103_HOME ?? '';
const BASE = process.env.VELLIS_GATE_REQ103_BASE ?? '';
const LAUNCH = process.env.VELLIS_GATE_REQ103_LAUNCH ?? '';
const SSH_ALIAS = process.env.VELLIS_E2E_SSH_ALIAS ?? 'vellis-e2e';
const REPORT = 'req103-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const MAIN = 'main';
const AGENTS = 'agents';
const pause = (ms: number) => browser.pause(ms);

/** The words of the product (req-103.md 契約3 の 2; req-102.md 契約7 の 4; Rust agent_panel::cannot_show_message). */
const OTHER_NOTICE = "Running in Other — it can't be shown here.";
/**
 * 周回4: the one line of a row handed over by the Agents window that the window of its root does not have (the dash is
 * U+2014, as in OTHER_NOTICE). 要件106 R1: G16 now judges that it does NOT come (要件106 契約5 の 1).
 */
const NOT_UNDER_ROOT_NOTICE = "Not running under this folder — it can't be shown here.";
/** 要件106 契約5 の 2 (質問 9): the words of that one line now (src/lib/agents/agent-root.ts NOT_UNDER_THIS_FOLDER_NOTICE); G16: it does not come either. */
const SESSION_NOT_SHOWN_NOTICE = "This session can't be shown here.";
const showHint = (root: string) => `Show ${root}`;
const openHint = (root: string) => `Open ${root} in Vellis`;
const EMPTY_TAB_TITLE = 'New Tab';
/** The start of the note of a window that could not open its root (src/lib/root-picker.ts openFolderFailedMessage; 要件71). */
const COULD_NOT_OPEN_FOLDER = 'Could not open the folder:';
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
const MENU_DASHBOARD_EVENT = 'menu_dashboard';
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
const MENU_NEW_TERMINAL_TAB_EVENT = 'menu_new_terminal_tab';
/** What the recorder keeps with arguments and answers: in a document window, in the Agents window. */
const DOC_CAPTURE = ['agent_panel_open', 'tmux_open', 'claude_attach_open', 'terminal_spawn', 'agents_report_records', 'new_window', 'agent_root_pending'];
const AGENTS_CAPTURE = ['agents_mark_read', 'agents_open_root', 'agents_root_windows', 'agents_snapshot', 'agents_focus_session', 'agents_set_always_on_top', 'agent_root_pending'];

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
let judged = 0;
let passed = 0;
let facts = 0;
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, variant: VARIANT, ...extra });
	judged += 1;
	if (pass) passed += 1;
	else fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	facts += 1;
	report(REPORT, { gate, item, variant: VARIANT, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`); never green. */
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
const sameList = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const trimSlash = (s: string) => s.replace(/\/+$/, '');

// --- the fixtures --------------------------------------------------------------------------------

interface ExpectMain {
	variant: 'main';
	home: string;
	roots: { a: string; b: string; c: string; d: string; e: string; p: string; z: string; g: string; h: string };
	/** A git worktree of `roots.h` made beside it — outside the repository's folder (G16). */
	worktree_outside: string;
	launch: string;
	history: string;
	tmux_bin: string;
	tmux_tmpdir: string;
	socket: string;
	calls: string;
	local: string;
	tmux: { a_session: string; a_window: string; a_pane: string; b_session: string; b_window: string; b_pane: string };
	pids: { a_tmux: number; a_other: number; b_tmux: number; d_other: number; e_other: number };
}
interface ExpectSsh {
	variant: 'ssh';
	home: string;
	ssh_root: string;
	product_vellis: string;
	worktree: string;
	claude_x: string;
	calls: string;
	tmux_tmpdir: string;
	pids: { main: number };
}
function readExpect<T>(): T {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req103', 'expect.json'), 'utf8')) as T;
}

/** The rows the gate presses, by the names the fake `claude` gives them. */
const MAIN_NAMES = ['p103-a-tmux', 'p103-a-bg', 'p103-a-other', 'p103-b-tmux', 'p103-c-bg', 'p103-d-other', 'p103-e-other', 'p103-p-bg', 'p103-nocwd'];
const SSH_NAMES = ['r-main', 'r-wt', 'r-x', 'r-nocwd', 'r103-root'];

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

/** The gate's tmux: always `-S <the throwaway socket>` (refused unless it is under the gate's base). */
function tmux(ex: ExpectMain, args: string[]): string {
	if (!BASE || !BASE.startsWith('/private/tmp/v102.') || !ex.socket.startsWith(`${BASE}/`)) {
		throw new Error(`refusing tmux: the socket ${ex.socket} is not under the gate's base ${BASE}`);
	}
	return execFileSync(ex.tmux_bin, ['-S', ex.socket, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: ex.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', TMUX_TMPDIR: ex.tmux_tmpdir },
	}).trim();
}
function tmuxOr(ex: ExpectMain, args: string[]): string {
	try {
		return tmux(ex, args);
	} catch (e) {
		return `ERROR: ${String(e)}`;
	}
}
const clientsOf = (ex: ExpectMain) => tmuxOr(ex, ['list-clients', '-F', '#{session_name}']).split('\n').filter(Boolean);
const activeOf = (ex: ExpectMain, pane: string) => tmuxOr(ex, ['display-message', '-p', '-t', pane, '#{window_active} #{pane_active}']);

// --- the app's pid and AX (the pid of the build under test only) -----------------------------------

function axEnv(): NodeJS.ProcessEnv {
	return { ...process.env, AXTOOL_EXPECT_EXE: bin };
}
/** One JSON object per line from axtool; null when it cannot be run or fails. */
function ax(args: string[]): Record<string, unknown>[] | null {
	if (!axtool || !bin) return null;
	try {
		return execFileSync(axtool, args, { encoding: 'utf8', env: axEnv(), timeout: 30_000 })
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	} catch {
		return null;
	}
}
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
/** The app's AX windows, in AX's order (tooltips and other small untitled ones left out); null when AX cannot be asked. */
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
/** How many on-screen windows of the app at the NORMAL level (layer 0, all `cgwins` lists) have this frame. */
function normalLevelWindowsAt(pid: number, f: { x: number; y: number; w: number; h: number }): number | null {
	const rows = ax(['cgwins', String(pid)]);
	if (rows === null) return null;
	const near = (a: unknown, b: number) => Math.abs(Number(a) - b) <= 2;
	return rows.filter((r) => r.onscreen === true && near(r.x, f.x) && near(r.y, f.y) && near(r.w, f.w) && near(r.h, f.h)).length;
}
// --- Spaces and screens (G17・G18; scripts/gate-device/spaces.swift) -------------------------------------

const spacesTool = process.env.VELLIS_GATE_SPACES ?? '';
type Frame = { x: number; y: number; w: number; h: number };
interface ScreenInfo {
	display: string;
	frame: Frame;
	visible: Frame;
}
interface DisplaySpaces {
	display: string;
	current: number;
	spaces: number[];
}
function spacesRun(args: string[]): Record<string, unknown>[] | null {
	if (!spacesTool) return null;
	try {
		return execFileSync(spacesTool, args, { encoding: 'utf8', timeout: 30_000 })
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => JSON.parse(l) as Record<string, unknown>);
	} catch {
		return null;
	}
}
const screensNow = () => spacesRun(['screens']) as unknown as ScreenInfo[] | null;
const spacesList = () => spacesRun(['list']) as unknown as DisplaySpaces[] | null;
function spacesOf(windowNumber: number): number[] | null {
	const r = spacesRun(['of', String(windowNumber)]);
	return r ? ((r[0]?.spaces as number[] | undefined) ?? null) : null;
}
/** Switches the display one Space left / right with Mission Control's own key (the only input this gate sends to the whole system). */
function spacesSwitch(display: string, dir: 'left' | 'right'): { before: number; after: number; moved: boolean } | null {
	const r = spacesRun(['switch', display, dir]);
	return (r?.[0] as { before: number; after: number; moved: boolean } | undefined) ?? null;
}
const near = (a: number, b: number, d = 2) => Math.abs(a - b) <= d;
const sameFrame = (a: Frame | null, b: Frame | null) => a !== null && b !== null && near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);
/** The screen whose visible area holds the whole frame (1 pt of slack); null when none does. */
function onOneScreen(f: Frame, screens: ScreenInfo[]): ScreenInfo | null {
	return screens.find((s) => f.x >= s.visible.x - 1 && f.y >= s.visible.y - 1 && f.x + f.w <= s.visible.x + s.visible.w + 1 && f.y + f.h <= s.visible.y + s.visible.h + 1) ?? null;
}
/** The screen the frame's centre is on. */
function screenOf(f: Frame, screens: ScreenInfo[]): ScreenInfo | null {
	const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
	return screens.find((s) => cx >= s.frame.x && cy >= s.frame.y && cx < s.frame.x + s.frame.w && cy < s.frame.y + s.frame.h) ?? null;
}
/** The window number (CG) of the app's window with this frame (the one on screen when several have it); null when none or still several. */
function cgNumberOf(f: Frame | null): number | null {
	if (f === null || pid === null) return null;
	const hits = (ax(['cgwins', String(pid)]) ?? []).filter((r) => near(Number(r.x), f.x) && near(Number(r.y), f.y) && near(Number(r.w), f.w) && near(Number(r.h), f.h));
	if (hits.length === 1) return Number(hits[0]!.number);
	// A window closed by webdriver can stay in CG's list off screen with the same frame: the one on screen, when one is.
	const shown = hits.filter((r) => r.onscreen === true);
	return shown.length === 1 ? Number(shown[0]!.number) : null;
}
/** Whether the app's window with this CG number is on screen (shown on a display's current Space); null when not found. */
function onscreenNumber(n: number | null): boolean | null {
	if (n === null || pid === null) return null;
	const row = (ax(['cgwins', String(pid)]) ?? []).find((r) => Number(r.number) === n);
	return row ? row.onscreen === true : null;
}

/** INIT_CWD and the cwd of the app (what `init_window` takes for a window without a root), read from outside. */
function launchFacts(pid: number | null): { initCwd: string | null; cwd: string | null } {
	let initCwd: string | null = null;
	let cwd: string | null = null;
	if (pid === null) return { initCwd, cwd };
	try {
		const out = execFileSync('ps', ['-p', String(pid), '-wwE', '-o', 'command='], { encoding: 'utf8', timeout: 10_000 });
		initCwd = /(?:^|\s)INIT_CWD=(\S+)/.exec(out)?.[1] ?? null;
	} catch {
		// not readable: the cwd alone decides
	}
	try {
		const out = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', timeout: 10_000 });
		cwd = /^n(.+)$/m.exec(out)?.[1] ?? null;
	} catch {
		// not readable
	}
	return { initCwd, cwd };
}

// --- the windows -----------------------------------------------------------------------------------

/** The window the webdriver session looks at (a switch of the session, not of the screen). */
let current = MAIN;
/** The document window the gate's own questions to Rust are asked from (`main`, but not while it is minimised). */
let host = MAIN;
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
	const r = await inWindow(host, () => invokeFromPage<WindowSnap[]>('__test_list_windows'));
	return r.value ?? [];
}

interface WinState {
	focused: boolean | null;
	minimized: boolean | null;
	visible: boolean | null;
	onTop: boolean | null;
	title: string | null;
	/** The outer frame in points (physical px / scale factor), as AX gives a window's. */
	frame: { x: number; y: number; w: number; h: number } | null;
}
interface RawState {
	focused: unknown;
	minimized: unknown;
	visible: unknown;
	onTop: unknown;
	title: unknown;
	pos: unknown;
	size: unknown;
	scale: unknown;
}
/** What the app itself says of its windows (`plugin:window|…`, read-only, asked from a document window). */
async function winStates(labels: string[]): Promise<Record<string, WinState>> {
	const raw = await inWindow(host, () =>
		browser.executeAsync<Record<string, RawState>, [string[]]>((ls, done) => {
			const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
			const ask = (cmd: string, label: string) =>
				internals.invoke(`plugin:window|${cmd}`, { label }).then(
					(v) => v,
					() => null,
				);
			Promise.all(
				ls.map((label) =>
					Promise.all([ask('is_focused', label), ask('is_minimized', label), ask('is_visible', label), ask('is_always_on_top', label), ask('title', label), ask('outer_position', label), ask('outer_size', label), ask('scale_factor', label)]).then(
						([focused, minimized, visible, onTop, title, pos, size, scale]) => [label, { focused, minimized, visible, onTop, title, pos, size, scale }] as const,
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
			visible: bool(r.visible),
			onTop: bool(r.onTop),
			title: typeof r.title === 'string' ? r.title : null,
			frame: scale !== null && nums.every((n) => typeof n === 'number') ? { x: (nums[0] as number) / scale, y: (nums[1] as number) / scale, w: (nums[2] as number) / scale, h: (nums[3] as number) / scale } : null,
		};
	}
	return out;
}

// --- which window is in front (among the app's own) ------------------------------------------------------

interface Front {
	ax: AxWin[];
	/** AX answered with at least one window of the app. */
	axReadable: boolean;
	/** The frontmost application's pid (NSWorkspace, no permission needed): the app's windows can be main / key only when it is the app. */
	frontmostPid: number | null;
	states: Record<string, WinState>;
}
async function readFront(labels?: string[]): Promise<Front> {
	const ls = labels ?? [...(await docWindows()), ...(agentsShown ? [AGENTS] : [])];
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
	/** `label` is the app's front window: AX's main window of the app, or (AX not readable) the app's key window. */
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
		ax_windows_in_ax_order: f.ax.map((w) => w.title),
		ax_main: f.ax.filter((w) => w.main).map((w) => w.title),
		ax_focused: f.ax.filter((w) => w.focused).map((w) => w.title),
		app_key_windows: Object.entries(f.states)
			.filter(([, s]) => s.focused === true)
			.map(([l]) => l),
		minimized: Object.entries(f.states)
			.filter(([, s]) => s.minimized === true)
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
	const how = v.by === 'ax' ? 'AX main, the pid of the build under test' : 'the app’s key window, plugin:window|is_focused — AX gave no window';
	judge(gate, `${what} is the front window among the app’s own windows (${how})`, v.front, extra);
	if (v.focus === null) environment(gate, `another application holds the front (${frontAppName()}): whether ${what} holds the focus cannot be read`, extra);
	else judge(gate, `${what} holds the focus (AX’s focused window or the app’s key window)`, v.focus, extra);
	return v.front;
}
/**
 * Before a press: the Agents window gets the focus the way a click on it gives it (`agents_show_window` = unminimize →
 * show → set_focus of the gate's OWN window). After it AX's main window of the app is `Agents`, so a document window
 * coming forward is a change. When that cannot be had the press still goes on; the front judgements say why.
 */
async function agentsToFront(gate: string): Promise<boolean> {
	const shown = await inWindow(host, () => invokeFromPage<null>('agents_show_window'));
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
/** Setup: a document window of the gate's own app is put in front by AX (`axtool raise`), else it is not done. */
async function bringDocFront(gate: string, label: string): Promise<boolean> {
	const f = await readFront();
	const me = f.axReadable && pid !== null ? axWinOf(f, label) : null;
	const raised = me !== null && pid !== null ? ax(['raise', String(pid), String(me.index)]) : null;
	const r = raised !== null ? await waitFront(label, 6_000) : { value: f, ok: verdictFor(f, label).front };
	fact(gate, `setup: the window ${label} put in front by AX (axtool raise, the pid of the build under test)`, { done: r.ok, raised, ...frontBrief(r.value, label) });
	return r.ok;
}

// --- a document window's page ------------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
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
				selected: el.getAttribute('aria-selected') === 'true',
				group: g?.dataset.groupId ?? '',
				focused: g?.dataset.focused === 'true',
			};
		}),
	);
}
const frontTab = (list: TabInfo[]) => list.find((t) => t.focused && t.selected) ?? null;
const isSessionTab = (t: TabInfo) => t.title.startsWith('tmux:') || t.title.startsWith('claude:');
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
/** Setup, in the window `label` (the current one): a tab other than `keep` (default: the one in front) is in front. */
async function otherTabToFront(label: string, keep?: string): Promise<boolean> {
	const list = await tabs();
	const front = frontTab(list);
	const avoid = keep ?? front?.id ?? '';
	if (front && front.id !== avoid) return true;
	const other = list.find((t) => t.id !== avoid && (!front || t.group === front.group));
	if (other) return activateTab(other.id);
	await emitTo(label, MENU_NEW_TAB_EVENT);
	return (
		await waitFor(
			tabs,
			(l) => {
				const f = frontTab(l);
				return !!f && f.id !== avoid;
			},
			5_000,
		)
	).ok;
}
interface PanelFacts {
	present: boolean;
	side: string | null;
	rows: string[];
	clickNotice: string | null;
}
async function panelFacts(): Promise<PanelFacts> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const section = document.querySelector('[data-testid="panel-agents"]');
		const panel = section?.querySelector('.agents-panel') ?? null;
		const line = panel?.querySelector('[data-testid="agents-click-notice"]') ?? null;
		return {
			present: panel !== null,
			side: section?.closest<HTMLElement>('aside.sidebar')?.dataset.side ?? null,
			rows: panel ? Array.from(panel.querySelectorAll<HTMLElement>('[data-testid^="agents-row-"]')).map((b) => (b.getAttribute('data-testid') ?? '').replace(/^agents-row-/, '')) : [],
			clickNotice: line ? collapse(line.textContent) : null,
		};
	});
}
interface NoticeWatch {
	seen: boolean;
	text: string | null;
	after_ms: number | null;
	panel_present: boolean;
	sessionTabs: string[];
}
/** Watch the current window for `ms`: the Agents panel's one line (it stays 4 s), and any session tab. */
async function watchNotice(ms: number, stopWhenSeen = true): Promise<NoticeWatch> {
	const start = Date.now();
	const out: NoticeWatch = { seen: false, text: null, after_ms: null, panel_present: false, sessionTabs: [] };
	while (Date.now() - start < ms) {
		const p = await safe(panelFacts, null);
		if (p) {
			out.panel_present = out.panel_present || p.present;
			if (p.clickNotice !== null && !out.seen) {
				out.seen = true;
				out.text = p.clickNotice;
				out.after_ms = Date.now() - start;
				if (stopWhenSeen) break;
			}
		}
		if (!stopWhenSeen) {
			for (const t of await safe(tabs, [] as TabInfo[])) if (isSessionTab(t) && !out.sessionTabs.includes(t.title)) out.sessionTabs.push(t.title);
		}
		await pause(150);
	}
	return out;
}
const dashboardOpen = () => browser.execute(() => document.querySelector('.root-picker.dashboard') !== null);
/** The note of the current window when it could not open its root (the history picker's `p.error[role=alert]`); null when it shows none. */
const failNote = () =>
	browser.execute(() => {
		const p = document.querySelector('.root-picker.dashboard p.error[role="alert"]');
		return p ? (p.textContent ?? '').replace(/\s+/g, ' ').trim() : null;
	});
/** The root the current window shows NOW: its status bar's root, whose title is the page's own root (null when it shows none). */
const rootShownNow = () => browser.execute(() => document.querySelector('.status-bar .status-root')?.getAttribute('title') || null);
/** The page of the current window drew its Main Area (or the history picker). */
async function pageReady(timeout: number): Promise<boolean> {
	return (await waitFor(() => safe(() => browser.execute(() => document.querySelector('.group[data-group-id]') !== null || document.querySelector('.root-picker') !== null), false), (v) => v, timeout, 200)).ok;
}
/** The recorder of this window's IPC (a page loaded again has none). */
async function prepareDoc(): Promise<void> {
	await installGateRecorder();
	await setIpcCapture(DOC_CAPTURE);
}
const capturedSince = async (mark: number, cmd: string) => (await readCapturedIpc()).slice(mark).filter((c) => c.cmd === cmd);
/** Load the current window's page again and wait for the new page. */
async function reloadPage(): Promise<boolean> {
	await browser.execute(() => {
		(window as unknown as { __g103_old?: boolean }).__g103_old = true;
		setTimeout(() => location.reload(), 0);
	});
	return (await waitFor(() => safe(() => browser.execute(() => (window as unknown as { __g103_old?: boolean }).__g103_old !== true && document.readyState !== 'loading'), false), (v) => v, 30_000, 150)).ok;
}
/** View ▸ Panels ▸ Agents in the window `label` (the current one) until the panel is shown / hidden. */
async function setAgentsPanel(label: string, shown: boolean): Promise<boolean> {
	for (let i = 0; i < 2; i++) {
		if ((await panelFacts()).present === shown) return true;
		await emitTo(label, MENU_TOGGLE_PANEL_EVENT, 'agents');
		await waitFor(panelFacts, (q) => q.present === shown, 5_000);
	}
	return (await panelFacts()).present === shown;
}
/** Close a window the gate opened (webdriver's close = the window is destroyed). Never `main`. */
async function closeDoc(label: string): Promise<boolean> {
	if (!isDoc(label) || label === MAIN) throw new Error(`the gate does not close the window ${label}`);
	await switchTo(label);
	await browser.closeWindow();
	current = MAIN;
	await browser.switchToWindow(MAIN);
	if (host === label) host = MAIN;
	return (await waitFor(docWindows, (l) => !l.includes(label), 10_000)).ok;
}

// --- the Agents window ---------------------------------------------------------------------------------

interface ARow {
	key: string;
	name: string;
	machine: string;
	remote: boolean;
	/** The name of the root's card; null outside a card. */
	rootName: string | null;
	/** The card's path (its heading's title); null for the Other card. */
	rootPath: string | null;
	place: string;
	status: string;
	/** The title of the row's first button; null when it has none. */
	hint: string | null;
	hasButton: boolean;
	/** A row of the Vellis group (its button is `agent-open-<key>`). */
	vellis: boolean;
	selected: boolean;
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
				machine: machine?.dataset.machine ?? '',
				remote: machine?.dataset.remote === 'true',
				rootName: root ? collapse(root.querySelector('.agents-root-name')?.textContent) : null,
				rootPath: heading?.getAttribute('title') ?? null,
				place: collapse(li.querySelector('.agent-place')?.textContent),
				status: collapse(li.querySelector('.agent-status')?.textContent),
				hint: first ? first.getAttribute('title') : null,
				hasButton: first !== null,
				vellis: (first?.getAttribute('data-testid') ?? '').startsWith('agent-open-'),
				selected: li.classList.contains('selected'),
			};
		});
	});
}
const agentsRows = () => inWindow(AGENTS, agentsRowsHere);
const briefRow = (r: ARow | undefined) => (r ? { key: r.key, name: r.name, machine: r.machine, root: r.rootName, place: r.place, hint: r.hint } : null);
/** Wait until the row named `name` has the hover text `want` (null = no title at all). */
async function waitHint(name: string, want: string | null, timeout: number): Promise<{ ok: boolean; row: ARow | undefined }> {
	const r = await waitFor(
		agentsRows,
		(l) => {
			const row = l.find((x) => x.name === name);
			return !!row && row.hasButton && row.hint === want;
		},
		timeout,
		500,
	);
	return { ok: r.ok, row: r.value.find((x) => x.name === name) };
}

async function openAgentsWindow(gate: string): Promise<boolean> {
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window (the command Window ▸ Agents runs)', { ok: shown.ok, error: shown.error });
	let handles: string[] = [];
	const found = await browser
		.waitUntil(
			async () => {
				handles = await browser.getWindowHandles();
				return handles.includes(AGENTS);
			},
			{ timeout: 15_000, interval: 300 },
		)
		.then(() => true)
		.catch(() => false);
	if (!judge(gate, 'the window labelled "agents" exists after agents_show_window', found, { handles })) return false;
	agentsShown = true;
	await switchTo(AGENTS);
	const view = await browser
		.waitUntil(async () => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), { timeout: 20_000, interval: 300 })
		.then(() => true)
		.catch(() => false);
	return judge(gate, 'the Agents window shows its view (data-testid=agents-window-view)', view);
}

interface IpcMark {
	names: number;
	captured: number;
}
interface Pressed {
	how: string;
	mark: IpcMark;
	/** The `agents_open_root` round trip of this press (null when none was awaited or none came). */
	answer: CapturedIpc | null;
}
const actionOf = (c: CapturedIpc | null | undefined) => (c?.body as { action?: unknown } | null | undefined)?.action ?? null;
/**
 * Press a row of the Agents window (webdriver's click on the row's first button; the page's click when that
 * throws). The session is left on the Agents window. `openRoot: false` = no `agents_open_root` is awaited.
 */
async function press(gate: string, row: ARow, opts: { openRoot?: boolean } = {}): Promise<Pressed> {
	await agentsToFront(gate);
	await switchTo(AGENTS);
	const mark: IpcMark = { names: (await readGateRecord()).ipc.length, captured: (await readCapturedIpc()).length };
	const sel = `[data-testid="agent-row-${row.key}"] > button`;
	let how: string;
	try {
		await browser.$(sel).click();
		how = 'webdriver click';
	} catch (e) {
		const done = await browser.execute((s) => {
			const el = document.querySelector<HTMLElement>(s);
			el?.click();
			return el !== null;
		}, sel);
		how = done ? `page click (webdriver click threw: ${String(e)})` : 'no such row';
	}
	let answer: CapturedIpc | null = null;
	if (opts.openRoot !== false) {
		const a = await waitFor(
			() => capturedSince(mark.captured, 'agents_open_root'),
			(l) => l.length > 0 && l[0]!.body !== null,
			20_000,
			200,
		);
		answer = a.value[0] ?? null;
	}
	return { how, mark, answer };
}
interface AgentsIpc {
	/** Every command of the app the Agents page sent since the mark (the `plugin:` plumbing left out), in order. */
	commands: string[];
	captured: CapturedIpc[];
}
async function ipcSince(mark: IpcMark): Promise<AgentsIpc> {
	return inWindow(AGENTS, async () => ({
		commands: (await readGateRecord()).ipc.slice(mark.names).filter((c) => !c.startsWith('plugin:')),
		captured: (await readCapturedIpc()).slice(mark.captured),
	}));
}
const emptyArgs = (a: unknown) => a === null || a === undefined || (typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 0);
/**
 * G13 at one press: what the Agents page sent. `root` = a row with a root outside the Vellis group, `noroot` = a row
 * without a root, `vellis` = a row of the Vellis group. `agents_snapshot` (要件94: the page takes the list again when
 * its window gets the focus; no argument) is not one of the three and is recorded as a fact when it is seen.
 */
function judgeIpc(row: ARow, ipc: AgentsIpc, kind: 'root' | 'noroot' | 'vellis', sessionId?: number): void {
	const of = (cmd: string) => ipc.captured.filter((c) => c.cmd === cmd);
	const keyOnly = (c: CapturedIpc | undefined) => !!c && canon(c.args) === canon({ key: row.key });
	const markRead = of('agents_mark_read');
	const openRoot = of('agents_open_root');
	const rootWindows = of('agents_root_windows');
	const snapshots = of('agents_snapshot');
	const base = { key: row.key, commands: ipc.commands, mark_read: markRead.map((c) => c.args), open_root: openRoot.map((c) => c.args), root_windows: rootWindows.map((c) => c.args) };
	if (snapshots.length > 0) fact('G13', `${row.name}: the page also took the list again (agents_snapshot of 要件94, when its window got the focus)`, { count: snapshots.length, args: snapshots.map((c) => c.args) });
	const snapshotsBare = snapshots.every((c) => emptyArgs(c.args));
	if (kind === 'root') {
		const other = ipc.commands.filter((c) => !['agents_mark_read', 'agents_open_root', 'agents_root_windows', 'agents_snapshot'].includes(c));
		judge('G13', `${row.name}: the press sent agents_mark_read and agents_open_root once each, with the row’s key and nothing else`, markRead.length === 1 && keyOnly(markRead[0]) && openRoot.length === 1 && keyOnly(openRoot[0]), base);
		judge('G13', `${row.name}: besides those two the Agents page sent only agents_root_windows, without an argument (no path, root or host leaves the page)`, other.length === 0 && rootWindows.length >= 1 && rootWindows.every((c) => emptyArgs(c.args)) && snapshotsBare, { ...base, other });
	} else if (kind === 'noroot') {
		const other = ipc.commands.filter((c) => !['agents_mark_read', 'agents_root_windows', 'agents_snapshot'].includes(c));
		judge('G8', `${row.name}: the press sent agents_mark_read once with the row’s key (it is read) and no agents_open_root`, markRead.length === 1 && keyOnly(markRead[0]) && openRoot.length === 0, base);
		judge('G13', `${row.name}: nothing else left the Agents page (agents_root_windows without an argument at most)`, other.length === 0 && rootWindows.every((c) => emptyArgs(c.args)) && snapshotsBare, { ...base, other });
	} else {
		const focus = of('agents_focus_session');
		judge('G10', `${row.name}: the press sent agents_focus_session with the terminal’s session id (the way of 要件94) and no agents_open_root`, focus.length >= 1 && focus.every((c) => canon(c.args) === canon({ sessionId })) && openRoot.length === 0, { ...base, focus_session: focus.map((c) => c.args) });
	}
}

// --- asking a command from a page (G13) ------------------------------------------------------------------

/** The words of the two refusals (Rust: `agents_caller` of commands/agent_root.rs; `gated` of commands/gate.rs = COMMAND_NOT_ALLOWED_PREFIX and the command's name). */
const NOT_THE_AGENTS_WINDOW = 'is not the Agents window';
const notAllowedHere = (cmd: string) => `Command not available in this window: ${cmd}`;

/**
 * What asking one of the app's commands from the page of a window came to — one of three:
 *   `ok`        the command answered `value`
 *   `rejected`  the call was rejected (by the command, or by the gate in front of the commands): the rejection's text,
 *               as the page's own `catch` read it
 *   `thrown`    the ask did not come back as a reply of the page: what webdriver threw (its name and message) — a
 *               script timeout, a window that is gone, the driver's own error
 */
interface Asked<T> {
	ok: boolean;
	value: T | null;
	rejected: string | null;
	thrown: string | null;
}
/**
 * Ask `cmd` from the page of the window `label`, once, and never throw: what comes back is data, so a check that
 * fails does not keep the ones after it from being judged.
 *
 * Not through `invokeFromPage`. Its reply to a rejection is `{ ok: false, value: null, error: <text> }`, and
 * webdriverio's client (webdriver 9: `isSuccessfulResponse`) takes ANY reply whose value is an object with a
 * non-empty `error` (or `stackTrace` / `stacktrace`) for a failure of the WebDriver command itself: it sends the
 * script again three times — the command runs four times — and then throws `WebDriverError: <text> when running
 * "execute/async" with method "POST"`, the name of the error being the text. That ended G13 at its first refusal in
 * run 1 of this gate (2026-12-11, both variants; the product had refused as it should), and req74's gate met the same.
 * Here the rejection's text travels under `rejected`, which the client does not read: the command is asked exactly
 * once whether it answers or rejects. Should a rejection arrive as webdriver's error all the same, its text is kept
 * under `thrown` and `refusedWith` reads it there too (a refused call does nothing before it is refused — the
 * caller is checked first, the gate stands in front of the command's body — so the driver's repeats add nothing).
 */
async function askFrom<T>(label: string, cmd: string, args: Record<string, unknown> = {}): Promise<Asked<T>> {
	try {
		return await inWindow(label, () =>
			browser.executeAsync<Asked<T>, [string, Record<string, unknown>]>(
				(c, a, done) => {
					const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
					internals.invoke(c, a).then(
						(v) => done({ ok: true, value: v as T, rejected: null, thrown: null }),
						(e) => done({ ok: false, value: null, rejected: String(e), thrown: null }),
					);
				},
				cmd,
				args,
			),
		);
	} catch (e) {
		const err = e as { name?: unknown; message?: unknown } | null;
		const text = [err?.name, err?.message].filter((s): s is string => typeof s === 'string' && s !== '').join(': ');
		return { ok: false, value: null, rejected: null, thrown: text || String(e) };
	}
}
/** Several asks of one command sent together; `thrown` = the script itself did not come back (then there are no answers). */
interface AskedTogether<T> {
	answers: Asked<T>[];
	thrown: string | null;
}
/**
 * Ask `cmd` from the page of the window `label` once for each of `argsList`, all sent in the same turn of the page
 * (one script, `Promise.all`) — the way several presses reach Rust at once. Never throws. The reply is an object whose
 * only top-level keys are `answers` and `thrown`: webdriverio's client reads a top-level `error` / `stackTrace` as a
 * failure of the WebDriver command and would send the whole script again (see `askFrom`), so a rejection travels
 * inside its own answer, under `rejected`.
 */
async function askTogether<T>(label: string, cmd: string, argsList: Record<string, unknown>[]): Promise<AskedTogether<T>> {
	try {
		return await inWindow(label, () =>
			browser.executeAsync<AskedTogether<T>, [string, Record<string, unknown>[]]>(
				(c, list, done) => {
					const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
					Promise.all(
						list.map((a) =>
							internals.invoke(c, a).then(
								(v): Asked<T> => ({ ok: true, value: v as T, rejected: null, thrown: null }),
								(e): Asked<T> => ({ ok: false, value: null, rejected: String(e), thrown: null }),
							),
						),
					).then((answers) => done({ answers, thrown: null }));
				},
				cmd,
				argsList,
			),
		);
	} catch (e) {
		const err = e as { name?: unknown; message?: unknown } | null;
		const text = [err?.name, err?.message].filter((s): s is string => typeof s === 'string' && s !== '').join(': ');
		return { answers: [], thrown: text || String(e) };
	}
}
/**
 * The ask was refused with `words`: it gave no answer, and the rejection's text — as the page read it, or inside
 * webdriver's error when the rejection came that way — has them. Anything without these words (a timeout, a window
 * that is gone, another error, a rejection for another reason) is a failure of the check, not a refusal.
 */
const refusedWith = (a: Asked<unknown>, words: string): boolean => !a.ok && (a.rejected ?? a.thrown ?? '').includes(words);
/** How the refusal reached the gate, for the record. */
const cameAs = (a: Asked<unknown>): string => (a.ok ? 'an answer (not refused)' : a.rejected !== null ? 'the page’s rejection' : 'webdriver’s error');

// --- the run -------------------------------------------------------------------------------------

describe('要件103 gate: a row of the Agents window opens the Vellis window of its root', function () {
	this.timeout(900_000);
	let exm: ExpectMain | null = null;
	let exs: ExpectSsh | null = null;
	/** The screen is not locked: the gates can run. */
	let usable = false;
	/** S0 passed: the Agents window lists the fixtures' rows. */
	let ready = false;
	const byName: Record<string, ARow> = {};
	/** The windows the presses opened, by the root's letter. */
	const win: Record<string, string> = {};
	let pinned = false;

	const R = (name: string): ARow => {
		const row = byName[name];
		if (!row) throw new Error(`no row named ${name} (S0)`);
		return row;
	};
	/** A gate that cannot run because S0 failed: one failed judgement, so the count shows it. */
	const notReady = (gate: string): boolean => {
		if (ready) return false;
		judge(gate, 'not run: the Agents window never listed the fixtures’ rows (S0)', false);
		return true;
	};
	const attaches = (file: string, id: string) => calls(file).filter((c) => c === `attach ${id}`).length;
	/** Setup: the document window `label` is the app's front one — by AX, else by a press on a row of its root. */
	const docToFront = async (gate: string, label: string): Promise<boolean> => {
		if (await bringDocFront(gate, label)) return true;
		const name = label === MAIN ? (SSH ? 'r103-root' : 'p103-a-other') : label === win.b ? 'p103-b-tmux' : label === win.c ? 'p103-c-bg' : label === win.d ? 'p103-d-other' : label === win.r ? 'r-main' : null;
		const row = name ? byName[name] : undefined;
		if (!row) return false;
		await press(gate, row);
		const r = await waitFront(label, 8_000);
		fact(gate, `setup: the window ${label} put in front by a press on the row ${row.name} (AX did not raise it)`, { done: r.ok, ...frontBrief(r.value, label) });
		return r.ok;
	};
	/** After a pause: the number of document windows is `before` plus `delta`. */
	const judgeCount = async (gate: string, item: string, before: string[], delta: number): Promise<boolean> => {
		await pause(2_000);
		const after = await docWindows();
		return judge(gate, item, after.length === before.length + delta && before.every((h) => after.includes(h)), { before, after });
	};
	/** Each row's hover text, one judgement a row. */
	const judgeHints = async (gate: string, when: string, wants: Record<string, string | null>, timeout: number): Promise<void> => {
		const r = await waitFor(agentsRows, (l) => Object.entries(wants).every(([name, want]) => l.some((x) => x.name === name && x.hasButton && x.hint === want)), timeout, 500);
		for (const [name, want] of Object.entries(wants)) {
			const row = r.value.find((x) => x.name === name);
			judge(gate, `${when}: ${name} ${want === null ? 'has no hover text (no title on its button)' : `says "${want}"`}`, !!row && row.hasButton && row.hint === want, { row: briefRow(row) });
		}
	};

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		current = await browser.getWindowHandle();
		host = MAIN;
		if (SSH) exs = readExpect<ExpectSsh>();
		else exm = readExpect<ExpectMain>();
		pid = appPid();
		await prepareDoc();
		// A locked screen empties the windows' AX: wait for it, then stop (never green).
		const lock = await waitFor(screenLocked, (l) => !l, 120_000, 5_000);
		usable = !lock.value && current === MAIN;
		if (lock.value) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked) for 2 minutes: the windows’ AX is empty and no window can come to the front; nothing was run');
		else if (current !== MAIN) environment('setup', `the session’s first window is ${current}, not main; nothing was run`);
		const ax0 = pid !== null ? axWins(pid) : null;
		fact('setup', 'the app is up with the fixtures', {
			home: FX_HOME,
			base: BASE,
			expect: exm ?? exs,
			pid,
			first_window: current,
			ax_windows: ax0,
			front_is_read_by: ax0 !== null && ax0.length > 0 ? 'AX (axtool axwins, the pid of the build under test)' : 'the app’s key window (plugin:window|is_focused): AX gave no window (no axtool, no Accessibility permission, or the pid not found)',
			tmux: exm ? tmuxOr(exm, ['list-panes', '-a', '-F', '#{session_name} #{window_id} #{pane_id} #{pane_pid} #{window_active}#{pane_active}']) : null,
		});
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
		host = MAIN;
		await switchTo(MAIN).catch(() => {});
	});
	after(async function () {
		if (!DEVICE) return;
		// Leave the Agents window as it was found: not always on top.
		if (pinned) {
			await safe(async () => {
				await switchTo(AGENTS);
				await browser.$('[data-testid="agents-pin"]').click();
				return true;
			}, false);
		}
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments });
	});

	it('S0: the Agents window lists the fixtures’ rows, each in the card of its root', async function () {
		if (!usable) return this.skip();
		if (!(await openAgentsWindow('S0'))) return;
		await installGateRecorder();
		await setIpcCapture(AGENTS_CAPTURE);
		const names = SSH ? SSH_NAMES : MAIN_NAMES;
		const limit = SSH ? 120_000 : 60_000;
		const r = await waitFor(agentsRowsHere, (l) => names.every((n) => l.some((x) => x.name === n)), limit, 500);
		must('S0', `within ${limit / 1000} s the Agents window lists the rows ${names.join(', ')}`, r.ok, { rows: r.value.map(briefRow) });
		for (const n of names) byName[n] = r.value.find((x) => x.name === n)!;
		const cards: Record<string, string> = SSH
			? { 'r-main': 'product-vellis', 'r-wt': 'product-vellis', 'r-x': 'x', 'r103-root': path.basename(exs!.ssh_root) }
			: { 'p103-a-tmux': 'notes', 'p103-a-bg': 'notes', 'p103-a-other': 'notes', 'p103-b-tmux': 'beta', 'p103-c-bg': 'gamma', 'p103-d-other': 'delta', 'p103-e-other': 'epsilon', 'p103-p-bg': 'launch' };
		const cardsOk = Object.entries(cards).every(([n, c]) => byName[n]!.rootName === c && byName[n]!.rootPath !== null);
		const noRoot = byName[SSH ? 'r-nocwd' : 'p103-nocwd']!;
		const places: Record<string, string> = SSH ? {} : { 'p103-a-tmux': 'tmux', 'p103-b-tmux': 'tmux', 'p103-a-bg': 'Background', 'p103-c-bg': 'Background', 'p103-p-bg': 'Background', 'p103-a-other': 'Other', 'p103-d-other': 'Other', 'p103-e-other': 'Other' };
		const placesOk = Object.entries(places).every(([n, p]) => byName[n]!.place.includes(p));
		const machineOk = names.every((n) => (SSH ? byName[n]!.remote && byName[n]!.machine === SSH_ALIAS : !byName[n]!.remote));
		ready = judge('S0', 'each row sits in the card of its root (the repository, not the cwd under it), the row without a cwd in a card without a path, on the machine the gate assumes, at the place the gate assumes', cardsOk && noRoot.rootPath === null && placesOk && machineOk, {
			rows: names.map((n) => briefRow(byName[n])),
		});
		fact('S0', 'screenshot of the Agents window', { file: await shot(`req103-${VARIANT}-s0-agents`) });
	});

	if (!SSH) {
		it('G9 (before any press): a row says Show <root> when the root has a window, Open <root> in Vellis when it has none', async function () {
			if (!usable) return this.skip();
			if (notReady('G9')) return;
			await judgeHints(
				'G9',
				'before any press (only ~/w/notes has a window)',
				{
					'p103-a-tmux': showHint('notes'),
					'p103-a-bg': showHint('notes'),
					'p103-a-other': showHint('notes'),
					'p103-b-tmux': openHint('beta'),
					'p103-c-bg': openHint('gamma'),
					'p103-d-other': openHint('delta'),
					'p103-e-other': openHint('epsilon'),
					'p103-p-bg': openHint('launch'),
					'p103-nocwd': null,
				},
				15_000,
			);
		});

		it('G1・G3 (the root’s window is open, tmux): the press brings it forward and shows the tmux tab on the agent’s pane', async function () {
			if (!usable) return this.skip();
			if (notReady('G1')) return;
			const e = exm!;
			const row = R('p103-a-tmux');
			const session = e.tmux.a_session;
			const title = `tmux: ${session}`;
			const before = await docWindows();
			const activeBefore = activeOf(e, e.tmux.a_pane);
			const docMark = await inWindow(MAIN, async () => (await readCapturedIpc()).length);
			const p = await press('G1', row);
			judge('G1', 'agents_open_root answered focused (the root already has a window)', actionOf(p.answer) === 'focused', { how: p.how, answer: p.answer });
			judgeFront('G1', 'the window of ~/w/notes (main)', await waitFront(MAIN, 8_000), MAIN);
			await switchTo(MAIN);
			const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 20_000);
			judge('G3', `the event’s way: a "${title}" tab is in front in that window`, tab.ok, { tabs: tab.value });
			const asked = (await capturedSince(docMark, 'agent_panel_open'))[0];
			judge('G3', 'that window asked agent_panel_open with the row’s key only and got the tmux session (what a row of its Agents panel goes through)', canon(asked?.args) === canon({ key: row.key }) && canon(asked?.body) === canon({ action: 'tmux', session }), { asked });
			const client = await waitFor(() => clientsOf(e), (c) => c.includes(session), 20_000, 500);
			judge('G3', `the app’s tmux client is attached to ${session} on the throwaway server`, client.ok, { clients: client.value });
			const act = await waitFor(() => activeOf(e, e.tmux.a_pane), (a) => a === '1 1', 5_000);
			judge('G3', 'the agent’s window and pane are the active ones (#{window_active} #{pane_active} = 1 1; 0 0 before the press)', act.ok && activeBefore === '0 0', { before: activeBefore, after: act.value });
			await judgeCount('G1', 'no document window was added', before, 0);
			judgeIpc(row, await ipcSince(p.mark), 'root');
			fact('G3', 'screenshot with the tmux tab', { file: await inWindow(MAIN, () => shot('req103-g3-a-tmux')) });

			// Pressed again with another tab in front: that tab comes forward, none is added.
			await switchTo(MAIN);
			const other = await otherTabToFront(MAIN);
			fact('G3', 'setup: another tab in front in main before the second press', { done: other, tabs: await tabs() });
			const p2 = await press('G3', row);
			await switchTo(MAIN);
			const again = await waitFor(tabs, (l) => frontTab(l)?.title === title, 10_000);
			judge('G3', `pressed again: the "${title}" tab is in front again and there is one of it`, again.ok && again.value.filter((t) => t.title === title).length === 1, { tabs: again.value });
			await pause(1_500);
			judge('G3', `...and no second tmux client was attached to ${session}`, clientsOf(e).filter((c) => c === session).length === 1, { clients: clientsOf(e) });
			await judgeCount('G1', 'pressed again: no document window was added', before, 0);
			judgeIpc(row, await ipcSince(p2.mark), 'root');
		});

		it('G1・G3 (the root’s window is open, Background): a claude-attach tab, attached once', async function () {
			if (!usable) return this.skip();
			if (notReady('G3')) return;
			const e = exm!;
			const row = R('p103-a-bg');
			const title = 'claude: p103-a-bg';
			const before = await docWindows();
			const docMark = await inWindow(MAIN, async () => (await readCapturedIpc()).length);
			const p = await press('G3', row);
			judge('G1', 'Background row: agents_open_root answered focused', actionOf(p.answer) === 'focused', { how: p.how, answer: p.answer });
			judgeFront('G1', 'Background row: the window of ~/w/notes (main)', await waitFront(MAIN, 8_000), MAIN);
			await switchTo(MAIN);
			const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 20_000);
			const attachTab = frontTab(tab.value);
			judge('G3', `the event’s way: a "${title}" tab is in front in that window`, tab.ok, { tabs: tab.value });
			const asked = (await capturedSince(docMark, 'agent_panel_open'))[0];
			judge('G3', 'that window asked agent_panel_open with the row’s key only and got the attach of p103-a-bg', canon(asked?.args) === canon({ key: row.key }) && canon(asked?.body) === canon({ action: 'attach', id: 'p103-a-bg', name: 'p103-a-bg' }), { asked });
			const opened = await waitFor(() => capturedSince(docMark, 'claude_attach_open'), (l) => l.some((c) => c.ok), 20_000);
			judge('G3', 'claude_attach_open started the attach (ok) for the session id of the row (with the terminal’s size, as a press in the Agents panel sends it)', opened.ok && opened.value.every((c) => (c.args as { sessionId?: unknown } | null)?.sessionId === 'p103-a-bg'), { calls: opened.value.map((c) => ({ ok: c.ok, args: c.args })) });
			const got = await waitFor(() => attaches(e.calls, 'p103-a-bg'), (n) => n >= 1, 20_000, 500);
			judge('G3', 'the fake claude got `attach p103-a-bg` (once)', got.value === 1, { calls: calls(e.calls) });
			await judgeCount('G1', 'Background row: no document window was added', before, 0);
			judgeIpc(row, await ipcSince(p.mark), 'root');

			// Pressed again with another tab in front.
			await switchTo(MAIN);
			const other = await otherTabToFront(MAIN, attachTab?.id);
			fact('G3', 'setup: another tab in front in main before the second press', { done: other });
			const p2 = await press('G3', row);
			await switchTo(MAIN);
			const again = await waitFor(tabs, (l) => frontTab(l)?.title === title, 10_000);
			judge('G3', `pressed again: the "${title}" tab is in front again and there is one of it`, again.ok && again.value.filter((t) => t.title === title).length === 1, { tabs: again.value });
			await pause(2_000);
			judge('G3', '...and the fake claude got no second `attach p103-a-bg`', attaches(e.calls, 'p103-a-bg') === 1, { calls: calls(e.calls) });
			judgeIpc(row, await ipcSince(p2.mark), 'root');
		});

		it('G1・G3 (the root’s window is open, another place): the window only, and one line in its Agents panel', async function () {
			if (!usable) return this.skip();
			if (notReady('G3')) return;
			const e = exm!;
			const row = R('p103-a-other');
			const before = await docWindows();
			await switchTo(MAIN);
			const tabsBefore = await tabs();
			const docMark = (await readCapturedIpc()).length;
			const clientsBefore = clientsOf(e);
			const attachBefore = calls(e.calls).filter((c) => c.startsWith('attach')).length;
			const p = await press('G3', row);
			judge('G1', 'Other row: agents_open_root answered focused', actionOf(p.answer) === 'focused', { how: p.how, answer: p.answer });
			await switchTo(MAIN);
			const n = await watchNotice(6_000);
			judge('G3', `the event’s way: that window’s Agents panel says "${OTHER_NOTICE}"`, n.seen && n.text === OTHER_NOTICE, { ...n });
			judgeFront('G1', 'Other row: the window of ~/w/notes (main)', await waitFront(MAIN, 8_000), MAIN);
			await switchTo(MAIN);
			const asked = (await capturedSince(docMark, 'agent_panel_open'))[0];
			judge('G3', 'that window asked agent_panel_open with the row’s key only and got the one line', canon(asked?.args) === canon({ key: row.key }) && canon(asked?.body) === canon({ action: 'notice', text: OTHER_NOTICE }), { asked });
			await pause(1_500);
			const tabsAfter = await tabs();
			judge('G3', 'no tab was added and the tab in front is the same', tabsAfter.length === tabsBefore.length && frontTab(tabsAfter)?.id === frontTab(tabsBefore)?.id, { before: tabsBefore, after: tabsAfter });
			judge(
				'G3',
				'no tmux client and no claude attach were started',
				canon(clientsOf(e)) === canon(clientsBefore) && calls(e.calls).filter((c) => c.startsWith('attach')).length === attachBefore && (await capturedSince(docMark, 'tmux_open')).length === 0 && (await capturedSince(docMark, 'claude_attach_open')).length === 0,
				{ clients: clientsOf(e) },
			);
			await judgeCount('G1', 'Other row: no document window was added', before, 0);
			judgeIpc(row, await ipcSince(p.mark), 'root');
		});

		it('G2・G3・G4 (the root has no window, tmux): one new window on the root, in front, with the tmux tab; the hand-off once', async function () {
			if (!usable) return this.skip();
			if (notReady('G2')) return;
			const e = exm!;
			const row = R('p103-b-tmux');
			const session = e.tmux.b_session;
			const title = `tmux: ${session}`;
			const before = await docWindows();
			const activeBefore = activeOf(e, e.tmux.b_pane);
			const p = await press('G2', row);
			judge('G2', 'agents_open_root answered opened (the root had no window)', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
			const label = await waitNewDoc(before);
			must('G2', 'a new document window appeared', label !== null, { before, after: await docWindows() });
			win.b = label!;
			const entry = (await listWindows()).find((w) => w.label === label);
			judge('G2', 'it was opened on the row’s root (file://~/w/beta, the repository — not the cwd beta/src) and with no file', !!entry && trimSlash(entry.root ?? '') === `file://${e.roots.b}` && (entry.initialPath ?? null) === null, { entry, want: `file://${e.roots.b}` });
			judgeFront('G2', 'the new window of ~/w/beta', await waitFront(win.b, 10_000), win.b);
			await switchTo(win.b);
			await pageReady(30_000);
			const tab = await waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === title, 30_000);
			judge('G3', `the hand-off at the window’s start: a "${title}" tab is in front in the new window`, tab.ok, { tabs: tab.value });
			judge('G2', 'no file was opened: the window’s tabs are the session’s tab and at most the empty tab', tab.value.every((t) => t.title === title || t.title === EMPTY_TAB_TITLE), { tabs: tab.value });
			const client = await waitFor(() => clientsOf(e), (c) => c.includes(session), 20_000, 500);
			judge('G3', `the app’s tmux client is attached to ${session} on the throwaway server`, client.ok, { clients: client.value });
			const act = await waitFor(() => activeOf(e, e.tmux.b_pane), (a) => a === '1 1', 5_000);
			judge('G3', 'the agent’s window and pane are the active ones (#{window_active} #{pane_active} = 1 1; 0 0 before the press)', act.ok && activeBefore === '0 0', { before: activeBefore, after: act.value });
			await judgeCount('G2', 'exactly one document window was added', before, 1);
			const hint = await waitHint(row.name, showHint('beta'), 15_000);
			judge('G9', `after the press opened the window: ${row.name} says "${showHint('beta')}"`, hint.ok, { row: briefRow(hint.row) });
			judgeIpc(row, await ipcSince(p.mark), 'root');
			fact('G2', 'screenshot of the new window', { file: await inWindow(win.b, () => shot('req103-g2-beta')) });

			// G4: the key was taken once.
			await switchTo(win.b);
			const pend = await invokeFromPage<string | null>('agent_root_pending');
			judge('G4', 'asked again from the new window, agent_root_pending answers nothing (the row’s key was handed over once)', pend.ok && pend.value === null, { pend });

			// Pressed again (main put in front first): nothing is added, that window comes forward, one tab.
			await docToFront('G2', MAIN);
			const now = await docWindows();
			const p2 = await press('G2', row);
			judge('G2', 'pressed again: agents_open_root answered focused', actionOf(p2.answer) === 'focused', { answer: p2.answer });
			judgeFront('G2', 'pressed again: the window of ~/w/beta', await waitFront(win.b, 8_000), win.b);
			await switchTo(win.b);
			const again = await waitFor(tabs, (l) => frontTab(l)?.title === title, 10_000);
			judge('G3', `pressed again: one "${title}" tab, in front`, again.ok && again.value.filter((t) => t.title === title).length === 1, { tabs: again.value });
			await judgeCount('G2', 'pressed again: no document window was added', now, 0);
			judgeIpc(row, await ipcSince(p2.mark), 'root');

			// G4: the page loaded again makes no second tab.
			await switchTo(win.b);
			const reloaded = await reloadPage();
			await pageReady(30_000);
			await pause(6_000);
			const after = await safe(tabs, [] as TabInfo[]);
			judge('G4', `after the new window’s page was loaded again there is no second "${title}" tab`, reloaded && after.filter((t) => t.title === title).length <= 1, { reloaded, tabs: after });
			fact('G4', 'the tabs and the tmux clients after the page was loaded again (whether the tab came back is the page’s own restore)', { tabs: after, clients: clientsOf(e) });
			await judgeCount('G4', 'loading the page again added no document window', now, 0);
		});

		it('G1 (another window last in front; a minimised window): the root’s own window comes forward and back from the Dock', async function () {
			if (!usable) return this.skip();
			if (notReady('G1')) return;
			const row = R('p103-a-other');
			if (!win.b) {
				environment('G1', 'no second document window to put in front first (G2 did not open the window of ~/w/beta)');
				return;
			}
			// The window of beta is the document window last in front; then the row of notes.
			if (await docToFront('G1', win.b)) {
				const before = await docWindows();
				const p = await press('G1', row);
				const fr = await waitFront(MAIN, 8_000);
				judgeFront('G1', 'with the window of ~/w/beta last in front: the window of ~/w/notes (main)', fr, MAIN);
				judge('G1', '...and the window of ~/w/beta is not the front one any more', !verdictFor(fr.value, win.b).front, frontBrief(fr.value, win.b));
				await judgeCount('G1', '...and no document window was added', before, 0);
				judgeIpc(row, await ipcSince(p.mark), 'root');
			} else {
				environment('G1', 'the window of ~/w/beta could not be put in front before the press (by AX, or by a press on its own row), so "another window in front" was not set up');
			}

			// Minimised: the gate's own questions go through the window of beta while main is in the Dock.
			await switchTo(MAIN);
			await browser.minimizeWindow();
			host = win.b;
			const min = await waitFor(() => winStates([MAIN]), (s) => s[MAIN]?.minimized === true, 10_000, 400);
			if (!min.ok) {
				environment('G1', 'the window main could not be minimised (webdriver’s minimize), so the way back from the Dock was not set up', { state: min.value[MAIN] });
				host = MAIN;
				return;
			}
			const before = await docWindows();
			const p = await press('G1', row);
			judge('G1', 'minimised window: agents_open_root answered focused', actionOf(p.answer) === 'focused', { answer: p.answer });
			const back = await waitFor(() => winStates([MAIN]), (s) => s[MAIN]?.minimized === false, 10_000, 400);
			judge('G1', 'the minimised window is back from the Dock (is_minimized false: unminimize)', back.ok, { state: back.value[MAIN] });
			judgeFront('G1', 'back from the Dock: the window of ~/w/notes (main)', await waitFront(MAIN, 10_000), MAIN);
			if (!back.ok) {
				// Judged above. For the gates after this one main is put back by its item of the Window menu (an AX press on
				// the gate's own app; no real input).
				const title = back.value[MAIN]?.title ?? 'notes';
				const restored = pid !== null ? ax(['menu', String(pid), 'Window', title]) : null;
				const now = await waitFor(() => winStates([MAIN]), (s) => s[MAIN]?.minimized === false, 8_000, 400);
				fact('G1', 'the press left main in the Dock: put back by its item of the Window menu (AX press, the pid of the build under test)', { restored, back: now.ok });
			}
			host = MAIN;
			await judgeCount('G1', 'minimised window: no document window was added', before, 0);
			judgeIpc(row, await ipcSince(p.mark), 'root');
		});

		it('G2・G3・G4 (the root has no window, Background): one new window with the claude-attach tab, attached once', async function () {
			if (!usable) return this.skip();
			if (notReady('G3')) return;
			const e = exm!;
			const row = R('p103-c-bg');
			const title = 'claude: p103-c-bg';
			const before = await docWindows();
			const p = await press('G2', row);
			judge('G2', 'Background row: agents_open_root answered opened', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
			const label = await waitNewDoc(before);
			must('G2', 'Background row: a new document window appeared', label !== null, { before, after: await docWindows() });
			win.c = label!;
			const entry = (await listWindows()).find((w) => w.label === label);
			judge('G2', 'Background row: it was opened on the row’s root (file://~/w/gamma) and with no file', !!entry && trimSlash(entry.root ?? '') === `file://${e.roots.c}` && (entry.initialPath ?? null) === null, { entry });
			judgeFront('G2', 'the new window of ~/w/gamma', await waitFront(win.c, 10_000), win.c);
			await switchTo(win.c);
			await pageReady(30_000);
			const tab = await waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === title, 30_000);
			judge('G3', `the hand-off at the window’s start: a "${title}" tab is in front in the new window`, tab.ok, { tabs: tab.value });
			judge('G2', 'Background row: no file was opened (the session’s tab and at most the empty tab)', tab.value.every((t) => t.title === title || t.title === EMPTY_TAB_TITLE), { tabs: tab.value });
			const got = await waitFor(() => attaches(e.calls, 'p103-c-bg'), (n) => n >= 1, 20_000, 500);
			judge('G3', 'the fake claude got `attach p103-c-bg` (once)', got.value === 1, { calls: calls(e.calls) });
			await judgeCount('G2', 'Background row: exactly one document window was added', before, 1);
			const hint = await waitHint(row.name, showHint('gamma'), 15_000);
			judge('G9', `after the press opened the window: ${row.name} says "${showHint('gamma')}"`, hint.ok, { row: briefRow(hint.row) });
			judgeIpc(row, await ipcSince(p.mark), 'root');
			await switchTo(win.c);
			const pend = await invokeFromPage<string | null>('agent_root_pending');
			judge('G4', 'Background row: asked again from the new window, agent_root_pending answers nothing', pend.ok && pend.value === null, { pend });

			// Pressed again (main put in front first): no window, no second attach, one tab.
			await docToFront('G2', MAIN);
			const now = await docWindows();
			const p2 = await press('G2', row);
			judge('G2', 'Background row, pressed again: agents_open_root answered focused', actionOf(p2.answer) === 'focused', { answer: p2.answer });
			judgeFront('G2', 'pressed again: the window of ~/w/gamma', await waitFront(win.c, 8_000), win.c);
			await switchTo(win.c);
			const again = await waitFor(tabs, (l) => frontTab(l)?.title === title, 10_000);
			judge('G3', `pressed again: one "${title}" tab, in front`, again.ok && again.value.filter((t) => t.title === title).length === 1, { tabs: again.value });
			await pause(2_000);
			judge('G3', '...and the fake claude got no second `attach p103-c-bg`', attaches(e.calls, 'p103-c-bg') === 1, { calls: calls(e.calls) });
			await judgeCount('G2', 'Background row, pressed again: no document window was added', now, 0);
			judgeIpc(row, await ipcSince(p2.mark), 'root');
		});

		it('G2・G3・G4 (the root has no window, another place): one new window, the one line in its Agents panel, once', async function () {
			if (!usable) return this.skip();
			if (notReady('G3')) return;
			const e = exm!;
			const row = R('p103-d-other');
			const before = await docWindows();
			const clientsBefore = clientsOf(e);
			const attachBefore = calls(e.calls).filter((c) => c.startsWith('attach')).length;
			const p = await press('G2', row);
			judge('G2', 'Other row: agents_open_root answered opened', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
			const label = await waitNewDoc(before);
			must('G2', 'Other row: a new document window appeared', label !== null, { before, after: await docWindows() });
			win.d = label!;
			// The line stays 4 s from the window's start: watched from the moment the window is there.
			await switchTo(win.d);
			const n = await watchNotice(30_000);
			judge('G3', `the hand-off at the window’s start: the new window’s Agents panel says "${OTHER_NOTICE}"`, n.seen && n.text === OTHER_NOTICE, { ...n });
			const entry = (await listWindows()).find((w) => w.label === label);
			judge('G2', 'Other row: it was opened on the row’s root (file://~/w/delta, the repository — not the cwd delta/docs) and with no file', !!entry && trimSlash(entry.root ?? '') === `file://${e.roots.d}` && (entry.initialPath ?? null) === null, { entry });
			judgeFront('G2', 'the new window of ~/w/delta', await waitFront(win.d, 10_000), win.d);
			await switchTo(win.d);
			const drawn = await pageReady(15_000);
			await pause(1_500);
			const list = await safe(tabs, [] as TabInfo[]);
			judge('G3', 'no tab was made in the new window (its page is drawn; no tab but the empty tab)', drawn && list.every((t) => t.title === EMPTY_TAB_TITLE), { drawn, tabs: list });
			judge('G3', 'no tmux client and no claude attach were started', canon(clientsOf(e)) === canon(clientsBefore) && calls(e.calls).filter((c) => c.startsWith('attach')).length === attachBefore, { clients: clientsOf(e) });
			await judgeCount('G2', 'Other row: exactly one document window was added', before, 1);
			const hint = await waitHint(row.name, showHint('delta'), 15_000);
			judge('G9', `after the press opened the window: ${row.name} says "${showHint('delta')}"`, hint.ok, { row: briefRow(hint.row) });
			judgeIpc(row, await ipcSince(p.mark), 'root');
			fact('G3', 'screenshot of the new window', { file: await inWindow(win.d, () => shot('req103-g3-delta')) });

			// G4: asked again nothing; the page loaded again does not say the line again.
			await switchTo(win.d);
			const pend = await invokeFromPage<string | null>('agent_root_pending');
			judge('G4', 'Other row: asked again from the new window, agent_root_pending answers nothing', pend.ok && pend.value === null, { pend });
			await waitFor(() => safe(panelFacts, null), (q) => q !== null && q.clickNotice === null, 10_000);
			const reloaded = await reloadPage();
			const second = await watchNotice(12_000, false);
			judge('G4', 'after the new window’s page was loaded again the one line does not come again (12 s) and no session tab is made', reloaded && !second.seen && second.sessionTabs.length === 0, { reloaded, ...second });

			// Pressed again (main put in front first): the open window says the line again, nothing is added.
			await docToFront('G2', MAIN);
			const now = await docWindows();
			const p2 = await press('G2', row);
			judge('G2', 'Other row, pressed again: agents_open_root answered focused', actionOf(p2.answer) === 'focused', { answer: p2.answer });
			await switchTo(win.d);
			const n2 = await watchNotice(6_000);
			judge('G3', 'pressed again (the event’s way, a window other than main): its Agents panel says the one line', n2.seen && n2.text === OTHER_NOTICE, { ...n2 });
			judgeFront('G2', 'pressed again: the window of ~/w/delta', await waitFront(win.d, 8_000), win.d);
			await judgeCount('G2', 'Other row, pressed again: no document window was added', now, 0);
			judgeIpc(row, await ipcSince(p2.mark), 'root');
		});

		it('G5: with the Agents panel hidden the tabs open and it stays hidden; only the row of another place shows it', async function () {
			if (!usable) return this.skip();
			if (notReady('G5')) return;
			const e = exm!;
			try {
				await switchTo(MAIN);
				must('G5', 'setup: View ▸ Panels ▸ Agents (menu_toggle_panel "agents", to main only) hides the panel in main', await setAgentsPanel(MAIN, false), { panel: await panelFacts() });

				// tmux (a tab other than the tmux tab in front first, so that its coming forward is a change)
				await otherTabToFront(MAIN, (await tabs()).find((x) => x.title === `tmux: ${e.tmux.a_session}`)?.id);
				await press('G5', R('p103-a-tmux'));
				await switchTo(MAIN);
				const t = await waitFor(tabs, (l) => frontTab(l)?.title === `tmux: ${e.tmux.a_session}`, 15_000);
				await pause(1_000);
				judge('G5', 'tmux row: its tab is in front and the panel is still hidden', t.ok && !(await panelFacts()).present, { tabs: t.value, panel: await panelFacts() });

				// Background (the tmux tab is in front now)
				await press('G5', R('p103-a-bg'));
				await switchTo(MAIN);
				const b = await waitFor(tabs, (l) => frontTab(l)?.title === 'claude: p103-a-bg', 15_000);
				await pause(1_000);
				judge('G5', 'Background row: its tab is in front and the panel is still hidden', b.ok && !(await panelFacts()).present, { tabs: b.value, panel: await panelFacts() });

				// another place: the panel comes with its line
				await press('G5', R('p103-a-other'));
				await switchTo(MAIN);
				const n = await watchNotice(6_000);
				judge('G5', `row of another place: the panel is shown and says "${OTHER_NOTICE}"`, n.seen && n.text === OTHER_NOTICE && n.panel_present, { ...n });

				// A window just opened, the panel hidden again before it.
				await switchTo(MAIN);
				const hiddenAgain = await setAgentsPanel(MAIN, false);
				if (!hiddenAgain) {
					environment('G5', 'the panel could not be hidden again before the new window was opened', { panel: await panelFacts() });
					return;
				}
				const before = await docWindows();
				const row = R('p103-e-other');
				const p = await press('G5', row);
				judge('G5', 'row of another place without a window (the panel hidden): agents_open_root answered opened', actionOf(p.answer) === 'opened', { answer: p.answer });
				const label = await waitNewDoc(before);
				must('G5', 'a new document window appeared', label !== null, { before, after: await docWindows() });
				win.e = label!;
				await switchTo(win.e);
				const n2 = await watchNotice(30_000);
				judge('G5', 'the new window (opened with the panel hidden) shows the panel and says the one line', n2.seen && n2.text === OTHER_NOTICE && n2.panel_present, { ...n2 });
				const entry = (await listWindows()).find((w) => w.label === label);
				judge('G2', 'it was opened on the row’s root (file://~/w/epsilon)', !!entry && trimSlash(entry.root ?? '') === `file://${e.roots.e}`, { entry });
				await judgeCount('G2', 'exactly one document window was added', before, 1);
				judgeIpc(row, await ipcSince(p.mark), 'root');
			} finally {
				// Leave the panel shown, as a fresh home has it.
				await safe(async () => {
					await switchTo(MAIN);
					return setAgentsPanel(MAIN, true);
				}, false);
			}
		});

		it('G6: Go ▸ Dashboard up in the root’s window — the press closes it and the session shows', async function () {
			if (!usable) return this.skip();
			if (notReady('G6')) return;
			const e = exm!;
			const cases: { name: string; what: string; tab: string | null }[] = [
				{ name: 'p103-a-tmux', what: 'tmux row', tab: `tmux: ${e.tmux.a_session}` },
				{ name: 'p103-a-bg', what: 'Background row', tab: 'claude: p103-a-bg' },
				{ name: 'p103-a-other', what: 'row of another place', tab: null },
			];
			try {
				for (const c of cases) {
					await switchTo(MAIN);
					if (c.tab !== null) {
						const mine = (await tabs()).find((t) => t.title === c.tab);
						await otherTabToFront(MAIN, mine?.id);
					}
					await emitTo(MAIN, MENU_DASHBOARD_EVENT);
					const up = await waitFor(dashboardOpen, (v) => v, 8_000);
					must('G6', `setup (${c.what}): Go ▸ Dashboard (menu_dashboard, to main only) shows the Dashboard in main`, up.ok);
					await press('G6', R(c.name));
					await switchTo(MAIN);
					if (c.tab === null) {
						const n = await watchNotice(6_000);
						const gone = await waitFor(dashboardOpen, (v) => !v, 8_000);
						judge('G6', `${c.what}: the Dashboard closed`, gone.ok);
						judge('G6', `${c.what}: the Agents panel says the one line`, n.seen && n.text === OTHER_NOTICE, { ...n });
					} else {
						const gone = await waitFor(dashboardOpen, (v) => !v, 8_000);
						judge('G6', `${c.what}: the Dashboard closed`, gone.ok);
						const t = await waitFor(tabs, (l) => frontTab(l)?.title === c.tab, 15_000);
						judge('G6', `${c.what}: the "${c.tab}" tab is in front`, t.ok, { tabs: t.value });
					}
				}
			} finally {
				// A Dashboard left up (a failed step) is closed the way it was opened.
				await safe(async () => {
					await switchTo(MAIN);
					if (await dashboardOpen()) await emitTo(MAIN, MENU_DASHBOARD_EVENT);
					return true;
				}, false);
			}
		});

		it('G8: a row without a root — no window is added, none comes forward, it is only read', async function () {
			if (!usable) return this.skip();
			if (notReady('G8')) return;
			const row = R('p103-nocwd');
			const before = await docWindows();
			await agentsToFront('G8');
			const f0 = await readFront();
			const p = await press('G8', row, { openRoot: false });
			await pause(3_000);
			const f1 = await readFront();
			judge('G8', 'no document window was added', sameList(before, await docWindows()), { before, after: await docWindows() });
			const brief = (f: Front) => ({ main: f.ax.filter((w) => w.main).map((w) => w.title), key: Object.entries(f.states).filter(([, s]) => s.focused === true).map(([l]) => l) });
			judge('G8', 'no window came forward: the app’s main window and key window are the ones before the press', canon(brief(f0)) === canon(brief(f1)), { before: frontBrief(f0, AGENTS), after: frontBrief(f1, AGENTS) });
			judgeIpc(row, await ipcSince(p.mark), 'noroot');
			fact('G8', 'the row after the press', { how: p.how, row: briefRow((await agentsRows()).find((x) => x.name === row.name)) });
		});

		it('G10: a row of the Vellis group as before — its window and terminal tab come forward, no window is added', async function () {
			if (!usable) return this.skip();
			if (notReady('G10')) return;
			// A terminal of main that reported a Claude Code status (OSC 7501) is a row of the Vellis group (要件94 契約3).
			await switchTo(MAIN);
			const mark = (await readCapturedIpc()).length;
			const tabsBefore = await tabs();
			await emitTo(MAIN, MENU_NEW_TERMINAL_TAB_EVENT);
			const spawn = await waitFor(() => capturedSince(mark, 'terminal_spawn'), (l) => l.some((c) => typeof (c.body as { id?: unknown } | null)?.id === 'number'), 20_000);
			const sid = (spawn.value.find((c) => typeof (c.body as { id?: unknown } | null)?.id === 'number')?.body as { id: number } | undefined)?.id;
			if (sid === undefined) {
				environment('G10', 'no terminal could be started in main (File ▸ New Terminal Tab gave no session), so no row of the Vellis group could be prepared', { spawn: spawn.value });
				return;
			}
			// The terminal's tab: the tab that was not there before, or the empty tab in front that became the terminal in place.
			const emptyFront = frontTab(tabsBefore)?.title === EMPTY_TAB_TITLE ? frontTab(tabsBefore)!.id : null;
			const tabsNow = await tabs();
			const termTab = tabsNow.find((t) => !tabsBefore.some((b) => b.id === t.id)) ?? tabsNow.find((t) => t.id === emptyFront && t.title !== EMPTY_TAB_TITLE) ?? null;
			const key = `terminal:${sid}`;
			let vrow: ARow | undefined;
			for (let attempt = 0; attempt < 3 && !vrow; attempt++) {
				await pause(2_000);
				await switchTo(MAIN);
				await invokeFromPage('terminal_write', { id: sid, data: Array.from(Buffer.from("printf '\\033]7501;state=idle:app=claude-code\\007'\r", 'utf8')) });
				vrow = (await waitFor(agentsRows, (l) => l.some((x) => x.key === key), 8_000, 500)).value.find((x) => x.key === key);
			}
			if (!vrow || !vrow.vellis || !termTab) {
				environment('G10', 'the terminal’s row of the Vellis group could not be prepared (printf of OSC 7501 state=idle:app=claude-code into the terminal of main)', {
					key,
					row: briefRow(vrow),
					reports: await inWindow(MAIN, async () => (await capturedSince(mark, 'agents_report_records')).map((c) => ({ ok: c.ok, args: c.args }))),
				});
				return;
			}
			judge('G9', 'the row of the Vellis group has no hover text (no title on its button)', vrow.hasButton && vrow.hint === null, { row: briefRow(vrow) });
			// Another tab in front in main, another window last in front.
			await switchTo(MAIN);
			const other = await otherTabToFront(MAIN, termTab.id);
			const otherWin = win.b ?? win.c ?? win.d;
			const fronted = otherWin ? await docToFront('G10', otherWin) : false;
			fact('G10', 'setup: another tab in front in main, another document window last in front', { tab: other, window: otherWin ?? null, fronted });
			const before = await docWindows();
			const p = await press('G10', vrow, { openRoot: false });
			await waitFor(() => capturedSince(p.mark.captured, 'agents_focus_session'), (l) => l.length > 0, 5_000, 200);
			judgeFront('G10', 'the terminal’s window (main)', await waitFront(MAIN, 8_000), MAIN);
			await switchTo(MAIN);
			const t = await waitFor(tabs, (l) => frontTab(l)?.id === termTab.id, 10_000);
			judge('G10', 'the terminal’s tab is in front in that window', t.ok, { tabs: t.value, terminal_tab: termTab });
			await judgeCount('G10', 'no document window was added', before, 0);
			judgeIpc(vrow, await ipcSince(p.mark), 'vellis', sid);
		});

		it('G11: a window on the history picker is not taken for the root’s window', async function () {
			if (!usable) return this.skip();
			if (notReady('G11')) return;
			const e = exm!;
			const row = R('p103-p-bg');
			const title = 'claude: p103-p-bg';
			// The folder behind a picker is the launch folder: it must be the row's root, or nothing is told apart.
			const launch = launchFacts(pid);
			const launchOk = LAUNCH !== '' && e.launch === LAUNCH && (launch.initCwd === LAUNCH || (launch.initCwd === null && (launch.cwd === LAUNCH || pid === null)));
			if (!launchOk) {
				environment('G11', 'the app was not launched from the fixtures’ folder ~/w/launch (INIT_CWD, else the cwd), so the folder behind a history picker is not the row’s root', { want: LAUNCH, expect: e.launch, ...launch });
				return;
			}
			fact('G11', 'the folder behind a history picker (init_window: INIT_CWD, else the cwd) is the row’s root', { want: LAUNCH, ...launch });
			const before = await docWindows();
			const made = await inWindow(MAIN, () => invokeFromPage<string>('new_window', {}));
			const picker = made.ok && typeof made.value === 'string' ? made.value : null;
			const there = picker !== null && (await waitFor(docWindows, (l) => l.includes(picker), 15_000)).ok;
			must('G11', 'setup: a window without a root was opened (new_window with no argument, the product’s own command)', there, { made });
			await switchTo(picker!);
			const pickerUp = await waitFor(() => safe(dashboardOpen, false), (v) => v, 20_000);
			const pickerEntry = (await listWindows()).find((w) => w.label === picker);
			must('G11', 'setup: it shows the history picker and was opened with no root', pickerUp.ok && !!pickerEntry && (pickerEntry.root ?? null) === null, { pickerEntry });
			const listed = await browser.execute((uri) => Array.from(document.querySelectorAll<HTMLElement>('.dashboard-recent-folders .recent-folder')).some((b) => b.getAttribute('title') === uri), `file://${e.roots.p}`);
			fact('G11', 'the picker lists ~/w/launch among its recent folders', { listed });

			// Two rounds of the list later the row still opens a new window.
			await pause(6_000);
			const still = await waitHint(row.name, openHint('launch'), 2_000);
			judge('G11', `with the picker window up, ${row.name} still says "${openHint('launch')}" (the picker window is not the root’s window)`, still.ok, { row: briefRow(still.row) });
			const before2 = await docWindows();
			const p = await press('G11', row);
			judge('G11', 'agents_open_root answered opened (not focused)', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
			const label = await waitNewDoc(before2);
			must('G11', 'a new document window appeared — another one than the picker window', label !== null && label !== picker, { before: before2, after: await docWindows(), picker });
			win.p = label!;
			const entry = (await listWindows()).find((w) => w.label === label);
			judge('G11', 'it was opened on the row’s root (file://~/w/launch)', !!entry && trimSlash(entry.root ?? '') === `file://${e.roots.p}`, { entry });
			const fr = await waitFront(win.p, 10_000);
			judgeFront('G11', 'the new window of ~/w/launch', fr, win.p);
			judge('G11', '...and the picker window did not come forward', !verdictFor(fr.value, picker!).front, frontBrief(fr.value, picker!));
			await switchTo(win.p);
			await pageReady(30_000);
			const tab = await waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === title, 30_000);
			judge('G11', `the session shows in the new window (a "${title}" tab in front)`, tab.ok, { tabs: tab.value });
			await switchTo(picker!);
			const pickerTabs = await safe(tabs, [] as TabInfo[]);
			judge('G11', 'the picker window still shows the picker and got no session tab', (await safe(dashboardOpen, false)) && !pickerTabs.some(isSessionTab), { tabs: pickerTabs });
			await judgeCount('G11', 'exactly one document window was added by the press', before2, 1);
			const shown = await waitHint(row.name, showHint('launch'), 15_000);
			judge('G9', `after the press opened the window: ${row.name} says "${showHint('launch')}"`, shown.ok, { row: briefRow(shown.row) });
			judgeIpc(row, await ipcSince(p.mark), 'root');
			fact('G11', 'the document windows before the picker window was opened', { before });

			// That window closed: the row opens again (the picker window is still not the root's).
			const closed = await closeDoc(win.p);
			delete win.p;
			const back = await waitHint(row.name, openHint('launch'), 20_000);
			judge('G9', `after the root’s window was closed (the picker window still up): ${row.name} says "${openHint('launch')}" again`, closed && back.ok, { closed, row: briefRow(back.row) });

			// The folder chosen in the picker: now that window is the root's.
			await switchTo(picker!);
			const chosen = await browser.execute((uri) => {
				const b = Array.from(document.querySelectorAll<HTMLElement>('.dashboard-recent-folders .recent-folder')).find((x) => x.getAttribute('title') === uri);
				b?.click();
				return !!b;
			}, `file://${e.roots.p}`);
			const pickerGone = chosen && (await waitFor(() => safe(dashboardOpen, true), (v) => !v, 20_000)).ok;
			if (!pickerGone) {
				environment('G11', 'the folder ~/w/launch could not be chosen in the history picker (no such recent folder, or the picker stayed), so "the chosen folder makes it the root’s window" was not set up', { chosen });
				return;
			}
			const now = await waitHint(row.name, showHint('launch'), 20_000);
			judge('G11', `once the folder is chosen in the picker: ${row.name} says "${showHint('launch')}" (that window is the root’s window now)`, now.ok, { row: briefRow(now.row) });
			await docToFront('G11', MAIN);
			const before3 = await docWindows();
			const p3 = await press('G11', row);
			judge('G11', 'pressed then: agents_open_root answered focused', actionOf(p3.answer) === 'focused', { answer: p3.answer });
			judgeFront('G11', 'pressed then: the window that was the picker', await waitFront(picker!, 8_000), picker!);
			await switchTo(picker!);
			const tab3 = await waitFor(() => safe(tabs, [] as TabInfo[]), (l) => frontTab(l)?.title === title, 30_000);
			judge('G11', `...and the session shows there (a "${title}" tab in front)`, tab3.ok, { tabs: tab3.value });
			await judgeCount('G11', '...and no document window was added', before3, 0);
			judgeIpc(row, await ipcSince(p3.mark), 'root');
		});

		it('G12: with Always on Top on, the Agents window keeps its level above the document window brought forward', async function () {
			if (!usable) return this.skip();
			if (notReady('G12')) return;
			const row = R('p103-a-other');
			await agentsToFront('G12');
			const frameOfAgents = async () => {
				const f = await readFront([AGENTS, MAIN]);
				return { f, win: f.axReadable ? axWinOf(f, AGENTS) : null };
			};
			const clickPin = async (want: boolean) => {
				await switchTo(AGENTS);
				await browser.$('[data-testid="agents-pin"]').click();
				return (await waitFor(() => winStates([AGENTS]), (s) => s[AGENTS]?.onTop === want, 8_000, 400)).ok;
			};
			// The reading before the pin is the control: a pin found on (a fresh home has it off) is put off first.
			if ((await winStates([AGENTS]))[AGENTS]?.onTop === true) {
				const off = await clickPin(false);
				fact('G12', 'setup: Always on Top was already on; put off before the control reading', { done: off });
				if (!off) {
					environment('G12', 'Always on Top was on at the start and could not be put off, so there is no reading without the pin to compare with');
					return;
				}
			}
			const a0 = await frameOfAgents();
			const normal0 = a0.win !== null && pid !== null ? normalLevelWindowsAt(pid, a0.win) : null;
			// The level can be read when, not pinned, the Agents window is found among the normal-level windows by its frame.
			const levelReadable = normal0 === 1;
			fact('G12', 'before the pin: the Agents window among the app’s normal-level windows (cgwins, layer 0, by its AX frame)', { on_top: a0.f.states[AGENTS]?.onTop ?? null, ax_window: a0.win, normal_level_windows_with_its_frame: normal0, level_readable: levelReadable });
			try {
				pinned = true;
				const on = { ok: await clickPin(true), value: await winStates([AGENTS]) };
				const pressedAttr = await inWindow(AGENTS, () => browser.execute(() => document.querySelector('[data-testid="agents-pin"]')?.getAttribute('aria-pressed') ?? null));
				must('G12', 'setup: Always on Top is on (the pin pressed; the window says is_always_on_top)', on.ok && pressedAttr === 'true', { state: on.value[AGENTS], aria_pressed: pressedAttr });
				if (levelReadable) {
					const up = await waitFor(async () => {
						const a = await frameOfAgents();
						return a.win !== null && pid !== null ? normalLevelWindowsAt(pid, a.win) : null;
					}, (n) => n === 0, 6_000, 500);
					judge('G12', 'pinned: the Agents window left the normal window level (no layer-0 window of the app has its frame; AX still lists it)', up.ok, { normal_level_windows_with_its_frame: up.value });
				}
				const p = await press('G12', row);
				const fr = await waitFront(MAIN, 8_000);
				judgeFront('G12', 'the document window of ~/w/notes (main), brought forward by the press', fr, MAIN);
				await pause(1_000);
				const a1 = await frameOfAgents();
				const st = a1.f.states[AGENTS];
				judge('G12', 'after it the Agents window is still always on top, shown and not minimised', st?.onTop === true && st.visible === true && st.minimized === false, { state: st });
				if (levelReadable) {
					const normal1 = a1.win !== null && pid !== null ? normalLevelWindowsAt(pid, a1.win) : null;
					judge('G12', '...and still above the normal window level, where the document window brought forward is (so it stays above it)', a1.win !== null && normal1 === 0, { ax_window: a1.win, normal_level_windows_with_its_frame: normal1 });
				} else {
					fact('G12', 'the window level could not be read from outside (AX gave no frame for the Agents window, or cgwins did not show it at the normal level before the pin): judged by the app’s own is_always_on_top only', { ax_readable: a0.f.axReadable, normal0 });
				}
				fact('G12', 'the app’s windows in AX’s order after the press (the order is recorded, not judged)', frontBrief(a1.f, AGENTS));
				judgeIpc(row, await ipcSince(p.mark), 'root');
			} finally {
				if (pinned) {
					const off = await safe(() => clickPin(false), false);
					pinned = !off;
					fact('G12', 'Always on Top put back off', { done: off });
				}
			}
		});

		it('G9 (a window closed): the row says Open <root> in Vellis again, and a press opens a window again', async function () {
			if (!usable) return this.skip();
			if (notReady('G9')) return;
			const e = exm!;
			const row = R('p103-d-other');
			if (!win.d) {
				environment('G9', 'the window of ~/w/delta was never opened (G2・G3 of another place), so closing it was not set up');
				return;
			}
			const before = await waitHint(row.name, showHint('delta'), 10_000);
			must('G9', `setup: with its window open ${row.name} says "${showHint('delta')}"`, before.ok, { row: briefRow(before.row) });
			const closed = await closeDoc(win.d);
			delete win.d;
			const gone = !(await listWindows()).some((w) => trimSlash(w.root ?? '') === `file://${e.roots.d}`);
			must('G9', 'setup: the window of ~/w/delta is closed (webdriver’s close; Rust lists no window of that root)', closed && gone);
			const back = await waitHint(row.name, openHint('delta'), 20_000);
			judge('G9', `after the window was closed and the list came again: ${row.name} says "${openHint('delta')}"`, back.ok, { row: briefRow(back.row) });
			// The Agents window gets the focus back: the words follow the windows as they are.
			await agentsToFront('G9');
			await pause(1_500);
			await judgeHints('G9', 'after the Agents window got the focus back', { 'p103-d-other': openHint('delta'), 'p103-a-other': showHint('notes'), ...(win.b ? { 'p103-b-tmux': showHint('beta') } : {}), ...(win.c ? { 'p103-c-bg': showHint('gamma') } : {}) }, 10_000);
			const now = await docWindows();
			const p = await press('G2', row);
			judge('G2', 'the closed root pressed again: agents_open_root answered opened', actionOf(p.answer) === 'opened', { answer: p.answer });
			const label = await waitNewDoc(now);
			judge('G2', 'the closed root pressed again: a new document window appeared', label !== null, { before: now, after: await docWindows() });
			if (label) win.d = label;
			const again = await waitHint(row.name, showHint('delta'), 15_000);
			judge('G9', `...and ${row.name} says "${showHint('delta')}" again`, again.ok, { row: briefRow(again.row) });
			judgeIpc(row, await ipcSince(p.mark), 'root');
		});

		it('G14: a window that could not open its root is not taken for the root’s window', async function () {
			if (!usable) return this.skip();
			if (notReady('G14')) return;
			const e = exm!;
			const gone = e.roots.g;
			const uri = `file://${gone}`;
			const name = 'p103-g-bg';
			// The folder this gate makes later is ~/w/gone of the throwaway home and nothing else.
			const inHome = FX_HOME !== '' && gone === path.join(e.home, 'w', 'gone') && fs.realpathSync(FX_HOME) === fs.realpathSync(e.home);
			must('G14', 'setup: the fixtures’ folder ~/w/gone (in the throwaway home) does not exist, so the root of p103-g-bg cannot be opened', inHome && !fs.existsSync(gone), { gone, home: e.home });
			const listed = await waitFor(agentsRows, (l) => l.some((x) => x.name === name && x.rootName === 'gone' && x.hasButton && x.hint === openHint('gone')), 60_000, 500);
			const found = listed.value.find((x) => x.name === name);
			must('G14', `setup: the Agents window lists ${name} in the card "gone" (its cwd — no repository above it), saying "${openHint('gone')}"`, listed.ok && !!found, { row: briefRow(found), rows: listed.value.map(briefRow) });
			const row = found!;
			/** The windows this gate opened: closed at its end, whatever happened. */
			const opened: string[] = [];
			try {
				// The first press: a window is made for the root; its page cannot open the folder and says so (契約1 の 5).
				const before = await docWindows();
				const p = await press('G14', row);
				judge('G14', 'the first press: agents_open_root answered opened', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
				const first = await waitNewDoc(before);
				must('G14', 'the first press: a new document window appeared', first !== null, { before, after: await docWindows() });
				opened.push(first!);
				const entry = (await listWindows()).find((w) => w.label === first);
				judge('G14', 'it was opened on the row’s root (file://~/w/gone) and with no file', !!entry && trimSlash(entry.root ?? '') === uri && (entry.initialPath ?? null) === null, { entry });
				await switchTo(first!);
				const note = await waitFor(() => safe(failNote, null), (t) => t !== null && t.startsWith(COULD_NOT_OPEN_FOLDER), 30_000);
				judge('G14', `契約1 の 5: the new window tells that the folder could not be opened (the history picker with "${COULD_NOT_OPEN_FOLDER} …", 要件71)`, note.ok, { note: note.value, picker: await safe(dashboardOpen, false) });
				fact('G14', 'screenshot of the window that could not open its root', { file: await shot('req103-g14-note') });

				// The window is still there, and it is not the root's window: the row offers to open the root (契約2 の 6).
				const offered = await waitHint(name, openHint('gone'), 25_000);
				judge('G14', `契約2 の 6: with the window that shows the note up, ${name} says "${openHint('gone')}" (a window that could not open its root is not the root’s window)`, offered.ok, { row: briefRow(offered.row) });
				await pause(6_000);
				const stays = await waitHint(name, openHint('gone'), 1_000);
				judge('G14', '...and it still says so two rounds of the list later', stays.ok, { row: briefRow(stays.row) });
				judgeIpc(row, await ipcSince(p.mark), 'root');

				// Pressed again: there is no window of that root to bring forward, so another one is opened (it tells the same).
				const before2 = await docWindows();
				const p2 = await press('G14', row);
				judge('G14', 'pressed again: agents_open_root answered opened (not focused: no window shows that root)', actionOf(p2.answer) === 'opened', { how: p2.how, answer: p2.answer });
				const second = await waitNewDoc(before2, 12_000);
				judge('G14', 'pressed again: another document window appeared', second !== null && second !== first, { before: before2, after: await docWindows() });
				if (second !== null) {
					opened.push(second);
					const entry2 = (await listWindows()).find((w) => w.label === second);
					judge('G14', '...opened on the row’s root too (file://~/w/gone)', !!entry2 && trimSlash(entry2.root ?? '') === uri, { entry: entry2 });
					const fr2 = await waitFront(second, 10_000);
					judgeFront('G14', 'the second new window', fr2, second);
					judge('G14', '...and the first one, with its note, did not come forward', !verdictFor(fr2.value, first!).front, frontBrief(fr2.value, first!));
					await switchTo(second);
					const note2 = await waitFor(() => safe(failNote, null), (t) => t !== null && t.startsWith(COULD_NOT_OPEN_FOLDER), 30_000);
					judge('G14', '...and it tells the same (the folder is still missing)', note2.ok, { note: note2.value });
				}
				await judgeCount('G14', 'pressed again: exactly one document window was added', before2, 1);
				judgeIpc(row, await ipcSince(p2.mark), 'root');
				fact('G14', 'the session in the two windows (recorded, not judged: the hand-off behind a picker that cannot be left)', { attaches: attaches(e.calls, name), first: await safe(() => inWindow(first!, tabs), [] as TabInfo[]), second: second !== null ? await safe(() => inWindow(second, tabs), [] as TabInfo[]) : null });

				// The folder comes to be. The first window, its page loaded again, opens it — and is the root's window from then on.
				fs.mkdirSync(gone);
				await switchTo(first!);
				const reloaded = await reloadPage();
				const shows = await waitFor(async () => ({ root: await safe(rootShownNow, null), picker: await safe(dashboardOpen, true) }), (v) => trimSlash(v.root ?? '') === uri && !v.picker, 40_000);
				must('G14', 'once the folder exists and the first window’s page is loaded again, it shows the folder (its status bar’s root; no picker, no note)', reloaded && shows.ok, { reloaded, ...shows.value, note: await safe(failNote, null) });
				const shown = await waitHint(name, showHint('gone'), 25_000);
				judge('G14', `then ${name} says "${showHint('gone')}" (the window that opened the root is the root’s window; the other one still shows its note)`, shown.ok, { row: briefRow(shown.row) });
				const before3 = await docWindows();
				const p3 = await press('G14', row);
				judge('G14', 'pressed then: agents_open_root answered focused', actionOf(p3.answer) === 'focused', { how: p3.how, answer: p3.answer });
				const fr3 = await waitFront(first!, 8_000);
				judgeFront('G14', 'pressed then: the window that shows the folder (the first one)', fr3, first!);
				if (second !== null) judge('G14', '...not the one that still shows the note, though that one was opened later', !verdictFor(fr3.value, second).front, frontBrief(fr3.value, second));
				await judgeCount('G14', '...and no document window was added', before3, 0);
				judgeIpc(row, await ipcSince(p3.mark), 'root');
			} finally {
				for (const label of [...opened].reverse()) await safe(() => closeDoc(label), false);
			}
		});

		it('G15: presses sent together open one window for a root', async function () {
			if (!usable) return this.skip();
			if (notReady('G15')) return;
			const e = exm!;
			const uri = `file://${e.roots.z}`;
			const names = ['p103-z-bg', 'p103-z-bg2'];
			const listed = await waitFor(agentsRows, (l) => names.every((n) => l.some((x) => x.name === n && x.rootName === 'zeta' && x.hasButton && x.hint === openHint('zeta'))), 60_000, 500);
			const rows = names.map((n) => listed.value.find((x) => x.name === n));
			must('G15', `setup: the Agents window lists ${names.join(' and ')} in the card "zeta" (one root — the repository ~/w/zeta; the second row’s cwd is zeta/src), both saying "${openHint('zeta')}"`, listed.ok && rows.every((r) => !!r), { rows: rows.map(briefRow) });
			const k1 = rows[0]!.key;
			const k2 = rows[1]!.key;
			const ofRoot = async () => (await listWindows()).filter((w) => trimSlash(w.root ?? '') === uri);
			const none = await ofRoot();
			must('G15', 'setup: no window of ~/w/zeta is open', none.length === 0, { windows: none });
			const rounds: { what: string; keys: string[] }[] = [
				{ what: 'the same row four times', keys: [k1, k1, k1, k1] },
				{ what: 'two rows of one root, twice each', keys: [k1, k2, k1, k2] },
			];
			for (let i = 0; i < rounds.length; i++) {
				const round = rounds[i]!;
				const before = await docWindows();
				try {
					const asked = await askTogether<{ action?: unknown }>(AGENTS, 'agents_open_root', round.keys.map((key) => ({ key })));
					const actions = asked.answers.map((a) => (a.ok ? (a.value?.action ?? null) : null));
					judge('G15', `${round.what}: the four agents_open_root sent together from the Agents page were all answered`, asked.thrown === null && asked.answers.length === round.keys.length && asked.answers.every((a) => a.ok), { keys: round.keys, asked });
					await waitNewDoc(before, 20_000);
					// A second window of a press that also decided "open" would be made right after the first: wait for it.
					await pause(4_000);
					const after = await docWindows();
					const added = after.filter((h) => !before.includes(h));
					judge('G15', `${round.what}: exactly one document window was added (AC-103-3: no second window of the same root)`, added.length === 1 && before.every((h) => after.includes(h)), { before, after, added });
					judge('G15', `${round.what}: one ask answered opened and the three others focused`, actions.filter((a) => a === 'opened').length === 1 && actions.filter((a) => a === 'focused').length === round.keys.length - 1, { actions });
					const windows = await ofRoot();
					judge('G15', `${round.what}: Rust lists exactly one window opened on file://~/w/zeta, with no file`, windows.length === 1 && (windows[0]!.initialPath ?? null) === null, { windows });
					fact('G15', `${round.what}: the session in the new window(s) (recorded, not judged: which of the rows sent together is shown depends on which ask came first)`, {
						attaches: names.map((n) => ({ name: n, count: attaches(e.calls, n) })),
						tabs: await Promise.all(added.map(async (h) => ({ window: h, tabs: await safe(() => inWindow(h, tabs), [] as TabInfo[]) }))),
					});
				} finally {
					for (const label of (await safe(docWindows, before)).filter((h) => !before.includes(h))) await safe(() => closeDoc(label), false);
				}
				const cleared = await waitFor(ofRoot, (l) => l.length === 0, 15_000, 500);
				if (i + 1 < rounds.length) must('G15', 'setup for the next round: the window of ~/w/zeta is closed again (Rust lists none)', cleared.ok, { left: cleared.value });
			}
		});

		// 要件106 R1 (承認 2026-12-11 由谷・req-106.md 質問 12; 周回3 2026-12-12): G16 rewritten for 要件106 契約1 の 4・契約5.
		// The repository's window now has the row of a worktree outside its folder (its Agents panel's range is every row
		// whose root is the repository, 要件106 契約1 の 1), so the press shows the session there — a claude-attach tab — and
		// no one line comes. Before (要件103 周回4): the window did not have the row (agent_panel_open answered nothing), no
		// tab was made and its Agents panel said `Not running under this folder — it can't be shown here.`
		it('G16: a row whose worktree is outside its repository — the repository’s window, and the session’s claude-attach tab in it (要件106 R1)', async function () {
			if (!usable) return this.skip();
			if (notReady('G16')) return;
			const e = exm!;
			const name = 'p103-h-wt-bg';
			const repo = e.roots.h;
			const wt = e.worktree_outside;
			const uri = `file://${repo}`;
			// The fixture is what the gate assumes: a worktree git itself made, beside the repository — not under it —, whose
			// `.git` is the file src-tauri/src/git_root.rs reads (`gitdir: <repository>/.git/worktrees/<name>` → the repository).
			const shaped = typeof repo === 'string' && repo !== '' && typeof wt === 'string' && wt !== '';
			const wantLine = shaped ? `gitdir: ${repo}/.git/worktrees/${path.basename(wt)}` : null;
			let gitLine: string | null = null;
			try {
				const gitFile = path.join(wt, '.git');
				if (shaped && fs.lstatSync(gitFile).isFile()) gitLine = (fs.readFileSync(gitFile, 'utf8').split('\n')[0] ?? '').trim();
			} catch {
				gitLine = null;
			}
			must(
				'G16',
				'setup: the fixtures’ ~/w/eta-wt is a git worktree of ~/w/eta beside it (its .git is a FILE whose first line names ~/w/eta/.git/worktrees/…; the folder is not under ~/w/eta)',
				shaped && path.dirname(wt) === path.dirname(repo) && !`${wt}/`.startsWith(`${repo}/`) && gitLine !== null && gitLine === wantLine,
				{ repository: repo ?? null, worktree: wt ?? null, git_file_first_line: gitLine, want: wantLine },
			);
			const listed = await waitFor(agentsRows, (l) => l.some((x) => x.name === name && x.rootName === 'eta' && x.hasButton && x.hint === openHint('eta')), 60_000, 500);
			const found = listed.value.find((x) => x.name === name);
			must(
				'G16',
				`setup: the Agents window lists ${name} in the card "eta" — the repository its worktree belongs to (要件94 契約16), not a card of the worktree’s own folder — at Background, saying "${openHint('eta')}"`,
				listed.ok && !!found && !found.remote && found.place.includes('Background') && trimSlash(found.rootPath ?? '').endsWith('/w/eta') && !listed.value.some((x) => x.rootName === 'eta-wt'),
				{ row: briefRow(found), card_path: found?.rootPath ?? null, rows: listed.value.map(briefRow) },
			);
			const row = found!;
			const title = `claude: ${name}`;
			const allAttaches = () => calls(e.calls).filter((c) => c.startsWith('attach'));
			/**
			 * Watch the current window until the session's tab is in front (at most `ms`) and 5 s more: the tab, and every one
			 * line its Agents panel shows (要件106 契約5: none may come — neither the new words nor 要件103's).
			 */
			const watchTab = async (ms: number) => {
				const start = Date.now();
				let until = start + ms;
				const out = { tabOk: false, tabs: [] as TabInfo[], notices: [] as string[], panelSeen: false, after_ms: null as number | null };
				while (Date.now() < until) {
					const q = await safe(panelFacts, null);
					if (q?.present) out.panelSeen = true;
					if (q?.clickNotice && !out.notices.includes(q.clickNotice)) out.notices.push(q.clickNotice);
					const list = await safe(tabs, [] as TabInfo[]);
					out.tabs = list;
					if (!out.tabOk && frontTab(list)?.title === title) {
						out.tabOk = true;
						out.after_ms = Date.now() - start;
						until = Date.now() + 5_000;
					}
					await pause(150);
				}
				return out;
			};
			const noLineItem = `no one line in that window’s Agents panel (neither "${SESSION_NOT_SHOWN_NOTICE}" nor "${NOT_UNDER_ROOT_NOTICE}" nor any other)`;
			/** The windows this gate opened: closed at its end, whatever happened. */
			const opened: string[] = [];
			try {
				// 1) The repository has no window: the press opens one, and the hand-off at its start shows the session.
				const before = await docWindows();
				const clientsBefore = clientsOf(e);
				const p = await press('G16', row);
				judge('G16', 'the press: agents_open_root answered opened (the repository has no window)', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
				const label = await waitNewDoc(before);
				must('G16', 'a new document window appeared', label !== null, { before, after: await docWindows() });
				const first = label!;
				opened.push(first);
				// A line would come at the window's start and stay 4 s: watched from the moment the window is there.
				await switchTo(first);
				const w = await watchTab(30_000);
				judge('G16', `the hand-off at the window’s start: a "${title}" tab is in front in the new window (要件106 契約1 の 4)`, w.tabOk, { tabs: w.tabs, after_ms: w.after_ms });
				judge('G16', `the hand-off at the window’s start: ${noLineItem}`, w.notices.length === 0, { notices: w.notices });
				fact('G16', 'screenshot of the new window', { file: await safe(() => shot('req103-g16-eta'), 'no screenshot') });
				const entry = (await listWindows()).find((x) => x.label === first);
				judge('G16', 'it was opened on the row’s root (file://~/w/eta, the repository — not the worktree’s folder ~/w/eta-wt) and with no file', !!entry && trimSlash(entry.root ?? '') === uri && (entry.initialPath ?? null) === null, { entry, want: uri });
				judgeFront('G16', 'the new window of ~/w/eta', await waitFront(first, 10_000), first);
				await switchTo(first);
				const list = await safe(tabs, [] as TabInfo[]);
				judge('G16', `no file was opened and no tmux tab was made: the window’s tabs are one "${title}" tab and at most the empty tab`, list.filter((t) => t.title === title).length === 1 && list.every((t) => t.title === title || t.title === EMPTY_TAB_TITLE), { tabs: list });
				const got = await waitFor(() => attaches(e.calls, name), (n) => n >= 1, 20_000, 500);
				judge('G16', `the fake claude got \`attach ${name}\` (once)`, got.value === 1, { attach_calls: allAttaches() });
				judge('G16', 'no tmux client was attached', canon(clientsOf(e)) === canon(clientsBefore), { clients_before: clientsBefore, clients: clientsOf(e) });
				await judgeCount('G16', 'exactly one document window was added', before, 1);
				const hint = await waitHint(name, showHint('eta'), 15_000);
				judge('G16', `after the press opened the window: ${name} says "${showHint('eta')}"`, hint.ok, { row: briefRow(hint.row) });
				judgeIpc(row, await ipcSince(p.mark), 'root');

				// The key was handed over once — and the window has the row now: asked directly (not through the page's own
				// way), Rust finds the row (要件106 契約1 の 4; 要件102 契約11 の 2). The row's claude-attach tab is already there
				// (made by the hand-off), so Rust brings it forward and answers `shown` — `attach` is the answer only when no tab
				// of the row is open (src-tauri/src/agent_panel/mod.rs `Shown`; a second tab is never made). Before 要件106: nothing.
				const pend = await askFrom<string | null>(first, 'agent_root_pending');
				judge('G16', 'asked again from the new window, agent_root_pending answers nothing (the row’s key was handed over once)', pend.ok && pend.value === null, { pend });
				await switchTo(first);
				await prepareDoc();
				const probe = await askFrom<{ action?: unknown }>(first, 'agent_panel_open', { key: row.key });
				judge('G16', 'asked from that window with the row’s key, agent_panel_open answers shown — the window of the repository has the row of its worktree outside its folder, and its claude-attach tab is there already (not nothing, as before 要件106)', probe.ok && canon(probe.value) === canon({ action: 'shown' }), { answer: probe });

				// 2) The window is open now: the event's way. Another tab in front of it and main put in front first, so that the
				// window and the tab coming forward are changes.
				await switchTo(first);
				const tabsBefore = await tabs();
				const attachTab = tabsBefore.find((t) => t.title === title);
				const other = await otherTabToFront(first, attachTab?.id);
				fact('G16', 'setup: another tab in front in the window of ~/w/eta before the second press', { done: other, tabs: await tabs() });
				const docMark = (await readCapturedIpc()).length;
				await docToFront('G16', MAIN);
				const now = await docWindows();
				const p2 = await press('G16', row);
				judge('G16', 'pressed again: agents_open_root answered focused (the repository’s window is open)', actionOf(p2.answer) === 'focused', { how: p2.how, answer: p2.answer });
				judgeFront('G16', 'pressed again: the window of ~/w/eta', await waitFront(first, 8_000), first);
				await switchTo(first);
				const w2 = await watchTab(15_000);
				judge('G16', `the event’s way: the "${title}" tab is in front again and there is one of it`, w2.tabOk && w2.tabs.filter((t) => t.title === title).length === 1, { tabs: w2.tabs, after_ms: w2.after_ms });
				judge('G16', `the event’s way: ${noLineItem}`, w2.notices.length === 0, { notices: w2.notices });
				const asked = await capturedSince(docMark, 'agent_panel_open');
				judge('G16', 'that window asked agent_panel_open once, with the row’s key only, and got shown (the row’s tab was there: brought forward, no second one — the one function a row of its Agents panel goes through)', asked.length === 1 && canon(asked[0]!.args) === canon({ key: row.key }) && canon(asked[0]!.body) === canon({ action: 'shown' }), { asked });
				judge('G16', `...and the fake claude got no second \`attach ${name}\` (the tab there was brought forward)`, attaches(e.calls, name) === 1, { attach_calls: allAttaches() });
				judge(
					'G16',
					'no tmux client was attached and no tmux_open was sent',
					canon(clientsOf(e)) === canon(clientsBefore) && (await capturedSince(docMark, 'tmux_open')).length === 0,
					{ clients_before: clientsBefore, clients: clientsOf(e) },
				);
				await judgeCount('G16', 'pressed again: no document window was added', now, 0);
				judgeIpc(row, await ipcSince(p2.mark), 'root');

				// 3) The Agents panel hidden in that window: the tab comes and the panel stays hidden (as a Background row's does, G5).
				await switchTo(first);
				if (!(await setAgentsPanel(first, false))) {
					environment('G16', 'the Agents panel could not be hidden in the window of ~/w/eta (View ▸ Panels ▸ Agents, to that window only), so "the panel stays hidden" was not set up', { panel: await panelFacts() });
				} else {
					await otherTabToFront(first, (await tabs()).find((t) => t.title === title)?.id);
					const p3 = await press('G16', row);
					await switchTo(first);
					const w3 = await watchTab(15_000);
					const hidden = !(await safe(panelFacts, { present: true } as PanelFacts)).present;
					judge('G16', `with the Agents panel hidden in that window: the "${title}" tab is in front, the panel is still hidden and no one line came`, actionOf(p3.answer) === 'focused' && w3.tabOk && !w3.panelSeen && hidden && w3.notices.length === 0, { answer: p3.answer, tabs: w3.tabs, panel_seen: w3.panelSeen, notices: w3.notices });
				}
				await switchTo(first);
				await pause(1_500);
				const end = await safe(tabs, [] as TabInfo[]);
				judge('G16', `at the end: that window has one "${title}" tab and no tmux tab, and the fake claude was asked to attach the row once`, end.filter((t) => t.title === title).length === 1 && !end.some((t) => t.title.startsWith('tmux:')) && attaches(e.calls, name) === 1, { tabs: end, attach_calls: allAttaches() });
			} finally {
				// The panels' layout is shared by the windows: left shown, as a fresh home has it. Then what this gate opened is closed.
				for (const label of [...opened].reverse()) {
					await safe(async () => {
						await switchTo(label);
						return setAgentsPanel(label, true);
					}, false);
					await safe(() => closeDoc(label), false);
				}
				await safe(async () => {
					await switchTo(MAIN);
					return setAgentsPanel(MAIN, true);
				}, false);
			}
		});

		// --- 試用での確認項目 2・3 を機械で(2026-12-11 由谷「機械で確認できるものが多くないですか？」) ---------------------

		it('G18: the window brought forward keeps its place and size; a new window opens 24 px down-right of the front window, whole on a screen', async function () {
			if (!usable) return this.skip();
			if (notReady('G18')) return;
			if (pid === null) return void environment('G18', 'the pid of the build under test was not found: the windows cannot be moved by AX');
			const screens = screensNow();
			if (screens === null) return void environment('G18', 'the screens could not be read (VELLIS_GATE_SPACES not set or the tool failed)');
			fact('G18', 'the screens (AX coordinates; visible = without the menu bar and the Dock)', { screens });

			// (1) A window that is open: put another document window in front, press the row, compare MAIN's frame.
			const others = (await docWindows()).filter((l) => l !== MAIN);
			if (others.length === 0) environment('G18', 'no other document window to put in front of main: the window brought forward was not compared');
			else {
				await docToFront('G18', others[0]!);
				const before = (await winStates([MAIN]))[MAIN]?.frame ?? null;
				await press('G18', R('p103-a-tmux'));
				judgeFront('G18', 'the window of ~/w/notes (main)', await waitFront(MAIN, 8_000), MAIN);
				await pause(1_000);
				const after = (await winStates([MAIN]))[MAIN]?.frame ?? null;
				judge('G18', 'the window brought forward kept its place and size (its frame before and after the press, ±2 pt)', sameFrame(before, after), { before, after });
				judge('G18', 'it is whole on one screen’s visible area', after !== null && onOneScreen(after, screens) !== null, { frame: after, screen: after ? onOneScreen(after, screens) : null });
			}

			// (2) A root without a window, the front document window where the user has it: one new window, cascaded.
			const openNew = async (what: string): Promise<{ label: string | null; front: Frame | null; frame: Frame | null }> => {
				if (win.b && (await docWindows()).includes(win.b)) must('G18', `setup (${what}): the window of ~/w/beta closed`, await closeDoc(win.b));
				await docToFront('G18', MAIN);
				const front = (await winStates([MAIN]))[MAIN]?.frame ?? null;
				const before = await docWindows();
				await press('G18', R('p103-b-tmux'));
				const label = await waitNewDoc(before);
				if (label) win.b = label;
				await pause(1_500);
				const frame = label ? ((await winStates([label]))[label]?.frame ?? null) : null;
				return { label, front, frame };
			};
			const n1 = await openNew('the front window where it is');
			must('G18', 'a new window appeared for ~/w/beta', n1.label !== null);
			judge('G18', 'the new window is 24 pt right of and below the front document window (cascade_from) and 1280 × 800 (tauri.conf.json)', n1.front !== null && n1.frame !== null && near(n1.frame.x, n1.front.x + 24) && near(n1.frame.y, n1.front.y + 24) && near(n1.frame.w, 1280) && near(n1.frame.h, 800), { front: n1.front, new_window: n1.frame });
			judge('G18', 'the new window is whole on one screen’s visible area', n1.frame !== null && onOneScreen(n1.frame, screens) !== null, { frame: n1.frame, screen: n1.frame ? onOneScreen(n1.frame, screens) : null });
			const agentsFrame = (await winStates([AGENTS]))[AGENTS]?.frame ?? null;
			fact('G18', 'which screen the Agents window and the new window are on', { agents: agentsFrame ? screenOf(agentsFrame, screens) : null, new_window: n1.frame ? screenOf(n1.frame, screens) : null });

			// (3) The front document window at the bottom-right corner of its screen: where does the new window go?
			const ms = n1.front ? screenOf(n1.front, screens) : null;
			const mainAx = axWinOf(await readFront(), MAIN);
			if (!ms || !mainAx || !n1.front) return void environment('G18', 'main’s screen or AX window was not found: the corner case was not run', { ms, mainAx });
			const vis = ms.visible;
			const corner = { x: vis.x + vis.w - n1.front.w - 8, y: vis.y + vis.h - n1.front.h - 8 };
			const moved = ax(['setframe', String(pid), String(mainAx.index), String(corner.x), String(corner.y)]);
			fact('G18', 'setup: main moved to 8 pt from the bottom-right corner of its screen’s visible area (axtool setframe)', { moved, corner });
			const n2 = await openNew('the front window at the bottom-right corner');
			judge('G18', 'with the front window at the bottom-right corner, the new window is still whole on one screen’s visible area', n2.frame !== null && onOneScreen(n2.frame, screens) !== null, { front: n2.front, new_window: n2.frame, visible: vis, overflow: n2.frame ? { right: n2.frame.x + n2.frame.w - (vis.x + vis.w), bottom: n2.frame.y + n2.frame.h - (vis.y + vis.h) } : null });
			const back = ax(['setframe', String(pid), String(axWinOf(await readFront(), MAIN)?.index ?? mainAx.index), String(n1.front.x), String(n1.front.y)]);
			fact('G18', 'main put back where it was', { back });
			fact('G18', 'screenshot after the corner case', { file: await inWindow(MAIN, () => shot('req103-g18-corner')) });
		});

		it('G17: a root window on another Space — the press brings that Space forward on its display', async function () {
			if (!usable) return this.skip();
			if (notReady('G17')) return;
			if (pid === null) return void environment('G17', 'the pid of the build under test was not found');
			const list0 = spacesList();
			if (list0 === null) return void environment('G17', 'the Spaces could not be read (VELLIS_GATE_SPACES not set or the tool failed)');
			fact('G17', 'the Spaces before (per display: the current one and the user Spaces)', { list: list0 });
			await docToFront('G17', MAIN);
			const mainNo = cgNumberOf((await winStates([MAIN]))[MAIN]?.frame ?? null);
			const mainSpaces = mainNo !== null ? spacesOf(mainNo) : null;
			const disp = mainSpaces && mainSpaces.length === 1 ? list0.find((d) => d.spaces.includes(mainSpaces[0]!)) : undefined;
			if (!disp || mainSpaces === null) return void environment('G17', 'main’s Space or its display was not found', { mainNo, mainSpaces });
			const sMain = mainSpaces[0]!;
			if (disp.spaces.length < 2) return void environment('G17', `main’s display has one Space: there is no other Space to go to (${disp.display})`, { disp });
			const idx = disp.spaces.indexOf(sMain);
			const dir: 'left' | 'right' = idx < disp.spaces.length - 1 ? 'right' : 'left';
			try {
				// The Agents window is closed, the display goes to the next Space, and the Agents window is opened there —
				// where the user would have it when pressing a row while working on another Space.
				await switchTo(AGENTS);
				await browser.closeWindow();
				agentsShown = false;
				current = MAIN;
				await browser.switchToWindow(MAIN);
				const gone = await waitFor(() => browser.getWindowHandles(), (h) => !h.includes(AGENTS), 10_000);
				must('G17', 'setup: the Agents window closed', gone.ok, { handles: gone.value });
				const sw = spacesSwitch(disp.display, dir);
				must('G17', `setup: main’s display moved one Space ${dir} (Control + ${dir === 'right' ? '→' : '←'}, Mission Control’s key)`, sw !== null && sw.moved && sw.before === sMain, { sw, sMain });
				const sOther = sw!.after;
				await switchTo(MAIN);
				must('G17', 'setup: the Agents window opened again', await openAgentsWindow('G17'));
				// A new Agents page: its recorder again, as S0 does (openAgentsWindow leaves the session on it).
				await installGateRecorder();
				await setIpcCapture(AGENTS_CAPTURE);
				await pause(1_500);
				const agentsFrame = (await winStates([AGENTS]))[AGENTS]?.frame ?? null;
				const cg = ax(['cgwins', String(pid)]) ?? [];
				// By its frame; else by the window name CG gives (`Agents`), when one window has it.
				const byName = cg.filter((r) => r.name === 'Agents');
				const agentsNo = cgNumberOf(agentsFrame) ?? (byName.length === 1 ? Number(byName[0]!.number) : null);
				const agentsSpaces = agentsNo !== null ? spacesOf(agentsNo) : null;
				const curNow = spacesList()?.find((d) => d.display === disp.display)?.current ?? null;
				fact('G17', 'setup: where the Agents window opened', { agentsFrame, agentsNo, agentsSpaces, display_current_now: curNow, sMain, sOther, cgwins: cg });
				must('G17', 'setup: the Agents window is not on main’s Space, and main’s display still shows the other Space', agentsSpaces !== null && !agentsSpaces.includes(sMain) && curNow === sOther, { agentsSpaces, curNow, sMain, sOther });
				const mainOnScreen = onscreenNumber(mainNo);
				judge('G17', 'before the press, main is not on screen (its Space is not shown)', mainOnScreen === false, { mainOnScreen });
				fact('G17', 'screenshot before the press (the Agents window on the other Space)', { file: await inWindow(AGENTS, () => shot('req103-g17-before')) });

				await press('G17', R('p103-a-tmux'));
				const moved = await waitFor(() => spacesList()?.find((d) => d.display === disp.display)?.current ?? null, (c) => c === sMain, 8_000, 300);
				judge('G17', 'main’s display shows main’s Space again after the press (the system went to that Space)', moved.ok, { sMain, sOther, current: moved.value });
				judgeFront('G17', 'the window of ~/w/notes (main)', await waitFront(MAIN, 8_000), MAIN);
				judge('G17', 'main is on screen after the press', onscreenNumber(mainNo) === true, { mainNo });
				fact('G17', 'screenshot after the press', { file: await inWindow(MAIN, () => shot('req103-g17-after')) });
			} finally {
				// Every display back to the Space it showed before the gate.
				for (const d0 of list0) {
					for (let i = 0; i < 10; i++) {
						const now = spacesList()?.find((d) => d.display === d0.display)?.current;
						if (now === undefined || now === d0.current) break;
						const a = d0.spaces.indexOf(d0.current), b = d0.spaces.indexOf(now);
						if (a < 0 || b < 0) break;
						spacesSwitch(d0.display, a > b ? 'right' : 'left');
					}
				}
				fact('G17', 'the Spaces after the gate (put back)', { list: spacesList(), before: list0.map((d) => ({ display: d.display, current: d.current })) });
			}
		});
	} else {
		it('G9 (before any press, ssh): a remote row says Show <root> when ssh://<host><root> has a window, Open <root> in Vellis when not', async function () {
			if (!usable) return this.skip();
			if (notReady('G9')) return;
			await judgeHints(
				'G9',
				'before any press (only the first window, ssh://<host><sshd>/root)',
				{ 'r-main': openHint('product-vellis'), 'r-wt': openHint('product-vellis'), 'r103-root': showHint(path.basename(exs!.ssh_root)), 'r-x': openHint('x'), 'r-nocwd': null },
				20_000,
			);
		});

		it('G7: a remote row opens one window on ssh://<host><root>; a second row of the root brings it forward; no session is shown', async function () {
			if (!usable) return this.skip();
			if (notReady('G7')) return;
			const e = exs!;
			const want = `ssh://${SSH_ALIAS}${e.product_vellis}`;
			const row = R('r-wt');
			const before = await docWindows();
			const p = await press('G7', row);
			judge('G7', 'agents_open_root answered opened (no window of that ssh root)', actionOf(p.answer) === 'opened', { how: p.how, answer: p.answer });
			const label = await waitNewDoc(before, 30_000);
			must('G7', 'a new document window appeared', label !== null, { before, after: await docWindows() });
			win.r = label!;
			await switchTo(win.r);
			// A session would show right after the window's start: watched from the moment it is there.
			const quiet = await watchNotice(12_000, false);
			const entry = (await listWindows()).find((w) => w.label === label);
			judge('G7', `it was opened on ssh://<host><the root’s absolute path> (${want}; the repository, though the row’s cwd is its worktree) and with no file`, !!entry && trimSlash(entry.root ?? '') === want && (entry.initialPath ?? null) === null, { entry, want });
			judgeFront('G7', 'the new window of the remote root', await waitFront(win.r, 10_000), win.r);
			await switchTo(win.r);
			const names = await waitFor(() => safe(explorerNames, [] as string[]), (l) => l.includes('README.md'), 60_000, 500);
			judge('G7', 'the window shows the remote root (its Explorer lists README.md of the repository, read over the disposable sshd)', names.ok, { names: names.value });
			const list = await safe(tabs, [] as TabInfo[]);
			judge('G7', 'no session is shown: no tmux tab, no claude-attach tab and no line in the Agents panel (12 s from the window’s start)', !quiet.seen && quiet.sessionTabs.length === 0 && !list.some(isSessionTab), { ...quiet, tabs: list });
			judge('G7', '...and the fake claude was asked for no attach', calls(e.calls).filter((c) => c.startsWith('attach')).length === 0, { calls: calls(e.calls).filter((c) => !c.startsWith('agents') && c !== '--version') });
			await judgeCount('G7', 'exactly one document window was added', before, 1);
			await judgeHints('G9', 'after the press opened the window', { 'r-wt': showHint('product-vellis'), 'r-main': showHint('product-vellis') }, 20_000);
			judgeIpc(row, await ipcSince(p.mark), 'root');
			fact('G7', 'screenshot of the new window', { file: await inWindow(win.r, () => shot('req103-g7-remote-root')) });

			// A second row of the same root (main put in front first): nothing is added, that window comes forward.
			await docToFront('G7', MAIN);
			const now = await docWindows();
			const row2 = R('r-main');
			const p2 = await press('G7', row2);
			judge('G7', 'another row of the same remote root: agents_open_root answered focused', actionOf(p2.answer) === 'focused', { answer: p2.answer });
			judgeFront('G7', 'another row of the same remote root: its window', await waitFront(win.r, 8_000), win.r);
			await switchTo(win.r);
			const quiet2 = await watchNotice(6_000, false);
			judge('G7', '...no session is shown there (no tab, no line; 6 s)', !quiet2.seen && quiet2.sessionTabs.length === 0, { ...quiet2 });
			await judgeCount('G7', '...and no document window was added', now, 0);
			judgeIpc(row2, await ipcSince(p2.mark), 'root');

			// The row whose root is the first window's: main comes forward (the remote root's window is in front now).
			const row3 = R('r103-root');
			const p3 = await press('G7', row3);
			judge('G7', 'the row of the first window’s ssh root: agents_open_root answered focused', actionOf(p3.answer) === 'focused', { answer: p3.answer });
			const fr3 = await waitFront(MAIN, 8_000);
			judgeFront('G7', 'the row of the first window’s ssh root: the first window (main)', fr3, MAIN);
			judge('G7', '...and the other remote root’s window is not the front one any more', !verdictFor(fr3.value, win.r).front, frontBrief(fr3.value, win.r));
			await switchTo(MAIN);
			const quiet3 = await watchNotice(6_000, false);
			judge('G7', '...no session is shown in main (no tab, no line; 6 s)', !quiet3.seen && quiet3.sessionTabs.length === 0, { ...quiet3 });
			await judgeCount('G7', '...and no document window was added', now, 0);
			judgeIpc(row3, await ipcSince(p3.mark), 'root');
		});

		it('G8 (ssh): a remote row without a root — no window is added, none comes forward, it is only read', async function () {
			if (!usable) return this.skip();
			if (notReady('G8')) return;
			const row = R('r-nocwd');
			const before = await docWindows();
			await agentsToFront('G8');
			const f0 = await readFront();
			const p = await press('G8', row, { openRoot: false });
			await pause(3_000);
			const f1 = await readFront();
			judge('G8', 'no document window was added', sameList(before, await docWindows()), { before, after: await docWindows() });
			const brief = (f: Front) => ({ main: f.ax.filter((w) => w.main).map((w) => w.title), key: Object.entries(f.states).filter(([, s]) => s.focused === true).map(([l]) => l) });
			judge('G8', 'no window came forward: the app’s main window and key window are the ones before the press', canon(brief(f0)) === canon(brief(f1)), { before: frontBrief(f0, AGENTS), after: frontBrief(f1, AGENTS) });
			judgeIpc(row, await ipcSince(p.mark), 'noroot');
		});

		it('G9 (a window closed, ssh): the remote rows say Open <root> in Vellis again', async function () {
			if (!usable) return this.skip();
			if (notReady('G9')) return;
			if (!win.r) {
				environment('G9', 'the window of the remote root was never opened (G7), so closing it was not set up');
				return;
			}
			const closed = await closeDoc(win.r);
			delete win.r;
			must('G9', 'setup: the window of the remote root is closed (webdriver’s close)', closed);
			await judgeHints('G9', 'after the window was closed and the list came again', { 'r-wt': openHint('product-vellis'), 'r-main': openHint('product-vellis'), 'r103-root': showHint(path.basename(exs!.ssh_root)) }, 30_000);
		});
	}

	it('G13: only the Agents window may ask; a key that is not a row — a path, a URI — opens nothing', async function () {
		if (!usable) return this.skip();
		if (notReady('G13')) return;
		// The key of a row whose root already has a window: even let through, nothing new would open.
		const realKey = R(SSH ? 'r103-root' : 'p103-a-other').key;
		// A folder of the fixtures no window was ever opened on: as a key it must not be read as a root.
		const folder = SSH ? path.join(exs!.home, 'w', 'office') : path.join(exm!.home, 'w', 'office');
		/**
		 * The document windows, what each was opened on (by label) and the root each SHOWS now (its status bar's; a
		 * window that cannot be read shows null); `unread` when the windows could not be read — the judgements on them
		 * then fail.
		 */
		const readWindows = async (): Promise<{ handles: string[]; roots: { label: string; root: string | null }[]; shown: Record<string, string | null>; unread: string | null }> => {
			try {
				const handles = await docWindows();
				const roots = (await listWindows()).map((w) => ({ label: w.label, root: w.root }));
				const shown: Record<string, string | null> = {};
				for (const h of handles) shown[h] = await safe(() => inWindow(h, rootShownNow), null);
				return { handles, roots, shown, unread: null };
			} catch (e) {
				return { handles: [], roots: [], shown: {}, unread: String(e) };
			}
		};
		const before = await readWindows();
		// Every ask below goes through `askFrom`: asked once, and an answer, a rejection or webdriver's error all come
		// back as data — a check that fails is judged and the ones after it still run.
		const fromDoc = await askFrom<unknown>(MAIN, 'agents_open_root', { key: realKey });
		judge('G13', `agents_open_root asked from a document window (with a real row’s key) is refused, in the words of the check of the caller ("… ${NOT_THE_AGENTS_WINDOW}")`, refusedWith(fromDoc, NOT_THE_AGENTS_WINDOW), { answer: fromDoc, expected: NOT_THE_AGENTS_WINDOW });
		const fromDoc2 = await askFrom<unknown>(MAIN, 'agents_root_windows');
		judge('G13', `agents_root_windows asked from a document window is refused, in the words of the check of the caller ("… ${NOT_THE_AGENTS_WINDOW}")`, refusedWith(fromDoc2, NOT_THE_AGENTS_WINDOW), { answer: fromDoc2, expected: NOT_THE_AGENTS_WINDOW });
		const fromAgents = await askFrom<unknown>(AGENTS, 'agent_root_pending');
		judge('G13', `agent_root_pending (a document window’s command) asked from the Agents window is refused, in the words of the gate in front of the commands ("${notAllowedHere('agent_root_pending')}")`, refusedWith(fromAgents, notAllowedHere('agent_root_pending')), { answer: fromAgents, expected: notAllowedHere('agent_root_pending') });
		fact('G13', 'the three refusals as they came (the text, and whether it came as the page’s rejection or as webdriver’s error)', {
			agents_open_root_from_main: { text: fromDoc.rejected ?? fromDoc.thrown, came_as: cameAs(fromDoc) },
			agents_root_windows_from_main: { text: fromDoc2.rejected ?? fromDoc2.thrown, came_as: cameAs(fromDoc2) },
			agent_root_pending_from_agents: { text: fromAgents.rejected ?? fromAgents.thrown, came_as: cameAs(fromAgents) },
		});
		const keys = ['pid:999999999', 'session:no-such-session-103', `file://${folder}`, folder, `ssh://${SSH_ALIAS}${folder}`, ''];
		const answers: { key: string; ok: boolean; action: unknown; rejected: string | null; thrown: string | null }[] = [];
		for (const key of keys) {
			const r = await askFrom<{ action?: unknown }>(AGENTS, 'agents_open_root', { key });
			answers.push({ key, ok: r.ok, action: r.value?.action ?? null, rejected: r.rejected, thrown: r.thrown });
		}
		const smuggled = await askFrom<{ action?: unknown }>(AGENTS, 'agents_open_root', { key: 'pid:999999999', root: `file://${folder}`, path: folder });
		await pause(4_000);
		judge('G13', 'a key that is not a row (an unknown pid, an unknown session, a file:// URI, a path, an ssh:// URI, the empty text) answers nothing', answers.every((a) => a.ok && a.action === 'nothing'), { answers });
		judge('G13', 'a root or a path sent beside the key is not read (an unknown key with root / path arguments answers nothing)', smuggled.ok && smuggled.value?.action === 'nothing', { answer: smuggled });
		const after = await readWindows();
		judge(
			'G13',
			'none of them opened a window or changed a window’s root',
			before.unread === null && after.unread === null && sameList(before.handles, after.handles) && canon(before.roots) === canon(after.roots) && !after.roots.some((w) => (w.root ?? '').includes('/w/office')),
			{ before: before.roots, after: after.roots, handles_before: before.handles, handles_after: after.handles, unread: before.unread ?? after.unread },
		);
		// What a window was opened on does not change when its root is switched: the root each window shows NOW is compared too.
		const firstShown = before.shown[MAIN] ?? null;
		judge(
			'G13',
			'...and no window shows another root than before (the root in each window’s status bar, before and after; the first window’s was read)',
			before.unread === null && after.unread === null && firstShown !== null && canon(before.shown) === canon(after.shown) && !Object.values(after.shown).some((r) => (r ?? '').includes('/w/office')),
			{ before: before.shown, after: after.shown, unread: before.unread ?? after.unread },
		);
	});

	it('verdict: every judgement passed and no gate was stopped by the environment', () => {
		fact('verdict', fails.length === 0 && environments.length === 0 ? 'all judgements passed' : `${fails.length} failure(s), ${environments.length} environment stop(s)`, { fails, environments });
		report(REPORT, { gate: 'count', variant: VARIANT, judgements: judged, passed, failed: judged - passed, facts, environments: environments.length });
		if (fails.length > 0 || environments.length > 0) {
			throw new Error(`req103 gate (${VARIANT}): ${fails.length} failure(s), ${environments.length} environment stop(s):\n${[...fails, ...environments].join('\n')}`);
		}
	});
});
