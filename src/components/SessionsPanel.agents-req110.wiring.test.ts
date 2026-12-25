/**
 * 要件111 第2周a で AgentSessionsPanel.req110.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約1。パネルが 1 つになり、tmux のパネルに知らせる道
 * `onSessionEnded` が無くなった。終わらせたあとは同じパネルが 2 つの一覧= agent_panel_list と tmux_list を読み直す):
 * - ended・notice: 「ページに知らせる(onSessionEnded が 1 回)」→「同じパネルが tmux_list も読み直す」
 * - 終わらせないとき(Cancel・Escape・ほかの答え・シートが出せない・灰色の項目・ssh の root): 「onSessionEnded を呼ばない」→「どちらの一覧も読み直さない」
 * - 終わらせるときに送るもの: agent_panel_list・agents_end_session だけ(tmux_list を送らない)→ agent_panel_list・agents_end_session・tmux_list
 *   (kill も open も送らないのは同じ)
 * - 仕上げ 2 回目(C)の「Rust が答えた」の待ち方: onSessionEnded の 1 回 → 終わらせた後の tmux_list の読み(道具。期待は同じ)
 * 不変(移す)で直したのは: import 先・prop(onSessionEnded は無い)・testid(agents-new → sessions-new)・invoke の偽物に tmux_list の答え
 * (tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行)を足したこと・`$lib/events` のモック・
 * 部品のソースのパスを SessionsPanel.svelte に替え、パネルの箱の規則を `.agents-panel` の名前でなく描いた部品のいちばん外の要素の class から引くこと・
 * mount の既定を windowFocused: false にしたこと(定期の読み= TMUX_REFRESH_INTERVAL_MS を止め、終わらせたことによる読みだけを数えるため。
 * 決まりでは windowFocused は定期の読みだけに効く)。
 *
 * 要件111 ステージ2 で要件110 ステージ2(`loop/req-110-stage2` 73ef84c1)を取り込んだ(2026-12-20・区分=仕様の変更に合わせる。根拠= req-110.md
 * 契約9・AC-110-7 と req-111.md 契約1・14・19・AC-111-12・15): 要件110 ステージ2 は移す前の AgentSessionsPanel.req110.wiring.test.ts の ssh の root の
 * 窓の 1 件を「灰色(END_SESSION_REMOTE_UNAVAILABLE)・何も起きない」→「押せて、シート → {key} だけ → agent_panel_list を読み直す → onSessionEnded」に
 * 改め、Other の行の 1 件を足した。ここでは、onSessionEnded を上の A と同じく「同じパネルが agent_panel_list と tmux_list を読み直す」に読み替えて
 * 2 件とも引き継いだ(要件110 ステージ2 のほかの期待はそのまま)。前の「ssh の root では灰色・どちらの一覧も読み直さない」の 1 件は、仕様が変わった
 * ので無くなった。END_SESSION_REMOTE_UNAVAILABLE の import は要件110 ステージ2 のとおり外した。
 *
 * --- 以下は移す前の頭のコメント(要件110 ステージ1 周回2) ---
 *
 * 要件110 ステージ1 周回2(画面の側)の受け入れテスト — Agents のパネル `AgentSessionsPanel.svelte` の右クリックの End Session…
 * (docs/requirements/req-110.md 契約1・2・3・6・7・8 / AC-110-1・2・6 と AC-110-3〜5 の画面の側。component プロジェクト・JSDOM)。
 * 同じ関数の値は src/lib/agents/agent-end.req110.acceptance.test.ts(全文の契約はその冒頭)。Agents の窓は ./agents/AgentsWindowView.req110.wiring.test.ts。
 *
 * ## 実装への契約(test-writer 2026-12-14 周回2。部品の分)
 * - 右クリックのメニューは `agentRowMenuItems(row, { remote: listing.remote })` の並びで描く(今の `role="menu"` に `role="menuitem"` のボタン)=
 *   Open・Open and Detach Others(tmux の行だけ)・Copy Folder Path・End Session…。Open・Open and Detach Others・Copy Folder Path の動きは今のまま(契約8)
 * - 押せない End Session…(tmux の外の対話の行・ssh の root の窓の行)は灰色(`disabled` か `aria-disabled="true"`)で、`title` に理由
 *   (`agentEndState(...).reason`)。押しても何も起動しない(シートも invoke も無い)
 * - End Session… を押すとメニューを閉じ、`endAgentRow(row, { onNotice, onRefresh }, { remote: listing.remote })`:
 *   onNotice → 今の 1 行(`data-testid="agents-click-notice"`。`AGENTS_PANEL_NOTICE_MS` で消える)・onRefresh → このパネルの一覧をすぐ取り直す
 *   (`agent_panel_list`)と、新しい prop `onSessionEnded?: () => void` を呼ぶ(ページが tmux のパネルを取り直す=契約3「両方のパネル」)
 *
 * ## 既存のテストの変更(区分=仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1)
 * 右クリックのメニューの並びを固定していた 6 か所の期待の末尾に `End Session…` を足した(AgentSessionsPanel.req102/103/106/109.wiring.test.ts)。
 *
 * ## 赤の源
 * メニューに End Session… が無い・`$lib/agents/agent-end`・`agent-row-menu` が無いので赤。
 *
 * ## 仕上げの直し(test-writer 2026-12-14。全文の契約は src/lib/agents/agent-end.req110.acceptance.test.ts の冒頭)
 * - (/verify 不具合#1)行の右クリックのメニューを `position: fixed` で clientX・clientY に置き(パネルの箱からの差にしない)、開いたあとに
 *   メニューの大きさを測って `placeRowMenu(…, window)` の left・top にする(`style` の left・top。下端・右端を越えたら上向き・左向き)。
 *   サイドバーの `.panel-body`(`overflow: hidden`)に切られない(パネルと `.panel-body` に transform などを置かない)。
 *   メニューが切れて、End Session… の位置にある下の TMUX のパネルの行が押される不具合を防ぐ
 * - (/verify 気づき(a))Other の行の理由= `CANNOT_END_OTHER_MESSAGE`
 * - (code-review 指摘3)パネルの Copy Folder Path は今のまま(灰色にしない)
 * - この要件で足したテストの変更: 一覧に Other の行(OTHER)を足した(ほかの期待は変えない)
 *
 * ## 仕上げ 2 回目の直し(test-writer 2026-12-14。全文の契約は src/lib/agents/agent-end.req110.acceptance.test.ts の冒頭の C)
 * - (code-review 2 回目 C)終わらせている途中(End Session を答えてから Rust が答えるまで)の行の End Session… は灰色で、`title` に
 *   `END_SESSION_IN_PROGRESS`('Ending this session…')。押してもシートも invoke も無い。ほかの行・ほかの項目は今までどおり。答えが返れば押せる
 *   (持つのは共有の agent-end.ts。部品は今までどおり agentRowMenuItems と endAgentRow を通すだけでよい)
 * - この要件で足したテストの変更: invoke の偽物に `endGate`(置くと agents_end_session の答えを遅らせる)を足した(ほかの期待は変えない)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string; name: string };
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
	worktrees?: Record<string, unknown>;
};

const NOW = 1_796_800_000_000;

function row(key: string, origin: Record<string, unknown>, name: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin,
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name,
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

const TMUX = row('pid:4101', { place: 'tmux', tty: 'ttys031', session: 'coo' }, 'fix-tests');
const TMUX_BG = row('pid:61001', { place: 'tmux', tty: 'ttys040', session: 'vellis-4', background_id: 'd14cba8b', pane_pid: 61000 }, 'nightly-attached');
const BG = row('pid:45898', { place: 'background', tty: null }, 'nightly', { started_at_ms: NOW - 50_000 });
const BG_OUTSIDE = row('pid:45899', { place: 'background', tty: null, outside_tmux: true }, 'lonely', { started_at_ms: NOW - 40_000 });
const ITERM = row('pid:5200', { place: 'app', name: 'iTerm', tty: 'ttys004' }, 'mako');
const VELLIS = row('terminal:7', { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' }, 'in-vellis');
const OTHER = row('pid:700', { place: 'other', tty: 'ttys009' }, 'elsewhere');

let listing: Listing;
/** tmux_list の答え(要件111 で足した道具)。tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行で出る。 */
let tmuxListing: { available: boolean; remote: boolean; defaultName: string; rows: unknown[]; host?: string; home?: string };
let endAnswer: unknown = { action: 'ended' };
let endFails: string | null = null;
/** 仕上げ 2 回目(C): 置くと、agents_end_session の答えはこれが解けるまで返らない(claude rm が長くかかっている見立て)。 */
let endGate: Promise<void> | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	if (cmd === 'agent_panel_open') return { action: 'tmux', session: 'coo' };
	if (cmd === 'agents_end_session') {
		if (endGate) await endGate;
		if (endFails) throw new Error(endFails);
		return endAnswer;
	}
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
import {
	CANNOT_END_OTHER_MESSAGE,
	END_AGENT_SESSION_TITLE,
	END_SESSION_IN_PROGRESS,
	cannotEndMessage,
	endAgentSessionMessage,
} from '$lib/agents/agent-end';
import { agentRowMenuItems } from '$lib/agents/agent-row-menu';
import type { AgentRow } from '$lib/agents/snapshot';
import { END_SESSION_BUTTON, END_SESSION_CANCEL } from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/someone/work/vellis';
const SSH_ROOT = 'ssh://mini/srv/u/vellis';
const END = 'End Session…';

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuLabels = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';

