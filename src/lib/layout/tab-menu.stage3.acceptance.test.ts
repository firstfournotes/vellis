/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— タブの右クリックの第3段の項目・メニューのイベント名・Rust への状態の報告
 * (契約11 の 1・3・5・契約21 の「段 3」の行・AC-92-18・起案時判断 (x)(z)。unit プロジェクト)
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- src/lib/layout/tab-menu.ts(追記)---
 * // Rust → 前面の窓。menu.rs の同名の pub const と同じ綴り(acceptance_req92d.rs が両側から見る)
 * export const MENU_SPLIT_RIGHT_EVENT = 'menu_split_right';                     // View ▸ Split Right(Command + \)。payload 無し
 * export const MENU_SPLIT_DOWN_EVENT = 'menu_split_down';                       // View ▸ Split Down(Shift + Command + \)
 * export const MENU_FOCUS_GROUP_EVENT = 'menu_focus_group';                     // Window ▸ Focus Group N(Command + N)。payload = N(1〜9 の数)
 * export const MENU_FOCUS_GROUP_DIRECTION_EVENT = 'menu_focus_group_direction'; // Window ▸ Focus Group Left / Right / Above / Below。payload = 'left' | 'right' | 'above' | 'below'
 * export type TabMenuItemId =
 *   | 'close' | 'close-others' | 'close-to-the-right' | 'close-all'
 *   | 'move-left' | 'move-right'
 *   | 'split-right' | 'split-down'
 *   | 'move-to-right-group' | 'move-to-below-group' | `move-to-group:${number}`   // N = leafOrder の番号(1 から)
 *   | 'move-tab-to-new-window'
 *   | 'copy-path' | 'reveal-in-finder';
 * export const TAB_MENU_LABELS: Record<Exclude<TabMenuItemId, `move-to-group:${number}`>, string>;   // 既存の 9 つ + 'Split Right' / 'Split Down' / 'Move to Right Group' / 'Move to Below Group'
 * export function moveToGroupLabel(n: number): string;       // `Move to Group ${n}`
 * export function buildTabMenu(ws: Workspace, tabId: TabId, area?: Size | null): TabMenuEntry[];
 *   // 並び: close 系 4 / ─ / move-left・move-right / ─ / split-right・split-down / ─ / move-to-right-group・move-to-below-group・
 *   //       move-to-group:N(自分以外のグループを leafOrder の順に。グループが 1 つなら無し)/ ─ / move-tab-to-new-window / ─ / copy-path・reveal-in-finder
 *   // 有効: split-right / split-down = canSplit(ws, そのタブのグループ, …, area)(area 省略・null → 有効)。
 *   //       move-to-right-group / move-to-below-group = planMoveTab(ws, tabId, …, area) !== null。move-to-group:N = 常に有効。
 *   //       (x) ターミナルのタブも Move to … は有効(Move Tab to New Window だけ無効のまま)
 *
 * // --- src/lib/layout/tab-state.ts(変更)---
 * export interface TabState { label: string; move_tab_to_new_window: boolean; split_right: boolean; split_down: boolean }
 * export function tabState(ws: Workspace, rootUri: string | null, label: string, area?: Size | null): TabState;   // split_* = canSplit(ws, ws.focused, …, area)
 * export async function announceTabState(ws: Workspace, rootUri: string | null, area?: Size | null): Promise<void>;
 * export async function registerTabStateReporter(current: () => { ws: Workspace; rootUri: string | null; area?: Size | null }): Promise<() => void>;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - 第3段の項目は 1 つのメニューの中で「分割」と「移す」を別の組にし、Move Tab to New Window の前に置く(契約21 の表の順:
 *   Close … / Split Right / Split Down / Move to … / Move Tab to New Window / Copy Path / Reveal in Finder)。Move Left / Right は契約7 の 5 の組として今の位置のまま
 * - Move to Group N の N は左上から数えた番号(Command + N と同じ数え方・契約11 の 6)。自分のグループは出さない
 * - メニューの有効 / 無効のための大きさ(area)は呼ぶ側(MainArea)が測って渡す。純関数は px を知らないので、渡されなければ断らない
 * - 最小の大きさで分割できないときの「メニューの項目を押せなくする」(契約11 の 3)は、タブの右クリックは buildTabMenu の enabled、
 *   View ▸ Split Right / Down は tab_state の報告(Move Tab to New Window の灰色と同じ経路=Tauri command を足さない)
 */
