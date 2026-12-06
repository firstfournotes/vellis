/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約8 の 3・AC-92-6)— **Option + クリック**と右クリックの **Open to the Side** の入口
 * (component プロジェクト・Explorer / RecentFiles / FindInFolder / ContextMenu を JSDOM にマウントする=Explorer.newtab.wiring /
 * RecentFiles.wiring / FindInFolder.wiring / RecentFiles.contextmenu.wiring の家風)
 *
 * 契約8 の 3: Option + クリック(ツリー・Recent Files・検索の結果)・右クリックの Open to the Side は、右隣のグループに開く。右隣が無ければ
 * 右へ分割して開く。store の `workspace.openDocument(doc, 'side')` と純関数は第3段a の最初の周回で入った(workspace.groups.wiring /
 * group-tree.acceptance)。ここは**入口が 'side' を選ぶこと**と、その結果(グループが 2 つになり、右に開いて右がフォーカス)を見る。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - `Explorer.svelte` の `handleFileClick`: Shift が勝つ(新しい窓)。次に **Option(`e.altKey`)なら 'side'**、Command なら 'new-tab'、それ以外は 'replace'
 *   (Option + Command は Option が勝つ=開く先が増える方。判断の記録)。`openForDisplay` → `workspace.openDocument(doc, how)` の列は同じ
 * - `RecentFiles.svelte` の行のクリック(`openRow`)も同じ鍵の順(Shift > Option > Command)。開いた後 `onOpened(uri)` は今までどおり
 * - `FindInFolder.svelte` の結果の行(`openHit`): Option なら 'side' で開いて `onOpen(uri, value, index)`。「同じ文書なら開き直さない」の近道は
 *   Option のときは通らない(別のグループに開くのが目的)
 * - `ContextMenu.svelte`: 項目 'open-to-the-side' → `onOpenToTheSide?.(path)`(ツリーの行・RECENT FILES の行とも。純関数は
 *   context-menu.req92-side.acceptance.test.ts)。メニューは実行の前に閉じる
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - 鍵の優先は Shift > Option > Command(Shift が勝つのは契約8 の 4 の既存の決め。Option と Command が同時なら、より広い「横」を採る)。
 *   代案=Command が勝つ
 * - Option + クリックで開くファイルが既に別のグループにあるとき: 要件92 第3段b で改めた(2026-11-30 由谷承認・(ad))— 右隣にあればそのタブを表に、
 *   無ければ右隣に共有のタブを開く(純関数の決め=tabs.stage3b.acceptance.test.ts。ここでは判定しない。素のクリックは open-shared.wiring.test.ts)
 *
 * ## 実装前の見立て(赤の理由)
 * - 3 つの入口に altKey の分岐が無く 'replace' で開く → グループは 1 つのまま・spy の how が 'replace' → 赤
 * - メニューに Open to the Side が無い → 項目が見つからず赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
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
import Explorer from './Explorer.svelte';
import RecentFiles from './RecentFiles.svelte';
import FindInFolder from './FindInFolder.svelte';
import ContextMenu from './ContextMenu.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { activeTab, emptyWorkspace, tabsOf, type Workspace } from '$lib/layout/tabs';
import { leafOrder } from '$lib/layout/group-tree';
import type { SearchHit } from '$lib/find-in-folder';

const invokeMock = vi.mocked(invoke);

const ROOT = 'file:///Users/x/notes';
const FILE = `${ROOT}/plan.md`;
const OTHER = `${ROOT}/other.md`;
const DIR = `${ROOT}/sub`;
const HIT_URI = `${ROOT}/docs/a.md`;

const entries: Entry[] = [
	{ uri: FILE, name: 'plan.md', kind: 'file' },
	{ uri: DIR, name: 'sub', kind: 'dir' },
];

let recent: string[] = [];
const HITS: SearchHit[] = [
	{ path: 'docs/a.md', line: 3, text: 'alpha one', ordinal: 1 },
	{ path: 'b.txt', line: 1, text: 'alpha', ordinal: 1 },
];

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'open_document' || cmd === 'open_binary_document') return { uri: args?.uri, content: '', modified: null };
		if (cmd === 'list_recent_files') return [...recent];
		if (cmd === 'search_in_folder') {
			const generation = (args as { generation: number }).generation;
			return { generation, total: HITS.length, files: 2, hits: HITS };
		}
		if (cmd === 'new_window') return 'vellis-2';
		return null;
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const urisOf = (group: string, ws: Workspace = workspace.state) =>
	ws.groups[group].tabs.map((id) => {
		const c = ws.tabs[id].content;
		return c.kind === 'document' ? c.uri : null;
	});

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await new Promise<void>((r) => setTimeout(r, 0));
	await tick();
}

/** 1 グループに OTHER を開いた状態(Option + クリックの出発点)。 */
function oneGroupWithOther(): string {
	workspace.openDocument({ uri: OTHER, content: '', modified: null }, 'replace');
	const [group] = leafOrder(workspace.state.tree);
	expect(leafOrder(workspace.state.tree)).toHaveLength(1);
	return group;
}

