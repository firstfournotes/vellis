/**
 * 要件111 第2周a で AgentSessionsPanel.req102.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md):
 * - 並び: rank → 始めた時刻 → 待ちが先、あとは最後の動き(エージェントの行は始めた時刻)の新しい順(契約5)
 * - 1 行の中身: 種類は `session-kind-<key>` の印と語(旧 `.agents-row-kind` は無い)を足して確かめる(契約4)
 * - 空の文言: `agents-empty` の `No agents in this folder.` → `sessions-empty` の `No sessions in this folder.`(契約6)
 * - 「+」の灰色(AC-102-13): 2 つ → 3 つ(Claude Code・Codex・Terminal)。tmux が無いときは「+」そのものが灰色で、
 *   `tmux is not installed.` は `agents-notice` でなく `tmux-notice` の 2 行(契約7・10)。claude が無い 1 行は `agents-notice`
 * - 新しいセッション(AC-102-11): 種類 → 名前の欄 → agent_panel_new_session → onOpenTmux が、「+」の 3 種類のメニュー → onCreate(launch) に替わった。
 *   名前の欄(agents-name-input)は無い。部品は agent_panel_new_session も tmux_new_session も送らない((f)・契約7)。
 *   「誤りは名前の欄の下に出す」は欄が無くなり、作るのがページ(createSession)に移ったので消した
 * - File ▸ New Agent Session…(openLaunchMenu)→ File ▸ New Session…(openLaunchMenu)。メニューは 3 種類。tmux が無いときは開かない(引き継ぎ)・
 *   ssh の root は開く(C-1)
 * 不変(移す)で直したのは: import 先・describe の名前・prop(onLaunch は無い・onCreate を足す)・testid(agents-new → sessions-new、agents-empty → sessions-empty)・
 * invoke の偽物に tmux_list の答えを足したこと(tmux が無い場面では available: false)・`$lib/events` のモック・
 * openLaunchMenu の前に tmux_list の答えを待つこと(答えの前は何もしない決まり)。
 *
 * --- 以下は移す前の頭のコメント(要件102 ステージ1 周回2) ---
 *
 * 要件102(Agents のパネル)ステージ1 周回2 の受け入れテスト — 部品 `AgentSessionsPanel.svelte` の配線
 * (docs/requirements/req-102.md 契約3 の 2・契約6・契約7・契約9・契約10・契約11 の 1 / AC-102-4・5・7・8・9・11・13・14 の部品の側。
 * component プロジェクト・JSDOM)。Rust の側は src-tauri/tests/acceptance_req102b.rs。
 *
 * Rust との口(引数はこれだけ。契約11 の 1):
 * - `invoke('agent_panel_set_shown', { shown })`: mount で active の値・active が変わるたび・表に出たまま消えるとき false(契約3 の 2)
 * - `invoke('agent_panel_list')` → `AgentPanelListing`(acceptance_req102b.rs と同じ camelCase): mount で 1 回・
 *   `AGENTS_SNAPSHOT_EVENT`(`$lib/agents/snapshot`)を受けるたび・rootUri が変わったとき
 * - `invoke('agent_panel_open', { key })` → `{ action: 'shown' } | { action: 'tmux', session } | { action: 'attach', id, name } |
 *   { action: 'notice', text } | { action: 'nothing' }`。tmux → `onOpenTmux(session, detachOthers)`・attach → `onOpenAttach(id, name)`・
 *   notice → `data-testid="agents-click-notice"` に 1 行(`AGENTS_PANEL_NOTICE_MS` で消える)
 * DOM:
 * - 行 `data-testid="agents-row-<key>"`。状態の記号と文字は `data-testid="agents-status-<key>"` で、色は `style:color="var(<statusColorToken>)"`
 * - 一覧の取得の失敗(`listing.failure`)は `agents-failure` に 1 行(行はそのまま出す)
 * - 右クリック → `role="menu"` の `Open`・`Copy Folder Path`(tmux の行には `Open and Detach Others` を Open の直後に)。
 *   Copy Folder Path は `navigator.clipboard.writeText(agentPanelFolderPath(row.cwd, listing.home))`
 *
 * ## 判断の記録(test-writer 2026-12-10 周回2)
 * - 一覧の範囲は Rust が実際のパスで決める(周回1 の panel_rows)ので、パネルは AGENTS_SNAPSHOT_EVENT を合図に agent_panel_list を
 *   取り直す(スナップショットの中身を自分で絞らない)
 * - 「数秒で消える」は 4 秒に決めた(AGENTS_PANEL_NOTICE_MS)
 * - tmux の行かどうかは行の `origin.place === 'tmux'` で決める(Open and Detach Others を出すか)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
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
};
type TmuxListing = { available: boolean; remote: boolean; defaultName: string; rows: unknown[]; host?: string; home?: string };
type OpenAnswer =
	| { action: 'shown' }
	| { action: 'tmux'; session: string }
	| { action: 'attach'; id: string; name: string }
	| { action: 'notice'; text: string }
	| { action: 'nothing' };

const NOW = 1_796_500_000_000;

function row(key: string, over: Record<string, unknown> = {}): AnyRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'vellis', session_id: 7, label: 'main', root_name: 'vellis', tab_title: 'Terminal' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: 'fix-tests',
		cwd: '~/work/vellis',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 60_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		...over,
	};
}

const VELLIS_DONE = row('terminal:7', {
	status: { kind: 'done' },
	display: { symbol: '✓', label: 'Done', detail: null },
	name: 'release-notes',
	cwd: '~/work/vellis/docs',
	started_at_ms: NOW - 100_000,
});
const TMUX_WORKING = row('pid:4101', {
	origin: { place: 'tmux', tty: 'ttys031', session: 'coo' },
	status: { kind: 'working', progress: 40 },
	display: { symbol: '●', label: 'Working', detail: '40%' },
	name: 'fix-tests',
	cwd: '~/work/vellis',
	// 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約5・7): パネルの数は子の一覧の長さでなく、Rust が meta.json から
	// 数えた動いているサブエージェントの数(active_children)。前の期待も後の期待も「2 subagents」(数の元を active_children: 2 で渡す)。
	children: [{ id: 'a' }, { id: 'b' }],
	active_children: 2,
});
const BG_IDLE = row('pid:45898', { origin: { place: 'background', tty: null }, name: 'nightly', kind: 'claude', started_at_ms: NOW - 50_000 });
const CODEX_ITERM = row('pid:5200', {
	kind: 'codex',
	origin: { place: 'app', name: 'iTerm', tty: 'ttys004' },
	status: { kind: 'unknown' },
	display: { symbol: '?', label: 'Unknown', detail: null },
	name: '—',
	cwd: '~/work/vellis/src',
});

let listing: Listing;
/** tmux_list の答え(要件111 で足した道具)。既定は tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行で出る。 */
let tmuxListing: TmuxListing;
let openAnswer: OpenAnswer = { action: 'shown' };
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') return JSON.parse(JSON.stringify(listing));
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	if (cmd === 'agent_panel_open') return openAnswer;
	if (cmd === 'agent_panel_new_session') return { id: '$12', name: String(args?.name) };
	if (cmd === 'tmux_new_session') return { id: '$12', name: String(args?.name) };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	const list = handlers.get(event) ?? [];
	list.push(cb);
	handlers.set(event, list);
	return () => {
		const now = handlers.get(event) ?? [];
		handlers.set(
			event,
			now.filter((h) => h !== cb)
		);
	};
};
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn((event: string, cb: (event: { payload: unknown }) => void) => fakeListen(event, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import {
	AGENTS_PANEL_NOTICE_MS,
	AGENTS_PANEL_REMOTE_MESSAGE,
	agentPanelFolderPath,
	agentPanelRowView,
} from '$lib/agents/agent-panel';
import { AGENTS_SNAPSHOT_EVENT, type AgentRow } from '$lib/agents/snapshot';
import { statusColorToken } from '$lib/agents/status-color';
import { SESSION_KIND_LABELS, SESSION_KIND_MARKS, SESSIONS_EMPTY_MESSAGE, buildSessionRows } from '$lib/sessions/session-rows';
import { TMUX_INSTALL_HINT, TMUX_NOT_INSTALLED_MESSAGE } from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/someone/work/vellis';
const LAUNCH_ITEMS = ['Claude Code', 'Codex', 'Terminal'];
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const plus = () => screen.getByTestId('sessions-new') as HTMLButtonElement;

type Props = Partial<{
	rootUri: string | null;
	active: boolean;
	onOpenTmux: (session: string, detachOthers: boolean) => void;
	onOpenAttach: (sessionId: string, name: string) => void;
	onCreate: (launch: 'claude' | 'codex' | 'shell') => void;
}>;

function mount(props: Props = {}) {
	const onOpenTmux = props.onOpenTmux ?? vi.fn();
	const onOpenAttach = props.onOpenAttach ?? vi.fn();
	const onCreate = props.onCreate ?? vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux, onOpenAttach, onCreate, ...props } as never });
	return { ...result, onOpenTmux, onOpenAttach, onCreate: onCreate as ReturnType<typeof vi.fn> };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 2 つの一覧の最初の読みが終わるまで待つ(openLaunchMenu・「+」は tmux_list の答えの前は何もしない)。 */
