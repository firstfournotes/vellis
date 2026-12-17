/**
 * 要件104 ステージ2(リモートのマシンの記録=追補a の A7・AC-104-14 の 8)の受け入れテスト — Usage の窓のページ
 * `src/routes/usage/+page.svelte` と部品 `src/components/usage/UsageWindowView.svelte`(component プロジェクト・JSDOM)。
 * 純関数は src/lib/usage/usage-report.req104s2.acceptance.test.ts、Rust の側は src-tauri/tests/acceptance_req104_remote_*.rs。
 *
 * ## 実装への約束(test-writer 2026-12-14。implementer はこれに従う)
 * `usage_report` の引数は `{ period, provider, environment, remote }`(4 つ。`remote` = 'cached' | 'fetch' | 'refresh')。呼び方:
 * - 窓を出した時(mount)・前に出した時(focus・visibilitychange で visible。Cost / Tokens のとき): `cached` → すぐ続けて `fetch`
 * - 期間を変えた時: `cached` → `fetch`
 * - providers・environments を変えた時: `cached`。その答えに `state:'pending'` のホストが 1 つでもあれば、続けて `fetch` を 1 回
 *   (/code-review の見直し 2 の 1。pending が無ければ `cached` だけ=リモートを読み直さない)。`fetch` / `refresh` の答えに pending があっても
 *   続けて読まない。窓を出した時・期間・Refresh の組(もう `fetch` / `refresh` を送っている組)では足さない
 * - `Refresh`(Cost / Tokens): `cached` → `refresh`
 * 答えの使い方: `cached` の答えで先に描き、`fetch` / `refresh` の答えが来たら描き直す。`fetch` / `refresh` の答えのあとに来た同じ組の
 * `cached` の答えは捨てる(新しい数字を古い数字で戻さない)。前の組(期間などを変える前)の答えは捨てる(今の reportAsked の規則)。
 * DOM(data-testid):
 * - `usage-environment`(`<select>`): option は 'All environments'(all)・'This Mac'(local)・答えの `remotes` の順にホストごと
 *   (value `ssh:<host>`・文字はホスト名)。選んだものが selected
 * - `usage-remote-note`(合計 `usage-total` より後ろ・Tokens でも Cost でも): failed のホストは Rust の `message`(`Could not read <host>: …`)・
 *   pending は `Reading <host>…`。`data-host` = ホスト・`data-state` = failed | pending。ok・skipped のホストは出さない
 * - 古い形の答え(`remotes` が無い)でも今までどおり描く(環境は 2 つ・1 行は無い)
 *
 * ## 赤の源
 * 今のページは `remote` を送らず、1 回しか呼ばず、環境にホストを並べず、1 行も出さないので赤(未実装)。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - 2 つの呼び出しの答えの順は Rust の側で決まらない(cached はすぐ・fetch は最大 90 秒)ので、答えを止めておける偽の invoke で両方の順を見る
 * - 1 行は合計の下(DOM の順で `usage-total` より後ろ)にあればよい。ほかの置き場は固定しない
 * - providers・environments を変えた時に `fetch` しないのは brief の決めたこと 9(リモートを重ねて読まない。キャッシュの (ホスト, 期間) は同じ)
 *
 * ## /code-review の見直し 2 の 1(test-writer 2026-12-14)
 * Rust のキャッシュのキーに期間の始まり(since_ms)が入ったので、時の区切り(24h)・日の区切り(7d 以上)をまたぐと、providers・environments を
 * 変えた `cached` の答えでホストが pending になり `Reading <host>…` が出続けた。また `ssh:<host>` を選んだまま期間を変えてから `all` に戻すと、
 * ほかのホストの新しい期間は読まれていないので同じく出続けた。→ `cached` の答えに pending があれば `fetch` を 1 回続ける。
 * - 既存のテスト「providers and environments: cached only」は答えに pending のホスト(lab)を含む HOSTS を使っていたので、pending の無い
 *   HOSTS_SETTLED に替えた(仕様の変更に合わせる変更。期待=cached だけ は変えない)。pending があるときの期待は下の新しいテスト
 * - 判断: 窓を出した時・期間・Refresh の組で cached の答えに pending があっても `fetch` を足さない(その組はもう読んでいる。Rust は同じホストを
 *   重ねて読まないが、問い合わせを重ねない)。`fetch` の答えに pending があっても読み直さない(本物の Rust では fetch の答えに pending は出ないが、
 *   出ても繰り返さない=問い合わせが止まらなくなるのを防ぐ)
 * - Rust のキャッシュを写した偽(`remotesFor` に `cacheLike`): (ホスト, 期間) を読んだら ok・読んでいなければ pending・`local` は全部 skipped・
 *   `ssh:<h>` は h のほかは skipped
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

import type { UsageReport } from '$lib/usage/usage-report';

type Args = Record<string, unknown> | undefined;
type Status = { host: string; state: string; message: string | null; fetched_at_ms: number | null };

const calls: Array<{ cmd: string; args: Args }> = [];
/** true のあいだ `usage_report` の答えを止めておく(テストが `release` で返す)。 */
let hold = false;
const held: Array<{ args: Args; resolve: (value: unknown) => void }> = [];
/** 答えの `remotes`(undefined なら古い形=欄が無い)。 */
let remotesAnswer: Status[] | undefined = undefined;
/** 与えられれば、問いごとに答えの `remotes` を決める(remotesAnswer より先)。 */
let remotesFor: ((args: Args) => Status[] | undefined) | null = null;

