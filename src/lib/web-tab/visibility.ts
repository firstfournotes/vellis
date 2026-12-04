/**
 * 要件93 契約8: Web のタブの子の Web ビューを見せるか隠すか(純関数)。
 *
 * 子の Web ビューはアプリの画面(HTML)より常に上に描かれるので、表でないタブのものと、アプリの HTML の部品が Main Area の
 * 上に出ている間のものは隠す。隠すだけで読み直さない(表に戻れば同じページ・同じスクロール位置)。ネイティブのメニュー・
 * ダイアログは Web ビューより上に出るので、ここの旗には入れない(契約8 の 4)。
 */
import type { TabId, Workspace } from '$lib/layout/tabs';

/** Web ビューの上に出ているもの(契約8 の 1・2)。true=出ている。 */
export interface WebCover {
	/** Dashboard(要件83)を出している。 */
	dashboard: boolean;
	/** 窓が最小化されている。 */
	minimized: boolean;
	/** 右クリックのメニュー(ツリー・本文)。 */
	contextMenu: boolean;
	/** タブの右クリックのメニュー(MainArea)。 */
	tabMenu: boolean;
	/** Go to Path の欄(要件60)。 */
	goToPath: boolean;
	/** HTML の確認の小窓・設定などの小窓。 */
	dialog: boolean;
	/** トースト。 */
	toast: boolean;
	/** ドラッグ中のタブの影(要件92 第4段の後)。 */
	dragging: boolean;
}

export const NO_COVER: Readonly<WebCover> = Object.freeze({
	dashboard: false,
	minimized: false,
	contextMenu: false,
	tabMenu: false,
	goToPath: false,
	dialog: false,
	toast: false,
	dragging: false
});

/** どれか 1 つでも出ている。 */
export function isCovered(cover: WebCover): boolean {
	return (Object.keys(NO_COVER) as (keyof WebCover)[]).some((key) => cover[key]);
}

/**
 * 各 Web のタブの「見せる(true)/ 隠す(false)」。キーは web のタブだけ。見せる=そのタブがグループの表で、覆いが無い。
 * 分割で複数のグループがあれば、各グループの表の web のタブがそれぞれ見える(契約1 の 3)。
 */
export function webViewVisibility(ws: Workspace, cover: WebCover): Record<TabId, boolean> {
	const covered = isCovered(cover);
	const front = new Set(Object.values(ws.groups).map((group) => group.active));
	const out: Record<TabId, boolean> = {};
	for (const group of Object.values(ws.groups)) {
		for (const id of group.tabs) {
			const tab = ws.tabs[id];
			if (!tab || tab.content.kind !== 'web') continue;
			out[id] = !covered && front.has(id);
		}
	}
	return out;
}