/** 2 つの一覧の読み(agent_panel_list・tmux_list)。 */
const isRead = (cmd: string) => cmd === 'agent_panel_list' || cmd === 'tmux_list';
/** calls の index `at` より後に、tmux_list の読みがあるか(終わらせたあと同じパネルが tmux の一覧も読み直した)。 */
const tmuxReadAfter = (at: number) => calls.slice(at + 1).some((c) => c.cmd === 'tmux_list');

/** windowFocused: false が既定(定期の読みを止め、終わらせたことによる読みだけを数える。要件111 で足した道具)。 */
function mount(props: Record<string, unknown> = {}) {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, windowFocused: false, onOpenTmux, onOpenAttach, ...props } as never });
	return { ...result, onOpenTmux, onOpenAttach };
}

/** 最初の読み(agent_panel_list → tmux_list)が終わるまで待ち、その時点の calls の長さを返す。 */
async function firstReadDone(): Promise<number> {
	await waitFor(() => expect(calls.some((c) => c.cmd === 'tmux_list')).toBe(true));
	await settled();
	return calls.length;
}

/** calls の index `from` から後の、2 つの一覧の読みの数。 */
const readsSince = (from: number) => calls.slice(from).filter((c) => isRead(c.cmd)).length;

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function rightClick(key: string) {
	await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
	await fireEvent.contextMenu(screen.getByTestId(`agents-row-${key}`));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

async function chooseEnd(key: string) {
	await rightClick(key);
	await fireEvent.click(menuItem(END));
	await settled();
}

beforeEach(() => {
	listing = {
		rows: [TMUX, TMUX_BG, BG, BG_OUTSIDE, ITERM, VELLIS, OTHER],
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
	endAnswer = { action: 'ended' };
	endFails = null;
	endGate = null;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	handlers.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-110-1
// ---------------------------------------------------------------------------

describe('AC-110-1: the row menu of the Agents panel has End Session… after Copy Folder Path', () => {
	it('tmux rows (also with an attached Background): Open, Open and Detach Others, Copy Folder Path, End Session…', async () => {
		mount();
		for (const r of [TMUX, TMUX_BG]) {
			await rightClick(r.key);
			// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
			expect(menuLabels(), r.key).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', END]);
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});

	it('the other rows: Open, Copy Folder Path, End Session…', async () => {
		mount();
		for (const r of [BG, BG_OUTSIDE, ITERM, VELLIS]) {
			await rightClick(r.key);
			// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
			expect(menuLabels(), r.key).toEqual(['Open', 'Copy Folder Path', 'Rename Session…', END]);
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});

	it('the items are agentRowMenuItems of the row (the function the Agents window uses too), in English', async () => {
		mount();
		for (const r of [TMUX, BG, ITERM]) {
			await rightClick(r.key);
			expect(menuLabels()).toEqual(agentRowMenuItems(r as unknown as AgentRow, { remote: false }).map((item) => item.label));
			for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});

	it('契約8: Open, Open and Detach Others and Copy Folder Path work as before', async () => {
		const writeText = vi.fn(async (_text: string) => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		const { onOpenTmux } = mount();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Open and Detach Others'));
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('coo', true));
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onOpenTmux).toHaveBeenLastCalledWith('coo', false));
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/someone/work/vellis'));
		expect(of('agents_end_session')).toHaveLength(0);
		expect(dialog).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// AC-110-2
// ---------------------------------------------------------------------------

describe('AC-110-2: End Session… shows the sheet; only End Session ends the row', () => {
	it('the sheet of the row (title, words, End Session / Cancel); the menu closes', async () => {
		mount();
		await chooseEnd(TMUX.key);
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0]!;
		expect(text).toBe(endAgentSessionMessage(TMUX as unknown as AgentRow));
		expect(options).toEqual({ title: END_AGENT_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		expect(menuItems(), 'the menu is closed').toHaveLength(0);
	});

	it.each([
		['Cancel', 'Cancel'],
		['Escape', null],
		['another answer', 'Ok'],
	])('%s: nothing is ended, nothing is read again for it', async (_label, answer) => {
		// 要件111 で改めた(根拠= req-111.md 契約1)。前: onSessionEnded(ページが tmux のパネルを読み直す口)を呼ばない。
		// 後: 同じパネルがどちらの一覧(agent_panel_list・tmux_list)も読み直さない。終わらせない・1 行を出さないのは同じ。
		dialog.mockResolvedValue(answer);
		mount();
		const before = await firstReadDone();
		await chooseEnd(TMUX.key);
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	// 要件111 で改めた(根拠= req-111.md 契約1)。前: onSessionEnded を呼ばない。後: どちらの一覧も読み直さない。終わらせないのは同じ。
	it('a sheet that cannot be shown ends nothing', async () => {
		dialog.mockRejectedValue(new Error('not allowed'));
		mount();
		const before = await firstReadDone();
		await chooseEnd(BG.key);
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
	});
});

// ---------------------------------------------------------------------------
// AC-110-3〜5 の画面の側
// ---------------------------------------------------------------------------

describe('AC-110-3〜5 (the panel side): the key only goes to Rust; both lists are read again; a notice is one line', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it.each([
		['tmux', TMUX],
		['tmux · Background', TMUX_BG],
		['Background', BG],
		['Background outside tmux', BG_OUTSIDE],
	])('%s: invoke("agents_end_session", { key }) once, with the key only', async (_label, r) => {
		mount();
		await chooseEnd(r.key);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(of('agents_end_session')[0]!.args).toEqual({ key: r.key });
	});

	// 要件111 で改めた(根拠= req-111.md 契約1)。前: Agents のパネルが agent_panel_list を読み直し、ページに知らせる(onSessionEnded が 1 回= tmux のパネルが読み直す)。
	// 後: 同じパネルが agent_panel_list と tmux_list の両方をすぐ読み直す(パネルが 1 つになり、知らせる先が無い)。
	it('ended: the panel reads both lists again at once (agent_panel_list and tmux_list)', async () => {
		mount();
		await firstReadDone();
		await chooseEnd(TMUX.key);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'agent_panel_list'), 'agent_panel_list after the end').toBe(true));
		await waitFor(() => expect(tmuxReadAfter(at), 'tmux_list after the end').toBe(true));
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('notice: its one line in the panel, and the lists are read again', async () => {
		// 要件111 で改めた(根拠= req-111.md 契約1)。前: agent_panel_list を読み直し、onSessionEnded が 1 回。後: agent_panel_list と tmux_list を読み直す。
		endAnswer = { action: 'notice', text: 'Cannot remove: the worktree has uncommitted changes.' };
		mount();
		await chooseEnd(BG.key);
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent?.trim()).toBe('Cannot remove: the worktree has uncommitted changes.'));
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'agent_panel_list')).toBe(true));
		await waitFor(() => expect(tmuxReadAfter(at), 'tmux_list after the end').toBe(true));
		expect(screen.getAllByTestId('agents-click-notice')).toHaveLength(1);
	});

	it('a failing invoke: its message as the one line', async () => {
		endFails = 'tmux is not installed.';
		mount();
		await chooseEnd(TMUX.key);
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent?.trim()).toBe('tmux is not installed.'));
	});

	// 要件111 で改めた(根拠= req-111.md 契約1)。前: 送るのは agent_panel_list・agents_end_session だけ(tmux の一覧は送らない)。
	// 後: agent_panel_list・agents_end_session・tmux_list(同じパネルが tmux の一覧も読み直す)。kill も open も送らないのは同じ。
	it('nothing else is sent to Rust for an end (no kill, no open); both lists are read again', async () => {
		mount();
		const before = await firstReadDone();
		await chooseEnd(TMUX_BG.key);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(tmuxReadAfter(at)).toBe(true));
		await settled();
		const sent = [...new Set(calls.slice(before).map((c) => c.cmd))].sort();
		expect(sent).toEqual(['agent_panel_list', 'agents_end_session', 'tmux_list']);
	});
});

// ---------------------------------------------------------------------------
// AC-110-6
// ---------------------------------------------------------------------------

describe('AC-110-6: End Session… of a row running elsewhere is greyed with the reason, and starts nothing', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it.each([
		['iTerm', ITERM, "Running in iTerm — it can't be ended here."],
		['a Vellis tab', VELLIS, "Running in Vellis — it can't be ended here."],
	])('%s: greyed, the reason on hover, a press does nothing', async (_label, r, reason) => {
		// 要件111 で改めた(根拠= req-111.md 契約1)。前: onSessionEnded を呼ばない。後: どちらの一覧も読み直さない(押しても何もしないのは同じ)。
		mount();
		const before = await firstReadDone();
		await rightClick(r.key);
		const end = menuItem(END);
		expect(isGreyed(end), 'greyed (disabled or aria-disabled)').toBe(true);
		expect(end.getAttribute('title')).toBe(reason);
		expect(reason).toBe(cannotEndMessage(r === ITERM ? 'iTerm' : 'Vellis'));
		await fireEvent.click(end);
		await settled();
		expect(dialog).not.toHaveBeenCalled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
	});

	// 要件111 で改めた(根拠= req-111.md 契約1)。前: onSessionEnded を呼ばない。後: どちらの一覧も読み直さない。
	it('仕上げ(/verify 気づき(a)): a row elsewhere (Other) says it runs outside tmux in another app’s terminal', async () => {
		mount();
		const before = await firstReadDone();
		await rightClick(OTHER.key);
		const end = menuItem(END);
		expect(isGreyed(end)).toBe(true);
		expect(end.getAttribute('title')).toBe("Running outside tmux in another app's terminal — it can't be ended here.");
		expect(end.getAttribute('title')).toBe(CANNOT_END_OTHER_MESSAGE);
		await fireEvent.click(end);
		await settled();
		expect(dialog).not.toHaveBeenCalled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
	});

	it('the rows that can be ended are not greyed and carry no reason', async () => {
		mount();
		for (const r of [TMUX, TMUX_BG, BG, BG_OUTSIDE]) {
			await rightClick(r.key);
			const end = menuItem(END);
			expect(isGreyed(end), r.key).toBe(false);
			expect(end.getAttribute('title') ?? '', r.key).toBe('');
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});

	// 要件110 ステージ2 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-110.md 契約9・AC-110-7): 前= ssh の root の窓では End Session… が
	// 灰色で、理由は END_SESSION_REMOTE_UNAVAILABLE。押しても何も起きない。後= 手元の窓と同じく押せて、シートを出し、End Session のときだけ
	// key だけを送り、両方のパネルを読み直す(ホストは Rust が窓の root から決める)。
	// 要件111 ステージ2 で取り込んだ(2026-12-20・区分=仕様の変更に合わせる。根拠= req-111.md 契約1・14・19・AC-111-12・15): 要件110 ステージ2 の
	// 期待を Sessions のパネルに移した。「ページに知らせる(onSessionEnded が 1 回)」→「同じパネルが agent_panel_list と tmux_list を読み直す」
	// (要件111 ステージ1 の契約1 の読み替えと同じ)。ほかの期待(押せる・理由が無い・シートの文・{key} だけ)は要件110 ステージ2 のまま。
	it('an ssh root window (stage 2): End Session… works as on this Mac; only the key goes to Rust', async () => {
		listing = { ...listing, remote: true, rootDisplay: '/srv/u/vellis', home: '/home/u' };
		tmuxListing = { available: true, remote: true, host: 'mini', home: '/home/u', defaultName: 'vellis', rows: [] };
		mount({ rootUri: SSH_ROOT });
		await firstReadDone();
		await rightClick(TMUX.key);
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuLabels()).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', END]);
		const end = menuItem(END);
		expect(isGreyed(end)).toBe(false);
		expect(end.getAttribute('title') ?? '').toBe('');
		expect(isGreyed(menuItem('Open'))).toBe(false);
		await fireEvent.click(end);
		await settled();
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		expect(dialog.mock.calls[0]![0]).toBe(endAgentSessionMessage(TMUX as unknown as AgentRow));
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(of('agents_end_session')[0]!.args).toEqual({ key: TMUX.key });
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'agent_panel_list'), 'agent_panel_list after the end').toBe(true));
		await waitFor(() => expect(tmuxReadAfter(at), 'tmux_list after the end').toBe(true));
	});

	// 要件110 ステージ2 で足した(2026-12-19。根拠= req-110.md 契約6・9・AC-110-6・7)。要件111 ステージ2 で取り込んだ(2026-12-20・区分=仕様の変更に
	// 合わせる。根拠= req-111.md 契約1・14・19): 「onSessionEnded を呼ばない」→「どちらの一覧も読み直さない」・「onSessionEnded が 1 回」→「同じパネルが
	// agent_panel_list と tmux_list を読み直す」。tmux_list の答えは ssh の root のもの(host 付き)にした(道具)。
	it('an ssh root window (stage 2): rows outside tmux are greyed with the same reasons as on this Mac; a notice is one line', async () => {
		listing = { ...listing, remote: true, rootDisplay: '/srv/u/vellis', home: '/home/u' };
		tmuxListing = { available: true, remote: true, host: 'mini', home: '/home/u', defaultName: 'vellis', rows: [] };
		mount({ rootUri: SSH_ROOT });
		const before = await firstReadDone();
		await rightClick(OTHER.key);
		const other = menuItem(END);
		expect(isGreyed(other)).toBe(true);
		expect(other.getAttribute('title')).toBe(CANNOT_END_OTHER_MESSAGE);
		await fireEvent.click(other);
		await settled();
		expect(dialog).not.toHaveBeenCalled();
		expect(of('agents_end_session')).toHaveLength(0);
		expect(readsSince(before), 'neither list is read again').toBe(0);
		await fireEvent.keyDown(window, { key: 'Escape' });
		await settled();

		endAnswer = { action: 'notice', text: 'Error: the worktree has unpushed commits.' };
		await chooseEnd(BG.key);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		expect(of('agents_end_session')[0]!.args).toEqual({ key: BG.key });
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent?.trim()).toBe('Error: the worktree has unpushed commits.'));
		expect(screen.getAllByTestId('agents-click-notice')).toHaveLength(1);
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(calls.slice(at + 1).some((c) => c.cmd === 'agent_panel_list'), 'agent_panel_list after the end').toBe(true));
		await waitFor(() => expect(tmuxReadAfter(at), 'tmux_list after the end').toBe(true));
	});
});

