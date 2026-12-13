/**
 * 要件98 ステージ2 の受け入れテスト — Dashboard の tmux の区画の SSH のマシン(docs/requirements/req-98.md 契約11〜15 /
 * AC-98-7・AC-98-8・AC-98-9 の部品の側。component プロジェクト・`Dashboard.svelte` を JSDOM にマウントする。準備は
 * `Dashboard.req98-tmux.wiring.test.ts`(ステージ1)の写し)。
 *
 * リモートの 1 回の出力の読み方・組の作り方・起動の引数は Rust(`src-tauri/tests/acceptance_req98b.rs`)、定数と純関数は
 * `src/lib/dashboard-tmux.req98b.acceptance.test.ts`、ページの配線は `src/lib/dashboard-tmux-remote.page-wiring.acceptance.test.ts`。
 *
 * **実装の前に赤になる理由**: Dashboard に `remoteHosts`・`onAddSshMachine`・`onOpenRemoteTmux`・`onRevealRemoteTmux` の prop が無く、
 * マシンごとの `tmux_list`(`host` 付き)を呼ばない・マシンの見出しも Add SSH Machine… のボタンも無い。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-10)
 * - props(足すもの。どれも省略できる=ステージ1 のテストと呼び出しを変えない):
 *   - `remoteHosts?: string[]`(既定 [])= `agents.remoteHosts` の並び(ページが `agents_ssh_hosts` の `selected` を渡す)
 *   - `onAddSshMachine?: () => void`= 区画の見出しの **Add SSH Machine…**(`ADD_SSH_MACHINE_LABEL`)を押したとき
 *   - `onRevealRemoteTmux?: (host: string, session: string) => boolean`= この窓のタブで開いていれば表にして true(ステージ1 の
 *     `onRevealLocalTmux` のリモート版)
 *   - `onOpenRemoteTmux?: (host: string, session: string, detachOthers: boolean) => void`= root を開いた後に 1 回
 *   (この Mac の `onOpenTmux(session, detach)`・`onRevealLocalTmux(session)` は今のまま。リモートの行では呼ばない)
 * - 一覧(契約12): 履歴を読み終えたら、登録の各マシンについて `invoke('tmux_list', { showAll: true, roots, host })` を 1 回
 *   (roots = `dashboardRemoteTmuxRoots(bookmarks.list, 履歴, host)`。引数のキーはこの 3 つだけ)。この Mac の呼び出しは今のまま
 *   (`{ showAll, roots }`)。答え(Rust の `TmuxListing`)の `groups` をマシンの下に並びのまま描く。`home` を控える
 * - DOM:
 *   - マシンごとに `.tmux-remote-machine[data-host=<host>]` を This Mac の組の後に、登録の順に置く。中に
 *     `button.tmux-machine-heading[data-host]`(テキストにホスト名と `SSH_BADGE`=`ssh`・`tabindex="-1"`)、
 *     見出しの 1 行 `.tmux-machine-note`(要件94 の `machineNote` の文字。読めているときは無い)、理由の 1 行 `.tmux-machine-reason`
 *     (要件94 の `remoteReason`)、組 `.tmux-group`(見出し `button.tmux-group-heading[title=<ssh の root>]`)、
 *     行 `button.tmux-session-row[data-session=<名前>][data-host=<host>]`(この Mac の行には data-host を付けない)
 *   - 読めていた後に失敗したら、前の組と行を残し、`.tmux-remote-machine` に `data-stale` を付ける(薄く出す。読めたら外す)
 *   - `available: false` → `.tmux-remote-machine` の中に `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`・組が 0 → `TMUX_EMPTY_MESSAGE`
 *   - 区画の見出しの近くに `button` の **Add SSH Machine…**(`tabindex="-1"`。キーボードの道は File ▸ SSH Machines…)。
 *     登録が 0 でも出す
 * - 失敗(契約13): 答えの `remoteFailure`(`{ kind: 'cant_connect' | 'cant_read', reason }`)か、invoke の失敗(理由=その文字列か
 *   Error の message・cant_connect として扱う)。見出しの 1 行は `machineNote({ phase, stale, as_of_ms })`(as_of_ms=最後に読めた時刻・
 *   無ければ null)。まだ答えが無い間は `machineNote` の `Connecting…`
 * - 取り直し(契約13): `tmuxActive` の間、マシンごとに `REMOTE_TMUX_REFRESH_INTERVAL_MS`(10 秒)ごと。マシンごとに前の答えを
 *   待っている間は次を投げない(遅いマシンがほかのマシンとこの Mac の 2 秒ごとを止めない)。`tmuxActive` が false で止まり、true に
 *   戻るとすぐ 1 回(待っているマシンは除く)。unmount で止まる。`remoteHosts` に増えたマシンはすぐ 1 回読み、外れたマシンは消して
 *   読まない(1 回の上限 15 秒は Rust の `REMOTE_RUN_TIMEOUT`)
 * - 押したとき(契約14・15):
 *   - リモートの行: `onRevealRemoteTmux(host, session)` が true → 何もしない。false なら `invoke('tmux_reveal', { session, host })`
 *     → true なら何もしない。false か失敗なら Recent Folders と同じ道(`set_root({ uri: 組の root })` → `onOpened`)の後に
 *     `onOpenRemoteTmux(host, session, false)`
 *   - 右クリック: `Open`・`Open and Detach Others` の 2 つ(End Session… は出さない)。Open and Detach Others → `onOpenRemoteTmux(host, session, true)`
 *   - マシンの見出し: `set_root({ uri: sshMachineHomeUri(host, home) })` → `onOpened`(tmux を開かない)
 *   - 組の見出し: その root を開くだけ
 * - キーボード: リモートの行もステージ1 の roving に入る(区画の中の `tabindex="0"` は 1 つ・↓ でマシンをまたぐ・Return で開く)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - マシンの一覧は prop で受け取る(Dashboard が自分で `agents_ssh_hosts` を呼ばない)。シートで変えたときに、ページが読み直して
 *   渡し直す 1 本の道にするため
 * - リモートの右クリックに End Session… を出さない(契約17「実行するのは決まったコマンドだけ」。リモートで動かすのは一覧の 1 本と attach だけ)
 * - リモートの行の `data-session` は名前(ステージ1 と同じ)。ほかのマシン・この Mac の同じ名前と分けるのは `data-host`
 * - Add SSH Machine… は Tab の止まり先にしない(ステージ1 の Tab の順のテスト=Recent Folders → tmux の行 → Rescan を変えないため。
 *   キーボードでは File ▸ SSH Machines… で同じシートが開く)
 * - マシンの見出しの失敗の 1 行に `role="status"` を使うかは縛らない(ステージ1 のこの Mac の失敗の 1 行と数が混ざらないよう、
 *   この試験は `.tmux-machine-note`・`.tmux-machine-reason` で探す)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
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
import type { Bookmark } from '$lib/bookmarks';
import { TMUX_EMPTY_MESSAGE, TMUX_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';
import * as dashboardTmux from '$lib/dashboard-tmux';
import { CANT_CONNECT_NOTE, CANT_READ_NOTE, CONNECTING_NOTE, SSH_BADGE } from '$lib/agents/snapshot';
import Dashboard from './Dashboard.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';
import { windowState } from '../stores/window-state.svelte';

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

const consts = dashboardTmux as unknown as Record<string, unknown>;
/** 10 秒(未実装のうちは undefined → 下の試験が NaN で進まないよう 10_000 を仮に使う。値そのものは unit の試験が見る)。 */
const REMOTE_INTERVAL = typeof consts.REMOTE_TMUX_REFRESH_INTERVAL_MS === 'number' ? (consts.REMOTE_TMUX_REFRESH_INTERVAL_MS as number) : 10_000;
const NOT_INSTALLED = 'tmux is not installed on this machine.';
const ADD_LABEL = 'Add SSH Machine…';

