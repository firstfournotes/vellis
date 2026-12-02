/**
 * 要件92 の受け入れテスト(docs/requirements/req-92.md)— StatusBar(component プロジェクト・`StatusBar.svelte` を JSDOM に単体マウントする)
 *
 * 要件92 追補a で改めた(2026-12-01 由谷承認): 第1段(契約6 の 1)で StatusBar の左右の端に置いた Left / Right Sidebar の切り替えボタンは、
 * 追補a 契約5「StatusBar の左右の切り替えボタンは外し、切り替えはタイトルバーの 1 か所にする」でタイトルバーの帯(`layout/TitleBar.svelte`)
 * へ移った。第1段のテスト(ボタンの有無・aria-pressed・押下)は TitleBar.wiring.test.ts が同じ形で引き継ぐ。本ファイルは
 * 「StatusBar にボタンが無いこと」と「root・ファイル名・版の表示は今までどおり」を固定する。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `StatusBar.svelte` から props `leftSidebarShown` / `rightSidebarShown` / `onToggleLeftSidebar` / `onToggleRightSidebar` と
 *   `button.status-sidebar-toggle`(`status-toggle-left` / `status-toggle-right`・`Toggle Left Sidebar` / `Toggle Right Sidebar`)を外す。
 *   `footer.status-bar` に `<button>` は無い
 * - 第1段より前の StatusBar の形(root・ファイル名・版)は変えない
 *
 * ## スタブの設計
 * - `$lib/buildInfo` の `getBuildInfo` をモック(StatusBar が onMount で読む)。`$lib/ipc` もモック(念のため)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/buildInfo', () => ({
	getBuildInfo: vi.fn(async () => ({
		version: '0.0.0',
		buildNumber: '1',
		buildTime: '2026-11-30T00:00:00Z',
		channel: 'dev',
		flags: {},
	})),
}));

import StatusBar from './StatusBar.svelte';
import { windowState } from '../stores/window-state.svelte';

const ROOT = 'file:///Users/x/notes';

const bar = () => document.querySelector('footer.status-bar') as HTMLElement;

beforeEach(() => {
	windowState.applyRoot(ROOT, [], false);
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('要件92 追補a 契約5: StatusBar に左右の切り替えボタンは無い(切り替えはタイトルバーの 1 か所)', () => {
	it('第1段の props を渡しても、ボタンは描かれない(status-toggle-left / status-toggle-right・<button> が無い)', async () => {
		render(StatusBar, {
			props: { leftSidebarShown: true, rightSidebarShown: false, onToggleLeftSidebar: vi.fn(), onToggleRightSidebar: vi.fn() } as never,
		});
		await waitFor(() => expect(bar()).toBeTruthy());
		expect(screen.queryByTestId('status-toggle-left')).toBeNull();
		expect(screen.queryByTestId('status-toggle-right')).toBeNull();
		expect(screen.queryByLabelText('Toggle Left Sidebar')).toBeNull();
		expect(screen.queryByLabelText('Toggle Right Sidebar')).toBeNull();
		expect(bar().querySelectorAll('button')).toHaveLength(0);
		expect(bar().querySelectorAll('.status-sidebar-toggle')).toHaveLength(0);
	});

	it('prop を渡さなくても同じ(今までの StatusBar のまま: root と版は出る)', async () => {
		render(StatusBar);
		expect(bar().querySelectorAll('button')).toHaveLength(0);
		expect(bar().querySelector('.status-root')?.textContent).toContain('/Users/x/notes');
		await waitFor(() => expect(bar().querySelector('.status-version')?.textContent).toBe('v0.0.0'));
	});
});
