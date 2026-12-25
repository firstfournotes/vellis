/**
 * 要件111(tmux のパネルと Agents のパネルを 1 つの Sessions のパネルにまとめ、セッションを Claude Code・Codex・Terminal の種類で扱う)
 * ステージ1(手元の窓)周回1 の受け入れテスト — Sessions のパネルの行を作る純関数(unit プロジェクト)。
 * 正本= docs/requirements/req-111.md 契約2〜6・14・追補a 2 / AC-111-2・3・4・5(純関数の部分)・12(項目)・17。
 * Rust の側(tmux の行にエージェントの行を結ぶ・行の `path`・`tmux_new_session` の folder・Show All)は src-tauri/tests/acceptance_req111.rs。
 * 部品・ページ・メニュー・見出し・Dashboard は周回2。
 *
 * ## 実装への契約(test-writer 2026-12-18 周回1。implementer はこれに従う)
 * `src/lib/tmux-panel.ts` の `TmuxSessionRow` に 2 つ足す(どちらも任意の欄にする。今の 12 のテストの値を書き換えずに済むように):
 * ```ts
 * path?: string;          // 前面のペインの今のフォルダ(絶対パス。ペインが無ければセッションのフォルダ)。Copy Folder Path に使う
 * agents?: AgentRow[];    // このセッションのペインで動くエージェントの行(Rust が結ぶ。無ければキーごと無い)
 * ```
 * 新しいファイル `src/lib/sessions/session-rows.ts`:
 * ```ts
 * export type SessionKind = 'claude' | 'codex' | 'terminal';
 * export const SESSION_KIND_LABELS: Record<SessionKind, string>;   // { claude: 'Claude Code', codex: 'Codex', terminal: 'Terminal' }
 * export const SESSION_KIND_MARKS: Record<SessionKind, string>;    // 種類の印(空でない・3 つとも違う。色だけに頼らない=契約4)
 * export const AGENT_VIEW_MARK = 'agent view';                    // 追補a 2
 * export const SESSIONS_EMPTY_MESSAGE = 'No sessions in this folder.'; // 契約6
 *
 * // 契約3 の 1: ペインのエージェントの行から種類を決める。状態の無い行(`status.kind === 'no_state'`= 付いている先が分からない
 * // agent view)は数えない。数える行が無ければ 'terminal'。あれば agentPanelRank(→ 始めた時刻の新しい順)で先に来る行の種類
 * // (kind が 'codex' なら 'codex'、ほかは 'claude')。
 * export function sessionKindOf(agents: readonly AgentRow[]): SessionKind;
 *
 * export interface SessionChild {          // 子の行(契約2 の 3。エージェント 1 つ)
 *   key: string;                           // そのエージェントの行の key
 *   agent: AgentRow;
 *   kind: 'claude' | 'codex';
 *   name: string;                          // agentPanelName(agent)
 *   status: RowStatus;
 *   display: StatusDisplay;
 *   subagents: string | null;              // subagentLabel(agent.active_children)(要件122 契約5・7。前は children.length)
 * }
 * export interface SessionRow {
 *   type: 'tmux' | 'agent';                // tmux のセッションの行 / tmux の外のエージェントのセッションの行
 *   key: string;                           // tmux: `tmux:<セッションの id>`(例 `tmux:$3`)・agent: エージェントの行の key
 *   kind: SessionKind;
 *   kindLabel: string;                     // SESSION_KIND_LABELS[kind]
 *   name: string;                          // tmux: セッション名・agent: agentPanelName(agent)
 *   agentName: string | null;              // tmux の行の先のエージェントの名前。セッション名と同じなら null(AC-113-5: 1 回だけ)。エージェントが無ければ null
 *   status: RowStatus | null;              // エージェントの行と、エージェントのいる tmux の行(先の子の状態)だけ。Terminal は null
 *   display: StatusDisplay | null;         // status と同じ条件
 *   waiting: boolean;                      // status が待ち(agentPanelRank が 0)
 *   title: string | null;                  // Terminal の tmux の行だけ: ペインの題(tmux.title)。ほかは null
 *   folder: string;                        // tmux: tmux.folder・agent: agentPanelFolderView(cwd, rootDisplay, worktrees[key]).text
 *   worktree: boolean;                     // agent: agentPanelFolderView(...).worktree・tmux: false
 *   opened: TmuxOpened | null;             // tmux: tmux.opened・agent: null
 *   place: string | null;                  // agent: agentPanelPlace(origin, agent.name)・tmux: null(場所の欄は tmux の外の行だけ=契約4)
 *   outsideTmux: boolean;                  // agent: isOutsideTmux(origin)・tmux: false
 *   agentView: boolean;                    // tmux の行で、数えるエージェントが無く、状態の無い agent view の行だけがある(追補a 2)
 *   subagents: string | null;              // 先のエージェントの subagentLabel(active_children)。無ければ null
 *   children: SessionChild[];              // 数えるエージェントが 2 つ以上の tmux の行だけ: 全部を agentPanelRank の順で。ほかは []
 *   lastActivityMs: number;                // tmux: tmux.activity * 1000・agent: started_at_ms(無ければ 0)=契約5
 *   tmux: TmuxSessionRow | null;           // tmux の行の元
 *   agent: AgentRow | null;                // agent: その行・tmux: 先のエージェントの行(無ければ null)
 * }
 * export interface SessionRowsInput {
 *   tmuxRows: readonly TmuxSessionRow[];   // tmux_list の行(Rust が agents を結んだもの)
 *   agentRows: readonly AgentRow[];        // agent_panel_list の行
 *   rootDisplay: string;                   // agent_panel_list の rootDisplay
 *   worktrees?: Record<string, string>;    // agent_panel_list の worktrees
 * }
 * // 契約2・6: tmux の行は 1 つずつ。エージェントの行は、どれかの tmux の行の agents に同じ key があればそこに入り(1 行にしない)、
 * // ほかは 1 つで 1 行(範囲は 2 つの一覧の和)。sortSessionRows の順で返す。入れたものは書き換えない。控え(localStorage)に書かない
 * export function buildSessionRows(input: SessionRowsInput): SessionRow[];
 * // 契約5: 待ち(waiting)を先に、ほかは lastActivityMs の新しい順。同じなら来た順。新しい配列
 * export function sortSessionRows(rows: readonly SessionRow[]): SessionRow[];
 * // 契約14: tmux の行= Open・Open and Detach Others・Copy Folder Path・Rename Session…・End Session…(C-3 の決定の並び)。
 * // Copy Folder Path は tmux.path が空・無いとき灰色(reason = FOLDER_PATH_UNKNOWN)。remote(ssh の root の窓)では
 * // Rename Session… が灰色(reason = RENAME_SESSION_REMOTE_UNAVAILABLE=要件108)。agent の行= agentRowMenuItems(agent, options)
 * // → 要件113 ステージ2(req-113.md 契約8・AC-113-7)で、remote でも tmux の行の Rename Session… は押せる(2026-12-23)
 * export function sessionRowMenuItems(row: SessionRow, options?: { remote?: boolean }): AgentRowMenuItem[];
 * ```
 *
 * ## 赤の源
 * - `src/lib/sessions/session-rows.ts` が無い(import が解けず、このファイルの全部が赤。`pnpm check` も赤)
 * - `TmuxSessionRow` に `path`・`agents` が無い(下の値の書き方が `pnpm check` で赤=余分なプロパティ)
 * 最初から緑のものは無い。
 *
 * ## 判断の記録(test-writer 2026-12-18 周回1)
 * - tmux のエージェントの行(place が tmux)で、その tmux のセッションの行が一覧に無いもの(範囲の決め方の違いで起きうる)は、
 *   消さずに 1 つで 1 行にする(契約6 の「範囲は 2 つのパネルの和」を守る)。場所の欄は agentPanelPlace のまま
 * - 子の行は「数えるエージェントが 2 つ以上」のときだけ(契約2 の 3)。1 つなら親の行がそのエージェントの状態と名前を持つ
 * - Claude Code と agent view(状態なし)が同じセッションにいれば、種類は Claude Code で agent view の印は出さない
 *   (追補a 2 は「付いている先が分かれば…そのセッションの種類と状態」。印は Terminal のときだけ)
 * - 「最後の動き」の単位: tmux は秒(Rust の activity)、エージェントは ms。比べるために ms にそろえる
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
	AGENT_VIEW_MARK,
	SESSIONS_EMPTY_MESSAGE,
	SESSION_KIND_LABELS,
	SESSION_KIND_MARKS,
	buildSessionRows,
	sessionKindOf,
	sessionRowMenuItems,
	sortSessionRows,
	type SessionRow,
	type SessionRowsInput
} from './session-rows';
import type { TmuxSessionRow } from '$lib/tmux-panel';
import type { AgentRow, Origin, RowStatus, StatusDisplay, SubagentRow } from '$lib/agents/snapshot';
import { agentRowMenuItems, FOLDER_PATH_UNKNOWN } from '$lib/agents/agent-row-menu';

// ---------------------------------------------------------------------------
// 値を作る
// ---------------------------------------------------------------------------

const DISPLAY: Record<string, StatusDisplay> = {
	needs_permission: { symbol: '◆', label: 'Needs permission', detail: null },
	working: { symbol: '●', label: 'Working', detail: null },
	idle: { symbol: '○', label: 'Idle', detail: null },
	done: { symbol: '✓', label: 'Done', detail: null },
	no_state: { symbol: '', label: '', detail: null }
};

function agent(key: string, over: Partial<AgentRow> & { statusKind?: string } = {}): AgentRow {
	const { statusKind = 'idle', ...rest } = over;
	const status: RowStatus = { kind: statusKind };
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys010', session: 'vellis' },
		status,
		display: DISPLAY[statusKind] ?? { symbol: '?', label: 'Unknown', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: 1_000_000,
		changed_at_ms: 1_000_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...rest
	};
}

/** サブエージェントの 1 行(要件122 の SubagentRow)。 */
function subagent(id: string, state: SubagentRow['state']): SubagentRow {
	const statusKind = state === 'running' ? 'working' : 'done';
	return {
		id,
		state,
		status: { kind: statusKind },
		display: DISPLAY[statusKind],
		team: null,
		agent_type: null,
		description: null,
		model: null,
		started_at_ms: null,
		finished_at_ms: null,
		children: [],
		more: 0
	};
}

