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
 * Fixtures (run-gate-spec.sh req102: the preparation of `req94s2b main`, then scripts/gate-device/req102-fixtures.sh;
 * the paths, pids and panes are in `<home>/.req102/expect.json`): the window's root `~/w/notes`; a fake `claude` in
 * the throwaway home's ~/.local/bin whose `claude agents --json` lists
 *   p102-tmux    a process in a pane of the tmux session `notes` (cwd <root>/src, busy)   → ● Working · tmux: notes
 *   p102-bg      no pid, background, cwd <root>, waiting for a permission prompt         → ◆ Needs permission · Background
 *   p102-other   a `sleep` whose parent is launchd (cwd <root>/docs, idle)               → ○ Idle · Other
 *   and four rows that must NOT be in the panel: `~/w/notes-other` (a sibling whose name starts with the root's),
 *   `~/w/office`, `<root>/out-link` (a link inside the root to office: outside for real) and one without a cwd;
 * a fake Codex in the tmux session `codexwork` (argv[0] `codex`, a tty, cwd <root>/cx) printing OSC 7501
 * `state=working:app=codex` every 2 s, and two `codex` processes that are not sessions (周回0 の 5): one with a tty
 * whose first word after the option `-c` and its value is the subcommand `exec` (argv `codex -c <loop> exec`,
 * <root>/cx-exec), one without a tty (<root>/cx-daemon). (2026-12-10 直し 1: `codex 1800` is a prompt, so a session.)
 *
 * The user's environment: the app's tmux client and this spec use ONLY the throwaway server (TMUX_TMPDIR =
 * /private/tmp/v102.XXXXXX/tmux; every tmux command here is `tmux -S <that socket>` and refuses any other); TMUX /
 * TMUX_PANE are dropped by run-gate-spec.sh. No real claude / codex runs (the app's PATH holds no folder with one and
 * its login shell finds none; the panes find the fakes first — both checked before the app starts). ~/.claude,
 * ~/.codex, ~/.config/vellis/settings.json and ~/.ssh are the throwaway home's. No site is reached.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_SHOTS/req102-report.jsonl`; `pass` true / false, a
 * line without `pass` is a fact, `environment` = the environment stopped that gate — never green):
 *   P1  契約1: by default the right side area shows the AGENTS panel above the TMUX panel (DOM order and position),
 *       open (not folded), its heading `AGENTS`; not in the left side area
 *   P2  契約4・6: the panel lists exactly the 4 agents under the root (the 3 claude rows and the Codex row) — none of
 *       the rows outside it; each row's state (`<symbol> <label>`, the symbol and the label in the state's colour
 *       token of #986, read by getComputedStyle against a probe of the tokens), name, kind (Claude Code / Codex),
 *       folder relative to the root (`.` for the root), place (`tmux: <session>`, `Background`, `Other`); the order
 *       follows rank() (waiting → working → done → idle → unknown)
 *   P3  契約5: the Codex row — name `codex`, kind `Codex`, folder `cx`, place `tmux: codexwork`; `● Working` within
 *       45 s (the relay picked the 7501 up: the pane's `#{pane_pipe}` is 1 on the throwaway server); before that, if
 *       seen, `? Unknown`; the two `codex` processes that are not sessions have no row
 *   P4  契約2: File ▸ "New Agent Session…" right after "New tmux Session", enabled, Control + Shift + A
 *       (AXMenuItemCmdChar A, modifiers 13 = Shift + Control, no Command) — AX; with the panel hidden
 *       (View ▸ Panels ▸ Agents = `menu_toggle_panel` "agents"), File ▸ New Agent Session (`menu_new_agent_session`)
 *       shows it again in the right side area and opens the kind menu (Claude Code / Codex)
 *   P5  契約7 の 4: a press on the Other row opens nothing (no tab, no tmux client, no attach) and shows
 *       `Running in Other — it can't be shown here.`, which goes within a few seconds
 *   P6  契約7 の 2: a press on the tmux row answers the session `notes`, a `tmux: notes` tab is in front, the app's tmux
 *       client is attached to `notes` on the throwaway server, and the agent's window and pane are the active ones
 *       (`#{window_active}` `#{pane_active}` = 1 1; both were 0 before)
 *   P7  契約7 の 3・8: a press on the Background row makes a `claude: p102-bg` tab in front and the fake `claude` gets
 *       `attach p102-bg`; pressed again (another tab in front) no new tab and no second attach — that tab comes to
 *       the front
 *   P8  契約9: "+" → Claude Code / Codex (both enabled) → Claude Code → the name field starts with `notes-2` (`notes`
 *       is taken) → Enter: the page sent only the kind and the name; the throwaway server has `notes-2` in the root;
 *       a `tmux: notes-2` tab is in front with the app's client attached; the fake `claude` started in that pane in
 *       the root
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
 * self-skipping otherwise. Not run on a device when written (2026-12-10): the red / green verdict belongs to the
 * test runner.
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
const MENU_NEW_AGENT_SESSION_EVENT = 'menu_new_agent_session';
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
const NEW_TMUX_SESSION_TITLE = 'New tmux Session';
const NEW_AGENT_SESSION_TITLE = 'New Agent Session…';
/** AXMenuItemCmdModifiers: 1 = Shift, 4 = Control, 8 = no Command. Control + Shift + A → 13. */
const CTRL_SHIFT_NO_COMMAND = 13;
const CAPTURE = ['agent_panel_open', 'agent_panel_new_session', 'tmux_open', 'claude_attach_open'];

/** The colour token of each state (#986; the expected values, not read from the implementation). */
type TokenName = 'warning' | 'success' | 'accent' | 'danger' | 'secondary';
const TOKEN_VAR: Readonly<Record<TokenName, string>> = {
	warning: '--color-warning-text',
	success: '--color-success-text',
	accent: '--color-accent-text',
	danger: '--color-danger-text',
	secondary: '--color-text-secondary',
};
/** rank() of 要件94 by the state's label. */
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

/** The rows the panel must show (keys from the fixtures' pids). */
interface WantRow {
	key: string;
	name: string;
	kind: 'Claude Code' | 'Codex';
	folder: string;
	place: string;
	/** `<symbol> <label>`; for the Codex row before the relay's first record also `? Unknown` (P3). */
	status: string;
	token: TokenName;
}
function wantRows(ex: Expect): { bg: WantRow; tmux: WantRow; other: WantRow; codex: WantRow } {
	return {
		bg: { key: 'session:p102-bg', name: 'p102-bg', kind: 'Claude Code', folder: '.', place: 'Background', status: '◆ Needs permission', token: 'warning' },
		tmux: { key: `pid:${ex.pids.tmux_claude}`, name: 'p102-tmux', kind: 'Claude Code', folder: 'src', place: `tmux: ${ex.tmux.session}`, status: '● Working', token: 'success' },
		other: { key: `pid:${ex.pids.other}`, name: 'p102-other', kind: 'Claude Code', folder: 'docs', place: 'Other', status: '○ Idle', token: 'secondary' },
		codex: { key: `pid:${ex.pids.codex}`, name: 'codex', kind: 'Codex', folder: 'cx', place: `tmux: ${ex.tmux.codex_session}`, status: '● Working', token: 'success' },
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

// --- the page: tabs, panels, the Agents panel ---------------------------------------------------------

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

interface PanelRow {
	key: string;
	status: string;
	statusColor: string | null;
	symbolColor: string | null;
	name: string;
	kind: string;
	folder: string;
	place: string;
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
	plusDisabled: boolean | null;
	launchMenu: { text: string; enabled: boolean }[] | null;
	nameInput: { value: string; focused: boolean } | null;
	nameError: string | null;
}
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
async function readPanel(): Promise<PanelFacts> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const section = document.querySelector('[data-testid="panel-agents"]');
		const panel = section?.querySelector('.agents-panel') ?? null;
		const text = (sel: string) => {
			const el = panel?.querySelector(sel);
			return el ? collapse(el.textContent) : null;
		};
		const rows = panel
			? Array.from(panel.querySelectorAll<HTMLElement>('[data-testid^="agents-row-"]')).map((b) => {
					const status = b.querySelector<HTMLElement>('[data-testid^="agents-status-"]');
					const symbol = status?.querySelector<HTMLElement>('span') ?? null;
					return {
						key: (b.getAttribute('data-testid') ?? '').replace(/^agents-row-/, ''),
						status: collapse(status?.textContent),
						statusColor: status ? getComputedStyle(status).color : null,
						symbolColor: symbol ? getComputedStyle(symbol).color : null,
						name: collapse(b.querySelector('.agents-row-name')?.textContent),
						kind: collapse(b.querySelector('.agents-row-kind')?.textContent),
						folder: collapse(b.querySelector('.agents-row-folder')?.textContent),
						place: collapse(b.querySelector('.agents-row-place')?.textContent),
						subagents: b.querySelector('.agents-row-subagents') ? collapse(b.querySelector('.agents-row-subagents')?.textContent) : null,
					};
				})
			: [];
		const menu = panel?.querySelector('.agents-menu-launch');
		const input = panel?.querySelector<HTMLInputElement>('[data-testid="agents-name-input"]') ?? null;
		const plus = panel?.querySelector<HTMLButtonElement>('[data-testid="agents-new"]') ?? null;
		return {
			present: panel !== null,
			side: section?.closest<HTMLElement>('aside.sidebar')?.dataset.side ?? null,
			rows,
			empty: text('[data-testid="agents-empty"]'),
			notice: text('[data-testid="agents-notice"]'),
			clickNotice: text('[data-testid="agents-click-notice"]'),
			failure: text('[data-testid="agents-failure"]'),
			plusDisabled: plus ? plus.disabled : null,
			launchMenu: menu
				? Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((b) => ({ text: collapse(b.textContent), enabled: !b.disabled }))
				: null,
			nameInput: input ? { value: input.value, focused: document.activeElement === input } : null,
			nameError: text('[data-testid="agents-name-error"]'),
		};
	});
}

