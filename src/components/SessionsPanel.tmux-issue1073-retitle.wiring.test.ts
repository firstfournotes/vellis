/**
 * 要件111 第2周a で TmuxPanel.issue1073-retitle.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。知らせで 1 回読む)。A で変えた所: なし(知らせで読み直すことは Sessions のパネルにも
 * 引き継ぐ。期待はすべて今のまま。数えるのは tmux_list だけ=1 回の読みは agent_panel_list → tmux_list)。
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを足したこと。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * Issue #1073 の残り(要件116 の試用)の受け入れテスト — tmux のパネル `TmuxPanel.svelte` が、Rust の知らせ
 * `TMUX_PANES_RETITLED_EVENT`(`tmux_panes_retitled`・payload `{ panes: string[] }`。Rename Session… で `/rename` を打ったペインの
 * タイトルが変わったとき〔長くても 5 秒で〕全部の窓へ 1 回出る)を聞き、窓が前面でなくても一覧を 1 回読み直す(component プロジェクト・JSDOM)。
 *
 * 由谷(2026-12-17・dev-req-116-stage1 #3 の試用): 「tmuxのセッション名はすぐ変わるようになりましたが、tmuxパネルのセッションの中に
 * 表示されているclaudeのセッション名だけ更新がまだ遅いです」。行の下の段(Claude Code のセッション名)はペインのタイトルで、Claude Code は
 * `/rename` を受けて少し遅れて変える。改名の知らせ(`tmux_session_renamed`)の直後の 1 回の読みでは、まだ古いタイトル。
 *
 * ## 実装への契約(test-writer 2026-12-17。根拠= Issue #1073 の判断の記録 6〜8)
 * - `src/lib/tmux-panel.ts` に `export const TMUX_PANES_RETITLED_EVENT = 'tmux_panes_retitled';`(Rust の
 *   `src-tauri/src/tmux/mod.rs` と同じ綴り)と `export interface TmuxPanesRetitled { panes: string[] }`
 * - TmuxPanel は mount の間、`TMUX_PANES_RETITLED_EVENT` も `listen` で聞き、#1073 の改名の知らせ(`listenRenamed`)と同じ決まりで
 *   読み直す: 知らせ 1 回につき `tmux_list` を 1 回(`refresh()`)・`active` を問わない・知らせで定期の読みを始めない・
 *   知らせを受けたときの root が ssh(`ssh://`)なら読まない・読みの途中の知らせを捨てない・unmount で聞くのをやめる
 *   (`listen` の答えの前の unmount も)・`listen` が失敗しても投げない。payload の中身は使わなくてよい(来たことで読み直す)
 *
 * ## 赤の源(実装の前)
 * TmuxPanel は `tmux_panes_retitled` を聞いていない。知らせを出しても `tmux_list` が呼ばれず、行のタイトルが古いまま。
 * 「聞くのをやめる」「読まない」系のテストは、聞いていない今は緑になりうる(後始末・ssh の確かめなので、実装のあとに意味を持つ)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@tauri-apps/plugin-dialog', () => ({
	message: vi.fn(async () => 'Cancel'),
	open: vi.fn(async () => null),
	save: vi.fn(async () => null),
}));

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Listing = { available: boolean; remote: boolean; host?: string; home?: string; defaultName: string; rows: Row[] };

/** Rust と同じ綴り(定数の値は別のテストで確かめる。知らせはこの綴りで出す)。 */
const RETITLED = 'tmux_panes_retitled';
const LOCAL_ROOT = 'file:///Users/t/ffn/works/product-vellis';
const SSH_ROOT = 'ssh://alice@nas:2222/home/alice/notes';
const SSH_HOST = 'alice@nas:2222';

/** Rust 側の今のペインのタイトル(Claude Code が `/rename` を受けて変える)。 */
let paneTitle = 'Alis4.local';
let remoteMode = false;
/** 真の間、tmux_list は答えを止めておく(releaseList で古い順に答える)。答えは呼ばれたときのタイトルで作る。 */
let holdList = false;
const heldLists: Array<() => void> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

function listingNow(): Listing {
	const row: Row = { id: '$4', name: 'tmuxname', title: paneTitle, folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };
	if (remoteMode) return { available: true, remote: true, host: SSH_HOST, home: '/home/alice', defaultName: 'notes-2', rows: [row] };
	return { available: true, remote: false, defaultName: 'product-vellis', rows: [row] };
}

