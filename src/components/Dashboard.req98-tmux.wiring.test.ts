/**
 * 要件98 ステージ1 の受け入れテスト — Dashboard の tmux の区画の配線(docs/requirements/req-98.md 契約1・2・6・7・8・9 /
 * AC-98-3・AC-98-4・AC-98-5。component プロジェクト・`Dashboard.svelte` を JSDOM にマウントする。準備は `Dashboard.wiring.test.ts` の写し)。
 *
 * 組の作り方(ルートへの寄せ方・並び・1 行の中身)は Rust(`src-tauri/tests/acceptance_req98.rs`)、知っているルートの一覧と定数は
 * `src/lib/dashboard-tmux.req98.acceptance.test.ts`、ページの配線は `src/lib/dashboard-tmux.page-wiring.acceptance.test.ts`。
 *
 * **実装の前に赤になる理由**: Dashboard に tmux の区画(`section.dashboard-tmux`)が無く、`tmux_list` を呼ばない・`onOpenTmux` と
 * `tmuxActive` の prop が無い。`$lib/dashboard-tmux` も無い。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-10)
 * - props(足すもの。どちらも省略できる=既存のテストと呼び出しを変えない):
 *   - `tmuxActive?: boolean`(省略時 false): true の間だけ `TMUX_REFRESH_INTERVAL_MS` ごとに取り直す。false になったら止める・
 *     unmount で止める(契約6。ページは窓が前面かを渡す。Dashboard が隠れているときは部品ごと無い)
 *   - `onOpenTmux?: (session: string, detachOthers: boolean) => void`: 行を押して root を開いた後(`onOpened` の後)に 1 回
 * - 一覧: 履歴(`list_history`)を読み終えたら `invoke('tmux_list', { showAll: true, roots })` を 1 回(roots = `dashboardTmuxRoots(
 *   bookmarks.list, 履歴)`)。引数のキーはこの 2 つだけ。答えの `groups`(Rust の `TmuxRootGroup[]`= `{ root, name, path, rows }`)を
 *   並びのまま描く。`remote` は見ない(Dashboard は This Mac の一覧)。`available: false` → `TMUX_NOT_INSTALLED_MESSAGE`・組が 0 →
 *   `TMUX_EMPTY_MESSAGE`(区画は消さない)。答えが null・失敗のときは壊れず、区画にフォーカスの止まり先を作らない
 * - DOM:
 *   - 区画 `section.dashboard-tmux` を `section.dashboard-recent-folders` の後・`section.dashboard-recently-modified` の前に置く
 *   - 見出し `h2.section-header`(テキスト `DASHBOARD_TMUX_HEADING`=`tmux`。CSS の大文字で `TMUX`)
 *   - この Mac の見出し(テキストがちょうど `This Mac` の要素)を組の前に
 *   - 組 `.tmux-group`(1 つの組に 1 つ)。中に見出しのボタン `button.tmux-group-heading`(`title` = 組の root の URI・テキストに
 *     `name` と `path`)と、行 `button.tmux-session-row`(`data-session` = セッション名・テキストに名前・題(null なら出さない)・
 *     フォルダ・最後の動き・開いている所の記号と語=`openedBadge`)
 * - 押したとき(契約7):
 *   - 行: `invoke('tmux_reveal', { session })` → true なら何もしない(set_root・onOpened・onOpenTmux なし)。false か失敗なら
 *     Recent Folders の行と同じ道(`planDashboardOpen({ kind: 'folder', uri: 組の root }, currentRoot)` → 替わるなら
 *     `set_root({ uri })` → `onOpened(root, null)`)を通った後に `onOpenTmux(session, false)`。`set_root` が失敗したら
 *     onOpened も onOpenTmux も呼ばず、Recent Folders と同じ `[role="alert"]` の `Could not open the folder: <理由>`
 *   - 組の見出し: Recent Folders の行と同じく root を開くだけ(tmux_reveal・onOpenTmux なし)
 * - 右クリック(契約8): 行に `[role="menuitem"]` が `Open`・`Open and Detach Others`・`End Session…` の 3 つ(この順)。
 *   Open=行を押すのと同じ・Open and Detach Others=同じ道で `onOpenTmux(session, true)`・End Session…=`message(endSessionMessage(name),
 *   { title: END_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } })` の答えが
 *   `End Session` のときだけ `invoke('tmux_kill_session', { session })` → 一覧を取り直す(要件95 の TmuxPanel と同じ)
 * - キーボード(契約9=要件83 契約13 に区画を 1 つ足す): 行の roving tabindex(行があれば区画の中の `tabindex="0"` は 1 つ・組の見出しは
 *   `tabindex="-1"`)。Tab の順= Recent Folders → tmux → Recently Modified。↑ / ↓ で行(組をまたぐ・端で止まる)・Return で開く
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 最初の `tmux_list` は履歴を読み終えてから 1 回(Bookmarks・Recent Folders を知らないまま組を描くと、すぐ組み替わってちらつく=
 *   試用での確認項目 5)。この試験の準備では Bookmarks はマウントの前に読み終えている
 * - 矢印で動くのは行だけ(契約9 の「矢印で行」)。組の見出しはマウスで押す(`tabindex="-1"`)。見出しの root は Bookmarks・Recent
 *   Folders からも開ける
 * - `tmux_reveal` の失敗は false と同じに扱う(ページの `openTmuxTab` と同じ。押して何も起きないよりよい)
 * - 右クリックのメニューの描き方(Dashboard の ContextMenu のストアか、TmuxPanel のような部品の中の `role="menu"`)は縛らない。
 *   `[role="menuitem"]` のテキストで探す
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick, type ComponentProps } from 'svelte';

const messageMock = vi.fn(async (_message: string, _options?: Record<string, unknown>): Promise<unknown> => 'Cancel');

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: (...args: unknown[]) => messageMock(...(args as [string, Record<string, unknown>?])),
}));

import { invoke } from '$lib/ipc';
import { listen } from '$lib/events';
import type { Bookmark } from '$lib/bookmarks';
import { openFolderFailedMessage } from '$lib/root-picker';
import {
	END_SESSION_BUTTON,
	END_SESSION_CANCEL,
	END_SESSION_TITLE,
	TMUX_EMPTY_MESSAGE,
	TMUX_NOT_INSTALLED_MESSAGE,
	TMUX_REFRESH_INTERVAL_MS,
	endSessionMessage,
	openedBadge,
} from '$lib/tmux-panel';
import { DASHBOARD_TMUX_HEADING, THIS_MAC_LABEL } from '$lib/dashboard-tmux';
import Dashboard from './Dashboard.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';
import { windowState } from '../stores/window-state.svelte';

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

type Handler = (e: { payload: unknown }) => void;
const handlers: Record<string, Handler[]> = {};
/** ストアの `bookmarks_changed` の購読(最初の init で控えて毎回戻す=Dashboard.wiring.test.ts と同じ)。 */
let storeHandlers: Handler[] | null = null;

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const AURORA = 'file:///Users/x/aurora';
const BETA = 'file:///Users/x/beta';
const SCRATCH = 'file:///Users/x/scratch';
const SSH_FOLDER = 'ssh://alice@host:22/srv/notes';
const PLAN = 'file:///Users/x/aurora/plan.md';
const HISTORY: string[] = [AURORA, SSH_FOLDER, BETA];
const BOOKMARKS: Bookmark[] = [
	{ uri: AURORA, kind: 'folder' },
	{ uri: PLAN, kind: 'file' },
	{ uri: SSH_FOLDER, kind: 'folder' },
];
/** 知っているルート(Bookmarks のフォルダ → 履歴・file:// だけ・重複なし)。 */
const KNOWN_ROOTS = [AURORA, BETA];

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Group = { root: string; name: string; path: string; rows: Row[] };
type Listing = { available: boolean; remote: boolean; defaultName: string; rows: Row[]; groups?: Group[] };

