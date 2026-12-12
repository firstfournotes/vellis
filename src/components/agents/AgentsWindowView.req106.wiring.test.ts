/**
 * 要件106 周回2(Web の側)の受け入れテスト — 部品 `AgentsWindowView.svelte` の説明の文言に、押すと前に出る窓の名前を出す
 * (docs/requirements/req-106.md 契約4 / AC-106-5、契約6 の 1・3 / AC-106-7 の Agents の窓の側。component プロジェクト・JSDOM)。
 * ページからの配線は ./AgentsWindowPage.req106.wiring.test.ts、Rust の側(行き先と名前を決める所)は src-tauri/tests/acceptance_req106b.rs。
 * 要件103 の部品のテスト(./AgentsWindowView.req103.wiring.test.ts)は書き換えていない: `openRootKeys` だけを渡すと、今までどおりカードの名前で `Show <名前>`。
 *
 * ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
 * props を 1 つ足す(任意。渡さなくても今までどおり動く):
 * ```ts
 * rootWindowNames?: ReadonlyArray<{ key: string; name: string }>; // `agents_root_windows` の答え(行の key と、押すと前に出る窓の名前)。既定 []
 * ```
 * - root のある外の行で、key が `openRootKeys` に入っている行の説明= `Show <名前>`。名前= `rootWindowNames` のその key の `name`
 *   (worktree の窓なら worktree のフォルダ名・リポジトリの窓ならリポジトリの名前。決めるのは Rust)。
 *   その key が `rootWindowNames` に無ければ、今までどおりカードの見出しの名前(要件103 のテストの形)
 * - key が `openRootKeys` に入っていない行は、今までどおり `Open <カードの見出しの名前> in Vellis`(worktree で動く行でも、リポジトリの名前)
 * - 名前は文字として出す(マークアップにしない)。置き場(行の最初のボタンの `title`)と、Vellis の組の行・root の無い行に付けないことは今のまま
 * - 押したときに渡すのは今までどおり key だけ(`onOpenRoot(key)`)。カード分けと見出しは変えない(名前からカードを作らない)
 *
 * ## 判断の記録(test-writer 2026-12-12 周回2)
 * - 名前は別の任意の口(`rootWindowNames`)で渡す形にした。要件103 の部品のテストは `openRootKeys` だけを渡して `Show <カードの名前>` を見ていて、
 *   書き換えない(req-106.md「書き換えないもの」: 説明の名前は任意の口を足して渡す)。`openRootKeys` の形(key の一覧)も変えない
 * - 口の形は `agents_root_windows` の答えそのまま(組の一覧)にした。ページは答えを作り替えずに渡せる
 * - 文言を作る関数の形(`rootRowHint` に引数を足すか、渡す名前を替えるか)は固定しない。見える文言だけを見る
 * - key が `openRootKeys` に無いのに `rootWindowNames` にある、という食い違った渡し方のときの文言は固定しない(ページは同じ答えから両方を作る)
 *
 * ## 赤の源
 * 部品に `rootWindowNames` が無く、`Show` の後ろがいつもカードの名前なので、worktree の名前を見るテストが赤(描画自体は通る)。
 * 最初から緑(変えない動きの守り)は 5 本: 「only the repository's window is open」「no window at all」「without rootWindowNames」
 * 「a press hands over the row key」「the rows of a worktree stay in the card」(名前がカードの名前と同じ・名前を使わない・今ある配線、のどれか)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import { rootHeading } from '$lib/agents/snapshot';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';

const NOW = 1_796_700_000_000;

function row(key: string, origin: Origin, root: RowRoot | null, over: Partial<AgentRow> = {}): AgentRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key.split(':').pop() ?? key,
		cwd: root ? root.display_path : null,
		session_id: null,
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

const rr = (path: string, display_path: string): RowRoot => ({ path, display_path });

function group(root: RowRoot | null, name: string, rows: AgentRow[]): RootGroup {
	return { path: root?.path ?? null, display_path: root?.display_path ?? null, name, parent_hint: null, waiting: 0, rows };
}

function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	const places: PlaceGroup[] = [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows: roots.flatMap((g) => g.rows) }];
	return { name, places, remote, roots };
}

function snapshotOf(machines: MachineGroup[]): AgentsSnapshot {
	return {
		machines,
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

// --- This Mac: リポジトリ product-vellis のカードに、外の worktree・中の worktree・リポジトリそのものの行(カード分けは要件94 のまま) ---
const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const NOTES = rr('/Users/me/notes', '~/notes');
const RF = rr('/home/me/projects/render-farm', '~/projects/render-farm');

const VELLIS = row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV);
/** リポジトリの外の worktree(`~/ffn/works/product-vellis-feature`)で動く tmux の行。 */
const OUTSIDE = row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'feature' }, PV, { cwd: '~/ffn/works/product-vellis-feature/src' });
/** リポジトリの中の worktree(`.claude/worktrees/inner`)で動く Background の行。 */
const INSIDE = row('bg:nightly', { place: 'background', tty: null }, PV, { pid: null, cwd: '~/ffn/works/product-vellis/.claude/worktrees/inner' });
/** リポジトリそのもので動く行。 */
const IN_REPOSITORY = row('pid:4200', { place: 'app', name: 'iTerm', tty: 'ttys004' }, PV, { cwd: '~/ffn/works/product-vellis/src' });
const OTHER_REPOSITORY = row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys005' }, NOTES);
const NO_ROOT = row('pid:999', { place: 'other', tty: null }, null);
const REMOTE = row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, RF);

