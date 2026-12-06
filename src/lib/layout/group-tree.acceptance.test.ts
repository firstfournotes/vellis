/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— グループの木の純関数
 * (契約8 の 3・契約10 の 1・契約11 の 1〜6・契約12 の代案1=(v)・契約16 の 1=(l)・起案時判断 (y)(z)(x)・AC-92-6・8・9。unit プロジェクト)
 *
 * 第3段a=分割(グループの木・比率・フォーカスの移動)・グループ間の移動(右クリック)・タブの並べ替え。同じファイルは 1 つのグループだけ(v)。
 * 共有(契約12)と「表でないタブを描いたまま残す」は第3段b なので、ここには入れない。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- 新規 src/lib/layout/group-tree.ts(木の純関数。tabs.ts からは型だけを import する=循環させない)---
 * import type { GroupId, GroupTree, TabId, Workspace } from './tabs';
 * import type { TabContent } from './tab-content';
 * export type SplitDirection = 'right' | 'down';                         // Split Right / Split Down
 * export type NeighborDirection = 'left' | 'right' | 'above' | 'below';  // Focus Group Left / Right / Above / Below(menu.rs の FOCUS_GROUP_DIRECTIONS と同じ綴り)
 * export interface Size { width: number; height: number }                // px
 * export interface Rect { x: number; y: number; width: number; height: number }
 * export type TreePath = number[];                                        // split ノードへの道(根から子の番号を並べる。[] = 根)
 * export const MIN_GROUP_WIDTH = 240;                                     // 契約11 の 3((m) 確定)
 * export const MIN_GROUP_HEIGHT = 160;
 * export function leafOrder(tree: GroupTree): GroupId[];                 // 左上から数える順(深さ優先・子の順)。Command + 1〜9・Move to Group N の N
 * export function nodeAt(tree: GroupTree, path: TreePath): GroupTree | undefined;
 * export function normalizeTree(tree: GroupTree): GroupTree;             // 同じ向きの入れ子を平らに・子 1 つの split を外す・sizes の和を 1 に(非数・0 以下・長さ違いは等分)。葉はそのまま
 * export function groupRects(tree: GroupTree, area: Size): Record<GroupId, Rect>;   // 比率のまま配る((y): 最小は当てない。窓が狭ければ縮む)
 * export function canSplit(ws: Workspace, groupId: GroupId, direction: SplitDirection, area: Size | null): boolean;
 *   // 分割の後に等分したとき、その向きの長さが最小(240 / 160 px)を割らないか。area が null(大きさを知らない)→ true。知らないグループ → false
 * export function splitGroup(ws: Workspace, groupId: GroupId, direction: SplitDirection, content?: TabContent):
 *   { workspace: Workspace; groupId: GroupId; tabId: TabId };
 *   // 新しいグループ(`g${nextId}`)にタブ 1 つ(`t${nextId + 1}`・中身=content ?? { kind: 'empty' }=(l))を作り、groupId の右 / 下に入れてフォーカスする。
 *   // groupId が同じ向きの split の子なら兄弟として直後に足し、その split の子を全部等分する(契約11 の 3「右へ 3 回割ると 4 列でそれぞれ 25 %」)。
 *   // 違う向きの中・葉だけの木なら、葉を split{ children: [葉, 新], sizes: [0.5, 0.5] } に置き換える。nextId は 2 進む。canSplit は見ない(呼ぶ側が先に見る)
 * export function closeGroup(ws: Workspace, groupId: GroupId): Workspace;
 *   // そのグループとそのタブを木から外す(契約10 の 1)。空いた分は同じ split の兄弟に比率のまま配る。子が 1 つになった split はその子に置き換え、normalizeTree。
 *   // フォーカス中のグループを閉じたら leafOrder でその次(無ければ前)のグループへ。グループが 1 つだけ・知らない id → そのまま(同じ参照)
 * export function focusGroup(ws: Workspace, groupId: GroupId): Workspace;             // 知らない id・同じ → 同じ参照
 * export function focusGroupAt(ws: Workspace, n: number): Workspace;                  // 契約11 の 6 Command + N(1 から)。範囲外 → 同じ参照
 * export function neighborGroup(ws: Workspace, groupId: GroupId, direction: NeighborDirection): GroupId | null;
 *   // AC-92-9: 1 × 1 の矩形で、その向きに辺が接し(誤差 1e-6)、直交する向きの重なりが最も大きいグループ。同じ重なりなら leafOrder で先のもの。無ければ null
 * export function focusNeighbor(ws: Workspace, direction: NeighborDirection): Workspace;   // 隣が無ければ同じ参照
 * export function resizeSplit(ws: Workspace, path: TreePath, index: number, deltaPx: number, nodePx: number): Workspace;
 *   // 契約11 の 4: path の split の index 番目の境目(子 index と index + 1 の間)を deltaPx 動かす。nodePx = その split のその向きの長さ(px)。
 *   // 両隣が最小(240 / 160 px)を割らないように止める(両方は守れないほど狭ければ変えない)。nodePx <= 0・split でない・index が端の外 → 同じ参照
 * export function equalizeAround(ws: Workspace, path: TreePath, index: number): Workspace;   // 契約11 の 4: 境目のダブルクリック=両隣を (a + b) / 2 ずつ
 *
 * // --- src/lib/layout/tabs.ts(追記・変更)---
 * export type OpenHow = 'replace' | 'new-tab' | 'side';
 * export function groupOfTabId(ws: Workspace, tabId: TabId): GroupId | undefined;
 * export function findDocumentTabInWorkspace(ws: Workspace, uri: string): { groupId: GroupId; tab: Tab } | undefined;   // フォーカス中のグループを先に、次に leafOrder
 * export function openDocument(ws, uri, how, ctx, area?: Size | null): OpenResult;
 *   // 要件92 第3段b で改めた(2026-11-30 由谷承認・(ad)): (v)「別のグループにあればそこへフォーカス」は捨てる。フォーカス中のグループに同じ URI が
 *   //   あれば 'activated'、無ければ別のグループにあってもフォーカス中のグループに開く(共有のタブ)。詳しくは tabs.stage3b.acceptance.test.ts
 *   // 'side'(契約8 の 3): 右隣のグループ(neighborGroup 'right')に 'new-tab' の規則で開いてフォーカス。右隣が無ければ右へ割って(splitGroup の content=その文書)→ 'opened'。
 *   //   割れない(canSplit(…, area) が false)ときはフォーカス中のグループに 'new-tab' で開く
 * export function reorderTab(ws: Workspace, tabId: TabId, toIndex: number): Workspace;   // 契約7 の 5 のドラッグ: 同じグループの toIndex へ(端で止める)。表は変えない
 * export function moveTabToGroup(ws: Workspace, tabId: TabId, groupId: GroupId): Workspace;
 *   // 契約11 の 5 Move to Group N: タブ(id と中身はそのまま=(x) ターミナルのセッションの対応を保つ)を宛先の末尾に足して表にし、宛先へフォーカス。
 *   // 元のグループが空になったら closeGroup。宛先に同じ URI のタブがあれば足さず(タブは消え)そのタブを表にする(第3段b でも同じ=契約12 の 1)。自分のグループ・知らない id → 同じ参照
 * export type MoveTabDirection = 'right' | 'below';
 * export function planMoveTab(ws: Workspace, tabId: TabId, direction: MoveTabDirection, area: Size | null): { workspace: Workspace; groupId: GroupId } | null;
 *   // 契約11 の 5 Move to Right / Below Group。(z): その向きに隣があれば moveTabToGroup、無ければその向きに割って新しいグループにそのタブ(id のまま)だけを入れる。
 *   // 隣が無く、そのタブがグループの唯一のタブ(動かしても形が変わらない)・割れない(canSplit false)→ null(メニューは灰色)
 * closeTabs(ws, tabIds): あるグループのタブが全部閉じるとき、グループが 2 つ以上あればそのグループを closeGroup(契約10 の 1)。全部のグループが空になるなら
 *   フォーカス中のグループだけ残して新しい空のタブ 1 つ(木は葉 1 つ)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - 分割の比率は「その split の子を全部等分」(VS Code の splitSizing=distribute)。契約11 の 3 の例「右へ 3 回割ると 4 列でそれぞれ 25 %」はこれでしか成り立たない。
 *   代案=新しいグループが割ったグループの半分を取る(50 / 25 / 12.5 / 12.5 になる)
 * - closeGroup で空いた分は兄弟に比率のまま配る(等分に戻さない)。人が動かした比率を保つ。代案=等分
 * - フォーカス中のグループを閉じた後のフォーカスは leafOrder でその次(無ければ前)=閉じたタブの右隣(無ければ左隣)が表になる契約10 の 4 と同じ向き。代案=最後にフォーカスしたグループ
 * - 隣の判定は辺が接し、直交する向きの重なりが最大のもの。同じなら左上から数えて先のもの。代案=自分の中心に最も近いもの
 * - (z) で「隣が無く、そのタブがグループの唯一のタブ」は null(灰色)。割って移すと元のグループが閉じて形が戻るだけで、何も起きないのと同じ。
 * - Move to … で宛先に同じ URI があれば移すタブを消して既にあるタブを表にする(第3段b の (ad) の後も同じ=1 つのグループに同じ URI は 1 つ)。代案=移せない(灰色)
 * - 'side' で割れないときはフォーカス中のグループに新しいタブ(開けないよりよい)。代案=何もしない
 * - 契約16 の 1 の `onSplit`(document は 'same')は (l) で「分割した新しいグループは空のタブ」に確定したので、splitGroup は見ない(表の値は変えない。
 *   使うのは Move to Right / Below Group の「そのタブを入れる」= content を渡す口)
 * - `resizeSplit` は px で受ける(境目のドラッグは px で動き、最小も px)。比率は関数の中で nodePx から出す
 */
