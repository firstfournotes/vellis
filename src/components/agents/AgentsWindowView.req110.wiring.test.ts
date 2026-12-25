/**
 * 要件110 ステージ1 周回2(画面の側)の受け入れテスト — Agents の窓の部品 `AgentsWindowView.svelte` の行の右クリックのメニュー(新しく作る)
 * (docs/requirements/req-110.md 契約1 (h)・2・6・7・8 / AC-110-1・2・6 と AC-110-3〜5 の画面の側。component プロジェクト・JSDOM)。
 * 同じ関数の値は src/lib/agents/agent-end.req110.acceptance.test.ts(全文の契約はその冒頭)。ページの配線は ./AgentsWindowPage.req110.wiring.test.ts。
 *
 * ## 実装への契約(test-writer 2026-12-14 周回2。部品の分)
 * - どの行(Vellis の組の行・ほかの行・root の無い行・リモートのマシンの行)も、行(`data-testid="agent-row-<key>"` の `<li>`)を右クリックすると、
 *   部品の中に `role="menu"` を出し、`agentRowMenuItems(row, { remote: machine.remote != null })` の並びで `role="menuitem"` のボタンを描く
 *   (= Agents のパネルと同じ項目: Open・Open and Detach Others〔tmux の行だけ〕・Copy Folder Path・End Session…)
 * - Open = その行を押すのと同じ動き: Vellis の組の行 → `onFocusSession(session_id)`。ほかの行 → 今の行の選び方(選ぶ・`onMarkRead(key)`・
 *   root のある行は `onOpenRoot(key)`= 引数は key 1 つ)。リモートの行も押下と同じ(要件103 契約1 の 3・要件108 契約12b)
 * - Open and Detach Others(tmux の行)= Open と同じ道で、`onOpenRoot(key, true)`(prop の形 `onOpenRoot?: (key: string, detachOthers?: boolean) => void`)
 * - Copy Folder Path = `navigator.clipboard.writeText(agentRowFolderPath(row))`(null なら何もしない)
 * - End Session… = `endAgentRow(row, { onNotice, onRefresh }, { remote })`。onNotice → 窓の 1 行 `data-testid="agents-end-notice"`(role="status")・
 *   onRefresh → 新しい prop `onSessionEnded?: () => void`(ページが一覧を取り直す)。押せない項目は灰色(`disabled` か `aria-disabled="true"`)と `title` に理由
 * - 項目を選ぶとメニューは閉じる。Escape・メニューの外を押すと閉じる(パネルの作法)
 * - 右クリックは行のクリックにしない(選ばない・既読にしない・開かない)
 *
 * ## 判断の記録(test-writer 2026-12-14 周回2)
 * - リモートのマシンの行の Open・Open and Detach Others は灰色にしない(今は行を押すと ssh の root の窓が開くので、「その行を押すのと同じ動き」を
 *   保つ。要件94 契約15 (s7)「飛ばない」は要件103・108 で改められた)。End Session… だけを灰色にする(ステージ2)
 * - 1 行(notice)の置き場は窓の見出しの下あたり(`agents-end-notice`)。消える時間は固定しない
 *
 * ## 赤の源
 * 部品に右クリックのメニューが無い・`$lib/agents/agent-end`・`agent-row-menu` が無いので赤。
 *
 * ## 仕上げの直し(test-writer 2026-12-14。全文の契約は src/lib/agents/agent-end.req110.acceptance.test.ts の冒頭)
 * - (code-review 指摘3)Copy Folder Path は、絶対パスにできない行(`agentRowFolderPath(row)` が null)で灰色にし、`title` に理由
 *   `FOLDER_PATH_UNKNOWN`('The folder of this session is not known.')。押しても何もしない(写さない)。
 *   部品は `agentRowMenuItems(row, { remote, folderKnown: agentRowFolderPath(row) !== null })` で描く
 * - (/verify 不具合#1)メニューは `position: fixed` で clientX・clientY に置き、開いたあとに大きさを測って `placeRowMenu(…, window)` の
 *   left・top にする(下端・右端を越えたら上向き・左向き。窓の外に出さない)
 * - (/verify 気づき(a))Other の行の理由= `CANNOT_END_OTHER_MESSAGE`
 * - この要件で足したテストの変更: AC-110-6 の Other の行の理由 "Running in Other — it can't be ended here." →
 *   "Running outside tmux in another app's terminal — it can't be ended here."(区分=仕様の変更に合わせる。根拠= 契約6・オーケストレーターの決定)
 *
 * ## 仕上げ 2 回目の直し(test-writer 2026-12-14。全文の契約は src/lib/agents/agent-end.req110.acceptance.test.ts の冒頭の C)
 * - (code-review 2 回目 C)終わらせている途中の行の End Session… は灰色で、`title` に `END_SESSION_IN_PROGRESS`('Ending this session…')。
 *   押してもシートも invoke も無い。ほかの行・ほかの項目は今までどおり。答えが返れば押せる(Agents のパネルと同じ。持つのは共有の agent-end.ts)
 * - この要件で足したテストの変更: invoke の偽物に `endGate`(置くと agents_end_session の答えを遅らせる)を足した(ほかの期待は変えない)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

let endAnswer: unknown = { action: 'ended' };
let endFails: string | null = null;
/** 仕上げ 2 回目(C): 置くと、agents_end_session の答えはこれが解けるまで返らない(claude rm が長くかかっている見立て)。 */
let endGate: Promise<void> | null = null;
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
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