// ---------------------------------------------------------------------------
// 仕上げ(/verify 不具合#1): メニューの置き場の試験の道具(JSDOM は配置を計算しないので、大きさと窓の大きさを差し替える)
// ---------------------------------------------------------------------------

const MENU_SIZE = { width: 180, height: 120 };
const VIEW_SIZE = { width: 1000, height: 800 };

/**
 * `role="menu"` の要素は MENU_SIZE の大きさ、ほかの要素は窓の中のずれた所(left 40・top 300)にある、と答えるようにする。
 * 窓は VIEW_SIZE。メニューの大きさは getBoundingClientRect() でも offsetWidth / offsetHeight でも測れる。戻す関数を返す。
 */
function stubLayout(): () => void {
	const isMenu = (el: Element) => el.getAttribute('role') === 'menu';
	const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
		const [left, top, width, height] = isMenu(this) ? [0, 0, MENU_SIZE.width, MENU_SIZE.height] : [40, 300, 260, 400];
		return { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}) } as DOMRect;
	});
	const saved = (['offsetWidth', 'offsetHeight'] as const).map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const);
	Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get(this: HTMLElement) { return isMenu(this) ? MENU_SIZE.width : 260; } });
	Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return isMenu(this) ? MENU_SIZE.height : 400; } });
	const view = (['innerWidth', 'innerHeight'] as const).map((name) => [name, Object.getOwnPropertyDescriptor(window, name)] as const);
	Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: VIEW_SIZE.width });
	Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: VIEW_SIZE.height });
	return () => {
		rect.mockRestore();
		for (const [name, desc] of saved) {
			if (desc) Object.defineProperty(HTMLElement.prototype, name, desc);
			else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
		}
		for (const [name, desc] of view) {
			if (desc) Object.defineProperty(window, name, desc);
		}
	};
}

