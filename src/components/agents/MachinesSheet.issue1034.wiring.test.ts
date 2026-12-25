/**
 * Issue #1034 の受け入れテスト — Machines のシート(`MachinesSheet.svelte`)は、IME の鍵の判定を自分で持たず、共有の
 * `$lib/ime-key` の `isImeKey` を使う(ソース走査。component プロジェクト)。
 *
 * シートの振る舞い(keyCode 229 の Escape・Enter で閉じない/足さない)は変えない。それは
 * MachinesSheet.issue1026.wiring.test.ts(と #1033・#1039 のテスト)が守る。ここで見るのは、判定を 1 つの関数にまとめたこと
 * (Issue #1034 の「判定を 1 つの関数にまとめ、受け手をそろえる」)だけ。
 *
 * **実装の前に赤になる理由**: 今のシートは `<script>` の中に自分の `function isImeKey` を持ち、`$lib/ime-key` を import していない。
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SHEET = resolve(__dirname, 'MachinesSheet.svelte');

function script(source: string): string {
	const match = /<script[^>]*>([\s\S]*?)<\/script>/.exec(source);
	expect(match, 'MachinesSheet.svelte has a <script>').not.toBeNull();
	return match![1]!;
}

describe('Issue #1034: Machines のシートは共有の isImeKey を使う', () => {
	it("`$lib/ime-key` から isImeKey を import し、自分の isImeKey を定義しない", () => {
		const code = script(readFileSync(SHEET, 'utf8'));
		expect(code, "imports isImeKey from '$lib/ime-key'").toMatch(/import\s*\{[^}]*\bisImeKey\b[^}]*\}\s*from\s*['"]\$lib\/ime-key['"]/);
		expect(code, 'no local isImeKey').not.toMatch(/\bfunction\s+isImeKey\b|\b(?:const|let)\s+isImeKey\s*=/);
	});
});
