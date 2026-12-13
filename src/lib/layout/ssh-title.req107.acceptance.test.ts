/**
 * 要件107 の受け入れテスト(docs/requirements/req-107.md)— ターミナルのタブで ssh しているとき、つないでいるホストの名前を
 * タブの名前と窓のタイトルに出す。この file はページ側の純関数と、見る間隔の仕組み(unit プロジェクト。AC-107-3 の名前の文字・
 * AC-107-4・AC-107-5・AC-107-6 のページ側)。タブの名前の組み立ては `tab-label.req107.acceptance.test.ts`、ページと MainArea の
 * つなぎは `ssh-title.page-wiring.req107.acceptance.test.ts`、Rust 側は `src-tauri/tests/acceptance_req107.rs`。
 *
 * ## 確定契約(公開 API。implementer はこれに従う=オーケストレーターの確定 2026-12-12・test-writer が細部を決めた)
 *
 * ```ts
 * // --- 新規 src/lib/layout/ssh-title.ts(純関数と時計の仕組みだけ。@tauri-apps を import しない) ---
 * import type { TabId } from './tabs';
 * export type SshHost = { host: string; user: string | null };        // Rust の SshHost の JSON と同じ形
 * export const SSH_POLL_INTERVAL_MS = 2000;                            // 契約1 の 5((h) 約 2 秒)
 * export const SSH_STATUS_COMMAND = 'terminal_ssh_status';
 * export function sshTabTitle(h: SshHost): string;                     // `ssh: <host>`
 * export function sshTabTooltip(h: SshHost): string;                   // `ssh: <user>@<host>`(user が null なら `ssh: <host>`)
 * export function windowTitleWithSsh(base: string, h: SshHost | null): string;   // `<base> — ssh: <host>`(Rust と同じ規則)
 * // タブ id → セッション番号(ページの terminalSessions)と、セッション番号 → ホスト(command の答え)から、タブ id → ホスト。
 * export function sshHostsByTab(
 *   sessions: ReadonlyMap<TabId, number>,
 *   hosts: Readonly<Record<number, SshHost>>
 * ): Record<TabId, SshHost>;
 * export interface SshStatusPollerDeps {
 *   query: (focused: number | null) => Promise<Record<number, SshHost>>;  // ページでは invoke(SSH_STATUS_COMMAND, { focused })
 *   onHosts: (hosts: Record<number, SshHost>) => void;                     // query の答えをそのまま渡す
 *   isVisible: () => boolean;                                              // 窓が見えているか(最小化・隠すでない)
 *   setInterval?: …; clearInterval?: …;                                    // 省略時は globalThis のもの
 * }
 * export interface SshStatusPoller {
 *   start(): void;                                   // 見える間 SSH_POLL_INTERVAL_MS ごとに query
 *   stop(): void;                                    // 以後 query しない
 *   focusChanged(focused: number | null): void;      // フォーカスのタブのセッション番号。見えていれば待たずにすぐ query
 *   visibilityChanged(): void;                       // isVisible が変わったかもしれない。見えるようになったらすぐ 1 回 query
 * }
 * export function createSshStatusPoller(deps: SshStatusPollerDeps): SshStatusPoller;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-12)
 * - 時計は deps で差し替えられる形にするが、テストは vitest の偽の時計(vi.useFakeTimers)で globalThis の setInterval を
 *   差し替えて確かめる(deps の setInterval / clearInterval は省略できる=型の決め方を implementer に残す)
 * - start() のすぐ後に 1 回見るかどうかは決めない(0 回か 1 回)。そこから 2 秒ごとに 1 回ずつ増えることを確かめる
 * - 隠れている間に focusChanged が来ても見ない(契約1 の 5「見るのは隠れていない窓だけ」)。見えるようになったときの 1 回で、
 *   そのときのフォーカスのセッション番号を渡す
 * - query が失敗(invoke の reject)しても次の周期で見続ける(止まらない・未処理の reject を出さない)
 * - `sshHostsByTab` は test-writer が足した純関数(ページがタブ id → ホストを作るところを機械で確かめるため)
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	SSH_POLL_INTERVAL_MS,
	SSH_STATUS_COMMAND,
	createSshStatusPoller,
	sshHostsByTab,
	sshTabTitle,
	sshTabTooltip,
	windowTitleWithSsh,
	type SshHost
} from './ssh-title';
import { windowTitleFor } from './title-bar';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const host = (name: string, user: string | null = null): SshHost => ({ host: name, user });

// ---------------------------------------------------------------------------
// AC-107-3(名前の文字)— 契約2 の 1・2
// ---------------------------------------------------------------------------

describe('AC-107-3 契約2: タブの名前は `ssh: <ホスト>`・説明は `ssh: <利用者>@<ホスト>`', () => {
	test('sshTabTitle はホストだけ(利用者は出さない=(g))', () => {
		expect(sshTabTitle(host('mini'))).toBe('ssh: mini');
		expect(sshTabTitle(host('mini', 'alice'))).toBe('ssh: mini');
		expect(sshTabTitle(host('[::1]'))).toBe('ssh: [::1]');
	});

	test('sshTabTooltip は利用者があれば `ssh: <利用者>@<ホスト>`、無ければ `ssh: <ホスト>`', () => {
		expect(sshTabTooltip(host('mini', 'alice'))).toBe('ssh: alice@mini');
		expect(sshTabTooltip(host('mini'))).toBe('ssh: mini');
		expect(sshTabTooltip(host('example.com', 'a@b'))).toBe('ssh: a@b@example.com');
	});
});

// ---------------------------------------------------------------------------
// AC-107-4 窓のタイトル — 契約3 の 1・2(Rust の window_title_with_ssh と同じ表)
// ---------------------------------------------------------------------------

/**
 * `src-tauri/tests/acceptance_req107.rs` の `ac107_4_window_title_with_ssh_matches_the_page` と同じ表(帯と窓の名前が同じ文字)。
 * 片方を変えるときは両方を変える。
 */
