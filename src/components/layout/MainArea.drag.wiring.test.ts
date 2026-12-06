/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段・契約11 の 5【第4段】・起案時判断 (ah)(ai)(aj)(al)(am)・(p))—
 * **MainArea のドラッグの配線**(component プロジェクト・JSDOM)。
 *
 * ドラッグはアプリの中のポインタ追跡((p) 確定: HTML5 の DnD を使わない。`drag_drop_enabled = false` と file-drop-guard はそのまま)。
 * 掴む側(タブ・パネルの見出し・ツリーの行)は 3px 動いたら `dragSession.start(payload)` を呼び、受ける側(MainArea / Sidebar)は
 * セッションがある間ポインタの位置を見て落とす先(`$lib/layout/drop-target`)を求め、印を描き、離したら `onDrop` を呼ぶ。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // src/stores/drag.svelte.ts(新規)
 * export type DragPayload =
 *   | { kind: 'tab'; tabId: TabId; groupId: GroupId }
 *   | { kind: 'panel'; panelId: PanelId; side: Side }
 *   | { kind: 'tree'; uri: string; entryKind: 'file' | 'dir' };
 * export const dragSession: { readonly current: DragPayload | null; start(payload: DragPayload): void; end(): void };
 * // src/components/layout/MainArea.svelte の新しい props
 * onDrop?: (payload: DragPayload, target: GroupDropTarget, copy: boolean) => void;   // copy = 離したときの Option((ai))
 * onToggleMaximize?: (groupId: GroupId) => void;                                       // MainArea.maximize.wiring.test.ts
 * ```
 *
 * 配線の規則:
 * - タブの `pointerdown`(左ボタン)の後、`pointermove` で 3px 以上動いたら `dragSession.start({ kind: 'tab', tabId, groupId })`((am))。
 *   3px 未満ではセッションも印も無い(クリック=表にする、はそのまま)。タブに HTML5 の `draggable="true"` は付けない
 * - セッションの間、MainArea は `pointermove`(window / document で受ける。掴んだ要素の上で起きた move も泡で届く)の位置から
 *   `dropTargetAt(各グループの GroupHitArea, point, canSplit)` を求める。GroupHitArea は `.group`(rect)・その `.tab-strip`(strip)・
 *   その中の `.tab`(tabs・並びの順)の `getBoundingClientRect()`。canSplit は `area` prop(契約11 の 3)
 * - 印((al)): `.main-area` の中に 1 つだけ `[data-testid="drop-indicator"]`。`data-kind="line"`(tabs= 差し込みの線・`data-index`)か
 *   `data-kind="overlay"`(edge / center= 半透明の面)。`data-group` = 先のグループ・`data-side` = 'left'|'right'|'top'|'bottom'|'center'。
 *   先が無い(グループの外)なら印は出さない。色は `--color-accent`(走査は drop.page-wiring.acceptance.test.ts)
 * - `pointerup`: 先があれば `onDrop(payload, target, event.altKey)` を 1 回呼び、`dragSession.end()`。先が無い(窓の外・StatusBar・
 *   サイドバーなど=(aj)(am))なら onDrop を呼ばず end()。`pointercancel` と Escape(keydown)も呼ばず end()。印は消える
 * - 自分のグループの center に落とすのは onDrop に渡してよい(純関数が同じ参照を返す)。自分のリストは並べ替え(tabs)
 * - 掴む側は start のときにポインタを捕まえる(setPointerCapture)。窓の外で離しても pointerup が届く
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - HTML5 DnD ではなくポインタ追跡((p) 確定の確認): 印を自分で描ける・Escape と窓の外を自分で決められる・Option の複製で
 *   カーソルが OS の「コピー」に化けない・`drag_drop_enabled = false` の下で `dataTransfer` の挙動に依存しない。
 *   第3段a の同じグループの並べ替え(HTML5)も同じ仕組みに乗せ替える(group-tree.page-wiring の `draggable` の行は改めた)
 * - 掴む・受けるの橋は store(`dragSession`)1 つ。Explorer → MainArea・左の Sidebar → 右の Sidebar のように部品をまたぐため
 * - 受ける側は window / document の pointermove / pointerup を見る(掴んだ要素がポインタを捕まえていても泡は document まで上がる)
 * - 印は DOM の属性(kind / group / side / index)で判定し、px の位置は判定しない(見た目=使ってから直す)
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/stores/drag.svelte.ts` が無い → import で落ち、ファイル全体が赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet, tick, type Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import * as dragStore from '../../stores/drag.svelte';
import { activeTab, emptyWorkspace, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { leafOrder, splitGroup, type Size } from '$lib/layout/group-tree';

type DragPayload = { kind: 'tab'; tabId: string; groupId: string } | { kind: 'tree'; uri: string; entryKind: 'file' | 'dir' };
type Session = { readonly current: DragPayload | null; start(payload: DragPayload): void; end(): void };
const dragSession = (dragStore as unknown as { dragSession: Session }).dragSession;

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';
const FILE = 'file:///Users/a/notes/plan.md';

// JSDOM は pointer capture を実装していない。
const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

// ---------------------------------------------------------------------------
// 矩形の偽装: 中央領域 800×400・グループは左から 400px ずつ・リストは上 28px・タブは 100px ずつ
// ---------------------------------------------------------------------------

const MAIN_W = 800;
const MAIN_H = 400;
const STRIP_H = 28;
const TAB_W = 100;

type R = { x: number; y: number; width: number; height: number };
const domRect = (r: R): DOMRect =>
	({ x: r.x, y: r.y, width: r.width, height: r.height, left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height, toJSON: () => r }) as DOMRect;

function groupRectOf(group: Element): R {
	const groups = [...document.querySelectorAll('.main-area .group')];
	const n = Math.max(groups.length, 1);
	const w = MAIN_W / n;
	return { x: groups.indexOf(group) * w, y: 0, width: w, height: MAIN_H };
}

function fakeRect(this: Element): DOMRect {
	const el = this;
	if (el.classList.contains('main-area')) return domRect({ x: 0, y: 0, width: MAIN_W, height: MAIN_H });
	const group = el.closest('.group');
	if (!group) return domRect({ x: 0, y: 0, width: 0, height: 0 });
	const g = groupRectOf(group);
	if (el === group) return domRect(g);
	if (el.classList.contains('tab-strip')) return domRect({ ...g, height: STRIP_H });
	if (el.classList.contains('tab')) {
		const strip = el.closest('.tab-strip')!;
		const tabs = [...strip.querySelectorAll('.tab')];
		return domRect({ x: g.x + tabs.indexOf(el) * TAB_W, y: 0, width: TAB_W, height: STRIP_H });
	}
	if (el.closest('.tab-strip')) return (el.closest('.tab') as Element | null)?.getBoundingClientRect() ?? domRect({ ...g, height: STRIP_H });
	if (el.classList.contains('group-body') || el.closest('.group-body')) return domRect({ x: g.x, y: STRIP_H, width: g.width, height: g.height - STRIP_H });
	return domRect(g);
}

let originalRect: typeof Element.prototype.getBoundingClientRect;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const content = createRawSnippet<[Tab, boolean]>((tab, focused) => ({
	render: () => `<div data-testid="content-${tab().id}" data-focused="${focused()}"></div>`
}));
const kept = createRawSnippet<[Tab, boolean]>((tab) => ({ render: () => `<div data-testid="kept-${tab().id}"></div>` }));

function mountMainArea(ws: Workspace, extra: Record<string, unknown> = {}) {
	const onDrop = vi.fn();
	const onReorder = vi.fn();
	const onActivate = vi.fn();
	const utils = render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: {
			ws,
			isDirty: () => false,
			onActivate,
			onClose: vi.fn(),
			onMenu: vi.fn(),
			content,
			kept,
			onFocusGroup: vi.fn(),
			onResizeSplit: vi.fn(),
			onEqualizeSplit: vi.fn(),
			onReorder,
			onDrop,
			...extra
		}
	});
	return { ...utils, onDrop, onReorder, onActivate };
}

