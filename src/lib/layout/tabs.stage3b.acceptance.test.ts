/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— 純関数: 同じファイルを 2 つのグループで開く(契約12 の 1・4・起案時判断 (ad))
 * (unit プロジェクト。group-tree.acceptance.test.ts の (v) の describe を (ad) で改めた分と、新しい規則)
 *
 * (ad)(2026-12-04 由谷決定・第3段b): 第3段a の代案1(v)「別のグループにあればそのタブを表にしてフォーカスを移す」は捨てる。
 * 契約12 の 1 のとおり、同じファイルを別々のグループで開ける(1 つのグループの中では 1 つだけ)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // --- src/lib/layout/tabs.ts(openDocument の規則を改める。型は変えない)---
 * export function openDocument(ws, uri, how, ctx, area?): OpenResult;
 *   // 1. フォーカス中のグループにその URI のタブがあれば、それを表にして 'activated'(契約12 の 1「1 つのグループの中では 1 つだけ」。第2段のまま)
 *   // 2. 無ければ、別のグループにあっても **フォーカス中のグループに開く**('replace' / 'new-tab' の規則はそのまま=isReplaceable / 空のタブ)。
 *   //    ほかのグループ・フォーカスは変えない。結果 'replaced' | 'opened'((ad))
 *   // 3. 'side'(契約8 の 3): 右隣のグループにその URI があれば表にして右隣へフォーカス('activated')。無ければ右隣に 'new-tab' の規則で開く
 *   //    (フォーカス中のグループに同じ URI があっても開く=共有)。右隣が無ければ右へ割ってそのタブを入れる(フォーカス中に同じ URI があっても)。
 *   //    割れなければフォーカス中のグループに 'new-tab'(そこに同じ URI があれば 'activated')
 * export function findDocumentTabInWorkspace(ws, uri);   // そのまま(フォーカス中を先に、次に leafOrder)。openDocument はもう「別のグループ」を見ない
 * export function moveTabToGroup(ws, tabId, groupId);    // 宛先に同じ URI があれば足さず(移すタブは消え)既にあるタブを表に(第3段a の判断 6 のまま。下の判断の記録)
 * export function closeTabs / documentsNeedingConfirmation / documentUris;   // そのまま(同じ URI のタブが複数あっても文書は 1 つ=契約12 の 4)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - **Move to … で宛先に同じ URI があるとき**は第3段a の判断 6 のまま「移すタブは消え、既にあるタブを表にする」。文書は共有なので
 *   消えて失うものは無く(未保存の編集・履歴は文書のもの)、1 つのグループに同じ URI を 2 つ置かない(契約12 の 1)。VS Code も同じ。
 *   代案=移せない(灰色)/ 代案=移して宛先の既存を閉じる(見かけは同じで、タブ id が入れ替わるだけ)
 * - 'side' で右隣に同じ URI があれば 'activated'(右隣へフォーカス)。(ad) は「フォーカス中のグループに開く」の話で、右隣に開く道は
 *   右隣の中で 1 つだけ(契約12 の 1)なので第3段a の規則のまま
 * - 'replace' で表のタブが置き換えられる(clean)なら、別のグループにある URI でも置き換えて開く('replaced')。VS Code のプレビューと同じ。
 *   代案=別のグループにあるときは常に新しいタブ('opened')
 *
 * ## 実装前の見立て(赤の理由)
 * - 今の `openDocument` は `findDocumentTabInWorkspace` が別のグループで見つけると 'activated' でそこへフォーカスを移す((v))→
 *   「フォーカス中のグループに開く」の全件が赤。'side' の「右隣に(フォーカス中にある)A を開く」も赤
 * - closeTabs / documentsNeedingConfirmation / documentUris / moveTabToGroup は今の実装で緑(退行の守り。(ad) の形を純関数で組めるようになるのが新しい)
 */
import { describe, expect, test } from 'vitest';
import { canSplit, focusGroup, leafOrder, neighborGroup, splitGroup, type Size } from './group-tree';
import {
	WORKSPACE_VERSION,
	activeTab,
	closeTabs,
	documentUris,
	documentsNeedingConfirmation,
	emptyWorkspace,
	findDocumentTabInWorkspace,
	moveTabToGroup,
	openDocument,
	planMoveTab,
	type GroupTree,
	type Workspace,
} from './tabs';
import type { ContentContext } from './tab-content';

