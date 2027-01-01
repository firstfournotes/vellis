/**
 * 要件134 契約2・3・4・5(AC-134-4・5)— Background のセッションのタブの色。unit プロジェクト・JSDOM。
 *
 * ## 判定の仕方
 * TabStrip.issue969-colors.test.ts と同じく、`<style>` の規則から勝者を自分で選び(JSDOM の getComputedStyle はカスケードを解かない)、
 * theme.css の値で解く。見える地は、帯の地 → 帯の重ね(background-image)→ タブの地 → タブの重ね の順に合成して 1 色にする。
 * 重ねは 1 色の `linear-gradient(var(--x), var(--x))`(いまの `.tab-strip.focused` と同じ書き方)として読む。
 *
 * ## 実装への契約(test-writer の推奨)
 * - Background のタブは `.tab.background`(選んだタブは `.tab.background.active`)
 * - 選んでいないタブ= 今の地(帯・ポインタの重ね色)の上に `--color-background-tab`、文字は `--color-background-tab-text`
 * - 選んだタブ= 今の地(本文の面)の上に `--color-background-tab-active`、文字は今のまま(primary・dimmed では secondary)
 * - 印と行の文字は `--color-background-session`(`BackgroundMark.svelte`)
 * - トークンの値は起案のモック(background-tabs.html 案1)が元。値そのものは固定せず、下の条件で判定する。モックの選んでいないタブの
 *   文字(ダーク #cbc6d6)は、フォーカス中の帯でポインタを載せると 4.24:1 で足りない
 *
 * - 補足の文字(`.tab-hint`。同じ名前のタブが並んだときなど)も契約5 の「文字」。Background のタブの中だけ 4.5:1 以上にする(レビューの
 *   指摘2)。ふつうのタブの補足は今の `--color-text-muted` のまま
 *
 * 実装の前に赤になる理由: `.tab.background` の規則とトークンが無い(Background でないタブと同じ色になる)。補足の文字= 色が
 * `--color-text-muted` のまま(1.45〜2.88:1)。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HOVER = '__hover';

interface Rule {
	selector: string;
	decls: Array<{ prop: string; value: string }>;
	media: string | null;
	weight: [number, number, number];
}
type Rgb = [number, number, number];

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** 詳細度 (id, class+属性+擬似クラス, 要素名)。`:not(X)` は X の中身で数える。 */
function weightOf(selector: string): [number, number, number] {
	const s = selector.replace(/:not\(([^)]*)\)/g, ' $1').replace(/::[a-z-]+/g, '');
	const count = (re: RegExp) => (s.match(re) ?? []).length;
	return [count(/#[\w-]+/g), count(/\.[\w-]+/g) + count(/\[[^\]]*\]/g) + count(/:[a-z-]+/g), count(/(^|[\s>+~(])[a-zA-Z][\w-]*/g)];
}

/** 括弧の外の `sep` で分ける。 */
function splitTop(text: string, sep: string): string[] {
	const out = [''];
	let depth = 0;
	for (const c of text) {
		if (c === '(') depth++;
		if (c === ')') depth--;
		if (c === sep && depth === 0) out.push('');
		else out[out.length - 1] += c;
	}
	return out.map((part) => part.trim()).filter(Boolean);
}

function parseCss(text: string, media: string | null = null): Rule[] {
	const rules: Rule[] = [];
	let i = 0;
	for (let open = text.indexOf('{', i); open >= 0; open = text.indexOf('{', i)) {
		const prelude = text.slice(i, open).trim();
		let depth = 1;
		let j = open + 1;
		for (; j < text.length && depth > 0; j++) depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0;
		const body = text.slice(open + 1, j - 1);
		if (prelude.startsWith('@media')) rules.push(...parseCss(body, prelude));
		else if (!prelude.startsWith('@')) {
			const decls = splitTop(body, ';').map((part) => {
				const at = part.indexOf(':');
				return { prop: part.slice(0, at).trim().toLowerCase(), value: part.slice(at + 1).trim().replace(/\s+/g, ' ') };
			});
			for (const raw of splitTop(prelude, ',')) {
				const selector = raw.replace(/:hover/g, `.${HOVER}`);
				rules.push({ selector, decls, media, weight: weightOf(selector) });
			}
		}
		i = j;
	}
	return rules;
}

const source = readFileSync(resolve(__dirname, 'TabStrip.svelte'), 'utf-8').match(/^<style[^>]*>([\s\S]*?)^<\/style>/m)![1];
const RULES = parseCss(stripComments(source)).filter((r) => r.media === null || !/\bprint\b/.test(r.media));

/** 要素に当たる規則のうち、props のどれかを持つものの勝者の宣言。 */
function winner(el: Element, props: string[]): { prop: string; value: string } | null {
	let best: { rule: Rule; decl: { prop: string; value: string } } | null = null;
	for (const rule of RULES) {
		const decl = rule.decls.filter((d) => props.includes(d.prop)).at(-1);
		if (!decl || /::|:focus/.test(rule.selector) || !el.matches(rule.selector)) continue;
		const order = best ? rule.weight.map((w, k) => w - best!.rule.weight[k]).find((d) => d !== 0) ?? 0 : 0;
		if (!best || order >= 0) best = { rule, decl };
	}
	expect(best?.decl.value ?? '', 'no !important in the tab colours').not.toContain('!important');
	return best?.decl ?? null;
}

type Mode = 'light' | 'dark' | 'system-dark';
const MODES = ['light', 'dark', 'system-dark'] as const;
const THEME = parseCss(stripComments(readFileSync(resolve(__dirname, '../../styles/theme.css'), 'utf-8')));
const varsOf = (pick: (r: Rule) => boolean) =>
	Object.fromEntries(THEME.filter(pick).flatMap((r) => r.decls.filter((d) => d.prop.startsWith('--')).map((d) => [d.prop, d.value])));
const LIGHT = varsOf((r) => r.media === null && r.selector === ':root');
const VARS: Record<Mode, Record<string, string>> = {
	light: LIGHT,
	dark: { ...LIGHT, ...varsOf((r) => r.media === null && r.selector === ':root[data-theme="dark"]') },
	'system-dark': {
		...LIGHT,
		...varsOf((r) => /prefers-color-scheme:\s*dark/.test(r.media ?? '') && r.selector === ':root:not([data-theme="light"])'),
	},
};

function resolveVar(value: string, mode: Mode): string {
	const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value.trim());
	if (!m) return value.trim();
	const next = VARS[mode][m[1]];
	expect(next, `${m[1]} is defined in theme.css (${mode})`).toBeDefined();
	return resolveVar(next, mode);
}

