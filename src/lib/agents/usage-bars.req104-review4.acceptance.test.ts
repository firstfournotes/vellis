/**
 * 要件104 ステージ1 見直し 4 回目(2026-12-14 loop-item が直すと決めた指摘 C2)の受け入れテスト(TS の側・純関数)—
 * **中継の週の % が、リセットの時刻(`resets_at`)を過ぎても出続ける**。
 *
 * 起きていたこと: `buildUsageBars` は中継の `seven_day` を、受けた時刻が `/cost` より新しければ(か `/cost` に全モデルの行が無ければ)
 * そのまま全モデルの棒にする。リセットの時刻を過ぎた中継の値(前の週の %)でも出し続け、新しい週なのに古い % と色・ペースの一文が出る。
 *
 * docs/requirements/req-104.md 契約1 の 1・1a(全モデルの棒は中継の `seven_day` と `/cost` の行の新しく受けた方)・追補a の A1・A2。
 * 契約にも追補a にも、リセットを過ぎた中継の値を出すとする記述は無い(test-writer 2026-12-14 に確かめた)。
 *
 * ## 実装への約束(決めた直し方= loop-item 2026-12-14。implementer はこれに従う)
 * - `resets_at * 1000 <= now` の中継の週は使わない(ちょうどリセットの時刻も、過ぎたとして使わない)
 *   - `/cost` に `Current week (all models)` の行があれば、その行で全モデルの棒を描く(中継の方が新しく受けていても)
 *   - 無ければ全モデルの棒は出さない(モデルごとの `/cost` の棒はそのまま)
 * - リセットがまだ来ていない中継の週は今までどおり(新しく受けた方)
 * - 既存のテスト(usage-bars.req104*.acceptance.test.ts)の期待は変えない(どれもリセットがまだ来ていない中継で書いてある)
 *
 * ## 赤の源
 * 今の `buildUsageBars` はリセットを過ぎた中継の週も使うので、「過ぎた」「ちょうど」の it が赤(未実装)。
 * 「まだ来ていない」の it は守り(今も緑)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - `resets_at` が null の中継の週(リセットの時刻が分からない)の扱いは、この指摘の外なので固定しない(今の作りのまま)
 * - `/cost` の行のリセットが過ぎている場合(`/cost` を前の週に取ったまま)は指示の外なので固定しない
 * - ペースの一文(`limitsView` の pace)も、過ぎた中継の週から出ないことを見る(棒から作るので、棒が直れば直る)
 */
import { describe, expect, it } from 'vitest';

import { buildUsageBars, limitsView, type CostLimit, type CostSnapshot, type UsageLimits } from './usage-bars';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKYO = 'Asia/Tokyo';

/** 前の週のリセット= 2026-12-11(金)0:00 JST。 */
const PAST_RESET = Date.parse('2026-12-11T00:00:00+09:00');
/** 次のリセット= 2026-12-18(金)0:00 JST。 */
const NEXT_RESET = Date.parse('2026-12-18T00:00:00+09:00');
/** 今= 2026-12-14(月)17:20 JST。 */
const NOW = Date.parse('2026-12-14T17:20:00+09:00');

function cost(limits: CostLimit[], over: Partial<CostSnapshot> = {}): CostSnapshot {
	return {
		limits,
		full_text: limits.length ? limits.map((l) => `${l.name}: ${l.used_percentage}% used · resets ${l.resets}`).join('\n') : null,
		fetched_at_ms: limits.length ? NOW - 30 * MIN : null,
		failure: null,
		fetching: false,
		...over,
	};
}

const allModels = (pct: number): CostLimit => ({ name: 'Current week (all models)', used_percentage: pct, resets: 'Dec 18 at 12am (Asia/Tokyo)' });
const fable = (pct: number): CostLimit => ({ name: 'Current week (Fable)', used_percentage: pct, resets: 'Dec 18 at 12am (Asia/Tokyo)' });

/** 中継の週(受けたのは `/cost` より新しい=今の 1 分前)。 */
const relay = (pct: number, resetsAtMs: number) => ({ used_percentage: pct, resets_at: resetsAtMs / 1000, received_at_ms: NOW - MIN });

const words = (limits: UsageLimits, now: number) => buildUsageBars(limits, now, TOKYO).map((b) => [b.name, b.usedText]);

// ---------------------------------------------------------------------------
// リセットを過ぎた中継の週は使わない(赤=未実装)
// ---------------------------------------------------------------------------

