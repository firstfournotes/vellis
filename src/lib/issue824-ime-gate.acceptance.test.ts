/**
 * Issue #824 の受け入れテスト — 要件74 の実機ゲートに、日本語入力の確定(Return)と Esc の取り消しをブロックの種類ごとに
 * 機械で辿る段を足す(gate 1 = B.1 前半。由谷が 2026-11-20 に手で試して全部 OK だったものの回帰止め)
 *
 * ## 決まっている作り(オーケストレーターの決定 2026-12-10・implementer はこれに従う=本テストが前提にする形)
 * 1. 仕様は新しい `tests/e2e/specs/issue824-ime-gate.e2e.ts`(test-writer が書いた)。データと判定は webdriver を使わない
 *    `tests/e2e/issue824-ime-kit.ts`(同じく test-writer)。既存の `tests/e2e/specs/req74-gate.e2e.ts` は一切変えない
 *    (この件のブランチの間はレビューで git diff を見る。テストでは固めない=後の件が承認を得て変えたときに赤にしない)。報告は同じ `req74-report.jsonl`(gate "issue824")・受け渡しは同じ `req74-op/req-<n>.json`
 * 2. 運転手 `scripts/gate-device/req74-gate.sh` の `VELLIS_GATE_REQ74_STAGE` に値 `ime` を足す:
 *    - `ime` は単独で指定する(`all` には入らない。`2-4,ime` のような混ぜ書きは断る=0 以外で終わり、何も走らせない)
 *    - `ime` のとき run_spec は `tests/e2e/specs/issue824-ime-gate.e2e.ts` を走らせる(req74-gate.e2e.ts は走らせない)。
 *      それ以外の値のときは今までどおり req74-gate.e2e.ts
 *    - 道具の確かめは diag と同じ扱い(STAGE_LATER=true: 仕様が `ime-keys`=realinput keys を使う)
 *    - run() の need_files に、`ime` のとき `ime-blocks.md` と `ime-empty.md` を足す。既存の値(all・1・2-4・diag …)の
 *      need_files と振る舞いは変えない
 * 3. フィクスチャ `scripts/gate-device/req74-fixtures.sh` が root に `ime-blocks.md`(byte = kit の `IME_BLOCKS_MD`)と
 *    `ime-empty.md`(0 byte = `IME_EMPTY_MD`)を足す。既存のフィクスチャのファイルは変えない(テストは振る舞いで見る=
 *    既存の段が要るファイルがみな作られる。byte の固定はしない=後の件の変更で赤にしない。この件の間はレビューの git diff)
 *
 * ## 判定の仕方
 * - フィクスチャ: req74-fixtures.sh を一時フォルダに本当に走らせて(振る舞い)、できたファイルを読む。
 * - 運転手: req74-gate.sh と lib.sh を一時フォルダの `scripts/gate-device/` に写し、そこで起動する(振る舞い)。
 *   req74-fixtures.sh は何も作らない偽物に替える=運転手の setup の判定の `missing` が、その段の need_files そのものになる。
 *   VELLIS_GATE_BIN / AXTOOL / REALINPUT / SUBMENU と、PATH の先頭の `ioreg`・`nm`・`pnpm`・`tauri-webdriver` は偽物
 *   (本物の入力・画面・アプリ・wdio には触れない)。`pnpm` の偽物は呼ばれた引数を記録するだけ=run_spec がどの仕様を
 *   走らせたかを見る。HOME・TMPDIR も一時フォルダ。
 *   - 乾いた実行(VELLIS_GATE_REQ74_DRY=1): 段の値を受け付けるか・need_files・道具の扱い(stages_2_to_4)を見る
 *   - 乾いていない実行(偽の ioreg が「ロックなし・アイドル 999 秒」、偽の nm と BIN が dev-features のビルドと答える):
 *     run_spec が `pnpm exec wdio run … --spec <仕様>` をどの仕様で呼ぶかを見る
 * - 仕様: ソースの走査(コメント行を除く)と、kit の判定の関数に作った入力を渡して、確かめる力があるかを見る。
 *
 * ## 実装の前(88836afb)に赤だったもの(理由=未実装。記録として残す)
 * - フィクスチャ: req74-fixtures.sh が ime-blocks.md・ime-empty.md を作らない
 * - 運転手: `VELLIS_GATE_REQ74_STAGE=ime` を正規表現で断る(exit 1・報告なし)ので、乾いた実行の記録も、issue824 の
 *   仕様の起動も無い
 * そのときから緑だったもの: 既存の段の need_files(ime のファイルが入らない)と仕様・混ぜ書きを断ること・
 * 仕様と kit の走査と判定の関数(test-writer が書いたもの)
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
	cancelChecks,
	cancelSavedCheck,
	compositionOpen,
	confirmChecks,
	expectedSavedLines,
	GATE,
	IME_BLOCKS_FILE,
	IME_BLOCKS_MD,
	IME_BLOCKS_TYPES,
	IME_EMPTY_FILE,
	IME_EMPTY_MD,
	IME_KANA,
	IME_PLACES,
	IME_ROMAJI,
	IME_SPEC,
	IME_SPOTS,
	restoreFailure,
	returnSeen,
	IME_STAGE,
	savedChecks,
	type FaceState,
	type ImeSpot,
} from '../../tests/e2e/issue824-ime-kit';
import { driverFailure, pickSandboxPorts, type SandboxPorts } from '../../tests/support/gate-sandbox-kit';

const repoRoot = resolve(__dirname, '../..');
const gateDir = join(repoRoot, 'scripts', 'gate-device');
const fixturesScript = join(gateDir, 'req74-fixtures.sh');
const driverScript = join(gateDir, 'req74-gate.sh');
const libScript = join(gateDir, 'lib.sh');
const specPath = join(repoRoot, IME_SPEC);
const kitPath = join(repoRoot, 'tests', 'e2e', 'issue824-ime-kit.ts');
const REQ74_SPEC = 'tests/e2e/specs/req74-gate.e2e.ts';

/** 1 回の起動の上限(偽の道具は bash と jq だけなので数秒で済む)。 */
const RUN_LIMIT_MS = 90_000;

const sha256 = (buf: Buffer | string) => createHash('sha256').update(buf).digest('hex');
/** JS / TS のコメント行(`//`・`*`・`/*` で始まる行)と空行を除いた行。 */
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const codeLines = (src: string) => src.split('\n').filter((l) => l.trim() !== '' && !/^\s*(\/\/|\*|\/\*)/.test(l));

// ───────────────────────── フィクスチャ(req74-fixtures.sh・振る舞い)─────────────────────────

const IME_FIXTURE_FILES = [IME_BLOCKS_FILE, IME_EMPTY_FILE];