/** 状態の無い agent view の行(要件109 契約2。Rust の agent_view_row と同じ形)。 */
function agentView(key: string, session: string): AgentRow {
	return agent(key, { name: 'agent view', statusKind: 'no_state', origin: { place: 'tmux', tty: 'ttys011', session }, started_at_ms: null });
}

function tmux(id: string, name: string, over: Partial<TmuxSessionRow> = {}): TmuxSessionRow {
	return {
		id,
		name,
		title: 'zsh',
		folder: '.',
		opened: 'none',
		activity: 1_000,
		age: '3 min ago',
		path: '/Users/someone/work/vellis',
		...over
	};
}

function input(tmuxRows: TmuxSessionRow[], agentRows: AgentRow[] = [], over: Partial<SessionRowsInput> = {}): SessionRowsInput {
	return { tmuxRows, agentRows, rootDisplay: '~/work/vellis', ...over };
}

function only(rows: SessionRow[]): SessionRow {
	expect(rows).toHaveLength(1);
	return rows[0];
}

function byKey(rows: SessionRow[], key: string): SessionRow {
	const found = rows.find((r) => r.key === key);
	expect(found, `row ${key} in ${rows.map((r) => r.key).join(', ')}`).toBeDefined();
	return found!;
}

const BACKGROUND_OUTSIDE: Origin = { place: 'background', tty: null, outside_tmux: true };
const ITERM: Origin = { place: 'app', name: 'iTerm', tty: 'ttys004' };

