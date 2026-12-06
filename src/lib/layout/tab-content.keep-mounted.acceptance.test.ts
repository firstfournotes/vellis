/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— 契約16: 中身の種類ごとに「表でないあいだ部品を持ち続けるか」
 * (unit プロジェクト。tab-content.acceptance.test.ts への追記分=新規ケース)
 *
 * 由谷の決定(2026-12-01): 契約14 の 3(表でないタブを描いたまま残す)は第3段へ回し、第2段は「切り替えのたびに作り直し、状態を
 * 控えて戻す」。ただし要件76 のターミナル(シェルの履歴と実行中のプロセスを持つ)は、表でないあいだも部品を持ち続ける必要がある
 * (req-76.md の読み替え)。そこで中身の登録簿(契約16)に、種類ごとに決められる欄を足す。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- src/lib/layout/tab-content.ts(追記)---
 * export interface ContentKindDefinition<C extends TabContent = TabContent> {
 *   …(今の 7 つの欄)…
 *   /**
 *    * 表でないあいだも部品(DOM)を持ち続けるか(契約16)。true=MainArea が表でないタブの枠にも中身を描き hidden で隠す。
 *    * false=表のタブだけ描き、表でない中身は作り直す(状態は TabView と下書きで戻す=第2段の document / empty)。
 *    * 要件76 のターミナルは true(セッションの画面と実行中のプロセスを部品が持つ)。
 *    *\/
 *   keepMounted: boolean;
 * }
 * export function keepsMounted(content: TabContent): boolean;   // kindOf(content).keepMounted
 * // CONTENT_KINDS.document.keepMounted === false・CONTENT_KINDS.empty.keepMounted === false
 * // `whenHidden`('keep' | 'suspend')は keepMounted=true の種類にだけ効く(持ち続ける部品の負荷を止めるか)。
 * //   第2段の document は作り直すので whenHidden は使われない(値はそのまま。第3段で契約14 の 3 を入れたときに効く)
 * // MainArea.svelte は keepsMounted(tab.content) が真のタブの枠にも中身を描く(表でなければ hidden)
 * ```
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CONTENT_KINDS, keepsMounted, type ContentKindDefinition, type TabContent } from './tab-content';

describe('契約16: keepMounted=表でないあいだ部品を持ち続けるか', () => {
	test.each(Object.entries(CONTENT_KINDS))('%s の行は keepMounted(boolean)を持つ', (_key, row) => {
		expect(typeof (row as ContentKindDefinition).keepMounted).toBe('boolean');
	});

	// 要件92 第3段b で改めた(2026-11-30 由谷承認・契約14 の 3): 第2段の「document は持ち続けない(false)」は第3段b で true に。
	// 表でないタブの中身を描いたまま残す(tab-content.stage3b.acceptance.test.ts)。empty は false のまま。
	test('第3段b: document は持ち続ける(true)。empty は持ち続けない(false)', () => {
		expect(CONTENT_KINDS.document.keepMounted).toBe(true);
		expect(CONTENT_KINDS.empty.keepMounted).toBe(false);
	});

	test('keepsMounted は表の値を返す', () => {
		// 要件92 第3段b で改めた(2026-11-30 由谷承認・契約14 の 3): 文書は true。
		expect(keepsMounted({ kind: 'document', uri: 'file:///a/plan.md' })).toBe(true);
		expect(keepsMounted({ kind: 'document', uri: 'file:///a/clip.mp4' })).toBe(true);
		expect(keepsMounted({ kind: 'empty' })).toBe(false);
		// 要件76 段階1 で改めた(2026-12-01 由谷承認・要件92 契約16): terminal は表に入り keepMounted=true(terminal-tab.acceptance.test.ts)。
		// 知らない種類の例は agent(要件77・未登録)。
		expect(() => keepsMounted({ kind: 'agent' } as unknown as TabContent)).toThrow();
	});
});

describe('契約16: MainArea は keepsMounted で描く枠を決める(ソース走査)', () => {
	test('MainArea.svelte は keepsMounted( を使い、表のタブと持ち続ける種類の中身を描く', () => {
		const src = readFileSync(resolve(__dirname, '../../components/layout/MainArea.svelte'), 'utf-8')
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
		expect(src).toMatch(/import \{[^}]*\bkeepsMounted\b[^}]*\} from '\$lib\/layout\/tab-content'/);
		expect(src).toContain('keepsMounted(');
		expect(src).toMatch(/\bhidden\b/);
	});
});
