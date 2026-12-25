/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 第4段・契約4 の 3・契約11 の 3・契約11 の 5【第4段】・起案時判断 (ah)(ai)(ak))—
 * **落とした結果を作る純関数**(unit プロジェクト)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // src/lib/layout/drop.ts(新規・純関数だけ)
 * export function canCopyTab(ws: Workspace, tabId: TabId): boolean;          // (ai) ターミナルは複製できない。知らない id → false
 * export function dropTab(ws: Workspace, tabId: TabId, target: GroupDropTarget,
 *                         options?: { copy?: boolean; area?: Size | null }): Workspace;
 * export function dropDocument(ws: Workspace, uri: string, target: GroupDropTarget, ctx: ContentContext,
 *                              area?: Size | null): { workspace: Workspace; tabId: TabId };
 * export function terminalTargetOf(ws: Workspace, target: GroupDropTarget): TabId | null;   // (ak) ターミナルの面の上か
 * export function treeDropPaths(uris: readonly string[]): string[];                        // (ak) URI → シェルに入れるパス
 * // src/lib/layout/side-layout.ts
 * export function movePanelTo(layout: SideLayout, id: PanelId, side: Side, index: number): SideLayout;   // 契約4 の 3
 * ```
 *
 * dropTab の規則(契約11 の 5【第4段】・(ai)):
 * - `tabs`(index = 落とす前のリストでの差し込み位置 0..n)
 *   - 別のグループ: そのタブを宛先の index に差し込み・表にし・宛先をフォーカス。元のグループが空になれば閉じる(closeGroup)
 *   - 同じグループ: 並べ替え(`reorderTab` と同じ結果。自分の位置の前後に落とせば同じ参照)
 * - `center`: 別のグループなら末尾に差し込む(index = 宛先の tabs.length と同じ)。同じグループなら同じ参照
 * - `edge`: その側に新しいグループ(`g${nextId}`)を作ってそこへ移す(右 / 下 = 後ろ、左 / 上 = 前。木の向きは row / column)。
 *   nextId は 1 進む(グループの id だけ。タブは元の id のまま)。元のグループが空になれば閉じる。
 *   `canSplit` が偽(area で最小の大きさを割る)→ 同じ参照。同じグループの唯一のタブを自分の端へ → 同じ参照(形が変わらない)
 * - 宛先に同じ URI の文書のタブがあれば(第3段b の決定と同じ)動かすタブを消して既存を表にする
 * - `copy: true`((ai) Option): 元に残し、宛先に新しい id(`t${nextId}`・nextId は 1 進む)のタブを同じ中身で作って表にし、宛先をフォーカス。
 *   ターミナル → 同じ参照(複製できない)。宛先に同じ URI があれば新しいタブは作らず既存を表にする。
 *   同じグループへの copy → 同じ参照(同じグループに同じ文書は 1 つ)。edge + copy → 割って新しいグループに複製
 * - 知らない tabId / groupId → 同じ参照。id は再利用しない
 *
 * dropDocument の規則((ah)):
 * - `edge`: その側に割って、新しいグループにその文書のタブ 1 つ(`splitGroup(…, content)` と同じ形: g${nextId} / t${nextId+1}・nextId +2)。
 *   割れない(canSplit 偽)→ center と同じ
 * - `center`: そのグループに `openDocument(…, 'new-tab')` の規則で(同じ URI があれば表に・表が空のタブなら置き換え・でなければ表の右隣)。
 *   そのグループをフォーカス
 * - `tabs`: そのグループの index に新しいタブを差し込んで表に(同じ URI があれば差し込まず既存を表に)。そのグループをフォーカス
 *
 * terminalTargetOf((ak)): `center` で、そのグループの表のタブがターミナル → そのタブの id。それ以外(edge / tabs / 表が文書)→ null
 * treeDropPaths((ak)): `file://` も `ssh://` もパスの部分をパーセント復号したもの(ssh はリモートのパス)。`://` の無いものはそのまま
 * movePanelTo(契約4 の 3): 表示中のパネルの並び(visiblePanels)で index の位置に差し込む(同じ側は並べ替え)。
 *   宛先の側は collapsed=false・元の側が空になれば collapsed(= movePanel の後片付けと同じ)。知らない id → 同じ参照
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 「同じグループの唯一のタブを自分の端へ」は同じ参照(VS Code では新しいグループを作って元が閉じる=見た目が変わらないので何もしない)
 * - copy で宛先に同じ URI があるときは既存を表にするだけ(第3段b「同じグループに同じ文書は 1 つ」に合わせる)
 * - (ak) の「ターミナルのタブへ落とす」は**ターミナルの面(表になっているグループの中央)**に落としたとき。リストの上のターミナルの
 *   タブに落としたときは (ah) の「タブの一覧 → 新しいタブ」(文書のタブが増える)。理由= リストは差し込みの線が出る場所で、
 *   面は貼り付けの場所、と場所で意味を分ける
 * - ssh の root では**リモートのパス**を入れる(ターミナルは今はローカルで開くが、ssh のタブは ssh 先で使う前提の第3段b の決定に合わせる)
 * - `edge` の左 / 上は新しいグループを前に置く(splitTree は右 / 下だけなので implementer が前に置く形を足す)
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/lib/layout/drop.ts` が無い → import で落ち、ファイル全体が赤(movePanelTo の節も同じファイルなので赤)
 */
import { describe, expect, it } from 'vitest';
import * as dropMod from './drop';
import * as sideMod from './side-layout';
import { activeTab, emptyWorkspace, newTerminalTab, openDocument, reorderTab, tabsOf, type Workspace } from './tabs';
import { closeGroup, focusGroup, leafOrder, nodeAt, splitGroup, type Size } from './group-tree';
import { panelRegistry, type PanelId, type Side } from './panel-registry';
import { defaultSideLayout, visiblePanels, type SideLayout } from './side-layout';

type EdgeSide = 'top' | 'bottom' | 'left' | 'right';
type Target = { kind: 'edge'; groupId: string; side: EdgeSide } | { kind: 'center'; groupId: string } | { kind: 'tabs'; groupId: string; index: number };
type Drop = {
	canCopyTab: (ws: Workspace, tabId: string) => boolean;
	dropTab: (ws: Workspace, tabId: string, target: Target, options?: { copy?: boolean; area?: Size | null }) => Workspace;
	dropDocument: (ws: Workspace, uri: string, target: Target, ctx: { isDirty(uri: string): boolean }, area?: Size | null) => { workspace: Workspace; tabId: string };
	terminalTargetOf: (ws: Workspace, target: Target) => string | null;
	treeDropPaths: (uris: readonly string[]) => string[];
};
const d = dropMod as unknown as Drop;
const movePanelTo = (sideMod as unknown as { movePanelTo: (layout: SideLayout, id: PanelId, side: Side, index: number) => SideLayout }).movePanelTo;

const clean = { isDirty: () => false };
const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const C = `${ROOT}/c.md`;
const D = `${ROOT}/d.md`;

const uris = (ws: Workspace, groupId: string) =>
	ws.groups[groupId].tabs.map((id) => {
		const c = ws.tabs[id].content;
		return c.kind === 'document' ? c.uri : c.kind;
	});
/** path の節が split ならその向き、葉なら 'group'。 */
const directionAt = (tree: Workspace['tree'], path: number[]) => {
	const node = nodeAt(tree, path);
	return node?.type === 'split' ? node.direction : node?.type;
};
const edge = (groupId: string, side: EdgeSide): Target => ({ kind: 'edge', groupId, side });
const center = (groupId: string): Target => ({ kind: 'center', groupId });
const tabs = (groupId: string, index: number): Target => ({ kind: 'tabs', groupId, index });

/** 左 [A, B](B 表)| 右 [C](右フォーカス)。 */
function twoColumns() {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws.focused;
	const a = activeTab(ws).id;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	const b = activeTab(ws).id;
	const split = splitGroup(ws, left, 'right');
	ws = openDocument(split.workspace, C, 'replace', clean).workspace;
	const right = split.groupId;
	const c = activeTab(ws).id;
	return { ws, left, right, a, b, c };
}

/** 1 グループに [A, B, C](C 表)。 */
function threeTabs() {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const a = activeTab(ws).id;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	const b = activeTab(ws).id;
	ws = openDocument(ws, C, 'new-tab', clean).workspace;
	const c = activeTab(ws).id;
	return { ws, g: ws.focused, a, b, c };
}

function expectIdsNeverReused(before: Workspace, after: Workspace) {
	expect(after.nextId).toBeGreaterThanOrEqual(before.nextId);
	for (const id of Object.keys(after.groups)) {
		if (!before.groups[id]) expect(Number(id.slice(1))).toBeGreaterThanOrEqual(before.nextId);
	}
	for (const id of Object.keys(after.tabs)) {
		if (!before.tabs[id]) expect(Number(id.slice(1))).toBeGreaterThanOrEqual(before.nextId);
	}
}

// ---------------------------------------------------------------------------
// canCopyTab
// ---------------------------------------------------------------------------

describe('(ai) canCopyTab: 文書・空のタブは複製できる、ターミナルはできない', () => {
	it('文書 → true・空 → true・ターミナル → false・知らない id → false', () => {
		const { ws, a } = threeTabs();
		expect(d.canCopyTab(ws, a)).toBe(true);
		const empty = emptyWorkspace();
		expect(d.canCopyTab(empty, 't2')).toBe(true);
		const term = newTerminalTab(ws);
		expect(d.canCopyTab(term.workspace, term.tabId)).toBe(false);
		expect(d.canCopyTab(ws, 't999')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// dropTab — tabs / center(別のグループへ)
// ---------------------------------------------------------------------------

describe('契約11 の 5【第4段】dropTab → 別のグループのタブのリストへ: index に差し込み・表に・宛先をフォーカス', () => {
	it('右の C を左の index 0 へ → 左 [C, A, B]・C 表・左フォーカス・右(空)は閉じてグループ 1 つ', () => {
		const { ws, left, right, c } = twoColumns();
		const next = d.dropTab(ws, c, tabs(left, 0));
		expect(uris(next, left)).toEqual([C, A, B]);
		expect(next.groups[left].active).toBe(c);
		expect(next.focused).toBe(left);
		expect(next.groups[right]).toBeUndefined();
		expect(leafOrder(next.tree)).toEqual([left]);
		expect(next.tabs[c].id).toBe(c);
		expectIdsNeverReused(ws, next);
	});
	it('左の A(表でない)を右の index 1(末尾)へ → 右 [C, A]・A 表・右フォーカス・左は [B] のまま B 表', () => {
		const { ws, left, right, a, b } = twoColumns();
		const next = d.dropTab(ws, a, tabs(right, 1));
		expect(uris(next, right)).toEqual([C, A]);
		expect(next.groups[right].active).toBe(a);
		expect(next.focused).toBe(right);
		expect(uris(next, left)).toEqual([B]);
		expect(next.groups[left].active).toBe(b);
		expect(leafOrder(next.tree)).toEqual([left, right]);
	});
	it('左の表の B を右の index 0 へ → 左は A が表になる(detachTab の規則)', () => {
		const { ws, left, right, a, b } = twoColumns();
		const next = d.dropTab(ws, b, tabs(right, 0));
		expect(uris(next, right)).toEqual([B, C]);
		expect(next.groups[right].active).toBe(b);
		expect(next.groups[left].active).toBe(a);
	});
	it('index はリストの長さに丸める(大きすぎれば末尾)', () => {
		const { ws, right, a } = twoColumns();
		const next = d.dropTab(ws, a, tabs(right, 99));
		expect(uris(next, right)).toEqual([C, A]);
	});
	it('center → 末尾に差し込む(tabs の末尾と同じ結果)', () => {
		const { ws, right, a } = twoColumns();
		expect(d.dropTab(ws, a, center(right))).toEqual(d.dropTab(ws, a, tabs(right, 1)));
	});
	it('第3段b の決定: 宛先に同じ URI があれば動かすタブは消え、既存が表になる', () => {
		const { ws, left, right, a } = twoColumns();
		const withA = openDocument(ws, A, 'new-tab', clean).workspace; // 右にも A
		const rightA = activeTab(withA).id;
		expect(rightA).not.toBe(a);
		const next = d.dropTab(withA, a, tabs(right, 0));
		expect(uris(next, left)).toEqual([B]);
		expect(uris(next, right)).toEqual([C, A]);
		expect(next.tabs[a]).toBeUndefined();
		expect(next.groups[right].active).toBe(rightA);
		expect(next.focused).toBe(right);
	});
	it('知らない tabId / groupId → 同じ参照', () => {
		const { ws, right, a } = twoColumns();
		expect(d.dropTab(ws, 't999', tabs(right, 0))).toBe(ws);
		expect(d.dropTab(ws, a, tabs('g999', 0))).toBe(ws);
		expect(d.dropTab(ws, a, center('g999'))).toBe(ws);
	});
});

describe('同じグループのリストへ落とす = 並べ替え(contract 7 の 5 の reorderTab と同じ結果)', () => {
	it('[A,B,C] の A を B と C の間(index 2)へ → [B, A, C]・C を先頭(index 0)へ → [C, A, B]', () => {
		const { ws, g, a, c } = threeTabs();
		expect(uris(d.dropTab(ws, a, tabs(g, 2)), g)).toEqual([B, A, C]);
		expect(d.dropTab(ws, a, tabs(g, 2))).toEqual(reorderTab(ws, a, 1));
		expect(uris(d.dropTab(ws, c, tabs(g, 0)), g)).toEqual([C, A, B]);
		expect(d.dropTab(ws, c, tabs(g, 0))).toEqual(reorderTab(ws, c, 0));
	});
	it('自分の位置のすぐ前 / 後(index 0 と 1 に A)→ 同じ参照。center(同じグループ)→ 同じ参照', () => {
		const { ws, g, a, b } = threeTabs();
		expect(d.dropTab(ws, a, tabs(g, 0))).toBe(ws);
		expect(d.dropTab(ws, a, tabs(g, 1))).toBe(ws);
		expect(d.dropTab(ws, b, tabs(g, 1))).toBe(ws);
		expect(d.dropTab(ws, b, tabs(g, 2))).toBe(ws);
		expect(d.dropTab(ws, a, center(g))).toBe(ws);
	});
	it('並べ替えではフォーカス・表・nextId は変わらない', () => {
		const { ws, g, a, c } = threeTabs();
		const next = d.dropTab(ws, a, tabs(g, 3));
		expect(uris(next, g)).toEqual([B, C, A]);
		expect(next.groups[g].active).toBe(c);
		expect(next.focused).toBe(ws.focused);
		expect(next.nextId).toBe(ws.nextId);
	});
});

// ---------------------------------------------------------------------------
// dropTab — edge(割って移す)
// ---------------------------------------------------------------------------

describe('契約11 の 5【第4段】dropTab → グループの端へ: その側に割って移す', () => {
	it('左の A を右のグループの right の端へ → 右の右に新しいグループ g{nextId}(A だけ)・フォーカス・nextId +1・A の id はそのまま', () => {
		const { ws, left, right, a } = twoColumns();
		const next = d.dropTab(ws, a, edge(right, 'right'));
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(next.tree)).toEqual([left, right, newGroup]);
		expect(next.tree.type).toBe('split');
		expect(next.tree.type === 'split' && next.tree.direction).toBe('row');
		expect(uris(next, newGroup)).toEqual([A]);
		expect(next.groups[newGroup].active).toBe(a);
		expect(next.focused).toBe(newGroup);
		expect(next.nextId).toBe(ws.nextId + 1);
		expect(uris(next, left)).toEqual([B]);
		expect(uris(next, right)).toEqual([C]);
		expectIdsNeverReused(ws, next);
	});
	it('left の端 → 新しいグループはそのグループの前(左)', () => {
		const { ws, left, right, a } = twoColumns();
		const next = d.dropTab(ws, a, edge(right, 'left'));
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(next.tree)).toEqual([left, newGroup, right]);
		expect(uris(next, newGroup)).toEqual([A]);
		expect(next.focused).toBe(newGroup);
	});
	it('bottom の端 → 縦(column)に割って下に・top → 上に', () => {
		const { ws, left, right, a, b } = twoColumns();
		const below = d.dropTab(ws, a, edge(right, 'bottom'));
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(below.tree)).toEqual([left, right, newGroup]);
		expect(directionAt(below.tree, [])).toBe('row');
		expect(directionAt(below.tree, [1])).toBe('column');
		expect(leafOrder(nodeAt(below.tree, [1])!)).toEqual([right, newGroup]);

		const above = d.dropTab(ws, b, edge(left, 'top'));
		const newGroup2 = `g${ws.nextId}`;
		expect(leafOrder(above.tree)).toEqual([newGroup2, left, right]);
		expect(directionAt(above.tree, [0])).toBe('column');
		expect(uris(above, newGroup2)).toEqual([B]);
		expect(uris(above, left)).toEqual([A]);
	});
	it('元のグループの唯一のタブを別のグループの端へ → 元は閉じる(グループは 2 つのまま、並びは新しい方)', () => {
		const { ws, left, right, c } = twoColumns();
		const next = d.dropTab(ws, c, edge(left, 'left'));
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(next.tree)).toEqual([newGroup, left]);
		expect(next.groups[right]).toBeUndefined();
		expect(uris(next, newGroup)).toEqual([C]);
		expect(next.focused).toBe(newGroup);
	});
	it('同じグループの端(タブが複数)→ 割って移す((z) と同じ)。唯一のタブを自分の端へ → 同じ参照', () => {
		const { ws, left, right, b, c } = twoColumns();
		const next = d.dropTab(ws, b, edge(left, 'right'));
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(next.tree)).toEqual([left, newGroup, right]);
		expect(uris(next, left)).toEqual([A]);
		expect(uris(next, newGroup)).toEqual([B]);
		expect(d.dropTab(ws, c, edge(right, 'right'))).toBe(ws);
		expect(d.dropTab(ws, c, edge(right, 'top'))).toBe(ws);
	});
	it('契約11 の 3: area で最小の大きさを割る(240×160)なら割らない → 同じ参照', () => {
		const { ws, right, a } = twoColumns();
		const tiny: Size = { width: 400, height: 300 }; // 2 列で 200px ずつ → 3 列は割れない
		expect(d.dropTab(ws, a, edge(right, 'right'), { area: tiny })).toBe(ws);
		expect(d.dropTab(ws, a, edge(right, 'left'), { area: tiny })).toBe(ws);
		// 縦は 300 → 150 ずつ < 160 → 割れない
		expect(d.dropTab(ws, a, edge(right, 'bottom'), { area: tiny })).toBe(ws);
		// 十分な大きさなら割れる
		const big: Size = { width: 1200, height: 800 };
		expect(d.dropTab(ws, a, edge(right, 'right'), { area: big })).not.toBe(ws);
		// area を知らない(null / 省略)→ 割れる
		expect(d.dropTab(ws, a, edge(right, 'right'), { area: null })).not.toBe(ws);
	});
});

// ---------------------------------------------------------------------------
// dropTab — copy((ai) Option)
// ---------------------------------------------------------------------------

describe('(ai) Option を押しながら = copy: 元に残し、宛先に新しい id の同じ中身のタブ', () => {
	it('左の A を右の index 0 へ copy → 左 [A, B] のまま・右 [A(新 id), C]・新しいタブが表・右フォーカス・nextId +1', () => {
		const { ws, left, right, a, b } = twoColumns();
		const next = d.dropTab(ws, a, tabs(right, 0), { copy: true });
		expect(uris(next, left)).toEqual([A, B]);
		expect(next.groups[left].active).toBe(b);
		expect(uris(next, right)).toEqual([A, C]);
		const copyId = next.groups[right].tabs[0];
		expect(copyId).not.toBe(a);
		expect(copyId).toBe(`t${ws.nextId}`);
		expect(next.tabs[copyId].content).toEqual({ kind: 'document', uri: A });
		expect(next.tabs[a].content).toEqual({ kind: 'document', uri: A });
		expect(next.groups[right].active).toBe(copyId);
		expect(next.focused).toBe(right);
		expect(next.nextId).toBe(ws.nextId + 1);
		expect(leafOrder(next.tree)).toEqual([left, right]);
	});
	it('唯一のタブを copy しても元のグループは残る', () => {
		const { ws, left, right, c } = twoColumns();
		const next = d.dropTab(ws, c, center(left), { copy: true });
		expect(uris(next, right)).toEqual([C]);
		expect(uris(next, left)).toEqual([A, B, C]);
		expect(leafOrder(next.tree)).toEqual([left, right]);
	});
	it('edge + copy → その側に割って新しいグループに複製(元は残る)', () => {
		const { ws, left, right, a } = twoColumns();
		const next = d.dropTab(ws, a, edge(right, 'right'), { copy: true });
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(next.tree)).toEqual([left, right, newGroup]);
		expect(uris(next, left)).toEqual([A, B]);
		expect(uris(next, newGroup)).toEqual([A]);
		expect(next.groups[newGroup].tabs[0]).not.toBe(a);
		expect(next.focused).toBe(newGroup);
		expectIdsNeverReused(ws, next);
	});
	it('宛先に同じ URI があれば新しいタブは作らず既存を表にする', () => {
		const { ws, right, a } = twoColumns();
		const withA = openDocument(ws, A, 'new-tab', clean).workspace;
		const rightA = activeTab(withA).id;
		const back = focusGroup(withA, leafOrder(withA.tree)[0]);
		const next = d.dropTab(back, a, tabs(right, 0), { copy: true });
		expect(uris(next, right)).toEqual([C, A]);
		expect(next.groups[right].active).toBe(rightA);
		expect(next.focused).toBe(right);
		expect(next.nextId).toBe(back.nextId);
	});
	it('同じグループへの copy → 同じ参照。ターミナルの copy → 同じ参照(複製できない)', () => {
		const { ws, left, right, a } = twoColumns();
		expect(d.dropTab(ws, a, tabs(left, 0), { copy: true })).toBe(ws);
		expect(d.dropTab(ws, a, center(left), { copy: true })).toBe(ws);
		const term = newTerminalTab(ws);
		expect(d.dropTab(term.workspace, term.tabId, tabs(left, 0), { copy: true })).toBe(term.workspace);
		expect(d.dropTab(term.workspace, term.tabId, edge(left, 'left'), { copy: true })).toBe(term.workspace);
		// 動かすのはできる
		const moved = d.dropTab(term.workspace, term.tabId, tabs(left, 0));
		expect(moved).not.toBe(term.workspace);
		expect(moved.groups[left].tabs[0]).toBe(term.tabId);
		void right;
	});
});

// ---------------------------------------------------------------------------
// dropDocument — (ah) ツリーのファイルを中央領域へ
// ---------------------------------------------------------------------------

describe('(ah) dropDocument: ツリーのファイルを落とす', () => {
	it('edge right → その側に割って新しいグループにその文書 1 つ(splitGroup(…, content) と同じ形)・フォーカス', () => {
		const { ws, left, right } = twoColumns();
		const { workspace: next, tabId } = d.dropDocument(ws, D, edge(right, 'right'), clean);
		const newGroup = `g${ws.nextId}`;
		expect(tabId).toBe(`t${ws.nextId + 1}`);
		expect(leafOrder(next.tree)).toEqual([left, right, newGroup]);
		expect(uris(next, newGroup)).toEqual([D]);
		expect(next.groups[newGroup].active).toBe(tabId);
		expect(next.focused).toBe(newGroup);
		expect(next.nextId).toBe(ws.nextId + 2);
		expect(uris(next, right)).toEqual([C]);
	});
	it('edge top / left → 前に置く', () => {
		const { ws, left, right } = twoColumns();
		const top = d.dropDocument(ws, D, edge(left, 'top'), clean).workspace;
		const newGroup = `g${ws.nextId}`;
		expect(leafOrder(top.tree)).toEqual([newGroup, left, right]);
		expect(directionAt(top.tree, [0])).toBe('column');
		const leftOf = d.dropDocument(ws, D, edge(left, 'left'), clean).workspace;
		expect(leafOrder(leftOf.tree)).toEqual([newGroup, left, right]);
		expect(directionAt(leftOf.tree, [])).toBe('row');
		expect(nodeAt(leftOf.tree, [0])).toEqual({ type: 'group', group: newGroup });
	});
	it('center → そのグループに新しいタブ(表の右隣)・表に・そのグループをフォーカス。フォーカスが別のグループでもよい', () => {
		const { ws, left, right, b } = twoColumns();
		expect(ws.focused).toBe(right);
		const { workspace: next, tabId } = d.dropDocument(ws, D, center(left), clean);
		expect(uris(next, left)).toEqual([A, B, D]);
		expect(next.groups[left].active).toBe(tabId);
		expect(next.focused).toBe(left);
		expect(next.tabs[b].content).toEqual({ kind: 'document', uri: B });
		expect(uris(next, right)).toEqual([C]);
	});
	it('center で表が空のタブ → 置き換える(openDocument の new-tab の規則)', () => {
		const ws = emptyWorkspace();
		const { workspace: next, tabId } = d.dropDocument(ws, D, center('g1'), clean);
		expect(tabId).toBe('t2');
		expect(uris(next, 'g1')).toEqual([D]);
	});
	it('tabs index 0 → 先頭に差し込んで表に', () => {
		const { ws, left } = twoColumns();
		const { workspace: next, tabId } = d.dropDocument(ws, D, tabs(left, 0), clean);
		expect(uris(next, left)).toEqual([D, A, B]);
		expect(next.groups[left].active).toBe(tabId);
		expect(next.focused).toBe(left);
	});
	it('center / tabs: 宛先のグループに同じ URI があれば新しいタブは作らず既存を表に', () => {
		const { ws, left, right, a } = twoColumns();
		const viaCenter = d.dropDocument(ws, A, center(left), clean);
		expect(viaCenter.tabId).toBe(a);
		expect(uris(viaCenter.workspace, left)).toEqual([A, B]);
		expect(viaCenter.workspace.groups[left].active).toBe(a);
		const viaTabs = d.dropDocument(ws, A, tabs(left, 2), clean);
		expect(viaTabs.tabId).toBe(a);
		expect(uris(viaTabs.workspace, left)).toEqual([A, B]);
		void right;
	});
	it('契約11 の 3: 割れない(area が小さい)edge → center と同じ結果', () => {
		const { ws, right } = twoColumns();
		const tiny: Size = { width: 400, height: 300 };
		expect(d.dropDocument(ws, D, edge(right, 'right'), clean, tiny)).toEqual(d.dropDocument(ws, D, center(right), clean, tiny));
		expect(leafOrder(d.dropDocument(ws, D, edge(right, 'right'), clean, tiny).workspace.tree)).toHaveLength(2);
	});
	it('知らない groupId → 同じ参照と表のタブ', () => {
		const { ws } = twoColumns();
		const result = d.dropDocument(ws, D, center('g999'), clean);
		expect(result.workspace).toBe(ws);
	});
});

// ---------------------------------------------------------------------------
// terminalTargetOf / treeDropPaths — (ak)
// ---------------------------------------------------------------------------

describe('(ak) terminalTargetOf: ターミナルの面の上(center・表がターミナル)だけ', () => {
	it('表がターミナルのグループの center → そのタブの id。edge / tabs → null。表が文書 → null', () => {
		const { ws, left, right } = twoColumns();
		const term = newTerminalTab(ws); // 右(フォーカス)に追加して表に
		expect(d.terminalTargetOf(term.workspace, center(right))).toBe(term.tabId);
		expect(d.terminalTargetOf(term.workspace, edge(right, 'right'))).toBeNull();
		expect(d.terminalTargetOf(term.workspace, tabs(right, 0))).toBeNull();
		expect(d.terminalTargetOf(term.workspace, center(left))).toBeNull();
		expect(d.terminalTargetOf(ws, center(right))).toBeNull();
		expect(d.terminalTargetOf(ws, center('g999'))).toBeNull();
	});
});

describe('(ak) treeDropPaths: URI → パス(復号・ssh はリモートのパス)', () => {
	it('file:// は復号したローカルのパス・ssh:// は authority を除いたリモートのパス・複数は順のまま', () => {
		expect(d.treeDropPaths(['file:///Users/a/my%20notes/x%20y.md'])).toEqual(['/Users/a/my notes/x y.md']);
		expect(d.treeDropPaths(['ssh://alice@host.example/srv/notes/%E3%83%A1%E3%83%A2.md'])).toEqual(['/srv/notes/メモ.md']);
		expect(d.treeDropPaths(['file:///Users/a/sub', 'file:///Users/a/b.txt'])).toEqual(['/Users/a/sub', '/Users/a/b.txt']);
		expect(d.treeDropPaths([])).toEqual([]);
	});
	it('closeGroup の守り: 文書を全部外しても twoColumns の形は元の関数で閉じられる(前提の確認)', () => {
		const { ws, left, right } = twoColumns();
		expect(leafOrder(closeGroup(ws, right).tree)).toHaveLength(1);
		// tabsOf の既定はフォーカス中のグループだけなので、左右を足して全部のタブを数える(implementer の指摘・2026-12-04)。
		expect(tabsOf(ws, left).length + tabsOf(ws, right).length).toBe(3);
		expect(Object.keys(ws.tabs)).toHaveLength(3);
	});
});

// ---------------------------------------------------------------------------
// movePanelTo — 契約4 の 3
// ---------------------------------------------------------------------------

describe('契約4 の 3 movePanelTo: 見出しのドラッグで左右の側の index へ', () => {
	// 要件95 の tmux のパネル(既定で右)に合わせて始めの配置から外した(2026-12-06・main の取り込み)。
	// この節は「右が空の既定」からの movePanelTo の index の振る舞いを固定しているので、要件92 の 4 行で導く
	// (side-layout.acceptance.test.ts などと同じ扱い)。tmux の既定の配置は panel-registry.req95.acceptance.test.ts が見る。
	// 要件102 ステージ1(2026-12-10 由谷承認 1): 登録簿に agents(右・既定で表示・tmux の前)が増えたので、tmux と同じく除いて導く。agents の既定の配置は panel-registry.req102.acceptance.test.ts が見る。
	const REGISTRY = panelRegistry(() => true).filter((r) => r.id !== 'sessions'); // 要件111(B・期待は同じ): 要件92 の行だけを見る。前= tmux・agents を除く
	const base = (): SideLayout => defaultSideLayout(REGISTRY);

	it('既定(左 [explorer, recent-files]・右 [])の explorer を右の 0 へ → 右 [explorer]・左 [recent-files]・右 collapsed=false', () => {
		const layout = base();
		const next = movePanelTo(layout, 'explorer', 'right', 0);
		expect(visiblePanels(next, 'right')).toEqual(['explorer']);
		expect(visiblePanels(next, 'left')).toEqual(['recent-files']);
		expect(next.sides.right.collapsed).toBe(false);
		expect(next.hidden).toEqual(layout.hidden);
		expect(next.version).toBe(1);
	});
	it('recent-files を左の 0 へ(同じ側の並べ替え)→ [recent-files, explorer]。自分の前後の index → 同じ並び', () => {
		const layout = base();
		expect(visiblePanels(movePanelTo(layout, 'recent-files', 'left', 0), 'left')).toEqual(['recent-files', 'explorer']);
		expect(visiblePanels(movePanelTo(layout, 'explorer', 'left', 2), 'left')).toEqual(['recent-files', 'explorer']);
		expect(movePanelTo(layout, 'explorer', 'left', 0)).toEqual(layout);
		expect(movePanelTo(layout, 'explorer', 'left', 1)).toEqual(layout);
		expect(movePanelTo(layout, 'recent-files', 'left', 1)).toEqual(layout);
		expect(movePanelTo(layout, 'recent-files', 'left', 2)).toEqual(layout);
	});
	it('右に 2 つ並べて、左のものを間(index 1)へ → 右 [explorer, recent-files, …] の順になる', () => {
		let layout = movePanelTo(base(), 'explorer', 'right', 0);
		layout = movePanelTo(layout, 'find-in-folder', 'right', 1); // hidden のものを右に置くと表示される(movePanel と同じ)
		expect(visiblePanels(layout, 'right')).toEqual(['explorer', 'find-in-folder']);
		const next = movePanelTo(layout, 'recent-files', 'right', 1);
		expect(visiblePanels(next, 'right')).toEqual(['explorer', 'recent-files', 'find-in-folder']);
		expect(visiblePanels(next, 'left')).toEqual([]);
		expect(next.sides.left.collapsed).toBe(true);
	});
	it('index はその側の表示中のパネルの数に丸める。知らない id → 同じ参照', () => {
		const layout = base();
		expect(visiblePanels(movePanelTo(layout, 'explorer', 'right', 99), 'right')).toEqual(['explorer']);
		expect(visiblePanels(movePanelTo(layout, 'explorer', 'left', -5), 'left')).toEqual(['explorer', 'recent-files']);
		expect(movePanelTo(layout, 'nope' as PanelId, 'right', 0)).toBe(layout);
	});
});
