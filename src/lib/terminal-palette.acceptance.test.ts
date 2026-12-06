/**
 * @vitest-environment node
 *
 * 要件76 契約10「色の付いた文字を自動で読める濃さにする」の受け入れテスト(Issue #939・AC-76-42・2026-12-06 改め・docs/requirements/req-76.md)。
 * ファイルを読むだけで DOM を使わないので node 環境(`terminal.acceptance.test.ts` と同じ)。
 *
 * ## 改め(2026-12-06・req-76「#939 の見立ての誤りと改め」)
 * 当初の #939 の直しは `themes/default.json` のライトの ANSI 11 色を明るくし、このテストもその 11 色に `--color-terminal-black` の字に対して
 * コントラスト比 4.5 以上を求めていた。ところが tmux 3.8 のステータスバーはテーマ色(`light-theme-green` = seagreen)を RGB で直接描くので
 * ANSI の値を変えても効かないと分かり、由谷の判断で **ライトの 11 色は main(97c2228)の値に戻し、`minimumContrastRatio: 4.5` は残す**
 * ことになった。本テストはその改めに合わせて書き直した(比の判定は外し、16 色の値を固定する)。
 *
 * ## 判定(AC-76-42)
 * 1. **ANSI の 16 色の値はライト・ダークとも変えない**: `themes/default.json`(正本)の `light` と `dark` の `color-terminal-*` 16 色が
 *    main(97c2228)の値と同じ
 * 2. **生成物 theme.css も同じ値**: `src/styles/theme.css` の `:root{}`(ライトの組)と、2 つのダークの組(`:root[data-theme="dark"]` と
 *    `@media (prefers-color-scheme: dark)`)の 16 色が同じ値。印刷の組(`@media print` の `:root:root:root`)はライトの値を写すので同じ値
 * 3. **生成物が正本に追従している**: `theme.css` の各組の `--color-terminal-*` 21 名の値が `default.json` の該当モードと同じ(`pnpm theme:css` を流し直した)
 * 4. **自動の調整**: `src/lib/terminal.ts` が `TERMINAL_MINIMUM_CONTRAST_RATIO = 4.5` を export し、`TerminalView.svelte` の `new Terminal({...})`
 *    のオプションが `minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO` を持つ(ソース走査)。
 *    マウントしたときの実際のオプションの値と、モードの切替で消えないことは `TerminalView.issue939.wiring.test.ts`
 *
 * ## 確定契約(implementer はこれに従う)
 * ```ts
 * // --- src/lib/terminal.ts(残す)
 * export const TERMINAL_MINIMUM_CONTRAST_RATIO = 4.5;   // 契約10(2026-12-06・#939)。xterm.js の minimumContrastRatio
 * // --- src/components/TerminalView.svelte: new x.Terminal({ ..., minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO })(残す)
 * // --- themes/default.json の light の color-terminal-{green,yellow,cyan,white,bright-*(bright-black 以外)} 11 色を main(97c2228)の値に戻し、
 * //     `pnpm theme:css` で src/styles/theme.css を作り直す(dark は触らない)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06 改め)
 * - **固定の仕方**: 16 色の値を本ファイルに写して固定する(「変えない」を機械で見るため。ダークの固定と同じ形)。`git show 97c2228` を
 *   テストから読むことはしない(worktree の履歴に依存し、main が進むと指す先がずれる)。固定の値の出どころは `git show 97c2228:themes/default.json`
 * - **印刷の組も固定する**: AC-76-42 の文言は「`:root` と dark の組」だが、`theme.css` の `@media print { :root:root:root {} }` にも生成器が
 *   ライトの値を写す。`pnpm theme:css` を流し直せば自然に戻るので固定しても負担はなく、手で `:root` だけ直して印刷の組を取り残す事故を見張れる(推奨)。
 *   代案=文言どおり 3 組だけ(印刷の組の取り残しに気づけない)
 * - **外した判定**: 「ライトの 11 色が黒い字に対して 4.5 以上」は、戻した main の値(例 green `#1a7f37` は黒に対して約 3.3)では満たせず、
 *   改めで契約から外れたので消した。コントラスト比の計算の補助も要らなくなったので消した
 * - **背景・文字・カーソル 2・選択の 5 つ**: 契約10 の「16 色」の対象外なので値は固定しない。生成物の追従(21 名の一致)だけ見る
 * - **ソース走査**: 直書きの `minimumContrastRatio: 4.5` は通さず、定数名の使用を求める(前の版と同じ)
 *
 * ## 書き直し時点の見立て(赤の理由)
 * - 1(light)・2(`:root` と印刷の組): ブランチの `default.json` / `theme.css` のライトは明るくした値のまま(green `#45c03a` など 11 色)
 *   → main の値と違うので赤。implementer が 11 色を戻し `pnpm theme:css` を流し直せば緑
 * - 1(dark)・2(ダークの 2 組)・3(追従)・4(定数と配線): 今も緑(見張り)。implementer が default.json だけ直して theme.css を流し直さないと 3 が赤
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import { TERMINAL_MINIMUM_CONTRAST_RATIO } from './terminal';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const DEFAULT_THEME_JSON = 'themes/default.json';
const THEME_CSS = 'src/styles/theme.css';
const TERMINAL_VIEW = 'src/components/TerminalView.svelte';

/** 契約10 の下限(WCAG 2.x AA の本文の比)。xterm.js の `minimumContrastRatio` に渡す値。 */
const MIN_CONTRAST = 4.5;

