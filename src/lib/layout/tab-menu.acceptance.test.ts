/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— タブの右クリックと、メニューのイベント名
 * (契約7 の 5・契約10 の 3・契約17 の 3・契約21 の第2段の分・AC-92-13・AC-92-18)(unit プロジェクト)
 *
 * タブの右クリック: Close / Close Others / Close to the Right / Close All / ─ / Move Left / Move Right / ─ /
 * Move Tab to New Window / ─ / Copy Path / Reveal in Finder(契約21 の表のうち第2段の分。Split Right / Split Down / Move to … は第3段)。
 * Rust のメニュー(File ▸ Close Tab・Window ▸ Show Previous / Next Tab・Window ▸ Move Tab to New Window)は、押されたら前面の窓へ
 * イベントを送る。イベント名は menu.rs の同名の `pub const` と同じ綴り(acceptance_req92b.rs が両側から見る)。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- 新規 src/lib/layout/tab-menu.ts ---
 * import type { TabId, Workspace } from './tabs';
 * // Rust → 前面の窓(payload 無し)。menu.rs の MENU_CLOSE_TAB_EVENT ほかと同じ綴り
 * export const MENU_CLOSE_TAB_EVENT = 'menu_close_tab';
 * export const MENU_PREVIOUS_TAB_EVENT = 'menu_previous_tab';
 * export const MENU_NEXT_TAB_EVENT = 'menu_next_tab';
 * export const MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT = 'menu_move_tab_to_new_window';
 * export type TabMenuItemId =
 *   | 'close' | 'close-others' | 'close-to-the-right' | 'close-all'
 *   | 'move-left' | 'move-right'
 *   | 'move-tab-to-new-window'
 *   | 'copy-path' | 'reveal-in-finder';
 * export interface TabMenuItem { id: TabMenuItemId; label: string; enabled: boolean }
 * export type TabMenuEntry = TabMenuItem | { separator: true };
 * export const TAB_MENU_LABELS: Record<TabMenuItemId, string>;   // 英語(要件51)。値は下のテストで固定
 * /** そのタブの右クリックのメニュー(並びと有効 / 無効)。知らない id → []。 *\/
 * export function buildTabMenu(ws: Workspace, tabId: TabId): TabMenuEntry[];
 * ```
 *
 * 有効 / 無効の規則:
 * - Close・Close All: 常に有効
 * - Close Others: そのグループにタブが 2 つ以上あるとき
 * - Close to the Right・Move Right: そのタブが末尾でないとき。Move Left: 先頭でないとき
 * - Move Tab to New Window・Copy Path: 中身が文書のとき(空のタブでは無効)
 * - Reveal in Finder: 中身が file:// の文書のとき(ssh は無効=本文・ツリーの右クリックと同じ)
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - Move Tab to New Window は空のタブでは無効(root だけの窓を作るだけになり、意味が薄い。純関数 planMoveTabToNewWindow は
 *   空でも計画を返すが、メニューからは押せなくする)
 * - Move Left / Move Right は契約7 の 5 の「右クリックの Move Left / Move Right」を同じメニューに置く(契約21 の表には
 *   列挙が無いが、契約7 の 5 が置き場を右クリックとしている)
 */
import { describe, expect, test } from 'vitest';
import { activateTab, emptyWorkspace, newEmptyTab, openDocument, tabsOf, type Workspace } from './tabs';
import {
	MENU_CLOSE_TAB_EVENT,
	MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT,
	MENU_NEXT_TAB_EVENT,
	MENU_PREVIOUS_TAB_EVENT,
	TAB_MENU_LABELS,
	buildTabMenu,
	type TabMenuEntry,
	type TabMenuItem,
	type TabMenuItemId,
} from './tab-menu';

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';
const SSH = 'ssh://user@host/srv/notes/remote.md';

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

