/**
 * Issue #1036 の受け入れテスト — 砂場(偽の道具で運転手 `scripts/gate-device/req74-gate.sh` を回すテスト)に渡すポートを、
 * 空きを確かめてから選ぶ共通の部品と、運転手の失敗の文を切らずに作る部品
 *
 * ## 何が起きたか(Issue #1036)
 * dev-release のワークフローで `src/lib/issue824-ime-gate.acceptance.test.ts` の 1 件(段 diag)が
 * 「the run did not reach the spec (run_spec refused before wdio started; see stderr)」で落ち、流し直すと通った。
 * - 砂場のポートは `47_000 + Math.floor(Math.random() * 2_000) * 2`(と +1)= 47000〜50999 で、空きを確かめていなかった。
 *   macOS が自動で割り当てる範囲(49152〜65535)と重なるので、そのとき別のプロセスが LISTEN していたポートに当たると、
 *   運転手の `run_spec` が wdio の前に断る(`lsof -nP -iTCP:<port> -sTCP:LISTEN` が当たる → 「port N is in use; refusing」)
 * - 失敗の文は `r.stderr.slice(-600)` で頭が切れ、「port N is in use; refusing」の行が見えなかった
 *
 * ## 部品の契約(このテストが決める。実装= `tests/support/gate-sandbox-kit.ts`。テストではないモジュール 1 つ)
 * 置き場所の理由: `src/lib/*.test.ts`(`../../tests/support/gate-sandbox-kit`)と `private-tests/*.test.ts`
 * (`../tests/support/gate-sandbox-kit`)の両方から import できる・vitest の include(`src/**`・`private-tests/**` の
 * `*.{test,spec}.ts`)に拾われない・`pnpm check` の対象に入る(`.svelte-kit/tsconfig.json` の include `../tests/**\/*.ts`。
 * `tests/e2e/**` は `tsconfig.json` の exclude に入っているので、そこには置かない)・公開側にも出る(`tests/`)。
 *
 * - `SANDBOX_PORT_MIN` / `SANDBOX_PORT_MAX`(両端を含む): 既定の候補の範囲。OS が自動で割り当てる範囲
 *   (macOS・IANA 49152〜65535、Linux の既定 32768〜60999)の外で、実機のゲートの既定のポート(4444〜4945 のあたり)とも
 *   重ならない。1024 以上。推奨= 20000〜29999
 * - `SANDBOX_PORT_TRIES`: 既定で試す候補の数(4 以上)
 * - `sandboxPortCandidates(): number[]`: 既定の候補。`SANDBOX_PORT_TRIES` 個・互いに違う・範囲の中の整数・呼ぶたびに
 *   乱数で変わる(並んで走るテストのファイルどうしが同じポートを選びにくくする)
 * - `isPortListening(port): boolean`: 運転手と同じ基準。PATH の `lsof` を `-nP -iTCP:<port> -sTCP:LISTEN` で呼び、
 *   終了コード 0 のときだけ「使用中」。同期
 * - `pickSandboxPorts(candidates = sandboxPortCandidates()): { proxy, native }`: 候補を並びの順に `isPortListening` で
 *   確かめ、使用中のものを飛ばして、最初の空きを proxy、次の(proxy と違う)空きを native にする。同期。
 *   候補を全部試しても空きが 2 つ無ければ throw する(Error の文に、試したポートが全部入る)。使用中のポートは返さない
 * - `driverFailure({ status, stderr }): string`: 運転手を回した結果の失敗の文。`status <N>` と stderr の全文
 *   (切らない)が入る
 *
 * ## 判定の仕方
 * - 本当に塞ぐ: 127.0.0.1 のソケットを 1〜2 個 LISTEN にして(ポートは OS に任せる= port 0)、候補の並びの頭に置く。
 *   塞いだソケットは、それぞれのテストの終わり(afterEach)で必ず閉じる
 * - 基準: PATH の先頭に偽の `lsof`(呼ばれた引数を記録して、決めた終了コードで終わる)を置いて、引数と終了コードの
 *   読み方を見る(PATH は afterEach で戻す。一時フォルダは afterAll で消す)
 * - AC5(`issue824-ime-gate.acceptance.test.ts` が部品を使う): ソースの走査(コメント行を除く)
 * - AC6 (b)(塞いだポートを本物の運転手に渡す)は、砂場のある `issue824-ime-gate.acceptance.test.ts` の側に置いた
 *
 * ## 実装の前に赤になる理由
 * `tests/support/gate-sandbox-kit.ts` が無い(import が解決できず、このファイルの全件が落ちる)
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { platform, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
	driverFailure,
	isPortListening,
	pickSandboxPorts,
	SANDBOX_PORT_MAX,
	SANDBOX_PORT_MIN,
	SANDBOX_PORT_TRIES,
	sandboxPortCandidates,
	type SandboxPorts,
} from '../../tests/support/gate-sandbox-kit';

const repoRoot = resolve(__dirname, '../..');
const kitPath = join(repoRoot, 'tests', 'support', 'gate-sandbox-kit.ts');
const issue824Test = join(repoRoot, 'src', 'lib', 'issue824-ime-gate.acceptance.test.ts');

/** JS / TS のコメント行(`//`・`*`・`/*` で始まる行)と空行を除いた行。 */
const codeLines = (src: string) => src.split('\n').filter((l) => l.trim() !== '' && !/^\s*(\/\/|\*|\/\*)/.test(l));

