/**
 * 要件104 ステージ1 周回2 の受け入れテスト(TS の側・純関数)— Agents の窓の帯の棒(AC-104-4 の色以外・AC-104-9・AC-104-6 の文言)。
 * docs/requirements/req-104.md 契約1(1a・2・4・6・7)・契約3 の 5・6・追補a の A1・A2・(m)(n)。loop-item の決めたこと 3〜6(scratchpad の req104-brief.md)。
 * unit プロジェクト。Rust の側(`usage_limits` の答えの形)は src-tauri/src/agents/cost.rs・src-tauri/tests/acceptance_req104.rs。
 *
 * ## 実装への約束(test-writer 2026-12-13 周回2 が決めた形。implementer はこれに従う)
 *
 * `src/lib/agents/usage-bars.ts`(新しいファイル。依存なし・時計を持たない=今の時刻と時間帯は引数で受ける)
 * ```ts
 * // Rust の `usage_limits` の答え(src-tauri/src/agents/cost.rs の UsageLimits を serde でそのまま)
 * export interface RelayWeek { used_percentage: number | null; resets_at: number | null; received_at_ms: number }   // resets_at = Unix 秒
 * export interface CostLimit { name: string; used_percentage: number; resets: string }                              // resets = `resets ` の後ろの文
 * export interface CostFailureNote { message: string; at_ms: number }
 * export interface CostSnapshot { limits: CostLimit[]; full_text: string | null; fetched_at_ms: number | null; failure: CostFailureNote | null; fetching: boolean }
 * export interface UsageLimits { seven_day: RelayWeek | null; cost: CostSnapshot }
 * export type CostTrigger = 'agents_shown' | 'limits_shown' | 'refresh';
 * export type BarColor = 'accent' | 'warning' | 'danger';
 * export const BAR_COLOR_TOKEN: Record<BarColor, string>;             // accent → '--color-accent'・warning → '--color-usage-warning'(Issue #1052 で改めた。元は '--color-warning')・danger → '--color-danger'
 * export const ALL_MODELS_LIMIT_NAME = 'Current week (all models)';
 * export const PLAN_LIMITS_UNREADABLE_MESSAGE = 'Plan limits could not be read.';
 * export const PACE_MIN_ELAPSED_MS = 12 * 3_600_000;
 * export interface UsageBar {
 *   name: string;                 // 1 行目(`Current week (all models)`・`Current week (Fable)`)
 *   allModels: boolean;           // 全モデルの棒か
 *   usedPercentage: number;       // 0〜100(棒の使った分の幅 = この %)
 *   usedText: string;             // `67% used`(全モデル)・`18% of Fable limit`(モデルごと)
 *   resetsText: string;           // `Resets Dec 18 at 12am (Asia/Tokyo)`
 *   resetsAtMs: number | null;    // 読めなければ null
 *   nowFraction: number | null;   // 週の経過 0〜1(今の印の位置)。リセットが読めなければ null
 *   nowText: string | null;       // `Now: day 3 of 7`。リセットが読めなければ null
 *   color: BarColor;
 * }
 * export function parseCostResets(text: string, nowMs: number, timeZone: string): number | null;
 * export function formatResetsAt(resetsAtMs: number, timeZone: string): string;   // `Dec 18 at 12am (Asia/Tokyo)`(`Resets ` は付けない)
 * export function weekProgress(resetsAtMs: number, nowMs: number): { fraction: number; day: number };
 * export function barColor(usedPercentage: number, resetsAtMs: number | null, nowMs: number): BarColor;
 * export function buildUsageBars(limits: UsageLimits | null | undefined, nowMs: number, timeZone: string): UsageBar[];
 * export function paceSentence(bars: readonly UsageBar[], nowMs: number, timeZone: string): string | null;
 * export function limitsUpdatedLabel(cost: CostSnapshot, nowMs: number): string | null;   // `Updated 3 min ago`・`Updated 12 min ago · failed`
 * export function limitsMessage(limits: UsageLimits | null | undefined): string | null;    // 帯の 1 行(読めない・一度も取れずに失敗)
 * ```
 *
 * ## 決めた式(loop-item の決めたこと 4・5 をそのまま。テストはこれを固定する)
 * - 週の始まり S = リセット R − 7 日。経過 e = 今 − S。f = e / 7 日(0〜1 に丸める)。day = floor(e / 1 日) + 1(1〜7 に丸める)
 * - 色: 赤 = u ≥ 95。黄 = 赤でなく、e ≥ 12 時間で、今の速さ(u / e)のまま 100% に届く時刻 T = 今 + (100 − u)·e / u が R より前。青 = ほか。
 *   R が読めなければ 赤 = u ≥ 95・ほかは青
 * - ペースの一文: 全モデルの棒が黄か赤で、u < 100、T が R より前のときだけ(A2「リセットより前なら」)。
 *   `At this pace you'll run out <いつ>, before <R の曜日>'s reset.`。<いつ> = `today` / `tomorrow` / `on <Weekday>`(時間帯の日付で比べる)
 *   + ` morning`(5〜12 時)・` afternoon`(12〜17)・` evening`(17〜21)・` night`(ほか)。R がちょうど 0 時ならその日の曜日
 * - `/cost` のリセットの文(`Dec 11 at 12am (Asia/Tokyo)`・`Dec 11 at 3:30pm`)は、月・日・時(・分)を読み、渡された時間帯で解く。
 *   年は今から 0〜8 日先になるもの。読めなければ null
 *
 * ## 赤の源
 * `./usage-bars` が無いので import で赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-13 周回2)
 * - 時間帯は引数で渡す(テストを走らせる Mac の時間帯に左右されないため)。部品は既定で `Intl.DateTimeFormat().resolvedOptions().timeZone` を渡す。
 *   `/cost` の文の括弧の中の時間帯名と、渡す時間帯が違う組み合わせは固定しない(どちらで解いてもよい。実機では同じ Mac の時間帯)
 * - ペースの一文は、赤でも見込みの時刻がリセットの後なら出さない(A2 の「リセットより前なら」。決めたこと 5 の「黄か赤」はその中で)
 * - 赤の棒では 12 時間の決まりを見ない(95% 以上は経過に関係なく赤。決めたこと 5)。一文も 12 時間を見ない(赤で見込みがリセットより前なら出す)
 * - 全モデルの棒の新しい方の比べ方: 中継は `received_at_ms`、`/cost` は `fetched_at_ms`。中継の `used_percentage` が null なら中継は使わない
 * - `Updated …` は既存の `formatAge`(snapshot.ts)の刻み(`3 min`・`2 h`)に合わせた
 */
