/**
 * 要件111 ステージ2(docs/requirements/req-111.md 契約14・17・19 / AC-111-12・15)と要件110 ステージ2(req-110.md 契約9 / AC-110-7)の
 * 画面の側 — ssh の root の窓の Sessions のパネル(`SessionsPanel.svelte`)の End Session…。component プロジェクト・JSDOM。
 * test-writer 2026-12-20(要件111 ステージ2 に `loop/req-110-stage2` 73ef84c1 を取り込んだあと)。
 *
 * ## 契約(このファイルが固定するもの)
 * ssh の root の窓(rootUri = ssh://mini/…・tmux_list の答えに host)でも、行の種類ごとの終わらせ方は手元の窓と同じ(契約19 が契約14 を当てる):
 * - (a) tmux のセッションの行(`tmux-row-<id>`。エージェントが 0・1・2 つ以上のどれでも): 項目は Open・Open and Detach Others・Copy Folder Path・
 *   Rename Session…(押せる。要件113 ステージ2 で改めた= 前は ssh の root では灰色=要件108 (d))・End Session…(押せる)。End Session… は要件95 契約9・要件108 の道=シート
 *   (題 `End tmux Session?`・本文 `“<名前>” and everything running in it will be ended.`・End Session / Cancel)→ End Session のときだけ
 *   `tmux_kill_session { session: <名前>, remote: true }`(ページから送るのは名前と真偽だけ=契約17。ホストは Rust が窓から決める)。
 *   `agents_end_session` は送らない(子の行があってもセッションごと)。終わらせたら同じパネルが 2 つの一覧(agent_panel_list・tmux_list)を読み直す
 * - (b) 子の行(2 つ以上のエージェントがいるセッションのペインごとの行)と tmux の外の行: 要件110 の `agentRowMenuItems(row, { remote: true })` と
 *   `endAgentRow`(`$lib/agents/agent-end`)の道。tmux の中の子の行・tmux · Background の子の行・Background の行は押せて、シート
 *   (題 `End Agent Session?`・本文 `endAgentSessionMessage(row)`)→ End Session のときだけ `agents_end_session { key }`(key だけ)→
 *   2 つの一覧を読み直す。`tmux_kill_session` は送らない。Rust の答えの 1 行(notice)・invoke の失敗は `agents-click-notice` の 1 行。
 *   Other の行は灰色(`CANNOT_END_OTHER_MESSAGE`)・ほかのアプリの端末の行は灰色(`cannotEndMessage(<場所>)`)で、押しても何も起きない
 * - Cancel・Escape(null)・ほかの答えでは何も送らず、どちらの一覧も読み直さない
 * - (c) 手元の窓は変えない: 同じ形の行で、tmux のセッションの行は `tmux_kill_session { session }`(remote なし)・子の行は `agents_end_session { key }`
 *
 * ## 赤/緑の見込み
 * 要件111 ステージ1(417bd7aa まで)の agent-end.ts は ssh の root の行の End Session… を灰色(END_SESSION_REMOTE_UNAVAILABLE)にしていた
 * ので、(b) の押せる行の件はそこでは赤。要件110 ステージ2 の agent-end.ts(remote を見ない)を取り込んだ今は、部品の配線(`endAgent` が
 * `endAgentRow(agent, …, { remote })` を呼ぶ・`endTmuxSession` が remoteHost のときに `remote: true` を付ける)がそのまま効くので緑の見込み
 * (見張り)。(a)・(c) は要件108・111 ステージ1 で動いている(見張り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };

const NOW = 1_796_900_000_000;

function agent(key: string, origin: Record<string, unknown>, name: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '/srv/u/vellis',
		session_id: null,
		pid: 5101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

/** The rows of one machine: `prefix` = `remote:mini:` (the ssh root's) or '' (this Mac's). */
function machine(prefix: string) {
	const SOLO_AGENT = agent(`${prefix}pid:5101`, { place: 'tmux', tty: null, session: 'solo' }, 'solo', { pid: 5101 });
	const PANE_A = agent(`${prefix}pid:5201`, { place: 'tmux', tty: null, session: 'pair' }, 'pair-a', { pid: 5201, started_at_ms: NOW - 800_000 });
	const PANE_B = agent(`${prefix}pid:5301`, { place: 'tmux', tty: null, session: 'pair', background_id: 'bg111b', pane_pid: 5300 }, 'pair-b', {
		pid: 5301,
		started_at_ms: NOW - 700_000,
	});
	const BG = agent(`${prefix}bg:bg111ok`, { place: 'background', tty: null }, 'nightly', { pid: null, started_at_ms: NOW - 50_000 });
	const OTHER = agent(`${prefix}pid:700`, { place: 'other', tty: null }, 'elsewhere', { pid: 700, started_at_ms: NOW - 40_000 });
	const ITERM = agent(`${prefix}pid:5200`, { place: 'app', name: 'iTerm', tty: null }, 'mako', { pid: 5200, started_at_ms: NOW - 30_000 });
	const tmuxRow = (id: string, name: string, activity: number, agents: AnyRow[]) => ({
		id,
		name,
		title: agents.length === 0 ? 'zsh' : null,
		folder: '.',
		opened: 'none',
		activity,
		age: '1 min ago',
		path: '/srv/u/vellis',
		agents,
	});
	return {
		SOLO_AGENT,
		PANE_A,
		PANE_B,
		BG,
		OTHER,
		ITERM,
		/** One agent: the session's row only. */
		SOLO: tmuxRow('$1', 'solo', 1_796_899_990, [SOLO_AGENT]),
		/** Two agents (a pane's agent and a Background attached from a pane): the session's row and two child rows. */
		PAIR: tmuxRow('$2', 'pair', 1_796_899_980, [PANE_A, PANE_B]),
		/** No agent: a Terminal session. */
		SHELL: tmuxRow('$3', 'shell', 1_796_899_970, []),
	};
}