/** ANSI の 16 色(`color-terminal-` を省いた名前)。 */
const ANSI_16 = [
	'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
	'bright-black', 'bright-red', 'bright-green', 'bright-yellow', 'bright-blue', 'bright-magenta', 'bright-cyan', 'bright-white',
] as const;

type AnsiName = (typeof ANSI_16)[number];

/** 契約10 の 21 名(背景・文字・カーソル 2・選択・ANSI 16)。 */
const TERMINAL_21 = ['background', 'foreground', 'cursor', 'cursor-accent', 'selection', ...ANSI_16] as const;

/**
 * 契約10「ANSI の 16 色の値はライト・ダークとも変えない」= main(97c2228)の `themes/default.json` の `light` の値。
 * 出どころ: `git show 97c2228:themes/default.json`(2026-12-06 の改めで、#939 で明るくした 11 色をここへ戻す)。
 */
const LIGHT_ANSI_PINNED: Readonly<Record<AnsiName, string>> = {
	black: '#1b1d22',
	red: '#c4302b',
	green: '#1a7f37',
	yellow: '#9a6700',
	blue: '#3447d4',
	magenta: '#8250df',
	cyan: '#1b7c83',
	white: '#6e7781',
	'bright-black': '#57606a',
	'bright-red': '#d33b3b',
	'bright-green': '#16905a',
	'bright-yellow': '#b7791f',
	'bright-blue': '#4256e8',
	'bright-magenta': '#a475f9',
	'bright-cyan': '#3192aa',
	'bright-white': '#8c959f',
};

/** 同じく main(97c2228)の `dark` の値(#939 の前後で変えていない)。 */
const DARK_ANSI_PINNED: Readonly<Record<AnsiName, string>> = {
	black: '#24262b',
	red: '#f0716c',
	green: '#4cc48b',
	yellow: '#e5b450',
	blue: '#93a0ff',
	magenta: '#d2a8ff',
	cyan: '#56c8d8',
	white: '#c9ccd3',
	'bright-black': '#6d717a',
	'bright-red': '#ff8f8a',
	'bright-green': '#6fdca5',
	'bright-yellow': '#f2cc75',
	'bright-blue': '#b4bdff',
	'bright-magenta': '#e2c5ff',
	'bright-cyan': '#7fdce8',
	'bright-white': '#ffffff',
};

// ---------------------------------------------------------------------------
// helpers: 正本と生成物を読む
// ---------------------------------------------------------------------------

interface DefaultTheme {
	common?: Record<string, string>;
	light: Record<string, string>;
	dark: Record<string, string>;
}

function defaultTheme(): DefaultTheme {
	return JSON.parse(read(DEFAULT_THEME_JSON)) as DefaultTheme;
}

/** `default.json` の値(モードの塊 → common の順)。無ければ失敗。 */
function jsonValue(theme: DefaultTheme, mode: 'light' | 'dark', name: string): string {
	const key = `color-terminal-${name}`;
	const value = theme[mode][key] ?? theme.common?.[key];
	expect(value, `${DEFAULT_THEME_JSON} ${mode}.${key}`).toBeTruthy();
	return String(value).trim();
}

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

type CssBlock = { at: string | null; selector: string; declarations: Map<string, string> };

/**
 * theme.css を「at-rule(あれば)+セレクタ+宣言」の平らな列にする。生成物は 1 段の at-rule しか持たない
 * (`@media … { :root… { … } }`)ので、そこまで読めればよい。
 */
