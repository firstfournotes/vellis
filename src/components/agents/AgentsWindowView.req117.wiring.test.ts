/**
 * 要件117 の受け入れテスト — Agents の窓の使用量の帯を 1 行にまとめる(部品 `AgentsWindowView.svelte` の帯。component プロジェクト・JSDOM)。
 * docs/requirements/req-117.md 契約1〜10・AC-117-1〜6・9 の部品の分。幅・高さ・折り返し(AC-117-7)は実機の
 * tests/e2e/specs/req104-usage-gate.e2e.ts の H・N。Usage の窓(AC-117-8)は要件104 の今のテストがそのまま見る。
 * 帯の部品の置き場と色の走査(契約11・13)は src/lib/agents/usage-band.req117.acceptance.test.ts。
 *
 * ## 実装への約束(test-writer 2026-12-20 が決めた形。implementer はこれに従う)
 * 部品の props は変えない(要件104 の `limits`・`onOpenUsage`・`onRefreshLimits`・`limitsFetching`・`timeZone`・`nowMs`)。
 * 帯の中身は新しい部品(`src/components/agents/` の下。名前は implementer が決める)で描き、`UsageBarList` は使わない。
 * 棒の中身は今の `limitsView`(`$lib/agents/usage-bars`)の答えから作る(計算は変えない)。
 * DOM(`[data-testid="usage-band"]` の中。左から右へ、この順に並ぶ):
 * - `usage-bars` — 押せる所(要件104 と同じ。`<button type="button">` か role=button・tabindex 0。組を全部と、1 行の知らせ
 *   `usage-limits-message` を含む)。`aria-expanded` を持たない
 * - `usage-pair` — 枠ごとの組(`/cost` の順)。`data-bar-name` = 枠の名前の全文。`title` = `<名前の全文> · <Resets …> · <Now: day N of 7>`
 *   (無いものは省く)。中に:
 *   - `usage-pair-name` — 短い名前(全モデル= `All`・`Current week (Fable)` → `Fable`・括弧が無ければ名前のまま)
 *   - `usage-pair-track` — 棒(残り)。その中に `usage-pair-fill`(使った分。`style` の `width: <u>%` と
 *     `background-color: var(--color-accent | --color-usage-warning | --color-danger)` = `BAR_COLOR_TOKEN`)と
 *     `usage-pair-now`(今の印。`style` の `left: <f×100>%`。リセットが読めなければ描かない)
 *   - `usage-pair-percent` — `67%`(数字と % だけ)
 *   - `usage-pair-warn` — `⚠`(見込みの一文が出る条件のとき、全モデルの組だけ。`usage-pair-percent` の外で、その後ろ)。
 *     `title` = 見込みの一文。`style` の `color: var(--color-warning)`
 * - `usage-limits-updated` — 経過の短い文字(`now`・`Nm`・`Nh`・`Nd`)。`title` = `Updated … ago`(失敗のときは ` · failed` 付き)。
 *   失敗のときは `style` の `color: var(--color-danger)`。`/cost` を一度も取れていなければ描かない
 * - `usage-refresh` — `<button type="button">` の `↻`。`aria-label="Refresh"`。取っている間は `disabled`。`usage-bars` の外
 * 帯から無くなるもの: `usage-pace`・`usage-bar`(UsageBarList の棒)・`used`・`limit`・`Resets`・`Now: day` の文字
 * 棒の幅(契約1。2026-12-20 足した): 名前の列と % の列(⚠ の場所を含む)の幅を、インラインの `style` で全部の組に同じ値で渡す
 * (組かその上の要素の CSS 変数・grid の列、または名前・% の要素〔かそれを含み棒を含まない要素〕の width 系・flex 系。名前は実装が決める)。
 *
 * ## 赤の源
 * 今の帯は UsageBarList(`usage-bar`)を描き、`usage-pair`・↻・経過の短い文字を持たないので赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - 色は要素の `style`(インライン)で見る(jsdom は部品の `<style>` を当てない。要件104 の棒の色の見方と同じ)。⚠ と失敗の経過の文字も同じ。
 *   実機の computed style は E2E(req104-usage-gate の B)で見る
 * - 「↻ のほかの帯のどこを押しても」(契約9)は、帯の見える部品(組・名前・棒・%・⚠・経過の文字・1 行の知らせ)を 1 つずつ押して見る。
 *   帯の余白を押したときは、jsdom では位置が無いので見ない
 * - ⚠ は % の要素の外に置く約束にした(% の文字を `67%` のままに確かめるため。モックでは % の中にあった)
 * - 経過の境目: 1 分未満 `now`・60 分未満 `Nm`・24 時間未満 `Nh`・それ以上 `Nd`(切り捨て。`formatAge` と同じ切り方)
 * - 2026-12-20 契約1「全部の棒が同じ幅」の部品の分: jsdom では幅を測れないので、列の幅に効くインラインの指定が全部の組で同じで、
 *   名前の列と % の列の両方に指定があることを見る(特定の変数名・grid か flex かに縛らない)。棒の幅と今の印の x は実機の E2E が測る
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, RootGroup } from '$lib/agents/snapshot';
import type { CostLimit, CostSnapshot, UsageLimits } from '$lib/agents/usage-bars';

const SEC = 1000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = 'Asia/Tokyo';
/** R: 2026-12-18(金)0:00 JST。今: その週の 62 時間目(day 3)。要件104 の帯のテストと同じ時計。 */
const R = Date.parse('2026-12-18T00:00:00+09:00');
const NOW = R - 7 * DAY + 62 * HOUR;
const R_TEXT = 'Dec 18 at 12am (Asia/Tokyo)';
const PACE = "At this pace you'll run out tomorrow evening, before Friday's reset.";
const FULL_TEXT = [
	'You are currently using your subscription to power your Claude Code usage',
	'',
	`Current week (all models): 67% used · resets ${R_TEXT}`,
	`Current week (Fable): 18% used · resets ${R_TEXT}`,
].join('\n');

