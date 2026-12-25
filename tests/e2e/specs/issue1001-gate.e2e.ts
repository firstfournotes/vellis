import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	clickExplorerRow,
	emitMenu,
	explorerNames,
	explorerRowUriByName,
	installGateRecorder,
	invokeFromPage,
	readCapturedIpc,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcCapture,
	setSidebarShown,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * Issue #1001 — 要件98 の試用での確認項目 6〜8 (docs/requirements/req-98.md), and what the trial of dev-issue-1001 #1 changed
 * (Issue #1025: no host in a remote tmux tab's name, the tooltip only; Issue #1026: the Escape that cancels the marked
 * text does not close the Machines sheet), checked by the machine on a real device, driven
 * against the live webview of a webdriver build (`scripts/gate-device/run-gate-spec.sh issue1001`). Prepared exactly as
 * req98s2 (tests/e2e/specs/req98-stage2-gate.e2e.ts): the disposable sshd on 127.0.0.1 (scripts/e2e-sshd.sh, alias
 * `vellis-e2e`) registered as the SSH machine, the app in that sshd's fake home, launched without an argument (the
 * Dashboard), two throwaway tmux servers (This Mac's and the machine's).
 *
 * 要件129(2026-12-22)で Dashboard の区画 TMUX(マシンの行・組の見出し・Add SSH Machine…)が無くなった。G1・G2 は File ▸ SSH Machines…
 * の入口だけにした。G3・G3b・G3c・G3d・G4 は入口を、残っている道に付け替えた(期待は変えていない。区分=仕様の変更に合わせる変更、
 * 根拠= req-129.md 契約3 の 1・2): 窓の root は Dashboard の Recent Folders の行(root だけを開く。区画の組の見出しと同じ道。
 * フィクスチャの history.json に `ssh://vellis-e2e<home>/w/proj98` と `file://<base>/r/loose` がある)で開き、tmux のセッションは
 * その窓の TMUX パネル(要件95・要件108。ssh の root の窓ではそのマシンの root の下のセッション、This Mac の root の窓では Show all で
 * This Mac の全部)の行で開く。マシンが戻ったかは、区画の見出しが出るのを待つ代わりに、ページから `list_dir`(読むだけ)が
 * そのマシンの root に届くのを待つ。改名の追従(G4)は、区画の 10 秒ごとの一覧が無くなったので、ssh の root の窓の TMUX パネルの
 * 読み(`list_ssh_root`)で見る(req-129.md 判断の記録「reviewer の申し送り」)。
 *
 * 要件111 ステージ1 で入口をもう一度付け替えた(2026-12-23・仕様の変更に合わせる変更。根拠= docs/requirements/req-111.md 契約1・6・7・11):
 * TMUX パネル(TmuxPanel.svelte)が Sessions のパネル(SessionsPanel.svelte)に、File ▸ New tmux Session が File ▸ New Session… に
 * 替わった。前= TMUX パネルの行と Show all・出すときは `menu_new_tmux_session`(名前の欄を閉じる)・タブの名前 `tmux: <名前>`・後=
 * Sessions のパネルの tmux のセッションの行と Show All・出すときは `menu_new_session`(種類のメニューを閉じる)・タブの名前は
 * セッションの名前だけ。ほかの期待は同じ。
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/issue1001-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact; `environment` lines are the environment, not the product):
 *  - G1 (項目 6, the frame) the Machines sheet draws ONE frame: of the sheet and its ancestors (in a document window up to
 *       the overlay's backdrop, in the Agents window up to the body), every element that draws a visible edge — a border
 *       (some side wider than 0, its style not none / hidden, its colour not transparent), a box-shadow, a visible
 *       outline, or a background that differs from the background behind it — has the same rectangle (±1 px). Elements
 *       the size of the whole window and elements without a box are left out. Judged for File ▸ SSH Machines… (its event
 *       `menu_ssh_machines`) and the Agents window's Machines… (要件129: the Dashboard's Add SSH Machine… is gone); every element's computed
 *       style and rectangle is kept as a fact, and a shot is taken
 *  - G2 (項目 6, the composing Escape) a synthetic keydown `Escape` with `isComposing: true` and `keyCode: 229` (what WebKit
 *       sends while the IME holds marked text; no real IME) sent to the focused element in the sheet: 500 ms later the
 *       sheet is still open (and, in the document window, the Dashboard too). Then (Issue #1026) a synthetic keydown
 *       `Escape` with `isComposing: false` and `keyCode: 229` (the Escape that cancelled the marked text: WebKit sends the
 *       compositionend first and then the key's keydown, no longer composing — the shape recorded on a real device in
 *       src/editor/gap-cursor.ts「字なしの compositionend の 6 ms 後の Escape」(keyCode 229) and, for the confirming Enter,
 *       in #824), and its keyup: 500 ms later the sheet is still open (and the Dashboard too). Then a plain Escape
 *       (`keyCode: 27`): the sheet closes and the Dashboard stays open (one Escape closes one thing). In the document
 *       window (over the Dashboard) and in the Agents window. G2's keydowns are synthetic: the real two Escapes of the
 *       trial (「テスト」→ Escape →「てすと」→ Escape) need a real IME, which this gate does not drive — they are
 *       reproduced with the real IME by tests/e2e/specs/issue1026-ime-gate.e2e.ts (scripts/gate-device/req74-gate.sh
 *       with VELLIS_GATE_REQ74_STAGE=ime-sheet). The unit test
 *       (src/components/agents/MachinesSheet.issue1026.wiring.test.ts) holds the same shape (isComposing false, keyCode
 *       229 — the only shape held)
 *  - G3 (項目 7, an ssh root) the window's root made ssh://vellis-e2e<home>/w/proj98 (the Dashboard's Recent Folders row)
 *       and the machine's session pressed in the Sessions panel (a remote tmux tab is attached; 要件129 で付け替え: before, one
 *       press on the Dashboard's remote row did both), another tab made, the remote tab in front; the sshd paused (the machine offline: `e2e-sshd.sh pause`),
 *       the page reloaded (`location.reload()` = what is restored when Vellis starts again with the tabs: req108s1 G6).
 *       Facts: the window's root and tab set before / after (sessionStorage `vellis.reload-state` / `vellis.workspace`).
 *       Judged: the remote tab is still there (the same id, not an empty tab = New Tab: the tab set survives a root
 *       that cannot be opened). When the window shows its tabs, the remote tab is in front and its terminal shows the one
 *       line of the failure; then the sshd resumed, another tab in front and the remote tab again. When the window fell
 *       back to the Dashboard (an argument-less window whose root cannot be opened offline; recorded as a fact), the sshd
 *       resumed and the former root opened again from the Dashboard's Recent Folders row (要件129 で付け替え: before, the
 *       Dashboard's group heading — the same way: the root only): the remote tab is there and in
 *       front. Either way, within 30 s the machine's tmux server has a client on that session (`list-clients -t`)
 *  - G4 (項目 8, Issue #1025) This Mac's and the machine's twin sessions (the same name) each open in a tab (要件129 で付け替え:
 *       the machine's from the Sessions panel of the window on ssh://vellis-e2e<home>/w/proj98, This Mac's from the Sessions
 *       panel's Show All of the window on file://<base>/r/loose — both roots opened by the Dashboard's Recent Folders rows; before,
 *       the Dashboard's rows): the remote
 *       one has NO `.tab-hint` (the host is not in the tab's name: 由谷 2026-12-13「タブ名にホスト名はいらないですね。マウスを
 *       当てたときのポップアップだけで良いです」— dev-issue-1001 #1 drew the host there) and a title attribute (the tooltip)
 *       naming the host; This Mac's has no `.tab-hint` and no title attribute; the two visible names are the same
 *       (`<name>`: 要件111 契約11 (j) で書き換え — a session's tab is titled with the name alone; it was `tmux: <name>`)
 *       and the two tabs are told apart by the tooltip. Then `tmux -S <machine socket> rename-session` (what prefix + $
 *       sends) renames the machine's twin; the window's root made the machine's folder again and its Sessions panel shown
 *       (要件129 で付け替え: before, the Dashboard shown — its machine's rows were read every 10 s): within 30 s the remote
 *       tab's `.tab-title` is `<new name>` (it was `tmux: <new name>`), the machine's row of the new name carries the opened
 *       mark (● here / ○ elsewhere) and the old name's row is gone, This Mac's twin tab keeps its title and This Mac's row
 *       keeps its name (read in the Sessions panel's Show All of the window on This Mac's folder, which is the window's
 *       root again after G4)
 *  - G3b (項目 7, a file:// root) the same as G3 in a window whose root is This Mac's folder (after G4) with the remote
 *       tab (the renamed twin) in it
 *  - G3c (項目 7, the failure comes while the tab is behind; req-98 の「直さないと決めた指摘」) the machine's sessions cut
 *       (`drop`) and the sshd frozen (`freeze`: SIGSTOP, so a connection hangs until the app's own timeout); the page
 *       reloaded with the remote tab in front (its attach starts and hangs), another tab put in front at once, the
 *       failure left to come while the remote tab is behind (its line in the terminal, or 25 s); the sshd thawed; the
 *       remote tab put in front again: within 30 s a client on that session
 *  - G3d (項目 7, a document tab in front; the 2nd /code-review's A and B) the window's root made the machine's folder
 *       again (the Dashboard's Recent Folders row; 要件129 で付け替え: before, its group heading), the machine's `notes.md` opened from the Explorer in an empty tab (a
 *       document tab in front, the tmux tabs behind). (B) The sshd paused, the page reloaded: the window falls back to
 *       the Dashboard with the tab set behind it (the document tab kept: the same id and title); the sshd resumed, the
 *       former root opened again from the Recent Folders row: the document tab is in front and within 20 s its panel shows
 *       the document (the fixture's marker), not the empty state. (A) The sshd paused again, the page reloaded twice:
 *       after the second reload (the machine still offline) the tab set is still there (the same ids and titles, no
 *       New Tab in their place); the sshd resumed and the app reaching the machine again (a `list_dir` of the root from
 *       the page answers; 要件129 で付け替え: before, the Dashboard listing the machine again), one more reload: the
 *       former root opens again without the Dashboard, the tab set is there and the document tab in front shows the
 *       document. (B) is judged before (A) so that either can fail without hiding the other
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Order: G1 → G2 (document window) → G3 → G4 → G3b → G3c → G3d → G1 / G2 in the Agents window (last: showing it takes the
 * focus from the document window). A gate whose earlier step fails stops (`must`) and the next one goes on; the sshd is
 * always resumed / thawed in a `finally`.
 *
 * The user's environment is not touched: every tmux command here runs with `-S <a socket under the base>` (refused
 * otherwise) and without TMUX / TMUX_PANE; the app's tmux uses TMUX_TMPDIR=<base>/ltmux and the shell over the sshd
 * TMUX_TMPDIR=<base>/rtmux (checked by the fixtures over ssh before any tmux ran there, and the sshd's config again here);
 * ssh only reaches 127.0.0.1's disposable sshd; `e2e-sshd.sh pause / resume / freeze / thaw` act on that sshd's state dir
 * (VELLIS_E2E_SSHD_DIR) only; nothing is pressed by real input, no AX, no IME, no other app is brought forward.
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate1001 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate1001"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"     # lib.sh finds the app's pid with it
 *   VELLIS_GATE_BIN="$out/vellis-gate1001" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out" \
 *     scripts/gate-device/run-gate-spec.sh issue1001
 *   rm -f ~/Library/Preferences/vellis-gate1001.plist   # the copy's AppKit defaults (lib.sh)
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const REPORT = 'issue1001-report.jsonl';
const base = process.env.VELLIS_GATE_ISSUE1001_BASE ?? '';
const sshdDir = process.env.VELLIS_E2E_SSHD_DIR ?? '';
const sshHome = process.env.VELLIS_E2E_SSH_HOME ?? '';
const appTmuxTmp = process.env.TMUX_TMPDIR ?? '';
const SSHD_TOOL = path.resolve('scripts/e2e-sshd.sh');

/** `<base>/expect.json` (req98s2-fixtures.sh). */
interface Expect {
	base: string;
	home: string;
	alias: string;
	dead_host: string;
	proj: string;
	/** This Mac's folder in history.json (`file://<base>/r/loose`): 要件129 の後の G4 が This Mac の root にする。 */
	loose_local_root: string;
	twin_local: string;
	ltmux: string;
	rtmux: string;
	lsock: string;
	rsock: string;
	tmux: string;
	ssh_log: string;
	settings: string;
	remote_sessions: string[];
	local_sessions: string[];
}
let X: Expect;

const S_PROJ = 'vellis-gate-98s2-proj';
const S_TWIN = 'vellis-gate-98s2-twin';
/** The machine's twin after G4's rename (what prefix + $ sends: rename-session). */
const S_TWIN_RENAMED = 'vellis-gate-1001-twin-renamed';

const DASH = '.root-picker.dashboard';
/** The Sessions panel (src/components/SessionsPanel.svelte; 要件111) — 要件129 の後の tmux のセッションの入口。 */
const PANEL = '[data-testid="panel-sessions"] .sessions-panel';
/** Its rows of tmux sessions (not the rows of agents outside tmux, `agents-row-…`). */
const TMUX_ROWS = '.sessions-list .session-row[data-testid^="tmux-row-"]';
/** Its “+” ▸ kind menu (Claude Code / Codex / Terminal). */
const LAUNCH_MENU = `${PANEL} .sessions-menu-launch[role="menu"]`;
/** $lib/layout/tab-menu MENU_NEW_SESSION_EVENT: reveals the Sessions panel (and opens its kind menu). */
const MENU_NEW_SESSION_EVENT = 'menu_new_session';
/** $lib/tmux-panel TMUX_PANEL_STORAGE_KEY: This Mac's windows' Show All (`{ showAll: boolean }`; put back after G4). */
const TMUX_PANEL_STORAGE_KEY = 'vellis.tmux-panel';
const SHEET = '[data-testid="machines-sheet"]';
const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';
const MENU_DASHBOARD_EVENT = 'menu_dashboard';
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
/**
 * $lib/layout/tab-content tmuxTabTitle / EMPTY_TAB_TITLE. 要件111 契約11 (j) で書き換え: a session's tab (kind tmux, This
 * Mac's or a machine's) is titled with the session's name alone (it was `tmux: <name>`); a machine's tab keeps its tooltip.
 */
const sessionTabTitle = (session: string) => session;
const EMPTY_TAB_TITLE = 'New Tab';
const AGENTS_LABEL = 'agents';
const CAPTURE = ['set_root', 'tmux_reveal', 'tmux_open'];
/** Within this long after the machine is back and the tab is in front again, a client is on the session. */
const REATTACH_WITHIN_MS = 30_000;
/** Within this long after the Dashboard is shown, the rename is on the tab and the row. */
const RENAME_WITHIN_MS = 30_000;
/** G3d: the machine's document under the root (req98s2-fixtures.sh: `<proj>/notes.md`) and the text it shows. */
const DOC_NAME = 'notes.md';
const DOC_MARKER = 'GATE98S2-PROJ';
/** G3d: within this long after the root is open again, the document tab in front shows its document. */
const DOC_SHOWN_WITHIN_MS = 20_000;

const sshUri = (abs: string) => `ssh://${X.alias}${abs}`;
/** This Mac's root of G4 (history.json's second row). */
const localRoot = () => `file://${X.loose_local_root}`;
const pause = (ms: number) => browser.pause(ms);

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

// --- the disposable sshd and the two throwaway tmux servers ------------------------------------------

/** `scripts/e2e-sshd.sh <sub> <the gate's sshd dir>` (pause / resume / freeze / thaw / drop). */
function sshd(sub: 'pause' | 'resume' | 'freeze' | 'thaw' | 'drop'): { ok: boolean; out: string } {
	if (!sshdDir || !fs.existsSync(path.join(sshdDir, '.vellis-e2e-sshd'))) throw new Error(`refusing: ${sshdDir} is not the gate's sshd dir`);
	try {
		const out = execFileSync(SSHD_TOOL, [sub, sshdDir], { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
		return { ok: true, out: out.trim() };
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		return { ok: false, out: err.stderr?.trim() || err.message || String(e) };
	}
}
function sshdPort(): number {
	const env = fs.readFileSync(path.join(sshdDir, 'state.env'), 'utf8');
	return Number(/^PORT=(\d+)/m.exec(env)?.[1] ?? 0);
}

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
function sessionNames(side: Side): string[] {
	try {
		return tmux(side, ['list-sessions', '-F', '#{session_name}']).split('\n').filter(Boolean);
	} catch {
		return [];
	}
}
function sshLog(): string[] {
	try {
		return fs.readFileSync(X.ssh_log, 'utf8').split('\n').filter(Boolean);
	} catch {
		return [];
	}
}

// --- the page ------------------------------------------------------------------------------------

async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, step = 250): Promise<{ value: T; ok: boolean; ms: number }> {
	const start = Date.now();
	const deadline = start + timeout;
	let value = await read();
	while (!ok(value) && Date.now() < deadline) {
		await pause(step);
		value = await read();
	}
	return { value, ok: ok(value), ms: Date.now() - start };
}

async function exists(selector: string): Promise<boolean> {
	return browser.execute((s) => document.querySelector(s) !== null, selector);
}
const dashboardOpen = () => exists(DASH);

interface TabInfo {
	id: string;
	title: string;
	/** `.tab-hint` (null when the tab has none). */
	hint: string | null;
	/** The tab's title attribute (its tooltip; null when none). */
	tooltip: string | null;
	selected: boolean;
	group: string;
	focused: boolean;
}
async function tabs(): Promise<TabInfo[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.group[data-group-id] .tab-strip .tab[data-tab-id]')).map((el) => {
			const g = el.closest<HTMLElement>('.group[data-group-id]');
			const hint = el.querySelector('.tab-hint');
			return {
				id: el.dataset.tabId ?? '',
				title: (el.querySelector('.tab-title')?.textContent ?? '').trim(),
				hint: hint ? (hint.textContent ?? '').trim() : null,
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
const byId = (list: TabInfo[], id: string) => list.find((t) => t.id === id) ?? null;
/** The tabs titled `title` now that were not titled so before (a new tab, or the empty tab in front replaced in place). */
const newlyTitled = (list: TabInfo[], before: TabInfo[], title: string) => titled(list, title).filter((t) => !titled(before, title).some((b) => b.id === t.id));
/** The visible name of a tab: its title, then its hint when it has one (TabStrip draws both). */
const visibleLabel = (t: TabInfo) => (t.hint === null ? t.title : `${t.title} ${t.hint}`);

/** Activate the tab `id` (a click in the page on its tab). */
async function clickTab(id: string): Promise<boolean> {
	return browser.execute((tid) => {
		const el = document.querySelector<HTMLElement>(`.group[data-group-id] .tab-strip .tab[data-tab-id="${tid}"]`);
		if (!el) return false;
		el.click();
		return true;
	}, id);
}

/** The text rows of the terminal in the tab `id` (xterm.js's DOM renderer); null when there are no DOM rows. */
async function terminalRows(id: string): Promise<string[] | null> {
	return browser.execute((tid) => {
		const el = document.querySelector(`.tab-panel[data-tab-id="${tid}"] .xterm-rows`);
		if (!el) return null;
		return Array.from(el.children).map((r) => (r.textContent ?? '').replace(/ /g, ' ').replace(/\s+$/, ''));
	}, id);
}
const nonEmpty = (rows: string[] | null) => (rows ?? []).filter((r) => r.trim().length > 0);

interface PanelFacts {
	there: boolean;
	hidden: boolean;
	/** The panel draws the empty state (no document in the tab's view). */
	empty: boolean;
	/** The panel's text (whitespace collapsed, the first 400 characters). */
	text: string;
}
/** What the panel of the tab `id` draws (a document tab: the document's text, or the empty state). */
async function panelFacts(id: string): Promise<PanelFacts> {
	return browser.execute((tid) => {
		const panel = document.querySelector<HTMLElement>(`.tab-panel[data-tab-id="${tid}"]`);
		if (!panel) return { there: false, hidden: false, empty: false, text: '' };
		return {
			there: true,
			hidden: panel.hidden,
			empty: panel.querySelector('.empty-state') !== null,
			text: (panel.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
		};
	}, id);
}
/** The ids and titles of the tabs, sorted by id (to compare two tab sets). */
const idTitles = (list: TabInfo[]) => list.map((t) => ({ id: t.id, title: t.title })).sort((a, b) => a.id.localeCompare(b.id));
const sameTabSet = (a: TabInfo[], b: TabInfo[]) => JSON.stringify(idTitles(a)) === JSON.stringify(idTitles(b));

/**
 * When the tab's terminal draws with WebGL (no DOM rows to read), make its WebGL context lost (`WEBGL_lose_context`):
 * the terminal's `onContextLoss` disposes the WebGL addon and xterm.js draws the same buffer with its DOM renderer
 * (TerminalView 契約8), whose rows can be read. Only the gate's own build is touched. Returns what was done.
 */
async function forceDomRows(id: string): Promise<{ canvases: number; lost: number }> {
	return browser.execute((tid) => {
		const panel = document.querySelector(`.tab-panel[data-tab-id="${tid}"]`);
		const canvases = Array.from(panel?.querySelectorAll('canvas') ?? []);
		let lost = 0;
		for (const c of canvases) {
			const gl = (c.getContext('webgl2') ?? c.getContext('webgl')) as WebGLRenderingContext | null;
			const ext = gl?.getExtension('WEBGL_lose_context');
			if (ext) {
				ext.loseContext();
				lost++;
			}
		}
		return { canvases: canvases.length, lost };
	}, id);
}

/** The non-empty lines of the tab's terminal, waiting up to `timeout` (WebGL: forced to the DOM renderer once). */
async function terminalLines(gate: string, id: string, ok: (lines: string[]) => boolean, timeout: number): Promise<{ lines: string[]; ok: boolean; ms: number; forced: unknown }> {
	const start = Date.now();
	let forced: unknown = null;
	let rows = await terminalRows(id);
	while (Date.now() - start < timeout) {
		if (rows !== null && ok(nonEmpty(rows))) break;
		if (rows === null && forced === null) {
			forced = await forceDomRows(id);
			fact(gate, 'the terminal draws with WebGL (no DOM rows): its WebGL context is made lost so xterm.js draws with the DOM renderer', { tab: id, forced });
		}
		await pause(500);
		rows = await terminalRows(id);
	}
	const lines = nonEmpty(rows);
	return { lines, ok: rows !== null && ok(lines), ms: Date.now() - start, forced };
}

interface MachineRow {
	name: string;
	opened: string;
}
// --- 要件129・要件111 で付け替えた入口: the Sessions panel's rows and the Dashboard's Recent Folders rows ---------
// (before 要件129: the Dashboard's tmux section — its machine's rows, and its group headings that opened a root only;
// before 要件111: the TMUX panel, which the Sessions panel replaced)

/** The tmux rows of this window's Sessions panel (an ssh root's window: that machine's sessions under the root; This Mac's: its own). */
async function panelRows(): Promise<MachineRow[]> {
	return browser.execute(
		(sel, rowSel) =>
			Array.from(document.querySelectorAll<HTMLElement>(`${sel} ${rowSel}`)).map((r) => ({
				name: (r.querySelector('.tmux-row-name')?.textContent ?? '').trim(),
				opened: (r.querySelector('.tmux-row-opened')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
			})),
		PANEL,
		TMUX_ROWS,
	);
}
const rowNamed = (rows: MachineRow[], name: string) => rows.find((r) => r.name === name) ?? null;
const openedMark = (r: MachineRow | null) => !!r && /\b(here|elsewhere)\b/.test(r.opened);
const hasRow = (rows: MachineRow[], name: string) => rows.some((r) => r.name === name);
/**
 * The listing is the machine's (an ssh root's panel): it has S_PROJ, which only the machine's server holds. This Mac's
 * listing: it has no S_PROJ (This Mac's server holds the twin only). Used so that a listing left from the root before
 * is never taken for the new root's.
 */
const machineListing = (rows: MachineRow[]) => hasRow(rows, S_PROJ);
const thisMacListing = (rows: MachineRow[]) => !hasRow(rows, S_PROJ);

/** Press the Sessions panel's tmux row of `session` — a click in the page; no real input. */
async function pressPanelRow(session: string): Promise<boolean> {
	return browser.execute(
		(sel, rowSel, name) => {
			const row = Array.from(document.querySelectorAll<HTMLElement>(`${sel} ${rowSel}`)).find(
				(r) => (r.querySelector('.tmux-row-name')?.textContent ?? '').trim() === name,
			);
			if (!row) return false;
			row.click();
			return true;
		},
		PANEL,
		TMUX_ROWS,
		session,
	);
}
/** Close the panel's kind menu (an Escape keydown to the window) when File ▸ New Session…'s event opened it; nothing is made. */
async function closeLaunchMenu(): Promise<void> {
	if (!(await exists(LAUNCH_MENU))) return;
	await browser.execute(() => {
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
	});
}
/**
 * Show this window's Sessions panel (File ▸ New Session…'s event, only when it is not shown: the event also opens the
 * kind menu, once the panel has read its lists; it is closed again) and wait until its rows satisfy `ok` (60 s). The
 * Dashboard must be closed.
 */
async function showPanel(gate: string, what: string, ok: (rows: MachineRow[]) => boolean): Promise<MachineRow[]> {
	const revealed = !(await exists(PANEL));
	if (revealed) {
		await emitMenu(MENU_NEW_SESSION_EVENT);
		must(gate, 'File ▸ New Session…’s event (menu_new_session) shows the Sessions panel in this window', (await waitFor(() => exists(PANEL), (v) => v, 15_000)).ok);
	}
	const listed = await waitFor(panelRows, ok, 60_000, 500);
	if (revealed) await pause(500);
	await closeLaunchMenu();
	must(gate, `the Sessions panel lists ${what}`, listed.ok, { rows: listed.value });
	return listed.value;
}

async function readPanelStore(): Promise<string | null> {
	return browser.execute((key) => localStorage.getItem(key), TMUX_PANEL_STORAGE_KEY);
}
/** The store as it was before G4 turned Show All on (null inside: there was none); null: nothing to put back. */
let panelStoreBefore: { raw: string | null } | null = null;
async function putPanelStoreBack(): Promise<void> {
	if (!panelStoreBefore) return;
	const raw = panelStoreBefore.raw;
	await browser.execute(
		(key, value) => {
			if (value === null) localStorage.removeItem(key);
			else localStorage.setItem(key, value);
		},
		TMUX_PANEL_STORAGE_KEY,
		raw,
	);
	panelStoreBefore = null;
}
/** Turn the Sessions panel's Show All on (This Mac's root's window; a click on the checkbox in the page). */
async function showAllOn(gate: string): Promise<void> {
	const read = () =>
		browser.execute((sel) => {
			const c = document.querySelector(sel)?.querySelector<HTMLInputElement>('[data-testid="tmux-show-all"]');
			return c ? { checked: c.checked, disabled: c.disabled } : null;
		}, PANEL);
	const box = await read();
	if (!box) environment(gate, 'the Sessions panel of This Mac’s root has no Show All checkbox');
	if (panelStoreBefore === null) panelStoreBefore = { raw: await readPanelStore() };
	if (!box!.checked) {
		await browser.execute((sel) => document.querySelector(sel)?.querySelector<HTMLInputElement>('[data-testid="tmux-show-all"]')?.click(), PANEL);
	}
	const on = await waitFor(read, (v) => v?.checked === true, 10_000);
	if (!on.ok) environment(gate, 'Show All did not turn on', { box: on.value });
}

/** The Dashboard's Recent Folders rows (their URIs = the rows' titles). */
async function recentRows(): Promise<string[]> {
	return browser.execute(
		(dash) => Array.from(document.querySelectorAll<HTMLElement>(`${dash} button.recent-folder`)).map((b) => b.getAttribute('title') ?? ''),
		DASH,
	);
}
async function pressRecentRow(uri: string): Promise<boolean> {
	return browser.execute(
		(dash, u) => {
			const b = Array.from(document.querySelectorAll<HTMLElement>(`${dash} button.recent-folder`)).find((x) => x.getAttribute('title') === u);
			if (!b) return false;
			b.click();
			return true;
		},
		DASH,
		uri,
	);
}
async function dashboardNoteText(): Promise<string | null> {
	return browser.execute((dash) => (document.querySelector(`${dash} p.error`)?.textContent ?? '').trim() || null, DASH);
}
interface OpenedFromDashboard {
	shown: boolean;
	rowThere: boolean;
	closed: boolean;
	presses: number;
	notes: string[];
	root: string | null;
}
/**
 * The Dashboard closes within this long after the ONE press on the row that is judged (offlineReload's and G3d (B)'s
 * 「the Dashboard closes」: before 要件129, `waitFor(dashboardOpen, !v, 20_000)` right after the one press on the group
 * heading — the same strength is kept: no press again, the same 20 s).
 */
const DASHBOARD_CLOSES_WITHIN_MS = 20_000;
/**
 * How the row is pressed. `'once'`: ONE press, then the Dashboard is waited for `DASHBOARD_CLOSES_WITHIN_MS` (the
 * judged presses). `{ retryFor }`: while the Dashboard stays (its note: the machine does not answer yet) the row is
 * pressed again every 2 s until `retryFor` ms — only for the preparation of G3・G4・G3d (opening a root before anything
 * is judged; it stands for the 90 s / 60 s wait for the machine's rows before 要件129).
 */
type RecentPress = 'once' | { retryFor: number };
/**
 * Open `uri` as this window's root from the Dashboard's Recent Folders row (the root only, no tmux — the way the tmux
 * section's group heading opened a root before 要件129). The Dashboard is shown first (Go ▸ Dashboard's event) when it is
 * not. The caller judges `closed` (a row whose root is the window's root already just closes the Dashboard).
 */
async function openRootFromDashboard(gate: string, uri: string, press: RecentPress): Promise<OpenedFromDashboard> {
	if (!(await dashboardOpen())) await emitMenu(MENU_DASHBOARD_EVENT);
	const shown = (await waitFor(dashboardOpen, (v) => v, 10_000)).ok;
	const there = await waitFor(recentRows, (rows) => rows.includes(uri), 10_000);
	const out: OpenedFromDashboard = { shown, rowThere: there.ok, closed: false, presses: 0, notes: [], root: null };
	if (!shown || !there.ok) {
		fact(gate, `the Dashboard’s Recent Folders row ${uri} is not there to press`, { ...out, rows: there.value });
		return out;
	}
	if (press === 'once') {
		if (await pressRecentRow(uri)) {
			out.presses = 1;
			out.closed = (await waitFor(dashboardOpen, (v) => !v, DASHBOARD_CLOSES_WITHIN_MS)).ok;
			if (!out.closed) {
				const note = await dashboardNoteText();
				if (note) out.notes.push(note);
			}
		}
		// Read once (no wait: nothing judged after this is given more time than before 要件129).
		out.root = rootOf(await storedState());
		fact(gate, `the Dashboard’s Recent Folders row ${uri} pressed once`, { ...out });
		return out;
	}
	const deadline = Date.now() + press.retryFor;
	for (;;) {
		if (!(await pressRecentRow(uri))) break;
		out.presses++;
		if ((await waitFor(dashboardOpen, (v) => !v, 15_000)).ok) break;
		const note = await dashboardNoteText();
		if (note) out.notes.push(note);
		if (Date.now() > deadline) break;
		await pause(2_000);
	}
	out.closed = !(await dashboardOpen());
	out.root = rootOf((await waitFor(storedState, (s) => rootOf(s) === uri, 15_000)).value);
	fact(gate, `the Dashboard’s Recent Folders row ${uri} pressed`, { ...out });
	return out;
}

/**
 * Whether the app reaches the machine now: a `list_dir` of `uri` from the page answers (read only — no root, no tab is
 * changed; what the Dashboard's tmux section showing the machine again told before 要件129). The answer is returned as
 * { ok, message } (no `error` key: tauri-plugin-webdriver takes it as the script's failure).
 */
async function listDirAnswers(uri: string): Promise<{ ok: boolean; message: string | null }> {
	try {
		return await browser.executeAsync<{ ok: boolean; message: string | null }, [string]>((u, done) => {
			const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
			internals.invoke('list_dir', { uri: u }).then(
				() => done({ ok: true, message: null }),
				(e) => done({ ok: false, message: String(e) }),
			);
		}, uri);
	} catch (e) {
		return { ok: false, message: String(e) };
	}
}

async function sheetCount(): Promise<number> {
	return browser.execute((s) => document.querySelectorAll(s).length, SHEET);
}
async function pressSheetDone(): Promise<boolean> {
	return browser.execute((s) => {
		const done = document.querySelector<HTMLElement>(`${s} [data-testid="machines-done"]`);
		if (!done) return false;
		done.click();
		return true;
	}, SHEET);
}
async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
const argOf = (c: CapturedIpc, key: string): unknown => (c.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const brief = (list: CapturedIpc[]) =>
	list.map((c) => ({ seq: c.seq, cmd: c.cmd, uri: argOf(c, 'uri'), session: argOf(c, 'session'), host: argOf(c, 'host'), ok: c.ok, done: c.done, body: c.cmd === 'tmux_open' && c.ok ? undefined : c.body }));
async function ipcAfter(mark: number): Promise<CapturedIpc[]> {
	return (await captured()).slice(mark);
}

/** Close the Dashboard with a plain Escape (its onClose: back to the window's tabs). */
async function closeDashboard(gate: string): Promise<void> {
	if (!(await dashboardOpen())) return;
	await browser.execute(() => {
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
	});
	const closed = await waitFor(dashboardOpen, (v) => !v, 10_000);
	if (!closed.ok) environment(gate, 'the Dashboard did not close on Escape');
}

/** Put another tab in front (File ▸ New Tab's event): returns its id. */
async function anotherTabInFront(gate: string, notId: string): Promise<string> {
	await emitMenu(MENU_NEW_TAB_EVENT);
	const other = await waitFor(
		tabs,
		(list) => {
			const f = frontTab(list);
			return !!f && f.id !== notId;
		},
		10_000,
	);
	if (!other.ok) environment(gate, 'File ▸ New Tab’s event did not put another tab in front', { tabs: other.value });
	return frontTab(other.value)!.id;
}

/** Bring the tab `id` to the front by a click on it. */
async function toFront(gate: string, id: string): Promise<boolean> {
	if (!(await clickTab(id))) return false;
	const f = await waitFor(tabs, (list) => frontTab(list)?.id === id, 10_000);
	if (!f.ok) fact(gate, `the tab ${id} did not come to the front on a click`, { tabs: f.value });
	return f.ok;
}

/** The recorder and the capture (again after a reload: the page's stubs go with it). */
async function prepareThePage(): Promise<void> {
	await waitForAppMounted();
	await installGateRecorder();
	await assertIpcInterceptionWorks();
	await setIpcCapture(CAPTURE);
}

interface StoredState {
	reloadState: unknown;
	workspace: unknown;
	href: string;
	title: string;
}
async function storedState(): Promise<StoredState> {
	return browser.execute(() => {
		const read = (key: string) => {
			const raw = sessionStorage.getItem(key);
			if (raw === null) return null;
			try {
				return JSON.parse(raw) as unknown;
			} catch {
				return raw;
			}
		};
		return { reloadState: read('vellis.reload-state'), workspace: read('vellis.workspace'), href: location.href, title: document.title };
	});
}
const rootOf = (s: StoredState): string | null => {
	const r = s.reloadState as { rootUri?: unknown } | null;
	return r && typeof r.rootUri === 'string' ? r.rootUri : null;
};

/** `location.reload()` (a new page; Rust and sessionStorage stay), then the recorder again. */
async function reloadPage(gate: string): Promise<number> {
	const started = Date.now();
	await browser.execute(() => {
		(window as unknown as { __issue1001OldPage?: boolean }).__issue1001OldPage = true;
		setTimeout(() => location.reload(), 0);
	});
	const reloaded = await waitFor(
		() => browser.execute(() => (window as unknown as { __issue1001OldPage?: boolean }).__issue1001OldPage !== true).catch(() => false),
		(v) => v,
		30_000,
		250,
	);
	if (!reloaded.ok) environment(gate, 'the page did not reload (the old page’s mark is still there)');
	await prepareThePage();
	return started;
}

// --- G1: the frames ----------------------------------------------------------------------------------

interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}
interface EdgeFacts {
	el: string;
	rect: Box;
	edges: { border: boolean; shadow: boolean; outline: boolean; background: boolean };
	draws: boolean;
	skipped: string | null;
	style: Record<string, string>;
	behind: string | null;
}
/**
 * The sheet and its ancestors (up to and including `stopAt` when given, else up to but not including the body):
 * which of them draw a visible edge, with their computed styles and rectangles.
 */
async function edgeFacts(stopAt: string | null): Promise<EdgeFacts[] | null> {
	return browser.execute(
		(sheetSel, stop) => {
			const sheet = document.querySelector<HTMLElement>(sheetSel);
			if (!sheet) return null;
			const rgba = (c: string): number[] | null => {
				if (c === 'transparent') return [0, 0, 0, 0];
				const m = /rgba?\(([^)]*)\)/.exec(c);
				if (!m) return null;
				const p = m[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
				return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p.length > 3 ? p[3]! : 1];
			};
			const alpha = (c: string) => rgba(c)?.[3] ?? 1;
			const behindOf = (el: HTMLElement): string | null => {
				for (let a = el.parentElement; a; a = a.parentElement) {
					const c = getComputedStyle(a).backgroundColor;
					if (alpha(c) > 0) return c;
				}
				return null;
			};
			const chain: HTMLElement[] = [];
			for (let el: HTMLElement | null = sheet; el; el = el.parentElement) {
				if (stop === null && (el === document.body || el === document.documentElement)) break;
				chain.push(el);
				if (stop !== null && el.matches(stop)) break;
			}
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			return chain.map((el) => {
				const cs = getComputedStyle(el);
				const r = el.getBoundingClientRect();
				const sides = ['top', 'right', 'bottom', 'left'].map((s) => ({
					width: parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0,
					style: cs.getPropertyValue(`border-${s}-style`),
					color: cs.getPropertyValue(`border-${s}-color`),
				}));
				const border = sides.some((b) => b.width > 0 && b.style !== 'none' && b.style !== 'hidden' && alpha(b.color) > 0);
				const shadow = !!cs.boxShadow && cs.boxShadow !== 'none';
				const outline = (parseFloat(cs.outlineWidth) || 0) > 0 && cs.outlineStyle !== 'none' && alpha(cs.outlineColor) > 0;
				const behind = behindOf(el);
				const background = alpha(cs.backgroundColor) > 0 && behind !== null && cs.backgroundColor !== behind;
				const fills = Math.abs(r.left) <= 1 && Math.abs(r.top) <= 1 && Math.abs(r.width - vw) <= 1 && Math.abs(r.height - vh) <= 1;
				const boxless = cs.display === 'contents' || r.width < 1 || r.height < 1;
				const skipped = boxless ? 'no box' : fills ? 'the whole window' : null;
				const name = `${el.tagName.toLowerCase()}${el.dataset.testid ? `[data-testid=${el.dataset.testid}]` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
				return {
					el: name,
					rect: { x: r.x, y: r.y, w: r.width, h: r.height },
					edges: { border, shadow, outline, background },
					draws: skipped === null && (border || shadow || outline || background),
					skipped,
					behind,
					style: {
						border: sides.map((b) => `${b.width}px ${b.style} ${b.color}`).join(' | '),
						boxShadow: cs.boxShadow,
						outline: `${cs.outlineWidth} ${cs.outlineStyle} ${cs.outlineColor}`,
						background: cs.backgroundColor,
						margin: cs.margin,
						padding: cs.padding,
						borderRadius: cs.borderRadius,
						display: cs.display,
					},
				};
			});
		},
		SHEET,
		stopAt,
	);
}
const sameBox = (a: Box, b: Box) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1;
function distinctBoxes(list: EdgeFacts[]): Box[] {
	const out: Box[] = [];
	for (const f of list.filter((x) => x.draws)) if (!out.some((b) => sameBox(b, f.rect))) out.push(f.rect);
	return out;
}

/** G1's judgement on the sheet open now (`where` names the way it was opened). */
async function judgeOneFrame(gate: string, where: string, stopAt: string | null, shotName: string): Promise<void> {
	const facts = await edgeFacts(stopAt);
	await shot(shotName).catch(() => undefined);
	if (!facts) {
		judge(gate, `${where}: the sheet is there to be measured`, false);
		return;
	}
	fact(gate, `${where}: the sheet and its ancestors (${stopAt ? `up to ${stopAt}` : 'up to the body'}), their computed styles and rectangles`, { chain: facts, shot: shotName });
	const boxes = distinctBoxes(facts);
	judge(gate, `${where}: one frame — every element that draws a visible edge (border, box-shadow, outline, a background unlike the one behind it) has the same rectangle (±1 px)`, boxes.length === 1, {
		frames: boxes.length,
		boxes,
		drawing: facts.filter((f) => f.draws).map((f) => ({ el: f.el, rect: f.rect, edges: f.edges })),
	});
}

// --- G2: the composing Escape ------------------------------------------------------------------------

interface EscapeSent {
	inside: boolean;
	target: string;
	isComposing: boolean;
	keyCode: number;
	defaultPrevented: boolean;
}
/**
 * The Escapes of G2: `composing` = while the IME holds marked text (isComposing true, keyCode 229); `cancelling` = the
 * Escape that cancelled the marked text (Issue #1026: isComposing false, keyCode 229); `plain` = no marked text
 * (isComposing false, keyCode 27).
 */
type EscapeKind = 'composing' | 'cancelling' | 'plain';
const ESCAPE_SHAPE: Record<EscapeKind, { isComposing: boolean; keyCode: number }> = {
	composing: { isComposing: true, keyCode: 229 },
	cancelling: { isComposing: false, keyCode: 229 },
	plain: { isComposing: false, keyCode: 27 },
};
/** A synthetic Escape (`type`: keydown, or the key's keyup) of the shape `kind` on the focused element in the sheet. */
async function sendEscape(kind: EscapeKind, type: 'keydown' | 'keyup' = 'keydown'): Promise<EscapeSent> {
	const shape = ESCAPE_SHAPE[kind];
	return browser.execute(
		(sheetSel, evType, comp, code) => {
			const sheet = document.querySelector<HTMLElement>(sheetSel);
			let target = document.activeElement as HTMLElement | null;
			const inside = !!sheet && !!target && sheet.contains(target);
			if (!inside) {
				target = sheet?.querySelector<HTMLElement>('[data-testid="machines-filter"]') ?? sheet;
				target?.focus();
			}
			const ev = new KeyboardEvent(evType, { key: 'Escape', code: 'Escape', isComposing: comp, bubbles: true, cancelable: true });
			if (ev.keyCode !== code) Object.defineProperty(ev, 'keyCode', { get: () => code });
			(target ?? document.body).dispatchEvent(ev);
			const t = target;
			return {
				inside,
				target: t ? `${t.tagName.toLowerCase()}${t.dataset.testid ? `[data-testid=${t.dataset.testid}]` : ''}` : 'body',
				isComposing: ev.isComposing,
				keyCode: ev.keyCode,
				defaultPrevented: ev.defaultPrevented,
			};
		},
		SHEET,
		type,
		shape.isComposing,
		shape.keyCode,
	);
}

/**
 * G2 on the sheet open now; `withDashboard`: the document window's sheet over the Dashboard. The composing Escape, then
 * (Issue #1026) the Escape that cancelled the marked text and its keyup, then the plain Escape. Once an Escape has taken
 * the sheet away no further Escape is sent (it would go to what is behind the sheet), and the rest is not judged.
 */
async function judgeComposingEscape(gate: string, where: string, withDashboard: boolean): Promise<void> {
	const sent = await sendEscape('composing');
	fact(gate, `${where}: the composing Escape sent`, { sent });
	if (!sent.isComposing || sent.keyCode !== 229) environment(gate, 'the synthetic keydown does not carry isComposing / keyCode 229', { sent });
	await pause(500);
	const keptComposing = (await sheetCount()) === 1;
	judge(gate, `${where}: 500 ms after the composing Escape (isComposing, keyCode 229) the sheet is still open`, keptComposing, { focusWasInSheet: sent.inside });
	if (withDashboard) judge(gate, `${where}: the Dashboard is still open too`, await dashboardOpen());

	// Issue #1026: the Escape that cancelled the marked text (isComposing false, keyCode 229), then the key's keyup.
	// Sent only while the sheet is open (with no sheet the key would go to what is behind it).
	if (keptComposing) {
		const cancelling = await sendEscape('cancelling');
		fact(gate, `${where}: the Escape that cancels the marked text sent (isComposing false, keyCode 229)`, { sent: cancelling });
		if (cancelling.isComposing || cancelling.keyCode !== 229) environment(gate, 'the synthetic keydown does not carry isComposing false / keyCode 229', { sent: cancelling });
		const keyup = await sendEscape('plain', 'keyup');
		fact(gate, `${where}: that key’s keyup sent`, { sent: keyup });
		await pause(500);
		const keptCancelling = (await sheetCount()) === 1;
		judge(gate, `${where}: 500 ms after the Escape with isComposing false and keyCode 229 (it cancelled the marked text) the sheet is still open (#1026)`, keptCancelling, { focusWasInSheet: cancelling.inside });
		if (withDashboard) judge(gate, `${where}: the Dashboard is still open too after that Escape (#1026)`, await dashboardOpen());
		if (!keptCancelling) {
			// The plain Escape below would now close what is behind the sheet (the Dashboard), not the sheet: not sent.
			fact(gate, `${where}: the sheet is gone after the Escape with keyCode 229 — the plain Escape is not sent`);
			return;
		}
	} else {
		// As above: the plain Escape below would now close what is behind the sheet (the Dashboard), not the sheet: not sent.
		fact(gate, `${where}: the sheet is gone after the composing Escape — the Escape with isComposing false and keyCode 229 is not sent (#1026 not judged here), and the plain Escape is not sent`);
		return;
	}

	const plain = await sendEscape('plain');
	fact(gate, `${where}: the plain Escape sent`, { sent: plain });
	const closed = await waitFor(sheetCount, (n) => n === 0, 3_000, 100);
	judge(gate, `${where}: the plain Escape after it closes the sheet`, closed.ok, { ms: closed.ms });
	if (withDashboard) {
		await pause(500);
		judge(gate, `${where}: the same Escape does not close the Dashboard (one Escape closes one thing)`, await dashboardOpen());
	}
}

// --- G3: offline across a reload ---------------------------------------------------------------------

/**
 * The remote tab `tabId` (session `session`) in front, another tab made; the sshd paused, the page reloaded; judged as
 * the header says; the sshd resumed, another tab and back, a client within 30 s. `rootWanted`: the window's root.
 */
async function offlineReload(gate: string, tabId: string, session: string): Promise<void> {
	const title = sessionTabTitle(session);
	must(gate, `the remote tab “${title}” comes to the front`, await toFront(gate, tabId));
	const before = await tabs();
	const storedBefore = await storedState();
	fact(gate, 'before the machine goes offline: the window’s root, the tabs and the stored tab set', { root: rootOf(storedBefore), tabs: before, stored: storedBefore });
	const attached = await waitFor(async () => clientsOf('remote', session), (c) => c.length >= 1, 30_000);
	fact(gate, `the machine’s server has a client on ${session} before the pause`, { clients: attached.value });
	let paused = false;
	try {
		const p = sshd('pause');
		if (!p.ok) environment(gate, 'scripts/e2e-sshd.sh pause failed', { out: p.out });
		paused = true;
		fact(gate, 'the sshd is paused (the machine is offline)', { out: p.out, port: sshdPort() });
		const gone = await waitFor(async () => clientsOf('remote', session), (c) => c.length === 0, 10_000);
		if (!gone.ok) environment(gate, 'the machine’s server still has a client after the pause', { clients: gone.value });

		await reloadPage(gate);
		const after = await waitFor(tabs, (list) => list.length > 0, 20_000);
		await pause(2_000);
		const list = await tabs();
		const storedAfter = await storedState();
		fact(gate, 'after the reload with the machine offline: the window’s root, the tabs, the stored tab set, the Dashboard', {
			root: rootOf(storedAfter),
			rootBefore: rootOf(storedBefore),
			tabs: list,
			stored: storedAfter,
			dashboardOpen: await dashboardOpen(),
			waited_ok: after.ok,
		});
		await shot(`issue1001-${gate.toLowerCase()}-offline-reload`).catch(() => undefined);
		const kept = byId(list, tabId);
		must(gate, `the remote tab is still there after the reload (the same id ${tabId}, titled “${title}”)`, !!kept && kept.title === title, { tab: kept, tabs: list });
		judge(gate, 'it is not an empty tab (New Tab) and no tab became one', kept!.title !== EMPTY_TAB_TITLE && list.filter((t) => t.title === EMPTY_TAB_TITLE).length <= before.filter((t) => t.title === EMPTY_TAB_TITLE).length, {
			before,
			after: list,
		});
		// The window's root could not be opened (an ssh root while the machine is offline): the window may fall back to the
		// Dashboard (an argument-less window) with the tab set behind it. Then the tab is judged after the root is opened
		// again; otherwise it is in front now and shows the failure's one line.
		const dashboardShown = await dashboardOpen();
		if (dashboardShown) {
			fact(gate, 'the window’s root could not be opened offline: the Dashboard is shown, the tab set is behind it (the tab is judged after the root is opened again)', { root: rootOf(storedAfter) });
		} else {
			const front = await waitFor(tabs, (l) => frontTab(l)?.id === tabId, 10_000);
			judge(gate, 'it is in front (as it was before the reload)', front.ok, { front: frontTab(front.value) });
			const failureLine = (l: string[]) => l.length >= 1 && /connect|timed out|could not|can.t/i.test(l.join(' '));
			const read = await terminalLines(gate, tabId, failureLine, 45_000);
			judge(gate, 'its terminal shows the one line of the failure (it could not connect / timed out)', read.ok && read.lines.length <= 3, { lines: read.lines, ms: read.ms, forced: read.forced });
			const kept2 = byId(await tabs(), tabId);
			judge(gate, 'after the failure the tab is still the remote tmux tab (not emptied)', !!kept2 && kept2.title === title, { tab: kept2 });
		}

		const r = sshd('resume');
		if (!r.ok) environment(gate, 'scripts/e2e-sshd.sh resume failed', { out: r.out });
		paused = false;
		fact(gate, 'the sshd is back (resume)', { out: r.out });
		const mark = (await captured()).length;
		const logMark = sshLog().length;
		if (dashboardShown) {
			// Open the root again from the Dashboard, as the user would: its Recent Folders row (the root only, no tmux; 要件129 で
			// 付け替え — before, the tmux section's group heading, which the section showed once the machine answered again).
			const rootBefore = rootOf(storedBefore) ?? '';
			const reach = await waitFor(() => listDirAnswers(rootBefore), (v) => v.ok, 60_000, 1_000);
			must(gate, `the app reaches the machine again (a list_dir of ${rootBefore} from the page answers)`, reach.ok, { last: reach.value });
			// The judged press: ONE press, the Dashboard closes within 20 s of it (as before 要件129; no press again).
			const opened = await openRootFromDashboard(gate, rootBefore, 'once');
			must(gate, 'the Dashboard’s Recent Folders row of the window’s former root is there and pressed', opened.rowThere && opened.presses === 1, { ...opened });
			judge(gate, 'the Dashboard closes', opened.closed, { ...opened });
			const kept3 = byId(await tabs(), tabId);
			judge(gate, 'with the root open again the remote tab is still there, not emptied', !!kept3 && kept3.title === title, { tab: kept3, tabs: await tabs() });
			const front = await waitFor(tabs, (l) => frontTab(l)?.id === tabId, 10_000);
			judge(gate, 'it is in front (the tab in front before the reload)', front.ok, { front: frontTab(front.value) });
			if (!front.ok) await toFront(gate, tabId);
		} else {
			const other = await anotherTabInFront(gate, tabId);
			await pause(1_000);
			must(gate, 'the remote tab comes to the front again (after another tab)', await toFront(gate, tabId), { other });
		}
		const back = await waitFor(async () => clientsOf('remote', session), (c) => c.length >= 1, REATTACH_WITHIN_MS, 500);
		const ipc = await ipcAfter(mark);
		judge(gate, `within ${REATTACH_WITHIN_MS / 1000} s of coming to the front again, the machine’s server has a client on ${session} (the tab attached again)`, back.ok, {
			clients: back.value,
			ms: back.ms,
			tmux_open: brief(ipc.filter((c) => c.cmd === 'tmux_open')),
			ssh_log: sshLog().slice(logMark),
		});
		await shot(`issue1001-${gate.toLowerCase()}-reattached`).catch(() => undefined);
	} finally {
		if (paused) fact(gate, 'the sshd resumed in finally', sshd('resume'));
	}
}

// =======================================================================================
describe('Issue #1001 gate: the Machines sheet (one frame, the composing Escape), a remote tmux tab offline across a reload, a remote rename, twin tabs told apart (要件98 試用 6〜8)', function () {
	this.timeout(900_000);
	let docHandle = '';
	let projTab: string | null = null;
	let remoteTwinTab: string | null = null;
	let localTwinTab: string | null = null;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_ISSUE1001_BASE: base, VELLIS_E2E_SSHD_DIR: sshdDir, VELLIS_E2E_SSH_HOME: sshHome, TMUX_TMPDIR: appTmuxTmp })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh issue1001)`);
		}
		X = JSON.parse(fs.readFileSync(path.join(base, 'expect.json'), 'utf8')) as Expect;
		if (process.env.TMUX || process.env.TMUX_PANE) environment('setup', 'TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		if (appTmuxTmp !== X.ltmux) environment('setup', `the app's TMUX_TMPDIR (${appTmuxTmp}) is not the gate's This Mac folder ${X.ltmux}; refusing to touch tmux`);
		if (!X.rtmux.startsWith(`${base}/`) || !X.ltmux.startsWith(`${base}/`)) environment('setup', 'the tmux folders are not under the base; refusing');
		if (X.home !== fs.realpathSync(sshHome)) environment('setup', `the fixtures' home ${X.home} is not the sshd's fake home ${sshHome}`);
		const sshdConfig = fs.readFileSync(path.join(sshdDir, 'sshd', 'sshd_config'), 'utf8');
		const setEnv = sshdConfig.split('\n').find((l) => l.startsWith('SetEnv ')) ?? '';
		if (!setEnv.split(/\s+/).includes(`TMUX_TMPDIR=${X.rtmux}`)) environment('setup', 'the sshd does not set TMUX_TMPDIR to the gate’s machine folder; refusing', { setEnv });
		const remote = sessionNames('remote');
		const local = sessionNames('local');
		if (![S_PROJ, S_TWIN].every((s) => remote.includes(s))) environment('setup', 'the machine’s throwaway server does not hold the sessions', { remote });
		if (!local.includes(S_TWIN)) environment('setup', 'This Mac’s throwaway server does not hold the twin session', { local });
		await prepareThePage();
		docHandle = await browser.getWindowHandle();
		fact('setup', 'the app is up with the fixtures', { expect: X, setEnv, remote, local, docHandle, sshdPort: sshdPort() });
	});

	afterEach(async function () {
		if (!DEVICE) return;
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', variant: VARIANT, test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
			fails.push(`it failed: ${this.currentTest.title}`);
		}
		// Whatever happened, the machine is online and running for the next gate.
		try {
			sshd('thaw');
			const env = fs.readFileSync(path.join(sshdDir, 'state.env'), 'utf8');
			// A paused sshd has `SSHD_PID=` (empty) in state.env → 0 here. process.kill(0, 0) would probe this
			// process group and succeed, so only a real pid (> 0) is probed.
			const pid = Number(/^SSHD_PID=(\d+)/m.exec(env)?.[1] ?? 0);
			let alive = false;
			try {
				if (pid > 0) {
					process.kill(pid, 0);
					alive = true;
				}
			} catch {
				alive = false;
			}
			if (!alive) fact('teardown', 'the sshd was not running after the gate: resumed', sshd('resume'));
		} catch (e) {
			fact('teardown', 'could not check the sshd after the gate', { error: String(e) });
		}
		try {
			await browser.switchToWindow(docHandle);
		} catch {
			/* the document window is the session's first; nothing to do */
		}
	});

	after(async function () {
		if (!DEVICE) return;
		await putPanelStoreBack().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
		report(REPORT, { gate: 'teardown', variant: VARIANT, fails });
	});

	// 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・2): Dashboard の Add SSH Machine…
	// (と区画のマシンの行)が無いので、前= File ▸ SSH Machines… と Add SSH Machine… の 2 つの入口で 1 枚の枠を見る・後= File ▸
	// SSH Machines… の入口だけで見る(Agents の窓の Machines… は下の it が見る)。マシンの行が読めるのを待つ手順も外した。
	it('G1: the Machines sheet of the document window draws one frame (File ▸ SSH Machines…) (試用 6)', async () => {
		const open = await waitFor(dashboardOpen, (v) => v, 30_000);
		must('G1', 'the argument-less launch shows the Dashboard', open.ok);

		await emitMenu(MENU_SSH_MACHINES_EVENT);
		const s1 = await waitFor(sheetCount, (n) => n === 1, 15_000);
		must('G1', 'File ▸ SSH Machines…’s event (menu_ssh_machines) opens one Machines sheet', s1.ok, { count: s1.value });
		await waitFor(async () => exists(`${SHEET} [data-testid="machines-filter"]`), (v) => v, 15_000);
		await judgeOneFrame('G1', 'File ▸ SSH Machines… (the document window, over the Dashboard)', '.machines-sheet-backdrop', 'issue1001-g1-sheet-menu');
		must('G1', 'Done is pressed', await pressSheetDone());
		judge('G1', 'Done closes the sheet', (await waitFor(sheetCount, (n) => n === 0, 10_000)).ok);
	});

	// 要件129 で改めた(同上): 前= Add SSH Machine… と File ▸ SSH Machines… の 2 つの入口で同じ Escape を見る・後= File ▸ SSH Machines…
	// の入口だけ(期待=シートと Dashboard が残る・素の Escape でシートだけ閉じる、は同じ)。
	it('G2: in the document window a composing Escape and the Escape that cancels the marked text keep the sheet and the Dashboard; the next plain Escape closes the sheet only (試用 6・#1026)', async () => {
		must('G2', 'the Dashboard is shown', (await waitFor(dashboardOpen, (v) => v, 30_000)).ok);
		await emitMenu(MENU_SSH_MACHINES_EVENT);
		must('G2', 'File ▸ SSH Machines…’s event opens the sheet again', (await waitFor(sheetCount, (n) => n === 1, 15_000)).ok);
		await waitFor(async () => exists(`${SHEET} [data-testid="machines-filter"]`), (v) => v, 15_000);
		await judgeComposingEscape('G2', 'the document window (File ▸ SSH Machines… over the Dashboard)', true);
		await shot('issue1001-g2-after-escapes').catch(() => undefined);
	});

	// 要件129 で入口を付け替えた(2026-12-22・仕様の変更に合わせる変更。根拠= req-129.md 契約3 の 1・2): 前= Dashboard の区画の
	// リモートの行を 1 回押す(root を ssh://vellis-e2e<proj> にして、リモートの tmux のタブを開く)・後= Dashboard の Recent Folders の
	// 行で同じ root を開き、その窓の TMUX パネルのそのマシンの行を押す。期待(タブ・attach・オフラインの再読み込み)は同じ。
	it('G3: an ssh root’s window, the machine offline, a reload: the remote tab stays with one line and attaches again once the machine is back (試用 7)', async () => {
		const root = sshUri(X.proj);
		const mark0 = (await captured()).length;
		const opened = await openRootFromDashboard('G3', root, { retryFor: 90_000 });
		must('G3', `the Dashboard’s Recent Folders row ${root} opens the machine’s folder as the window’s root (the Dashboard closes)`, opened.closed, { ...opened });
		await showPanel('G3', `the machine’s ${S_PROJ} (the ssh root’s sessions)`, (rows) => machineListing(rows) && hasRow(rows, S_PROJ));
		const mark = (await captured()).length;
		must('G3', `the remote row of ${S_PROJ} is pressed (the Sessions panel of the ssh root’s window)`, await pressPanelRow(S_PROJ));
		const title = sessionTabTitle(S_PROJ);
		const made = await waitFor(tabs, (list) => titled(list, title).length === 1, 30_000);
		must('G3', `a tab “${title}” is made`, made.ok, { tabs: made.value });
		projTab = titled(made.value, title)[0]!.id;
		const attached = await waitFor(async () => clientsOf('remote', S_PROJ), (c) => c.length >= 1, 30_000);
		must('G3', `it is attached over ssh (a client on the machine’s ${S_PROJ})`, attached.ok, { clients: attached.value, ipc: brief(await ipcAfter(mark)) });
		const roots = (await ipcAfter(mark0)).filter((c) => c.cmd === 'set_root');
		fact('G3', 'the window’s root after the Recent Folders row and the press', { set_root: brief(roots), expected: sshUri(X.proj), stored: rootOf(await storedState()) });
		const other = await anotherTabInFront('G3', projTab);
		fact('G3', 'another tab is made (File ▸ New Tab)', { other });
		await offlineReload('G3', projTab, S_PROJ);
	});

	// 要件129 で入口を付け替えた(2026-12-22・仕様の変更に合わせる変更。根拠= req-129.md 契約3 の 1・2): 前= Dashboard の区画の
	// マシンの行と This Mac の行を押す・改名は Dashboard を出して区画の行を読む・後= マシンの双子は ssh の root の窓の TMUX パネル、
	// This Mac の双子は This Mac の root(history.json の file://<base>/r/loose)の窓の TMUX パネルの Show all から開き(root は
	// どちらも Dashboard の Recent Folders の行で開く)、改名はマシンの root の窓の TMUX パネルで読む(区画の 10 秒ごとの一覧が無く
	// なったので、リモートのタブの改名の追従は ssh の root の窓のパネルの読みが運ぶ= req-129.md 判断の記録「reviewer の申し送り」)。
	// This Mac の行の名前は This Mac の root の窓の Show all で読む。期待(ヒント・ツールチップ・30 秒以内の改名・開いた印)は同じ。
	// 最後は This Mac の root の窓(G3b の file:// の root)。Show all の保存は元に戻す。
	it('G4: a remote tab’s name carries no host, This Mac’s and the machine’s twins are told apart by the tooltip; a rename on the machine reaches the tab and the machine’s list (試用 8・#1025)', async () => {
		const remoteRoot = sshUri(X.proj);
		const openRoot = async (uri: string, what: string) => {
			const o = await openRootFromDashboard('G4', uri, { retryFor: 60_000 });
			must('G4', `the Dashboard’s Recent Folders row opens ${what} (${uri}) as the window’s root`, o.closed, { ...o });
		};
		// The machine's twin.
		await openRoot(remoteRoot, 'the machine’s folder');
		await showPanel('G4', `the machine’s ${S_TWIN} (the ssh root’s sessions)`, (rows) => machineListing(rows) && hasRow(rows, S_TWIN));
		const twinTitle = sessionTabTitle(S_TWIN);
		let before = await tabs();
		must('G4', `the remote row of ${S_TWIN} is pressed (the Sessions panel of the window on ${remoteRoot})`, await pressPanelRow(S_TWIN));
		const r1b = before;
		const r1 = await waitFor(tabs, (list) => newlyTitled(list, r1b, twinTitle).length === 1, 30_000);
		must('G4', `a tab “${twinTitle}” is made for the machine’s twin`, r1.ok, { before: r1b, tabs: r1.value });
		remoteTwinTab = newlyTitled(r1.value, r1b, twinTitle)[0]!.id;
		const rc = await waitFor(async () => clientsOf('remote', S_TWIN), (c) => c.length >= 1, 30_000);
		fact('G4', 'the machine’s twin is attached', { clients: rc.value });

		// This Mac's twin.
		await openRoot(localRoot(), 'This Mac’s folder');
		await showPanel('G4', 'This Mac’s listing (no session of the machine)', thisMacListing);
		await showAllOn('G4');
		await showPanel('G4', `This Mac’s ${S_TWIN} (Show All)`, (rows) => thisMacListing(rows) && hasRow(rows, S_TWIN));
		before = await tabs();
		must('G4', `This Mac’s row of ${S_TWIN} is pressed (the Sessions panel’s Show All of the window on ${localRoot()})`, await pressPanelRow(S_TWIN));
		const r2b = before;
		const r2 = await waitFor(tabs, (list) => newlyTitled(list, r2b, twinTitle).length === 1, 30_000);
		must('G4', `a tab “${twinTitle}” is made for This Mac’s twin`, r2.ok, { before: r2b, tabs: r2.value });
		localTwinTab = newlyTitled(r2.value, r2b, twinTitle)[0]!.id;
		const lc = await waitFor(async () => clientsOf('local', S_TWIN), (c) => c.length >= 1, 30_000);
		fact('G4', 'This Mac’s twin is attached', { clients: lc.value });

		let list = await tabs();
		const remote = byId(list, remoteTwinTab);
		const local = byId(list, localTwinTab);
		await shot('issue1001-g4-twins').catch(() => undefined);
		fact('G4', 'the tabs with both twins in the window', { tabs: list, remote, local });
		must('G4', 'both twin tabs are in this window', !!remote && !!local, { tabs: list });
		judge('G4', `the machine’s twin tab has no hint (no .tab-hint: the host ${X.alias} is not in the tab’s name; #1025)`, remote!.hint === null, { remote });
		judge('G4', `the machine’s twin tab’s visible name is “${twinTitle}” alone, without the host ${X.alias} (#1025)`, visibleLabel(remote!) === twinTitle && !visibleLabel(remote!).includes(X.alias), { remote: visibleLabel(remote!) });
		judge('G4', `the machine’s twin tab’s title attribute (tooltip) names the host ${X.alias}`, !!remote!.tooltip && remote!.tooltip.includes(X.alias), { tooltip: remote!.tooltip });
		judge('G4', 'This Mac’s twin tab has no hint and no title attribute', local!.hint === null && local!.tooltip === null, { local });
		judge(
			'G4',
			'the two tabs of the same name are told apart by the tooltip (the machine’s names the host, This Mac’s has none; #1025)',
			!!remote!.tooltip && remote!.tooltip.includes(X.alias) && local!.tooltip === null && remote!.tooltip !== local!.tooltip,
			{ remote: remote!.tooltip, local: local!.tooltip },
		);
		judge('G4', `both titles stay “${twinTitle}”`, remote!.title === twinTitle && local!.title === twinTitle, { remote: remote!.title, local: local!.title });
		const proj = projTab ? byId(list, projTab) : null;
		if (proj && proj.title === sessionTabTitle(S_PROJ)) {
			judge('G4', `another remote tab (${sessionTabTitle(S_PROJ)}) has no hint either (never, not only for a twin; #1025)`, proj.hint === null, { proj });
			judge('G4', `that remote tab’s title attribute (tooltip) names the host ${X.alias} too`, !!proj.tooltip && proj.tooltip.includes(X.alias), { tooltip: proj.tooltip });
		} else fact('G4', 'G3’s remote tab is not in this window (not judged here)', { projTab, now: proj });

		// The rename on the machine (what prefix + $ sends to tmux).
		tmux('remote', ['rename-session', '-t', S_TWIN, S_TWIN_RENAMED]);
		const names = sessionNames('remote');
		if (!names.includes(S_TWIN_RENAMED) || names.includes(S_TWIN)) environment('G4', 'the rename on the machine’s server did not take', { names });
		fact('G4', `the machine’s ${S_TWIN} renamed to ${S_TWIN_RENAMED} (tmux -S <machine socket> rename-session)`, { names });
		// The machine's list: the window on the machine's folder, its Sessions panel (要件129 の後、リモートのタブの改名の追従を運ぶ読み).
		await openRoot(remoteRoot, 'the machine’s folder (again)');
		const shownAt = Date.now();
		await showPanel('G4', 'the machine’s listing', machineListing);
		const renamedTitle = sessionTabTitle(S_TWIN_RENAMED);
		const seen = await waitFor(
			async () => ({ tabs: await tabs(), rows: await panelRows() }),
			(v) => byId(v.tabs, remoteTwinTab!)?.title === renamedTitle && machineListing(v.rows) && openedMark(rowNamed(v.rows, S_TWIN_RENAMED)) && rowNamed(v.rows, S_TWIN) === null,
			Math.max(0, RENAME_WITHIN_MS - (Date.now() - shownAt)),
			500,
		);
		await shot('issue1001-g4-renamed-panel').catch(() => undefined);
		fact('G4', 'after the rename: the tabs and the machine’s list (the Sessions panel of the window on the machine’s folder)', { ...seen.value, ms: Date.now() - shownAt });
		judge('G4', `within ${RENAME_WITHIN_MS / 1000} s the machine’s twin tab is titled “${renamedTitle}”`, byId(seen.value.tabs, remoteTwinTab)?.title === renamedTitle, { tab: byId(seen.value.tabs, remoteTwinTab) });
		judge('G4', `the machine’s row ${S_TWIN_RENAMED} (${X.alias}’s Sessions panel) carries the opened mark (here / elsewhere)`, openedMark(rowNamed(seen.value.rows, S_TWIN_RENAMED)), { row: rowNamed(seen.value.rows, S_TWIN_RENAMED) });
		judge('G4', `the old name ${S_TWIN} is no longer a row of ${X.alias}`, machineListing(seen.value.rows) && rowNamed(seen.value.rows, S_TWIN) === null, { rows: seen.value.rows });
		judge('G4', `This Mac’s twin tab keeps “${twinTitle}”`, byId(seen.value.tabs, localTwinTab)?.title === twinTitle, { tab: byId(seen.value.tabs, localTwinTab) });
		// This Mac's list: the window on This Mac's folder again, its Sessions panel's Show All (left on). The window ends there (G3b).
		await openRoot(localRoot(), 'This Mac’s folder (again)');
		const localNow = await showPanel('G4', 'This Mac’s listing (Show All, left on)', (rows) => thisMacListing(rows) && rows.length > 0);
		fact('G4', 'This Mac’s list after the rename (the Sessions panel’s Show All of the window on This Mac’s folder)', { rows: localNow });
		judge('G4', `This Mac’s row ${S_TWIN} keeps its name`, rowNamed(localNow, S_TWIN) !== null, { rows: localNow });
		await putPanelStoreBack().catch(() => undefined);
		list = await tabs();
		fact('G4', 'the tabs at the end of G4 (the window on This Mac’s folder)', { tabs: list, root: rootOf(await storedState()) });
	});

	it('G3b: a file:// root’s window with a remote tab, the machine offline, a reload: the same as G3 (試用 7)', async () => {
		if (!remoteTwinTab) throw new Error('G4 made no remote tab');
		await closeDashboard('G3b');
		const stored = await storedState();
		fact('G3b', 'the window’s root before (This Mac’s folder after G4’s press)', { root: rootOf(stored) });
		if (!(rootOf(stored) ?? '').startsWith('file://')) fact('G3b', 'the root is not a file:// root; recorded', { root: rootOf(stored) });
		const list = await tabs();
		const tab = byId(list, remoteTwinTab);
		must('G3b', 'the machine’s (renamed) twin tab is in this window', !!tab, { tabs: list });
		const session = tab!.title === sessionTabTitle(S_TWIN_RENAMED) ? S_TWIN_RENAMED : S_TWIN;
		fact('G3b', 'the remote tab used', { tab, session });
		await offlineReload('G3b', remoteTwinTab, session);
	});

	it('G3c: the attach fails while the remote tab is behind (the sshd frozen); once the machine is back the tab attaches when it comes to the front (試用 7・req-98 の注)', async () => {
		if (!remoteTwinTab) throw new Error('G4 made no remote tab');
		await closeDashboard('G3c');
		const list = await tabs();
		const tab = byId(list, remoteTwinTab);
		must('G3c', 'the remote tab is in this window', !!tab, { tabs: list });
		const session = tab!.title === sessionTabTitle(S_TWIN_RENAMED) ? S_TWIN_RENAMED : S_TWIN;
		must('G3c', 'the remote tab comes to the front', await toFront('G3c', remoteTwinTab));
		let frozen = false;
		try {
			const d = sshd('drop');
			fact('G3c', 'the machine’s sessions are cut (drop)', d);
			const gone = await waitFor(async () => clientsOf('remote', session), (c) => c.length === 0, 10_000);
			if (!gone.ok) environment('G3c', 'the machine’s server still has a client after drop', { clients: gone.value });
			const f = sshd('freeze');
			if (!f.ok) environment('G3c', 'scripts/e2e-sshd.sh freeze failed', { out: f.out });
			frozen = true;
			fact('G3c', 'the sshd is frozen (connections hang)', f);
			const started = await reloadPage('G3c');
			const back = await waitFor(tabs, (l) => frontTab(l)?.id === remoteTwinTab, 15_000);
			must('G3c', 'after the reload the remote tab is in front (its attach starts and hangs on the frozen sshd)', back.ok, { tabs: back.value });
			const other = await anotherTabInFront('G3c', remoteTwinTab);
			const behindAfterMs = Date.now() - started;
			fact('G3c', 'another tab is put in front while the attach is still waiting', { other, ms_after_reload: behindAfterMs });
			if (behindAfterMs > 12_000) fact('G3c', 'the switch came late (over 12 s after the reload): the failure may have come before it', { ms: behindAfterMs });
			const failed = await waitFor(() => terminalRows(remoteTwinTab!), (r) => nonEmpty(r).length >= 1, 25_000, 500);
			fact('G3c', 'the remote tab’s terminal while it is behind (the failure line, when it is drawn)', { lines: nonEmpty(failed.value), domRows: failed.value !== null, waited_ok: failed.ok, ms: failed.ms });
			if (!failed.ok) await pause(Math.max(0, 25_000 - failed.ms));
			const stillBehind = frontTab(await tabs())?.id !== remoteTwinTab;
			if (!stillBehind) environment('G3c', 'the remote tab came to the front before the failure', {});
			const t = sshd('thaw');
			frozen = false;
			fact('G3c', 'the sshd is thawed', t);
			const mark = (await captured()).length;
			const logMark = sshLog().length;
			await pause(1_000);
			must('G3c', 'the remote tab comes to the front again', await toFront('G3c', remoteTwinTab));
			const attached = await waitFor(async () => clientsOf('remote', session), (c) => c.length >= 1, REATTACH_WITHIN_MS, 500);
			const ipc = await ipcAfter(mark);
			judge('G3c', `within ${REATTACH_WITHIN_MS / 1000} s of coming to the front again, the machine’s server has a client on ${session} (the failure that came while the tab was behind does not stop the next attach)`, attached.ok, {
				clients: attached.value,
				ms: attached.ms,
				tmux_open: brief(ipc.filter((c) => c.cmd === 'tmux_open')),
				ssh_log: sshLog().slice(logMark),
			});
			judge('G3c', 'the tab asked for the session again (one tmux_open with the host after it came to the front)', ipc.filter((c) => c.cmd === 'tmux_open' && argOf(c, 'host') === X.alias).length >= 1, {
				tmux_open: brief(ipc.filter((c) => c.cmd === 'tmux_open')),
			});
			await shot('issue1001-g3c-after-front').catch(() => undefined);
		} finally {
			if (frozen) fact('G3c', 'the sshd thawed in finally', sshd('thaw'));
		}
	});

	it('G3d: an ssh root’s window with a document tab in front, the machine offline: the root opened again shows the document; two reloads keep the tab set (試用 7・2 回目の /code-review A・B)', async () => {
		const GATE = 'G3d';
		await closeDashboard(GATE);
		const root = sshUri(X.proj);

		// The window's root: the machine's folder again (the Recent Folders row opens the root only; 要件129 で付け替え — before,
		// the tmux section's group heading).
		const o0 = await openRootFromDashboard(GATE, root, { retryFor: 60_000 });
		if (!o0.rowThere) environment(GATE, 'the Dashboard has no Recent Folders row of the machine’s folder', { ...o0, wanted: root });
		if (!o0.closed) environment(GATE, 'the Dashboard did not close after the Recent Folders row was pressed', { ...o0, wanted: root });
		const rooted = await waitFor(storedState, (s) => rootOf(s) === root, 15_000);
		if (!rooted.ok) environment(GATE, 'the window’s root did not become the machine’s folder', { root: rootOf(rooted.value), wanted: root });

		// A document tab in front: an empty tab, then the machine's notes.md from the Explorer.
		const emptyTab = await anotherTabInFront(GATE, frontTab(await tabs())?.id ?? '');
		const sidebarChanged = await setSidebarShown('left', true);
		const row = await waitFor(() => explorerRowUriByName(DOC_NAME), (v) => v !== null, 30_000, 500);
		if (!row.ok) environment(GATE, `the Explorer does not list ${DOC_NAME} under the machine’s folder`, { rows: await explorerNames() });
		const docUri = row.value!;
		await clickExplorerRow(docUri);
		const opened = await waitFor(
			async () => {
				const list = await tabs();
				const front = frontTab(list);
				return { tabs: list, front, panel: front ? await panelFacts(front.id) : null };
			},
			(v) => !!v.panel && v.panel.text.includes(DOC_MARKER),
			30_000,
			500,
		);
		if (!opened.ok) environment(GATE, `the machine’s ${DOC_NAME} did not open in the tab in front`, { front: opened.value.front, panel: opened.value.panel });
		const docTab = opened.value.front!.id;
		const docTitle = opened.value.front!.title;
		fact(GATE, 'the window’s root is the machine’s folder and a document tab is in front', { root, docUri, docTab, docTitle, emptyTab, tabs: opened.value.tabs, panel: opened.value.panel });

		/** Pause the sshd, reload the page, wait for the tabs: the tabs, the Dashboard and the stored state after it. */
		const offlineReloadOnce = async (what: string) => {
			await reloadPage(GATE);
			const waited = await waitFor(tabs, (l) => l.length > 0, 20_000);
			await pause(2_000);
			const list = await tabs();
			const stored = await storedState();
			const dash = await dashboardOpen();
			fact(GATE, `${what}: the tabs, the Dashboard, the stored state`, { tabs: list, dashboardOpen: dash, root: rootOf(stored), stored, waited_ok: waited.ok });
			return { list, dash, stored };
		};
		/** The document tab in front showing the document, waited for up to `timeout`. */
		const documentShown = async (timeout: number) =>
			waitFor(
				async () => ({ tabs: await tabs(), panel: await panelFacts(docTab), dashboardOpen: await dashboardOpen() }),
				(v) => !v.dashboardOpen && frontTab(v.tabs)?.id === docTab && v.panel.text.includes(DOC_MARKER) && !v.panel.empty,
				timeout,
				500,
			);

		let paused = false;
		try {
			// --- (B) one reload offline, the machine back, the root opened again: the document tab in front shows its document.
			const beforeB = await tabs();
			fact(GATE, '(B) before the machine goes offline: the tabs and the stored state', { tabs: beforeB, stored: await storedState() });
			const p1 = sshd('pause');
			if (!p1.ok) environment(GATE, 'scripts/e2e-sshd.sh pause failed', { out: p1.out });
			paused = true;
			const b1 = await offlineReloadOnce('(B) after the reload with the machine offline');
			await shot('issue1001-g3d-offline-reload').catch(() => undefined);
			if (!b1.dash) environment(GATE, 'after the reload offline the window did not fall back to the Dashboard (this gate needs the tab set behind the Dashboard)', { tabs: b1.list });
			const keptB = byId(b1.list, docTab);
			must(GATE, `(B) after the reload offline the document tab is still there behind the Dashboard (the same id ${docTab}, titled “${docTitle}”)`, !!keptB && keptB.title === docTitle, { tab: keptB, tabs: b1.list });
			const r1 = sshd('resume');
			if (!r1.ok) environment(GATE, 'scripts/e2e-sshd.sh resume failed', { out: r1.out });
			paused = false;
			// 要件129 で付け替え: 前= the Dashboard lists the machine again with the group heading of the root, and it is pressed・
			// 後= the app reaches the machine again (list_dir), and the Recent Folders row of the root is pressed ONCE: the
			// Dashboard closes within 20 s of that one press (as before 要件129; no press again).
			const h1 = await waitFor(() => listDirAnswers(root), (v) => v.ok, 60_000, 1_000);
			must(GATE, `(B) the app reaches the machine again (a list_dir of ${root} from the page answers)`, h1.ok, { last: h1.value });
			const o1 = await openRootFromDashboard(GATE, root, 'once');
			must(GATE, '(B) the Recent Folders row (the window’s former root) is there and pressed', o1.rowThere && o1.presses === 1, { ...o1 });
			judge(GATE, '(B) the Dashboard closes', o1.closed, { ...o1 });
			const shownB = await documentShown(DOC_SHOWN_WITHIN_MS);
			const dialogsB = (await readGateRecord()).dialogs;
			await shot('issue1001-g3d-root-reopened').catch(() => undefined);
			judge(GATE, '(B) with the root open again the document tab is in front (the tab in front before the reload)', frontTab(shownB.value.tabs)?.id === docTab, { front: frontTab(shownB.value.tabs) });
			judge(GATE, `(B) within ${DOC_SHOWN_WITHIN_MS / 1000} s its panel shows the document (“${DOC_MARKER}”), not the empty state`, shownB.ok, {
				panel: shownB.value.panel,
				ms: shownB.ms,
				dialogs: dialogsB,
			});

			// --- (A) two reloads offline: the tab set is still there; the machine back: the next reload opens the former root.
			const beforeA = await tabs();
			fact(GATE, '(A) before the machine goes offline again: the tabs and the stored state', { tabs: beforeA, stored: await storedState() });
			const p2 = sshd('pause');
			if (!p2.ok) environment(GATE, 'scripts/e2e-sshd.sh pause failed (2nd)', { out: p2.out });
			paused = true;
			const a1 = await offlineReloadOnce('(A) after the first reload with the machine offline');
			if (!a1.dash) environment(GATE, 'after the reload offline the window did not fall back to the Dashboard (2nd)', { tabs: a1.list });
			must(GATE, '(A) after the first reload offline the tab set is there behind the Dashboard (the same ids and titles)', sameTabSet(a1.list, beforeA), { before: idTitles(beforeA), after: idTitles(a1.list) });
			const a2 = await offlineReloadOnce('(A) after the second reload with the machine still offline');
			await shot('issue1001-g3d-second-offline-reload').catch(() => undefined);
			must(GATE, '(A) after the second reload with the machine still offline the tab set is still there (the same ids and titles; no New Tab in their place)', sameTabSet(a2.list, beforeA), {
				before: idTitles(beforeA),
				after: idTitles(a2.list),
				dashboardOpen: a2.dash,
				reloadState: a2.stored.reloadState,
			});
			const r2 = sshd('resume');
			if (!r2.ok) environment(GATE, 'scripts/e2e-sshd.sh resume failed (2nd)', { out: r2.out });
			paused = false;
			// The app reaches the machine again before the next reload (要件129 で付け替え: 前= its section lists the group heading・
			// 後= a list_dir of the root from the page answers; read only, the window's root and tabs are not touched).
			const h2 = await waitFor(() => listDirAnswers(root), (v) => v.ok, 60_000, 1_000);
			if (!h2.ok) environment(GATE, 'the app does not reach the machine again after the resume (2nd; list_dir of the root)', { root, last: h2.value });
			await reloadPage(GATE);
			const shownA = await documentShown(30_000);
			const storedA = await storedState();
			await shot('issue1001-g3d-root-restored').catch(() => undefined);
			judge(GATE, '(A) with the machine back, the next reload opens the former root again (no Dashboard), the tab set is there and the document tab in front shows the document', shownA.ok && sameTabSet(shownA.value.tabs, beforeA) && rootOf(storedA) === root, {
				dashboardOpen: shownA.value.dashboardOpen,
				root: rootOf(storedA),
				wanted: root,
				tabs: idTitles(shownA.value.tabs),
				before: idTitles(beforeA),
				panel: shownA.value.panel,
				ms: shownA.ms,
			});
		} finally {
			if (paused) fact(GATE, 'the sshd resumed in finally', sshd('resume'));
			if (sidebarChanged) await setSidebarShown('left', false).catch(() => undefined);
		}
	});

	it('G1 / G2 in the Agents window: Machines… draws one frame; a composing Escape and the Escape that cancels the marked text keep it, a plain Escape closes it (試用 6・#1026)', async () => {
		const shown = await invokeFromPage<null>('agents_show_window');
		fact('G1', 'agents_show_window from the document window', { ok: shown.ok, error: shown.error });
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
		if (!found) environment('G1', 'the Agents window (label "agents") did not appear', { handles });
		await browser.switchToWindow(AGENTS_LABEL);
		const view = await waitFor(async () => exists('[data-testid="agents-window-view"]'), (v) => v, 20_000);
		if (!view.ok) environment('G1', 'the Agents window shows no view');
		const press = async () =>
			browser.execute(() => {
				const b = document.querySelector<HTMLElement>('[data-testid="agents-machines"]');
				if (!b) return false;
				b.click();
				return true;
			});
		must('G1', 'Machines… is pressed in the Agents window', await press());
		must('G1', 'the Agents window’s Machines… opens one sheet', (await waitFor(sheetCount, (n) => n === 1, 15_000)).ok);
		await waitFor(async () => exists(`${SHEET} [data-testid="machines-filter"]`), (v) => v, 15_000);
		await judgeOneFrame('G1', 'Machines… (the Agents window)', null, 'issue1001-g1-sheet-agents');
		await judgeComposingEscape('G2', 'the Agents window (Machines…)', false);
		await shot('issue1001-g2-agents-after-escapes').catch(() => undefined);
		await browser.switchToWindow(docHandle);
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`issue1001 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
