/**
 * Issue #1051(要件104 の試用: 全モデルの週の棒が出ない)の受け入れテスト(TS の側・純関数。unit プロジェクト)。
 * 正本= Issue #1051 の本文「直し方」(全モデルの棒が 100%・赤・Fable が 78%)。
 *
 * Rust が `/cost` の実物の 2 行(src-tauri/tests/acceptance_issue1051.rs の fixture)から返す `usage_limits` の答えの `cost.limits`
 * (同じテストの issue1051_the_usage_limits_answer_carries_the_all_models_limit が JSON の形を固定する)を、帯と Limits の棒を組む入口
 * `buildUsageBars` に渡して、全モデルの棒と Fable の棒が出ることを見る。中継の `seven_day` はこの Mac では届いていない(null)。
 *
 * 時刻: 今= 2026-12-15(火)14:00 JST(実物の `day 5 of 7` の日)・リセット= 2026-12-18(金)0:00 JST。
 * 週の経過は今までどおりリセットの時刻から計算する(`day 5 of 7` の区切りは使わない=追補a の A1)。
 *
 * ## 赤の源
 * なし(TS の側は今も正しく組む。赤の源は Rust の `limit_of_line`=acceptance_issue1051.rs)。このファイルは、Rust が 2 本を返したときに
 * 帯に 2 本が出る経路を固定する守り。Fable の棒の色のトークン(`--color-usage-warning`)は Issue #1052 の分で、
 * `BAR_COLOR_TOKEN` が変わるまで赤(src/styles/design-tokens-usage-warning.acceptance.test.ts と同じ理由)。
 */
import { describe, expect, it } from 'vitest';

import { ALL_MODELS_LIMIT_NAME, BAR_COLOR_TOKEN, buildUsageBars, paceSentence, type CostLimit, type UsageLimits } from './usage-bars';

const MIN = 60_000;
const TOKYO = 'Asia/Tokyo';
const NOW = Date.parse('2026-12-15T14:00:00+09:00');
const R = Date.parse('2026-12-18T00:00:00+09:00');
const RESETS = 'Dec 18 at 12am (Asia/Tokyo)';

/** Rust の答えの `cost.limits`(実物の 2 行を読んだもの)。 */
const REAL_LIMITS: CostLimit[] = [
	{ name: 'Current week (all models)', used_percentage: 100, resets: RESETS },
	{ name: 'Current week (Fable)', used_percentage: 78, resets: RESETS },
];

function answer(limits: CostLimit[]): UsageLimits {
	return {
		seven_day: null,
		cost: { limits, full_text: 'You are currently using your subscription…', fetched_at_ms: NOW - 3 * MIN, failure: null, fetching: false },
	};
}

describe('Issue #1051: the bars of the real /cost lines (the all-models line with "· day 5 of 7")', () => {
	it('two bars in /cost’s order: all models first, then Fable', () => {
		const bars = buildUsageBars(answer(REAL_LIMITS), NOW, TOKYO);
		expect(bars.map((b) => b.name)).toEqual([ALL_MODELS_LIMIT_NAME, 'Current week (Fable)']);
		expect(bars.map((b) => b.allModels)).toEqual([true, false]);
	});

	it('the all-models bar is full (100%), red (danger) and says 100% used', () => {
		const all = buildUsageBars(answer(REAL_LIMITS), NOW, TOKYO)[0]!;
		expect(all.usedPercentage).toBe(100);
		expect(all.usedText).toBe('100% used');
		expect(all.color).toBe('danger');
		expect(BAR_COLOR_TOKEN[all.color]).toBe('--color-danger');
		expect(all.resetsText).toBe(`Resets ${RESETS}`);
		expect(all.resetsAtMs).toBe(R);
		expect(all.nowText, 'the week’s day is counted from the reset (the same day 5 /cost prints)').toBe('Now: day 5 of 7');
	});

	it('the Fable bar is 78% and yellow by the pace, with its words', () => {
		const fable = buildUsageBars(answer(REAL_LIMITS), NOW, TOKYO)[1]!;
		expect(fable.usedPercentage).toBe(78);
		expect(fable.usedText).toBe('78% of Fable limit');
		expect(fable.color).toBe('warning');
		expect(fable.resetsAtMs).toBe(R);
		expect(fable.nowText).toBe('Now: day 5 of 7');
	});

	it('Issue #1052: the Fable bar’s used part takes the bars’ own yellow token', () => {
		const fable = buildUsageBars(answer(REAL_LIMITS), NOW, TOKYO)[1]!;
		expect(BAR_COLOR_TOKEN[fable.color]).toBe('--color-usage-warning');
	});

	it('a used-up all-models bar has no pace sentence (it has run out already)', () => {
		const bars = buildUsageBars(answer(REAL_LIMITS), NOW, TOKYO);
		expect(paceSentence(bars, NOW, TOKYO)).toBeNull();
	});
});
