/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— サイド領域の部品 `Sidebar.svelte` の配線
 * (component プロジェクト・`__fixtures__/SidebarHarness.svelte` を JSDOM にマウントする)
 *
 * 判定範囲(契約4・5・6・22):
 * - 登録簿と配置から、その側の表示パネルが上から縦に積まれて描かれる(見出し=登録簿の見出し・中身=snippet)
 * - 見出しのクリック / Enter / Space で畳む・開く(aria-expanded・中身の有無・onLayoutChange が togglePanelFolded の結果)
 * - 見出しの右クリックに Move to Right Sidebar / Move to Left Sidebar・Move Up・Move Down・Hide があり、押すと配置が変わる
 *   (onLayoutChange が純関数の結果と一致・端の Move Up / Down は無効)
 * - 表示するパネルが無い側: collapsed なら描かない(幅 0)・開いていれば札 `No panels. Use View ▸ Panels to add one.`
 * - パネルの境目のつかみ所(sash)のドラッグで高さが変わり(onLayoutChange の heights)・ドラッグの始まりと終わりを
 *   onDragChange で知らせる・つかみ所のクリックは畳まない
 * - 見出しの操作(actions snippet)のクリックは畳む / 開くに使わない(今の Recent Files の Clear と同じ)
 * - サイド領域は要件63 の領域の目印(data-zoom-region="explorer")を持つ(ポインタがサイド領域の上ならパネル側=契約15 の 4 の第1段分)
 * - 文言は英語(要件51)。印刷では描かない(契約22「印刷の中身」= print.css は無改変のまま、部品の <style> の @media print)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30)
 * - 新規 `src/components/layout/Sidebar.svelte`。props:
 *   `side: Side`・`layout: SideLayout`・`panels: PanelDefinition[]`(登録簿)・`width: number`(表示する幅 px=ページが
 *   fitSideWidths で決めた値)・`onLayoutChange: (next: SideLayout) => void`・`panel: Snippet<[PanelId]>`(中身)・
 *   `actions?: Snippet<[PanelId]>`(見出しの右端の操作)・`onDragChange?: (dragging: boolean) => void`
 * - `layout.sides[side].collapsed` なら何も描かない。そうでなければ
 *   `<aside class="sidebar" data-side="{side}" data-testid="sidebar-{side}" data-zoom-region="explorer"
 *     aria-label="Left Sidebar" | "Right Sidebar" style="width: {width}px">`
 * - 表示パネル(`visiblePanels(layout, side)`)が無ければ `<p class="sidebar-empty" data-testid="sidebar-empty">` に
 *   `SIDEBAR_EMPTY_MESSAGE` を出す。あれば順に
 *   `<section class="panel-section" data-panel="{id}" data-testid="panel-{id}" aria-label="{title}">`:
 *   - 見出し `<div class="panel-header" data-testid="panel-header-{id}" role="button" tabindex="0" aria-expanded="{!folded}">`
 *     = 目印(`.panel-marker`・開=`#i-chev-d` 閉=`#i-chev-r` の Icon)+ `.panel-title`(登録簿の title そのまま)+
 *     `.panel-actions`(`{@render actions?.(id)}`)
 *   - 中身 `<div class="panel-body" data-testid="panel-body-{id}">{@render panel(id)}</div>` は畳んでいないときだけ
 *   - 2 つ目以降の表示パネルの前につかみ所 `<div class="panel-sash" data-testid="panel-sash-{id}" role="separator"
 *     aria-orientation="horizontal" aria-label="Resize {title}">`(上のパネルとの境目)
 * - 見出しのクリック(3px 未満の移動)・Enter / Space → `onLayoutChange(togglePanelFolded(layout, id))`。`.panel-actions` の
 *   中で起きた pointer / click は畳む / 開くに使わない
 * - 見出しの右クリック(contextmenu)→ `<div class="panel-menu" role="menu" data-testid="panel-menu">` に
 *   `<button role="menuitem">` を並べる: 左の側なら `Move to Right Sidebar`・右なら `Move to Left Sidebar`、続けて
 *   `Move Up`・`Move Down`・`Hide`。表示の一番上の Move Up・一番下の Move Down は `disabled`。押すと
 *   `onLayoutChange(movePanel / movePanelUp / movePanelDown / hidePanel の結果)` を 1 回呼び、メニューを閉じる。
 *   Escape(document / window の keydown)で閉じる。開くメニューは常に 1 つ。右クリックだけでは配置を変えない
 * - つかみ所の pointerdown → 3px 以上の pointermove で `onDragChange(true)`(1 回)、pointerup で
 *   `onLayoutChange(次の配置)`(heights に上下 2 つの id の数値が入る)と `onDragChange(false)`(1 回)。3px 未満で離したら
 *   何も呼ばない(畳まない)。pointercancel も終わり扱い
 * - 高さは `stackPanelHeights`(領域の高さは bind:clientHeight)で各 section の inline `height` に当てる(JSDOM では 0 なので
 *   本テストは値を見ない)
 * - `<style>` に `@media print { .sidebar { display: none } }`(print.css は触らない=AC-56-16 の SHA を保つ)
 * - `localStorage` / `sessionStorage` に触れない(保存はページ側=`$lib/layout/persist`)
 *
 * ## 判断の記録(test-writer 2026-11-30)
 * - 右クリックのメニューは `stores/context-menu.svelte`(ツリー・本文・Dashboard の 1 つ)を使わず、Sidebar が自前の小さな
 *   メニューを描く。既存の `ContextMenuItemId` の型と `ContextMenu.svelte` の実行列(開く・Reveal・Pin…)にパネルの操作を
 *   混ぜない。見た目は `.context-menu` と同じ class を併記してよい(判定しない)
 * - 右の側も `data-zoom-region="explorer"`(zoom-target.ts の領域の型 'explorer' | 'viewer' を変えない。意味は「本文でない側」)
 * - つかみ所の 3px の見分け・ドラッグ専用(クリックで畳まない)は今の Recent Files(要件64 追補c・g)の規則をそのまま
 *   パネル一般に広げたもの
 *
 * ## スタブの設計
 * - Sidebar は Tauri を呼ばない(invoke / listen は snippet の中身=ページの部品の持ち場)ので、モジュールモックは不要。
 *   `$lib/ipc` だけは Icon.svelte 経由の import を成立させるため念のためモックする
 * - JSDOM は pointer capture を持たないので Element.prototype に no-op を足す
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import SidebarHarness from './__fixtures__/SidebarHarness.svelte';
import { panelRegistry, type PanelId, type Side } from '$lib/layout/panel-registry';
import {
	SIDEBAR_EMPTY_MESSAGE,
	defaultSideLayout,
	hidePanel,
	movePanel,
	movePanelDown,
	movePanelUp,
	setPanelFolded,
	setSideCollapsed,
	showPanel,
	togglePanelFolded,
	visiblePanels,
	type SideLayout,
} from '$lib/layout/side-layout';
import { regionOf } from '$lib/zoom-target';
import { CJK } from '$lib/cjk.testkit';

