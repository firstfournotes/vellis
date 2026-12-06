/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md 契約12 の 1・起案時判断 (ad))— サイドバーの入口から、別のグループで開いているファイルを
 * **フォーカス中のグループに**開く(component プロジェクト・Explorer / RecentFiles / FindInFolder を JSDOM にマウント=open-to-the-side.wiring の家風)
 *
 * (ad)(2026-12-04 由谷決定): 第3段a の (v)「別のグループにあればそのタブを表にしてフォーカスを移す」は捨てる。ツリー・RECENT FILES・検索の結果の
 * 素のクリックは、そのファイルが別のグループで開いていても、フォーカス中のグループに(共有の)タブを開く。Option + クリックは今までどおり 'side'。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - 3 つの入口は今までどおり `openForDisplay(uri)` → `workspace.openDocument(doc, how)`(how は鍵で決まる: Shift > Option('side') > Command('new-tab') > 'replace')。
 *   入口は「別のグループにあるか」を見ない。開く先の規則は store と純関数((ad)=tabs.stage3b / workspace.shared)
 * - 結果: グループは増えない・フォーカスは移らない・フォーカス中のグループの表がそのファイルになる・別のグループのタブは変わらない・
 *   `windowState.currentDocument` はそのファイル・`open_document` は 1 回(読み直して覚えを更新する=ディスクの最新)
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - `open_document` は呼ぶ(今の経路のまま)。共有の文書の覚えがあっても読み直してよい(開き直しは「ディスクの中身の追従」と同じ向き。
 *   未保存の編集があるときに面がどう扱うかは shared-document.wiring.test.ts の持ち場)。代案=覚えがあれば読まない
 *
 * ## 実装前の見立て(赤の理由)
 * - 純関数の (v) で左(元のグループ)の A が表になりフォーカスが左へ移る → 「フォーカスは右のまま・右に開く」が全件赤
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
import { windowState, type Entry } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { activeTab, emptyWorkspace, type Workspace } from '$lib/layout/tabs';
import { leafOrder } from '$lib/layout/group-tree';
import type { SearchHit } from '$lib/find-in-folder';

const invokeMock = vi.mocked(invoke);

const ROOT = 'file:///Users/x/notes';
const FILE = `${ROOT}/plan.md`;
const OTHER = `${ROOT}/other.md`;
const HIT_URI = `${ROOT}/docs/a.md`;

