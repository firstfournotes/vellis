/**
 * 要件100 の受け入れテスト(正本 docs/requirements/req-100.md)— ソース検査の側
 * (AC-100-1 の表が 1 か所・AC-100-3 の強調の色・AC-100-8 の守り)。
 *
 * DOM の並び・名前・押したときの働きは `src/components/{Video,Audio}Viewer.playback-speed.wiring.test.ts`(jsdom)、
 * 表と関数は `src/lib/playback-speed.test.ts`、computed style(ライト・ダーク)は実機のゲート
 * `tests/e2e/specs/req100-gate.e2e.ts`。jsdom は `var(--…)` を解かないので、ここでは `<style>` の字面を見る。
 *
 * 判定するもの:
 * - AC-100-1(1 か所): `VideoViewer.svelte` と `AudioViewer.svelte` が、どちらも `$lib/playback-speed` から
 *   `PLAYBACK_SPEEDS` を import する。どちらのビューアも、0.75・1.25・1.75 を含む数の並び(配列の字面)を
 *   自前で持たない(コメントは見ない)
 * - AC-100-3(強調の色): 両ビューアの `<style>` に、セレクタの最後の複合が `.speed-changed` を含む規則
 *   (`:hover` などの状態つきを除く)があり、`color: var(--color-accent)` を宣言する
 * - AC-100-8(守り): プレーヤー(`role="application"` の要素)の aria-label の字面が今のまま
 *   (`ui-invariants.acceptance.test.ts` は値の集合が残っていることを見る。ここではプレーヤーの要素の属性そのもの)。
 *   新しい色・大きさのトークンを足していないことは既存の `src/styles/design-tokens-stage2.acceptance.test.ts`
 *   (TOKEN_NAMES)と `media-controls-source.req101.acceptance.test.ts`(AC-101-7: 両ビューアの `<style>` がカスタム
 *   プロパティを定義せず、参照は定義済みだけ)が見る。新しい .svelte を足していないことは
 *   `design-tokens-stage2.acceptance.test.ts` の STAGE2_COMPONENT_FILES が見る(重複させない)
 *
 * 実装前の見立て(赤の理由): どちらのビューアも `$lib/playback-speed` を import していない・`.speed-changed` の
 * 規則が無い。aria-label の字面の判定は実装前から緑(壊さないことの確認)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const VIEWERS = [
	{
		label: 'VideoViewer',
		path: resolve(REPO_ROOT, 'src/components/VideoViewer.svelte'),
		playerLabel:
			'"Video player ({fileName}). Space to play/pause, ←/→ to step one frame, Shift+←/→ to step {LARGE_FRAME_STEP} frames"',
	},
	{
		label: 'AudioViewer',
		path: resolve(REPO_ROOT, 'src/components/AudioViewer.svelte'),
		playerLabel:
			'"Audio player ({fileName}). Space to play/pause, ←/→ to seek {COARSE_STEP_SECONDS} s, Shift+←/→ to seek {FINE_STEP_SECONDS} s"',
	},
] as const;

function readText(path: string): string {
	return readFileSync(path, 'utf8');
}

function styleBlocksOf(source: string): string[] {
	return [...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? '');
}

/** `<style>` を除き、HTML と JS / CSS のコメントを落としたソース(数の並びの検査用)。 */
function codeWithoutComments(source: string): string {
	return source
		.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

type Rule = { selector: string; body: string };

/** 規則を平らに集める(@media などの中の規則も含める)。media-controls-source.req101 と同じ字句解析。 */
function parseRules(css: string): Rule[] {
	const out: Rule[] = [];
	let i = 0;
	while (i < css.length) {
		const open = css.indexOf('{', i);
		if (open < 0) break;
		const selector = css.slice(i, open).trim();
		let depth = 1;
		let j = open + 1;
		while (j < css.length && depth > 0) {
			if (css[j] === '{') depth += 1;
			else if (css[j] === '}') depth -= 1;
			j += 1;
		}
		const body = css.slice(open + 1, j - 1);
		if (selector.startsWith('@')) out.push(...parseRules(body));
		else out.push({ selector, body });
		i = j;
	}
	return out;
}

function declarationsOf(body: string): Array<{ prop: string; value: string }> {
	return body
		.split(';')
		.map((d) => d.trim())
		.filter((d) => d.includes(':'))
		.map((d) => {
			const at = d.indexOf(':');
			return {
				prop: d.slice(0, at).trim().toLowerCase(),
				value: d
					.slice(at + 1)
					.replace(/!important/i, '')
					.replace(/\s+/g, ' ')
					.trim(),
			};
		});
}

/** セレクタの一覧(カンマ区切り)のうち、最後の複合に `.speed-changed` を含み、状態(:hover など)を持たないもの。 */
function speedChangedSelectors(selectorList: string): string[] {
	return selectorList
		.split(',')
		.map((s) => s.replace(/:global\(([^)]*)\)/g, '$1').trim())
		.filter((s) => {
			const parts = s.split(/\s+|>|\+|~/).filter(Boolean);
			const last = parts[parts.length - 1] ?? '';
			return /\.speed-changed(?![\w-])/.test(last) && !last.includes(':');
		});
}

