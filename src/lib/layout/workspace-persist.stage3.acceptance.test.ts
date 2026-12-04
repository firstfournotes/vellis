/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md)— reload の復元(契約19 の 1・AC-92-16)の複数のグループの分
 * (unit プロジェクト)
 *
 * 第2段の `workspace-persist.ts` は木の形を受け入れるが、比率(sizes)は書いてある値のまま返す。第3段a では木の不変条件
 * (同じ向きは平ら・和が 1・子 1 つの split は無い=`group-tree.ts` の normalizeTree)を保存値にも当てて、少し壊れた値を正して受け入れる。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - `parseWorkspaceSnapshot` は木を `normalizeTree` に通して返す(sizes の和を 1 に・同じ向きの入れ子を平らに・子 1 つの split を外す)。
 *   sizes が非数・0 以下・長さ違いの split も捨てずに等分で受け入れる(第2段の「正の数でなければ null」をやめる)
 * - 葉の集合と groups の集合が違う・知らない形は今までどおり null(既定で始める=契約19 の 3)
 * - `splitGroup` / `resizeSplit` / `closeGroup` / `moveTabToGroup` で作った Workspace は serialize → parse でそのまま戻る(木・比率・フォーカス・表のタブ)
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - 壊れた sizes は等分で受け入れる(木とタブは残す)。契約19 の 3「部分的に壊れた値は正して受け入れる」の読み。代案=木ごと捨てて既定
 */
import { describe, expect, test } from 'vitest';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';
import { closeGroup, leafOrder, moveTabToGroup, resizeSplit, splitGroup } from './group-tree';
import { emptyWorkspace, openDocument, type Workspace } from './tabs';

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';

function threeGroups(): Workspace {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const left = ws.focused;
	const r = splitGroup(ws, left, 'right');
	ws = openDocument(r.workspace, B, 'replace', clean).workspace;
	const d = splitGroup(ws, r.groupId, 'down');
	ws = openDocument(d.workspace, C, 'replace', clean).workspace;
	ws = resizeSplit(ws, [], 0, 100, 1000); // 0.6 / 0.4
	ws = resizeSplit(ws, [1], 0, -60, 600); // 0.4 / 0.6
	return ws;
}

const roundTrip = (ws: Workspace) => parseWorkspaceSnapshot(serializeWorkspaceSnapshot(ws, {}));

describe('契約19 の 1・AC-92-16: 複数のグループの木・比率・フォーカス・表のタブが reload の前後で一致する', () => {
	test('3 つのグループ(入れ子・比率を変えた)の往復', () => {
		const ws = threeGroups();
		const snap = roundTrip(ws);
		expect(snap).not.toBeNull();
		expect(snap!.workspace.tree).toEqual(ws.tree);
		expect(snap!.workspace.groups).toEqual(ws.groups);
		expect(snap!.workspace.focused).toBe(ws.focused);
		expect(snap!.workspace.tabs).toEqual(ws.tabs);
		expect(snap!.workspace.nextId).toBe(ws.nextId);
	});

	test('グループを閉じた後・タブを移した後の木も往復する', () => {
		const ws = threeGroups();
		const [left, right, bottom] = leafOrder(ws.tree);
		const closed = closeGroup(ws, right);
		expect(roundTrip(closed)!.workspace).toEqual(closed);
		const moved = moveTabToGroup(ws, ws.groups[bottom].active, left);
		expect(roundTrip(moved)!.workspace).toEqual(moved);
	});

	test('フォーカスは表でないグループのままでも戻る(leaves[0] に落とさない)', () => {
		const ws = threeGroups();
		const [, right] = leafOrder(ws.tree);
		const focusedRight: Workspace = { ...ws, focused: right };
		expect(roundTrip(focusedRight)!.workspace.focused).toBe(right);
	});
});

describe('契約19 の 3: 少し壊れた木は正して受け入れる(normalizeTree と同じ規則)', () => {
	const base = () => {
		const ws = threeGroups();
		return JSON.parse(serializeWorkspaceSnapshot(ws, {})) as { version: 1; workspace: Workspace; scroll: Record<string, number> };
	};

	test('sizes の和が 1 でない → 割合で 1 に', () => {
		const snap = base();
		if (snap.workspace.tree.type !== 'split') throw new Error('split expected');
		snap.workspace.tree.sizes = [3, 1];
		const parsed = parseWorkspaceSnapshot(JSON.stringify(snap));
		expect(parsed).not.toBeNull();
		expect(parsed!.workspace.tree.type === 'split' ? parsed!.workspace.tree.sizes : []).toEqual([0.75, 0.25]);
	});

	test('sizes が 0・負・長さ違い → 等分で受け入れる(null にしない)', () => {
		for (const sizes of [[0, 1], [-1, 2], [1], [0.5, 0.25, 0.25]]) {
			const snap = base();
			if (snap.workspace.tree.type !== 'split') throw new Error('split expected');
			snap.workspace.tree.sizes = sizes;
			const parsed = parseWorkspaceSnapshot(JSON.stringify(snap));
			expect(parsed, `sizes ${JSON.stringify(sizes)} is accepted`).not.toBeNull();
			expect(parsed!.workspace.tree.type === 'split' ? parsed!.workspace.tree.sizes : []).toEqual([0.5, 0.5]);
			expect(Object.keys(parsed!.workspace.groups)).toHaveLength(3);
		}
	});

	test('同じ向きの入れ子は平らに・子 1 つの split はその子に', () => {
		const snap = base();
		const [left, right, bottom] = leafOrder(snap.workspace.tree);
		snap.workspace.tree = {
			type: 'split',
			direction: 'row',
			children: [
				{ type: 'split', direction: 'row', children: [{ type: 'group', group: left }], sizes: [1] },
				{ type: 'split', direction: 'row', children: [{ type: 'group', group: right }, { type: 'group', group: bottom }], sizes: [0.5, 0.5] },
			],
			sizes: [0.5, 0.5],
		};
		const parsed = parseWorkspaceSnapshot(JSON.stringify(snap));
		expect(parsed).not.toBeNull();
		expect(parsed!.workspace.tree).toEqual({
			type: 'split',
			direction: 'row',
			children: [{ type: 'group', group: left }, { type: 'group', group: right }, { type: 'group', group: bottom }],
			sizes: [0.5, 0.25, 0.25],
		});
	});

	test('葉の集合と groups が違う・知らない形は今までどおり null', () => {
		const snap = base();
		const [left] = leafOrder(snap.workspace.tree);
		snap.workspace.tree = { type: 'group', group: left };
		expect(parseWorkspaceSnapshot(JSON.stringify(snap))).toBeNull();
		const bad = base();
		(bad.workspace.tree as unknown as { type: string }).type = 'grid';
		expect(parseWorkspaceSnapshot(JSON.stringify(bad))).toBeNull();
	});
});
