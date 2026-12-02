/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— Explorer のクリックで開く宛先(契約8 の 1・2・4・AC-92-6 の配線)
 * (component プロジェクト・`Explorer.svelte` を JSDOM にマウントする)
 *
 * **要件92 第2段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」)**: 本ファイルは要件62 の
 * 「Command + クリック=Rust の `new_tab`」の配線(AC-62-11)だった。要件92 契約8 で開く宛先は中央領域のタブになった:
 * - クリック: そのファイルのタブがフォーカス中のグループにあれば表に。無ければ今のタブの中身を置き換える。ただし今のタブに
 *   未保存の編集があるときは置き換えずに新しいタブ(契約8 の 1・(i) 確定)。**未保存の確認(confirmDiscardEdits)は聞かない**
 * - Command + クリック: フォーカス中のグループに新しいタブで開く(契約8 の 2)
 * - Shift + クリック: 今どおり新しい窓(契約8 の 4=`new_window { path, root }`)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `Explorer.svelte` の `handleFileClick`: Shift なら `invoke('new_window', { path, root })`。それ以外は `openForDisplay(uri)`
 *   (`open_document` / `open_binary_document`)で開き、`workspace.openDocument(doc, e.metaKey ? 'new-tab' : 'replace')` に渡す。
 *   `confirmDiscardEdits` は呼ばない(`$lib/edit-guard` を import しない)。`export async function openInNewTab(path)`(右クリックの
 *   Open in New Tab=ページが bind:this で呼ぶ)は同じ列を `'new-tab'` で通る
 * - `src/stores/workspace.svelte.ts` の `workspace`: `state: Workspace`・`load(ws: Workspace)`・
 *   `openDocument(doc: DocumentPayload, how: OpenHow): TabId`(`$lib/layout/tabs` の openDocument を `isDirty: (uri) => windowState.isDirty(uri)`
 *   で当て、`windowState.currentDocument` を表のタブの文書に合わせる)
 * - `windowState.isDirty(uri: string): boolean`(その文書に未保存の編集があるか。本テストは spy で差し替える)
 *
 * ## 判定しないもの
 * - 失敗 alert(openFileFailedMessage)の合流点 → reviewer 照合
 * - 開いた文書の描画(MainArea / Viewer)→ 開発版で確かめる
 *
 * ## スタブの設計(ContextMenu.newwindow.wiring.test.ts の家風)
 * - $lib/ipc: モジュールモック(open_document / new_window の観測台。open_document には DocumentPayload 形を返させる)
 * - $lib/edit-guard: モックは残す(呼ばれないことの観測。Explorer が import しなければ使われないだけ)
 * - @tauri-apps/plugin-opener / plugin-dialog: Explorer が抱える部品の import を成立させるだけ
 * - workspace の store は本物を使い、beforeEach で `load(emptyWorkspace())` に戻す
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'open_document' || cmd === 'open_binary_document') {
			return { uri: args?.uri, content: '', modified: null };
		}
		return 'vellis-2';
	}),
}));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import { confirmDiscardEdits } from '$lib/edit-guard';
import Explorer from './Explorer.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { activeTab, emptyWorkspace, tabsOf } from '$lib/layout/tabs';

const invokeMock = vi.mocked(invoke);
const confirmMock = vi.mocked(confirmDiscardEdits);

const ROOT = 'file:///Users/x/notes';
const FILE = 'file:///Users/x/notes/plan.md';
const OTHER = 'file:///Users/x/notes/other.md';
const DIR = 'file:///Users/x/notes/sub';

const entries: Entry[] = [
	{ uri: FILE, name: 'plan.md', kind: 'file' },
	{ uri: DIR, name: 'sub', kind: 'dir' },
];

/** 非同期の handleFileClick(invoke → workspace)を流しきる。 */
const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function mountExplorer() {
	render(Explorer, {
		props: {
			root: ROOT,
			entries,
			selectedUri: undefined,
			onDuplicateWindow: vi.fn(),
			onOpenInNewWindow: vi.fn(),
		},
	});
}

/** ツリーのファイル行(ExplorerItem の button は title に URI を持つ)。 */
const fileRow = () => screen.getByTitle(FILE);
const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const urisInOrder = () => tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null));

