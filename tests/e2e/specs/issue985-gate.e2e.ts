import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	clickExplorerRow,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcBlock,
	waitForAppMounted,
} from '../gate-helpers';

/**
 * Issue #985 — the device gate (AC6): the seven text fields left after #823 also turn off macOS's automatic
 * capitalisation and correction (`autocapitalize="off"`, `autocorrect="off"`) and, like FindBar / GoToBar / Find in
 * Folder, carry `spellcheck="false"` and `autocomplete="off"`. AC7 (added in the second round, 2026-12-10): so does
 * the language field of a code block in the Markdown editing face (`code-lang-chip`, made by
 * src/editor/node-views/index.ts buildPre() with document.createElement — C1).
 *
 * What the gate judges (each judgement = one JSON line in `$VELLIS_GATE_SHOTS/issue985-report.jsonl`, `pass`
 * true / false; a line without `pass` is a fact; `gate: "environment"` = the environment stopped a REQUIRED part,
 * not the product; `gate: "skipped"` = an OPTIONAL part — the real keys — was not run, with the reason):
 *  - C1  the code block's language field (`code-lang-chip`, AC7): code.md (a fenced ```python block) is opened from
 *        the Explorer; a Markdown file opens in the ProseMirror editing face (要件74 2-5 — there is no separate edit
 *        mode to enter), whose code block node view puts the language field in its `<pre>`. Read in the DOM. Real
 *        keys are NOT typed into it: its change event rewrites the fence's language, which would leave the document
 *        dirty (a `skipped` row says so)
 *  - T1  the terminal's search field (TerminalView, `input[aria-label="Find in terminal"]`) of a Terminal session's tab:
 *        File ▸ New Session… (`menu_new_session`) opens the Sessions panel's kind menu, Terminal is chosen (要件111
 *        契約7: no name is asked, a tmux session with the default name on the THROWAWAY tmux server, opened in a tmux
 *        tab whose content is TerminalView — 契約9), then Command + F as a keydown on xterm.js's helper textarea (xterm
 *        hands it to the app's custom key handler, which opens the search bar — 要件76 契約12). Read in the real
 *        WKWebView's DOM
 *  - W1  the Web tab's URL field (WebTabView, `input.web-url[placeholder^="Enter a URL"]`): File ▸ Open URL…
 *        (`menu_open_url`) opens a Web tab with an EMPTY address — no child web view is created, nothing is loaded.
 *        `web_tab_create` / `web_tab_navigate` / `plugin:opener|open_url` are blocked at the fetch layer as well, so
 *        nothing can reach the network even by accident (the number of such attempts is a fact)
 *  - W2  the Web tab's find-in-page field (`input[placeholder="Find in page"]`): Edit ▸ Find (`menu_find`) with the
 *        Web tab in front (要件93 契約7 の 2)
 *  - X1  the Sessions panel's name fields since 要件111 (f): New Session… ▸ Terminal (T1) asked no name — no text field
 *        showed in the Sessions panel (`panel-sessions`) while the session was made —, and the name field that is left,
 *        Rename Session…'s (SessionsPanel, `tmux-rename-input`), on the row of the session T1 made: its row
 *        right-clicked, Rename Session…; closed with Escape (nothing is renamed)
 *  - X2  the same rename field (`tmux-rename-input`) on a session made outside Vellis: the spec starts a session on the
 *        THROWAWAY tmux server (TMUX_TMPDIR under the run's short base, `tmux -S <that socket>` — never the user's
 *        server), right-clicks its row in the Sessions panel, Rename Session…; closed with Escape (nothing is renamed)
 *  - A1  the Agents window's Machines sheet (AgentsWindowView, `machines-filter` and `machines-add-input`):
 *        `agents_show_window` (what the StatusBar's count calls), the webdriver session switches to the window
 *        labelled `agents`, Machines… is pressed (the hosts come from the throwaway home's empty ~/.ssh/config);
 *        closed with Done (no host is added)
 *  For each field: `autocapitalize` and `autocorrect` are "off" (one judgement), `spellcheck` is "false" and
 *  `autocomplete` is "off" (another judgement).
 *  - K   OPTIONAL real keys (scripts/gate-device/realinput.swift `text`, the pid route, pinned to the pid of the build
 *        under test) type TYPED (lower case; a word after a full stop; `teh` followed by a space) into each field of
 *        the document window (T, W, X): its value is exactly TYPED. Not run → a `skipped` row with the reason (no
 *        VELLIS_GATE_REALINPUT, not trusted, the screen locked, the user at the keyboard, the app not frontmost).
 *        The Agents window's fields are not typed into (a second window: `front` / `raise` pick the document window)
 *        — a `skipped` row says so. The control C (as #823) is typed first when real keys run: whether the system
 *        changed an <input> WITHOUT the attributes is in every K row (`control_changed`)
 *  - the last `it` fails when any judgement failed, any REQUIRED part (C1 T1 W1 W2 X1 X2 A1) was stopped by the
 *    environment, or a required gate was never judged, so the wdio exit status is the verdict. `skipped` rows (K)
 *    do not make it red; a K judgement that failed does.
 *
 * Fixtures (run-gate-spec.sh `issue985`): notes.md and code.md (a fenced ```python block, for C1) in the root; a fake
 * `claude` in the throwaway home's ~/.local/bin that lists no session (`agents --json` → `[]`), an app PATH without
 * the folders that hold another `claude`, and a refusal to run when the login shell's PATH (path_helper: /etc/paths,
 * /etc/paths.d) would still find one (as `req94s2b`), so the Agents window never runs the user's Claude Code; TMUX_TMPDIR under a short base (/tmp/v985.XXXXXX; a socket path
 * must stay short), its server killed by the spec's `after` and by the script's trap (with the session New Session…
 * made on it). tmux missing (/opt/homebrew/bin/tmux, /usr/local/bin/tmux) → T1 / X1 / X2 are `environment` rows (a
 * Terminal session needs tmux — 要件111 契約10).
 *
 * Build and run (from the repository root; the binary is a copy outside src-tauri/target, not named `vellis` — lib.sh):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   cp src-tauri/target/debug/vellis <out>/vellis-gate985
 *   xcrun swiftc -O scripts/gate-device/axtool.swift    -o <out>/axtool
 *   xcrun swiftc -O scripts/gate-device/realinput.swift -o <out>/realinput     # optional (K); Accessibility for this terminal
 *   export VELLIS_GATE_BIN=<out>/vellis-gate985 VELLIS_GATE_AXTOOL=<out>/axtool VELLIS_GATE_OUT=<out> [VELLIS_GATE_REALINPUT=<out>/realinput]
 *   scripts/gate-device/run-gate-spec.sh issue985
 *   rm -f ~/Library/Preferences/vellis-gate985.plist     # the unbundled binary's AppKit defaults (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Run on a device on 2026-12-10 (the
 * /verify of e7ee46be): 6 passing, every required judgement of T1 W1 W2 X1 X2 A1 passed. C1 was added after that run
 * and has not been run on a device yet; the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const root = process.env.VELLIS_E2E_INITIAL_ROOT ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const realinput = process.env.VELLIS_GATE_REALINPUT ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_ISSUE985_BASE ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';
const REPORT = 'issue985-report.jsonl';

const pause = (ms: number) => browser.pause(ms);

/** What the real keys type (as #823): lower case, a word after ". " and `teh ` (where the system would act). ASCII only. */
const TYPED = 'abc def. ghi teh jkl';

