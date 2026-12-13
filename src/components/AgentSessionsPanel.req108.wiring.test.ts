/**
 * 要件108 ステージ2(ssh の root の窓の Agents のパネル)の受け入れテスト — 部品 `AgentSessionsPanel.svelte` の配線
 * (docs/requirements/req-108.md 契約11〜14・16 / AC-108-8・9・10 の部品の側。component プロジェクト・JSDOM)。
 * 純関数と +page.svelte の配線は src/lib/agents/agent-panel.req108.acceptance.test.ts、Rust の側は src-tauri/tests/acceptance_req108b.rs。
 *
 * **実装の前に赤になる理由**: パネルは ssh の root で行を出さない(`{#if listing && !remote}`)・「+」を灰色にする(`disabled={remote}`)・
 * `openLaunchMenu` を断る。答えの `host` を `onOpenTmux` に渡さない。ssh の root を 5 秒ごとに取り直さない・押した直後と作った直後に
 * 取り直さない。読めないとき前の行を残す。`windowFocused` を受けない。
 *
 * ## 実装への契約(test-writer 決定 2026-12-13)
 * props(足すもの):
 * ```ts
 * onOpenTmux?: (session: string, detachOthers: boolean, host?: string) => void;  // host は ssh の root のときだけ(無ければ渡さない)
 * windowFocused?: boolean;   // 窓が前面か(既定 true)。ssh の root の 5 秒の取り直しは active && windowFocused の間だけ
 * ```
 * - ssh の root かどうかは `rootUri`(`ssh://` で始まる)で決める(最初の読みが答える前から。ステージ1 の TmuxPanel のレビュー指摘 1 と同じ)
 * - ssh の root(契約11): Rust の答え(`agent_panel_list`)の行を手元と同じ形で出す(`agents-row-<key>`・空なら `agents-empty`)。
 *   `Agents are not available for remote folders.` は出さない。「+」(`agents-new`)は押せる・`openLaunchMenu()` でメニューが出る
 * - 押す(契約12): `agent_panel_open({ key })` の答えが `{ action: 'tmux', session, host }` → `onOpenTmux(session, detachOthers, host)`。
 *   attach → `onOpenAttach(id, name)`。notice → `agents-click-notice`。右クリックの Copy Folder Path は `listing.home`(リモートのホーム)で戻す
 * - 「+」(契約13): `agent_panel_new_session({ kind, name })` の答え `{ id, name, host }` → `onOpenTmux(name, false, host)`
 * - 取り直し(契約14=契約7): ssh の root は `TMUX_REMOTE_REFRESH_INTERVAL_MS`(5 秒)ごと・`active && windowFocused` の間だけ。
 *   前の `agent_panel_list` が答える前に次を始めない。押した直後・作った直後はすぐ取り直す。ssh の root では `AGENTS_SNAPSHOT_EVENT` で
 *   取り直さない(Agents の窓の一覧とは別に読む)。root が替わったら前の行を出さない
 * - 失敗(契約14=契約8): 答えの `failure`・`invoke` の失敗 → 行の代わりにその 1 行(1 回だけ)・行も空の文言も出さない・「+」は灰色・
 *   `openLaunchMenu()` でメニューは出ない。最後に読めた行は消す
 * - 手元の root は今のまま(5 秒の取り直しはしない・AGENTS_SNAPSHOT_EVENT で取り直す・host を渡さない)
 *
 * ## 実装への契約の追記(直しの周・test-writer 2026-12-13。/code-review の指摘1・3)
 * - 指摘1(取り直しの間): ssh の root の読みの途中に来た 5 秒のタイマーは、次の読みを予約しない(捨てる)。読みが 5 秒より長くかかっても、
 *   終わった直後には読まず、次のタイマーで読む(`setInterval` のままでも、終わってから `setTimeout(5 秒)` でもよい。
 *   テストは「終わった直後と 1.5 秒後には読まない・終わってから 5 秒の内に 1 回だけ読む」で見る)。
 *   操作の直後の読み(押した・作った・表に出し直した=active が真に戻った・窓が前面に戻った)だけは、読みの途中なら終わった後に 1 回読む
 *   (いくつ重なっても 1 回)。その「終わった後の 1 回」は、終わったときに `sshRoot && active && windowFocused` のときだけ
 *   (隠した・ほかのアプリに移った後は読まない)。手元の root の振る舞いは変えない
 * - 指摘3(root の替わり): `createSession`(`agent_panel_new_session`)と `open()`(`agent_panel_open`)で、Rust の答えを待つ間に ssh の root から
 *   root が替わったら(別のマシン・同じマシンの別のフォルダ・手元の root のどれでも)、答えが来ても `onOpenTmux`・`onOpenAttach` を呼ばない。
 *   たとえば await の前に `rootUri`(か root が替わるたびに増える値)を控え、答えが来たときに変わっていたら捨てる。今の `generation` は
 *   読みのたびに増えるので、そのままは使えない(答えを待つ間に 5 秒の読みが入っても、root が同じなら今のまま開く=テストで見る)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

type AnyRow = Record<string, unknown> & { key: string };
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
	worktrees?: Record<string, string>;
};

const NOW = 1_796_800_000_000;
const HOST = 'alice@mini:2222';
const ROOT = `ssh://${HOST}/home/alice/notes`;
const FAILURE = 'Could not connect to alice@mini:2222: Connection refused';

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'other', tty: null },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/notes',
		session_id: null,
		pid: 700,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

const R_TMUX = row(`remote:${HOST}:pid:700`, {
	origin: { place: 'tmux', tty: null, session: 'coo' },
	status: { kind: 'working', progress: 40 },
	display: { symbol: '●', label: 'Working', detail: '40%' },
	name: 'fix-tests',
	cwd: '~/notes',
});
const R_BG = row(`remote:${HOST}:bg:d14cba8b`, {
	origin: { place: 'background', tty: null },
	name: 'nightly',
	cwd: '~/notes/docs',
	pid: null,
	session_id: 'sid-d14cba8b',
});
const R_OTHER = row(`remote:${HOST}:pid:820`, { origin: { place: 'other', tty: null }, name: 'outside', cwd: '~/notes/sub', pid: 820 });
const LOCAL = row('pid:4101', { origin: { place: 'tmux', tty: 'ttys031', session: 'coo' }, cwd: '~/work/vellis', pid: 4101 });

function remoteListing(over: Partial<Listing> = {}): Listing {
	return {
		rows: [R_TMUX, R_BG, R_OTHER],
		rootDisplay: '~/notes',
		home: '/home/alice',
		remote: true,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'notes',
		worktrees: {},
		...over,
	};
}

function localListing(): Listing {
	return {
		rows: [LOCAL],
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
}

let listing: Listing;
let listError: string | null = null;
let openAnswer: unknown = { action: 'shown' };
let newSessionAnswer: (args: Record<string, unknown> | undefined) => unknown = (args) => ({ id: '$11', name: String(args?.name), host: HOST });
/** 真の間、agent_panel_list は答えを止めておく(releaseList で答える)。 */
let holdList = false;
const heldLists: Array<() => void> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') {
		const answer = () => {
			if (listError) throw listError;
			return JSON.parse(JSON.stringify(listing));
		};
		if (holdList) return new Promise((resolve, reject) => heldLists.push(() => {
			try {
				resolve(answer());
			} catch (err) {
				reject(err);
			}
		}));
		return answer();
	}
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'agent_panel_new_session') return newSessionAnswer(args);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async (event: string, cb: (event: { payload: unknown }) => void) => {
		const list = handlers.get(event) ?? [];
		list.push(cb);
		handlers.set(event, list);
		return () => {
			handlers.set(
				event,
				(handlers.get(event) ?? []).filter((h) => h !== cb)
			);
		};
	}),
	emit: vi.fn(async () => undefined),
}));

