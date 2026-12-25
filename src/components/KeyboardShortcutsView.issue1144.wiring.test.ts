/**
 * Issue #1144 の受け入れテスト — Keyboard Shortcuts のタブの絞り込みの欄で、変換を取り消す Escape(`isComposing: false`・
 * `keyCode: 229`。WebKit は compositionend の後にこの形で送る)では絞り込みを空にしない。
 *
 * ## 振る舞い(判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を取り消す Escape と、変換中(`isComposing: true`)の Escape では、欄の値も一覧もそのまま。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり空にし、一覧を全部に戻す
 *
 * **実装の前に赤になる理由**: 今の `onFilterKey` は `event.isComposing` だけを見るので、keyCode 229 の Escape で絞り込みを空にし、
 * preventDefault もする → 1 の `isComposing: false` が赤。ほかは今も緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('$lib/ipc', () => ({ invoke }));

import KeyboardShortcutsView from './KeyboardShortcutsView.svelte';

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const COMPOSING: EscapeShape = { name: 'keyCode 229・isComposing true(変換中)', isComposing: true, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

const filterField = () => screen.getByTestId('keyboard-shortcuts-filter') as HTMLInputElement;
const shownNames = () => screen.queryAllByTestId('shortcut-name').map((el) => el.textContent);

/** 部品を描き、`new win` で 1 行に絞った状態。`all` は絞る前の行の名前。 */
async function mountFiltered(): Promise<{ all: (string | null)[] }> {
	render(KeyboardShortcutsView, { props: { active: true } });
	await waitFor(() => expect(shownNames()).toContain('New Window'));
	const all = shownNames();
	await fireEvent.input(filterField(), { target: { value: 'new win' } });
	expect(shownNames(), 'the list is filtered').toEqual(['New Window']);
	return { all };
}

beforeEach(() => {
	invoke.mockReset();
	invoke.mockImplementation(async (command: string) => {
		if (command === 'keyboard_shortcuts') {
			return [{ title: 'File', items: [{ label: 'New Window', accelerator: 'CmdOrCtrl+N' }, { label: 'Close Tab', accelerator: 'CmdOrCtrl+W' }] }];
		}
		throw new Error(`unexpected command ${command}`);
	});
});
afterEach(cleanup);

describe('Issue #1144: Keyboard Shortcuts の絞り込みの欄の Escape', () => {
	it.each([CANCELLING, COMPOSING])('1: $name では絞り込みを空にしない。preventDefault もしない', async (shape) => {
		await mountFiltered();
		const event = escapeKey(shape);
		await fireEvent(filterField(), event);
		expect(filterField().value, 'the filter is kept').toBe('new win');
		expect(shownNames()).toEqual(['New Window']);
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり絞り込みを空にする', async (shape) => {
		const { all } = await mountFiltered();
		const event = escapeKey(shape);
		await fireEvent(filterField(), event);
		expect(filterField().value).toBe('');
		expect(shownNames()).toEqual(all);
		expect(event.defaultPrevented).toBe(true);
	});
});
