/**
 * 要件111 第2周a で TmuxPanel.issue1004.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3))。ssh の root の窓も Sessions のパネル(C-1 の決定。Show All が効かないのは今のまま)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約6・7・C-1 の決定):
 * - A1「作った直後の読みも showAll: false」・A3「作る の後も控えはそのまま」: 作る手順を「+」→ 名前の入力欄 → Enter(部品が tmux_new_session を
 *   送る)から、「+」→ Terminal → onCreate('shell')(部品は送らない)と、ページが作った直後に呼ぶ refreshSessions() に替えた(契約7)
 * - A1「行が無いときの文言」: No tmux sessions in this folder.(tmux-empty)→ No sessions in this folder.(sessions-empty)。
 *   控えが true でも全部を出すときの文言にしないことは同じ(契約6)
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを
 * 足したこと・`@tauri-apps/api/event` のモック・A2 の「パネルの中に checkbox が無い」を `.tmux-panel` の中ではなく描いた全体で見るように
 * したこと(部品の外側の class の名前は決まりに無いので。期待は同じ)。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * Issue #1004(2026-12-12 14:07Z のコメントで改めた直し方・2026-12-13 由谷の指示: ssh の窓の Show all は無くす)
 * — 部品 `TmuxPanel.svelte` の配線(component プロジェクト・JSDOM)。
 *
 * ssh の root の窓の tmux のパネルは、いつも root の下のセッションだけを出す。Show all のチェックを出さず、手元の窓の控え
 * localStorage `vellis.tmux-panel`(`TMUX_PANEL_STORAGE_KEY`)も効かない。手元の窓は今のまま(要件95)。
 *  - A1 手元の窓で Show all をオンにしても(控えが {"showAll":true})、ssh の root の窓には root の下のセッションだけが出る
 *       → ページは ssh の root の窓では `tmux_list` を `{ showAll: false }` で聞く(引数のキーは `showAll` のまま=要件108 契約16)。
 *         Rust 側(`list_ssh_root` は show_all を見ない)は src-tauri/tests/acceptance_issue1004.rs、実機は req108-stage1-gate の G1
 *  - A2 ssh の root の窓に Show all のチェック(`data-testid="tmux-show-all"`)が出ない(DOM に無い。灰色ではなく出さない)
 *  - A3 手元の窓の Show all の動きと控えは変わらない(ssh の窓を開いても控えを書き換えない。ssh の root → 手元の root に替えたら、
 *       チェックが控えのまま戻る)
 *
 * **実装の前に赤になる理由**: 今の TmuxPanel は root にかかわらず Show All のチェックを描き、控えの `showAll` で `tmux_list` を聞く。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - ssh の root の窓かどうかは、要件108 のレビュー指摘 1 と同じく prop の `rootUri` が `ssh://` で始まるかで決まるものとして見る
 *   (Rust の答えを待たない)。そのため、最初の答えの前・つながらない・tmux が無いときも、チェックは DOM に無いことを固定する
 * - ssh の root の窓で行が無いときの文言は `No tmux sessions in this folder.`(`TMUX_EMPTY_IN_FOLDER_MESSAGE`)。控えが true でも
 *   `No tmux sessions.`(全部を出すときの文言)にしない(root の下だけを出しているので。A1 の見え方)
 * - 手元 → ssh → 手元 と替えたとき、手元に戻ったチェックの値は「控えの値」(この窓が最初に読んだもの)。別の窓が控えを書き換えた
 *   ときに追うかは固定しない(要件95 の今の振る舞いのまま)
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

/** agent_panel_list の答え(要件111 で足した道具。エージェントの行は無い)。 */
function agentListing(remote: boolean): Record<string, unknown> {
	return {
		rows: [],
		rootDisplay: remote ? '~/notes' : '~/ffn/works/product-vellis',
		home: remote ? '/home/alice' : '/Users/t',
		remote,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: remote ? 'notes-2' : 'product-vellis-2',
		worktrees: {},
	};
}

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Phase = { kind: 'cant_connect' | 'cant_read'; reason: string };
type Listing = {
	available: boolean;
	remote: boolean;
	host?: string;
	home?: string;
	defaultName: string;
	rows: Row[];
	remoteFailure?: Phase;
};

