/**
 * 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — タブの中身 `web` と復元
 * (docs/requirements/req-93.md・2026-12-03。unit プロジェクト)
 *
 * 見る AC: **AC-93-7**(タブの中身の種類 `web`=契約1 の 1・契約9 の 1)・**AC-93-8**(復元=契約9 の 4)・契約2 の 6(新しい Web のタブは
 * 今のタブの右隣・表)。見せる・隠すは src/lib/web-tab/visibility.acceptance.test.ts、メニューの灰色は src/lib/web-tab/menu.acceptance.test.ts。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-03。試作 `spike/req-93` の名前のまま)
 *
 * ```ts
 * // --- src/lib/layout/tab-content.ts(追記)---
 * export type WebContent = { kind: 'web'; url: string; title?: string };   // url=今の URL(''=まだ開いていない Open URL… のタブ)・title=ページのタイトル
 * export type TabContent = DocumentContent | EmptyContent | TerminalContent | WebContent;
 * /** 契約9 の 1: タイトル。空ならホスト + パス(パスが `/` だけならホストだけ)。URL も無ければ EMPTY_TAB_TITLE。 *\/
 * export function webTitle(content: WebContent): string;
 * CONTENT_KINDS.web = { kind: 'web', title: webTitle, tooltip: (c) => (c.url.length > 0 ? c.url : null), replaceable: () => true,
 *                       onSplit: 'same', closeConfirm: () => 'none', whenHidden: () => 'keep', keepMounted: true }
 * isTabContent({ kind: 'web', url }) === url.startsWith('https://')     sameContent(web, web) === false(別の Web ビュー)
 *
 * // --- src/lib/layout/tabs.ts(追記)---
 * /** 契約2 の 6: フォーカス中のグループの今のタブの右隣に web のタブを作って表にする。今のタブが空なら置き換える(newTerminalTab と同じ)。 *\/
 * export function newWebTab(ws: Workspace, url: string): { workspace: Workspace; tabId: TabId };
 * /** URL とタイトルの変化(Rust の web_tab の状態の知らせ)。別の種類・知らない id・同じ値なら同じ Workspace(参照も同じ)。 *\/
 * export function updateWebTab(ws: Workspace, tabId: TabId, url: string, title: string | undefined): Workspace;
 *
 * // --- src/lib/layout/workspace-persist.ts ---
 * parseWorkspaceSnapshot: 中身が web のタブは { kind: 'web', url } で戻す(title は戻さない=読み直しで付く)。
 *                         isTabContent を通らない(https でない・url が無い・知らない kind)タブは捨て、ほかを戻す(契約19 の 3 と同じ)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - Open URL… の空のタブ(url='')の見出しは EMPTY_TAB_TITLE('New Tab')。契約9 の 1 は URL があるときの決めごとなので、URL の無い間は
 *   空のタブと同じ見出しにした。代案='Open URL…'
 * - 復元で title は戻さない(URL で作り直すとページのタイトルが付く)。試作のまま
 * - newWebTab で今のタブが空なら置き換える(契約2 の 6「New Terminal Tab と同じ」=要件76 の判断の記録を踏襲)
 * - 契約9 の 3(Move Tab to New Window で同じ URL の Web のタブ)は当初 AC に無いので固定しなかったが、2026-12-04 の照合で「明示の契約」と
 *   指摘され、要件側の判断の記録が改まったので固定する(下の「契約9 の 3」)。口:
 *   ```ts
 *   // src/lib/layout/tabs.ts
 *   export function planMoveTabToNewWindow(ws, tabId, rootUri): { path: string | null; root: string; url?: string; workspace: Workspace } | null;
 *   //   web のタブ(url が空でない)→ { path: null, root, url: <その URL>, workspace: closeTab(ws, tabId) }。url が ''(Open URL… の空のタブ)→ null
 *   //   document / empty の計画は今のまま(`url` のキーを持たない)。terminal は null のまま
 *   // src/lib/layout/tab-menu.ts  buildTabMenu(ws, <web>): move-tab-to-new-window は url が空でなければ有効。copy-path / reveal-in-finder は無効のまま
 *   // src/lib/layout/tab-state.ts canMoveTabToNewWindow(ws, root) は planMoveTabToNewWindow に従う(web → true)
 *   // +page.svelte: invoke('new_window', { path, root, webUrl: plan.url ?? null }) → 新しい窓は init_window の web_url で newWebTab(src/lib/web-tab/page-wiring.acceptance.test.ts)
 *   ```
 *   判断: 空の URL の Web のタブは運ぶものが無いので移せない(灰色)。`url` は任意のキーにして、文書・空の計画の形(toEqual で固定済み)を変えない
 */
