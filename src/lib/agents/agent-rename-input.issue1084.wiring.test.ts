/**
 * Issue #1084 の受け入れテスト — Rename Session… の名前の欄(`AgentRowRenameInput.onKey`。Agents のパネルと Agents の窓が共有
 * する)で、変換を確定する Enter では名前の変更を送らない。`$state` を使う `.svelte.ts` なので component プロジェクトで動かす。
 * 部品は描かず、受け手そのものを呼ぶ(agent-rename-input.issue1034 と同じ作り)。
 *
 * ## 振る舞い(Issue #1084 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034 の実機の形)と、変換中
 *    の Enter(`isComposing: true`・`keyCode: 229`)では、`tmux_rename_session` を送らない。欄は開いたままで打った値もそのまま。
 *    preventDefault もしない(確定するのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおり打った名前を送って欄を閉じる
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * キーリピート(`event.repeat`)は範囲外(このテストでは見ない)。Escape は issue1034 のテスト。
 *
 * **実装の前に赤になる理由**: 今の `onKey` は `event.isComposing` だけを見るので、keyCode 229 の Enter で名前の変更を送り、
 * preventDefault もする → 1 の `isComposing: false` と 3 が赤。1 の `isComposing: true` と 2 は今も緑(守り)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => 'renamed') }));

import { invoke } from '$lib/ipc';
import { ClaudeRenameHeldLines } from '$lib/claude-rename';
import { AgentRowRenameInput } from './agent-rename-input.svelte';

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

/** 行 `row-1`(tmux のセッション `work`)の名前を欄にして、`work-2` に打ち替えた状態。 */
function renamingInput() {
	const input = new AgentRowRenameInput(new ClaudeRenameHeldLines());
	input.renaming = { key: 'row-1', from: 'work' };
	input.value = 'work-2';
	return input;
}

/** 受け手を呼び、送った後の片付け(submit の await の後)まで待つ。 */
async function press(input: AgentRowRenameInput, shape: EnterShape): Promise<KeyboardEvent> {
	const event = enterKey(shape);
	input.onKey(event);
	await new Promise((r) => setTimeout(r, 0));
	return event;
}

const SENT = [['tmux_rename_session', { session: 'work', name: 'work-2' }]];

beforeEach(() => {
	vi.mocked(invoke).mockClear();
});

describe('Issue #1084: Rename Session… の名前の欄の Enter', () => {
	it.each([CONFIRMING, COMPOSING])('1: $name では送らない(欄は開いたまま・打った値もそのまま)。preventDefault もしない', async (shape) => {
		const input = renamingInput();
		const event = await press(input, shape);
		expect(vi.mocked(invoke).mock.calls, 'no rename is sent').toEqual([]);
		expect(input.renaming, 'the row is still being renamed').toEqual({ key: 'row-1', from: 'work' });
		expect(input.value).toBe('work-2');
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり打った名前を送って欄を閉じる', async (shape) => {
		const input = renamingInput();
		const event = await press(input, shape);
		expect(vi.mocked(invoke).mock.calls).toEqual(SENT);
		expect(input.renaming).toBeNull();
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter では送らず、すぐ後のふつうの Enter で送る', async () => {
		const input = renamingInput();
		await press(input, CONFIRMING);
		expect(vi.mocked(invoke).mock.calls, 'nothing is sent by the confirming Enter').toEqual([]);
		await press(input, PLAIN);
		expect(vi.mocked(invoke).mock.calls).toEqual(SENT);
		expect(input.renaming).toBeNull();
	});
});
