import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	emitMenu,
	installGateRecorder,
	readCapturedIpc,
	readGateRecord,
	report,
	setIpcBlock,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件111 ステージ1 (the Sessions panel) — the device gate of the 受け入れ基準「実機」(docs/requirements/req-111.md):
 * against the live webview of a webdriver build on a real screen, the window's root ~/w/notes of a throwaway home,
 * a THROWAWAY tmux server and a fake `claude` / `codex` (`scripts/gate-device/run-gate-spec.sh req111s1`).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req111s1-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact, `environment` = the environment stopped that gate — never green):
 *  - N1 (契約7・AC-111-6) File ▸ New Session…'s event (`menu_new_session`, what the native item emits) shows the
 *       Sessions panel (`panel-sessions`) with its kind menu: exactly Claude Code · Codex · Terminal, all enabled, and no
 *       name field. Terminal: `tmux_new_session { name: '', launch: 'shell' }` answers the default name `notes-2` (the
 *       root's folder name `notes` is taken by the fixtures' session), no name was asked; the throwaway server has that
 *       session in the root's folder running only the shell (no `claude` / `codex` was typed); exactly one new tab titled
 *       `notes-2` (the name only, 契約11) is in front and attached (`tmux_open`, a client on it); no `terminal_spawn`, no
 *       `agent_panel_new_session`; the panel's row of that session reads `❯ Terminal` with no state
 *  - N2 (契約7) the panel's “+” (`sessions-new`) ▸ Claude Code: `notes-3`, the fake claude started once in that session,
 *       in the root's folder, with `--name notes-3` (要件113); a tab `notes-3` in front; the row reads `✳ Claude Code`
 *       with a state (the fake says busy → `● Working`)
 *  - N3 (契約7) “+” ▸ Codex: `notes-4`, the fake codex started there; a tab `notes-4` in front (the row's kind is a fact:
 *       the fake codex is a shell script, not a process the Codex reading takes for Codex)
 *  - W1 (契約4・AC-111-4) with the rows of N1–N3 and the fixtures in the panel at its width as it is (the width is a
 *       fact): every name in the rows (`.tmux-row-name`, `.agents-row-name`, `.session-agent-name`) shows at least 48 px,
 *       or all of itself when it is shorter; the list does not scroll sideways
 *  - P1 (契約3 の 2・AC-111-2) in the Terminal session notes-2, `claude` is typed (tmux send-keys through the throwaway
 *       socket = what the user types in its tab): the fake starts in notes-2's pane and lists itself; within the
 *       refresh the row of notes-2 reads `✳ Claude Code` with `● Working`; the tab's title stays `notes-2` (契約11)
 *  - P2 (契約3 の 2) Control + C in notes-2 ends the fake (as `/exit` does): it is gone from the list; within the refresh
 *       the row reads `❯ Terminal` again with no state; the tab's title stays `notes-2`
 *  - C1 (契約12・AC-111-10) the three tabs are closed (each tab's close button): no confirmation is asked (no
 *       `plugin:dialog|*`, no window.confirm; they are blocked meanwhile so no sheet could be left on the screen), no
 *       `tmux_kill_session`; the three sessions are still on the server with no client; the fake claude of notes-3 still
 *       runs and its row stays (`✳ Claude Code`)
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Throwaway things (run-gate-spec.sh req111s1 = the preparation of `req102` plus req111s1-fixtures.sh; the values are
 * in `<home>/.req102/expect.json` and `<home>/.req111/expect.json`):
 *  - the throwaway home (VELLIS_GATE_REQ102_HOME) with the root ~/w/notes, the fakes in ~/.local/bin (the panes' zsh
 *    puts them first on its PATH; run-gate-spec.sh refuses to start when the app's login shell would find a real
 *    `claude` / `codex`)
 *  - the throwaway tmux server (socket `<VELLIS_GATE_REQ102_BASE>/tmux/tmux-<uid>/default`, the app's TMUX_TMPDIR);
 *    the trap kills it by its socket path (the sessions made here and the fakes in them go with it) and deletes the base
 *
 * The user's environment is not touched: every tmux command here runs with `-S <the throwaway socket>` (refused unless
 * it is under the gate's base) and without TMUX / TMUX_PANE; no real `claude` / `codex` runs; nothing is pressed by real
 * input or AX (webdriver clicks and events in the page; keys go to the throwaway server by `send-keys`), so the screen
 * lock or another app's window over this one does not change the result (the lock is recorded as a fact); the dialogs
 * are blocked while the tabs are closed, so no sheet is left on the screen; the app is not brought to the front.
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate111s1 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate111s1"      # outside src-tauri/target, not named vellis (lib.sh)
 *   VELLIS_GATE_BIN="$out/vellis-gate111s1" VELLIS_GATE_OUT="$out" scripts/gate-device/run-gate-spec.sh req111s1
 *   rm -f ~/Library/Preferences/vellis-gate111s1.plist           # the copy's AppKit defaults (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Not run when written (2026-12-19): the
 * red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const FX_HOME = process.env.VELLIS_GATE_REQ102_HOME ?? '';
const BASE = process.env.VELLIS_GATE_REQ102_BASE ?? '';
const REPORT = 'req111s1-report.jsonl';
const pause = (ms: number) => browser.pause(ms);

/** src-tauri/src/menu.rs MENU_NEW_SESSION_EVENT (File ▸ New Session…). */
const MENU_NEW_SESSION_EVENT = 'menu_new_session';
/** $lib/tmux-panel TMUX_LAUNCH_LABELS in the order of the menu (契約7). */
const LAUNCH_LABELS = ['Claude Code', 'Codex', 'Terminal'];
/** $lib/sessions/session-rows: the kind's mark and words, as `.session-kind` reads. */
const KIND_TEXT = { claude: '✳ Claude Code', codex: '◇ Codex', terminal: '❯ Terminal' } as const;
const CAPTURE = ['tmux_new_session', 'tmux_open', 'tmux_kill_session', 'terminal_spawn', 'agent_panel_new_session'];
const DIALOGS = ['plugin:dialog|ask', 'plugin:dialog|confirm', 'plugin:dialog|message'];
/** The refresh of the panel is 2 s (要件95 契約4 の 5) and the agents' reading a few more: a generous bound. */
const KIND_CHANGE_LIMIT_MS = 30_000;
/** The least of a row's name that must show (W1): 6–7 characters (the bound of SessionsPanel.req111-name-width.style.wiring.test.ts). */
const MIN_NAME_PX = 48;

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
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
}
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
	tmux_bin: string;
	tmux_tmpdir: string;
	socket: string;
	calls: string;
	live: string;
}
function readExpect(): Expect {
	const e102 = JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req102', 'expect.json'), 'utf8')) as Record<string, string>;
	const e111 = JSON.parse(fs.readFileSync(path.join(FX_HOME, '.req111', 'expect.json'), 'utf8')) as Record<string, string>;
	return {
		home: e102.home!,
		root: e102.root!,
		tmux_bin: e102.tmux_bin!,
		tmux_tmpdir: e102.tmux_tmpdir!,
		socket: e102.socket!,
		calls: e111.calls!,
		live: e111.live!,
	};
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
const hasSession = (ex: Expect, name: string) => !tmuxOr(ex, ['has-session', '-t', `=${name}`]).startsWith('ERROR');
const clientsOn = (ex: Expect, name: string) =>
	tmuxOr(ex, ['list-clients', '-F', '#{session_name}'])
		.split('\n')
		.filter((s) => s === name);
const sessionPath = (ex: Expect, name: string) => tmuxOr(ex, ['display-message', '-p', '-t', `=${name}:`, '#{session_path}']);
const paneCommands = (ex: Expect, name: string) => tmuxOr(ex, ['list-panes', '-s', '-t', `=${name}`, '-F', '#{pane_current_command}']).split('\n').filter(Boolean);

/** The fake's calls (`<ts> local <args>`), as the text after `local `. */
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
/** The fakes `claude` that registered themselves and still run (what `claude agents --json` lists). */
function liveFakes(ex: Expect): number[] {
	try {
		return fs
			.readdirSync(ex.live)
			.filter((f) => f.endsWith('.json'))
			.map((f) => Number(f.replace(/\.json$/, '')))
			.filter((pid) => {
				try {
					process.kill(pid, 0);
					return true;
				} catch {
					return false;
				}
			});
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

// --- the page --------------------------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
	selected: boolean;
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
				focused: g?.dataset.focused === 'true',
			};
		}),
	);
}
const frontTab = (list: TabInfo[]) => list.find((t) => t.focused && t.selected) ?? null;
const titled = (list: TabInfo[], title: string) => list.filter((t) => t.title === title);