import { describe, expect, it } from 'vitest';

import {
	ALL_MODELS_LIMIT_NAME,
	BAR_COLOR_TOKEN,
	PACE_MIN_ELAPSED_MS,
	PLAN_LIMITS_UNREADABLE_MESSAGE,
	barColor,
	buildUsageBars,
	formatResetsAt,
	limitsMessage,
	limitsUpdatedLabel,
	paceSentence,
	parseCostResets,
	weekProgress,
	type CostLimit,
	type CostSnapshot,
	type UsageBar,
	type UsageLimits,
} from './usage-bars';

// ---------------------------------------------------------------------------
// 時刻(Asia/Tokyo = UTC+9・夏時間なし)
// ---------------------------------------------------------------------------

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TOKYO = 'Asia/Tokyo';
const NEW_YORK = 'America/New_York';

/** R: 2026-12-18(金)0:00 JST。 */
const R = Date.parse('2026-12-18T00:00:00+09:00');
/** S = R − 7 日: 2026-12-11(金)0:00 JST。 */
const S = R - 7 * DAY;
/** 今: 2026-12-13(日)14:00 JST = S + 62 時間(day 3)。 */
const NOW = S + 62 * HOUR;
const R_TEXT = 'Dec 18 at 12am (Asia/Tokyo)';