afterEach(() => {
	vi.restoreAllMocks();
	localStorage.clear();
});

// ---------------------------------------------------------------------------
// 文言と印(契約4・6・18・追補a 2)
// ---------------------------------------------------------------------------

describe('要件111 契約4・6・18: 種類の語と印・空の文言(英語)', () => {
	it('種類の語は Claude Code / Codex / Terminal', () => {
		expect(SESSION_KIND_LABELS).toEqual({ claude: 'Claude Code', codex: 'Codex', terminal: 'Terminal' });
	});

	it('種類の印は空でなく、3 つとも違う(色だけに頼らない)', () => {
		const marks = [SESSION_KIND_MARKS.claude, SESSION_KIND_MARKS.codex, SESSION_KIND_MARKS.terminal];
		for (const mark of marks) expect(mark.trim()).not.toBe('');
		expect(new Set(marks).size).toBe(3);
	});

	it('agent view の印と、行が無いときの文言', () => {
		expect(AGENT_VIEW_MARK).toBe('agent view');
		expect(SESSIONS_EMPTY_MESSAGE).toBe('No sessions in this folder.');
	});
});

// ---------------------------------------------------------------------------
// AC-111-2: 種類の純関数・昇格と降格・控えに書かない
// ---------------------------------------------------------------------------

