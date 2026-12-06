/**
 * 要件92 (aa) の範囲の確定(docs/requirements/req-92.md「### (aa) の範囲の確定(2026-12-04 由谷・Dashboard の履歴の行)」・案A)
 * — Dashboard から開くときも未保存の確認を出さず、タブと未保存の編集を持ち越して root(と文書)だけ切り替える。
 *
 * 対象は `Dashboard.svelte` の `openTarget` の経路=履歴(Recent Folders)の行・Bookmark のタイル・Recently Modified の行・
 * 右クリックの Open。Open Folder…・File ▸ Open…・CLI・Explorer の ↑(第3段a の (aa)・契約18)と同じ契約にそろえる。
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - 未保存の編集(`windowState.dirty`=面の dirty・`windowState.drafts` の下書き)があっても、`openTarget` は
 *   **確認を呼ばない**: 注入した `confirmDiscard` も、省略時の `$lib/edit-guard` の `confirmDiscardEdits`(=`plugin-dialog`
 *   の `message`)も 0 回。`set_root`(root が替わるとき)→ `openForDisplay`(文書があるとき)→ `onOpened(root, doc)` へ進む
 * - 未保存の編集を捨てない: Dashboard は面(`windowState.fileEditor`)にも下書き(`windowState.drafts`)にも触らない
 *   (`dirty` は true のまま・面の文字列は編集のまま・下書きはそのまま)。持ち越しの本体はページの `applyRoot`(編集を畳まない)
 * - 変えないもの: 「何も変わらないなら戻るだけ」(同じ root のフォルダ・今の文書 → `onOpened(null, null)`)と、開くのに失敗した
 *   ときの振る舞い(`set_root` の reject → `[role="alert"]`・`onOpened` なし。root を替えた後の文書の reject → `onOpened(root, null)`
 *   と alert)はそのまま
 * - `confirmDiscard` prop を残すか消すかは implementer の判断。このテストは「呼ばれない」ことだけを見る(prop を渡すテストは
 *   `as unknown as DashboardProps` で型を緩め、prop が消えても型検査が通るようにしてある)
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - 「編集が捨てられない」は、Dashboard の単位では「面と下書きに触らない」としか表せない(タブと編集の持ち越しの本体は
 *   `windowState.applyRoot` と `group-tree.page-wiring.acceptance` の (aa) の節が見る)。ここでは面の dirty・面の文字列・
 *   下書きの 3 つが開く前後で同じことを見る(推奨)。代案=ページを丸ごとマウントして applyRoot まで通す(重い・既存の
 *   page-wiring は字面の走査の家風なので合わない)
 * - 省略時の経路は `$lib/edit-guard` を**モックせず本物**にし、`plugin-dialog` の `message` を「Cancel(進まない答え)」で
 *   記録する番人にした(req48m の e2e と同じ)。今の実装では message が 1 回呼ばれて Cancel → 何も開かない=赤。
 *   改めた実装では message 0 回・set_root 1 回=緑
 *
 * ## スタブの設計(Dashboard.wiring.test.ts と同じ)
 * - $lib/ipc の invoke: command 名で応答。$lib/events の listen: handler を記録。@tauri-apps/plugin-dialog: open は null・
 *   message は 'Cancel' を返して記録。`alert` は `vi.stubGlobal`
 * - 面は FindInFolder.wiring.test.ts の `fakeFace`(FileEditorHandle の最小の実装)を `windowState.fileEditor` に置く
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	// 番人: 本物の confirmDiscardEdits がここに来たら「Cancel」(進まない答え)を返して記録する。(aa) では 0 回のはず。
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import { listen } from '$lib/events';
import { message } from '@tauri-apps/plugin-dialog';
import { contentHash } from '$lib/document-edit';
import type { Bookmark } from '$lib/bookmarks';
import type { FileEditorHandle } from '../editor/file-editor';
import Dashboard from './Dashboard.svelte';
import { windowState, type DocumentDraft, type DocumentPayload } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);
const messageMock = vi.mocked(message);

type Handler = (e: { payload: unknown }) => void;
const handlers: Record<string, Handler[]> = {};
let storeHandlers: Handler[] | null = null;

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const AURORA = 'file:///Users/x/aurora';
const OTHER = 'file:///Users/x/other';
const BETA = 'file:///Users/x/beta';
const PLAN = 'file:///Users/x/aurora/plan.md';
/** 未保存の編集がある文書(今の root=OTHER の下)。 */
const EDITING = 'file:///Users/x/other/notes.txt';
const ORIGINAL = 'first line\nsecond line\n';
const EDITED = 'first line edited\nsecond line\n';
const HISTORY: string[] = [OTHER, AURORA, BETA];
const BOOKMARKS: Bookmark[] = [
	{ uri: AURORA, kind: 'folder' },
	{ uri: PLAN, kind: 'file' },
];

