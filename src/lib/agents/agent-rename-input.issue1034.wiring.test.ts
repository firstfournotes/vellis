/**
 * Issue #1034 の受け入れテスト — Rename Session… の名前の欄(`AgentRowRenameInput.onKey`。Agents のパネルと Agents の窓が共有する。
 * Escape で `close`)で、変換を取り消す Escape(`isComposing: false`・`keyCode: 229`)では閉じない。
 * `$state` を使う `.svelte.ts` なので component プロジェクト(svelte のプラグインあり)で動かす。部品は描かず、受け手そのものを呼ぶ。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では欄を閉じない(`renaming` も打った値もそのまま)。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり閉じる(送らない)
 * 3. 変換中(`isComposing: true`)の Escape では閉じない(今までどおり)
 * Enter は変えない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `onKey` は `event.isComposing` だけを見るので、keyCode 229 の Escape で閉じ、preventDefault
 * もする → 1 が赤。2・3 は今も緑。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => 'renamed') }));

import { invoke } from '$lib/ipc';
import { ClaudeRenameHeldLines } from '$lib/claude-rename';
import { AgentRowRenameInput } from './agent-rename-input.svelte';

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

/** 行 `row-1`(tmux のセッション `work`)の名前を欄にして、`work-2` に打ち替えた状態。 */
function renamingInput() {
	const input = new AgentRowRenameInput(new ClaudeRenameHeldLines());
	input.renaming = { key: 'row-1', from: 'work' };
	input.value = 'work-2';
	return input;
}

beforeEach(() => {
	vi.mocked(invoke).mockClear();
});

describe('Issue #1034: Rename Session… の名前の欄の Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では欄を閉じない(打った値もそのまま・送らない)。preventDefault もしない', () => {
		const input = renamingInput();
		const event = escapeKey(CANCELLING);
		input.onKey(event);
		expect(input.renaming, 'the row is still being renamed').toEqual({ key: 'row-1', from: 'work' });
		expect(input.value).toBe('work-2');
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
		expect(vi.mocked(invoke)).not.toHaveBeenCalled();
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり閉じる(送らない)', (shape) => {
		const input = renamingInput();
		input.onKey(escapeKey(shape));
		expect(input.renaming).toBeNull();
		expect(vi.mocked(invoke)).not.toHaveBeenCalled();
	});

	it('3: 変換中(isComposing true)の Escape では閉じない', () => {
		const input = renamingInput();
		input.onKey(escapeKey(COMPOSING));
		expect(input.renaming).toEqual({ key: 'row-1', from: 'work' });
	});
});
