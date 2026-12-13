import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	emitMenu,
	explorerHasRow,
	installGateRecorder,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
	type CapturedIpc,
} from '../gate-helpers';

/**
 * 要件98 ステージ1 AC-98-6 (docs/requirements/req-98.md 契約1・3・7): the Dashboard's tmux section on a real device,
 * driven against the live webview of a webdriver build (`scripts/gate-device/run-gate-spec.sh req98`).
 *
 * What is judged (one JSON line per judgement in `$VELLIS_GATE_OUT/req98-report.jsonl`; `pass` true / false, a line
 * without `pass` is a fact):
 *  - G1 (契約1・3) the launch Dashboard (an argument-less launch) has `section.dashboard-tmux` after Recent Folders and
 *       before Recently Modified, headed `TMUX`; inside it `This Mac`, then the root groups: alpha (the sessions made in
 *       alpha AND in alpha/sub — the deepest known root that holds the working folder), beta, and the folder under no
 *       root as its own group (`work`); exactly these three groups, each session in exactly one of them. The rows may
 *       come with the first read or a later one (the 2-second refresh, 契約6)
 *  - G2 (契約7 の 2) a press on alpha/sub's row: the window's root becomes alpha (`set_root` with alpha's URI, once),
 *       the Dashboard closes, a tab `tmux: vellis-gate-98-alpha-sub` is made and is in front, `tmux_open` attaches that
 *       session after `set_root`, and the throwaway server has ≥ 1 client on that session (`tmux list-clients -t`).
 *       "Made" = exactly one tab with that title after the press and none before; its id may be old (2026-12-10: since
 *       要件95 an empty front tab is replaced by the tmux tab, which 契約7 の 2 reuses; `replacedEmptyTab` records which)
 *  - G3 (契約7 の 1, the same window) another tab in front (File ▸ New Tab's event), the Dashboard again (Go ▸
 *       Dashboard's event `menu_dashboard`), the same row pressed: no new tab, the Dashboard closes, the tmux tab is in
 *       front, no `set_root` / `tmux_open`, no new client on the session
 *  - G4 (契約7 の 3) the Dashboard again, beta's group heading pressed: `set_root` with beta's URI (once), the
 *       Dashboard closes, no `tmux_open` and the tmux tabs are the same ones as before
 *  - the last `it` fails when any judgement failed, so the wdio exit status is the verdict
 *
 * Throwaway things (scripts/gate-device/req98-fixtures.sh, made by run-gate-spec.sh req98):
 *  - the app's home (VELLIS_E2E_APP_HOME) with history.json = [alpha, beta] (most recent first) and no bookmarks
 *  - a short base /private/tmp/v98.XXXXXX (VELLIS_GATE_REQ98_BASE): the folders `req98/{cwd,alpha,alpha/sub,beta,
 *    loose/work}` and a tmux server whose socket is `<base>/tmux/tmux-<uid>/default`. The app reaches it through
 *    TMUX_TMPDIR (= `<base>/tmux`; the app's tmux uses the default socket), this spec only with `-S <that socket>`.
 *    Its sessions: vellis-gate-98-loose (loose/work), -beta (beta), -alpha (alpha), -alpha-sub (alpha/sub)
 *  - run-gate-spec.sh's trap quits the app, kills that server by its socket path and deletes the base
 *
 * The user's environment is not touched: no tmux command here runs without `-S <the throwaway socket>` (refused when
 * the socket is not under the base), TMUX / TMUX_PANE are dropped (run-gate-spec.sh and the env of each call), the app
 * runs in the throwaway home (scripts/e2e-launch.sh), and nothing is pressed by real input or AX (webdriver clicks in
 * the page only), so the screen lock or another app's window over this one does not change the result.
 *
 * Build and run (from the repository root; tauri-webdriver on PATH: `cargo install tauri-webdriver`):
 *   pnpm tauri build --debug --no-bundle -f webdriver,dev-features
 *   out=/private/tmp/vellis-gate98 && mkdir -p "$out"
 *   cp src-tauri/target/debug/vellis "$out/vellis-gate98"
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o "$out/axtool"
 *   VELLIS_GATE_BIN="$out/vellis-gate98" VELLIS_GATE_AXTOOL="$out/axtool" VELLIS_GATE_OUT="$out" \
 *     scripts/gate-device/run-gate-spec.sh req98
 *   rm -f ~/Library/Preferences/vellis-gate98.plist   # the copy's AppKit defaults (lib.sh)
 * axtool is required by lib.sh (the app's pid for the run and the Quit at the end); this spec uses it only for a fact.
 * Runs only under that script (VELLIS_GATE_DEVICE=1); self-skipping otherwise.
 */

