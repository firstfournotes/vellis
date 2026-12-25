/**
 * 要件125 の受け入れテスト — Agents の窓のページ `src/routes/agents/+page.svelte` を JSDOM に載せ、New Window を押したときに Rust へ何が渡るかを見る
 * (docs/requirements/req-125.md 契約1・3 の 2 / AC-125-1 の「マシンの名前で新しい command を呼ぶ」・AC-125-3 の「フロントから root の文字列を渡さない」の
 * ページの分。component プロジェクト・JSDOM)。土台は ./AgentsWindowPage.req124.wiring.test.ts と同じ。
 *
 * ## 実装への約束(ページの分)
 * - 部品の `onNewWindow(machine)` → `invoke('agents_new_window', { machine })`(渡すのはマシンの名前だけ。root・path・uri を渡さない。
 *   失敗は握る=一覧はそのまま・次の押下も届く)
 * - 見出しのボタンも右クリックのメニューも同じ道。ほかの command(agents_show_root_window・agents_open_root・agents_mark_read・agents_focus_session)は呼ばない
 * - ボタンのアイコンを sprite の `<use href="#i-window">` で描くなら、Agents の窓のページに `i-window` の symbol がある(窓の中で絵が出る)
 * - 呼び出しは字面で `invoke('agents_new_window', { machine })`(または `{ machine: … }`)と書く(定数で書かない。要件94 AC-94-2 の許可の集合の
 *   走査=src/lib/agents/agents-window.acceptance.test.ts が字面の command 名を見るため。要件124 の `agents_show_root_window` と同じ)
 *
 * ## 赤の源
 * 部品に New Window が無く、ページが `agents_new_window` を呼ばないので赤。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

type Args = Record<string, unknown> | undefined;
type Handler = (event: { payload: unknown }) => void;

const calls: Array<{ cmd: string; args: Args }> = [];
const failing = new Set<string>();
let snapshotAnswer: AgentsSnapshot | null = null;

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (failing.has(cmd)) throw new Error(`${cmd} failed`);
	if (cmd === 'agents_snapshot') return snapshotAnswer;
	if (cmd === 'agents_root_windows') return [];
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const eventHandlers = new Map<string, Handler[]>();
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		eventHandlers.set(event, [...(eventHandlers.get(event) ?? []), handler]);
		return () => {
			eventHandlers.set(
				event,
				(eventHandlers.get(event) ?? []).filter((h) => h !== handler)
			);
		};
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

const NOW = 1_796_900_000_000;
const COMMAND = 'agents_new_window';
const PAGE_SOURCE = readFileSync(resolve(__dirname, '../../routes/agents/+page.svelte'), 'utf8');

function row(key: string, origin: Origin, root: RowRoot | null): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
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
function group(root: RowRoot, name: string, rows: AgentRow[], hasWindow: boolean): RootGroup {
	return { path: root.path, display_path: root.display_path, name, parent_hint: null, waiting: 0, rows, has_window: hasWindow };
}
function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	const rows = roots.flatMap((g) => g.rows);
	const places: PlaceGroup[] = rows.length ? [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }] : [];
	return { name, places, remote, roots };
}

const PV = rr('/Users/me/w/product-vellis', '~/w/product-vellis');
const RF = rr('/home/me/render-farm', '~/render-farm');
const BOX = rr('/srv/w/site', '/srv/w/site');

function list(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [group(PV, 'product-vellis', [row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV)], true)]),
			machine('mac-mini', [group(RF, 'render-farm', [row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, RF)], false)], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }),
			machine('studio', [], { phase: { kind: 'connecting' }, stale: false, as_of_ms: null }),
			machine('build-box', [], { phase: { kind: 'cant_connect', reason: 'timed out' }, stale: false, as_of_ms: null }),
			machine('me@box:2222', [group(BOX, 'site', [], true)], { phase: { kind: 'windows_only' }, stale: false, as_of_ms: null } as unknown as RemoteInfo),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const machineEl = (name: string) => {
	const el = screen.getAllByTestId('agents-machine').find((m) => m.getAttribute('data-machine') === name);
	expect(el, name).toBeDefined();
	return el!;
};
const newButton = (name: string) => within(machineEl(name)).getByTestId('agents-machine-new-window');
const headingOf = (name: string) => within(machineEl(name)).getByTestId('agents-machine-name').parentElement!;

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mountPage() {
	render(AgentsPage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(screen.getAllByTestId('agents-machine-new-window').length).toBeGreaterThan(0));
	await settled();
}

beforeEach(() => {
	calls.length = 0;
	failing.clear();
	invoke.mockClear();
	eventHandlers.clear();
	snapshotAnswer = list();
	try {
		localStorage.clear();
	} catch {
		/* no storage */
	}
});

