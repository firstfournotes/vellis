/**
 * 要件96 段階2 の受け入れテスト — Git Graph のような線の列の純関数(docs/requirements/req-96.md 契約11・契約13 / AC-96-13・
 * AC-96-14・AC-96-15。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-07・docs/requirements/req-96-interfaces.md「段階2」)
 * ```ts
 * // src/lib/branches/graph.ts
 * export const TRUNK_COLOR = 1; export const BRANCH_COLOR_MIN = 2; export const BRANCH_COLOR_MAX = 8;
 * export interface GraphInput { trunk: TrunkInfo | null; rows: BranchRow[]; releases: ReleaseMark[]; trunkPoints: TrunkPoint[] }
 * export interface GraphLine { lane: number; color: number; dashed: boolean }      // この行を通り抜ける線
 * export interface GraphEnd { fromLane: number; color: number; dashed: boolean }   // この行の点で終わる線(fromLane !== lane なら曲線)
 * export type GraphRow = trunk-tip | trunk-point | gap | branch(共通: key・lane・color・dashed・through・ends・continues)
 * export interface BranchGraph { rows: GraphRow[]; laneCount: number }
 * export function layoutBranchGraph(input: GraphInput, showMerged: boolean): BranchGraph;
 * export function gapLabel(count: number): string;   // '… 1 commit' / '… N commits'
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-07。番号は interfaces の判断 30〜36・39)
 * - 31: 幹の先頭が分かれた所と同じなら、その組は幹の先頭の行の上(線は下へ伸びて幹の先頭の点で終わる)
 * - 32: 隠れた分かれた所(見える枝もタグも無い点)は描かず、前後の数を足す(a + 1 + b。どちらかが null なら null)
 * - 33: 兄弟の同値は入力の順。親が見えていない子は組の最上位
 * - 34: 列は鎖(枝とその 1 本目の子…)で。鎖の上端の行の順に、区間 [上端, 終わりの行] で空いている最小の列(1 以上)。幹の列 0 は枝に渡さない
 * - 35: laneCount = 1 + 使われた列の最大(= 同時に通る線の数の最大)
 * - 36: 色は並びの順に 2〜8。親が見える子のどれかと同じ色になるときだけ次へ飛ばす
 *
 * 実装前の見立て(赤の理由): `./graph` が無い(import で落ちる)。
 */
import { describe, expect, test } from 'vitest';
import { BRANCH_COLOR_MAX, BRANCH_COLOR_MIN, TRUNK_COLOR, gapLabel, layoutBranchGraph, type GraphRow } from './graph';
import type { BranchRow, ReleaseMark, TrunkInfo, TrunkPoint } from './model';

// ---------------------------------------------------------------------------
// fixtures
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