/** 実機のゲートと E2E が既定で使うポート(scripts/e2e.sh・scripts/gate-device/*.sh の既定値)。 */
const GATE_DEFAULT_PORTS = [4444, 4445, 4544, 4545, 4644, 4645, 4745, 4746, 4845, 4945];
/** OS が自動で割り当てる範囲のうち、決まって知られているもの(両端を含む)。 */
const KNOWN_EPHEMERAL_RANGES = [
	{ name: 'IANA / macOS (49152-65535)', first: 49_152, last: 65_535 },
	{ name: 'Linux default (32768-60999)', first: 32_768, last: 60_999 },
];

/** この機械の OS が自動で割り当てる範囲(読めなければ null)。 */
function osEphemeralRange(): { first: number; last: number } | null {
	const pair = (text: string) => {
		const nums = text.split(/\s+/).filter(Boolean).map(Number);
		return nums.length === 2 && nums.every((n) => Number.isInteger(n) && n > 0) ? { first: nums[0]!, last: nums[1]! } : null;
	};
	if (platform() === 'darwin') {
		const r = spawnSync('sysctl', ['-n', 'net.inet.ip.portrange.first', 'net.inet.ip.portrange.last'], { encoding: 'utf8' });
		return r.status === 0 ? pair(r.stdout ?? '') : null;
	}
	const linux = '/proc/sys/net/ipv4/ip_local_port_range';
	return existsSync(linux) ? pair(readFileSync(linux, 'utf8')) : null;
}

// ───────────────────────── 本当に塞ぐ(127.0.0.1 の LISTEN)─────────────────────────

const servers: Server[] = [];
/** 127.0.0.1 の空きポート(OS に任せる)を LISTEN にして、そのポートを返す。afterEach が閉じる。 */
async function listenOnLoopback(): Promise<number> {
	const server = createServer();
	servers.push(server);
	await new Promise<void>((done, fail) => {
		server.once('error', fail);
		server.listen(0, '127.0.0.1', () => done());
	});
	const addr = server.address();
	if (addr === null || typeof addr === 'string') throw new Error('the listening socket has no port');
	return addr.port;
}
async function closeAll(): Promise<void> {
	for (const server of servers.splice(0)) {
		await new Promise<void>((done) => {
			if (!server.listening) done();
			else server.close(() => done());
		});
	}
}
afterEach(closeAll);

