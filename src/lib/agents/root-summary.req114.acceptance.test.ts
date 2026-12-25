/**
 * 要件114(Agents の窓で root の組を畳んだとき、root の見出しの横に、組の中のセッションをまとめた状態を出す)の受け入れテスト —
 * まとめた状態を決める純関数 `rootSummary`(unit プロジェクト)。
 * 正本= docs/requirements/req-114.md の契約2(決め方)・契約3(見た目)・契約4(数の表示)と AC-114-1・AC-114-3・AC-114-4。
 * 部品の配線(畳んだときだけ出る・色・幅・取り直し)は src/components/agents/AgentsWindowView.req114.wiring.test.ts、
 * 実機は tests/e2e/specs/req114-root-summary-gate.e2e.ts(`scripts/gate-device/run-gate-spec.sh req114`)。
 *
 * 判定するもの:
 * - AC-114-1(契約2): 組の行(`group.rows`)の状態から、次の順で最初に当てはまる行を代表にする
 *   1. 待ち(needs_permission・needs_answer・sign_in_required・needs_you)が 1 つでもあれば、並びの先頭の待ちの行
 *      (種類が 2 つ以上でも、並びの先頭の待ちの行の種類)
 *   2. working が 1 つでもあれば、並びの先頭の working の行
 *   3. error が 1 つでもあれば並びの先頭の error の行(done と両方あっても Error)、なければ並びの先頭の done の行
 *   4. idle が 1 つでもあれば idle の行(残りが unknown でも Idle)
 *   5. 全部 unknown・行が 0 → 出さない(null)
 * - AC-114-3: 返すのは代表の行の `status` と `display`(記号・語・詳細)そのもの。kind から作り直さない
 * - 行だけを数える(サブエージェント= `children` は見ない)。知らない kind は unknown と同じ(数えない)
 * - 純関数: 引数を書き換えない・同じ引数に同じ答え
 * - AC-114-4(見張り): `rootHeading(group)` は今のまま(`<名前> (<行の数> · <待ちの数> waiting)` / `<名前> (<行の数>)`)
 * - 1 か所: Agents の窓(`AgentsWindowView.svelte`)がこの関数で決め、`data-testid="agents-root-status"` に出す。
 *   ほかの画面(Agents のパネル・Sessions のパネル・Dashboard・マシンの見出し)の .svelte は使わない(含まない・契約6)
 *
 * ## 公開の形(implementer はこれに合わせる。`./snapshot` から export)
 * - `export function rootSummary(group: RootGroup): { status: RowStatus; display: StatusDisplay } | null`
 *   (`src/lib/agents/agent-panel.ts` は書き換えない。順位の決まりは `snapshot.ts` の中に持つ)
 *
 * ## 赤の源(実装の前)
 * `./snapshot` に `rootSummary` が無いので呼び出しで赤(`rootHeading` の見張りの 1 件だけは最初から緑)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 「組の中の行」= `group.rows`(数の表示の `<行の数>` と同じ)。`children` は数えない(Rust が、動いている子のある idle の親を
 *   working にして渡す= `effective_status`)
 * - 代表の行は、どの順位でも「並びの先頭のその状態の行」(契約2 が決めているのは待ちだけ。working・error・done・idle も同じ決まりにそろえた。
 *   見出しに出すのは記号と語だけなので、同じ状態の行のどれを代表にしても画面は同じ)
 * - 知らない kind(将来の状態)は unknown と同じに扱う(`agentPanelRank`・`statusColorToken` と同じ考え方)
 * - Rust の `rank()`(table.rs)の走査は書かない(行の並びのコードは要件109 ステージ1 が触るので、ぶつかりを増やさない。決め方は契約2 に全部書いてある)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { rootHeading, rootSummary, type AgentRow, type RootGroup, type RowStatus, type StatusDisplay, type SubagentRow } from './snapshot';

const REPO_ROOT = resolve(__dirname, '../../..');
const VIEW_FILE = resolve(REPO_ROOT, 'src/components/agents/AgentsWindowView.svelte');

interface State {
	status: RowStatus;
	display: StatusDisplay;
}

/** The states as Rust sends them (`status`) with Rust's `display()` of each. */
const S = {
	permission: { status: { kind: 'needs_permission' }, display: { symbol: '◆', label: 'Needs permission', detail: null } },
	answer: { status: { kind: 'needs_answer' }, display: { symbol: '◆', label: 'Needs an answer', detail: null } },
	signIn: { status: { kind: 'sign_in_required' }, display: { symbol: '◆', label: 'Sign-in required', detail: null } },
	you: { status: { kind: 'needs_you', detail: 'sandbox request' }, display: { symbol: '◆', label: 'Needs you', detail: 'sandbox request' } },
	youPlain: { status: { kind: 'needs_you', detail: null }, display: { symbol: '◆', label: 'Needs you', detail: null } },
	working: { status: { kind: 'working', detail: 40 }, display: { symbol: '●', label: 'Working', detail: '40%' } },
	workingPlain: { status: { kind: 'working', detail: null }, display: { symbol: '●', label: 'Working', detail: null } },
	done: { status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } },
	error: { status: { kind: 'error', detail: 'build failed' }, display: { symbol: '✕', label: 'Error', detail: 'build failed' } },
	errorPlain: { status: { kind: 'error', detail: null }, display: { symbol: '✕', label: 'Error', detail: null } },
	idle: { status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null } },
	unknown: { status: { kind: 'unknown', detail: 'zzz' }, display: { symbol: '?', label: 'Unknown', detail: 'zzz' } },
	unknownPlain: { status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } },
} satisfies Record<string, State>;