/** 比べやすい形(key は見ない)。 */
function pick(r: GraphRow) {
	const base = { kind: r.kind, lane: r.lane, color: r.color, dashed: r.dashed, through: r.through, ends: r.ends, continues: r.continues };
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

const line = (lane: number, color: number, dashed = false) => ({ lane, color, dashed });
const end = (fromLane: number, color: number, dashed = false) => ({ fromLane, color, dashed });
const TRUNK_LINE = line(0, 1);
const TRUNK_END = end(0, 1);

const kinds = (rows: GraphRow[]) => rows.map((r) => r.kind);
const names = (rows: GraphRow[]) => rows.filter((r) => r.kind === 'branch').map((r) => (r as Extract<GraphRow, { kind: 'branch' }>).row.name);
const branchRow = (rows: GraphRow[], name: string) => {
	const r = rows.find((x) => x.kind === 'branch' && x.row.name === name) as Extract<GraphRow, { kind: 'branch' }> | undefined;
	expect(r, `branch row ${name} in ${names(rows).join(', ')}`).toBeDefined();
	return r!;
};
const indexOfName = (rows: GraphRow[], name: string) => rows.findIndex((x) => x.kind === 'branch' && x.row.name === name);

/** その行で使われている列の集合(点・通り抜け・入ってくる線)。 */
function lanesUsed(r: GraphRow): Set<number> {
	const s = new Set<number>();
	if (r.kind !== 'gap') s.add(r.lane);
	for (const t of r.through) s.add(t.lane);
	for (const e of r.ends) s.add(e.fromLane);
	return s;
}

/** 全部の場面で成り立つ性質。 */
function checkInvariants(graph: ReturnType<typeof layoutBranchGraph>, input: Parameters<typeof layoutBranchGraph>[0], showMerged: boolean) {
	const { rows, laneCount } = graph;
	// 見える枝をちょうど 1 回ずつ
	const visible = input.rows.filter((r) => showMerged || !r.merged).map((r) => r.name).sort();
	expect([...names(rows)].sort()).toEqual(visible);
	// key は一意
	expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
	for (const r of rows) {
		if (r.kind === 'branch') expect(r.key).toBe(`branch:${r.row.name}`);
	}
	// 幹と gap の行は列 0・色 1・実線
	for (const r of rows) {
		if (r.kind !== 'branch') {
			expect(r.lane, r.kind).toBe(0);
			expect(r.color, r.kind).toBe(TRUNK_COLOR);
			expect(r.dashed).toBe(false);
		}
		if (r.kind === 'gap') {
			expect(r.count).toBeGreaterThanOrEqual(1);
			expect(r.ends).toEqual([]);
			expect(r.continues).toBe(false);
		}
	}
	// 枝の色は 2〜8・列は 1 以上・マージ済みは点線
	for (const r of rows) {
		if (r.kind !== 'branch') continue;
		expect(r.color).toBeGreaterThanOrEqual(BRANCH_COLOR_MIN);
		expect(r.color).toBeLessThanOrEqual(BRANCH_COLOR_MAX);
		expect(r.lane).toBeGreaterThanOrEqual(1);
		expect(r.dashed).toBe(r.row.merged);
		expect(r.continues).toBe(r.lineEnd !== null);
	}
	// through / ends の並び
	for (const r of rows) {
		expect(r.through.map((t) => t.lane)).toEqual([...r.through.map((t) => t.lane)].sort((a, b) => a - b));
		expect(r.ends.map((e) => e.fromLane)).toEqual([...r.ends.map((e) => e.fromLane)].sort((a, b) => a - b));
		// 同じ列を 2 本の線が通らない(点で終わる線が点の列から来る=まっすぐ、は 1 本なのでよい)
		const passing = [...r.through.map((t) => t.lane), ...r.ends.map((e) => e.fromLane)];
		expect(new Set(passing).size, `${r.key}: no two lines share a lane`).toBe(passing.length);
		if (r.kind !== 'gap') expect(r.through.map((t) => t.lane), `${r.key}: nothing passes through the point's lane`).not.toContain(r.lane);
	}
	// 子は親の上・子孫は親の直前に続く(契約11 の 3)
	for (const r of rows) {
		if (r.kind !== 'branch') continue;
		const i = rows.indexOf(r);
		const descendants = rows.filter((x) => x.kind === 'branch' && isDescendant(x.row, r.row, rows));
		if (descendants.length === 0) continue;
		const idx = descendants.map((d) => rows.indexOf(d)).sort((a, b) => a - b);
		expect(idx[idx.length - 1], `${r.row.name}: descendants end right above`).toBe(i - 1);
		expect(idx, `${r.row.name}: descendants are contiguous`).toEqual(idx.map((_, k) => idx[0] + k));
	}
	// 子は親と別の色(契約13 の 2)
	for (const r of rows) {
		if (r.kind !== 'branch' || !r.row.parent) continue;
		const parent = rows.find((x) => x.kind === 'branch' && x.row.name === r.row.parent);
		if (parent) expect(r.color, `${r.row.name} vs ${r.row.parent}`).not.toBe(parent.color);
	}
	// 幅(判断 35)
	const maxLane = Math.max(0, ...rows.flatMap((r) => [...lanesUsed(r)]));
	expect(laneCount).toBe(maxLane + 1);
	const maxSimultaneous = Math.max(1, ...rows.map((r) => lanesUsed(r).size));
	expect(laneCount, '同時に通る線の数の最大').toBe(maxSimultaneous);
}

function isDescendant(child: BranchRow, ancestor: BranchRow, rows: GraphRow[]): boolean {
	const byName = new Map(rows.filter((r) => r.kind === 'branch').map((r) => [(r as Extract<GraphRow, { kind: 'branch' }>).row.name, (r as Extract<GraphRow, { kind: 'branch' }>).row]));
	let cur: BranchRow | undefined = child;
	for (let guard = 0; guard < 100 && cur; guard += 1) {
		if (!cur.parent) return false;
		if (cur.parent === ancestor.name) return true;
		cur = byName.get(cur.parent);
	}
	return false;
}

// ---------------------------------------------------------------------------
// 場面 A: 要件96 の実際の形(幹の先頭 → タグの点 → 分かれた所(積み重なり・兄弟・マージ済み)→ 別の分かれた所)
// ---------------------------------------------------------------------------

const A_POINTS = [pt(SHA('f'), 'trunk tip', 900, 1), pt(SHA('e'), 'release 0.7.11', 800, 0), pt(SHA('a'), 'fork a', 700, 3), pt(SHA('b'), 'fork b', 600, null)];
const A_RELEASES = [tag('v0.7.11', SHA('e'))];
const A_ROWS = [
	br('loop/req-96-stage2', { committedAt: 300, parent: 'loop/req-96-stage1' }),
	br('loop/req-96-stage1', { committedAt: 200 }),
	br('docs/plain', { committedAt: 150 }),
	br('loop/req-92-stage3b', { committedAt: 100, merged: true }),
	br('docs/other', { base: SHA('b'), baseSubject: 'fork b', baseCommittedAt: 600, committedAt: 50 }),
];
const A_INPUT = { trunk: TRUNK, rows: A_ROWS, releases: A_RELEASES, trunkPoints: A_POINTS };

describe('AC-96-13・14・15: 場面 A(幹の先頭 → … → タグの点 → 組 → 分かれた所 → … → 組 → 分かれた所)', () => {
	test('Show Merged が偽: 並び・列・色・線がこのとおり', () => {
		const graph = layoutBranchGraph(A_INPUT, false);
		checkInvariants(graph, A_INPUT, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'gap', count: 1, lane: 0, color: 1, dashed: false, through: [TRUNK_LINE], ends: [], continues: false },
			{ kind: 'trunk-point', sha: SHA('e'), tags: ['v0.7.11'], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END], continues: true },
			{ kind: 'branch', name: 'loop/req-96-stage2', depth: 1, lineEnd: 'branch', lane: 1, color: 2, dashed: false, through: [TRUNK_LINE], ends: [], continues: true },
			{ kind: 'branch', name: 'loop/req-96-stage1', depth: 0, lineEnd: 'trunk', lane: 1, color: 3, dashed: false, through: [TRUNK_LINE], ends: [end(1, 2)], continues: true },
			{ kind: 'branch', name: 'docs/plain', depth: 0, lineEnd: 'trunk', lane: 2, color: 4, dashed: false, through: [TRUNK_LINE, line(1, 3)], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END, end(1, 3), end(2, 4)], continues: true },
			{ kind: 'gap', count: 3, lane: 0, color: 1, dashed: false, through: [TRUNK_LINE], ends: [], continues: false },
			{ kind: 'branch', name: 'docs/other', depth: 0, lineEnd: 'trunk', lane: 1, color: 5, dashed: false, through: [TRUNK_LINE], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('b'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END, end(1, 5)], continues: false },
		]);
		expect(graph.laneCount).toBe(3);
	});

	test('Show Merged が真: マージ済みの枝が兄弟の最後(いちばん古い)に点線で入り、列が 1 つ増える。幹へ戻る線は無い', () => {
		const graph = layoutBranchGraph(A_INPUT, true);
		checkInvariants(graph, A_INPUT, true);
		expect(names(graph.rows)).toEqual(['loop/req-96-stage2', 'loop/req-96-stage1', 'docs/plain', 'loop/req-92-stage3b', 'docs/other']);
		const done = branchRow(graph.rows, 'loop/req-92-stage3b');
		expect(pick(done)).toEqual({
			kind: 'branch', name: 'loop/req-92-stage3b', depth: 0, lineEnd: 'trunk', lane: 3, color: 5, dashed: true,
			through: [TRUNK_LINE, line(1, 3), line(2, 4)], ends: [], continues: true,
		});
		const forkA = graph.rows[graph.rows.indexOf(done) + 1];
		expect(forkA.kind).toBe('trunk-point');
		expect(forkA.ends).toEqual([TRUNK_END, end(1, 3), end(2, 4), end(3, 5, true)]);
		expect(pick(branchRow(graph.rows, 'docs/other')).color).toBe(6);
		expect(graph.laneCount).toBe(4);
		// 幹へ戻る線は無い=マージ済みの枝の線は幹の点で終わるだけ(ends に 1 回・through に幹の点より下で現れない)
		const forkIndex = graph.rows.indexOf(forkA);
		for (const r of graph.rows.slice(forkIndex + 1)) expect(r.through.some((t) => t.dashed)).toBe(false);
	});

	test('幹の点の行の tags は releases から(sha が同じもの)・分かれた所とタグが別の sha なら別の点', () => {
		const graph = layoutBranchGraph(A_INPUT, false);
		const points = graph.rows.filter((r) => r.kind === 'trunk-point' || r.kind === 'trunk-tip');
		expect(points.map((p) => (p as Extract<GraphRow, { kind: 'trunk-point' }>).sha)).toEqual([SHA('f'), SHA('e'), SHA('a'), SHA('b')]);
		expect(points.map((p) => (p as Extract<GraphRow, { kind: 'trunk-point' }>).tags.map((t) => t.tag))).toEqual([[], ['v0.7.11'], [], []]);
	});
});

