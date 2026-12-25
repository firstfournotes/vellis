/**
 * 要件129 の受け入れテスト — マシンに結びついた Dashboard・リモートの Select Folder… のシート・区画 TMUX が無いこと
 * (docs/requirements/req-129.md 契約1 の 3・4・契約2・契約3 の 1 / AC-129-2・AC-129-3・AC-129-4 の部品の側。component プロジェクト・
 * `Dashboard.svelte` を JSDOM にマウントする。準備は `Dashboard.req98-remote.wiring.test.ts`〔要件98 ステージ2。要件129 で外した〕の写し)。
 *
 * 値と純関数は `src/lib/remote-folders.req129.acceptance.test.ts`、ページの配線は `src/lib/req129.page-wiring.acceptance.test.ts`、
 * Rust(窓の結びつき・`list_remote_folders` の読み方・並び・隠しフォルダ)は `src-tauri/tests/acceptance_req129.rs`。
 *
 * **実装の前に赤になる理由**: `$lib/remote-folders` が無い(import で赤)。Dashboard に `machine` の prop が無く、`on <host>` の 1 行も
 * シートも無い・Select Folder… はいつも `onPickFolder`。区画 TMUX があり、mount で `tmux_list` を呼ぶ。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-22)
 * - props: `machine?: DashboardMachine | null`(既定 null。`$lib/remote-folders` の型 `{ host, home }`)を足す。要件98 の tmux の
 *   props(`tmuxActive`・`onOpenTmux`・`onRevealLocalTmux`・`remoteHosts`・`onAddSshMachine`・`onOpenRemoteTmux`・`onRevealRemoteTmux`)は
 *   外す。`sheetOpen`(File ▸ SSH Machines… のシートが上にある間の Escape)は残す
 * - 銘の近くの 1 行(契約1 の 3): `machine` があれば `header.dashboard-top` の中に `[data-testid="dashboard-machine"]`。文字に
 *   `dashboardMachineLabel(host)`(`on <host>`)と、中の小さな要素に `SSH_BADGE`(`ssh`)。`machine` が無ければ出さない
 * - Select Folder…(`button.pick-folder`。契約2 の 1): `machine` があれば `onPickFolder` を呼ばず、手元のダイアログ
 *   (`@tauri-apps/plugin-dialog` の `open`)も呼ばず、シートを開く。無ければ今のまま `onPickFolder`
 * - シート(契約2 の 2〜7):
 *   - `[role="dialog"][data-testid="remote-folder-sheet"]`。名前(aria-label か aria-labelledby の先の文字)= `remoteFolderSheetTitle(host)`。
 *     開いたら中にフォーカスを移す
 *   - 開いたら `invoke(LIST_REMOTE_FOLDERS_COMMAND, { path: '~' })`(引数のキーは path だけ。ホストは Rust が窓の結びつきから決める)。
 *     答え `{ path, folders }` の path をパスの欄 `input[data-testid="remote-folder-path"]` に、folders を答えの並びのまま
 *     行 `[data-testid="remote-folder-row"][data-name=<名前>]` にして一覧 `[data-testid="remote-folder-list"]`(フォーカスできる)に出す。
 *     読んでいる間は一覧に `aria-busy="true"`(読み終えたら外すか "false")
 *   - 下へ: 行のダブルクリック・選んだ行で Return → `{ path: remoteFolderChild(今のパス, 名前) }` を読む
 *   - 上へ: `[data-testid="remote-folder-up"]` か Command + 上矢印 → `{ path: remoteFolderParent(今のパス) }`。`/` では押せない(disabled)・読まない
 *   - パスの欄: 書いて Return → 書いたまま `{ path: <書いた文字> }` を読む(`~` は Rust がホームに直す)。答えの path が欄に入る
 *   - 矢印: 上下で行を選ぶ(選んだ行は `aria-selected="true"`・ほかは "true" でない)。キーは一覧(か、その中の行)が受ける
 *   - Open(シートの中の `Open` のボタン): 選んだ行があればそのフォルダ、無ければ今いるフォルダを、Recent Folders の行と同じ道
 *     (`set_root({ uri: remoteFolderRootUri(host, パス) })` → `onOpened(root, null)`)で開き、シートを閉じる。開けなければ
 *     シートを閉じて Dashboard の知らせ(`p.error[role="alert"]` = `openFolderFailedMessage(err)`)。一覧を 1 度も読めていない間は
 *     Open を押せない(disabled)
 *   - 読めない(invoke の失敗): シートの中の `[role="alert"]` に `remoteFolderFailedMessage(err)` を出し、シートは閉じない
 *   - Cancel(シートの中の `Cancel` のボタン)・Escape: シートを閉じるだけ(set_root も onClose も呼ばない)。シートが開いている間の
 *     Escape で Dashboard は閉じない(Dashboard の window の capture 段の Escape はシートがある間は何もしない)
 *   - パスの欄は今の文字の欄の流儀(#985)どおり autocapitalize="off"・autocorrect="off"・spellcheck="false"・autocomplete="off"
 * - 区画 TMUX を外す(契約3 の 1): `section.dashboard-tmux`・tmux の行・マシンの見出し・This Mac・Add SSH Machine… の文字が無く、
 *   `tmux_list` を一度も呼ばない(時間が経っても)。Tab の順は Recent Folders の行 → Recently Modified(Rescan)
 *
 * ## 判断の記録(test-writer 2026-12-22)
 * - Open に失敗したときはシートを閉じ、知らせは Dashboard の今の 1 行に出す(Recent Folders の行と同じ道・同じ知らせ=契約2 の 4)。
 *   シートの中に出すと、Recent Folders と知らせの場所が分かれるため
 * - Open は、選んだ行があればそのフォルダ(macOS の開くパネルと同じ)、無ければ今いるフォルダ
 * - シートは毎回ホーム(`~`)から始める(前に開いたパスを覚えない。試用で直せる細部)
 * - シートは新しい部品 `src/components/RemoteFolderSheet.svelte`(Dashboard が描く。props は実装が決めてよい)。このテストは Dashboard を
 *   描いて DOM で見る。部品の名前は AC-56-3 の部品の集合(`src/styles/design-tokens-stage2.acceptance.test.ts`)に足した
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick, type ComponentProps } from 'svelte';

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
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import { listen } from '$lib/events';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import type { Bookmark } from '$lib/bookmarks';
import { openFolderFailedMessage } from '$lib/root-picker';
import { SSH_BADGE } from '$lib/agents/snapshot';
import {
	LIST_REMOTE_FOLDERS_COMMAND,
	dashboardMachineLabel,
	remoteFolderFailedMessage,
	remoteFolderSheetTitle,
	type DashboardMachine,
} from '$lib/remote-folders';
import Dashboard from './Dashboard.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';
import { windowState } from '../stores/window-state.svelte';

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);
const openDialogMock = vi.mocked(openDialog);

type Handler = (e: { payload: unknown }) => void;
const handlers: Record<string, Handler[]> = {};
let storeHandlers: Handler[] | null = null;

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const HOST = 'work';
const MACHINE: DashboardMachine = { host: HOST, home: '/home/me' };
const AURORA = 'file:///Users/x/aurora';
const BETA = 'file:///Users/x/beta';
const HISTORY: string[] = [AURORA, BETA];
const BOOKMARKS: Bookmark[] = [{ uri: AURORA, kind: 'folder' }];

type Folders = { path: string; folders: string[] };
/** パス(ページが送った文字)→ 答え。無いパスは読めない(Rust の言葉の文字列で失敗)。 */
const TREE: Record<string, Folders> = {
	'~': { path: '/home/me', folders: ['docs', 'src', 'work'] },
	'/home/me': { path: '/home/me', folders: ['docs', 'src', 'work'] },
	'/home/me/src': { path: '/home/me/src', folders: ['app', 'lib'] },
	'/home/me/docs': { path: '/home/me/docs', folders: [] },
	'/home/me/work': { path: '/home/me/work', folders: ['vellis'] },
	'~/work': { path: '/home/me/work', folders: ['vellis'] },
	'/home': { path: '/home', folders: ['me', 'other'] },
	'/home/me/src/app': { path: '/home/me/src/app', folders: [] },
	'/': { path: '/', folders: ['home', 'srv'] },
	'/srv': { path: '/srv', folders: ['app'] },
};
const UNREACHABLE = 'ssh: connect to host work port 22: Connection refused';

