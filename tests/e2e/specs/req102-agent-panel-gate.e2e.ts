import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	emitEvent,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件102 (the Agents panel) — the device gate, against the live webviews of a webdriver build on a real screen
 * (docs/requirements/req-102.md 契約1〜11; AC-102-1・2・4・7〜9・11・12 as the device sees them). No operator and no
 * real input: rows and buttons are pressed by webdriver, the menu events are emitted as the native items emit them,
 * the File menu is read by AX (`axtool menudetail`, the pid of the build under test only), and tmux is read on the
 * gate's own throwaway server. Nothing of the user's is brought to the front.
 *
 * 要件111 ステージ1 (2026-12-18, 仕様の変更に合わせる; docs/requirements/req-111.md 契約1〜7・11・17; AC-111-1・2・4・6・11):
 * the Agents panel and the tmux panel are ONE Sessions panel (`sessions`, heading SESSIONS, on the right by default;
 * View ▸ Panels ▸ Sessions). A tmux session is one row (`tmux-row-<session id>`: its kind's mark and word, its name,
 * the name of the agent it holds, the agent's state, its folder); the one agent of a session's panes is in that row and
 * has no row of its own; an agent outside tmux is one row (`agents-row-<key>`) as before. The rows: the waiting ones
 * first, then the newest last activity. File ▸ New Session… (Control + Shift + T) and "+" open the Claude Code / Codex /
 * Terminal menu; a choice makes the session with its default name (no name is asked) and opens it in a tab titled
 * with the session's name only. What 要件111 changed in each gate is written at the gate.
 *
 * Fixtures (run-gate-spec.sh req102: the preparation of `req94s2b main`, then scripts/gate-device/req102-fixtures.sh;
 * the paths, pids and panes are in `<home>/.req102/expect.json`): the window's root `~/w/notes`; a fake `claude` in
 * the throwaway home's ~/.local/bin whose `claude agents --json` lists
 *   p102-tmux    a process in a pane of the tmux session `notes` (cwd <root>/src, busy)   → in the row of `notes`, ● Working
 *   p102-bg      no pid, background, cwd <root>, waiting for a permission prompt         → ◆ Needs permission · Background
 *   p102-other   a `sleep` whose parent is launchd (cwd <root>/docs, idle)               → ○ Idle · Other
 *   and four rows that must NOT be in the panel: `~/w/notes-other` (a sibling whose name starts with the root's),
 *   `~/w/office`, `<root>/out-link` (a link inside the root to office: outside for real) and one without a cwd;
 * a fake Codex in the tmux session `codexwork` (argv[0] `codex`, a tty, cwd <root>/cx) printing OSC 7501
 * `state=working:app=codex` every 2 s (→ in the row of `codexwork`), and two `codex` processes that are not sessions
 * (周回0 の 5): one with a tty whose first word after the option `-c` and its value is the subcommand `exec` (argv
 * `codex -c <loop> exec`, <root>/cx-exec, in a second window of `codexwork`), one without a tty (<root>/cx-daemon).
 * (2026-12-10 直し 1: `codex 1800` is a prompt, so a session.)
 *
 * The user's environment: the app's tmux client and this spec use ONLY the throwaway server (TMUX_TMPDIR =
 * /private/tmp/v102.XXXXXX/tmux; every tmux command here is `tmux -S <that socket>` and refuses any other); TMUX /
 * TMUX_PANE are dropped by run-gate-spec.sh. No real claude / codex runs (the app's PATH holds no folder with one and
 * its login shell finds none; the panes find the fakes first — both checked before the app starts). ~/.claude,
 * ~/.codex, ~/.config/vellis/settings.json and ~/.ssh are the throwaway home's. No site is reached.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req102-report.jsonl`; `pass` true / false, a
 * line without `pass` is a fact, `environment` = the environment stopped that gate — never green):
 *   P1  契約1・要件111 契約1: by default the right side area shows the SESSIONS panel, open (not folded), its heading
 *       `SESSIONS`; there is no AGENTS panel and no TMUX panel in either side area; it is not in the left side area.
 *       (Before 要件111: the AGENTS panel above the TMUX panel.)
 *   P2  契約4・6・要件111 契約2・4・5: the panel lists exactly 4 rows — the rows of the tmux sessions `notes` and
 *       `codexwork` (each holding its one agent: no row of the agent's own, no child row) and the rows of p102-bg and
 *       p102-other —, none of the rows outside the root. Each agent's state (`<symbol> <label>`, the symbol and the
 *       label in the state's colour token of #986, read by getComputedStyle against a probe of the tokens); the kind's
 *       mark and word; `notes`: its name, the agent's name p102-tmux, Claude Code, folder `.` (its front pane, in the
 *       root), ● Working; p102-bg / p102-other: name, Claude Code, folder (`.` for the root), place (`Background`,
 *       `Other`). The order: the waiting rows first, then the newest last activity (a tmux session's `activity` from
 *       tmux_list, an agent's start from agent_panel_list — the answers the page drew). (Before 要件111: one row per
 *       agent — the agent in `notes` a row of its own with the place `tmux: notes` —, in rank() order.)
 *   P3  契約5・要件111 契約2・3: the row of `codexwork` — kind Codex, the agent's name `codex`, folder `cx`; `● Working`
 *       within 45 s (the relay picked the 7501 up: the pane's `#{pane_pipe}` is 1 on the throwaway server); before
 *       that, if seen, `? Unknown`; the two `codex` processes that are not sessions have no row and make no child row.
 *       (Before 要件111: the Codex agent's own row, name `codex`, place `tmux: codexwork`.)
 *   P4  要件111 契約7・AC-111-6: File ▸ "New Session…" right after "Duplicate Window", enabled, Control + Shift + T
 *       (AXMenuItemCmdChar T, modifiers 13 = Shift + Control, no Command), and none of New Terminal Tab, New tmux
 *       Session, New Agent Session… — AX; with the panel hidden (View ▸ Panels ▸ Sessions = `menu_toggle_panel`
 *       "sessions"), File ▸ New Session… (`menu_new_session`) shows it again in the right side area and opens the kind
 *       menu (Claude Code / Codex / Terminal). (Before: File ▸ New Agent Session… after New tmux Session, Control +
 *       Shift + A, the menu Claude Code / Codex.)
 *   P5  契約7 の 4: a press on the Other row opens nothing (no tab, no tmux client, no attach) and shows
 *       `Running in Other — it can't be shown here.`, which goes within a few seconds
 *   P6  要件111 契約2 の 1・11・要件95 契約6: a press on the row of `notes` opens that session in a tab titled `notes`
 *       (its name only) in front — the page asks no agent_panel_open, it opens the session (tmux_open for `notes`,
 *       not detaching others) —, the app's tmux client is attached to `notes` on the throwaway server, and the row says
 *       `● here` (要件95 契約4 の 3). Which of the session's windows and panes is active is recorded, not judged.
 *       (Before 要件111: a press on the agent's own row, answered by agent_panel_open with the session; the agent's
 *       window and pane were selected — a session with one agent has no such row any more.)
 *   P7  契約7 の 3・8: a press on the Background row makes a `claude: p102-bg` tab in front and the fake `claude` gets
 *       `attach p102-bg`; pressed again (another tab in front) no new tab and no second attach — that tab comes to
 *       the front
 *   P8  要件111 契約7・17・AC-111-6: "+" → Claude Code / Codex / Terminal (all enabled) → Claude Code: no name is asked
 *       (no text input in the panel); the page sends tmux_new_session with an empty name and the kind only
 *       ({ name: "", launch: "claude" }; never agent_panel_new_session) and Rust answers the default name `notes-2`
 *       (`notes` is taken); the throwaway server has `notes-2` in the root; a `notes-2` tab is in front, right of the
 *       tab that was in front (or that empty tab used); the app's client is attached; the fake `claude` started in
 *       that pane in the root, named `notes-2` (send-keys: `claude --name "$VELLIS_CLAUDE_NAME"`, 要件113 の作り方); the
 *       panel has the row of `notes-2`. (Before: Claude Code / Codex, the name
 *       field with `notes-2`, Enter, agent_panel_new_session { kind, name }, a `tmux: notes-2` tab.)
 *   P9  契約5 の 5: the Agents window (Window ▸ Agents) shows the Codex row with the kind `Codex` (the Claude rows
 *       without a kind)
 *   the last `it` fails when any judgement failed or any gate was stopped by the environment
 *
 * Build and run (from the repository root; no screen lock; the terminal needs the Accessibility permission for P4's
 * AX reading of the File menu — without it P4's AX part is `environment`, never green):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate102          # outside src-tauri/target, not named vellis (lib.sh)
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   export VELLIS_GATE_BIN=<out>/vellis-gate102 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out>
 *   scripts/gate-device/run-gate-spec.sh req102
 *   (afterwards delete ~/Library/Preferences/vellis-gate102.plist — lib.sh)
 * (tauri-webdriver on PATH: `cargo install tauri-webdriver`.) Runs only under that script (VELLIS_GATE_DEVICE=1);
 * self-skipping otherwise. Not run on a device when written (2026-12-10; rewritten for 要件111 2026-12-18): the red /
 * green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ102_HOME ?? '';
const BASE = process.env.VELLIS_GATE_REQ102_BASE ?? '';
const REPORT = 'req102-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';

const AGENTS_LABEL = 'agents';
const pause = (ms: number) => browser.pause(ms);

/** The words of the product (req-102.md; Rust agent_panel::cannot_show_message). */
const OTHER_NOTICE = "Running in Other \u2014 it can't be shown here.";
/** 要件111 契約1: the one panel (its id, its heading). */
const SESSIONS_PANEL = 'sessions';
const SESSIONS_HEADING = 'SESSIONS';
/** 要件111 契約7: File ▸ New Session… (the event its item emits; src-tauri/src/menu.rs MENU_NEW_SESSION_EVENT). */
const MENU_NEW_SESSION_EVENT = 'menu_new_session';
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
const NEW_SESSION_TITLE = 'New Session…';
const DUPLICATE_WINDOW_TITLE = 'Duplicate Window';
/** The title of an empty tab (P8: a new session may take the empty tab in front). */
const EMPTY_TAB_TITLE = 'New Tab';
/** 要件111 契約7 (e): the File items that are gone (judged absent). */
const GONE_FILE_TITLES = ['New Terminal Tab', 'New tmux Session', 'New Agent Session…'];
/** AXMenuItemCmdModifiers: 1 = Shift, 4 = Control, 8 = no Command. Control + Shift + T → 13. */
const CTRL_SHIFT_NO_COMMAND = 13;
/** 要件111 契約7: the kind menu of New Session… and "+", in this order (claude / codex enabled: the fakes are found). */
const KIND_MENU = [
	{ text: 'Claude Code', enabled: true },
	{ text: 'Codex', enabled: true },
	{ text: 'Terminal', enabled: true },
];
const CAPTURE = ['agent_panel_open', 'agent_panel_new_session', 'tmux_open', 'tmux_new_session', 'claude_attach_open'];
/** P2's order: the two lists the page drew from (captured only while the order is judged). */
const ORDER_CAPTURE = [...CAPTURE, 'tmux_list', 'agent_panel_list'];

/** The colour token of each state (#986; the expected values, not read from the implementation). */
type TokenName = 'warning' | 'success' | 'accent' | 'danger' | 'secondary';
const TOKEN_VAR: Readonly<Record<TokenName, string>> = {
	warning: '--color-warning-text',
	success: '--color-success-text',
	accent: '--color-accent-text',
	danger: '--color-danger-text',
	secondary: '--color-text-secondary',
};
/** rank() of 要件94 by the state's label (rank 0 = waiting: 要件111 契約5 puts these rows first). */
const RANK_OF_LABEL: Readonly<Record<string, number>> = {
	'Needs permission': 0,
	'Needs an answer': 0,
	'Sign-in required': 0,
	'Needs you': 0,
	Working: 1,
	Done: 2,
	Error: 2,
	Idle: 3,
	Unknown: 4,
};

/** rank() of a row's state text (`<symbol> <label>[ <detail>]`); 9 for a label it does not know. */
function rankOf(status: string): number {
	const rest = status.replace(/^\S+\s+/, '');
	const label = Object.keys(RANK_OF_LABEL).find((l) => rest === l || rest.startsWith(`${l} `));
	return label === undefined ? 9 : RANK_OF_LABEL[label]!;
}

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, item, pass, variant: VARIANT, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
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

// --- the fixtures --------------------------------------------------------------------------------

interface Expect {
	home: string;
	root: string;
	sibling: string;
	office: string;
	out_link: string;
	tmux_bin: string;
	tmux_tmpdir: string;
	socket: string;
	claude: string;
	codex: string;
	calls: string;
	tmux: { session: string; agent_window: string; agent_pane: string; codex_session: string; codex_pane: string; default_new_name: string };
	pids: { tmux_claude: number; other: number; codex: number; codex_exec: number; codex_daemon: number };
}
function readExpect(): Expect {
	return JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req102', 'expect.json'), 'utf8')) as Expect;
}

/** An agent's row outside tmux (要件111 契約2 の 2: one agent, one row; keys from the fixtures). */
interface WantAgentRow {
	key: string;
	name: string;
	kind: 'Claude Code' | 'Codex';
	folder: string;
	place: string;
	/** `<symbol> <label>`. */
	status: string;
	token: TokenName;
}
/** A tmux session's row (要件111 契約2 の 1: one session, one row, holding the agent of its pane). */
interface WantSessionRow {
	session: string;
	/** The key of the agent the session holds (it has no row of its own). */
	agentKey: string;
	agentName: string;
	kind: 'Claude Code' | 'Codex';
	/** The folder of the session's front pane, relative to the root (要件95 契約4). */
	folder: string;
	/** `<symbol> <label>`; for the Codex session before the relay's first record also `? Unknown` (P3). */
	status: string;
	token: TokenName;
}
function wantRows(ex: Expect): { bg: WantAgentRow; other: WantAgentRow; notes: WantSessionRow; codex: WantSessionRow } {
	return {
		bg: { key: 'session:p102-bg', name: 'p102-bg', kind: 'Claude Code', folder: '.', place: 'Background', status: '◆ Needs permission', token: 'warning' },
		other: { key: `pid:${ex.pids.other}`, name: 'p102-other', kind: 'Claude Code', folder: 'docs', place: 'Other', status: '○ Idle', token: 'secondary' },
		notes: { session: ex.tmux.session, agentKey: `pid:${ex.pids.tmux_claude}`, agentName: 'p102-tmux', kind: 'Claude Code', folder: '.', status: '● Working', token: 'success' },
		codex: { session: ex.tmux.codex_session, agentKey: `pid:${ex.pids.codex}`, agentName: 'codex', kind: 'Codex', folder: 'cx', status: '● Working', token: 'success' },
	};
}
const OUTSIDE_NAMES = ['p102-sibling', 'p102-office', 'p102-outlink', 'p102-nocwd'];

/** The fake claude's calls (`<ts> local <args>`), as the text after `local `. */
function calls(ex: Expect): string[] {
	try {
		return fs
			.readFileSync(ex.calls, 'utf8')
			.split('\n')
			.filter(Boolean)
			.map((l) => l.split(' ').slice(2).join(' '));
	} catch {
		return [];
	}
}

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
const activeOfAgent = (ex: Expect) => tmuxOr(ex, ['display-message', '-p', '-t', ex.tmux.agent_pane, '#{window_active} #{pane_active}']);

// --- the app's pid and AX ----------------------------------------------------------------------

function axEnv(): NodeJS.ProcessEnv {
	return { ...process.env, AXTOOL_EXPECT_EXE: bin };
}
/** The app (not the relays the app started on the throwaway tmux: `<bin> --agents-tmux-relay`). */
function appPid(): number | null {
	if (!axtool || !bin) return null;
	try {
		const pids = execFileSync(axtool, ['pids-of-exe', bin], { encoding: 'utf8', env: axEnv(), timeout: 30_000 })
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => (JSON.parse(l) as { pid: number }).pid);
		const apps = pids.filter((p) => {
			try {
				return !execFileSync('ps', ['-p', String(p), '-o', 'args='], { encoding: 'utf8', timeout: 10_000 }).includes('--agents-tmux-relay');
			} catch {
				return false;
			}
		});
		return apps.length === 1 ? apps[0]! : null;
	} catch {
		return null;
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
interface MenuItemFacts {
	title: string;
	enabled: boolean;
	cmd_char: string;
	cmd_modifiers: number;
	separator: boolean;
	submenu: boolean;
	mark?: string;
}
function menuDetail(pid: number, menu: string): { items: MenuItemFacts[] | null; error: string | null } {
	try {
		const out = execFileSync(axtool, ['menudetail', String(pid), menu], { encoding: 'utf8', env: axEnv(), timeout: 30_000 });
		return {
			items: out
				.trim()
				.split('\n')
				.filter(Boolean)
				.map((line) => JSON.parse(line) as MenuItemFacts),
			error: null,
		};
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		return { items: null, error: err.stderr?.trim() || err.message || String(e) };
	}
}

// --- the page: tabs, panels, the Sessions panel ---------------------------------------------------------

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
async function activateTab(id: string): Promise<boolean> {
	await browser.execute((tid) => {
		document.querySelector<HTMLElement>(`.tab-strip .tab[data-tab-id="${tid}"]`)?.click();
	}, id);
	return (await waitFor(tabs, (list) => frontTab(list)?.id === id, 5_000)).ok;
}

interface SideFacts {
	side: string;
	panels: { id: string; title: string; expanded: string | null; top: number }[];
}
async function readSides(): Promise<SideFacts[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('aside.sidebar[data-side]')).map((aside) => ({
			side: aside.dataset.side ?? '',
			panels: Array.from(aside.querySelectorAll<HTMLElement>('section.panel-section[data-panel]')).map((s) => {
				const header = s.querySelector<HTMLElement>('[data-testid^="panel-header-"]');
				return {
					id: s.dataset.panel ?? '',
					title: (header?.querySelector('.panel-title')?.textContent ?? '').trim(),
					expanded: header?.getAttribute('aria-expanded') ?? null,
					top: s.getBoundingClientRect().top,
				};
			}),
		})),
	);
}

/** One row of the Sessions panel (要件111 契約2・4), as the page shows it. */
interface PanelRow {
	testid: string;
	/** `tmux`: a tmux session's row (`tmux-row-<session id>`); `agent`: an agent's row (`agents-row-<key>`). */
	type: 'tmux' | 'agent';
	/** A child row (`.session-child`: one agent of a session that runs two or more). */
	child: boolean;
	/** An agent's row: its key; a tmux session's row: `tmux:<session id>`. */
	key: string;
	/** The state (`<symbol> <label>[ <detail>]`); null when the row shows none (a Terminal session). */
	status: string | null;
	statusColor: string | null;
	symbolColor: string | null;
	/** A tmux session's row: the session's name; an agent's row: the agent's name. */
	name: string;
	/** A tmux session's row: the name of the agent it holds (null when none is shown). */
	agentName: string | null;
	/** The kind's mark and word (要件111 契約4). */
	kindMark: string;
	kind: string;
	folder: string;
	/** An agent's row: its place (`Background`, `Other`…); null on a tmux session's row. */
	place: string | null;
	/** A tmux session's row: here / elsewhere (`● here`), null when it shows none. */
	opened: string | null;
	subagents: string | null;
}
interface PanelFacts {
	present: boolean;
	side: string | null;
	rows: PanelRow[];
	empty: string | null;
	notice: string | null;
	clickNotice: string | null;
	failure: string | null;
	tmuxError: string | null;
	tmuxNotice: string | null;
	plusDisabled: boolean | null;
	launchMenu: { text: string; enabled: boolean }[] | null;
	/** A text input in the panel (要件111 (f): no name is asked; only Rename Session… makes one). */
	textInput: boolean;
}
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
async function readPanel(): Promise<PanelFacts> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const section = document.querySelector('[data-testid="panel-sessions"]');
		const panel = section?.querySelector('.sessions-panel') ?? null;
		const text = (sel: string) => {
			const el = panel?.querySelector(sel);
			return el ? collapse(el.textContent) : null;
		};
		const rows = panel
			? Array.from(panel.querySelectorAll<HTMLElement>('.session-row[data-testid^="tmux-row-"], .session-row[data-testid^="agents-row-"]')).map((b) => {
					const testid = b.getAttribute('data-testid') ?? '';
					const tmux = testid.startsWith('tmux-row-');
					const status = b.querySelector<HTMLElement>(tmux ? '[data-testid^="session-status-"]' : '[data-testid^="agents-status-"]');
					const symbol = status?.querySelector<HTMLElement>('span') ?? null;
					const kindEl = b.querySelector('[data-testid^="session-kind-"]');
					const kindMark = collapse(kindEl?.querySelector('.session-kind-mark')?.textContent);
					const kindAll = collapse(kindEl?.textContent);
					const opt = (sel: string) => {
						const el = b.querySelector(sel);
						return el ? collapse(el.textContent) : null;
					};
					return {
						testid,
						type: (tmux ? 'tmux' : 'agent') as 'tmux' | 'agent',
						child: b.classList.contains('session-child'),
						key: tmux ? `tmux:${testid.replace(/^tmux-row-/, '')}` : testid.replace(/^agents-row-/, ''),
						status: status ? collapse(status.textContent) : null,
						statusColor: status ? getComputedStyle(status).color : null,
						symbolColor: symbol ? getComputedStyle(symbol).color : null,
						name: collapse(b.querySelector(tmux ? '.tmux-row-name' : '.agents-row-name')?.textContent),
						agentName: opt('.session-agent-name'),
						kindMark,
						kind: kindMark !== '' && kindAll.startsWith(kindMark) ? kindAll.slice(kindMark.length).trim() : kindAll,
						folder: collapse(b.querySelector(tmux ? '.tmux-row-folder' : '.agents-row-folder')?.textContent),
						place: opt('.agents-row-place'),
						opened: opt('.tmux-row-opened'),
						subagents: opt('.agents-row-subagents'),
					};
				})
			: [];
		const menu = panel?.querySelector('.sessions-menu-launch[role="menu"]');
		const plus = panel?.querySelector<HTMLButtonElement>('[data-testid="sessions-new"]') ?? null;
		return {
			present: panel !== null,
			side: section?.closest<HTMLElement>('aside.sidebar')?.dataset.side ?? null,
			rows,
			empty: text('[data-testid="sessions-empty"]'),
			notice: text('[data-testid="agents-notice"]'),
			clickNotice: text('[data-testid="agents-click-notice"]'),
			failure: text('[data-testid="agents-failure"]'),
			tmuxError: text('[data-testid="tmux-error"]'),
			tmuxNotice: text('[data-testid="tmux-notice"]'),
			plusDisabled: plus ? plus.disabled : null,
			launchMenu: menu
				? Array.from(menu.querySelectorAll<HTMLButtonElement>('button.sessions-menu-item[role="menuitem"]')).map((b) => ({ text: collapse(b.textContent), enabled: !b.disabled }))
				: null,
			textInput: panel?.querySelector('input[type="text"]') != null,
		};
	});
}
const sessionRowOf = (p: PanelFacts, session: string) => p.rows.find((r) => r.type === 'tmux' && r.name === session);
const agentRowOf = (p: PanelFacts, key: string) => p.rows.find((r) => r.type === 'agent' && r.key === key);

