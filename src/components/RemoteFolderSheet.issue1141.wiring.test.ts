/**
 * Issue #1141 の守りのテスト — リモートの Select Folder… のシート(`RemoteFolderSheet.svelte`)の 3 つの受け手で、変換を終わらせた鍵
 * (compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034・#1084 の実機の形)を無視すること。
 * component プロジェクト・JSDOM(シートだけを描く)。
 *
 * シートが自前で持つ判定を共有の `$lib/ime-key` の isImeKey に置き換えるときの守り(動きを変えない整理なので、**実装の前から緑**)。
 * これまでのシートのテスト(Dashboard.req129)は IME の鍵を送っていない。
 * 1. 一覧(handleListKeyDown): 矢印で選ばない・Return で下へ行かない・Command + 上矢印で上へ行かない
 * 2. パスの欄(handleFieldKeyDown): 確定の Enter で読まない
 * 3. 窓(handleWindowKeyDown): 取り消しの Escape で閉じない
 * どれも preventDefault しない(鍵は IME に任せる)。すぐ後のふつうの鍵は今までどおり効く。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

const invoke = vi.fn(async (_cmd: string, args?: Record<string, unknown>): Promise<unknown> => {
	const path = args?.path === '~' ? '/home/me' : String(args?.path);
	return { path, folders: path === '/home/me' ? ['docs', 'src'] : [] };
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import RemoteFolderSheet from './RemoteFolderSheet.svelte';

const paths = () => invoke.mock.calls.map(([, args]) => args?.path);
const list = () => screen.getByTestId('remote-folder-list');
const field = () => screen.getByTestId('remote-folder-path') as HTMLInputElement;
const selected = () =>
	screen.queryAllByTestId('remote-folder-row').filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.dataset.name);

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

/** `isComposing: false` の keydown を送る(keyCode 229 = 変換を終わらせた鍵)。 */
async function press(target: Element, key: string, keyCode: number, init: KeyboardEventInit = {}): Promise<KeyboardEvent> {
	const event = new KeyboardEvent('keydown', { key, code: key, isComposing: false, bubbles: true, cancelable: true, ...init });
	Object.defineProperty(event, 'keyCode', { get: () => keyCode });
	await fireEvent(target, event);
	await settled();
	return event;
}

/** ホーム(/home/me)の一覧を読み終えたシート。 */
async function openSheet() {
	const onCancel = vi.fn();
	render(RemoteFolderSheet, { props: { host: 'work', onOpen: vi.fn(), onCancel } });
	await settled();
	expect(paths()).toEqual(['~']);
	return { onCancel };
}

beforeEach(() => {
	invoke.mockClear();
});

afterEach(() => cleanup());

describe('Issue #1141: リモートのフォルダのシートは変換を終わらせた鍵(isComposing false・keyCode 229)を無視する', () => {
	it('一覧の矢印と Return: 選ばない・下へ行かない。ふつうの鍵では選んで下へ行く', async () => {
		await openSheet();
		expect((await press(list(), 'ArrowDown', 229)).defaultPrevented).toBe(false);
		expect(selected(), 'nothing is selected').toEqual([]);
		await press(list(), 'ArrowDown', 40);
		expect(selected()).toEqual(['docs']);

		expect((await press(list(), 'Enter', 229)).defaultPrevented).toBe(false);
		expect(paths(), 'the folder is not entered').toEqual(['~']);
		await press(list(), 'Enter', 13);
		expect(paths()).toEqual(['~', '/home/me/docs']);
	});

	it('一覧の Command + 上矢印: 上へ行かない。ふつうの鍵では上へ行く', async () => {
		await openSheet();
		expect((await press(list(), 'ArrowUp', 229, { metaKey: true })).defaultPrevented).toBe(false);
		expect(paths()).toEqual(['~']);
		await press(list(), 'ArrowUp', 38, { metaKey: true });
		expect(paths()).toEqual(['~', '/home']);
	});

	it('パスの欄の Enter: 読まず、書いた文字も残る。すぐ後のふつうの Enter で読む', async () => {
		await openSheet();
		await fireEvent.input(field(), { target: { value: '/srv/資料' } });
		expect((await press(field(), 'Enter', 229)).defaultPrevented).toBe(false);
		expect(paths(), 'the path is not read').toEqual(['~']);
		expect(field().value).toBe('/srv/資料');
		await press(field(), 'Enter', 13);
		expect(paths()).toEqual(['~', '/srv/資料']);
	});

	it('Escape: シートを閉じない(onCancel を呼ばない)。すぐ後のふつうの Escape で 1 回呼ぶ', async () => {
		const { onCancel } = await openSheet();
		expect((await press(field(), 'Escape', 229)).defaultPrevented).toBe(false);
		expect(onCancel).not.toHaveBeenCalled();
		await press(field(), 'Escape', 27);
		expect(onCancel).toHaveBeenCalledTimes(1);
	});
});
