/**
 * 中央領域のグループの木の純関数(要件92 第3段a・契約10 の 1・契約11 の 1〜6・起案時判断 (y)(z)・AC-92-8・9)。
 *
 * 木(GroupTree)は左右(row)・上下(column)の入れ子で、葉がグループ。比率(sizes)は split の子の割合で、窓の大きさが
 * 変わっても比率のまま配る((y)=最小の大きさは分割と境目のドラッグにだけ効かせる)。どの関数も入力を変えない。
 * `tabs.ts` からは型だけを import する(tabs.ts がここを使うので、循環させない)。
 *
 * 木の不変条件: 葉の集合 = groups の集合・同じ向きの split の入れ子は無い(平らに並べる)・子が 1 つの split は無い・
 * sizes の長さ = 子の数・sizes の和は 1・どの sizes も正。
 */
import type { Group, GroupId, GroupTree, TabId, Workspace } from './tabs';
import type { TabContent } from './tab-content';

export type SplitDirection = 'right' | 'down';
export type NeighborDirection = 'left' | 'right' | 'above' | 'below';
export interface Size {
	width: number;
	height: number;
}
export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}
/** split ノードへの道(根から子の番号を並べる。[] = 根)。 */
export type TreePath = number[];

/** 契約11 の 3((m) 確定): グループの最小の幅・高さ(px)。 */
export const MIN_GROUP_WIDTH = 240;
export const MIN_GROUP_HEIGHT = 160;

const EPSILON = 1e-6;

type Orientation = 'row' | 'column';

const orientationOf = (direction: SplitDirection): Orientation => (direction === 'right' ? 'row' : 'column');
const minOf = (orientation: Orientation): number => (orientation === 'row' ? MIN_GROUP_WIDTH : MIN_GROUP_HEIGHT);
const lengthOf = (rect: Rect | Size, orientation: Orientation): number => (orientation === 'row' ? rect.width : rect.height);

/** 左上から数える順(深さ優先・子の順)。Command + 1〜9・Move to Group N の N。 */
export function leafOrder(tree: GroupTree): GroupId[] {
	if (tree.type === 'group') return [tree.group];
	return tree.children.flatMap(leafOrder);
}

/** split の子(比率と同じ並び)。葉なら空。 */
export function subtrees(tree: GroupTree): readonly GroupTree[] {
	return tree.type === 'split' ? tree.children : [];
}

export function nodeAt(tree: GroupTree, path: TreePath): GroupTree | undefined {
	let node: GroupTree | undefined = tree;
	for (const index of path) {
		if (!node || node.type !== 'split') return undefined;
		node = node.children[index];
	}
	return node;
}

/** その葉への道(無ければ null)。 */
function pathOf(tree: GroupTree, groupId: GroupId): TreePath | null {
	if (tree.type === 'group') return tree.group === groupId ? [] : null;
	for (let i = 0; i < tree.children.length; i++) {
		const sub = pathOf(tree.children[i], groupId);
		if (sub) return [i, ...sub];
	}
	return null;
}

/** path のノードを fn の結果に差し替えた新しい木。 */
function replaceAt(tree: GroupTree, path: TreePath, fn: (node: GroupTree) => GroupTree): GroupTree {
	if (path.length === 0) return fn(tree);
	if (tree.type !== 'split') return tree;
	const [head, ...rest] = path;
	const children = tree.children.map((child, i) => (i === head ? replaceAt(child, rest, fn) : child));
	return { ...tree, children };
}

/** sizes を正す: 長さ違い・非数・0 以下があれば等分、和が 1 でなければ割合で 1 に。 */
function fixSizes(sizes: readonly number[], count: number): number[] {
	const bad = sizes.length !== count || sizes.some((s) => typeof s !== 'number' || !Number.isFinite(s) || s <= 0);
	if (bad) return Array.from({ length: count }, () => 1 / count);
	const sum = sizes.reduce((s, v) => s + v, 0);
	if (Math.abs(sum - 1) < 1e-9) return [...sizes];
	return sizes.map((s) => s / sum);
}

/** 同じ向きの入れ子を平らに・子 1 つの split を外す・sizes の和を 1 に(非数・0 以下・長さ違いは等分)。葉はそのまま。 */
export function normalizeTree(tree: GroupTree): GroupTree {
	if (tree.type === 'group') return tree;
	const children = tree.children.map(normalizeTree);
	const sizes = fixSizes(tree.sizes, children.length);
	const flatChildren: GroupTree[] = [];
	const flatSizes: number[] = [];
	children.forEach((child, i) => {
		if (child.type === 'split' && child.direction === tree.direction) {
			child.children.forEach((grand, j) => {
				flatChildren.push(grand);
				flatSizes.push(sizes[i] * child.sizes[j]);
			});
		} else {
			flatChildren.push(child);
			flatSizes.push(sizes[i]);
		}
	});
	if (flatChildren.length === 1) return flatChildren[0];
	return { type: 'split', direction: tree.direction, children: flatChildren, sizes: flatSizes };
}

