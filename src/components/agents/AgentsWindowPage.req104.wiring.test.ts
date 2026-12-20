/**
 * 要件104 ステージ1 周回2 の受け入れテスト — Agents の窓のページ `src/routes/agents/+page.svelte` が、帯の棒のために Rust の何をいつ呼ぶか
 * (docs/requirements/req-104.md 契約3 の 2・7・追補a の A3・(h)。AC-104-3 の TS の側・AC-104-10。component プロジェクト・JSDOM)。
 * 部品だけの帯は ./AgentsWindowView.req104.wiring.test.ts。Rust の側(`/cost` を呼ぶか決める・窓を開く)は src-tauri/tests/acceptance_req104*.rs。
 *
 * ## 実装への約束(test-writer 2026-12-13 周回2 が決めた形)
 * - 窓を出した時(mount)と、隠れたあとに出た時(フォーカスが戻った時)に `invoke('usage_limits', { trigger: 'agents_shown' })`。
 *   前に取ってから 5 分たったかは Rust が決める(ページは毎回聞いてよい)。答えを部品の `limits` に渡す
 * - 帯の `Refresh` → `invoke('usage_limits', { trigger: 'refresh' })`。答えを待つ間は Refresh を灰色(部品の `limitsFetching`)
 * - 帯の棒を押す → `invoke('agents_open_usage')`(引数なし)。押すたびに呼ぶ(出ていれば前に出すのは Rust)
 * - 時間がたつだけでは trigger のある `usage_limits` を呼ばない(`trigger: null` の控えの読みはしてもよい)。`limits_shown` は Usage の窓だけ
 * - 失敗(reject)・答えの形が違う(undefined など)は握り、一覧はそのまま
 * - 呼ぶ command は Agents の窓に許されたもの(Rust の AGENTS_WINDOW_COMMANDS = 要件94・103 の集合 + `agents_open_usage`・`usage_limits`)
 *
 * ## このテストの土台
 * ./AgentsWindowPage.req103.wiring.test.ts と同じ差し替え(`$lib/ipc`・`$lib/events`・`@tauri-apps/api/window`・`$lib/theme`)。
 *
 * ## 赤の源
 * 今のページは `usage_limits`・`agents_open_usage` を呼ばず、部品に `limits` を渡さないので赤(載せること自体は通る)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { AgentRow, AgentsSnapshot } from '$lib/agents/snapshot';
import type { UsageLimits } from '$lib/agents/usage-bars';

type Args = Record<string, unknown> | undefined;
type Handler = (event: { payload: unknown }) => void;

const calls: Array<{ cmd: string; args: Args }> = [];
const failing = new Set<string>();
let snapshotAnswer: AgentsSnapshot | null = null;
let limitsAnswer: unknown = null;
/** 次の `usage_limits` の答えを止めておく(Refresh が灰色になるのを見るため)。 */
let holdLimits: Promise<void> | null = null;

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (failing.has(cmd)) throw new Error(`${cmd} failed`);
	if (cmd === 'agents_snapshot') return snapshotAnswer;
	if (cmd === 'agents_root_windows') return [];
	if (cmd === 'usage_limits') {
		if (holdLimits) await holdLimits;
		return limitsAnswer;
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const eventHandlers = new Map<string, Handler[]>();
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		eventHandlers.set(event, [...(eventHandlers.get(event) ?? []), handler]);
		return () => eventHandlers.set(event, (eventHandlers.get(event) ?? []).filter((h) => h !== handler));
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

vi.mock('$lib/theme', () => ({
	applyTheme: vi.fn(),
	registerThemeChangedListener: vi.fn(async () => () => {}),
}));

import AgentsPage from '../../routes/agents/+page.svelte';

const MIN = 60_000;
const NOW = Date.now();

function row(key: string): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys024', session: 'vellis-2' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: '~/w/notes',
		session_id: null,
		pid: 4102,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/Users/me/w/notes', display_path: '~/w/notes' },
	} as AgentRow;
}