const NOW = Date.now();
const DAY = 86_400_000;
/** 答えの合計のセッション数で、どの呼び出しの答えかを見分ける。 */
const SESSIONS: Record<string, number> = { cached: 11, fetch: 22, refresh: 33 };

function report(args: Args, sessions?: number): UsageReport {
	const zero = { input: 0, cache_write: 0, cache_read: 0, output: 0, cached_input: 0, uncached_input: 0, cache_savings_usd: 0 };
	const remote = String(args?.remote ?? 'none');
	const base = {
		period: (args?.period as string) ?? '7d',
		provider: (args?.provider as string) ?? 'all',
		environment: (args?.environment as string) ?? 'all',
		start_ms: NOW - 7 * DAY,
		end_ms: NOW,
		bucket: 'day',
		total: { ...zero, sessions: sessions ?? SESSIONS[remote] ?? 1, processed: 1_000, cost_usd: 1.5 },
		providers: [],
		series: [],
		models: [],
		unpriced_models: false,
		prices_as_of: '2026-11-03',
	};
	const remotes = remotesFor ? remotesFor(args) : remotesAnswer;
	return (remotes === undefined ? base : { ...base, remotes }) as unknown as UsageReport;
}

const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'usage_report') {
		if (hold) return new Promise((resolve) => held.push({ args, resolve }));
		return report(args);
	}
	if (cmd === 'usage_limits') return null;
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

const reports = () => calls.filter((c) => c.cmd === 'usage_report');
const remotesAsked = () => reports().map((c) => c.args?.remote);
const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const byId = (id: string) => screen.getByTestId(id);
const all = (id: string) => Array.from(document.querySelectorAll(`[data-testid="${id}"]`));
const notes = () => all('usage-remote-note').map((n) => ({ host: n.getAttribute('data-host'), state: n.getAttribute('data-state'), text: text(n) }));
const envOptions = () => Array.from((byId('usage-environment') as HTMLSelectElement).options).map((o) => [o.value, o.textContent?.trim()]);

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

async function release(index: number, sessions?: number) {
	const h = held[index]!;
	h.resolve(report(h.args, sessions));
	await settled();
}

/** 最後の n 回の呼び出しの引数。 */
const lastArgs = (n: number) => reports().slice(-n).map((c) => c.args);