const LONG = `${'h'.repeat(64)}…`;
const WINDOW_TITLE_CASES: Array<[string, SshHost | null, string]> = [
	['product-vellis', host('mini', 'alice'), 'product-vellis — ssh: mini'],
	['product-vellis', null, 'product-vellis'],
	['vellis', host('example.com'), 'vellis — ssh: example.com'],
	['ノート', host('[::1]'), 'ノート — ssh: [::1]'],
	['notes', host(LONG), `notes — ssh: ${LONG}`]
];

describe('AC-107-4 契約3: 窓のタイトルは `<今の名前> — ssh: <ホスト>`(フォーカスのタブが ssh のときだけ)', () => {
	test.each(WINDOW_TITLE_CASES)('windowTitleWithSsh(%j, %j) = %j', (base, h, want) => {
		const got = windowTitleWithSsh(base, h);
		expect(got).toBe(want);
		expect(got).not.toContain('alice');
	});

	test('区切りは em dash(U+2014)の前後に空白 1 つ', () => {
		expect(windowTitleWithSsh('a', host('b'))).toBe('a — ssh: b');
		expect(windowTitleWithSsh('a', host('b'))).not.toContain('--');
	});

	test('今の名前は windowTitleFor のまま(後ろに足すだけ)', () => {
		expect(windowTitleWithSsh(windowTitleFor('file:///Users/a/product-vellis'), host('mini'))).toBe(
			'product-vellis — ssh: mini'
		);
		expect(windowTitleWithSsh(windowTitleFor(null), null)).toBe(windowTitleFor(null));
	});
});

// ---------------------------------------------------------------------------
// タブ id → ホスト(ページが MainArea と帯に渡すもの)
// ---------------------------------------------------------------------------

