/**
 * 要件106 周回2(Web の側)の受け入れテスト — Agents の窓のページ `src/routes/agents/+page.svelte` を JSDOM に載せ、`agents_root_windows` の答え
 * (行の key と、押すと前に出る窓の名前の組)が説明の文言になること・Rust に渡すものが増えないことを振る舞いで見る
 * (docs/requirements/req-106.md 契約4 / AC-106-5、契約6 の 1・4 / AC-106-7 の Agents の窓の側。component プロジェクト・JSDOM)。
 * 部品だけの配線は ./AgentsWindowView.req106.wiring.test.ts、Rust の側(行き先と名前を決める所)は src-tauri/tests/acceptance_req106b.rs。
 * 要件103 のページのテスト(./AgentsWindowPage.req103.wiring.test.ts)は、承認済みの書き換え R3 で答えの作り物だけを組の一覧にした(聞く時・引数なしの確かめはそちら)。
 *
 * ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
 * - `invoke('agents_root_windows')`(引数なしのまま)の答えは `Array<{ key: string; name: string }>`(Rust の `RootWindowName` の一覧)。
 *   ページは答えの key を部品の `openRootKeys` に、答えそのものを部品の `rootWindowNames` に渡す(聞く時は要件103 のまま)
 * - 説明の名前は Rust の答えをそのまま使う(ページと部品は、行の cwd や root から窓の名前を作らない)
 * - Rust に渡すものは変えない: 押したら `agents_open_root({ key })`・説明は `agents_root_windows`(引数なし)。呼ぶ command の集合も変えない
 *
 * ## このテストの土台
 * ./AgentsWindowPage.req103.wiring.test.ts と同じ差し替え(`$lib/ipc`・`$lib/events`・`@tauri-apps/api/window`・`$lib/theme`)。部品・`$lib/agents/snapshot` は本物。
 *
 * ## 判断の記録(test-writer 2026-12-12 周回2)
 * - 名前がページの作ったものでないことを、一覧のどこにも無い名前を答えに入れて見る(契約4 の 3: 押したときと同じ関数= Rust が決め、食い違わせない)
 * - 答えが古い形(key の文字列の一覧)や欠けた形のときの文言は固定しない(Rust とページは同じ版で出る)
 *
 * ## 赤の源
 * 今のページは答えを key の文字列の一覧として `openRootKeys` に入れるので、組の一覧が来るとどの行も `Open … in Vellis` のままになり、
 * `Show <名前>` を見るテストが赤(載せること自体は通る)。
 * 最初から緑(変えない動きの守り)は 2 本: 「no window at all」「nothing but the row key goes to Rust」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

type Args = Record<string, unknown> | undefined;
type Handler = (event: { payload: unknown }) => void;
/** `agents_root_windows` の答えの 1 件(Rust の `RootWindowName`)。 */
type RootWindow = { key: string; name: string };

