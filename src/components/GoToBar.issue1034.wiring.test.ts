/**
 * Issue #1034 の受け入れテスト — Go To のバー(`GoToBar.svelte` の入力欄の keydown)で、変換を取り消す Escape
 * (`isComposing: false`・`keyCode: 229`)では閉じない(component プロジェクト・GoToBar を JSDOM に単体マウント)。
 * ページ(`+page.svelte`)の document の capture の受け手は GoToBar.page.issue1034.wiring.test.ts。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では `onClose` を呼ばない。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり `onClose` を 1 回
 * 3. 変換中(`isComposing: true`)の Escape では呼ばない(今までどおり)
 * Enter は変えない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `handleKeydown` は `e.isComposing`(と compositionstart〜end の印)だけを見るので、
 * compositionend の後の keyCode 229 の Escape で `onClose` を呼び、preventDefault もする → 1 が赤。2・3 は今も緑。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';

import GoToBar from './GoToBar.svelte';

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
const COMPOSING: EscapeShape = { name: 'isComposing true・keyCode 229(変換中)', isComposing: true, keyCode: 229 };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true, composed: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EscapeShape): Promise<KeyboardEvent> {
	const event = escapeKey(shape);
	target.dispatchEvent(event);
	await tick();
	return event;
}

function mountBar() {
	const onGo = vi.fn((_input: string) => {});
	const onClose = vi.fn(() => {});
	render(GoToBar, { props: { onGo, onClose, notFound: false } });
	return { onGo, onClose };
}

const input = () => screen.getByTestId('go-to-input') as HTMLInputElement;

/** 変換を終える(compositionstart → compositionend)。続く Escape は変換の後に届く形になる。 */
async function composeAndEnd(el: HTMLElement) {
	el.dispatchEvent(new CompositionEvent('compositionstart', { data: '', bubbles: true }));
	await tick();
	el.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }));
	await tick();
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('Issue #1034: Go To のバーの Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では onClose を呼ばない。preventDefault もしない', async () => {
		const { onClose } = mountBar();
		input().focus();
		const event = await press(input(), CANCELLING);
		expect(onClose).not.toHaveBeenCalled();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it('1: 変換を終えた直後(compositionend の後)の keyCode 229 の Escape でも onClose を呼ばない', async () => {
		const { onClose } = mountBar();
		input().focus();
		await composeAndEnd(input());
		const event = await press(input(), CANCELLING);
		expect(onClose).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり onClose を 1 回', async (shape) => {
		const { onClose } = mountBar();
		input().focus();
		await press(input(), shape);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('3: 変換中(isComposing true)の Escape では onClose を呼ばない', async () => {
		const { onClose } = mountBar();
		input().focus();
		await press(input(), COMPOSING);
		expect(onClose).not.toHaveBeenCalled();
	});
});
