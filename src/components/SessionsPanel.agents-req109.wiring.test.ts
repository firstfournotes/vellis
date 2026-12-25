/**
 * 要件111 第2周a で AgentSessionsPanel.req109.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md):
 * - 付いている Background(AC-109-1 の 1 件目): 場所の欄 `tmux: vellis-1 · Background` の行 → tmux_list の vellis-1 の行に agents として結ばれ、
 *   そのセッションの tmux の行の中身(名前 `.tmux-row-name`・エージェントの名前 `.session-agent-name`・状態 `session-status-…`・種類 Claude Code)になる。
 *   自分の行は出さず、tmux の行に場所の欄は無い(契約2 の 2・契約4)
 * - agent view の行(契約2・AC-109-2 の 1 件目): 状態なし・名前 `agent view` の自分の行 → その tmux のセッションの行で、種類 `Terminal`・
 *   印 `session-agent-view-…`(agent view)・状態なし(追補a の 2)
 * - agent view の並び(2 件目): rank で Idle・Unknown の行より下 → tmux の行として、最後の動きの新しい順に混ざる(契約5)
 * 不変(移す)で直したのは: import 先・invoke の偽物に tmux_list の答え(既定は tmux があり、tmux のセッションは無い= エージェントの行はどれも
 * 自分の行で出る)を足したこと・`$lib/events` のモック・2 件目の it の名前に「どの tmux の行にも入らないとき」を足したこと(期待は同じ)。
 *
 * --- 以下は移す前の頭のコメント(要件109 ステージ1 周回2) ---
 *
 * 要件109 ステージ1(手元の窓)周回2 の受け入れテスト — Agents のパネル(`AgentSessionsPanel.svelte`)の描き方と押下
 * (docs/requirements/req-109.md 契約1・2・3・4・(e)・(g) / AC-109-1・2・3・4 の画面の側。component プロジェクト・JSDOM)。
 * 純関数と型は src/lib/agents/agent-panel.req109.acceptance.test.ts、Rust の側は src-tauri/tests/acceptance_req109a.rs。
 *
 * ## 実装への契約(test-writer 2026-12-13 周回2。implementer はこれに従う)
 * - 場所の欄 `.agents-row-place` は `agentPanelRowView(row).place`(付いている Background の行= `tmux: <セッション名> · Background`)
 * - 付いていない Background の行(`isOutsideTmux(row.origin)`= `origin.outside_tmux === true`)には、行のボタンの中に印を 1 つ出す:
 *   `<span data-testid="agents-outside-tmux-<key>" title={OUTSIDE_TMUX_HINT}>{OUTSIDE_TMUX_MARK}</span>`(`$lib/agents/snapshot`)。
 *   場所の欄 `.agents-row-place` の文字の中には入れない(場所の欄は 'Background' のまま)。押せる部品にしない(印を押すと行が開く)。
 *   ほかの行(付いている行・agent view・ふつうの tmux・Vellis・キーの無い Background=リモートの形・`outside_tmux: false`)には出さない
 * - `agent view` の行(`status.kind === 'no_state'`): 状態の欄 `agents-status-<key>` に記号も文字も出さない(要素が無いか、文字が空)・
 *   並びは `sortAgentPanelRows`(no_state は Unknown より下)・押すとふつうの tmux の行と同じ(Rust の答え tmux → onOpenTmux(session, false))
 * - 押下は今のまま(`openAgentRow`): 付いていない行を押して Rust が `{ action: 'tmux', session }` を答えたら onOpenTmux(session, false)
 *   (ふつうの tmux の行と同じ道。onOpenAttach は呼ばない)
 * - 右クリックの Open and Detach Others は今のまま `origin.place === 'tmux'` の行に出る(付いている行・agent view の行にも出る)
 *
 * ## 赤の源
 * 場所の欄に ` · Background` が無い・印の要素が無い・`OUTSIDE_TMUX_MARK`/`OUTSIDE_TMUX_HINT` が無い・agent view の行が Unknown の行より上に並ぶ。
 * 押下の答えの道(tmux → onOpenTmux)と右クリックのメニューは前からの配線で、今も緑(変えないことの守り)。
 *
 * ## 判断の記録(test-writer 2026-12-13 周回2)
 * - 印は場所の欄の隣に置く文字の印にした(`Outside tmux`)。マウスを当てたときの説明は印の `title`(要件106 の worktree の印と同じ置き方)
 * - 印の位置(場所の欄の前か後か)は固定しない(行のボタンの中で、場所の欄の文字に混ざらないことだけ見る)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string };
type Listing = {
	rows: AnyRow[];
	rootDisplay: string;
	home: string;
	remote: boolean;
	tmuxAvailable: boolean;
	claudeFound: boolean;
	codexFound: boolean;
	failure: string | null;
	defaultName: string;
	worktrees: Record<string, string>;
};
type OpenAnswer =
	| { action: 'shown' }
	| { action: 'tmux'; session: string }
	| { action: 'attach'; id: string; name: string }
	| { action: 'notice'; text: string }
	| { action: 'nothing' };

const NOW = 1_796_800_000_000;

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys031', session: 'coo' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis',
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

/** 付いている Background の行(vellis-1 のペインの claude attach / claude agents から)。名前・状態はセッションのもの。 */
const ATTACHED = row('pid:61001', {
	origin: { place: 'tmux', tty: 'ttys003', session: 'vellis-1', background_id: '029608b3', pane_pid: 51234 },
	status: { kind: 'working' },
	display: { symbol: '●', label: 'Working', detail: null },
	name: 'Merge the rules PR',
	session_id: 'a1b2c3d4-0000-4000-8000-000000000001',
	pid: 61001,
	started_at_ms: NOW - 300_000,
});
/** どのペインからも付いていない Background の行。 */
const OUTSIDE = row('pid:45898', {
	origin: { place: 'background', tty: null, outside_tmux: true },
	name: 'nightly',
	pid: 45898,
	started_at_ms: NOW - 50_000,
});
/** 付いている先が分からない claude agents のペインの行。 */
const AGENT_VIEW = row('pid:7001', {
	origin: { place: 'tmux', tty: 'ttys012', session: 'vellis-3' },
	status: { kind: 'no_state' },
	display: { symbol: '', label: '', detail: null },
	name: 'agent view',
	pid: 7001,
	started_at_ms: null,
});
const UNKNOWN = row('pid:5200', {
	kind: 'codex',
	origin: { place: 'app', name: 'iTerm', tty: 'ttys004' },
	status: { kind: 'unknown' },
	display: { symbol: '?', label: 'Unknown', detail: null },
	name: '—',
	pid: 5200,
	started_at_ms: null,
});
const TMUX = row('pid:4101', { started_at_ms: NOW - 3_600_000 });
const VELLIS = row('terminal:7', {
	origin: { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' },
	name: 'release-notes',
	pid: 4300,
	started_at_ms: NOW - 7_200_000,
});
/** キーの無い Background の行(リモートの形=要件108。ステージ2 まで印を出さない)。 */
const BG_PLAIN = row('pid:45899', { origin: { place: 'background', tty: null }, name: 'weekly', pid: 45899, started_at_ms: NOW - 40_000 });
const BG_FALSE = row('pid:45900', {
	origin: { place: 'background', tty: null, outside_tmux: false },
	name: 'monthly',
	pid: 45900,
	started_at_ms: NOW - 30_000,
});

type TmuxRow = {
	id: string;
	name: string;
	title: string | null;
	folder: string;
	opened: 'here' | 'elsewhere' | 'none';
	activity: number;
	age: string;
	path?: string;
	agents?: AnyRow[];
};

/** tmux_list の 1 行(Rust がペインのエージェントを agents に結んだ形)。activity は秒。 */
function tmuxRow(id: string, name: string, agents: AnyRow[], activityMs: number): TmuxRow {
	return { id, name, title: 'zsh', folder: '.', opened: 'none', activity: activityMs / 1000, age: '1 min ago', path: '/Users/someone/work/vellis', agents };
}

const NOT_MARKED = ['pid:61001', 'pid:7001', 'pid:5200', 'pid:4101', 'terminal:7', 'pid:45899', 'pid:45900'] as const;

let listing: Listing;
/** tmux_list の答え(要件111 で足した道具)。既定は tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行で出る。 */
let tmuxListing: { available: boolean; remote: boolean; defaultName: string; rows: TmuxRow[] };
let openAnswer: OpenAnswer = { action: 'shown' };
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async () => () => {}),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