/** The `<style>` of a component, without comments. */
function styleBlock(src: string): string {
	return (/<style[^>]*>([\s\S]*?)<\/style>/.exec(src)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function cssRules(css: string): Array<{ selectors: string[]; body: string }> {
	return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.split(',').map((x) => x.trim()), body: m[2]! }));
}

/**
 * The `position` of `el`: its inline style, else the rules of the component's `<style>` whose selector is made of its classes only
 * (more classes win; with as many, the later rule wins).
 */
function positionOf(el: HTMLElement, componentSource: string): string | null {
	if (el.style.position) return el.style.position;
	const classes = [...el.classList];
	let best: { spec: number; order: number; value: string } | null = null;
	cssRules(styleBlock(componentSource)).forEach((rule, order) => {
		const value = /(?:^|[;\s])position\s*:\s*([\w-]+)/.exec(rule.body)?.[1];
		if (!value) return;
		for (const sel of rule.selectors) {
			if (!/^(\.[\w-]+)+$/.test(sel)) continue;
			const parts = sel.split('.').filter(Boolean);
			if (!parts.every((c) => classes.includes(c))) continue;
			if (!best || parts.length > best.spec || (parts.length === best.spec && order >= best.order)) best = { spec: parts.length, order, value };
		}
	});
	return (best as { value: string } | null)?.value ?? null;
}