function cost(limits: CostLimit[], over: Partial<CostSnapshot> = {}): CostSnapshot {
	return { limits, full_text: limits.length ? 'You are currently using your subscription…' : null, fetched_at_ms: limits.length ? NOW - 3 * MIN : null, failure: null, fetching: false, ...over };
}
const limit = (name: string, used: number, resets = R_TEXT): CostLimit => ({ name, used_percentage: used, resets });
const allModels = (used: number, resets = R_TEXT) => limit(ALL_MODELS_LIMIT_NAME, used, resets);
const fable = (used: number, resets = R_TEXT) => limit('Current week (Fable)', used, resets);

/** 全モデルの棒だけ(`/cost` から)を組んで、その一文。 */
function sentenceFor(used: number, now = NOW, tz = TOKYO, resets = R_TEXT): string | null {
	const bars = buildUsageBars({ seven_day: null, cost: cost([allModels(used, resets)], { fetched_at_ms: now - MIN }) }, now, tz);
	return paceSentence(bars, now, tz);
}

// ---------------------------------------------------------------------------
// 定数
// ---------------------------------------------------------------------------

describe('AC-104-9 / AC-104-6: the constants', () => {
	it('the colour tokens, the all-models name, the unreadable line and the 12 hours of the pace', () => {
		// Issue #1052 で改めた(2026-12-15・仕様の変更に合わせる=由谷の依頼の原文が #1052 にある): 黄は棒だけの明るい黄のトークン。元は warning: '--color-warning'。
		expect(BAR_COLOR_TOKEN).toEqual({ accent: '--color-accent', warning: '--color-usage-warning', danger: '--color-danger' });
		expect(ALL_MODELS_LIMIT_NAME).toBe('Current week (all models)');
		expect(PLAN_LIMITS_UNREADABLE_MESSAGE).toBe('Plan limits could not be read.');
		expect(PACE_MIN_ELAPSED_MS).toBe(12 * HOUR);
	});
});

// ---------------------------------------------------------------------------
// リセットの文の読み・書き
// ---------------------------------------------------------------------------

describe('AC-104-9: parseCostResets reads /cost\'s reset text in the time zone given', () => {
	const now = Date.parse('2026-12-10T17:20:00+09:00');
	const dec11 = Date.parse('2026-12-11T00:00:00+09:00');

	it('`Dec 11 at 12am (Asia/Tokyo)` is midnight of Dec 11', () => {
		expect(parseCostResets('Dec 11 at 12am (Asia/Tokyo)', now, TOKYO)).toBe(dec11);
	});

	it('hours and minutes: 3:30pm, 12pm (noon), 12:05am, 9am', () => {
		expect(parseCostResets('Dec 11 at 3:30pm (Asia/Tokyo)', now, TOKYO)).toBe(dec11 + 15 * HOUR + 30 * MIN);
		expect(parseCostResets('Dec 11 at 12pm (Asia/Tokyo)', now, TOKYO)).toBe(dec11 + 12 * HOUR);
		expect(parseCostResets('Dec 11 at 12:05am (Asia/Tokyo)', now, TOKYO)).toBe(dec11 + 5 * MIN);
		expect(parseCostResets('Dec 11 at 9am (Asia/Tokyo)', now, TOKYO)).toBe(dec11 + 9 * HOUR);
	});

	it('without the zone in brackets it is read in the time zone given', () => {
		expect(parseCostResets('Dec 11 at 12am', now, TOKYO)).toBe(dec11);
		expect(parseCostResets('Dec 17 at 10am', Date.parse('2026-12-13T00:00:00-05:00'), NEW_YORK)).toBe(R);
	});

	it('the time zone given is used (New York): `Dec 17 at 10am (America/New_York)` is R', () => {
		expect(parseCostResets('Dec 17 at 10am (America/New_York)', NOW, NEW_YORK)).toBe(R);
	});

	it('the year is the one that puts it 0–8 days ahead (Jan 2 seen on Dec 30 is next year)', () => {
		const dec30 = Date.parse('2026-12-30T10:00:00+09:00');
		expect(parseCostResets('Jan 2 at 12am (Asia/Tokyo)', dec30, TOKYO)).toBe(Date.parse('2027-01-02T00:00:00+09:00'));
		expect(parseCostResets('Dec 31 at 11pm (Asia/Tokyo)', dec30, TOKYO)).toBe(Date.parse('2026-12-31T23:00:00+09:00'));
	});

	it('what it cannot read is null', () => {
		for (const text of ['', 'soon', 'in 3 days', 'Dec 32 at 12am (Asia/Tokyo)', 'Dec 11 at 13pm (Asia/Tokyo)', 'Foo 11 at 12am', 'Dec 11 at 12:60am', 'Dec 11']) {
			expect(parseCostResets(text, now, TOKYO), JSON.stringify(text)).toBeNull();
		}
	});
});

