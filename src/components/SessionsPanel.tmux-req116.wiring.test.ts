/**
 * 要件111 第2周a で TmuxPanel.req116.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3))。A で変えた所: なし(期待はすべて今のまま。要件116 契約6 の知らせは
 * Sessions のパネルの tmux のセッションの行にも引き継ぐ= req-111.md 判断の記録 2026-12-18)。
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを
 * 足したこと。Rename Session… の入力欄・Enter・Escape は ./SessionsPanel.tmux-req95-rename.wiring.test.ts。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * 要件116 ステージ1 の受け入れテスト — tmux のパネル `TmuxPanel.svelte` の Rename Session…(要件95 契約14)のあとの知らせ
 * (docs/requirements/req-116.md 契約6 / AC-116-5 の tmux のパネルの側。component プロジェクト・JSDOM)。
 * 全文の契約は src/lib/agents/agent-rename.req116.acceptance.test.ts の冒頭。Rename Session… の入力欄・Enter・Escape は要件95 の
 * ./TmuxPanel.req95-rename.wiring.test.ts のまま(変えない)。
 *
 * ## 実装への契約(部品の分。test-writer 2026-12-16)
 * - `tmux_rename_session` を送る前に、改名の前の名前(`session`)を覚える
 * - `TMUX_CLAUDE_RENAME_HELD_EVENT` を聞く(`$lib/events` か `@tauri-apps/api/event` の `listen`)。payload の `from` がこのパネルが送った改名の前の
 *   名前で、`held` が空でないとき、`row.name === payload.to` の行に `data-testid="tmux-rename-held-<row.id>"`(`role="status"`。
 *   `claudeRenameHeldMessage(held)`)を `CLAUDE_RENAME_HELD_MS` のあいだ出す。ほかの面が改名したもの・`held` が空 → 出さない
 * - 要件116 判断の記録 13 ②(2026-12-16): 改名が失敗したら(`submitRename` の `invoke` が Err)、覚えた改名の前の名前を消す(そのあと同じ `from` の
 *   知らせが来ても出さない)。tmux のパネルの行は名前で決まるので、知らせは今のまま `row.name === payload.to` で引く(13 ① は Agents の側だけ)
 *
 * ## 赤の源
 * `$lib/claude-rename` が無いので import で赤(ファイルごと)。そのあとは、知らせを聞かないので赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Listing = { available: boolean; remote: boolean; defaultName: string; rows: Row[] };

let vellisName = 'vellis';
let renameFails: string | null = null;
const VELLIS = (): Row => ({ id: '$4', name: vellisName, title: '✳ agent-manager', folder: '.', opened: 'here', activity: 1000, age: '3 min ago' });
const COO2: Row = { id: '$7', name: 'coo:2', title: null, folder: 'tools', opened: 'none', activity: 900, age: '1 h ago' };

/** agent_panel_list の答え(要件111 で足した道具。エージェントの行は無い)。 */
const AGENT_LISTING = {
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

const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		const listing: Listing = { available: true, remote: false, defaultName: 'product-vellis', rows: [VELLIS(), COO2] };
		return listing;
	}
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(AGENT_LISTING));
	if (cmd === 'agent_panel_set_shown') return null;
	if (cmd === 'tmux_rename_session') {
		if (renameFails) throw new Error(renameFails);
		if (args?.session === vellisName) vellisName = String(args?.name);
		return String(args?.name);
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	handlers.set(event, [...(handlers.get(event) ?? []), cb]);
	return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
};
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import { CLAUDE_RENAME_HELD_BUSY, CLAUDE_RENAME_HELD_MS, TMUX_CLAUDE_RENAME_HELD_EVENT } from '$lib/claude-rename';