// 要件95 段階1(2026-12-05): 登録簿に tmux(右・既定で表示)が増えたが、このテストは要件92 の 4 行の配置の振る舞いを固定しているので除いて導く。tmux の既定の配置は panel-registry.req95.acceptance.test.ts が見る。
// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿に agents(右・既定で表示・tmux の前)が増えたので、tmux と同じく除いて導く。agents の既定の配置は panel-registry.req102.acceptance.test.ts が見る。
const REGISTRY = panelRegistry(() => true).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く

// JSDOM は pointer capture を実装していない。
const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

type MountOptions = { side?: Side; layout?: SideLayout; width?: number; onDragChange?: (d: boolean) => void };

function mount(options: MountOptions = {}) {
	const onLayoutChange = vi.fn<(next: SideLayout) => void>();
	const props: Record<string, unknown> = {
		side: options.side ?? 'left',
		layout: options.layout ?? defaultSideLayout(REGISTRY),
		panels: REGISTRY,
		width: options.width ?? 250,
		onLayoutChange,
	};
	if (options.onDragChange) props.onDragChange = options.onDragChange;
	const utils = render(SidebarHarness, { props: props as never });
	return { onLayoutChange, ...utils };
}

const aside = (side: Side = 'left') => screen.queryByTestId(`sidebar-${side}`) as HTMLElement | null;
const sections = () => [...document.querySelectorAll<HTMLElement>('section.panel-section')];
const section = (id: PanelId) => screen.getByTestId(`panel-${id}`) as HTMLElement;
const header = (id: PanelId) => screen.getByTestId(`panel-header-${id}`) as HTMLElement;
const body = (id: PanelId) => screen.queryByTestId(`panel-body-${id}`) as HTMLElement | null;
const sash = (id: PanelId) => screen.queryByTestId(`panel-sash-${id}`) as HTMLElement | null;
const menu = () => screen.queryByTestId('panel-menu') as HTMLElement | null;
const menuItem = (label: string) => {
	const items = [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];
	return items.find((b) => b.textContent?.trim() === label) ?? null;
};
const menuLabels = () => [...(menu()?.querySelectorAll('[role="menuitem"]') ?? [])].map((b) => b.textContent?.trim());

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

