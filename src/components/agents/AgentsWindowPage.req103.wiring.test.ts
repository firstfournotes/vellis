/**
 * 要件103 周回2(Web の側)の受け入れテスト — Agents の窓のページ `src/routes/agents/+page.svelte` を JSDOM に載せ、行を押したときに
 * Rust へ何が渡るか・説明の文言がいつ変わるかを振る舞いで見る
 * (docs/requirements/req-103.md 契約1・3 の 2・4 の 1〜3 / AC-103-2・AC-103-5・AC-103-6・AC-103-7 のページの分。component プロジェクト・JSDOM)。
 * 文字面の走査は src/lib/agents/agent-root.req103.acceptance.test.ts、部品だけの配線は ./AgentsWindowView.req103.wiring.test.ts。
 *
 * ## 実装への約束(全文は src/lib/agents/agent-root.req103.acceptance.test.ts の冒頭。ここはページの分)
 * - root のある外の行が押された(部品の `onOpenRoot(key)`)→ `invoke('agents_open_root', { key })`(渡すのは key だけ。失敗は握る)
 * - `invoke('agents_root_windows')`(引数なし。失敗は握る)の答えの key を部品の `openRootKeys` に渡す。聞く時=
 *   ① mount のとき ② 一覧がイベント(`agents_snapshot`)で来たとき ③ Agents の窓にフォーカスが戻ったとき ④ `agents_open_root` が答えた後
 * - Vellis の組の行は今のまま `agents_focus_session({ sessionId })`。root の無い行は今のまま `agents_mark_read({ key })` だけ
 * - 呼ぶ command は Agents の窓に許されたものだけ(要件94 AC-94-2 の集合 + 本要件の 2 つ)
 * - 承認済みの書き換え R3(要件106 契約4 の 3・由谷 2026-12-11 承認): `agents_root_windows` の答えは、key の文字列の一覧ではなく、
 *   行の key と前に出る窓の名前の組 `{ key, name }` の一覧。書き換えたのは答えの作り物(下の `ROOT_WINDOW_NAME` と invoke の作り物の 1 行)だけで、
 *   聞く時・引数なし・説明の文言の確かめはそのまま。worktree の窓の名前は ./AgentsWindowPage.req106.wiring.test.ts
 *
 * ## このテストの土台(判断の記録: test-writer 2026-12-11 周回2)
 * ページを載せるテストはこれが初めて。Tauri に触れる所だけを差し替える: `$lib/ipc`(invoke)・`$lib/events`(listen)・
 * `@tauri-apps/api/window`(getCurrentWindow)・`$lib/theme`(shiki を引き込むので丸ごと)。部品・`$lib/agents/snapshot`・`$lib/ui-chrome` は本物。
 * テストは実行していないので、載せるところで環境の理由の赤が出たら、実装ではなくこのテストの土台の直しとして戻してほしい。
 *
 * ## 赤の源
 * 今のページは部品に `onOpenRoot`・`openRootKeys` を渡さず、`agents_open_root`・`agents_root_windows` を呼ばないので赤(載せること自体は通る想定)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

type Args = Record<string, unknown> | undefined;
type Handler = (event: { payload: unknown }) => void;

const calls: Array<{ cmd: string; args: Args }> = [];
const failing = new Set<string>();
let snapshotAnswer: AgentsSnapshot | null = null;
/** 押すと既にある窓が前に出る行の key(各テストが入れ替える)。 */
let rootWindows: string[] = [];
/** その行の前に出る窓の名前。ここで開く窓はどれも行の root(リポジトリ)の窓なので、カードの見出しの名前(R3)。 */
const ROOT_WINDOW_NAME: Record<string, string> = {
	'pid:4102': 'product-vellis',
	'pid:630': 'notes',
	'remote:mac-mini:pid:3': 'render-farm',
};
/** `agents_open_root` が呼ばれたときに Rust の側で起きること(窓ができる・前に出る)の代わり。 */
let whenRootOpened: (key: unknown) => void = () => {};

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (failing.has(cmd)) throw new Error(`${cmd} failed`);
	if (cmd === 'agents_snapshot') return snapshotAnswer;
	if (cmd === 'agents_root_windows') return rootWindows.map((key) => ({ key, name: ROOT_WINDOW_NAME[key] ?? key }));
	if (cmd === 'agents_open_root') {
		whenRootOpened(args?.key);
		return { action: 'opened' };
	}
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

