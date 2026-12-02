/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— タブのリストの部品 `TabStrip.svelte` の配線
 * (component プロジェクト・JSDOM にマウントする。契約7 の 1〜4・契約9 の 1〜3・契約20 の 1・AC-92-7 の表示の部分)
 *
 * TabStrip は Workspace を知らない: 見出しの材料(`$lib/layout/tab-label` の tabLabels の結果と未保存の印)を受け取って描き、
 * 操作(表にする・閉じる・右クリック)を返すだけ(Sidebar と同じ分担。配置の判断は純関数と store)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - 新規 `src/components/layout/TabStrip.svelte`。props:
 *   `tabs: TabStripTab[]`(並びの順)・`activeId: TabId`・`onActivate: (id: TabId) => void`・`onClose: (id: TabId) => void`・
 *   `onContextMenu?: (id: TabId, event: MouseEvent) => void`
 *   `export interface TabStripTab { id: TabId; title: string; hint: string | null; tooltip: string | null; dirty: boolean }`
 *   (`title` / `hint` / `tooltip` は tabLabels の TabLabel と同じ欄。型は TabStrip.svelte が `export` するか `$lib/layout/tab-label` に置く)
 * - 外側 `<div class="tab-strip" role="tablist" aria-label="Tabs" data-testid="tab-strip">`。タブが 1 つでも描く(契約7 の 2)
 * - タブ `<div class="tab" role="tab" data-testid="tab-{id}" data-tab-id="{id}" aria-selected="true|false" tabindex="0|-1">`:
 *   表のタブは `aria-selected="true"`・class `active`・`tabindex="0"`。`title` 属性=tooltip(null なら属性なし)
 *   - `.tab-title`=title・`.tab-hint`=hint(null なら要素なし=契約9 の 2「薄い字で添える」)
 *   - 右端 `.tab-end`: 未保存なら `<span class="tab-dirty" aria-label="Unsaved changes">●</span>`(契約9 の 1・契約20 の 1)。
 *     閉じるボタン `<button class="tab-close" aria-label="Close {title}" data-testid="tab-close-{id}" tabindex="-1">`(表のタブと
 *     ポインタを載せたときに見える=CSS。印と同じ位置)
 * - タブのクリック・Enter / Space → `onActivate(id)` を 1 回。閉じるボタンのクリック → `onClose(id)` を 1 回で `onActivate` は呼ばない
 *   (stopPropagation)。タブの contextmenu → `preventDefault` して `onContextMenu(id, event)`(省略時は何もしない)
 * - 表のタブが変わったら見える位置へ(契約7 の 3): `scrollIntoView` が無い環境(JSDOM)でも落ちない
 * - `<style>` に `@media print { .tab-strip { display: none } }`(print.css は触らない=AC-56-16)
 * - 文言(aria-label)は英語(要件51)。localStorage / sessionStorage に触れない
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 閉じるボタンは DOM には常に置き、見せる / 隠すは CSS(`.tab:hover .tab-close`・`.tab.active .tab-close`)。JSDOM で判定できるのは
 *   「ある・押せる」まで。見た目は開発版で確かめる
 * - 右クリックのメニューの中身(`buildTabMenu`)は TabStrip の外(MainArea / ページ)が描く。TabStrip は位置と id を返すだけ
 *   (Sidebar の自前メニューと同じく `stores/context-menu` には混ぜない)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import TabStrip from './TabStrip.svelte';

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

type StripTab = { id: string; title: string; hint: string | null; tooltip: string | null; dirty: boolean };

const TABS: StripTab[] = [
	{ id: 't1', title: 'plan.md', hint: null, tooltip: '/Users/a/notes/plan.md', dirty: true },
	{ id: 't2', title: 'index.md', hint: 'docs', tooltip: '/Users/a/site/docs/index.md', dirty: false },
	{ id: 't3', title: 'New Tab', hint: null, tooltip: null, dirty: false },
];

function mount(tabs: StripTab[] = TABS, activeId = 't2', withContextMenu = true) {
	const onActivate = vi.fn();
	const onClose = vi.fn();
	const onContextMenu = vi.fn();
	const props: Record<string, unknown> = { tabs, activeId, onActivate, onClose };
	if (withContextMenu) props.onContextMenu = onContextMenu;
	const utils = render(TabStrip, { props: props as never });
	return { onActivate, onClose, onContextMenu, ...utils };
}