const WAITING_KINDS = ['needs_permission', 'needs_answer', 'sign_in_required', 'needs_you'];

function row(key: string, state: State, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: null },
		status: state.status,
		display: state.display,
		name: key,
		cwd: '~/w/product-vellis',
		session_id: null,
		pid: null,
		started_at_ms: null,
		changed_at_ms: 0,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/Users/me/w/product-vellis', display_path: '~/w/product-vellis' },
		...over,
	};
}

/** A root group of rows in the given states, in the given order (the waiting count as Rust counts it: the rows of rank 0). */
function groupOf(states: readonly State[], over: Partial<RootGroup> = {}): RootGroup {
	const rows = states.map((s, i) => row(`r${i}`, s));
	return {
		path: '/Users/me/w/product-vellis',
		display_path: '~/w/product-vellis',
		name: 'product-vellis',
		parent_hint: null,
		waiting: rows.filter((r) => WAITING_KINDS.includes(r.status.kind)).length,
		rows,
		...over,
	};
}

const summaryOf = (states: readonly State[]) => rootSummary(groupOf(states));
const exactly = (state: State) => ({ status: state.status, display: state.display });

function deepFreeze<T>(value: T): T {
	if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const v of Object.values(value)) deepFreeze(v);
	}
	return value;
}

// ---------------------------------------------------------------------------
// AC-114-1 — 契約2 の決め方
// ---------------------------------------------------------------------------

