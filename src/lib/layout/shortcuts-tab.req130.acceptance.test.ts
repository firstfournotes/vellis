/**
 * 要件130 の受け入れテスト — タブの中身の種類 `shortcuts`(Keyboard Shortcuts のタブ)と、開く・探す・復元の純関数
 * (docs/requirements/req-130.md 契約2 の 1・2 / AC-130-2。unit プロジェクト)
 *
 * ## 実装への約束(test-writer が決めた形。要件96 の Branches のタブと同じ形。implementer はこれに従う)
 * ```ts
 * // src/lib/layout/tab-content.ts
 * export type ShortcutsContent = { kind: 'shortcuts' };                      // 中身は持たない
 * export const KEYBOARD_SHORTCUTS_TAB_TITLE = 'Keyboard Shortcuts';
 * CONTENT_KINDS.shortcuts = { kind: 'shortcuts', title: () => KEYBOARD_SHORTCUTS_TAB_TITLE, tooltip: () => null, replaceable: () => false,
 *                             onSplit: 'empty', closeConfirm: () => 'none', whenHidden: () => 'keep', keepMounted: true,
 *                             movesToNewWindow: false, reportsProgramStatus: false }
 * // src/lib/layout/shortcuts-tab.ts
 * export function newShortcutsTab(ws): { workspace; tabId }                  // 今のタブの右隣(今のタブが空なら置き換える)
 * export function findShortcutsTab(ws): TabId | null
 * export function openShortcutsTab(ws): { workspace; tabId }                 // あれば表にする(新しいタブを作らない)、無ければ newShortcutsTab
 * // src/lib/layout/tab-menu.ts
 * export const MENU_KEYBOARD_SHORTCUTS_EVENT = 'menu_keyboard_shortcuts';    // menu.rs の同名の定数と同じ綴り
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - **開き直したときのタブ**(契約2 の 2「web のタブ・ターミナルのタブと同じ決まりに合わせる」): タブの集合の控えは sessionStorage だけなので、
 *   窓を閉じて開き直す・アプリを起動し直すと、web もターミナルも戻らない。ページの読み直し(reload)では、web は種類を保って戻り、ターミナルは
 *   セッションが切れるので空のタブになる。Keyboard Shortcuts は切れる中身を持たないので **web と同じ**(reload では戻る・開き直しでは戻らない)にした
 * - ほかのファイルを開いてもこのタブを置き換えない(replaceable=偽)。文書と横に並べて見る使い方(使う場面)のため
 * - Move Tab to New Window は無効(movesToNewWindow=偽)。新しい窓では Command + / で開ける。有効にするには `new_window` の引数を増やすことになり、
 *   契約に無い
 *
 * ## 赤の源
 * `./shortcuts-tab` が無いので import で赤(未実装)。
 */
import { describe, expect, test } from 'vitest';
import {
	CONTENT_KINDS,
	KEYBOARD_SHORTCUTS_TAB_TITLE,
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
	type TabContent,
} from './tab-content';
import { activeTab, emptyWorkspace, newTerminalTab, openDocument, planMoveTabToNewWindow, tabsOf, type Workspace } from './tabs';
import { splitGroup } from './group-tree';
import { findShortcutsTab, newShortcutsTab, openShortcutsTab } from './shortcuts-tab';
import { MENU_KEYBOARD_SHORTCUTS_EVENT, buildTabMenu, type TabMenuItem } from './tab-menu';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';

const clean: ContentContext = { isDirty: () => false };
const dirty: ContentContext = { isDirty: () => true };
const SHORTCUTS: TabContent = { kind: 'shortcuts' };
const DOC = 'file:///r/a.md';
const DOC2 = 'file:///r/b.md';

function withDoc(): { ws: Workspace; docTab: string } {
	const r = openDocument(emptyWorkspace(), DOC, 'new-tab', clean);
	return { ws: r.workspace, docTab: r.tabId };
}
const shortcutTabs = (ws: Workspace) => tabsOf(ws).filter((t) => t.content.kind === 'shortcuts');

describe('AC-130-2: 種類 shortcuts の決めごと(契約2 の 2)', () => {
	test('題は Keyboard Shortcuts。ファイルのタブではない(文書の URI・保存の確認・未保存の印の対象にならない)', () => {
		expect(KEYBOARD_SHORTCUTS_TAB_TITLE).toBe('Keyboard Shortcuts');
		expect(kindOf(SHORTCUTS).kind).toBe('shortcuts');
		expect(contentTitle(SHORTCUTS)).toBe('Keyboard Shortcuts');
		expect(contentTooltip(SHORTCUTS)).toBeNull();
		expect(documentUriOf(SHORTCUTS)).toBeNull();
		expect(closeConfirmOf(SHORTCUTS, clean)).toBe('none');
		expect(closeConfirmOf(SHORTCUTS, dirty)).toBe('none');
	});

	test('ほかのファイルで置き換えない・表でないあいだも部品を持つ・分割で複製しない・プログラムの記録を送らない', () => {
		expect(isReplaceable(SHORTCUTS, clean)).toBe(false);
		expect(keepsMounted(SHORTCUTS)).toBe(true);
		expect(hiddenPolicyOf(SHORTCUTS)).toBe('keep');
		expect(CONTENT_KINDS.shortcuts.onSplit).toBe('empty');
		expect(CONTENT_KINDS.shortcuts.reportsProgramStatus).toBe(false);
		expect(sameContent(SHORTCUTS, { kind: 'shortcuts' })).toBe(true);
		expect(sameContent(SHORTCUTS, { kind: 'branches' })).toBe(false);
	});

	test('メニューのイベント名は menu.rs と同じ綴り', () => {
		expect(MENU_KEYBOARD_SHORTCUTS_EVENT).toBe('menu_keyboard_shortcuts');
	});
});

