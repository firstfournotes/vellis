/**
 * 要件105 の受け入れテスト(正本 docs/requirements/req-105.md・main)— スペクトラムの帯の既定の高さ(AC-105-5・契約3)
 * (純関数と定数・unit プロジェクト)
 *
 * 契約3: `DEFAULT_SPECTRUM_HEIGHT` を 120 → 180(1.5 倍)。最小・上限(窓の高さの 4 割)・境のドラッグ・覚えた高さの
 * 読み戻しは変えない(覚えた高さがある人はその高さのまま)。
 *
 * ## 判定するもの
 * - 既定の高さが 180(値固定)。何も覚えていない・読めない値のときの読み戻しが 180
 * - 覚えた高さがあればそれを使う(前の既定の 120 を覚えている人は 120 のまま。既定より大きい値もそのまま)
 * - 上限は窓の高さの 4 割のまま(既定の 180 より 4 割が小さい窓では 4 割が勝つ)・最小は 48 のまま(4 割が最小より小さい窓では最小が勝つ)
 *
 * ## ほかのテストが見るもの(重ねない)
 * - 帯の DOM の高さが定数どおり・ドラッグで伸びる・保存の鍵: `src/components/{Audio,Video}Viewer.spectrum.wiring.test.ts`(定数経由。無改変)
 * - 帯の DOM の高さが 180px(字面): `src/components/media-controls.req105.wiring.test.ts`
 * - 鍵の名前・保存・clamp の形: `src/lib/audio-spectrum.acceptance.test.ts` の AC-91-9(無改変)
 * - 波形の帯の既定(`DEFAULT_WAVEFORM_HEIGHT` = 84・契約3 の 2): `src/lib/waveform-resize.acceptance.test.ts`(値固定。無改変)
 *
 * ## 実装前の見立て(赤の理由)
 * `DEFAULT_SPECTRUM_HEIGHT` が 120 のまま: 「既定は 180」「何も覚えていない → 180」「読めない値 → 180」「小さい窓では 4 割が勝つ」が赤。
 * 「覚えた高さ」「上限」「最小」は実装の前から緑(変えないことの確認)。
 */
import { beforeEach, describe, expect, test } from 'vitest';
import {
	DEFAULT_SPECTRUM_HEIGHT,
	MIN_SPECTRUM_HEIGHT,
	SPECTRUM_HEIGHT_STORAGE_KEY,
	clampSpectrumHeight,
	loadSpectrumHeight,
} from './audio-spectrum';

beforeEach(() => {
	localStorage.clear();
});

describe('AC-105-5 スペクトラムの帯の既定の高さは 180px(契約3 の 1)', () => {
	test('DEFAULT_SPECTRUM_HEIGHT は 180(前の 120 の 1.5 倍)', () => {
		expect(DEFAULT_SPECTRUM_HEIGHT).toBe(180);
	});

	test('何も覚えていないとき、読み戻しは 180(窓が十分に高いとき)', () => {
		expect(localStorage.getItem(SPECTRUM_HEIGHT_STORAGE_KEY)).toBeNull();
		expect(loadSpectrumHeight(800)).toBe(180);
		expect(loadSpectrumHeight(1200)).toBe(180);
	});

	test('覚えた値が読めない(数でない・空)ときも 180', () => {
		for (const raw of ['abc', '', '   ', 'NaN', 'Infinity']) {
			localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, raw);
			expect(loadSpectrumHeight(800), `保存値 ${JSON.stringify(raw)}`).toBe(180);
		}
	});
});

describe('AC-105-5 覚えた高さがあればそれを使う(契約3 の 1。覚えた人はその高さのまま)', () => {
	test('前の既定の 120 を覚えている人は 120 のまま(180 に変わらない)', () => {
		localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, '120');
		expect(loadSpectrumHeight(800)).toBe(120);
	});

	test('既定より小さい値・大きい値のどちらも、覚えた値のまま(窓の 4 割までは)', () => {
		localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, '64');
		expect(loadSpectrumHeight(800)).toBe(64);
		localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, '250');
		expect(loadSpectrumHeight(800)).toBe(250);
		localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, '180');
		expect(loadSpectrumHeight(800)).toBe(180);
	});
});

describe('AC-105-5 上限(窓の高さの 4 割)と最小(48px)は前のまま(契約3 の 1)', () => {
	test('最小は 48 のまま', () => {
		expect(MIN_SPECTRUM_HEIGHT).toBe(48);
		expect(clampSpectrumHeight(10, 800)).toBe(48);
	});

	test('上限は窓の高さの 4 割のまま(800 → 320・1000 → 400)', () => {
		expect(clampSpectrumHeight(9999, 800)).toBe(320);
		expect(clampSpectrumHeight(9999, 1000)).toBe(400);
		localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, '9999');
		expect(loadSpectrumHeight(800)).toBe(320);
	});

	test('何も覚えていないとき、4 割が 180 より小さい窓では 4 割が勝つ(窓 400 → 160)', () => {
		expect(loadSpectrumHeight(400)).toBe(160);
		// 4 割がちょうど 180 の窓(450)と、それより高い窓では既定の 180。
		expect(loadSpectrumHeight(450)).toBe(180);
		expect(loadSpectrumHeight(451)).toBe(180);
	});

	test('4 割が最小より小さい窓では最小が勝つ(窓 100 → 48。既定が 180 でも同じ)', () => {
		expect(loadSpectrumHeight(100)).toBe(48);
		expect(clampSpectrumHeight(DEFAULT_SPECTRUM_HEIGHT, 100)).toBe(48);
	});
});