/** 既定の候補から、いま空いているものを n 個(互いに違う)。 */
function freePorts(n: number): number[] {
	const out: number[] = [];
	for (let round = 0; round < 10 && out.length < n; round++) {
		for (const p of sandboxPortCandidates()) {
			if (out.length < n && !out.includes(p) && !isPortListening(p)) out.push(p);
		}
	}
	if (out.length < n) throw new Error(`no ${n} free ports among the default candidates`);
	return out;
}

/** 文の中の 4〜5 桁の数(= ポートの番号)。 */
const portsNamedIn = (text: string) => (text.match(/\b\d{4,5}\b/g) ?? []).map(Number);
/** throw された Error の文(throw されなければ null)。 */
function thrownMessage(run: () => SandboxPorts): string | null {
	try {
		run();
	} catch (e) {
		return e instanceof Error ? e.message : String(e);
	}
	return null;
}

// ───────────────────────── AC1: 候補の範囲 ─────────────────────────

describe('Issue #1036 AC1: the sandbox ports are chosen outside what the OS hands out by itself, and off the gates\' own ports', () => {
	it('the default range is whole numbers from 1024 up, wide enough, and overlaps neither the automatic ranges (macOS / IANA, Linux) nor a default port of the device gates', () => {
		expect(Number.isInteger(SANDBOX_PORT_MIN)).toBe(true);
		expect(Number.isInteger(SANDBOX_PORT_MAX)).toBe(true);
		expect(SANDBOX_PORT_MIN).toBeGreaterThanOrEqual(1024);
		expect(SANDBOX_PORT_MAX).toBeLessThanOrEqual(65_535);
		expect(SANDBOX_PORT_MAX - SANDBOX_PORT_MIN + 1, 'wide enough that files running side by side seldom meet').toBeGreaterThanOrEqual(1_000);
		for (const r of KNOWN_EPHEMERAL_RANGES) {
			const overlaps = SANDBOX_PORT_MIN <= r.last && r.first <= SANDBOX_PORT_MAX;
			expect(overlaps, `${SANDBOX_PORT_MIN}-${SANDBOX_PORT_MAX} overlaps ${r.name}`).toBe(false);
		}
		expect(GATE_DEFAULT_PORTS.filter((p) => p >= SANDBOX_PORT_MIN && p <= SANDBOX_PORT_MAX)).toEqual([]);
	});

	it('the default range does not overlap the range this machine hands out by itself (sysctl net.inet.ip.portrange / ip_local_port_range)', () => {
		const os = osEphemeralRange();
		// 読めない OS では、上の決まった範囲との照合だけになる
		const overlaps = os !== null && SANDBOX_PORT_MIN <= os.last && os.first <= SANDBOX_PORT_MAX;
		expect(overlaps, `${SANDBOX_PORT_MIN}-${SANDBOX_PORT_MAX} overlaps this machine's ${JSON.stringify(os)}`).toBe(false);
	});

	it('the default candidates are SANDBOX_PORT_TRIES different whole numbers inside the range, and change from call to call', () => {
		expect(Number.isInteger(SANDBOX_PORT_TRIES)).toBe(true);
		expect(SANDBOX_PORT_TRIES).toBeGreaterThanOrEqual(4);
		const firsts = new Set<number>();
		for (let i = 0; i < 50; i++) {
			const list = sandboxPortCandidates();
			expect(list).toHaveLength(SANDBOX_PORT_TRIES);
			expect(new Set(list).size, 'no candidate twice').toBe(list.length);
			expect(list.filter((p) => !Number.isInteger(p) || p < SANDBOX_PORT_MIN || p > SANDBOX_PORT_MAX)).toEqual([]);
			firsts.add(list[0]!);
		}
		expect(firsts.size, 'the first candidate is drawn at random (50 calls)').toBeGreaterThanOrEqual(10);
	});

	it('the choice is synchronous (the sandbox runs under spawnSync): the two ports come back at once, different, inside the range, not in use', () => {
		const picked: SandboxPorts = pickSandboxPorts();
		expect(picked).not.toBeInstanceOf(Promise);
		expect(Object.keys(picked).sort()).toEqual(['native', 'proxy']);
		for (const p of [picked.proxy, picked.native]) {
			expect(Number.isInteger(p)).toBe(true);
			expect(p).toBeGreaterThanOrEqual(SANDBOX_PORT_MIN);
			expect(p).toBeLessThanOrEqual(SANDBOX_PORT_MAX);
			expect(isPortListening(p), `port ${p} is free`).toBe(false);
		}
		expect(picked.proxy).not.toBe(picked.native);
	});
});

