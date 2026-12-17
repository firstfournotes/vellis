/**
 * 要件104 ステージ1 見直し 2 回目(2026-12-14 loop-item が直すと決めた指摘 E)の受け入れテスト(TS の側・純関数)—
 * **同じ日のリセットで `/cost` が時刻だけを出すと読めない**。
 *
 * 起きていたこと: `/cost` の枠の行が `Current week (all models): 97% used · resets 11pm (Asia/Tokyo)` のように、日付のない
 * 時刻だけの形で出ることがある(リセットが今日・明日のとき)。今の `parseCostResets` は `Dec 11 at 12am …` の形しか読まないので null を返し、
 * その棒の今の印・`Now: day N of 7`・黄・ペースの一文が消える。
 *
 * docs/requirements/req-104.md 契約1 の 2・追補a の A1・A2・(m)(n)。loop-item の決めたこと 4(scratchpad の req104-brief.md)。
 *
 * ## 実装への約束(test-writer 2026-12-14。決めた直し方= loop-item 2026-12-14)
 * - `parseCostResets(text, nowMs, timeZone)` は、日付つきの形(今までどおり)に加えて、**時刻だけの形**も読む:
 *   `11pm`・`3:30pm`・`12am`・`12pm`・`9:05am`、後ろに `(<時間帯名>)` が付いてもよい(付かなくてもよい)。
 * - 時刻だけの形は「**渡された時間帯で今日のその時刻。もう過ぎていれば明日のその時刻**」と読む。括弧の中の時間帯名は使わない
 *   (時間帯は引数のまま。日付つきの形と同じ)
 * - 時・分の決まりは日付つきの形と同じ(時は 1〜12・分は 2 桁で 00〜59・`12am`=0 時・`12pm`=12 時)。外れれば null
 * - 日付つきの形の期待は変えない(usage-bars.req104.acceptance.test.ts の AC-104-9 の describe はそのまま)
 *
 * ## 赤の源
 * 今の `parseCostResets` は時刻だけの形で null を返すので、読む it と棒・一文の it が赤(未実装)。
 * 「読めないものは null」の it は今も緑(ゆるめないための守り)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - 「過ぎていれば」の境目(今とちょうど同じ時刻)は固定しない。1 分前(=今日)と 1 分後(=明日)で確かめる。
 *   `/cost` の表示は分の刻みで、ちょうどの瞬間はどちらでも実害がないため
 * - 時刻だけの形の書き方の揺れ(`11 pm` のような空白・`at 11pm`)は読まない(null)とはせず、固定しない。
 *   日付つきの形の決まり(空白なし・分は 2 桁)に合わせた外れだけを null として固定する
 * - 夏時間の切り替わりの日は固定しない(Asia/Tokyo には無い。America/New_York は 12 月=切り替わりのない日で、時間帯が引数どおりに使われることだけを見る)
 */
import { describe, expect, it } from 'vitest';

import {
	ALL_MODELS_LIMIT_NAME,
	buildUsageBars,
	paceSentence,
	parseCostResets,
	type CostLimit,
	type CostSnapshot,
} from './usage-bars';

const MIN = 60_000;
const HOUR = 3_600_000;
const TOKYO = 'Asia/Tokyo';
const NEW_YORK = 'America/New_York';

/** 2026-12-14(月)は JST。 */
const jst = (wall: string) => Date.parse(`${wall}+09:00`);

// ---------------------------------------------------------------------------
// parseCostResets: 時刻だけの形
// ---------------------------------------------------------------------------