describe('sshHostsByTab: タブ id → セッション番号と、セッション番号 → ホストから、タブ id → ホスト', () => {
	test('ホストのあるセッションのタブだけが入る。知らないセッションのホストは捨てる', () => {
		const sessions = new Map<string, number>([
			['t1', 5],
			['t2', 6],
			['t3', 7]
		]);
		const hosts: Record<number, SshHost> = { 5: host('mini', 'alice'), 7: host('work'), 9: host('stray') };
		expect(sshHostsByTab(sessions, hosts)).toEqual({ t1: host('mini', 'alice'), t3: host('work') });
	});

	test('何も無ければ空', () => {
		expect(sshHostsByTab(new Map(), {})).toEqual({});
		expect(sshHostsByTab(new Map([['t1', 1]]), {})).toEqual({});
	});

	test('command の答えの JSON(キーは文字列)でも引ける', () => {
		const fromJson = JSON.parse('{"5": {"host": "mini", "user": null}}') as Record<number, SshHost>;
		expect(sshHostsByTab(new Map([['t1', 5]]), fromJson)).toEqual({ t1: host('mini') });
	});
});

// ---------------------------------------------------------------------------
// AC-107-5 見る間隔と範囲 — 契約1 の 5(偽の時計)
// ---------------------------------------------------------------------------

function setup(initiallyVisible = true) {
	let visible = initiallyVisible;
	const answers: Record<number, SshHost> = { 5: host('mini', 'alice') };
	const query = vi.fn(async (_focused: number | null) => answers);
	const onHosts = vi.fn((_hosts: Record<number, SshHost>) => {});
	const poller = createSshStatusPoller({ query, onHosts, isVisible: () => visible });
	return {
		query,
		onHosts,
		poller,
		setVisible(v: boolean) {
			visible = v;
		}
	};
}

/** 偽の時計を進め、その間の Promise も片付ける。 */
async function advance(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
}