type Handler = (e: { payload: unknown }) => void;
const handlers: Record<string, Handler[]> = {};
let storeHandlers: Handler[] | null = null;

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const AURORA = 'file:///Users/x/aurora';
const BETA = 'file:///Users/x/beta';
const WORK = 'work';
const NAS = 'alice@nas:2222';
const WORK_APP = 'ssh://work/srv/app';
const WORK_HOME = 'ssh://work/home/me';
const NAS_NOTES = 'ssh://alice@nas:2222/home/alice/notes';
const NAS_HOME_ROOT = 'ssh://alice@nas:2222/home/alice';
const HISTORY: string[] = [AURORA, WORK_APP, BETA, NAS_NOTES, 'ssh://other/x'];
const BOOKMARKS: Bookmark[] = [
	{ uri: AURORA, kind: 'folder' },
	{ uri: WORK_HOME, kind: 'folder' },
];
const LOCAL_ROOTS = [AURORA, BETA];
const WORK_ROOTS = [WORK_HOME, WORK_APP];
const NAS_ROOTS = [NAS_NOTES];

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Group = { root: string; name: string; path: string; rows: Row[] };
type Phase = { kind: 'cant_connect' | 'cant_read'; reason: string };

const LOCAL_MAIN: Row = { id: '$1', name: 'main', title: 'zsh', folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };
const LOCAL_TOOLS: Row = { id: '$2', name: 'tools', title: null, folder: 'bin', opened: 'none', activity: 900, age: '1 h ago' };
const WORK_MAIN: Row = { id: '$1', name: 'main', title: 'vim', folder: '.', opened: 'none', activity: 2000, age: 'just now' };
const WORK_NOTES: Row = { id: '$5', name: 'my notes', title: null, folder: 'docs', opened: 'elsewhere', activity: 1500, age: '2 min ago' };
const NAS_MAIN: Row = { id: '$3', name: 'nas-main', title: null, folder: '.', opened: 'none', activity: 100, age: '2 h ago' };