afterEach(() => {
	cleanup();
});

describe('AC-125-1 / AC-125-3: New Window hands Rust the machine’s name and nothing else', () => {
	it('This Mac’s button: invoke(agents_new_window, { machine: "This Mac" }) and nothing else', async () => {
		await mountPage();
		await fireEvent.click(newButton('This Mac'));
		await waitFor(() => expect(of(COMMAND)).toHaveLength(1));
		expect(of(COMMAND)[0]!.args).toEqual({ machine: 'This Mac' });
		expect(Object.keys(of(COMMAND)[0]!.args ?? {})).toEqual(['machine']);
		for (const cmd of ['agents_show_root_window', 'agents_open_root', 'agents_mark_read', 'agents_focus_session']) expect(of(cmd), cmd).toHaveLength(0);
	});

	it('a remote machine in every state and a host not in Machines go the same way, each with its own name', async () => {
		await mountPage();
		for (const name of ['mac-mini', 'studio', 'build-box', 'me@box:2222']) await fireEvent.click(newButton(name));
		await waitFor(() => expect(of(COMMAND)).toHaveLength(4));
		expect(of(COMMAND).map((c) => c.args)).toEqual([{ machine: 'mac-mini' }, { machine: 'studio' }, { machine: 'build-box' }, { machine: 'me@box:2222' }]);
	});

	it('the right-click menu: the same command with the same argument', async () => {
		await mountPage();
		for (const name of ['This Mac', 'mac-mini']) {
			await fireEvent.contextMenu(headingOf(name));
			await waitFor(() => expect(document.querySelector('[data-testid="agents-machine-menu"]')).not.toBeNull());
			const item = [...document.querySelectorAll<HTMLElement>('[data-testid="agents-machine-menu"] [role="menuitem"]')].find((el) => text(el) === 'New Window');
			expect(item, name).toBeDefined();
			await fireEvent.click(item!);
			await settled();
		}
		await waitFor(() => expect(of(COMMAND)).toHaveLength(2));
		expect(of(COMMAND).map((c) => c.args)).toEqual([{ machine: 'This Mac' }, { machine: 'mac-mini' }]);
	});

	it('a failing call is swallowed: the list stays and the next press still reaches Rust', async () => {
		failing.add(COMMAND);
		await mountPage();
		await fireEvent.click(newButton('This Mac'));
		await waitFor(() => expect(of(COMMAND)).toHaveLength(1));
		await settled();
		expect(screen.getAllByTestId('agents-machine-new-window')).toHaveLength(5);
		failing.delete(COMMAND);
		await fireEvent.click(newButton('This Mac'));
		await waitFor(() => expect(of(COMMAND)).toHaveLength(2));
	});

	it('the window icon can be drawn in the Agents window', async () => {
		await mountPage();
		const svg = newButton('This Mac').querySelector('svg');
		expect(svg).not.toBeNull();
		const use = svg!.querySelector('use');
		if (use) {
			expect(document.querySelector('symbol#i-window'), 'the Agents window has the window symbol it refers to').not.toBeNull();
		} else {
			expect(svg!.children.length, 'drawn in place').toBeGreaterThan(0);
		}
	});
});

describe('AC-125-3 (契約3 の 2): the page’s source sends no root, path or uri with agents_new_window', () => {
	it('every invoke of agents_new_window passes an object whose only key is machine', () => {
		const at = [...PAGE_SOURCE.matchAll(/invoke(?:<[^>]*>)?\(\s*'agents_new_window'\s*,\s*\{([^}]*)\}\s*\)/g)];
		expect(at.length, "the page calls invoke('agents_new_window', { … })").toBeGreaterThan(0);
		for (const m of at) {
			const keys = (m[1] ?? '')
				.split(',')
				.map((part) => part.split(':')[0]!.trim())
				.filter(Boolean);
			expect(keys, m[0]).toEqual(['machine']);
			expect(m[0]).not.toMatch(/\b(root|path|uri|home|ssh)\b/);
		}
		expect(PAGE_SOURCE.match(/'agents_new_window'/g)?.length, 'one call site').toBe(at.length);
	});
});