async function bothRead() {
	await waitFor(() => expect(of('tmux_list').length).toBeGreaterThan(0));
	await settled();
}

function emitSnapshot() {
	for (const h of handlers.get(AGENTS_SNAPSHOT_EVENT) ?? []) h({ payload: { machines: [] } });
}

beforeEach(() => {
	listing = {
		rows: [BG_IDLE, CODEX_ITERM, VELLIS_DONE, TMUX_WORKING],
		rootDisplay: '~/work/vellis',
		home: '/Users/someone',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
	};
	tmuxListing = { available: true, remote: false, defaultName: 'vellis', rows: [] };
	openAnswer = { action: 'shown' };
	calls.length = 0;
	invoke.mockClear();
	handlers.clear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-102-5 表に出ていることを Rust に知らせる
// ---------------------------------------------------------------------------

describe('AC-102-5: パネルが表に出ている間は 2 秒の間隔(agent_panel_set_shown)', () => {
	it('mount で { shown: true }・active=false で { shown: false }・戻すと true・表のまま消えると false', async () => {
		const { rerender, unmount } = mount({ active: true });
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: true }));
		await rerender({ active: false } as never);
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: false }));
		await rerender({ active: true } as never);
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: true }));
		unmount();
		await settled();
		expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: false });
	});

	it('隠れたまま mount → { shown: false }(true は送らない)', async () => {
		mount({ active: false });
		await waitFor(() => expect(of('agent_panel_set_shown').at(-1)?.args).toEqual({ shown: false }));
		await settled();
		expect(of('agent_panel_set_shown').some((c) => c.args?.shown === true)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-102-4 一覧の描画
// ---------------------------------------------------------------------------

describe('AC-102-4: 一覧(agent_panel_list の行を、待ちが先・最後の動きの新しい順に)', () => {
	// 要件111 で改めた(根拠= req-111.md 契約5)。前: sortAgentPanelRows の順(rank → 始めた時刻)= pid:4101・terminal:7・pid:45898・pid:5200。
	// 後: 待ちの行が先、あとは最後の動き(tmux の外の行は始めた時刻)の新しい順= pid:45898・terminal:7・pid:5200・pid:4101(同じ時刻は来た順)。
	it('mount で agent_panel_list を引数なしで呼び、並べて描く', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy());
		expect(of('agent_panel_list')[0].args ?? {}).toEqual({});
		const order = [...document.querySelectorAll<HTMLElement>('[data-testid^="agents-row-"]')].map((el) =>
			el.getAttribute('data-testid')!.slice('agents-row-'.length)
		);
		expect(order).toEqual(
			buildSessionRows({ tmuxRows: [], agentRows: listing.rows as unknown as AgentRow[], rootDisplay: listing.rootDisplay }).map((r) => r.key)
		);
		expect(order).toEqual(['pid:45898', 'terminal:7', 'pid:5200', 'pid:4101']);
	});

	// 要件111 で改めた(根拠= req-111.md 契約4)。前: 種類は行の文字に入っていればよかった。
	// 後: 種類は `session-kind-<key>` に印と語(Claude Code・Codex)。旧 `.agents-row-kind` は無い。ほか(状態・名前・フォルダ・場所・サブエージェント)は同じ。
	it('1 行に状態の記号と文字・名前・種類(印と語)・フォルダ・場所・サブエージェントの数。色は状態の色のトークン', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:4101')).toBeTruthy());
		for (const r of listing.rows) {
			const view = agentPanelRowView(r as unknown as AgentRow, listing.rootDisplay);
			const line = text(screen.getByTestId(`agents-row-${r.key}`));
			for (const part of [view.symbol, view.label, view.name, view.kind, view.place]) expect(line).toContain(part);
			if (view.folder !== '') expect(line).toContain(view.folder);
			if (view.detail) expect(line).toContain(view.detail);
			if (view.subagents) expect(line).toContain(view.subagents);
			const status = screen.getByTestId(`agents-status-${r.key}`);
			expect(text(status)).toContain(view.symbol);
			expect(text(status)).toContain(view.label);
			expect(status.getAttribute('style') ?? '').toContain(`var(${statusColorToken((r as unknown as AgentRow).status)})`);
			const kind = r.kind === 'codex' ? 'codex' : 'claude';
			const kindEl = screen.getByTestId(`session-kind-${r.key}`);
			expect(screen.getByTestId(`agents-row-${r.key}`).contains(kindEl), `${r.key}: the kind is in the row`).toBe(true);
			expect(text(kindEl), r.key).toBe(`${SESSION_KIND_MARKS[kind]} ${SESSION_KIND_LABELS[kind]}`);
			expect(screen.getByTestId(`agents-row-${r.key}`).querySelector('.agents-row-kind'), `${r.key}: no old kind cell`).toBeNull();
		}
		const tmux = text(screen.getByTestId('agents-row-pid:4101'));
		expect(tmux).toContain('tmux: coo');
		expect(tmux).toContain('2 subagents');
		expect(text(screen.getByTestId('agents-row-pid:5200'))).toContain('Codex');
		expect(text(screen.getByTestId('agents-row-terminal:7'))).toContain('docs');
	});

	it('AGENTS_SNAPSHOT_EVENT を受けるたびに取り直す(スナップショットは 1 つ=契約3 の 1)', async () => {
		mount();
		await waitFor(() => expect(of('agent_panel_list')).toHaveLength(1));
		await waitFor(() => expect(handlers.get(AGENTS_SNAPSHOT_EVENT)?.length ?? 0).toBeGreaterThan(0));
		listing = { ...listing, rows: [VELLIS_DONE] };
		emitSnapshot();
		await waitFor(() => expect(of('agent_panel_list')).toHaveLength(2));
		await waitFor(() => expect(screen.queryByTestId('agents-row-pid:4101')).toBeNull());
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});

	// 要件111 で改めた(根拠= req-111.md 契約6)。前: `agents-empty` に `No agents in this folder.`。後: `sessions-empty` に `No sessions in this folder.`
	it('行が無ければ No sessions in this folder.', async () => {
		listing = { ...listing, rows: [] };
		mount();
		await waitFor(() => expect(of('agent_panel_list')).toHaveLength(1));
		await settled();
		await waitFor(() => expect(text(screen.getByTestId('sessions-empty'))).toBe(SESSIONS_EMPTY_MESSAGE));
		expect(SESSIONS_EMPTY_MESSAGE).toBe('No sessions in this folder.');
	});

	it('行があれば空の文言は出さない', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy());
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
	});

	it('取得の失敗(failure)は 1 行で出し、行はそのまま', async () => {
		listing = { ...listing, failure: 'Could not read the agents list.' };
		mount();
		await waitFor(() => expect(text(screen.getByTestId('agents-failure'))).toBe('Could not read the agents list.'));
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});
});

