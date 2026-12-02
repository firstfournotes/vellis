/**
 * 要件92 追補b の受け入れテスト(docs/requirements/req-92.md「追補b」契約 3・Issue #898)— 本文のメニューの Open in New Tab の配線
 * (component プロジェクト・`ContextMenu.svelte` を単体で JSDOM にマウントし、ストアの `openViewerAt` で開く=
 * ContextMenu.reload.wiring.test.ts の AC-80-13 と同じ家風)
 *
 * 契約 3: 本文のリンクの上で右クリックすると、本文のメニュー(要件80 の Reload File・要件83 の Pin の並び)に **Open in New Tab** を
 * 足して出す(リンクの上のときだけ)。純関数(項目列・リンクの判定)と +page の走査は context-menu.req92b-link-menu.acceptance.test.ts。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - ストア `contextMenu.openViewerAt(x, y, docUri?, linkUri?)`(第 4 引数を足す)。`linkUri: string | null` を $state で持ち、
 *   items は `buildViewerMenu(pinned, linkUri ?? null)`。ほかのメニュー(`openAt` / `openTreePaneAt` / `openDashboardAt` /
 *   `openRecentFileAt`)と `close()` では null に戻す
 * - `ContextMenu.svelte` の `planFor`: entry の無いメニューで id 'open-in-new-tab' かつ `linkUri` があれば
 *   `{ command: 'new-tab', path: linkUri }` → 既存の分岐で `onOpenInNewTab?.(path)`。メニューは実行の前に閉じる
 * - 2 引数・3 引数の `openViewerAt` は今のまま(Reload File・Pin の 2 項目。要件80・83 の wiring テストがそのまま緑)
 *
 * ## 判定するもの
 * - `openViewerAt(x, y, DOC, LINK)` → `.context-menu` に Open in New Tab・Reload File・Pin to Bookmarks の 3 つ(区切り線なし・有効)。
 *   ストアの `linkUri` は LINK・`viewerUri` は DOC・`entry` は null
 * - Open in New Tab → `onOpenInNewTab(LINK)` が 1 回・閉じる(`linkUri` は null に戻る)・Reload / Pin は呼ばれない
 * - 同じメニューの Reload File → `onReloadFile(null)`・Pin to Bookmarks → `add_bookmark { uri: DOC, kind: 'file' }`(リンクではなく今の文書)
 * - `openViewerAt(x, y, DOC)` / `openViewerAt(x, y)` → 2 項目のまま・`linkUri` null。ツリーの行のメニューを開き直すと `linkUri` は null
 * - Escape で閉じる(実行しない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `openViewerAt` が第 4 引数を見ず、`linkUri` も無いので 2 項目のまま → 3 項目・`linkUri`・Open in New Tab の実行が赤。
 *   2 引数・3 引数の守りは最初から緑
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));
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
import type { ContextMenuEntry, NewWindowAction } from '$lib/context-menu';
import ContextMenu from './ContextMenu.svelte';
import { windowState } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';

const invokeMock = vi.mocked(invoke);

const DOC = 'file:///a/My Docs/plan.md';
const LINK = 'file:///a/My Docs/other.md';
const TREE_FILE = 'file:///a/My Docs/tree.md';

type Handlers = {
	onOpenInNewTab: Mock<(path: string) => void>;
	onReloadFile: Mock<(uri: string | null) => void>;
	onOpenInNewWindow: Mock<(plan: NewWindowAction) => void>;
	onDuplicateWindow: Mock<() => void>;
};

function mountMenu(): Handlers {
	const h: Handlers = {
		onOpenInNewTab: vi.fn<(path: string) => void>(),
		onReloadFile: vi.fn<(uri: string | null) => void>(),
		onOpenInNewWindow: vi.fn<(plan: NewWindowAction) => void>(),
		onDuplicateWindow: vi.fn<() => void>(),
	};
	render(ContextMenu, { props: { ...h, onReloadFolder: vi.fn() } });
	return h;
}

const menus = () => [...document.querySelectorAll<HTMLElement>('.context-menu')];
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('.context-menu [role="menuitem"]')];
const labels = () => menuItems().map((b) => b.textContent?.trim());
const itemByLabel = (label: string) => {
	const found = menuItems().find((b) => b.textContent?.trim() === label);
	if (!found) throw new Error(`menu item "${label}" not found (have: ${labels().join(', ')})`);
	return found;
};

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
}

beforeEach(() => {
	invokeMock.mockImplementation(async (cmd: string) => {
		if (cmd === 'list_bookmarks' || cmd === 'add_bookmark' || cmd === 'remove_bookmark') return [];
		return null;
	});
	bookmarks.list = [];
	windowState.clearDocument();
	windowState.setDocument({ uri: DOC, content: '# plan\n', modified: 1 });
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('追補b 契約 3 (#898): openViewerAt(x, y, docUri, linkUri) — リンクの上の本文のメニュー', () => {
	it('4 引数で開くと Open in New Tab・Reload File・Pin to Bookmarks の 3 つ(先頭が Open in New Tab・区切り線なし・有効)', async () => {
		mountMenu();

		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();

		expect(contextMenu.open).toBe(true);
		expect(contextMenu.entry).toBeNull();
		expect(contextMenu.viewerUri).toBe(DOC);
		expect(contextMenu.linkUri).toBe(LINK);
		expect(menus()).toHaveLength(1);
		expect(labels()).toEqual(['Open in New Tab', 'Reload File', 'Pin to Bookmarks']);
		expect(menuItems().every((b) => !b.disabled)).toBe(true);
		expect(document.querySelectorAll('.context-menu [role="separator"]')).toHaveLength(0);
	});

	it('Open in New Tab → onOpenInNewTab(リンクの行き先) が 1 回・閉じる・linkUri は null に戻る。Reload / Pin / 新しい窓は動かない', async () => {
		const h = mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();

		await fireEvent.click(itemByLabel('Open in New Tab'));
		await settle();

		expect(h.onOpenInNewTab).toHaveBeenCalledTimes(1);
		expect(h.onOpenInNewTab).toHaveBeenCalledWith(LINK);
		expect(h.onReloadFile).not.toHaveBeenCalled();
		expect(h.onOpenInNewWindow).not.toHaveBeenCalled();
		expect(h.onDuplicateWindow).not.toHaveBeenCalled();
		expect(callsOf('add_bookmark')).toHaveLength(0);
		expect(contextMenu.open).toBe(false);
		expect(contextMenu.linkUri).toBeNull();
		expect(menus()).toHaveLength(0);
	});

	it('同じメニューの Reload File は今の文書(null)・Pin to Bookmarks は今の文書(リンクではない)に効く', async () => {
		const h = mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();
		await fireEvent.click(itemByLabel('Reload File'));
		await settle();
		expect(h.onReloadFile).toHaveBeenCalledTimes(1);
		expect(h.onReloadFile).toHaveBeenCalledWith(null);
		expect(h.onOpenInNewTab).not.toHaveBeenCalled();

		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();
		await fireEvent.click(itemByLabel('Pin to Bookmarks'));
		await settle();
		expect(callsOf('add_bookmark')).toHaveLength(1);
		expect(callsOf('add_bookmark')[0]?.[1]).toEqual({ uri: DOC, kind: 'file' });
		expect(h.onOpenInNewTab).not.toHaveBeenCalled();
	});

	it('Bookmark 済みの文書では 3 つ目が Unpin from Bookmarks(先頭の Open in New Tab は変わらない)', async () => {
		bookmarks.list = [{ uri: DOC, kind: 'file' }];
		mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();
		expect(labels()).toEqual(['Open in New Tab', 'Reload File', 'Unpin from Bookmarks']);
	});

	it('3 引数・2 引数の openViewerAt は今のまま 2 つ(Open in New Tab は無い・linkUri は null)', async () => {
		mountMenu();

		contextMenu.openViewerAt(20, 30, DOC);
		await settle();
		expect(labels()).toEqual(['Reload File', 'Pin to Bookmarks']);
		expect(contextMenu.linkUri).toBeNull();

		contextMenu.openViewerAt(20, 30);
		await settle();
		expect(labels()).toEqual(['Reload File', 'Pin to Bookmarks']);
		expect(contextMenu.linkUri).toBeNull();
		expect(contextMenu.viewerUri, '2 引数は今の文書').toBe(DOC);

		contextMenu.openViewerAt(20, 30, DOC, null);
		await settle();
		expect(labels()).toEqual(['Reload File', 'Pin to Bookmarks']);
		expect(contextMenu.linkUri).toBeNull();
	});

	it('リンクのメニューの後にツリーの行のメニューを開くと linkUri は null に戻る(メニューは 1 つ)', async () => {
		mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();
		expect(contextMenu.linkUri).toBe(LINK);

		const entry: ContextMenuEntry = { uri: TREE_FILE, name: 'tree.md', kind: 'file' };
		contextMenu.openAt(entry, 40, 50, DOC);
		await settle();

		expect(contextMenu.linkUri).toBeNull();
		expect(contextMenu.entry?.uri).toBe(TREE_FILE);
		expect(menus()).toHaveLength(1);
		expect(labels()).not.toContain('Reload Folder');
		expect(labels()[0]).toBe('Reveal in Finder');
	});

	it('Escape で閉じる(Open in New Tab は実行しない・linkUri は null)', async () => {
		const h = mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, LINK);
		await settle();

		await fireEvent.keyDown(window, { key: 'Escape' });
		await settle();

		expect(contextMenu.open).toBe(false);
		expect(contextMenu.linkUri).toBeNull();
		expect(h.onOpenInNewTab).not.toHaveBeenCalled();
		expect(menus()).toHaveLength(0);
	});
});