const DEVICE = process.env.VELLIS_GATE_DEVICE === '1';
const VARIANT = process.env.VELLIS_GATE_VARIANT ?? 'main';
const REPORT = 'req98-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const bin = process.env.VELLIS_GATE_BIN ?? '';
const base = process.env.VELLIS_GATE_REQ98_BASE ?? '';
const appHome = process.env.VELLIS_E2E_APP_HOME ?? '';
const tmuxTmp = process.env.TMUX_TMPDIR ?? '';

const fixtures = base ? path.join(base, 'req98') : '';
const ALPHA = fixtures ? path.join(fixtures, 'alpha') : '';
const BETA = fixtures ? path.join(fixtures, 'beta') : '';
const LOOSE = fixtures ? path.join(fixtures, 'loose', 'work') : '';
const fileUri = (abs: string) => `file://${abs}`;
const pause = (ms: number) => browser.pause(ms);

const S_ALPHA = 'vellis-gate-98-alpha';
const S_ALPHA_SUB = 'vellis-gate-98-alpha-sub';
const S_BETA = 'vellis-gate-98-beta';
const S_LOOSE = 'vellis-gate-98-loose';
const SESSIONS = [S_ALPHA, S_ALPHA_SUB, S_BETA, S_LOOSE];

// The Dashboard's DOM (src/components/Dashboard.svelte) and the words of the product.
const DASH = '.root-picker.dashboard';
const TMUX_SECTION = `${DASH} section.dashboard-tmux`;
const RECENT_SECTION = `${DASH} section.dashboard-recent-folders`;
const MODIFIED_SECTION = `${DASH} section.dashboard-recently-modified`;
/** $lib/dashboard-tmux THIS_MAC_LABEL. */
const THIS_MAC = 'This Mac';
/** $lib/layout/tab-content tmuxTabTitle. */
const tmuxTabTitle = (session: string) => `tmux: ${session}`;
/** Go ▸ Dashboard's event ($lib/dashboard MENU_DASHBOARD_EVENT) and File ▸ New Tab's ($lib/new-tab MENU_NEW_TAB_EVENT). */
const MENU_DASHBOARD_EVENT = 'menu_dashboard';
const MENU_NEW_TAB_EVENT = 'menu_new_tab';
const CAPTURE = ['set_root', 'tmux_reveal', 'tmux_open', 'open_document'];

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

// --- the throwaway tmux server -------------------------------------------------------------------

const tmuxSock = tmuxTmp ? path.join(tmuxTmp, `tmux-${process.getuid?.() ?? 0}`, 'default') : '';
const tmuxBin = ['/opt/homebrew/bin/tmux', '/usr/local/bin/tmux'].find((p) => fs.existsSync(p)) ?? '';

/** The gate's tmux: always `-S <throwaway socket>`, never TMUX from this process, never the user's server. */
function tmux(args: string[]): string {
	if (!base || !tmuxSock || !tmuxSock.startsWith(`${base}/`)) {
		throw new Error(`refusing tmux: the socket ${tmuxSock} is not under the gate's base ${base}`);
	}
	return execFileSync(tmuxBin, ['-S', tmuxSock, ...args], {
		encoding: 'utf8',
		timeout: 15_000,
		env: {
			HOME: appHome || base,
			PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
			LANG: 'en_US.UTF-8',
			TERM: 'xterm-256color',
			TMUX_TMPDIR: tmuxTmp,
		},
	});
}

