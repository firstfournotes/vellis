/**
 * Issue #986(Agents の窓の状態に色を付ける)の受け入れテスト — 状態の文字の色の新しいトークン 3 つ(unit プロジェクト)。
 * 正本= Issue #986 の本文「決めたこと」の 4 行目・「振る舞い」5・受け入れ基準 3 つ目。
 *
 * 判定するもの:
 * - `--color-warning-text`・`--color-success-text`・`--color-danger-text` が `themes/default.json` の `light` と `dark` にある
 *   (`common` には無い=モードで値が違う)。値は不透明な色(`#rgb` / `#rrggbb` / `rgb()`)
 * - コントラスト(WCAG 2 の相対輝度・文字なので 4.5:1 以上):
 *   ライトの値が、ライトの `--color-bg-surface`・`--color-bg-base` の上で 4.5 以上。
 *   ダークの値が、ダークの `--color-bg-surface`・`--color-bg-raised`・`--color-bg-base` の上で 4.5 以上
 * - 生成物 `src/styles/theme.css` のすべての節(ライトの `:root`・`:root[data-theme="dark"]`・
 *   `@media (prefers-color-scheme: dark)`・`@media print`)に 3 つが出て、値は正本と同じ(ライトと印刷= light、
 *   ダーク 2 つ= dark)。それぞれの節の中の背景のトークンの上でも同じコントラストを満たす(印刷はライトと同じ 2 つ)
 *
 * 名前の集合を固定している既存テスト(design-tokens.acceptance・design-tokens-stage2.acceptance・acceptance_req56_theme.rs)は、
 * Issue #986 の承認(2026-12-10 由谷)で 94 → 97 にした。本ファイルは 3 つの中身だけを見る。
 *
 * 赤の源(実装の前): themes/default.json と theme.css に 3 つが無い。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const THEME_CSS = resolve(REPO_ROOT, 'src/styles/theme.css');
const DEFAULT_THEME_JSON = resolve(REPO_ROOT, 'themes/default.json');

const KEYS = ['color-warning-text', 'color-success-text', 'color-danger-text'] as const;
const MIN_CONTRAST = 4.5;
/** The grounds the text sits on, per mode (Issue #986: light on surface / base; dark on surface / raised / base). */
const GROUNDS = {
	light: ['color-bg-surface', 'color-bg-base'],
	dark: ['color-bg-surface', 'color-bg-raised', 'color-bg-base'],
} as const;

type Mode = 'light' | 'dark';
type ThemeJson = { common?: Record<string, string>; light?: Record<string, string>; dark?: Record<string, string> };

const defaultThemeJson = (): ThemeJson => JSON.parse(readFileSync(DEFAULT_THEME_JSON, 'utf8')) as ThemeJson;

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

/** The tokens in effect in each theme.css section (the dark and print sections laid over the light :root). */
function cssSections(): { name: string; mode: Mode; tokens: Record<string, string>; own: Record<string, string> }[] {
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
	const base = propsOf(light.body);
	const sec = (name: string, mode: Mode, b: Block) => {
		const own = propsOf(b.body);
		return { name, mode, own, tokens: { ...base, ...own } };
	};
	return [
		{ name: 'light (:root)', mode: 'light', own: base, tokens: base },
		sec('dark (:root[data-theme="dark"])', 'dark', dark),
		sec('dark (System: prefers-color-scheme)', 'dark', sys),
		sec('print (@media print)', 'light', print),
	];
}

// ---------------------------------------------------------------------------
// colours and contrast (WCAG 2 relative luminance)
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

const normalizeValue = (v: string) => v.toLowerCase().replace(/\s+/g, '').replace(/(^|[^\d.])\.(\d)/g, '$10.$2');

/** The pairs (text, ground) under the minimum, as readable lines. `get(key)` gives a value (undefined = missing). */
function lowContrast(mode: Mode, get: (key: string) => string | undefined): string[] {
	const low: string[] = [];
	for (const k of KEYS) {
		const tv = get(k);
		const t = tv === undefined ? null : parseColor(tv);
		if (!t || t.a !== 1) {
			low.push(`${k}: ${tv ?? '(missing)'} is not an opaque colour`);
			continue;
		}
		for (const g of GROUNDS[mode]) {
			const gv = get(g);
			const ground = gv === undefined ? null : parseColor(gv);
			if (!ground) {
				low.push(`${g}: ${gv ?? '(missing)'} cannot be read`);
				continue;
			}
			const ratio = contrast(t, ground);
			if (ratio < MIN_CONTRAST) low.push(`${k} ${tv} on ${g} ${gv} = ${ratio.toFixed(2)}`);
		}
	}
	return low;
}

// ---------------------------------------------------------------------------
// the judgements
// ---------------------------------------------------------------------------

describe('Issue #986: the 3 status text tokens in themes/default.json', () => {
	test('the 3 keys are in light and in dark, and not in common (their values differ by mode)', () => {
		const theme = defaultThemeJson();
		expect(KEYS.filter((k) => !(k in (theme.light ?? {}))), 'missing from light').toEqual([]);
		expect(KEYS.filter((k) => !(k in (theme.dark ?? {}))), 'missing from dark').toEqual([]);
		expect(KEYS.filter((k) => k in (theme.common ?? {})), 'in common').toEqual([]);
	});

	test(`light: each is an opaque colour with ${MIN_CONTRAST}:1 or more on --color-bg-surface and --color-bg-base`, () => {
		const light = defaultThemeJson().light ?? {};
		expect(lowContrast('light', (k) => light[k])).toEqual([]);
	});

	test(`dark: each is an opaque colour with ${MIN_CONTRAST}:1 or more on --color-bg-surface, --color-bg-raised and --color-bg-base`, () => {
		const dark = defaultThemeJson().dark ?? {};
		expect(lowContrast('dark', (k) => dark[k])).toEqual([]);
	});
});

describe('Issue #986: the 3 tokens in every section of the generated theme.css', () => {
	for (const s of cssSections()) {
		test(`${s.name}: the 3 are declared there with the ${s.mode} value of themes/default.json`, () => {
			const want = defaultThemeJson()[s.mode] ?? {};
			const wrong = KEYS.filter((k) => {
				const got = s.own[`--${k}`];
				return got === undefined || normalizeValue(got) !== normalizeValue(String(want[k] ?? ''));
			}).map((k) => `--${k}: ${s.own[`--${k}`] ?? '(missing)'} (want ${want[k] ?? '(missing in json)'})`);
			expect(wrong).toEqual([]);
		});

		test(`${s.name}: ${MIN_CONTRAST}:1 or more on the section’s ${GROUNDS[s.mode].map((g) => `--${g}`).join(', ')}`, () => {
			expect(lowContrast(s.mode, (k) => s.tokens[`--${k}`])).toEqual([]);
		});
	}
});