const REMOTE = machine('remote:mini:');
const LOCAL = machine('');

let agentListing: Record<string, unknown>;
let tmuxListing: Record<string, unknown>;
let endAnswer: unknown = { action: 'ended' };
let endFails: string | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(agentListing));
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	if (cmd === 'tmux_kill_session') return null;
	if (cmd === 'agents_end_session') {
		if (endFails) throw new Error(endFails);
		return endAnswer;
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => undefined) }));

import SessionsPanel from './SessionsPanel.svelte';
import { CANNOT_END_OTHER_MESSAGE, END_AGENT_SESSION_TITLE, cannotEndMessage, endAgentSessionMessage } from '$lib/agents/agent-end';
import { agentRowMenuItems } from '$lib/agents/agent-row-menu';
import type { AgentRow } from '$lib/agents/snapshot';
import { END_SESSION_BUTTON, END_SESSION_CANCEL, END_SESSION_TITLE, endSessionMessage } from '$lib/tmux-panel';

const SSH_ROOT = 'ssh://mini/srv/u/vellis';
const LOCAL_ROOT = 'file:///Users/someone/work/vellis';
const END = 'End Session…';
/** 要件111 契約14 + 要件116 の置き場(判断の記録のステージ1 の 5): a tmux session's row. */
const TMUX_ROW_ITEMS = ['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', END];