import AgentSessionsPanel from './AgentSessionsPanel.svelte';
import { AGENTS_PANEL_EMPTY_MESSAGE, AGENTS_PANEL_REMOTE_MESSAGE, agentPanelRowView } from '$lib/agents/agent-panel';
import { AGENTS_SNAPSHOT_EVENT, type AgentRow } from '$lib/agents/snapshot';
import { TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

const INTERVAL = 5000;

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const listCalls = () => of('agent_panel_list');
const rowEls = () => [...document.querySelectorAll('[data-testid^="agents-row-"]')];
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const plus = () => screen.getByTestId('agents-new') as HTMLButtonElement;
/** パネルの中で、その文字だけの 1 行(role="status")の数。 */
const linesSaying = (s: string) => [...document.querySelectorAll('[role="status"]')].filter((el) => text(el) === s).length;

type OnOpenTmux = (session: string, detachOthers: boolean, host?: string) => void;
type Props = Partial<{
	rootUri: string | null;
	active: boolean;
	windowFocused: boolean;
	onOpenTmux: OnOpenTmux;
	onOpenAttach: (sessionId: string, name: string) => void;
}>;

function mount(props: Props = {}) {
	const onOpenTmux = props.onOpenTmux ?? vi.fn();
	const onOpenAttach = props.onOpenAttach ?? vi.fn();
	const all = { rootUri: ROOT, active: true, windowFocused: true, onOpenTmux, onOpenAttach, ...props };
	const result = render(AgentSessionsPanel, { props: all as never });
	return {
		...result,
		onOpenTmux: onOpenTmux as ReturnType<typeof vi.fn>,
		onOpenAttach: onOpenAttach as ReturnType<typeof vi.fn>,
		props: all,
	};
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 偽の時計でも本物の時計でも、マイクロタスクと 0 秒のタイマーを流し切る。 */
async function flush() {
	for (let i = 0; i < 5; i++) {
		if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
		else await new Promise((r) => setTimeout(r, 0));
		await settled();
	}
}

function releaseAll() {
	expect(heldLists.length, 'an agent_panel_list is waiting for its answer').toBeGreaterThan(0);
	while (heldLists.length > 0) heldLists.shift()!();
}

function emitSnapshot() {
	for (const h of handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []) h({ payload: { machines: [] } });
}

beforeEach(() => {
	listing = remoteListing();
	listError = null;
	openAnswer = { action: 'shown' };
	newSessionAnswer = (args) => ({ id: '$11', name: String(args?.name), host: HOST });
	holdList = false;
	heldLists.length = 0;
	calls.length = 0;
	invoke.mockClear();
	handlers.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-108-8(契約11): 行を出す
// ---------------------------------------------------------------------------

describe('AC-108-8: ssh の root の窓は、そのマシンの root の下のエージェントを手元と同じ形で出す', () => {
	it('Rust の答えの行を出す・リモートの 1 行(Agents are not available…)は出さない・「+」は押せる', async () => {
		mount();
		await flush();
		for (const r of [R_TMUX, R_BG, R_OTHER]) {
			const el = screen.getByTestId(`agents-row-${r.key}`);
			const view = agentPanelRowView(r as unknown as AgentRow, '~/notes');
			expect(text(el), r.key).toContain(view.name);
			expect(text(el), r.key).toContain(view.place);
		}
		expect(rowEls()).toHaveLength(3);
		expect(screen.queryByTestId('agents-notice')).toBeNull();
		expect(linesSaying(AGENTS_PANEL_REMOTE_MESSAGE)).toBe(0);
		expect(plus().disabled).toBe(false);
		expect(screen.queryByTestId('agents-empty')).toBeNull();
	});

	it('root の下に無い → 空の文言(手元と同じ)', async () => {
		listing = remoteListing({ rows: [] });
		mount();
		await flush();
		expect(text(screen.getByTestId('agents-empty'))).toBe(AGENTS_PANEL_EMPTY_MESSAGE);
		expect(plus().disabled).toBe(false);
	});

	it('読みの引数は今のまま無し(ホストとパスは Rust が窓の root から取る=契約16)', async () => {
		mount();
		await flush();
		expect(listCalls().length).toBeGreaterThan(0);
		for (const c of listCalls()) expect(c.args ?? {}).toEqual({});
	});
});

// ---------------------------------------------------------------------------
// AC-108-9(契約12): 押したとき
// ---------------------------------------------------------------------------

describe('AC-108-9: 行を押す → agent_panel_open({ key }) の答えで開く(host はリモートの tmux のタブへ)', () => {
	async function press(key: string) {
		await fireEvent.click(screen.getByTestId(`agents-row-${key}`));
		await flush();
	}

	it('tmux の行 → onOpenTmux(session, false, host)。送るのは key だけ', async () => {
		openAnswer = { action: 'tmux', session: 'coo', host: HOST };
		const { onOpenTmux, onOpenAttach } = mount();
		await flush();
		await press(R_TMUX.key);
		const sent = of('agent_panel_open');
		expect(sent).toHaveLength(1);
		expect(sent[0].args).toEqual({ key: R_TMUX.key });
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false, HOST);
		expect(onOpenAttach).not.toHaveBeenCalled();
	});

	it('右クリックの Open and Detach Others → onOpenTmux(session, true, host)', async () => {
		openAnswer = { action: 'tmux', session: 'coo', host: HOST };
		const { onOpenTmux } = mount();
		await flush();
		await fireEvent.contextMenu(screen.getByTestId(`agents-row-${R_TMUX.key}`), { clientX: 10, clientY: 10 });
		await flush();
		await fireEvent.click(menuItem('Open and Detach Others'));
		await flush();
		expect(onOpenTmux).toHaveBeenCalledWith('coo', true, HOST);
	});

	it('Background の行 → onOpenAttach(id, name)', async () => {
		openAnswer = { action: 'attach', id: 'd14cba8b', name: 'nightly', host: HOST };
		const { onOpenTmux, onOpenAttach } = mount();
		await flush();
		await press(R_BG.key);
		expect(onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('ほかの行 → 理由の 1 行。Copy Folder Path はリモートのホームで戻した絶対パス', async () => {
		const line = 'Running in Other — it can’t be shown here.';
		openAnswer = { action: 'notice', text: line };
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		mount();
		await flush();
		await press(R_OTHER.key);
		expect(text(screen.getByTestId('agents-click-notice'))).toBe(line);
		await fireEvent.contextMenu(screen.getByTestId(`agents-row-${R_OTHER.key}`), { clientX: 10, clientY: 10 });
		await flush();
		await fireEvent.click(menuItem('Copy Folder Path'));
		await flush();
		expect(writeText).toHaveBeenCalledWith('/home/alice/notes/sub');
	});

	it('押した直後に一覧をすぐ取り直す(5 秒を待たない)', async () => {
		vi.useFakeTimers();
		openAnswer = { action: 'tmux', session: 'coo', host: HOST };
		mount();
		await flush();
		const before = listCalls().length;
		await fireEvent.click(screen.getByTestId(`agents-row-${R_TMUX.key}`));
		await flush();
		expect(listCalls().length, 'read again right after the press').toBeGreaterThan(before);
	});
});

// ---------------------------------------------------------------------------
// AC-108-10(契約13): 「+」
// ---------------------------------------------------------------------------

describe('AC-108-10: 「+」はリモートの tmux に作って、そのタブを開く', () => {
	async function create(kind: 'Claude Code' | 'Codex') {
		await fireEvent.click(plus());
		await flush();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Claude Code', 'Codex']);
		expect((menuItem('Claude Code') as HTMLButtonElement).disabled).toBe(false);
		expect((menuItem('Codex') as HTMLButtonElement).disabled).toBe(false);
		await fireEvent.click(menuItem(kind));
		await flush();
		const input = screen.getByTestId('agents-name-input') as HTMLInputElement;
		expect(input.value).toBe('notes');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await flush();
	}

	it('Claude Code → agent_panel_new_session({ kind, name }) → onOpenTmux(name, false, host)', async () => {
		const { onOpenTmux } = mount();
		await flush();
		await create('Claude Code');
		const sent = of('agent_panel_new_session');
		expect(sent).toHaveLength(1);
		expect(sent[0].args).toEqual({ kind: 'claude', name: 'notes' });
		expect(onOpenTmux).toHaveBeenCalledWith('notes', false, HOST);
	});

	it('Codex も作れる(ssh の root でも灰色にしない)', async () => {
		const { onOpenTmux } = mount();
		await flush();
		await create('Codex');
		expect(of('agent_panel_new_session')[0].args).toEqual({ kind: 'codex', name: 'notes' });
		expect(onOpenTmux).toHaveBeenCalledWith('notes', false, HOST);
	});

	it('作った直後に一覧をすぐ取り直す', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		await fireEvent.click(plus());
		await flush();
		await fireEvent.click(menuItem('Claude Code'));
		await flush();
		const before = listCalls().length;
		await fireEvent.keyDown(screen.getByTestId('agents-name-input'), { key: 'Enter' });
		await flush();
		expect(of('agent_panel_new_session')).toHaveLength(1);
		expect(listCalls().length, 'read again right after making the session').toBeGreaterThan(before);
	});

	it('作れなかった → 名前の欄に 1 行(タブは開かない)', async () => {
		newSessionAnswer = () => {
			throw 'tmux is not installed on this machine.';
		};
		const { onOpenTmux } = mount();
		await flush();
		await create('Claude Code');
		expect(text(screen.getByTestId('agents-name-error'))).toBe('tmux is not installed on this machine.');
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	it('File ▸ New Agent Session…(openLaunchMenu)でもメニューが出る', async () => {
		const { component } = mount();
		await flush();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await flush();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Claude Code', 'Codex']);
	});
});

// ---------------------------------------------------------------------------
// 契約14(=契約8): つながらない・読めない
// ---------------------------------------------------------------------------

describe('契約14: つながらない・読めない → 行の代わりに 1 行・「+」は灰色・古い行は消す', () => {
	it('答えの failure → その 1 行だけ・行も空の文言も出さない・「+」と openLaunchMenu は効かない', async () => {
		listing = remoteListing({ rows: [], failure: FAILURE });
		const { component } = mount();
		await flush();
		expect(linesSaying(FAILURE), 'the line, once').toBe(1);
		expect(rowEls()).toHaveLength(0);
		expect(screen.queryByTestId('agents-empty')).toBeNull();
		expect(plus().disabled).toBe(true);
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await flush();
		expect(menuItems()).toHaveLength(0);
	});

	it('読めていた後に読めなくなった(invoke の失敗)→ 前の行は消して 1 行', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		expect(rowEls()).toHaveLength(3);
		listError = FAILURE;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls(), 'no stale row to press').toHaveLength(0);
		expect(linesSaying(FAILURE)).toBe(1);
		expect(plus().disabled).toBe(true);
	});

	it('読めていた後に答えが failure になった → 前の行は消して 1 行。また読めたら行が戻る', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		listing = remoteListing({ rows: [], failure: FAILURE });
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls()).toHaveLength(0);
		expect(linesSaying(FAILURE)).toBe(1);
		listing = remoteListing();
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls()).toHaveLength(3);
		expect(linesSaying(FAILURE)).toBe(0);
		expect(plus().disabled).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約14(=契約7): 取り直し
// ---------------------------------------------------------------------------

describe('契約14: 取り直しは 5 秒・表に出ていて窓が前面の間だけ・重ねない', () => {
	it('TMUX_REMOTE_REFRESH_INTERVAL_MS は 5000', () => {
		expect(TMUX_REMOTE_REFRESH_INTERVAL_MS).toBe(INTERVAL);
	});

	it('ssh の root は 5 秒ごとに agent_panel_list', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		const base = listCalls().length;
		expect(base).toBeGreaterThanOrEqual(1);
		await vi.advanceTimersByTimeAsync(2000);
		await flush();
		expect(listCalls(), 'not at 2 s').toHaveLength(base);
		await vi.advanceTimersByTimeAsync(INTERVAL - 2000);
		await flush();
		expect(listCalls(), 'at 5 s').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls(), 'at 10 s').toHaveLength(base + 2);
	});

	it('表に出ていない(active=false)・窓が前面でない(windowFocused=false)間は取り直さない', async () => {
		vi.useFakeTimers();
		const first = mount({ active: false });
		await flush();
		let before = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL * 4);
		await flush();
		expect(listCalls(), 'not while hidden').toHaveLength(before);
		first.unmount();

		mount({ windowFocused: false });
		await flush();
		before = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL * 4);
		await flush();
		expect(listCalls(), 'not while the window is in the back').toHaveLength(before);
	});

	it('窓が前面に戻ると取り直しが続く', async () => {
		vi.useFakeTimers();
		const { rerender, props } = mount({ windowFocused: false });
		await flush();
		await rerender({ ...props, windowFocused: true } as never);
		await flush();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls().length).toBeGreaterThan(before);
	});

	it('前の agent_panel_list が答える前に次を始めない(最初の読みからも)', async () => {
		vi.useFakeTimers();
		holdList = true;
		mount();
		await flush();
		expect(listCalls(), 'the first read').toHaveLength(1);
		await vi.advanceTimersByTimeAsync(INTERVAL * 3);
		await flush();
		expect(listCalls(), 'the first read has not answered: no other read starts').toHaveLength(1);
		holdList = false;
		releaseAll();
		await flush();
		expect(rowEls()).toHaveLength(3);
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls().length, 'after it answered, the reads go on').toBeGreaterThan(1);
	});

	it('ssh の root は AGENTS_SNAPSHOT_EVENT で取り直さない(Agents の窓の一覧とは別に読む)', async () => {
		mount();
		await flush();
		const before = listCalls().length;
		emitSnapshot();
		emitSnapshot();
		await flush();
		expect(listCalls()).toHaveLength(before);
	});
});

