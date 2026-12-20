/**
 * 要件104 ステージ1 周回2 の受け入れテスト — 部品 `AgentsWindowView.svelte` の帯(component プロジェクト・JSDOM)。
 * docs/requirements/req-104.md 契約1(1a・2・4・5・6・7)・契約3 の 5・6・契約4 の 2・追補a の A1〜A3・(m)(n)。
 * AC-104-4(色は AC-104-9 で置き換え)・AC-104-6・AC-104-7・AC-104-9・AC-104-10 の部品の分。棒を組む純関数は
 * src/lib/agents/usage-bars.req104.acceptance.test.ts、ページの配線(いつ `usage_limits` を呼ぶか)は ./AgentsWindowPage.req104.wiring.test.ts。
 *
 * ## 実装への約束(test-writer 2026-12-13 周回2 が決めた形。implementer はこれに従う)
 * 部品の props に足すもの(どれも省略できる。今の props は変えない):
 * - `limits?: UsageLimits | null` — `usage_limits` の答え(`$lib/agents/usage-bars` の型)。無ければ棒を出さない
 * - `onOpenUsage?: () => void` — 帯の棒(読めないときは 1 行)を押した・Enter・Space
 * - `onRefreshLimits?: () => void` — 帯の `Refresh`
 * - `limitsFetching?: boolean` — ページが `usage_limits` の答えを待っている(`limits.cost.fetching` と同じく Refresh を灰色にする)
 * - `timeZone?: string` — 既定 `Intl.DateTimeFormat().resolvedOptions().timeZone`(テストは 'Asia/Tokyo' を渡す)
 * DOM(`[data-testid="usage-band"]` の中):
 * - `usage-pace` — ペースの一文(出すときだけ。棒より前)
 * - `usage-bars` — 押せる所(棒を全部含む。読めない・失敗の 1 行 `usage-limits-message` もこの中)。`<button type="button">` か、
 *   `role="button"` と `tabindex="0"` を持ち Enter・Space で押せる要素。`aria-expanded` を持たない(広げる動きは無い)
 * - `usage-bar`(棒ごと。`data-bar-name` = 枠の名前)の中に `usage-bar-name`・`usage-bar-used`・`usage-bar-track`(残り)・`usage-bar-fill`
 *   (使った分。`style` の `width: <u>%` と `background-color: var(--color-accent | --color-usage-warning | --color-danger)`。黄は Issue #1052 で改めた。元は --color-warning)・`usage-bar-now`(今の印。
 *   `style` の `left: <f×100>%`)・`usage-bar-now-text`(`Now: day N of 7`)・`usage-bar-resets`(`Resets …`)。リセットが読めなければ印と day は描かない
 * - `usage-limits-updated`(`Updated 3 min ago`・`Updated 12 min ago · failed`)・`usage-refresh`(`Refresh`。取っている間は `disabled`。`usage-bars` の外)
 * 中継の案内(帯の外。一覧= `agents-machine` の全部より後ろ): `usage-relay-note`(`Per-session cost and context need the status line relay.`)と
 * その中の `connect-usage`(`Connect…`)→ 今までの例 `usage-relay-example` と `copy-usage-example`。中継から受けている(`usage.connected`)ときは描かない
 * 帯から消えるもの: `usage-five-hour`・`usage-seven-day`・`usage-cost`・`5-hour`・`Estimated`・`Usage is not connected.`
 *
 * ## 赤の源
 * `$lib/agents/usage-bars` が無いので import で赤(未実装)。今の部品は棒も新しい props も持たない。
 *
 * ## 判断の記録(test-writer 2026-12-13 周回2)
 * - 色は使った分の要素の `style` の `background-color` で見る(jsdom は部品の `<style>` を当てない。要件114・#986 の色の見方と同じ)
 * - 押せる所は棒の全体を 1 つにまとめた(1 本ごとに押しても行き先は同じ Usage の窓)。Refresh はその外(Refresh で Usage の窓を開かない)
 * - Enter・Space は、`<button>` なら環境が押したことにする(jsdom ではキーで click が起きないので、button であることを見る)。
 *   button でない要素にするなら、keydown の Enter・Space で押したことになるのを見る
 * - 読めない(`Plan limits could not be read.`)ときも押せば Usage の窓(全文は Limits にある。元の契約3 の 5 の「押せば全文」の置き換え)
 *
 * ## 要件117 で改めた(2026-12-20・test-writer。区分=仕様の変更に合わせる変更。根拠= docs/requirements/req-117.md 契約1〜10・「テストの変更」の表)
 * 帯は 1 行の組(名前・棒・%)に変わった。帯の DOM の約束は ./AgentsWindowView.req117.wiring.test.ts の冒頭(`usage-pair` …)。
 * 上の DOM の約束のうち `usage-pace`・`usage-bar*`(帯の中)・`Refresh` の文字・`Updated 3 min ago` の文字は、Agents の窓の帯については
 * 要件117 のもので置き換える(Usage の窓の `Limits` の `usage-bar*` は今のまま)。期待を変えたのは表の行の分だけで、ほかは見る要素の名前を
 * 帯の新しい部品に移しただけ(期待を変えない整理)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';

import AgentsWindowView from './AgentsWindowView.svelte';
import type { AgentRow, AgentsSnapshot, MachineGroup, RootGroup } from '$lib/agents/snapshot';
import type { CostLimit, CostSnapshot, UsageLimits } from '$lib/agents/usage-bars';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = 'Asia/Tokyo';
/** R: 2026-12-18(金)0:00 JST。今: その週の 62 時間目(2026-12-13 14:00 JST = day 3)。 */
const R = Date.parse('2026-12-18T00:00:00+09:00');
const NOW = R - 7 * DAY + 62 * HOUR;
const R_TEXT = 'Dec 18 at 12am (Asia/Tokyo)';
const FULL_TEXT = [
	'You are currently using your subscription to power your Claude Code usage',
	'',
	`Current week (all models): 67% used · resets ${R_TEXT}`,
	`Current week (Fable): 18% used · resets ${R_TEXT}`,
	'',
	"What's contributing to your usage?",
	'Approximate · sessions on this machine only · shares overlap',
].join('\n');