type RootPayload = { root_uri: string; entries: unknown[]; document_retained: boolean };

let history: string[] = [];
let listAnswer: (path: string) => Promise<Folders> = async (path) => {
	const found = TREE[path];
	if (!found) throw `No such folder: ${path}`;
	return found;
};
let setRootAnswer: (uri: string) => Promise<RootPayload> = async (uri) => ({ root_uri: uri, entries: [], document_retained: false });

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'list_remote_folders':
				return JSON.parse(JSON.stringify(await listAnswer(String(args?.path))));
			case 'set_root':
				return setRootAnswer(String(args?.uri));
			case 'list_history':
				return history;
			case 'list_bookmarks':
				return BOOKMARKS;
			case 'list_missing_paths':
				return [];
			case 'scan_recently_modified':
				return { generation: Number(args?.generation), files: [], folders: 2, truncated: false };
			case 'tmux_list':
				return { available: true, remote: false, defaultName: 'x', rows: [], groups: [] };
			default:
				return null;
		}
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const argsOf = (cmd: string) => callsOf(cmd).map((c) => c[1] as Record<string, unknown> | undefined);
const listCalls = () => argsOf('list_remote_folders');
const lastListPath = () => listCalls().at(-1)?.path;

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
	await tick();
}
async function settleFake() {
	for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0);
	await tick();
}

