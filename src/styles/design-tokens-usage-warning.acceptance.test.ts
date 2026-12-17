/**
 * Issue #1052(要件104 の試用: 使用量の棒の黄を明るい黄にする)の受け入れテスト — 棒の黄だけに使う新しいトークン(unit プロジェクト)。
 * 正本= Issue #1052 の本文(依頼の原文「バーの色をもう少し黄色にしてください。このあとの添付のイメージを参考にして」・「直し方」)。
 *
 * 判定するもの:
 * - `--color-usage-warning` が `themes/default.json` の `light` と `dark` にある(`common` には無い=色のトークンの置き方を
 *   ほかの色と揃える。両テーマで同じ値でもよい)。値は不透明な色
 * - 値が「明るい黄(山吹色)」: HSL で色相 40〜52 度・彩度 80% 以上・明度 45% 以上(目安 `#f2b200` は通り、今の `--color-warning`
 *   の茶色 `#b7791f`(ライト)と `#e5b450`(ダーク)は落ちる)
 * - 生成物 `src/styles/theme.css` のすべての節(ライトの `:root`・`:root[data-theme="dark"]`・`@media (prefers-color-scheme: dark)`・
 *   `@media print`)に出て、値は正本と同じ(ライトと印刷= light・ダーク 2 つ= dark)=どのモードでも明るい黄
 * - ほかは変えない: `--color-warning`(ほかの警告の表示が使う)はライト `#b7791f`・ダーク `#e5b450` のまま。棒の青(`--color-accent`)・
 *   赤(`--color-danger`)・残りのグレー(`--color-border`)の値も今のまま
 * - 棒の黄だけに使う: 製品のソース(テストと生成物の theme.css を除く)で `color-usage-warning` を書くのは `src/lib/agents/usage-bars.ts`
 *   (`BAR_COLOR_TOKEN.warning`)だけ。棒の色はトークンで持ち、`usage-bars.ts`・`UsageBarList.svelte` に色のリテラルを書かない(AC-56-3)
 *
 * 名前の集合を固定している既存テスト(design-tokens.acceptance・design-tokens-stage2.acceptance・acceptance_req56_theme.rs)は、
 * Issue #1052 の仕様の変更に合わせて 97 → 98 にした。本ファイルは新しいトークンの中身と、変えないものだけを見る。
 *
 * 赤の源(実装の前): themes/default.json と theme.css に `color-usage-warning` が無く、`BAR_COLOR_TOKEN.warning` が `--color-warning`。
 *
 * ## 判断の記録(test-writer 2026-12-15)
 * - 正本の置き場は `light` と `dark`(`common` でない)。色のトークンはすべて light / dark に置かれ、`common` は余白・タイポ・遷移だけ
 *   (theme-architecture.md §3.1)。生成物のダークの節にも出るので「全モード・OS 追従のブロックにある」をそのまま確かめられる
 * - 明るい黄の幅は Issue の例(色相 40〜52・明度 45% 以上・彩度 80% 以上)をそのまま使った。見た目の確認は試用で人がする
 * - 棒の地(白・暗い灰)とのコントラストは判定しない(棒は文字でなく、% の文字が色の代わりになる=色だけに頼らない)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import { BAR_COLOR_TOKEN } from '$lib/agents/usage-bars';

const REPO_ROOT = resolve(__dirname, '../..');
const SRC = resolve(REPO_ROOT, 'src');
const THEME_CSS = resolve(REPO_ROOT, 'src/styles/theme.css');
const DEFAULT_THEME_JSON = resolve(REPO_ROOT, 'themes/default.json');
const USAGE_BARS_TS = resolve(REPO_ROOT, 'src/lib/agents/usage-bars.ts');
const USAGE_BAR_LIST = resolve(REPO_ROOT, 'src/components/usage/UsageBarList.svelte');

const KEY = 'color-usage-warning';
const TOKEN = `--${KEY}`;

/** 変えないものの今の値(2026-12-15 の themes/default.json)。 */
const UNCHANGED: Record<'light' | 'dark', Record<string, string>> = {
	light: { 'color-warning': '#b7791f', 'color-accent': '#4256e8', 'color-danger': '#d33b3b', 'color-border': '#e1e3e8' },
	dark: { 'color-warning': '#e5b450', 'color-accent': '#5566ee', 'color-danger': '#f0716c', 'color-border': '#42464f' },
};

