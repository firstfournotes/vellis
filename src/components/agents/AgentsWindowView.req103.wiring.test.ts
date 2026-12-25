/**
 * 要件103 周回2(Web の側)の受け入れテスト — 部品 `AgentsWindowView.svelte` の配線と説明の文言
 * (docs/requirements/req-103.md 契約1・3 の 2・4 の 1 / AC-103-2・AC-103-5・AC-103-7。component プロジェクト・JSDOM)。
 *
 * ## 実装への約束(全文は src/lib/agents/agent-root.req103.acceptance.test.ts の冒頭。ここは部品の分)
 * props を 2 つ足す(どちらも任意。渡さなくても今までどおり動く):
 * ```ts
 * onOpenRoot?: (key: string) => void;      // root のある外の行が押された: その root の Vellis の窓を開く(あれば前に出す)
 * openRootKeys?: readonly string[];         // 押すと既にある窓が前に出る行の key(`agents_root_windows` の答え)。既定 []
 * ```
 * - root のある外の行= Vellis の組でない行で、Other でないカード(`RootGroup.path !== null`)に入っている行。This Mac・リモート・薄い行とも同じ。
 *   押すと、今の選ぶ動き(選ぶ・`onMarkRead(key)`・Copy が出る)の後に `onOpenRoot?.(key)` を 1 回(引数は key だけ)。押すたびに呼ぶ
 * - 行の中の最初のボタン(キーボードの入口)を押しても 1 回。サブエージェントの行(`agent-children-list-<key>` の中)を押すと親の行と同じ。
 *   `+N`(`agent-children-<key>`)と Copy(`agent-copy-<key>`)は今までどおり(行を押したことにしない)
 *   → 要件122 で改めた(2026-12-21・仕様の変更に合わせる): `+N` は無くなり、行の頭の開閉の印(`agent-twisty-<key>`)が行を押したことにしない。
 *   サブエージェントの行は `agent-subagents-<key>` の中の `subagent-row-<id>`(要件122 契約5・8)
 * - Vellis の組の行(`agent-open-<key>`)は今のまま `onFocusSession(session_id)` だけ。root の無い行(Other のカード)は今のまま既読だけ
 * - 外の行に `data-testid="agent-open-<key>"` を付けない
 * - 説明: root のある外の行の**最初のボタン**の `title` = `rootRowHint(<カードの名前>, openRootKeys.includes(key))`
 *   = `Open <名前> in Vellis` / `Show <名前>`。行の `<li>`・Vellis の組の行・root の無い行・`+N`・Copy には付けない
 *
 * ## 判断の記録(test-writer 2026-12-11 周回2)
 * - 既読が先・開くのが後の順を固定した(契約1「既読にしたうえで」)
 * - 同じ行を続けて押したら、そのたびに開く(2 回目は既にある窓が前に出る)。選んだ行をもう一度押しても同じ
 * - Vellis の組の行のサブエージェントの行は今のまま(押しても何も起きない)とし、新しい assert を足さない(契約1 の 1「今のまま」)
 * - つながらないリモートの薄い行も同じに扱う(開くかどうか・開けなかったときの知らせは Rust と新しい窓が決める=契約1 の 5)
 * - 説明の出し分けは行の key ごと(`openRootKeys` に入っている行だけ `Show …`)。root の名前はカードの見出しの名前そのまま
 *   (同じ名前の root に付く親フォルダの添え字は入れない)
 *
 * ## 赤の源
 * 部品に `onOpenRoot`・`openRootKeys` が無く、外の行のボタンに `title` も無いので赤(描画自体は通る)。`$lib/agents/agent-root` が無い間は import で赤。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import { rootRowHint } from '$lib/agents/agent-root';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot, SubagentRow } from '$lib/agents/snapshot';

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

function group(root: RowRoot | null, name: string, rows: AgentRow[], waiting = 0, parent_hint: string | null = null): RootGroup {
	return { path: root?.path ?? null, display_path: root?.display_path ?? null, name, parent_hint, waiting, rows };
}

/** The place groups Rust still sends next to the roots (data only; the screen does not draw them). */
function placesOf(rows: AgentRow[]): PlaceGroup[] {
	return [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }];
}

function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	return { name, places: placesOf(roots.flatMap((g) => g.rows)), remote, roots };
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

// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・5・6・(j)): 子の行は 7501 の子の記録(`ChildRow`)から
// `meta.json` のサブエージェント(`SubagentRow`)に変わった。2 つ目は止まっている?(動いている数に入らない)。
const subagent = (id: string, description: string, over: Partial<SubagentRow> = {}): SubagentRow => ({
	id,
	state: 'running',
	status: { kind: 'working', detail: null },
	display: { symbol: '●', label: 'Working', detail: null },
	team: null,
	agent_type: 'general-purpose',
	description,
	model: 'Sonnet 5.5',
	started_at_ms: NOW - 120_000,
	finished_at_ms: null,
	children: [],
	more: 0,
	...over,
});
const children: SubagentRow[] = [
	subagent('a9aeeda4f2c9349db', 'Reply with ok'),
	subagent('eu-west', 'EU West', { state: 'stalled', status: { kind: 'unknown', detail: null }, display: { symbol: '?', label: 'Unknown', detail: null } }),
];

// --- This Mac ---------------------------------------------------------------
const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const NOTES = rr('/Users/me/notes', '~/notes');

const VELLIS = row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV, {
	children,
	active_children: 1,
});
const TMUX = row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV, { children, active_children: 1 });
const BACKGROUND = row('bg:nightly', { place: 'background', tty: null }, PV, { pid: null });
const ITERM = row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, NOTES);
const ELSEWHERE = row('pid:700', { place: 'other', tty: 'ttys009' }, NOTES);
const NO_ROOT = row('pid:999', { place: 'other', tty: null }, null);
const NO_ROOT_BG = row('bg:lost', { place: 'background', tty: null }, null, { pid: null });

/** root のある外の行(This Mac)。 */
const ROOTED = ['pid:4102', 'bg:nightly', 'pid:630', 'pid:700'] as const;
/** root の無い行(Other のカード)。 */
const ROOTLESS = ['pid:999', 'bg:lost'] as const;

const thisMac = () =>
	machine('This Mac', [group(PV, 'product-vellis', [VELLIS, TMUX, BACKGROUND], 0), group(NOTES, 'notes', [ITERM, ELSEWHERE], 0), group(null, 'Other', [NO_ROOT, NO_ROOT_BG], 0)]);

// --- リモート ---------------------------------------------------------------
const RF = rr('/home/me/projects/render-farm', '~/projects/render-farm');
const CI = rr('/home/me/src/ci-fix', '~/src/ci-fix');
const REMOTE_TMUX = row('remote:mac-mini:pid:3', { place: 'tmux', tty: null }, RF);
const REMOTE_BG = row('remote:mac-mini:bg:nightly', { place: 'background', tty: null }, RF, { pid: null });
const REMOTE_NO_ROOT = row('remote:mac-mini:pid:9', { place: 'other', tty: null }, null);
const REMOTE_STALE = row('remote:build-server:pid:7', { place: 'tmux', tty: null }, CI);

const macMini = () =>
	machine('mac-mini', [group(RF, 'render-farm', [REMOTE_TMUX, REMOTE_BG], 0), group(null, 'Other', [REMOTE_NO_ROOT], 0)], {
		phase: { kind: 'ok' },
		stale: false,
		as_of_ms: NOW - 5_000,
	});
const buildServer = () =>
	machine('build-server', [group(CI, 'ci-fix', [REMOTE_STALE], 0)], { phase: { kind: 'cant_connect', reason: 'Connection timed out.' }, stale: true, as_of_ms: NOW - 600_000 });

const everything = () => snapshotOf([thisMac(), macMini(), buildServer()]);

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
/** 行の中の最初のボタン(外の行ではキーボードの入口・説明の置き場。Vellis の組の行では `agent-open-<key>`)。 */
function mainButton(key: string): HTMLButtonElement {
	const button = rowEl(key).querySelector('button');
	expect(button, `the row ${key} has a button`).not.toBeNull();
	return button as HTMLButtonElement;
}
const hint = (key: string) => mainButton(key).getAttribute('title');
const lastOrder = (fn: ReturnType<typeof vi.fn>) => fn.mock.invocationCallOrder.at(-1) ?? -1;
const HINT = /^(?:Open .+ in Vellis|Show .+)$/;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-103-2 — 押したときの配線
// ---------------------------------------------------------------------------

