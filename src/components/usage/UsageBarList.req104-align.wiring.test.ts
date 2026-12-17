/**
 * 要件104 ステージ1 仕上げの見直し(2026-12-14 loop-item が直すと決めた指摘 4)の受け入れテスト — 棒の並びの部品
 * `src/components/usage/UsageBarList.svelte`(component プロジェクト・JSDOM。帯と Usage の窓の Limits の両方がこれを使う)。
 * **棒ごとに今の印の横の位置がずれて見える**: 右の `NN% used` と `NN% of Fable limit` の幅が違うので、1 本ごとの flex の行では
 * 棒(track)の長さが棒ごとに違い、同じ週の経過(同じ nowFraction)でも印の位置がそろわない。
 *
 * docs/requirements/req-104.md 追補a の A1(棒の形・今の印)。
 *
 * ## 実装への約束(test-writer 2026-12-14。implementer はこれに従う)
 * 1 つの並びの中では棒(track)の幅をそろえる: 並び全体(`.usage-bar-list`)を CSS grid にし、track の列と `% used` の文字の列を
 * 全部の棒で共有する。
 * - `.usage-bar-list`: `display: grid` と `grid-template-columns`(track の列と文字の列。例 `minmax(24px, 1fr) max-content`)
 * - 棒(`.usage-bar`)と 2 行目(`.usage-bar-line`)は、その列に乗る箱にする: `display: contents`、または
 *   `display: grid` + `grid-template-columns: subgrid`(どちらでもよい。flex の行にしない)
 * - 1 行目の名前(`.usage-bar-name`)と 3 行目の `Resets …`(`.usage-bar-resets`)は全部の列にまたがる(`grid-column: 1 / -1` か `span N`)
 * - track・`% used` に棒ごとの幅を inline の style で付けない(幅は共有の列が決める)
 * - data-testid と、棒の中の並び(名前 → track → `% used` → `Resets …`)は今のまま
 * - `display: contents` にすると `.usage-bar-line.with-now` の padding は効かなくなるので、`Now: day N of 7` の場所は track の側で取ること
 *   (このテストでは見ない。実機のゲートと試用で見る)
 *
 * ## 赤の源
 * 今の `.usage-bar-list` は flex の縦の並び・`.usage-bar-line` は棒ごとの flex の行なので赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - jsdom は部品の `<style>` を当てず、配置も計算しない(幅を測れない)ので、`<style>` の規則を読んで「列を共有する形」かを見る。
 *   幅が本当にそろうかは実機(webdriver の getBoundingClientRect)でしか確かめられない=この周では足さない(報告に書く)
 * - 列の共有のしかたは `display: contents` と subgrid の 2 通りを認める(帯の button の中なので、span のまま箱を作らない形が素直)
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { UsageBar } from '$lib/agents/usage-bars';
import UsageBarList from './UsageBarList.svelte';

const SOURCE = resolve(__dirname, 'UsageBarList.svelte');

// ---------------------------------------------------------------------------
// `<style>` の規則を読む(素朴な読み: コメントを捨て、`selector { decls }` を拾う。@media の中は見ない)
// ---------------------------------------------------------------------------

function styleBlock(): string {
	const src = readFileSync(SOURCE, 'utf8');
	const m = /<style[^>]*>([\s\S]*?)<\/style>/.exec(src);
	expect(m, 'UsageBarList.svelte has a <style> block').not.toBeNull();
	return m![1]!.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** その class だけのセレクタ(`.usage-bar-list` など。複合・子孫・疑似は除く)に書かれた宣言を、書かれた順に重ねたもの。 */
function declsOf(cls: string): Record<string, string> {
	const css = styleBlock().replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
	const out: Record<string, string> = {};
	for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selectors = rule[1]!.split(',').map((s) => s.trim().replace(/^:global\((.*)\)$/, '$1'));
		if (!selectors.includes(`.${cls}`)) continue;
		for (const decl of rule[2]!.split(';')) {
			const at = decl.indexOf(':');
			if (at < 0) continue;
			const prop = decl.slice(0, at).trim().toLowerCase();
			const value = decl.slice(at + 1).trim().replace(/\s+/g, ' ');
			if (prop) out[prop] = value;
		}
	}
	return out;
}