import { describe, expect, test, vi } from 'vitest';

vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ label: 'main', emit: async () => undefined, onFocusChanged: async () => () => undefined })
}));

import {
	CONTENT_KINDS,
	EMPTY_TAB_TITLE,
	closeConfirmOf,
	contentTitle,
	contentTooltip,
	documentUriOf,
	hiddenPolicyOf,
	isReplaceable,
	isTabContent,
	keepsMounted,
	kindOf,
	sameContent,
	webTitle,
	type ContentContext,
	type TabContent,
	type WebContent
} from './tab-content';
import {
	activeTab,
	closeTab,
	emptyWorkspace,
	newEmptyTab,
	newTerminalTab,
	newWebTab,
	openDocument,
	planMoveTabToNewWindow,
	tabsOf,
	updateWebTab,
	type Workspace
} from './tabs';
import { buildTabMenu, type TabMenuEntry, type TabMenuItem, type TabMenuItemId } from './tab-menu';
import { canMoveTabToNewWindow } from './tab-state';
import { viewsFromScrollPositions } from './tab-view';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';

const URL_REPO = 'https://github.com/o/r';
const URL_FILE = 'https://github.com/o/r/blob/main/docs/a.md';
const neverDirty: ContentContext = { isDirty: () => false };
const alwaysDirty: ContentContext = { isDirty: () => true };

function web(url: string, title?: string): WebContent {
	return title === undefined ? { kind: 'web', url } : { kind: 'web', url, title };
}

/** 文書 1 つが表の Workspace。 */
function withDocument(uri = 'file:///Users/x/notes/a.md'): Workspace {
	return openDocument(emptyWorkspace(), uri, 'replace', neverDirty).workspace;
}

function frozenCopy<T>(value: T): T {
	return JSON.parse(JSON.stringify(value)) as T;
}

// ---------------------------------------------------------------------------
// AC-93-7 タブの中身の種類 `web`
// ---------------------------------------------------------------------------

