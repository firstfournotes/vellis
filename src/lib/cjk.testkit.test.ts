/**
 * Issue #944: UI の英語の検査(日本語の文字が無いこと)に使う CJK の正規表現の範囲。
 *
 * 33 か所のテストが互換漢字の開始 U+F900 のつもりで統合漢字の U+8C48 を範囲の始まりに書いていたため、範囲が
 * U+8C48–U+FAFF になり、ハングル・Yi・サロゲート(u フラグ無しなので絵文字)・私用領域までを「日本語」と判定していた。
 * 共有の定数 `$lib/cjk.testkit` の `CJK` に寄せ、範囲を次の 4 つに固定する:
 *   U+3000–30FF(CJK 記号・かな)・U+3400–9FFF(拡張 A と統合漢字)・U+F900–FAFF(互換漢字)・U+FF00–FFEF(全角形)
 *
 * 文字はテストの中で `String.fromCodePoint` で作る(このファイルにハングル・絵文字・U+8C48 を直に書かない。
 * 書くと、下の再発防止の走査や AC-51-1 の走査がこのファイル自身に当たる)。
 */
import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { CJK } from '$lib/cjk.testkit';
import { CJK as PANEL_ACTIONS_CJK } from '$lib/layout/panel-actions-scan.testkit';

const ch = (cp: number) => String.fromCodePoint(cp);
const hex = (cp: number) => `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;

/** 正しい範囲(両端を含む)。 */
const RANGES: ReadonlyArray<readonly [number, number]> = [
	[0x3000, 0x30ff],
	[0x3400, 0x9fff],
	[0xf900, 0xfaff],
	[0xff00, 0xffef],
];
const inRanges = (cp: number) => RANGES.some(([lo, hi]) => cp >= lo && cp <= hi);

describe('Issue #944: 共有の CJK の範囲', () => {
	test.each([
		[0x3042, 'ひらがな あ'],
		[0x30a2, 'カタカナ ア'],
		[0x3001, 'CJK 記号 読点'],
		[0x3000, '全角空白(範囲の始まり)'],
		[0x30ff, 'U+30FF(範囲の終わり)'],
		[0x3400, '拡張 A の始まり'],
		[0x4e00, '統合漢字の始まり'],
		[0x6f22, '統合漢字 漢'],
		[0x8c48, '統合漢字 U+8C48(誤って範囲の始まりに使われていた文字。統合漢字なので一致する)'],
		[0x9fff, 'U+9FFF(統合漢字の範囲の終わり)'],
		[0xf900, '互換漢字の始まり'],
		[0xfa11, '互換漢字 U+FA11'],
		[0xfaff, 'U+FAFF(互換漢字の範囲の終わり)'],
		[0xff00, '全角形の始まり'],
		[0xff21, '全角 A'],
		[0xff71, '半角カタカナ ア'],
		[0xffef, 'U+FFEF(全角形の範囲の終わり)'],
	])('%s は日本語と判定する(%s)', (cp) => {
		expect(CJK.test(ch(cp)), hex(cp)).toBe(true);
		expect(CJK.test(`Open ${ch(cp)} file`), `${hex(cp)} in an English sentence`).toBe(true);
	});

	test.each([
		['ASCII の英文', 'Open in New Window'],
		['ASCII の記号と数字', 'dev-req-96-stage1 #3 (2026-12-07 09:00 JST) [x] {y} <z> ~!@$%^&*_+=|;:\'",./?'],
		['アクセント付きのラテン文字', `Caf${ch(0xe9)} na${ch(0xef)}ve r${ch(0xe9)}sum${ch(0xe9)} ${ch(0xc5)}ngstr${ch(0xf6)}m`],
		['空文字', ''],
	])('%s は日本語と判定しない', (_label, text) => {
		expect(CJK.test(text)).toBe(false);
	});

	test.each([
		[0x2fff, 'U+2FFF(範囲の直前)'],
		[0x3100, 'U+3100(かなの範囲の直後)'],
		[0x33ff, 'U+33FF(拡張 A の直前)'],
		[0xa000, 'Yi U+A000(U+9FFF と U+F900 の間)'],
		[0xac00, 'ハングル U+AC00(U+9FFF と U+F900 の間)'],
		[0xd55c, 'ハングル U+D55C'],
		[0xd7a3, 'ハングル U+D7A3'],
		[0xd83d, '上位サロゲートの単独 U+D83D'],
		[0xdc00, '下位サロゲートの単独 U+DC00'],
		[0xe000, '私用領域 U+E000(U+9FFF と U+F900 の間)'],
		[0xf8ff, 'U+F8FF(互換漢字の直前)'],
		[0xfb00, 'U+FB00(互換漢字の範囲の直後)'],
		[0xfeff, 'U+FEFF(全角形の直前)'],
		[0xfff0, 'U+FFF0(全角形の範囲の直後)'],
		[0x1f600, '絵文字 U+1F600(サロゲートの対)'],
		[0x1f514, '絵文字 U+1F514(サロゲートの対)'],
	])('%s は日本語と判定しない(%s)', (cp) => {
		expect(CJK.test(ch(cp)), hex(cp)).toBe(false);
		expect(CJK.test(`Bell ${ch(cp)} ring`), `${hex(cp)} in an English sentence`).toBe(false);
	});

	test('基本多言語面の全ての符号位置で、一致するのは正しい 4 つの範囲だけ', () => {
		const wrong: string[] = [];
		for (let cp = 0; cp <= 0xffff; cp++) {
			const got = CJK.test(String.fromCharCode(cp));
			if (got !== inRanges(cp)) wrong.push(`${hex(cp)}: ${got ? 'matched' : 'not matched'}`);
		}
		expect(wrong.slice(0, 20), `${wrong.length} code points disagree`).toEqual([]);
	});

	test('g・y のフラグを持たない(33 か所で同じ定数を .test に繰り返し使うので、lastIndex を持ち越さない)', () => {
		expect(CJK.global).toBe(false);
		expect(CJK.sticky).toBe(false);
		const text = `Open ${ch(0x3042)}`;
		expect([CJK.test(text), CJK.test(text), CJK.test(text)]).toEqual([true, true, true]);
	});

	test('panel-actions-scan.testkit の CJK は同じ定数(定義を 1 か所に寄せる)', () => {
		expect(PANEL_ACTIONS_CJK).toBe(CJK);
	});
});

describe('Issue #944: 再発防止の走査', () => {
	const SRC = resolve(__dirname, '..');

	const sourceFiles = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
			const p = join(dir, e.name);
			if (e.isDirectory()) return sourceFiles(p);
			return /\.(ts|svelte)$/.test(e.name) ? [p] : [];
		});

	test('src/ の .ts・.svelte に、U+8C48 を始まりとする文字クラスの範囲(U+8C48 の直後に -)が 0 件', () => {
		// U+8C48 をこのファイルに直に書かないよう、エスケープで組む。
		const bad = new RegExp('\\u8C48-');
		const files = sourceFiles(SRC);
		expect(files.length, 'scanned files').toBeGreaterThan(100);
		const hits: string[] = [];
		for (const file of files) {
			readFileSync(file, 'utf-8')
				.split('\n')
				.forEach((line, i) => {
					if (bad.test(line)) hits.push(`src/${relative(SRC, file)}:${i + 1}`);
				});
		}
		expect(hits, `${hits.length} places start a CJK range at ${hex(0x8c48)} (should be ${hex(0xf900)})`).toEqual([]);
	});
});