/** 'side' で開けた結果の形: グループが 2 つ・右(新しい方)が uri を持ってフォーカス・左は元のまま。 */
function expectOpenedToTheSide(left: string, uri: string) {
	const ws = workspace.state;
	const order = leafOrder(ws.tree);
	expect(order, 'the window now holds two groups (split to the right)').toHaveLength(2);
	expect(order[0]).toBe(left);
	const right = order[1];
	expect(ws.focused, 'the right group has the focus').toBe(right);
	expect(urisOf(right)).toEqual([uri]);
	expect(urisOf(left)).toEqual([OTHER]);
	expect(activeTab(ws).content).toEqual({ kind: 'document', uri });
	expect(windowState.currentDocument?.uri).toBe(uri);
}

beforeEach(() => {
	recent = [FILE, OTHER];
	installInvoke();
	workspace.load(emptyWorkspace());
	workspace.area = null;
	windowState.clearDocument();
	windowState.applyRoot(ROOT, entries, false);
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Option + クリック — ツリー
// ---------------------------------------------------------------------------

describe('契約8 の 3: ツリーのファイルの行を Option + クリック → 右へ分割して開く(workspace.openDocument(…, "side"))', () => {
	function mountExplorer() {
		render(Explorer, { props: { root: ROOT, entries, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
	}
	const fileRow = () => screen.getByTitle(FILE);

	it("altKey 付きクリック → open_document が 1 回・how は 'side'・グループが 2 つになり右に開いて右がフォーカス", async () => {
		const left = oneGroupWithOther();
		const spy = vi.spyOn(workspace, 'openDocument');
		mountExplorer();

		await fireEvent.click(fileRow(), { altKey: true });
		await settle();

		expect(callsOf('open_document')).toHaveLength(1);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][1]).toBe('side');
		expectOpenedToTheSide(left, FILE);
	});

	it('右隣のグループが既にあれば、そこに開く(分割しない)', async () => {
		const left = oneGroupWithOther();
		const right = workspace.splitGroup('right');
		expect(right).not.toBeNull();
		workspace.focusGroup(left);
		expect(workspace.state.focused).toBe(left);
		mountExplorer();

		await fireEvent.click(fileRow(), { altKey: true });
		await settle();

		const order = leafOrder(workspace.state.tree);
		expect(order).toHaveLength(2);
		expect(workspace.state.focused).toBe(order[1]);
		expect(urisOf(order[1])).toEqual([FILE]);
		expect(urisOf(left)).toEqual([OTHER]);
	});

	it('Option + Shift は Shift が勝つ(新しい窓。この窓のタブは動かない)', async () => {
		oneGroupWithOther();
		mountExplorer();

		await fireEvent.click(fileRow(), { altKey: true, shiftKey: true });
		await settle();

		expect(callsOf('new_window')).toHaveLength(1);
		expect(callsOf('open_document')).toHaveLength(0);
		expect(leafOrder(workspace.state.tree)).toHaveLength(1);
		expect(tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null))).toEqual([OTHER]);
	});

	it('Option + Command は Option が勝つ(横に開く。判断の記録)', async () => {
		const left = oneGroupWithOther();
		mountExplorer();

		await fireEvent.click(fileRow(), { altKey: true, metaKey: true });
		await settle();

		expectOpenedToTheSide(left, FILE);
	});
});

// ---------------------------------------------------------------------------
// Option + クリック — RECENT FILES
// ---------------------------------------------------------------------------

describe('契約8 の 3: RECENT FILES の行を Option + クリック → 右へ分割して開く。onOpened は今までどおり呼ぶ', () => {
	const rows = () => screen.queryAllByTestId('recent-files-row') as HTMLElement[];

	it("altKey 付きクリック → open_document が 1 回・how は 'side'・右に開いて右がフォーカス・onOpened(uri) が 1 回", async () => {
		const left = oneGroupWithOther();
		const spy = vi.spyOn(workspace, 'openDocument');
		const onOpened = vi.fn((_uri: string) => {});
		render(RecentFiles, { props: { rootUri: ROOT, currentUri: OTHER, onOpened } as never });
		await waitFor(() => expect(rows()).toHaveLength(2));
		await settle();

		const row = rows().find((r) => r.getAttribute('data-uri') === FILE);
		expect(row).toBeDefined();
		await fireEvent.click(row as HTMLElement, { altKey: true });
		await settle();

		expect(callsOf('open_document')).toHaveLength(1);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][1]).toBe('side');
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened).toHaveBeenCalledWith(FILE);
		expectOpenedToTheSide(left, FILE);
	});
});

// ---------------------------------------------------------------------------
// Option + クリック — 検索の結果
// ---------------------------------------------------------------------------

