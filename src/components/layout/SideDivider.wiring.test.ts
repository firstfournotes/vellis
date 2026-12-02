/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— サイド領域と中央領域の仕切り `SideDivider.svelte`
 * (component プロジェクト・JSDOM に単体マウントする。契約6 の 2・3・契約22)
 *
 * 判定範囲:
 * - 仕切りは role=separator(縦)で英語の aria-label を持つ
 * - ダブルクリックでそのサイド領域を畳む(onCollapse が 1 回・幅の変更は起きない)
 * - pointerdown → pointermove → pointerup で幅のドラッグを親に知らせる(onResizeStart 1 回・onResize(clientX) が動かすたび・
 *   onResizeEnd 1 回)。押していないときの pointermove では呼ばない。pointercancel も終わり
 * - ドラッグ中は `dragging` の class(見た目のため・要件9 の `.pane-divider.dragging` と同じ形)
 * - 印刷では描かない(部品の <style> の @media print。print.css は触らない)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30)
 * - 新規 `src/components/layout/SideDivider.svelte`。props:
 *   `side: Side`・`onCollapse: () => void`・`onResizeStart?: () => void`・`onResize?: (clientX: number) => void`・`onResizeEnd?: () => void`
 * - DOM: `<div class="side-divider" data-side="{side}" data-testid="side-divider-{side}" role="separator" aria-orientation="vertical"
 *   aria-label="Resize Left Sidebar" | "Resize Right Sidebar" title="…(英語)">`。押している間 `class:dragging`
 * - 幅の計算(dragSideWidth・中央 400 px・反対側の幅)はページの持ち場。仕切りは clientX を渡すだけ
 * - `<style>` に `@media print { .side-divider { display: none } }`
 *
 * ## 判断の記録(test-writer 2026-11-30)
 * - 今の `.pane-divider`(+page.svelte)は「既定幅へ戻す手段を設けない」だったが、契約6 の 3 でダブルクリック=畳む。
 *   ダブルクリックの直前の 2 回の click / pointerup は幅の変更として扱わない(動いていないので onResize は呼ばれず、
 *   onResizeStart / End は押した回数ぶん呼ばれてよい=ページ側で幅は変わらない)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import SideDivider from './SideDivider.svelte';
import type { Side } from '$lib/layout/panel-registry';

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

// JSDOM は pointer capture を実装していない。
const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

function pointer(el: Element, type: PointerType, clientX: number) {
	const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
	const init: Record<string, unknown> = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX,
		clientY: 200,
		button: 0,
		buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
		pointerId: 1,
		pointerType: 'mouse',
		isPrimary: true,
	};
	el.dispatchEvent(new Ctor(type, init as MouseEventInit));
}

