/**
 * タブの右クリックのメニューと、タブのメニューのイベント名(要件92 契約7 の 5・契約10 の 3・契約11・契約17 の 3・契約21 の第2段・第3段の分)。
 *
 * Rust のメニュー(File ▸ Close Tab・Window ▸ Show Previous / Next Tab・Window ▸ Move Tab to New Window)は、押されたら前面の
 * 窓へイベントを送る。綴りは menu.rs の同名の `pub const` と同じ(acceptance_req92b.rs が両側から見る)。
 * 右クリックのメニューの中身(並び・有効 / 無効)は純関数 `buildTabMenu` が決め、描くのは MainArea。
 */
import { documentUriOf } from './tab-content';
import { canSplit, leafOrder, type NeighborDirection, type Size } from './group-tree';
import { planMoveTab, type TabId, type Workspace } from './tabs';

// Rust → 前面の窓(payload 無し)。menu.rs の MENU_CLOSE_TAB_EVENT ほかと同じ綴り。
export const MENU_CLOSE_TAB_EVENT = 'menu_close_tab';
export const MENU_PREVIOUS_TAB_EVENT = 'menu_previous_tab';
export const MENU_NEXT_TAB_EVENT = 'menu_next_tab';
export const MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT = 'menu_move_tab_to_new_window';
/** 要件76 読み替え 3: File ▸ New Terminal Tab(menu.rs の MENU_NEW_TERMINAL_TAB_EVENT と同じ綴り)。 */
export const MENU_NEW_TERMINAL_TAB_EVENT = 'menu_new_terminal_tab';
/** 要件95 契約2: File ▸ New tmux Session(menu.rs の MENU_NEW_TMUX_SESSION_EVENT と同じ綴り)。 */
export const MENU_NEW_TMUX_SESSION_EVENT = 'menu_new_tmux_session';
/** 要件102 契約2: File ▸ New Agent Session…(menu.rs の MENU_NEW_AGENT_SESSION_EVENT と同じ綴り)。 */
export const MENU_NEW_AGENT_SESSION_EVENT = 'menu_new_agent_session';
/** 要件92 第3段a: View ▸ Split Right(Command + \)。payload 無し。 */
export const MENU_SPLIT_RIGHT_EVENT = 'menu_split_right';
/** View ▸ Split Down(Shift + Command + \)。payload 無し。 */
export const MENU_SPLIT_DOWN_EVENT = 'menu_split_down';
/** Window ▸ Focus Group N(Command + N)。payload = N(1〜9)。 */
export const MENU_FOCUS_GROUP_EVENT = 'menu_focus_group';
/** Window ▸ Focus Group Left / Right / Above / Below(Option + Command + 矢印)。payload = 'left' | 'right' | 'above' | 'below'。 */
export const MENU_FOCUS_GROUP_DIRECTION_EVENT = 'menu_focus_group_direction';
/** 要件92 第4段 (af)(ag): View ▸ Maximize Group(Shift + Command + Return)。payload 無し。menu.rs の同名の定数と同じ綴り。 */
export const MENU_MAXIMIZE_GROUP_EVENT = 'menu_maximize_group';
/** 要件96 契約1 の 1: View ▸ Branches(Rust の menu::MENU_BRANCHES_EVENT と同じ綴り)。 */
export const MENU_BRANCHES_EVENT = 'menu_branches';

/**
 * Issue #911: Option + Command + 矢印の向き(それ以外の組み合わせ・IME の変換中・矢印でないキーは null)。
 * Shift / Control の加わった矢印は別の操作に残す。
 */
export function focusNeighborKeyDirection(
	event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'altKey' | 'ctrlKey' | 'shiftKey' | 'isComposing'>
): NeighborDirection | null {
	if (!event.metaKey || !event.altKey || event.ctrlKey || event.shiftKey || event.isComposing) return null;
	switch (event.key) {
		case 'ArrowLeft':
			return 'left';
		case 'ArrowRight':
			return 'right';
		case 'ArrowUp':
			return 'above';
		case 'ArrowDown':
			return 'below';
		default:
			return null;
	}
}

/**
 * Issue #911: Option + Command + 矢印を webview の keydown(capture の段)でも受ける。本物のキーではメニューの
 * accelerator に届かないことがあるため。ここで preventDefault したキーは WKWebView がメニューへ回さないので、
 * メニューと二重には動かない(メニューの項目はクリック用に残す)。blocked() の間(Dashboard)は何もしない。
 * 戻り値で listener を外す。
 */
