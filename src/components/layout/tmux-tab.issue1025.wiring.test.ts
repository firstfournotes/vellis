/**
 * Issue #1025(#1001 の試用)の受け入れテスト — リモートの tmux のタブの名前にホストを描かないこと(component プロジェクト・JSDOM)。
 *
 * 由谷(2026-12-13):「ウインドウのタイトルにホスト名が出るのでタブには不要ですね。タブ名が長くなるので、タブ名にホスト名はいらないですね。
 * マウスを当てたときのポップアップだけで良いです。」
 *
 * MainArea(`tabLabels` → TabStrip)が描くタブで確かめる:
 * - リモートの tmux のタブ: `.tab-title` は `tmux: <名前>`・`.tab-hint` の要素は無い・タブの見える文字にホストが入らない・
 *   title 属性(マウスを当てたときの表示)は `tmux: <名前> on <ホスト>`
 * - この Mac の tmux のタブ: `.tab-hint` も title 属性も無い(今までどおり)
 * - 同じ名前の 2 つのタブは、title 属性で見分けられる(この Mac は無し・リモートはホストを名指す)
 *
 * 見出しを決める純関数の期待は `src/lib/layout/tab-label.issue1001.acceptance.test.ts`、実機は
 * `tests/e2e/specs/issue1001-gate.e2e.ts` の G4。
 *
 * **実装の前に赤になる理由**: 今はリモートの tmux のタブに `.tab-hint`(ホスト)を描く。title 属性とこの Mac の側は今すでに緑(守り)。
 *
 * TerminalView そのものは使わず、`kept` の snippet に印だけを描く(`terminal-tab.wiring.test.ts` と同じ型)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import { emptyWorkspace, type Tab, type Workspace } from '$lib/layout/tabs';
import { newTmuxTab } from '$lib/layout/tmux-tabs';

const kept = createRawSnippet<[Tab, boolean]>((tab) => ({
	render: () => `<div class="kept-marker" data-testid="kept-${tab().id}"></div>`,
}));
const content = createRawSnippet<[Tab, boolean]>(() => ({ render: () => '<div data-testid="doc-body"></div>' }));

function mountMainArea(ws: Workspace) {
	return render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: { ws, isDirty: () => false, onActivate: vi.fn(), onClose: vi.fn(), onMenu: vi.fn(), content, kept },
	});
}

/** この Mac の `session` とリモート(`host`)の `session` のタブ(同じ名前)を 1 つの窓に。 */
function twins(session: string, host: string): { ws: Workspace; local: string; remote: string } {
	const first = newTmuxTab(emptyWorkspace(), session);
	const second = newTmuxTab(first.workspace, session, host);
	return { ws: second.workspace, local: first.tabId, remote: second.tabId };
}

/** タブの見える文字(題と、あれば hint。閉じるボタンなどは含めない)。 */
function visibleName(tab: HTMLElement): string {
	return (tab.querySelector('.tab-label')?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('#1025: リモートの tmux のタブの名前にホストを描かない(マウスを当てたときの表示だけ)', () => {
	it('リモートのタブ 1 つ: 題は `tmux: <名前>`・`.tab-hint` は無い・title 属性は `tmux: <名前> on <ホスト>`', () => {
		const made = newTmuxTab(emptyWorkspace(), 'main', 'vellis-e2e');
		mountMainArea(made.workspace);
		const tab = screen.getByTestId(`tab-${made.tabId}`);
		expect(tab.querySelector('.tab-title')?.textContent).toBe('tmux: main');
		expect(tab.querySelector('.tab-hint'), 'no hint: the host is not part of the tab’s name').toBeNull();
		expect(visibleName(tab)).toBe('tmux: main');
		expect(tab.getAttribute('title')).toBe('tmux: main on vellis-e2e');
	});

	it('host が user@host:port でも、見える文字にホストが入らない(title 属性にはそのまま)', () => {
		const made = newTmuxTab(emptyWorkspace(), 'my work', 'alice@nas:2222');
		mountMainArea(made.workspace);
		const tab = screen.getByTestId(`tab-${made.tabId}`);
		expect(tab.querySelector('.tab-hint')).toBeNull();
		expect(visibleName(tab)).toBe('tmux: my work');
		expect(visibleName(tab)).not.toContain('alice@nas:2222');
		expect(tab.getAttribute('title')).toBe('tmux: my work on alice@nas:2222');
	});

	it('この Mac とリモートの同じ名前の 2 つのタブ: どちらも `.tab-hint` は無く名前は同じ。title 属性で見分けられる', () => {
		const { ws, local, remote } = twins('vellis-gate-98s2-twin', 'vellis-e2e');
		mountMainArea(ws);
		const localTab = screen.getByTestId(`tab-${local}`);
		const remoteTab = screen.getByTestId(`tab-${remote}`);
		expect(remoteTab.querySelector('.tab-hint')).toBeNull();
		expect(localTab.querySelector('.tab-hint')).toBeNull();
		expect(visibleName(remoteTab)).toBe('tmux: vellis-gate-98s2-twin');
		expect(visibleName(localTab)).toBe('tmux: vellis-gate-98s2-twin');
		expect(remoteTab.getAttribute('title')).toBe('tmux: vellis-gate-98s2-twin on vellis-e2e');
		expect(localTab.hasAttribute('title')).toBe(false);
	});
});
