/**
 * 要件#64 追補c の受け入れテスト(docs/requirements/req-64.md「追補c」)— 区画の境目のつかみ所(sash)とリサイズのカーソル
 *
 * **要件92 第1段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」・要件64 への波及)**:
 * Recent Files はパネルになり(要件92 契約3・5)、パネルとパネルの境目のドラッグで高さを変えるのは **サイド領域の部品**
 * (`src/components/layout/Sidebar.svelte`)の持ち場になった。追補c の契約(つかみ所がある・ドラッグで高さが変わり離した時点で
 * 保存・ドラッグ専用でクリックでは開閉しない・載せただけで ns-resize)は、RECENT FILES パネルのつかみ所
 * (`panel-sash-recent-files`)で判定する。`RecentFiles.svelte` 自身はつかみ所を持たない。
 * (component プロジェクト・`layout/__fixtures__/SidebarHarness.svelte` を JSDOM にマウントする)
 *
 * 判定範囲:
 * - AC-64-20 つかみ所(契約 追補c 1〜4 の読み替え):
 *   1. RECENT FILES が EXPLORER の下に出ているとき、その境目につかみ所の要素がある(見出し行とは別の要素)。RECENT FILES が
 *      上に(1 つ目に)あれば、そのパネルの前にはつかみ所は無い
 *   2. つかみ所の pointerdown → pointermove(上へ 40px)→ pointerup で `onLayoutChange` が 1 回(heights に explorer と
 *      recent-files の数値)・畳みは変わらない。保存は離した時点だけ(移動中は呼ばれない)
 *   3. つかみ所はドラッグ専用: 3px 未満(0px・2px)で離して click まで届いても畳まない・onLayoutChange も呼ばれない
 *   4. ソース走査: `Sidebar.svelte` の `<style>` に、つかみ所(`.panel-sash`)へ `cursor: ns-resize` を当てる規則がある
 *      (`.dragging` 条件付きではない=載せただけで出る)。見出し行(`.panel-header`)のカーソルは `pointer`
 *   5. `RecentFiles.svelte` にはつかみ所(`recent-files-sash`・`role="separator"`)が無い
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import SidebarHarness from './layout/__fixtures__/SidebarHarness.svelte';
import { panelRegistry } from '$lib/layout/panel-registry';
import { defaultSideLayout, movePanelUp, type SideLayout } from '$lib/layout/side-layout';

const REGISTRY = panelRegistry(() => true);

/** つかみ所の testid とクラス名(要件92 第1段・test-writer 決定 2026-11-30)。 */
const SASH_TESTID = 'panel-sash-recent-files';
const SASH_CLASS = 'panel-sash';

// JSDOM は pointer capture を実装していない。
const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

function mount(layout: SideLayout = defaultSideLayout(REGISTRY)) {
	const onLayoutChange = vi.fn<(next: SideLayout) => void>();
	render(SidebarHarness, { props: { side: 'left', layout, panels: REGISTRY, width: 250, onLayoutChange } as never });
	return { onLayoutChange };
}

const header = (id: string) => screen.getByTestId(`panel-header-${id}`) as HTMLElement;
const sash = () => screen.getByTestId(SASH_TESTID) as HTMLElement;
const sashOrNull = () => screen.queryByTestId(SASH_TESTID) as HTMLElement | null;
const expanded = (id: string) => header(id).getAttribute('aria-expanded');

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup';

function pointer(el: Element, type: PointerType, clientY: number) {
	const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
	const init: Record<string, unknown> = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: 20,
		clientY,
		button: 0,
		buttons: type === 'pointerup' ? 0 : 1,
		pointerId: 1,
		pointerType: 'mouse',
		isPrimary: true,
	};
	el.dispatchEvent(new Ctor(type, init as MouseEventInit));
}

/** 押して(必要なら動かして)離し、ブラウザと同じく click も送る。 */
async function press(el: Element, fromY: number, toY: number = fromY) {
	pointer(el, 'pointerdown', fromY);
	await tick();
	if (toY !== fromY) {
		pointer(el, 'pointermove', toY);
		await tick();
	}
	pointer(el, 'pointerup', toY);
	await tick();
	await fireEvent.click(el, { clientX: 20, clientY: toY });
	await tick();
}

