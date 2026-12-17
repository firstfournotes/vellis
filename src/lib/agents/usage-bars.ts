/**
 * The bars of the plan's weekly limits (requirements.md #104, addendum a: A1, A2, (m), (n)), drawn in the Agents
 * window's band and in the Usage window's Limits. Pure functions: the clock and the time zone come in as arguments.
 *
 * The sources are Rust's `usage_limits` answer: the relay's week (`seven_day`, with when it came) and the limit
 * lines of Claude Code's `/cost` (with when they were read). The all-models bar is drawn from whichever came later;
 * the model limits come from `/cost` only (contract 1, 1a).
 *
 * The formulas (the loop's decisions 4 and 5):
 * - the week starts at S = reset - 7 days; elapsed e = now - S; the now mark sits at e / 7 days (kept in 0..1) and the
 *   day is floor(e / 1 day) + 1 (kept in 1..7)
 * - red at 95% and above; yellow when e >= 12 hours and, going on at the same speed (u / e), 100% comes before the
 *   reset; blue otherwise. Without a reset that can be read: red at 95% and above, blue otherwise
 * - the pace sentence only for the all-models bar, yellow or red, not used up, when 100% comes before the reset
 */
import { formatAge, formatPercent } from './snapshot';

// ---------------------------------------------------------------------------
// Rust's answer (src-tauri/src/agents/cost.rs, UsageLimits as serde writes it)
// ---------------------------------------------------------------------------

/** The relay's week. `resets_at` is in Unix seconds. */
export interface RelayWeek {
	used_percentage: number | null;
	resets_at: number | null;
	received_at_ms: number;
}
/** One limit line of `/cost`. `resets` is the text after `resets `. */
export interface CostLimit {
	name: string;
	used_percentage: number;
	resets: string;
}
export interface CostFailureNote {
	message: string;
	at_ms: number;
}
export interface CostSnapshot {
	limits: CostLimit[];
	full_text: string | null;
	fetched_at_ms: number | null;
	failure: CostFailureNote | null;
	fetching: boolean;
}
export interface UsageLimits {
	seven_day: RelayWeek | null;
	cost: CostSnapshot;
}
/** Whether an answer has the shape of `usage_limits`' (anything else is ignored). */
export function isUsageLimits(value: unknown): value is UsageLimits {
	if (!value || typeof value !== 'object') return false;
	const cost = (value as Partial<UsageLimits>).cost;
	return !!cost && Array.isArray(cost.limits);
}
/** What asks Rust to run `/cost` (contract 3.2; Rust decides whether it is due). */
export type CostTrigger = 'agents_shown' | 'limits_shown' | 'refresh';

export type BarColor = 'accent' | 'warning' | 'danger';

/** The colour token of the used part (the rest of the track is a grey token). */
export const BAR_COLOR_TOKEN: Record<BarColor, string> = {
	accent: '--color-accent',
	warning: '--color-usage-warning',
	danger: '--color-danger'
};
export const ALL_MODELS_LIMIT_NAME = 'Current week (all models)';
/** Only `/cost`'s weekly limits become bars (contract 1.6: no five-hour or session bar). */
const WEEKLY_LIMIT_PREFIX = 'Current week';
/** `/cost` answered, but without a limit line (contract 3.5). */
export const PLAN_LIMITS_UNREADABLE_MESSAGE = 'Plan limits could not be read.';
/** Before this much of the week has passed, there is too little to judge a pace (never yellow). */
export const PACE_MIN_ELAPSED_MS = 12 * 3_600_000;