/** 左 [A, C](A 表)| 右 [B](右フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string; a: string; b: string; c: string } {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws.focused;
	const a = activeTab(ws).id;
	ws = openDocument(ws, C, 'new-tab', clean).workspace;
	const c = activeTab(ws).id;
	ws = { ...ws, groups: { ...ws.groups, [left]: { ...ws.groups[left], active: a } } };
	const split = splitGroup(ws, left, 'right');
	ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId, a, b: activeTab(ws).id, c };
}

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

const tab = (id: string) => screen.getByTestId(`tab-${id}`);
const indicator = () => document.querySelector<HTMLElement>('[data-testid="drop-indicator"]');
const indicators = () => document.querySelectorAll('[data-testid="drop-indicator"]');

/** タブを掴んで 3px 動かし、セッションを始める(move は掴んだ要素の上で起こす=泡で document / window へ上がる)。 */
async function grabTab(id: string, x: number, y: number) {
	const el = tab(id);
	pointer(el, 'pointerdown', x, y);
	pointer(el, 'pointermove', x + 3, y);
	await tick();
	return el;
}

async function moveTo(el: Element, x: number, y: number) {
	pointer(el, 'pointermove', x, y);
	await tick();
}

async function releaseAt(el: Element, x: number, y: number, extra: Record<string, unknown> = {}) {
	pointer(el, 'pointerup', x, y, extra);
	await tick();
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

// ---------------------------------------------------------------------------
// (am) 3px で始まる・HTML5 DnD ではない
// ---------------------------------------------------------------------------

describe('(am)・(p): タブのドラッグはポインタ追跡で、3px 動いたら始まる', () => {
	it('pointerdown だけ・2px の move → セッション無し・印無し。3px → dragSession.current = { kind: tab, tabId, groupId }', async () => {
		const { ws, left, a } = twoColumns();
		mountMainArea(ws);
		expect(dragSession.current).toBeNull();
		const el = tab(a);
		pointer(el, 'pointerdown', 50, 10);
		pointer(el, 'pointermove', 52, 10);
		await tick();
		expect(dragSession.current).toBeNull();
		expect(indicator()).toBeNull();
		pointer(el, 'pointermove', 53, 10);
		await tick();
		expect(dragSession.current).toEqual({ kind: 'tab', tabId: a, groupId: left });
	});
	it('タブに HTML5 の draggable="true" は無い', () => {
		const { ws, a, b } = twoColumns();
		mountMainArea(ws);
		expect(tab(a).getAttribute('draggable')).not.toBe('true');
		expect(tab(b).getAttribute('draggable')).not.toBe('true');
	});
	it('右ボタンの pointerdown からは始まらない', async () => {
		const { ws, a } = twoColumns();
		mountMainArea(ws);
		const el = tab(a);
		pointer(el, 'pointerdown', 50, 10, { button: 2, buttons: 2 });
		pointer(el, 'pointermove', 80, 10, { buttons: 2 });
		await tick();
		expect(dragSession.current).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// (al) 印
// ---------------------------------------------------------------------------

describe('(al) 印: 差し込みは線(line)・割る / 入るは半透明の面(overlay)。1 つだけ・先が無ければ出ない', () => {
	it('右のグループの真ん中 → overlay・data-group=右・data-side=center', async () => {
		const { ws, right, a } = twoColumns();
		mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 600, 200);
		const ind = indicator();
		expect(ind).not.toBeNull();
		expect(ind!.dataset.kind).toBe('overlay');
		expect(ind!.dataset.group).toBe(right);
		expect(ind!.dataset.side).toBe('center');
		expect(indicators()).toHaveLength(1);
		expect(ind!.closest('.main-area')).not.toBeNull();
	});
	it('右のグループの左の帯 → overlay・side=left。下の帯 → side=bottom', async () => {
		const { ws, right, a } = twoColumns();
		mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 430, 200);
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: right, side: 'left' });
		await moveTo(el, 600, 390);
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: right, side: 'bottom' });
	});
	it('右のリストの上(B の右側)→ line・data-index=1。左の自分のリスト(A と C の間より右)→ line・index=1', async () => {
		const { ws, left, right, a } = twoColumns();
		mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 510, 10);
		expect(indicator()!.dataset).toMatchObject({ kind: 'line', group: right, index: '1' });
		await moveTo(el, 120, 10);
		expect(indicator()!.dataset).toMatchObject({ kind: 'line', group: left, index: '1' });
		expect(indicators()).toHaveLength(1);
	});
	it('グループの外(x < 0)→ 印は無い。戻れば出る', async () => {
		const { ws, a } = twoColumns();
		mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 600, 200);
		expect(indicator()).not.toBeNull();
		await moveTo(el, -50, 200);
		expect(indicator()).toBeNull();
		await moveTo(el, 600, 200);
		expect(indicator()).not.toBeNull();
	});
	it('契約11 の 3: area が狭くて右に割れない → 右の帯でも overlay の side は center(端ではない)。下は割れるので bottom', async () => {
		const { ws, right, a } = twoColumns();
		const area: Size = { width: 700, height: 400 }; // 3 列 = 233px < 240
		mountMainArea(ws, { area });
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 780, 200);
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: right, side: 'center' });
		await moveTo(el, 600, 390);
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: right, side: 'bottom' });
	});
});

