/**
 * 要件111 第2周a で TmuxPanel.issue1073.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。知らせで 1 回読む)。A で変えた所: なし(知らせで読み直すことは Sessions のパネルにも
 * 引き継ぐ。期待はすべて今のまま。数えるのは tmux_list だけ=1 回の読みは agent_panel_list → tmux_list)。
 * 不変(移す)で直したのは: import 先・prop 名(onOpen → onOpenTmux)・invoke の偽物に agent_panel_list・agent_panel_set_shown の答えを足したこと。
 *
 * --- 以下は移す前の頭のコメント ---
 *
 * Issue #1073(要件116 の試用)の受け入れテスト — tmux のパネル `TmuxPanel.svelte` が、ほかの窓(Agents の窓など)での
 * Rename Session… の知らせ `TMUX_SESSION_RENAMED_EVENT`(`tmux_session_renamed`・payload `{ from, to }`。Rust が全部の窓へ出す)を
 * 聞き、窓が前面でなくても(`active` が偽でも)一覧を 1 回読み直す(component プロジェクト・JSDOM)。
 *
 * 由谷(2026-12-17): Agents の窓で Rename Session… すると、文書の窓の TMUX のパネルの行の名前だけ遅れて変わる。
 * 原因: TmuxPanel は `active`(窓が前面でパネルが出ている)の間だけ一覧を読み直す。
 *
 * ## 実装への契約(test-writer 2026-12-17。根拠= Issue #1073 の判断の記録 1〜3)
 * - TmuxPanel は mount の間、`TMUX_SESSION_RENAMED_EVENT`(`$lib/tmux-panel`)を `listen` で聞く(`$lib/events` か
 *   `@tauri-apps/api/event` のどちらでもよい)。知らせ 1 回につき `tmux_list` を 1 回読む(今の `refresh()`)。`active` を問わない。
 *   定期の読み(setInterval)は今のまま `active` の間だけ(要件95 契約4 の 5)。知らせで定期の読みを始めない
 * - 判断 2: 知らせを受けたときの窓の root が ssh(`rootUri` が `ssh://`)なら読み直さない。root はそのときの値で決める
 *   (mount のときの root で決め打ちしない)
 * - 判断 3: 読みの途中に知らせが来ても捨てない。最後に出る一覧は知らせのあとに読んだもの(手元の root は今の generation の仕組み)
 * - unmount したら聞くのをやめる。`listen` の答えが来る前に unmount しても、答えが来たら直ちにやめる
 *   (ClaudeRenameHeldLines.subscribe と同じ作り)。`listen` が失敗しても(Tauri の外など)投げない
 *
 * ## 赤の源(実装の前)
 * TmuxPanel は `TMUX_SESSION_RENAMED_EVENT` を聞いていない。知らせを出しても `tmux_list` が呼ばれず、行の名前が古いまま。
 * 「聞くのをやめる」系のテストは、聞いていない今は緑になりうる(後始末の確かめなので、実装のあとに意味を持つ)。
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

const LOCAL_ROOT = 'file:///Users/t/ffn/works/product-vellis';
const SSH_ROOT = 'ssh://alice@nas:2222/home/alice/notes';
const SSH_HOST = 'alice@nas:2222';

/** Rust 側の今のセッションの名前(改名はこれを書き換える=ほかの窓での改名)。 */
let sessionName = 'vellis';
let remoteMode = false;
/** 真の間、tmux_list は答えを止めておく(releaseList で古い順に答える)。答えは呼ばれたときの名前で作る。 */
let holdList = false;
const heldLists: Array<() => void> = [];
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

function listingNow(): Listing {
	const row: Row = { id: '$4', name: sessionName, title: null, folder: '.', opened: 'none', activity: 1000, age: '3 min ago' };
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
import { TMUX_REFRESH_INTERVAL_MS, TMUX_REMOTE_REFRESH_INTERVAL_MS, TMUX_SESSION_RENAMED_EVENT } from '$lib/tmux-panel';

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const rowText = () => screen.getByTestId('tmux-row-$4').textContent ?? '';
const renamedHandlers = () => handlers.get(TMUX_SESSION_RENAMED_EVENT) ?? [];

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

/** ほかの窓での改名: Rust の名前を変え、全部の窓へ知らせを出す。 */
function renameElsewhere(to: string) {
	const from = sessionName;
	sessionName = to;
	for (const h of renamedHandlers()) h({ payload: { from, to } });
}

function releaseList() {
	const next = heldLists.shift();
	expect(next, 'a tmux_list is waiting for its answer').toBeDefined();
	next!();
}

beforeEach(() => {
	sessionName = 'vellis';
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

// ---------------------------------------------------------------------------
// ①② 窓が前面でない(active=false)パネル
// ---------------------------------------------------------------------------

describe('#1073 ①: a panel whose window is not in front reads the list again when a session is renamed elsewhere', () => {
	it('active=false: tmux_session_renamed (vellis → my-work) reads tmux_list once at once, and the row shows my-work', async () => {
		mount({ active: false });
		await flush();
		expect(listCalls(), 'the one read on mount').toHaveLength(1);
		expect(rowText()).toContain('vellis');

		renameElsewhere('my-work');
		await flush(); // no time passes: not the periodic read

		expect(listCalls(), 'one read for the rename, without waiting for an interval').toHaveLength(2);
		expect(rowText()).toContain('my-work');
		expect(rowText()).not.toContain('vellis');
	});

	it('before the fix the name stayed old: without the event, a panel not in front does not read again (the reason of #1073)', async () => {
		mount({ active: false });
		await flush();
		sessionName = 'my-work'; // renamed in Rust, but no event reaches this panel
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls(), 'no periodic read while not active (要件95 契約4 の 5)').toHaveLength(1);
		expect(rowText()).toContain('vellis');
	});
});

describe('#1073 ②: one read per event; the event does not start the periodic read while not active', () => {
	it('active=false: after the read for the event, no more reads come as time passes; a second event reads once more', async () => {
		mount({ active: false });
		await flush();
		expect(listCalls()).toHaveLength(1);

		renameElsewhere('my-work');
		await flush();
		expect(listCalls()).toHaveLength(2);

		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls(), 'not active: the event does not start the periodic read').toHaveLength(2);

		renameElsewhere('third');
		await flush();
		expect(listCalls(), 'one more read for the second event').toHaveLength(3);
		expect(rowText()).toContain('third');

		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls()).toHaveLength(3);
	});
});

