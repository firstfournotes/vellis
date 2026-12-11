/**
 * 要件101 の受け入れテスト(正本 docs/requirements/req-101.md)— AC-101-5 の境の幅(純関数)
 *
 * 判定するもの:
 * - AC-101-5(狭いとき)の判定の核= `src/lib/media-controls.ts`
 *   - `MEDIA_CONTROLS_COMPACT_WIDTH_PX`: 境の幅(px)。正の有限の数(値そのものは実装役が実機で決める=取り決め)
 *   - `mediaControlsCompact(width)`: `0 < width < 境` のとき true。境ちょうど・境より広いは false。
 *     0 や NaN(=まだ測れていない)・負・無限大は false(測る前に文字を消さない)
 *
 * 列に class `compact` が付くこと(DOM)は `src/components/media-controls.req101.wiring.test.ts`、
 * CSS の形(visually-hidden・display: none にしない・1 行のまま)は `src/lib/media-controls-source.req101.acceptance.test.ts`。
 * 境の値が「文字ありの 3 組が重ならず収まる幅」かは実機のゲート(AC-101-8)で確かめる。
 *
 * 実装前の見立て(赤の理由): `src/lib/media-controls.ts` が無い(import の解決に失敗)。
 */
import { describe, expect, test } from 'vitest';
import { MEDIA_CONTROLS_COMPACT_WIDTH_PX, mediaControlsCompact } from './media-controls';

const EDGE = MEDIA_CONTROLS_COMPACT_WIDTH_PX;

describe('AC-101-5 境の幅: MEDIA_CONTROLS_COMPACT_WIDTH_PX と mediaControlsCompact(width)', () => {
	test('境の幅は正の有限の数(px)', () => {
		expect(typeof EDGE).toBe('number');
		expect(Number.isFinite(EDGE)).toBe(true);
		expect(EDGE).toBeGreaterThan(0);
	});

	test('境より狭い(0 < width < 境)と true(文字を見えなくしてアイコンだけ)', () => {
		expect(mediaControlsCompact(EDGE - 1)).toBe(true);
		expect(mediaControlsCompact(EDGE - 0.5)).toBe(true);
		expect(mediaControlsCompact(Math.floor(EDGE / 2))).toBe(true);
		expect(mediaControlsCompact(1)).toBe(true);
	});

	test('境ちょうど・境より広いと false(文字が見える)', () => {
		expect(mediaControlsCompact(EDGE)).toBe(false);
		expect(mediaControlsCompact(EDGE + 1)).toBe(false);
		expect(mediaControlsCompact(EDGE * 3)).toBe(false);
	});

	test('0・NaN(まだ測れていない)・負・無限大は false', () => {
		expect(mediaControlsCompact(0)).toBe(false);
		expect(mediaControlsCompact(Number.NaN)).toBe(false);
		expect(mediaControlsCompact(-10)).toBe(false);
		expect(mediaControlsCompact(Number.POSITIVE_INFINITY)).toBe(false);
	});
});
