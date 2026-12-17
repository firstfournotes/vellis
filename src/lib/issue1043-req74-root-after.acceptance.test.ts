/**
 * Issue #1043 の受け入れテスト — 要件74 の実機ゲートの運転手 `scripts/gate-device/req74-gate.sh` の run() の終わりの
 * 「アプリを閉じたあとの root」の事実の行(gate "setup"・item "the root after the app quit, compared with before …")が
 * レポート(req74-report.jsonl)に出ない不具合の回帰止め。
 *
 * ## 不具合(Issue の本文=データとして読んだもの)
 * - その行の jq が `select(($b.files | has(.)) | not)` と書いていて、has の中の `.` が `$b.files`(object)そのものになる
 *   → 「Cannot check whether object has a object key」で jq が exit 5 → コマンド置換が空
 * - fact の `--argjson x "${3:-{\}}"` の既定は bash では `{\}`(不正な JSON)になるので、空の引数で fact が落ちて行が出ない。
 *   同じ既定が同じファイルの oplog・judge・environment_row にもある
 * - 合否・環境の行・終了コードには影響しない
 *
 * ## 受け入れ基準(loop-item が Issue から立てたもの)
 * - AC1: 運転手を(偽の道具で)乾いていない実行で最後まで走らせたとき、req74-report.jsonl に gate "setup"・item が
 *   "the root after the app quit" で始まる行が1つ出て、changed・added・removed の3つの配列を持つ。root で増えたファイルは
 *   added に、消えたファイルは removed に、中身の変わったファイルは changed に入る(前後で同じファイルはどれにも入らない)
 * - AC2: fact(と同じファイルの judge・oplog・environment_row)を追加の JSON なし(引数を省く/空文字)で呼んでも、
 *   正しい JSON の行が出る(`{\}` で落ちない)。範囲は req74-gate.sh だけ(ほかの req*-gate.sh は範囲外)
 * - AC3: 合否(judge の行)・環境の行・終了コードは直す前と変わらない(既存のテストが緑のまま)
 *
 * ## 判定の仕方
 * - AC1・AC3(振る舞い): req74-gate.sh と lib.sh を一時フォルダの `scripts/gate-device/` に写し、そこで起動する
 *   (issue824-ime-gate.acceptance.test.ts の makeDriverSandbox と同じ型)。偽の req74-fixtures.sh が root に
 *   段 1 の need_files(空のファイル)と、比べるためのファイル(KEEP・EDIT・GONE・TOUCH)を作る。偽の pnpm(仕様の代わり)が
 *   運転手の書き出す VELLIS_GATE_REQ74_ROOT の root で、ファイルを足す(ADD)・消す(GONE)・中身を書き換える(EDIT)・
 *   中身を変えず mtime だけ変える(TOUCH)。下のフォルダ(sub/)のファイルも混ぜる(相対のパスで出ること)。
 *   VELLIS_GATE_BIN / AXTOOL / REALINPUT / SUBMENU と、PATH の先頭の ioreg・nm・pnpm・tauri-webdriver は偽物
 *   (本物の入力・画面・アプリ・wdio には触れない)。HOME・TMPDIR も一時フォルダ。
 * - AC2(関数の定義): 運転手のソースから oplog・judge・fact・environment_row の定義(`name() {` から行頭の `}` まで)を
 *   取り出し、`bash -c` で呼んで、出た行を JSON.parse する(引数を省く・空文字・JSON を渡す、の3通り)。
 * - AC3: 直す前(このテストを書いた時点の運転手)に、同じ偽の道具で走らせて見た合否の行・環境の行・終了コードを
 *   期待として固定する(EXPECTED_JUDGES・EXPECTED_ENVIRONMENT・EXPECTED_STATUS)。
 *
 * ## 判断の記録(test-writer・2026-12-14)
 * - AC1 の changed に、増えたファイル(ADD)が入ってよいかは基準に書かれていない(直す前の式は before に無いファイルを
 *   sha256 の比べで changed にも入れる)。基準の文言(増えたファイルは added に・中身の変わったファイルは changed に・
 *   同じファイルはどれにも入らない)だけを確かめ、ADD が changed に入るか入らないかは固めない(どちらでも緑)
 * - 「前後で同じファイル」は中身(sha256)で見る: mtime だけ変わったファイル(TOUCH)もどれにも入らないことを確かめる
 *   (運転手の root_manifest は sha256 と mtime を持つが、changed は中身の変化。契約の「which files the gates changed」)
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(__dirname, '../..');
const gateDir = join(repoRoot, 'scripts', 'gate-device');
const driverScript = join(gateDir, 'req74-gate.sh');
const libScript = join(gateDir, 'lib.sh');

/** 1 回の起動の上限(偽の道具は bash と jq だけなので数秒で済む)。 */
const RUN_LIMIT_MS = 90_000;