describe('AC-103-2: what a press of a row does', () => {
	it('a row with a root outside the Vellis group: it is marked read, then its root is asked for — once, with the row key and nothing else', async () => {
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView(everything());
		let presses = 0;
		for (const key of ROOTED) {
			await fireEvent.click(rowEl(key));
			presses += 1;
			expect(onMarkRead, key).toHaveBeenCalledTimes(presses);
			expect(onMarkRead).toHaveBeenLastCalledWith(key);
			expect(onOpenRoot, key).toHaveBeenCalledTimes(presses);
			expect(onOpenRoot.mock.calls.at(-1), `${key}: the key only (no path, root or host)`).toEqual([key]);
			expect(lastOrder(onMarkRead), `${key}: read first, then open`).toBeLessThan(lastOrder(onOpenRoot));
		}
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	it('every press asks again: a second press of the selected row brings the window forward once more', async () => {
		const { onOpenRoot, onMarkRead } = renderView(everything());
		await fireEvent.click(rowEl('pid:4102'));
		await fireEvent.click(rowEl('pid:4102'));
		expect(onOpenRoot).toHaveBeenCalledTimes(2);
		expect(onOpenRoot.mock.calls).toEqual([['pid:4102'], ['pid:4102']]);
		expect(onMarkRead).toHaveBeenCalledTimes(2);
	});

	it('a row of the Vellis group is as before: onFocusSession with its terminal session, and no root is asked for', async () => {
		const { onFocusSession, onOpenRoot, onMarkRead } = renderView(everything());
		const open = screen.getByTestId('agent-open-terminal:1');
		expect(open.tagName).toBe('BUTTON');
		await fireEvent.click(open);
		expect(onFocusSession).toHaveBeenCalledTimes(1);
		expect(onFocusSession).toHaveBeenCalledWith(1);
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onMarkRead).not.toHaveBeenCalled();
	});

	it('a row without a root (the Other card) is as before: read, selected, Copy — and no root is asked for', async () => {
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView(everything());
		for (const key of ROOTLESS) {
			await fireEvent.click(rowEl(key));
			expect(onMarkRead).toHaveBeenLastCalledWith(key);
			expect(screen.getByTestId(`agent-copy-${key}`)).toBeTruthy();
		}
		expect(onMarkRead).toHaveBeenCalledTimes(ROOTLESS.length);
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	it("the row's own button (the way in for the keyboard) counts as one press", async () => {
		const { onMarkRead, onOpenRoot } = renderView(everything());
		await fireEvent.click(mainButton('pid:630'));
		expect(onMarkRead).toHaveBeenCalledTimes(1);
		expect(onMarkRead).toHaveBeenCalledWith('pid:630');
		expect(onOpenRoot).toHaveBeenCalledTimes(1);
		expect(onOpenRoot).toHaveBeenCalledWith('pid:630');
	});

	// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約5・8・(c)): 前の期待= `+N`(`agent-children-pid:4102`・`+2`)を
	// 押すと子の一覧(`agent-children-list-pid:4102`)が開き(行を押したことにならない)、子の行を押すと親の行と同じ・もう一度 `+N` で閉じる。
	// 後の期待= サブエージェントの行は押さなくても出ている。行の頭の開閉の印(`agent-twisty-pid:4102`)で畳む・開き、印は行を押したことにならない。
	// サブエージェントの行(`subagent-row-<id>`)を押すと親の行と同じ(1 回)。畳むと行が消える。
	it('a sub-agent line is its parent row; the open / folded mark only folds and unfolds', async () => {
		const { onMarkRead, onOpenRoot } = renderView(everything());
		expect(screen.queryByTestId('agent-children-pid:4102'), 'no "+N" any more').toBeNull();
		const toggle = screen.getByTestId('agent-twisty-pid:4102');
		await fireEvent.click(toggle);
		expect(onOpenRoot, 'the mark is not a press of the row').not.toHaveBeenCalled();
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agent-subagents-pid:4102'), 'folded').toBeNull();
		await fireEvent.click(toggle);

		const list = screen.getByTestId('agent-subagents-pid:4102');
		const child = list.querySelector('[data-testid="subagent-row-a9aeeda4f2c9349db"]');
		expect(child, 'the sub-agent lines are drawn').not.toBeNull();
		await fireEvent.click(child as Element);
		expect(onMarkRead).toHaveBeenCalledTimes(1);
		expect(onMarkRead).toHaveBeenCalledWith('pid:4102');
		expect(onOpenRoot).toHaveBeenCalledTimes(1);
		expect(onOpenRoot).toHaveBeenCalledWith('pid:4102');

		await fireEvent.click(toggle);
		expect(screen.queryByTestId('agent-subagents-pid:4102')).toBeNull();
		expect(onOpenRoot).toHaveBeenCalledTimes(1);
	});

	it('Copy stays Copy: it copies the hints and asks for no root', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const { onOpenRoot, onMarkRead } = renderView(everything());
		expect(screen.queryByTestId('agent-copy-pid:630')).toBeNull();
		await fireEvent.click(rowEl('pid:630'));
		expect(onOpenRoot).toHaveBeenCalledTimes(1);
		await fireEvent.click(screen.getByTestId('agent-copy-pid:630'));
		expect(writeText).toHaveBeenCalledTimes(1);
		expect(writeText.mock.calls[0]![0]).toContain('~/notes');
		expect(writeText.mock.calls[0]![0]).toContain('ttys004');
		expect(onOpenRoot, 'Copy is not a press of the row').toHaveBeenCalledTimes(1);
		expect(onMarkRead).toHaveBeenCalledTimes(1);
	});

	it('the selection of 要件94 is kept: the pressed row is the selected one, and rows outside the Vellis group get no open button', async () => {
		renderView(everything());
		for (const key of [...ROOTED, ...ROOTLESS, 'remote:mac-mini:pid:3', 'remote:mac-mini:bg:nightly', 'remote:mac-mini:pid:9', 'remote:build-server:pid:7']) {
			expect(screen.queryByTestId(`agent-open-${key}`), `${key} is not in the Vellis group`).toBeNull();
		}
		expect(mainButton('pid:4102').getAttribute('aria-pressed')).toBe('false');
		await fireEvent.click(rowEl('pid:4102'));
		expect(mainButton('pid:4102').getAttribute('aria-pressed')).toBe('true');
		expect(screen.getByTestId('agent-copy-pid:4102')).toBeTruthy();
		await fireEvent.click(rowEl('pid:630'));
		expect(mainButton('pid:4102').getAttribute('aria-pressed')).toBe('false');
		expect(mainButton('pid:630').getAttribute('aria-pressed')).toBe('true');
		expect(screen.queryByTestId('agent-copy-pid:4102')).toBeNull();
	});

	it('the two props are optional: without them a press still marks the row read and offers Copy', async () => {
		const { onMarkRead, onFocusSession } = renderView(everything(), { onOpenRoot: undefined });
		await fireEvent.click(rowEl('pid:4102'));
		expect(onMarkRead).toHaveBeenCalledWith('pid:4102');
		expect(screen.getByTestId('agent-copy-pid:4102')).toBeTruthy();
		await fireEvent.click(rowEl('pid:999'));
		expect(onMarkRead).toHaveBeenLastCalledWith('pid:999');
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	it('the older shape of the list (a machine without roots): the rows are grouped by their own root, and the same rule holds', async () => {
		const mac: MachineGroup = { name: 'This Mac', places: placesOf([VELLIS, TMUX, ITERM, NO_ROOT]), remote: null };
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView(snapshotOf([mac]));
		await fireEvent.click(rowEl('pid:4102'));
		expect(onOpenRoot.mock.calls).toEqual([['pid:4102']]);
		await fireEvent.click(rowEl('pid:630'));
		expect(onOpenRoot.mock.calls).toEqual([['pid:4102'], ['pid:630']]);
		await fireEvent.click(rowEl('pid:999'));
		expect(onMarkRead).toHaveBeenLastCalledWith('pid:999');
		expect(onOpenRoot).toHaveBeenCalledTimes(2);
		await fireEvent.click(screen.getByTestId('agent-open-terminal:1'));
		expect(onFocusSession).toHaveBeenCalledWith(1);
		expect(onOpenRoot).toHaveBeenCalledTimes(2);
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
		expect(hint('pid:630')).toBe('Open notes in Vellis');
	});
});

// ---------------------------------------------------------------------------
// AC-103-5 — リモートの行
// ---------------------------------------------------------------------------

describe('AC-103-5: a row of a remote machine hands over its key the same way', () => {
	it('a remote row with a root: read, then onOpenRoot(key) — nothing about the host or the path leaves the view', async () => {
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView(everything());
		let presses = 0;
		for (const key of ['remote:mac-mini:pid:3', 'remote:mac-mini:bg:nightly']) {
			await fireEvent.click(rowEl(key));
			presses += 1;
			expect(onMarkRead).toHaveBeenLastCalledWith(key);
			expect(onOpenRoot, key).toHaveBeenCalledTimes(presses);
			expect(onOpenRoot.mock.calls.at(-1)).toEqual([key]);
			expect(lastOrder(onMarkRead)).toBeLessThan(lastOrder(onOpenRoot));
		}
		expect(onFocusSession).not.toHaveBeenCalled();
		for (const call of onOpenRoot.mock.calls) {
			expect(call).toHaveLength(1);
			expect(String(call[0])).not.toContain('/');
			expect(String(call[0])).not.toContain('ssh');
		}
	});

	it('a faded row of a machine that cannot be reached is pressed the same way (Rust and the new window say what went wrong)', async () => {
		const { onMarkRead, onOpenRoot } = renderView(everything());
		const stale = rowEl('remote:build-server:pid:7');
		expect(stale.getAttribute('data-stale')).toBe('true');
		await fireEvent.click(stale);
		expect(onMarkRead).toHaveBeenCalledWith('remote:build-server:pid:7');
		expect(onOpenRoot.mock.calls).toEqual([['remote:build-server:pid:7']]);
		expect(screen.getByTestId('agent-copy-remote:build-server:pid:7')).toBeTruthy();
	});

	it('a remote row without a root is read only', async () => {
		const { onMarkRead, onOpenRoot } = renderView(everything());
		await fireEvent.click(rowEl('remote:mac-mini:pid:9'));
		expect(onMarkRead).toHaveBeenCalledWith('remote:mac-mini:pid:9');
		expect(onOpenRoot).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// AC-103-7 — マウスを乗せたときの説明
// ---------------------------------------------------------------------------

describe('AC-103-7: the words a row shows on hover say what a press does', () => {
	it('Open <root name> in Vellis while no window has the root (openRootKeys empty, or not given)', () => {
		const expected: Record<string, string> = {
			'pid:4102': 'Open product-vellis in Vellis',
			'bg:nightly': 'Open product-vellis in Vellis',
			'pid:630': 'Open notes in Vellis',
			'pid:700': 'Open notes in Vellis',
			'remote:mac-mini:pid:3': 'Open render-farm in Vellis',
			'remote:mac-mini:bg:nightly': 'Open render-farm in Vellis',
			'remote:build-server:pid:7': 'Open ci-fix in Vellis',
		};
		renderView(everything(), { openRootKeys: [] });
		for (const [key, words] of Object.entries(expected)) expect(hint(key), key).toBe(words);
		cleanup();
		renderView(everything());
		for (const [key, words] of Object.entries(expected)) expect(hint(key), `${key} (openRootKeys not given)`).toBe(words);
	});

	it('Show <root name> on the rows whose root already has a window (the keys of agents_root_windows)', () => {
		renderView(everything(), { openRootKeys: ['pid:4102', 'bg:nightly', 'remote:mac-mini:pid:3', 'remote:mac-mini:bg:nightly'] });
		expect(hint('pid:4102')).toBe('Show product-vellis');
		expect(hint('bg:nightly')).toBe('Show product-vellis');
		expect(hint('remote:mac-mini:pid:3')).toBe('Show render-farm');
		expect(hint('remote:mac-mini:bg:nightly')).toBe('Show render-farm');
		// ほかの root の行はそのまま
		expect(hint('pid:630')).toBe('Open notes in Vellis');
		expect(hint('pid:700')).toBe('Open notes in Vellis');
		expect(hint('remote:build-server:pid:7')).toBe('Open ci-fix in Vellis');
	});

	it('it is decided row by row: only the keys Rust listed say Show; keys of rows that are not drawn are ignored', () => {
		renderView(everything(), { openRootKeys: ['pid:630', 'pid:424242', 'remote:gone:pid:1'] });
		expect(hint('pid:630')).toBe('Show notes');
		expect(hint('pid:700')).toBe('Open notes in Vellis');
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
	});

	it('the words are those of rootRowHint, and they follow openRootKeys when the answer changes', async () => {
		const { rerender, props } = renderView(everything(), { openRootKeys: [] });
		expect(hint('pid:4102')).toBe(rootRowHint('product-vellis', false));
		await rerender({ ...props, openRootKeys: ['pid:4102', 'bg:nightly'] } as never);
		expect(hint('pid:4102')).toBe(rootRowHint('product-vellis', true));
		expect(hint('pid:4102')).toBe('Show product-vellis');
		expect(hint('pid:630')).toBe('Open notes in Vellis');
		await rerender({ ...props, openRootKeys: [] } as never);
		expect(hint('pid:4102')).toBe('Open product-vellis in Vellis');
	});

	it("the root name is the card's name as it is: a shared name stays plain, other scripts and markup characters stay text", () => {
		const main = rr('/Users/me/w/vellis', '~/w/vellis');
		const old = rr('/Users/me/old/vellis', '~/old/vellis');
		const memo = rr('/Users/me/設計メモ', '~/設計メモ');
		const odd = rr('/Users/me/<b>x</b>', '~/<b>x</b>');
		const tmux = (key: string, root: RowRoot) => row(key, { place: 'tmux', tty: 'ttys001' }, root);
		renderView(
			snapshotOf([
				machine('This Mac', [
					group(main, 'vellis', [tmux('pid:1', main)], 0, '~/w'),
					group(old, 'vellis', [tmux('pid:2', old)], 0, '~/old'),
					group(memo, '設計メモ', [tmux('pid:3', memo)], 0),
					group(odd, '<b>x</b>', [tmux('pid:4', odd)], 0),
				]),
			]),
			{ openRootKeys: ['pid:2', 'pid:4'] }
		);
		expect(hint('pid:1')).toBe('Open vellis in Vellis');
		expect(hint('pid:2')).toBe('Show vellis');
		expect(hint('pid:3')).toBe('Open 設計メモ in Vellis');
		expect(hint('pid:4')).toBe('Show <b>x</b>');
		expect(rowEl('pid:4').querySelector('b'), 'the name is never markup').toBeNull();
	});

	it('a row of the Vellis group and a row without a root keep what they had: no such words, whatever openRootKeys says', () => {
		renderView(everything(), { openRootKeys: ['terminal:1', 'pid:999', 'bg:lost', 'remote:mac-mini:pid:9', 'pid:4102'] });
		expect(screen.getByTestId('agent-open-terminal:1').getAttribute('title')).toBeNull();
		expect(rowEl('terminal:1').getAttribute('title')).toBeNull();
		for (const key of [...ROOTLESS, 'remote:mac-mini:pid:9']) {
			expect(hint(key), `${key} has no root`).toBeNull();
			expect(rowEl(key).getAttribute('title')).toBeNull();
		}
		expect(hint('pid:4102')).toBe('Show product-vellis');
	});

	// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約5): `+N`(`agent-children-*`)が無くなり、その代わりの
	// 開閉の印(`agent-twisty-*`)とサブエージェントの行(`subagent-row-*`)にも説明が掛からないことを見る(前の期待= `+N` に掛からない)。
	it('the words sit on the main button of the row only: not on the row element, not on the open / folded mark or a sub-agent line, not on Copy', async () => {
		renderView(everything(), { openRootKeys: ['pid:630'] });
		await fireEvent.click(rowEl('pid:4102'));
		expect(rowEl('pid:4102').getAttribute('title'), 'the <li> itself carries no title').toBeNull();
		expect(screen.getByTestId('agent-twisty-pid:4102').getAttribute('title') ?? '').not.toMatch(HINT);
		expect(screen.getByTestId('agent-copy-pid:4102').getAttribute('title') ?? '').not.toMatch(HINT);
		expect(screen.getByTestId('agent-twisty-terminal:1').getAttribute('title') ?? '').not.toMatch(HINT);
		for (const line of Array.from(document.querySelectorAll('[data-testid^="subagent-row-"]'))) {
			expect(line.getAttribute('title') ?? '').not.toMatch(HINT);
		}

		const view = screen.getByTestId('agents-window-view');
		const carriers = Array.from(view.querySelectorAll('[title]')).filter((el) => HINT.test(el.getAttribute('title') ?? ''));
		// root のある外の行(This Mac の 4 行 + リモートの 3 行)の、行ごとに 1 つのボタンだけ
		expect(carriers).toHaveLength(ROOTED.length + 3);
		for (const el of carriers) {
			expect(el.tagName).toBe('BUTTON');
			const li = el.closest('[data-testid^="agent-row-"]');
			expect(li, 'inside its row').not.toBeNull();
			expect(li!.querySelector('button'), 'the first button of the row').toBe(el);
		}
	});
});
