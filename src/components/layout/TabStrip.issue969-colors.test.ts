/**
 * Issue #969(2026-12-08 由谷の決定)— タブの色: 選んでいるタブ=本文の地の色(ライトでは白)・選んでいないタブ=一段濃い色
 * (ライトではグレー)。ライトでもダークでも。選んだタブが本文とつながって見える。左右に分けたグループのタブも同じ規則
 * (タブのリストは MainArea が全グループで使う TabStrip だけ=この部品を縛れば全部のリストを縛る)。unit プロジェクト・JSDOM。
 *
 * ## 判定の仕方(`<style>` のカスケードの手計算=TabStrip.dirty-dot.test.ts と同じ理由)
 * JSDOM の `getComputedStyle` は `<style>` のカスケードを解かないので、TabStrip.svelte と Viewer.svelte の `<style>` から規則を拾い、
 * 勝者を自分で選ぶ: `!important` > 詳細度(id / class+属性+擬似クラス / 要素名。`:not(X)` は X の分だけ数える)> 後に書かれた規則。
 * `@media print` の中の規則は画面の判定から外す(ほかの `@media` の中の規則は当たるものとして数える)。当たるかどうかは、
 * TabStrip のマークアップの形(`.tab-strip(.focused) > .tab(.active)`)・Viewer の本文の器(`article.viewer`)を JSDOM に組んで
 * `element.matches(selector)` で見る。`:hover` は class `__hover` に置き換え、ポインタを載せたタブにだけ付ける。
 * 地の値は `background-color` と `background`(後に書いたほう)。トークンの値は src/styles/theme.css から解く:
 * ライト=`:root`・ダーク=`:root[data-theme="dark"]`・OS に従うダーク=`@media (prefers-color-scheme: dark)` の
 * `:root:not([data-theme="light"])`(いずれもライトの値の上に重ねる。`var(--x)` の別名は辿る)。
 *
 * ## 縛るもの
 * - C1 選んだタブ(`.tab.active`)の地の勝者 = `var(--color-bg-surface)`
 * - C2 リスト(`.tab-strip`)の地の勝者 = `var(--color-tab-strip)`(要件119 契約1 で改めた。もとは `var(--color-bg-base)`)
 * - C3 選んでいないタブの見える地(`.tab` が塗るならその値・塗らないならリストの地)= `var(--color-tab-strip)`。`.tab` 自体が塗るなら
 *      その値は `var(--color-tab-strip)`(surface にならない)(要件119 契約1 で改めた。もとは `var(--color-bg-base)`)
 * - C4 選んだタブの地のトークン = 本文の面(Viewer.svelte の `.viewer` の地)のトークン
 * - C5 theme.css のライト・ダーク・OS に従うダークのそれぞれで、解いた値が 選んだタブ = 本文の面・選んだタブ ≠ 選んでいないタブ・
 *      ライトでは選んでいないタブのほうが暗い(相対輝度が小さい=「一段濃い色」)・ダークでは明るい(Issue #1091 で改めた)
 * - C6 選んだタブにポインタを載せても地は選んだタブの色のまま(`.tab:hover` が `.tab.active` に勝たない)
 * - C7 守り: 区切りの罫線(`.tab-strip` の border-bottom・`.tab` の border-right が `var(--color-pane-border)`(Issue #1091 で改めた。
 *      要件119 では `var(--color-border-strong)`)。選んだタブ・
 *      選んでいないタブとも)・リストの下端にアクセント色の box-shadow が無い(フォーカス中のリストでも)
 *      (要件119 契約2・4 で改めた。もとは「フォーカスの下線= `.tab-strip.focused` の inset の `var(--color-accent)`」と罫線 `var(--color-border)`。
 *      フォーカスの印は表のタブの上端の線に移った= MainArea.req119-pane-borders.wiring.test.ts が見る)
 * - C8 守り: TabStrip の `<style>` が使うトークンは theme.css の `:root` に全部ある(使うトークンは theme.css に定義してから使う。
 *      要件119 で `--color-tab-strip` を足したので題を改めた=期待を変えない整理)
 * - C9 守り: 選んでいないタブにポインタを載せた色が残る。(a) `.tab.__hover`(active なし)の地の勝者 = `var(--color-bg-hover)`
 *      (b) ライト・ダーク・OS に従うダークのそれぞれで、hover の色(rgba の半透明)をリストの地(base)の上にアルファで
 *      重ねた色が base と違う(載せても見た目が変わらない色にしない)。reviewer の指摘(`.tab:hover` を消しても全部緑だった)で足した
 *
 * ## 実装前の記録(実装前のコード: `.tab-strip` = surface・`.tab.active` = base・`.tab` は塗らない。実装後の今は C1〜C8 とも緑の見込み)
 * - 赤(理由=未実装。値が逆): C1・C2・C3(選んでいないタブの見える地が surface)・C4(base ≠ surface)・C5 の「選んだタブ = 本文の面」
 *   (ライト #f1f2f4 ≠ #ffffff・ダーク #101114 ≠ #1b1c20)と「選んでいないタブのほうが暗い」(今は逆)・C6 の「= surface」
 * - 緑(守り): C3 の「`.tab` 自体は surface を塗らない」・C5 の「選んだタブ ≠ 選んでいないタブ」・C6 の「hover でも hover なしの
 *   選んだタブと同じ地」(今も `.tab.active` が後に書かれて勝つ)・C7・C8
 *
 * ## 要件119 で改めたもの(test-writer 2026-12-20・区分= 仕様の変更に合わせる変更。根拠= docs/requirements/req-119.md 契約1・2・4)
 * - C2・C3: リストの地・選んでいないタブの見える地 `var(--color-bg-base)` → `var(--color-tab-strip)`
 * - C7: フォーカスの下線(inset のアクセント色)があること → リストの下端にアクセント色の box-shadow が無いこと。罫線 `var(--color-border)` →
 *   `var(--color-border-strong)`
 * - C8: 題だけ(「新しいトークンを足さない」→「theme.css に定義してから使う」。判定は同じ=期待を変えない整理)
 * - C1・C4・C5・C6・C9 は変えない(選んだタブ=本文の面・選んでいないタブのほうが暗い・hover の決まりは要件119 でも同じ)
 *
 * ## 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めたもの(区分= 仕様の変更に合わせる変更。根拠= Issue #1091)
 * - C5「選んでいないタブのほうが一段濃い」: 前はライト・ダーク・OS に従うダークのどれでも、選んでいないタブ(帯の色)のほうが暗い。
 *   今はライトでは暗く、ダークと OS に従うダークでは明るい(Issue #1091 の 1: 暗いテーマの帯 #26282e は本文 #1b1c20 より明るい)。
 *   「選んだタブ = 本文の面」「選んだタブ ≠ 選んでいないタブ」は変えない
 * - C7 の罫線: 前は `var(--color-border-strong)`。今は `var(--color-pane-border)`(Issue #1091 の 2: Main Area のグループの境目の線の
 *   トークン。明るいテーマは今の --color-border-strong と同じ値・暗いテーマは #666b77)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 「左右のパネルのタブ」= MainArea のグループを左右に分けたときの各グループのタブのリスト(どれも TabStrip)。サイドバーは見出しの
 *   積み重ねでタブのリストが無く、`role="tablist"` は TabStrip と DiffView の inline / side-by-side の切り替え(タブではなく
 *   切り替えのボタン)だけ。DiffView は対象外とした
 * - 「本文の面」= Viewer.svelte の `article.viewer` の地(`--color-bg-surface`)。app.css の body も surface
 * - C1 は名指しのトークン(`var(--color-bg-surface)`)で縛る(別名 `--color-bg-primary` などを使っても C5 の値の判定は通るが、
 *   C1・C4 は赤になる=トークンの名前をそろえる)
 * - 既存のテストに TabStrip の地の色を縛るものは無い(TabStrip.wiring / dirty-dot / MainArea.groups は下線のアクセント色と ● / × だけ)
 *   ので、書き換えは無し
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HOVER = '__hover';

// ---------------------------------------------------------------------------
// CSS の規則(入れ子の @media を辿る小さな読み手)
// ---------------------------------------------------------------------------

interface Decl {
	prop: string;
	value: string;
	important: boolean;
}
interface CssRule {
	selector: string;
	decls: Decl[];
	media: string | null;
	specificity: [number, number, number];
	order: number;
}

function stripComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function styleOf(file: string): string {
	const src = readFileSync(file, 'utf-8');
	// 行頭の <style>(TabStrip.svelte の頭の注釈にも「<style>」の字があるので、行頭のタグだけを部品の <style> とみなす)
	const m = src.match(/^<style[^>]*>([\s\S]*?)^<\/style>/m);
	expect(m, `${file} has a <style>`).not.toBeNull();
	return stripComments(m![1]);
}

/** 詳細度 (id, class+属性+擬似クラス, 要素名)。`:not(X)` は X の中身で数える。 */
function specificityOf(selector: string): [number, number, number] {
	const s = selector.replace(/:not\(([^)]*)\)/g, ' $1').replace(/::[a-z-]+/g, '');
	const ids = (s.match(/#[\w-]+/g) ?? []).length;
	const classes = (s.match(/\.[\w-]+/g) ?? []).length + (s.match(/\[[^\]]*\]/g) ?? []).length + (s.match(/:[a-z-]+/g) ?? []).length;
	const types = (s.match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []).length;
	return [ids, classes, types];
}