function emit(event: string, payload: unknown) {
	const hs = handlers[event] ?? [];
	expect(hs.length, `someone subscribed to ${event}`).toBeGreaterThan(0);
	for (const h of hs) h({ payload });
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

type DashboardProps = ComponentProps<typeof Dashboard>;

function makeProps(extra: Record<string, unknown> = {}) {
	const onOpened = vi.fn((_root: RootPayload | null, _doc: unknown) => {});
	const onPickFolder = vi.fn();
	const onClose = vi.fn();
	const props = {
		error: null,
		currentRoot: null,
		onOpened,
		onClose,
		onPickFolder,
		onOpenFile: vi.fn(),
		...extra,
	};
	return { props, onOpened, onPickFolder, onClose };
}

async function mountDashboard(extra: Record<string, unknown> = {}) {
	const made = makeProps(extra);
	const result = render(Dashboard, { props: made.props as unknown as DashboardProps });
	await settle();
	await settle();
	return { ...result, ...made };
}

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const active = () => document.activeElement as HTMLElement | null;
const dashboardRoot = () => document.querySelector<HTMLElement>('.dashboard');
const machineLine = () => document.querySelector<HTMLElement>('[data-testid="dashboard-machine"]');
const pickFolder = () => {
	const found = document.querySelectorAll<HTMLButtonElement>('button.pick-folder');
	expect(found, 'one Select Folder… button').toHaveLength(1);
	return found[0]!;
};
const sheet = () => document.querySelector<HTMLElement>('[data-testid="remote-folder-sheet"]');
const theSheet = () => {
	const s = sheet();
	expect(s, 'the remote folder sheet is open').not.toBeNull();
	return s!;
};
const pathField = () => {
	const found = theSheet().querySelectorAll<HTMLInputElement>('input[data-testid="remote-folder-path"]');
	expect(found, 'one path field in the sheet').toHaveLength(1);
	return found[0]!;
};
const list = () => {
	const found = theSheet().querySelectorAll<HTMLElement>('[data-testid="remote-folder-list"]');
	expect(found, 'one folder list in the sheet').toHaveLength(1);
	return found[0]!;
};
const rows = () => [...list().querySelectorAll<HTMLElement>('[data-testid="remote-folder-row"]')];
const rowNames = () => rows().map((r) => r.dataset.name);
const row = (name: string) => {
	const found = rows().filter((r) => r.dataset.name === name);
	expect(found, `one row ${name} (rows: ${rowNames().join(', ')})`).toHaveLength(1);
	return found[0]!;
};
const selectedNames = () => rows().filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.dataset.name);
const upButton = () => {
	const found = theSheet().querySelectorAll<HTMLButtonElement>('[data-testid="remote-folder-up"]');
	expect(found, 'one up button in the sheet').toHaveLength(1);
	return found[0]!;
};
const sheetButton = (label: string) => {
	const found = [...theSheet().querySelectorAll<HTMLButtonElement>('button')].filter((b) => textOf(b) === label);
	expect(found, `one ${label} button in the sheet`).toHaveLength(1);
	return found[0]!;
};
const sheetAlert = () => theSheet().querySelector<HTMLElement>('[role="alert"]');
const dashboardNote = () => document.querySelector<HTMLElement>('p.error[role="alert"]');
const accessibleName = (el: HTMLElement) => {
	const label = el.getAttribute('aria-label');
	if (label) return label.trim();
	const ids = el.getAttribute('aria-labelledby');
	return ids ? ids.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(' ') : '';
};

/** 一覧(か、その中でフォーカスのある行)にキーを送る。 */
async function keyOnList(key: string, init: Record<string, unknown> = {}) {
	const target = list().contains(active()) ? active()! : list();
	await fireEvent.keyDown(target, { key, ...init });
	await settle();
}

async function openSheet(extra: Record<string, unknown> = {}) {
	const mounted = await mountDashboard({ machine: MACHINE, ...extra });
	await fireEvent.click(pickFolder());
	await settle();
	return mounted;
}

