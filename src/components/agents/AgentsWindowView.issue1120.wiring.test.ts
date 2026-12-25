/**
 * Issue #1120 の受け入れテスト — Agents の窓 `AgentsWindowView.svelte` の改名の欄とエラーの表示は sanitize した文字・
 * `tmux_rename_session` に送るのは生の名前(component プロジェクト・JSDOM)。
 *
 * 振る舞いの全部は共有モジュールのテスト(src/lib/agents/agent-rename-input.issue1120.wiring.test.ts)で見る。ここは、この部品が
 * そのモジュールの値を描いていることだけを見る(部品は変えない見込み)。作りは AgentsWindowView.req116 と同じ。
 *
 * ## 赤の源(実装の前)
 * 欄に生の名前・エラーの行に生の文が出るので、値の不一致で赤。書き換えて送る 1 件は緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';

const RAW = 'ev\u202Eil\u200B-work';
const SHOWN = 'evil-work';
const KEY = 'pid:4102';
const NOW = 1_796_800_000_000;

let failure: string | null = null;
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
	if (cmd === 'tmux_rename_session') {
		if (failure !== null) throw failure;
		return String(args?.name);
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ message: vi.fn(async () => 'Cancel') }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot } from '$lib/agents/snapshot';

const ROOT = { path: '/Users/me/work/vellis', display_path: '~/work/vellis' };
const ROW = {
	key: KEY,
	kind: 'claude',
	origin: { place: 'tmux', tty: 'ttys024', session: RAW },
	status: { kind: 'idle' },
	display: { symbol: '○', label: 'Idle', detail: null },
	name: 'fix-tests',
	cwd: ROOT.display_path,
	session_id: null,
	pid: 4102,
	started_at_ms: NOW - 900_000,
	changed_at_ms: NOW - 60_000,
	msg: null,
	children: [],
	active_children: 0,
	usage: null,
	root: ROOT,
} as AgentRow;
const SNAPSHOT: AgentsSnapshot = {
	machines: [
		{
			name: 'This Mac',
			places: [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows: [ROW] }],
			remote: null,
			roots: [{ ...ROOT, name: 'vellis', parent_hint: null, waiting: 0, rows: [ROW] }],
		},
	],
	waiting_count: 0,
	usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
	failure: null,
	stale: false,
	updated_at_ms: NOW - 3_000,
	generated_at_ms: NOW,
};

const renames = () => invoke.mock.calls.filter(([cmd]) => cmd === 'tmux_rename_session').map(([, args]) => args);

async function startRename(): Promise<HTMLInputElement> {
	const handlers = { onToggleAlwaysOnTop: vi.fn(), onFocusSession: vi.fn(), onMarkRead: vi.fn(), onOpenRoot: vi.fn(), onSessionEnded: vi.fn() };
	render(AgentsWindowView, { props: { snapshot: SNAPSHOT, alwaysOnTop: false, nowMs: NOW, ...handlers } as never });
	await fireEvent.contextMenu(screen.getByTestId(`agent-row-${KEY}`));
	await fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename Session…' }));
	return (await screen.findByTestId(`agent-rename-input-${KEY}`)) as HTMLInputElement;
}

beforeEach(() => {
	failure = null;
	invoke.mockClear();
});

afterEach(cleanup);

describe('Issue #1120: Agents の窓の改名の欄', () => {
	it('欄は sanitize した名前で始まり、何も変えずに Enter → session も name も生の名前', async () => {
		const input = await startRename();
		expect(input.value).toBe(SHOWN);
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(renames()).toEqual([{ session: RAW, name: RAW }]));
	});

	it('書き換えて Enter → 書いた値・session は生の名前', async () => {
		const input = await startRename();
		await fireEvent.input(input, { target: { value: 'renamed' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(renames()).toEqual([{ session: RAW, name: 'renamed' }]));
	});

	it('エラーの行は、改行を空白にして sanitize した文', async () => {
		failure = `can't find session: ${RAW}\nno server running`;
		const input = await startRename();
		await fireEvent.keyDown(input, { key: 'Enter' });
		const line = await screen.findByTestId(`agent-rename-error-${KEY}`);
		expect(line.textContent?.trim()).toBe(`can't find session: ${SHOWN} no server running`);
	});
});