/** product-vellis のカードの、Vellis の組でない行。 */
const CARD_ROWS = ['pid:4102', 'bg:nightly', 'pid:4200'] as const;

const groups = () => ({
	pv: group(PV, 'product-vellis', [VELLIS, OUTSIDE, INSIDE, IN_REPOSITORY]),
	notes: group(NOTES, 'notes', [OTHER_REPOSITORY]),
	other: group(null, 'Other', [NO_ROOT]),
	rf: group(RF, 'render-farm', [REMOTE]),
});

function everything(): AgentsSnapshot {
	const g = groups();
	return snapshotOf([machine('This Mac', [g.pv, g.notes, g.other]), machine('mac-mini', [g.rf], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 })]);
}

/** `agents_root_windows` の答え(行の key → 前に出る窓の名前)を、ページが渡す 2 つの props の形にする。 */
function answer(names: Record<string, string>) {
	return {
		openRootKeys: Object.keys(names),
		rootWindowNames: Object.entries(names).map(([key, name]) => ({ key, name })),
	};
}

function renderView(snapshot: AgentsSnapshot | null, over: Record<string, unknown> = {}) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const onOpenRoot = vi.fn();
	const props = { snapshot, alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onOpenRoot, ...over };
	const utils = render(AgentsWindowView, { props: props as never });
	return { ...utils, props, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onOpenRoot };
}

const rowEl = (key: string) => screen.getByTestId(`agent-row-${key}`);
/** 行の中の最初のボタン(外の行では説明の置き場)。 */
const hint = (key: string) => rowEl(key).querySelector('button')?.getAttribute('title') ?? null;
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const cardOf = (key: string) => rowEl(key).closest('[data-testid="agents-root"]');
const cardTitles = () => Array.from(screen.getByTestId('agents-window-view').querySelectorAll('[data-testid="agents-root-title"]')).map((el) => text(el));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-106-5 — マウスを乗せたときの説明に、前に出る窓の名前
// ---------------------------------------------------------------------------

