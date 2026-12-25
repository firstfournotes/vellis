/**
 * 要件122 ステージ1(Agents の窓に、各セッションの中で動いているサブエージェントを出す)の受け入れテスト — 部品
 * `AgentsWindowView.svelte` の配線(AC-122-5・6・7・8・9 の画面の分。component プロジェクト・JSDOM)。
 * docs/requirements/req-122.md 契約5〜9。モック= docs/mockups/agents-subagents.html(A=開いたとき・B=畳んだとき・C=root を畳んだとき)。
 * Rust の側(読む・動いているか・3 分・入れ子・並び・親の状態)は src-tauri/tests/acceptance_req122.rs。見た目の計算値(開閉の印の向き・終わった行の
 * 薄さ・説明の 1 行)は ./AgentsWindowView.issue979.style.wiring.test.ts の「要件122」の節。
 *
 * 判定するもの:
 * - AC-122-5: 親の行の下に、サブエージェントの行がいつも(押さなくても)出る。入れ子は `parentAgentId` の木のまま(Rust が作った順に描く)。
 *   行の頭の開閉の印(`agent-twisty-<key>`・`subagent-twisty-<id>`)は、サブエージェントのある行(親の行と、子のあるサブエージェントの行)にだけあり、
 *   既定は開く(aria-expanded="true")。無い行には印の代わりに同じ幅の空き(`agent-twisty-space-<key>`・`subagent-twisty-space-<id>`)。押すと畳む・開く
 *   (Enter / Space でも)。畳んだ親の行には名前の右に `· N subagents`(N=出しているサブエージェントの行の数。4 段目より下の `+N` は数えない。1 は
 *   `· 1 subagent`)。畳んだかどうかは行ごとに窓を閉じるまで覚える(一覧が新しくなっても残る・ストレージに書かない・作り直した窓では開いている)。
 *   印を押しても行を押したことにならない。`+N` のボタン(`agent-children-*`)は無い。root の組を畳むとサブエージェントの行も出ない。
 *   4 段目より下は 3 段目の行に `+N`(`subagent-more-<id>`)
 * - AC-122-6: 1 行に 状態の印(`subagent-status-<id>`=記号だけ・状態の色のトークン)・チームの名前(`subagent-team-<id>`。あるときだけ・種類の前)・
 *   種類(`subagent-type-<id>`)・説明(`subagent-desc-<id>`)・モデル(`subagent-model-<id>`=Rust の短い名前のまま)・経過(`subagent-elapsed-<id>`=
 *   `formatAge(started_at_ms, now)`。終わったものは `formatAge(started_at_ms, finished_at_ms)`=掛かった時間)が、この順に並ぶ。行には
 *   `data-state="running|stalled|finished"`。説明などはテキストとして描く(要素にならない)
 * - AC-122-7(画面の分): 畳んだ root の見出しのまとめは Rust が付けた行の状態(子が動けば作業中)で出る
 * - AC-122-8: サブエージェントの行(どの段でも・中の文字を押しても)を押すと、親の行を押したときと同じ呼び出し
 *   (Vellis の行= `onFocusSession(session_id)`・ほかの行= `onMarkRead(key)` → `onOpenRoot(key)`)
 * - AC-122-9(画面の分): tmux・Background・Vellis のタブの行のどれでも同じ形で出る
 *
 * ## 実装への約束(名前はこのテストが決めた。implementer はこれに従う)
 * - `$lib/agents/snapshot` に `SubagentRow`(Rust の `subagents::SubagentRow` の写し。鍵= id・state・status・display・team・agent_type・
 *   description・model・started_at_ms・finished_at_ms・children・more)と `SubagentState = 'running' | 'stalled' | 'finished'` を足し、
 *   `AgentRow.children` を `SubagentRow[]` にする(`ChildRow` は使わない)。`active_children` は契約3 の動いている数(止まっている? を除く)
 * - 部品: 親の行(`agent-row-<key>`)の中に `agent-subagents-<key>`(サブエージェントの一覧)。1 つのサブエージェントの 1 行= `subagent-row-<id>`
 *   (その行だけ。子の行は中に入れず、続く `subagent-children-<id>` の一覧に入れる)。新しい .svelte を足さない(Issue #979 のテストが部品の集合を
 *   固定している。木は snippet の再帰で描く)
 * - 開閉の印は `role="button"`・`tabindex="0"`・`aria-expanded`・`aria-label`(開いている= `Hide subagents`・畳んでいる= `Show subagents`)を持ち、
 *   行の中で状態の文字より前(行の頭)に置く。`<button>` にはしない(行の最初の `<button>` は今のまま行の本体= 要件103 の説明の置き場・
 *   キーボードの入口。既存のテストが見ている)。空き(`*-twisty-space-*`)は `aria-hidden="true"`
 * - 畳んだ数 `agent-subagent-count-<key>` は名前(`agent-name-<key>`)と同じ行の、名前の後
 * - 印を押したときは `stopPropagation` する(ほかの行は `<li>` のクリックで行を押したことになるため)
 *
 * ## 赤の源
 * 部品に開閉の印・サブエージェントの行が無く、`+N`(`agent-children-*`)がまだあるので赤。`SubagentRow` の型が無いので `pnpm check` も赤。
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - `· N subagents` の N は、モックの B のとおり出しているサブエージェントの行の数(終わって 3 分以内のものと止まっている? を数え、4 段目より下の
 *   `+N` は数えない)。1 のときは Agents のパネルの `subagentLabel` と同じく `1 subagent`
 * - 経過の書き方は、行の右の経過と同じ `formatAge`(`3 min` など)にそろえた(モックの `18m`・`1m 12s` は例で「周回で決めます」とある)
 * - 状態の印は記号だけ(モックの形。文字の「Working」などは出さない)。色は行と同じ `statusColorToken`
 * - 開閉の印を `<button>` にしないのは、既存の要件103・106・109 のテストが「行の最初の button =行の本体」を見ているため(行の頭に置くと最初の button になる)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import { statusColorToken } from '$lib/agents/status-color';
import {
	formatAge,
	type AgentRow,
	type AgentsSnapshot,
	type MachineGroup,
	type Origin,
	type RootGroup,
	type RowRoot,
	type SubagentRow,
} from '$lib/agents/snapshot';

const NOW = 1_796_800_000_000;
const MIN = 60_000;

const RUNNING = { state: 'running', status: { kind: 'working', detail: null }, display: { symbol: '●', label: 'Working', detail: null } } as const;
const STALLED = { state: 'stalled', status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } } as const;
const finished = (at: number) =>
	({ state: 'finished', status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null }, finished_at_ms: at }) as const;

function sa(id: string, over: Partial<SubagentRow> = {}): SubagentRow {
	return {
		id,
		...RUNNING,
		team: null,
		agent_type: 'general-purpose',
		description: `task ${id}`,
		model: 'Sonnet 5.5',
		started_at_ms: NOW - MIN,
		finished_at_ms: null,
		children: [],
		more: 0,
		...over,
	} as SubagentRow;
}

/** モックの A: kichou-1218 が loop-item を 2 つ立て、その中で test-writer・test-runner・implementer・general-purpose → Explore、チームの reviewer。 */
function mockTree(): SubagentRow[] {
	return [
		sa('l1', {
			agent_type: 'loop-item',
			description: '要件124 を実装(Agents の窓に root を出す)',
			started_at_ms: NOW - 18 * MIN,
			children: [
				sa('tw', { agent_type: 'test-writer', description: 'AC-124-1〜6 のテストを書く', model: 'Opus 5.5', started_at_ms: NOW - 4 * MIN }),
				sa('tr', { ...finished(NOW - 2 * MIN), agent_type: 'test-runner', description: '赤を確かめる', started_at_ms: NOW - 2 * MIN - 72_000 }),
			],
		}),
		sa('l2', {
			agent_type: 'loop-item',
			description: '要件127 を実装(タイトルバーの Agents のボタン)',
			started_at_ms: NOW - 26 * MIN,
			children: [
				sa('im', { ...STALLED, agent_type: 'implementer', description: 'TitleBar に Agents のボタンを足す', model: 'Opus 5.5', started_at_ms: NOW - 34 * MIN }),
				sa('gp', {
					agent_type: 'general-purpose',
					description: 'sprite の symbol の置き場を調べる',
					started_at_ms: NOW - 2 * MIN,
					children: [sa('ex', { agent_type: 'Explore', description: 'ui-mock.html の symbol を探す', model: 'Haiku 5.5', started_at_ms: NOW - MIN, more: 2 })],
				}),
			],
		}),
		sa('rv', { team: 'alpha', agent_type: 'reviewer', description: '要件117 の受け入れ照合', model: 'Fable 5.2', started_at_ms: NOW - 9 * MIN }),
	];
}
const MOCK_IDS = ['l1', 'tw', 'tr', 'l2', 'im', 'gp', 'ex', 'rv'];

