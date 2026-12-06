/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段・契約4 の 3・契約11 の 3・契約11 の 5【第4段】・起案時判断 (ah)(al))—
 * **落とす先の判定の純関数**(unit プロジェクト)。
 *
 * ドラッグで「どこに落とすか」は、グループの矩形(と見出しのリスト・各タブの矩形)とポインタの位置だけから決める純関数に置く
 * (docs/layout-architecture.md: 部品は描いて測って呼ぶだけ)。部品(MainArea / Sidebar)は DOM の矩形を測ってこれを呼び、
 * 返った先を表示(印)と適用(drop.ts の純関数)に渡す。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // src/lib/layout/drop-target.ts(新規・純関数だけ。Svelte / DOM / store を import しない)
 * export const EDGE_RATIO = 1 / 3;                 // 端の帯の幅 = 矩形の幅(高さ)の 1/3(VS Code の editorDropTarget と同じ)
 * export const DRAG_THRESHOLD = 3;                 // (am) ドラッグが始まる距離 px
 * export type EdgeSide = 'top' | 'bottom' | 'left' | 'right';
 * export interface Point { x: number; y: number }
 * export interface GroupHitArea { groupId: GroupId; rect: Rect; strip: Rect; tabs: Rect[] }   // Rect = group-tree の {x,y,width,height}
 * export type GroupDropTarget =
 *   | { kind: 'edge'; groupId: GroupId; side: EdgeSide }        // その側に割って入れる
 *   | { kind: 'center'; groupId: GroupId }                      // そのグループに入れる(末尾)
 *   | { kind: 'tabs'; groupId: GroupId; index: number };        // タブのリストの index の位置に差し込む(0..tabs.length)
 * export function tabInsertIndex(tabs: readonly Rect[], x: number): number;         // 中心の x がポインタの x より小さいタブの数
 * export function groupDropTarget(area: GroupHitArea, point: Point, canSplitSide: (side: EdgeSide) => boolean): GroupDropTarget | null;
 * export function dropTargetAt(areas: readonly GroupHitArea[], point: Point,
 *                              canSplitSide: (groupId: GroupId, side: EdgeSide) => boolean): GroupDropTarget | null;   // 点を含む最初の area
 * export interface PanelStackHitArea { side: Side; rect: Rect; headers: Rect[] }   // headers = 表示中のパネルの見出しの矩形(上から順)
 * export type PanelDropTarget = { side: Side; index: number };
 * export function panelInsertIndex(headers: readonly Rect[], y: number): number;     // 中心の y がポインタの y より小さい見出しの数
 * export function panelDropTarget(stacks: readonly PanelStackHitArea[], point: Point): PanelDropTarget | null;
 * ```
 *
 * 判定の規則(groupDropTarget):
 * 1. 点が `rect` の外(含む= x ∈ [x, x+width)・y ∈ [y, y+height))→ null
 * 2. 点が `strip`(タブのリストの矩形)の中 → `tabs`(index = tabInsertIndex)。端より先に見る(リストの上は差し込み)
 * 3. 4 辺への距離 dl/dr/dt/db を取り、横は `width * EDGE_RATIO`・縦は `height * EDGE_RATIO` より近い辺を候補にする。
 *    候補のうち「距離 ÷ その帯の幅」が最も小さい辺が `edge`(同じなら left / right を優先)。候補が無ければ `center`
 * 4. 選んだ辺が `canSplitSide(side)` で偽(最小の大きさ 240×160 を割る=契約11 の 3)→ `center`(端ではない)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 端の帯の幅は 1/3(VS Code と同じ)。1/4 だと狭い窓で端を狙いにくく、1/2 だと中央(入れる)が消える
 * - 割れない辺は「次に近い辺」に倒さず `center` にする(狙った辺でないところに割れるより、入れる方が予想しやすい)
 * - リストの上は常に差し込み(`tabs`)。端の帯はリストの下の面で判定する
 * - 見出しのリストの差し込みの index は「中心より手前か」で数える(タブ・パネルで同じ規則)
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/lib/layout/drop-target.ts` が無い → import で落ち、ファイル全体が赤
 */
