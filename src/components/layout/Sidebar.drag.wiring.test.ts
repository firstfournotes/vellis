/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 契約4 の 3・起案時判断 (al)(am))—
 * **パネルの見出しのドラッグで左右の側へ・並べ替え**(component プロジェクト・JSDOM。左右 2 つの Sidebar を置く)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - 見出し(`[data-testid="panel-header-{id}"]`)の pointerdown の後、**横に**(|dx| ≥ |dy|)3px 以上動いたら
 *   `dragSession.start({ kind: 'panel', panelId, side })`。縦に先に 3px 動いたら従来どおり上の境目のドラッグ(要件64 契約6・
 *   Sidebar.wiring.test.ts の P2-1 はそのまま)で、パネルのドラッグは始まらない
 * - セッションの間、各 Sidebar は pointermove の位置を自分の `aside`(rect)と表示中の見出し(headers・上から順)の
 *   `getBoundingClientRect()` で `panelDropTarget` に当て、自分の側なら印((al))= `aside` の中に 1 つ `[data-testid="drop-indicator"]`
 *   `data-kind="line"` `data-index`(差し込みの位置)。先が無ければ印は出さない
 * - pointerup: 自分の側に先があれば `onLayoutChange(movePanelTo(layout, panelId, side, index))` を 1 回。無ければ何もしない。
 *   Escape / pointercancel / 外で離す → 何もしない。終わったらセッションは null
 * - 見出しのクリック(3px 未満)は畳む / 開くのまま
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 見出しの縦のドラッグは要件64 契約6 の「上の境目を動かす」が既にあるので、**向きで分ける**(横= パネルを移す・縦= 境目)。
 *   段の表の文言も「パネルの見出しを左右へ」。同じ側の並べ替えは、横に動かし始めてから縦に運べばできる(Move Up / Down の
 *   メニューも残る)
 * - 隠れている側(aside が無い)には落とせない(落とす先が画面に無い)。Show Right Sidebar で出してから
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/stores/drag.svelte.ts` が無い → import で落ち、ファイル全体が赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import SidebarHarness from './__fixtures__/SidebarHarness.svelte';
import * as dragStore from '../../stores/drag.svelte';
import { panelRegistry, type PanelId, type Side } from '$lib/layout/panel-registry';
import { defaultSideLayout, movePanel, visiblePanels, type SideLayout } from '$lib/layout/side-layout';

type Session = { readonly current: unknown; start(payload: unknown): void; end(): void };
const dragSession = (dragStore as unknown as { dragSession: Session }).dragSession;

// 要件95 の tmux のパネル(既定で右)に合わせて始めの配置から外した(2026-12-06・main の取り込み)。
// このテストは「右の aside が空」から始まる落とし先の index(0)と movePanelTo の結果を固定しているので、要件92 の 4 行で導く
// (Sidebar.wiring.test.ts と同じ扱い)。tmux の既定の配置は panel-registry.req95.acceptance.test.ts が見る。
// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿に agents(右・既定で表示・tmux の前)が増えたので、tmux と同じく除いて導く。agents の既定の配置は panel-registry.req102.acceptance.test.ts が見る。
const REGISTRY = panelRegistry(() => true).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く

const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

// ---------------------------------------------------------------------------
// 矩形の偽装: 左の aside = x 0..250・右の aside = x 750..1000・高さ 600。見出しは section の順に 300px おき・高さ 28
// ---------------------------------------------------------------------------

type R = { x: number; y: number; width: number; height: number };
const domRect = (r: R): DOMRect =>
	({ x: r.x, y: r.y, width: r.width, height: r.height, left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, toJSON: () => r }) as DOMRect;
const ASIDE: Record<Side, R> = { left: { x: 0, y: 0, width: 250, height: 600 }, right: { x: 750, y: 0, width: 250, height: 600 } };

function fakeRect(this: Element): DOMRect {
	const aside = this.closest('aside.sidebar') as HTMLElement | null;
	if (!aside) return domRect({ x: 0, y: 0, width: 0, height: 0 });
	const side = (aside.dataset.side ?? 'left') as Side;
	const base = ASIDE[side];
	if (this === aside || this.classList.contains('panel-stack')) return domRect(base);
	const section = this.closest('section.panel-section');
	if (!section) return domRect(base);
	const sections = [...aside.querySelectorAll('section.panel-section')];
	const i = sections.indexOf(section);
	if (this === section) return domRect({ x: base.x, y: i * 300, width: base.width, height: 300 });
	if (this.classList.contains('panel-header') || this.closest('.panel-header')) return domRect({ x: base.x, y: i * 300, width: base.width, height: 28 });
	return domRect({ x: base.x, y: i * 300 + 28, width: base.width, height: 272 });
}
let originalRect: typeof Element.prototype.getBoundingClientRect;

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';
function pointer(el: Element, type: PointerType, x: number, y: number, extra: Record<string, unknown> = {}) {
	const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
	const init: Record<string, unknown> = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: x,
		clientY: y,
		button: 0,
		buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
		pointerId: 1,
		pointerType: 'mouse',
		isPrimary: true,
		...extra
	};
	el.dispatchEvent(new Ctor(type, init as MouseEventInit));
}

/** 左右の Sidebar を同じ配置で置く(ページが 2 つ置くのと同じ)。 */
function mountBoth(layout: SideLayout = defaultSideLayout(REGISTRY)) {
	const onLeft = vi.fn<(next: SideLayout) => void>();
	const onRight = vi.fn<(next: SideLayout) => void>();
	render(SidebarHarness, { props: { side: 'left', layout, panels: REGISTRY, width: 250, onLayoutChange: onLeft } as never });
	render(SidebarHarness, { props: { side: 'right', layout, panels: REGISTRY, width: 250, onLayoutChange: onRight } as never });
	return { layout, onLeft, onRight };
}

const aside = (side: Side) => screen.getByTestId(`sidebar-${side}`) as HTMLElement;
const header = (id: PanelId) => screen.getByTestId(`panel-header-${id}`) as HTMLElement;
const allIndicators = () => document.querySelectorAll('[data-testid="drop-indicator"]');

/** 見出しを掴んで横に 3px(dy=0)動かし、セッションを始める。 */
async function grabHeader(id: PanelId, x: number, y: number) {
	const el = header(id);
	pointer(el, 'pointerdown', x, y);
	pointer(el, 'pointermove', x + 3, y);
	await tick();
	return el;
}

beforeEach(() => {
	originalRect = Element.prototype.getBoundingClientRect;
	Element.prototype.getBoundingClientRect = fakeRect;
});

afterEach(() => {
	dragSession?.end?.();
	cleanup();
	Element.prototype.getBoundingClientRect = originalRect;
	vi.clearAllMocks();
});

describe('(am) 始まり: 見出しを横に 3px 動かすと panel のセッション。縦なら始まらない(境目のドラッグのまま)', () => {
	it('explorer の見出しを横に 2px → 無し・3px → { kind: panel, panelId: explorer, side: left }', async () => {
		mountBoth();
		const el = header('explorer');
		pointer(el, 'pointerdown', 100, 10);
		pointer(el, 'pointermove', 102, 10);
		await tick();
		expect(dragSession.current).toBeNull();
		pointer(el, 'pointermove', 103, 10);
		await tick();
		expect(dragSession.current).toEqual({ kind: 'panel', panelId: 'explorer', side: 'left' });
	});
	it('縦に 5px(横 0)→ セッションは始まらない', async () => {
		mountBoth();
		const el = header('recent-files');
		pointer(el, 'pointerdown', 100, 310);
		pointer(el, 'pointermove', 100, 315);
		await tick();
		expect(dragSession.current).toBeNull();
		pointer(el, 'pointerup', 100, 315);
		await tick();
	});
	it('3px 未満で離す → クリック(畳む)のまま・onLayoutChange は folded の変化', async () => {
		const { onLeft } = mountBoth();
		const el = header('explorer');
		pointer(el, 'pointerdown', 100, 10);
		pointer(el, 'pointermove', 101, 10);
		pointer(el, 'pointerup', 101, 10);
		await fireEvent.click(el, { clientX: 101, clientY: 10 });
		await tick();
		expect(dragSession.current).toBeNull();
		expect(onLeft).toHaveBeenCalledTimes(1);
		expect(onLeft.mock.calls[0][0].folded).toContain('explorer');
	});
});

describe('契約4 の 3: 右の Sidebar に落とす → 右の onLayoutChange(movePanelTo の結果)。印は線', () => {
	it('explorer を右の aside(空)へ → 印 line・index 0。離すと右の onLayoutChange: 右 [explorer]・左 [recent-files]', async () => {
		const { layout, onLeft, onRight } = mountBoth();
		const el = await grabHeader('explorer', 100, 10);
		pointer(el, 'pointermove', 800, 300);
		await tick();
		const ind = aside('right').querySelector<HTMLElement>('[data-testid="drop-indicator"]');
		expect(ind).not.toBeNull();
		expect(ind!.dataset.kind).toBe('line');
		expect(ind!.dataset.index).toBe('0');
		expect(allIndicators()).toHaveLength(1);
		pointer(el, 'pointerup', 800, 300);
		await tick();
		expect(onRight).toHaveBeenCalledTimes(1);
		const next = onRight.mock.calls[0][0];
		expect(visiblePanels(next, 'right')).toEqual(['explorer']);
		expect(visiblePanels(next, 'left')).toEqual(['recent-files']);
		expect(next.sides.right.collapsed).toBe(false);
		expect(next).toEqual(movePanel(layout, 'explorer', 'right'));
		expect(onLeft).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
		expect(allIndicators()).toHaveLength(0);
	});
	it('右に 1 つある状態で左の recent-files を右の上(index 0)へ → 右 [recent-files, explorer]', async () => {
		const layout = movePanel(defaultSideLayout(REGISTRY), 'explorer', 'right');
		const { onRight } = mountBoth(layout);
		expect(visiblePanels(layout, 'right')).toEqual(['explorer']);
		const el = await grabHeader('recent-files', 100, 10);
		pointer(el, 'pointermove', 800, 5); // 右の explorer の見出し(y 0..28・中心 14)より上
		await tick();
		expect(aside('right').querySelector<HTMLElement>('[data-testid="drop-indicator"]')!.dataset.index).toBe('0');
		pointer(el, 'pointerup', 800, 5);
		await tick();
		expect(visiblePanels(onRight.mock.calls[0][0], 'right')).toEqual(['recent-files', 'explorer']);
		expect(visiblePanels(onRight.mock.calls[0][0], 'left')).toEqual([]);
	});
	it('同じ側で並べ替え: recent-files を横に動かしてから explorer の見出しより上へ → 左 [recent-files, explorer]', async () => {
		const { onLeft, onRight } = mountBoth();
		const el = await grabHeader('recent-files', 100, 310);
		pointer(el, 'pointermove', 100, 5);
		await tick();
		const ind = aside('left').querySelector<HTMLElement>('[data-testid="drop-indicator"]');
		expect(ind!.dataset).toMatchObject({ kind: 'line', index: '0' });
		pointer(el, 'pointerup', 100, 5);
		await tick();
		expect(onLeft).toHaveBeenCalledTimes(1);
		expect(visiblePanels(onLeft.mock.calls[0][0], 'left')).toEqual(['recent-files', 'explorer']);
		expect(onRight).not.toHaveBeenCalled();
	});
	it('同じ側の自分の位置(前後)に落とす → onLayoutChange は呼ばない', async () => {
		const { onLeft, onRight } = mountBoth();
		const el = await grabHeader('explorer', 100, 10);
		pointer(el, 'pointermove', 100, 100); // explorer(中心 14)より下・recent-files(中心 314)より上 → index 1 = 自分の直後
		pointer(el, 'pointerup', 100, 100);
		await tick();
		expect(onLeft).not.toHaveBeenCalled();
		expect(onRight).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
	});
});

describe('(aj)(am) 外・Escape・pointercancel → 何も変えない', () => {
	it('中央(どちらの aside でもない x=500)で離す → onLayoutChange 無し・セッション終わり・印無し', async () => {
		const { onLeft, onRight } = mountBoth();
		const el = await grabHeader('explorer', 100, 10);
		pointer(el, 'pointermove', 500, 300);
		await tick();
		expect(allIndicators()).toHaveLength(0);
		pointer(el, 'pointerup', 500, 300);
		await tick();
		expect(onLeft).not.toHaveBeenCalled();
		expect(onRight).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
	});
	it('Escape → セッション終わり・印消える・その後の pointerup で何も起きない', async () => {
		const { onLeft, onRight } = mountBoth();
		const el = await grabHeader('explorer', 100, 10);
		pointer(el, 'pointermove', 800, 300);
		await tick();
		expect(allIndicators()).toHaveLength(1);
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await tick();
		expect(dragSession.current).toBeNull();
		expect(allIndicators()).toHaveLength(0);
		pointer(el, 'pointerup', 800, 300);
		await tick();
		expect(onLeft).not.toHaveBeenCalled();
		expect(onRight).not.toHaveBeenCalled();
	});
	it('pointercancel → 何も変えない', async () => {
		const { onLeft, onRight } = mountBoth();
		const el = await grabHeader('explorer', 100, 10);
		pointer(el, 'pointermove', 800, 300);
		pointer(el, 'pointercancel', 800, 300);
		await tick();
		expect(onLeft).not.toHaveBeenCalled();
		expect(onRight).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
		expect(allIndicators()).toHaveLength(0);
	});
	it('右の aside が無い(右だけ描かれていない)→ 右へは落とせない(左の onLayoutChange も呼ばれない)', async () => {
		const onLeft = vi.fn();
		render(SidebarHarness, { props: { side: 'left', layout: defaultSideLayout(REGISTRY), panels: REGISTRY, width: 250, onLayoutChange: onLeft } as never });
		const el = await grabHeader('explorer', 100, 10);
		pointer(el, 'pointermove', 800, 300);
		pointer(el, 'pointerup', 800, 300);
		await tick();
		expect(onLeft).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
	});
});
