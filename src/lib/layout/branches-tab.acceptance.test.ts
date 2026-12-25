/**
 * 要件96(ブランチのツリーのタブ)段階1 の受け入れテスト — タブの中身の種類 `branches` と復元・新しい窓へ運ぶ純関数
 * (docs/requirements/req-96.md 契約1 / AC-96-1・AC-96-2。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * ```ts
 * // src/lib/layout/tab-content.ts
 * export type BranchesContent = { kind: 'branches' };
 * export const BRANCHES_TAB_TITLE = 'Branches';
 * CONTENT_KINDS.branches = { kind: 'branches', title: () => BRANCHES_TAB_TITLE, tooltip: () => null, replaceable: () => false, onSplit: 'empty',
 *                            closeConfirm: () => 'none', whenHidden: () => 'keep', keepMounted: true }
 * isTabContent({ kind: 'branches' }) === true(余計な欄は無視)・sameContent(branches, branches) === true(1 つの窓に 1 つ)
 * // src/lib/layout/branches-tab.ts
 * export function newBranchesTab(ws): { workspace; tabId }     // 今のタブの右隣(今のタブが空なら置き換える)
 * export function findBranchesTab(ws): TabId | null
 * export function openBranchesTab(ws): { workspace; tabId }    // あれば表にする(新しいタブを作らない)、無ければ newBranchesTab
 * // src/lib/layout/tabs.ts
 * planMoveTabToNewWindow(ws, <branches>, root) → { path: null, root, branches: true, workspace: closeTab(ws, tabId) }
 * // src/lib/layout/tab-menu.ts
 * export const MENU_BRANCHES_EVENT = 'menu_branches';
 * buildTabMenu(ws, <branches>): move-tab-to-new-window 有効・copy-path / reveal-in-finder 無効・close 有効
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - `sameContent(branches, branches)` は真(契約1 の 1「1 つの窓に 1 つ」の材料。openBranchesTab が既にあるタブを表にする)
 * - keepMounted=true(表でない間も部品を持ち続ける。fetch はタブを開いたときと Refresh だけなので、表に戻ったとき描き直すだけで済む)
 * - Move Tab to New Window は有効(契約1 の 2)。新しい窓は `branches: true` で開き、こちらのタブは閉じる(web と同じ流れ)
 */
import { describe, expect, test } from 'vitest';
import {
	BRANCHES_TAB_TITLE,
	CONTENT_KINDS,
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
	type ContentContext,
	type ContentKindDefinition,
	type TabContent,
} from './tab-content';
import { activeTab, emptyWorkspace, newTerminalTab, newWebTab, openDocument, planMoveTabToNewWindow, tabsOf, type Workspace } from './tabs';
import { findBranchesTab, newBranchesTab, openBranchesTab } from './branches-tab';
import { MENU_BRANCHES_EVENT, buildTabMenu, type TabMenuItem } from './tab-menu';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';
import { CJK } from '$lib/cjk.testkit';

const clean: ContentContext = { isDirty: () => false };
const BRANCHES: TabContent = { kind: 'branches' };
const DOC = 'file:///r/a.md';
const DOC2 = 'file:///r/b.md';
const ROOT = 'file:///r';

function withDoc(): { ws: Workspace; docTab: string } {
	const r = openDocument(emptyWorkspace(), DOC, 'new-tab', clean);
	return { ws: r.workspace, docTab: r.tabId };
}

// ---------------------------------------------------------------------------
// 契約1 の 1 — 種類 branches の決めごと
// ---------------------------------------------------------------------------

