/**
 * 要件96 ステージ3 の受け入れテスト — main を取り込んだ枝の線の純関数(docs/requirements/req-96.md 契約15 / AC-96-20・AC-96-21。
 * unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-09・docs/requirements/req-96-interfaces.md「ステージ3」)
 * ```ts
 * // src/lib/branches/model.ts(足す。どちらも省略できる=古い形の答え・既存の fixture をそのまま通す=契約15 の 7)
 * export interface BranchRow { …既存の欄…; origin?: string; trunkMerges?: string[] }
 * // src/lib/branches/graph.ts(足す)
 * export interface GraphMerge { toLane: number; color: number; dashed: boolean; branch: string }
 * //   合流の線 1 本。取り込んだ所 P の幹の点の行に置く(その行の点=列 0 から、上の toLane の枝の線へ入る曲線)。
 * //   color / dashed はその枝の色・点線(契約15 の 3)。branch=枝の名前
 * interface GraphRowBase { …既存の欄…; merges: GraphMerge[] }   // 全部の行にある。toLane の昇順。幹の行(trunk-tip / trunk-point)の外は []
 * ```
 *
 * ## 決め方(契約15)
 * - 枝の出元 origin = `row.origin` が空でない文字列ならそれ、無い・空なら `row.base`。trunkMerges = `row.trunkMerges ?? []`
 * - 行の置き場は今のまま(base の組・組の中の並びも今のまま)。組の中の親子は今のまま(同じ組の親)。組が違う親を持つ子は、その組の最上位
 * - 線の終わり: 親が見えていれば親の行(組が違っても。lineEnd 'branch')、そうでなければ origin の幹の点の行(lineEnd 'trunk')。
 *   枝の行から終わりの行の直前までの行の through にその線、終わりの行の ends に入る
 * - 描く幹の点: 今の点(先頭・タグ・見える枝の base)に、見える枝の origin と、合流の線を描く P を足す。合流の線を描かない P は描かない
 *   (隠れた点として前後の数を足す=判断 32 のまま)。trunkPoints に無い origin は base と同じく補う(判断 39)。trunkPoints に無い P は無視
 * - 合流の線: 見える枝の trunkMerges の P ごとに、P の行がその枝の行と終わりの行の間(両端を含まない)にあれば、P の行の merges に 1 本
 * - 列: 鎖は同じ組の中の親子だけでつなぐ(組が違う親とは別の鎖=契約15 の 4)。鎖の区間=[上端の行, 終わりの行]。決め方は判断 34 のまま
 * - depth = 見えている親をたどった数(組が違っても数える=契約15 の 5)
 * - 色は判断 36 のまま(並びの順に 2〜8・見えている子(組が違っても)と同じ色なら次へ)
 *
 * 実装前の見立て(赤の理由): GraphRow に merges が無い・組が違う親の子の線が幹へ入る・線が origin まで延びない・depth が組の中だけ。
 */
import { describe, expect, test } from 'vitest';
import { BRANCH_COLOR_MAX, BRANCH_COLOR_MIN, layoutBranchGraph, type GraphRow } from './graph';
import type { BranchRow, ReleaseMark, TrunkInfo, TrunkPoint } from './model';

// ---------------------------------------------------------------------------
// fixtures(graph.acceptance.test.ts と同じ形。origin / trunkMerges は場面ごとに足す)
// ---------------------------------------------------------------------------

const SHA = (c: string) => c.repeat(40);
const TRUNK: TrunkInfo = { name: 'main', fullRef: 'refs/remotes/origin/main', sha: SHA('f') };

function pt(sha: string, subject: string, committedAt: number, gapAfter: number | null): TrunkPoint {
	return { sha, subject, committedAt, gapAfter };
}

function br(name: string, over: Partial<BranchRow> = {}): BranchRow {
	return {
		name,
		tip: `tip-${name}`,
		ahead: 1,
		behind: 0,
		base: SHA('a'),
		baseSubject: 'fork a',
		baseCommittedAt: 700,
		committedAt: 100,
		merged: false,
		parent: null,
		localOnly: false,
		remoteOnly: false,
		localAhead: 0,
		localBehind: 0,
		pr: null,
		build: null,
		olderBuilds: [],
		installed: false,
		webUrl: null,
		subject: `subject of ${name}`,
		...over,
	};
}

function tag(name: string, sha: string): ReleaseMark {
	return { tag: name, sha, installed: false, installable: true, webUrl: null };
}

type Input = Parameters<typeof layoutBranchGraph>[0];
type Graph = ReturnType<typeof layoutBranchGraph>;
type BranchGraphRow = Extract<GraphRow, { kind: 'branch' }>;
type TrunkGraphRow = Extract<GraphRow, { kind: 'trunk-tip' | 'trunk-point' }>;