const ROOT = 'file:///Users/t/ffn/works/product-vellis';

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text}`).toBeDefined();
	return item!;
};
const row = (id: string) => screen.getByTestId(`tmux-row-${id}`);
const heldLine = (id: string) => screen.queryByTestId(`tmux-rename-held-${id}`);
const anyHeldLine = () => document.querySelectorAll('[data-testid^="tmux-rename-held-"]');
const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

function mount() {
	return render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux: vi.fn(), onCreate: vi.fn() } as never });
}

async function renameTo(id: string, name: string) {
	await waitFor(() => expect(row(id)).toBeTruthy());
	await fireEvent.contextMenu(row(id));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(4));
	await fireEvent.click(menuItem('Rename Session…'));
	await waitFor(() => expect(within(row(id)).queryByTestId('tmux-rename-input')).not.toBeNull());
	const input = within(row(id)).getByTestId('tmux-rename-input') as HTMLInputElement;
	const lists = listCalls().length;
	await fireEvent.input(input, { target: { value: name } });
	await fireEvent.keyDown(input, { key: 'Enter' });
	await waitFor(() => expect(document.querySelector('[data-testid="tmux-rename-input"]')).toBeNull());
	await waitFor(() => expect(listCalls().length).toBeGreaterThan(lists));
	await settled();
}

function emit(event: string, payload: unknown) {
	for (const h of handlers.get(event) ?? []) h({ payload });
}

beforeEach(() => {
	vellisName = 'vellis';
	renameFails = null;
	calls.length = 0;
	invoke.mockClear();
	handlers.clear();
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('AC-116-5: the tmux panel says, on the renamed row, why Claude Code was not renamed', () => {
	it('after this panel renamed vellis → my-work, the held event puts one line on that row', async () => {
		mount();
		await renameTo('$4', 'my-work');
		expect(row('$4').textContent).toContain('my-work');
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'vellis', to: 'my-work', typed: [], held: [{ pane: '%2', reason: 'busy' }] });
		await waitFor(() => expect(heldLine('$4')).not.toBeNull());
		expect(heldLine('$4')!.textContent?.trim()).toBe(CLAUDE_RENAME_HELD_BUSY);
		expect(heldLine('$4')!.getAttribute('role')).toBe('status');
		expect(anyHeldLine()).toHaveLength(1);
	});

	it('the line goes after CLAUDE_RENAME_HELD_MS', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		mount();
		await renameTo('$4', 'my-work');
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'vellis', to: 'my-work', typed: [], held: [{ pane: '%2', reason: 'busy' }] });
		await waitFor(() => expect(heldLine('$4')).not.toBeNull());
		await vi.advanceTimersByTimeAsync(CLAUDE_RENAME_HELD_MS - 1000);
		expect(heldLine('$4'), 'still there before the time').not.toBeNull();
		await vi.advanceTimersByTimeAsync(1500);
		await settled();
		expect(heldLine('$4')).toBeNull();
	});

	it('a rename this panel did not make (the Agents panel, the Agents window) shows nothing here', async () => {
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'old', to: 'vellis', typed: [], held: [{ pane: '%2', reason: 'busy' }] });
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});

	it('nothing held → no line', async () => {
		mount();
		await renameTo('$4', 'my-work');
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'vellis', to: 'my-work', typed: ['%2'], held: [] });
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});
});

describe('要件116 判断の記録 13 ②: a rename of this panel that failed is forgotten', () => {
	it('Rust refused vellis → my-work; a held event from vellis afterwards (another surface renamed it to other) shows nothing here', async () => {
		renameFails = 'A session named my-work already exists.';
		mount();
		await waitFor(() => expect(row('$4')).toBeTruthy());
		await fireEvent.contextMenu(row('$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(4));
		await fireEvent.click(menuItem('Rename Session…'));
		await waitFor(() => expect(within(row('$4')).queryByTestId('tmux-rename-input')).not.toBeNull());
		const input = within(row('$4')).getByTestId('tmux-rename-input') as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'my-work' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(screen.queryByTestId('tmux-rename-error')).not.toBeNull());
		await fireEvent.keyDown(input, { key: 'Escape' });
		await waitFor(() => expect(document.querySelector('[data-testid="tmux-rename-input"]')).toBeNull());
		// Renamed from elsewhere (the Agents panel) to other: the next read of the list (every 2 s) has it.
		vellisName = 'other';
		await waitFor(() => expect(row('$4').textContent).toContain('other'), { timeout: 4000 });
		emit(TMUX_CLAUDE_RENAME_HELD_EVENT, { from: 'vellis', to: 'other', typed: [], held: [{ pane: '%2', reason: 'busy' }] });
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		expect(anyHeldLine()).toHaveLength(0);
	});
});
