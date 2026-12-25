/**
 * 要件111 第2周a で TmuxPanel.req108.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3))。ssh の root の窓も Sessions のパネル(C-1 の決定)。データの読み方・灰色・5 秒・
 * 重ねない・つながらない 1 行は要件108 のまま。
 * A で変えた所(区分=仕様の変更に合わせる。根拠= docs/requirements/req-111.md 契約6・7・14・C-1 の決定):
 * - 「▾」(tmux-new-agent)が無くなり「+」(sessions-new)1 つ。灰色の条件は「+」だけで見る(AC-108-1・AC-108-5・レビュー指摘 1・2)
 * - 空の文言: No tmux sessions in this folder.(tmux-empty)→ No sessions in this folder.(sessions-empty)(契約6)
 * - 右クリックの並びに Copy Folder Path を足した(契約14・C-3)
 * - AC-108-3「作る」の 3 件: 名前の入力欄 → Enter → tmux_new_session { name, launch } → onOpen(名前, false, host) を、
 *   「+」→ Claude Code / Codex / Terminal → onCreate(launch)(名前の入力欄を出さない・部品は tmux_new_session を送らない)に替えた。
 *   openNameInput() → openLaunchMenu()(契約7・C-1)
 * - 契約16 の引数の確かめ: 作る手順を「+」→ Terminal に替え、tmux_new_session を送らないことを足した(契約7・17)
 * - AC-108-4「作った直後はすぐ取り直す」: 作るのはページになったので、ページが作った直後に呼ぶ refreshSessions() ですぐ取り直す、に替えた
 * - AC-108-5「失敗の間は openNameInput でも入力欄を開かない」→ openLaunchMenu() でもメニューを開かない
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを
 * 足したこと・`@tauri-apps/api/event` のモック・「tmux_* のほかは送らない」を「agent_panel_list・agent_panel_set_shown だけ」にしたこと。
 * 下の「確定契約」は移す前のもの(▾・作り方・openNameInput の行は上のとおり替わった)。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * 要件108 ステージ1(ssh の root の窓の tmux のパネル)の受け入れテスト — 部品 `TmuxPanel.svelte` の配線
 * (docs/requirements/req-108.md 契約3〜8・16 / AC-108-1・2・3・4・5 のページ側。component プロジェクト・JSDOM)
 *
 * Tauri の `invoke` は `$lib/ipc` のモック、確認のダイアログは `@tauri-apps/plugin-dialog` の `message` のモック
 * (要件95 の TmuxPanel.req95.wiring.test.ts と同じ作り)。Rust の答え(`tmux_list`)は窓の root が ssh のとき
 * `{ available, remote: true, host, home, defaultName, rows, remoteFailure? }`(host=窓の ssh のホスト。Rust が窓の root から決める)。
 *
 * **実装の前に赤になる理由**: 今の TmuxPanel は `listing.remote` なら行を描かず `TMUX_REMOTE_ROOT_MESSAGE` の 1 行を出し、
 * 「+」「▾」「全部を出す」を灰色にする(要件95 契約10)。`onOpen` に host を渡さない・`tmux_kill_session` に `remote` を付けない・
 * 取り直しは手元と同じ 2 秒で前の読みと重なる・`remoteFailure` を読まない・`TMUX_REMOTE_REFRESH_INTERVAL_MS` が `$lib/tmux-panel` に無い。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-12・オーケストレーターの作りの方針 10・11)
 * ```ts
 * // $lib/tmux-panel
 * export const TMUX_REMOTE_REFRESH_INTERVAL_MS = 5000;
 * export interface TmuxListing { available; remote; defaultName; rows; host?: string; home?: string; remoteFailure?: RemotePhase }
 * // props(手元の窓は今のまま 2 引数で呼ぶ)
 * onOpen: (session: string, detachOthers: boolean, host?: string) => void;
 * ```
 * - `listing.remote && listing.host` のとき(ssh の root の窓):
 *   - 行を手元と同じ部品で描く(`tmux-row-<id>`)。`TMUX_REMOTE_ROOT_MESSAGE` は出さない。「+」・▾ は使える。Show all のチェック
 *     (`tmux-show-all`)は出さず、`tmux_list` はいつも `showAll: false` で聞く(手元の窓の控え `vellis.tmux-panel` も効かない)
 *     — #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす。詳しくは TmuxPanel.issue1004.wiring.test.ts)
 *   - 行の押下・Open・Open and Detach Others・作った直後 → `onOpen(名前, detachOthers, listing.host)`(host はページが root から作らない)
 *   - 作る: `invoke('tmux_new_session', { name, launch })`(手元と同じ引数。Rust が窓の root で分ける)
 *   - End Session…: 確認の後 `invoke('tmux_kill_session', { session, remote: true })`
 *   - Rename Session… はメニューに出すが灰色(`disabled` か `aria-disabled="true"`)。押しても名前の欄にならない・`tmux_rename_session` を送らない
 *     — 要件113 ステージ2 で書き換え(2026-12-23・req-113.md 契約8・AC-113-7): 押せて、手元と同じ名前の欄になり `{ session, name }` だけを送る
 *   - 取り直し: `active` の間 `TMUX_REMOTE_REFRESH_INTERVAL_MS`(5 秒)ごと。前の `tmux_list` が終わる前に次を始めない。作る・終わらせる・
 *     開く(行の押下・Open・Open and Detach Others)の直後はすぐ取り直す(読みの途中なら、それが終わった直後に 1 回)
 *   - `remoteFailure`(cant_connect / cant_read)なら `data-testid="tmux-notice"` にその `reason`(Rust の remote_tmux_failure_message の文)を出し、
 *     行は描かない(前の行も消す)。「+」と ▾ は灰色。File ▸ New tmux Session(openNameInput)でも入力欄を開かない
 *   - `available: false`(リモートに tmux が無い)なら `tmux-notice` に `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`(`$lib/dashboard-tmux` の定数)。
 *     手元の `tmux is not installed.` は出さない。「+」と ▾ は灰色・行は無い
 * - 手元の root の窓は今のまま(`onOpen` は 2 引数・`tmux_kill_session` は `{ session }`・2 秒)
 *
 * ## 判断の記録(test-writer 2026-12-12)
 * - 失敗と tmux 無しの 1 行は、今の案内と同じ `tmux-notice` の中に出す(部品の中の「行の代わりの 1 行」の置き場は 1 つにする)
 * - リモートに tmux が無いときは手元の `Install it with: brew install tmux` を出すかどうかは固定しない(リモートは Linux のこともある)
 * - 取り直しの「重ねない」は ssh の root の窓だけ固定する(手元の 2 秒の取り直しは要件95 の振る舞いのまま。変えるかは実装に任せる)
 * - `invoke` が投げた(呼べなかった)ときの扱いは固定しない(Rust はつながらない・読めないを `Ok` の `remoteFailure` で答える=契約8)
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

/** agent_panel_list の答え(要件111 で足した道具)。ssh の root の窓の形(remote・エージェントの行は無い)。 */
function agentListing(over: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		rows: [],
		rootDisplay: '~/notes',
		home: '/home/alice',
		remote: true,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'notes-3',
		worktrees: {},
		...over,
	};
}