/** agent_panel_list の答え(要件111 で足した道具。エージェントの行は無い)。 */
function agentListing(): Record<string, unknown> {
	return {
		rows: [],
		rootDisplay: remoteMode ? '~/notes' : '~/ffn/works/product-vellis',
		home: remoteMode ? '/home/alice' : '/Users/t',
		remote: remoteMode,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: remoteMode ? 'notes-2' : 'product-vellis',
		worktrees: {},
	};
}

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		const answer = listingNow();
		if (holdList) return new Promise((resolve) => heldLists.push(() => resolve(answer)));
		return answer;
	}
	if (cmd === 'agent_panel_list') return agentListing();
	if (cmd === 'agent_panel_set_shown') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

const handlers = new Map<string, Array<(event: { payload: unknown }) => void>>();
const fakeListen = async (event: string, cb: (event: { payload: unknown }) => void) => {
	handlers.set(event, [...(handlers.get(event) ?? []), cb]);
	return () => handlers.set(event, (handlers.get(event) ?? []).filter((h) => h !== cb));
};
vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn((e: string, cb: (event: { payload: unknown }) => void) => fakeListen(e, cb)) }));

import SessionsPanel from './SessionsPanel.svelte';
import * as tmuxPanel from '$lib/tmux-panel';
import { TMUX_REFRESH_INTERVAL_MS, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const rowText = () => screen.getByTestId('tmux-row-$4').textContent ?? '';
const retitledHandlers = () => handlers.get(RETITLED) ?? [];

function mount(props: Partial<{ rootUri: string | null; active: boolean }> = {}) {
	const onOpen = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: LOCAL_ROOT, active: false, onOpenTmux: onOpen, onCreate: vi.fn(), ...props } as never });
	return { ...result, onOpen };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

/** 偽の時計のまま、マイクロタスクと 0 秒のタイマーを流し切る(時刻は進めない)。 */
async function flush() {
	for (let i = 0; i < 6; i++) {
		await vi.advanceTimersByTimeAsync(0);
		await settled();
	}
}

/** Claude Code がペインのタイトルを変え、Rust が全部の窓へ知らせを出す。 */
function retitle(title: string) {
	paneTitle = title;
	for (const h of retitledHandlers()) h({ payload: { panes: ['%7'] } });
}

function releaseList() {
	const next = heldLists.shift();
	expect(next, 'a tmux_list is waiting for its answer').toBeDefined();
	next!();
}

beforeEach(() => {
	paneTitle = 'Alis4.local';
	remoteMode = false;
	holdList = false;
	heldLists.length = 0;
	calls.length = 0;
	invoke.mockClear();
	handlers.clear();
	localStorage.clear();
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

describe('#1073 (残り): the event name is the one Rust sends', () => {
	it('TMUX_PANES_RETITLED_EVENT is tmux_panes_retitled (src-tauri/src/tmux/mod.rs と同じ綴り)', () => {
		expect((tmuxPanel as unknown as Record<string, unknown>).TMUX_PANES_RETITLED_EVENT).toBe(RETITLED);
	});
});

// ---------------------------------------------------------------------------
// ⑥ 窓が前面でない(active=false)パネル
// ---------------------------------------------------------------------------

describe('#1073 ⑥: a panel whose window is not in front reads the list again when the pane titles changed', () => {
	it('active=false: tmux_panes_retitled reads tmux_list once at once, and the row shows the new title (Claude Code’s name)', async () => {
		mount({ active: false });
		await flush();
		expect(listCalls(), 'the one read on mount').toHaveLength(1);
		expect(rowText()).toContain('Alis4.local');

		retitle('my-work');
		await flush(); // no time passes: not the periodic read

		expect(listCalls(), 'one read for the word, without waiting for an interval').toHaveLength(2);
		expect(rowText()).toContain('my-work');
		expect(rowText()).not.toContain('Alis4.local');
	});

	it('before the fix the title stayed old: the rename’s read came before Claude Code changed the title, and nothing read it again', async () => {
		mount({ active: false });
		await flush();
		paneTitle = 'my-work'; // Claude Code changed the title, but no word reaches this panel
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls(), 'no periodic read while not active (要件95 契約4 の 5)').toHaveLength(1);
		expect(rowText()).toContain('Alis4.local');
	});

	it('active=true: the word also reads at once (before the 2 s tick), and the periodic read goes on', async () => {
		mount({ active: true });
		await flush();
		const base = listCalls().length;
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base + 1);
		expect(rowText()).toContain('my-work');
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'the periodic read still comes').toHaveLength(base + 2);
	});
});

// ---------------------------------------------------------------------------
// ⑦ ssh の root の窓
// ---------------------------------------------------------------------------