function row(key: string): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: '~/work/beta',
		session_id: null,
		pid: 4101,
		started_at_ms: NOW - 900_000,
		changed_at_ms: NOW - 180_000,
		msg: null,
		children: [],
		active_children: 0,
		usage: null,
		root: { path: '/Users/me/work/beta', display_path: '~/work/beta' },
	} as AgentRow;
}

function snapshot(): AgentsSnapshot {
	const rows = [row('pid:4101')];
	const group: RootGroup = { path: '/Users/me/work/beta', display_path: '~/work/beta', name: 'beta', parent_hint: null, waiting: 0, rows };
	const mac: MachineGroup = { name: 'This Mac', places: [{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows }], roots: [group] };
	return {
		machines: [mac],
		waiting_count: 0,
		usage: {
			connected: true,
			five_hour: { used_percentage: 37.5, resets_at: NOW / 1000 + 2 * 3600 },
			seven_day: { used_percentage: 12, resets_at: R / 1000 },
			by_session: {},
		},
		failure: null,
		stale: false,
		updated_at_ms: NOW - 3_000,
		generated_at_ms: NOW,
	};
}

const lim = (name: string, used: number, resets = R_TEXT): CostLimit => ({ name, used_percentage: used, resets });
function costOf(limits: CostLimit[], over: Partial<CostSnapshot> = {}): CostSnapshot {
	return { limits, full_text: limits.length ? FULL_TEXT : null, fetched_at_ms: limits.length ? NOW - 3 * MIN : null, failure: null, fetching: false, ...over };
}
const twoBars = (over: Partial<CostSnapshot> = {}): UsageLimits => ({
	seven_day: null,
	cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18)], over),
});

function renderView(over: Record<string, unknown> = {}) {
	const onOpenUsage = vi.fn();
	const onRefreshLimits = vi.fn();
	const utils = render(AgentsWindowView, {
		props: {
			snapshot: snapshot(),
			alwaysOnTop: false,
			nowMs: NOW,
			timeZone: TZ,
			onToggleAlwaysOnTop: vi.fn(),
			onFocusSession: vi.fn(),
			onMarkRead: vi.fn(),
			limits: twoBars(),
			onOpenUsage,
			onRefreshLimits,
			...over,
		} as never,
	});
	return { ...utils, onOpenUsage, onRefreshLimits };
}

