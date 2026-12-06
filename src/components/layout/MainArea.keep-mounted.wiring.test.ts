/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— MainArea: 文書のタブの中身を表でないあいだも描いたまま残す
 * (契約14 の 3・契約16・(ae)。component プロジェクト・JSDOM。snippet は __fixtures__/MainAreaHarness.svelte から渡し、中身は ContentProbe の印)
 *
 * 第2段(由谷決定 2026-12-01)は「切り替えのたびに作り直し、状態を控えて戻す」だった。第3段b で契約14 の 3 を入れる: 表でないタブの中身
 * (ページの TabContent)も DOM に残し `hidden` で隠す。戻れば同じ DOM(スクロール・選択・カーソル・undo の履歴は部品が持ったまま)。
 * 持ち続ける数に上限は置かない((ae))。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // MainArea.svelte の props
 * content?: Snippet<[Tab, boolean, boolean]>;   // (tab, focused, shown)。focused = そのグループがフォーカス中 **かつ** そのタブが表。
 *                                                //   shown = そのタブがそのグループの表か。第3段a の 2 引数の呼び手はそのまま動く(3 つ目を読まないだけ)
 * kept?: Snippet<[Tab, boolean]>;                // (tab, active)。要件76 のターミナル(そのまま)
 * ```
 * - 文書(`keepsMounted` が真で `kept` の持ち場でない種類)のタブの枠 `tab-panel-{id}` は、そのグループの中(`.group-body`)に表でなくても置き、
 *   `content` を描いたまま `hidden` で隠す。表を切り替えても同じ DOM(作り直さない)。タブが Workspace から消えたら外す
 * - ターミナルの枠(平らな `kept-panel`)は変えない(terminal-tab.wiring.test.ts・MainArea.groups.wiring.test.ts)。ターミナルに `content` は呼ばない
 * - ページ(`+page.svelte`)は `{#snippet content(tab, focused, shown)}` で受けて `<TabContent {tab} {focused} {shown} …>` に渡す(ソース走査。
 *   3 つ目の名前は縛らない)。TabContent 側の `shown` の意味は TabContent.suspend.wiring.test.ts
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 「表か」は snippet の 3 つ目の引数で渡す(`kept` の `active` と同じ流儀。TabContent が store から自分のグループを探さなくてよい)。
 *   代案=TabContent が `workspace.state` から groupOfTabId で表かを導く
 * - `focused` の意味は「フォーカス中のグループの表のタブ」に絞る(表でないタブは、フォーカス中のグループにあっても focused=false。窓の
 *   fileEditor は表の面 1 つ=契約15)。代案=グループがフォーカス中なら全部 true(表でない面が窓の handle を取り合う)
 * - 文書の枠はグループの中に入れ子のまま(ターミナルのように平らにしない)。グループ間の移動で文書の DOM は作り直してよい(文書の状態は
 *   store と面が持つ。(x) はターミナルだけ)。代案=文書も平らに置く
 *
 * ## 実装前の見立て(赤の理由)
 * - `CONTENT_KINDS.document.keepMounted` が false で、MainArea は `{#if tab.id === group.active}` の中でだけ `content` を描く → 表でない枠に
 *   中身が無い・切り替えで作り直す・content の 3 つ目の引数が無い(shown が undefined)→ ほぼ全件赤。ターミナルの件は今の実装で緑(退行の守り)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainAreaHarness from './__fixtures__/MainAreaHarness.svelte';
import { activeTab, emptyWorkspace, newTerminalTab, openDocument, type Workspace } from '$lib/layout/tabs';
import { focusGroup, splitGroup } from '$lib/layout/group-tree';

const clean = { isDirty: () => false };
const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const C = `${ROOT}/c.md`;
const uriN = (n: number) => `${ROOT}/n${n}.md`;

let mounted: string[] = [];
let unmounted: string[] = [];
let keptMounted: string[] = [];

function mountMainArea(ws: Workspace) {
	return render(MainAreaHarness, {
		props: {
			ws,
			onMounted: (id: string) => mounted.push(id),
			onUnmounted: (id: string) => unmounted.push(id),
			onKeptMounted: (id: string) => keptMounted.push(id),
		},
	});
}

/** 1 グループに A(表でない)・B(表)。 */
function twoTabs(): { ws: Workspace; a: string; b: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const a = activeTab(ws0).id;
	const ws = openDocument(ws0, B, 'new-tab', clean).workspace;
	return { ws, a, b: activeTab(ws).id };
}