describe('review 4 C2: a relay week whose reset has passed is not drawn', () => {
	it('past, with /cost: the all-models bar is /cost’s, though the relay came later', () => {
		const limits: UsageLimits = { seven_day: relay(97, PAST_RESET), cost: cost([allModels(8), fable(3)]) };
		expect(words(limits, NOW)).toEqual([
			['Current week (all models)', '8% used'],
			['Current week (Fable)', '3% of Fable limit'],
		]);
		const bar = buildUsageBars(limits, NOW, TOKYO)[0]!;
		expect(bar.usedPercentage).toBe(8);
		expect(bar.resetsAtMs, 'the reset of /cost’s line, not the relay’s past one').toBe(NEXT_RESET);
	});

	it('past, without /cost: no all-models bar at all', () => {
		const limits: UsageLimits = { seven_day: relay(97, PAST_RESET), cost: cost([]) };
		expect(buildUsageBars(limits, NOW, TOKYO)).toEqual([]);
	});

	it('past, /cost with only a model limit: the model bar alone (the relay is not put in front of it)', () => {
		const limits: UsageLimits = { seven_day: relay(97, PAST_RESET), cost: cost([fable(3)]) };
		expect(words(limits, NOW)).toEqual([['Current week (Fable)', '3% of Fable limit']]);
	});

	it('past by one second: not drawn', () => {
		const reset = NOW - 1000;
		expect(buildUsageBars({ seven_day: relay(97, reset), cost: cost([]) }, NOW, TOKYO)).toEqual([]);
		expect(words({ seven_day: relay(97, reset), cost: cost([allModels(8)]) }, NOW)).toEqual([['Current week (all models)', '8% used']]);
	});

	it('exactly at the reset (resets_at * 1000 === now): not drawn either', () => {
		expect(buildUsageBars({ seven_day: relay(97, NOW), cost: cost([]) }, NOW, TOKYO)).toEqual([]);
		expect(words({ seven_day: relay(97, NOW), cost: cost([allModels(8), fable(3)]) }, NOW)).toEqual([
			['Current week (all models)', '8% used'],
			['Current week (Fable)', '3% of Fable limit'],
		]);
	});

	it('the same relay week is drawn until its reset and dropped from then on', () => {
		const limits: UsageLimits = { seven_day: relay(97, NEXT_RESET), cost: cost([]) };
		expect(words(limits, NEXT_RESET - MIN)).toEqual([['Current week (all models)', '97% used']]);
		expect(buildUsageBars(limits, NEXT_RESET, TOKYO)).toEqual([]);
		expect(buildUsageBars(limits, NEXT_RESET + 2 * DAY, TOKYO)).toEqual([]);
	});

	it('no pace sentence and no red from a past relay week (limitsView)', () => {
		const view = limitsView({ seven_day: relay(97, PAST_RESET), cost: cost([]) }, false, NOW, TOKYO);
		expect(view.bars).toEqual([]);
		expect(view.pace).toBeNull();
		const withCost = limitsView({ seven_day: relay(97, PAST_RESET), cost: cost([allModels(8)]) }, false, NOW, TOKYO);
		expect(withCost.bars.map((b) => [b.usedPercentage, b.color])).toEqual([[8, 'accent']]);
		expect(withCost.pace).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 守り: リセットがまだ来ていない中継の週は今までどおり(新しく受けた方)
// ---------------------------------------------------------------------------

describe('review 4 C2 (kept): a relay week whose reset is still to come is drawn as before', () => {
	it('one second before the reset: the relay (came later than /cost) is the all-models bar', () => {
		const reset = NOW + 1000;
		expect(words({ seven_day: relay(97, reset), cost: cost([allModels(8), fable(3)]) }, NOW)).toEqual([
			['Current week (all models)', '97% used'],
			['Current week (Fable)', '3% of Fable limit'],
		]);
		expect(words({ seven_day: relay(97, reset), cost: cost([]) }, NOW)).toEqual([['Current week (all models)', '97% used']]);
	});

	it('the next reset days ahead: the relay, as contract 1a says', () => {
		const limits: UsageLimits = { seven_day: relay(40, NEXT_RESET), cost: cost([allModels(8), fable(3)]) };
		const bars = buildUsageBars(limits, NOW, TOKYO);
		expect(bars.map((b) => b.usedText)).toEqual(['40% used', '3% of Fable limit']);
		expect(bars[0]!.resetsAtMs).toBe(NEXT_RESET);
	});
});