/** The words and events of the product. */
const NEW_SESSION_EVENT = 'menu_new_session'; // src/lib/layout/tab-menu.ts MENU_NEW_SESSION_EVENT (File ▸ New Session…)
const TERMINAL_KIND = 'Terminal'; // src/lib/tmux-panel.ts TMUX_LAUNCH_LABELS.shell (the kind menu's third item)
const OPEN_URL_EVENT = 'menu_open_url'; // src/lib/web-tab/menu.ts MENU_OPEN_URL_EVENT
const FIND_EVENT = 'menu_find'; // src/lib/find-in-document.ts MENU_FIND_EVENT
const RENAME_SESSION = 'Rename Session…'; // src/lib/sessions/session-rows.ts sessionRowMenuItems
const AGENTS_LABEL = 'agents';

const CODE_DOC = 'code.md'; // run-gate-spec.sh issue985: a fenced ```python block
const CODE_LANG = 'python';

const SEL = {
	mdFace: 'article.viewer [data-testid="markdown-editor"] .ProseMirror',
	codeLangChip: 'article.viewer [data-testid="markdown-editor"] .ProseMirror [data-testid="code-lang-chip"]',
	terminalHelper: '.terminal-view .xterm-helper-textarea',
	terminalSearch: '.terminal-view input[aria-label="Find in terminal"]',
	webUrl: 'input.web-url[placeholder^="Enter a URL"]',
	webFind: 'input[placeholder="Find in page"]',
	/** The Sessions panel (src/components/layout/Sidebar.svelte `panel-{id}`) and its kind menu (SessionsPanel.svelte). */
	sessionsPanel: '[data-testid="panel-sessions"]',
	launchMenu: '.sessions-menu-launch[role="menu"]',
	launchItem: '.sessions-menu-launch[role="menu"] button.sessions-menu-item[role="menuitem"]',
	tmuxRename: '[data-testid="tmux-rename-input"]',
	machinesButton: '[data-testid="agents-machines"]',
	machinesFilter: '[data-testid="machines-filter"]',
	machinesAdd: '[data-testid="machines-add-input"]',
	machinesDone: '[data-testid="machines-done"]',
} as const;