const LOCAL_GROUPS: Group[] = [{ root: AURORA, name: 'aurora', path: '~/aurora', rows: [LOCAL_MAIN, LOCAL_TOOLS] }];
const WORK_GROUPS: Group[] = [{ root: WORK_APP, name: 'app', path: '/srv/app', rows: [WORK_MAIN, WORK_NOTES] }];
const NAS_GROUPS: Group[] = [{ root: NAS_HOME_ROOT, name: 'alice', path: '~', rows: [NAS_MAIN] }];

const localListing = (groups: Group[]) => ({ available: true, remote: false, defaultName: 'x', rows: [], groups });
const remoteListing = (groups: Group[] | undefined, extra: Record<string, unknown> = {}) => ({
	available: true,
	remote: false,
	defaultName: '',
	rows: [],
	...(groups === undefined ? {} : { groups }),
	...extra,
});
const failing = (phase: Phase) => remoteListing(undefined, { remoteFailure: phase });

type RootPayload = { root_uri: string; entries: unknown[]; document_retained: boolean };
type Answer = () => unknown;

let history: string[] = [];
let localResponse: Answer = () => localListing(LOCAL_GROUPS);
let remoteResponses: Record<string, Answer> = {};
let revealResponse: boolean = false;

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'tmux_list': {
				const host = args?.host;
				if (host === undefined) return JSON.parse(JSON.stringify(localResponse() ?? null));
				const answer = remoteResponses[String(host)];
				if (!answer) return null;
				const value = await answer();
				return JSON.parse(JSON.stringify(value ?? null));
			}
			case 'tmux_reveal':
				return revealResponse;
			case 'set_root':
				return { root_uri: String(args?.uri), entries: [], document_retained: false } satisfies RootPayload;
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
const localListCalls = () => argsOf('tmux_list').filter((a) => a !== undefined && !('host' in a));
const remoteListCalls = (host: string) => argsOf('tmux_list').filter((a) => a?.host === host);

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
	const onOpenTmux = vi.fn((_session: string, _detachOthers: boolean) => {});
	const onRevealLocalTmux = vi.fn((_session: string) => false);
	const onOpenRemoteTmux = vi.fn((_host: string, _session: string, _detachOthers: boolean) => {});
	const onRevealRemoteTmux = vi.fn((_host: string, _session: string) => false);
	const onAddSshMachine = vi.fn(() => {});
	const props = {
		error: null,
		currentRoot: null,
		onOpened,
		onClose: vi.fn(),
		onPickFolder: vi.fn(),
		onOpenTmux,
		onRevealLocalTmux,
		onOpenRemoteTmux,
		onRevealRemoteTmux,
		onAddSshMachine,
		remoteHosts: [WORK, NAS],
		...extra,
	};
	return { props, onOpened, onOpenTmux, onRevealLocalTmux, onOpenRemoteTmux, onRevealRemoteTmux, onAddSshMachine };
}

async function mountDashboard(extra: Record<string, unknown> = {}) {
	const made = makeProps(extra);
	const result = render(Dashboard, { props: made.props as unknown as DashboardProps });
	await settle();
	await settle();
	return { ...result, ...made };
}