function flat(rows: readonly SubagentRow[]): SubagentRow[] {
	return rows.flatMap((r) => [r, ...flat(r.children)]);
}

const rr = (path: string, display_path: string): RowRoot => ({ path, display_path });
const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const NOTES = rr('/Users/me/notes', '~/notes');

function row(key: string, origin: Origin, root: RowRoot | null, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: root ? root.display_path : null,
		session_id: `sid-${key}`,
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

const WORKING = { status: { kind: 'working', detail: null }, display: { symbol: '●', label: 'Working', detail: null } } as const;

function rows(tree: SubagentRow[] = mockTree()) {
	return {
		tmux: row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV, { ...WORKING, name: 'kichou-1218', children: tree, active_children: 6 }),
		vellis: row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV, {
			...WORKING,
			name: 'alpha',
			children: [sa('v1', { agent_type: 'Explore', description: 'look in the tab' })],
			active_children: 1,
		}),
		bg: row('bg:nightly', { place: 'background', tty: null }, PV, { ...WORKING, pid: null, children: [sa('b1', { agent_type: 'Plan' })], active_children: 1 }),
		idle: row('pid:4200', { place: 'tmux', tty: 'ttys025', session: 'vellis-1' }, PV, { name: '要件128 の検討' }),
		notes: row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, NOTES, { ...WORKING, children: [sa('n1')], active_children: 1 }),
		codex: row('pid:5200', { place: 'tmux', tty: 'ttys026', session: 'codex' }, NOTES, { kind: 'codex', session_id: null }),
	};
}

