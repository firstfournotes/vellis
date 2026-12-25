/**
 * 要件111 第2周a で AgentSessionsPanel.req103.wiring.test.ts から移した(2026-12-18)。部品は `SessionsPanel.svelte`
 * (決まり= docs/requirements/req-111.md 判断の記録「ステージ1」の 1(C-1)・5(C-3)。TmuxPanel.svelte と AgentSessionsPanel.svelte を置き換える)。
 * A で変えた所: なし(期待はすべて今のまま)。
 * 不変(移す)で直したのは: import 先・invoke の偽物に tmux_list の答え(tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行)を
 * 足したこと・`$lib/events` のモック。
 *
 * --- 以下は移す前の頭のコメント(要件103 周回2) ---
 *
 * 要件103 周回2(Web の側)の受け入れテスト — 部品 `AgentSessionsPanel.svelte`: 行を押す道が「同じ関数」`openAgentRow` を通ること、
 * Agents の窓から渡された行を開けなかったときの 1 行を出す口 `showNotice`
 * (docs/requirements/req-103.md 契約1 の 2・3 / AC-103-4 の Web の部分。component プロジェクト・JSDOM)。
 * 関数そのものの値は src/lib/agents/agent-panel-open.req103.acceptance.test.ts、文書の窓のページの配線の走査は
 * src/lib/agents/agent-root.req103.acceptance.test.ts。要件102 のパネルのテスト(./AgentSessionsPanel.req102.wiring.test.ts)は書き換えない
 * (あちらは `$lib/ipc` を差し替えて `agent_panel_open({ key })` と答えごとの動きを見ている。関数を外に出しても同じに通る)。
 *
 * ## 実装への約束(全文は src/lib/agents/agent-root.req103.acceptance.test.ts の冒頭。ここはパネルの分)
 * - 行のクリック・右クリックの `Open` → `openAgentRow(key, false, handlers)`、`Open and Detach Others` → `openAgentRow(key, true, handlers)`
 *   (`$lib/agents/agent-panel-open`)。パネルは自分で `agent_panel_open` を呼ばない
 * - `handlers` = `{ onOpenTmux, onOpenAttach, onNotice }`: `onOpenTmux`・`onOpenAttach` は props の同じ名前の関数に届き、`onNotice(text)` は
 *   今の 1 行(`data-testid="agents-click-notice"`・`AGENTS_PANEL_NOTICE_MS` で消える)を出す
 * - `export function showNotice(text: string): void`: 同じ 1 行を外から出す口(文書の窓のページが、Agents の窓から渡された行の答えが
 *   notice だったときに呼ぶ)。一覧が届く前でも出る。Rust には何も送らない
 *
 * ## 周回4(2026-12-11・確かめ 2 回目の M-1 の直し)— パネルは変えない
 * `openAgentRow` の handlers に「何も無かった」の口 `onNothing?: () => void` が足される(答えが `nothing` のときだけ呼ばれる。渡すのは文書の窓の
 * ページの `openRowFromAgentsWindow` だけ)。**パネルの行のクリック・メニューの Open・Open and Detach Others は `onNothing` を渡さない**
 * (押した行が一覧から消えていたときは今までどおり何も出さない= 要件102 の 'スナップショットに無い行(nothing)→ 何もしない' のまま)。
 * 足した 1 本('a press hands over no door for "nothing"…')は今も緑= 変えない動きの守り(未実装を理由に赤にはならない)。
 *
 * ## 赤の源
 * 今のパネルは自分で `agent_panel_open` を呼び、`openAgentRow` を通らない(呼ばれた回数が 0)・`showNotice` が無い(関数でない)ので赤。描画自体は通る
 * (このテストは `$lib/agents/agent-panel-open` を差し替えるだけで、自分では import しない)。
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
type RowHandlers = {
	onOpenTmux?: (session: string, detachOthers: boolean) => void;
	onOpenAttach?: (sessionId: string, name: string) => void;
	onNotice?: (text: string) => void;
	onNothing?: () => void;
};

const NOW = 1_796_700_000_000;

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

const VELLIS = row('terminal:7', { name: 'release-notes', cwd: '~/work/vellis/docs', started_at_ms: NOW - 100_000 });
const TMUX = row('pid:4101', { origin: { place: 'tmux', tty: 'ttys031', session: 'coo' } });
const BACKGROUND = row('pid:45898', { origin: { place: 'background', tty: null }, name: 'nightly', started_at_ms: NOW - 50_000 });
const ITERM = row('pid:5200', { kind: 'codex', origin: { place: 'app', name: 'iTerm', tty: 'ttys004' }, name: 'codex', cwd: '~/work/vellis/src' });

let listing: Listing;
/** tmux_list の答え(要件111 で足した道具)。tmux があり、tmux のセッションは無い= エージェントの行はどれも自分の行で出る。 */
const tmuxListing = { available: true, remote: false, defaultName: 'vellis', rows: [] as unknown[] };
/** 一覧の答えを止めておく(届く前の状態を作る)。 */
let holdListing = false;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'agent_panel_list') {
		if (holdListing) return new Promise(() => {});
		return JSON.parse(JSON.stringify(listing));
	}
	if (cmd === 'tmux_list') return JSON.parse(JSON.stringify(tmuxListing));
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