import { describe, expect, test } from 'vitest';
import {
	MENU_CLOSE_TAB_EVENT,
	MENU_FOCUS_GROUP_DIRECTION_EVENT,
	MENU_FOCUS_GROUP_EVENT,
	MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT,
	MENU_NEXT_TAB_EVENT,
	MENU_PREVIOUS_TAB_EVENT,
	MENU_SPLIT_DOWN_EVENT,
	MENU_SPLIT_RIGHT_EVENT,
	TAB_MENU_LABELS,
	buildTabMenu,
	moveToGroupLabel,
	type TabMenuEntry,
	type TabMenuItem,
	type TabMenuItemId,
} from './tab-menu';
import { activeTab, closeTabs, emptyWorkspace, focusGroup as focusGroupViaTabs, newTerminalTab, openDocument, type Workspace } from './tabs';
import { canSplit, focusGroup, leafOrder, splitGroup, type Size } from './group-tree';
import { tabState } from './tab-state';

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';
const AREA: Size = { width: 1000, height: 600 };
/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

const isItem = (e: TabMenuEntry): e is TabMenuItem => 'id' in e;
const ids = (entries: TabMenuEntry[]) => entries.map((e) => (isItem(e) ? e.id : '─'));
const itemOf = (entries: TabMenuEntry[], id: string): TabMenuItem => {
	const item = entries.find((e) => isItem(e) && e.id === id) as TabMenuItem | undefined;
	expect(item, `menu has ${id}`).toBeDefined();
	return item!;
};
const enabledOf = (entries: TabMenuEntry[], id: string) => itemOf(entries, id).enabled;

void focusGroupViaTabs;

/** A・B・C を 1 つのグループに。表 = C。 */
function threeDocs(): Workspace {
	let ws = emptyWorkspace();
	ws = openDocument(ws, A, 'replace', clean).workspace;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	ws = openDocument(ws, C, 'new-tab', clean).workspace;
	return ws;
}

