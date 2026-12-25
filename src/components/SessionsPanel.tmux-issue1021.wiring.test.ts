/**
 * 要件111 第2周a で TmuxPanel.issue1021.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3))。ssh の root の窓も Sessions のパネル(C-1 の決定)。5 秒・重ねない・刻みは捨てる・
 * 操作の直後は終わってから 1 回、は今のまま。数えるのは tmux_list だけ(1 回の読み= agent_panel_list → tmux_list の後ろの方)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約7・C-1 の決定):
 * - (b) の ACTIONS の「作る(+ → Enter)」: 部品が tmux_new_session を送る手順から、「+」→ Terminal で onCreate('shell')(部品は送らない)と、
 *   ページが作った直後に呼ぶ refreshSessions() に替えた。読みの途中なら答えた直後に 1 回だけ読む、という期待は同じ
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを
 * 足したこと・`@tauri-apps/api/event` のモック。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * Issue #1021 — ssh の root の窓の tmux のパネル(`TmuxPanel.svelte`)の取り直しの直し(要件108 契約7)。
 * component プロジェクト・JSDOM。作りは TmuxPanel.req108.wiring.test.ts と同じ(invoke の偽物・holdList/heldLists・偽の時計)。
 *
 * **今のコードで赤になる理由(未実装)**: `refresh()` は ssh の root で読みの途中に呼ばれると、呼んだのが 5 秒のタイマーでも
 * `readAgain` を立てる。読みが終わると `finally` で `readAgain` を見てすぐ次の読みを始める(5 秒の間を空けない)。また `finally`
 * の読み直しは `active` を見ないので、印が立った後にパネルを隠す・窓が前面でなくなっても 1 回読む。
 *
 * ## 直した後の振る舞い(オーケストレーターの決定 2026-12-13。要件108 ステージ2 の AgentSessionsPanel の直しにそろえる)
 * 1. ssh の root で、5 秒の刻み(setInterval)から来た読みが読みの途中に来たら捨てる(読み直しの印を立てない)。次の読みは次の刻み
 * 2. 読み直しの印を立てるのは操作の直後(行を押して開く・Open・Open and Detach Others・作る・End Session…・
 *    tabAttached・active が真になる)だけ。読みの途中なら、終わった直後に 1 回読む(今のまま)。
 *    Show All は ssh の root の窓には無い(#1004: チェックを出さず、いつも `{ showAll: false }` で聞く)ので、ここの操作に入らない
 * 3. `finally` での読み直しは「ssh の root で・active が真」のときだけ。印が立っていても、終わったときに active が偽なら読まない(印は消す)
 * 4. 2 つの読みが同時に走らない(ssh の root)。手元の root(要件95: 2 秒の刻み・重ねない決まりは無い)は今のまま
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 名前の変更は ssh の root では灰色(要件108 (d))なので、ssh の root の「操作で印が立つ」ケースには入れない
 * - 手元の root は「今の動き」を固定する(読みの途中でも 2 秒の刻みで読む・答えの直後に余分に読まない)。要件95 の振る舞いを
 *   この直しで変えないことの確かめ(要件108 のテストの判断の記録「変えるかは実装に任せる」より強い。オーケストレーターの指示 4)
 * - 印を消すことの確かめ: 隠して終わった後に active を真に戻したとき、読みはちょうど 1 回(消し忘れた印で 2 回目を読まない)
 *
 * ## #1004 に合わせた変更(test-writer 2026-12-13。main への取り込み。区分=仕様の変更に合わせる変更)
 * - ssh の root の窓で `tmux-show-all` を押す 3 か所を直した: (b) の ACTIONS の「Show All を入れる」を外す・(b) の
 *   「Show All を読みの途中に入れたら showAll: true」を「控えが showAll: true でも、答えた直後の読みは { showAll: false }」に
 *   置き換える・(e) のループから Show All のクリックを外す。チェックが DOM に無いことは TmuxPanel.issue1004.wiring.test.ts の A2 が判定する
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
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
		defaultName: remote ? 'notes-3' : 'product-vellis-2',
		worktrees: {},
	};
}

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Listing = {
	available: boolean;
	remote: boolean;
	host?: string;
	home?: string;
	defaultName: string;
	rows: Row[];
};

const HOST = 'alice@nas:2222';
const ROOT = 'ssh://alice@nas:2222/home/alice/notes';
const NOTES: Row = { id: '$1', name: 'notes', title: 'zsh', folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };
const AGENT: Row = { id: '$3', name: 'notes-2', title: '✳ claude', folder: 'sub', opened: 'here', activity: 900, age: '1 h ago' };
const LOCAL_ROOT = 'file:///Users/t/ffn/works/product-vellis';
const LOCAL: Row = { id: '$2', name: 'product-vellis', title: 'zsh', folder: '.', opened: 'none', activity: 1200, age: 'now' };

function remoteListing(): Listing {
	return { available: true, remote: true, host: HOST, home: '/home/alice', defaultName: 'notes-3', rows: [NOTES, AGENT] };
}
function localListing(): Listing {
	return { available: true, remote: false, defaultName: 'product-vellis-2', rows: [LOCAL] };
}

let listing: Listing;
/** 真の間、tmux_list は答えを止めておく(releaseList / releaseAll で答える)。 */
let holdList = false;
const heldLists: Array<() => void> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
/** 答えていない tmux_list の数と、その最大(2 本が同時に走ったか)。 */
let inFlight = 0;
let maxInFlight = 0;

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		inFlight += 1;
		maxInFlight = Math.max(maxInFlight, inFlight);
		const answer = () => {
			inFlight -= 1;
			return JSON.parse(JSON.stringify(listing));
		};
		if (holdList) return new Promise((resolve) => heldLists.push(() => resolve(answer())));
		return answer();
	}
	if (cmd === 'agent_panel_list') return agentListing(listing.remote);
	if (cmd === 'agent_panel_set_shown') return null;
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'tmux_kill_session') return null;
	if (cmd === 'tmux_rename_session') return String(args?.name);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';