/** 木の各ノードの矩形を道ごとに(鍵 = 道を ',' でつないだ文字列)。比率は割合で配る。 */
function nodeRects(tree: GroupTree, area: Size): Map<string, Rect> {
	const out = new Map<string, Rect>();
	const walk = (node: GroupTree, rect: Rect, path: TreePath) => {
		out.set(path.join(','), rect);
		if (node.type !== 'split') return;
		const total = node.sizes.reduce((s, v) => s + v, 0) || 1;
		let offset = 0;
		node.children.forEach((child, i) => {
			const share = (node.sizes[i] ?? 0) / total;
			const childRect: Rect =
				node.direction === 'row'
					? { x: rect.x + offset, y: rect.y, width: rect.width * share, height: rect.height }
					: { x: rect.x, y: rect.y + offset, width: rect.width, height: rect.height * share };
			offset += node.direction === 'row' ? childRect.width : childRect.height;
			walk(child, childRect, [...path, i]);
		});
	};
	walk(tree, { x: 0, y: 0, width: area.width, height: area.height }, []);
	return out;
}

/** 木と比率から各グループの矩形((y): 最小は当てない。窓が狭ければ比率のまま縮む)。 */
export function groupRects(tree: GroupTree, area: Size): Record<GroupId, Rect> {
	const rects = nodeRects(tree, area);
	const out: Record<GroupId, Rect> = {};
	const walk = (node: GroupTree, path: TreePath) => {
		if (node.type === 'group') {
			out[node.group] = rects.get(path.join(','))!;
			return;
		}
		node.children.forEach((child, i) => walk(child, [...path, i]));
	};
	walk(tree, []);
	return out;
}

/** 葉 groupId をその向きに割ったときに新しい葉が入る場所(同じ向きの親があればその親、無ければ葉そのもの)。 */
function splitTarget(tree: GroupTree, groupId: GroupId, orientation: Orientation): { path: TreePath; joinParent: boolean } | null {
	const path = pathOf(tree, groupId);
	if (!path) return null;
	if (path.length > 0) {
		const parent = nodeAt(tree, path.slice(0, -1));
		if (parent?.type === 'split' && parent.direction === orientation) return { path: path.slice(0, -1), joinParent: true };
	}
	return { path, joinParent: false };
}

/**
 * 分割の後に等分したとき、その向きの長さが最小(240 / 160 px)を割らないか。area が null(大きさを知らない)→ true。
 * 知らないグループ → false。
 */
export function canSplit(ws: Workspace, groupId: GroupId, direction: SplitDirection, area: Size | null): boolean {
	if (!ws.groups[groupId]) return false;
	const orientation = orientationOf(direction);
	const target = splitTarget(ws.tree, groupId, orientation);
	if (!target) return false;
	if (area === null) return true;
	const rect = nodeRects(ws.tree, area).get(target.path.join(','));
	if (!rect) return false;
	const node = nodeAt(ws.tree, target.path);
	const count = target.joinParent && node?.type === 'split' ? node.children.length + 1 : 2;
	return lengthOf(rect, orientation) / count >= minOf(orientation) - EPSILON;
}

/**
 * 木だけを割る: 葉 groupId の右 / 下に葉 newGroupId を入れる。同じ向きの split の子なら直後に足してその split を等分、
 * そうでなければ葉を split{ [葉, 新], [0.5, 0.5] } に置き換える。知らない葉 → 同じ木。
 */
export function splitTree(tree: GroupTree, groupId: GroupId, direction: SplitDirection, newGroupId: GroupId): GroupTree {
	const orientation = orientationOf(direction);
	const target = splitTarget(tree, groupId, orientation);
	if (!target) return tree;
	const leaf: GroupTree = { type: 'group', group: newGroupId };
	if (target.joinParent) {
		const path = pathOf(tree, groupId)!;
		const at = path[path.length - 1];
		return replaceAt(tree, target.path, (node) => {
			if (node.type !== 'split') return node;
			const children = [...node.children.slice(0, at + 1), leaf, ...node.children.slice(at + 1)];
			return { ...node, children, sizes: children.map(() => 1 / children.length) };
		});
	}
	return replaceAt(tree, target.path, (node) => ({ type: 'split', direction: orientation, children: [node, leaf], sizes: [0.5, 0.5] }));
}