describe('AC-104-4: formatResetsAt writes a time as /cost does (the relay-only bar)', () => {
	it('midnight is 12am, the zone name in brackets', () => {
		expect(formatResetsAt(R, TOKYO)).toBe('Dec 18 at 12am (Asia/Tokyo)');
		expect(formatResetsAt(R, NEW_YORK)).toBe('Dec 17 at 10am (America/New_York)');
	});

	it('minutes only when not 0; noon is 12pm', () => {
		expect(formatResetsAt(S + 15 * HOUR + 30 * MIN, TOKYO)).toBe('Dec 11 at 3:30pm (Asia/Tokyo)');
		expect(formatResetsAt(S + 12 * HOUR, TOKYO)).toBe('Dec 11 at 12pm (Asia/Tokyo)');
		expect(formatResetsAt(S + 9 * HOUR + 5 * MIN, TOKYO)).toBe('Dec 11 at 9:05am (Asia/Tokyo)');
	});

	it('what it writes parseCostResets reads back', () => {
		for (const at of [R, S + 15 * HOUR + 30 * MIN, S + 12 * HOUR, S + 9 * HOUR + 5 * MIN]) {
			expect(parseCostResets(formatResetsAt(at, TOKYO), S - HOUR, TOKYO)).toBe(at);
		}
	});
});

// ---------------------------------------------------------------------------
// 週の経過・色・一文
// ---------------------------------------------------------------------------

describe('AC-104-9: weekProgress — where the "now" mark is and the day of the week', () => {
	it('62 hours into the week: day 3, 62/168 of the bar', () => {
		const p = weekProgress(R, NOW);
		expect(p.day).toBe(3);
		expect(p.fraction).toBeCloseTo(62 / 168, 6);
	});

	it('day 1 right after the start, day 3 at exactly 2 days, day 7 in the last hour', () => {
		expect(weekProgress(R, S + HOUR).day).toBe(1);
		expect(weekProgress(R, S + 2 * DAY).day).toBe(3);
		expect(weekProgress(R, S + 6 * DAY + 23 * HOUR).day).toBe(7);
		expect(weekProgress(R, S + 6 * DAY + 23 * HOUR).fraction).toBeCloseTo(167 / 168, 6);
	});

	it('kept inside the week: before the start = day 1 at 0, past the reset = day 7 at 1', () => {
		expect(weekProgress(R, S - HOUR)).toEqual({ fraction: 0, day: 1 });
		expect(weekProgress(R, R + HOUR)).toEqual({ fraction: 1, day: 7 });
	});
});

describe('AC-104-9: barColor — blue, yellow or red by the pace (the clock and the % swapped in)', () => {
	it('blue when the pace does not run out before the reset', () => {
		expect(barColor(30, R, NOW)).toBe('accent');
		expect(barColor(0, R, NOW)).toBe('accent');
		// 5.5 days in at 67%: 33% more takes 65 h, the reset is 36 h away
		expect(barColor(67, R, S + 132 * HOUR)).toBe('accent');
	});

	it('yellow when the pace runs out before the reset (72% after 62 h: about 24 h more)', () => {
		expect(barColor(72, R, NOW)).toBe('warning');
		expect(barColor(94.9, R, NOW)).toBe('warning');
	});

	it('red at 95% and above, used up included', () => {
		expect(barColor(95, R, NOW)).toBe('danger');
		expect(barColor(96, R, NOW)).toBe('danger');
		expect(barColor(100, R, NOW)).toBe('danger');
		expect(barColor(96, R, S + 167 * HOUR)).toBe('danger');
	});

	it('the first 12 hours are never yellow (too little to judge a pace); red still is', () => {
		expect(barColor(40, R, S + 6 * HOUR)).toBe('accent');
		expect(barColor(96, R, S + 6 * HOUR)).toBe('danger');
		// at exactly 12 h it is judged: 40% after 12 h runs out 18 h later, before the reset
		expect(barColor(40, R, S + 12 * HOUR)).toBe('warning');
	});

	it('a reset that could not be read: red at 95% and above, blue otherwise', () => {
		expect(barColor(80, null, NOW)).toBe('accent');
		expect(barColor(94, null, NOW)).toBe('accent');
		expect(barColor(95, null, NOW)).toBe('danger');
	});
});