describe('AC-111-2: tmux のセッションの種類(契約3 の 1・2)', () => {
	it('エージェントがいなければ Terminal・Claude Code がいれば Claude Code・Codex がいれば Codex', () => {
		expect(sessionKindOf([])).toBe('terminal');
		expect(sessionKindOf([agent('pid:1')])).toBe('claude');
		expect(sessionKindOf([agent('pid:2', { kind: 'codex' })])).toBe('codex');
	});

	it('状態の無い agent view の行は数えない(Terminal のまま)', () => {
		expect(sessionKindOf([agentView('pid:9', 'vellis')])).toBe('terminal');
		expect(sessionKindOf([agentView('pid:9', 'vellis'), agent('pid:2', { kind: 'codex' })])).toBe('codex');
	});

	it('2 つ以上なら rank() で先に来る行の種類(待ちの Codex が作業中の Claude Code より先)', () => {
		const claudeWorking = agent('pid:1', { statusKind: 'working' });
		const codexWaiting = agent('pid:2', { kind: 'codex', statusKind: 'needs_permission' });
		expect(sessionKindOf([claudeWorking, codexWaiting])).toBe('codex');
		expect(sessionKindOf([codexWaiting, claudeWorking])).toBe('codex');
		const codexIdle = agent('pid:3', { kind: 'codex', statusKind: 'idle' });
		expect(sessionKindOf([codexIdle, claudeWorking])).toBe('claude');
	});

	it('2 つ以上の行は子の行つきで、親の種類と状態は rank() の先の子のもの', () => {
		const claudeIdle = agent('pid:1', { statusKind: 'idle', name: 'reader' });
		const codexWorking = agent('pid:2', { kind: 'codex', statusKind: 'working', name: 'writer' });
		const row = only(buildSessionRows(input([tmux('$3', 'vellis', { agents: [claudeIdle, codexWorking] })])));
		expect(row.type).toBe('tmux');
		expect(row.kind).toBe('codex');
		expect(row.kindLabel).toBe('Codex');
		expect(row.status).toEqual({ kind: 'working' });
		expect(row.display).toEqual(DISPLAY.working);
		expect(row.children.map((c) => c.key)).toEqual(['pid:2', 'pid:1']);
		expect(row.children.map((c) => c.kind)).toEqual(['codex', 'claude']);
		expect(row.children.map((c) => c.name)).toEqual(['writer', 'reader']);
		expect(row.children.map((c) => c.status.kind)).toEqual(['working', 'idle']);
	});

	it('エージェントが 1 つなら子の行は出さない', () => {
		const row = only(buildSessionRows(input([tmux('$3', 'vellis', { agents: [agent('pid:1')] })])));
		expect(row.children).toEqual([]);
	});

	it('続けて読むと Terminal → Claude Code → Terminal と変わる(昇格・降格。前の読みを覚えない)', () => {
		const first = only(buildSessionRows(input([tmux('$3', 'vellis')])));
		const second = only(buildSessionRows(input([tmux('$3', 'vellis', { agents: [agent('pid:1', { statusKind: 'working' })] })])));
		const third = only(buildSessionRows(input([tmux('$3', 'vellis', { agents: [] })])));
		expect([first.kind, second.kind, third.kind]).toEqual(['terminal', 'claude', 'terminal']);
		expect([first.kindLabel, second.kindLabel, third.kindLabel]).toEqual(['Terminal', 'Claude Code', 'Terminal']);
		expect(third.status).toBeNull();
	});

	it('種類を控えに書かない(localStorage に触れない・ソースにも無い)', () => {
		const setItem = vi.spyOn(Storage.prototype, 'setItem');
		const getItem = vi.spyOn(Storage.prototype, 'getItem');
		buildSessionRows(input([tmux('$3', 'vellis', { agents: [agent('pid:1')] }), tmux('$4', 'other')], [agent('bg:1', { origin: BACKGROUND_OUTSIDE })]));
		expect(setItem).not.toHaveBeenCalled();
		expect(getItem).not.toHaveBeenCalled();
		const source = readFileSync(fileURLToPath(new URL('./session-rows.ts', import.meta.url)), 'utf8');
		expect(source).not.toMatch(/localStorage|sessionStorage/);
	});

	it('入れた値を書き換えない', () => {
		const rows = [tmux('$3', 'vellis', { agents: [agent('pid:1'), agent('pid:2', { kind: 'codex' })] })];
		const agents = [agent('bg:1', { origin: BACKGROUND_OUTSIDE })];
		const before = JSON.stringify({ rows, agents });
		buildSessionRows(input(rows, agents));
		expect(JSON.stringify({ rows, agents })).toBe(before);
	});
});