describe('AC-107-5 契約1 の 5: 2 秒ごと・隠れた窓は見ない・フォーカスのタブが替わるとすぐ見る', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test('定数: 間隔は 2000 ms・command の名前は terminal_ssh_status', () => {
		expect(SSH_POLL_INTERVAL_MS).toBe(2000);
		expect(SSH_STATUS_COMMAND).toBe('terminal_ssh_status');
	});

	test('見えている間は 2 秒ごとに 1 回見る(2 秒より前には次を見ない)', async () => {
		const { query, poller } = setup(true);
		poller.start();
		await advance(0);
		const c0 = query.mock.calls.length;
		expect(c0).toBeLessThanOrEqual(1);
		await advance(SSH_POLL_INTERVAL_MS - 1);
		expect(query).toHaveBeenCalledTimes(c0);
		await advance(1);
		expect(query).toHaveBeenCalledTimes(c0 + 1);
		await advance(SSH_POLL_INTERVAL_MS);
		expect(query).toHaveBeenCalledTimes(c0 + 2);
		await advance(SSH_POLL_INTERVAL_MS * 3);
		expect(query).toHaveBeenCalledTimes(c0 + 5);
		poller.stop();
	});

	test('答えは onHosts にそのまま渡る', async () => {
		const { query, onHosts, poller } = setup(true);
		poller.start();
		await advance(SSH_POLL_INTERVAL_MS);
		expect(query).toHaveBeenCalled();
		expect(onHosts).toHaveBeenCalled();
		expect(onHosts.mock.calls.at(-1)?.[0]).toEqual({ 5: host('mini', 'alice') });
		poller.stop();
	});

	test('隠れている間は見ない。見えるようになったら待たずに 1 回見て、そこから 2 秒ごと', async () => {
		const { query, poller, setVisible } = setup(false);
		poller.start();
		await advance(SSH_POLL_INTERVAL_MS * 5);
		expect(query).not.toHaveBeenCalled();

		setVisible(true);
		poller.visibilityChanged();
		await advance(0);
		expect(query).toHaveBeenCalledTimes(1);
		await advance(SSH_POLL_INTERVAL_MS);
		expect(query).toHaveBeenCalledTimes(2);
		poller.stop();
	});

	test('見えていた窓が隠れたら、それからは見ない', async () => {
		const { query, poller, setVisible } = setup(true);
		poller.start();
		await advance(SSH_POLL_INTERVAL_MS);
		const before = query.mock.calls.length;
		expect(before).toBeGreaterThanOrEqual(1);

		setVisible(false);
		poller.visibilityChanged();
		await advance(SSH_POLL_INTERVAL_MS * 5);
		expect(query).toHaveBeenCalledTimes(before);
		poller.stop();
	});

	test('フォーカスのタブが替わったら待たずにすぐ見る(そのセッションの番号を渡す)。以後の周期も同じ番号', async () => {
		const { query, poller } = setup(true);
		poller.start();
		await advance(0);
		const c0 = query.mock.calls.length;

		poller.focusChanged(7);
		await advance(0);
		expect(query).toHaveBeenCalledTimes(c0 + 1);
		expect(query.mock.calls.at(-1)?.[0]).toBe(7);

		await advance(SSH_POLL_INTERVAL_MS);
		expect(query.mock.calls.length).toBeGreaterThan(c0 + 1);
		expect(query.mock.calls.at(-1)?.[0]).toBe(7);

		const c1 = query.mock.calls.length;
		poller.focusChanged(null);
		await advance(0);
		expect(query).toHaveBeenCalledTimes(c1 + 1);
		expect(query.mock.calls.at(-1)?.[0]).toBeNull();
		poller.stop();
	});

	test('隠れている間にフォーカスが替わっても見ない。見えるようになったときに、そのときの番号で見る', async () => {
		const { query, poller, setVisible } = setup(false);
		poller.start();
		poller.focusChanged(3);
		await advance(SSH_POLL_INTERVAL_MS * 2);
		expect(query).not.toHaveBeenCalled();

		setVisible(true);
		poller.visibilityChanged();
		await advance(0);
		expect(query).toHaveBeenCalledTimes(1);
		expect(query.mock.calls[0][0]).toBe(3);
		poller.stop();
	});

	test('stop の後は、時間がたっても・フォーカスや見え方が変わっても見ない', async () => {
		const { query, poller, setVisible } = setup(true);
		poller.start();
		await advance(SSH_POLL_INTERVAL_MS);
		poller.stop();
		const stopped = query.mock.calls.length;

		await advance(SSH_POLL_INTERVAL_MS * 5);
		poller.focusChanged(9);
		setVisible(false);
		poller.visibilityChanged();
		setVisible(true);
		poller.visibilityChanged();
		await advance(SSH_POLL_INTERVAL_MS * 2);
		expect(query).toHaveBeenCalledTimes(stopped);
	});

	test('聞けなかった回(reject)があっても、次の周期でまた見る', async () => {
		let n = 0;
		const query = vi.fn(async (_focused: number | null): Promise<Record<number, SshHost>> => {
			n += 1;
			if (n === 1) throw new Error('the window was closing');
			return {};
		});
		const poller = createSshStatusPoller({ query, onHosts: () => {}, isVisible: () => true });
		poller.start();
		poller.focusChanged(1);
		await advance(0);
		const after = query.mock.calls.length;
		expect(after).toBeGreaterThanOrEqual(1);
		await advance(SSH_POLL_INTERVAL_MS);
		expect(query.mock.calls.length).toBeGreaterThan(after);
		poller.stop();
	});
});

// ---------------------------------------------------------------------------
// AC-107-4・5 問い合わせは 1 本ずつ(仕上げの確かめ 19eabc28: /code-review の 1)
// ---------------------------------------------------------------------------
//
// Rust の terminal_ssh_status は呼ばれるたびに窓の名前を書く(set_title)。2 本が同時に走ると、後から出した回の書き込みが
// 先に出した回の書き込みに追い越され、帯(最後の答え)と窓の名前(最後に書いた回)がずれる(契約3 の 2)。直し方はページの側:
// 答えが返る前に次の問い合わせ(focusChanged・周期・visibilityChanged)が来たら、同時に 2 本目を出さず、今のが返った(か
// 失敗した)あとで、そのときの最新の focused で 1 回だけ聞く。Rust に渡すのはセッションの番号だけのまま(契約4 の 2)。