const entries: Entry[] = [{ uri: FILE, name: 'plan.md', kind: 'file' }];
const HITS: SearchHit[] = [{ path: 'docs/a.md', line: 3, text: 'alpha one', ordinal: 1 }];

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'open_document' || cmd === 'open_binary_document') return { uri: args?.uri, content: '', modified: null };
		if (cmd === 'list_recent_files') return [FILE, OTHER];
		if (cmd === 'search_in_folder') {
			const generation = (args as { generation: number }).generation;
			return { generation, total: HITS.length, files: 1, hits: HITS };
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

/** 左に `uri`(開いている)・右に OTHER(フォーカス)。 */
function leftHasUri(uri: string): { left: string; right: string } {
	workspace.openDocument({ uri, content: '', modified: null }, 'replace');
	const left = workspace.state.focused;
	expect(workspace.splitGroup('right')).not.toBeNull();
	const right = workspace.state.focused;
	workspace.openDocument({ uri: OTHER, content: '', modified: null }, 'replace');
	expect(leafOrder(workspace.state.tree)).toEqual([left, right]);
	return { left, right };
}

/** (ad) の結果の形: グループは 2 つのまま・フォーカスは右のまま・右の表が uri・左は uri のまま。 */
function expectOpenedInFocused(left: string, right: string, uri: string, rightTabs: (string | null)[]) {
	const ws = workspace.state;
	expect(leafOrder(ws.tree), 'still two groups').toEqual([left, right]);
	expect(ws.focused, 'the focus stays in the right group').toBe(right);
	expect(activeTab(ws).content).toEqual({ kind: 'document', uri });
	expect(urisOf(right), 'the right group holds the file').toEqual(rightTabs);
	expect(urisOf(left), 'the left group is unchanged').toEqual([uri]);
	expect(windowState.currentDocument?.uri).toBe(uri);
}

beforeEach(() => {
	installInvoke();
	workspace.load(emptyWorkspace());
	workspace.area = null;
	windowState.clearDocument();
	windowState.applyRoot(ROOT, entries, false);
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe('(ad): ツリーのファイルの行を素のクリック → 別のグループにあっても、フォーカス中のグループに開く', () => {
	const mountExplorer = () =>
		render(Explorer, { props: { root: ROOT, entries, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });

	it("クリック → how は 'replace'・右の表(OTHER・保存済み)が FILE に置き換わる・フォーカスは右のまま・左の FILE はそのまま", async () => {
		const { left, right } = leftHasUri(FILE);
		const spy = vi.spyOn(workspace, 'openDocument');
		mountExplorer();

		await fireEvent.click(screen.getByTitle(FILE));
		await settle();

		expect(callsOf('open_document')).toHaveLength(1);
		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][1]).toBe('replace');
		expectOpenedInFocused(left, right, FILE, [FILE]);
	});

	it("Command + クリック → 'new-tab'・右 = [OTHER, FILE]・FILE が表・フォーカスは右のまま", async () => {
		const { left, right } = leftHasUri(FILE);
		mountExplorer();

		await fireEvent.click(screen.getByTitle(FILE), { metaKey: true });
		await settle();

		expectOpenedInFocused(left, right, FILE, [OTHER, FILE]);
	});
});

describe('(ad): RECENT FILES の行を素のクリック → フォーカス中のグループに開く。onOpened は今までどおり', () => {
	const rows = () => screen.queryAllByTestId('recent-files-row') as HTMLElement[];

	it("クリック → 'replace'・右の表が FILE・フォーカスは右・onOpened(FILE) が 1 回", async () => {
		const { left, right } = leftHasUri(FILE);
		const spy = vi.spyOn(workspace, 'openDocument');
		const onOpened = vi.fn((_uri: string) => {});
		render(RecentFiles, { props: { rootUri: ROOT, currentUri: OTHER, onOpened } as never });
		await waitFor(() => expect(rows()).toHaveLength(2));
		await settle();

		const row = rows().find((r) => r.getAttribute('data-uri') === FILE);
		expect(row).toBeDefined();
		await fireEvent.click(row as HTMLElement);
		await settle();

		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][1]).toBe('replace');
		expect(onOpened).toHaveBeenCalledWith(FILE);
		expectOpenedInFocused(left, right, FILE, [FILE]);
	});
});

describe('(ad): 検索の結果の行を素のクリック → フォーカス中のグループに開く。onOpen は今までどおり', () => {
	const hitRows = () => screen.queryAllByTestId('find-in-folder-hit');

	it("クリック → 'replace'・右の表が HIT_URI・フォーカスは右・onOpen(HIT_URI, 'alpha', …) が 1 回", async () => {
		const { left, right } = leftHasUri(HIT_URI);
		const spy = vi.spyOn(workspace, 'openDocument');
		const onOpen = vi.fn((_uri: string, _query: string, _index: number) => {});
		render(FindInFolder, { props: { rootUri: ROOT, onOpen, onClose: vi.fn() } });
		await fireEvent.input(screen.getByTestId('find-in-folder-input'), { target: { value: 'alpha' } });
		await waitFor(() => expect(hitRows().length).toBeGreaterThanOrEqual(1), { timeout: 1500 });
		await settle();

		await fireEvent.click(hitRows()[0]);
		await settle();

		expect(spy).toHaveBeenCalledTimes(1);
		expect(spy.mock.calls[0][1]).toBe('replace');
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onOpen.mock.calls[0][0]).toBe(HIT_URI);
		expectOpenedInFocused(left, right, HIT_URI, [HIT_URI]);
	});
});
