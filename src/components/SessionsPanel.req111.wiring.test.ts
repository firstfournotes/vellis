/**
 * 要件111(Sessions のパネル)ステージ1 第2周a の受け入れテスト — 新しい部品 `SessionsPanel.svelte` の、2 つのパネルを 1 つにしたところ
 * (docs/requirements/req-111.md 契約1〜6・8・(e)・追補a / AC-111-2・3・4・5・9・12・16・17・18 の画面の側。component プロジェクト・JSDOM)。
 *
 * 要件95・102・103・106・108・109・110・113・116・#1004・#1021・#1047・#1073 から引き継ぐ振る舞いは、移したファイル
 * `SessionsPanel.tmux-*.wiring.test.ts`・`SessionsPanel.agents-*.wiring.test.ts` が固定している。ここは要件111 で新しく決まったことだけ:
 * - 1 回の読み= agent_panel_list を先に、答えを待ってから tmux_list(Show All のときだけ agent_panel_list に { showAll: true })
 * - tmux のセッションの行: 種類の印と語(Terminal / Claude Code / Codex)・状態はエージェントがいるときだけ・2 つ以上なら子の行
 * - tmux が無いとき: 2 行の案内・「+」は灰色・tmux の外の行は出る(AC-111-9)
 * - End Session…: tmux の行は kill-session(tmux_kill_session)・子の行は要件110(agents_end_session)。シートの本文がそれぞれ(AC-111-18)
 * - 知らせ(AGENTS_SNAPSHOT_EVENT・TMUX_SESSION_RENAMED_EVENT・TMUX_PANES_RETITLED_EVENT)で 2 つの一覧を読み直す・refreshSessions()
 * - 名前の変更の欄は、変換の途中の Escape ではやめない(IME)
 * - 付いていない Background を押す → agent_panel_open({ key }) だけ。名前の入力欄は出さない(AC-111-16)
 * - (仕上げの前に足した・2026-12-19)契約7: openLaunchMenu() が tmux の最初の答えの前に来たら、答えの後に 3 種類のメニューを開く(1 回だけ)。
 *   tmux が無い・tmux_list が失敗・機械が読めないときは開かず「+」は灰色のまま。root が替わったら控えを捨てる。root の無い窓では何もしない。
 *   道具に tmuxGate(tmux_list の答えを止める)・tmuxThrow(tmux_list を失敗させる)を足した(これまでのテストの答えは変わらない)
 * - (2 回目の見直し Q1 で足した・2026-12-19)契約2・3・6「同じエージェントを 2 か所に出さない」: 1 回の読みの 2 つの答えは、
 *   tmux_list が答えた(か失敗した)あとでまとめて画面に出す。agent_panel_list の答えだけ新しい間(tmux_list を待つ間)は前の表示のまま。
 *   tmux_list が失敗したら前の tmux の行と前のエージェントの結び付けを保ち、新しいエージェントを tmux の外の単独の行に出さない(ファイルの末尾)
 *
 * 部品の決まり(props・外に出す関数・testid)は、移したファイルの頭にある決まり(docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3) に合わせたもの。
 * 下に要点)に従う:
 * - props: rootUri・active・windowFocused・onOpenTmux(session, detachOthers, host?)・onOpenAttach(sessionId, name)・onCreate(launch)
 * - 外に出す関数: openLaunchMenu()・showNotice(text)・refreshSessions()・tabAttached()
 * - tmux の行 `tmux-row-{id}`・種類 `session-kind-tmux:{id}`(`.session-kind-mark` と語)・状態 `session-status-tmux:{id}`・
 *   子の行 `<button class="session-child" data-testid="agents-row-{key}">`(tmux の行のすぐ後)・tmux の外の行 `agents-row-{key}`(種類 `session-kind-{key}`)
 * - 「+」 `sessions-new`・案内 `tmux-notice`・空 `sessions-empty`・名前の変更 `tmux-rename-input`
 *
 * ## 赤の源
 * `src/components/SessionsPanel.svelte` がまだ無い(import が解けずにファイルごと赤)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };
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

const NOW = 1_796_800_000_000;

const STATUS = {
	working: { status: { kind: 'working' }, display: { symbol: '●', label: 'Working', detail: null } },
	idle: { status: { kind: 'idle' }, display: { symbol: '○', label: 'Idle', detail: null } },
	noState: { status: { kind: 'no_state' }, display: { symbol: '', label: '', detail: null } },
} as const;

function agent(key: string, name: string, kind: 'claude' | 'codex', origin: Record<string, unknown>, state: keyof typeof STATUS): AnyRow {
	return {
		key,
		kind,
		origin,
		...STATUS[state],
		name,
		cwd: '~/work/vellis',
		session_id: null,
		pid: Number(key.replace(/\D/g, '')) || 1,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
	};
}

/** tmux のペインの Claude Code(vellis-2 の 1 つだけのエージェント)。 */
const CLAUDE_IN_2 = agent('pid:4102', 'fix-tests', 'claude', { place: 'tmux', tty: 'ttys031', session: 'vellis-2' }, 'working');
/** vellis-3 の 2 つのエージェント(子の行になる)。 */
const CLAUDE_IN_3 = agent('pid:4103', 'write-docs', 'claude', { place: 'tmux', tty: 'ttys032', session: 'vellis-3' }, 'working');
const CODEX_IN_3 = agent('pid:4104', 'review', 'codex', { place: 'tmux', tty: 'ttys033', session: 'vellis-3' }, 'idle');
/** tmux の外: 付いていない Background。 */
const BG = agent('pid:45898', 'nightly', 'claude', { place: 'background', tty: null }, 'idle');