const strip = () => screen.getByTestId('tab-strip') as HTMLElement;
const tab = (id: string) => screen.getByTestId(`tab-${id}`) as HTMLElement;
const closeOf = (id: string) => screen.getByTestId(`tab-close-${id}`) as HTMLElement;

const originalScrollIntoView = Element.prototype.scrollIntoView;

beforeEach(() => {
	// JSDOM には無い。契約7 の 3 の「見える位置へ」は、無い環境では何もしないこと(落ちない)を見る。
	// @ts-expect-error -- JSDOM には無いことを明示する
	delete Element.prototype.scrollIntoView;
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	Element.prototype.scrollIntoView = originalScrollIntoView;
});

// ---------------------------------------------------------------------------
// 契約7 の 1・2・契約9 — 描画
// ---------------------------------------------------------------------------

describe('契約7 の 1・2: タブのリストは並びの順に描き、1 つでも出す', () => {
	it('role=tablist の中に role=tab が並びの順に 3 つ。aria-label は英語', () => {
		mount();
		const list = strip();
		expect(list.getAttribute('role')).toBe('tablist');
		expect(CJK.test(list.getAttribute('aria-label') ?? '')).toBe(false);
		const tabs = Array.from(list.querySelectorAll('[role="tab"]')) as HTMLElement[];
		expect(tabs.map((t) => t.dataset.tabId)).toEqual(['t1', 't2', 't3']);
		expect(tabs.map((t) => t.getAttribute('data-testid'))).toEqual(['tab-t1', 'tab-t2', 'tab-t3']);
	});

	it('タブが 1 つでもリストを出す((h) 確定)', () => {
		mount([TABS[0]], 't1');
		expect(strip()).toBeTruthy();
		expect(strip().querySelectorAll('[role="tab"]')).toHaveLength(1);
	});

	it('表のタブは aria-selected=true・class active・tabindex 0。ほかは false・-1', () => {
		mount();
		expect(tab('t2').getAttribute('aria-selected')).toBe('true');
		expect(tab('t2').classList.contains('active')).toBe(true);
		expect(tab('t2').getAttribute('tabindex')).toBe('0');
		for (const id of ['t1', 't3']) {
			expect(tab(id).getAttribute('aria-selected')).toBe('false');
			expect(tab(id).classList.contains('active')).toBe(false);
			expect(tab(id).getAttribute('tabindex')).toBe('-1');
		}
	});

	it('表のタブが変わっても落ちない(scrollIntoView の無い JSDOM)', async () => {
		const { rerender } = mount();
		// scrollIntoView が無い環境で表のタブを変える。throw すればこの await で落ちる。
		await rerender({ tabs: TABS, activeId: 't3', onActivate: vi.fn(), onClose: vi.fn() } as never);
		expect(tab('t3').getAttribute('aria-selected')).toBe('true');
		expect(tab('t2').getAttribute('aria-selected')).toBe('false');
	});
});