type Mode = 'light' | 'dark';
type ThemeJson = { common?: Record<string, string>; light?: Record<string, string>; dark?: Record<string, string> };

const defaultThemeJson = (): ThemeJson => JSON.parse(readFileSync(DEFAULT_THEME_JSON, 'utf8')) as ThemeJson;
const normalizeValue = (v: string) => v.toLowerCase().replace(/\s+/g, '').replace(/(^|[^\d.])\.(\d)/g, '$10.$2');

// ---------------------------------------------------------------------------
// theme.css: the custom properties of each section
// ---------------------------------------------------------------------------

interface Block {
	prelude: string;
	body: string;
	children: Block[] | null;
}

function parseBlocks(cssIn: string): Block[] {
	const css = cssIn.replace(/\/\*[\s\S]*?\*\//g, ' ');
	const out: Block[] = [];
	let i = 0;
	let start = 0;
	while (i < css.length) {
		const ch = css[i];
		if (ch === ';') {
			start = i + 1;
			i++;
			continue;
		}
		if (ch === '{') {
			let depth = 1;
			let j = i + 1;
			while (j < css.length && depth > 0) {
				if (css[j] === '{') depth++;
				else if (css[j] === '}') depth--;
				j++;
			}
			const prelude = css.slice(start, i).trim();
			const body = css.slice(i + 1, j - 1);
			out.push({ prelude, body, children: prelude.startsWith('@') ? parseBlocks(body) : null });
			i = j;
			start = i;
			continue;
		}
		i++;
	}
	return out;
}

function propsOf(body: string): Record<string, string> {
	const out: Record<string, string> = {};
	const re = /(--[\w-]+)\s*:\s*([^;]+)(?:;|$)/g;
	for (let m = re.exec(body); m !== null; m = re.exec(body)) out[m[1]!] = m[2]!.trim();
	return out;
}

/** The declarations of each theme.css section (light :root, the 2 dark sections, print). */
function cssSections(): { name: string; mode: Mode; own: Record<string, string> }[] {
	const blocks = parseBlocks(readFileSync(THEME_CSS, 'utf8'));
	const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/'/g, '"').trim();
	const top = (sel: string) => blocks.find((b) => b.children === null && norm(b.prelude) === sel);
	const inMedia = (media: string, sel: string) =>
		blocks.find((b) => b.children !== null && norm(b.prelude) === media)?.children?.find((c) => norm(c.prelude) === sel);
	const light = top(':root');
	const dark = top(':root[data-theme="dark"]');
	const sys = inMedia('@media (prefers-color-scheme: dark)', ':root:not([data-theme="light"])');
	const print = inMedia('@media print', ':root:root:root');
	if (!light || !dark || !sys || !print) throw new Error('theme.css: a theme section is missing (light / dark / system dark / print)');
	return [
		{ name: 'light (:root)', mode: 'light', own: propsOf(light.body) },
		{ name: 'dark (:root[data-theme="dark"])', mode: 'dark', own: propsOf(dark.body) },
		{ name: 'dark (System: prefers-color-scheme)', mode: 'dark', own: propsOf(sys.body) },
		{ name: 'print (@media print)', mode: 'light', own: propsOf(print.body) },
	];
}

// ---------------------------------------------------------------------------
// colours: "a bright yellow" by HSL
// ---------------------------------------------------------------------------

type Rgb = { r: number; g: number; b: number; a: number };

function parseColor(value: string): Rgb | null {
	const v = value.trim().toLowerCase();
	const hex = /^#([0-9a-f]{3,8})$/.exec(v);
	if (hex) {
		const h = hex[1]!;
		if (h.length === 3 || h.length === 4) {
			const [r, g, b, a] = [...h].map((c) => parseInt(c + c, 16));
			return { r: r!, g: g!, b: b!, a: h.length === 4 ? a! / 255 : 1 };
		}
		if (h.length === 6 || h.length === 8) {
			return {
				r: parseInt(h.slice(0, 2), 16),
				g: parseInt(h.slice(2, 4), 16),
				b: parseInt(h.slice(4, 6), 16),
				a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
			};
		}
		return null;
	}
	const fn = /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
	if (fn) {
		const a = fn[4] === undefined ? 1 : fn[4].endsWith('%') ? Number(fn[4].slice(0, -1)) / 100 : Number(fn[4]);
		return { r: Number(fn[1]), g: Number(fn[2]), b: Number(fn[3]), a };
	}
	return null;
}

/** HSL: hue in degrees (0..360), saturation and lightness in percent (0..100). */
function hsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
	const [rr, gg, bb] = [r / 255, g / 255, b / 255];
	const max = Math.max(rr, gg, bb);
	const min = Math.min(rr, gg, bb);
	const d = max - min;
	const l = (max + min) / 2;
	const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
	let h = 0;
	if (d !== 0) {
		if (max === rr) h = 60 * (((gg - bb) / d) % 6);
		else if (max === gg) h = 60 * ((bb - rr) / d + 2);
		else h = 60 * ((rr - gg) / d + 4);
	}
	if (h < 0) h += 360;
	return { h, s: s * 100, l: l * 100 };
}

