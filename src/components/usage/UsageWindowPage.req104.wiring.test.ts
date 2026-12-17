/**
 * 要件104 ステージ1 周回2 の受け入れテスト — Usage の窓のページ `src/routes/usage/+page.svelte` と部品
 * `src/components/usage/UsageWindowView.svelte`(component プロジェクト・JSDOM)。
 * docs/requirements/req-104.md 追補a の A3・A4・A6 の表示・(j)(k)(l)(o)・契約3 の 2 の (2)(3)・契約5 の 3。AC-104-13・AC-104-6 の Limits の分・
 * AC-104-8(Usage の窓はプラグインの API に頼らない)。集計そのものは Rust(src-tauri/tests/acceptance_req104_usage.rs)、数字の書き方は
 * src/lib/usage/usage-report.req104.acceptance.test.ts、棒は src/lib/agents/usage-bars.req104.acceptance.test.ts。
 *
 * ## 実装への約束(test-writer 2026-12-13 周回2 が決めた形。implementer はこれに従う)
 * ページ: `+page.svelte` が `UsageWindowView` を描き、Rust を呼ぶのはページか部品のどちらでもよい。呼ぶもの:
 * - 窓を出した時(mount)・期間・providers・environments を変えた時・`Refresh` で `invoke('usage_report', { period, provider, environment })`
 *   (`$lib/usage/usage-report` の型)。`Cost / Tokens / Limits` を変えただけでは呼ばない。時間がたつだけでは呼ばない
 * - `Limits` を出した時に `invoke('usage_limits', { trigger: 'limits_shown' })`(1 分たったかは Rust が決める)。`Limits` で `Refresh` →
 *   `invoke('usage_limits', { trigger: 'refresh' })`。`Cost`・`Tokens` の `Refresh` は `/cost` を呼ばない(trigger のある usage_limits を呼ばない)
 * - capability が無い窓: `listen`・`getCurrentWindow()` などが失敗しても(throw・reject)描画と呼び出しは止まらない
 * DOM(data-testid):
 * - `usage-window-view`(部品の根)・`usage-window-refresh`(`Refresh`)
 * - 期間 `usage-period-24h|7d|30d|90d`(button。文字 `Past 24h`・`7 days`・`30 days`・`90 days`。選ばれたものだけ `aria-pressed="true"`)
 * - 表示 `usage-mode-cost|tokens|limits`(button。`Cost`・`Tokens`・`Limits`。`aria-pressed`)
 * - `usage-provider`(`<select>`。option の value `all|claude|codex`)・`usage-environment`(`<select>`。value `all|local`。ステージ1 は 2 つ)
 * - 合計 `usage-total`(Tokens = 処理したトークン `10.3B`・Cost = `Estimated $1,234.50`)・`usage-total-sessions`(`270 sessions`)
 * - プロバイダごと `usage-provider-row`(`data-provider`= claude|codex。セッション数 `200 sessions`・トークン・費用・割合)
 * - 日ごとのグラフ `usage-chart`(`<svg>`。`viewBox` あり)の中に、点ごとに `usage-chart-point`(`data-value` = Tokens なら processed・Cost なら cost_usd。
 *   series の順・数のまま)
 * - Totals `usage-totals-processed|cached-input|uncached-input|output|cache-savings`・Tokens by type `usage-type-input|cache-read|cache-write|output`
 * - Breakdown `usage-breakdown-model|day`(button。`aria-pressed`)・行 `usage-breakdown-row` の中に `usage-breakdown-name|cost|share|tokens`。
 *   Model = Rust の models の順。Day = processed が 0 でない日。割合 = Tokens ならトークンの割合・Cost なら費用の割合(費用の分からないモデルは `—`)
 * - 費用の分からないモデルがあるとき `usage-unpriced-note`(`Some models have no price` で始まる)
 * - Limits: `usage-limits`(区画)の中に帯と同じ棒(`usage-bar` …)・`usage-cost-text`(`<pre>`。`/cost` の全文をテキストとして)・
 *   `usage-limits-updated`・一度も取れずに失敗なら `usage-limits-message`
 *
 * ## 赤の源
 * `../../routes/usage/+page.svelte` が無いので import で赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-13 周回2)
 * - 最初の期間と表示(Cost か Tokens か)は固定しない(テストは押して選ぶ)。最初に Limits を出すことはしない(窓を出しただけで `/cost` を起動しない)
 * - providers・environments も `usage_report` の引数(Rust が絞る)なので、変えたら呼び直す(brief の「期間を変えた時」に並べる)
 * - Breakdown と provider の「割合」は、表示中の量(Cost なら費用・Tokens ならトークン)の割合にした(画面の切り替えと揃える)
 * - Day の行は数字のある日だけ(0 の日を並べない)。行の順は固定しない(数字の集合で見る)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { UsageLimits } from '$lib/agents/usage-bars';
import type { ModelTotal, ProviderTotal, SeriesPoint, UsageReport } from '$lib/usage/usage-report';

type Args = Record<string, unknown> | undefined;

const calls: Array<{ cmd: string; args: Args }> = [];
const failing = new Set<string>();
let limitsAnswer: UsageLimits | null = null;
/** これがあれば `usage_report` はいつもこれを答える。 */
let reportOverride: UsageReport | null = null;

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.now();