describe('AC-106-5: the words on hover name the window a press brings forward', () => {
	it("Show <worktree folder name> on a row whose worktree has a window; Show <repository name> on a row that goes to the repository's window", () => {
		renderView(
			everything(),
			answer({
				'pid:4102': 'product-vellis-feature',
				'bg:nightly': 'inner',
				'pid:4200': 'product-vellis',
				'remote:mac-mini:pid:3': 'render-farm',
			})
		);
		expect(hint('pid:4102'), 'a row in a worktree outside the repository, with a window of that worktree').toBe('Show product-vellis-feature');
		expect(hint('bg:nightly'), 'a row in a worktree inside the repository, with a window of that worktree').toBe('Show inner');
		expect(hint('pid:4200'), 'a row of the repository itself').toBe('Show product-vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Show render-farm');
		// 窓の無い root の行は今までどおり
		expect(hint('pid:630')).toBe('Open notes in Vellis');
	});

	it("only the repository's window is open: every row of its card says Show <repository name>", () => {
		renderView(everything(), answer({ 'pid:4102': 'product-vellis', 'bg:nightly': 'product-vellis', 'pid:4200': 'product-vellis' }));
		for (const key of CARD_ROWS) expect(hint(key), key).toBe('Show product-vellis');
		expect(hint('pid:630')).toBe('Open notes in Vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Open render-farm in Vellis');
	});

	it('no window at all: Open <repository name> in Vellis — the repository, also for the rows that run in a worktree', () => {
		renderView(everything(), answer({}));
		for (const key of CARD_ROWS) expect(hint(key), key).toBe('Open product-vellis in Vellis');
		expect(hint('pid:630')).toBe('Open notes in Vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Open render-farm in Vellis');
	});

	it('it is decided row by row: one row of a card names its worktree, the next the repository, a third opens a new window', () => {
		renderView(everything(), answer({ 'pid:4102': 'product-vellis-feature', 'pid:4200': 'product-vellis' }));
		expect(hint('pid:4102')).toBe('Show product-vellis-feature');
		expect(hint('pid:4200')).toBe('Show product-vellis');
		expect(hint('bg:nightly'), 'not listed: a press opens a new window of the repository').toBe('Open product-vellis in Vellis');
	});

	it('without rootWindowNames the words are those of 要件103: the name of the card', () => {
		renderView(everything(), { openRootKeys: ['pid:4102', 'bg:nightly'] });
		expect(hint('pid:4102')).toBe('Show product-vellis');
		expect(hint('bg:nightly')).toBe('Show product-vellis');
		expect(hint('pid:4200')).toBe('Open product-vellis in Vellis');
	});

	it('a listed key without an answered name keeps the name of its card, next to a key that has one', () => {
		renderView(everything(), { openRootKeys: ['pid:4102', 'bg:nightly'], rootWindowNames: [{ key: 'pid:4102', name: 'product-vellis-feature' }] });
		expect(hint('pid:4102')).toBe('Show product-vellis-feature');
		expect(hint('bg:nightly'), 'no name was answered for this key').toBe('Show product-vellis');
		expect(hint('pid:4200')).toBe('Open product-vellis in Vellis');
	});

	it('the words follow the answer as windows open and close', async () => {
		const { rerender, props } = renderView(everything(), answer({}));
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
		// リポジトリの窓が開いた
		await rerender({ ...props, ...answer({ 'pid:4102': 'product-vellis', 'bg:nightly': 'product-vellis', 'pid:4200': 'product-vellis' }) } as never);
		expect(hint('pid:4102')).toBe('Show product-vellis');
		// worktree の窓も開いた
		await rerender({ ...props, ...answer({ 'pid:4102': 'product-vellis-feature', 'bg:nightly': 'product-vellis', 'pid:4200': 'product-vellis' }) } as never);
		expect(hint('pid:4102')).toBe('Show product-vellis-feature');
		expect(hint('bg:nightly')).toBe('Show product-vellis');
		expect(hint('pid:4200')).toBe('Show product-vellis');
		// リポジトリの窓が閉じた(worktree の窓だけ)
		await rerender({ ...props, ...answer({ 'pid:4102': 'product-vellis-feature' }) } as never);
		expect(hint('pid:4102')).toBe('Show product-vellis-feature');
		expect(hint('bg:nightly')).toBe('Open product-vellis in Vellis');
		expect(hint('pid:4200')).toBe('Open product-vellis in Vellis');
		// 全部閉じた
		await rerender({ ...props, ...answer({}) } as never);
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
	});

	it('the name is shown as it is given: spaces and other scripts stay, markup characters stay text', () => {
		renderView(everything(), answer({ 'pid:4102': '<b>x</b>', 'bg:nightly': '設計メモ', 'pid:4200': 'my feature' }));
		expect(hint('pid:4102')).toBe('Show <b>x</b>');
		expect(rowEl('pid:4102').querySelector('b'), 'the name is never markup').toBeNull();
		expect(hint('bg:nightly')).toBe('Show 設計メモ');
		expect(hint('pid:4200')).toBe('Show my feature');
	});

	it('a row of the Vellis group and a row without a root get no such words, whatever the answer lists', () => {
		renderView(everything(), answer({ 'terminal:1': 'product-vellis-feature', 'pid:999': 'somewhere', 'pid:4102': 'product-vellis-feature' }));
		expect(screen.getByTestId('agent-open-terminal:1').getAttribute('title')).toBeNull();
		expect(rowEl('terminal:1').getAttribute('title')).toBeNull();
		expect(hint('pid:999'), 'a row without a root').toBeNull();
		expect(rowEl('pid:999').getAttribute('title')).toBeNull();
		expect(hint('pid:4102')).toBe('Show product-vellis-feature');
		// 説明は行の最初のボタンにだけ(行の要素そのものには付けない)
		expect(rowEl('pid:4102').getAttribute('title')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-106-7 — 渡すのは key だけ・カードは要件94 のまま
// ---------------------------------------------------------------------------

describe('AC-106-7: the view still hands over the row key only, and the cards stay those of 要件94', () => {
	it('a press hands over the row key and nothing about the window or the worktree', async () => {
		const { onOpenRoot, onMarkRead, onFocusSession } = renderView(
			everything(),
			answer({ 'pid:4102': 'product-vellis-feature', 'bg:nightly': 'inner', 'pid:4200': 'product-vellis' })
		);
		for (const key of CARD_ROWS) await fireEvent.click(rowEl(key));
		expect(onOpenRoot.mock.calls, 'one argument each: the key').toEqual(CARD_ROWS.map((key) => [key]));
		expect(onMarkRead.mock.calls).toEqual(CARD_ROWS.map((key) => [key]));
		expect(onFocusSession).not.toHaveBeenCalled();
		const sent = JSON.stringify([...onOpenRoot.mock.calls, ...onMarkRead.mock.calls]);
		for (const needle of ['product-vellis', 'inner', 'worktree', '/', '~']) {
			expect(sent, `nothing handed over contains ${needle}`).not.toContain(needle);
		}
		// Vellis の組の行は今のまま
		await fireEvent.click(screen.getByTestId('agent-open-terminal:1'));
		expect(onFocusSession).toHaveBeenCalledWith(1);
		expect(onOpenRoot).toHaveBeenCalledTimes(CARD_ROWS.length);
	});

	it('the rows of a worktree stay in the card of their repository: the names make no card and change no heading', () => {
		const g = groups();
		const headings = [g.pv, g.notes, g.other, g.rf].map((card) => rootHeading(card));
		renderView(everything(), answer({ 'pid:4102': 'product-vellis-feature', 'bg:nightly': 'inner', 'pid:4200': 'product-vellis' }));
		expect(cardTitles(), 'the cards and their headings are those of the list').toEqual(headings);
		const card = cardOf('pid:4200');
		expect(card).not.toBeNull();
		for (const key of ['terminal:1', ...CARD_ROWS]) expect(cardOf(key), `${key} is in the card of product-vellis`).toBe(card);
		expect(text(card?.querySelector('[data-testid="agents-root-title"]'))).toBe(rootHeading(g.pv));
		cleanup();
		renderView(everything(), answer({}));
		expect(cardTitles(), 'the same cards without any window').toEqual(headings);
	});
});