// ---------------------------------------------------------------------------
// 離す: onDrop・Option・外・Escape
// ---------------------------------------------------------------------------

describe('離す: 先があれば onDrop(payload, target, copy) を 1 回、セッションは終わり印は消える', () => {
	it('右の真ん中で離す → onDrop({tab}, {center, right}, false)', async () => {
		const { ws, left, right, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 600, 200);
		await releaseAt(el, 600, 200);
		expect(onDrop).toHaveBeenCalledTimes(1);
		expect(onDrop).toHaveBeenCalledWith({ kind: 'tab', tabId: a, groupId: left }, { kind: 'center', groupId: right }, false);
		expect(dragSession.current).toBeNull();
		expect(indicator()).toBeNull();
	});
	it('右の左の帯で離す → target は edge left。右のリストの上で離す → tabs index 1', async () => {
		const { ws, right, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		let el = await grabTab(a, 50, 10);
		await moveTo(el, 430, 200);
		await releaseAt(el, 430, 200);
		expect(onDrop.mock.calls[0][1]).toEqual({ kind: 'edge', groupId: right, side: 'left' });
		onDrop.mockClear();
		el = await grabTab(a, 50, 10);
		await moveTo(el, 510, 10);
		await releaseAt(el, 510, 10);
		expect(onDrop.mock.calls[0][1]).toEqual({ kind: 'tabs', groupId: right, index: 1 });
	});
	it('自分のリストの上で離す → tabs(同じグループ・index)で onDrop(並べ替えは純関数側)', async () => {
		const { ws, left, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 190, 10);
		await releaseAt(el, 190, 10);
		expect(onDrop).toHaveBeenCalledWith({ kind: 'tab', tabId: a, groupId: left }, { kind: 'tabs', groupId: left, index: 2 }, false);
	});
	it('(ai) Option を押して離す → copy = true', async () => {
		const { ws, right, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 600, 200);
		await releaseAt(el, 600, 200, { altKey: true });
		expect(onDrop).toHaveBeenCalledWith(expect.objectContaining({ kind: 'tab', tabId: a }), { kind: 'center', groupId: right }, true);
	});
	it('(aj)(am) 先の無いところ(窓の外・下の StatusBar の位置)で離す → onDrop を呼ばず、セッションは終わる', async () => {
		const { ws, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		let el = await grabTab(a, 50, 10);
		await moveTo(el, -50, 200);
		await releaseAt(el, -50, 200);
		expect(onDrop).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
		el = await grabTab(a, 50, 10);
		await moveTo(el, 300, 450); // 中央領域の下(StatusBar)
		await releaseAt(el, 300, 450);
		expect(onDrop).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
		expect(indicator()).toBeNull();
	});
	it('(am) Escape → セッションは終わり印は消え、その後に離しても onDrop は呼ばれない', async () => {
		const { ws, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 600, 200);
		expect(indicator()).not.toBeNull();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await tick();
		expect(dragSession.current).toBeNull();
		expect(indicator()).toBeNull();
		await releaseAt(el, 600, 200);
		expect(onDrop).not.toHaveBeenCalled();
	});
	it('pointercancel → 何もせず終わる', async () => {
		const { ws, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		const el = await grabTab(a, 50, 10);
		await moveTo(el, 600, 200);
		pointer(el, 'pointercancel', 600, 200);
		await tick();
		expect(onDrop).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
		expect(indicator()).toBeNull();
	});
	it('ドラッグが無ければ pointerup で onDrop は呼ばれない(クリックのまま)', async () => {
		const { ws, a } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		const el = tab(a);
		pointer(el, 'pointerdown', 50, 10);
		pointer(el, 'pointerup', 51, 10);
		await tick();
		expect(onDrop).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// (ah) ツリーからのドラッグ(他の部品が始めたセッション)を受ける
// ---------------------------------------------------------------------------

describe('(ah) ツリーの行のセッション(dragSession.start が外で呼ばれた)を MainArea が受ける', () => {
	const tree = { kind: 'tree' as const, uri: FILE, entryKind: 'file' as const };

	it('右の真ん中に動かすと overlay、離すと onDrop(tree, center 右, false)', async () => {
		const { ws, right } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		dragSession.start(tree);
		await tick();
		pointer(document.body, 'pointermove', 600, 200);
		await tick();
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: right, side: 'center' });
		pointer(document.body, 'pointerup', 600, 200);
		await tick();
		expect(onDrop).toHaveBeenCalledWith(tree, { kind: 'center', groupId: right }, false);
		expect(dragSession.current).toBeNull();
		expect(indicator()).toBeNull();
	});
	it('左の上の帯 → edge top で onDrop。リストの上 → tabs', async () => {
		const { ws, left } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		dragSession.start(tree);
		await tick();
		pointer(document.body, 'pointermove', 200, 40);
		await tick();
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: left, side: 'top' });
		pointer(document.body, 'pointerup', 200, 40);
		await tick();
		expect(onDrop).toHaveBeenCalledWith(tree, { kind: 'edge', groupId: left, side: 'top' }, false);
		onDrop.mockClear();
		dragSession.start(tree);
		await tick();
		pointer(document.body, 'pointermove', 10, 10);
		pointer(document.body, 'pointerup', 10, 10);
		await tick();
		expect(onDrop).toHaveBeenCalledWith(tree, { kind: 'tabs', groupId: left, index: 0 }, false);
	});
	it('先の無いところで離す → onDrop 無し・セッションは終わる', async () => {
		const { ws } = twoColumns();
		const { onDrop } = mountMainArea(ws);
		dragSession.start(tree);
		await tick();
		pointer(document.body, 'pointermove', 900, 200);
		pointer(document.body, 'pointerup', 900, 200);
		await tick();
		expect(onDrop).not.toHaveBeenCalled();
		expect(dragSession.current).toBeNull();
	});
	it('セッションの外で pointermove が起きても印は出ない', async () => {
		const { ws } = twoColumns();
		mountMainArea(ws);
		pointer(document.body, 'pointermove', 600, 200);
		await tick();
		expect(indicator()).toBeNull();
	});
	it('グループの数が変わっても葉の順で受ける(3 グループ目)', async () => {
		const { ws: ws0, right } = twoColumns();
		const split = splitGroup(ws0, right, 'right');
		const ws = split.workspace;
		const { onDrop } = mountMainArea(ws);
		expect(leafOrder(ws.tree)).toHaveLength(3);
		dragSession.start(tree);
		await tick();
		// 3 グループ → 266.67px ずつ。3 つ目の真ん中 = 667
		pointer(document.body, 'pointermove', 667, 200);
		await tick();
		expect(indicator()!.dataset).toMatchObject({ kind: 'overlay', group: split.groupId, side: 'center' });
		pointer(document.body, 'pointerup', 667, 200);
		await tick();
		expect(onDrop).toHaveBeenCalledWith(tree, { kind: 'center', groupId: split.groupId }, false);
	});
});