import { describe, expect, it } from 'vitest';
import * as mod from './drop-target';
import { MIN_GROUP_HEIGHT, MIN_GROUP_WIDTH, type Rect } from './group-tree';

type Mod = {
	EDGE_RATIO: number;
	DRAG_THRESHOLD: number;
	tabInsertIndex: (tabs: readonly Rect[], x: number) => number;
	groupDropTarget: (
		area: { groupId: string; rect: Rect; strip: Rect; tabs: Rect[] },
		point: { x: number; y: number },
		canSplitSide: (side: 'top' | 'bottom' | 'left' | 'right') => boolean
	) => unknown;
	dropTargetAt: (
		areas: readonly { groupId: string; rect: Rect; strip: Rect; tabs: Rect[] }[],
		point: { x: number; y: number },
		canSplitSide: (groupId: string, side: 'top' | 'bottom' | 'left' | 'right') => boolean
	) => unknown;
	panelInsertIndex: (headers: readonly Rect[], y: number) => number;
	panelDropTarget: (stacks: readonly { side: 'left' | 'right'; rect: Rect; headers: Rect[] }[], point: { x: number; y: number }) => unknown;
};
const m = mod as unknown as Mod;

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });

/** 600×300 のグループ。リストは上 28px・タブは 100px 幅で 2 つ。 */
const AREA = {
	groupId: 'g1',
	rect: rect(0, 0, 600, 300),
	strip: rect(0, 0, 600, 28),
	tabs: [rect(0, 0, 100, 28), rect(100, 0, 100, 28)]
};
const yes = () => true;

describe('定数', () => {
	it('EDGE_RATIO = 1/3・DRAG_THRESHOLD = 3((am))', () => {
		expect(m.EDGE_RATIO).toBe(1 / 3);
		expect(m.DRAG_THRESHOLD).toBe(3);
	});
	it('最小の大きさの定数は第3段a のまま(240×160。契約11 の 3)', () => {
		expect(MIN_GROUP_WIDTH).toBe(240);
		expect(MIN_GROUP_HEIGHT).toBe(160);
	});
});

describe('tabInsertIndex: 中心より手前のタブの数', () => {
	const tabs = [rect(0, 0, 100, 28), rect(100, 0, 100, 28), rect(200, 0, 100, 28)];
	it('先頭より左 → 0・1 つ目と 2 つ目の間 → 1・末尾より右 → 3', () => {
		expect(m.tabInsertIndex(tabs, 10)).toBe(0);
		expect(m.tabInsertIndex(tabs, 49)).toBe(0);
		expect(m.tabInsertIndex(tabs, 51)).toBe(1);
		expect(m.tabInsertIndex(tabs, 150)).toBe(1);
		expect(m.tabInsertIndex(tabs, 151)).toBe(2);
		expect(m.tabInsertIndex(tabs, 290)).toBe(3);
	});
	it('タブが無ければ 0', () => {
		expect(m.tabInsertIndex([], 100)).toBe(0);
	});
});