// ---------------------------------------------------------------------------
// AC-102-13 見つからないとき・ssh の root
// ---------------------------------------------------------------------------

describe('AC-102-13: 「+」の灰色と 1 行(契約10 → 要件111 契約7・10 で 3 種類)', () => {
	async function openPlus() {
		await bothRead();
		await fireEvent.click(plus());
		await waitFor(() => expect(menuItems()).toHaveLength(3));
	}
	const disabled = (label: string) => (menuItem(label) as HTMLButtonElement).disabled;

	// 要件111 で改めた(根拠= req-111.md 契約7)。前: 2 つ(Claude Code・Codex)とも押せる。後: 3 つ(Claude Code・Codex・Terminal)とも押せる。
	it('全部あれば 3 つとも押せる', async () => {
		mount();
		await openPlus();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		expect(disabled('Claude Code')).toBe(false);
		expect(disabled('Codex')).toBe(false);
		expect(disabled('Terminal')).toBe(false);
		expect(screen.queryByTestId('agents-notice')).toBeNull();
	});

	// 要件111 で改めた(根拠= req-111.md 契約7・10)。前: メニューは開き、2 つとも灰色・`agents-notice` に tmux is not installed.。
	// 後: 「+」そのものが灰色(押してもメニューは出ない)・`tmux-notice` に tmux is not installed. と入れ方の 2 行・`agents-notice` には出さない。一覧は出す(同じ)。
	it('tmux が無い → 「+」が灰色・tmux is not installed. と入れ方(一覧は出す)', async () => {
		listing = { ...listing, tmuxAvailable: false };
		tmuxListing = { ...tmuxListing, available: false };
		mount();
		await bothRead();
		await waitFor(() => expect(plus().disabled).toBe(true));
		await fireEvent.click(plus());
		await settled();
		expect(menuItems()).toHaveLength(0);
		const notice = text(screen.getByTestId('tmux-notice'));
		expect(notice).toContain(TMUX_NOT_INSTALLED_MESSAGE);
		expect(notice).toContain(TMUX_INSTALL_HINT);
		expect(TMUX_NOT_INSTALLED_MESSAGE).toBe('tmux is not installed.');
		expect(screen.queryByTestId('agents-notice')).toBeNull();
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});

	// 要件111 で改めた(根拠= req-111.md 契約7)。前: Claude Code だけ灰色・Codex は押せる・パネルのどこかに Claude Code was not found.。
	// 後: Claude Code だけ灰色・Codex と Terminal は押せる・その 1 行は `agents-notice`(決まりの置き場)。
	it('claude が無い → Claude Code だけ灰色・Claude Code was not found.', async () => {
		listing = { ...listing, claudeFound: false };
		mount();
		await openPlus();
		expect(disabled('Claude Code')).toBe(true);
		expect(disabled('Codex')).toBe(false);
		expect(disabled('Terminal')).toBe(false);
		expect(text(screen.getByTestId('agents-notice'))).toBe('Claude Code was not found.');
	});

	// 要件111 で改めた(根拠= req-111.md 契約7)。前: Codex だけ灰色(2 つのうち)。後: Codex だけ灰色・Claude Code と Terminal は押せる。
	it('codex が無い → Codex だけ灰色', async () => {
		listing = { ...listing, codexFound: false };
		mount();
		await openPlus();
		expect(disabled('Claude Code')).toBe(false);
		expect(disabled('Codex')).toBe(true);
		expect(disabled('Terminal')).toBe(false);
	});

	// 要件111 で改めた(根拠= req-111.md (f)・契約7)。前: agent_panel_new_session を送らず、名前の欄も開かない。
	// 後: onCreate を呼ばず、agent_panel_new_session も tmux_new_session も送らず、名前の欄も出さない。
	it('灰色の項目を押しても作らず(onCreate なし・何も送らない)、名前の欄も開かない', async () => {
		listing = { ...listing, codexFound: false };
		const { onCreate } = mount();
		await openPlus();
		await fireEvent.click(menuItem('Codex'));
		await settled();
		expect(onCreate).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-name-input')).toBeNull();
		expect(document.querySelector('input[type="text"], input:not([type])')).toBeNull();
		expect(of('agent_panel_new_session')).toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
	});

	// 要件108 ステージ2 で改め(承認済みの書き換え R3・2026-12-12 由谷): ssh の root はそのマシンの root の下の行を出し、「+」で作れる(契約11・13)
	it('ssh の root → 行を出す・Agents are not available for remote folders. は出さない・「+」は押せる(要件108 契約11・13)', async () => {
		listing = { ...listing, remote: true };
		tmuxListing = { available: true, remote: true, host: 'mini', home: '/Users/someone', defaultName: 'work', rows: [] };
		mount({ rootUri: 'ssh://mini/Users/someone/work' });
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:4101')).toBeTruthy());
		await bothRead();
		expect(AGENTS_PANEL_REMOTE_MESSAGE).toBe('Agents are not available for remote folders.');
		expect(screen.queryByTestId('agents-notice')).toBeNull();
		expect(plus().disabled).toBe(false);
		expect(screen.queryByTestId('sessions-empty')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-102-7・8・9 クリック
// ---------------------------------------------------------------------------

describe('AC-102-7・8・9・14: 行を押す → agent_panel_open({ key }) の答えで開く', () => {
	async function press(key: string) {
		await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
		await fireEvent.click(screen.getByTestId(`agents-row-${key}`));
		await waitFor(() => expect(of('agent_panel_open').length).toBeGreaterThan(0));
		await settled();
	}

	it('渡すのは行の識別子だけ(pid・tty・場所・名前を渡さない=契約11 の 1)', async () => {
		mount();
		await press('pid:4101');
		const args = of('agent_panel_open')[0].args!;
		expect(Object.keys(args)).toEqual(['key']);
		expect(args.key).toBe('pid:4101');
	});

	it('Vellis の行(shown)→ 親は何もしない(Rust がそのタブを表にした)', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		openAnswer = { action: 'shown' };
		await press('terminal:7');
		expect(of('agent_panel_open')[0].args).toEqual({ key: 'terminal:7' });
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});

	it('tmux の行(tmux)→ onOpenTmux(session, false)', async () => {
		const { onOpenTmux } = mount();
		openAnswer = { action: 'tmux', session: 'coo' };
		await press('pid:4101');
		expect(onOpenTmux).toHaveBeenCalledWith('coo', false);
	});

	it('Background の行(attach)→ onOpenAttach(id, name)', async () => {
		const { onOpenAttach } = mount();
		openAnswer = { action: 'attach', id: 'd14cba8b', name: 'nightly' };
		await press('pid:45898');
		expect(onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');
	});

	it('ペインが引けない・ほかの場所(notice)→ 開かずに 1 行。AGENTS_PANEL_NOTICE_MS で消える', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { onOpenTmux, onOpenAttach } = mount();
		openAnswer = { action: 'notice', text: "Running in iTerm — it can't be shown here." };
		await press('pid:5200');
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe("Running in iTerm — it can't be shown here."));
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(AGENTS_PANEL_NOTICE_MS).toBeGreaterThanOrEqual(2000);
		expect(AGENTS_PANEL_NOTICE_MS).toBeLessThanOrEqual(10000);
		vi.advanceTimersByTime(AGENTS_PANEL_NOTICE_MS + 50);
		await settled();
		await waitFor(() => expect(screen.queryByTestId('agents-click-notice')).toBeNull());
	});

	it('スナップショットに無い行(nothing)→ 何もしない', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		openAnswer = { action: 'nothing' };
		await press('terminal:7');
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
	});
});

describe('AC-102-8・9: 右クリックのメニュー(契約7 の 5)', () => {
	async function rightClick(key: string) {
		await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId(`agents-row-${key}`));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
	}

	it('tmux の行: Open・Open and Detach Others・Copy Folder Path。Open and Detach Others → onOpenTmux(session, true)', async () => {
		const { onOpenTmux } = mount();
		openAnswer = { action: 'tmux', session: 'coo' };
		await rightClick('pid:4101');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
		await fireEvent.click(menuItem('Open and Detach Others'));
		await waitFor(() => expect(onOpenTmux).toHaveBeenCalledWith('coo', true));
		expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'pid:4101' });

		await rightClick('pid:4101');
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(onOpenTmux).toHaveBeenLastCalledWith('coo', false));
	});

	it('tmux でない行: Open・Copy Folder Path だけ', async () => {
		mount();
		await rightClick('terminal:7');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(of('agent_panel_open').at(-1)!.args).toEqual({ key: 'terminal:7' }));
	});

	it('Copy Folder Path は cwd の絶対パスを書き写す(~ は home に戻す)', async () => {
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		mount();
		await rightClick('terminal:7');
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/someone/work/vellis/docs'));
		expect(of('agent_panel_open')).toHaveLength(0);
	});

	it('agentPanelFolderPath: ~ と ~/… を home で戻す・絶対パスはそのまま・無い・相対は null', () => {
		expect(agentPanelFolderPath('~/work/vellis', '/Users/someone')).toBe('/Users/someone/work/vellis');
		expect(agentPanelFolderPath('~', '/Users/someone/')).toBe('/Users/someone');
		expect(agentPanelFolderPath('/opt/work', '/Users/someone')).toBe('/opt/work');
		expect(agentPanelFolderPath(null, '/Users/someone')).toBeNull();
		expect(agentPanelFolderPath('', '/Users/someone')).toBeNull();
		expect(agentPanelFolderPath('work/x', '/Users/someone')).toBeNull();
		expect(agentPanelFolderPath('~/x', '')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-102-11 新しいセッション → 要件111 契約7: 「+」の 3 種類のメニュー → onCreate
// ---------------------------------------------------------------------------

describe('AC-102-11 → 要件111 契約7: 新しいセッション(「+」の 3 種類 → onCreate。名前は聞かない)', () => {
	async function openPlus() {
		await bothRead();
		await fireEvent.click(plus());
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS));
	}

	// 要件111 で改めた(根拠= req-111.md (f)・契約7)。前: Claude Code → 名前の欄(既定値= defaultName)→ Enter で agent_panel_new_session({ kind, name })
	// → onOpenTmux(name, false)。後: Claude Code を選ぶとメニューを閉じて onCreate('claude') だけ。名前の欄は出さず、部品は何も作らない(作るのはページ)。
	it('Claude Code → onCreate("claude")。名前の欄を出さず、agent_panel_new_session も tmux_new_session も送らない・メニューは閉じる', async () => {
		listing = { ...listing, defaultName: 'vellis-2' };
		const { onCreate, onOpenTmux } = mount();
		await openPlus();
		await fireEvent.click(menuItem('Claude Code'));
		await settled();
		expect(onCreate).toHaveBeenCalledTimes(1);
		expect(onCreate).toHaveBeenCalledWith('claude');
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		expect(screen.queryByTestId('agents-name-input')).toBeNull();
		expect(of('agent_panel_new_session')).toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
		expect(onOpenTmux).not.toHaveBeenCalled();
	});

	// 要件111 で改めた(根拠= req-111.md (f)・契約7)。前: Codex を選び名前を変えて Enter → agent_panel_new_session({ kind: codex, name })。
	// 後: Codex → onCreate('codex')・Terminal → onCreate('shell')。名前は聞かず、部品は何も送らない。
	it('Codex → onCreate("codex")・Terminal → onCreate("shell")', async () => {
		const { onCreate } = mount();
		await openPlus();
		await fireEvent.click(menuItem('Codex'));
		await waitFor(() => expect(onCreate).toHaveBeenLastCalledWith('codex'));
		await openPlus();
		await fireEvent.click(menuItem('Terminal'));
		await waitFor(() => expect(onCreate).toHaveBeenLastCalledWith('shell'));
		expect(onCreate).toHaveBeenCalledTimes(2);
		expect(screen.queryByTestId('agents-name-input')).toBeNull();
		expect(of('agent_panel_new_session')).toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
	});

	// 要件111 で改めた(根拠= req-111.md (f)・契約7)。前: 名前の欄で Escape → 欄を閉じ、送らない。後: 種類のメニューで Escape → メニューを閉じ、作らない(名前の欄は無い)。
	it('Escape でやめる(作らない)', async () => {
		const { onCreate } = mount();
		await openPlus();
		await fireEvent.keyDown(menuItem('Claude Code'), { key: 'Escape' });
		await waitFor(() => expect(menuItems()).toHaveLength(0));
		expect(onCreate).not.toHaveBeenCalled();
		expect(of('agent_panel_new_session')).toHaveLength(0);
		expect(of('tmux_new_session')).toHaveLength(0);
	});

	// 要件111 で改めた(根拠= req-111.md (e)・契約7)。前: File ▸ New Agent Session… の openLaunchMenu が Claude Code・Codex のメニューを開く。
	// 後: File ▸ New Session… の openLaunchMenu が「+」と同じ Claude Code・Codex・Terminal のメニューを開く。
	it('File ▸ New Session… の openLaunchMenu は「+」と同じ 3 種類のメニューを開く', async () => {
		const { component } = mount();
		await bothRead();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS));
	});
});