describe('AC-96-1: 中身の種類 branches の決めごと(契約1)', () => {
	test('CONTENT_KINDS に branches の行がある(branches・document・empty・terminal・tmux・web)', () => {
		// 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 4): claude-attach の行を足す(値は claude-attach-tab.req102.acceptance.test.ts)。
		// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1・2): shortcuts の行を足す(値は shortcuts-tab.req130.acceptance.test.ts)。
		expect(Object.keys(CONTENT_KINDS).sort()).toEqual(['branches', 'claude-attach', 'document', 'empty', 'shortcuts', 'terminal', 'tmux', 'web']);
		const row = (CONTENT_KINDS as Record<string, ContentKindDefinition>).branches;
		expect(row.kind).toBe('branches');
		expect(kindOf(BRANCHES).kind).toBe('branches');
	});

	test('見出しは Branches(英語)・説明は無い', () => {
		expect(BRANCHES_TAB_TITLE).toBe('Branches');
		expect(contentTitle(BRANCHES)).toBe('Branches');
		expect(CJK.test(contentTitle(BRANCHES))).toBe(false);
		expect(contentTooltip(BRANCHES)).toBeNull();
	});

	test('置き換えてはいけない(ツリーのクリックは新しいタブ)。未保存の判定は呼ばれない', () => {
		let asked = 0;
		const ctx: ContentContext = {
			isDirty: () => {
				asked++;
				return false;
			},
		};
		expect(isReplaceable(BRANCHES, ctx)).toBe(false);
		expect(asked).toBe(0);
	});

	test('閉じるときの確認は none(契約1 の 2)。terminal は terminal のまま', () => {
		expect(closeConfirmOf(BRANCHES, clean)).toBe('none');
		expect(closeConfirmOf(BRANCHES, { isDirty: () => true })).toBe('none');
		expect(closeConfirmOf({ kind: 'terminal' }, clean)).toBe('terminal');
	});

	test('表でないあいだも部品を持ち続け(keepMounted)、負荷は止めない(keep)・分割は複製しない(empty=契約1 の 2)', () => {
		expect(CONTENT_KINDS.branches.keepMounted).toBe(true);
		expect(keepsMounted(BRANCHES)).toBe(true);
		expect(hiddenPolicyOf(BRANCHES)).toBe('keep');
		expect(CONTENT_KINDS.branches.onSplit).toBe('empty');
	});

	test('documentUriOf は null・sameContent は branches どうしで真(1 つの窓に 1 つ)', () => {
		expect(documentUriOf(BRANCHES)).toBeNull();
		expect(sameContent(BRANCHES, { kind: 'branches' })).toBe(true);
		expect(sameContent(BRANCHES, { kind: 'empty' })).toBe(false);
		expect(sameContent(BRANCHES, { kind: 'terminal' })).toBe(false);
		expect(sameContent({ kind: 'terminal' }, { kind: 'terminal' })).toBe(false);
	});

	test('View ▸ Branches のイベント名は menu.rs と同じ綴り', () => {
		expect(MENU_BRANCHES_EVENT).toBe('menu_branches');
	});
});

// ---------------------------------------------------------------------------
// 契約1 の 2 — 保存値の形と復元
// ---------------------------------------------------------------------------

describe('AC-96-2: isTabContent と復元は branches の種類を保つ(契約1 の 2)', () => {
	test('isTabContent({ kind: "branches" }) は真(余計な欄は無視)。知らない種類は偽', () => {
		expect(isTabContent({ kind: 'branches' })).toBe(true);
		expect(isTabContent({ kind: 'branches', showMerged: true })).toBe(true);
		expect(isTabContent({ kind: 'branch' })).toBe(false);
		expect(isTabContent({ kind: 'agent' })).toBe(false);
		expect(() => kindOf({ kind: 'agent' } as unknown as TabContent)).toThrow();
	});

	function snapshotWithTabs(tabs: Record<string, unknown>, order: string[]): string {
		return JSON.stringify({
			version: 1,
			workspace: {
				version: 1,
				tree: { type: 'group', group: 'g1' },
				groups: { g1: { id: 'g1', tabs: order, active: order[0] } },
				tabs,
				focused: 'g1',
				nextId: order.length + 1,
			},
			scroll: {},
		});
	}

	test('起動し直しの控えから branches のタブが種類を保って戻る(terminal は empty のまま)', () => {
		const raw = snapshotWithTabs(
			{
				t1: { id: 't1', content: { kind: 'document', uri: DOC } },
				t2: { id: 't2', content: { kind: 'terminal' } },
				t3: { id: 't3', content: { kind: 'branches', extra: 1 } },
			},
			['t1', 't2', 't3']
		);
		const snap = parseWorkspaceSnapshot(raw);
		expect(snap).not.toBeNull();
		const ws = snap!.workspace;
		expect(ws.groups.g1.tabs).toEqual(['t1', 't2', 't3']);
		expect(ws.tabs.t1.content).toEqual({ kind: 'document', uri: DOC });
		expect(ws.tabs.t2.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t3.content).toEqual({ kind: 'branches' });
		expect(findBranchesTab(ws)).toBe('t3');
	});

	test('serialize → parse の往復で branches のタブが残る', () => {
		const { ws } = withDoc();
		const { workspace, tabId } = newBranchesTab(ws);
		const back = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(workspace, {}));
		expect(back).not.toBeNull();
		expect(back!.workspace.tabs[tabId].content).toEqual({ kind: 'branches' });
		expect(findBranchesTab(back!.workspace)).toBe(tabId);
	});
});

// ---------------------------------------------------------------------------
// 契約1 の 1 — タブの作り方・探し方・表にする
// ---------------------------------------------------------------------------

