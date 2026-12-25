/**
 * 要件111 第2周a で AgentSessionsPanel.req116.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所: なし(期待はすべて今のまま。ssh の root の窓の 1 件は C-1 の決定= ssh の root の窓も Sessions のパネル・操作の制限は要件108 のまま、で同じ期待)。
 * 不変(移す)で直したのは: import 先・prop(onSessionEnded は無い)・invoke の偽物に tmux_list の答え(tmux があり、tmux のセッションは無い=
 * エージェントの行はどれも自分の行。ssh の root では remote: true・host・home)を足したこと。
 *
 * --- 以下は移す前の頭のコメント(要件116 ステージ1) ---
 *
 * 要件116 ステージ1 の受け入れテスト — Agents のパネル `AgentSessionsPanel.svelte` の行の右クリックの Rename Session…
 * (docs/requirements/req-116.md 契約1・2・3・6 / AC-116-1・2・5 の画面の側。component プロジェクト・JSDOM)。
 * 同じ関数の値と全文の契約は src/lib/agents/agent-rename.req116.acceptance.test.ts の冒頭。Agents の窓は ./agents/AgentsWindowView.req116.wiring.test.ts、
 * tmux のパネルの知らせは ./TmuxPanel.req116.wiring.test.ts、Rust の側は src-tauri/tests/acceptance_req116a.rs。
 *
 * ## 実装への契約(部品の分。test-writer 2026-12-16)
 * - メニューは今のまま `agentRowMenuItems(row, { remote: remote || sshRoot })` で描く(Rename Session… は関数が足す)。灰色の項目は `aria-disabled="true"`
 *   と `title` に理由。押しても何もしない
 * - Rename Session…: メニューを閉じ、その行(`data-testid="agents-row-<key>"`。名前を変えている間は `<button>` でない要素にして、入力を button の中に
 *   置かない。押しても開かない)の名前のところを入力欄 `data-testid="agents-rename-input-<key>"`(`aria-label="Session Name"`)にする。値は
 *   `agentRowTmuxSession(row)`(tmux の名前。エージェントの名前ではない)・フォーカスして全部を選ぶ。入力欄は一度に 1 つ。一覧の取り直しで消えない
 * - Enter(`isComposing` でない)→ 送る前に改名の前の名前を覚え、`invoke('tmux_rename_session', { session: <改名の前の名前>, name: <入力の値> })`。
 *   成功 → 入力欄を閉じて一覧を取り直す(`agent_panel_list`)。失敗 → 行に `data-testid="agents-rename-error-<key>"`(`role="alert"`。エラーの文)を出し、
 *   入力欄は残す。Escape・入力欄の外の pointerdown → 閉じる(送らない)
 * - `TMUX_CLAUDE_RENAME_HELD_EVENT` を聞き、payload の `from` がこのパネルが送った改名の前の名前で `held` が空でないとき、
 *   **改名を始めた行の key** の行に `data-testid="agents-rename-held-<key>"`(`role="status"`。`claudeRenameHeldMessage(held)`)を
 *   `CLAUDE_RENAME_HELD_MS` のあいだ出す。知らせが改名の答えより先に届いても出す
 *   (要件116 判断の記録 13 ① で改めた=2026-12-16。前=`agentRowTmuxSession(row) === payload.to` の行。行の名前は Rust のポーリングの一覧から来るので
 *   改名のあと遅れて変わる。行の key は pid でできていて改名で変わらないので、行の名前が前の名前のままでも出す。tmux のパネルは今のまま名前で引く)
 * - 判断の記録 13 ②: 改名が失敗したら(`invoke` が Err)、覚えた改名の前の名前を消す(そのあと同じ `from` の知らせが来ても出さない)。成功した改名は今のまま
 * - 判断の記録 13 ③: 入力欄を開いた行が一覧から消えたら入力欄を閉じる(送らない)。行が戻っても入力欄は開かず、フォーカスも取らない
 *
 * ## 赤の源
 * `$lib/agents/agent-rename`・`$lib/claude-rename` が無いので import で赤(ファイルごと)。そのあとは、メニューに Rename Session… が無い・入力欄が無い・
 * 知らせを聞かない、で赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string; origin: Record<string, unknown> };
type Listing = {
	rows: AnyRow[];
	rootDisplay: string;
	home: string;
	remote: boolean;
	tmuxAvailable: boolean;
	claudeFound: boolean;
	codexFound: boolean;
	failure: string | null;
	defaultName: string;
	worktrees?: Record<string, unknown>;
};

const NOW = 1_796_800_000_000;

function row(key: string, origin: Record<string, unknown>, name: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '~/work/vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

// The agent's name differs from the tmux session's (a Claude Code started by hand): the input starts with the tmux name.
const TMUX = (session = 'coo') => row('pid:4101', { place: 'tmux', tty: 'ttys031', session }, 'fix-tests');
const TMUX_BG = row('pid:61001', { place: 'tmux', tty: 'ttys040', session: 'vellis-4', background_id: 'd14cba8b', pane_pid: 61000 }, 'nightly-attached');
const BG = row('pid:45898', { place: 'background', tty: null }, 'nightly', { started_at_ms: NOW - 50_000 });
const BG_OUTSIDE = row('pid:45899', { place: 'background', tty: null, outside_tmux: true }, 'lonely', { started_at_ms: NOW - 40_000 });
const ITERM = row('pid:5200', { place: 'app', name: 'iTerm', tty: 'ttys004' }, 'mako');
const VELLIS = row('terminal:7', { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' }, 'in-vellis');
const OTHER = row('pid:700', { place: 'other', tty: 'ttys009' }, 'elsewhere');
const TMUX_KEY = 'pid:4101';

let listing: Listing;
let tmuxSession = 'coo';
let renameFails: string | null = null;
/** 置くと、tmux_rename_session の答えはこれが解けるまで返らない。 */
let renameGate: Promise<void> | null = null;
/** true: 改名しても、一覧の行の名前はテストが変えるまで前の名前のまま(Rust のポーリングが一覧を読み直すまでの遅れ)。 */
let listLags = false;
/** true: tmux の行が一覧に無い(セッションが終わった・取り直しの間に消えた)。 */
let tmuxGone = false;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

