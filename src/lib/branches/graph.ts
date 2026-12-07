/**
 * ブランチのツリーのタブ(要件96 段階2)の線の列 — 並び・列・色を決める純関数(契約11・契約13 の 2)。
 *
 * 上から「(その点から出る枝の)組 → 幹の点 → `… N commits`」を幹の点の新しい順に繰り返す。組の中は、子が親より上・兄弟は
 * 最後のコミットが新しいものが上・子孫は親の直前に続く。列は「鎖」(枝と、その 1 本目の子、さらにその 1 本目の子…)ごとに、
 * 鎖の上端の行の順に、区間で空いている最小の列(1 以上。列 0 は幹)を取る。色は行の並びの順に 2〜8 を回し、見えている子と
 * 同じ色になるときだけ次へ飛ばす。決め方の詳細は docs/requirements/req-96-interfaces.md「段階2」の判断 30〜39。
 */
import { visibleBranches, type BranchRow, type ReleaseMark, type TrunkInfo, type TrunkPoint } from './model';

/** 幹と `… N commits` の行の色の番号(契約13 の 2)。 */
export const TRUNK_COLOR = 1;
/** 枝は 2〜8 を回す。 */
export const BRANCH_COLOR_MIN = 2;
export const BRANCH_COLOR_MAX = 8;

/** `BranchesListing` をそのまま渡せる。 */
export interface GraphInput {
	trunk: TrunkInfo | null;
	rows: BranchRow[];
	releases: ReleaseMark[];
	trunkPoints: TrunkPoint[];
}

/** この行を縦に通り抜ける線(この行で始まりも終わりもしない)。 */
export interface GraphLine {
	lane: number;
	color: number;
	dashed: boolean;
}

/** この行の点で終わる線(上の行から fromLane で来る。fromLane !== lane なら曲線)。 */
export interface GraphEnd {
	fromLane: number;
	color: number;
	dashed: boolean;
}

interface GraphRowBase {
	/** 行の鍵(一意)。'trunk:<sha>' / 'gap:<上の点の sha>' / 'branch:<name>'。 */
	key: string;
	/** 点の列(幹の行と gap の行は 0)。 */
	lane: number;
	/** 点とそこから下へ伸びる線の色の番号(幹・gap は 1)。 */
	color: number;
	/** マージ済みの枝(Show Merged のときだけ出る)= 点線・薄く。 */
	dashed: boolean;
	/** lane の昇順。 */
	through: GraphLine[];
	/** fromLane の昇順。 */
	ends: GraphEnd[];
	/** 点から下へ線が続く(gap の行は false)。 */
	continues: boolean;
}

export type GraphRow =
	| (GraphRowBase & { kind: 'trunk-tip'; sha: string; subject: string; committedAt: number; trunkName: string; tags: ReleaseMark[] })
	| (GraphRowBase & { kind: 'trunk-point'; sha: string; subject: string; committedAt: number; tags: ReleaseMark[] })
	| (GraphRowBase & { kind: 'gap'; count: number })
	| (GraphRowBase & { kind: 'branch'; row: BranchRow; depth: number; lineEnd: 'branch' | 'trunk' | null });

export interface BranchGraph {
	rows: GraphRow[];
	laneCount: number;
}

/** 1 → '… 1 commit'、N → '… N commits'(U+2026 と半角の空白)。 */
export function gapLabel(count: number): string {
	return `… ${count} ${count === 1 ? 'commit' : 'commits'}`;
}

type Point = { sha: string; subject: string; committedAt: number; gapAfter: number | null };

/** 判断 39: trunkPoints に無い幹の先頭・見えている枝の分かれた所・タグの sha を補う(補った点と、その直前の点の数は null)。 */
function pointsOf(trunk: TrunkInfo, trunkPoints: TrunkPoint[], visible: BranchRow[], releases: ReleaseMark[]): Point[] {
	const points: Point[] = [];
	const known = new Set<string>();
	for (const p of trunkPoints) {
		if (typeof p?.sha !== 'string' || p.sha === '' || known.has(p.sha)) continue;
		known.add(p.sha);
		points.push({ sha: p.sha, subject: p.subject ?? '', committedAt: p.committedAt ?? 0, gapAfter: p.gapAfter ?? null });
	}
	const blank = (sha: string): Point => ({ sha, subject: '', committedAt: 0, gapAfter: null });
	if (!known.has(trunk.sha)) {
		known.add(trunk.sha);
		points.unshift(blank(trunk.sha));
	}
	const add = (sha: string) => {
		if (sha === '' || known.has(sha)) return;
		known.add(sha);
		if (points.length > 0) points[points.length - 1].gapAfter = null;
		points.push(blank(sha));
	};
	for (const r of visible) add(r.base);
	for (const m of releases) add(m.sha);
	return points;
}