// ---------------------------------------------------------------------------
// ③ ssh の root の窓(判断 2)
// ---------------------------------------------------------------------------

describe('#1073 ③ (判断 2): the panel of an ssh root’s window does not read again for a rename of this Mac', () => {
	it('ssh root, active=false: tmux_session_renamed does not call tmux_list', async () => {
		remoteMode = true;
		mount({ rootUri: SSH_ROOT, active: false });
		await flush();
		const base = listCalls().length;
		expect(base).toBeGreaterThanOrEqual(1);

		renameElsewhere('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});

	it('ssh root, active=true: tmux_session_renamed does not read before the 5 s tick', async () => {
		remoteMode = true;
		mount({ rootUri: SSH_ROOT, active: true });
		await flush();
		const base = listCalls().length;

		renameElsewhere('my-work');
		await flush();
		expect(listCalls(), 'no read for the event').toHaveLength(base);
		await vi.advanceTimersByTimeAsync(TMUX_REMOTE_REFRESH_INTERVAL_MS - 1);
		await flush();
		expect(listCalls(), 'still none before the remote interval').toHaveLength(base);
	});

	it('the root at the time of the event decides: ssh → local root, then the event reads', async () => {
		remoteMode = true;
		const { rerender, onOpen } = mount({ rootUri: SSH_ROOT, active: false });
		await flush();
		remoteMode = false;
		await rerender({ rootUri: LOCAL_ROOT, active: false, onOpenTmux: onOpen } as never);
		await flush();
		const base = listCalls().length;

		renameElsewhere('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base + 1);
		expect(rowText()).toContain('my-work');
	});

	it('the root at the time of the event decides: local → ssh root, then the event does not read', async () => {
		const { rerender, onOpen } = mount({ rootUri: LOCAL_ROOT, active: false });
		await flush();
		remoteMode = true;
		await rerender({ rootUri: SSH_ROOT, active: false, onOpenTmux: onOpen } as never);
		await flush();
		const base = listCalls().length;

		renameElsewhere('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});
});

// ---------------------------------------------------------------------------
// ④ 後始末
// ---------------------------------------------------------------------------

describe('#1073 ④: unmounting stops listening', () => {
	it('after unmount, no handler is left for tmux_session_renamed and the event reads nothing', async () => {
		const { unmount } = mount({ active: false });
		await flush();
		unmount();
		await flush();
		expect(renamedHandlers(), 'the listener was removed').toHaveLength(0);
		const base = listCalls().length;

		renameElsewhere('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});

	it('unmounted before listen answered: the listener is removed as soon as it is set', async () => {
		const { unmount } = mount({ active: false });
		unmount(); // before the listen promise resolves
		await flush();
		expect(renamedHandlers()).toHaveLength(0);
		const base = listCalls().length;

		renameElsewhere('my-work');
		await flush();
		expect(listCalls()).toHaveLength(base);
	});
});

// ---------------------------------------------------------------------------
// ⑤ 前面の窓(active=true)
// ---------------------------------------------------------------------------

describe('#1073 ⑤: a panel in front also reads at once on the event, and its periodic read goes on', () => {
	it('active=true: the event reads at once (before the 2 s tick); the 2 s reads keep coming afterwards', async () => {
		mount({ active: true });
		await flush();
		const base = listCalls().length;
		expect(base).toBeGreaterThanOrEqual(1);

		renameElsewhere('my-work');
		await flush();
		expect(listCalls(), 'one read for the event, at once').toHaveLength(base + 1);
		expect(rowText()).toContain('my-work');

		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls(), 'the periodic read still comes').toHaveLength(base + 2);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await flush();
		expect(listCalls()).toHaveLength(base + 3);
		expect(rowText()).toContain('my-work');
	});
});

// ---------------------------------------------------------------------------
// 判断 3: 読みの途中に来た知らせ
// ---------------------------------------------------------------------------

describe('#1073 判断 3: an event that comes while a read is out is not lost', () => {
	it('active=false: the read out has the old name; the event during it still ends with the new name shown', async () => {
		mount({ active: false });
		await flush();
		expect(rowText()).toContain('vellis');

		// A read is out (made by the first event, answers with the name at that time) …
		holdList = true;
		renameElsewhere('step-1');
		await flush();
		expect(listCalls()).toHaveLength(2);
		// … and another rename comes before it answers.
		renameElsewhere('my-work');
		await flush();
		holdList = false;
		while (heldLists.length > 0) {
			releaseList();
			await flush();
		}
		await flush();
		expect(rowText(), 'the last name shows, not the one of the read that was out').toContain('my-work');
		expect(rowText()).not.toContain('step-1');
		expect(listCalls().length, 'a read after the second event').toBeGreaterThanOrEqual(3);
		const last = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		await flush();
		expect(listCalls(), 'no periodic read starts from it').toHaveLength(last);
	});
});
