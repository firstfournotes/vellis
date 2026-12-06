/**
 * 要件76(ターミナル)段階1 の受け入れテスト — Main Area の terminal のタブの描画(component プロジェクト・JSDOM)
 * (読み替え 2「表でないあいだ=部品を隠したまま持ち続ける」(p) 確定・読み替え 4「Move Tab to New Window は灰色」(o) 確定・
 *  契約10 のベルの印の表示・要件92 契約9 の見出し)
 *
 * MainArea は `kept` の snippet を terminal のタブに使う(要件92 第2段で用意済み)。本テストは種類 `terminal` が登録簿に入って
 * 初めて成り立つ(今は `keepsMounted({ kind: 'terminal' })` が throw する)。TerminalView そのものは使わず、`createRawSnippet` で
 * 「置いた・外された」を数える印を描く(部品の配線は TerminalView.wiring.test.ts)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-02)
 * - MainArea の props に `bells?: ReadonlySet<TabId>`。印のあるタブは TabStrip に `bell: true`
 * - TabStrip の `TabStripTab` に `bell?: boolean`。真なら `<span class="tab-bell" data-testid="tab-bell-{id}" aria-label="…(英語)">`
 *   を描く。偽・省略なら描かない。未保存の印(●)とは別の要素
 * - terminal のタブの枠(`tab-panel-{id}`)は表でなくても kept の中身を持ち、`hidden` で隠す。表を切り替えても同じ DOM(作り直さない)。
 *   タブが Workspace から消えたら外す(→ TerminalView の unmount → terminal_kill)
 * - 右クリックのメニュー: terminal のタブでは Move Tab to New Window(`tab-menu-move-tab-to-new-window`)が disabled
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import TabStrip from './TabStrip.svelte';
import { activeTab, emptyWorkspace, newTerminalTab, openDocument, tabsOf, type Tab, type Workspace } from '$lib/layout/tabs';

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';

/** 文書 A(表)と terminal。 */
function docAndTerminal(): { ws: Workspace; a: string; t: string } {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const a = activeTab(ws).id;
	const made = newTerminalTab(ws);
	ws = made.workspace;
	const t = made.tabId;
	// 文書を表に戻す(terminal は表でない)。
	ws = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], active: a } } };
	return { ws, a, t };
}

function withActive(ws: Workspace, id: string): Workspace {
	return { ...ws, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], active: id } } };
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

// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約15 の 1): ページの中身は暗黙の `children` ではなく `content(tab, focused)` の snippet で受ける
// (グループごとの表のタブに描く=MainArea.groups.wiring.test.ts)。印は同じ `doc-body`。
const content = createRawSnippet<[Tab, boolean]>(() => ({ render: () => '<div data-testid="doc-body"></div>' }));

function mountMainArea(ws: Workspace, bells: ReadonlySet<string> = new Set()) {
	const onActivate = vi.fn();
	const onClose = vi.fn();
	const onMenu = vi.fn();
	// props の型は実装(bells の追加)に依るので、ここでは緩める(rerender に部分の props を渡すため)。
	const utils = render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: { ws, isDirty: () => false, onActivate, onClose, onMenu, content, kept, bells },
	});
	return { ...utils, onActivate, onClose, onMenu };
}