/** 契約11 の 3: 組の中の並び(子は親より上・兄弟は最後のコミットの新しい順・子孫は親の直前に続く)と深さ・見えている親。 */
function orderGroup(group: BranchRow[]): { row: BranchRow; depth: number; parent: BranchRow | null; children: BranchRow[] }[] {
	const byName = new Map(group.map((r) => [r.name, r]));
	const children = new Map<string, BranchRow[]>();
	const roots: BranchRow[] = [];
	for (const r of group) {
		const parent = r.parent !== null && r.parent !== r.name ? byName.get(r.parent) : undefined;
		if (parent) children.set(parent.name, [...(children.get(parent.name) ?? []), r]);
		else roots.push(r);
	}
	// 同値は入力の順(Array.prototype.sort は安定)
	const newestFirst = (list: BranchRow[]) => [...list].sort((a, b) => b.committedAt - a.committedAt);
	const out: { row: BranchRow; depth: number; parent: BranchRow | null; children: BranchRow[] }[] = [];
	const seen = new Set<string>();
	const emit = (r: BranchRow, depth: number, parent: BranchRow | null) => {
		if (seen.has(r.name)) return;
		seen.add(r.name);
		const kids = newestFirst(children.get(r.name) ?? []).filter((c) => !seen.has(c.name));
		for (const c of kids) emit(c, depth + 1, r);
		out.push({ row: r, depth, parent, children: kids });
	};
	for (const r of newestFirst(roots)) emit(r, 0, null);
	// 親をたどって輪になった行(Rust はそう返さないが)も落とさない
	for (const r of group) emit(r, 0, null);
	return out;
}

type BranchEntry = {
	index: number;
	row: BranchRow;
	depth: number;
	parent: BranchRow | null;
	children: BranchRow[];
	/** 線の終わりの行(親の点か幹の点)。null=線なし。 */
	endIndex: number | null;
};

/**
 * 契約11・13。rows は上から下。visibleBranches(rows, showMerged) の枝を全部ちょうど 1 回ずつ含む。
 */