import { describe, expect, test } from 'vitest';
import {
	MIN_GROUP_HEIGHT,
	MIN_GROUP_WIDTH,
	canSplit,
	closeGroup,
	equalizeAround,
	focusGroup,
	focusGroupAt,
	focusNeighbor,
	groupRects,
	leafOrder,
	neighborGroup,
	nodeAt,
	normalizeTree,
	resizeSplit,
	splitGroup,
	type Size,
} from './group-tree';
import {
	WORKSPACE_VERSION,
	activeTab,
	closeTab,
	closeTabs,
	documentUris,
	emptyWorkspace,
	findDocumentTabInWorkspace,
	focusedGroup,
	groupOfTabId,
	moveTabToGroup,
	newTerminalTab,
	openDocument,
	planMoveTab,
	reorderTab,
	tabsOf,
	type GroupTree,
	type Workspace,
} from './tabs';
import type { ContentContext, TabContent } from './tab-content';

const clean: ContentContext = { isDirty: () => false };
const dirtyOnly = (...uris: string[]): ContentContext => ({ isDirty: (u) => uris.includes(u) });
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';
const D = 'file:///Users/a/notes/d.md';
const AREA: Size = { width: 1000, height: 600 };

/** 不変条件(設計記録 §3.2)+木の不変条件(契約11 の 3): 木の葉 = groups の集合・同じ向きの入れ子なし・sizes の和 1・子 1 つの split なし。 */
function assertInvariants(ws: Workspace): void {
	expect(ws.version).toBe(WORKSPACE_VERSION);
	expect(ws.groups[ws.focused], 'focused group exists').toBeDefined();
	const seen = new Map<string, number>();
	for (const group of Object.values(ws.groups)) {
		expect(group.tabs.length, `group ${group.id} is never empty`).toBeGreaterThan(0);
		expect(group.tabs, `active of ${group.id} is one of its tabs`).toContain(group.active);
		const uris = new Set<string>();
		for (const id of group.tabs) {
			expect(ws.tabs[id], `tab ${id} referenced by ${group.id} exists`).toBeDefined();
			seen.set(id, (seen.get(id) ?? 0) + 1);
			const content = ws.tabs[id].content;
			if (content.kind === 'document') {
				expect(uris.has(content.uri), `${content.uri} appears twice in ${group.id}`).toBe(false);
				uris.add(content.uri);
			}
		}
	}
	for (const id of Object.keys(ws.tabs)) expect(seen.get(id), `tab ${id} is referenced exactly once`).toBe(1);
	const leaves = leafOrder(ws.tree);
	expect([...leaves].sort()).toEqual(Object.keys(ws.groups).sort());
	expect(new Set(leaves).size).toBe(leaves.length);
	const walk = (node: GroupTree, parent: 'row' | 'column' | null) => {
		if (node.type === 'group') return;
		expect(node.children.length, 'a split has 2+ children').toBeGreaterThanOrEqual(2);
		expect(node.sizes).toHaveLength(node.children.length);
		expect(node.sizes.reduce((s, v) => s + v, 0)).toBeCloseTo(1, 9);
		for (const s of node.sizes) expect(s).toBeGreaterThan(0);
		expect(node.direction, 'no nested split of the same direction').not.toBe(parent);
		for (const child of node.children) walk(child, node.direction);
	};
	walk(ws.tree, null);
	const ids = [...Object.keys(ws.tabs), ...Object.keys(ws.groups)];
	expect(new Set(ids).size, 'tab and group ids are distinct').toBe(ids.length);
}

const frozen = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const sizesAt = (ws: Workspace, path: number[] = []): number[] => {
	const node = nodeAt(ws.tree, path);
	expect(node?.type).toBe('split');
	return node?.type === 'split' ? node.sizes : [];
};
const uriOfActive = (ws: Workspace, groupId: string): string | null => {
	const content = ws.tabs[ws.groups[groupId].active].content;
	return content.kind === 'document' ? content.uri : null;
};

/** A を開いた(グループ 1 つ)。 */
function oneDoc(): Workspace {
	return openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
}

/** A | (B 右)。右のグループに B を開き、右がフォーカス。 */
function twoColumns(): { ws: Workspace; left: string; right: string } {
	const ws0 = oneDoc();
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId };
}

/** A | (B 右 → 下に C)。木: row [g_left, column [g_right, g_bottom]]。フォーカス=g_bottom。 */
function threeGroups(): { ws: Workspace; left: string; right: string; bottom: string } {
	const { ws: ws0, left, right } = twoColumns();
	const split = splitGroup(ws0, right, 'down');
	const ws = openDocument(split.workspace, C, 'replace', clean).workspace;
	return { ws, left, right, bottom: split.groupId };
}

// ---------------------------------------------------------------------------
// 契約11 の 1・2・3・契約16 の 1(l)・AC-92-8 — 割る
// ---------------------------------------------------------------------------

