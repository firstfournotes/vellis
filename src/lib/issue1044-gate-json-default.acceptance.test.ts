/**
 * Issue #1044 の受け入れテスト — `scripts/gate-device/` の req80・req83・req84・req88・req56 の運転手(gate.sh)の
 * 補助関数(oplog・judge・fact・environment_row)の、追加の JSON の既定 `"${N:-{\}}"` の回帰止め。
 *
 * ## 不具合(Issue の本文=データとして読んだもの)
 * - bash(macOS の /bin/bash 3.2 を含む)では `"${N:-{\}}"` の既定が `{\}`(不正な JSON)に展開される。
 *   追加の JSON を省いた/空文字で呼ぶと `jq --argjson` が落ちて行が出ない(運転手は set -euo pipefail なので止まりうる)
 * - #1043 で req74-gate.sh だけを `"${N:-"{}"}"` に直した。同じ書き方が req80・83・84・88・56 に残っている
 *
 * ## 受け入れ基準(オーケストレーターが Issue から立てたもの)
 * - AC1: 5 本それぞれの oplog・judge・fact・environment_row(そのファイルにあるものすべて)を、追加の JSON を省いて/空文字で
 *   呼んでも、正しい JSON の行がちょうど 1 行出る(oplog は oplog のファイルへ、ほかは report へ)。行の中身は、
 *   そのファイルの関数の jq の式どおり(追加の JSON が空オブジェクトのときの形)
 * - AC2: 追加の JSON を渡したときは、今までどおりその中身が行にマージされる
 * - AC3: scripts/ の下の *.sh に `{\}` の既定が残っていない(req74 を含む全部)
 * - AC4: ほかの振る舞いは変えない(既存のテストが緑のまま。このファイルでは確かめない)
 *
 * ## 判定の仕方
 * - 運転手のソースから関数の定義(`name() {` から行頭の `}` まで)を取り出し、`/bin/bash -c` で now()・report・oplog・
 *   side・variant を用意して呼び、出た行を JSON.parse する(省く・空文字・JSON を渡す、の 3 通り)。
 *   bash は /bin/bash(3.2)を明示する(PATH の bash が別物でも、利用者の Mac の bash の振る舞いで固めるため)
 * - 対象の関数は実物に合わせて明示する(9 つ): req56・req80・req83 は oplog だけ、req84 は 4 つ、req88 は oplog と environment_row
 * - side: req84 は `${side:-}`(運転手の side。テストでは "dev")、req88 は `$variant`(テストでは "aqua"。side は別の値を
 *   入れておき、行の side が variant から来ることも確かめる)
 *
 * ## 判断の記録(test-writer・2026-12-14)
 * - 「ちょうど 1 行」は出力のファイル(oplog / report)の行で数える(tee の stderr の写しは数えない)
 * - AC3 の対象は scripts/ の下のすべての *.sh(下のフォルダも)。形は `:-{\}`(既定の値が `{\}` で始まるもの)を 0 件とする
 * - 追加の JSON を渡す場合は、マージされた行の全体を toEqual で固める(既定の形+渡した鍵。渡した鍵が既定の鍵と重なる
 *   場合の上書きは基準に無いので、重ならない鍵だけで確かめる)
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(__dirname, '../..');
const scriptsDir = join(repoRoot, 'scripts');
const gateDir = join(scriptsDir, 'gate-device');

/** bash 3.2 の振る舞いで固める(macOS の /bin/bash)。 */
const BASH = '/bin/bash';

const NOW = 1765700000;
const SIDE = 'dev';
const VARIANT = 'aqua';

type Helper = 'oplog' | 'judge' | 'fact' | 'environment_row';

/** 対象の関数(実物に合わせた 9 つ)。side=行の side の期待(side を持たない行は null)。 */
const TARGETS: { file: string; helpers: Helper[]; side: string | null }[] = [
	{ file: 'req56-gate.sh', helpers: ['oplog'], side: null },
	{ file: 'req80-gate.sh', helpers: ['oplog'], side: null },
	{ file: 'req83-gate.sh', helpers: ['oplog'], side: null },
	{ file: 'req84-gate.sh', helpers: ['oplog', 'judge', 'fact', 'environment_row'], side: SIDE },
	{ file: 'req88-gate.sh', helpers: ['oplog', 'environment_row'], side: VARIANT },
];

/** 運転手のソースから `name() {` で始まり行頭の `}` で終わる定義を取り出す。 */
function definitionOf(src: string, name: Helper): string | null {
	const lines = src.split('\n');
	const start = lines.findIndex((l) => new RegExp(`^${name}\\(\\)\\s*\\{`).test(l));
	if (start < 0) return null;
	const end = lines.findIndex((l, i) => i >= start && /^\}\s*$/.test(l));
	if (end < 0) return null;
	return lines.slice(start, end + 1).join('\n');
}

