/**
 * 要件109 ステージ1(手元の窓)周回2 の受け入れテスト — Agents の窓(`AgentsWindowView.svelte`)の描き方
 * (docs/requirements/req-109.md 契約1・2・3・(e)・(g) / AC-109-1・2・3 の Agents の窓の側。component プロジェクト・JSDOM)。
 * 純関数と型は src/lib/agents/agent-panel.req109.acceptance.test.ts、Rust の側は src-tauri/tests/acceptance_req109a.rs。
 *
 * ## 実装への契約(test-writer 2026-12-13 周回2。implementer はこれに従う)
 * - 場所の欄 `agent-place-<key>` と Copy の文は `rowPlaceText(row.origin)`(付いている Background の行=
 *   `tmux · <セッション名> · Background · <tty>`。純関数のテストで固定)
 * - 付いていない Background の行(`isOutsideTmux(row.origin)`)には、行(`agent-row-<key>`)の中に印を 1 つ出す:
 *   `<span data-testid="agent-outside-tmux-<key>" title={OUTSIDE_TMUX_HINT}>{OUTSIDE_TMUX_MARK}</span>`(`$lib/agents/snapshot`)。
 *   場所の欄 `agent-place-<key>` の中には入れない(場所の欄は 'Background' のまま)。行のボタンの title(要件103 の rowHint)は今のまま
 * - ほかの行(付いている行・agent view・ふつうの tmux・Vellis・リモートの Background の行=キーが無い)には印を出さない
 * - `agent view` の行(`status.kind === 'no_state'`): 状態の欄 `agent-status-<key>` の文字は空(記号も文字も出さない)。名前は agent view。
 *   押すとほかの外の行と同じ(既読にしてから root の窓を求める= onMarkRead(key) → onOpenRoot(key))
 *
 * ## 赤の源
 * 場所の欄に ` · Background` が無い・印の要素が無い・`OUTSIDE_TMUX_MARK`/`OUTSIDE_TMUX_HINT` が無い。
 * agent view の行の状態の欄が空になること・押下の道は、Rust の display と前からの配線で今も緑(変えないことの守り)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import { rootRowHint } from '$lib/agents/agent-root';
import { OUTSIDE_TMUX_HINT, OUTSIDE_TMUX_MARK } from '$lib/agents/snapshot';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';
import { CJK } from '$lib/cjk.testkit';

const NOW = 1_796_800_000_000;
const DOT = '·';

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

function group(root: RowRoot | null, name: string, rows: AgentRow[], waiting = 0): RootGroup {
	return { path: root?.path ?? null, display_path: root?.display_path ?? null, name, parent_hint: null, waiting, rows };
}

function placesOf(rows: AgentRow[]): PlaceGroup[] {
	return [{ kind: { kind: 'other' }, title: 'Other', waiting: 0, rows }];
}

function machine(name: string, roots: RootGroup[], remote: RemoteInfo | null = null): MachineGroup {
	return { name, places: placesOf(roots.flatMap((g) => g.rows)), remote, roots };
}

const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const RF = rr('/home/me/projects/render-farm', '~/projects/render-farm');

const ATTACHED = row(
	'pid:61001',
	{ place: 'tmux', tty: 'ttys003', session: 'vellis-1', background_id: '029608b3', pane_pid: 51234 } as Origin,
	PV,
	{ status: { kind: 'working' }, display: { symbol: '●', label: 'Working', detail: null }, name: 'Merge the rules PR', pid: 61001 }
);
const AGENT_VIEW = row('pid:7001', { place: 'tmux', tty: 'ttys012', session: 'vellis-3' }, PV, {
	status: { kind: 'no_state' },
	display: { symbol: '', label: '', detail: null },
	name: 'agent view',
	pid: 7001,
	started_at_ms: null,
});
const OUTSIDE = row('pid:45898', { place: 'background', tty: null, outside_tmux: true } as Origin, PV, { name: 'nightly', pid: 45898 });
const TMUX = row('pid:4101', { place: 'tmux', tty: 'ttys031', session: 'coo' }, PV);
const VELLIS = row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV);
/** リモートの Background の行(要件108。`outside_tmux` のキーが無い=ステージ2 まで印を出さない)。 */
const REMOTE_BG = row('remote:mac-mini:bg:weekly', { place: 'background', tty: null }, RF, { pid: null, name: 'weekly' });

const NOT_MARKED = ['pid:61001', 'pid:7001', 'pid:4101', 'terminal:1', 'remote:mac-mini:bg:weekly'] as const;