const BRIGHT_YELLOW = { hueMin: 40, hueMax: 52, saturationMin: 80, lightnessMin: 45 } as const;

/** Why `value` is not a bright yellow (empty = it is one). */
function notBrightYellow(value: string | undefined): string[] {
	const c = value === undefined ? null : parseColor(value);
	if (!c) return [`${value ?? '(missing)'} is not a colour`];
	if (c.a !== 1) return [`${value} is not opaque`];
	const { h, s, l } = hsl(c);
	const why: string[] = [];
	if (h < BRIGHT_YELLOW.hueMin || h > BRIGHT_YELLOW.hueMax) why.push(`${value}: hue ${h.toFixed(1)}° is outside ${BRIGHT_YELLOW.hueMin}–${BRIGHT_YELLOW.hueMax}°`);
	if (s < BRIGHT_YELLOW.saturationMin) why.push(`${value}: saturation ${s.toFixed(1)}% is under ${BRIGHT_YELLOW.saturationMin}%`);
	if (l < BRIGHT_YELLOW.lightnessMin) why.push(`${value}: lightness ${l.toFixed(1)}% is under ${BRIGHT_YELLOW.lightnessMin}%`);
	return why;
}

// ---------------------------------------------------------------------------
// the judgements
// ---------------------------------------------------------------------------

describe('Issue #1052: the judgement of "a bright yellow" (HSL)', () => {
	test('the guide #f2b200 (and nearby yellows) pass; today’s brown warnings #b7791f / #e5b450 do not', () => {
		for (const ok of ['#f2b200', '#f5b800', '#ffc107', '#f0b000']) expect(notBrightYellow(ok), ok).toEqual([]);
		for (const brown of ['#b7791f', '#e5b450', '#8a5a10', '#d29922']) expect(notBrightYellow(brown), brown).not.toEqual([]);
	});
});

