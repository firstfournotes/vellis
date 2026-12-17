/**
 * 要件116 ステージ1 の受け入れテスト — Agents の窓の部品 `AgentsWindowView.svelte` の行の右クリックの Rename Session…
 * (docs/requirements/req-116.md 契約1・2・3・6 / AC-116-1・2・5 の画面の側。component プロジェクト・JSDOM)。
 * 同じ関数の値と全文の契約は src/lib/agents/agent-rename.req116.acceptance.test.ts の冒頭。Agents の窓から `tmux_rename_session` を呼べること
 * (gate と呼び出し元の確かめ)は src-tauri/tests/acceptance_req116a.rs。
 *
 * ## 実装への契約(部品の分。test-writer 2026-12-16)
 * - メニューは今のまま `agentRowMenuItems(row, { remote: machine.remote != null, folderKnown })`(Rename Session… は関数が足す)
 * - Rename Session…: メニューを閉じ、その行(`data-testid="agent-row-<key>"` の `<li>`)の名前のところ(`agent-name-<key>`)を入力欄
 *   `data-testid="agent-rename-input-<key>"`(`aria-label="Session Name"`。値= `agentRowTmuxSession(row)`・フォーカスして全部を選ぶ)にする。
 *   入力欄を `<button>` の中に置かない(名前を変えている間は行の `agent-main` のボタンを描かないか、入力欄をその外に出す)。名前を変えている間の
 *   行・入力欄のクリックは行を選ばない・開かない(`onMarkRead`・`onOpenRoot` を呼ばない)。新しい snapshot が来ても入力欄と書きかけは残る
 * - Enter(`isComposing` でない)→ 送る前に改名の前の名前を覚え、`invoke('tmux_rename_session', { session, name })`(Agents のパネルと同じ command。
 *   Rust の gate は Agents の窓にこれを通す=acceptance_req116a.rs)。成功 → 入力欄を閉じる。失敗 → `data-testid="agent-rename-error-<key>"`
 *   (`role="alert"`)を出して入力欄を残す。Escape・入力欄の外の pointerdown → 閉じる(送らない)
 * - 部品の中で `TMUX_CLAUDE_RENAME_HELD_EVENT` を聞く(ページは変えなくてよい)。payload の `from` がこの窓が送った改名の前の名前で `held` が
 *   空でないとき、**改名を始めた行の key** の行に `data-testid="agent-rename-held-<key>"`(`role="status"`。
 *   `claudeRenameHeldMessage(held)`)を `CLAUDE_RENAME_HELD_MS` のあいだ出す
 *   (要件116 判断の記録 13 ① で改めた=2026-12-16。前=`agentRowTmuxSession(row) === payload.to` の行。snapshot の行の名前は改名のあと遅れて変わるので、
 *   改名で変わらない行の key で引き、行の名前が前の名前のままでも出す)
 * - 判断の記録 13 ②: 改名が失敗したら(`invoke` が Err)、覚えた改名の前の名前を消す(そのあと同じ `from` の知らせが来ても出さない)
 * - 判断の記録 13 ③: 入力欄を開いた行が snapshot から消えたとき・その root を畳んだときに入力欄を閉じる(送らない)。行が戻っても・root を開いても
 *   入力欄は開かず、フォーカスも取らない
 *
 * ## 赤の源
 * `$lib/agents/agent-rename`・`$lib/claude-rename` が無いので import で赤(ファイルごと)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

let renameFails: string | null = null;
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	if (cmd === 'tmux_rename_session') {
		if (renameFails) throw new Error(renameFails);
		return String(args?.name);
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	handlers.set(event, [...(handlers.get(event) ?? []), cb]);
	return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
};
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)) }));

import AgentsWindowView from './AgentsWindowView.svelte';
import { RENAME_SESSION_OUTSIDE_TMUX, RENAME_SESSION_REMOTE_UNAVAILABLE } from '$lib/agents/agent-rename';
import { CLAUDE_RENAME_HELD_DRAFT, CLAUDE_RENAME_HELD_MS, CLAUDE_RENAME_HELD_UNCONFIRMED, TMUX_CLAUDE_RENAME_HELD_EVENT } from '$lib/claude-rename';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

const NOW = 1_796_800_000_000;
const RENAME = 'Rename Session…';
const END = 'End Session…';

function row(key: string, origin: Origin, root: RowRoot | null, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: root ? root.display_path : null,
		session_id: null,
		pid: 4100,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root,
		...over,
	} as AgentRow;
}

const rr = (path: string, display_path: string): RowRoot => ({ path, display_path });
function group(root: RowRoot | null, name: string, rows: AgentRow[]): RootGroup {
	return { path: root?.path ?? null, display_path: root?.display_path ?? null, name, parent_hint: null, waiting: 0, rows };
}
function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	const places: PlaceGroup[] = [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows: roots.flatMap((g) => g.rows) }];
	return { name, places, remote, roots };
}

const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const NOTES = rr('/Users/me/notes', '~/notes');
const RF = rr('/home/me/projects/render-farm', '~/projects/render-farm');

const VELLIS = row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV, { name: 'in-vellis' });
// A Claude Code started by hand: its name (from the conversation) differs from the tmux session's.
const TMUX = (session = 'vellis-2') => row('pid:4102', { place: 'tmux', tty: 'ttys024', session }, PV, { name: 'リポジトリの最新化' });
const TMUX_KEY = 'pid:4102';
const TMUX_BG = row('pid:61001', { place: 'tmux', tty: 'ttys040', session: 'vellis-4', background_id: 'd14cba8b', pane_pid: 61000 }, PV, { name: 'nightly-attached' });
const BACKGROUND = row('bg:nightly', { place: 'background', tty: null }, PV, { pid: null, name: 'nightly' });
const OUTSIDE = row('bg:lonely', { place: 'background', tty: null, outside_tmux: true }, PV, { pid: null, name: 'lonely' });
const ITERM = row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, NOTES, { name: 'mako' });
const NO_ROOT = row('pid:999', { place: 'other', tty: null }, null, { name: 'nowhere' });
const REMOTE_TMUX = row('remote:mac-mini:pid:3', { place: 'tmux', tty: null, session: 'render' }, RF, { name: 'render' });

function snapshot(session = 'vellis-2', withTmux = true): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [
				group(PV, 'product-vellis', [VELLIS, ...(withTmux ? [TMUX(session)] : []), TMUX_BG, BACKGROUND, OUTSIDE]),
				group(NOTES, 'notes', [ITERM]),
				group(null, 'Other', [NO_ROOT]),
			]),
			machine('mac-mini', [group(RF, 'render-farm', [REMOTE_TMUX])], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView(over: Record<string, unknown> = {}) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const onOpenRoot = vi.fn();
	const onSessionEnded = vi.fn();
	const props = { snapshot: snapshot(), alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onOpenRoot, onSessionEnded, ...over };
	const result = render(AgentsWindowView, { props: props as never });
	return { ...result, props, onFocusSession, onMarkRead, onOpenRoot, onSessionEnded };
}

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuLabels = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
const renameCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === 'tmux_rename_session');
const renameInput = (key: string) => screen.queryByTestId(`agent-rename-input-${key}`) as HTMLInputElement | null;
const anyRenameInput = () => document.querySelectorAll('[data-testid^="agent-rename-input-"]');
const heldLine = (key: string) => screen.queryByTestId(`agent-rename-held-${key}`);
const anyHeldLine = () => document.querySelectorAll('[data-testid^="agent-rename-held-"]');

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function rightClick(key: string) {
	await fireEvent.contextMenu(screen.getByTestId(`agent-row-${key}`));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

async function closeMenu() {
	await fireEvent.keyDown(window, { key: 'Escape' });
	await settled();
	expect(menuItems()).toHaveLength(0);
}

async function startRename(key: string): Promise<HTMLInputElement> {
	await rightClick(key);
	await fireEvent.click(menuItem(RENAME));
	await waitFor(() => expect(renameInput(key)).not.toBeNull());
	return renameInput(key)!;
}

async function renameTo(key: string, name: string) {
	const input = await startRename(key);
	await fireEvent.input(input, { target: { value: name } });
	await fireEvent.keyDown(input, { key: 'Enter' });
	await waitFor(() => expect(renameCalls().length).toBeGreaterThan(0));
	await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
}

function emit(event: string, payload: unknown) {
	for (const h of handlers.get(event) ?? []) h({ payload });
}

const held = (from: string, to: string, reasons: string[]) => ({
	from,
	to,
	typed: [],
	held: reasons.map((reason, i) => ({ pane: `%${i + 1}`, reason })),
});

beforeEach(() => {
	renameFails = null;
	invoke.mockClear();
	handlers.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-116-1・2: メニュー
// ---------------------------------------------------------------------------

describe('AC-116-1: the Agents window row menu has Rename Session… after Copy Folder Path and before End Session…', () => {
	it('tmux rows: Open, Open and Detach Others, Copy Folder Path, Rename Session…, End Session…', async () => {
		renderView();
		for (const key of [TMUX_KEY, TMUX_BG.key]) {
			await rightClick(key);
			expect(menuLabels(), key).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', RENAME, END]);
			expect(isGreyed(menuItem(RENAME)), key).toBe(false);
			await closeMenu();
		}
	});

	it('the other rows: Open, Copy Folder Path, Rename Session…, End Session…', async () => {
		renderView();
		for (const r of [VELLIS, BACKGROUND, OUTSIDE, ITERM, NO_ROOT]) {
			await rightClick(r.key);
			expect(menuLabels(), r.key).toEqual(['Open', 'Copy Folder Path', RENAME, END]);
			await closeMenu();
		}
	});
});

describe('AC-116-2: greyed with the reason outside tmux and on another machine', () => {
	it('rows outside tmux: greyed with RENAME_SESSION_OUTSIDE_TMUX; a press starts nothing', async () => {
		renderView();
		for (const r of [VELLIS, BACKGROUND, OUTSIDE, ITERM, NO_ROOT]) {
			await rightClick(r.key);
			const item = menuItem(RENAME);
			expect(isGreyed(item), r.key).toBe(true);
			expect(item.getAttribute('title'), r.key).toBe(RENAME_SESSION_OUTSIDE_TMUX);
			await fireEvent.click(item);
			await settled();
			expect(anyRenameInput(), r.key).toHaveLength(0);
			if (menuItems().length > 0) await closeMenu();
		}
		expect(renameCalls()).toHaveLength(0);
	});

	it('a tmux row of another machine (stage 2): greyed with RENAME_SESSION_REMOTE_UNAVAILABLE', async () => {
		renderView();
		await rightClick(REMOTE_TMUX.key);
		expect(menuLabels()).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', RENAME, END]);
		const item = menuItem(RENAME);
		expect(isGreyed(item)).toBe(true);
		expect(item.getAttribute('title')).toBe(RENAME_SESSION_REMOTE_UNAVAILABLE);
		await fireEvent.click(item);
		await settled();
		expect(anyRenameInput()).toHaveLength(0);
		expect(renameCalls()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-116-1: 入力欄・Enter・Escape
// ---------------------------------------------------------------------------

describe('AC-116-1: the row name becomes an input holding the tmux session name', () => {
	it('the menu closes; the input holds the tmux name (not the agent name), has the focus, is all selected, and is not inside a button', async () => {
		const { onMarkRead, onOpenRoot } = renderView();
		const input = await startRename(TMUX_KEY);
		expect(menuItems()).toHaveLength(0);
		expect(input.value).toBe('vellis-2');
		expect(input.getAttribute('aria-label')).toBe('Session Name');
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(0);
		expect(input.selectionEnd).toBe('vellis-2'.length);
		expect(screen.getByTestId(`agent-row-${TMUX_KEY}`).contains(input), 'in that row').toBe(true);
		expect(input.closest('button'), 'no input inside a button').toBeNull();
		expect(anyRenameInput()).toHaveLength(1);
		expect(renameCalls()).toHaveLength(0);
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
	});

	it('Enter → tmux_rename_session({ session: the tmux name, name: the input }) once; the input closes', async () => {
		const { onOpenRoot } = renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'dev-loop' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_rename_session', { session: 'vellis-2', name: 'dev-loop' }));
		expect(renameCalls()).toHaveLength(1);
		expect(Object.keys((renameCalls()[0][1] ?? {}) as Record<string, unknown>).sort()).toEqual(['name', 'session']);
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(screen.queryByTestId(`agent-rename-error-${TMUX_KEY}`)).toBeNull();
	});

	it('Enter while an input method is composing sends nothing', async () => {
		renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
		await settled();
		expect(renameCalls()).toHaveLength(0);
		expect(renameInput(TMUX_KEY)).not.toBeNull();
	});

	it('Escape → closes; nothing is sent', async () => {
		renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		await fireEvent.keyDown(input, { key: 'Escape' });
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		expect(renameCalls()).toHaveLength(0);
		expect(screen.getByTestId(`agent-name-${TMUX_KEY}`).textContent).toBe('リポジトリの最新化');
	});

	it('a pointerdown outside the input closes it (nothing sent); inside it does not', async () => {
		renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.pointerDown(input);
		await settled();
		expect(renameInput(TMUX_KEY)).not.toBeNull();
		await fireEvent.pointerDown(document.body);
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		expect(renameCalls()).toHaveLength(0);
	});

	it('while renaming, a press on the input or the row neither selects nor opens it', async () => {
		const { onMarkRead, onOpenRoot } = renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.click(input);
		await fireEvent.click(screen.getByTestId(`agent-row-${TMUX_KEY}`));
		await settled();
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(renameInput(TMUX_KEY)).not.toBeNull();
	});

	it('a new snapshot keeps the input and what was typed', async () => {
		const { rerender, props } = renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		await rerender({ ...props, snapshot: snapshot() } as never);
		await settled();
		expect(renameInput(TMUX_KEY)?.value).toBe('half-typed');
	});

	it('Rust refuses: one line in the row with the error; the input stays', async () => {
		renameFails = 'A session named coo already exists.';
		renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'coo' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(screen.queryByTestId(`agent-rename-error-${TMUX_KEY}`)).not.toBeNull());
		const error = screen.getByTestId(`agent-rename-error-${TMUX_KEY}`);
		expect(error.textContent).toContain('A session named coo already exists.');
		expect(error.getAttribute('role')).toBe('alert');
		expect(renameInput(TMUX_KEY)).not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-116-5: 知らせ
// ---------------------------------------------------------------------------

describe('AC-116-5: when Claude Code was not renamed, its row in this window says why for a few seconds', () => {
	it('after this window renamed vellis-2 → dev-loop, the line shows on the row named dev-loop (once the snapshot has it)', async () => {
		const { rerender, props } = renderView();
		await renameTo(TMUX_KEY, 'dev-loop');
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('vellis-2', 'dev-loop', ['draft']));
		await rerender({ ...props, snapshot: snapshot('dev-loop') } as never);
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(heldLine(TMUX_KEY)!.getAttribute('role')).toBe('status');
		expect(anyHeldLine()).toHaveLength(1);
	});

	it('the line goes after CLAUDE_RENAME_HELD_MS', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { rerender, props } = renderView();
		await renameTo(TMUX_KEY, 'dev-loop');
		await rerender({ ...props, snapshot: snapshot('dev-loop') } as never);
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('vellis-2', 'dev-loop', ['unconfirmed']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_UNCONFIRMED);
		await vi.advanceTimersByTimeAsync(CLAUDE_RENAME_HELD_MS - 1000);
		expect(heldLine(TMUX_KEY), 'still there before the time').not.toBeNull();
		await vi.advanceTimersByTimeAsync(1500);
		await settled();
		expect(heldLine(TMUX_KEY)).toBeNull();
	});

	it('a rename this window did not make shows nothing; nothing held shows nothing', async () => {
		const { rerender, props } = renderView();
		await rerender({ ...props, snapshot: snapshot('dev-loop') } as never);
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('vellis-2', 'dev-loop', ['busy']));
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine(), 'renamed elsewhere').toHaveLength(0);

		await renameTo(TMUX_KEY, 'dev-loop-2');
		await rerender({ ...props, snapshot: snapshot('dev-loop-2') } as never);
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'dev-loop', to: 'dev-loop-2', typed: ['%1'], held: [] });
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine(), 'every Claude Code took the name').toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 要件116 判断の記録 13(code-review の指摘を直す。test-writer 2026-12-16)
// ---------------------------------------------------------------------------

const rootHeading = (name: string) => {
	const heading = screen.getAllByTestId('agents-root-heading').find((el) => el.textContent?.includes(name));
	expect(heading, `the heading of ${name}`).toBeDefined();
	return heading!;
};

describe('判断の記録 13 ①: the line is found by the row that renamed (its key), even while the snapshot still has the old name', () => {
	it('the event comes while the row is still named vellis-2: the line shows at once, stays when the snapshot has dev-loop, and goes CLAUDE_RENAME_HELD_MS after the event', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { rerender, props } = renderView();
		await renameTo(TMUX_KEY, 'dev-loop');
		// The snapshot still has vellis-2 (the poller has not read the list again).
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('vellis-2', 'dev-loop', ['draft']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(anyHeldLine(), 'on that row only').toHaveLength(1);

		await vi.advanceTimersByTimeAsync(2500);
		await rerender({ ...props, snapshot: snapshot('dev-loop') } as never);
		await settled();
		expect(heldLine(TMUX_KEY), 'still there under the new name').not.toBeNull();
		await vi.advanceTimersByTimeAsync(CLAUDE_RENAME_HELD_MS - 2500 - 1000);
		expect(heldLine(TMUX_KEY), 'the whole time from the event').not.toBeNull();
		await vi.advanceTimersByTimeAsync(1500);
		await settled();
		expect(heldLine(TMUX_KEY)).toBeNull();
	});
});

describe('判断の記録 13 ②: a rename that failed is forgotten', () => {
	it('Rust refused vellis-2 → dev-loop; a held event from vellis-2 afterwards (another surface renamed it) shows nothing here', async () => {
		renameFails = 'A session named dev-loop already exists.';
		const { rerender, props } = renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'dev-loop' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(screen.queryByTestId(`agent-rename-error-${TMUX_KEY}`)).not.toBeNull());
		await fireEvent.keyDown(renameInput(TMUX_KEY)!, { key: 'Escape' });
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		await rerender({ ...props, snapshot: snapshot('dev-loop') } as never);
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('vellis-2', 'dev-loop', ['busy']));
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});
});

describe('判断の記録 13 ③: the input closes when its row leaves the snapshot or its root is folded', () => {
	it('the row goes from the snapshot: the input closes; when it comes back there is no input and it does not take the focus', async () => {
		const { rerender, props } = renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		await rerender({ ...props, snapshot: snapshot('vellis-2', false) } as never);
		await settled();
		expect(screen.queryByTestId(`agent-row-${TMUX_KEY}`), 'test setup: the row is gone').toBeNull();
		expect(anyRenameInput()).toHaveLength(0);
		await rerender({ ...props, snapshot: snapshot('vellis-2') } as never);
		await settled();
		expect(screen.queryByTestId(`agent-row-${TMUX_KEY}`), 'test setup: the row is back').not.toBeNull();
		expect(anyRenameInput(), 'the input does not open again').toHaveLength(0);
		expect(document.activeElement?.tagName, 'no input takes the focus').not.toBe('INPUT');
		expect(renameCalls()).toHaveLength(0);
	});

	it('its root is folded: the input closes; opening the root again shows the row without the input and without taking the focus', async () => {
		renderView();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		await fireEvent.click(rootHeading('product-vellis'));
		await settled();
		expect(rootHeading('product-vellis').getAttribute('aria-expanded'), 'test setup: folded').toBe('false');
		expect(anyRenameInput()).toHaveLength(0);
		await fireEvent.click(rootHeading('product-vellis'));
		await settled();
		expect(rootHeading('product-vellis').getAttribute('aria-expanded'), 'test setup: open again').toBe('true');
		expect(screen.queryByTestId(`agent-row-${TMUX_KEY}`)).not.toBeNull();
		expect(anyRenameInput(), 'the input does not open again').toHaveLength(0);
		expect(document.activeElement?.tagName, 'no input takes the focus').not.toBe('INPUT');
		expect(renameCalls()).toHaveLength(0);
	});
});