beforeEach(() => {
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.applyRoot(ROOT, entries, false);
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 契約8 の 1 — クリックは今のタブを置き換える(未保存なら新しいタブ)。確認は聞かない
// ---------------------------------------------------------------------------

describe('契約8 の 1: クリック → open_document → workspace.openDocument(replace)。confirmDiscardEdits は聞かない', () => {
	it("クリック → invoke('open_document', { uri }) が 1 回。空のタブが置き換わり、windowState.currentDocument がその文書", async () => {
		mountExplorer();
		const emptyId = activeTab(workspace.state).id;

		await fireEvent.click(fileRow());
		await flushAsync();

		expect(callsOf('open_document')).toHaveLength(1);
		expect(callsOf('open_document')[0]?.[1]).toEqual({ uri: FILE });
		expect(callsOf('new_window')).toHaveLength(0);
		expect(callsOf('new_tab')).toHaveLength(0);
		expect(confirmMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([FILE]);
		expect(activeTab(workspace.state).id).toBe(emptyId);
		expect(windowState.currentDocument?.uri).toBe(FILE);
	});

	it('保存済みの文書の上でクリック → 置き換え(タブは増えない)', async () => {
		workspace.openDocument({ uri: OTHER, content: '', modified: null }, 'replace');
		mountExplorer();

		await fireEvent.click(fileRow());
		await flushAsync();

		expect(urisInOrder()).toEqual([FILE]);
		expect(windowState.currentDocument?.uri).toBe(FILE);
		expect(confirmMock).not.toHaveBeenCalled();
	});

	it('今のタブが未保存 → 置き換えず右隣に新しいタブ。確認は聞かない(AC-92-6)', async () => {
		workspace.openDocument({ uri: OTHER, content: '', modified: null }, 'replace');
		vi.spyOn(windowState, 'isDirty').mockImplementation((uri: string) => uri === OTHER);
		mountExplorer();

		await fireEvent.click(fileRow());
		await flushAsync();

		expect(urisInOrder()).toEqual([OTHER, FILE]);
		expect(windowState.currentDocument?.uri).toBe(FILE);
		expect(confirmMock).not.toHaveBeenCalled();
	});

	it('既に開いているファイルをクリック → そのタブが表に(2 つ目は作らない)', async () => {
		workspace.openDocument({ uri: FILE, content: '', modified: null }, 'replace');
		workspace.openDocument({ uri: OTHER, content: '', modified: null }, 'new-tab');
		expect(windowState.currentDocument?.uri).toBe(OTHER);
		mountExplorer();

		await fireEvent.click(fileRow());
		await flushAsync();

		expect(urisInOrder()).toEqual([FILE, OTHER]);
		expect(windowState.currentDocument?.uri).toBe(FILE);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 2 — Command + クリック=新しいタブ
// ---------------------------------------------------------------------------

describe('契約8 の 2: Command + クリック → 新しいタブで開く(今のタブは残る)', () => {
	it("metaKey 付きクリック → invoke('open_document') が 1 回。今のタブの右隣に新しいタブで、表になる", async () => {
		workspace.openDocument({ uri: OTHER, content: '', modified: null }, 'replace');
		mountExplorer();

		await fireEvent.click(fileRow(), { metaKey: true });
		await flushAsync();

		expect(callsOf('open_document')).toHaveLength(1);
		expect(callsOf('new_tab')).toHaveLength(0);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(confirmMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([OTHER, FILE]);
		expect(windowState.currentDocument?.uri).toBe(FILE);
	});

	it('今のタブが空なら、空のタブを置き換える(判断の記録=空のタブを取り残さない)', async () => {
		mountExplorer();

		await fireEvent.click(fileRow(), { metaKey: true });
		await flushAsync();

		expect(urisInOrder()).toEqual([FILE]);
	});

	it('Command + Shift + クリックは Shift が勝つ(新しい窓)', async () => {
		mountExplorer();

		await fireEvent.click(fileRow(), { metaKey: true, shiftKey: true });
		await flushAsync();

		expect(callsOf('new_window')).toHaveLength(1);
		expect(callsOf('open_document')).toHaveLength(0);
		expect(urisInOrder()).toEqual([null]);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 4 — Shift + クリックは今どおり新しい窓
// ---------------------------------------------------------------------------

describe('契約8 の 4: Shift + クリックは new_window(この窓のタブは動かない)', () => {
	it("shiftKey 付きクリック → invoke('new_window', { path, root }) が 1 回。open_document は呼ばず、タブも変わらない", async () => {
		mountExplorer();
		const before = JSON.parse(JSON.stringify(workspace.state));

		await fireEvent.click(fileRow(), { shiftKey: true });
		await flushAsync();

		const newWindow = callsOf('new_window');
		expect(newWindow).toHaveLength(1);
		expect(newWindow[0]?.[1]).toEqual({ path: FILE, root: ROOT });
		expect(callsOf('open_document')).toHaveLength(0);
		expect(confirmMock).not.toHaveBeenCalled();
		expect(workspace.state).toEqual(before);
		expect(windowState.currentDocument).toBeNull();
	});
});
