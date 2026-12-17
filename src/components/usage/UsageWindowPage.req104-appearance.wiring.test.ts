/**
 * 要件104 ステージ1 見直し 4 回目(2026-12-14 loop-item が直すと決めた指摘 C1)の受け入れテスト — Usage の窓のページ
 * `src/routes/usage/+page.svelte`(component プロジェクト・JSDOM)。
 * **Usage の窓が View ▸ Appearance の Light / Dark の固定(と幅いっぱい)に従わない**。
 *
 * 起きていたこと: Agents の窓(`src/routes/agents/+page.svelte`)は `$lib/ui-chrome` の `restoreUiChrome()` と
 * `registerUiChromeListeners()` を呼ぶが、Usage の窓のページはどちらも呼ばない。保存されたモード(localStorage `vellis.theme`)が
 * Light / Dark でも、Usage の窓は OS の外観のまま描かれ、ほかの窓で選び直しても追わない。
 *
 * docs/requirements/req-104.md 追補a の A3(Usage の窓)・契約6 / AC-104-8(capability を変えない)。要件56 契約3・4
 * (モード= `<html data-theme>`・幅= `<html data-doc-measure>`・全窓で 1 値・他の窓は `storage` イベントで追う)。
 * Rust の側(メニューのイベントを Usage の窓に送らない)は src-tauri/tests/acceptance_req104_usage_menu.rs。
 *
 * ## 実装への約束(決めた直し方= loop-item 2026-12-14。implementer はこれに従う)
 * - ページは Agents の窓と同じく `$lib/ui-chrome` を import し、`restoreUiChrome(` と `registerUiChromeListeners(` を呼ぶ。
 *   後始末も Agents の窓と同じ形(返った解除の関数を、部品を外すときに呼ぶ。外したあとに返ったら、すぐ呼ぶ)
 * - Usage の窓は capability が無いので、`registerUiChromeListeners` の中のメニューのイベントの `listen` は断られる(reject)。
 *   **それでも他の窓の選択(`storage` イベント)は追う**(断られた `listen` が、DOM の `storage` の購読を止めない)。
 *   形は実装の任意(`$lib/ui-chrome` の側で listen の失敗に関わらず `storage` を購読する・ページが自分で購読する など)
 * - Usage の窓が呼ぶ command は今のまま(`usage_report`・`usage_limits`・`get_theme`)。gate も capability も変えない
 *
 * ## 赤の源
 * 今のページは `restoreUiChrome` も `registerUiChromeListeners` も呼ばないので、保存されたモードが当たらず、`storage` も追わない(未実装)。
 * 「Usage の窓の command だけ」は守り(今も緑)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - `restoreUiChrome` も `registerUiChromeListeners` も、invoke しない(localStorage・DOM・`$lib/events` の listen だけ)ので、
 *   gate の `USAGE_WINDOW_COMMANDS` を広げる必要は無い。`listen` は capability の外なので断られる(このテストの差し替えも断る)
 * - 断られた `listen` のまま「呼ぶだけ」では、開いたままの Usage の窓は他の窓の選び直しを追えない(今の `registerUiChromeListeners` は
 *   listen を待ってから `storage` を購読するので、listen が断られると `storage` も購読されない)。Rust の側で Appearance のイベントを
 *   文書の窓へ回し(acceptance_req104_usage_menu.rs)、その窓が localStorage に書くので、Usage の窓は `storage` で追うのが
 *   capability を変えずに追う唯一の道。だから「listen が断られても `storage` を追う」を受け入れの形にした
 * - 幅いっぱい(`vellis.doc-measure`)も同じ関数が当てるので、同じく見る(Usage の窓に本文は無いが、属性は全窓で 1 値)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { UsageReport } from '$lib/usage/usage-report';

type Args = Record<string, unknown> | undefined;

const calls: Array<{ cmd: string; args: Args }> = [];

const DAY = 86_400_000;
const NOW = Date.now();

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

// ---------------------------------------------------------------------------
// 差し替え(capability の無い窓なので、プラグインの API は失敗させる。`$lib/ui-chrome` は本物)
// ---------------------------------------------------------------------------

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'usage_report') return report(args);
	if (cmd === 'usage_limits') return { seven_day: null, cost: { limits: [], full_text: null, fetched_at_ms: null, failure: null, fetching: false } };
	if (cmd === 'get_theme') return null;
	throw new Error(`Command not available in this window: ${cmd}`);
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));
const listenAttempts: string[] = [];
vi.mock('$lib/events', () => ({
	listen: async (event: string) => {
		listenAttempts.push(event);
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

import { DOC_MEASURE_STORAGE_KEY, THEME_MODE_STORAGE_KEY } from '$lib/ui-chrome';
import UsagePage from '../../routes/usage/+page.svelte';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const html = () => document.documentElement;
const themeAttr = () => html().getAttribute('data-theme');
const measureAttr = () => html().getAttribute('data-doc-measure');

async function settled() {
	for (let i = 0; i < 8; i++) {
		await tick();
		await Promise.resolve();
	}
}

async function mountPage() {
	const utils = render(UsagePage, { props: { data: { theme: null } } as never });
	await waitFor(() => expect(screen.getByTestId('usage-window-view')).toBeTruthy());
	await settled();
	return utils;
}

/** ほかの窓がモードか幅を選んだ(同じ origin の localStorage の変更が、この窓に `storage` イベントで届く)。 */
async function otherWindowChose(key: string, value: string) {
	localStorage.setItem(key, value);
	window.dispatchEvent(new StorageEvent('storage', { key, newValue: value, oldValue: null }));
	await settled();
}

