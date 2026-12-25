/**
 * Issue #1034 の受け入れテスト — IME の鍵の判定を 1 つの関数にまとめる(unit プロジェクト)。
 *
 * ## implementer への契約(オーケストレーターの決定 2026-12-19)
 * - 新しいファイル `src/lib/ime-key.ts` が
 *   `export function isImeKey(event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean` を出す
 * - 真になるのは `event.isComposing || event.keyCode === 229` のとき。変換中の鍵(isComposing)と、変換を終わらせた鍵
 *   (compositionend の後に `isComposing: false`・`keyCode: 229` で届く。Issue #1026 の実機の形)の両方
 * - Escape の受け手(WebTabView・GoToBar・Viewer の検索バー・ページの Go To・Dashboard・TerminalView の検索・
 *   MarkdownEditor の Link の欄・Agents の Rename の欄・InstructionDialog・MachinesSheet)はこの関数で判定する
 *   (受け手の振る舞いは各 `*.issue1034.wiring.test.ts`)
 *
 * **実装の前に赤になる理由**: `src/lib/ime-key.ts` が無い(import が解決できない)。
 */
import { describe, expect, it } from 'vitest';
import { isImeKey } from './ime-key';

describe('Issue #1034: isImeKey = isComposing か keyCode 229', () => {
	it.each([
		{ isComposing: false, keyCode: 229, expected: true, why: '変換を終わらせた鍵(compositionend の後・keyCode 229)' },
		{ isComposing: true, keyCode: 0, expected: true, why: '変換中(keyCode の無い合成の鍵)' },
		{ isComposing: true, keyCode: 229, expected: true, why: '変換中(WebKit の形)' },
		{ isComposing: false, keyCode: 27, expected: false, why: 'ふつうの Escape' },
		{ isComposing: false, keyCode: 0, expected: false, why: 'keyCode の無い合成の鍵' },
	])('(isComposing: $isComposing, keyCode: $keyCode) → $expected: $why', ({ isComposing, keyCode, expected }) => {
		expect(isImeKey({ isComposing, keyCode })).toBe(expected);
	});

	it('本物の KeyboardEvent をそのまま渡せる(keyCode 229 の Escape は真・ふつうの Escape は偽)', () => {
		const withKeyCode = (keyCode: number) => {
			const event = new KeyboardEvent('keydown', { key: 'Escape', isComposing: false });
			Object.defineProperty(event, 'keyCode', { get: () => keyCode });
			return event;
		};
		expect(isImeKey(withKeyCode(229))).toBe(true);
		expect(isImeKey(withKeyCode(27))).toBe(false);
		expect(isImeKey(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true }))).toBe(true);
	});
});
