import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitMenu,
	explorerHasRow,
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
 * 要件98 ステージ2 AC-98-10 (docs/requirements/req-98.md 契約10〜15): an SSH machine on the Dashboard's tmux section on a
 * real device, driven against the live webview of a webdriver build (`scripts/gate-device/run-gate-spec.sh req98s2`).
 * The SSH machine is the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias `vellis-e2e`); the app runs in that
 * sshd's fake home.
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req98s2-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact):
 *  - G1 (契約10) the argument-less launch shows the Dashboard; the app reads the machine list from `agents.remoteHosts`
 *       of the home's settings.json (`agents_ssh_hosts` answers [vellis-e2e, <unreachable>] in that order); the tmux
 *       section has the Add SSH Machine… button
 *  - G2 (契約12) after `This Mac` come the machine headings in the registered order (`vellis-e2e`, then the unreachable
 *       one), `vellis-e2e` with the small `ssh` and no Connecting / Can't note once read; under it the remote server's
 *       four sessions in root groups: the remote root of history.json (`ssh://vellis-e2e<home>/w/proj98`, name proj98,
 *       path `~/w/proj98`) holds the sessions made in proj98 and in proj98/sub (the deepest known root), the session in a
 *       folder under no root of that machine is its own group `ssh://vellis-e2e<folder>` (the `file://` Recent Folder
 *       of the same place is This Mac's and is NOT used for the machine); exactly two groups, each session once, every
 *       row carries data-host. This Mac lists only its own throwaway server's session (none of the machine's)
 *  - G3 (契約14) a press on proj98/sub's remote row: the window's root becomes `ssh://vellis-e2e<home>/w/proj98`
 *       (`set_root`, once), the Dashboard closes, exactly one new tab `tmux: vellis-gate-98s2-proj-sub` is in front,
 *       `tmux_open` asks for that session on host vellis-e2e after `set_root`; the attach is real: the machine's
 *       throwaway server gets a client on that session (`list-clients -t`), the login shell ran
 *       `ssh -t vellis-e2e '<tmux>' -u attach-session -t '<ID>'` (the logging wrapper of the sshd's `ssh -F`; the ID
 *       single-quoted for the remote shell), and This Mac's server got no client
 *  - G4 (契約14 + 契約7 の 1; findTmuxTab looks at the machine too)
 *       a) another tab in front, the Dashboard again, the same remote row: no new tab, the Dashboard closes, the G3 tab
 *          is in front, no set_root / tmux_open, no new client
 *       b) the remote row of vellis-gate-98s2-twin (This Mac has a session of the same name): a new remote tab
 *          `tmux: vellis-gate-98s2-twin` (tmux_open with host), a client on the machine's twin, none on This Mac's
 *       c) This Mac's row of vellis-gate-98s2-twin: NOT the remote tab — the root becomes This Mac's folder of that
 *          session (`set_root` file://…), `tmux_open` without a host, a client on This Mac's twin, the machine's twin
 *          keeps its client count, and the tab in front is not the remote twin tab
 *       d) the remote twin row again: the remote twin tab comes to the front (not This Mac's), no set_root / tmux_open
 *  - G5 (契約15) the machine heading of vellis-e2e (its title = `ssh://vellis-e2e<home>`, the home the listing told):
 *       pressed, the Dashboard closes and the root becomes that URI (`set_root`, once); no tmux_open
 *  - G6 (契約11) File ▸ SSH Machines… (read by AX when it can be: right after New Agent Session…, which is right after New tmux Session, no shortcut; pressed by
 *       AX when it can be, else its event `menu_ssh_machines` is emitted) opens the Machines sheet
 *       (`data-testid="machines-sheet"`) with the shared list checked (vellis-e2e and the unreachable one); Done closes
 *       it; the Dashboard's Add SSH Machine… opens the same sheet (one sheet, the same entries and checks); Done again
 *  - G7 (契約13) the unreachable machine (`<user>@127.0.0.1:<a port nothing listens on>`): its heading says
 *       `(Can't connect…)`, the reason line is there, no rows under it; vellis-e2e is not affected
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Throwaway things (scripts/gate-device/req98s2-fixtures.sh and scripts/e2e-sshd.sh, made by run-gate-spec.sh req98s2;
 * the values are in `<base>/expect.json`):
 *  - the disposable sshd (127.0.0.1, a free port, the current user, pubkey only) with SetEnv HOME=<its fake home> and
 *    TMUX_TMPDIR=<base>/rtmux; its fake home is the app's home too (settings.json, history.json, ~/.ssh/config =
 *    the disposable config; .zprofile puts a logging `ssh` wrapper first on the login shell's PATH)
 *  - a short base /private/tmp/v98s2.XXXXXX (VELLIS_GATE_REQ98S2_BASE) with two tmux servers:
 *    This Mac's (socket <base>/ltmux/tmux-<uid>/default; the app's TMUX_TMPDIR) holding vellis-gate-98s2-twin, and the
 *    SSH machine's (socket <base>/rtmux/tmux-<uid>/default; reached by the app only over the sshd) holding
 *    vellis-gate-98s2-loose / -proj / -proj-sub / -twin
 *  - run-gate-spec.sh's trap quits the app, kills both servers by their socket paths, deletes the base, stops the sshd
 *
 * The user's environment is not touched: every tmux command here runs with `-S <a socket under the base>` (refused
 * otherwise) and without TMUX / TMUX_PANE; the app's tmux uses TMUX_TMPDIR=<base>/ltmux and the shell over the sshd
 * TMUX_TMPDIR=<base>/rtmux (checked by the fixtures over ssh before any tmux ran there, and again here before the
 * first press); ssh only reaches 127.0.0.1's disposable sshd with the disposable config / known_hosts / key; nothing
 * is pressed by real input (webdriver clicks in the page; AX only reads / presses this app's own File menu).
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate98s2 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate98s2"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   VELLIS_GATE_BIN="$out/vellis-gate98s2" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out" \
 *     scripts/gate-device/run-gate-spec.sh req98s2
 *   rm -f ~/Library/Preferences/vellis-gate98s2.plist   # the copy's AppKit defaults (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const REPORT = 'req98s2-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ98S2_BASE ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';

/** `<base>/expect.json` (req98s2-fixtures.sh). */
interface Expect {
	base: string;
	home: string;
	alias: string;
	dead_host: string;
	proj: string;
	proj_sub: string;
	loose_remote: string;
	loose_local_root: string;
	twin_local: string;
	ltmux: string;
	rtmux: string;
	lsock: string;
	rsock: string;
	tmux: string;
	remote_tmux: string;
	ssh_log: string;
	sshd_port: string;
	config: string;
	settings: string;
	remote_sessions: string[];
	local_sessions: string[];
}
let X: Expect;

const S_LOOSE = 'vellis-gate-98s2-loose';
const S_PROJ = 'vellis-gate-98s2-proj';
const S_PROJ_SUB = 'vellis-gate-98s2-proj-sub';
const S_TWIN = 'vellis-gate-98s2-twin';

// The Dashboard's DOM (src/components/Dashboard.svelte) and the words of the product.
const DASH = '.root-picker.dashboard';
const TMUX_SECTION = `${DASH} section.dashboard-tmux`;
/** $lib/dashboard-tmux THIS_MAC_LABEL / ADD_SSH_MACHINE_LABEL / MENU_SSH_MACHINES_EVENT. */
const THIS_MAC = 'This Mac';
const ADD_SSH_MACHINE = 'Add SSH Machine…';
const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';
/** $lib/agents/snapshot SSH_BADGE / CANT_CONNECT_NOTE. */
const SSH_BADGE = 'ssh';
const CANT_CONNECT = "Can't connect";
/** src-tauri/src/menu.rs: the File menu's items. */
const FILE_MENU = 'File';
const SSH_MACHINES_ITEM = 'SSH Machines…';
const NEW_TMUX_SESSION_ITEM = 'New tmux Session';
const NEW_AGENT_SESSION_ITEM = 'New Agent Session…'; // 要件102: right after New tmux Session; SSH Machines… follows it (2026-12-12 由谷承認)
/** $lib/layout/tab-content tmuxTabTitle. */
const tmuxTabTitle = (session: string) => `tmux: ${session}`;
/** Go ▸ Dashboard's event ($lib/dashboard MENU_DASHBOARD_EVENT) and File ▸ New Tab's ($lib/new-tab MENU_NEW_TAB_EVENT). */
const MENU_DASHBOARD_EVENT = 'menu_dashboard';
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
const CAPTURE = ['set_root', 'tmux_reveal', 'tmux_open', 'agents_set_remote_hosts'];

const sshUri = (abs: string) => `ssh://${X.alias}${abs}`;
const fileUri = (abs: string) => `file://${abs}`;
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

/** The clients `side`'s server has on `session` (`list-clients -t`); [] when it cannot be read. */
function clientsOf(side: Side, session: string): string[] {
	try {
		return tmux(side, ['list-clients', '-t', session, '-F', '#{client_name}\t#{session_name}'])
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
	}
}

/** `session`'s id (`$N`) on `side`'s server, or null. */
function sessionIdOf(side: Side, session: string): string | null {
	try {
		const line = tmux(side, ['list-sessions', '-F', '#{session_id}\t#{session_name}'])
			.split('\n')
			.find((l) => l.split('\t')[1] === session);
		return line ? line.split('\t')[0]! : null;
	} catch {
		return null;
	}
}

/** The lines the `ssh` wrapper of the login shell logged (one per `ssh` the app's terminals ran). */
function sshLog(): string[] {
	try {
		return fs.readFileSync(X.ssh_log, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
}

// --- AX: this app's File menu ------------------------------------------------------------------------

function axEnv(): NodeJS.ProcessEnv {
	return { ...process.env, AXTOOL_EXPECT_EXE: bin };
}
function appPid(): number | null {
	if (!axtool || !bin) return null;
	try {
		const pids = execFileSync(axtool, ['pids-of-exe', bin], { encoding: 'utf8', timeout: 30_000, env: axEnv() })
			.split('\n')
			.filter(Boolean)
			.map((l) => (JSON.parse(l) as { pid: number }).pid);
		return pids.length === 1 ? pids[0]! : null;
	} catch {
		return null;
	}
}
interface MenuItemFacts {
	title: string;
	enabled: boolean;
	cmd_char?: string;
	separator?: boolean;
}
function fileMenuItems(pid: number): MenuItemFacts[] | null {
	try {
		const out = execFileSync(axtool, ['menudetail', String(pid), FILE_MENU], { encoding: 'utf8', env: axEnv(), timeout: 30_000 });
		const items = out
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as MenuItemFacts);
		return items.length > 0 ? items : null;
	} catch {
		return null;
	}
}
function pressFileMenuItem(pid: number, item: string): { pressed: boolean; detail: string } {
	try {
		const out = execFileSync(axtool, ['menupress', String(pid), FILE_MENU, item], { encoding: 'utf8', env: axEnv(), timeout: 30_000 }).trim();
		const parsed = JSON.parse(out.split('\n').filter(Boolean).at(-1) ?? '{}') as { pressed?: boolean };
		return { pressed: parsed.pressed === true, detail: out };
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		return { pressed: false, detail: err.stderr?.trim() || err.message || String(e) };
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

async function exists(selector: string): Promise<boolean> {
	return browser.execute((s) => document.querySelector(s) !== null, selector);
}
const dashboardOpen = () => exists(DASH);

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

interface GroupView {
	root: string;
	name: string;
	path: string;
	sessions: string[];
	/** data-host of each row (null for This Mac's rows). */
	hosts: (string | null)[];
}
interface MachineView {
	/** This Mac, or the host written in the heading. */
	name: string;
	/** null = This Mac. */
	host: string | null;
	badge: string | null;
	note: string | null;
	reason: string | null;
	/** The heading's title (= the home URI it opens) for a machine. */
	title: string | null;
	stale: boolean;
	notes: string[];
	groups: GroupView[];
}
interface TmuxView {
	present: boolean;
	/** The machine headings in document order (This Mac first). */
	order: string[];
	addButton: { present: boolean; text: string; inSection: boolean };
	machines: MachineView[];
}
async function readTmux(): Promise<TmuxView> {
	return browser.execute((sectionSel) => {
		const sec = document.querySelector<HTMLElement>(sectionSel);
		if (!sec) return { present: false, order: [], addButton: { present: false, text: '', inSection: false }, machines: [] };
		const text = (el: Element | null | undefined) => (el?.textContent ?? '').trim();
		const groupsIn = (els: HTMLElement[]) =>
			els.map((g) => {
				const h = g.querySelector<HTMLElement>('.tmux-group-heading');
				const rows = Array.from(g.querySelectorAll<HTMLElement>('.tmux-session-row'));
				return {
					root: h?.title ?? '',
					name: text(h?.querySelector('.tmux-group-name')),
					path: text(h?.querySelector('.tmux-group-path')),
					sessions: rows.map((r) => r.dataset.session ?? ''),
					hosts: rows.map((r) => (r.dataset.host === undefined ? null : r.dataset.host)),
				};
			});
		const remoteBoxes = Array.from(sec.querySelectorAll<HTMLElement>('.tmux-remote-machine'));
		const inRemote = (el: Element) => remoteBoxes.some((b) => b.contains(el));
		const localGroups = Array.from(sec.querySelectorAll<HTMLElement>('.tmux-group')).filter((g) => !inRemote(g));
		const localNotes = Array.from(sec.querySelectorAll<HTMLElement>('.empty'))
			.filter((e) => !inRemote(e))
			.map((e) => text(e));
		const thisMac = {
			name: text(sec.querySelector('h3.tmux-machine')),
			host: null,
			badge: null,
			note: null,
			reason: null,
			title: null,
			stale: false,
			notes: localNotes,
			groups: groupsIn(localGroups),
		};
		const remotes = remoteBoxes.map((box) => {
			const heading = box.querySelector<HTMLElement>('.tmux-machine-heading');
			return {
				name: text(heading?.querySelector('.tmux-machine-name')),
				host: box.dataset.host ?? '',
				badge: heading?.querySelector('.tmux-machine-ssh') ? text(heading.querySelector('.tmux-machine-ssh')) : null,
				note: heading?.querySelector('.tmux-machine-note') ? text(heading.querySelector('.tmux-machine-note')) : null,
				reason: box.querySelector('.tmux-machine-reason') ? text(box.querySelector('.tmux-machine-reason')) : null,
				title: heading?.title ?? null,
				stale: box.hasAttribute('data-stale'),
				notes: Array.from(box.querySelectorAll<HTMLElement>('.empty')).map((e) => text(e)),
				groups: groupsIn(Array.from(box.querySelectorAll<HTMLElement>('.tmux-group'))),
			};
		});
		const order = Array.from(sec.querySelectorAll<HTMLElement>('.tmux-machine')).map((m) =>
			m.classList.contains('tmux-machine-heading') ? text(m.querySelector('.tmux-machine-name')) : text(m),
		);
		const add = sec.querySelector<HTMLElement>('.tmux-add-machine');
		return {
			present: true,
			order,
			addButton: { present: !!add, text: text(add), inSection: !!add && sec.contains(add) },
			machines: [thisMac, ...remotes],
		};
	}, TMUX_SECTION) as Promise<TmuxView>;
}
const machineOf = (v: TmuxView, host: string | null) => v.machines.find((m) => m.host === host) ?? null;
const sessionsOf = (m: MachineView | null) => (m ? m.groups.flatMap((g) => g.sessions) : []);

/** Press the row of `session` under `host` (null = This Mac) — a click in the page; no real input. */
async function pressRow(host: string | null, session: string): Promise<boolean> {
	return browser.execute(
		(sectionSel, h, name) => {
			const sec = document.querySelector(sectionSel);
			if (!sec) return false;
			const boxes = Array.from(sec.querySelectorAll<HTMLElement>('.tmux-remote-machine'));
			const scope: Element | undefined = h === null ? sec : boxes.find((b) => b.dataset.host === h);
			if (!scope) return false;
			const row = Array.from(scope.querySelectorAll<HTMLElement>('.tmux-session-row')).find(
				(r) => r.dataset.session === name && (h === null ? !boxes.some((b) => b.contains(r)) : r.dataset.host === h),
			);
			if (!row) return false;
			row.click();
			return true;
		},
		TMUX_SECTION,
		host,
		session,
	);
}
/** Press the heading of the machine `host` (a click in the page). */
async function pressMachineHeading(host: string): Promise<boolean> {
	return browser.execute(
		(sectionSel, h) => {
			const box = Array.from(document.querySelectorAll<HTMLElement>(`${sectionSel} .tmux-remote-machine`)).find((b) => b.dataset.host === h);
			const heading = box?.querySelector<HTMLElement>('.tmux-machine-heading');
			if (!heading) return false;
			heading.click();
			return true;
		},
		TMUX_SECTION,
		host,
	);
}

interface SheetView {
	count: number;
	inFrame: boolean;
	/** data-testid of every element inside the sheet, in order (the sheet's shape). */
	testids: string[];
	checks: { host: string; checked: boolean }[];
}
async function readSheet(): Promise<SheetView> {
	return browser.execute(() => {
		const sheets = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="machines-sheet"]'));
		const sheet = sheets[0];
		if (!sheet) return { count: 0, inFrame: false, testids: [], checks: [] };
		const prefix = 'machine-check-';
		return {
			count: sheets.length,
			inFrame: !!sheet.closest('.machines-sheet-frame'),
			testids: Array.from(sheet.querySelectorAll<HTMLElement>('[data-testid]')).map((e) => e.dataset.testid ?? ''),
			checks: Array.from(sheet.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
				.filter((c) => (c.dataset.testid ?? '').startsWith(prefix))
				.map((c) => ({ host: (c.dataset.testid ?? '').slice(prefix.length), checked: c.checked })),
		};
	});
}
async function pressSheetDone(): Promise<boolean> {
	return browser.execute(() => {
		const done = document.querySelector<HTMLElement>('[data-testid="machines-sheet"] [data-testid="machines-done"]');
		if (!done) return false;
		done.click();
		return true;
	});
}
async function pressAddSshMachine(): Promise<boolean> {
	return browser.execute((sectionSel) => {
		const add = document.querySelector<HTMLElement>(`${sectionSel} .tmux-add-machine`);
		if (!add) return false;
		add.click();
		return true;
	}, TMUX_SECTION);
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
const argOf = (c: CapturedIpc, key: string): unknown => (c.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const brief = (list: CapturedIpc[]) =>
	list.map((c) => ({ seq: c.seq, cmd: c.cmd, uri: argOf(c, 'uri'), session: argOf(c, 'session'), host: argOf(c, 'host'), ok: c.ok, body: c.cmd === 'tmux_open' ? undefined : c.body }));
async function ipcAfter(mark: number): Promise<CapturedIpc[]> {
	return (await captured()).slice(mark);
}

/** Open the Dashboard by Go ▸ Dashboard's event and wait until `host`'s section (null = This Mac) lists `session`. */
async function showDashboard(gate: string, host: string | null, session: string): Promise<void> {
	await emitMenu(MENU_DASHBOARD_EVENT);
	const open = await waitFor(dashboardOpen, (v) => v, 10_000);
	must(gate, 'Go ▸ Dashboard’s event (menu_dashboard) shows the Dashboard in this window', open.ok);
	const listed = await waitFor(readTmux, (v) => sessionsOf(machineOf(v, host)).includes(session), 60_000);
	must(gate, `the Dashboard lists ${session} under ${host ?? THIS_MAC} again`, listed.ok, { machine: machineOf(listed.value, host) });
}

/** Put another tab in front of `tabId` (File ▸ New Tab's event), so "comes to the front" means something. */
async function anotherTabInFront(gate: string, tabId: string): Promise<void> {
	await emitMenu(MENU_NEW_TAB_EVENT);
	const other = await waitFor(
		tabs,
		(list) => {
			const f = frontTab(list);
			return !!f && f.id !== tabId;
		},
		10_000,
	);
	if (!other.ok) environment(gate, 'File ▸ New Tab’s event did not put another tab in front', { tabs: other.value });
}

// =======================================================================================
describe('要件98 ステージ2 AC-98-10 gate: an SSH machine’s tmux sessions on the Dashboard, a press that opens the ssh root and attaches a tmux tab over ssh -t', function () {
	this.timeout(600_000);
	let g2ok = false;
	let projSubTab: TabInfo | null = null;
	let remoteTwinTab: TabInfo | null = null;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REQ98S2_BASE: base, VELLIS_E2E_SSH_HOME: sshHome, TMUX_TMPDIR: appTmuxTmp })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req98s2)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(base, 'expect.json'), 'utf8')) as Expect;
		if (process.env.TMUX || process.env.TMUX_PANE) environment('setup', 'TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		if (appTmuxTmp !== X.ltmux) environment('setup', `the app's TMUX_TMPDIR (${appTmuxTmp}) is not the gate's This Mac folder ${X.ltmux}; refusing to touch tmux`);
		if (!X.rtmux.startsWith(`${base}/`) || !X.ltmux.startsWith(`${base}/`)) environment('setup', 'the tmux folders are not under the base; refusing');
		if (X.home !== fs.realpathSync(sshHome)) environment('setup', `the fixtures' home ${X.home} is not the sshd's fake home ${sshHome}`);
		// The sshd hands TMUX_TMPDIR=<base>/rtmux to its sessions (the fixtures checked it over ssh; the config is read again here).
		const sshdConfig = fs.readFileSync(path.join(process.env.VELLIS_E2E_SSHD_DIR ?? '', 'sshd', 'sshd_config'), 'utf8');
		const setEnv = sshdConfig.split('\n').find((l) => l.startsWith('SetEnv ')) ?? '';
		if (!setEnv.split(/\s+/).includes(`TMUX_TMPDIR=${X.rtmux}`)) environment('setup', 'the sshd does not set TMUX_TMPDIR to the gate’s machine folder; refusing', { setEnv });
		for (const d of [X.proj, X.proj_sub, X.loose_remote, X.twin_local]) {
			if (!fs.existsSync(d)) throw new Error(`fixture ${d} is missing (req98s2-fixtures.sh)`);
		}
		const remote = tmux('remote', ['list-sessions', '-F', '#{session_id}\t#{session_name}\t#{session_path}']);
		const local = tmux('local', ['list-sessions', '-F', '#{session_id}\t#{session_name}\t#{session_path}']);
		const names = (out: string) => out.split('\n').filter(Boolean).map((l) => l.split('\t')[1] ?? '');
		if (!same(names(remote), X.remote_sessions)) environment('setup', 'the machine’s throwaway server does not hold the four sessions', { remote });
		if (!same(names(local), X.local_sessions)) environment('setup', 'This Mac’s throwaway server does not hold the twin session', { local });
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(CAPTURE);
		fact('setup', 'the app is up with the fixtures', { pid: appPid(), expect: X, setEnv, remote: remote.split('\n').filter(Boolean), local: local.split('\n').filter(Boolean) });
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
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails });
	});

	it('G1: the launch Dashboard; the machine list is agents.remoteHosts of settings.json; Add SSH Machine… is in the tmux section (契約10)', async () => {
		const open = await waitFor(dashboardOpen, (v) => v, 30_000);
		must('G1', 'the argument-less launch shows the Dashboard', open.ok);
		const settings = fs.readFileSync(X.settings, 'utf8');
		fact('G1', 'settings.json of the throwaway home', { path: X.settings, settings });
		const hosts = await invokeFromPage<{ config_hosts: string[]; selected: string[]; warnings: string[] }>('agents_ssh_hosts');
		judge('G1', 'the app reads the machines from agents.remoteHosts: [vellis-e2e, the unreachable one], in that order, no warning', hosts.ok && JSON.stringify(hosts.value?.selected) === JSON.stringify([X.alias, X.dead_host]) && (hosts.value?.warnings ?? []).length === 0, {
			answer: hosts.value,
			error: hosts.error,
		});
		const v = await waitFor(readTmux, (x) => x.present, 15_000);
		must('G1', 'section.dashboard-tmux is on the Dashboard', v.ok);
		judge('G1', `the tmux section has the button “${ADD_SSH_MACHINE}”`, v.value.addButton.present && v.value.addButton.inSection && v.value.addButton.text === ADD_SSH_MACHINE, { addButton: v.value.addButton });
		await shot('req98s2-g1-dashboard').catch(() => undefined);
	});

	it('G2: This Mac, then vellis-e2e (ssh) and the unreachable machine; under vellis-e2e its sessions in root groups (契約12)', async () => {
		// The first read of the machine (ssh + the fixed command), or a later one (every 10 s).
		const r = await waitFor(
			readTmux,
			(v) => same(sessionsOf(machineOf(v, X.alias)), X.remote_sessions) && sessionsOf(machineOf(v, null)).includes(S_TWIN),
			90_000,
			500,
		);
		const v = r.value;
		await shot('req98s2-g2-machines').catch(() => undefined);
		fact('G2', 'the tmux section as read', { view: v, waited_ok: r.ok });
		judge('G2', `the machine headings in order: ${THIS_MAC}, ${X.alias}, ${X.dead_host} (the registered order after This Mac)`, JSON.stringify(v.order) === JSON.stringify([THIS_MAC, X.alias, X.dead_host]), { order: v.order });
		const m = machineOf(v, X.alias);
		must('G2', `the machine ${X.alias} lists the four sessions of its tmux server (read over the sshd)`, r.ok, { machine: m });
		judge('G2', `${X.alias}’s heading: the host name with the small “${SSH_BADGE}”, no Connecting / Can’t note, no reason line, not faded`, m!.name === X.alias && m!.badge === SSH_BADGE && m!.note === null && m!.reason === null && !m!.stale, {
			machine: { ...m, groups: undefined },
		});
		const proj = m!.groups.filter((g) => g.root === sshUri(X.proj));
		judge('G2', 'the remote root of history.json (ssh://vellis-e2e…/w/proj98) holds the sessions made in proj98 and in proj98/sub (the deepest known root)', proj.length === 1 && same(proj[0]!.sessions, [S_PROJ, S_PROJ_SUB, S_TWIN]) && proj[0]!.name === 'proj98', {
			proj,
			expected_root: sshUri(X.proj),
		});
		judge('G2', 'that group’s heading path is written from the machine’s home: ~/w/proj98', proj[0]?.path === '~/w/proj98', { path: proj[0]?.path });
		const loose = m!.groups.filter((g) => g.sessions.includes(S_LOOSE));
		judge(
			'G2',
			'the session in a folder under no root of the machine is a group of its own whose root is ssh://vellis-e2e<that folder> (This Mac’s file:// Recent Folder of the same place is not used)',
			loose.length === 1 && loose[0]!.root === sshUri(X.loose_remote) && same(loose[0]!.sessions, [S_LOOSE]) && loose[0]!.name === 'work',
			{ loose, expected_root: sshUri(X.loose_remote), not: [fileUri(X.loose_local_root), sshUri(X.loose_local_root)] },
		);
		const all = sessionsOf(m);
		judge('G2', `exactly two groups under ${X.alias}, each session once, every row marked data-host=${X.alias}`, m!.groups.length === 2 && all.length === X.remote_sessions.length && X.remote_sessions.every((s) => all.filter((x) => x === s).length === 1) && m!.groups.every((g) => g.hosts.every((h) => h === X.alias)), {
			groups: m!.groups,
		});
		const mac = machineOf(v, null);
		judge('G2', `${THIS_MAC} lists only its own server’s session (${S_TWIN} in ${X.twin_local}); none of the machine’s sessions is under ${THIS_MAC}`, !!mac && same(sessionsOf(mac), [S_TWIN]) && mac.groups.length === 1 && mac.groups[0]!.root === fileUri(X.twin_local) && mac.groups[0]!.hosts.every((h) => h === null), {
			thisMac: mac,
		});
		g2ok = r.ok;
	});

	it('G3: a press on a remote row opens ssh://vellis-e2e<root> and attaches a `tmux: <name>` tab through ssh -t (契約14)', async () => {
		if (!g2ok) throw new Error('G2 did not list the machine’s sessions');
		const id = sessionIdOf('remote', S_PROJ_SUB);
		if (!id) environment('G3', `the machine’s server has no id for ${S_PROJ_SUB}`);
		const before = await tabs();
		const mark = (await captured()).length;
		const logMark = sshLog().length;
		const localBefore = clientsOf('local', S_TWIN);
		must('G3', `the remote row of ${S_PROJ_SUB} (under ${X.alias}) is pressed`, await pressRow(X.alias, S_PROJ_SUB));
		const closed = await waitFor(dashboardOpen, (v) => !v, 20_000);
		judge('G3', 'the Dashboard closes', closed.ok);
		const title = tmuxTabTitle(S_PROJ_SUB);
		const t = await waitFor(tabs, (list) => list.some((x) => x.title === title), 20_000);
		const ipc = await waitFor(
			() => ipcAfter(mark),
			(list) => list.some((c) => c.cmd === 'tmux_open' && c.body !== null),
			30_000,
		);
		const after = ipc.value;
		fact('G3', 'the IPC after the press', { ipc: brief(after) });
		const roots = after.filter((c) => c.cmd === 'set_root');
		judge('G3', `the window’s root becomes ${sshUri(X.proj)}: one set_root with that URI, answered`, roots.length === 1 && argOf(roots[0]!, 'uri') === sshUri(X.proj) && roots[0]!.ok, {
			set_root: brief(roots),
			expected: sshUri(X.proj),
		});
		const made = titled(t.value, title);
		projSubTab = made[0] ?? null;
		judge('G3', `exactly one tab titled “${title}” after the press, and none before`, made.length === 1 && titled(before, title).length === 0, {
			before,
			after: t.value,
			replacedEmptyTab: made.length === 1 && before.some((x) => x.id === made[0]!.id),
		});
		const front = await waitFor(tabs, (list) => frontTab(list)?.title === title, 10_000);
		judge('G3', 'that tab is in front', front.ok, { front: frontTab(front.value) });
		const opens = after.filter((c) => c.cmd === 'tmux_open');
		const firstRoot = roots[0]?.seq ?? Number.POSITIVE_INFINITY;
		judge('G3', `tmux_open asks for ${S_PROJ_SUB} on host ${X.alias} after set_root, and answers`, opens.length >= 1 && opens.every((c) => argOf(c, 'session') === S_PROJ_SUB && argOf(c, 'host') === X.alias) && opens[0]!.ok && opens[0]!.seq > firstRoot, {
			tmux_open: brief(opens),
		});
		const clients = await waitFor(async () => clientsOf('remote', S_PROJ_SUB), (c) => c.length >= 1, 30_000);
		judge('G3', `the machine’s throwaway server has a client on ${S_PROJ_SUB} (tmux list-clients -t, attached over the sshd)`, clients.ok, { clients: clients.value });
		const lines = await waitFor(async () => sshLog().slice(logMark), (l) => l.some((x) => x.includes('attach-session')), 10_000);
		const attach = lines.value.filter((x) => x.includes('attach-session'));
		// The wrapper logs "$*": `-t`, the host, and the remote command as one word: '<tmux>' -u attach-session -t '<ID>'.
		const prefix = `-t ${X.alias} '/`;
		const suffix = `' -u attach-session -t '${id}'`;
		judge(
			'G3',
			`the terminal’s login shell ran ssh -t ${X.alias} '<the absolute tmux the listing found>' -u attach-session -t '${id}' (through the disposable ssh config; the ID single-quoted for the remote shell; no -d)`,
			attach.length === 1 && attach[0]!.startsWith(prefix) && attach[0]!.endsWith(suffix) && !attach[0]!.slice(prefix.length - 1, -suffix.length).includes("'"),
			{ ssh_log: lines.value, id, expected_tmux: X.remote_tmux },
		);
		const localAfter = clientsOf('local', S_TWIN);
		judge('G3', `${THIS_MAC}’s throwaway server got no client (the attach went over ssh)`, localAfter.length === localBefore.length, { before: localBefore, after: localAfter });
		const tree = await waitFor(() => explorerHasRow(sshUri(path.join(X.proj, 'notes.md'))), (v) => v, 15_000);
		fact('G3', 'the Explorer lists proj98/notes.md over ssh (the root is the ssh root)', { listed: tree.value });
		await shot('req98s2-g3-remote-tmux-tab').catch(() => undefined);
	});

	it('G4: the same remote row brings that tab to the front; a This Mac session of the same name gets its own tab (契約14・契約7 の 1)', async () => {
		if (!projSubTab) throw new Error('G3 made no tmux tab');
		const tabId = projSubTab.id;

		// a) the same remote row again
		await anotherTabInFront('G4', tabId);
		await showDashboard('G4', X.alias, S_PROJ_SUB);
		let before = await tabs();
		let clientsBefore = clientsOf('remote', S_PROJ_SUB);
		let mark = (await captured()).length;
		must('G4', `a) the remote row of ${S_PROJ_SUB} is pressed again`, await pressRow(X.alias, S_PROJ_SUB));
		judge('G4', 'a) the Dashboard closes', (await waitFor(dashboardOpen, (v) => !v, 15_000)).ok);
		const front = await waitFor(tabs, (list) => frontTab(list)?.id === tabId, 10_000);
		judge('G4', 'a) the tmux tab made by G3 is in front', front.ok, { front: frontTab(front.value), tmux_tab: tabId });
		await pause(2_500); // anything late (a second tab, a second attach) would show by now
		let after = await tabs();
		judge('G4', 'a) no tab is made (the same tabs as before the press)', after.length === before.length && before.every((b) => after.some((a) => a.id === b.id)) && titled(after, tmuxTabTitle(S_PROJ_SUB)).length === 1, { before, after });
		let ipc = await ipcAfter(mark);
		judge('G4', 'a) no set_root and no tmux_open', !ipc.some((c) => c.cmd === 'set_root' || c.cmd === 'tmux_open'), { ipc: brief(ipc) });
		let clientsAfter = clientsOf('remote', S_PROJ_SUB);
		judge('G4', 'a) no new client on the machine’s session', clientsAfter.length >= 1 && clientsAfter.length <= clientsBefore.length, { before: clientsBefore, after: clientsAfter });

		// b) the remote twin (This Mac has a session of the same name, not open anywhere yet)
		await showDashboard('G4', X.alias, S_TWIN);
		before = await tabs();
		mark = (await captured()).length;
		const localTwinBefore = clientsOf('local', S_TWIN);
		must('G4', `b) the remote row of ${S_TWIN} is pressed`, await pressRow(X.alias, S_TWIN));
		const twinTitle = tmuxTabTitle(S_TWIN);
		const tb = await waitFor(tabs, (list) => titled(list, twinTitle).length >= 1, 20_000);
		ipc = (await waitFor(() => ipcAfter(mark), (list) => list.some((c) => c.cmd === 'tmux_open' && c.body !== null), 30_000)).value;
		fact('G4', 'b) the IPC after the press (the root is proj98 already: no set_root is needed)', { ipc: brief(ipc) });
		const twinMade = titled(tb.value, twinTitle);
		remoteTwinTab = twinMade[0] ?? null;
		judge('G4', `b) exactly one tab titled “${twinTitle}”, made by the press`, twinMade.length === 1 && titled(before, twinTitle).length === 0, { before, after: tb.value });
		const opensB = ipc.filter((c) => c.cmd === 'tmux_open');
		judge('G4', `b) tmux_open asks for ${S_TWIN} on host ${X.alias}`, opensB.length >= 1 && opensB.every((c) => argOf(c, 'session') === S_TWIN && argOf(c, 'host') === X.alias) && opensB[0]!.ok, { tmux_open: brief(opensB) });
		const remoteTwin = await waitFor(async () => clientsOf('remote', S_TWIN), (c) => c.length >= 1, 30_000);
		judge('G4', `b) the machine’s server has a client on ${S_TWIN}; ${THIS_MAC}’s twin got none`, remoteTwin.ok && clientsOf('local', S_TWIN).length === localTwinBefore.length, {
			remote: remoteTwin.value,
			local: clientsOf('local', S_TWIN),
		});

		// c) This Mac's twin: must not be taken for the remote tab of the same name
		await showDashboard('G4', null, S_TWIN);
		const remoteTwinCount = clientsOf('remote', S_TWIN).length;
		mark = (await captured()).length;
		must('G4', `c) ${THIS_MAC}’s row of ${S_TWIN} is pressed`, await pressRow(null, S_TWIN));
		judge('G4', 'c) the Dashboard closes', (await waitFor(dashboardOpen, (v) => !v, 15_000)).ok);
		ipc = (await waitFor(() => ipcAfter(mark), (list) => list.some((c) => c.cmd === 'tmux_open' && c.body !== null), 30_000)).value;
		fact('G4', 'c) the IPC after the press', { ipc: brief(ipc) });
		const rootsC = ipc.filter((c) => c.cmd === 'set_root');
		judge('G4', `c) the root becomes ${THIS_MAC}’s folder of that session (set_root ${fileUri(X.twin_local)}, once) — the remote tab was not taken for it`, rootsC.length === 1 && argOf(rootsC[0]!, 'uri') === fileUri(X.twin_local) && rootsC[0]!.ok, {
			set_root: brief(rootsC),
		});
		const opensC = ipc.filter((c) => c.cmd === 'tmux_open');
		judge('G4', `c) tmux_open asks for ${S_TWIN} without a host (${THIS_MAC})`, opensC.length >= 1 && opensC.every((c) => argOf(c, 'session') === S_TWIN && (argOf(c, 'host') === undefined || argOf(c, 'host') === null)) && opensC[0]!.ok, {
			tmux_open: brief(opensC),
		});
		const localTwin = await waitFor(async () => clientsOf('local', S_TWIN), (c) => c.length >= 1, 30_000);
		judge('G4', `c) ${THIS_MAC}’s server has a client on ${S_TWIN}; the machine’s twin keeps its client count`, localTwin.ok && clientsOf('remote', S_TWIN).length === remoteTwinCount, {
			local: localTwin.value,
			remote: clientsOf('remote', S_TWIN),
			remoteBefore: remoteTwinCount,
		});
		const fc = await waitFor(tabs, (list) => frontTab(list)?.title === twinTitle, 10_000);
		judge('G4', `c) the tab in front is a “${twinTitle}” tab that is not the remote one`, fc.ok && !!remoteTwinTab && frontTab(fc.value)?.id !== remoteTwinTab.id, {
			front: frontTab(fc.value),
			remote_tab: remoteTwinTab,
			twin_tabs: titled(fc.value, twinTitle),
		});
		const localTwinTab = frontTab(fc.value);

		// d) the remote twin again: its tab (not This Mac's) comes to the front
		after = await tabs();
		if (!remoteTwinTab || !after.some((t) => t.id === remoteTwinTab!.id)) {
			fact('G4', 'd) not judged: the remote twin tab is not in this window after the root switch (要件92 carries the tabs over; recorded)', { tabs: after, remote_tab: remoteTwinTab });
			return;
		}
		await showDashboard('G4', X.alias, S_TWIN);
		before = await tabs();
		clientsBefore = clientsOf('remote', S_TWIN);
		mark = (await captured()).length;
		must('G4', `d) the remote row of ${S_TWIN} is pressed again`, await pressRow(X.alias, S_TWIN));
		judge('G4', 'd) the Dashboard closes', (await waitFor(dashboardOpen, (v) => !v, 15_000)).ok);
		const fd = await waitFor(tabs, (list) => frontTab(list)?.id === remoteTwinTab!.id, 10_000);
		judge('G4', `d) the remote twin tab comes to the front (not ${THIS_MAC}’s)`, fd.ok, { front: frontTab(fd.value), remote_tab: remoteTwinTab, local_tab: localTwinTab });
		await pause(2_500);
		after = await tabs();
		ipc = await ipcAfter(mark);
		judge('G4', 'd) no tab is made, no set_root and no tmux_open', after.length === before.length && !ipc.some((c) => c.cmd === 'set_root' || c.cmd === 'tmux_open'), { before, after, ipc: brief(ipc) });
		clientsAfter = clientsOf('remote', S_TWIN);
		judge('G4', 'd) no new client on the machine’s twin', clientsAfter.length >= 1 && clientsAfter.length <= clientsBefore.length, { before: clientsBefore, after: clientsAfter });
		await shot('req98s2-g4-twins').catch(() => undefined);
	});

	it('G5: the machine heading opens the machine’s home as the root (契約15)', async () => {
		if (!g2ok) throw new Error('G2 did not list the machine');
		await showDashboard('G5', X.alias, S_PROJ);
		const homeUri = sshUri(X.home);
		const v = await readTmux();
		const m = machineOf(v, X.alias);
		judge('G5', `the heading of ${X.alias} opens ${homeUri} (its title; the home the listing told)`, m?.title === homeUri, { title: m?.title, expected: homeUri });
		const before = await tabs();
		const mark = (await captured()).length;
		must('G5', `the heading of ${X.alias} is pressed`, await pressMachineHeading(X.alias));
		judge('G5', 'the Dashboard closes', (await waitFor(dashboardOpen, (x) => !x, 15_000)).ok);
		await waitFor(() => ipcAfter(mark), (list) => list.some((c) => c.cmd === 'set_root' && c.body !== null), 20_000);
		await pause(2_000);
		const ipc = await ipcAfter(mark);
		fact('G5', 'the IPC after the press', { ipc: brief(ipc) });
		const roots = ipc.filter((c) => c.cmd === 'set_root');
		judge('G5', `the window’s root becomes ${homeUri}: one set_root with that URI, answered`, roots.length === 1 && argOf(roots[0]!, 'uri') === homeUri && roots[0]!.ok, { set_root: brief(roots) });
		const after = await tabs();
		judge('G5', 'no tmux tab is made (no tmux_open; no new tmux tab)', !ipc.some((c) => c.cmd === 'tmux_open') && after.filter((t) => t.title.startsWith('tmux: ')).every((t) => before.some((b) => b.id === t.id)), {
			before,
			after,
		});
		const tree = await waitFor(() => explorerHasRow(sshUri(path.join(X.home, 'home98.md'))), (x) => x, 15_000);
		fact('G5', 'the Explorer lists home98.md of the machine’s home', { listed: tree.value });
		await shot('req98s2-g5-home').catch(() => undefined);
	});

	it('G6: File ▸ SSH Machines… and Add SSH Machine… open the same Machines sheet (契約11)', async () => {
		const settingsBefore = fs.readFileSync(X.settings, 'utf8');
		const mark = (await captured()).length;
		const pid = appPid();
		// The menu item, read by AX when it can be (a locked screen or no Accessibility permission: noted, not judged).
		const items = pid === null ? null : fileMenuItems(pid);
		if (items) {
			const titles = items.map((i) => i.title);
			const at = titles.indexOf(SSH_MACHINES_ITEM);
			judge('G6', `File has “${SSH_MACHINES_ITEM}” right after “${NEW_AGENT_SESSION_ITEM}” (which is right after “${NEW_TMUX_SESSION_ITEM}”), enabled, without a shortcut (AX)`, at > 1 && titles[at - 1] === NEW_AGENT_SESSION_ITEM && titles[at - 2] === NEW_TMUX_SESSION_ITEM && items[at]!.enabled && !items[at]!.cmd_char, {
				titles,
				item: items[at],
			});
		} else {
			fact('G6', 'the File menu could not be read by AX (no pid, a locked screen or no Accessibility permission): its place is judged by acceptance_req98b.rs only', { pid });
		}
		// Open it: the AX press when it can be, else the item's event (what the native item emits to the focused window).
		let how = 'event';
		if (pid !== null && items) {
			const r = pressFileMenuItem(pid, SSH_MACHINES_ITEM);
			fact('G6', `File ▸ ${SSH_MACHINES_ITEM} pressed by AX`, r);
			if (r.pressed && (await waitFor(readSheet, (s) => s.count > 0, 5_000)).ok) how = 'ax';
		}
		if (how === 'event') await emitMenu(MENU_SSH_MACHINES_EVENT);
		const s1 = await waitFor(readSheet, (s) => s.count > 0 && s.checks.length >= 2, 15_000);
		await shot('req98s2-g6-sheet-menu').catch(() => undefined);
		must('G6', `File ▸ ${SSH_MACHINES_ITEM} opens the Machines sheet (data-testid=machines-sheet), one of it`, s1.ok && s1.value.count === 1, { sheet: s1.value, how });
		const checked = (s: SheetView, host: string) => s.checks.find((c) => c.host === host)?.checked === true;
		judge('G6', `the sheet shows the shared list: ${X.alias} and ${X.dead_host} checked`, checked(s1.value, X.alias) && checked(s1.value, X.dead_host), { checks: s1.value.checks });
		must('G6', 'Done is pressed', await pressSheetDone());
		judge('G6', 'Done closes the sheet', (await waitFor(readSheet, (s) => s.count === 0, 10_000)).ok);

		await showDashboard('G6', X.alias, S_PROJ);
		must('G6', `${ADD_SSH_MACHINE} is pressed`, await pressAddSshMachine());
		const s2 = await waitFor(readSheet, (s) => s.count > 0 && s.checks.length >= 2, 15_000);
		await shot('req98s2-g6-sheet-dashboard').catch(() => undefined);
		must('G6', `${ADD_SSH_MACHINE} opens the Machines sheet, one of it`, s2.ok && s2.value.count === 1, { sheet: s2.value });
		judge('G6', `it is the same sheet as File ▸ ${SSH_MACHINES_ITEM}: the same frame, the same parts (data-testid) and the same checks`, s2.value.inFrame === s1.value.inFrame && JSON.stringify(s2.value.testids) === JSON.stringify(s1.value.testids) && JSON.stringify(s2.value.checks) === JSON.stringify(s1.value.checks), {
			menu: s1.value,
			dashboard: s2.value,
		});
		must('G6', 'Done is pressed again', await pressSheetDone());
		judge('G6', 'Done closes the sheet again', (await waitFor(readSheet, (s) => s.count === 0, 10_000)).ok);
		fact('G6', 'opening and closing the sheet without a change', {
			agents_set_remote_hosts: brief((await ipcAfter(mark)).filter((c) => c.cmd === 'agents_set_remote_hosts')),
			settings_unchanged: fs.readFileSync(X.settings, 'utf8') === settingsBefore,
			dashboard_still_open: await dashboardOpen(),
		});
	});

	it('G7: the unreachable machine says Can’t connect under its heading; vellis-e2e is not affected (契約13)', async () => {
		if (!(await dashboardOpen())) await showDashboard('G7', X.alias, S_PROJ);
		const r = await waitFor(readTmux, (v) => (machineOf(v, X.dead_host)?.note ?? '').startsWith(`(${CANT_CONNECT}`), 60_000, 500);
		const dead = machineOf(r.value, X.dead_host);
		await shot('req98s2-g7-cant-connect').catch(() => undefined);
		fact('G7', 'the unreachable machine as read', { machine: dead, waited_ok: r.ok });
		judge('G7', `the heading of ${X.dead_host} has the small “${SSH_BADGE}” and the note “(${CANT_CONNECT}…)”`, !!dead && dead.name === X.dead_host && dead.badge === SSH_BADGE && r.ok, { note: dead?.note });
		judge('G7', 'the reason line is under it', !!dead && !!dead.reason && dead.reason.length > 0, { reason: dead?.reason });
		judge('G7', 'no rows under it', !!dead && sessionsOf(dead).length === 0, { groups: dead?.groups });
		const m = machineOf(r.value, X.alias);
		judge('G7', `${X.alias} still lists its sessions with no note`, !!m && m.note === null && same(sessionsOf(m), X.remote_sessions), { machine: m && { ...m, groups: m.groups.map((g) => g.sessions) } });
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req98s2 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