// ---------------------------------------------------------------------------
// root が替わる・手元の root は今のまま(契約15)
// ---------------------------------------------------------------------------

describe('root が替わったら前の行を出さない・手元の root は今のまま', () => {
	it('ssh の root から別の root に替えたら、新しい答えが来るまで前の行を出さない', async () => {
		vi.useFakeTimers();
		const { rerender, props } = mount();
		await flush();
		expect(rowEls()).toHaveLength(3);
		holdList = true;
		listing = localListing();
		await rerender({ ...props, rootUri: 'file:///Users/someone/work/vellis' } as never);
		await flush();
		expect(rowEls(), 'the rows of the old root are gone').toHaveLength(0);
		holdList = false;
		releaseAll();
		await flush();
		expect(rowEls()).toHaveLength(1);
		expect(screen.getByTestId(`agents-row-${LOCAL.key}`)).toBeTruthy();
	});

	it('手元の root から ssh の root に替えたら、手元の行を出さない', async () => {
		vi.useFakeTimers();
		listing = localListing();
		const { rerender, props } = mount({ rootUri: 'file:///Users/someone/work/vellis' });
		await flush();
		expect(rowEls()).toHaveLength(1);
		holdList = true;
		listing = remoteListing();
		await rerender({ ...props, rootUri: ROOT } as never);
		await flush();
		expect(rowEls(), 'the rows of This Mac are gone').toHaveLength(0);
		holdList = false;
		releaseAll();
		await flush();
		expect(rowEls()).toHaveLength(3);
	});

	it('手元の root: 5 秒ごとには読まず、AGENTS_SNAPSHOT_EVENT で読む。押した答えに host は無く、onOpenTmux は 2 つの引数', async () => {
		vi.useFakeTimers();
		listing = localListing();
		openAnswer = { action: 'tmux', session: 'coo' };
		const { onOpenTmux } = mount({ rootUri: 'file:///Users/someone/work/vellis' });
		await flush();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL * 3);
		await flush();
		expect(listCalls(), 'no 5 s reads for a local root').toHaveLength(before);
		emitSnapshot();
		await flush();
		expect(listCalls()).toHaveLength(before + 1);
		await fireEvent.click(screen.getByTestId(`agents-row-${LOCAL.key}`));
		await flush();
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false);
		expect(onOpenTmux.mock.calls[0]).toHaveLength(2);
	});
});

