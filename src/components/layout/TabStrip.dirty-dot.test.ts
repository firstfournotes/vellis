/**
 * Issue #914 原因 A(要件92 契約9 の 1・2026-12-03 由谷決定)— 未保存のタブは今のタブでも ● を出し、ポインタを載せたときだけ × に替わる
 * (VS Code と同じ)。unit プロジェクト・JSDOM。
 *
 * ## 判定の仕方(`<style>` のカスケードの手計算=FindInFolder.toggle-size.test.ts と同じ理由)
 * JSDOM の `getComputedStyle` は `<style>` のカスケードを正しく計算しないので、`TabStrip.svelte` の `<style>` から規則を拾い、`visibility` の
 * 勝者を自分で選ぶ: `!important` > 詳細度(id / class+属性+擬似クラス / 要素名。`:not(X)` は X の分だけ数える)> 後に書かれた規則。
 * 当たるかどうかは自前で解かず、タブの DOM(`.tab-strip > .tab(.active)(.dirty) > .tab-end > .tab-dirty / .tab-close`)を JSDOM に組んで
 * `element.matches(selector)` で見る。`:hover` は class `__hover` に置き換え、ポインタを載せたタブ(`.tab`)にだけ付ける(× そのものへの
 * hover=`.tab-close:hover` は見ない)。
 *
 * ## 縛るもの(契約9 の 1)
 * - active ∧ dirty ∧ ¬hover → `.tab-dirty` の勝者が hidden でない。`.tab-close` の勝者は hidden(同じ位置なので重ねない)
 * - dirty ∧ hover(active でも、でなくても)→ `.tab-dirty` は hidden、`.tab-close` は visible
 * - active ∧ ¬dirty → `.tab-close` は visible
 * - ¬active ∧ ¬dirty ∧ ¬hover → `.tab-close` は hidden
 * - ¬active ∧ dirty ∧ ¬hover → `.tab-dirty` は hidden でない
 * - 共有の形(同じ文書を 2 つのグループで表に=どちらも active ∧ dirty)は 1 行目で覆う
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - `.tab-dirty` に visibility の規則が当たらないときは初期値 `visible`(hidden でない)とみなす。`.tab-close` は基底の規則が `hidden`
 * - 既存の TabStrip.wiring は「● / × が DOM にある」までしか見ていない(今のタブで ● を隠す前提の判定は無い)ので、書き換えは無し
 *
 * ## 実装前の見立て(赤の理由)
 * - 今の `<style>` は `.tab.dirty.active .tab-dirty { visibility: hidden }` と `.tab.active .tab-close { visibility: visible }` なので、
 *   active ∧ dirty ∧ ¬hover で ● が hidden・× が visible → 1 行目が赤。ほかの行は今も緑(守り)
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const HOVER = '__hover';

// ---------------------------------------------------------------------------
// <style> の規則
// ---------------------------------------------------------------------------

type Rule = { selector: string; value: string; important: boolean; specificity: [number, number, number]; order: number };

function styleOf(src: string): string {
	const m = src.match(/<style[^>]*>([\s\S]*?)<\/style>/);
	expect(m, 'TabStrip.svelte has a <style>').not.toBeNull();
	return m![1].replace(/\/\*[\s\S]*?\*\//g, '');
}

/** 詳細度 (id, class+属性+擬似クラス, 要素名)。`:not(X)` は X の中身で数える。 */
function specificityOf(selector: string): [number, number, number] {
	const s = selector.replace(/:not\(([^)]*)\)/g, ' $1').replace(/::[a-z-]+/g, '');
	const ids = (s.match(/#[\w-]+/g) ?? []).length;
	const classes = (s.match(/\.[\w-]+/g) ?? []).length + (s.match(/\[[^\]]*\]/g) ?? []).length + (s.match(/:[a-z-]+/g) ?? []).length;
	const types = (s.match(/(^|[\s>+~(])[a-zA-Z][\w-]*/g) ?? []).length;
	return [ids, classes, types];
}

/** `visibility` を持つ規則(セレクタごとに 1 つ)。`:hover` は `.__hover` に置き換える。 */
function visibilityRules(css: string): Rule[] {
	const rules: Rule[] = [];
	const re = /([^{}]+)\{([^}]*)\}/g;
	let m: RegExpExecArray | null;
	let order = 0;
	while ((m = re.exec(css)) !== null) {
		const selectors = m[1].trim();
		if (selectors.startsWith('@')) continue;
		const decl = m[2].match(/(?:^|;)\s*visibility\s*:\s*([^;!]+)(!important)?/);
		if (!decl) continue;
		for (const raw of selectors.split(',')) {
			const selector = raw.trim().replace(/:hover/g, `.${HOVER}`);
			rules.push({ selector, value: decl[1].trim(), important: Boolean(decl[2]), specificity: specificityOf(selector), order: order++ });
		}
	}
	return rules;
}