const tmuxSection = () => document.querySelector<HTMLElement>('section.dashboard-tmux');
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const machines = () => [...(tmuxSection()?.querySelectorAll<HTMLElement>('.tmux-remote-machine') ?? [])];
const machine = (host: string) => {
	const found = machines().filter((m) => m.dataset.host === host);
	expect(found, `exactly one .tmux-remote-machine[data-host=${host}] (found ${machines().map((m) => m.dataset.host).join(', ')})`).toHaveLength(1);
	return found[0]!;
};
const machineHeading = (host: string) => {
	const found = machine(host).querySelectorAll<HTMLButtonElement>('button.tmux-machine-heading');
	expect(found, `one machine heading in ${host}`).toHaveLength(1);
	expect(found[0]!.dataset.host).toBe(host);
	return found[0]!;
};
const noteOf = (host: string) => textOf(machine(host).querySelector('.tmux-machine-note'));
const reasonOf = (host: string) => textOf(machine(host).querySelector('.tmux-machine-reason'));
const allRows = () => [...(tmuxSection()?.querySelectorAll<HTMLButtonElement>('button.tmux-session-row') ?? [])];
const localRow = (name: string) => {
	const found = allRows().filter((r) => r.dataset.session === name && r.dataset.host === undefined);
	expect(found, `one local row ${name}`).toHaveLength(1);
	return found[0]!;
};
const remoteRow = (host: string, name: string) => {
	const found = allRows().filter((r) => r.dataset.session === name && r.dataset.host === host);
	expect(found, `one row ${name} on ${host}`).toHaveLength(1);
	expect(machine(host).contains(found[0]!), `the row sits under ${host}`).toBe(true);
	return found[0]!;
};
const remoteNames = (host: string) => [...machine(host).querySelectorAll<HTMLButtonElement>('button.tmux-session-row')].map((r) => r.dataset.session);
const groupHeading = (root: string) => {
	const found = [...(tmuxSection()?.querySelectorAll<HTMLButtonElement>('button.tmux-group-heading') ?? [])].filter((b) => b.title === root);
	expect(found, `one group heading ${root}`).toHaveLength(1);
	return found[0]!;
};
const addButton = () => {
	const found = [...(tmuxSection()?.querySelectorAll<HTMLButtonElement>('button') ?? [])].filter((b) => textOf(b) === ADD_LABEL);
	expect(found, `one ${ADD_LABEL} button in the tmux section`).toHaveLength(1);
	return found[0]!;
};
const active = () => document.activeElement as HTMLElement | null;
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
	localResponse = () => localListing(LOCAL_GROUPS);
	remoteResponses = {
		[WORK]: () => remoteListing(WORK_GROUPS, { home: '/home/me' }),
		[NAS]: () => remoteListing(NAS_GROUPS, { home: '/home/alice' }),
	};
	revealResponse = false;
	installInvoke();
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
// AC-98-8・契約12: マシンの見出しと一覧
// ---------------------------------------------------------------------------

describe('AC-98-8・契約12: This Mac の後に登録の順でマシン。見出しにホスト名と小さな ssh', () => {
	it('マシンは This Mac の組の後・登録の順。見出しはホスト名と ssh', async () => {
		await mountDashboard();
		expect(machines().map((m) => m.dataset.host)).toEqual([WORK, NAS]);
		const localGroup = groupHeading(AURORA);
		expect(localGroup.compareDocumentPosition(machine(WORK)) & Node.DOCUMENT_POSITION_FOLLOWING, 'after This Mac').toBeTruthy();
		for (const host of [WORK, NAS]) {
			const heading = machineHeading(host);
			expect(textOf(heading)).toContain(host);
			expect(textOf(heading)).toContain(SSH_BADGE);
			expect(heading.getAttribute('tabindex'), 'a heading is pressed with the mouse (like group headings)').toBe('-1');
		}
	});

	it('マシンごとに tmux_list({ showAll: true, roots: そのマシンの ssh:// のルート, host }) を 1 回。この Mac の呼び出しは今のまま', async () => {
		await mountDashboard();
		expect(localListCalls()).toEqual([{ showAll: true, roots: LOCAL_ROOTS }]);
		expect(remoteListCalls(WORK)).toEqual([{ showAll: true, roots: WORK_ROOTS, host: WORK }]);
		expect(remoteListCalls(NAS)).toEqual([{ showAll: true, roots: NAS_ROOTS, host: NAS }]);
		for (const args of argsOf('tmux_list')) {
			if (args && 'host' in args) expect(Object.keys(args).sort()).toEqual(['host', 'roots', 'showAll']);
		}
		const order = invokeMock.mock.calls.map((c) => c[0]).filter((n) => n === 'list_history' || n === 'tmux_list');
		expect(order[0], 'the roots include Recent Folders: the history is read first').toBe('list_history');
	});

	it('組と行はマシンの下に答えの並びのまま。行には data-host、この Mac の同じ名前の行とは別', async () => {
		await mountDashboard();
		expect(remoteNames(WORK)).toEqual(['main', 'my notes']);
		expect(remoteNames(NAS)).toEqual(['nas-main']);
		expect(machine(WORK).contains(groupHeading(WORK_APP))).toBe(true);
		expect(textOf(groupHeading(WORK_APP))).toContain('app');
		expect(localRow('main')).not.toBe(remoteRow(WORK, 'main'));
		expect(machine(WORK).contains(localRow('main')), 'the local main is not under work').toBe(false);
		expect(textOf(remoteRow(WORK, 'main'))).toContain('vim');
	});

	it('登録が 0 ならマシンは出ず、リモートの tmux_list も呼ばない(この Mac は今のまま)', async () => {
		await mountDashboard({ remoteHosts: [] });
		expect(machines()).toHaveLength(0);
		expect(argsOf('tmux_list').filter((a) => a && 'host' in a)).toHaveLength(0);
		expect(localListCalls()).toHaveLength(1);
	});

	it('tmux が無いマシンは tmux is not installed on this machine.・セッションが無いマシンは No tmux sessions.', async () => {
		remoteResponses[WORK] = () => remoteListing(undefined, { available: false });
		remoteResponses[NAS] = () => remoteListing([], { home: '/home/alice' });
		await mountDashboard();
		expect(textOf(machine(WORK))).toContain(NOT_INSTALLED);
		expect(textOf(machine(NAS))).toContain(TMUX_EMPTY_MESSAGE);
		expect(remoteNames(WORK)).toEqual([]);
		expect(textOf(machine(WORK))).not.toContain(TMUX_EMPTY_MESSAGE);
	});
});

