/**
 * 要件100(動画と音声のビューアで再生速度を変えられる)の単体テスト — 速度の表と関数(`src/lib/playback-speed.ts`)。
 * 正本: docs/requirements/req-100.md(main)。
 *
 * 判定するもの:
 * - AC-100-1(段の表): `PLAYBACK_SPEEDS` が `[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]` の順でちょうど 7 段・既定
 *   `DEFAULT_PLAYBACK_SPEED` が 1(表の中にある)。ボタンとメニューの表示の文字 `formatPlaybackSpeed` が
 *   `0.5×`・`0.75×`・`1×`・`1.25×`・`1.5×`・`1.75×`・`2×`(末尾の 0 を省き、× は U+00D7)
 * - AC-100-4(キー)の段の動き: `stepPlaybackSpeed(rate, ±1)` が表の 1 段上/下。x2 で +1・x0.5 で −1 は端で止まる
 *   (回らない)
 * - AC-100-4(キー)の判定: `playbackSpeedKeyAction` が `>`(Shift + .)で 1・`<`(Shift + ,)で −1。Command・Control・
 *   Option のどれかが付いていれば null(今までどおり取らない)。ほかのキー(`.`・`,`・Space・矢印など)は null
 *
 * - AC-100-5(再生への当て方)の当て方の関数(周回2・/code-review の指摘4 の決定): `applyPlaybackSpeed(el, rate)` は
 *   `playbackRate`・`defaultPlaybackRate` にその値、`preservesPitch` に true を当てる。加えて、要素が接頭辞付きの
 *   `webkitPreservesPitch` を持つ(`'webkitPreservesPitch' in el`=自分のプロパティでも prototype の accessor でも)なら、
 *   それにも true を当てる。持たない要素には、その名前のプロパティを生やさない
 *
 * 名前と形はオーケストレーターの決定(周回1 の指示)のとおり。表の外の値(例 1.1)を渡したときの動きは契約に無いので
 * 判定しない(契約1「段の外の値を受けない」はビューアが表の値しか作らないことで満たす)。
 *
 * 実装前の見立て(赤の理由): `src/lib/playback-speed.ts` が無いので import が解決できず、このファイルごと赤。
 * 周回2 で足した applyPlaybackSpeed の件の赤の理由: `webkitPreservesPitch` を当てない(自分のプロパティ・prototype の
 * accessor の 2 件)。「生やさない」の 2 件は守り(今の実装で緑)。
 */
import { describe, expect, it } from 'vitest';
import {
	DEFAULT_PLAYBACK_SPEED,
	PLAYBACK_SPEEDS,
	applyPlaybackSpeed,
	formatPlaybackSpeed,
	playbackSpeedKeyAction,
	stepPlaybackSpeed,
} from './playback-speed';

const EXPECTED_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const EXPECTED_TEXTS = ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×'];
const TIMES = '×';

type KeyEventLike = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean };
const keyOf = (key: string, mods: Partial<Omit<KeyEventLike, 'key'>> = {}): KeyEventLike => ({
	key,
	metaKey: false,
	ctrlKey: false,
	altKey: false,
	...mods,
});