describe('Issue #1052: --color-usage-warning in themes/default.json', () => {
	test('the key is in light and in dark, and not in common (like every other colour token)', () => {
		const theme = defaultThemeJson();
		expect(KEY in (theme.light ?? {}), 'in light').toBe(true);
		expect(KEY in (theme.dark ?? {}), 'in dark').toBe(true);
		expect(KEY in (theme.common ?? {}), 'in common').toBe(false);
	});

	for (const mode of ['light', 'dark'] as const) {
		test(`${mode}: an opaque bright yellow (hue ${BRIGHT_YELLOW.hueMin}–${BRIGHT_YELLOW.hueMax}°, saturation ≥ ${BRIGHT_YELLOW.saturationMin}%, lightness ≥ ${BRIGHT_YELLOW.lightnessMin}%)`, () => {
			expect(notBrightYellow(defaultThemeJson()[mode]?.[KEY])).toEqual([]);
		});
	}
});

describe('Issue #1052: --color-usage-warning in every section of the generated theme.css', () => {
	for (const s of cssSections()) {
		test(`${s.name}: declared there with the ${s.mode} value of themes/default.json, a bright yellow`, () => {
			const want = defaultThemeJson()[s.mode]?.[KEY];
			const got = s.own[TOKEN];
			expect(got, `${TOKEN} in ${s.name}`).toBeDefined();
			expect(normalizeValue(got ?? ''), 'the same value as themes/default.json').toBe(normalizeValue(want ?? '(missing in json)'));
			expect(notBrightYellow(got)).toEqual([]);
		});
	}
});

describe('Issue #1052: what does not change', () => {
	for (const mode of ['light', 'dark'] as const) {
		test(`themes/default.json ${mode}: --color-warning (the other warnings), the bars’ blue and red, and the grey of the rest keep their values`, () => {
			const values = defaultThemeJson()[mode] ?? {};
			const changed = Object.entries(UNCHANGED[mode])
				.filter(([k, v]) => normalizeValue(values[k] ?? '') !== normalizeValue(v))
				.map(([k, v]) => `${k}: ${values[k] ?? '(missing)'} (was ${v})`);
			expect(changed).toEqual([]);
		});
	}

	for (const s of cssSections()) {
		test(`${s.name}: --color-warning keeps its ${s.mode} value`, () => {
			expect(normalizeValue(s.own['--color-warning'] ?? '')).toBe(normalizeValue(UNCHANGED[s.mode]['color-warning']!));
		});
	}

	test('the bars’ tokens: yellow is --color-usage-warning; blue and red stay --color-accent and --color-danger', () => {
		expect(BAR_COLOR_TOKEN).toEqual({ accent: '--color-accent', warning: TOKEN, danger: '--color-danger' });
	});
});

// ---------------------------------------------------------------------------
// only the bars use it, and through the token
// ---------------------------------------------------------------------------

function sourceFiles(dir: string): string[] {
	const out: string[] = [];
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
		else if (/\.(ts|svelte|css|js)$/.test(name) && !/\.(test|spec)\.ts$/.test(name)) out.push(path);
	}
	return out;
}

const withoutComments = (src: string) =>
	src
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

describe('Issue #1052: the bars’ own yellow, through the token only (AC-56-3)', () => {
	test('in the product’s sources (not the tests, not the generated theme.css, not comments), only usage-bars.ts names color-usage-warning', () => {
		const users = sourceFiles(SRC)
			.filter((f) => f !== THEME_CSS)
			.filter((f) => withoutComments(readFileSync(f, 'utf8')).includes(KEY))
			.map((f) => relative(REPO_ROOT, f));
		expect(users).toEqual(['src/lib/agents/usage-bars.ts']);
	});

	for (const file of [USAGE_BARS_TS, USAGE_BAR_LIST]) {
		test(`${relative(REPO_ROOT, file)} writes no colour literal (#hex or a colour function)`, () => {
			const src = withoutComments(readFileSync(file, 'utf8'));
			expect(src.match(/#[0-9a-fA-F]{3,8}\b/g), '#hex').toBeNull();
			expect(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|light-dark)\s*\(/i.test(src), 'a colour function').toBe(false);
		});
	}
});
