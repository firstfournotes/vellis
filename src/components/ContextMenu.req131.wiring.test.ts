/**
 * 要件131 の受け入れテスト — 右クリックの Open in Browser を押したとき(docs/requirements/req-131.md 契約1 の 3・契約2 の 4・2026-12-23。
 * component プロジェクト・`ContextMenu.svelte` を単体で JSDOM にマウントし、ストアで開く=ContextMenu.link.wiring.test.ts と同じ家風)
 *
 * 見る AC:
 * - **AC-131-3**: ツリーの行(ファイル・symlink・フォルダ)の Open in Browser → `onOpenInBrowser(行の URI, フォルダか)` を 1 回だけ。
 *   on Web の実行列(`onOpenOnWeb`)は呼ばない。灰色のときは押しても何も起きない。URL を作って `openUrl` を呼ぶのはページ
 *   (`src/lib/req131.page-wiring.acceptance.test.ts`)
 * - **AC-131-6**: 表示の面のメニュー(`openViewerAt` の 4 つ目の引数が Git のホストの URL)の先頭の Open in Browser → `openUrl(URL)` だけを 1 回
 *
 * ## 配線に求める契約(オーケストレーターの取り決め 3・5)
 * - prop `onOpenInBrowser?: (uri: string, dir: boolean) => void`(省略時は何もしない)
 * - entry の無いメニューの 'open-link-in-browser' は、`contextMenu.linkUri` を元のまま `openUrl` に渡す。メニューは実行の前に閉じる
 *
 * ## 実装前の見立て(赤の理由)
 * 項目が無い(`menu item "Open in Browser" not found`)。手元の文書・example.com で出ない件は最初から緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => []) }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => null), ask: vi.fn(async () => false), message: vi.fn(async () => 'Cancel') }));

import { openPath, openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
import type { ContextMenuEntry } from '$lib/context-menu';
import { setExternalLinkTarget } from '$lib/external-link';
import ContextMenu from './ContextMenu.svelte';
import { windowState } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';

const openUrlMock = vi.mocked(openUrl);

const DOC = 'file:///a/My Docs/plan.md';
const FILE: ContextMenuEntry = { uri: 'file:///a/My Docs/設計 書.md', name: '設計 書.md', kind: 'file' };
const LINK: ContextMenuEntry = { uri: 'file:///a/My Docs/link', name: 'link', kind: 'symlink' };
const DIR: ContextMenuEntry = { uri: 'file:///a/My Docs/sub', name: 'sub', kind: 'dir' };
const SSH_FILE: ContextMenuEntry = { uri: 'ssh://alice@h:22/srv/x.md', name: 'x.md', kind: 'file' };
const GH = 'https://github.com/o/r/issues/1?q=%E3%81%82#c2';

function mountMenu() {
	const h = {
		onOpenInBrowser: vi.fn(),
		onOpenOnWeb: vi.fn(),
		onOpenInNewTab: vi.fn(),
		onReloadFile: vi.fn(),
		onReloadFolder: vi.fn(),
		onOpenInNewWindow: vi.fn(),
		onDuplicateWindow: vi.fn(),
	};
	render(ContextMenu, { props: h as never });
	return h;
}
type Handlers = ReturnType<typeof mountMenu>;

const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('.context-menu [role="menuitem"]')];
const labels = () => menuItems().map((b) => b.textContent?.trim());
function itemByLabel(label: string): HTMLButtonElement {
	const found = menuItems().find((b) => b.textContent?.trim() === label);
	if (!found) throw new Error(`menu item "${label}" not found (have: ${labels().join(', ')})`);
	return found;
}
async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
}
/** `but` のほかの実行列は 1 つも動いていない。 */
function expectNoOther(h: Handlers, but: Array<keyof Handlers> = []) {
	for (const [name, fn] of Object.entries(h)) if (!but.includes(name as keyof Handlers)) expect(fn, name).not.toHaveBeenCalled();
	expect(vi.mocked(openPath)).not.toHaveBeenCalled();
	expect(vi.mocked(revealItemInDir)).not.toHaveBeenCalled();
}

