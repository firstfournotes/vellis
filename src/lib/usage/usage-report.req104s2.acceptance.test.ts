/**
 * 要件104 ステージ2(リモートのマシンの記録=追補a の A7・AC-104-14 の 8)の受け入れテスト(TS の純関数)— Usage の窓の環境の選びと、
 * リモートのホストの状態の 1 行。unit プロジェクト。窓の振る舞い(呼び方・描き方)は
 * src/components/usage/UsageWindowPage.req104s2.wiring.test.ts、Rust の側は src-tauri/tests/acceptance_req104_remote_*.rs。
 *
 * ## 実装への約束(test-writer 2026-12-14。implementer はこれに従う)
 *
 * `src/lib/usage/usage-report.ts` に足すもの(今の名前は変えない。USAGE_ENVIRONMENTS は今のまま 'all'・'local' の 2 つ)
 * ```ts
 * export type EnvironmentFilter = 'all' | 'local' | `ssh:${string}`;
 * export type RemoteMode = 'cached' | 'fetch' | 'refresh';             // usage_report の引数 `remote`
 * export type RemoteState = 'ok' | 'pending' | 'failed' | 'skipped';
 * export interface RemoteStatus { host: string; state: RemoteState; message: string | null; fetched_at_ms: number | null }
 * export interface UsageReport { …今まで…; remotes?: RemoteStatus[] }  // Rust はいつも返す。古い形(remotes が無い答え)も読める
 * export function environmentOptions(report: UsageReport | null): Array<{ value: EnvironmentFilter; label: string }>;
 *   // 'All environments'・'This Mac' のあとに report.remotes の順でホストごと { value: `ssh:${host}`, label: host }(同じホストは 1 回)
 * export interface RemoteNote { host: string; state: 'failed' | 'pending'; text: string }
 * export function remoteNotes(report: UsageReport | null): RemoteNote[];
 *   // remotes の順に failed → text = message(無ければ `Could not read ${host}.`)・pending → `Reading ${host}…`。ok・skipped は出さない
 * export function isUsageReport(value: unknown): value is UsageReport;
 *   // 今までの判定に加え、remotes があるなら配列で、各要素が { host: string(空でない), state: 4 つのどれか } のときだけ true
 * ```
 *
 * ## 赤の源
 * `environmentOptions`・`remoteNotes` が無いので呼び出しで赤(未実装)。`isUsageReport` は remotes を見ないので壊れた remotes で赤。
 *
 * ## 判断の記録(test-writer 2026-12-14)
 * - 環境の選びの元は Rust の答えの `remotes`(設定のホストの全部が、local のときも skipped で並ぶ)。TS は設定を読まない(Usage の窓は capability が無い)
 * - pending の 1 行は `Reading <host>…`(省略の記号は既存の `Reading the records…` と同じ U+2026)
 * - failed の文は Rust が作る(`Could not read <host>: …`)。TS はそのまま出す。無いときだけ `Could not read <host>.`
 */
import { describe, expect, it } from 'vitest';

import * as usage from './usage-report';
import type { UsageReport } from './usage-report';

type Status = { host: string; state: string; message: string | null; fetched_at_ms: number | null };

const api = usage as unknown as {
	environmentOptions?: (report: UsageReport | null) => Array<{ value: string; label: string }>;
	remoteNotes?: (report: UsageReport | null) => Array<{ host: string; state: string; text: string }>;
	isUsageReport: (value: unknown) => boolean;
	USAGE_ENVIRONMENTS: ReadonlyArray<{ value: string; label: string }>;
};

function environmentOptions(report: UsageReport | null) {
	expect(typeof api.environmentOptions, 'usage-report.ts exports environmentOptions').toBe('function');
	return api.environmentOptions!(report);
}

function remoteNotes(report: UsageReport | null) {
	expect(typeof api.remoteNotes, 'usage-report.ts exports remoteNotes').toBe('function');
	return api.remoteNotes!(report);
}

