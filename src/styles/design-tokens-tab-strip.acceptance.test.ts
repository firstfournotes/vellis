/**
 * 要件119 の受け入れテスト(docs/requirements/req-119.md 契約1・6・8・AC-119-1・7・8。unit プロジェクト)— タブの帯の新しいトークン
 * `--color-tab-strip`、変えない範囲、ハードコードの色が無いこと。
 *
 * 判定するもの:
 * - AC-119-1 `color-tab-strip` が正本 `themes/default.json` の `light`(#e6e8ec)と `dark`(#16171b)にあり、`common` には無い
 *   (色のトークンの置き方をほかの色とそろえる)。生成物 `src/styles/theme.css` のすべての節(ライトの `:root`・
 *   `:root[data-theme="dark"]`・OS に合わせる `@media (prefers-color-scheme: dark)` の `:root:not([data-theme="light"])`・
 *   `@media print`)に出て、値は正本と同じ(ライトと印刷= light・ダーク 2 つ= dark)。`buildThemeCss(正本)` が theme.css と一致する
 *   (生成の流れ= themes/default.json → scripts/build-theme-css.mjs → theme.css。Rust の TOKENS は src-tauri/tests/acceptance_req119.rs)
 * - AC-119-1 明るい・暗い・OS に合わせるダークのそれぞれで、帯の色は本文の面(`--color-bg-surface`)と違う。明るいテーマ(と印刷)では
 *   本文の面より暗く、暗いテーマ(OS に合わせるダークも)では本文の面より明るい(Issue #1091 の 1)
 * - AC-119-1・契約1〜5 で使うトークンの値は変えない(`--color-bg-base`・`--color-bg-surface`・`--color-border`・
 *   `--color-border-strong`・`--color-text-muted`・`--color-accent` の light / dark)
 * - AC-119-7・契約6(範囲) 製品のソース(テストと生成物の theme.css と注釈を除く)で `color-tab-strip` を書くのは
 *   `src/components/layout/TabStrip.svelte` と `src/components/layout/MainArea.svelte` だけ(少なくとも 1 つ)。サイドバーとの境目
 *   (`SideDivider.svelte`)の地は今のまま `var(--color-border)`(ポインタを載せた・掴んでいる間)
 * - AC-119-8(AC-56-3) `TabStrip.svelte` と `MainArea.svelte` に色のリテラル(#hex・色関数・名前色)が無い。ただし MainArea の
 *   落とす先の印(`.drop-indicator`。要件92 第4段・契約7 で変えないもの)の `color-mix(…var(--color-accent)…)` は除く
 *
 * - Issue #1091 の 2・3・4 のトークン(`color-pane-border`・`color-tab-strip-focus`・`opacity-pane-dimmed`)が正本の light と dark にあり
 *   (common に無い)、値は Issue #1091 の値。生成物 theme.css のすべての節に正本と同じ値で出る。`color-pane-border` は明るいテーマで
 *   今の `--color-border-strong` と同じ値・暗いテーマで今の `--color-border-strong` より明るい。製品のソースで 3 つを書くのは
 *   Main Area の部品(TabStrip.svelte・MainArea.svelte)と Web のタブ(WebTabView.svelte・src/lib/web-tab/)だけ
 *
 * ## 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めたもの(仕様の変更に合わせる。根拠= Issue #1091)
 * - 「AC-119-1: --color-tab-strip は themes/default.json の light と dark にある」の dark の値と、theme.css の暗い 2 つの節の値:
 *   前は #16171b(契約1)。今は #26282e(本文 #1b1c20 より明るい。明るいテーマの #e6e8ec は今のまま)
 * - 「AC-119-1(契約1): どのテーマでも、帯の色は本文の面と違い、本文の面より暗い」: 前はどの節でも本文の面より暗い。今は明るいテーマ
 *   (と印刷)で暗く、暗いテーマ(手動・OS に合わせる)で明るい(違うことはどの節でも同じ)
 * - 足したもの: 上の Issue #1091 の 2・3・4 のトークンの判定
 *
 * 赤の源(実装の前): themes/default.json と theme.css に `color-tab-strip` が無い・どのソースも `color-tab-strip` を使わない。
 * 赤の源(Issue #1091 の前の a4b4e54f): 暗いテーマの帯が #16171b(本文より暗い)・3 つのトークンが無い・どのソースも 3 つを使わない。
 * 守り(今も緑の見込み): 変えないトークンの値・SideDivider の地・色のリテラルが無い(AC-56-3 の部品の集合は src/components/*.svelte
 * だけで layout/ を見ないので、本要件で変える 2 つの部品をここで見る)
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - 帯の色の値は契約1 の値(#e6e8ec・#16171b)そのままで縛る(モック docs/mockups/pane-borders.html の `--strip2` と同じ)。
 *   Issue #1091 で dark を #26282e に改めた(モック docs/mockups/pane-borders-1091.html の `--strip-dk`)
 * - 暗いテーマでは帯 #16171b と本文の面 #1b1c20 の差が今の帯(`--color-bg-base` #101114)より小さくなる(契約の値どおり)。
 *   本文の面との「違う・暗い」だけを縛り、差の大きさは縛らない(境目が見えるかは帯の上端と境目の --color-border-strong の線で
 *   見る=MainArea.req119-pane-borders.wiring.test.ts と E2E)
 * - AC-56-3 の部品の集合(design-tokens-stage2 の STAGE2_COMPONENT_FILES)は src/components/ の直下だけなので、新しい .svelte は
 *   足さず、ここで TabStrip と MainArea の 2 つを同じ判定(#hex・色関数・名前色)で見る。MainArea の `.drop-indicator` の
 *   color-mix は今からある(要件92 第4段)ので除く
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const SRC = resolve(REPO_ROOT, 'src');
const THEME_CSS = resolve(REPO_ROOT, 'src/styles/theme.css');
const DEFAULT_THEME_JSON = resolve(REPO_ROOT, 'themes/default.json');
const BUILD_SCRIPT = resolve(REPO_ROOT, 'scripts/build-theme-css.mjs');
const TABSTRIP = resolve(REPO_ROOT, 'src/components/layout/TabStrip.svelte');
const MAINAREA = resolve(REPO_ROOT, 'src/components/layout/MainArea.svelte');
const SIDE_DIVIDER = resolve(REPO_ROOT, 'src/components/layout/SideDivider.svelte');

const KEY = 'color-tab-strip';
const TOKEN = `--${KEY}`;
/**
 * 契約1 の値。2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091): 前は dark #16171b。
 * 今は dark #26282e(本文 #1b1c20 より明るい)。light は今のまま。
 */