const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const band = () => screen.getByTestId('usage-band');
const pairs = () => Array.from(band().querySelectorAll('[data-testid="usage-pair"]')) as HTMLElement[];
const part = (el: Element, id: string) => el.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const inBand = (id: string) => band().querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const styleOf = (el: HTMLElement | null, prop: 'color' | 'backgroundColor') => (el?.style[prop] ?? '').replace(/\s+/g, '');

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-117-1 — 組(名前・棒・%)が /cost の順に並ぶ
// ---------------------------------------------------------------------------

describe('AC-117-1: one pair (name, bar, %) per limit, in /cost\'s order', () => {
	it('All and Fable, 67% and 18%, each pair with its name, track and %; the full name in data-bar-name', () => {
		renderView();
		const all = pairs();
		expect(all).toHaveLength(2);
		expect(all.map((p) => p.getAttribute('data-bar-name'))).toEqual(['Current week (all models)', 'Current week (Fable)']);
		expect(all.map((p) => text(part(p, 'usage-pair-name')))).toEqual(['All', 'Fable']);
		expect(all.map((p) => text(part(p, 'usage-pair-percent')))).toEqual(['67%', '18%']);
		for (const p of all) {
			const name = part(p, 'usage-pair-name')!;
			const track = part(p, 'usage-pair-track');
			const percent = part(p, 'usage-pair-percent')!;
			expect(track, 'the pair has its bar').not.toBeNull();
			expect(follows(name, track!), 'the name, then the bar').toBe(true);
			expect(follows(track!, percent), 'the bar, then the %').toBe(true);
		}
		expect(follows(all[0]!, all[1]!), 'All before Fable').toBe(true);
	});

	it('the band has no used / limit words, no full names, and no bar of UsageBarList', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18), lim('Current week (Opus)', 96)]) } });
		expect(pairs()).toHaveLength(3);
		const words = band().textContent ?? '';
		expect(words).not.toMatch(/used/i);
		expect(words).not.toMatch(/limit/i);
		expect(words).not.toContain('Current week');
		expect(band().querySelector('[data-testid="usage-bar"]'), 'the band does not draw UsageBarList').toBeNull();
		expect(band().querySelector('[data-testid="usage-bar-used"]')).toBeNull();
	});

	it('the short names: the bracket of a model limit; a name without brackets as it is; the relay\'s week is All', () => {
		renderView({
			limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 10), lim('Current week (Opus)', 20), lim('Current week', 30)]) },
		});
		expect(pairs().map((p) => text(part(p, 'usage-pair-name')))).toEqual(['All', 'Opus', 'Current week']);
		expect(pairs().map((p) => p.getAttribute('data-bar-name'))).toEqual(['Current week (all models)', 'Current week (Opus)', 'Current week']);
		cleanup();
		renderView({ limits: { seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW - 1000 }, cost: costOf([]) } });
		expect(pairs().map((p) => text(part(p, 'usage-pair-name')))).toEqual(['All']);
		expect(pairs().map((p) => text(part(p, 'usage-pair-percent')))).toEqual(['12%']);
	});

	it('the % is the rounded number and % only (66.6 → 67%, 0 → 0%, 100 → 100%)', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 66.6), lim('Current week (Fable)', 0), lim('Current week (Opus)', 100)]) } });
		expect(pairs().map((p) => text(part(p, 'usage-pair-percent')))).toEqual(['67%', '0%', '100%']);
	});

	it('all the pairs are inside the pressable part (usage-bars)', () => {
		renderView();
		const pressable = screen.getByTestId('usage-bars');
		expect(band().contains(pressable)).toBe(true);
		expect(pairs()).toHaveLength(2);
		for (const p of pairs()) expect(pressable.contains(p)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-117-2 — 棒の使った分・色・今の印は要件104 と同じ
// ---------------------------------------------------------------------------

describe('AC-117-2: the used part, its colour token and the now mark are those of req 104', () => {
	it('the used part is the % of the track, on the track', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18), lim('Current week (Opus)', 96)]) } });
		expect(pairs()).toHaveLength(3);
		pairs().forEach((p, i) => {
			const track = part(p, 'usage-pair-track');
			const fill = part(p, 'usage-pair-fill');
			expect(track).not.toBeNull();
			expect(fill).not.toBeNull();
			expect(track!.contains(fill!), 'the used part lies on the track').toBe(true);
			expect(fill!.style.width).toMatch(/%$/);
			expect(parseFloat(fill!.style.width)).toBeCloseTo([67, 18, 96][i]!, 3);
		});
	});

	it('the colour of the used part — yellow, blue, red — as the token of BAR_COLOR_TOKEN in its style', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18), lim('Current week (Opus)', 96)]) } });
		expect(pairs().map((p) => styleOf(part(p, 'usage-pair-fill'), 'backgroundColor'))).toEqual([
			'var(--color-usage-warning)',
			'var(--color-accent)',
			'var(--color-danger)',
		]);
	});

	it('the now mark on the track at the week\'s elapsed part; none when the reset cannot be read', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 40, 'soon')]) } });
		expect(pairs()).toHaveLength(2);
		const [all, fable] = pairs();
		const mark = part(all!, 'usage-pair-now');
		expect(mark, 'the now mark').not.toBeNull();
		expect(part(all!, 'usage-pair-track')!.contains(mark!)).toBe(true);
		expect(mark!.style.left).toMatch(/%$/);
		expect(parseFloat(mark!.style.left)).toBeCloseTo((62 / 168) * 100, 1);
		expect(part(fable!, 'usage-pair-now'), 'no mark without a reset that can be read').toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約1 — 全部の棒が同じ幅(名前の列と % の列の幅が全部の組で同じ)