describe('AC-100-1 段の表(要件100 契約1)', () => {
	it('PLAYBACK_SPEEDS は [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] の順でちょうど 7 段', () => {
		expect([...PLAYBACK_SPEEDS]).toEqual(EXPECTED_SPEEDS);
		expect(PLAYBACK_SPEEDS).toHaveLength(7);
	});

	it('既定(DEFAULT_PLAYBACK_SPEED)は 1 で、表の中にある', () => {
		expect(DEFAULT_PLAYBACK_SPEED).toBe(1);
		expect(PLAYBACK_SPEEDS).toContain(DEFAULT_PLAYBACK_SPEED);
	});

	it.each(EXPECTED_SPEEDS.map((rate, i) => [rate, EXPECTED_TEXTS[i]!] as const))(
		'formatPlaybackSpeed(%s) は %s(末尾の 0 を省き、× を付ける)',
		(rate, text) => {
			expect(formatPlaybackSpeed(rate)).toBe(text);
		},
	);

	it('表示の × は U+00D7(MULTIPLICATION SIGN)で、ラテン文字の x ではない', () => {
		for (const rate of EXPECTED_SPEEDS) {
			const text = formatPlaybackSpeed(rate);
			expect(text.endsWith(TIMES), `${rate} → ${JSON.stringify(text)}`).toBe(true);
			expect(text.includes('x') || text.includes('X'), `${rate} → ${JSON.stringify(text)}`).toBe(false);
		}
	});

	it('表のすべての段の表示の文字が互いに違う(メニューの 7 項目が見分けられる)', () => {
		const texts = PLAYBACK_SPEEDS.map((rate) => formatPlaybackSpeed(rate));
		expect(new Set(texts).size).toBe(PLAYBACK_SPEEDS.length);
		expect(texts).toEqual(EXPECTED_TEXTS);
	});
});

describe('AC-100-4 段の上下(要件100 契約3: 1 段ずつ・端で止まる)', () => {
	it.each(EXPECTED_SPEEDS.slice(0, -1).map((rate, i) => [rate, EXPECTED_SPEEDS[i + 1]!] as const))(
		'stepPlaybackSpeed(%s, 1) は 1 段上の %s',
		(rate, next) => {
			expect(stepPlaybackSpeed(rate, 1)).toBe(next);
		},
	);

	it.each(EXPECTED_SPEEDS.slice(1).map((rate, i) => [rate, EXPECTED_SPEEDS[i]!] as const))(
		'stepPlaybackSpeed(%s, -1) は 1 段下の %s',
		(rate, prev) => {
			expect(stepPlaybackSpeed(rate, -1)).toBe(prev);
		},
	);

	it('x2 で 1 段上げても x2 のまま(回って x0.5 にならない)', () => {
		expect(stepPlaybackSpeed(2, 1)).toBe(2);
	});

	it('x0.5 で 1 段下げても x0.5 のまま(回って x2 にならない)', () => {
		expect(stepPlaybackSpeed(0.5, -1)).toBe(0.5);
	});

	it('x1 から上げ続けると 1.25 → 1.5 → 1.75 → 2 → 2(端で止まる)', () => {
		const seen: number[] = [];
		let rate = 1;
		for (let i = 0; i < 5; i++) {
			rate = stepPlaybackSpeed(rate, 1);
			seen.push(rate);
		}
		expect(seen).toEqual([1.25, 1.5, 1.75, 2, 2]);
	});

	it('x1 から下げ続けると 0.75 → 0.5 → 0.5(端で止まる)', () => {
		const seen: number[] = [];
		let rate = 1;
		for (let i = 0; i < 3; i++) {
			rate = stepPlaybackSpeed(rate, -1);
			seen.push(rate);
		}
		expect(seen).toEqual([0.75, 0.5, 0.5]);
	});
});

describe('AC-100-4 キーの判定(要件100 契約3: Shift + . / Shift + ,・修飾キー付きは取らない)', () => {
	it("'>'(Shift + .)は 1 段上(1)", () => {
		expect(playbackSpeedKeyAction(keyOf('>'))).toBe(1);
	});

	it("'<'(Shift + ,)は 1 段下(-1)", () => {
		expect(playbackSpeedKeyAction(keyOf('<'))).toBe(-1);
	});

	it.each([
		['metaKey(Command)', { metaKey: true }],
		['ctrlKey(Control)', { ctrlKey: true }],
		['altKey(Option)', { altKey: true }],
		['Command + Option', { metaKey: true, altKey: true }],
	] as const)("%s が付いた '>' と '<' は取らない(null)", (_label, mods) => {
		expect(playbackSpeedKeyAction(keyOf('>', mods))).toBeNull();
		expect(playbackSpeedKeyAction(keyOf('<', mods))).toBeNull();
	});

	it.each(['.', ',', ' ', 'ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape', 'a', 'Shift'])(
		'ほかのキー %j は null(Space・←/→ の働きはビューアの今の割り当てのまま)',
		(key) => {
			expect(playbackSpeedKeyAction(keyOf(key))).toBeNull();
		},
	);
});