function rows(): AnyRow[] {
	return [...(tmuxGone ? [] : [TMUX(tmuxSession)]), TMUX_BG, BG, BG_OUTSIDE, ITERM, VELLIS, OTHER];
}

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify({ ...listing, rows: listing.remote ? listing.rows : rows() }));
	if (cmd === 'tmux_list') {
		return JSON.parse(
			JSON.stringify(
				listing.remote
					? { available: true, remote: true, host: 'mini', home: listing.home, defaultName: 'vellis', rows: [] }
					: { available: true, remote: false, defaultName: 'vellis', rows: [] }
			)
		);
	}
	if (cmd === 'agent_panel_open') return { action: 'tmux', session: tmuxSession };
	if (cmd === 'tmux_rename_session') {
		if (renameGate) await renameGate;
		if (renameFails) throw new Error(renameFails);
		// Rust's answer is the cleaned name; the list then shows the session under it.
		if (!listLags && args?.session === tmuxSession) tmuxSession = String(args?.name);
		return String(args?.name);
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

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	handlers.set(event, [...(handlers.get(event) ?? []), cb]);
	return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
};
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import { RENAME_SESSION_OUTSIDE_TMUX, RENAME_SESSION_REMOTE_UNAVAILABLE } from '$lib/agents/agent-rename';
import { CLAUDE_RENAME_HELD_BUSY, CLAUDE_RENAME_HELD_DRAFT, CLAUDE_RENAME_HELD_MS, TMUX_CLAUDE_RENAME_HELD_EVENT } from '$lib/claude-rename';
import { AGENTS_SNAPSHOT_EVENT } from '$lib/agents/snapshot';

const ROOT = 'file:///Users/someone/work/vellis';
const SSH_ROOT = 'ssh://mini/srv/u/vellis';
const RENAME = 'Rename Session…';
const END = 'End Session…';

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuLabels = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
const renameInput = (key: string) => screen.queryByTestId(`agents-rename-input-${key}`) as HTMLInputElement | null;
const anyRenameInput = () => document.querySelectorAll('[data-testid^="agents-rename-input-"]');
const heldLine = (key: string) => screen.queryByTestId(`agents-rename-held-${key}`);
const anyHeldLine = () => document.querySelectorAll('[data-testid^="agents-rename-held-"]');

