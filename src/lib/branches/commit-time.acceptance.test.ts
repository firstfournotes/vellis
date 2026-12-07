/**
 * 要件96 段階1 の受け入れテスト — 行の「最後のコミットの日時」の文字(docs/requirements/req-96.md 契約3 の 1 / AC-96-7。
 * 照合 1 回目(reviewer 2026-12-06)の P2-3 で足した。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-96-interfaces.md)
 * ```ts
 * // src/lib/branches/model.ts
 * export function formatCommitTime(unixSeconds: number): string   // この Mac の時刻で `YYYY-MM-DD HH:MM`。0 以下・数でない → ''
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 25. 書式は `YYYY-MM-DD HH:MM`(開発版の名前の括弧の中 `2026-12-06 14:45 JST` と同じ並び。秒と時間帯は出さない)。
 *   時刻はこの Mac のもの(開発版の名前が JST で書かれるのと同じ見え方)。テストは Date の local の値から同じ形を組んで比べる
 *   (時間帯を固定しない=CI の Mac でも同じ)
 */
import { describe, expect, test } from 'vitest';
import { formatCommitTime } from './model';

function localStamp(seconds: number): string {
	const d = new Date(seconds * 1000);
	const p = (n: number) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

describe('AC-96-7: 最後のコミットの日時の文字(契約3 の 1・照合 P2-3)', () => {
	test('unix 秒 → この Mac の時刻で YYYY-MM-DD HH:MM', () => {
		for (const sec of [1_700_000_200, 1_796_535_900, 946_684_800, 1]) {
			const text = formatCommitTime(sec);
			expect(text).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
			expect(text).toBe(localStamp(sec));
		}
		// 秒は出さない・時間帯の字も出さない
		expect(formatCommitTime(1_700_000_200)).not.toMatch(/:\d{2}:\d{2}/);
		expect(formatCommitTime(1_700_000_200)).not.toMatch(/JST|UTC|GMT|Z$/);
	});

	test('違う分は違う文字・同じ分は同じ文字(秒を落とすだけ)', () => {
		expect(formatCommitTime(1_700_000_200)).not.toBe(formatCommitTime(1_700_000_300));
		expect(formatCommitTime(1_700_000_200)).toBe(formatCommitTime(1_700_000_201));
	});

	test('0 以下・数でないものは空文字(描かない)', () => {
		expect(formatCommitTime(0)).toBe('');
		expect(formatCommitTime(-1)).toBe('');
		expect(formatCommitTime(Number.NaN)).toBe('');
		expect(formatCommitTime(Number.POSITIVE_INFINITY)).toBe('');
		expect(formatCommitTime(undefined as unknown as number)).toBe('');
	});
});