/** 比べやすい形(key と row は見ない)。merges も比べる。 */
function pick(r: GraphRow) {
	const base = { kind: r.kind, lane: r.lane, color: r.color, dashed: r.dashed, through: r.through, ends: r.ends, continues: r.continues, merges: r.merges };
	switch (r.kind) {
		case 'trunk-tip':
			return { ...base, sha: r.sha, trunkName: r.trunkName, tags: r.tags.map((t) => t.tag) };
		case 'trunk-point':
			return { ...base, sha: r.sha, tags: r.tags.map((t) => t.tag) };
		case 'gap':
			return { ...base, count: r.count };
		case 'branch':
			return { ...base, name: r.row.name, depth: r.depth, lineEnd: r.lineEnd };
	}
}

/** stage2 までの比べ方(merges を見ない)。取り込みの無い入力で今と同じかを見る。 */
function pickStage2(r: GraphRow) {
	const { merges: _merges, ...rest } = pick(r);
	return rest;
}

const line = (lane: number, color: number, dashed = false) => ({ lane, color, dashed });
const end = (fromLane: number, color: number, dashed = false) => ({ fromLane, color, dashed });
const mg = (toLane: number, color: number, branch: string, dashed = false) => ({ toLane, color, dashed, branch });
const TL = line(0, 1);
const TE = end(0, 1);

const names = (rows: GraphRow[]) => rows.filter((r): r is BranchGraphRow => r.kind === 'branch').map((r) => r.row.name);
const kinds = (rows: GraphRow[]) => rows.map((r) => r.kind);
const branchRow = (rows: GraphRow[], name: string): BranchGraphRow => {
	const r = rows.find((x): x is BranchGraphRow => x.kind === 'branch' && x.row.name === name);
	expect(r, `branch row ${name} in ${names(rows).join(', ')}`).toBeDefined();
	return r!;
};
const trunkRowIndex = (rows: GraphRow[], sha: string) => rows.findIndex((x) => (x.kind === 'trunk-tip' || x.kind === 'trunk-point') && x.sha === sha);
const allMerges = (rows: GraphRow[]) => rows.flatMap((r) => r.merges.map((m) => ({ ...m, at: r.key })));

function lanesUsed(r: GraphRow): Set<number> {
	const s = new Set<number>();
	if (r.kind !== 'gap') s.add(r.lane);
	for (const t of r.through) s.add(t.lane);
	for (const e of r.ends) s.add(e.fromLane);
	return s;
}

/**
 * 全部の場面で成り立つ性質(契約15)。graph.acceptance.test.ts の checkInvariants のうち、組をまたぐ線と合わないもの
 * (子孫が親の直前に続く)を除き、線の終わり・通り抜け・合流の線・深さを足したもの。
 */
function checkStage3(graph: Graph, input: Input, showMerged: boolean) {
	const { rows, laneCount } = graph;
	const visible = input.rows.filter((r) => showMerged || !r.merged);
	const visibleByName = new Map(visible.map((r) => [r.name, r]));
	expect([...names(rows)].sort()).toEqual(visible.map((r) => r.name).sort());
	expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);

	for (const r of rows) {
		expect(Array.isArray(r.merges), `${r.key}: merges is an array`).toBe(true);
		if (r.kind !== 'trunk-tip' && r.kind !== 'trunk-point') expect(r.merges, `${r.key}: only trunk rows carry merges`).toEqual([]);
		expect(r.merges.map((m) => m.toLane)).toEqual([...r.merges.map((m) => m.toLane)].sort((a, b) => a - b));
		// 列が重ならない(契約15 の 4): 同じ列を 2 本の線が通らない・点の列を線が通り抜けない
		const passing = [...r.through.map((t) => t.lane), ...r.ends.map((e) => e.fromLane)];
		expect(new Set(passing).size, `${r.key}: no two lines share a lane (${JSON.stringify(passing)})`).toBe(passing.length);
		if (r.kind !== 'gap') expect(r.through.map((t) => t.lane), `${r.key}: nothing passes through the point's lane`).not.toContain(r.lane);
	}

	for (const r of rows) {
		if (r.kind !== 'branch') continue;
		const i = rows.indexOf(r);
		const row = r.row;
		// 深さ=見えている親をたどった数(契約15 の 5)
		let depth = 0;
		for (let cur = row, guard = 0; cur.parent && visibleByName.has(cur.parent) && guard < 50; guard += 1) {
			depth += 1;
			cur = visibleByName.get(cur.parent)!;
		}
		expect(r.depth, `${row.name}: depth follows the visible parents`).toBe(depth);
		expect(r.dashed).toBe(row.merged);
		expect(r.color).toBeGreaterThanOrEqual(BRANCH_COLOR_MIN);
		expect(r.color).toBeLessThanOrEqual(BRANCH_COLOR_MAX);
		expect(r.lane).toBeGreaterThanOrEqual(1);
		if (!row.base) continue;
		// 線の終わり(契約15 の 2)
		const parentVisible = row.parent !== null && visibleByName.has(row.parent);
		const origin = row.origin ? row.origin : row.base;
		const endIndex = parentVisible ? rows.findIndex((x) => x.kind === 'branch' && x.row.name === row.parent) : trunkRowIndex(rows, origin);
		expect(r.lineEnd, `${row.name}: lineEnd`).toBe(parentVisible ? 'branch' : 'trunk');
		expect(endIndex, `${row.name}: the end row is drawn`).toBeGreaterThan(i);
		const own = { lane: r.lane, color: r.color, dashed: r.dashed };
		for (let k = i + 1; k < endIndex; k += 1) expect(rows[k].through, `${row.name}: passes through ${rows[k].key}`).toContainEqual(own);
		expect(rows[endIndex].ends, `${row.name}: ends at ${rows[endIndex].key}`).toContainEqual({ fromLane: r.lane, color: r.color, dashed: r.dashed });
		// 合流の線(契約15 の 3): 区間の中の P ごとに 1 本・区間の外は描かない
		for (const p of row.trunkMerges ?? []) {
			const at = trunkRowIndex(rows, p);
			const mine = rows.flatMap((x, k) => x.merges.filter((m) => m.branch === row.name).map((m) => ({ m, k })));
			const here = mine.filter(({ k }) => k === at);
			if (at > i && at < endIndex) {
				expect(here.map(({ m }) => m), `${row.name}: one merge line from ${p.slice(0, 7)}`).toEqual([mg(r.lane, r.color, row.name, r.dashed)]);
			} else {
				expect(here, `${row.name}: no merge line from ${p.slice(0, 7)} outside its span`).toEqual([]);
			}
		}
		// 子と親は別の色(契約13 の 2。組が違っても)
		if (parentVisible) expect(r.color, `${row.name} vs ${row.parent}`).not.toBe(branchRow(rows, row.parent!).color);
	}

	// 合流の線は、その行を通り抜ける枝の線に入る(色と点線もその枝のまま)
	for (const r of rows) {
		for (const m of r.merges) {
			expect(r.through, `${r.key}: the merge line joins ${m.branch}'s line`).toContainEqual(line(m.toLane, m.color, m.dashed));
			const b = branchRow(rows, m.branch);
			expect({ lane: b.lane, color: b.color, dashed: b.dashed }).toEqual({ lane: m.toLane, color: m.color, dashed: m.dashed });
			expect(b.row.trunkMerges ?? []).toContain((r as TrunkGraphRow).sha);
		}
	}

	const maxLane = Math.max(0, ...rows.flatMap((r) => [...lanesUsed(r)]), ...rows.flatMap((r) => r.merges.map((m) => m.toLane)));
	expect(laneCount).toBe(maxLane + 1);
}