/** A declaration that makes an ancestor the box of a `position: fixed` descendant (and so cuts it with its overflow). */
const MAKES_A_FIXED_BOX = /(?:^|[;\s])(transform|filter|backdrop-filter|perspective|contain|will-change|container-type)\s*:/;

const pxOf = (value: string) => Number.parseFloat(value);

const PANEL_SOURCE = resolve(__dirname, 'SessionsPanel.svelte');
const SIDEBAR_SOURCE = resolve(__dirname, 'layout/Sidebar.svelte');

const rowMenuEl = () => menuItem(END).closest<HTMLElement>('[role="menu"]')!;

async function rightClickAt(key: string, clientX: number, clientY: number) {
	await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
	await fireEvent.contextMenu(screen.getByTestId(`agents-row-${key}`), { clientX, clientY });
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

describe('仕上げ(/verify 不具合#1): the row menu of the Agents panel is not cut by the side area; it stays inside the window', () => {
	let restore: (() => void) | null = null;
	beforeEach(() => {
		restore = stubLayout();
	});
	afterEach(() => {
		restore?.();
		restore = null;
	});

	it('at the pointer (clientX, clientY), not at a place inside the panel box', async () => {
		mount();
		await rightClickAt(TMUX.key, 100, 350);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['100px', '350px']));
	});

	it('past the bottom of the window: it opens upward, whole', async () => {
		mount();
		await rightClickAt(TMUX.key, 100, 760);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['100px', '640px']));
		expect(pxOf(rowMenuEl().style.top) + MENU_SIZE.height).toBeLessThanOrEqual(VIEW_SIZE.height);
		// End Session… はメニューの中にあり、押すとこの行の確かめのシートが出る(下の別のパネルの行には届かない)
		dialog.mockResolvedValue('Cancel');
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		expect(dialog.mock.calls[0]![0]).toBe(endAgentSessionMessage(TMUX as unknown as AgentRow));
	});

	it('past the right edge of the window: it opens to the left, whole', async () => {
		mount();
		await rightClickAt(BG.key, 950, 100);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['770px', '100px']));
	});

	// 要件111 で直した(道具。期待は同じ): パネルの箱の規則を `.agents-panel` の名前で引かず、描いた部品のいちばん外の要素の class(svelte- の付けたものを除く)で引く。
	it('the row menu is position: fixed, and neither the panel nor the side area makes a box that would cut it', async () => {
		const { container } = mount();
		await rightClickAt(TMUX.key, 100, 350);
		expect(positionOf(rowMenuEl(), readFileSync(PANEL_SOURCE, 'utf8')), 'the row menu is position: fixed').toBe('fixed');
		const panelRoot = container.firstElementChild as HTMLElement | null;
		expect(panelRoot, 'the panel has an outermost element').not.toBeNull();
		const rootClasses = [...panelRoot!.classList].filter((c) => !c.startsWith('svelte-'));
		expect(rootClasses.length, 'the outermost element of the panel has a class').toBeGreaterThan(0);
		const panelRules = cssRules(styleBlock(readFileSync(PANEL_SOURCE, 'utf8'))).filter((r) => rootClasses.some((c) => r.selectors.includes(`.${c}`)));
		expect(panelRules.length, `the panel box (${rootClasses.join(' ')}) has its rule`).toBeGreaterThan(0);
		const sideRules = cssRules(styleBlock(readFileSync(SIDEBAR_SOURCE, 'utf8'))).filter((r) => r.selectors.some((sel) => sel.includes('.panel-body')));
		expect(sideRules.length, 'Sidebar.svelte has the rules of .panel-body').toBeGreaterThan(0);
		for (const rule of [...panelRules, ...sideRules]) {
			expect(MAKES_A_FIXED_BOX.test(rule.body), `${rule.selectors.join(', ')} must not make a box for fixed descendants: ${rule.body}`).toBe(false);
		}
	});

	it('the launch menu (+) stays where it was (under its button: position: absolute in the panel)', async () => {
		mount();
		const plus = await screen.findByTestId('sessions-new');
		await waitFor(() => expect((plus as HTMLButtonElement).disabled).toBe(false));
		await fireEvent.click(plus);
		await waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
		const launch = document.querySelector<HTMLElement>('[role="menu"]')!;
		expect(positionOf(launch, readFileSync(PANEL_SOURCE, 'utf8'))).toBe('absolute');
	});
});