export interface UsageBar {
	/** The first line (`Current week (all models)`, `Current week (Fable)`). */
	name: string;
	allModels: boolean;
	/** 0..100: the width of the used part. */
	usedPercentage: number;
	/** `67% used` (all models), `18% of Fable limit` (a model). */
	usedText: string;
	/** `Resets Dec 18 at 12am (Asia/Tokyo)`; empty when the reset is not known at all. */
	resetsText: string;
	resetsAtMs: number | null;
	/** Where the now mark is (0..1); null without a reset that can be read. */
	nowFraction: number | null;
	/** `Now: day 3 of 7`; null without a reset that can be read. */
	nowText: string | null;
	color: BarColor;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------------------
// Time zones (Intl only)
// ---------------------------------------------------------------------------

interface ZonedParts {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	weekday: string;
}

const zonedFormats = new Map<string, Intl.DateTimeFormat>();

function zonedFormat(timeZone: string): Intl.DateTimeFormat {
	let format = zonedFormats.get(timeZone);
	if (!format) {
		format = new Intl.DateTimeFormat('en-US', {
			timeZone,
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			weekday: 'long',
			hourCycle: 'h23'
		});
		zonedFormats.set(timeZone, format);
	}
	return format;
}

function zonedParts(ms: number, timeZone: string): ZonedParts {
	const parts: Record<string, string> = {};
	for (const part of zonedFormat(timeZone).formatToParts(new Date(ms))) parts[part.type] = part.value;
	return {
		year: Number(parts.year),
		month: Number(parts.month),
		day: Number(parts.day),
		hour: Number(parts.hour) % 24,
		minute: Number(parts.minute),
		weekday: parts.weekday ?? ''
	};
}

/** The zone's offset from UTC at `ms` (ms). */
function zoneOffsetMs(ms: number, timeZone: string): number {
	const p = zonedParts(ms, timeZone);
	const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
	return asUtc - Math.floor(ms / MINUTE_MS) * MINUTE_MS;
}

/** A wall-clock time of the zone as an instant (ms). */
function zonedToMs(year: number, monthIndex: number, day: number, hour: number, minute: number, timeZone: string): number {
	const wall = Date.UTC(year, monthIndex, day, hour, minute);
	let at = wall - zoneOffsetMs(wall, timeZone);
	const again = wall - zoneOffsetMs(at, timeZone);
	if (again !== at) at = again;
	return at;
}

/** The calendar days between two instants, counted in the zone. */
function calendarDaysApart(fromMs: number, toMs: number, timeZone: string): number {
	const a = zonedParts(fromMs, timeZone);
	const b = zonedParts(toMs, timeZone);
	return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
}

// ---------------------------------------------------------------------------
// The reset: read /cost's words, write the relay's time
// ---------------------------------------------------------------------------

const RESETS_PATTERN = /^([A-Z][a-z]{2}) (\d{1,2}) at (\d{1,2})(?::(\d{2}))?(am|pm)(?:\s+\([^()]*\))?$/;
/** The same reset words without the date (`11pm (Asia/Tokyo)`, `3:30pm`): `/cost` writes them for a reset today or tomorrow. */
const RESETS_TIME_ONLY_PATTERN = /^(\d{1,2})(?::(\d{2}))?(am|pm)(?:\s+\([^()]*\))?$/;

/** `11`, `30`, `pm` as the hour of the day (0-23) and the minute; null when out of range (hour 1-12, minute 0-59). */
function clockTime(hour12Text: string, minuteText: string | undefined, meridiem: string): { hour: number; minute: number } | null {
	const hour12 = Number(hour12Text);
	const minute = minuteText === undefined ? 0 : Number(minuteText);
	if (hour12 < 1 || hour12 > 12 || minute > 59) return null;
	return { hour: (hour12 % 12) + (meridiem === 'pm' ? 12 : 0), minute };
}

/**
 * `/cost`'s reset words (`Dec 11 at 12am (Asia/Tokyo)`, `Dec 11 at 3:30pm`) as an instant, read in `timeZone`. The
 * year is the one that puts it 0-8 days ahead of `nowMs`. A time without a date (`11pm (Asia/Tokyo)`) is today at
 * that time in `timeZone`, or tomorrow once that has passed. The zone name in brackets is not used. null when it
 * cannot be read.
 */
export function parseCostResets(text: string, nowMs: number, timeZone: string): number | null {
	const trimmed = text.trim();
	const timeOnly = RESETS_TIME_ONLY_PATTERN.exec(trimmed);
	if (timeOnly) {
		const time = clockTime(timeOnly[1]!, timeOnly[2], timeOnly[3]!);
		if (!time) return null;
		const today = zonedParts(nowMs, timeZone);
		const at = zonedToMs(today.year, today.month - 1, today.day, time.hour, time.minute, timeZone);
		// Date.UTC (inside zonedToMs) carries day + 1 over the end of a month and of a year.
		return at > nowMs ? at : zonedToMs(today.year, today.month - 1, today.day + 1, time.hour, time.minute, timeZone);
	}
	const m = RESETS_PATTERN.exec(trimmed);
	if (!m) return null;
	const monthIndex = MONTHS.indexOf(m[1]!);
	const day = Number(m[2]);
	const time = clockTime(m[3]!, m[4], m[5]!);
	if (monthIndex < 0 || day < 1 || day > 31 || !time) return null;
	const { hour, minute } = time;
	const thisYear = zonedParts(nowMs, timeZone).year;
	let best: number | null = null;
	let bestDistance = Infinity;
	for (const year of [thisYear - 1, thisYear, thisYear + 1]) {
		// A day the month does not have (Feb 30) is not a date.
		if (new Date(Date.UTC(year, monthIndex, day)).getUTCDate() !== day) continue;
		const at = zonedToMs(year, monthIndex, day, hour, minute, timeZone);
		const ahead = at - nowMs;
		const distance = ahead < 0 ? -ahead : ahead > 8 * DAY_MS ? ahead - 8 * DAY_MS : 0;
		if (distance < bestDistance) {
			best = at;
			bestDistance = distance;
		}
	}
	return best;
}

/** An instant written as `/cost` writes a reset: `Dec 18 at 12am (Asia/Tokyo)` (without `Resets `). */
export function formatResetsAt(resetsAtMs: number, timeZone: string): string {
	const p = zonedParts(resetsAtMs, timeZone);
	const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
	const minute = p.minute === 0 ? '' : `:${String(p.minute).padStart(2, '0')}`;
	return `${MONTHS[p.month - 1]} ${p.day} at ${hour12}${minute}${p.hour < 12 ? 'am' : 'pm'} (${timeZone})`;
}

// ---------------------------------------------------------------------------
// The week, the colour, the sentence
// ---------------------------------------------------------------------------

/** How much of the week that ends at `resetsAtMs` has passed (ms; negative before it starts). */
function elapsedMs(resetsAtMs: number, nowMs: number): number {
	return nowMs - (resetsAtMs - WEEK_MS);
}

/** Where the now mark is (0..1) and which day of the week it is (1..7). */
export function weekProgress(resetsAtMs: number, nowMs: number): { fraction: number; day: number } {
	const elapsed = elapsedMs(resetsAtMs, nowMs);
	const fraction = Math.min(1, Math.max(0, elapsed / WEEK_MS));
	const day = Math.min(7, Math.max(1, Math.floor(elapsed / DAY_MS) + 1));
	return { fraction, day };
}

/** When 100% is reached at the speed so far; null when there is no speed to judge. */
function runOutAtMs(usedPercentage: number, resetsAtMs: number, nowMs: number): number | null {
	const elapsed = elapsedMs(resetsAtMs, nowMs);
	if (elapsed <= 0 || usedPercentage <= 0) return null;
	return nowMs + ((100 - usedPercentage) * elapsed) / usedPercentage;
}

/** Blue, yellow or red by the pace (decision 5). */
export function barColor(usedPercentage: number, resetsAtMs: number | null, nowMs: number): BarColor {
	if (usedPercentage >= 95) return 'danger';
	if (resetsAtMs === null) return 'accent';
	if (elapsedMs(resetsAtMs, nowMs) < PACE_MIN_ELAPSED_MS) return 'accent';
	const runOut = runOutAtMs(usedPercentage, resetsAtMs, nowMs);
	return runOut !== null && runOut < resetsAtMs ? 'warning' : 'accent';
}

function partOfDay(hour: number): string {
	if (hour >= 5 && hour < 12) return 'morning';
	if (hour >= 12 && hour < 17) return 'afternoon';
	if (hour >= 17 && hour < 21) return 'evening';
	return 'night';
}

/**
 * A2: `At this pace you'll run out tomorrow afternoon, before Friday's reset.` — only for the all-models bar when it
 * is yellow or red, not used up, and the pace reaches 100% before the reset. null otherwise.
 */
export function paceSentence(bars: readonly UsageBar[], nowMs: number, timeZone: string): string | null {
	const bar = bars.find((b) => b.allModels);
	if (!bar || bar.resetsAtMs === null || bar.color === 'accent' || bar.usedPercentage >= 100) return null;
	const runOut = runOutAtMs(bar.usedPercentage, bar.resetsAtMs, nowMs);
	if (runOut === null || runOut >= bar.resetsAtMs) return null;
	const apart = calendarDaysApart(nowMs, runOut, timeZone);
	const at = zonedParts(runOut, timeZone);
	const day = apart <= 0 ? 'today' : apart === 1 ? 'tomorrow' : `on ${at.weekday}`;
	const resetDay = zonedParts(bar.resetsAtMs, timeZone).weekday;
	return `At this pace you'll run out ${day} ${partOfDay(at.hour)}, before ${resetDay}'s reset.`;
}

// ---------------------------------------------------------------------------
// The bars
// ---------------------------------------------------------------------------

function usedWords(name: string, usedPercentage: number): string {
	const percent = formatPercent(usedPercentage);
	if (name === ALL_MODELS_LIMIT_NAME) return `${percent} used`;
	const model = /\(([^()]+)\)\s*$/.exec(name)?.[1]?.trim();
	return model ? `${percent} of ${model} limit` : `${percent} used`;
}

function makeBar(name: string, usedPercentage: number, resetsText: string, resetsAtMs: number | null, nowMs: number): UsageBar {
	const used = Math.min(100, Math.max(0, usedPercentage));
	const progress = resetsAtMs === null ? null : weekProgress(resetsAtMs, nowMs);
	return {
		name,
		allModels: name === ALL_MODELS_LIMIT_NAME,
		usedPercentage: used,
		usedText: usedWords(name, used),
		resetsText,
		resetsAtMs,
		nowFraction: progress ? progress.fraction : null,
		nowText: progress ? `Now: day ${progress.day} of 7` : null,
		color: barColor(used, resetsAtMs, nowMs)
	};
}

function relayBar(week: RelayWeek, nowMs: number, timeZone: string): UsageBar {
	const resetsAtMs = week.resets_at === null ? null : week.resets_at * 1000;
	const resetsText = resetsAtMs === null ? '' : `Resets ${formatResetsAt(resetsAtMs, timeZone)}`;
	return makeBar(ALL_MODELS_LIMIT_NAME, week.used_percentage ?? 0, resetsText, resetsAtMs, nowMs);
}

function costBar(limit: CostLimit, nowMs: number, timeZone: string): UsageBar {
	const resets = limit.resets.trim();
	const resetsText = resets ? `Resets ${resets}` : '';
	return makeBar(limit.name, limit.used_percentage, resetsText, parseCostResets(resets, nowMs, timeZone), nowMs);
}

/** `/cost`'s weekly limits, in its order (`Current session` and other non-weekly lines are left out). */
function weeklyLimits(cost: CostSnapshot): CostLimit[] {
	return Array.isArray(cost.limits) ? cost.limits.filter((l) => l.name.startsWith(WEEKLY_LIMIT_PREFIX)) : [];
}

/** The relay's week when it can be drawn: a number, and its reset (when known) still to come. A week whose reset has
 * come (`resets_at * 1000 <= now`) is the week before, so it is not used. */
function currentRelayWeek(week: RelayWeek | null | undefined, nowMs: number): RelayWeek | null {
	if (!week || typeof week.used_percentage !== 'number' || !Number.isFinite(week.used_percentage)) return null;
	if (week.resets_at !== null && week.resets_at * 1000 <= nowMs) return null;
	return week;
}

/**
 * One bar per weekly limit, in `/cost`'s order (contract 1). The all-models bar is the relay's week when it came later
 * than `/cost` (or `/cost` has none) and its reset is still to come; a failed run keeps the bars of the last good one
 * (Rust keeps its limits).
 */
export function buildUsageBars(limits: UsageLimits | null | undefined, nowMs: number, timeZone: string): UsageBar[] {
	if (!limits || !limits.cost) return [];
	const costLimits = weeklyLimits(limits.cost);
	const relay = currentRelayWeek(limits.seven_day, nowMs);
	const costAll = costLimits.some((l) => l.name === ALL_MODELS_LIMIT_NAME);
	const fetchedAt = limits.cost.fetched_at_ms;
	const relayWins = relay !== null && (!costAll || fetchedAt === null || relay.received_at_ms > fetchedAt);

	const bars = costLimits.map((limit) =>
		limit.name === ALL_MODELS_LIMIT_NAME && relayWins ? relayBar(relay!, nowMs, timeZone) : costBar(limit, nowMs, timeZone)
	);
	if (relayWins && !costAll) bars.unshift(relayBar(relay!, nowMs, timeZone));
	return bars;
}

/** When `/cost` was last read (`Updated 3 min ago`), marked when the last run failed. null before the first good run. */
export function limitsUpdatedLabel(cost: CostSnapshot, nowMs: number): string | null {
	if (cost.fetched_at_ms === null) return null;
	const label = `Updated ${formatAge(cost.fetched_at_ms, nowMs)} ago`;
	return cost.failure ? `${label} · failed` : label;
}

/**
 * The one line of the band: `/cost` answered without a weekly limit line (contract 3.5), or it was never read and the run
 * failed (Rust's words, contract 3.6). null otherwise (a later failure only marks the bars).
 */
export function limitsMessage(limits: UsageLimits | null | undefined): string | null {
	if (!limits || !limits.cost) return null;
	const cost = limits.cost;
	if (weeklyLimits(cost).length > 0) return null;
	if (cost.fetched_at_ms !== null && cost.full_text !== null) return PLAN_LIMITS_UNREADABLE_MESSAGE;
	return cost.failure ? cost.failure.message : null;
}

/** What both windows draw of the limits: the bars, the pace sentence, the one line, `Updated … ago`, and whether
 * Refresh waits (`waiting` = the page waits for an answer; or Rust is running `/cost`). */
export interface LimitsView {
	bars: UsageBar[];
	pace: string | null;
	message: string | null;
	updated: string | null;
	busy: boolean;
}

export function limitsView(limits: UsageLimits | null | undefined, waiting: boolean, nowMs: number, timeZone: string): LimitsView {
	const bars = buildUsageBars(limits, nowMs, timeZone);
	return {
		bars,
		pace: paceSentence(bars, nowMs, timeZone),
		message: limitsMessage(limits),
		updated: limits?.cost ? limitsUpdatedLabel(limits.cost, nowMs) : null,
		busy: waiting || !!limits?.cost?.fetching
	};
}

/** `/cost`'s whole text as it is shown: control characters other than tab and newline are dropped (contract 2.3). */
export function costTextForDisplay(text: string): string {
	return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');
}