import { END_SESSION_BUTTON, TMUX_PANEL_STORAGE_KEY, TMUX_REFRESH_INTERVAL_MS, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

const INTERVAL = 5000;
const LOCAL_INTERVAL = 2000;

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};

type OnOpen = (session: string, detachOthers: boolean, host?: string) => void;
type OnCreate = (launch: 'claude' | 'codex' | 'shell') => void;
type Props = { rootUri: string | null; active: boolean; onOpenTmux: OnOpen; onCreate: OnCreate };

function mount(over: Partial<Props> = {}) {
	const props: Props = { rootUri: ROOT, active: true, onOpenTmux: vi.fn(), onCreate: vi.fn(), ...over };
	const result = render(SessionsPanel, { props: props as never });
	return { ...result, props, onOpen: props.onOpenTmux as ReturnType<typeof vi.fn>, onCreate: props.onCreate as ReturnType<typeof vi.fn> };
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

/** 止めてある tmux_list を全部答えさせる(答えた後の読みは止めない)。 */
async function release() {
	holdList = false;
	expect(heldLists.length, 'a tmux_list is waiting for its answer').toBeGreaterThan(0);
	while (heldLists.length > 0) heldLists.shift()!();
	await flush();
}

/** 止めてある tmux_list を 1 つだけ答えさせる(holdList はそのまま=次の読みも止まる)。 */
async function releaseOne() {
	const next = heldLists.shift();
	expect(next, 'a tmux_list is waiting for its answer').toBeDefined();
	next!();
	await flush();
}

/** ssh の root: 最初の読みが答えた後、t=5 s の刻みの読みを答えさせずに止める。 */
async function startHeldTimerRead(over: Partial<Props> = {}) {
	vi.useFakeTimers();
	const mounted = mount(over);
	await flush();
	expect(screen.getByTestId('tmux-row-$1'), 'the first read answered').toBeTruthy();
	const base = listCalls().length;
	holdList = true;
	await vi.advanceTimersByTimeAsync(INTERVAL);
	await flush();
	expect(listCalls(), 'the 5 s read has started and waits for its answer').toHaveLength(base + 1);
	return { ...mounted, base };
}

beforeEach(() => {
	listing = remoteListing();
	holdList = false;
	heldLists.length = 0;
	calls.length = 0;
	inFlight = 0;
	maxInFlight = 0;
	invoke.mockClear();
	dialog.mockReset();
	dialog.mockResolvedValue('Cancel');
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('前提: 間隔の定数(要件95・要件108 契約7)', () => {
	it('ssh の root は 5 秒・手元の root は 2 秒', () => {
		expect(TMUX_REMOTE_REFRESH_INTERVAL_MS).toBe(INTERVAL);
		expect(TMUX_REFRESH_INTERVAL_MS).toBe(LOCAL_INTERVAL);
	});
});

// ---------------------------------------------------------------------------
// (a) 1: 読みの途中に来た 5 秒の刻みは捨てる。終わった直後にすぐ次を始めない
// ---------------------------------------------------------------------------

describe('#1021 (a): ssh の root — 読みの途中に来た 5 秒の刻みは次の読みを予約しない', () => {
	it('読みが 5 秒より長くかかっても(途中に刻みが 2 回来ても)、終わった直後には読まず、次の刻みで 1 本読む', async () => {
		const { base } = await startHeldTimerRead();
		// t=10 s・t=15 s: 読みの途中に刻みが来る。
		await vi.advanceTimersByTimeAsync(INTERVAL * 2);
		await flush();
		// t=18 s: 読みが終わる(どの刻みとも重ならない所)。
		await vi.advanceTimersByTimeAsync(3000);
		await flush();
		expect(listCalls(), 'never a second read while one is on its way').toHaveLength(base + 1);
		await release();
		expect(listCalls(), 'no read right after the slow read answered (the ticks during it are dropped)').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(1500);
		await flush();
		expect(listCalls(), '1.5 s after it answered: still no read').toHaveLength(base + 1);
		// t=20 s: 次の刻み。
		await vi.advanceTimersByTimeAsync(500);
		await flush();
		expect(listCalls(), 'the next tick (t=20 s) reads once').toHaveLength(base + 2);
		await vi.advanceTimersByTimeAsync(INTERVAL - 1);
		await flush();
		expect(listCalls(), 'and no more until the tick after').toHaveLength(base + 2);
	});

	it('読みが毎回 8 秒かかり続けても、終わるたびにすぐ次を始めない(次の読みは刻みで来る)', async () => {
		const { base } = await startHeldTimerRead();
		let expected = base + 1;
		for (let round = 0; round < 3; round++) {
			await vi.advanceTimersByTimeAsync(8000);
			await flush();
			expect(listCalls(), `round ${round}: one read at a time`).toHaveLength(expected);
			await releaseOne();
			expect(listCalls(), `round ${round}: not right after it answered`).toHaveLength(expected);
			await vi.advanceTimersByTimeAsync(INTERVAL);
			await flush();
			expected += 1;
			expect(listCalls(), `round ${round}: the next read comes with a tick`).toHaveLength(expected);
		}
		await release();
	});
});

// ---------------------------------------------------------------------------
// (b) 2: 操作の直後の読みは、読みの途中なら終わった直後に 1 回(今のまま)
// ---------------------------------------------------------------------------

describe('#1021 (b): ssh の root — 読みの途中の操作は、終わった直後に 1 回だけ読む(今のまま)', () => {
	it('行を押して開いた(2 回押しても)→ 読みの途中は読まず、答えた直後に 1 回だけ読む', async () => {
		const { base, onOpen } = await startHeldTimerRead();
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await flush();
		await fireEvent.click(screen.getByTestId('tmux-row-$3'));
		await flush();
		expect(onOpen).toHaveBeenCalledTimes(2);
		expect(listCalls(), 'no read while one is on its way').toHaveLength(base + 1);
		await release();
		expect(listCalls(), 'one read right after it answered (5 s are not waited for)').toHaveLength(base + 2);
		await flush();
		expect(listCalls(), 'only one').toHaveLength(base + 2);
	});

	type Action = { label: string; run: (ctx: Awaited<ReturnType<typeof startHeldTimerRead>>) => Promise<void> };
	const ACTIONS: Action[] = [
		{
			label: '右クリックの Open',
			run: async () => {
				await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
				await flush();
				await fireEvent.click(menuItem('Open'));
				await flush();
			},
		},
		{
			label: '右クリックの Open and Detach Others',
			run: async () => {
				await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
				await flush();
				await fireEvent.click(menuItem('Open and Detach Others'));
				await flush();
			},
		},
		// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定。作るのはページの createSession になった)。
		// 前: 「+」→ 名前の入力欄 → Enter で部品が tmux_new_session { name: 'notes-3', launch: 'shell' } を送る。
		// 後: 「+」→ Terminal で onCreate('shell')(部品は tmux_new_session を送らない)→ ページが作った直後に refreshSessions() を呼ぶ。
		{
			label: '作る(+ → Terminal → onCreate・ページが作った直後に refreshSessions())',
			run: async ({ component, onCreate }) => {
				await fireEvent.click(screen.getByTestId('sessions-new'));
				await flush();
				const terminal = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((el) => el.textContent?.trim() === 'Terminal');
				expect(terminal, 'the + menu has Terminal').toBeDefined();
				await fireEvent.click(terminal!);
				await flush();
				expect(onCreate).toHaveBeenCalledWith('shell');
				expect(calls.filter((c) => c.cmd === 'tmux_new_session')).toHaveLength(0);
				(component as unknown as { refreshSessions: () => void }).refreshSessions();
				await flush();
			},
		},
		{
			label: 'End Session…(確認の答えが End Session)',
			run: async () => {
				dialog.mockResolvedValue(END_SESSION_BUTTON);
				await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
				await flush();
				await fireEvent.click(menuItem('End Session…'));
				await flush();
				expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'notes', remote: true });
			},
		},
		{
			label: 'tabAttached()(タブがそのマシンに attach した)',
			run: async ({ component }) => {
				(component as unknown as { tabAttached: () => void }).tabAttached();
				await flush();
			},
		},
		{
			label: 'パネルを隠して表に出し直す(active 偽 → 真)',
			run: async ({ rerender, props }) => {
				await rerender({ ...props, active: false } as never);
				await flush();
				await rerender({ ...props, active: true } as never);
				await flush();
			},
		},
	];

	for (const action of ACTIONS) {
		it(`${action.label} → 読みの途中は読まず、答えた直後に 1 回だけ読む`, async () => {
			const ctx = await startHeldTimerRead();
			await action.run(ctx);
			expect(listCalls(), 'no read while one is on its way').toHaveLength(ctx.base + 1);
			await release();
			expect(listCalls(), 'one read right after it answered').toHaveLength(ctx.base + 2);
			await flush();
			expect(listCalls(), 'only one').toHaveLength(ctx.base + 2);
		});
	}

	// #1004: ssh の root の窓に Show All は無い(チェックが DOM に無いことは TmuxPanel.issue1004.wiring.test.ts の A2)。
	// 手元の窓でオンにした控えが残っていても、読みの途中の操作で予約した「答えた直後の読み」は root の下だけを聞く。
	it('手元の控えが showAll: true でも、読みの途中に行を押した後・答えた直後の読みは showAll: false(#1004)', async () => {
		localStorage.setItem(TMUX_PANEL_STORAGE_KEY, JSON.stringify({ showAll: true }));
		const { base } = await startHeldTimerRead();
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await flush();
		await release();
		expect(listCalls()).toHaveLength(base + 2);
		expect(listCalls().at(-1)?.args).toEqual({ showAll: false });
		for (const c of listCalls()) expect(c.args, 'every read of the ssh root asks without Show all').toEqual({ showAll: false });
	});
});

// ---------------------------------------------------------------------------
// (c) 3: 印が立った後に active が偽になったら、終わっても読まない(印は消す)
// ---------------------------------------------------------------------------

describe('#1021 (c): ssh の root — 印が立った後にパネルを隠した・窓が前面でなくなった(active 偽)→ 答えても読まない', () => {
	type Mark = { label: string; run: (ctx: Awaited<ReturnType<typeof startHeldTimerRead>>) => Promise<void> };
	const MARKS: Mark[] = [
		{
			label: '行を押して開いた',
			run: async () => {
				await fireEvent.click(screen.getByTestId('tmux-row-$1'));
				await flush();
			},
		},
		{
			label: 'tabAttached()',
			run: async ({ component }) => {
				(component as unknown as { tabAttached: () => void }).tabAttached();
				await flush();
			},
		},
		{
			label: 'active 偽 → 真(表に出し直した)',
			run: async ({ rerender, props }) => {
				await rerender({ ...props, active: false } as never);
				await flush();
				await rerender({ ...props, active: true } as never);
				await flush();
			},
		},
	];

	for (const mark of MARKS) {
		it(`${mark.label} の後に active を偽にする → 答えても読まず、偽の間は刻みも読まない。真に戻したら 1 回だけ読む`, async () => {
			const ctx = await startHeldTimerRead();
			await mark.run(ctx);
			await ctx.rerender({ ...ctx.props, active: false } as never);
			await flush();
			expect(listCalls(), 'no read while one is on its way').toHaveLength(ctx.base + 1);
			await release();
			expect(listCalls(), 'the read asked for before hiding is not made after the running one answered').toHaveLength(ctx.base + 1);
			await vi.advanceTimersByTimeAsync(INTERVAL * 3);
			await flush();
			expect(listCalls(), 'no read while active is false').toHaveLength(ctx.base + 1);

			// 戻したらすぐ 1 回(消し忘れた印でもう 1 回読まない)。
			await ctx.rerender({ ...ctx.props, active: true } as never);
			await flush();
			expect(listCalls(), 'one read when active comes back').toHaveLength(ctx.base + 2);
			await flush();
			expect(listCalls(), 'only one (the old mark is gone)').toHaveLength(ctx.base + 2);
		});
	}
});

// ---------------------------------------------------------------------------
// (d) 4: 手元の root(要件95)は今のまま
// ---------------------------------------------------------------------------

describe('#1021 (d): 手元の root(要件95)は今のまま — 2 秒ごと・読みの途中でも刻みで読む', () => {
	it('2 秒ごとに読む(5 秒ではない)', async () => {
		vi.useFakeTimers();
		listing = localListing();
		mount({ rootUri: LOCAL_ROOT });
		await flush();
		const base = listCalls().length;
		expect(base).toBe(1);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls(), 'at 2 s').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls(), 'at 4 s').toHaveLength(base + 2);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL - 1);
		await flush();
		expect(listCalls()).toHaveLength(base + 2);
	});

	it('読みが答えない間も 2 秒の刻みごとに読み、答えた後に余分には読まない', async () => {
		vi.useFakeTimers();
		listing = localListing();
		mount({ rootUri: LOCAL_ROOT });
		await flush();
		const base = listCalls().length;
		holdList = true;
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls(), 'at 2 s').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls(), 'at 4 s: reads again although the 2 s read has not answered').toHaveLength(base + 2);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls(), 'at 6 s').toHaveLength(base + 3);
		await vi.advanceTimersByTimeAsync(500);
		await release();
		expect(listCalls(), 'no extra read right after they answered').toHaveLength(base + 3);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL - 500 - 1);
		await flush();
		expect(listCalls()).toHaveLength(base + 3);
		await vi.advanceTimersByTimeAsync(1);
		await flush();
		expect(listCalls(), 'at 8 s').toHaveLength(base + 4);
		expect(screen.getByTestId('tmux-row-$2')).toBeTruthy();
	});

	it('読みの途中に行を押しても、手元の root は呼び直しを待たせない(押した直後は読まない・次の 2 秒の刻みで読む)', async () => {
		vi.useFakeTimers();
		listing = localListing();
		const { onOpen } = mount({ rootUri: LOCAL_ROOT });
		await flush();
		const base = listCalls().length;
		holdList = true;
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls()).toHaveLength(base + 1);
		await fireEvent.click(screen.getByTestId('tmux-row-$2'));
		await flush();
		expect(onOpen.mock.calls[0]).toEqual(['product-vellis', false]);
		expect(listCalls(), 'opening on this Mac does not read at once').toHaveLength(base + 1);
		await release();
		expect(listCalls(), 'nor right after the read answered').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(LOCAL_INTERVAL);
		await flush();
		expect(listCalls(), 'the next 2 s tick reads').toHaveLength(base + 2);
	});
});

