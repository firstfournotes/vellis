/**
 * タブの右クリックのメニューと、タブのメニューのイベント名(要件92 契約7 の 5・契約10 の 3・契約17 の 3・契約21 の第2段の分)。
 *
 * Rust のメニュー(File ▸ Close Tab・Window ▸ Show Previous / Next Tab・Window ▸ Move Tab to New Window)は、押されたら前面の
 * 窓へイベントを送る。綴りは menu.rs の同名の `pub const` と同じ(acceptance_req92b.rs が両側から見る)。
 * 右クリックのメニューの中身(並び・有効 / 無効)は純関数 `buildTabMenu` が決め、描くのは MainArea。
 */
import { documentUriOf } from './tab-content';
import type { TabId, Workspace } from './tabs';

// Rust → 前面の窓(payload 無し)。menu.rs の MENU_CLOSE_TAB_EVENT ほかと同じ綴り。
export const MENU_CLOSE_TAB_EVENT = 'menu_close_tab';
export const MENU_PREVIOUS_TAB_EVENT = 'menu_previous_tab';
export const MENU_NEXT_TAB_EVENT = 'menu_next_tab';
export const MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT = 'menu_move_tab_to_new_window';
/** 要件76 読み替え 3: File ▸ New Terminal Tab(menu.rs の MENU_NEW_TERMINAL_TAB_EVENT と同じ綴り)。 */
export const MENU_NEW_TERMINAL_TAB_EVENT = 'menu_new_terminal_tab';

export type TabMenuItemId =
	| 'close'
	| 'close-others'
	| 'close-to-the-right'
	| 'close-all'
	| 'move-left'
	| 'move-right'
	| 'move-tab-to-new-window'
	| 'copy-path'
	| 'reveal-in-finder';

export interface TabMenuItem {
	id: TabMenuItemId;
	label: string;
	enabled: boolean;
}
export type TabMenuEntry = TabMenuItem | { separator: true };

/** 英語(要件51)。 */
export const TAB_MENU_LABELS: Record<TabMenuItemId, string> = {
	close: 'Close',
	'close-others': 'Close Others',
	'close-to-the-right': 'Close to the Right',
	'close-all': 'Close All',
	'move-left': 'Move Left',
	'move-right': 'Move Right',
	'move-tab-to-new-window': 'Move Tab to New Window',
	'copy-path': 'Copy Path',
	'reveal-in-finder': 'Reveal in Finder'
};

const SEPARATOR = { separator: true } as const;

/** そのタブの右クリックのメニュー(並びと有効 / 無効)。知らない id → []。 */
export function buildTabMenu(ws: Workspace, tabId: TabId): TabMenuEntry[] {
	const tab = ws.tabs[tabId];
	const group = Object.values(ws.groups).find((g) => g.tabs.includes(tabId));
	if (!tab || !group) return [];
	const at = group.tabs.indexOf(tabId);
	const first = at === 0;
	const last = at === group.tabs.length - 1;
	const uri = documentUriOf(tab.content);
	const item = (id: TabMenuItemId, enabled: boolean): TabMenuItem => ({ id, label: TAB_MENU_LABELS[id], enabled });
	return [
		item('close', true),
		item('close-others', group.tabs.length > 1),
		item('close-to-the-right', !last),
		item('close-all', true),
		SEPARATOR,
		item('move-left', !first),
		item('move-right', !last),
		SEPARATOR,
		item('move-tab-to-new-window', uri !== null),
		SEPARATOR,
		item('copy-path', uri !== null),
		item('reveal-in-finder', uri !== null && uri.startsWith('file://'))
	];
}
