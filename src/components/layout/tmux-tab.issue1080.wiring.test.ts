/**
 * Issue #1080 の受け入れテスト — MainArea が描く tmux のタブ(AC5・component プロジェクト・JSDOM。作りは tmux-tab.issue1025.wiring.test.ts と同じ)。
 *
 * タブに見える題と title 属性(マウスを当てたときの表示)は sanitize した文字。タブを押したときの操作(id)は変わらない。
 * 契約と判断は `src/lib/layout/tmux-tab.issue1080.acceptance.test.ts` の頭。
 *
 * main の取り込みで改めた(2026-12-24・区分 A=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約11 (j)・AC-111-11): 見出しは `tmux: <名前>` → 名前だけ。
 * sanitize の期待と、ssh のタブの tooltip(`tmux: <名前> on <ホスト>`= #1001)は同じ。
 *
 * **実装の前に赤になる理由**: 題と title 属性に生の名前とホストが出る。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet, type Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import MainArea from './MainArea.svelte';
import { emptyWorkspace, type Tab, type Workspace } from '$lib/layout/tabs';
import { newTmuxTab } from '$lib/layout/tmux-tabs';

const kept = createRawSnippet<[Tab, boolean]>((tab) => ({ render: () => `<div data-testid="kept-${tab().id}"></div>` }));
const content = createRawSnippet<[Tab, boolean]>(() => ({ render: () => '<div data-testid="doc-body"></div>' }));

function mountMainArea(ws: Workspace) {
	return render(MainArea as unknown as Component<Record<string, unknown>>, {
		props: { ws, isDirty: () => false, onActivate: vi.fn(), onClose: vi.fn(), onMenu: vi.fn(), content, kept },
	});
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('AC5: 描いたタブの題と title 属性は sanitize した文字', () => {
	it('この Mac のタブ: 題は通した名前・title 属性は無いまま', () => {
		const made = newTmuxTab(emptyWorkspace(), 'ev\u202Eil\u200B-work');
		mountMainArea(made.workspace);
		const tab = screen.getByTestId(`tab-${made.tabId}`);
		expect(tab.querySelector('.tab-title')?.textContent).toBe('evil-work');
		expect(tab.hasAttribute('title')).toBe(false);
	});

	it('ssh のタブ: title 属性は名前もホストも通した文字', () => {
		const made = newTmuxTab(emptyWorkspace(), 'ev\u202Eil\u200B-work', 'alice@n\u202Eas:2222');
		mountMainArea(made.workspace);
		const tab = screen.getByTestId(`tab-${made.tabId}`);
		expect(tab.querySelector('.tab-title')?.textContent).toBe('evil-work');
		expect(tab.getAttribute('title')).toBe('tmux: evil-work on alice@nas:2222');
	});
});