function parseDecls(body: string): Decl[] {
	const out: Decl[] = [];
	for (const part of body.split(';')) {
		const at = part.indexOf(':');
		if (at < 0) continue;
		const prop = part.slice(0, at).trim().toLowerCase();
		let value = part.slice(at + 1).trim();
		if (!prop) continue;
		const important = /!important\s*$/i.test(value);
		value = value.replace(/!important\s*$/i, '').trim().replace(/\s+/g, ' ');
		out.push({ prop, value, important });
	}
	return out;
}

/** 規則の一覧(セレクタごとに 1 つ)。`@media` の中は media に条件を入れて辿る。`:hover` は `.__hover` に置き換える。 */
function parseCss(css: string): CssRule[] {
	const rules: CssRule[] = [];
	let order = 0;
	function walk(text: string, media: string | null) {
		let i = 0;
		while (i < text.length) {
			const open = text.indexOf('{', i);
			if (open < 0) break;
			const prelude = text.slice(i, open).trim();
			// 対応する閉じかっこ
			let depth = 1;
			let j = open + 1;
			while (j < text.length && depth > 0) {
				if (text[j] === '{') depth++;
				else if (text[j] === '}') depth--;
				j++;
			}
			const body = text.slice(open + 1, j - 1);
			if (prelude.startsWith('@media')) {
				walk(body, prelude);
			} else if (!prelude.startsWith('@')) {
				const decls = parseDecls(body);
				for (const raw of prelude.split(',')) {
					const selector = raw.trim().replace(/:hover/g, `.${HOVER}`);
					if (!selector) continue;
					rules.push({ selector, decls, media, specificity: specificityOf(selector), order: order++ });
				}
			}
			i = j;
		}
	}
	walk(css, null);
	return rules;
}