// ---------------------------------------------------------------------------
// 場面 R94: このリポジトリの形(docs → stage1 → stage2〔main の 90ce1d6 を取り込み〕→ stage2b)
// ---------------------------------------------------------------------------

const R94_TIP = 'f855c74c578ddcb84abcdc4349e7b173588fec73';
const R94_P = '90ce1d607c9863a9973703b8e4744a24b1989d91';
const R94_FORK = 'a4735d7298ddf056d324ef73cfac9089d041e2e5';
const R94_TRUNK: TrunkInfo = { name: 'main', fullRef: 'refs/remotes/origin/main', sha: R94_TIP };
const R94_POINTS = [
	pt(R94_TIP, 'docs: 要件96 ステージ3・要件94 ステージ2b・要件76 ステージ2 を対応中に(自動の方式)', 1_796_782_231, 29),
	pt(R94_P, 'docs: v0.7.12 のリリースを progress.md に記帳 (#955)', 1_796_631_489, 25),
	pt(R94_FORK, 'docs: 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)を登録 (#913)', 1_796_293_523, null),
];
const DOCS = 'docs/req94-agent-dashboard';
const S1 = 'loop/req-94-stage1';
const S2 = 'loop/req-94-stage2';
const S2B = 'loop/req-94-stage2b';
/** Rust の sort_rows の順(分かれた所が新しい順 → 最後のコミットが新しい順)。 */
const r94Rows = (over: Partial<Record<string, Partial<BranchRow>>> = {}) => [
	br(S2B, { tip: 'c115dc92c7078b902063d34108eb93a949577e37', base: R94_P, origin: R94_FORK, trunkMerges: [R94_P], parent: S2, committedAt: 1_796_721_450, ...over[S2B] }),
	br(S2, { tip: '9715e16e88c20321a776d0a92f925fc9ca574724', base: R94_P, origin: R94_FORK, trunkMerges: [R94_P], parent: S1, committedAt: 1_796_717_479, ...over[S2] }),
	br(S1, { tip: '86d1e379ddb57b817ea53ec049f0ab80db44dfd1', base: R94_FORK, origin: R94_FORK, trunkMerges: [], parent: DOCS, committedAt: 1_796_601_419, ...over[S1] }),
	br(DOCS, { tip: '1104b5ba897138102754748c5dfc6c74ce8b56d8', base: R94_FORK, origin: R94_FORK, trunkMerges: [], committedAt: 1_796_347_871, ...over[DOCS] }),
];
const r94 = (over: Partial<Record<string, Partial<BranchRow>>> = {}): Input => ({ trunk: R94_TRUNK, rows: r94Rows(over), releases: [], trunkPoints: R94_POINTS });