import AgentsWindowView from './AgentsWindowView.svelte';
import { END_AGENT_SESSION_TITLE, END_SESSION_IN_PROGRESS, endAgentSessionMessage } from '$lib/agents/agent-end';
import { FOLDER_PATH_UNKNOWN, agentRowMenuItems } from '$lib/agents/agent-row-menu';
import type { AgentRow, AgentsSnapshot, MachineGroup, Origin, PlaceGroup, RemoteInfo, RootGroup, RowRoot } from '$lib/agents/snapshot';
import { END_SESSION_BUTTON, END_SESSION_CANCEL } from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

const NOW = 1_796_800_000_000;
const END = 'End Session…';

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

const PV = rr('/Users/me/ffn/works/product-vellis', '~/ffn/works/product-vellis');
const NOTES = rr('/Users/me/notes', '~/notes');
const RF = rr('/home/me/projects/render-farm', '~/projects/render-farm');

const VELLIS = row('terminal:1', { place: 'vellis', session_id: 1, label: 'main', root_name: 'product-vellis', tab_title: 'Terminal' }, PV, { name: 'in-vellis' });
const TMUX = row('pid:4102', { place: 'tmux', tty: 'ttys024', session: 'vellis-2' }, PV, { name: 'fix-tests', cwd: '~/ffn/works/product-vellis/src' });
const TMUX_BG = row('pid:61001', { place: 'tmux', tty: 'ttys040', session: 'vellis-4', background_id: 'd14cba8b', pane_pid: 61000 }, PV, { name: 'nightly-attached' });
const BACKGROUND = row('bg:nightly', { place: 'background', tty: null }, PV, { pid: null, name: 'nightly' });
const OUTSIDE = row('bg:lonely', { place: 'background', tty: null, outside_tmux: true }, PV, { pid: null, name: 'lonely' });
const ITERM = row('pid:630', { place: 'app', name: 'iTerm', tty: 'ttys004' }, NOTES, { name: 'mako' });
const NO_ROOT = row('pid:999', { place: 'other', tty: null }, null, { name: 'nowhere' });
const REMOTE_TMUX = row('remote:mac-mini:pid:3', { place: 'tmux', tty: null, session: 'render' }, RF, { name: 'render' });
const REMOTE_BG = row('remote:mac-mini:bg:nightly', { place: 'background', tty: null }, RF, { pid: null, name: 'far-nightly' });