describe('仕上げ(code-review 指摘3): Copy Folder Path of the Agents panel stays as it was (its rows are under the root)', () => {
	it('never greyed, no reason', async () => {
		mount();
		for (const r of [TMUX, TMUX_BG, BG, BG_OUTSIDE, ITERM, VELLIS, OTHER]) {
			await rightClick(r.key);
			const copy = menuItem('Copy Folder Path');
			expect(isGreyed(copy), r.key).toBe(false);
			expect(copy.getAttribute('title') ?? '', r.key).toBe('');
			await fireEvent.keyDown(window, { key: 'Escape' });
			await settled();
		}
	});
});

// ---------------------------------------------------------------------------
// 仕上げ 2 回目(code-review C): 終わらせている途中の行の End Session… は灰色で、押しても何もしない
// ---------------------------------------------------------------------------

describe('仕上げ 2 回目(C): while a row is being ended, End Session… of the Agents panel is greyed and does nothing', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it('greyed with "Ending this session…" until Rust answers; a press shows no sheet and sends nothing; the other rows stay', async () => {
		let release!: () => void;
		endGate = new Promise<void>((resolve) => (release = resolve));
		mount();
		await chooseEnd(TMUX_BG.key);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));

		await rightClick(TMUX_BG.key);
		const end = menuItem(END);
		expect(isGreyed(end), 'greyed (disabled or aria-disabled)').toBe(true);
		expect(end.getAttribute('title')).toBe(END_SESSION_IN_PROGRESS);
		for (const label of ['Open', 'Open and Detach Others', 'Copy Folder Path']) expect(isGreyed(menuItem(label)), label).toBe(false);
		await fireEvent.click(end);
		await settled();
		expect(dialog, 'no second sheet').toHaveBeenCalledTimes(1);
		expect(of('agents_end_session'), 'no second end').toHaveLength(1);
		await fireEvent.keyDown(window, { key: 'Escape' });
		await settled();

		await rightClick(TMUX.key);
		expect(isGreyed(menuItem(END)), 'another row can still be ended').toBe(false);
		await fireEvent.keyDown(window, { key: 'Escape' });
		await settled();

		release();
		// 要件111 で直した(道具。期待は同じ): 「Rust が答えた」を onSessionEnded の 1 回でなく、終わらせた後の tmux_list の読み(契約1)で待つ。
		const at = calls.findIndex((c) => c.cmd === 'agents_end_session');
		await waitFor(() => expect(tmuxReadAfter(at)).toBe(true));
		await settled();
		await rightClick(TMUX_BG.key);
		const again = menuItem(END);
		expect(isGreyed(again), 'once Rust answered, it can be chosen again').toBe(false);
		expect(again.getAttribute('title') ?? '').toBe('');
	});

	it('a notice answer frees it too', async () => {
		let release!: () => void;
		endGate = new Promise<void>((resolve) => (release = resolve));
		endAnswer = { action: 'notice', text: 'Could not find the tmux pane of this agent.' };
		mount();
		await chooseEnd(BG.key);
		await waitFor(() => expect(of('agents_end_session')).toHaveLength(1));
		release();
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent?.trim()).toBe('Could not find the tmux pane of this agent.'));
		await settled();
		await rightClick(BG.key);
		expect(isGreyed(menuItem(END))).toBe(false);
	});
});