describe('AC-96-20・21: 場面 R94(積み重ねた枝が main を取り込んだ=このリポジトリの形)', () => {
	test('stage2 は base(90ce1d6)の組のまま・線は stage1 の行で終わり(lineEnd branch)、90ce1d6 の点から合流の線が 1 本', () => {
		const input = r94();
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: R94_TIP, trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true, merges: [] },
			{ kind: 'gap', count: 29, lane: 0, color: 1, dashed: false, through: [TL], ends: [], continues: false, merges: [] },
			{ kind: 'branch', name: S2B, depth: 3, lineEnd: 'branch', lane: 1, color: 2, dashed: false, through: [TL], ends: [], continues: true, merges: [] },
			{ kind: 'branch', name: S2, depth: 2, lineEnd: 'branch', lane: 1, color: 3, dashed: false, through: [TL], ends: [end(1, 2)], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: R94_P, tags: [], lane: 0, color: 1, dashed: false, through: [line(1, 3)], ends: [TE], continues: true, merges: [mg(1, 3, S2)] },
			{ kind: 'gap', count: 25, lane: 0, color: 1, dashed: false, through: [TL, line(1, 3)], ends: [], continues: false, merges: [] },
			{ kind: 'branch', name: S1, depth: 1, lineEnd: 'branch', lane: 2, color: 4, dashed: false, through: [TL], ends: [end(1, 3)], continues: true, merges: [] },
			{ kind: 'branch', name: DOCS, depth: 0, lineEnd: 'trunk', lane: 2, color: 5, dashed: false, through: [TL], ends: [end(2, 4)], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: R94_FORK, tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(2, 5)], continues: false, merges: [] },
		]);
		expect(graph.laneCount).toBe(3);
	});

	test('行の置き場は今のまま: stage2・stage2b は 90ce1d6 の点の直上の組、stage1・docs は a4735d7 の点の直上の組(契約15 の 1)', () => {
		const graph = layoutBranchGraph(r94(), false);
		const at = (n: string) => graph.rows.indexOf(branchRow(graph.rows, n));
		expect(names(graph.rows)).toEqual([S2B, S2, S1, DOCS]);
		expect(trunkRowIndex(graph.rows, R94_P)).toBe(at(S2) + 1);
		expect(trunkRowIndex(graph.rows, R94_FORK)).toBe(at(DOCS) + 1);
	});

	test('stage2b の trunkMerges(90ce1d6)は、stage2b の線の区間(stage2 の行まで)の外なので描かない(契約15 の 3)', () => {
		const graph = layoutBranchGraph(r94(), false);
		expect(allMerges(graph.rows).map((m) => m.branch)).toEqual([S2]);
		expect(branchRow(graph.rows, S2B).lineEnd).toBe('branch');
	});

	test('親(stage1)が隠れていれば、stage2 の線は origin(a4735d7)の幹の点まで延びて終わり、合流の線はそのまま。depth は 0 から数え直す', () => {
		const input = r94({ [S1]: { merged: true } });
		const hidden = layoutBranchGraph(input, false);
		checkStage3(hidden, input, false);
		expect(names(hidden.rows)).toEqual([S2B, S2, DOCS]);
		const s2 = branchRow(hidden.rows, S2);
		expect(pick(s2)).toMatchObject({ lineEnd: 'trunk', depth: 0, lane: 1 });
		expect(branchRow(hidden.rows, S2B).depth).toBe(1);
		const fork = hidden.rows[trunkRowIndex(hidden.rows, R94_FORK)];
		expect(fork.ends).toContainEqual(end(s2.lane, s2.color));
		expect(hidden.rows[trunkRowIndex(hidden.rows, R94_P)].merges).toEqual([mg(s2.lane, s2.color, S2)]);
		// Show Merged なら stage1 の行が戻り、stage2 の線はまた stage1 の行で終わる。stage1 は点線
		const shown = layoutBranchGraph(input, true);
		checkStage3(shown, input, true);
		expect(branchRow(shown.rows, S2).lineEnd).toBe('branch');
		expect(branchRow(shown.rows, S1).dashed).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-96-20: 線が origin まで延び、間の行を通り抜ける・列が区間で重ならない
// ---------------------------------------------------------------------------

describe('AC-96-20: 取り込んだ枝の線は origin の幹の点まで延びる(契約15 の 1・2・4)', () => {
	const P2 = SHA('c');
	const P1 = SHA('b');
	const F0 = SHA('a');

	test('積み重ねていない枝: 行は base の組・線は origin の点で終わり、間の行(幹の点・数の行・ほかの組の枝)を through で通り抜ける', () => {
		const input: Input = {
			trunk: TRUNK,
			rows: [br('X', { base: P2, origin: F0, trunkMerges: [P2], committedAt: 300 }), br('Y', { base: P1, origin: P1, trunkMerges: [], committedAt: 200 })],
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P2, 'p2', 800, 0), pt(P1, 'p1', 700, 0), pt(F0, 'fork', 600, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true, merges: [] },
			{ kind: 'branch', name: 'X', depth: 0, lineEnd: 'trunk', lane: 1, color: 2, dashed: false, through: [TL], ends: [], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: P2, tags: [], lane: 0, color: 1, dashed: false, through: [line(1, 2)], ends: [TE], continues: true, merges: [mg(1, 2, 'X')] },
			{ kind: 'branch', name: 'Y', depth: 0, lineEnd: 'trunk', lane: 2, color: 3, dashed: false, through: [TL, line(1, 2)], ends: [], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: P1, tags: [], lane: 0, color: 1, dashed: false, through: [line(1, 2)], ends: [TE, end(2, 3)], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: F0, tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(1, 2)], continues: false, merges: [] },
		]);
		expect(graph.laneCount).toBe(3);
	});

	test('origin の点は、ほかに描く理由が無くても描く(見える枝の出元)。隠れた枝の origin は描かない', () => {
		const rows = [br('X', { base: P2, origin: F0, trunkMerges: [P2], committedAt: 300, merged: true }), br('Z', { base: P2, origin: P2, committedAt: 200 })];
		const input: Input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P2, 'p2', 800, 3), pt(F0, 'fork', 600, null)] };
		const hidden = layoutBranchGraph(input, false);
		checkStage3(hidden, input, false);
		expect(trunkRowIndex(hidden.rows, F0), 'X is hidden: its origin is not drawn').toBe(-1);
		const shown = layoutBranchGraph(input, true);
		checkStage3(shown, input, true);
		expect(trunkRowIndex(shown.rows, F0)).toBeGreaterThan(trunkRowIndex(shown.rows, P2));
		expect(kinds(shown.rows)).toEqual(['trunk-tip', 'branch', 'branch', 'trunk-point', 'gap', 'trunk-point']);
	});

	test('組の違う親の行へ入る子は、親と同じ鎖にしない(列は区間で空いている最小の列・親の点へは曲線)', () => {
		const P = SHA('d');
		const input: Input = {
			trunk: TRUNK,
			rows: [br('child', { base: P, origin: F0, trunkMerges: [P], parent: 'par', committedAt: 500 }), br('par', { base: F0, origin: F0, committedAt: 400 })],
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P, 'p', 800, 0), pt(F0, 'fork', 600, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		const child = branchRow(graph.rows, 'child');
		const par = branchRow(graph.rows, 'par');
		expect(pick(child)).toMatchObject({ lineEnd: 'branch', depth: 1, lane: 1 });
		expect(pick(par)).toMatchObject({ lineEnd: 'trunk', depth: 0, lane: 2 });
		expect(par.ends).toEqual([end(1, child.color)]);
	});

	test('枝の線の区間を、ほかの線が同じ列で通らない(長い線の間に別の組の兄弟が 3 本)', () => {
		const P = SHA('d');
		const rows = [
			br('long', { base: P2, origin: F0, trunkMerges: [P2], committedAt: 900 }),
			br('s1', { base: P, origin: P, committedAt: 300 }),
			br('s2', { base: P, origin: P, committedAt: 200 }),
			br('s3', { base: P, origin: P, committedAt: 100 }),
		];
		const input: Input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P2, 'p2', 800, 0), pt(P, 'p', 700, 0), pt(F0, 'fork', 600, null)] };
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(branchRow(graph.rows, 'long').lane).toBe(1);
		expect(['s1', 's2', 's3'].map((n) => branchRow(graph.rows, n).lane)).toEqual([2, 3, 4]);
		expect(graph.laneCount).toBe(5);
	});
});