// ---------------------------------------------------------------------------
// 直しの周(2026-12-13・/code-review 指摘1): 読みの途中に来たタイマーは次を予約しない
// ---------------------------------------------------------------------------

describe('直しの周(指摘1): 読みの途中に来た 5 秒のタイマーは次の読みを予約しない・操作の直後の読みは終わった後に 1 回(表に出ていて前面のときだけ)', () => {
	/** 最初の読みが答えた後、次の 5 秒の読みを答えさせずに止める(t=5 s)。 */
	async function startHeldTimerRead(props: Props = {}) {
		vi.useFakeTimers();
		const mounted = mount(props);
		await flush();
		expect(rowEls(), 'the first read answered').toHaveLength(3);
		const base = listCalls().length;
		holdList = true;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls(), 'the 5 s read has started and waits for its answer').toHaveLength(base + 1);
		return { ...mounted, base };
	}

	async function release() {
		holdList = false;
		releaseAll();
		await flush();
	}

	async function pressTmuxRow() {
		await fireEvent.click(screen.getByTestId(`agents-row-${R_TMUX.key}`));
		await flush();
	}

	async function createOne() {
		await fireEvent.click(plus());
		await flush();
		await fireEvent.click(menuItem('Claude Code'));
		await flush();
		await fireEvent.keyDown(screen.getByTestId('agents-name-input'), { key: 'Enter' });
		await flush();
		expect(of('agent_panel_new_session')).toHaveLength(1);
	}

	it('読みが 5 秒より長くかかっても(途中にタイマーが 2 回来ても)、終わった直後には読まず、次のタイマーを待つ', async () => {
		const { base } = await startHeldTimerRead();
		// t=10 s・t=15 s: 読みの途中にタイマーが来る。重ねて読まない。
		await vi.advanceTimersByTimeAsync(INTERVAL * 2);
		await flush();
		// t=18 s: 読みが終わる(どのタイマーの時刻とも重ならない所)。
		await vi.advanceTimersByTimeAsync(3000);
		await flush();
		expect(listCalls(), 'never two reads at once').toHaveLength(base + 1);
		await release();
		expect(listCalls(), 'no read right after the slow read ended (the ticks during it are dropped)').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(1500);
		await flush();
		expect(listCalls(), '1.5 s after it ended: still no read').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(INTERVAL - 1500);
		await flush();
		expect(listCalls(), 'within 5 s after it ended, the timer reads once').toHaveLength(base + 2);
	});

	it('読みが 5〜15 秒かかり続けても、読みと読みの間が空く(終わるたびにすぐ次を始めない)', async () => {
		const { base } = await startHeldTimerRead();
		let expected = base + 1;
		for (let round = 0; round < 3; round++) {
			// 読みが 8 秒かかる(途中にタイマーが来る)。
			await vi.advanceTimersByTimeAsync(8000);
			await flush();
			expect(listCalls(), `round ${round}: one read at a time`).toHaveLength(expected);
			releaseAll();
			await flush();
			expect(listCalls(), `round ${round}: not right after it ended`).toHaveLength(expected);
			// 次の読みはタイマーで(遅いまま止める)。
			await vi.advanceTimersByTimeAsync(INTERVAL);
			await flush();
			expected += 1;
			expect(listCalls(), `round ${round}: the next read comes with the timer`).toHaveLength(expected);
		}
		await release();
	});

	it('読みの途中に押した → 終わった後に 1 回だけすぐ読む(何回押しても 1 回)', async () => {
		openAnswer = { action: 'tmux', session: 'coo', host: HOST };
		const { base, onOpenTmux } = await startHeldTimerRead();
		await pressTmuxRow();
		await pressTmuxRow();
		expect(onOpenTmux).toHaveBeenCalledTimes(2);
		expect(listCalls(), 'no read while one is running').toHaveLength(base + 1);
		await release();
		expect(listCalls(), 'one read right after the running one ended (5 s are not waited for)').toHaveLength(base + 2);
		await flush();
		expect(listCalls(), 'only one').toHaveLength(base + 2);
	});

	it('読みの途中に作った(「+」)→ 終わった後に 1 回すぐ読む', async () => {
		const { base } = await startHeldTimerRead();
		await createOne();
		expect(listCalls(), 'no read while one is running').toHaveLength(base + 1);
		await release();
		expect(listCalls(), 'one read right after the running one ended').toHaveLength(base + 2);
	});

	it('読みの途中に窓が前面に戻った・パネルを表に出し直した → 終わった後に 1 回すぐ読む', async () => {
		for (const prop of ['windowFocused', 'active'] as const) {
			cleanup();
			calls.length = 0;
			heldLists.length = 0;
			const { base, rerender, props } = await startHeldTimerRead();
			await rerender({ ...props, [prop]: false } as never);
			await flush();
			await rerender({ ...props, [prop]: true } as never);
			await flush();
			expect(listCalls(), `${prop}: no read while one is running`).toHaveLength(base + 1);
			await release();
			expect(listCalls(), `${prop}: one read right after the running one ended`).toHaveLength(base + 2);
			vi.useRealTimers();
		}
	});

	it('読みの途中に押した後、パネルを隠した・ほかのアプリに移った → 終わっても読まない(その後も読まない)', async () => {
		for (const prop of ['active', 'windowFocused'] as const) {
			cleanup();
			calls.length = 0;
			heldLists.length = 0;
			openAnswer = { action: 'tmux', session: 'coo', host: HOST };
			const { base, rerender, props } = await startHeldTimerRead();
			await pressTmuxRow();
			await rerender({ ...props, [prop]: false } as never);
			await flush();
			await release();
			expect(listCalls(), `${prop}=false: the read asked for by the press is not made after the running one ended`).toHaveLength(base + 1);
			await vi.advanceTimersByTimeAsync(INTERVAL * 3);
			await flush();
			expect(listCalls(), `${prop}=false: no read while hidden / in the back`).toHaveLength(base + 1);
			vi.useRealTimers();
		}
	});

	it('読みの途中に作った後、ほかのアプリに移った → 終わっても読まない', async () => {
		const { base, rerender, props } = await startHeldTimerRead();
		await createOne();
		await rerender({ ...props, windowFocused: false } as never);
		await flush();
		await release();
		expect(listCalls(), 'not read after the running one ended').toHaveLength(base + 1);
	});
});