describe('groupDropTarget: 中央・4 辺・リスト・外', () => {
	it('真ん中 → center', () => {
		expect(m.groupDropTarget(AREA, { x: 300, y: 150 }, yes)).toEqual({ kind: 'center', groupId: 'g1' });
	});
	it('左の帯(幅の 1/3 未満)→ edge left・右の帯 → edge right', () => {
		expect(m.groupDropTarget(AREA, { x: 50, y: 150 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'left' });
		expect(m.groupDropTarget(AREA, { x: 199, y: 150 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'left' });
		expect(m.groupDropTarget(AREA, { x: 550, y: 150 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'right' });
		expect(m.groupDropTarget(AREA, { x: 401, y: 150 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'right' });
	});
	it('上の帯(リストの下・高さの 1/3 未満)→ edge top・下の帯 → edge bottom', () => {
		expect(m.groupDropTarget(AREA, { x: 300, y: 40 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'top' });
		expect(m.groupDropTarget(AREA, { x: 300, y: 290 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'bottom' });
		expect(m.groupDropTarget(AREA, { x: 300, y: 201 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'bottom' });
	});
	it('帯の境(ちょうど 1/3)は帯ではない → center', () => {
		expect(m.groupDropTarget(AREA, { x: 200, y: 150 }, yes)).toEqual({ kind: 'center', groupId: 'g1' });
		expect(m.groupDropTarget(AREA, { x: 300, y: 200 }, yes)).toEqual({ kind: 'center', groupId: 'g1' });
	});
	it('角: 帯の幅で割った距離が小さい辺が勝つ(左寄り → left・上寄り → top)', () => {
		// dl=30/200=0.15 < dt=60/100=0.6 → left
		expect(m.groupDropTarget(AREA, { x: 30, y: 60 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'left' });
		// dl=150/200=0.75 > dt=35/100=0.35 → top
		expect(m.groupDropTarget(AREA, { x: 150, y: 35 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'top' });
		// dr=20/200=0.1 < db=40/100=0.4 → right
		expect(m.groupDropTarget(AREA, { x: 580, y: 260 }, yes)).toEqual({ kind: 'edge', groupId: 'g1', side: 'right' });
	});
	it('契約11 の 3: 選んだ辺に割れない(canSplitSide が偽)→ 端ではなく center。他の辺は影響しない', () => {
		const noLeft = (side: string) => side !== 'left';
		expect(m.groupDropTarget(AREA, { x: 50, y: 150 }, noLeft)).toEqual({ kind: 'center', groupId: 'g1' });
		expect(m.groupDropTarget(AREA, { x: 550, y: 150 }, noLeft)).toEqual({ kind: 'edge', groupId: 'g1', side: 'right' });
		expect(m.groupDropTarget(AREA, { x: 300, y: 150 }, () => false)).toEqual({ kind: 'center', groupId: 'g1' });
		expect(m.groupDropTarget(AREA, { x: 300, y: 290 }, () => false)).toEqual({ kind: 'center', groupId: 'g1' });
	});
	it('タブのリストの上 → tabs(index は tabInsertIndex)。端の帯より先に見る', () => {
		expect(m.groupDropTarget(AREA, { x: 10, y: 10 }, yes)).toEqual({ kind: 'tabs', groupId: 'g1', index: 0 });
		expect(m.groupDropTarget(AREA, { x: 150, y: 10 }, yes)).toEqual({ kind: 'tabs', groupId: 'g1', index: 1 });
		expect(m.groupDropTarget(AREA, { x: 590, y: 27 }, yes)).toEqual({ kind: 'tabs', groupId: 'g1', index: 2 });
	});
	it('タブが無いグループのリスト → index 0', () => {
		expect(m.groupDropTarget({ ...AREA, tabs: [] }, { x: 300, y: 10 }, yes)).toEqual({ kind: 'tabs', groupId: 'g1', index: 0 });
	});
	it('矩形の外 → null(右端・下端は含まない)', () => {
		expect(m.groupDropTarget(AREA, { x: -1, y: 10 }, yes)).toBeNull();
		expect(m.groupDropTarget(AREA, { x: 600, y: 10 }, yes)).toBeNull();
		expect(m.groupDropTarget(AREA, { x: 300, y: 300 }, yes)).toBeNull();
		expect(m.groupDropTarget(AREA, { x: 300, y: -5 }, yes)).toBeNull();
	});
	it('位置がずれた矩形でも同じ(x/y のオフセット)', () => {
		const shifted = {
			groupId: 'g2',
			rect: rect(600, 100, 600, 300),
			strip: rect(600, 100, 600, 28),
			tabs: [rect(600, 100, 100, 28)]
		};
		expect(m.groupDropTarget(shifted, { x: 900, y: 250 }, yes)).toEqual({ kind: 'center', groupId: 'g2' });
		expect(m.groupDropTarget(shifted, { x: 650, y: 250 }, yes)).toEqual({ kind: 'edge', groupId: 'g2', side: 'left' });
		expect(m.groupDropTarget(shifted, { x: 1150, y: 110 }, yes)).toEqual({ kind: 'tabs', groupId: 'g2', index: 1 });
		expect(m.groupDropTarget(shifted, { x: 300, y: 250 }, yes)).toBeNull();
	});
});

describe('dropTargetAt: 複数のグループから点を含むものを選ぶ', () => {
	const left = AREA;
	const right = { groupId: 'g2', rect: rect(600, 0, 600, 300), strip: rect(600, 0, 600, 28), tabs: [rect(600, 0, 100, 28)] };
	it('右のグループの真ん中 → g2 の center・左の帯 → g1 の edge・どこにも無い → null', () => {
		expect(m.dropTargetAt([left, right], { x: 900, y: 150 }, () => true)).toEqual({ kind: 'center', groupId: 'g2' });
		expect(m.dropTargetAt([left, right], { x: 50, y: 150 }, () => true)).toEqual({ kind: 'edge', groupId: 'g1', side: 'left' });
		expect(m.dropTargetAt([left, right], { x: 1300, y: 150 }, () => true)).toBeNull();
		expect(m.dropTargetAt([], { x: 10, y: 10 }, () => true)).toBeNull();
	});
	it('canSplitSide はそのグループの id で聞かれる', () => {
		const asked: Array<[string, string]> = [];
		const can = (groupId: string, side: string) => {
			asked.push([groupId, side]);
			return groupId !== 'g2';
		};
		expect(m.dropTargetAt([left, right], { x: 1150, y: 150 }, can)).toEqual({ kind: 'center', groupId: 'g2' });
		expect(asked).toContainEqual(['g2', 'right']);
		expect(m.dropTargetAt([left, right], { x: 550, y: 150 }, can)).toEqual({ kind: 'edge', groupId: 'g1', side: 'right' });
	});
});

describe('パネルの見出しのドラッグの先(契約4 の 3): 側と差し込みの位置', () => {
	const leftStack = { side: 'left' as const, rect: rect(0, 0, 250, 600), headers: [rect(0, 0, 250, 28), rect(0, 300, 250, 28)] };
	const rightStack = { side: 'right' as const, rect: rect(750, 0, 250, 600), headers: [] as Rect[] };
	it('panelInsertIndex: 中心より手前の見出しの数', () => {
		expect(m.panelInsertIndex(leftStack.headers, 5)).toBe(0);
		expect(m.panelInsertIndex(leftStack.headers, 100)).toBe(1);
		expect(m.panelInsertIndex(leftStack.headers, 313)).toBe(1);
		expect(m.panelInsertIndex(leftStack.headers, 500)).toBe(2);
		expect(m.panelInsertIndex([], 100)).toBe(0);
	});
	it('左のスタックの中 → { side: left, index }・空の右のスタック → { side: right, index: 0 }・外 → null', () => {
		expect(m.panelDropTarget([leftStack, rightStack], { x: 100, y: 5 })).toEqual({ side: 'left', index: 0 });
		expect(m.panelDropTarget([leftStack, rightStack], { x: 100, y: 200 })).toEqual({ side: 'left', index: 1 });
		expect(m.panelDropTarget([leftStack, rightStack], { x: 100, y: 590 })).toEqual({ side: 'left', index: 2 });
		expect(m.panelDropTarget([leftStack, rightStack], { x: 800, y: 300 })).toEqual({ side: 'right', index: 0 });
		expect(m.panelDropTarget([leftStack, rightStack], { x: 500, y: 300 })).toBeNull();
		expect(m.panelDropTarget([leftStack], { x: 800, y: 300 })).toBeNull();
	});
});