/** A | B(右・フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId };
}

// ---------------------------------------------------------------------------
// AC-92-18 — イベント名
// ---------------------------------------------------------------------------

describe('AC-92-18・契約21(段 3): メニューのイベント名は Rust と同じ綴り(snake_case・menu_ の頭)で互いに別', () => {
	test('4 つのイベント名は値固定', () => {
		expect(MENU_SPLIT_RIGHT_EVENT).toBe('menu_split_right');
		expect(MENU_SPLIT_DOWN_EVENT).toBe('menu_split_down');
		expect(MENU_FOCUS_GROUP_EVENT).toBe('menu_focus_group');
		expect(MENU_FOCUS_GROUP_DIRECTION_EVENT).toBe('menu_focus_group_direction');
	});

	test('第2段のイベント名と重ならない', () => {
		const all = [
			MENU_CLOSE_TAB_EVENT,
			MENU_PREVIOUS_TAB_EVENT,
			MENU_NEXT_TAB_EVENT,
			MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT,
			MENU_SPLIT_RIGHT_EVENT,
			MENU_SPLIT_DOWN_EVENT,
			MENU_FOCUS_GROUP_EVENT,
			MENU_FOCUS_GROUP_DIRECTION_EVENT,
		];
		expect(new Set(all).size).toBe(all.length);
		for (const name of all) expect(name).toMatch(/^menu_[a-z_]+$/);
	});
});

// ---------------------------------------------------------------------------
// 契約21(段 3)・契約11 の 1・5 — 項目と並び
// ---------------------------------------------------------------------------

describe('契約21(段 3): タブの右クリックに Split Right / Split Down / Move to … が入る', () => {
	test('英語の文言は値固定(要件51)', () => {
		expect(TAB_MENU_LABELS['split-right']).toBe('Split Right');
		expect(TAB_MENU_LABELS['split-down']).toBe('Split Down');
		expect(TAB_MENU_LABELS['move-to-right-group']).toBe('Move to Right Group');
		expect(TAB_MENU_LABELS['move-to-below-group']).toBe('Move to Below Group');
		expect(moveToGroupLabel(1)).toBe('Move to Group 1');
		expect(moveToGroupLabel(9)).toBe('Move to Group 9');
		for (const label of Object.values(TAB_MENU_LABELS)) expect(CJK.test(label)).toBe(false);
		// 第2段の文言は変わらない
		expect(TAB_MENU_LABELS.close).toBe('Close');
		expect(TAB_MENU_LABELS['move-tab-to-new-window']).toBe('Move Tab to New Window');
	});

	test('グループ 1 つの並び: Close 系 4・─・Move Left / Right・─・Split Right / Down・─・Move to Right / Below Group・─・Move Tab to New Window・─・Copy Path・Reveal in Finder', () => {
		const ws = threeDocs();
		const entries = buildTabMenu(ws, activeTab(ws).id);
		expect(ids(entries)).toEqual([
			'close',
			'close-others',
			'close-to-the-right',
			'close-all',
			'─',
			'move-left',
			'move-right',
			'─',
			'split-right',
			'split-down',
			// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): Split Down の直後に Maximize Group(maximize.stage4.acceptance.test.ts が有効 / 無効を見る)。
			'maximize-group',
			'─',
			'move-to-right-group',
			'move-to-below-group',
			'─',
			'move-tab-to-new-window',
			'─',
			'copy-path',
			'reveal-in-finder',
		]);
		for (const e of entries) {
			if (isItem(e) && !e.id.startsWith('move-to-group:')) expect(e.label).toBe(TAB_MENU_LABELS[e.id as keyof typeof TAB_MENU_LABELS]);
		}
	});

	test('グループが 2 つ以上: Move to Below Group の直後に、自分以外のグループの Move to Group N(左上から数えた番号)', () => {
		const { ws, left, right } = twoColumns();
		const fromRight = buildTabMenu(ws, ws.groups[right].active);
		const moveIds = ids(fromRight).filter((id) => id.startsWith('move-to-group:'));
		expect(moveIds).toEqual(['move-to-group:1']);
		expect(itemOf(fromRight, 'move-to-group:1').label).toBe('Move to Group 1');
		expect(enabledOf(fromRight, 'move-to-group:1')).toBe(true);
		const at = ids(fromRight).indexOf('move-to-group:1');
		expect(ids(fromRight)[at - 1]).toBe('move-to-below-group');
		expect(ids(fromRight)[at + 1]).toBe('─');
		expect(ids(fromRight)[at + 2]).toBe('move-tab-to-new-window');

		const fromLeft = buildTabMenu(ws, ws.groups[left].active);
		expect(ids(fromLeft).filter((id) => id.startsWith('move-to-group:'))).toEqual(['move-to-group:2']);
		expect(itemOf(fromLeft, 'move-to-group:2').label).toBe('Move to Group 2');
	});

	test('3 つのグループ: 真ん中のタブのメニューには Group 1 と Group 3(順に)', () => {
		const { ws, right } = twoColumns();
		const third = splitGroup(ws, right, 'down');
		const w3 = openDocument(third.workspace, C, 'replace', clean).workspace;
		expect(leafOrder(w3.tree)).toHaveLength(3);
		const middle = buildTabMenu(w3, w3.groups[right].active);
		expect(ids(middle).filter((id) => id.startsWith('move-to-group:'))).toEqual(['move-to-group:1', 'move-to-group:3']);
	});

	test('知らない id → []。ws は変えない', () => {
		const { ws } = twoColumns();
		const before = JSON.stringify(ws);
		expect(buildTabMenu(ws, 'nope')).toEqual([]);
		buildTabMenu(ws, activeTab(ws).id, AREA);
		expect(JSON.stringify(ws)).toBe(before);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 3・5・(x)(z) — 有効 / 無効
// ---------------------------------------------------------------------------

describe('有効 / 無効: 分割は最小の大きさ、Move to Right / Below Group は planMoveTab、ターミナルも移せる', () => {
	test('area を渡さなければ Split Right / Down は有効。渡せば canSplit に従う', () => {
		let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const noArea = buildTabMenu(ws, activeTab(ws).id);
		expect(enabledOf(noArea, 'split-right')).toBe(true);
		expect(enabledOf(noArea, 'split-down')).toBe(true);
		for (let i = 0; i < 3; i++) ws = splitGroup(ws, ws.focused, 'right').workspace; // 4 列
		ws = openDocument(ws, B, 'replace', clean).workspace;
		expect(canSplit(ws, ws.focused, 'right', AREA)).toBe(false);
		const narrow = buildTabMenu(ws, activeTab(ws).id, AREA);
		expect(enabledOf(narrow, 'split-right')).toBe(false);
		expect(enabledOf(narrow, 'split-down')).toBe(true);
		expect(enabledOf(buildTabMenu(ws, activeTab(ws).id, null), 'split-right')).toBe(true);
	});

	test('Move to Right / Below Group: タブ 1 つだけのグループで隣が無ければ無効((z) で形が変わらない)。タブが 2 つあれば有効(割って移す)', () => {
		const one = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const alone = buildTabMenu(one, activeTab(one).id, AREA);
		expect(enabledOf(alone, 'move-to-right-group')).toBe(false);
		expect(enabledOf(alone, 'move-to-below-group')).toBe(false);
		const two = openDocument(one, B, 'new-tab', clean).workspace;
		const pair = buildTabMenu(two, activeTab(two).id, AREA);
		expect(enabledOf(pair, 'move-to-right-group')).toBe(true);
		expect(enabledOf(pair, 'move-to-below-group')).toBe(true);
	});

	test('隣があれば、タブ 1 つだけのグループでも Move to Right Group は有効(左のタブを右へ)', () => {
		const { ws, left } = twoColumns();
		const entries = buildTabMenu(ws, ws.groups[left].active, AREA);
		expect(enabledOf(entries, 'move-to-right-group')).toBe(true);
		expect(enabledOf(entries, 'move-to-below-group')).toBe(false); // 下には無く、唯一のタブ
	});

	// 実装後の直し(2026-12-03・implementer の異論 2): newTerminalTab は今のタブの右に足すので、右のグループは [B, terminal] の 2 つ。
	// 右端で隣は無いが唯一のタブではないので、(z) どおり「右へ割って移す」= Move to Right Group は有効(1000 / 3 ≥ 240)。
	// 以前は「terminal だけのグループ」と思い込んで無効を期待していた(テストの前提の誤り)。
	test('(x) 確定: ターミナルのタブは Move to … が有効(右は (z) の分割)。Move Tab to New Window は無効のまま', () => {
		const { ws, right } = twoColumns();
		const t = newTerminalTab(ws).workspace; // 右のグループ= [B, terminal](terminal が表)
		const term = activeTab(t).id;
		expect(t.groups[right].tabs).toHaveLength(2);
		const entries = buildTabMenu(t, term, AREA);
		expect(enabledOf(entries, 'move-to-group:1')).toBe(true);
		expect(enabledOf(entries, 'move-to-right-group')).toBe(true); // 右端で隣は無いが、唯一のタブでないので右へ割って移す((z))
		expect(enabledOf(entries, 'move-to-below-group')).toBe(true);
		expect(enabledOf(entries, 'move-tab-to-new-window')).toBe(false);
		expect(enabledOf(entries, 'split-right')).toBe(true);
	});

	test('(z) 唯一のタブのターミナルは、隣が無い向きには移せない(割って移すと元が空になる)', () => {
		const one = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const t = newTerminalTab(one).workspace; // [A, terminal] の 1 グループ
		const tabA = Object.values(t.tabs).find((tab) => tab.content.kind === 'document' && tab.content.uri === A)!.id;
		const onlyTerm = closeTabs(t, [tabA]); // A を閉じて terminal だけ
		const term = activeTab(onlyTerm).id;
		expect(onlyTerm.tabs[term]?.content.kind).toBe('terminal');
		const entries = buildTabMenu(onlyTerm, term, AREA);
		expect(enabledOf(entries, 'move-to-right-group')).toBe(false);
		expect(enabledOf(entries, 'move-to-below-group')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 3 — View ▸ Split Right / Down の灰色は tab_state の報告で
// ---------------------------------------------------------------------------

describe('tabState: Rust へ渡す形に split_right / split_down が入る(フォーカス中のグループの canSplit)', () => {
	test('グループ 1 つ・area なし → 両方 true。move_tab_to_new_window は今のまま', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		expect(tabState(ws, 'file:///Users/a/notes', 'vellis-1')).toEqual({
			label: 'vellis-1',
			move_tab_to_new_window: true,
			split_right: true,
			split_down: true,
			// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): maximize_group(グループが 1 つなら false)。
			maximize_group: false,
		});
	});

	test('4 列の右端がフォーカス・1000 × 600 → split_right は false・split_down は true', () => {
		let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		for (let i = 0; i < 3; i++) ws = splitGroup(ws, ws.focused, 'right').workspace;
		const state = tabState(ws, 'file:///Users/a/notes', 'main', AREA);
		expect(state.split_right).toBe(false);
		expect(state.split_down).toBe(true);
		// フォーカスを左端へ移しても同じ行なので同じ判定
		expect(tabState(focusGroup(ws, leafOrder(ws.tree)[0]), 'file:///Users/a/notes', 'main', AREA).split_right).toBe(false);
	});

	test('3 行の下端がフォーカス → split_down は false', () => {
		let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		for (let i = 0; i < 2; i++) ws = splitGroup(ws, ws.focused, 'down').workspace;
		// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): maximize_group(3 行=グループが複数なら true)。
		expect(tabState(ws, null, 'main', AREA)).toEqual({ label: 'main', move_tab_to_new_window: false, split_right: true, split_down: false, maximize_group: true });
	});
});

// 型の確認(コンパイル時): TabMenuItemId に第3段の id が入っている。
const _ids: TabMenuItemId[] = ['split-right', 'split-down', 'move-to-right-group', 'move-to-below-group', 'move-to-group:1'];
void _ids;