type Row ={ id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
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
const NOTES: Row = { id: '$1', name: 'notes', title: 'zsh', folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };
const AGENT: Row = { id: '$3', name: 'notes-2', title: '✳ claude', folder: 'sub', opened: 'here', activity: 900, age: '1 h ago' };
const CANT_CONNECT: Phase = { kind: 'cant_connect', reason: "Can't connect to alice@nas:2222. Connection refused." };
const CANT_READ: Phase = { kind: 'cant_read', reason: 'Could not read tmux sessions on alice@nas:2222. A session line cannot be read.' };

function remoteListing(over: Partial<Listing> = {}): Listing {
	return { available: true, remote: true, host: HOST, home: '/home/alice', defaultName: 'notes-3', rows: [NOTES, AGENT], ...over };
}

let listing: Listing;
/** 真の間、tmux_list は答えを止めておく(releaseList で 1 つずつ答える)。 */
let holdList = false;
const heldLists: Array<() => void> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		if (holdList) return new Promise((resolve) => heldLists.push(() => resolve(JSON.parse(JSON.stringify(listing)))));
		return JSON.parse(JSON.stringify(listing));
	}
	if (cmd === 'agent_panel_list') return agentListing({ remote: listing.remote });
	if (cmd === 'agent_panel_set_shown') return null;
	if (cmd === 'tmux_new_session') return { id: '$11', name: String(args?.name) };
	if (cmd === 'tmux_kill_session') return null;
	if (cmd === 'tmux_rename_session') return String(args?.name);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';
import {
	END_SESSION_BUTTON,
	END_SESSION_CANCEL,
	TMUX_NOT_INSTALLED_MESSAGE,
	TMUX_PANEL_STORAGE_KEY,
	TMUX_REFRESH_INTERVAL_MS,
	TMUX_REMOTE_REFRESH_INTERVAL_MS,
	TMUX_REMOTE_ROOT_MESSAGE,
} from '$lib/tmux-panel';
import { REMOTE_TMUX_NOT_INSTALLED_MESSAGE } from '$lib/dashboard-tmux';

const INTERVAL = 5000;

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};
const rowEls = () => [...document.querySelectorAll('[data-testid^="tmux-row-"]')];
const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
const plus = () => screen.getByTestId('sessions-new') as HTMLButtonElement;
const createCalls = () => calls.filter((c) => c.cmd === 'tmux_new_session' || c.cmd === 'agent_panel_new_session');
const LAUNCH_ITEMS = ['Claude Code', 'Codex', 'Terminal'];
const ROW_MENU = ['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…'];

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

/** 偽の時計のまま、マイクロタスクと 0 秒のタイマーを流し切る(waitFor は偽の時計では使わない)。 */
async function flush() {
	for (let i = 0; i < 5; i++) {
		await vi.advanceTimersByTimeAsync(0);
		await settled();
	}
}

