import { browser } from '@wdio/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	assertIpcInterceptionWorks,
	clickExplorerRow,
	emitMenu,
	explorerNames,
	installGateRecorder,
	invokeFromPage,
	mdFaceText,
	readCapturedIpc,
	readGateRecord,
	report,
	restoreGateRecorder,
	setIpcBlock,
	setIpcCapture,
	waitForAppMounted,
	waitForExplorerRow,
	type CapturedIpc,
} from '../gate-helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Issue #917 (要件93: the `file://` URIs of `web_tab_repository` / `web_tab_local_file`) — the device gate against the
 * live app: the real IPC and the page's own paths, with a root whose name holds `#`, `%`, a space and Japanese.
 *
 * The app URI is `file://` + the path as it is (nothing escaped). The fix gathers that rule in `file_uri`
 * (src-tauri/src/fs/uri.rs) and builds `web_tab_repository`'s `top` and `web_tab_local_file`'s `uri` with it. The unit
 * tests (src-tauri/tests/acceptance_issue917.rs, src/lib/web-tab/menu.issue917-file-uri.acceptance.test.ts, the shared
 * table fixtures/issue917-file-uris.json) pin the rule; this gate checks that the page and Rust agree end to end: the
 * greying of File ▸ Open File on Web (the page's `canOpenFileOnWeb`, reported to Rust as `web_menu_state`) and the
 * path Open Local File opens.
 *
 * Fixtures (made in `before()` under a fresh `<tmp>/vellis-issue917-XXXX` — realpath'd, so `/var` vs `/private/var`
 * never differs — and removed in `after()`):
 *   REPO    = `issue917 proj #1 50% off 設計`            a working tree: `.git` (HEAD = refs/heads/main, origin =
 *                                                      https://github.com/o/r.git, refs/heads/main,
 *                                                      refs/remotes/origin/main, refs/remotes/origin/HEAD — the
 *                                                      minimum src-tauri/src/web_tab/repo.rs reads; the same as
 *                                                      acceptance_issue917.rs), README.md, docs/a#b%c.md,
 *                                                      docs/メモ 1.md
 *   OUTSIDE = `issue917 proj #1 50% off 設計-outside`    NOT a repository; its name starts with REPO's name, so a
 *                                                      plain prefix test would wrongly put it inside. `note #2 100%.md`
 *
 * Nothing leaves the machine. The page's IPC is wrapped at the fetch layer (gate-helpers + a stub of this spec):
 *   - `plugin:dialog|open` (File ▸ Open… / Open Folder…) is answered by the spec with the path to open (no native
 *     dialog), the same `set_root` → `applyRoot` path a user takes (as req10a-reload-notice-gate.e2e.ts does)
 *   - `web_tab_create` is answered by the spec with `{ label: FAKE_WEB_LABEL, url: <the requested url> }`: the Web tab is
 *     made in the tab strip with its strip (URL, Open Local File), but NO child web view is created and nothing is loaded
 *     from github.com. Every other `web_tab_*` command that would act on the child (`set_bounds`, `set_visible`,
 *     `navigate`, `go`, `zoom`, `find`, `focus`, `close`) and `plugin:opener|open_url` are BLOCKED (kept in the record)
 *   - the read-only commands this gate is about — `web_tab_repository`, `web_tab_page_url`, `web_tab_local_file` —
 *     reach Rust for real, and `set_root`, `open_document`, `plugin:event|emit` (the `web_menu_state` report) are
 *     captured with their arguments and answers
 *
 * What the gate judges (one JSON line per judgement in `$VELLIS_GATE_SHOTS/issue917-report.jsonl`, default
 * `<tmp>/vellis-gate-shots/`; `pass` true / false, a line without `pass` is a fact):
 *   G1  File ▸ Open… on OUTSIDE/note #2 100%.md: `set_root` answers the raw root URI, `open_document` is asked for and
 *       answers the raw document URI, the tab in front holds that raw URI (the page's own `vellis.workspace` snapshot)
 *   G2  (step 1・2) File ▸ Open Folder… on REPO: `set_root` answers `file://<REPO>` raw; the page's own
 *       `web_tab_repository` call is made with that root and answers top = `file://<REPO>` (raw, no %23 / %25 / %20),
 *       webUrl https://github.com/o/r, host github; the same command invoked from the page with the root and with
 *       `<REPO>/docs` answers the same top. Comparison: the OUTSIDE document is still the tab in front (tabs survive a
 *       root change) — the page reports `web_menu_state` open_repository_on_web = true, open_file_on_web = FALSE
 *   G3  (step 3) the real tree click on docs ▸ a#b%c.md and on docs ▸ メモ 1.md: `open_document` with the raw URI, its
 *       answer's uri raw and content = the file on disk, the tab in front holds the raw URI, the ProseMirror face shows
 *       the file's paragraphs, and the page reports open_file_on_web = TRUE
 *   G4  (step 4) `web_tab_local_file(root, "https://github.com/o/r/blob/main/docs/a%23b%25c.md")` (and the メモ 1.md page,
 *       and the docs/ tree page) invoked from the page: uri = the raw app URI, isDir right, version main, no notice.
 *       Then the page's own path: File ▸ Open File on Web (`menu_open_file_on_web`) on a#b%c.md → `web_tab_page_url`
 *       with the raw URI → a Web tab in front whose URL is that page (the path's tail decodes to docs/a#b%c.md) → the
 *       page itself calls `web_tab_local_file` with the root and that URL and gets the raw URI → the strip's Open Local
 *       File (a DOM click on the button; it calls WebTabView's onOpenLocal = +page.svelte's openLocalFromWeb →
 *       openInNewTabFromMenu) → `open_document` with the raw URI → a new tab in front holding it, its content = the file
 *       on disk, the face shows it; the page reports open_file_on_web = TRUE for it. No `open_url`, no `web_tab_create`
 *       reached Rust
 *   AX  (only when VELLIS_GATE_AXTOOL is set; scripts/gate-device/axtool.swift built, Accessibility for the terminal):
 *       the native File ▸ Open File on Web item's AXEnabled follows the report (false in G2, true in G3). Without it
 *       the menu item itself is not read — one fact line says so; the report the page sends to Rust (menu.rs
 *       `listen_web_menu_state` → `set_enabled`) is what is judged
 *   - the last `it` fails when any judgement failed, any gate was never judged or a gate was stopped by the environment
 *
 * Not judged here (machine-unreachable without leaving the machine or by design):
 *   - the github.com page itself (no child web view is created; the URL the tab would load is read from the stubbed
 *     `web_tab_create`) and the version notice of a page on another branch (the unit tests' — acceptance_req93*.rs)
 *   - `?` in names (Finder-legal, but the gate keeps to `#`, `%`, space and Japanese; `?` is in the shared table and
 *     acceptance_issue917.rs on real folders)
 *
 * Run (builds the webdriver binary, starts tauri-webdriver on fixtures/start-root, runs this spec only):
 *   scripts/e2e.sh --spec tests/e2e/specs/issue917-gate.e2e.ts
 * With the AX check of the native menu item (optional):
 *   xcrun swiftc -O scripts/gate-device/axtool.swift -o <out>/axtool
 *   VELLIS_GATE_AXTOOL=<out>/axtool scripts/e2e.sh --spec tests/e2e/specs/issue917-gate.e2e.ts
 * Not run on a device when written (2026-12-10): the red / green verdict belongs to the test runner.
 */

const REPORT = 'issue917-report.jsonl';
const axtool = process.env.VELLIS_GATE_AXTOOL ?? '';
const appBin = process.env.VELLIS_GATE_BIN ?? process.env.VELLIS_E2E_BIN ?? '';
const startRoot = process.env.VELLIS_E2E_INITIAL_ROOT ?? path.join(__dirname, '..', 'fixtures', 'start-root');

/** The app URI form (Issue #917): `file://` + the path's characters as they are. */
const appUri = (abs: string) => `file://${abs}`;

const REPO_NAME = 'issue917 proj #1 50% off 設計';
const OUTSIDE_NAME = `${REPO_NAME}-outside`;
const DOC_A = 'docs/a#b%c.md';
const DOC_B = 'docs/メモ 1.md';
const OUTSIDE_DOC = 'note #2 100%.md';
const SHA = '0123456789abcdef0123456789abcdef01234567';

/** A document = paragraphs separated by an empty line; the ProseMirror face reads them joined by `\n`. */
const PARAS: Record<string, string[]> = {
	[DOC_A]: ['issue917 doc a#b%c first paragraph', 'second paragraph 50% off #1'],
	[DOC_B]: ['issue917 メモ 1 の本文', '二つ目の段落 #2 25%'],
	[OUTSIDE_DOC]: ['issue917 outside note #2 100%'],
};
const contentOf = (rel: string) => `${PARAS[rel]!.join('\n\n')}\n`;
const faceOf = (rel: string) => PARAS[rel]!.join('\n');

const PAGE_A = 'https://github.com/o/r/blob/main/docs/a%23b%25c.md';
const PAGE_B = `https://github.com/o/r/blob/main/docs/${encodeURIComponent('メモ 1.md')}`;
const PAGE_DOCS = 'https://github.com/o/r/tree/main/docs';
const PAGE_PREFIX = 'https://github.com/o/r/blob/main/';

const FAKE_WEB_LABEL = 'web-issue917-stub';
const OPEN_URL = 'plugin:opener|open_url';
/** Commands that would act on a child web view (or a browser): blocked for the whole run. */
const BLOCK = [
	'web_tab_create',
	'web_tab_set_bounds',
	'web_tab_set_visible',
	'web_tab_navigate',
	'web_tab_go',
	'web_tab_zoom',
	'web_tab_find',
	'web_tab_focus',
	'web_tab_close',
	OPEN_URL,
];
const CAPTURE = [
	'set_root',
	'open_document',
	'web_tab_repository',
	'web_tab_page_url',
	'web_tab_local_file',
	'plugin:event|emit',
	...BLOCK,
];
const WEB_MENU_STATE_EVENT = 'web_menu_state';
const OPEN_LOCAL_BUTTON = '[data-testid="web-tab"] button[title="Open Local File"]';

let base = '';
let repoTop = '';
let outsideDir = '';
const inRepo = (rel: string) => path.join(repoTop, ...rel.split('/'));

// --- judgement ---------------------------------------------------------------------------------

const GATES = ['G1', 'G2', 'G3', 'G4'];
const fails: string[] = [];
const environments: string[] = [];
const judged = new Set<string>();

function judge(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): boolean {
	judged.add(gate);
	report(REPORT, { gate, item, pass, ...extra });
	if (!pass) fails.push(`${gate}: ${item}`);
	return pass;
}
function fact(gate: string, item: string, extra: Record<string, unknown> = {}): void {
	report(REPORT, { gate, item, ...extra });
}
/** A judgement the rest of the `it` depends on: judged, and the `it` ends when it failed. */
function must(gate: string, item: string, pass: boolean, extra: Record<string, unknown> = {}): void {
	if (!judge(gate, item, pass, extra)) throw new Error(`${gate}: ${item}`);
}
/** The environment, not the product, stopped `gate`: one `environment` row (no `pass`), the `it` ends. */
function environment(gate: string, reason: string, extra: Record<string, unknown> = {}): never {
	environments.push(`${gate}: ${reason}`);
	report(REPORT, { gate: 'environment', for: gate, reason, ...extra });
	throw new Error(`environment (${gate}): ${reason}`);
}
/**
 * The raw app URI: exactly `file://<path>`. The paths hold `#`, `%`, a space and Japanese as they are, so equality
 * already rules out `%23` / `%25` / `%20` / `%E8…` (a URL parser's escaping) and a lost fragment after `#`.
 */
function isRaw(uri: unknown, abs: string): boolean {
	return typeof uri === 'string' && uri === appUri(abs);
}

// --- fixtures ----------------------------------------------------------------------------------

function write(abs: string, text: string): void {
	fs.mkdirSync(path.dirname(abs), { recursive: true });
	fs.writeFileSync(abs, text);
}

function makeFixtures(): void {
	base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vellis-issue917-')));
	repoTop = path.join(base, REPO_NAME);
	outsideDir = path.join(base, OUTSIDE_NAME);
	const git = path.join(repoTop, '.git');
	write(path.join(git, 'HEAD'), 'ref: refs/heads/main\n');
	write(
		path.join(git, 'config'),
		'[core]\n\trepositoryformatversion = 0\n' +
			'[remote "origin"]\n\turl = https://github.com/o/r.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n' +
			'[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n',
	);
	write(path.join(git, 'refs', 'heads', 'main'), `${SHA}\n`);
	write(path.join(git, 'refs', 'remotes', 'origin', 'main'), `${SHA}\n`);
	write(path.join(git, 'refs', 'remotes', 'origin', 'HEAD'), 'ref: refs/remotes/origin/main\n');
	write(path.join(repoTop, 'README.md'), '# issue917 repo\n');
	write(inRepo(DOC_A), contentOf(DOC_A));
	write(inRepo(DOC_B), contentOf(DOC_B));
	write(path.join(outsideDir, OUTSIDE_DOC), contentOf(OUTSIDE_DOC));
	// The names must have reached the disk as written (no normalisation surprise), or the gate measures nothing.
	for (const p of [inRepo(DOC_A), inRepo(DOC_B), path.join(outsideDir, OUTSIDE_DOC)]) {
		if (!fs.existsSync(p) || fs.realpathSync(p) !== p) throw new Error(`fixture ${p} is not on disk under its own name`);
	}
}

// --- the stub (dialog answers and the fake child web view) --------------------------------------

interface StubSeen {
	cmd: string;
	args: unknown;
	answer: unknown;
}
interface Stub {
	previousFetch: typeof window.fetch;
	dialogAnswers: string[];
	seen: StubSeen[];
}

/**
 * Answer `plugin:dialog|open` with the next queued path (null = cancelled when the queue is empty) and `web_tab_create`
 * with `{ label, url }` (no child web view). Layered on top of the gate recorder (installed after it), so the other
 * commands still pass through its log, blocks and captures.
 */
async function installStub(): Promise<void> {
	await browser.execute((fakeLabel) => {
		const w = window as unknown as { __gate917?: Stub };
		if (w.__gate917) return;
		const previousFetch = window.fetch;
		const stub: Stub = { previousFetch, dialogAnswers: [], seen: [] };
		w.__gate917 = stub;
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const prefix = 'ipc://localhost/';
			if (url.startsWith(prefix)) {
				const cmd = decodeURIComponent(url.slice(prefix.length).split('?')[0] ?? '');
				if (cmd === 'plugin:dialog|open' || cmd === 'web_tab_create') {
					let args: unknown = null;
					try {
						args = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
					} catch {
						args = init?.body ?? null;
					}
					const answer =
						cmd === 'plugin:dialog|open'
							? (stub.dialogAnswers.shift() ?? null)
							: { label: fakeLabel, url: (args as { url?: string } | null)?.url ?? '' };
					stub.seen.push({ cmd, args, answer });
					return Promise.resolve(
						new Response(JSON.stringify(answer), {
							status: 200,
							headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' },
						}),
					);
				}
			}
			return previousFetch.call(this, input, init);
		} as typeof window.fetch;
	}, FAKE_WEB_LABEL);
}

async function queueDialogAnswer(p: string): Promise<void> {
	await browser.execute((answer) => {
		const s = (window as unknown as { __gate917?: Stub }).__gate917;
		if (!s) throw new Error('issue917 stub is not installed');
		s.dialogAnswers.push(answer);
	}, p);
}

async function stubSeen(): Promise<StubSeen[]> {
	return browser.execute(() => JSON.parse(JSON.stringify((window as unknown as { __gate917?: Stub }).__gate917?.seen ?? [])) as StubSeen[]);
}

async function removeStub(): Promise<void> {
	await browser.execute(() => {
		const w = window as unknown as { __gate917?: Stub };
		if (!w.__gate917) return;
		window.fetch = w.__gate917.previousFetch;
		delete w.__gate917;
	});
}

// --- the page's state --------------------------------------------------------------------------

async function ipcMark(): Promise<number> {
	return (await readCapturedIpc()).length;
}
/** Captured calls of `cmd` from `mark` on whose answer has come back (`body` set). */
async function answered(mark: number, cmd: string): Promise<CapturedIpc[]> {
	return (await readCapturedIpc()).slice(mark).filter((c) => c.cmd === cmd && c.body !== null);
}
async function waitAnswered(mark: number, cmd: string, pred: (c: CapturedIpc) => boolean, timeout = 15_000): Promise<CapturedIpc | null> {
	let hit: CapturedIpc | null = null;
	await browser
		.waitUntil(
			async () => {
				hit = (await answered(mark, cmd)).find(pred) ?? null;
				return hit !== null;
			},
			{ timeout },
		)
		.catch(() => undefined);
	return hit;
}
const argOf = (c: CapturedIpc | null, key: string): unknown => (c?.args as Record<string, unknown> | null)?.[key];
const bodyOf = (c: CapturedIpc | null, key: string): unknown =>
	c && typeof c.body === 'object' && c.body !== null ? (c.body as Record<string, unknown>)[key] : undefined;

interface MenuReport {
	seq: number;
	label: string;
	open_repository_on_web: boolean;
	open_file_on_web: boolean;
	find_replace: boolean;
	find_in_folder: boolean;
}
/** The `web_menu_state` reports the page sent to Rust (`plugin:event|emit`) from `mark` on. */
async function menuReports(mark: number): Promise<MenuReport[]> {
	const out: MenuReport[] = [];
	for (const c of (await readCapturedIpc()).slice(mark)) {
		if (c.cmd !== 'plugin:event|emit') continue;
		const a = c.args as { event?: string; payload?: unknown } | null;
		if (a?.event !== WEB_MENU_STATE_EVENT) continue;
		let p = a.payload;
		if (typeof p === 'string') {
			try {
				p = JSON.parse(p);
			} catch {
				continue;
			}
		}
		if (p && typeof p === 'object') out.push({ ...(p as Omit<MenuReport, 'seq'>), seq: c.seq });
	}
	return out;
}
/**
 * The last report from `mark` on, once a report with `open_repository_on_web` = `repo` and `open_file_on_web` =
 * `expected` came (or the timeout ran out), after a short settle so a later report would be seen too.
 */
async function lastReport(mark: number, repo: boolean, expected: boolean): Promise<{ last: MenuReport | null; all: MenuReport[] }> {
	await browser
		.waitUntil(
			async () => {
				const rs = await menuReports(mark);
				const last = rs[rs.length - 1];
				return !!last && last.open_repository_on_web === repo && last.open_file_on_web === expected;
			},
			{ timeout: 10_000 },
		)
		.catch(() => undefined);
	await browser.pause(800);
	const all = await menuReports(mark);
	return { last: all[all.length - 1] ?? null, all };
}

interface ActiveContent {
	kind: string;
	uri?: string;
	url?: string;
}
/** The tab in front, from the page's own snapshot of the workspace (sessionStorage `vellis.workspace`, 要件92 契約19). */
async function activeContent(): Promise<ActiveContent | null> {
	return browser.execute(() => {
		try {
			const raw = sessionStorage.getItem('vellis.workspace');
			if (!raw) return null;
			const ws = (JSON.parse(raw) as { workspace?: { groups: Record<string, { active: string }>; tabs: Record<string, { content: ActiveContent }>; focused: string } }).workspace;
			if (!ws) return null;
			const group = ws.groups[ws.focused];
			return group ? (ws.tabs[group.active]?.content ?? null) : null;
		} catch {
			return null;
		}
	});
}
async function waitActive(pred: (c: ActiveContent | null) => boolean, timeout = 10_000): Promise<ActiveContent | null> {
	await browser.waitUntil(async () => pred(await activeContent()), { timeout }).catch(() => undefined);
	return activeContent();
}
async function waitFace(rel: string, timeout = 15_000): Promise<string | null> {
	const want = faceOf(rel);
	await browser.waitUntil(async () => ((await mdFaceText()) ?? '').trim() === want, { timeout }).catch(() => undefined);
	return mdFaceText();
}

// --- the native menu item through AX (optional) ---------------------------------------------------

function axOpenFileOnWeb(): { enabled: boolean } | { error: string } {
	if (!axtool || !appBin) return { error: 'VELLIS_GATE_AXTOOL (and the app binary, VELLIS_GATE_BIN / VELLIS_E2E_BIN) not set' };
	try {
		const env = { ...process.env, AXTOOL_EXPECT_EXE: appBin };
		const first = execFileSync(axtool, ['pids-of-exe', appBin], { encoding: 'utf8', env, timeout: 30_000 }).trim().split('\n')[0];
		if (!first) return { error: 'no app process of the build under test' };
		const pid = (JSON.parse(first) as { pid: number }).pid;
		const rows = execFileSync(axtool, ['menuitems', String(pid), 'File'], { encoding: 'utf8', env, timeout: 30_000 })
			.trim()
			.split('\n')
			.filter(Boolean)
			.map((l) => JSON.parse(l) as { title: string; enabled: boolean });
		const item = rows.find((r) => r.title === 'Open File on Web');
		return item ? { enabled: item.enabled } : { error: `no "Open File on Web" in File (${rows.map((r) => r.title).join(', ')})` };
	} catch (e) {
		const err = e as { stderr?: string; message?: string };
		return { error: err.stderr?.trim() || err.message || String(e) };
	}
}
/** Judge the native item when AX is available (polling: `set_enabled` follows the report); a fact otherwise. */
async function judgeAx(gate: string, expected: boolean): Promise<void> {
	let got = axOpenFileOnWeb();
	if ('error' in got) {
		fact(gate, 'the native File ▸ Open File on Web item was not read by AX (the page’s report is what is judged)', { reason: got.error });
		return;
	}
	const deadline = Date.now() + 5_000;
	while ('enabled' in got && got.enabled !== expected && Date.now() < deadline) {
		await browser.pause(300);
		got = axOpenFileOnWeb();
	}
	if ('error' in got) {
		fact(gate, 'the native File ▸ Open File on Web item could not be read by AX on a later try', { reason: got.error });
		return;
	}
	judge(gate, `AX: the native File ▸ Open File on Web item is ${expected ? 'enabled' : 'greyed'}`, got.enabled === expected, { ax_enabled: got.enabled });
}

// --- the root and the tree ---------------------------------------------------------------------

/** File ▸ Open Folder… with the dialog answered by `folder`; the `set_root` call it made (answered), or null. */
async function openFolder(folder: string): Promise<CapturedIpc | null> {
	const mark = await ipcMark();
	await queueDialogAnswer(folder);
	await emitMenu('menu_open_folder');
	return waitAnswered(mark, 'set_root', (c) => argOf(c, 'uri') === appUri(folder));
}

/** Expand docs/ in the tree (a real click on its row) and click the document's row; the `open_document` it made. */
async function openFromTree(rel: string): Promise<CapturedIpc | null> {
	const docsUri = appUri(path.join(repoTop, 'docs'));
	const docUri = appUri(inRepo(rel));
	await waitForExplorerRow(docsUri, { timeout: 15_000 });
	const expanded = await browser.execute((u) => Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).some((r) => r.title === u), docUri);
	if (!expanded) await clickExplorerRow(docsUri);
	await waitForExplorerRow(docUri, { timeout: 15_000 });
	const mark = await ipcMark();
	await clickExplorerRow(docUri);
	return waitAnswered(mark, 'open_document', (c) => argOf(c, 'uri') === docUri);
}

/** G3 for one document: the click, the raw URI on every leg, the content, the face, the report. */
async function gateOpenInRepo(rel: string): Promise<void> {
	const abs = inRepo(rel);
	const mark = await ipcMark();
	const open = await openFromTree(rel);
	judge('G3', `${rel}: the tree click asks open_document for the raw app URI (file:// + the path, nothing escaped) and it is answered`, open !== null && open.ok && isRaw(argOf(open, 'uri'), abs), {
		args: open?.args ?? null,
		ok: open?.ok ?? null,
		expected: appUri(abs),
	});
	judge('G3', `${rel}: open_document answers the raw URI and the file’s content as on disk`, isRaw(bodyOf(open, 'uri'), abs) && bodyOf(open, 'content') === fs.readFileSync(abs, 'utf8'), {
		uri: bodyOf(open, 'uri') ?? null,
	});
	const active = await waitActive((c) => c?.kind === 'document' && c.uri === appUri(abs));
	judge('G3', `${rel}: the tab in front holds the document by its raw URI`, active?.kind === 'document' && isRaw(active.uri, abs), { active });
	const face = await waitFace(rel);
	judge('G3', `${rel}: the face shows the file’s paragraphs`, (face ?? '').trim() === faceOf(rel), { face, expected: faceOf(rel) });
	const { last, all } = await lastReport(mark, true, true);
	judge('G3', `${rel}: the page reports web_menu_state with open_repository_on_web = true and open_file_on_web = TRUE (the document is inside the repository's top)`, last?.open_repository_on_web === true && last.open_file_on_web === true, {
		last,
		reports: all.length,
	});
	await judgeAx('G3', true);
}

// --- the run -----------------------------------------------------------------------------------

describe('Issue #917 gate: a root with # % space and Japanese — the repository top, Open File on Web’s greying and Open Local File agree on the raw app URI', function () {
	this.timeout(600_000);

	before(async () => {
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await setIpcBlock(BLOCK);
		await setIpcCapture(CAPTURE);
		await installStub();
		await browser.waitUntil(async () => browser.execute(() => document.querySelectorAll('.explorer-item').length > 0), {
			timeout: 30_000,
			timeoutMsg: 'the explorer never showed the initial listing',
		}).catch(() => undefined);
		makeFixtures();
		fact('setup', 'fixtures', { base, repoTop, outsideDir, startRoot, ax: axtool ? 'VELLIS_GATE_AXTOOL set' : 'not set' });
	});

	afterEach(function () {
		if (this.currentTest?.state === 'failed') {
			report(REPORT, { gate: 'failed', test: this.currentTest.title, error: String(this.currentTest.err ?? '') });
		}
	});

	after(async () => {
		try {
			const rec = await readGateRecord();
			fact('teardown', 'IPC seen', { open_url: rec.ipc.filter((c) => c === OPEN_URL).length, stubbed: (await stubSeen()).map((s) => s.cmd), fails, environments });
			// Back on the harness root for the specs that follow.
			if (fs.existsSync(startRoot)) await openFolder(startRoot);
		} catch (err) {
			report(REPORT, { gate: 'cleanup', error: String(err) });
		}
		await removeStub().catch(() => undefined);
		await restoreGateRecorder().catch(() => undefined);
		if (base) fs.rmSync(base, { recursive: true, force: true });
	});

	it('G1: File ▸ Open… on a document outside any repository (its folder shares the repository’s name as a prefix) keeps the raw URIs', async () => {
		const abs = path.join(outsideDir, OUTSIDE_DOC);
		const mark = await ipcMark();
		await queueDialogAnswer(abs);
		await emitMenu('menu_open_file');
		const root = await waitAnswered(mark, 'set_root', (c) => argOf(c, 'uri') === appUri(outsideDir));
		must('G1', 'File ▸ Open… switches the root to the document’s folder: set_root(file://<OUTSIDE>) is answered with the raw root URI', root !== null && root.ok && isRaw(bodyOf(root, 'root_uri'), outsideDir), {
			args: root?.args ?? null,
			root_uri: bodyOf(root, 'root_uri') ?? null,
		});
		const open = await waitAnswered(mark, 'open_document', (c) => argOf(c, 'uri') === appUri(abs));
		judge('G1', 'open_document is asked for the raw URI and answers it with the file’s content', open !== null && open.ok && isRaw(bodyOf(open, 'uri'), abs) && bodyOf(open, 'content') === contentOf(OUTSIDE_DOC), {
			args: open?.args ?? null,
			uri: bodyOf(open, 'uri') ?? null,
		});
		const active = await waitActive((c) => c?.kind === 'document' && c.uri === appUri(abs));
		must('G1', 'the tab in front holds the outside document by its raw URI', active?.kind === 'document' && isRaw(active.uri, abs), { active });
		const face = await waitFace(OUTSIDE_DOC);
		judge('G1', 'the face shows the outside document', (face ?? '').trim() === faceOf(OUTSIDE_DOC), { face });
	});

	it('G2: File ▸ Open Folder… on the repository — set_root and web_tab_repository answer the raw top; the outside document in front keeps Open File on Web greyed', async () => {
		const outsideUri = appUri(path.join(outsideDir, OUTSIDE_DOC));
		if ((await activeContent())?.uri !== outsideUri) environment('G2', 'G1 did not leave the outside document in front');
		const mark = await ipcMark();
		const root = await openFolder(repoTop);
		must('G2', 'step 1: set_root(file://<REPO>) is answered with root_uri = file://<REPO> (raw: # % space and Japanese as they are)', root !== null && root.ok && isRaw(bodyOf(root, 'root_uri'), repoTop), {
			args: root?.args ?? null,
			root_uri: bodyOf(root, 'root_uri') ?? null,
			expected: appUri(repoTop),
		});
		await waitForExplorerRow(appUri(path.join(repoTop, 'docs')), { timeout: 15_000 }).catch(async () => {
			fact('G2', 'the tree did not list docs/ in time', { rows: await explorerNames() });
		});

		// The page's own call (+page.svelte's $effect on windowState.root).
		const pageCall = await waitAnswered(mark, 'web_tab_repository', (c) => argOf(c, 'root') === appUri(repoTop));
		judge('G2', 'step 2: the page calls web_tab_repository with the raw root and Rust answers top = file://<REPO> raw, webUrl https://github.com/o/r, host github', pageCall !== null && pageCall.ok && isRaw(bodyOf(pageCall, 'top'), repoTop) && bodyOf(pageCall, 'webUrl') === 'https://github.com/o/r' && bodyOf(pageCall, 'host') === 'github', {
			args: pageCall?.args ?? null,
			body: pageCall?.body ?? null,
			expected_top: appUri(repoTop),
		});
		// The same command from the page, with the root and with a folder under it.
		const direct = await invokeFromPage<{ webUrl: string; host: string; top: string } | null>('web_tab_repository', { root: appUri(repoTop) });
		judge('G2', 'step 2: web_tab_repository(file://<REPO>) invoked from the page answers top = the raw root URI (the same string the page compares)', direct.ok && isRaw(direct.value?.top, repoTop), { direct });
		const fromDocs = await invokeFromPage<{ top: string } | null>('web_tab_repository', { root: appUri(path.join(repoTop, 'docs')) });
		judge('G2', 'step 2: web_tab_repository(file://<REPO>/docs) answers the same raw top', fromDocs.ok && isRaw(fromDocs.value?.top, repoTop), { fromDocs });

		// Comparison: the outside document is still in front (tabs survive a root change, 要件92 (aa)).
		const active = await activeContent();
		fact('G2', 'the tab in front after the root change', { active });
		if (active?.uri !== outsideUri) environment('G2', 'the outside document is no longer the tab in front after the root change', { active });
		const { last, all } = await lastReport(mark, true, false);
		judge('G2', 'step 3 (comparison): with the outside document in front the page reports open_repository_on_web = true and open_file_on_web = FALSE (OUTSIDE shares REPO’s name as a prefix but is not inside it)', last?.open_repository_on_web === true && last.open_file_on_web === false, {
			last,
			reports: all.length,
		});
		await judgeAx('G2', false);
	});

	it('G3: the tree click on docs ▸ a#b%c.md and docs ▸ メモ 1.md — the raw URI on every leg, and Open File on Web is enabled', async () => {
		if (!judged.has('G2')) environment('G3', 'G2 did not run');
		await gateOpenInRepo(DOC_A);
		await gateOpenInRepo(DOC_B);
	});

	it('G4: web_tab_local_file answers the raw URI, and Open File on Web → the Web tab’s Open Local File opens the same document', async () => {
		if (!judged.has('G3')) environment('G4', 'G3 did not run');
		const root = appUri(repoTop);

		// Step 4 directly: the command the strip calls, invoked from the page with the root and the page's URL.
		for (const [rel, page] of [
			[DOC_A, PAGE_A],
			[DOC_B, PAGE_B],
		] as const) {
			const r = await invokeFromPage<{ uri: string; isDir: boolean; version: string; notice: string | null } | null>('web_tab_local_file', { root, url: page });
			judge('G4', `step 4: web_tab_local_file(root, ${page}) answers uri = file://<REPO>/${rel} raw, isDir false, version main, no notice`, r.ok && isRaw(r.value?.uri, inRepo(rel)) && r.value?.isDir === false && r.value?.version === 'main' && r.value?.notice === null, {
				r,
				expected: appUri(inRepo(rel)),
			});
		}
		const dir = await invokeFromPage<{ uri: string; isDir: boolean } | null>('web_tab_local_file', { root, url: PAGE_DOCS });
		judge('G4', 'step 4: web_tab_local_file(root, the docs/ tree page) answers uri = file://<REPO>/docs raw, isDir true', dir.ok && isRaw(dir.value?.uri, path.join(repoTop, 'docs')) && dir.value?.isDir === true, { dir });

		// Step 4 through the page: a#b%c.md in front → File ▸ Open File on Web → the Web tab → Open Local File.
		const docUri = appUri(inRepo(DOC_A));
		const reopen = await openFromTree(DOC_A);
		const inFront = await waitActive((c) => c?.kind === 'document' && c.uri === docUri);
		if (!reopen || inFront?.uri !== docUri) environment('G4', 'a#b%c.md could not be put in front again', { inFront });

		const mark = await ipcMark();
		const seenBefore = (await stubSeen()).length;
		await emitMenu('menu_open_file_on_web');
		const pageUrl = await waitAnswered(mark, 'web_tab_page_url', (c) => argOf(c, 'uri') === docUri);
		const url = bodyOf(pageUrl, 'url');
		const tail = typeof url === 'string' && url.startsWith(PAGE_PREFIX) ? url.slice(PAGE_PREFIX.length) : null;
		let decoded: string | null = null;
		try {
			decoded = tail === null ? null : decodeURIComponent(tail);
		} catch {
			decoded = null;
		}
		must('G4', 'File ▸ Open File on Web: the page asks web_tab_page_url for the raw URI and gets the blob page whose path decodes to docs/a#b%c.md', pageUrl !== null && pageUrl.ok && isRaw(argOf(pageUrl, 'uri'), inRepo(DOC_A)) && decoded === DOC_A && !String(url).includes('#'), {
			args: pageUrl?.args ?? null,
			body: pageUrl?.body ?? null,
		});
		fact('G4', 'the page URL Rust built', { url, same_as_step4_url: url === PAGE_A });

		const webActive = await waitActive((c) => c?.kind === 'web' && c.url === url);
		const created = (await stubSeen()).slice(seenBefore).filter((s) => s.cmd === 'web_tab_create');
		must('G4', 'a Web tab is in front with that URL (its strip is shown; the child web view request was answered by the stub, nothing loaded)', webActive?.kind === 'web' && webActive.url === url && created.length >= 1 && (created[0]!.args as { url?: string } | null)?.url === url && (await browser.execute((s) => document.querySelector(s) !== null, OPEN_LOCAL_BUTTON)), {
			webActive,
			created: created.map((c) => c.args),
		});

		const local = await waitAnswered(mark, 'web_tab_local_file', (c) => argOf(c, 'url') === url);
		judge('G4', 'the Web tab itself calls web_tab_local_file with the raw root and the page URL, and Rust answers uri = the raw URI of a#b%c.md', local !== null && local.ok && argOf(local, 'root') === root && isRaw(bodyOf(local, 'uri'), inRepo(DOC_A)) && bodyOf(local, 'isDir') === false, {
			args: local?.args ?? null,
			body: local?.body ?? null,
		});

		const enabled = await browser
			.waitUntil(async () => browser.execute((s) => { const b = document.querySelector<HTMLButtonElement>(s); return !!b && !b.disabled; }, OPEN_LOCAL_BUTTON), { timeout: 10_000 })
			.then(() => true)
			.catch(() => false);
		must('G4', 'the strip’s Open Local File is enabled', enabled, {});

		const markOpen = await ipcMark();
		const reportMark = markOpen;
		await browser.execute((s) => document.querySelector<HTMLButtonElement>(s)?.click(), OPEN_LOCAL_BUTTON);
		const open = await waitAnswered(markOpen, 'open_document', (c) => argOf(c, 'uri') === docUri);
		judge('G4', 'Open Local File asks open_document for the raw URI (the uri web_tab_local_file answered) and gets the file’s content as on disk', open !== null && open.ok && isRaw(argOf(open, 'uri'), inRepo(DOC_A)) && bodyOf(open, 'content') === fs.readFileSync(inRepo(DOC_A), 'utf8'), {
			args: open?.args ?? null,
			uri: bodyOf(open, 'uri') ?? null,
		});
		const active = await waitActive((c) => c?.kind === 'document' && c.uri === docUri);
		judge('G4', 'a tab with a#b%c.md (raw URI) is in front after Open Local File', active?.kind === 'document' && isRaw(active.uri, inRepo(DOC_A)), { active });
		const face = await waitFace(DOC_A);
		judge('G4', 'its face shows the fixture’s paragraphs', (face ?? '').trim() === faceOf(DOC_A), { face, expected: faceOf(DOC_A) });
		const { last } = await lastReport(reportMark, true, true);
		judge('G4', 'the page reports open_file_on_web = TRUE for the document opened from the Web tab', last?.open_file_on_web === true, { last });

		const rec = await readGateRecord();
		judge('G4', 'nothing left the machine: no open_url, and web_tab_create never reached Rust (answered by the stub)', !rec.ipc.includes(OPEN_URL) && !rec.ipc.includes('web_tab_create'), {
			blocked_seen: rec.ipc.filter((c) => BLOCK.includes(c)),
		});
	});

	it('verdict: every judgement passed', () => {
		const never = GATES.filter((g) => !judged.has(g));
		report(REPORT, { gate: 'verdict', fails, environments, never_judged: never });
		if (fails.length || environments.length || never.length) {
			throw new Error(`issue917 gate: ${fails.length} failed, ${environments.length} stopped by the environment, never judged: ${never.join(', ') || 'none'}\n${fails.join('\n')}`);
		}
	});
});