describe('契約11 の 2((l) 確定): splitGroup は新しいグループに空のタブを 1 つ作り、新しいグループをフォーカスする', () => {
	test('右へ割る: 木は row [元, 新] で 0.5 ずつ。新しいグループは空のタブ 1 つ・フォーカス。元のタブはそのまま', () => {
		const ws = oneDoc();
		const before = frozen(ws);
		const a = activeTab(ws).id;
		const { workspace, groupId, tabId } = splitGroup(ws, ws.focused, 'right');
		assertInvariants(workspace);
		expect(workspace.tree).toEqual({
			type: 'split',
			direction: 'row',
			children: [{ type: 'group', group: ws.focused }, { type: 'group', group: groupId }],
			sizes: [0.5, 0.5],
		});
		expect(workspace.focused).toBe(groupId);
		expect(workspace.groups[groupId]).toEqual({ id: groupId, tabs: [tabId], active: tabId });
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'empty' });
		expect(workspace.groups[ws.focused]).toEqual(ws.groups[ws.focused]);
		expect(workspace.tabs[a].content).toEqual({ kind: 'document', uri: A });
		expect(activeTab(workspace).content.kind).toBe('empty');
		expect(ws).toEqual(before);
	});

	test('下へ割る: 木は column [元, 新]', () => {
		const ws = oneDoc();
		const { workspace, groupId } = splitGroup(ws, ws.focused, 'down');
		assertInvariants(workspace);
		expect(workspace.tree).toEqual({
			type: 'split',
			direction: 'column',
			children: [{ type: 'group', group: ws.focused }, { type: 'group', group: groupId }],
			sizes: [0.5, 0.5],
		});
		expect(workspace.focused).toBe(groupId);
	});

	test('id はタブ・グループで 1 つの通し番号(g{nextId}・t{nextId+1})で、nextId は 2 進む', () => {
		const ws = oneDoc();
		const { workspace, groupId, tabId } = splitGroup(ws, ws.focused, 'right');
		expect(groupId).toBe(`g${ws.nextId}`);
		expect(tabId).toBe(`t${ws.nextId + 1}`);
		expect(workspace.nextId).toBe(ws.nextId + 2);
	});

	test('content を渡せば新しいグループのタブはその中身(Move to Right Group が使う口)。既定は空', () => {
		const ws = oneDoc();
		const content: TabContent = { kind: 'document', uri: B };
		const { workspace, tabId } = splitGroup(ws, ws.focused, 'right', content);
		expect(workspace.tabs[tabId].content).toEqual(content);
	});

	test('知らないグループ → 同じ参照のまま(groupId / tabId は元のフォーカスと表)', () => {
		const ws = oneDoc();
		const result = splitGroup(ws, 'nope', 'right');
		expect(result.workspace).toBe(ws);
	});
});

describe('契約11 の 3((m) 確定): 同じ向きの分割は平らに並べ、等分する。違う向きは入れ子', () => {
	test('右へ 3 回割ると 4 列で、それぞれ 25 %(深さは 1 のまま)', () => {
		let ws = oneDoc();
		const g1 = ws.focused;
		const made: string[] = [g1];
		for (let i = 0; i < 3; i++) {
			const r = splitGroup(ws, ws.focused, 'right');
			ws = r.workspace;
			made.push(r.groupId);
		}
		assertInvariants(ws);
		expect(ws.tree.type).toBe('split');
		if (ws.tree.type !== 'split') return;
		expect(ws.tree.direction).toBe('row');
		expect(ws.tree.children.map((c) => (c.type === 'group' ? c.group : 'split'))).toEqual(made);
		expect(ws.tree.sizes).toEqual([0.25, 0.25, 0.25, 0.25]);
		expect(leafOrder(ws.tree)).toEqual(made);
	});

	test('真ん中のグループを右へ割ると、その直後に入る(末尾ではない)', () => {
		let ws = oneDoc();
		const g1 = ws.focused;
		const r2 = splitGroup(ws, g1, 'right');
		ws = r2.workspace;
		const r3 = splitGroup(ws, g1, 'right');
		ws = r3.workspace;
		expect(leafOrder(ws.tree)).toEqual([g1, r3.groupId, r2.groupId]);
		expect(sizesAt(ws).map((s) => +s.toFixed(6))).toEqual([1 / 3, 1 / 3, 1 / 3].map((s) => +s.toFixed(6)));
	});

	test('右へ割ったグループを下へ割ると入れ子(row の子に column)。比率は外側を変えない', () => {
		const { ws, left, right } = twoColumns();
		const r = resizeSplit(ws, [], 0, 100, 1000); // 0.6 / 0.4 にしておく
		const split = splitGroup(r, right, 'down');
		assertInvariants(split.workspace);
		expect(split.workspace.tree).toEqual({
			type: 'split',
			direction: 'row',
			children: [
				{ type: 'group', group: left },
				{ type: 'split', direction: 'column', children: [{ type: 'group', group: right }, { type: 'group', group: split.groupId }], sizes: [0.5, 0.5] },
			],
			sizes: [0.6, 0.4],
		});
	});

	test('入れ子の中で同じ向きに割ると、その入れ子の中で平らに等分(外の row には足さない)', () => {
		const { ws, right, bottom } = threeGroups();
		const r = splitGroup(ws, bottom, 'down');
		assertInvariants(r.workspace);
		const column = nodeAt(r.workspace.tree, [1]);
		expect(column?.type).toBe('split');
		if (column?.type !== 'split') return;
		expect(column.direction).toBe('column');
		expect(column.children.map((c) => (c.type === 'group' ? c.group : 'split'))).toEqual([right, bottom, r.groupId]);
		expect(column.sizes.map((s) => +s.toFixed(6))).toEqual([1 / 3, 1 / 3, 1 / 3].map((s) => +s.toFixed(6)));
		expect(sizesAt(r.workspace)).toEqual([0.5, 0.5]);
	});

	test('入れ子の下のグループを右へ割ると、その葉が row に置き換わる(深さ 3)', () => {
		const { ws, bottom } = threeGroups();
		const r = splitGroup(ws, bottom, 'right');
		assertInvariants(r.workspace);
		const node = nodeAt(r.workspace.tree, [1, 1]);
		expect(node).toEqual({ type: 'split', direction: 'row', children: [{ type: 'group', group: bottom }, { type: 'group', group: r.groupId }], sizes: [0.5, 0.5] });
	});
});