// ---------------------------------------------------------------------------
// AC-96-13: 分かれた所とタグが同じ・幹の先頭とまとまる・… N commits
// ---------------------------------------------------------------------------

describe('AC-96-13: 点のまとまりと … N commits の行(契約11 の 1・2)', () => {
	test('分かれた所とタグが同じ sha なら 1 つの点(タグはその点の tags)', () => {
		const input = {
			trunk: TRUNK,
			rows: [br('x', { base: SHA('a'), committedAt: 300 })],
			releases: [tag('v1.0.0', SHA('a'))],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 2), pt(SHA('a'), 'fork+tag', 700, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'gap', count: 2, lane: 0, color: 1, dashed: false, through: [TRUNK_LINE], ends: [], continues: false },
			{ kind: 'branch', name: 'x', depth: 0, lineEnd: 'trunk', lane: 1, color: 2, dashed: false, through: [TRUNK_LINE], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: ['v1.0.0'], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END, end(1, 2)], continues: false },
		]);
		expect(graph.rows.filter((r) => r.kind === 'trunk-point')).toHaveLength(1);
	});

	test('幹の先頭が分かれた所(とタグ)と同じなら幹の先頭の点 1 つにまとめ、その組は先頭の行の上に置く(判断 31)', () => {
		const input = {
			trunk: TRUNK,
			rows: [br('fresh', { base: SHA('f'), committedAt: 950 }), br('old', { base: SHA('a'), committedAt: 300 })],
			releases: [tag('v2.0.0', SHA('f'))],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'fork a', 700, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'branch', name: 'fresh', depth: 0, lineEnd: 'trunk', lane: 1, color: 2, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: ['v2.0.0'], lane: 0, color: 1, dashed: false, through: [], ends: [end(1, 2)], continues: true },
			{ kind: 'branch', name: 'old', depth: 0, lineEnd: 'trunk', lane: 1, color: 3, dashed: false, through: [TRUNK_LINE], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END, end(1, 3)], continues: false },
		]);
		expect(graph.rows.filter((r) => r.kind === 'trunk-tip')).toHaveLength(1);
		expect(graph.laneCount).toBe(2);
	});

	test('幹の先頭だけ(枝もタグも無い)なら先頭の行 1 つ・線は続かない・幅 1', () => {
		const input = { trunk: TRUNK, rows: [], releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, null)] };
		const graph = layoutBranchGraph(input, false);
		expect(graph.rows.map(pick)).toEqual([{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: false }]);
		expect(graph.laneCount).toBe(1);
	});

	test('点と点の間の数: 0 なら行を置かない・1 なら単数・N なら複数。gapLabel も同じ', () => {
		const rows = [br('x', { base: SHA('a'), committedAt: 300 }), br('y', { base: SHA('b'), committedAt: 200 }), br('z', { base: SHA('c'), committedAt: 100 })];
		const input = {
			trunk: TRUNK,
			rows,
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 800, 1), pt(SHA('b'), 'b', 700, 8), pt(SHA('c'), 'c', 600, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(kinds(graph.rows)).toEqual(['trunk-tip', 'branch', 'trunk-point', 'gap', 'branch', 'trunk-point', 'gap', 'branch', 'trunk-point']);
		const gaps = graph.rows.filter((r) => r.kind === 'gap') as Extract<GraphRow, { kind: 'gap' }>[];
		expect(gaps.map((g) => g.count)).toEqual([1, 8]);
		expect(gaps.map((g) => gapLabel(g.count))).toEqual(['… 1 commit', '… 8 commits']);
		expect(gapLabel(1)).toBe('… 1 commit');
		expect(gapLabel(2)).toBe('… 2 commits');
		expect(gapLabel(12)).toBe('… 12 commits');
	});

	test('数えられない(gapAfter が null)所には行を置かない(幹の first-parent の上に無い分かれた所)', () => {
		const rows = [br('x', { base: SHA('a'), committedAt: 300 }), br('y', { base: SHA('b'), committedAt: 200 })];
		const input = {
			trunk: TRUNK,
			rows,
			releases: [],
			trunkPoints: [pt(SHA('f'), 'tip', 900, null), pt(SHA('a'), 'off the line', 800, null), pt(SHA('b'), 'b', 700, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(kinds(graph.rows)).toEqual(['trunk-tip', 'branch', 'trunk-point', 'branch', 'trunk-point']);
	});

	test('隠れた分かれた所(Show Merged が偽で枝が全部隠れ・タグも無い)は描かず、前後の数を足す(判断 32)', () => {
		const rows = [br('done', { base: SHA('d'), committedAt: 400, merged: true }), br('s1', { base: SHA('a'), committedAt: 300 })];
		const points = [pt(SHA('f'), 'tip', 900, 2), pt(SHA('d'), 'hidden fork', 800, 1), pt(SHA('a'), 'fork a', 700, null)];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: points };
		const hidden = layoutBranchGraph(input, false);
		checkInvariants(hidden, input, false);
		expect(hidden.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'gap', count: 4, lane: 0, color: 1, dashed: false, through: [TRUNK_LINE], ends: [], continues: false },
			{ kind: 'branch', name: 's1', depth: 0, lineEnd: 'trunk', lane: 1, color: 2, dashed: false, through: [TRUNK_LINE], ends: [], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END, end(1, 2)], continues: false },
		]);
		const shown = layoutBranchGraph(input, true);
		checkInvariants(shown, input, true);
		expect(kinds(shown.rows)).toEqual(['trunk-tip', 'gap', 'branch', 'trunk-point', 'gap', 'branch', 'trunk-point']);
		expect((shown.rows[1] as Extract<GraphRow, { kind: 'gap' }>).count).toBe(2);
		expect((shown.rows[4] as Extract<GraphRow, { kind: 'gap' }>).count).toBe(1);
		expect(pick(shown.rows[2])).toMatchObject({ name: 'done', dashed: true, color: 2 });
		expect(pick(shown.rows[5])).toMatchObject({ name: 's1', color: 3 });
		// どちらかが null なら足した数も null=行を置かない
		const nullish = layoutBranchGraph({ ...input, trunkPoints: [pt(SHA('f'), 'tip', 900, 2), pt(SHA('d'), 'hidden', 800, null), pt(SHA('a'), 'a', 700, null)] }, false);
		expect(kinds(nullish.rows)).toEqual(['trunk-tip', 'branch', 'trunk-point']);
	});

	test('タグのある点は、そこから出る枝が隠れていても描く', () => {
		const rows = [br('done', { base: SHA('d'), committedAt: 400, merged: true }), br('s1', { base: SHA('a'), committedAt: 300 })];
		const input = {
			trunk: TRUNK,
			rows,
			releases: [tag('v0.1.0', SHA('d'))],
			trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('d'), 'tagged', 800, 0), pt(SHA('a'), 'a', 700, null)],
		};
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(kinds(graph.rows)).toEqual(['trunk-tip', 'trunk-point', 'branch', 'trunk-point']);
		expect(pick(graph.rows[1])).toMatchObject({ sha: SHA('d'), tags: ['v0.1.0'], ends: [TRUNK_END] });
	});

	test('組の並びは trunkPoints の順(分かれた所が新しい順=契約2 の 6)。枝の入力の順には依らない', () => {
		const rows = [br('old', { base: SHA('b'), committedAt: 500 }), br('new', { base: SHA('a'), committedAt: 100 })];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 800, 0), pt(SHA('b'), 'b', 700, null)] };
		const graph = layoutBranchGraph(input, false);
		expect(names(graph.rows)).toEqual(['new', 'old']);
	});
});