// ---------------------------------------------------------------------------
// AC-96-21: 合流の線
// ---------------------------------------------------------------------------

describe('AC-96-21: 合流の線(契約15 の 3)', () => {
	const P2 = SHA('c');
	const P1 = SHA('b');
	const F0 = SHA('a');
	const twice = (over: Partial<BranchRow> = {}): Input => ({
		trunk: TRUNK,
		rows: [br('X', { base: P2, origin: F0, trunkMerges: [P2, P1], committedAt: 300, ...over })],
		releases: [],
		trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P2, 'merged 2', 800, 2), pt(P1, 'merged 1', 700, 1), pt(F0, 'fork', 600, null)],
	});

	test('2 回取り込んだ枝: 取り込んだ所ごとに 1 本(2 本)。色は枝の色・線はその点の行で枝の線に入る', () => {
		const input = twice();
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true, merges: [] },
			{ kind: 'branch', name: 'X', depth: 0, lineEnd: 'trunk', lane: 1, color: 2, dashed: false, through: [TL], ends: [], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: P2, tags: [], lane: 0, color: 1, dashed: false, through: [line(1, 2)], ends: [TE], continues: true, merges: [mg(1, 2, 'X')] },
			{ kind: 'gap', count: 2, lane: 0, color: 1, dashed: false, through: [TL, line(1, 2)], ends: [], continues: false, merges: [] },
			{ kind: 'trunk-point', sha: P1, tags: [], lane: 0, color: 1, dashed: false, through: [line(1, 2)], ends: [TE], continues: true, merges: [mg(1, 2, 'X')] },
			{ kind: 'gap', count: 1, lane: 0, color: 1, dashed: false, through: [TL, line(1, 2)], ends: [], continues: false, merges: [] },
			{ kind: 'trunk-point', sha: F0, tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(1, 2)], continues: false, merges: [] },
		]);
		expect(allMerges(graph.rows)).toHaveLength(2);
		expect(graph.laneCount).toBe(2);
	});

	test('マージ済みの枝(Show Merged)の合流の線は点線。Show Merged が偽なら枝ごと隠れ、合流の線も取り込んだ所の点も無い', () => {
		const input = twice({ merged: true });
		const shown = layoutBranchGraph(input, true);
		checkStage3(shown, input, true);
		expect(allMerges(shown.rows).map(({ at: _at, ...m }) => m)).toEqual([mg(1, 2, 'X', true), mg(1, 2, 'X', true)]);
		const hidden = layoutBranchGraph(input, false);
		checkStage3(hidden, input, false);
		expect(kinds(hidden.rows)).toEqual(['trunk-tip']);
		expect(allMerges(hidden.rows)).toEqual([]);
	});

	test('枝の区間の外の取り込みは描かない: 親の行より下の取り込んだ所(親が後から取り込んだ所)は子の合流の線にならず、点も親の線のためだけに出る', () => {
		const P = SHA('d');
		const Q = SHA('c');
		const input: Input = {
			trunk: TRUNK,
			rows: [
				br('child', { base: P, origin: F0, trunkMerges: [P, Q], parent: 'par', committedAt: 500 }),
				br('par', { base: Q, origin: F0, trunkMerges: [Q], committedAt: 400 }),
			],
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P, 'p', 800, 1), pt(Q, 'q', 700, 1), pt(F0, 'fork', 600, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true, merges: [] },
			{ kind: 'branch', name: 'child', depth: 1, lineEnd: 'branch', lane: 1, color: 2, dashed: false, through: [TL], ends: [], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: P, tags: [], lane: 0, color: 1, dashed: false, through: [line(1, 2)], ends: [TE], continues: true, merges: [mg(1, 2, 'child')] },
			{ kind: 'gap', count: 1, lane: 0, color: 1, dashed: false, through: [TL, line(1, 2)], ends: [], continues: false, merges: [] },
			{ kind: 'branch', name: 'par', depth: 0, lineEnd: 'trunk', lane: 2, color: 3, dashed: false, through: [TL], ends: [end(1, 2)], continues: true, merges: [] },
			{ kind: 'trunk-point', sha: Q, tags: [], lane: 0, color: 1, dashed: false, through: [line(2, 3)], ends: [TE], continues: true, merges: [mg(2, 3, 'par')] },
			{ kind: 'gap', count: 1, lane: 0, color: 1, dashed: false, through: [TL, line(2, 3)], ends: [], continues: false, merges: [] },
			{ kind: 'trunk-point', sha: F0, tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(2, 3)], continues: false, merges: [] },
		]);
		expect(graph.laneCount).toBe(3);
	});

	test('合流の線を描かない取り込んだ所は点にしない(隠れた点として前後の数を足す=判断 32 と同じ)', () => {
		const P = SHA('d');
		const B = SHA('c');
		const R = SHA('b');
		const input: Input = {
			trunk: TRUNK,
			// child の R は区間(child → par の行)の外。par の区間(par → F0)の中だが par は R を取り込んでいない
			rows: [
				br('child', { base: P, origin: F0, trunkMerges: [P, R], parent: 'par', committedAt: 500 }),
				br('par', { base: B, origin: F0, trunkMerges: [B], committedAt: 400 }),
			],
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P, 'p', 800, 1), pt(B, 'b', 700, 1), pt(R, 'r', 650, 2), pt(F0, 'fork', 600, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(trunkRowIndex(graph.rows, R)).toBe(-1);
		expect(kinds(graph.rows)).toEqual(['trunk-tip', 'branch', 'trunk-point', 'gap', 'branch', 'trunk-point', 'gap', 'trunk-point']);
		const counts = graph.rows.filter((r): r is Extract<GraphRow, { kind: 'gap' }> => r.kind === 'gap').map((g) => g.count);
		expect(counts, 'b → (r hidden) → fork = 1 + 1 + 2').toEqual([1, 4]);
		expect(allMerges(graph.rows).map((m) => m.branch)).toEqual(['child', 'par']);
	});

	test('同じ取り込んだ所から 2 本の枝へ: その点の行に 2 本(toLane の昇順)', () => {
		const P = SHA('d');
		const rows = [br('A', { base: P, origin: F0, trunkMerges: [P], committedAt: 500 }), br('B', { base: P, origin: F0, trunkMerges: [P], committedAt: 400 })];
		const input: Input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P, 'p', 800, 0), pt(F0, 'fork', 600, null)] };
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		const a = branchRow(graph.rows, 'A');
		const b = branchRow(graph.rows, 'B');
		expect(graph.rows[trunkRowIndex(graph.rows, P)].merges).toEqual([mg(a.lane, a.color, 'A'), mg(b.lane, b.color, 'B')]);
	});
});