type ModifiedFile = { uri: string; folder: string; modified: number };
type Scan = { generation: number; files: ModifiedFile[]; folders: number; truncated: boolean };
const F_BETA: ModifiedFile = { uri: `${BETA}/b1.md`, folder: BETA, modified: 1_700_000_300_000 };

type RootPayload = { root_uri: string; entries: unknown[]; document_retained: boolean };

let history: string[] = [];
let setRootResponse: ((uri: string) => RootPayload) | Error = (uri) => ({ root_uri: uri, entries: [], document_retained: false });
let openDocResponse: ((uri: string) => DocumentPayload) | Error = (uri) => ({ uri, content: '# doc\n', modified: 1 });

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'set_root': {
				if (setRootResponse instanceof Error) throw setRootResponse;
				return setRootResponse(String(args?.uri));
			}
			case 'open_document':
			case 'open_binary_document': {
				if (openDocResponse instanceof Error) throw openDocResponse;
				return openDocResponse(String(args?.uri));
			}
			case 'list_history':
				return history;
			case 'list_bookmarks':
				return BOOKMARKS;
			case 'list_missing_paths':
				return [];
			case 'scan_recently_modified': {
				const generation = Number(args?.generation);
				return { generation, files: [F_BETA], folders: 3, truncated: false } satisfies Scan;
			}
			case 'add_bookmark':
			case 'remove_bookmark':
			case 'move_bookmark':
				return bookmarks.list;
			case 'save_document':
				return null;
			default:
				return null;
		}
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const argsOf = (cmd: string) => callsOf(cmd).map((c) => c[1] as Record<string, unknown> | undefined);
const commandSequence = (...names: string[]) => invokeMock.mock.calls.map((c) => c[0]).filter((n) => names.includes(n));

const alertMock = vi.fn((_message?: unknown) => {});
const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
	await tick();
}

function emit(event: string, payload: unknown) {
	const hs = handlers[event] ?? [];
	expect(hs.length, `someone subscribed to ${event}`).toBeGreaterThan(0);
	for (const h of hs) h({ payload });
}

// --- 面(FileEditorHandle の最小の実装=FindInFolder.wiring.test.ts の fakeFace) ------------

type FakeFace = FileEditorHandle & { setText(next: string): void };

function fakeFace(uri: string, base: string): FakeFace {
	let current = base;
	let savedBase = base;
	return {
		kind: 'text',
		uri,
		readOnly: false,
		get dirty() {
			return current !== savedBase;
		},
		conflict: false,
		notice: null,
		text: () => current,
		expectedHash: () => contentHash(savedBase),
		markSaved(text: string) {
			savedBase = text;
			current = text;
		},
		applyFileChanged: () => 'apply',
		keepMyEdits() {},
		useFileOnDisk() {},
		showSaveConflict() {},
		reset(content: string) {
			current = content;
			savedBase = content;
		},
		preparePrint: async () => undefined,
		setText(next: string) {
			current = next;
		},
	};
}

/** EDITING を今の文書にし、面に未保存の編集を載せる(ページの表のタブの面と同じ置き方)。 */
function makeDirtyFace(): FakeFace {
	windowState.currentDocument = { uri: EDITING, content: ORIGINAL, modified: 1 };
	const face = fakeFace(EDITING, ORIGINAL);
	windowState.fileEditor = face;
	face.setText(EDITED);
	expect(windowState.dirty, 'the fixture face is dirty').toBe(true);
	return face;
}

// --- マウント ----------------------------------------------------------------------------

type DashboardProps = ComponentProps<typeof Dashboard>;

