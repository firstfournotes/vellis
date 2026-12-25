/**
 * 要件111 ステージ2(ssh の root の窓)× 要件109 ステージ2(リモートの Background の行)の受け入れテスト — Sessions のパネルの描き方と押下
 * (component プロジェクト・JSDOM)。test-writer 2026-12-20(`loop/req-111-stage2` に `loop/req-109-stage2` を取り込んだマージの途中で足した)。
 * 正本= docs/requirements/req-111.md 契約2 の 2・契約4・14・19・追補a の 1・AC-111-3・15、req-109.md 契約1・3・4・8・AC-109-1・3・4・6・
 * 判断の記録「ステージ2」の 1・3、req-113.md 契約2・7。
 *
 * 要件109 ステージ2 は Rust だけを変えた(ssh の root の窓の `agent_panel_list` の行に、リモートの tmux のペインから付いている Background を
 * `Origin::TmuxBackground`〔JSON は `place: 'tmux'`・`session`・`background_id`・`pane_pid`〕で、付いていない Background を
 * `Origin::BackgroundOutsideTmux`〔`place: 'background'`・`outside_tmux: true`〕で出す・押すとリモートの tmux にセッションを作って
 * `{ action: 'tmux', session, host }` を答える)。要件111 ステージ1 の Rust は、ssh の root の `tmux_list` の行に、そのマシンの読みの行を
 * セッションの名前で結ぶ(`attach_session_agents_by_name`。`Origin::TmuxBackground` の `session` も)。このテストは、その 2 つの答えを
 * 受けた Sessions のパネルが、要件111 の決まりで出すことを固定する(invoke の偽物で答えを与える。Rust は動かさない):
 * - 付いている Background(AC-109-1・6 → AC-111-3): tmux のセッションの行の中身(種類・状態はその Background のもの・名前が同じなら
 *   1 回だけ〔要件113 契約7〕)。自分の行は出さず、場所の欄も `· Background` の字も出さない(要件111 判断の記録 ステージ1 の 16)
 * - 付いていない Background(AC-109-3・6): tmux の外の 1 行。場所の欄は `Background`、印 `Outside tmux` と説明。ペインが分からない読みの
 *   Background(`outside_tmux` が無い=要件109 判断の記録 ステージ2 の 3)には印を出さない
 * - 付いていない Background を押す(AC-109-4・6・追補a の 1): key だけを送り(名前を聞かない)、答え `{ action: 'tmux', session, host }` を
 *   そのマシンの tmux のセッションのタブとして開く(`onOpenTmux(session, false, host)`。claude-attach のタブは開かない)
 * - 次の読みでその Background が tmux の行に入ったら、その行を押すのは Open(要件111 契約14: `agent_panel_open` を送らず `onOpenTmux`)
 *
 * 赤の源: 無い見込み(フロントの決まりはステージ1 のまま=最初から緑の見張り)。赤なら、マージで入った Rust の答えの形か
 * SessionsPanel の配線が要件111 の決まりからずれている(implementer への申し送り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string };

const NOW = 1_796_800_000_000;
const HOST = 'vellis-e2e';
const ROOT = `ssh://${HOST}/home/someone/w/proj108`;

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'other', tty: null },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/w/proj108',
		session_id: null,
		pid: null,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

/** 要件109 契約1・8: リモートの tmux のペイン(pid 9101)から `claude attach bg108a` で付いている Background(セッション g108-bg の中)。 */
const ATTACHED = row(`remote:${HOST}:bg:bg108a`, {
	origin: { place: 'tmux', tty: null, session: 'g108-bg', background_id: 'bg108a', pane_pid: 9101 },
	status: { kind: 'needs_permission' },
	display: { symbol: '◆', label: 'Needs permission', detail: null },
	name: 'g108-bg',
	session_id: 'bg108a',
});
/** 要件109 契約3・8: どのペインからも付いていない Background(ペインは読めた)。 */
const OUTSIDE = row(`remote:${HOST}:bg:bg108wt`, {
	origin: { place: 'background', tty: null, outside_tmux: true },
	name: 'g108-wt',
	session_id: 'bg108wt',
});
/** 要件109 判断の記録 ステージ2 の 3: ペインが分からない読みの Background(印を出さない=行を変えない)。 */
const UNKNOWN_PANES = row(`remote:${HOST}:bg:bg108u`, {
	origin: { place: 'background', tty: null },
	name: 'g108-unknown',
	session_id: 'bg108u',
	started_at_ms: NOW - 950_000,
});