export function installFocusNeighborKey(
	deps: { focusNeighbor: (direction: NeighborDirection) => unknown; blocked: () => boolean },
	target: Window | Document = window
): () => void {
	const onKeyDown = (event: Event) => {
		const direction = focusNeighborKeyDirection(event as KeyboardEvent);
		if (direction === null || deps.blocked()) return;
		event.preventDefault();
		deps.focusNeighbor(direction);
	};
	target.addEventListener('keydown', onKeyDown, true);
	return () => target.removeEventListener('keydown', onKeyDown, true);
}

export type TabMenuItemId =
	| 'close'
	| 'close-others'
	| 'close-to-the-right'
	| 'close-all'
	| 'move-left'
	| 'move-right'
	| 'split-right'
	| 'split-down'
	| 'maximize-group'
	| 'move-to-right-group'
	| 'move-to-below-group'
	| `move-to-group:${number}`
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
export const TAB_MENU_LABELS: Record<Exclude<TabMenuItemId, `move-to-group:${number}`>, string> = {
	close: 'Close',
	'close-others': 'Close Others',
	'close-to-the-right': 'Close to the Right',
	'close-all': 'Close All',
	'move-left': 'Move Left',
	'move-right': 'Move Right',
	'split-right': 'Split Right',
	'split-down': 'Split Down',
	'maximize-group': 'Maximize Group',
	'move-to-right-group': 'Move to Right Group',
	'move-to-below-group': 'Move to Below Group',
	'move-tab-to-new-window': 'Move Tab to New Window',
	'copy-path': 'Copy Path',
	'reveal-in-finder': 'Reveal in Finder'
};

/** Move to Group N の文言(N = 左上から数えた番号)。 */
export function moveToGroupLabel(n: number): string {
	return `Move to Group ${n}`;
}

const SEPARATOR = { separator: true } as const;

/**
 * そのタブの右クリックのメニュー(並びと有効 / 無効)。知らない id → []。
 * area = 中央領域の大きさ(Split と Move to Right / Below Group の有効の判定。省略・null → 大きさで断らない)。
 */
export function buildTabMenu(ws: Workspace, tabId: TabId, area: Size | null = null): TabMenuEntry[] {
	const tab = ws.tabs[tabId];
	const group = Object.values(ws.groups).find((g) => g.tabs.includes(tabId));
	if (!tab || !group) return [];
	const at = group.tabs.indexOf(tabId);
	const first = at === 0;
	const last = at === group.tabs.length - 1;
	const uri = documentUriOf(tab.content);
	const item = (id: Exclude<TabMenuItemId, `move-to-group:${number}`>, enabled: boolean): TabMenuItem => ({
		id,
		label: TAB_MENU_LABELS[id],
		enabled
	});
	const moveToGroups: TabMenuItem[] = leafOrder(ws.tree).flatMap((groupId, i) =>
		groupId === group.id ? [] : [{ id: `move-to-group:${i + 1}` as const, label: moveToGroupLabel(i + 1), enabled: true }]
	);
	return [
		item('close', true),
		item('close-others', group.tabs.length > 1),
		item('close-to-the-right', !last),
		item('close-all', true),
		SEPARATOR,
		item('move-left', !first),
		item('move-right', !last),
		SEPARATOR,
		item('split-right', canSplit(ws, group.id, 'right', area)),
		item('split-down', canSplit(ws, group.id, 'down', area)),
		// (ag) 最大化 ⇄ 戻す(トグルでも文言は 1 つ)。グループが 1 つなら見た目が変わらないので押せない。
		item('maximize-group', leafOrder(ws.tree).length > 1),
		SEPARATOR,
		item('move-to-right-group', planMoveTab(ws, tabId, 'right', area) !== null),
		item('move-to-below-group', planMoveTab(ws, tabId, 'below', area) !== null),
		...moveToGroups,
		SEPARATOR,
		item(
			'move-tab-to-new-window',
			uri !== null || (tab.content.kind === 'web' && tab.content.url !== '') || tab.content.kind === 'branches'
		),
		SEPARATOR,
		item('copy-path', uri !== null),
		item('reveal-in-finder', uri !== null && uri.startsWith('file://'))
	];
}