describe('#1073 ⑦: the panel of an ssh root’s window does not read for the titles of this Mac', () => {
	it('ssh root, active=false: tmux_panes_retitled does not call tmux_list', async () => {
		remoteMode = true;
		mount({ rootUri: SSH_ROOT, active: false });
		await flush();
		const base = listCalls().length;
		expect(base).toBeGreaterThanOrEqual(1);
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});

	it('ssh root, active=true: no read for the word before the 5 s tick', async () => {
		remoteMode = true;
		mount({ rootUri: SSH_ROOT, active: true });
		await flush();
		const base = listCalls().length;
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
		await vi.advanceTimersByTimeAsync(TMUX_REMOTE_REFRESH_INTERVAL_MS - 1);
		await flush();
		expect(listCalls()).toHaveLength(base);
	});

	it('the root at the time of the word decides: ssh → local root, then the word reads', async () => {
		remoteMode = true;
		const { rerender, onOpen } = mount({ rootUri: SSH_ROOT, active: false });
		await flush();
		remoteMode = false;
		await rerender({ rootUri: LOCAL_ROOT, active: false, onOpenTmux: onOpen } as never);
		await flush();
		const base = listCalls().length;
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base + 1);
		expect(rowText()).toContain('my-work');
	});

	it('the root at the time of the word decides: local → ssh root, then the word does not read', async () => {
		const { rerender, onOpen } = mount({ rootUri: LOCAL_ROOT, active: false });
		await flush();
		remoteMode = true;
		await rerender({ rootUri: SSH_ROOT, active: false, onOpenTmux: onOpen } as never);
		await flush();
		const base = listCalls().length;
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});
});

// ---------------------------------------------------------------------------
// ⑧ 後始末
// ---------------------------------------------------------------------------

describe('#1073 ⑧: unmounting stops listening for tmux_panes_retitled', () => {
	it('while mounted it listens; after unmount no handler is left and the word reads nothing', async () => {
		const { unmount } = mount({ active: false });
		await flush();
		expect(retitledHandlers(), 'it listens while mounted').toHaveLength(1);
		unmount();
		await flush();
		expect(retitledHandlers(), 'the listener was removed').toHaveLength(0);
		const base = listCalls().length;
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});

	it('unmounted before listen answered: the listener is removed as soon as it is set', async () => {
		const { unmount } = mount({ active: false });
		unmount(); // before the listen promise resolves
		await flush();
		expect(retitledHandlers()).toHaveLength(0);
		const base = listCalls().length;
		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});
});

// ---------------------------------------------------------------------------
// ⑨ 知らせで定期の読みを始めない・1 回の知らせに 1 回
// ---------------------------------------------------------------------------

describe('#1073 ⑨: one read per word; the word does not start the periodic read while not active', () => {
	it('active=false: after the read for the word, no more reads come as time passes; a second word reads once more', async () => {
		mount({ active: false });
		await flush();
		expect(listCalls()).toHaveLength(1);

		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(2);

		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls(), 'not active: the word does not start the periodic read').toHaveLength(2);

		retitle('third');
		await flush();
		expect(listCalls(), 'one more read for the second word').toHaveLength(3);
		expect(rowText()).toContain('third');

		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls()).toHaveLength(3);
	});

	it('the rename word and then the retitle word: the row ends with the title Claude Code took', async () => {
		// Rename Session… の知らせ(#1073)がまず出て、その読みではまだ古いタイトル。少しあとでタイトルの知らせが出る。
		mount({ active: false });
		await flush();
		for (const h of handlers.get('tmux_session_renamed') ?? []) h({ payload: { from: 'oldname', to: 'tmuxname' } });
		await flush();
		expect(rowText(), 'the rename’s read: the title is still old').toContain('Alis4.local');
		const afterRename = listCalls().length;

		retitle('my-work');
		await flush();
		expect(listCalls()).toHaveLength(afterRename + 1);
		expect(rowText()).not.toContain('Alis4.local');
		expect(rowText()).toContain('my-work');
	});

	it('a word that comes while a read is out is not lost: the last title shows', async () => {
		mount({ active: false });
		await flush();
		holdList = true;
		retitle('step-1');
		await flush();
		expect(listCalls()).toHaveLength(2);
		retitle('my-work');
		await flush();
		holdList = false;
		while (heldLists.length > 0) {
			releaseList();
			await flush();
		}
		await flush();
		expect(rowText(), 'the last title shows, not the one of the read that was out').toContain('my-work');
		expect(rowText()).not.toContain('step-1');
		const last = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls(), 'no periodic read starts from it').toHaveLength(last);
	});
});
