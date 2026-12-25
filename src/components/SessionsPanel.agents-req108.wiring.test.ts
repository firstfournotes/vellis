/**
 * 要件111 第2周a で AgentSessionsPanel.req108.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * C-1 の決定(2026-12-18): ssh の root の窓も Sessions のパネル。データの読み方と操作の制限は要件108 のまま。「+」の作り方は手元と同じ onCreate。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md):
 * - 空の文言: `agents-empty` の `No agents in this folder.` → `sessions-empty` の `No sessions in this folder.`(契約6)
 * - 「+」(AC-108-10): 種類(2 つ)→ 名前の欄 → agent_panel_new_session → onOpenTmux(name, false, host) が、
 *   3 種類(Claude Code・Codex・Terminal)のメニュー → onCreate(launch) に替わった。部品は何も作らない((f)・契約7・C-1)。
 *   「作った直後にすぐ取り直す」は、ページが作った後に呼ぶ `refreshSessions()` ですぐ取り直す形に替えた(契約1・決まりの refreshSessions)。
 *   「作れなかった → 名前の欄に 1 行」は名前の欄が無くなり作るのがページに移ったので消した
 * - File ▸ New Agent Session… → File ▸ New Session…(openLaunchMenu)。メニューは 3 種類(契約7)
 * - 直しの周(指摘1)の「作った」: 「+」→ 名前の欄の Enter が、「+」の項目を選ぶ → ページが refreshSessions() を呼ぶ、に替わった(期待は同じ)
 * - 直しの周(指摘3)の「作った答えが来る前に root が替わった → タブを開かない」(3 件)と「root が替わらなければ遅れて来た答えでも開く」の作った側:
 *   部品が作った答えを待たなくなった(作るのはページ)ので部品のテストからは消した(押した側は残す)
 * - 手元の root の取り直し: 「5 秒ごとには読まない(AGENTS_SNAPSHOT_EVENT だけ)」→ TMUX_REFRESH_INTERVAL_MS(2 秒)ごとに読み、
 *   AGENTS_SNAPSHOT_EVENT でも読む(契約1・契約3 の 2= 種類は 2 秒の取り直しのたびに決め直す)。5 秒の間隔は ssh の root だけなのは同じ
 * - 契約14 の失敗(要件111 の仕上げの前・2026-12-19。根拠= req-111.md 契約2・6 と要件108 の「読めない一覧の行を消して 1 行」を読みごとに):
 *   「エージェントの一覧の失敗 → 行をすべて隠し、「+」と openLaunchMenu は効かない」→「エージェントの行だけ消して agents-notice に 1 行・
 *   tmux の読みが成功していれば tmux の行は出し、「+」は押せる。tmux が読めなければ全部隠して tmux の理由の 1 行・両方なら 1 行」
 *   (下の describe「契約14 → 要件111」。下に書いた「失敗(契約14=契約8)」の行は移す前のもの)
 * 不変(移す)で直したのは: import 先・prop(onLaunch は無い・onCreate を足す)・testid(agents-new → sessions-new、agents-empty → sessions-empty)・
 * invoke の偽物に tmux_list の答え(ssh の root は remote: true・host・home。手元は remote: false。どちらも tmux のセッションは無い)を足したこと・
 * `$lib/events` のモック。数える読みは今のまま agent_panel_list だけ(listCalls)。
 *
 * --- 以下は移す前の頭のコメント(要件108 ステージ2) ---
 *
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

/**
 * tmux_list の答え(要件111 で足した道具): エージェントの一覧と同じ root の形。既定では tmux のセッションは無い(エージェントの行はどれも自分の行で出る)。
 * 要件111 の仕上げの前(読みごとの失敗)で足した: `tmuxRows`(ssh の root の tmux のセッションの行)と `tmuxFailure`(ssh の root の tmux が
 * 読めない=remoteFailure)。どちらも既定は空・null で、これまでのテストの答えは変わらない(期待を変えない整理)。
 */
