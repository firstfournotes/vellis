import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitEvent,
	emitMenu,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件108 ステージ1 AC-108-11 (docs/requirements/req-108.md): the TMUX panel of a window whose root is on an SSH machine,
 * on a real device, driven against the live webview of a webdriver build (`scripts/gate-device/run-gate-spec.sh req108s1`).
 * The machine is the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`); the app runs in that sshd's
 * fake home with the root `ssh://vellis-e2e<home>/w/proj108` as its argument. The machine is NOT in agents.remoteHosts
 * (契約1: the window's own root is enough).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req108s1-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact):
 *  - G1 (契約1・2) the panel lists the SSH side's sessions under the root only: vellis-gate-108-root (in the root),
 *       -sub (under it), -pane (its own folder is outside, a pane's folder is under the root); NOT -other (made in
 *       `/w/proj108-other`, a folder whose name only starts the same) and NOT This Mac's vellis-gate-108-local. The
 *       listing answers host=vellis-e2e without the machine being registered (agents_ssh_hosts does not select it).
 *       #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす。もとは「Show All: all four of the SSH side
 *       (still none of This Mac); unchecked again: the three」): this Mac's windows' Show all is stored on first
 *       (localStorage `vellis.tmux-panel` = {"showAll":true}, then the page is reloaded with the panel hidden, so the
 *       panel is mounted after the recorder is set up and starts from it); the ssh root's window still lists the three
 *       under the root only (none of -other, none of This Mac's), also on the next read (the panel hidden and shown
 *       again: a read that does not need the window in front); it has no Show all checkbox (`tmux-show-all` is not in
 *       the DOM); the store is still {"showAll":true} (the ssh window does not write it); `tmux_list { showAll: true }` asked straight from the page answers the three
 *       under the root only (Rust's ssh root way does not look at show_all). The store is put back as it was at the end of G1
 *  - G2 (契約4) a press on the row of vellis-gate-108-root opens exactly one tab `tmux: vellis-gate-108-root` in front,
 *       `tmux_open` asks for it with host vellis-e2e; the attach is real: the SSH side's server gets a client on that
 *       session, the login shell ran `ssh -t vellis-e2e '<tmux>' -u attach-session -t '<ID>'` (the logging wrapper), This
 *       Mac's server got no client. Another tab in front, the same row again: no new tab, that tab in front, no tmux_open,
 *       no new client
 *  - G3 (契約5・16) a) “+”, a name, Enter: `tmux_new_session` answers that name; the SSH side has that session and its
 *       `#{session_path}` is the root's path; a tab `tmux: <name>` is in front with a client on it; the row is listed within
 *       the refresh interval of the answer (the refresh right after making it); once the tab is attached, the row carries
 *       the opened mark “here” within 10 s (the next 5-second read).
 *       b) ▾ ▸ Claude Code, a name, Enter: the session is made in the root and the fake `claude` (the SSH side's
 *       `$HOME/.local/bin/claude`, first on a login sh's PATH) is started there once, in the root's folder, with no
 *       argument.
 *       c) “+” with a name holding `'`, `;`, `$(…)` and backquotes (each would make a file under the base if run by a
 *       shell): `tmux_new_session` answers the name as typed, the SSH side gains exactly one session, named exactly that,
 *       in the root; none of the files exists
 *  - G4 (契約6・(d)) right-click the row of the session made in G3 a): the menu has Open / Open and Detach Others /
 *       Rename Session… (greyed) / End Session…; End Session… asks once (`plugin:dialog|message`, answered “End Session”
 *       in the page: no sheet on the screen); `tmux_kill_session` is asked with `{ session, remote: true }` and answers;
 *       the session is gone from the SSH side and from the panel; the other sessions stay
 *  - G6 (契約4 / AC-108-6) the reload (`location.reload()`; the page is new, Rust and the tabs stay): the tab
 *       `tmux: vellis-gate-108-root` is back in front and attaches again: a new `ssh -t … attach-session -t '<the same
 *       ID>'` line, a client on that session, its row carries “here” within 10 s; the panel lists the sessions again. (Run before G5: G5 stops the sshd.)
 *  - G5 (契約8) the sshd is stopped (scripts/e2e-sshd.sh stop): the panel shows one line (the reason the listing answers
 *       with `remoteFailure.kind === 'cant_connect'`) instead of rows, no row is left, “+” and ▾ are greyed
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Throwaway things (scripts/gate-device/req108s1-fixtures.sh and scripts/e2e-sshd.sh, made by run-gate-spec.sh req108s1;
 * the values are in `<base>/expect.json`):
 *  - the disposable sshd (127.0.0.1, a free port, the current user, pubkey only) with SetEnv HOME=<its fake home> and
 *    TMUX_TMPDIR=<base>/rtmux; its fake home is the app's home too (settings.json = {}, ~/.ssh/config = the disposable
 *    config; .zprofile puts a logging `ssh` wrapper first on the login shell's PATH; .profile puts the fake `claude` first
 *    on a login sh's PATH)
 *  - a short base /private/tmp/v108s1-XXXXXX (VELLIS_GATE_REQ108S1_BASE, no dot) with two tmux servers:
 *    This Mac's (socket <base>/ltmux/tmux-<uid>/default; the app's TMUX_TMPDIR) holding vellis-gate-108-local, and the
 *    SSH side's (socket <base>/rtmux/tmux-<uid>/default; reached by the app only over the sshd) holding
 *    vellis-gate-108-other / -pane / -sub / -root
 *  - run-gate-spec.sh's trap quits the app, stops the sshd, kills both servers by their socket paths, deletes the base
 *
 * The user's environment is not touched: every tmux command here runs with `-S <a socket under the base>` (refused
 * otherwise) and without TMUX / TMUX_PANE; the app's tmux uses TMUX_TMPDIR=<base>/ltmux and the shell over the sshd
 * TMUX_TMPDIR=<base>/rtmux (checked by the fixtures over ssh before any tmux ran there, and the sshd's config again here);
 * ssh only reaches 127.0.0.1's disposable sshd with the disposable config / known_hosts / key (never ~/.ssh/config);
 * nothing is pressed by real input and no AX press is made (clicks, keys and the context menu are events in the page);
 * the End Session… confirmation is answered in the page, so no sheet is left on the screen; the app is not brought to
 * the front by this spec.
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate108s1 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate108s1"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   VELLIS_GATE_BIN="$out/vellis-gate108s1" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out" \
 *     scripts/gate-device/run-gate-spec.sh req108s1
 *   rm -f ~/Library/Preferences/vellis-gate108s1.plist   # the copy's AppKit defaults (lib.sh)
 * Up to the app's launch only (no build, no app): `scripts/gate-device/req108s1-fixtures.sh selftest`.
 * Runs only under run-gate-spec.sh (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const REPORT = 'req108s1-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ108S1_BASE ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const sshdDir = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';
const appRootUri = process.env.VELLIS_E2E_SSH_URI ?? '';

/** `<base>/expect.json` (req108s1-fixtures.sh). */
interface Expect {
	base: string;
	home: string;
	alias: string;
	proj: string;
	proj_sub: string;
	proj_deep: string;
	other: string;
	elsewhere: string;
	local_dir: string;
	ltmux: string;
	rtmux: string;
	lsock: string;
	rsock: string;
	tmux: string;
	remote_tmux: string;
	ssh_log: string;
	claude_log: string;
	probe: string;
	sshd_dir: string;
	sshd_port: string;
	config: string;
	settings: string;
	settings_text: string;
	which_claude: string;
	root_uri: string;
	remote_sessions: string[];
	under_root: string[];
	local_sessions: string[];
}
let X: Expect;

const S_ROOT = 'vellis-gate-108-root';
const S_OTHER = 'vellis-gate-108-other';
const S_PANE = 'vellis-gate-108-pane';
const S_LOCAL = 'vellis-gate-108-local';
const S_NEW = 'vellis-gate-108-new';
const S_CLAUDE = 'vellis-gate-108-claude';

// The panel's DOM (src/components/TmuxPanel.svelte) and the words of the product.
const PANEL = '.tmux-panel';
/** $lib/layout/tab-menu MENU_NEW_TMUX_SESSION_EVENT: reveals the TMUX panel (and opens its name field). */
const MENU_NEW_TMUX_SESSION_EVENT = 'menu_new_tmux_session';
/** $lib/layout/side-layout-menu MENU_TOGGLE_PANEL_EVENT (View ▸ Panels ▸ tmux; payload = the panel's id). */
const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
/** $lib/new-tab MENU_NEW_TAB_EVENT. */
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
/** $lib/tmux-panel TMUX_REMOTE_REFRESH_INTERVAL_MS / TMUX_LAUNCH_LABELS / END_SESSION_*. */
const TMUX_REMOTE_REFRESH_INTERVAL_MS = 5000;
const CLAUDE_CODE_LABEL = 'Claude Code';
const END_SESSION_TITLE = 'End tmux Session?';
const END_SESSION_BUTTON = 'End Session';
const END_SESSION_CANCEL = 'Cancel';
const ROW_MENU = ['Open', 'Open and Detach Others', 'Rename Session…', 'End Session…'];
/** $lib/layout/tab-content tmuxTabTitle. */
const tmuxTabTitle = (session: string) => `tmux: ${session}`;
const CAPTURE = ['tmux_list', 'tmux_open', 'tmux_reveal', 'tmux_new_session', 'tmux_kill_session', 'set_root'];

const pause = (ms: number) => browser.pause(ms);
const sorted = (xs: string[]) => [...xs].sort();
const same = (a: string[], b: string[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

// --- judgement ---------------------------------------------------------------------------------

const fails: string[] = [];

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	report(REPORT, { gate, variant: VARIANT, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, variant: VARIANT, item, ...extra });
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`), the `it` ends. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	report(REPORT, { gate: 'environment', for: gate, variant: VARIANT, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
/** A product judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}

// --- the two throwaway tmux servers ------------------------------------------------------------------

type Side = 'local' | 'remote';

/** The gate's tmux: always `-S <a throwaway socket under the base>`, never TMUX from this process, never the user's server. */
function tmux(side: Side, args: string[]): string {
	const sock = side === 'local' ? X.lsock : X.rsock;
	const dir = side === 'local' ? X.ltmux : X.rtmux;
	if (!base || !sock.startsWith(`${base}/`) || !dir.startsWith(`${base}/`)) {
		throw new Error(`refusing tmux: the socket ${sock} is not under the gate's base ${base}`);
	}
	return execFileSync(X.tmux, ['-S', sock, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: { HOME: X.home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', TMUX_TMPDIR: dir },
	});
}

interface ServerSession {
	id: string;
	name: string;
	path: string;
}
/** Every session of `side`'s server ([] when it cannot be read). Names may hold anything but a tab or a newline. */
function serverSessions(side: Side): ServerSession[] {
	try {
		return tmux(side, ['list-sessions', '-F', '#{session_id}\t#{session_path}\t#{session_name}'])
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
const namesOn = (side: Side) => serverSessions(side).map((s) => s.name);
const sessionOn = (side: Side, name: string) => serverSessions(side).find((s) => s.name === name) ?? null;

/** The clients `side`'s server has on the session `id` (`list-clients -t`); [] when it cannot be read. */
function clientsOf(side: Side, id: string): string[] {
	try {
		return tmux(side, ['list-clients', '-t', id, '-F', '#{client_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
/** Every client of `side`'s server. */
function allClients(side: Side): string[] {
	try {
		return tmux(side, ['list-clients', '-F', '#{client_name}\t#{session_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}

function linesOf(file: string): string[] {
	try {
		return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
/** The lines the `ssh` wrapper of the login shell logged (one per `ssh` the app's terminals ran). */
const sshLog = () => linesOf(X.ssh_log);
/** The lines the fake `claude` wrote (time \t PWD \t arguments), one per start. */
const claudeLog = () => linesOf(X.claude_log);

/** The wrapper logs "$*": `-t`, the host, and the remote command as one word: '<tmux>' -u attach-session -t '<ID>'. */
function isAttachLine(line: string, id: string): boolean {
	const prefix = `-t ${X.alias} '/`;
	const suffix = `' -u attach-session -t '${id}'`;
	return line.startsWith(prefix) && line.endsWith(suffix) && !line.slice(prefix.length - 1, -suffix.length).includes("'");
}

function appPid(): number | null {
	if (!axtool || !bin) return null;
	try {
		const pids = execFileSync(axtool, ['pids-of-exe', bin], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, AXTOOL_EXPECT_EXE: bin } })
			.split('\n')
			.filter(Boolean)
			.map((l) => (JSON.parse(l) as { pid: number }).pid);
		return pids.length === 1 ? pids[0]! : null;
	} catch {
		return null;
	}
}

// --- the page ------------------------------------------------------------------------------------

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean }> {
	const deadline = Date.now() + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value) };
}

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
const titled = (list: TabInfo[], title: string) => list.filter((t) => t.title === title);

interface PanelRow {
	id: string;
	name: string;
	folder: string;
	/** The row's opened mark (`● here` / `○ elsewhere`; '' when none). */
	opened: string;
}
interface PanelView {
	present: boolean;
	rows: PanelRow[];
	/** The lines of `[data-testid="tmux-notice"]` (null: no notice). */
	notice: string[] | null;
	empty: string | null;
	error: string | null;
	newDisabled: boolean | null;
	agentDisabled: boolean | null;
	showAll: { checked: boolean; disabled: boolean } | null;
	/** The name field's value (null: no field). */
	nameInput: string | null;
	launchLabel: string | null;
	nameError: string | null;
	/** The items of the open menu (null: no menu). */
	menu: { text: string; disabled: boolean }[] | null;
}
async function readPanel(): Promise<PanelView> {
	return browser.execute((sel) => {
		const p = document.querySelector<HTMLElement>(sel);
		const text = (el: Element | null | undefined) => (el?.textContent ?? '').trim();
		if (!p) {
			return { present: false, rows: [], notice: null, empty: null, error: null, newDisabled: null, agentDisabled: null, showAll: null, nameInput: null, launchLabel: null, nameError: null, menu: null };
		}
		const q = <T extends Element>(s: string) => p.querySelector<T>(s);
		const rows = Array.from(p.querySelectorAll<HTMLElement>('.tmux-list .tmux-row')).map((r) => ({
			id: (r.dataset.testid ?? '').replace(/^tmux-row-/, ''),
			name: text(r.querySelector('.tmux-row-name')),
			folder: text(r.querySelector('.tmux-row-folder')),
			opened: text(r.querySelector('.tmux-row-opened')),
		}));
		const notice = q('[data-testid="tmux-notice"]');
		const showAll = q<HTMLInputElement>('[data-testid="tmux-show-all"]');
		const input = q<HTMLInputElement>('[data-testid="tmux-name-input"]');
		const menu = q('[role="menu"]');
		return {
			present: true,
			rows,
			notice: notice ? Array.from(notice.querySelectorAll('p')).map((e) => text(e)) : null,
			empty: q('[data-testid="tmux-empty"]') ? text(q('[data-testid="tmux-empty"]')) : null,
			error: q('[data-testid="tmux-error"]') ? text(q('[data-testid="tmux-error"]')) : null,
			newDisabled: q<HTMLButtonElement>('[data-testid="tmux-new"]')?.disabled ?? null,
			agentDisabled: q<HTMLButtonElement>('[data-testid="tmux-new-agent"]')?.disabled ?? null,
			showAll: showAll ? { checked: showAll.checked, disabled: showAll.disabled } : null,
			nameInput: input ? input.value : null,
			launchLabel: q('.tmux-name-launch') ? text(q('.tmux-name-launch')) : null,
			nameError: q('[data-testid="tmux-name-error"]') ? text(q('[data-testid="tmux-name-error"]')) : null,
			menu: menu ? Array.from(menu.querySelectorAll<HTMLButtonElement>('.tmux-menu-item')).map((b) => ({ text: text(b), disabled: b.disabled })) : null,
		};
	}, PANEL) as Promise<PanelView>;
}
const rowNames = (v: PanelView) => v.rows.map((r) => r.name);
/** The opened mark of the row `name` says `here` (a tab of this window is attached to it). */
const markedHere = (v: PanelView, name: string) => /\bhere\b/.test(v.rows.find((r) => r.name === name)?.opened ?? '');
/** Within this long after the tab attached, the row carries `here` (the next read, every 5 s, at the latest). */
const HERE_WITHIN_MS = 10_000;

/** Click the element `selector` inside the panel (a click in the page; no real input). */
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
/** Click the open menu's item whose text is `label`. */
async function clickMenuItem(label: string): Promise<boolean> {
	return browser.execute(
		(sel, l) => {
			const item = Array.from(document.querySelectorAll<HTMLElement>(`${sel} [role="menu"] .tmux-menu-item`)).find((b) => (b.textContent ?? '').trim() === l);
			if (!item) return false;
			item.click();
			return true;
		},
		PANEL,
		label,
	);
}
/** Press the row of `session` (a click), or open its context menu (a `contextmenu` event at the row). */
async function onRow(session: string, how: 'click' | 'contextmenu'): Promise<boolean> {
	return browser.execute(
		(sel, name, h) => {
			const row = Array.from(document.querySelectorAll<HTMLElement>(`${sel} .tmux-list .tmux-row`)).find((r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === name);
			if (!row) return false;
			if (h === 'click') {
				row.click();
			} else {
				const box = row.getBoundingClientRect();
				row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 8, clientY: box.top + 8, button: 2 }));
			}
			return true;
		},
		PANEL,
		session,
		how,
	);
}
/** Type `value` into the name field (an `input` event) and send `key` (a `keydown` event) to it. */
async function nameField(value: string | null, key: 'Enter' | 'Escape'): Promise<boolean> {
	return browser.execute(
		(sel, v, k) => {
			const input = document.querySelector(sel)?.querySelector<HTMLInputElement>('[data-testid="tmux-name-input"]');
			if (!input) return false;
			if (v !== null) {
				input.value = v;
				input.dispatchEvent(new Event('input', { bubbles: true }));
			}
			input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
			return true;
		},
		PANEL,
		value,
		key,
	);
}
// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす): the Show All click helper (setShowAll) is gone;
// G1 sets this Mac's windows' Show all through its store instead.
/** $lib/tmux-panel TMUX_PANEL_STORAGE_KEY: this Mac's windows' Show all (`{ showAll: boolean }`). */
const TMUX_PANEL_STORAGE_KEY = 'vellis.tmux-panel';
async function readTmuxPanelStore(): Promise<string | null> {
	return browser.execute((key) => localStorage.getItem(key), TMUX_PANEL_STORAGE_KEY);
}
/** Write the store as `raw` (null: remove it). */
async function writeTmuxPanelStore(raw: string | null): Promise<void> {
	await browser.execute(
		(key, value) => {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
		},
		TMUX_PANEL_STORAGE_KEY,
		raw,
	);
}
/** The store as it was before G1 changed it (null inside: there was none); null: nothing to put back. */
let tmuxPanelStoreBefore: { raw: string | null } | null = null;
async function putTmuxPanelStoreBack(): Promise<void> {
	if (!tmuxPanelStoreBefore) return;
	await writeTmuxPanelStore(tmuxPanelStoreBefore.raw);
	tmuxPanelStoreBefore = null;
}
/** Reload the page (Rust and the window's root stay) and set the gate's recorder up again (as G6 does). */
async function reloadThePage(gate: string): Promise<void> {
	await browser.execute(() => {
		(window as unknown as { __req108s1OldPage?: boolean }).__req108s1OldPage = true;
		setTimeout(() => location.reload(), 0);
	});
	const reloaded = await waitFor(
		() => browser.execute(() => (window as unknown as { __req108s1OldPage?: boolean }).__req108s1OldPage !== true).catch(() => false),
		(v) => v,
		30_000,
		250,
	);
	must(gate, 'the page is reloaded (a new page: the old page’s mark is gone)', reloaded.ok);
	await prepareThePage();
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
const argOf = (c: CapturedIpc, key: string): unknown => (c.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const bodyOf = (c: CapturedIpc): Record<string, unknown> => (c.body && typeof c.body === 'object' ? (c.body as Record<string, unknown>) : {});
const brief = (list: CapturedIpc[]) =>
	list.map((c) => ({ seq: c.seq, cmd: c.cmd, args: c.args, ok: c.ok, body: c.cmd === 'tmux_list' ? { ...bodyOf(c), rows: Array.isArray(bodyOf(c).rows) ? (bodyOf(c).rows as { name?: string }[]).map((r) => r.name) : undefined } : c.body }));
async function ipcAfter(mark: number, cmd?: string): Promise<CapturedIpc[]> {
	return (await captured()).slice(mark).filter((c) => cmd === undefined || c.cmd === cmd);
}
async function ipcMark(): Promise<number> {
	return (await captured()).length;
}
/** The answer of `c` has come (gate-helpers sets `done` after `ok` and `body`; a `()` answer keeps `body` null). */
const isAnswered = (c: CapturedIpc) => c.done === true;
/** Wait for the first answered `cmd` after `mark`. */
async function answered(mark: number, cmd: string, timeout: number): Promise<CapturedIpc | null> {
	const r = await waitFor(() => ipcAfter(mark, cmd), (l) => l.some(isAnswered), timeout);
	return r.value.find(isAnswered) ?? null;
}

// The End Session… confirmation (`plugin:dialog|message`) is answered in the page: no native sheet reaches the screen.
// Only the End Session… question is answered “End Session”; anything else gets “Cancel” (and is recorded).
interface DialogStub {
	asked: { body: string; answer: string }[];
}
async function installDialogStub(): Promise<void> {
	await browser.execute(
		(title, yes, no) => {
			const w = window as unknown as { __req108s1?: DialogStub };
			if (w.__req108s1) return;
			const stub: DialogStub = { asked: [] };
			w.__req108s1 = stub;
			const inner = window.fetch;
			window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
				const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
				if (decodeURIComponent(url).startsWith('ipc://localhost/plugin:dialog|message')) {
					const body = typeof init?.body === 'string' ? init.body : '?';
					const answer = body.includes(title) ? yes : no;
					stub.asked.push({ body, answer });
					return Promise.resolve(new Response(JSON.stringify(answer), { status: 200, headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }));
				}
				return inner.call(this, input, init);
			} as typeof window.fetch;
		},
		END_SESSION_TITLE,
		END_SESSION_BUTTON,
		END_SESSION_CANCEL,
	);
}
async function dialogsAsked(): Promise<DialogStub['asked']> {
	return browser.execute(() => (window as unknown as { __req108s1?: DialogStub }).__req108s1?.asked ?? []);
}

/** The recorder, the capture and the dialog stub (again after a reload: the page's stubs go with it). */
async function prepareThePage(): Promise<void> {
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	await setIpcCapture(CAPTURE);
	await installDialogStub();
}

/** Reveal the TMUX panel (File ▸ New tmux Session's event) and wait until it lists `wanted`; close the name field it opens. */
async function revealPanel(gate: string, wanted: string[]): Promise<PanelView> {
	await emitMenu(MENU_NEW_TMUX_SESSION_EVENT);
	const shown = await waitFor(readPanel, (v) => v.present, 15_000);
	must(gate, 'File ▸ New tmux Session’s event shows the TMUX panel in this window', shown.ok);
	const listed = await waitFor(readPanel, (v) => wanted.every((s) => rowNames(v).includes(s)), 60_000, 500);
	if (listed.value.nameInput !== null) await nameField(null, 'Escape');
	else {
		// The field opens once the first listing has come (openNameInput while the listing was pending).
		await pause(500);
		if ((await readPanel()).nameInput !== null) await nameField(null, 'Escape');
	}
	return listed.value;
}

/**
 * Hide the TMUX panel (View ▸ Panels ▸ tmux's event, only when it is shown: the event toggles). A hidden panel is not
 * mounted, and the side layout is kept across a reload, so the next reveal mounts it again and its first `tmux_list`
 * (the mount's read, made whether or not the window is in front) comes after the caller's mark.
 */
async function hideTmuxPanel(gate: string): Promise<void> {
	if (!(await readPanel()).present) return;
	await emitEvent(MENU_TOGGLE_PANEL_EVENT, 'tmux');
	const hidden = await waitFor(readPanel, (v) => !v.present, 10_000);
	must(gate, 'View ▸ Panels ▸ tmux’s event (menu_toggle_panel "tmux") hides the TMUX panel (it is not in the DOM)', hidden.ok);
}

/** Put another tab in front of `tabId` (File ▸ New Tab's event), so "comes to the front" means something. */
async function anotherTabInFront(gate: string, tabId: string): Promise<void> {
	await emitMenu(MENU_NEW_TAB_EVENT);
	const other = await waitFor(tabs, (list) => frontTab(list) !== null && frontTab(list)!.id !== tabId, 10_000);
	if (!other.ok) environment(gate, 'File ▸ New Tab’s event did not put another tab in front', { tabs: other.value });
}

/**
 * Make a session with the panel's name field (already open) and wait for the answer, the session on the SSH side, and its
 * tab in front. Returns what was seen.
 */
async function makeSession(gate: string, typed: string, launch: 'shell' | 'claude') {
	const before = await tabs();
	const serverBefore = serverSessions('remote');
	const mark = await ipcMark();
	must(gate, `the name field takes “${typed}” and Enter`, await nameField(typed, 'Enter'));
	const made = await answered(mark, 'tmux_new_session', 60_000);
	const answeredAt = Date.now();
	fact(gate, 'tmux_new_session as asked and answered', { ipc: made && brief([made]) });
	const answer = made ? bodyOf(made) : {};
	const name = typeof answer.name === 'string' ? answer.name : null;
	judge(gate, `tmux_new_session is asked with the typed name and launch “${launch}”, and answers that name`, !!made && made.ok && argOf(made, 'name') === typed && argOf(made, 'launch') === launch && name === typed, {
		args: made?.args,
		answer,
	});
	const onServer = await waitFor(async () => sessionOn('remote', typed), (s) => s !== null, 20_000);
	const serverAfter = serverSessions('remote');
	const added = serverAfter.filter((s) => !serverBefore.some((b) => b.id === s.id));
	judge(gate, `the SSH side gains exactly one session, named exactly “${typed}”, with the id the answer gave`, onServer.ok && added.length === 1 && added[0]!.name === typed && answer.id === added[0]!.id, {
		added,
		answer_id: answer.id,
	});
	let pathShown = '';
	try {
		pathShown = onServer.value ? tmux('remote', ['display-message', '-p', '-t', onServer.value.id, '#{session_path}']).trim() : '';
	} catch (e) {
		pathShown = `error: ${String(e)}`;
	}
	judge(gate, `its #{session_path} (tmux display -p) is the root’s path ${X.proj}`, pathShown === X.proj, { session_path: pathShown });
	const listed = await waitFor(readPanel, (v) => rowNames(v).includes(typed), 30_000, 100);
	const listedAfterMs = Date.now() - answeredAt;
	judge(gate, `the panel lists it within the refresh interval (${TMUX_REMOTE_REFRESH_INTERVAL_MS} ms) of the answer (the refresh right after making it)`, listed.ok && listedAfterMs <= TMUX_REMOTE_REFRESH_INTERVAL_MS, {
		listed_after_ms: listedAfterMs,
		rows: rowNames(listed.value),
	});
	const title = tmuxTabTitle(typed);
	const tab = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
	judge(gate, `a tab “${title}” is made and in front`, tab.ok && titled(before, title).length === 0 && titled(tab.value, title).length === 1, { before, after: tab.value });
	const opens = (await waitFor(() => ipcAfter(mark, 'tmux_open'), (l) => l.some(isAnswered), 30_000)).value;
	judge(gate, `tmux_open asks for “${typed}” on host ${X.alias} and answers`, opens.length >= 1 && opens.every((c) => argOf(c, 'session') === typed && argOf(c, 'host') === X.alias) && opens[0]!.ok, { tmux_open: brief(opens) });
	const id = onServer.value?.id ?? '';
	const clients = await waitFor(async () => (id ? clientsOf('remote', id) : []), (c) => c.length >= 1, 30_000);
	judge(gate, `the SSH side’s server has a client on “${typed}” (the tab attached over the sshd)`, clients.ok, { clients: clients.value });
	const here = await waitFor(readPanel, (v) => markedHere(v, typed), HERE_WITHIN_MS, 250);
	judge(gate, `the row of “${typed}” carries the opened mark “here” within ${HERE_WITHIN_MS} ms of the attach (the next read)`, here.ok, {
		row: here.value.rows.find((r) => r.name === typed) ?? null,
	});
	return { id, tabId: frontTab(tab.value)?.id ?? null };
}

// =======================================================================================
describe('要件108 ステージ1 AC-108-11 gate: the TMUX panel of an ssh root’s window lists, opens, makes and ends that machine’s sessions', function () {
	this.timeout(900_000);
	let g1ok = false;
	let rootTabId: string | null = null;
	let rootId = '';

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_REQ108S1_BASE: base, VELLIS_E2E_SSH_HOME: sshHome, VELLIS_E2E_SSHD_DIR: sshdDir, TMUX_TMPDIR: appTmuxTmp, VELLIS_E2E_SSH_URI: appRootUri })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req108s1)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(base, 'expect.json'), 'utf8')) as Expect;
		if (process.env.TMUX || process.env.TMUX_PANE) environment('setup', 'TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		if (appTmuxTmp !== X.ltmux) environment('setup', `the app's TMUX_TMPDIR (${appTmuxTmp}) is not the gate's This Mac folder ${X.ltmux}; refusing to touch tmux`);
		if (!X.rtmux.startsWith(`${base}/`) || !X.ltmux.startsWith(`${base}/`)) environment('setup', 'the tmux folders are not under the base; refusing');
		if (X.home !== fs.realpathSync(sshHome)) environment('setup', `the fixtures' home ${X.home} is not the sshd's fake home ${sshHome}`);
		if (fs.realpathSync(sshdDir) !== X.sshd_dir) environment('setup', `the fixtures' sshd ${X.sshd_dir} is not this run's ${sshdDir}`);
		if (appRootUri !== X.root_uri) environment('setup', `the app's root ${appRootUri} is not the fixtures' ${X.root_uri}`);
		const sshdConfig = fs.readFileSync(path.join(sshdDir, 'sshd', 'sshd_config'), 'utf8');
		const setEnv = sshdConfig.split('\n').find((l) => l.startsWith('SetEnv ')) ?? '';
		if (!setEnv.split(/\s+/).includes(`TMUX_TMPDIR=${X.rtmux}`)) environment('setup', 'the sshd does not set TMUX_TMPDIR to the gate’s SSH folder; refusing', { setEnv });
		if (!sshdConfig.split('\n').includes('ListenAddress 127.0.0.1')) environment('setup', 'the sshd does not listen on 127.0.0.1 only; refusing');
		const settings = fs.readFileSync(X.settings, 'utf8');
		if (settings.includes('agents.remoteHosts')) environment('setup', 'settings.json registers machines; this gate needs none', { settings });
		for (const d of [X.proj, X.proj_sub, X.proj_deep, X.other, X.elsewhere, X.local_dir]) {
			if (!fs.existsSync(d)) throw new Error(`fixture ${d} is missing (req108s1-fixtures.sh)`);
		}
		if (!same(namesOn('remote'), X.remote_sessions)) environment('setup', 'the SSH side’s throwaway server does not hold the four sessions', { remote: serverSessions('remote') });
		if (!same(namesOn('local'), X.local_sessions)) environment('setup', 'This Mac’s throwaway server does not hold the local session', { local: serverSessions('local') });
		await prepareThePage();
		fact('setup', 'the app is up with the fixtures', { pid: appPid(), expect: X, setEnv, settings, remote: serverSessions('remote'), local: serverSessions('local') });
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
		await putTmuxPanelStoreBack().catch(() => undefined);
		const dialogs = await dialogsAsked().catch(() => null);
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, dialogs, fails });
	});

	// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす): もとは「…; Show All lists them all」。
	it('G1: the panel lists the SSH side’s sessions under the root (by folder components, panes too), not This Mac’s, even with this Mac’s Show all stored on; no Show all checkbox (契約1・2・#1004)', async () => {
		const hosts = await invokeFromPage<{ config_hosts: string[]; selected: string[]; warnings: string[] }>('agents_ssh_hosts');
		judge('G1', `the machine ${X.alias} is not registered (agents_ssh_hosts does not select it; settings.json is {})`, hosts.ok && !(hosts.value?.selected ?? []).includes(X.alias), { answer: hosts.value, error: hosts.error, settings: X.settings_text });
		// #1004: this Mac's windows' Show all is on (its store), and the panel starts from it (the page is reloaded).
		// The panel is hidden before the reload (the layout is kept), so the reloaded page does not mount it before the
		// recorder is set up again: revealPanel mounts it after the mark, and the mount's first tmux_list is recorded
		// (the mount reads once whether or not the window is in front; the 5-second reads need the window in front).
		const showAllOn = JSON.stringify({ showAll: true });
		tmuxPanelStoreBefore = { raw: await readTmuxPanelStore() };
		try {
			await hideTmuxPanel('G1');
			await writeTmuxPanelStore(showAllOn);
			await reloadThePage('G1');
			must('G1', `this Mac’s Show all is stored on (${TMUX_PANEL_STORAGE_KEY} = ${showAllOn}) in the reloaded page`, (await readTmuxPanelStore()) === showAllOn);
			must('G1', 'the TMUX panel is still hidden in the reloaded page (not mounted before the mark)', !(await readPanel()).present);
			const mark = await ipcMark();
			const v = await revealPanel('G1', X.under_root);
			await shot('req108s1-g1-panel').catch(() => undefined);
			fact('G1', 'the panel as read', { view: v });
			judge('G1', `the rows are exactly ${X.under_root.join(', ')} (in the root, under it, and the session whose pane is under it)`, same(rowNames(v), X.under_root), { rows: v.rows });
			judge('G1', `${S_OTHER} (made in ${X.other}: only the start of the name is the same) is not listed`, !rowNames(v).includes(S_OTHER));
			judge('G1', `This Mac’s ${S_LOCAL} is not listed`, !rowNames(v).includes(S_LOCAL));
			judge('G1', 'no notice, “+” and ▾ are enabled', v.notice === null && v.newDisabled === false && v.agentDisabled === false, { notice: v.notice, newDisabled: v.newDisabled, agentDisabled: v.agentDisabled });
			const lists = (await waitFor(() => ipcAfter(mark, 'tmux_list'), (l) => l.some(isAnswered), 30_000)).value.filter(isAnswered);
			const answersMachine = (c: CapturedIpc) => c.ok && bodyOf(c).remote === true && bodyOf(c).host === X.alias && !bodyOf(c).remoteFailure;
			judge('G1', `tmux_list answers the window’s machine: remote, host ${X.alias}, no failure`, lists.length >= 1 && lists.every(answersMachine), {
				tmux_list: brief(lists),
			});

			// #1004 (A2): no Show all checkbox in the ssh root's window (not greyed: absent).
			judge('G1', 'the ssh root’s window has no Show all checkbox (tmux-show-all is not in the DOM)', v.showAll === null, { showAll: v.showAll });
			fact('G1', 'tmux_list asked by the ssh root’s panel', { args: lists.map((c) => c.args) });
			// #1004 (A1): the next read still lists the three under the root only. The read is made without the window in
			// front (the 5-second reads need it in front, and this spec does not bring the app to the front): the panel is
			// hidden and shown again, and the new mount reads once with the store still {"showAll":true}.
			const mark2 = await ipcMark();
			await hideTmuxPanel('G1');
			const again = await revealPanel('G1', X.under_root);
			const nextLists = (await waitFor(() => ipcAfter(mark2, 'tmux_list'), (l) => l.some(isAnswered), 30_000)).value.filter(isAnswered);
			const nextNames = nextLists.map((c) => (Array.isArray(bodyOf(c).rows) ? (bodyOf(c).rows as { name?: string }[]).map((r) => r.name ?? '') : []));
			judge('G1', `the next read too: tmux_list answers remote, host ${X.alias}, no failure, exactly ${X.under_root.join(', ')}; the rows are exactly those (not -other, not This Mac’s); no Show all checkbox`, nextLists.length >= 1 && nextLists.every(answersMachine) && nextNames.every((n) => same(n, X.under_root)) && same(rowNames(again), X.under_root) && !rowNames(again).includes(S_OTHER) && !rowNames(again).includes(S_LOCAL) && again.showAll === null, {
				rows: again.rows,
				showAll: again.showAll,
				tmux_list: brief(nextLists),
			});
			await shot('req108s1-g1-store-show-all-on').catch(() => undefined);
			// #1004 (A1, Rust): the ssh root's way of tmux_list does not look at show_all. Asked straight from the page with
			// showAll: true (the panel itself only sends false), the answer still holds the three under the root only.
			const direct = await invokeFromPage<{ remote?: boolean; host?: string; rows?: { name?: string }[] }>('tmux_list', { showAll: true });
			const directNames = (direct.value?.rows ?? []).map((r) => r.name ?? '');
			judge('G1', `tmux_list { showAll: true } asked from the ssh root’s page answers exactly ${X.under_root.join(', ')} (not -other, not This Mac’s): Rust does not look at show_all`, direct.ok && direct.value?.remote === true && same(directNames, X.under_root) && !directNames.includes(S_OTHER) && !directNames.includes(S_LOCAL), {
				ok: direct.ok,
				error: direct.error,
				remote: direct.value?.remote,
				host: direct.value?.host,
				rows: directNames,
			});
			// #1004 (A3): the ssh root's window does not write this Mac's store.
			const storeAfter = await readTmuxPanelStore();
			judge('G1', `this Mac’s Show all store is left as it was (${showAllOn})`, storeAfter === showAllOn, { store: storeAfter });
			g1ok = same(rowNames(v), X.under_root) && same(rowNames(again), X.under_root);
		} finally {
			// #1004: put this Mac's Show all store back as it was before G1.
			await putTmuxPanelStoreBack().catch(() => undefined);
		}
	});

	it('G2: a row opens a `tmux: <name>` tab attached through ssh -t; the same row again only brings that tab to the front (契約4)', async () => {
		if (!g1ok) throw new Error('G1 did not list the sessions');
		const session = sessionOn('remote', S_ROOT);
		if (!session) environment('G2', `the SSH side has no ${S_ROOT}`);
		rootId = session.id;
		const before = await tabs();
		const mark = await ipcMark();
		const logMark = sshLog().length;
		const localClientsBefore = allClients('local');
		must('G2', `the row of ${S_ROOT} is pressed`, await onRow(S_ROOT, 'click'));
		const title = tmuxTabTitle(S_ROOT);
		const t = await waitFor(tabs, (l) => frontTab(l)?.title === title, 30_000);
		const opens = (await waitFor(() => ipcAfter(mark, 'tmux_open'), (l) => l.some(isAnswered), 30_000)).value;
		fact('G2', 'the IPC after the press', { ipc: brief(await ipcAfter(mark)) });
		const made = titled(t.value, title);
		rootTabId = made[0]?.id ?? null;
		judge('G2', `exactly one tab “${title}” after the press, none before, and it is in front`, t.ok && made.length === 1 && titled(before, title).length === 0, { before, after: t.value });
		judge('G2', `tmux_open asks for ${S_ROOT} on host ${X.alias} and answers`, opens.length >= 1 && opens.every((c) => argOf(c, 'session') === S_ROOT && argOf(c, 'host') === X.alias) && opens[0]!.ok, { tmux_open: brief(opens) });
		const roots = await ipcAfter(mark, 'set_root');
		judge('G2', 'the window’s root does not change (no set_root)', roots.length === 0, { set_root: brief(roots) });
		const clients = await waitFor(async () => clientsOf('remote', rootId), (c) => c.length >= 1, 30_000);
		judge('G2', `the SSH side’s server has a client on ${S_ROOT} (list-clients -t, attached over the sshd)`, clients.ok, { clients: clients.value });
		const lines = await waitFor(async () => sshLog().slice(logMark), (l) => l.some((x) => x.includes('attach-session')), 15_000);
		const attach = lines.value.filter((x) => x.includes('attach-session'));
		judge('G2', `the terminal’s login shell ran ssh -t ${X.alias} '<the tmux the listing found>' -u attach-session -t '${rootId}' (through the logging wrapper of the disposable ssh config; the ID single-quoted)`, attach.length === 1 && isAttachLine(attach[0]!, rootId), {
			ssh_log: lines.value,
			id: rootId,
			expected_tmux: X.remote_tmux,
		});
		const localClientsAfter = allClients('local');
		judge('G2', 'This Mac’s throwaway server got no client', localClientsAfter.length === localClientsBefore.length, { before: localClientsBefore, after: localClientsAfter });
		await shot('req108s1-g2-remote-tab').catch(() => undefined);

		// The same row again, with another tab in front.
		if (!rootTabId) throw new Error('G2 made no tab');
		await anotherTabInFront('G2', rootTabId);
		const before2 = await tabs();
		const clientsBefore = clientsOf('remote', rootId);
		const mark2 = await ipcMark();
		const logMark2 = sshLog().length;
		must('G2', `the row of ${S_ROOT} is pressed again`, await onRow(S_ROOT, 'click'));
		const front = await waitFor(tabs, (l) => frontTab(l)?.id === rootTabId, 15_000);
		judge('G2', 'again: the tab made by the first press is in front', front.ok, { front: frontTab(front.value), tab: rootTabId });
		await pause(3_000); // anything late (a second tab, a second attach) would show by now
		const after2 = await tabs();
		judge('G2', 'again: no tab is made', after2.length === before2.length && before2.every((b) => after2.some((a) => a.id === b.id)) && titled(after2, title).length === 1, { before: before2, after: after2 });
		const ipc2 = await ipcAfter(mark2, 'tmux_open');
		judge('G2', 'again: no tmux_open, no new ssh', ipc2.length === 0 && !sshLog().slice(logMark2).some((x) => x.includes('attach-session')), { tmux_open: brief(ipc2), ssh_log: sshLog().slice(logMark2) });
		const clientsAfter = clientsOf('remote', rootId);
		judge('G2', 'again: no new client on the session', clientsAfter.length >= 1 && clientsAfter.length <= clientsBefore.length, { before: clientsBefore, after: clientsAfter });
	});

	it('G3: “+” and ▾ make a session in the root on the SSH side and attach it; ▾ Claude Code starts `claude` there; a name with quotes and $() stays one name (契約5・16)', async () => {
		if (!g1ok) throw new Error('G1 did not list the sessions');
		// a) “+”
		must('G3', 'a) “+” is pressed', await clickInPanel('[data-testid="tmux-new"]'));
		const field = await waitFor(readPanel, (v) => v.nameInput !== null, 10_000);
		must('G3', 'a) the name field opens', field.ok);
		fact('G3', 'a) the name field’s default value', { value: field.value.nameInput, launch: field.value.launchLabel });
		await makeSession('G3', S_NEW, 'shell');
		await shot('req108s1-g3-new').catch(() => undefined);

		// b) ▾ ▸ Claude Code
		const claudeBefore = claudeLog().length;
		must('G3', 'b) ▾ is pressed', await clickInPanel('[data-testid="tmux-new-agent"]'));
		const menu = await waitFor(readPanel, (v) => (v.menu ?? []).some((m) => m.text === CLAUDE_CODE_LABEL), 10_000);
		must('G3', `b) its menu has “${CLAUDE_CODE_LABEL}”`, menu.ok, { menu: menu.value.menu });
		must('G3', `b) “${CLAUDE_CODE_LABEL}” is pressed`, await clickMenuItem(CLAUDE_CODE_LABEL));
		const field2 = await waitFor(readPanel, (v) => v.nameInput !== null, 10_000);
		must('G3', `b) the name field opens with “${CLAUDE_CODE_LABEL}” beside it`, field2.ok && field2.value.launchLabel === CLAUDE_CODE_LABEL, { launch: field2.value.launchLabel });
		await makeSession('G3', S_CLAUDE, 'claude');
		const started = await waitFor(async () => claudeLog().slice(claudeBefore), (l) => l.length >= 1, 45_000, 500);
		await pause(2_000); // a second start would show by now
		const runs = claudeLog().slice(claudeBefore);
		const cols = (runs[0] ?? '').split('\t');
		judge('G3', `b) the fake claude (${X.which_claude}) is started once, in the root’s folder ${X.proj}, with no argument`, started.ok && runs.length === 1 && cols[1] === X.proj && (cols[2] ?? '') === '', { runs });
		await shot('req108s1-g3-claude').catch(() => undefined);

		// c) a name with quotes, ; and $(): each piece would make a file under the probe folder if a shell ran it
		const pwn = ['pwn-semi', 'pwn-sub', 'pwn-bt'].map((f) => path.join(X.probe, f));
		const danger = `g108'x;>${pwn[0]};'$(>${pwn[1]})\`>${pwn[2]}\``;
		if (/[\s:.]/.test(danger)) environment('G3', 'the dangerous name holds a space, a colon or a dot (the base must have none)', { danger });
		const probeBefore = fs.readdirSync(X.probe).sort();
		must('G3', 'c) “+” is pressed', await clickInPanel('[data-testid="tmux-new"]'));
		must('G3', 'c) the name field opens', (await waitFor(readPanel, (v) => v.nameInput !== null, 10_000)).ok);
		await makeSession('G3', danger, 'shell');
		await pause(2_000);
		const probeAfter = fs.readdirSync(X.probe).sort();
		judge('G3', 'c) nothing else ran: none of the files the pieces of the name would make exists, no new file in the probe folder', pwn.every((f) => !fs.existsSync(f)) && JSON.stringify(probeAfter) === JSON.stringify(probeBefore), {
			before: probeBefore,
			after: probeAfter,
			name: danger,
		});
		await shot('req108s1-g3-danger').catch(() => undefined);
	});

	it('G4: End Session… (answered in the page) ends that session on the SSH side and it leaves the panel; Rename Session… is greyed (契約6・(d))', async () => {
		const target = sessionOn('remote', S_NEW);
		if (!target) throw new Error(`G3 made no ${S_NEW}`);
		const shown = await waitFor(readPanel, (v) => rowNames(v).includes(S_NEW), 15_000);
		must('G4', `the panel lists ${S_NEW}`, shown.ok);
		const othersBefore = namesOn('remote').filter((n) => n !== S_NEW);
		must('G4', `the row of ${S_NEW} gets the context menu (a contextmenu event)`, await onRow(S_NEW, 'contextmenu'));
		const menu = await waitFor(readPanel, (v) => v.menu !== null && v.menu.length === ROW_MENU.length, 10_000);
		await shot('req108s1-g4-menu').catch(() => undefined);
		judge('G4', `the menu: ${ROW_MENU.join(' / ')}, with Rename Session… greyed and the rest enabled`, menu.ok && JSON.stringify(menu.value.menu!.map((m) => m.text)) === JSON.stringify(ROW_MENU) && menu.value.menu!.every((m) => m.disabled === (m.text === 'Rename Session…')), {
			menu: menu.value.menu,
		});
		const asked = (await dialogsAsked()).length;
		const mark = await ipcMark();
		must('G4', 'End Session… is pressed', await clickMenuItem('End Session…'));
		const kill = await answered(mark, 'tmux_kill_session', 60_000);
		const dialogs = (await dialogsAsked()).slice(asked);
		judge('G4', `the confirmation is asked once (plugin:dialog|message “${END_SESSION_TITLE}”, answered “${END_SESSION_BUTTON}” in the page)`, dialogs.length === 1 && dialogs[0]!.answer === END_SESSION_BUTTON && dialogs[0]!.body.includes(S_NEW), { dialogs });
		judge('G4', `tmux_kill_session is asked with { session: ${S_NEW}, remote: true } and answers`, !!kill && kill.ok && argOf(kill, 'session') === S_NEW && argOf(kill, 'remote') === true, { ipc: kill && brief([kill]) });
		const gone = await waitFor(async () => sessionOn('remote', S_NEW), (s) => s === null, 20_000);
		judge('G4', `${S_NEW} is gone from the SSH side’s server`, gone.ok, { remote: serverSessions('remote') });
		const left = await waitFor(readPanel, (v) => !rowNames(v).includes(S_NEW), 15_000, 250);
		judge('G4', `${S_NEW} leaves the panel`, left.ok, { rows: left.value.rows });
		judge('G4', 'the other sessions stay', same(namesOn('remote'), othersBefore), { before: othersBefore, after: namesOn('remote') });
		await shot('req108s1-g4-ended').catch(() => undefined);
	});

	it('G6: after a reload the remote tmux tab attaches to the same session again (契約4・AC-108-6; before G5, which stops the sshd)', async () => {
		if (!rootTabId || !rootId) throw new Error('G2 made no tab');
		const title = tmuxTabTitle(S_ROOT);
		must('G6', `the row of ${S_ROOT} brings its tab to the front`, await onRow(S_ROOT, 'click'));
		const front = await waitFor(tabs, (l) => frontTab(l)?.title === title, 15_000);
		must('G6', `the tab “${title}” is in front before the reload`, front.ok, { front: frontTab(front.value) });
		const logMark = sshLog().length;
		const clientsBefore = clientsOf('remote', rootId);
		await browser.execute(() => {
			(window as unknown as { __req108s1OldPage?: boolean }).__req108s1OldPage = true;
			setTimeout(() => location.reload(), 0);
		});
		const reloaded = await waitFor(
			() => browser.execute(() => (window as unknown as { __req108s1OldPage?: boolean }).__req108s1OldPage !== true).catch(() => false),
			(v) => v,
			30_000,
			250,
		);
		must('G6', 'the page is reloaded (a new page: the old page’s mark is gone)', reloaded.ok);
		await prepareThePage();
		const back = await waitFor(tabs, (l) => frontTab(l)?.title === title, 60_000, 500);
		judge('G6', `after the reload the tab “${title}” is back and in front`, back.ok, { tabs: back.value });
		const lines = await waitFor(async () => sshLog().slice(logMark), (l) => l.some((x) => isAttachLine(x, rootId)), 45_000, 500);
		judge('G6', `the tab attached again: a new ssh -t ${X.alias} '<tmux>' -u attach-session -t '${rootId}' (the same session, by its id)`, lines.ok, {
			ssh_log: lines.value,
			note: 'other restored tmux tabs may attach too; only this one is judged',
		});
		const clients = await waitFor(async () => clientsOf('remote', rootId), (c) => c.length >= 1, 30_000);
		judge('G6', `the SSH side’s server has a client on ${S_ROOT}`, clients.ok, { before: clientsBefore, after: clients.value });
		const here = await waitFor(readPanel, (v) => markedHere(v, S_ROOT), HERE_WITHIN_MS, 250);
		judge('G6', `the row of ${S_ROOT} carries the opened mark “here” within ${HERE_WITHIN_MS} ms of the attach after the reload (the next read)`, here.ok, {
			row: here.value.rows.find((r) => r.name === S_ROOT) ?? null,
			present: here.value.present,
		});
		const panel = await waitFor(readPanel, (v) => X.under_root.every((s) => rowNames(v).includes(s)), 60_000, 500);
		judge('G6', 'the panel lists the sessions under the root again', panel.ok, { rows: panel.value.rows, present: panel.value.present });
		await shot('req108s1-g6-reloaded').catch(() => undefined);
	});

	it('G5: the sshd stopped: one line instead of the rows, no row left, “+” and ▾ greyed (契約8)', async () => {
		const v0 = await waitFor(readPanel, (v) => v.present && v.rows.length > 0, 30_000);
		must('G5', 'the panel lists rows before the sshd stops', v0.ok, { view: v0.value });
		if (!fs.existsSync(path.join(X.sshd_dir, '.vellis-e2e-sshd'))) environment('G5', `${X.sshd_dir} is not the disposable sshd`);
		const mark = await ipcMark();
		const stopped = execFileSync(path.resolve('scripts/e2e-sshd.sh'), ['stop', X.sshd_dir], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
		fact('G5', 'scripts/e2e-sshd.sh stop', { out: stopped });
		const failed = (v: PanelView) => v.notice !== null && v.rows.length === 0;
		let r = await waitFor(readPanel, failed, 30_000, 500);
		let nudged = false;
		if (!r.ok) {
			// The panel reads every TMUX_REMOTE_REFRESH_INTERVAL_MS only while the window is in front. A press on a row
			// whose tab is open only brings that tab to the front and reads again right after (契約7), without bringing the
			// window to the front. (#1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす): もとは Show All を
			// 入れて外して読ませていた。ssh の窓にチェックは無い。)
			nudged = await onRow(S_ROOT, 'click');
			r = await waitFor(readPanel, failed, 60_000, 500);
		}
		await shot('req108s1-g5-cant-connect').catch(() => undefined);
		const lists = (await ipcAfter(mark, 'tmux_list')).filter(isAnswered);
		const failing = lists.filter((c) => {
			const f = bodyOf(c).remoteFailure as { kind?: string } | undefined;
			return !!f && f.kind === 'cant_connect';
		});
		const last = failing.at(-1);
		const reason = last ? String((bodyOf(last).remoteFailure as { reason?: string }).reason ?? '') : '';
		fact('G5', 'the panel and the listing after the stop', { view: r.value, nudged, tmux_list: brief(lists.slice(-3)) });
		judge('G5', 'tmux_list answers the failure as cant_connect with a reason', !!last && reason.length > 0, { reason });
		judge('G5', 'the panel shows exactly one line, the reason the listing gave', r.ok && r.value.notice!.length === 1 && r.value.notice![0] === reason, { notice: r.value.notice, reason });
		judge('G5', 'no row is left (the last rows are not shown)', r.ok && r.value.rows.length === 0, { rows: r.value.rows });
		judge('G5', '“+” and ▾ are greyed', r.value.newDisabled === true && r.value.agentDisabled === true, { newDisabled: r.value.newDisabled, agentDisabled: r.value.agentDisabled });
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req108s1 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