describe('Issue #824: req74-fixtures.sh makes ime-blocks.md and ime-empty.md (beside the other fixtures)', () => {
	let fxTmp = '';
	let fxRoot = '';
	let fxRun: ReturnType<typeof spawnSync> | null = null;
	beforeAll(() => {
		fxTmp = mkdtempSync(join(tmpdir(), 'vellis-issue824-fx-'));
		fxRoot = join(fxTmp, 'root');
		fxRun = spawnSync('bash', [fixturesScript, fxRoot], { encoding: 'utf8', timeout: RUN_LIMIT_MS });
	}, RUN_LIMIT_MS);
	afterAll(() => {
		if (fxTmp) rmSync(fxTmp, { recursive: true, force: true });
	});
	const filesOfRoot = () => readdirSync(fxRoot).sort();

	it('the fixtures script ends with 0', () => {
		expect(fxRun?.status, String(fxRun?.stderr ?? '')).toBe(0);
	});

	it('ime-blocks.md has exactly the bytes of IME_BLOCKS_MD (LF, ASCII only, a final newline)', () => {
		const file = join(fxRoot, IME_BLOCKS_FILE);
		expect(existsSync(file), `${IME_BLOCKS_FILE} is made`).toBe(true);
		const bytes = readFileSync(file);
		expect(bytes.toString('utf8')).toBe(IME_BLOCKS_MD);
		expect(sha256(bytes)).toBe(sha256(IME_BLOCKS_MD));
	});

	it('ime-empty.md is an empty file (0 bytes = the face shows one empty paragraph)', () => {
		const file = join(fxRoot, IME_EMPTY_FILE);
		expect(existsSync(file), `${IME_EMPTY_FILE} is made`).toBe(true);
		expect(readFileSync(file).length).toBe(0);
		expect(IME_EMPTY_MD).toBe('');
	});

	it('every one of the 10 spots has its marker once in the made ime-blocks.md, on its line, in a line of its kind of block', () => {
		const file = join(fxRoot, IME_BLOCKS_FILE);
		expect(existsSync(file), `${IME_BLOCKS_FILE} is made`).toBe(true);
		const text = readFileSync(file, 'utf8');
		const lines = text.split('\n');
		const linePattern: Record<string, RegExp> = {
			paragraph: /^[A-Za-z]/,
			heading: /^## /,
			'list-item': /^- (?!\[)/,
			task: /^- \[ \] /,
			quote: /^> /,
			'table-cell': /^\| .* \|$/,
			'after-bold': /\*\*BOLDMARK\*\*/,
			'line-start': /^STARTMARK /,
			'line-end': / ENDMARK$/,
		};
		for (const s of IME_SPOTS.filter((x) => x.file === IME_BLOCKS_FILE)) {
			expect(s.marker, s.id).not.toBe('');
			expect(text.split(s.marker).length - 1, `${s.id}: "${s.marker}" once in the file`).toBe(1);
			expect(lines[s.line], `${s.id}: line ${s.line + 1}`).toContain(s.marker);
			expect(lines[s.line], `${s.id}: the kind of line`).toMatch(linePattern[s.id]!);
		}
		// the table cell's line is a body row (after the delimiter row), the task line is in a list of its own
		const cell = IME_SPOTS.find((x) => x.id === 'table-cell')!;
		expect(lines[cell.line - 1]).toMatch(/^\| -+ \| -+ \|$/);
		// ASCII only: any non-ASCII on the face is what the IME left
		expect(/[^\x00-\x7f]/.test(text)).toBe(false);
	});

	it('ime-blocks.md and ime-empty.md are made beside the other fixtures (the root holds more than the two)', () => {
		const files = filesOfRoot();
		expect(files.filter((f) => IME_FIXTURE_FILES.includes(f)).sort()).toEqual([...IME_FIXTURE_FILES].sort());
		expect(files.filter((f) => !IME_FIXTURE_FILES.includes(f)).length, 'the other fixtures are still made').toBeGreaterThan(0);
	});

});

// ───────────────────────── 運転手(req74-gate.sh・振る舞い)─────────────────────────

interface DriverRun {
	status: number | null;
	stdout: string;
	stderr: string;
	/** req74-report.jsonl の行。 */
	report: Array<Record<string, unknown>>;
	/** 偽の pnpm が受けた呼び出し(1 回 1 行=JSON {cwd, args})。 */
	pnpm: Array<{ cwd: string; args: string[] }>;
	/** 偽の tauri-webdriver が呼ばれたか。 */
	webdriver: boolean;
}

/**
 * 一時フォルダに運転手を写し、偽の道具をそろえる。
 * `run` の `ports`(運転手に渡す proxy と native のポート)は、渡さなければ空きを確かめたものを部品が選ぶ
 * (Issue #1036: 前は 47000〜50999 の乱数で、空きを確かめていなかった)。
 */
function makeDriverSandbox(): { dir: string; run: (stage: string, dry: boolean, ports?: SandboxPorts) => DriverRun } {
	const dir = mkdtempSync(join(tmpdir(), 'vellis-issue824-drv-'));
	const gd = join(dir, 'scripts', 'gate-device');
	const bin = join(dir, 'bin');
	const tools = join(dir, 'tools');
	const home = join(dir, 'home');
	const tmp = join(dir, 'tmp');
	for (const d of [gd, bin, tools, home, tmp]) mkdirSync(d, { recursive: true });
	copyFileSync(driverScript, join(gd, 'req74-gate.sh'));
	copyFileSync(libScript, join(gd, 'lib.sh'));
	const exe = (file: string, body: string) => {
		writeFileSync(file, `#!/bin/bash\n${body}\n`);
		chmodSync(file, 0o755);
	};
	// 何も作らないフィクスチャ: setup の判定の missing = その段の need_files
	exe(join(gd, 'req74-fixtures.sh'), 'root=${1:?}; mkdir -p "$root"; root="$(cd "$root" && pwd -P)"; echo "$root"');
	// dev-features のビルドと答える偽の実行ファイル(名前は vellis 以外)
	exe(join(tools, 'vellis-gate824'), 'if [[ "$1" == --print-build-info ]]; then echo \'{"version":"0.0.0","flags":{"ai_marks":true}}\'; exit 0; fi; exit 0');
	exe(join(tools, 'axtool'), 'exit 0');
	exe(join(tools, 'submenu'), 'exit 0');
	exe(
		join(tools, 'realinput'),
		[
			'case "$1" in',
			'trusted) echo \'{"trusted":true}\' ;;',
			'rclick) echo "usage: realinput rclick <pid> <x> <y> [cmd|shift|opt] [pid|hid]" >&2; exit 1 ;;',
			'key) echo "usage: realinput key <pid> <keycode> [mods] [pid|hid] [kbtype=N] [hold=ms] [src=…]" >&2; exit 1 ;;',
			'inputsource) echo \'{"id":"com.apple.keylayout.ABC"}\' ;;',
			'*) exit 0 ;;',
			'esac',
		].join('\n'),
	);
	exe(join(bin, 'ioreg'), 'case "$*" in *IOHIDSystem*) echo \'    |   "HIDIdleTime" = 999000000000\' ;; *) : ;; esac; exit 0');
	exe(join(bin, 'nm'), 'echo "0000000000000000 S _VELLIS_DEV_FEATURES_PRESENT"');
	exe(join(bin, 'tauri-webdriver'), `echo called >"${join(dir, 'webdriver.called')}"; sleep 2`);
	exe(join(bin, 'pnpm'), `node -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify({cwd: process.cwd(), args: process.argv.slice(2)}) + "\\n")' "${join(dir, 'pnpm.calls')}" "$@"; exit 0`);
	let n = 0;
	const run = (stage: string, dry: boolean, ports: SandboxPorts = pickSandboxPorts()): DriverRun => {
		const out = join(dir, `out-${++n}`);
		rmSync(join(dir, 'pnpm.calls'), { force: true });
		rmSync(join(dir, 'webdriver.called'), { force: true });
		const env: NodeJS.ProcessEnv = {
			PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin'}`,
			HOME: home,
			TMPDIR: `${tmp}/`,
			LANG: 'en_US.UTF-8',
			VELLIS_GATE_BIN: join(tools, 'vellis-gate824'),
			VELLIS_GATE_AXTOOL: join(tools, 'axtool'),
			VELLIS_GATE_REALINPUT: join(tools, 'realinput'),
			VELLIS_GATE_SUBMENU: join(tools, 'submenu'),
			VELLIS_GATE_OUT: out,
			VELLIS_GATE_REQ74_STAGE: stage,
			VELLIS_GATE_PROXY_PORT: String(ports.proxy),
			TAURI_WEBDRIVER_PORT: String(ports.native),
			VELLIS_GATE_QUIT_WAIT: '1',
			...(dry ? { VELLIS_GATE_REQ74_DRY: '1' } : {}),
		};
		const r = spawnSync('bash', [join(gd, 'req74-gate.sh')], { cwd: dir, env, encoding: 'utf8', timeout: RUN_LIMIT_MS });
		const reportFile = join(out, 'req74-report.jsonl');
		const report = existsSync(reportFile)
			? readFileSync(reportFile, 'utf8')
					.split('\n')
					.filter(Boolean)
					.map((l) => JSON.parse(l) as Record<string, unknown>)
			: [];
		const callsFile = join(dir, 'pnpm.calls');
		const pnpm = existsSync(callsFile)
			? readFileSync(callsFile, 'utf8')
					.split('\n')
					.filter(Boolean)
					.map((l) => JSON.parse(l) as { cwd: string; args: string[] })
			: [];
		return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', report, pnpm, webdriver: existsSync(join(dir, 'webdriver.called')) };
	};
	return { dir, run };
}

/** setup の判定の行(`the fixtures of the selected stages … are in the root`)の missing = need_files。 */
function neededOf(r: DriverRun): string[] | null {
	const row = r.report.find((x) => x.gate === 'setup' && typeof x.item === 'string' && x.item.startsWith('the fixtures of the selected stages'));
	return row ? ((row.missing as string[]) ?? []).slice().sort() : null;
}
/** 乾いた実行の fact の行。 */
const dryRow = (r: DriverRun) => r.report.find((x) => x.gate === 'dry') ?? null;
/** 偽の pnpm が `wdio run` で受けた `--spec` の値。 */
function specsRun(r: DriverRun): string[] {
	const out: string[] = [];
	for (const c of r.pnpm) {
		const i = c.args.indexOf('--spec');
		if (i >= 0 && c.args[i + 1]) out.push(c.args[i + 1]!);
	}
	return out;
}
const isSpec = (arg: string, rel: string) => arg === rel || arg.endsWith(`/${rel}`);

/** The values of VELLIS_GATE_REQ74_STAGE there were before ime (they run req74-gate.e2e.ts and need no ime file). */
const EXISTING_STAGES = ['all', '1', '2-4', 'diag'];

describe('Issue #824: req74-gate.sh takes VELLIS_GATE_REQ74_STAGE=ime (alone) and runs the issue824 spec for it', () => {
	let sandbox: ReturnType<typeof makeDriverSandbox>;
	beforeAll(() => {
		sandbox = makeDriverSandbox();
	});
	afterAll(() => {
		if (sandbox) rmSync(sandbox.dir, { recursive: true, force: true });
	});

	it(
		'a dry run with STAGE=ime is accepted: it records the stage "ime" with the tools of stages 2〜4 on, and the fixtures it needs include ime-blocks.md and ime-empty.md',
		() => {
			const r = sandbox.run(IME_STAGE, true);
			const dry = dryRow(r);
			expect(dry, `the dry run reached its end (${driverFailure(r)})`).not.toBeNull();
			expect(dry!.stage).toBe(IME_STAGE);
			expect(dry!.stages_2_to_4, 'ime drives the Markdown face with ime-keys (realinput keys): the tools of stages 2〜4 are checked').toBe(true);
			const needed = neededOf(r);
			expect(needed).not.toBeNull();
			expect(needed).toEqual(expect.arrayContaining(IME_FIXTURE_FILES));
		},
		RUN_LIMIT_MS,
	);

	it(
		'STAGE=ime runs tests/e2e/specs/issue824-ime-gate.e2e.ts through wdio, and not req74-gate.e2e.ts',
		() => {
			const r = sandbox.run(IME_STAGE, false);
			const specs = specsRun(r);
			expect(specs, `wdio was started once (${driverFailure(r)})`).toHaveLength(1);
			expect(isSpec(specs[0]!, IME_SPEC), `--spec ${specs[0]}`).toBe(true);
			expect(specs.some((x) => isSpec(x, REQ74_SPEC))).toBe(false);
			expect(r.pnpm[0]!.args.slice(0, 3)).toEqual(['--silent', 'exec', 'wdio']);
		},
		RUN_LIMIT_MS,
	);

	it(
		'the stages there were before ime (all・1・2-4・diag) still run req74-gate.e2e.ts (ime is not part of all)',
		() => {
			for (const stage of EXISTING_STAGES) {
				const r = sandbox.run(stage, false);
				const specs = specsRun(r);
				expect(specs, `${stage}: wdio was started once (${driverFailure(r)})`).toHaveLength(1);
				expect(isSpec(specs[0]!, REQ74_SPEC), `${stage}: --spec ${specs[0]}`).toBe(true);
				expect(isSpec(specs[0]!, IME_SPEC), `${stage}: not the issue824 spec`).toBe(false);
			}
		},
		RUN_LIMIT_MS * 4,
	);

	it(
		'the stages there were before ime need no ime file, and every file they need is made by the real req74-fixtures.sh',
		() => {
			const fxTmp = mkdtempSync(join(tmpdir(), 'vellis-issue824-need-'));
			try {
				const fxRoot = join(fxTmp, 'root');
				const fx = spawnSync('bash', [fixturesScript, fxRoot], { encoding: 'utf8', timeout: RUN_LIMIT_MS });
				expect(fx.status, String(fx.stderr ?? '')).toBe(0);
				const made = new Set(readdirSync(fxRoot));
				for (const stage of EXISTING_STAGES) {
					const r = sandbox.run(stage, true);
					expect(dryRow(r)?.stage, `${stage}: the dry run reached its end (${driverFailure(r)})`).toBe(stage);
					const needed = neededOf(r);
					expect(needed, `${stage}: need_files read`).not.toBeNull();
					expect(needed!.length, `${stage}: needs fixtures`).toBeGreaterThan(0);
					for (const f of IME_FIXTURE_FILES) expect(needed, `${stage}: no ${f}`).not.toContain(f);
					expect(needed!.filter((f) => !made.has(f)), `${stage}: every needed file is made`).toEqual([]);
				}
			} finally {
				rmSync(fxTmp, { recursive: true, force: true });
			}
		},
		RUN_LIMIT_MS * 5,
	);

	// Issue #1036 AC6 (b): the port handed to the driver has a real listener — the driver refuses before wdio, and the
	// failure text (the whole stderr) names the port. 塞ぐのは 127.0.0.1 のソケット 1 個で、終わりに必ず閉じる。
	it(
		'Issue #1036: a port that is in use (proxy or native) is refused before wdio starts, and the failure text has "port <N> is in use; refusing"',
		async () => {
			const server = createServer();
			await new Promise<void>((done, fail) => {
				server.once('error', fail);
				server.listen(0, '127.0.0.1', () => done());
			});
			try {
				const addr = server.address();
				const busy = addr !== null && typeof addr !== 'string' ? addr.port : 0;
				expect(busy, 'the listening port').toBeGreaterThan(0);
				const free = pickSandboxPorts();
				for (const [which, ports] of [
					['proxy', { proxy: busy, native: free.native }],
					['native', { proxy: free.proxy, native: busy }],
				] as const) {
					// diag = the stage of the run that failed (dev-release run 49085132030, the first attempt)
					const r = sandbox.run('diag', false, ports);
					expect(r.status, `${which}: the driver ends with an error`).not.toBe(0);
					expect(r.pnpm, `${which}: wdio not started (${driverFailure(r)})`).toEqual([]);
					expect(r.webdriver, `${which}: tauri-webdriver not started`).toBe(false);
					expect(driverFailure(r), `${which}: the refusal is in the failure text`).toContain(`port ${busy} is in use; refusing`);
					expect(
						r.report.some((x) => x.gate === 'environment' && typeof x.item === 'string' && x.item.startsWith('the run did not reach the spec')),
						`${which}: the driver reports "the run did not reach the spec" as an environment row`,
					).toBe(true);
				}
			} finally {
				await new Promise<void>((done) => server.close(() => done()));
			}
		},
		RUN_LIMIT_MS * 2,
	);

	it(
		'ime is given alone: a mixed value (2-4,ime / ime,diag) is refused before anything runs (exit ≠ 0, no wdio)',
		() => {
			for (const stage of ['2-4,ime', 'ime,diag']) {
				const r = sandbox.run(stage, false);
				expect(r.status, stage).not.toBe(0);
				expect(r.pnpm, `${stage}: wdio not started`).toEqual([]);
				expect(r.webdriver, `${stage}: tauri-webdriver not started`).toBe(false);
				expect(dryRow(r)).toBeNull();
			}
		},
		RUN_LIMIT_MS * 2,
	);
});

// ───────────────────────── 仕様(issue824-ime-gate.e2e.ts)と kit ─────────────────────────

describe('Issue #824: the spec walks the 9 places (10 spots) × confirm / cancel with the judgements (a)〜(f)', () => {
	const spec = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
	const code = codeLines(spec).join('\n');

	it('the spot table covers the 9 places of the Issue, "line start and line end" as two spots (10), each once', () => {
		expect([...IME_PLACES]).toEqual(['paragraph', 'heading', 'list-item', 'task', 'quote', 'table-cell', 'empty-paragraph', 'after-bold', 'line-start-end']);
		expect(IME_SPOTS).toHaveLength(10);
		expect(new Set(IME_SPOTS.map((s) => s.id)).size).toBe(10);
		for (const p of IME_PLACES) expect(IME_SPOTS.filter((s) => s.place === p).length, p).toBe(p === 'line-start-end' ? 2 : 1);
		const edge = IME_SPOTS.filter((s) => s.place === 'line-start-end');
		expect(edge.map((s) => s.at).sort()).toEqual(['after', 'before']);
		expect(IME_SPOTS.find((s) => s.place === 'empty-paragraph')!.file).toBe(IME_EMPTY_FILE);
		expect(IME_BLOCKS_TYPES).toHaveLength(10);
		const blockOf: Record<string, string> = { paragraph: 'paragraph', heading: 'heading', 'list-item': 'bullet_list', task: 'bullet_list', quote: 'blockquote', 'table-cell': 'table', 'empty-paragraph': 'paragraph', 'after-bold': 'paragraph', 'line-start-end': 'paragraph' };
		for (const s of IME_SPOTS) expect(s.blockType, s.id).toBe(blockOf[s.place]);
	});

	it('the spec exists, imports nothing from another spec, and loops over IME_SPOTS with one it per spot', () => {
		expect(spec, `${specPath} exists`).not.toBe('');
		expect(code).not.toMatch(/from\s+['"]\.\/req74-gate(\.e2e)?['"]/);
		expect(code).toMatch(/from\s+['"]\.\.\/issue824-ime-kit['"]/);
		expect(code).toMatch(/for\s*\(\s*const\s+(\w+)\s+of\s+IME_SPOTS\s*\)\s*\{\s*\n\s*it\(/);
		// only under the driver's stage `ime` on the device
		expect(code).toMatch(/if\s*\(\s*!DEVICE\s*\|\|\s*!IME_ON\s*\)\s*this\.skip\(\)/);
		expect(code).toMatch(/\.some\(\(p\)\s*=>\s*p\.trim\(\)\s*===\s*IME_STAGE\)/);
	});

	it('it reports to req74-report.jsonl under the gate "issue824" and hands steps over through req74-op/req-<n>.json', () => {
		expect(GATE).toBe('issue824');
		expect(code).toMatch(/const REPORT = 'req74-report\.jsonl'/);
		expect(code).toMatch(/path\.join\(SHOTS_DIR, 'req74-op'\)/);
		expect(code).toMatch(/`req-\$\{seq\}\.json`/);
		expect(code).toMatch(/`ack-\$\{seq\}\.json`/);
		expect(code).toMatch(/report\(REPORT, \{ gate: GATE, side: VARIANT, item, pass/);
	});

	it('confirm: ime-type with "nihon", no conversion, Return confirms with the source left Japanese (restore: false); then a real Command + S', () => {
		expect(IME_ROMAJI).toBe('nihon');
		expect(IME_KANA).toBe('にほん');
		expect(code).toMatch(/imeType\(\{ romaji: IME_ROMAJI, convert: false, confirm: true, restore: false \}\)/);
		expect(code).not.toMatch(/imeType\(\{ romaji: IME_ROMAJI, convert: false, confirm: true \}\)/);
		expect(code).toMatch(/operator\('ime-type', args/);
		expect(code).toMatch(/realKey\(KEY\.s, \['cmd'\]/);
		expect(code).toMatch(/KEY = \{[^}]*\bs: 1\b/);
	});

	it('cancel: ime-type left composing (confirm: false, restore: false), then a real Esc twice on the HID route without repairing the front (ime-keys)', () => {
		expect(code).toMatch(/imeType\(\{ romaji: IME_ROMAJI, convert: false, confirm: false, restore: false \}\)/);
		expect(code).toMatch(/KEY = \{[^}]*\bescape: 53\b/);
		expect(code).toMatch(/ESC_TWICE = \[`k:\$\{KEY\.escape\}`, 'w:\d+', `k:\$\{KEY\.escape\}`\]/);
		expect(code).toMatch(/operator\('ime-keys', \{ items \}/);
		expect(code).toMatch(/await imeKeys\(ESC_TWICE\)/);
	});

	it('the judgements (a)〜(f) are reported, each from the kit\'s checks', () => {
		for (const [label, from] of [
			['(a)', /c\.a && ret\.near && !openAtRead\b/],
			['(b)', /c\.b\b/],
			['(c)', /c\.c\b/],
			['(d)', /d\.pass\b/],
			['(e)', /e\.e\b/],
			['(f)', /cancelSavedCheck\(original, saved, dirty, saveOk\)/],
		] as const) {
			const re = new RegExp(`judge\\(\\s*\`\\$\\{s\\.id\\} (confirm|cancel) \\${label.slice(0, 2)}\\${label.slice(2)}[^]*?\\);`, 'g');
			const calls = code.match(re) ?? [];
			expect(calls.length, `one judge row ${label}`).toBe(1);
			expect(calls[0], `${label} is judged by the kit`).toMatch(from);
		}
		expect(code).toMatch(/confirmChecks\(s, before, after, ends\)/);
		expect(code).toMatch(/savedChecks\(s, original, saved, c\.data\)/);
		expect(code).toMatch(/cancelChecks\(before, after, ends, \{ composing, dirty: dirtyAfterEsc \}\)/);
		expect(code).toMatch(/const ret = returnSeen\(seen\.keys, seen\.inputs\)/);
		expect(code).toMatch(/const saveOk = saves\.some\(\(x\) => x\.ok === true\)/);
	});

	it('the face is read before the input source goes back (its switch / refocus would itself end a conversion): confirm (a)〜(c) and cancel (e)', () => {
		const confirm = code.slice(code.indexOf('async function confirmRound'), code.indexOf('async function cancelRound'));
		const cancel = code.slice(code.indexOf('async function cancelRound'), code.indexOf("describe('Issue #824"));
		for (const [name, body, judged] of [
			['confirm', confirm, 'confirm (a)'],
			['cancel', cancel, 'cancel (e)'],
		] as const) {
			const read = body.indexOf('const after = await faceState()');
			const restore = body.indexOf(`await settleIme(pm, \`\${s.id} ${name}\`)`);
			expect(read, `${name}: the face read`).toBeGreaterThan(0);
			expect(restore, `${name}: the source put back`).toBeGreaterThan(read);
			expect(body.indexOf(judged), `${name}: judged from that read`).toBeGreaterThan(read);
			expect(body, `${name}: no inputSource('restore') of its own`).not.toMatch(/inputSource\('restore'\)/);
		}
		expect(cancel.indexOf('cancel (e)'), 'cancel (e) is judged before the source goes back').toBeLessThan(cancel.indexOf('await settleIme(pm, `${s.id} cancel`)'));
		expect(cancel).toMatch(/fact\(`\$\{s\.id\} cancel: after the input source went back`/);
	});

	it('every round ends in a finally that closes an open conversion and puts the input source back, whatever ended it', () => {
		expect(code).toMatch(/async function settleIme\(pm: PageMark \| null, where: string\)/);
		const settle = code.slice(code.indexOf('async function settleIme'), code.indexOf('const returnSent'));
		// open = the last composition event is not a compositionend (the kit's compositionOpen; not a count, #824 H2)
		expect(settle).toMatch(/if \(seen && compositionOpen\(seen\.inputs\)\) \{[^]*?a = await operator\('ime-keys', \{ items: ESC_TWICE \}, [\d_]+\);/);
		expect(settle).not.toMatch(/compositionStarts\(|compositionEnds\(/);
		// the Esc needed but not sent (sent !== true: idle_short / front false / refused, or no answer): an environment row once per round
		expect(settle).toMatch(/const escNotDone = \([^)]*\) =>\s*\n\s*environmentOnce\(where, 'esc',/);
		expect(settle).toMatch(/\} catch \(e\) \{\s*\n\s*error = String\(e\);\s*\n\s*\}\s*\n\s*if \(!a \|\| a\.sent !== true\) \{\s*\n\s*escNotDone\(/);
		// the page could not be read (before or after the Esc): an environment row, not thrown (#824 K3)
		expect(settle).toMatch(/try \{\s*\n\s*seen = await pageSince\(pm\);\s*\n\s*\} catch \(e\) \{\s*\n\s*escNotDone\('the page could not be read; a conversion may be left open'/);
		// sent: 0.5 s later the page read again, still open = an environment row (#824 K2)
		expect(settle).toMatch(/\} else \{[^]*?await browser\.pause\([\d_]+\);[^]*?again = await pageSince\(pm\);[^]*?if \(again && compositionOpen\(again\.inputs\)\) escNotDone\(/);
		expect(settle).toMatch(/await inputSource\('restore', where\)\.catch\(\(\) => null\)/);
		const confirm = code.slice(code.indexOf('async function confirmRound'), code.indexOf('async function cancelRound'));
		const cancel = code.slice(code.indexOf('async function cancelRound'), code.indexOf("describe('Issue #824"));
		for (const [name, body] of [['confirm', confirm], ['cancel', cancel]] as const) {
			const t = body.indexOf('try {');
			expect(t, `${name}: try`).toBeGreaterThan(0);
			expect(body.indexOf('await imeType('), `${name}: the typing is inside the try`).toBeGreaterThan(t);
			const call = escapeRe(`await settleIme(pm, \`\${s.id} ${name}\`);`);
			expect(body, `${name}: finally`).toMatch(new RegExp(`\\} finally \\{\\s*\\n\\s*if \\(!settled\\) ${call}\\s*\\n\\s*\\}`));
			// the ordinary path passes pm too: a conversion still open after the reads is closed (Esc ×2) before the TIS switch (#824 G1)
			expect(body, `${name}: the ordinary path after the reads`).toMatch(new RegExp(`${call}\\s*\\n\\s*settled = true;`));
			expect(body, `${name}: no settleIme(null)`).not.toMatch(/settleIme\(null/);
			expect((body.match(/settleIme\(/g) ?? []).length, `${name}: settleIme twice (ordinary + finally)`).toBe(2);
		}
	});

	it('environment, not product: no compositionstart is an environment row for that round; the idle / the front / an unseen click end the it as environment', () => {
		const starts = code.match(/compositionStarts\([^)]*\)\.length === 0\) \{\s*\n\s*environmentRow\(GATE,/g) ?? [];
		expect(starts.length, 'both rounds (confirm and cancel)').toBe(2);
		expect(code).toMatch(/idle_short === true\) environment\(GATE,/);
		expect(code).toMatch(/a\.front === false\) environment\(GATE,/);
		expect(code).toMatch(/was not seen by the page`\)/);
		expect(code, 'ime-keys refused = environment').toMatch(/a && a\.sent !== true\) environment\(GATE,/);
		expect(code, 'a key of "nihon" not sent = environment').toMatch(/ime && ime\.typed !== IME_ROMAJI\) environment\(GATE,/g);
		expect((code.match(/ime && ime\.typed !== IME_ROMAJI\) environment\(GATE,/g) ?? []).length, 'both rounds').toBe(2);
		expect(code, 'Return not sent = environment').toMatch(/ime && !returnSent\(ime\)\) environment\(GATE,/);
		expect(code, 'no Enter keydown on the page = environment').toMatch(/if \(!ret\.enter\) environment\(GATE,/);
		const place = code.slice(code.indexOf('async function placeCaret'), code.indexOf('type PageMark'));
		expect(place, 'the caret not at the marker = environment').toMatch(/const spot = await caretAt\(needle, at\);\s*\n\s*if \(!spot\.ok\) environment\(GATE,/);
		const open = code.slice(code.indexOf('async function openMd'), code.indexOf('async function realSave'));
		expect(open, 'the empty file: one empty paragraph').toMatch(/d\.blocks\.length === 1 && d\.blocks\[0\]!\.type === 'paragraph' && d\.blocks\[0\]!\.text === ''/);
		expect(open, 'the empty file: its open_document').toMatch(/c\.cmd === 'open_document'/);
		expect(code).toMatch(/else await openMd\(s\.file, '', true\)/);
	});

	it('every round starts on a fresh face (the bytes put back, the file opened again) and puts the file back after it', () => {
		const confirm = code.slice(code.indexOf('async function confirmRound'), code.indexOf('async function cancelRound'));
		const cancel = code.slice(code.indexOf('async function cancelRound'), code.indexOf("describe('Issue #824"));
		for (const [name, body] of [['confirm', confirm], ['cancel', cancel]] as const) {
			expect(body, name).toMatch(/await freshFace\(s,/);
			expect(body.trimEnd(), name).toMatch(/await putBack\(s, `\$\{s\.id\}: after the (confirm|cancel)`\);\s*\}$/);
		}
		expect(code).toMatch(/writeAtomic\(fileOf\(s\.file\), original\)/);
		expect(code).toMatch(/await confirmRound\(s\);\s*\n\s*await cancelRound\(s\);/);
	});

	it('the input source always goes back by the TIS switch alone (refocus: false): no inputsource request with the refocus anywhere in the spec (#824 N1・F1・F2)', () => {
		const requests = code.match(/operator\('inputsource'[^\n]*/g) ?? [];
		expect(requests, 'one inputsource request, in inputSource()').toEqual(["operator('inputsource', { op, refocus: false });"]);
		const source = code.slice(code.indexOf('async function inputSource'), code.indexOf('const ESC_TWICE'));
		expect(source).toMatch(/^async function inputSource\(op: 'restore', where: string\): Promise<Record<string, unknown> \| null> \{\s*\n\s*let a: Record<string, unknown> \| null;\s*\n\s*try \{\s*\n\s*a = await operator\('inputsource', \{ op, refocus: false \}\);/);
		expect(code).not.toMatch(/refocus: true/);
		expect(code, 'every restore goes through inputSource()').not.toMatch(/'inputsource'(?!, \{ op, refocus: false \}\))/);
		// after(): the restore, and no real key after it
		const after = code.slice(code.indexOf('after(async function'), code.indexOf('for (const s of IME_SPOTS)'));
		expect(after).toMatch(/await inputSource\('restore', 'after\(\)'\)\.catch\(\(\) => null\)/);
		expect(after).not.toMatch(/realKey\(|imeType\(|imeKeys\(|operator\('ime-keys'/);
	});

	it('a restore that failed (the kit\'s restoreFailure, or no answer / an exception) is an environment row, not thrown, once per round / after() (#824 G2・H1・H3)', () => {
		const source = code.slice(code.indexOf('async function inputSource'), code.indexOf('const ESC_TWICE'));
		expect(source).toMatch(/try \{\s*\n\s*a = await operator\('inputsource', \{ op, refocus: false \}\);\s*\n\s*\} catch \(e\) \{\s*\n\s*environmentOnce\(where, 'restore',[^\n]*\n\s*return null;\s*\n\s*\}/);
		expect(source).toMatch(/const why = restoreFailure\(a\);\s*\n\s*if \(why !== null\) environmentOnce\(where, 'restore',/);
		expect(source).toMatch(/function environmentOnce\(where: string, kind: string, item: string, extra: Record<string, unknown> = \{\}\): void \{\s*\n\s*const key = `\$\{where\} \$\{kind\}`;\s*\n\s*if \(environmentOnceKeys\.has\(key\)\) return;\s*\n\s*environmentOnceKeys\.add\(key\);\s*\n\s*environmentRow\(GATE,/);
		expect(source, 'not thrown').not.toMatch(/\benvironment\(GATE,|throw /);
		// every call names where it is (a round or after())
		const calls = code.match(/inputSource\('restore'[^\n]*/g) ?? [];
		expect(calls.length).toBe(2);
		for (const c of calls) expect(c).toMatch(/^inputSource\('restore', (where|'after\(\)')\)\.catch\(\(\) => null\);$/);
	});


	it('confirm: a conversion still open when the page is read is decided by the last composition event (Esc ×2 then), and (a) needs it closed (#824 K1)', () => {
		const confirm = code.slice(code.indexOf('async function confirmRound'), code.indexOf('async function cancelRound'));
		expect(confirm).toMatch(/const openAtRead = compositionOpen\(seen\.inputs\);\s*\n\s*if \(openAtRead\) \{\s*\n\s*await imeKeys\(ESC_TWICE\);\s*\n\s*seen = await pageSince\(pm\);/);
		expect(confirm, 'not by counting compositionends').not.toMatch(/compositionEnds\(/);
		expect(confirm.indexOf('const openAtRead'), 'decided before the face is read').toBeLessThan(confirm.indexOf('const after = await faceState()'));
		expect(confirm).toMatch(/open_at_read: openAtRead/);
	});

	it('the kit is pure (no webdriver): the unit test can import it', () => {
		const kit = readFileSync(kitPath, 'utf8');
		expect(codeLines(kit).join('\n')).not.toMatch(/@wdio|browser\.|from ['"]node:/);
	});
});

// ───────────────────────── 判定の関数が確かめる力(作った入力)─────────────────────────

const spotById = (id: string): ImeSpot => IME_SPOTS.find((s) => s.id === id)!;
const DATA = 'にほん';
const blocksFixture = (): FaceState => ({
	text: [
		'IME blocks',
		'Paragraph PARAMARK words here.',
		'Heading HEADMARK words',
		'List LISTMARK item',
		'Second plain item',
		'Tasks below.',
		'Task TASKMARK open',
		'Second task',
		'Quote QUOTEMARK line',
		'Col A Col B CELLMARK x other',
		'Bold BOLDMARK after.',
		'STARTMARK middle words ENDMARK',
	].join('\n'),
	blocks: [
		{ type: 'heading', text: 'IME blocks' },
		{ type: 'paragraph', text: 'Paragraph PARAMARK words here.' },
		{ type: 'heading', text: 'Heading HEADMARK words' },
		{ type: 'bullet_list', text: 'List LISTMARK itemSecond plain item' },
		{ type: 'paragraph', text: 'Tasks below.' },
		{ type: 'bullet_list', text: 'Task TASKMARK openSecond task' },
		{ type: 'blockquote', text: 'Quote QUOTEMARK line' },
		{ type: 'table', text: 'Col ACol BCELLMARK xother' },
		{ type: 'paragraph', text: 'Bold BOLDMARK after.' },
		{ type: 'paragraph', text: 'STARTMARK middle words ENDMARK' },
	],
});
/** `before` の `marker` の所に `data` を入れた面(正しい確定)。 */
function typedAt(before: FaceState, s: ImeSpot, data: string): FaceState {
	const put = (t: string) => (s.at === 'before' ? t.replace(s.marker, `${data}${s.marker}`) : t.replace(s.marker, `${s.marker}${data}`));
	return { text: put(before.text), blocks: before.blocks.map((b) => ({ ...b, text: b.text.includes(s.marker) ? put(b.text) : b.text })) };
}

describe('Issue #824: the judgements of the kit tell a right confirm / cancel from a wrong one', () => {
	it('(a)(b)(c): a right confirm passes at every spot of ime-blocks.md', () => {
		for (const s of IME_SPOTS.filter((x) => x.file === IME_BLOCKS_FILE)) {
			const before = blocksFixture();
			const c = confirmChecks(s, before, typedAt(before, s, DATA), [DATA]);
			expect({ id: s.id, a: c.a, b: c.b, c: c.c }).toEqual({ id: s.id, a: true, b: true, c: true });
		}
	});

	it('(a)(b)(c): the empty paragraph — the face becomes the text alone', () => {
		const s = spotById('empty-paragraph');
		const before: FaceState = { text: '', blocks: [{ type: 'paragraph', text: '' }] };
		const ok = confirmChecks(s, before, { text: DATA, blocks: [{ type: 'paragraph', text: DATA }] }, [DATA]);
		expect([ok.a, ok.b, ok.c]).toEqual([true, true, true]);
		const twoBlocks = confirmChecks(s, before, { text: `${DATA}\n`, blocks: [{ type: 'paragraph', text: DATA }, { type: 'paragraph', text: '' }] }, [DATA]);
		expect(twoBlocks.c).toBe(false);
	});

	it('(a) fails: two compositionends, none, ASCII left ("にほn"), an empty data, another kana ("におん", "にほ")', () => {
		const s = spotById('paragraph');
		const before = blocksFixture();
		const after = typedAt(before, s, DATA);
		expect(confirmChecks(s, before, after, [DATA, DATA]).a).toBe(false);
		expect(confirmChecks(s, before, before, []).a).toBe(false);
		expect(confirmChecks(s, before, typedAt(before, s, 'にほn'), ['にほn']).a).toBe(false);
		expect(confirmChecks(s, before, before, ['']).a).toBe(false);
		expect(confirmChecks(s, before, typedAt(before, s, 'におん'), ['におん']).a).toBe(false);
		expect(confirmChecks(s, before, typedAt(before, s, 'にほ'), ['にほ']).a).toBe(false);
		expect(confirmChecks(s, before, typedAt(before, s, IME_KANA), [IME_KANA]).a).toBe(true);
	});

	it('the Return confirmed: an Enter keydown (13 / 229) within 1 s of the compositionend; none, another key or a far one is not', () => {
		const end = [{ type: 'compositionstart', at: 1_000 }, { type: 'compositionend', at: 2_000 }];
		expect(returnSeen([{ key: 'Enter', keyCode: 229, at: 2_005 }], end)).toMatchObject({ enter: true, near: true });
		expect(returnSeen([{ key: 'Enter', keyCode: 13, at: 1_990 }], end)).toMatchObject({ enter: true, near: true });
		expect(returnSeen([], end)).toMatchObject({ enter: false, near: false });
		expect(returnSeen([{ key: 'n', keyCode: 229, at: 1_500 }], end)).toMatchObject({ enter: false, near: false });
		expect(returnSeen([{ key: 'Enter', keyCode: 229, at: 5_000 }], end)).toMatchObject({ enter: true, near: false });
		expect(returnSeen([{ key: 'Enter', keyCode: 229, at: 2_005 }], [{ type: 'compositionstart', at: 1_000 }])).toMatchObject({ enter: true, near: false });
	});

	it('(b) fails: the text twice, at the wrong side of the marker, in another block, or not there', () => {
		const s = spotById('heading');
		const before = blocksFixture();
		const twice = typedAt(typedAt(before, s, DATA), spotById('paragraph'), DATA);
		expect(confirmChecks(s, before, twice, [DATA]).b).toBe(false);
		expect(confirmChecks(s, before, typedAt(before, { ...s, at: 'before' }, DATA), [DATA]).b).toBe(false);
		expect(confirmChecks(s, before, typedAt(before, spotById('quote'), DATA), [DATA]).b).toBe(false);
		expect(confirmChecks(s, before, before, [DATA]).b).toBe(false);
		// the heading turned into a paragraph
		const demoted = typedAt(before, s, DATA);
		demoted.blocks[2] = { ...demoted.blocks[2]!, type: 'paragraph' };
		expect(confirmChecks(s, before, demoted, [DATA]).b).toBe(false);
	});

	it('(c) fails: a block added, a line break added', () => {
		const s = spotById('list-item');
		const before = blocksFixture();
		const after = typedAt(before, s, DATA);
		expect(confirmChecks(s, before, { ...after, blocks: [...after.blocks, { type: 'paragraph', text: '' }] }, [DATA]).c).toBe(false);
		expect(confirmChecks(s, before, { ...after, text: `${after.text}\n` }, [DATA]).c).toBe(false);
	});

	it('(d): the saved bytes differ on the touched line only, that line = the original with the text at the spot', () => {
		for (const s of IME_SPOTS) {
			const original = s.file === IME_BLOCKS_FILE ? IME_BLOCKS_MD : IME_EMPTY_MD;
			const lines = original.split('\n');
			const good = [...lines];
			good[s.line] = expectedSavedLines(s, DATA)[0]!;
			expect(savedChecks(s, original, good.join('\n'), DATA).pass, s.id).toBe(true);
		}
		expect(expectedSavedLines(spotById('paragraph'), DATA)).toEqual(['Paragraph PARAMARKにほん words here.']);
		expect(expectedSavedLines(spotById('heading'), DATA)).toEqual(['## Heading HEADMARKにほん words']);
		expect(expectedSavedLines(spotById('list-item'), DATA)).toEqual(['- List LISTMARKにほん item']);
		expect(expectedSavedLines(spotById('task'), DATA)).toEqual(['- [ ] Task TASKMARKにほん open']);
		expect(expectedSavedLines(spotById('quote'), DATA)).toEqual(['> Quote QUOTEMARKにほん line']);
		expect(expectedSavedLines(spotById('table-cell'), DATA)).toEqual(['| CELLMARKにほん x | other |']);
		expect(expectedSavedLines(spotById('empty-paragraph'), DATA)).toEqual(['にほん']);
		expect(expectedSavedLines(spotById('after-bold'), DATA)).toEqual(['Bold **BOLDMARKにほん** after.', 'Bold **BOLDMARK**にほん after.']);
		expect(expectedSavedLines(spotById('line-start'), DATA)).toEqual(['にほんSTARTMARK middle words ENDMARK']);
		expect(expectedSavedLines(spotById('line-end'), DATA)).toEqual(['STARTMARK middle words ENDMARKにほん']);
		// the empty file: the text alone, no newline added
		expect(savedChecks(spotById('empty-paragraph'), '', DATA, DATA).pass).toBe(true);
		expect(savedChecks(spotById('empty-paragraph'), '', `${DATA}\n`, DATA).pass).toBe(false);
	});

	it('(d) fails: another line rewritten too, CRLF, the final newline lost, the text at another place or twice, nothing confirmed', () => {
		const s = spotById('table-cell');
		const lines = IME_BLOCKS_MD.split('\n');
		const touched = [...lines];
		touched[s.line] = expectedSavedLines(s, DATA)[0]!;
		const good = touched.join('\n');
		expect(savedChecks(s, IME_BLOCKS_MD, good, DATA).pass).toBe(true);
		// the table re-aligned (the delimiter row rewritten as well)
		const realigned = [...touched];
		realigned[s.line - 1] = '| ----- | ----- |';
		expect(savedChecks(s, IME_BLOCKS_MD, realigned.join('\n'), DATA).pass).toBe(false);
		expect(savedChecks(s, IME_BLOCKS_MD, good.replace(/\n/g, '\r\n'), DATA).pass).toBe(false);
		expect(savedChecks(s, IME_BLOCKS_MD, good.replace(/\n$/, ''), DATA).pass).toBe(false);
		expect(savedChecks(s, IME_BLOCKS_MD, `${good}\n`, DATA).pass).toBe(false);
		const elsewhere = [...lines];
		elsewhere[s.line] = '| CELLMARK xにほん | other |';
		expect(savedChecks(s, IME_BLOCKS_MD, elsewhere.join('\n'), DATA).pass).toBe(false);
		const twice = [...lines];
		twice[s.line] = '| CELLMARKにほんにほん x | other |';
		expect(savedChecks(s, IME_BLOCKS_MD, twice.join('\n'), DATA).pass).toBe(false);
		expect(savedChecks(s, IME_BLOCKS_MD, IME_BLOCKS_MD, '').pass).toBe(false);
		expect(savedChecks(s, IME_BLOCKS_MD, IME_BLOCKS_MD, DATA).pass).toBe(false);
		// right after the bold word: the bold lost is not one of the two accepted lines
		const b = spotById('after-bold');
		const unbold = IME_BLOCKS_MD.split('\n');
		unbold[b.line] = 'Bold BOLDMARKにほん after.';
		expect(savedChecks(b, IME_BLOCKS_MD, unbold.join('\n'), DATA).pass).toBe(false);
	});

	it('a conversion is open when the last composition event is not a compositionend (not by counting)', () => {
		const ev = (...types: string[]) => types.map((t, i) => ({ type: t, at: i }));
		expect(compositionOpen(ev())).toBe(false);
		expect(compositionOpen(ev('keydown', 'beforeinput'))).toBe(false);
		expect(compositionOpen(ev('compositionstart'))).toBe(true);
		expect(compositionOpen(ev('compositionstart', 'compositionupdate'))).toBe(true);
		expect(compositionOpen(ev('compositionstart', 'compositionupdate', 'compositionend'))).toBe(false);
		// the task spot on the device (runs 2・3): WebKit starts twice within one conversion, the last event an end = closed
		expect(compositionOpen(ev('compositionstart', 'compositionupdate', 'compositionstart', 'compositionupdate', 'compositionend'))).toBe(false);
		expect(compositionOpen(ev('compositionstart', 'compositionupdate', 'compositionend', 'compositionstart', 'compositionupdate'))).toBe(true);
		// other events after the end do not reopen it
		expect(compositionOpen(ev('compositionstart', 'compositionend', 'beforeinput', 'keydown'))).toBe(false);
		expect(compositionOpen(ev('compositionend', 'compositionstart', 'beforeinput'))).toBe(true);
	});

	it('restoreFailure: the user\'s source put back only when selected without error and read back as requested', () => {
		const user = 'com.apple.inputmethod.Kotoeri.RomajiTyping.Japanese';
		// the answer of device run 8 (gate/out-8 req74-operator.jsonl: all 21 like this)
		const ok = { result: { enable_err: 0, now: { id: user, type: 'TISTypeKeyboardInputMode' }, requested: user, select_err: 0 }, refocus: null, front: null, user_input_source: user };
		expect(restoreFailure(ok)).toBeNull();
		expect(restoreFailure(null)).toBeNull();
		// enable_err is not looked at (an input mode's method may answer non-zero)
		expect(restoreFailure({ ...ok, result: { ...ok.result, enable_err: -50 } })).toBeNull();
		expect(restoreFailure({ ...ok, user_input_source: '' })).not.toBeNull();
		expect(restoreFailure({ ...ok, user_input_source: undefined })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: { error: 'no input source id' } })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: { error: 'realinput inputsource refused', stderr: '', stdout: '' } })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: null })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: { ...ok.result, select_err: -50 } })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: { ...ok.result, now: { id: 'com.apple.inputmethod.Kotoeri.RomajiTyping.Roman' } } })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: { ...ok.result, now: null } })).not.toBeNull();
		expect(restoreFailure({ ...ok, result: { ...ok.result, requested: 'com.apple.keylayout.ABC', now: { id: 'com.apple.keylayout.ABC' } } })).not.toBeNull();
	});

	it('(e)(f): a clean cancel passes; anything left (text, a block, non-ASCII, bytes, a dirty face) fails, and so does a cancel of nothing', () => {
		const before = blocksFixture();
		const shown = { composing: typedAt(before, spotById('paragraph'), 'にほn').text, dirty: false };
		expect(cancelChecks(before, before, [], shown).e).toBe(true);
		expect(cancelChecks(before, before, [''], shown).e).toBe(true);
		expect(cancelChecks(before, typedAt(before, spotById('quote'), DATA), [DATA], shown).e).toBe(false);
		expect(cancelChecks(before, typedAt(before, spotById('quote'), 'nihon'), [], shown).e).toBe(false);
		expect(cancelChecks(before, { ...before, blocks: [...before.blocks, { type: 'paragraph', text: '' }] }, [], shown).e).toBe(false);
		// nothing showed while composing (no non-ASCII on the face): nothing was cancelled
		expect(cancelChecks(before, before, [''], { composing: before.text, dirty: false }).e).toBe(false);
		// the face dirty after the Esc
		expect(cancelChecks(before, before, [''], { ...shown, dirty: true }).e).toBe(false);
		const empty: FaceState = { text: '', blocks: [{ type: 'paragraph', text: '' }] };
		expect(cancelChecks(empty, empty, [], { composing: 'にほn', dirty: false }).e).toBe(true);
		expect(cancelChecks(empty, empty, [], { composing: '', dirty: false }).e).toBe(false);
		expect(cancelChecks(empty, { text: 'に', blocks: [{ type: 'paragraph', text: 'に' }] }, ['に'], { composing: 'にほn', dirty: false }).e).toBe(false);
		expect(cancelSavedCheck(IME_BLOCKS_MD, IME_BLOCKS_MD, false, false)).toBe(true);
		expect(cancelSavedCheck(IME_EMPTY_MD, IME_EMPTY_MD, false, false)).toBe(true);
		expect(cancelSavedCheck(IME_BLOCKS_MD, IME_BLOCKS_MD, true, true)).toBe(true);
		// dirty and the save never came back ok: the bytes are the original's only because nothing was written
		expect(cancelSavedCheck(IME_BLOCKS_MD, IME_BLOCKS_MD, true, false)).toBe(false);
		expect(cancelSavedCheck(IME_BLOCKS_MD, IME_BLOCKS_MD.replace('PARAMARK', 'PARAMARKに'), true, true)).toBe(false);
		expect(cancelSavedCheck(IME_EMPTY_MD, '\n', false, false)).toBe(false);
	});

});