function snapshot(): AgentsSnapshot {
	return {
		machines: [
			machine('This Mac', [
				group(PV, 'product-vellis', [VELLIS, TMUX, TMUX_BG, BACKGROUND, OUTSIDE]),
				group(NOTES, 'notes', [ITERM]),
				group(null, 'Other', [NO_ROOT]),
			]),
			machine('mac-mini', [group(RF, 'render-farm', [REMOTE_TMUX, REMOTE_BG])], { phase: { kind: 'ok' }, stale: false, as_of_ms: NOW - 5_000 }),
		],
		waiting_count: 0,
		usage: { connected: false, five_hour: null, seven_day: null, by_session: {} },
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

function renderView(over: Record<string, unknown> = {}) {
	const onToggleAlwaysOnTop = vi.fn();
	const onFocusSession = vi.fn();
	const onMarkRead = vi.fn();
	const onOpenRoot = vi.fn();
	const onSessionEnded = vi.fn();
	render(AgentsWindowView, {
		props: { snapshot: snapshot(), alwaysOnTop: false, nowMs: NOW, onToggleAlwaysOnTop, onFocusSession, onMarkRead, onOpenRoot, onSessionEnded, ...over } as never,
	});
	return { onFocusSession, onMarkRead, onOpenRoot, onSessionEnded };
}

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuLabels = () => menuItems().map((el) => el.textContent?.trim());
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item!;
};
const isGreyed = (el: HTMLElement) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
const endCalls = () => invoke.mock.calls.filter(([cmd]) => cmd === 'agents_end_session');

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function rightClick(key: string) {
	await fireEvent.contextMenu(screen.getByTestId(`agent-row-${key}`));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

async function closeMenu() {
	await fireEvent.keyDown(window, { key: 'Escape' });
	await settled();
	expect(menuItems()).toHaveLength(0);
}

beforeEach(() => {
	endAnswer = { action: 'ended' };
	endFails = null;
	endGate = null;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-110-1
// ---------------------------------------------------------------------------

describe('AC-110-1: the Agents window has a row menu with the items of the Agents panel', () => {
	it('no menu until a row is right-clicked', () => {
		renderView();
		expect(document.querySelector('[role="menu"]')).toBeNull();
	});

	it('tmux rows: Open, Open and Detach Others, Copy Folder Path, End Session…', async () => {
		renderView();
		for (const r of [TMUX, TMUX_BG, REMOTE_TMUX]) {
			await rightClick(r.key);
			// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
			expect(menuLabels(), r.key).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', END]);
			await closeMenu();
		}
	});

	it('the other rows (Vellis, Background, another app, no root, a remote Background): Open, Copy Folder Path, End Session…', async () => {
		renderView();
		for (const r of [VELLIS, BACKGROUND, OUTSIDE, ITERM, NO_ROOT, REMOTE_BG]) {
			await rightClick(r.key);
			// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
			expect(menuLabels(), r.key).toEqual(['Open', 'Copy Folder Path', 'Rename Session…', END]);
			await closeMenu();
		}
	});

	it('the items are agentRowMenuItems of the row (the same function as the Agents panel), in English', async () => {
		renderView();
		for (const [r, remote] of [
			[TMUX, false],
			[ITERM, false],
			[REMOTE_TMUX, true],
		] as const) {
			await rightClick(r.key);
			expect(menuLabels()).toEqual(agentRowMenuItems(r, { remote }).map((item) => item.label));
			for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
			await closeMenu();
		}
	});

	it('a right-click is not a press: nothing is selected, read or opened', async () => {
		const { onFocusSession, onMarkRead, onOpenRoot } = renderView();
		for (const r of [VELLIS, TMUX, REMOTE_TMUX]) {
			await rightClick(r.key);
			await closeMenu();
		}
		expect(onFocusSession).not.toHaveBeenCalled();
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agent-copy-pid:4102'), 'the row is not selected').toBeNull();
	});

	it('Escape and a press outside the menu close it; choosing an item closes it', async () => {
		renderView();
		await rightClick(TMUX.key);
		await closeMenu();
		await rightClick(TMUX.key);
		await fireEvent.pointerDown(screen.getByTestId('agents-window-view'));
		await settled();
		expect(menuItems()).toHaveLength(0);
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Open'));
		await settled();
		expect(menuItems()).toHaveLength(0);
	});
});

describe('契約1 (h)・契約8: Open, Open and Detach Others and Copy Folder Path of the Agents window', () => {
	it('Open on a Vellis row: its window and tab (as a press of the row)', async () => {
		const { onFocusSession, onOpenRoot } = renderView();
		await rightClick(VELLIS.key);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onFocusSession).toHaveBeenCalledWith(1));
		expect(onOpenRoot).not.toHaveBeenCalled();
	});

	it('Open on a row with a root: read, then the root window with the key only (as a press of the row)', async () => {
		const { onMarkRead, onOpenRoot } = renderView();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onOpenRoot).toHaveBeenCalledTimes(1));
		expect(onOpenRoot.mock.calls[0]).toEqual(['pid:4102']);
		expect(onMarkRead).toHaveBeenCalledWith('pid:4102');
		expect(onMarkRead.mock.invocationCallOrder[0]!).toBeLessThan(onOpenRoot.mock.invocationCallOrder[0]!);
	});

	it('Open on a remote row: the same as a press (its ssh root window)', async () => {
		const { onOpenRoot } = renderView();
		await rightClick(REMOTE_TMUX.key);
		expect(isGreyed(menuItem('Open')), 'Open is not greyed on another machine').toBe(false);
		expect(isGreyed(menuItem('Open and Detach Others'))).toBe(false);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onOpenRoot.mock.calls).toEqual([['remote:mac-mini:pid:3']]));
	});

	it('Open on a row without a root: read only (as a press of the row)', async () => {
		const { onMarkRead, onOpenRoot } = renderView();
		await rightClick(NO_ROOT.key);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onMarkRead).toHaveBeenCalledWith('pid:999'));
		expect(onOpenRoot).not.toHaveBeenCalled();
	});

	it('Open and Detach Others on a tmux row: onOpenRoot(key, true)', async () => {
		const { onOpenRoot } = renderView();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Open and Detach Others'));
		await waitFor(() => expect(onOpenRoot).toHaveBeenCalledTimes(1));
		expect(onOpenRoot.mock.calls[0]).toEqual(['pid:4102', true]);
	});

	it('Copy Folder Path: the absolute path of the cwd (the home found from the row root)', async () => {
		const writeText = vi.fn(async (_text: string) => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		const { onOpenRoot, onMarkRead } = renderView();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/me/ffn/works/product-vellis/src'));
		await rightClick(REMOTE_BG.key);
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('/home/me/projects/render-farm'));
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(endCalls()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-110-2
// ---------------------------------------------------------------------------

describe('AC-110-2: End Session… in the Agents window shows the same sheet; only End Session ends the row', () => {
	it('the sheet of the row', async () => {
		renderView();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0]!;
		expect(text).toBe(endAgentSessionMessage(TMUX));
		expect(options).toEqual({ title: END_AGENT_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		expect(menuItems(), 'the menu is closed').toHaveLength(0);
	});

	it.each([
		['Cancel', 'Cancel'],
		['Escape', null],
		['another answer', 'Ok'],
	])('%s: nothing is ended', async (_label, answer) => {
		dialog.mockResolvedValue(answer);
		const { onSessionEnded } = renderView();
		await rightClick(BACKGROUND.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(endCalls()).toHaveLength(0);
		expect(onSessionEnded).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-end-notice')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-110-3〜5 の画面の側
// ---------------------------------------------------------------------------

describe('AC-110-3〜5 (the window side): the key only; the list is read again; a notice is one line', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it.each([
		['tmux', TMUX],
		['tmux · Background', TMUX_BG],
		['Background', BACKGROUND],
		['Background outside tmux', OUTSIDE],
	])('%s: invoke("agents_end_session", { key }), then onSessionEnded', async (_label, r) => {
		const { onSessionEnded } = renderView();
		await rightClick(r.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(endCalls()).toHaveLength(1));
		expect(endCalls()[0]).toEqual(['agents_end_session', { key: r.key }]);
		await waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
		expect(screen.queryByTestId('agents-end-notice')).toBeNull();
	});

	it('notice: its one line in the window, and the list is read again', async () => {
		endAnswer = { action: 'notice', text: 'tmux pane no longer exists.' };
		const { onSessionEnded } = renderView();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(screen.getByTestId('agents-end-notice').textContent?.trim()).toBe('tmux pane no longer exists.'));
		expect(screen.getAllByTestId('agents-end-notice')).toHaveLength(1);
		await waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
	});

	it('a failing invoke: its message as the one line', async () => {
		endFails = 'Command not available in this window: agents_end_session';
		renderView();
		await rightClick(BACKGROUND.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(screen.getByTestId('agents-end-notice').textContent?.trim()).toBe('Command not available in this window: agents_end_session'));
	});

	it('nothing else is invoked for an end (the page reads the list again through onSessionEnded)', async () => {
		renderView();
		await rightClick(TMUX_BG.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(endCalls()).toHaveLength(1));
		await settled();
		expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['agents_end_session']);
	});
});

// ---------------------------------------------------------------------------
// AC-110-6
// ---------------------------------------------------------------------------

describe('AC-110-6: End Session… of a row that cannot be ended is greyed, with the reason, and starts nothing', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it.each([
		['another app (iTerm)', ITERM, "Running in iTerm — it can't be ended here."],
		['a Vellis tab', VELLIS, "Running in Vellis — it can't be ended here."],
		['elsewhere (Other)', NO_ROOT, "Running outside tmux in another app's terminal — it can't be ended here."],
		// ステージ2 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-110.md 契約9・AC-110-7): 前= ここに
		// ['another machine (tmux)', REMOTE_TMUX, END_SESSION_REMOTE_UNAVAILABLE]・['another machine (Background)', REMOTE_BG, …] の 2 行
		// (リモートの行は灰色)。後= この 2 行を外し、下の「another machine (stage 2)」で押せること・key だけを送ることを確かめる。
	])('%s', async (_label, r, reason) => {
		const { onSessionEnded, onOpenRoot, onFocusSession, onMarkRead } = renderView();
		await rightClick(r.key);
		const end = menuItem(END);
		expect(isGreyed(end), 'greyed (disabled or aria-disabled)').toBe(true);
		expect(end.getAttribute('title')).toBe(reason);
		await fireEvent.click(end);
		await settled();
		expect(dialog).not.toHaveBeenCalled();
		expect(endCalls()).toHaveLength(0);
		expect(onSessionEnded).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();
		expect(onMarkRead).not.toHaveBeenCalled();
	});

	it('the rows of this Mac that can be ended are not greyed and carry no reason', async () => {
		renderView();
		for (const r of [TMUX, TMUX_BG, BACKGROUND, OUTSIDE]) {
			await rightClick(r.key);
			const end = menuItem(END);
			expect(isGreyed(end), r.key).toBe(false);
			expect(end.getAttribute('title') ?? '', r.key).toBe('');
			await closeMenu();
		}
	});
});

// ---------------------------------------------------------------------------
// AC-110-7(ステージ2): リモートのマシンの行の End Session…
// ---------------------------------------------------------------------------

describe('AC-110-7: End Session… of another machine’s rows works as on this Mac; only the key goes to Rust', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it('another machine’s tmux and Background rows are not greyed and carry no reason', async () => {
		renderView();
		for (const r of [REMOTE_TMUX, REMOTE_BG]) {
			await rightClick(r.key);
			const end = menuItem(END);
			expect(isGreyed(end), r.key).toBe(false);
			expect(end.getAttribute('title') ?? '', r.key).toBe('');
			await closeMenu();
		}
	});

	it.each([
		['another machine (tmux)', REMOTE_TMUX],
		['another machine (Background)', REMOTE_BG],
	])('%s: the same sheet, then invoke("agents_end_session", { key }) only, then onSessionEnded', async (_label, r) => {
		const { onSessionEnded, onOpenRoot, onFocusSession } = renderView();
		await rightClick(r.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		expect(dialog.mock.calls[0]![0]).toBe(endAgentSessionMessage(r));
		await waitFor(() => expect(endCalls()).toHaveLength(1));
		expect(endCalls()[0]).toEqual(['agents_end_session', { key: r.key }]);
		await waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
		await settled();
		expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(['agents_end_session']);
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();
	});

	it('another machine: a failure is one line in the window, and the list is read again', async () => {
		endAnswer = { action: 'notice', text: 'Could not connect to mac-mini.' };
		const { onSessionEnded } = renderView();
		await rightClick(REMOTE_BG.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(screen.getByTestId('agents-end-notice').textContent?.trim()).toBe('Could not connect to mac-mini.'));
		expect(screen.getAllByTestId('agents-end-notice')).toHaveLength(1);
		await waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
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

const VIEW_SOURCE = resolve(__dirname, 'AgentsWindowView.svelte');

const rowMenuEl = () => menuItem(END).closest<HTMLElement>('[role="menu"]')!;

async function rightClickAt(key: string, clientX: number, clientY: number) {
	await fireEvent.contextMenu(screen.getByTestId(`agent-row-${key}`), { clientX, clientY });
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
}

describe('仕上げ(/verify 不具合#1): the row menu of the Agents window stays inside the window', () => {
	let restore: (() => void) | null = null;
	beforeEach(() => {
		restore = stubLayout();
	});
	afterEach(() => {
		restore?.();
		restore = null;
	});

	it('at the pointer where it fits', async () => {
		renderView();
		await rightClickAt(TMUX.key, 100, 350);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['100px', '350px']));
	});

	it('past the bottom of the window (a row near the bottom): it opens upward, whole', async () => {
		renderView();
		await rightClickAt(TMUX.key, 100, 760);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['100px', '640px']));
		expect(pxOf(rowMenuEl().style.top) + MENU_SIZE.height).toBeLessThanOrEqual(VIEW_SIZE.height);
	});

	it('past the right edge: it opens to the left; in the corner: up and to the left', async () => {
		renderView();
		await rightClickAt(BACKGROUND.key, 950, 100);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['770px', '100px']));
		await closeMenu();
		await rightClickAt(BACKGROUND.key, 990, 790);
		await waitFor(() => expect([rowMenuEl().style.left, rowMenuEl().style.top]).toEqual(['810px', '670px']));
	});

	it('the row menu is position: fixed', async () => {
		renderView();
		await rightClickAt(TMUX.key, 100, 350);
		expect(positionOf(rowMenuEl(), readFileSync(VIEW_SOURCE, 'utf8'))).toBe('fixed');
	});
});

describe('仕上げ(code-review 指摘3): Copy Folder Path of a row whose folder cannot be told is greyed, with the reason', () => {
	const UNKNOWN_HOME = row('pid:998', { place: 'tmux', tty: 'ttys050', session: 'misc' }, null, { name: 'homeless', cwd: '~/x' });

	function withUnknownHome(): AgentsSnapshot {
		const snap = snapshot();
		snap.machines[0] = machine('This Mac', [
			group(PV, 'product-vellis', [VELLIS, TMUX, TMUX_BG, BACKGROUND, OUTSIDE]),
			group(NOTES, 'notes', [ITERM]),
			group(null, 'Other', [NO_ROOT, UNKNOWN_HOME]),
		]);
		return snap;
	}

	it.each([
		['no cwd (no root)', NO_ROOT],
		['a cwd under ~ with no root to find the home from', UNKNOWN_HOME],
	])('%s: greyed, the reason on hover, a press copies nothing', async (_label, r) => {
		const writeText = vi.fn(async (_text: string) => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		const { onOpenRoot, onMarkRead, onFocusSession } = renderView({ snapshot: withUnknownHome() });
		await rightClick(r.key);
		const copy = menuItem('Copy Folder Path');
		expect(isGreyed(copy), 'greyed (disabled or aria-disabled)').toBe(true);
		expect(copy.getAttribute('title')).toBe(FOLDER_PATH_UNKNOWN);
		expect(FOLDER_PATH_UNKNOWN).toBe('The folder of this session is not known.');
		await fireEvent.click(copy);
		await settled();
		expect(writeText).not.toHaveBeenCalled();
		expect(onOpenRoot).not.toHaveBeenCalled();
		expect(onMarkRead).not.toHaveBeenCalled();
		expect(onFocusSession).not.toHaveBeenCalled();
		// ほかの項目は今までどおり
		expect(isGreyed(menuItem('Open'))).toBe(false);
	});

	it('rows whose folder can be told: not greyed, no reason', async () => {
		renderView();
		for (const r of [TMUX, TMUX_BG, BACKGROUND, OUTSIDE, ITERM, VELLIS, REMOTE_TMUX, REMOTE_BG]) {
			await rightClick(r.key);
			const copy = menuItem('Copy Folder Path');
			expect(isGreyed(copy), r.key).toBe(false);
			expect(copy.getAttribute('title') ?? '', r.key).toBe('');
			await closeMenu();
		}
	});

	it('the items are agentRowMenuItems with folderKnown of the row', async () => {
		renderView({ snapshot: withUnknownHome() });
		for (const r of [TMUX, NO_ROOT, UNKNOWN_HOME]) {
			await rightClick(r.key);
			const expected = agentRowMenuItems(r, { remote: false, folderKnown: r === TMUX });
			expect(menuItems().map((el) => [el.textContent?.trim(), isGreyed(el), el.getAttribute('title') ?? null])).toEqual(
				expected.map((item) => [item.label, !item.enabled, item.reason])
			);
			await closeMenu();
		}
	});
});

// ---------------------------------------------------------------------------
// 仕上げ 2 回目(code-review C): 終わらせている途中の行の End Session… は灰色で、押しても何もしない(パネルと同じ)
// ---------------------------------------------------------------------------

describe('仕上げ 2 回目(C): while a row is being ended, End Session… of the Agents window is greyed and does nothing', () => {
	beforeEach(() => dialog.mockResolvedValue(END_SESSION_BUTTON));

	it('greyed with "Ending this session…" until Rust answers; a press shows no sheet and sends nothing; the other rows stay', async () => {
		let release!: () => void;
		endGate = new Promise<void>((resolve) => (release = resolve));
		const { onSessionEnded } = renderView();
		await rightClick(BACKGROUND.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(endCalls()).toHaveLength(1));
		await settled();

		await rightClick(BACKGROUND.key);
		const end = menuItem(END);
		expect(isGreyed(end), 'greyed (disabled or aria-disabled)').toBe(true);
		expect(end.getAttribute('title')).toBe(END_SESSION_IN_PROGRESS);
		for (const label of ['Open', 'Copy Folder Path']) expect(isGreyed(menuItem(label)), label).toBe(false);
		await fireEvent.click(end);
		await settled();
		expect(dialog, 'no second sheet').toHaveBeenCalledTimes(1);
		expect(endCalls(), 'no second end').toHaveLength(1);
		await closeMenu();

		await rightClick(TMUX.key);
		expect(isGreyed(menuItem(END)), 'another row can still be ended').toBe(false);
		await closeMenu();

		release();
		await waitFor(() => expect(onSessionEnded).toHaveBeenCalledTimes(1));
		await settled();
		await rightClick(BACKGROUND.key);
		const again = menuItem(END);
		expect(isGreyed(again), 'once Rust answered, it can be chosen again').toBe(false);
		expect(again.getAttribute('title') ?? '').toBe('');
	});

	it('a failing invoke frees it too', async () => {
		let release!: () => void;
		endGate = new Promise<void>((resolve) => (release = resolve));
		endFails = 'Command not available in this window: agents_end_session';
		renderView();
		await rightClick(TMUX.key);
		await fireEvent.click(menuItem(END));
		await waitFor(() => expect(endCalls()).toHaveLength(1));
		release();
		await waitFor(() => expect(screen.getByTestId('agents-end-notice').textContent?.trim()).toBe('Command not available in this window: agents_end_session'));
		await settled();
		await rightClick(TMUX.key);
		expect(isGreyed(menuItem(END))).toBe(false);
	});
});
