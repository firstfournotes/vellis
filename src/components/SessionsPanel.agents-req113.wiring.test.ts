/**
 * 要件111 第2周a で AgentSessionsPanel.req113.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約2・契約4・2026-12-15 の要件113 からの申し送り= AC-113-5 を
 * Sessions のパネルにも当てる):
 * - 3 件とも、エージェントの自分の行(`agents-row-<key>` の名前の欄 `.agents-row-name` と場所の欄 `.agents-row-place`)で確かめていたのを、
 *   tmux_list の行に agents を結んだ形(エージェントはそのセッションの tmux の行 `tmux-row-<id>` に入る)にし、
 *   tmux の名前 `.tmux-row-name` とエージェントの名前 `.session-agent-name` で確かめる形にした
 * - 場所の欄の期待(`tmux`・`tmux · Background`・`tmux: <session>`)は、tmux の行に場所の欄が無い(契約4)ので「場所の欄が無い」に替えた
 * - 名前を 1 回だけ出す(同じとき)・違えばエージェントの名前を添える、は同じ
 * 不変(移す)で直したのは: import 先・invoke の偽物に tmux_list の答えを足したこと・`$lib/events` のモック。
 *
 * --- 以下は移す前の頭のコメント(要件113 ステージ1) ---
 *
 * 要件113 ステージ1(手元の窓)の受け入れテスト — Agents のパネル(`AgentSessionsPanel.svelte`)の行の名前の出し方
 * (docs/requirements/req-113.md 起案時判断 (g)・契約7 / AC-113-5 の Agents のパネルの側。component プロジェクト・JSDOM)。
 * 純関数の契約は src/lib/agents/agent-panel.req113.acceptance.test.ts の冒頭。
 *
 * ## 実装への契約(test-writer 2026-12-14)
 * - 場所の欄 `.agents-row-place` は `agentPanelRowView(row).place`(= `agentPanelPlace(row.origin, row.name)`)。tmux のセッション名と
 *   エージェントの名前(`.agents-row-name`)が同じなら、行の中にその名前は 1 回だけ(名前の欄)。場所の欄は `tmux`
 *   (付いている Background の行は `tmux · Background`)。違うときは今のまま `tmux: <session>`
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string };
type TmuxRow = {
	id: string;
	name: string;
	title: string | null;
	folder: string;
	opened: 'here' | 'elsewhere' | 'none';
	activity: number;
	age: string;
	path?: string;
	agents?: AnyRow[];
};

const NOW = 1_796_800_000_000;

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

/** tmux_list の 1 行(Rust がペインのエージェントを agents に結んだ形。要件111 で足した道具)。 */
function tmuxRow(id: string, name: string, agents: AnyRow[], activity: number): TmuxRow {
	return { id, name, title: 'zsh', folder: '.', opened: 'none', activity, age: '1 min ago', path: '/Users/someone/work/vellis', agents };
}

let rows: AnyRow[] = [];
let tmuxRows: TmuxRow[] = [];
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
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify({ available: true, remote: false, defaultName: 'vellis', rows: tmuxRows }));
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string) => invoke(cmd) }));

vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async () => () => {}),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';

const ROOT = 'file:///Users/someone/work/vellis';
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const tmuxRowEl = (id: string) => screen.getByTestId(`tmux-row-${id}`);
const tmuxNameOf = (id: string) => text(tmuxRowEl(id).querySelector('.tmux-row-name'));
const agentNameEl = (id: string) => tmuxRowEl(id).querySelector('.session-agent-name');
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

async function drawn() {
	render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux: vi.fn(), onOpenAttach: vi.fn(), onCreate: vi.fn() } as never });
	await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
	await tick();
}

beforeEach(() => {
	rows = [SAME, SAME_BG, DIFF];
	// 要件111 で足した道具: 3 つのエージェントは、それぞれのペインの tmux のセッションの行に結ばれている(Rust の tmux_list の形)。
	tmuxRows = [
		tmuxRow('$2', 'vellis-2', [SAME], (NOW - 1_000) / 1000),
		tmuxRow('$3', 'nightly', [SAME_BG], (NOW - 2_000) / 1000),
		tmuxRow('$4', 'vellis-dev-loop', [DIFF], (NOW - 3_000) / 1000),
	];
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
});

describe('AC-113-5 Sessions のパネル: tmux の名前とエージェントの名前が同じなら 1 回だけ', () => {
	// 要件111 で改めた(根拠= req-111.md 契約2・契約4・要件113 からの申し送り)。前: エージェントの行(agents-row-pid:6001)で、名前の欄 vellis-2・
	// 場所の欄 `tmux`・行の中に vellis-2 が 1 回。後: tmux の行(tmux-row-$2)で、名前 vellis-2・エージェントの名前は添えない・場所の欄は無い・行の中に vellis-2 が 1 回。
	it('同じ: tmux の行の名前に 1 回、エージェントの名前は添えない・場所の欄は無い', async () => {
		await drawn();
		expect(screen.queryByTestId('agents-row-pid:6001'), 'the agent is in its tmux row').toBeNull();
		expect(tmuxNameOf('$2')).toBe('vellis-2');
		expect(agentNameEl('$2'), 'the same name is not added again').toBeNull();
		expect(tmuxRowEl('$2').querySelector('.agents-row-place'), 'a tmux row has no place cell').toBeNull();
		expect(count(text(tmuxRowEl('$2')), 'vellis-2'), text(tmuxRowEl('$2'))).toBe(1);
	});

	// 要件111 で改めた(根拠= req-111.md 契約2 の 2・契約4・要件113 からの申し送り)。前: エージェントの行(agents-row-pid:6002)で、名前の欄 nightly・
	// 場所の欄 `tmux · Background`・行の中に nightly が 1 回。後: tmux の行(tmux-row-$3)で、名前 nightly・エージェントの名前は添えない・場所の欄は無い・nightly が 1 回。
	it('同じ・付いている Background: tmux の行の名前に 1 回、エージェントの名前は添えない・場所の欄は無い', async () => {
		await drawn();
		expect(screen.queryByTestId('agents-row-pid:6002'), 'the agent is in its tmux row').toBeNull();
		expect(tmuxNameOf('$3')).toBe('nightly');
		expect(agentNameEl('$3'), 'the same name is not added again').toBeNull();
		expect(tmuxRowEl('$3').querySelector('.agents-row-place'), 'a tmux row has no place cell').toBeNull();
		expect(count(text(tmuxRowEl('$3')), 'nightly'), text(tmuxRowEl('$3'))).toBe(1);
	});

	// 要件111 で改めた(根拠= req-111.md 契約4・要件113 からの申し送り)。前: エージェントの行(agents-row-pid:6003)で、名前の欄にエージェントの名前・
	// 場所の欄に `tmux: vellis-dev-loop`。後: tmux の行(tmux-row-$4)で、名前 vellis-dev-loop に、エージェントの名前 前回のループコマンド を添える・場所の欄は無い。
	it('違う: tmux の行の名前にエージェントの名前を添える(場所の欄は無い)', async () => {
		await drawn();
		expect(screen.queryByTestId('agents-row-pid:6003'), 'the agent is in its tmux row').toBeNull();
		expect(tmuxNameOf('$4')).toBe('vellis-dev-loop');
		expect(text(agentNameEl('$4'))).toBe('前回のループコマンド');
		expect(tmuxRowEl('$4').querySelector('.agents-row-place'), 'a tmux row has no place cell').toBeNull();
	});
});
