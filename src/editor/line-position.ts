/**
 * 要件76 ステージ2(AC-76-35): ターミナルのリンクの行と桁(1 始まり)を CodeMirror の文書の位置にする純関数。
 */
import type { Text } from '@codemirror/state';

/** ターミナルのリンクの行と桁(1 始まり)。 */
export interface TextPosition {
	line: number;
	column?: number;
}

const BOM = '﻿';

/**
 * 行と桁(1 始まり)を文書の位置(0 始まり・UTF-16)にする。
 * - line < 1 は 1 行目・line > doc.lines は最後の行
 * - column 無し・column < 1 はその行の頭。行より長い桁はその行の末尾(改行の手前)
 * - 文書が BOM で始まるとき、1 行目の頭は BOM の後ろ(桁は BOM を数えない)
 */
export function lineColumnToOffset(doc: Text, line: number, column?: number): number {
	const n = Math.min(Math.max(Math.trunc(line) || 1, 1), doc.lines);
	const l = doc.line(n);
	const start = n === 1 && l.text.startsWith(BOM) ? l.from + 1 : l.from;
	const col = column === undefined || !Number.isFinite(column) ? 1 : Math.trunc(column);
	if (col <= 1) return start;
	return Math.min(start + col - 1, l.to);
}