/** 答えを手で決める query。いま答えを待っている本数と、同時に待った本数の最大も数える。 */
function manualQuery() {
	type Pending = {
		focused: number | null;
		resolve: (h: Record<number, SshHost>) => void;
		reject: (e: unknown) => void;
	};
	const pending: Pending[] = [];
	const calls: Array<number | null> = [];
	let inFlight = 0;
	let maxInFlight = 0;
	const query = (focused: number | null) =>
		new Promise<Record<number, SshHost>>((resolve, reject) => {
			calls.push(focused);
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			const done = () => {
				inFlight -= 1;
			};
			pending.push({
				focused,
				resolve: (h) => {
					done();
					resolve(h);
				},
				reject: (e) => {
					done();
					reject(e);
				}
			});
		});
	return {
		query,
		calls,
		get inFlight() {
			return inFlight;
		},
		get maxInFlight() {
			return maxInFlight;
		},
		/** 最も古い、まだ答えていない問い合わせ。 */
		oldest(): Pending {
			const p = pending.shift();
			if (!p) throw new Error('no query is waiting for its answer');
			return p;
		}
	};
}

describe('AC-107-4・5 問い合わせは 1 本ずつ: 答えが返る前の次の問い合わせは、返ったあとに最新の focused で 1 回だけ', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	function make(visible = true) {
		let shown = visible;
		const q = manualQuery();
		const onHosts = vi.fn((_hosts: Record<number, SshHost>) => {});
		const poller = createSshStatusPoller({ query: q.query, onHosts, isVisible: () => shown });
		return {
			q,
			onHosts,
			poller,
			setVisible(v: boolean) {
				shown = v;
			}
		};
	}

	test('答えを待っている間の focusChanged は 2 本目を出さない。返ったら、最後の focused で 1 回だけ聞く', async () => {
		const { q, onHosts, poller } = make();
		poller.start();
		poller.focusChanged(5);
		await advance(0);
		// start と focusChanged(5) のどちらが先の 1 本でも、答えを待つのは 1 本だけ。
		expect(q.inFlight).toBe(1);
		const first = q.calls.length;
		expect(first).toBe(1);

		poller.focusChanged(7);
		poller.focusChanged(9);
		await advance(0);
		expect(q.calls.length, 'no second query while the first waits for its answer').toBe(first);
		expect(q.inFlight).toBe(1);

		q.oldest().resolve({ 5: host('mini') });
		await advance(0);
		expect(q.calls.length, 'one follow-up query after the answer').toBe(first + 1);
		expect(q.calls.at(-1), 'the follow-up carries the latest focused (9), not 7').toBe(9);
		expect(q.inFlight).toBe(1);

		q.oldest().resolve({ 9: host('work') });
		await advance(0);
		expect(onHosts.mock.calls.at(-1)?.[0], 'onHosts gets the answer of the last query sent').toEqual({ 9: host('work') });
		expect(q.calls.length, 'nothing more is pending: no extra query').toBe(first + 1);
		expect(q.inFlight).toBe(0);
		poller.stop();
	});

	test('答えを待っている間に周期が何回来ても 2 本目を出さない。返ったら 1 回だけ聞き、また 2 秒ごとに戻る', async () => {
		const { q, poller } = make();
		poller.start();
		poller.focusChanged(3);
		await advance(0);
		const first = q.calls.length;
		expect(q.inFlight).toBe(1);

		await advance(SSH_POLL_INTERVAL_MS * 4);
		expect(q.calls.length, 'the ticks while waiting do not send a second query').toBe(first);
		expect(q.inFlight).toBe(1);

		q.oldest().resolve({});
		await advance(0);
		expect(q.calls.length, 'the missed ticks become one query after the answer').toBe(first + 1);
		expect(q.calls.at(-1)).toBe(3);

		q.oldest().resolve({});
		await advance(SSH_POLL_INTERVAL_MS);
		expect(q.calls.length, 'the 2 s period goes on once the queries are answered').toBeGreaterThanOrEqual(first + 2);
		expect(q.calls.at(-1)).toBe(3);
		expect(q.maxInFlight).toBe(1);
		poller.stop();
	});

	test('答えを待っている間の visibilityChanged(隠れて・また見えた)も 2 本目を出さない', async () => {
		const { q, poller, setVisible } = make();
		poller.start();
		poller.focusChanged(1);
		await advance(0);
		expect(q.inFlight).toBe(1);
		const first = q.calls.length;

		setVisible(false);
		poller.visibilityChanged();
		poller.focusChanged(4);
		setVisible(true);
		poller.visibilityChanged();
		await advance(0);
		expect(q.calls.length, 'no second query while the first waits for its answer').toBe(first);

		q.oldest().resolve({});
		await advance(0);
		expect(q.calls.length).toBe(first + 1);
		expect(q.calls.at(-1)).toBe(4);
		expect(q.maxInFlight).toBe(1);
		poller.stop();
	});

	test('答えが失敗(reject)しても、待っていた問い合わせは最新の focused で 1 回聞く', async () => {
		const { q, poller } = make();
		poller.start();
		poller.focusChanged(5);
		await advance(0);
		poller.focusChanged(6);
		await advance(0);
		const first = q.calls.length;
		expect(q.inFlight).toBe(1);

		q.oldest().reject(new Error('the window was closing'));
		await advance(0);
		expect(q.calls.length).toBe(first + 1);
		expect(q.calls.at(-1)).toBe(6);
		expect(q.maxInFlight).toBe(1);
		poller.stop();
	});

	test('答えを待っている間に窓が隠れたら、返ったあとも聞かない。見えるようになったら最新の focused で 1 回', async () => {
		const { q, poller, setVisible } = make();
		poller.start();
		poller.focusChanged(1);
		await advance(0);
		const first = q.calls.length;
		expect(q.inFlight).toBe(1);
		poller.focusChanged(8);
		setVisible(false);
		poller.visibilityChanged();
		await advance(0);

		q.oldest().resolve({});
		await advance(SSH_POLL_INTERVAL_MS * 3);
		expect(q.calls.length, 'a hidden window is not looked at (契約1 の 5)').toBe(first);

		setVisible(true);
		poller.visibilityChanged();
		await advance(0);
		expect(q.calls.length).toBe(first + 1);
		expect(q.calls.at(-1)).toBe(8);
		expect(q.maxInFlight).toBe(1);
		poller.stop();
	});

	test('答えを待っている間に stop したら、返ったあとも聞かず、答えも渡さない', async () => {
		const { q, onHosts, poller } = make();
		poller.start();
		poller.focusChanged(1);
		await advance(0);
		const first = q.calls.length;
		expect(q.inFlight).toBe(1);
		poller.focusChanged(2);
		poller.stop();

		q.oldest().resolve({ 2: host('mini') });
		await advance(SSH_POLL_INTERVAL_MS * 3);
		expect(q.calls.length).toBe(first);
		expect(onHosts).not.toHaveBeenCalled();
	});

	test('どんな順で来ても、答えを待つ問い合わせは同時に 1 本まで。最後に渡る答えは最後に出した問い合わせのもの', async () => {
		const { q, onHosts, poller, setVisible } = make();
		poller.start();
		const steps: Array<() => void> = [
			() => poller.focusChanged(1),
			() => poller.focusChanged(2),
			() => {
				setVisible(false);
				poller.visibilityChanged();
			},
			() => {
				setVisible(true);
				poller.visibilityChanged();
			},
			() => poller.focusChanged(null),
			() => poller.focusChanged(3)
		];
		for (const [i, step] of steps.entries()) {
			step();
			await advance(SSH_POLL_INTERVAL_MS / 2);
			expect(q.inFlight, `at most one query waits for its answer (after step ${i})`).toBeLessThanOrEqual(1);
			// 1 つおきに、いちばん古い問い合わせに答える(答えの前後に次の問い合わせが重なる形を作る)。
			if (i % 2 === 1 && q.inFlight === 1) {
				const p = q.oldest();
				p.resolve({ [p.focused ?? 0]: host(`h${p.focused}`) });
				await advance(0);
			}
		}
		// 残りを全部答える。
		for (let i = 0; i < 10 && q.inFlight > 0; i++) {
			const p = q.oldest();
			p.resolve({ [p.focused ?? 0]: host(`h${p.focused}`) });
			await advance(0);
		}
		expect(q.maxInFlight).toBe(1);
		expect(q.calls.at(-1), 'the last query carries the latest focused').toBe(3);
		expect(onHosts.mock.calls.at(-1)?.[0]).toEqual({ 3: host('h3') });
		poller.stop();
	});
});