describe('AC-114-1 (契約2-1): a waiting row comes before everything else', () => {
	it.each([
		['needs_permission', S.permission],
		['needs_answer', S.answer],
		['sign_in_required', S.signIn],
		['needs_you (with a detail)', S.you],
		['needs_you (no detail)', S.youPlain],
	])('%s next to working, done, error, idle and unknown rows: that waiting row', (_name, waiting) => {
		expect(summaryOf([waiting, S.working, S.done, S.error, S.idle, S.unknown])).toEqual(exactly(waiting));
		expect(summaryOf([waiting, S.unknown])).toEqual(exactly(waiting));
		expect(summaryOf([waiting])).toEqual(exactly(waiting));
	});

	it('one waiting row among many others is enough', () => {
		expect(summaryOf([S.answer, S.working, S.working, S.done, S.idle, S.idle, S.idle, S.unknown])).toEqual(exactly(S.answer));
	});

	it('two kinds of waiting or more: the kind of the first waiting row in the group’s order', () => {
		expect(summaryOf([S.answer, S.permission, S.you, S.working])).toEqual(exactly(S.answer));
		expect(summaryOf([S.permission, S.answer, S.idle])).toEqual(exactly(S.permission));
		expect(summaryOf([S.signIn, S.you, S.permission])).toEqual(exactly(S.signIn));
		expect(summaryOf([S.you, S.signIn, S.answer, S.permission, S.error])).toEqual(exactly(S.you));
	});

	it('the first waiting row in the order given, also when the rows are not in rank order (a machine without roots keeps the places’ order)', () => {
		expect(summaryOf([S.idle, S.working, S.you, S.permission])).toEqual(exactly(S.you));
		expect(summaryOf([S.unknown, S.done, S.error, S.permission, S.answer])).toEqual(exactly(S.permission));
	});
});

describe('AC-114-1 (契約2-2): nobody waits and a row is working: Working', () => {
	it('working next to error, done, idle and unknown rows', () => {
		expect(summaryOf([S.working, S.error, S.done, S.idle, S.unknown])).toEqual(exactly(S.working));
		expect(summaryOf([S.workingPlain])).toEqual(exactly(S.workingPlain));
	});

	it('one working row among idle rows is enough; its place in the order does not matter', () => {
		expect(summaryOf([S.workingPlain, S.idle, S.idle, S.idle, S.idle, S.idle])).toEqual(exactly(S.workingPlain));
		expect(summaryOf([S.done, S.idle, S.unknown, S.error, S.workingPlain])).toEqual(exactly(S.workingPlain));
	});

	it('several working rows: the first of them in the group’s order', () => {
		expect(summaryOf([S.working, S.workingPlain, S.idle])).toEqual(exactly(S.working));
		expect(summaryOf([S.workingPlain, S.working, S.idle])).toEqual(exactly(S.workingPlain));
	});
});

describe('AC-114-1 (契約2-3): nobody waits or works: Error when a row is error, otherwise Done when a row is done', () => {
	it('error and done together: Error (in either order)', () => {
		expect(summaryOf([S.done, S.error, S.idle])).toEqual(exactly(S.error));
		expect(summaryOf([S.error, S.done, S.idle])).toEqual(exactly(S.error));
		expect(summaryOf([S.done, S.done, S.done, S.errorPlain])).toEqual(exactly(S.errorPlain));
	});

	it('error next to idle and unknown rows, and alone: Error; several error rows: the first of them', () => {
		expect(summaryOf([S.error, S.idle, S.unknown])).toEqual(exactly(S.error));
		expect(summaryOf([S.errorPlain])).toEqual(exactly(S.errorPlain));
		expect(summaryOf([S.errorPlain, S.error, S.idle])).toEqual(exactly(S.errorPlain));
		expect(summaryOf([S.error, S.errorPlain, S.idle])).toEqual(exactly(S.error));
	});

	it('done with the rest idle: Done; with the rest idle or unknown: Done; alone: Done', () => {
		expect(summaryOf([S.done, S.idle])).toEqual(exactly(S.done));
		expect(summaryOf([S.done, S.idle, S.idle, S.idle])).toEqual(exactly(S.done));
		expect(summaryOf([S.done, S.idle, S.unknown])).toEqual(exactly(S.done));
		expect(summaryOf([S.done])).toEqual(exactly(S.done));
		expect(summaryOf([S.idle, S.unknown, S.done])).toEqual(exactly(S.done));
	});
});