function tmuxRow(id: string, name: string, agents: AnyRow[], minutesAgo: number): TmuxRow {
	const row: TmuxRow = {
		id,
		name,
		title: 'zsh',
		folder: '.',
		opened: 'none',
		activity: (NOW - minutesAgo * 60_000) / 1000,
		age: `${minutesAgo} min ago`,
		path: '/Users/someone/work/vellis',
	};
	if (agents.length > 0) row.agents = agents;
	return row;
}

let listing: Record<string, unknown> | undefined;
let tmuxListing: {
	available: boolean;
	remote: boolean;
	defaultName: string;
	rows: TmuxRow[];
	host?: string;
	home?: string;
	remoteFailure?: { kind: 'cant_connect' | 'cant_read'; reason: string };
};
/** 置くと agent_panel_list の答えはこれが解けるまで返らない(読みの順を確かめる)。 */
let agentGate: Promise<void> | null = null;
/** 置くと tmux_list はこれが解けるまで返らない(仕上げの前に足した道具。New Session… が最初の答えの前に来たとき)。 */
let tmuxGate: Promise<void> | null = null;
/** 置くと tmux_list はこの文で失敗する(invoke が投げる)。 */
let tmuxThrow: string | null = null;
let openAnswer: unknown = { action: 'tmux', session: 'vellis-9' };
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') {
		if (agentGate) await agentGate;
		return listing === undefined ? undefined : JSON.parse(JSON.stringify(listing));
	}
	if (cmd === 'tmux_list') {
		if (tmuxGate) await tmuxGate;
		if (tmuxThrow !== null) throw new Error(tmuxThrow);
		return JSON.parse(JSON.stringify(tmuxListing));
	}
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'agents_end_session') return { action: 'ended' };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	ask: vi.fn(async () => true),
	confirm: vi.fn(async () => true),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	handlers.set(event, [...(handlers.get(event) ?? []), cb]);
	return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
};
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import { SESSION_KIND_LABELS, SESSION_KIND_MARKS, AGENT_VIEW_MARK } from '$lib/sessions/session-rows';
import {
	END_SESSION_BUTTON,
	END_SESSION_TITLE,
	TMUX_INSTALL_HINT,
	TMUX_NOT_INSTALLED_MESSAGE,
	TMUX_PANES_RETITLED_EVENT,
	TMUX_PANEL_STORAGE_KEY,
	TMUX_SESSION_RENAMED_EVENT,
	endSessionMessage,
} from '$lib/tmux-panel';
import { END_AGENT_SESSION_TITLE } from '$lib/agents/agent-end';
import { AGENTS_SNAPSHOT_EVENT } from '$lib/agents/snapshot';