const clean: ContentContext = { isDirty: () => false };
const dirtyOnly = (...uris: string[]): ContentContext => ({ isDirty: (u) => uris.includes(u) });
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';
const AREA: Size = { width: 1000, height: 600 };

/** 不変条件(group-tree.acceptance.test.ts と同じ)+契約12 の 1「同じ URI は 1 つのグループに 1 つだけ」。 */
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
	const walk = (node: GroupTree, parent: 'row' | 'column' | null) => {
		if (node.type === 'group') return;
		expect(node.direction, 'no nested split in the same direction').not.toBe(parent);
		expect(node.children.length).toBeGreaterThanOrEqual(2);
		for (const child of node.children) walk(child, node.direction);
	};
	walk(ws.tree, null);
}

const urisOf = (ws: Workspace, groupId: string) =>
	ws.groups[groupId].tabs.map((id) => {
		const c = ws.tabs[id].content;
		return c.kind === 'document' ? c.uri : `<${c.kind}>`;
	});
const uriOfActive = (ws: Workspace, groupId: string) => {
	const c = ws.tabs[ws.groups[groupId].active].content;
	return c.kind === 'document' ? c.uri : null;
};
/** URI ごとのタブの数(窓全体。`tabsOf(ws)` はフォーカス中のグループだけなので使わない=implementer の指摘 2026-12-04)。 */
const countOf = (ws: Workspace, uri: string) =>
	Object.values(ws.tabs).filter((t) => t.content.kind === 'document' && t.content.uri === uri).length;

/** A | B(右・フォーカス)。 */
function twoColumns(): { ws: Workspace; left: string; right: string } {
	const ws0 = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws0.focused;
	const split = splitGroup(ws0, left, 'right');
	const ws = openDocument(split.workspace, B, 'replace', clean).workspace;
	return { ws, left, right: split.groupId };
}

/** A | [B, A](右・フォーカス・A が表)= 共有の形。(ad) の openDocument で組む。 */
function shared(): { ws: Workspace; left: string; right: string } {
	const { ws, left, right } = twoColumns();
	const result = openDocument(ws, A, 'new-tab', clean);
	return { ws: result.workspace, left, right };
}

// ---------------------------------------------------------------------------
// 契約12 の 1・(ad) — フォーカス中のグループに開く
// ---------------------------------------------------------------------------

