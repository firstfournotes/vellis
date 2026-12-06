/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— workspace store の複数のグループ
 * (契約8 の 3・契約11・契約15 の 1・起案時判断 (v)(ab)。component プロジェクト・実物の `workspace` と `windowState`)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 *
 * ```ts
 * // src/stores/workspace.svelte.ts(追記)
 * area = $state<Size | null>(null);                        // 中央領域の大きさ(MainArea が測って入れる。null=知らない=断らない)
 * splitGroup(direction: SplitDirection): TabId | null;     // フォーカス中のグループを割る(契約11 の 1・2)。canSplit(state, focused, direction, area) が偽 → null で何もしない。
 *                                                          //   新しいグループ(空のタブ)がフォーカス → windowState.currentDocument は null(空のタブ)
 * focusGroup(groupId: GroupId, open?: OpenForTab): Promise<void>;        // フォーカスを移し、そのグループの表のタブの文書を窓の状態へ(覚えた中身・無ければ open)。(ab) selectedTreeUri を外す
 * focusGroupAt(n: number, open?: OpenForTab): Promise<void>;             // Command + N(leafOrder の n 番目)
 * focusNeighbor(direction: NeighborDirection, open?: OpenForTab): Promise<void>;
 * openDocument(doc, how: OpenHow): TabId;                  // 'side' も受ける。要件92 第3段b で改めた(2026-11-30 由谷承認・(ad)): 別のグループにあっても
 *                                                          //   フォーカス中のグループに共有のタブを開く(workspace.shared.wiring.test.ts)
 * moveTabToGroup(tabId: TabId, groupId: GroupId, open?: OpenForTab): Promise<void>;
 * moveTabTo(tabId: TabId, direction: MoveTabDirection, open?: OpenForTab): Promise<void>;   // planMoveTab(state, tabId, direction, area) が null なら何もしない
 * //   (open の既定は activate / close と同じ openForDisplay)
 * reorderTab(tabId: TabId, toIndex: number): void;
 * documentOf(uri: string): DocumentPayload | undefined;   // 覚えた文書(#documents)。TabContent がフォーカス中でないグループの文書を描くのに読む
 * rememberDocument(doc: DocumentPayload): void;           // 覚える(TabContent が開き直した文書・テストの用意)
 * resizeSplit(path: TreePath, index: number, deltaPx: number, nodePx: number): void;
 * equalizeSplit(path: TreePath, index: number): void;
 * ```
 * - フォーカスが別のグループへ移るとき(focusGroup / 'side' / (v) / moveTab… / 最後のタブを閉じてグループが消える)は、第2段のタブの
 *   切り替えと同じく元の表のタブを `#leave` し(表示の控え・下書き)、新しいフォーカスの表のタブを `#showActive` する
 * - `activate(tabId)` は別のグループのタブでもよい(activateTab がフォーカスも移す=タブのクリック)
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - 中央領域の大きさは store に 1 つ持つ(`area`)。MainArea が ResizeObserver で入れ、メニュー(View ▸ Split …)と右クリックの判定の両方が同じ値を見る
 * - フォーカスの移動で (ab) の「Explorer の選択」は `windowState.selectedUri`(= selectedTreeUri ?? currentDocument.uri)で自然に追従する。
 *   store は selectedTreeUri を null にして、フォルダの行の選択を解く(文書を開いたときと同じ扱い=要件60 (a))
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { workspace } from './workspace.svelte';
import { windowState, type DocumentPayload } from './window-state.svelte';
import { activeTab, emptyWorkspace, type Workspace } from '$lib/layout/tabs';
import { leafOrder, nodeAt } from '$lib/layout/group-tree';

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const C = `${ROOT}/c.md`;
const doc = (uri: string): DocumentPayload => ({ uri, content: `# ${uri}\n`, modified: 1 });
const opens: string[] = [];
const open = async (uri: string) => {
	opens.push(uri);
	return doc(uri);
};
const groupsOf = (ws: Workspace) => leafOrder(ws.tree);
const uriOfActive = (ws: Workspace, groupId: string) => {
	const c = ws.tabs[ws.groups[groupId].active].content;
	return c.kind === 'document' ? c.uri : null;
};