function snapshotOf(r = rows()): AgentsSnapshot {
	const pv: RootGroup = { path: PV.path, display_path: PV.display_path, name: 'product-vellis', parent_hint: null, waiting: 0, rows: [r.tmux, r.vellis, r.bg, r.idle] };
	const notes: RootGroup = { path: NOTES.path, display_path: NOTES.display_path, name: 'notes', parent_hint: null, waiting: 0, rows: [r.notes, r.codex] };
	const mac: MachineGroup = { name: 'This Mac', places: [], remote: null, roots: [pv, notes] };
	return {
		machines: [mac],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView(snapshot: AgentsSnapshot = snapshotOf(), over: Record<string, unknown> = {}) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const onOpenRoot = vi.fn();
	const props = { snapshot, alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onOpenRoot, ...over };
	const utils = render(AgentsWindowView, { props: props as never });
	return { ...utils, props, onFocusSession, onMarkRead, onOpenRoot };
}

const tid = (id: string) => screen.queryByTestId(id);
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const subRow = (id: string) => screen.queryByTestId(`subagent-row-${id}`);
const shownSubIds = () =>
	Array.from(document.querySelectorAll('[data-testid^="subagent-row-"]')).map((el) => el.getAttribute('data-testid')!.slice('subagent-row-'.length));
const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

function rootHeadingOf(name: string): HTMLElement {
	const section = screen.getAllByTestId('agents-root').find((s) => text(s.querySelector('[data-testid="agents-root-title"]')).startsWith(name));
	expect(section, `the ${name} card`).toBeTruthy();
	return section!.querySelector('[data-testid="agents-root-heading"]') as HTMLElement;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-122-5 出し方
// ---------------------------------------------------------------------------

describe('AC-122-5: the subagent rows under their parent row', () => {
	it('they are always shown, without any press, in the tree and the order Rust sent', () => {
		renderView();
		const list = screen.getByTestId('agent-subagents-pid:4102');
		expect(screen.getByTestId('agent-row-pid:4102').contains(list), 'inside the parent row').toBe(true);
		for (const id of MOCK_IDS) expect(list.contains(subRow(id)), `${id} is in the parent's list`).toBe(true);
		const inList = Array.from(list.querySelectorAll('[data-testid^="subagent-row-"]')).map((el) => el.getAttribute('data-testid'));
		expect(inList, 'drawn as the tree is (pre-order), not sorted again').toEqual(MOCK_IDS.map((id) => `subagent-row-${id}`));
		// 入れ子: 子の行は親の行の中でなく、続く subagent-children-<id> の一覧に入る
		const l1Kids = screen.getByTestId('subagent-children-l1');
		expect(l1Kids.contains(subRow('tw')) && l1Kids.contains(subRow('tr'))).toBe(true);
		expect(l1Kids.contains(subRow('l2')) || l1Kids.contains(subRow('rv'))).toBe(false);
		expect(subRow('l1')!.contains(subRow('tw')), 'a subagent line holds only itself').toBe(false);
		expect(screen.getByTestId('subagent-children-l2').contains(screen.getByTestId('subagent-children-gp'))).toBe(true);
		expect(screen.getByTestId('subagent-children-gp').contains(subRow('ex'))).toBe(true);
		expect(tid('subagent-children-tw'), 'no list for a subagent without children').toBeNull();
	});

	it('every place gets them the same way: tmux, Background, a Vellis tab, another root (AC-122-9)', () => {
		renderView();
		for (const [key, id] of [['terminal:1', 'v1'], ['bg:nightly', 'b1'], ['pid:630', 'n1']] as const) {
			const list = screen.getByTestId(`agent-subagents-${key}`);
			expect(screen.getByTestId(`agent-row-${key}`).contains(list), key).toBe(true);
			expect(list.contains(subRow(id)), `${key} → ${id}`).toBe(true);
		}
		expect(tid('agent-subagents-pid:4200'), 'a row without subagents has no list').toBeNull();
		expect(tid('agent-subagents-pid:5200'), 'a Codex row has none').toBeNull();
	});

	it('the open / folded mark sits at the head of the rows that have subagents only; the others keep its space', () => {
		renderView();
		for (const key of ['pid:4102', 'terminal:1', 'bg:nightly', 'pid:630']) {
			const twisty = screen.getByTestId(`agent-twisty-${key}`);
			expect(twisty.getAttribute('role'), key).toBe('button');
			expect(twisty.tagName, `${key}: not a <button> (the row's first button stays the row itself)`).not.toBe('BUTTON');
			expect(twisty.getAttribute('tabindex')).toBe('0');
			expect(twisty.getAttribute('aria-expanded'), `${key}: open by default`).toBe('true');
			expect(twisty.getAttribute('aria-label')).toBe('Hide subagents');
			expect(follows(twisty, screen.getByTestId(`agent-status-${key}`)), `${key}: before the status (the head of the row)`).toBe(true);
			expect(tid(`agent-twisty-space-${key}`)).toBeNull();
		}
		for (const key of ['pid:4200', 'pid:5200']) {
			expect(tid(`agent-twisty-${key}`), `${key}: no subagents, no mark`).toBeNull();
			const space = screen.getByTestId(`agent-twisty-space-${key}`);
			expect(space.getAttribute('aria-hidden')).toBe('true');
			expect(follows(space, screen.getByTestId(`agent-status-${key}`)), `${key}: the space is where the mark would be`).toBe(true);
		}
		for (const id of ['l1', 'l2', 'gp']) {
			const twisty = screen.getByTestId(`subagent-twisty-${id}`);
			expect(twisty.getAttribute('role')).toBe('button');
			expect(twisty.getAttribute('aria-expanded'), id).toBe('true');
			expect(subRow(id)!.contains(twisty), `${id}: on its own line`).toBe(true);
			expect(follows(twisty, screen.getByTestId(`subagent-status-${id}`)), `${id}: at the head of its line`).toBe(true);
		}
		for (const id of ['tw', 'tr', 'im', 'ex', 'rv', 'v1']) {
			expect(tid(`subagent-twisty-${id}`), id).toBeNull();
			expect(screen.getByTestId(`subagent-twisty-space-${id}`).getAttribute('aria-hidden')).toBe('true');
		}
	});

	it('the parent mark folds and opens; folded, "· 8 subagents" sits after the name (the rows shown, not the +2 below)', async () => {
		renderView();
		const twisty = screen.getByTestId('agent-twisty-pid:4102');
		expect(tid('agent-subagent-count-pid:4102'), 'open: no count').toBeNull();
		await fireEvent.click(twisty);
		expect(twisty.getAttribute('aria-expanded')).toBe('false');
		expect(twisty.getAttribute('aria-label')).toBe('Show subagents');
		expect(tid('agent-subagents-pid:4102')).toBeNull();
		for (const id of MOCK_IDS) expect(subRow(id), id).toBeNull();
		const count = screen.getByTestId('agent-subagent-count-pid:4102');
		expect(text(count)).toBe('· 8 subagents');
		const name = screen.getByTestId('agent-name-pid:4102');
		expect(name.parentElement!.contains(count), 'on the name line').toBe(true);
		expect(follows(name, count), 'after the name').toBe(true);
		expect(subRow('v1'), 'the other rows stay open').not.toBeNull();

		await fireEvent.click(twisty);
		expect(twisty.getAttribute('aria-expanded')).toBe('true');
		expect(shownSubIds()).toEqual(expect.arrayContaining(MOCK_IDS));
		expect(tid('agent-subagent-count-pid:4102')).toBeNull();
	});

	it('one subagent folded is "· 1 subagent"; the keyboard folds too (Enter, Space)', async () => {
		renderView();
		const twisty = screen.getByTestId('agent-twisty-terminal:1');
		await fireEvent.keyDown(twisty, { key: 'Enter' });
		expect(twisty.getAttribute('aria-expanded')).toBe('false');
		expect(text(screen.getByTestId('agent-subagent-count-terminal:1'))).toBe('· 1 subagent');
		await fireEvent.keyDown(twisty, { key: ' ' });
		expect(twisty.getAttribute('aria-expanded')).toBe('true');
		expect(subRow('v1')).not.toBeNull();
	});

	it('a subagent row with children folds and opens the same way; the rest stays', async () => {
		renderView();
		const l1 = screen.getByTestId('subagent-twisty-l1');
		await fireEvent.click(l1);
		expect(l1.getAttribute('aria-expanded')).toBe('false');
		expect(subRow('tw')).toBeNull();
		expect(subRow('tr')).toBeNull();
		for (const id of ['l1', 'l2', 'im', 'gp', 'ex', 'rv']) expect(subRow(id), id).not.toBeNull();
		expect(screen.getByTestId('agent-twisty-pid:4102').getAttribute('aria-expanded')).toBe('true');
		await fireEvent.click(l1);
		expect(subRow('tw')).not.toBeNull();
		expect(subRow('tr')).not.toBeNull();
	});

	it('pressing a mark is not a press of the row: nothing is read, opened, focused or selected', async () => {
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView();
		for (const testId of ['agent-twisty-pid:4102', 'agent-twisty-bg:nightly', 'agent-twisty-terminal:1', 'subagent-twisty-l1', 'subagent-twisty-gp']) {
			await fireEvent.click(screen.getByTestId(testId));
			await fireEvent.click(screen.getByTestId(testId));
		}
		await fireEvent.keyDown(screen.getByTestId('agent-twisty-pid:630'), { key: 'Enter' });
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();
		expect(tid('agent-copy-pid:4102'), 'the row is not selected').toBeNull();
	});

	it('the folds are kept until the window closes: across new lists, not in the storage, open again in a new window', async () => {
		const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
		const { rerender, props, unmount } = renderView(snapshotOf(), { storage });
		await fireEvent.click(screen.getByTestId('agent-twisty-pid:4102'));
		expect(storage.setItem, 'the folds are not written anywhere').not.toHaveBeenCalled();

		// a new list: the same rows, l2 has one more child, the elapsed times moved
		const tree = mockTree();
		tree[1]!.children.push(sa('new', { started_at_ms: NOW - 10_000 }));
		await rerender({ ...props, snapshot: snapshotOf(rows(tree)), nowMs: NOW + 2_000 } as never);
		expect(screen.getByTestId('agent-twisty-pid:4102').getAttribute('aria-expanded'), 'still folded').toBe('false');
		expect(text(screen.getByTestId('agent-subagent-count-pid:4102'))).toBe('· 9 subagents');

		// a subagent row's fold is kept too
		await fireEvent.click(screen.getByTestId('agent-twisty-pid:4102'));
		await fireEvent.click(screen.getByTestId('subagent-twisty-l2'));
		await rerender({ ...props, snapshot: snapshotOf(rows(structuredClone(tree))), nowMs: NOW + 4_000 } as never);
		expect(screen.getByTestId('agent-twisty-pid:4102').getAttribute('aria-expanded')).toBe('true');
		expect(screen.getByTestId('subagent-twisty-l2').getAttribute('aria-expanded'), 'l2 is still folded').toBe('false');
		for (const id of ['im', 'gp', 'ex', 'new']) expect(subRow(id), id).toBeNull();
		expect(subRow('tw')).not.toBeNull();
		expect(storage.setItem).not.toHaveBeenCalled();

		unmount();
		renderView(snapshotOf(), { storage });
		expect(screen.getByTestId('agent-twisty-pid:4102').getAttribute('aria-expanded'), 'a new window: open').toBe('true');
		expect(screen.getByTestId('subagent-twisty-l2').getAttribute('aria-expanded')).toBe('true');
	});

	it('there is no "+N" button any more', () => {
		renderView();
		expect(document.querySelectorAll('[data-testid^="agent-children-"]')).toHaveLength(0);
		expect(document.querySelectorAll('.agent-children-toggle')).toHaveLength(0);
		const plusButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter((b) => /^\+\d+$/.test(text(b)));
		expect(plusButtons, 'no button reads +N').toHaveLength(0);
	});

	it('a folded root shows no subagent rows (req 114); its heading still sums the rows Rust made working (AC-122-7)', async () => {
		renderView();
		await fireEvent.click(rootHeadingOf('notes'));
		expect(subRow('n1')).toBeNull();
		expect(tid('agent-subagents-pid:630')).toBeNull();
		expect(subRow('l1'), 'the other root stays open').not.toBeNull();
		await fireEvent.click(rootHeadingOf('product-vellis'));
		expect(shownSubIds()).toEqual([]);
		const status = screen.getAllByTestId('agents-root-status').map(text);
		expect(status.every((s) => s === '● Working'), `the folded summaries: ${status.join(' / ')}`).toBe(true);
	});

	it('below the 3rd level, only a number on the 3rd level row: "+2"', () => {
		renderView();
		expect(text(screen.getByTestId('subagent-more-ex'))).toBe('+2');
		expect(subRow('ex')!.contains(screen.getByTestId('subagent-more-ex')), 'on the line of ex').toBe(true);
		for (const id of MOCK_IDS.filter((i) => i !== 'ex')) expect(tid(`subagent-more-${id}`), id).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-122-6 1 行の中身
// ---------------------------------------------------------------------------

describe('AC-122-6: what one subagent line shows', () => {
	it('the mark, team, type, description, model and elapsed time, in this order; the mark in the state colour', () => {
		renderView();
		for (const s of flat(mockTree())) {
			const line = subRow(s.id)!;
			const status = screen.getByTestId(`subagent-status-${s.id}`);
			expect(text(status), `${s.id}: the mark only`).toBe(s.display.symbol);
			expect(status.outerHTML, `${s.id}: ${s.state} colour`).toContain(`var(${statusColorToken(s.status)})`);
			const type = screen.getByTestId(`subagent-type-${s.id}`);
			expect(text(type)).toBe(s.agent_type);
			const desc = screen.getByTestId(`subagent-desc-${s.id}`);
			expect(text(desc)).toBe(s.description);
			const model = screen.getByTestId(`subagent-model-${s.id}`);
			expect(text(model)).toBe(s.model);
			const elapsed = screen.getByTestId(`subagent-elapsed-${s.id}`);
			const want = s.finished_at_ms === null ? formatAge(s.started_at_ms as number, NOW) : formatAge(s.started_at_ms as number, s.finished_at_ms);
			expect(text(elapsed), `${s.id}: elapsed`).toBe(want);
			const parts = [status, type, desc, model, elapsed];
			if (s.team) {
				const team = screen.getByTestId(`subagent-team-${s.id}`);
				expect(text(team)).toBe(s.team);
				parts.splice(1, 0, team);
			} else {
				expect(tid(`subagent-team-${s.id}`), `${s.id}: no team`).toBeNull();
			}
			for (const p of parts) expect(line.contains(p), `${s.id}: ${p.getAttribute('data-testid')} on its line`).toBe(true);
			for (let i = 1; i < parts.length; i++) {
				expect(follows(parts[i - 1]!, parts[i]!), `${s.id}: ${parts[i - 1]!.getAttribute('data-testid')} before ${parts[i]!.getAttribute('data-testid')}`).toBe(true);
			}
			expect(line.getAttribute('data-state'), s.id).toBe(s.state);
		}
	});

	it('the three states: ● running, ? stalled (grey), ✓ finished with the time it took', () => {
		renderView();
		expect(text(screen.getByTestId('subagent-status-tw'))).toBe('●');
		expect(screen.getByTestId('subagent-status-tw').outerHTML).toContain('var(--color-success-text)');
		expect(text(screen.getByTestId('subagent-status-im'))).toBe('?');
		expect(screen.getByTestId('subagent-status-im').outerHTML).toContain('var(--color-text-secondary)');
		expect(subRow('im')!.getAttribute('data-state')).toBe('stalled');
		expect(text(screen.getByTestId('subagent-status-tr'))).toBe('✓');
		expect(subRow('tr')!.getAttribute('data-state')).toBe('finished');
		expect(text(screen.getByTestId('subagent-elapsed-tr')), 'finished: the time it took (72 s)').toBe(formatAge(0, 72_000));
		expect(text(screen.getByTestId('subagent-elapsed-im'))).toBe(formatAge(NOW - 34 * MIN, NOW));
	});

	it('the elapsed time follows the clock; a finished one keeps the time it took', async () => {
		const { rerender, props } = renderView();
		await rerender({ ...props, nowMs: NOW + 5 * MIN } as never);
		expect(text(screen.getByTestId('subagent-elapsed-tw'))).toBe(formatAge(NOW - 4 * MIN, NOW + 5 * MIN));
		expect(text(screen.getByTestId('subagent-elapsed-tr'))).toBe(formatAge(0, 72_000));
	});

	it('untrusted text is drawn as text; a missing type, description or model leaves no text behind', () => {
		const tree = [sa('x1', { agent_type: '<b>bold</b>', description: '<img src=x onerror=alert(1)> ok', team: '<i>t</i>' }), sa('x2', { agent_type: null, description: null, model: null })];
		renderView(snapshotOf(rows(tree)));
		expect(text(screen.getByTestId('subagent-type-x1'))).toBe('<b>bold</b>');
		expect(text(screen.getByTestId('subagent-desc-x1'))).toBe('<img src=x onerror=alert(1)> ok');
		expect(text(screen.getByTestId('subagent-team-x1'))).toBe('<i>t</i>');
		expect(subRow('x1')!.querySelector('b, img, i'), 'no element made from the text').toBeNull();
		for (const part of ['type', 'desc', 'model']) {
			const el = tid(`subagent-${part}-x2`);
			expect(el === null || text(el) === '', `x2: ${part} is empty or absent`).toBe(true);
		}
		expect(text(subRow('x2'))).not.toContain('null');
	});
});

// ---------------------------------------------------------------------------
// AC-122-8 押したとき
// ---------------------------------------------------------------------------

describe('AC-122-8: a press of a subagent row is a press of its parent row', () => {
	it('outside the Vellis group: read, then the root is asked for, with the parent key — at any level, on any part of the line', async () => {
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView();
		const presses: Element[] = [subRow('l1')!, subRow('tw')!, subRow('ex')!, screen.getByTestId('subagent-desc-rv'), screen.getByTestId('subagent-more-ex')];
		for (const [i, el] of presses.entries()) {
			await fireEvent.click(el);
			expect(onMarkRead, `press ${i}`).toHaveBeenCalledTimes(i + 1);
			expect(onMarkRead).toHaveBeenLastCalledWith('pid:4102');
			expect(onOpenRoot).toHaveBeenCalledTimes(i + 1);
			expect(onOpenRoot.mock.calls.at(-1)).toEqual(['pid:4102']);
		}
		expect(onFocusSession).not.toHaveBeenCalled();
		expect(screen.getByTestId('agent-copy-pid:4102'), 'the parent row is selected as by its own press').toBeTruthy();

		await fireEvent.click(subRow('b1')!);
		expect(onMarkRead).toHaveBeenLastCalledWith('bg:nightly');
		expect(onOpenRoot).toHaveBeenLastCalledWith('bg:nightly');
	});

	it('the same calls as a press of the parent row itself', async () => {
		const parent = renderView();
		await fireEvent.click(screen.getByTestId('agent-row-pid:4102'));
		const byParent = { read: parent.onMarkRead.mock.calls, open: parent.onOpenRoot.mock.calls, focus: parent.onFocusSession.mock.calls };
		cleanup();
		const child = renderView();
		await fireEvent.click(subRow('gp')!);
		expect({ read: child.onMarkRead.mock.calls, open: child.onOpenRoot.mock.calls, focus: child.onFocusSession.mock.calls }).toEqual(byParent);
	});

	it('in the Vellis group: the tab is brought to the front (onFocusSession) as the parent row does', async () => {
		const { onFocusSession, onMarkRead, onOpenRoot } = renderView();
		await fireEvent.click(subRow('v1')!);
		expect(onFocusSession).toHaveBeenCalledTimes(1);
		expect(onFocusSession).toHaveBeenCalledWith(1);
		await fireEvent.click(screen.getByTestId('subagent-type-v1'));
		expect(onFocusSession).toHaveBeenCalledTimes(2);
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
	});
});