function threeDocs(): Workspace {
	let ws = emptyWorkspace();
	ws = openDocument(ws, A, 'replace', clean).workspace;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	ws = openDocument(ws, C, 'new-tab', clean).workspace;
	return ws;
}

const isItem = (e: TabMenuEntry): e is TabMenuItem => 'id' in e;
const ids = (entries: TabMenuEntry[]) => entries.map((e) => (isItem(e) ? e.id : '─'));
const enabledOf = (entries: TabMenuEntry[], id: TabMenuItemId) => {
	const item = entries.find((e) => isItem(e) && e.id === id) as TabMenuItem | undefined;
	expect(item, `menu has ${id}`).toBeDefined();
	return item!.enabled;
};

describe('AC-92-13・AC-92-18: メニューのイベント名は Rust と同じ綴り(snake_case・menu_ の頭)', () => {
	test('4 つのイベント名は値固定で互いに別', () => {
		expect(MENU_CLOSE_TAB_EVENT).toBe('menu_close_tab');
		expect(MENU_PREVIOUS_TAB_EVENT).toBe('menu_previous_tab');
		expect(MENU_NEXT_TAB_EVENT).toBe('menu_next_tab');
		expect(MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT).toBe('menu_move_tab_to_new_window');
		expect(new Set([MENU_CLOSE_TAB_EVENT, MENU_PREVIOUS_TAB_EVENT, MENU_NEXT_TAB_EVENT, MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT]).size).toBe(4);
	});
});

describe('契約21(第2段)・契約10 の 3・契約7 の 5: タブの右クリックの項目と並び', () => {
	// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約21): Split Right / Split Down・Move to Right Group / Move to Below Group の
	// 4 つの文言が足された(tab-menu.stage3.acceptance.test.ts が同じ値を固定する。Move to Group N は番号付きなので別関数)。9 → 13。
	test('英語の文言は値固定(要件51)', () => {
		expect(TAB_MENU_LABELS).toEqual({
			close: 'Close',
			'close-others': 'Close Others',
			'close-to-the-right': 'Close to the Right',
			'close-all': 'Close All',
			'move-left': 'Move Left',
			'move-right': 'Move Right',
			'split-right': 'Split Right',
			'split-down': 'Split Down',
			// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): Maximize Group(13 → 14)。
			'maximize-group': 'Maximize Group',
			'move-to-right-group': 'Move to Right Group',
			'move-to-below-group': 'Move to Below Group',
			'move-tab-to-new-window': 'Move Tab to New Window',
			'copy-path': 'Copy Path',
			'reveal-in-finder': 'Reveal in Finder',
		});
		for (const label of Object.values(TAB_MENU_LABELS)) expect(CJK.test(label)).toBe(false);
	});

	// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約21): Move Left / Right の後に Split Right / Split Down・Move to Right / Below Group の組が入る
	// (グループが 1 つなので Move to Group N は無い)。並びの全体は tab-menu.stage3.acceptance.test.ts が固定する。
	test('並び: Close 系 4 つ・─・Move Left / Right・─・Split Right / Down・─・Move to Right / Below Group・─・Move Tab to New Window・─・Copy Path・Reveal in Finder', () => {
		const ws = threeDocs();
		const entries = buildTabMenu(ws, tabsOf(ws)[1].id);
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
			// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): Split Down の直後に Maximize Group。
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
			if (isItem(e)) expect(e.label).toBe(TAB_MENU_LABELS[e.id as keyof typeof TAB_MENU_LABELS]);
		}
	});

	// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約11 の 5): 「第3段の項目はまだ無い」→ グループが 1 つなら Move to Group N だけが無い。
	test('グループが 1 つなら Move to Group N は無い(Split と Move to Right / Below Group はある)', () => {
		const ws = threeDocs();
		const labels = buildTabMenu(ws, tabsOf(ws)[0].id)
			.filter(isItem)
			.map((e) => e.label);
		expect(labels.some((l) => /^Move to Group \d/.test(l))).toBe(false);
		expect(labels).toContain('Split Right');
		expect(labels).toContain('Move to Right Group');
	});

	test('知らない id → []', () => {
		expect(buildTabMenu(threeDocs(), 'nope')).toEqual([]);
	});

	test('右クリックは表のタブに依らない(表でないタブのメニューも同じ形)。ws は変えない', () => {
		const ws = threeDocs();
		const snapshot = JSON.parse(JSON.stringify(ws));
		const forActive = buildTabMenu(ws, tabsOf(ws)[2].id);
		const forOther = buildTabMenu(activateTab(ws, tabsOf(ws)[0].id), tabsOf(ws)[2].id);
		expect(forActive).toEqual(forOther);
		expect(ws).toEqual(snapshot);
	});
});

