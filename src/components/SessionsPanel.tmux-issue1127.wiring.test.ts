/**
 * Issue #1127「End Session… が失敗したときの理由の 1 行が、すぐ消える」の受け入れテスト — `SessionsPanel.svelte` の配線
 * (component プロジェクト・JSDOM)。test-writer 2026-12-23。
 *
 * ## 不具合
 * tmux のセッションの行の End Session… の失敗(シート `message()` の失敗・`tmux_kill_session` の失敗)は、一覧の読みの失敗と同じ
 * `tmuxError` に入り、直後の取り直しで tmux_list が読めると消えていた(理由が読めない)。
 *
 * ## 契約(このファイルが固定するもの)
 * - End Session… の失敗の 1 行は `data-testid="tmux-end-error"`(一覧の読みの失敗の `tmux-error` とは別)。理由の文と「Dismiss」のボタンを持つ
 * - 消えない: 失敗直後の取り直し・定期の読み(手元 TMUX_REFRESH_INTERVAL_MS・ssh の root TMUX_REMOTE_REFRESH_INTERVAL_MS)・時間の経過
 * - 消える: ① Dismiss ② 次の End Session… を選んだとき(tmux の行でも agent の行でも。シートの答えを待たない・Cancel でも戻らない)
 *   ③ root の切り替え(手元→手元・手元→ssh・ssh→手元)
 * - 前の root の失敗が root の切り替えの後に届いたら出さない・kill が成功したら出ない
 * - `tmux-error`(一覧の読みの失敗)は変えない: 次に読めると消える。End Session… の失敗では出ない
 *
 * 時計はすべて偽物(vi.useFakeTimers)。`waitFor` は使わず `flush()` で進める。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };
type Which = 'local' | 'remote';

const NOW = 1_796_900_000_000;

function agent(key: string, origin: Record<string, unknown>, name: string, pid: number | null): AnyRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '/srv/u/vellis',
		session_id: null,
		pid,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
	};
}

/** The rows of one machine: `prefix` = `remote:mini:` (the ssh root's) or '' (this Mac's). */
function machine(prefix: string) {
	const PANE_A = agent(`${prefix}pid:5201`, { place: 'tmux', tty: null, session: 'pair' }, 'pair-a', 5201);
	const PANE_B = agent(`${prefix}pid:5301`, { place: 'tmux', tty: null, session: 'pair' }, 'pair-b', 5301);
	const BG = agent(`${prefix}bg:bg1127`, { place: 'background', tty: null }, 'nightly', null);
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
		PANE_A,
		BG,
		agents: [PANE_A, PANE_B, BG],
		tmux: [tmuxRow('$2', 'pair', 1_796_899_980, [PANE_A, PANE_B]), tmuxRow('$3', 'shell', 1_796_899_970, [])],
	};
}

const MACHINES = { local: machine(''), remote: machine('remote:mini:') };

let agentListing: Record<string, unknown>;
let tmuxListing: Record<string, unknown>;
/** tmux_list: how it answers now. */
let listAnswer: () => Promise<unknown>;
/** tmux_kill_session: how it answers now. */
let killAnswer: () => Promise<unknown>;