const VELLIS: Row = { id: '$4', name: 'vellis', title: '✳ agent-manager', folder: '.', opened: 'elsewhere', activity: 1000, age: '3 min ago' };
const COO2: Row = { id: '$7', name: 'coo:2', title: null, folder: 'docs/design', opened: 'none', activity: 900, age: '1 h ago' };
const MINE: Row = { id: '$9', name: 'mine', title: 'zsh', folder: '.', opened: 'here', activity: 800, age: 'just now' };
const GROUPS: Group[] = [
	{ root: AURORA, name: 'aurora', path: '~/aurora', rows: [VELLIS, COO2] },
	{ root: SCRATCH, name: 'scratch', path: '~/scratch', rows: [MINE] },
];

const listing = (groups: Group[] | undefined, extra: Partial<Listing> = {}): Listing => ({
	available: true,
	remote: false,
	defaultName: 'x',
	rows: [],
	...(groups === undefined ? {} : { groups }),
	...extra,
});

type RootPayload = { root_uri: string; entries: unknown[]; document_retained: boolean };

/** 各テストが差し替える応答。 */
let history: string[] = [];
let tmuxListResponse: (() => unknown) | Error = () => listing(GROUPS);
let revealResponse: boolean | Error = false;
let setRootResponse: ((uri: string) => RootPayload) | Error = (uri) => ({ root_uri: uri, entries: [], document_retained: false });

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'tmux_list': {
				if (tmuxListResponse instanceof Error) throw tmuxListResponse;
				return JSON.parse(JSON.stringify(tmuxListResponse() ?? null));
			}
			case 'tmux_reveal': {
				if (revealResponse instanceof Error) throw revealResponse;
				return revealResponse;
			}
			case 'tmux_kill_session':
				return null;
			case 'set_root': {
				if (setRootResponse instanceof Error) throw setRootResponse;
				return setRootResponse(String(args?.uri));
			}
			case 'list_history':
				return history;
			case 'list_bookmarks':
				return BOOKMARKS;
			case 'list_missing_paths':
				return [];
			case 'scan_recently_modified':
				return { generation: Number(args?.generation), files: [], folders: 2, truncated: false };
			default:
				return null;
		}
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const argsOf = (cmd: string) => callsOf(cmd).map((c) => c[1] as Record<string, unknown> | undefined);
const commandSequence = (...names: string[]) => invokeMock.mock.calls.map((c) => c[0]).filter((n) => names.includes(n));

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
	await tick();
}

/** 偽の時計のときの settle(setTimeout を進める)。 */
async function settleFake() {
	for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0);
	await tick();
}

function emit(event: string, payload: unknown) {
	const hs = handlers[event] ?? [];
	expect(hs.length, `someone subscribed to ${event}`).toBeGreaterThan(0);
	for (const h of hs) h({ payload });
}

type DashboardProps = ComponentProps<typeof Dashboard>;

