/**
 * 要件110 ステージ1 周回2(画面の側)の受け入れテスト — Agents の窓のページ `src/routes/agents/+page.svelte` の配線
 * (docs/requirements/req-110.md 契約1 (h)・2・3 / AC-110-1・2 と AC-110-3〜5 のページの側。component プロジェクト・JSDOM)。
 * 部品だけの配線は ./AgentsWindowView.req110.wiring.test.ts、関数の値は src/lib/agents/agent-end.req110.acceptance.test.ts。
 *
 * ## 実装への契約(test-writer 2026-12-14 周回2。ページの分)
 * - 部品の `onOpenRoot(key, detachOthers?)` → `invoke('agents_open_root', detachOthers ? { key, detachOthers: true } : { key })`
 *   (行の押下・Open は今までどおり `{ key }` だけ。Open and Detach Others だけ `detachOthers: true` を足す)。答えの後に `agents_root_windows` を聞くのは今のまま
 * - 部品の `onSessionEnded()` → 一覧をすぐ取り直す(`invoke('agents_snapshot')`)
 * - 呼ぶ command は Agents の窓に許されたもの(要件94 AC-94-2 の集合 + 要件103 の 2 つ + 本要件の `agents_end_session`=Rust の AGENTS_WINDOW_COMMANDS)
 *
 * ## 赤の源
 * 部品に右クリックのメニューが無い・ページが `detachOthers` を送らない・`onSessionEnded` を渡さないので赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tick } from 'svelte';

import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

type Args = Record<string, unknown> | undefined;
type Handler = (event: { payload: unknown }) => void;

const calls: Array<{ cmd: string; args: Args }> = [];
let snapshotAnswer: AgentsSnapshot | null = null;
let endAnswer: unknown = { action: 'ended' };

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agents_snapshot') return snapshotAnswer;
	if (cmd === 'agents_root_windows') return [];
	if (cmd === 'agents_open_root') return { action: 'opened' };
	if (cmd === 'agents_end_session') return endAnswer;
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

const eventHandlers = new Map<string, Handler[]>();
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		eventHandlers.set(event, [...(eventHandlers.get(event) ?? []), handler]);
		return () => eventHandlers.set(event, (eventHandlers.get(event) ?? []).filter((h) => h !== handler));
	},
}));

vi.mock('@tauri-apps/api/window', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	const fake = {
		label: 'agents',
		isAlwaysOnTop: async () => false,
		onFocusChanged: async () => () => {},
		listen: async () => () => {},
		emit: async () => undefined,
	};
	return { ...actual, getCurrentWindow: () => fake };
});

vi.mock('$lib/theme', () => ({
	applyTheme: vi.fn(),
	registerThemeChangedListener: vi.fn(async () => () => {}),
}));

import AgentsPage from '../../routes/agents/+page.svelte';
import { END_SESSION_BUTTON } from '$lib/tmux-panel';

const NOW = 1_796_800_000_000;
const END = 'End Session…';

function row(key: string, origin: Origin, root: RowRoot | null): AgentRow {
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

function listOfAgents(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [
				group(PV, 'product-vellis', [
					row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV),
					row('bg:nightly', { place: 'background', tty: null }, PV),
				]),
			]),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

/** Rust の AGENTS_WINDOW_COMMANDS(src-tauri/src/commands/gate.rs)を読む。 */
function rustAgentsWindowCommands(): Set<string> {
	const gate = readFileSync(resolve(__dirname, '../../../src-tauri/src/commands/gate.rs'), 'utf8');
	const m = /pub const AGENTS_WINDOW_COMMANDS: &\[&str\] = &\[([\s\S]*?)\];/.exec(gate);
	expect(m, 'gate.rs lists AGENTS_WINDOW_COMMANDS').not.toBeNull();
	return new Set([...m![1]!.matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!));
}

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const rowEl = (key: string) => screen.getByTestId(`agent-row-${key}`);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mountPage() {
	const utils = render(AgentsPage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(rowEl('pid:4102')).toBeTruthy());
	await settled();
	return utils;
}

async function choose(key: string, label: string) {
	await fireEvent.contextMenu(rowEl(key));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
	await fireEvent.click(menuItem(label));
	await settled();
}

beforeEach(() => {
	calls.length = 0;
	invoke.mockClear();
	eventHandlers.clear();
	snapshotAnswer = listOfAgents();
	endAnswer = { action: 'ended' };
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

afterEach(() => {
	cleanup();
});

describe('契約1 (h): Open and Detach Others in the Agents window asks Rust to open the row root window and detach the others there', () => {
	it('Open and Detach Others → agents_open_root({ key, detachOthers: true }); Open → { key } only', async () => {
		await mountPage();
		await choose('pid:4102', 'Open and Detach Others');
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(1));
		expect(of('agents_open_root')[0]!.args).toEqual({ key: 'pid:4102', detachOthers: true });

		await choose('pid:4102', 'Open');
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(2));
		expect(of('agents_open_root')[1]!.args).toEqual({ key: 'pid:4102' });
		expect(Object.keys(of('agents_open_root')[1]!.args ?? {})).toEqual(['key']);
	});

	it('a press of the row still sends { key } only', async () => {
		await mountPage();
		await fireEvent.click(rowEl('pid:4102'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(1));
		expect(of('agents_open_root')[0]!.args).toEqual({ key: 'pid:4102' });
	});
});

describe('AC-110-2・3 (the page side): End Session… in the Agents window', () => {
	it('End Session → agents_end_session({ key }), then the list is read again at once (agents_snapshot)', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await mountPage();
		await choose('pid:4102', END);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(of('agents_end_session')[0]!.args).toEqual({ key: 'pid:4102' });
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'agents_snapshot'), 'agents_snapshot after the end').toBe(true));
	});

	it('Cancel → nothing is sent for it', async () => {
		await mountPage();
		const before = calls.length;
		await choose('bg:nightly', END);
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(calls.slice(before).map((c) => c.cmd)).toEqual([]);
	});

	it('everything the page invokes is a command of the Agents window (agents_end_session included)', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		await mountPage();
		await choose('pid:4102', 'Open and Detach Others');
		await choose('bg:nightly', END);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		await settled();
		const allowed = rustAgentsWindowCommands();
		expect(allowed.has('agents_end_session'), 'Rust lets the Agents window end a row').toBe(true);
		for (const cmd of new Set(calls.map((c) => c.cmd))) expect(allowed.has(cmd), `${cmd} is a command of the Agents window`).toBe(true);
	});
});