const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(agentListing));
	if (cmd === 'tmux_list') return listAnswer();
	if (cmd === 'tmux_kill_session') return killAnswer();
	if (cmd === 'agents_end_session') return { action: 'ended' };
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
import { AGENTS_PANEL_NOTICE_MS } from '$lib/agents/agent-panel';
import { END_SESSION_BUTTON, END_SESSION_CANCEL, TMUX_REFRESH_INTERVAL_MS, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

const LOCAL_ROOT = 'file:///Users/someone/work/vellis';
const OTHER_LOCAL_ROOT = 'file:///Users/someone/work/other';
const SSH_ROOT = 'ssh://mini/srv/u/vellis';
const END = 'End Session…';
const KILL_REASON = "Could not end the session: can't find session: shell";
const SHEET_REASON = 'The dialog could not be shown.';
const LIST_REASON = 'tmux: server exited unexpectedly';

/** Both kinds of window: the root, its periodic read, and what the kill of `shell` sends. */
const WINDOWS = [
	{ label: 'a local root', which: 'local', root: LOCAL_ROOT, interval: TMUX_REFRESH_INTERVAL_MS, args: { session: 'shell' } },
	{ label: 'an ssh root', which: 'remote', root: SSH_ROOT, interval: TMUX_REMOTE_REFRESH_INTERVAL_MS, args: { session: 'shell', remote: true } },
] as const;

function useMachine(which: Which) {
	const remote = which === 'remote';
	agentListing = {
		rows: MACHINES[which].agents,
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
	const rows = MACHINES[which].tmux;
	tmuxListing = remote
		? { available: true, remote: true, host: 'mini', home: '/home/u', defaultName: 'vellis', rows }
		: { available: true, remote: false, defaultName: 'vellis', rows };
}

const listWorks = async () => JSON.parse(JSON.stringify(tmuxListing)) as unknown;
const listFails = async () => {
	throw new Error(LIST_REASON);
};
const never = () => new Promise<unknown>(() => undefined);

function deferred() {
	let resolve!: (value: unknown) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<unknown>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const endError = () => screen.queryByTestId('tmux-end-error');
const listError = () => screen.queryByTestId('tmux-error');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];

/** What was asked for is answered and drawn (no time passes). */
async function flush() {
	for (let i = 0; i < 4; i++) {
		await vi.advanceTimersByTimeAsync(0);
		await tick();
	}
}

async function pass(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	await flush();
}

/** The line is there with exactly this reason beside its buttons. */
function expectEndError(reason: string, when: string) {
	const line = endError();
	expect(line, `tmux-end-error ${when}`).not.toBeNull();
	const words = line!.cloneNode(true) as HTMLElement;
	for (const button of words.querySelectorAll('button')) button.remove();
	expect(words.textContent?.trim(), when).toBe(reason);
}

/** windowFocused: false = no periodic read. */
async function mount(rootUri: string, windowFocused = false) {
	const props = { rootUri, active: true, windowFocused, onOpenTmux: vi.fn(), onOpenAttach: vi.fn() };
	const { rerender } = render(SessionsPanel, { props: props as never });
	await flush();
	expect(screen.getByTestId('tmux-row-$3')).toBeTruthy();
	return {
		/** The window's root changes to `next`, whose machine is `which`. */
		async switchRoot(next: string, which: Which) {
			useMachine(which);
			await rerender({ ...props, rootUri: next } as never);
			await flush();
		},
	};
}

/** End Session… of a row's menu is chosen. */
async function chooseEnd(testid: string) {
	await fireEvent.contextMenu(screen.getByTestId(testid));
	await flush();
	const item = menuItems().find((el) => el.textContent?.trim() === END);
	expect(item, `${END} of ${testid} (found: ${menuItems().map((el) => el.textContent?.trim()).join(', ')})`).toBeDefined();
	await fireEvent.click(item!);
	await flush();
}

/** End Session… of `shell`, confirmed, and Rust refuses: its line is shown. */
async function failToEnd() {
	dialog.mockResolvedValue(END_SESSION_BUTTON);
	killAnswer = () => Promise.reject(new Error(KILL_REASON));
	await chooseEnd('tmux-row-$3');
	expect(of('tmux_kill_session')).toHaveLength(1);
	expectEndError(KILL_REASON, 'after the failed end');
}

beforeEach(() => {
	vi.useFakeTimers();
	useMachine('local');
	listAnswer = listWorks;
	killAnswer = async () => null;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue(END_SESSION_CANCEL);
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe.each(WINDOWS)('Issue #1127: End Session… failed — $label', ({ which, root, interval, args }) => {
	beforeEach(() => useMachine(which));

	it.each([
		['an Error', new Error(KILL_REASON)],
		['a string (what Tauri rejects with)', KILL_REASON],
	])('tmux_kill_session rejects with %s: the reason stays after the read that follows; no tmux-error', async (_label, reason) => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		killAnswer = () => Promise.reject(reason);
		await mount(root);
		await chooseEnd('tmux-row-$3');
		expect(of('tmux_kill_session').map((c) => c.args)).toEqual([args]);
		const at = calls.findIndex((c) => c.cmd === 'tmux_kill_session');
		expect(calls.slice(at + 1).filter((c) => c.cmd === 'tmux_list'), 'the lists are read again after the end').toHaveLength(1);
		expectEndError(KILL_REASON, 'after tmux_list answered');
		expect(screen.getAllByTestId('tmux-end-error')).toHaveLength(1);
		expect(listError(), 'the line of a failed read is not used').toBeNull();
	});

	it.each([
		['an Error', new Error(SHEET_REASON)],
		['a string', SHEET_REASON],
	])('the sheet rejects with %s: the same line, kept by a read; nothing is ended', async (_label, reason) => {
		dialog.mockRejectedValue(reason);
		await mount(root, true);
		await chooseEnd('tmux-row-$3');
		expectEndError(SHEET_REASON, 'after the sheet failed');
		expect(listError()).toBeNull();
		const before = of('tmux_list').length;
		await pass(interval);
		expect(of('tmux_list').length, 'a periodic read').toBeGreaterThan(before);
		expectEndError(SHEET_REASON, 'after a periodic read');
		expect(of('tmux_kill_session')).toHaveLength(0);
	});

	it('periodic reads do not take it away', async () => {
		await mount(root, true);
		await failToEnd();
		for (let i = 1; i <= 3; i++) {
			const before = of('tmux_list').length;
			await pass(interval);
			expect(of('tmux_list').length, `periodic read ${i}`).toBeGreaterThan(before);
			expectEndError(KILL_REASON, `after periodic read ${i}`);
		}
	});

	it('time does not take it away (past AGENTS_PANEL_NOTICE_MS, no read meanwhile)', async () => {
		await mount(root);
		await failToEnd();
		const before = of('tmux_list').length;
		await pass(AGENTS_PANEL_NOTICE_MS * 3);
		expect(of('tmux_list')).toHaveLength(before);
		expectEndError(KILL_REASON, 'after the time of a passing notice');
	});

	it('Dismiss takes it away for good, and asks Rust for nothing', async () => {
		await mount(root, true);
		await failToEnd();
		const before = calls.length;
		await fireEvent.click(within(endError()!).getByRole('button', { name: 'Dismiss' }));
		await flush();
		expect(endError()).toBeNull();
		expect(calls).toHaveLength(before);
		await pass(interval);
		expect(endError(), 'a read does not bring it back').toBeNull();
	});

	it.each([
		['the same tmux session’s row', () => 'tmux-row-$3'],
		['another tmux session’s row', () => 'tmux-row-$2'],
		['an agent’s child row', () => `agents-row-${MACHINES[which].PANE_A.key}`],
		['an agent’s row outside tmux', () => `agents-row-${MACHINES[which].BG.key}`],
	])('the next End Session… (%s) takes it away before the sheet is answered; Cancel does not bring it back', async (_label, row) => {
		await mount(root);
		await failToEnd();
		const sheet = deferred();
		dialog.mockReset();
		dialog.mockImplementation(() => sheet.promise);
		await chooseEnd(row());
		expect(dialog, 'the sheet is up').toHaveBeenCalledTimes(1);
		expect(endError(), 'while the sheet is up').toBeNull();
		sheet.resolve(END_SESSION_CANCEL);
		await flush();
		expect(endError(), 'after Cancel').toBeNull();
		expect(of('tmux_kill_session'), 'Cancel ends nothing').toHaveLength(1);
		expect(of('agents_end_session')).toHaveLength(0);
	});

	it('a second failure shows its own reason, once', async () => {
		await mount(root);
		await failToEnd();
		killAnswer = () => Promise.reject(new Error('no server running'));
		await chooseEnd('tmux-row-$2');
		expectEndError('no server running', 'after the second failure');
		expect(screen.getAllByTestId('tmux-end-error')).toHaveLength(1);
	});

	it('a retry that works leaves no line', async () => {
		await mount(root);
		await failToEnd();
		killAnswer = async () => null;
		await chooseEnd('tmux-row-$3');
		expect(of('tmux_kill_session')).toHaveLength(2);
		expect(endError()).toBeNull();
		expect(listError()).toBeNull();
	});

	it('an end that works shows no line', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await mount(root);
		await chooseEnd('tmux-row-$3');
		expect(of('tmux_kill_session').map((c) => c.args)).toEqual([args]);
		expect(endError()).toBeNull();
		expect(listError()).toBeNull();
	});

	it('a failed read keeps its own line (tmux-error), which the next good read takes away; the end’s line stays', async () => {
		await mount(root, true);
		await failToEnd();
		listAnswer = listFails;
		await pass(interval);
		expect(listError()?.textContent?.trim()).toBe(LIST_REASON);
		expectEndError(KILL_REASON, 'beside a failed read');
		listAnswer = listWorks;
		await pass(interval);
		expect(listError(), 'the next good read takes the read’s line away').toBeNull();
		expectEndError(KILL_REASON, 'after the next good read');
	});
});

describe('Issue #1127: the root changes', () => {
	const SWITCHES = [
		['local → local', 'local', LOCAL_ROOT, 'local', OTHER_LOCAL_ROOT],
		['local → ssh', 'local', LOCAL_ROOT, 'remote', SSH_ROOT],
		['ssh → local', 'remote', SSH_ROOT, 'local', LOCAL_ROOT],
	] as const;

	it.each(SWITCHES)('%s: the line of the old root goes away', async (_label, from, root, to, next) => {
		useMachine(from);
		const { switchRoot } = await mount(root);
		await failToEnd();
		await switchRoot(next, to);
		expect(endError()).toBeNull();
		expect(document.body.textContent).not.toContain(KILL_REASON);
	});

	// The read after the switch never answers: a reason put in any line would still be there to see.
	it.each(SWITCHES)('%s: a kill of the old root that fails after the switch shows nothing', async (_label, from, root, to, next) => {
		useMachine(from);
		const kill = deferred();
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		killAnswer = () => kill.promise;
		const { switchRoot } = await mount(root);
		await chooseEnd('tmux-row-$3');
		expect(of('tmux_kill_session')).toHaveLength(1);
		listAnswer = never;
		await switchRoot(next, to);
		kill.reject(new Error(KILL_REASON));
		await flush();
		expect(endError()).toBeNull();
		expect(listError()).toBeNull();
		expect(document.body.textContent).not.toContain(KILL_REASON);
	});

	it.each(SWITCHES)('%s: a sheet of the old root that fails after the switch shows nothing', async (_label, from, root, to, next) => {
		useMachine(from);
		const sheet = deferred();
		dialog.mockImplementation(() => sheet.promise);
		const { switchRoot } = await mount(root);
		await chooseEnd('tmux-row-$3');
		expect(dialog).toHaveBeenCalledTimes(1);
		await switchRoot(next, to);
		sheet.reject(new Error(SHEET_REASON));
		await flush();
		expect(of('tmux_kill_session')).toHaveLength(0);
		expect(endError()).toBeNull();
		expect(document.body.textContent).not.toContain(SHEET_REASON);
	});
});
