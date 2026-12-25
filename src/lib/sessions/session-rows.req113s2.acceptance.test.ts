/**
 * 要件113 ステージ2(docs/requirements/req-113.md 契約8・AC-113-7、req-116.md (g)、req-111.md 契約19)の純関数の側 — ssh の root の窓の
 * Sessions のパネルの右クリックの Rename Session… と、名前の出し方(契約7)。test-writer 2026-12-23。
 *
 * ## 契約(`$lib/sessions/session-rows`。形は変えない)
 * - `sessionRowMenuItems(row, { remote: true })` の tmux の行の Rename Session… は押せる(理由なし)。手元と同じ項目になる
 * - エージェントの行(子の行・tmux の外の行)は今のまま `agentRowMenuItems(agent, { remote: true })`= Rename Session… は灰色
 *   (`RENAME_SESSION_REMOTE_UNAVAILABLE`)。Agents のパネル・Agents の窓のリモートの行の改名は、この要件に含めない(依頼の決定 C)
 * - 名前の出し方(契約7・AC-113-5 と同じ)は手元とリモートで分けない: tmux の名前とエージェントの名前が同じなら添えない・違えば添える
 *
 * ## 赤の見込み
 * 1 つ目の describe の「押せる」が赤(今は灰色)。ほかは今の振る舞いの見張りで緑。
 */
import { describe, expect, it } from 'vitest';
import { buildSessionRows, sessionRowMenuItems, type SessionRow } from './session-rows';
import type { TmuxSessionRow } from '$lib/tmux-panel';
import type { AgentRow, Origin } from '$lib/agents/snapshot';
import { agentRowMenuItems } from '$lib/agents/agent-row-menu';
import { RENAME_SESSION_REMOTE_UNAVAILABLE } from '$lib/agents/agent-rename';

/** A row of the machine `mini` (its keys start with `remote:mini:`). */
function agent(key: string, name: string, origin: Origin, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key: `remote:mini:${key}`,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
		cwd: '/srv/u/vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: 1_000_000,
		changed_at_ms: 1_000_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over
	};
}

const inTmux = (session: string): Origin => ({ place: 'tmux', tty: 'pts/3', session });

function tmux(id: string, name: string, agents: AgentRow[] = []): TmuxSessionRow {
	return { id, name, title: 'zsh', folder: '.', opened: 'none', activity: 1_000, age: '3 min ago', path: '/srv/u/vellis', agents };
}

function rowsOf(tmuxRows: TmuxSessionRow[], agentRows: AgentRow[] = []): SessionRow[] {
	return buildSessionRows({ tmuxRows, agentRows, rootDisplay: '/srv/u/vellis' });
}

describe('AC-113-7: an ssh root window — Rename Session… of a tmux session’s row', () => {
	const pair = [agent('pid:1', 'a', inTmux('pair')), agent('pid:2', 'b', inTmux('pair'), { pid: 4102 })];
	it.each([
		['a Terminal session', tmux('$1', 'plain')],
		['a session with one agent', tmux('$2', 'solo', [agent('pid:3', 'solo', inTmux('solo'))])],
		['a session with two agents', tmux('$3', 'pair', pair)]
	])('%s: can be chosen, as on this Mac', (_label, row) => {
		const [only] = rowsOf([row]);
		const items = sessionRowMenuItems(only, { remote: true });
		expect(items.find((i) => i.action === 'rename')).toEqual({ action: 'rename', label: 'Rename Session…', enabled: true, reason: null });
		expect(items).toEqual(sessionRowMenuItems(only));
	});

	it('an agent’s row (a child row, or one outside tmux) stays greyed', () => {
		const background = agent('bg:7', 'nightly', { place: 'background', tty: null, outside_tmux: true } as Origin, { pid: null });
		const [session] = rowsOf([tmux('$3', 'pair', pair)]);
		for (const child of session.children) {
			const rename = agentRowMenuItems(child.agent, { remote: true }).find((i) => i.action === 'rename');
			expect(rename, child.agent.key).toMatchObject({ enabled: false, reason: RENAME_SESSION_REMOTE_UNAVAILABLE });
		}
		const [outside] = rowsOf([], [background]);
		expect(sessionRowMenuItems(outside, { remote: true })).toEqual(agentRowMenuItems(background, { remote: true }));
		expect(sessionRowMenuItems(outside, { remote: true }).find((i) => i.action === 'rename')).toMatchObject({ enabled: false });
	});
});

describe('AC-113-7 (AC-113-5 on a machine): the two names of a row', () => {
	it('the same name once; a different one is added; a Terminal has none', () => {
		const rows = rowsOf([
			tmux('$1', 'vellis-2', [agent('pid:1', 'vellis-2', inTmux('vellis-2'))]),
			tmux('$2', 'nightly', [agent('pid:2', 'nightly', { ...inTmux('nightly'), background_id: '7c1d22aa', pane_pid: 51234 } as Origin)]),
			tmux('$3', 'dev-loop', [agent('pid:3', '前回のループコマンド', inTmux('dev-loop'))]),
			tmux('$4', 'plain')
		]);
		const names = Object.fromEntries(rows.map((r) => [r.key, [r.name, r.agentName]]));
		expect(names).toEqual({
			'tmux:$1': ['vellis-2', null],
			'tmux:$2': ['nightly', null],
			'tmux:$3': ['dev-loop', '前回のループコマンド'],
			'tmux:$4': ['plain', null]
		});
	});
});