const ROOT_AFTER_ITEM = 'the root after the app quit';

/** 段 1 の need_files(運転手の run() の stage_has 1 の行)。偽のフィクスチャが空のファイルで作る=setup の判定が通る。 */
const STAGE1_FILES = ['app.ts', 'main.rs', 'tool.py', 'config.yaml', 'run.sh', 'query.graphql', 'settings.json', 'notes.txt', 'crlf.txt', 'mixed.txt', 'bom.txt', 'japanese.txt', 'app.log', 'big.ts', 'notes.md'];

/** 比べるためのファイル(root からの相対のパス)。 */
const KEEP = ['keep.txt', 'sub/keep.md']; // 前後で何もしない
const TOUCH = ['touched.txt']; // 中身はそのまま・mtime だけ変える
const EDIT = ['edit.md', 'sub/edit.txt']; // 中身を書き換える
const GONE = ['gone.txt', 'sub/gone.md']; // 消す
const ADD = ['added.txt', 'sub2/added.md']; // 足す(新しいフォルダの下も)

type DriverRun = { status: number | null; stdout: string; stderr: string; report: Record<string, unknown>[]; pnpmCalled: boolean };

function makeDriverSandbox(): { dir: string; run: () => DriverRun } {
	const dir = mkdtempSync(join(tmpdir(), 'vellis-issue1043-drv-'));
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
	// 偽のフィクスチャ: 段 1 の need_files(空)と、比べるためのファイル
	const made = [...STAGE1_FILES, ...KEEP, ...TOUCH, ...EDIT, ...GONE];
	exe(
		join(gd, 'req74-fixtures.sh'),
		[
			'set -e',
			'root=${1:?}; mkdir -p "$root"; root="$(cd "$root" && pwd -P)"',
			...made.map((f) => `mkdir -p "$(dirname "$root/${f}")"; printf '%s\\n' 'before ${f}' >"$root/${f}"`),
			// mtime を過去に寄せる(偽の pnpm が TOUCH の mtime を今にする=mtime だけ変わる)
			...TOUCH.map((f) => `touch -t 202001010000 "$root/${f}"`),
			'echo "$root"',
		].join('\n'),
	);
	// dev-features のビルドと答える偽の実行ファイル(名前は vellis 以外)
	exe(join(tools, 'vellis-gate1043'), 'if [[ "$1" == --print-build-info ]]; then echo \'{"version":"0.0.0","flags":{"ai_marks":true}}\'; exit 0; fi; exit 0');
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
	exe(join(bin, 'tauri-webdriver'), 'sleep 2');
	// 偽の pnpm(仕様の代わり): 運転手の root(VELLIS_GATE_REQ74_ROOT)のファイルを足す・消す・書き換える・mtime だけ変える
	exe(
		join(bin, 'pnpm'),
		[
			`echo called >"${join(dir, 'pnpm.called')}"`,
			'r="${VELLIS_GATE_REQ74_ROOT:?}"',
			...EDIT.map((f) => `printf '%s\\n' 'after ${f}' >"$r/${f}"`),
			...GONE.map((f) => `rm -f "$r/${f}"`),
			...ADD.map((f) => `mkdir -p "$(dirname "$r/${f}")"; printf '%s\\n' 'added ${f}' >"$r/${f}"`),
			...TOUCH.map((f) => `touch "$r/${f}"`),
			'exit 0',
		].join('\n'),
	);
	const run = (): DriverRun => {
		const out = join(dir, 'out');
		rmSync(out, { recursive: true, force: true });
		rmSync(join(dir, 'pnpm.called'), { force: true });
		const port = 49_000 + Math.floor(Math.random() * 2_000) * 2;
		const env: NodeJS.ProcessEnv = {
			PATH: `${bin}:${process.env.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin'}`,
			HOME: home,
			TMPDIR: `${tmp}/`,
			LANG: 'en_US.UTF-8',
			VELLIS_GATE_BIN: join(tools, 'vellis-gate1043'),
			VELLIS_GATE_AXTOOL: join(tools, 'axtool'),
			VELLIS_GATE_REALINPUT: join(tools, 'realinput'),
			VELLIS_GATE_SUBMENU: join(tools, 'submenu'),
			VELLIS_GATE_OUT: out,
			VELLIS_GATE_REQ74_STAGE: '1',
			VELLIS_GATE_PROXY_PORT: String(port),
			TAURI_WEBDRIVER_PORT: String(port + 1),
			VELLIS_GATE_QUIT_WAIT: '1',
		};
		const r = spawnSync('bash', [join(gd, 'req74-gate.sh')], { cwd: dir, env, encoding: 'utf8', timeout: RUN_LIMIT_MS });
		const reportFile = join(out, 'req74-report.jsonl');
		const report = existsSync(reportFile)
			? readFileSync(reportFile, 'utf8')
					.split('\n')
					.filter(Boolean)
					.map((l) => JSON.parse(l) as Record<string, unknown>)
			: [];
		return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', report, pnpmCalled: existsSync(join(dir, 'pnpm.called')) };
	};
	return { dir, run };
}