// ---------------------------------------------------------------------------
// AC-107-4・5 onHosts が投げても止まらない(仕上げの確かめ dc5cfa05: /code-review の 2)
// ---------------------------------------------------------------------------
//
// 問い合わせを 1 本ずつにしたので、答えを受けた道で deps.onHosts が例外を投げて busy が戻らないと、その窓では以後の周期・
// focusChanged・visibilityChanged がすべて印を立てるだけになり、ssh の名前の更新が止まる。onHosts が投げても、その回は
// 終わったものとして扱い(待っていた問い合わせは最新の focused で聞き)、2 秒ごとの周期も focusChanged もそのまま続ける。
// 投げた例外を未処理の reject として外に出さない(`try { onHosts } finally { settle() }` だけでは then の返す Promise が
// reject されて未処理になるので、例外は ssh-title.ts の中で受け止める)。
// 答えが返らない(Promise が settle しない)場合の時間切れは足さない(Tauri の invoke は必ず返る=test-writer の判断)。

/** テストの間に出た未処理の reject を集める(偽の時計を戻し、本物の時計を 2 回回してから見る)。 */
function collectUnhandledRejections() {
	const seen: unknown[] = [];
	const onRejection = (reason: unknown) => {
		seen.push(reason);
	};
	process.on('unhandledRejection', onRejection);
	return {
		async settle(): Promise<unknown[]> {
			vi.useRealTimers();
			await new Promise((r) => setTimeout(r, 0));
			await new Promise((r) => setTimeout(r, 0));
			process.off('unhandledRejection', onRejection);
			return seen;
		},
		dispose() {
			process.off('unhandledRejection', onRejection);
		}
	};
}