// ───────────────────────── AC2・AC6 (a): 使用中の候補は返さない ─────────────────────────

describe('Issue #1036 AC2 / AC6 (a): a candidate that is in use (a TCP LISTEN) is never handed out; the next free one is', () => {
	it('isPortListening tells a port with a listener on 127.0.0.1 from the same port after the listener is closed', async () => {
		const busy = await listenOnLoopback();
		expect(isPortListening(busy)).toBe(true);
		await closeAll();
		expect(isPortListening(busy)).toBe(false);
	});

	it('the first candidate is in use: it is skipped, and the next two free candidates become proxy and native', async () => {
		const busy = await listenOnLoopback();
		const [a, b] = freePorts(2);
		expect(pickSandboxPorts([busy, a!, b!])).toEqual({ proxy: a, native: b });
	});

	it('the native port is checked as well: an in-use candidate after the proxy is skipped (not "the proxy + 1" unchecked)', async () => {
		const busy = await listenOnLoopback();
		const [a, b] = freePorts(2);
		expect(pickSandboxPorts([a!, busy, b!])).toEqual({ proxy: a, native: b });
	});

	it('two candidates in use in a row are both skipped', async () => {
		const busy1 = await listenOnLoopback();
		const busy2 = await listenOnLoopback();
		const [a, b] = freePorts(2);
		const picked = pickSandboxPorts([busy1, busy2, a!, b!]);
		expect(picked).toEqual({ proxy: a, native: b });
		expect([picked.proxy, picked.native]).not.toContain(busy1);
		expect([picked.proxy, picked.native]).not.toContain(busy2);
	});

	it('proxy and native are never the same port, even when a candidate is listed twice', () => {
		const [a, b] = freePorts(2);
		expect(pickSandboxPorts([a!, a!, b!])).toEqual({ proxy: a, native: b });
	});
});

// ───────────────────────── AC2: 基準は運転手と同じ(lsof)─────────────────────────

