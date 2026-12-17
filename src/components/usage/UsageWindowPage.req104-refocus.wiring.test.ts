/**
 * 要件104 ステージ1 仕上げの見直し(2026-12-14 loop-item が直すと決めた指摘 3)の受け入れテスト — Usage の窓のページ
 * `src/routes/usage/+page.svelte`(component プロジェクト・JSDOM)。
 * - **開いたままの Usage の窓を前に出しても読み直さない**(棒を押すと Rust は出ている窓を show + set_focus するだけ=A3)
 * - **Usage の窓を開いたあとにテーマを変えても追いつかない**(capability が無く `theme_changed` を listen できない)
 *
 * docs/requirements/req-104.md 追補a の A3・A5(読むのは窓を出した時・期間を変えた時・Refresh)・(h)(Limits を出した時は
 * 前に取ってから 1 分以上なら `/cost`)・契約6 / AC-104-8(capability を変えない=プラグインの API に頼らない)。
 *
 * ## 実装への約束(test-writer 2026-12-14。implementer はこれに従う)
 * ページは DOM の `window` の `focus` と、`document` の `visibilitychange`(`document.visibilityState === 'visible'` になった時)を拾う
 * (プラグインの API=`getCurrentWindow().onFocusChanged`・`listen` などは使わない)。拾ったら:
 * - `Cost` / `Tokens` を出しているとき: `invoke('usage_report', { period, provider, environment })` を今の引数で 1 回
 *   (`/cost` は呼ばない=trigger のある `usage_limits` を呼ばない)
 * - `Limits` を出しているとき: `invoke('usage_limits', { trigger: 'limits_shown' })` を 1 回(1 分の規則は Rust が見る)。`usage_report` は呼ばない
 * - どちらでも: テーマを読み直して当て直す=`get_theme` を呼び(`invoke('get_theme')` か `$lib/theme` の `fetchTheme()`)、
 *   答えがあれば `applyTheme(theme)`。答えが null・失敗なら今のテーマのまま(null を当てない)
 * - 見えなくなった時(`visibilityState === 'hidden'`)は何も読まない。窓を閉じた(部品を外した)あとは拾わない
 *
 * ## 赤の源
 * 今のページは `focus` も `visibilitychange` も拾わないので、読み直しもテーマの当て直しも起きず赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - テーマの読み直しは `invoke('get_theme')` を直接でも `fetchTheme()` 経由でもよい(どちらも Rust の `get_theme`。`fetchTheme` は失敗を
 *   null にする)。テストは両方の数を足して見る
 * - `focus` と `visibilitychange` が続けて来たとき(前に出す操作では両方来ることがある)に 1 回にまとめるかは固定しない
 *   (テストは片方ずつ送る。重複の読みは Rust の側で安い=記録はメモリの控え・`/cost` は 1 分の規則)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { UsageLimits } from '$lib/agents/usage-bars';
import type { UsageReport } from '$lib/usage/usage-report';

type Args = Record<string, unknown> | undefined;

const calls: Array<{ cmd: string; args: Args }> = [];
let themeAnswer: unknown = null;

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.now();

/** 小さな答え(中身は見ない。呼ばれ方だけを見る)。 */
function report(args: Args): UsageReport {
	const zero = { sessions: 0, input: 0, cache_write: 0, cache_read: 0, output: 0, processed: 0, cached_input: 0, uncached_input: 0, cost_usd: 0, cache_savings_usd: 0 };
	return {
		period: (args?.period as string) ?? '7d',
		provider: (args?.provider as string) ?? 'all',
		environment: (args?.environment as string) ?? 'all',
		start_ms: NOW - 7 * DAY,
		end_ms: NOW,
		bucket: 'day',
		total: zero,
		providers: [],
		series: [],
		models: [],
		unpriced_models: false,
		prices_as_of: '2026-11-03',
	} as unknown as UsageReport;
}