function makeProps(extra: Record<string, unknown> = {}) {
	const onOpened = vi.fn((_root: RootPayload | null, _doc: unknown) => {});
	const onOpenTmux = vi.fn((_session: string, _detachOthers: boolean) => {});
	const props = {
		error: null,
		currentRoot: null,
		onOpened,
		onClose: vi.fn(),
		onPickFolder: vi.fn(),
		onOpenTmux,
		...extra,
	};
	return { props, onOpened, onOpenTmux };
}

/** 実の時計でマウントして落ち着くまで待つ。 */
async function mountDashboard(extra: Record<string, unknown> = {}) {
	const { props, onOpened, onOpenTmux } = makeProps(extra);
	const result = render(Dashboard, { props: props as unknown as DashboardProps });
	await settle();
	await settle();
	return { ...result, props, onOpened, onOpenTmux };
}

const tmuxSection = () => document.querySelector<HTMLElement>('section.dashboard-tmux');
const section = (name: string) => document.querySelector<HTMLElement>(`section.dashboard-${name}`);
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const groupEls = () => [...(tmuxSection()?.querySelectorAll<HTMLElement>('.tmux-group') ?? [])];
const headingOf = (root: string) => {
	const found = [...(tmuxSection()?.querySelectorAll<HTMLButtonElement>('button.tmux-group-heading') ?? [])].filter((b) => b.title === root);
	expect(found, `exactly one group heading with title === ${root}`).toHaveLength(1);
	return found[0]!;
};
const sessionRows = () => [...(tmuxSection()?.querySelectorAll<HTMLButtonElement>('button.tmux-session-row') ?? [])];
const rowOf = (name: string) => {
	const found = sessionRows().filter((r) => r.dataset.session === name);
	expect(found, `exactly one tmux row with data-session === ${name}`).toHaveLength(1);
	return found[0]!;
};
const recentRows = () => [...document.querySelectorAll<HTMLButtonElement>('.recent-folder')];
const active = () => document.activeElement as HTMLElement | null;
const listCalls = () => callsOf('tmux_list');
const menuLabels = () => screen.queryAllByRole('menuitem').map((b) => b.textContent?.trim() ?? '');
const menuItem = (name: string) => {
	const item = screen.queryAllByRole('menuitem').find((b) => b.textContent?.trim() === name);
	expect(item, `menu item ${name} (found: ${menuLabels().join(', ')})`).toBeDefined();
	return item as HTMLElement;
};

async function rightClick(target: Element) {
	await fireEvent.contextMenu(target, { clientX: 20, clientY: 20 });
	await tick();
	await settle();
}