async function mountDashboard(extra: Record<string, unknown> = {}) {
	const onPickFolder = vi.fn();
	const onClose = vi.fn();
	const onOpened = vi.fn((_root: RootPayload | null, _doc: DocumentPayload | null) => {});
	/** 注入の確認。呼ばれたら false(進まない答え)=呼ばれたことが赤の理由として見える。 */
	const confirmDiscard = vi.fn(async () => false);
	const props = {
		error: null,
		currentRoot: OTHER,
		confirmDiscard,
		onOpened,
		onClose,
		onPickFolder,
		...extra,
	};
	// prop が残っていても消えていても型検査が通るよう、型は緩める((aa): テストは「呼ばれない」ことだけを見る)。
	const result = render(Dashboard, { props: props as unknown as DashboardProps });
	await settle();
	await settle();
	invokeMock.mockClear();
	return { ...result, onPickFolder, onClose, onOpened, confirmDiscard };
}

const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('.bookmark-tile')];
const tileOf = (uri: string) => {
	const found = tiles().filter((t) => t.title === uri);
	expect(found, `exactly one tile with title === ${uri}`).toHaveLength(1);
	return found[0]!;
};
const recentRows = () => [...document.querySelectorAll<HTMLButtonElement>('.recent-folder')];
const recentRowOf = (uri: string) => {
	const found = recentRows().filter((r) => r.title === uri);
	expect(found, `exactly one recent row with title === ${uri}`).toHaveLength(1);
	return found[0]!;
};
const modifiedRows = () => [...document.querySelectorAll<HTMLButtonElement>('.modified-row')];

async function rightClick(target: Element) {
	await fireEvent.contextMenu(target, { clientX: 20, clientY: 20 });
	await tick();
}
const menuItem = (name: string) => screen.getByRole('menuitem', { name }) as HTMLButtonElement;
async function clickItem(name: string) {
	await fireEvent.click(menuItem(name));
	await settle();
}

/** 開く前後で同じであるべきもの: 面の dirty・面の文字列・下書き。 */
function expectEditsKept(face: FakeFace, drafts: Record<string, DocumentDraft>) {
	expect(windowState.fileEditor, 'the face is still in place').toBe(face);
	expect(windowState.dirty, 'the face is still dirty').toBe(true);
	expect(face.text(), 'the face still shows the edit').toBe(EDITED);
	expect(windowState.drafts, 'the drafts are untouched').toEqual(drafts);
	expect(callsOf('save_document'), 'nothing was saved behind the back').toHaveLength(0);
}

beforeEach(async () => {
	for (const k of Object.keys(handlers)) delete handlers[k];
	listenMock.mockImplementation(async (event, handler) => {
		(handlers[event] ??= []).push(handler as Handler);
		return () => {};
	});
	history = [...HISTORY];
	setRootResponse = (uri) => ({ root_uri: uri, entries: [], document_retained: false });
	openDocResponse = (uri) => ({ uri, content: '# doc\n', modified: 1 });
	installInvoke();
	alertMock.mockClear();
	vi.stubGlobal('alert', alertMock);
	messageMock.mockClear();
	windowState.version = '1.2.3';
	windowState.currentDocument = null;
	windowState.fileEditor = null;
	windowState.drafts = {};
	await bookmarks.init();
	storeHandlers ??= [...(handlers['bookmarks_changed'] ?? [])];
	handlers['bookmarks_changed'] = [...storeHandlers];
	emit('bookmarks_changed', BOOKMARKS);
	await tick();
	invokeMock.mockClear();
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	windowState.fileEditor = null;
	windowState.currentDocument = null;
	windowState.drafts = {};
});

// ---------------------------------------------------------------------------
// (aa) 確認を出さずに開く(注入した confirmDiscard は 0 回)
// ---------------------------------------------------------------------------