function listOfAgents(): AgentsSnapshot {
	const rows = [row('pid:4102')];
	return {
		machines: [
			{
				name: 'This Mac',
				places: [{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows }],
				remote: null,
				roots: [{ path: '/Users/me/w/notes', display_path: '~/w/notes', name: 'notes', parent_hint: null, waiting: 0, rows }],
			},
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

/** `usage_limits` の答え: `/cost` の 2 本(リセットの文は読めない形。読めなくても棒の名前と % は出る)。 */
function limitsOf(all: number, fableUsed: number): UsageLimits {
	const resets = 'in 4 days';
	return {
		seven_day: null,
		cost: {
			limits: [
				{ name: 'Current week (all models)', used_percentage: all, resets },
				{ name: 'Current week (Fable)', used_percentage: fableUsed, resets },
			],
			full_text: `Current week (all models): ${all}% used · resets ${resets}\nCurrent week (Fable): ${fableUsed}% used · resets ${resets}`,
			fetched_at_ms: NOW - MIN,
			failure: null,
			fetching: false,
		},
	};
}

/** Rust の AGENTS_WINDOW_COMMANDS(src-tauri/src/commands/gate.rs)と同じ集合。 */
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
	'agents_open_usage',
	'usage_limits',
]);

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const triggered = () => of('usage_limits').filter((c) => c.args?.trigger != null);
// 要件117 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-117.md 契約4・11・AC-117-1): 帯の % は組の `usage-pair-percent` の `NN%` だけ
// (前は UsageBarList の `usage-bar-used` の `NN% used`・`NN% of Fable limit`)。どの答えの数が描かれるかの期待は同じ。
const usedWords = () => Array.from(document.querySelectorAll('[data-testid="usage-pair-percent"]')).map((e) => e.textContent?.replace(/\s+/g, ' ').trim());

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mountPage() {
	const utils = render(AgentsPage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(screen.getByTestId('agent-row-pid:4102')).toBeTruthy());
	await settled();
	return utils;
}

function focusAgentsWindow(on = true) {
	expect(focusHandlers.length, 'the page watches the focus of its window').toBeGreaterThan(0);
	for (const handler of [...focusHandlers]) handler({ payload: on });
}

beforeEach(() => {
	calls.length = 0;
	failing.clear();
	invoke.mockClear();
	eventHandlers.clear();
	focusHandlers.length = 0;
	snapshotAnswer = listOfAgents();
	limitsAnswer = limitsOf(67, 18);
	holdLimits = null;
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
});

describe('AC-104-3 (TS): when the Agents window asks for the limits', () => {
	it('shown (mount): usage_limits with trigger agents_shown, and its answer becomes the bars', async () => {
		await mountPage();
		await waitFor(() => expect(triggered().length).toBeGreaterThanOrEqual(1));
		expect(triggered().map((c) => c.args)).toEqual([{ trigger: 'agents_shown' }]);
		await waitFor(() => expect(usedWords()).toEqual(['67%', '18%']));
	});

	it('shown again (the focus comes back): agents_shown once more (Rust decides whether 5 minutes have passed); a lost focus asks nothing', async () => {
		await mountPage();
		await waitFor(() => expect(triggered()).toHaveLength(1));
		focusAgentsWindow(false);
		await settled();
		expect(triggered()).toHaveLength(1);
		limitsAnswer = limitsOf(70, 20);
		focusAgentsWindow(true);
		await waitFor(() => expect(triggered()).toHaveLength(2));
		expect(triggered()[1]!.args).toEqual({ trigger: 'agents_shown' });
		await waitFor(() => expect(usedWords()).toEqual(['70%', '20%']));
	});

	it('Refresh: usage_limits with trigger refresh; grey until it answers; the new answer is drawn', async () => {
		await mountPage();
		await waitFor(() => expect(usedWords()).toEqual(['67%', '18%']));
		let release: () => void = () => {};
		holdLimits = new Promise<void>((resolve) => (release = resolve));
		limitsAnswer = limitsOf(72, 19);
		const refresh = screen.getByTestId('usage-refresh') as HTMLButtonElement;
		expect(refresh.disabled).toBe(false);
		await fireEvent.click(refresh);
		await waitFor(() => expect(triggered().at(-1)?.args).toEqual({ trigger: 'refresh' }));
		await waitFor(() => expect((screen.getByTestId('usage-refresh') as HTMLButtonElement).disabled).toBe(true));
		holdLimits = null;
		release();
		await waitFor(() => expect((screen.getByTestId('usage-refresh') as HTMLButtonElement).disabled).toBe(false));
		await waitFor(() => expect(usedWords()).toEqual(['72%', '19%']));
		expect(of('agents_open_usage')).toHaveLength(0);
	});

	it('time passing alone asks for no /cost run (no trigger), and the Agents window never says limits_shown', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		await mountPage();
		await waitFor(() => expect(triggered()).toHaveLength(1));
		for (let i = 0; i < 6; i++) {
			vi.advanceTimersByTime(10 * MIN);
			await settled();
		}
		expect(triggered().map((c) => c.args)).toEqual([{ trigger: 'agents_shown' }]);
		expect(of('usage_limits').some((c) => c.args?.trigger === 'limits_shown')).toBe(false);
	});

	it('a failing usage_limits or an answer of another shape is swallowed: the list stays, no bar is made up', async () => {
		failing.add('usage_limits');
		await mountPage();
		await waitFor(() => expect(of('usage_limits').length).toBeGreaterThanOrEqual(1));
		await settled();
		expect(screen.getByTestId('agent-row-pid:4102')).toBeTruthy();
		expect(usedWords()).toEqual([]);
		cleanup();
		failing.clear();
		limitsAnswer = undefined;
		await mountPage();
		await settled();
		expect(screen.getByTestId('agent-row-pid:4102')).toBeTruthy();
		expect(usedWords()).toEqual([]);
	});
});

