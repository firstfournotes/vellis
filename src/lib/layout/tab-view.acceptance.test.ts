/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— タブごとの状態(契約14・AC-92-11 の純関数の部分)
 * (unit プロジェクト)
 *
 * タブごとに持つ: スクロール位置・選択とカーソル・ファイル内検索のバーと語・Raw Source の切り替え・画像の Fit / Actual Size・
 * SVG のソース表示・3D のカメラ・動画と音声の再生位置と再生中かどうか・本文の倍率【(q) 確定】(契約14 の 1)。
 * 表でないタブの動画・音声は一時停止する(表に戻しても自動では再生しない)(契約14 の 2)。
 *
 * 選択とカーソル・3D のカメラは編集面 / three.js の中の値で、ここには置かない(部品を DOM に残す=契約14 の 3 で保たれる)。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- 新規 src/lib/layout/tab-view.ts ---
 * import type { TabId } from './tabs';
 * export interface TabView {
 *   scrollTop: number;                       // 本文のスクロール位置(px)
 *   findOpen: boolean;                       // ファイル内検索のバー
 *   findQuery: string;                       // 検索の語
 *   rawSource: boolean;                      // Raw Source の切り替え
 *   imageFit: 'fit' | 'actual';              // 画像の Fit / Actual Size
 *   svgSource: boolean;                      // SVG のソース表示
 *   playbackPosition: number;                // 動画・音声の再生位置(秒)
 *   playing: boolean;                        // 再生中か
 *   zoom: number;                            // 本文の倍率(%・既定 DEFAULT_ZOOM=100)
 * }
 * export type TabViews = Record<TabId, TabView>;
 * export function defaultTabView(): TabView;                       // 上の既定(scrollTop 0・閉・''・false・'fit'・false・0・false・DEFAULT_ZOOM)
 * export function viewOf(views: TabViews, tabId: TabId): TabView;  // 無ければ既定(views は変えない)
 * export function rememberView(views: TabViews, tabId: TabId, patch: Partial<TabView>): TabViews;  // 部分更新。新しい値を返す
 * export function hideTabView(views: TabViews, tabId: TabId): TabViews;   // 契約14 の 2: 表でなくなる=playing を false に(位置は残す)
 * export function forgetViews(views: TabViews, keep: readonly TabId[]): TabViews;  // 閉じたタブの分を捨てる
 * export function scrollPositions(views: TabViews): Record<TabId, number>;  // 復元(契約19 の 1)に残すのはスクロール位置だけ
 * export function viewsFromScrollPositions(positions: Record<TabId, number>): TabViews;  // 復元: 既定+スクロール位置
 * ```
 */
import { describe, expect, test } from 'vitest';
import { DEFAULT_ZOOM } from '$lib/zoom';
import {
	defaultTabView,
	forgetViews,
	hideTabView,
	rememberView,
	scrollPositions,
	viewOf,
	viewsFromScrollPositions,
	type TabView,
	type TabViews,
} from './tab-view';

const DEFAULT: TabView = {
	scrollTop: 0,
	findOpen: false,
	findQuery: '',
	rawSource: false,
	imageFit: 'fit',
	svgSource: false,
	playbackPosition: 0,
	playing: false,
	zoom: DEFAULT_ZOOM,
	// 2026-12-01 追記(契約14 の 1 の残り=tab-view.camera.acceptance.test.ts): 3D のカメラ。null=ビューアの初期のカメラ。
	camera: null,
};

describe('契約14 の 1: タブごとの状態の既定', () => {
	test('defaultTabView は 10 の欄を既定で持つ(倍率は DEFAULT_ZOOM・カメラは null)', () => {
		expect(defaultTabView()).toEqual(DEFAULT);
		expect(DEFAULT_ZOOM).toBe(100);
	});

	test('viewOf は無ければ既定を返し、views は変えない', () => {
		const views: TabViews = {};
		expect(viewOf(views, 't1')).toEqual(DEFAULT);
		expect(views).toEqual({});
	});

	test('rememberView は部分更新で新しい値を返す(入力は変えない)', () => {
		const views: TabViews = {};
		const next = rememberView(views, 't1', { scrollTop: 320, findQuery: 'todo', findOpen: true });
		expect(views).toEqual({});
		expect(viewOf(next, 't1')).toEqual({ ...DEFAULT, scrollTop: 320, findQuery: 'todo', findOpen: true });
		const again = rememberView(next, 't1', { rawSource: true, zoom: 125 });
		expect(viewOf(again, 't1')).toEqual({ ...DEFAULT, scrollTop: 320, findQuery: 'todo', findOpen: true, rawSource: true, zoom: 125 });
		expect(viewOf(next, 't1').rawSource).toBe(false);
	});

	test('タブごとに別(t1 の更新は t2 に映らない)', () => {
		let views: TabViews = {};
		views = rememberView(views, 't1', { scrollTop: 10, imageFit: 'actual' });
		views = rememberView(views, 't2', { scrollTop: 20, svgSource: true });
		expect(viewOf(views, 't1')).toEqual({ ...DEFAULT, scrollTop: 10, imageFit: 'actual' });
		expect(viewOf(views, 't2')).toEqual({ ...DEFAULT, scrollTop: 20, svgSource: true });
	});
});

describe('AC-92-11: 切り替えて戻ると戻る・表でない動画と音声は一時停止', () => {
	test('hideTabView は playing を false にし、再生位置は残す(表に戻しても自動では再生しない)', () => {
		let views = rememberView({}, 't1', { playbackPosition: 42.5, playing: true, scrollTop: 7 });
		views = hideTabView(views, 't1');
		expect(viewOf(views, 't1')).toEqual({ ...DEFAULT, playbackPosition: 42.5, playing: false, scrollTop: 7 });
	});

	test('hideTabView は再生していないタブ・知らないタブでは何も足さない', () => {
		const views = rememberView({}, 't1', { scrollTop: 5 });
		expect(hideTabView(views, 't1')).toEqual(views);
		expect(hideTabView(views, 'nope')).toEqual(views);
	});

	test('切り替えて戻る=別のタブの更新をはさんでも、元のタブの値は同じ', () => {
		let views = rememberView({}, 't1', { scrollTop: 300, findQuery: 'abc', rawSource: true, playbackPosition: 12 });
		views = hideTabView(views, 't1');
		views = rememberView(views, 't2', { scrollTop: 50, findQuery: 'xyz' });
		views = hideTabView(views, 't2');
		expect(viewOf(views, 't1')).toEqual({ ...DEFAULT, scrollTop: 300, findQuery: 'abc', rawSource: true, playbackPosition: 12 });
	});
});

describe('閉じたタブの分を捨てる・復元に残すのはスクロール位置だけ(契約19 の 1)', () => {
	test('forgetViews は keep に無い鍵を捨てる', () => {
		let views: TabViews = {};
		views = rememberView(views, 't1', { scrollTop: 1 });
		views = rememberView(views, 't2', { scrollTop: 2 });
		views = rememberView(views, 't3', { scrollTop: 3 });
		const kept = forgetViews(views, ['t1', 't3']);
		expect(Object.keys(kept).sort()).toEqual(['t1', 't3']);
		expect(Object.keys(views).sort()).toEqual(['t1', 't2', 't3']);
	});

	test('scrollPositions は scrollTop だけを鍵ごとに', () => {
		let views: TabViews = {};
		views = rememberView(views, 't1', { scrollTop: 120, findQuery: 'q', playing: true });
		views = rememberView(views, 't2', { rawSource: true });
		expect(scrollPositions(views)).toEqual({ t1: 120, t2: 0 });
	});

	test('viewsFromScrollPositions は既定にスクロール位置を載せる(往復)', () => {
		const positions = { t1: 120, t2: 0 };
		const views = viewsFromScrollPositions(positions);
		expect(viewOf(views, 't1')).toEqual({ ...DEFAULT, scrollTop: 120 });
		expect(viewOf(views, 't2')).toEqual(DEFAULT);
		expect(scrollPositions(views)).toEqual(positions);
	});
});