describe('AC-130-2: 開く・2 回目は同じタブ(契約2 の 1)', () => {
	test('文書が表なら右隣に作って表にする。今のタブが空なら置き換える', () => {
		const { ws, docTab } = withDoc();
		const opened = openShortcutsTab(ws);
		const order = tabsOf(opened.workspace).map((t) => t.id);
		expect(order.indexOf(opened.tabId)).toBe(order.indexOf(docTab) + 1);
		expect(activeTab(opened.workspace).id).toBe(opened.tabId);
		expect(opened.workspace.tabs[opened.tabId]!.content).toEqual(SHORTCUTS);
		expect(opened.workspace.tabs[docTab]!.content).toEqual({ kind: 'document', uri: DOC });
		expect(ws.tabs[opened.tabId], '元の Workspace は書き換えない').toBeUndefined();

		const empty = emptyWorkspace();
		const emptyId = tabsOf(empty)[0]!.id;
		const replaced = openShortcutsTab(empty);
		expect(replaced.tabId).toBe(emptyId);
		expect(tabsOf(replaced.workspace)).toHaveLength(1);
		expect(newShortcutsTab(empty).tabId).toBe(emptyId);
	});

	test('2 回目は同じタブを表にし、タブは増えない', () => {
		const first = openShortcutsTab(withDoc().ws);
		const other = openDocument(first.workspace, DOC2, 'new-tab', clean);
		expect(activeTab(other.workspace).id).toBe(other.tabId);
		const second = openShortcutsTab(other.workspace);
		expect(second.tabId).toBe(first.tabId);
		expect(activeTab(second.workspace).id).toBe(first.tabId);
		expect(tabsOf(second.workspace)).toHaveLength(3);
		expect(shortcutTabs(second.workspace)).toHaveLength(1);
		const third = openShortcutsTab(second.workspace);
		expect(tabsOf(third.workspace)).toHaveLength(3);
		expect(activeTab(third.workspace).id).toBe(first.tabId);
	});

	test('フォーカス中のグループに開く。別のグループにあれば、そのグループへ移って表にする(増やさない)', () => {
		const { ws } = withDoc();
		const split = splitGroup(ws, ws.focused, 'right').workspace;
		const right = split.focused;
		expect(right).not.toBe(ws.focused);
		const opened = openShortcutsTab(split);
		expect(opened.workspace.groups[right]!.tabs).toContain(opened.tabId);
		expect(opened.workspace.focused).toBe(right);

		const left = { ...opened.workspace, focused: ws.focused };
		const again = openShortcutsTab(left);
		expect(again.tabId).toBe(opened.tabId);
		expect(again.workspace.focused).toBe(right);
		expect(again.workspace.groups[right]!.active).toBe(opened.tabId);
		expect(shortcutTabs(again.workspace)).toHaveLength(1);
	});

	test('findShortcutsTab は shortcuts のタブだけ(無ければ null)', () => {
		const { ws } = withDoc();
		expect(findShortcutsTab(ws)).toBeNull();
		const t = newTerminalTab(ws);
		expect(findShortcutsTab(t.workspace)).toBeNull();
		const s = newShortcutsTab(t.workspace);
		expect(findShortcutsTab(s.workspace)).toBe(s.tabId);
	});
});

describe('AC-130-2: 読み直し(reload)で種類を保って戻る・新しい窓へは運ばない', () => {
	test('serialize → parse の往復で残る。余計な欄は落とす', () => {
		expect(isTabContent({ kind: 'shortcuts' })).toBe(true);
		const { workspace, tabId } = openShortcutsTab(withDoc().ws);
		const back = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(workspace, {}));
		expect(back!.workspace.tabs[tabId]!.content).toEqual(SHORTCUTS);
		const extra = { ...workspace, tabs: { ...workspace.tabs, [tabId]: { id: tabId, content: { kind: 'shortcuts', filter: 'x' } as unknown as TabContent } } };
		expect(parseWorkspaceSnapshot(serializeWorkspaceSnapshot(extra, {}))!.workspace.tabs[tabId]!.content).toEqual(SHORTCUTS);
	});

	test('Move Tab to New Window は無効・Copy Path / Reveal in Finder も無効・Close は有効', () => {
		const { workspace, tabId } = openShortcutsTab(withDoc().ws);
		expect(planMoveTabToNewWindow(workspace, tabId, 'file:///r')).toBeNull();
		const items = buildTabMenu(workspace, tabId).filter((e): e is TabMenuItem => !('separator' in e));
		const enabled = Object.fromEntries(items.map((i) => [i.id, i.enabled]));
		expect(enabled['move-tab-to-new-window']).toBe(false);
		expect(enabled['copy-path']).toBe(false);
		expect(enabled['reveal-in-finder']).toBe(false);
		expect(enabled.close).toBe(true);
	});
});
