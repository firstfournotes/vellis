/**
 * 要件111 第2周a で TmuxPanel.req95.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md):
 * - 行の並び: Rust の並びのまま → 待ちが先、あとは最後の動きの新しい順(契約5)。題はエージェントのいる行には出さない(契約4)
 * - 空の文言: `No tmux sessions in this folder.`(Show All なら `No tmux sessions.`)→ どちらも `No sessions in this folder.`(契約6)
 * - tmux が無い・ふだん・ssh の root: 「▾」(tmux-new-agent)が無くなり、「+」(sessions-new)1 つ(契約7・10・C-1)
 * - 「名前の入力欄と作る」の 6 件: 名前の入力欄(tmux-name-input)と openNameInput が無くなり、「+」→ Claude Code / Codex / Terminal の
 *   メニュー → onCreate(launch) に替わった。部品は tmux_new_session を送らない(作る・断られた 1 行はページの createSession)((f)・契約7)
 * - 右クリックの並びに Copy Folder Path を足した(契約14。並びは C-3 の決定= Open・Open and Detach Others・Copy Folder Path・Rename Session…・End Session…)
 * - 契約11 の 1 の引数の確かめ: 作る手順を「+」→ Terminal に替え、tmux_new_session を送らないことを足した(契約7・17)
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・testid(tmux-new → sessions-new・tmux-empty → sessions-empty)・
 * invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを足したこと・`@tauri-apps/api/event` のモック(Tauri の外で listen が落ちないように)。
 *
 * --- 以下は移す前の頭のコメント(要件95 段階1) ---
 *
 * 要件95(tmux のパネル)段階1 の受け入れテスト — 部品 `TmuxPanel.svelte` の配線(docs/requirements/req-95.md 契約1 の 3・契約2 の 2・
 * 契約3 の 3・4・契約4 の 2・3・5・契約5 の 1〜3・契約6 の 1・2・契約9 の 1・契約10・契約11 の 1 / AC-95-2・4・5・8・11・12。
 * component プロジェクト・JSDOM)
 *
 * Tauri の `invoke` は `$lib/ipc` のモック、確認のダイアログは `@tauri-apps/plugin-dialog` の `message` のモック(AC-769-1: 実装は `ask` を import しない。確認は `message` 1 枚=`src/lib/terminal-close.ts` と同じ形)。
 *
 * ## 判断の記録(test-writer 2026-12-05)
 * - 帯の「+」「全部を出す」は部品の中に置く(sidePanelActions の snippet ではなく)。部品だけをマウントして確かめられるようにする。
 * - 右クリックのメニューも部品の中で描く(ページの ContextMenu の store を通すと部品だけでは確かめられない)
 * - Web 側から送るのは名前・launch・detach・showAll・方向と行数だけ(契約11 の 1): tmux_* の invoke の引数のキーをここで固定する
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

const dialog = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');
vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: (...args: unknown[]) => dialog(...(args as [string, Record<string, unknown>?])),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));

type Row = {
	id: string;
	name: string;
	title: string | null;
	folder: string;
	opened: 'here' | 'elsewhere' | 'none';
	activity: number;
	age: string;
	path?: string;
	agents?: unknown[];
};
type Listing = { available: boolean; remote: boolean; defaultName: string; rows: Row[]; host?: string };

const VELLIS: Row = {
	id: '$4',
	name: 'vellis',
	title: '✳ agent-manager',
	folder: '.',
	opened: 'elsewhere',
	activity: 1000,
	age: '3 min ago',
	path: '/Users/t/ffn/works/product-vellis',
};
const COO2: Row = { id: '$7', name: 'coo:2', title: null, folder: 'tools', opened: 'none', activity: 900, age: '1 h ago' };
const HERE: Row = { id: '$9', name: 'mine', title: 'zsh', folder: 'src', opened: 'here', activity: 800, age: 'just now' };

/** 要件111 契約4・5 のために足した: 待ち(Needs permission)の Claude Code が動く tmux のセッション。最後の動きは一番古い。 */
const WAITING_AGENT = {
	key: 'tmux:ttys010',
	kind: 'claude',
	origin: { place: 'tmux', tty: 'ttys010', session: 'waiting' },
	status: { kind: 'needs_permission' },
	display: { symbol: '◆', label: 'Needs permission', detail: null },
	name: 'fix-tests',
	cwd: '~/ffn/works/product-vellis',
	session_id: null,
	pid: 4101,
	started_at_ms: 1_000_000,
	changed_at_ms: 1_000_000,
	msg: null,
	children: [],
	active_children: 0,
	usage: null,
};
const WAITING: Row = {
	id: '$12',
	name: 'waiting',
	title: 'pane-title-of-waiting',
	folder: '.',
	opened: 'none',
	activity: 100,
	age: '2 h ago',
	agents: [WAITING_AGENT],
};

