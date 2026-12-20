/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— MainArea / TabStrip の複数のグループの描画
 * (契約11 の 1・4・6・契約15 の 2・契約7 の 5・起案時判断 (x)。component プロジェクト・JSDOM)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 *
 * MainArea.svelte の props(第2段の `children` は `content` に替える):
 * ```ts
 * ws; isDirty; onActivate; onClose; onMenu(item, tabId); bells?;
 * kept?: Snippet<[Tab, boolean]>;                       // keepsMounted の種類(ターミナル)。今までどおり表でなくても描く
 * content?: Snippet<[Tab, boolean]>;                    // 各グループの表のタブの中身(引数=タブ・そのグループがフォーカス中か)。持ち続けない種類に使う。
 *                                                       //   フォーカス中でないグループにも描く(ページは <TabContent {tab} {focused}>=全部のグループが文書を描く)
 * onFocusGroup?: (groupId: GroupId) => void;            // グループの中(タブのリスト・中身)の pointerdown でそのグループへフォーカス(既にフォーカス中なら呼ばない)
 * onResizeSplit?: (path: TreePath, index: number, deltaPx: number, nodePx: number) => void;   // 境目のドラッグ: pointermove ごとに前回からの差分 px・split 要素のその向きの長さ px
 * onEqualizeSplit?: (path: TreePath, index: number) => void;   // 境目のダブルクリック
 * onReorder?: (tabId: TabId, toIndex: number) => void;  // タブのドラッグ(同じグループの中)。TabStrip から素通し
 * area?: Size | null;                                   // 右クリックの Split / Move to … の有効の判定に buildTabMenu(ws, tabId, area) へ渡す
 * ```
 * DOM:
 * - 木を再帰で描く。split=`<div data-testid="split" data-direction="row|column">`。子は `<div class="split-child" style="flex-grow: {size}">`
 *   で包み、子と子の間に `<div role="separator" data-testid="group-divider" aria-orientation="vertical|horizontal">`
 *   (row の境目は縦線=vertical・column の境目は横線=horizontal)
 * - 葉=`<div class="group" data-testid="group-{groupId}" data-focused="true|false">` の中に TabStrip 1 つと、そのグループのタブの枠
 *   (`tab-panel-{tabId}`。表でないものは hidden)。ただし **keepsMounted の種類の枠はグループの中に入れ子にせず**、MainArea の直下の
 *   平らな `{#each}` で持って位置だけグループに合わせる(タブを別のグループへ移しても DOM を作り直さない=(x) シェルを止めない)。
 *   枠には `data-group-id={groupId}`
 * - TabStrip の props に `focused?: boolean`。真なら `.tab-strip` に `focused` クラス(下線=アクセント色。要件119 契約4 で印は表のタブの上端の
 *   2px の線に替わった=MainArea.req119-pane-borders.wiring.test.ts)。MainArea はグループが 2 つ以上のときだけ
 *   フォーカス中のグループの TabStrip に `focused` を渡す(契約15 の 2「グループが 1 つのときは示さない」)
 * - TabStrip のタブは `draggable="true"`。`onReorder?: (id, toIndex) => void`。dragstart で掴んだ id を自分で控え(dataTransfer に頼らない)、
 *   別のタブへの drop でその並びの番号を返す(同じ位置なら呼ばない)。dragover は preventDefault(drop を受ける)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import TabStrip from './TabStrip.svelte';
import { activeTab, emptyWorkspace, moveTabToGroup, newTerminalTab, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { focusGroup, leafOrder, resizeSplit, splitGroup } from '$lib/layout/group-tree';

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';

/** A | B(右・フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId };
}

/** A | (B / C)。木: row [left, column [right, bottom]]。フォーカス=bottom。 */
function threeGroups(): { ws: Workspace; left: string; right: string; bottom: string } {
	const { ws: ws0, left, right } = twoColumns();
	const split = splitGroup(ws0, right, 'down');
	const ws = openDocument(split.workspace, C, 'replace', clean).workspace;
	return { ws, left, right, bottom: split.groupId };
}

let mounted: string[] = [];
let unmounted: string[] = [];

const kept = createRawSnippet<[Tab, boolean]>((tab) => ({
	render: () => `<div class="kept-marker" data-testid="kept-${tab().id}"></div>`,
	setup() {
		const id = tab().id;
		mounted.push(id);
		return () => {
			unmounted.push(id);
		};
	},
}));

const content = createRawSnippet<[Tab, boolean]>((tab, focused) => ({
	render: () => `<div data-testid="content-${tab().id}" data-focused="${focused()}"></div>`,
}));

function mountMainArea(ws: Workspace, extra: Record<string, unknown> = {}) {
	const onActivate = vi.fn();
	const onClose = vi.fn();
	const onMenu = vi.fn();
	const onFocusGroup = vi.fn();
	const onResizeSplit = vi.fn();
	const onEqualizeSplit = vi.fn();
	const onReorder = vi.fn();
	const utils = render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: { ws, isDirty: () => false, onActivate, onClose, onMenu, content, kept, onFocusGroup, onResizeSplit, onEqualizeSplit, onReorder, ...extra },
	});
	return { ...utils, onActivate, onClose, onMenu, onFocusGroup, onResizeSplit, onEqualizeSplit, onReorder };
}