/**
 * 偽の要素。WebKit の `webkitPreservesPitch` は HTMLMediaElement.prototype の accessor なので、prototype に置いた形と
 * 自分のプロパティに置いた形の両方を用意する(`in` で見る実装ならどちらでも当たる)。jsdom の素の要素はどちらの名前も持たない。
 */
type PitchFields = { preservesPitch?: boolean; webkitPreservesPitch?: boolean; playbackRate: number; defaultPlaybackRate: number };

class WebkitPrototypeMedia {
	playbackRate = 1;
	defaultPlaybackRate = 1;
	#webkit = false;
	get webkitPreservesPitch(): boolean {
		return this.#webkit;
	}
	set webkitPreservesPitch(value: boolean) {
		this.#webkit = value;
	}
}

const asMedia = (el: object) => el as unknown as HTMLMediaElement;

describe('AC-100-5 当て方の関数 applyPlaybackSpeed(要件100 契約4・/code-review の指摘4 の決定)', () => {
	it('playbackRate・defaultPlaybackRate にその値、preservesPitch に true を当てる', () => {
		const el: PitchFields = { playbackRate: 1, defaultPlaybackRate: 1 };
		applyPlaybackSpeed(asMedia(el), 1.5);
		expect(el.playbackRate).toBe(1.5);
		expect(el.defaultPlaybackRate).toBe(1.5);
		expect(el.preservesPitch).toBe(true);
	});

	it('webkitPreservesPitch を自分のプロパティに持つ要素なら、それにも true を当てる', () => {
		const el: PitchFields = { playbackRate: 1, defaultPlaybackRate: 1, preservesPitch: false, webkitPreservesPitch: false };
		applyPlaybackSpeed(asMedia(el), 2);
		expect(el.webkitPreservesPitch, 'webkitPreservesPitch も true').toBe(true);
		expect(el.preservesPitch).toBe(true);
		expect(el.playbackRate).toBe(2);
	});

	it('webkitPreservesPitch を prototype の accessor に持つ要素(WebKit の形)でも、それに true を当てる', () => {
		const el = new WebkitPrototypeMedia();
		expect('webkitPreservesPitch' in el, '前提: in で見える').toBe(true);
		expect(Object.prototype.hasOwnProperty.call(el, 'webkitPreservesPitch'), '前提: 自分のプロパティではない').toBe(false);
		applyPlaybackSpeed(asMedia(el), 0.5);
		expect(el.webkitPreservesPitch, 'prototype の setter を通って true').toBe(true);
		expect(el.playbackRate).toBe(0.5);
		expect(el.defaultPlaybackRate).toBe(0.5);
	});

	it('webkitPreservesPitch を持たない要素には、その名前のプロパティを生やさない', () => {
		const el: PitchFields = { playbackRate: 1, defaultPlaybackRate: 1 };
		applyPlaybackSpeed(asMedia(el), 0.75);
		expect('webkitPreservesPitch' in el, 'webkitPreservesPitch を足さない').toBe(false);
		expect(el.preservesPitch).toBe(true);
		expect(el.playbackRate).toBe(0.75);
	});

	it('jsdom の素の <audio> / <video>(どちらの名前も持たない)にも webkitPreservesPitch を生やさない', () => {
		for (const tag of ['audio', 'video'] as const) {
			const el = document.createElement(tag);
			expect('webkitPreservesPitch' in el, `前提: jsdom の <${tag}> は持たない`).toBe(false);
			applyPlaybackSpeed(el, 1.25);
			expect('webkitPreservesPitch' in el, `<${tag}> に webkitPreservesPitch を足さない`).toBe(false);
			expect(el.playbackRate).toBe(1.25);
			expect((el as HTMLMediaElement & { preservesPitch?: boolean }).preservesPitch).toBe(true);
		}
	});
});