/** agent_panel_list の答え(要件111 で足した道具。エージェントの行は無い・claude と codex は見つかる)。 */
type AgentListing = Record<string, unknown>;
function agentListing(over: AgentListing = {}): AgentListing {
	return {
		rows: [],
		rootDisplay: '~/ffn/works/product-vellis',
		home: '/Users/t',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'product-vellis',
		worktrees: {},
		...over,
	};
}

let listing: Listing;
let agents: AgentListing;
let listFails = false;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		if (listFails) throw new Error('tmux: server exited unexpectedly');
		return JSON.parse(JSON.stringify(listing));
	}
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(agents));
	if (cmd === 'agent_panel_set_shown') return null;
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';
import {
	END_SESSION_BUTTON,
	END_SESSION_CANCEL,
	END_SESSION_TITLE,
	TMUX_PANEL_STORAGE_KEY,
	TMUX_REFRESH_INTERVAL_MS,
	endSessionMessage,
} from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/t/ffn/works/product-vellis';
const EMPTY = 'No sessions in this folder.';
const LAUNCH_ITEMS = ['Claude Code', 'Codex', 'Terminal'];
const ROW_MENU = ['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…'];

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const createCalls = () => calls.filter((c) => c.cmd === 'tmux_new_session' || c.cmd === 'agent_panel_new_session');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
const plus = () => screen.getByTestId('sessions-new') as HTMLButtonElement;

type Props = {
	rootUri: string | null;
	active: boolean;
	onOpenTmux: (s: string, d: boolean, host?: string) => void;
	onCreate: (launch: 'claude' | 'codex' | 'shell') => void;
};

function mount(props: Partial<Props> = {}) {
	const onOpen = props.onOpenTmux ?? vi.fn();
	const onCreate = props.onCreate ?? vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, ...props, onOpenTmux: onOpen, onCreate } as never });
	return { ...result, onOpen: onOpen as ReturnType<typeof vi.fn>, onCreate: onCreate as ReturnType<typeof vi.fn> };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 「+」を押して 3 種類のメニューを開く。 */
async function openPlusMenu() {
	await fireEvent.click(plus());
	await waitFor(() => expect(menuItems()).toHaveLength(3));
}

