/**
 * 要件92 追補a の受け入れテスト(docs/requirements/req-92.md「追補a タイトルバーの帯とサイドバーの切り替え」)—
 * タイトルバーの帯の部品 `TitleBar.svelte` の配線(component プロジェクト・JSDOM に単体マウントする。契約2・3・4・6・7・8・10)
 *
 * TitleBar は配置(SideLayout)を知らない: 文字・フルスクリーンか・左右が開いているかを受け取って描き、押されたことを返すだけ
 * (第1段の StatusBar のボタンと同じ分担。配置の判断はページが純関数 `toggleSideCollapsed` で行う=契約4「View ▸ Show Left / Right
 * Sidebar と同じ」)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - 新規 `src/components/layout/TitleBar.svelte`。props:
 *   `title: string`(帯の中央の文字=窓のタイトル)・`fullscreen?: boolean`(既定 false)・`showSidebarToggles?: boolean`(既定 true。
 *   Dashboard の間はページが false を渡す=契約7)・`leftSidebarShown?: boolean`・`rightSidebarShown?: boolean`・
 *   `onToggleLeftSidebar?: () => void`・`onToggleRightSidebar?: () => void`
 * - 外側 `<header class="title-bar" data-testid="title-bar" data-tauri-drag-region style="height: {TITLE_BAR_HEIGHT}px;
 *   padding-left: {titleBarInset(fullscreen)}px">`(定数と関数は `$lib/layout/title-bar`)。高さ 28 px(契約2)。左の余白は
 *   フルスクリーンで 0(契約8)
 * - 中央 `<span class="title-bar-title" data-testid="title-bar-title">{title}</span>`(薄い色は CSS=判定しない)。`data-tauri-drag-region` は持たない
 * - 右端 `<div class="title-bar-actions">` に 2 つのボタン(showSidebarToggles のときだけ):
 *   `<button type="button" class="title-bar-toggle" data-testid="title-bar-toggle-left" aria-label="Toggle Left Sidebar"
 *   aria-pressed="{leftSidebarShown}">` の中は `<Icon name="sidebar" size={14} />`、
 *   `data-testid="title-bar-toggle-right"`・`aria-label="Toggle Right Sidebar"`・`aria-pressed="{rightSidebarShown}"` の中は
 *   `<Icon name="panel-r" size={14} />`(sprite の symbol は StatusBar の第1段のものを流用=新しい symbol は足さない)。文字は持たない。
 *   押すとその prop を 1 回呼ぶ(反対側は呼ばない)。左のボタンが右のボタンより前(DOM の順)
 * - `data-tauri-drag-region`(契約6): 帯の中で、タイトルの文字(`.title-bar-title` とその子孫)とボタン(`button` とその子孫)**以外**の
 *   要素はすべて持つ(Tauri の drag.js は mousedown の target 自身の属性だけを見るので、空いたところを埋める要素は全部に付ける)。
 *   タイトルの文字とボタン(とその子孫)は持たない
 * - `showSidebarToggles={false}`(Dashboard=契約7): ボタンは無い。帯・文字・drag-region は出る
 *   → 要件127 で改めた(2026-12-21): 右端の並びは Agents → Left → Right、Dashboard の間は Agents のボタンだけ残る
 *   (Agents のボタンの判定は TitleBar.req127.wiring.test.ts)
 * - `<style>` に `@media print { .title-bar { display: none } }`(契約10。print.css は触らない=AC-56-16 の SHA を保つ)
 * - `<style>` に色の直書き(#hex)が無い(要件56 契約2。`src/components/layout/` は横断の検査(AC-56-3)の対象外なのでここで見る)
 * - 文言(aria-label・title 属性)は英語(要件51)。localStorage / sessionStorage に触れない
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - ボタンの aria-label は第1段の StatusBar と同じ `Toggle Left Sidebar` / `Toggle Right Sidebar`(文言を増やさない)。testid は置き場が
 *   変わるので `title-bar-toggle-*`
 * - 「今の状態はアイコンの塗りで分かる」は aria-pressed で機械判定し、塗りは CSS(`[aria-pressed='true']`)=開発版で確かめる
 * - 高さと左の余白は inline style で当てる(フルスクリーンで変わる値なので CSS 定数より素直。JSDOM で値を読める)
 *
 * ## スタブの設計
 * - TitleBar は Tauri を呼ばない(フルスクリーンの検知はページの持ち場)。`$lib/ipc` だけは Icon.svelte 経由の import を成立させるため
 *   念のためモックする
 *   → 要件127 から TitleBar は Agents の窓の待ちの数を購読し、Agents のボタンで `agents_show_window` を呼ぶ。ここでは購読を差し替えない
 *   (Tauri の外では購読が失敗し、待ちの印が出ないだけ=Sidebar の切り替えの判定に関わらない)
 *
 * ## 実装前に赤になる理由
 * - `./TitleBar.svelte` が無い(import で落ちる)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import TitleBar from './TitleBar.svelte';
import { TITLE_BAR_HEIGHT, TRAFFIC_LIGHTS_INSET } from '$lib/layout/title-bar';
import { CJK } from '$lib/cjk.testkit';

const DRAG = 'data-tauri-drag-region';

function mount(props: Record<string, unknown> = {}) {
	const onToggleLeftSidebar = vi.fn();
	const onToggleRightSidebar = vi.fn();
	const utils = render(TitleBar, {
		props: {
			title: 'notes',
			leftSidebarShown: true,
			rightSidebarShown: false,
			onToggleLeftSidebar,
			onToggleRightSidebar,
			...props
		} as never
	});
	return { onToggleLeftSidebar, onToggleRightSidebar, ...utils };
}

const bar = () => screen.getByTestId('title-bar') as HTMLElement;
const titleEl = () => screen.getByTestId('title-bar-title') as HTMLElement;
const left = () => screen.queryByTestId('title-bar-toggle-left') as HTMLButtonElement | null;
const right = () => screen.queryByTestId('title-bar-toggle-right') as HTMLButtonElement | null;

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('契約2・3: 帯の高さ 28 px と中央の文字', () => {
	it('header.title-bar が描かれ、inline の height が TITLE_BAR_HEIGHT(28px)', () => {
		mount();
		const el = bar();
		expect(el.tagName).toBe('HEADER');
		expect(el.classList.contains('title-bar')).toBe(true);
		expect(TITLE_BAR_HEIGHT).toBe(28);
		expect(el.style.height).toBe(`${TITLE_BAR_HEIGHT}px`);
	});

	it('.title-bar-title に title の文字がそのまま出る(prop が変われば追う)', async () => {
		const { rerender } = mount({ title: 'notes' });
		expect(titleEl().textContent).toBe('notes');
		await rerender({ title: 'vellis', leftSidebarShown: true, rightSidebarShown: false } as never);
		expect(titleEl().textContent).toBe('vellis');
	});
});

describe('契約4: 右端の Left / Right Sidebar の切り替えボタン', () => {
	it('2 つのボタンがあり aria-label は英語で値固定・文字は持たない・左が右より前', () => {
		mount();
		const l = left();
		const r = right();
		expect(l).toBeTruthy();
		expect(r).toBeTruthy();
		expect(l?.tagName).toBe('BUTTON');
		expect(r?.tagName).toBe('BUTTON');
		expect(l?.getAttribute('type')).toBe('button');
		expect(r?.getAttribute('type')).toBe('button');
		expect(l?.getAttribute('aria-label')).toBe('Toggle Left Sidebar');
		expect(r?.getAttribute('aria-label')).toBe('Toggle Right Sidebar');
		expect(l?.classList.contains('title-bar-toggle')).toBe(true);
		expect(r?.classList.contains('title-bar-toggle')).toBe(true);
		expect(l?.textContent?.trim()).toBe('');
		expect(r?.textContent?.trim()).toBe('');
		// 左が右より前
		expect(l && r && Boolean(l.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
		// ボタンはタイトルの文字より後(右端)
		expect(l && Boolean(titleEl().compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
		for (const b of [l, r]) {
			expect(b?.getAttribute('title') ?? '').not.toMatch(CJK);
			expect(b?.getAttribute('aria-label') ?? '').not.toMatch(CJK);
		}
	});

	it('アイコンは第1段の sprite を流用: 左= #i-sidebar・右= #i-panel-r', () => {
		mount();
		expect(left()?.querySelector('use')?.getAttribute('href')).toBe('#i-sidebar');
		expect(right()?.querySelector('use')?.getAttribute('href')).toBe('#i-panel-r');
	});

	it('aria-pressed が開閉に一致する(左 true・右 false → 左 false・右 true)', async () => {
		const { rerender } = mount({ leftSidebarShown: true, rightSidebarShown: false });
		expect(left()?.getAttribute('aria-pressed')).toBe('true');
		expect(right()?.getAttribute('aria-pressed')).toBe('false');
		await rerender({ title: 'notes', leftSidebarShown: false, rightSidebarShown: true, onToggleLeftSidebar: vi.fn(), onToggleRightSidebar: vi.fn() } as never);
		expect(left()?.getAttribute('aria-pressed')).toBe('false');
		expect(right()?.getAttribute('aria-pressed')).toBe('true');
	});

	it('押すとそれぞれの prop が 1 回呼ばれる(反対側は呼ばれない)', async () => {
		const { onToggleLeftSidebar, onToggleRightSidebar } = mount();
		await fireEvent.click(left() as HTMLElement);
		expect(onToggleLeftSidebar).toHaveBeenCalledTimes(1);
		expect(onToggleRightSidebar).not.toHaveBeenCalled();
		await fireEvent.click(right() as HTMLElement);
		expect(onToggleRightSidebar).toHaveBeenCalledTimes(1);
		expect(onToggleLeftSidebar).toHaveBeenCalledTimes(1);
	});
});

describe('契約6: 空いたところは data-tauri-drag-region・ボタンとタイトルの文字の上は除く', () => {
	const isExcluded = (el: Element) => Boolean(el.closest('.title-bar-title') || el.closest('button'));

	it('header 自身と、文字・ボタン以外の要素は全部 data-tauri-drag-region を持つ', () => {
		mount();
		expect(bar().hasAttribute(DRAG)).toBe(true);
		const others = [...bar().querySelectorAll('*')].filter((el) => !isExcluded(el));
		for (const el of others) {
			expect(el.hasAttribute(DRAG), `<${el.tagName.toLowerCase()} class="${el.className}"> must carry ${DRAG}`).toBe(true);
		}
	});

	it('タイトルの文字とボタン(とその子孫)は data-tauri-drag-region を持たない', () => {
		mount();
		expect(titleEl().hasAttribute(DRAG)).toBe(false);
		const excluded = [...bar().querySelectorAll('*')].filter(isExcluded);
		expect(excluded.length).toBeGreaterThanOrEqual(3); // 文字 + 2 ボタン(+ アイコン)
		for (const el of excluded) {
			expect(el.hasAttribute(DRAG), `<${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}"> must not carry ${DRAG}`).toBe(false);
		}
	});
});

// 要件127 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-127.md 契約1 の 3・AC-127-1): Dashboard の間も Agents のボタン
// (`title-bar-agents`)だけは右端に残る。前=「帯の中に <button> が 0 個」→ 後=「帯の中の <button> は title-bar-agents の 1 個だけ」。
// Sidebar の切り替えのボタンが無いことはそのまま。
describe('契約7: Dashboard の間(showSidebarToggles=false)は Sidebar の切り替えのボタンを出さない(Agents のボタンだけ残る=要件127)', () => {
	it('Sidebar の切り替えのボタンは無く(帯の <button> は Agents の 1 個だけ)、header・文字・drag-region はある', () => {
		mount({ showSidebarToggles: false });
		expect(left()).toBeNull();
		expect(right()).toBeNull();
		expect([...bar().querySelectorAll('button')].map((b) => b.getAttribute('data-testid'))).toEqual(['title-bar-agents']);
		expect(titleEl().textContent).toBe('notes');
		expect(bar().hasAttribute(DRAG)).toBe(true);
	});

	it('既定(prop 省略)はボタンを出す', () => {
		mount();
		expect(left()).toBeTruthy();
		expect(right()).toBeTruthy();
	});
});

describe('契約8: フルスクリーンでは信号機ボタンの分の左の余白を詰める', () => {
	it('fullscreen=false の padding-left は TRAFFIC_LIGHTS_INSET(72px)・true では 0px', async () => {
		const { rerender } = mount({ fullscreen: false });
		expect(TRAFFIC_LIGHTS_INSET).toBe(72);
		expect(bar().style.paddingLeft).toBe(`${TRAFFIC_LIGHTS_INSET}px`);
		await rerender({ title: 'notes', fullscreen: true, leftSidebarShown: true, rightSidebarShown: false } as never);
		expect(bar().style.paddingLeft).toBe('0px');
		// 高さは変えない(帯は残す)
		expect(bar().style.height).toBe(`${TITLE_BAR_HEIGHT}px`);
	});

	it('fullscreen を省略すれば余白あり', () => {
		mount();
		expect(bar().style.paddingLeft).toBe(`${TRAFFIC_LIGHTS_INSET}px`);
	});
});

describe('契約10・要件56 契約2・要件51: 印刷で隠す・色の直書きなし・保存値に触れない(ソース走査)', () => {
	const source = () => readFileSync(resolve(__dirname, 'TitleBar.svelte'), 'utf-8');

	it('<style> に @media print があり .title-bar を隠す', () => {
		const src = source();
		const at = src.search(/@media\s+print/);
		expect(at).toBeGreaterThanOrEqual(0);
		const block = src.slice(at, src.indexOf('}', src.indexOf('}', at) + 1) + 1);
		expect(block).toMatch(/\.title-bar[^}]*display:\s*none/);
	});

	it('<style> に #hex の色の直書きが無い(トークンで描く)', () => {
		const styles = [...source().matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
		expect(styles.length).toBeGreaterThan(0);
		expect(styles).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
	});

	it('localStorage / sessionStorage に触れない。マークアップの文言に CJK が無い', () => {
		const src = source();
		expect(src).not.toMatch(/localStorage|sessionStorage/);
		const markup = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
		expect(markup).not.toMatch(CJK);
	});
});