// ---------------------------------------------------------------------------
// Rust の答えの作り物
// ---------------------------------------------------------------------------

function series(count: number, len: number, processed: number[], cost: number[]): SeriesPoint[] {
	const start = NOW - count * len;
	return Array.from({ length: count }, (_, i) => ({ start_ms: start + i * len, processed: processed[i] ?? 0, cost_usd: cost[i] ?? 0 }));
}

function provider(p: 'claude' | 'codex', sessions: number, processed: number, cost: number, unpriced: boolean): ProviderTotal {
	return { provider: p, sessions, processed, cost_usd: cost, unpriced };
}

const FABLE: ModelTotal = { model: 'claude-fable-5-2', provider: 'claude', processed: 6e9, cost_usd: 1000 };
const OPUS: ModelTotal = { model: 'claude-opus-5-5', provider: 'claude', processed: 3e9, cost_usd: 234.5 };
const GPT: ModelTotal = { model: 'gpt-5.5-codex', provider: 'codex', processed: 1.3e9, cost_usd: null };

/** 7 日・全プロバイダ: 合計 10.3B・270 sessions・Estimated $1,234.50。 */
function week(environment: string): UsageReport {
	return {
		period: '7d',
		provider: 'all',
		environment,
		start_ms: NOW - 7 * DAY,
		end_ms: NOW,
		bucket: 'day',
		total: {
			sessions: 270,
			input: 1_000_000,
			cache_write: 500_000,
			cache_read: 8_000_000_000,
			output: 2_298_500_000,
			processed: 10_300_000_000,
			cached_input: 8_000_000_000,
			uncached_input: 1_500_000,
			cost_usd: 1234.5,
			cache_savings_usd: 321.25,
		},
		providers: [provider('claude', 200, 9e9, 1234.5, false), provider('codex', 70, 1.3e9, 0, true)],
		series: series(7, DAY, [0, 1e9, 2e9, 0, 3e9, 2.3e9, 2e9], [0, 100, 200, 0, 400, 334.5, 200]),
		models: [FABLE, OPUS, GPT],
		unpriced_models: true,
		prices_as_of: '2026-11-03',
	} as UsageReport;
}

/** 30 日: 合計 42B・999 sessions。 */
function month(): UsageReport {
	const w = week('all');
	return {
		...w,
		period: '30d',
		start_ms: NOW - 30 * DAY,
		total: { ...w.total, sessions: 999, processed: 42e9, cost_usd: 900 },
		providers: [provider('claude', 900, 40e9, 900, false), provider('codex', 99, 2e9, 0, true)],
		series: series(30, DAY, Array(30).fill(1.4e9), Array(30).fill(30)),
	} as UsageReport;
}

/** 24 時間: 時間ごとに 24 点・合計 1.2B・12 sessions。 */
function day(): UsageReport {
	const w = week('all');
	return {
		...w,
		period: '24h',
		start_ms: NOW - DAY,
		bucket: 'hour',
		total: { ...w.total, sessions: 12, processed: 1.2e9, cost_usd: 48 },
		providers: [provider('claude', 12, 1.2e9, 48, false), provider('codex', 0, 0, 0, false)],
		series: series(24, HOUR, Array(24).fill(0.05e9), Array(24).fill(2)),
	} as UsageReport;
}