const NO_NETWORK = ['web_tab_create', 'web_tab_navigate', 'plugin:opener|open_url'];
const TMUX_SESSION = 'iss985gate';
const CONTROL_INPUT = 'issue985-control-input';

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
const skips: string[] = [];
const judged = new Set<string>();
const REQUIRED = ['C1', 'T1', 'W1', 'W2', 'X1', 'X2', 'A1'];

const uriOf = (rel: string) => `file://${path.join(root, rel).split(path.sep).join('/')}`;

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
/** The environment, not the product, stopped the REQUIRED `gate` (one row, no `pass`). */
function blocked(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
}
/** An OPTIONAL part (the real keys) was not run (one row, no `pass`); does not make the verdict red. */
function skipped(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	skips.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'skipped', for: gate, reason, ...extra });
}

// --- the tools (pid-pinned child processes, as #823) --------------------------------------------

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

/** A global-domain default, read only; `unset` when the key is not there. */
function globalDefault(key: string): string {
	try {
		return execFileSync('defaults', ['read', '-g', key], { encoding: 'utf8', timeout: 10_000 }).trim();
	} catch {
		return 'unset';
	}
}

let realInputBlocked: string | null = null;
let pid = 0;
let lastOwnInput = 0;
/** T1: the tmux session New Session… ▸ Terminal made (its default name), for X1; null = none. */
let appSession: string | null = null;
/** T1: the most text fields the Sessions panel showed while New Session… ▸ Terminal made the session (X1). */
let newSessionTextFields = 0;

function realInputReason(): string | null {
	if (!realinput) return 'VELLIS_GATE_REALINPUT is not set (real keys are optional for this gate)';
	if (pid === 0) return 'the app pid is unknown (VELLIS_GATE_AXTOOL / VELLIS_GATE_BIN)';
	try {
		const t = ri(['trusted'])[0];
		if (t?.trusted !== true) return 'realinput is not trusted for Accessibility (System Settings ▸ Privacy & Security ▸ Accessibility for this terminal)';
	} catch (e) {
		return `realinput trusted failed: ${String(e)}`;
	}
	return null;
}

interface FrontInfo {
	ok: boolean;
	frontmost: boolean;
	focused_window: { title: string } | null;
}

/** The test app frontmost with a focused window: its OWN window raised by AX if needed. Null = ok, else the reason. */
async function ensureFront(): Promise<string | null> {
	try {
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
		return f.ok ? null : `the test app could not be made frontmost with a focused window (${JSON.stringify(f)})`;
	} catch (e) {
		return `realinput / axtool failed while bringing the test app to the front: ${String(e)}`;
	}
}

function userActive(): string | null {
	let idle: number;
	try {
		idle = Number(ri(['idle'])[0]?.idle_seconds ?? Number.POSITIVE_INFINITY);
	} catch {
		return null;
	}
	if (idle < 2 && Date.now() - lastOwnInput > 4_000) return `the user was at the keyboard or the mouse (HID idle ${idle.toFixed(1)} s); no real key was sent`;
	return null;
}

// --- the throwaway tmux server -----------------------------------------------------------------

const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';
const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';

