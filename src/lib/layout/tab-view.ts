/**
 * タブごとの表示の状態(要件92 契約14・AC-92-11 の純関数の部分)。
 *
 * タブごとに持つ: スクロール位置・ファイル内検索のバーと語・Raw Source の切り替え・画像の Fit / Actual Size・SVG のソース表示・
 * 3D のカメラ・動画と音声の再生位置と再生中かどうか・本文の倍率【(q) 確定】(契約14 の 1)。表でないタブの動画・音声は一時停止する
 * (表に戻しても自動では再生しない=契約14 の 2)。選択とカーソルは編集面の中の値で、ここには置かない。
 * 復元(reload=契約19 の 1)に残すのはスクロール位置だけ。
 */
import { DEFAULT_ZOOM } from '$lib/zoom';
import type { CameraState } from '$lib/model-camera';
import type { TabId } from './tabs';

export interface TabView {
	/** 本文のスクロール位置(px)。 */
	scrollTop: number;
	/** ファイル内検索のバー。 */
	findOpen: boolean;
	/** 検索の語。 */
	findQuery: string;
	/** Raw Source の切り替え。 */
	rawSource: boolean;
	/** 画像の Fit / Actual Size。 */
	imageFit: 'fit' | 'actual';
	/** SVG のソース表示。 */
	svgSource: boolean;
	/** 動画・音声の再生位置(秒)。 */
	playbackPosition: number;
	/** 再生中か。 */
	playing: boolean;
	/** 本文の倍率(%・既定 DEFAULT_ZOOM=100)。 */
	zoom: number;
	/** 3D のカメラ(契約14 の 1)。null=ビューアの初期のカメラ(モデルから決める)。 */
	camera: CameraState | null;
}

export type TabViews = Record<TabId, TabView>;

export function defaultTabView(): TabView {
	return {
		scrollTop: 0,
		findOpen: false,
		findQuery: '',
		rawSource: false,
		imageFit: 'fit',
		svgSource: false,
		playbackPosition: 0,
		playing: false,
		zoom: DEFAULT_ZOOM,
		camera: null
	};
}

/** 無ければ既定(views は変えない)。 */
export function viewOf(views: TabViews, tabId: TabId): TabView {
	return views[tabId] ?? defaultTabView();
}

/** 値で控える(呼ぶ側が後で動かしても控えは変わらない)。 */
function copyCamera(camera: CameraState | null): CameraState | null {
	return camera === null ? null : {
				target: [...camera.target] as CameraState['target'],
				distance: camera.distance,
				orientation: [...camera.orientation] as CameraState['orientation']
			};
}

/** 部分更新。新しい値を返す。カメラは複製して持つ。 */
export function rememberView(views: TabViews, tabId: TabId, patch: Partial<TabView>): TabViews {
	const next = { ...viewOf(views, tabId), ...patch };
	if ('camera' in patch) next.camera = copyCamera(patch.camera ?? null);
	return { ...views, [tabId]: next };
}

/** 契約14 の 2: 表でなくなる=playing を false に(位置は残す)。再生していない・知らないタブは何も変えない。 */
export function hideTabView(views: TabViews, tabId: TabId): TabViews {
	const view = views[tabId];
	if (!view || !view.playing) return views;
	return { ...views, [tabId]: { ...view, playing: false } };
}

/** 閉じたタブの分を捨てる。 */
export function forgetViews(views: TabViews, keep: readonly TabId[]): TabViews {
	const kept = new Set(keep);
	const out: TabViews = {};
	for (const [id, view] of Object.entries(views)) if (kept.has(id)) out[id] = view;
	return out;
}

/** 復元(契約19 の 1)に残すのはスクロール位置だけ。 */
export function scrollPositions(views: TabViews): Record<TabId, number> {
	const out: Record<TabId, number> = {};
	for (const [id, view] of Object.entries(views)) out[id] = view.scrollTop;
	return out;
}

/** 復元: 既定+スクロール位置。 */
export function viewsFromScrollPositions(positions: Record<TabId, number>): TabViews {
	const out: TabViews = {};
	for (const [id, scrollTop] of Object.entries(positions)) out[id] = { ...defaultTabView(), scrollTop };
	return out;
}