function rgba(color: string): [number, number, number, number] {
	const hex = /^#([0-9a-f]{6})$/i.exec(color);
	if (hex) return [0, 2, 4].map((k) => parseInt(hex[1].slice(k, k + 2), 16)).concat(1) as [number, number, number, number];
	const fn = /^rgba?\(([^)]+)\)$/i.exec(color);
	if (!fn) throw new Error(`not a colour literal: ${color}`);
	const p = fn[1].split(/[,\s/]+/).filter(Boolean).map(Number);
	return [p[0], p[1], p[2], p[3] ?? 1];
}

const over = (top: string, base: Rgb): Rgb => {
	const [r, g, b, a] = rgba(top);
	return [r, g, b].map((c, k) => c * a + base[k] * (1 - a)) as Rgb;
};

/** 要素の塗り(下から: 地の色・重ね)。トークンの名前のまま。 */
function paintsOf(el: Element): string[] {
	const color = winner(el, ['background-color', 'background']);
	const image = winner(el, ['background-image', 'background']);
	const out: string[] = [];
	const isPaint = (v: string) => !/^(none|transparent|initial|unset)$/i.test(v);
	if (color) out.push(...splitTop(color.value, ',').filter((v) => !v.includes('gradient(') && isPaint(v)));
	if (image) {
		const layers = splitTop(image.value, ',').filter((v) => v.includes('gradient('));
		for (const layer of layers.reverse()) {
			const stops = [...new Set(splitTop(layer.slice(layer.indexOf('(') + 1, -1), ','))];
			expect(stops.length, `a flat tint is one colour: ${layer}`).toBe(1);
			out.push(stops[0]);
		}
	}
	return out;
}