function releaseList() {
	const next = heldLists.shift();
	expect(next, 'a tmux_list is waiting for its answer').toBeDefined();
	next!();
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
// AC-108-1(契約1・3): ssh の root の窓で、窓のホストの root の下のセッションを行で出す
// ---------------------------------------------------------------------------

describe('AC-108-1: ssh の root の答え(remote・host)なら行を描く', () => {
	it('行を手元と同じ形で描き、案内の 1 行(TMUX_REMOTE_ROOT_MESSAGE)は出さない', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		const notes = screen.getByTestId('tmux-row-$1').textContent ?? '';
		expect(notes).toContain('notes');
		expect(notes).toContain('zsh');
		expect(notes).toContain('3 min ago');
		const agent = screen.getByTestId('tmux-row-$3').textContent ?? '';
		expect(agent).toContain('✳ claude');
		expect(agent).toContain('sub');
		expect(agent).toContain('●');
		expect(agent).toMatch(/\bhere\b/);
		expect(rowEls().map((el) => el.getAttribute('data-testid'))).toEqual(['tmux-row-$1', 'tmux-row-$3']);
		expect(document.body.textContent).not.toContain(TMUX_REMOTE_ROOT_MESSAGE);
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
	});

	// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす)。もとは「「+」・▾・Show All は使える」。
	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定)。前: 「+」・▾ は使える。後: 「+」は使える・▾(tmux-new-agent)は無い。
	it('「+」は使える・▾ は無い・Show all のチェックは出ない', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		expect(plus().disabled).toBe(false);
		expect(screen.queryByTestId('tmux-new-agent')).toBeNull();
		expect(screen.queryByTestId('tmux-show-all'), 'no Show all checkbox in an ssh root’s window (not greyed: absent)').toBeNull();
	});

	// 要件111 で改めた(根拠= req-111.md 契約6・C-1 の決定)。
	// 前: tmux-empty に No tmux sessions in this folder.。後: sessions-empty に No sessions in this folder.(手元と同じ)。
	it('空なら No sessions in this folder.(手元と同じ)', async () => {
		listing = remoteListing({ rows: [] });
		mount();
		await waitFor(() => expect(screen.getByTestId('sessions-empty').textContent?.trim()).toBe('No sessions in this folder.'));
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
	});

	// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす)。もとは「Show All を入れると showAll: true で取り直す
	// (ホストやパスはページから送らない)」。
	it('ssh の窓では手元の控えが showAll: true でも Show all が効かない(tmux_list は showAll: false で聞く・ホストやパスはページから送らない)', async () => {
		localStorage.setItem(TMUX_PANEL_STORAGE_KEY, JSON.stringify({ showAll: true }));
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		expect(listCalls()[0].args, 'the first read').toEqual({ showAll: false });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		expect(screen.queryByTestId('tmux-show-all')).toBeNull();
		// Opening a row reads again at once (契約7): that read too asks without Show all.
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(listCalls().length).toBeGreaterThanOrEqual(2));
		for (const c of listCalls()) expect(c.args).toEqual({ showAll: false });
	});
});

// ---------------------------------------------------------------------------
// AC-108-2(契約4): 開く
// ---------------------------------------------------------------------------

describe('AC-108-2: 行の押下と右クリックは窓のホストを付けて onOpen', () => {
	it('クリック → onOpen(名前, false, host)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$3')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$3'));
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onOpen).toHaveBeenCalledWith('notes-2', false, HOST);
	});

	// 要件111 で改めた(根拠= req-111.md 契約14・C-3 の決定)。並びの期待だけ。
	// 前: Open / Open and Detach Others / Rename Session… / End Session…。
	// 後: Open / Open and Detach Others / Copy Folder Path / Rename Session… / End Session…。host を付ける開き方は今のまま。
	it('右クリックの Open → (名前, false, host)・Open and Detach Others → (名前, true, host)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(ROW_MENU);
		await fireEvent.click(menuItem('Open and Detach Others'));
		expect(onOpen).toHaveBeenLastCalledWith('notes', true, HOST);
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('Open'));
		expect(onOpen).toHaveBeenLastCalledWith('notes', false, HOST);
	});

	it('host は Rust の答えのもの(ページは root の URI からホストを作らない)', async () => {
		listing = remoteListing({ host: 'work' });
		const { onOpen } = mount({ rootUri: 'ssh://other-name/home/me/notes' });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		expect(onOpen).toHaveBeenCalledWith('notes', false, 'work');
	});
});

// ---------------------------------------------------------------------------
// AC-108-3(契約5・6・16): 作る・終わらせる
// ---------------------------------------------------------------------------