describe('review 2 E: parseCostResets reads a time without a date as today, or tomorrow once it has passed', () => {
	const now = jst('2026-12-14T17:20:00');

	it('a time still to come today is today', () => {
		expect(parseCostResets('11pm (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-14T23:00:00'));
		expect(parseCostResets('5:21pm (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-14T17:21:00'));
	});

	it('a time that has passed today is tomorrow', () => {
		expect(parseCostResets('5pm (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-15T17:00:00'));
		expect(parseCostResets('5:19pm (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-15T17:19:00'));
		expect(parseCostResets('9am (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-15T09:00:00'));
		expect(parseCostResets('11pm (Asia/Tokyo)', jst('2026-12-14T23:30:00'), TOKYO)).toBe(jst('2026-12-15T23:00:00'));
	});

	it('12am is the coming midnight (it has passed today, so tomorrow at 0:00); 12pm is noon', () => {
		expect(parseCostResets('12am (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-15T00:00:00'));
		expect(parseCostResets('12:05am (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-15T00:05:00'));
		expect(parseCostResets('12pm (Asia/Tokyo)', jst('2026-12-14T10:00:00'), TOKYO)).toBe(jst('2026-12-14T12:00:00'));
		expect(parseCostResets('12pm (Asia/Tokyo)', now, TOKYO)).toBe(jst('2026-12-15T12:00:00'));
	});

	it('with minutes', () => {
		const morning = jst('2026-12-14T08:00:00');
		expect(parseCostResets('3:30pm (Asia/Tokyo)', morning, TOKYO)).toBe(jst('2026-12-14T15:30:00'));
		expect(parseCostResets('9:05am (Asia/Tokyo)', morning, TOKYO)).toBe(jst('2026-12-14T09:05:00'));
		expect(parseCostResets('7:59am (Asia/Tokyo)', morning, TOKYO)).toBe(jst('2026-12-15T07:59:00'));
	});

	it('with or without the zone in brackets, the same instant', () => {
		for (const [bare, bracketed] of [
			['11pm', '11pm (Asia/Tokyo)'],
			['3:30pm', '3:30pm (Asia/Tokyo)'],
			['12am', '12am (Asia/Tokyo)'],
			['9am', '9am (Asia/Tokyo)'],
		] as const) {
			const a = parseCostResets(bare, now, TOKYO);
			expect(a, bare).not.toBeNull();
			expect(a, bare).toBe(parseCostResets(bracketed, now, TOKYO));
		}
		expect(parseCostResets('  11pm  ', now, TOKYO), 'surrounding spaces are trimmed as for the dated form').toBe(jst('2026-12-14T23:00:00'));
	});

	it('the time zone is the argument (the name in brackets is not used)', () => {
		const nyMorning = Date.parse('2026-12-14T09:00:00-05:00');
		expect(parseCostResets('10am (America/New_York)', nyMorning, NEW_YORK)).toBe(Date.parse('2026-12-14T10:00:00-05:00'));
		expect(parseCostResets('10am', nyMorning, NEW_YORK)).toBe(Date.parse('2026-12-14T10:00:00-05:00'));
		expect(parseCostResets('8am', nyMorning, NEW_YORK)).toBe(Date.parse('2026-12-15T08:00:00-05:00'));
		// 同じ瞬間は東京では 12-14 23:00。東京で読めば 10am は過ぎているので、東京の明日の 10 時になる。
		expect(parseCostResets('10am', nyMorning, TOKYO), 'read in Tokyo: 10am has passed there (23:00), so tomorrow 10am JST').toBe(
			jst('2026-12-15T10:00:00')
		);
	});

	it('across the end of a month and of a year', () => {
		expect(parseCostResets('12am (Asia/Tokyo)', jst('2026-12-31T23:30:00'), TOKYO)).toBe(jst('2027-01-01T00:00:00'));
		expect(parseCostResets('11pm (Asia/Tokyo)', jst('2026-11-30T23:30:00'), TOKYO)).toBe(jst('2026-12-01T23:00:00'));
	});

	it('what breaks the rules of the dated form is still null', () => {
		for (const text of ['13pm', '0am', '11:60pm', '11:5pm', 'pm', '11', '11pm (Asia/Tokyo) later', '(Asia/Tokyo)']) {
			expect(parseCostResets(text, now, TOKYO), JSON.stringify(text)).toBeNull();
		}
	});
});

