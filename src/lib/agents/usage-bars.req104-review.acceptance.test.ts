/**
 * 要件104 ステージ1 仕上げの見直し(2026-12-14 loop-item が直すと決めた指摘 2)の受け入れテスト(TS の側・純関数)—
 * **`Current ` で始まる行は全部棒になる**。
 *
 * 起きていたこと: Rust の `parse_cost_limits` は `Current ` で始まる行を全部枠として返す(Rust の読み取りはそのまま=全文と同じ並び)。
 * `/cost` が `Current session: 12% used · resets 4pm (Asia/Tokyo)` のような週でない枠を出すと、それも棒になり、契約1 の 6
 * (5 時間枠を出さない・#987)に反する。
 *
 * docs/requirements/req-104.md 契約1 の 1・6・追補a の A9(5 時間枠を出さない は不変)。帯と Usage の窓の Limits は同じ純関数
 * (`buildUsageBars` → `limitsView`)で描くので、ここで両方を見る。
 *
 * ## 実装への約束(test-writer 2026-12-14)
 * - `buildUsageBars` が棒にするのは、名前が `Current week` で始まる枠だけ(`Current week (all models)`・`Current week (Fable)` など)。
 *   ほかの `Current …` の枠(`Current session` など)は棒にしない。週の枠は `/cost` の並びのまま
 * - 中継の週(`seven_day`)の扱いは今のまま(`/cost` に全モデルの週の枠が無ければ中継の 1 本)
 * - `limitsMessage`: `/cost` が答えたのに週の枠が 1 つも無い(週でない枠だけ)ときは、枠の行が無いときと同じく
 *   `Plan limits could not be read.`(契約3 の 5)
 *
 * ## 赤の源
 * 今の `buildUsageBars` は `Current session` も棒にし、`limitsMessage` は週でない枠だけでも null を返すので赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - `limitsMessage` も週の枠で数える: 週でない枠だけの答えでは帯に何も出ず、説明の 1 行も出ないと「何も起きていない」ように見えるため。
 *   契約3 の 5(枠の行が無い=読めない)の「枠」を「棒にできる週の枠」と読んだ。オーケストレーターが不要と決めればこの it を外してよい
 * - 名前の比べ方は先頭の `Current week` の一致(大文字小文字もそのまま)。`(…)` の中のモデル名は問わない
 */
import { describe, expect, it } from 'vitest';

import {
	ALL_MODELS_LIMIT_NAME,
	PLAN_LIMITS_UNREADABLE_MESSAGE,
	buildUsageBars,
	limitsMessage,
	limitsView,
	type CostLimit,
	type CostSnapshot,
	type UsageLimits,
} from './usage-bars';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKYO = 'Asia/Tokyo';

/** R: 2026-12-18(金)0:00 JST。今: その 7 日前 + 62 時間(day 3)。 */
const R = Date.parse('2026-12-18T00:00:00+09:00');
const NOW = R - 7 * DAY + 62 * HOUR;
const R_TEXT = 'Dec 18 at 12am (Asia/Tokyo)';

const limit = (name: string, used: number, resets = R_TEXT): CostLimit => ({ name, used_percentage: used, resets });
const allModels = (used: number) => limit(ALL_MODELS_LIMIT_NAME, used);
const fable = (used: number) => limit('Current week (Fable)', used);
const session = (used: number) => limit('Current session', used, '4pm (Asia/Tokyo)');

function cost(limits: CostLimit[], over: Partial<CostSnapshot> = {}): CostSnapshot {
	return { limits, full_text: 'You are currently using your subscription…', fetched_at_ms: NOW - 3 * MIN, failure: null, fetching: false, ...over };
}

describe('review 2: only the weekly limits of /cost become bars (contract 1.6: no five-hour or session bar)', () => {
	it('`Current session` is not a bar; the weekly ones stay, in /cost\'s order', () => {
		const bars = buildUsageBars({ seven_day: null, cost: cost([session(12), allModels(67), fable(18)]) }, NOW, TOKYO);
		expect(bars.map((b) => b.name)).toEqual(['Current week (all models)', 'Current week (Fable)']);
		expect(bars.map((b) => b.usedText)).toEqual(['67% used', '18% of Fable limit']);
	});

	it('wherever the session line sits (between or after the weekly ones)', () => {
		const between = buildUsageBars({ seven_day: null, cost: cost([allModels(67), session(12), fable(18)]) }, NOW, TOKYO);
		expect(between.map((b) => b.name)).toEqual(['Current week (all models)', 'Current week (Fable)']);
		const after = buildUsageBars({ seven_day: null, cost: cost([allModels(67), fable(18), session(99)]) }, NOW, TOKYO);
		expect(after.map((b) => b.name)).toEqual(['Current week (all models)', 'Current week (Fable)']);
	});

	it('other `Current …` limits that are not weekly are not bars either; any `Current week …` is', () => {
		const bars = buildUsageBars(
			{
				seven_day: null,
				cost: cost([
					limit('Current 5-hour window', 40, '4pm (Asia/Tokyo)'),
					allModels(67),
					limit('Current day (all models)', 5, '12am (Asia/Tokyo)'),
					limit('Current week (Sonnet only)', 3),
				]),
			},
			NOW,
			TOKYO
		);
		expect(bars.map((b) => b.name)).toEqual(['Current week (all models)', 'Current week (Sonnet only)']);
		expect(JSON.stringify(bars)).not.toMatch(/session|5-hour|Current day/i);
	});

	it('only a session line and no relay: no bar, and the band says the plan limits could not be read', () => {
		const answer: UsageLimits = { seven_day: null, cost: cost([session(12)]) };
		expect(buildUsageBars(answer, NOW, TOKYO)).toEqual([]);
		expect(limitsMessage(answer)).toBe(PLAN_LIMITS_UNREADABLE_MESSAGE);
	});

	it('only a session line with the relay\'s week: the relay\'s all-models bar alone', () => {
		const answer: UsageLimits = {
			seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW - 10 * MIN },
			cost: cost([session(55)], { fetched_at_ms: NOW - MIN }),
		};
		const bars = buildUsageBars(answer, NOW, TOKYO);
		expect(bars.map((b) => [b.name, b.usedText])).toEqual([['Current week (all models)', '12% used']]);
	});

	it('limitsView (the band and Limits draw it) carries no session bar; a session line alone does not hide the message', () => {
		const view = limitsView({ seven_day: null, cost: cost([session(97), allModels(67), fable(18)]) }, false, NOW, TOKYO);
		expect(view.bars.map((b) => b.name)).toEqual(['Current week (all models)', 'Current week (Fable)']);
		expect(view.message).toBeNull();
		const only = limitsView({ seven_day: null, cost: cost([session(97)]) }, false, NOW, TOKYO);
		expect(only.bars).toEqual([]);
		expect(only.pace).toBeNull();
		expect(only.message).toBe(PLAN_LIMITS_UNREADABLE_MESSAGE);
	});
});
