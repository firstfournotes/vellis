import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitEvent,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件111 ステージ2 AC-111-15 (docs/requirements/req-111.md 契約19: the window of an ssh root gets 契約1〜16 too — its sessions
 * live in the machine's tmux, the way of 要件108; Open in Terminal and New Session… ▸ Terminal make sessions there as well; no
 * tmux there → nothing is made and the panel says so; Show All has no effect; only fixed commands run there), on a real
 * device, driven against the live webview of a webdriver build (`scripts/gate-device/run-gate-spec.sh req111s2`).
 *
 * Prepared as `req108s2 panel` plus this gate's own scenes (scripts/gate-device/req108s2-fixtures.sh `… panel req111s2`: the SSH
 * side's tmux session g111-wt with an agent in it, in the worktree outside the root, and the empty folder <root>/gone — not made
 * for req108s2; `<base>/expect.json`): the window's root is
 * the disposable sshd's ssh://vellis-e2e<home>/w/proj108 (src/ and docs/ in it), the SSH side's tmux is a throwaway server
 * (TMUX_TMPDIR=<base>/rtmux through sshd's SetEnv; this spec's tmux always `-S <the socket under the base>`), found there as
 * <home>/.local/bin/tmux; every ssh the app's terminals run goes through the login shell's logging wrapper (`ssh.log`).
 * No operator and no real input: buttons and menu items are clicked in the page, events are emitted.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req111s2-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact, `environment` = the environment stopped that gate — never green):
 *  - G4 (契約19 Show All) the Sessions panel of the ssh root's window has no Show All (`tmux-show-all`)
 *  - G1 (契約19・7 New Session… ▸ Terminal) “+” ▸ Terminal: `tmux_new_session` { name: '', launch: shell } (no folder) answers
 *       the default name (the root's folder name `proj108`, or `-2`… among the SSH side's sessions); the SSH side gains exactly
 *       that session, its #{session_path} the root; a tab `<name>` in front, its tooltip `tmux: <name> on vellis-e2e`, with a
 *       client on it; no `terminal_spawn` (no terminal tab of the login shell); every new `-t` line of the ssh wrapper is the
 *       tmux attach (`-t vellis-e2e '<tmux>' -u attach-session -t '<ID>'`)
 *  - G2 (契約19・8 Open in Terminal) Open in Terminal on the tree's `docs` (ssh://…/docs): `tmux_new_session` { name: '',
 *       launch: shell, folder: ssh://…/docs } answers the default name of that folder (`docs`, or `-2`…); the SSH side gains
 *       exactly that session, its #{session_path} and its pane's #{pane_current_path} are <root>/docs; a tab `<name>` in front
 *       (tooltip `tmux: <name> on vellis-e2e`) with a client on it; no `terminal_spawn`, no `-t` line of the wrapper but the
 *       tmux attach (the `ssh -t` login shell of 要件76 契約6 is gone — req76-stage2-gate ssh S3, req107 ssh G5 moved here);
 *       the window's title (as Rust set it) `proj108 — ssh: vellis-e2e` (AC-107-8)
 *  - G6 (契約9・19 ※ the links are used as they are: a relative link in that tab starts from its pane's folder — req76-stage2-gate
 *       ssh S2's `./guide.md` → `<root>/docs/guide.md`, moved here) `tmux_pane_path` of the tab's terminal (the id `tmux_open`
 *       answered) is <root>/docs
 *  - G7 (契約2・6・19: a session of the machine's tmux in a worktree outside the root, an agent in it) the panel has exactly one
 *       tmux row `g111-wt`, a Claude Code one that names its agent `g111-wt-agent`, and no other row of that agent
 *  - G8 (契約8・19) Open in Terminal on `gone`, deleted on the SSH side after its menu is opened (so its row is still there):
 *       tmux_new_session { folder: ssh://…/gone } fails with `Folder not found: <root>/gone.`, the panel says that one line, the
 *       SSH side gains no session, no tab is added, no `terminal_spawn`, no new `-t` line of the wrapper
 *  - G5 (契約19・10・AC-111-9 on the ssh root) the SSH side without tmux (the spec moves <home>/.local/bin/tmux aside and leaves
 *       <home>/.g111-no-tmux, which the fake home's .zshrc reads: the login shell's PATH drops every folder holding a tmux;
 *       checked over ssh first, else `environment`): the panel shows exactly the two lines `tmux is not installed.` and
 *       `Install it with: brew install tmux`, no row of a session, “+” greyed; Open in Terminal on `src` then makes nothing —
 *       `tmux_new_session` fails, no tab is added, the SSH side gains no session, no `terminal_spawn`, no new `-t` line of the
 *       wrapper (no login shell is opened), and the panel still shows exactly the two lines (the failure is not added as a third
 *       line). Both are put back afterwards (and in `after`)
 *  - the last `it` fails when any judgement failed or any gate was stopped by the environment
 *
 * The drop of a tree row onto a session's tab (17 の (b)), the default name's retry and the fixed commands with the folder are
 * judged by the unit tests (src/lib/layout/drop.req111s2.acceptance.test.ts, src-tauri/tests/acceptance_req111s2.rs); “+” ▸ Claude
 * Code on the ssh root by req108-stage2-gate panel G5.
 *
 * The user's environment is not touched: as req108-stage2-gate (the throwaway tmux servers by their socket paths only, the
 * disposable sshd on 127.0.0.1 with its own config / known_hosts / key, no real claude). The files moved and made in G5 and the
 * empty folder deleted in G8 are in the sshd's fake home only (checked to be the fixtures' home under the run's temp dir).
 *
 * Build and run (from the repository root; tauri-webdriver on PATH):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate111s2 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate111s2"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   export VELLIS_GATE_BIN="$out/vellis-gate111s2" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out"
 *   scripts/gate-device/run-gate-spec.sh req111s2
 *   rm -f ~/Library/Preferences/vellis-gate111s2.plist   # the copy's AppKit defaults (lib.sh)
 * Runs only under run-gate-spec.sh (VELLIS_GATE_DEVICE=1); self-skipping otherwise. Not run on a device when written
 * (2026-12-20; the app had not been changed yet): the red / green verdict belongs to the test runner.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'panel';
const REPORT = 'req111s2-report.jsonl';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ108S2_BASE ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const sshdDir = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';
const appRootUri = process.env.VELLIS_E2E_SSH_URI ?? '';

/** `<base>/expect.json` (req108s2-fixtures.sh): the fields this spec reads. */
interface Expect {
	variant: string;
	home: string;
	alias: string;
	proj: string;
	proj_src: string;
	proj_docs: string;
	wt: string;
	ltmux: string;
	rtmux: string;
	rsock: string;
	tmux: string;
	remote_tmux: string;
	ssh_log: string;
	sshd_dir: string;
	root_uri: string;
	/** The scenes of `req111s2` alone: the tmux session in the worktree outside the root, its agent, and the folder G8 deletes. */
	wt_session: string;
	wt_session_agent: string;
	proj_gone: string;
}
let X: Expect;

// The words and events of the product.
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
const SESSIONS_PANEL_ID = 'sessions';
const TERMINAL_LABEL = 'Terminal';
const OPEN_IN_TERMINAL = 'Open in Terminal';
/** $lib/tmux-panel TMUX_NOT_INSTALLED_MESSAGE / TMUX_INSTALL_HINT (契約10: the two lines, the same as This Mac's). */
const TMUX_NOT_INSTALLED = 'tmux is not installed.';
const TMUX_INSTALL_HINT = 'Install it with: brew install tmux';
/** AC-107-8: the window of an ssh root is `<root> — ssh: <host>`. */
const SSH_SEPARATOR = ' — ssh: ';
const sessionTabTitle = (session: string) => session;
const remoteTabTooltip = (session: string) => `tmux: ${session} on ${X.alias}`;
/** Rust default_tmux_session_name: the folder's name, or the first of `-2`, `-3`… no session has. */
function defaultSessionName(folder: string, existing: string[]): string {
	if (!existing.includes(folder)) return folder;
	for (let n = 2; ; n++) if (!existing.includes(`${folder}-${n}`)) return `${folder}-${n}`;
}
const CAPTURE = ['agent_panel_list', 'tmux_list', 'tmux_new_session', 'tmux_open', 'terminal_spawn', 'tmux_pane_path'];

const pause = (ms: number) => browser.pause(ms);
const trimSlash = (s: string) => s.replace(/\/+$/, '');

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];
const environments: string[] = [];
function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, variant: VARIANT, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, variant: VARIANT, item, ...extra });
}
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): void {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
}
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}
async function waitFor<T>(read: () => Promise<T> | T, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}