vi.mock('@tauri-apps/api/event', () => ({
	listen: vi.fn(async () => () => {}),
	emit: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));

const openAgentRow = vi.fn(async (_key: string, _detachOthers: boolean, _handlers: RowHandlers) => {});
vi.mock('$lib/agents/agent-panel-open', () => ({
	openAgentRow: (key: string, detachOthers: boolean, handlers: RowHandlers) => openAgentRow(key, detachOthers, handlers),
}));

import SessionsPanel from './SessionsPanel.svelte';
import { AGENTS_PANEL_NOTICE_MS } from '$lib/agents/agent-panel';

const ROOT = 'file:///Users/someone/work/vellis';
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (label: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === label);
	expect(item, `menu item ${label} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};

function mount() {
	const onOpenTmux = vi.fn();
	const onOpenAttach = vi.fn();
	const result = render(SessionsPanel, { props: { rootUri: ROOT, active: true, onOpenTmux, onOpenAttach } as never });
	const showNotice = (line: string) => (result.component as unknown as { showNotice: (text: string) => void }).showNotice(line);
	return { ...result, onOpenTmux, onOpenAttach, showNotice };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

async function rowReady(key: string) {
	await waitFor(() => expect(screen.getByTestId(`agents-row-${key}`)).toBeTruthy());
	return screen.getByTestId(`agents-row-${key}`);
}

async function rightClick(key: string) {
	await fireEvent.contextMenu(await rowReady(key));
	await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
}

beforeEach(() => {
	listing = {
		rows: [BACKGROUND, ITERM, VELLIS, TMUX],
		rootDisplay: '~/work/vellis',
		home: '/Users/someone',
		remote: false,
		tmuxAvailable: true,
		claudeFound: true,
		codexFound: true,
		failure: null,
		defaultName: 'vellis',
	};
	holdListing = false;
	calls.length = 0;
	invoke.mockClear();
	openAgentRow.mockClear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// 行を押す道は openAgentRow の 1 つ
// ---------------------------------------------------------------------------

describe('AC-103-4: a press in the Agents panel goes through openAgentRow, the function a row from the Agents window also takes', () => {
	it('a click on a row: openAgentRow(key, false, handlers), once — and the panel sends no agent_panel_open of its own', async () => {
		mount();
		for (const key of ['pid:4101', 'terminal:7', 'pid:45898', 'pid:5200']) {
			openAgentRow.mockClear();
			await fireEvent.click(await rowReady(key));
			await waitFor(() => expect(openAgentRow).toHaveBeenCalledTimes(1));
			const [calledKey, detachOthers, handlers] = openAgentRow.mock.calls[0]!;
			expect(calledKey).toBe(key);
			expect(detachOthers).toBe(false);
			expect(typeof handlers).toBe('object');
			expect(handlers).not.toBeNull();
		}
		await settled();
		expect(of('agent_panel_open'), 'the only caller of agent_panel_open is openAgentRow').toHaveLength(0);
	});

	it('the menu: Open → (key, false); Open and Detach Others → (key, true)', async () => {
		mount();
		await rightClick('pid:4101');
		// 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1・AC-110-1): 右クリックのメニューの末尾(Copy Folder Path の後)に End Session… を足す。
		// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1): Copy Folder Path の後・End Session… の前に Rename Session… が入る。
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Open and Detach Others', 'Copy Folder Path', 'Rename Session…', 'End Session…']);
		await fireEvent.click(menuItem('Open and Detach Others'));
		await waitFor(() => expect(openAgentRow).toHaveBeenCalledTimes(1));
		expect(openAgentRow.mock.calls[0]!.slice(0, 2)).toEqual(['pid:4101', true]);

		await rightClick('pid:4101');
		await fireEvent.click(menuItem('Open'));
		await waitFor(() => expect(openAgentRow).toHaveBeenCalledTimes(2));
		expect(openAgentRow.mock.calls[1]!.slice(0, 2)).toEqual(['pid:4101', false]);
		await settled();
		expect(of('agent_panel_open')).toHaveLength(0);
	});

	it('Copy Folder Path opens nothing', async () => {
		const writeText = vi.fn(async (_text: string) => undefined);
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
		mount();
		await rightClick('terminal:7');
		await fireEvent.click(menuItem('Copy Folder Path'));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith('/Users/someone/work/vellis/docs'));
		expect(openAgentRow).not.toHaveBeenCalled();
	});

	it('the handlers it hands over lead to the props of the panel and to its one line', async () => {
		const { onOpenTmux, onOpenAttach } = mount();
		await fireEvent.click(await rowReady('pid:4101'));
		await waitFor(() => expect(openAgentRow).toHaveBeenCalledTimes(1));
		const handlers = openAgentRow.mock.calls[0]![2];
		expect(onOpenTmux).not.toHaveBeenCalled();
		expect(onOpenAttach).not.toHaveBeenCalled();
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();

		expect(typeof handlers.onOpenTmux).toBe('function');
		handlers.onOpenTmux!('coo', true);
		expect(onOpenTmux).toHaveBeenCalledTimes(1);
		expect(onOpenTmux).toHaveBeenCalledWith('coo', true);

		expect(typeof handlers.onOpenAttach).toBe('function');
		handlers.onOpenAttach!('d14cba8b', 'nightly');
		expect(onOpenAttach).toHaveBeenCalledTimes(1);
		expect(onOpenAttach).toHaveBeenCalledWith('d14cba8b', 'nightly');

		expect(typeof handlers.onNotice).toBe('function');
		handlers.onNotice!("Running in iTerm — it can't be shown here.");
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe("Running in iTerm — it can't be shown here."));
	});

	// 周回4: 「何も無かった」の口を渡すのは、Agents の窓から行を渡された文書の窓のページだけ。パネルで押した行が一覧から消えていたとき
	// (答えが nothing)は、今までどおり何も出さない(要件102)。
	it('a press hands over no door for "nothing" (onNothing): a click, Open, Open and Detach Others', async () => {
		mount();
		const handedOver = async () => {
			await waitFor(() => expect(openAgentRow).toHaveBeenCalledTimes(1));
			const handlers = openAgentRow.mock.calls[0]![2];
			openAgentRow.mockClear();
			return handlers;
		};
		const ways: Array<[string, () => Promise<unknown>]> = [
			['a click on a tmux row', async () => fireEvent.click(await rowReady('pid:4101'))],
			['a click on a background row', async () => fireEvent.click(await rowReady('pid:45898'))],
			[
				'Open',
				async () => {
					await rightClick('pid:4101');
					await fireEvent.click(menuItem('Open'));
				},
			],
			[
				'Open and Detach Others',
				async () => {
					await rightClick('pid:4101');
					await fireEvent.click(menuItem('Open and Detach Others'));
				},
			],
		];
		for (const [what, press] of ways) {
			await press();
			const handlers = await handedOver();
			expect(handlers.onNothing, `${what}: no onNothing`).toBeUndefined();
			expect('onNothing' in handlers, `${what}: the key is not there at all`).toBe(false);
			// the three doors of the panel are still handed over
			for (const name of ['onOpenTmux', 'onOpenAttach', 'onNotice'] as const) expect(typeof handlers[name], `${what}: ${name}`).toBe('function');
		}
		expect(screen.queryByTestId('agents-click-notice'), 'nothing was told').toBeNull();
	});
});

// ---------------------------------------------------------------------------
// showNotice — Agents の窓から渡された行を開けなかったときの 1 行
// ---------------------------------------------------------------------------

describe('AC-103-4: showNotice — the one line for a row handed over by the Agents window', () => {
	it('showNotice(text) shows the line where a press shows it; it goes away after AGENTS_PANEL_NOTICE_MS; nothing is sent to Rust for it', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { showNotice } = mount();
		await rowReady('pid:5200');
		expect(screen.queryByTestId('agents-click-notice')).toBeNull();
		const before = calls.length;
		showNotice("Running in iTerm — it can't be shown here.");
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe("Running in iTerm — it can't be shown here."));
		expect(screen.getByTestId('agents-click-notice').getAttribute('role')).toBe('status');
		// 行はそのまま(1 行は一覧を消さない)
		expect(screen.getByTestId('agents-row-pid:5200')).toBeTruthy();
		expect(calls.slice(before).map((c) => c.cmd), 'showNotice only draws').toEqual([]);
		expect(openAgentRow).not.toHaveBeenCalled();

		vi.advanceTimersByTime(AGENTS_PANEL_NOTICE_MS + 50);
		await settled();
		await waitFor(() => expect(screen.queryByTestId('agents-click-notice')).toBeNull());
	});

	it('it shows before the list has arrived (a window that was just opened for the row)', async () => {
		holdListing = true;
		const { showNotice } = mount();
		await settled();
		expect(screen.queryByTestId('agents-row-pid:5200')).toBeNull();
		showNotice('Running in Terminal — it can’t be shown here.');
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe('Running in Terminal — it can’t be shown here.'));
	});

	it('a second line replaces the first and gets its own full time', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { showNotice } = mount();
		await rowReady('pid:5200');
		showNotice('first');
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe('first'));
		vi.advanceTimersByTime(AGENTS_PANEL_NOTICE_MS - 500);
		showNotice('second');
		await waitFor(() => expect(text(screen.getByTestId('agents-click-notice'))).toBe('second'));
		expect(screen.getAllByTestId('agents-click-notice')).toHaveLength(1);
		// 1 つ目の時間が切れても、2 つ目はまだ出ている
		vi.advanceTimersByTime(1000);
		await settled();
		expect(text(screen.getByTestId('agents-click-notice'))).toBe('second');
		vi.advanceTimersByTime(AGENTS_PANEL_NOTICE_MS);
		await settled();
		await waitFor(() => expect(screen.queryByTestId('agents-click-notice')).toBeNull());
	});

	it('the text is drawn as text, never as markup', async () => {
		const { showNotice } = mount();
		await rowReady('pid:5200');
		showNotice('<b>bold</b> & <img src=x>');
		await waitFor(() => expect(screen.getByTestId('agents-click-notice').textContent).toBe('<b>bold</b> & <img src=x>'));
		expect(screen.getByTestId('agents-click-notice').querySelector('b, img')).toBeNull();
	});
});