describe('Issue #1036 AC2: "in use" is the driver\'s own test — `lsof -nP -iTCP:<port> -sTCP:LISTEN` from PATH, in use when it ends with 0', () => {
	const savedPath = process.env.PATH;
	let dir = '';
	let calls = '';
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), 'vellis-issue1036-lsof-'));
		calls = join(dir, 'lsof.calls');
	});
	const restorePath = () => {
		if (savedPath === undefined) delete process.env.PATH;
		else process.env.PATH = savedPath;
	};
	afterEach(restorePath);
	afterAll(() => {
		restorePath();
		if (dir) rmSync(dir, { recursive: true, force: true });
	});
	/** PATH の先頭に、引数を記録して `exit` で終わる偽の lsof を置く。 */
	const fakeLsof = (exit: number) => {
		const bin = join(dir, `bin-${exit}`);
		rmSync(bin, { recursive: true, force: true });
		rmSync(calls, { force: true });
		mkdirSync(bin, { recursive: true });
		writeFileSync(join(bin, 'lsof'), `#!/bin/bash\nprintf '%s\\n' "$*" >>"${calls}"\nexit ${exit}\n`);
		chmodSync(join(bin, 'lsof'), 0o755);
		process.env.PATH = `${bin}:${savedPath ?? '/usr/bin:/bin:/usr/sbin:/sbin'}`;
	};
	/** 偽の lsof が受けた呼び出し(1 回 1 行=引数を空白でつないだもの)。 */
	const lsofCalls = () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n').filter(Boolean) : []);
	const askedPorts = () => lsofCalls().map((l) => Number((/-iTCP:(\d+)/.exec(l) ?? [])[1]));

	it('lsof is asked with exactly the driver\'s arguments, and its exit 0 means "in use" (though nothing listens there)', () => {
		const [port] = freePorts(1);
		fakeLsof(0);
		expect(isPortListening(port!)).toBe(true);
		expect(lsofCalls()).toEqual([`-nP -iTCP:${port} -sTCP:LISTEN`]);
	});

	it('an lsof that ends with 1 means "free", even for a port with a real listener (the driver would not refuse it either)', async () => {
		const busy = await listenOnLoopback();
		fakeLsof(1);
		expect(isPortListening(busy)).toBe(false);
		expect(lsofCalls()).toEqual([`-nP -iTCP:${busy} -sTCP:LISTEN`]);
		restorePath();
		expect(isPortListening(busy)).toBe(true);
	});

	it('pickSandboxPorts decides by the same test: both ports it hands out were asked about', () => {
		const [a, b, c] = freePorts(3);
		fakeLsof(1);
		expect(pickSandboxPorts([a!, b!, c!])).toEqual({ proxy: a, native: b });
		expect(askedPorts()).toEqual(expect.arrayContaining([a, b]));
	});

	it('every candidate "in use" by that test: it throws and hands nothing out', () => {
		const [a, b, c] = freePorts(3);
		fakeLsof(0);
		const message = thrownMessage(() => pickSandboxPorts([a!, b!, c!]));
		expect(message, 'thrown').not.toBeNull();
		expect(portsNamedIn(message!)).toEqual(expect.arrayContaining([a, b, c]));
		expect(askedPorts().sort()).toEqual([a!, b!, c!].sort());
	});

	it('AC3 with the default candidates: SANDBOX_PORT_TRIES ports are tried, each once, then it throws naming every one of them', () => {
		fakeLsof(0);
		const message = thrownMessage(() => pickSandboxPorts());
		expect(message, 'thrown (no port handed out)').not.toBeNull();
		const asked = askedPorts();
		expect(asked).toHaveLength(SANDBOX_PORT_TRIES);
		expect(new Set(asked).size, 'each candidate once').toBe(SANDBOX_PORT_TRIES);
		expect(asked.filter((p) => p < SANDBOX_PORT_MIN || p > SANDBOX_PORT_MAX)).toEqual([]);
		expect(portsNamedIn(message!)).toEqual(expect.arrayContaining(asked));
	});
});

// ───────────────────────── AC3・AC6 (c): 空きが無ければ throw ─────────────────────────

describe('Issue #1036 AC3 / AC6 (c): with no two free candidates it throws and names the ports it tried (no in-use port is handed out silently)', () => {
	it('every candidate has a real listener (two ports): it throws, and the message has both ports', async () => {
		const busy1 = await listenOnLoopback();
		const busy2 = await listenOnLoopback();
		const message = thrownMessage(() => pickSandboxPorts([busy1, busy2]));
		expect(message, 'thrown').not.toBeNull();
		expect(portsNamedIn(message!)).toEqual(expect.arrayContaining([busy1, busy2]));
	});

	it('the only candidate has a real listener: it throws, and the message has that port', async () => {
		const busy = await listenOnLoopback();
		const message = thrownMessage(() => pickSandboxPorts([busy]));
		expect(message, 'thrown').not.toBeNull();
		expect(portsNamedIn(message!)).toContain(busy);
	});

	it('only one candidate is free: it throws (the driver needs two), and the message has the ports it tried', async () => {
		const busy = await listenOnLoopback();
		const [a] = freePorts(1);
		const message = thrownMessage(() => pickSandboxPorts([busy, a!]));
		expect(message, 'thrown (not { proxy: free, native: in use } and not the free port twice)').not.toBeNull();
		expect(portsNamedIn(message!)).toEqual(expect.arrayContaining([busy, a]));
		const twice = thrownMessage(() => pickSandboxPorts([a!, a!]));
		expect(twice, 'the same free port listed twice is one port').not.toBeNull();
	});

	it('no candidate at all: it throws', () => {
		expect(thrownMessage(() => pickSandboxPorts([]))).not.toBeNull();
	});
});