interface PanelFacts {
	present: boolean;
	plus: { present: boolean; disabled: boolean };
	launchMenu: { text: string; enabled: boolean }[] | null;
	textInputs: number;
	notices: string[];
}
async function readPanel(): Promise<PanelFacts> {
	return browser.execute(() => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const panel = document.querySelector('[data-testid="panel-sessions"]');
		const plus = panel?.querySelector<HTMLButtonElement>('[data-testid="sessions-new"]') ?? null;
		const menu = panel?.querySelector('.sessions-menu-launch[role="menu"]') ?? null;
		return {
			present: panel !== null,
			plus: { present: plus !== null, disabled: plus?.disabled ?? true },
			launchMenu: menu
				? Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((b) => ({ text: collapse(b.textContent), enabled: !b.disabled }))
				: null,
			textInputs: panel ? panel.querySelectorAll('input:not([type="checkbox"]), textarea').length : 0,
			notices: panel
				? Array.from(panel.querySelectorAll('[data-testid="tmux-notice"], [data-testid="tmux-error"], [data-testid="agents-click-notice"], [data-testid="agents-notice"]')).map((n) => collapse(n.textContent))
				: [],
		};
	});
}

interface RowFacts {
	present: boolean;
	kind: string;
	status: string | null;
	text: string;
}
async function readRow(id: string): Promise<RowFacts> {
	return browser.execute((tid) => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const row = document.querySelector(`[data-testid="panel-sessions"] [data-testid="tmux-row-${tid}"]`);
		const status = row?.querySelector(`[data-testid="session-status-tmux:${tid}"]`) ?? null;
		return {
			present: row !== null,
			kind: collapse(row?.querySelector(`[data-testid="session-kind-tmux:${tid}"]`)?.textContent),
			status: status ? collapse(status.textContent) : null,
			text: collapse(row?.textContent),
		};
	}, id);
}