/** Why the spec must not touch tmux (null = it may): the socket must be under the gate's own base. */
function tmuxRefusal(): string | null {
	if (!tmuxBin) return 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux)';
	if (!base || !tmuxTmp || !tmuxTmp.startsWith(base) || !tmuxSock.startsWith(base)) {
		return `TMUX_TMPDIR (${tmuxTmp}) is not under the gate's throwaway base (${base}); refusing to touch tmux`;
	}
	return null;
}

/** The gate's tmux: always `-S <throwaway socket>` and `-f /dev/null`, never TMUX of this process. */
function tmux(args: string[]): string {
	const refusal = tmuxRefusal();
	if (refusal) throw new Error(refusal);
	return execFileSync(tmuxBin, ['-S', tmuxSock, '-f', '/dev/null', ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: {
			HOME: appHome || os.tmpdir(),
			PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
			LANG: 'en_US.UTF-8',
			TERM: 'xterm-256color',
			SHELL: '/bin/sh',
			TMUX_TMPDIR: tmuxTmp,
		},
	});
}

// --- the page ----------------------------------------------------------------------------------

async function exists(sel: string): Promise<boolean> {
	return browser.execute((s) => document.querySelector(s) !== null, sel);
}
/** Polls `cond` until it holds (true) or the timeout ends (false); no `interval` = wdio's waitforInterval. */
async function until(cond: () => Promise<boolean>, timeout: number, interval?: number): Promise<boolean> {
	return browser
		.waitUntil(cond, { timeout, interval })
		.then(() => true)
		.catch(() => false);
}
async function waitFor(sel: string, timeout = 10_000): Promise<boolean> {
	return until(async () => exists(sel), timeout);
}

interface FieldAttrs {
	found: boolean;
	tag: string | null;
	type: string | null;
	autocapitalize: string | null;
	autocorrect: string | null;
	spellcheck: string | null;
	autocomplete: string | null;
}
async function attrsOf(sel: string): Promise<FieldAttrs> {
	return browser.execute((s) => {
		const el = document.querySelector(s);
		return {
			found: el !== null,
			tag: el?.tagName ?? null,
			type: el?.getAttribute('type') ?? null,
			autocapitalize: el?.getAttribute('autocapitalize') ?? null,
			autocorrect: el?.getAttribute('autocorrect') ?? null,
			spellcheck: el?.getAttribute('spellcheck') ?? null,
			autocomplete: el?.getAttribute('autocomplete') ?? null,
		};
	}, sel);
}

/** The two judgements of one field (the gate's DOM part). */
async function judgeField(gate: string, sel: string, label: string): Promise<void> {
	const a = await attrsOf(sel);
	judge(gate, `${label} has autocapitalize="off" and autocorrect="off" in the DOM`, a.found && a.tag === 'INPUT' && a.autocapitalize === 'off' && a.autocorrect === 'off', { selector: sel, attrs: a });
	judge(gate, `${label} has spellcheck="false" and autocomplete="off" in the DOM`, a.found && a.spellcheck === 'false' && a.autocomplete === 'off', { selector: sel, attrs: a });
}

async function pressEscapeIn(sel: string): Promise<void> {
	await browser.execute((s) => {
		document.querySelector(s)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
	}, sel);
}

async function clearAndFocus(sel: string): Promise<{ focused: boolean; value: string | null }> {
	return browser.execute((s) => {
		const el = document.querySelector<HTMLInputElement>(s);
		if (!el) return { focused: false, value: null };
		el.value = '';
		el.dispatchEvent(new Event('input', { bubbles: true }));
		el.focus();
		return { focused: document.activeElement === el, value: el.value };
	}, sel);
}
async function valueOf(sel: string): Promise<{ value: string | null; focused: boolean }> {
	return browser.execute((s) => {
		const el = document.querySelector<HTMLInputElement>(s);
		return { value: el ? el.value : null, focused: el !== null && document.activeElement === el };
	}, sel);
}