function mount(props: Record<string, unknown> = {}) {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux, onOpenAttach, ...props } as never });
	return { ...result, onOpenTmux, onOpenAttach };
}

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function rightClick(key: string) {
	await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
	await fireEvent.contextMenu(screen.getByTestId(`agents-row-${key}`));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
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
	await waitFor(() => expect(of('tmux_rename_session').length).toBeGreaterThan(0));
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
	tmuxSession = 'coo';
	listing = {
		rows: [],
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
	renameFails = null;
	renameGate = null;
	listLags = false;
	tmuxGone = false;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	handlers.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-116-1: メニュー
// ---------------------------------------------------------------------------

describe('AC-116-1: the Agents panel row menu has Rename Session… after Copy Folder Path and before End Session…', () => {
	it('tmux rows: Open, Open and Detach Others, Copy Folder Path, Rename Session…, End Session…', async () => {
		mount();
		for (const key of [TMUX_KEY, TMUX_BG.key]) {
			await rightClick(key);
			expect(menuLabels(), key).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', RENAME, END]);
			expect(isGreyed(menuItem(RENAME)), key).toBe(false);
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});

	it('the other rows: Open, Copy Folder Path, Rename Session…, End Session…', async () => {
		mount();
		for (const r of [BG, BG_OUTSIDE, ITERM, VELLIS, OTHER]) {
			await rightClick(r.key);
			expect(menuLabels(), r.key).toEqual(['Open', 'Copy Folder Path', RENAME, END]);
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});
});

// ---------------------------------------------------------------------------
// AC-116-2: 灰色と理由
// ---------------------------------------------------------------------------

describe('AC-116-2: Rename Session… is greyed with its reason on rows outside tmux and in an ssh root window', () => {
	it('rows outside tmux (Background, Outside tmux, iTerm, Vellis, Other): greyed, the reason on hover; a press starts nothing', async () => {
		mount();
		for (const r of [BG, BG_OUTSIDE, ITERM, VELLIS, OTHER]) {
			await rightClick(r.key);
			const item = menuItem(RENAME);
			expect(isGreyed(item), r.key).toBe(true);
			expect(item.getAttribute('title'), r.key).toBe(RENAME_SESSION_OUTSIDE_TMUX);
			await fireEvent.click(item);
			await settled();
			expect(anyRenameInput(), r.key).toHaveLength(0);
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
		expect(of('tmux_rename_session')).toHaveLength(0);
	});

	it('an ssh root window (stage 2): the tmux row\'s Rename Session… is greyed with the reason of another machine', async () => {
		listing = { ...listing, remote: true, rootDisplay: '/srv/u/vellis', home: '/home/u', rows: [row('pid:4101', { place: 'tmux', tty: 'ttys031', session: 'coo' }, 'fix-tests')] };
		mount({ rootUri: SSH_ROOT });
		await rightClick(TMUX_KEY);
		const item = menuItem(RENAME);
		expect(isGreyed(item)).toBe(true);
		expect(item.getAttribute('title')).toBe(RENAME_SESSION_REMOTE_UNAVAILABLE);
		await fireEvent.click(item);
		await settled();
		expect(anyRenameInput()).toHaveLength(0);
		expect(of('tmux_rename_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-116-1: 行の名前が入力欄になる・Enter・Escape
// ---------------------------------------------------------------------------

describe('AC-116-1: choosing it turns the row name into an input holding the tmux session name', () => {
	it('the menu closes; the input holds the tmux name (not the agent name), has the focus and is all selected; nothing is sent yet', async () => {
		const { onOpenTmux } = mount();
		const input = await startRename(TMUX_KEY);
		expect(menuItems()).toHaveLength(0);
		expect(input.value).toBe('coo');
		expect(input.getAttribute('aria-label')).toBe('Session Name');
		expect(document.activeElement).toBe(input);
		expect(input.selectionStart).toBe(0);
		expect(input.selectionEnd).toBe('coo'.length);
		expect(anyRenameInput()).toHaveLength(1);
		expect(screen.getByTestId(`agents-row-${TMUX_KEY}`).contains(input), 'the input is in that row').toBe(true);
		expect(screen.getByTestId(`agents-row-${TMUX_KEY}`).tagName, 'no input inside a button').not.toBe('BUTTON');
		expect(of('tmux_rename_session')).toHaveLength(0);
		expect(of('agent_panel_open')).toHaveLength(0);
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('the tmux row with a Background attached starts with its tmux name too', async () => {
		mount();
		const input = await startRename(TMUX_BG.key);
		expect(input.value).toBe('vellis-4');
	});

	it('Enter → tmux_rename_session({ session: the tmux name, name: the input }) once; the input closes and the list is read again', async () => {
		const { onOpenTmux } = mount();
		const input = await startRename(TMUX_KEY);
		const lists = of('agent_panel_list').length;
		await fireEvent.input(input, { target: { value: 'my-work' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_rename_session', { session: 'coo', name: 'my-work' }));
		expect(of('tmux_rename_session')).toHaveLength(1);
		expect(Object.keys(of('tmux_rename_session')[0].args ?? {}).sort()).toEqual(['name', 'session']);
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
		expect(of('agent_panel_open')).toHaveLength(0);
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(screen.queryByTestId(`agents-rename-error-${TMUX_KEY}`)).toBeNull();
	});

	it('the answer closes the input without waiting for the follow (no event has come)', async () => {
		mount();
		await renameTo(TMUX_KEY, 'quick');
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		expect(anyHeldLine()).toHaveLength(0);
	});

	it('Enter while an input method is composing sends nothing', async () => {
		mount();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'にほん' } });
		await fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
		await settled();
		expect(of('tmux_rename_session')).toHaveLength(0);
		expect(renameInput(TMUX_KEY)).not.toBeNull();
	});

	it('Escape → closes; nothing is sent; the row opens again on a press', async () => {
		mount();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		await fireEvent.keyDown(input, { key: 'Escape' });
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		expect(of('tmux_rename_session')).toHaveLength(0);
		await fireEvent.click(screen.getByTestId(`agents-row-${TMUX_KEY}`));
		await waitFor(() => expect(of('agent_panel_open')).toHaveLength(1));
	});

	it('a pointerdown outside the input closes it (nothing sent); inside it does not', async () => {
		mount();
		const input = await startRename(TMUX_KEY);
		await fireEvent.pointerDown(input);
		await settled();
		expect(renameInput(TMUX_KEY)).not.toBeNull();
		await fireEvent.pointerDown(document.body);
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		expect(of('tmux_rename_session')).toHaveLength(0);
	});

	it('while renaming, a press on the row or the input does not open it', async () => {
		mount();
		const input = await startRename(TMUX_KEY);
		await fireEvent.click(input);
		await fireEvent.click(screen.getByTestId(`agents-row-${TMUX_KEY}`));
		await settled();
		expect(of('agent_panel_open')).toHaveLength(0);
		expect(renameInput(TMUX_KEY)).not.toBeNull();
	});

	it('a new read of the list keeps the input and what was typed', async () => {
		mount();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		const lists = of('agent_panel_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, {});
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
		await settled();
		expect(renameInput(TMUX_KEY)?.value).toBe('half-typed');
	});

	it('Rust refuses (e.g. the name is taken): one line in the row with the error; the input stays', async () => {
		renameFails = 'A session named vellis already exists.';
		mount();
		await renameTo(TMUX_KEY, 'vellis');
		await waitFor(() => expect(screen.queryByTestId(`agents-rename-error-${TMUX_KEY}`)).not.toBeNull());
		const error = screen.getByTestId(`agents-rename-error-${TMUX_KEY}`);
		expect(error.textContent).toContain('A session named vellis already exists.');
		expect(error.getAttribute('role')).toBe('alert');
		expect(renameInput(TMUX_KEY)).not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-116-5: 送らなかったときの 1 行(改名したこのパネルのその行に、数秒)
// ---------------------------------------------------------------------------

describe('AC-116-5: when Claude Code was not renamed, its row in this panel says why for a few seconds', () => {
	it('after this panel renamed coo → coo-2, the held event puts the line on the row now named coo-2', async () => {
		mount();
		await renameTo(TMUX_KEY, 'coo-2');
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['draft']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(heldLine(TMUX_KEY)!.getAttribute('role')).toBe('status');
		expect(anyHeldLine(), 'on that row only').toHaveLength(1);
	});

	it('several panes, several reasons: one line (busy first)', async () => {
		mount();
		await renameTo(TMUX_KEY, 'coo-2');
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['draft', 'busy', 'unconfirmed']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_BUSY);
	});

	it('the line goes after CLAUDE_RENAME_HELD_MS', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		mount();
		await renameTo(TMUX_KEY, 'coo-2');
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['busy']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		await vi.advanceTimersByTimeAsync(CLAUDE_RENAME_HELD_MS - 1000);
		expect(heldLine(TMUX_KEY), 'still there before the time').not.toBeNull();
		await vi.advanceTimersByTimeAsync(1500);
		await settled();
		expect(heldLine(TMUX_KEY)).toBeNull();
	});

	it('the event may come before the rename answers: the line shows once the row is named coo-2', async () => {
		let open!: () => void;
		renameGate = new Promise<void>((r) => (open = r));
		mount();
		await renameTo(TMUX_KEY, 'coo-2');
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['busy']));
		await settled();
		open();
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_BUSY);
	});

	it('a rename this panel did not make (the tmux panel, another window) shows nothing here', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId(`agents-row-${TMUX_KEY}`)).toBeTruthy());
		await settled();
		tmuxSession = 'coo-2';
		const lists = of('agent_panel_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, {});
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
		await settled();
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['busy']));
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});

	it('nothing held (every Claude Code took the name, or none is tied: a shell or Codex only) → no line', async () => {
		mount();
		await renameTo(TMUX_KEY, 'coo-2');
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'coo', to: 'coo-2', typed: ['%1'], held: [] });
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 要件116 判断の記録 13(code-review の指摘を直す。test-writer 2026-12-16)
// ---------------------------------------------------------------------------

describe('判断の記録 13 ①: the line is found by the row that renamed (its key), even while the row still shows the old name', () => {
	it('the list lags: the event comes while the row is still named coo; the line shows at once, stays when the row becomes coo-2, and goes CLAUDE_RENAME_HELD_MS after the event', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		listLags = true;
		mount();
		await renameTo(TMUX_KEY, 'coo-2');
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		await settled();
		expect(screen.getByTestId(`agents-row-${TMUX_KEY}`).textContent, 'test setup: the list still has the old name').not.toContain('coo-2');
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['draft']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_DRAFT);
		expect(anyHeldLine(), 'on that row only').toHaveLength(1);

		await vi.advanceTimersByTimeAsync(2500);
		// The poller reads the list again: the row now has the new name.
		tmuxSession = 'coo-2';
		const lists = of('agent_panel_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, {});
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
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
	it('Rust refused coo → coo-x; a held event from coo afterwards (another surface renamed it, within 60 s) shows nothing here', async () => {
		renameFails = 'A session named coo-x already exists.';
		mount();
		await renameTo(TMUX_KEY, 'coo-x');
		await waitFor(() => expect(screen.queryByTestId(`agents-rename-error-${TMUX_KEY}`)).not.toBeNull());
		await fireEvent.keyDown(renameInput(TMUX_KEY)!, { key: 'Escape' });
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		// Renamed from elsewhere (the tmux panel) to coo-x; this panel reads the list again.
		tmuxSession = 'coo-x';
		const lists = of('agent_panel_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, {});
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
		await settled();
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-x', ['busy']));
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});

	it('a failed try, then one that succeeds: the line of the one that succeeded shows', async () => {
		renameFails = 'A session named vellis already exists.';
		mount();
		await renameTo(TMUX_KEY, 'vellis');
		await waitFor(() => expect(screen.queryByTestId(`agents-rename-error-${TMUX_KEY}`)).not.toBeNull());
		renameFails = null;
		const input = renameInput(TMUX_KEY)!;
		await fireEvent.input(input, { target: { value: 'coo-2' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(anyRenameInput()).toHaveLength(0));
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, held('coo', 'coo-2', ['busy']));
		await waitFor(() => expect(heldLine(TMUX_KEY)).not.toBeNull());
		expect(heldLine(TMUX_KEY)!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_BUSY);
	});
});

describe('判断の記録 13 ③: the input closes when its row leaves the list', () => {
	it('the row goes from the list: the input closes, nothing is sent; when the row comes back there is no input and it does not take the focus', async () => {
		mount();
		const input = await startRename(TMUX_KEY);
		await fireEvent.input(input, { target: { value: 'half-typed' } });
		tmuxGone = true;
		let lists = of('agent_panel_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, {});
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
		await settled();
		expect(screen.queryByTestId(`agents-row-${TMUX_KEY}`), 'test setup: the row is gone').toBeNull();
		expect(anyRenameInput()).toHaveLength(0);

		tmuxGone = false;
		lists = of('agent_panel_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, {});
		await waitFor(() => expect(of('agent_panel_list').length).toBeGreaterThan(lists));
		await waitFor(() => expect(screen.queryByTestId(`agents-row-${TMUX_KEY}`)).not.toBeNull());
		await settled();
		expect(anyRenameInput(), 'the input does not open again').toHaveLength(0);
		expect(document.activeElement?.tagName, 'no input takes the focus').not.toBe('INPUT');
		expect(of('tmux_rename_session')).toHaveLength(0);
		// The row opens again on a press (it is a plain row).
		await fireEvent.click(screen.getByTestId(`agents-row-${TMUX_KEY}`));
		await waitFor(() => expect(of('agent_panel_open')).toHaveLength(1));
	});
});
