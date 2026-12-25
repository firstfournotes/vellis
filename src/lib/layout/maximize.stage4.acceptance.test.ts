/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段「グループの最大化」・起案時判断 (af)(ag)・契約21)—
 * **最大化の純関数・タブのメニュー・tab_state・保存の形**(unit プロジェクト)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // src/lib/layout/tabs.ts
 * export interface Workspace { …; maximized?: GroupId }     // 任意の欄。無い / undefined = 最大化していない(既存の toEqual を壊さない)
 * // src/lib/layout/group-tree.ts
 * export function toggleMaximize(ws: Workspace): Workspace;   // フォーカス中のグループを最大化 ⇄ 戻す。グループが 1 つ → 同じ参照
 * export function maximizedGroup(ws: Workspace): GroupId | null;   // 最大化中のグループ(葉に無い id は null)
 * // src/lib/layout/tab-menu.ts
 * export const MENU_MAXIMIZE_GROUP_EVENT = 'menu_maximize_group';   // Rust の MENU_MAXIMIZE_GROUP_EVENT と同じ綴り
 * TabMenuItemId に 'maximize-group'・TAB_MENU_LABELS['maximize-group'] = 'Maximize Group'
 * buildTabMenu: split-right, split-down, maximize-group / ─ / move-to-… (split の組の末尾に足す。有効 = グループが 2 つ以上)
 * // src/lib/layout/tab-state.ts
 * TabState に maximize_group: boolean(= leafOrder(ws.tree).length > 1)
 * // src/lib/layout/workspace-persist.ts
 * parseWorkspaceSnapshot は `maximized` を読まない(復元した Workspace は最大化していない)
 * ```
 *
 * (af) の「比率は戻る」は、最大化が `sizes` を書き換えないこと(木は同じ)で保証する。描く側(MainArea)が `maximized` の
 * グループだけを見せる(他は hidden・中身は描いたまま)。描き方は MainArea.maximize.wiring.test.ts、store の規則
 * (フォーカスが別のグループへ移る・木が変わる → 最大化を解く)は workspace.maximize.wiring.test.ts。
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - `maximized` は Workspace の任意の欄(グループの id)。store に別の状態を持たせない(1 つの純データで描ける・テストしやすい)。
 *   欄が無いときの形を既存のまま保つので、`emptyWorkspace()` ほかの既存の toEqual は影響を受けない
 * - 再読み込みの復元は最大化を**覚えない**(保存の形は読み捨て)。理由= 起動直後に他のグループが隠れているのは、どこに何が
 *   あるかが見えず戸惑う。最大化は一時の見方で、VS Code も maximized は復元しない
 * - メニューの文言はトグルでも 'Maximize Group' の 1 つ(VS Code の Toggle Maximize Editor Group と同じ考え。最大化中に
 *   押せば戻る。チェック印は付けない= CheckMenuItem にしない)
 * - タブの右クリックの位置は split-right / split-down の直後(同じ組= グループの形を変える操作)
 * - グループが 1 つのときは灰色(最大化しても見た目が変わらない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `toggleMaximize` / `maximizedGroup` が無い(import は undefined → 呼ぶと TypeError)・`maximize-group` がメニューに無い・
 *   `MENU_MAXIMIZE_GROUP_EVENT` が無い・tabState に `maximize_group` が無い → 保存の節(読み捨て)以外は赤。
 *   保存の節は「maximized を書いた JSON を読んでも maximizedGroup が null」で、実装前は maximizedGroup が無いので赤
 */
import { describe, expect, it } from 'vitest';
import * as groupTree from './group-tree';
import * as tabMenu from './tab-menu';
import { activeTab, emptyWorkspace, openDocument, type Workspace } from './tabs';
import { leafOrder, splitGroup, focusGroup, type Size } from './group-tree';
import { buildTabMenu, type TabMenuEntry, type TabMenuItem } from './tab-menu';
import { tabState } from './tab-state';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';

type Max = {
	toggleMaximize: (ws: Workspace) => Workspace;
	maximizedGroup: (ws: Workspace) => string | null;
};
const { toggleMaximize, maximizedGroup } = groupTree as unknown as Max;
const MENU_MAXIMIZE_GROUP_EVENT = (tabMenu as unknown as { MENU_MAXIMIZE_GROUP_EVENT: string }).MENU_MAXIMIZE_GROUP_EVENT;
const LABELS = tabMenu.TAB_MENU_LABELS as unknown as Record<string, string>;

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const AREA: Size = { width: 1000, height: 600 };

const isItem = (e: TabMenuEntry): e is TabMenuItem => 'id' in e;
const ids = (entries: TabMenuEntry[]): string[] => entries.map((e) => (isItem(e) ? e.id : '─'));
const itemOf = (entries: TabMenuEntry[], id: string): TabMenuItem => {
	const found = entries.find((e) => isItem(e) && e.id === id);
	if (!found || !isItem(found)) throw new Error(`no item ${id} in ${ids(entries).join(', ')}`);
	return found;
};

/** A | B(右・フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId };
}

describe('(af) toggleMaximize / maximizedGroup: フォーカス中のグループを最大化 ⇄ 戻す', () => {
	it('2 グループ: toggle → maximizedGroup = フォーカス中(右)。木・sizes・groups・tabs・focused は同じ', () => {
		const { ws, right } = twoColumns();
		expect(maximizedGroup(ws)).toBeNull();
		const max = toggleMaximize(ws);
		expect(maximizedGroup(max)).toBe(right);
		expect(max.tree).toEqual(ws.tree);
		expect(max.groups).toEqual(ws.groups);
		expect(max.tabs).toEqual(ws.tabs);
		expect(max.focused).toBe(right);
		expect(max.nextId).toBe(ws.nextId);
	});
	it('もう一度 toggle → 戻る(maximizedGroup null・比率は元のまま)', () => {
		const { ws } = twoColumns();
		const back = toggleMaximize(toggleMaximize(ws));
		expect(maximizedGroup(back)).toBeNull();
		expect(back.tree).toEqual(ws.tree);
		expect(back.groups).toEqual(ws.groups);
		expect(back.focused).toBe(ws.focused);
	});
	it('左をフォーカスして toggle → 左が最大化', () => {
		const { ws, left } = twoColumns();
		const max = toggleMaximize(focusGroup(ws, left));
		expect(maximizedGroup(max)).toBe(left);
	});
	it('グループが 1 つ → 同じ参照(最大化しても何も変わらない)', () => {
		const ws = emptyWorkspace();
		expect(toggleMaximize(ws)).toBe(ws);
		expect(maximizedGroup(ws)).toBeNull();
	});
	it('最大化していない Workspace の形は既存のまま(maximized の欄は無いか undefined)', () => {
		const { ws } = twoColumns();
		expect((ws as { maximized?: string }).maximized).toBeUndefined();
		const back = toggleMaximize(toggleMaximize(ws));
		expect((back as { maximized?: string }).maximized).toBeUndefined();
		expect(back).toEqual(ws);
	});
	it('maximizedGroup: 葉に無い id が入っていても null(壊れた値の守り)', () => {
		const { ws } = twoColumns();
		expect(maximizedGroup({ ...ws, maximized: 'g999' } as Workspace)).toBeNull();
	});
});

describe('(ag) タブの右クリック: Maximize Group が Split Down の直後に入る', () => {
	it('MENU_MAXIMIZE_GROUP_EVENT = menu_maximize_group(Rust と同じ綴り・他と別)', () => {
		expect(MENU_MAXIMIZE_GROUP_EVENT).toBe('menu_maximize_group');
		const all = [
			tabMenu.MENU_CLOSE_TAB_EVENT,
			tabMenu.MENU_PREVIOUS_TAB_EVENT,
			tabMenu.MENU_NEXT_TAB_EVENT,
			tabMenu.MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT,
			// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約7・9・AC-111-6): File ▸ New Terminal Tab は
			// New Session… に替わった。前= tabMenu.MENU_NEW_TERMINAL_TAB_EVENT・後= tabMenu.MENU_NEW_SESSION_EVENT(どれとも別の綴りであることは同じ)。
			(tabMenu as unknown as Record<string, string>).MENU_NEW_SESSION_EVENT,
			tabMenu.MENU_SPLIT_RIGHT_EVENT,
			tabMenu.MENU_SPLIT_DOWN_EVENT,
			tabMenu.MENU_FOCUS_GROUP_EVENT,
			tabMenu.MENU_FOCUS_GROUP_DIRECTION_EVENT,
			MENU_MAXIMIZE_GROUP_EVENT
		];
		expect(new Set(all).size).toBe(all.length);
	});
	it("TAB_MENU_LABELS['maximize-group'] = 'Maximize Group'(英語)", () => {
		expect(LABELS['maximize-group']).toBe('Maximize Group');
	});
	it('2 グループ: 並びは … split-right, split-down, maximize-group, ─, move-to-right-group … で有効', () => {
		const { ws } = twoColumns();
		const entries = buildTabMenu(ws, activeTab(ws).id, AREA);
		const list = ids(entries);
		const at = list.indexOf('maximize-group');
		expect(at).toBeGreaterThan(0);
		expect(list[at - 1]).toBe('split-down');
		expect(list[at - 2]).toBe('split-right');
		expect(list[at + 1]).toBe('─');
		expect(list[at + 2]).toBe('move-to-right-group');
		expect(itemOf(entries, 'maximize-group')).toEqual({ id: 'maximize-group', label: 'Maximize Group', enabled: true });
		expect(list.filter((id) => id === 'maximize-group')).toHaveLength(1);
	});
	it('最大化中も同じ文言で有効(押せば戻る)', () => {
		const { ws } = twoColumns();
		const entries = buildTabMenu(toggleMaximize(ws), activeTab(ws).id, AREA);
		expect(itemOf(entries, 'maximize-group')).toEqual({ id: 'maximize-group', label: 'Maximize Group', enabled: true });
	});
	it('グループが 1 つ → 無効(入ってはいる)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const entries = buildTabMenu(ws, activeTab(ws).id, AREA);
		expect(itemOf(entries, 'maximize-group').enabled).toBe(false);
	});
	it('第3段a の並びはそのまま(close の組・move-left/right・split の組・move-to の組・new window・path)', () => {
		const { ws } = twoColumns();
		const list = ids(buildTabMenu(ws, activeTab(ws).id, AREA));
		expect(list.slice(0, 8)).toEqual(['close', 'close-others', 'close-to-the-right', 'close-all', '─', 'move-left', 'move-right', '─']);
		expect(list.slice(-4)).toEqual(['move-tab-to-new-window', '─', 'copy-path', 'reveal-in-finder']);
	});
});

describe('契約21: tab_state に maximize_group(View ▸ Maximize Group の灰色)', () => {
	it('2 グループ → true・1 グループ → false・最大化中も true', () => {
		const { ws } = twoColumns();
		const state = tabState(ws, 'file:///Users/a/notes', 'vellis-1', AREA) as unknown as Record<string, unknown>;
		expect(state.maximize_group).toBe(true);
		expect(state.split_right).toBe(true);
		const one = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		expect((tabState(one, null, 'vellis-1', AREA) as unknown as Record<string, unknown>).maximize_group).toBe(false);
		expect((tabState(toggleMaximize(ws), null, 'vellis-1', AREA) as unknown as Record<string, unknown>).maximize_group).toBe(true);
	});
});

describe('復元: 最大化は覚えない(parseWorkspaceSnapshot は maximized を読まない)', () => {
	it('最大化中の Workspace を serialize → parse すると maximizedGroup は null で、木・groups・tabs・focused は同じ', () => {
		const { ws } = twoColumns();
		const max = toggleMaximize(ws);
		const parsed = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(max, {}));
		expect(parsed).not.toBeNull();
		expect(maximizedGroup(parsed!.workspace)).toBeNull();
		expect(parsed!.workspace.tree).toEqual(ws.tree);
		expect(parsed!.workspace.groups).toEqual(ws.groups);
		expect(parsed!.workspace.tabs).toEqual(ws.tabs);
		expect(parsed!.workspace.focused).toBe(ws.focused);
		expect(leafOrder(parsed!.workspace.tree)).toHaveLength(2);
	});
	it('手で maximized を書いた JSON を読んでも最大化していない', () => {
		const { ws, right } = twoColumns();
		const raw = JSON.stringify({ version: 1, workspace: { ...ws, maximized: right }, scroll: {} });
		const parsed = parseWorkspaceSnapshot(raw);
		expect(parsed).not.toBeNull();
		expect(maximizedGroup(parsed!.workspace)).toBeNull();
		expect((parsed!.workspace as { maximized?: string }).maximized).toBeUndefined();
	});
});
