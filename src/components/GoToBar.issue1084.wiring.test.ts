/**
 * Issue #1084 の受け入れテスト — Go To のバー(`GoToBar.svelte` の入力欄の keydown)で、変換を確定する Enter では移動しない
 * (component プロジェクト・GoToBar を JSDOM に単体マウント。GoToBar.issue1034 と同じ作り)。
 *
 * ## 振る舞い(Issue #1084 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034 の実機の形)と、変換中
 *    の Enter(`isComposing: true`・`keyCode: 229`)では `onGo` を呼ばない。打った文字もそのまま。preventDefault もしない(確定す
 *    るのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおり打った文字で `onGo` を 1 回
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * キーリピート(`event.repeat`)は範囲外(このテストでは見ない)。Escape は issue1034 のテスト。
 *
 * **実装の前に赤になる理由**: 今の `handleKeydown` は `e.isComposing`(と compositionstart〜end の印)だけを見るので、
 * compositionend の後の keyCode 229 の Enter で `onGo` を呼び、preventDefault もする → 1 の `isComposing: false` と 3 が赤。1
 * の `isComposing: true` と 2 は今も緑(守り)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

import GoToBar from './GoToBar.svelte';

const TYPED = 'docs/設計.md';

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

function enterKey(shape: EnterShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: shape.isComposing, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EnterShape): Promise<KeyboardEvent> {
	const event = enterKey(shape);
	target.dispatchEvent(event);
	await tick();
	return event;
}

const input = () => screen.getByTestId('go-to-input') as HTMLInputElement;

/** バーを描き、変換(compositionstart → 入力 → compositionend)で打ち終えた状態にする。続く Enter は変換の後に届く形になる。 */
async function mountTyped() {
	const onGo = vi.fn((_input: string) => {});
	const onClose = vi.fn(() => {});
	render(GoToBar, { props: { onGo, onClose, notFound: false } });
	const field = input();
	field.focus();
	await fireEvent.compositionStart(field, { data: '' });
	await fireEvent.input(field, { target: { value: TYPED } });
	await fireEvent.compositionEnd(field, { data: '設計' });
	expect(field.value).toBe(TYPED);
	return { onGo, onClose, field };
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('Issue #1084: Go To のバーの Enter', () => {
	it.each([CONFIRMING, COMPOSING])('1: $name では onGo を呼ばない(打った文字もそのまま・閉じない)。preventDefault もしない', async (shape) => {
		const { onGo, onClose, field } = await mountTyped();
		const event = await press(field, shape);
		expect(onGo, 'nothing is gone to').not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		expect(field.value).toBe(TYPED);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり、打った文字で onGo を 1 回', async (shape) => {
		const { onGo, field } = await mountTyped();
		const event = await press(field, shape);
		expect(onGo.mock.calls).toEqual([[TYPED]]);
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter のすぐ後のふつうの Enter で onGo を 1 回だけ', async () => {
		const { onGo, field } = await mountTyped();
		await press(field, CONFIRMING);
		await press(field, PLAIN);
		expect(onGo.mock.calls).toEqual([[TYPED]]);
	});
});