const focusHandlers: Array<(event: { payload: boolean }) => void> = [];
vi.mock('@tauri-apps/api/window', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	const fake = {
		label: 'agents',
		isAlwaysOnTop: async () => false,
		onFocusChanged: async (handler: (event: { payload: boolean }) => void) => {
			focusHandlers.push(handler);
			return () => {
				const at = focusHandlers.indexOf(handler);
				if (at >= 0) focusHandlers.splice(at, 1);
			};
		},
		listen: async () => () => {},
		emit: async () => undefined,
	};
	return { ...actual, getCurrentWindow: () => fake };
});

// `$lib/theme` は shiki を引き込む。ページが使う 2 つだけを置く。
vi.mock('$lib/theme', () => ({
	applyTheme: vi.fn(),
	registerThemeChangedListener: vi.fn(async () => () => {}),
}));

import AgentsPage from '../../routes/agents/+page.svelte';
import { AGENTS_SNAPSHOT_EVENT } from '$lib/agents/snapshot';

const NOW = 1_796_700_000_000;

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

function listOfAgents(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [
				group(PV, 'product-vellis', [
					row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV),
					row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV),
				]),
				group(NOTES, 'notes', [row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, NOTES)]),
				group(null, 'Other', [row('pid:999', { place: 'other', tty: null }, null)]),
			]),
			machine('mac-mini', [group(RF, 'render-farm', [row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, RF)])], {
				phase: { kind: 'ok' },
				stale: false,
				as_of_ms: NOW - 5_000,
			}),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

/** 要件94 AC-94-2 の集合(Rust の AGENTS_WINDOW_COMMANDS と同じ)。本要件の 2 つは承認 3 で足された。 */
const AGENTS_WINDOW_COMMANDS = new Set([
	'agents_snapshot',
	'agents_focus_session',
	'agents_set_always_on_top',
	'agents_mark_read',
	'get_theme',
	'agents_ssh_hosts',
	'agents_set_remote_hosts',
	'agents_open_root',
	'agents_root_windows',
	// 要件104 で改めた(2026-12-10 由谷承認 3・区分=仕様の変更に合わせる): 帯の棒の 2 つ(Rust の AGENTS_WINDOW_COMMANDS に足した)。
	'agents_open_usage',
	'usage_limits',
]);

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const rowEl = (key: string) => screen.getByTestId(`agent-row-${key}`);
const hint = (key: string) => rowEl(key).querySelector('button')?.getAttribute('title') ?? null;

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

function emitSnapshot(snapshot: AgentsSnapshot) {
	const handlers = eventHandlers.get(AGENTS_SNAPSHOT_EVENT) ?? [];
	expect(handlers.length, 'the page listens to the list event').toBeGreaterThan(0);
	for (const handler of handlers) handler({ payload: snapshot });
}

function focusAgentsWindow() {
	expect(focusHandlers.length, 'the page watches the focus of its window').toBeGreaterThan(0);
	for (const handler of [...focusHandlers]) handler({ payload: true });
}