function pointer(el: Element, type: PointerType, clientY: number) {
	const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
	const init: Record<string, unknown> = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: 20,
		clientY,
		button: 0,
		buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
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

async function rightClick(el: Element) {
	await fireEvent.contextMenu(el, { clientX: 40, clientY: 60, button: 2 });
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
// 契約5 の 1・契約2 — 登録簿と配置から縦に積む
// ---------------------------------------------------------------------------

describe('契約5 の 1: 既定の配置の左= EXPLORER と RECENT FILES が上から順に描かれ、隠した SEARCH は無い', () => {
	it('aside.sidebar[data-side=left] に 2 つの section が順に並び、見出しは登録簿の title・中身は snippet', () => {
		mount();
		const el = aside();
		expect(el).toBeTruthy();
		expect(el?.tagName).toBe('ASIDE');
		expect(el?.getAttribute('data-side')).toBe('left');
		expect(el?.getAttribute('aria-label')).toBe('Left Sidebar');
		expect(el?.style.width).toBe('250px');

		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['explorer', 'recent-files']);
		expect(header('explorer').querySelector('.panel-title')?.textContent?.trim()).toBe('EXPLORER');
		expect(header('recent-files').querySelector('.panel-title')?.textContent?.trim()).toBe('RECENT FILES');
		expect(section('explorer').getAttribute('aria-label')).toBe('EXPLORER');
		expect(screen.getByTestId('stub-explorer').closest('[data-testid="panel-body-explorer"]')).toBeTruthy();
		expect(screen.getByTestId('stub-recent-files').closest('[data-testid="panel-body-recent-files"]')).toBeTruthy();
		expect(screen.queryByTestId('panel-find-in-folder')).toBeNull();
		expect(screen.queryByTestId('stub-find-in-folder')).toBeNull();
		expect(screen.queryByTestId('sidebar-empty')).toBeNull();
	});

	it('width prop が aside の inline width になる(ページが fitSideWidths で決めた値)', () => {
		mount({ width: 333 });
		expect(aside()?.style.width).toBe('333px');
	});

	it('SEARCH を出すと Explorer と入れ替わらず 3 つ並ぶ(契約3)', () => {
		mount({ layout: showPanel(defaultSideLayout(REGISTRY), 'find-in-folder') });
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['explorer', 'recent-files', 'find-in-folder']);
		expect(header('find-in-folder').querySelector('.panel-title')?.textContent?.trim()).toBe('SEARCH');
		expect(screen.getByTestId('stub-explorer')).toBeTruthy();
		expect(screen.getByTestId('stub-find-in-folder')).toBeTruthy();
	});

	it('配置の順(recent-files を上へ)がそのまま描く順', () => {
		mount({ layout: movePanelUp(defaultSideLayout(REGISTRY), 'recent-files') });
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['recent-files', 'explorer']);
	});

	it('右の側: marks を出すと aside[data-side=right] に MARKS だけ', () => {
		mount({ side: 'right', layout: showPanel(defaultSideLayout(REGISTRY), 'marks') });
		expect(aside('left')).toBeNull();
		expect(aside('right')?.getAttribute('aria-label')).toBe('Right Sidebar');
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['marks']);
		expect(header('marks').querySelector('.panel-title')?.textContent?.trim()).toBe('MARKS');
	});

	it('見出しの操作(actions snippet)は .panel-actions の中に描かれる(recent-files にだけ)', () => {
		mount();
		const action = screen.getByTestId('stub-action-recent-files');
		expect(action.closest('.panel-actions')).toBeTruthy();
		expect(header('recent-files').contains(action)).toBe(true);
		expect(screen.queryByTestId('stub-action-explorer')).toBeNull();
	});

	it('文言に CJK が無い(要件51)— textContent と title / aria-label', () => {
		mount({ layout: showPanel(showPanel(defaultSideLayout(REGISTRY), 'find-in-folder'), 'marks') });
		const el = aside() as HTMLElement;
		expect(el.textContent ?? '').not.toMatch(CJK);
		for (const node of [el, ...el.querySelectorAll('*')]) {
			for (const attr of ['title', 'aria-label']) {
				const v = node.getAttribute(attr);
				if (v !== null) expect(v, `${attr} on <${node.tagName.toLowerCase()}>`).not.toMatch(CJK);
			}
		}
	});
});

describe('契約15 の 4(第1段分)・要件63: サイド領域は data-zoom-region="explorer" を持ち、パネルの中身はその領域に属する', () => {
	it('左右とも aside に data-zoom-region="explorer"。中身の要素から regionOf は explorer', () => {
		mount();
		expect(aside()?.getAttribute('data-zoom-region')).toBe('explorer');
		expect(regionOf(screen.getByTestId('stub-recent-files'))).toBe('explorer');
		expect(regionOf(header('explorer'))).toBe('explorer');
		cleanup();
		mount({ side: 'right', layout: showPanel(defaultSideLayout(REGISTRY), 'marks') });
		expect(aside('right')?.getAttribute('data-zoom-region')).toBe('explorer');
		expect(regionOf(screen.getByTestId('stub-marks'))).toBe('explorer');
	});
});

