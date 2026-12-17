/**
 * Issue #1048 の受け入れテスト — AC3 の TS の双子 `sanitizeUntrustedText`(unit プロジェクト)
 *
 * 正本= GitHub Issue #1048 と、loop-item が推奨の案で決めた受け入れ基準(全文= src-tauri/tests/acceptance_issue1048.rs の頭)。
 * - AC3 TS の `windowTitleFor` は、Rust と同じ答え(sanitize 済み)を返す。TS に `sanitize_untrusted_text` の双子を作り、Rust と規則が
 *   食い違わないことを機械で見る
 *
 * ## implementer への契約(test-writer 決定 2026-12-14)
 * - 新しいファイル `src/lib/untrusted-text.ts` に `export function sanitizeUntrustedText(text: string): string` を置く。
 *   Rust の `agents::table::sanitize_untrusted_text`(src-tauri/src/agents/table.rs)と同じ規則:
 *   - 制御文字(Unicode の Cc= U+0000-001F・U+007F-009F。Rust の `char::is_control`)、向きを変える文字(U+061C・U+200E・U+200F・
 *     U+202A-202E・U+2066-2069)、見えない文字(U+200B・U+FEFF・U+00AD・U+2028・U+2029・U+2060)を落とす
 *   - joiner(U+200C・U+200D)は、ほかの文字を落としたあとで、すぐ前とすぐ後の文字がどちらも「絵文字(is_emoji_for_joiner)か
 *     joiner を使う文字体系(is_joining_script)」のときだけ残す。端・連続の joiner は落ちる
 *   - 文字は符号位置(サロゲートペアは 1 文字)で見る
 * - Rust と TS は同じ fixture(`src-tauri/tests/fixtures/issue1048/untrusted-text-cases.json`・`untrusted-text-classes.json`)で見る。
 *   Rust 側は今の関数がこの fixture どおりであることを acceptance_issue1048.rs の `i1048_ac3_rust_*` で確かめている
 *
 * ## 赤の源(実装の前)
 * `src/lib/untrusted-text.ts` が無いので、import の解決で落ちる(全件赤)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sanitizeUntrustedText } from '$lib/untrusted-text';

const FIXTURES = resolve(__dirname, '../../src-tauri/tests/fixtures/issue1048');
const fixture = (name: string) => JSON.parse(readFileSync(resolve(FIXTURES, name), 'utf-8'));

type Case = { note: string; input: string; expected: string };
const cases: Case[] = fixture('untrusted-text-cases.json').cases;

type Ranges = Array<[number, number]>;
const classes = fixture('untrusted-text-classes.json');
const toRanges = (raw: Array<[string, string]>): Ranges => raw.map(([lo, hi]) => [parseInt(lo, 16), parseInt(hi, 16)]);
const DROPPED = toRanges(classes.dropped);
const JOINABLE = toRanges(classes.joinable);
const inRanges = (ranges: Ranges, cp: number) => ranges.some(([lo, hi]) => lo <= cp && cp <= hi);

describe('AC3: sanitizeUntrustedText は Rust の sanitize_untrusted_text と同じ答え(共通の fixture)', () => {
	test('fixture に組がある', () => {
		expect(cases.length).toBeGreaterThanOrEqual(30);
	});

	test.each(cases.map((c) => [c.note, c] as const))('%s', (_note, c) => {
		const got = sanitizeUntrustedText(c.input);
		expect(got).toBe(c.expected);
		expect(sanitizeUntrustedText(got), 'sanitizing twice gives the same text').toBe(got);
	});

	test('サロゲートペアの文字は 1 文字として見る(絵文字の間の ZWJ が残り、半分だけの扱いにならない)', () => {
		const man = '\u{1F468}';
		const woman = '\u{1F469}';
		expect(sanitizeUntrustedText(`${man}\u200D${woman}`)).toBe(`${man}\u200D${woman}`);
		expect(sanitizeUntrustedText(`a\u200D${woman}`)).toBe(`a${woman}`);
		expect(sanitizeUntrustedText(`\u{2000B}\u200D\u{2000B}`), 'a supplementary CJK letter is not joinable').toBe('\u{2000B}\u{2000B}');
	});
});

describe('AC3: 文字の分類が全符号位置で Rust と同じ(fixture の範囲。サロゲートを除く)', () => {
	test(
		'dropped は 1 文字では消え、ほかは残る。残る文字 c について c + ZWJ + c の ZWJ は joinable のときだけ残る',
		{ timeout: 120_000 },
		() => {
			const mismatches: string[] = [];
			for (let cp = 0; cp <= 0x10ffff && mismatches.length <= 20; cp++) {
				if (cp >= 0xd800 && cp <= 0xdfff) continue;
				const c = String.fromCodePoint(cp);
				const hex = cp.toString(16).toUpperCase().padStart(4, '0');
				const alone = sanitizeUntrustedText(c);
				if (inRanges(DROPPED, cp)) {
					if (alone !== '') mismatches.push(`U+${hex} should be dropped, got ${JSON.stringify(alone)}`);
					continue;
				}
				if (alone !== c) {
					mismatches.push(`U+${hex} should stay, got ${JSON.stringify(alone)}`);
					continue;
				}
				const joinable = inRanges(JOINABLE, cp);
				const joined = sanitizeUntrustedText(`${c}\u200D${c}`);
				const want = joinable ? `${c}\u200D${c}` : `${c}${c}`;
				if (joined !== want) mismatches.push(`U+${hex} joinable=${joinable} got ${JSON.stringify(joined)}`);
			}
			expect(mismatches).toEqual([]);
		}
	);
});