describe('契約8 の 3: 検索の結果の行を Option + クリック → 右へ分割して開く。onOpen(uri, query, index) は今までどおり呼ぶ', () => {
	const hitRows = () => screen.queryAllByTestId('find-in-folder-hit');

	it("altKey 付きクリック → open_document が 1 回・how は 'side'・右に開いて右がフォーカス・onOpen が 1 回", async () => {
		const left = oneGroupWithOther();
		const spy = vi.spyOn(workspace, 'openDocument');
		const onOpen = vi.fn((_uri: string, _query: string, _index: number) => {});
		render(FindInFolder, { props: { rootUri: ROOT, onOpen, onClose: vi.fn() } });
		await fireEvent.input(screen.getByTestId('find-in-folder-input'), { target: { value: 'alpha' } });
		await waitFor(() => expect(hitRows().length).toBeGreaterThanOrEqual(1), { timeout: 1500 });
		await settle();

		await fireEvent.click(hitRows()[0], { altKey: true });
		await settle();

		expect(callsOf('open_document')).toHaveLength(1);
		expect(callsOf('open_document')[0][1]).toEqual({ uri: HIT_URI });
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][1]).toBe('side');
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onOpen.mock.calls[0][0]).toBe(HIT_URI);
		expect(onOpen.mock.calls[0][1]).toBe('alpha');
		expectOpenedToTheSide(left, HIT_URI);
	});
});

// ---------------------------------------------------------------------------
// 右クリックの Open to the Side — ツリーの行・RECENT FILES の行
// ---------------------------------------------------------------------------

describe('契約8 の 3: 右クリックの Open to the Side → ContextMenu の onOpenToTheSide(その URI) が 1 回・メニューは閉じる', () => {
	const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>('.context-menu [role="menuitem"]')];
	const labels = () => menuItems().map((b) => b.textContent?.trim());
	const itemByLabel = (label: string) => {
		const found = menuItems().find((b) => b.textContent?.trim() === label);
		if (!found) throw new Error(`menu item "${label}" not found (have: ${labels().join(', ')})`);
		return found;
	};
	async function rightClick(el: HTMLElement) {
		await fireEvent.contextMenu(el, { clientX: 20, clientY: 20 });
		await settle();
	}
	function mountMenu() {
		const onOpenToTheSide = vi.fn((_path: string) => {});
		const onOpenInNewTab = vi.fn((_path: string) => {});
		const onOpenInNewWindow = vi.fn();
		// 実装前は prop の型に onOpenToTheSide が無い(値の判定で見る)。
		render(ContextMenu, {
			props: { onDuplicateWindow: vi.fn(), onOpenInNewWindow, onOpenInNewTab, onOpenToTheSide, onReloadFile: vi.fn(), onReloadFolder: vi.fn() } as never,
		});
		return { onOpenToTheSide, onOpenInNewTab, onOpenInNewWindow };
	}

	it('ツリーのファイルの行: Open in New Tab の直後に Open to the Side。押すと onOpenToTheSide(FILE)・Open in New Tab 側は動かない', async () => {
		render(Explorer, { props: { root: ROOT, entries, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
		const handlers = mountMenu();

		await rightClick(screen.getByTitle(FILE));
		expect(contextMenu.open).toBe(true);
		const seen = labels();
		expect(seen.indexOf('Open to the Side')).toBe(seen.indexOf('Open in New Tab') + 1);
		expect(seen.indexOf('Open in New Window')).toBe(seen.indexOf('Open to the Side') + 1);
		expect((itemByLabel('Open to the Side') as HTMLButtonElement).disabled).toBe(false);

		await fireEvent.click(itemByLabel('Open to the Side'));
		await settle();

		expect(handlers.onOpenToTheSide).toHaveBeenCalledTimes(1);
		expect(handlers.onOpenToTheSide).toHaveBeenCalledWith(FILE);
		expect(handlers.onOpenInNewTab).not.toHaveBeenCalled();
		expect(handlers.onOpenInNewWindow).not.toHaveBeenCalled();
		expect(contextMenu.open).toBe(false);
		expect(document.querySelectorAll('.context-menu')).toHaveLength(0);
	});

	it('フォルダの行には Open to the Side が無い', async () => {
		render(Explorer, { props: { root: ROOT, entries, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
		mountMenu();
		await rightClick(screen.getByTitle(DIR));
		expect(labels()).not.toContain('Open to the Side');
		expect(labels()).toContain('Open in New Window');
	});

	it('RECENT FILES の行: Open in New Tab・Open to the Side・Open in New Window の 3 つ。押すと onOpenToTheSide(その行の URI)', async () => {
		const onOpened = vi.fn();
		render(RecentFiles, { props: { rootUri: ROOT, currentUri: null, onOpened } as never });
		const handlers = mountMenu();
		await waitFor(() => expect(screen.queryAllByTestId('recent-files-row')).toHaveLength(2));
		await settle();

		const row = screen.queryAllByTestId('recent-files-row').find((r) => r.getAttribute('data-uri') === FILE) as HTMLElement;
		await rightClick(row);
		expect(labels()).toEqual(['Open in New Tab', 'Open to the Side', 'Open in New Window']);

		await fireEvent.click(itemByLabel('Open to the Side'));
		await settle();

		expect(handlers.onOpenToTheSide).toHaveBeenCalledTimes(1);
		expect(handlers.onOpenToTheSide).toHaveBeenCalledWith(FILE);
		expect(handlers.onOpenInNewTab).not.toHaveBeenCalled();
		expect(onOpened, 'the row click path does not run').not.toHaveBeenCalled();
		expect(contextMenu.open).toBe(false);
	});
});