const HOSTS: Status[] = [
	{ host: 'mini', state: 'ok', message: null, fetched_at_ms: NOW - 60_000 },
	{ host: 'build-box', state: 'failed', message: 'Could not read build-box: Connection timed out.', fetched_at_ms: NOW - 30_000 },
	{ host: 'lab', state: 'pending', message: null, fetched_at_ms: null },
	{ host: 'old', state: 'skipped', message: null, fetched_at_ms: null },
];
/** HOSTS から pending のホスト(lab)を除いたもの(ok・failed・skipped だけ)。 */
const HOSTS_SETTLED: Status[] = HOSTS.filter((h) => h.state !== 'pending');

/**
 * Rust のキャッシュを写した偽: `fetch` / `refresh` で選ばれたホストを (ホスト, 期間) ごとに「読んだ」と覚え、読んだものは ok・
 * 読んでいないものは pending。`local` は全部 skipped・`ssh:<h>` は h のほかは skipped。
 */
function cacheLike(names: string[]) {
	const read = new Set<string>();
	return (args: Args): Status[] => {
		const environment = String(args?.environment ?? 'all');
		const period = String(args?.period ?? '7d');
		const chosen = (host: string) => environment === 'all' || environment === `ssh:${host}`;
		if (args?.remote !== 'cached') for (const host of names) if (chosen(host)) read.add(`${host}|${period}`);
		return names.map((host) =>
			!chosen(host)
				? { host, state: 'skipped', message: null, fetched_at_ms: null }
				: read.has(`${host}|${period}`)
					? { host, state: 'ok', message: null, fetched_at_ms: NOW }
					: { host, state: 'pending', message: null, fetched_at_ms: null },
		);
	};
}

beforeEach(() => {
	calls.length = 0;
	held.length = 0;
	hold = false;
	remotesAnswer = undefined;
	remotesFor = null;
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// 呼び方
// ---------------------------------------------------------------------------

describe('AC-104-14 (8): how the Usage window asks for the hosts', () => {
	it('shown: cached first, then fetch, with the same four arguments', async () => {
		await mountPage();
		await waitFor(() => expect(reports()).toHaveLength(2));
		await settled();
		expect(reports(), 'two, not more').toHaveLength(2);
		const [first, second] = reports().map((c) => c.args!);
		expect(Object.keys(first!).sort()).toEqual(['environment', 'period', 'provider', 'remote']);
		expect(first!.remote).toBe('cached');
		expect(second).toEqual({ ...first, remote: 'fetch' });
		expect(first!.environment).toBe('all');
		expect(first!.provider).toBe('all');
	});

	it('a period: cached then fetch with that period', async () => {
		await mountPage();
		const before = reports().length;
		await press('usage-period-30d');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'two, not more').toHaveLength(before + 2);
		expect(lastArgs(2)).toEqual([
			{ period: '30d', provider: 'all', environment: 'all', remote: 'cached' },
			{ period: '30d', provider: 'all', environment: 'all', remote: 'fetch' },
		]);
	});

	it('providers and environments: cached only when no host is being read (the hosts are not read again)', async () => {
		remotesAnswer = HOSTS_SETTLED;
		await mountPage();
		await press('usage-period-7d');
		let before = reports().length;
		await choose('usage-provider', 'codex');
		await waitFor(() => expect(reports()).toHaveLength(before + 1));
		await settled();
		expect(reports(), 'no fetch follows').toHaveLength(before + 1);
		expect(lastArgs(1)).toEqual([{ period: '7d', provider: 'codex', environment: 'all', remote: 'cached' }]);
		before = reports().length;
		await choose('usage-environment', 'local');
		await waitFor(() => expect(reports()).toHaveLength(before + 1));
		await settled();
		expect(reports(), 'no fetch follows').toHaveLength(before + 1);
		expect(lastArgs(1)).toEqual([{ period: '7d', provider: 'codex', environment: 'local', remote: 'cached' }]);
		before = reports().length;
		await choose('usage-environment', 'ssh:mini');
		await waitFor(() => expect(reports()).toHaveLength(before + 1));
		await settled();
		expect(reports(), 'no fetch follows').toHaveLength(before + 1);
		expect(lastArgs(1)).toEqual([{ period: '7d', provider: 'codex', environment: 'ssh:mini', remote: 'cached' }]);
		expect((byId('usage-environment') as HTMLSelectElement).value).toBe('ssh:mini');
	});

	it('Refresh (Tokens and Cost): cached then refresh', async () => {
		await mountPage();
		await press('usage-mode-tokens');
		let before = reports().length;
		await press('usage-window-refresh');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'two, not more').toHaveLength(before + 2);
		expect(lastArgs(2).map((a) => a?.remote)).toEqual(['cached', 'refresh']);
		await press('usage-mode-cost');
		before = reports().length;
		await press('usage-window-refresh');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'two, not more').toHaveLength(before + 2);
		expect(lastArgs(2).map((a) => a?.remote)).toEqual(['cached', 'refresh']);
	});

	it('brought to the front again: cached then fetch', async () => {
		await mountPage();
		await press('usage-mode-tokens');
		const before = reports().length;
		window.dispatchEvent(new FocusEvent('focus'));
		await settled();
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'two, not more').toHaveLength(before + 2);
		expect(lastArgs(2).map((a) => a?.remote)).toEqual(['cached', 'fetch']);
	});

	it('every usage_report carries one of the three remote modes', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		await press('usage-period-24h');
		await choose('usage-provider', 'claude');
		await choose('usage-environment', 'ssh:lab');
		await press('usage-window-refresh');
		for (const mode of remotesAsked()) expect(['cached', 'fetch', 'refresh']).toContain(mode);
	});
});