// ───────────────────────── AC4: 失敗の文は切らない ─────────────────────────

describe('Issue #1036 AC4: the failure text of a driver run has the status and the whole stderr', () => {
	const REFUSAL = 'port 49731 is in use; refusing';

	it('a stderr far longer than 600 characters is not cut: the refusal at its head is in the text', () => {
		const tail = `${'{"label":"done","t":1765000000000,"side":"dev","status":1}\n'.repeat(40)}ENVIRONMENT\tthe run did not reach the spec (run_spec refused before wdio started; see stderr)\n`;
		const stderr = `${REFUSAL}\n${tail}`;
		expect(tail.length).toBeGreaterThan(600);
		expect(stderr.slice(-600), 'the old cut (the last 600 characters) lost the refusal').not.toContain(REFUSAL);
		const text = driverFailure({ status: 1, stderr });
		expect(text).toContain(REFUSAL);
		expect(text).toContain(stderr);
		expect(text).toContain('status 1');
	});

	it('the status is told as it is (a number, or null when the run was killed), and an empty stderr is no error', () => {
		expect(driverFailure({ status: 4, stderr: 'x' })).toContain('status 4');
		expect(driverFailure({ status: null, stderr: '' })).toContain('status null');
		expect(driverFailure({ status: 0, stderr: '' })).toContain('status 0');
	});

	it('it takes a whole run (more fields than status and stderr) as it is', () => {
		const run = { status: 1, stdout: 'out', stderr: `${REFUSAL}\n${'y'.repeat(2_000)}`, report: [], pnpm: [], webdriver: false };
		expect(driverFailure(run)).toContain(run.stderr);
	});
});

// ───────────────────────── AC5: 砂場のテストが部品を使う ─────────────────────────

describe('Issue #1036 AC5: issue824-ime-gate.acceptance.test.ts picks its ports and words its failures through the kit', () => {
	const code = codeLines(readFileSync(issue824Test, 'utf8')).join('\n');

	it('the kit is a module of its own (not a test: no describe / it of vitest in it)', () => {
		expect(existsSync(kitPath), `${kitPath} exists`).toBe(true);
		const kit = codeLines(readFileSync(kitPath, 'utf8')).join('\n');
		expect(kit).not.toMatch(/from 'vitest'/);
	});

	it('it imports pickSandboxPorts and driverFailure from tests/support/gate-sandbox-kit and calls both', () => {
		const imported = /import \{([^}]*)\} from '\.\.\/\.\.\/tests\/support\/gate-sandbox-kit';/.exec(code);
		expect(imported, 'the import of the kit').not.toBeNull();
		const names = imported![1]!.split(',').map((n) => n.trim());
		expect(names).toEqual(expect.arrayContaining(['pickSandboxPorts', 'driverFailure']));
		expect(code).toMatch(/\bpickSandboxPorts\(/);
		expect(code).toMatch(/\$\{driverFailure\(r\)\}/);
	});

	it('no port is drawn by Math.random there, and the ports given to the driver are the two of the kit', () => {
		expect(code).not.toMatch(/Math\.random/);
		expect(code).toMatch(/VELLIS_GATE_PROXY_PORT: String\(ports\.proxy\)/);
		expect(code).toMatch(/TAURI_WEBDRIVER_PORT: String\(ports\.native\)/);
	});

	it('no failure text there cuts the stderr (no stderr.slice)', () => {
		expect(code).not.toMatch(/stderr\.slice\(/);
	});
});