const WANT: Record<'light' | 'dark', string> = { light: '#e6e8ec', dark: '#26282e' };

/** Issue #1091 の 2・3・4 のトークン(鍵)と値。 */
const PANE_WANT: Record<string, Record<'light' | 'dark', string>> = {
	// 2: Main Area のグループの境目の線(帯の上端・下端・タブの右・左右と上下の境目)。明るいテーマは今の --color-border-strong と同じ
	'color-pane-border': { light: '#cdd0d7', dark: '#666b77' },
	// 3: フォーカス中のグループのタブの帯に足す青み
	'color-tab-strip-focus': { light: 'rgba(66,86,232,.11)', dark: 'rgba(85,102,238,.22)' },
	// 4: フォーカスしていないグループの本文の濃さ
	'opacity-pane-dimmed': { light: '0.62', dark: '0.75' },
};

/** 変えないものの今の値(2026-12-20 の themes/default.json)。 */
const UNCHANGED: Record<'light' | 'dark', Record<string, string>> = {
	light: {
		'color-bg-base': '#f1f2f4',
		'color-bg-surface': '#ffffff',
		'color-border': '#e1e3e8',
		'color-border-strong': '#cdd0d7',
		'color-text-muted': '#8a8f99',
		'color-accent': '#4256e8',
	},
	dark: {
		'color-bg-base': '#101114',
		'color-bg-surface': '#1b1c20',
		'color-border': '#42464f',
		'color-border-strong': '#545964',
		'color-text-muted': '#6d717a',
		'color-accent': '#5566ee',
	},
};

type Mode = 'light' | 'dark';
type ThemeJson = { common?: Record<string, string>; light?: Record<string, string>; dark?: Record<string, string> };

