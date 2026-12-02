/**
 * View ▸ Show Left / Right Sidebar・View ▸ Panels のメニューと配置のつなぎ(要件92 契約21・契約4 の 2・契約6 の 1)。
 *
 * Rust の menu.rs が項目を持ち、押されたら前面の窓へイベントを送る。窓はイベントを配置の純関数に写し、配置が
 * 変わるたびにチェック印の材料を Rust に知らせる(`format_toolbar_state` / `spectrum_state` と同じ流儀)。
 * イベント名は menu.rs の同名の `pub const` と同じ綴り。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { PanelDefinition } from './panel-registry';
import { hidePanel, resetSideLayout, revealPanel, toggleSideCollapsed, type SideLayout } from './side-layout';

/** Rust → 前面の窓(payload 無し)。 */
export const MENU_SHOW_LEFT_SIDEBAR_EVENT = 'menu_show_left_sidebar';
export const MENU_SHOW_RIGHT_SIDEBAR_EVENT = 'menu_show_right_sidebar';
/** Rust → 前面の窓(payload = パネルの識別子の文字列)。 */
export const MENU_TOGGLE_PANEL_EVENT = 'menu_toggle_panel';
export const MENU_RESET_PANEL_LAYOUT_EVENT = 'menu_reset_panel_layout';
/** 窓 → Rust `{ left_shown, right_shown, panels }`。 */
export const SIDE_LAYOUT_STATE_EVENT = 'side_layout_state';

export interface SideLayoutState {
	left_shown: boolean;
	right_shown: boolean;
	panels: Record<string, boolean>;
}

/** チェック印の材料: 左右が開いているか・各パネルを出しているか(hidden に無いか)。 */
export function sideLayoutState(layout: SideLayout, registry: PanelDefinition[]): SideLayoutState {
	const panels: Record<string, boolean> = {};
	for (const row of registry) panels[row.id] = !layout.hidden.includes(row.id);
	return { left_shown: !layout.sides.left.collapsed, right_shown: !layout.sides.right.collapsed, panels };
}

/** メニューのイベントを配置に写す。知らない名前・知らない payload は変えない。 */
export function applySideLayoutMenuEvent(
	layout: SideLayout,
	event: { name: string; payload?: unknown },
	registry: PanelDefinition[]
): SideLayout {
	switch (event.name) {
		case MENU_SHOW_LEFT_SIDEBAR_EVENT:
			return toggleSideCollapsed(layout, 'left');
		case MENU_SHOW_RIGHT_SIDEBAR_EVENT:
			return toggleSideCollapsed(layout, 'right');
		case MENU_RESET_PANEL_LAYOUT_EVENT:
			return resetSideLayout(registry);
		case MENU_TOGGLE_PANEL_EVENT: {
			const row = registry.find((r) => r.id === event.payload);
			if (!row) return layout;
			// 出す側は見えるようにする(出す・見出しの畳みを解く・その側を開く)。隠す側は側の畳みに触れない。
			return layout.hidden.includes(row.id) ? revealPanel(layout, row.id) : hidePanel(layout, row.id);
		}
		default:
			return layout;
	}
}

/** 配置を Rust に知らせる(チェック印を合わせる)。Tauri の外(テスト)では黙る。 */
export async function announceSideLayoutState(layout: SideLayout, registry: PanelDefinition[]): Promise<void> {
	try {
		await getCurrentWindow().emit(SIDE_LAYOUT_STATE_EVENT, sideLayoutState(layout, registry));
	} catch {
		// Tauri の外(jsdom)。
	}
}