describe('AC-93-7 CONTENT_KINDS.web(契約1 の 1)', () => {
	test('表に web の行がある', () => {
		// 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 4): claude-attach の行を足す(値は claude-attach-tab.req102.acceptance.test.ts)。
		// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1・2): shortcuts の行を足す(値は shortcuts-tab.req130.acceptance.test.ts)。
		expect(Object.keys(CONTENT_KINDS).sort()).toEqual(['branches', 'claude-attach', 'document', 'empty', 'shortcuts', 'terminal', 'tmux', 'web']); // 要件95(2026-12-05 由谷承認): tmux・要件96(2026-12-06 要件側更新の承認 3): branches
		expect(CONTENT_KINDS.web.kind).toBe('web');
		expect(kindOf(web(URL_REPO)).kind).toBe('web');
	});

	test('見出し=ページのタイトル。空ならホスト + パス(契約9 の 1)', () => {
		expect(webTitle(web(URL_FILE, 'r/docs/a.md at main · o/r'))).toBe('r/docs/a.md at main · o/r');
		expect(contentTitle(web(URL_FILE, 'r/docs/a.md at main · o/r'))).toBe('r/docs/a.md at main · o/r');
		expect(webTitle(web(URL_FILE))).toBe('github.com/o/r/blob/main/docs/a.md');
		expect(webTitle(web(URL_FILE, ''))).toBe('github.com/o/r/blob/main/docs/a.md');
		expect(webTitle(web(URL_FILE, '   '))).toBe('github.com/o/r/blob/main/docs/a.md');
		expect(webTitle(web('https://github.com/'))).toBe('github.com');
		expect(webTitle(web('https://gitlab.example.co.jp:8443/g/r?x=1#top'))).toBe('gitlab.example.co.jp:8443/g/r');
	});

	test('URL の無い(Open URL… の)タブの見出しは New Tab', () => {
		expect(webTitle(web(''))).toBe(EMPTY_TAB_TITLE);
		expect(contentTitle(web(''))).toBe('New Tab');
	});

	test('説明(tooltip)は URL。URL が無ければ null', () => {
		expect(contentTooltip(web(URL_FILE, 'title'))).toBe(URL_FILE);
		expect(contentTooltip(web(''))).toBeNull();
	});

	test('置き換えてよい(ファイルを開く宛先になれる)・閉じるときの確認なし', () => {
		expect(isReplaceable(web(URL_REPO), neverDirty)).toBe(true);
		expect(isReplaceable(web(URL_REPO), alwaysDirty)).toBe(true);
		expect(closeConfirmOf(web(URL_REPO), neverDirty)).toBe('none');
		expect(closeConfirmOf(web(URL_REPO), alwaysDirty)).toBe('none');
	});

	test('分割の複製は同じ URL・表でないあいだは隠すだけ(部品を持ち続ける)', () => {
		expect(CONTENT_KINDS.web.onSplit).toBe('same');
		expect(hiddenPolicyOf(web(URL_REPO))).toBe('keep');
		expect(keepsMounted(web(URL_REPO))).toBe(true);
	});

	test('document ではない・web どうしは別の Web ビュー', () => {
		expect(documentUriOf(web(URL_FILE))).toBeNull();
		expect(sameContent(web(URL_REPO), web(URL_REPO))).toBe(false);
		expect(sameContent(web(URL_REPO), { kind: 'document', uri: URL_REPO })).toBe(false);
		expect(sameContent(web(URL_REPO), { kind: 'empty' })).toBe(false);
	});

	test('isTabContent: https の URL を持つ web だけ受け入れる', () => {
		expect(isTabContent({ kind: 'web', url: URL_REPO })).toBe(true);
		expect(isTabContent({ kind: 'web', url: URL_REPO, title: 't' })).toBe(true);
		expect(isTabContent({ kind: 'web', url: 'http://github.com/o/r' })).toBe(false);
		expect(isTabContent({ kind: 'web', url: '' })).toBe(false);
		expect(isTabContent({ kind: 'web' })).toBe(false);
		expect(isTabContent({ kind: 'web', url: 42 })).toBe(false);
		expect(isTabContent({ kind: 'web', url: 'file:///etc/hosts' })).toBe(false);
		expect(isTabContent({ kind: 'web', url: 'javascript:alert(1)' })).toBe(false);
		expect(isTabContent({ kind: 'web', url: 'HTTPS://github.com/' })).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約2 の 6 新しい Web のタブ
// ---------------------------------------------------------------------------

describe('契約2 の 6 newWebTab / updateWebTab', () => {
	test('今のタブが空なら置き換える(空のタブを取り残さない)', () => {
		const ws = emptyWorkspace();
		const before = frozenCopy(ws);
		const { workspace, tabId } = newWebTab(ws, URL_REPO);
		expect(tabId).toBe('t2');
		expect(tabsOf(workspace).map((t) => t.id)).toEqual(['t2']);
		expect(activeTab(workspace).content).toEqual({ kind: 'web', url: URL_REPO });
		expect(ws).toEqual(before);
	});

	test('文書のタブが表なら右隣に作って表にする', () => {
		const ws = withDocument();
		const docId = activeTab(ws).id;
		const { workspace, tabId } = newWebTab(ws, URL_REPO);
		expect(tabId).not.toBe(docId);
		expect(tabsOf(workspace).map((t) => t.id)).toEqual([docId, tabId]);
		expect(activeTab(workspace).id).toBe(tabId);
		expect(activeTab(workspace).content).toEqual({ kind: 'web', url: URL_REPO });
		expect(workspace.tabs[docId].content).toEqual({ kind: 'document', uri: 'file:///Users/x/notes/a.md' });
		expect(workspace.nextId).toBe(ws.nextId + 1);
	});

	test('Web のタブが表でも置き換えず右隣に作る(window.open の新しいタブ)', () => {
		const first = newWebTab(withDocument(), URL_REPO);
		const { workspace, tabId } = newWebTab(first.workspace, URL_FILE);
		expect(tabId).not.toBe(first.tabId);
		expect(tabsOf(workspace).map((t) => t.content)).toEqual([
			{ kind: 'document', uri: 'file:///Users/x/notes/a.md' },
			{ kind: 'web', url: URL_REPO },
			{ kind: 'web', url: URL_FILE }
		]);
		expect(activeTab(workspace).id).toBe(tabId);
	});

	test('空の URL(Open URL…)でも作れる', () => {
		const { workspace } = newWebTab(withDocument(), '');
		expect(activeTab(workspace).content).toEqual({ kind: 'web', url: '' });
		expect(contentTitle(activeTab(workspace).content)).toBe(EMPTY_TAB_TITLE);
	});

	test('右隣 = 真ん中のタブが表なら間に入る', () => {
		// 3 つとも文書で組む(空のタブは次の 'new-tab' で置き換わり、取り残されない=要件92 の決め)。
		let ws = withDocument('file:///Users/x/a.md');
		const a = activeTab(ws).id;
		ws = openDocument(ws, 'file:///Users/x/b.md', 'new-tab', neverDirty).workspace;
		const b = activeTab(ws).id;
		ws = openDocument(ws, 'file:///Users/x/c.md', 'new-tab', neverDirty).workspace;
		const c = activeTab(ws).id;
		expect(new Set([a, b, c]).size).toBe(3);
		ws = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], active: a } } };
		const { workspace, tabId } = newWebTab(ws, URL_REPO);
		expect(tabsOf(workspace).map((t) => t.id)).toEqual([a, tabId, b, c]);
		expect(activeTab(workspace).id).toBe(tabId);
	});

	test('updateWebTab は URL とタイトルを差し替え、変化が無ければ同じ参照', () => {
		const { workspace, tabId } = newWebTab(withDocument(), '');
		const moved = updateWebTab(workspace, tabId, URL_FILE, 'docs/a.md');
		expect(moved.tabs[tabId].content).toEqual({ kind: 'web', url: URL_FILE, title: 'docs/a.md' });
		expect(moved).not.toBe(workspace);
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'web', url: '' });
		expect(updateWebTab(moved, tabId, URL_FILE, 'docs/a.md')).toBe(moved);
		const untitled = updateWebTab(moved, tabId, URL_REPO, undefined);
		expect(untitled.tabs[tabId].content).toMatchObject({ kind: 'web', url: URL_REPO });
		expect((untitled.tabs[tabId].content as WebContent).title).toBeUndefined();
		expect(activeTab(untitled).id).toBe(tabId);
		expect(tabsOf(untitled).map((t) => t.id)).toEqual(tabsOf(workspace).map((t) => t.id));
	});

	test('updateWebTab は web でないタブ・知らない id を変えない', () => {
		const ws = withDocument();
		const docId = activeTab(ws).id;
		expect(updateWebTab(ws, docId, URL_REPO, 't')).toBe(ws);
		expect(updateWebTab(ws, 't999', URL_REPO, 't')).toBe(ws);
		expect(ws.tabs[docId].content).toEqual({ kind: 'document', uri: 'file:///Users/x/notes/a.md' });
	});
});