// ---------------------------------------------------------------------------
// 契約5 の 4・契約6 の 1 — 畳んだ側・空の側
// ---------------------------------------------------------------------------

describe('契約5 の 4・契約6: 畳んだ側は描かない(幅 0)。開いていて表示パネルが無ければ空の札', () => {
	it('既定の右(表示パネル無し・collapsed)は aside を描かない', () => {
		mount({ side: 'right' });
		expect(aside('right')).toBeNull();
		expect(document.querySelectorAll('.sidebar')).toHaveLength(0);
	});

	it('左を collapsed にすると描かない', () => {
		mount({ layout: setSideCollapsed(defaultSideLayout(REGISTRY), 'left', true) });
		expect(aside('left')).toBeNull();
		expect(sections()).toHaveLength(0);
	});

	it('View ▸ Show Right Sidebar で開いた空の右 → aside に札 `No panels. Use View ▸ Panels to add one.` だけ', () => {
		mount({ side: 'right', layout: setSideCollapsed(defaultSideLayout(REGISTRY), 'right', false) });
		const el = aside('right');
		expect(el).toBeTruthy();
		expect(sections()).toHaveLength(0);
		const empty = screen.getByTestId('sidebar-empty');
		expect(empty.textContent?.trim()).toBe(SIDEBAR_EMPTY_MESSAGE);
		expect(empty.textContent?.trim()).toBe('No panels. Use View ▸ Panels to add one.');
		expect(el?.contains(empty)).toBe(true);
	});

	it('左の表示パネルを全部隠した配置(collapsed になる)では左を描かない。Show で開けば札', () => {
		const empty = hidePanel(hidePanel(defaultSideLayout(REGISTRY), 'explorer'), 'recent-files');
		mount({ layout: empty });
		expect(aside('left')).toBeNull();
		cleanup();
		mount({ layout: setSideCollapsed(empty, 'left', false) });
		expect(screen.getByTestId('sidebar-empty').textContent?.trim()).toBe(SIDEBAR_EMPTY_MESSAGE);
	});
});

// ---------------------------------------------------------------------------
// 契約5 の 1 — 見出しで畳む / 開く
// ---------------------------------------------------------------------------