// ---------------------------------------------------------------------------
// 直しの周(2026-12-13・/code-review 指摘3): 答えを待つ間に root が替わったら、前の root のマシンのタブを開かない
// ---------------------------------------------------------------------------

describe('直しの周(指摘3): Rust の答えを待つ間に root が替わったら、onOpenTmux・onOpenAttach を呼ばない', () => {
	const NEXT_ROOTS: ReadonlyArray<readonly [string, string]> = [
		['別のマシンの ssh の root', 'ssh://bob@build/srv/app'],
		['同じマシンの別のフォルダ', `ssh://${HOST}/home/alice/other`],
		['手元の root', 'file:///Users/someone/work/vellis'],
	];

	function held<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
		let resolve!: (value: T) => void;
		const promise = new Promise<T>((r) => (resolve = r));
		return { promise, resolve };
	}

	async function changeRoot(rerender: (props: never) => Promise<void> | void, props: Props, next: string) {
		listing = next.startsWith('file:') ? localListing() : remoteListing({ rows: [] });
		await rerender({ ...props, rootUri: next } as never);
		await flush();
	}

	for (const [label, next] of NEXT_ROOTS) {
		it(`押した答え(tmux)が来る前に ${label} に替わった → タブを開かない`, async () => {
			const answer = held<unknown>();
			openAnswer = answer.promise;
			const { onOpenTmux, onOpenAttach, rerender, props } = mount();
			await flush();
			await fireEvent.click(screen.getByTestId(`agents-row-${R_TMUX.key}`));
			await flush();
			expect(of('agent_panel_open'), 'the press was sent').toHaveLength(1);
			await changeRoot(rerender, props, next);
			answer.resolve({ action: 'tmux', session: 'coo', host: HOST });
			await flush();
			expect(onOpenTmux, `the old root's machine (${HOST}) is not opened in a window of ${next}`).not.toHaveBeenCalled();
			expect(onOpenAttach).not.toHaveBeenCalled();
		});

		it(`押した答え(attach)が来る前に ${label} に替わった → タブを開かない`, async () => {
			const answer = held<unknown>();
			openAnswer = answer.promise;
			const { onOpenTmux, onOpenAttach, rerender, props } = mount();
			await flush();
			await fireEvent.click(screen.getByTestId(`agents-row-${R_BG.key}`));
			await flush();
			await changeRoot(rerender, props, next);
			answer.resolve({ action: 'attach', id: 'd14cba8b', name: 'nightly', host: HOST });
			await flush();
			expect(onOpenAttach).not.toHaveBeenCalled();
			expect(onOpenTmux).not.toHaveBeenCalled();
		});

		it(`作った答えが来る前に ${label} に替わった → タブを開かない`, async () => {
			const answer = held<unknown>();
			newSessionAnswer = () => answer.promise;
			const { onOpenTmux, rerender, props } = mount();
			await flush();
			await fireEvent.click(plus());
			await flush();
			await fireEvent.click(menuItem('Claude Code'));
			await flush();
			await fireEvent.keyDown(screen.getByTestId('agents-name-input'), { key: 'Enter' });
			await flush();
			expect(of('agent_panel_new_session'), 'the session was asked for').toHaveLength(1);
			await changeRoot(rerender, props, next);
			answer.resolve({ id: '$11', name: 'notes', host: HOST });
			await flush();
			expect(onOpenTmux, `the new session on ${HOST} is not opened in a window of ${next}`).not.toHaveBeenCalled();
		});
	}

	it('root が替わらなければ、遅れて来た答えでも今のまま開く(待つ間に 5 秒の読みが入っても。押した・作った)', async () => {
		vi.useFakeTimers();
		const pressed = held<unknown>();
		openAnswer = pressed.promise;
		const { onOpenTmux } = mount();
		await flush();
		await fireEvent.click(screen.getByTestId(`agents-row-${R_TMUX.key}`));
		await flush();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls().length, 'a 5 s read came while the answer was awaited').toBeGreaterThan(before);
		pressed.resolve({ action: 'tmux', session: 'coo', host: HOST });
		await flush();
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false, HOST);

		const made = held<unknown>();
		newSessionAnswer = () => made.promise;
		await fireEvent.click(plus());
		await flush();
		await fireEvent.click(menuItem('Claude Code'));
		await flush();
		await fireEvent.keyDown(screen.getByTestId('agents-name-input'), { key: 'Enter' });
		await flush();
		const beforeMade = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls().length, 'a 5 s read came while the new session was awaited').toBeGreaterThan(beforeMade);
		made.resolve({ id: '$11', name: 'notes', host: HOST });
		await flush();
		expect(onOpenTmux).toHaveBeenLastCalledWith('notes', false, HOST);
	});
});