// ---------------------------------------------------------------------------
// AC-96-20: 取り込みの無い入力では今と同じ(契約15 の 2・7)
// ---------------------------------------------------------------------------

/** graph.acceptance.test.ts の場面 A と同じ入力(origin / trunkMerges を持たない古い形)。 */
const A_POINTS = [pt(SHA('f'), 'trunk tip', 900, 1), pt(SHA('e'), 'release 0.7.11', 800, 0), pt(SHA('a'), 'fork a', 700, 3), pt(SHA('b'), 'fork b', 600, null)];
const A_ROWS = [
	br('loop/req-96-stage2', { committedAt: 300, parent: 'loop/req-96-stage1' }),
	br('loop/req-96-stage1', { committedAt: 200 }),
	br('docs/plain', { committedAt: 150 }),
	br('loop/req-92-stage3b', { committedAt: 100, merged: true }),
	br('docs/other', { base: SHA('b'), baseSubject: 'fork b', baseCommittedAt: 600, committedAt: 50 }),
];
const A_INPUT: Input = { trunk: TRUNK, rows: A_ROWS, releases: [tag('v0.7.11', SHA('e'))], trunkPoints: A_POINTS };

/** graph.acceptance.test.ts の入れ子の場面と同じ入力。 */
const NESTED: Input = {
	trunk: TRUNK,
	rows: [
		br('W', { committedAt: 100 }),
		br('C1', { committedAt: 300, parent: 'W' }),
		br('C2', { committedAt: 200, parent: 'W' }),
		br('D1', { committedAt: 500, parent: 'C2' }),
		br('D2', { committedAt: 400, parent: 'C2' }),
	],
	releases: [],
	trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)],
};