function mount(side: Side = 'left', withResize = true) {
	const onCollapse = vi.fn();
	const onResizeStart = vi.fn();
	const onResize = vi.fn<(x: number) => void>();
	const onResizeEnd = vi.fn();
	const props: Record<string, unknown> = { side, onCollapse };
	if (withResize) Object.assign(props, { onResizeStart, onResize, onResizeEnd });
	render(SideDivider, { props: props as never });
	const el = screen.getByTestId(`side-divider-${side}`) as HTMLElement;
	return { el, onCollapse, onResizeStart, onResize, onResizeEnd };
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('契約6 の 2: 仕切りの要素', () => {
	it('左: div.side-divider[data-side=left] role=separator・縦・aria-label "Resize Left Sidebar"・英語の title', () => {
		const { el } = mount('left');
		expect(el.classList.contains('side-divider')).toBe(true);
		expect(el.getAttribute('data-side')).toBe('left');
		expect(el.getAttribute('role')).toBe('separator');
		expect(el.getAttribute('aria-orientation')).toBe('vertical');
		expect(el.getAttribute('aria-label')).toBe('Resize Left Sidebar');
		expect(el.getAttribute('title') ?? '').not.toMatch(CJK);
		expect(el.textContent?.trim()).toBe('');
	});

	it('右: aria-label "Resize Right Sidebar"', () => {
		const { el } = mount('right');
		expect(el.getAttribute('data-side')).toBe('right');
		expect(el.getAttribute('aria-label')).toBe('Resize Right Sidebar');
	});
});

describe('契約6 の 3: ダブルクリックでそのサイド領域を畳む', () => {
	it('dblclick → onCollapse が 1 回。onResize は呼ばれない', async () => {
		const { el, onCollapse, onResize } = mount();
		await fireEvent.dblClick(el);
		expect(onCollapse).toHaveBeenCalledTimes(1);
		expect(onResize).not.toHaveBeenCalled();
	});

	it('1 回の click では畳まない', async () => {
		const { el, onCollapse } = mount();
		await fireEvent.click(el);
		expect(onCollapse).not.toHaveBeenCalled();
	});
});

describe('契約6 の 2: ドラッグで幅を変える(clientX を親に渡す)', () => {
	it('pointerdown → pointermove ×2 → pointerup: onResizeStart 1 回・onResize(clientX) が 2 回・onResizeEnd 1 回。ドラッグ中は .dragging', async () => {
		const { el, onResizeStart, onResize, onResizeEnd } = mount();
		expect(el.classList.contains('dragging')).toBe(false);
		pointer(el, 'pointerdown', 250);
		await tick();
		expect(onResizeStart).toHaveBeenCalledTimes(1);
		expect(el.classList.contains('dragging')).toBe(true);
		pointer(el, 'pointermove', 300);
		pointer(el, 'pointermove', 320);
		await tick();
		expect(onResize.mock.calls.map((c) => c[0])).toEqual([300, 320]);
		expect(onResizeEnd).not.toHaveBeenCalled();
		pointer(el, 'pointerup', 320);
		await tick();
		expect(onResizeEnd).toHaveBeenCalledTimes(1);
		expect(el.classList.contains('dragging')).toBe(false);
	});

	it('押していないときの pointermove では onResize を呼ばない', async () => {
		const { el, onResize, onResizeStart } = mount();
		pointer(el, 'pointermove', 300);
		await tick();
		expect(onResize).not.toHaveBeenCalled();
		expect(onResizeStart).not.toHaveBeenCalled();
	});

	it('pointercancel でも終わり(onResizeEnd 1 回・.dragging が外れる)。離した後の pointermove は届かない', async () => {
		const { el, onResize, onResizeEnd } = mount();
		pointer(el, 'pointerdown', 250);
		pointer(el, 'pointermove', 280);
		pointer(el, 'pointercancel', 280);
		await tick();
		expect(onResizeEnd).toHaveBeenCalledTimes(1);
		expect(el.classList.contains('dragging')).toBe(false);
		pointer(el, 'pointermove', 400);
		await tick();
		expect(onResize.mock.calls.map((c) => c[0])).toEqual([280]);
	});

	it('onResize 系を省略しても落ちない(onCollapse だけで使える)', async () => {
		const { el, onCollapse } = mount('left', false);
		pointer(el, 'pointerdown', 250);
		pointer(el, 'pointermove', 300);
		pointer(el, 'pointerup', 300);
		await tick();
		await fireEvent.dblClick(el);
		expect(onCollapse).toHaveBeenCalledTimes(1);
	});
});

describe('契約22(印刷の中身): SideDivider.svelte の <style> が @media print で .side-divider を隠す(print.css は触らない)', () => {
	it('<style> に @media print { … .side-divider … display: none … } がある', () => {
		const src = readFileSync(resolve(__dirname, 'SideDivider.svelte'), 'utf-8');
		const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(src);
		expect(style, 'SideDivider.svelte has a <style> block').toBeTruthy();
		const css = (style as RegExpExecArray)[1].replace(/\/\*[\s\S]*?\*\//g, '');
		const printBlocks = [...css.matchAll(/@media\s+print\s*\{([\s\S]*?)\}\s*\}/g)].map((m) => m[1]);
		expect(printBlocks.length).toBeGreaterThan(0);
		expect(printBlocks.some((block) => /\.side-divider\b[^{]*\{[^}]*display\s*:\s*none/.test(block))).toBe(true);
	});

	it('<style> に .side-divider の cursor: col-resize がある(要件9 の仕切りと同じ)', () => {
		const src = readFileSync(resolve(__dirname, 'SideDivider.svelte'), 'utf-8');
		const css = (/<style[^>]*>([\s\S]*?)<\/style>/.exec(src) as RegExpExecArray)[1].replace(/\/\*[\s\S]*?\*\//g, '');
		expect(/\.side-divider\b[^{]*\{[^}]*cursor\s*:\s*col-resize/.test(css)).toBe(true);
	});
});
