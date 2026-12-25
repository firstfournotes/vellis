/**
 * Issue #1144 の受け入れテスト — Rename Session… の名前の欄(`AgentRowRenameInput.onKey`)で、長押しのリピートの Enter
 * (`event.repeat: true`)では名前の変更を送らない。変換を確定する Enter(`keyCode: 229`)を長押しすると、続くリピートは
 * ふつうの Enter(`keyCode: 13`)の形で届き、打ちかけの名前が送られるため。
 * `$state` を使う `.svelte.ts` なので component プロジェクトで動かし、受け手そのものを呼ぶ(issue1084 と同じ作り)。
 *
 * ## 振る舞い(方法は縛らない)
 * 1. リピートの Enter では `tmux_rename_session` を送らない。欄は開いたままで打った値もそのまま
 * 2. リピートでない Enter では今までどおり送って欄を閉じる
 * 3. 確定の Enter → リピートの Enter の並びでも送らない。離して押し直した Enter では送る
 * 4. Escape はリピートでも今までどおり欄を閉じる(送らない)
 * リピートの Enter を preventDefault するかどうかは決めない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `onKey` は `event.repeat` を見ないので、リピートの Enter で送る → 1・3 が赤。2・4 は今も緑(守り)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => 'renamed') }));

import { invoke } from '$lib/ipc';
import { ClaudeRenameHeldLines } from '$lib/claude-rename';
import { AgentRowRenameInput } from './agent-rename-input.svelte';

type KeyShape = { key: 'Enter' | 'Escape'; keyCode: number; repeat: boolean };
/** 変換を確定する Enter(compositionend の後。WebKit は `isComposing: false`・`keyCode: 229` で送る)。 */
const CONFIRMING: KeyShape = { key: 'Enter', keyCode: 229, repeat: false };
/** 押したままの Enter のリピート。 */
const REPEATED: KeyShape = { key: 'Enter', keyCode: 13, repeat: true };
/** 押し直した(リピートでない)Enter。 */
const PRESSED: KeyShape = { key: 'Enter', keyCode: 13, repeat: false };

/** 行 `row-1`(tmux のセッション `work`)の名前を欄にして、`work-2` に打ち替えた状態。 */
function renamingInput() {
	const input = new AgentRowRenameInput(new ClaudeRenameHeldLines());
	input.renaming = { key: 'row-1', from: 'work' };
	input.value = 'work-2';
	return input;
}

/** 受け手を呼び、送った後の片付け(submit の await の後)まで待つ。 */
async function press(input: AgentRowRenameInput, { key, keyCode, repeat }: KeyShape): Promise<void> {
	const event = new KeyboardEvent('keydown', { key, code: key, repeat, isComposing: false, bubbles: true, cancelable: true });
	Object.defineProperty(event, 'keyCode', { get: () => keyCode });
	Object.defineProperty(event, 'which', { get: () => keyCode });
	input.onKey(event);
	await new Promise((r) => setTimeout(r, 0));
}

const sent = () => vi.mocked(invoke).mock.calls;
const SENT = [['tmux_rename_session', { session: 'work', name: 'work-2' }]];

function expectStillRenaming(input: AgentRowRenameInput): void {
	expect(sent(), 'no rename is sent').toEqual([]);
	expect(input.renaming, 'the row is still being renamed').toEqual({ key: 'row-1', from: 'work' });
	expect(input.value).toBe('work-2');
}

beforeEach(() => {
	vi.mocked(invoke).mockClear();
});

describe('Issue #1144: Rename Session… の名前の欄のキーのリピート', () => {
	it('1: リピートの Enter では送らない(欄は開いたまま・打った値もそのまま)', async () => {
		const input = renamingInput();
		await press(input, REPEATED);
		expectStillRenaming(input);
	});

	it('2: リピートでない Enter では今までどおり打った名前を送って欄を閉じる', async () => {
		const input = renamingInput();
		await press(input, PRESSED);
		expect(sent()).toEqual(SENT);
		expect(input.renaming).toBeNull();
	});

	it('3: 確定の Enter を長押ししたリピートでは送らず、離して押し直した Enter で送る', async () => {
		const input = renamingInput();
		await press(input, CONFIRMING);
		await press(input, REPEATED);
		await press(input, REPEATED);
		expectStillRenaming(input);
		await press(input, PRESSED);
		expect(sent()).toEqual(SENT);
		expect(input.renaming).toBeNull();
	});

	it.each([false, true])('4: Escape(repeat %s)では今までどおり閉じる(送らない)', async (repeat) => {
		const input = renamingInput();
		await press(input, { key: 'Escape', keyCode: 27, repeat });
		expect(input.renaming).toBeNull();
		expect(sent()).toEqual([]);
	});
});
