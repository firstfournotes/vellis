/**
 * Issue #1048 の受け入れテスト — AC3・AC7 のタイトルバーの帯の文字 `windowTitleFor`(unit プロジェクト)
 *
 * 正本= GitHub Issue #1048 と、loop-item が推奨の案で決めた受け入れ基準(全文= src-tauri/tests/acceptance_issue1048.rs の頭)。
 * - AC1(Rust) `derive_window_title` は、最後の名前を `sanitize_untrusted_text` に通した値を返す。通した結果が空なら `vellis`
 * - AC3 TS の `windowTitleFor` は、Rust と同じ答え(sanitize 済み)を返す
 * - AC7 普通の名前では、窓のタイトル・帯が今までと同じ
 *
 * ## implementer への契約(test-writer 決定 2026-12-14)
 * - `src/lib/layout/title-bar.ts` の `windowTitleFor` は、今の規則で最後の名前を取ったあと、`src/lib/untrusted-text.ts` の
 *   `sanitizeUntrustedText` に通す。空なら `vellis`。+page.svelte の配線(`windowTitleFor(windowState.root || null)`)は変えない
 *   (帯の title と TerminalView/ClaudeAttachView の rootName はこの関数の値)
 * - Rust と同じ答えであることは、Rust と同じ fixture `src-tauri/tests/fixtures/issue1048/window-title-cases.json` で見る
 *
 * ## 赤の源(実装の前)
 * `windowTitleFor` が最後の名前を生のまま返すので、`sanitized` の組と「出ない文字」の検査が値で赤。import を見る検査も赤。
 * `unchanged` の組は実装の前から緑(変えない答えの守り)。
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { windowTitleFor } from '$lib/layout/title-bar';

const FIXTURES = resolve(__dirname, '../../../src-tauri/tests/fixtures/issue1048');
const fixture = (name: string) => JSON.parse(readFileSync(resolve(FIXTURES, name), 'utf-8'));
const TITLE_BAR_PATH = resolve(__dirname, 'title-bar.ts');

type TitleCase = { root: string | null; title: string };
/** テストの名前に見えない文字をそのまま出さない(\uXXXX で書く)。 */
const label = (root: string | null) =>
	root === null ? 'null' : JSON.stringify(root).replace(/[^\x20-\x7e]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase()}}`);
const titles = fixture('window-title-cases.json') as { unchanged: TitleCase[]; sanitized: TitleCase[] };
type Case = { note: string; input: string; expected: string };
const sanitizeCases: Case[] = fixture('untrusted-text-cases.json').cases;

/** 制御文字(Cc)・向きを変える文字・見えない文字(Rust の sanitize_untrusted_text が必ず落とす文字)。 */
const NEVER_SHOWN = /[\u0000-\u001f\u007f-\u009f\u00AD\u061C\u200B\u200E\u200F\u2028-\u202E\u2060\u2066-\u2069\uFEFF]/;

describe('AC3: windowTitleFor は Rust の derive_window_title と同じ答え(sanitize 済みの最後の名前・空なら vellis)', () => {
	test.each(titles.sanitized.map((c) => [label(c.root), c] as const))('windowTitleFor(%s)', (_label, c) => {
		expect(windowTitleFor(c.root)).toBe(c.title);
	});

	test('fixture のどの入力をフォルダ名にしても、帯の文字は sanitize の答え(空なら vellis)', () => {
		for (const c of sanitizeCases) {
			if (c.input.includes('/')) continue;
			const want = c.expected === '' ? 'vellis' : c.expected;
			expect(windowTitleFor(`/Users/x/${c.input}`), c.note).toBe(want);
			expect(windowTitleFor(`file:///Users/x/${c.input}/`), c.note).toBe(want);
			expect(windowTitleFor(`ssh://mini/srv/${c.input}`), c.note).toBe(want);
		}
	});

	test('帯の文字に制御文字・向きを変える文字・見えない文字は出ない', () => {
		for (const c of sanitizeCases) {
			const title = windowTitleFor(`/Users/x/${c.input}`);
			expect(title, c.note).not.toMatch(NEVER_SHOWN);
		}
	});

	test('title-bar.ts は sanitizeUntrustedText(src/lib/untrusted-text.ts の双子)を使う(規則を 2 か所に書かない)', () => {
		const src = readFileSync(TITLE_BAR_PATH, 'utf-8');
		expect(src).toMatch(
			/import\s*\{[^}]*\bsanitizeUntrustedText\b[^}]*\}\s*from\s*['"](\$lib\/untrusted-text|\.\.\/untrusted-text)['"]/
		);
	});
});

describe('AC7: 普通の名前の帯の文字は今までと同じ(Rust と同じ fixture の unchanged の組)', () => {
	test.each(titles.unchanged.map((c) => [label(c.root), c] as const))('windowTitleFor(%s)', (_label, c) => {
		expect(windowTitleFor(c.root)).toBe(c.title);
	});
});