// --- the SSH side's throwaway tmux server ------------------------------------------------------------

/** The gate's tmux on the SSH side: always `-S <the throwaway socket under the base>`, never TMUX, never the user's server. */
function tmux(args: string[]): string {
	if (!base || !X.rsock.startsWith(`${base}/`) || !X.rtmux.startsWith(`${base}/`)) {
		throw new Error(`refusing tmux: the socket ${X.rsock} is not under the gate's base ${base}`);
	}
	return execFileSync(X.tmux, ['-S', X.rsock, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: X.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', TMUX_TMPDIR: X.rtmux },
	});
}
function tmuxOr(args: string[]): string {
	try {
		return tmux(args).trim();
	} catch (e) {
		return `ERROR: ${String(e)}`;
	}
}
interface ServerSession {
	id: string;
	name: string;
	path: string;
}
function serverSessions(): ServerSession[] {
	try {
		return tmux(['list-sessions', '-F', '#{session_id}\t#{session_path}\t#{session_name}'])
			.split('\n')
			.filter(Boolean)
			.map((l) => {
				const [id, p, ...rest] = l.split('\t');
				return { id: id ?? '', path: p ?? '', name: rest.join('\t') };
			});
	} catch {
		return [];
	}
}
const sessionOn = (name: string) => serverSessions().find((s) => s.name === name) ?? null;
function clientsOf(id: string): string[] {
	try {
		return tmux(['list-clients', '-t', id, '-F', '#{client_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}

// --- the logs of the fixtures ----------------------------------------------------------------------

function linesOf(file: string): string[] {
	try {
		return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
/** The lines the `ssh` wrapper of the login shell logged ("$*" of each `ssh` the app's terminals ran). */
const sshLog = () => linesOf(X.ssh_log);
/** The wrapper logs "$*": `-t`, the host, and the remote command as one word: '<tmux>' -u attach-session -t '<ID>'. */
function isTmuxAttachLine(line: string): boolean {
	const prefix = `-t ${X.alias} '/`;
	return line.startsWith(prefix) && /' -u attach-session -t '\$\d+'$/.test(line);
}
/** A line of the wrapper that is an interactive `ssh -t` (a terminal's login shell over ssh, or the tmux attach). */
const isTtyLine = (line: string) => /(^|\s)-t(\s|$)/.test(line);

// --- the page ----------------------------------------------------------------------------------------

interface TabInfo {
	id: string;
	title: string;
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
const titled = (list: TabInfo[], title: string) => list.filter((t) => t.title === title);
const sameTabs = (a: TabInfo[], b: TabInfo[]) => a.length === b.length && a.every((x) => b.some((y) => y.id === x.id));

interface PanelView {
	present: boolean;
	tmuxRows: string[];
	/** Every line the panel shows: each `.sessions-line` and each line of `tmux-notice`. */
	lines: string[];
	noticeLines: string[];
	plusDisabled: boolean | null;
	showAll: boolean;
	launchMenu: { text: string; enabled: boolean }[] | null;
}
const PANEL_SECTION = '[data-testid="panel-sessions"]';
const PANEL = `${PANEL_SECTION} .sessions-panel`;
async function readPanel(): Promise<PanelView> {
	return browser.execute((sectionSel) => {
		const collapse = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
		const section = document.querySelector(sectionSel);
		const panel = section?.querySelector('.sessions-panel') ?? null;
		const noticeLines = panel ? Array.from(panel.querySelectorAll('[data-testid="tmux-notice"] p')).map((e) => collapse(e.textContent)) : [];
		const menu = panel?.querySelector('.sessions-menu-launch[role="menu"]');
		const plus = panel?.querySelector<HTMLButtonElement>('[data-testid="sessions-new"]') ?? null;
		return {
			present: panel !== null,
			tmuxRows: panel ? Array.from(panel.querySelectorAll('.sessions-list .session-row[data-testid^="tmux-row-"] .tmux-row-name')).map((e) => collapse(e.textContent)) : [],
			lines: panel ? [...Array.from(panel.querySelectorAll('.sessions-line')).map((e) => collapse(e.textContent)), ...noticeLines] : [],
			noticeLines,
			plusDisabled: plus ? plus.disabled : null,
			showAll: section?.querySelector('[data-testid="tmux-show-all"]') != null,
			launchMenu: menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).map((b) => ({ text: collapse(b.textContent), enabled: !b.disabled })) : null,
		};
	}, PANEL_SECTION);
}
async function ensurePanel(gate: string): Promise<PanelView> {
	let v = await readPanel();
	if (!v.present) {
		await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
		v = (await waitFor(readPanel, (x) => x.present, 10_000)).value;
	}
	must(gate, 'the Sessions panel is shown in the window', v.present);
	return v;
}
/** Hide and show the panel again (the panel reads its machine at once when it is shown again). */
async function togglePanelTwice(): Promise<void> {
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
	await waitFor(readPanel, (x) => !x.present, 5_000);
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, SESSIONS_PANEL_ID);
	await waitFor(readPanel, (x) => x.present, 5_000);
}
interface RowView {
	/** A tmux session's row, or an agent's (a child row of a session, or one outside tmux). */
	type: 'tmux' | 'agent';
	name: string;
	/** A tmux row's leading agent, when it is not the session's name. */
	agentName: string | null;
	kind: string;
	text: string;
}
async function readRows(): Promise<RowView[]> {
	return browser.execute((sel) => {
		const collapse = (t: string | null | undefined) => (t ?? '').replace(/\s+/g, ' ').trim();
		return Array.from(document.querySelectorAll<HTMLElement>(`${sel} .sessions-list .session-row`)).map((el) => {
			const tmux = (el.dataset.testid ?? '').startsWith('tmux-row-');
			const agentName = el.querySelector('.session-agent-name');
			return {
				type: tmux ? ('tmux' as const) : ('agent' as const),
				name: collapse(el.querySelector(tmux ? '.tmux-row-name' : '.agents-row-name')?.textContent),
				agentName: agentName ? collapse(agentName.textContent) : null,
				kind: collapse(el.querySelector('.session-kind')?.textContent),
				text: collapse(el.textContent),
			};
		});
	}, PANEL);
}
async function clickInPanel(selector: string): Promise<boolean> {
	return browser.execute(
		(sel, s) => {
			const el = document.querySelector(sel)?.querySelector<HTMLElement>(s);
			if (!el) return false;
			el.click();
			return true;
		},
		PANEL,
		selector,
	);
}
async function clickLaunchItem(label: string): Promise<boolean> {
	return browser.execute(
		(sel, l) => {
			const item = Array.from(document.querySelectorAll<HTMLButtonElement>(`${sel} .sessions-menu-launch[role="menu"] [role="menuitem"]`)).find((b) => (b.textContent ?? '').trim() === l);
			if (!item) return false;
			item.click();
			return true;
		},
		PANEL,
		label,
	);
}
/**
 * The tree row `uri`'s context menu ▸ Open in Terminal (a contextmenu event and a click in the page). `beforeClick` runs with the
 * menu open, just before the item is clicked.
 */
async function openInTerminalFromTree(gate: string, uri: string, beforeClick: () => void = () => undefined): Promise<void> {
	await waitForExplorerRow(uri, { timeout: 60_000 });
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
	beforeClick();
	const clicked = await browser.execute((label) => {
		const it = Array.from(document.querySelectorAll<HTMLButtonElement>('.context-menu .context-menu-item')).find((b) => (b.textContent ?? '').trim() === label);
		it?.click();
		return !!it;
	}, OPEN_IN_TERMINAL);
	must(gate, `“${OPEN_IN_TERMINAL}” is clicked`, clicked);
}

// --- the IPC of the page -----------------------------------------------------------------------------

const argOf = (c: CapturedIpc | null | undefined, key: string): unknown => (c?.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const bodyOf = (c: CapturedIpc | null | undefined): Record<string, unknown> => (c?.body && typeof c.body === 'object' ? (c.body as Record<string, unknown>) : {});
const isAnswered = (c: CapturedIpc) => c.done === true;
async function ipcMark(): Promise<number> {
	return (await readCapturedIpc()).length;
}
async function ipcAfter(mark: number, cmd?: string): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).slice(mark).filter((c) => cmd === undefined || c.cmd === cmd);
}
async function answered(mark: number, cmd: string, timeout: number): Promise<CapturedIpc | null> {
	const r = await waitFor(() => ipcAfter(mark, cmd), (l) => l.some(isAnswered), timeout);
	return r.value.find(isAnswered) ?? null;
}
const brief = (list: CapturedIpc[]) => list.map((c) => ({ seq: c.seq, cmd: c.cmd, args: c.args, ok: c.ok, body: c.body }));

function screenLocked(): boolean {
	try {
		const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8', timeout: 10_000 });
		return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
	} catch {
		return false;
	}
}

// --- G5: the SSH side without tmux ----------------------------------------------------------------------

const noTmuxMark = () => path.join(X.home, '.g111-no-tmux');
const homeTmux = () => path.join(X.home, '.local', 'bin', 'tmux');
const homeTmuxAside = () => path.join(X.home, '.local', 'bin', 'tmux.g111-aside');
/** The files G5 touches are the fixtures' fake home's (under the sshd of this run), never the user's. */
function inFakeHome(file: string): boolean {
	return !!X.home && !!sshHome && X.home === fs.realpathSync(sshHome) && file.startsWith(`${X.home}/`) && X.home.startsWith(`${fs.realpathSync(sshdDir)}/`);
}
function takeTmuxAway(): void {
	for (const f of [noTmuxMark(), homeTmux(), homeTmuxAside()]) if (!inFakeHome(f)) throw new Error(`refusing: ${f} is not in the sshd's fake home`);
	fs.writeFileSync(noTmuxMark(), 'req111s2 G5\n');
	if (fs.lstatSync(homeTmux(), { throwIfNoEntry: false })) fs.renameSync(homeTmux(), homeTmuxAside());
}
function putTmuxBack(): void {
	if (!X || !inFakeHome(noTmuxMark())) return;
	fs.rmSync(noTmuxMark(), { force: true });
	if (fs.lstatSync(homeTmuxAside(), { throwIfNoEntry: false }) && !fs.lstatSync(homeTmux(), { throwIfNoEntry: false })) fs.renameSync(homeTmuxAside(), homeTmux());
}
/** Over the disposable ssh, the folders where the app's remote read would look for tmux (the login shell's PATH and ~/.local/bin) that hold one. */
function remoteTmuxFolders(): { found: string[]; path: string } {
	const out = execFileSync(
		path.join(X.sshd_dir, 'bin', 'ssh'),
		['-o', 'ConnectTimeout=10', X.alias, `"$SHELL" -ilc 'printf "__P__%s__P__" "$PATH"' </dev/null 2>/dev/null`],
		{ encoding: 'utf8', timeout: 30_000, env: { HOME: X.home, PATH: '/usr/bin:/bin' } },
	);
	const p = /__P__(.*)__P__/.exec(out)?.[1] ?? '';
	const dirs = [...p.split(':'), path.join(X.home, '.local', 'bin')].filter((d) => d.startsWith('/'));
	const found = dirs.filter((d) => {
		try {
			fs.accessSync(path.join(d, 'tmux'), fs.constants.X_OK);
			return fs.statSync(path.join(d, 'tmux')).isFile();
		} catch {
			return false;
		}
	});
	return { found, path: p };
}

// =======================================================================================
describe('要件111 ステージ2 AC-111-15 gate: the sessions of an ssh root’s window live in its machine’s tmux', function () {
	this.timeout(900_000);
	let usable = false;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_REQ108S2_BASE: base, VELLIS_E2E_SSH_HOME: sshHome, VELLIS_E2E_SSHD_DIR: sshdDir, TMUX_TMPDIR: appTmuxTmp, VELLIS_E2E_SSH_URI: appRootUri })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req111s2)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(base, 'expect.json'), 'utf8')) as Expect;
		const refuse = (reason: string, extra: Record<string, unknown> = {}) => {
			environment('setup', reason, extra);
			throw new Error(`environment (setup): ${reason}`);
		};
		if (X.variant !== 'panel') refuse(`the fixtures were made for ${X.variant}, not panel`);
		if (process.env.TMUX || process.env.TMUX_PANE) refuse('TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		if (appTmuxTmp !== X.ltmux) refuse(`the app's TMUX_TMPDIR (${appTmuxTmp}) is not the gate's This Mac folder ${X.ltmux}; refusing to touch tmux`);
		if (!X.rtmux.startsWith(`${base}/`) || !X.ltmux.startsWith(`${base}/`)) refuse('the tmux folders are not under the base; refusing');
		if (X.home !== fs.realpathSync(sshHome)) refuse(`the fixtures' home ${X.home} is not the sshd's fake home ${sshHome}`);
		if (fs.realpathSync(sshdDir) !== X.sshd_dir) refuse(`the fixtures' sshd ${X.sshd_dir} is not this run's ${sshdDir}`);
		if (appRootUri !== X.root_uri) refuse(`the app's root ${appRootUri} is not the fixtures' ${X.root_uri}`);
		const sshdConfig = fs.readFileSync(path.join(sshdDir, 'sshd', 'sshd_config'), 'utf8');
		const setEnv = sshdConfig.split('\n').find((l) => l.startsWith('SetEnv ')) ?? '';
		if (!setEnv.split(/\s+/).includes(`TMUX_TMPDIR=${X.rtmux}`)) refuse('the sshd does not set TMUX_TMPDIR to the gate’s SSH folder; refusing', { setEnv });
		if (!sshdConfig.split('\n').includes('ListenAddress 127.0.0.1')) refuse('the sshd does not listen on 127.0.0.1 only; refusing');
		putTmuxBack();
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(CAPTURE);
		const lock = await waitFor(() => screenLocked(), (l) => !l, 120_000, 5_000);
		usable = !lock.value;
		if (lock.value) environment('setup', 'the screen is locked (CGSSessionScreenIsLocked) for 2 minutes; nothing was run');
		fact('setup', 'the app is up with the fixtures', { expect: X, setEnv, remote: serverSessions() });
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
		try {
			putTmuxBack();
		} catch (e) {
			report(REPORT, { gate: 'teardown', variant: VARIANT, error: `putting tmux back: ${String(e)}` });
		}
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails, environments, ssh_log: X ? sshLog() : null, remote: X ? serverSessions() : null });
	});

	it('G4: the Sessions panel of the ssh root’s window has no Show All (契約19)', async function () {
		if (!usable) return this.skip();
		await ensurePanel('G4');
		const listed = await waitFor(readPanel, (v) => v.tmuxRows.length > 0 || v.lines.length > 0, 60_000, 500);
		fact('G4', 'the panel as read', { view: listed.value });
		judge('G4', 'no Show All (`tmux-show-all`) in the panel', listed.value.present && !listed.value.showAll, { view: listed.value });
	});

	it('G1: “+” ▸ Terminal makes a session in the root on the machine and opens its tab — no terminal of the login shell (契約19・7)', async function () {
		if (!usable) return this.skip();
		await ensurePanel('G1');
		const before = await tabs();
		const serverBefore = serverSessions();
		const want = defaultSessionName(path.basename(X.proj), serverBefore.map((s) => s.name));
		const sshBefore = sshLog().length;
		const mark = await ipcMark();
		must('G1', '“+” is pressed', await clickInPanel('[data-testid="sessions-new"]'));
		const menu = await waitFor(readPanel, (v) => (v.launchMenu ?? []).length > 0, 10_000);
		must('G1', `its menu has ${TERMINAL_LABEL}, enabled`, (menu.value.launchMenu ?? []).some((m) => m.text === TERMINAL_LABEL && m.enabled), { menu: menu.value.launchMenu });
		must('G1', `“${TERMINAL_LABEL}” is pressed`, await clickLaunchItem(TERMINAL_LABEL));
		const made = await answered(mark, 'tmux_new_session', 60_000);
		const answer = bodyOf(made);
		judge('G1', `tmux_new_session is asked with { name: '', launch: shell } (no folder) and answers the default name “${want}”`, !!made && made.ok && argOf(made, 'name') === '' && argOf(made, 'launch') === 'shell' && argOf(made, 'folder') === undefined && answer.name === want, { ipc: made && brief([made]), want });
		const name = typeof answer.name === 'string' ? answer.name : want;
		const onServer = await waitFor(async () => sessionOn(name), (s) => s !== null, 20_000);
		const added = serverSessions().filter((s) => !serverBefore.some((b) => b.id === s.id));
		judge('G1', `the SSH side gains exactly one session, ${name}, with the id the answer gave`, onServer.ok && added.length === 1 && added[0]!.name === name && answer.id === added[0]!.id, { added, answer_id: answer.id });
		judge('G1', `its #{session_path} is the root’s path ${X.proj}`, !!onServer.value && trimSlash(onServer.value.path) === trimSlash(X.proj), { session: onServer.value });
		const title = sessionTabTitle(name);
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
		judge('G1', `a tab “${title}” is made and in front, its tooltip “${remoteTabTooltip(name)}”`, tab.ok && titled(before, title).length === 0 && titled(tab.value, title).length === 1 && frontTab(tab.value)?.tooltip === remoteTabTooltip(name), { before, after: tab.value });
		const clients = await waitFor(async () => (onServer.value ? clientsOf(onServer.value.id) : []), (c) => c.length >= 1, 30_000);
		judge('G1', `the SSH side’s server has a client on ${name}`, clients.ok, { clients: clients.value });
		const spawns = await ipcAfter(mark, 'terminal_spawn');
		judge('G1', 'no terminal_spawn (no terminal tab whose login shell runs ssh)', spawns.length === 0, { terminal_spawn: brief(spawns) });
		const tty = sshLog().slice(sshBefore).filter(isTtyLine);
		judge('G1', 'every new `ssh -t` of the wrapper is the tmux attach', tty.length >= 1 && tty.every(isTmuxAttachLine), { lines: tty });
		await shot('req111s2-g1-terminal').catch(() => undefined);
	});

	let docsTab: { name: string; mark: number } | null = null;

	it('G2: Open in Terminal on docs makes a session in that folder on the machine and opens its tab — no `ssh -t` login shell (契約19・8)', async function () {
		if (!usable) return this.skip();
		const folder = `${trimSlash(X.root_uri)}/docs`;
		const before = await tabs();
		const serverBefore = serverSessions();
		const want = defaultSessionName('docs', serverBefore.map((s) => s.name));
		const sshBefore = sshLog().length;
		const mark = await ipcMark();
		await openInTerminalFromTree('G2', folder);
		const made = await answered(mark, 'tmux_new_session', 60_000);
		const answer = bodyOf(made);
		judge('G2', `tmux_new_session is asked with { name: '', launch: shell, folder: ${folder} } and answers the default name of that folder “${want}”`, !!made && made.ok && argOf(made, 'name') === '' && argOf(made, 'launch') === 'shell' && argOf(made, 'folder') === folder && answer.name === want, { ipc: made && brief([made]), want });
		const name = typeof answer.name === 'string' ? answer.name : want;
		const onServer = await waitFor(async () => sessionOn(name), (s) => s !== null, 20_000);
		const added = serverSessions().filter((s) => !serverBefore.some((b) => b.id === s.id));
		judge('G2', `the SSH side gains exactly one session, ${name}`, onServer.ok && added.length === 1 && added[0]!.name === name, { added });
		judge('G2', `its #{session_path} is ${X.proj_docs}`, !!onServer.value && trimSlash(onServer.value.path) === trimSlash(X.proj_docs), { session: onServer.value });
		const panePath = onServer.value ? tmuxOr(['display-message', '-p', '-t', onServer.value.id, '#{pane_current_path}']) : '';
		judge('G2', `its pane’s #{pane_current_path} is ${X.proj_docs} (the shell starts in that folder)`, trimSlash(panePath) === trimSlash(X.proj_docs), { pane_current_path: panePath });
		const title = sessionTabTitle(name);
		const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
		judge('G2', `a tab “${title}” is made and in front, its tooltip “${remoteTabTooltip(name)}”`, tab.ok && titled(before, title).length === 0 && titled(tab.value, title).length === 1 && frontTab(tab.value)?.tooltip === remoteTabTooltip(name), { before, after: tab.value });
		const clients = await waitFor(async () => (onServer.value ? clientsOf(onServer.value.id) : []), (c) => c.length >= 1, 30_000);
		judge('G2', `the SSH side’s server has a client on ${name}`, clients.ok, { clients: clients.value });
		const spawns = await ipcAfter(mark, 'terminal_spawn');
		judge('G2', 'no terminal_spawn (the `ssh -t` terminal of the login shell is gone)', spawns.length === 0, { terminal_spawn: brief(spawns) });
		const tty = sshLog().slice(sshBefore).filter(isTtyLine);
		judge('G2', 'every new `ssh -t` of the wrapper is the tmux attach (no login shell over ssh)', tty.length >= 1 && tty.every(isTmuxAttachLine), { lines: tty });
		const rootTitle = `${path.basename(X.proj)}${SSH_SEPARATOR}${X.alias}`;
		const wt = await waitFor(async () => {
			const r = await invokeFromPage<string>('plugin:window|title', { label: 'main' });
			return r.ok ? r.value : null;
		}, (t) => t === rootTitle, 10_000, 250);
		judge('G2', `the window’s title (as Rust set it) is “${rootTitle}” with the session’s tab in front (AC-107-8)`, wt.ok, { title: wt.value });
		await shot('req111s2-g2-open-in-terminal').catch(() => undefined);
		if (tab.ok) docsTab = { name, mark };
	});

	it('G6: a relative link in that tab starts from its pane’s folder: tmux_pane_path answers <root>/docs (契約9・19 ※; req76 ssh S2)', async function () {
		if (!usable) return this.skip();
		must('G6', 'precondition: the tab of G2', docsTab !== null);
		const opens = await waitFor(
			async () => (await ipcAfter(docsTab!.mark, 'tmux_open')).filter((c) => isAnswered(c) && c.ok && argOf(c, 'session') === docsTab!.name && argOf(c, 'host') === X.alias),
			(l) => l.length > 0,
			20_000,
		);
		must('G6', `tmux_open attached ${docsTab!.name} on ${X.alias} and answered the terminal’s id`, opens.ok && typeof bodyOf(opens.value[0]).id === 'number', { tmux_open: brief(opens.value) });
		const id = bodyOf(opens.value[0]).id as number;
		const r = await invokeFromPage<string | null>('tmux_pane_path', { id });
		judge('G6', `tmux_pane_path of that terminal is ${X.proj_docs} (the base of ./guide.md → ${trimSlash(X.root_uri)}/docs/guide.md)`, r.ok && typeof r.value === 'string' && trimSlash(r.value) === trimSlash(X.proj_docs), { id, answer: r });
	});

	it('G7: a session in a worktree outside the root whose agent the panel shows is one tmux row, with no other row of that agent (契約2・6・19)', async function () {
		if (!usable) return this.skip();
		const [session, agent] = [X.wt_session, X.wt_session_agent];
		await ensurePanel('G7');
		const onServer = sessionOn(session);
		must('G7', `precondition: the SSH side has ${session} in the worktree outside the root ${X.proj}`, !!onServer && trimSlash(onServer.path) === trimSlash(X.wt) && !`${onServer.path}/`.startsWith(`${X.proj}/`), { session: onServer });
		const ofAgent = (rows: RowView[]) => rows.filter((r) => r.name === agent || r.agentName === agent);
		const ofSession = (rows: RowView[]) => rows.filter((r) => r.type === 'tmux' && r.name === session);
		const read = await waitFor(readRows, (rows) => ofSession(rows).length === 1 && ofAgent(rows).length === 1, 60_000, 500);
		const rows = read.value;
		const row = ofSession(rows)[0];
		judge('G7', `the panel has exactly one tmux row ${session}`, ofSession(rows).length === 1, { rows });
		judge('G7', `it is a Claude Code row that names its agent ${agent}`, !!row && row.kind.includes('Claude Code') && row.agentName === agent, { row });
		judge('G7', `no other row of ${agent} (a child row or one outside tmux)`, ofAgent(rows).length === 1 && ofAgent(rows)[0] === row, { of_agent: ofAgent(rows) });
		await shot('req111s2-g7-outside-worktree').catch(() => undefined);
	});

	it('G8: Open in Terminal on a folder deleted on the machine makes nothing and says so in one line (契約8・19)', async function () {
		if (!usable) return this.skip();
		await ensurePanel('G8');
		const gone = X.proj_gone;
		const folder = `${trimSlash(X.root_uri)}/${path.basename(gone)}`;
		const line = `Folder not found: ${gone}.`;
		if (!inFakeHome(gone) || path.dirname(gone) !== X.proj) throw new Error(`refusing: ${gone} is not the fixtures' folder in the sshd's fake home`);
		const before = await tabs();
		const serverBefore = serverSessions();
		const sshBefore = sshLog().length;
		const mark = await ipcMark();
		// rmdir takes an empty folder only.
		await openInTerminalFromTree('G8', folder, () => fs.rmdirSync(gone));
		// Read while waiting for the answer: the line leaves the panel by itself after a while.
		const said = await waitFor(readPanel, (v) => v.lines.includes(line), 60_000, 250);
		await shot('req111s2-g8-missing-folder').catch(() => undefined);
		const made = await answered(mark, 'tmux_new_session', 10_000);
		judge('G8', `tmux_new_session is asked once with the folder ${folder} and fails with “${line}”`, !!made && !made.ok && argOf(made, 'folder') === folder && made.body === line && (await ipcAfter(mark, 'tmux_new_session')).length === 1, { ipc: made && brief([made]) });
		judge('G8', `the panel says “${line}”, that one line only`, said.ok && said.value.lines.length === 1, { view: said.value });
		await pause(3_000);
		const after = await tabs();
		judge('G8', 'no tab is added', sameTabs(before, after), { before, after });
		const serverAfter = serverSessions();
		judge('G8', 'the SSH side gains no session', serverAfter.length === serverBefore.length && serverAfter.every((s) => serverBefore.some((b) => b.id === s.id)), { before: serverBefore, after: serverAfter });
		const spawns = await ipcAfter(mark, 'terminal_spawn');
		judge('G8', 'no terminal_spawn (no login shell)', spawns.length === 0, { terminal_spawn: brief(spawns) });
		const tty = sshLog().slice(sshBefore).filter(isTtyLine);
		judge('G8', 'no new `ssh -t` of the wrapper (no attach)', tty.length === 0, { lines: tty });
		// G5 counts the panel's lines: this one is gone by then.
		const quiet = await waitFor(readPanel, (v) => !v.lines.includes(line), 60_000, 500);
		fact('G8', 'the line has left the panel', { ok: quiet.ok, view: quiet.value });
	});

	it('G5: no tmux on the machine — the panel says so in its two lines, and Open in Terminal makes nothing and opens no login shell (契約19・10)', async function () {
		if (!usable) return this.skip();
		try {
			takeTmuxAway();
			const where = remoteTmuxFolders();
			fact('G5', 'the folders the remote read looks in that still hold a tmux', where);
			if (where.found.length > 0) {
				environment('G5', 'the SSH side still finds a tmux (the login shell is not zsh, or another file puts it back on PATH)', where);
				return;
			}
			await ensurePanel('G5');
			const twoLines = (v: PanelView) => v.noticeLines.length === 2 && v.noticeLines[0] === TMUX_NOT_INSTALLED && v.noticeLines[1] === TMUX_INSTALL_HINT;
			let shown = await waitFor(readPanel, twoLines, 15_000, 500);
			if (!shown.ok) {
				await togglePanelTwice();
				shown = await waitFor(readPanel, twoLines, 30_000, 500);
			}
			const v = shown.value;
			await shot('req111s2-g5-no-tmux').catch(() => undefined);
			judge('G5', `the panel shows exactly the two lines “${TMUX_NOT_INSTALLED}” and “${TMUX_INSTALL_HINT}”`, shown.ok && v.lines.length === 2, { view: v });
			judge('G5', 'no row of a session, “+” greyed', v.tmuxRows.length === 0 && v.plusDisabled === true, { view: v });

			const before = await tabs();
			const serverBefore = serverSessions();
			const sshBefore = sshLog().length;
			const mark = await ipcMark();
			await openInTerminalFromTree('G5', `${trimSlash(X.root_uri)}/src`);
			const made = await answered(mark, 'tmux_new_session', 60_000);
			judge('G5', 'tmux_new_session is asked once and fails (nothing is made)', !!made && !made.ok && (await ipcAfter(mark, 'tmux_new_session')).length === 1, { ipc: made && brief([made]) });
			await pause(3_000);
			const after = await tabs();
			judge('G5', 'no tab is added', sameTabs(before, after), { before, after });
			judge('G5', 'the SSH side gains no session', serverSessions().length === serverBefore.length, { before: serverBefore, after: serverSessions() });
			const spawns = await ipcAfter(mark, 'terminal_spawn');
			judge('G5', 'no terminal_spawn (no login shell)', spawns.length === 0, { terminal_spawn: brief(spawns) });
			const tty = sshLog().slice(sshBefore).filter(isTtyLine);
			judge('G5', 'no new `ssh -t` of the wrapper (no login shell over ssh, no attach)', tty.length === 0, { lines: tty });
			const v2 = (await waitFor(readPanel, (x) => x.present, 5_000)).value;
			judge('G5', 'the panel still shows exactly the two lines (the failure is not added as a third)', twoLines(v2) && v2.lines.length === 2, { view: v2 });
		} finally {
			putTmuxBack();
		}
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 && environments.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed, ${environments.length} environment stop(s)`, { fails, environments });
		if (fails.length > 0 || environments.length > 0) throw new Error(`req111s2 gate: ${fails.length} judgement(s) failed, ${environments.length} environment stop(s):\n${[...fails, ...environments].join('\n')}`);
	});
});