beforeEach(() => {
	listing = { available: true, remote: false, defaultName: 'product-vellis', rows: [VELLIS, COO2] };
	agents = agentListing();
	listFails = false;
	calls.length = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-95-4 一覧の描画
// ---------------------------------------------------------------------------

describe('AC-95-4: 一覧の 1 行(名前・題・フォルダ・開いている所・最後の動き)', () => {
	it('mount 直後に tmux_list を 1 回呼び、行を描く', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(listCalls()).toHaveLength(1);
		expect(listCalls()[0].args).toEqual({ showAll: false });
		const row = screen.getByTestId('tmux-row-$4');
		const text = row.textContent ?? '';
		expect(text).toContain('vellis');
		expect(text).toContain('✳ agent-manager');
		expect(text).toContain('.');
		expect(text).toContain('elsewhere');
		expect(text).toContain('○');
		expect(text).toContain('3 min ago');
	});

	// 要件111 で改めた(根拠= req-111.md 契約5・契約4・AC-111-4)。
	// 前: 順は Rust の並びのまま([VELLIS, COO2, HERE] → $4・$7・$9)。
	// 後: 待ちの行が先、あとは最後の動きが新しい順(Rust が [HERE, VELLIS, COO2, WAITING] と答えても $12・$4・$7・$9)。
	//     題(ペインの題)は Terminal の行だけで、エージェントのいる行(WAITING)には出さない。
	it('題の無い行は題を出さない・開いていない行は記号も語も出さない・順は待ちが先、あとは最後の動きの新しい順・題はエージェントの行に出さない', async () => {
		listing.rows = [HERE, VELLIS, COO2, WAITING];
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$7')).toBeTruthy());
		const coo = screen.getByTestId('tmux-row-$7').textContent ?? '';
		expect(coo).toContain('coo:2');
		expect(coo).toContain('tools');
		expect(coo).toContain('1 h ago');
		expect(coo).not.toContain('null');
		expect(coo).not.toContain('●');
		expect(coo).not.toContain('○');
		expect(coo).not.toMatch(/\bhere\b|elsewhere/);
		const mine = screen.getByTestId('tmux-row-$9').textContent ?? '';
		expect(mine).toContain('●');
		expect(mine).toMatch(/\bhere\b/);
		const ids = [...document.querySelectorAll('[data-testid^="tmux-row-"]')].map((el) => el.getAttribute('data-testid'));
		expect(ids).toEqual(['tmux-row-$12', 'tmux-row-$4', 'tmux-row-$7', 'tmux-row-$9']);
		const waiting = screen.getByTestId('tmux-row-$12').textContent ?? '';
		expect(waiting).toContain('waiting');
		expect(waiting).toContain('Needs permission');
		expect(waiting, 'no pane title on a row with an agent').not.toContain('pane-title-of-waiting');
		expect(screen.getByTestId('tmux-row-$9').textContent, 'a Terminal row keeps its pane title').toContain('zsh');
	});

	// 要件111 で改めた(根拠= req-111.md 契約6・AC-111-5)。
	// 前: tmux-empty に No tmux sessions in this folder.(全部を出すなら No tmux sessions.)。
	// 後: sessions-empty に No sessions in this folder.(Show All でも同じ文言)。
	it('空なら No sessions in this folder.(Show All でも同じ)', async () => {
		listing.rows = [];
		mount();
		await waitFor(() => expect(screen.getByTestId('sessions-empty').textContent?.trim()).toBe(EMPTY));
		await fireEvent.click(screen.getByTestId('tmux-show-all'));
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: true }));
		await settled();
		expect(screen.getByTestId('sessions-empty').textContent?.trim()).toBe(EMPTY);
		expect(document.body.textContent).not.toContain('No tmux sessions');
	});

	it('tmux_list が失敗したら前の一覧を残し、英語の 1 行で知らせる', async () => {
		vi.useFakeTimers();
		mount();
		await vi.advanceTimersByTimeAsync(0);
		await settled();
		expect(screen.getByTestId('tmux-row-$4')).toBeTruthy();
		listFails = true;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await settled();
		expect(screen.getByTestId('tmux-row-$4')).toBeTruthy();
		expect(screen.getByTestId('tmux-row-$7')).toBeTruthy();
		const error = screen.getByTestId('tmux-error').textContent?.trim() ?? '';
		expect(error.length).toBeGreaterThan(0);
		expect(CJK.test(error)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-95-5 更新
// ---------------------------------------------------------------------------

describe('AC-95-5: active の間だけ 2 秒ごとに取り直す', () => {
	it('active=true: 0・2・4 秒で 3 回。active=false にすると止まる。戻すとすぐ取り直す', async () => {
		vi.useFakeTimers();
		const { rerender } = mount();
		await vi.advanceTimersByTimeAsync(0);
		expect(listCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls()).toHaveLength(3);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS - 1);
		expect(listCalls()).toHaveLength(3);

		await rerender({ rootUri: ROOT, active: false, onOpenTmux: vi.fn() } as never);
		await settled();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		expect(listCalls()).toHaveLength(before);

		await rerender({ rootUri: ROOT, active: true, onOpenTmux: vi.fn() } as never);
		await vi.advanceTimersByTimeAsync(0);
		await settled();
		expect(listCalls().length).toBeGreaterThan(before);
	});

	it('active=false で mount しても取り直しは始まらない', async () => {
		vi.useFakeTimers();
		mount({ active: false });
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls().length).toBeLessThanOrEqual(1);
	});

	it('unmount で止まる', async () => {
		vi.useFakeTimers();
		const { unmount } = mount();
		await vi.advanceTimersByTimeAsync(0);
		unmount();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls()).toHaveLength(before);
	});
});