// ---------------------------------------------------------------------------
// 棒と一文: 時刻だけのリセットでも今の印・day・黄・一文が出る
// ---------------------------------------------------------------------------

function cost(limits: CostLimit[], nowMs: number, over: Partial<CostSnapshot> = {}): CostSnapshot {
	return { limits, full_text: 'You are currently using your subscription…', fetched_at_ms: nowMs - 3 * MIN, failure: null, fetching: false, ...over };
}
const limit = (name: string, used: number, resets: string): CostLimit => ({ name, used_percentage: used, resets });

describe('review 2 E: a bar whose reset is a time only keeps its now mark, its day, its colour and the pace line', () => {
	it('all models at 90% resetting at 11pm today: mark at day 7, yellow, and the line', () => {
		// 今 = 12-14(月)0:30 JST。R = 同じ日の 23:00 → 週の始まり S = 12-07 23:00。経過 145.5 時間(day 7)。
		// 見込み = 今 + 10/90 × 145.5 時間 = 16:40 JST(R より前)→ 黄。一文は today afternoon・Monday's reset。
		const now = jst('2026-12-14T00:30:00');
		const R = jst('2026-12-14T23:00:00');
		const bars = buildUsageBars({ seven_day: null, cost: cost([limit(ALL_MODELS_LIMIT_NAME, 90, '11pm (Asia/Tokyo)')], now) }, now, TOKYO);
		expect(bars).toHaveLength(1);
		const bar = bars[0]!;
		expect(bar.resetsText).toBe('Resets 11pm (Asia/Tokyo)');
		expect(bar.resetsAtMs).toBe(R);
		expect(bar.nowText).toBe('Now: day 7 of 7');
		expect(bar.nowFraction).not.toBeNull();
		expect(bar.nowFraction!).toBeCloseTo(145.5 / 168, 6);
		expect(bar.color).toBe('warning');
		expect(paceSentence(bars, now, TOKYO)).toBe("At this pace you'll run out today afternoon, before Monday's reset.");
	});

	it('a model bar with a passed time resets tomorrow: its mark and day are there too', () => {
		// 今 = 12-14(月)23:30 JST。`11pm` は過ぎている → R = 12-15(火)23:00。経過 = 168 − 23.5 = 144.5 時間(day 7)。
		const now = jst('2026-12-14T23:30:00');
		const bars = buildUsageBars(
			{ seven_day: null, cost: cost([limit(ALL_MODELS_LIMIT_NAME, 40, 'Dec 18 at 12am (Asia/Tokyo)'), limit('Current week (Fable)', 18, '11pm')], now) },
			now,
			TOKYO
		);
		const fable = bars.find((b) => b.name === 'Current week (Fable)')!;
		expect(fable.resetsAtMs).toBe(jst('2026-12-15T23:00:00'));
		expect(fable.nowText).toBe('Now: day 7 of 7');
		expect(fable.nowFraction!).toBeCloseTo(144.5 / 168, 6);
	});

	it('red at 97% with a time only: the line still says when (before the reset)', () => {
		// 今 = 12-14(月)17:20 JST。R = 23:00 同じ日。経過 162h20m。見込み = 今 + 3/97 × 162.33 h ≒ 22:21 → today night。
		const now = jst('2026-12-14T17:20:00');
		const bars = buildUsageBars({ seven_day: null, cost: cost([limit(ALL_MODELS_LIMIT_NAME, 97, '11pm (Asia/Tokyo)')], now) }, now, TOKYO);
		expect(bars[0]!.color).toBe('danger');
		expect(bars[0]!.nowText).toBe('Now: day 7 of 7');
		expect(paceSentence(bars, now, TOKYO)).toBe("At this pace you'll run out today night, before Monday's reset.");
	});
});