const HOST = 'alice@nas:2222';
const ROOT = 'ssh://alice@nas:2222/home/alice/notes';
const LOCAL_ROOT = 'file:///Users/t/ffn/works/product-vellis';
const NOTES: Row = { id: '$1', name: 'notes', title: 'zsh', folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };
const LOCAL: Row = { id: '$2', name: 'product-vellis', title: 'zsh', folder: '.', opened: 'none', activity: 1200, age: 'now' };

function remoteListing(over: Partial<Listing> = {}): Listing {
	return { available: true, remote: true, host: HOST, home: '/home/alice', defaultName: 'notes-2', rows: [NOTES], ...over };
}
function localListing(): Listing {
	return { available: true, remote: false, defaultName: 'product-vellis-2', rows: [LOCAL] };
}

let listing: Listing;
/** 真の間、tmux_list は答えを止めておく。 */
let holdList = false;
const heldLists: Array<() => void> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		if (holdList) return new Promise((resolve) => heldLists.push(() => resolve(JSON.parse(JSON.stringify(listing)))));
		return JSON.parse(JSON.stringify(listing));
	}
	if (cmd === 'agent_panel_list') return agentListing(listing.remote);
	if (cmd === 'agent_panel_set_shown') return null;
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';
import { END_SESSION_BUTTON, TMUX_PANEL_STORAGE_KEY, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text}`).toBeDefined();
	return item!;
};
const showAllBox = () => screen.queryByTestId('tmux-show-all') as HTMLInputElement | null;
const panelText = () => document.body.textContent ?? '';
const stored = () => localStorage.getItem(TMUX_PANEL_STORAGE_KEY);
const plus = () => screen.getByTestId('sessions-new') as HTMLButtonElement;
const createCalls = () => calls.filter((c) => c.cmd === 'tmux_new_session' || c.cmd === 'agent_panel_new_session');

type OnOpen = (session: string, detachOthers: boolean, host?: string) => void;
type OnCreate = (launch: 'claude' | 'codex' | 'shell') => void;

function mount(props: Partial<{ rootUri: string | null; active: boolean; onOpenTmux: OnOpen; onCreate: OnCreate }> = {}) {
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

/** 偽の時計のまま、マイクロタスクと 0 秒のタイマーを流し切る。 */
async function flush() {
	for (let i = 0; i < 5; i++) {
		await vi.advanceTimersByTimeAsync(0);
		await settled();
	}
}

/** 手元の窓で Show all をオンにした控え(要件95 の setShowAll が書く形)。 */
function storeShowAll(on: boolean) {
	localStorage.setItem(TMUX_PANEL_STORAGE_KEY, JSON.stringify({ showAll: on }));
}

beforeEach(() => {
	listing = remoteListing();
	holdList = false;
	heldLists.length = 0;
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
// A1: 控えが {"showAll":true} でも、ssh の root の窓は root の下だけを聞く
// ---------------------------------------------------------------------------

describe('A1: 手元の控えが showAll: true でも、ssh の root の窓の tmux_list は showAll: false', () => {
	it('最初の tmux_list から { showAll: false }(引数のキーは showAll のまま)', async () => {
		storeShowAll(true);
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		expect(listCalls()[0].args).toEqual({ showAll: false });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
	});

	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定。作るのはページの createSession になった)。
	// 前: 「+」→ 名前の入力欄 → Enter(部品が tmux_new_session を送る)の直後の読み。
	// 後: 「+」→ Terminal で onCreate('shell')(部品は送らない)→ ページが作った直後に呼ぶ refreshSessions() の読み。どの読みも { showAll: false } なのは同じ。
	it('5 秒ごとの取り直し・開いた直後・作った直後(refreshSessions)・End Session… の直後の取り直しも、すべて { showAll: false }', async () => {
		vi.useFakeTimers();
		storeShowAll(true);
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { component, onCreate } = mount();
		await flush();
		await vi.advanceTimersByTimeAsync(TMUX_REMOTE_REFRESH_INTERVAL_MS);
		await flush();
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await flush();
		await fireEvent.click(plus());
		await flush();
		await fireEvent.click(menuItem('Terminal'));
		await flush();
		expect(onCreate).toHaveBeenCalledWith('shell');
		(component as unknown as { refreshSessions: () => void }).refreshSessions();
		await flush();
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await flush();
		await fireEvent.click(menuItem('End Session…'));
		await flush();
		await vi.advanceTimersByTimeAsync(TMUX_REMOTE_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls().length, 'the panel read several times').toBeGreaterThanOrEqual(5);
		for (const c of listCalls()) expect(c.args).toEqual({ showAll: false });
	});

	// 要件111 で改めた(根拠= req-111.md 契約6・C-1 の決定)。
	// 前: tmux-empty が TMUX_EMPTY_IN_FOLDER_MESSAGE(No tmux sessions in this folder.)で、TMUX_EMPTY_MESSAGE(No tmux sessions.)ではない。
	// 後: sessions-empty が No sessions in this folder.(控えが true でも同じ。tmux だけの文言は出さない)。
	it('行が無いときは No sessions in this folder.(控えが true でも同じ文言)', async () => {
		storeShowAll(true);
		listing = remoteListing({ rows: [] });
		mount();
		await waitFor(() => expect(screen.getByTestId('sessions-empty')).toBeTruthy());
		expect(screen.getByTestId('sessions-empty').textContent?.trim()).toBe('No sessions in this folder.');
		expect(document.body.textContent).not.toContain('No tmux sessions');
	});
});

// ---------------------------------------------------------------------------
// A2: ssh の root の窓に Show all のチェックは無い(灰色ではなく出さない)
// ---------------------------------------------------------------------------

describe('A2: ssh の root の窓に Show all のチェック(tmux-show-all)は DOM に無い', () => {
	for (const on of [false, true]) {
		it(`控えが showAll: ${on}: 行が出ても、チェックも「Show All」の文字も無い`, async () => {
			storeShowAll(on);
			mount();
			await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
			expect(showAllBox()).toBeNull();
			expect(document.querySelector('input[type="checkbox"]'), 'no checkbox in the panel').toBeNull();
			expect(panelText()).not.toMatch(/show all/i);
		});
	}

	it('最初の答えの前(root が ssh:// なら答えを待たずに)も無い', async () => {
		holdList = true;
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		await settled();
		expect(showAllBox()).toBeNull();
	});

	it('つながらない(remoteFailure)・リモートに tmux が無い(available: false)ときも無い', async () => {
		listing = remoteListing({ rows: [], remoteFailure: { kind: 'cant_connect', reason: "Can't connect to alice@nas:2222." } });
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		expect(showAllBox()).toBeNull();
		cleanup();

		listing = remoteListing({ available: false, rows: [] });
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		expect(showAllBox()).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// A3: 手元の窓の Show all の動きと控えは変わらない
// ---------------------------------------------------------------------------

describe('A3: ssh の窓は控えを書き換えない', () => {
	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定)。作る手順だけ。
	// 前: 「+」→ 名前の入力欄 → Enter で tmux_new_session を送る。後: 「+」→ Terminal で onCreate('shell')(部品は tmux_new_session を送らない)→
	//     ページが作った直後に呼ぶ refreshSessions()。控えを書き換えないことは同じ。
	for (const before of [JSON.stringify({ showAll: true }), JSON.stringify({ showAll: false }), null]) {
		it(`控えが ${before ?? '無い'}: ssh の窓で読む・開く・作る・終わらせる の後も控えはそのまま`, async () => {
			if (before !== null) localStorage.setItem(TMUX_PANEL_STORAGE_KEY, before);
			dialog.mockResolvedValue(END_SESSION_BUTTON);
			const { component, onCreate } = mount();
			await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
			await fireEvent.click(screen.getByTestId('tmux-row-$1'));
			await fireEvent.click(plus());
			await waitFor(() => expect(menuItems()).toHaveLength(3));
			await fireEvent.click(menuItem('Terminal'));
			expect(onCreate).toHaveBeenCalledWith('shell');
			expect(createCalls()).toHaveLength(0);
			(component as unknown as { refreshSessions: () => void }).refreshSessions();
			await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
			await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
			await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
			await fireEvent.click(menuItem('End Session…'));
			await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', expect.anything()));
			await settled();
			expect(stored()).toBe(before);
		});
	}
});

describe('A3: 手元 → ssh → 手元 と root を替えると、手元のチェックは控えのまま戻る', () => {
	for (const on of [true, false]) {
		it(`控えが showAll: ${on}: 手元ではチェックが ${on} で showAll: ${on} で聞く・ssh ではチェックが無く showAll: false・手元に戻るとチェックは ${on} で showAll: ${on}`, async () => {
			storeShowAll(on);
			const onOpen = vi.fn();
			listing = localListing();
			const { rerender } = mount({ rootUri: LOCAL_ROOT, onOpenTmux: onOpen });
			await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
			expect(showAllBox(), 'this Mac’s window shows the checkbox').not.toBeNull();
			expect(showAllBox()!.checked).toBe(on);
			expect(listCalls().at(-1)?.args).toEqual({ showAll: on });

			listing = remoteListing();
			let mark = listCalls().length;
			await rerender({ rootUri: ROOT, active: true, onOpenTmux: onOpen } as never);
			await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
			expect(listCalls().length, 'the ssh root is read').toBeGreaterThan(mark);
			for (const c of listCalls().slice(mark)) expect(c.args, 'the ssh root asks without Show all').toEqual({ showAll: false });
			expect(showAllBox(), 'no checkbox in the ssh root’s window').toBeNull();
			expect(stored(), 'the ssh root leaves the store as it was').toBe(JSON.stringify({ showAll: on }));

			listing = localListing();
			mark = listCalls().length;
			await rerender({ rootUri: LOCAL_ROOT, active: true, onOpenTmux: onOpen } as never);
			await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
			await waitFor(() => expect(showAllBox()).not.toBeNull());
			expect(showAllBox()!.checked, 'the checkbox is back as stored').toBe(on);
			expect(showAllBox()!.disabled).toBe(false);
			await waitFor(() => expect(listCalls().length).toBeGreaterThan(mark));
			for (const c of listCalls().slice(mark)) expect(c.args, 'this Mac’s root asks with the stored Show all').toEqual({ showAll: on });
			expect(stored()).toBe(JSON.stringify({ showAll: on }));
		});
	}

	it('手元に戻った後も Show all は今のまま使える(押すと聞き直して控える)', async () => {
		storeShowAll(true);
		const onOpen = vi.fn();
		listing = localListing();
		const { rerender } = mount({ rootUri: LOCAL_ROOT, onOpenTmux: onOpen });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
		listing = remoteListing();
		await rerender({ rootUri: ROOT, active: true, onOpenTmux: onOpen } as never);
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		listing = localListing();
		await rerender({ rootUri: LOCAL_ROOT, active: true, onOpenTmux: onOpen } as never);
		await waitFor(() => expect(showAllBox()).not.toBeNull());

		await fireEvent.click(showAllBox()!);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: false }));
		expect(stored()).toBe(JSON.stringify({ showAll: false }));
		await fireEvent.click(showAllBox()!);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: true }));
		expect(stored()).toBe(JSON.stringify({ showAll: true }));
	});
});