// ---------------------------------------------------------------------------
// AC-111-17(追補a 2): agent view だけのセッション
// ---------------------------------------------------------------------------

describe('AC-111-17: claude agents の画面だけが開いている tmux のセッション', () => {
	it('種類は Terminal で agent view の印があり、状態が無い', () => {
		const row = only(buildSessionRows(input([tmux('$5', 'agents', { title: 'claude agents', agents: [agentView('pid:9', 'agents')] })])));
		expect(row.kind).toBe('terminal');
		expect(row.kindLabel).toBe('Terminal');
		expect(row.agentView).toBe(true);
		expect(row.status).toBeNull();
		expect(row.display).toBeNull();
		expect(row.waiting).toBe(false);
		expect(row.children).toEqual([]);
		expect(row.agentName).toBeNull();
	});

	it('付いている先の分かるエージェントもいれば、その種類と状態で、印は出さない', () => {
		const row = only(buildSessionRows(input([tmux('$5', 'agents', { agents: [agentView('pid:9', 'agents'), agent('pid:1', { statusKind: 'working' })] })])));
		expect(row.kind).toBe('claude');
		expect(row.agentView).toBe(false);
		expect(row.status).toEqual({ kind: 'working' });
		expect(row.children).toEqual([]);
	});

	it('エージェントのいないふつうの Terminal の行には印が無い', () => {
		expect(only(buildSessionRows(input([tmux('$6', 'plain')]))).agentView).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-111-3: セッションと 1 行(契約2)
// ---------------------------------------------------------------------------

describe('AC-111-3: tmux のセッション 1 つ・tmux の外のエージェントのセッション 1 つで 1 行', () => {
	it('tmux のセッションは 1 つで 1 行(外で作ったものも同じ)・tmux の外のエージェントのセッションも 1 つで 1 行', () => {
		const rows = buildSessionRows(
			input(
				[tmux('$1', 'made-by-vellis'), tmux('$2', 'made-in-iterm', { opened: 'elsewhere' })],
				[agent('bg:7', { origin: BACKGROUND_OUTSIDE, name: 'bg-task' }), agent('pid:8', { origin: ITERM, name: 'iterm-task' })]
			)
		);
		expect(rows.map((r) => r.key).sort()).toEqual(['bg:7', 'pid:8', 'tmux:$1', 'tmux:$2']);
		expect(byKey(rows, 'tmux:$1').type).toBe('tmux');
		expect(byKey(rows, 'bg:7').type).toBe('agent');
		expect(byKey(rows, 'pid:8').type).toBe('agent');
	});

	it('tmux のペインのエージェントの行は、そのセッションの行に入り、別の 1 行にならない', () => {
		const inPane = agent('pid:4101', { origin: { place: 'tmux', tty: 'ttys010', session: 'vellis' } });
		const rows = buildSessionRows(input([tmux('$3', 'vellis', { agents: [inPane] })], [inPane]));
		expect(rows.map((r) => r.key)).toEqual(['tmux:$3']);
		expect(rows[0].kind).toBe('claude');
	});

	it('要件109 のペインから付いている Background は、そのペインの tmux のセッションの行に入る', () => {
		const attached = agent('pid:45898', {
			name: 'bg-fix',
			origin: { place: 'tmux', tty: 'ttys040', session: 'vellis-1', background_id: '425a3d69', pane_pid: 5101 },
			statusKind: 'working'
		});
		const rows = buildSessionRows(input([tmux('$9', 'vellis-1', { agents: [attached] })], [attached]));
		const row = only(rows);
		expect(row.key).toBe('tmux:$9');
		expect(row.kind).toBe('claude');
		expect(row.status).toEqual({ kind: 'working' });
		expect(row.place).toBeNull();
	});

	it('範囲は 2 つの一覧の和: セッションの行が一覧に無い tmux のエージェントの行も消さずに 1 行で出す', () => {
		const stray = agent('pid:77', { origin: { place: 'tmux', tty: 'ttys077', session: 'elsewhere' } });
		const rows = buildSessionRows(input([tmux('$3', 'vellis')], [stray]));
		expect(rows.map((r) => r.key).sort()).toEqual(['pid:77', 'tmux:$3']);
		expect(byKey(rows, 'pid:77').type).toBe('agent');
	});

	it('行が無ければ空の配列(パネルは SESSIONS_EMPTY_MESSAGE を出す)', () => {
		expect(buildSessionRows(input([], []))).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-111-4: 行の中身(契約4)
// ---------------------------------------------------------------------------

describe('AC-111-4: 1 行の中身', () => {
	it('Terminal の tmux の行: 種類・名前・フォルダ・here / elsewhere・ペインの題があり、状態と場所は無い', () => {
		const row = only(buildSessionRows(input([tmux('$3', 'vellis-2', { title: 'vim notes.md', folder: 'src', opened: 'here', activity: 1_700 })])));
		expect(row).toMatchObject({
			type: 'tmux',
			key: 'tmux:$3',
			kind: 'terminal',
			kindLabel: 'Terminal',
			name: 'vellis-2',
			agentName: null,
			status: null,
			display: null,
			waiting: false,
			title: 'vim notes.md',
			folder: 'src',
			worktree: false,
			opened: 'here',
			place: null,
			outsideTmux: false,
			subagents: null,
			lastActivityMs: 1_700_000,
			agent: null
		});
		expect(row.tmux?.id).toBe('$3');
	});

	it('エージェントのいる tmux の行: 状態があり、ペインの題は出さない(エージェントの名前は違えば添える)', () => {
		// main の取り込みで改めた(2026-12-24・仕様の変更に合わせる。根拠= req-122.md 契約5・7・AC-122-5): 子の行の形は SubagentRow・数の元は
		// 子の一覧の長さでなく active_children(動いている数)。前= 子 1 つ → 後= 子 2 つ(1 つは終わった)で active_children: 1。期待はどちらも「1 subagent」。
		const a = agent('pid:1', {
			name: 'fix-login',
			statusKind: 'needs_permission',
			children: [subagent('s1', 'running'), subagent('s2', 'finished')],
			active_children: 1
		});
		const row = only(buildSessionRows(input([tmux('$3', 'vellis-2', { title: '✳ fix-login', opened: 'elsewhere', agents: [a] })])));
		expect(row.kind).toBe('claude');
		expect(row.name).toBe('vellis-2');
		expect(row.agentName).toBe('fix-login');
		expect(row.status).toEqual({ kind: 'needs_permission' });
		expect(row.display).toEqual(DISPLAY.needs_permission);
		expect(row.waiting).toBe(true);
		expect(row.title).toBeNull();
		expect(row.opened).toBe('elsewhere');
		expect(row.place).toBeNull();
		expect(row.subagents).toBe('1 subagent');
		expect(row.agent?.key).toBe('pid:1');
	});

	it('AC-113-5: エージェントの名前がセッション名と同じなら 1 回だけ(添えない)', () => {
		const row = only(buildSessionRows(input([tmux('$3', 'vellis-2', { agents: [agent('pid:1', { name: 'vellis-2' })] })])));
		expect(row.name).toBe('vellis-2');
		expect(row.agentName).toBeNull();
	});

	it('#1080: 見た目が同じだけ(tmux のセッション名に見えない文字)でもエージェントの名前は添えない。行の name は生のまま', () => {
		const row = only(buildSessionRows(input([tmux('$3', 've\u202Ell\u200Bis-2', { agents: [agent('pid:1', { name: 'vellis-2' })] })])));
		expect(row.name).toBe('ve\u202Ell\u200Bis-2');
		expect(row.agentName).toBeNull();
	});

	it('tmux の外のエージェントの行: 状態・名前・種類・フォルダ・場所(Background・iTerm)・要件109 の印', () => {
		const bg = agent('bg:7', { origin: BACKGROUND_OUTSIDE, name: 'bg-task', cwd: '~/work/vellis/src', statusKind: 'working', started_at_ms: 5_000 });
		const codex = agent('pid:8', { kind: 'codex', origin: ITERM, name: '', cwd: '~/work/vellis', statusKind: 'idle', started_at_ms: 4_000 });
		const rows = buildSessionRows(input([], [bg, codex]));
		const b = byKey(rows, 'bg:7');
		expect(b).toMatchObject({
			type: 'agent',
			kind: 'claude',
			kindLabel: 'Claude Code',
			name: 'bg-task',
			agentName: null,
			status: { kind: 'working' },
			folder: 'src',
			place: 'Background',
			outsideTmux: true,
			opened: null,
			title: null,
			lastActivityMs: 5_000,
			tmux: null
		});
		expect(b.agent?.key).toBe('bg:7');
		const c = byKey(rows, 'pid:8');
		expect(c.kind).toBe('codex');
		expect(c.kindLabel).toBe('Codex');
		expect(c.name).toBe('codex');
		expect(c.folder).toBe('.');
		expect(c.place).toBe('iTerm');
		expect(c.outsideTmux).toBe(false);
	});

	it('外の worktree の行は worktree の印とその名前のフォルダ(要件106 を引き継ぐ)', () => {
		const wt = agent('bg:9', { origin: BACKGROUND_OUTSIDE, cwd: '~/work/vellis-feature/src' });
		const row = only(buildSessionRows(input([], [wt], { worktrees: { 'bg:9': '~/work/vellis-feature' } })));
		expect(row.worktree).toBe(true);
		expect(row.folder).toBe('vellis-feature/src');
	});

	it('始めた時刻の無い tmux の外の行の最後の動きは 0', () => {
		expect(only(buildSessionRows(input([], [agent('bg:1', { origin: BACKGROUND_OUTSIDE, started_at_ms: null })]))).lastActivityMs).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// AC-111-4 の並び(契約5)
// ---------------------------------------------------------------------------

describe('AC-111-4: 並びは待ちが先、あとは最後の動きが新しい順', () => {
	it('待ちの行が古くても先。ほかは最後の動き(tmux は activity、外の行は始めた時刻)の新しい順', () => {
		const rows = buildSessionRows(
			input(
				[
					tmux('$1', 'old-terminal', { activity: 100 }),
					tmux('$2', 'new-terminal', { activity: 900 }),
					tmux('$3', 'waiting-old', { activity: 50, agents: [agent('pid:3', { statusKind: 'needs_permission' })] })
				],
				[agent('bg:4', { origin: BACKGROUND_OUTSIDE, started_at_ms: 500_000, statusKind: 'working' })]
			)
		);
		expect(rows.map((r) => r.key)).toEqual(['tmux:$3', 'tmux:$2', 'bg:4', 'tmux:$1']);
	});

	it('待ちの行どうしも最後の動きの新しい順', () => {
		const rows = buildSessionRows(
			input(
				[tmux('$1', 'a', { activity: 10, agents: [agent('pid:1', { statusKind: 'needs_permission' })] })],
				[agent('bg:2', { origin: BACKGROUND_OUTSIDE, started_at_ms: 20_000, statusKind: 'needs_permission' })]
			)
		);
		expect(rows.map((r) => r.key)).toEqual(['bg:2', 'tmux:$1']);
	});

	it('sortSessionRows は新しい配列を返し、同じ最後の動きは来た順', () => {
		const rows = buildSessionRows(input([tmux('$1', 'b', { activity: 5 }), tmux('$2', 'a', { activity: 5 })]));
		const reversed = [...rows].reverse();
		const sorted = sortSessionRows(reversed);
		expect(sorted).not.toBe(reversed);
		expect(sorted.map((r) => r.key)).toEqual(reversed.map((r) => r.key));
	});
});

// ---------------------------------------------------------------------------
// AC-111-12: 右クリックの項目(契約14)
// ---------------------------------------------------------------------------

describe('AC-111-12: 右クリックの項目', () => {
	it('tmux のセッションの行= Open・Open and Detach Others・Copy Folder Path・Rename Session…・End Session…(どれも押せる)', () => {
		const row = only(buildSessionRows(input([tmux('$3', 'vellis', { agents: [agent('pid:1')] })])));
		const items = sessionRowMenuItems(row);
		expect(items.map((i) => i.label)).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		expect(items.map((i) => i.action)).toEqual(['open', 'open-detach', 'copy-folder', 'rename', 'end']);
		expect(items.every((i) => i.enabled && i.reason === null)).toBe(true);
	});

	it('Terminal の行も同じ項目', () => {
		const row = only(buildSessionRows(input([tmux('$4', 'plain')])));
		expect(sessionRowMenuItems(row).map((i) => i.label)).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
	});

	it('フォルダが分からない tmux の行は Copy Folder Path が灰色', () => {
		for (const path of ['', undefined]) {
			const row = only(buildSessionRows(input([tmux('$4', 'plain', { path })])));
			const copy = sessionRowMenuItems(row).find((i) => i.action === 'copy-folder');
			expect(copy).toMatchObject({ enabled: false, reason: FOLDER_PATH_UNKNOWN });
		}
	});

	// 要件113 ステージ2 で改めた(2026-12-23・仕様の変更に合わせる。根拠= req-113.md 契約8・AC-113-7、req-116.md (g)、req-111.md 契約19)。
	// 前: ssh の root の窓では Rename Session… だけ灰色(RENAME_SESSION_REMOTE_UNAVAILABLE)・ほかは押せる。後: どれも押せる(理由なし)。
	it('ssh の root の窓でも tmux の行の項目はどれも押せる(Rename Session… も)', () => {
		const row = only(buildSessionRows(input([tmux('$4', 'plain')])));
		const items = sessionRowMenuItems(row, { remote: true });
		expect(items.find((i) => i.action === 'rename')).toMatchObject({ enabled: true, reason: null });
		expect(items.every((i) => i.enabled)).toBe(true);
	});

	it('tmux の外のエージェントの行は要件110 の項目と終わらせ方(agentRowMenuItems と同じ)', () => {
		const bg = agent('bg:7', { origin: BACKGROUND_OUTSIDE });
		const iterm = agent('pid:8', { origin: ITERM });
		const rows = buildSessionRows(input([], [bg, iterm]));
		expect(sessionRowMenuItems(byKey(rows, 'bg:7'))).toEqual(agentRowMenuItems(bg));
		expect(sessionRowMenuItems(byKey(rows, 'pid:8'))).toEqual(agentRowMenuItems(iterm));
		expect(sessionRowMenuItems(byKey(rows, 'pid:8'), { remote: true })).toEqual(agentRowMenuItems(iterm, { remote: true }));
	});

	it('子の行は元のエージェントの行を持ち、要件110 の項目はその行から作れる', () => {
		const a = agent('pid:1', { statusKind: 'working' });
		const b = agent('pid:2', { kind: 'codex' });
		const row = only(buildSessionRows(input([tmux('$3', 'vellis', { agents: [a, b] })])));
		expect(row.children.map((c) => c.agent)).toEqual([a, b]);
		expect(agentRowMenuItems(row.children[0].agent).map((i) => i.label)).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
	});
});
