/**
 * 要件113 ステージ2(docs/requirements/req-113.md 契約5・7・8・AC-113-7、req-116.md (g)、req-111.md 契約19)の画面の側 — ssh の root の窓の
 * Sessions のパネル(`SessionsPanel.svelte`)の Rename Session… と名前の出し方。component プロジェクト・JSDOM。test-writer 2026-12-23。
 *
 * ## 契約
 * - tmux のセッションの行の Rename Session… が押せて、手元と同じその場の入力欄(`tmux-rename-input`・始めの値は今の名前)になる。
 *   Enter → `tmux_rename_session { session, name }` の 2 つだけ(host・remote・id を渡さない。ホストは Rust が窓の root から決める)→ 欄を閉じて
 *   2 つの一覧を読み直す。Escape → 送らない。失敗 → `tmux-rename-error` に 1 行・欄はそのまま
 * - エージェントの行(子の行・tmux の外の行)の Rename Session… は灰色のまま(依頼の決定 C)
 * - 送らなかったときの知らせの 1 行(`TMUX_CLAUDE_RENAME_HELD_EVENT`)は、ssh の root の窓では出さない。この知らせは host を持たず、手元の同じ
 *   名前のセッションの改名でも全窓に届くので、リモートの改名を「このパネルの改名」として覚えない
 * - 名前の出し方(契約7)は手元と同じ: tmux の名前とエージェントの名前が同じなら 1 回・違えば添える
 *
 * ## 赤の見込み
 * Rename Session… が灰色なので、入力欄を開く件が赤。「灰色のまま」「名前の出し方」は今の振る舞いの見張りで緑。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };

const NOW = 1_796_900_000_000;

function agent(key: string, origin: Record<string, unknown>, name: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key: `remote:mini:${key}`,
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

const inTmux = (session: string) => ({ place: 'tmux', tty: 'pts/3', session });
const SAME = agent('pid:5101', inTmux('solo'), 'solo');
const PANE_A = agent('pid:5201', inTmux('pair'), '前回のループコマンド', { pid: 5201 });
const PANE_B = agent('pid:5301', inTmux('pair'), 'pair-b', { pid: 5301, started_at_ms: NOW - 950_000 });
const BG = agent('bg:bg113', { place: 'background', tty: null }, 'nightly', { pid: null });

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

let tmuxRows: ReturnType<typeof tmuxRow>[] = [];
let renameFails: string | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') {
		return JSON.parse(
			JSON.stringify({
				rows: [SAME, PANE_A, PANE_B, BG],
				rootDisplay: '/srv/u/vellis',
				home: '/home/u',
				remote: true,
				tmuxAvailable: true,
				claudeFound: true,
				codexFound: true,
				failure: null,
				defaultName: 'vellis',
				worktrees: {},
			})
		);
	}
	if (cmd === 'tmux_list') {
		return JSON.parse(JSON.stringify({ available: true, remote: true, host: 'mini', home: '/home/u', defaultName: 'vellis', rows: tmuxRows }));
	}
	if (cmd === 'tmux_rename_session') {
		if (renameFails) throw renameFails;
		const { session, name } = args as { session: string; name: string };
		const to = name.trim().replace(/[ .:]/g, '-');
		tmuxRows = tmuxRows.map((r) => (r.name === session ? { ...r, name: to } : r));
		return to;
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

/** Every listener of the page's events, so that a test can send one. */
const heard = new Map<string, Array<(event: { payload: unknown }) => void>>();
const listen = async (name: string, handler: (event: { payload: unknown }) => void) => {
	heard.set(name, [...(heard.get(name) ?? []), handler]);
	return () => heard.set(name, (heard.get(name) ?? []).filter((h) => h !== handler));
};
vi.mock('$lib/events', () => ({ listen: (name: string, handler: (event: { payload: unknown }) => void) => listen(name, handler) }));
vi.mock('@tauri-apps/api/event', () => ({
	listen: (name: string, handler: (event: { payload: unknown }) => void) => listen(name, handler),
	emit: vi.fn(async () => undefined),
}));

import SessionsPanel from './SessionsPanel.svelte';
import { CLAUDE_RENAME_HELD_BUSY, TMUX_CLAUDE_RENAME_HELD_EVENT } from '$lib/claude-rename';