// ---------------------------------------------------------------------------
// 2026-12-10 直し 1(reviewer 3): File ▸ New Agent Session… は ssh の root と tmux が無いときはパネルを出すだけ(契約10 の 1・4)
// 要件108 ステージ2 で ssh の root は開くように改め、要件111 で入口が File ▸ New Session… に替わった(tmux が無いときに開かないのは引き継ぐ)。
// ---------------------------------------------------------------------------

describe('reviewer 3 → 要件111: File ▸ New Session… は、tmux が無いときは種類のメニューを開かない', () => {
	// 要件111 で改めた(根拠= req-111.md 契約7・10)。前: `agents-notice` に tmux is not installed.・`.agents-menu-launch` が無い。
	// 後: `tmux-notice` に tmux is not installed.・メニュー(role="menu")が無い。メニューを開かないこと・行を出すことは同じ。
	it('tmux が無い → openLaunchMenu を呼んでもメニューは出ない(tmux is not installed. と行はそのまま)', async () => {
		listing = { ...listing, tmuxAvailable: false };
		tmuxListing = { ...tmuxListing, available: false };
		const { component } = mount();
		await waitFor(() => expect(text(screen.getByTestId('tmux-notice'))).toContain(TMUX_NOT_INSTALLED_MESSAGE));
		await settled();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(document.querySelector('[role="menu"]')).toBeNull();
		expect(text(screen.getByTestId('tmux-notice'))).toContain(TMUX_NOT_INSTALLED_MESSAGE);
		expect(screen.getByTestId('agents-row-terminal:7')).toBeTruthy();
	});

	// 要件108 ステージ2 で改め(承認済みの書き換え R3・2026-12-12 由谷): ssh の root でも「+」のメニューが出る(契約13)
	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定〔ssh の root の窓も Sessions のパネル。「+」は手元と同じ〕)。
	// 前: メニューは Claude Code・Codex・`.agents-menu-launch`・空の文言は `agents-empty`。後: メニューは Claude Code・Codex・Terminal(role="menu")・空の文言は `sessions-empty`。
	it('ssh の root → openLaunchMenu でメニューが出る(要件108 契約13・remote の 1 行は出さない)', async () => {
		listing = { ...listing, remote: true, rows: [] };
		tmuxListing = { available: true, remote: true, host: 'mini', home: '/Users/someone', defaultName: 'work', rows: [] };
		const { component } = mount({ rootUri: 'ssh://mini/Users/someone/work' });
		await waitFor(() => expect(screen.getByTestId('sessions-empty')).toBeTruthy());
		await bothRead();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS));
		expect(document.querySelector('[role="menu"]')).not.toBeNull();
		expect(screen.queryByTestId('agents-notice')).toBeNull();
	});

	// 要件111 で改めた(根拠= req-111.md 契約7)。前: メニューは Claude Code・Codex。後: Claude Code・Codex・Terminal(Claude Code が灰色なのは同じ)。
	it('tmux があり ssh でない → 今までどおり開く(claude が無くても、灰色の項目つきで開く)', async () => {
		listing = { ...listing, claudeFound: false };
		const { component } = mount();
		await bothRead();
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS));
		expect((menuItem('Claude Code') as HTMLButtonElement).disabled).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// 要件122 AC-122-5: Agents のパネルは一覧を出さず、数だけ(元= Rust の active_children=契約3 の動いている数)
// ---------------------------------------------------------------------------

describe('要件122 AC-122-5: the Agents panel shows the number only', () => {
	it('no subagent rows and no open / folded mark; the number is active_children, not the length of the tree', async () => {
		const tree = [
			{ id: 'a', state: 'running', children: [{ id: 'a1', state: 'running', children: [], more: 0 }], more: 0 },
			{ id: 'b', state: 'stalled', children: [], more: 0 },
			{ id: 'c', state: 'finished', children: [], more: 0 },
		];
		// a and a1 run; b is stalled, c finished: Rust counts 2
		listing = { ...listing, rows: [{ ...TMUX_WORKING, children: tree, active_children: 2 }] };
		mount();
		await waitFor(() => expect(screen.getByTestId('agents-row-pid:4101')).toBeTruthy());
		const line = text(screen.getByTestId('agents-row-pid:4101'));
		expect(line).toContain('2 subagents');
		expect(line).not.toContain('3 subagents');
		expect(document.querySelectorAll('[data-testid^="subagent-"]'), 'no subagent line in the panel').toHaveLength(0);
		expect(document.querySelectorAll('[data-testid^="agent-twisty-"], [data-testid^="agent-subagents-"]')).toHaveLength(0);
	});
});