// ---------------------------------------------------------------------------
// 契約13: 失敗の 1 行と薄く出す前の一覧
// ---------------------------------------------------------------------------

describe('契約13: つながらない・読めないときの見出しの 1 行(要件94 の文言)と最後の一覧', () => {
	it('答えが来るまでは Connecting…', async () => {
		const gate = deferred<unknown>();
		remoteResponses[WORK] = () => gate.promise;
		await mountDashboard();
		expect(noteOf(WORK)).toContain(CONNECTING_NOTE);
		expect(noteOf(NAS), 'a machine that was read has no note').toBe('');
		gate.resolve(remoteListing(WORK_GROUPS, { home: '/home/me' }));
		await settle();
		expect(noteOf(WORK)).toBe('');
	});

	it('最初の読みでつながらない → Can\'t connect(as of なし)と理由の 1 行。行は無い', async () => {
		remoteResponses[WORK] = () => failing({ kind: 'cant_connect', reason: 'Connection timed out.' });
		await mountDashboard();
		expect(noteOf(WORK)).toContain(CANT_CONNECT_NOTE);
		expect(noteOf(WORK)).not.toContain('as of');
		expect(reasonOf(WORK)).toContain('Connection timed out.');
		expect(remoteNames(WORK)).toEqual([]);
		expect(machine(WORK).dataset.stale).toBeUndefined();
		expect(remoteNames(NAS), 'one failing machine does not hide the others').toEqual(['nas-main']);
	});

	it('invoke の失敗(文字列)もつながらないとして 1 行', async () => {
		remoteResponses[WORK] = () => Promise.reject('ssh: Could not resolve hostname work');
		await mountDashboard();
		expect(noteOf(WORK)).toContain(CANT_CONNECT_NOTE);
		expect(reasonOf(WORK)).toContain('Could not resolve hostname work');
	});

	it('読めていた後に失敗 → Can\'t connect · as of HH:MM(読めた時刻)・前の行を残して data-stale。次に読めたら戻る', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 11, 10, 9, 5, 0));
		const { props } = makeProps({ tmuxActive: true });
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(remoteNames(WORK)).toEqual(['main', 'my notes']);
		expect(machine(WORK).dataset.stale).toBeUndefined();

		remoteResponses[WORK] = () => failing({ kind: 'cant_connect', reason: 'Connection timed out.' });
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		await settleFake();
		expect(remoteListCalls(WORK).length).toBeGreaterThanOrEqual(2);
		expect(noteOf(WORK)).toContain(`${CANT_CONNECT_NOTE} · as of 09:05`);
		expect(reasonOf(WORK)).toContain('Connection timed out.');
		expect(remoteNames(WORK), 'the last good list stays').toEqual(['main', 'my notes']);
		expect(machine(WORK).dataset.stale, 'shown faded').toBeDefined();

		remoteResponses[WORK] = () => failing({ kind: 'cant_read', reason: 'Could not read tmux sessions on work. The output has no end mark.' });
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		await settleFake();
		expect(noteOf(WORK)).toContain(`${CANT_READ_NOTE} · as of 09:05`);

		remoteResponses[WORK] = () => remoteListing([WORK_GROUPS[0]!], { home: '/home/me' });
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		await settleFake();
		expect(noteOf(WORK)).toBe('');
		expect(reasonOf(WORK)).toBe('');
		expect(machine(WORK).dataset.stale).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// 契約13: 取り直し(マシンごとに 10 秒・前の実行が終わる前に次を始めない・隠れたら止める)
// ---------------------------------------------------------------------------

describe('契約13: マシンごとに 10 秒ごとに取り直す', () => {
	it('tmuxActive を渡さない(既定 false)→ mount の 1 回だけ', async () => {
		vi.useFakeTimers();
		const { props } = makeProps();
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(remoteListCalls(WORK)).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL * 3);
		expect(remoteListCalls(WORK)).toHaveLength(1);
		expect(remoteListCalls(NAS)).toHaveLength(1);
	});

	it('true の間はマシンごとに 10 秒ごと(この Mac は 2 秒ごとのまま)', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		expect(remoteListCalls(WORK)).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(localListCalls().length, 'This Mac every 2 s').toBeGreaterThanOrEqual(2);
		expect(remoteListCalls(WORK), 'not every 2 s').toHaveLength(1);
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL - TMUX_REFRESH_INTERVAL_MS - 1);
		expect(remoteListCalls(WORK)).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(remoteListCalls(WORK)).toHaveLength(2);
		expect(remoteListCalls(NAS)).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		expect(remoteListCalls(WORK)).toHaveLength(3);
		for (const args of remoteListCalls(WORK)) expect(args).toEqual({ showAll: true, roots: WORK_ROOTS, host: WORK });
	});

	it('答えを待っているマシンには次を投げない。ほかのマシンとこの Mac は止まらない', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		const slow = deferred<unknown>();
		remoteResponses[WORK] = () => slow.promise;
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		expect(remoteListCalls(WORK), 'the second read is pending').toHaveLength(2);
		const localBefore = localListCalls().length;
		const nasBefore = remoteListCalls(NAS).length;
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL * 3);
		expect(remoteListCalls(WORK), 'nothing stacks up behind a slow machine').toHaveLength(2);
		expect(remoteListCalls(NAS).length, 'the other machine goes on').toBeGreaterThanOrEqual(nasBefore + 3);
		expect(localListCalls().length, 'This Mac goes on').toBeGreaterThan(localBefore);
		await rerender({ ...props, tmuxActive: false } as unknown as DashboardProps);
		await settleFake();
		await rerender({ ...props, tmuxActive: true } as unknown as DashboardProps);
		await settleFake();
		expect(remoteListCalls(WORK), 'coming to the front does not stack one either').toHaveLength(2);
		expect(remoteNames(WORK), 'the list before stays while waiting').toEqual(['main', 'my notes']);

		remoteResponses[WORK] = () => remoteListing(WORK_GROUPS, { home: '/home/me' });
		slow.resolve(remoteListing(WORK_GROUPS, { home: '/home/me' }));
		await settleFake();
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		expect(remoteListCalls(WORK).length, 'reading goes on once it answered').toBeGreaterThanOrEqual(3);
	});

	it('窓が前面でない(tmuxActive false)と止まり、true に戻るとすぐ 1 回', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		await rerender({ ...props, tmuxActive: false } as unknown as DashboardProps);
		await settleFake();
		const stopped = remoteListCalls(WORK).length;
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL * 5);
		expect(remoteListCalls(WORK), 'not polled in the background').toHaveLength(stopped);
		await rerender({ ...props, tmuxActive: true } as unknown as DashboardProps);
		await settleFake();
		expect(remoteListCalls(WORK), 'read right away when it comes to the front').toHaveLength(stopped + 1);
		expect(remoteListCalls(NAS).length).toBeGreaterThanOrEqual(stopped + 1);
	});

	it('unmount(Dashboard が隠れる)で止まる', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { unmount } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL);
		expect(remoteListCalls(WORK).length).toBeGreaterThanOrEqual(2);
		unmount();
		const before = argsOf('tmux_list').length;
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL * 3);
		expect(argsOf('tmux_list')).toHaveLength(before);
	});

	it('登録が増えたマシンはすぐ読み、外れたマシンは消えて読まない', async () => {
		vi.useFakeTimers();
		const { props } = makeProps({ tmuxActive: true });
		const { rerender } = render(Dashboard, { props: props as unknown as DashboardProps });
		await settleFake();
		remoteResponses['mac-mini'] = () => remoteListing([], { home: '/Users/me' });
		await rerender({ ...props, remoteHosts: [WORK, 'mac-mini'] } as unknown as DashboardProps);
		await settleFake();
		expect(remoteListCalls('mac-mini')).toHaveLength(1);
		expect(remoteListCalls('mac-mini')[0]).toEqual({ showAll: true, roots: [], host: 'mac-mini' });
		expect(machines().map((m) => m.dataset.host)).toEqual([WORK, 'mac-mini']);
		const nasCalls = remoteListCalls(NAS).length;
		await vi.advanceTimersByTimeAsync(REMOTE_INTERVAL * 3);
		expect(remoteListCalls(NAS), 'a removed machine is not read any more').toHaveLength(nasCalls);
	});
});