export function layoutBranchGraph(input: GraphInput, showMerged: boolean): BranchGraph {
	const trunk = input.trunk;
	if (!trunk) return { rows: [], laneCount: 1 };
	const visible = visibleBranches(input.rows ?? [], showMerged);
	const releases = input.releases ?? [];
	const points = pointsOf(trunk, input.trunkPoints ?? [], visible, releases);

	const groups = new Map<string, BranchRow[]>();
	const orphans: BranchRow[] = [];
	for (const r of visible) {
		if (!r.base) orphans.push(r);
		else groups.set(r.base, [...(groups.get(r.base) ?? []), r]);
	}
	const tagsOf = (sha: string) => releases.filter((m) => m.sha === sha);

	// 描く点(判断 32): 先頭・タグのある点・見える枝の分かれた所。隠れた点は前後の数に足す。
	const drawn: { point: Point; gap: number | null }[] = [];
	let acc: number | null = null;
	for (const p of points) {
		const draw = p.sha === trunk.sha || groups.has(p.sha) || tagsOf(p.sha).length > 0;
		if (draw) {
			if (drawn.length > 0) drawn[drawn.length - 1].gap = acc;
			drawn.push({ point: p, gap: null });
			acc = p.gapAfter;
		} else {
			acc = acc === null || p.gapAfter === null ? null : acc + 1 + p.gapAfter;
		}
	}

	const rows: GraphRow[] = [];
	const branches: BranchEntry[] = [];
	const trunkIndexes: number[] = [];
	const blank = { lane: 0, color: TRUNK_COLOR, dashed: false, through: [] as GraphLine[], ends: [] as GraphEnd[], continues: false };

	const pushBranches = (group: BranchRow[]) => {
		const ordered = orderGroup(group);
		const start = branches.length;
		for (const o of ordered) {
			const index = rows.length;
			rows.push({ ...blank, through: [], ends: [], key: `branch:${o.row.name}`, kind: 'branch', row: o.row, depth: o.depth, lineEnd: null });
			branches.push({ index, row: o.row, depth: o.depth, parent: o.parent, children: o.children, endIndex: null });
		}
		return { start, end: branches.length };
	};

	/** 組の枝(branches の [start, end))と、その線が入る幹の点の行(null=線なし)。 */
	const spans: { start: number; end: number; pointIndex: number | null }[] = [];
	for (const d of drawn) {
		const group = groups.get(d.point.sha) ?? [];
		const span = pushBranches(group);
		const pointIndex = rows.length;
		const tags = tagsOf(d.point.sha);
		const common = { ...blank, through: [], ends: [], key: `trunk:${d.point.sha}`, sha: d.point.sha, subject: d.point.subject, committedAt: d.point.committedAt, tags };
		rows.push(d.point.sha === trunk.sha ? { ...common, kind: 'trunk-tip', trunkName: trunk.name } : { ...common, kind: 'trunk-point' });
		trunkIndexes.push(pointIndex);
		spans.push({ ...span, pointIndex });
		if (d.gap !== null && d.gap >= 1) {
			rows.push({ ...blank, through: [], ends: [], key: `gap:${d.point.sha}`, kind: 'gap', count: d.gap });
		}
	}
	// base が空の枝(履歴が繋がらない)は全部の後に線なしで(判断 39)
	if (orphans.length > 0) spans.push({ ...pushBranches(orphans), pointIndex: null });

	// 線の終わり(親の点か幹の点)
	const entryByName = new Map<string, BranchEntry>();
	for (const b of branches) entryByName.set(b.row.name, b);
	for (const s of spans) {
		if (s.pointIndex === null) continue;
		for (const b of branches.slice(s.start, s.end)) {
			b.endIndex = b.parent ? (entryByName.get(b.parent.name)?.index ?? s.pointIndex) : s.pointIndex;
		}
	}

	// 色(契約13 の 2・判断 36): 並びの順に 2〜8 を回し、見えている子と同じになるときだけ次へ
	const colors = new Map<string, number>();
	const colorCount = BRANCH_COLOR_MAX - BRANCH_COLOR_MIN + 1;
	const nextColor = (c: number) => (c >= BRANCH_COLOR_MAX ? BRANCH_COLOR_MIN : c + 1);
	let previous = BRANCH_COLOR_MAX;
	for (const b of branches) {
		const taken = new Set(b.children.map((c) => colors.get(c.name)));
		let color = nextColor(previous);
		for (let tries = 1; tries < colorCount && taken.has(color); tries += 1) color = nextColor(color);
		colors.set(b.row.name, color);
		previous = color;
	}

	// 列(判断 34): 鎖=枝と、その 1 本目の子、さらにその 1 本目の子…。鎖の上端の行の順に、区間で空いている最小の列(1 以上)
	const lanes = new Map<string, number>();
	const used = new Map<number, Set<number>>();
	const chains: { members: BranchEntry[]; top: number; bottom: number }[] = [];
	for (const b of branches) {
		const isFirstChild = b.parent !== null && entryByName.get(b.parent.name)?.children[0]?.name === b.row.name;
		if (isFirstChild) continue;
		const members: BranchEntry[] = [b];
		for (let cur = b; cur.children.length > 0; ) {
			const next = entryByName.get(cur.children[0].name);
			if (!next) break;
			members.push(next);
			cur = next;
		}
		const top = Math.min(...members.map((m) => m.index));
		const bottom = b.endIndex ?? Math.max(...members.map((m) => m.index));
		chains.push({ members, top, bottom });
	}
	chains.sort((a, b) => a.top - b.top);
	for (const chain of chains) {
		const hasLine = chain.members[0].endIndex !== null;
		let lane = 1;
		if (hasLine) {
			const free = (l: number) => {
				for (let i = chain.top; i <= chain.bottom; i += 1) if (used.get(i)?.has(l)) return false;
				return true;
			};
			while (!free(lane)) lane += 1;
			for (let i = chain.top; i <= chain.bottom; i += 1) {
				if (!used.has(i)) used.set(i, new Set());
				used.get(i)!.add(lane);
			}
		}
		for (const m of chain.members) lanes.set(m.row.name, lane);
	}

	// 行に写す: 枝の点と線
	for (const b of branches) {
		const r = rows[b.index] as Extract<GraphRow, { kind: 'branch' }>;
		const lane = lanes.get(b.row.name) ?? 1;
		const color = colors.get(b.row.name) ?? BRANCH_COLOR_MIN;
		const dashed = b.row.merged;
		r.lane = lane;
		r.color = color;
		r.dashed = dashed;
		if (b.endIndex === null) continue;
		r.continues = true;
		r.lineEnd = b.parent && entryByName.has(b.parent.name) ? 'branch' : 'trunk';
		for (let i = b.index + 1; i < b.endIndex; i += 1) rows[i].through.push({ lane, color, dashed });
		rows[b.endIndex].ends.push({ fromLane: lane, color, dashed });
	}

	// 幹の線(判断 31: 先頭の行の上に組があっても、先頭の行に幹の線は入らない)
	for (let k = 0; k < trunkIndexes.length; k += 1) {
		const here = trunkIndexes[k];
		if (k + 1 < trunkIndexes.length) {
			const next = trunkIndexes[k + 1];
			rows[here].continues = true;
			for (let i = here + 1; i < next; i += 1) rows[i].through.push({ lane: 0, color: TRUNK_COLOR, dashed: false });
			rows[next].ends.push({ fromLane: 0, color: TRUNK_COLOR, dashed: false });
		}
	}

	let maxLane = 0;
	for (const r of rows) {
		r.through.sort((a, b) => a.lane - b.lane);
		r.ends.sort((a, b) => a.fromLane - b.fromLane);
		if (r.kind !== 'gap') maxLane = Math.max(maxLane, r.lane);
		for (const t of r.through) maxLane = Math.max(maxLane, t.lane);
		for (const e of r.ends) maxLane = Math.max(maxLane, e.fromLane);
	}
	return { rows, laneCount: maxLane + 1 };
}
