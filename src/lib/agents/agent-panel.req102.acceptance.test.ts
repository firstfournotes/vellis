/**
 * 要件102(Agents のパネル)ステージ1 周回1 の受け入れテスト — パネルの 1 行の中身・並び・空のとき・「+」の灰色の純関数(unit プロジェクト)。
 * 正本= docs/requirements/req-102.md 契約6(AC-102-4)・契約10(AC-102-13)・周回0 の 3(AC-102-12 の `claude-attach` のタブの 7501)。
 * Rust の側(範囲・Codex の行・中継・メニュー)は src-tauri/tests/acceptance_req102.rs。
 *
 * ## 実装への契約(test-writer 決定 2026-12-10。implementer はこれに従う)
 * 新しいファイル `src/lib/agents/agent-panel.ts`(色のリテラルを書かない。状態の色は `./status-color` の `statusColorToken` を使う):
 * ```ts
 * export const AGENTS_PANEL_EMPTY_MESSAGE = 'No agents in this folder.';
 * export const AGENTS_PANEL_REMOTE_MESSAGE = 'Agents are not available for remote folders.';
 * export const AGENT_PANEL_NAME_MAX_CHARS = 60;
 * export type AgentKindLabel = 'Claude Code' | 'Codex';
 * export function agentKindLabel(kind: string): AgentKindLabel;            // 'codex' → 'Codex'、ほかは 'Claude Code'
 * export function agentPanelName(row: AgentRow): string;                    // 制御文字を捨て、前後の空白を除き、60 文字を超えれば 60 文字 + '…'。
 *                                                                           // 空・'—'(Rust の名前なし)→ 種類の既定('codex' / 'claude')
 * export function agentPanelFolder(cwd: string | null, rootDisplay: string): string;
 *   // root からの相対(root そのものなら '.')。末尾の '/' は無視。root の外(区切りの単位で比べる)は cwd をそのまま。cwd が無ければ ''
 * export function agentPanelPlace(origin: Origin): string;
 *   // 'Vellis' / 'tmux: <セッション名>'(名前が分かるとき)/ 'tmux' / 'Background' / '<アプリ名>'('Claude' は 'Claude app')/ 'Other'
 * export function subagentLabel(count: number): string | null;              // 0 → null、1 → '1 subagent'、n → 'n subagents'
 * export function agentPanelRank(status: RowStatus): number;                // 要件94 の rank(): 待ち 0・作業中 1・完了/エラー 2・待機 3・不明(と知らない kind)4
 * export function sortAgentPanelRows(rows: readonly AgentRow[]): AgentRow[]; // rank の昇順 → 始めた時刻(started_at_ms)の新しい順(無いものは後)→ 来た順。新しい配列
 * export interface AgentPanelRowView {
 *   key: string; symbol: string; label: string; detail: string | null; colorToken: string;
 *   name: string; kind: AgentKindLabel; folder: string; place: string; subagents: string | null;
 * }
 * export function agentPanelRowView(row: AgentRow, rootDisplay: string): AgentPanelRowView;
 *   // symbol / label / detail は row.display(Rust の display() の記号と文字)のまま・colorToken は statusColorToken(row.status)・
 *   // subagents は subagentLabel(row.children.length)
 *   //   → 要件122 で改めた(2026-12-21・仕様の変更に合わせる。根拠=要件122 契約5「Agents のパネルは数の元だけを契約1・3 にそろえる」・契約7):
 *   //     subagents は subagentLabel(row.active_children)(Rust が meta.json から数えた動いているサブエージェントの数。止まっている?・終わったものは数えない)
 * export interface AgentPanelLaunchInput { remote: boolean; tmuxAvailable: boolean; claudeFound: boolean; codexFound: boolean }
 * export interface AgentPanelLaunchState { claude: boolean; codex: boolean; notice: string | null }
 * export function agentPanelLaunchState(input: AgentPanelLaunchInput): AgentPanelLaunchState;
 *   // 「+」の 2 項目が押せるか(false=灰色)とパネルに出す 1 行。順に: ssh の root → 両方灰色・AGENTS_PANEL_REMOTE_MESSAGE /
 *   // tmux が無い → 両方灰色・'tmux is not installed.' / claude が無い → Claude Code だけ灰色・'Claude Code was not found.' /
 *   // codex が無い → Codex だけ灰色(1 行は無し)
 * export function reportsProgramStatus(contentKind: string): boolean;
 *   // そのタブの中身の種類の 7501 を Rust へ知らせるか: 'terminal' と 'tmux' だけ真。'claude-attach' は偽(周回0 の 3)
 * ```
 * `rootDisplay` は窓の root を行の cwd と同じ書き方(`~` で縮めた形)にしたもの(Rust の一覧が渡す=周回2 の配線)。
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 名前の上限は 60 文字(tmux のパネルの TITLE_MAX_CHARS と同じ。パネルは狭い)。省いた印は '…'
 * - Rust の `display_name` が名前なしのとき '—' を返すので、パネルではそれも「名前なし」として種類の既定(`claude` / `codex`)にする。
 *   Rust の名前の作り(フォルダ名に落ちる)は Agents の窓のため変えない
 * - codex が無いときの 1 行は契約10 の 3 に無いので出さない(灰色だけ)。複数が無いときは ssh → tmux → claude の順で 1 行
 * - 並びの「始めた時刻」が無い行(7501 だけの行など)は同じ組の後ろ。それも同じなら来た順(安定)
 * - 範囲の外の cwd(シンボリックリンクで文字が違うなど)はフォルダの欄に cwd をそのまま出す(範囲は Rust が実際のパスで決める)
 *
 * ## 赤の源
 * `./agent-panel` が無いので import で赤(ファイルごと)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
	AGENT_PANEL_NAME_MAX_CHARS,
	AGENTS_PANEL_EMPTY_MESSAGE,
	AGENTS_PANEL_REMOTE_MESSAGE,
	agentKindLabel,
	agentPanelFolder,
	agentPanelLaunchState,
	agentPanelName,
	agentPanelPlace,
	agentPanelRank,
	agentPanelRowView,
	reportsProgramStatus,
	sortAgentPanelRows,
	subagentLabel,
} from './agent-panel';
import { statusColorToken } from './status-color';
import type { AgentRow, Origin, RowStatus, StatusDisplay, SubagentRow } from './snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const NOW = 1_796_500_000_000;

/** Rust の `display()` の表(要件94 契約6)。状態ごとに、Rust が送る status と display。 */
const STATES: { status: RowStatus; display: StatusDisplay; rank: number; token: string }[] = [
	{ status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null }, rank: 0, token: '--color-warning-text' },
	{ status: { kind: 'needs_answer' }, display: { symbol: '◆', label: 'Needs an answer', detail: null }, rank: 0, token: '--color-warning-text' },
	{ status: { kind: 'sign_in_required' }, display: { symbol: '◆', label: 'Sign-in required', detail: null }, rank: 0, token: '--color-warning-text' },
	{ status: { kind: 'needs_you', detail: 'sandbox request' }, display: { symbol: '◆', label: 'Needs you', detail: 'sandbox request' }, rank: 0, token: '--color-warning-text' },
	{ status: { kind: 'working', detail: 40 }, display: { symbol: '●', label: 'Working', detail: '40%' }, rank: 1, token: '--color-success-text' },
	{ status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null }, rank: 2, token: '--color-accent-text' },
	{ status: { kind: 'error', detail: 'build failed' }, display: { symbol: '✕', label: 'Error', detail: 'build failed' }, rank: 2, token: '--color-danger-text' },
	{ status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null }, rank: 3, token: '--color-text-secondary' },
	{ status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null }, rank: 4, token: '--color-text-secondary' },
];

