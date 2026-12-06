/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段「グループの最大化」・起案時判断 (af)(ag)・契約14 の 3)—
 * **MainArea の最大化の描き方と入口**(component プロジェクト・JSDOM)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - `ws.maximized`(= `maximizedGroup(ws)`)があるとき、そのグループ以外の `.group`(`[data-testid="group-{id}"]`)は `hidden` 属性で隠す。
 *   中身(`content` / `kept` の snippet)は外さない(契約14 の 3 と同じ: 描いたまま隠す= mount / unmount が起きない)
 * - 境目(`[data-testid="group-divider"]`)も隠す(hidden か、hidden の祖先の中)
 * - 平らに置くターミナルの枠(`.kept-panel`)は、そのタブのグループが隠れているなら `hidden`
 * - 最大化を解くと元どおり(hidden が外れ、中身は同じ要素のまま=作り直さない)
 * - 入口((ag)): タブのリストの**空いているところ**(`.tab-strip` 自身が target)の `dblclick` → `onToggleMaximize(groupId)`。
 *   タブの上の dblclick では呼ばない。タブの右クリックのメニューに `tab-menu-maximize-group`(文言 Maximize Group)があり、押すと
 *   既存の `onMenu('maximize-group', tabId)`。View ▸ Maximize Group と Shift + Command + Return は Rust(acceptance_req92e.rs)とページ
 *   (drop.page-wiring.acceptance.test.ts)
 * - 新しい prop: `onToggleMaximize?: (groupId: GroupId) => void`
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 隠し方は `hidden` 属性(契約14 の 3 のタブの枠と同じ道具。display:none でレイアウトから外れ、最大化したグループが flex で
 *   広がる。sizes は触らないので戻せば比率はそのまま= (af))
 * - 1 グループのときの dblclick も `onToggleMaximize` は呼ぶ(呼び先= store の toggleMaximize が「1 つなら同じ参照」で何もしない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `maximized` を見ないので他のグループが hidden にならない・`onToggleMaximize` が無い・メニューに maximize-group が無い → 全件赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainAreaHarness from './__fixtures__/MainAreaHarness.svelte';
import MainArea from './MainArea.svelte';
import { createRawSnippet, type Component } from 'svelte';
import { activeTab, emptyWorkspace, newTerminalTab, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';

let mounted: string[] = [];
let unmounted: string[] = [];
let keptMounted: string[] = [];

function mountHarness(ws: Workspace) {
	return render(MainAreaHarness, {
		props: {
			ws,
			onMounted: (id: string) => mounted.push(id),
			onUnmounted: (id: string) => unmounted.push(id),
			onKeptMounted: (id: string) => keptMounted.push(id)
		}
	});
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

const withMaximized = (ws: Workspace, groupId: string | undefined): Workspace =>
	({ ...ws, maximized: groupId }) as Workspace;

const group = (id: string) => screen.getByTestId(`group-${id}`);
const isHidden = (el: Element | null) => el !== null && (el.hasAttribute('hidden') || el.closest('[hidden]') !== null);

beforeEach(() => {
	mounted = [];
	unmounted = [];
	keptMounted = [];
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('(af) 最大化: フォーカス中のグループだけを見せ、他は hidden で隠す(中身は描いたまま)', () => {
	it('右を最大化 → 左の .group は hidden・右は hidden でない。左の中身(content-a)は DOM に残り、unmount は起きない', async () => {
		const { ws, left, right, a, b } = twoColumns();
		const utils = mountHarness(ws);
		expect([...mounted].sort()).toEqual([a, b].sort());
		expect(isHidden(group(left))).toBe(false);

		await utils.rerender({ ws: withMaximized(ws, right) });
		await tick();
		expect(group(left).hasAttribute('hidden')).toBe(true);
		expect(isHidden(group(right))).toBe(false);
		expect(group(left).querySelector(`[data-testid="content-${a}"]`)).not.toBeNull();
		expect(unmounted).toEqual([]);
		expect(mounted.filter((id) => id === a)).toHaveLength(1);
	});
	it('境目(group-divider)も隠れる', async () => {
		const { ws, right } = twoColumns();
		const utils = mountHarness(ws);
		expect(screen.getAllByTestId('group-divider').some((d) => !isHidden(d))).toBe(true);
		await utils.rerender({ ws: withMaximized(ws, right) });
		await tick();
		const dividers = screen.queryAllByTestId('group-divider');
		expect(dividers.every((d) => isHidden(d))).toBe(true);
	});
	it('戻す(maximized を外す)→ 左の hidden が外れ、中身は同じ要素のまま(作り直さない)', async () => {
		const { ws, left, right, a } = twoColumns();
		const utils = mountHarness(ws);
		const before = group(left).querySelector(`[data-testid="content-${a}"]`);
		await utils.rerender({ ws: withMaximized(ws, right) });
		await tick();
		expect(group(left).hasAttribute('hidden'), 'the left group is hidden while the right one is maximized').toBe(true);
		await utils.rerender({ ws: withMaximized(ws, undefined) });
		await tick();
		expect(group(left).hasAttribute('hidden')).toBe(false);
		expect(group(right).hasAttribute('hidden')).toBe(false);
		expect(group(left).querySelector(`[data-testid="content-${a}"]`)).toBe(before);
		expect(unmounted).toEqual([]);
	});
	it('左を最大化 → 右が hidden(フォーカスでなく maximized の値で決まる)', async () => {
		const { ws, left, right } = twoColumns();
		const utils = mountHarness(ws);
		await utils.rerender({ ws: withMaximized(ws, left) });
		await tick();
		expect(group(right).hasAttribute('hidden')).toBe(true);
		expect(isHidden(group(left))).toBe(false);
	});
	it('平らに置くターミナルの枠(kept-panel)は、そのグループが隠れていれば hidden・シェルは外されない', async () => {
		const { ws: ws0, left, right } = twoColumns();
		// 左にターミナルを足して表にする
		const focusedLeft = { ...ws0, focused: left };
		const term = newTerminalTab(focusedLeft);
		const ws = { ...term.workspace, focused: right };
		const utils = mountHarness(ws);
		expect(keptMounted).toEqual([term.tabId]);
		const panel = () => screen.getByTestId(`tab-panel-${term.tabId}`);
		expect(panel().hasAttribute('hidden')).toBe(false);
		await utils.rerender({ ws: withMaximized(ws, right) });
		await tick();
		expect(isHidden(panel())).toBe(true);
		expect(screen.getByTestId(`kept-${term.tabId}`)).toBeTruthy();
		await utils.rerender({ ws: withMaximized(ws, undefined) });
		await tick();
		expect(isHidden(panel())).toBe(false);
		expect(keptMounted).toEqual([term.tabId]);
	});
});

describe('(ag) 入口: タブのリストの空きのダブルクリックと、タブの右クリックのメニュー', () => {
	const content = createRawSnippet<[Tab, boolean]>((tab) => ({ render: () => `<div data-testid="content-${tab().id}"></div>` }));
	function mountMainArea(ws: Workspace) {
		const onToggleMaximize = vi.fn();
		const onMenu = vi.fn();
		render(MainArea as unknown as Component<Record<string, unknown>>, {
			props: { ws, isDirty: () => false, onActivate: vi.fn(), onClose: vi.fn(), onMenu, content, onToggleMaximize }
		});
		return { onToggleMaximize, onMenu };
	}

	it('右のリストの空いたところを dblclick → onToggleMaximize(右)。タブの上の dblclick では呼ばない', async () => {
		const { ws, right, b } = twoColumns();
		const { onToggleMaximize } = mountMainArea(ws);
		const strips = screen.getAllByTestId('tab-strip');
		const rightStrip = strips.find((s) => s.closest(`[data-testid="group-${right}"]`))!;
		await fireEvent.dblClick(rightStrip);
		expect(onToggleMaximize).toHaveBeenCalledTimes(1);
		expect(onToggleMaximize).toHaveBeenCalledWith(right);
		await fireEvent.dblClick(screen.getByTestId(`tab-${b}`));
		expect(onToggleMaximize).toHaveBeenCalledTimes(1);
	});
	it('左のリストの空きを dblclick → onToggleMaximize(左)', async () => {
		const { ws, left } = twoColumns();
		const { onToggleMaximize } = mountMainArea(ws);
		const leftStrip = screen.getAllByTestId('tab-strip').find((s) => s.closest(`[data-testid="group-${left}"]`))!;
		await fireEvent.dblClick(leftStrip);
		expect(onToggleMaximize).toHaveBeenCalledWith(left);
	});
	it('タブの右クリック → tab-menu-maximize-group(Maximize Group・有効)→ 押すと onMenu("maximize-group", tabId)', async () => {
		const { ws, b } = twoColumns();
		const { onMenu } = mountMainArea(ws);
		await fireEvent.contextMenu(screen.getByTestId(`tab-${b}`), { clientX: 10, clientY: 10 });
		const item = screen.getByTestId('tab-menu-maximize-group') as HTMLButtonElement;
		expect(item.textContent?.trim()).toBe('Maximize Group');
		expect(item.disabled).toBe(false);
		await fireEvent.click(item);
		expect(onMenu).toHaveBeenCalledWith('maximize-group', b);
	});
	it('グループが 1 つ → メニューの Maximize Group は disabled', async () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		mountMainArea(ws);
		await fireEvent.contextMenu(screen.getByTestId(`tab-${activeTab(ws).id}`), { clientX: 10, clientY: 10 });
		expect((screen.getByTestId('tab-menu-maximize-group') as HTMLButtonElement).disabled).toBe(true);
	});
});
