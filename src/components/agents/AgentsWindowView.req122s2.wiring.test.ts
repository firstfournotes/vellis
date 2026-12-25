/**
 * 要件122 ステージ2(ssh のリモートのマシンの行にも、サブエージェントの行を出す)の受け入れテスト — 部品 `AgentsWindowView.svelte` の配線
 * (AC-122-11 の画面の分。component プロジェクト・JSDOM)。docs/requirements/req-122.md 契約10・AC-122-11。
 * Rust の側(リモートで動かす決まった形のコマンド・読み手・行への付け方・作られた時刻が取れないとき)は src-tauri/tests/acceptance_req122_stage2.rs。
 *
 * 判定するもの:
 * - AC-122-11: リモートのマシン(`remote.phase = ok`)の行(tmux・Background)にも、この Mac と同じ形でサブエージェントの行が出る
 *   (同じ testid・入れ子・開閉の印・状態の印・種類・説明・モデル・経過・畳んだ数 `· N subagents`・行を押したときと同じ呼び出し)。
 *   画面はステージ1 の描画をそのまま使う(リモートだけの分かれ道を作らない)
 * - 作られた時刻が取れない終わったもの(Linux。Rust が `started_at_ms: null` を送る): 経過(`subagent-elapsed-<id>`)を描かない(0 にしない)。
 *   ほかの部分(状態の印・種類・説明・モデル)はそのまま。この Mac の行でも同じ
 *
 * ## 実装への約束
 * - `$lib/agents/snapshot` の `SubagentRow.started_at_ms` を `number | null` にする(Rust の `Option<u64>` の写し)
 * - 部品: `started_at_ms` が null の行は `subagent-elapsed-<id>` の要素を描かない
 *
 * ## 赤の源
 * `started_at_ms: null` の行に今は経過(`formatAge(null, …)` の値)が出るので、その 1 本が赤。`SubagentRow.started_at_ms` が `number` なので、
 * このファイルの `started_at_ms: null` で `pnpm check` も赤(キャストしない)。リモートの行の描画の分は、ステージ1 の描画で既に緑の見込み
 * (画面はステージ1 のまま使うと決めたことを固定する)。
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - 経過が無いときは要素ごと描かない(空の span を残さない)。モデルの後ろの並びは変わらない
 * - リモートの行のキー・origin は要件94 の配線のテスト(AgentsWindowView.req94-remote.wiring.test.ts)と同じ形(`remote:<host>:pid:<pid>`・
 *   tty は null)。値はすべて作り物
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import {
	formatAge,
	type AgentRow,
	type AgentsSnapshot,
	type MachineGroup,
	type Origin,
	type RootGroup,
	type SubagentRow,
} from '$lib/agents/snapshot';

const NOW = 1_796_800_000_000;
const MIN = 60_000;
const HOST = 'mac-mini';
const TMUX_KEY = `remote:${HOST}:pid:3`;
const BG_KEY = `remote:${HOST}:bg:nightly`;

/** キャストしない(`started_at_ms: null` が型に合わなければ pnpm check が赤)。 */
function sub(id: string, over: Partial<SubagentRow> = {}): SubagentRow {
	const base: SubagentRow = {
		id,
		state: 'running',
		status: { kind: 'working', detail: null },
		display: { symbol: '●', label: 'Working', detail: null },
		team: null,
		agent_type: 'general-purpose',
		description: `task ${id}`,
		model: 'Sonnet 5.5',
		started_at_ms: NOW - MIN,
		finished_at_ms: null,
		children: [],
		more: 0,
	};
	return { ...base, ...over };
}

const FINISHED = { state: 'finished', status: { kind: 'done' }, display: { symbol: '✓', label: 'Done', detail: null } } as const;
const STALLED = { state: 'stalled', status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } } as const;

/** リモートの tmux の行のサブエージェント: チームのメンバーの下に test-writer → Explore、止まっている?、作られた時刻の無い終わったもの。 */
function remoteTree(): SubagentRow[] {
	return [
		sub('r-team', {
			team: 'loop-item',
			agent_type: 'loop-item',
			description: '要件の実装を進める',
			started_at_ms: NOW - 20 * MIN,
			children: [
				sub('r-tw', {
					agent_type: 'test-writer',
					description: '受け入れのテストを書く',
					model: 'Opus 5.5',
					started_at_ms: NOW - 8 * MIN,
					children: [sub('r-ex', { agent_type: 'Explore', description: '置き場を探す', model: 'Haiku 5.5', started_at_ms: NOW - 2 * MIN })],
				}),
			],
		}),
		sub('r-st', { ...STALLED, agent_type: 'implementer', description: '実装する', model: 'Opus 5.5', started_at_ms: NOW - 60 * MIN }),
		sub('r-fin', { ...FINISHED, agent_type: 'test-runner', description: '回す', started_at_ms: null, finished_at_ms: NOW - MIN }),
	];
}
const REMOTE_IDS = ['r-team', 'r-tw', 'r-ex', 'r-st', 'r-fin'];