/** Click (in the page) an item of the open kind menu by its words. */
async function chooseLaunch(label: string): Promise<boolean> {
	return browser.execute((l) => {
		const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-testid="panel-sessions"] .sessions-menu-launch [role="menuitem"]')).find(
			(b) => (b.textContent ?? '').trim() === l,
		);
		item?.click();
		return item !== undefined;
	}, label);
}
async function pressPlus(): Promise<boolean> {
	return browser.execute(() => {
		const plus = document.querySelector<HTMLButtonElement>('[data-testid="panel-sessions"] [data-testid="sessions-new"]');
		plus?.click();
		return plus !== null;
	});
}
async function closeTab(id: string): Promise<boolean> {
	return browser.execute((tid) => {
		const b = document.querySelector<HTMLElement>(`[data-testid="tab-close-${tid}"]`);
		b?.click();
		return b !== null;
	}, id);
}

const argOf = (c: CapturedIpc, key: string): unknown => (c.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const brief = (list: CapturedIpc[]) => list.map((c) => ({ seq: c.seq, cmd: c.cmd, args: c.args, ok: c.ok, body: c.body }));
async function ipcSince(mark: number): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).slice(mark);
}

// --- the run -------------------------------------------------------------------------------------

describe('要件111 ステージ1 gate: New Session… (3 kinds in tmux), Terminal ⇄ Claude Code, a closed tab leaves its session', function () {
	this.timeout(900_000);
	let ex: Expect | null = null;
	/** The sessions made here: name → tmux id and the tab. */
	const made: Record<'terminal' | 'claude' | 'codex', { name: string; id: string; tab: string } | null> = { terminal: null, claude: null, codex: null };

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		ex = readExpect();
		await installGateRecorder();
		await setIpcCapture(CAPTURE);
		if (process.env.TMUX || process.env.TMUX_PANE) environment('setup', 'TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		fact('setup', 'the app is up with the fixtures', {
			home: FX_HOME,
			base: BASE,
			expect: ex,
			screen_locked: screenLocked(),
			sessions: tmuxOr(ex, ['list-sessions', '-F', '#{session_id} #{session_name} #{session_path}']),
			fakes_listed: liveFakes(ex),
		});
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
	});
	after(async function () {
		if (!DEVICE) return;
		await setIpcBlock([]).catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments });
	});

	/**
	 * Make one session through the open kind menu: choose `label`, then judge the answer, the server, the tab.
	 * `expectedName` is the default name (契約7 の (f)); `launch` the kind sent.
	 */
	async function makeThroughMenu(gate: string, label: string, launch: 'shell' | 'claude' | 'codex', expectedName: string) {
		const e = ex!;
		const before = await tabs();
		const mark = (await readCapturedIpc()).length;
		must(gate, `the kind menu has ${label} and it is chosen`, await chooseLaunch(label));
		const answered = await waitFor(
			() => ipcSince(mark),
			(list) => list.some((c) => c.cmd === 'tmux_new_session' && c.done === true),
			20_000,
		);
		const creates = answered.value.filter((c) => c.cmd === 'tmux_new_session');
		const body = (creates[0]?.body ?? null) as { id?: string; name?: string } | null;
		must(gate, `one tmux_new_session { name: '', launch: '${launch}' } (no name asked), answered`, creates.length === 1 && argOf(creates[0]!, 'name') === '' && argOf(creates[0]!, 'launch') === launch && creates[0]!.ok, {
			tmux_new_session: brief(creates),
		});
		const name = body?.name ?? '';
		const id = body?.id ?? '';
		judge(gate, `the session gets the default name ${expectedName} (the root's folder name, the next free -N)`, name === expectedName, { answer: body });
		const onServer = await waitFor(() => hasSession(e, name), (v) => v, 10_000);
		const real = (p: string) => {
			try {
				return fs.realpathSync(p);
			} catch {
				return `(not a folder: ${p})`;
			}
		};
		judge(gate, `the throwaway server has ${name}, in the root's folder`, onServer.ok && real(sessionPath(e, name)) === real(e.root), {
			session_path: sessionPath(e, name),
			root: e.root,
		});
		const t = await waitFor(tabs, (list) => titled(list, name).length === 1 && frontTab(list)?.title === name, 20_000);
		const tab = titled(t.value, name)[0] ?? null;
		judge(gate, `exactly one new tab titled “${name}” (the name only, 契約11) is in front`, t.ok && titled(before, name).length === 0, { before, after: t.value });
		const attached = await waitFor(() => clientsOn(e, name), (c) => c.length >= 1, 20_000);
		const ipc = await ipcSince(mark);
		const opens = ipc.filter((c) => c.cmd === 'tmux_open');
		judge(gate, `the tab attaches ${name} (tmux_open with that session; a client on it)`, opens.some((c) => argOf(c, 'session') === name && c.ok) && attached.ok, {
			tmux_open: brief(opens),
			clients: attached.value,
		});
		judge(gate, 'no terminal_spawn (no terminal without tmux) and no agent_panel_new_session', !ipc.some((c) => c.cmd === 'terminal_spawn' || c.cmd === 'agent_panel_new_session'), {
			ipc: ipc.map((c) => c.cmd),
		});
		return { name, id, tab: tab?.id ?? '' };
	}

	it('N1: File ▸ New Session… shows the kind menu (Claude Code · Codex · Terminal, no name); Terminal makes notes-2 with the shell only', async () => {
		const e = ex!;
		// The panel answers once tmux answered (the menu waits for it): wait for "+" to be there and enabled.
		const ready = await waitFor(readPanel, (p) => p.present && p.plus.present && !p.plus.disabled, 30_000);
		fact('N1', 'the Sessions panel before the menu', { panel: ready.value });
		await emitMenu(MENU_NEW_SESSION_EVENT);
		const opened = await waitFor(readPanel, (p) => p.launchMenu !== null, 10_000);
		await shot('req111s1-n1-menu').catch(() => undefined);
		must('N1', 'New Session… shows the Sessions panel with its kind menu', opened.ok && opened.value.present, { panel: opened.value });
		judge('N1', 'the menu is exactly Claude Code · Codex · Terminal, all enabled', JSON.stringify(opened.value.launchMenu?.map((i) => i.text)) === JSON.stringify(LAUNCH_LABELS) && (opened.value.launchMenu ?? []).every((i) => i.enabled), {
			menu: opened.value.launchMenu,
		});
		judge('N1', 'no name field in the panel (契約7 (f): the name is not asked)', opened.value.textInputs === 0, { textInputs: opened.value.textInputs });
		const s = await makeThroughMenu('N1', 'Terminal', 'shell', 'notes-2');
		made.terminal = s;
		await pause(1_500); // a shell that starts something would show by now
		const cmds = paneCommands(e, s.name);
		judge('N1', 'the Terminal session runs the shell only (nothing typed into it)', cmds.length === 1 && /^-?(zsh|bash|sh|fish)$/.test(cmds[0]!) && !calls(e).some((c) => c.startsWith('start ') || c.startsWith('codex ')), {
			pane_commands: cmds,
			fake_calls: calls(e),
		});
		const row = await waitFor(() => readRow(s.id), (r) => r.present, 15_000);
		judge('N1', `the panel's row of ${s.name} reads ${KIND_TEXT.terminal} with no state`, row.ok && row.value.kind === KIND_TEXT.terminal && row.value.status === null, { row: row.value });
	});

	it('N2: “+” ▸ Claude Code makes notes-3 and starts the fake claude there with --name notes-3', async () => {
		const e = ex!;
		must('N2', 'the panel’s “+” is pressed', await pressPlus());
		const opened = await waitFor(readPanel, (p) => p.launchMenu !== null, 10_000);
		must('N2', '“+” opens the same kind menu', opened.ok && JSON.stringify(opened.value.launchMenu?.map((i) => i.text)) === JSON.stringify(LAUNCH_LABELS), { menu: opened.value.launchMenu });
		const s = await makeThroughMenu('N2', 'Claude Code', 'claude', 'notes-3');
		made.claude = s;
		const started = await waitFor(() => calls(e).filter((c) => c.startsWith('start ') && c.includes(` name=${s.name} `)), (l) => l.length >= 1, 20_000);
		judge('N2', `the fake claude started once in ${s.name}, in the root's folder, with --name ${s.name} (要件113)`, started.value.length === 1 && started.value[0]!.includes(` cwd=${fs.realpathSync(e.root)} `) && started.value[0]!.endsWith('tmux=1'), {
			calls: calls(e),
		});
		const row = await waitFor(() => readRow(s.id), (r) => r.kind === KIND_TEXT.claude && r.status !== null, KIND_CHANGE_LIMIT_MS);
		judge('N2', `the row of ${s.name} reads ${KIND_TEXT.claude} with a state (● Working)`, row.ok && row.value.status === '● Working', { row: row.value });
	});

	it('N3: “+” ▸ Codex makes notes-4 and starts the fake codex there', async () => {
		const e = ex!;
		must('N3', 'the panel’s “+” is pressed', await pressPlus());
		const opened = await waitFor(readPanel, (p) => p.launchMenu !== null, 10_000);
		must('N3', '“+” opens the kind menu', opened.ok, { menu: opened.value.launchMenu });
		const s = await makeThroughMenu('N3', 'Codex', 'codex', 'notes-4');
		made.codex = s;
		const started = await waitFor(() => calls(e).filter((c) => c.startsWith('codex ')), (l) => l.length >= 1, 20_000);
		judge('N3', `the fake codex started once in ${s.name}, in the root's folder`, started.value.length === 1 && started.value[0]!.endsWith(`cwd=${fs.realpathSync(e.root)}`), { calls: calls(e) });
		fact('N3', 'the row of the Codex session as read (the fake codex is a shell script: its kind is not judged)', { row: await readRow(s.id) });
		await shot('req111s1-n3-three').catch(() => undefined);
	});

	it('W1: the names of the rows are wide enough to read, and the list does not scroll sideways', async () => {
		const read = () =>
			browser.execute(() => {
				const list = document.querySelector<HTMLElement>('[data-testid="panel-sessions"] .sessions-list');
				if (!list) return null;
				const box = list.getBoundingClientRect();
				const right = box.left + list.clientLeft + list.clientWidth;
				const names = [...list.querySelectorAll<HTMLElement>('.tmux-row-name, .agents-row-name, .session-agent-name')].map((el) => {
					const r = el.getBoundingClientRect();
					const text = document.createRange();
					text.selectNodeContents(el);
					return {
						row: el.closest('[data-testid]')?.getAttribute('data-testid') ?? '',
						part: el.className.split(' ')[0] ?? '',
						name: el.textContent ?? '',
						shown: Math.max(0, Math.min(r.right, right) - Math.max(r.left, box.left)),
						whole: text.getBoundingClientRect().width,
					};
				});
				return { window: window.innerWidth, client: list.clientWidth, scroll: list.scrollWidth, names };
			});
		const narrow = (n: { shown: number; whole: number }) => n.shown + 0.5 < Math.min(n.whole, MIN_NAME_PX);
		// A refresh may be half drawn: the panel is read until it is right, or 10 s.
		const seen = await waitFor(read, (v) => v !== null && v.names.length > 0 && !v.names.some(narrow) && v.scroll <= v.client + 1, 10_000);
		await shot('req111s1-w1-names').catch(() => undefined);
		must('W1', 'the panel shows rows with names', seen.value !== null && seen.value.names.length > 0, { read: seen.value });
		const v = seen.value!;
		fact('W1', 'the widths as read (px)', { window: v.window, list_client: v.client, list_scroll: v.scroll, names: v.names });
		judge('W1', `every name shows at least ${MIN_NAME_PX} px, or all of itself`, !v.names.some(narrow), { narrow: v.names.filter(narrow) });
		judge('W1', 'the list does not scroll sideways', v.scroll <= v.client + 1, { list_client: v.client, list_scroll: v.scroll });
	});

	it('P1: claude started in the Terminal session turns its row Claude Code; the tab keeps its name', async () => {
		const e = ex!;
		const s = made.terminal;
		must('P1', 'N1 made the Terminal session', s !== null && s.id !== '');
		const before = liveFakes(e);
		tmux(e, ['send-keys', '-t', `=${s!.name}:`, '-l', 'claude']);
		tmux(e, ['send-keys', '-t', `=${s!.name}:`, 'Enter']);
		const fake = await waitFor(() => liveFakes(e).filter((p) => !before.includes(p)), (l) => l.length === 1, 20_000);
		must('P1', `the fake claude started in ${s!.name} and lists itself`, fake.ok, {
			live: liveFakes(e),
			calls: calls(e),
			pane_commands: paneCommands(e, s!.name),
		});
		const row = await waitFor(() => readRow(s!.id), (r) => r.kind === KIND_TEXT.claude, KIND_CHANGE_LIMIT_MS);
		await shot('req111s1-p1-claude').catch(() => undefined);
		judge('P1', `within the refresh the row of ${s!.name} reads ${KIND_TEXT.claude} with ● Working (Terminal → Claude Code)`, row.ok && row.value.status === '● Working', { row: row.value });
		const t = await tabs();
		judge('P1', `the tab's title stays “${s!.name}” (契約11: the kind does not change it)`, t.some((x) => x.id === s!.tab && x.title === s!.name), { tabs: t });
	});

	it('P2: the fake ends (Control + C) and the row is Terminal again; the tab keeps its name', async () => {
		const e = ex!;
		const s = made.terminal;
		must('P2', 'N1 made the Terminal session', s !== null && s.id !== '');
		const running = liveFakes(e);
		tmux(e, ['send-keys', '-t', `=${s!.name}:`, 'C-c']);
		const gone = await waitFor(
			() => paneCommands(e, s!.name),
			(cmds) => cmds.length === 1 && /^-?(zsh|bash|sh|fish)$/.test(cmds[0]!),
			15_000,
		);
		must('P2', `the fake in ${s!.name} ended (its pane runs the shell again)`, gone.ok, { pane_commands: gone.value, live_before: running, live_after: liveFakes(e) });
		const row = await waitFor(() => readRow(s!.id), (r) => r.kind === KIND_TEXT.terminal && r.status === null, KIND_CHANGE_LIMIT_MS);
		await shot('req111s1-p2-terminal').catch(() => undefined);
		judge('P2', `within the refresh the row of ${s!.name} reads ${KIND_TEXT.terminal} with no state (Claude Code → Terminal)`, row.ok, { row: row.value });
		const t = await tabs();
		judge('P2', `the tab's title stays “${s!.name}”`, t.some((x) => x.id === s!.tab && x.title === s!.name), { tabs: t });
	});

	it('C1: closing the three tabs asks nothing, ends no session, and the sessions stay (the fake claude too)', async () => {
		const e = ex!;
		const all = [made.terminal, made.claude, made.codex].filter((x): x is { name: string; id: string; tab: string } => x !== null && x.tab !== '');
		must('C1', 'N1〜N3 made three sessions with tabs', all.length === 3, { made });
		const claudeFakes = liveFakes(e);
		const recBefore = await readGateRecord();
		const mark = (await readCapturedIpc()).length;
		// A confirmation would put a sheet on the screen: blocked while the tabs close (recorded, answered with an error).
		await setIpcBlock(DIALOGS);
		for (const s of all) {
			must('C1', `the close button of the tab “${s.name}” is pressed`, await closeTab(s.tab));
			await waitFor(tabs, (list) => !list.some((x) => x.id === s.tab), 10_000);
		}
		await pause(2_500); // a late kill or dialog would show by now
		await setIpcBlock([]);
		const recAfter = await readGateRecord();
		const after = await tabs();
		judge('C1', 'the three tabs are gone', all.every((s) => !after.some((x) => x.id === s.tab)), { tabs: after });
		const newIpc = recAfter.ipc.slice(recBefore.ipc.length);
		const newDialogs = recAfter.dialogs.slice(recBefore.dialogs.length);
		judge('C1', 'no confirmation was asked (no plugin:dialog|*, no window.confirm)', !newIpc.some((c) => c.startsWith('plugin:dialog|')) && newDialogs.length === 0, { ipc: newIpc, dialogs: newDialogs });
		const kills = (await ipcSince(mark)).filter((c) => c.cmd === 'tmux_kill_session');
		judge('C1', 'no tmux_kill_session', kills.length === 0, { tmux_kill_session: brief(kills) });
		const left = await waitFor(
			() => all.map((s) => ({ name: s.name, has: hasSession(e, s.name), clients: clientsOn(e, s.name).length })),
			(list) => list.every((x) => x.has && x.clients === 0),
			15_000,
		);
		judge('C1', 'the three sessions are still on the server, with no client (closing only detaches, 契約12)', left.ok, { sessions: left.value });
		judge('C1', 'the fake claude of notes-3 still runs', claudeFakes.length >= 1 && claudeFakes.every((p) => liveFakes(e).includes(p)), { before: claudeFakes, after: liveFakes(e) });
		const claudeRow = made.claude ? await waitFor(() => readRow(made.claude!.id), (r) => r.present && r.kind === KIND_TEXT.claude, 15_000) : null;
		judge('C1', `the row of ${made.claude?.name ?? 'notes-3'} stays, ${KIND_TEXT.claude}`, claudeRow?.ok === true, { row: claudeRow?.value });
		await shot('req111s1-c1-closed').catch(() => undefined);
	});

	it('the verdict: no judgement failed and no gate was stopped by the environment', () => {
		if (!DEVICE) return;
		if (fails.length > 0 || environments.length > 0) throw new Error(`fails: ${fails.join(' | ')}; environment: ${environments.join(' | ')}`);
	});
});
