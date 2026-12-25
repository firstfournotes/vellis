/**
 * main の取り込みで AgentSessionsPanel.issue1120.wiring.test.ts から移した(2026-12-24・区分 B=期待を変えない整理。根拠= docs/requirements/req-111.md
 * 契約1)。部品は `SessionsPanel.svelte`。直したのは import 先・prop(`onSessionEnded` は無い)・`tmux_list` の答え(tmux のセッションは無い= この
 * エージェントの行は自分の行で出る)・`@tauri-apps/api/event` のモックだけ。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * Issue #1120 の受け入れテスト — Agents のパネル `AgentSessionsPanel.svelte` の改名の欄とエラーの表示は sanitize した文字・
 * `tmux_rename_session` に送るのは生の名前(component プロジェクト・JSDOM)。
 *
 * 振る舞いの全部は共有モジュールのテスト(src/lib/agents/agent-rename-input.issue1120.wiring.test.ts)で見る。ここは、この部品が
 * そのモジュールの値を描いていることだけを見る(部品は変えない見込み)。作りは AgentSessionsPanel.req116 と同じ。
 *
 * ## 赤の源(実装の前)
 * 欄に生の名前・エラーの行に生の文が出るので、値の不一致で赤。書き換えて送る 1 件は緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';

const RAW = 'ev\u202Eil\u200B-work';
const SHOWN = 'evil-work';
const KEY = 'pid:4101';
const NOW = 1_796_800_000_000;

const ROW = {
	key: KEY,
	kind: 'claude',
	origin: { place: 'tmux', tty: 'ttys031', session: RAW },
	status: { kind: 'idle' },
	display: { symbol: '○', label: 'Idle', detail: null },
	name: 'fix-tests',
	cwd: '~/work/vellis',
	session_id: null,
	pid: 4101,
	started_at_ms: NOW - 900_000,
	changed_at_ms: NOW - 60_000,
	msg: null,
	children: [],
	active_children: 0,
	usage: null,
};
const LISTING = {
	rows: [ROW],
	rootDisplay: '~/work/vellis',
	home: '/Users/someone',
	remote: false,
	tmuxAvailable: true,
	claudeFound: true,
	codexFound: true,
	failure: null,
	defaultName: 'vellis',
	worktrees: {},
};

let failure: string | null = null;
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
	if (cmd === 'agent_panel_list') return structuredClone(LISTING);
	if (cmd === 'tmux_list') return { available: true, remote: false, defaultName: 'vellis', rows: [] };
	if (cmd === 'tmux_rename_session') {
		if (failure !== null) throw failure;
		return String(args?.name);
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ message: vi.fn(async () => 'Cancel') }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';

const renames = () => invoke.mock.calls.filter(([cmd]) => cmd === 'tmux_rename_session').map(([, args]) => args);

async function startRename(): Promise<HTMLInputElement> {
	render(SessionsPanel, {
		props: { rootUri: 'file:///Users/someone/work/vellis', active: true, onOpenTmux: vi.fn(), onOpenAttach: vi.fn(), onCreate: vi.fn() },
	});
	await fireEvent.contextMenu(await screen.findByTestId(`agents-row-${KEY}`));
	await fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename Session…' }));
	return (await screen.findByTestId(`agents-rename-input-${KEY}`)) as HTMLInputElement;
}

beforeEach(() => {
	failure = null;
	invoke.mockClear();
});

afterEach(cleanup);

describe('Issue #1120: エージェントの行の改名の欄', () => {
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
		const line = await screen.findByTestId(`agents-rename-error-${KEY}`);
		expect(line.textContent?.trim()).toBe(`can't find session: ${SHOWN} no server running`);
	});
});
