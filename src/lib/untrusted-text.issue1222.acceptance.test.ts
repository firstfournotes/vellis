/**
 * Issue #1222 の受け入れテスト — B の TS の側 `sanitizeUntrustedText`(unit プロジェクト)
 *
 * 仕様(正本= Issue #1222 と、その判断の記録のコメント 2026-12-25。全文= src-tauri/tests/acceptance_issue1222.rs の頭):
 * - B 落とす文字に U+2061〜U+2064・U+180E・タグ文字 U+E0000〜U+E007F を足す。Rust の `sanitize_untrusted_text` と同じ集合。
 *   タグ文字は全部落とす(地域の旗の絵文字は黒い旗 U+1F3F4 になる)。joiner(U+200C・U+200D)の残し方の規則は変えない
 *
 * Rust と同じ fixture(`src-tauri/tests/fixtures/issue1222/untrusted-text-cases.json`)を読む。集合の範囲そのもの(全符号位置)は、
 * 直した `fixtures/issue1048/untrusted-text-classes.json` を untrusted-text.issue1048.acceptance.test.ts が見る。
 *
 * ## 赤の源(実装の前)
 * 足した文字が残る(値で赤)。最初から緑= 名前が `… stay`・`… stays` の組(落とさない文字の見張り)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sanitizeUntrustedText } from '$lib/untrusted-text';

type Case = { note: string; input: string; expected: string };
const cases: Case[] = JSON.parse(
	readFileSync(resolve(__dirname, '../../src-tauri/tests/fixtures/issue1222/untrusted-text-cases.json'), 'utf-8')
).cases;

const range = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
/** B で足す文字の符号位置。 */
const ADDED = [...range(0x2061, 0x2064), 0x180e, ...range(0xe0000, 0xe007f)];

describe('Issue #1222 B: sanitizeUntrustedText は Rust と同じ答え(共通の fixture)', () => {
	test('fixture に組がある', () => {
		expect(cases.length).toBeGreaterThanOrEqual(20);
	});

	test.each(cases.map((c) => [c.note, c] as const))('%s', (_note, c) => {
		const got = sanitizeUntrustedText(c.input);
		expect(got).toBe(c.expected);
		expect(sanitizeUntrustedText(got), 'sanitizing twice gives the same text').toBe(got);
	});
});

describe('Issue #1222 B: 足した文字は位置によらず落ちる', () => {
	test('日本語の名前・ラテン文字の名前の中と両端、1 文字だけ', () => {
		const left: string[] = [];
		for (const cp of ADDED) {
			const c = String.fromCodePoint(cp);
			const ok =
				sanitizeUntrustedText(`${c}日本${c}語${c}${c}`) === '日本語' &&
				sanitizeUntrustedText(`na${c}me`) === 'name' &&
				sanitizeUntrustedText(c) === '';
			if (!ok) left.push(`U+${cp.toString(16).toUpperCase()}`);
		}
		expect(left).toEqual([]);
	});
});