describe('契約9 の 1〜3: 見出し・区別の親フォルダ・フルパス・未保存の印・閉じるボタン', () => {
	it('.tab-title は見出し、.tab-hint は hint があるときだけ', () => {
		mount();
		expect(tab('t1').querySelector('.tab-title')?.textContent).toBe('plan.md');
		expect(tab('t1').querySelector('.tab-hint')).toBeNull();
		expect(tab('t2').querySelector('.tab-title')?.textContent).toBe('index.md');
		expect(tab('t2').querySelector('.tab-hint')?.textContent).toBe('docs');
		expect(tab('t3').querySelector('.tab-title')?.textContent).toBe('New Tab');
	});

	it('title 属性=フルパス(tooltip)。null なら属性なし', () => {
		mount();
		expect(tab('t1').getAttribute('title')).toBe('/Users/a/notes/plan.md');
		expect(tab('t2').getAttribute('title')).toBe('/Users/a/site/docs/index.md');
		expect(tab('t3').hasAttribute('title')).toBe(false);
	});

	it('未保存の印 ● は dirty のタブだけ。aria-label は英語', () => {
		mount();
		const mark = tab('t1').querySelector('.tab-dirty');
		expect(mark).not.toBeNull();
		expect(mark?.textContent).toBe('●');
		expect(CJK.test(mark?.getAttribute('aria-label') ?? '')).toBe(false);
		expect(tab('t2').querySelector('.tab-dirty')).toBeNull();
		expect(tab('t3').querySelector('.tab-dirty')).toBeNull();
	});

	it('閉じるボタンは全部のタブにあり、aria-label は "Close <見出し>"。印と同じ置き場(.tab-end)', () => {
		mount();
		for (const t of TABS) {
			const button = closeOf(t.id);
			expect(button.tagName).toBe('BUTTON');
			expect(button.getAttribute('aria-label')).toBe(`Close ${t.title}`);
			expect(button.closest('.tab-end')).not.toBeNull();
		}
		expect(tab('t1').querySelector('.tab-dirty')?.closest('.tab-end')).not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約7 の 4・契約10 — 操作
// ---------------------------------------------------------------------------

describe('契約7 の 4・契約10: クリックで表にする・× で閉じる・右クリック', () => {
	it('タブのクリック → onActivate(id) が 1 回。onClose は呼ばれない', async () => {
		const { onActivate, onClose } = mount();
		await fireEvent.click(tab('t1'));
		expect(onActivate).toHaveBeenCalledTimes(1);
		expect(onActivate).toHaveBeenCalledWith('t1');
		expect(onClose).not.toHaveBeenCalled();
	});

	it('Enter / Space → onActivate(id)', async () => {
		const { onActivate } = mount();
		await fireEvent.keyDown(tab('t3'), { key: 'Enter' });
		await fireEvent.keyDown(tab('t1'), { key: ' ' });
		expect(onActivate.mock.calls.map((c) => c[0])).toEqual(['t3', 't1']);
	});

	it('× のクリック → onClose(id) が 1 回。onActivate は呼ばれない(クリックがタブに伝わらない)', async () => {
		const { onActivate, onClose } = mount();
		await fireEvent.click(closeOf('t1'));
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(onClose).toHaveBeenCalledWith('t1');
		expect(onActivate).not.toHaveBeenCalled();
	});

	it('表のタブの × も閉じる(表の見出しに × が出る=契約9 の 1)', async () => {
		const { onClose } = mount();
		await fireEvent.click(closeOf('t2'));
		expect(onClose).toHaveBeenCalledWith('t2');
	});

	it('右クリック → preventDefault して onContextMenu(id, event)', async () => {
		const { onContextMenu, onActivate } = mount();
		const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 12 });
		tab('t3').dispatchEvent(event);
		expect(onContextMenu).toHaveBeenCalledTimes(1);
		expect(onContextMenu.mock.calls[0][0]).toBe('t3');
		expect(onContextMenu.mock.calls[0][1]).toBe(event);
		expect(event.defaultPrevented).toBe(true);
		expect(onActivate).not.toHaveBeenCalled();
	});

	it('onContextMenu を渡さなくても右クリックで落ちない', async () => {
		mount(TABS, 't2', false);
		expect(() => fireEvent.contextMenu(tab('t1'))).not.toThrow();
	});
});

// ---------------------------------------------------------------------------
// 契約22 — 印刷・保存値
// ---------------------------------------------------------------------------

describe('契約22: 印刷では描かない・保存値に触れない(ソース走査)', () => {
	const source = () => readFileSync(resolve(__dirname, 'TabStrip.svelte'), 'utf-8');

	it('<style> に @media print があり .tab-strip を隠す', () => {
		const src = source();
		const at = src.search(/@media\s+print/);
		expect(at).toBeGreaterThanOrEqual(0);
		const block = src.slice(at, src.indexOf('}', src.indexOf('}', at) + 1) + 1);
		expect(block).toMatch(/\.tab-strip[^}]*display:\s*none/);
	});

	it('localStorage / sessionStorage に触れない', () => {
		expect(source()).not.toMatch(/localStorage|sessionStorage/);
	});
});