const strips = () => screen.getAllByTestId('tab-strip');
const groupEl = (id: string) => screen.getByTestId(`group-${id}`);

beforeEach(() => {
	mounted = [];
	unmounted = [];
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 契約11 の 1・契約15 の 2 — グループごとのタブのリストと下線
// ---------------------------------------------------------------------------

describe('契約11 の 1: グループごとにタブのリストと中身を描く', () => {
	it('グループ 1 つ: TabStrip 1 つ・group-{id}・下線なし(focused クラスなし)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		mountMainArea(ws);
		expect(strips()).toHaveLength(1);
		expect(groupEl(ws.focused).dataset.focused).toBe('true');
		expect(strips()[0].classList.contains('focused')).toBe(false);
		expect(screen.getByTestId(`content-${activeTab(ws).id}`).dataset.focused).toBe('true');
		expect(screen.queryByTestId('split')).toBeNull();
		expect(screen.queryByTestId('group-divider')).toBeNull();
	});

	it('2 列: TabStrip 2 つ・それぞれのグループの中に自分のタブだけ・表のタブの中身がそれぞれにある', () => {
		const { ws, left, right } = twoColumns();
		mountMainArea(ws);
		expect(strips()).toHaveLength(2);
		const a = ws.groups[left].active;
		const b = ws.groups[right].active;
		expect(groupEl(left).querySelector(`[data-testid="tab-${a}"]`)).not.toBeNull();
		expect(groupEl(left).querySelector(`[data-testid="tab-${b}"]`)).toBeNull();
		expect(groupEl(right).querySelector(`[data-testid="tab-${b}"]`)).not.toBeNull();
		expect(groupEl(left).querySelector(`[data-testid="content-${a}"]`)).not.toBeNull();
		expect(groupEl(right).querySelector(`[data-testid="content-${b}"]`)).not.toBeNull();
		expect(screen.getByTestId(`content-${a}`).dataset.focused).toBe('false');
		expect(screen.getByTestId(`content-${b}`).dataset.focused).toBe('true');
	});

	it('契約15 の 2: グループが 2 つ以上ならフォーカス中のグループの TabStrip だけに focused クラス。フォーカスが移れば付け替わる', async () => {
		const { ws, left, right } = twoColumns();
		const { rerender } = mountMainArea(ws);
		expect(groupEl(right).dataset.focused).toBe('true');
		expect(groupEl(left).dataset.focused).toBe('false');
		expect(groupEl(right).querySelector('.tab-strip')?.classList.contains('focused')).toBe(true);
		expect(groupEl(left).querySelector('.tab-strip')?.classList.contains('focused')).toBe(false);
		await rerender({ ws: focusGroup(ws, left) });
		expect(groupEl(left).querySelector('.tab-strip')?.classList.contains('focused')).toBe(true);
		expect(groupEl(right).querySelector('.tab-strip')?.classList.contains('focused')).toBe(false);
	});

	// 要件119 で改めた(2026-12-20・仕様の変更に合わせる変更。根拠= req-119.md 契約4「帯の下端の青い線はやめる」): もとは
	// 「.tab-strip.focused の規則に var(--color-accent)(下線)」。フォーカスの印は表のタブの上端の 2px に移った(色・形・グループが 1 つの
	// ときの扱いは MainArea.req119-pane-borders.wiring.test.ts の AC-119-4 が描いた DOM で見る)。ここではソースで、下線の形が残っていないことと、
	// アクセント色の印がどちらかの部品の <style> にあることを見る。
	it('TabStrip の focused の印はアクセント色(ソース: 帯の下端の inset の線は無く、TabStrip か MainArea の <style> に var(--color-accent) の印がある)', () => {
		const tabStrip = readFileSync(resolve(__dirname, 'TabStrip.svelte'), 'utf-8');
		const mainArea = readFileSync(resolve(__dirname, 'MainArea.svelte'), 'utf-8');
		const styleOf = (src: string) => src.match(/^<style[^>]*>([\s\S]*?)^<\/style>/m)?.[1].replace(/\/\*[\s\S]*?\*\//g, '') ?? '';
		const css = styleOf(tabStrip) + styleOf(mainArea);
		expect(css.replace(/\s+/g, ' '), 'no inset underline at the strip bottom').not.toMatch(/inset\s+0\s+-2px\s+0\s+var\(--color-accent\)/);
		expect(css, 'the accent mark (the top line of the selected tab)').toMatch(/(box-shadow|border-top)[^;{}]*var\(--color-accent\)/);
	});

	it('TabStrip 単体: focused=true で .tab-strip に focused クラス、省略なら無し', () => {
		const tabs = [{ id: 't1', title: 'a.md', hint: null, tooltip: null, dirty: false }];
		const { unmount } = render(TabStrip as unknown as Component<Record<string, unknown>>, {
			props: { tabs, activeId: 't1', onActivate: vi.fn(), onClose: vi.fn(), focused: true },
		});
		expect(screen.getByTestId('tab-strip').classList.contains('focused')).toBe(true);
		unmount();
		render(TabStrip as unknown as Component<Record<string, unknown>>, { props: { tabs, activeId: 't1', onActivate: vi.fn(), onClose: vi.fn() } });
		expect(screen.getByTestId('tab-strip').classList.contains('focused')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 3・4 — 木・比率・境目
// ---------------------------------------------------------------------------

describe('契約11 の 3・4: 木を入れ子で描き、比率を flex-grow に、境目を separator に', () => {
	it('row [left, column [right, bottom]]: split 2 つ(row・column)・境目 2 つ(vertical・horizontal)・flex-grow が比率', () => {
		const { ws: ws0, left, right, bottom } = threeGroups();
		const ws = resizeSplit(ws0, [], 0, 100, 1000); // 0.6 / 0.4
		mountMainArea(ws);
		const splits = screen.getAllByTestId('split');
		expect(splits).toHaveLength(2);
		expect(splits[0].dataset.direction).toBe('row');
		expect(splits[1].dataset.direction).toBe('column');
		expect(splits[0].contains(splits[1])).toBe(true);
		expect(splits[0].contains(groupEl(left))).toBe(true);
		expect(splits[1].contains(groupEl(right))).toBe(true);
		expect(splits[1].contains(groupEl(bottom))).toBe(true);
		const dividers = screen.getAllByTestId('group-divider');
		expect(dividers).toHaveLength(2);
		expect(dividers.map((d) => d.getAttribute('aria-orientation')).sort()).toEqual(['horizontal', 'vertical']);
		const rowChildren = [...splits[0].children].filter((c) => c.classList.contains('split-child')) as HTMLElement[];
		expect(rowChildren).toHaveLength(2);
		expect(Number(rowChildren[0].style.flexGrow)).toBeCloseTo(0.6, 6);
		expect(Number(rowChildren[1].style.flexGrow)).toBeCloseTo(0.4, 6);
	});

	it('境目のドラッグ: pointermove ごとに onResizeSplit(path, index, 差分 px, nodePx)。pointerup で終わる', async () => {
		const { ws } = threeGroups();
		const { onResizeSplit } = mountMainArea(ws);
		const divider = screen.getAllByTestId('group-divider').find((d) => d.getAttribute('aria-orientation') === 'vertical')!;
		await fireEvent.pointerDown(divider, { clientX: 500, clientY: 300, button: 0, pointerId: 1 });
		await fireEvent.pointerMove(window, { clientX: 560, clientY: 300, pointerId: 1 });
		expect(onResizeSplit).toHaveBeenCalledTimes(1);
		const [path, index, deltaPx, nodePx] = onResizeSplit.mock.calls[0];
		expect(path).toEqual([]);
		expect(index).toBe(0);
		expect(deltaPx).toBe(60);
		expect(typeof nodePx).toBe('number');
		await fireEvent.pointerMove(window, { clientX: 540, clientY: 300, pointerId: 1 });
		expect(onResizeSplit).toHaveBeenCalledTimes(2);
		expect(onResizeSplit.mock.calls[1][2]).toBe(-20);
		await fireEvent.pointerUp(window, { clientX: 540, clientY: 300, pointerId: 1 });
		await fireEvent.pointerMove(window, { clientX: 700, clientY: 300, pointerId: 1 });
		expect(onResizeSplit).toHaveBeenCalledTimes(2);
	});

	it('column の境目は縦の動き(clientY)を差分にし、path は [1]', async () => {
		const { ws } = threeGroups();
		const { onResizeSplit } = mountMainArea(ws);
		const divider = screen.getAllByTestId('group-divider').find((d) => d.getAttribute('aria-orientation') === 'horizontal')!;
		await fireEvent.pointerDown(divider, { clientX: 700, clientY: 300, button: 0, pointerId: 2 });
		await fireEvent.pointerMove(window, { clientX: 900, clientY: 345, pointerId: 2 });
		expect(onResizeSplit).toHaveBeenCalledWith([1], 0, 45, expect.any(Number));
		await fireEvent.pointerUp(window, { clientX: 900, clientY: 345, pointerId: 2 });
	});

	it('境目のダブルクリックで onEqualizeSplit(path, index)', async () => {
		const { ws } = threeGroups();
		const { onEqualizeSplit } = mountMainArea(ws);
		const [vertical, horizontal] = ['vertical', 'horizontal'].map((o) => screen.getAllByTestId('group-divider').find((d) => d.getAttribute('aria-orientation') === o)!);
		await fireEvent.dblClick(vertical);
		expect(onEqualizeSplit).toHaveBeenLastCalledWith([], 0);
		await fireEvent.dblClick(horizontal);
		expect(onEqualizeSplit).toHaveBeenLastCalledWith([1], 0);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 6 — クリックでフォーカス
// ---------------------------------------------------------------------------

describe('契約11 の 6: グループの中の pointerdown でそのグループへフォーカス', () => {
	it('表でないグループの中身を押す → onFocusGroup(そのグループ)。フォーカス中のグループを押しても呼ばない', async () => {
		const { ws, left, right } = twoColumns();
		const { onFocusGroup } = mountMainArea(ws);
		await fireEvent.pointerDown(screen.getByTestId(`content-${ws.groups[left].active}`), { button: 0 });
		expect(onFocusGroup).toHaveBeenCalledWith(left);
		onFocusGroup.mockClear();
		await fireEvent.pointerDown(screen.getByTestId(`content-${ws.groups[right].active}`), { button: 0 });
		expect(onFocusGroup).not.toHaveBeenCalled();
	});

	it('表でないグループのタブを押す → onFocusGroup(そのグループ)と onActivate(そのタブ)', async () => {
		const { ws, left } = twoColumns();
		const { onFocusGroup, onActivate } = mountMainArea(ws);
		const a = ws.groups[left].active;
		await fireEvent.pointerDown(screen.getByTestId(`tab-${a}`), { button: 0 });
		await fireEvent.click(screen.getByTestId(`tab-${a}`));
		expect(onFocusGroup).toHaveBeenCalledWith(left);
		expect(onActivate).toHaveBeenCalledWith(a);
	});
});

// ---------------------------------------------------------------------------
// 契約7 の 5 — タブのドラッグ
// ---------------------------------------------------------------------------

// 要件92 第4段で改めた(2026-11-30 由谷承認・契約7 の 5・契約11 の 5【第4段】・(p) 確定): 並べ替えの HTML5 DnD(draggable / dragstart / drop →
// onReorder)はポインタ追跡の onDrop(→ workspace.dropTab の tabs)に乗せ替えた。並べ替えの判定は MainArea.drag.wiring.test.ts
// 「自分のリストの上で離す → tabs」と drop.stage4.acceptance.test.ts「同じグループのリストへ落とす = 並べ替え」。ここは HTML5 を使わないことだけ見る。
describe('契約7 の 5: タブの並べ替えはポインタ追跡(HTML5 の draggable ではない)', () => {
	it('TabStrip: タブに draggable="true" が無く、dragstart / drop を受けても onReorder は呼ばれない', async () => {
		const onReorder = vi.fn();
		const tabs = ['t1', 't2', 't3'].map((id) => ({ id, title: `${id}.md`, hint: null, tooltip: null, dirty: false }));
		render(TabStrip as unknown as Component<Record<string, unknown>>, { props: { tabs, activeId: 't1', onActivate: vi.fn(), onClose: vi.fn(), onReorder } });
		const t1 = screen.getByTestId('tab-t1');
		const t3 = screen.getByTestId('tab-t3');
		expect(t1.getAttribute('draggable')).not.toBe('true');
		const dataTransfer = { setData: vi.fn(), getData: vi.fn(() => ''), effectAllowed: 'move', dropEffect: 'move', types: [] as string[] };
		await fireEvent.dragStart(t1, { dataTransfer });
		await fireEvent.drop(t3, { dataTransfer });
		expect(onReorder).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// (x) 確定 — ターミナルをグループ間で移しても DOM を作り直さない
// ---------------------------------------------------------------------------

describe('(x) 確定: 持ち続ける種類(ターミナル)のタブを別のグループへ移しても、中身は外されない(シェルは動いたまま)', () => {
	// 実装後の直し(2026-12-03・implementer の異論 3): newTerminalTab は今のタブ(B)の右に足すので、右のグループは [B, terminal]。
	// terminal を左へ移しても右には B が残り、グループは閉じない([left, right])。以前は「右は空になって閉じる」と思い込んでいた(前提の誤り)。
	it('右のターミナルを左へ移す → kept の印は同じ要素のまま・unmount されない・data-group-id が左になる(右には B が残る)', async () => {
		const { ws, left, right } = twoColumns();
		const withTerm = newTerminalTab(ws).workspace; // 右のグループ= [B, terminal](terminal が表)
		const term = activeTab(withTerm).id;
		expect(withTerm.groups[right].tabs).toHaveLength(2);
		const { rerender } = mountMainArea(withTerm);
		const marker = screen.getByTestId(`kept-${term}`);
		expect(mounted).toEqual([term]);
		const moved = moveTabToGroup(withTerm, term, left);
		expect(leafOrder(moved.tree)).toEqual([left, right]); // 右には B が残るので閉じない
		expect(moved.groups[right].tabs).toHaveLength(1);
		await rerender({ ws: moved });
		expect(screen.getByTestId(`kept-${term}`)).toBe(marker);
		expect(unmounted).toEqual([]);
		expect(mounted).toEqual([term]);
		expect(screen.getByTestId(`tab-panel-${term}`).dataset.groupId).toBe(left);
		expect(screen.getByTestId(`tab-panel-${term}`).hasAttribute('hidden')).toBe(false);
		expect(groupEl(left).querySelector(`[data-testid="tab-${term}"]`)).not.toBeNull();
	});

	it('移す先にタブが残る(閉じない)場合も同じ要素のまま。表でなければ hidden', async () => {
		const { ws, left, right } = threeGroups();
		const withTerm = newTerminalTab(ws).workspace; // bottom に terminal(表)
		const term = activeTab(withTerm).id;
		const { rerender } = mountMainArea(withTerm);
		const marker = screen.getByTestId(`kept-${term}`);
		const moved = moveTabToGroup(withTerm, term, right); // bottom は C が残る
		await rerender({ ws: moved });
		expect(screen.getByTestId(`kept-${term}`)).toBe(marker);
		expect(unmounted).toEqual([]);
		expect(screen.getByTestId(`tab-panel-${term}`).dataset.groupId).toBe(right);
		// 右のグループでは terminal が表(moveTabToGroup は表にする)
		expect(screen.getByTestId(`tab-panel-${term}`).hasAttribute('hidden')).toBe(false);
		void left;
	});
});

// ---------------------------------------------------------------------------
// 右クリック — area の素通し
// ---------------------------------------------------------------------------

describe('右クリックのメニュー: area を buildTabMenu に渡す(狭ければ Split Right が disabled)', () => {
	it('4 列・area 1000 × 600 → tab-menu-split-right は disabled、split-down は enabled', async () => {
		let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		for (let i = 0; i < 3; i++) ws = splitGroup(ws, ws.focused, 'right').workspace;
		ws = openDocument(ws, B, 'replace', clean).workspace;
		mountMainArea(ws, { area: { width: 1000, height: 600 } });
		await fireEvent.contextMenu(screen.getByTestId(`tab-${activeTab(ws).id}`), { clientX: 10, clientY: 10 });
		expect((screen.getByTestId('tab-menu-split-right') as HTMLButtonElement).disabled).toBe(true);
		expect((screen.getByTestId('tab-menu-split-down') as HTMLButtonElement).disabled).toBe(false);
		expect(screen.getByTestId('tab-menu-move-to-group:1')).toBeTruthy();
	});
});