function cssBlocks(css: string): CssBlock[] {
	const out: CssBlock[] = [];
	const text = stripCssComments(css);
	let at: string | null = null;
	let prelude = '';
	let i = 0;
	while (i < text.length) {
		const ch = text[i];
		if (ch === '{') {
			const head = prelude.replace(/\s+/g, ' ').trim();
			prelude = '';
			if (head.startsWith('@')) {
				at = head;
				i++;
				continue;
			}
			const end = text.indexOf('}', i);
			const body = text.slice(i + 1, end < 0 ? text.length : end);
			const declarations = new Map<string, string>();
			const re = /(--[-\w]+)\s*:\s*([^;{}]+)/g;
			for (let m = re.exec(body); m !== null; m = re.exec(body)) declarations.set(m[1], m[2].trim());
			out.push({ at, selector: head, declarations });
			i = end < 0 ? text.length : end + 1;
			continue;
		}
		if (ch === '}') {
			// at-rule の閉じ
			at = null;
			prelude = '';
			i++;
			continue;
		}
		prelude += ch;
		i++;
	}
	return out;
}

function themeBlocks(): CssBlock[] {
	return cssBlocks(read(THEME_CSS));
}

/** ライトの組= at-rule の外・`data-theme` 属性の無い `:root{}`(要件#56 契約 2)。 */
function lightBlock(blocks: CssBlock[]): CssBlock {
	const found = blocks.filter((b) => b.at === null && /:root/.test(b.selector) && !/\[data-theme/.test(b.selector));
	expect(found.length, 'theme.css has exactly one light :root block').toBe(1);
	return found[0];
}

/** 手動のダーク= at-rule の外・`:root[data-theme="dark"]`。 */
function darkAttrBlock(blocks: CssBlock[]): CssBlock {
	const found = blocks.filter((b) => b.at === null && /\[data-theme\s*=\s*["']?dark["']?\]/.test(b.selector) && !/:not\(/.test(b.selector));
	expect(found.length, 'theme.css has exactly one :root[data-theme="dark"] block').toBe(1);
	return found[0];
}

/** OS 追従のダーク= `@media (prefers-color-scheme: dark)` の中の `:root:not([data-theme="light"])`。 */
function darkMediaBlock(blocks: CssBlock[]): CssBlock {
	const found = blocks.filter((b) => b.at !== null && /prefers-color-scheme\s*:\s*dark/.test(b.at) && /:root/.test(b.selector));
	expect(found.length, 'theme.css has exactly one dark prefers-color-scheme block').toBe(1);
	return found[0];
}

/** 印刷の組= `@media print` の中の `:root…`(ライトの値を写す)。 */
function printBlock(blocks: CssBlock[]): CssBlock {
	const found = blocks.filter((b) => b.at !== null && /^@media\s+print\b/.test(b.at) && /:root/.test(b.selector) && b.declarations.has('--color-terminal-black'));
	expect(found.length, 'theme.css has exactly one @media print block carrying --color-terminal-*').toBe(1);
	return found[0];
}

function cssValue(block: CssBlock, name: string): string {
	const prop = `--color-terminal-${name}`;
	const value = block.declarations.get(prop);
	expect(value, `${THEME_CSS} ${block.at ?? ''} ${block.selector} ${prop}`).toBeDefined();
	return (value as string).trim();
}

/** 16 色の名前 → 値(小文字)の表を作る。 */
function ansiTable(valueOf: (name: AnsiName) => string): Record<AnsiName, string> {
	return Object.fromEntries(ANSI_16.map((name) => [name, valueOf(name).toLowerCase()])) as Record<AnsiName, string>;
}

/** `theme.css` の 1 組の 21 名が `default.json` の該当モードと同じか(違いの一覧を返す)。 */
function syncDiff(theme: DefaultTheme, mode: 'light' | 'dark', block: CssBlock): string[] {
	const diff: string[] = [];
	for (const name of TERMINAL_21) {
		const json = jsonValue(theme, mode, name).toLowerCase();
		const css = cssValue(block, name).toLowerCase();
		if (json !== css) diff.push(`--color-terminal-${name}: theme.css=${css} default.json(${mode})=${json}`);
	}
	return diff;
}

// ---------------------------------------------------------------------------
// 1. ANSI の 16 色の値はライト・ダークとも変えない(正本 themes/default.json = main 97c2228 の値)
// ---------------------------------------------------------------------------

describe('要件76 契約10(#939 改め): themes/default.json の ANSI の 16 色は main(97c2228)の値のまま', () => {
	test('固定の表: ライト・ダークとも 16 色で ANSI_16 と同じ集合', () => {
		expect(Object.keys(LIGHT_ANSI_PINNED).sort()).toEqual([...ANSI_16].sort());
		expect(Object.keys(DARK_ANSI_PINNED).sort()).toEqual([...ANSI_16].sort());
		for (const v of [...Object.values(LIGHT_ANSI_PINNED), ...Object.values(DARK_ANSI_PINNED)]) expect(v).toMatch(/^#[0-9a-f]{6}$/);
	});

	test('light の 16 色は main の値のまま(#939 で明るくした 11 色は戻す)', () => {
		const theme = defaultTheme();
		expect(ansiTable((n) => jsonValue(theme, 'light', n))).toEqual(LIGHT_ANSI_PINNED);
	});

	test('dark の 16 色は main の値のまま', () => {
		const theme = defaultTheme();
		expect(ansiTable((n) => jsonValue(theme, 'dark', n))).toEqual(DARK_ANSI_PINNED);
	});
});

// ---------------------------------------------------------------------------
// 2. 生成物 theme.css の各組も同じ値
// ---------------------------------------------------------------------------

describe('要件76 契約10(#939 改め): theme.css の ANSI の 16 色も main(97c2228)の値のまま', () => {
	test(':root(ライトの組)の 16 色は main の light の値', () => {
		const light = lightBlock(themeBlocks());
		expect(ansiTable((n) => cssValue(light, n))).toEqual(LIGHT_ANSI_PINNED);
	});

	test('@media print の組(ライトの値を写す)の 16 色も main の light の値', () => {
		const print = printBlock(themeBlocks());
		expect(ansiTable((n) => cssValue(print, n))).toEqual(LIGHT_ANSI_PINNED);
	});

	test(':root[data-theme="dark"] の 16 色は main の dark の値', () => {
		const dark = darkAttrBlock(themeBlocks());
		expect(ansiTable((n) => cssValue(dark, n))).toEqual(DARK_ANSI_PINNED);
	});

	test('@media (prefers-color-scheme: dark) の 16 色は main の dark の値', () => {
		const dark = darkMediaBlock(themeBlocks());
		expect(ansiTable((n) => cssValue(dark, n))).toEqual(DARK_ANSI_PINNED);
	});
});

// ---------------------------------------------------------------------------
// 3. 生成物が正本に追従している(pnpm theme:css を流し直した)
// ---------------------------------------------------------------------------

describe('要件76 契約10(#939 改め): theme.css の --color-terminal-* 21 名は themes/default.json と一致する(pnpm theme:css を流し直した)', () => {
	test(':root(ライトの組)の 21 名が default.json の light と一致する', () => {
		const theme = defaultTheme();
		expect(syncDiff(theme, 'light', lightBlock(themeBlocks())), 'regenerate src/styles/theme.css with `pnpm theme:css`').toEqual([]);
	});

	test(':root[data-theme="dark"] の 21 名が default.json の dark と一致する', () => {
		const theme = defaultTheme();
		expect(syncDiff(theme, 'dark', darkAttrBlock(themeBlocks())), 'regenerate src/styles/theme.css with `pnpm theme:css`').toEqual([]);
	});

	test('@media (prefers-color-scheme: dark) の 21 名が default.json の dark と一致する', () => {
		const theme = defaultTheme();
		expect(syncDiff(theme, 'dark', darkMediaBlock(themeBlocks())), 'regenerate src/styles/theme.css with `pnpm theme:css`').toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// 4. 自動の調整(xterm.js の minimumContrastRatio)
// ---------------------------------------------------------------------------

describe('要件76 契約10(#939): xterm.js の minimumContrastRatio は 4.5(定数で固定し、部品のオプションに渡す)', () => {
	test('TERMINAL_MINIMUM_CONTRAST_RATIO = 4.5 が src/lib/terminal.ts から export される', () => {
		expect(TERMINAL_MINIMUM_CONTRAST_RATIO).toBe(4.5);
		expect(TERMINAL_MINIMUM_CONTRAST_RATIO).toBe(MIN_CONTRAST);
	});

	test('TerminalView.svelte の new Terminal({...}) のオプションに minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO がある', () => {
		const view = read(TERMINAL_VIEW);
		const script = view.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1] ?? '';
		expect(script.length, 'the component has a <script>').toBeGreaterThan(0);
		const ctor = script.match(/new\s+\w+\.Terminal\s*\(\s*\{([\s\S]*?)\}\s*\)/);
		expect(ctor, 'the component constructs the terminal with an options object literal').not.toBeNull();
		expect(ctor![1]).toMatch(/\bminimumContrastRatio\s*:\s*TERMINAL_MINIMUM_CONTRAST_RATIO\b/);
		expect(script).toMatch(/\bTERMINAL_MINIMUM_CONTRAST_RATIO\b[\s\S]*?from\s+['"]\$lib\/terminal['"]/);
	});
});
