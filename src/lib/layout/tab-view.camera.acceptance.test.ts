/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 契約14 の 1 の残り: 画像の Fit / Actual Size・SVG のソース表示・
 * 3D のカメラも、タブを切り替えて戻ると戻る(純関数の部分。unit プロジェクト)
 *
 * tab-view.acceptance.test.ts の `TabView` に 3D のカメラの欄を足す。画像(imageFit)と SVG(svgSource)の欄は既にある。
 * 配線(ページが離れる直前に控え・戻って当てる)は tab-view.page-wiring.acceptance.test.ts。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- src/lib/layout/tab-view.ts(追記)---
 * import type { CameraState } from '$lib/model-camera';
 * export interface TabView {
 *   …(今の 9 つの欄)…
 *   /** 3D のカメラ(契約14 の 1)。null=ビューアの初期のカメラ(モデルから決める)。 *\/
 *   camera: CameraState | null;
 * }
 * // defaultTabView().camera === null。rememberView / hideTabView / forgetViews / viewOf は欄が増えても同じ規則。
 * // rememberView は camera を値で控える(渡したオブジェクトを複製する=呼ぶ側が後で動かしても控えは変わらない)。
 * // scrollPositions / viewsFromScrollPositions(復元)には載せない(reload では初期のカメラ)。
 * ```
 */
import { describe, expect, test } from 'vitest';
import type { CameraState } from '$lib/model-camera';
import { defaultTabView, hideTabView, rememberView, scrollPositions, viewOf, viewsFromScrollPositions } from './tab-view';

const CAMERA: CameraState = { target: [1, 2, 3], distance: 42, orientation: [0, 0.7071, 0, 0.7071] };

describe('契約14 の 1: 画像の Fit / Actual Size・SVG のソース表示・3D のカメラはタブごと', () => {
	test('既定: imageFit=fit・svgSource=false・camera=null', () => {
		const view = defaultTabView();
		expect(view.imageFit).toBe('fit');
		expect(view.svgSource).toBe(false);
		expect(view.camera).toBeNull();
	});

	test('3 つを控えて、別のタブの更新をはさんでも戻る', () => {
		let views = rememberView({}, 't1', { imageFit: 'actual', svgSource: true, camera: CAMERA });
		views = hideTabView(views, 't1');
		views = rememberView(views, 't2', { imageFit: 'fit', camera: { ...CAMERA, distance: 7 } });
		const back = viewOf(views, 't1');
		expect(back.imageFit).toBe('actual');
		expect(back.svgSource).toBe(true);
		expect(back.camera).toEqual(CAMERA);
		expect(viewOf(views, 't2').camera?.distance).toBe(7);
	});

	test('カメラは値で持つ(控えた後に元の値を変えても映らない)', () => {
		const camera: CameraState = { ...CAMERA };
		const views = rememberView({}, 't1', { camera });
		camera.distance = 1;
		expect(viewOf(views, 't1').camera?.distance).toBe(42);
	});

	test('復元(reload)に残すのはスクロール位置だけ: scrollPositions にカメラは入らず、戻した view のカメラは null', () => {
		const views = rememberView({}, 't1', { scrollTop: 10, camera: CAMERA, imageFit: 'actual' });
		expect(scrollPositions(views)).toEqual({ t1: 10 });
		const restored = viewOf(viewsFromScrollPositions({ t1: 10 }), 't1');
		expect(restored.camera).toBeNull();
		expect(restored.imageFit).toBe('fit');
	});
});