const groundOf = (strip: Element, tab: Element, mode: Mode): Rgb =>
	[...paintsOf(strip), ...paintsOf(tab)].reduce((base, paint) => over(resolveVar(paint, mode), base), [255, 255, 255] as Rgb);

/** 見出し(か、補足など `part`)の文字の色(継承を上へ辿る)。 */
function textColorOf(tab: Element, part = '.tab-title'): string {
	for (let el: Element | null = tab.querySelector(part); el; el = el.parentElement) {
		const w = winner(el, ['color']);
		if (w && w.value !== 'inherit') return w.value;
	}
	throw new Error('no text colour');
}

const luminance = (c: Rgb) => {
	const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
};
const distance = (a: Rgb, b: Rgb) => Math.hypot(...a.map((v, k) => v - b[k]));

type StripState = '' | 'focused' | 'dimmed';
const STRIPS: StripState[] = ['', 'focused', 'dimmed'];

function tabIn(state: StripState, o: { background?: boolean; active?: boolean; hover?: boolean }) {
	const strip = document.createElement('div');
	strip.className = `tab-strip ${state}`.trim();
	const classes = ['tab', o.active && 'active', o.background && 'background', o.hover && HOVER].filter(Boolean).join(' ');
	strip.innerHTML = `<div class="${classes}"><span class="tab-label"><span class="tab-title">dev</span><span class="tab-hint">docs</span></span></div>`;
	document.body.append(strip);
	return { strip, tab: strip.firstElementChild! };
}
const ground = (state: StripState, o: Parameters<typeof tabIn>[1], mode: Mode) => {
	const { strip, tab } = tabIn(state, o);
	return groundOf(strip, tab, mode);
};

afterEach(() => document.body.replaceChildren());

describe.each(MODES)('要件134 AC-134-4(%s): 地の色', (mode) => {
	it.each(STRIPS)('帯「%s」: 選んでいないタブと選んだタブで違い、どちらも Background でないタブの地と違う', (state) => {
		const idle = ground(state, { background: true }, mode);
		const front = ground(state, { background: true, active: true }, mode);
		expect(distance(idle, front)).toBeGreaterThan(6);
		expect(distance(idle, ground(state, {}, mode)), 'unselected: background vs plain').toBeGreaterThan(6);
		expect(distance(front, ground(state, { active: true }, mode)), 'selected: background vs plain').toBeGreaterThan(6);
	});

	it('選んでいないタブは濃く、選んだタブは薄い紫(半透明の重ね色)', () => {
		const idle = rgba(resolveVar('var(--color-background-tab)', mode));
		const front = rgba(resolveVar('var(--color-background-tab-active)', mode));
		expect(paintsOf(tabIn('', { background: true }).tab)).toContain('var(--color-background-tab)');
		expect(paintsOf(tabIn('', { background: true, active: true }).tab)).toEqual(['var(--color-bg-surface)', 'var(--color-background-tab-active)']);
		expect(idle[3]).toBeGreaterThan(front[3]);
		expect(front[3]).toBeGreaterThan(0);
		expect(idle[3], 'translucent: the strip’s focus tint shows through').toBeLessThan(1);
		for (const [r, g, b] of [idle, front, rgba(resolveVar('var(--color-background-session)', mode))]) {
			expect(r, 'purple').toBeGreaterThan(g);
			expect(b, 'purple').toBeGreaterThan(r);
		}
	});

	it('ポインタを載せた選んでいないタブは、今の重ね色を足した地になる', () => {
		const paints = paintsOf(tabIn('', { background: true, hover: true }).tab);
		expect([...paints].sort()).toEqual(['var(--color-background-tab)', 'var(--color-bg-hover)']);
		expect(distance(ground('', { background: true, hover: true }, mode), ground('', { background: true }, mode))).toBeGreaterThan(1);
	});

	it('フォーカス中の帯の青みは、選んでいない Background のタブの下にも見える', () => {
		expect(distance(ground('focused', { background: true }, mode), ground('', { background: true }, mode))).toBeGreaterThan(3);
	});
});