describe('AC-104-10 (TS): pressing the bars asks Rust for the Usage window', () => {
	it('every press invokes agents_open_usage with no argument (a second press brings it forward in Rust)', async () => {
		await mountPage();
		await waitFor(() => expect(usedWords()).toHaveLength(2));
		await fireEvent.click(screen.getByTestId('usage-bars'));
		await fireEvent.click(screen.getByTestId('usage-bars'));
		await waitFor(() => expect(of('agents_open_usage')).toHaveLength(2));
		for (const call of of('agents_open_usage')) expect(call.args ?? {}, 'agents_open_usage takes no argument').toEqual({});
		// pressing the bars runs no /cost: only Refresh and showing the window do
		expect(triggered().map((c) => c.args)).toEqual([{ trigger: 'agents_shown' }]);
	});

	it('a failing agents_open_usage is swallowed and the next press still reaches Rust', async () => {
		failing.add('agents_open_usage');
		await mountPage();
		await waitFor(() => expect(usedWords()).toHaveLength(2));
		await fireEvent.click(screen.getByTestId('usage-bars'));
		await waitFor(() => expect(of('agents_open_usage')).toHaveLength(1));
		failing.clear();
		await fireEvent.click(screen.getByTestId('usage-bars'));
		await waitFor(() => expect(of('agents_open_usage')).toHaveLength(2));
		expect(screen.getByTestId('agent-row-pid:4102')).toBeTruthy();
	});

	it('through a whole round the Agents window invokes only its own commands, and uses both new ones', async () => {
		await mountPage();
		await waitFor(() => expect(usedWords()).toHaveLength(2));
		focusAgentsWindow(true);
		await fireEvent.click(screen.getByTestId('usage-refresh'));
		await fireEvent.click(screen.getByTestId('usage-bars'));
		await waitFor(() => expect(of('agents_open_usage')).toHaveLength(1));
		await settled();
		const invoked = [...new Set(calls.map((c) => c.cmd))].sort();
		expect(invoked).toEqual(expect.arrayContaining(['agents_snapshot', 'usage_limits', 'agents_open_usage']));
		for (const cmd of invoked) expect(AGENTS_WINDOW_COMMANDS.has(cmd), `${cmd} is a command of the Agents window`).toBe(true);
		expect(invoked, 'usage_report belongs to the Usage window').not.toContain('usage_report');
		for (const c of of('usage_limits')) for (const key of Object.keys(c.args ?? {})) expect(key, 'usage_limits takes the trigger only').toBe('trigger');
	});
});