// ---------------------------------------------------------------------------
// 答えの順
// ---------------------------------------------------------------------------

describe('AC-104-14 (8): the cached answer is drawn first, and never over a newer one', () => {
	it('cached answers first: drawn at once; then the fetched answer replaces it', async () => {
		hold = true;
		render(UsagePage, { props: { data: { theme: null } } as never });
		await waitFor(() => expect(held).toHaveLength(2));
		expect(held.map((h) => h.args?.remote)).toEqual(['cached', 'fetch']);
		await release(0);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('11 sessions'));
		await release(1);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('22 sessions'));
	});

	it('fetch answers first: a late cached answer does not take the numbers back', async () => {
		hold = true;
		render(UsagePage, { props: { data: { theme: null } } as never });
		await waitFor(() => expect(held).toHaveLength(2));
		await release(1);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('22 sessions'));
		await release(0);
		await settled();
		expect(text(byId('usage-total-sessions'))).toBe('22 sessions');
	});

	it('answers to the questions before a new period are dropped', async () => {
		hold = true;
		render(UsagePage, { props: { data: { theme: null } } as never });
		await waitFor(() => expect(held).toHaveLength(2));
		await fireEvent.click(byId('usage-period-30d'));
		await settled();
		await waitFor(() => expect(held).toHaveLength(4));
		await release(2, 30);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('30 sessions'));
		await release(0, 70);
		await release(1, 71);
		await settled();
		expect(text(byId('usage-total-sessions')), 'the 7-day answers came too late').toBe('30 sessions');
	});
});

// ---------------------------------------------------------------------------
// 描き方
// ---------------------------------------------------------------------------