import SessionsPanel from './SessionsPanel.svelte';
import { SESSION_KIND_LABELS, SESSION_KIND_MARKS } from '$lib/sessions/session-rows';
import { OUTSIDE_TMUX_HINT, OUTSIDE_TMUX_MARK } from '$lib/agents/snapshot';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/someone/work/vellis';
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const rowEl = (key: string) => screen.getByTestId(`agents-row-${key}`);
const placeOf = (key: string) => text(rowEl(key).querySelector('.agents-row-place'));
const markOf = (key: string) => screen.queryByTestId(`agents-outside-tmux-${key}`);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
/** tmux の行(`tmux-row-<id>`)とエージェントの行(`agents-row-<key>`)を、描かれた順に(tmux の行は `tmux:<id>`)。 */
const sessionKeysInOrder = () =>
	[...document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"], [data-testid^="agents-row-"]')].map((el) => {
		const id = el.dataset.testid!;
		return id.startsWith('tmux-row-') ? `tmux:${id.slice('tmux-row-'.length)}` : id.slice('agents-row-'.length);
	});

function mount() {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux, onOpenAttach } as never });
	return { ...result, onOpenTmux, onOpenAttach };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

async function drawn() {
	await waitFor(() => expect(screen.getByTestId('agents-row-pid:61001')).toBeTruthy());
	await settled();
}

