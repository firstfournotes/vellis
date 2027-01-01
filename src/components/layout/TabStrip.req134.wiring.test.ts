/**
 * 要件134 契約2・4・7・10(AC-134-1・4・8・9)— Background のセッションのタブの描き方(component プロジェクト・JSDOM)。
 * 色は TabStrip.req134-colors.test.ts、どのタブが Background かは src/lib/layout/background-tabs.req134.acceptance.test.ts。
 *
 * ## 配線に求める契約(test-writer の推奨)
 * - MainArea の props に `backgrounds?: ReadonlySet<TabId>`(`bells` と同じ形)。→ TabStrip の `TabStripTab.background?: boolean`
 * - 真のタブだけ `.tab` に class `background`、`.tab-label` の中のベルの点の後・`.tab-title` の前に印
 *   `data-testid="tab-background-{id}"`(`src/components/BackgroundMark.svelte`、`size={14}`)
 * - 印は `role="img"`・`aria-label` と `title` が `Background session`・色は自分の style の `color: var(--color-background-session)`、
 *   中の svg は 14px・`stroke="currentColor"`・`aria-hidden`。文字は持たない(タブの名前の textContent を変えない)
 *
 * 実装の前に赤になる理由: `backgrounds` / `background` を渡しても印と class が出ない。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import TabStrip from './TabStrip.svelte';
import { activateTab, emptyWorkspace, newTerminalTab, newWebTab, openDocument, type Tab } from '$lib/layout/tabs';
import { newContentTab, newTmuxTab } from '$lib/layout/tmux-tabs';

type Loose = Component<Record<string, unknown>>;
const mark = (id: string) => screen.queryByTestId(`tab-background-${id}`);
const allMarks = () => document.querySelectorAll('[data-testid^="tab-background-"]');

afterEach(cleanup);

function strip(tabs: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) {
	const handlers = { onActivate: vi.fn(), onClose: vi.fn(), onContextMenu: vi.fn() };
	const full = tabs.map((tab) => ({ hint: null, tooltip: null, dirty: false, title: 'dev', ...tab }));
	const utils = render(TabStrip as unknown as Loose, { props: { tabs: full, activeId: 'a', ...handlers, ...over } });
	return { ...utils, ...handlers };
}

describe('AC-134-1・9: 印', () => {
	it('Background のタブだけに、名前の前の印と class が付く', () => {
		strip([{ id: 'a', background: true }, { id: 'b', background: false }, { id: 'c' }]);
		expect(allMarks()).toHaveLength(1);
		const label = screen.getByTestId('tab-a').querySelector('.tab-label')!;
		expect([...label.children].map((el) => el.getAttribute('data-testid') ?? el.className.split(' ')[0])).toEqual(['tab-background-a', 'tab-title']);
		expect(['a', 'b', 'c'].map((id) => screen.getByTestId(`tab-${id}`).classList.contains('background'))).toEqual([true, false, false]);
	});

	it('説明と読み上げの名前は Background session。印は 14px の線の絵で、紫のトークンの色', () => {
		strip([{ id: 'a', background: true }]);
		const el = mark('a')!;
		expect(el.getAttribute('role')).toBe('img');
		expect(el.getAttribute('aria-label')).toBe('Background session');
		expect(el.getAttribute('title')).toBe('Background session');
		expect(el.getAttribute('style') ?? '').toMatch(/(^|;)\s*color:\s*var\(--color-background-session\)/);
		const svg = el.querySelector('svg')!;
		expect([svg.getAttribute('width'), svg.getAttribute('height'), svg.getAttribute('stroke'), svg.getAttribute('aria-hidden')]).toEqual(['14', '14', 'currentColor', 'true']);
		expect(svg.querySelectorAll('path').length, 'drawn in place (no sprite of one page)').toBeGreaterThan(0);
	});

	it('ベルがあるときは 点・印・名前 の順。どちらも出る', () => {
		strip([{ id: 'a', background: true, bell: true }]);
		const label = screen.getByTestId('tab-a').querySelector('.tab-label')!;
		expect([...label.children].map((el) => el.getAttribute('data-testid') ?? el.className.split(' ')[0])).toEqual(['tab-bell-a', 'tab-background-a', 'tab-title']);
	});
});

describe('契約4・10: タブの名前・開く・閉じる・右クリックは今のまま', () => {
	it('名前の文字・タブの説明・閉じるボタン・未保存の印は変わらない', () => {
		strip([{ id: 'a', background: true, title: 'nightly', tooltip: 'tmux: nightly', dirty: true }]);
		const tab = screen.getByTestId('tab-a');
		expect(tab.querySelector('.tab-label')!.textContent!.trim()).toBe('nightly');
		expect(tab.getAttribute('title')).toBe('tmux: nightly');
		expect(screen.getByTestId('tab-close-a').getAttribute('aria-label')).toBe('Close nightly');
		expect(tab.querySelector('.tab-dirty')).not.toBeNull();
	});

	it('印の上で押しても・右クリックしても、タブを押したのと同じ', async () => {
		const { onActivate, onClose, onContextMenu } = strip([{ id: 'a', background: true }, { id: 'b', background: true }]);
		await fireEvent.click(mark('b')!);
		expect(onActivate).toHaveBeenCalledWith('b');
		await fireEvent.contextMenu(mark('b')!);
		expect(onContextMenu).toHaveBeenCalledTimes(1);
		expect(onContextMenu.mock.calls[0][0]).toBe('b');
		await fireEvent.click(screen.getByTestId('tab-close-b'));
		expect(onClose).toHaveBeenCalledWith('b');
	});
});

describe('MainArea: backgrounds のタブだけに印が出て、入れ替わる', () => {
	const kept = createRawSnippet<[Tab, boolean]>((tab) => ({ render: () => `<div data-testid="kept-${tab().id}"></div>` }));
	const content = createRawSnippet<[Tab, boolean]>(() => ({ render: () => '<div></div>' }));

	function workspace() {
		const doc = openDocument(emptyWorkspace(), 'file:///a/a.md', 'replace', { isDirty: () => false }).workspace;
		const terminal = newTerminalTab(doc);
		const web = newWebTab(terminal.workspace, 'https://example.com/').workspace;
		const one = newTmuxTab(web, 'dev');
		const two = newTmuxTab(one.workspace, 'dev', 'mini');
		const attach = newContentTab(two.workspace, { kind: 'claude-attach', sessionId: '029608b3', name: 'nightly' });
		return { ws: attach.workspace, one: one.tabId, two: two.tabId, attach: attach.tabId };
	}
	const mount = (ws: unknown, backgrounds?: ReadonlySet<string>) =>
		render(MainArea as unknown as Loose, {
			props: { ws, isDirty: () => false, onActivate: vi.fn(), onClose: vi.fn(), onMenu: vi.fn(), content, kept, bells: new Set(), ...(backgrounds ? { backgrounds } : {}) },
		});
	const marked = () => [...allMarks()].map((el) => el.getAttribute('data-testid')!.slice('tab-background-'.length));

	it('渡さなければ、どの種類のタブにも出ない', () => {
		mount(workspace().ws);
		expect(document.querySelectorAll('.tab').length).toBe(6);
		expect(marked()).toEqual([]);
	});

	it('付く → 移る → 離れる。中身の部品は作り直さない', async () => {
		const { ws, one, two, attach } = workspace();
		const { rerender } = mount(ws, new Set([one, attach]));
		const body = screen.getByTestId(`kept-${one}`);
		expect(marked()).toEqual([one, attach]);
		await rerender({ backgrounds: new Set([two, attach]) });
		expect(marked()).toEqual([two, attach]);
		await rerender({ backgrounds: new Set() });
		expect(marked()).toEqual([]);
		expect(screen.getByTestId(`kept-${one}`)).toBe(body);
	});

	it('選んだタブと選んでいないタブのどちらにも出る', async () => {
		const { ws, one, attach } = workspace();
		const { rerender } = mount(ws, new Set([one, attach]));
		const states = () => [one, attach].map((id) => [screen.getByTestId(`tab-${id}`).classList.contains('active'), mark(id) !== null]);
		expect(states()).toEqual([[false, true], [true, true]]);
		await rerender({ ws: activateTab(ws, one) });
		expect(states()).toEqual([[true, true], [false, true]]);
	});
});