describe('要件92 (aa) の範囲(案A): 未保存の編集があっても Dashboard から開くとき確認を出さない', () => {
	it('履歴の行(フォルダ)・面が dirty → confirmDiscard 0 回・set_root(その URI) 1 回・onOpened(root, null) 1 回。面の dirty と文字列・下書きはそのまま', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(recentRowOf(BETA));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: BETA }]);
		expect(callsOf('open_document')).toHaveLength(0);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[0]).toMatchObject({ root_uri: BETA });
		expect(onOpened.mock.calls[0]?.[1]).toBeNull();
		expect(document.querySelector('[role="alert"]')).toBeNull();
		expect(alertMock).not.toHaveBeenCalled();
		expectEditsKept(face, {});
	});

	it('Bookmark のファイル(今の root の外)・面が dirty → confirmDiscard 0 回・set_root(親) → open_document(そのファイル) → onOpened(root, doc)。編集はそのまま', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(tileOf(PLAN));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(argsOf('open_document')).toEqual([{ uri: PLAN }]);
		expect(commandSequence('set_root', 'open_document')).toEqual(['set_root', 'open_document']);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[0]).toMatchObject({ root_uri: AURORA });
		expect(onOpened.mock.calls[0]?.[1]).toMatchObject({ uri: PLAN });
		expectEditsKept(face, {});
	});

	it('Bookmark のファイル(今の root の下=root は替わらず文書だけ)・面が dirty → confirmDiscard 0 回・open_document → onOpened(null, doc)。編集はそのまま', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard({ currentRoot: AURORA });

		await fireEvent.click(tileOf(PLAN));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(callsOf('set_root')).toHaveLength(0);
		expect(argsOf('open_document')).toEqual([{ uri: PLAN }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[0]).toBeNull();
		expect(onOpened.mock.calls[0]?.[1]).toMatchObject({ uri: PLAN });
		expectEditsKept(face, {});
	});

	it('Recently Modified の行・面が dirty → confirmDiscard 0 回・set_root(見つけた元のフォルダ) → open_document(そのファイル) → onOpened(root, doc)。編集はそのまま', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard();
		expect(modifiedRows(), 'the scan listed one row').toHaveLength(1);

		await fireEvent.click(modifiedRows()[0]!);
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: BETA }]);
		expect(argsOf('open_document')).toEqual([{ uri: F_BETA.uri }]);
		expect(commandSequence('set_root', 'open_document')).toEqual(['set_root', 'open_document']);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[0]).toMatchObject({ root_uri: BETA });
		expect(onOpened.mock.calls[0]?.[1]).toMatchObject({ uri: F_BETA.uri });
		expectEditsKept(face, {});
	});

	it('Bookmark のフォルダのタイル・面が dirty → confirmDiscard 0 回・set_root(そのフォルダ) 1 回・文書は開かない', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(tileOf(AURORA));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(callsOf('open_document')).toHaveLength(0);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[1]).toBeNull();
		expectEditsKept(face, {});
	});

	it('右クリックの Open(履歴の行)・面が dirty → confirmDiscard 0 回・set_root 1 回・onOpened 1 回', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard();

		await rightClick(recentRowOf(BETA));
		await clickItem('Open');

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: BETA }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expectEditsKept(face, {});
	});
});

// ---------------------------------------------------------------------------
// (aa) 省略時の経路(ページの配線=prop を渡さない)でも本物の confirmDiscardEdits は走らない
// ---------------------------------------------------------------------------

describe('要件92 (aa) の範囲(案A): confirmDiscard を渡さない(ページと同じ)ときも、本物の confirmDiscardEdits(plugin-dialog の message)は走らない', () => {
	it('履歴の行・面が dirty → message(Unsaved Changes)0 回・set_root 1 回・onOpened 1 回。面は dirty のまま', async () => {
		const face = makeDirtyFace();
		const onOpened = vi.fn((_root: RootPayload | null, _doc: DocumentPayload | null) => {});
		render(Dashboard, {
			props: { error: null, currentRoot: OTHER, onOpened, onClose: vi.fn(), onPickFolder: vi.fn() } as DashboardProps,
		});
		await settle();
		await settle();
		invokeMock.mockClear();

		await fireEvent.click(recentRowOf(BETA));
		await settle();

		expect(messageMock, 'the Unsaved Changes dialog was not asked').not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: BETA }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[0]).toMatchObject({ root_uri: BETA });
		expectEditsKept(face, {});
	});

	it('Bookmark のファイル(root の外)・面が dirty → message 0 回・set_root(親) → open_document → onOpened(root, doc)', async () => {
		const face = makeDirtyFace();
		const onOpened = vi.fn((_root: RootPayload | null, _doc: DocumentPayload | null) => {});
		render(Dashboard, {
			props: { error: null, currentRoot: OTHER, onOpened, onClose: vi.fn(), onPickFolder: vi.fn() } as DashboardProps,
		});
		await settle();
		await settle();
		invokeMock.mockClear();

		await fireEvent.click(tileOf(PLAN));
		await settle();

		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(argsOf('open_document')).toEqual([{ uri: PLAN }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expectEditsKept(face, {});
	});
});

// ---------------------------------------------------------------------------
// (aa) 下書き(表でないタブの未保存・Dashboard を開く前に残した面の下書き)も捨てない
// ---------------------------------------------------------------------------

