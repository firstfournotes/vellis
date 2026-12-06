/**
 * Window ▸ Move Tab to New Window の有効 / 無効(要件76 読み替え 4・2026-12-02 の決定)。
 *
 * 表のタブが terminal の窓(と root の無い窓)が前面なら、メニューバーの項目を灰色にする。やり方は View ▸ Show Audio Spectrum
 * (`spectrum_state`)と同じ: 窓が今の状態をイベントで Rust に知らせ、Rust(menu.rs の `listen_tab_state`)が前面の窓の報告だけで
 * `set_enabled` する。Tauri command は足さない。`tab-menu.ts` は Tauri の API を持たない部品なので、ここに分けた。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { canSplit, leafOrder, type Size } from './group-tree';
import { activeTab, planMoveTabToNewWindow, type Workspace } from './tabs';

/** 窓 → Rust。menu.rs の `TAB_STATE_EVENT` と同じ綴り。 */
export const TAB_STATE_EVENT = 'tab_state';

export interface TabState {
	label: string;
	move_tab_to_new_window: boolean;
	/** 要件92 第3段a 契約11 の 3: View ▸ Split Right / Down を押せるか(フォーカス中のグループを最小の大きさを割らずに割れるか)。 */
	split_right: boolean;
	split_down: boolean;
	/** 要件92 第4段 (ag): View ▸ Maximize Group を押せるか(グループが 2 つ以上)。 */
	maximize_group: boolean;
}

/** 表のタブを新しい窓へ移せるか(押したときと同じ planMoveTabToNewWindow。terminal・root 無しで false)。 */
export function canMoveTabToNewWindow(ws: Workspace, rootUri: string | null): boolean {
	return planMoveTabToNewWindow(ws, activeTab(ws).id, rootUri) !== null;
}

export function tabState(ws: Workspace, rootUri: string | null, label: string, area: Size | null = null): TabState {
	return {
		label,
		move_tab_to_new_window: canMoveTabToNewWindow(ws, rootUri),
		split_right: canSplit(ws, ws.focused, 'right', area),
		split_down: canSplit(ws, ws.focused, 'down', area),
		maximize_group: leafOrder(ws.tree).length > 1
	};
}

/** Rust へ今の状態を知らせる。Tauri の外では黙る。 */
export async function announceTabState(ws: Workspace, rootUri: string | null, area: Size | null = null): Promise<void> {
	try {
		const win = getCurrentWindow();
		await win.emit(TAB_STATE_EVENT, tabState(ws, rootUri, win.label, area));
	} catch {
		// Outside Tauri: no menu.
	}
}

/**
 * 登録の直後に 1 回報告し、窓が前面になるたびに current() を読み直して報告し直す(前面の窓の報告だけが効くため)。
 * 戻りの関数で購読を外す。Tauri の外では黙る。
 */
export async function registerTabStateReporter(
	current: () => { ws: Workspace; rootUri: string | null; area?: Size | null }
): Promise<() => void> {
	const report = () => {
		const { ws, rootUri, area } = current();
		return announceTabState(ws, rootUri, area ?? null);
	};
	let off: () => void = () => {};
	try {
		off = await getCurrentWindow().onFocusChanged((event) => {
			if (event.payload) void report();
		});
	} catch {
		// Outside Tauri: no focus events, nothing to report to.
		return off;
	}
	void report();
	return off;
}