/** 要件92 第4段: グループの端(ドラッグで落とす側)。 */
export type GroupEdge = 'left' | 'right' | 'top' | 'bottom';

/** 端に割るときの分割の向き(左右 = 'right'・上下 = 'down'。canSplit の向き)。 */
export function splitDirectionOfEdge(side: GroupEdge): SplitDirection {
	return side === 'left' || side === 'right' ? 'right' : 'down';
}

/**
 * 要件92 第4段: 木だけを割る(splitTree の 4 方向版)。right / bottom は葉の後ろ、left / top は葉の前に newGroupId を入れる。
 * 同じ向きの split の子なら隣に足してその split を等分、そうでなければ葉を split に置き換える。知らない葉 → 同じ木。
 */
export function splitTreeAt(tree: GroupTree, groupId: GroupId, side: GroupEdge, newGroupId: GroupId): GroupTree {
	const direction = splitDirectionOfEdge(side);
	if (side === 'right' || side === 'bottom') return splitTree(tree, groupId, direction, newGroupId);
	const orientation = orientationOf(direction);
	const target = splitTarget(tree, groupId, orientation);
	if (!target) return tree;
	const leaf: GroupTree = { type: 'group', group: newGroupId };
	if (target.joinParent) {
		const path = pathOf(tree, groupId)!;
		const at = path[path.length - 1];
		return replaceAt(tree, target.path, (node) => {
			if (node.type !== 'split') return node;
			const children = [...node.children.slice(0, at), leaf, ...node.children.slice(at)];
			return { ...node, children, sizes: children.map(() => 1 / children.length) };
		});
	}
	return replaceAt(tree, target.path, (node) => ({ type: 'split', direction: orientation, children: [leaf, node], sizes: [0.5, 0.5] }));
}

/**
 * 契約11 の 2・3: 新しいグループ(`g${nextId}`)にタブ 1 つ(`t${nextId + 1}`・中身=content ?? 空=(l))を作り、groupId の右 / 下に
 * 入れてフォーカスする。nextId は 2 進む。canSplit は見ない(呼ぶ側が先に見る)。知らないグループ → 同じ参照のまま。
 */
export function splitGroup(
	ws: Workspace,
	groupId: GroupId,
	direction: SplitDirection,
	content?: TabContent
): { workspace: Workspace; groupId: GroupId; tabId: TabId } {
	if (!ws.groups[groupId]) {
		return { workspace: ws, groupId: ws.focused, tabId: ws.groups[ws.focused].active };
	}
	const newGroupId = `g${ws.nextId}`;
	const tabId = `t${ws.nextId + 1}`;
	const group: Group = { id: newGroupId, tabs: [tabId], active: tabId };
	const workspace: Workspace = {
		...ws,
		tree: splitTree(ws.tree, groupId, direction, newGroupId),
		groups: { ...ws.groups, [newGroupId]: group },
		tabs: { ...ws.tabs, [tabId]: { id: tabId, content: content ?? { kind: 'empty' } } },
		focused: newGroupId,
		nextId: ws.nextId + 2
	};
	return { workspace, groupId: newGroupId, tabId };
}

/** 葉を木から外す(空いた分は兄弟に比率のまま配り、子 1 つの split を外して平らに)。 */
function removeLeaf(tree: GroupTree, groupId: GroupId): GroupTree {
	const path = pathOf(tree, groupId);
	if (!path || path.length === 0) return tree;
	const at = path[path.length - 1];
	const next = replaceAt(tree, path.slice(0, -1), (node) => {
		if (node.type !== 'split') return node;
		const children = node.children.filter((_, i) => i !== at);
		const kept = node.sizes.filter((_, i) => i !== at);
		const sum = kept.reduce((s, v) => s + v, 0);
		const sizes = sum > 0 ? kept.map((s) => s / sum) : kept.map(() => 1 / kept.length);
		return { ...node, children, sizes };
	});
	return normalizeTree(next);
}

/**
 * 契約10 の 1: そのグループとそのタブを木から外す。フォーカス中のグループを閉じたら leafOrder でその次(無ければ前)へ。
 * グループが 1 つだけ・知らない id → 同じ参照。
 */