/** The 5 status tokens as computed in the panel (a probe; the fallback rgb(1, 2, 3) marks a token not defined). */
async function readTokens(): Promise<Record<TokenName, string> & { undefinedNames: string[] }> {
	return browser.execute((vars: Record<string, string>) => {
		const host = document.querySelector('[data-testid="panel-sessions"] .sessions-panel') ?? document.body;
		const probe = document.createElement('span');
		probe.textContent = 'probe';
		host.appendChild(probe);
		const FALLBACK = 'rgb(1, 2, 3)';
		const out: Record<string, unknown> = {};
		const undefinedNames: string[] = [];
		for (const [name, v] of Object.entries(vars)) {
			probe.style.setProperty('color', `var(${v}, ${FALLBACK})`);
			const c = getComputedStyle(probe).color;
			if (c === FALLBACK) undefinedNames.push(v);
			out[name] = c;
		}
		probe.remove();
		out.undefinedNames = undefinedNames;
		return out as Record<TokenName, string> & { undefinedNames: string[] };
	}, TOKEN_VAR as unknown as Record<string, string>);
}

/** Press a panel row by its testid (webdriver's click; the page's click when that throws). */
async function pressRow(testid: string): Promise<string> {
	const sel = `[data-testid="panel-sessions"] [data-testid="${testid}"]`;
	try {
		await browser.$(sel).click();
		return 'webdriver click';
	} catch (e) {
		const done = await browser.execute((s) => {
			const el = document.querySelector<HTMLElement>(s);
			el?.click();
			return el !== null;
		}, sel);
		return done ? `page click (webdriver click threw: ${String(e)})` : 'no such row';
	}
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
const capturedSince = async (mark: number, cmd: string) => (await captured()).slice(mark).filter((c) => c.cmd === cmd);

/**
 * 要件111 契約5 (P2): the panel's top rows against the two answers the page drew them from — waiting first (a state of
 * rank 0), then the newest last activity (a tmux session: `activity` of tmux_list, in s; an agent outside tmux: its
 * `started_at_ms` of agent_panel_list). `ok` when every row's time is known and each row comes before the next by
 * that order (ties in either order).
 */
interface OrderRead {
	ok: boolean;
	rows: { testid: string; name: string; status: string | null; waiting: boolean; ms: number | null }[];
}
async function readOrder(): Promise<OrderRead> {
	const p = await readPanel();
	const cap = await captured();
	const last = (cmd: string) => [...cap].reverse().find((c) => c.cmd === cmd && c.done === true && c.ok);
	const tmuxRows = ((last('tmux_list')?.body as { rows?: { name?: unknown; activity?: unknown }[] } | null | undefined)?.rows ?? []) as { name?: unknown; activity?: unknown }[];
	const agentRows = ((last('agent_panel_list')?.body as { rows?: { key?: unknown; started_at_ms?: unknown }[] } | null | undefined)?.rows ?? []) as { key?: unknown; started_at_ms?: unknown }[];
	const rows = p.rows
		.filter((r) => !r.child)
		.map((r) => {
			let ms: number | null = null;
			if (r.type === 'tmux') {
				const t = tmuxRows.find((x) => x.name === r.name);
				ms = t && typeof t.activity === 'number' ? t.activity * 1000 : null;
			} else {
				const a = agentRows.find((x) => x.key === r.key);
				ms = a ? (typeof a.started_at_ms === 'number' ? a.started_at_ms : 0) : null;
			}
			return { testid: r.testid, name: r.name, status: r.status, waiting: r.status !== null && rankOf(r.status) === 0, ms };
		});
	const known = rows.length > 0 && rows.every((r) => r.ms !== null);
	const sorted = rows.every((r, i) => {
		if (i === 0) return true;
		const prev = rows[i - 1]!;
		if (prev.waiting !== r.waiting) return prev.waiting;
		return (prev.ms ?? 0) >= (r.ms ?? 0);
	});
	return { ok: known && sorted, rows };
}

// --- the Agents window (P9) --------------------------------------------------------------------------

async function openAgentsWindow(gate: string): Promise<boolean> {
	const shown = await invokeFromPage<null>('agents_show_window');
	fact(gate, 'agents_show_window from the document window (the command Window ▸ Agents runs)', { ok: shown.ok, error: shown.error });
	let handles: string[] = [];
	const found = await browser
		.waitUntil(
			async () => {
				handles = await browser.getWindowHandles();
				return handles.includes(AGENTS_LABEL);
			},
			{ timeout: 15_000, interval: 300 },
		)
		.then(() => true)
		.catch(() => false);
	if (!judge(gate, 'the window labelled "agents" exists after agents_show_window', found, { handles })) return false;
	await browser.switchToWindow(AGENTS_LABEL);
	const view = await browser
		.waitUntil(async () => browser.execute(() => document.querySelector('[data-testid="agents-window-view"]') !== null), { timeout: 20_000, interval: 300 })
		.then(() => true)
		.catch(() => false);
	return judge(gate, 'the Agents window shows its view (data-testid=agents-window-view)', view);
}

// --- the run -------------------------------------------------------------------------------------

describe('要件102 gate (要件111: the Sessions panel): rows under the root, Codex, presses, "+"', function () {
	this.timeout(900_000);
	let ex: Expect | null = null;
	let W: ReturnType<typeof wantRows> | null = null;
	let docHandle = '';
	let rowsReady = false;

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		docHandle = await browser.getWindowHandle();
		ex = readExpect();
		W = wantRows(ex);
		await installGateRecorder();
		await setIpcCapture(CAPTURE);
		fact('setup', 'the app is up with the fixtures', { home: FX_HOME, base: BASE, expect: ex, pid: appPid(), tmux: tmuxOr(ex, ['list-panes', '-a', '-F', '#{session_name} #{window_id} #{pane_id} #{pane_tty} #{pane_pid} #{window_active}#{pane_active}']) });
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
	});
	after(function () {
		if (!DEVICE) return;
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments });
	});

	// 要件111 契約1 (区分 A): one Sessions panel. Before: the AGENTS panel above the TMUX panel in the right side area.
	it('P1: the SESSIONS panel is in the right side area by default, the only panel of the sessions', async () => {
		const read = await waitFor(readSides, (s) => s.some((x) => x.panels.some((p) => p.id === SESSIONS_PANEL)), 20_000);
		const sides = read.value;
		const right = sides.find((s) => s.side === 'right');
		const left = sides.find((s) => s.side === 'left');
		const ids = right?.panels.map((p) => p.id) ?? [];
		const sessions = right?.panels.find((p) => p.id === SESSIONS_PANEL);
		const merged = sides.flatMap((s) => s.panels.filter((p) => p.id === 'agents' || p.id === 'tmux').map((p) => ({ side: s.side, ...p })));
		judge('P1', 'the right side area shows the SESSIONS panel by default', !!sessions, { sides });
		judge('P1', '要件111 契約1: there is no AGENTS panel and no TMUX panel in either side area (they are the one Sessions panel)', merged.length === 0, { merged, sides });
		judge('P1', `the panel’s heading is ${SESSIONS_HEADING} and it is open (aria-expanded=true)`, sessions?.title === SESSIONS_HEADING && sessions.expanded === 'true', { sessions });
		judge('P1', 'the SESSIONS panel is not in the left side area', !(left?.panels ?? []).some((p) => p.id === SESSIONS_PANEL), { left });
		fact('P1', 'the right side area’s panels in order (a dev build may have Marks hidden: it is off by default)', { ids });
	});

	// 要件111 契約2・4・5 (区分 A): one row per tmux session (holding its agent), one per agent outside tmux; waiting first,
	// then the newest last activity. Before: one row per agent (the agent in `notes` with the place `tmux: notes`), rank().
	it('P2・P3: the rows under the root — sessions and agents, state, colour, kind, name, folder, place; the Codex session', async () => {
		const w = W!;
		const e = ex!;
		const complete = (p: PanelFacts) => !!sessionRowOf(p, w.notes.session) && !!sessionRowOf(p, w.codex.session) && !!agentRowOf(p, w.bg.key) && !!agentRowOf(p, w.other.key);
		const r = await waitFor(readPanel, complete, 60_000, 500);
		rowsReady = r.ok;
		let p = r.value;
		must('P2', `within 60 s the panel lists the rows of the tmux sessions ${w.notes.session} and ${w.codex.session} and the rows of p102-bg and p102-other`, r.ok, { rows: p.rows, empty: p.empty, failure: p.failure, notice: p.notice, tmuxNotice: p.tmuxNotice, tmuxError: p.tmuxError });
		judge('P2', 'no failure line and no notice (the fakes were found, tmux is there)', p.failure === null && p.notice === null && p.tmuxError === null && p.tmuxNotice === null, { failure: p.failure, notice: p.notice, tmuxError: p.tmuxError, tmuxNotice: p.tmuxNotice });
		judge(
			'P2',
			'要件111 契約2: exactly those 4 rows — each tmux session’s one agent is in its session’s row (no row of its own, no child row); none of the rows outside the root, nor the codex processes that are not sessions',
			p.rows.length === 4 && !p.rows.some((x) => x.child) && !p.rows.some((x) => x.key === w.notes.agentKey || x.key === w.codex.agentKey),
			{ rows: p.rows.map((x) => ({ testid: x.testid, name: x.name, child: x.child })) },
		);
		judge('P2', `no row named ${OUTSIDE_NAMES.join(' / ')} (a sibling notes-other, office, a link inside the root to outside, no cwd)`, !p.rows.some((x) => OUTSIDE_NAMES.includes(x.name) || (x.agentName !== null && OUTSIDE_NAMES.includes(x.agentName))), { names: p.rows.map((x) => x.name) });
		const tok = await readTokens();
		judge('P2', 'the 5 status tokens are defined in the panel and differ', tok.undefinedNames.length === 0 && new Set([tok.warning, tok.success, tok.accent, tok.danger, tok.secondary]).size === 5, { tok });
		for (const want of [w.bg, w.other]) {
			const row = agentRowOf(p, want.key);
			judge('P2', `${want.name}: reads "${want.status}" with the symbol and the label in ${TOKEN_VAR[want.token]} (${tok[want.token]})`, row?.status === want.status && row.statusColor === tok[want.token] && row.symbolColor === tok[want.token], { row, want: tok[want.token] });
			judge('P2', `${want.name}: name ${want.name} · kind ${want.kind} (with its mark) · folder ${want.folder} · place ${want.place}`, row?.name === want.name && row.kind === want.kind && row.kindMark !== '' && row.folder === want.folder && row.place === want.place, { row });
		}
		const notes = sessionRowOf(p, w.notes.session);
		judge('P2', `the row of ${w.notes.session}: the agent’s state "${w.notes.status}" with the symbol and the label in ${TOKEN_VAR[w.notes.token]} (${tok[w.notes.token]})`, notes?.status === w.notes.status && notes.statusColor === tok[w.notes.token] && notes.symbolColor === tok[w.notes.token], { row: notes, want: tok[w.notes.token] });
		judge(
			'P2',
			`the row of ${w.notes.session}: name ${w.notes.session} · the agent’s name ${w.notes.agentName} · kind ${w.notes.kind} (with its mark) · folder ${w.notes.folder}`,
			notes?.name === w.notes.session && notes.agentName === w.notes.agentName && notes.kind === w.notes.kind && notes.kindMark !== '' && notes.folder === w.notes.folder,
			{ row: notes },
		);
		// 要件111 契約5: the order against the answers the page drew (captured only meanwhile).
		await setIpcCapture(ORDER_CAPTURE);
		const order = await waitFor(readOrder, (o) => o.ok, 15_000, 500);
		await setIpcCapture(CAPTURE);
		judge('P2', '要件111 契約5: the waiting rows come first (p102-bg, Needs permission), then the newest last activity (a tmux session’s activity, an agent’s start)', order.ok && order.value.rows[0]?.testid === `agents-row-${w.bg.key}`, { order: order.value.rows });
		fact('P2', 'screenshot of the panel', { file: await shot('req102-p2-panel') });

		// P3: the row of the Codex session (要件111 契約2 の 1; before: the Codex agent's own row, place `tmux: codexwork`).
		let cx = sessionRowOf(p, w.codex.session);
		judge('P3', `the row of ${w.codex.session}: kind Codex (with its mark) · the agent’s name codex · folder cx`, cx?.kind === 'Codex' && cx.kindMark !== '' && cx.agentName === w.codex.agentName && cx.folder === w.codex.folder, { row: cx });
		judge('P3', 'the row of the Codex session has no subagent count (Codex sends no child ids)', cx?.subagents === null, { row: cx });
		const firstStatus = cx?.status ?? null;
		judge('P3', 'its first state is ? Unknown (no record yet) or ● Working (the relay’s record)', firstStatus === '? Unknown' || firstStatus === '● Working', { firstStatus });
		const relayed = await waitFor(readPanel, (q) => sessionRowOf(q, w.codex.session)?.status === '● Working', 45_000, 500);
		p = relayed.value;
		cx = sessionRowOf(p, w.codex.session);
		judge('P3', `within 45 s the row of ${w.codex.session} reads ● Working in ${TOKEN_VAR.success} (the relay passed the pane’s OSC 7501 on)`, relayed.ok && cx?.statusColor === tok.success && cx.symbolColor === tok.success, { row: cx });
		const pipe = tmuxOr(e, ['display-message', '-p', '-t', e.tmux.codex_pane, '#{pane_pipe}']);
		judge('P3', 'the Codex pane on the throwaway server has a pipe (#{pane_pipe} = 1: the relay is attached)', pipe === '1', { pipe, pane: e.tmux.codex_pane });
		judge(
			'P3',
			'the codex processes that are not sessions have no row and make no child row (argv `codex -c <loop> exec` with a tty, in a window of codexwork; `codex -c …` without a tty)',
			!p.rows.some((x) => x.key === `pid:${e.pids.codex_exec}` || x.key === `pid:${e.pids.codex_daemon}` || x.folder === 'cx-exec' || x.folder === 'cx-daemon' || x.child),
			{ rows: p.rows.map((x) => ({ testid: x.testid, folder: x.folder, child: x.child })) },
		);
	});

	// 要件111 契約7 (e)・AC-111-6 (区分 A): File ▸ New Session… (Control + Shift + T) right after Duplicate Window, the three
	// old items gone; it shows the hidden Sessions panel with the Claude Code / Codex / Terminal menu. Before: File ▸ New
	// Agent Session… after New tmux Session (Control + Shift + A), View ▸ Panels ▸ Agents, the menu Claude Code / Codex.
	it('P4: File ▸ New Session… (AX) and the event shows the hidden panel with the kind menu', async () => {
		const pid = appPid();
		if (pid === null) {
			environment('P4', 'no single app pid (axtool / VELLIS_GATE_BIN): the File menu cannot be read by AX');
		} else if (screenLocked()) {
			environment('P4', 'the screen is locked (CGSSessionScreenIsLocked): AX does not read the menu bar');
		} else {
			const d = menuDetail(pid, 'File');
			if (d.items === null) {
				environment('P4', 'axtool menudetail File failed (Accessibility permission of this terminal?)', { error: d.error });
			} else {
				const items = d.items;
				const dupAt = items.findIndex((i) => i.title === DUPLICATE_WINDOW_TITLE);
				const newAt = items.findIndex((i) => i.title === NEW_SESSION_TITLE);
				const item = newAt >= 0 ? items[newAt]! : null;
				const brief = items.map((i) => ({ title: i.title, enabled: i.enabled, cmd_char: i.cmd_char, cmd_modifiers: i.cmd_modifiers }));
				judge('P4', `File has "${NEW_SESSION_TITLE}" right after "${DUPLICATE_WINDOW_TITLE}"`, dupAt >= 0 && newAt === dupAt + 1, { items: brief });
				judge('P4', `"${NEW_SESSION_TITLE}" is enabled in the root's window and shows Control + Shift + T (AXMenuItemCmdChar T, modifiers 13)`, !!item && item.enabled && item.cmd_char.toUpperCase() === 'T' && item.cmd_modifiers === CTRL_SHIFT_NO_COMMAND, { item });
				const gone = items.filter((i) => GONE_FILE_TITLES.includes(i.title)).map((i) => i.title);
				judge('P4', `要件111 契約7 (e): File has none of ${GONE_FILE_TITLES.map((t) => `"${t}"`).join(', ')}`, gone.length === 0, { found: gone, items: brief });
				fact('P4', 'the item after New Session… (SSH Machines… of 要件98)', { next: newAt >= 0 ? (items[newAt + 1]?.title ?? null) : null });
			}
		}

		// Hide the panel (View ▸ Panels ▸ Sessions), then File ▸ New Session….
		await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL);
		const hidden = await waitFor(readPanel, (q) => !q.present, 5_000);
		judge('P4', 'View ▸ Panels ▸ Sessions (menu_toggle_panel "sessions") hides the panel', hidden.ok, {});
		await emitMenu(MENU_NEW_SESSION_EVENT);
		const shown = await waitFor(readPanel, (q) => q.present && q.launchMenu !== null, 5_000);
		judge('P4', 'File ▸ New Session… shows the panel again in the right side area', shown.value.present && shown.value.side === 'right', { side: shown.value.side });
		judge(
			'P4',
			'...and opens the kind menu: Claude Code, Codex, Terminal (all enabled: tmux, the fake claude and the fake codex are found)',
			canon(shown.value.launchMenu) === canon(KIND_MENU),
			{ launchMenu: shown.value.launchMenu },
		);
		const sides = await readSides();
		fact('P4', 'the right side area after the panel came back', { right: sides.find((s) => s.side === 'right')?.panels.map((x) => x.id) });
		await browser.execute(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
		const closed = await waitFor(readPanel, (q) => q.launchMenu === null, 3_000);
		fact('P4', 'Escape closed the kind menu', { closed: closed.ok });
		if (!rowsReady) await waitFor(readPanel, (q) => q.rows.length >= 4, 30_000, 500);
	});

	it('P5: a press on the Other row opens nothing and says so in one line', async () => {
		const e = ex!;
		const w = W!;
		const before = await tabs();
		const mark = (await captured()).length;
		const clientsBefore = clientsOf(e);
		const attachesBefore = calls(e).filter((c) => c.startsWith('attach')).length;
		const how = await pressRow(`agents-row-${w.other.key}`);
		const n = await waitFor(readPanel, (q) => q.clickNotice !== null, 5_000);
		judge('P5', `the panel shows "${OTHER_NOTICE}"`, n.value.clickNotice === OTHER_NOTICE, { how, clickNotice: n.value.clickNotice });
		const answer = (await capturedSince(mark, 'agent_panel_open'))[0];
		judge('P5', 'agent_panel_open answered a notice (nothing to open)', (answer?.body as { action?: string } | undefined)?.action === 'notice', { answer });
		await pause(1500);
		const after = await tabs();
		judge('P5', 'no tab was added and the tab in front is the same', after.length === before.length && frontTab(after)?.id === frontTab(before)?.id, { before, after });
		judge('P5', 'no tmux client and no claude attach were started', JSON.stringify(clientsOf(e)) === JSON.stringify(clientsBefore) && calls(e).filter((c) => c.startsWith('attach')).length === attachesBefore && (await capturedSince(mark, 'tmux_open')).length === 0 && (await capturedSince(mark, 'claude_attach_open')).length === 0, {});
		const gone = await waitFor(readPanel, (q) => q.clickNotice === null, 10_000, 500);
		judge('P5', 'the line goes within a few seconds (10 s)', gone.ok, { clickNotice: gone.value.clickNotice });
	});

	// 要件111 契約2 の 1・11 (区分 A): the press is on the session's row (the agent in `notes` has no row of its own); it opens
	// the session as it is, in a tab titled `notes`. Before: the agent's row → agent_panel_open { action: tmux } → a
	// `tmux: notes` tab, and the agent's window and pane selected (judged; now recorded only).
	it('P6: a press on the row of the tmux session opens it in a tab titled with its name', async () => {
		const e = ex!;
		const w = W!;
		const beforeActive = activeOfAgent(e);
		fact('P6', 'the agent’s window / pane before the press (#{window_active} #{pane_active})', { active: beforeActive, pane: e.tmux.agent_pane, window: e.tmux.agent_window });
		const row = sessionRowOf(await readPanel(), w.notes.session);
		must('P6', `setup: the panel has the row of ${w.notes.session}`, !!row, { row });
		const mark = (await captured()).length;
		const how = await pressRow(row!.testid);
		const title = w.notes.session;
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 20_000);
		judge('P6', `要件111 契約11: a "${title}" tab (the session’s name only) is in front`, tab.ok, { how, tabs: tab.value });
		const opened = await waitFor(() => capturedSince(mark, 'tmux_open'), (l) => l.length > 0, 10_000);
		const args = opened.value[0]?.args as { session?: unknown; detachOthers?: unknown } | null | undefined;
		judge('P6', `the tab attached to the session itself: tmux_open for ${w.notes.session}, not detaching others`, args?.session === w.notes.session && args.detachOthers === false, { tmux_open: opened.value.map((c) => ({ ok: c.ok, args: c.args })) });
		await pause(1500);
		judge('P6', '要件111 契約2 の 1: the session’s row opens the session itself — the page asked no agent_panel_open', (await capturedSince(mark, 'agent_panel_open')).length === 0, { asked: await capturedSince(mark, 'agent_panel_open') });
		const client = await waitFor(() => clientsOf(e), (c) => c.includes(e.tmux.session), 20_000, 500);
		judge('P6', `the app’s tmux client is attached to ${e.tmux.session} on the throwaway server`, client.ok, { clients: client.value });
		const here = await waitFor(readPanel, (q) => sessionRowOf(q, w.notes.session)?.opened === '● here', 10_000, 500);
		judge('P6', `要件111 契約4・要件95 契約4 の 3: the row of ${w.notes.session} says ● here`, here.ok, { row: sessionRowOf(here.value, w.notes.session) });
		fact('P6', 'the agent’s window / pane after the press (recorded, not judged: the session opens as it is)', { before: beforeActive, after: activeOfAgent(e) });
		fact('P6', 'screenshot with the tmux tab', { file: await shot('req102-p6-tmux') });
	});

	it('P7: a press on the Background row opens a claude-attach tab once; pressed again it comes to the front', async () => {
		const e = ex!;
		const w = W!;
		const before = await tabs();
		const mark = (await captured()).length;
		const how = await pressRow(`agents-row-${w.bg.key}`);
		const ans = await waitFor(() => capturedSince(mark, 'agent_panel_open'), (l) => l.length > 0 && l[0].body !== null, 10_000);
		judge('P7', 'agent_panel_open answered the attach of p102-bg', canon(ans.value[0]?.body) === canon({ action: 'attach', id: 'p102-bg', name: 'p102-bg' }), { how, answer: ans.value[0] });
		const title = 'claude: p102-bg';
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 20_000);
		const attachTab = frontTab(tab.value);
		judge('P7', `a "${title}" tab is in front`, tab.ok, { tabs: tab.value, before });
		const opened = await waitFor(() => capturedSince(mark, 'claude_attach_open'), (l) => l.some((c) => c.ok), 20_000);
		judge('P7', 'claude_attach_open started the attach (ok), the page sending the session id only', opened.ok && opened.value.every((c) => JSON.stringify((c.args as { sessionId?: unknown } | null)?.sessionId) === '"p102-bg"'), { calls: opened.value.map((c) => ({ ok: c.ok, args: c.args, body: c.body })) });
		const attached = await waitFor(() => calls(e).filter((c) => c === 'attach p102-bg').length, (n) => n >= 1, 20_000, 500);
		judge('P7', 'the fake claude got `attach p102-bg` (once)', attached.value === 1, { calls: calls(e) });
		fact('P7', 'screenshot with the claude-attach tab', { file: await shot('req102-p7-attach') });
		if (!attachTab) return;

		// Another tab in front, then the row again.
		const other = (await tabs()).find((t) => t.id !== attachTab.id && t.group === attachTab.group);
		if (!other || !(await activateTab(other.id))) {
			environment('P7', 'no other tab could be brought to the front before the second press', { tabs: await tabs() });
			return;
		}
		const ids = new Set((await tabs()).map((t) => t.id));
		const mark2 = (await captured()).length;
		const how2 = await pressRow(`agents-row-${w.bg.key}`);
		const front = await waitFor(tabs, (l) => frontTab(l)?.id === attachTab.id, 10_000);
		judge('P7', 'pressed again, that claude-attach tab comes to the front', front.ok, { how: how2, tabs: front.value });
		await pause(1500);
		judge('P7', 'no new tab, no second claude_attach_open, no second `attach` to the fake', (await tabs()).every((t) => ids.has(t.id)) && (await capturedSince(mark2, 'claude_attach_open')).length === 0 && calls(e).filter((c) => c === 'attach p102-bg').length === 1, {
			answer: (await capturedSince(mark2, 'agent_panel_open'))[0]?.body,
			calls: calls(e),
		});
	});

	// 要件111 契約7 (f)・17・AC-111-6 (区分 A): "+" → Claude Code / Codex / Terminal → Claude Code makes the session with
	// its default name at once (tmux_new_session { name: "", launch }) and opens it in a tab titled with its name. Before:
	// "+" → Claude Code / Codex → the name field (`notes-2`) → Enter → agent_panel_new_session { kind, name } → `tmux: notes-2`.
	it('P8: "+" → Claude Code makes the tmux session in the root with its default name, without asking, and opens it', async () => {
		const e = ex!;
		const name = e.tmux.default_new_name;
		const p0 = await readPanel();
		judge('P8', 'the "+" button is enabled (a local root, tmux found)', p0.plusDisabled === false, { plusDisabled: p0.plusDisabled });
		try {
			await browser.$('[data-testid="panel-sessions"] [data-testid="sessions-new"]').click();
		} catch (err) {
			fact('P8', 'webdriver click on "+" threw; the page’s click is used', { error: String(err) });
			await browser.execute(() => document.querySelector<HTMLElement>('[data-testid="panel-sessions"] [data-testid="sessions-new"]')?.click());
		}
		const menu = await waitFor(readPanel, (q) => q.launchMenu !== null, 5_000);
		must('P8', '"+" opens the kind menu: Claude Code, Codex, Terminal (all enabled)', canon(menu.value.launchMenu) === canon(KIND_MENU), { launchMenu: menu.value.launchMenu });
		const before = await tabs();
		const frontBefore = frontTab(before);
		const mark = (await captured()).length;
		await browser.execute(() => {
			Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="panel-sessions"] .sessions-menu-launch button.sessions-menu-item[role="menuitem"]'))
				.find((b) => (b.textContent ?? '').trim() === 'Claude Code')
				?.click();
		});
		const made = await waitFor(() => capturedSince(mark, 'tmux_new_session'), (l) => l.length > 0 && l[0].done === true, 15_000);
		const req = made.value[0];
		judge('P8', 'tmux_new_session answered ok', !!req && req.ok, { req });
		judge('P8', '要件111 契約7 (f)・17: the page sent an empty name and the kind only ({ name: "", launch: "claude" }) — no command, path or pane', canon(req?.args) === canon({ name: '', launch: 'claude' }), { args: req?.args });
		judge('P8', `Rust answered the default name ${name} (${e.tmux.session} is taken on the server) and the session’s id`, (req?.body as { name?: unknown } | null | undefined)?.name === name && typeof (req?.body as { id?: unknown } | null | undefined)?.id === 'string', { body: req?.body });
		const p1 = await readPanel();
		judge('P8', '要件111 (f): no name was asked — no text input in the panel, the kind menu closed', !p1.textInput && p1.launchMenu === null, { textInput: p1.textInput, launchMenu: p1.launchMenu });
		judge('P8', 'the page did not ask agent_panel_new_session (the New Agent Session way is gone)', (await capturedSince(mark, 'agent_panel_new_session')).length === 0, {});
		const sess = await waitFor(() => tmuxOr(e, ['list-sessions', '-F', '#{session_name}\t#{session_path}']), (s) => s.split('\n').includes(`${name}\t${e.root}`), 10_000, 500);
		judge('P8', `the throwaway server has the session ${name} in the root (${e.root})`, sess.ok, { sessions: sess.value });
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === name, 20_000);
		const made1 = frontTab(tab.value);
		const groupTabs = tab.value.filter((t) => t.group === made1?.group);
		const at = groupTabs.findIndex((t) => t.id === made1?.id);
		const rightOfFront = !!made1 && !!frontBefore && made1.group === frontBefore.group && ((!before.some((t) => t.id === made1.id) && at > 0 && groupTabs[at - 1]!.id === frontBefore.id) || (made1.id === frontBefore.id && frontBefore.title === EMPTY_TAB_TITLE));
		judge('P8', `要件111 契約7・11: a "${name}" tab (the session’s name only) is in front, right of the tab that was in front in that group (or that empty tab used)`, tab.ok && rightOfFront, { before, after: tab.value });
		const client = await waitFor(() => clientsOf(e), (c) => c.includes(name), 20_000, 500);
		judge('P8', `the app’s tmux client is attached to ${name}`, client.ok, { clients: client.value });
		// 要件111 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-111.md 契約7・判断の記録 2026-12-15〔要件113 の作り方:
		// `claude --name "$VELLIS_CLAUDE_NAME"`〕): 前= `start cwd=<root> tmux=1`(引数なしの `claude`)・後= `… name=<名前>`。
		const started = await waitFor(() => calls(e), (c) => c.some((x) => x === `start cwd=${e.root} tmux=1 name=${name}`), 30_000, 500);
		judge('P8', `the fake claude started in that pane, in the root, named ${name} (typed by Vellis with send-keys: \`claude --name "$VELLIS_CLAUDE_NAME"\` and Enter)`, started.ok, {
			calls: started.value,
			pane: tmuxOr(e, ['list-panes', '-t', `=${name}`, '-F', '#{pane_current_path} #{pane_current_command}']),
		});
		const listed = await waitFor(readPanel, (q) => !!sessionRowOf(q, name), 10_000, 500);
		judge('P8', `the panel has the row of ${name} (one row per tmux session)`, listed.ok, { rows: listed.value.rows.map((x) => ({ testid: x.testid, name: x.name, kind: x.kind })) });
		fact('P8', `the row of ${name} (its kind follows what \`claude agents --json\` lists: the fake lists it not)`, { row: sessionRowOf(listed.value, name) ?? null });
		fact('P8', 'screenshot after the new session', { file: await shot('req102-p8-new') });
	});

	it('P9: the Agents window shows the Codex row with the kind Codex', async () => {
		const e = ex!;
		const w = W!;
		if (!(await openAgentsWindow('P9'))) return;
		try {
			const read = () =>
				browser.execute(
					(codexKey: string, bgKey: string) => {
						const t = (sel: string) => {
							const el = document.querySelector(sel);
							return el ? (el.textContent ?? '').replace(/\s+/g, ' ').trim() : null;
						};
						return {
							row: document.querySelector(`[data-testid="agent-row-${codexKey}"]`) !== null,
							kind: t(`[data-testid="agent-kind-${codexKey}"]`),
							name: t(`[data-testid="agent-name-${codexKey}"]`),
							status: t(`[data-testid="agent-status-${codexKey}"]`),
							bgRow: document.querySelector(`[data-testid="agent-row-${bgKey}"]`) !== null,
							bgKind: t(`[data-testid="agent-kind-${bgKey}"]`),
						};
					},
					w.codex.agentKey,
					w.bg.key,
				);
			const r = await waitFor(read, (v) => v.row && v.bgRow, 45_000, 500);
			judge('P9', `the Agents window lists the Codex row (${w.codex.agentKey}) within 45 s`, r.value.row, { facts: r.value });
			judge('P9', 'its kind reads Codex and its name codex', r.value.kind === 'Codex' && r.value.name === 'codex', { facts: r.value });
			judge('P9', 'a Claude Code row (p102-bg) shows no kind (the Claude rows stay as they were)', r.value.bgRow && r.value.bgKind === null, { facts: r.value });
			fact('P9', 'the Codex row’s state in the Agents window', { status: r.value.status, pids: e.pids });
			fact('P9', 'screenshot of the Agents window', { file: await shot('req102-p9-agents-window') });
		} finally {
			await browser.switchToWindow(docHandle).catch(() => {});
		}
	});

	it('verdict: every judgement passed and no gate was stopped by the environment', () => {
		fact('verdict', fails.length === 0 && environments.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed, ${environments.length} environment stop(s)`, { fails, environments });
		if (fails.length > 0 || environments.length > 0) {
			throw new Error(`req102 gate: ${fails.length} judgement(s) failed, ${environments.length} environment stop(s):\n${[...fails, ...environments].join('\n')}`);
		}
	});
});
