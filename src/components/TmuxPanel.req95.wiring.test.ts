/**
 * 要件95(tmux のパネル)段階1 の受け入れテスト — 部品 `TmuxPanel.svelte` の配線(docs/requirements/req-95.md 契約1 の 3・契約2 の 2・
 * 契約3 の 3・4・契約4 の 2・3・5・契約5 の 1〜3・契約6 の 1・2・契約9 の 1・契約10・契約11 の 1 / AC-95-2・4・5・8・11・12。
 * component プロジェクト・JSDOM)
 *
 * Tauri の `invoke` は `$lib/ipc` のモック、確認のダイアログは `@tauri-apps/plugin-dialog` の `message` のモック(AC-769-1: 実装は `ask` を import しない。確認は `message` 1 枚=`src/lib/terminal-close.ts` と同じ形)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-05・docs/requirements/req-95-interfaces.md「TmuxPanel.svelte」)
 * ```ts
 * // props
 * rootUri: string | null;   active: boolean;   onOpen: (session: string, detachOthers: boolean) => void;
 * export function openNameInput(): void;
 * // invoke('tmux_list', { showAll }) → { available, remote, defaultName, rows }   mount 直後・active の間 TMUX_REFRESH_INTERVAL_MS ごと・操作の直後
 * // invoke('tmux_new_session', { name, launch })   launch = 'shell' | 'claude' | 'codex'
 * // invoke('tmux_kill_session', { session })        message(endSessionMessage(name), { title, kind: 'warning', buttons: { ok: 'End Session', cancel: 'Cancel' } }) の答えが 'End Session' のときだけ
 * // data-testid: tmux-new / tmux-new-agent / tmux-show-all(checkbox)/ tmux-name-input / tmux-name-error / tmux-notice / tmux-empty / tmux-error / tmux-row-<id>
 * // 右クリック・▾ のメニュー: 部品の中の role="menu" に role="menuitem"
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-05)
 * - 帯の「+」「▾」「全部を出す」は部品の中に置く(sidePanelActions の snippet ではなく)。部品だけをマウントして確かめられるようにする。
 *   Sidebar の見出しの右に出すかどうかは見た目の話で、開発版で使って決める
 * - 右クリックのメニューも部品の中で描く(ページの ContextMenu の store を通すと部品だけでは確かめられない)
 * - 名前の入力の確定は keydown の Enter(GoToBar と同じ)。Escape でやめる
 * - Web 側から送るのは名前・launch・detach・showAll・方向と行数だけ(契約11 の 1): tmux_* の invoke の引数のキーをここで固定する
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

type Row = { id: string; name: string; title: string | null; folder: string; opened: 'here' | 'elsewhere' | 'none'; activity: number; age: string };
type Listing = { available: boolean; remote: boolean; defaultName: string; rows: Row[] };

const VELLIS: Row = { id: '$4', name: 'vellis', title: '✳ agent-manager', folder: '.', opened: 'elsewhere', activity: 1000, age: '3 min ago' };
const COO2: Row = { id: '$7', name: 'coo:2', title: null, folder: 'tools', opened: 'none', activity: 900, age: '1 h ago' };
const HERE: Row = { id: '$9', name: 'mine', title: 'zsh', folder: 'src', opened: 'here', activity: 800, age: 'just now' };

let listing: Listing;
let listFails = false;
let newSessionError: string | null = null;
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_list') {
		if (listFails) throw new Error('tmux: server exited unexpectedly');
		return JSON.parse(JSON.stringify(listing));
	}
	if (cmd === 'tmux_new_session') {
		if (newSessionError) throw newSessionError;
		return { id: '$11', name: String(args?.name) };
	}
	if (cmd === 'tmux_kill_session') return null;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TmuxPanel from './TmuxPanel.svelte';
import {
	END_SESSION_BUTTON,
	END_SESSION_CANCEL,
	END_SESSION_TITLE,
	TMUX_PANEL_STORAGE_KEY,
	TMUX_REFRESH_INTERVAL_MS,
	endSessionMessage,
} from '$lib/tmux-panel';
import { CJK } from '$lib/cjk.testkit';

const ROOT = 'file:///Users/t/ffn/works/product-vellis';

const listCalls = () => calls.filter((c) => c.cmd === 'tmux_list');
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const menuItem = (text: string) => {
	const item = menuItems().find((el) => el.textContent?.trim() === text);
	expect(item, `menu item ${text} (found: ${menuItems().map((e) => e.textContent?.trim()).join(', ')})`).toBeDefined();
	return item!;
};

function mount(props: Partial<{ rootUri: string | null; active: boolean; onOpen: (s: string, d: boolean) => void }> = {}) {
	const onOpen = props.onOpen ?? vi.fn();
	const result = render(TmuxPanel, { props: { rootUri: ROOT, active: true, onOpen, ...props } });
	return { ...result, onOpen };
}

async function settled() {
	await tick();
	await Promise.resolve();
	await tick();
}

beforeEach(() => {
	listing = { available: true, remote: false, defaultName: 'product-vellis', rows: [VELLIS, COO2] };
	listFails = false;
	newSessionError = null;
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
// AC-95-4 一覧の描画
// ---------------------------------------------------------------------------

describe('AC-95-4: 一覧の 1 行(名前・題・フォルダ・開いている所・最後の動き)', () => {
	it('mount 直後に tmux_list を 1 回呼び、行を描く', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(listCalls()).toHaveLength(1);
		expect(listCalls()[0].args).toEqual({ showAll: false });
		const row = screen.getByTestId('tmux-row-$4');
		const text = row.textContent ?? '';
		expect(text).toContain('vellis');
		expect(text).toContain('✳ agent-manager');
		expect(text).toContain('.');
		expect(text).toContain('elsewhere');
		expect(text).toContain('○');
		expect(text).toContain('3 min ago');
	});

	it('題の無い行は題を出さない・開いていない行は記号も語も出さない・順は Rust の並びのまま', async () => {
		listing.rows = [VELLIS, COO2, HERE];
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$7')).toBeTruthy());
		const coo = screen.getByTestId('tmux-row-$7').textContent ?? '';
		expect(coo).toContain('coo:2');
		expect(coo).toContain('tools');
		expect(coo).toContain('1 h ago');
		expect(coo).not.toContain('null');
		expect(coo).not.toContain('●');
		expect(coo).not.toContain('○');
		expect(coo).not.toMatch(/\bhere\b|elsewhere/);
		const mine = screen.getByTestId('tmux-row-$9').textContent ?? '';
		expect(mine).toContain('●');
		expect(mine).toMatch(/\bhere\b/);
		const ids = [...document.querySelectorAll('[data-testid^="tmux-row-"]')].map((el) => el.getAttribute('data-testid'));
		expect(ids).toEqual(['tmux-row-$4', 'tmux-row-$7', 'tmux-row-$9']);
	});

	it('空なら No tmux sessions in this folder.(全部を出すなら No tmux sessions.)', async () => {
		listing.rows = [];
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-empty').textContent).toContain('No tmux sessions in this folder.'));
		await fireEvent.click(screen.getByTestId('tmux-show-all'));
		await waitFor(() => expect(screen.getByTestId('tmux-empty').textContent).toContain('No tmux sessions.'));
		expect(screen.getByTestId('tmux-empty').textContent).not.toContain('in this folder');
	});

	it('tmux_list が失敗したら前の一覧を残し、英語の 1 行で知らせる', async () => {
		vi.useFakeTimers();
		mount();
		await vi.advanceTimersByTimeAsync(0);
		await settled();
		expect(screen.getByTestId('tmux-row-$4')).toBeTruthy();
		listFails = true;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		await settled();
		expect(screen.getByTestId('tmux-row-$4')).toBeTruthy();
		expect(screen.getByTestId('tmux-row-$7')).toBeTruthy();
		const error = screen.getByTestId('tmux-error').textContent?.trim() ?? '';
		expect(error.length).toBeGreaterThan(0);
		expect(CJK.test(error)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-95-5 更新
// ---------------------------------------------------------------------------

describe('AC-95-5: active の間だけ 2 秒ごとに取り直す', () => {
	it('active=true: 0・2・4 秒で 3 回。active=false にすると止まる。戻すとすぐ取り直す', async () => {
		vi.useFakeTimers();
		const { rerender } = mount();
		await vi.advanceTimersByTimeAsync(0);
		expect(listCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS);
		expect(listCalls()).toHaveLength(3);
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS - 1);
		expect(listCalls()).toHaveLength(3);

		await rerender({ rootUri: ROOT, active: false, onOpen: vi.fn() });
		await settled();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 5);
		expect(listCalls()).toHaveLength(before);

		await rerender({ rootUri: ROOT, active: true, onOpen: vi.fn() });
		await vi.advanceTimersByTimeAsync(0);
		await settled();
		expect(listCalls().length).toBeGreaterThan(before);
	});

	it('active=false で mount しても取り直しは始まらない', async () => {
		vi.useFakeTimers();
		mount({ active: false });
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls().length).toBeLessThanOrEqual(1);
	});

	it('unmount で止まる', async () => {
		vi.useFakeTimers();
		const { unmount } = mount();
		await vi.advanceTimersByTimeAsync(0);
		unmount();
		const before = listCalls().length;
		await vi.advanceTimersByTimeAsync(TMUX_REFRESH_INTERVAL_MS * 3);
		expect(listCalls()).toHaveLength(before);
	});
});

// ---------------------------------------------------------------------------
// AC-95-3 全部を出す
// ---------------------------------------------------------------------------

describe('AC-95-3: 「全部を出す」は showAll で聞き直し、控えて起動し直しても戻す', () => {
	it('入れるとすぐ showAll: true で取り直し、localStorage に控える', async () => {
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		const toggle = screen.getByTestId('tmux-show-all') as HTMLInputElement;
		expect(toggle.type).toBe('checkbox');
		expect(toggle.checked).toBe(false);
		await fireEvent.click(toggle);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: true }));
		expect(JSON.parse(localStorage.getItem(TMUX_PANEL_STORAGE_KEY) ?? 'null')).toEqual({ showAll: true });
		await fireEvent.click(toggle);
		await waitFor(() => expect(listCalls().at(-1)?.args).toEqual({ showAll: false }));
		expect(JSON.parse(localStorage.getItem(TMUX_PANEL_STORAGE_KEY) ?? 'null')).toEqual({ showAll: false });
	});

	it('控えがあれば最初の tmux_list から showAll: true', async () => {
		localStorage.setItem(TMUX_PANEL_STORAGE_KEY, JSON.stringify({ showAll: true }));
		mount();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		expect(listCalls()[0].args).toEqual({ showAll: true });
		expect((screen.getByTestId('tmux-show-all') as HTMLInputElement).checked).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-95-12 tmux が無い・ssh の root
// ---------------------------------------------------------------------------

describe('AC-95-12: tmux が無いとき・ssh の root のときの案内と灰色', () => {
	it('available=false: 2 行の案内、+ と ▾ は disabled、行は無い', async () => {
		listing = { available: false, remote: false, defaultName: 'product-vellis', rows: [] };
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice').textContent).toContain('tmux is not installed.'));
		expect(screen.getByTestId('tmux-notice').textContent).toContain('Install it with: brew install tmux');
		expect((screen.getByTestId('tmux-new') as HTMLButtonElement).disabled).toBe(true);
		expect((screen.getByTestId('tmux-new-agent') as HTMLButtonElement).disabled).toBe(true);
		expect(document.querySelectorAll('[data-testid^="tmux-row-"]')).toHaveLength(0);
		expect(screen.queryByTestId('tmux-empty')).toBeNull();
	});

	// 要件108 R1 で書き換え(2026-12-12 由谷承認): ssh の root は案内の 1 行ではなく、窓のホストのセッションを行で出す
	// (要件108 ステージ1。詳しくは TmuxPanel.req108.wiring.test.ts)。
	// #1004 で書き換え(2026-12-13 由谷の指示: ssh の窓の Show all は無くす): もとは「+ と ▾ と全部を出す は使える」。
	// 全部を出す(Show all)のチェックは ssh の root では出さない(詳しくは TmuxPanel.issue1004.wiring.test.ts)。
	it('remote=true(ssh の root): 窓のホストのセッションを行で出し、+ と ▾ は使える・全部を出す のチェックは出ない(案内の 1 行は出さない)', async () => {
		listing = { available: true, remote: true, host: 'host', defaultName: 'x', rows: [VELLIS] } as Listing;
		mount({ rootUri: 'ssh://host/srv/x' });
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(document.body.textContent).not.toContain('tmux sessions are not available for remote folders.');
		expect((screen.getByTestId('tmux-new') as HTMLButtonElement).disabled).toBe(false);
		expect((screen.getByTestId('tmux-new-agent') as HTMLButtonElement).disabled).toBe(false);
		expect(screen.queryByTestId('tmux-show-all')).toBeNull();
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
	});

	it('普段は + と ▾ と全部を出す は使える', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect((screen.getByTestId('tmux-new') as HTMLButtonElement).disabled).toBe(false);
		expect((screen.getByTestId('tmux-new-agent') as HTMLButtonElement).disabled).toBe(false);
		expect((screen.getByTestId('tmux-show-all') as HTMLInputElement).disabled).toBe(false);
		expect(screen.queryByTestId('tmux-notice')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-95-2・契約5 新しいセッション
// ---------------------------------------------------------------------------

describe('AC-95-2・契約5: 名前の入力欄と作る', () => {
	it('+ で入力欄が開き、既定値は defaultName。Enter で tmux_new_session(shell)→ onOpen(name, false) と取り直し', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
		await fireEvent.click(screen.getByTestId('tmux-new'));
		const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		expect(input.value).toBe('product-vellis');
		const lists = listCalls().length;
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', { name: 'product-vellis', launch: 'shell' }));
		await waitFor(() => expect(onOpen).toHaveBeenCalledWith('product-vellis', false));
		await waitFor(() => expect(listCalls().length).toBeGreaterThan(lists));
		await waitFor(() => expect(screen.queryByTestId('tmux-name-input')).toBeNull());
	});

	it('書き換えた名前で作る。Escape でやめる(何も呼ばない)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-new'));
		const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'my-work' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', { name: 'my-work', launch: 'shell' }));
		await waitFor(() => expect(onOpen).toHaveBeenCalledWith('my-work', false));

		await fireEvent.click(screen.getByTestId('tmux-new'));
		const again = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		const created = calls.filter((c) => c.cmd === 'tmux_new_session').length;
		await fireEvent.keyDown(again, { key: 'Escape' });
		await waitFor(() => expect(screen.queryByTestId('tmux-name-input')).toBeNull());
		expect(calls.filter((c) => c.cmd === 'tmux_new_session')).toHaveLength(created);
	});

	it('Rust が断った(同じ名前がある・空)ら文言を出し、入力欄は開いたまま。onOpen は呼ばない', async () => {
		newSessionError = 'A session named vellis already exists.';
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-new'));
		const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		await fireEvent.input(input, { target: { value: 'vellis' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(screen.getByTestId('tmux-name-error').textContent).toContain('A session named vellis already exists.'));
		expect(screen.getByTestId('tmux-name-input')).toBeTruthy();
		expect(onOpen).not.toHaveBeenCalled();

		newSessionError = 'Enter a session name.';
		await fireEvent.input(input, { target: { value: '...' } });
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(screen.getByTestId('tmux-name-error').textContent).toContain('Enter a session name.'));
		expect(onOpen).not.toHaveBeenCalled();
	});

	it('▾ で Claude Code / Codex を選ぶと、その launch で作る', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-new-agent'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(expect.arrayContaining(['Claude Code', 'Codex']));
		await fireEvent.click(menuItem('Codex'));
		const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		expect(input.value).toBe('product-vellis');
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', { name: 'product-vellis', launch: 'codex' }));
		await waitFor(() => expect(onOpen).toHaveBeenCalledWith('product-vellis', false));

		await fireEvent.click(screen.getByTestId('tmux-new-agent'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(2));
		await fireEvent.click(menuItem('Claude Code'));
		const second = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		await fireEvent.keyDown(second, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', { name: 'product-vellis', launch: 'claude' }));
	});

	it('openNameInput()(File ▸ New tmux Session)は + と同じ: 入力欄が開き、起動するものはシェル', async () => {
		const { component } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		(component as unknown as { openNameInput: () => void }).openNameInput();
		const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		expect(input.value).toBe('product-vellis');
		expect(document.activeElement).toBe(input);
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', { name: 'product-vellis', launch: 'shell' }));
	});

	it('tmux が無いときは openNameInput() でも入力欄を開かない(パネルを出すだけ)', async () => {
		listing = { available: false, remote: false, defaultName: 'x', rows: [] };
		const { component } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-notice')).toBeTruthy());
		(component as unknown as { openNameInput: () => void }).openNameInput();
		await settled();
		expect(screen.queryByTestId('tmux-name-input')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-95-8 開く・AC-95-11 終わらせる
// ---------------------------------------------------------------------------

describe('AC-95-8: 行のクリックと右クリック', () => {
	it('クリック → onOpen(name, false)(ID でなく名前)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$7')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$7'));
		expect(onOpen).toHaveBeenCalledWith('coo:2', false);
		expect(onOpen).toHaveBeenCalledTimes(1);
	});

	it('右クリック → Open / Open and Detach Others / End Session…。Open and Detach Others → onOpen(name, true)', async () => {
		const { onOpen } = mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual(['Open', 'Open and Detach Others', 'Rename Session…', 'End Session…']);
		for (const el of menuItems()) expect(CJK.test(el.textContent ?? '')).toBe(false);
		await fireEvent.click(menuItem('Open and Detach Others'));
		expect(onOpen).toHaveBeenCalledWith('vellis', true);

		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('Open'));
		expect(onOpen).toHaveBeenLastCalledWith('vellis', false);
	});
});

describe('AC-95-11: End Session… は確認の後だけ tmux_kill_session を送る', () => {
	it('確認の題・本文・ボタン(message 1 枚)。答えが End Session → invoke("tmux_kill_session", { session }) と取り直し', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		const lists = listCalls().length;
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
		const [text, options] = dialog.mock.calls[0];
		expect(text).toBe(endSessionMessage('vellis'));
		expect(text).toBe('“vellis” and everything running in it will be ended.');
		expect(options).toEqual({ title: END_SESSION_TITLE, kind: 'warning', buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL } });
		expect(END_SESSION_TITLE).toBe('End tmux Session?');
		expect(END_SESSION_BUTTON).toBe('End Session');
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', { session: 'vellis' }));
		await waitFor(() => expect(listCalls().length).toBeGreaterThan(lists));
	});

	it('Cancel・Esc(undefined)・想定外の答え・ダイアログの失敗 → 送らない', async () => {
		const answers: Array<unknown | Error> = [END_SESSION_CANCEL, undefined, 'Yes', true, new Error('dialog failed')];
		for (const answer of answers) {
			cleanup();
			calls.length = 0;
			dialog.mockReset();
			if (answer instanceof Error) dialog.mockRejectedValue(answer);
			else dialog.mockResolvedValue(answer);
			mount();
			await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
			await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
			await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
			await fireEvent.click(menuItem('End Session…'));
			await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
			await settled();
			expect(calls.filter((c) => c.cmd === 'tmux_kill_session'), String(answer)).toHaveLength(0);
		}
	});

	it('タブを閉じる操作はこの部品に無い: kill は End Session… からだけ(メニュー以外に kill の口が無い)', async () => {
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-row-$4'));
		await fireEvent.click(screen.getByTestId('tmux-new'));
		await settled();
		expect(calls.filter((c) => c.cmd === 'tmux_kill_session')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 1 Web 側から渡すもの
// ---------------------------------------------------------------------------

describe('契約11 の 1: tmux_* に渡す引数のキーは決まったものだけ', () => {
	it('tmux_list { showAll } / tmux_new_session { name, launch } / tmux_kill_session { session }', async () => {
		dialog.mockResolvedValue(END_SESSION_BUTTON);
		mount();
		await waitFor(() => expect(screen.getByTestId('tmux-row-$4')).toBeTruthy());
		await fireEvent.click(screen.getByTestId('tmux-show-all'));
		await fireEvent.click(screen.getByTestId('tmux-new'));
		const input = (await screen.findByTestId('tmux-name-input')) as HTMLInputElement;
		await fireEvent.keyDown(input, { key: 'Enter' });
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_new_session', expect.anything()));
		await fireEvent.contextMenu(screen.getByTestId('tmux-row-$4'));
		await waitFor(() => expect(menuItems().length).toBeGreaterThanOrEqual(3));
		await fireEvent.click(menuItem('End Session…'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('tmux_kill_session', expect.anything()));
		const allowed: Record<string, string[]> = {
			tmux_list: ['showAll'],
			tmux_new_session: ['launch', 'name'],
			tmux_kill_session: ['session'],
		};
		const tmuxCalls = calls.filter((c) => c.cmd.startsWith('tmux_'));
		expect(tmuxCalls.length).toBeGreaterThan(0);
		for (const c of tmuxCalls) {
			expect(Object.keys(allowed), c.cmd).toContain(c.cmd);
			expect(Object.keys(c.args ?? {}).sort(), c.cmd).toEqual(allowed[c.cmd]);
			for (const v of Object.values(c.args ?? {})) expect(['string', 'boolean']).toContain(typeof v);
		}
		expect(calls.some((c) => !c.cmd.startsWith('tmux_'))).toBe(false);
	});
});