/** トップの空白で区切った列の数(`repeat(n, …)` は n 列に数える)。 */
function columnCount(template: string): number {
	let depth = 0;
	let token = '';
	const tokens: string[] = [];
	for (const ch of template) {
		if (ch === '(' || ch === '[') depth++;
		if (ch === ')' || ch === ']') depth--;
		if (ch === ' ' && depth === 0) {
			if (token) tokens.push(token);
			token = '';
		} else token += ch;
	}
	if (token) tokens.push(token);
	let n = 0;
	for (const t of tokens) {
		if (t.startsWith('[')) continue; // 線の名前
		const rep = /^repeat\(\s*(\d+)\s*,/.exec(t);
		n += rep ? Number(rep[1]) : 1;
	}
	return n;
}

function sharesTheColumns(cls: string): boolean {
	const d = declsOf(cls);
	if (d.display === 'contents') return true;
	return (d.display === 'grid' || d.display === 'inline-grid') && /^subgrid\b/.test(d['grid-template-columns'] ?? '');
}

const SPANS_ALL = /^(1\s*\/\s*-1|span\s+\d+|1\s*\/\s*span\s+\d+)$/;

// ---------------------------------------------------------------------------
// 描く(棒の中の並びと、inline の幅が無いこと)
// ---------------------------------------------------------------------------

function bar(name: string, usedText: string, usedPercentage: number): UsageBar {
	return {
		name,
		allModels: name === 'Current week (all models)',
		usedPercentage,
		usedText,
		resetsText: 'Resets Dec 18 at 12am (Asia/Tokyo)',
		resetsAtMs: Date.parse('2026-12-18T00:00:00+09:00'),
		nowFraction: 62 / 168,
		nowText: 'Now: day 3 of 7',
		color: 'accent',
	};
}

afterEach(() => cleanup());

describe('review 4: in one list every bar\'s track has the same width (the now marks line up)', () => {
	it('the list is a grid with a column for the tracks and a column for the % words', () => {
		const list = declsOf('usage-bar-list');
		expect(list.display, '.usage-bar-list { display: grid }').toMatch(/^(inline-)?grid$/);
		const template = list['grid-template-columns'];
		expect(template, '.usage-bar-list has grid-template-columns').toBeTruthy();
		expect(columnCount(template!), `two columns or more: ${template}`).toBeGreaterThanOrEqual(2);
	});

	it('each bar and its second line sit on the list\'s columns (display: contents or a subgrid), not a flex row of their own', () => {
		for (const cls of ['usage-bar', 'usage-bar-line']) {
			expect(sharesTheColumns(cls), `.${cls} shares the list's columns: ${JSON.stringify(declsOf(cls))}`).toBe(true);
			expect(declsOf(cls).display, `.${cls} is not a flex box`).not.toMatch(/flex/);
		}
	});

	it('the name and Resets … span every column (they are lines of their own)', () => {
		for (const cls of ['usage-bar-name', 'usage-bar-resets']) {
			const col = (declsOf(cls)['grid-column'] ?? '').trim();
			expect(col, `.${cls} { grid-column: 1 / -1 } (or span every column)`).toMatch(SPANS_ALL);
		}
	});

	it('the track and the % words carry no width of their own per bar; the parts and their order stay', () => {
		const { container } = render(UsageBarList, {
			props: { bars: [bar('Current week (all models)', '67% used', 67), bar('Current week (Fable)', '18% of Fable limit', 18)] },
		});
		const bars = Array.from(container.querySelectorAll('[data-testid="usage-bar"]'));
		expect(bars).toHaveLength(2);
		for (const b of bars) {
			const parts = Array.from(b.querySelectorAll('[data-testid]'))
				.map((e) => e.getAttribute('data-testid'))
				.filter((id) => ['usage-bar-name', 'usage-bar-track', 'usage-bar-used', 'usage-bar-resets'].includes(id!));
			expect(parts).toEqual(['usage-bar-name', 'usage-bar-track', 'usage-bar-used', 'usage-bar-resets']);
			for (const id of ['usage-bar-track', 'usage-bar-used']) {
				const el = b.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
				expect(el.style.width, `${id}: no inline width`).toBe('');
				expect(el.style.flexBasis, `${id}: no inline flex-basis`).toBe('');
				expect(el.style.minWidth, `${id}: no inline min-width`).toBe('');
			}
		}
		// track の部品は今のまま(使った分の幅と今の印の位置は % のまま)。
		const fills = bars.map((b) => (b.querySelector('[data-testid="usage-bar-fill"]') as HTMLElement).style.width);
		expect(fills).toEqual(['67%', '18%']);
		const marks = bars.map((b) => (b.querySelector('[data-testid="usage-bar-now"]') as HTMLElement).style.left);
		expect(marks[0]).toBe(marks[1]);
	});
});
