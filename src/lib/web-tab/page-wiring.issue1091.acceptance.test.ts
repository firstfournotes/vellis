/**
 * Issue #1091 の 6(要件119 の試用で出た改良。2026-12-20 由谷が案A を選んだ)の受け入れテスト — 配線(unit プロジェクト。
 * ソースの文字列の走査= page-wiring.acceptance.test.ts と同じ家風)。
 *
 * Web のタブがフォーカスしていないグループにあるとき、ツールバーとページを一緒に薄くする。グループが薄くされているかは MainArea が
 * kept の snippet の 3 つ目の引数で渡し(MainArea.req119-pane-borders.wiring.test.ts)、WebTabView はそれを `dimmed` で受けて
 * 子の Web ビューの濃さを Rust へ渡す(WebTabView.issue1091-dim.wiring.test.ts)。ここでは、その間をつなぐページ(+page.svelte)が
 * kept の snippet の 3 つ目の引数を WebTabView の `dimmed` に渡すことを見る。
 *
 * ## 実装が満たす口(test-writer 2026-12-20)
 * - src/routes/+page.svelte: `{#snippet kept(tab, isFront, <3 つ目>)}` と 3 つの引数を受け、その中の `<WebTabView …>` に
 *   `dimmed={…<3 つ目>…}`(3 つ目の名前が `dimmed` なら `{dimmed}` でもよい)を渡す。3 つ目の引数の名前は自由
 *
 * 赤の源(実装の前): kept の snippet の引数が 2 つ・WebTabView に `dimmed` を渡していない。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../../..');
const PAGE = readFileSync(resolve(REPO_ROOT, 'src/routes/+page.svelte'), 'utf8')
	.replace(/<!--[\s\S]*?-->/g, ' ')
	.replace(/\/\*[\s\S]*?\*\//g, ' ');

/** `{#snippet kept(…)}` の引数の名前。 */
function keptParams(): string[] | null {
	const m = /\{#snippet\s+kept\(([^)]*)\)\s*\}/.exec(PAGE);
	if (!m) return null;
	return m[1]
		.split(',')
		.map((p) => p.trim().split(/[\s:=]/)[0])
		.filter(Boolean);
}

/** kept の snippet の中の `<WebTabView …/>` の開きタグ(属性の並び)。 */
function webTabViewTag(): string | null {
	const start = /\{#snippet\s+kept\(/.exec(PAGE);
	if (!start) return null;
	const end = PAGE.indexOf('{/snippet}', start.index);
	const body = PAGE.slice(start.index, end < 0 ? undefined : end);
	const at = body.indexOf('<WebTabView');
	if (at < 0) return null;
	// 属性の中の `{…}` を数えて、タグの終わり(`/>` か `>`)を探す
	let depth = 0;
	for (let i = at; i < body.length; i += 1) {
		const ch = body[i];
		if (ch === '{') depth += 1;
		else if (ch === '}') depth -= 1;
		else if (ch === '>' && depth === 0) return body.slice(at, i + 1);
	}
	return null;
}

describe('Issue #1091 の 6: ページは kept の snippet の 3 つ目の引数(グループが薄くされているか)を WebTabView の dimmed に渡す', () => {
	test('kept の snippet は引数を 3 つ受ける', () => {
		const params = keptParams();
		expect(params, '{#snippet kept(…)} in +page.svelte').not.toBeNull();
		expect(params!.length, `the kept snippet's parameters: ${JSON.stringify(params)}`).toBe(3);
	});

	test('kept の snippet の中の <WebTabView> に dimmed={<3 つ目の引数>} を渡す', () => {
		const params = keptParams() ?? [];
		const third = params[2];
		expect(third, 'the third parameter of the kept snippet').toBeTruthy();
		const tag = webTabViewTag();
		expect(tag, '<WebTabView …> inside the kept snippet').not.toBeNull();
		const attr = /\sdimmed=\{([^}]*)\}/.exec(tag!);
		const shorthand = third === 'dimmed' && /\s\{dimmed\}/.test(tag!);
		expect(attr !== null || shorthand, `WebTabView gets a dimmed prop: ${tag}`).toBe(true);
		if (attr) expect(new RegExp(`\\b${third}\\b`).test(attr[1]), `dimmed={${attr[1]}} uses the third parameter ${third}`).toBe(true);
	});
});
