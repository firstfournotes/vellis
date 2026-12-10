/**
 * 要件76(ターミナル)ステージ2 周回3 の受け入れテスト — 行と桁を CodeMirror の文書の位置にする純関数
 * (docs/requirements/req-76.md「## ステージ2 の見直し(2026-12-08・由谷)」の 5・(s2-d)・AC-76-35。unit プロジェクト)
 *
 * 見る AC: **AC-76-35** の位置の計算。行が文書より長ければ最後の行・桁が行より長ければ行末(推奨)。
 * 面の配線(開いたときにカーソルを置いてスクロールする)は `src/components/CodeEditor.req76-reveal.wiring.test.ts`。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/editor/line-position.ts(新規。純関数)
 * import type { Text } from '@codemirror/state';
 * /** ターミナルのリンクの行と桁(1 始まり)。 *\/
 * export interface TextPosition { line: number; column?: number }
 * /**
 *  * 行と桁(1 始まり)を文書の位置(0 始まり・UTF-16)にする。
 *  * - line < 1 は 1 行目・line > doc.lines は最後の行
 *  * - column 無し・column < 1 はその行の頭。column > 行の長さ + 1 はその行の末尾(改行の手前)
 *  * - 桁は UTF-16 の単位で数える(CodeMirror の位置と同じ)
 *  * - 文書が BOM(U+FEFF)で始まるとき、1 行目の頭は BOM の後(BOM の前にカーソルを置かない=CodeEditor の bomGuard と同じ考え)
 *  *\/
 * export function lineColumnToOffset(doc: Text, line: number, column?: number): number;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 桁が行より長いときは行末(推奨)。行が文書より長いときは最後の行(本文)。最後の行のどこに置くかは固定しない
 *   (行が無いので桁の意味が無い。行の頭でも桁を当てても可)
 * - 桁は UTF-16 の単位(CodeMirror の位置と同じ)。tsc・eslint の桁も UTF-16 の単位。サロゲートペアは固定しない
 * - 引数は CodeMirror の `Text`(面の `view.state.doc`)。改行コード(CRLF)は Text の行で吸収される
 */
import { describe, expect, test } from 'vitest';
import { Text } from '@codemirror/state';
import { lineColumnToOffset } from './line-position';

// 'first' (0..5) \n 'second line' (6..17) \n 'third' (18..23) \n '' (24)
const DOC = Text.of(['first', 'second line', 'third', '']);

describe('AC-76-35: 行と桁 → 文書の位置', () => {
	test('1 行目・桁なし → 0', () => {
		expect(lineColumnToOffset(DOC, 1)).toBe(0);
	});

	test('2 行目・桁なし → その行の頭', () => {
		expect(lineColumnToOffset(DOC, 2)).toBe(6);
	});

	test('桁は 1 始まり(2 行目 1 桁 = 行の頭・4 桁 = 頭 + 3)', () => {
		expect(lineColumnToOffset(DOC, 2, 1)).toBe(6);
		expect(lineColumnToOffset(DOC, 2, 4)).toBe(9);
		expect(lineColumnToOffset(DOC, 3, 5)).toBe(22);
	});

	test('行末のすぐ後ろ(行の長さ + 1 桁)は行末', () => {
		expect(lineColumnToOffset(DOC, 1, 6)).toBe(5);
	});

	test('桁が行より長い → その行の末尾(次の行へはみ出さない)', () => {
		expect(lineColumnToOffset(DOC, 2, 100)).toBe(17);
		expect(lineColumnToOffset(DOC, 1, 9999)).toBe(5);
	});

	test('行が文書より長い → 最後の行', () => {
		for (const [line, column] of [
			[99, undefined],
			[5, undefined],
			[1000, 3],
		] as const) {
			const at = lineColumnToOffset(DOC, line, column);
			expect(at).toBeGreaterThanOrEqual(0);
			expect(at).toBeLessThanOrEqual(DOC.length);
			expect(DOC.lineAt(at).number, `line ${line}`).toBe(DOC.lines);
		}
	});

	test('最後の行が中身のある行でも、行が長すぎれば最後の行', () => {
		const doc = Text.of(['a', 'bb', 'ccc']);
		const at = lineColumnToOffset(doc, 50, 1);
		expect(doc.lineAt(at).number).toBe(3);
	});

	test('行 0・負の行 → 1 行目。桁 0 → 行の頭', () => {
		expect(DOC.lineAt(lineColumnToOffset(DOC, 0)).number).toBe(1);
		expect(DOC.lineAt(lineColumnToOffset(DOC, -3, 2)).number).toBe(1);
		expect(lineColumnToOffset(DOC, 2, 0)).toBe(6);
	});

	test('日本語の行でも桁は 1 文字 = 1(BMP の文字)', () => {
		const doc = Text.of(['あいう', 'かきくけこ']);
		expect(lineColumnToOffset(doc, 2, 3)).toBe(4 + 2);
		expect(lineColumnToOffset(doc, 2, 99)).toBe(4 + 5);
	});

	test('1 行だけの文書', () => {
		const doc = Text.of(['only']);
		expect(lineColumnToOffset(doc, 1, 3)).toBe(2);
		expect(doc.lineAt(lineColumnToOffset(doc, 7)).number).toBe(1);
	});

	test('空の文書 → 0', () => {
		const doc = Text.of(['']);
		expect(lineColumnToOffset(doc, 1)).toBe(0);
		expect(lineColumnToOffset(doc, 10, 10)).toBe(0);
	});

	test('BOM で始まる文書: 1 行目の頭は BOM の後ろ(桁は BOM を数えない)', () => {
		const doc = Text.of(['﻿abc', 'def']);
		expect(lineColumnToOffset(doc, 1)).toBe(1);
		expect(lineColumnToOffset(doc, 1, 1)).toBe(1);
		expect(lineColumnToOffset(doc, 1, 3)).toBe(3);
		expect(lineColumnToOffset(doc, 1, 99)).toBe(4);
		// 2 行目からは今までどおり
		expect(lineColumnToOffset(doc, 2, 2)).toBe(6);
	});
});