// 要件122 で改めた(2026-12-21・期待を変えない整理): 子の形を 7501 の `ChildRow` から meta.json の `SubagentRow` に。
function child(id: string, state: SubagentRow['state'] = 'running'): SubagentRow {
	const look = {
		running: { status: { kind: 'working', detail: null }, display: { symbol: '●', label: 'Working', detail: null } },
		stalled: { status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } },
		finished: { status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
	}[state];
	return {
		id,
		state,
		...look,
		team: null,
		agent_type: 'general-purpose',
		description: `task ${id}`,
		model: 'Sonnet 5.5',
		started_at_ms: NOW - 60_000,
		finished_at_ms: state === 'finished' ? NOW - 30_000 : null,
		children: [],
		more: 0,
	} as SubagentRow;
}

function row(key: string, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003', session: 'coo' } as Origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis/src',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

const ROOT = '~/work/vellis';

describe('AC-102-4: 状態の記号と文字は要件94 の display() のまま、色は #986 の状態の色のトークン', () => {
	it.each(STATES)('$status.kind', ({ status, display, token }) => {
		const view = agentPanelRowView(row('pid:1', { status, display }), ROOT);
		expect({ symbol: view.symbol, label: view.label, detail: view.detail }).toEqual(display);
		expect(view.colorToken).toBe(token);
		expect(view.colorToken).toBe(statusColorToken(status));
	});

	it('知らない kind の色は secondary(statusColorToken と同じ)', () => {
		const status = { kind: 'future_state' };
		expect(agentPanelRowView(row('pid:1', { status, display: { symbol: '?', label: 'Unknown', detail: 'future_state' } }), ROOT).colorToken).toBe(
			'--color-text-secondary'
		);
	});

	it('agent-panel.ts は色のリテラルを持たない(色の決めごとは status-color.ts の 1 か所)', () => {
		const src = readFileSync(resolve(REPO_ROOT, 'src/lib/agents/agent-panel.ts'), 'utf8');
		expect(src).toMatch(/statusColorToken/);
		expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
		expect(src).not.toMatch(/--color-/);
	});
});

describe('AC-102-4: 名前(制御文字を捨てる・長ければ末尾を省く・無ければ種類の既定)', () => {
	it('名前はそのまま', () => {
		expect(agentPanelName(row('pid:1', { name: 'fix-tests' }))).toBe('fix-tests');
		expect(agentPanelName(row('pid:1', { name: '日本語の名前' }))).toBe('日本語の名前');
	});

	it('制御文字(C0・DEL・C1)を捨てる', () => {
		expect(agentPanelName(row('pid:1', { name: 'a\x1b[31mred\x07\u0000b\u007f\u009b' }))).toBe('a[31mredb');
		expect(agentPanelName(row('pid:1', { name: 'two\nlines\tok' }))).toBe('twolinesok');
	});

	it(`${'60'} 文字を超えれば末尾を省いて '…'`, () => {
		expect(AGENT_PANEL_NAME_MAX_CHARS).toBe(60);
		const exact = 'x'.repeat(60);
		expect(agentPanelName(row('pid:1', { name: exact }))).toBe(exact);
		const long = 'y'.repeat(200);
		const shown = agentPanelName(row('pid:1', { name: long }));
		expect(shown).toBe('y'.repeat(60) + '…');
		expect([...agentPanelName(row('pid:1', { name: '名'.repeat(61) }))]).toHaveLength(61);
	});

	it("空・空白だけ・'—'(Rust の名前なし)は種類の既定", () => {
		expect(agentPanelName(row('pid:1', { name: '' }))).toBe('claude');
		expect(agentPanelName(row('pid:1', { name: '  \x07 ' }))).toBe('claude');
		expect(agentPanelName(row('pid:1', { name: '—' }))).toBe('claude');
		expect(agentPanelName(row('pid:1', { kind: 'codex', name: '' }))).toBe('codex');
		expect(agentPanelName(row('pid:1', { kind: 'codex', name: 'codex' }))).toBe('codex');
	});
});

describe('AC-102-4: 種類(Claude Code / Codex)', () => {
	it('kind から', () => {
		expect(agentKindLabel('claude')).toBe('Claude Code');
		expect(agentKindLabel('codex')).toBe('Codex');
		expect(agentKindLabel('')).toBe('Claude Code');
		expect(agentPanelRowView(row('pid:1', { kind: 'codex' }), ROOT).kind).toBe('Codex');
		expect(agentPanelRowView(row('pid:2'), ROOT).kind).toBe('Claude Code');
	});
});

describe('AC-102-4: root からの相対のフォルダ(root そのものなら .)', () => {
	it('root そのもの・配下', () => {
		expect(agentPanelFolder('~/work/vellis', ROOT)).toBe('.');
		expect(agentPanelFolder('~/work/vellis/', ROOT)).toBe('.');
		expect(agentPanelFolder('~/work/vellis', '~/work/vellis/')).toBe('.');
		expect(agentPanelFolder('~/work/vellis/src', ROOT)).toBe('src');
		expect(agentPanelFolder('~/work/vellis/src/lib/agents', ROOT)).toBe('src/lib/agents');
		expect(agentPanelFolder('/Users/someone/x/y', '/Users/someone/x')).toBe('y');
	});

	it('区切りの単位で比べる(/a/notes に対する /a/notes-other は相対にしない)', () => {
		expect(agentPanelFolder('~/work/vellis-other', ROOT)).toBe('~/work/vellis-other');
		expect(agentPanelFolder('~/work/vellisx/src', ROOT)).toBe('~/work/vellisx/src');
	});

	it('cwd が無ければ空', () => {
		expect(agentPanelFolder(null, ROOT)).toBe('');
	});

	it('1 行の中身にも入る', () => {
		expect(agentPanelRowView(row('pid:1', { cwd: '~/work/vellis' }), ROOT).folder).toBe('.');
		expect(agentPanelRowView(row('pid:1', { cwd: '~/work/vellis/docs' }), ROOT).folder).toBe('docs');
	});
});

describe('AC-102-4: 場所(要件94 の場所の表示名・tmux はセッション名つき)', () => {
	it('場所ごと', () => {
		expect(agentPanelPlace({ place: 'vellis', session_id: 1, label: 'main', root_name: 'work', tab_title: 'Terminal' })).toBe('Vellis');
		expect(agentPanelPlace({ place: 'tmux', tty: 'ttys003', session: 'coo' })).toBe('tmux: coo');
		expect(agentPanelPlace({ place: 'tmux', tty: 'ttys003', session: 'my session' })).toBe('tmux: my session');
		expect(agentPanelPlace({ place: 'tmux', tty: 'ttys003' })).toBe('tmux');
		expect(agentPanelPlace({ place: 'tmux', tty: null, session: null })).toBe('tmux');
		expect(agentPanelPlace({ place: 'tmux', tty: null, session: '' })).toBe('tmux');
		expect(agentPanelPlace({ place: 'background', tty: null })).toBe('Background');
		expect(agentPanelPlace({ place: 'app', name: 'iTerm', tty: 'ttys006' })).toBe('iTerm');
		expect(agentPanelPlace({ place: 'app', name: 'Terminal', tty: null })).toBe('Terminal');
		expect(agentPanelPlace({ place: 'app', name: 'Claude', tty: null })).toBe('Claude app');
		expect(agentPanelPlace({ place: 'other', tty: 'ttys008' })).toBe('Other');
	});

	it('1 行の中身にも入る', () => {
		expect(agentPanelRowView(row('pid:1'), ROOT).place).toBe('tmux: coo');
	});
});

describe('AC-102-4: サブエージェントの数', () => {
	it('0 は出さない・1・n', () => {
		expect(subagentLabel(0)).toBeNull();
		expect(subagentLabel(1)).toBe('1 subagent');
		expect(subagentLabel(2)).toBe('2 subagents');
		expect(subagentLabel(12)).toBe('12 subagents');
	});

	// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約5・7・AC-122-5「Agents のパネルには一覧が出ず、数だけが契約3 の数」):
	// 前の期待= 子の記録の数(row.children.length: 子 2 つ → '2 subagents')。後の期待= Rust が数えた動いているサブエージェントの数
	// (row.active_children)。一覧(children)の行の数・止まっている?・終わったもの・入れ子の深さには左右されない。
	it('動いているサブエージェントの数(active_children)から', () => {
		expect(agentPanelRowView(row('pid:1'), ROOT).subagents).toBeNull();
		expect(agentPanelRowView(row('pid:1', { children: [child('a'), child('b')], active_children: 2 }), ROOT).subagents).toBe('2 subagents');
		// 動いている= a・d・e・f の 4 つ(一覧の 1 段目は 3 行)
		const tree = [child('a', 'running'), child('b', 'stalled'), { ...child('d'), children: [child('e'), child('f')] }];
		expect(agentPanelRowView(row('pid:1', { children: tree, active_children: 4 }), ROOT).subagents).toBe('4 subagents');
		expect(agentPanelRowView(row('pid:1', { children: [child('s', 'stalled'), child('t', 'finished')], active_children: 0 }), ROOT).subagents).toBeNull();
	});
});

describe('AC-102-4: 1 行の中身(まとめ)', () => {
	it('状態・名前・種類・フォルダ・場所・サブエージェント', () => {
		const view = agentPanelRowView(
			row('pid:4101', {
				kind: 'codex',
				name: 'codex',
				status: { kind: 'needs_permission' },
				display: { symbol: '◆', label: 'Needs permission', detail: null },
				cwd: '~/work/vellis/src',
				origin: { place: 'tmux', tty: 'ttys003', session: 'vellis-2' } as Origin,
				children: [child('x')],
				active_children: 1,
			}),
			ROOT
		);
		expect(view).toEqual({
			key: 'pid:4101',
			symbol: '◆',
			label: 'Needs permission',
			detail: null,
			colorToken: '--color-warning-text',
			name: 'codex',
			kind: 'Codex',
			folder: 'src',
			place: 'tmux: vellis-2',
			subagents: '1 subagent',
		});
	});

	it('引数を書き換えない', () => {
		const r = row('pid:1', { children: [child('a')] });
		const before = structuredClone(r);
		agentPanelRowView(r, ROOT);
		expect(r).toEqual(before);
	});
});

describe('AC-102-4: 並びは rank()(待ち → 作業中 → 完了 → 待機 → 不明)→ 始めた時刻の新しい順', () => {
	it('rank は要件94 と同じ', () => {
		for (const { status, rank } of STATES) expect(agentPanelRank(status), status.kind).toBe(rank);
		expect(agentPanelRank({ kind: 'future_state' })).toBe(4);
	});

	it('組の順、組の中は始めた時刻の新しい順(無いものは後)・同じなら来た順', () => {
		const at = (n: number) => NOW - n * 60_000;
		const st = (i: number) => ({ status: STATES[i].status, display: STATES[i].display });
		const rows = [
			row('idle-old', { ...st(7), started_at_ms: at(50) }),
			row('unknown', { ...st(8), started_at_ms: at(1) }),
			row('working-old', { ...st(4), started_at_ms: at(40) }),
			row('done', { ...st(5), started_at_ms: at(30) }),
			row('waiting-old', { ...st(1), started_at_ms: at(20) }),
			row('working-nostart', { ...st(4), started_at_ms: null }),
			row('idle-new', { ...st(7), started_at_ms: at(2) }),
			row('waiting-new', { ...st(0), started_at_ms: at(3) }),
			row('error', { ...st(6), started_at_ms: at(10) }),
			row('working-new', { ...st(4), started_at_ms: at(5) }),
			row('working-nostart-2', { ...st(4), started_at_ms: null }),
		];
		const before = rows.map((r) => r.key);
		const sorted = sortAgentPanelRows(rows);
		expect(sorted.map((r) => r.key)).toEqual([
			'waiting-new',
			'waiting-old',
			'working-new',
			'working-old',
			'working-nostart',
			'working-nostart-2',
			'error',
			'done',
			'idle-new',
			'idle-old',
			'unknown',
		]);
		expect(rows.map((r) => r.key), 'a new array; the input keeps its order').toEqual(before);
		expect(sorted).not.toBe(rows);
	});
});

describe('AC-102-4: 空のとき', () => {
	it('文言', () => {
		expect(AGENTS_PANEL_EMPTY_MESSAGE).toBe('No agents in this folder.');
	});
});

describe('AC-102-13: 見つからないとき・ssh の root(「+」の灰色と 1 行)', () => {
	const all = { remote: false, tmuxAvailable: true, claudeFound: true, codexFound: true };

	it('みな揃っていれば両方押せて、1 行は無い', () => {
		expect(agentPanelLaunchState(all)).toEqual({ claude: true, codex: true, notice: null });
	});

	it('tmux が無い → 両方灰色・tmux is not installed.', () => {
		expect(agentPanelLaunchState({ ...all, tmuxAvailable: false })).toEqual({ claude: false, codex: false, notice: 'tmux is not installed.' });
		expect(agentPanelLaunchState({ ...all, tmuxAvailable: false, claudeFound: false })).toEqual({
			claude: false,
			codex: false,
			notice: 'tmux is not installed.',
		});
	});

	it('claude が無い → Claude Code だけ灰色・要件94 契約11 の 1 行', () => {
		expect(agentPanelLaunchState({ ...all, claudeFound: false })).toEqual({ claude: false, codex: true, notice: 'Claude Code was not found.' });
		expect(agentPanelLaunchState({ ...all, claudeFound: false, codexFound: false })).toEqual({
			claude: false,
			codex: false,
			notice: 'Claude Code was not found.',
		});
	});

	it('codex が無い → Codex だけ灰色', () => {
		expect(agentPanelLaunchState({ ...all, codexFound: false })).toEqual({ claude: true, codex: false, notice: null });
	});

	// 要件108 ステージ2 で改め(承認済みの書き換え R4・2026-12-12 由谷): ssh の root でも「+」で作れる(契約13)。灰色はつながらない・
	// 読めないときだけ(契約14。agent-panel.req108.acceptance.test.ts)
	it('ssh の root → 両方押せる・Agents are not available for remote folders. は出さない(要件108 契約13)', () => {
		expect(AGENTS_PANEL_REMOTE_MESSAGE).toBe('Agents are not available for remote folders.');
		expect(agentPanelLaunchState({ ...all, remote: true })).toEqual({ claude: true, codex: true, notice: null });
		expect(agentPanelLaunchState({ remote: true, tmuxAvailable: false, claudeFound: false, codexFound: false })).toEqual({
			claude: true,
			codex: true,
			notice: null,
		});
	});

	it('文言は Rust・tmux のパネルと同じ綴り', () => {
		const tmuxPanel = readFileSync(resolve(REPO_ROOT, 'src/lib/tmux-panel.ts'), 'utf8');
		expect(tmuxPanel).toContain("TMUX_NOT_INSTALLED_MESSAGE = 'tmux is not installed.'");
		const agentsMod = readFileSync(resolve(REPO_ROOT, 'src-tauri/src/agents/mod.rs'), 'utf8');
		expect(agentsMod).toContain('CLAUDE_NOT_FOUND_MESSAGE: &str = "Claude Code was not found."');
	});
});

describe('AC-102-12: claude-attach のタブの 7501 は行にしない(周回0 の 3)', () => {
	it('7501 を Rust へ知らせるのは terminal と tmux のタブだけ', () => {
		expect(reportsProgramStatus('terminal')).toBe(true);
		expect(reportsProgramStatus('tmux')).toBe(true);
		expect(reportsProgramStatus('claude-attach')).toBe(false);
		for (const other of ['document', 'empty', 'web', 'branches', '', 'Terminal']) expect(reportsProgramStatus(other), other).toBe(false);
	});
});