describe('契約5 の 1: 見出しのクリックで畳む / 開く(onLayoutChange は togglePanelFolded の結果・中身の有無・aria-expanded)', () => {
	it('開いている RECENT FILES の見出しをクリック → folded に入り、中身が消え、aria-expanded=false。もう一度で戻る', async () => {
		const { onLayoutChange } = mount();
		const base = defaultSideLayout(REGISTRY);
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('true');
		expect(header('recent-files').getAttribute('role') === 'button' || header('recent-files').tagName === 'BUTTON').toBe(true);
		expect(header('recent-files').getAttribute('tabindex') ?? (header('recent-files').tagName === 'BUTTON' ? '0' : null)).toBe('0');

		await press(header('recent-files'), 300);
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		expect(onLayoutChange.mock.calls[0]![0]).toEqual(togglePanelFolded(base, 'recent-files'));
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('false');
		expect(body('recent-files')).toBeNull();
		expect(screen.queryByTestId('stub-recent-files')).toBeNull();
		expect(body('explorer')).toBeTruthy();

		await press(header('recent-files'), 300);
		expect(onLayoutChange).toHaveBeenCalledTimes(2);
		expect(onLayoutChange.mock.calls[1]![0]).toEqual(base);
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByTestId('stub-recent-files')).toBeTruthy();
	});

	it('畳んだ配置で描かれると中身が無く、見出しは残る(登録簿の見出し)', () => {
		mount({ layout: setPanelFolded(defaultSideLayout(REGISTRY), 'explorer', true) });
		expect(header('explorer').getAttribute('aria-expanded')).toBe('false');
		expect(body('explorer')).toBeNull();
		expect(header('explorer').querySelector('.panel-title')?.textContent?.trim()).toBe('EXPLORER');
		expect(body('recent-files')).toBeTruthy();
	});

	it('目印(.panel-marker)の向きが開閉で変わる(開= #i-chev-d・閉= #i-chev-r)', async () => {
		mount();
		const shape = () => {
			const use = header('explorer').querySelector('.panel-marker use');
			return use?.getAttribute('href') ?? use?.getAttribute('xlink:href') ?? '';
		};
		expect(shape()).toBe('#i-chev-d');
		await press(header('explorer'), 300);
		expect(shape()).toBe('#i-chev-r');
	});

	it('Enter / Space でも畳む / 開く(キーボード)', async () => {
		const { onLayoutChange } = mount();
		await fireEvent.keyDown(header('explorer'), { key: 'Enter' });
		await tick();
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		expect(header('explorer').getAttribute('aria-expanded')).toBe('false');
		await fireEvent.keyDown(header('explorer'), { key: ' ' });
		await tick();
		expect(onLayoutChange).toHaveBeenCalledTimes(2);
		expect(header('explorer').getAttribute('aria-expanded')).toBe('true');
	});

	it('見出しの操作(actions)のクリック(pointerdown / pointerup / click が見出しへバブルしても)では畳まない', async () => {
		const { onLayoutChange } = mount();
		const action = screen.getByTestId('stub-action-recent-files');
		await press(action, 300);
		expect(onLayoutChange).not.toHaveBeenCalled();
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('true');
	});

	it('2px の移動はクリック扱い(畳む)。畳みは Sidebar の中に保存しない(localStorage は空のまま)', async () => {
		const { onLayoutChange } = mount();
		await press(header('explorer'), 300, 298);
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		expect(header('explorer').getAttribute('aria-expanded')).toBe('false');
		expect(localStorage.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// 契約4 の 2 — 見出しの右クリック
// ---------------------------------------------------------------------------

describe('契約4 の 2: 見出しの右クリックに Move to Right Sidebar / Move Up / Move Down / Hide があり、押すと配置が変わる', () => {
	it('左の見出しの右クリック → メニュー(role=menu)に 4 項目がこの順。Move to Left Sidebar は無い', async () => {
		mount();
		expect(menu()).toBeNull();
		await rightClick(header('explorer'));
		expect(menu()).toBeTruthy();
		expect(menuLabels()).toEqual(['Move to Right Sidebar', 'Move Up', 'Move Down', 'Hide']);
		expect(menu()?.textContent ?? '').not.toMatch(CJK);
	});

	it('右の見出しの右クリック → Move to Left Sidebar', async () => {
		mount({ side: 'right', layout: showPanel(defaultSideLayout(REGISTRY), 'marks') });
		await rightClick(header('marks'));
		expect(menuLabels()).toEqual(['Move to Left Sidebar', 'Move Up', 'Move Down', 'Hide']);
	});

	it('Move to Right Sidebar → onLayoutChange(movePanel(layout, id, "right")) が 1 回・メニューが閉じ・左から消える', async () => {
		const { onLayoutChange } = mount();
		const base = defaultSideLayout(REGISTRY);
		await rightClick(header('explorer'));
		await fireEvent.click(menuItem('Move to Right Sidebar') as HTMLElement);
		await tick();
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		expect(onLayoutChange.mock.calls[0]![0]).toEqual(movePanel(base, 'explorer', 'right'));
		expect(menu()).toBeNull();
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['recent-files']);
	});

	it('Move to Left Sidebar(右の marks)→ movePanel(layout, "marks", "left")', async () => {
		const layout = showPanel(defaultSideLayout(REGISTRY), 'marks');
		const { onLayoutChange } = mount({ side: 'right', layout });
		await rightClick(header('marks'));
		await fireEvent.click(menuItem('Move to Left Sidebar') as HTMLElement);
		await tick();
		expect(onLayoutChange.mock.calls[0]![0]).toEqual(movePanel(layout, 'marks', 'left'));
		// 右は表示するものが無くなり collapsed → 描かない
		expect(aside('right')).toBeNull();
	});

	it('Move Down(explorer)→ movePanelDown。描く順が入れ替わる。Move Up(recent-files)→ movePanelUp', async () => {
		const { onLayoutChange } = mount();
		const base = defaultSideLayout(REGISTRY);
		await rightClick(header('explorer'));
		await fireEvent.click(menuItem('Move Down') as HTMLElement);
		await tick();
		expect(onLayoutChange.mock.calls[0]![0]).toEqual(movePanelDown(base, 'explorer'));
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['recent-files', 'explorer']);

		await rightClick(header('explorer'));
		await fireEvent.click(menuItem('Move Up') as HTMLElement);
		await tick();
		expect(onLayoutChange.mock.calls[1]![0]).toEqual(movePanelUp(movePanelDown(base, 'explorer'), 'explorer'));
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['explorer', 'recent-files']);
	});

	it('一番上の Move Up・一番下の Move Down は disabled で、押しても onLayoutChange は呼ばれない', async () => {
		const { onLayoutChange } = mount();
		await rightClick(header('explorer'));
		expect((menuItem('Move Up') as HTMLButtonElement).disabled).toBe(true);
		expect((menuItem('Move Down') as HTMLButtonElement).disabled).toBe(false);
		await fireEvent.click(menuItem('Move Up') as HTMLElement);
		await tick();
		expect(onLayoutChange).not.toHaveBeenCalled();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await tick();
		await rightClick(header('recent-files'));
		expect((menuItem('Move Up') as HTMLButtonElement).disabled).toBe(false);
		expect((menuItem('Move Down') as HTMLButtonElement).disabled).toBe(true);
	});

	it('Hide → hidePanel。そのパネルが消える(置き場は配置に残る)', async () => {
		const { onLayoutChange } = mount();
		const base = defaultSideLayout(REGISTRY);
		await rightClick(header('recent-files'));
		await fireEvent.click(menuItem('Hide') as HTMLElement);
		await tick();
		const next = onLayoutChange.mock.calls[0]![0] as SideLayout;
		expect(next).toEqual(hidePanel(base, 'recent-files'));
		expect(next.sides.left.panels).toContain('recent-files');
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['explorer']);
	});

	it('最後の表示パネルを Hide すると、その側は collapsed になり描かない(契約5 の 4)', async () => {
		const { onLayoutChange } = mount({ layout: hidePanel(defaultSideLayout(REGISTRY), 'recent-files') });
		await rightClick(header('explorer'));
		await fireEvent.click(menuItem('Hide') as HTMLElement);
		await tick();
		expect((onLayoutChange.mock.calls[0]![0] as SideLayout).sides.left.collapsed).toBe(true);
		expect(aside('left')).toBeNull();
	});

	it('Escape で閉じる。別の見出しを右クリックすると開き直す(開くメニューは 1 つ)', async () => {
		mount();
		await rightClick(header('explorer'));
		expect(menu()).toBeTruthy();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await tick();
		expect(menu()).toBeNull();
		await rightClick(header('explorer'));
		await rightClick(header('recent-files'));
		expect(document.querySelectorAll('[data-testid="panel-menu"]')).toHaveLength(1);
		expect((menuItem('Move Down') as HTMLButtonElement).disabled).toBe(true); // recent-files のメニュー
	});

	it('右クリックだけでは畳まない・配置を変えない', async () => {
		const { onLayoutChange } = mount();
		await rightClick(header('explorer'));
		expect(onLayoutChange).not.toHaveBeenCalled();
		expect(header('explorer').getAttribute('aria-expanded')).toBe('true');
	});
});