type TmuxRowFixture = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string; path?: string; agents?: AnyRow[] };
function tmuxRow(id: string, name: string, agents: AnyRow[] = []): TmuxRowFixture {
	return { id, name, title: 'zsh', folder: '.', opened: 'none', activity: Math.floor((NOW - 30_000) / 1000), age: '30 sec ago', path: '/home/someone/w/proj108', agents };
}

let agentRows: AnyRow[] = [];
let tmuxRows: TmuxRowFixture[] = [];
let openAnswer: unknown = { action: 'shown' };
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') {
		return JSON.parse(
			JSON.stringify({
				rows: agentRows,
				rootDisplay: '~/w/proj108',
				home: '/home/someone',
				remote: true,
				tmuxAvailable: true,
				claudeFound: true,
				codexFound: true,
				failure: null,
				defaultName: 'proj108',
				worktrees: {},
			}),
		);
	}
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify({ available: true, remote: true, host: HOST, home: '/home/someone', defaultName: 'proj108', rows: tmuxRows }));
	if (cmd === 'agent_panel_open') return openAnswer;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => undefined) }));

import SessionsPanel from './SessionsPanel.svelte';
import { OUTSIDE_TMUX_HINT, OUTSIDE_TMUX_MARK } from '$lib/agents/snapshot';
import { SESSION_KIND_LABELS, SESSION_KIND_MARKS } from '$lib/sessions/session-rows';

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const panelText = () => text(document.querySelector('.sessions-panel'));

function mount() {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const onCreate = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, windowFocused: true, onOpenTmux, onOpenAttach, onCreate } as never });
	return {
		...result,
		onOpenTmux,
		onOpenAttach,
		refreshSessions: () => (result.component as unknown as { refreshSessions: () => void }).refreshSessions(),
	};
}

async function flush() {
	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await tick();
		await Promise.resolve();
		await tick();
	}
}

beforeEach(() => {
	agentRows = [];
	tmuxRows = [];
	openAnswer = { action: 'shown' };
	calls.length = 0;
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
});

describe('AC-109-1・6 → AC-111-3: ssh の root の窓で、リモートの tmux のペインから付いている Background は、そのセッションの行の中身', () => {
	it('tmux_list の g108-bg の行に入る: 種類 Claude Code・状態はその Background のもの・名前は 1 回だけ。自分の行・場所の欄・`· Background` は無い', async () => {
		tmuxRows = [tmuxRow('$5', 'g108-bg', [ATTACHED])];
		agentRows = [ATTACHED];
		mount();
		await flush();
		const line = screen.getByTestId('tmux-row-$5');
		expect(screen.queryByTestId(`agents-row-${ATTACHED.key}`), 'not a row of its own').toBeNull();
		expect(text(line.querySelector('.tmux-row-name'))).toBe('g108-bg');
		expect(line.querySelector('.session-agent-name'), '要件113 契約7: the same name is shown once').toBeNull();
		expect(text(screen.getByTestId('session-status-tmux:$5'))).toBe('◆ Needs permission');
		expect(text(screen.getByTestId('session-kind-tmux:$5'))).toBe(`${SESSION_KIND_MARKS.claude} ${SESSION_KIND_LABELS.claude}`);
		expect(line.querySelector('.agents-row-place'), 'a tmux row has no place cell').toBeNull();
		expect(line.querySelector('[data-testid^="agents-outside-tmux-"]'), 'an attached Background is not outside tmux').toBeNull();
		expect(panelText()).not.toContain('Background');
	});

	it('セッションの名前が Background の名前と違えば、その名前を添える(要件113 契約7)。それでも場所の欄と `· Background` は無い', async () => {
		const renamed = { ...ATTACHED, origin: { place: 'tmux', tty: null, session: 'g108-bg-2', background_id: 'bg108a', pane_pid: 9101 } };
		tmuxRows = [tmuxRow('$6', 'g108-bg-2', [renamed])];
		agentRows = [renamed];
		mount();
		await flush();
		const line = screen.getByTestId('tmux-row-$6');
		expect(text(line.querySelector('.tmux-row-name'))).toBe('g108-bg-2');
		expect(text(line.querySelector('.session-agent-name'))).toBe('g108-bg');
		expect(screen.queryByTestId(`agents-row-${renamed.key}`)).toBeNull();
		expect(panelText()).not.toContain('Background');
	});
});