const rootAfterRows = (r: DriverRun) => r.report.filter((x) => x.gate === 'setup' && typeof x.item === 'string' && x.item.startsWith(ROOT_AFTER_ITEM));
const sorted = (xs: unknown) => (Array.isArray(xs) ? [...(xs as string[])].sort() : xs);

// ───────────────────────── AC1・AC3: 運転手を最後まで走らせる(振る舞い)─────────────────────────

/**
 * AC3 の期待: 直す前の運転手(このテストを書いた時点)を、上の偽の道具で走らせて見た合否の行と終了コード。
 * 合否の行 = pass を持つ行の {gate, item, pass}。
 */
const EXPECTED_JUDGES = [
	{ gate: 'setup', item: 'the fixtures of the selected stages (1) are in the root', pass: true },
	{
		gate: 'build',
		item: '--print-build-info: flags holds neither editor_file nor editor_inline (removed = AC-74-46) and flags.ai_marks = true (the dev-features build the gate needs; nm shows the dev-features symbol)',
		pass: true,
	},
	{
		gate: 6,
		item: 'after the app quit: no .<name>.vellis-tmp is left under the root (saves that were refused by the hash check wrote nothing; saves that went through renamed their tmp away)',
		pass: true,
	},
];

describe('Issue #1043: req74-gate.sh reports the root after the app quit (changed / added / removed) at the end of run()', () => {
	let sandbox: ReturnType<typeof makeDriverSandbox>;
	let r: DriverRun;
	beforeAll(() => {
		sandbox = makeDriverSandbox();
		r = sandbox.run();
	}, RUN_LIMIT_MS);
	afterAll(() => {
		if (sandbox) rmSync(sandbox.dir, { recursive: true, force: true });
	});
	const why = () => `status ${r.status}; stderr: ${r.stderr.slice(-1200)}`;

	it('the run is not dry and reaches the end of run(): the spec (the fake pnpm) ran and the oplog "end" step is reached', () => {
		expect(r.pnpmCalled, `the spec was started (${why()})`).toBe(true);
		expect(r.report.some((x) => x.gate === 'dry'), 'not a dry run').toBe(false);
		// the judge 6 row is written just before the root-after fact: the run got that far
		expect(r.report.some((x) => x.gate === 6), `run() reached the leftover-tmp judge (${why()})`).toBe(true);
	});

	it('AC1: exactly one row of gate "setup" whose item starts with "the root after the app quit", with the arrays changed, added and removed', () => {
		const rows = rootAfterRows(r);
		expect(rows, `one root-after row (${why()})`).toHaveLength(1);
		const row = rows[0]!;
		for (const k of ['changed', 'added', 'removed'] as const) {
			expect(Array.isArray(row[k]), `${k} is an array: ${JSON.stringify(row[k])}`).toBe(true);
			for (const f of row[k] as unknown[]) expect(typeof f, `${k}: ${JSON.stringify(f)}`).toBe('string');
		}
		expect(row.side).toBe('dev');
		expect(row.by).toBe('driver');
	});

	it('AC1: the files the spec added are in added (relative to the root, a new folder too), and nothing else is', () => {
		const row = rootAfterRows(r)[0];
		expect(row, `the root-after row (${why()})`).toBeDefined();
		expect(sorted(row!.added)).toEqual([...ADD].sort());
	});

	it('AC1: the files the spec removed are in removed, and nothing else is', () => {
		const row = rootAfterRows(r)[0];
		expect(row, `the root-after row (${why()})`).toBeDefined();
		expect(sorted(row!.removed)).toEqual([...GONE].sort());
	});

	it('AC1: the files whose content the spec rewrote are in changed; a file left alone, or only touched (mtime), is in none of the three', () => {
		const row = rootAfterRows(r)[0];
		expect(row, `the root-after row (${why()})`).toBeDefined();
		const changed = row!.changed as string[];
		for (const f of EDIT) expect(changed, `${f} was rewritten`).toContain(f);
		for (const f of GONE) expect(changed, `${f} was removed (removed, not changed)`).not.toContain(f);
		// changed holds only rewritten files (an added file may or may not be counted there: see 判断の記録)
		for (const f of changed) expect([...EDIT, ...ADD], `changed has ${f}`).toContain(f);
		const all = [...changed, ...(row!.added as string[]), ...(row!.removed as string[])];
		for (const f of [...KEEP, ...TOUCH, ...STAGE1_FILES]) expect(all, `${f} is the same before and after`).not.toContain(f);
	});

	it('AC3: the judge rows (gate, item, pass) are those of before the fix', () => {
		const judges = r.report.filter((x) => x.pass !== undefined && x.pass !== null).map((x) => ({ gate: x.gate, item: x.item, pass: x.pass }));
		expect(judges, why()).toEqual(EXPECTED_JUDGES);
	});

	it('AC3: no environment row (as before the fix), and the exit code is 0 (as before the fix)', () => {
		const envRows = r.report.filter((x) => x.gate === 'environment');
		expect(envRows, why()).toEqual([]);
		expect(r.status, why()).toBe(0);
	});
});

