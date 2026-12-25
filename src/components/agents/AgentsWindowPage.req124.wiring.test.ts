/**
 * 要件124 の受け入れテスト — Agents の窓のページ `src/routes/agents/+page.svelte` を JSDOM に載せ、Show Window を押したときに Rust へ何が渡るかを見る
 * (docs/requirements/req-124.md 契約3 の 3〜5 / AC-124-5 のページの分。component プロジェクト・JSDOM)。土台は ./AgentsWindowPage.req103.wiring.test.ts と同じ。
 *
 * ## 実装への約束(ページの分)
 * - 部品の `onShowRootWindow(machine, root)` → `invoke('agents_show_root_window', { machine, root })`(渡すのはマシンの名前と root のパスだけ。
 *   窓のラベルを決めない。失敗は握る=一覧はそのまま・次の押下も届く)
 * - 見出しのボタンも右クリックのメニューも同じ道。ほかの command(agents_open_root・agents_mark_read・agents_focus_session)は呼ばない
 * - ボタンのアイコンを sprite の `<use href="#i-arrow-r">` で描くなら、Agents の窓のページに `i-arrow-r` の symbol がある(窓の中で絵が出る)
 *
 * ## 赤の源
 * 部品に Show Window が無く、ページが `agents_show_root_window` を呼ばないので赤。
 */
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
	if (cmd === 'agents_show_root_window') return true;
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
const COMMAND = 'agents_show_root_window';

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
const CAD = rr('/Users/me/w/product-ai-cad', '~/w/product-ai-cad');
const BOX = rr('/srv/w/site', '/srv/w/site');

function listWithWindows(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [group(PV, 'product-vellis', [row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV)], true), group(CAD, 'product-ai-cad', [], true)]),
			machine('build-box', [group(BOX, 'site', [], true)], { phase: { kind: 'windows_only' }, stale: false, as_of_ms: null } as unknown as RemoteInfo),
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
const section = (machineName: string, title: string) => {
	const m = screen.getAllByTestId('agents-machine').find((el) => el.getAttribute('data-machine') === machineName)!;
	const s = within(m)
		.getAllByTestId('agents-root')
		.find((el) => text(el.querySelector('[data-testid="agents-root-title"]')) === title);
	expect(s, `${machineName} / ${title}`).toBeDefined();
	return s!;
};

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mountPage() {
	render(AgentsPage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(screen.getAllByTestId('agents-root-show-window').length).toBeGreaterThan(0));
	await settled();
}

beforeEach(() => {
	calls.length = 0;
	failing.clear();
	invoke.mockClear();
	eventHandlers.clear();
	snapshotAnswer = listWithWindows();
	try {
		localStorage.clear();
	} catch {
		/* no storage */
	}
});

afterEach(() => {
	cleanup();
});

describe('AC-124-5: Show Window hands Rust the machine’s name and the root’s path', () => {
	it('the button: invoke(agents_show_root_window, { machine, root }) and nothing else', async () => {
		await mountPage();
		await fireEvent.click(section('This Mac', 'product-ai-cad (0)').querySelector('[data-testid="agents-root-show-window"]')!);
		await waitFor(() => expect(of(COMMAND)).toHaveLength(1));
		expect(of(COMMAND)[0]!.args).toEqual({ machine: 'This Mac', root: CAD.path });
		expect(Object.keys(of(COMMAND)[0]!.args ?? {}).sort()).toEqual(['machine', 'root']);
		for (const cmd of ['agents_open_root', 'agents_mark_read', 'agents_focus_session']) expect(of(cmd), cmd).toHaveLength(0);
	});

	it('an agent group with a window and a host that is not in Machines go the same way', async () => {
		await mountPage();
		await fireEvent.click(section('This Mac', 'product-vellis (1)').querySelector('[data-testid="agents-root-show-window"]')!);
		await fireEvent.click(section('build-box', 'site (0)').querySelector('[data-testid="agents-root-show-window"]')!);
		await waitFor(() => expect(of(COMMAND)).toHaveLength(2));
		expect(of(COMMAND).map((c) => c.args)).toEqual([
			{ machine: 'This Mac', root: PV.path },
			{ machine: 'build-box', root: BOX.path },
		]);
	});

	it('the right-click menu: the same command with the same arguments', async () => {
		await mountPage();
		await fireEvent.contextMenu(section('This Mac', 'product-ai-cad (0)').querySelector('[data-testid="agents-root-heading"]')!);
		await waitFor(() => expect(document.querySelector('[data-testid="agents-root-menu"]')).not.toBeNull());
		const item = [...document.querySelectorAll<HTMLElement>('[data-testid="agents-root-menu"] [role="menuitem"]')].find((el) => text(el) === 'Show Window');
		expect(item).toBeDefined();
		await fireEvent.click(item!);
		await waitFor(() => expect(of(COMMAND)).toHaveLength(1));
		expect(of(COMMAND)[0]!.args).toEqual({ machine: 'This Mac', root: CAD.path });
	});

	it('a failing call is swallowed: the list stays and the next press still reaches Rust', async () => {
		failing.add(COMMAND);
		await mountPage();
		const button = () => section('This Mac', 'product-ai-cad (0)').querySelector<HTMLElement>('[data-testid="agents-root-show-window"]')!;
		await fireEvent.click(button());
		await waitFor(() => expect(of(COMMAND)).toHaveLength(1));
		await settled();
		expect(screen.getAllByTestId('agents-root-show-window')).toHaveLength(3);
		failing.delete(COMMAND);
		await fireEvent.click(button());
		await waitFor(() => expect(of(COMMAND)).toHaveLength(2));
	});

	it('the arrow icon can be drawn in the Agents window', async () => {
		await mountPage();
		const svg = screen.getAllByTestId('agents-root-show-window')[0]!.querySelector('svg');
		expect(svg).not.toBeNull();
		const use = svg!.querySelector('use');
		if (use) {
			expect(document.querySelector('symbol#i-arrow-r'), 'the Agents window has the arrow-r symbol it refers to').not.toBeNull();
		} else {
			expect(svg!.querySelectorAll('path').length, 'drawn in place').toBeGreaterThan(0);
		}
	});
});
