/**
 * File ▸ New Tab(Command + T)の購読(要件92 契約17 の 2・契約21)。
 *
 * 要件92 で macOS 標準のウィンドウタブ(要件62)をやめ、タブはアプリの中の部品になった。New Tab は
 * **フォーカス中のグループに空のタブを作り Go to Path を開く**((s) 確定)。空のタブを作るのは `$lib/layout/tabs` の
 * `newEmptyTab`、Go to Path を開くのはページ。ここに残るのはメニューのイベントの購読だけ(Rust の `new_tab` は無い)。
 */
import { listen } from '$lib/events';

/** Rust のメニュー項目(menu.rs の MENU_NEW_TAB_EVENT)→ Webview の通知イベント名(前面の窓宛の emit_to)。 */
export const MENU_NEW_TAB_EVENT = 'menu_new_tab';

export type NewTabHandlers = {
	/** 発火のたびに呼ばれる(空のタブを作って Go to Path を開くのはページ)。 */
	onNewTab: () => void;
};

/**
 * MENU_NEW_TAB_EVENT を 1 回購読し、発火ごとに onNewTab を呼ぶ。onNewTab の throw は外へ出さない(console.error に留める)。
 * 返り値は購読の解除関数。
 */
export async function registerNewTabListener(handlers: NewTabHandlers): Promise<() => void> {
	const unlisten = await listen<unknown>(MENU_NEW_TAB_EVENT, () => {
		try {
			handlers.onNewTab();
		} catch (err) {
			console.error('[new-tab] the New Tab handler failed:', err);
		}
	});
	return () => unlisten();
}