const onScreen = (r: CssRule) => r.media === null || !/\bprint\b/.test(r.media);

/** その規則の中で props のどれかを最後に書いた宣言。 */
function lastDecl(rule: CssRule, props: string[]): Decl | null {
	let found: Decl | null = null;
	for (const d of rule.decls) if (props.includes(d.prop)) found = d;
	return found;
}

/** 要素に当たる規則のうち props を持つものの勝者(無ければ null)。 */
function winner(rules: CssRule[], el: Element, props: string[]): { value: string; selector: string } | null {
	const hits: { rule: CssRule; decl: Decl }[] = [];
	for (const rule of rules) {
		if (!onScreen(rule)) continue;
		const decl = lastDecl(rule, props);
		if (!decl) continue;
		let ok = false;
		try {
			ok = el.matches(rule.selector);
		} catch {
			ok = false;
		}
		if (ok) hits.push({ rule, decl });
	}
	if (hits.length === 0) return null;
	hits.sort((a, b) => {
		if (a.decl.important !== b.decl.important) return a.decl.important ? 1 : -1;
		for (let k = 0; k < 3; k++) if (a.rule.specificity[k] !== b.rule.specificity[k]) return a.rule.specificity[k] - b.rule.specificity[k];
		return a.rule.order - b.rule.order;
	});
	const top = hits.at(-1)!;
	return { value: top.decl.value, selector: top.rule.selector };
}

const BG = ['background-color', 'background'];