describe('AC-109-3・6 → AC-111-3: 付いていない Background は tmux の外の 1 行(印と説明)', () => {
	it('場所の欄は `Background`・印 `Outside tmux` と説明。ペインが分からない読みの Background には印を出さない', async () => {
		tmuxRows = [];
		agentRows = [OUTSIDE, UNKNOWN_PANES];
		mount();
		await flush();
		const outside = screen.getByTestId(`agents-row-${OUTSIDE.key}`);
		expect(text(outside.querySelector('.agents-row-place'))).toBe('Background');
		const mark = screen.getByTestId(`agents-outside-tmux-${OUTSIDE.key}`);
		expect(outside.contains(mark)).toBe(true);
		expect(text(mark)).toBe(OUTSIDE_TMUX_MARK);
		expect(mark.getAttribute('title')).toBe(OUTSIDE_TMUX_HINT);
		const unknown = screen.getByTestId(`agents-row-${UNKNOWN_PANES.key}`);
		expect(text(unknown.querySelector('.agents-row-place'))).toBe('Background');
		expect(screen.queryByTestId(`agents-outside-tmux-${UNKNOWN_PANES.key}`), 'the panes were not read: the row is not changed').toBeNull();
		expect(document.querySelectorAll('[data-testid^="tmux-row-"]')).toHaveLength(0);
	});
});

describe('AC-109-4・6・追補a の 1: 付いていない Background を押す → そのマシンの tmux のセッションのタブ', () => {
	it('key だけを送り(名前を聞かない)、答え { action: tmux, session, host } → onOpenTmux(session, false, host)。claude-attach は開かない', async () => {
		tmuxRows = [];
		agentRows = [OUTSIDE];
		openAnswer = { action: 'tmux', session: 'g108-wt', host: HOST };
		const { onOpenTmux, onOpenAttach } = mount();
		await flush();
		await fireEvent.click(screen.getByTestId(`agents-row-${OUTSIDE.key}`));
		await flush();
		const sent = of('agent_panel_open');
		expect(sent).toHaveLength(1);
		expect(sent[0].args).toEqual({ key: OUTSIDE.key });
		expect(document.querySelectorAll('.sessions-panel input[type="text"]'), 'no name is asked').toHaveLength(0);
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('g108-wt', false, HOST);
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('次の読みでその Background が作ったセッションの行に入る → その行を押すのは Open(agent_panel_open を送らず onOpenTmux(session, false, host))', async () => {
		tmuxRows = [];
		agentRows = [OUTSIDE];
		openAnswer = { action: 'tmux', session: 'g108-wt', host: HOST };
		const { onOpenTmux, refreshSessions } = mount();
		await flush();
		await fireEvent.click(screen.getByTestId(`agents-row-${OUTSIDE.key}`));
		await flush();
		// 次の読み: リモートのペインから付いた(Origin::TmuxBackground)行が、作ったセッション g108-wt の行に結ばれて来る。
		const tied = { ...OUTSIDE, origin: { place: 'tmux', tty: null, session: 'g108-wt', background_id: 'bg108wt', pane_pid: 9202 } };
		tmuxRows = [tmuxRow('$7', 'g108-wt', [tied])];
		agentRows = [tied];
		refreshSessions();
		await flush();
		expect(screen.queryByTestId(`agents-row-${OUTSIDE.key}`), 'the Background is no row of its own any more').toBeNull();
		const line = screen.getByTestId('tmux-row-$7');
		expect(text(screen.getByTestId('session-status-tmux:$7'))).toBe('○ Idle');
		expect(line.querySelector('[data-testid^="agents-outside-tmux-"]')).toBeNull();
		onOpenTmux.mockClear();
		calls.length = 0;
		await fireEvent.click(line);
		await flush();
		expect(of('agent_panel_open'), 'a session’s row is Open (要件111 契約14)').toHaveLength(0);
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('g108-wt', false, HOST);
	});
});