type TmuxRowFixture = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type TmuxPhase = { kind: 'cant_connect' | 'cant_read'; reason: string };
let tmuxRows: TmuxRowFixture[] = [];
let tmuxFailure: TmuxPhase | null = null;
function tmuxListingFor(l: Listing) {
	if (!l.remote) return { available: l.tmuxAvailable, remote: false, defaultName: l.defaultName, rows: [] };
	return tmuxFailure
		? { available: true, remote: true, host: HOST, home: l.home, defaultName: l.defaultName, rows: [], remoteFailure: tmuxFailure }
		: { available: true, remote: true, host: HOST, home: l.home, defaultName: l.defaultName, rows: tmuxRows };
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
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListingFor(listing)));
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'agent_panel_new_session') return { id: '$11', name: String(args?.name), host: HOST };
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	const list = handlers.get(event) ?? [];
	list.push(cb);
	handlers.set(event, list);
	return () => {
		handlers.set(
			event,
			(handlers.get(event) ?? []).filter((h) => h !== cb)
		);
	};
};
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import { AGENTS_PANEL_REMOTE_MESSAGE, agentPanelRowView } from '$lib/agents/agent-panel';
import { AGENTS_SNAPSHOT_EVENT, type AgentRow } from '$lib/agents/snapshot';
import { SESSIONS_EMPTY_MESSAGE } from '$lib/sessions/session-rows';
import { TMUX_REFRESH_INTERVAL_MS, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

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
const plus = () => screen.getByTestId('sessions-new') as HTMLButtonElement;
const LAUNCH_ITEMS = ['Claude Code', 'Codex', 'Terminal'];
/** パネルの中で、その文字だけの 1 行(role="status")の数。 */
const linesSaying = (s: string) => [...document.querySelectorAll('[role="status"]')].filter((el) => text(el) === s).length;

type OnOpenTmux = (session: string, detachOthers: boolean, host?: string) => void;
type Props = Partial<{
	rootUri: string | null;
	active: boolean;
	windowFocused: boolean;
	onOpenTmux: OnOpenTmux;
	onOpenAttach: (sessionId: string, name: string) => void;
	onCreate: (launch: 'claude' | 'codex' | 'shell') => void;
}>;

function mount(props: Props = {}) {
	const onOpenTmux = props.onOpenTmux ?? vi.fn();
	const onOpenAttach = props.onOpenAttach ?? vi.fn();
	const onCreate = props.onCreate ?? vi.fn();
	const all = { rootUri: ROOT, active: true, windowFocused: true, onOpenTmux, onOpenAttach, onCreate, ...props };
	const result = render(SessionsPanel, { props: all as never });
	return {
		...result,
		onOpenTmux: onOpenTmux as ReturnType<typeof vi.fn>,
		onOpenAttach: onOpenAttach as ReturnType<typeof vi.fn>,
		onCreate: onCreate as ReturnType<typeof vi.fn>,
		refreshSessions: () => (result.component as unknown as { refreshSessions: () => void }).refreshSessions(),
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
	tmuxRows = [];
	tmuxFailure = null;
	openAnswer = { action: 'shown' };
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
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
	});

	// 要件111 で改めた(根拠= req-111.md 契約6・C-1 の決定)。前: `agents-empty` に `No agents in this folder.`。後: `sessions-empty` に `No sessions in this folder.`(手元と同じ)
	it('root の下に無い → 空の文言(手元と同じ)', async () => {
		listing = remoteListing({ rows: [] });
		mount();
		await flush();
		expect(text(screen.getByTestId('sessions-empty'))).toBe(SESSIONS_EMPTY_MESSAGE);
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
// AC-108-10(契約13): 「+」 → 要件111 契約7・C-1: 3 種類のメニュー → onCreate
// ---------------------------------------------------------------------------

describe('AC-108-10 → 要件111 C-1: 「+」は 3 種類のメニューを出し、選ぶと onCreate(作るのはページ)', () => {
	async function choose(kind: 'Claude Code' | 'Codex' | 'Terminal') {
		await fireEvent.click(plus());
		await flush();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		for (const label of LAUNCH_ITEMS) expect((menuItem(label) as HTMLButtonElement).disabled, label).toBe(false);
		await fireEvent.click(menuItem(kind));
		await flush();
	}

	// 要件111 で改めた(根拠= req-111.md (f)・契約7・C-1 の決定)。前: Claude Code → 名前の欄(既定値 notes)→ Enter で agent_panel_new_session({ kind, name })
	// → onOpenTmux(name, false, host)。後: Claude Code → onCreate('claude') だけ。名前の欄を出さず、部品は agent_panel_new_session も tmux_new_session も送らない。
	it('Claude Code → onCreate("claude")。名前の欄を出さず、部品は何も作らない', async () => {
		const { onCreate, onOpenTmux } = mount();
		await flush();
		await choose('Claude Code');
		expect(onCreate).toHaveBeenCalledTimes(1);
		expect(onCreate).toHaveBeenCalledWith('claude');
		expect(menuItems(), 'the menu closes').toHaveLength(0);
		expect(screen.queryByTestId('agents-name-input')).toBeNull();
		expect(of('agent_panel_new_session')).toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定)。前: Codex → 名前の欄 → agent_panel_new_session({ kind: codex, name }) → onOpenTmux(name, false, host)。
	// 後: Codex → onCreate('codex')・Terminal → onCreate('shell')。ssh の root でも灰色にしないのは同じ。
	it('Codex・Terminal も選べる(ssh の root でも灰色にしない)', async () => {
		const { onCreate } = mount();
		await flush();
		await choose('Codex');
		expect(onCreate).toHaveBeenLastCalledWith('codex');
		await choose('Terminal');
		expect(onCreate).toHaveBeenLastCalledWith('shell');
		expect(onCreate).toHaveBeenCalledTimes(2);
		expect(of('agent_panel_new_session')).toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
	});

	// 要件111 で改めた(根拠= req-111.md 契約1・契約7・C-1 の決定)。前: 部品が agent_panel_new_session を送り、答えの直後に一覧をすぐ取り直す。
	// 後: 作るのはページ。ページが作った後に呼ぶ refreshSessions() で、5 秒を待たずにすぐ取り直す。
	it('作った直後(ページが refreshSessions を呼ぶ)に一覧をすぐ取り直す', async () => {
		vi.useFakeTimers();
		const { refreshSessions } = mount();
		await flush();
		await choose('Claude Code');
		const before = listCalls().length;
		refreshSessions();
		await flush();
		expect(listCalls().length, 'read again right after making the session').toBeGreaterThan(before);
	});

	// 要件111 で改めた(根拠= req-111.md (e)・契約7)。前: File ▸ New Agent Session…(openLaunchMenu)で Claude Code・Codex。後: File ▸ New Session… で Claude Code・Codex・Terminal。
	it('File ▸ New Session…(openLaunchMenu)でもメニューが出る', async () => {
		const { component } = mount();
		await flush();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await flush();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
	});
});

// ---------------------------------------------------------------------------
// 契約14(=契約8): つながらない・読めない
// ---------------------------------------------------------------------------

// 要件111 の仕上げの前に改めた(区分 A・根拠= req-111.md 契約2・6〔セッションの範囲は 2 つの一覧の和〕と、要件108 の「読めないときは
// 行の代わりに 1 行で、その読みの行を消す」を読みごとに当てる)。エージェントの一覧(agent_panel_list)の読みだけが失敗しても、tmux の読みが
// 成功していれば tmux のセッションの行は出し、「+」は押せる(接続先に claude が無いだけで tmux の行が全部消えるのは回帰)。
// 前: エージェントの一覧の失敗 → 行をすべて隠し、「+」と openLaunchMenu は効かない。
// 後: エージェントの一覧の失敗 → エージェントの行(その読みの行)だけ消し、失敗の文を agents-notice に 1 行。tmux の行は出す・「+」と
//     openLaunchMenu は効く(Terminal を選べる)。tmux の読みが失敗したら今までどおり全部隠して tmux の理由の 1 行・「+」は灰色。
//     両方失敗は 1 行(tmux の理由)だけ。手元の窓は今のまま(前の行を残して agents-failure)。
// 判断の記録(test-writer 2026-12-19): エージェントの一覧が読めない間は、tmux の行が 0 でも空の文言(No sessions in this folder.)を出さない
// (読めていない一覧の分は「無い」と言えない。前の期待「空の文言は出さない」を残した)。Claude Code / Codex の項目を灰色にするかは固定しない。
const T_COO: TmuxRowFixture = { id: '$5', name: 'coo', title: 'zsh', folder: '.', opened: 'none', activity: NOW / 1000 - 120, age: '2 min ago' };
const T_DOCS: TmuxRowFixture = { id: '$6', name: 'docs', title: 'vim', folder: 'docs', opened: 'none', activity: NOW / 1000 - 600, age: '10 min ago' };
const CANT_CONNECT: TmuxPhase = { kind: 'cant_connect', reason: "Can't connect to alice@mini:2222. Connection refused." };
const tmuxRowEls = () => [...document.querySelectorAll('[data-testid^="tmux-row-"]')];
const panelText = () => text(document.querySelector('.sessions-panel'));

describe('契約14 → 要件111: 読みごとに、読めない一覧の行を消して 1 行', () => {
	it('エージェントの一覧の答えが failure(tmux は読めた)→ agents-notice にその 1 行だけ・エージェントの行は出さない・tmux の行は出す・「+」と openLaunchMenu は効く', async () => {
		tmuxRows = [T_COO, T_DOCS];
		listing = remoteListing({ rows: [], failure: FAILURE });
		const { component, onCreate } = mount();
		await flush();
		expect(linesSaying(FAILURE), 'the line, once').toBe(1);
		expect(text(screen.getByTestId('agents-notice'))).toBe(FAILURE);
		expect(rowEls(), 'no agent row (that list could not be read)').toHaveLength(0);
		expect(tmuxRowEls().map((el) => el.getAttribute('data-testid')).sort(), 'the tmux sessions read are shown').toEqual(['tmux-row-$5', 'tmux-row-$6']);
		expect(screen.queryByTestId('tmux-notice'), 'tmux was read: no tmux line').toBeNull();
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
		expect(plus().disabled, '+ is enabled while tmux was read').toBe(false);
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await flush();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		expect((menuItem('Terminal') as HTMLButtonElement).disabled, 'Terminal can be chosen').toBe(false);
		await fireEvent.click(menuItem('Terminal'));
		await flush();
		expect(onCreate).toHaveBeenCalledWith('shell');
	});

	it('エージェントの一覧の答えが failure で、tmux のセッションも無い → その 1 行だけ・空の文言は出さない・「+」は押せる', async () => {
		listing = remoteListing({ rows: [], failure: FAILURE });
		mount();
		await flush();
		expect(linesSaying(FAILURE), 'the line, once').toBe(1);
		expect(rowEls()).toHaveLength(0);
		expect(tmuxRowEls()).toHaveLength(0);
		expect(screen.queryByTestId('sessions-empty'), 'not “no sessions” while the agents could not be read').toBeNull();
		expect(plus().disabled).toBe(false);
		await fireEvent.click(plus());
		await flush();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
	});

	it('読めていた後にエージェントの一覧が読めなくなった(invoke の失敗)→ 前のエージェントの行は消して 1 行・tmux の行は残る・「+」は押せる', async () => {
		vi.useFakeTimers();
		tmuxRows = [T_COO];
		mount();
		await flush();
		expect(rowEls()).toHaveLength(3);
		expect(screen.getByTestId('tmux-row-$5')).toBeTruthy();
		listError = FAILURE;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls(), 'no stale agent row to press').toHaveLength(0);
		expect(linesSaying(FAILURE)).toBe(1);
		expect(text(screen.getByTestId('agents-notice'))).toBe(FAILURE);
		expect(screen.getByTestId('tmux-row-$5'), 'the tmux row read this time stays').toBeTruthy();
		expect(plus().disabled).toBe(false);
	});

	it('読めていた後にエージェントの一覧の答えが failure になった → 前のエージェントの行は消して 1 行(tmux の行は出る)。また読めたら行が戻る', async () => {
		vi.useFakeTimers();
		tmuxRows = [T_COO];
		mount();
		await flush();
		listing = remoteListing({ rows: [], failure: FAILURE });
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls()).toHaveLength(0);
		expect(linesSaying(FAILURE)).toBe(1);
		expect(screen.getByTestId('tmux-row-$5')).toBeTruthy();
		expect(plus().disabled).toBe(false);
		listing = remoteListing();
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls()).toHaveLength(3);
		expect(linesSaying(FAILURE)).toBe(0);
		expect(screen.queryByTestId('agents-notice')).toBeNull();
		expect(screen.getByTestId('tmux-row-$5')).toBeTruthy();
		expect(plus().disabled).toBe(false);
	});

	it('tmux が読めない(remoteFailure)→ エージェントの一覧が読めても全部隠して tmux の理由の 1 行・「+」は灰色・openLaunchMenu は効かない', async () => {
		tmuxFailure = CANT_CONNECT;
		const { component } = mount();
		await flush();
		expect(text(screen.getByTestId('tmux-notice'))).toContain(CANT_CONNECT.reason);
		expect(rowEls(), 'no agent row while the machine’s tmux cannot be read').toHaveLength(0);
		expect(tmuxRowEls()).toHaveLength(0);
		expect(screen.queryByTestId('agents-notice')).toBeNull();
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
		expect(plus().disabled).toBe(true);
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await flush();
		expect(menuItems()).toHaveLength(0);
	});

	for (const [label, setAgentsFailing] of [
		['答えの failure', () => (listing = remoteListing({ rows: [], failure: FAILURE }))],
		['invoke の失敗', () => (listError = FAILURE)],
	] as const) {
		it(`両方読めない(tmux の remoteFailure とエージェントの一覧の${label})→ 1 行だけ(tmux の理由)。エージェントの失敗の文は重ねない・「+」は灰色`, async () => {
			tmuxFailure = CANT_CONNECT;
			setAgentsFailing();
			mount();
			await flush();
			expect(text(screen.getByTestId('tmux-notice'))).toContain(CANT_CONNECT.reason);
			expect(screen.queryByTestId('agents-notice'), 'no second line').toBeNull();
			expect(screen.queryByTestId('agents-failure'), 'no second line').toBeNull();
			expect(panelText(), 'the agents’ failure is not shown on top of tmux’s line').not.toContain(FAILURE);
			expect(rowEls()).toHaveLength(0);
			expect(tmuxRowEls()).toHaveLength(0);
			expect(plus().disabled).toBe(true);
		});
	}

	it('手元の窓は今のまま: エージェントの一覧が読めなくなっても(invoke の失敗)前の行を残し、agents-failure に 1 行・「+」は押せる', async () => {
		listing = localListing();
		const { refreshSessions } = mount({ rootUri: 'file:///Users/someone/work/vellis' });
		await flush();
		expect(screen.getByTestId('agents-row-pid:4101')).toBeTruthy();
		listError = FAILURE;
		refreshSessions();
		await flush();
		expect(screen.getByTestId('agents-row-pid:4101'), 'this Mac’s rows read last stay').toBeTruthy();
		expect(text(screen.getByTestId('agents-failure'))).toBe(FAILURE);
		expect(linesSaying(FAILURE)).toBe(1);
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

	// 要件111 で改めた(根拠= req-111.md 契約1・契約3 の 2)。前: 手元の root は時間では読まない(15 秒のあいだ 0 回)・AGENTS_SNAPSHOT_EVENT で読む。
	// 後: 手元の root は 5 秒でなく TMUX_REFRESH_INTERVAL_MS(2 秒)ごとに読み(種類を 2 秒の取り直しのたびに決め直す)、AGENTS_SNAPSHOT_EVENT でも読む。
	// 押した答えに host が無く、onOpenTmux が 2 つの引数なのは同じ。
	it('手元の root: 5 秒でなく 2 秒ごとに読み、AGENTS_SNAPSHOT_EVENT でも読む。押した答えに host は無く、onOpenTmux は 2 つの引数', async () => {
		vi.useFakeTimers();
		listing = localListing();
		openAnswer = { action: 'tmux', session: 'coo' };
		const { onOpenTmux } = mount({ rootUri: 'file:///Users/someone/work/vellis' });
		await flush();
		expect(TMUX_REFRESH_INTERVAL_MS).toBe(2000);
		let before = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'a local root reads every TMUX_REFRESH_INTERVAL_MS (not every 5 s)').toHaveLength(before + 1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls()).toHaveLength(before + 2);
		before = listCalls().length;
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

	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定)。前: 「+」→ Claude Code → 名前の欄の Enter で agent_panel_new_session を送る(部品が作る)。
	// 後: 「+」→ Claude Code で onCreate('claude')、ページが作った後に refreshSessions() を呼ぶ(作るのはページ)。下の 2 件の期待は同じ。
	async function createOne(mounted: { onCreate: ReturnType<typeof vi.fn>; refreshSessions: () => void }) {
		await fireEvent.click(plus());
		await flush();
		await fireEvent.click(menuItem('Claude Code'));
		await flush();
		expect(mounted.onCreate).toHaveBeenCalledWith('claude');
		mounted.refreshSessions();
		await flush();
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
		const mounted = await startHeldTimerRead();
		const { base } = mounted;
		await createOne(mounted);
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
		const mounted = await startHeldTimerRead();
		const { base, rerender, props } = mounted;
		await createOne(mounted);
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

		// 要件111 で消した(根拠= req-111.md (f)・契約7・C-1 の決定): 「作った答えが来る前に root が替わった → タブを開かない」(3 件)。
		// 部品は作らず onCreate を呼ぶだけになり、作った答えを待つのはページ(createSession)になったので、部品のテストでは確かめられない。
		// 同じ期待(3 件+root が替わらなければ遅れて来た答えでも開く・作れなかった側も)は、ページの配線のテスト
		// src/lib/layout/sessions-panel.page-wiring.req111-root-change.acceptance.test.ts に移した(2026-12-19・要件108 の引き継ぎ)。
	}

	// 要件111 で改めた(根拠= req-111.md (f)・契約7・C-1 の決定)。前: 押した答え・作った答えの両方。後: 押した答えだけ(作った答えを待つのはページになった)。
	it('root が替わらなければ、遅れて来た答えでも今のまま開く(待つ間に 5 秒の読みが入っても。押した)', async () => {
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
	});
});