/** 7 日・Codex だけ: 合計 1.3B・70 sessions・費用は分からない。 */
function weekCodex(): UsageReport {
	const w = week('all');
	return {
		...w,
		provider: 'codex',
		total: { ...w.total, sessions: 70, processed: 1.3e9, cost_usd: 0, cache_savings_usd: 0 },
		providers: [provider('codex', 70, 1.3e9, 0, true)],
		series: series(7, DAY, [0, 0, 0, 0, 1.3e9, 0, 0], [0, 0, 0, 0, 0, 0, 0]),
		models: [GPT],
	} as UsageReport;
}

function reportFor(args: Args): UsageReport {
	const period = args?.period;
	const prov = args?.provider;
	const env = String(args?.environment ?? 'all');
	if (period === '30d') return month();
	if (period === '24h') return day();
	if (prov === 'codex') return weekCodex();
	return week(env);
}

const R = NOW + 4 * DAY;
const FULL_TEXT = [
	'You are currently using your subscription to power your Claude Code usage',
	'',
	'Current week (all models): 67% used · resets soon',
	'Current week (Fable): 18% used · resets soon',
	'',
	"What's contributing to your usage?",
	'  43%  Start fresh when you switch tasks · run /clear',
	'  <b>not markup</b> & <img src=x onerror=alert(1)>',
].join('\n');

function limits(): UsageLimits {
	return {
		seven_day: { used_percentage: 65, resets_at: Math.floor(R / 1000), received_at_ms: NOW - 10 * MIN },
		cost: {
			limits: [
				{ name: 'Current week (all models)', used_percentage: 67, resets: 'soon' },
				{ name: 'Current week (Fable)', used_percentage: 18, resets: 'soon' },
			],
			full_text: FULL_TEXT,
			fetched_at_ms: NOW - 3 * MIN,
			failure: null,
			fetching: false,
		},
	};
}

// ---------------------------------------------------------------------------
// 差し替え(Tauri に触れる所。capability の無い窓なので、プラグインの API は失敗させる)
// ---------------------------------------------------------------------------

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (failing.has(cmd)) throw new Error(`${cmd} failed`);
	if (cmd === 'usage_report') return reportOverride ?? reportFor(args);
	if (cmd === 'usage_limits') return limitsAnswer;
	if (cmd === 'get_theme') return null;
	throw new Error(`Command not available in this window: ${cmd}`);
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));
vi.mock('$lib/events', () => ({
	listen: async () => {
		throw new Error('event.listen not allowed');
	},
}));
vi.mock('@tauri-apps/api/event', () => ({
	listen: async () => {
		throw new Error('event.listen not allowed');
	},
	emit: async () => {
		throw new Error('event.emit not allowed');
	},
}));
vi.mock('@tauri-apps/api/window', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	return {
		...actual,
		getCurrentWindow: () => {
			throw new Error('window API not allowed');
		},
	};
});
vi.mock('@tauri-apps/api/webviewWindow', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	return {
		...actual,
		getCurrentWebviewWindow: () => {
			throw new Error('webview window API not allowed');
		},
	};
});
vi.mock('$lib/theme', () => ({
	applyTheme: vi.fn(),
	fetchTheme: vi.fn(async () => null),
	registerThemeChangedListener: vi.fn(async () => {
		throw new Error('event.listen not allowed');
	}),
}));

import UsagePage from '../../routes/usage/+page.svelte';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const reports = () => of('usage_report');
const triggered = () => of('usage_limits').filter((c) => c.args?.trigger != null);
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const byId = (id: string) => screen.getByTestId(id);
const all = (id: string, root: ParentNode = document) => Array.from(root.querySelectorAll(`[data-testid="${id}"]`));
const pointValues = () => all('usage-chart-point').map((p) => Number(p.getAttribute('data-value')));
const breakdownRows = () =>
	all('usage-breakdown-row').map((r) => ({
		name: text(r.querySelector('[data-testid="usage-breakdown-name"]')),
		cost: text(r.querySelector('[data-testid="usage-breakdown-cost"]')),
		share: text(r.querySelector('[data-testid="usage-breakdown-share"]')),
		tokens: text(r.querySelector('[data-testid="usage-breakdown-tokens"]')),
	}));