// ---------------------------------------------------------------------------
// AC-96-13・14: 組の中の並びと列(積み重なり・兄弟・鎖)
// ---------------------------------------------------------------------------

describe('AC-96-13・AC-96-14: 組の中の並びと列(契約11 の 3・4)', () => {
	/** W の子 C1(新)・C2(古)。C2 の子 D1(新)・D2(古)。全部 base a。 */
	const nested = () => {
		const rows = [
			br('W', { committedAt: 100 }),
			br('C1', { committedAt: 300, parent: 'W' }),
			br('C2', { committedAt: 200, parent: 'W' }),
			br('D1', { committedAt: 500, parent: 'C2' }),
			br('D2', { committedAt: 400, parent: 'C2' }),
		];
		return { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)] };
	};

	test('子は親の上・兄弟は新しいものが上・子孫は親の直前に続く。1 本目の子は親の列、2 本目からは右の列で親の点へ曲線', () => {
		const input = nested();
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(graph.rows.map(pick)).toEqual([
			{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: true },
			{ kind: 'branch', name: 'C1', depth: 1, lineEnd: 'branch', lane: 1, color: 2, dashed: false, through: [TRUNK_LINE], ends: [], continues: true },
			{ kind: 'branch', name: 'D1', depth: 2, lineEnd: 'branch', lane: 2, color: 3, dashed: false, through: [TRUNK_LINE, line(1, 2)], ends: [], continues: true },
			{ kind: 'branch', name: 'D2', depth: 2, lineEnd: 'branch', lane: 3, color: 4, dashed: false, through: [TRUNK_LINE, line(1, 2), line(2, 3)], ends: [], continues: true },
			{ kind: 'branch', name: 'C2', depth: 1, lineEnd: 'branch', lane: 2, color: 5, dashed: false, through: [TRUNK_LINE, line(1, 2)], ends: [end(2, 3), end(3, 4)], continues: true },
			{ kind: 'branch', name: 'W', depth: 0, lineEnd: 'trunk', lane: 1, color: 6, dashed: false, through: [TRUNK_LINE], ends: [end(1, 2), end(2, 5)], continues: true },
			{ kind: 'trunk-point', sha: SHA('a'), tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [TRUNK_END, end(1, 6)], continues: false },
		]);
		expect(graph.laneCount).toBe(4);
	});

	test('幹の子(組の最上位)は 1 本目から 1 以上の列。兄弟 3 本なら 1・2・3 で、組が終われば次の組は 1 から使い直す', () => {
		const rows = [
			br('r1', { committedAt: 300 }),
			br('r2', { committedAt: 200 }),
			br('r3', { committedAt: 100 }),
			br('q1', { base: SHA('b'), committedAt: 80 }),
			br('q2', { base: SHA('b'), committedAt: 60 }),
		];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 800, 0), pt(SHA('b'), 'b', 700, null)] };
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(names(graph.rows)).toEqual(['r1', 'r2', 'r3', 'q1', 'q2']);
		expect(['r1', 'r2', 'r3', 'q1', 'q2'].map((n) => branchRow(graph.rows, n).lane)).toEqual([1, 2, 3, 1, 2]);
		expect(['r1', 'r2', 'r3', 'q1', 'q2'].map((n) => branchRow(graph.rows, n).lineEnd)).toEqual(['trunk', 'trunk', 'trunk', 'trunk', 'trunk']);
		const forkA = graph.rows[indexOfName(graph.rows, 'r3') + 1];
		expect(forkA.ends).toEqual([TRUNK_END, end(1, 2), end(2, 3), end(3, 4)]);
		const forkB = graph.rows[indexOfName(graph.rows, 'q2') + 1];
		expect(forkB.ends).toEqual([TRUNK_END, end(1, 5), end(2, 6)]);
		expect(branchRow(graph.rows, 'r3').through).toEqual([TRUNK_LINE, line(1, 2), line(2, 3)]);
		expect(branchRow(graph.rows, 'q1').through).toEqual([TRUNK_LINE]);
		expect(graph.laneCount).toBe(4);
	});

	test('兄弟の同値(最後のコミットの日時が同じ)は入力の順を保つ(判断 33)', () => {
		const rows = [br('b', { committedAt: 100 }), br('a', { committedAt: 100 }), br('c', { committedAt: 100 })];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)] };
		expect(names(layoutBranchGraph(input, false).rows)).toEqual(['b', 'a', 'c']);
	});

	test('親が見えていない子(親がマージ済みで隠れている)は組の最上位として幹の点へ入る。Show Merged なら親の上に戻る', () => {
		const rows = [br('child', { committedAt: 300, parent: 'gone' }), br('gone', { committedAt: 200, merged: true })];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)] };
		const hidden = layoutBranchGraph(input, false);
		checkInvariants(hidden, input, false);
		expect(pick(branchRow(hidden.rows, 'child'))).toMatchObject({ depth: 0, lineEnd: 'trunk', lane: 1 });
		const shown = layoutBranchGraph(input, true);
		checkInvariants(shown, input, true);
		expect(names(shown.rows)).toEqual(['child', 'gone']);
		expect(pick(branchRow(shown.rows, 'child'))).toMatchObject({ depth: 1, lineEnd: 'branch', lane: 1, color: 2 });
		expect(pick(branchRow(shown.rows, 'gone'))).toMatchObject({ depth: 0, lineEnd: 'trunk', lane: 1, color: 3, dashed: true, ends: [end(1, 2)] });
	});

	test('マージ済みの枝の線は点線の印(dashed)で、その線が通る行の through / ends も点線', () => {
		const rows = [br('open', { committedAt: 100 }), br('done', { committedAt: 300, merged: true })];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)] };
		const graph = layoutBranchGraph(input, true);
		checkInvariants(graph, input, true);
		expect(names(graph.rows)).toEqual(['done', 'open']);
		expect(branchRow(graph.rows, 'done').dashed).toBe(true);
		expect(branchRow(graph.rows, 'open').through).toEqual([TRUNK_LINE, line(1, 2, true)]);
		expect(graph.rows[graph.rows.length - 1].ends).toEqual([TRUNK_END, end(1, 2, true), end(2, 3)]);
	});
});