/** 関数ごとの呼び方(追加の JSON の前までの引数)と、追加の JSON が空オブジェクトのときの行の形。 */
type Case = { what: string; args: string[]; expected: Record<string, unknown> };
function casesOf(helper: Helper, side: string | null): Case[] {
	const s = side === null ? {} : { side };
	switch (helper) {
		case 'oplog':
			return [{ what: 'oplog', args: ['a step'], expected: { label: 'a step', t: NOW, ...s } }];
		case 'judge':
			return [
				{ what: 'judge true (gate "setup" stays a string)', args: ['setup', 'a judge', 'true'], expected: { gate: 'setup', item: 'a judge', pass: true, ...s, by: 'driver' } },
				{ what: 'judge false (gate "6" becomes 6)', args: ['6', 'a judge', 'false'], expected: { gate: 6, item: 'a judge', pass: false, ...s, by: 'driver' } },
			];
		case 'fact':
			return [
				{ what: 'fact (gate "setup" stays a string)', args: ['setup', 'a fact'], expected: { gate: 'setup', item: 'a fact', ...s, by: 'driver' } },
				{ what: 'fact (gate "6" becomes 6)', args: ['6', 'a numbered fact'], expected: { gate: 6, item: 'a numbered fact', ...s, by: 'driver' } },
			];
		case 'environment_row':
			return [{ what: 'environment_row', args: ['a reason'], expected: { gate: 'environment', item: 'a reason', reason: 'a reason', ...s, by: 'driver' } }];
	}
}

for (const { file, helpers, side } of TARGETS) {
	describe(`Issue #1044: ${file} — ${helpers.join('・')} write a valid JSON row without the extra JSON (omitted or empty)`, () => {
		const src = readFileSync(join(gateDir, file), 'utf8');
		const defs = Object.fromEntries(helpers.map((h) => [h, definitionOf(src, h)])) as Record<Helper, string | null>;
		let tmp = '';
		beforeAll(() => {
			tmp = mkdtempSync(join(tmpdir(), 'vellis-issue1044-fn-'));
		});
		afterAll(() => {
			if (tmp) rmSync(tmp, { recursive: true, force: true });
		});

		let n = 0;
		/** 定義を読み込んだ /bin/bash で呼び、report か oplog のファイルに出た行を返す。 */
		const call = (name: Helper, args: string[]) => {
			const def = defs[name];
			expect(def, `${name}() is defined in ${file}`).not.toBeNull();
			const k = ++n;
			const report = join(tmp, `report-${k}.jsonl`);
			const oplog = join(tmp, `oplog-${k}.jsonl`);
			const script = [
				`now() { echo ${NOW}.000; }`,
				`report=${JSON.stringify(report)}`,
				`oplog=${JSON.stringify(oplog)}`,
				// 行の side が $variant から来る対象(req88)では、side は別の値にしておく
				`side=${JSON.stringify(side === VARIANT ? 'not-the-variant' : SIDE)}`,
				`variant=${JSON.stringify(VARIANT)}`,
				def!,
				`${name} "$@"`,
			].join('\n');
			const r = spawnSync(BASH, ['-c', script, 'bash', ...args], { encoding: 'utf8', timeout: 30_000 });
			const out = name === 'oplog' ? oplog : report;
			const lines = existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean) : [];
			return { status: r.status, stderr: r.stderr ?? '', lines };
		};
		const parsedOne = (res: ReturnType<typeof call>, what: string) => {
			expect(res.lines, `${file} ${what}: exactly one row (status ${res.status}; stderr: ${res.stderr.slice(-400)})`).toHaveLength(1);
			const l = res.lines[0]!;
			try {
				return JSON.parse(l) as Record<string, unknown>;
			} catch {
				throw new Error(`${file} ${what}: not JSON: ${l}`);
			}
		};

		it(`the definitions of ${helpers.join('・')} are found in ${file}`, () => {
			for (const h of helpers) expect(defs[h], `${h}() in ${file}`).not.toBeNull();
		});

		for (const helper of helpers) {
			for (const [label, extra] of [
				['omitted', [] as string[]],
				['an empty string', ['']],
			] as const) {
				it(`${file} ${helper} with the extra JSON ${label}: one valid JSON row in the shape of its jq`, () => {
					for (const c of casesOf(helper, side)) {
						expect(parsedOne(call(helper, [...c.args, ...extra]), `${c.what} (extra ${label})`)).toEqual(c.expected);
					}
				});
			}

			it(`${file} ${helper} with an extra JSON given: its keys are merged into the row`, () => {
				for (const c of casesOf(helper, side)) {
					expect(parsedOne(call(helper, [...c.args, '{"k":1,"xs":["a"],"o":{"p":true}}']), `${c.what} (extra given)`)).toEqual({
						...c.expected,
						k: 1,
						xs: ['a'],
						o: { p: true },
					});
				}
			});
		}
	});
}

describe('Issue #1044: no `{\\}` default is left in the shell scripts under scripts/ (regression guard, req74 included)', () => {
	const shFiles = (dir: string): string[] =>
		readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
			const p = join(dir, e.name);
			if (e.isDirectory()) return shFiles(p);
			return e.isFile() && e.name.endsWith('.sh') ? [p] : [];
		});

	it('every *.sh under scripts/ has 0 occurrences of the `:-{\\}` default', () => {
		const files = shFiles(scriptsDir);
		expect(files.length, 'some *.sh files are found under scripts/').toBeGreaterThan(0);
		expect(files.map((f) => relative(repoRoot, f)), 'the five drivers and req74 are among them').toEqual(
			expect.arrayContaining(['req56', 'req74', 'req80', 'req83', 'req84', 'req88'].map((r) => `scripts/gate-device/${r}-gate.sh`)),
		);
		const hits = files.flatMap((f) =>
			readFileSync(f, 'utf8')
				.split('\n')
				.flatMap((l, i) => (/:-\{\\\}/.test(l) ? [`${relative(repoRoot, f)}:${i + 1}: ${l.trim()}`] : [])),
		);
		expect(hits, 'lines with the `:-{\\}` default').toEqual([]);
	});
});
