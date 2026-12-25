/**
 * Issue #1084 の受け入れテスト — 文書の検索バー(`FindBar.svelte`)の検索の欄(`handleKeydown`)と置換の欄(`handleReplaceKeydown`)
 * で、変換を確定する Enter では次へ・前へ・置換をしない(component プロジェクト・FindBar を JSDOM に単体マウント。
 * GoToBar.issue1034 と同じ作り)。
 *
 * ## 振る舞い(Issue #1084 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034 の実機の形)と、変換中
 *    の Enter(`isComposing: true`・`keyCode: 229`)では、`onNext`・`onPrev`・`onReplace` を呼ばない。欄の文字もそのまま。
 *    preventDefault もしない(確定するのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおり Enter=次へ・Shift + Enter=前
 *    へ・置換の欄の Enter=置換を 1 回
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * キーリピート(`event.repeat`)は範囲外(このテストでは見ない)。Escape は Viewer が受ける(Viewer.issue1034)。
 *
 * **実装の前に赤になる理由**: 今の 2 つの受け手は `e.isComposing` だけを見るので、keyCode 229 の Enter でも送り・置換をし、
 * preventDefault もする → 1 の `isComposing: false` と 3 が赤。1 の `isComposing: true` と 2 は今も緑(守り)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

import FindBar from './FindBar.svelte';

const QUERY = '検索';
const REPLACEMENT = '置換';

// --- Enter の形 -------------------------------------------------------------------------------------

type EnterShape = { name: string; isComposing: boolean; keyCode: number | null };
/** 変換を確定する Enter(compositionend の後。WebKit は `isComposing: false`・`keyCode: 229` で送る)。 */
const CONFIRMING: EnterShape = { name: 'keyCode 229・isComposing false(変換の確定)', isComposing: false, keyCode: 229 };
/** 変換中の Enter。 */
const COMPOSING: EnterShape = { name: 'keyCode 229・isComposing true(変換中)', isComposing: true, keyCode: 229 };
/** ふつうの Enter。 */
const PLAIN: EnterShape = { name: 'keyCode 13(ふつうの Enter)', isComposing: false, keyCode: 13 };
/** keyCode の無い合成の Enter(JSDOM の既定=keyCode 0)。 */
const SYNTHETIC: EnterShape = { name: 'keyCode 0(合成の Enter)', isComposing: false, keyCode: null };

function enterKey(shape: EnterShape, shiftKey = false): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: shape.isComposing, shiftKey, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EnterShape, shiftKey = false): Promise<KeyboardEvent> {
	const event = enterKey(shape, shiftKey);
	target.dispatchEvent(event);
	await tick();
	return event;
}

/** Enter=次へ・Shift + Enter=前へ。 */
const DIRECTIONS = [
	{ keys: 'Enter', shiftKey: false },
	{ keys: 'Shift + Enter', shiftKey: true },
];

/** 検索の語と置換の語が入り、置換の行も出ているバー。操作の口はすべて控える。 */
function mountBar() {
	const spies = {
		onQueryChange: vi.fn((_value: string) => {}),
		onPrev: vi.fn(() => {}),
		onNext: vi.fn(() => {}),
		onClose: vi.fn(() => {}),
		onReplaceQueryChange: vi.fn((_value: string) => {}),
		onReplace: vi.fn(() => {}),
		onReplaceAll: vi.fn(() => {}),
	};
	render(FindBar, {
		props: { query: QUERY, count: '1 of 4', replaceOpen: true, replaceQuery: REPLACEMENT, onComposingChange: vi.fn((_composing: boolean) => {}), ...spies },
	});
	/** 呼ばれた口の名前と回数(呼ばれていないものは出さない)。 */
	const called = () =>
		Object.fromEntries(
			Object.entries(spies)
				.map(([name, spy]) => [name, spy.mock.calls.length] as const)
				.filter(([, count]) => count > 0)
		);
	return { called };
}

const findInput = () => screen.getByTestId('find-input') as HTMLInputElement;
const replaceInput = () => screen.getByTestId('replace-input') as HTMLInputElement;

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe.each(DIRECTIONS)('Issue #1084: 検索の欄の $keys', ({ shiftKey }) => {
	const action = shiftKey ? 'onPrev' : 'onNext';

	it.each([CONFIRMING, COMPOSING])('1: $name では次へも前へも動かない(語もそのまま)。preventDefault もしない', async (shape) => {
		const { called } = mountBar();
		findInput().focus();
		const event = await press(findInput(), shape, shiftKey);
		expect(called(), 'nothing runs').toEqual({});
		expect(findInput().value).toBe(QUERY);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])(`2: $name では今までどおり ${action} を 1 回`, async (shape) => {
		const { called } = mountBar();
		findInput().focus();
		const event = await press(findInput(), shape, shiftKey);
		expect(called()).toEqual({ [action]: 1 });
		expect(event.defaultPrevented).toBe(true);
	});

	it(`3: 確定の Enter のすぐ後のふつうの Enter で ${action} を 1 回だけ`, async () => {
		const { called } = mountBar();
		findInput().focus();
		await press(findInput(), CONFIRMING, shiftKey);
		await press(findInput(), PLAIN, shiftKey);
		expect(called()).toEqual({ [action]: 1 });
	});
});

describe('Issue #1084: 置換の欄の Enter', () => {
	it.each([CONFIRMING, COMPOSING])('1: $name では置換しない(語もそのまま)。preventDefault もしない', async (shape) => {
		const { called } = mountBar();
		replaceInput().focus();
		const event = await press(replaceInput(), shape);
		expect(called(), 'nothing runs').toEqual({});
		expect(replaceInput().value).toBe(REPLACEMENT);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり onReplace を 1 回', async (shape) => {
		const { called } = mountBar();
		replaceInput().focus();
		const event = await press(replaceInput(), shape);
		expect(called()).toEqual({ onReplace: 1 });
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter のすぐ後のふつうの Enter で onReplace を 1 回だけ', async () => {
		const { called } = mountBar();
		replaceInput().focus();
		await press(replaceInput(), CONFIRMING);
		await press(replaceInput(), PLAIN);
		expect(called()).toEqual({ onReplace: 1 });
	});
});
