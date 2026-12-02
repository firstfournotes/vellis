/**
 * Issue #892 の受け入れテスト — ツリーの右クリックのメニューを開いたまま EXPLORER を隠すと、メニューが残り項目が効かない
 * (component プロジェクト・`Explorer.svelte` を JSDOM にマウントする=Explorer.newtab.wiring.test.ts と同じ家風)
 *
 * 症状(#892・#888 の reviewer の P3-1): ContextMenu はページ側に 1 つ(#888)で、ツリーの行・空白のメニューの状態は
 * `stores/context-menu.svelte` が持つ。ツリーのメニューを開いたまま、View ▸ Panels などで EXPLORER パネルを隠すと Explorer は
 * 破棄されるが、ストアの `open` は残り、メニューは画面に残る。Open in New Tab / Reload Folder はページの `explorer?.` が
 * undefined なので押しても何もしない。
 *
 * ## 直した後の契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `Explorer.svelte` が破棄されるとき(`onDestroy`、または `$effect` の teardown)に `contextMenu.close()` を呼ぶ。
 *   条件は付けない(Issue の直し方のとおり。ツリーの行のメニュー・空白のメニューのどちらも閉じる)
 * - 右クリックの開き方(`ExplorerItem` の `contextMenu.openAt` / Explorer の `contextMenu.openTreePaneAt`)は変えない
 *
 * ## 判定するもの
 * - ファイルの行の右クリックでメニューが開いた後に Explorer を unmount すると、ストアが閉じる(`open` false・`items` 空・
 *   `entry` null)。ページ側の ContextMenu(隣にマウント)の `.context-menu` も消える
 * - ツリーの空白(nav.explorer-list)の右クリック(Reload Folder・Duplicate Window)で開いた後も同じ
 * - 開いていないときに unmount しても何も起きない(close は冪等)
 *
 * ## 判定しないもの
 * - View ▸ Panels でパネルを隠す経路そのもの(Sidebar / +page の配線)→ 既存の要件92 のテストと開発版
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 本文のメニュー(`openViewerAt`)を開いたまま Explorer が破棄されるときの振る舞いは固定しない。Issue の直し方は無条件の
 *   `close()` で、本文のメニューが開いたまま EXPLORER を隠す操作はキー操作だけなので、閉じても害は無い
 *
 * ## 実装前の見立て(赤の理由)
 * - Explorer.svelte に破棄時の処理が無いので、unmount の後も `contextMenu.open` が true のまま → 「閉じる」の判定が赤。
 *   「開いていないときに unmount」は最初から緑(守り)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'open_document' || cmd === 'open_binary_document') {
			return { uri: args?.uri, content: '', modified: null };
		}
		if (cmd === 'list_dir') return [];
		return null;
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

import Explorer from './Explorer.svelte';
import ContextMenu from './ContextMenu.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { emptyWorkspace } from '$lib/layout/tabs';

const ROOT = 'file:///Users/x/notes';
const FILE = 'file:///Users/x/notes/plan.md';
const DIR = 'file:///Users/x/notes/sub';

const entries: Entry[] = [
	{ uri: FILE, name: 'plan.md', kind: 'file' },
	{ uri: DIR, name: 'sub', kind: 'dir' },
];

/** ページと同じ形= Explorer と ContextMenu を並べてマウントし、Explorer だけを外せる unmount を返す。 */
function mountPageLike() {
	const explorer = render(Explorer, {
		props: {
			root: ROOT,
			entries,
			selectedUri: undefined,
			onDuplicateWindow: vi.fn(),
			onOpenInNewWindow: vi.fn(),
		},
	});
	render(ContextMenu, {
		props: {
			onDuplicateWindow: vi.fn(),
			onOpenInNewWindow: vi.fn(),
			onOpenInNewTab: vi.fn(),
			onReloadFile: vi.fn(),
			onReloadFolder: vi.fn(),
		},
	});
	const nav = explorer.container.querySelector('nav.explorer-list');
	if (!(nav instanceof HTMLElement)) throw new Error('Explorer must render nav.explorer-list');
	return { unmountExplorer: explorer.unmount, nav };
}

const fileRow = () => screen.getByTitle(FILE);
const menuEl = () => document.querySelector('.context-menu');

async function settle() {
	for (let i = 0; i < 4; i++) await Promise.resolve();
	await tick();
}

beforeEach(() => {
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.applyRoot(ROOT, entries, false);
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.clearAllMocks();
});

describe('Issue #892: Explorer が破棄されるとき、ツリーの右クリックのメニューを閉じる', () => {
	it('ファイルの行の右クリックで開いたメニューは、Explorer の unmount でストアが閉じ、.context-menu も消える', async () => {
		const { unmountExplorer } = mountPageLike();

		await fireEvent.contextMenu(fileRow(), { clientX: 30, clientY: 40 });
		await settle();
		expect(contextMenu.open, '前提: 右クリックでメニューが開く').toBe(true);
		expect(contextMenu.entry?.uri).toBe(FILE);
		expect(menuEl(), '前提: ページ側の ContextMenu が描く').not.toBeNull();

		unmountExplorer();
		await settle();

		expect(contextMenu.open).toBe(false);
		expect(contextMenu.items).toEqual([]);
		expect(contextMenu.entry).toBeNull();
		expect(menuEl(), 'メニューは画面に残らない').toBeNull();
	});

	it('ツリーの空白(nav.explorer-list)の右クリックで開いたメニューも、Explorer の unmount で閉じる', async () => {
		const { unmountExplorer, nav } = mountPageLike();

		await fireEvent.contextMenu(nav, { clientX: 30, clientY: 200 });
		await settle();
		expect(contextMenu.open, '前提: 空白の右クリックでメニューが開く').toBe(true);
		expect(contextMenu.entry).toBeNull();
		expect(contextMenu.items.map((i) => i.id)).toEqual(['reload-folder', 'duplicate-window']);

		unmountExplorer();
		await settle();

		expect(contextMenu.open).toBe(false);
		expect(contextMenu.items).toEqual([]);
		expect(menuEl()).toBeNull();
	});

	it('メニューを開いていないときの unmount は何も起こさない(閉じたまま・投げない)', async () => {
		const { unmountExplorer } = mountPageLike();
		expect(contextMenu.open).toBe(false);

		expect(() => unmountExplorer()).not.toThrow();
		await settle();

		expect(contextMenu.open).toBe(false);
		expect(contextMenu.items).toEqual([]);
		expect(menuEl()).toBeNull();
	});

	it('閉じた後にもう一度 Explorer をマウントして右クリックすると、新しいメニューが開く(古いメニューは戻らない)', async () => {
		const first = mountPageLike();
		await fireEvent.contextMenu(fileRow(), { clientX: 30, clientY: 40 });
		await settle();
		first.unmountExplorer();
		await settle();
		expect(contextMenu.open).toBe(false);

		// 再表示(View ▸ Panels で出し直す)に相当。開き直すまでメニューは出ない。
		const again = render(Explorer, {
			props: {
				root: ROOT,
				entries,
				selectedUri: undefined,
				onDuplicateWindow: vi.fn(),
				onOpenInNewWindow: vi.fn(),
			},
		});
		await settle();
		expect(contextMenu.open, '再表示だけでは古いメニューは戻らない').toBe(false);
		expect(menuEl()).toBeNull();

		await fireEvent.contextMenu(again.getByTitle(FILE), { clientX: 30, clientY: 40 });
		await settle();
		expect(contextMenu.open).toBe(true);
		expect(contextMenu.entry?.uri).toBe(FILE);
	});
});