/** Real keys TYPED into `sel`; the value, or null when not run (one `skipped` row for K then). */
async function realType(what: string, sel: string): Promise<{ value: string; facts: unknown } | null> {
	if (realInputBlocked) {
		skipped('K', `${what}: no real keys in this run — ${realInputBlocked}`);
		return null;
	}
	if (screenLocked()) {
		skipped('K', `${what}: the screen is locked (CGSSessionScreenIsLocked)`);
		return null;
	}
	const active = userActive();
	if (active) {
		skipped('K', `${what}: ${active}`);
		return null;
	}
	const front = await ensureFront();
	if (front) {
		skipped('K', `${what}: ${front}`);
		return null;
	}
	const prep = await clearAndFocus(sel);
	if (!prep.focused || prep.value !== '') {
		skipped('K', `${what}: the field could not be emptied and focused before typing`, { prep });
		return null;
	}
	let facts: unknown;
	try {
		facts = ri(['text', String(pid), TYPED])[0];
	} catch (e) {
		skipped('K', `${what}: realinput refused the keys: ${String(e)}`);
		return null;
	}
	lastOwnInput = Date.now();
	await pause(1_500);
	const after = await valueOf(sel);
	if (after.value === null || after.value === '') {
		skipped('K', `${what}: the real keys did not reach the field`, { facts, after });
		return null;
	}
	return { value: after.value, facts };
}

/** The control's value (C): what the system did to an <input type=text> WITHOUT the attributes (null = not typed). */
let controlValue: string | null = null;
function controlFacts(): Record<string, unknown> {
	const changed = controlValue === null ? null : controlValue !== TYPED;
	return {
		control_value: controlValue,
		control_changed: changed,
		note:
			changed === true
				? 'the system changed the control <input> (no attributes), so an unchanged value here is the attributes’ effect'
				: changed === false
					? 'the system did not change the control <input> either: the typed value cannot tell the attributes’ effect here (the DOM is judged in the required gates)'
					: 'the control <input> was not typed',
	};
}

/**
 * File ▸ New Session… ▸ Terminal (要件111 契約7). The panel opens its kind menu only once tmux answered its first read,
 * so the event is sent again until the menu is up. Null = Terminal was chosen; else why not. `textFields` = the most text
 * fields the Sessions panel showed from the choice until the terminal came (契約7 (f): no name is asked).
 */
async function newTerminalSession(): Promise<{ refusal: string | null; textFields: number }> {
	const shown = await until(async () => {
		if (await exists(SEL.launchMenu)) return true;
		await emitMenu(NEW_SESSION_EVENT);
		await pause(700);
		return exists(SEL.launchMenu);
	}, 20_000, 300);
	if (!shown) return { refusal: 'File ▸ New Session… did not open the Sessions panel’s kind menu (Claude Code / Codex / Terminal)', textFields: 0 };
	const clicked = await browser.execute(
		(sel, label) => {
			const b = Array.from(document.querySelectorAll<HTMLButtonElement>(sel)).find((x) => (x.textContent ?? '').trim() === label);
			if (!b || b.disabled) return false;
			b.click();
			return true;
		},
		SEL.launchItem,
		TERMINAL_KIND,
	);
	if (!clicked) return { refusal: `the kind menu had no ${TERMINAL_KIND} item to choose`, textFields: 0 };
	let textFields = 0;
	await until(async () => {
		const n = await browser.execute((s) => document.querySelectorAll(`${s} input[type="text"]`).length, SEL.sessionsPanel);
		textFields = Math.max(textFields, n);
		return exists(SEL.terminalHelper);
	}, 20_000, 100);
	return { refusal: null, textFields };
}

/** Right-click the Sessions panel's row of the tmux session `name`, then Rename Session…; null = its field is up. */
async function openRenameField(name: string): Promise<string | null> {
	const rowFound = await until(
		async () =>
			browser.execute(
				(n) => Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"] .tmux-row-name')).some((e) => (e.textContent ?? '').trim() === n),
				name,
			),
		20_000,
		300,
	);
	if (!rowFound) return `the Sessions panel did not list the session ${name}`;
	const opened = await browser.execute((n) => {
		const row = Array.from(document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"]')).find(
			(r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === n,
		);
		if (!row) return false;
		const r = row.getBoundingClientRect();
		row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 8, clientY: r.top + 4 }));
		return true;
	}, name);
	if (!opened) return `the row of ${name} could not be right-clicked`;
	await pause(300);
	const pressed = await browser.execute((item) => {
		const b = Array.from(document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')).find((x) => (x.textContent ?? '').trim() === item);
		b?.click();
		return b !== undefined;
	}, RENAME_SESSION);
	if (!pressed || !(await waitFor(SEL.tmuxRename, 5_000))) return `Rename Session… did not open the rename field of ${name} (pressed: ${pressed})`;
	return null;
}