function useMachine(which: 'remote' | 'local') {
	const m = which === 'remote' ? REMOTE : LOCAL;
	const remote = which === 'remote';
	agentListing = {
		rows: [m.SOLO_AGENT, m.PANE_A, m.PANE_B, m.BG, m.OTHER, m.ITERM],
		rootDisplay: remote ? '/srv/u/vellis' : '~/work/vellis',
		home: remote ? '/home/u' : '/Users/someone',
		remote,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
		worktrees: {},
	};
	tmuxListing = remote
		? { available: true, remote: true, host: 'mini', home: '/home/u', defaultName: 'vellis', rows: [m.SOLO, m.PAIR, m.SHELL] }
		: { available: true, remote: false, defaultName: 'vellis', rows: [m.SOLO, m.PAIR, m.SHELL] };
	return m;
}

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const isRead = (cmd: string) => cmd === 'agent_panel_list' || cmd === 'tmux_list';
const readsSince = (from: number) => calls.slice(from).filter((c) => isRead(c.cmd)).length;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuLabels = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

/** windowFocused: false (no periodic read: only the reads an end asks for are counted). */
function mount(rootUri: string) {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	render(SessionsPanel, { props: { rootUri, active: true, windowFocused: false, onOpenTmux, onOpenAttach } as never });
	return { onOpenTmux, onOpenAttach };
}

/** The first read (agent_panel_list → tmux_list) is done: the length of `calls` then. */
async function firstReadDone(): Promise<number> {
	await waitFor(() => expect(calls.some((c) => c.cmd === 'tmux_list')).toBe(true));
	await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
	await settled();
	return calls.length;
}

async function rightClick(testid: string) {
	await waitFor(() => expect(screen.getByTestId(testid)).toBeTruthy());
	await fireEvent.contextMenu(screen.getByTestId(testid));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

async function closeMenu() {
	await fireEvent.keyDown(window, { key: 'Escape' });
	await settled();
}

/** After `calls[at]`, both lists were read again (agent_panel_list and tmux_list). */
async function bothListsReadAfter(at: number) {
	await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'agent_panel_list'), 'agent_panel_list after the end').toBe(true));
	await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'tmux_list'), 'tmux_list after the end').toBe(true));
}

