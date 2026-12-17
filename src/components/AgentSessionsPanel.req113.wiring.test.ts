/**
 * 要件113 ステージ1(手元の窓)の受け入れテスト — Agents のパネル(`AgentSessionsPanel.svelte`)の行の名前の出し方
 * (docs/requirements/req-113.md 起案時判断 (g)・契約7 / AC-113-5 の Agents のパネルの側。component プロジェクト・JSDOM)。
 * 純関数の契約は src/lib/agents/agent-panel.req113.acceptance.test.ts の冒頭。
 *
 * ## 実装への契約(test-writer 2026-12-14)
 * - 場所の欄 `.agents-row-place` は `agentPanelRowView(row).place`(= `agentPanelPlace(row.origin, row.name)`)。tmux のセッション名と
 *   エージェントの名前(`.agents-row-name`)が同じなら、行の中にその名前は 1 回だけ(名前の欄)。場所の欄は `tmux`
 *   (付いている Background の行は `tmux · Background`)。違うときは今のまま `tmux: <session>`
 *
 * ## 赤の源
 * 名前が同じ行で、場所の欄が `tmux: <session>` のまま(行の中に 2 回)。違う行の期待は今も緑。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string };

const NOW = 1_796_800_000_000;
const DOT = '·';

function row(key: string, over: Record<string, unknown>): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys031', session: 'coo' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis',
		session_id: null,
		pid: Number(key.split(':')[1]),
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

/** Vellis が `claude --name 'vellis-2'` で起動した Claude Code(tmux の名前と同じ)。 */
const SAME = row('pid:6001', { origin: { place: 'tmux', tty: 'ttys003', session: 'vellis-2' }, name: 'vellis-2', started_at_ms: NOW - 1_000 });
/** Background の名前から作った tmux のセッションで付いている Background(要件113 契約2・要件109)。 */
const SAME_BG = row('pid:6002', {
	origin: { place: 'tmux', tty: 'ttys012', session: 'nightly', background_id: '7c1d22aa', pane_pid: 51234 },
	name: 'nightly',
	started_at_ms: NOW - 2_000,
});
/** 手で起動した Claude Code(名前は会話から自動で付いた)。 */
const DIFF = row('pid:6003', {
	origin: { place: 'tmux', tty: 'ttys004', session: 'vellis-dev-loop' },
	name: '前回のループコマンド',
	started_at_ms: NOW - 3_000,
});

let rows: AnyRow[] = [];
const invoke = vi.fn(async (cmd: string) => {
	if (cmd === 'agent_panel_list') {
		return JSON.parse(
			JSON.stringify({
				rows,
				rootDisplay: '~/work/vellis',
				home: '/Users/someone',
				remote: false,
				tmuxAvailable: true,
				claudeFound: true,
				codexFound: true,
				failure: null,
				defaultName: 'vellis',
				worktrees: {},
			})
		);
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string) => invoke(cmd) }));

vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async () => () => {}),
	emit: vi.fn(async () => undefined),
}));

import AgentSessionsPanel from './AgentSessionsPanel.svelte';

const ROOT = 'file:///Users/someone/work/vellis';
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const rowEl = (key: string) => screen.getByTestId(`agents-row-${key}`);
const placeOf = (key: string) => text(rowEl(key).querySelector('.agents-row-place'));
const nameOf = (key: string) => text(rowEl(key).querySelector('.agents-row-name'));
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

async function drawn() {
	render(AgentSessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux: vi.fn(), onOpenAttach: vi.fn() } as never });
	await waitFor(() => expect(screen.getByTestId('agents-row-pid:6001')).toBeTruthy());
	await tick();
}

beforeEach(() => {
	rows = [SAME, SAME_BG, DIFF];
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
});

describe('AC-113-5 Agents のパネル: tmux の名前とエージェントの名前が同じなら 1 回だけ', () => {
	it('同じ: 名前の欄に 1 回、場所の欄は `tmux`', async () => {
		await drawn();
		expect(nameOf('pid:6001')).toBe('vellis-2');
		expect(placeOf('pid:6001')).toBe('tmux');
		expect(count(text(rowEl('pid:6001')), 'vellis-2'), text(rowEl('pid:6001'))).toBe(1);
	});

	it('同じ・付いている Background の行: 場所の欄は `tmux · Background`、名前は 1 回', async () => {
		await drawn();
		expect(nameOf('pid:6002')).toBe('nightly');
		expect(placeOf('pid:6002')).toBe(`tmux ${DOT} Background`);
		expect(count(text(rowEl('pid:6002')), 'nightly'), text(rowEl('pid:6002'))).toBe(1);
	});

	it('違う: 今のまま、名前の欄にエージェントの名前・場所の欄に `tmux: <session>`', async () => {
		await drawn();
		expect(nameOf('pid:6003')).toBe('前回のループコマンド');
		expect(placeOf('pid:6003')).toBe('tmux: vellis-dev-loop');
	});
});