const SSH_ROOT = 'ssh://mini/srv/u/vellis';
const RENAME = 'Rename Session…';

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const row = (id: string) => screen.getByTestId(`tmux-row-${id}`);
const renames = () => calls.filter((c) => c.cmd === 'tmux_rename_session');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (label: string) => {
	const item = menuItems().find((el) => text(el) === label);
	expect(item, `menu item ${label} (found: ${menuItems().map(text).join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';

async function settled() {
	for (let i = 0; i < 6; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function drawn() {
	render(SessionsPanel, { props: { rootUri: SSH_ROOT, active: true, windowFocused: false, onOpenTmux: vi.fn(), onOpenAttach: vi.fn() } as never });
	await waitFor(() => expect(row('$2')).toBeTruthy());
	await settled();
}

async function rightClick(testid: string) {
	await fireEvent.contextMenu(screen.getByTestId(testid));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

/** Rename Session… on the row of the session `id`: the input. */
async function openInput(id: string): Promise<HTMLInputElement> {
	await rightClick(`tmux-row-${id}`);
	expect(isGreyed(menuItem(RENAME)), 'Rename Session… can be chosen').toBe(false);
	await fireEvent.click(menuItem(RENAME));
	return (await waitFor(() => screen.getByTestId('tmux-rename-input'))) as HTMLInputElement;
}

async function submit(input: HTMLInputElement, name: string) {
	await fireEvent.input(input, { target: { value: name } });
	await fireEvent.keyDown(input, { key: 'Enter' });
	await waitFor(() => expect(renames()).toHaveLength(1));
}

beforeEach(() => {
	tmuxRows = [tmuxRow('$1', 'solo', 1_796_899_990, [SAME]), tmuxRow('$2', 'pair', 1_796_899_980, [PANE_A, PANE_B]), tmuxRow('$3', 'shell', 1_796_899_970, [])];
	renameFails = null;
	calls.length = 0;
	heard.clear();
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('AC-113-7: an ssh root window — Rename Session… of a tmux session’s row', () => {
	it.each([
		['one agent', '$1', 'solo'],
		['two agents (child rows)', '$2', 'pair'],
		['a Terminal session', '$3', 'shell'],
	])('%s: the row turns into the input with its name; Enter sends { session, name } only and both lists are read again', async (_label, id, name) => {
		await drawn();
		const input = await openInput(id);
		expect(input.value).toBe(name);
		await submit(input, 'my work');
		expect(renames()[0].args, 'no host, no remote, no id').toEqual({ session: name, name: 'my work' });
		await waitFor(() => expect(screen.queryByTestId('tmux-rename-input')).toBeNull());
		const at = calls.findIndex((c) => c.cmd === 'tmux_rename_session');
		await waitFor(() => {
			const after = calls.slice(at + 1).map((c) => c.cmd);
			expect(after).toContain('agent_panel_list');
			expect(after).toContain('tmux_list');
		});
		await waitFor(() => expect(text(row(id).querySelector('.tmux-row-name'))).toBe('my-work'));
	});

	it('Escape sends nothing and gives the row back', async () => {
		await drawn();
		const input = await openInput('$1');
		await fireEvent.input(input, { target: { value: 'other' } });
		await fireEvent.keyDown(input, { key: 'Escape' });
		await waitFor(() => expect(screen.queryByTestId('tmux-rename-input')).toBeNull());
		await settled();
		expect(renames()).toHaveLength(0);
		expect(text(row('$1').querySelector('.tmux-row-name'))).toBe('solo');
	});

	it('a refusal of the machine shows its line under the input, which stays', async () => {
		renameFails = 'A session named pair already exists.';
		await drawn();
		const input = await openInput('$1');
		await submit(input, 'pair');
		await waitFor(() => expect(text(screen.getByTestId('tmux-rename-error'))).toBe('A session named pair already exists.'));
		expect(screen.getByTestId('tmux-rename-input')).toBeTruthy();
	});

	it('an agent’s row (a child row, one outside tmux) stays greyed and sends nothing', async () => {
		await drawn();
		for (const key of [PANE_A.key, PANE_B.key, BG.key]) {
			await rightClick(`agents-row-${key}`);
			expect(isGreyed(menuItem(RENAME)), key).toBe(true);
			await fireEvent.click(menuItem(RENAME));
			await settled();
			expect(screen.queryByTestId(`agents-rename-input-${key}`), key).toBeNull();
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
		expect(renames()).toHaveLength(0);
	});

	it('the line of a rename on this Mac (the event has no machine) is not shown on the machine’s row of the same name', async () => {
		await drawn();
		await submit(await openInput('$1'), 'solo-2');
		await waitFor(() => expect(text(row('$1').querySelector('.tmux-row-name'))).toBe('solo-2'));
		// This Mac's session of the same name was renamed the same way in another window, and its Claude Code was busy.
		for (const handler of heard.get(TMUX_CLAUDE_RENAME_HELD_EVENT) ?? []) {
			handler({ payload: { from: 'solo', to: 'solo-2', typed: [], held: [{ pane: '%1', reason: 'busy' }] } });
		}
		await settled();
		expect(screen.queryByTestId('tmux-rename-held-$1')).toBeNull();
		expect(document.body.textContent).not.toContain(CLAUDE_RENAME_HELD_BUSY);
	});
});

describe('AC-113-7 (AC-113-5 on a machine): the names of a row', () => {
	it('the same name is shown once; a different name of the agent is added', async () => {
		await drawn();
		expect(text(row('$1').querySelector('.tmux-row-name'))).toBe('solo');
		expect(row('$1').querySelector('.session-agent-name')).toBeNull();
		expect(text(row('$1')).split('solo').length - 1, text(row('$1'))).toBe(1);
		expect(text(row('$2').querySelector('.tmux-row-name'))).toBe('pair');
		expect(text(row('$2').querySelector('.session-agent-name'))).toBe('前回のループコマンド');
		expect(row('$3').querySelector('.session-agent-name')).toBeNull();
	});
});