// ---------------------------------------------------------------------------
// AC-98-9・契約14: リモートの行を押す
// ---------------------------------------------------------------------------

describe('AC-98-9・契約14: リモートの行を押す=開いていればそのタブ、無ければ ssh の root に替えてから tmux のタブ', () => {
	it('onRevealRemoteTmux が true → tmux_reveal・set_root・onOpened・onOpenRemoteTmux を呼ばない', async () => {
		const onRevealRemoteTmux = vi.fn((_host: string, _session: string) => true);
		const { onOpened, onOpenRemoteTmux, onOpenTmux } = await mountDashboard({ onRevealRemoteTmux });
		invokeMock.mockClear();
		await fireEvent.click(remoteRow(WORK, 'main'));
		await settle();
		expect(onRevealRemoteTmux).toHaveBeenCalledWith(WORK, 'main');
		expect(callsOf('tmux_reveal')).toHaveLength(0);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenRemoteTmux).not.toHaveBeenCalled();
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('false → tmux_reveal({ session, host }) → set_root(組の ssh の root)→ onOpened → onOpenRemoteTmux(host, 名前, false)', async () => {
		const { onOpened, onOpenRemoteTmux, onOpenTmux, onRevealLocalTmux, onRevealRemoteTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(remoteRow(WORK, 'my notes'));
		await settle();
		expect(onRevealRemoteTmux).toHaveBeenCalledWith(WORK, 'my notes');
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'my notes', host: WORK }]);
		expect(argsOf('set_root')).toEqual([{ uri: WORK_APP }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpenRemoteTmux).toHaveBeenCalledTimes(1);
		expect(onOpenRemoteTmux).toHaveBeenCalledWith(WORK, 'my notes', false);
		expect(onOpened.mock.invocationCallOrder[0]!).toBeLessThan(onOpenRemoteTmux.mock.invocationCallOrder[0]!);
		expect(onOpenTmux, 'never the local tmux').not.toHaveBeenCalled();
		expect(onRevealLocalTmux).not.toHaveBeenCalled();
	});

	it('tmux_reveal が true(ほかの窓で開いている)→ root を替えない', async () => {
		revealResponse = true;
		const { onOpened, onOpenRemoteTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(remoteRow(NAS, 'nas-main'));
		await settle();
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'nas-main', host: NAS }]);
		expect(callsOf('set_root')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(onOpenRemoteTmux).not.toHaveBeenCalled();
	});

	it('この Mac の同じ名前の行は今までどおり(host を付けない)', async () => {
		const { onOpenTmux, onOpenRemoteTmux, onRevealLocalTmux, onRevealRemoteTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(localRow('main'));
		await settle();
		expect(onRevealLocalTmux).toHaveBeenCalledWith('main');
		expect(onRevealRemoteTmux).not.toHaveBeenCalled();
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'main' }]);
		expect(argsOf('set_root')).toEqual([{ uri: AURORA }]);
		expect(onOpenTmux).toHaveBeenCalledWith('main', false);
		expect(onOpenRemoteTmux).not.toHaveBeenCalled();
	});

	it('右クリックは Open・Open and Detach Others の 2 つ(End Session… は無い)。Detach Others → onOpenRemoteTmux(host, 名前, true)', async () => {
		const { onOpenRemoteTmux } = await mountDashboard();
		await rightClick(remoteRow(WORK, 'main'));
		expect(menuLabels()).toEqual(['Open', 'Open and Detach Others']);
		invokeMock.mockClear();
		await fireEvent.click(menuItem('Open and Detach Others'));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: WORK_APP }]);
		expect(onOpenRemoteTmux).toHaveBeenCalledWith(WORK, 'main', true);
		expect(callsOf('tmux_kill_session')).toHaveLength(0);
	});

	it('組の見出しを押す → その ssh の root を開くだけ', async () => {
		const { onOpened, onOpenRemoteTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(groupHeading(NAS_HOME_ROOT));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: NAS_HOME_ROOT }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(callsOf('tmux_reveal')).toHaveLength(0);
		expect(onOpenRemoteTmux).not.toHaveBeenCalled();
	});
});