async function press(el: HTMLElement) {
	const before = of('agent_panel_open').length;
	await fireEvent.click(el);
	await waitFor(() => expect(of('agent_panel_open').length).toBeGreaterThan(before));
	await settled();
}

beforeEach(() => {
	listing = {
		rows: [AGENT_VIEW, UNKNOWN, OUTSIDE, ATTACHED, TMUX, VELLIS, BG_PLAIN, BG_FALSE],
		rootDisplay: '~/work/vellis',
		home: '/Users/someone',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
		worktrees: {},
	};
	tmuxListing = { available: true, remote: false, defaultName: 'vellis', rows: [] };
	openAnswer = { action: 'shown' };
	calls.length = 0;
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('AC-109-1・(e): 付いている Background の行は tmux のセッションの行', () => {
	// 要件111 で改めた(根拠= req-111.md 契約2 の 2・契約4)。前: 自分の行(agents-row-pid:61001)で、場所の欄が `tmux: vellis-1 · Background`・
	// 名前の欄が Merge the rules PR・状態が ● Working。後: tmux_list の vellis-1 の行に結ばれ、その tmux の行(tmux-row-$1)の中身になる:
	// 名前 vellis-1・エージェントの名前 Merge the rules PR(名前と違うので添える)・状態 ● Working・種類 Claude Code。自分の行は出さず、場所の欄は無い。
	it('tmux_list の vellis-1 の行に入る: その tmux の行に名前・エージェントの名前・状態(セッションのもの)。自分の行も場所の欄も無い', async () => {
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$1', 'vellis-1', [ATTACHED], NOW - 120_000)] };
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await settled();
		const line = screen.getByTestId('tmux-row-$1');
		expect(screen.queryByTestId('agents-row-pid:61001'), 'not a row of its own').toBeNull();
		expect(text(line.querySelector('.tmux-row-name'))).toBe('vellis-1');
		expect(text(line.querySelector('.session-agent-name'))).toBe('Merge the rules PR');
		expect(text(screen.getByTestId('session-status-tmux:$1'))).toBe('● Working');
		expect(text(screen.getByTestId('session-kind-tmux:$1'))).toBe(`${SESSION_KIND_MARKS.claude} ${SESSION_KIND_LABELS.claude}`);
		expect(line.querySelector('.agents-row-place'), 'a tmux row has no place cell').toBeNull();
		expect(line.querySelector('[data-testid^="agents-outside-tmux-"]'), 'an attached Background is not outside tmux').toBeNull();
	});

	it('変えない(どの tmux の行にも入らないとき): ふつうの tmux の行は `tmux: coo`・agent view の行は `tmux: vellis-3`・Vellis の行は `Vellis`', async () => {
		mount();
		await drawn();
		expect(placeOf('pid:4101')).toBe('tmux: coo');
		expect(placeOf('pid:7001')).toBe('tmux: vellis-3');
		expect(placeOf('terminal:7')).toBe('Vellis');
	});

	it('押すとふつうの tmux の行と同じ: key だけを送り、答え tmux → onOpenTmux(session, false)', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await drawn();
		openAnswer = { action: 'tmux', session: 'vellis-1' };
		await press(rowEl('pid:61001'));
		expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'pid:61001' });
		expect(onOpenTmux).toHaveBeenCalledWith('vellis-1', false);
		expect(onOpenAttach).not.toHaveBeenCalled();
	});

	it('右クリックはふつうの tmux の行と同じ(Open・Open and Detach Others・Copy Folder Path)', async () => {
		mount();
		await drawn();
		await fireEvent.contextMenu(rowEl('pid:61001'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
	});
});

describe('AC-109-3・(g): 付いていない Background の行の印とマウスを当てたときの説明', () => {
	it('行のボタンの中に印が 1 つ: 文字は OUTSIDE_TMUX_MARK、title は OUTSIDE_TMUX_HINT(英語)', async () => {
		mount();
		await drawn();
		const mark = markOf('pid:45898');
		expect(mark, 'the outside-tmux mark').not.toBeNull();
		expect(rowEl('pid:45898').contains(mark)).toBe(true);
		expect(text(mark)).toBe(OUTSIDE_TMUX_MARK);
		expect(mark!.getAttribute('title')).toBe(OUTSIDE_TMUX_HINT);
		expect(OUTSIDE_TMUX_MARK).toBe('Outside tmux');
		expect(CJK.test(text(mark))).toBe(false);
		expect(CJK.test(mark!.getAttribute('title') ?? '')).toBe(false);
	});

	it('場所の欄は `Background` のまま(印は場所の欄の文字に混ぜない)', async () => {
		mount();
		await drawn();
		expect(placeOf('pid:45898')).toBe('Background');
		const place = rowEl('pid:45898').querySelector('.agents-row-place');
		expect(place?.contains(markOf('pid:45898')) ?? false).toBe(false);
	});

	it('ほかの行には出さない(付いている行・agent view・ふつうの tmux・Vellis・キーの無い Background・outside_tmux: false)', async () => {
		mount();
		await drawn();
		for (const key of NOT_MARKED) expect(markOf(key), key).toBeNull();
		expect(document.querySelectorAll('[data-testid^="agents-outside-tmux-"]')).toHaveLength(1);
		for (const key of NOT_MARKED) expect(text(rowEl(key)), key).not.toContain(OUTSIDE_TMUX_MARK);
	});

	it('印は押せる部品ではない: 印を押すとその行が開く(key だけ)', async () => {
		mount();
		await drawn();
		const mark = markOf('pid:45898');
		expect(mark, 'the outside-tmux mark').not.toBeNull();
		expect(['BUTTON', 'A', 'INPUT']).not.toContain(mark!.tagName);
		expect(mark!.hasAttribute('tabindex')).toBe(false);
		await press(mark!);
		expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'pid:45898' });
	});
});