// ---------------------------------------------------------------------------
// AC-93-8 復元(契約9 の 4)
// ---------------------------------------------------------------------------

describe('AC-93-8 復元', () => {
	function threeTabs(): { ws: Workspace; docId: string; webId: string; emptyId: string } {
		let ws = withDocument('file:///Users/x/a.md');
		const docId = activeTab(ws).id;
		const w = newWebTab(ws, URL_FILE);
		ws = updateWebTab(w.workspace, w.tabId, URL_FILE, 'docs/a.md');
		const e = newEmptyTab(ws);
		ws = e.workspace;
		return { ws, docId, webId: w.tabId, emptyId: e.tabId };
	}

	test('保存値に Web のタブの URL が入り、戻すと同じ URL の Web のタブになる(title は読み直しで付く)', () => {
		const { ws, docId, webId, emptyId } = threeTabs();
		const raw = serializeWorkspaceSnapshot(ws, viewsFromScrollPositions({ [webId]: 120 }));
		expect(raw).toContain(URL_FILE);
		const snap = parseWorkspaceSnapshot(raw);
		expect(snap).not.toBeNull();
		const restored = snap!.workspace;
		expect(tabsOf(restored).map((t) => t.id)).toEqual([docId, webId, emptyId]);
		expect(restored.tabs[webId].content).toEqual({ kind: 'web', url: URL_FILE });
		expect(restored.tabs[docId].content).toEqual({ kind: 'document', uri: 'file:///Users/x/a.md' });
		expect(restored.tabs[emptyId].content).toEqual({ kind: 'empty' });
		expect(activeTab(restored).id).toBe(emptyId);
		expect(snap!.scroll[webId]).toBe(120);
	});

	test('https でない URL の Web のタブは捨てて、ほかを戻す', () => {
		const { ws, docId, webId, emptyId } = threeTabs();
		const bad = frozenCopy(ws);
		(bad.tabs[webId].content as WebContent).url = 'http://github.com/o/r';
		const snap = parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: bad, scroll: {} }));
		expect(snap).not.toBeNull();
		expect(tabsOf(snap!.workspace).map((t) => t.id)).toEqual([docId, emptyId]);
		expect(snap!.workspace.tabs[webId]).toBeUndefined();
	});

	test('URL の無い・知らない形の Web のタブは捨てる。表だったタブを捨てたら先頭が表', () => {
		const { ws, docId, webId, emptyId } = threeTabs();
		const activeWeb = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], active: webId } } };
		for (const content of [{ kind: 'web' }, { kind: 'web', url: 7 }, { kind: 'web', url: '' }, { kind: 'browser', url: URL_FILE }]) {
			const bad = frozenCopy(activeWeb) as unknown as { tabs: Record<string, { id: string; content: unknown }> };
			bad.tabs[webId].content = content;
			const snap = parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: bad, scroll: {} }));
			expect(snap, JSON.stringify(content)).not.toBeNull();
			expect(tabsOf(snap!.workspace).map((t) => t.id)).toEqual([docId, emptyId]);
			expect(activeTab(snap!.workspace).id).toBe(docId);
		}
	});

	test('Web のタブしか無いグループの URL が https でないときは、既定で始める(null)', () => {
		const { workspace } = newWebTab(emptyWorkspace(), 'http://github.com/o/r');
		expect(parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace, scroll: {} }))).toBeNull();
	});

	test('保存の往復で Workspace の形(タブの並び・表・id)は保たれる', () => {
		const { ws, webId } = threeTabs();
		const activeWeb = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], active: webId } } };
		const snap = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(activeWeb, {}));
		expect(snap!.workspace.groups).toEqual(activeWeb.groups);
		expect(snap!.workspace.focused).toBe(activeWeb.focused);
		expect(snap!.workspace.nextId).toBe(activeWeb.nextId);
		expect(activeTab(snap!.workspace).content).toEqual({ kind: 'web', url: URL_FILE });
		const kinds: TabContent['kind'][] = tabsOf(snap!.workspace).map((t) => t.content.kind);
		expect(kinds).toEqual(['document', 'web', 'empty']);
	});
});