function flat(rows: readonly SubagentRow[]): SubagentRow[] {
	return rows.flatMap((r) => [r, ...flat(r.children)]);
}

function row(key: string, origin: Origin, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'working', detail: null },
		display: { symbol: '●', label: 'Working', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: '~/projects/demo',
		session_id: `sid-${key.replace(/[^a-z0-9]/gi, '')}`,
		pid: 3,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/home/me/projects/demo', display_path: '~/projects/demo' },
		...over,
	} as AgentRow;
}

function snapshotOf(over: { remoteTmux?: Partial<AgentRow>; thisMac?: Partial<AgentRow> } = {}): AgentsSnapshot {
	const tmux = row(TMUX_KEY, { place: 'tmux', tty: null }, { name: 'render-farm', children: remoteTree(), active_children: 3, ...over.remoteTmux });
	const bg = row(BG_KEY, { place: 'background', tty: null }, { name: 'nightly', pid: null, children: [sub('r-bg', { agent_type: 'Plan' })], active_children: 1 });
	const plain = row(`remote:${HOST}:pid:4`, { place: 'tmux', tty: null }, { name: 'scraper', pid: 4, status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null } });
	const local = row('pid:4100', { place: 'tmux', tty: 'ttys024', session: 'demo' }, { name: 'local', pid: 4100, ...over.thisMac });
	const demo = (rows: AgentRow[]): RootGroup => ({ path: '/home/me/projects/demo', display_path: '~/projects/demo', name: 'demo', parent_hint: null, waiting: 0, rows });
	const mac: MachineGroup = { name: 'This Mac', places: [], remote: null, roots: [{ ...demo([local]), path: '/Users/me/demo', display_path: '~/demo' }] };
	const mini: MachineGroup = { name: HOST, places: [], remote: { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 2_000 }, roots: [demo([tmux, bg, plain])] };
	return {
		machines: [mac, mini],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView(snapshot: AgentsSnapshot = snapshotOf()) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const onOpenRoot = vi.fn();
	const props = { snapshot, alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onOpenRoot };
	render(AgentsWindowView, { props: props as never });
	return { onFocusSession, onMarkRead, onOpenRoot };
}