function limits(): UsageLimits {
	return {
		seven_day: null,
		cost: {
			limits: [{ name: 'Current week (all models)', used_percentage: 67, resets: 'soon' }],
			full_text: 'Current week (all models): 67% used · resets soon',
			fetched_at_ms: NOW - 3 * MIN,
			failure: null,
			fetching: false,
		},
	};
}

const THEME_B = { marker: 'theme-after-change', vars: { '--color-bg-base': '#101010' } };

// ---------------------------------------------------------------------------
// 差し替え(capability の無い窓なので、プラグインの API は失敗させる)
// ---------------------------------------------------------------------------

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'usage_report') return report(args);
	if (cmd === 'usage_limits') return limits();
	if (cmd === 'get_theme') return themeAnswer;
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
	fetchTheme: vi.fn(async () => themeAnswer),
	registerThemeChangedListener: vi.fn(async () => {
		throw new Error('event.listen not allowed');
	}),
}));

import { applyTheme, fetchTheme } from '$lib/theme';
import UsagePage from '../../routes/usage/+page.svelte';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const reports = () => of('usage_report');
const triggered = () => of('usage_limits').filter((c) => c.args?.trigger != null);
/** テーマを読んだ回数(`invoke('get_theme')` と `fetchTheme()` の和)。 */
const themeReads = () => of('get_theme').length + vi.mocked(fetchTheme).mock.calls.length;
const appliedThemes = () => vi.mocked(applyTheme).mock.calls.map((c) => c[0]);
const byId = (id: string) => screen.getByTestId(id);