/** K for one field of the document window (optional). */
async function typeInto(label: string, sel: string): Promise<void> {
	const typed = await realType(label, sel);
	if (typed) {
		judge('K', `real keys ${JSON.stringify(TYPED)} into ${label}: the value is exactly as typed (nothing capitalised or corrected)`, typed.value === TYPED, {
			value: typed.value,
			facts: typed.facts,
			...controlFacts(),
		});
	}
}

// --- the gates ---------------------------------------------------------------------------------

describe('Issue #985 gate: the terminal search, the Sessions panel, the Web tab and the Agents window’s Machines sheet turn off automatic capitalisation and correction', function () {
	this.timeout(600_000);
	let docHandle = '';

	before(async function () {
		if (!DEVICE) this.skip();
		await waitForAppMounted();
		await installGateRecorder();
		// Prove the fetch-layer block is live before relying on it (as req76 / req80); it clears the block list at the end.
		await assertIpcInterceptionWorks();
		await setIpcBlock(NO_NETWORK);
		docHandle = await browser.getWindowHandle();
		try {
			pid = appPid();
		} catch (e) {
			pid = 0;
			fact('setup', 'the app pid could not be read (only the real keys need it)', { error: String(e) });
		}
		realInputBlocked = realInputReason();
		fact('setup', 'the app is up', {
			root,
			appHome,
			pid,
			base,
			tmuxTmp,
			tmuxSock,
			tmuxBin,
			blocked_ipc: NO_NETWORK,
			real_input: realInputBlocked ?? 'available',
			screen_locked: screenLocked(),
			NSAutomaticCapitalizationEnabled: globalDefault('NSAutomaticCapitalizationEnabled'),
			NSAutomaticSpellingCorrectionEnabled: globalDefault('NSAutomaticSpellingCorrectionEnabled'),
			typed: TYPED,
		});
	});
	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});
	after(async function () {
		if (!DEVICE) return;
		try {
			if (!tmuxRefusal() && fs.existsSync(tmuxSock)) tmux(['kill-server']);
		} catch (e) {
			fact('teardown', 'tmux kill-server failed', { error: String(e) });
		}
		await browser.switchToWindow(docHandle).catch(() => undefined);
		await browser
			.execute((id) => document.getElementById(id)?.remove(), CONTROL_INPUT)
			.catch(() => undefined);
		report(REPORT, { gate: 'teardown', fails, environments, skips });
		await restoreGateRecorder().catch(() => undefined);
	});

	it('C: control — real keys into an <input type=text> WITHOUT the attributes (optional, only with real keys)', async () => {
		if (realInputBlocked) {
			skipped('C', `no real keys in this run — ${realInputBlocked}`);
			return;
		}
		await browser.execute((id) => {
			document.getElementById(id)?.remove();
			const input = document.createElement('input');
			input.type = 'text';
			input.id = id;
			input.setAttribute('style', 'position:fixed;left:8px;top:8px;z-index:2147483647;width:280px;font-size:14px;');
			document.body.append(input);
		}, CONTROL_INPUT);
		const typed = await realType('the control <input>', `#${CONTROL_INPUT}`);
		controlValue = typed?.value ?? null;
		fact('C', `control <input> (no autocapitalize / autocorrect): typed ${JSON.stringify(TYPED)}, value ${JSON.stringify(controlValue)}`, {
			changed: typed ? typed.value !== TYPED : null,
			facts: typed?.facts ?? null,
		});
		await browser.execute((id) => document.getElementById(id)?.remove(), CONTROL_INPUT);
	});

	it('C1: the code block’s language field in the Markdown editing face (code-lang-chip)', async () => {
		try {
			await clickExplorerRow(uriOf(CODE_DOC));
		} catch (e) {
			blocked('C1', `${CODE_DOC} could not be opened from the Explorer: ${String(e)}`);
			return;
		}
		if (!(await waitFor(SEL.codeLangChip, 30_000))) {
			blocked('C1', `opening ${CODE_DOC} did not show the code block's language field in the Markdown editing face`, {
				face: await exists(SEL.mdFace),
				pre: await exists(`${SEL.mdFace} pre`),
			});
			return;
		}
		const shown = await browser.execute((sel) => document.querySelector<HTMLInputElement>(sel)?.value ?? null, SEL.codeLangChip);
		fact('C1', 'the language field of the fenced block', { value: shown, expected: CODE_LANG });
		await judgeField('C1', SEL.codeLangChip, 'the code block’s language field (code-lang-chip)');
		skipped('K', 'the code block’s language field is not typed into: its change event rewrites the fence’s language (the document would become dirty)');
	});

	it('T1: the terminal’s search field (Find in terminal) in a Terminal session’s tab', async () => {
		const refusal = tmuxRefusal();
		if (refusal) {
			blocked('T1', refusal);
			return;
		}
		const made = await newTerminalSession();
		newSessionTextFields = made.textFields;
		if (made.refusal) {
			blocked('T1', made.refusal);
			return;
		}
		if (!(await waitFor(SEL.terminalHelper, 20_000))) {
			blocked('T1', 'File ▸ New Session… ▸ Terminal did not show a terminal (no xterm helper textarea)');
			return;
		}
		try {
			appSession = tmux(['list-sessions', '-F', '#{session_name}']).split('\n').find((s) => s !== '' && s !== TMUX_SESSION) ?? null;
		} catch (e) {
			fact('T1', 'the throwaway tmux server could not be listed', { error: String(e) });
		}
		fact('T1', 'the session New Session… ▸ Terminal made on the throwaway tmux server', { session: appSession });
		// Command + F reaches xterm.js's keydown on its helper textarea; xterm asks the app's custom key handler first.
		await browser.execute((s) => {
			const ta = document.querySelector<HTMLTextAreaElement>(s);
			ta?.focus();
			ta?.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', keyCode: 70, metaKey: true, bubbles: true, cancelable: true }));
		}, SEL.terminalHelper);
		if (!(await waitFor(SEL.terminalSearch, 5_000))) {
			blocked('T1', 'Command + F (a keydown on xterm’s helper textarea) did not open the terminal’s search bar');
			return;
		}
		await judgeField('T1', SEL.terminalSearch, 'the terminal’s search field (Find in terminal)');
		await typeInto('the terminal’s search field', SEL.terminalSearch);
		await pressEscapeIn(SEL.terminalSearch);
	});

	it('W1 / W2: the Web tab’s URL field and its find-in-page field (no page is loaded)', async () => {
		await emitMenu(OPEN_URL_EVENT);
		if (!(await waitFor(SEL.webUrl, 10_000))) {
			blocked('W1', 'File ▸ Open URL… did not show a Web tab with the URL field');
			blocked('W2', 'no Web tab (File ▸ Open URL…)');
			return;
		}
		await judgeField('W1', SEL.webUrl, 'the Web tab’s URL field (input.web-url)');
		await typeInto('the Web tab’s URL field', SEL.webUrl);
		// Leave the address empty again (Return is never pressed, so nothing is navigated).
		await clearAndFocus(SEL.webUrl).catch(() => undefined);

		await emitMenu(FIND_EVENT);
		if (!(await waitFor(SEL.webFind, 5_000))) {
			blocked('W2', 'Edit ▸ Find with the Web tab in front did not open Find in page');
		} else {
			await judgeField('W2', SEL.webFind, 'the Web tab’s find-in-page field (Find in page)');
			await typeInto('the Web tab’s find-in-page field', SEL.webFind);
			await pressEscapeIn(SEL.webFind);
		}
		const ipc = (await readGateRecord()).ipc;
		fact('W', 'calls that could reach the network were blocked (attempts counted)', {
			attempts: ipc.filter((c) => NO_NETWORK.includes(c)),
		});
	});

	it('X1 / X2: the Sessions panel’s name fields — none asked by New Session…, the rename field (a throwaway tmux server)', async () => {
		const refusal = tmuxRefusal();
		if (refusal) {
			blocked('X1', refusal);
			blocked('X2', refusal);
			return;
		}

		// X1: the session T1 made with New Session… ▸ Terminal (no name asked), then its row's Rename Session… field.
		if (appSession === null) {
			blocked('X1', 'T1 made no session with New Session… ▸ Terminal (see T1)');
		} else {
			judge('X1', 'New Session… ▸ Terminal asked no name: no text field showed in the Sessions panel while the session was made (要件111 契約7 (f))', newSessionTextFields === 0, {
				text_fields: newSessionTextFields,
				session: appSession,
			});
			const why = await openRenameField(appSession);
			if (why) {
				blocked('X1', why);
			} else {
				await judgeField('X1', SEL.tmuxRename, `the Sessions panel’s rename field of ${appSession}, made by New Session… (tmux-rename-input)`);
				await typeInto('the Sessions panel’s rename field (the session New Session… made)', SEL.tmuxRename);
				await pressEscapeIn(SEL.tmuxRename);
			}
		}

		// X2: a session made outside Vellis on the same throwaway server.
		try {
			tmux(['new-session', '-d', '-s', TMUX_SESSION, '-x', '100', '-y', '30', '-c', root]);
		} catch (e) {
			blocked('X2', `the throwaway tmux session could not be started: ${String(e)}`);
			return;
		}
		fact('X', 'the sessions on the throwaway tmux server', { sessions: tmux(['list-sessions', '-F', '#{session_name}\t#{session_path}']) });
		const why = await openRenameField(TMUX_SESSION);
		if (why) {
			blocked('X2', why);
			return;
		}
		await judgeField('X2', SEL.tmuxRename, `the Sessions panel’s rename field of ${TMUX_SESSION}, made outside Vellis (tmux-rename-input)`);
		await typeInto('the Sessions panel’s rename field (a session made outside Vellis)', SEL.tmuxRename);
		await pressEscapeIn(SEL.tmuxRename);
		fact('X', 'no session was renamed (Escape)', { sessions: tmux(['list-sessions', '-F', '#{session_name}']) });
	});

	it('A1: the Agents window’s Machines sheet — Filter and Other host', async () => {
		await browser.switchToWindow(docHandle);
		const shown = await invokeFromPage<null>('agents_show_window');
		fact('A', 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
		let handles: string[] = [];
		const found = await until(async () => {
			handles = await browser.getWindowHandles();
			return handles.includes(AGENTS_LABEL);
		}, 15_000, 300);
		if (!found) {
			blocked('A1', 'the window labelled "agents" did not appear after agents_show_window', { handles });
			return;
		}
		try {
			await browser.switchToWindow(AGENTS_LABEL);
		} catch (e) {
			blocked('A1', `the webdriver session could not switch to the Agents window: ${String(e)}`);
			return;
		}
		if (!(await waitFor(SEL.machinesButton, 20_000))) {
			blocked('A1', 'the Agents window shows no Machines… button');
			await browser.switchToWindow(docHandle).catch(() => undefined);
			return;
		}
		await browser.execute((s) => document.querySelector<HTMLElement>(s)?.click(), SEL.machinesButton);
		if (!(await waitFor(SEL.machinesAdd, 15_000))) {
			blocked('A1', 'the Machines sheet did not show its fields (the hosts never came: agents_ssh_hosts)', {
				sheet: await exists('[data-testid="machines-sheet"]'),
				loading: await exists('[data-testid="machines-loading"]'),
			});
			await browser.switchToWindow(docHandle).catch(() => undefined);
			return;
		}
		await judgeField('A1', SEL.machinesFilter, 'the Machines sheet’s Filter (machines-filter)');
		await judgeField('A1', SEL.machinesAdd, 'the Machines sheet’s Other host (machines-add-input)');
		skipped('K', 'the Agents window’s fields are not typed into: it is a second window and the real-key helpers raise the document window');
		await browser.execute((s) => document.querySelector<HTMLElement>(s)?.click(), SEL.machinesDone);
		await browser.switchToWindow(docHandle).catch(() => undefined);
	});

	it('verdict: every judgement passed, no required part was stopped by the environment, every required gate was judged', () => {
		const missing = REQUIRED.filter((g) => !judged.has(g));
		const green = fails.length === 0 && environments.length === 0 && missing.length === 0;
		fact('verdict', green ? 'all judgements passed' : 'not green', { fails, environments, never_judged: missing, skipped: skips });
		const lines = [...fails.map((f) => `failed ${f}`), ...environments.map((e) => `environment ${e}`), ...missing.map((g) => `never judged ${g}`)];
		if (lines.length > 0) throw new Error(`issue985 gate: not green:\n${lines.join('\n')}`);
	});
});