/** 地の値(勝者が無ければ null=塗らない)。`none` / `transparent` も塗らないとみなす。 */
function bgOf(rules: CssRule[], el: Element): string | null {
	const w = winner(rules, el, BG);
	if (!w) return null;
	const v = w.value.toLowerCase();
	if (v === 'none' || v === 'transparent' || v === 'initial' || v === 'unset' || v === 'inherit') return null;
	return w.value;
}

// ---------------------------------------------------------------------------
// TabStrip の DOM・Viewer の本文の器
// ---------------------------------------------------------------------------

function stripOf(o: { focused?: boolean; tabs: { active: boolean; hover?: boolean }[] }): { strip: Element; tabs: Element[] } {
	const strip = document.createElement('div');
	strip.className = ['tab-strip', o.focused && 'focused'].filter(Boolean).join(' ');
	strip.setAttribute('role', 'tablist');
	const tabs = o.tabs.map((t) => {
		const tab = document.createElement('div');
		tab.className = ['tab', t.active && 'active', t.hover && HOVER].filter(Boolean).join(' ');
		tab.setAttribute('role', 'tab');
		const label = document.createElement('span');
		label.className = 'tab-label';
		const title = document.createElement('span');
		title.className = 'tab-title';
		title.textContent = 'a.md';
		label.append(title);
		tab.append(label);
		strip.append(tab);
		return tab;
	});
	const group = document.createElement('div');
	group.className = 'group';
	group.append(strip);
	document.body.append(group);
	return { strip, tabs };
}

function viewerEl(): Element {
	const article = document.createElement('article');
	article.className = 'viewer';
	document.body.append(article);
	return article;
}

// ---------------------------------------------------------------------------
// theme.css のトークン
// ---------------------------------------------------------------------------

type Mode = 'light' | 'dark' | 'system-dark';

function tokensOf(css: string): Record<Mode, Record<string, string>> {
	const rules = parseCss(stripComments(css));
	const varsOf = (pick: (r: CssRule) => boolean): Record<string, string> => {
		const out: Record<string, string> = {};
		for (const r of rules.filter(pick)) for (const d of r.decls) if (d.prop.startsWith('--')) out[d.prop] = d.value;
		return out;
	};
	const light = varsOf((r) => r.media === null && r.selector === ':root');
	const dark = varsOf((r) => r.media === null && r.selector === ':root[data-theme="dark"]');
	const systemDark = varsOf(
		(r) => r.media !== null && /prefers-color-scheme:\s*dark/.test(r.media) && r.selector === ':root:not([data-theme="light"])'
	);
	return { light, dark: { ...light, ...dark }, 'system-dark': { ...light, ...systemDark } };
}

/** `var(--x)` を辿って色の値に(別名も)。 */
function resolveValue(value: string, vars: Record<string, string>, depth = 0): string {
	if (depth > 10) throw new Error(`var() chain too deep at ${value}`);
	const m = value.trim().match(/^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/);
	if (!m) return value.trim();
	const v = vars[m[1]] ?? m[2];
	if (v === undefined) throw new Error(`${m[1]} is not defined in theme.css`);
	return resolveValue(v, vars, depth + 1);
}

function rgbOf(color: string): [number, number, number] {
	const s = color.trim().toLowerCase();
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
	if (hex) {
		const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1];
		return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
	}
	const fn = /^rgba?\(([^)]+)\)$/.exec(s);
	if (fn) {
		const p = fn[1].split(/[,\s/]+/).filter(Boolean).map(Number);
		if ((p[3] ?? 1) < 1) throw new Error(`a translucent ground (${color}) cannot be compared on its own`);
		return [p[0], p[1], p[2]];
	}
	throw new Error(`not a colour literal: ${color}`);
}

function luminance(color: string): number {
	const ch = (c: number) => {
		const x = c / 255;
		return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
	};
	const [r, g, b] = rgbOf(color);
	return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

const sameColor = (a: string, b: string) => rgbOf(a).join(',') === rgbOf(b).join(',');

/** 色の値を [r, g, b, a] に(rgba の半透明も読む。a は 0〜1)。 */
function rgbaOf(color: string): [number, number, number, number] {
	const s = color.trim().toLowerCase();
	const fn = /^rgba?\(([^)]+)\)$/.exec(s);
	if (fn) {
		const p = fn[1].split(/[,\s/]+/).filter(Boolean);
		const alpha = p[3] === undefined ? 1 : p[3].endsWith('%') ? Number(p[3].slice(0, -1)) / 100 : Number(p[3]);
		return [Number(p[0]), Number(p[1]), Number(p[2]), alpha];
	}
	return [...rgbOf(color), 1];
}