// ---------------------------------------------------------------------------

/**
 * 契約1「全部の棒が同じ幅になり、今の印の位置がそろう」の部品の分(test-writer 2026-12-20。code-review の指摘を受けて足した)。
 * jsdom は部品の `<style>` を当てず幅も測れないので、組の幅に効くインラインの指定(`style`)が全部の組で同じかを見る。実機の棒の幅と
 * 今の印の x は E2E(req104-usage-gate の B・N・H の judgeBarsEven)。
 * 約束は実装の作りに縛られない形にした: 見る指定は、組(`usage-pair`)とその上の `usage-bars` までの要素、組の中の要素
 * (使った分・今の印・⚠ は棒ごとに違うので除く)のインラインの style のうち、列の幅に効くもの(CSS 変数 `--*`・width 系・flex 系・grid 系)。
 * - 名前の列に効く指定: 組かその上の要素の CSS 変数か grid の列の指定、または `usage-pair-name`(かそれを含み棒を含まない要素)の指定
 * - % の列に効く指定: 組かその上の要素の CSS 変数か grid の列の指定、または `usage-pair-percent`(かそれを含み棒を含まない要素)の指定
 * - 全部の組で、見る指定の全体が同じ値(名前の長さ・% の桁・⚠ の有無が違っても)
 */
const COLUMN_PROP = /^(--.+|width|min-width|max-width|inline-size|min-inline-size|max-inline-size|flex|flex-basis|flex-grow|flex-shrink|grid-template-columns|grid-template|grid-column|grid-column-start|grid-column-end|grid-area)$/;
const PAIR_LEVEL_PROP = /^(--.+|grid-template-columns|grid-template)$/;
const PER_BAR_PARTS = new Set(['usage-pair-fill', 'usage-pair-now', 'usage-pair-warn']);

function columnDecls(el: HTMLElement): string[] {
	return Array.from(el.style)
		.filter((prop) => COLUMN_PROP.test(prop))
		.map((prop) => `${prop}: ${el.style.getPropertyValue(prop).replace(/\s+/g, ' ').trim()}`);
}

function columnSpec(pair: HTMLElement): { all: string[]; nameColumn: boolean; percentColumn: boolean } {
	const all: string[] = [];
	let pairLevel = false;
	const pressable = band().querySelector('[data-testid="usage-bars"]');
	for (let el: HTMLElement | null = pair; el; el = el.parentElement) {
		const decls = columnDecls(el);
		const label = el === pair ? 'pair' : (el.getAttribute('data-testid') ?? el.className ?? el.tagName);
		for (const d of decls) all.push(`${label} | ${d}`);
		if (decls.some((d) => PAIR_LEVEL_PROP.test(d.split(':')[0]!))) pairLevel = true;
		if (el === pressable) break;
	}
	const name = part(pair, 'usage-pair-name');
	const percent = part(pair, 'usage-pair-percent');
	const track = part(pair, 'usage-pair-track');
	let nameColumn = pairLevel;
	let percentColumn = pairLevel;
	const walk = (el: HTMLElement, path: string) => {
		const id = el.getAttribute('data-testid');
		if (id && PER_BAR_PARTS.has(id)) return;
		const label = `${path}/${id ?? el.className ?? el.tagName}`;
		const decls = columnDecls(el);
		for (const d of decls) all.push(`${label} | ${d}`);
		const holdsTrack = track !== null && el.contains(track);
		if (decls.length > 0 && !holdsTrack) {
			if (name && el.contains(name)) nameColumn = true;
			if (percent && el.contains(percent)) percentColumn = true;
		}
		Array.from(el.children).forEach((child) => walk(child as HTMLElement, label));
	};
	Array.from(pair.children).forEach((child) => walk(child as HTMLElement, 'pair'));
	return { all: all.sort(), nameColumn, percentColumn };
}