async function settled() {
	for (let i = 0; i < 4; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mountPage() {
	const utils = render(UsagePage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(byId('usage-window-view')).toBeTruthy());
	await waitFor(() => expect(reports().length).toBeGreaterThanOrEqual(1));
	await settled();
	return utils;
}

async function press(id: string) {
	await fireEvent.click(byId(id));
	await settled();
}

async function choose(id: string, value: string) {
	const select = byId(id) as HTMLSelectElement;
	select.value = value;
	await fireEvent.change(select);
	await settled();
}

/** 7 日・全プロバイダ・全環境に揃え、表示を mode にする。 */
async function weekIn(mode: 'cost' | 'tokens') {
	await mountPage();
	await press('usage-period-7d');
	await press(`usage-mode-${mode}`);
	await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('270 sessions'));
}

beforeEach(() => {
	calls.length = 0;
	failing.clear();
	invoke.mockClear();
	limitsAnswer = limits();
	reportOverride = null;
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-104-13 — 呼ぶ時と引数
// ---------------------------------------------------------------------------

describe('AC-104-13: when the Usage window asks Rust for the report, and with what', () => {
	it('shown: one usage_report for all providers and all environments, in one of the four periods; no /cost run', async () => {
		await mountPage();
		// 要件104 ステージ2 で改めた(2026-12-14・追補a の A7=仕様の変更に合わせる変更): 窓を出した時は `remote: 'cached'` で先に描き、
		// すぐ続けて `remote: 'fetch'` でリモートのマシンを取り直す(2 回)。前の期待=1 回・引数 3 つ。
		await waitFor(() => expect(reports()).toHaveLength(2));
		const args = reports()[0]!.args!;
		expect(Object.keys(args).sort()).toEqual(['environment', 'period', 'provider', 'remote']);
		expect(args.remote).toBe('cached');
		expect(reports()[1]!.args).toEqual({ ...args, remote: 'fetch' });
		expect(['24h', '7d', '30d', '90d']).toContain(args.period);
		expect(args.provider).toBe('all');
		expect(args.environment).toBe('all');
		expect(triggered(), 'showing the window runs no /cost (Limits is not shown first)').toHaveLength(0);
	});

	it('the four periods: each press asks again with that period; the chosen one is pressed', async () => {
		await mountPage();
		for (const [id, label] of [
			['24h', 'Past 24h'],
			['7d', '7 days'],
			['30d', '30 days'],
			['90d', '90 days'],
		] as const) {
			expect(text(byId(`usage-period-${id}`))).toBe(label);
		}
		await press('usage-period-30d');
		// 要件104 ステージ2(A7): 期間を変えた時は cached → fetch。最後の呼び出しは fetch(前の期待=remote の無い 3 つの引数)。
		await waitFor(() => expect(reports().at(-1)!.args).toEqual({ period: '30d', provider: 'all', environment: 'all', remote: 'fetch' }));
		expect(byId('usage-period-30d').getAttribute('aria-pressed')).toBe('true');
		expect(byId('usage-period-7d').getAttribute('aria-pressed')).toBe('false');
		await press('usage-period-24h');
		await waitFor(() => expect(reports().at(-1)!.args).toEqual({ period: '24h', provider: 'all', environment: 'all', remote: 'fetch' }));
		await press('usage-period-90d');
		await waitFor(() => expect(reports().at(-1)!.args).toEqual({ period: '90d', provider: 'all', environment: 'all', remote: 'fetch' }));
	});

	it('providers and environments are arguments too: changing them asks again, the period kept', async () => {
		await mountPage();
		await press('usage-period-7d');
		const providerOptions = Array.from((byId('usage-provider') as HTMLSelectElement).options).map((o) => [o.value, o.textContent?.trim()]);
		expect(providerOptions).toEqual([
			['all', 'All providers'],
			['claude', 'Claude Code'],
			['codex', 'Codex'],
		]);
		const envOptions = Array.from((byId('usage-environment') as HTMLSelectElement).options).map((o) => [o.value, o.textContent?.trim()]);
		expect(envOptions, 'stage 1: this Mac only (the remote machines come in stage 2)').toEqual([
			['all', 'All environments'],
			['local', 'This Mac'],
		]);
		// 要件104 ステージ2(A7): providers・environments を変えた時は cached だけ(前の期待=remote の無い 3 つの引数)。
		await choose('usage-provider', 'codex');
		await waitFor(() => expect(reports().at(-1)!.args).toEqual({ period: '7d', provider: 'codex', environment: 'all', remote: 'cached' }));
		await choose('usage-environment', 'local');
		await waitFor(() => expect(reports().at(-1)!.args).toEqual({ period: '7d', provider: 'codex', environment: 'local', remote: 'cached' }));
	});

	it('Cost / Tokens switch what is drawn, not what is read: no usage_report and no /cost for them', async () => {
		await weekIn('tokens');
		const before = reports().length;
		await press('usage-mode-cost');
		await press('usage-mode-tokens');
		await press('usage-mode-cost');
		expect(reports()).toHaveLength(before);
		expect(triggered()).toHaveLength(0);
		expect(byId('usage-mode-cost').getAttribute('aria-pressed')).toBe('true');
		expect(byId('usage-mode-tokens').getAttribute('aria-pressed')).toBe('false');
		expect(text(byId('usage-mode-limits'))).toBe('Limits');
	});

	it('Refresh (Cost / Tokens): usage_report again with the same arguments; no /cost', async () => {
		await weekIn('tokens');
		const before = reports().length;
		await press('usage-window-refresh');
		// 要件104 ステージ2(A7): Refresh は cached → refresh の 2 回(前の期待=同じ 3 つの引数で 1 回)。
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		expect(reports().at(-2)!.args).toEqual({ period: '7d', provider: 'all', environment: 'all', remote: 'cached' });
		expect(reports().at(-1)!.args).toEqual({ period: '7d', provider: 'all', environment: 'all', remote: 'refresh' });
		expect(triggered()).toHaveLength(0);
	});

	it('time passing alone reads nothing (A5: only when shown, the period changed, or Refresh)', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		await mountPage();
		const before = reports().length;
		for (let i = 0; i < 12; i++) {
			vi.advanceTimersByTime(10 * MIN);
			await settled();
		}
		expect(reports()).toHaveLength(before);
		expect(triggered()).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-104-13 — 中身
// ---------------------------------------------------------------------------

describe('AC-104-13: what the Usage window shows (Tokens)', () => {
	it('the total, the sessions, Claude Code and Codex apart', async () => {
		await weekIn('tokens');
		expect(text(byId('usage-total'))).toContain('10.3B');
		expect(text(byId('usage-total-sessions'))).toBe('270 sessions');
		const rows = all('usage-provider-row');
		expect(rows.map((r) => r.getAttribute('data-provider'))).toEqual(['claude', 'codex']);
		expect(text(rows[0])).toContain('200 sessions');
		expect(text(rows[0])).toContain('9B');
		expect(text(rows[0])).toContain('87%');
		expect(text(rows[1])).toContain('70 sessions');
		expect(text(rows[1])).toContain('1.3B');
		expect(text(rows[1])).toContain('13%');
	});

	it('the daily graph is an SVG with one point per day, valued by the processed tokens', async () => {
		await weekIn('tokens');
		const chart = byId('usage-chart');
		expect(chart.tagName.toLowerCase()).toBe('svg');
		expect(chart.getAttribute('viewBox')).toMatch(/^\s*[\d.-]+\s+[\d.-]+\s+[\d.]+\s+[\d.]+\s*$/);
		expect(pointValues()).toEqual([0, 1e9, 2e9, 0, 3e9, 2.3e9, 2e9]);
		for (const p of all('usage-chart-point')) expect(chart.contains(p)).toBe(true);
	});

	it('Totals and Tokens by type', async () => {
		await weekIn('tokens');
		expect(text(byId('usage-totals-processed'))).toContain('10.3B');
		expect(text(byId('usage-totals-cached-input'))).toContain('8B');
		expect(text(byId('usage-totals-uncached-input'))).toContain('1.5M');
		expect(text(byId('usage-totals-output'))).toContain('2.3B');
		expect(text(byId('usage-totals-cache-savings'))).toContain('$321.25');
		expect(text(byId('usage-totals-cache-savings'))).toContain('Estimated');
		expect(text(byId('usage-type-input'))).toContain('1M');
		expect(text(byId('usage-type-cache-read'))).toContain('8B');
		expect(text(byId('usage-type-cache-write'))).toContain('500K');
		expect(text(byId('usage-type-output'))).toContain('2.3B');
	});

	it('Breakdown by model (Rust\'s order; share of the tokens; a model without a price costs —) and by day', async () => {
		await weekIn('tokens');
		await press('usage-breakdown-model');
		expect(byId('usage-breakdown-model').getAttribute('aria-pressed')).toBe('true');
		const rows = breakdownRows();
		expect(rows.map((r) => [r.name, r.tokens, r.share])).toEqual([
			['claude-fable-5-2', '6B', '58%'],
			['claude-opus-5-5', '3B', '29%'],
			['gpt-5.5-codex', '1.3B', '13%'],
		]);
		expect(rows[0]!.cost).toContain('$1,000.00');
		expect(rows[1]!.cost).toContain('$234.50');
		expect(rows[2]!.cost).toBe('—');
		await press('usage-breakdown-day');
		expect(byId('usage-breakdown-day').getAttribute('aria-pressed')).toBe('true');
		const days = breakdownRows();
		expect(days.map((d) => d.tokens).sort()).toEqual(['1B', '2.3B', '2B', '2B', '3B'].sort());
		expect(days.every((d) => d.name.length > 0)).toBe(true);
	});

	it('the contents follow the period and the provider', async () => {
		await weekIn('tokens');
		await press('usage-period-30d');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('999 sessions'));
		expect(text(byId('usage-total'))).toContain('42B');
		expect(all('usage-chart-point')).toHaveLength(30);
		await press('usage-period-24h');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('12 sessions'));
		expect(text(byId('usage-total'))).toContain('1.2B');
		expect(all('usage-chart-point')).toHaveLength(24);
		await press('usage-period-7d');
		await choose('usage-provider', 'codex');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('70 sessions'));
		expect(text(byId('usage-total'))).toContain('1.3B');
		expect(all('usage-provider-row').map((r) => r.getAttribute('data-provider'))).toEqual(['codex']);
		await press('usage-breakdown-model');
		expect(breakdownRows().map((r) => r.name)).toEqual(['gpt-5.5-codex']);
	});
});

describe('AC-104-13 / AC-104-12: what the Usage window shows (Cost) — every cost is Estimated', () => {
	it('the total in dollars with Estimated; the graph valued by cost; the share of the cost; the note of models without a price', async () => {
		await weekIn('cost');
		expect(text(byId('usage-total'))).toContain('Estimated $1,234.50');
		expect(text(byId('usage-total-sessions'))).toBe('270 sessions');
		expect(pointValues()).toEqual([0, 100, 200, 0, 400, 334.5, 200]);
		await press('usage-breakdown-model');
		const rows = breakdownRows();
		expect(rows.map((r) => [r.name, r.share])).toEqual([
			['claude-fable-5-2', '81%'],
			['claude-opus-5-5', '19%'],
			['gpt-5.5-codex', '—'],
		]);
		expect(rows[2]!.cost).toBe('—');
		expect(text(byId('usage-unpriced-note')).startsWith('Some models have no price')).toBe(true);
	});

	it('no note when every model has a price', async () => {
		reportOverride = { ...week('all'), models: [FABLE, OPUS], unpriced_models: false, providers: [provider('claude', 200, 9e9, 1234.5, false)] } as UsageReport;
		await weekIn('cost');
		expect(text(byId('usage-total'))).toContain('Estimated $1,234.50');
		expect(screen.queryByTestId('usage-unpriced-note')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-104-13 / AC-104-6 — Limits
// ---------------------------------------------------------------------------

describe('AC-104-13 / AC-104-6: Limits — the bars and the whole /cost text', () => {
	it('showing Limits asks for /cost (limits_shown); the bars and the full text, monospace, as text', async () => {
		await mountPage();
		await press('usage-mode-limits');
		await waitFor(() => expect(triggered().map((c) => c.args)).toEqual([{ trigger: 'limits_shown' }]));
		const section = byId('usage-limits');
		await waitFor(() => expect(all('usage-bar', section)).toHaveLength(2));
		expect(all('usage-bar-used', section).map((e) => text(e))).toEqual(['67% used', '18% of Fable limit']);
		const pre = byId('usage-cost-text');
		expect(section.contains(pre)).toBe(true);
		expect(pre.tagName).toBe('PRE');
		expect(pre.textContent).toBe(FULL_TEXT);
		expect(pre.querySelector('b'), 'the text is not markup').toBeNull();
		expect(pre.querySelector('img'), 'the text is not markup').toBeNull();
		expect(text(byId('usage-limits-updated'))).toBe('Updated 3 min ago');
	});

	it('Refresh in Limits runs /cost (refresh); leaving and showing Limits again asks once more (Rust decides the minute)', async () => {
		await mountPage();
		await press('usage-mode-limits');
		await waitFor(() => expect(triggered()).toHaveLength(1));
		await press('usage-window-refresh');
		await waitFor(() => expect(triggered().map((c) => c.args)).toEqual([{ trigger: 'limits_shown' }, { trigger: 'refresh' }]));
		await press('usage-mode-tokens');
		await press('usage-mode-limits');
		await waitFor(() => expect(triggered()).toHaveLength(3));
		expect(triggered()[2]!.args).toEqual({ trigger: 'limits_shown' });
		for (const c of of('usage_limits')) for (const key of Object.keys(c.args ?? {})) expect(key).toBe('trigger');
	});

	it('never read and the run failed: the failure line; no bar, no text', async () => {
		limitsAnswer = {
			seven_day: null,
			cost: { limits: [], full_text: null, fetched_at_ms: null, failure: { message: 'Claude Code was not found. Searched PATH: /usr/bin', at_ms: NOW }, fetching: false },
		};
		await mountPage();
		await press('usage-mode-limits');
		await waitFor(() => expect(text(byId('usage-limits-message'))).toBe('Claude Code was not found. Searched PATH: /usr/bin'));
		expect(all('usage-bar', byId('usage-limits'))).toHaveLength(0);
	});

	it('/cost without limit lines: "Plan limits could not be read." and the whole text still there', async () => {
		limitsAnswer = {
			seven_day: null,
			cost: { limits: [], full_text: 'Something else entirely', fetched_at_ms: NOW - MIN, failure: null, fetching: false },
		};
		await mountPage();
		await press('usage-mode-limits');
		await waitFor(() => expect(text(byId('usage-limits-message'))).toBe('Plan limits could not be read.'));
		expect(byId('usage-cost-text').textContent).toBe('Something else entirely');
	});
});

// ---------------------------------------------------------------------------
// AC-104-8 — capability の無い窓
// ---------------------------------------------------------------------------

describe('AC-104-8: the Usage window has no capability — it leans on no plugin API', () => {
	it('with listen / getCurrentWindow failing it still draws and reads; it invokes only its own commands', async () => {
		await mountPage();
		await press('usage-period-7d');
		await press('usage-mode-tokens');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('270 sessions'));
		await press('usage-mode-limits');
		await waitFor(() => expect(triggered()).toHaveLength(1));
		const invoked = new Set(calls.map((c) => c.cmd));
		for (const cmd of invoked) expect(['usage_report', 'usage_limits', 'get_theme'], `${cmd} is not a command of the Usage window`).toContain(cmd);
	});

	it('a failing usage_report is swallowed: the window stays and the next choice reads again', async () => {
		failing.add('usage_report');
		render(UsagePage, { props: { data: { theme: null } } as never });
		await waitFor(() => expect(reports().length).toBeGreaterThanOrEqual(1));
		await settled();
		expect(byId('usage-window-view')).toBeTruthy();
		failing.clear();
		await press('usage-period-30d');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('999 sessions'));
	});
});