const readText = (p: string) => readFileSync(p, 'utf8');
const defaultThemeJson = (): ThemeJson => JSON.parse(readText(DEFAULT_THEME_JSON)) as ThemeJson;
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

/** theme.css の 4 つの節(ライトの :root・ダーク 2 つ・印刷)の宣言。`resolved` はライトの :root の上に重ねたもの。 */
function cssSections(): { name: string; mode: Mode; own: Record<string, string>; resolved: Record<string, string> }[] {
	const blocks = parseBlocks(readText(THEME_CSS));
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
	return [
		{ name: 'light (:root)', mode: 'light', own: base, resolved: base },
		{ name: 'dark (:root[data-theme="dark"])', mode: 'dark', own: propsOf(dark.body), resolved: { ...base, ...propsOf(dark.body) } },
		{ name: 'dark (System: prefers-color-scheme)', mode: 'dark', own: propsOf(sys.body), resolved: { ...base, ...propsOf(sys.body) } },
		{ name: 'print (@media print)', mode: 'light', own: propsOf(print.body), resolved: { ...base, ...propsOf(print.body) } },
	];
}

// ---------------------------------------------------------------------------
// colours
// ---------------------------------------------------------------------------

function rgbOf(value: string): [number, number, number] {
	const v = value.trim().toLowerCase();
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
	if (!hex) throw new Error(`not an opaque #hex colour: ${value}`);
	const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
	return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function luminance(value: string): number {
	const ch = (c: number) => {
		const x = c / 255;
		return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
	};
	const [r, g, b] = rgbOf(value);
	return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

// ---------------------------------------------------------------------------
// AC-119-1 — the token
// ---------------------------------------------------------------------------

describe('AC-119-1(契約1・8): --color-tab-strip は themes/default.json の light と dark にある', () => {
	test('鍵は light と dark にあり、common には無い(ほかの色のトークンと同じ置き方)', () => {
		const theme = defaultThemeJson();
		expect(KEY in (theme.light ?? {}), 'in light').toBe(true);
		expect(KEY in (theme.dark ?? {}), 'in dark').toBe(true);
		expect(KEY in (theme.common ?? {}), 'in common').toBe(false);
	});

	for (const mode of ['light', 'dark'] as const) {
		test(`${mode}: 値は契約1 の ${WANT[mode]}`, () => {
			expect(normalizeValue(defaultThemeJson()[mode]?.[KEY] ?? '(missing)')).toBe(normalizeValue(WANT[mode]));
		});
	}
});

describe('AC-119-1(契約8): 生成物 theme.css のすべての節に、正本と同じ値で出る(明るい・暗い・OS に合わせる・印刷)', () => {
	for (const s of cssSections()) {
		test(`${s.name}: ${TOKEN} が ${s.mode} の値(${WANT[s.mode]})で宣言されている`, () => {
			const want = defaultThemeJson()[s.mode]?.[KEY];
			const got = s.own[TOKEN];
			expect(got, `${TOKEN} in ${s.name}`).toBeDefined();
			expect(normalizeValue(got ?? ''), 'the same value as themes/default.json').toBe(normalizeValue(want ?? '(missing in json)'));
			expect(normalizeValue(got ?? ''), 'the value of 契約1').toBe(normalizeValue(WANT[s.mode]));
		});
	}

	test('buildThemeCss(themes/default.json) が theme.css と一致する(生成物と正本の乖離なし。乖離したら pnpm theme:css)', async () => {
		const mod = (await import(/* @vite-ignore */ pathToFileURL(BUILD_SCRIPT).href)) as { buildThemeCss?: (theme: unknown) => string };
		expect(typeof mod.buildThemeCss).toBe('function');
		expect(mod.buildThemeCss!(defaultThemeJson())).toBe(readText(THEME_CSS));
	});
});

// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091): 前は「どのテーマでも本文の面より暗い」。
// 今は明るいテーマ(と印刷)で本文の面より暗く、暗いテーマ(手動・OS に合わせる)で本文の面より明るい。
describe('AC-119-1(契約1・Issue #1091 の 1): どのテーマでも、帯の色は本文の面(--color-bg-surface)と違い、明るいテーマでは暗く・暗いテーマでは明るい', () => {
	for (const s of cssSections()) {
		const lighter = s.mode === 'dark';
		test(`${s.name}: ${TOKEN} ≠ --color-bg-surface で、相対輝度が${lighter ? '大きい(本文より明るい)' : '小さい(本文より暗い)'}`, () => {
			const strip = s.resolved[TOKEN];
			const surface = s.resolved['--color-bg-surface'];
			expect(strip, TOKEN).toBeDefined();
			expect(surface, '--color-bg-surface').toBeDefined();
			expect(rgbOf(strip!).join(','), `${s.name}: strip ${strip} vs surface ${surface}`).not.toBe(rgbOf(surface!).join(','));
			if (lighter) expect(luminance(strip!), `${s.name}: strip ${strip} is lighter than the surface ${surface}`).toBeGreaterThan(luminance(surface!));
			else expect(luminance(strip!), `${s.name}: strip ${strip} is darker than the surface ${surface}`).toBeLessThan(luminance(surface!));
		});
	}
});

// ---------------------------------------------------------------------------
// Issue #1091 の 2・3・4 — the line, the tint and the dim tokens
// ---------------------------------------------------------------------------

describe('Issue #1091 の 2・3・4: 境目の線・帯の青み・濃さのトークンは themes/default.json の light と dark にある(Issue #1091 の値)', () => {
	for (const [key, want] of Object.entries(PANE_WANT)) {
		test(`${key}: 鍵は light と dark にあり、common には無い`, () => {
			const theme = defaultThemeJson();
			expect(key in (theme.light ?? {}), 'in light').toBe(true);
			expect(key in (theme.dark ?? {}), 'in dark').toBe(true);
			expect(key in (theme.common ?? {}), 'in common').toBe(false);
		});
		for (const mode of ['light', 'dark'] as const) {
			test(`${key} ${mode}: 値は ${want[mode]}`, () => {
				expect(normalizeValue(String(defaultThemeJson()[mode]?.[key] ?? '(missing)'))).toBe(normalizeValue(want[mode]));
			});
		}
	}
});

describe('Issue #1091 の 2・3・4(契約8): 生成物 theme.css のすべての節に、正本と同じ値で出る(明るい・暗い・OS に合わせる・印刷)', () => {
	for (const s of cssSections()) {
		for (const [key, want] of Object.entries(PANE_WANT)) {
			test(`${s.name}: --${key} が ${s.mode} の値(${want[s.mode]})で宣言されている`, () => {
				const got = s.own[`--${key}`];
				expect(got, `--${key} in ${s.name}`).toBeDefined();
				expect(normalizeValue(got ?? ''), 'the same value as themes/default.json').toBe(normalizeValue(String(defaultThemeJson()[s.mode]?.[key] ?? '(missing in json)')));
				expect(normalizeValue(got ?? ''), 'the value of Issue #1091').toBe(normalizeValue(want[s.mode]));
			});
		}
	}
});

describe('Issue #1091 の 2: 境目の線は、明るいテーマでは今の --color-border-strong のまま・暗いテーマでは一段明るい', () => {
	for (const s of cssSections()) {
		test(`${s.name}: --color-pane-border ${s.mode === 'dark' ? 'は --color-border-strong より明るい' : '= --color-border-strong'}`, () => {
			const pane = s.resolved['--color-pane-border'];
			const strong = s.resolved['--color-border-strong'];
			expect(pane, '--color-pane-border').toBeDefined();
			expect(strong, '--color-border-strong').toBeDefined();
			if (s.mode === 'dark') expect(luminance(pane!), `${s.name}: ${pane} is lighter than ${strong}`).toBeGreaterThan(luminance(strong!));
			else expect(rgbOf(pane!).join(','), `${s.name}: ${pane} vs ${strong}`).toBe(rgbOf(strong!).join(','));
		});
	}
});

describe('AC-119-1(契約1〜5): 使うほかのトークンの値は変えない', () => {
	for (const mode of ['light', 'dark'] as const) {
		test(`themes/default.json ${mode}: bg-base・bg-surface・border・border-strong・text-muted・accent は今の値のまま`, () => {
			const values = defaultThemeJson()[mode] ?? {};
			const changed = Object.entries(UNCHANGED[mode])
				.filter(([k, v]) => normalizeValue(values[k] ?? '') !== normalizeValue(v))
				.map(([k, v]) => `${k}: ${values[k] ?? '(missing)'} (was ${v})`);
			expect(changed).toEqual([]);
		});
	}
});

// ---------------------------------------------------------------------------
// AC-119-7・契約6 — the scope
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

describe('AC-119-7(契約6): 帯の色を使うのは Main Area のタブの帯だけ・サイドバーとの境目は今のまま', () => {
	test('製品のソース(テスト・生成物の theme.css・注釈を除く)で color-tab-strip を書くのは TabStrip.svelte と MainArea.svelte だけ(少なくとも 1 つ)', () => {
		const users = sourceFiles(SRC)
			.filter((f) => f !== THEME_CSS)
			.filter((f) => withoutComments(readText(f)).includes(KEY))
			.map((f) => relative(REPO_ROOT, f))
			.sort();
		expect(users.length, 'the tab strip uses the new token').toBeGreaterThan(0);
		expect(users.filter((f) => !['src/components/layout/MainArea.svelte', 'src/components/layout/TabStrip.svelte'].includes(f))).toEqual([]);
	});

	test('製品のソースで Issue #1091 の 3 つのトークンを書くのは Main Area の部品(TabStrip・MainArea)と Web のタブ(WebTabView・src/lib/web-tab/)だけ(どれも少なくとも 1 つ)', () => {
		const allowed = (f: string) =>
			['src/components/layout/MainArea.svelte', 'src/components/layout/TabStrip.svelte', 'src/components/WebTabView.svelte'].includes(f) ||
			f.startsWith('src/lib/web-tab/');
		for (const key of Object.keys(PANE_WANT)) {
			const users = sourceFiles(SRC)
				.filter((f) => f !== THEME_CSS)
				.filter((f) => withoutComments(readText(f)).includes(key))
				.map((f) => relative(REPO_ROOT, f))
				.sort();
			expect(users.length, `${key} is used`).toBeGreaterThan(0);
			expect(users.filter((f) => !allowed(f)), `${key}: used outside the Main Area and the Web tab`).toEqual([]);
		}
	});

	test('SideDivider.svelte: ポインタを載せた・掴んでいる間の地は今のまま var(--color-border)・--color-border-strong と --color-tab-strip を使わない', () => {
		// 行頭の <style> だけ(頭の注釈にも「<style>」の字がある)
		const css = withoutComments(readText(SIDE_DIVIDER).match(/^<style[^>]*>([\s\S]*?)^<\/style>/m)?.[1] ?? '');
		expect(css.length, 'SideDivider.svelte has a <style>').toBeGreaterThan(0);
		const hover = /\.side-divider:hover\s*,\s*\.side-divider\.dragging\s*\{([^}]*)\}/.exec(css);
		expect(hover, 'the hover / dragging rule of the side divider').not.toBeNull();
		expect(hover![1].replace(/\s+/g, '')).toContain('background-color:var(--color-border);');
		expect(css).not.toContain('--color-border-strong');
		expect(css).not.toContain(TOKEN);
		// Issue #1091(範囲は要件119 契約6 のまま): サイドバーとの境目は新しい線の色も使わない
		expect(css).not.toContain('--color-pane-border');
	});
});

// ---------------------------------------------------------------------------
// AC-119-8 — no hard-coded colour (AC-56-3)
// ---------------------------------------------------------------------------

const NAMED_COLORS = new Set([
	'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black',
	'blanchedalmond', 'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse',
	'chocolate', 'coral', 'cornflowerblue', 'cornsilk', 'crimson', 'cyan', 'darkblue',
	'darkcyan', 'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki',
	'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon',
	'darkseagreen', 'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise',
	'darkviolet', 'deeppink', 'deepskyblue', 'dimgray', 'dimgrey', 'dodgerblue', 'firebrick',
	'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro', 'ghostwhite', 'gold', 'goldenrod',
	'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred', 'indigo',
	'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue',
	'lightcoral', 'lightcyan', 'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey',
	'lightpink', 'lightsalmon', 'lightseagreen', 'lightskyblue', 'lightslategray',
	'lightslategrey', 'lightsteelblue', 'lightyellow', 'lime', 'limegreen', 'linen',
	'magenta', 'maroon', 'mediumaquamarine', 'mediumblue', 'mediumorchid', 'mediumpurple',
	'mediumseagreen', 'mediumslateblue', 'mediumspringgreen', 'mediumturquoise',
	'mediumvioletred', 'midnightblue', 'mintcream', 'mistyrose', 'moccasin', 'navajowhite',
	'navy', 'oldlace', 'olive', 'olivedrab', 'orange', 'orangered', 'orchid',
	'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip',
	'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple', 'red',
	'rosybrown', 'royalblue', 'saddlebrown', 'salmon', 'sandybrown', 'seagreen', 'seashell',
	'sienna', 'silver', 'skyblue', 'slateblue', 'slategray', 'slategrey', 'snow',
	'springgreen', 'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet',
	'wheat', 'white', 'whitesmoke', 'yellow', 'yellowgreen',
]);
const COLOR_FUNCTION_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\s*\(/i;
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/;

/** `<style>` の規則(セレクタと宣言)。@media の中も辿る。 */
function styleRules(css: string): { selector: string; decls: { prop: string; value: string }[] }[] {
	const out: { selector: string; decls: { prop: string; value: string }[] }[] = [];
	for (const b of parseBlocks(css)) {
		if (b.children !== null) {
			out.push(...b.children.filter((c) => c.children === null).map((c) => ({ selector: c.prelude, decls: declsOf(c.body) })));
		} else {
			out.push({ selector: b.prelude, decls: declsOf(b.body) });
		}
	}
	return out;
}

function declsOf(body: string): { prop: string; value: string }[] {
	return body
		.split(';')
		.map((part) => {
			const at = part.indexOf(':');
			return at < 0 ? null : { prop: part.slice(0, at).trim().toLowerCase(), value: part.slice(at + 1).trim() };
		})
		.filter((d): d is { prop: string; value: string } => d !== null && d.prop.length > 0);
}

const isColorLiteral = (value: string) =>
	HEX_RE.test(value) || COLOR_FUNCTION_RE.test(value) || value.split(/[\s,()/'"]+/).some((t) => NAMED_COLORS.has(t.toLowerCase()));

/** 部品の `<style>` の外(script とマークアップ)。注釈は先に除く(頭の注釈にも「<style>」の字があるため)。 */
function outsideStyle(src: string): string {
	return withoutComments(src).replace(/^<style[^>]*>[\s\S]*?^<\/style>/m, ' ');
}

describe('AC-119-8(契約8・AC-56-3): TabStrip.svelte と MainArea.svelte に色のリテラルが無い(色はトークンだけ)', () => {
	for (const [file, exclude] of [
		[TABSTRIP, null],
		[MAINAREA, /^\.drop-indicator(\.line)?$/],
	] as const) {
		const name = relative(REPO_ROOT, file);
		test(`${name}: <style> の宣言値に #hex / 色関数 / 名前色が無い${exclude ? '(落とす先の印 .drop-indicator は除く=契約7 で変えないもの)' : ''}`, () => {
			const css = withoutComments(readText(file).match(/^<style[^>]*>([\s\S]*?)^<\/style>/m)?.[1] ?? '');
			expect(css.length, `${name} has a <style>`).toBeGreaterThan(0);
			const offenders = styleRules(css)
				.filter((r) => !(exclude && r.selector.split(',').every((s) => exclude.test(s.trim()))))
				.flatMap((r) => r.decls.filter((d) => isColorLiteral(d.value)).map((d) => `${r.selector} { ${d.prop}: ${d.value} }`));
			expect(offenders).toEqual([]);
		});

		test(`${name}: <script> とマークアップ(style 属性など)に #hex / 色関数が無い`, () => {
			const rest = outsideStyle(readText(file));
			expect(rest.match(new RegExp(HEX_RE.source, 'g')), '#hex').toBeNull();
			expect(COLOR_FUNCTION_RE.test(rest), 'a colour function').toBe(false);
		});
	}
});