describe('(ad) 確定・契約12 の 1: 別のグループで開いているファイルを開くと、フォーカス中のグループに(共有の)タブができる', () => {
	test("replace: 右(フォーカス)で A(左にある)を開く → 右の表(B・clean)が A に置き換わり 'replaced'。左は変わらず、フォーカスも右のまま", () => {
		const { ws, left, right } = twoColumns();
		const result = openDocument(ws, A, 'replace', clean);
		assertInvariants(result.workspace);
		expect(result.action).toBe('replaced');
		expect(result.workspace.focused).toBe(right);
		expect(result.tabId).toBe(ws.groups[right].active);
		expect(uriOfActive(result.workspace, right)).toBe(A);
		expect(result.workspace.groups[left]).toEqual(ws.groups[left]);
		expect(countOf(result.workspace, A)).toBe(2);
	});

	test("new-tab: 右で A を開く → 右に A のタブが増えて表・'opened'。左は変わらず、フォーカスも右", () => {
		const { ws, left, right } = twoColumns();
		const result = openDocument(ws, A, 'new-tab', clean);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(result.workspace.focused).toBe(right);
		expect(urisOf(result.workspace, right)).toEqual([B, A]);
		expect(uriOfActive(result.workspace, right)).toBe(A);
		expect(result.workspace.groups[left]).toEqual(ws.groups[left]);
		expect(Object.keys(result.workspace.tabs)).toHaveLength(3);
	});

	test("replace で表のタブが未保存なら新しいタブ('opened')。別のグループにあることは関係ない", () => {
		const { ws, right } = twoColumns();
		const result = openDocument(ws, A, 'replace', dirtyOnly(B));
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(urisOf(result.workspace, right)).toEqual([B, A]);
	});

	test('左の A が表でなくても(左の表は C)、右で A を開けば右に A ができ、左の表は C のまま', () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const withC = openDocument(f, C, 'new-tab', clean).workspace; // 左 = [A, C]・表 C
		const backRight = focusGroup(withC, right);
		const result = openDocument(backRight, A, 'new-tab', clean);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(result.workspace.focused).toBe(right);
		expect(uriOfActive(result.workspace, left)).toBe(C);
		expect(uriOfActive(result.workspace, right)).toBe(A);
	});

	test("フォーカス中のグループに同じ URI があれば、それを表にするだけ('activated'・2 つ目は作らない=契約12 の 1 の後半)", () => {
		const { ws, right } = shared(); // 右 = [B, A]・表 A
		const onB = { ...ws, groups: { ...ws.groups, [right]: { ...ws.groups[right], active: ws.groups[right].tabs[0] } } };
		const result = openDocument(onB, A, 'new-tab', clean);
		expect(result.action).toBe('activated');
		expect(uriOfActive(result.workspace, right)).toBe(A);
		expect(Object.keys(result.workspace.tabs)).toHaveLength(3);
		// 表が既に A なら同じ参照
		expect(openDocument(ws, A, 'replace', clean).workspace).toBe(ws);
	});

	test('3 つのグループでも同じファイルを開ける(グループごとに 1 つ)', () => {
		const { ws, left, right } = twoColumns();
		const split = splitGroup(ws, right, 'down');
		const bottom = split.groupId;
		const result = openDocument(split.workspace, A, 'replace', clean); // 下(空)に A
		assertInvariants(result.workspace);
		expect(result.workspace.focused).toBe(bottom);
		expect(uriOfActive(result.workspace, bottom)).toBe(A);
		const onRight = openDocument(focusGroup(result.workspace, right), A, 'new-tab', clean);
		assertInvariants(onRight.workspace);
		expect(countOf(onRight.workspace, A)).toBe(3);
		expect(uriOfActive(onRight.workspace, left)).toBe(A);
	});

	test('findDocumentTabInWorkspace はそのまま(フォーカス中のグループを先に)。共有の形では、フォーカス中のタブを返す', () => {
		const { ws, left, right } = shared();
		expect(findDocumentTabInWorkspace(ws, A)?.groupId).toBe(right);
		expect(findDocumentTabInWorkspace(focusGroup(ws, left), A)?.groupId).toBe(left);
		expect(findDocumentTabInWorkspace(ws, C)).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 3 — 'side' と共有
// ---------------------------------------------------------------------------

describe("契約8 の 3・(ad): 'side' は右隣に開く。右隣に同じ URI があればそれを表に、無ければ(フォーカス中にあっても)右隣に開く", () => {
	test("左(フォーカス)で A(左にある)を side → 右隣に A のタブが増えて右がフォーカス・'opened'。左の A も残る(共有)", () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const result = openDocument(f, A, 'side', clean, AREA);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		expect(result.workspace.focused).toBe(right);
		expect(urisOf(result.workspace, right)).toEqual([B, A]);
		expect(urisOf(result.workspace, left)).toEqual([A]);
		expect(leafOrder(result.workspace.tree)).toHaveLength(2);
	});

	test("右隣に同じ URI があれば表にするだけ('activated'・右隣へフォーカス。第3段a のまま)", () => {
		const { ws, left, right } = twoColumns();
		const f = focusGroup(ws, left);
		const result = openDocument(f, B, 'side', clean, AREA);
		expect(result.action).toBe('activated');
		expect(result.workspace.focused).toBe(right);
		expect(Object.keys(result.workspace.tabs)).toHaveLength(2);
	});

	test('右隣が無ければ右へ割って A を入れる(フォーカス中に A があっても=共有で割る)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		expect(neighborGroup(ws, ws.focused, 'right')).toBeNull();
		const result = openDocument(ws, A, 'side', clean, AREA);
		assertInvariants(result.workspace);
		expect(result.action).toBe('opened');
		const order = leafOrder(result.workspace.tree);
		expect(order).toHaveLength(2);
		expect(result.workspace.focused).toBe(order[1]);
		expect(uriOfActive(result.workspace, order[0])).toBe(A);
		expect(uriOfActive(result.workspace, order[1])).toBe(A);
	});

	test("右隣が無く割れないときはフォーカス中のグループに 'new-tab'。そこに同じ URI があれば 'activated'", () => {
		let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		for (let i = 0; i < 3; i++) ws = splitGroup(ws, ws.focused, 'right').workspace; // 4 列・右端がフォーカス(空)
		ws = openDocument(ws, B, 'replace', clean).workspace;
		expect(canSplit(ws, ws.focused, 'right', AREA)).toBe(false);
		const opened = openDocument(ws, A, 'side', clean, AREA);
		assertInvariants(opened.workspace);
		expect(opened.action).toBe('opened');
		expect(urisOf(opened.workspace, ws.focused)).toEqual([B, A]);
		const again = openDocument(opened.workspace, A, 'side', clean, AREA);
		expect(again.action).toBe('activated');
	});
});

// ---------------------------------------------------------------------------
// 契約11 の 5 — Move to … と共有(判断の記録)
// ---------------------------------------------------------------------------

describe('契約11 の 5・判断の記録: Move to … で宛先に同じ URI があれば足さず、移すタブは消えて既にあるタブが表に(第3段a の判断 6 のまま)', () => {
	test('右の A((ad) で開いた共有のタブ)を左へ → 左の A が表・右から A が消える・タブは 2 つ', () => {
		const { ws, left, right } = shared(); // 左 = [A]・右 = [B, A]
		const movedId = ws.groups[right].active;
		const moved = moveTabToGroup(ws, movedId, left);
		assertInvariants(moved);
		expect(moved.tabs[movedId]).toBeUndefined();
		expect(moved.focused).toBe(left);
		expect(uriOfActive(moved, left)).toBe(A);
		expect(urisOf(moved, right)).toEqual([B]);
		expect(Object.keys(moved.tabs)).toHaveLength(2);
	});

	test('右が A だけのとき左へ移す → 右のグループが閉じ、左の A が表', () => {
		const { ws, left, right } = twoColumns();
		const onlyA = openDocument(ws, A, 'replace', clean).workspace; // 右 = [A]
		const moved = moveTabToGroup(onlyA, onlyA.groups[right].active, left);
		assertInvariants(moved);
		expect(leafOrder(moved.tree)).toEqual([left]);
		expect(urisOf(moved, left)).toEqual([A]);
	});

	test('planMoveTab("right") で右隣に同じ URI がある → moveTabToGroup と同じ結果', () => {
		const { ws, left, right } = shared();
		const f = focusGroup(ws, left);
		const plan = planMoveTab(f, f.groups[left].active, 'right', AREA);
		expect(plan).not.toBeNull();
		expect(plan!.groupId).toBe(right);
		expect(plan!.workspace).toEqual(moveTabToGroup(f, f.groups[left].active, right));
	});
});

// ---------------------------------------------------------------------------
// 契約12 の 4・契約10 の 5 — 閉じる(文書は 1 つ)
// ---------------------------------------------------------------------------

describe('契約12 の 4: 同じ文書のタブが 2 つあるとき、閉じる確認は文書の最後のタブを閉じるときだけ。documentUris は 1 つに数える', () => {
	test('片方だけ閉じる → 確認なし。両方 → その文書を 1 回', () => {
		const { ws, left, right } = shared();
		const leftA = ws.groups[left].active;
		const rightA = ws.groups[right].active;
		const dirty = (u: string) => u === A;
		expect(documentsNeedingConfirmation(ws, [rightA], dirty)).toEqual([]);
		expect(documentsNeedingConfirmation(ws, [leftA], dirty)).toEqual([]);
		expect(documentsNeedingConfirmation(ws, [leftA, rightA], dirty)).toEqual([A]);
	});

	test('片方を closeTabs しても、もう片方のタブはそのまま(文書は残る)。documentUris は A を 1 回だけ', () => {
		const { ws, left, right } = shared();
		expect(documentUris(ws)).toEqual([A, B]);
		const closed = closeTabs(ws, [ws.groups[right].active]);
		assertInvariants(closed);
		expect(urisOf(closed, right)).toEqual([B]);
		expect(urisOf(closed, left)).toEqual([A]);
		expect(documentUris(closed)).toEqual([A, B]);
		expect(activeTab(closed).id).toBe(closed.groups[right].active);
	});
});