function report(remotes?: Status[]): UsageReport {
	const zero = { sessions: 0, input: 0, cache_write: 0, cache_read: 0, output: 0, processed: 0, cached_input: 0, uncached_input: 0, cost_usd: 0, cache_savings_usd: 0 };
	const base = {
		period: '7d',
		provider: 'all',
		environment: 'all',
		start_ms: 0,
		end_ms: 1,
		bucket: 'day',
		total: zero,
		providers: [],
		series: [],
		models: [],
		unpriced_models: false,
		prices_as_of: '2026-11-03',
	};
	return (remotes === undefined ? base : { ...base, remotes }) as unknown as UsageReport;
}

const S = (host: string, state: string, message: string | null = null): Status => ({ host, state, message, fetched_at_ms: state === 'ok' || state === 'failed' ? 1_796_000_000_000 : null });

describe('AC-104-14 (8): the environments of the Usage window', () => {
	it('All environments and This Mac first, then each host of the answer as ssh:<host>, in the answer\'s order', () => {
		const r = report([S('mini', 'ok'), S('build-box', 'failed', 'Could not read build-box: Connection timed out.'), S('lab', 'pending'), S('old', 'skipped')]);
		expect(environmentOptions(r)).toEqual([
			{ value: 'all', label: 'All environments' },
			{ value: 'local', label: 'This Mac' },
			{ value: 'ssh:mini', label: 'mini' },
			{ value: 'ssh:build-box', label: 'build-box' },
			{ value: 'ssh:lab', label: 'lab' },
			{ value: 'ssh:old', label: 'old' },
		]);
	});

	it('no answer yet, an answer of the old shape (no remotes) or no hosts: the two of stage 1', () => {
		const two = [
			{ value: 'all', label: 'All environments' },
			{ value: 'local', label: 'This Mac' },
		];
		expect(environmentOptions(null)).toEqual(two);
		expect(environmentOptions(report())).toEqual(two);
		expect(environmentOptions(report([]))).toEqual(two);
		expect(api.USAGE_ENVIRONMENTS, 'the fixed two stay as they are').toEqual(two);
	});

	it('a host listed twice is offered once', () => {
		const values = environmentOptions(report([S('mini', 'ok'), S('mini', 'ok')])).map((o) => o.value);
		expect(values).toEqual(['all', 'local', 'ssh:mini']);
	});
});

describe('AC-104-14 (8): the line under the total for a host that failed or is being read', () => {
	it('failed: Rust\'s line as it is; pending: Reading <host>…; ok and skipped: nothing', () => {
		const r = report([
			S('mini', 'ok'),
			S('build-box', 'failed', 'Could not read build-box: Connection timed out.'),
			S('lab', 'pending'),
			S('old', 'skipped'),
		]);
		expect(remoteNotes(r)).toEqual([
			{ host: 'build-box', state: 'failed', text: 'Could not read build-box: Connection timed out.' },
			{ host: 'lab', state: 'pending', text: 'Reading lab…' },
		]);
	});

	it('a failed host without a line still says so; no answer or the old shape gives nothing', () => {
		expect(remoteNotes(report([S('mini', 'failed', null)]))).toEqual([{ host: 'mini', state: 'failed', text: 'Could not read mini.' }]);
		expect(remoteNotes(null)).toEqual([]);
		expect(remoteNotes(report())).toEqual([]);
	});
});

describe('AC-104-14 (8): isUsageReport reads the hosts too, and the old shape still passes', () => {
	it('with or without remotes', () => {
		expect(api.isUsageReport(report())).toBe(true);
		expect(api.isUsageReport(report([]))).toBe(true);
		expect(api.isUsageReport(report([S('mini', 'ok'), S('lab', 'pending')]))).toBe(true);
	});

	it('remotes of another shape are not a report', () => {
		const broken = (remotes: unknown) => ({ ...(report() as unknown as Record<string, unknown>), remotes });
		expect(api.isUsageReport(broken('mini'))).toBe(false);
		expect(api.isUsageReport(broken({ host: 'mini', state: 'ok' }))).toBe(false);
		expect(api.isUsageReport(broken([null]))).toBe(false);
		expect(api.isUsageReport(broken([{ host: 'mini' }]))).toBe(false);
		expect(api.isUsageReport(broken([{ host: 'mini', state: 'gone' }]))).toBe(false);
		expect(api.isUsageReport(broken([{ host: '', state: 'ok' }]))).toBe(false);
		expect(api.isUsageReport(broken([{ host: 7, state: 'ok' }]))).toBe(false);
	});
});