export function closeGroup(ws: Workspace, groupId: GroupId): Workspace {
	const group = ws.groups[groupId];
	if (!group || Object.keys(ws.groups).length <= 1) return ws;
	const order = leafOrder(ws.tree);
	const groups = { ...ws.groups };
	delete groups[groupId];
	const tabs = { ...ws.tabs };
	for (const id of group.tabs) delete tabs[id];
	let focused = ws.focused;
	if (focused === groupId) {
		const at = order.indexOf(groupId);
		focused = order[at + 1] ?? order[at - 1] ?? Object.keys(groups)[0];
	}
	return { ...ws, tree: removeLeaf(ws.tree, groupId), groups, tabs, focused };
}

/** フォーカスを移す。知らない id・同じ → 同じ参照。 */
export function focusGroup(ws: Workspace, groupId: GroupId): Workspace {
	if (!ws.groups[groupId] || ws.focused === groupId) return ws;
	return { ...ws, focused: groupId };
}

/** 契約11 の 6 Command + N(1 から・leafOrder の順)。範囲外・整数でない → 同じ参照。 */
export function focusGroupAt(ws: Workspace, n: number): Workspace {
	const order = leafOrder(ws.tree);
	if (!Number.isInteger(n) || n < 1 || n > order.length) return ws;
	return focusGroup(ws, order[n - 1]);
}

/**
 * AC-92-9: 1 × 1 の矩形で、その向きに辺が接し、直交する向きの重なりが最も大きいグループ。同じ重なりなら leafOrder で先のもの。
 * 無ければ null。
 */
export function neighborGroup(ws: Workspace, groupId: GroupId, direction: NeighborDirection): GroupId | null {
	const rects = groupRects(ws.tree, { width: 1, height: 1 });
	const me = rects[groupId];
	if (!me) return null;
	let best: GroupId | null = null;
	let bestOverlap = 0;
	for (const id of leafOrder(ws.tree)) {
		if (id === groupId) continue;
		const r = rects[id];
		let touches: boolean;
		let overlap: number;
		if (direction === 'left' || direction === 'right') {
			touches = direction === 'right' ? Math.abs(r.x - (me.x + me.width)) < EPSILON : Math.abs(r.x + r.width - me.x) < EPSILON;
			overlap = Math.min(me.y + me.height, r.y + r.height) - Math.max(me.y, r.y);
		} else {
			touches = direction === 'below' ? Math.abs(r.y - (me.y + me.height)) < EPSILON : Math.abs(r.y + r.height - me.y) < EPSILON;
			overlap = Math.min(me.x + me.width, r.x + r.width) - Math.max(me.x, r.x);
		}
		if (!touches || overlap <= EPSILON) continue;
		if (best === null || overlap > bestOverlap + 1e-9) {
			best = id;
			bestOverlap = overlap;
		}
	}
	return best;
}

/** その向きの隣へフォーカス。隣が無ければ同じ参照。 */
export function focusNeighbor(ws: Workspace, direction: NeighborDirection): Workspace {
	const neighbor = neighborGroup(ws, ws.focused, direction);
	return neighbor === null ? ws : focusGroup(ws, neighbor);
}

/** path の split の sizes を差し替える。 */
function withSizes(ws: Workspace, path: TreePath, sizes: number[]): Workspace {
	return { ...ws, tree: replaceAt(ws.tree, path, (node) => (node.type === 'split' ? { ...node, sizes } : node)) };
}

/**
 * 契約11 の 4: path の split の index 番目の境目(子 index と index + 1 の間)を deltaPx 動かす。nodePx = その split のその向きの
 * 長さ(px)。両隣が最小(240 / 160 px)を割らないように止める(両方は守れないほど狭ければ変えない)。nodePx <= 0・split でない・
 * index が端の外 → 同じ参照。
 */
export function resizeSplit(ws: Workspace, path: TreePath, index: number, deltaPx: number, nodePx: number): Workspace {
	const node = nodeAt(ws.tree, path);
	if (!node || node.type !== 'split' || !(nodePx > 0)) return ws;
	if (!Number.isInteger(index) || index < 0 || index >= node.children.length - 1) return ws;
	const min = minOf(node.direction);
	const total = node.sizes.reduce((s, v) => s + v, 0) || 1;
	const a = (node.sizes[index] / total) * nodePx;
	const b = (node.sizes[index + 1] / total) * nodePx;
	const pair = a + b;
	if (pair < 2 * min) return ws;
	const nextA = Math.min(Math.max(a + deltaPx, min), pair - min);
	if (Math.abs(nextA - a) < 1e-9) return ws;
	const sizes = [...node.sizes];
	sizes[index] = (nextA / nodePx) * total;
	sizes[index + 1] = ((pair - nextA) / nodePx) * total;
	return withSizes(ws, path, sizes);
}

