/**
 * 再生速度(要件100)。動画(VideoViewer)と音声(AudioViewer)が同じ表・同じ判定を使う。
 *
 * - 段は依頼の 7 段だけ(契約1)。表はここ 1 か所に置き、ビューアは import して使う
 * - 表示は `1×`・`1.5×`・`0.75×` のように末尾の 0 を省いて `×`(U+00D7)を付ける(契約2)
 * - キーは Shift + .(`>`)で 1 段速く・Shift + ,(`<`)で 1 段遅く。端で止まる(回らない)。
 *   Command・Control・Option の付いたキーは取らない(契約3)
 * - 要素には `playbackRate` と `defaultPlaybackRate`(load で既定へ戻らないように)を当て、
 *   音の高さを保つ `preservesPitch` を true に明示する(契約4・起案時判断 (e))
 * - 速度はビューアの部品が持つだけで、設定ファイルにも localStorage にも書かない(契約5)
 */
import { shortcutKeys } from '$lib/shortcuts';

/** 選べる速度(契約1)。遅い順。 */
export const PLAYBACK_SPEEDS: readonly number[] = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]);

/** 既定の速度(契約1)。新しく開いたファイルはここから。 */
export const DEFAULT_PLAYBACK_SPEED = 1;

/** 速度のキーの字面(契約3)。速度のボタンの title と、ショートカットの一覧(要件105 契約4)が同じ字面を使う。 */
export const PLAYBACK_SPEED_KEYS = `${shortcutKeys('media.faster')} / ${shortcutKeys('media.slower')}`;

/** 速度のボタンの title(契約2)。速度のキーはプレーヤーの aria-label ではなくここで知らせる(契約3)。 */
export const PLAYBACK_SPEED_TITLE = `Playback Speed (${PLAYBACK_SPEED_KEYS})`;

/** ボタンとメニューの表示の文字(`0.5×` … `2×`)。数の文字列化は末尾の 0 を付けない。 */
export function formatPlaybackSpeed(rate: number): string {
	return `${rate}×`;
}

/** 表の中で `rate` に最も近い段の位置(表の値ならその位置そのもの)。 */
function nearestSpeedIndex(rate: number): number {
	let best = 0;
	for (let i = 1; i < PLAYBACK_SPEEDS.length; i++) {
		if (Math.abs(PLAYBACK_SPEEDS[i]! - rate) < Math.abs(PLAYBACK_SPEEDS[best]! - rate)) best = i;
	}
	return best;
}

/** `rate` から 1 段上(`direction` = 1)/下(−1)の速度。端では端のまま(回らない)。 */
export function stepPlaybackSpeed(rate: number, direction: 1 | -1): number {
	const next = nearestSpeedIndex(rate) + direction;
	return PLAYBACK_SPEEDS[Math.min(Math.max(next, 0), PLAYBACK_SPEEDS.length - 1)]!;
}

/** プレーヤーのキーが速度の 1 段上(1)/下(−1)か。どちらでもなければ null(契約3)。 */
export function playbackSpeedKeyAction(event: {
	key: string;
	metaKey: boolean;
	ctrlKey: boolean;
	altKey: boolean;
}): 1 | -1 | null {
	if (event.metaKey || event.ctrlKey || event.altKey) return null;
	// 表の Shift + . / Shift + , が打つ字で見る(キーの配列によって event.key が字のほうになるため)。
	if (event.key === '>') return 1;
	if (event.key === '<') return -1;
	return null;
}

/**
 * 速度のメニューの中のキーで、フォーカスを移す先の項目の位置(↑/↓・Home/End)。動かさないキーは null。
 * 端で止まる(回らない)。`index` が −1(どの項目にもフォーカスが無い)なら、↓ は先頭・↑ は末尾へ。
 */
function menuFocusIndex(key: string, index: number, count: number): number | null {
	if (count <= 0) return null;
	const last = count - 1;
	switch (key) {
		case 'ArrowDown':
			return index < 0 ? 0 : Math.min(index + 1, last);
		case 'ArrowUp':
			return index < 0 ? last : Math.max(index - 1, 0);
		case 'Home':
			return 0;
		case 'End':
			return last;
		default:
			return null;
	}
}

/**
 * 要素に速度を当てる(契約4)。`defaultPlaybackRate` にも当てるのは、`load()`(WebKit の読み込み直し)で
 * `playbackRate` が `defaultPlaybackRate` へ戻るため。再生中でも止めない(値を書くだけ)。
 */
export function applyPlaybackSpeed(el: HTMLMediaElement, rate: number): void {
	el.preservesPitch = true;
	// WebKit の接頭辞付きの名前も持つ要素には当てる(接頭辞の無い名前を持たない版でも高さを保つ)。持たない要素には生やさない。
	if ('webkitPreservesPitch' in el) (el as HTMLMediaElement & { webkitPreservesPitch: boolean }).webkitPreservesPitch = true;
	el.defaultPlaybackRate = rate;
	el.playbackRate = rate;
}

// ── 速度のメニュー(契約2)。動画と音声のビューアが同じ働きを持つので、DOM の扱いをここにまとめる。
//    開いているかどうか(`$state`)は各ビューアが持ち、ここは要素と閉じ方を受け取るだけ。

/** メニューを開いた直後に、今の速度の項目へフォーカスを置く。 */
export function focusCheckedSpeedItem(menu: HTMLElement | undefined): void {
	menu?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
}

/**
 * メニュー(`role="menu"` の要素)の keydown。↑/↓・Home/End はフォーカスを動かすだけ、Enter は項目のボタンの
 * 既定の click に任せる。Escape は変えずに閉じてボタンへフォーカスを戻す(`close(true)`)。Tab も閉じる前に同期で
 * ボタンへフォーカスを戻し(`close(true)`)、既定の Tab の移動はボタンを起点に進ませる(preventDefault しない。
 * 項目がメニューごと消えてフォーカスがペインの外へ落ちないように)。どのキーもプレーヤーの Space・矢印へは上げない。
 */
export function handleSpeedMenuKeyDown(
	event: KeyboardEvent & { currentTarget: EventTarget & HTMLElement },
	close: (returnFocus: boolean) => void,
): void {
	event.stopPropagation();
	if (event.key === 'Escape') {
		event.preventDefault();
		close(true);
		return;
	}
	if (event.key === 'Tab') {
		close(true);
		return;
	}
	const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
	const next = menuFocusIndex(event.key, items.indexOf(document.activeElement as HTMLElement), items.length);
	if (next === null) return;
	event.preventDefault();
	items[next]?.focus();
}

/**
 * `container`(ボタンとメニューを包む要素)の外の pointerdown で `close` を呼ぶ(変えずに閉じる)。
 * 開いている間の `$effect` から呼び、返す関数を後片付けに返す。
 */
export function closeOnPointerDownOutside(container: HTMLElement | undefined, close: () => void): () => void {
	const onPointerDown = (event: PointerEvent) => {
		if (container?.contains(event.target as Node)) return;
		close();
	};
	document.addEventListener('pointerdown', onPointerDown, true);
	return () => document.removeEventListener('pointerdown', onPointerDown, true);
}