beforeEach(async () => {
	for (const k of Object.keys(handlers)) delete handlers[k];
	listenMock.mockImplementation(async (event, handler) => {
		(handlers[event] ??= []).push(handler as Handler);
		return () => {};
	});
	history = [...HISTORY];
	listAnswer = async (path) => {
		const found = TREE[path];
		if (!found) throw `No such folder: ${path}`;
		return found;
	};
	setRootAnswer = async (uri) => ({ root_uri: uri, entries: [], document_retained: false });
	installInvoke();
	vi.stubGlobal('alert', vi.fn());
	Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
	windowState.version = '1.2.3';
	await bookmarks.init();
	storeHandlers ??= [...(handlers['bookmarks_changed'] ?? [])];
	handlers['bookmarks_changed'] = [...storeHandlers];
	emit('bookmarks_changed', BOOKMARKS);
	await tick();
	invokeMock.mockClear();
	openDialogMock.mockClear();
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-129-2・契約1 の 3: どのマシンの Dashboard か
// ---------------------------------------------------------------------------

describe('AC-129-2・契約1 の 3: マシンに結びついた Dashboard は銘の近くに on <host> と小さな ssh', () => {
	it('machine があれば上の段に on work と ssh', async () => {
		await mountDashboard({ machine: MACHINE });
		const line = machineLine();
		expect(line, '[data-testid="dashboard-machine"]').not.toBeNull();
		expect(document.querySelector('header.dashboard-top')?.contains(line!), 'the line sits in the top row (near the wordmark)').toBe(true);
		expect(textOf(line)).toContain(dashboardMachineLabel(HOST));
		const badge = [...line!.querySelectorAll('*')].filter((el) => textOf(el) === SSH_BADGE);
		expect(badge.length, 'a small ssh element inside the line').toBeGreaterThan(0);
	});

	it('ホームが分からないマシンでも同じ 1 行', async () => {
		await mountDashboard({ machine: { host: 'build-box', home: null } satisfies DashboardMachine });
		expect(textOf(machineLine())).toContain('on build-box');
	});

	it('machine が無い(既定・null)Dashboard には出ない', async () => {
		await mountDashboard();
		expect(machineLine()).toBeNull();
		cleanup();
		await mountDashboard({ machine: null });
		expect(machineLine()).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-129-2・契約2 の 1: Select Folder…
// ---------------------------------------------------------------------------

describe('AC-129-2・契約2 の 1: Select Folder… はマシンに結びついた Dashboard だけリモートのシート', () => {
	it('machine あり → シートを開き、onPickFolder も手元のダイアログも呼ばない', async () => {
		const { onPickFolder } = await openSheet();
		expect(onPickFolder).not.toHaveBeenCalled();
		expect(openDialogMock).not.toHaveBeenCalled();
		expect(theSheet().getAttribute('role')).toBe('dialog');
	});

	it('machine なし → 今のまま onPickFolder を 1 回。シートも list_remote_folders も無い', async () => {
		const { onPickFolder } = await mountDashboard();
		await fireEvent.click(pickFolder());
		await settle();
		expect(onPickFolder).toHaveBeenCalledTimes(1);
		expect(sheet()).toBeNull();
		expect(listCalls()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-129-3・契約2 の 2・3・5: シートの中身と最初の一覧
// ---------------------------------------------------------------------------

describe('AC-129-3・契約2 の 2・3: 題・ホームから始まる一覧・パスの欄', () => {
	it('題は Select Folder on <host>。開くとフォーカスがシートの中へ', async () => {
		await openSheet();
		expect(accessibleName(theSheet())).toBe(remoteFolderSheetTitle(HOST));
		expect(textOf(theSheet())).toContain(remoteFolderSheetTitle(HOST));
		expect(theSheet().contains(active()), `focus is in the sheet (got ${active()?.outerHTML.slice(0, 80)})`).toBe(true);
	});

	it('最初の読みは list_remote_folders { path: "~" } だけ(ホストはページから送らない)', async () => {
		await openSheet();
		expect(LIST_REMOTE_FOLDERS_COMMAND).toBe('list_remote_folders');
		expect(listCalls()).toEqual([{ path: '~' }]);
	});

	it('答えの path がパスの欄に、folders が答えの並びのまま行に', async () => {
		await openSheet();
		expect(pathField().value).toBe('/home/me');
		expect(rowNames()).toEqual(['docs', 'src', 'work']);
		expect(list().getAttribute('aria-busy')).not.toBe('true');
		expect(selectedNames(), 'nothing is selected at first').toEqual([]);
	});

	it('読んでいる間は一覧に aria-busy="true"・行は無い。答えが来たら外れる', async () => {
		const pending = deferred<Folders>();
		listAnswer = () => pending.promise;
		await openSheet();
		expect(list().getAttribute('aria-busy')).toBe('true');
		expect(rows()).toHaveLength(0);
		pending.resolve(TREE['~']!);
		await settle();
		expect(list().getAttribute('aria-busy')).not.toBe('true');
		expect(rowNames()).toEqual(['docs', 'src', 'work']);
	});

	it('パスの欄は文字の欄の流儀(#985)どおり', async () => {
		await openSheet();
		const field = pathField();
		expect(field.getAttribute('autocapitalize')).toBe('off');
		expect(field.getAttribute('autocorrect')).toBe('off');
		expect(field.getAttribute('spellcheck')).toBe('false');
		expect(field.getAttribute('autocomplete')).toBe('off');
	});
});

describe('AC-129-3・契約2 の 2・7: 下へ・上へ・パスの欄で移る', () => {
	it('行のダブルクリックで下へ', async () => {
		await openSheet();
		await fireEvent.dblClick(row('src'));
		await settle();
		expect(lastListPath()).toBe('/home/me/src');
		expect(pathField().value).toBe('/home/me/src');
		expect(rowNames()).toEqual(['app', 'lib']);
	});

	it('矢印で行を選び、Return で下へ', async () => {
		await openSheet();
		list().focus();
		await keyOnList('ArrowDown');
		expect(selectedNames()).toEqual(['docs']);
		await keyOnList('ArrowDown');
		expect(selectedNames()).toEqual(['src']);
		await keyOnList('ArrowDown');
		await keyOnList('ArrowUp');
		expect(selectedNames()).toEqual(['src']);
		await keyOnList('Enter');
		expect(lastListPath()).toBe('/home/me/src');
		expect(pathField().value).toBe('/home/me/src');
	});

	it('上へのボタンと Command + 上矢印で上へ', async () => {
		await openSheet();
		await fireEvent.click(upButton());
		await settle();
		expect(lastListPath()).toBe('/home');
		expect(pathField().value).toBe('/home');
		list().focus();
		await keyOnList('ArrowUp', { metaKey: true });
		expect(lastListPath()).toBe('/');
		expect(pathField().value).toBe('/');
	});

	it('/ では上へ行けない(ボタンは disabled・Command + 上矢印は読まない)', async () => {
		await openSheet();
		await fireEvent.click(upButton());
		await settle();
		await fireEvent.click(upButton());
		await settle();
		expect(pathField().value).toBe('/');
		expect(upButton().disabled).toBe(true);
		const before = listCalls().length;
		list().focus();
		await keyOnList('ArrowUp', { metaKey: true });
		expect(listCalls()).toHaveLength(before);
	});

	it('パスの欄に書いて Return でそのフォルダへ(~ は書いたまま送り、答えのパスが欄に入る)', async () => {
		await openSheet();
		const user = userEvent.setup();
		await user.clear(pathField());
		await user.type(pathField(), '~/work');
		await user.keyboard('{Enter}');
		await settle();
		expect(lastListPath()).toBe('~/work');
		expect(pathField().value).toBe('/home/me/work');
		expect(rowNames()).toEqual(['vellis']);
		await user.clear(pathField());
		await user.type(pathField(), '/srv');
		await user.keyboard('{Enter}');
		await settle();
		expect(lastListPath()).toBe('/srv');
		expect(rowNames()).toEqual(['app']);
	});
});

// ---------------------------------------------------------------------------
// AC-129-3・契約2 の 4: Open
// ---------------------------------------------------------------------------

describe('AC-129-3・契約2 の 4: Open で root を ssh://<host><パス> に切り替える(Recent Folders と同じ道)', () => {
	it('選んだ行が無ければ今いるフォルダ。set_root → onOpened・シートは閉じる', async () => {
		const { onOpened } = await openSheet();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me' }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]![0]).toMatchObject({ root_uri: 'ssh://work/home/me' });
		expect(onOpened.mock.calls[0]![1]).toBeNull();
		expect(sheet()).toBeNull();
	});

	it('選んだ行があればそのフォルダ', async () => {
		const { onOpened } = await openSheet();
		list().focus();
		await keyOnList('ArrowDown');
		await keyOnList('ArrowDown');
		expect(selectedNames()).toEqual(['src']);
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/src' }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
	});

	it('たどった先で Open', async () => {
		await openSheet();
		await fireEvent.dblClick(row('src'));
		await settle();
		await fireEvent.dblClick(row('app'));
		await settle();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/src/app' }]);
	});

	it('開けなければシートを閉じ、Dashboard の知らせ(Could not open the folder: …)。onOpened は呼ばない', async () => {
		const err = 'ssh: Permission denied (publickey).';
		setRootAnswer = async () => {
			throw err;
		};
		const { onOpened } = await openSheet();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(onOpened).not.toHaveBeenCalled();
		expect(sheet()).toBeNull();
		expect(textOf(dashboardNote())).toBe(openFolderFailedMessage(err));
	});
});

// ---------------------------------------------------------------------------
// AC-129-3・契約2 の 6: 読めないとき
// ---------------------------------------------------------------------------

describe('AC-129-3・契約2 の 6: つながらない・読めないときはシートの中に 1 行の英語・シートは残る', () => {
	it('最初の読みで失敗 → 1 行・行は無い・Open は押せない・Cancel で閉じる', async () => {
		listAnswer = async () => {
			throw UNREACHABLE;
		};
		const { onOpened } = await openSheet();
		expect(sheet(), 'the sheet stays').not.toBeNull();
		expect(textOf(sheetAlert())).toBe(remoteFolderFailedMessage(UNREACHABLE));
		expect(rows()).toHaveLength(0);
		expect(sheetButton('Open').disabled).toBe(true);
		expect(list().getAttribute('aria-busy')).not.toBe('true');
		await fireEvent.click(sheetButton('Cancel'));
		await settle();
		expect(sheet()).toBeNull();
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
	});

	it('たどる途中で失敗してもシートは残り、知らせが出る', async () => {
		await openSheet();
		listAnswer = async () => {
			throw 'Timed out.';
		};
		await fireEvent.dblClick(row('docs'));
		await settle();
		expect(sheet()).not.toBeNull();
		expect(textOf(sheetAlert())).toBe(remoteFolderFailedMessage('Timed out.'));
	});

	it('読めたら知らせは消える', async () => {
		let fail = true;
		listAnswer = async (path) => {
			if (fail) throw UNREACHABLE;
			return TREE[path]!;
		};
		await openSheet();
		expect(sheetAlert()).not.toBeNull();
		fail = false;
		const user = userEvent.setup();
		await user.clear(pathField());
		await user.type(pathField(), '/home/me');
		await user.keyboard('{Enter}');
		await settle();
		expect(sheetAlert()).toBeNull();
		expect(rowNames()).toEqual(['docs', 'src', 'work']);
		expect(sheetButton('Open').disabled).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-129-3・契約2 の 7: Escape・Cancel
// ---------------------------------------------------------------------------

describe('AC-129-3・契約2 の 7: Escape と Cancel はシートを閉じるだけ', () => {
	it('Escape でシートが閉じ、Dashboard は閉じない(onClose を呼ばない)。次の Escape は今までどおり Dashboard', async () => {
		const { onClose } = await openSheet();
		await fireEvent.keyDown(active() ?? document.body, { key: 'Escape' });
		await settle();
		expect(sheet()).toBeNull();
		expect(onClose).not.toHaveBeenCalled();
		expect(callsOf('set_root')).toHaveLength(0);
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		await settle();
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('Cancel でシートが閉じる。もう一度開くとホームから読む', async () => {
		const { onOpened } = await openSheet();
		await fireEvent.dblClick(row('src'));
		await settle();
		await fireEvent.click(sheetButton('Cancel'));
		await settle();
		expect(sheet()).toBeNull();
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		await fireEvent.click(pickFolder());
		await settle();
		expect(lastListPath()).toBe('~');
		expect(pathField().value).toBe('/home/me');
	});
});

// ---------------------------------------------------------------------------
// 要件98 周回3(code-review 1)から移した: File ▸ SSH Machines… のシート(sheetOpen)の間の Escape
// 要件129 で移した(2026-12-22・期待を変えない整理。根拠= req-129.md 契約3 の 2〔File ▸ SSH Machines… は残す〕・3):
// 区画の試験のファイル Dashboard.req98-remote.wiring.test.ts を外すので、残す振る舞いのこの 2 件だけをここへ写した(期待は同じ)。
// ---------------------------------------------------------------------------

describe('要件98 code-review 1(要件129 で移した): sheetOpen の間、Escape は Dashboard を閉じない', () => {
	it('sheetOpen: true → Escape で onClose を呼ばず、シートの受け手(window)に届く', async () => {
		const { props } = await mountDashboard({ sheetOpen: true });
		let reached = 0;
		const sheetSide = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && !e.defaultPrevented) reached++;
		};
		window.addEventListener('keydown', sheetSide);
		try {
			await fireEvent.keyDown(document.body, { key: 'Escape' });
		} finally {
			window.removeEventListener('keydown', sheetSide);
		}
		expect(props.onClose).not.toHaveBeenCalled();
		expect(reached, 'the Escape goes on to the sheet').toBe(1);
	});

	it('sheetOpen: false(既定)→ 今までどおり Escape で onClose を 1 回', async () => {
		const { props, rerender } = await mountDashboard({ sheetOpen: true });
		await rerender({ ...props, sheetOpen: false } as never);
		await settle();
		await fireEvent.keyDown(document.body, { key: 'Escape' });
		expect(props.onClose).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// AC-129-4・契約3 の 1: 区画 TMUX が無い
// ---------------------------------------------------------------------------

describe('AC-129-4・契約3 の 1: Dashboard に区画 TMUX が無い', () => {
	for (const [what, extra] of [
		['結びつきの無い Dashboard', {}],
		['マシンに結びついた Dashboard', { machine: MACHINE }],
	] as const) {
		it(`${what}: 区画・行・マシンの見出し・This Mac・Add SSH Machine… が無い`, async () => {
			await mountDashboard(extra);
			const root = dashboardRoot();
			expect(root, 'the Dashboard is drawn').not.toBeNull();
			expect(document.querySelector('section.dashboard-tmux')).toBeNull();
			for (const selector of ['.tmux-session-row', '.tmux-remote-machine', '.tmux-machine-heading', '.tmux-group-heading', '.tmux-add-machine', '.tmux-machine']) {
				expect(document.querySelectorAll(selector), selector).toHaveLength(0);
			}
			const text = textOf(root);
			expect(text).not.toMatch(/\btmux\b/i);
			expect(text).not.toContain('This Mac');
			expect(text).not.toContain('Add SSH Machine');
		});

		it(`${what}: tmux_list を一度も呼ばない(時間が経っても)`, async () => {
			vi.useFakeTimers();
			const { props } = makeProps(extra);
			render(Dashboard, { props: props as unknown as DashboardProps });
			await settleFake();
			await vi.advanceTimersByTimeAsync(30_000);
			await settleFake();
			expect(callsOf('tmux_list')).toHaveLength(0);
			expect(callsOf('tmux_reveal')).toHaveLength(0);
		});
	}

	it('Tab の順: Recent Folders の行 → Recently Modified(Rescan)。逆向きも同じ', async () => {
		await mountDashboard();
		const user = userEvent.setup();
		const recentStop = [...document.querySelectorAll<HTMLElement>('button.recent-folder')].find((r) => r.tabIndex === 0);
		expect(recentStop, 'a Recent Folders row is the tab stop').toBeDefined();
		recentStop!.focus();
		await user.tab();
		expect(active()?.getAttribute('aria-label'), `Tab lands on Rescan (got ${active()?.outerHTML.slice(0, 80)})`).toBe('Rescan');
		await user.tab({ shift: true });
		expect(active()).toBe(recentStop);
	});
});

// ---------------------------------------------------------------------------
// 要件129 仕上げの直し(2026-12-22・/code-review の指摘をオーケストレーターが直す側に決めた。req-129.md「判断の記録」):
// 1. パスの欄に書いて Return を押さずに Open → 欄と違うフォルダ(前に読んだもの)が黙って開く
// 2. シートが開いている間に Tab でフォーカスが背後の Dashboard の行へ出て、Return でその root が開く
// 実装の前に赤になる理由: 1 は Open が欄を見ずに今いるフォルダ(current)を開く。2 はシートにフォーカスをとどめる仕組みが無い。
// ---------------------------------------------------------------------------

/** パスの欄に `text` を書く(Return は押さない)。 */
async function writeField(text: string) {
	const user = userEvent.setup();
	await user.clear(pathField());
	await user.type(pathField(), text);
	await settle();
}
/** 呼ばれた順の command の名前(`list_remote_folders` と `set_root` の前後を見る)。 */
const order = () => invokeMock.mock.calls.map((c) => c[0]).filter((c) => c === 'list_remote_folders' || c === 'set_root');

describe('要件129 仕上げ 1: パスの欄が今いるフォルダと違えば、Open はまずその欄のパスを読み、読めたらそのフォルダを開く', () => {
	it('欄に ~/work(Return なし)→ Open: list_remote_folders { path: "~/work" } を読み、答えのパスの root(ssh://work/home/me/work)を開く', async () => {
		const { onOpened } = await openSheet();
		await writeField('~/work');
		expect(pathField().value).toBe('~/work');
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls(), 'the field is read first, as written (~ is left to Rust)').toEqual([{ path: '~/work' }]);
		expect(argsOf('set_root'), 'the folder Rust answered is opened (not the folder read before)').toEqual([{ uri: 'ssh://work/home/me/work' }]);
		expect(order(), 'read, then open').toEqual(['list_remote_folders', 'set_root']);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0]![0]).toMatchObject({ root_uri: 'ssh://work/home/me/work' });
		expect(sheet(), 'the sheet closes as with any Open').toBeNull();
	});

	it('欄に絶対パス /srv(Return なし)→ Open: /srv を読んで ssh://work/srv を開く', async () => {
		const { onOpened } = await openSheet();
		await writeField('/srv');
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls()).toEqual([{ path: '/srv' }]);
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/srv' }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
	});

	it('たどった先(/home/me/src)で欄を /home/me/work に書き換えて Open → /home/me/work を開く(前に読んだ src ではない)', async () => {
		await openSheet();
		await fireEvent.dblClick(row('src'));
		await settle();
		expect(pathField().value).toBe('/home/me/src');
		await writeField('/home/me/work');
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls()).toEqual([{ path: '/home/me/work' }]);
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/work' }]);
	});

	it('欄のパスが読めなければ開かない: シートに 1 行の知らせを出してシートに残る(set_root も onOpened も無い・Dashboard の知らせも無い)', async () => {
		const { onOpened } = await openSheet();
		await writeField('/nope');
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls()).toEqual([{ path: '/nope' }]);
		expect(callsOf('set_root'), 'nothing is opened').toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(sheet(), 'the sheet stays').not.toBeNull();
		expect(textOf(sheetAlert())).toBe(remoteFolderFailedMessage('No such folder: /nope'));
		expect(dashboardNote(), 'the line is in the sheet, not on the Dashboard').toBeNull();
		// シートは使い続けられる: Cancel で閉じる。
		await fireEvent.click(sheetButton('Cancel'));
		await settle();
		expect(sheet()).toBeNull();
		expect(callsOf('set_root')).toHaveLength(0);
	});

	it('読み込みに失敗して欄に失敗した文字列が残っているときの Open も同じ: その文字列をもう一度読み、読めなければ残る。書き直して Open → そのフォルダを開く', async () => {
		const { onOpened } = await openSheet();
		await writeField('/nope');
		await userEvent.setup().keyboard('{Enter}');
		await settle();
		expect(textOf(sheetAlert()), 'Return on the field failed').toBe(remoteFolderFailedMessage('No such folder: /nope'));
		expect(pathField().value, 'the failed text stays in the field').toBe('/nope');
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls(), 'Open reads the field again (not the folder read before)').toEqual([{ path: '/nope' }]);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(sheet()).not.toBeNull();
		expect(textOf(sheetAlert())).toBe(remoteFolderFailedMessage('No such folder: /nope'));
		await writeField('/home/me/src');
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls()).toEqual([{ path: '/home/me/src' }]);
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/src' }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(sheet()).toBeNull();
	});

	it('欄が今いるフォルダのまま(書き換えていない)なら今までどおり: 読み直さずに今いるフォルダを開く', async () => {
		await openSheet();
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls(), 'no extra read').toHaveLength(0);
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me' }]);
	});

	it('行を選んでいるときの Open は今のまま(選んだ行を開く。欄を読まない)', async () => {
		await openSheet();
		list().focus();
		await keyOnList('ArrowDown');
		await keyOnList('ArrowDown');
		expect(selectedNames()).toEqual(['src']);
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls()).toHaveLength(0);
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/src' }]);
	});

	it('行を選んだあとで欄を書き換えても、行を選んでいる間の Open は選んだ行(判断の記録: オーケストレーターの「行を選んでいるときは今のまま」)', async () => {
		await openSheet();
		list().focus();
		await keyOnList('ArrowDown');
		expect(selectedNames()).toEqual(['docs']);
		await writeField('/srv');
		expect(selectedNames(), 'writing in the field does not change the selection').toEqual(['docs']);
		invokeMock.mockClear();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(listCalls()).toHaveLength(0);
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/docs' }]);
	});

	// 仕上げ 1 の続き(2026-12-22・/code-review 2 の 1): 欄を読んでいる間(Open は loading で押せないが Cancel・Escape は押せる)に
	// 取り消したら、取り消しが優先。あとで答えが返っても onOpen(set_root)を呼ばず、シートは閉じたまま。
	// 実装の前に赤になる理由: `open()` は `await read(field)` のあと、取り消されたかを見ずに `onOpen` を呼ぶ(`read()` は新しい読みに
	// 負けたときだけ null を返す)。
	for (const [how, cancel] of [
		['Cancel', async () => fireEvent.click(sheetButton('Cancel'))],
		['Escape', async () => fireEvent.keyDown(active() ?? document.body, { key: 'Escape' })],
	] as const) {
		it(`欄の読みを待っている間に ${how} で取り消したら、あとで答えが返っても開かない(set_root も onOpened も無い・シートは閉じたまま)`, async () => {
			const { onOpened, onClose } = await openSheet();
			await writeField('/srv');
			const pending = deferred<Folders>();
			listAnswer = async (path) => {
				if (path === '/srv') return pending.promise;
				const found = TREE[path];
				if (!found) throw `No such folder: ${path}`;
				return found;
			};
			invokeMock.mockClear();
			await fireEvent.click(sheetButton('Open'));
			await settle();
			expect(listCalls(), 'Open reads the field first').toEqual([{ path: '/srv' }]);
			expect(sheet(), 'the sheet waits for the answer').not.toBeNull();
			expect(callsOf('set_root'), 'nothing is opened before the answer').toHaveLength(0);
			await cancel();
			await settle();
			expect(sheet(), `${how} closes the sheet`).toBeNull();
			pending.resolve(TREE['/srv']!);
			await settle();
			await settle();
			expect(callsOf('set_root'), `the answer after ${how} opens nothing`).toHaveLength(0);
			expect(onOpened).not.toHaveBeenCalled();
			expect(sheet(), 'the sheet stays closed').toBeNull();
			expect(dashboardNote(), 'no note on the Dashboard').toBeNull();
			expect(onClose, `${how} does not close the Dashboard`).not.toHaveBeenCalled();
			// 取り消しは残らない: もう一度開くとホームから読み、欄に書いた Open は今までどおり開く。
			await fireEvent.click(pickFolder());
			await settle();
			expect(lastListPath()).toBe('~');
			await writeField('/home/me/work');
			invokeMock.mockClear();
			await fireEvent.click(sheetButton('Open'));
			await settle();
			expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me/work' }]);
			expect(onOpened).toHaveBeenCalledTimes(1);
			expect(sheet()).toBeNull();
		});

		it(`Open を押していない読み(欄で Return)を待っている間の ${how} は今までどおり: シートが閉じるだけで、答えが返っても何も開かない`, async () => {
			const { onOpened, onClose } = await openSheet();
			await writeField('/srv');
			const pending = deferred<Folders>();
			listAnswer = async (path) => {
				if (path === '/srv') return pending.promise;
				const found = TREE[path];
				if (!found) throw `No such folder: ${path}`;
				return found;
			};
			await userEvent.setup().keyboard('{Enter}');
			await settle();
			expect(lastListPath()).toBe('/srv');
			await cancel();
			await settle();
			expect(sheet()).toBeNull();
			pending.resolve(TREE['/srv']!);
			await settle();
			expect(callsOf('set_root')).toHaveLength(0);
			expect(onOpened).not.toHaveBeenCalled();
			expect(sheet()).toBeNull();
			expect(onClose).not.toHaveBeenCalled();
		});
	}
});

describe('要件129 仕上げ 2: シートが開いている間、Tab・Shift + Tab でフォーカスは背後の Dashboard に出ない', () => {
	/**
	 * フォーカスが背後へ出た: シートの外で、`inert` の中でもない要素(body は数えない)。
	 * 背後を `inert` にする実装(WebKit は inert の中へ Tab で入らない)でも、キーでフォーカスを回す実装でも同じに判定できる
	 * ように、inert の中の要素は「出ていない」とみなす(JSDOM と user-event は inert を見ずに Tab を進めるため)。
	 */
	const escaped = (el: HTMLElement | null) => el !== null && el !== document.body && !theSheet().contains(el) && el.closest('[inert]') === null;
	const describeEl = (el: HTMLElement | null) => el?.outerHTML.slice(0, 100) ?? 'null';
	/** シートの中のフォーカスの行き先の名前(欄・一覧・ボタンの文字)。 */
	const nameInSheet = (el: HTMLElement) =>
		el.dataset.testid === 'remote-folder-path' ? 'path' : el.dataset.testid === 'remote-folder-list' ? 'list' : el.dataset.testid === 'remote-folder-up' ? 'up' : textOf(el);

	async function cycle(shift: boolean, presses: number) {
		const user = userEvent.setup();
		const visited = new Set<string>();
		for (let i = 0; i < presses; i++) {
			await user.tab({ shift });
			await settle();
			const a = active();
			expect(escaped(a), `${shift ? 'Shift + ' : ''}Tab ${i + 1}: the focus went behind the sheet to ${describeEl(a)}`).toBe(false);
			if (a && theSheet().contains(a)) visited.add(nameInSheet(a));
		}
		return visited;
	}

	it('シートの中は inert でない(シートの欄・一覧・ボタンは使える)', async () => {
		await openSheet();
		expect(theSheet().closest('[inert]'), 'the sheet is not inside an inert element').toBeNull();
		expect(theSheet().contains(active()), 'the focus starts in the sheet').toBe(true);
	});

	it('Tab を何度押しても背後の Dashboard(Select Folder…・Bookmarks・Recent Folders・Rescan)に出ず、シートの欄・一覧・Cancel・Open を回る', async () => {
		await openSheet();
		list().focus();
		const visited = await cycle(false, 40);
		for (const want of ['path', 'list', 'Cancel', 'Open']) expect([...visited], `Tab reaches ${want} in the sheet`).toContain(want);
	});

	it('Shift + Tab も同じ(逆向きに回っても背後に出ない)', async () => {
		await openSheet();
		pathField().focus();
		const visited = await cycle(true, 40);
		for (const want of ['path', 'list', 'Cancel', 'Open']) expect([...visited], `Shift + Tab reaches ${want} in the sheet`).toContain(want);
	});

	it('フォーカスが背後へ出ないので、Tab のあとの Return で背後の root は開かない(set_root を呼ばない・シートは残る)', async () => {
		const { onOpened } = await openSheet();
		pathField().focus();
		const user = userEvent.setup();
		for (let i = 0; i < 12; i++) {
			await user.tab();
			await settle();
			const a = active();
			// シートの中の Open・Cancel・一覧の Return はシートの仕事なので押さない(背後へ出ていないことは上の試験が見る)。
			if (a && !theSheet().contains(a) && a !== document.body && a.closest('[inert]') === null) {
				await user.keyboard('{Enter}');
				await settle();
			}
		}
		expect(callsOf('set_root'), 'no root of the Dashboard behind the sheet was opened').toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(sheet()).not.toBeNull();
	});

	it('結びつきの無い Dashboard(シートを開いていない)には inert が無く、Tab は今までどおり', async () => {
		await mountDashboard();
		expect(document.querySelector('[inert]')).toBeNull();
	});

	for (const [how, close] of [
		['Cancel', async () => fireEvent.click(sheetButton('Cancel'))],
		['Escape', async () => fireEvent.keyDown(active() ?? document.body, { key: 'Escape' })],
	] as const) {
		it(`${how} でシートを閉じたら背後は元どおり(inert が残らず、Tab は Recent Folders の行 → Rescan)`, async () => {
			await openSheet();
			await close();
			await settle();
			expect(sheet()).toBeNull();
			expect(document.querySelector('[inert]'), 'nothing is left inert').toBeNull();
			const user = userEvent.setup();
			const recentStop = [...document.querySelectorAll<HTMLElement>('button.recent-folder')].find((r) => r.tabIndex === 0);
			recentStop!.focus();
			await user.tab();
			expect(active()?.getAttribute('aria-label')).toBe('Rescan');
		});
	}

	it('Open で開けずにシートが閉じたとき(Dashboard の知らせ)も inert が残らない', async () => {
		setRootAnswer = async () => {
			throw 'ssh: Permission denied (publickey).';
		};
		await openSheet();
		await fireEvent.click(sheetButton('Open'));
		await settle();
		expect(sheet()).toBeNull();
		expect(dashboardNote()).not.toBeNull();
		expect(document.querySelector('[inert]')).toBeNull();
	});
});