/** 契約11 の 4: 境目のダブルクリック=両隣を (a + b) / 2 ずつ。split でない・端の外 → 同じ参照。 */
export function equalizeAround(ws: Workspace, path: TreePath, index: number): Workspace {
	const node = nodeAt(ws.tree, path);
	if (!node || node.type !== 'split') return ws;
	if (!Number.isInteger(index) || index < 0 || index >= node.children.length - 1) return ws;
	const half = (node.sizes[index] + node.sizes[index + 1]) / 2;
	if (node.sizes[index] === half && node.sizes[index + 1] === half) return ws;
	const sizes = [...node.sizes];
	sizes[index] = half;
	sizes[index + 1] = half;
	return withSizes(ws, path, sizes);
}

/** タブをグループの並びから外す(表だったら右隣・無ければ左隣を表に)。空になれば tabs は []。 */
export function detachTab(group: Group, tabId: TabId): Group {
	const at = group.tabs.indexOf(tabId);
	const tabs = group.tabs.filter((id) => id !== tabId);
	if (group.active !== tabId) return { ...group, tabs };
	return { ...group, tabs, active: tabs[at] ?? tabs[at - 1] ?? group.active };
}

/**
 * 契約11 の 5 Move to Group N: タブ(id と中身はそのまま=(x))を宛先の末尾に足して表にし、宛先へフォーカス。元のグループが空に
 * なったら closeGroup。宛先に同じ URI のタブがあれば足さず(タブは消え)そのタブを表にする(v)。自分のグループ・知らない id → 同じ参照。
 */
export function moveTabToGroup(ws: Workspace, tabId: TabId, groupId: GroupId): Workspace {
	const source = Object.values(ws.groups).find((g) => g.tabs.includes(tabId));
	const dest = ws.groups[groupId];
	const tab = ws.tabs[tabId];
	if (!source || !dest || !tab || source.id === groupId) return ws;
	const sourceAfter = detachTab(source, tabId);
	const uri = tab.content.kind === 'document' ? tab.content.uri : null;
	const duplicateId =
		uri === null
			? undefined
			: dest.tabs.find((id) => {
					const content = ws.tabs[id]?.content;
					return content?.kind === 'document' && content.uri === uri;
				});
	let tabs = ws.tabs;
	let destAfter: Group;
	if (duplicateId !== undefined) {
		tabs = { ...ws.tabs };
		delete tabs[tabId];
		destAfter = { ...dest, active: duplicateId };
	} else {
		destAfter = { ...dest, tabs: [...dest.tabs, tabId], active: tabId };
	}
	const next: Workspace = {
		...ws,
		groups: { ...ws.groups, [source.id]: sourceAfter, [groupId]: destAfter },
		tabs,
		focused: groupId
	};
	return sourceAfter.tabs.length === 0 ? closeGroup(next, source.id) : next;
}

// --- 要件92 第4段: グループの最大化((af)) ---------------------------------------------

/** 最大化中のグループ(葉に無い id・欄が無い → null)。 */
export function maximizedGroup(ws: Workspace): GroupId | null {
	const id = ws.maximized;
	if (id === undefined || !ws.groups[id] || !leafOrder(ws.tree).includes(id)) return null;
	return id;
}

/** maximized の欄を外した Workspace(欄が無ければ同じ参照)。 */
function withoutMaximized(ws: Workspace): Workspace {
	if (!('maximized' in ws)) return ws;
	const rest = { ...ws };
	delete rest.maximized;
	return rest;
}

/**
 * (af) フォーカス中のグループを最大化 ⇄ 戻す。木・比率・タブは変えない(戻すと比率は元のまま)。グループが 1 つ → 同じ参照。
 */
export function toggleMaximize(ws: Workspace): Workspace {
	if (leafOrder(ws.tree).length <= 1) return ws;
	if (maximizedGroup(ws) !== null) return withoutMaximized(ws);
	return { ...ws, maximized: ws.focused };
}

/**
 * (af) 最大化を保つかを決め直す: 最大化中のグループがフォーカス中でなくなった・グループの並び(木の葉)が変わった・指す葉が
 * 無い → 解く。同じグループの中の操作(タブを変える・開く)では保つ。store が Workspace を差し替えるたびに呼ぶ。
 */
export function settleMaximize(before: Workspace, next: Workspace): Workspace {
	if (next.maximized === undefined) return next;
	const id = maximizedGroup(next);
	if (id === null || next.focused !== id) return withoutMaximized(next);
	if (before.tree !== next.tree) {
		const was = leafOrder(before.tree);
		const now = leafOrder(next.tree);
		if (was.length !== now.length || was.some((g, i) => g !== now[i])) return withoutMaximized(next);
	}
	return next;
}