/** A | B(右・フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string; a: string; b: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const a = activeTab(ws0).id;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId, a, b: activeTab(ws).id };
}

function withActive(ws: Workspace, groupId: string, id: string): Workspace {
	return { ...ws, groups: { ...ws.groups, [groupId]: { ...ws.groups[groupId], active: id } } };
}

const panel = (id: string) => screen.getByTestId(`tab-panel-${id}`);
const marker = (id: string) => screen.getByTestId(`content-${id}`);
/** 印が受けた (focused, shown)。 */
const argsOf = (id: string) => ({ focused: marker(id).dataset.focused, shown: marker(id).dataset.shown });

beforeEach(() => {
	mounted = [];
	unmounted = [];
	keptMounted = [];
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 契約14 の 3 — 描いたまま残す
// ---------------------------------------------------------------------------

describe('契約14 の 3: 表でない文書のタブの中身も描いたまま hidden で隠す', () => {
	it('A(表でない)・B(表): 両方の枠に content があり、A の枠は hidden・B の枠は hidden でない', () => {
		const { ws, a, b } = twoTabs();
		mountMainArea(ws);
		expect(panel(a).hasAttribute('hidden')).toBe(true);
		expect(panel(b).hasAttribute('hidden')).toBe(false);
		expect(panel(a).querySelector(`[data-testid="content-${a}"]`)).not.toBeNull();
		expect(panel(b).querySelector(`[data-testid="content-${b}"]`)).not.toBeNull();
		expect([...mounted].sort()).toEqual([a, b].sort());
	});

	it('表を B → A → B と切り替えても、両方の中身は同じ DOM のまま(作り直さない・外さない)', async () => {
		const { ws, a, b } = twoTabs();
		const { rerender } = mountMainArea(ws);
		const markerA = marker(a);
		const markerB = marker(b);
		await rerender({ ws: withActive(ws, ws.focused, a) });
		await tick();
		expect(panel(a).hasAttribute('hidden')).toBe(false);
		expect(panel(b).hasAttribute('hidden')).toBe(true);
		expect(marker(a)).toBe(markerA);
		expect(marker(b)).toBe(markerB);
		await rerender({ ws: withActive(ws, ws.focused, b) });
		await tick();
		expect(panel(a).hasAttribute('hidden')).toBe(true);
		expect(panel(b).hasAttribute('hidden')).toBe(false);
		expect(marker(a)).toBe(markerA);
		expect(marker(b)).toBe(markerB);
		expect([...mounted].sort()).toEqual([a, b].sort());
		expect(unmounted).toEqual([]);
	});

	it('タブが Workspace から消えたら、その中身は外される(文書のタブも)', async () => {
		const { ws, a, b } = twoTabs();
		const { rerender } = mountMainArea(ws);
		const tabs = { ...ws.tabs };
		delete tabs[a];
		const without: Workspace = { ...ws, tabs, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], tabs: [b], active: b } } };
		await rerender({ ws: without });
		await tick();
		expect(screen.queryByTestId(`tab-panel-${a}`)).toBeNull();
		expect(screen.queryByTestId(`content-${a}`)).toBeNull();
		expect(unmounted).toEqual([a]);
		expect(screen.getByTestId(`content-${b}`)).toBeTruthy();
	});

	it('文書の枠はそのグループの中(.group-body)に置く。2 つのグループの表でないタブも、それぞれのグループの中で描いたまま', () => {
		const { ws, left, right, a } = twoColumns();
		const withC = openDocument(ws, C, 'new-tab', clean).workspace; // 右 = [B, C]・表 C
		const b = withC.groups[right].tabs[0];
		const c = withC.groups[right].active;
		mountMainArea(withC);
		expect(screen.getByTestId(`group-${left}`).querySelector(`[data-testid="content-${a}"]`)).not.toBeNull();
		expect(screen.getByTestId(`group-${right}`).querySelector(`[data-testid="content-${b}"]`)).not.toBeNull();
		expect(screen.getByTestId(`group-${right}`).querySelector(`[data-testid="content-${c}"]`)).not.toBeNull();
		expect(panel(b).hasAttribute('hidden')).toBe(true);
		expect(panel(c).hasAttribute('hidden')).toBe(false);
		expect(panel(a).hasAttribute('hidden')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// content の引数 — (tab, focused, shown)
// ---------------------------------------------------------------------------

describe('content の snippet は (tab, focused, shown) を受ける。focused=フォーカス中のグループの表のタブだけ・shown=そのグループの表か', () => {
	it('1 グループ: 表の B は focused=true・shown=true。表でない A は focused=false・shown=false', () => {
		const { ws, a, b } = twoTabs();
		mountMainArea(ws);
		expect(argsOf(b)).toEqual({ focused: 'true', shown: 'true' });
		expect(argsOf(a)).toEqual({ focused: 'false', shown: 'false' });
	});

	it('2 グループ: フォーカス中でない左の表の A は focused=false・shown=true。右の表の B は focused=true・shown=true', () => {
		const { ws, a, b } = twoColumns();
		mountMainArea(ws);
		expect(argsOf(a)).toEqual({ focused: 'false', shown: 'true' });
		expect(argsOf(b)).toEqual({ focused: 'true', shown: 'true' });
	});

	it('表を切り替えると shown / focused が追従する(同じ DOM のまま)', async () => {
		const { ws, a, b } = twoTabs();
		const { rerender } = mountMainArea(ws);
		const markerA = marker(a);
		await rerender({ ws: withActive(ws, ws.focused, a) });
		await tick();
		expect(marker(a)).toBe(markerA);
		expect(argsOf(a)).toEqual({ focused: 'true', shown: 'true' });
		expect(argsOf(b)).toEqual({ focused: 'false', shown: 'false' });
	});

	it('フォーカスを左へ移すと、左の表の A が focused=true・右の表の B が focused=false。shown はどちらも true のまま', async () => {
		const { ws, left, a, b } = twoColumns();
		const { rerender } = mountMainArea(ws);
		await rerender({ ws: focusGroup(ws, left) });
		await tick();
		expect(argsOf(a)).toEqual({ focused: 'true', shown: 'true' });
		expect(argsOf(b)).toEqual({ focused: 'false', shown: 'true' });
	});
});

// ---------------------------------------------------------------------------
// (ae) — 上限なし・ターミナルはそのまま
// ---------------------------------------------------------------------------

describe('(ae): 持ち続けるタブの数に上限を置かない。ターミナルの枠(kept)はそのまま', () => {
	it('1 グループに 12 の文書のタブ → 12 の中身が全部描かれている(表は 1 つ・残りは hidden)', () => {
		let ws = openDocument(emptyWorkspace(), uriN(0), 'replace', clean).workspace;
		for (let i = 1; i < 12; i++) ws = openDocument(ws, uriN(i), 'new-tab', clean).workspace;
		const ids = ws.groups[ws.focused].tabs;
		expect(ids).toHaveLength(12);
		mountMainArea(ws);
		for (const id of ids) {
			expect(screen.getByTestId(`content-${id}`), `content of ${id} is drawn`).toBeTruthy();
			expect(panel(id).hasAttribute('hidden')).toBe(id !== ws.groups[ws.focused].active);
		}
		expect(mounted).toHaveLength(12);
		expect(unmounted).toEqual([]);
	});

	it('ターミナルのタブは kept で描き、content は呼ばない(要件76 のまま)。文書のタブは content', () => {
		const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const a = activeTab(ws0).id;
		const made = newTerminalTab(ws0);
		const ws = made.workspace;
		mountMainArea(ws);
		expect(keptMounted).toEqual([made.tabId]);
		expect(mounted).toEqual([a]);
		expect(screen.queryByTestId(`content-${made.tabId}`)).toBeNull();
		expect(screen.getByTestId(`kept-${made.tabId}`)).toBeTruthy();
		expect(panel(a).hasAttribute('hidden')).toBe(true);
		expect(panel(a).querySelector(`[data-testid="content-${a}"]`)).not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// ページの配線(ソース走査)
// ---------------------------------------------------------------------------

describe('+page.svelte は content を (tab, focused, shown) で受け、TabContent に shown を渡す', () => {
	const src = () =>
		readFileSync(resolve(__dirname, '../../routes/+page.svelte'), 'utf-8')
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/\/\*[\s\S]*?\*\//g, '');

	it('{#snippet content(tab, focused, <shown>)} と、<TabContent …> の中に shown={<shown>}(か {shown})', () => {
		const s = src();
		const head = s.match(/\{#snippet content\(\s*tab\s*,\s*focused\s*,\s*(\w+)\s*\)\}/);
		expect(head, 'content snippet takes a third parameter (shown)').not.toBeNull();
		const name = head![1];
		const tag = s.match(/<TabContent\b[\s\S]*?\/>/);
		expect(tag, '<TabContent …/> exists in +page.svelte').not.toBeNull();
		const passes = name === 'shown' ? /\{shown\}|shown=\{\s*shown\s*\}/ : new RegExp(`shown=\\{\\s*${name}\\s*\\}`);
		expect(tag![0]).toMatch(passes);
	});
});