beforeEach(() => {
	mounted = [];
	unmounted = [];
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 読み替え 2・(p) 確定 — 表でないあいだも部品を持ち続ける
// ---------------------------------------------------------------------------

describe('読み替え 2・(p) 確定: terminal のタブの中身は表でなくても置いたまま hidden で隠す', () => {
	it('表でない terminal の枠にも kept の中身がある(hidden)。表の文書の枠には content がある', () => {
		const { ws, a, t } = docAndTerminal();
		mountMainArea(ws);
		const terminalPanel = screen.getByTestId(`tab-panel-${t}`);
		expect(terminalPanel.hasAttribute('hidden')).toBe(true);
		expect(screen.getByTestId(`kept-${t}`)).toBeTruthy();
		const docPanel = screen.getByTestId(`tab-panel-${a}`);
		expect(docPanel.hasAttribute('hidden')).toBe(false);
		expect(screen.getByTestId('doc-body')).toBeTruthy();
		expect(mounted).toEqual([t]);
	});

	it('表を terminal → 文書 → terminal と切り替えても、同じ DOM を使い続ける(作り直さない)', async () => {
		const { ws, a, t } = docAndTerminal();
		const { rerender } = mountMainArea(ws);
		const marker = screen.getByTestId(`kept-${t}`);
		await rerender({ ws: withActive(ws, t) });
		expect(screen.getByTestId(`tab-panel-${t}`).hasAttribute('hidden')).toBe(false);
		expect(screen.getByTestId(`tab-panel-${a}`).hasAttribute('hidden')).toBe(true);
		expect(screen.getByTestId(`kept-${t}`)).toBe(marker);
		await rerender({ ws: withActive(ws, a) });
		expect(screen.getByTestId(`tab-panel-${t}`).hasAttribute('hidden')).toBe(true);
		expect(screen.getByTestId(`kept-${t}`)).toBe(marker);
		expect(mounted).toEqual([t]);
		expect(unmounted).toEqual([]);
	});

	// 要件92 第3段b で改めた(2026-11-30 由谷承認・契約14 の 3): 文書のタブも表でないあいだ描いたまま残す(第2段の
	// 「表でない文書の枠に content は無い」を反転)。詳しくは MainArea.keep-mounted.wiring.test.ts。
	it('文書のタブも持ち続ける(表でない文書の枠に content が残り hidden=第3段b 契約14 の 3)', async () => {
		const { ws, a, t } = docAndTerminal();
		const { rerender } = mountMainArea(ws);
		await rerender({ ws: withActive(ws, t) });
		const panel = screen.getByTestId(`tab-panel-${a}`);
		expect(panel.hasAttribute('hidden')).toBe(true);
		expect(panel.querySelector('[data-testid="doc-body"]')).not.toBeNull();
	});

	it('タブが Workspace から消えたら kept の中身は外される(→ TerminalView の unmount → terminal_kill)', async () => {
		const { ws, a, t } = docAndTerminal();
		const { rerender } = mountMainArea(ws);
		expect(screen.getByTestId(`kept-${t}`)).toBeTruthy();
		const tabs = { ...ws.tabs };
		delete tabs[t];
		const without: Workspace = { ...ws, tabs, groups: { ...ws.groups, [ws.focused]: { ...ws.groups[ws.focused], tabs: [a], active: a } } };
		await rerender({ ws: without });
		expect(screen.queryByTestId(`kept-${t}`)).toBeNull();
		expect(screen.queryByTestId(`tab-panel-${t}`)).toBeNull();
		expect(unmounted).toEqual([t]);
	});

	it('terminal が 2 つなら、それぞれの枠に自分の中身(別々の印)', () => {
		const { ws: one } = docAndTerminal();
		const two = newTerminalTab(withActive(one, tabsOf(one).at(-1)!.id));
		mountMainArea(two.workspace);
		const ids = tabsOf(two.workspace)
			.filter((x) => x.content.kind === 'terminal')
			.map((x) => x.id);
		expect(ids).toHaveLength(2);
		for (const id of ids) expect(screen.getByTestId(`kept-${id}`)).toBeTruthy();
		expect([...mounted].sort()).toEqual([...ids].sort());
	});
});

// ---------------------------------------------------------------------------
// 要件92 契約9・読み替え 2 — 見出し
// ---------------------------------------------------------------------------

describe('要件92 契約9: terminal のタブの見出しは Terminal(区別の親フォルダ・tooltip は無い)', () => {
	it('タブのリストに Terminal の見出しがあり、title 属性は無い', () => {
		const { ws, t } = docAndTerminal();
		mountMainArea(ws);
		const tab = screen.getByTestId(`tab-${t}`);
		expect(tab.querySelector('.tab-title')?.textContent).toBe('Terminal');
		expect(tab.querySelector('.tab-hint')).toBeNull();
		expect(tab.hasAttribute('title')).toBe(false);
		expect(tab.querySelector('.tab-dirty')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約10 — ベルの印の表示
// ---------------------------------------------------------------------------

describe('契約10 ベルの印: TabStrip は bell のタブに tab-bell を描く', () => {
	function mountStrip(bell: boolean | undefined) {
		const tab: Record<string, unknown> = { id: 't1', title: 'Terminal', hint: null, tooltip: null, dirty: false };
		if (bell !== undefined) tab.bell = bell;
		return render(TabStrip, {
			props: { tabs: [tab, { id: 't2', title: 'a.md', hint: null, tooltip: '/a/a.md', dirty: true }], activeId: 't2', onActivate: vi.fn(), onClose: vi.fn() } as never,
		});
	}

	it('bell: true → tab-bell-t1 がある(英語の aria-label)。未保存の印とは別の要素', () => {
		mountStrip(true);
		const bell = screen.getByTestId('tab-bell-t1');
		expect(bell.classList.contains('tab-bell')).toBe(true);
		const label = bell.getAttribute('aria-label') ?? '';
		expect(label.length).toBeGreaterThan(0);
		expect(CJK.test(label)).toBe(false);
		expect(screen.getByTestId('tab-t1').querySelector('.tab-dirty')).toBeNull();
		expect(screen.getByTestId('tab-t2').querySelector('.tab-dirty')).not.toBeNull();
		expect(screen.queryByTestId('tab-bell-t2')).toBeNull();
	});

	it('bell: false・省略 → 描かない', () => {
		mountStrip(false);
		expect(screen.queryByTestId('tab-bell-t1')).toBeNull();
		cleanup();
		mountStrip(undefined);
		expect(screen.queryByTestId('tab-bell-t1')).toBeNull();
	});

	it('MainArea は bells の集合から各タブの bell を決める', async () => {
		const { ws, a, t } = docAndTerminal();
		const { rerender } = mountMainArea(ws, new Set([t]));
		expect(screen.getByTestId(`tab-bell-${t}`)).toBeTruthy();
		expect(screen.queryByTestId(`tab-bell-${a}`)).toBeNull();
		await rerender({ bells: new Set<string>() });
		expect(screen.queryByTestId(`tab-bell-${t}`)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 読み替え 4・(o) 確定 — Move Tab to New Window は灰色
// ---------------------------------------------------------------------------

describe('読み替え 4・(o) 確定: terminal のタブの右クリックで Move Tab to New Window は押せない', () => {
	it('tab-menu-move-tab-to-new-window が disabled。Close は押せて onMenu(close, id)', async () => {
		const { ws, t } = docAndTerminal();
		const { onMenu } = mountMainArea(ws);
		await fireEvent.contextMenu(screen.getByTestId(`tab-${t}`), { clientX: 10, clientY: 10 });
		const move = screen.getByTestId('tab-menu-move-tab-to-new-window') as HTMLButtonElement;
		expect(move.disabled).toBe(true);
		expect((screen.getByTestId('tab-menu-copy-path') as HTMLButtonElement).disabled).toBe(true);
		expect((screen.getByTestId('tab-menu-reveal-in-finder') as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.click(move);
		expect(onMenu).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByTestId('tab-menu-close'));
		expect(onMenu).toHaveBeenCalledWith('close', t);
	});
});