const ROOT = 'file:///Users/someone/work/vellis';
const END = 'End Session…';

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const kindText = (kind: 'claude' | 'codex' | 'terminal') => `${SESSION_KIND_MARKS[kind]} ${SESSION_KIND_LABELS[kind]}`;
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuLabels = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (label: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === label);
	expect(item, `menu item ${label} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

/** windowFocused: false が既定(定期の読みを止め、ここで起こした読みだけを数える)。 */
function mount(props: Record<string, unknown> = {}) {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const onCreate = vi.fn();
	const result = render(SessionsPanel, {
		props: { rootUri: ROOT, active: true, windowFocused: false, onOpenTmux, onOpenAttach, onCreate, ...props } as never,
	});
	return { ...result, onOpenTmux, onOpenAttach, onCreate };
}

async function firstReadDone() {
	await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(0));
	await settled();
}

function emit(event: string, payload: unknown = {}) {
	for (const h of handlers.get(event) ?? []) h({ payload });
}

beforeEach(() => {
	listing = {
		rows: [CLAUDE_IN_2, CLAUDE_IN_3, CODEX_IN_3, BG],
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
	tmuxListing = {
		available: true,
		remote: false,
		defaultName: 'vellis',
		rows: [tmuxRow('$1', 'vellis', [], 30), tmuxRow('$2', 'vellis-2', [CLAUDE_IN_2], 5), tmuxRow('$3', 'vellis-3', [CLAUDE_IN_3, CODEX_IN_3], 10)],
	};
	agentGate = null;
	tmuxGate = null;
	tmuxThrow = null;
	openAnswer = { action: 'tmux', session: 'vellis-9' };
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	handlers.clear();
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 読み方(契約1・5)
// ---------------------------------------------------------------------------

describe('契約1・5: 1 回の読みは agent_panel_list を先に、答えを待ってから tmux_list', () => {
	it('agent_panel_list の答えが来るまで tmux_list を送らない。来たら tmux_list { showAll: false }', async () => {
		let release!: () => void;
		agentGate = new Promise<void>((resolve) => (release = resolve));
		mount();
		await waitFor(() => expect(of('agent_panel_list').length).toBe(1));
		await settled();
		expect(of('tmux_list'), 'tmux_list waits for the agent list').toHaveLength(0);
		release();
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		expect(of('tmux_list')[0]!.args).toEqual({ showAll: false });
		const order = calls.filter((c) => c.cmd === 'agent_panel_list' || c.cmd === 'tmux_list').map((c) => c.cmd);
		expect(order.slice(0, 2)).toEqual(['agent_panel_list', 'tmux_list']);
	});

	it('Show All が切ってある間、agent_panel_list は引数なし(か showAll: false)。入れると agent_panel_list { showAll: true } → tmux_list { showAll: true }', async () => {
		mount();
		await firstReadDone();
		// 決まりは引数なし。{ showAll: false } でも同じ意味なので受ける(Rust の show_all は Option<bool>)。
		expect([{}, { showAll: false }]).toContainEqual(of('agent_panel_list')[0]!.args ?? {});
		const before = calls.length;
		await fireEvent.click(screen.getByTestId('tmux-show-all'));
		await waitFor(() => expect(calls.slice(before).some((c) => c.cmd === 'tmux_list')).toBe(true));
		const after = calls.slice(before).filter((c) => c.cmd === 'agent_panel_list' || c.cmd === 'tmux_list');
		expect(after[0]).toEqual({ cmd: 'agent_panel_list', args: { showAll: true } });
		expect(after.find((c) => c.cmd === 'tmux_list')!.args).toEqual({ showAll: true });
		expect(JSON.parse(localStorage.getItem(TMUX_PANEL_STORAGE_KEY) ?? 'null'), 'the Show All memo keeps the key of the tmux panel').toEqual({ showAll: true });
	});

	it('agent_panel_list が undefined を答えても落ちず、tmux の行は出る', async () => {
		listing = undefined;
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		expect(screen.queryByTestId('agents-row-pid:45898')).toBeNull();
	});
});

describe('契約1: 知らせと refreshSessions() で 2 つの一覧を読み直す', () => {
	// 仕上げの見直しで改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= 要件95 契約4 の 5「前面でないあいだは取り直さない」・
	// オーケストレーターの指示 P7〔/code-review の指摘〕)。前= AGENTS_SNAPSHOT_EVENT でも、前面でない窓(この describe の mount は
	// windowFocused: false)で agent_panel_list と tmux_list をもう 1 回。後= 前面でない窓では tmux_list を読まない(下の 1 件)。
	// 表に出ていて前面のときに 2 つとも読むことは SessionsPanel.req111-review.wiring.test.ts の P7 が固定する。
	// TMUX_SESSION_RENAMED_EVENT・TMUX_PANES_RETITLED_EVENT(#1073)は今のまま。
	it('AGENTS_SNAPSHOT_EVENT(前面でない窓)→ tmux_list は読まない', async () => {
		mount();
		await firstReadDone();
		await waitFor(() => expect((handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []).length, 'AGENTS_SNAPSHOT_EVENT is listened to').toBeGreaterThan(0));
		const tmuxBefore = of('tmux_list').length;
		emit(AGENTS_SNAPSHOT_EVENT, { machines: [] });
		await settled();
		await new Promise((r) => setTimeout(r, 50));
		await settled();
		expect(of('tmux_list'), 'no tmux_list while the window is not in front').toHaveLength(tmuxBefore);
	});

	for (const [event, name] of [
		[TMUX_SESSION_RENAMED_EVENT, 'TMUX_SESSION_RENAMED_EVENT'],
		[TMUX_PANES_RETITLED_EVENT, 'TMUX_PANES_RETITLED_EVENT'],
	] as const) {
		it(`${name} → agent_panel_list と tmux_list をもう 1 回`, async () => {
			mount();
			await firstReadDone();
			await waitFor(() => expect((handlers.get(event) ?? []).length, `${name} is listened to`).toBeGreaterThan(0));
			const agentsBefore = of('agent_panel_list').length;
			const tmuxBefore = of('tmux_list').length;
			emit(event, event === TMUX_SESSION_RENAMED_EVENT ? { from: 'vellis-2', to: 'work' } : { machines: [] });
			await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(tmuxBefore));
			expect(of('agent_panel_list').length).toBeGreaterThan(agentsBefore);
		});
	}

	it('refreshSessions()(ページが作った直後など)→ 2 つの一覧をすぐ読む', async () => {
		const { component } = mount();
		await firstReadDone();
		const tmuxBefore = of('tmux_list').length;
		const agentsBefore = of('agent_panel_list').length;
		(component as unknown as { refreshSessions: () => void }).refreshSessions();
		await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(tmuxBefore));
		expect(of('agent_panel_list').length).toBeGreaterThan(agentsBefore);
	});
});

// ---------------------------------------------------------------------------
// 行(AC-111-2・3・4・17)
// ---------------------------------------------------------------------------

describe('AC-111-2・4: tmux のセッションの行の種類と状態', () => {
	it('エージェントのいないセッション → 印と語 Terminal・状態なし', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		const kind = screen.getByTestId('session-kind-tmux:$1');
		expect(text(kind)).toBe(kindText('terminal'));
		expect(text(kind.querySelector('.session-kind-mark'))).toBe(SESSION_KIND_MARKS.terminal);
		expect(screen.queryByTestId('session-status-tmux:$1'), 'a Terminal row has no state').toBeNull();
		expect(text(screen.getByTestId('tmux-row-$1').querySelector('.tmux-row-name'))).toBe('vellis');
	});

	it('Claude Code が 1 つ → 印と語 Claude Code・状態はそのエージェントのもの・子の行は無い・自分の行も無い', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
		expect(text(screen.getByTestId('session-kind-tmux:$2'))).toBe(kindText('claude'));
		expect(text(screen.getByTestId('session-status-tmux:$2'))).toBe('● Working');
		expect(screen.queryByTestId('agents-row-pid:4102'), 'the agent is inside the tmux row, not a row of its own').toBeNull();
	});

	it('2 つ以上 → 親は rank の先の子の種類(Working の Claude Code)・tmux の行のすぐ後に子の行(class session-child)が 2 つ', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$3')).toBeTruthy());
		await settled();
		expect(text(screen.getByTestId('session-kind-tmux:$3'))).toBe(kindText('claude'));
		expect(text(screen.getByTestId('session-status-tmux:$3'))).toBe('● Working');
		const children = [screen.getByTestId('agents-row-pid:4103'), screen.getByTestId('agents-row-pid:4104')];
		for (const child of children) expect(child.classList.contains('session-child'), child.dataset.testid).toBe(true);
		expect(text(screen.getByTestId('session-kind-pid:4104'))).toBe(kindText('codex'));
		expect(text(screen.getByTestId('agents-status-pid:4104'))).toMatch(/Idle/);
		const order = [...document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"], [data-testid^="agents-row-"]')].map((el) => el.dataset.testid);
		const at = order.indexOf('tmux-row-$3');
		expect(order.slice(at + 1, at + 3).sort()).toEqual(['agents-row-pid:4103', 'agents-row-pid:4104']);
	});

	it('続けて読むと種類が変わる: Terminal → Claude Code → Terminal(種類は答えから毎回決める)', async () => {
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$1', 'vellis', [], 30)] };
		const { component } = mount();
		await waitFor(() => expect(text(screen.getByTestId('session-kind-tmux:$1'))).toBe(kindText('terminal')));
		const claude = agent('pid:5001', 'new-work', 'claude', { place: 'tmux', tty: 'ttys040', session: 'vellis' }, 'working');
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$1', 'vellis', [claude], 1)] };
		(component as unknown as { refreshSessions: () => void }).refreshSessions();
		await waitFor(() => expect(text(screen.getByTestId('session-kind-tmux:$1'))).toBe(kindText('claude')));
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$1', 'vellis', [], 0)] };
		(component as unknown as { refreshSessions: () => void }).refreshSessions();
		await waitFor(() => expect(text(screen.getByTestId('session-kind-tmux:$1'))).toBe(kindText('terminal')));
		expect(screen.queryByTestId('session-status-tmux:$1')).toBeNull();
	});

	it('AC-111-17: claude agents の画面だけのペイン → 種類 Terminal・agent view の印・状態なし', async () => {
		const view = agent('pid:7001', 'agent view', 'claude', { place: 'tmux', tty: 'ttys050', session: 'vellis-4', client: 'agent_view' }, 'noState');
		tmuxListing = { ...tmuxListing, rows: [tmuxRow('$4', 'vellis-4', [view], 3)] };
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(text(screen.getByTestId('session-kind-tmux:$4'))).toBe(kindText('terminal'));
		expect(text(screen.getByTestId('session-agent-view-tmux:$4'))).toBe(AGENT_VIEW_MARK);
		expect(screen.queryByTestId('session-status-tmux:$4')).toBeNull();
	});
});

describe('AC-111-3: tmux の外のエージェントのセッションは 1 つで 1 行', () => {
	it('付いていない Background は agents-row の 1 行(種類の印と語・状態)', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:45898')).toBeTruthy());
		expect(text(screen.getByTestId('session-kind-pid:45898'))).toBe(kindText('claude'));
		expect(text(screen.getByTestId('agents-status-pid:45898'))).toMatch(/Idle/);
		expect(screen.getAllByTestId('agents-row-pid:45898')).toHaveLength(1);
	});
});

// ---------------------------------------------------------------------------
// AC-111-9: tmux が無い
// ---------------------------------------------------------------------------

describe('AC-111-9: tmux が無いとき、2 行の案内・「+」は灰色・tmux の外の行は出る', () => {
	it('tmux_list の available=false → tmux-notice に 2 行・sessions-new は灰色・Background の行は出る・空の文言は出ない', async () => {
		tmuxListing = { available: false, remote: false, defaultName: 'vellis', rows: [] };
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		const notice = text(screen.getByTestId('tmux-notice'));
		expect(notice).toContain(TMUX_NOT_INSTALLED_MESSAGE);
		expect(notice).toContain(TMUX_INSTALL_HINT);
		expect(isGreyed(screen.getByTestId('sessions-new'))).toBe(true);
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:45898')).toBeTruthy());
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
		await fireEvent.click(screen.getByTestId('sessions-new'));
		await settled();
		expect(menuItems(), 'a greyed + opens no menu').toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-111-12・18: 右クリックと End Session…
// ---------------------------------------------------------------------------

async function rightClick(testId: string) {
	await waitFor(() => expect(screen.getByTestId(testId)).toBeTruthy());
	await settled();
	await fireEvent.contextMenu(screen.getByTestId(testId));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

describe('AC-111-12・18: tmux の行の End Session… は kill-session・子の行は要件110 の終わらせ方', () => {
	it('tmux の行(エージェントあり)の右クリック: Open・Open and Detach Others・Copy Folder Path・Rename Session…・End Session…', async () => {
		mount();
		await rightClick('tmux-row-$2');
		expect(menuLabels()).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', END]);
	});

	it('End Session… → 題 End tmux Session?・本文はセッションとその中のすべて → End Session で tmux_kill_session { session }。agents_end_session は送らない', async () => {
		mount();
		await rightClick('tmux-row-$2');
		dialog.mockResolvedValueOnce(END_SESSION_BUTTON);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(of('tmux_kill_session')).toHaveLength(1));
		expect(dialog).toHaveBeenCalledTimes(1);
		const [body, options] = dialog.mock.calls[0]!;
		expect(body).toBe(endSessionMessage('vellis-2'));
		expect(body).toBe('“vellis-2” and everything running in it will be ended.');
		expect(options).toMatchObject({ title: END_SESSION_TITLE });
		expect(of('tmux_kill_session')[0]!.args).toEqual({ session: 'vellis-2' });
		expect(of('agents_end_session')).toHaveLength(0);
	});

	it('子の行の End Session… → 要件110 のシート(End Agent Session?)→ agents_end_session { key }。tmux_kill_session は送らない', async () => {
		mount();
		await rightClick('agents-row-pid:4104');
		expect(menuLabels()).toContain(END);
		dialog.mockResolvedValueOnce(END_SESSION_BUTTON);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(dialog.mock.calls[0]![1]).toMatchObject({ title: END_AGENT_SESSION_TITLE });
		expect(of('agents_end_session')[0]!.args).toEqual({ key: 'pid:4104' });
		expect(of('tmux_kill_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 名前の変更の欄と IME
// ---------------------------------------------------------------------------

describe('名前の変更の欄: 変換の途中の Escape ではやめない', () => {
	it('isComposing の Escape(keyCode 229)では欄が残り、ふつうの Escape で閉じる(何も送らない)', async () => {
		mount();
		await rightClick('tmux-row-$1');
		await fireEvent.click(menuItem('Rename Session…'));
		const input = await waitFor(() => screen.getByTestId('tmux-rename-input'));
		await fireEvent.keyDown(input, { key: 'Escape', isComposing: true, keyCode: 229 });
		await settled();
		expect(screen.queryByTestId('tmux-rename-input'), 'an IME cancel does not close the field').not.toBeNull();
		await fireEvent.keyDown(screen.getByTestId('tmux-rename-input'), { key: 'Escape' });
		await waitFor(() => expect(screen.queryByTestId('tmux-rename-input')).toBeNull());
		expect(of('tmux_rename_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-111-16
// ---------------------------------------------------------------------------

describe('AC-111-16: 付いていない Background を押すと、名前を聞かずに agent_panel_open({ key }) だけ', () => {
	it('agent_panel_open { key } → 答えの tmux のセッションを onOpenTmux(session, false)。文字の入力欄は 1 つも出ない', async () => {
		const { onOpenTmux } = mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:45898')).toBeTruthy());
		await settled();
		await fireEvent.click(screen.getByTestId('agents-row-pid:45898'));
		await waitFor(() => expect(of('agent_panel_open')).toHaveLength(1));
		expect(of('agent_panel_open')[0]!.args).toEqual({ key: 'pid:45898' });
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('vellis-9', false));
		expect(document.querySelectorAll('input[type="text"], input:not([type]), textarea'), 'no name input').toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
		expect(of('agent_panel_new_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約7: File ▸ New Session… がパネルの最初の読みの前に来たとき(仕上げの前に足した・test-writer 2026-12-19)
// ページは隠れていたパネルを出した直後に openLaunchMenu() を呼ぶ(revealPanel('sessions') → tick → openLaunchMenu)。そのときパネルは
// まだ tmux の最初の答えを持たない。答えが来た後に 3 種類のメニューを開く(1 回だけ)。tmux が無い・tmux_list が失敗・機械が読めない
// ときは開かず「+」は灰色のまま。root が替わったら控えを捨てる。root の無い窓では何もしない(「+」も)。
// ---------------------------------------------------------------------------

const LAUNCH_ITEMS = ['Claude Code', 'Codex', 'Terminal'];
const SSH_HOST = 'alice@nas:2222';
const SSH_ROOT = `ssh://${SSH_HOST}/home/alice/notes`;
const ROOT_B = 'file:///Users/someone/work/other';
const CANT_CONNECT = { kind: 'cant_connect' as const, reason: "Can't connect to alice@nas:2222. Connection refused." };

function gate(): { promise: Promise<void>; release: () => void } {
	let release!: () => void;
	const promise = new Promise<void>((resolve) => (release = resolve));
	return { promise, release };
}

const openLaunch = (component: unknown) => (component as { openLaunchMenu: () => void }).openLaunchMenu();
const refreshOf = (component: unknown) => (component as { refreshSessions: () => void }).refreshSessions();

function useSshMachine(over: Partial<typeof tmuxListing> = {}) {
	listing = { ...listing, remote: true, rows: [], home: '/home/alice', rootDisplay: '~/notes', defaultName: 'notes' };
	tmuxListing = { available: true, remote: true, host: SSH_HOST, home: '/home/alice', defaultName: 'notes', rows: [], ...over };
}

describe('契約7: New Session…(openLaunchMenu)がパネルの最初の読みの前に来たとき', () => {
	for (const which of ['agent_panel_list', 'tmux_list'] as const) {
		it(`${which} の答えの前に openLaunchMenu() → その時はメニューを出さず「+」は灰色。tmux の答えが来たら 3 種類のメニューが開く(控えは 1 回だけ)`, async () => {
			const g = gate();
			if (which === 'agent_panel_list') agentGate = g.promise;
			else tmuxGate = g.promise;
			const { component, onCreate } = mount();
			await waitFor(() => expect(of(which).length).toBe(1));
			await settled();
			if (which === 'agent_panel_list') expect(of('tmux_list'), 'tmux has not been asked yet').toHaveLength(0);
			openLaunch(component);
			await settled();
			expect(menuItems(), 'no menu before tmux answered').toHaveLength(0);
			expect(isGreyed(screen.getByTestId('sessions-new')), '+ waits for tmux’s answer').toBe(true);

			agentGate = null;
			tmuxGate = null;
			g.release();
			await waitFor(() => expect(menuLabels()).toEqual(LAUNCH_ITEMS));
			for (const label of LAUNCH_ITEMS) expect(isGreyed(menuItem(label)), label).toBe(false);
			expect(onCreate, 'nothing is made before a choice').not.toHaveBeenCalled();
			await fireEvent.click(menuItem('Terminal'));
			await settled();
			expect(onCreate).toHaveBeenCalledTimes(1);
			expect(onCreate).toHaveBeenCalledWith('shell');
			expect(menuItems(), 'the menu closes').toHaveLength(0);

			// The wish was used once: a later read opens no menu.
			const before = of('tmux_list').length;
			refreshOf(component);
			await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(before));
			await settled();
			expect(menuItems(), 'the menu does not open again by itself').toHaveLength(0);
			expect(onCreate).toHaveBeenCalledTimes(1);
		});
	}

	it('答えが tmux が無い(available=false)→ メニューは開かない・「+」は灰色・tmux-notice', async () => {
		const g = gate();
		tmuxGate = g.promise;
		tmuxListing = { available: false, remote: false, defaultName: 'vellis', rows: [] };
		const { component, onCreate } = mount();
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		openLaunch(component);
		await settled();
		tmuxGate = null;
		g.release();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(isGreyed(screen.getByTestId('sessions-new'))).toBe(true);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('tmux_list が失敗した → メニューは開かない・「+」は灰色のまま。後で読めても控えから開かない', async () => {
		const g = gate();
		tmuxGate = g.promise;
		tmuxThrow = 'tmux: server exited unexpectedly';
		const { component, onCreate } = mount();
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		openLaunch(component);
		await settled();
		tmuxGate = null;
		g.release();
		await waitFor(() => expect(screen.getByTestId('tmux-error')).toBeTruthy());
		await settled();
		expect(menuItems(), 'a failed read opens no menu').toHaveLength(0);
		expect(isGreyed(screen.getByTestId('sessions-new')), '+ stays greyed (tmux never answered)').toBe(true);

		tmuxThrow = null;
		refreshOf(component);
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await settled();
		expect(menuItems(), 'the wish was dropped with the failure').toHaveLength(0);
		expect(isGreyed(screen.getByTestId('sessions-new'))).toBe(false);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('ssh の root で機械が読めない(remoteFailure)→ メニューは開かない・「+」は灰色・理由の 1 行', async () => {
		useSshMachine({ remoteFailure: CANT_CONNECT });
		const g = gate();
		tmuxGate = g.promise;
		const { component, onCreate } = mount({ rootUri: SSH_ROOT });
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		openLaunch(component);
		await settled();
		tmuxGate = null;
		g.release();
		await waitFor(() => expect(text(screen.getByTestId('tmux-notice'))).toContain(CANT_CONNECT.reason));
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(isGreyed(screen.getByTestId('sessions-new'))).toBe(true);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('答えの前に root が替わった(手元の root → 別の手元の root)→ 控えを捨てる: 新しい root の答えでもメニューは開かない。「+」は効く', async () => {
		const g = gate();
		tmuxGate = g.promise;
		const { component, rerender, onCreate, onOpenTmux, onOpenAttach } = mount();
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		openLaunch(component);
		await settled();
		await rerender({ rootUri: ROOT_B, active: true, windowFocused: false, onOpenTmux, onOpenAttach, onCreate } as never);
		await waitFor(() => expect(of('tmux_list').length).toBe(2));
		tmuxGate = null;
		g.release();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await settled();
		expect(menuItems(), 'New Session… asked for the old root opens nothing for the new one').toHaveLength(0);
		expect(onCreate).not.toHaveBeenCalled();
		expect(isGreyed(screen.getByTestId('sessions-new'))).toBe(false);
		await fireEvent.click(screen.getByTestId('sessions-new'));
		await waitFor(() => expect(menuLabels()).toEqual(LAUNCH_ITEMS));
	});

	it('答えの前に root が替わった(ssh の root → 手元の root)→ 控えを捨てる: メニューは開かない', async () => {
		useSshMachine();
		const g = gate();
		tmuxGate = g.promise;
		const { component, rerender, onCreate, onOpenTmux, onOpenAttach } = mount({ rootUri: SSH_ROOT });
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		openLaunch(component);
		await settled();
		// This Mac's answers (the ssh root's read still waiting gets them too, and is dropped as an old read).
		listing = { ...listing, remote: false, rows: [CLAUDE_IN_2, CLAUDE_IN_3, CODEX_IN_3, BG], home: '/Users/someone', rootDisplay: '~/work/vellis', defaultName: 'vellis' };
		tmuxListing = { available: true, remote: false, defaultName: 'vellis', rows: [tmuxRow('$1', 'vellis', [], 30)] };
		await rerender({ rootUri: ROOT, active: true, windowFocused: false, onOpenTmux, onOpenAttach, onCreate } as never);
		await waitFor(() => expect(of('tmux_list').length).toBeGreaterThanOrEqual(2));
		tmuxGate = null;
		g.release();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it('root の無い窓: openLaunchMenu()(答えの前も後も)と「+」は何もしない', async () => {
		const g = gate();
		tmuxGate = g.promise;
		const { component, onCreate } = mount({ rootUri: null });
		await settled();
		openLaunch(component);
		await settled();
		tmuxGate = null;
		g.release();
		for (let i = 0; i < 3; i++) await settled();
		expect(menuItems(), 'the wish before the answer opens nothing').toHaveLength(0);
		openLaunch(component);
		await settled();
		expect(menuItems(), 'New Session… does nothing without a root').toHaveLength(0);
		await fireEvent.click(screen.getByTestId('sessions-new'));
		await settled();
		expect(menuItems(), '+ does nothing without a root').toHaveLength(0);
		expect(onCreate).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 2 回目の見直し Q1(test-writer 2026-12-19): 1 回の読みの 2 つの答えは、tmux_list が答えた(か失敗した)あとでまとめて出す
// 契約2・3・6(同じエージェントを 2 か所に出さない)。agent_panel_list の答えを先に画面に入れると、tmux_list を待つ間
// (ssh の root では数秒)、前の tmux の行が結んでいない新しいエージェント X が tmux の外の単独の行として出る。tmux_list が
// 失敗すると前の tmux の行が残り、X が単独の行のままになる。
// 保つこと(ほかのファイルが固定): 読みの順(agent_panel_list → tmux_list)・片方の失敗でもう片方は読む・古い読みは世代で捨てる・
// ssh の root は 5 秒・重ねない。
// ---------------------------------------------------------------------------

/** vellis-2 で新しく動き出した Claude Code(vellis-2 は CLAUDE_IN_2 とこれの 2 つになり、子の行が 2 つ出る)。 */
const NEW_IN_2 = agent('pid:4200', 'new-x', 'claude', { place: 'tmux', tty: 'ttys061', session: 'vellis-2' }, 'idle');

/** X が加わった次の読みの答え(agent_panel_list にも tmux_list の vellis-2 にも X がいる)。 */
function withNewAgent() {
	listing = { ...listing, rows: [CLAUDE_IN_2, NEW_IN_2, CLAUDE_IN_3, CODEX_IN_3, BG] };
	tmuxListing = {
		...tmuxListing,
		rows: [tmuxRow('$1', 'vellis', [], 30), tmuxRow('$2', 'vellis-2', [CLAUDE_IN_2, NEW_IN_2], 1), tmuxRow('$3', 'vellis-3', [CLAUDE_IN_3, CODEX_IN_3], 10)],
	};
}

const placesOf = (key: string) => screen.queryAllByTestId(`agents-row-${key}`);

/** 前の表示(X の無い読み)のまま: vellis-2 は 1 つだけの Claude Code(子の行なし)・vellis-3 の子の行・Background の行。 */
function expectFirstDisplay(why: string) {
	expect(placesOf('pid:4200'), `${why}: X is not shown anywhere yet`).toHaveLength(0);
	expect(screen.getByTestId('tmux-row-$1'), why).toBeTruthy();
	expect(screen.getByTestId('tmux-row-$2'), why).toBeTruthy();
	expect(text(screen.getByTestId('session-kind-tmux:$2')), why).toBe(kindText('claude'));
	expect(placesOf('pid:4102'), `${why}: CLAUDE_IN_2 is still inside vellis-2 (no row of its own, no child row)`).toHaveLength(0);
	expect(placesOf('pid:4103'), why).toHaveLength(1);
	expect(placesOf('pid:4104'), why).toHaveLength(1);
	expect(placesOf('pid:45898'), why).toHaveLength(1);
}

/** X が vellis-2 の子の行として 1 か所だけに出る(tmux の外の単独の行ではない)。 */
function expectNewAgentOnceUnderItsSession() {
	const xs = placesOf('pid:4200');
	expect(xs, 'X is shown in one place only').toHaveLength(1);
	expect(xs[0]!.classList.contains('session-child'), 'X is a child row of its tmux session, not a row outside tmux').toBe(true);
	const order = [...document.querySelectorAll<HTMLElement>('[data-testid^="tmux-row-"], [data-testid^="agents-row-"]')].map((el) => el.dataset.testid);
	const at = order.indexOf('tmux-row-$2');
	expect(order.slice(at + 1, at + 3).sort(), 'the two child rows right after vellis-2').toEqual(['agents-row-pid:4102', 'agents-row-pid:4200']);
	for (const key of ['pid:4102', 'pid:45898']) expect(placesOf(key), key).toHaveLength(1);
}

/** 画面に描き直す機会を与える(答えが来ていれば、ここまでに出る)。 */
async function letItDraw() {
	await settled();
	await new Promise((r) => setTimeout(r, 30));
	await settled();
}

describe('Q1 契約2・3・6: 1 回の読みの 2 つの答えは、tmux_list が答えたあとでまとめて出す(中間の状態を出さない)', () => {
	it('tmux_list の答えを止めている間、agent_panel_list が新しいエージェント X を返しても X は出ない(前の表示のまま)。tmux_list が答えたら X は vellis-2 の子の行として 1 か所だけに出る', async () => {
		const { component } = mount();
		await firstReadDone();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
		expectFirstDisplay('the first read');

		withNewAgent();
		const g = gate();
		tmuxGate = g.promise;
		const agentsBefore = of('agent_panel_list').length;
		const tmuxBefore = of('tmux_list').length;
		refreshOf(component);
		// tmux_list が呼ばれた= agent_panel_list は X を答え終えた。
		await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(tmuxBefore));
		expect(of('agent_panel_list').length).toBeGreaterThan(agentsBefore);
		await letItDraw();
		expectFirstDisplay('while tmux_list has not answered (agent_panel_list already answered with X)');

		tmuxGate = null;
		g.release();
		await waitFor(() => expect(placesOf('pid:4200')).toHaveLength(1));
		await settled();
		expectNewAgentOnceUnderItsSession();
		expect(text(screen.getByTestId('session-kind-tmux:$2'))).toBe(kindText('claude'));
	});

	it('最初の読みでも、tmux_list が答えるまでエージェントの行を出さない(tmux のセッションの中のエージェントを tmux の外の行として先に出さない)', async () => {
		const g = gate();
		tmuxGate = g.promise;
		mount();
		await waitFor(() => expect(of('tmux_list').length).toBe(1));
		await letItDraw();
		for (const key of ['pid:4102', 'pid:4103', 'pid:4104', 'pid:45898']) {
			expect(placesOf(key), `${key}: no agent row before tmux_list answered`).toHaveLength(0);
		}

		tmuxGate = null;
		g.release();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
		await settled();
		expect(placesOf('pid:4102'), 'CLAUDE_IN_2 is inside vellis-2 (no row of its own)').toHaveLength(0);
		expect(placesOf('pid:45898'), 'the Background is one row outside tmux').toHaveLength(1);
		expect(placesOf('pid:4103')).toHaveLength(1);
		expect(placesOf('pid:4104')).toHaveLength(1);
	});

	it('手元の窓で tmux_list が失敗 → 前の tmux の行と前のエージェントの結び付けを保ち、X を tmux の外の単独の行に出さない。次に読めたら X は 1 か所だけ', async () => {
		const { component } = mount();
		await firstReadDone();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
		expectFirstDisplay('the first read');

		withNewAgent();
		tmuxThrow = 'tmux: server exited unexpectedly';
		const tmuxBefore = of('tmux_list').length;
		refreshOf(component);
		await waitFor(() => expect(screen.getByTestId('tmux-error')).toBeTruthy());
		expect(of('tmux_list').length, 'tmux_list was asked (and failed)').toBeGreaterThan(tmuxBefore);
		await letItDraw();
		expectFirstDisplay('after tmux_list failed (the tmux rows read last stay)');
		expect(screen.getByTestId('tmux-row-$3')).toBeTruthy();

		tmuxThrow = null;
		refreshOf(component);
		await waitFor(() => expect(placesOf('pid:4200')).toHaveLength(1));
		await waitFor(() => expect(screen.queryByTestId('tmux-error')).toBeNull());
		await settled();
		expectNewAgentOnceUnderItsSession();
	});
});