async function settled() {
	for (let i = 0; i < 6; i++) {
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

let visibility: DocumentVisibilityState = 'visible';

async function bringToFront() {
	window.dispatchEvent(new FocusEvent('focus'));
	await settled();
}

async function becomeVisible(state: DocumentVisibilityState) {
	visibility = state;
	document.dispatchEvent(new Event('visibilitychange'));
	await settled();
}

beforeEach(() => {
	calls.length = 0;
	invoke.mockClear();
	vi.mocked(applyTheme).mockClear();
	vi.mocked(fetchTheme).mockClear();
	themeAnswer = null;
	visibility = 'visible';
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// 前に出した時に読み直す
// ---------------------------------------------------------------------------

describe('review 3: bringing the open Usage window to the front reads it again', () => {
	it('Tokens: focus asks usage_report once more with the arguments chosen now; no /cost', async () => {
		await mountPage();
		await press('usage-period-30d');
		await choose('usage-provider', 'claude');
		await press('usage-mode-tokens');
		const before = reports().length;
		await bringToFront();
		// 要件104 ステージ2 で改めた(2026-12-14・追補a の A7=仕様の変更に合わせる変更): 前に出した時は cached → fetch の 2 回
		// (前の期待=今の 3 つの引数で 1 回)。
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		expect(reports().at(-2)!.args).toEqual({ period: '30d', provider: 'claude', environment: 'all', remote: 'cached' });
		expect(reports().at(-1)!.args).toEqual({ period: '30d', provider: 'claude', environment: 'all', remote: 'fetch' });
		expect(triggered(), 'Cost / Tokens never run /cost').toHaveLength(0);
	});

	it('Cost: the same (the report is read again)', async () => {
		await mountPage();
		await press('usage-period-7d');
		await press('usage-mode-cost');
		const before = reports().length;
		await bringToFront();
		// 要件104 ステージ2(A7): cached → fetch の 2 回(前の期待=1 回)。
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		expect(reports().at(-1)!.args).toEqual({ period: '7d', provider: 'all', environment: 'all', remote: 'fetch' });
		expect(triggered()).toHaveLength(0);
	});

	it('Limits: focus asks usage_limits with limits_shown (Rust decides the minute); no usage_report', async () => {
		await mountPage();
		await press('usage-mode-limits');
		await waitFor(() => expect(triggered()).toHaveLength(1));
		const reportsBefore = reports().length;
		await bringToFront();
		await waitFor(() => expect(triggered()).toHaveLength(2));
		expect(triggered()[1]!.args).toEqual({ trigger: 'limits_shown' });
		expect(reports(), 'Limits does not read the records').toHaveLength(reportsBefore);
	});

	it('visibilitychange to visible reads again as focus does; to hidden reads nothing', async () => {
		await mountPage();
		await press('usage-mode-tokens');
		const before = reports().length;
		await becomeVisible('hidden');
		expect(reports(), 'hidden: nothing is read').toHaveLength(before);
		expect(triggered()).toHaveLength(0);
		await becomeVisible('visible');
		// 要件104 ステージ2(A7): cached → fetch の 2 回(前の期待=1 回)。
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		expect(reports().at(-1)!.args?.remote).toBe('fetch');
		expect(triggered()).toHaveLength(0);
	});

	it('visibilitychange to visible in Limits: limits_shown, no usage_report', async () => {
		await mountPage();
		await press('usage-mode-limits');
		await waitFor(() => expect(triggered()).toHaveLength(1));
		const reportsBefore = reports().length;
		await becomeVisible('hidden');
		expect(triggered()).toHaveLength(1);
		await becomeVisible('visible');
		await waitFor(() => expect(triggered()).toHaveLength(2));
		expect(triggered()[1]!.args).toEqual({ trigger: 'limits_shown' });
		expect(reports()).toHaveLength(reportsBefore);
	});

	it('after the window is closed (the page unmounted) a focus reads nothing', async () => {
		const utils = await mountPage();
		utils.unmount();
		const before = calls.length;
		await bringToFront();
		await becomeVisible('visible');
		expect(calls).toHaveLength(before);
	});
});

// ---------------------------------------------------------------------------
// 前に出した時にテーマを当て直す
// ---------------------------------------------------------------------------

describe('review 3: bringing it to the front catches up with a theme changed meanwhile', () => {
	it('focus reads the theme again (get_theme) and applies it', async () => {
		await mountPage();
		const readsBefore = themeReads();
		themeAnswer = THEME_B;
		await bringToFront();
		await waitFor(() => expect(themeReads()).toBeGreaterThan(readsBefore));
		await waitFor(() => expect(appliedThemes()).toContain(THEME_B));
	});

	it('visibilitychange to visible does the same', async () => {
		await mountPage();
		const readsBefore = themeReads();
		themeAnswer = THEME_B;
		await becomeVisible('visible');
		await waitFor(() => expect(themeReads()).toBeGreaterThan(readsBefore));
		await waitFor(() => expect(appliedThemes()).toContain(THEME_B));
	});

	it('in Limits too', async () => {
		await mountPage();
		await press('usage-mode-limits');
		const readsBefore = themeReads();
		themeAnswer = THEME_B;
		await bringToFront();
		await waitFor(() => expect(themeReads()).toBeGreaterThan(readsBefore));
		await waitFor(() => expect(appliedThemes()).toContain(THEME_B));
	});

	it('no theme in the answer: the theme drawn stays (null is never applied)', async () => {
		await mountPage();
		const readsBefore = themeReads();
		themeAnswer = null;
		await bringToFront();
		await waitFor(() => expect(themeReads()).toBeGreaterThan(readsBefore));
		await settled();
		expect(appliedThemes()).not.toContain(null);
		expect(appliedThemes()).not.toContain(undefined);
	});

	it('only the Usage window\'s own commands are invoked on the way (no plugin API)', async () => {
		await mountPage();
		await press('usage-mode-limits');
		themeAnswer = THEME_B;
		await bringToFront();
		await becomeVisible('visible');
		await waitFor(() => expect(appliedThemes()).toContain(THEME_B));
		for (const cmd of new Set(calls.map((c) => c.cmd))) {
			expect(['usage_report', 'usage_limits', 'get_theme'], `${cmd} is not a command of the Usage window`).toContain(cmd);
		}
	});
});
