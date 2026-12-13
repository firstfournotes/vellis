/**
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
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TmuxPanel from './TmuxPanel.svelte';
import { END_SESSION_BUTTON, TMUX_EMPTY_IN_FOLDER_MESSAGE, TMUX_EMPTY_MESSAGE, TMUX_PANEL_STORAGE_KEY, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text}`).toBeDefined();
	return item!;
};
const showAllBox = () => screen.queryByTestId('tmux-show-all') as HTMLInputElement | null;
const panelText = () => document.querySelector('.tmux-panel')?.textContent ?? document.body.textContent ?? '';
const stored = () => localStorage.getItem(TMUX_PANEL_STORAGE_KEY);

type OnOpen = (session: string, detachOthers: boolean, host?: string) => void;

function mount(props: Partial<{ rootUri: string | null; active: boolean; onOpen: OnOpen }> = {}) {
	const onOpen = props.onOpen ?? vi.fn();
	const result = render(TmuxPanel, { props: { rootUri: ROOT, active: true, onOpen, ...props } as never });
	return { ...result, onOpen: onOpen as ReturnType<typeof vi.fn> };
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

	it('5 秒ごとの取り直し・開いた直後・作った直後・End Session… の直後の取り直しも、すべて { showAll: false }', async () => {
		vi.useFakeTimers();
		storeShowAll(true);
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await flush();
		await vi.advanceTimersByTimeAsync(TMUX_REMOTE_REFRESH_INTERVAL_MS);
		await flush();
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await flush();
		await fireEvent.click(screen.getByTestId('tmux-new'));
		await flush();
		await fireEvent.keyDown(screen.getByTestId('tmux-name-input'), { key: 'Enter' });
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

	it('行が無いときは No tmux sessions in this folder.(控えが true でも No tmux sessions. にしない)', async () => {
		storeShowAll(true);
		listing = remoteListing({ rows: [] });
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-empty')).toBeTruthy());
		expect(screen.getByTestId('tmux-empty').textContent?.trim()).toBe(TMUX_EMPTY_IN_FOLDER_MESSAGE);
		expect(screen.getByTestId('tmux-empty').textContent?.trim()).not.toBe(TMUX_EMPTY_MESSAGE);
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
			expect(document.querySelector('.tmux-panel input[type="checkbox"]'), 'no checkbox in the panel').toBeNull();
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
	for (const before of [JSON.stringify({ showAll: true }), JSON.stringify({ showAll: false }), null]) {
		it(`控えが ${before ?? '無い'}: ssh の窓で読む・開く・作る・終わらせる の後も控えはそのまま`, async () => {
			if (before !== null) localStorage.setItem(TMUX_PANEL_STORAGE_KEY, before);
			dialog.mockResolvedValue(END_SESSION_BUTTON);
			mount();
			await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
			await fireEvent.click(screen.getByTestId('tmux-row-$1'));
			await fireEvent.click(screen.getByTestId('tmux-new'));
			const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
			await fireEvent.keyDown(input, { key: 'Enter' });
			await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', expect.anything()));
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
			const { rerender } = mount({ rootUri: LOCAL_ROOT, onOpen });
			await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
			expect(showAllBox(), 'this Mac’s window shows the checkbox').not.toBeNull();
			expect(showAllBox()!.checked).toBe(on);
			expect(listCalls().at(-1)?.args).toEqual({ showAll: on });

			listing = remoteListing();
			let mark = listCalls().length;
			await rerender({ rootUri: ROOT, active: true, onOpen });
			await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
			expect(listCalls().length, 'the ssh root is read').toBeGreaterThan(mark);
			for (const c of listCalls().slice(mark)) expect(c.args, 'the ssh root asks without Show all').toEqual({ showAll: false });
			expect(showAllBox(), 'no checkbox in the ssh root’s window').toBeNull();
			expect(stored(), 'the ssh root leaves the store as it was').toBe(JSON.stringify({ showAll: on }));

			listing = localListing();
			mark = listCalls().length;
			await rerender({ rootUri: LOCAL_ROOT, active: true, onOpen });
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
		const { rerender } = mount({ rootUri: LOCAL_ROOT, onOpen });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$2')).toBeTruthy());
		listing = remoteListing();
		await rerender({ rootUri: ROOT, active: true, onOpen });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		listing = localListing();
		await rerender({ rootUri: LOCAL_ROOT, active: true, onOpen });
		await waitFor(() => expect(showAllBox()).not.toBeNull());

		await fireEvent.click(showAllBox()!);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: false }));
		expect(stored()).toBe(JSON.stringify({ showAll: false }));
		await fireEvent.click(showAllBox()!);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: true }));
		expect(stored()).toBe(JSON.stringify({ showAll: true }));
	});
});