describe('契約15: マシンの見出しを押す → そのマシンの home を root で開く', () => {
	it('読めていれば ssh://<host><home>', async () => {
		const { onOpened, onOpenRemoteTmux } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(machineHeading(WORK));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://work/home/me' }]);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpenRemoteTmux).not.toHaveBeenCalled();
		expect(callsOf('tmux_reveal')).toHaveLength(0);
	});

	it('まだ読めていなければ ssh://<host>/~', async () => {
		remoteResponses[NAS] = () => failing({ kind: 'cant_connect', reason: 'Connection timed out.' });
		await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(machineHeading(NAS));
		await settle();
		expect(argsOf('set_root')).toEqual([{ uri: 'ssh://alice@nas:2222/~' }]);
	});
});

// ---------------------------------------------------------------------------
// AC-98-7・契約11: Add SSH Machine…
// ---------------------------------------------------------------------------

describe('AC-98-7・契約11: 区画の見出しの Add SSH Machine…', () => {
	it('押すと onAddSshMachine(シートはページが開く)。Dashboard は設定を読み書きしない', async () => {
		const { onAddSshMachine } = await mountDashboard();
		invokeMock.mockClear();
		await fireEvent.click(addButton());
		await settle();
		expect(onAddSshMachine).toHaveBeenCalledTimes(1);
		expect(callsOf('agents_set_remote_hosts')).toHaveLength(0);
		expect(addButton().getAttribute('tabindex'), 'not a Tab stop (the keyboard way is File ▸ SSH Machines…)').toBe('-1');
		const header = tmuxSection()!.querySelector('h2.section-header');
		expect(header).not.toBeNull();
		expect(addButton().compareDocumentPosition(tmuxSection()!.querySelector('.tmux-group')!) & Node.DOCUMENT_POSITION_FOLLOWING, 'by the heading, before the groups').toBeTruthy();
	});

	it('登録が 0 でも出る(最初の 1 台を足す入口)', async () => {
		await mountDashboard({ remoteHosts: [] });
		expect(addButton()).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// 契約9(ステージ1)にリモートの行を足す
// ---------------------------------------------------------------------------

describe('キーボード: リモートの行もステージ1 の roving に入る', () => {
	it('区画の止まり先は 1 つ。↓ でこの Mac からマシンの行へ・マシンをまたぐ', async () => {
		await mountDashboard();
		expect(tmuxSection()!.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
		localRow('tools').focus();
		await fireEvent.keyDown(active()!, { key: 'ArrowDown' });
		await tick();
		expect(active()?.dataset.session).toBe('main');
		expect(active()?.dataset.host, 'into work (not the local main)').toBe(WORK);
		await fireEvent.keyDown(active()!, { key: 'ArrowDown' });
		await tick();
		await fireEvent.keyDown(active()!, { key: 'ArrowDown' });
		await tick();
		expect(active()?.dataset.host).toBe(NAS);
		expect(allRows().filter((r) => r.tabIndex === 0)).toEqual([active()]);
		await fireEvent.keyDown(active()!, { key: 'ArrowUp' });
		await tick();
		expect(active()?.dataset.session).toBe('my notes');
	});

	it('Return でリモートの行を開く', async () => {
		const { onOpenRemoteTmux } = await mountDashboard();
		const user = userEvent.setup();
		remoteRow(WORK, 'main').focus();
		invokeMock.mockClear();
		await user.keyboard('{Enter}');
		await settle();
		expect(argsOf('tmux_reveal')).toEqual([{ session: 'main', host: WORK }]);
		expect(onOpenRemoteTmux).toHaveBeenCalledWith(WORK, 'main', false);
	});
});

// ---------------------------------------------------------------------------
// 周回3(code-review 1)— Machines のシートが上に開いている間、Escape は Dashboard を閉じない
// ---------------------------------------------------------------------------
//
// 契約(test-writer 決定 2026-12-10): prop `sheetOpen?: boolean`(既定 false)。true の間、Dashboard の window の capture 段の
// Escape は何もしない(onClose を呼ばない・preventDefault も stopPropagation もしない=シートの Escape に届く)。false なら今までどおり。
// ページはシートを出す条件をそのまま渡す(dashboard-tmux-remote.req98c.page-wiring.acceptance.test.ts)。

describe('code-review 1: sheetOpen の間、Escape は Dashboard を閉じない', () => {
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