/** 判断 31 の場面(幹の先頭と同じ分かれた所の組は先頭の行の上)。 */
const ABOVE_TIP: Input = {
	trunk: TRUNK,
	rows: [br('fresh', { base: SHA('f'), committedAt: 950 }), br('old', { base: SHA('a'), committedAt: 300 })],
	releases: [tag('v2.0.0', SHA('f'))],
	trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'fork a', 700, null)],
};

/** 判断 39 の場面(壊れた答え)。 */
const BROKEN: Input = {
	trunk: TRUNK,
	rows: [br('known', { committedAt: 300 }), br('stray', { base: SHA('9'), baseSubject: '', committedAt: 200 }), br('orphan', { base: '', baseSubject: '', baseCommittedAt: 0, committedAt: 100 })],
	releases: [tag('v9.9.9', SHA('8'))],
	trunkPoints: [pt(SHA('f'), 'tip', 900, 2), pt(SHA('a'), 'a', 700, 5)],
};

/** origin=base・trunkMerges=[] を全部の行に書いた入力(取り込みの無い新しい形)。 */
const explicit = (input: Input): Input => ({ ...input, rows: input.rows.map((r) => ({ ...r, origin: r.base, trunkMerges: [] })) });

describe('AC-96-20: 取り込みの無い入力では AC-96-13〜15 の並び・列・色が変わらない(契約15 の 2・7)', () => {
	test('場面 A(Show Merged が偽): ステージ2 と同じ行(graph.acceptance.test.ts の期待値)・合流の線は無い', () => {
		const graph = layoutBranchGraph(A_INPUT, false);
		checkStage3(graph, A_INPUT, false);
		expect(graph.rows.map(pickStage2)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'gap', count: 1, lane: 0, color: 1, dashed: false, through: [TL], ends: [], continues: false },
			{ kind: 'trunk-point', sha: SHA('e'), tags: ['v0.7.11'], lane: 0, color: 1, dashed: false, through: [], ends: [TE], continues: true },
			{ kind: 'branch', name: 'loop/req-96-stage2', depth: 1, lineEnd: 'branch', lane: 1, color: 2, dashed: false, through: [TL], ends: [], continues: true },
			{ kind: 'branch', name: 'loop/req-96-stage1', depth: 0, lineEnd: 'trunk', lane: 1, color: 3, dashed: false, through: [TL], ends: [end(1, 2)], continues: true },
			{ kind: 'branch', name: 'docs/plain', depth: 0, lineEnd: 'trunk', lane: 2, color: 4, dashed: false, through: [TL, line(1, 3)], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(1, 3), end(2, 4)], continues: true },
			{ kind: 'gap', count: 3, lane: 0, color: 1, dashed: false, through: [TL], ends: [], continues: false },
			{ kind: 'branch', name: 'docs/other', depth: 0, lineEnd: 'trunk', lane: 1, color: 5, dashed: false, through: [TL], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('b'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(1, 5)], continues: false },
		]);
		expect(graph.laneCount).toBe(3);
		expect(allMerges(graph.rows)).toEqual([]);
	});

	test('入れ子の場面: ステージ2 と同じ行(graph.acceptance.test.ts の期待値)', () => {
		const graph = layoutBranchGraph(NESTED, false);
		checkStage3(graph, NESTED, false);
		expect(graph.rows.map(pickStage2)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'branch', name: 'C1', depth: 1, lineEnd: 'branch', lane: 1, color: 2, dashed: false, through: [TL], ends: [], continues: true },
			{ kind: 'branch', name: 'D1', depth: 2, lineEnd: 'branch', lane: 2, color: 3, dashed: false, through: [TL, line(1, 2)], ends: [], continues: true },
			{ kind: 'branch', name: 'D2', depth: 2, lineEnd: 'branch', lane: 3, color: 4, dashed: false, through: [TL, line(1, 2), line(2, 3)], ends: [], continues: true },
			{ kind: 'branch', name: 'C2', depth: 1, lineEnd: 'branch', lane: 2, color: 5, dashed: false, through: [TL, line(1, 2)], ends: [end(2, 3), end(3, 4)], continues: true },
			{ kind: 'branch', name: 'W', depth: 0, lineEnd: 'trunk', lane: 1, color: 6, dashed: false, through: [TL], ends: [end(1, 2), end(2, 5)], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TE, end(1, 6)], continues: false },
		]);
		expect(graph.laneCount).toBe(4);
	});

	for (const [label, input] of [
		['場面 A', A_INPUT],
		['入れ子', NESTED],
		['幹の先頭の上の組', ABOVE_TIP],
		['壊れた答え', BROKEN],
	] as const) {
		for (const showMerged of [false, true]) {
			test(`${label}(Show Merged=${showMerged}): origin・trunkMerges を省略した入力と、origin=base・trunkMerges=[] の入力は同じ絵(契約15 の 7)`, () => {
				const omitted = layoutBranchGraph(input, showMerged);
				const written = layoutBranchGraph(explicit(input), showMerged);
				expect(written.rows.map(pick)).toEqual(omitted.rows.map(pick));
				expect(written.rows.map((r) => r.key)).toEqual(omitted.rows.map((r) => r.key));
				expect(written.laneCount).toBe(omitted.laneCount);
				expect(allMerges(omitted.rows)).toEqual([]);
				for (const r of omitted.rows) expect(r.merges).toEqual([]);
			});
		}
	}

	test('取り込んだ枝でも origin・trunkMerges を省略すれば origin=base・合流の線なし(古い形の答え=契約15 の 7)', () => {
		const P2 = SHA('c');
		const F0 = SHA('a');
		const points = [pt(SHA('f'), 'tip', 900, 0), pt(P2, 'p2', 800, 0), pt(F0, 'fork', 600, null)];
		const old: Input = { trunk: TRUNK, rows: [br('X', { base: P2, committedAt: 300 })], releases: [], trunkPoints: points };
		const graph = layoutBranchGraph(old, false);
		checkStage3(graph, old, false);
		expect(kinds(graph.rows)).toEqual(['trunk-tip', 'branch', 'trunk-point']);
		expect(graph.rows[2].ends).toEqual([TE, end(1, 2)]);
		expect(allMerges(graph.rows)).toEqual([]);
		// origin が空文字なら base として扱う
		const blank = layoutBranchGraph({ ...old, rows: [br('X', { base: P2, origin: '', trunkMerges: [], committedAt: 300 })] }, false);
		expect(blank.rows.map(pick)).toEqual(graph.rows.map(pick));
	});
});