beforeEach(() => {
	calls.length = 0;
	failing.clear();
	invoke.mockClear();
	eventHandlers.clear();
	focusHandlers.length = 0;
	snapshotAnswer = listOfAgents();
	rootWindows = [];
	whenRootOpened = () => {};
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-103-2 / AC-103-5 / AC-103-6 — 行を押す
// ---------------------------------------------------------------------------

describe('AC-103-2 / AC-103-6: a press in the Agents window hands Rust the row key', () => {
	it('a row with a root: agents_mark_read, then agents_open_root — both with { key } and nothing else', async () => {
		await mountPage();
		expect(of('agents_open_root')).toHaveLength(0);
		await fireEvent.click(rowEl('pid:4102'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(1));
		const args = of('agents_open_root')[0]!.args;
		expect(args).toEqual({ key: 'pid:4102' });
		expect(Object.keys(args ?? {})).toEqual(['key']);
		expect(of('agents_mark_read').map((c) => c.args)).toEqual([{ key: 'pid:4102' }]);
		const read = calls.findIndex((c) => c.cmd === 'agents_mark_read');
		const open = calls.findIndex((c) => c.cmd === 'agents_open_root');
		expect(read, 'read first').toBeLessThan(open);
		expect(of('agents_focus_session')).toHaveLength(0);
	});

	it('every press asks Rust again (the second press brings the window forward once more)', async () => {
		await mountPage();
		await fireEvent.click(rowEl('pid:630'));
		await fireEvent.click(rowEl('pid:630'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(2));
		expect(of('agents_open_root').map((c) => c.args)).toEqual([{ key: 'pid:630' }, { key: 'pid:630' }]);
	});

	it('a row of the Vellis group is as before: agents_focus_session({ sessionId }) and no agents_open_root', async () => {
		await mountPage();
		await fireEvent.click(screen.getByTestId('agent-open-terminal:1'));
		await waitFor(() => expect(of('agents_focus_session')).toHaveLength(1));
		expect(of('agents_focus_session')[0]!.args).toEqual({ sessionId: 1 });
		await settled();
		expect(of('agents_open_root')).toHaveLength(0);
	});

	it('a row without a root is as before: agents_mark_read only', async () => {
		await mountPage();
		await fireEvent.click(rowEl('pid:999'));
		await waitFor(() => expect(of('agents_mark_read')).toHaveLength(1));
		expect(of('agents_mark_read')[0]!.args).toEqual({ key: 'pid:999' });
		await settled();
		expect(of('agents_open_root')).toHaveLength(0);
		expect(of('agents_focus_session')).toHaveLength(0);
	});

	it('AC-103-5: a remote row goes the same way — the key only; no host, no path, no ssh root is sent', async () => {
		await mountPage();
		await fireEvent.click(rowEl('remote:mac-mini:pid:3'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(1));
		expect(of('agents_open_root')[0]!.args).toEqual({ key: 'remote:mac-mini:pid:3' });
		expect(of('agents_mark_read').map((c) => c.args)).toEqual([{ key: 'remote:mac-mini:pid:3' }]);
		const sent = JSON.stringify(calls.map((c) => c.args ?? null));
		for (const needle of ['ssh://', 'file://', '/home/me', '/Users/me', 'render-farm']) {
			expect(sent, `nothing sent to Rust contains ${needle}`).not.toContain(needle);
		}
	});

	it('a failing agents_open_root is swallowed: the list stays and the next press still reaches Rust', async () => {
		await mountPage();
		failing.add('agents_open_root');
		await fireEvent.click(rowEl('pid:4102'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(1));
		await settled();
		expect(rowEl('pid:4102')).toBeTruthy();
		failing.clear();
		await fireEvent.click(rowEl('pid:630'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(2));
		expect(of('agents_open_root')[1]!.args).toEqual({ key: 'pid:630' });
	});
});

// ---------------------------------------------------------------------------
// AC-103-7 — 行き先の窓の有無で説明が変わる
// ---------------------------------------------------------------------------

describe('AC-103-7: the words follow agents_root_windows', () => {
	it('asked when the window comes up, without arguments; the listed keys say Show <root name>, the others Open <root name> in Vellis', async () => {
		rootWindows = ['pid:4102'];
		await mountPage();
		await waitFor(() => expect(of('agents_root_windows').length).toBeGreaterThanOrEqual(1));
		for (const call of of('agents_root_windows')) expect(call.args, 'agents_root_windows takes no argument').toBeUndefined();
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis'));
		expect(hint('pid:630')).toBe('Open notes in Vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Open render-farm in Vellis');
		expect(hint('pid:999'), 'a row without a root has no such words').toBeNull();
		expect(screen.getByTestId('agent-open-terminal:1').getAttribute('title')).toBeNull();
	});

	it('asked again when the list arrives by the event', async () => {
		await mountPage();
		await waitFor(() => expect(hint('pid:630')).toBe('Open notes in Vellis'));
		const before = of('agents_root_windows').length;
		rootWindows = ['pid:630', 'remote:mac-mini:pid:3'];
		emitSnapshot(listOfAgents());
		await waitFor(() => expect(of('agents_root_windows').length).toBeGreaterThan(before));
		await waitFor(() => expect(hint('pid:630')).toBe('Show notes'));
		expect(hint('remote:mac-mini:pid:3')).toBe('Show render-farm');
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
	});

	it('asked again when the Agents window gets the focus back (a document window was opened or closed meanwhile)', async () => {
		rootWindows = ['pid:4102'];
		await mountPage();
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis'));
		const before = of('agents_root_windows').length;
		rootWindows = [];
		focusAgentsWindow();
		await waitFor(() => expect(of('agents_root_windows').length).toBeGreaterThan(before));
		await waitFor(() => expect(hint('pid:4102')).toBe('Open product-vellis in Vellis'));
	});

	it('asked again after agents_open_root answered: the pressed row now says Show', async () => {
		await mountPage();
		await waitFor(() => expect(hint('pid:4102')).toBe('Open product-vellis in Vellis'));
		whenRootOpened = (key) => {
			rootWindows = [String(key)];
		};
		await fireEvent.click(rowEl('pid:4102'));
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis'));
		const opened = calls.findIndex((c) => c.cmd === 'agents_open_root');
		const asked = calls.map((c) => c.cmd).lastIndexOf('agents_root_windows');
		expect(opened).toBeGreaterThan(-1);
		expect(asked, 'the windows are asked for after Rust answered the press').toBeGreaterThan(opened);
		expect(hint('pid:630')).toBe('Open notes in Vellis');
	});

	it('a failing agents_root_windows breaks nothing: the rows stay, a press still works, and the next answer is shown', async () => {
		failing.add('agents_root_windows');
		await mountPage();
		expect(rowEl('pid:4102')).toBeTruthy();
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
		await fireEvent.click(rowEl('pid:4102'));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(1));
		await settled();
		failing.clear();
		rootWindows = ['pid:4102'];
		focusAgentsWindow();
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis'));
	});
});

// ---------------------------------------------------------------------------
// AC-103-6 — Agents の窓が呼ぶ command
// ---------------------------------------------------------------------------

describe('AC-103-6: the Agents window calls its own commands only', () => {
	it('through a whole round (mount, the list event, the focus, a press of every kind of row) nothing outside the allowed set is invoked', async () => {
		rootWindows = ['pid:4102'];
		await mountPage();
		emitSnapshot(listOfAgents());
		focusAgentsWindow();
		await fireEvent.click(screen.getByTestId('agent-open-terminal:1'));
		for (const key of ['pid:4102', 'pid:630', 'pid:999', 'remote:mac-mini:pid:3']) await fireEvent.click(rowEl(key));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(3));
		await settled();

		const invoked = [...new Set(calls.map((c) => c.cmd))].sort();
		expect(invoked).toEqual(expect.arrayContaining(['agents_open_root', 'agents_root_windows', 'agents_mark_read', 'agents_focus_session', 'agents_snapshot']));
		for (const cmd of invoked) expect(AGENTS_WINDOW_COMMANDS.has(cmd), `${cmd} is a command of the agents window`).toBe(true);
		for (const cmd of ['agent_panel_open', 'agent_root_pending', 'agent_panel_list', 'new_window', 'tmux_reveal']) {
			expect(invoked, `${cmd} belongs to the document windows`).not.toContain(cmd);
		}
		// 行を押して Rust に渡ったのは key だけ
		for (const call of of('agents_open_root')) expect(Object.keys(call.args ?? {})).toEqual(['key']);
		expect(of('agents_open_root').map((c) => c.args?.key)).toEqual(['pid:4102', 'pid:630', 'remote:mac-mini:pid:3']);
	});
});