beforeEach(() => {
	bookmarks.list = [];
	windowState.clearDocument();
	windowState.setDocument({ uri: DOC, content: '# plan\n', modified: 1 });
	vi.stubGlobal('alert', vi.fn());
});
afterEach(() => {
	contextMenu.close();
	cleanup();
	setExternalLinkTarget(null);
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('AC-131-3 ツリーの行の Open in Browser', () => {
	it.each([
		['ファイル', FILE, false],
		['symlink', LINK, false],
		['フォルダ', DIR, true],
	] as const)('%s の行: Open on Web の直後にあり、押すと onOpenInBrowser(URI, dir) だけを 1 回・閉じる', async (_name, entry, dir) => {
		const h = mountMenu();
		contextMenu.openAt(entry, 20, 30, null, false, true);
		await settle();
		expect(labels().indexOf('Open in Browser')).toBe(labels().indexOf('Open on Web') + 1);

		await fireEvent.click(itemByLabel('Open in Browser'));
		await settle();

		expect(h.onOpenInBrowser.mock.calls).toEqual([[entry.uri, dir]]);
		expectNoOther(h, ['onOpenInBrowser']);
		expect(openUrlMock, 'URL を作って開くのはページ').not.toHaveBeenCalled();
		expect(contextMenu.open).toBe(false);
	});

	it.each([
		['ページの URL を作れない行', FILE, false],
		['ssh の行', SSH_FILE, true],
	] as const)('%s では Open on Web と同じく灰色で、押しても何も起きない', async (_name, entry, webOpenable) => {
		const h = mountMenu();
		contextMenu.openAt(entry, 20, 30, null, false, webOpenable);
		await settle();
		expect(itemByLabel('Open on Web').disabled).toBe(true);
		expect(itemByLabel('Open in Browser').disabled).toBe(true);
		await fireEvent.click(itemByLabel('Open in Browser'));
		await settle();
		expectNoOther(h);
		expect(openUrlMock).not.toHaveBeenCalled();
	});

	it('Open on Web は今のまま onOpenOnWeb だけ(契約1 の 4)', async () => {
		const h = mountMenu();
		contextMenu.openAt(FILE, 20, 30, null, false, true);
		await settle();
		await fireEvent.click(itemByLabel('Open on Web'));
		await settle();
		expect(h.onOpenOnWeb.mock.calls).toEqual([[FILE.uri, false]]);
		expectNoOther(h, ['onOpenOnWeb']);
		expect(openUrlMock).not.toHaveBeenCalled();
	});
});

describe('AC-131-6 表示の面のメニュー: Git のホストのリンクの上の Open in Browser', () => {
	it('先頭に出て、続きは Reload File・Pin to Bookmarks(Open in New Tab は無い)', async () => {
		mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, GH);
		await settle();
		expect(labels()).toEqual(['Open in Browser', 'Reload File', 'Pin to Bookmarks']);
		expect(menuItems().every((b) => !b.disabled)).toBe(true);
	});

	it('押すと openUrl(元のままの URL) だけを 1 回・閉じる。文書も Web のタブも開かない', async () => {
		const openWebTab = vi.fn();
		setExternalLinkTarget({ remoteWebUrl: () => null, openWebTab });
		const h = mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, GH);
		await settle();

		await fireEvent.click(itemByLabel('Open in Browser'));
		await settle();

		expect(openUrlMock.mock.calls).toEqual([[GH]]);
		expect(openWebTab).not.toHaveBeenCalled();
		expectNoOther(h);
		expect(contextMenu.open).toBe(false);
	});

	it('手元の文書へのリンク・リンクの外では出ない', async () => {
		mountMenu();
		contextMenu.openViewerAt(20, 30, DOC, 'file:///a/My Docs/other.md');
		await settle();
		expect(labels()).toEqual(['Open in New Tab', 'Reload File', 'Pin to Bookmarks']);
		contextMenu.openViewerAt(20, 30, DOC, null);
		await settle();
		expect(labels()).toEqual(['Reload File', 'Pin to Bookmarks']);
	});
});