// ---------------------------------------------------------------------------
// AC-96-15: 色
// ---------------------------------------------------------------------------

describe('AC-96-15: 色の純関数(契約13 の 2)', () => {
	test('定数: 幹は 1・枝は 2〜8', () => {
		expect(TRUNK_COLOR).toBe(1);
		expect(BRANCH_COLOR_MIN).toBe(2);
		expect(BRANCH_COLOR_MAX).toBe(8);
	});

	test('枝は並びの順に 2〜8 を回す(9 本目で 2 に戻る)。組をまたいでも続ける', () => {
		const rows = [
			...Array.from({ length: 7 }, (_, i) => br(`a${i}`, { committedAt: 700 - i })),
			br('b0', { base: SHA('b'), committedAt: 90 }),
			br('b1', { base: SHA('b'), committedAt: 80 }),
		];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 800, 0), pt(SHA('b'), 'b', 700, null)] };
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(graph.rows.filter((r) => r.kind === 'branch').map((r) => r.color)).toEqual([2, 3, 4, 5, 6, 7, 8, 2, 3]);
	});

	test('子孫が 7 行ある親は、素直に回すと 1 本目の子と同じ色になるので、次の色へ飛ばす(子と親は別の色=判断 36)', () => {
		const rows = [
			br('X', { committedAt: 10 }),
			br('C1', { committedAt: 900, parent: 'X' }),
			br('C2', { committedAt: 800, parent: 'X' }),
			br('E5', { committedAt: 300, parent: 'C2' }),
			br('E4', { committedAt: 400, parent: 'E5' }),
			br('E3', { committedAt: 500, parent: 'E4' }),
			br('E2', { committedAt: 600, parent: 'E3' }),
			br('E1', { committedAt: 700, parent: 'E2' }),
			br('Y', { committedAt: 5 }),
		];
		const input = { trunk: TRUNK, rows, releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)] };
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(names(graph.rows)).toEqual(['C1', 'E1', 'E2', 'E3', 'E4', 'E5', 'C2', 'X', 'Y']);
		expect(names(graph.rows).map((n) => branchRow(graph.rows, n).color)).toEqual([2, 3, 4, 5, 6, 7, 8, 3, 4]);
		expect(branchRow(graph.rows, 'X').color).not.toBe(branchRow(graph.rows, 'C1').color);
		expect(branchRow(graph.rows, 'X').color).not.toBe(branchRow(graph.rows, 'C2').color);
		// 列: C1→X の鎖が 1・E1→…→C2 の鎖が 2
		expect(['C1', 'X', 'E1', 'E5', 'C2', 'Y'].map((n) => branchRow(graph.rows, n).lane)).toEqual([1, 1, 2, 2, 2, 2]);
	});

	test('点とそこから下へ伸びる線は同じ色(through / ends に現れる色は、その線の枝の色)', () => {
		const input = { trunk: TRUNK, rows: [br('p', { committedAt: 100 }), br('c', { committedAt: 200, parent: 'p' }), br('s', { committedAt: 50 })], releases: [], trunkPoints: [pt(SHA('f'), 'tip', 900, 0), pt(SHA('a'), 'a', 700, null)] };
		const graph = layoutBranchGraph(input, false);
		const c = branchRow(graph.rows, 'c');
		const p = branchRow(graph.rows, 'p');
		const s = branchRow(graph.rows, 's');
		expect(p.ends).toEqual([end(c.lane, c.color)]);
		expect(s.through).toEqual([TRUNK_LINE, line(p.lane, p.color)]);
		expect(graph.rows[graph.rows.length - 1].ends).toEqual([TRUNK_END, end(p.lane, p.color), end(s.lane, s.color)]);
	});
});