beforeEach(() => {
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	workspace.area = null;
	opens.length = 0;
});

afterEach(() => {
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	workspace.area = null;
});

/** A を開き、右へ割って B を開く(右=フォーカス)。 */
function twoColumns(): { left: string; right: string } {
	workspace.openDocument(doc(A), 'replace');
	const left = workspace.state.focused;
	const made = workspace.splitGroup('right');
	expect(made).not.toBeNull();
	const right = workspace.state.focused;
	workspace.openDocument(doc(B), 'replace');
	return { left, right };
}

describe('契約11 の 1・2: splitGroup は新しい空のグループを作ってフォーカスし、窓の今の文書を外す', () => {
	it('右へ割る → 2 グループ・新しい方がフォーカス・currentDocument は null。元の A は覚えている', async () => {
		workspace.openDocument(doc(A), 'replace');
		const g1 = workspace.state.focused;
		const tabId = workspace.splitGroup('right');
		expect(tabId).not.toBeNull();
		expect(groupsOf(workspace.state)).toHaveLength(2);
		expect(workspace.state.focused).not.toBe(g1);
		expect(workspace.activeTabId).toBe(tabId);
		expect(windowState.currentDocument).toBeNull();
		await workspace.focusGroup(g1, open);
		expect(windowState.currentDocument?.uri).toBe(A);
		expect(opens, 'A comes back from the remembered contents, not from disk').toEqual([]);
	});

	it('area が狭ければ null で何もしない(1000 × 600 で 5 列目)。area が null なら断らない', () => {
		workspace.openDocument(doc(A), 'replace');
		workspace.area = { width: 1000, height: 600 };
		for (let i = 0; i < 3; i++) expect(workspace.splitGroup('right')).not.toBeNull();
		const before = workspace.state;
		expect(workspace.splitGroup('right')).toBeNull();
		expect(workspace.state).toBe(before);
		workspace.area = null;
		expect(workspace.splitGroup('right')).not.toBeNull();
	});
});

describe('契約11 の 6・契約15 の 1: フォーカスの移動で窓の今の文書がフォーカス中のグループの表のタブに合う', () => {
	it('focusGroup: 左へ → A、右へ → B。覚えた中身を使い、開き直さない', async () => {
		const { left, right } = twoColumns();
		expect(windowState.currentDocument?.uri).toBe(B);
		await workspace.focusGroup(left, open);
		expect(workspace.state.focused).toBe(left);
		expect(windowState.currentDocument?.uri).toBe(A);
		await workspace.focusGroup(right, open);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(opens).toEqual([]);
	});

	it('focusGroupAt(1) / (2)・focusNeighbor("left" / "right")。範囲外・隣なしは何もしない', async () => {
		const { left, right } = twoColumns();
		await workspace.focusGroupAt(1, open);
		expect(workspace.state.focused).toBe(left);
		await workspace.focusGroupAt(2, open);
		expect(workspace.state.focused).toBe(right);
		await workspace.focusGroupAt(5, open);
		expect(workspace.state.focused).toBe(right);
		await workspace.focusNeighbor('left', open);
		expect(workspace.state.focused).toBe(left);
		expect(windowState.currentDocument?.uri).toBe(A);
		await workspace.focusNeighbor('left', open);
		expect(workspace.state.focused).toBe(left);
		await workspace.focusNeighbor('above', open);
		expect(workspace.state.focused).toBe(left);
	});

	it('(ab) 確定: フォーカスが移ると Explorer の選択(selectedUri)はそのグループの今のタブのファイルになる(フォルダの選択は解く)', async () => {
		const { left } = twoColumns();
		windowState.selectTreeItem(`${ROOT}/sub`);
		expect(windowState.selectedUri).toBe(`${ROOT}/sub`);
		await workspace.focusGroup(left, open);
		expect(windowState.selectedTreeUri).toBeNull();
		expect(windowState.selectedUri).toBe(A);
	});

	it('覚えていない文書(reload の復元の後など)は open で読み直す', async () => {
		const { left } = twoColumns();
		const restored = workspace.state;
		workspace.load(restored); // 覚えた中身を捨てる
		windowState.clearDocument();
		await workspace.focusGroup(left, open);
		expect(opens).toEqual([A]);
		expect(windowState.currentDocument?.uri).toBe(A);
	});

	it('activate(別のグループのタブ) はフォーカスも移す(タブのクリック)', async () => {
		const { left } = twoColumns();
		const a = workspace.state.groups[left].active;
		await workspace.activate(a, open);
		expect(workspace.state.focused).toBe(left);
		expect(windowState.currentDocument?.uri).toBe(A);
	});
});