beforeEach(() => {
	useMachine('remote');
	endAnswer = { action: 'ended' };
	endFails = null;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// (a) tmux のセッションの行
// ---------------------------------------------------------------------------

describe('AC-111-12・15 (a): an ssh root window — End Session… of a tmux session’s row ends the whole session (kill-session)', () => {
	it('the rows are as 契約2: one row per session, the child rows of the session with two agents, no row of its own for the only agent', async () => {
		mount(SSH_ROOT);
		await firstReadDone();
		for (const id of ['$1', '$2', '$3']) expect(screen.getByTestId(`tmux-row-${id}`), id).toBeTruthy();
		for (const child of [REMOTE.PANE_A, REMOTE.PANE_B]) {
			expect(screen.getByTestId(`agents-row-${child.key}`).classList.contains('session-child'), child.key).toBe(true);
		}
		expect(screen.queryByTestId(`agents-row-${REMOTE.SOLO_AGENT.key}`), 'the only agent of solo is in its session’s row').toBeNull();
		for (const own of [REMOTE.BG, REMOTE.OTHER, REMOTE.ITERM]) {
			expect(screen.getByTestId(`agents-row-${own.key}`).classList.contains('session-child'), own.key).toBe(false);
		}
	});

	it.each([
		['one agent', '$1', 'solo'],
		['two agents (child rows)', '$2', 'pair'],
		['a Terminal session', '$3', 'shell'],
	])('%s: the menu of 契約14 (Rename Session… and End Session… enabled)', async (_label, id) => {
		mount(SSH_ROOT);
		await firstReadDone();
		await rightClick(`tmux-row-${id}`);
		expect(menuLabels()).toEqual(TMUX_ROW_ITEMS);
		// 要件113 ステージ2 で改めた(2026-12-23・仕様の変更に合わせる。根拠= req-113.md 契約8・AC-113-7、req-111.md 契約19)。
		// 前: 灰色(要件108 (d))。後: 押せる(手元の窓と同じ)。
		expect(isGreyed(menuItem('Rename Session…')), 'Rename Session… is enabled in an ssh root window (要件113 ステージ2)').toBe(false);
		const end = menuItem(END);
		expect(isGreyed(end)).toBe(false);
		expect(end.getAttribute('title') ?? '').toBe('');
	});

	it.each([
		['one agent', '$1', 'solo'],
		['two agents (child rows)', '$2', 'pair'],
		['a Terminal session', '$3', 'shell'],
	])('%s: the tmux sheet, then tmux_kill_session { session, remote: true } only; both lists are read again', async (_label, id, name) => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount(SSH_ROOT);
		const before = await firstReadDone();
		await rightClick(`tmux-row-${id}`);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0]!;
		expect(text).toBe(endSessionMessage(name));
		expect(text).toBe(`“${name}” and everything running in it will be ended.`);
		expect(options).toEqual({ title: END_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
		expect(of('tmux_kill_session')[0]!.args).toEqual({ session: name, remote: true });
		const at = calls.findIndex((c) => c.cmd === 'tmux_kill_session');
		await bothListsReadAfter(at);
		await settled();
		expect(of('agents_end_session'), 'a session’s row never sends agents_end_session').toHaveLength(0);
		expect([...new Set(calls.slice(before).map((c) => c.cmd))].sort()).toEqual(['agent_panel_list', 'tmux_kill_session', 'tmux_list']);
	});

	it.each([
		['Cancel', 'Cancel'],
		['Escape', null],
		['another answer', 'Ok'],
	])('%s on the tmux sheet: nothing is sent, nothing is read again', async (_label, answer) => {
		dialog.mockResolvedValue(answer);
		mount(SSH_ROOT);
		const before = await firstReadDone();
		await rightClick('tmux-row-$2');
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(of('tmux_kill_session')).toHaveLength(0);
		expect(of('agents_end_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
	});
});

// ---------------------------------------------------------------------------
// (b) 子の行・tmux の外の行
// ---------------------------------------------------------------------------

describe('AC-110-7・AC-111-12・15 (b): an ssh root window — a child row and a row outside tmux end as 要件110 (the key only)', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it.each([
		['a child row (an agent in a pane)', 'PANE_A'],
		['a child row (a Background attached from a pane: tmux · Background)', 'PANE_B'],
		['a Background row outside tmux', 'BG'],
	] as const)('%s: the items of agentRowMenuItems(row, { remote: true }); End Session… is enabled', async (_label, which) => {
		const row = REMOTE[which];
		mount(SSH_ROOT);
		await firstReadDone();
		await rightClick(`agents-row-${row.key}`);
		expect(menuLabels()).toEqual(agentRowMenuItems(row as unknown as AgentRow, { remote: true }).map((item) => item.label));
		expect(menuLabels()).toContain(END);
		const end = menuItem(END);
		expect(isGreyed(end), 'End Session… is enabled in an ssh root window (要件110 契約9)').toBe(false);
		expect(end.getAttribute('title') ?? '').toBe('');
	});

	it.each([
		['a child row (an agent in a pane)', 'PANE_A'],
		['a child row (tmux · Background)', 'PANE_B'],
		['a Background row outside tmux', 'BG'],
	] as const)('%s: the agent’s sheet, then agents_end_session { key } only; both lists are read again', async (_label, which) => {
		const row = REMOTE[which];
		mount(SSH_ROOT);
		const before = await firstReadDone();
		await rightClick(`agents-row-${row.key}`);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0]!;
		expect(text).toBe(endAgentSessionMessage(row as unknown as AgentRow));
		expect(options).toEqual({ title: END_AGENT_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(of('agents_end_session')[0]!.args).toEqual({ key: row.key });
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await bothListsReadAfter(at);
		await settled();
		expect(of('tmux_kill_session'), 'an agent’s row never ends its whole session (契約14)').toHaveLength(0);
		expect([...new Set(calls.slice(before).map((c) => c.cmd))].sort()).toEqual(['agent_panel_list', 'agents_end_session', 'tmux_list']);
	});

	it('Rust’s one line (notice) and a failing invoke: one line in the panel, the lists are read again', async () => {
		endAnswer = { action: 'notice', text: 'Error: the worktree has unpushed commits.' };
		mount(SSH_ROOT);
		await firstReadDone();
		await rightClick(`agents-row-${REMOTE.PANE_B.key}`);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent?.trim()).toBe('Error: the worktree has unpushed commits.'));
		expect(screen.getAllByTestId('agents-click-notice')).toHaveLength(1);
		await bothListsReadAfter(calls.findIndex((c) => c.cmd === 'agents_end_session'));

		endFails = 'Could not read mini: the connection was refused.';
		const at = calls.length;
		await rightClick(`agents-row-${REMOTE.BG.key}`);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent?.trim()).toBe('Could not read mini: the connection was refused.'));
		expect(screen.getAllByTestId('agents-click-notice')).toHaveLength(1);
		await bothListsReadAfter(calls.slice(at).findIndex((c) => c.cmd === 'agents_end_session') + at);
	});

	it.each([
		['Cancel', 'Cancel'],
		['Escape', null],
		['another answer', 'Ok'],
	])('%s on the agent’s sheet (a child row): nothing is sent, nothing is read again', async (_label, answer) => {
		dialog.mockResolvedValue(answer);
		mount(SSH_ROOT);
		const before = await firstReadDone();
		await rightClick(`agents-row-${REMOTE.PANE_A.key}`);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(of('tmux_kill_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
	});

	it.each([
		['Other', 'OTHER', CANNOT_END_OTHER_MESSAGE],
		['iTerm', 'ITERM', cannotEndMessage('iTerm')],
	] as const)('%s: End Session… is greyed with its reason; a press shows no sheet, sends nothing, reads nothing', async (_label, which, reason) => {
		const row = REMOTE[which];
		mount(SSH_ROOT);
		const before = await firstReadDone();
		await rightClick(`agents-row-${row.key}`);
		const end = menuItem(END);
		expect(isGreyed(end)).toBe(true);
		expect(end.getAttribute('title')).toBe(reason);
		await fireEvent.click(end);
		await settled();
		expect(dialog).not.toHaveBeenCalled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(of('tmux_kill_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
		await closeMenu();
	});
});

// ---------------------------------------------------------------------------
// (c) 手元の窓は変えない
// ---------------------------------------------------------------------------

describe('AC-111-12 (c): this Mac’s window is not changed', () => {
	beforeEach(() => {
		useMachine('local');
		dialog.mockResolvedValue(END_SESSION_BUTTON);
	});

	it('a tmux session’s row: tmux_kill_session { session } (no remote); Rename Session… is not greyed', async () => {
		mount(LOCAL_ROOT);
		await firstReadDone();
		await rightClick('tmux-row-$2');
		expect(menuLabels()).toEqual(TMUX_ROW_ITEMS);
		expect(isGreyed(menuItem('Rename Session…'))).toBe(false);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
		expect(of('tmux_kill_session')[0]!.args).toEqual({ session: 'pair' });
		expect(of('agents_end_session')).toHaveLength(0);
	});

	it.each([
		['a child row', 'PANE_A'],
		['a child row (tmux · Background)', 'PANE_B'],
		['a Background row outside tmux', 'BG'],
	] as const)('%s: agents_end_session { key } only; both lists are read again', async (_label, which) => {
		const row = LOCAL[which];
		mount(LOCAL_ROOT);
		await firstReadDone();
		await rightClick(`agents-row-${row.key}`);
		expect(menuLabels()).toEqual(agentRowMenuItems(row as unknown as AgentRow, { remote: false }).map((item) => item.label));
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(of('agents_end_session')[0]!.args).toEqual({ key: row.key });
		await bothListsReadAfter(calls.findIndex((c) => c.cmd === 'agents_end_session'));
		expect(of('tmux_kill_session')).toHaveLength(0);
	});
});