/** The 5 status tokens as computed in the panel (a probe; the fallback rgb(1, 2, 3) marks a token not defined). */
async function readTokens(): Promise<Record<TokenName, string> & { undefinedNames: string[] }> {
	return browser.execute((vars: Record<string, string>) => {
		const host = document.querySelector('[data-testid="panel-agents"] .agents-panel') ?? document.body;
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

/** Press a panel row (webdriver's click; the page's click when that throws). */
async function pressRow(key: string): Promise<string> {
	const sel = `[data-testid="panel-agents"] [data-testid="agents-row-${key}"]`;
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

describe('要件102 gate: the Agents panel (rows under the root, Codex, presses, "+")', function () {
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

	it('P1: the AGENTS panel is in the right side area above TMUX by default', async () => {
		const read = await waitFor(readSides, (s) => s.some((x) => x.panels.some((p) => p.id === 'agents')), 20_000);
		const sides = read.value;
		const right = sides.find((s) => s.side === 'right');
		const left = sides.find((s) => s.side === 'left');
		const ids = right?.panels.map((p) => p.id) ?? [];
		const agents = right?.panels.find((p) => p.id === 'agents');
		const tmuxPanel = right?.panels.find((p) => p.id === 'tmux');
		judge('P1', 'the right side area shows the AGENTS panel by default', !!agents, { sides });
		judge('P1', 'AGENTS is above TMUX in the right side area (the panel order and the position)', !!agents && !!tmuxPanel && ids.indexOf('agents') < ids.indexOf('tmux') && agents.top < tmuxPanel.top, { ids, agents, tmux: tmuxPanel });
		judge('P1', 'the panel’s heading is AGENTS and it is open (aria-expanded=true)', agents?.title === 'AGENTS' && agents.expanded === 'true', { agents });
		judge('P1', 'the AGENTS panel is not in the left side area', !(left?.panels ?? []).some((p) => p.id === 'agents'), { left });
		fact('P1', 'the right side area’s panels in order (a dev build may have Marks hidden: it is off by default)', { ids });
	});

	it('P2・P3: the rows under the root — state, colour, name, kind, folder, place; the Codex row', async () => {
		const w = W!;
		const keys = [w.bg.key, w.tmux.key, w.other.key, w.codex.key];
		const r = await waitFor(readPanel, (p) => keys.every((k) => p.rows.some((x) => x.key === k)), 60_000, 500);
		rowsReady = r.ok;
		let p = r.value;
		must('P2', 'within 60 s the panel lists the 3 Claude Code rows under the root and the Codex row', r.ok, { rows: p.rows, empty: p.empty, failure: p.failure, notice: p.notice });
		judge('P2', 'no failure line and no notice (the fakes were found, tmux is there)', p.failure === null && p.notice === null, { failure: p.failure, notice: p.notice });
		judge('P2', 'exactly those 4 rows: none of the rows outside the root, nor the codex processes that are not sessions', p.rows.length === 4 && p.rows.every((x) => keys.includes(x.key)), { keys: p.rows.map((x) => x.key) });
		judge('P2', `no row named ${OUTSIDE_NAMES.join(' / ')} (a sibling notes-other, office, a link inside the root to outside, no cwd)`, !p.rows.some((x) => OUTSIDE_NAMES.includes(x.name)), { names: p.rows.map((x) => x.name) });
		const tok = await readTokens();
		judge('P2', 'the 5 status tokens are defined in the panel and differ', tok.undefinedNames.length === 0 && new Set([tok.warning, tok.success, tok.accent, tok.danger, tok.secondary]).size === 5, { tok });
		for (const want of [w.bg, w.tmux, w.other]) {
			const row = p.rows.find((x) => x.key === want.key);
			judge('P2', `${want.name}: reads "${want.status}" with the symbol and the label in ${TOKEN_VAR[want.token]} (${tok[want.token]})`, row?.status === want.status && row.statusColor === tok[want.token] && row.symbolColor === tok[want.token], { row, want: tok[want.token] });
			judge('P2', `${want.name}: name ${want.name} · kind ${want.kind} · folder ${want.folder} · place ${want.place}`, row?.name === want.name && row.kind === want.kind && row.folder === want.folder && row.place === want.place, { row });
		}
		const ranks = p.rows.map((x) => rankOf(x.status));
		judge('P2', 'the order follows rank(): waiting → working → done / error → idle → unknown', ranks.every((v, i) => i === 0 || ranks[i - 1]! <= v), { order: p.rows.map((x) => `${x.status} ${x.name}`), ranks });
		fact('P2', 'screenshot of the panel', { file: await shot('req102-p2-panel') });

		// P3: the Codex row.
		const ex1 = ex!;
		let cx = p.rows.find((x) => x.key === w.codex.key);
		judge('P3', 'the Codex row: name codex · kind Codex · folder cx · place tmux: codexwork', cx?.name === w.codex.name && cx.kind === 'Codex' && cx.folder === w.codex.folder && cx.place === w.codex.place, { row: cx });
		judge('P3', 'the Codex row has no subagent count (Codex sends no child ids)', cx?.subagents === null, { row: cx });
		const firstStatus = cx?.status ?? null;
		judge('P3', 'the Codex row’s first state is ? Unknown (no record yet) or ● Working (the relay’s record)', firstStatus === '? Unknown' || firstStatus === '● Working', { firstStatus });
		const relayed = await waitFor(readPanel, (q) => q.rows.find((x) => x.key === w.codex.key)?.status === '● Working', 45_000, 500);
		p = relayed.value;
		cx = p.rows.find((x) => x.key === w.codex.key);
		judge('P3', `within 45 s the Codex row in tmux reads ● Working in ${TOKEN_VAR.success} (the relay passed the pane’s OSC 7501 on)`, relayed.ok && cx?.statusColor === tok.success && cx.symbolColor === tok.success, { row: cx });
		const pipe = tmuxOr(ex1, ['display-message', '-p', '-t', ex1.tmux.codex_pane, '#{pane_pipe}']);
		judge('P3', 'the Codex pane on the throwaway server has a pipe (#{pane_pipe} = 1: the relay is attached)', pipe === '1', { pipe, pane: ex1.tmux.codex_pane });
		judge(
			'P3',
			'the codex processes that are not sessions have no row (argv `codex -c <loop> exec` with a tty; `codex -c …` without a tty)',
			!p.rows.some((x) => x.key === `pid:${ex1.pids.codex_exec}` || x.key === `pid:${ex1.pids.codex_daemon}` || x.folder === 'cx-exec' || x.folder === 'cx-daemon'),
			{ keys: p.rows.map((x) => x.key) },
		);
	});

	it('P4: File ▸ New Agent Session… (AX) and the event shows the hidden panel with the kind menu', async () => {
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
				const tmuxAt = items.findIndex((i) => i.title === NEW_TMUX_SESSION_TITLE);
				const agentAt = items.findIndex((i) => i.title === NEW_AGENT_SESSION_TITLE);
				const agent = agentAt >= 0 ? items[agentAt]! : null;
				const brief = items.map((i) => ({ title: i.title, enabled: i.enabled, cmd_char: i.cmd_char, cmd_modifiers: i.cmd_modifiers }));
				judge('P4', `File has "${NEW_AGENT_SESSION_TITLE}" right after "${NEW_TMUX_SESSION_TITLE}"`, tmuxAt >= 0 && agentAt === tmuxAt + 1, { items: brief });
				judge('P4', `"${NEW_AGENT_SESSION_TITLE}" is enabled in the root's window and shows Control + Shift + A (AXMenuItemCmdChar A, modifiers 13)`, !!agent && agent.enabled && agent.cmd_char.toUpperCase() === 'A' && agent.cmd_modifiers === CTRL_SHIFT_NO_COMMAND, { agent, tmuxItem: tmuxAt >= 0 ? items[tmuxAt] : null });
			}
		}

		// Hide the panel (View ▸ Panels ▸ Agents), then File ▸ New Agent Session.
		await emitEvent(MENU_TOGGLE_PANEL_EVENT, 'agents');
		const hidden = await waitFor(readPanel, (q) => !q.present, 5_000);
		judge('P4', 'View ▸ Panels ▸ Agents (menu_toggle_panel "agents") hides the panel', hidden.ok, {});
		await emitMenu(MENU_NEW_AGENT_SESSION_EVENT);
		const shown = await waitFor(readPanel, (q) => q.present && q.launchMenu !== null, 5_000);
		judge('P4', 'File ▸ New Agent Session shows the panel again in the right side area', shown.value.present && shown.value.side === 'right', { side: shown.value.side });
		judge(
			'P4',
			'...and opens the kind menu: Claude Code, Codex (both enabled: tmux, the fake claude and the fake codex are found)',
			canon(shown.value.launchMenu) === canon([{ text: 'Claude Code', enabled: true }, { text: 'Codex', enabled: true }]),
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
		const how = await pressRow(w.other.key);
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

	it('P6: a press on the tmux row opens its session in a tmux tab and selects the agent’s window and pane', async () => {
		const e = ex!;
		const w = W!;
		const beforeActive = activeOfAgent(e);
		fact('P6', 'the agent’s window / pane before the press (#{window_active} #{pane_active})', { active: beforeActive, pane: e.tmux.agent_pane, window: e.tmux.agent_window });
		const mark = (await captured()).length;
		const how = await pressRow(w.tmux.key);
		const ans = await waitFor(() => capturedSince(mark, 'agent_panel_open'), (l) => l.length > 0 && l[0].body !== null, 10_000);
		const answer = ans.value[0];
		judge('P6', `agent_panel_open answered the tmux session ${e.tmux.session}`, canon(answer?.body) === canon({ action: 'tmux', session: e.tmux.session }), { how, answer });
		const title = `tmux: ${e.tmux.session}`;
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 20_000);
		judge('P6', `a "${title}" tab is in front`, tab.ok, { tabs: tab.value });
		const client = await waitFor(() => clientsOf(e), (c) => c.includes(e.tmux.session), 20_000, 500);
		judge('P6', `the app’s tmux client is attached to ${e.tmux.session} on the throwaway server`, client.ok, { clients: client.value });
		const act = await waitFor(() => activeOfAgent(e), (a) => a === '1 1', 5_000);
		judge('P6', 'the agent’s window and pane are now the active ones (#{window_active} #{pane_active} = 1 1)', act.ok, { before: beforeActive, after: act.value });
		judge('P6', 'they were not active before the press (the press selected them)', beforeActive === '0 0', { before: beforeActive });
		fact('P6', 'screenshot with the tmux tab', { file: await shot('req102-p6-tmux') });
	});

	it('P7: a press on the Background row opens a claude-attach tab once; pressed again it comes to the front', async () => {
		const e = ex!;
		const w = W!;
		const before = await tabs();
		const mark = (await captured()).length;
		const how = await pressRow(w.bg.key);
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
		const how2 = await pressRow(w.bg.key);
		const front = await waitFor(tabs, (l) => frontTab(l)?.id === attachTab.id, 10_000);
		judge('P7', 'pressed again, that claude-attach tab comes to the front', front.ok, { how: how2, tabs: front.value });
		await pause(1500);
		judge('P7', 'no new tab, no second claude_attach_open, no second `attach` to the fake', (await tabs()).every((t) => ids.has(t.id)) && (await capturedSince(mark2, 'claude_attach_open')).length === 0 && calls(e).filter((c) => c === 'attach p102-bg').length === 1, {
			answer: (await capturedSince(mark2, 'agent_panel_open'))[0]?.body,
			calls: calls(e),
		});
	});

	it('P8: "+" → Claude Code → the name field → Enter makes the tmux session in the root and opens it', async () => {
		const e = ex!;
		const p0 = await readPanel();
		judge('P8', 'the "+" button is enabled (a local root)', p0.plusDisabled === false, { plusDisabled: p0.plusDisabled });
		try {
			await browser.$('[data-testid="panel-agents"] [data-testid="agents-new"]').click();
		} catch (err) {
			fact('P8', 'webdriver click on "+" threw; the page’s click is used', { error: String(err) });
			await browser.execute(() => document.querySelector<HTMLElement>('[data-testid="panel-agents"] [data-testid="agents-new"]')?.click());
		}
		const menu = await waitFor(readPanel, (q) => q.launchMenu !== null, 5_000);
		must('P8', '"+" opens the kind menu: Claude Code, Codex (both enabled)', canon(menu.value.launchMenu) === canon([{ text: 'Claude Code', enabled: true }, { text: 'Codex', enabled: true }]), { launchMenu: menu.value.launchMenu });
		await browser.execute(() => {
			Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="panel-agents"] .agents-menu-launch [role="menuitem"]'))
				.find((b) => (b.textContent ?? '').trim() === 'Claude Code')
				?.click();
		});
		const field = await waitFor(readPanel, (q) => q.nameInput !== null, 5_000);
		must('P8', `choosing Claude Code opens the name field with the default ${e.tmux.default_new_name} (${e.tmux.session} is taken on the server)`, field.value.nameInput?.value === e.tmux.default_new_name, { nameInput: field.value.nameInput });
		fact('P8', 'the name field has the focus', { focused: field.value.nameInput?.focused });
		const before = await tabs();
		const mark = (await captured()).length;
		await browser.execute(() => {
			document.querySelector('[data-testid="panel-agents"] [data-testid="agents-name-input"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		});
		const made = await waitFor(() => capturedSince(mark, 'agent_panel_new_session'), (l) => l.length > 0 && l[0].body !== null, 15_000);
		const req = made.value[0];
		judge('P8', 'agent_panel_new_session answered ok', !!req && req.ok, { req });
		judge('P8', 'the page sent only the kind and the name ({ kind: "claude", name: "notes-2" }) — no command, path or pane', canon(req?.args) === canon({ kind: 'claude', name: e.tmux.default_new_name }), { args: req?.args });
		const name = e.tmux.default_new_name;
		const sess = await waitFor(() => tmuxOr(e, ['list-sessions', '-F', '#{session_name}\t#{session_path}']), (s) => s.split('\n').includes(`${name}\t${e.root}`), 10_000, 500);
		judge('P8', `the throwaway server has the session ${name} in the root (${e.root})`, sess.ok, { sessions: sess.value });
		const title = `tmux: ${name}`;
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 20_000);
		judge('P8', `a "${title}" tab is in front (a tab added or the empty tab in front used)`, tab.ok, { before, after: tab.value });
		const client = await waitFor(() => clientsOf(e), (c) => c.includes(name), 20_000, 500);
		judge('P8', `the app’s tmux client is attached to ${name}`, client.ok, { clients: client.value });
		const started = await waitFor(() => calls(e), (c) => c.some((x) => x === `start cwd=${e.root} tmux=1`), 30_000, 500);
		judge('P8', 'the fake claude started in that pane, in the root (typed by Vellis: `claude` and Enter)', started.ok, {
			calls: started.value,
			pane: tmuxOr(e, ['list-panes', '-t', `=${name}`, '-F', '#{pane_current_path} #{pane_current_command}']),
		});
		const p = await readPanel();
		judge('P8', 'the name field closed after Enter (no error line)', p.nameInput === null && p.nameError === null, { nameInput: p.nameInput, nameError: p.nameError });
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
					w.codex.key,
					w.bg.key,
				);
			const r = await waitFor(read, (v) => v.row && v.bgRow, 45_000, 500);
			judge('P9', `the Agents window lists the Codex row (${w.codex.key}) within 45 s`, r.value.row, { facts: r.value });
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