beforeEach(async () => {
	for (const k of Object.keys(handlers)) delete handlers[k];
	listenMock.mockImplementation(async (event, handler) => {
		(handlers[event] ??= []).push(handler as Handler);
		return () => {};
	});
	history = [...HISTORY];
	tmuxListResponse = () => listing(GROUPS);
	revealResponse = false;
	setRootResponse = (uri) => ({ root_uri: uri, entries: [], document_retained: false });
	installInvoke();
	messageMock.mockReset();
	messageMock.mockResolvedValue('Cancel');
	vi.stubGlobal('alert', vi.fn());
	windowState.version = '1.2.3';
	await bookmarks.init();
	storeHandlers ??= [...(handlers['bookmarks_changed'] ?? [])];
	handlers['bookmarks_changed'] = [...storeHandlers];
	emit('bookmarks_changed', BOOKMARKS);
	await tick();
	invokeMock.mockClear();
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-98-3 区画の位置・見出し・組・1 行(契約1・2・4・5)
// ---------------------------------------------------------------------------

describe('AC-98-3: 区画 tmux が Recent Folders と Recently Modified の間に出る', () => {
	it('DOM の順は Recent Folders → tmux → Recently Modified', async () => {
		await mountDashboard();
		const tmux = tmuxSection();
		expect(tmux, 'section.dashboard-tmux').not.toBeNull();
		const recent = section('recent-folders')!;
		const modified = section('recently-modified')!;
		expect(recent.compareDocumentPosition(tmux!) & Node.DOCUMENT_POSITION_FOLLOWING, 'tmux comes after Recent Folders').toBeTruthy();
		expect(tmux!.compareDocumentPosition(modified) & Node.DOCUMENT_POSITION_FOLLOWING, 'Recently Modified comes after tmux').toBeTruthy();
	});

	it('見出しは h2.section-header の tmux(ほかの区画と同じ CSS の大文字で TMUX)・その下に This Mac', async () => {
		await mountDashboard();
		const header = tmuxSection()!.querySelector('h2.section-header');
		expect(header, 'the section has the same header element as the others').not.toBeNull();
		// 見出しの後ろに補足(.sub)が付いてもよい。文字は tmux で、大文字は CSS(.section-header の text-transform)に任せる。
		expect(textOf(header).startsWith(DASHBOARD_TMUX_HEADING), textOf(header)).toBe(true);
		expect(textOf(header).split(' ')[0]!.toUpperCase()).toBe('TMUX');
		const thisMac = [...tmuxSection()!.querySelectorAll<HTMLElement>('*')].find((el) => textOf(el) === THIS_MAC_LABEL);
		expect(thisMac, 'an element reading exactly This Mac').toBeDefined();
		const firstGroup = groupEls()[0];
		expect(firstGroup).toBeDefined();
		expect(thisMac!.compareDocumentPosition(firstGroup!) & Node.DOCUMENT_POSITION_FOLLOWING, 'This Mac heads the groups').toBeTruthy();
	});

	it('mount で tmux_list を { showAll: true, roots: 知っているルート } で 1 回呼ぶ(引数のキーはこの 2 つだけ)', async () => {
		await mountDashboard();
		expect(listCalls()).toHaveLength(1);
		const args = argsOf('tmux_list')[0]!;
		expect(Object.keys(args).sort()).toEqual(['roots', 'showAll']);
		expect(args).toEqual({ showAll: true, roots: KNOWN_ROOTS });
		expect(commandSequence('list_history', 'tmux_list'), 'the roots include Recent Folders: the history is read first').toEqual([
			'list_history',
			'tmux_list',
		]);
	});

	it('組は答えの並びのまま 1 つずつ。見出しは root の URI(title)・名前・~ からのパス、中の行は組の行', async () => {
		await mountDashboard();
		const groups = groupEls();
		expect(groups).toHaveLength(2);
		expect(groups.map((g) => g.querySelector<HTMLButtonElement>('button.tmux-group-heading')?.title)).toEqual([AURORA, SCRATCH]);
		expect(
			groups.map((g) => [...g.querySelectorAll<HTMLButtonElement>('button.tmux-session-row')].map((r) => r.dataset.session))
		).toEqual([['vellis', 'coo:2'], ['mine']]);
		const aurora = textOf(headingOf(AURORA));
		expect(aurora).toContain('aurora');
		expect(aurora).toContain('~/aurora');
		expect(textOf(headingOf(SCRATCH))).toContain('~/scratch');
	});

	it('1 行の中身: 名前・題・組の root からのフォルダ・最後の動き・開いている所の記号と語(要件95 と同じ)', async () => {
		await mountDashboard();
		const vellis = textOf(rowOf('vellis'));
		expect(vellis).toContain('vellis');
		expect(vellis).toContain('✳ agent-manager');
		expect(vellis).toContain('3 min ago');
		expect(vellis).toContain(openedBadge('elsewhere')!.symbol);
		expect(vellis).toContain(openedBadge('elsewhere')!.text);
		const coo = textOf(rowOf('coo:2'));
		expect(coo).toContain('coo:2');
		expect(coo).toContain('docs/design');
		expect(coo).toContain('1 h ago');
		expect(coo).not.toContain('null');
		expect(coo).not.toContain('elsewhere');
		const mine = textOf(rowOf('mine'));
		expect(mine).toContain(openedBadge('here')!.symbol);
		expect(mine).toContain(openedBadge('here')!.text);
		expect(mine).toContain('just now');
	});

	it('remote は見ない(ssh の root の窓の Dashboard でもこの Mac の一覧を出す)', async () => {
		tmuxListResponse = () => listing(GROUPS, { remote: true });
		await mountDashboard();
		expect(sessionRows().map((r) => r.dataset.session)).toEqual(['vellis', 'coo:2', 'mine']);
	});
});

describe('AC-98-3・契約2: tmux が無い・セッションが無いときの 1 行(区画は消さない)', () => {
	it('available: false → tmux is not installed.', async () => {
		tmuxListResponse = () => listing(undefined, { available: false });
		await mountDashboard();
		expect(tmuxSection(), 'the section stays').not.toBeNull();
		expect(textOf(tmuxSection())).toContain(TMUX_NOT_INSTALLED_MESSAGE);
		expect(sessionRows()).toHaveLength(0);
	});

	it('組が 0 → No tmux sessions.', async () => {
		tmuxListResponse = () => listing([]);
		await mountDashboard();
		expect(tmuxSection()).not.toBeNull();
		expect(textOf(tmuxSection())).toContain(TMUX_EMPTY_MESSAGE);
		expect(textOf(tmuxSection())).not.toContain(TMUX_NOT_INSTALLED_MESSAGE);
		expect(sessionRows()).toHaveLength(0);
	});

	it('答えが null(知らない command のモック)でも壊れず、区画にフォーカスの止まり先を作らない', async () => {
		tmuxListResponse = () => null;
		await mountDashboard();
		expect(tmuxSection()).not.toBeNull();
		expect(sessionRows()).toHaveLength(0);
		expect(tmuxSection()!.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
		expect(document.querySelectorAll('section.dashboard-bookmarks .bookmark-tile').length).toBeGreaterThan(0);
	});

	it('tmux_list が失敗しても壊れず、区画にフォーカスの止まり先を作らない', async () => {
		tmuxListResponse = new Error('tmux: server exited unexpectedly');
		await mountDashboard();
		expect(tmuxSection()).not.toBeNull();
		expect(sessionRows()).toHaveLength(0);
		expect(tmuxSection()!.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-98-4 押したとき(契約7)
// ---------------------------------------------------------------------------

describe('AC-98-4: 行を押す=開いていればそのタブ、無ければ root を替えてから tmux のタブ', () => {
	it('tmux_reveal が true(どこかのタブで開いている)→ root を替えず、onOpened も onOpenTmux も呼ばない', async () => {
		revealResponse = true;
		const { onOpened, onOpenTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(rowOf('vellis'));
		await settle();
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'vellis' }]);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('false → tmux_reveal → set_root(組の root)→ onOpened(root, null)→ onOpenTmux(名前, false) の順', async () => {
		const { onOpened, onOpenTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(rowOf('vellis'));
		await settle();
		expect(commandSequence('tmux_reveal', 'set_root')).toEqual(['tmux_reveal', 'set_root']);
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'vellis' }]);
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]![0]).toEqual({ root_uri: AURORA, entries: [], document_retained: false });
		expect(onOpened.mock.calls[0]![1]).toBeNull();
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('vellis', false);
		expect(onOpened.mock.invocationCallOrder[0]!).toBeLessThan(onOpenTmux.mock.invocationCallOrder[0]!);
		expect(callsOf('tmux_open'), 'the page attaches (openTmuxTab), not the Dashboard').toHaveLength(0);
	});

	it('どこにも当たらなかった組(作業フォルダそのものが root)も同じ道', async () => {
		const { onOpened, onOpenTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(rowOf('mine'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: SCRATCH }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('mine', false);
	});

	it('組の root が今の root と同じ(末尾の / の違いも同じ)なら set_root を呼ばず onOpened(null, null) → onOpenTmux', async () => {
		for (const currentRoot of [AURORA, `${AURORA}/`]) {
			const { onOpened, onOpenTmux, unmount } = await mountDashboard({ currentRoot });
			invokeMock.mockClear();
			await fireEvent.click(rowOf('coo:2'));
			await settle();
			expect(callsOf('set_root'), currentRoot).toHaveLength(0);
			expect(onOpened).toHaveBeenCalledWith(null, null);
			expect(onOpenTmux).toHaveBeenCalledWith('coo:2', false);
			expect(onOpened.mock.invocationCallOrder[0]!).toBeLessThan(onOpenTmux.mock.invocationCallOrder[0]!);
			unmount();
		}
	});

	it('set_root が失敗 → onOpened も onOpenTmux も呼ばず、Recent Folders と同じ 1 行の知らせ', async () => {
		const err = new Error('No such file or directory (os error 2)');
		setRootResponse = err;
		const { onOpened, onOpenTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(rowOf('vellis'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenTmux).not.toHaveBeenCalled();
		const note = document.querySelector('[role="alert"]');
		expect(note).not.toBeNull();
		expect(textOf(note)).toBe(openFolderFailedMessage(err));
	});

	it('tmux_reveal が失敗 → 開いていないものとして同じ道を通る', async () => {
		revealResponse = new Error('tmux did not answer');
		const { onOpened, onOpenTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(rowOf('vellis'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('vellis', false);
	});

	it('組の見出しを押す → その root を開くだけ(tmux_reveal・onOpenTmux なし)', async () => {
		const { onOpened, onOpenTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(headingOf(SCRATCH));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: SCRATCH }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]![0]).toEqual({ root_uri: SCRATCH, entries: [], document_retained: false });
		expect(callsOf('tmux_reveal')).toHaveLength(0);
		expect(onOpenTmux).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 契約8 右クリック(AC-98-4 の配線の続き)
// ---------------------------------------------------------------------------

describe('契約8: 行の右クリック= Open・Open and Detach Others・End Session…(要件95 と同じ)', () => {
	it('3 項目がこの順', async () => {
		await mountDashboard();
		await rightClick(rowOf('coo:2'));
		expect(menuLabels()).toEqual(['Open', 'Open and Detach Others', 'End Session…']);
	});

	it('Open は行を押すのと同じ(detachOthers=false)', async () => {
		const { onOpenTmux } = await mountDashboard();
		await rightClick(rowOf('coo:2'));
		invokeMock.mockClear();
		await fireEvent.click(menuItem('Open'));
		await settle();
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'coo:2' }]);
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpenTmux).toHaveBeenCalledWith('coo:2', false);
	});

	it('Open and Detach Others は同じ道で onOpenTmux(名前, true)', async () => {
		const { onOpened, onOpenTmux } = await mountDashboard();
		await rightClick(rowOf('coo:2'));
		invokeMock.mockClear();
		await fireEvent.click(menuItem('Open and Detach Others'));
		await settle();
		expect(commandSequence('tmux_reveal', 'set_root')).toEqual(['tmux_reveal', 'set_root']);
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('coo:2', true);
		expect(onOpened.mock.invocationCallOrder[0]!).toBeLessThan(onOpenTmux.mock.invocationCallOrder[0]!);
	});

	it('End Session… は確認の答えが End Session のときだけ tmux_kill_session(名前)→ 取り直す。開かない', async () => {
		messageMock.mockResolvedValue(END_SESSION_BUTTON);
		const { onOpened, onOpenTmux } = await mountDashboard();
		await rightClick(rowOf('coo:2'));
		invokeMock.mockClear();
		await fireEvent.click(menuItem('End Session…'));
		await settle();
		expect(messageMock).toHaveBeenCalledTimes(1);
		expect(messageMock.mock.calls[0]![0]).toBe(endSessionMessage('coo:2'));
		expect(messageMock.mock.calls[0]![1]).toEqual(
			expect.objectContaining({ title: END_SESSION_TITLE, buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } })
		);
		expect(argsOf('tmux_kill_session')).toEqual([{ session: 'coo:2' }]);
		expect(commandSequence('tmux_kill_session', 'tmux_list')).toEqual(['tmux_kill_session', 'tmux_list']);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(callsOf('tmux_reveal')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('End Session… で Cancel → 終わらせない', async () => {
		messageMock.mockResolvedValue(END_SESSION_CANCEL);
		await mountDashboard();
		await rightClick(rowOf('coo:2'));
		invokeMock.mockClear();
		await fireEvent.click(menuItem('End Session…'));
		await settle();
		expect(messageMock).toHaveBeenCalledTimes(1);
		expect(callsOf('tmux_kill_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約9 キーボード(要件83 契約13 に区画を 1 つ足す)
// ---------------------------------------------------------------------------

describe('契約9: Tab で区画・矢印で行・Return で開く', () => {
	it('行があれば区画の止まり先は 1 つ(行)・組の見出しは止まり先にしない', async () => {
		await mountDashboard();
		expect(sessionRows()).toHaveLength(3);
		expect(sessionRows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
		expect(tmuxSection()!.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
		for (const root of [AURORA, SCRATCH]) expect(headingOf(root).getAttribute('tabindex')).toBe('-1');
	});

	it('Tab の順: Recent Folders の行 → tmux の行 → Recently Modified(Rescan)。逆向きも同じ', async () => {
		await mountDashboard();
		const user = userEvent.setup();
		const recentStop = recentRows().find((r) => r.tabIndex === 0);
		expect(recentStop).toBeDefined();
		recentStop!.focus();
		await user.tab();
		expect(active()?.classList.contains('tmux-session-row'), `Tab lands on a tmux row (got ${active()?.outerHTML.slice(0, 80)})`).toBe(true);
		expect(active()?.dataset.session).toBe('vellis');
		await user.tab();
		expect(active()?.getAttribute('aria-label')).toBe('Rescan');
		await user.tab({ shift: true });
		expect(active()?.dataset.session).toBe('vellis');
		await user.tab({ shift: true });
		expect(active()).toBe(recentStop);
	});

	it('↓ / ↑ で行を動く(組をまたぐ・端で止まる)。動いた行が区画の止まり先になる', async () => {
		await mountDashboard();
		rowOf('vellis').focus();
		await fireEvent.keyDown(active()!, { key: 'ArrowDown' });
		await tick();
		expect(active()?.dataset.session).toBe('coo:2');
		await fireEvent.keyDown(active()!, { key: 'ArrowDown' });
		await tick();
		expect(active()?.dataset.session, 'into the next group').toBe('mine');
		expect(sessionRows().filter((r) => r.tabIndex === 0).map((r) => r.dataset.session)).toEqual(['mine']);
		await fireEvent.keyDown(active()!, { key: 'ArrowDown' });
		await tick();
		expect(active()?.dataset.session, 'the end stops').toBe('mine');
		await fireEvent.keyDown(active()!, { key: 'ArrowUp' });
		await tick();
		expect(active()?.dataset.session).toBe('coo:2');
	});

	it('Return で開く(押すのと同じ)', async () => {
		const { onOpenTmux } = await mountDashboard();
		const user = userEvent.setup();
		rowOf('mine').focus();
		invokeMock.mockClear();
		await user.keyboard('{Enter}');
		await settle();
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'mine' }]);
		expect(argsOf('set_root')).toEqual([{ uri: SCRATCH }]);
		expect(onOpenTmux).toHaveBeenCalledWith('mine', false);
	});
});

// ---------------------------------------------------------------------------
// AC-98-5 取り直し(契約6)
// ---------------------------------------------------------------------------

describe('AC-98-5: tmuxActive の間だけ TMUX_REFRESH_INTERVAL_MS ごとに取り直す', () => {
	it('tmuxActive を渡さない(既定 false)→ mount の 1 回だけ', async () => {
		vi.useFakeTimers();
		const { props } = makeProps();
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(listCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls()).toHaveLength(1);
	});

	it('true の間は 2 秒ごと・false にすると止まる・true に戻すとまた取り直す', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(listCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls()).toHaveLength(3);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS - 1);
		expect(listCalls()).toHaveLength(3);
		for (const args of argsOf('tmux_list')) expect(args).toEqual({ showAll: true, roots: KNOWN_ROOTS });

		await rerender({ ...props, tmuxActive: false } as unknown as DashboardProps);
		await settleFake();
		const stopped = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		expect(listCalls(), 'not polled while the window is in the background').toHaveLength(stopped);

		await rerender({ ...props, tmuxActive: true } as unknown as DashboardProps);
		await settleFake();
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls().length).toBeGreaterThan(stopped);
	});

	it('取り直しで行が描き直されても、フォーカスしていた行はそのまま', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		rowOf('coo:2').focus();
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await settleFake();
		expect(listCalls().length).toBeGreaterThanOrEqual(2);
		expect(active()?.dataset.session).toBe('coo:2');
	});

	it('unmount(Dashboard が隠れる)で止まる', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { unmount } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls().length, 'polling had started').toBeGreaterThanOrEqual(2);
		unmount();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls()).toHaveLength(before);
	});
});

// ===========================================================================
// 仕上げのレビュー(コミット d68d12f9)の指摘に対応する追加の試験(test-writer 2026-12-10)
//
// ## 配線に求める契約(追加。implementer はこれに従う)
// - 指摘5(契約7 の 1「この Vellis のどこかのタブで既に開いていればそのタブを表にする」= root は替えない):
//   省略できる prop `onRevealLocalTmux?: (session: string) => boolean` を足す。行を押したとき(Open・Open and Detach Others・
//   Return も同じ)`tmux_reveal` より前にこれを呼び、true なら `tmux_reveal`・`set_root`・`onOpened`・`onOpenTmux` を呼ばない
//   (ページが Dashboard を閉じてこの窓のそのタブを表にした)。false・省略なら今までの道。組の見出しでは呼ばない
// - 指摘2: `tmux_reveal` を待つ間に部品が外れたら(unmount)、その後 `set_root`・`onOpened`・`onOpenTmux` を呼ばない。
//   (確かめるのは tmux_reveal の待ちの後だけ。openTarget の後は onOpened が Dashboard を閉じるので、そこで止めてはいけない)
// - 指摘1(要件95 の TmuxPanel と同じ): `tmuxActive` が false → true に変わったら、時計を待たずにすぐ 1 回取り直す。mount の
//   時点で true なら mount の 1 回だけ(2 回呼ばない)
// - 指摘6(b): 前の `tmux_list` が終わる前に次の取り直しを始めない(重ねない)
// - 指摘3: `tmux_list` が失敗(例外)したら、区画に 1 行の英語(TmuxPanel と同じ=例外の `message`、文字列ならそのまま。
//   `role="status"` の要素)。前の一覧は残す。次に読めたら消す。答えが null は失敗ではない(1 行を出さない)。
//   フォーカスの止まり先は作らない
// ===========================================================================

type InvokeArgs = Record<string, unknown> | undefined;

/** 今の invoke のモック(beforeEach の installInvoke)の前に、一部の command の答えを差し込む。undefined を返すと元の答え。 */
function overrideInvoke(override: (cmd: string, args: InvokeArgs) => Promise<unknown> | undefined) {
	const base = invokeMock.getMockImplementation() as unknown as (cmd: string, args?: InvokeArgs) => Promise<unknown>;
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		const answer = override(cmd, args);
		return answer === undefined ? base(cmd, args) : answer;
	});
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

/** 区画の中の 1 行の知らせ(`role="status"`)。 */
const tmuxStatus = () => [...(tmuxSection()?.querySelectorAll<HTMLElement>('[role="status"]') ?? [])];

describe('指摘5・契約7 の 1: この窓のタブで開いていれば、root を替えずにそのタブを表にする(onRevealLocalTmux)', () => {
	it('onRevealLocalTmux が true → tmux_reveal・set_root・onOpened・onOpenTmux を呼ばない', async () => {
		const onRevealLocalTmux = vi.fn((_session: string) => true);
		const { onOpened, onOpenTmux } = await mountDashboard({ onRevealLocalTmux });
		invokeMock.mockClear();
		await fireEvent.click(rowOf('vellis'));
		await settle();
		expect(onRevealLocalTmux).toHaveBeenCalledTimes(1);
		expect(onRevealLocalTmux).toHaveBeenCalledWith('vellis');
		expect(callsOf('tmux_reveal'), 'this window holds it: no need to ask Rust').toHaveLength(0);
		expect(callsOf('set_root'), 'the root stays').toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('onRevealLocalTmux が false → tmux_reveal より前に 1 回呼び、そのあと今までの道(tmux_reveal → set_root → onOpened → onOpenTmux)', async () => {
		const onRevealLocalTmux = vi.fn((_session: string) => false);
		const { onOpened, onOpenTmux } = await mountDashboard({ onRevealLocalTmux });
		invokeMock.mockClear();
		await fireEvent.click(rowOf('coo:2'));
		await settle();
		expect(onRevealLocalTmux).toHaveBeenCalledTimes(1);
		expect(onRevealLocalTmux).toHaveBeenCalledWith('coo:2');
		const revealAt = invokeMock.mock.calls.findIndex((c) => c[0] === 'tmux_reveal');
		expect(revealAt, 'tmux_reveal is still asked').toBeGreaterThanOrEqual(0);
		expect(onRevealLocalTmux.mock.invocationCallOrder[0]!).toBeLessThan(invokeMock.mock.invocationCallOrder[revealAt]!);
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('coo:2', false);
	});

	it('右クリックの Open and Detach Others でも同じ(true なら何も替えない・メニューは閉じる)', async () => {
		const onRevealLocalTmux = vi.fn((_session: string) => true);
		const { onOpened, onOpenTmux } = await mountDashboard({ onRevealLocalTmux });
		await rightClick(rowOf('mine'));
		invokeMock.mockClear();
		await fireEvent.click(menuItem('Open and Detach Others'));
		await settle();
		expect(onRevealLocalTmux).toHaveBeenCalledWith('mine');
		expect(callsOf('tmux_reveal')).toHaveLength(0);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(menuLabels(), 'the menu closed').toEqual([]);
	});

	it('Return で開くときも先に onRevealLocalTmux', async () => {
		const onRevealLocalTmux = vi.fn((_session: string) => true);
		const { onOpenTmux } = await mountDashboard({ onRevealLocalTmux });
		const user = userEvent.setup();
		rowOf('mine').focus();
		invokeMock.mockClear();
		await user.keyboard('{Enter}');
		await settle();
		expect(onRevealLocalTmux).toHaveBeenCalledWith('mine');
		expect(callsOf('tmux_reveal')).toHaveLength(0);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('組の見出しでは呼ばない(root を開くだけ)', async () => {
		const onRevealLocalTmux = vi.fn((_session: string) => true);
		const { onOpened } = await mountDashboard({ onRevealLocalTmux });
		invokeMock.mockClear();
		await fireEvent.click(headingOf(SCRATCH));
		await settle();
		expect(onRevealLocalTmux).not.toHaveBeenCalled();
		expect(argsOf('set_root')).toEqual([{ uri: SCRATCH }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
	});
});

describe('指摘2: tmux_reveal を待つ間に Dashboard が外れたら、root を替えない', () => {
	for (const outcome of ['false', 'error'] as const) {
		it(`外れた後に tmux_reveal が ${outcome === 'false' ? 'false' : '失敗'}で返っても set_root・onOpened・onOpenTmux を呼ばない`, async () => {
			const reveal = deferred<boolean>();
			overrideInvoke((cmd) => (cmd === 'tmux_reveal' ? reveal.promise : undefined));
			const { onOpened, onOpenTmux, unmount } = await mountDashboard();
			invokeMock.mockClear();
			await fireEvent.click(rowOf('vellis'));
			await settle();
			expect(callsOf('tmux_reveal'), 'tmux_reveal is pending').toHaveLength(1);
			unmount();
			if (outcome === 'false') reveal.resolve(false);
			else reveal.reject(new Error('tmux did not answer'));
			await settle();
			await settle();
			expect(callsOf('set_root'), 'the Dashboard was closed: the root stays').toHaveLength(0);
			expect(onOpened).not.toHaveBeenCalled();
			expect(onOpenTmux).not.toHaveBeenCalled();
		});
	}
});

describe('指摘1: tmuxActive が false → true になったらすぐ 1 回取り直す(要件95 の TmuxPanel と同じ)', () => {
	it('false で mount → true にすると時計を待たずに 1 回・そのあと TMUX_REFRESH_INTERVAL_MS ごと', async () => {
		vi.useFakeTimers();
		const { props } = makeProps();
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(listCalls()).toHaveLength(1);
		await rerender({ ...props, tmuxActive: true } as unknown as DashboardProps);
		await settleFake();
		expect(listCalls(), 'read at once when the window comes to the front').toHaveLength(2);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS - 1);
		expect(listCalls()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(listCalls()).toHaveLength(3);
		for (const args of argsOf('tmux_list')) expect(args).toEqual({ showAll: true, roots: KNOWN_ROOTS });
	});

	it('true → false → true: 戻ったときにすぐ 1 回', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		await rerender({ ...props, tmuxActive: false } as unknown as DashboardProps);
		await settleFake();
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		const stopped = listCalls().length;
		await rerender({ ...props, tmuxActive: true } as unknown as DashboardProps);
		await settleFake();
		expect(listCalls(), 'no wait for the interval').toHaveLength(stopped + 1);
	});

	it('mount の時点で true なら、最初の間隔まで mount の 1 回だけ(2 回呼ばない)', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		await settleFake();
		expect(listCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS - 1);
		expect(listCalls()).toHaveLength(1);
	});
});

describe('指摘6(b): 前の tmux_list が終わる前に次を始めない', () => {
	it('答えを待っている間は 2 秒たっても・前面に戻っても次を投げない。返ってきたらまた 2 秒ごと', async () => {
		vi.useFakeTimers();
		let gate: ReturnType<typeof deferred<unknown>> | null = null;
		overrideInvoke((cmd) => (cmd === 'tmux_list' && gate ? gate.promise : undefined));
		const { props } = makeProps({ tmuxActive: true });
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(listCalls()).toHaveLength(1);
		expect(sessionRows()).toHaveLength(3);

		const slow = deferred<unknown>();
		gate = slow;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls(), 'the second read is pending').toHaveLength(2);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls(), 'no read stacks up behind a slow one').toHaveLength(2);
		await rerender({ ...props, tmuxActive: false } as unknown as DashboardProps);
		await settleFake();
		await rerender({ ...props, tmuxActive: true } as unknown as DashboardProps);
		await settleFake();
		expect(listCalls(), 'coming to the front does not stack one either').toHaveLength(2);
		expect(sessionRows(), 'the list before stays while waiting').toHaveLength(3);

		gate = null;
		slow.resolve(listing(GROUPS));
		await settleFake();
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls().length, 'reading goes on once the slow one answered').toBeGreaterThanOrEqual(3);
	});
});

describe('指摘3: tmux_list が失敗したら区画に 1 行(TmuxPanel と同じ)・前の一覧は残す', () => {
	it('最初の読みが失敗(Error)→ 区画に例外の message の 1 行。止まり先は作らない', async () => {
		tmuxListResponse = new Error('tmux: server exited unexpectedly');
		await mountDashboard();
		const status = tmuxStatus();
		expect(status, 'one role="status" line in the tmux section').toHaveLength(1);
		expect(textOf(status[0])).toBe('tmux: server exited unexpectedly');
		expect(sessionRows()).toHaveLength(0);
		expect(tmuxSection()!.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
	});

	it('文字列で失敗(Tauri の invoke の形)→ その文字列の 1 行', async () => {
		overrideInvoke((cmd) => (cmd === 'tmux_list' ? Promise.reject('tmux: error connecting to /private/tmp/tmux-501/default (Permission denied)') : undefined));
		await mountDashboard();
		const status = tmuxStatus();
		expect(status).toHaveLength(1);
		expect(textOf(status[0])).toBe('tmux: error connecting to /private/tmp/tmux-501/default (Permission denied)');
	});

	it('読めていた後の失敗 → 前の一覧を残したまま 1 行。次に読めたら 1 行は消える', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(sessionRows()).toHaveLength(3);
		expect(tmuxStatus()).toHaveLength(0);

		tmuxListResponse = new Error('tmux: lost server');
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await settleFake();
		expect(sessionRows().map((r) => r.dataset.session), 'the list before stays').toEqual(['vellis', 'coo:2', 'mine']);
		expect(tmuxStatus().map((s) => textOf(s))).toEqual(['tmux: lost server']);

		tmuxListResponse = () => listing(GROUPS);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await settleFake();
		expect(tmuxStatus(), 'a good read clears the line').toHaveLength(0);
		expect(sessionRows()).toHaveLength(3);
	});

	it('答えが null(まだ無い)は失敗ではない → 1 行を出さない', async () => {
		tmuxListResponse = () => null;
		await mountDashboard();
		expect(tmuxStatus()).toHaveLength(0);
	});

	it('読めているときは 1 行を出さない', async () => {
		await mountDashboard();
		expect(tmuxStatus()).toHaveLength(0);
	});
});