// 要件111 で改めた(根拠= req-111.md (e)(f)・契約7・C-1 の決定〔ssh の root の窓も「+」は手元と同じ onCreate〕)。この describe の 3 件。
// 前: 「+」→ 名前の入力欄(既定値 defaultName)→ Enter で tmux_new_session { name, launch: 'shell' } → onOpen(名前, false, host)・
//     ▾ の Claude Code / Codex も同じ・openNameInput() も入力欄を開く。
// 後: 「+」→ Claude Code / Codex / Terminal のメニュー → onCreate(launch)。名前の入力欄を出さない・部品は tmux_new_session を送らない
//     (作る・開くはページの createSession)。File ▸ New Session… は openLaunchMenu() で、ssh の root でも同じメニューを開く。
describe('AC-108-3: 作る(+・File ▸ New Session…)→ 要件111: 3 種類のメニュー → onCreate', () => {
	it('+ → Claude Code / Codex / Terminal のメニュー → Terminal で onCreate("shell")。名前の入力欄は出ず、tmux_new_session を送らない', async () => {
		const { onOpen, onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.click(plus());
		await waitFor(() => expect(menuItems()).toHaveLength(3));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		await fireEvent.click(menuItem('Terminal'));
		expect(onCreate).toHaveBeenCalledTimes(1);
		expect(onCreate).toHaveBeenCalledWith('shell');
		await settled();
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		expect(createCalls()).toHaveLength(0);
		expect(onOpen).not.toHaveBeenCalled();
	});

	it('Claude Code / Codex はその launch で onCreate(ssh の root でも押せる)', async () => {
		const { onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.click(plus());
		await waitFor(() => expect(menuItems()).toHaveLength(3));
		expect(isDisabled(menuItem('Claude Code'))).toBe(false);
		expect(isDisabled(menuItem('Codex'))).toBe(false);
		await fireEvent.click(menuItem('Claude Code'));
		expect(onCreate).toHaveBeenLastCalledWith('claude');

		await fireEvent.click(plus());
		await waitFor(() => expect(menuItems()).toHaveLength(3));
		await fireEvent.click(menuItem('Codex'));
		expect(onCreate).toHaveBeenLastCalledWith('codex');
		expect(onCreate).toHaveBeenCalledTimes(2);
		expect(createCalls()).toHaveLength(0);
	});

	it('openLaunchMenu()(File ▸ New Session…)も ssh の root で 3 種類のメニューを開く(名前の入力欄は出ない)', async () => {
		const { component } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await waitFor(() => expect(menuItems()).toHaveLength(3));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(LAUNCH_ITEMS);
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
	});
});

describe('AC-108-3: End Session… は確認の後 tmux_kill_session { session, remote: true }', () => {
	it('答えが End Session → { session: 名前, remote: true }', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'notes', remote: true }));
	});

	it('Cancel なら送らない', async () => {
		dialog.mockResolvedValue(END_SESSION_CANCEL);
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		await settled();
		expect(calls.filter((c) => c.cmd === 'tmux_kill_session')).toHaveLength(0);
	});
});