/** The clients the throwaway server has on `session` (`list-clients -t`); [] when it cannot be read. */
function clientsOf(session: string): string[] {
	try {
		return tmux(['list-clients', '-t', session, '-F', '#{client_name}\t#{session_name}'])
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
	}
}

function appPid(): number | null {
	try {
		const out = execFileSync(axtool, ['pids-of-exe', bin], { encoding: 'utf8', timeout: 30_000, env: { ...process.env, AXTOOL_EXPECT_EXE: bin } });
		const pids = out
			.split('\n')
			.filter(Boolean)
			.map((l) => (JSON.parse(l) as { pid: number }).pid);
		return pids.length === 1 ? pids[0]! : null;
	} catch {
		return null;
	}
}

/** A `file://` URI's real path (percent-decoded), or the URI itself when it is not a local one. */
function realOfUri(uri: string): string {
	if (!uri.startsWith('file://')) return uri;
	const p = decodeURIComponent(uri.slice('file://'.length));
	try {
		return fs.realpathSync(p);
	} catch {
		return p;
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
const tmuxTabs = (list: TabInfo[]) => list.filter((t) => t.title.startsWith('tmux: '));

interface GroupView {
	root: string;
	name: string;
	path: string;
	sessions: string[];
	/** The group comes after the `This Mac` heading in the section. */
	afterMachine: boolean;
}
interface SectionView {
	present: boolean;
	/** Recent Folders → tmux → Recently Modified in the document order. */
	afterRecent: boolean;
	beforeModified: boolean;
	recentPresent: boolean;
	modifiedPresent: boolean;
	headingText: string;
	headingInner: string;
	headingTransform: string;
	machines: string[];
	groups: GroupView[];
	notes: string[];
}
async function readSection(): Promise<SectionView> {
	return browser.execute(
		(sectionSel, recentSel, modifiedSel) => {
			const sec = document.querySelector<HTMLElement>(sectionSel);
			const recent = document.querySelector(recentSel);
			const modified = document.querySelector(modifiedSel);
			const empty = {
				present: false,
				afterRecent: false,
				beforeModified: false,
				recentPresent: !!recent,
				modifiedPresent: !!modified,
				headingText: '',
				headingInner: '',
				headingTransform: '',
				machines: [] as string[],
				groups: [] as { root: string; name: string; path: string; sessions: string[]; afterMachine: boolean }[],
				notes: [] as string[],
			};
			if (!sec) return empty;
			const heading = sec.querySelector<HTMLElement>('.section-header');
			const machine = sec.querySelector('.tmux-machine');
			const groups = Array.from(sec.querySelectorAll<HTMLElement>('.tmux-group')).map((g) => {
				const h = g.querySelector<HTMLElement>('.tmux-group-heading');
				return {
					root: h?.title ?? '',
					name: (h?.querySelector('.tmux-group-name')?.textContent ?? '').trim(),
					path: (h?.querySelector('.tmux-group-path')?.textContent ?? '').trim(),
					sessions: Array.from(g.querySelectorAll<HTMLElement>('.tmux-session-row')).map((r) => r.dataset.session ?? ''),
					afterMachine: !!machine && (machine.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
				};
			});
			return {
				...empty,
				present: true,
				afterRecent: !!recent && (recent.compareDocumentPosition(sec) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
				beforeModified: !!modified && (sec.compareDocumentPosition(modified) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
				headingText: (heading?.textContent ?? '').trim(),
				headingInner: (heading?.innerText ?? '').trim(),
				headingTransform: heading ? getComputedStyle(heading).textTransform : '',
				machines: Array.from(sec.querySelectorAll('.tmux-machine')).map((m) => (m.textContent ?? '').trim()),
				groups,
				notes: Array.from(sec.querySelectorAll('.empty')).map((m) => (m.textContent ?? '').trim()),
			};
		},
		TMUX_SECTION,
		RECENT_SECTION,
		MODIFIED_SECTION,
	);
}
const listedSessions = (v: SectionView) => v.groups.flatMap((g) => g.sessions);

/** Press the Dashboard's tmux row of `session` (a click in the page; no real input). */
async function pressRow(session: string): Promise<boolean> {
	return browser.execute(
		(sectionSel, name) => {
			const row = Array.from(document.querySelectorAll<HTMLElement>(`${sectionSel} .tmux-session-row`)).find((r) => r.dataset.session === name);
			if (!row) return false;
			row.click();
			return true;
		},
		TMUX_SECTION,
		session,
	);
}
/** Press the heading of the group whose root is `rootUri` (a click in the page). */
async function pressGroupHeading(rootUri: string): Promise<boolean> {
	return browser.execute(
		(sectionSel, root) => {
			const h = Array.from(document.querySelectorAll<HTMLElement>(`${sectionSel} .tmux-group-heading`)).find((e) => e.title === root);
			if (!h) return false;
			h.click();
			return true;
		},
		TMUX_SECTION,
		rootUri,
	);
}

async function captured(): Promise<CapturedIpc[]> {
	return readCapturedIpc();
}
const argOf = (c: CapturedIpc, key: string): unknown => (c.args && typeof c.args === 'object' ? (c.args as Record<string, unknown>)[key] : undefined);
const brief = (list: CapturedIpc[]) => list.map((c) => ({ seq: c.seq, cmd: c.cmd, uri: argOf(c, 'uri'), session: argOf(c, 'session'), ok: c.ok, body: c.cmd === 'tmux_open' ? undefined : c.body }));

/** Open the Dashboard by Go ▸ Dashboard's event and wait until it lists `session`'s row. */
async function showDashboard(gate: string, session: string): Promise<void> {
	await emitMenu(MENU_DASHBOARD_EVENT);
	const open = await waitFor(dashboardOpen, (v) => v, 10_000);
	must(gate, 'Go ▸ Dashboard’s event (menu_dashboard) shows the Dashboard in this window', open.ok);
	const listed = await waitFor(readSection, (v) => listedSessions(v).includes(session), 20_000);
	must(gate, `the Dashboard’s tmux section lists ${session} again`, listed.ok, { section: listed.value });
}

// =======================================================================================
describe('要件98 ステージ1 AC-98-6 gate: the Dashboard’s tmux section, root groups, and a press that opens the root and a tmux tab', function () {
	this.timeout(300_000);
	let g1ok = false;
	let tmuxTab: TabInfo | null = null;

	before(async function () {
		if (!DEVICE) this.skip();
		for (const [name, value] of Object.entries({ VELLIS_GATE_BIN: bin, VELLIS_GATE_AXTOOL: axtool, VELLIS_GATE_REQ98_BASE: base, VELLIS_E2E_APP_HOME: appHome, TMUX_TMPDIR: tmuxTmp })) {
			if (!value) throw new Error(`${name} is not set (run through scripts/gate-device/run-gate-spec.sh req98)`);
		}
		if (!tmuxTmp.startsWith(`${base}/`)) environment('setup', `TMUX_TMPDIR (${tmuxTmp}) is not the gate's throwaway folder; refusing to touch tmux`);
		if (!tmuxBin) environment('setup', 'tmux is not installed (/opt/homebrew/bin/tmux, /usr/local/bin/tmux)');
		if (process.env.TMUX || process.env.TMUX_PANE) environment('setup', 'TMUX / TMUX_PANE are set in the runner; refusing (run-gate-spec.sh drops them)');
		for (const d of [ALPHA, path.join(ALPHA, 'sub'), BETA, LOOSE]) {
			if (!fs.existsSync(d)) throw new Error(`fixture ${d} is missing (req98-fixtures.sh)`);
		}
		const sessions = tmux(['list-sessions', '-F', '#{session_name}\t#{session_path}\t#{session_activity}']);
		for (const s of SESSIONS) {
			if (!sessions.split('\n').some((l) => l.split('\t')[0] === s)) environment('setup', `session ${s} is not on the throwaway server`, { sessions });
		}
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcCapture(CAPTURE);
		fact('setup', 'the app is up with the fixtures', { pid: appPid(), base, tmuxTmp, tmuxSock, tmuxBin, sessions: sessions.split('\n').filter(Boolean) });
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

	it('G1: the launch Dashboard’s tmux section sits between Recent Folders and Recently Modified; This Mac → alpha・beta・the folder under no root', async () => {
		const open = await waitFor(dashboardOpen, (v) => v, 30_000);
		must('G1', 'the argument-less launch shows the Dashboard', open.ok);
		// The first read, or a later one (the 2-second refresh): all four sessions listed.
		const r = await waitFor(readSection, (v) => SESSIONS.every((s) => listedSessions(v).includes(s)), 20_000);
		const v = r.value;
		await shot('req98-g1-dashboard').catch(() => undefined);
		fact('G1', 'the tmux section as read', { section: v, waited_ok: r.ok });
		must('G1', 'section.dashboard-tmux is on the Dashboard', v.present, { section: v });
		judge('G1', 'it comes after Recent Folders and before Recently Modified (契約1)', v.recentPresent && v.modifiedPresent && v.afterRecent && v.beforeModified, {
			recent: v.recentPresent,
			modified: v.modifiedPresent,
			afterRecent: v.afterRecent,
			beforeModified: v.beforeModified,
		});
		judge('G1', 'its heading is TMUX (the word tmux, shown in upper case)', v.headingText.toLowerCase() === 'tmux' && (v.headingInner === 'TMUX' || v.headingTransform === 'uppercase'), {
			text: v.headingText,
			innerText: v.headingInner,
			textTransform: v.headingTransform,
		});
		judge('G1', 'the machine heading is This Mac (the only one in stage 1) and every group comes after it', v.machines.length === 1 && v.machines[0] === THIS_MAC && v.groups.length > 0 && v.groups.every((g) => g.afterMachine), {
			machines: v.machines,
			groups: v.groups.map((g) => ({ root: g.root, afterMachine: g.afterMachine })),
		});
		must('G1', 'all four throwaway sessions are listed', r.ok, { listed: listedSessions(v), notes: v.notes });

		const alpha = v.groups.filter((g) => g.root === fileUri(ALPHA));
		const beta = v.groups.filter((g) => g.root === fileUri(BETA));
		const loose = v.groups.filter((g) => realOfUri(g.root) === fs.realpathSync(LOOSE));
		const sorted = (xs: string[]) => [...xs].sort();
		judge('G1', 'alpha’s group (the Recent Folder’s URI) holds the session made in alpha AND the one made in alpha/sub (契約3: the deepest known root)', alpha.length === 1 && JSON.stringify(sorted(alpha[0]!.sessions)) === JSON.stringify(sorted([S_ALPHA, S_ALPHA_SUB])) && alpha[0]!.name === 'alpha', {
			alpha,
			expected_root: fileUri(ALPHA),
		});
		judge('G1', 'beta’s group holds the session made in beta only', beta.length === 1 && JSON.stringify(beta[0]!.sessions) === JSON.stringify([S_BETA]) && beta[0]!.name === 'beta', { beta, expected_root: fileUri(BETA) });
		judge('G1', 'the session in a folder under no root is a group of its own whose root is that folder (契約3)', loose.length === 1 && JSON.stringify(loose[0]!.sessions) === JSON.stringify([S_LOOSE]) && loose[0]!.name === 'work', {
			loose,
			expected_folder: LOOSE,
		});
		const all = listedSessions(v);
		judge('G1', 'exactly three groups, and each session is listed once', v.groups.length === 3 && SESSIONS.every((s) => all.filter((x) => x === s).length === 1) && all.length === SESSIONS.length, {
			groups: v.groups.map((g) => ({ root: g.root, sessions: g.sessions })),
		});
		fact('G1', 'the group order (newest activity first, 契約4; judged by AC-98-2, recorded here)', { order: v.groups.map((g) => g.name) });
		g1ok = true;
	});

	it('G2: a press on alpha/sub’s row opens alpha as the root and attaches a `tmux: <name>` tab (契約7 の 2)', async () => {
		if (!g1ok) throw new Error('G1 did not list the sessions');
		const before = await tabs();
		const mark = (await captured()).length;
		must('G2', 'the row of vellis-gate-98-alpha-sub is pressed (in alpha’s group)', await pressRow(S_ALPHA_SUB));
		const closed = await waitFor(dashboardOpen, (v) => !v, 15_000);
		judge('G2', 'the Dashboard closes', closed.ok);
		const title = tmuxTabTitle(S_ALPHA_SUB);
		const t = await waitFor(tabs, (list) => list.some((x) => x.title === title), 15_000);
		const ipc = await waitFor(
			async () => (await captured()).slice(mark),
			(list) => list.some((c) => c.cmd === 'tmux_open' && c.body !== null),
			20_000,
		);
		const after = ipc.value;
		const roots = after.filter((c) => c.cmd === 'set_root');
		fact('G2', 'the IPC after the press', { ipc: brief(after) });
		judge('G2', 'the window’s root becomes alpha: one set_root with alpha’s URI, answered', roots.length === 1 && argOf(roots[0]!, 'uri') === fileUri(ALPHA) && roots[0]!.ok, {
			set_root: brief(roots),
			expected: fileUri(ALPHA),
		});
		const made = t.value.filter((x) => x.title === title);
		tmuxTab = made[0] ?? null;
		// The tab may reuse an empty front tab's id (要件95: an empty tab is replaced), so the id is not judged.
		const replacedEmptyTab = made.length === 1 && before.some((x) => x.id === made[0]!.id);
		judge(
			'G2',
			`exactly one tab titled “${title}” after the press, and no tab had that title before`,
			made.length === 1 && !before.some((x) => x.title === title),
			{ before, after: t.value, replacedEmptyTab },
		);
		const front = await waitFor(tabs, (list) => frontTab(list)?.title === title, 10_000);
		judge('G2', 'that tab is in front', front.ok, { front: frontTab(front.value) });
		const opens = after.filter((c) => c.cmd === 'tmux_open');
		const firstRoot = roots[0]?.seq ?? Number.POSITIVE_INFINITY;
		judge('G2', 'tmux_open attaches vellis-gate-98-alpha-sub after set_root, and answers', opens.length >= 1 && opens.every((c) => argOf(c, 'session') === S_ALPHA_SUB) && opens[0]!.ok && opens[0]!.seq > firstRoot, {
			tmux_open: brief(opens),
		});
		const clients = await waitFor(async () => clientsOf(S_ALPHA_SUB), (c) => c.length >= 1, 20_000);
		judge('G2', 'the throwaway server has a client on vellis-gate-98-alpha-sub (tmux list-clients -t)', clients.ok, { clients: clients.value });
		fact('G2', 'tmux_reveal before set_root (nothing held the session yet)', { tmux_reveal: brief(after.filter((c) => c.cmd === 'tmux_reveal' && c.seq < firstRoot)) });
		const tree = await waitFor(() => explorerHasRow(fileUri(path.join(ALPHA, 'notes.md'))), (v) => v, 10_000);
		fact('G2', 'the Explorer lists alpha/notes.md (the root is alpha)', { listed: tree.value });
		await shot('req98-g2-tmux-tab').catch(() => undefined);
	});

	it('G3: the same row again (the session is open in this window): no new tab, the Dashboard closes, the tmux tab comes to the front (契約7 の 1)', async () => {
		if (!tmuxTab) throw new Error('G2 made no tmux tab');
		const tabId = tmuxTab.id;
		// Another tab in front first, so "comes to the front" means something.
		await emitMenu(MENU_NEW_TAB_EVENT);
		const other = await waitFor(tabs, (list) => {
			const f = frontTab(list);
			return !!f && f.id !== tabId;
		}, 10_000);
		if (!other.ok) environment('G3', 'File ▸ New Tab’s event did not put another tab in front of the tmux tab', { tabs: other.value });
		await showDashboard('G3', S_ALPHA_SUB);
		const before = await tabs();
		const clientsBefore = clientsOf(S_ALPHA_SUB);
		const mark = (await captured()).length;
		must('G3', 'the row of vellis-gate-98-alpha-sub is pressed again', await pressRow(S_ALPHA_SUB));
		const closed = await waitFor(dashboardOpen, (v) => !v, 15_000);
		judge('G3', 'the Dashboard closes', closed.ok);
		const front = await waitFor(tabs, (list) => frontTab(list)?.id === tabId, 10_000);
		judge('G3', 'the tmux tab made by G2 is in front', front.ok, { front: frontTab(front.value), tmux_tab: tabId });
		await pause(2_500); // anything late (a second tab, a second attach) would show by now
		const after = await tabs();
		const sameTabs = after.length === before.length && before.every((b) => after.some((a) => a.id === b.id));
		judge('G3', 'no tab is made (the same tabs as before the press)', sameTabs && tmuxTabs(after).filter((x) => x.title === tmuxTabTitle(S_ALPHA_SUB)).length === 1, { before, after });
		const ipc = (await captured()).slice(mark);
		fact('G3', 'the IPC after the press', { ipc: brief(ipc) });
		judge('G3', 'no set_root and no tmux_open (the root stays, nothing is attached again)', !ipc.some((c) => c.cmd === 'set_root' || c.cmd === 'tmux_open'), { ipc: brief(ipc) });
		const clientsAfter = clientsOf(S_ALPHA_SUB);
		judge('G3', 'no new client on the session', clientsAfter.length >= 1 && clientsAfter.length <= clientsBefore.length, { before: clientsBefore, after: clientsAfter });
		await shot('req98-g3-revealed').catch(() => undefined);
	});

	it('G4: beta’s group heading opens beta as the root and makes no tmux tab (契約7 の 3)', async () => {
		if (!g1ok) throw new Error('G1 did not list the sessions');
		await showDashboard('G4', S_BETA);
		const heading = await waitFor(readSection, (v) => v.groups.some((g) => g.root === fileUri(BETA)), 10_000);
		must('G4', 'beta’s group heading is on the Dashboard', heading.ok, { groups: heading.value.groups.map((g) => g.root) });
		const before = await tabs();
		const mark = (await captured()).length;
		must('G4', 'beta’s group heading is pressed', await pressGroupHeading(fileUri(BETA)));
		const closed = await waitFor(dashboardOpen, (v) => !v, 15_000);
		judge('G4', 'the Dashboard closes', closed.ok);
		const ipcWait = await waitFor(
			async () => (await captured()).slice(mark),
			(list) => list.some((c) => c.cmd === 'set_root' && c.body !== null),
			15_000,
		);
		await pause(2_500);
		const ipc = (await captured()).slice(mark);
		fact('G4', 'the IPC after the press', { ipc: brief(ipc), waited_ok: ipcWait.ok });
		const roots = ipc.filter((c) => c.cmd === 'set_root');
		judge('G4', 'the window’s root becomes beta: one set_root with beta’s URI, answered', roots.length === 1 && argOf(roots[0]!, 'uri') === fileUri(BETA) && roots[0]!.ok, {
			set_root: brief(roots),
			expected: fileUri(BETA),
		});
		const after = await tabs();
		const tmuxBefore = new Set(tmuxTabs(before).map((t) => t.id));
		const tmuxAfter = tmuxTabs(after);
		// "The tmux tabs do not increase": every tmux tab now was there before (whether the root switch keeps them is
		// 要件92's and is only recorded).
		judge('G4', 'no tmux tab is made: no tmux_open, and every tmux tab now was there before the press', !ipc.some((c) => c.cmd === 'tmux_open') && tmuxAfter.every((t) => tmuxBefore.has(t.id)), {
			before: tmuxTabs(before),
			after: tmuxAfter,
		});
		fact('G4', 'the tmux tabs kept across the root switch', { kept: tmuxAfter.length, before: tmuxBefore.size });
		const tree = await waitFor(() => explorerHasRow(fileUri(path.join(BETA, 'b1.md'))), (v) => v, 10_000);
		fact('G4', 'the Explorer lists beta/b1.md (the root is beta)', { listed: tree.value });
		await shot('req98-g4-beta').catch(() => undefined);
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req98 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