function row(key: string, sessionId: string | null): AgentRow {
	return {
		key,
		kind: 'claude',
		origin: { place: 'tmux', tty: 'ttys003' },
		status: { kind: 'idle' },
		display: { symbol: '○', label: 'Idle', detail: null },
		name: key,
		cwd: '~/work/beta',
		session_id: sessionId,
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

function snapshot(connected: boolean): AgentsSnapshot {
	const rows = [row('pid:4101', 'sid-b'), row('pid:4102', 'sid-c')];
	const group: RootGroup = { path: '/Users/me/work/beta', display_path: '~/work/beta', name: 'beta', parent_hint: null, waiting: 0, rows };
	const mac: MachineGroup = { name: 'This Mac', places: [{ kind: { kind: 'tmux' }, title: 'tmux', waiting: 0, rows }], roots: [group] };
	return {
		machines: [mac],
		waiting_count: 0,
		usage: connected
			? {
					connected: true,
					five_hour: { used_percentage: 37.5, resets_at: NOW / 1000 + 2 * 3600 },
					seven_day: { used_percentage: 12, resets_at: R / 1000 },
					by_session: { 'sid-b': { model: 'Opus 5.5', context_used_percentage: 50, cost_usd: 1.0, received_at_ms: NOW - 1000 } },
				}
			: { connected: false, five_hour: null, seven_day: null, by_session: {} },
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
const twoBars = (): UsageLimits => ({ seven_day: null, cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18)]) });

function renderView(over: Record<string, unknown> = {}) {
	const onOpenUsage = vi.fn();
	const onRefreshLimits = vi.fn();
	const utils = render(AgentsWindowView, {
		props: {
			snapshot: snapshot(true),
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
// 要件117 で改めた(期待を変えない整理): 帯の 1 本 = 組 `usage-pair`(前は UsageBarList の `usage-bar`)。
const bars = () => Array.from(band().querySelectorAll('[data-testid="usage-pair"]'));
const part = (bar: Element, id: string) => bar.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-104-4 / AC-104-9 — 棒
// ---------------------------------------------------------------------------

describe('AC-104-4 / AC-104-9: the band shows one bar per limit', () => {
	// 要件117 で改めた(仕様の変更に合わせる。AC-117-1・3): 前は帯に名前の全文・`67% used`・`Resets …` の文字。今は `All`・`Fable`・`67%`、全文と Resets は組の title。
	it('the names, the % words, the resets, in /cost\'s order, all inside the pressable bars', () => {
		renderView();
		const all = bars();
		expect(all.map((b) => b.getAttribute('data-bar-name'))).toEqual(['Current week (all models)', 'Current week (Fable)']);
		expect(all.map((b) => text(part(b, 'usage-pair-name')))).toEqual(['All', 'Fable']);
		expect(all.map((b) => text(part(b, 'usage-pair-percent')))).toEqual(['67%', '18%']);
		expect(all.map((b) => b.getAttribute('title'))).toEqual([
			'Current week (all models) · Resets Dec 18 at 12am (Asia/Tokyo) · Now: day 3 of 7',
			'Current week (Fable) · Resets Dec 18 at 12am (Asia/Tokyo) · Now: day 3 of 7',
		]);
		expect(band().textContent, 'the full names, Resets and the % words live in the titles only').not.toMatch(/Current week|Resets|used|limit/);
		const pressable = screen.getByTestId('usage-bars');
		expect(band().contains(pressable)).toBe(true);
		for (const b of all) expect(pressable.contains(b)).toBe(true);
	});

	it('the width of the used part is the %, the rest is the track', () => {
		renderView();
		const [first, second] = bars();
		for (const [bar, used] of [
			[first!, 67],
			[second!, 18],
		] as const) {
			const track = part(bar, 'usage-pair-track');
			const fill = part(bar, 'usage-pair-fill');
			expect(track, 'the track (the rest) is drawn').not.toBeNull();
			expect(fill).not.toBeNull();
			expect(track!.contains(fill!), 'the used part lies on the track').toBe(true);
			expect(fill!.style.width).toMatch(/%$/);
			expect(parseFloat(fill!.style.width)).toBeCloseTo(used, 3);
		}
	});

	// 要件117 で改めた(仕様の変更に合わせる。AC-117-2・3): 印の位置は同じ。前は印の下に `Now: day 3 of 7` の文字。今は組の title の末尾。
	it('AC-104-9: the now mark at the week\'s elapsed part and "Now: day N of 7" under it', () => {
		renderView();
		expect(bars(), 'the bars of the default limits').toHaveLength(2);
		for (const bar of bars()) {
			const mark = part(bar, 'usage-pair-now');
			expect(mark, 'the now mark').not.toBeNull();
			expect(part(bar, 'usage-pair-track')!.contains(mark!), 'the mark lies on the track').toBe(true);
			expect(mark!.style.left).toMatch(/%$/);
			expect(parseFloat(mark!.style.left)).toBeCloseTo((62 / 168) * 100, 1);
			expect(bar.getAttribute('title')).toMatch(/ · Now: day 3 of 7$/);
		}
		expect(band().textContent, 'no "Now: day" words in the band').not.toContain('Now: day');
	});

	it('AC-104-9: the colour of the used part — blue, yellow, red — as a token in its style', () => {
		renderView({
			limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18), lim('Current week (Opus)', 96)]) },
		});
		const colors = bars().map((b) => part(b, 'usage-pair-fill')!.style.backgroundColor.replace(/\s+/g, ''));
		// Issue #1052 で改めた(2026-12-15・仕様の変更に合わせる): 黄の棒は var(--color-usage-warning)。元は var(--color-warning)。
		expect(colors).toEqual(['var(--color-usage-warning)', 'var(--color-accent)', 'var(--color-danger)']);
		// the colour is never the only sign: the % words are there
		// 要件117 で改めた(仕様の変更に合わせる。AC-117-2): 前は `NN% used`・`NN% of <model> limit`。今は `NN%` だけ。
		expect(bars().map((b) => text(part(b, 'usage-pair-percent')))).toEqual(['67%', '18%', '96%']);
	});

	// 要件117 で改めた(仕様の変更に合わせる。AC-117-4): 前は `usage-pace` の行に一文。今は `usage-pace` は無く、全モデルの組に ⚠ と、その title に一文。
	it('AC-104-9: the pace sentence above the bars when the week runs out before the reset; none when blue', () => {
		renderView();
		expect(screen.queryByTestId('usage-pace'), 'no sentence line above the bars').toBeNull();
		expect(bars()).toHaveLength(2);
		const [all, fable] = bars();
		const warn = part(all!, 'usage-pair-warn');
		expect(warn, 'the ⚠ of the all-models pair').not.toBeNull();
		expect(text(warn)).toBe('⚠');
		expect(warn!.getAttribute('title')).toBe("At this pace you'll run out tomorrow evening, before Friday's reset.");
		expect(part(fable!, 'usage-pair-warn')).toBeNull();
		expect(band().textContent).not.toContain('At this pace');
		cleanup();
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 30), lim('Current week (Fable)', 96)]) } });
		expect(screen.queryByTestId('usage-pace')).toBeNull();
		expect(band().querySelector('[data-testid="usage-pair-warn"]')).toBeNull();
	});

	// 要件117 で改めた(仕様の変更に合わせる。AC-117-3): 前は帯の `usage-bar-resets` の文字。今は同じ中身を組の title で見る。
	it('a reset that cannot be read: no now mark, no day, the words as they are', () => {
		renderView({ limits: { seven_day: null, cost: costOf([lim('Current week (all models)', 40, 'soon')]) } });
		expect(bars()).toHaveLength(1);
		const [bar] = bars();
		expect(bar!.getAttribute('title')).toBe('Current week (all models) · Resets soon');
		expect(part(bar!, 'usage-pair-now')).toBeNull();
		expect(band().textContent).not.toContain('Now: day');
	});

	it('契約1 の 1a: the relay only (no /cost yet) gives one all-models bar', () => {
		renderView({ limits: { seven_day: { used_percentage: 12, resets_at: R / 1000, received_at_ms: NOW - 1000 }, cost: costOf([]) } });
		// 要件117 で改めた(仕様の変更に合わせる。AC-117-1・3): 前は帯の `usage-bar-name`・`usage-bar-used`・`usage-bar-resets` の文字。今は短い名前と title。
		expect(bars()).toHaveLength(1);
		const [bar] = bars();
		expect(bar!.getAttribute('data-bar-name')).toBe('Current week (all models)');
		expect(text(part(bar!, 'usage-pair-name'))).toBe('All');
		expect(text(part(bar!, 'usage-pair-percent'))).toBe('12%');
		expect(bar!.getAttribute('title')).toBe('Current week (all models) · Resets Dec 18 at 12am (Asia/Tokyo) · Now: day 3 of 7');
		expect(screen.queryByTestId('usage-limits-updated'), 'no /cost run yet: nothing to date').toBeNull();
	});

	it('契約1 の 1a: the relay came later than /cost — its week is the all-models bar; Fable stays from /cost', () => {
		renderView({
			limits: {
				seven_day: { used_percentage: 70, resets_at: R / 1000, received_at_ms: NOW - MIN },
				cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18)], { fetched_at_ms: NOW - 5 * MIN }),
			},
		});
		// 要件117 で改めた(仕様の変更に合わせる。AC-117-1): 前は `70% used`・`18% of Fable limit`。今は `NN%` だけ(どの元の数かの期待は同じ)。
		expect(bars().map((b) => text(part(b, 'usage-pair-percent')))).toEqual(['70%', '18%']);
	});

	it('no answer yet: no bar and no line', () => {
		renderView({ limits: null });
		expect(bars()).toHaveLength(0);
		expect(screen.queryByTestId('usage-limits-message')).toBeNull();
		expect(screen.queryByTestId('usage-pace')).toBeNull();
	});

	it('契約1 の 6・7 (#987): no five-hour limit and no Estimated total in the band, even when the relay sent five_hour; the rows keep their numbers', () => {
		renderView();
		expect(screen.queryByTestId('usage-five-hour')).toBeNull();
		expect(screen.queryByTestId('usage-seven-day')).toBeNull();
		expect(screen.queryByTestId('usage-cost')).toBeNull();
		expect(band().textContent).not.toMatch(/5-hour|Estimated/);
		// AC-104-7: the per-row numbers of the relay are as before
		expect(text(screen.getByTestId('agent-usage-pid:4101'))).toContain('Opus 5.5');
		expect(text(screen.getByTestId('agent-usage-pid:4101'))).toContain('$1.00');
		expect(screen.queryByTestId('agent-usage-pid:4102')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-104-10 — 押す
// ---------------------------------------------------------------------------

describe('AC-104-10: pressing the bars opens the Usage window; nothing expands in the Agents window', () => {
	it('a click calls onOpenUsage each time; the full text never appears here', async () => {
		const { onOpenUsage, onRefreshLimits } = renderView();
		const pressable = screen.getByTestId('usage-bars');
		await fireEvent.click(pressable);
		expect(onOpenUsage).toHaveBeenCalledTimes(1);
		await fireEvent.click(bars()[1]!);
		expect(onOpenUsage, 'a press on a bar is a press of the bars').toHaveBeenCalledTimes(2);
		expect(onRefreshLimits).not.toHaveBeenCalled();
		expect(pressable.hasAttribute('aria-expanded'), 'nothing to expand').toBe(false);
		const view = screen.getByTestId('agents-window-view');
		expect(view.textContent).not.toContain("What's contributing to your usage?");
		expect(view.textContent).not.toContain('You are currently using your subscription');
		expect(band().querySelector('pre')).toBeNull();
	});

	it('reached by the keyboard: a button, or role=button with tabindex 0 that Enter and Space press', async () => {
		const { onOpenUsage } = renderView();
		const pressable = screen.getByTestId('usage-bars');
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

	// 要件117 で改めた(仕様の変更に合わせる。AC-117-5・6): 前は `Refresh` の文字のボタンと `Updated 3 min ago` の文字。
	// 今は ↻(`aria-label="Refresh"`)と、経過の短い文字 `3m`(title が `Updated 3 min ago`)。
	it('Refresh is outside the bars: it asks for /cost again and opens nothing; Updated says when /cost was read', async () => {
		const { onOpenUsage, onRefreshLimits } = renderView();
		const refresh = screen.getByTestId('usage-refresh');
		expect(refresh.tagName).toBe('BUTTON');
		expect(text(refresh)).toBe('↻');
		expect(refresh.getAttribute('aria-label')).toBe('Refresh');
		expect(band().contains(refresh)).toBe(true);
		expect(screen.getByTestId('usage-bars').contains(refresh)).toBe(false);
		expect((refresh as HTMLButtonElement).disabled).toBe(false);
		await fireEvent.click(refresh);
		expect(onRefreshLimits).toHaveBeenCalledTimes(1);
		expect(onOpenUsage).not.toHaveBeenCalled();
		const updated = screen.getByTestId('usage-limits-updated');
		expect(text(updated)).toBe('3m');
		expect(updated.getAttribute('title')).toBe('Updated 3 min ago');
	});

	it('契約1 の 5: Refresh is grey while /cost is being read (Rust says so, or the page is waiting)', () => {
		renderView({ limits: { ...twoBars(), cost: { ...twoBars().cost, fetching: true } } });
		expect((screen.getByTestId('usage-refresh') as HTMLButtonElement).disabled).toBe(true);
		cleanup();
		renderView({ limitsFetching: true });
		expect((screen.getByTestId('usage-refresh') as HTMLButtonElement).disabled).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-104-6 — 読めない・失敗
// ---------------------------------------------------------------------------

describe('AC-104-6: when /cost cannot be read or fails', () => {
	it('a later failure keeps the bars and marks them: Updated 12 min ago · failed', () => {
		renderView({
			limits: {
				seven_day: null,
				cost: costOf([lim('Current week (all models)', 67), lim('Current week (Fable)', 18)], {
					fetched_at_ms: NOW - 12 * MIN,
					failure: { message: 'Could not read the plan limits. (exit code 1)', at_ms: NOW - MIN },
				}),
			},
		});
		expect(bars()).toHaveLength(2);
		// 要件117 で改めた(仕様の変更に合わせる。AC-117-5): 前は `Updated 12 min ago · failed` の文字。今は `12m` が --color-danger、title が前の文。
		const updated = screen.getByTestId('usage-limits-updated');
		expect(text(updated)).toBe('12m');
		expect(updated.getAttribute('title')).toBe('Updated 12 min ago · failed');
		expect(updated.style.color.replace(/\s+/g, '')).toBe('var(--color-danger)');
		expect(screen.queryByTestId('usage-limits-message')).toBeNull();
	});

	it('never read and the run failed: the failure line (Rust\'s words), no bar', () => {
		const message = 'Claude Code was not found. Searched PATH: /opt/homebrew/bin:/usr/bin';
		renderView({ limits: { seven_day: null, cost: costOf([], { failure: { message, at_ms: NOW } }) } });
		expect(bars()).toHaveLength(0);
		expect(text(screen.getByTestId('usage-limits-message'))).toBe(message);
		expect(band().contains(screen.getByTestId('usage-limits-message'))).toBe(true);
	});

	it('/cost answered without a limit line: "Plan limits could not be read." — and pressing it still opens the Usage window (the full text is there)', async () => {
		const { onOpenUsage } = renderView({ limits: { seven_day: null, cost: costOf([], { full_text: 'Something else entirely', fetched_at_ms: NOW - MIN }) } });
		expect(bars()).toHaveLength(0);
		const line = screen.getByTestId('usage-limits-message');
		expect(text(line)).toBe('Plan limits could not be read.');
		expect(screen.getByTestId('usage-bars').contains(line)).toBe(true);
		await fireEvent.click(screen.getByTestId('usage-bars'));
		expect(onOpenUsage).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId('agents-window-view').textContent).not.toContain('Something else entirely');
	});
});

// ---------------------------------------------------------------------------
// AC-104-7 — 中継の案内は一覧の下
// ---------------------------------------------------------------------------

describe('AC-104-7: the relay note is under the list, not in the band', () => {
	it('not connected: the note and Connect… below every machine; the example and Copy as before', async () => {
		const writeText = vi.fn(async (_text: string) => {});
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		renderView({ snapshot: snapshot(false) });
		const note = screen.getByTestId('usage-relay-note');
		expect(note.textContent).toContain('Per-session cost and context need the status line relay.');
		expect(band().contains(note), 'the note is not in the band').toBe(false);
		expect(band().textContent).not.toContain('Usage is not connected.');
		const machines = screen.getAllByTestId('agents-machine');
		expect(follows(machines[machines.length - 1]!, note), 'the note comes after the list').toBe(true);
		const connect = screen.getByTestId('connect-usage');
		expect(note.contains(connect)).toBe(true);
		expect(band().contains(connect)).toBe(false);
		expect(connect.tagName).toBe('BUTTON');
		expect(text(connect)).toBe('Connect…');
		expect(screen.queryByTestId('usage-relay-example')).toBeNull();
		await fireEvent.click(connect);
		expect(screen.getByTestId('usage-relay-example').textContent).toBe('vellis --statusline-relay -- <your current command>');
		await fireEvent.click(screen.getByTestId('copy-usage-example'));
		expect(writeText).toHaveBeenCalledWith('vellis --statusline-relay -- <your current command>');
	});

	it('connected: no note', () => {
		renderView();
		expect(screen.queryByTestId('usage-relay-note')).toBeNull();
		expect(screen.queryByTestId('connect-usage')).toBeNull();
	});

	it('the bars do not need the relay: /cost alone draws them while the note shows', () => {
		renderView({ snapshot: snapshot(false) });
		expect(bars()).toHaveLength(2);
		expect(screen.getByTestId('usage-relay-note')).toBeTruthy();
	});
});