// 要件113 ステージ2 で改めた(2026-12-23・仕様の変更に合わせる=後回しにしていた機能を足した。根拠= req-113.md 契約8・AC-113-7、req-116.md (g))。
// 前: 「Rename Session… は ssh の root では灰色」= 押せない・押しても名前の欄にならない・tmux_rename_session を送らない。
// 後: 押せる・押すと名前の欄になる・押しただけでは送らない・Enter で tmux_rename_session { session, name } を 1 回だけ(host を渡さない=契約16)。
// 入力・エラー・読み直しの細かい所は SessionsPanel.req113s2.wiring.test.ts。
describe('要件108 (d) → 要件113 ステージ2: Rename Session… は ssh の root でも押せる', () => {
	it('押すと名前の欄になり、Enter で tmux_rename_session { session, name } を送る', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		const rename = menuItem('Rename Session…');
		expect(isDisabled(rename)).toBe(false);
		expect(isDisabled(menuItem('Open'))).toBe(false);
		expect(isDisabled(menuItem('End Session…'))).toBe(false);
		await fireEvent.click(rename);
		const input = (await waitFor(() => screen.getByTestId('tmux-rename-input'))) as HTMLInputElement;
		expect(calls.filter((c) => c.cmd === 'tmux_rename_session')).toHaveLength(0);
		expect(input.value).toBe('notes');
		await fireEvent.input(input, { target: { value: 'renamed' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(calls.filter((c) => c.cmd === 'tmux_rename_session')).toHaveLength(1));
		expect(calls.find((c) => c.cmd === 'tmux_rename_session')!.args).toEqual({ session: 'notes', name: 'renamed' });
	});
});

describe('契約16: ssh の root でもページから送るのは名前・起動の語・真偽だけ', () => {
	// 要件111 で改めた(根拠= req-111.md 契約7・17・C-1 の決定)。
	// 前: 「+」→ 名前の入力欄 → Enter で tmux_new_session { name, launch } を送り、そのキーも確かめる。tmux_* のほかは何も送らない。
	// 後: 「+」→ Terminal は onCreate('shell') で、部品は tmux_new_session を送らない。tmux_* のキーは tmux_list { showAll }・
	//     tmux_kill_session { session, remote } のまま。tmux_* のほかは agent_panel_list(ssh の root では Show All が効かないので引数なし)と
	//     agent_panel_set_shown { shown } だけ(道具の直し)。
	it('tmux_list { showAll } / tmux_kill_session { session, remote }。作るのは onCreate で、tmux_new_session は送らない', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす): Show all を押す手順を外した(ssh の窓にチェックは無い)。
		await fireEvent.click(plus());
		await waitFor(() => expect(menuItems()).toHaveLength(3));
		await fireEvent.click(menuItem('Terminal'));
		expect(onCreate).toHaveBeenCalledWith('shell');
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', expect.anything()));
		const allowed: Record<string, string[]> = {
			tmux_list: ['showAll'],
			tmux_kill_session: ['remote', 'session'],
		};
		const tmuxCalls = calls.filter((c) => c.cmd.startsWith('tmux_'));
		expect(tmuxCalls.length).toBeGreaterThan(0);
		for (const c of tmuxCalls) {
			expect(Object.keys(allowed), c.cmd).toContain(c.cmd);
			expect(Object.keys(c.args ?? {}).sort(), c.cmd).toEqual(allowed[c.cmd]);
			for (const v of Object.values(c.args ?? {})) expect(['string', 'boolean']).toContain(typeof v);
		}
		expect(createCalls()).toHaveLength(0);
		for (const c of calls.filter((c) => !c.cmd.startsWith('tmux_'))) {
			expect(['agent_panel_list', 'agent_panel_set_shown'], c.cmd).toContain(c.cmd);
			if (c.cmd === 'agent_panel_list') expect(Object.keys(c.args ?? {}), 'no Show All in an ssh root').toEqual([]);
			else expect(Object.keys(c.args ?? {})).toEqual(['shown']);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-108-4(契約7): 取り直し
// ---------------------------------------------------------------------------

describe('AC-108-4: 取り直しは 5 秒・active の間だけ・重ねない・操作の直後にすぐ', () => {
	it('TMUX_REMOTE_REFRESH_INTERVAL_MS は 5000(手元の 2 秒とは別)', () => {
		expect(TMUX_REMOTE_REFRESH_INTERVAL_MS).toBe(INTERVAL);
		expect(TMUX_REFRESH_INTERVAL_MS).toBe(2000);
	});

	it('ssh の root は 5 秒ごと(2 秒では取り直さない)', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		const base = listCalls().length;
		expect(base).toBeGreaterThanOrEqual(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls(), 'not at 2 s').toHaveLength(base);
		await vi.advanceTimersByTimeAsync(INTERVAL - TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls(), 'at 5 s').toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(INTERVAL);
		expect(listCalls(), 'at 10 s').toHaveLength(base + 2);
		await vi.advanceTimersByTimeAsync(INTERVAL - 1);
		expect(listCalls()).toHaveLength(base + 2);
	});

	it('active=false で止まり、true に戻すとすぐ取り直す', async () => {
		vi.useFakeTimers();
		const onOpen = vi.fn();
		const { rerender } = mount({ onOpenTmux: onOpen });
		await flush();
		await rerender({ rootUri: ROOT, active: false, onOpenTmux: onOpen } as never);
		await flush();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(INTERVAL * 4);
		expect(listCalls()).toHaveLength(before);
		await rerender({ rootUri: ROOT, active: true, onOpenTmux: onOpen } as never);
		await flush();
		expect(listCalls().length).toBeGreaterThan(before);
	});

	it('前の tmux_list が終わる前に次を始めない', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		const base = listCalls().length;
		holdList = true;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls()).toHaveLength(base + 1);
		await vi.advanceTimersByTimeAsync(INTERVAL * 4);
		await flush();
		expect(listCalls(), 'a read has not answered: no other read starts').toHaveLength(base + 1);
		holdList = false;
		releaseList();
		await flush();
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls().length, 'after it answered, the reads go on').toBeGreaterThan(base + 1);
	});

	it('End Session… の直後はすぐ取り直す(5 秒を待たない)', async () => {
		vi.useFakeTimers();
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await flush();
		const before = listCalls().length;
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await flush();
		await fireEvent.click(menuItem('End Session…'));
		await flush();
		expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'notes', remote: true });
		expect(listCalls().length).toBeGreaterThan(before);
	});

	// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定。作るのはページの createSession になった)。
	// 前: 「+」→ Enter で部品が tmux_new_session を送り、その直後にすぐ取り直す。
	// 後: 「+」→ Terminal で onCreate('shell') だけ(部品は送らない)。ページが作った直後に呼ぶ refreshSessions() で、5 秒を待たずにすぐ取り直す。
	it('作った直後(ページが refreshSessions() を呼ぶ)はすぐ取り直す', async () => {
		vi.useFakeTimers();
		const { component, onCreate } = mount();
		await flush();
		await fireEvent.click(plus());
		await flush();
		await fireEvent.click(menuItem('Terminal'));
		await flush();
		expect(onCreate).toHaveBeenCalledWith('shell');
		expect(createCalls()).toHaveLength(0);
		const before = listCalls().length;
		(component as unknown as { refreshSessions: () => void }).refreshSessions();
		await flush();
		expect(listCalls().length).toBeGreaterThan(before);
		expect(listCalls().at(-1)?.args).toEqual({ showAll: false });
	});

	it('行を押して開いた直後・Open and Detach Others の直後はすぐ取り直す', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		let before = listCalls().length;
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await flush();
		expect(listCalls().length, 'right after the row is opened').toBeGreaterThan(before);

		before = listCalls().length;
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$3'));
		await flush();
		await fireEvent.click(menuItem('Open and Detach Others'));
		await flush();
		expect(listCalls().length, 'right after Open and Detach Others').toBeGreaterThan(before);
	});

	it('読みの途中に開いたら、その読みが終わった直後に 1 回だけ取り直す(重ねない)', async () => {
		vi.useFakeTimers();
		mount();
		await flush();
		const base = listCalls().length;
		holdList = true;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls()).toHaveLength(base + 1);
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		await flush();
		expect(listCalls(), 'no read while one is on its way').toHaveLength(base + 1);
		holdList = false;
		releaseList();
		await flush();
		expect(listCalls(), 'one read right after it answered').toHaveLength(base + 2);
	});
});