const tid = (id: string) => screen.queryByTestId(id);
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const subRow = (id: string) => screen.queryByTestId(`subagent-row-${id}`);
const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-122-11: the subagents of a remote row are shown as on this Mac', () => {
	it('under the remote tmux and Background rows, in the tree Rust sent; a remote row without subagents has none', () => {
		renderView();
		const list = screen.getByTestId(`agent-subagents-${TMUX_KEY}`);
		expect(screen.getByTestId(`agent-row-${TMUX_KEY}`).contains(list), 'inside the remote row').toBe(true);
		const inList = Array.from(list.querySelectorAll('[data-testid^="subagent-row-"]')).map((el) => el.getAttribute('data-testid'));
		expect(inList, 'pre-order, as Rust sent').toEqual(REMOTE_IDS.map((id) => `subagent-row-${id}`));
		expect(screen.getByTestId('subagent-children-r-team').contains(subRow('r-tw'))).toBe(true);
		expect(screen.getByTestId('subagent-children-r-tw').contains(subRow('r-ex'))).toBe(true);
		const bg = screen.getByTestId(`agent-subagents-${BG_KEY}`);
		expect(screen.getByTestId(`agent-row-${BG_KEY}`).contains(bg) && bg.contains(subRow('r-bg'))).toBe(true);
		expect(tid(`agent-subagents-remote:${HOST}:pid:4`), 'no subagents: no list').toBeNull();
		expect(tid(`agent-twisty-space-remote:${HOST}:pid:4`), 'its mark’s space, like on this Mac').not.toBeNull();
	});

	it('each line: the mark, team, type, description, model and elapsed time, in this order', () => {
		renderView();
		for (const s of flat(remoteTree()).filter((s) => s.started_at_ms !== null)) {
			const started = s.started_at_ms ?? 0;
			const line = subRow(s.id)!;
			expect(line.getAttribute('data-state'), s.id).toBe(s.state);
			const status = screen.getByTestId(`subagent-status-${s.id}`);
			expect(text(status), s.id).toBe(s.display.symbol);
			const type = screen.getByTestId(`subagent-type-${s.id}`);
			expect(text(type)).toBe(s.agent_type);
			const desc = screen.getByTestId(`subagent-desc-${s.id}`);
			expect(text(desc)).toBe(s.description);
			const model = screen.getByTestId(`subagent-model-${s.id}`);
			expect(text(model)).toBe(s.model);
			const elapsed = screen.getByTestId(`subagent-elapsed-${s.id}`);
			expect(text(elapsed), `${s.id}: elapsed`).toBe(formatAge(started, s.finished_at_ms ?? NOW));
			const parts = [status, type, desc, model, elapsed];
			if (s.team) parts.splice(1, 0, screen.getByTestId(`subagent-team-${s.id}`));
			for (const p of parts) expect(line.contains(p), `${s.id}: ${p.getAttribute('data-testid')}`).toBe(true);
			for (let i = 1; i < parts.length; i++) expect(follows(parts[i - 1]!, parts[i]!), `${s.id}: order ${i}`).toBe(true);
		}
		expect(text(screen.getByTestId('subagent-team-r-team'))).toBe('loop-item');
	});

	it('the remote row folds and opens like a row of this Mac; folded, "· 5 subagents" after the name', async () => {
		renderView();
		const twisty = screen.getByTestId(`agent-twisty-${TMUX_KEY}`);
		expect(twisty.getAttribute('aria-expanded')).toBe('true');
		await fireEvent.click(twisty);
		expect(twisty.getAttribute('aria-expanded')).toBe('false');
		for (const id of REMOTE_IDS) expect(subRow(id), id).toBeNull();
		const count = screen.getByTestId(`agent-subagent-count-${TMUX_KEY}`);
		expect(text(count)).toBe('· 5 subagents');
		expect(follows(screen.getByTestId(`agent-name-${TMUX_KEY}`), count)).toBe(true);
		expect(subRow('r-bg'), 'the other remote row stays open').not.toBeNull();
		await fireEvent.click(twisty);
		expect(subRow('r-ex')).not.toBeNull();
	});

	it('a press on a remote subagent line makes the same calls as a press on its remote row', async () => {
		const parent = renderView();
		await fireEvent.click(screen.getByTestId(`agent-row-${TMUX_KEY}`));
		const byParent = { read: parent.onMarkRead.mock.calls, open: parent.onOpenRoot.mock.calls, focus: parent.onFocusSession.mock.calls };
		expect(byParent.read.at(-1), 'the remote row is marked read by its key').toEqual([TMUX_KEY]);
		cleanup();
		const child = renderView();
		await fireEvent.click(subRow('r-ex')!);
		expect({ read: child.onMarkRead.mock.calls, open: child.onOpenRoot.mock.calls, focus: child.onFocusSession.mock.calls }).toEqual(byParent);
	});
});

describe('AC-122-11: a finished subagent without a creation time (started_at_ms null) shows no elapsed time', () => {
	it('on a remote row: no elapsed element (never "0 s"); the mark, type, description and model are still there', () => {
		renderView();
		const line = subRow('r-fin')!;
		expect(line.getAttribute('data-state')).toBe('finished');
		expect(tid('subagent-elapsed-r-fin'), 'no elapsed time when the start is not known').toBeNull();
		expect(text(line)).not.toContain(formatAge(0, 0));
		for (const part of ['status', 'type', 'desc', 'model']) expect(line.contains(screen.getByTestId(`subagent-${part}-r-fin`)), part).toBe(true);
		expect(text(screen.getByTestId('subagent-model-r-fin'))).toBe('Sonnet 5.5');
		expect(text(screen.getByTestId('subagent-elapsed-r-st')), 'a stalled one with a start keeps its time').toBe(formatAge(NOW - 60 * MIN, NOW));
	});

	it('on a row of this Mac too (the same drawing)', () => {
		const tree = [sub('l-fin', { ...FINISHED, started_at_ms: null, finished_at_ms: NOW - MIN }), sub('l-run', { started_at_ms: NOW - 3 * MIN })];
		renderView(snapshotOf({ thisMac: { children: tree, active_children: 1 } }));
		expect(subRow('l-fin')).not.toBeNull();
		expect(tid('subagent-elapsed-l-fin')).toBeNull();
		expect(text(screen.getByTestId('subagent-elapsed-l-run'))).toBe(formatAge(NOW - 3 * MIN, NOW));
	});
});