// ---------------------------------------------------------------------------
// 守り(判断 39)
// ---------------------------------------------------------------------------

describe('壊れた答えへの守り(判断 39): 枝を落とさない', () => {
	test('trunk が null なら行は無い', () => {
		expect(layoutBranchGraph({ trunk: null, rows: [], releases: [], trunkPoints: [] }, false).rows).toEqual([]);
		expect(layoutBranchGraph({ trunk: null, rows: [br('x')], releases: [], trunkPoints: [] }, true).rows).toEqual([]);
	});

	test('trunkPoints が空でも幹の先頭の行は出る(sha は trunk.sha・件名は空)', () => {
		const graph = layoutBranchGraph({ trunk: TRUNK, rows: [], releases: [], trunkPoints: [] }, false);
		expect(graph.rows.map(pick)).toEqual([{ kind: 'trunk-tip', sha: SHA('f'), trunkName: 'main', tags: [], lane: 0, color: 1, dashed: false, through: [], ends: [], continues: false }]);
	});

	test('base が trunkPoints に無い枝も出る(点を補う)。base が空の枝は最後に線なしで出る', () => {
		const rows = [br('known', { committedAt: 300 }), br('stray', { base: SHA('9'), baseSubject: '', committedAt: 200 }), br('orphan', { base: '', baseSubject: '', baseCommittedAt: 0, committedAt: 100 })];
		const input = { trunk: TRUNK, rows, releases: [tag('v9.9.9', SHA('8'))], trunkPoints: [pt(SHA('f'), 'tip', 900, 2), pt(SHA('a'), 'a', 700, 5)] };
		const graph = layoutBranchGraph(input, false);
		checkInvariants(graph, input, false);
		expect(names(graph.rows)).toEqual(['known', 'stray', 'orphan']);
		expect(kinds(graph.rows)).toEqual(['trunk-tip', 'gap', 'branch', 'trunk-point', 'branch', 'trunk-point', 'trunk-point', 'branch']);
		const points = graph.rows.filter((r) => r.kind === 'trunk-point') as Extract<GraphRow, { kind: 'trunk-point' }>[];
		expect(points.map((p) => p.sha)).toEqual([SHA('a'), SHA('9'), SHA('8')]);
		expect(points[2].tags.map((t) => t.tag)).toEqual(['v9.9.9']);
		expect(pick(branchRow(graph.rows, 'orphan'))).toMatchObject({ lineEnd: null, continues: false, through: [], ends: [] });
		// 補った点の手前には数の行を置かない(a の gapAfter 5 は信じない)
		expect(graph.rows.filter((r) => r.kind === 'gap')).toHaveLength(1);
	});
});