describe('AC-96-1: newBranchesTab / findBranchesTab / openBranchesTab(契約1 の 1)', () => {
	test('今のタブが空なら置き換える(同じ id)。文書が表なら右隣に作って表にする', () => {
		const empty = emptyWorkspace();
		const emptyId = tabsOf(empty)[0].id;
		const a = newBranchesTab(empty);
		expect(a.tabId).toBe(emptyId);
		expect(a.workspace.tabs[emptyId].content).toEqual({ kind: 'branches' });
		expect(tabsOf(a.workspace)).toHaveLength(1);

		const { ws, docTab } = withDoc();
		const b = newBranchesTab(ws);
		expect(b.tabId).not.toBe(docTab);
		const order = tabsOf(b.workspace).map((t) => t.id);
		expect(order.indexOf(b.tabId)).toBe(order.indexOf(docTab) + 1);
		expect(b.workspace.groups[b.workspace.focused].active).toBe(b.tabId);
		expect(b.workspace.tabs[b.tabId].content).toEqual({ kind: 'branches' });
		expect(ws.tabs[b.tabId]).toBeUndefined();
	});

	test('findBranchesTab は branches のタブだけ(無ければ null)', () => {
		const { ws } = withDoc();
		expect(findBranchesTab(ws)).toBeNull();
		const t = newTerminalTab(ws);
		expect(findBranchesTab(t.workspace)).toBeNull();
		const b = newBranchesTab(t.workspace);
		expect(findBranchesTab(b.workspace)).toBe(b.tabId);
	});

	test('openBranchesTab: 無ければ作る・あれば同じタブを表にする(2 回目に新しいタブを作らない)', () => {
		const { ws, docTab } = withDoc();
		const first = openBranchesTab(ws);
		expect(first.workspace.tabs[first.tabId].content).toEqual({ kind: 'branches' });
		expect(tabsOf(first.workspace)).toHaveLength(2);
		// 別の文書を開いて表を移す
		const other = openDocument(first.workspace, DOC2, 'new-tab', clean);
		expect(activeTab(other.workspace).id).toBe(other.tabId);
		const second = openBranchesTab(other.workspace);
		expect(second.tabId).toBe(first.tabId);
		expect(tabsOf(second.workspace)).toHaveLength(3);
		expect(activeTab(second.workspace).id).toBe(first.tabId);
		expect(second.workspace.groups[second.workspace.focused].active).toBe(first.tabId);
		expect(second.workspace.tabs[docTab].content).toEqual({ kind: 'document', uri: DOC });
		expect(tabsOf(second.workspace).filter((t) => t.content.kind === 'branches')).toHaveLength(1);
	});

	test('openBranchesTab: 空のタブしか無ければそれを置き換える', () => {
		const empty = emptyWorkspace();
		const id = tabsOf(empty)[0].id;
		const r = openBranchesTab(empty);
		expect(r.tabId).toBe(id);
		expect(tabsOf(r.workspace)).toHaveLength(1);
	});
});

// ---------------------------------------------------------------------------
// 契約1 の 2 — 新しい窓へ運ぶ・右クリック
// ---------------------------------------------------------------------------

describe('AC-96-2: branches のタブは新しい窓へ運べる(契約1 の 2)。文書・web の形は変えない', () => {
	test('planMoveTabToNewWindow は { path: null, root, branches: true, workspace: 閉じた後 }', () => {
		const { ws, docTab } = withDoc();
		const b = newBranchesTab(ws);
		const plan = planMoveTabToNewWindow(b.workspace, b.tabId, ROOT);
		expect(plan).not.toBeNull();
		expect(plan!.path).toBeNull();
		expect(plan!.root).toBe(ROOT);
		expect((plan as { branches?: boolean }).branches).toBe(true);
		expect((plan as { url?: string }).url).toBeUndefined();
		expect(tabsOf(plan!.workspace).map((t) => t.id)).toEqual([docTab]);
		expect(b.workspace.tabs[b.tabId]).toBeDefined();
	});

	test('root が無ければ null(今までどおり)。文書・web の plan に branches の欄は付かない。terminal / tmux は null のまま', () => {
		const { ws, docTab } = withDoc();
		const b = newBranchesTab(ws);
		expect(planMoveTabToNewWindow(b.workspace, b.tabId, null)).toBeNull();
		expect(planMoveTabToNewWindow(b.workspace, b.tabId, '')).toBeNull();
		const doc = planMoveTabToNewWindow(b.workspace, docTab, ROOT)!;
		expect(doc.path).toBe(DOC);
		expect('branches' in doc).toBe(false);
		const w = newWebTab(b.workspace, 'https://example.com/');
		const web = planMoveTabToNewWindow(w.workspace, w.tabId, ROOT)!;
		expect(web.url).toBe('https://example.com/');
		expect('branches' in web).toBe(false);
		const t = newTerminalTab(b.workspace);
		expect(planMoveTabToNewWindow(t.workspace, t.tabId, ROOT)).toBeNull();
	});

	test('buildTabMenu: Move Tab to New Window / Close は有効・Copy Path / Reveal in Finder は無効', () => {
		const { ws } = withDoc();
		const b = newBranchesTab(ws);
		const items = buildTabMenu(b.workspace, b.tabId).filter((e): e is TabMenuItem => !('separator' in e));
		const byId = Object.fromEntries(items.map((i) => [i.id, i.enabled]));
		expect(byId['move-tab-to-new-window']).toBe(true);
		expect(byId['copy-path']).toBe(false);
		expect(byId['reveal-in-finder']).toBe(false);
		expect(byId.close).toBe(true);
	});
});
