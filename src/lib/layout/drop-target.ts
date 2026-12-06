/**
 * ドラッグで「どこに落とすか」の純関数(要件92 第4段・契約4 の 3・契約11 の 3・5・起案時判断 (ah)(al)(am))。
 *
 * 部品(MainArea / Sidebar)は DOM の矩形を測ってここに渡し、返った先を印(表示)と適用(`drop.ts`)に使う。ここは矩形と
 * ポインタの位置だけを見る(Svelte・DOM・store を持たない)。
 *
 * グループの判定(groupDropTarget):
 * 1. 点が矩形の外 → null(右端・下端は含まない)
 * 2. タブのリストの上 → 差し込み(`tabs`。端の帯より先に見る)
 * 3. 4 辺への距離が帯(幅・高さの 1/3)より近い辺のうち「距離 ÷ 帯の幅」が最も小さい辺 → `edge`(同じなら左右が先)。無ければ `center`
 * 4. 選んだ辺に割れない(最小の大きさを割る=契約11 の 3)→ `center`
 */
import type { GroupId } from './tabs';
import type { Rect } from './group-tree';
import type { Side } from './panel-registry';

/** 端の帯の幅 = 矩形の幅(高さ)の 1/3(VS Code の editorDropTarget と同じ)。 */
export const EDGE_RATIO = 1 / 3;
/** (am) 押してからこれだけ動いたらドラッグが始まる(px)。 */
export const DRAG_THRESHOLD = 3;

export type EdgeSide = 'top' | 'bottom' | 'left' | 'right';
export interface Point {
	x: number;
	y: number;
}
/** グループ 1 つの当たりの矩形(rect = グループ全体・strip = タブのリスト・tabs = 各タブ(並びの順))。 */
export interface GroupHitArea {
	groupId: GroupId;
	rect: Rect;
	strip: Rect;
	tabs: Rect[];
}
export type GroupDropTarget =
	| { kind: 'edge'; groupId: GroupId; side: EdgeSide }
	| { kind: 'center'; groupId: GroupId }
	| { kind: 'tabs'; groupId: GroupId; index: number };

/** サイド領域 1 つの当たりの矩形(headers = 表示中のパネルの見出し(上から順))。 */
export interface PanelStackHitArea {
	side: Side;
	rect: Rect;
	headers: Rect[];
}
export type PanelDropTarget = { side: Side; index: number };

function contains(rect: Rect, point: Point): boolean {
	return point.x >= rect.x && point.x < rect.x + rect.width && point.y >= rect.y && point.y < rect.y + rect.height;
}

/** タブのリストの差し込みの位置 = 中心の x がポインタの x より手前のタブの数。 */
export function tabInsertIndex(tabs: readonly Rect[], x: number): number {
	return tabs.filter((tab) => tab.x + tab.width / 2 < x).length;
}

/** パネルの見出しの差し込みの位置 = 中心の y がポインタの y より手前の見出しの数。 */
export function panelInsertIndex(headers: readonly Rect[], y: number): number {
	return headers.filter((header) => header.y + header.height / 2 < y).length;
}

export function groupDropTarget(
	area: GroupHitArea,
	point: Point,
	canSplitSide: (side: EdgeSide) => boolean
): GroupDropTarget | null {
	const { rect, groupId } = area;
	if (!contains(rect, point)) return null;
	if (contains(area.strip, point)) return { kind: 'tabs', groupId, index: tabInsertIndex(area.tabs, point.x) };
	const bandX = rect.width * EDGE_RATIO;
	const bandY = rect.height * EDGE_RATIO;
	const distances: Array<[EdgeSide, number, number]> = [
		['left', point.x - rect.x, bandX],
		['right', rect.x + rect.width - point.x, bandX],
		['top', point.y - rect.y, bandY],
		['bottom', rect.y + rect.height - point.y, bandY]
	];
	let best: EdgeSide | null = null;
	let bestRatio = Infinity;
	for (const [side, distance, band] of distances) {
		if (!(band > 0) || distance >= band) continue;
		const ratio = distance / band;
		if (ratio < bestRatio) {
			best = side;
			bestRatio = ratio;
		}
	}
	if (best === null || !canSplitSide(best)) return { kind: 'center', groupId };
	return { kind: 'edge', groupId, side: best };
}

/** 点を含む最初のグループの先(どこにも無ければ null)。canSplitSide はそのグループの id で聞く。 */
export function dropTargetAt(
	areas: readonly GroupHitArea[],
	point: Point,
	canSplitSide: (groupId: GroupId, side: EdgeSide) => boolean
): GroupDropTarget | null {
	for (const area of areas) {
		if (!contains(area.rect, point)) continue;
		return groupDropTarget(area, point, (side) => canSplitSide(area.groupId, side));
	}
	return null;
}

/** 点を含む最初のサイド領域の、差し込みの位置(どこにも無ければ null)。 */
export function panelDropTarget(stacks: readonly PanelStackHitArea[], point: Point): PanelDropTarget | null {
	for (const stack of stacks) {
		if (!contains(stack.rect, point)) continue;
		return { side: stack.side, index: panelInsertIndex(stack.headers, point.y) };
	}
	return null;
}