describe('契約8 の 3・(ad) 確定(第3段b で (v) を改めた): 開く宛先', () => {
	it("'side': 右隣が無ければ右へ割って開く。右隣があればそこへ", () => {
		workspace.openDocument(doc(A), 'replace');
		const g1 = workspace.state.focused;
		const sideTab = workspace.openDocument(doc(B), 'side');
		expect(groupsOf(workspace.state)).toHaveLength(2);
		expect(workspace.state.focused).not.toBe(g1);
		expect(workspace.activeTabId).toBe(sideTab);
		expect(windowState.currentDocument?.uri).toBe(B);
		// 左へ戻って 'side' → 右のグループに新しいタブ
		workspace.state = { ...workspace.state, focused: g1 };
		workspace.openDocument(doc(C), 'side');
		expect(groupsOf(workspace.state)).toHaveLength(2);
		const right = groupsOf(workspace.state)[1];
		expect(workspace.state.focused).toBe(right);
		expect(workspace.state.groups[right].tabs).toHaveLength(2);
		expect(uriOfActive(workspace.state, right)).toBe(C);
	});

	// 要件92 第3段b で改めた(2026-11-30 由谷承認・(ad)): (v)「左の A が表になりフォーカスも左」は捨て、右に共有のタブを開く。
	it('(ad): 右で A(左にある)を new-tab で開く → 右に A のタブが増えて表・フォーカスは右のまま・左は変わらない。windowState は A', () => {
		const { left, right } = twoColumns();
		const leftBefore = workspace.state.groups[left];
		const before = Object.keys(workspace.state.tabs).length;
		const tabId = workspace.openDocument(doc(A), 'new-tab');
		expect(workspace.state.focused).toBe(right);
		expect(workspace.state.groups[right].active).toBe(tabId);
		expect(uriOfActive(workspace.state, right)).toBe(A);
		expect(workspace.state.groups[left]).toEqual(leftBefore);
		expect(Object.keys(workspace.state.tabs)).toHaveLength(before + 1);
		expect(windowState.currentDocument?.uri).toBe(A);
	});
});