describe('AC-104-14 (8): the hosts in the window', () => {
	it('the environments: All environments, This Mac, then each host of the answer (ssh:<host>, named by the host)', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		await waitFor(() =>
			expect(envOptions()).toEqual([
				['all', 'All environments'],
				['local', 'This Mac'],
				['ssh:mini', 'mini'],
				['ssh:build-box', 'build-box'],
				['ssh:lab', 'lab'],
				['ssh:old', 'old'],
			]),
		);
	});

	it('under the total: one line for a failed host (Rust\'s words) and one for a host being read; none for ok or skipped — in Tokens and in Cost', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		for (const mode of ['tokens', 'cost'] as const) {
			await press(`usage-mode-${mode}`);
			await waitFor(() =>
				expect(notes()).toEqual([
					{ host: 'build-box', state: 'failed', text: 'Could not read build-box: Connection timed out.' },
					{ host: 'lab', state: 'pending', text: 'Reading lab…' },
				]),
			);
			const total = byId('usage-total');
			for (const note of all('usage-remote-note')) {
				expect(total.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING, `${mode}: the line is under the total`).toBeTruthy();
			}
		}
	});

	it('the numbers are still drawn when a host failed (this Mac and the others)', async () => {
		remotesAnswer = [HOSTS[1]!];
		await mountPage();
		await press('usage-mode-tokens');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toMatch(/^\d+ sessions?$/));
		expect(notes()).toHaveLength(1);
	});

	it('an answer of the old shape (no remotes): drawn as before, two environments, no line', async () => {
		remotesAnswer = undefined;
		await mountPage();
		await press('usage-mode-tokens');
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toMatch(/sessions?$/));
		expect(envOptions()).toEqual([
			['all', 'All environments'],
			['local', 'This Mac'],
		]);
		expect(all('usage-remote-note')).toHaveLength(0);
	});

	it('a host chosen stays chosen when the next answer lists it', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		await choose('usage-environment', 'ssh:build-box');
		await waitFor(() => expect((byId('usage-environment') as HTMLSelectElement).value).toBe('ssh:build-box'));
	});
});

// ---------------------------------------------------------------------------
// /code-review の見直し 2 の 1 — cached だけの問いの答えに pending があれば fetch を続ける
// ---------------------------------------------------------------------------