// ---------------------------------------------------------------------------
// 守り(判断 39 の続き): 壊れた答えでも枝を落とさない
// ---------------------------------------------------------------------------

describe('守り: trunkPoints に無い origin / 取り込んだ所', () => {
	test('trunkPoints に無い origin は点を補い、線はそこで終わる。trunkPoints に無い取り込んだ所は描かない', () => {
		const P2 = SHA('c');
		const missingOrigin = SHA('7');
		const missingP = SHA('6');
		const input: Input = {
			trunk: TRUNK,
			rows: [br('X', { base: P2, origin: missingOrigin, trunkMerges: [P2, missingP], committedAt: 300 })],
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(P2, 'p2', 800, 4)],
		};
		const graph = layoutBranchGraph(input, false);
		checkStage3(graph, input, false);
		expect(names(graph.rows)).toEqual(['X']);
		const at = trunkRowIndex(graph.rows, missingOrigin);
		expect(at).toBeGreaterThan(trunkRowIndex(graph.rows, P2));
		expect(graph.rows[at].ends).toContainEqual(end(branchRow(graph.rows, 'X').lane, branchRow(graph.rows, 'X').color));
		expect(trunkRowIndex(graph.rows, missingP)).toBe(-1);
		expect(allMerges(graph.rows).map((m) => (graph.rows.find((r) => r.key === m.at) as TrunkGraphRow).sha)).toEqual([P2]);
		// 補った点の手前には数の行を置かない(P2 の gapAfter 4 は信じない)
		expect(graph.rows.filter((r) => r.kind === 'gap')).toHaveLength(0);
	});
});
