/**
 * 要件113 ステージ1(手元の窓)の受け入れテスト — Agents の窓(`AgentsWindowView.svelte`)の行の名前の出し方
 * (docs/requirements/req-113.md 起案時判断 (g)・契約7 / AC-113-5 の Agents の窓の側。component プロジェクト・JSDOM)。
 * 純関数の契約は src/lib/agents/agent-panel.req113.acceptance.test.ts の冒頭。
 *
 * ## 実装への契約(test-writer 2026-12-14)
 * - 場所の欄 `agent-place-<key>` は `rowPlaceText(row.origin, row.name)`。tmux のセッション名とエージェントの名前(`agent-name-<key>`)が
 *   同じなら、行の中にその名前は 1 回だけ(名前の欄)。違うときは今のまま 2 つとも出る(名前の欄にエージェントの名前・場所の欄に tmux の名前)
 *
 * ## 赤の源
 * 名前が同じ行で、場所の欄にもセッション名が出る(行の中に 2 回)。違う行の期待は今も緑。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RootGroup, RowRoot } from '$lib/agents/snapshot';

const NOW = 1_796_800_000_000;
const DOT = '·';

function row(key: string, origin: Origin, name: string, root: RowRoot): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: root.display_path,
		session_id: null,
		pid: Number(key.split(':')[1]),
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root,
	} as AgentRow;
}

const PV: RowRoot = { path: '/Users/me/ffn/works/product-vellis', display_path: '~/ffn/works/product-vellis' };

/** Vellis が `claude --name 'vellis-2'` で起動した Claude Code(tmux の名前と同じ)。 */
const SAME = row('pid:6001', { place: 'tmux', tty: 'ttys003', session: 'vellis-2' }, 'vellis-2', PV);
/** Background の名前から作った tmux のセッションで付いている Background(要件113 契約2・要件109)。 */
const SAME_BG = row(
	'pid:6002',
	{ place: 'tmux', tty: 'ttys012', session: 'nightly', background_id: '7c1d22aa', pane_pid: 51234 } as Origin,
	'nightly',
	PV
);
/** 手で起動した Claude Code(名前は会話から自動で付いた)。 */
const DIFF = row('pid:6003', { place: 'tmux', tty: 'ttys004', session: 'vellis-dev-loop' }, '前回のループコマンド', PV);

function snapshot(): AgentsSnapshot {
	const rows = [SAME, SAME_BG, DIFF];
	const group: RootGroup = { path: PV.path, display_path: PV.display_path, name: 'product-vellis', parent_hint: null, waiting: 0, rows };
	const places: PlaceGroup[] = [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }];
	const machine: MachineGroup = { name: 'This Mac', places, remote: null, roots: [group] };
	return {
		machines: [machine],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView() {
	return render(AgentsWindowView, {
		props: {
			snapshot: snapshot(),
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop: vi.fn(),
			onFocusSession: vi.fn(),
			onMarkRead: vi.fn(),
			onOpenRoot: vi.fn(),
			sshHosts: null,
			onLoadSshHosts: vi.fn(),
			onSetRemoteHosts: vi.fn(),
		} as never,
	});
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const rowText = (key: string) => text(screen.getByTestId(`agent-row-${key}`));
const placeOf = (key: string) => text(screen.getByTestId(`agent-place-${key}`));
const nameOf = (key: string) => text(screen.getByTestId(`agent-name-${key}`));
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-113-5 Agents の窓: tmux の名前とエージェントの名前が同じなら 1 回だけ', () => {
	it('同じ: 名前の欄に 1 回、場所の欄には出さない', () => {
		renderView();
		expect(nameOf('pid:6001')).toBe('vellis-2');
		expect(placeOf('pid:6001')).toBe(`tmux ${DOT} ttys003`);
		expect(count(rowText('pid:6001'), 'vellis-2'), rowText('pid:6001')).toBe(1);
	});

	it('同じ・付いている Background の行: 名前は 1 回、` · Background` は残る', () => {
		renderView();
		expect(nameOf('pid:6002')).toBe('nightly');
		expect(placeOf('pid:6002')).toBe(`tmux ${DOT} Background ${DOT} ttys012`);
		expect(count(rowText('pid:6002'), 'nightly'), rowText('pid:6002')).toBe(1);
	});

	it('違う: 今のまま、エージェントの名前と tmux の名前の 2 つとも出る', () => {
		renderView();
		expect(nameOf('pid:6003')).toBe('前回のループコマンド');
		expect(placeOf('pid:6003')).toBe(`tmux ${DOT} vellis-dev-loop ${DOT} ttys004`);
		expect(rowText('pid:6003')).toContain('前回のループコマンド');
		expect(rowText('pid:6003')).toContain('vellis-dev-loop');
	});
});
