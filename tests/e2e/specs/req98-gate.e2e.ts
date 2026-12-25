import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
	assertIpcInterceptionWorks,
	installGateRecorder,
	readCapturedIpc,
	report,
	restoreGateRecorder,
	setIpcCapture,
	shot,
	waitForAppMounted,
} from '../gate-helpers';

/**
 * 要件98 ステージ1 AC-98-6 (docs/requirements/req-98.md 契約1・3・7): the Dashboard's tmux section on a real device,
 * driven against the live webview of a webdriver build (`scripts/gate-device/run-gate-spec.sh req98`).
 *
 * 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= docs/requirements/req-129.md 契約3 の 1): the Dashboard's
 * tmux section is gone. Before: G1 judged the section (between Recent Folders and Recently Modified, TMUX, This Mac, the
 * root groups) and G2〜G4 pressed its rows and group headings. After: G1 judges, with the same throwaway sessions running,
 * that the launch Dashboard has no tmux section, no `This Mac`, no tmux rows, Recent Folders followed by Recently Modified,
 * and that the page asks no `tmux_list` / `tmux_open` / `tmux_reveal` over two refresh periods (2 s × 3); G2〜G4 are
 * gone (nothing to press). The lines below describe the gate before 要件129 (kept for the history of the fixtures).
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
// 要件129 で改めた: tmux_list も捕まえる(呼ばれないことを見る)。
const CAPTURE = ['set_root', 'tmux_list', 'tmux_reveal', 'tmux_open', 'open_document'];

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

// =======================================================================================
describe('要件98 ステージ1 AC-98-6 gate, after 要件129: the Dashboard has no tmux section', function () {
	this.timeout(300_000);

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

	// 要件129 で改めた(2026-12-22・根拠= req-129.md 契約3 の 1): 前= G1〜G4(区画・組・行の押し方)・後= 区画が無いことだけ。
	it('G1 (要件129): the launch Dashboard has no tmux section and asks tmux nothing, with the throwaway sessions running', async () => {
		const open = await waitFor(dashboardOpen, (v) => v, 30_000);
		must('G1', 'the argument-less launch shows the Dashboard', open.ok);
		// Three of the old 2-second refresh periods: a section that came late would be there by now.
		await pause(6_000);
		const v = await readSection();
		const page = await browser.execute(
			(dash) => {
				const d = document.querySelector<HTMLElement>(dash);
				const text = (d?.innerText ?? '').replace(/\s+/g, ' ');
				return {
					thisMac: text.includes('This Mac'),
					tmuxWord: /\btmux\b/i.test(text),
					addMachine: text.includes('Add SSH Machine'),
					rows: document.querySelectorAll(`${dash} .tmux-session-row`).length,
				};
			},
			DASH,
		);
		await shot('req98-g1-dashboard-without-tmux').catch(() => undefined);
		fact('G1', 'the Dashboard as read', { section: v, page });
		judge('G1', 'no section.dashboard-tmux (要件129 契約3 の 1)', !v.present, { section: v });
		judge('G1', 'no This Mac, no tmux rows, no word tmux, no Add SSH Machine… on the Dashboard', !page.thisMac && page.rows === 0 && !page.tmuxWord && !page.addMachine, page);
		const order = await browser.execute(
			(recentSel, modifiedSel) => {
				const recent = document.querySelector(recentSel);
				const modified = document.querySelector(modifiedSel);
				return { recent: !!recent, modified: !!modified, recentFirst: !!recent && !!modified && (recent.compareDocumentPosition(modified) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 };
			},
			RECENT_SECTION,
			MODIFIED_SECTION,
		);
		judge('G1', 'Recent Folders and Recently Modified are still there, in that order', order.recent && order.modified && order.recentFirst, order);
		const asked = (await readCapturedIpc()).filter((c) => ['tmux_list', 'tmux_open', 'tmux_reveal'].includes(c.cmd));
		judge('G1', 'the page asked no tmux_list / tmux_open / tmux_reveal', asked.length === 0, { asked: asked.map((c) => ({ seq: c.seq, cmd: c.cmd })) });
		const stillThere = tmux(['list-sessions', '-F', '#{session_name}']).split('\n').filter(Boolean);
		fact('G1', 'the throwaway sessions are still running (so a section would have had rows)', { sessions: stillThere, expected: SESSIONS });
	});

	it('verdict: every judgement passed', function () {
		if (!DEVICE) this.skip();
		fact('verdict', fails.length === 0 ? 'all judgements passed' : `${fails.length} judgement(s) failed`, { fails });
		if (fails.length > 0) throw new Error(`req98 gate: ${fails.length} judgement(s) failed:\n${fails.join('\n')}`);
	});
});
