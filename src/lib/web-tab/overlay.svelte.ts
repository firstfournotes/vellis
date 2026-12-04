/**
 * 要件93 契約8 の 2: アプリの HTML の部品のうち、ページの外の部品が自分で開閉を書く旗(タブの右クリックのメニュー=MainArea)。
 * 子の Web ビューは HTML より上に描かれるので、出ている間は Web ビューを隠す。ほかの覆い(ツリー・本文の右クリック・
 * Go to Path・Dashboard など)はページが自分の状態から読む(`$lib/web-tab/visibility` の WebCover)。
 */
class WebOverlayStore {
	/** タブの右クリックのメニュー(MainArea)。 */
	tabMenu = $state(false);
}

export const webOverlay = new WebOverlayStore();

let resetOnce: Promise<void> | null = null;

/**
 * 契約9 の 4: 本体の Web ビューが reload されても子の Web ビューは残る。ページが始まったら最初に 1 回、この窓の前の子の
 * Web ビューを壊す(作り直しで数が増えないように)。Web のタブを作る前に待つ。
 */
export function resetWebTabsOnce(run: () => Promise<unknown>): Promise<void> {
	if (!resetOnce) resetOnce = run().then(
		() => undefined,
		() => undefined
	);
	return resetOnce;
}