// ---------------------------------------------------------------------------
// AC-95-3 全部を出す
// ---------------------------------------------------------------------------

describe('AC-95-3: 「全部を出す」は showAll で聞き直し、控えて起動し直しても戻す', () => {
	it('入れるとすぐ showAll: true で取り直し、localStorage に控える', async () => {
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		const toggle = screen.getByTestId('tmux-show-all') as HTMLInputElement;
		expect(toggle.type).toBe('checkbox');
		expect(toggle.checked).toBe(false);
		await fireEvent.click(toggle);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: true }));
		expect(JSON.parse(localStorage.getItem(TMUX_PANEL_STORAGE_KEY) ?? 'null')).toEqual({ showAll: true });
		await fireEvent.click(toggle);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: false }));
		expect(JSON.parse(localStorage.getItem(TMUX_PANEL_STORAGE_KEY) ?? 'null')).toEqual({ showAll: false });
	});

	it('控えがあれば最初の tmux_list から showAll: true', async () => {
		localStorage.setItem(TMUX_PANEL_STORAGE_KEY, JSON.stringify({ showAll: true }));
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		expect(listCalls()[0].args).toEqual({ showAll: true });
		expect((screen.getByTestId('tmux-show-all') as HTMLInputElement).checked).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-95-12 tmux が無い・ssh の root
// ---------------------------------------------------------------------------

describe('AC-95-12: tmux が無いとき・ssh の root のときの案内と灰色', () => {
	// 要件111 で改めた(根拠= req-111.md 契約10・契約7・AC-111-9)。
	// 前: + と ▾ は disabled。
	// 後: 「+」(sessions-new)は disabled、▾(tmux-new-agent)は無い。2 行の案内・tmux の行が無いこと・空の文言を出さないことは今のまま。
	it('available=false: 2 行の案内、+ は disabled、▾ は無い、行は無い', async () => {
		listing = { available: false, remote: false, defaultName: 'product-vellis', rows: [] };
		agents = agentListing({ tmuxAvailable: false });
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice').textContent).toContain('tmux is not installed.'));
		expect(screen.getByTestId('tmux-notice').textContent).toContain('Install it with: brew install tmux');
		expect(plus().disabled).toBe(true);
		expect(screen.queryByTestId('tmux-new-agent')).toBeNull();
		expect(document.querySelectorAll('[data-testid^="tmux-row-"]')).toHaveLength(0);
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
	});

	// 要件108 R1 で書き換え(2026-12-12 由谷承認): ssh の root は案内の 1 行ではなく、窓のホストのセッションを行で出す
	// (要件108 ステージ1。詳しくは SessionsPanel.tmux-req108.wiring.test.ts)。
	// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす): もとは「+ と ▾ と全部を出す は使える」。
	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定〔ssh の root の窓も Sessions のパネル。「+」は手元と同じ onCreate〕)。
	// 前: + と ▾ は使える。後: 「+」は使える、▾ は無い。
	it('remote=true(ssh の root): 窓のホストのセッションを行で出し、+ は使える・▾ は無い・全部を出す のチェックは出ない(案内の 1 行は出さない)', async () => {
		listing = { available: true, remote: true, host: 'host', defaultName: 'x', rows: [VELLIS] };
		agents = agentListing({ remote: true, rootDisplay: '/srv/x', home: '/home/me' });
		mount({ rootUri: 'ssh://host/srv/x' });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(document.body.textContent).not.toContain('tmux sessions are not available for remote folders.');
		expect(plus().disabled).toBe(false);
		expect(screen.queryByTestId('tmux-new-agent')).toBeNull();
		expect(screen.queryByTestId('tmux-show-all')).toBeNull();
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
	});

	// 要件111 で改めた(根拠= req-111.md 契約7)。前: + と ▾ と全部を出す は使える。後: 「+」と全部を出す は使える、▾ は無い。
	it('普段は + と全部を出す は使える・▾ は無い', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(plus().disabled).toBe(false);
		expect(screen.queryByTestId('tmux-new-agent')).toBeNull();
		expect((screen.getByTestId('tmux-show-all') as HTMLInputElement).disabled).toBe(false);
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-95-2・契約5 新しいセッション → 要件111 契約7: 「+」の 3 種類のメニュー → onCreate
// ---------------------------------------------------------------------------

// 要件111 で改めた(根拠= req-111.md (e)(f)・契約7・AC-111-6)。この describe の 6 件を書き換えた。
// 前: 「+」で名前の入力欄(tmux-name-input・既定値 defaultName)が開き、Enter で invoke('tmux_new_session', { name, launch: 'shell' }) →
//     onOpen(name, false)・Escape でやめる・Rust の断りは tmux-name-error・▾(tmux-new-agent)の Claude Code / Codex・openNameInput()。
// 後: 「+」で Claude Code / Codex / Terminal のメニュー(この順・英語)。選ぶとメニューを閉じて onCreate('claude' | 'codex' | 'shell')。
//     名前の入力欄は出さない。部品は tmux_new_session も agent_panel_new_session も送らない(作る・断られた 1 行・開くはページの
//     createSession の役目)。Escape でメニューを閉じる(変換の途中の Escape では閉じない)。File ▸ New Session… は openLaunchMenu()。
describe('AC-95-2・契約5 → 要件111 契約7: 「+」は 3 種類のメニューを出し、選ぶと onCreate(名前は聞かない)', () => {
	it('+ で Claude Code / Codex / Terminal のメニュー(この順・英語)。Terminal → onCreate("shell")・メニューが閉じる・名前の入力欄は出ない・tmux_new_session を送らない', async () => {
		const { onOpen, onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(plus().textContent?.trim()).toBe('+');
		await openPlusMenu();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		await fireEvent.click(menuItem('Terminal'));
		expect(onCreate).toHaveBeenCalledTimes(1);
		expect(onCreate).toHaveBeenCalledWith('shell');
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		await settled();
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		expect(createCalls()).toHaveLength(0);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it('Codex → onCreate("codex")・Claude Code → onCreate("claude")。どちらも名前の入力欄を出さず、何も送らない', async () => {
		const { onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await openPlusMenu();
		await fireEvent.click(menuItem('Codex'));
		expect(onCreate).toHaveBeenLastCalledWith('codex');
		await waitFor(() => expect(menuItems()).toHaveLength(0));

		await openPlusMenu();
		await fireEvent.click(menuItem('Claude Code'));
		expect(onCreate).toHaveBeenLastCalledWith('claude');
		expect(onCreate).toHaveBeenCalledTimes(2);
		await settled();
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		expect(createCalls()).toHaveLength(0);
	});

	it('Escape でメニューを閉じる(何も呼ばない)。変換の途中の Escape では閉じない', async () => {
		const { onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await openPlusMenu();
		const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
		await fireEvent.keyDown(menu, { key: 'Escape', isComposing: true, keyCode: 229 });
		await settled();
		expect(menuItems(), 'an Escape that cancels the conversion keeps the menu').toHaveLength(3);
		await fireEvent.keyDown(menu, { key: 'Escape' });
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		expect(onCreate).not.toHaveBeenCalled();
		expect(createCalls()).toHaveLength(0);
	});

	it('claude が見つからなければ Claude Code だけ灰色・codex が見つからなければ Codex だけ灰色。灰色の項目は押しても何もしない', async () => {
		agents = agentListing({ claudeFound: false });
		const { onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await waitFor(() => expect(calls.some((c) => c.cmd === 'agent_panel_list')).toBe(true));
		await settled();
		await openPlusMenu();
		expect(isDisabled(menuItem('Claude Code'))).toBe(true);
		expect(isDisabled(menuItem('Codex'))).toBe(false);
		expect(isDisabled(menuItem('Terminal'))).toBe(false);
		await fireEvent.click(menuItem('Claude Code'));
		await settled();
		expect(onCreate).not.toHaveBeenCalled();
		cleanup();

		agents = agentListing({ codexFound: false });
		const second = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await settled();
		await openPlusMenu();
		expect(isDisabled(menuItem('Codex'))).toBe(true);
		expect(isDisabled(menuItem('Claude Code'))).toBe(false);
		expect(isDisabled(menuItem('Terminal'))).toBe(false);
		await fireEvent.click(menuItem('Codex'));
		await settled();
		expect(second.onCreate).not.toHaveBeenCalled();
		expect(createCalls()).toHaveLength(0);
	});

	it('openLaunchMenu()(File ▸ New Session…)は + と同じ 3 種類のメニューを開く。選ぶと onCreate', async () => {
		const { component, onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems()).toHaveLength(3));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		await fireEvent.click(menuItem('Terminal'));
		expect(onCreate).toHaveBeenCalledWith('shell');
		expect(createCalls()).toHaveLength(0);
	});

	it('tmux が無いときは openLaunchMenu() でもメニューを開かない(+ は灰色)', async () => {
		listing = { available: false, remote: false, defaultName: 'x', rows: [] };
		agents = agentListing({ tmuxAvailable: false });
		const { component, onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		expect(plus().disabled).toBe(true);
		expect(onCreate).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// AC-95-8 開く・AC-95-11 終わらせる
// ---------------------------------------------------------------------------

describe('AC-95-8: 行のクリックと右クリック', () => {
	it('クリック → onOpen(name, false)(ID でなく名前)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$7')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$7'));
		expect(onOpen).toHaveBeenCalledWith('coo:2', false);
		expect(onOpen).toHaveBeenCalledTimes(1);
	});

	// 要件111 で改めた(根拠= req-111.md 契約14・AC-111-12。並びは C-3 の決定)。
	// 前: Open / Open and Detach Others / Rename Session… / End Session…。
	// 後: Open / Open and Detach Others / Copy Folder Path / Rename Session… / End Session…。Open・Open and Detach Others の動きは今のまま。
	it('右クリック → Open / Open and Detach Others / Copy Folder Path / Rename Session… / End Session…。Open and Detach Others → onOpen(name, true)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(ROW_MENU);
		for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
		await fireEvent.click(menuItem('Open and Detach Others'));
		expect(onOpen).toHaveBeenCalledWith('vellis', true);

		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('Open'));
		expect(onOpen).toHaveBeenLastCalledWith('vellis', false);
	});

	// 要件111 で足した(根拠= req-111.md 契約14。Copy Folder Path を足したことに合わせる)。
	it('Copy Folder Path → その行の path をクリップボードに書く。path の無い行では灰色で、押しても書かない', async () => {
		const writeText = vi.fn(async (_text: string) => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		expect(isDisabled(menuItem('Copy Folder Path'))).toBe(false);
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/t/ffn/works/product-vellis'));
		expect(onOpen).not.toHaveBeenCalled();

		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$7'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		const copy = menuItem('Copy Folder Path');
		expect(isDisabled(copy)).toBe(true);
		await fireEvent.click(copy);
		await settled();
		expect(writeText).toHaveBeenCalledTimes(1);
	});
});

describe('AC-95-11: End Session… は確認の後だけ tmux_kill_session を送る', () => {
	it('確認の題・本文・ボタン(message 1 枚)。答えが End Session → invoke("tmux_kill_session", { session }) と取り直し', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		const lists = listCalls().length;
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0];
		expect(text).toBe(endSessionMessage('vellis'));
		expect(text).toBe('“vellis” and everything running in it will be ended.');
		expect(options).toEqual({ title: END_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		expect(END_SESSION_TITLE).toBe('End tmux Session?');
		expect(END_SESSION_BUTTON).toBe('End Session');
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'vellis' }));
		await waitFor(() => expect(listCalls().length).toBeGreaterThan(lists));
	});

	it('Cancel・Esc(undefined)・想定外の答え・ダイアログの失敗 → 送らない', async () => {
		const answers: Array<unknown | Error> = [END_SESSION_CANCEL, undefined, 'Yes', true, new Error('dialog failed')];
		for (const answer of answers) {
			cleanup();
			calls.length = 0;
			dialog.mockReset();
			if (answer instanceof Error) dialog.mockRejectedValue(answer);
			else dialog.mockResolvedValue(answer);
			mount();
			await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
			await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
			await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
			await fireEvent.click(menuItem('End Session…'));
			await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
			await settled();
			expect(calls.filter((c) => c.cmd === 'tmux_kill_session'), String(answer)).toHaveLength(0);
		}
	});

	it('タブを閉じる操作はこの部品に無い: kill は End Session… からだけ(メニュー以外に kill の口が無い)', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$4'));
		await fireEvent.click(plus());
		await settled();
		expect(calls.filter((c) => c.cmd === 'tmux_kill_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 1 Web 側から渡すもの
// ---------------------------------------------------------------------------

describe('契約11 の 1: tmux_* に渡す引数のキーは決まったものだけ', () => {
	// 要件111 で改めた(根拠= req-111.md 契約7・17)。
	// 前: 「+」→ 名前の入力欄 → Enter で tmux_new_session { name, launch } を送り、そのキーも確かめる。tmux_* のほかは何も送らない。
	// 後: 「+」→ Terminal は onCreate('shell') で、部品は tmux_new_session を送らない。tmux_* のキーは tmux_list { showAll }・
	//     tmux_kill_session { session } のまま。tmux_* のほかに送るのは agent_panel_list(引数なしか { showAll })と
	//     agent_panel_set_shown { shown } だけ(要件102 の読み方。道具の直し)。
	it('tmux_list { showAll } / tmux_kill_session { session }。作るのは onCreate で、tmux_new_session は送らない', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-show-all'));
		await openPlusMenu();
		await fireEvent.click(menuItem('Terminal'));
		expect(onCreate).toHaveBeenCalledWith('shell');
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', expect.anything()));
		const allowed: Record<string, string[]> = {
			tmux_list: ['showAll'],
			tmux_kill_session: ['session'],
		};
		const tmuxCalls = calls.filter((c) => c.cmd.startsWith('tmux_'));
		expect(tmuxCalls.length).toBeGreaterThan(0);
		for (const c of tmuxCalls) {
			expect(Object.keys(allowed), c.cmd).toContain(c.cmd);
			expect(Object.keys(c.args ?? {}).sort(), c.cmd).toEqual(allowed[c.cmd]);
			for (const v of Object.values(c.args ?? {})) expect(['string', 'boolean']).toContain(typeof v);
		}
		expect(createCalls()).toHaveLength(0);
		const others = calls.filter((c) => !c.cmd.startsWith('tmux_'));
		for (const c of others) {
			expect(['agent_panel_list', 'agent_panel_set_shown'], c.cmd).toContain(c.cmd);
			const keys = Object.keys(c.args ?? {});
			if (c.cmd === 'agent_panel_list') expect([[], ['showAll']], c.cmd).toContainEqual(keys);
			else expect(keys, c.cmd).toEqual(['shown']);
			for (const v of Object.values(c.args ?? {})) expect(typeof v).toBe('boolean');
		}
	});
});