/** 半透明の色 top を不透明の色 base の上に重ねた色(アルファの合成: top×a + base×(1−a)。各チャンネルを整数に丸める)。 */
function compositeOver(top: string, base: string): [number, number, number] {
	const [tr, tg, tb, a] = rgbaOf(top);
	const [br, bg, bb] = rgbOf(base);
	const mix = (t: number, b: number) => Math.round(t * a + b * (1 - a));
	return [mix(tr, br), mix(tg, bg), mix(tb, bb)];
}

// ---------------------------------------------------------------------------

const TABSTRIP_RULES = parseCss(styleOf(resolve(__dirname, 'TabStrip.svelte')));
const VIEWER_RULES = parseCss(styleOf(resolve(__dirname, '../Viewer.svelte')));
const THEME_CSS = readFileSync(resolve(__dirname, '../../styles/theme.css'), 'utf-8');
const TOKENS = tokensOf(THEME_CSS);

const SURFACE = 'var(--color-bg-surface)';
/** 要件119 契約1 で改めた(2026-12-20): リストの地は `--color-bg-base` から `--color-tab-strip` へ。 */
const TAB_STRIP = 'var(--color-tab-strip)';
const norm = (v: string | null) => (v === null ? null : v.replace(/\s+/g, '').toLowerCase());

/** 選んでいないタブの見える地(タブが塗らなければリストの地)。 */
function unselectedGround(strip: Element, tab: Element): string | null {
	return bgOf(TABSTRIP_RULES, tab) ?? bgOf(TABSTRIP_RULES, strip);
}

afterEach(() => {
	document.body.replaceChildren();
});