describe('有効 / 無効', () => {
	// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): グループが 1 つのときは Maximize Group だけ無効(最大化しても変わらない)。
	test('真ん中のタブ: グループが 1 つなら maximize-group だけ無効、ほかは全部有効', () => {
		const ws = threeDocs();
		const entries = buildTabMenu(ws, tabsOf(ws)[1].id);
		for (const e of entries) {
			if (isItem(e)) expect(e.enabled, e.id).toBe(e.id !== 'maximize-group');
		}
	});

	test('先頭: Move Left は無効。末尾: Close to the Right・Move Right は無効', () => {
		const ws = threeDocs();
		const first = buildTabMenu(ws, tabsOf(ws)[0].id);
		expect(enabledOf(first, 'move-left')).toBe(false);
		expect(enabledOf(first, 'move-right')).toBe(true);
		expect(enabledOf(first, 'close-to-the-right')).toBe(true);
		const last = buildTabMenu(ws, tabsOf(ws)[2].id);
		expect(enabledOf(last, 'move-right')).toBe(false);
		expect(enabledOf(last, 'close-to-the-right')).toBe(false);
		expect(enabledOf(last, 'move-left')).toBe(true);
	});

	test('タブが 1 つ: Close Others・Close to the Right・Move Left / Right は無効。Close・Close All は有効', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const entries = buildTabMenu(ws, tabsOf(ws)[0].id);
		expect(enabledOf(entries, 'close')).toBe(true);
		expect(enabledOf(entries, 'close-all')).toBe(true);
		expect(enabledOf(entries, 'close-others')).toBe(false);
		expect(enabledOf(entries, 'close-to-the-right')).toBe(false);
		expect(enabledOf(entries, 'move-left')).toBe(false);
		expect(enabledOf(entries, 'move-right')).toBe(false);
	});

	test('空のタブ: Move Tab to New Window・Copy Path・Reveal in Finder は無効', () => {
		const ws = newEmptyTab(threeDocs()).workspace;
		const emptyId = tabsOf(ws).find((t) => t.content.kind === 'empty')!.id;
		const entries = buildTabMenu(ws, emptyId);
		expect(enabledOf(entries, 'move-tab-to-new-window')).toBe(false);
		expect(enabledOf(entries, 'copy-path')).toBe(false);
		expect(enabledOf(entries, 'reveal-in-finder')).toBe(false);
		expect(enabledOf(entries, 'close')).toBe(true);
	});

	test('ssh の文書: Reveal in Finder だけ無効(Copy Path・Move Tab to New Window は有効)', () => {
		const ws = openDocument(threeDocs(), SSH, 'new-tab', clean).workspace;
		const sshId = tabsOf(ws).find((t) => t.content.kind === 'document' && t.content.uri === SSH)!.id;
		const entries = buildTabMenu(ws, sshId);
		expect(enabledOf(entries, 'reveal-in-finder')).toBe(false);
		expect(enabledOf(entries, 'copy-path')).toBe(true);
		expect(enabledOf(entries, 'move-tab-to-new-window')).toBe(true);
	});
});