function pageSource(): string {
	return readFileSync(resolve(process.cwd(), 'src/routes/usage/+page.svelte'), 'utf8');
}

beforeEach(() => {
	calls.length = 0;
	listenAttempts.length = 0;
	invoke.mockClear();
	localStorage.clear();
	html().removeAttribute('data-theme');
	html().removeAttribute('data-doc-measure');
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	html().removeAttribute('data-theme');
	html().removeAttribute('data-doc-measure');
});

// ---------------------------------------------------------------------------
// 窓を出した時: 保存されたモードと幅を当てる
// ---------------------------------------------------------------------------

describe('review 4 C1: the Usage window is drawn in the mode chosen with View ▸ Appearance', () => {
	it('Dark saved: <html data-theme="dark">', async () => {
		localStorage.setItem(THEME_MODE_STORAGE_KEY, 'dark');
		await mountPage();
		expect(themeAttr()).toBe('dark');
	});

	it('Light saved: <html data-theme="light"> (even when the OS is dark)', async () => {
		localStorage.setItem(THEME_MODE_STORAGE_KEY, 'light');
		await mountPage();
		expect(themeAttr()).toBe('light');
	});

	it('System saved: no data-theme (an attribute left on <html> is taken off)', async () => {
		html().setAttribute('data-theme', 'dark');
		localStorage.setItem(THEME_MODE_STORAGE_KEY, 'system');
		await mountPage();
		expect(themeAttr()).toBeNull();
	});

	it('the full width saved is applied too (the same restoreUiChrome)', async () => {
		localStorage.setItem(DOC_MEASURE_STORAGE_KEY, 'full');
		await mountPage();
		expect(measureAttr()).toBe('full');
	});
});

// ---------------------------------------------------------------------------
// 開いたまま: ほかの窓の選び直しを追う(メニューのイベントは listen できないので `storage` で)
// ---------------------------------------------------------------------------

describe('review 4 C1: the open Usage window follows a mode chosen meanwhile, though it cannot listen to the menu', () => {
	it('another window chooses Dark, then Light, then System: data-theme follows each', async () => {
		await mountPage();
		expect(themeAttr()).toBeNull();
		await otherWindowChose(THEME_MODE_STORAGE_KEY, 'dark');
		expect(themeAttr()).toBe('dark');
		await otherWindowChose(THEME_MODE_STORAGE_KEY, 'light');
		expect(themeAttr()).toBe('light');
		await otherWindowChose(THEME_MODE_STORAGE_KEY, 'system');
		expect(themeAttr()).toBeNull();
	});

	it('another window toggles the full width: data-doc-measure follows', async () => {
		await mountPage();
		await otherWindowChose(DOC_MEASURE_STORAGE_KEY, 'full');
		expect(measureAttr()).toBe('full');
		await otherWindowChose(DOC_MEASURE_STORAGE_KEY, 'measure');
		expect(measureAttr()).toBeNull();
	});

	it('after the window is closed (the page unmounted), a choice in another window no longer touches it', async () => {
		const utils = await mountPage();
		await otherWindowChose(THEME_MODE_STORAGE_KEY, 'dark');
		expect(themeAttr()).toBe('dark');
		utils.unmount();
		await settled();
		await otherWindowChose(THEME_MODE_STORAGE_KEY, 'light');
		expect(themeAttr(), 'the storage listener is taken off with the page').toBe('dark');
	});
});

// ---------------------------------------------------------------------------
// 配線(Agents の窓と同じ呼び出し)と、command を増やさないこと
// ---------------------------------------------------------------------------

describe('review 4 C1: wired as the Agents window is', () => {
	it("+page.svelte imports '$lib/ui-chrome' and calls restoreUiChrome( and registerUiChromeListeners(", () => {
		const src = pageSource();
		expect(src).toMatch(/from\s+['"]\$lib\/ui-chrome['"]/);
		expect(src).toContain('restoreUiChrome(');
		expect(src).toContain('registerUiChromeListeners(');
	});

	it('the page tries the menu events of the mode (refused here, as in the app) without stopping', async () => {
		await mountPage();
		await waitFor(() => expect(listenAttempts).toContain('menu_appearance_dark'));
		expect(screen.getByTestId('usage-window-view')).toBeTruthy();
	});

	it("only the Usage window's own commands are invoked (the gate is not widened)", async () => {
		localStorage.setItem(THEME_MODE_STORAGE_KEY, 'dark');
		await mountPage();
		await otherWindowChose(THEME_MODE_STORAGE_KEY, 'light');
		for (const cmd of new Set(calls.map((c) => c.cmd))) {
			expect(['usage_report', 'usage_limits', 'get_theme'], `${cmd} is not a command of the Usage window`).toContain(cmd);
		}
	});
});
