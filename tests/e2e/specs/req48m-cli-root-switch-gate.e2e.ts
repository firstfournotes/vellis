import { browser, expect } from '@wdio/globals';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	revertFace,
	appendToFace,
	assertIpcInterceptionWorks,
	clickExplorerRow,
	emitMenu,
	explorerHasRow,
	explorerNames,
	installGateRecorder,
	invokeFromPage,
	readGateRecord,
	report,
	restoreGateRecorder,
	shot,
	waitForAppMounted,
	waitForExplorerRow,
} from '../gate-helpers';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Requirement #48 追補m human gate (Issue #750, PR #755), driven on the webdriver
 * build (docs/requirements/req-48.md「追補m の人間ゲート」), as amended by requirement
 * #92 (aa):
 *
 *   `vellis -r <folder>` (the CLI's IPC `SwitchRoot`, what Claude Code's `/vellis`
 *   runs) switches the root of the window that received the request. The CLI is
 *   answered as soon as the URI and the listing check out (契約4) and does not
 *   wait for anything in the window.
 *
 * 要件92 第3段a で改めた(2026-11-30 由谷承認の全段の書き換え・(aa) 由谷の確定・契約18。
 * docs/requirements/req-92.md「(aa) 確定」と「実装の要点 ▸ 第3段a ▸ (aa) の範囲」): root の
 * 切り替えは、Open Folder…・File ▸ Open…・CLI(`vellis -r`)・Dashboard の Open… のどれでも、
 * **確認を出さずに**タブと未保存の編集を持ち越して root だけを切り替える。追補m の「未保存の
 * 編集があれば UI と同じ確認(Save / Don't Save / Cancel)を出し、答えどおりに動く」は、
 * この契約で成り立たなくなった(v0.7.7 のリリース前の e2e、run 47236416074 で m-1・m-2・m-3・
 * m-3b が「the window never asked about the unsaved edits」で赤になった)。
 *
 * 書き換えの内容(判断の記録・2026-12-04):
 *   - m-1(Cancel)・m-2(Don't Save)・m-3(Save)・m-3b(保存の失敗)は、もう出ない確認への
 *     答えの枝なので 4 つを 1 つ(新しい m-1)にまとめた: 未保存の編集があっても確認は出ず、
 *     root は切り替わり、タブと編集(dirty)は残り、ディスクは変わらず、CLI は終わる。
 *     保存は走らない(`save_document` が無い)ので「Save の枝」の期待(ディスクに書く・
 *     保存の失敗で止まる)は観点ごと消えた。
 *   - m-4(編集が無ければそのまま切り替わる・何も聞かない)は契約が変わらないので残した。
 *   - 確認の IPC(`plugin:dialog|message`)を答える stub は、台本ではなく**番人**として残した:
 *     確認が復活したら、その 1 枚を取り消しの札で答えて記録する(native のシートで run が
 *     止まらない)。root が切り替わらないこと・`asks` が空でないことが赤の理由として出る。
 *   - 契約4(CLI は確認を待たない)は確認が無くなったので「exit 0・5 秒以内」に縮む(m-4 と同じ)。
 *
 * The CLI is the real binary spawned with `['-r', dir]` (the harness's launch
 * wrapper passes explicit args through, as `single-instance-ipc.e2e.ts` relies
 * on).
 *
 * The request goes to the backend's *front* window (`WindowManager::active_label`,
 * the most recently focused). The harness starts a fresh app per spec file (CI
 * run 40350186306: one "WebDriver plugin initialized" per spec), so normally
 * this window is the only one; should another registered window exist (a
 * runner that reuses the app), `before()` destroys it (`plugin:window|destroy`,
 * permitted by capabilities/default.json) and records which, because the window
 * WebDriver drives never regains focus by itself.
 *
 * The current root is read from the app's own reload snapshot
 * (`sessionStorage['vellis.reload-state'].rootUri`, requirement #10) and
 * cross-checked against the Explorer's rows; the file is read from disk.
 *
 * 要件92 第2段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」): 契約18 の 1
 * — root を変えても開いているタブは閉じない(新しい root の外のファイルのタブもそのまま表示する)。
 */

const fixtureBase = path.join(__dirname, '..', 'fixtures');
const startRoot = path.join(fixtureBase, 'start-root');
const gateDir = path.join(startRoot, 'req48m-gate');
const editFile = path.join(gateDir, 'edit-me.txt');
const REPORT = 'req48m-report.jsonl';
const RELOAD_STATE_KEY = 'vellis.reload-state';

const ORIGINAL = 'The original text.\nSecond line, unchanged on disk: nothing saves it behind a root switch.\n';
const EDIT = 'An edit the gate check typed and did not save.\n';

/** The IPC command plugin-dialog's `message()` (and `ask()`) invoke — the only shape the unsaved confirmation has. */
const DIALOG_MESSAGE_IPC = 'plugin:dialog|message';

const binary =
	process.env.VELLIS_E2E_BINARY ??
	path.resolve(__dirname, '..', '..', '..', 'src-tauri', 'target', 'debug', 'vellis');

const uri = (p: string) => `file://${p}`;

/**
 * The CLI canonicalizes the path it is given (`resolve_path_to_uri`), so a
 * `vellis -r` to a folder under `$TMPDIR` (`/var/…`) ends on `/private/var/…`.
 * Every URI the spec expects after a CLI switch is built from the real path.
 */
const realUri = (p: string) => uri(fs.realpathSync(p));
const START_ROOT_URIS = new Set([uri(startRoot), realUri(startRoot)]);
const isStartRoot = (root: string | null) => root !== null && START_ROOT_URIS.has(root);

/** Created in `before()` as a real (symlink-free) path. */
let otherDir = '';

interface WindowSnapshot {
	label: string;
	root: string | null;
	initialPath: string | null;
	showMarks: boolean;
}

/** One `plugin:dialog|message` the page asked (none is expected since 要件92 (aa)). */
interface AskSeen {
	message: string;
	title: string | null;
	buttons: unknown;
	/** The label the sentinel answered with — always the dialog's own cancel label. */
	answer: string;
}

/** Sentinel state kept on the page. */
interface AskStubState {
	previousFetch: typeof window.fetch;
	seen: AskSeen[];
}

/**
 * Run `vellis -r <dir>` as the CLI does and wait for it to exit (bounded).
 *
 * Guard: the CLI finds the running instance through `$XDG_RUNTIME_DIR/vellis.sock`
 * and falls back to `/tmp/vellis-$UID.sock` — the founder's own Vellis — when
 * the variable is unset (`src-tauri/src/ipc/server.rs`). `scripts/e2e.sh`
 * exports a fresh `mktemp -d …/vellis-e2e-XXXXXX` for wdio and the app alike,
 * so the request must never be sent without it.
 */
async function cliSwitchRoot(dir: string): Promise<{ code: number; durationMs: number }> {
	const runtimeDir = process.env.XDG_RUNTIME_DIR ?? '';
	if (!runtimeDir || !path.basename(runtimeDir).startsWith('vellis-e2e-')) {
		throw new Error(
			`refusing to run vellis -r: XDG_RUNTIME_DIR is ${JSON.stringify(runtimeDir)}, not the harness's vellis-e2e-* dir (the CLI would reach the user's own Vellis socket)`,
		);
	}
	const t0 = Date.now();
	const child = spawn(binary, ['-r', dir], {
		stdio: 'ignore',
		env: { ...process.env, RUST_LOG: 'warn' },
	});
	return new Promise((resolve, reject) => {
		const cap = setTimeout(() => {
			if (!child.killed) {
				child.kill('SIGKILL');
				reject(new Error('vellis -r did not exit within 10s (契約4: the CLI must not wait for the window)'));
			}
		}, 10_000);
		child.once('exit', (code) => {
			clearTimeout(cap);
			resolve({ code: code ?? -1, durationMs: Date.now() - t0 });
		});
		child.once('error', (err) => {
			clearTimeout(cap);
			reject(err);
		});
	});
}

/**
 * Start every test with empty recorder logs — both the IPC names and the
 * dialogs (gate-helpers only offers `clearIpcLog`; `dialogs` kept m-3b's
 * "Could not save" notice into m-4 in CI run 40358624199). Each test then
 * judges only what it raised itself, whatever the order.
 */
async function clearGateLogs(): Promise<void> {
	await browser.execute(() => {
		const r = (window as unknown as { __gate?: { ipc: string[]; dialogs: string[] } }).__gate;
		if (!r) throw new Error('gate recorder is not installed');
		r.ipc = [];
		r.dialogs = [];
	});
}

/** Current root as the app's reload snapshot records it (null before the first save). */
async function snapshotRoot(): Promise<string | null> {
	return browser.execute((key) => {
		try {
			const raw = sessionStorage.getItem(key);
			if (raw === null) return null;
			const parsed = JSON.parse(raw) as { rootUri?: unknown };
			return typeof parsed.rootUri === 'string' ? parsed.rootUri : null;
		} catch {
			return null;
		}
	}, RELOAD_STATE_KEY);
}

/** Top-level Explorer row URIs; all of them sit directly under the current root. */
async function rowUris(): Promise<string[]> {
	return browser.execute(() =>
		Array.from(document.querySelectorAll<HTMLElement>('.explorer-item')).map((r) => r.title),
	);
}

async function waitForRoot(expected: string | ((root: string | null) => boolean), timeoutMsg: string): Promise<void> {
	const matches = typeof expected === 'string' ? (root: string | null) => root === expected : expected;
	await browser.waitUntil(async () => matches(await snapshotRoot()), {
		timeout: 15_000,
		timeoutMsg: `${timeoutMsg} (snapshot root: ${await snapshotRoot()}, rows: ${JSON.stringify(await explorerNames())}, asks: ${JSON.stringify(await readAskStub())})`,
	});
}

interface EditorView {
	editing: boolean;
	text: string | null;
	doneButton: boolean;
	emptyState: boolean;
}

/** 要件74 2-5: the editor is the view (a CodeMirror face). `editing` = the face is dirty (unsaved badge); `text` = the face's lines. */
async function editorView(): Promise<EditorView> {
	return browser.execute(() => {
		const content = document.querySelector('article.viewer [data-testid="code-editor"] .cm-content');
		return {
			editing: document.querySelector('article.viewer [data-testid="unsaved-badge"]') !== null,
			text: content ? Array.from(content.querySelectorAll('.cm-line')).map((l) => l.textContent ?? '').join('\n') : null,
			doneButton: document.querySelector('[data-testid="edit-done"]') !== null,
			emptyState: document.querySelector('.empty-state') !== null,
		};
	});
}

/**
 * Sentinel for the unsaved confirmation. Since 要件92 (aa) a root switch asks
 * nothing, so no `plugin:dialog|message` is expected while this is installed.
 * Should one come anyway (the confirmation came back), it is answered from the
 * page with the dialog's own cancel label — never a proceeding one — and kept
 * with its message / title / buttons, so the run does not hang on a native
 * sheet and the assertion on `asks` names what was asked. Layered on the gate
 * recorder's fetch wrapper so the call is still in its IPC log too.
 */
async function installAskStub(): Promise<void> {
	await browser.execute((messageIpc) => {
		const w = window as unknown as { __req48mAsk?: AskStubState };
		if (w.__req48mAsk) throw new Error('ask stub is already installed');
		const previousFetch = window.fetch;
		const stub: AskStubState = { previousFetch, seen: [] };
		w.__req48mAsk = stub;
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const prefix = 'ipc://localhost/';
			if (url.startsWith(prefix)) {
				const cmd = decodeURIComponent(url.slice(prefix.length).split('?')[0] ?? '');
				if (cmd === messageIpc) {
					let args: { message?: unknown; title?: unknown; buttons?: unknown } = {};
					try {
						args = typeof init?.body === 'string' ? (JSON.parse(init.body) as typeof args) : {};
					} catch {
						args = {};
					}
					const buttons = args.buttons as
						| { OkCancelCustom?: [string, string]; YesNoCancelCustom?: [string, string, string] }
						| undefined;
					const answer = buttons?.YesNoCancelCustom
						? buttons.YesNoCancelCustom[2]
						: buttons?.OkCancelCustom
							? buttons.OkCancelCustom[1]
							: 'Cancel';
					stub.seen.push({
						message: String(args.message ?? ''),
						title: typeof args.title === 'string' ? args.title : null,
						buttons: args.buttons ?? null,
						answer,
					});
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
	}, DIALOG_MESSAGE_IPC);
}

async function readAskStub(): Promise<AskSeen[]> {
	return browser.execute(() => {
		const w = window as unknown as { __req48mAsk?: AskStubState };
		return JSON.parse(JSON.stringify(w.__req48mAsk?.seen ?? [])) as AskSeen[];
	});
}

async function removeAskStub(): Promise<AskSeen[]> {
	return browser.execute(() => {
		const w = window as unknown as { __req48mAsk?: AskStubState };
		const stub = w.__req48mAsk;
		if (!stub) return [];
		window.fetch = stub.previousFetch;
		delete w.__req48mAsk;
		return JSON.parse(JSON.stringify(stub.seen)) as AskSeen[];
	});
}

async function listBackendWindows(): Promise<WindowSnapshot[]> {
	const r = await invokeFromPage<WindowSnapshot[]>('__test_list_windows');
	if (!r.ok) throw new Error(`__test_list_windows failed: ${r.error}`);
	return r.value ?? [];
}

async function ownLabel(): Promise<string> {
	return browser.execute(
		() =>
			(window as unknown as { __TAURI_INTERNALS__: { metadata: { currentWindow: { label: string } } } })
				.__TAURI_INTERNALS__.metadata.currentWindow.label,
	);
}

/**
 * The CLI request is sent to the backend's front window. Windows earlier specs
 * opened through IPC are still registered and were focused last, so close them
 * and wait until this window is the only one registered.
 */
async function makeThisTheOnlyWindow(): Promise<{ own: string; destroyed: string[]; failed: string[] }> {
	const own = await ownLabel();
	const destroyed: string[] = [];
	const failed: string[] = [];
	for (const w of await listBackendWindows()) {
		if (w.label === own) continue;
		const r = await invokeFromPage<void>('plugin:window|destroy', { label: w.label });
		if (r.ok) destroyed.push(w.label);
		else failed.push(`${w.label}: ${r.error}`);
	}
	if (destroyed.length > 0) {
		await browser.waitUntil(
			async () => (await listBackendWindows()).every((w) => w.label === own),
			{ timeout: 10_000, timeoutMsg: 'destroyed windows did not leave the WindowManager' },
		);
	}
	return { own, destroyed, failed };
}

/** Expand `req48m-gate/` if its rows are not shown (a root switch collapses the tree). */
async function ensureGateDirExpanded(): Promise<void> {
	if (await explorerHasRow(uri(editFile))) return;
	await waitForExplorerRow(uri(gateDir), { timeout: 20_000, nudgeDir: startRoot, nudgePrefix: 'req48m' });
	await clickExplorerRow(uri(gateDir));
	await waitForExplorerRow(uri(editFile), { timeout: 15_000 });
}

/** Open edit-me.txt from the tree (the face is the editor from the start), append EDIT (unsaved). 要件74 2-5: no Edit ▸ Edit. */
async function openFileAndEdit(): Promise<void> {
	await ensureGateDirExpanded();
	await clickExplorerRow(uri(editFile));
	await browser.waitUntil(
		async () => {
			const v = await editorView();
			return !v.editing && v.text === ORIGINAL;
		},
		{ timeout: 15_000, timeoutMsg: 'edit-me.txt did not open in the CodeMirror face' },
	);
	expect(await appendToFace(EDIT)).toBe(true);
	await browser.waitUntil(async () => (await editorView()).editing, {
		timeout: 5_000,
		timeoutMsg: 'the appended text did not make the face dirty (no unsaved badge)',
	});
	const v = await editorView();
	expect(v.editing).toBe(true);
	expect(v.text).toBe(ORIGINAL + EDIT);
}

/** Open edit-me.txt in the plain view only (no editor, nothing dirty). */
async function openFileForViewing(): Promise<void> {
	await ensureGateDirExpanded();
	await clickExplorerRow(uri(editFile));
	await browser.waitUntil(
		async () => {
			const v = await editorView();
			return !v.editing && v.text === fs.readFileSync(editFile, 'utf8');
		},
		{ timeout: 15_000, timeoutMsg: 'edit-me.txt did not open in the CodeMirror face' },
	);
}

/**
 * 要件74 2-5: nothing to leave — the face is the view. Put the text back to what is on disk so the
 * face is not dirty (the badge goes); no dialog is involved. Works on whichever root the window is
 * on: the tab stays open across a switch (契約18) and the face is addressed by the file's URI.
 */
async function revertEditAndLeaveEditor(): Promise<void> {
	const v = await editorView();
	if (!v.editing) return;
	await revertFace(fs.readFileSync(editFile, 'utf8'));
}

/** Back on start-root through the same CLI (immediate: nothing is asked), for the next test / spec. */
async function restoreStartRoot(): Promise<void> {
	if (isStartRoot(await snapshotRoot())) return;
	const r = await cliSwitchRoot(startRoot);
	report(REPORT, { gate: '48m-restore-root', cli: r });
	await waitForRoot(isStartRoot, 'vellis -r start-root did not bring the window back');
}

/**
 * Cleanup fallback when the CLI route itself is what failed: File > Open Folder…
 * with the folder dialog (`plugin:dialog|open`) answered from the page, so the
 * specs after this one still start on start-root.
 */
async function restoreStartRootViaOpenFolder(): Promise<void> {
	await browser.execute((answer) => {
		const previousFetch = window.fetch;
		const w = window as unknown as { __req48mOpen?: typeof window.fetch };
		w.__req48mOpen = previousFetch;
		window.fetch = function (this: typeof window, input: RequestInfo | URL, init?: RequestInit) {
			const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
			const prefix = 'ipc://localhost/';
			if (url.startsWith(prefix) && decodeURIComponent(url.slice(prefix.length).split('?')[0] ?? '') === 'plugin:dialog|open') {
				return Promise.resolve(
					new Response(JSON.stringify(answer), {
						status: 200,
						headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' },
					}),
				);
			}
			return previousFetch.call(this, input, init);
		} as typeof window.fetch;
	}, startRoot);
	try {
		await emitMenu('menu_open_folder');
		await waitForRoot(isStartRoot, 'Open Folder… fallback did not bring the window back to start-root');
	} finally {
		await browser.execute(() => {
			const w = window as unknown as { __req48mOpen?: typeof window.fetch };
			if (w.__req48mOpen) {
				window.fetch = w.__req48mOpen;
				delete w.__req48mOpen;
			}
		});
	}
}

describe('Requirement #48 追補m human gate, as amended by requirement #92 (aa) (vellis -r switches the root without asking; tabs and unsaved edits are carried over)', () => {
	before(async () => {
		await waitForAppMounted();
		await installGateRecorder();
		await assertIpcInterceptionWorks();
		await browser.waitUntil(
			async () => browser.execute(() => document.querySelectorAll('.explorer-item').length > 0),
			{ timeout: 30_000, timeoutMsg: 'explorer never showed the initial listing' },
		);
		const windows = await makeThisTheOnlyWindow();
		report(REPORT, { gate: '48m-setup-windows', ...windows });
		expect(windows.failed).toEqual([]);

		fs.rmSync(gateDir, { recursive: true, force: true });
		fs.mkdirSync(gateDir, { recursive: true });
		fs.writeFileSync(editFile, ORIGINAL);
		otherDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vellis-req48m-')));
		fs.writeFileSync(path.join(otherDir, 'other-root.md'), '# Other root\n\nThe folder `vellis -r` points at.\n');
		await ensureGateDirExpanded();
	});

	/**
	 * Every test ends on start-root with no stub, no dirty face and the fixture file
	 * back to ORIGINAL — also when an assertion failed half-way, so one failure
	 * cannot cascade into the next test (CI run 40350186306: m-2's failure left
	 * the window on the other root and m-3 / m-4 could not even start).
	 *
	 * Order matters: the face is reverted first (the tab is still open after a switch,
	 * 契約18), then the root; the CLI route asks nothing either way ((aa)).
	 */
	afterEach(async () => {
		const problems: Record<string, string> = {};
		try {
			await removeAskStub();
		} catch (err) {
			problems.removeAskStub = String(err);
		}
		try {
			await revertEditAndLeaveEditor();
		} catch (err) {
			problems.leaveEditor = String(err);
		}
		try {
			await restoreStartRoot();
		} catch (err) {
			problems.restoreViaCli = String(err);
			try {
				await restoreStartRootViaOpenFolder();
			} catch (err2) {
				problems.restoreViaOpenFolder = String(err2);
			}
		}
		if (fs.existsSync(gateDir) && fs.readFileSync(editFile, 'utf8') !== ORIGINAL) fs.writeFileSync(editFile, ORIGINAL);
		if (Object.keys(problems).length > 0) report(REPORT, { gate: '48m-after-each', ...problems });
	});

	after(async () => {
		await restoreGateRecorder();
		fs.rmSync(gateDir, { recursive: true, force: true });
		if (otherDir) fs.rmSync(otherDir, { recursive: true, force: true });
		for (const name of fs.readdirSync(startRoot)) {
			if (name.startsWith('req48m-')) fs.rmSync(path.join(startRoot, name), { recursive: true, force: true });
		}
	});

	/**
	 * 要件92 (aa)・契約18: with unsaved edits in the window, `vellis -r` asks nothing —
	 * the root switches, the tab stays open with its edit still unsaved (the face is
	 * dirty and shows ORIGINAL + EDIT), nothing is written to disk, and the CLI has
	 * exited with 0. Replaces the former m-1 (Cancel) / m-2 (Don't Save) / m-3 (Save) /
	 * m-3b (failing Save): those were answers to a confirmation that no longer exists.
	 */
	it('gate m-1: with unsaved edits the root switches without asking; the tab and its unsaved edit are carried over; the disk is unchanged; the CLI exited', async () => {
		await openFileAndEdit();
		await clearGateLogs();
		// Sentinel: a confirmation that wrongly appears is answered Cancel, recorded,
		// and the root stays — which the assertions below turn into a failure.
		await installAskStub();
		try {
			const cli = await cliSwitchRoot(otherDir);
			await waitForRoot(uri(otherDir), 'the root did not switch with unsaved edits in the window (要件92 (aa): no confirmation, the edit is carried over)');
			await waitForExplorerRow(uri(path.join(otherDir, 'other-root.md')), { timeout: 15_000 });
			// Give a late confirmation or a late save time to show before judging.
			await browser.pause(1_500);
			const asks = await readAskStub();
			const rec = await readGateRecord();
			const view = await editorView();
			const root = await snapshotRoot();
			const onDisk = fs.readFileSync(editFile, 'utf8');
			await shot('req48m-gate1-switched-with-edits');
			report(REPORT, {
				gate: '48m-1-switch-with-edits',
				cli,
				asks,
				ipc: rec.ipc,
				dialogs: rec.dialogs,
				root,
				editing: view.editing,
				textKept: view.text === ORIGINAL + EDIT,
				emptyState: view.emptyState,
				onDiskUnchanged: onDisk === ORIGINAL,
			});

			// 契約4: the CLI is answered once the URI and the listing check out; nothing
			// in the window holds it up.
			expect(cli.code).toBe(0);
			expect(cli.durationMs).toBeLessThan(5_000);
			// (aa): no confirmation of any kind — neither through plugin-dialog (the
			// sentinel saw nothing, the IPC log has no `plugin:dialog|message`) nor
			// through window.alert / confirm (the recorder's `dialogs`).
			expect(asks).toEqual([]);
			expect(rec.ipc.filter((c) => c === DIALOG_MESSAGE_IPC)).toEqual([]);
			expect(rec.dialogs).toEqual([]);
			// The switch went through the CLI's own command, and nothing was saved behind it.
			expect(rec.ipc).toContain('switch_root_confirmed');
			expect(rec.ipc).not.toContain('save_document');
			// The root is the other folder (snapshot and tree agree).
			expect(root).toBe(uri(otherDir));
			expect((await rowUris()).every((u) => u.startsWith(`${uri(otherDir)}/`))).toBe(true);
			// 契約18: the tab is still open, the face is still dirty and still shows the edit
			// (the file is now outside the root; it is held by URI).
			expect(view.emptyState).toBe(false);
			expect(view.editing).toBe(true);
			expect(view.text).toBe(ORIGINAL + EDIT); // 追補r: + sentinel
			// The disk is untouched: nothing saved, nothing dropped.
			expect(onDisk).toBe(ORIGINAL);
		} finally {
			await removeAskStub();
		}
		// The edit is still there to be reverted by hand (no dialog on the way); the
		// disk is what it was.
		await revertEditAndLeaveEditor();
		expect((await editorView()).editing).toBe(false);
		expect(fs.readFileSync(editFile, 'utf8')).toBe(ORIGINAL);
		// afterEach brings the window back to start-root.
	});

	it('gate m-4: without unsaved edits the root switches at once and nothing is asked', async () => {
		await openFileForViewing();
		await clearGateLogs();
		// Sentinel: if an ask wrongly appears it is answered Cancel, recorded,
		// and the root stays — which the assertions below turn into a failure.
		await installAskStub();
		try {
			const cli = await cliSwitchRoot(otherDir);
			await waitForRoot(uri(otherDir), 'the root did not switch without edits');
			await waitForExplorerRow(uri(path.join(otherDir, 'other-root.md')), { timeout: 15_000 });
			const asks = await readAskStub();
			const rec = await readGateRecord();
			const view = await editorView();
			await shot('req48m-gate4-no-edits');
			report(REPORT, { gate: '48m-4-no-edits', cli, asks, ipc: rec.ipc, dialogs: rec.dialogs, root: await snapshotRoot(), emptyState: view.emptyState, text: view.text });

			expect(cli.code).toBe(0);
			expect(cli.durationMs).toBeLessThan(5_000);
			expect(asks).toEqual([]);
			expect(rec.ipc.filter((c) => c === DIALOG_MESSAGE_IPC)).toEqual([]);
			expect(rec.ipc).toContain('switch_root_confirmed');
			expect(rec.ipc).not.toContain('save_document');
			// 要件92 第2段で改めた(2026-11-30 由谷承認・契約18 の 1): the tab stays open across the switch, unchanged.
			expect(view.editing).toBe(false);
			expect(view.emptyState).toBe(false);
			expect(view.text).toBe(ORIGINAL);
			expect((await rowUris()).every((u) => u.startsWith(`${uri(otherDir)}/`))).toBe(true);
			expect(rec.dialogs).toEqual([]);
			expect(fs.readFileSync(editFile, 'utf8')).toBe(ORIGINAL);
		} finally {
			await removeAskStub();
		}
	});
});