describe('契約1: every bar is as wide — the name column and the % column are given the same width in every pair', () => {
	const cases: Array<[string, Record<string, unknown>, number]> = [
		['All and Fable, the ⚠ on All only', {}, 2],
		[
			'four names of different lengths, 0% to 100%, the ⚠ on All only',
			{
				limits: {
					seven_day: null,
					cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 0), lim('Current week (Opus)', 100), lim('Current week', 5)]),
				},
			},
			4,
		],
		['no ⚠ (all models blue), a red model', { limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 30), lim('Current week (Fable)', 96)]) } }, 2],
	];
	for (const [label, over, count] of cases) {
		it(`${label}: the same width given to the name and % columns of every pair`, () => {
			renderView(over);
			const all = pairs();
			expect(all).toHaveLength(count);
			const specs = all.map((p) => columnSpec(p));
			specs.forEach((s, i) => {
				expect(s.nameColumn, `${text(part(all[i]!, 'usage-pair-name'))}: the name column's width is given in an inline style (${JSON.stringify(s.all)})`).toBe(true);
				expect(s.percentColumn, `${text(part(all[i]!, 'usage-pair-name'))}: the % column's width (with the ⚠'s place) is given in an inline style (${JSON.stringify(s.all)})`).toBe(true);
			});
			for (const s of specs.slice(1)) expect(s.all, 'every pair is given the same column widths').toEqual(specs[0]!.all);
		});
	}
});

// ---------------------------------------------------------------------------
// AC-117-3 — 組の title
// ---------------------------------------------------------------------------

