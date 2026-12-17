/**
 * 要件110 ステージ1 周回2 の受け入れテスト — tmux のパネル `TmuxPanel.svelte` の取り直しの口(docs/requirements/req-110.md 契約3
 * 「終わらせたらすぐ両方のパネル(Agents・tmux)を取り直す」/ AC-110-3 の画面の側。component プロジェクト・JSDOM)。
 *
 * ## 実装への契約(test-writer 2026-12-14 周回2)
 * - `export function refreshSessions(): void`: 一覧(`tmux_list`)をすぐ 1 回読み直す。ページは Agents のパネルの `onSessionEnded` で呼ぶ
 *   (`<AgentSessionsPanel onSessionEnded={() => tmuxPanel?.refreshSessions()} …>`。走査は src/lib/agents/agent-end.req110.acceptance.test.ts)
 * - 読み直すだけ(tmux を終わらせない・開かない)。ssh の root の窓では今の読み方(重ねない)のまま
 * - 契約8: tmux のパネルの End Session…(セッションごと= `tmux_kill_session`)は変えない
 *
 * ## 赤の源
 * `refreshSessions` が無いので呼べずに赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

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
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TmuxPanel from './TmuxPanel.svelte';

const ROOT = 'file:///Users/t/ffn/works/product-vellis';
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

beforeEach(() => {
	calls.length = 0;
	invoke.mockClear();
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe('契約3: the tmux panel reads its list again when the Agents panel ended a row', () => {
	it('refreshSessions() reads tmux_list once more at once, and sends nothing else', async () => {
		const result = render(TmuxPanel, { props: { rootUri: ROOT, active: true, onOpen: vi.fn() } });
		await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(0));
		await settled();
		const before = calls.length;
		const panel = result.component as unknown as { refreshSessions: () => void };
		expect(typeof panel.refreshSessions, 'TmuxPanel exports refreshSessions()').toBe('function');
		panel.refreshSessions();
		await waitFor(() => expect(calls.slice(before).filter((c) => c.cmd === 'tmux_list')).toHaveLength(1));
		await settled();
		expect([...new Set(calls.slice(before).map((c) => c.cmd))]).toEqual(['tmux_list']);
	});
});