function compare(a: Rule, b: Rule): number {
	if (a.important !== b.important) return a.important ? 1 : -1;
	for (let i = 0; i < 3; i++) if (a.specificity[i] !== b.specificity[i]) return a.specificity[i] - b.specificity[i];
	return a.order - b.order;
}

/** 要素に当たる規則の勝者の値(当たる規則が無ければ初期値 visible)。 */
function winner(rules: Rule[], el: Element): string {
	const hits = rules.filter((r) => {
		try {
			return el.matches(r.selector);
		} catch {
			return false;
		}
	});
	if (hits.length === 0) return 'visible';
	return hits.sort(compare).at(-1)!.value;
}

// ---------------------------------------------------------------------------
// タブの DOM(TabStrip.svelte のマークアップの形)
// ---------------------------------------------------------------------------

function tabOf(o: { active: boolean; dirty: boolean; hover: boolean }): { dot: Element | null; close: Element } {
	const strip = document.createElement('div');
	strip.className = 'tab-strip';
	const tab = document.createElement('div');
	tab.className = ['tab', o.active && 'active', o.dirty && 'dirty', o.hover && HOVER].filter(Boolean).join(' ');
	tab.setAttribute('role', 'tab');
	const end = document.createElement('span');
	end.className = 'tab-end';
	let dot: Element | null = null;
	if (o.dirty) {
		dot = document.createElement('span');
		dot.className = 'tab-dirty';
		end.append(dot);
	}
	const close = document.createElement('button');
	close.className = 'tab-close';
	end.append(close);
	tab.append(end);
	strip.append(tab);
	document.body.append(strip);
	return { dot, close };
}

const RULES = visibilityRules(styleOf(readFileSync(resolve(__dirname, 'TabStrip.svelte'), 'utf-8')));

afterEach(() => {
	document.body.replaceChildren();
});

describe('契約9 の 1(Issue #914 原因 A): 未保存のタブは今のタブでも ● を出し、ポインタを載せたときだけ × に替わる', () => {
	it('<style> の中に visibility の規則があり、.tab-dirty と .tab-close に触れる', () => {
		expect(RULES.some((r) => r.selector.includes('.tab-close'))).toBe(true);
		expect(RULES.some((r) => r.selector.includes('.tab-dirty'))).toBe(true);
	});

	it('今のタブ ∧ 未保存 ∧ ポインタなし → ● は hidden でない・× は hidden(同じ位置で重ねない)', () => {
		const { dot, close } = tabOf({ active: true, dirty: true, hover: false });
		expect(winner(RULES, dot!), 'the dirty dot stays visible on the active tab').not.toBe('hidden');
		expect(winner(RULES, close), 'the close button yields its place to the dot').toBe('hidden');
	});

	it('未保存 ∧ ポインタあり(今のタブ)→ ● は hidden・× は visible', () => {
		const { dot, close } = tabOf({ active: true, dirty: true, hover: true });
		expect(winner(RULES, dot!)).toBe('hidden');
		expect(winner(RULES, close)).toBe('visible');
	});

	it('未保存 ∧ ポインタあり(今のタブでない)→ ● は hidden・× は visible', () => {
		const { dot, close } = tabOf({ active: false, dirty: true, hover: true });
		expect(winner(RULES, dot!)).toBe('hidden');
		expect(winner(RULES, close)).toBe('visible');
	});

	it('今のタブ ∧ 保存済み → × は visible', () => {
		const { close } = tabOf({ active: true, dirty: false, hover: false });
		expect(winner(RULES, close)).toBe('visible');
	});

	it('今のタブでない ∧ 保存済み ∧ ポインタなし → × は hidden。ポインタあり → visible', () => {
		expect(winner(RULES, tabOf({ active: false, dirty: false, hover: false }).close)).toBe('hidden');
		expect(winner(RULES, tabOf({ active: false, dirty: false, hover: true }).close)).toBe('visible');
	});

	it('今のタブでない ∧ 未保存 ∧ ポインタなし → ● は hidden でない・× は hidden', () => {
		const { dot, close } = tabOf({ active: false, dirty: true, hover: false });
		expect(winner(RULES, dot!)).not.toBe('hidden');
		expect(winner(RULES, close)).toBe('hidden');
	});
});