describe('AC-114-1 (契約2-4): only idle rows, or idle next to unknown rows: Idle', () => {
	it('every row idle', () => {
		expect(summaryOf([S.idle])).toEqual(exactly(S.idle));
		expect(summaryOf([S.idle, S.idle, S.idle])).toEqual(exactly(S.idle));
	});

	it('idle and unknown rows: Idle (an unknown row is not counted)', () => {
		expect(summaryOf([S.idle, S.unknown])).toEqual(exactly(S.idle));
		expect(summaryOf([S.unknown, S.unknownPlain, S.idle])).toEqual(exactly(S.idle));
	});
});

describe('AC-114-1 (契約2-5): every row unknown, or no row: nothing', () => {
	it('every row unknown: null', () => {
		expect(summaryOf([S.unknown])).toBeNull();
		expect(summaryOf([S.unknown, S.unknownPlain, S.unknown])).toBeNull();
	});

	it('no row: null', () => {
		expect(summaryOf([])).toBeNull();
		expect(rootSummary(groupOf([], { path: null, display_path: null, name: 'Other' }))).toBeNull();
	});

	it('a kind the window does not know is counted like unknown', () => {
		const paused: State = { status: { kind: 'paused' }, display: { symbol: '?', label: 'Unknown', detail: 'paused' } };
		expect(summaryOf([paused])).toBeNull();
		expect(summaryOf([paused, paused])).toBeNull();
		expect(summaryOf([paused, S.idle])).toEqual(exactly(S.idle));
		expect(summaryOf([paused, S.done])).toEqual(exactly(S.done));
	});
});

describe('AC-114-1: the rows of the group are what is counted (the same rows as the count in the heading)', () => {
	// 要件122 で改めた(2026-12-21・期待を変えない整理): 子の形を 7501 の `ChildRow` から meta.json の `SubagentRow` に。子の状態を親に映すのは
	// Rust(effective_status)で、TS のまとめは行の status だけを見る(この期待は変わらない)。
	const child = (id: string, state: State): SubagentRow => ({
		id,
		state: 'running',
		status: state.status,
		display: state.display,
		team: null,
		agent_type: 'general-purpose',
		description: id,
		model: null,
		started_at_ms: 0,
		finished_at_ms: null,
		children: [],
		more: 0,
	});

	it('the sub-agents of a row (children) are not looked at', () => {
		const idleParent = row('p1', S.idle, { children: [child('c1', S.permission), child('c2', S.working), child('c3', S.error)], active_children: 3 });
		expect(rootSummary(groupOf([], { rows: [idleParent] }))).toEqual(exactly(S.idle));
		const unknownParent = row('p2', S.unknown, { children: [child('c4', S.working), child('c5', S.done)], active_children: 2 });
		expect(rootSummary(groupOf([], { rows: [unknownParent] }))).toBeNull();
		const doneParent = row('p3', S.done, { children: [child('c6', S.answer)], active_children: 1 });
		expect(rootSummary(groupOf([], { rows: [doneParent, row('p4', S.idle)] }))).toEqual(exactly(S.done));
	});

	it('Other (no path) and a root with a parent hint are decided the same way', () => {
		expect(rootSummary(groupOf([S.you, S.idle], { path: null, display_path: null, name: 'Other' }))).toEqual(exactly(S.you));
		expect(rootSummary(groupOf([S.done, S.idle], { parent_hint: '~/old' }))).toEqual(exactly(S.done));
	});
});

// ---------------------------------------------------------------------------
// AC-114-3 — 代表の行の status と display をそのまま返す
// ---------------------------------------------------------------------------

describe('AC-114-3: the summary is the representative row’s own status and display', () => {
	it('symbol, label and detail are the row’s (Rust’s display), not rebuilt from the kind', () => {
		const made: State = { status: { kind: 'working', detail: 87 }, display: { symbol: '※', label: 'Travaille', detail: '87 %' } };
		expect(summaryOf([made, S.idle])).toEqual(exactly(made));
		const waitingMade: State = { status: { kind: 'needs_answer' }, display: { symbol: '◇', label: 'A question for you', detail: null } };
		expect(summaryOf([waitingMade, S.working])).toEqual(exactly(waitingMade));
	});

	it('the result has the two parts a row’s status is drawn from: status (for the colour) and display (symbol + label)', () => {
		const got = summaryOf([S.error, S.done]);
		expect(got).not.toBeNull();
		expect(got?.status.kind).toBe('error');
		expect(got?.display.symbol).toBe('✕');
		expect(got?.display.label).toBe('Error');
	});
});