describe('契約11 の 5・契約7 の 5: 移す・並べ替える・比率', () => {
	it('moveTabToGroup: 右の B を左へ → 右が消え、フォーカスは左、B が表', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		await workspace.moveTabToGroup(b, left, open);
		expect(groupsOf(workspace.state)).toEqual([left]);
		expect(workspace.state.focused).toBe(left);
		expect(workspace.activeTabId).toBe(b);
		expect(windowState.currentDocument?.uri).toBe(B);
	});

	it('moveTabTo("right"): 左の A を右へ(隣がある)→ 右は [B, A]・A が表。隣が無く唯一のタブなら何もしない', async () => {
		const { left, right } = twoColumns();
		const a = workspace.state.groups[left].active;
		const b = workspace.state.groups[right].active;
		await workspace.moveTabTo(a, 'right', open);
		expect(groupsOf(workspace.state)).toEqual([right]);
		expect(workspace.state.groups[right].tabs).toEqual([b, a]);
		expect(workspace.activeTabId).toBe(a);
		expect(windowState.currentDocument?.uri).toBe(A);
		// 唯一のタブで隣が無い
		workspace.load(emptyWorkspace());
		windowState.clearDocument();
		workspace.openDocument(doc(C), 'replace');
		const before = workspace.state;
		await workspace.moveTabTo(workspace.activeTabId, 'right', open);
		await workspace.moveTabTo(workspace.activeTabId, 'below', open);
		expect(workspace.state).toBe(before);
	});

	it('moveTabTo("below") でタブが 2 つあれば下へ割って移す', async () => {
		workspace.openDocument(doc(A), 'replace');
		workspace.openDocument(doc(B), 'new-tab');
		const b = workspace.activeTabId;
		await workspace.moveTabTo(b, 'below', open);
		expect(groupsOf(workspace.state)).toHaveLength(2);
		const tree = workspace.state.tree;
		expect(tree.type === 'split' && tree.direction).toBe('column');
		expect(workspace.activeTabId).toBe(b);
		expect(windowState.currentDocument?.uri).toBe(B);
	});

	it('reorderTab は並びだけ変える。resizeSplit / equalizeSplit は木の比率を変える', () => {
		workspace.openDocument(doc(A), 'replace');
		const a = workspace.activeTabId;
		workspace.openDocument(doc(B), 'new-tab');
		const b = workspace.activeTabId;
		workspace.reorderTab(b, 0);
		expect(workspace.state.groups[workspace.state.focused].tabs).toEqual([b, a]);
		expect(workspace.activeTabId).toBe(b);
		workspace.splitGroup('right');
		workspace.resizeSplit([], 0, 100, 1000);
		const sizes = () => {
			const node = nodeAt(workspace.state.tree, []);
			return node?.type === 'split' ? node.sizes : [];
		};
		expect(sizes()[0]).toBeCloseTo(0.6, 9);
		workspace.equalizeSplit([], 0);
		expect(sizes()).toEqual([0.5, 0.5]);
	});
});

describe('契約15 の 1: フォーカス中でないグループの文書も store が覚えていて、TabContent が読める(documentOf)', () => {
	it('split → focusGroup の往復の後、両方のグループの文書が documentOf にある。今の文書はフォーカス中のもの', async () => {
		const { left, right } = twoColumns();
		expect(workspace.documentOf(A)?.uri).toBe(A);
		expect(workspace.documentOf(B)?.uri).toBe(B);
		await workspace.focusGroup(left, open);
		expect(workspace.documentOf(B)?.uri).toBe(B);
		expect(windowState.currentDocument?.uri).toBe(A);
		await workspace.focusGroup(right, open);
		expect(workspace.documentOf(A)?.uri).toBe(A);
		expect(windowState.currentDocument?.uri).toBe(B);
	});

	it('rememberDocument で覚えた文書は documentOf で読め、focusGroup で開き直さない', async () => {
		const { left } = twoColumns();
		const restored = workspace.state;
		workspace.load(restored);
		windowState.clearDocument();
		expect(workspace.documentOf(A)).toBeUndefined();
		workspace.rememberDocument(doc(A));
		await workspace.focusGroup(left, open);
		expect(opens).toEqual([]);
		expect(windowState.currentDocument?.uri).toBe(A);
	});

	it('タブを閉じて、どのタブも表示しなくなった文書の覚えは捨てる', async () => {
		const { right } = twoColumns();
		const b = workspace.state.groups[right].active;
		await workspace.close([b], open);
		expect(workspace.documentOf(B)).toBeUndefined();
		expect(workspace.documentOf(A)?.uri).toBe(A);
	});
});

describe('契約10 の 1: 最後のタブを閉じるとグループも閉じ、フォーカスと今の文書が隣へ移る', () => {
	it('右(B 1 つ・フォーカス)を閉じる → グループ 1 つ・フォーカス左・currentDocument は A', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		await workspace.close([b], open);
		expect(groupsOf(workspace.state)).toEqual([left]);
		expect(workspace.state.focused).toBe(left);
		expect(windowState.currentDocument?.uri).toBe(A);
		expect(activeTab(workspace.state).content).toEqual({ kind: 'document', uri: A });
	});

	it('表でないグループの最後のタブを閉じてもフォーカスと今の文書は変わらない', async () => {
		const { left, right } = twoColumns();
		const a = workspace.state.groups[left].active;
		await workspace.close([a], open);
		expect(groupsOf(workspace.state)).toEqual([right]);
		expect(workspace.state.focused).toBe(right);
		expect(windowState.currentDocument?.uri).toBe(B);
	});
});