describe('契約11 の 3・AC-92-8: 最小の大きさ(240 × 160 px)を割る分割は断る(canSplit)', () => {
	test('定数は 240 / 160', () => {
		expect(MIN_GROUP_WIDTH).toBe(240);
		expect(MIN_GROUP_HEIGHT).toBe(160);
	});

	test('1000 × 600 の窓: 右へは 4 列(250 px)まで。5 列目(200 px)は断る', () => {
		let ws = oneDoc();
		for (let i = 0; i < 3; i++) {
			expect(canSplit(ws, ws.focused, 'right', AREA), `split #${i + 1}`).toBe(true);
			ws = splitGroup(ws, ws.focused, 'right').workspace;
		}
		expect(leafOrder(ws.tree)).toHaveLength(4);
		expect(canSplit(ws, ws.focused, 'right', AREA)).toBe(false);
		// 真ん中のグループを割っても同じ行に入るので同じ判定
		expect(canSplit(ws, leafOrder(ws.tree)[1], 'right', AREA)).toBe(false);
	});

	test('1000 × 600 の窓: 下へは 3 行(200 px)まで。4 行目(150 px)は断る', () => {
		let ws = oneDoc();
		for (let i = 0; i < 2; i++) {
			expect(canSplit(ws, ws.focused, 'down', AREA)).toBe(true);
			ws = splitGroup(ws, ws.focused, 'down').workspace;
		}
		expect(canSplit(ws, ws.focused, 'down', AREA)).toBe(false);
	});

	test('入れ子: 右の列(500 px)の中の下のグループは右へ 1 回(250 px)まで、2 回目(166 px)は断る。下は 300 → 200 → 150 で 3 行目を断る', () => {
		const { ws, right, bottom } = threeGroups();
		expect(canSplit(ws, bottom, 'right', AREA)).toBe(true); // 500 / 2 = 250
		const r = splitGroup(ws, bottom, 'right');
		expect(canSplit(r.workspace, r.groupId, 'right', AREA)).toBe(false); // 500 / 3 = 166
		// 同じ row に入るので、兄弟(bottom)を割っても同じ判定
		expect(canSplit(r.workspace, bottom, 'right', AREA)).toBe(false);
		// 下: twoColumns の右(600 px)を 2 行(300)→ 3 行(200)→ 4 行(150)で断る
		const { ws: two, right: col } = twoColumns();
		expect(canSplit(two, col, 'down', AREA)).toBe(true);
		const d1 = splitGroup(two, col, 'down');
		expect(canSplit(d1.workspace, d1.groupId, 'down', AREA)).toBe(true);
		const d2 = splitGroup(d1.workspace, d1.groupId, 'down');
		expect(canSplit(d2.workspace, d2.groupId, 'down', AREA)).toBe(false);
		void right;
	});

	test('比率で狭くなった列の中のグループは、その比率で判定する(0.3 の列=300 px の中を右へ割ると 150 px で断る)', () => {
		const { ws, left, bottom } = threeGroups();
		const r = resizeSplit(ws, [], 0, 200, 1000); // 0.7 / 0.3 → 右の列は 300 px
		expect(canSplit(r, bottom, 'right', AREA)).toBe(false); // 300 / 2 = 150
		expect(canSplit(r, bottom, 'down', AREA)).toBe(true); // 右の列 600 px を 3 行 = 200
		// 外の row で割るなら row の全部を等分するので、左(700 px)を右へ割っても 1000 / 3 = 333 で通る
		expect(canSplit(r, left, 'right', AREA)).toBe(true);
	});

	test('大きさを知らない(null)→ 断らない。知らないグループ → false', () => {
		const ws = oneDoc();
		expect(canSplit(ws, ws.focused, 'right', null)).toBe(true);
		expect(canSplit(ws, ws.focused, 'down', null)).toBe(true);
		expect(canSplit(ws, 'nope', 'right', AREA)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 4・(y) — 比率・矩形・境目のドラッグ・等分
// ---------------------------------------------------------------------------

describe('groupRects: 木と比率から各グループの矩形。(y) 最小は当てず、比率のまま縮める', () => {
	test('グループ 1 つは領域全部', () => {
		const ws = oneDoc();
		expect(groupRects(ws.tree, AREA)).toEqual({ [ws.focused]: { x: 0, y: 0, width: 1000, height: 600 } });
	});

	test('row [0.6, 0.4] の中の column [0.5, 0.5]', () => {
		const { ws, left, right, bottom } = threeGroups();
		const r = resizeSplit(ws, [], 0, 100, 1000);
		const rects = groupRects(r.tree, AREA);
		expect(rects[left]).toEqual({ x: 0, y: 0, width: 600, height: 600 });
		expect(rects[right]).toEqual({ x: 600, y: 0, width: 400, height: 300 });
		expect(rects[bottom]).toEqual({ x: 600, y: 300, width: 400, height: 300 });
	});

	test('(y) 確定: 窓が最小の合計より狭くても比率のまま(300 × 200 の窓で 2 列 → 150 px ずつ)', () => {
		const { ws, left, right } = twoColumns();
		const rects = groupRects(ws.tree, { width: 300, height: 200 });
		expect(rects[left]).toEqual({ x: 0, y: 0, width: 150, height: 200 });
		expect(rects[right]).toEqual({ x: 150, y: 0, width: 150, height: 200 });
	});

	test('sizes の和が 1 でなくても割合で配る(保存値の揺れに強い)', () => {
		const tree: GroupTree = { type: 'split', direction: 'row', children: [{ type: 'group', group: 'g1' }, { type: 'group', group: 'g2' }], sizes: [3, 1] };
		const rects = groupRects(tree, AREA);
		expect(rects.g1).toEqual({ x: 0, y: 0, width: 750, height: 600 });
		expect(rects.g2).toEqual({ x: 750, y: 0, width: 250, height: 600 });
	});
});

describe('契約11 の 4: resizeSplit は境目を px で動かし、両隣の最小(240 / 160 px)で止める。窓の大きさが変わっても比率で保つ', () => {
	test('row [0.5, 0.5]・1000 px で +100 → [0.6, 0.4]。入力は変えない', () => {
		const { ws } = twoColumns();
		const before = frozen(ws);
		const r = resizeSplit(ws, [], 0, 100, 1000);
		assertInvariants(r);
		expect(sizesAt(r).map((s) => +s.toFixed(9))).toEqual([0.6, 0.4]);
		expect(ws).toEqual(before);
		// 窓が 500 px になっても比率 0.4 のまま(右=フォーカス中のグループは 200 px)
		expect(groupRects(r.tree, { width: 500, height: 300 })[r.focused].width).toBeCloseTo(200, 6);
	});

	test('右隣が 240 px を割る動きは 240 px で止める(+400 → 右は 0.24)', () => {
		const { ws } = twoColumns();
		const r = resizeSplit(ws, [], 0, 400, 1000);
		expect(sizesAt(r)[1]).toBeCloseTo(0.24, 9);
		expect(sizesAt(r)[0]).toBeCloseTo(0.76, 9);
	});

	test('左隣が 240 px を割る動きも止める(-1000 → 左は 0.24)', () => {
		const { ws } = twoColumns();
		const r = resizeSplit(ws, [], 0, -1000, 1000);
		expect(sizesAt(r)[0]).toBeCloseTo(0.24, 9);
		expect(sizesAt(r)[1]).toBeCloseTo(0.76, 9);
	});

	test('column は 160 px で止める(600 px・+200 → 下は 160 / 600)', () => {
		const { ws } = threeGroups();
		const r = resizeSplit(ws, [1], 0, 200, 600);
		expect(sizesAt(r, [1])[1]).toBeCloseTo(160 / 600, 9);
		expect(sizesAt(r, [1])[0]).toBeCloseTo(1 - 160 / 600, 9);
		expect(sizesAt(r)).toEqual([0.5, 0.5]);
	});

	test('両隣とも最小を守れないほど狭い(400 px の row)・nodePx 0・split でない・端の外の index → 同じ参照', () => {
		const { ws } = twoColumns();
		expect(resizeSplit(ws, [], 0, 50, 400)).toBe(ws);
		expect(resizeSplit(ws, [], 0, 50, 0)).toBe(ws);
		expect(resizeSplit(ws, [0], 0, 50, 1000)).toBe(ws);
		expect(resizeSplit(ws, [], 1, 50, 1000)).toBe(ws);
		expect(resizeSplit(ws, [], -1, 50, 1000)).toBe(ws);
		const one = oneDoc();
		expect(resizeSplit(one, [], 0, 50, 1000)).toBe(one);
	});

	test('3 列の真ん中の境目だけが動き、他の子は変わらない', () => {
		let ws = oneDoc();
		ws = splitGroup(ws, ws.focused, 'right').workspace;
		ws = splitGroup(ws, ws.focused, 'right').workspace;
		const r = resizeSplit(ws, [], 1, 100, 1200);
		const sizes = sizesAt(r);
		expect(sizes[0]).toBeCloseTo(1 / 3, 9);
		expect(sizes[1]).toBeCloseTo(1 / 3 + 100 / 1200, 9);
		expect(sizes[2]).toBeCloseTo(1 / 3 - 100 / 1200, 9);
	});
});

describe('契約11 の 4: equalizeAround は境目の両隣を等分にする(他は変えない)', () => {
	test('[0.6, 0.4] → [0.5, 0.5]', () => {
		const { ws } = twoColumns();
		const r = resizeSplit(ws, [], 0, 100, 1000);
		const e = equalizeAround(r, [], 0);
		assertInvariants(e);
		expect(sizesAt(e).map((s) => +s.toFixed(9))).toEqual([0.5, 0.5]);
	});

	test('3 列 [0.5, 0.3, 0.2] の右の境目 → [0.5, 0.25, 0.25]', () => {
		let ws = oneDoc();
		ws = splitGroup(ws, ws.focused, 'right').workspace;
		ws = splitGroup(ws, ws.focused, 'right').workspace;
		const tree = ws.tree;
		expect(tree.type).toBe('split');
		if (tree.type !== 'split') return;
		const skewed: Workspace = { ...ws, tree: { ...tree, sizes: [0.5, 0.3, 0.2] } };
		const e = equalizeAround(skewed, [], 1);
		expect(sizesAt(e).map((s) => +s.toFixed(9))).toEqual([0.5, 0.25, 0.25]);
	});

	test('入れ子の column の境目', () => {
		const { ws } = threeGroups();
		const r = resizeSplit(ws, [1], 0, 100, 600);
		const e = equalizeAround(r, [1], 0);
		expect(sizesAt(e, [1]).map((s) => +s.toFixed(9))).toEqual([0.5, 0.5]);
	});

	test('split でない・端の外 → 同じ参照', () => {
		const { ws } = twoColumns();
		expect(equalizeAround(ws, [0], 0)).toBe(ws);
		expect(equalizeAround(ws, [], 1)).toBe(ws);
	});
});

describe('normalizeTree: 同じ向きの入れ子を平らに・子 1 つの split を外す・sizes の和を 1 に', () => {
	test('row の中の row は平らに(比率は外側の分で縮める)', () => {
		const tree: GroupTree = {
			type: 'split',
			direction: 'row',
			children: [
				{ type: 'group', group: 'g1' },
				{ type: 'split', direction: 'row', children: [{ type: 'group', group: 'g2' }, { type: 'group', group: 'g3' }], sizes: [0.5, 0.5] },
			],
			sizes: [0.5, 0.5],
		};
		expect(normalizeTree(tree)).toEqual({
			type: 'split',
			direction: 'row',
			children: [{ type: 'group', group: 'g1' }, { type: 'group', group: 'g2' }, { type: 'group', group: 'g3' }],
			sizes: [0.5, 0.25, 0.25],
		});
	});

	test('子 1 つの split はその子に置き換わる(再帰)', () => {
		const tree: GroupTree = {
			type: 'split',
			direction: 'row',
			children: [{ type: 'split', direction: 'column', children: [{ type: 'group', group: 'g1' }], sizes: [1] }],
			sizes: [1],
		};
		expect(normalizeTree(tree)).toEqual({ type: 'group', group: 'g1' });
	});

	test('sizes の和を 1 に。非数・0 以下・長さ違いは等分', () => {
		const two: GroupTree[] = [{ type: 'group', group: 'g1' }, { type: 'group', group: 'g2' }];
		const sum = normalizeTree({ type: 'split', direction: 'row', children: two, sizes: [3, 1] });
		expect(sum.type === 'split' ? sum.sizes : []).toEqual([0.75, 0.25]);
		const nan = normalizeTree({ type: 'split', direction: 'row', children: two, sizes: [Number.NaN, 1] });
		expect(nan.type === 'split' ? nan.sizes : []).toEqual([0.5, 0.5]);
		const zero = normalizeTree({ type: 'split', direction: 'row', children: two, sizes: [0, 1] });
		expect(zero.type === 'split' ? zero.sizes : []).toEqual([0.5, 0.5]);
		const short = normalizeTree({ type: 'split', direction: 'row', children: two, sizes: [1] });
		expect(short.type === 'split' ? short.sizes : []).toEqual([0.5, 0.5]);
	});

	test('葉と、正しい木はそのまま(同じ形)', () => {
		const leaf: GroupTree = { type: 'group', group: 'g1' };
		expect(normalizeTree(leaf)).toEqual(leaf);
		const { ws } = threeGroups();
		expect(normalizeTree(ws.tree)).toEqual(ws.tree);
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 6・契約15・AC-92-9 — フォーカスと隣
// ---------------------------------------------------------------------------

describe('契約11 の 6: フォーカスの移動(focusGroup / focusGroupAt=Command + N)', () => {
	test('focusGroup は focused だけを変える。知らない id・同じグループは同じ参照', () => {
		const { ws, left, right } = twoColumns();
		expect(ws.focused).toBe(right);
		const f = focusGroup(ws, left);
		assertInvariants(f);
		expect(f.focused).toBe(left);
		expect(f.groups).toBe(ws.groups);
		expect(f.tree).toBe(ws.tree);
		expect(activeTab(f).content).toEqual({ kind: 'document', uri: A });
		expect(focusGroup(ws, right)).toBe(ws);
		expect(focusGroup(ws, 'nope')).toBe(ws);
	});

	test('leafOrder は左上から数える順(row [g_left, column [g_right, g_bottom]] → left, right, bottom)', () => {
		const { ws, left, right, bottom } = threeGroups();
		expect(leafOrder(ws.tree)).toEqual([left, right, bottom]);
	});

	test('focusGroupAt(n) は leafOrder の n 番目(1 から)。0・範囲外・小数は同じ参照', () => {
		const { ws, left, right, bottom } = threeGroups();
		expect(focusGroupAt(ws, 1).focused).toBe(left);
		expect(focusGroupAt(ws, 2).focused).toBe(right);
		expect(focusGroupAt(ws, 3).focused).toBe(bottom);
		expect(focusGroupAt(ws, 3)).toBe(ws);
		expect(focusGroupAt(ws, 4)).toBe(ws);
		expect(focusGroupAt(ws, 0)).toBe(ws);
		expect(focusGroupAt(ws, 9)).toBe(ws);
		expect(focusGroupAt(ws, 1.5)).toBe(ws);
	});

	test('nodeAt: [] は根・[1] は右の column・[1, 0] は右上の葉・無い道は undefined', () => {
		const { ws, right } = threeGroups();
		expect(nodeAt(ws.tree, [])).toBe(ws.tree);
		expect(nodeAt(ws.tree, [1])?.type).toBe('split');
		expect(nodeAt(ws.tree, [1, 0])).toEqual({ type: 'group', group: right });
		expect(nodeAt(ws.tree, [2])).toBeUndefined();
		expect(nodeAt(ws.tree, [0, 0])).toBeUndefined();
	});
});

describe('AC-92-9・契約11 の 6: neighborGroup は木と比率から 4 方向の隣を返す', () => {
	test('2 列: 左の右隣は右・右の左隣は左。上下は無い', () => {
		const { ws, left, right } = twoColumns();
		expect(neighborGroup(ws, left, 'right')).toBe(right);
		expect(neighborGroup(ws, right, 'left')).toBe(left);
		expect(neighborGroup(ws, left, 'left')).toBeNull();
		expect(neighborGroup(ws, right, 'right')).toBeNull();
		expect(neighborGroup(ws, left, 'above')).toBeNull();
		expect(neighborGroup(ws, left, 'below')).toBeNull();
	});

	test('row [left, column [right, bottom]]: right の下は bottom・bottom の上は right・bottom の左は left', () => {
		const { ws, left, right, bottom } = threeGroups();
		expect(neighborGroup(ws, right, 'below')).toBe(bottom);
		expect(neighborGroup(ws, bottom, 'above')).toBe(right);
		expect(neighborGroup(ws, bottom, 'left')).toBe(left);
		expect(neighborGroup(ws, right, 'left')).toBe(left);
		expect(neighborGroup(ws, bottom, 'below')).toBeNull();
		expect(neighborGroup(ws, right, 'above')).toBeNull();
	});

	test('重なりが大きい方を選ぶ(left の右隣: 右の列が [0.25, 0.75] なら bottom)。同じ重なりなら左上から数えて先のもの(right)', () => {
		const { ws, left, right, bottom } = threeGroups();
		expect(neighborGroup(ws, left, 'right')).toBe(right);
		const skewed = resizeSplit(ws, [1], 0, -130, 600); // 上 0.283(170 px ≥ 160)/ 下 0.717
		expect(sizesAt(skewed, [1])[0]).toBeCloseTo(0.5 - 130 / 600, 9);
		expect(neighborGroup(skewed, left, 'right')).toBe(bottom);
	});

	test('知らないグループ → null。focusNeighbor は隣へフォーカス(無ければ同じ参照)', () => {
		const { ws, left, right, bottom } = threeGroups();
		expect(neighborGroup(ws, 'nope', 'left')).toBeNull();
		expect(ws.focused).toBe(bottom);
		const up = focusNeighbor(ws, 'above');
		expect(up.focused).toBe(right);
		const leftOf = focusNeighbor(up, 'left');
		expect(leftOf.focused).toBe(left);
		expect(focusNeighbor(leftOf, 'left')).toBe(leftOf);
		expect(focusNeighbor(ws, 'below')).toBe(ws);
		assertInvariants(leftOf);
	});
});

// ---------------------------------------------------------------------------
// 契約10 の 1 — グループを閉じる
// ---------------------------------------------------------------------------

describe('契約10 の 1: グループの最後のタブを閉じると、そのグループも閉じる(グループが 1 つしか無ければ空のタブを残す)', () => {
	test('2 列の右(タブ 1 つ・フォーカス)を閉じる → 木は葉 1 つ・フォーカスは左・タブは消える', () => {
		const { ws, left, right } = twoColumns();
		const b = activeTab(ws).id;
		const closed = closeTab(ws, b);
		assertInvariants(closed);
		expect(closed.tree).toEqual({ type: 'group', group: left });
		expect(closed.groups[right]).toBeUndefined();
		expect(closed.tabs[b]).toBeUndefined();
		expect(closed.focused).toBe(left);
		expect(Object.keys(closed.tabs)).toHaveLength(1);
		expect(closed.nextId).toBe(ws.nextId);
	});

	test('3 列の真ん中を閉じる → 空いた分を兄弟に比率のまま配る([0.5, 0.3, 0.2] → [0.5 / 0.7, 0.2 / 0.7])', () => {
		let ws = oneDoc();
		const g1 = ws.focused;
		const r2 = splitGroup(ws, g1, 'right');
		ws = openDocument(r2.workspace, B, 'replace', clean).workspace;
		const r3 = splitGroup(ws, r2.groupId, 'right');
		ws = openDocument(r3.workspace, C, 'replace', clean).workspace;
		const tree = ws.tree;
		if (tree.type !== 'split') throw new Error('split expected');
		ws = { ...ws, tree: { ...tree, sizes: [0.5, 0.3, 0.2] } };
		const closed = closeTab(ws, ws.groups[r2.groupId].active);
		assertInvariants(closed);
		expect(leafOrder(closed.tree)).toEqual([g1, r3.groupId]);
		const sizes = sizesAt(closed);
		expect(sizes[0]).toBeCloseTo(0.5 / 0.7, 9);
		expect(sizes[1]).toBeCloseTo(0.2 / 0.7, 9);
	});

	test('入れ子の column の片方を閉じると column が外れて row [left, right] に戻る(平らに)', () => {
		const { ws, left, right, bottom } = threeGroups();
		const closed = closeTab(ws, ws.groups[bottom].active);
		assertInvariants(closed);
		expect(closed.tree).toEqual({ type: 'split', direction: 'row', children: [{ type: 'group', group: left }, { type: 'group', group: right }], sizes: [0.5, 0.5] });
		expect(closed.focused).toBe(right);
	});

	test('フォーカス中のグループを閉じたら leafOrder でその次(無ければ前)へ', () => {
		const { ws, right, bottom } = threeGroups();
		// right(真ん中)にフォーカスして閉じる → 次=bottom
		const f = focusGroup(ws, right);
		const closed = closeTab(f, f.groups[right].active);
		expect(closed.focused).toBe(bottom);
		// bottom(最後)を閉じる → 前=right
		const closedLast = closeTab(ws, ws.groups[bottom].active);
		expect(closedLast.focused).toBe(right);
	});

	test('表でないグループのタブを閉じてそのグループが消えても、フォーカスは動かない', () => {
		const { ws, left, right } = twoColumns();
		const a = ws.groups[left].active;
		const closed = closeTab(ws, a);
		assertInvariants(closed);
		expect(closed.focused).toBe(right);
		expect(closed.tree).toEqual({ type: 'group', group: right });
	});

	test('タブが 2 つ以上あるグループの 1 つを閉じるだけならグループは残る(第2段のまま)', () => {
		const { ws, right } = twoColumns();
		const withC = openDocument(ws, C, 'new-tab', clean).workspace;
		const closed = closeTab(withC, withC.groups[right].active);
		assertInvariants(closed);
		expect(closed.groups[right].tabs).toHaveLength(1);
		expect(closed.tree.type).toBe('split');
	});

	test('全部のグループの全部のタブを閉じる(窓を閉じる前の Close All)→ フォーカス中のグループだけ残り、空のタブ 1 つ', () => {
		const { ws, right } = twoColumns();
		const closed = closeTabs(ws, Object.keys(ws.tabs));
		assertInvariants(closed);
		expect(closed.tree).toEqual({ type: 'group', group: right });
		expect(closed.focused).toBe(right);
		expect(tabsOf(closed).map((t) => t.content)).toEqual([{ kind: 'empty' }]);
		expect(documentUris(closed)).toEqual([]);
	});

	test('closeGroup を直接: グループが 1 つだけ・知らない id → 同じ参照。入力は変えない', () => {
		const ws = oneDoc();
		expect(closeGroup(ws, ws.focused)).toBe(ws);
		expect(closeGroup(ws, 'nope')).toBe(ws);
		const { ws: two, left } = twoColumns();
		const before = frozen(two);
		const closed = closeGroup(two, left);
		assertInvariants(closed);
		expect(closed.groups[left]).toBeUndefined();
		expect(two).toEqual(before);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 1・3・契約12 の 1・AC-92-6 — 複数のグループで開く
// 要件92 第3段b で改めた(2026-11-30 由谷承認・(ad)): 第3段a の代案1(v)「別のグループにあればそのタブを表にしてフォーカスを移す」は捨て、
// 契約12 の 1 のとおりフォーカス中のグループに共有のタブを開く。(v) の 3 件はここで (ad) の形に書き換え、細かい規則は
// tabs.stage3b.acceptance.test.ts に置く。
// ---------------------------------------------------------------------------

describe('(ad) 確定・契約12 の 1: 別のグループで開いているファイルを開くと、フォーカス中のグループに(共有の)タブができる', () => {
	test("replace: 右(フォーカス)で A(左にある)を開く → 右の表(B・clean)が A に置き換わり 'replaced'。左は変わらず、フォーカスも右", () => {
		const { ws, left, right } = twoColumns();
		const result = openDocument(ws, A, 'replace', clean);
		assertInvariants(result.workspace);
		expect(result.action).toBe('replaced');
		expect(result.tabId).toBe(ws.groups[right].active);
		expect(result.workspace.focused).toBe(right);
		expect(uriOfActive(result.workspace, right)).toBe(A);
		expect(result.workspace.groups[left]).toEqual(ws.groups[left]);
		expect(Object.keys(result.workspace.tabs)).toHaveLength(2);
	});

	test("new-tab: 右に A のタブが増えて 'opened'(左の A も残る=共有)。side: 右(フォーカス)の右隣は無いので割って開く", () => {
		const { ws, left, right } = twoColumns();
		const viaNew = openDocument(ws, A, 'new-tab', clean);
		assertInvariants(viaNew.workspace);
		expect(viaNew.action).toBe('opened');
		expect(viaNew.workspace.focused).toBe(right);
		expect(uriOfActive(viaNew.workspace, right)).toBe(A);
		expect(uriOfActive(viaNew.workspace, left)).toBe(A);
		expect(Object.keys(viaNew.workspace.tabs)).toHaveLength(3);
		const viaSide = openDocument(ws, A, 'side', clean, AREA);
		assertInvariants(viaSide.workspace);
		expect(viaSide.action).toBe('opened');
		expect(leafOrder(viaSide.workspace.tree)).toHaveLength(3);
		expect(Object.keys(viaSide.workspace.tabs)).toHaveLength(3);
	});

	test('左のグループに A が表でないタブとしてあるとき、右で A を開く → 右に A・左の表は C のまま・フォーカスは右', () => {
		const { ws, left } = twoColumns();
		const f = focusGroup(ws, left);
		const withC = openDocument(f, C, 'new-tab', clean).workspace; // 左の表は C
		const backRight = focusGroup(withC, ws.focused);
		const result = openDocument(backRight, A, 'replace', clean);
		assertInvariants(result.workspace);
		expect(result.action).toBe('replaced');
		expect(result.workspace.focused).toBe(ws.focused);
		expect(uriOfActive(result.workspace, ws.focused)).toBe(A);
		expect(uriOfActive(result.workspace, left)).toBe(C);
	});

	test('フォーカス中のグループに同じ URI があれば、そちらが先(他のグループは見ない)', () => {
		const { ws } = twoColumns();
		const result = openDocument(ws, B, 'replace', clean);
		expect(result.action).toBe('activated');
		expect(result.workspace).toBe(ws);
	});

	test('findDocumentTabInWorkspace: フォーカス中のグループを先に、次に左上から。無ければ undefined', () => {
		const { ws, left, right } = twoColumns();
		expect(findDocumentTabInWorkspace(ws, A)?.groupId).toBe(left);
		expect(findDocumentTabInWorkspace(ws, B)?.groupId).toBe(right);
		expect(findDocumentTabInWorkspace(ws, C)).toBeUndefined();
		expect(groupOfTabId(ws, ws.groups[left].active)).toBe(left);
		expect(groupOfTabId(ws, 'nope')).toBeUndefined();
	});

	test('別のグループに無い文書は、今までどおりフォーカス中のグループに開く(未保存なら新しいタブ)', () => {
		const { ws, right } = twoColumns();
		const replaced = openDocument(ws, C, 'replace', clean);
		expect(replaced.action).toBe('replaced');
		expect(uriOfActive(replaced.workspace, right)).toBe(C);
		const opened = openDocument(ws, C, 'replace', dirtyOnly(B));
		expect(opened.action).toBe('opened');
		expect(opened.workspace.groups[right].tabs).toHaveLength(2);
	});
});

describe("契約8 の 3: Option + クリック / Open to the Side('side')は右隣のグループに開く。無ければ右へ分割して開く", () => {
	test("グループ 1 つ: 右へ割って、新しいグループにその文書のタブ 1 つ('opened')。元のグループは変わらない", () => {
		const ws = oneDoc();
		const before = frozen(ws);
		const result = openDocument(ws, B, 'side', clean, AREA);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(result.workspace.focused).not.toBe(ws.focused);
		const newGroup = result.workspace.groups[result.workspace.focused];
		expect(newGroup.tabs).toEqual([result.tabId]);
		expect(result.workspace.tabs[result.tabId].content).toEqual({ kind: 'document', uri: B });
		expect(result.workspace.tree).toEqual({
			type: 'split',
			direction: 'row',
			children: [{ type: 'group', group: ws.focused }, { type: 'group', group: newGroup.id }],
			sizes: [0.5, 0.5],
		});
		expect(result.workspace.groups[ws.focused]).toEqual(ws.groups[ws.focused]);
		expect(ws).toEqual(before);
	});

	test("右隣がある: そこに新しいタブで開き(表の右隣)、フォーカスを移す('opened')。右隣の表が空なら置き換える('replaced')", () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const result = openDocument(f, C, 'side', clean, AREA);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(result.workspace.focused).toBe(right);
		expect(result.workspace.groups[right].tabs).toHaveLength(2);
		expect(result.workspace.groups[right].active).toBe(result.tabId);
		expect(result.workspace.tree).toEqual(ws.tree);
		// 右隣の表が空のタブ
		const withEmpty = splitGroup(oneDoc(), oneDoc().focused, 'right').workspace;
		const fromLeft = focusGroup(withEmpty, leafOrder(withEmpty.tree)[0]);
		const replaced = openDocument(fromLeft, C, 'side', clean, AREA);
		expect(replaced.action).toBe('replaced');
		expect(replaced.workspace.groups[replaced.workspace.focused].tabs).toHaveLength(1);
	});

	test("右隣に同じ URI があれば表にするだけ('activated')", () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const result = openDocument(f, B, 'side', clean, AREA);
		expect(result.action).toBe('activated');
		expect(result.workspace.focused).toBe(right);
		expect(Object.keys(result.workspace.tabs)).toHaveLength(2);
	});

	test('右隣が無く、割れない(最小を割る)ときはフォーカス中のグループに新しいタブ', () => {
		let ws = oneDoc();
		for (let i = 0; i < 3; i++) ws = splitGroup(ws, ws.focused, 'right').workspace; // 4 列・右端がフォーカス(空)
		ws = openDocument(ws, B, 'replace', clean).workspace;
		expect(canSplit(ws, ws.focused, 'right', AREA)).toBe(false);
		const result = openDocument(ws, C, 'side', clean, AREA);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(leafOrder(result.workspace.tree)).toHaveLength(4);
		expect(result.workspace.focused).toBe(ws.focused);
		expect(result.workspace.groups[ws.focused].tabs).toHaveLength(2);
	});

	test('area を渡さなければ割る(大きさを知らない=断らない)', () => {
		const ws = oneDoc();
		const result = openDocument(ws, B, 'side', clean);
		expect(leafOrder(result.workspace.tree)).toHaveLength(2);
	});
});

// ---------------------------------------------------------------------------
// 契約7 の 5・契約11 の 5・(x)(z) — 並べ替えとグループ間の移動
// ---------------------------------------------------------------------------

describe('契約7 の 5(ドラッグ): reorderTab は同じグループの中で toIndex へ動かす。表は変えない', () => {
	function threeInOne(): { ws: Workspace; a: string; b: string; c: string } {
		let ws = oneDoc();
		const a = activeTab(ws).id;
		ws = openDocument(ws, B, 'new-tab', clean).workspace;
		const b = activeTab(ws).id;
		ws = openDocument(ws, C, 'new-tab', clean).workspace;
		const c = activeTab(ws).id;
		return { ws, a, b, c };
	}

	test('先頭を末尾へ・末尾を先頭へ・真ん中へ', () => {
		const { ws, a, b, c } = threeInOne();
		expect(tabsOf(reorderTab(ws, a, 2)).map((t) => t.id)).toEqual([b, c, a]);
		expect(tabsOf(reorderTab(ws, c, 0)).map((t) => t.id)).toEqual([c, a, b]);
		expect(tabsOf(reorderTab(ws, a, 1)).map((t) => t.id)).toEqual([b, a, c]);
		expect(activeTab(reorderTab(ws, a, 2)).id).toBe(c);
		assertInvariants(reorderTab(ws, a, 2));
	});

	test('端の外は端で止める。同じ位置・知らない id → 同じ参照。入力は変えない', () => {
		const { ws, a, b, c } = threeInOne();
		const before = frozen(ws);
		expect(tabsOf(reorderTab(ws, a, 99)).map((t) => t.id)).toEqual([b, c, a]);
		expect(tabsOf(reorderTab(ws, c, -5)).map((t) => t.id)).toEqual([c, a, b]);
		expect(reorderTab(ws, b, 1)).toBe(ws);
		expect(reorderTab(ws, 'nope', 0)).toBe(ws);
		expect(ws).toEqual(before);
	});
});

describe('契約11 の 5 Move to Group N: moveTabToGroup はタブを id のまま宛先の末尾へ移し表にしてフォーカスする', () => {
	test('右の B を左へ → 左は [A, B]・B が表・フォーカス左。右は空になるので閉じて木は葉 1 つ', () => {
		const { ws, left, right } = twoColumns();
		const b = ws.groups[right].active;
		const before = frozen(ws);
		const moved = moveTabToGroup(ws, b, left);
		assertInvariants(moved);
		expect(moved.groups[left].tabs).toEqual([ws.groups[left].active, b]);
		expect(moved.groups[left].active).toBe(b);
		expect(moved.focused).toBe(left);
		expect(moved.groups[right]).toBeUndefined();
		expect(moved.tree).toEqual({ type: 'group', group: left });
		expect(moved.tabs[b]).toBe(ws.tabs[b]);
		expect(ws).toEqual(before);
	});

	test('元のグループにタブが残れば閉じない。元の表だったタブの右隣(無ければ左隣)が表に', () => {
		const { ws, left, right } = twoColumns();
		const withC = openDocument(ws, C, 'new-tab', clean).workspace; // 右 = [B, C]・表 C
		const c = activeTab(withC).id;
		const b = withC.groups[right].tabs[0];
		const moved = moveTabToGroup(withC, c, left);
		assertInvariants(moved);
		expect(moved.groups[right].tabs).toEqual([b]);
		expect(moved.groups[right].active).toBe(b);
		expect(moved.tree.type).toBe('split');
	});

	test('(x) 確定: ターミナルのタブも移せる(id と中身はそのまま=セッションの対応が切れない)', () => {
		const { ws, left, right } = twoColumns();
		const t = newTerminalTab(ws).workspace; // 右に terminal(表)
		const term = activeTab(t).id;
		expect(t.tabs[term].content).toEqual({ kind: 'terminal' });
		const moved = moveTabToGroup(t, term, left);
		assertInvariants(moved);
		expect(moved.groups[left].tabs).toContain(term);
		expect(moved.tabs[term]).toBe(t.tabs[term]);
		expect(moved.groups[right].tabs).not.toContain(term);
	});

	// 要件92 第3段b で改めた(2026-11-30 由谷承認・(ad)): 右の C は (ad) の openDocument で開ける(手で組まない)。規則は第3段a の判断 6 のまま。
	test('宛先に同じ URI があれば足さず、移すタブは消えて既にあるタブが表に(第3段b でも同じ)', () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const dup = openDocument(f, C, 'new-tab', clean).workspace; // 左 = [A, C]
		const backRight = focusGroup(dup, right);
		const rightC = openDocument(backRight, C, 'new-tab', clean); // 右 = [B, C](共有)
		expect(rightC.action).toBe('opened');
		const movedId = rightC.tabId;
		const moved = moveTabToGroup(rightC.workspace, movedId, left);
		assertInvariants(moved);
		expect(moved.tabs[movedId]).toBeUndefined();
		expect(moved.focused).toBe(left);
		expect(uriOfActive(moved, left)).toBe(C);
		expect(moved.groups[right].tabs).toEqual(ws.groups[right].tabs);
	});

	test('自分のグループへ・知らないタブ・知らないグループ → 同じ参照', () => {
		const { ws, left, right } = twoColumns();
		const b = ws.groups[right].active;
		expect(moveTabToGroup(ws, b, right)).toBe(ws);
		expect(moveTabToGroup(ws, 'nope', left)).toBe(ws);
		expect(moveTabToGroup(ws, b, 'nope')).toBe(ws);
	});
});

describe('契約11 の 5・(z) 確定: planMoveTab(Move to Right / Below Group)は隣があれば移し、無ければその向きに割って作る', () => {
	test('右隣がある → そこへ(moveTabToGroup と同じ結果)', () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const a = f.groups[left].active;
		const withC = openDocument(f, C, 'new-tab', clean).workspace; // 左 = [A, C]
		const plan = planMoveTab(withC, a, 'right', AREA);
		expect(plan).not.toBeNull();
		expect(plan!.groupId).toBe(right);
		expect(plan!.workspace).toEqual(moveTabToGroup(withC, a, right));
	});

	test('右隣が無い → 右へ割り、新しいグループにそのタブ(id のまま)だけ。元のグループには残りのタブ', () => {
		let ws = oneDoc();
		const a = activeTab(ws).id;
		ws = openDocument(ws, B, 'new-tab', clean).workspace;
		const b = activeTab(ws).id;
		const g1 = ws.focused;
		const plan = planMoveTab(ws, b, 'right', AREA);
		expect(plan).not.toBeNull();
		const moved = plan!.workspace;
		assertInvariants(moved);
		expect(plan!.groupId).not.toBe(g1);
		expect(moved.groups[plan!.groupId].tabs).toEqual([b]);
		expect(moved.tabs[b]).toBe(ws.tabs[b]);
		expect(moved.groups[g1].tabs).toEqual([a]);
		expect(moved.focused).toBe(plan!.groupId);
		expect(moved.tree).toEqual({ type: 'split', direction: 'row', children: [{ type: 'group', group: g1 }, { type: 'group', group: plan!.groupId }], sizes: [0.5, 0.5] });
		expect(Object.keys(moved.tabs)).toHaveLength(2);
	});

	test('下隣が無い → 下へ割る(column)', () => {
		let ws = oneDoc();
		ws = openDocument(ws, B, 'new-tab', clean).workspace;
		const b = activeTab(ws).id;
		const plan = planMoveTab(ws, b, 'below', AREA);
		expect(plan).not.toBeNull();
		expect(plan!.workspace.tree.type === 'split' && plan!.workspace.tree.direction).toBe('column');
		expect(plan!.workspace.groups[plan!.groupId].tabs).toEqual([b]);
	});

	test('隣が無く、そのタブがグループの唯一のタブ → null(形が変わらないので灰色)', () => {
		const ws = oneDoc();
		expect(planMoveTab(ws, activeTab(ws).id, 'right', AREA)).toBeNull();
		expect(planMoveTab(ws, activeTab(ws).id, 'below', AREA)).toBeNull();
	});

	test('隣が無く、割れない(最小を割る)→ null。隣があれば狭くても移せる', () => {
		let ws = oneDoc();
		for (let i = 0; i < 3; i++) ws = splitGroup(ws, ws.focused, 'right').workspace; // 4 列
		ws = openDocument(ws, B, 'replace', clean).workspace;
		ws = openDocument(ws, C, 'new-tab', clean).workspace; // 右端 = [B, C]
		const c = activeTab(ws).id;
		expect(planMoveTab(ws, c, 'right', AREA)).toBeNull();
		expect(planMoveTab(ws, c, 'below', AREA)).not.toBeNull(); // 下は 600 / 2 = 300 ≥ 160 なので割れる
		// 大きさを知らない(null)なら断らない
		expect(planMoveTab(ws, c, 'right', null)).not.toBeNull();
	});

	test('知らないタブ → null。入力は変えない', () => {
		const { ws } = twoColumns();
		const before = frozen(ws);
		expect(planMoveTab(ws, 'nope', 'right', AREA)).toBeNull();
		expect(ws).toEqual(before);
	});
});

// ---------------------------------------------------------------------------
// 横断 — 既存の純関数は複数のグループでも不変条件を守る
// ---------------------------------------------------------------------------

describe('複数のグループでの既存の純関数(AC-92-6・19)', () => {
	test('documentUris は全部のグループの URI(重複なし・昇順)。focusedGroup / activeTab はフォーカス中のもの', () => {
		const { ws, left, bottom } = threeGroups();
		expect(documentUris(ws)).toEqual([A, B, C]);
		expect(focusedGroup(ws).id).toBe(bottom);
		expect(activeTab(ws).content).toEqual({ kind: 'document', uri: C });
		expect(tabsOf(ws, left).map((t) => t.content)).toEqual([{ kind: 'document', uri: A }]);
	});

	test('new-tab・replace・newTerminalTab はフォーカス中のグループだけを変える', () => {
		const { ws, left, right, bottom } = threeGroups();
		const opened = openDocument(ws, D, 'new-tab', clean).workspace;
		assertInvariants(opened);
		expect(opened.groups[left]).toEqual(ws.groups[left]);
		expect(opened.groups[right]).toEqual(ws.groups[right]);
		expect(opened.groups[bottom].tabs).toHaveLength(2);
		const term = newTerminalTab(ws).workspace;
		assertInvariants(term);
		expect(term.groups[left]).toEqual(ws.groups[left]);
		expect(term.groups[bottom].tabs).toHaveLength(2);
	});
});