describe('AC-100-1 速度の表は 1 か所($lib/playback-speed)で、動画と音声が同じ表を使う', () => {
	for (const viewer of VIEWERS) {
		test(`${viewer.label}: $lib/playback-speed から PLAYBACK_SPEEDS を import する`, () => {
			const source = readText(viewer.path);
			const imports = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]\$lib\/playback-speed['"]/g)];
			expect(imports.length, `${viewer.label} に $lib/playback-speed の import が無い`).toBeGreaterThan(0);
			const names = imports.flatMap((m) =>
				(m[1] ?? '')
					.split(',')
					.map((n) => n.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
					.filter(Boolean),
			);
			expect(names, `${viewer.label} が import する名前`).toContain('PLAYBACK_SPEEDS');
		});

		test(`${viewer.label}: 0.75・1.25・1.75 を含む数の並び(速度の表の複製)を自前で持たない`, () => {
			const code = codeWithoutComments(readText(viewer.path));
			const arrays = [...code.matchAll(/\[[^\[\]]*\]/g)].map((m) => m[0]);
			const copies = arrays.filter((a) => /(^|[^0-9.])(0?\.75|1\.25|1\.75)(?![0-9])/.test(a));
			expect(copies, `${viewer.label} に速度の表の複製らしい数の並びがある`).toEqual([]);
		});
	}
});

describe('AC-100-3 x1 以外のときのボタンの文字の色は --color-accent(.speed-changed の規則)', () => {
	for (const viewer of VIEWERS) {
		test(`${viewer.label}: .speed-changed の規則が color: var(--color-accent) を宣言する`, () => {
			const css = stripCssComments(styleBlocksOf(readText(viewer.path)).join('\n'));
			const rules = parseRules(css).filter((r) => speedChangedSelectors(r.selector).length > 0);
			expect(rules.length, `${viewer.label} の <style> に .speed-changed の規則が無い`).toBeGreaterThan(0);
			const colors = rules.flatMap((r) => declarationsOf(r.body).filter((d) => d.prop === 'color').map((d) => d.value));
			expect(colors, `${viewer.label} の .speed-changed の color`).toContain('var(--color-accent)');
		});
	}
});

describe('AC-100-8 プレーヤーの aria-label(キーの説明)の字面を変えない', () => {
	for (const viewer of VIEWERS) {
		test(`${viewer.label}: role="application" の要素の aria-label が今のまま`, () => {
			// コメント(「a11y 検査は `role="application"` を…」)は見ない。
			const source = codeWithoutComments(readText(viewer.path));
			const roles = [...source.matchAll(/\brole="application"/g)];
			expect(roles, `${viewer.label} のプレーヤーの要素(role="application")は 1 つ`).toHaveLength(1);
			// 属性の値に `=>` が入りうるので、タグの終わりは探さない。role の前の `<div` から、その要素の aria-label を取る。
			const at = roles[0]!.index ?? 0;
			const start = source.lastIndexOf('<div', at);
			const label = /\baria-label=("[^"]*"|\{[^}]*\})/.exec(source.slice(start))?.[1] ?? null;
			expect(label).toBe(viewer.playerLabel);
		});
	}
});