const calls: Array<{ cmd: string; args: Args }> = [];
let snapshotAnswer: AgentsSnapshot | null = null;
/** `agents_root_windows` の答えの作り物(各テストが入れ替える)。 */
let rootWindows: RootWindow[] = [];
/** `agents_open_root` が呼ばれたときに Rust の側で起きること(窓ができる・前に出る)の代わり。 */
let whenRootOpened: (key: unknown) => void = () => {};

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agents_snapshot') return snapshotAnswer;
	if (cmd === 'agents_root_windows') return rootWindows.map((entry) => ({ ...entry }));
	if (cmd === 'agents_open_root') {
		whenRootOpened(args?.key);
		return { action: 'focused' };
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

/**
 * リポジトリ product-vellis のカード(要件94 のまま)に: Vellis の組の行・外の worktree(`~/ffn/works/product-vellis-feature`)で動く tmux の行・
 * 中の worktree(`.claude/worktrees/inner`)で動く Background の行・リポジトリそのもので動く行。
 */
function listOfAgents(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [
				group(PV, 'product-vellis', [
					row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV),
					row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'feature' }, PV, { cwd: '~/ffn/works/product-vellis-feature/src' }),
					row('bg:nightly', { place: 'background', tty: null }, PV, { pid: null, cwd: '~/ffn/works/product-vellis/.claude/worktrees/inner' }),
					row('pid:4200', { place: 'app', name: 'iTerm', tty: 'ttys004' }, PV, { cwd: '~/ffn/works/product-vellis/src' }),
				]),
				group(NOTES, 'notes', [row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys005' }, NOTES)]),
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

/** product-vellis のカードの、Vellis の組でない行。 */
const CARD_ROWS = ['pid:4102', 'bg:nightly', 'pid:4200'] as const;
/** リポジトリの窓だけが開いているときの答え: カードの行はどれもリポジトリの名前。 */
const repositoryWindow = (): RootWindow[] => CARD_ROWS.map((key) => ({ key, name: 'product-vellis' }));

/** Agents の窓に許された command(要件94 AC-94-2 の集合 + 要件103 の 2 つ)。本要件では増やさない。 */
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
// AC-106-5 — 説明に、押すと前に出る窓の名前
// ---------------------------------------------------------------------------

describe('AC-106-5: the words name the window agents_root_windows answered', () => {
	it("a window of the worktree: Show <worktree folder name>; only the repository's window: Show <repository name>; no window: Open <repository name> in Vellis", async () => {
		rootWindows = [
			{ key: 'pid:4102', name: 'product-vellis-feature' },
			{ key: 'bg:nightly', name: 'inner' },
			{ key: 'pid:4200', name: 'product-vellis' },
		];
		await mountPage();
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis-feature'));
		expect(hint('bg:nightly'), 'a worktree inside the repository').toBe('Show inner');
		expect(hint('pid:4200'), 'a row of the repository itself').toBe('Show product-vellis');
		expect(hint('pid:630'), 'no window of its root').toBe('Open notes in Vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Open render-farm in Vellis');
		expect(hint('pid:999'), 'a row without a root has no such words').toBeNull();
		expect(screen.getByTestId('agent-open-terminal:1').getAttribute('title')).toBeNull();
		for (const call of of('agents_root_windows')) expect(call.args, 'agents_root_windows takes no argument').toBeUndefined();
	});

	it("only the repository's window is open: the rows of its worktrees say Show <repository name> too", async () => {
		rootWindows = repositoryWindow();
		await mountPage();
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis'));
		for (const key of CARD_ROWS) expect(hint(key), key).toBe('Show product-vellis');
		expect(hint('pid:630')).toBe('Open notes in Vellis');
	});

	it('no window at all: Open <repository name> in Vellis, also for the rows that run in a worktree', async () => {
		await mountPage();
		await waitFor(() => expect(of('agents_root_windows').length).toBeGreaterThanOrEqual(1));
		await settled();
		for (const key of CARD_ROWS) expect(hint(key), key).toBe('Open product-vellis in Vellis');
		expect(hint('pid:630')).toBe('Open notes in Vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Open render-farm in Vellis');
	});

	it('the name is the one Rust answered: the page makes none from the rows', async () => {
		// 一覧のどこにも無い名前(行の cwd・root・カードの名前のどれからも作れない)。
		rootWindows = [
			{ key: 'pid:4200', name: 'elsewhere-7f3a' },
			{ key: 'remote:mac-mini:pid:3', name: 'render-farm' },
		];
		await mountPage();
		await waitFor(() => expect(hint('pid:4200')).toBe('Show elsewhere-7f3a'));
		expect(hint('remote:mac-mini:pid:3')).toBe('Show render-farm');
		// 答えに無い行は、worktree で動いていても、リポジトリの名前で新しく開く
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
		expect(hint('bg:nightly')).toBe('Open product-vellis in Vellis');
	});

	it('the words follow the next answer: after a press, when the focus comes back, and when the list arrives', async () => {
		await mountPage();
		await waitFor(() => expect(of('agents_root_windows').length).toBeGreaterThanOrEqual(1));
		await settled();
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');

		// 押すと、リポジトリの窓が開く(worktree の窓は無い)。
		whenRootOpened = () => {
			rootWindows = repositoryWindow();
		};
		await fireEvent.click(rowEl('pid:4102'));
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis'));
		expect(of('agents_open_root').map((c) => c.args)).toEqual([{ key: 'pid:4102' }]);
		expect(hint('pid:4200')).toBe('Show product-vellis');

		// その間に worktree のフォルダの窓が開き、Agents の窓にフォーカスが戻る。
		rootWindows = [...repositoryWindow().filter((entry) => entry.key !== 'pid:4102'), { key: 'pid:4102', name: 'product-vellis-feature' }];
		focusAgentsWindow();
		await waitFor(() => expect(hint('pid:4102')).toBe('Show product-vellis-feature'));
		expect(hint('pid:4200')).toBe('Show product-vellis');
		expect(hint('bg:nightly')).toBe('Show product-vellis');

		// リポジトリの窓が閉じ、一覧がイベントで来る。
		rootWindows = [{ key: 'pid:4102', name: 'product-vellis-feature' }];
		emitSnapshot(listOfAgents());
		await waitFor(() => expect(hint('pid:4200')).toBe('Open product-vellis in Vellis'));
		expect(hint('pid:4102')).toBe('Show product-vellis-feature');
		expect(hint('bg:nightly')).toBe('Open product-vellis in Vellis');

		// worktree の窓も閉じた。
		rootWindows = [];
		focusAgentsWindow();
		await waitFor(() => expect(hint('pid:4102')).toBe('Open product-vellis in Vellis'));
	});
});

// ---------------------------------------------------------------------------
// AC-106-7 — Rust に渡すものは変えない
// ---------------------------------------------------------------------------

describe('AC-106-7: nothing but the row key goes to Rust, through the commands the Agents window already had', () => {
	it('through a whole round (mount, the list event, the focus, a press of every kind of row) the commands and what they are given stay those of 要件103', async () => {
		rootWindows = [
			{ key: 'pid:4102', name: 'product-vellis-feature' },
			{ key: 'bg:nightly', name: 'inner' },
			{ key: 'pid:4200', name: 'product-vellis' },
		];
		await mountPage();
		emitSnapshot(listOfAgents());
		focusAgentsWindow();
		await fireEvent.click(screen.getByTestId('agent-open-terminal:1'));
		const pressed = ['pid:4102', 'bg:nightly', 'pid:4200', 'pid:630', 'pid:999', 'remote:mac-mini:pid:3'];
		for (const key of pressed) await fireEvent.click(rowEl(key));
		await waitFor(() => expect(of('agents_open_root')).toHaveLength(5));
		await settled();

		const invoked = [...new Set(calls.map((c) => c.cmd))].sort();
		expect(invoked).toEqual(expect.arrayContaining(['agents_open_root', 'agents_root_windows', 'agents_mark_read', 'agents_focus_session', 'agents_snapshot']));
		for (const cmd of invoked) expect(AGENTS_WINDOW_COMMANDS.has(cmd), `${cmd} is a command the Agents window already had`).toBe(true);

		// 押して渡るのは key だけ(worktree で動く行も、リモートの行も)。root の無い行は既読だけ。
		for (const call of of('agents_open_root')) expect(Object.keys(call.args ?? {})).toEqual(['key']);
		expect(of('agents_open_root').map((c) => c.args?.key)).toEqual(['pid:4102', 'bg:nightly', 'pid:4200', 'pid:630', 'remote:mac-mini:pid:3']);
		expect(of('agents_mark_read').map((c) => c.args)).toEqual(pressed.map((key) => ({ key })));
		expect(of('agents_focus_session').map((c) => c.args)).toEqual([{ sessionId: 1 }]);
		// 説明を聞くときは何も渡さない。
		expect(of('agents_root_windows').length).toBeGreaterThanOrEqual(1);
		for (const call of of('agents_root_windows')) expect(call.args, 'agents_root_windows takes no argument').toBeUndefined();
		// 窓の名前・worktree のフォルダ・パス・root は、どの command にも渡さない。
		const sent = JSON.stringify(calls.map((c) => c.args ?? null));
		for (const needle of ['product-vellis', 'inner', 'worktree', 'file://', 'ssh://', '/Users/me', '/home/me', '~/', 'render-farm', 'notes']) {
			expect(sent, `nothing sent to Rust contains ${needle}`).not.toContain(needle);
		}
	});
});