// ---------------------------------------------------------------------------
// AC-108-5(契約8): つながらない・読めない・tmux が無い
// ---------------------------------------------------------------------------

// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定。この describe の「+ と ▾」の所と openNameInput の 1 件)。
// 前: 「+」と ▾ は灰色・openNameInput() でも入力欄を開かない。
// 後: 「+」(sessions-new)は灰色・▾ は無い・openLaunchMenu() でもメニューを開かない。理由の 1 行・行を残さないことは要件108 のまま。
describe('AC-108-5: 失敗の 1 行と灰色。古い行を残さない', () => {
	for (const [label, phase] of [
		['つながらない(cant_connect)', CANT_CONNECT],
		['読めない(cant_read)', CANT_READ],
	] as const) {
		it(`${label}: 理由の 1 行を出し、行は無く、+ は灰色・▾ は無い`, async () => {
			listing = remoteListing({ rows: [], remoteFailure: phase });
			mount();
			await waitFor(() => expect(screen.getByTestId('tmux-notice').textContent).toContain(phase.reason));
			expect(screen.getByTestId('tmux-notice').textContent).not.toContain(TMUX_REMOTE_ROOT_MESSAGE);
			expect(rowEls()).toHaveLength(0);
			expect(screen.queryByTestId('sessions-empty')).toBeNull();
			expect(plus().disabled).toBe(true);
			expect(screen.queryByTestId('tmux-new-agent')).toBeNull();
		});
	}

	it('読めていた行は、次の取り直しが失敗したら消える(古い行を押させない)。直れば戻る', async () => {
		vi.useFakeTimers();
		const { onOpen } = mount();
		await flush();
		expect(screen.getByTestId('tmux-row-$1')).toBeTruthy();
		listing = remoteListing({ rows: [], remoteFailure: CANT_CONNECT });
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(rowEls(), 'the last rows are dropped').toHaveLength(0);
		expect(screen.getByTestId('tmux-notice').textContent).toContain(CANT_CONNECT.reason);
		expect(plus().disabled).toBe(true);
		expect(onOpen).not.toHaveBeenCalled();

		listing = remoteListing();
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(screen.getByTestId('tmux-row-$1')).toBeTruthy();
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
		expect(plus().disabled).toBe(false);
	});

	it('失敗の間は File ▸ New Session…(openLaunchMenu)でもメニューを開かない', async () => {
		listing = remoteListing({ rows: [], remoteFailure: CANT_READ });
		const { component, onCreate } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		(component as unknown as { openLaunchMenu: () => void }).openLaunchMenu();
		await settled();
		expect(menuItems()).toHaveLength(0);
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		expect(onCreate).not.toHaveBeenCalled();
	});

	// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる ※。根拠= req-111.md 契約19「接続先に tmux が無ければ (10) と
	// 同じく何も作らずに知らせる」・AC-111-15〔ssh の root の窓で AC-111-9 と同じ〕・契約10〔`tmux is not installed.` と入れ方
	// `brew install tmux`〕)。※ 接続先が Linux でも契約10 の字面どおり brew の 1 行を出す(判断の記録 ステージ2)。
	//   前: tmux-notice に REMOTE_TMUX_NOT_INSTALLED_MESSAGE(`tmux is not installed on this machine.`)・手元の文は出さない
	//   後: tmux-notice に手元と同じ TMUX_NOT_INSTALLED_MESSAGE と TMUX_INSTALL_HINT。`… on this machine.` は出さない
	it('リモートに tmux が無い(available: false): tmux is not installed. と入れ方(手元と同じ)、+ は灰色・▾ は無い、行は無い', async () => {
		expect(REMOTE_TMUX_NOT_INSTALLED_MESSAGE).toBe('tmux is not installed on this machine.');
		listing = remoteListing({ available: false, rows: [] });
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice').textContent).toContain(TMUX_NOT_INSTALLED_MESSAGE));
		const notice = screen.getByTestId('tmux-notice').textContent ?? '';
		expect(notice).toContain('Install it with: brew install tmux');
		expect(notice).not.toContain(REMOTE_TMUX_NOT_INSTALLED_MESSAGE);
		expect(notice).not.toContain(TMUX_REMOTE_ROOT_MESSAGE);
		expect(rowEls()).toHaveLength(0);
		expect(plus().disabled).toBe(true);
		expect(screen.queryByTestId('tmux-new-agent')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-108-7(契約10): 手元の root の窓は今のまま
// ---------------------------------------------------------------------------

describe('AC-108-7: 手元の root の窓の呼び方は変えない', () => {
	it('onOpen は 2 引数のまま・End Session… は { session } のまま', async () => {
		listing = { available: true, remote: false, defaultName: 'product-vellis', rows: [NOTES] };
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const { onOpen } = mount({ rootUri: 'file:///Users/t/ffn/works/product-vellis' });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onOpen.mock.calls[0]).toHaveLength(2);
		expect(onOpen.mock.calls[0]).toEqual(['notes', false]);
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		expect(isDisabled(menuItem('Rename Session…'))).toBe(false);
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'notes' }));
	});
});

// ---------------------------------------------------------------------------
// 仕上げのレビュー(d4569461)の指摘 1・2(オーケストレーターの決めた直し方。test-writer 2026-12-12)
// - ssh の root かどうかは prop の `rootUri` が `ssh://` で始まるかで決める(Rust の答えを待たない)。最初の読みから 5 秒・重ねない
// - `rootUri` が替わったら(ssh の root が関わる切り替え)、古い listing を捨てる(行を消し、「+」・▾ は答えが来るまで灰色)・
//   読みの途中の印を戻して新しい root ですぐ読み直す・古い読みの答えは捨てる
// - 手元の root どうしの切り替えは固定しない(要件95 の振る舞いのまま)
// ---------------------------------------------------------------------------

const HOST_B = 'bob@other:22';
const ROOT_B = 'ssh://bob@other:22/srv/work';
const WORK: Row = { id: '$7', name: 'work', title: 'bash', folder: '.', opened: 'none', activity: 1100, age: '1 min ago' };
const LOCAL_ROOT = 'file:///Users/t/ffn/works/product-vellis';
const LOCAL: Row = { id: '$2', name: 'product-vellis', title: 'zsh', folder: '.', opened: 'none', activity: 1200, age: 'now' };

function remoteListingB(over: Partial<Listing> = {}): Listing {
	return { available: true, remote: true, host: HOST_B, home: '/srv', defaultName: 'work-2', rows: [WORK], ...over };
}
function localListing(): Listing {
	return { available: true, remote: false, defaultName: 'product-vellis-2', rows: [LOCAL] };
}
/**
 * Answer every held tmux_list (with `listing` as it is now). A `rerender` in this harness re-runs the panel's `active`
 * effect as well as the root's, so one root change may start more than one read here (the page changes one prop).
 */
function releaseAll() {
	expect(heldLists.length, 'a tmux_list is waiting for its answer').toBeGreaterThan(0);
	while (heldLists.length > 0) heldLists.shift()!();
}
// 要件111 で改めた(根拠= req-111.md 契約7・C-1 の決定)。前: 「+」(tmux-new)と ▾(tmux-new-agent)の両方が灰色。
// 後: 「+」(sessions-new)が灰色(▾ は無い)。下のテストの「+ ▾ は灰色」はこの関数で見る(答えを待つ間の灰色・答えで戻ることは同じ)。
const newButtonsDisabled = () => plus().disabled === true && screen.queryByTestId('tmux-new-agent') === null;

describe('レビュー指摘 1(契約7・AC-108-4): ssh の root は rootUri で決め、最初の読みから 5 秒・重ねない', () => {
	it('最初の tmux_list が答えない間は、5 秒・15 秒進めても 2 本目を始めない。答え(cant_connect)が来たら失敗の 1 行・行は無い・+ ▾ は灰色', async () => {
		vi.useFakeTimers();
		holdList = true;
		mount();
		await flush();
		expect(listCalls(), 'the first read').toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'not at 2 s (the first read has not answered)').toHaveLength(1);
		await vi.advanceTimersByTimeAsync(INTERVAL - TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'not at 5 s (the first read has not answered)').toHaveLength(1);
		await vi.advanceTimersByTimeAsync(10_000);
		await flush();
		expect(listCalls(), 'not at 15 s (the first read has not answered)').toHaveLength(1);

		// The first read answers at 15 s that the machine cannot be reached: its answer is used (not thrown away).
		listing = remoteListing({ rows: [], remoteFailure: CANT_CONNECT });
		holdList = false;
		releaseList();
		await flush();
		expect(screen.getByTestId('tmux-notice').textContent).toContain(CANT_CONNECT.reason);
		expect(rowEls()).toHaveLength(0);
		expect(newButtonsDisabled()).toBe(true);
	});

	it('手元の root から ssh の root に替えた直後も重ねない(答えが来るまで 2 秒ごとに読まない)。手元の行は残さず、+ ▾ は灰色', async () => {
		vi.useFakeTimers();
		listing = localListing();
		const onOpen = vi.fn();
		const { rerender } = mount({ rootUri: LOCAL_ROOT, onOpenTmux: onOpen });
		await flush();
		expect(screen.getByTestId('tmux-row-$2')).toBeTruthy();

		listing = remoteListing();
		holdList = true;
		const base = listCalls().length;
		await rerender({ rootUri: ROOT, active: true, onOpenTmux: onOpen } as never);
		await flush();
		const switched = listCalls().length;
		expect(switched, 'the root change reads the ssh root at once').toBeGreaterThanOrEqual(base + 1);
		expect(rowEls(), 'this Mac’s rows are not kept for the ssh root').toHaveLength(0);
		expect(newButtonsDisabled(), '+ and ▾ wait for the answer').toBe(true);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'not at 2 s').toHaveLength(switched);
		await vi.advanceTimersByTimeAsync(15_000 - TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'not at 15 s').toHaveLength(switched);

		holdList = false;
		releaseAll();
		await flush();
		expect(screen.getByTestId('tmux-row-$1')).toBeTruthy();
		await fireEvent.click(screen.getByTestId('tmux-row-$1'));
		expect(onOpen).toHaveBeenLastCalledWith('notes', false, HOST);
	});
});

