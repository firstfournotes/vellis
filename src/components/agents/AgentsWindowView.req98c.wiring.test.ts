/**
 * 要件98 ステージ2 周回3(code-review 3 の任意の直し)の受け入れテスト — Agents の窓が前のときの File ▸ SSH Machines…
 * (component プロジェクト・JSDOM)。
 *
 * メニューの知らせ(`MENU_SSH_MACHINES_EVENT`)は前の窓に届く(Rust の `handle_menu_open_click`=focused_or_first_window。
 * Agents の窓も入る)。今は Agents の窓のページが聞いておらず、何も起きない。
 *
 * **実装の前に赤になる理由**: `AgentsWindowView` に `openMachinesSignal` の prop が無い(値が増えてもシートが開かない)。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * - `AgentsWindowView` の prop `openMachinesSignal?: number`(既定 0)。値が前より増えたら、Machines… を押したのと同じく
 *   シートを開き `onLoadSshHosts()` を 1 回呼ぶ。マウントのときの値では開かない(0 でも 1 でも)。開いている間に増えても、
 *   シートは 1 つのまま(一覧は読み直してよい)
 * - `src/routes/agents/+page.svelte` は `$lib/dashboard-tmux` の `MENU_SSH_MACHINES_EVENT` を `listen` し、その値を 1 増やして渡す
 *   (`dashboard-tmux-remote.req98c.page-wiring.acceptance.test.ts`)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 部品の中の sheetOpen を外から開く口は「数の合図」にする(bindable にすると、ページがシートの開閉を持つことになり、
 *   要件94 のテストが見る部品の中の開閉と二重になる)。マウントのときの値で開かないのは、窓を開き直したときに勝手に開かないため
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import AgentsWindowView from './AgentsWindowView.svelte';
import type { SshHostList } from '$lib/agents/snapshot';

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

function renderView(over: Record<string, unknown> = {}) {
	const onLoadSshHosts = vi.fn();
	const props = {
		snapshot: null,
		alwaysOnTop: false,
		nowMs: 1_796_400_000_000,
		onToggleAlwaysOnTop: vi.fn(),
		onFocusSession: vi.fn(),
		onMarkRead: vi.fn(),
		sshHosts: hosts,
		onLoadSshHosts,
		onSetRemoteHosts: vi.fn(),
		...over,
	};
	const utils = render(AgentsWindowView, { props: props as never });
	return { ...utils, props, onLoadSshHosts };
}

const sheets = () => screen.queryAllByTestId('machines-sheet');

afterEach(() => {
	cleanup();
});

describe('code-review 3: Agents の窓が前のとき、File ▸ SSH Machines… でシートが開く', () => {
	it('マウントのときの値では開かない', async () => {
		const { onLoadSshHosts } = renderView({ openMachinesSignal: 1 });
		await tick();
		expect(sheets()).toHaveLength(0);
		expect(onLoadSshHosts).not.toHaveBeenCalled();
	});

	it('値が増えたらシートを開き、一覧を読む。開いている間に増えてもシートは 1 つ', async () => {
		const { props, rerender, onLoadSshHosts } = renderView({ openMachinesSignal: 0 });
		await tick();
		await rerender({ ...props, openMachinesSignal: 1 } as never);
		await tick();
		expect(sheets()).toHaveLength(1);
		expect(onLoadSshHosts).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId('agents-machines').getAttribute('aria-expanded')).toBe('true');
		await rerender({ ...props, openMachinesSignal: 2 } as never);
		await tick();
		expect(sheets()).toHaveLength(1);
	});

	it('閉じた後にまた増えたら、また開く', async () => {
		const { props, rerender } = renderView({ openMachinesSignal: 0 });
		await tick();
		await rerender({ ...props, openMachinesSignal: 1 } as never);
		await tick();
		screen.getByTestId('machines-done').click();
		await tick();
		expect(sheets()).toHaveLength(0);
		await rerender({ ...props, openMachinesSignal: 2 } as never);
		await tick();
		expect(sheets()).toHaveLength(1);
	});
});
