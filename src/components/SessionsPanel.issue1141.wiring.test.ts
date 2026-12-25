/**
 * Issue #1141 の守りのテスト — Sessions のパネル(`SessionsPanel.svelte`)の 2 つの受け手で、変換を終わらせた鍵
 * (compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034・#1084 の実機の形)を無視すること。
 * component プロジェクト・JSDOM。
 *
 * 判定を共有の `$lib/ime-key` の isImeKey に置き換えるときの守り(動きを変えない整理なので、**実装の前から緑**)。これまでのテストが
 * 送るのは `isComposing: true` の鍵だけで(SessionsPanel.req111・SessionsPanel.tmux-req95)、keyCode だけで見分ける形は固定されていなかった。
 * 1. tmux の行の名前の欄(onRenameKey): 確定の Enter は送らない・取り消しの Escape は閉じない。すぐ後のふつうの鍵は効く
 * 2. 開いているメニュー(onWindowKey): 取り消しの Escape では閉じない。すぐ後のふつうの Escape で閉じる
 * どちらも preventDefault しない(鍵は IME に任せる)。エージェントの行の名前の欄は agent-rename-input.issue1034・issue1084 のテスト。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('@tauri-apps/plugin-dialog', () => ({ message: vi.fn(async () => 'Cancel'), open: vi.fn(async () => null), save: vi.fn(async () => null) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined), emit: vi.fn(async () => undefined) }));

const TMUX_LISTING = {
	available: true,
	remote: false,
	defaultName: 'vellis',
	rows: [{ id: '$1', name: 'work', title: 'zsh', folder: '.', opened: 'none', activity: 1000, age: '3 min ago', path: '/Users/someone/vellis' }],
};
const AGENT_LISTING = {
	rows: [],
	rootDisplay: '~/vellis',
	home: '/Users/someone',
	remote: false,
	tmuxAvailable: true,
	claudeFound: true,
	codexFound: true,
	failure: null,
	defaultName: 'vellis',
	worktrees: {},
};
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
	if (cmd === 'tmux_list') return structuredClone(TMUX_LISTING);
	if (cmd === 'agent_panel_list') return structuredClone(AGENT_LISTING);
	if (cmd === 'tmux_rename_session') return String(args?.name);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import SessionsPanel from './SessionsPanel.svelte';

const renames = () => invoke.mock.calls.filter(([cmd]) => cmd === 'tmux_rename_session').map(([, args]) => args);
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const renameInput = () => screen.queryByTestId('tmux-rename-input') as HTMLInputElement | null;

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

/** `isComposing: false` の keydown を送る(keyCode 229 = 変換を終わらせた鍵)。 */
async function press(target: Element, key: 'Enter' | 'Escape', keyCode: number): Promise<KeyboardEvent> {
	const event = new KeyboardEvent('keydown', { key, code: key, isComposing: false, bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { get: () => keyCode });
	await fireEvent(target, event);
	await settled();
	return event;
}

async function openRowMenu() {
	render(SessionsPanel, {
		props: { rootUri: 'file:///Users/someone/vellis', active: true, windowFocused: false, onOpenTmux: vi.fn(), onOpenAttach: vi.fn(), onCreate: vi.fn() } as never,
	});
	await waitFor(() => expect(screen.getByTestId('tmux-row-$1')).toBeTruthy());
	await settled();
	await fireEvent.contextMenu(screen.getByTestId('tmux-row-$1'));
	await waitFor(() => expect(menuItems().length).toBeGreaterThan(0));
}

/** tmux の行 `work` の名前の欄を開き、`work-2` に打ち替える。 */
async function startRename(): Promise<HTMLInputElement> {
	await openRowMenu();
	await fireEvent.click(menuItems().find((el) => el.textContent?.trim() === 'Rename Session…')!);
	await waitFor(() => expect(renameInput()).not.toBeNull());
	await fireEvent.input(renameInput()!, { target: { value: 'work-2' } });
	return renameInput()!;
}

beforeEach(() => {
	invoke.mockClear();
	localStorage.clear();
});

afterEach(() => cleanup());

describe('Issue #1141: tmux の行の名前の欄(onRenameKey)', () => {
	it('変換を確定する Enter(isComposing false・keyCode 229)では送らず欄も残る。すぐ後のふつうの Enter で送る', async () => {
		const input = await startRename();
		const confirming = await press(input, 'Enter', 229);
		expect(renames(), 'no rename is sent').toEqual([]);
		expect(renameInput()?.value, 'the field stays with what was typed').toBe('work-2');
		expect(confirming.defaultPrevented, 'the Enter is left to the IME').toBe(false);

		await press(renameInput()!, 'Enter', 13);
		expect(renames()).toEqual([{ session: 'work', name: 'work-2' }]);
	});

	it('変換を取り消す Escape(isComposing false・keyCode 229)では欄が残る。すぐ後のふつうの Escape で閉じる(送らない)', async () => {
		const input = await startRename();
		const cancelling = await press(input, 'Escape', 229);
		expect(renameInput()?.value, 'the field stays with what was typed').toBe('work-2');
		expect(cancelling.defaultPrevented, 'the Escape is left to the IME').toBe(false);

		await press(renameInput()!, 'Escape', 27);
		expect(renameInput()).toBeNull();
		expect(renames()).toEqual([]);
	});
});

describe('Issue #1141: 開いているメニュー(onWindowKey)', () => {
	it('変換を取り消す Escape(isComposing false・keyCode 229)では閉じない。すぐ後のふつうの Escape で閉じる', async () => {
		await openRowMenu();
		const count = menuItems().length;
		const cancelling = await press(document.body, 'Escape', 229);
		expect(menuItems(), 'the menu stays').toHaveLength(count);
		expect(cancelling.defaultPrevented, 'the Escape is left to the IME').toBe(false);

		await press(document.body, 'Escape', 27);
		expect(menuItems()).toHaveLength(0);
	});
});
