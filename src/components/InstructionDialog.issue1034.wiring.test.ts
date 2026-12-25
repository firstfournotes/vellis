/**
 * Issue #1034 の受け入れテスト — AI Instruction のダイアログ(`InstructionDialog.svelte` の `handleKeydown`。Escape で `onCancel`)で、
 * IME の Escape(変換を取り消す Escape=`isComposing: false`・`keyCode: 229`、変換中の Escape=`isComposing: true`)では閉じない
 * (component プロジェクト・InstructionDialog を JSDOM に単体マウント。ページでは legacy.ai のときだけ描かれるが、部品は props だけで描ける)。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では `onCancel` を呼ばない。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり `onCancel` を 1 回
 * 3. 変換中(`isComposing: true`)の Escape でも `onCancel` を呼ばない。**この受け手だけ今までと違う**(今は isComposing も見ていない)
 * Command + Enter の送信は変えない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `handleKeydown` は IME を見ずに Escape で `onCancel` を呼び、preventDefault もする → 1 と 3 が赤。
 * 2 は今も緑。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';

import InstructionDialog from './InstructionDialog.svelte';

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
const COMPOSING: EscapeShape = { name: 'isComposing true・keyCode 229(変換中)', isComposing: true, keyCode: 229 };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true });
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

async function mountDialog() {
	const onSubmit = vi.fn((_instruction: string) => {});
	const onCancel = vi.fn(() => {});
	const { container } = render(InstructionDialog, { props: { open: true, preview: 'selected text', onSubmit, onCancel } });
	await tick();
	const textarea = container.querySelector('#instr-textarea') as HTMLTextAreaElement | null;
	expect(textarea, 'the instruction textarea is drawn').not.toBeNull();
	return { onSubmit, onCancel, textarea: textarea! };
}

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe('Issue #1034: AI Instruction のダイアログの Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では onCancel を呼ばない。preventDefault もしない', async () => {
		const { onCancel, textarea } = await mountDialog();
		const event = await press(textarea, CANCELLING);
		expect(onCancel).not.toHaveBeenCalled();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり onCancel を 1 回', async (shape) => {
		const { onCancel, textarea } = await mountDialog();
		await press(textarea, shape);
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it('3: 変換中(isComposing true)の Escape では onCancel を呼ばない(今までは呼んでいた)', async () => {
		const { onCancel, textarea } = await mountDialog();
		const event = await press(textarea, COMPOSING);
		expect(onCancel).not.toHaveBeenCalled();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});
});