// ---------------------------------------------------------------------------
// 契約5 の 2 — 境目のつかみ所
// ---------------------------------------------------------------------------

describe('契約5 の 2: パネルの境目のつかみ所(sash)のドラッグで高さが変わる・onDragChange・クリックでは畳まない', () => {
	it('2 つ目以降の表示パネルの前につかみ所がある(1 つ目には無い)。role=separator・横向き・英語の aria-label', () => {
		mount({ layout: showPanel(defaultSideLayout(REGISTRY), 'find-in-folder') });
		expect(sash('explorer')).toBeNull();
		for (const id of ['recent-files', 'find-in-folder'] as PanelId[]) {
			const el = sash(id);
			expect(el, `panel-sash-${id}`).toBeTruthy();
			expect(el?.getAttribute('role')).toBe('separator');
			expect(el?.getAttribute('aria-orientation')).toBe('horizontal');
			expect(el?.getAttribute('aria-label')).toMatch(/^Resize /);
			expect(el?.getAttribute('aria-label') ?? '').not.toMatch(CJK);
			expect(el, 'the sash is not the header').not.toBe(header(id));
		}
	});

	it('1 つしか表示していなければつかみ所は無い', () => {
		mount({ layout: hidePanel(defaultSideLayout(REGISTRY), 'recent-files') });
		expect(document.querySelectorAll('.panel-sash')).toHaveLength(0);
	});

	it('pointerdown → 40px の pointermove → pointerup で onDragChange(true) → onLayoutChange(heights に上下の id)→ onDragChange(false)', async () => {
		const onDragChange = vi.fn<(d: boolean) => void>();
		const { onLayoutChange } = mount({ onDragChange });
		const el = sash('recent-files') as HTMLElement;
		pointer(el, 'pointerdown', 300);
		await tick();
		expect(onDragChange).not.toHaveBeenCalled();
		pointer(el, 'pointermove', 260);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true]);
		pointer(el, 'pointermove', 250);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true]);
		pointer(el, 'pointerup', 250);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		const next = onLayoutChange.mock.calls[0]![0] as SideLayout;
		expect(typeof next.heights.explorer).toBe('number');
		expect(typeof next.heights['recent-files']).toBe('number');
		expect(Number.isFinite(next.heights.explorer)).toBe(true);
		expect(Number.isFinite(next.heights['recent-files'])).toBe(true);
		// 高さ以外は変えない
		expect({ ...next, heights: {} }).toEqual({ ...defaultSideLayout(REGISTRY), heights: {} });
		expect(next.folded).toEqual([]);
	});

	it('つかみ所はドラッグ専用: 0px・2px で離して click まで届いても畳まず、onLayoutChange も onDragChange も呼ばれない', async () => {
		const onDragChange = vi.fn();
		const { onLayoutChange } = mount({ onDragChange });
		await press(sash('recent-files') as HTMLElement, 300);
		await press(sash('recent-files') as HTMLElement, 300, 298);
		expect(onLayoutChange).not.toHaveBeenCalled();
		expect(onDragChange).not.toHaveBeenCalled();
		expect(header('explorer').getAttribute('aria-expanded')).toBe('true');
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('true');
	});

	it('pointercancel でも終わり(onDragChange(false) が 1 回)。2 回続けてドラッグすると true / false が 1 回ずつ', async () => {
		const onDragChange = vi.fn<(d: boolean) => void>();
		mount({ onDragChange });
		const el = sash('recent-files') as HTMLElement;
		pointer(el, 'pointerdown', 300);
		pointer(el, 'pointermove', 260);
		await tick();
		pointer(el, 'pointercancel', 260);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
		pointer(el, 'pointerdown', 300);
		pointer(el, 'pointermove', 340);
		pointer(el, 'pointerup', 340);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true, false, true, false]);
	});

	it('onDragChange を省略してもドラッグで落ちない(onLayoutChange は呼ばれる)', async () => {
		const { onLayoutChange } = mount();
		const el = sash('recent-files') as HTMLElement;
		pointer(el, 'pointerdown', 300);
		pointer(el, 'pointermove', 260);
		pointer(el, 'pointerup', 260);
		await tick();
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// 周回 2(reviewer P2-1・2026-11-30): 見出しの上下ドラッグで高さを変える(要件64 契約6 を第1段でも保つ)
// ---------------------------------------------------------------------------

/**
 * 配線に求める契約(test-writer 決定 2026-11-30・周回 2): パネルの見出し(`panel-header-{id}`)を 3px 以上上下にドラッグすると、
 * その見出しの上の境目(= 上に開いているパネルがあるとき。つかみ所 `panel-sash-{id}` と同じ境目)を `resizePanelBoundary` と
 * 同じ規則で動かす。始まりで `onDragChange(true)`、離したら heights を `onLayoutChange` で報告して `onDragChange(false)`。
 * 3px 未満で離したクリックは今どおり畳む / 開く。一番上のパネルの見出し(上に境目が無い)と、上のパネルが畳んであるときは、
 * ドラッグで何もしない(onDragChange / onLayoutChange を呼ばない・畳みも変えない)。`.panel-actions` の上で始めた押しは対象外。
 */
describe('P2-1(要件64 契約6): 見出しの上下ドラッグで上の境目を動かす', () => {
	it('RECENT FILES の見出しを 40px 上へドラッグ → onDragChange(true)・pointerup で onLayoutChange(heights に explorer と recent-files)・onDragChange(false)。畳まない', async () => {
		const onDragChange = vi.fn<(d: boolean) => void>();
		const { onLayoutChange } = mount({ onDragChange });
		const el = header('recent-files');
		pointer(el, 'pointerdown', 300);
		await tick();
		expect(onDragChange).not.toHaveBeenCalled();
		pointer(el, 'pointermove', 260);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true]);
		expect(onLayoutChange, 'no save while moving').not.toHaveBeenCalled();
		pointer(el, 'pointerup', 260);
		await tick();
		await fireEvent.click(el, { clientX: 20, clientY: 260 });
		await tick();

		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		const next = onLayoutChange.mock.calls[0]![0] as SideLayout;
		expect(typeof next.heights.explorer).toBe('number');
		expect(typeof next.heights['recent-files']).toBe('number');
		expect(next.folded, 'the drag does not fold').toEqual([]);
		expect({ ...next, heights: {} }).toEqual({ ...defaultSideLayout(REGISTRY), heights: {} });
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('true');
		expect(header('explorer').getAttribute('aria-expanded')).toBe('true');
	});

	it('3px 未満(0px・2px)で離したら今どおり畳む / 開く(onDragChange は呼ばれない)', async () => {
		const onDragChange = vi.fn();
		const { onLayoutChange } = mount({ onDragChange });
		await press(header('recent-files'), 300, 298);
		expect(onDragChange).not.toHaveBeenCalled();
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
		expect(onLayoutChange.mock.calls[0]![0]).toEqual(togglePanelFolded(defaultSideLayout(REGISTRY), 'recent-files'));
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('false');
	});

	it('一番上の EXPLORER の見出しのドラッグは何もしない(onDragChange / onLayoutChange 無し・畳みも変わらない)', async () => {
		const onDragChange = vi.fn();
		const { onLayoutChange } = mount({ onDragChange });
		await press(header('explorer'), 300, 260);
		expect(onDragChange).not.toHaveBeenCalled();
		expect(onLayoutChange).not.toHaveBeenCalled();
		expect(header('explorer').getAttribute('aria-expanded')).toBe('true');
	});

	it('上のパネル(EXPLORER)が畳んであるときは、RECENT FILES の見出しのドラッグは何もしない', async () => {
		const onDragChange = vi.fn();
		const { onLayoutChange } = mount({ layout: setPanelFolded(defaultSideLayout(REGISTRY), 'explorer', true), onDragChange });
		await press(header('recent-files'), 300, 260);
		expect(onDragChange).not.toHaveBeenCalled();
		expect(onLayoutChange).not.toHaveBeenCalled();
		expect(header('recent-files').getAttribute('aria-expanded')).toBe('true');
	});

	it('pointercancel でも終わり(onDragChange(false) が 1 回・保存は無し)。見出しの操作(actions)から始めた押しはドラッグにならない', async () => {
		const onDragChange = vi.fn<(d: boolean) => void>();
		const { onLayoutChange } = mount({ onDragChange });
		const el = header('recent-files');
		pointer(el, 'pointerdown', 300);
		pointer(el, 'pointermove', 260);
		await tick();
		pointer(el, 'pointercancel', 260);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
		expect(onLayoutChange).not.toHaveBeenCalled();

		const action = screen.getByTestId('stub-action-recent-files');
		pointer(action, 'pointerdown', 300);
		pointer(action, 'pointermove', 260);
		pointer(action, 'pointerup', 260);
		await tick();
		expect(onDragChange.mock.calls.map((c) => c[0])).toEqual([true, false]);
		expect(onLayoutChange).not.toHaveBeenCalled();
	});

	it('見出しのドラッグの結果はつかみ所のドラッグと同じ形(heights の鍵の集合が同じ)', async () => {
		const first = mount();
		await press(sash('recent-files') as HTMLElement, 300, 260);
		const viaSash = first.onLayoutChange.mock.calls[0]![0] as SideLayout;
		cleanup();
		const second = mount();
		await press(header('recent-files'), 300, 260);
		const viaHeader = second.onLayoutChange.mock.calls[0]![0] as SideLayout;
		expect(Object.keys(viaHeader.heights).sort()).toEqual(Object.keys(viaSash.heights).sort());
	});
});