describe('AC-104-9: paceSentence — only when the week runs out before the reset', () => {
	it('the case of the reference picture: "tomorrow afternoon, before Friday\'s reset"', () => {
		expect(sentenceFor(72)).toBe("At this pace you'll run out tomorrow afternoon, before Friday's reset.");
	});

	it('the part of the day: evening (17–21), night (21–5), morning (5–12) on a later day, today', () => {
		expect(sentenceFor(68)).toBe("At this pace you'll run out tomorrow evening, before Friday's reset.");
		expect(sentenceFor(66)).toBe("At this pace you'll run out tomorrow night, before Friday's reset.");
		expect(sentenceFor(59)).toBe("At this pace you'll run out on Tuesday morning, before Friday's reset.");
		expect(sentenceFor(96)).toBe("At this pace you'll run out today afternoon, before Friday's reset.");
	});

	it('a reset at midnight names that day (Friday 0:00 is Friday\'s reset, not Thursday night\'s)', () => {
		expect(sentenceFor(72)).toContain("before Friday's reset");
	});

	it('the day and the weekday are those of the time zone given (New York: tomorrow night, Thursday)', () => {
		expect(sentenceFor(72, NOW, NEW_YORK, 'Dec 17 at 10am (America/New_York)')).toBe(
			"At this pace you'll run out tomorrow night, before Thursday's reset."
		);
	});

	it('no sentence when blue, when used up, when red but the pace reaches 100% after the reset, in the first 12 hours', () => {
		expect(sentenceFor(30)).toBeNull();
		expect(sentenceFor(100)).toBeNull();
		// 1 hour before the reset at 96%: 4% more takes about 7 h
		expect(sentenceFor(96, S + 167 * HOUR)).toBeNull();
		expect(sentenceFor(40, S + 6 * HOUR)).toBeNull();
	});

	it('only the all-models bar counts (a model limit near its end makes no sentence)', () => {
		const bars = buildUsageBars({ seven_day: null, cost: cost([allModels(30), fable(96)]) }, NOW, TOKYO);
		expect(bars.map((b) => b.color)).toEqual(['accent', 'danger']);
		expect(paceSentence(bars, NOW, TOKYO)).toBeNull();
		expect(paceSentence([], NOW, TOKYO)).toBeNull();
	});

	it('no sentence when the reset could not be read', () => {
		expect(sentenceFor(72, NOW, TOKYO, 'soon')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 棒を組む
// ---------------------------------------------------------------------------

const pick = (b: UsageBar) => ({ name: b.name, allModels: b.allModels, usedText: b.usedText, resetsText: b.resetsText, nowText: b.nowText, color: b.color });

describe('AC-104-4 / AC-104-9: buildUsageBars — one bar per limit, in /cost\'s order', () => {
	it('/cost only: the all-models bar and the Fable bar, their words, the now mark and colours', () => {
		const bars = buildUsageBars({ seven_day: null, cost: cost([allModels(67), fable(18)]) }, NOW, TOKYO);
		expect(bars.map(pick)).toEqual([
			{ name: 'Current week (all models)', allModels: true, usedText: '67% used', resetsText: 'Resets Dec 18 at 12am (Asia/Tokyo)', nowText: 'Now: day 3 of 7', color: 'warning' },
			{ name: 'Current week (Fable)', allModels: false, usedText: '18% of Fable limit', resetsText: 'Resets Dec 18 at 12am (Asia/Tokyo)', nowText: 'Now: day 3 of 7', color: 'accent' },
		]);
		for (const bar of bars) {
			expect(bar.resetsAtMs).toBe(R);
			expect(bar.nowFraction).toBeCloseTo(62 / 168, 6);
		}
		expect(bars.map((b) => b.usedPercentage)).toEqual([67, 18]);
	});

	it('the relay only (no /cost yet): one all-models bar, its reset written from resets_at in the time zone given', () => {
		const limits: UsageLimits = { seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW - 1000 }, cost: cost([]) };
		expect(buildUsageBars(limits, NOW, TOKYO).map(pick)).toEqual([
			{ name: 'Current week (all models)', allModels: true, usedText: '12% used', resetsText: 'Resets Dec 18 at 12am (Asia/Tokyo)', nowText: 'Now: day 3 of 7', color: 'accent' },
		]);
		expect(buildUsageBars(limits, NOW, NEW_YORK)[0]!.resetsText).toBe('Resets Dec 17 at 10am (America/New_York)');
	});

	it('契約1 の 1a: the all-models bar is drawn from whichever came later — the relay', () => {
		const limits: UsageLimits = {
			seven_day: { used_percentage: 70, resets_at: R / 1000, received_at_ms: NOW - MIN },
			cost: cost([allModels(67), fable(18)], { fetched_at_ms: NOW - 5 * MIN }),
		};
		const bars = buildUsageBars(limits, NOW, TOKYO);
		expect(bars.map((b) => [b.name, b.usedText])).toEqual([
			['Current week (all models)', '70% used'],
			['Current week (Fable)', '18% of Fable limit'],
		]);
		expect(bars[0]!.usedPercentage).toBe(70);
		expect(bars[0]!.resetsText).toBe('Resets Dec 18 at 12am (Asia/Tokyo)');
	});

	it('契約1 の 1a: … or /cost, when it came later', () => {
		const limits: UsageLimits = {
			seven_day: { used_percentage: 70, resets_at: R / 1000, received_at_ms: NOW - 10 * MIN },
			cost: cost([allModels(67), fable(18)], { fetched_at_ms: NOW - MIN }),
		};
		expect(buildUsageBars(limits, NOW, TOKYO).map((b) => b.usedText)).toEqual(['67% used', '18% of Fable limit']);
	});

	it('a relay week without a percentage is not used', () => {
		const limits: UsageLimits = {
			seven_day: { used_percentage: null, resets_at: R / 1000, received_at_ms: NOW },
			cost: cost([allModels(67), fable(18)], { fetched_at_ms: NOW - 10 * MIN }),
		};
		expect(buildUsageBars(limits, NOW, TOKYO).map((b) => b.usedText)).toEqual(['67% used', '18% of Fable limit']);
		expect(buildUsageBars({ seven_day: { used_percentage: null, resets_at: null, received_at_ms: NOW }, cost: cost([]) }, NOW, TOKYO)).toEqual([]);
	});

	it('the model limits come from /cost only, in its order; three and more are all drawn', () => {
		const bars = buildUsageBars({ seven_day: null, cost: cost([allModels(67), fable(18), limit('Current week (Opus)', 96)]) }, NOW, TOKYO);
		expect(bars.map((b) => [b.usedText, b.color])).toEqual([
			['67% used', 'warning'],
			['18% of Fable limit', 'accent'],
			['96% of Opus limit', 'danger'],
		]);
	});

	it('a decimal percentage: the words are rounded, the width keeps the number', () => {
		const [bar] = buildUsageBars({ seven_day: null, cost: cost([allModels(33.3)]) }, NOW, TOKYO);
		expect(bar!.usedText).toBe('33% used');
		expect(bar!.usedPercentage).toBeCloseTo(33.3, 6);
	});

	it('a reset it cannot read: the words as they are (first letter capital), no now mark, the colour by % only', () => {
		const [bar] = buildUsageBars({ seven_day: null, cost: cost([allModels(80, 'soon')]) }, NOW, TOKYO);
		expect(bar!.resetsText).toBe('Resets soon');
		expect(bar!.resetsAtMs).toBeNull();
		expect(bar!.nowFraction).toBeNull();
		expect(bar!.nowText).toBeNull();
		expect(bar!.color).toBe('accent');
	});

	it('a failed run keeps the bars of the last good one', () => {
		const limits: UsageLimits = { seven_day: null, cost: cost([allModels(67), fable(18)], { fetched_at_ms: NOW - 12 * MIN, failure: { message: 'Could not read the plan limits. (exit code 1)', at_ms: NOW } }) };
		expect(buildUsageBars(limits, NOW, TOKYO).map((b) => b.usedText)).toEqual(['67% used', '18% of Fable limit']);
	});

	it('nothing to draw: no answer yet, nothing received, /cost unreadable without the relay', () => {
		expect(buildUsageBars(null, NOW, TOKYO)).toEqual([]);
		expect(buildUsageBars(undefined, NOW, TOKYO)).toEqual([]);
		expect(buildUsageBars({ seven_day: null, cost: cost([]) }, NOW, TOKYO)).toEqual([]);
		expect(buildUsageBars({ seven_day: null, cost: cost([], { full_text: 'Something else entirely', fetched_at_ms: NOW - MIN }) }, NOW, TOKYO)).toEqual([]);
	});

	it('契約1 の 6・7: no five-hour words and no Estimated in any bar', () => {
		const bars = buildUsageBars(
			{ seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW }, cost: cost([allModels(67), fable(18)]) },
			NOW,
			TOKYO
		);
		const words = JSON.stringify(bars);
		expect(words).not.toMatch(/5-hour|five|Estimated/i);
	});
});

// ---------------------------------------------------------------------------
// 帯の Updated と 1 行
// ---------------------------------------------------------------------------

describe('AC-104-6: limitsUpdatedLabel — when /cost was last read, and whether the last run failed', () => {
	it('Updated N ago; · failed after a failed run; nothing before the first good run', () => {
		expect(limitsUpdatedLabel(cost([allModels(67)], { fetched_at_ms: NOW - 3 * MIN }), NOW)).toBe('Updated 3 min ago');
		expect(limitsUpdatedLabel(cost([allModels(67)], { fetched_at_ms: NOW - 2 * HOUR }), NOW)).toBe('Updated 2 h ago');
		expect(
			limitsUpdatedLabel(cost([allModels(67)], { fetched_at_ms: NOW - 12 * MIN, failure: { message: 'x', at_ms: NOW } }), NOW)
		).toBe('Updated 12 min ago · failed');
		expect(limitsUpdatedLabel(cost([]), NOW)).toBeNull();
		expect(limitsUpdatedLabel(cost([], { failure: { message: 'x', at_ms: NOW } }), NOW)).toBeNull();
	});
});

describe('AC-104-6: limitsMessage — the one line of the band', () => {
	it('/cost answered without a limit line: Plan limits could not be read.', () => {
		expect(limitsMessage({ seven_day: null, cost: cost([], { full_text: 'Something else entirely', fetched_at_ms: NOW - MIN }) })).toBe(
			'Plan limits could not be read.'
		);
	});

	it('never read and the run failed: the failure line as Rust wrote it', () => {
		const message = 'Claude Code was not found. Searched PATH: /opt/homebrew/bin:/usr/bin';
		expect(limitsMessage({ seven_day: null, cost: cost([], { failure: { message, at_ms: NOW } }) })).toBe(message);
	});

	it('no line when there are bars (a later failure only marks them), before any answer, or before any run', () => {
		expect(limitsMessage({ seven_day: null, cost: cost([allModels(67)]) })).toBeNull();
		expect(
			limitsMessage({ seven_day: null, cost: cost([allModels(67)], { fetched_at_ms: NOW - 12 * MIN, failure: { message: 'x', at_ms: NOW } }) })
		).toBeNull();
		expect(limitsMessage(null)).toBeNull();
		expect(limitsMessage({ seven_day: null, cost: cost([]) })).toBeNull();
		expect(limitsMessage({ seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW }, cost: cost([]) })).toBeNull();
	});
});