// ---------------------------------------------------------------------------
// 純関数
// ---------------------------------------------------------------------------

describe('要件114: rootSummary is a pure function', () => {
	it('does not change the group or its rows (a frozen group is read without an error)', () => {
		const group = groupOf([S.idle, S.unknown, S.done, S.error, S.working, S.you, S.permission]);
		const before = JSON.stringify(group);
		deepFreeze(group);
		expect(rootSummary(group)).toEqual(exactly(S.you));
		expect(JSON.stringify(group)).toBe(before);
	});

	it('the same group gives the same answer', () => {
		const group = groupOf([S.done, S.idle, S.unknown]);
		expect(rootSummary(group)).toEqual(rootSummary(group));
		expect(rootSummary(group)).toEqual(exactly(S.done));
	});
});

// ---------------------------------------------------------------------------
// AC-114-4 — 数の表示は今のまま(見張り)
// ---------------------------------------------------------------------------

describe('AC-114-4 (guard): rootHeading is what it was', () => {
	it('"<name> (<rows> · <waiting> waiting)" / "<name> (<rows>)" for every kind of group; no state word in it', () => {
		expect(rootHeading(groupOf([S.answer, S.permission, S.working, S.idle]))).toBe('product-vellis (4 · 2 waiting)');
		expect(rootHeading(groupOf([S.working, S.error, S.done, S.idle]))).toBe('product-vellis (4)');
		expect(rootHeading(groupOf([S.done, S.error, S.idle]))).toBe('product-vellis (3)');
		expect(rootHeading(groupOf([S.done, S.idle, S.unknown]))).toBe('product-vellis (3)');
		expect(rootHeading(groupOf([S.idle, S.idle]))).toBe('product-vellis (2)');
		expect(rootHeading(groupOf([S.unknown, S.unknown]))).toBe('product-vellis (2)');
		expect(rootHeading(groupOf([]))).toBe('product-vellis (0)');
		expect(rootHeading(groupOf([S.you], { path: null, display_path: null, name: 'Other' }))).toBe('Other (1 · 1 waiting)');
	});
});

// ---------------------------------------------------------------------------
// 1 か所 — 部品がこの関数で決める
// ---------------------------------------------------------------------------

describe('要件114: the Agents window decides the folded root’s state with this function', () => {
	const view = readFileSync(VIEW_FILE, 'utf8')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/\/\*[\s\S]*?\*\//g, '');

	it('AgentsWindowView.svelte calls rootSummary and draws data-testid="agents-root-status"', () => {
		expect(view, 'the view calls rootSummary (one place for the rule of 契約2)').toMatch(/\brootSummary\(/);
		expect(view, 'data-testid="agents-root-status"').toContain('data-testid="agents-root-status"');
		expect(view, 'the colour still comes from statusColorToken').toContain('statusColorToken(');
	});

	it('含まない・契約6: no other screen draws the summary (the Agents panel, the Sessions panel, the Dashboard and the machine headings stay)', () => {
		const svelteFiles = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
				const p = join(dir, e.name);
				return e.isDirectory() ? svelteFiles(p) : e.name.endsWith('.svelte') ? [p] : [];
			});
		const users = svelteFiles(resolve(REPO_ROOT, 'src'))
			.filter((f) => /\brootSummary\b|agents-root-status/.test(readFileSync(f, 'utf8')))
			.map((f) => relative(REPO_ROOT, f));
		expect(users, 'only the Agents window').toEqual(['src/components/agents/AgentsWindowView.svelte']);
	});
});