describe('AC-107-4・5 onHosts が投げても、その後の問い合わせ(周期・focusChanged)は止まらない', () => {
	let rejections: ReturnType<typeof collectUnhandledRejections>;
	beforeEach(() => {
		rejections = collectUnhandledRejections();
		vi.useFakeTimers();
	});
	afterEach(() => {
		rejections.dispose();
		vi.useRealTimers();
	});

	test('onHosts が 1 回投げたあとも、2 秒ごとの問い合わせと focusChanged の問い合わせが続き、答えも渡り続ける', async () => {
		const answers: Record<number, SshHost> = { 5: host('mini', 'alice') };
		const query = vi.fn(async (_focused: number | null) => answers);
		let thrown = 0;
		const onHosts = vi.fn((_hosts: Record<number, SshHost>) => {
			if (thrown === 0) {
				thrown += 1;
				throw new Error('a page handler failed once');
			}
		});
		const poller = createSshStatusPoller({ query, onHosts, isVisible: () => true });
		poller.start();
		poller.focusChanged(5);
		await advance(0);
		expect(onHosts, 'the first answer reached onHosts').toHaveBeenCalled();
		expect(thrown, 'and onHosts threw').toBe(1);
		const c0 = query.mock.calls.length;
		expect(c0).toBeGreaterThanOrEqual(1);

		await advance(SSH_POLL_INTERVAL_MS);
		expect(query.mock.calls.length, 'the 2 s period goes on after onHosts threw').toBe(c0 + 1);
		await advance(SSH_POLL_INTERVAL_MS * 2);
		expect(query.mock.calls.length, 'and keeps going').toBe(c0 + 3);

		const c1 = query.mock.calls.length;
		poller.focusChanged(7);
		await advance(0);
		expect(query.mock.calls.length, 'focusChanged asks at once after onHosts threw').toBe(c1 + 1);
		expect(query.mock.calls.at(-1)?.[0]).toBe(7);

		expect(onHosts.mock.calls.length, 'the later answers reach onHosts').toBeGreaterThan(1);
		expect(onHosts.mock.calls.at(-1)?.[0]).toEqual(answers);
		poller.stop();

		expect(await rejections.settle(), 'the error of onHosts is not left as an unhandled rejection').toEqual([]);
	});

	test('答えを待つ間に来た focusChanged は、onHosts が投げても、返ったあとに最新の focused で 1 回聞く', async () => {
		const q = manualQuery();
		let thrown = 0;
		const onHosts = vi.fn((_hosts: Record<number, SshHost>) => {
			if (thrown === 0) {
				thrown += 1;
				throw new Error('a page handler failed once');
			}
		});
		const poller = createSshStatusPoller({ query: q.query, onHosts, isVisible: () => true });
		poller.start();
		poller.focusChanged(1);
		await advance(0);
		expect(q.inFlight).toBe(1);
		const first = q.calls.length;

		poller.focusChanged(4);
		poller.focusChanged(6);
		await advance(0);
		expect(q.calls.length, 'no second query while the first waits').toBe(first);

		q.oldest().resolve({ 1: host('mini') });
		await advance(0);
		expect(thrown, 'onHosts got the answer and threw').toBe(1);
		expect(q.calls.length, 'the waiting query is sent although onHosts threw').toBe(first + 1);
		expect(q.calls.at(-1), 'with the latest focused').toBe(6);

		q.oldest().resolve({ 6: host('work') });
		await advance(0);
		expect(onHosts.mock.calls.at(-1)?.[0], 'the next answer reaches onHosts').toEqual({ 6: host('work') });
		expect(q.inFlight).toBe(0);

		await advance(SSH_POLL_INTERVAL_MS);
		expect(q.calls.length, 'the 2 s period goes on').toBeGreaterThanOrEqual(first + 2);
		q.oldest().resolve({});
		await advance(0);
		expect(q.maxInFlight).toBe(1);
		poller.stop();

		expect(await rejections.settle(), 'the error of onHosts is not left as an unhandled rejection').toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-107-6 不変(ページ側)— 契約5 の 1・2
// ---------------------------------------------------------------------------

describe('AC-107-6 契約5: windowTitleFor の答えは変わらない・名前は保存しない', () => {
	test.each([
		[null, 'vellis'],
		['file:///Users/a/product-vellis', 'product-vellis'],
		['file:///Users/a/product-vellis/', 'product-vellis'],
		['ssh://alice@mini:2222/home/alice/notes', 'notes'],
		['ssh://mini/', 'vellis'],
		['/Users/a/docs', 'docs'],
		['file:///', 'vellis']
	])('windowTitleFor(%j) = %j(Rust の derive_window_title と同じ代表の値)', (root, want) => {
		expect(windowTitleFor(root)).toBe(want);
	});

	test('ssh-title.ts は純関数と時計だけ: Tauri を import しない・保存しない', () => {
		const src = readFileSync(resolve(__dirname, 'ssh-title.ts'), 'utf-8');
		expect(src).not.toMatch(/@tauri-apps\//);
		expect(src).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/);
	});
});