describe('AC-109-4(画面の側): 付いていない行を押す → Rust が作った tmux のセッションを、ふつうの tmux の行と同じ道で開く', () => {
	it('答え { action: tmux, session } → onOpenTmux(session, false)。onOpenAttach は呼ばない・1 行も出さない', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await drawn();
		openAnswer = { action: 'tmux', session: 'vellis-4' };
		await press(rowEl('pid:45898'));
		expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'pid:45898' });
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux.mock.calls[0]).toEqual(['vellis-4', false]);
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('id の形が通らない・一覧に無い(Rust が notice を答える)→ 開かずに 1 行', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await drawn();
		openAnswer = { action: 'notice', text: "This session can't be attached." };
		await press(rowEl('pid:45898'));
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe("This session can't be attached."));
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
	});
});

describe('契約2・AC-109-2: agent view の行(付いている先が分からない claude agents のペイン)', () => {
	// 要件111 で改めた(根拠= req-111.md 追補a の 2)。前: 自分の行(agents-row-pid:7001)で、状態の記号も文字も無く、名前の欄が agent view。
	// 後: tmux_list の vellis-3 の行に結ばれ、その tmux の行(tmux-row-$3)が種類 Terminal・印 agent view(session-agent-view-tmux:$3)・状態なし。自分の行は出ない。
	it('その tmux のセッションの行: 種類は Terminal・印 agent view・状態なし', async () => {
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$3', 'vellis-3', [AGENT_VIEW], NOW - 120_000)] };
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$3')).toBeTruthy());
		await settled();
		const line = screen.getByTestId('tmux-row-$3');
		expect(screen.queryByTestId('agents-row-pid:7001'), 'not a row of its own').toBeNull();
		expect(text(screen.getByTestId('session-kind-tmux:$3'))).toBe(`${SESSION_KIND_MARKS.terminal} ${SESSION_KIND_LABELS.terminal}`);
		const mark = screen.getByTestId('session-agent-view-tmux:$3');
		expect(line.contains(mark)).toBe(true);
		expect(text(mark)).toBe('agent view');
		expect(text(screen.queryByTestId('session-status-tmux:$3')), 'no state').toBe('');
	});

	// 要件111 で改めた(根拠= req-111.md 契約5)。前: agent view の行は rank で Idle・Unknown の行より下(一番下)。
	// 後: agent view の tmux の行は、ほかの行と同じく最後の動きの新しい順に混ざる(下に回さない)。待ちの行は無いので、いちばん新しい vellis-3 が先頭。
	it('並びは最後の動きの新しい順(agent view を下に回さない)', async () => {
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$3', 'vellis-3', [AGENT_VIEW], NOW - 10_000)] };
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$3')).toBeTruthy());
		await settled();
		const order = sessionKeysInOrder();
		expect(order, order.join(', ')).toEqual(['tmux:$3', 'pid:45900', 'pid:45899', 'pid:45898', 'pid:61001', 'pid:4101', 'terminal:7', 'pid:5200']);
		expect(order.indexOf('tmux:$3'), order.join(', ')).toBeLessThan(order.indexOf('pid:5200'));
		expect(order.indexOf('tmux:$3'), order.join(', ')).toBeLessThan(order.indexOf('pid:4101'));
	});

	it('押すとふつうの tmux の行と同じ: 答え tmux → onOpenTmux(session, false)', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await drawn();
		openAnswer = { action: 'tmux', session: 'vellis-3' };
		await press(rowEl('pid:7001'));
		expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'pid:7001' });
		expect(onOpenTmux).toHaveBeenCalledWith('vellis-3', false);
		expect(onOpenAttach).not.toHaveBeenCalled();
	});
});