// ---------------------------------------------------------------------------
// 他の窓の変更に追う(配置の差し替えで描き直す)・保存に触れない
// ---------------------------------------------------------------------------

describe('契約4 の 5: 配置(prop)が差し替わると描き直す(他の窓の storage イベントをページが写す経路)', () => {
	it('setLayout(新しい配置) → パネルの順・有無・畳みが追う', async () => {
		const { component } = mount();
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['explorer', 'recent-files']);
		let next = movePanelUp(defaultSideLayout(REGISTRY), 'recent-files');
		next = showPanel(next, 'find-in-folder');
		next = setPanelFolded(next, 'explorer', true);
		component.setLayout(next);
		await tick();
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(visiblePanels(next, 'left'));
		expect(sections().map((s) => s.getAttribute('data-panel'))).toEqual(['recent-files', 'explorer', 'find-in-folder']);
		expect(header('explorer').getAttribute('aria-expanded')).toBe('false');
		expect(body('explorer')).toBeNull();
	});

	it('Sidebar は localStorage / sessionStorage に触れない(ソース走査と実行の両方)', async () => {
		const src = readFileSync(resolve(__dirname, 'Sidebar.svelte'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
		expect(src).not.toMatch(/(local|session)Storage/);
		mount();
		await press(header('explorer'), 300);
		await rightClick(header('recent-files'));
		await fireEvent.click(menuItem('Hide') as HTMLElement);
		expect(localStorage.length).toBe(0);
		expect(sessionStorage.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// 契約22 — 印刷では描かない(print.css は無改変)
// ---------------------------------------------------------------------------

describe('契約22(印刷の中身): Sidebar.svelte の <style> が @media print で .sidebar を隠す(print.css は触らない)', () => {
	it('<style> に @media print { … .sidebar … display: none … } がある', () => {
		const src = readFileSync(resolve(__dirname, 'Sidebar.svelte'), 'utf-8');
		const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(src);
		expect(style, 'Sidebar.svelte has a <style> block').toBeTruthy();
		const css = (style as RegExpExecArray)[1].replace(/\/\*[\s\S]*?\*\//g, '');
		const printBlocks = [...css.matchAll(/@media\s+print\s*\{([\s\S]*?)\}\s*\}/g)].map((m) => m[1]);
		expect(printBlocks.length, 'an @media print block').toBeGreaterThan(0);
		const hides = printBlocks.some((block) => /\.sidebar\b[^{]*\{[^}]*display\s*:\s*none/.test(block));
		expect(hides, '@media print hides .sidebar').toBe(true);
	});

	it('src/styles/print.css は要件92 第1段で触らない(.sidebar の規則を足していない=SHA は AC-56-16 のまま)', () => {
		const css = readFileSync(resolve(__dirname, '../../styles/print.css'), 'utf-8');
		expect(css).not.toMatch(/\.sidebar\b/);
		expect(css).not.toMatch(/\.side-divider\b/);
	});
});