describe('AC-104-14 (8): a host being read after a cached-only question is read (review 2)', () => {
	it('providers: the cached answer lists a host being read → one fetch follows with the same choice', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		await press('usage-period-7d');
		const before = reports().length;
		await choose('usage-provider', 'codex');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'one fetch, not more (its answer lists the host as pending too, and is not followed)').toHaveLength(before + 2);
		expect(lastArgs(2)).toEqual([
			{ period: '7d', provider: 'codex', environment: 'all', remote: 'cached' },
			{ period: '7d', provider: 'codex', environment: 'all', remote: 'fetch' },
		]);
	});

	it('environments: the cached answer lists a host being read → one fetch follows with the same choice', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		await press('usage-period-7d');
		let before = reports().length;
		await choose('usage-environment', 'ssh:lab');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'one fetch, not more').toHaveLength(before + 2);
		expect(lastArgs(2)).toEqual([
			{ period: '7d', provider: 'all', environment: 'ssh:lab', remote: 'cached' },
			{ period: '7d', provider: 'all', environment: 'ssh:lab', remote: 'fetch' },
		]);
		before = reports().length;
		await choose('usage-environment', 'all');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports(), 'one fetch, not more').toHaveLength(before + 2);
		expect(lastArgs(2).map((a) => [a?.environment, a?.remote])).toEqual([
			['all', 'cached'],
			['all', 'fetch'],
		]);
	});

	it('no host being read (ok, failed and skipped only): cached only, for providers and environments', async () => {
		remotesAnswer = HOSTS_SETTLED;
		await mountPage();
		for (const [id, value] of [
			['usage-provider', 'claude'],
			['usage-environment', 'ssh:build-box'],
			['usage-environment', 'local'],
			['usage-environment', 'all'],
		] as const) {
			const before = reports().length;
			await choose(id, value);
			await waitFor(() => expect(reports()).toHaveLength(before + 1));
			await settled();
			expect(reports(), `${id} = ${value}: no fetch follows`).toHaveLength(before + 1);
			expect(lastArgs(1)[0]?.remote).toBe('cached');
		}
	});

	it('shown, a period and Refresh already read the hosts: a cached answer with a host being read adds no fetch', async () => {
		remotesAnswer = HOSTS;
		await mountPage();
		await waitFor(() => expect(reports()).toHaveLength(2));
		await settled();
		expect(remotesAsked(), 'shown').toEqual(['cached', 'fetch']);
		let before = reports().length;
		await press('usage-period-30d');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports().slice(before).map((c) => c.args?.remote), 'a period').toEqual(['cached', 'fetch']);
		before = reports().length;
		await press('usage-window-refresh');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(reports().slice(before).map((c) => c.args?.remote), 'Refresh').toEqual(['cached', 'refresh']);
	});

	it('the cached answer is drawn first; the fetch answer that follows redraws', async () => {
		remotesAnswer = HOSTS;
		hold = true;
		render(UsagePage, { props: { data: { theme: null } } as never });
		await waitFor(() => expect(held).toHaveLength(2));
		await release(0);
		await release(1);
		await settled();
		expect(held, 'the set of the window shown already reads the hosts').toHaveLength(2);
		await choose('usage-provider', 'codex');
		await waitFor(() => expect(held).toHaveLength(3));
		expect(held[2]!.args?.remote).toBe('cached');
		expect(held, 'the fetch waits for the cached answer').toHaveLength(3);
		await release(2, 40);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('40 sessions'));
		await waitFor(() => expect(held).toHaveLength(4));
		expect(held[3]!.args).toEqual({ ...held[2]!.args, remote: 'fetch' });
		await release(3, 41);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('41 sessions'));
		await settled();
		expect(held, 'nothing more is asked').toHaveLength(4);
	});

	it('answers of the earlier choice that come after the fetch answer are dropped', async () => {
		remotesAnswer = HOSTS;
		hold = true;
		render(UsagePage, { props: { data: { theme: null } } as never });
		await waitFor(() => expect(held).toHaveLength(2));
		await choose('usage-provider', 'codex');
		await waitFor(() => expect(held).toHaveLength(3));
		await release(2, 50);
		await waitFor(() => expect(held).toHaveLength(4));
		expect(held[3]!.args).toEqual({ period: held[2]!.args?.period, provider: 'codex', environment: 'all', remote: 'fetch' });
		await release(3, 51);
		await waitFor(() => expect(text(byId('usage-total-sessions'))).toBe('51 sessions'));
		await release(0, 70);
		await release(1, 71);
		await settled();
		expect(text(byId('usage-total-sessions')), 'the answers before codex was chosen came too late').toBe('51 sessions');
	});

	it('a host chosen, another period, then All environments: the other host is read and "Reading …" goes away', async () => {
		remotesFor = cacheLike(['mini', 'lab']);
		await mountPage();
		await waitFor(() => expect(reports()).toHaveLength(2));
		await waitFor(() => expect(notes()).toEqual([]));
		await choose('usage-environment', 'ssh:mini');
		await settled();
		let before = reports().length;
		await press('usage-period-30d');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(lastArgs(2).map((a) => [a?.environment, a?.period, a?.remote])).toEqual([
			['ssh:mini', '30d', 'cached'],
			['ssh:mini', '30d', 'fetch'],
		]);
		before = reports().length;
		await choose('usage-environment', 'all');
		await waitFor(() => expect(reports()).toHaveLength(before + 2));
		await settled();
		expect(lastArgs(2)).toEqual([
			{ period: '30d', provider: 'all', environment: 'all', remote: 'cached' },
			{ period: '30d', provider: 'all', environment: 'all', remote: 'fetch' },
		]);
		await waitFor(() => expect(notes(), 'lab was read for 30 days: no "Reading lab…" left').toEqual([]));
		expect(reports(), 'nothing more is asked').toHaveLength(before + 2);
	});
});