describe('レビュー指摘 2: root を替えたら(ssh の root が関わる切り替え)古い行を押させない', () => {
	it('ssh://A → ssh://B: B の答えの前に A の行は無く、+ ▾ は灰色。開いていた A の行のメニューから End Session / Open が呼べない。B の答えで B の行が出る', async () => {
		vi.useFakeTimers();
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		const onOpen = vi.fn();
		const { rerender } = mount({ onOpenTmux: onOpen });
		await flush();
		expect(screen.getByTestId('tmux-row-$1')).toBeTruthy();
		// A's row menu is open when the root changes.
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
		await flush();
		expect(menuItems().length).toBeGreaterThanOrEqual(3);

		listing = remoteListingB();
		holdList = true;
		const base = listCalls().length;
		await rerender({ rootUri: ROOT_B, active: true, onOpenTmux: onOpen } as never);
		await flush();
		expect(listCalls().length, 'B is read at once').toBeGreaterThanOrEqual(base + 1);
		expect(screen.queryByTestId('tmux-row-$1'), 'A’s rows are gone before B answers').toBeNull();
		expect(screen.queryByTestId('tmux-row-$3')).toBeNull();
		expect(rowEls()).toHaveLength(0);
		expect(newButtonsDisabled(), '+ and ▾ wait for B’s answer').toBe(true);
		for (const label of ['End Session…', 'Open', 'Open and Detach Others']) {
			const item = menuItems().find((el) => el.textContent?.trim() === label);
			if (item) {
				await fireEvent.click(item);
				await flush();
			}
		}
		expect(calls.filter((c) => c.cmd === 'tmux_kill_session'), 'A’s row cannot be ended through B').toHaveLength(0);
		expect(onOpen, 'A’s row cannot be opened').not.toHaveBeenCalled();

		holdList = false;
		releaseAll();
		await flush();
		expect(screen.getByTestId('tmux-row-$7')).toBeTruthy();
		expect(screen.queryByTestId('tmux-row-$1')).toBeNull();
		expect(newButtonsDisabled()).toBe(false);
		await fireEvent.click(screen.getByTestId('tmux-row-$7'));
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onOpen).toHaveBeenLastCalledWith('work', false, HOST_B);
	});

	it('ssh://A の読みの途中で ssh://B に替えたら、途中の印を戻してすぐ B を読み、遅れて来た A の答えは捨てる', async () => {
		vi.useFakeTimers();
		const onOpen = vi.fn();
		const { rerender } = mount({ onOpenTmux: onOpen });
		await flush();
		const base = listCalls().length;
		holdList = true;
		await vi.advanceTimersByTimeAsync(INTERVAL);
		await flush();
		expect(listCalls(), 'A’s read is on its way').toHaveLength(base + 1);

		await rerender({ rootUri: ROOT_B, active: true, onOpenTmux: onOpen } as never);
		await flush();
		expect(listCalls().length, 'B is read at once, without waiting for A’s read').toBeGreaterThanOrEqual(base + 2);
		expect(rowEls()).toHaveLength(0);

		// A's late answer (A's rows; the first held read) is thrown away.
		listing = remoteListing();
		releaseList();
		await flush();
		expect(rowEls(), 'A’s late answer does not bring A’s rows back').toHaveLength(0);
		expect(newButtonsDisabled()).toBe(true);

		listing = remoteListingB();
		holdList = false;
		releaseAll();
		await flush();
		expect(rowEls().map((el) => el.getAttribute('data-testid'))).toEqual(['tmux-row-$7']);
		await fireEvent.click(screen.getByTestId('tmux-row-$7'));
		expect(onOpen).toHaveBeenLastCalledWith('work', false, HOST_B);
	});

	it('ssh の root → 手元の root: 手元の答えの前に ssh の行は無い。答えで手元の行が出て、onOpen は 2 引数', async () => {
		vi.useFakeTimers();
		const onOpen = vi.fn();
		const { rerender } = mount({ onOpenTmux: onOpen });
		await flush();
		expect(screen.getByTestId('tmux-row-$1')).toBeTruthy();

		listing = localListing();
		holdList = true;
		await rerender({ rootUri: LOCAL_ROOT, active: true, onOpenTmux: onOpen } as never);
		await flush();
		expect(rowEls(), 'the ssh root’s rows are gone before this Mac answers').toHaveLength(0);

		holdList = false;
		releaseAll();
		await flush();
		expect(screen.getByTestId('tmux-row-$2')).toBeTruthy();
		await fireEvent.click(screen.getByTestId('tmux-row-$2'));
		expect(onOpen).toHaveBeenCalledTimes(1);
		expect(onOpen.mock.calls[0]).toEqual(['product-vellis', false]);
	});
});