describe('Issue #969: 選んでいるタブ=本文の地の色・選んでいないタブ=一段濃い色(TabStrip の <style>)', () => {
	it('前提: TabStrip・Viewer・theme.css から規則とトークンが読める', () => {
		expect(TABSTRIP_RULES.some((r) => r.selector === '.tab-strip')).toBe(true);
		expect(TABSTRIP_RULES.some((r) => r.selector.includes('.tab.active'))).toBe(true);
		expect(VIEWER_RULES.some((r) => r.selector === '.viewer')).toBe(true);
		for (const mode of ['light', 'dark', 'system-dark'] as const) {
			expect(TOKENS[mode]['--color-bg-base'], `${mode}: --color-bg-base`).toBeTruthy();
			expect(TOKENS[mode]['--color-bg-surface'], `${mode}: --color-bg-surface`).toBeTruthy();
		}
	});

	it('C1: 選んだタブ(.tab.active)の地は var(--color-bg-surface)', () => {
		const { tabs } = stripOf({ tabs: [{ active: true }, { active: false }] });
		expect(norm(bgOf(TABSTRIP_RULES, tabs[0])), 'the selected tab paints the body surface').toBe(norm(SURFACE));
	});

	it('C2: タブのリスト(.tab-strip=選んでいないタブの地)は var(--color-tab-strip)(要件119 契約1)', () => {
		const { strip } = stripOf({ tabs: [{ active: true }, { active: false }] });
		expect(norm(bgOf(TABSTRIP_RULES, strip)), 'the strip (the ground of unselected tabs) paints the tab-strip colour').toBe(norm(TAB_STRIP));
	});

	it('C2: フォーカス中のリスト(.tab-strip.focused)の地も var(--color-tab-strip)(要件119 契約1)', () => {
		const { strip } = stripOf({ focused: true, tabs: [{ active: true }, { active: false }] });
		expect(norm(bgOf(TABSTRIP_RULES, strip))).toBe(norm(TAB_STRIP));
	});

	it('C3: 選んでいないタブの見える地(タブが塗らなければリストの地)は var(--color-tab-strip)(要件119 契約1)', () => {
		const { strip, tabs } = stripOf({ tabs: [{ active: true }, { active: false }] });
		expect(norm(unselectedGround(strip, tabs[1])), 'what shows under an unselected tab').toBe(norm(TAB_STRIP));
	});

	it('C3: .tab 自体が地を塗るならリストの色の側(選んでいないタブが surface を塗らない)', () => {
		const { tabs } = stripOf({ tabs: [{ active: true }, { active: false }] });
		const own = bgOf(TABSTRIP_RULES, tabs[1]);
		if (own !== null) expect(norm(own)).toBe(norm(TAB_STRIP));
		expect(norm(own)).not.toBe(norm(SURFACE));
	});

	it('C4: 選んだタブの地のトークンは、本文の面(Viewer の .viewer の地)のトークンと同じ', () => {
		const { tabs } = stripOf({ tabs: [{ active: true }, { active: false }] });
		const body = bgOf(VIEWER_RULES, viewerEl());
		expect(norm(body), 'the body container (article.viewer) paints --color-bg-surface').toBe(norm(SURFACE));
		expect(norm(bgOf(TABSTRIP_RULES, tabs[0])), 'the selected tab and the body share one token').toBe(norm(body));
	});

	describe.each(['light', 'dark', 'system-dark'] as const)('C5: theme.css の %s で解いた値', (mode) => {
		function resolved() {
			const vars = TOKENS[mode];
			const { strip, tabs } = stripOf({ tabs: [{ active: true }, { active: false }] });
			const activeRaw = bgOf(TABSTRIP_RULES, tabs[0]);
			const groundRaw = unselectedGround(strip, tabs[1]);
			const bodyRaw = bgOf(VIEWER_RULES, viewerEl());
			expect(activeRaw, 'the selected tab paints a ground').not.toBeNull();
			expect(groundRaw, 'an unselected tab shows a painted ground (its own or the strip’s)').not.toBeNull();
			expect(bodyRaw, 'the body container paints a ground').not.toBeNull();
			return {
				active: resolveValue(activeRaw!, vars),
				unselected: resolveValue(groundRaw!, vars),
				body: resolveValue(bodyRaw!, vars),
			};
		}

		it('選んだタブ = 本文の面', () => {
			const c = resolved();
			expect(sameColor(c.active, c.body), `${mode}: selected tab ${c.active} vs body ${c.body}`).toBe(true);
		});

		it('選んだタブ ≠ 選んでいないタブ', () => {
			const c = resolved();
			expect(sameColor(c.active, c.unselected), `${mode}: selected ${c.active} vs unselected ${c.unselected}`).toBe(false);
		});

		// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091): 前はどのモードでも
		// 「選んでいないタブのほうが一段濃い(相対輝度が小さい)」。今はライトでは濃く、ダーク(手動・OS に従う)では明るい
		// (暗いテーマの帯 #26282e は本文 #1b1c20 より明るい)。
		if (mode === 'light') {
			it('ライト: 選んでいないタブのほうが一段濃い(相対輝度が小さい)', () => {
				const c = resolved();
				expect(luminance(c.unselected), `${mode}: unselected ${c.unselected} darker than selected ${c.active}`).toBeLessThan(luminance(c.active));
			});
		} else {
			it('ダーク: 選んでいないタブ(帯の色)のほうが明るい(相対輝度が大きい=Issue #1091 の 1)', () => {
				const c = resolved();
				expect(luminance(c.unselected), `${mode}: unselected ${c.unselected} lighter than selected ${c.active}`).toBeGreaterThan(luminance(c.active));
			});
		}
	});

	it('C6: 選んだタブにポインタを載せても、地は hover なしの選んだタブと同じ(.tab:hover が .tab.active に勝たない)', () => {
		const plain = stripOf({ tabs: [{ active: true }, { active: false }] }).tabs[0];
		const hovered = stripOf({ tabs: [{ active: true, hover: true }, { active: false }] }).tabs[0];
		expect(norm(bgOf(TABSTRIP_RULES, hovered))).toBe(norm(bgOf(TABSTRIP_RULES, plain)));
	});

	it('C6: 選んだタブにポインタを載せたときの地は var(--color-bg-surface)', () => {
		const hovered = stripOf({ tabs: [{ active: true, hover: true }, { active: false }] }).tabs[0];
		expect(norm(bgOf(TABSTRIP_RULES, hovered))).toBe(norm(SURFACE));
	});

	it('C7(守り): フォーカス中のリストにも下端のアクセント色の線(.tab-strip の box-shadow)が無い(要件119 契約4 で帯の下端の線をやめた)', () => {
		const { strip } = stripOf({ focused: true, tabs: [{ active: true }, { active: false }] });
		const w = winner(TABSTRIP_RULES, strip, ['box-shadow']);
		expect(w?.value.replace(/\s+/g, '') ?? '', 'no accent underline on the focused strip').not.toContain('var(--color-accent)');
	});

	it('C7(守り): フォーカスしていないリストには下線(アクセント色の box-shadow)が無い', () => {
		const { strip } = stripOf({ tabs: [{ active: true }, { active: false }] });
		const w = winner(TABSTRIP_RULES, strip, ['box-shadow']);
		expect(w?.value.replace(/\s+/g, '') ?? '').not.toContain('var(--color-accent)');
	});

	// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091 の 2): 前は var(--color-border-strong)。
	// 今は var(--color-pane-border)(暗いテーマだけ一段明るい #666b77。明るいテーマは今の --color-border-strong と同じ値)。
	it('C7(守り): リストの下の罫線(.tab-strip の border-bottom)は var(--color-pane-border)(要件119 契約2・Issue #1091 の 2)', () => {
		const { strip } = stripOf({ tabs: [{ active: true }, { active: false }] });
		const w = winner(TABSTRIP_RULES, strip, ['border-bottom', 'border-bottom-color', 'border']);
		expect(w, 'a bottom border reaches the strip').not.toBeNull();
		expect(w!.value.replace(/\s+/g, '')).toContain('var(--color-pane-border)');
	});

	it('C7(守り): タブの区切りの罫線(.tab の border-right)は選んだタブ・選んでいないタブとも var(--color-pane-border)(要件119 契約2・Issue #1091 の 2)', () => {
		const { tabs } = stripOf({ tabs: [{ active: true }, { active: false }] });
		for (const [name, tab] of [['selected', tabs[0]], ['unselected', tabs[1]]] as const) {
			const w = winner(TABSTRIP_RULES, tab, ['border-right', 'border-right-color', 'border']);
			expect(w, `${name}: a right border reaches the tab`).not.toBeNull();
			expect(w!.value.replace(/\s+/g, ''), `${name}: the separator`).toContain('var(--color-pane-border)');
		}
	});

	it('C9(守り): 選んでいないタブにポインタを載せた地(.tab:hover・active なし)は var(--color-bg-hover)', () => {
		const { tabs } = stripOf({ tabs: [{ active: true }, { active: false, hover: true }] });
		expect(norm(bgOf(TABSTRIP_RULES, tabs[1])), 'an unselected tab under the pointer paints the hover colour').toBe(
			norm('var(--color-bg-hover)')
		);
	});

	describe.each(['light', 'dark', 'system-dark'] as const)('C9(守り): theme.css の %s で、hover の色をリストの地に重ねた色', (mode) => {
		it('選んでいないタブの hover の色(半透明)を base の上に重ねた色は base と違う', () => {
			const vars = TOKENS[mode];
			const { strip, tabs } = stripOf({ tabs: [{ active: true }, { active: false, hover: true }] });
			const hoverRaw = bgOf(TABSTRIP_RULES, tabs[1]);
			const groundRaw = bgOf(TABSTRIP_RULES, strip);
			expect(hoverRaw, 'an unselected tab under the pointer paints a ground').not.toBeNull();
			expect(groundRaw, 'the strip paints a ground under the tab').not.toBeNull();
			const hover = resolveValue(hoverRaw!, vars);
			const ground = resolveValue(groundRaw!, vars);
			const shown = compositeOver(hover, ground);
			expect(shown.join(','), `${mode}: ${hover} over ${ground} = rgb(${shown.join(',')})`).not.toBe(rgbOf(ground).join(','));
		});
	});

	it('C8(守り): TabStrip の <style> が使うトークンは theme.css の :root に全部ある(theme.css に定義してから使う)', () => {
		const css = styleOf(resolve(__dirname, 'TabStrip.svelte'));
		const used = [...new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]))];
		const missing = used.filter((name) => TOKENS.light[name] === undefined);
		expect(missing, 'tokens used by TabStrip but not defined in theme.css').toEqual([]);
	});
});