describe('要件134 AC-134-4: ほかの印と、ほかのタブの色は変えない', () => {
	it('フォーカスの線(青・薄い灰)と右の境目の線は、Background のタブでも同じ', () => {
		for (const state of STRIPS) {
			for (const active of [true, false]) {
				const plain = tabIn(state, { active }).tab;
				const purple = tabIn(state, { active, background: true }).tab;
				for (const prop of ['box-shadow', 'border-right']) expect(winner(purple, [prop]), `${state} ${active} ${prop}`).toEqual(winner(plain, [prop]));
			}
		}
		expect(winner(tabIn('focused', { active: true, background: true }).tab, ['box-shadow'])?.value).toContain('var(--color-accent)');
		expect(winner(tabIn('dimmed', { active: true, background: true }).tab, ['box-shadow'])?.value).toContain('var(--color-text-muted)');
	});

	it('選んだタブの文字は今のまま(primary・フォーカスしていないグループでは secondary)', () => {
		for (const state of STRIPS)
			expect(textColorOf(tabIn(state, { active: true, background: true }).tab), state).toBe(textColorOf(tabIn(state, { active: true }).tab));
	});

	it('Background でないタブの塗りと文字は今のまま', () => {
		expect(paintsOf(tabIn('focused', {}).tab)).toEqual([]);
		expect(paintsOf(tabIn('', { hover: true }).tab)).toEqual(['var(--color-bg-hover)']);
		expect(paintsOf(tabIn('', { active: true, hover: true }).tab)).toEqual(['var(--color-bg-surface)']);
		expect(textColorOf(tabIn('', {}).tab)).toBe('var(--color-text-secondary)');
		expect(textColorOf(tabIn('', { active: true }).tab)).toBe('var(--color-text-primary)');
	});

	it('Background でないタブの補足の文字は今のまま(薄い字)', () => {
		for (const state of STRIPS)
			for (const active of [false, true])
				for (const hover of [false, true])
					expect(textColorOf(tabIn(state, { active, hover }).tab, '.tab-hint'), `${state} ${active} ${hover}`).toBe('var(--color-text-muted)');
	});
});

describe.each(MODES)('要件134 AC-134-5(%s): 文字 4.5:1 以上・印 3:1 以上', (mode) => {
	const cases = STRIPS.flatMap((state) => [false, true].flatMap((active) => [false, true].map((hover) => ({ state, active, hover }))));

	it.each(cases)('帯「$state」選んだ=$active ポインタ=$hover', ({ state, active, hover }) => {
		const { strip, tab } = tabIn(state, { background: true, active, hover });
		const base = groundOf(strip, tab, mode);
		const text = contrast(over(resolveVar(textColorOf(tab), mode), base), base);
		const mark = contrast(over(resolveVar('var(--color-background-session)', mode), base), base);
		expect(text, `text ${text.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
		expect(mark, `mark ${mark.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
	});

	it.each(cases)('補足の文字: 帯「$state」選んだ=$active ポインタ=$hover', ({ state, active, hover }) => {
		const { strip, tab } = tabIn(state, { background: true, active, hover });
		const base = groundOf(strip, tab, mode);
		const hint = contrast(over(resolveVar(textColorOf(tab, '.tab-hint'), mode), base), base);
		expect(hint, `hint ${hint.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
	});

	it('行の `Background` の文字(紫)は、行の地(base・surface・raised)と、ポインタの重ね色・選んだ行の色の上で 4.5:1 以上', () => {
		for (const ground of ['--color-bg-base', '--color-bg-surface', '--color-bg-raised'])
			for (const tint of [null, '--color-bg-hover', '--color-bg-active']) {
				const plain = over(resolveVar(`var(${ground})`, mode), [255, 255, 255]);
				const base = tint ? over(resolveVar(`var(${tint})`, mode), plain) : plain;
				const ratio = contrast(over(resolveVar('var(--color-background-session)', mode), base), base);
				expect(ratio, `${ground} + ${tint}: ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
			}
	});
});