// ───────────────────────── AC2: 追加の JSON なしで呼ぶ(関数の定義)─────────────────────────

const HELPERS = ['oplog', 'judge', 'fact', 'environment_row'] as const;
type Helper = (typeof HELPERS)[number];

/** 運転手のソースから `name() {` で始まり行頭の `}` で終わる定義を取り出す。 */
function definitionOf(src: string, name: Helper): string | null {
	const lines = src.split('\n');
	const start = lines.findIndex((l) => new RegExp(`^${name}\\(\\)\\s*\\{`).test(l));
	if (start < 0) return null;
	const end = lines.findIndex((l, i) => i >= start && /^\}\s*$/.test(l));
	if (end < 0) return null;
	return lines.slice(start, end + 1).join('\n');
}

describe('Issue #1043: oplog・judge・fact・environment_row of req74-gate.sh write a valid JSON row without the extra JSON (omitted or empty)', () => {
	const src = readFileSync(driverScript, 'utf8');
	const defs = Object.fromEntries(HELPERS.map((h) => [h, definitionOf(src, h)])) as Record<Helper, string | null>;
	let tmp = '';
	beforeAll(() => {
		tmp = mkdtempSync(join(tmpdir(), 'vellis-issue1043-fn-'));
	});
	afterAll(() => {
		if (tmp) rmSync(tmp, { recursive: true, force: true });
	});

	let n = 0;
	/** 定義を読み込んだ bash で `call` を走らせ、report か oplog のファイルに出た行を返す。 */
	const call = (name: Helper, args: string[]) => {
		const def = defs[name];
		expect(def, `${name}() is defined in req74-gate.sh`).not.toBeNull();
		const k = ++n;
		const report = join(tmp, `report-${k}.jsonl`);
		const oplog = join(tmp, `oplog-${k}.jsonl`);
		const script = [
			'now() { echo 1765700000.000; }',
			`report=${JSON.stringify(report)}`,
			`oplog=${JSON.stringify(oplog)}`,
			'side="dev"',
			def!,
			`${name} "$@"`,
		].join('\n');
		const r = spawnSync('bash', ['-c', script, 'bash', ...args], { encoding: 'utf8', timeout: 30_000 });
		const file = name === 'oplog' ? oplog : report;
		const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
		return { status: r.status, stderr: r.stderr ?? '', lines };
	};
	const parsedOne = (res: ReturnType<typeof call>, what: string) => {
		expect(res.lines, `${what}: one row (status ${res.status}; stderr: ${res.stderr.slice(-400)})`).toHaveLength(1);
		return JSON.parse(res.lines[0]!) as Record<string, unknown>;
	};

	it('the four definitions are found in the driver', () => {
		for (const h of HELPERS) expect(defs[h], h).not.toBeNull();
	});

	for (const [label, extra] of [
		['omitted', [] as string[]],
		['an empty string', ['']],
	] as const) {
		it(`fact with the extra JSON ${label}: {gate, item, side, by} (gate "setup" stays a string, gate "6" becomes 6)`, () => {
			expect(parsedOne(call('fact', ['setup', 'a fact', ...extra]), 'fact')).toEqual({ gate: 'setup', item: 'a fact', side: 'dev', by: 'driver' });
			expect(parsedOne(call('fact', ['6', 'a numbered fact', ...extra]), 'fact 6')).toEqual({ gate: 6, item: 'a numbered fact', side: 'dev', by: 'driver' });
		});

		it(`judge with the extra JSON ${label}: {gate, item, pass, side, by}`, () => {
			expect(parsedOne(call('judge', ['setup', 'a judge', 'true', ...extra]), 'judge true')).toEqual({ gate: 'setup', item: 'a judge', pass: true, side: 'dev', by: 'driver' });
			expect(parsedOne(call('judge', ['6', 'a judge', 'false', ...extra]), 'judge false')).toEqual({ gate: 6, item: 'a judge', pass: false, side: 'dev', by: 'driver' });
		});

		it(`environment_row with the extra JSON ${label}: {gate "environment", item, reason, side, by}`, () => {
			expect(parsedOne(call('environment_row', ['a reason', ...extra]), 'environment_row')).toEqual({ gate: 'environment', item: 'a reason', reason: 'a reason', side: 'dev', by: 'driver' });
		});

		it(`oplog with the extra JSON ${label}: {label, t, side}`, () => {
			expect(parsedOne(call('oplog', ['a step', ...extra]), 'oplog')).toEqual({ label: 'a step', t: 1765700000, side: 'dev' });
		});
	}

	it('an extra JSON given is still merged into the row (fact・judge・environment_row・oplog)', () => {
		expect(parsedOne(call('fact', ['setup', 'f', '{"k":1,"xs":["a"]}']), 'fact')).toMatchObject({ gate: 'setup', item: 'f', k: 1, xs: ['a'] });
		expect(parsedOne(call('judge', ['setup', 'j', 'true', '{"k":2}']), 'judge')).toMatchObject({ pass: true, k: 2 });
		expect(parsedOne(call('environment_row', ['e', '{"k":3}']), 'environment_row')).toMatchObject({ gate: 'environment', k: 3 });
		expect(parsedOne(call('oplog', ['o', '{"k":4}']), 'oplog')).toMatchObject({ label: 'o', k: 4 });
	});
});