// ---------------------------------------------------------------------------
// 契約9 の 3 Move Tab to New Window(2026-12-04 照合で固定)
// ---------------------------------------------------------------------------

describe('契約9 の 3 Move Tab to New Window: 新しい窓で同じ URL の Web のタブを開き、元のタブを閉じる', () => {
	const ROOT = 'file:///Users/x/repo';
	const isItem = (e: TabMenuEntry): e is TabMenuItem => 'id' in e;
	const enabledOf = (entries: TabMenuEntry[], id: TabMenuItemId) => {
		const item = entries.find((e) => isItem(e) && e.id === id) as TabMenuItem | undefined;
		expect(item, `menu has ${id}`).toBeDefined();
		return item!.enabled;
	};

	test('Web のタブの計画: path は null・root は今の root・url はその URL・元のタブは閉じている', () => {
		const { workspace: ws, tabId } = newWebTab(withDocument(), URL_FILE);
		const plan = planMoveTabToNewWindow(ws, tabId, ROOT);
		expect(plan).not.toBeNull();
		expect(plan).toEqual({ path: null, root: ROOT, url: URL_FILE, workspace: closeTab(ws, tabId) });
		expect(tabsOf(plan!.workspace).map((t) => t.content.kind)).toEqual(['document']);
		expect(ws.tabs[tabId].content, 'the input is not changed').toEqual({ kind: 'web', url: URL_FILE });
	});

	test('移すのは今の URL(タイトルは運ばない・戻る / 進むの履歴も運ばない=URL 1 つだけ)', () => {
		const made = newWebTab(withDocument(), URL_REPO);
		const ws = updateWebTab(made.workspace, made.tabId, URL_FILE, 'docs/a.md');
		const plan = planMoveTabToNewWindow(ws, made.tabId, ROOT);
		expect(plan!.url).toBe(URL_FILE);
		expect(Object.keys(plan!).sort()).toEqual(['path', 'root', 'url', 'workspace']);
	});

	test('最後の 1 つの Web のタブを移す → 元の窓は空のタブ 1 つ', () => {
		const { workspace: ws, tabId } = newWebTab(emptyWorkspace(), URL_REPO);
		const plan = planMoveTabToNewWindow(ws, tabId, ROOT);
		expect(plan!.url).toBe(URL_REPO);
		expect(activeTab(plan!.workspace).content).toEqual({ kind: 'empty' });
	});

	test("URL の無い Web のタブ(Open URL… の空のタブ)と root の無い窓(null / '')は null", () => {
		const empty = newWebTab(withDocument(), '');
		expect(planMoveTabToNewWindow(empty.workspace, empty.tabId, ROOT)).toBeNull();
		const { workspace: ws, tabId } = newWebTab(withDocument(), URL_REPO);
		expect(planMoveTabToNewWindow(ws, tabId, null)).toBeNull();
		expect(planMoveTabToNewWindow(ws, tabId, '')).toBeNull();
	});

	test('文書・空のタブの計画は今のまま(url のキーを持たない)。terminal は null のまま', () => {
		const ws = withDocument('file:///Users/x/repo/a.md');
		const docPlan = planMoveTabToNewWindow(ws, activeTab(ws).id, ROOT);
		expect(docPlan).toEqual({ path: 'file:///Users/x/repo/a.md', root: ROOT, workspace: closeTab(ws, activeTab(ws).id) });
		expect(docPlan && 'url' in docPlan).toBe(false);
		const emptyWs = emptyWorkspace();
		const emptyPlan = planMoveTabToNewWindow(emptyWs, activeTab(emptyWs).id, ROOT);
		expect(emptyPlan).toEqual({ path: null, root: ROOT, workspace: closeTab(emptyWs, activeTab(emptyWs).id) });
		const term = newTerminalTab(withDocument());
		expect(planMoveTabToNewWindow(term.workspace, term.tabId, ROOT)).toBeNull();
	});

	test('Window ▸ Move Tab to New Window は Web のタブが表なら有効(root があるとき)', () => {
		const { workspace: ws } = newWebTab(withDocument(), URL_REPO);
		expect(canMoveTabToNewWindow(ws, ROOT)).toBe(true);
		expect(canMoveTabToNewWindow(ws, null)).toBe(false);
		const empty = newWebTab(withDocument(), '');
		expect(canMoveTabToNewWindow(empty.workspace, ROOT)).toBe(false);
	});

	test('タブの右クリック: Web のタブでは Move Tab to New Window が有効・Copy Path と Reveal in Finder は無効', () => {
		const { workspace: ws, tabId } = newWebTab(withDocument(), URL_REPO);
		const entries = buildTabMenu(ws, tabId);
		expect(enabledOf(entries, 'move-tab-to-new-window')).toBe(true);
		expect(enabledOf(entries, 'copy-path')).toBe(false);
		expect(enabledOf(entries, 'reveal-in-finder')).toBe(false);
		expect(enabledOf(entries, 'close')).toBe(true);
		const empty = newWebTab(withDocument(), '');
		expect(enabledOf(buildTabMenu(empty.workspace, empty.tabId), 'move-tab-to-new-window')).toBe(false);
	});
});