function snapshot(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [group(PV, 'product-vellis', [ATTACHED, VELLIS, TMUX, OUTSIDE, AGENT_VIEW], 0)]),
			machine('mac-mini', [group(RF, 'render-farm', [REMOTE_BG], 0)], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView() {
	const onMarkRead = vi.fn();
	const onFocusSession = vi.fn();
	const onOpenRoot = vi.fn();
	const utils = render(AgentsWindowView, {
		props: {
			snapshot: snapshot(),
			alwaysOnTop: false,
			nowMs: NOW,
			onToggleAlwaysOnTop: vi.fn(),
			onFocusSession,
			onMarkRead,
			onOpenRoot,
			sshHosts: null,
			onLoadSshHosts: vi.fn(),
			onSetRemoteHosts: vi.fn(),
		} as never,
	});
	return { ...utils, onMarkRead, onFocusSession, onOpenRoot };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const rowEl = (key: string) => screen.getByTestId(`agent-row-${key}`);
const placeOf = (key: string) => text(screen.getByTestId(`agent-place-${key}`));
const markOf = (key: string) => screen.queryByTestId(`agent-outside-tmux-${key}`);

function mockClipboard() {
	const writeText = vi.fn(async (_text: string) => {});
	Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
	return writeText;
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('AC-109-1・(e): 付いている Background の行は tmux の行(場所の欄に ` · Background`)', () => {
	it('場所の欄は `tmux · vellis-1 · Background · ttys003`。名前・状態はセッションのもの', () => {
		renderView();
		expect(placeOf('pid:61001')).toBe(`tmux ${DOT} vellis-1 ${DOT} Background ${DOT} ttys003`);
		expect(text(screen.getByTestId('agent-name-pid:61001'))).toBe('Merge the rules PR');
		expect(text(screen.getByTestId('agent-status-pid:61001'))).toBe('● Working');
	});

	it('Copy の文にも ` · Background` が入る(cwd と場所の欄)', async () => {
		const writeText = mockClipboard();
		renderView();
		await fireEvent.click(rowEl('pid:61001'));
		await fireEvent.click(screen.getByTestId('agent-copy-pid:61001'));
		expect(writeText).toHaveBeenCalledTimes(1);
		const copied = writeText.mock.calls[0][0];
		expect(copied.split('\n')).toEqual(['~/ffn/works/product-vellis', `tmux ${DOT} vellis-1 ${DOT} Background ${DOT} ttys003`]);
	});

	it('変えない: ふつうの tmux の行・agent view の行・Vellis の行・リモートの Background の行', () => {
		renderView();
		expect(placeOf('pid:4101')).toBe(`tmux ${DOT} coo ${DOT} ttys031`);
		expect(placeOf('pid:7001')).toBe(`tmux ${DOT} vellis-3 ${DOT} ttys012`);
		expect(placeOf('terminal:1')).toBe(`Vellis ${DOT} product-vellis › Terminal`);
		expect(placeOf('remote:mac-mini:bg:weekly')).toBe('Background');
	});
});

describe('AC-109-3・(g): 付いていない Background の行の印とマウスを当てたときの説明', () => {
	it('行の中に印が 1 つ: 文字は OUTSIDE_TMUX_MARK、title は OUTSIDE_TMUX_HINT(英語)', () => {
		renderView();
		const mark = markOf('pid:45898');
		expect(mark, 'the outside-tmux mark').not.toBeNull();
		expect(rowEl('pid:45898').contains(mark)).toBe(true);
		expect(text(mark)).toBe(OUTSIDE_TMUX_MARK);
		expect(mark!.getAttribute('title')).toBe(OUTSIDE_TMUX_HINT);
		expect(OUTSIDE_TMUX_MARK).toBe('Outside tmux');
		expect(CJK.test(text(mark))).toBe(false);
		expect(CJK.test(mark!.getAttribute('title') ?? '')).toBe(false);
	});

	it('場所の欄は `Background` のまま(印は場所の欄に入れない)・行のボタンの説明(要件103)は今のまま', () => {
		renderView();
		expect(placeOf('pid:45898')).toBe('Background');
		expect(screen.getByTestId('agent-place-pid:45898').contains(markOf('pid:45898'))).toBe(false);
		const main = rowEl('pid:45898').querySelector('button');
		expect(main?.getAttribute('title')).toBe(rootRowHint('product-vellis', false));
	});

	it('ほかの行には出さない(付いている行・agent view・ふつうの tmux・Vellis・リモートの Background の行)', () => {
		renderView();
		for (const key of NOT_MARKED) expect(markOf(key), key).toBeNull();
		expect(document.querySelectorAll('[data-testid^="agent-outside-tmux-"]')).toHaveLength(1);
		for (const key of NOT_MARKED) expect(text(rowEl(key)), key).not.toContain(OUTSIDE_TMUX_MARK);
	});

	it('押すとほかの外の行と同じ: 既読にしてから root の窓を求める(key だけ)', async () => {
		const { onMarkRead, onOpenRoot, onFocusSession } = renderView();
		await fireEvent.click(rowEl('pid:45898'));
		expect(onMarkRead).toHaveBeenCalledWith('pid:45898');
		expect(onOpenRoot.mock.calls).toEqual([['pid:45898']]);
		expect(onFocusSession).not.toHaveBeenCalled();
	});
});

describe('契約2・AC-109-2: agent view の行', () => {
	it('状態の欄に記号も文字も出さない・名前は agent view・印は無い', () => {
		renderView();
		expect(text(screen.getByTestId('agent-status-pid:7001'))).toBe('');
		expect(text(screen.getByTestId('agent-name-pid:7001'))).toBe('agent view');
		expect(markOf('pid:7001')).toBeNull();
	});

	it('押すとほかの tmux の行と同じ: 既読にしてから root の窓を求める(key だけ)', async () => {
		const { onMarkRead, onOpenRoot } = renderView();
		await fireEvent.click(rowEl('pid:7001'));
		expect(onMarkRead).toHaveBeenCalledWith('pid:7001');
		expect(onOpenRoot.mock.calls).toEqual([['pid:7001']]);
	});
});
