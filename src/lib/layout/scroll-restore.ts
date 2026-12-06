/**
 * 最大化を解いたあとのスクロール位置の当て直し(要件92 第4段・照合 P2-1・契約14 の 1・AC-92-11)。
 *
 * 最大化の間、他のグループは `.group[hidden] { display: none }` で隠れ、WebKit はその scroll offset を捨てる。最大化に入る直前に
 * store がページの `rememberTabView` で控えを取り(`views`)、解けたらページが tick() の後にここで **scrollTop だけ**を当て直す
 * (倍率・Raw Source・検索・再生位置は面に残っているので当てない)。DOM だけに依存する。
 */
import type { TabId } from './tabs';
import { viewOf, type TabViews } from './tab-view';

/**
 * 各タブの枠(`.tab-panel[data-tab-id]`)の `article.viewer` に、控えの scrollTop(0 より大きいとき)を代入する。
 * 控えが無い・0・枠や viewer が無いタブ(空のタブ・ターミナル・画像)は何もしない。
 */
export function restoreScrollTops(tabIds: readonly TabId[], views: TabViews, root: ParentNode = document): void {
	for (const tabId of tabIds) {
		const top = viewOf(views, tabId).scrollTop;
		if (!(top > 0)) continue;
		const frame = root.querySelector(`.tab-panel[data-tab-id="${tabId}"]`);
		const scroller = frame?.querySelector<HTMLElement>('article.viewer');
		if (scroller) scroller.scrollTop = top;
	}
}