describe('要件92 (aa) の範囲(案A): 下書き(windowState.drafts)は開く前後で同じ', () => {
	const OTHER_DRAFT_URI = 'file:///Users/x/other/memo.md';
	const OTHER_DRAFT: DocumentDraft = { text: '# memo edited\n', base: '# memo\n', externalRemoved: false };

	it('表でないタブの下書きと、Dashboard を開く前に残した面の下書き(stashDraft)が、履歴の行で root を替えても残る', async () => {
		// ページの openDashboard() と同じ: 面が dirty なら下書きに残してから Dashboard を出す(面はこの間 unmount)。
		const face = makeDirtyFace();
		windowState.putDraft(OTHER_DRAFT_URI, OTHER_DRAFT);
		windowState.stashDraft();
		const before = { ...windowState.drafts };
		expect(Object.keys(before).sort()).toEqual([EDITING, OTHER_DRAFT_URI].sort());
		expect(before[EDITING]).toMatchObject({ text: EDITED, base: ORIGINAL });
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(recentRowOf(BETA));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: BETA }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(windowState.drafts, 'no draft was dropped or rewritten').toEqual(before);
		expect(face.text()).toBe(EDITED);
		expect(callsOf('save_document')).toHaveLength(0);
	});

	it('下書きだけ(面は無い)でも Bookmark のファイルは確認なしで開き、下書きは残る', async () => {
		windowState.putDraft(OTHER_DRAFT_URI, OTHER_DRAFT);
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(tileOf(PLAN));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(argsOf('open_document')).toEqual([{ uri: PLAN }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(windowState.drafts).toEqual({ [OTHER_DRAFT_URI]: OTHER_DRAFT });
	});
});

// ---------------------------------------------------------------------------
// 変えないもの: 早期 return と失敗の振る舞い
// ---------------------------------------------------------------------------

describe('変えないもの((aa) の範囲の確定で動かさない)', () => {
	it('何も変わらないなら戻るだけ: 今の root と同じフォルダ → set_root なし・確認なし・onOpened(null, null)(面が dirty でも)', async () => {
		const face = makeDirtyFace();
		const { confirmDiscard, onOpened } = await mountDashboard({ currentRoot: AURORA });

		await fireEvent.click(tileOf(AURORA));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(callsOf('set_root')).toHaveLength(0);
		expect(callsOf('open_document')).toHaveLength(0);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]).toEqual([null, null]);
		expectEditsKept(face, {});
	});

	it('set_root が reject → 確認なしのまま、onOpened を呼ばず [role="alert"] に Could not open the folder: <理由>。面は dirty のまま', async () => {
		const face = makeDirtyFace();
		setRootResponse = new Error('No such file or directory (os error 2)');
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(recentRowOf(BETA));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: BETA }]);
		expect(onOpened).not.toHaveBeenCalled();
		// 文言は `Could not open the folder: ${err}`(open-failure.acceptance が固定)。Error を投げるので理由には `Error: ` が付く=先頭と理由を分けて見る。
		const note = document.querySelector('[role="alert"]')?.textContent ?? '';
		expect(note.startsWith('Could not open the folder: ')).toBe(true);
		expect(note).toContain('No such file or directory');
		expectEditsKept(face, {});
	});

	it('root を替えた後に文書だけ reject → 確認なしのまま、onOpened(root, null) と alert(Could not open the file: <理由>) を 1 回ずつ', async () => {
		const face = makeDirtyFace();
		openDocResponse = new Error('Permission denied (os error 13)');
		const { confirmDiscard, onOpened } = await mountDashboard();

		await fireEvent.click(tileOf(PLAN));
		await settle();

		expect(confirmDiscard).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(argsOf('open_document')).toEqual([{ uri: PLAN }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]?.[0]).toMatchObject({ root_uri: AURORA });
		expect(onOpened.mock.calls[0]?.[1]).toBeNull();
		expect(alertMock).toHaveBeenCalledTimes(1);
		// 文言は `Could not open the file: ${err}`。Error を投げるので理由には `Error: ` が付く=先頭と理由を分けて見る。
		const said = String(alertMock.mock.calls[0]?.[0]);
		expect(said.startsWith('Could not open the file: ')).toBe(true);
		expect(said).toContain('Permission denied');
		expectEditsKept(face, {});
	});
});