describe('AC-117-3: the title of a pair is "<full name> · Resets … · Now: day N of 7"', () => {
	it('both parts when the reset is read', () => {
		renderView();
		expect(pairs().map((p) => p.getAttribute('title'))).toEqual([
			`Current week (all models) · Resets ${R_TEXT} · Now: day 3 of 7`,
			`Current week (Fable) · Resets ${R_TEXT} · Now: day 3 of 7`,
		]);
	});

	it('a reset that cannot be read: the Resets words as they are, no Now', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 40, 'soon')]) } });
		expect(pairs().map((p) => p.getAttribute('title'))).toEqual(['Current week (all models) · Resets soon']);
	});

	it('no reset words at all: the full name only', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 40, '')]) } });
		expect(pairs().map((p) => p.getAttribute('title'))).toEqual(['Current week (all models)']);
	});

	it('the relay\'s week: the reset written from its time', () => {
		renderView({ limits: { seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW - 1000 }, cost: costOf([]) } });
		expect(pairs().map((p) => p.getAttribute('title'))).toEqual([`Current week (all models) · Resets ${R_TEXT} · Now: day 3 of 7`]);
	});

	it('the Resets and Now words are not written in the band', () => {
		renderView();
		const words = band().textContent ?? '';
		expect(words).not.toContain('Resets');
		expect(words).not.toContain('Now: day');
		expect(band().querySelector('[data-testid="usage-bar-resets"], [data-testid="usage-bar-now-text"]')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-117-4 — ⚠
// ---------------------------------------------------------------------------

describe('AC-117-4: ⚠ on the all-models pair when the week runs out before the reset', () => {
	it('⚠ beside the % of All, --color-warning, the sentence in its title; none on Fable; no usage-pace line', () => {
		renderView();
		expect(pairs()).toHaveLength(2);
		const [all, fable] = pairs();
		const warn = part(all!, 'usage-pair-warn');
		expect(warn, 'the ⚠ of the all-models pair').not.toBeNull();
		expect(text(warn)).toBe('⚠');
		expect(warn!.getAttribute('title')).toBe(PACE);
		expect(styleOf(warn, 'color')).toBe('var(--color-warning)');
		const percent = part(all!, 'usage-pair-percent')!;
		expect(percent.contains(warn!), 'the ⚠ is beside the %, not in its words').toBe(false);
		expect(follows(percent, warn!), 'the %, then the ⚠').toBe(true);
		expect(text(percent)).toBe('67%');
		expect(part(fable!, 'usage-pair-warn')).toBeNull();
		expect(band().querySelectorAll('[data-testid="usage-pair-warn"]')).toHaveLength(1);
		expect(screen.queryByTestId('usage-pace')).toBeNull();
		expect(band().textContent).not.toContain('At this pace');
	});

	it('the ⚠ is on the all-models pair even when it is not the first one', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (Fable)', 18), lim('Current week (all models)', 67)]) } });
		expect(pairs()).toHaveLength(2);
		const [fable, all] = pairs();
		expect(fable!.getAttribute('data-bar-name')).toBe('Current week (Fable)');
		expect(part(fable!, 'usage-pair-warn')).toBeNull();
		expect(part(all!, 'usage-pair-warn')?.getAttribute('title')).toBe(PACE);
	});

	it('no ⚠ when there is no sentence: all models blue (even with a red model), or used up', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 30), lim('Current week (Fable)', 96)]) } });
		expect(pairs()).toHaveLength(2);
		expect(band().querySelector('[data-testid="usage-pair-warn"]')).toBeNull();
		expect(band().textContent).not.toContain('⚠');
		expect(screen.queryByTestId('usage-pace')).toBeNull();
		cleanup();
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 100), lim('Current week (Fable)', 18)]) } });
		expect(band().querySelector('[data-testid="usage-pair-warn"]')).toBeNull();
		expect(band().textContent).not.toContain('⚠');
	});

	it('no ⚠ and no usage-pace before the first answer', () => {
		renderView({ limits: null });
		expect(pairs()).toHaveLength(0);
		expect(screen.queryByTestId('usage-pace')).toBeNull();
		expect(band().querySelector('[data-testid="usage-pair-warn"]')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-117-5 — 右端の経過の短い文字と ↻
// ---------------------------------------------------------------------------

describe('AC-117-5: the short age and ↻ at the right end', () => {
	it('3m and ↻ after the last pair, in that order; the title says Updated 3 min ago', () => {
		renderView();
		const updated = inBand('usage-limits-updated');
		const refresh = inBand('usage-refresh');
		expect(updated, 'the age is in the band').not.toBeNull();
		expect(refresh, '↻ is in the band').not.toBeNull();
		expect(text(updated)).toBe('3m');
		expect(updated!.getAttribute('title')).toBe('Updated 3 min ago');
		expect(styleOf(updated, 'color')).not.toContain('--color-danger');
		expect(refresh!.tagName).toBe('BUTTON');
		expect(refresh!.getAttribute('type')).toBe('button');
		expect(text(refresh)).toBe('↻');
		expect(refresh!.getAttribute('aria-label')).toBe('Refresh');
		const last = pairs().at(-1)!;
		expect(follows(last, updated!), 'the age comes after the pairs').toBe(true);
		expect(follows(updated!, refresh!), '↻ is the last').toBe(true);
		expect(band().textContent).not.toContain('Updated');
		expect(band().textContent).not.toContain('Refresh');
	});

	// 時計(nowMs)を差し替えて、境目の前後を見る。title は今の `Updated … ago`(formatAge の書き方)。
	const ages: Array<[string, number, string, string]> = [
		['just read', 0, 'now', 'Updated 0 s ago'],
		['59.999 s', 59_999, 'now', 'Updated 59 s ago'],
		['1 min', MIN, '1m', 'Updated 1 min ago'],
		['3 min', 3 * MIN, '3m', 'Updated 3 min ago'],
		['59 min 59.999 s', HOUR - 1, '59m', 'Updated 59 min ago'],
		['1 h', HOUR, '1h', 'Updated 1 h ago'],
		['2 h 30 min', 2 * HOUR + 30 * MIN, '2h', 'Updated 2 h ago'],
		['23 h 59 min 59.999 s', DAY - 1, '23h', 'Updated 23 h ago'],
		['1 d', DAY, '1d', 'Updated 1 d ago'],
		['3 d 5 h', 3 * DAY + 5 * HOUR, '3d', 'Updated 3 d ago'],
	];
	for (const [label, age, short, title] of ages) {
		it(`read ${label} ago: ${short} (title "${title}")`, () => {
			const clock = NOW + 30 * SEC;
			renderView({ nowMs: clock, limits: twoBars({ fetched_at_ms: clock - age }) });
			const updated = inBand('usage-limits-updated');
			expect(text(updated)).toBe(short);
			expect(updated?.getAttribute('title')).toBe(title);
		});
	}

	it('a later failure: 12m in --color-danger, the title Updated 12 min ago · failed; the bars stay', () => {
		renderView({
			limits: twoBars({ fetched_at_ms: NOW - 12 * MIN, failure: { message: 'Could not read the plan limits. (exit code 1)', at_ms: NOW - MIN } }),
		});
		expect(pairs()).toHaveLength(2);
		const updated = inBand('usage-limits-updated');
		expect(text(updated)).toBe('12m');
		expect(updated!.getAttribute('title')).toBe('Updated 12 min ago · failed');
		expect(styleOf(updated, 'color')).toBe('var(--color-danger)');
		expect(band().textContent).not.toContain('failed');
	});

	it('never read: no age, ↻ alone (the relay\'s week only; and a failed first run)', () => {
		renderView({ limits: { seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW - 1000 }, cost: costOf([]) } });
		expect(pairs()).toHaveLength(1);
		expect(inBand('usage-limits-updated')).toBeNull();
		expect(text(inBand('usage-refresh'))).toBe('↻');
		cleanup();
		renderView({ limits: { seven_day: null, cost: costOf([], { failure: { message: 'Claude Code was not found.', at_ms: NOW } }) } });
		expect(inBand('usage-limits-updated')).toBeNull();
		expect(text(inBand('usage-refresh'))).toBe('↻');
		cleanup();
		renderView({ limits: null });
		expect(inBand('usage-limits-updated')).toBeNull();
		expect(inBand('usage-refresh')?.getAttribute('aria-label')).toBe('Refresh');
	});
});

// ---------------------------------------------------------------------------
// AC-117-6 — ↻ と押したとき
// ---------------------------------------------------------------------------

describe('AC-117-6: ↻ asks for /cost again; anywhere else in the band opens the Usage window', () => {
	it('↻ triggers refresh and opens nothing; it is outside the pressable part', async () => {
		const { onOpenUsage, onRefreshLimits } = renderView();
		const refresh = screen.getByRole('button', { name: 'Refresh' });
		expect(refresh.getAttribute('data-testid')).toBe('usage-refresh');
		expect(text(refresh)).toBe('↻');
		expect(screen.getByTestId('usage-bars').contains(refresh)).toBe(false);
		expect((refresh as HTMLButtonElement).disabled).toBe(false);
		await fireEvent.click(refresh);
		expect(onRefreshLimits).toHaveBeenCalledTimes(1);
		expect(onOpenUsage).not.toHaveBeenCalled();
	});

	it('↻ is grey (disabled) while /cost is being read — Rust says so, or the page waits', async () => {
		const { onRefreshLimits } = renderView({ limits: twoBars({ fetching: true }) });
		const refresh = screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement;
		expect(text(refresh)).toBe('↻');
		expect(refresh.disabled).toBe(true);
		await fireEvent.click(refresh);
		expect(onRefreshLimits).not.toHaveBeenCalled();
		cleanup();
		renderView({ limitsFetching: true });
		const waiting = screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement;
		expect(text(waiting)).toBe('↻');
		expect(waiting.disabled).toBe(true);
	});

	it('a press on the name, the bar, the %, the ⚠, the pair or the age opens the Usage window (never a refresh)', async () => {
		const { onOpenUsage, onRefreshLimits } = renderView();
		expect(pairs()).toHaveLength(2);
		const [all, fable] = pairs();
		const targets: Array<[string, HTMLElement | null]> = [
			['the name', part(all!, 'usage-pair-name')],
			['the bar', part(all!, 'usage-pair-track')],
			['the used part', part(fable!, 'usage-pair-fill')],
			['the %', part(fable!, 'usage-pair-percent')],
			['the ⚠', part(all!, 'usage-pair-warn')],
			['the pair', fable!],
			['the age', inBand('usage-limits-updated')],
		];
		let presses = 0;
		for (const [what, el] of targets) {
			expect(el, `${what} is drawn`).not.toBeNull();
			await fireEvent.click(el!);
			presses += 1;
			expect(onOpenUsage, `a press on ${what} opens the Usage window`).toHaveBeenCalledTimes(presses);
		}
		expect(onRefreshLimits).not.toHaveBeenCalled();
	});

	it('the keyboard: the pressable part is a button, or role=button with tabindex 0 that Enter and Space press', async () => {
		const { onOpenUsage } = renderView();
		const pressable = screen.getByTestId('usage-bars');
		expect(pressable.hasAttribute('aria-expanded')).toBe(false);
		expect(pairs()).toHaveLength(2);
		for (const p of pairs()) expect(pressable.contains(p)).toBe(true);
		if (pressable.tagName === 'BUTTON') {
			expect(pressable.getAttribute('type')).toBe('button');
			expect((pressable as HTMLButtonElement).disabled).toBe(false);
			return;
		}
		expect(pressable.getAttribute('role')).toBe('button');
		expect(pressable.getAttribute('tabindex')).toBe('0');
		await fireEvent.keyDown(pressable, { key: 'Enter' });
		expect(onOpenUsage).toHaveBeenCalledTimes(1);
		await fireEvent.keyDown(pressable, { key: ' ' });
		expect(onOpenUsage).toHaveBeenCalledTimes(2);
	});
});

// ---------------------------------------------------------------------------
// 契約10 — 1 行の知らせ
// ---------------------------------------------------------------------------

describe('契約10: the one line instead of the bars keeps ↻ in the band', () => {
	it('Plan limits could not be read.: pressing it opens the Usage window; ↻ beside it', async () => {
		const { onOpenUsage } = renderView({ limits: { seven_day: null, cost: costOf([], { full_text: 'Something else entirely', fetched_at_ms: NOW - MIN }) } });
		expect(pairs()).toHaveLength(0);
		const line = screen.getByTestId('usage-limits-message');
		expect(text(line)).toBe('Plan limits could not be read.');
		expect(screen.getByTestId('usage-bars').contains(line)).toBe(true);
		expect(text(inBand('usage-refresh'))).toBe('↻');
		expect(follows(line, inBand('usage-refresh')!), '↻ at the right end of the same band').toBe(true);
		expect(text(inBand('usage-limits-updated'))).toBe('1m');
		await fireEvent.click(line);
		expect(onOpenUsage).toHaveBeenCalledTimes(1);
	});

	it('never read and the run failed: Rust\'s words, ↻ beside them', () => {
		const message = 'Claude Code was not found. Searched PATH: /opt/homebrew/bin:/usr/bin';
		renderView({ limits: { seven_day: null, cost: costOf([], { failure: { message, at_ms: NOW } }) } });
		expect(text(screen.getByTestId('usage-limits-message'))).toBe(message);
		expect(text(inBand('usage-refresh'))).toBe('↻');
		expect(inBand('usage-refresh')?.getAttribute('aria-label')).toBe('Refresh');
	});
});

// ---------------------------------------------------------------------------
// AC-117-9 — 帯に出さないもの
// ---------------------------------------------------------------------------

describe('AC-117-9: no five-hour limit, no Estimated total, no relay note in the band', () => {
	it('the band of pairs has none of them, even when the relay sent five_hour', () => {
		renderView();
		expect(pairs()).toHaveLength(2);
		expect(band().textContent).not.toMatch(/5-hour|Estimated|status line relay|Connect…/);
		expect(screen.queryByTestId('usage-five-hour')).toBeNull();
		expect(screen.queryByTestId('usage-seven-day')).toBeNull();
		expect(screen.queryByTestId('usage-cost')).toBeNull();
		expect(band().querySelector('[data-testid="usage-relay-note"], [data-testid="connect-usage"]')).toBeNull();
	});
});
