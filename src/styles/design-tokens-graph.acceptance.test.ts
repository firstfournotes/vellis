/**
 * 要件96 段階2 の受け入れテスト — 線の色のトークン(docs/requirements/req-96.md 契約13 の 1・4 / AC-96-18。unit プロジェクト)
 *
 * 判定するもの:
 * - `--color-graph-1` 〜 `--color-graph-8` の 8 名が `themes/default.json` の `light` と `dark` にある(`common` には無い=モードで値が違う)
 * - 生成物 `src/styles/theme.css` の `:root`(ライト)と 2 つのダークのブロックに同じ名前・同じ値で出る(生成関数との一致は AC-56-18 が見る)
 * - 値は不透明な色(`#rgb` / `#rrggbb` / `rgb()`)で、同じモードの 8 色は互いに違う(判断 41)
 * - それぞれのモードの `--color-bg-base` とのコントラスト比が 3 以上(WCAG の相対輝度。線と点は文字でないので 3)
 * - AC-56-3 が保たれる: `BranchesView.svelte` の `<style>` と `<script>` は design-tokens-stage2 が見る。ここではマークアップ(script・style の外)に
 *   色のリテラルが無いことと、線の色に `var(--color-graph-` を使っていることを見る
 *
 * 名前の集合を固定している既存テスト(design-tokens.acceptance・design-tokens-stage2.acceptance・acceptance_req56_theme.rs)は要件側更新 2 で
 * 86 → 94 にした。本ファイルは 8 名の中身だけを見る。
 *
 * 実装前の見立て(赤の理由): themes/default.json と theme.css に 8 名が無い・BranchesView.svelte が --color-graph-* を使っていない。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const THEME_CSS = resolve(REPO_ROOT, 'src/styles/theme.css');
const DEFAULT_THEME_JSON = resolve(REPO_ROOT, 'themes/default.json');
const COMPONENT = resolve(REPO_ROOT, 'src/components/BranchesView.svelte');

const GRAPH_KEYS = Array.from({ length: 8 }, (_, i) => `color-graph-${i + 1}`);
const GRAPH_TOKENS = GRAPH_KEYS.map((k) => `--${k}`);
const MIN_CONTRAST = 3;

type ThemeJson = { common?: Record<string, string>; light?: Record<string, string>; dark?: Record<string, string> };

function readText(path: string): string {
	return readFileSync(path, 'utf8');
}

function defaultThemeJson(): ThemeJson {
	return JSON.parse(readText(DEFAULT_THEME_JSON)) as ThemeJson;
}

// ---------------------------------------------------------------------------
// CSS(第1段と同じ小さな字句解析)
// ---------------------------------------------------------------------------

type Decl = { prop: string; value: string };
type Rule = { selector: string; body: string; at: string[] };

function stripCssComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function declarationsOf(css: string): Decl[] {
	const out: Decl[] = [];
	const re = /([-\w]+)\s*:\s*([^{};]+)(?=[;}])/g;
	for (let m = re.exec(css); m !== null; m = re.exec(css)) out.push({ prop: m[1], value: m[2].trim() });
	return out;
}

function parseRules(css: string): Rule[] {
	const rules: Rule[] = [];
	const stack: string[] = [];
	let prelude = '';
	let i = 0;
	while (i < css.length) {
		const c = css[i];
		if (c === '{') {
			const p = prelude.replace(/\s+/g, ' ').trim();
			prelude = '';
			if (p.startsWith('@')) {
				stack.push(p);
				i += 1;
				continue;
			}
			let depth = 1;
			let j = i + 1;
			while (j < css.length && depth > 0) {
				if (css[j] === '{') depth += 1;
				else if (css[j] === '}') depth -= 1;
				j += 1;
			}
			rules.push({ selector: p, body: css.slice(i + 1, j - 1), at: [...stack] });
			i = j;
			continue;
		}
		if (c === '}') {
			stack.pop();
			prelude = '';
			i += 1;
			continue;
		}
		prelude += c;
		i += 1;
	}
	return rules;
}

function withoutNot(selector: string): string {
	return selector.replace(/:not\([^)]*\)/g, '');
}

function targetsDataTheme(selector: string, value: 'light' | 'dark'): boolean {
	return new RegExp(`\\[data-theme\\s*=\\s*["']?${value}["']?\\s*\\]`).test(withoutNot(selector));
}

function isDarkMedia(at: string): boolean {
	return /^@media\b/.test(at) && /prefers-color-scheme\s*:\s*dark/.test(at);
}

function themeRules(): Rule[] {
	return parseRules(stripCssComments(readText(THEME_CSS)));
}

function customProps(rules: Rule[]): Decl[] {
	return rules.flatMap((r) => declarationsOf(r.body)).filter((d) => d.prop.startsWith('--'));
}

function rootLightProps(): Decl[] {
	return customProps(themeRules().filter((r) => r.at.length === 0 && /:root|^html\b/.test(r.selector) && !targetsDataTheme(r.selector, 'dark') && !targetsDataTheme(r.selector, 'light')));
}

function darkMediaProps(): Decl[] {
	return customProps(themeRules().filter((r) => r.at.some(isDarkMedia)));
}

function darkAttrProps(): Decl[] {
	return customProps(themeRules().filter((r) => r.at.length === 0 && targetsDataTheme(r.selector, 'dark')));
}

function lastValue(decls: Decl[], prop: string): string | undefined {
	const hits = decls.filter((d) => d.prop === prop);
	return hits.length > 0 ? hits[hits.length - 1].value : undefined;
}

function normalizeValue(v: string): string {
	return v.toLowerCase().replace(/\s+/g, '').replace(/(^|[^\d.])\.(\d)/g, '$10.$2');
}

// ---------------------------------------------------------------------------
// 色の読み方とコントラスト(WCAG 2 の相対輝度)
// ---------------------------------------------------------------------------

type Rgb = { r: number; g: number; b: number; a: number };

/** `#rgb` / `#rrggbb` / `#rrggbbaa` / `rgb()` / `rgba()`。読めなければ null。 */
function parseColor(value: string): Rgb | null {
	const v = value.trim().toLowerCase();
	const hex = v.match(/^#([0-9a-f]{3,8})$/);
	if (hex) {
		const h = hex[1];
		if (h.length === 3 || h.length === 4) {
			const [r, g, b, a] = [...h].map((c) => parseInt(c + c, 16));
			return { r, g, b, a: h.length === 4 ? a / 255 : 1 };
		}
		if (h.length === 6 || h.length === 8) {
			const r = parseInt(h.slice(0, 2), 16);
			const g = parseInt(h.slice(2, 4), 16);
			const b = parseInt(h.slice(4, 6), 16);
			const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
			return { r, g, b, a };
		}
		return null;
	}
	const fn = v.match(/^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/);
	if (fn) {
		const a = fn[4] === undefined ? 1 : fn[4].endsWith('%') ? Number(fn[4].slice(0, -1)) / 100 : Number(fn[4]);
		return { r: Number(fn[1]), g: Number(fn[2]), b: Number(fn[3]), a };
	}
	return null;
}

function luminance(c: Rgb): number {
	const lin = (ch: number) => {
		const s = ch / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

function contrast(a: Rgb, b: Rgb): number {
	const la = luminance(a);
	const lb = luminance(b);
	const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
	return (hi + 0.05) / (lo + 0.05);
}

// ---------------------------------------------------------------------------
// AC-96-18
// ---------------------------------------------------------------------------

describe('AC-96-18 線の色のトークン 8 名(契約13 の 1): themes/default.json の light と dark にある', () => {
	test('8 名が light と dark の両方にあり、common には無い', () => {
		const theme = defaultThemeJson();
		const light = theme.light ?? {};
		const dark = theme.dark ?? {};
		const common = theme.common ?? {};
		expect(GRAPH_KEYS.filter((k) => !(k in light)), 'light に無い').toEqual([]);
		expect(GRAPH_KEYS.filter((k) => !(k in dark)), 'dark に無い').toEqual([]);
		expect(GRAPH_KEYS.filter((k) => k in common), 'common にある(モードで値が違うので置かない)').toEqual([]);
	});

	for (const mode of ['light', 'dark'] as const) {
		test(`${mode}: 値は不透明な色として読め、8 色は互いに違う`, () => {
			const values = GRAPH_KEYS.map((k) => String(defaultThemeJson()[mode]?.[k] ?? ''));
			const parsed = values.map(parseColor);
			for (const [i, p] of parsed.entries()) {
				expect(p, `${GRAPH_KEYS[i]} = ${values[i]} は色として読めること`).not.toBeNull();
				expect(p!.a, `${GRAPH_KEYS[i]} は不透明`).toBe(1);
			}
			expect(new Set(values.map(normalizeValue)).size, '同じモードの 8 色は互いに違う値').toBe(8);
		});

		test(`${mode}: それぞれが --color-bg-base とのコントラスト比 ${MIN_CONTRAST} 以上`, () => {
			const theme = defaultThemeJson();
			const bg = parseColor(String(theme[mode]?.['color-bg-base'] ?? ''));
			expect(bg, `${mode} の color-bg-base が読めること`).not.toBeNull();
			const low: string[] = [];
			for (const k of GRAPH_KEYS) {
				const c = parseColor(String(theme[mode]?.[k] ?? ''));
				if (!c) {
					low.push(`${k}: unreadable`);
					continue;
				}
				const ratio = contrast(c, bg!);
				if (ratio < MIN_CONTRAST) low.push(`${k}: ${theme[mode]?.[k]} vs ${theme[mode]?.['color-bg-base']} = ${ratio.toFixed(2)}`);
			}
			expect(low, `${mode} でコントラスト比が ${MIN_CONTRAST} に届かない色`).toEqual([]);
		});
	}
});

describe('AC-96-18 生成物 theme.css に 8 名が出る(契約13 の 1)', () => {
	test(':root(ライト)に 8 名が light の値で定義されている', () => {
		const props = rootLightProps();
		const light = defaultThemeJson().light ?? {};
		const wrong = GRAPH_TOKENS.filter((t) => {
			const got = lastValue(props, t);
			return got === undefined || normalizeValue(got) !== normalizeValue(String(light[t.slice(2)] ?? ''));
		});
		expect(wrong, ':root に無い・値が違うトークン').toEqual([]);
	});

	test('@media (prefers-color-scheme: dark) と :root[data-theme="dark"] の両方に 8 名が dark の値で定義されている', () => {
		const dark = defaultThemeJson().dark ?? {};
		for (const [name, props] of [['media', darkMediaProps()], ['attr', darkAttrProps()]] as const) {
			const wrong = GRAPH_TOKENS.filter((t) => {
				const got = lastValue(props, t);
				return got === undefined || normalizeValue(got) !== normalizeValue(String(dark[t.slice(2)] ?? ''));
			});
			expect(wrong, `${name} のダークのブロックに無い・値が違うトークン`).toEqual([]);
		}
	});
});

describe('AC-96-18 AC-56-3 が保たれる(契約13 の 4): BranchesView.svelte は var(--color-graph-*) で線を描き、色のリテラルを書かない', () => {
	const HEX_RE = /#[0-9a-fA-F]{3,8}\b/;
	const COLOR_FUNCTION_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i;

	test('線の色に var(--color-graph- を使う(8 名のどれかを参照している)', () => {
		const source = readText(COMPONENT);
		expect(/var\(--color-graph-/.test(source)).toBe(true);
	});

	test('マークアップ(script と style の外)に #hex / 色関数が無い', () => {
		const source = readText(COMPONENT);
		const markup = source.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '').replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
		expect(markup.match(HEX_RE), 'マークアップの #hex').toBeNull();
		expect(COLOR_FUNCTION_RE.test(markup), 'マークアップの色関数').toBe(false);
	});

	test('<style> の中で --color-graph-* を参照する宣言は stroke / fill / color 系だけ(背景や枠に流用しない)', () => {
		const source = readText(COMPONENT);
		const css = [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
		const offenders = declarationsOf(stripCssComments(css))
			.filter((d) => /var\(--color-graph-/.test(d.value))
			.filter((d) => !/^(stroke|fill|color|stop-color|--[-\w]+)$/.test(d.prop))
			.map((d) => `${d.prop}: ${d.value}`);
		expect(offenders).toEqual([]);
	});
});
