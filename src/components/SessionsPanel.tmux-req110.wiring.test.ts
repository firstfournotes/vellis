/**
 * 要件111 第2周a で TmuxPanel.req110.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3))。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約1):
 * - パネルが 1 つになったので、Agents のパネルから tmux のパネルに知らせる道(ページが `onSessionEnded` で `tmuxPanel.refreshSessions()` を呼ぶ)
 *   は無くなった。行を終わらせたら同じパネルが 2 つの一覧(agent_panel_list と tmux_list)を読み直す。
 *   - 「refreshSessions() は tmux_list を 1 回だけ読み、ほかは送らない」→「refreshSessions() は agent_panel_list → tmux_list を 1 回ずつ読み、
 *     ほかは送らない」(refreshSessions() 自体は残る。ページが作った直後などに呼ぶ)
 *   - tmux のセッションの行の End Session…(kill-session)の後も、同じパネルが 2 つの一覧を読み直す(1 件足した)
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを
 * 足したこと・`@tauri-apps/api/event` のモック。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * 要件110 ステージ1 周回2 の受け入れテスト — tmux のパネル `TmuxPanel.svelte` の取り直しの口(docs/requirements/req-110.md 契約3
 * 「終わらせたらすぐ両方のパネル(Agents・tmux)を取り直す」/ AC-110-3 の画面の側。component プロジェクト・JSDOM)。
 *
 * ## 実装への契約(test-writer 2026-12-14 周回2)
 * - `export function refreshSessions(): void`: 一覧をすぐ 1 回読み直す
 * - 読み直すだけ(tmux を終わらせない・開かない)。ssh の root の窓では今の読み方(重ねない)のまま
 * - 契約8: tmux のパネルの End Session…(セッションごと= `tmux_kill_session`)は変えない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));

const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		return {
			available: true,
			remote: false,
			defaultName: 'vellis',
			rows: [{ id: '$4', name: 'coo', title: null, folder: '.', opened: 'none', activity: 1000, age: '3 min ago' }],
		};
	}
	if (cmd === 'agent_panel_list') {
		return {
			rows: [],
			rootDisplay: '~/ffn/works/product-vellis',
			home: '/Users/t',
			remote: false,
			tmuxAvailable: true,
			claudeFound: true,
			codexFound: true,
			failure: null,
			defaultName: 'product-vellis',
			worktrees: {},
		};
	}
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';
import { END_SESSION_BUTTON } from '$lib/tmux-panel';

const ROOT = 'file:///Users/t/ffn/works/product-vellis';
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

function mount() {
	return render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux: vi.fn(), onCreate: vi.fn() } as never });
}

beforeEach(() => {
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe('要件111 契約1(もと要件110 契約3): the Sessions panel reads both of its lists again', () => {
	// 要件111 で改めた(根拠= req-111.md 契約1。パネルが 1 つになり、読み直しは同じパネルの 2 つの一覧)。
	// 前: refreshSessions() は tmux_list を 1 回だけ読み、ほかは何も送らない。
	// 後: refreshSessions() は agent_panel_list → tmux_list の順に 1 回ずつ読み、ほかは何も送らない(終わらせない・開かない)。
	it('refreshSessions() reads agent_panel_list then tmux_list once each, at once, and sends nothing else', async () => {
		const result = mount();
		await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(0));
		await settled();
		const before = calls.length;
		const panel = result.component as unknown as { refreshSessions: () => void };
		expect(typeof panel.refreshSessions, 'SessionsPanel exports refreshSessions()').toBe('function');
		panel.refreshSessions();
		await waitFor(() => expect(calls.slice(before).filter((c) => c.cmd === 'tmux_list')).toHaveLength(1));
		await settled();
		expect(calls.slice(before).map((c) => c.cmd)).toEqual(['agent_panel_list', 'tmux_list']);
	});

	// 要件111 で足した(根拠= req-111.md 契約1・14。End Session… の後に読み直すのは同じパネルの 2 つの一覧)。
	it('after End Session… of a tmux session row (kill-session), the same panel reads agent_panel_list and tmux_list again', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await settled();
		const before = calls.length;
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'coo' }));
		const afterKill = () => {
			const cmds = calls.slice(before).map((c) => c.cmd);
			return cmds.slice(cmds.indexOf('tmux_kill_session') + 1);
		};
		await waitFor(() =>
			expect(afterKill(), 'both lists are read after the session was ended').toEqual(expect.arrayContaining(['agent_panel_list', 'tmux_list'])),
		);
		expect(afterKill().indexOf('agent_panel_list'), 'agent_panel_list first').toBeLessThan(afterKill().indexOf('tmux_list'));
	});
});