// ---------------------------------------------------------------------------
// (e) 4: ssh の root では 2 本の読みが同時に走らない
// ---------------------------------------------------------------------------

describe('#1021 (e): ssh の root — 2 本の tmux_list が同時に走らない', () => {
	it('遅い読み・刻み・操作(押す・tabAttached・表に出し直す)がどう重なっても、答えていない tmux_list は 1 本まで', async () => {
		const ctx = await startHeldTimerRead();
		const { component, rerender, props } = ctx;
		const tabAttached = () => (component as unknown as { tabAttached: () => void }).tabAttached();
		for (let round = 0; round < 3; round++) {
			await vi.advanceTimersByTimeAsync(INTERVAL * 2);
			await flush();
			await fireEvent.click(screen.getByTestId('tmux-row-$1'));
			await flush();
			tabAttached();
			await flush();
			await rerender({ ...props, active: false } as never);
			await flush();
			await rerender({ ...props, active: true } as never);
			await flush();
			expect(maxInFlight, `round ${round}: at most one tmux_list at a time`).toBe(1);
			// 1 本ずつ答える(holdList のまま=答えた直後の読みも止まる)。
			await releaseOne();
			expect(maxInFlight, `round ${round}: after an answer`).toBe(1);
		}
		await vi.advanceTimersByTimeAsync(INTERVAL * 3);
		await flush();
		expect(maxInFlight).toBe(1);
		await release();
		await vi.advanceTimersByTimeAsync(INTERVAL * 2);
		await flush();
		expect(maxInFlight, 'still one at a time after everything answered').toBe(1);
		expect(listCalls().length, 'the reads go on').toBeGreaterThan(ctx.base + 3);
	});
});