beforeEach(() => {
	try {
		localStorage.clear();
		sessionStorage.clear();
	} catch {
		// storage が無い環境は無視
	}
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-64-20 (1) — つかみ所の有無
// ---------------------------------------------------------------------------

describe('AC-64-20(要件92 第1段で改めた): RECENT FILES が EXPLORER の下にあるとき、境目につかみ所がある(契約 追補c 1・4)', () => {
	it('既定の配置では panel-sash-recent-files が 1 つ(見出し行とは別の要素・クラス panel-sash・role=separator)', () => {
		mount();
		const el = sash();
		expect(el).not.toBe(header('recent-files'));
		expect(el.classList.contains(SASH_CLASS)).toBe(true);
		expect(el.getAttribute('role')).toBe('separator');
		expect(el.getAttribute('aria-orientation')).toBe('horizontal');
		expect(document.querySelectorAll(`[data-testid="${SASH_TESTID}"]`)).toHaveLength(1);
		expect(screen.queryByTestId('panel-sash-explorer'), 'the first panel has no sash above it').toBeNull();
	});

	it('RECENT FILES を上へ移すと、その前にはつかみ所が無く、EXPLORER の前にできる', () => {
		mount(movePanelUp(defaultSideLayout(REGISTRY), 'recent-files'));
		expect(sashOrNull()).toBeNull();
		expect(screen.getByTestId('panel-sash-explorer')).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// AC-64-20 (2) — ドラッグで高さが変わり、離した時点で親に渡る。畳みは変わらない
// ---------------------------------------------------------------------------

describe('AC-64-20(要件92 第1段で改めた): つかみ所の上下ドラッグで高さが変わり、離した時点で onLayoutChange(heights)。畳みは変わらない(契約 追補c 2)', () => {
	it('上へ 40px(pointerdown → pointermove → pointerup → click)→ onLayoutChange が 1 回・heights に explorer と recent-files・畳みは変わらない', async () => {
		const { onLayoutChange } = mount();
		const el = sash();
		pointer(el, 'pointerdown', 300);
		await tick();
		pointer(el, 'pointermove', 260);
		await tick();
		expect(onLayoutChange, 'no save while moving').not.toHaveBeenCalled();
		pointer(el, 'pointerup', 260);
		await tick();
		await fireEvent.click(el, { clientX: 20, clientY: 260 });
		await tick();

		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		const next = onLayoutChange.mock.calls[0]![0] as SideLayout;
		expect(typeof next.heights.explorer).toBe('number');
		expect(typeof next.heights['recent-files']).toBe('number');
		expect(next.folded).toEqual([]);
		expect(expanded('explorer')).toBe('true');
		expect(expanded('recent-files')).toBe('true');
	});

	it('下へ 30px → 同じく 1 回。高さ以外の配置は変わらない', async () => {
		const { onLayoutChange } = mount();
		await press(sash(), 300, 330);
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		const next = onLayoutChange.mock.calls[0]![0] as SideLayout;
		expect({ ...next, heights: {} }).toEqual({ ...defaultSideLayout(REGISTRY), heights: {} });
	});
});

// ---------------------------------------------------------------------------
// AC-64-20 (3) — ドラッグ専用
// ---------------------------------------------------------------------------

describe('AC-64-20(要件92 第1段で改めた): つかみ所はドラッグ専用 — 3px 未満で離して click まで届いても畳まない(契約 追補c 3)', () => {
	it('移動 0 のクリックでも 2px の移動でも、aria-expanded も配置も変わらない(onLayoutChange は呼ばれない)', async () => {
		const { onLayoutChange } = mount();
		await press(sash(), 300);
		await press(sash(), 300, 298);
		expect(onLayoutChange).not.toHaveBeenCalled();
		expect(expanded('explorer')).toBe('true');
		expect(expanded('recent-files')).toBe('true');
		expect(localStorage.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// AC-64-20 (4)(5) — ソース走査
// ---------------------------------------------------------------------------

describe('AC-64-20(要件92 第1段で改めた・ソース走査): Sidebar.svelte の <style> がつかみ所に cursor: ns-resize を当て、見出し行は pointer。RecentFiles.svelte にはつかみ所が無い', () => {
	const sidebarSource = () => readFileSync(resolve(__dirname, 'layout/Sidebar.svelte'), 'utf-8');
	const recentFilesSource = () => readFileSync(resolve(__dirname, 'RecentFiles.svelte'), 'utf-8');

	/** `<style>…</style>` の中身(コメントを落とす)。 */
	function styleSource(src: string, what: string): string {
		const m = /<style[^>]*>([\s\S]*?)<\/style>/.exec(src);
		expect(m, `${what} has a <style> block`).toBeTruthy();
		return (m as RegExpExecArray)[1].replace(/\/\*[\s\S]*?\*\//g, '');
	}

	type Rule = { selectors: string[]; declarations: string };

	/** 入れ子なしの `selector { declarations }` を順に拾う(Svelte の scoped CSS はこの形。@media の中身も拾う)。 */
	function rules(css: string): Rule[] {
		const out: Rule[] = [];
		const re = /([^{}]+)\{([^{}]*)\}/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(css)) !== null) {
			out.push({
				selectors: m[1].split(',').map((s) => s.trim()).filter((s) => s.length > 0),
				declarations: m[2],
			});
		}
		return out;
	}

	const hasCursor = (declarations: string, value: string) =>
		new RegExp(`(^|;|\\s)cursor\\s*:\\s*${value}\\s*(!important)?\\s*(;|$)`, 'm').test(declarations);

	it(`つかみ所(.${SASH_CLASS})に cursor: ns-resize を当てる規則がある(.dragging で条件付けしない=載せただけで出る)`, () => {
		const atRest = rules(styleSource(sidebarSource(), 'Sidebar.svelte')).filter((r) =>
			r.selectors.some((s) => s.includes(`.${SASH_CLASS}`) && !/dragging/.test(s))
		);
		expect(atRest.length, `a rule targets .${SASH_CLASS} without a .dragging condition`).toBeGreaterThan(0);
		expect(atRest.some((r) => hasCursor(r.declarations, 'ns-resize')), `one of the .${SASH_CLASS} rules declares cursor: ns-resize`).toBe(true);
	});

	it('見出し行(.panel-header)のカーソルは pointer(追補c 5=それ以外の場所は今のまま)', () => {
		const headerRules = rules(styleSource(sidebarSource(), 'Sidebar.svelte')).filter((r) =>
			r.selectors.some((s) => s.includes('.panel-header') && !/dragging|hover|focus|\[/.test(s))
		);
		expect(headerRules.some((r) => hasCursor(r.declarations, 'pointer'))).toBe(true);
	});

	it('RecentFiles.svelte にはつかみ所が無い(recent-files-sash・role="separator"・ns-resize)', () => {
		const src = recentFilesSource().replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
		expect(src).not.toContain('recent-files-sash');
		expect(src).not.toMatch(/role="separator"/);
		expect(src).not.toMatch(/ns-resize/);
	});
});
