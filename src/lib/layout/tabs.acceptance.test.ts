/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— タブの純関数(契約7・8・10・12 の 4・17 の 2・3・20・AC-92-6・14・17・19)
 * (unit プロジェクト。グループ 1 つの範囲=第2段。分割・グループの木・グループ間の移動は第3段)
 *
 * 中央領域の形(Workspace)は JSON にできる純粋なデータで、操作は「データを受けて新しいデータを返す」純関数
 * (設計記録 docs/layout-architecture.md §1・§3.2)。部品(TabStrip / MainArea)と store はこれを描く・呼ぶだけ。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- 新規 src/lib/layout/tabs.ts ---
 * import type { ContentContext, TabContent } from './tab-content';
 * export type TabId = string;
 * export type GroupId = string;
 * export interface Tab { id: TabId; content: TabContent }
 * export interface Group { id: GroupId; tabs: TabId[]; active: TabId }
 * export type GroupTree =
 *   | { type: 'group'; group: GroupId }
 *   | { type: 'split'; direction: 'row' | 'column'; children: GroupTree[]; sizes: number[] };  // 第3段
 * export interface Workspace {
 *   version: 1;
 *   tree: GroupTree;
 *   groups: Record<GroupId, Group>;
 *   tabs: Record<TabId, Tab>;
 *   focused: GroupId;
 *   /** 次に振る id の番号(タブ・グループで 1 つの通し番号)。閉じた id は再利用しない。 *\/
 *   nextId: number;
 * }
 * export const WORKSPACE_VERSION = 1;
 * export type OpenHow = 'replace' | 'new-tab';            // 第3段で 'side'(Option + クリック)を足す
 * export type OpenAction = 'activated' | 'replaced' | 'opened';
 * export interface OpenResult { workspace: Workspace; tabId: TabId; action: OpenAction }
 * export type CloseScope = 'this' | 'others' | 'to-the-right' | 'all';
 *
 * export function emptyWorkspace(): Workspace;            // グループ 1 つ・空のタブ 1 つ・そのグループがフォーカス
 * export function focusedGroup(ws: Workspace): Group;
 * export function activeTab(ws: Workspace): Tab;          // フォーカス中のグループの表のタブ(=今のタブ)
 * export function tabsOf(ws: Workspace, groupId?: GroupId): Tab[];   // 省略=フォーカス中のグループ。並びの順
 * export function findDocumentTab(ws: Workspace, groupId: GroupId, uri: string): Tab | undefined;
 *
 * // 契約8 の 1・2・6(フォーカス中のグループに開く):
 * //   - その URI のタブがグループにあれば表にする → 'activated'(how に関係なく。同じグループに同じ URI のタブは 2 つ作らない)
 * //   - how='replace': 今のタブが置き換えてよい(isReplaceable=空・未保存でない文書)なら中身を差し替える → 'replaced'
 * //     (タブの id はそのまま)。置き換えてはいけない(未保存・要件76 の種類)なら今のタブの右隣に新しいタブ → 'opened'
 * //   - how='new-tab': 今のタブの右隣に新しいタブ → 'opened'。ただし今のタブが空なら置き換える → 'replaced'
 * //   - 開いた / 置き換えたタブが表になる
 * export function openDocument(ws: Workspace, uri: string, how: OpenHow, ctx: ContentContext): OpenResult;
 * // 契約17 の 2(File ▸ New Tab): 今のタブの右隣に空のタブを作り表にする(今のタブが空でも作る)
 * export function newEmptyTab(ws: Workspace): { workspace: Workspace; tabId: TabId };
 * export function activateTab(ws: Workspace, tabId: TabId): Workspace;      // 知らない id → そのまま
 * export function nextTab(ws: Workspace): Workspace;                         // 契約7 の 4: 同じグループの次(端で巡る)
 * export function previousTab(ws: Workspace): Workspace;
 * export function moveTab(ws: Workspace, tabId: TabId, delta: -1 | 1): Workspace;   // 契約7 の 5 Move Left / Right。端はそのまま
 * // 契約10 の 1・3: 閉じる対象。'this'=そのタブ・'others'=そのタブ以外・'to-the-right'=そのタブより右・'all'=そのグループ全部。知らない id → []
 * export function tabsToClose(ws: Workspace, scope: CloseScope, tabId: TabId): TabId[];
 * // 契約10 の 1・4: 閉じる。表のタブを閉じたら右隣(無ければ左隣)が表に。グループの最後のタブを閉じたら
 * //   (グループが 1 つしか無ければ)新しい空のタブを 1 つ作って残す
 * export function closeTabs(ws: Workspace, tabIds: TabId[]): Workspace;
 * export function closeTab(ws: Workspace, tabId: TabId): Workspace;          // = closeTabs(ws, [tabId])
 * // 契約10 の 5・12 の 4・20 の 2: 閉じる前に確認する文書の URI(重複なし・閉じるタブの並びの順)。
 * //   未保存で、かつ閉じた後にその文書を表示するタブが残らないものだけ(その文書の最後のタブを閉じるときだけ)
 * export function documentsNeedingConfirmation(ws: Workspace, closing: TabId[], isDirty: (uri: string) => boolean): string[];
 * // AC-92-19: この窓のタブが開いている URI の集合(重複なし・文字列の昇順)。Rust の retain_documents に渡す
 * export function documentUris(ws: Workspace): string[];
 * // 契約17 の 3(Move Tab to New Window): new_window の引数と、元のタブを閉じた後の Workspace。root が無い('' / null)→ null。
 * //   空のタブなら path は null(root だけの新しい窓)
 * export function planMoveTabToNewWindow(ws: Workspace, tabId: TabId, rootUri: string | null): { path: string | null; root: string; workspace: Workspace } | null;
 * ```
 *
 * どの関数も入力を変えない(新しい値を返す)。
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 新しいタブの置き場=今のタブの右隣(要件62 契約4「今のタブの右隣」の慣例をそのまま。末尾ではない)
 * - how='new-tab' で今のタブが空なら、空のタブを残さず置き換える(Command + T の直後の Command + クリックで空のタブが
 *   取り残されないため)。契約8 の 2 の「新しいタブで開く」は「今のタブを置き換えない」の意味に読む
 * - 'new-tab' でも同じ URI がグループにあれば表にするだけ(AC-92-6「同じグループに同じ URI のタブは 2 つできない」)
 * - 表のタブを含む複数を閉じたとき、新しい表=閉じた表の右で最初に残るタブ、無ければ左で最後に残るタブ(契約10 の 4 の拡張)
 * - 閉じたタブの id は再利用しない(`nextId` を進めるだけ)。復元(sessionStorage)の scroll の鍵が別のタブに付かないため
 * - 契約7 の 4 の切り替えは端で巡る(今の AppKit の selectNextTab と同じ)
 */
import { describe, expect, test } from 'vitest';
import type { ContentContext, TabContent } from './tab-content';
import {
	WORKSPACE_VERSION,
	activateTab,
	activeTab,
	closeTab,
	closeTabs,
	documentUris,
	documentsNeedingConfirmation,
	emptyWorkspace,
	findDocumentTab,
	focusedGroup,
	moveTab,
	newEmptyTab,
	nextTab,
	openDocument,
	planMoveTabToNewWindow,
	previousTab,
	tabsOf,
	tabsToClose,
	type Group,
	type Workspace,
} from './tabs';

const clean: ContentContext = { isDirty: () => false };
const dirtyOnly = (...uris: string[]): ContentContext => ({ isDirty: (u) => uris.includes(u) });

const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const C = 'file:///Users/a/notes/c.md';
const D = 'file:///Users/a/notes/d.md';
const ROOT = 'file:///Users/a/notes';

/** 不変条件(設計記録 §3.2): 各タブはちょうど 1 つのグループに 1 回・active はそのグループのタブ・focused は存在するグループ・同じグループに同じ URI は 1 つ。 */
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
	for (const id of Object.keys(ws.tabs)) {
		expect(seen.get(id), `tab ${id} is referenced exactly once`).toBe(1);
	}
	const ids = [...Object.keys(ws.tabs), ...Object.keys(ws.groups)];
	expect(new Set(ids).size, 'tab and group ids are distinct').toBe(ids.length);
}

const frozen = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const uriOf = (ws: Workspace, id: string): string | null => {
	const content: TabContent = ws.tabs[id].content;
	return content.kind === 'document' ? content.uri : null;
};
const urisInOrder = (ws: Workspace): (string | null)[] => tabsOf(ws).map((t) => (t.content.kind === 'document' ? t.content.uri : null));

/** A・B・C を順に開いた(表=C)Workspace。 */
function threeDocs(): Workspace {
	let ws = emptyWorkspace();
	ws = openDocument(ws, A, 'replace', clean).workspace;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	ws = openDocument(ws, C, 'new-tab', clean).workspace;
	return ws;
}

// ---------------------------------------------------------------------------
// 既定(契約10 の 1・契約19 の 3)
// ---------------------------------------------------------------------------

describe('emptyWorkspace: グループ 1 つ・空のタブ 1 つ', () => {
	test('グループ 1 つ・空のタブ 1 つ・そのグループがフォーカス・木は葉 1 つ', () => {
		const ws = emptyWorkspace();
		assertInvariants(ws);
		expect(Object.keys(ws.groups)).toHaveLength(1);
		expect(Object.keys(ws.tabs)).toHaveLength(1);
		expect(ws.tree).toEqual({ type: 'group', group: ws.focused });
		expect(activeTab(ws).content).toEqual({ kind: 'empty' });
		expect(focusedGroup(ws).active).toBe(activeTab(ws).id);
		expect(Number.isInteger(ws.nextId) && ws.nextId >= 1).toBe(true);
	});

	test('呼ぶたびに新しい値(共有しない)', () => {
		const a = emptyWorkspace();
		const b = emptyWorkspace();
		expect(a).not.toBe(b);
		expect(a).toEqual(b);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 1 — ツリーなどのクリック(置き換える)
// ---------------------------------------------------------------------------

describe('契約8 の 1: クリック(replace)は今のタブを置き換える。未保存なら新しいタブ。同じ URI があれば表にする', () => {
	test('空のタブに開く → 置き換え(タブの id はそのまま・数は 1)', () => {
		const ws = emptyWorkspace();
		const before = activeTab(ws).id;
		const { workspace, tabId, action } = openDocument(ws, A, 'replace', clean);
		assertInvariants(workspace);
		expect(action).toBe('replaced');
		expect(tabId).toBe(before);
		expect(urisInOrder(workspace)).toEqual([A]);
		expect(activeTab(workspace).content).toEqual({ kind: 'document', uri: A });
	});

	test('保存済みの文書の上に開く → 置き換え(タブは増えない)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const id = activeTab(ws).id;
		const { workspace, tabId, action } = openDocument(ws, B, 'replace', clean);
		assertInvariants(workspace);
		expect(action).toBe('replaced');
		expect(tabId).toBe(id);
		expect(urisInOrder(workspace)).toEqual([B]);
	});

	test('未保存の文書の上に開く → 置き換えず右隣に新しいタブ(AC-92-6)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const aId = activeTab(ws).id;
		const { workspace, tabId, action } = openDocument(ws, B, 'replace', dirtyOnly(A));
		assertInvariants(workspace);
		expect(action).toBe('opened');
		expect(tabId).not.toBe(aId);
		expect(urisInOrder(workspace)).toEqual([A, B]);
		expect(activeTab(workspace).id).toBe(tabId);
		expect(uriOf(workspace, aId)).toBe(A);
	});

	test('同じ URI のタブがグループにあれば、それを表にするだけ(2 つ目は作らない)', () => {
		const ws = threeDocs();
		const aId = tabsOf(ws)[0].id;
		const { workspace, tabId, action } = openDocument(ws, A, 'replace', clean);
		assertInvariants(workspace);
		expect(action).toBe('activated');
		expect(tabId).toBe(aId);
		expect(urisInOrder(workspace)).toEqual([A, B, C]);
		expect(activeTab(workspace).id).toBe(aId);
	});

	test('今の文書をもう一度開く(同じ URI)→ activated で何も増えない', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const { workspace, action } = openDocument(ws, A, 'replace', dirtyOnly(A));
		expect(action).toBe('activated');
		expect(workspace).toEqual(ws);
	});

	test('新しいタブは今のタブの右隣(末尾ではない)', () => {
		let ws = threeDocs();
		ws = activateTab(ws, tabsOf(ws)[0].id); // 表=A
		const { workspace } = openDocument(ws, D, 'replace', dirtyOnly(A));
		expect(urisInOrder(workspace)).toEqual([A, D, B, C]);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 2 — Command + クリック・Open in New Tab(新しいタブ)
// ---------------------------------------------------------------------------

describe('契約8 の 2: new-tab は今のタブを置き換えず右隣に開く', () => {
	test('保存済みの文書の上でも新しいタブ(今のタブは残る)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const { workspace, action } = openDocument(ws, B, 'new-tab', clean);
		assertInvariants(workspace);
		expect(action).toBe('opened');
		expect(urisInOrder(workspace)).toEqual([A, B]);
		expect(uriOf(workspace, activeTab(workspace).id)).toBe(B);
	});

	test('今のタブが空なら置き換える(空のタブを取り残さない=判断の記録)', () => {
		const ws = emptyWorkspace();
		const { workspace, action } = openDocument(ws, A, 'new-tab', clean);
		expect(action).toBe('replaced');
		expect(urisInOrder(workspace)).toEqual([A]);
	});

	test('同じ URI がグループにあれば表にするだけ(2 つ目は作らない)', () => {
		const ws = threeDocs();
		const { workspace, action, tabId } = openDocument(ws, B, 'new-tab', clean);
		expect(action).toBe('activated');
		expect(urisInOrder(workspace)).toEqual([A, B, C]);
		expect(activeTab(workspace).id).toBe(tabId);
		expect(uriOf(workspace, tabId)).toBe(B);
	});

	test('右隣に入る(表が先頭でも末尾でも)', () => {
		let ws = threeDocs();
		ws = activateTab(ws, tabsOf(ws)[0].id);
		expect(urisInOrder(openDocument(ws, D, 'new-tab', clean).workspace)).toEqual([A, D, B, C]);
		ws = activateTab(ws, tabsOf(ws)[2].id);
		expect(urisInOrder(openDocument(ws, D, 'new-tab', clean).workspace)).toEqual([A, B, C, D]);
	});

	test('入力は変えない', () => {
		const ws = threeDocs();
		const snapshot = frozen(ws);
		openDocument(ws, D, 'new-tab', clean);
		openDocument(ws, D, 'replace', dirtyOnly(C));
		expect(ws).toEqual(snapshot);
	});
});

// ---------------------------------------------------------------------------
// 契約17 の 2 — File ▸ New Tab
// ---------------------------------------------------------------------------

describe('契約17 の 2((s) 確定): New Tab は空のタブを今のタブの右隣に作って表にする', () => {
	test('文書のタブの右隣に空のタブ', () => {
		let ws = threeDocs();
		ws = activateTab(ws, tabsOf(ws)[1].id); // 表=B
		const { workspace, tabId } = newEmptyTab(ws);
		assertInvariants(workspace);
		expect(urisInOrder(workspace)).toEqual([A, B, null, C]);
		expect(activeTab(workspace).id).toBe(tabId);
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'empty' });
	});

	test('今のタブが空でも、もう 1 つ作る(Command + T を 2 回押せば 2 つ)', () => {
		const ws = emptyWorkspace();
		const once = newEmptyTab(ws).workspace;
		expect(tabsOf(once)).toHaveLength(2);
		const twice = newEmptyTab(once).workspace;
		expect(tabsOf(twice)).toHaveLength(3);
		assertInvariants(twice);
	});

	test('nextId が進む(id は増えるだけ)', () => {
		const ws = emptyWorkspace();
		const { workspace, tabId } = newEmptyTab(ws);
		expect(workspace.nextId).toBeGreaterThan(ws.nextId);
		expect(ws.tabs[tabId]).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// 契約7 の 4 — 切り替え
// ---------------------------------------------------------------------------

describe('契約7 の 4: 切り替え(クリック・Show Previous / Next Tab)', () => {
	test('activateTab は表を移すだけ(並びは変わらない)。知らない id はそのまま', () => {
		const ws = threeDocs();
		const aId = tabsOf(ws)[0].id;
		const next = activateTab(ws, aId);
		expect(activeTab(next).id).toBe(aId);
		expect(urisInOrder(next)).toEqual([A, B, C]);
		expect(activateTab(ws, 'no-such-tab')).toEqual(ws);
	});

	test('nextTab / previousTab は同じグループの隣へ移り、端で巡る', () => {
		const ws = threeDocs(); // 表=C
		expect(uriOf(nextTab(ws), activeTab(nextTab(ws)).id)).toBe(A);
		const prev = previousTab(ws);
		expect(uriOf(prev, activeTab(prev).id)).toBe(B);
		const prevPrev = previousTab(prev);
		expect(uriOf(prevPrev, activeTab(prevPrev).id)).toBe(A);
		const wrapped = previousTab(prevPrev);
		expect(uriOf(wrapped, activeTab(wrapped).id)).toBe(C);
	});

	test('タブが 1 つなら next / previous は何も変えない', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		expect(nextTab(ws)).toEqual(ws);
		expect(previousTab(ws)).toEqual(ws);
	});
});

// ---------------------------------------------------------------------------
// 契約7 の 5 — 並べ替え(Move Left / Move Right)
// ---------------------------------------------------------------------------

describe('契約7 の 5: moveTab は同じグループの中で 1 つ動かす。端はそのまま', () => {
	test('右へ・左へ', () => {
		const ws = threeDocs();
		const bId = tabsOf(ws)[1].id;
		expect(urisInOrder(moveTab(ws, bId, 1))).toEqual([A, C, B]);
		expect(urisInOrder(moveTab(ws, bId, -1))).toEqual([B, A, C]);
	});

	test('先頭の Move Left・末尾の Move Right は変えない。表は動かした後も同じタブ', () => {
		const ws = threeDocs();
		const aId = tabsOf(ws)[0].id;
		const cId = tabsOf(ws)[2].id;
		expect(moveTab(ws, aId, -1)).toEqual(ws);
		expect(moveTab(ws, cId, 1)).toEqual(ws);
		const moved = moveTab(ws, cId, -1);
		expect(activeTab(moved).id).toBe(cId);
		assertInvariants(moved);
	});

	test('知らない id はそのまま', () => {
		const ws = threeDocs();
		expect(moveTab(ws, 'nope', 1)).toEqual(ws);
	});
});

// ---------------------------------------------------------------------------
// 契約10 の 1・3・4 — 閉じる
// ---------------------------------------------------------------------------

describe('契約10 の 3: tabsToClose の範囲', () => {
	test('this / others / to-the-right / all', () => {
		const ws = threeDocs();
		const [a, b, c] = tabsOf(ws).map((t) => t.id);
		expect(tabsToClose(ws, 'this', b)).toEqual([b]);
		expect(tabsToClose(ws, 'others', b)).toEqual([a, c]);
		expect(tabsToClose(ws, 'to-the-right', a)).toEqual([b, c]);
		expect(tabsToClose(ws, 'to-the-right', c)).toEqual([]);
		expect(tabsToClose(ws, 'all', b)).toEqual([a, b, c]);
	});

	test('知らない id → 空', () => {
		expect(tabsToClose(threeDocs(), 'all', 'nope')).toEqual([]);
	});
});

describe('契約10 の 1・4: 閉じたタブの右隣(無ければ左隣)が表になる。最後のタブを閉じると空のタブを 1 つ残す', () => {
	test('表のタブ(真ん中)を閉じる → 右隣が表', () => {
		let ws = threeDocs();
		const bId = tabsOf(ws)[1].id;
		ws = activateTab(ws, bId);
		const closed = closeTab(ws, bId);
		assertInvariants(closed);
		expect(urisInOrder(closed)).toEqual([A, C]);
		expect(uriOf(closed, activeTab(closed).id)).toBe(C);
		expect(closed.tabs[bId]).toBeUndefined();
	});

	test('表のタブ(末尾)を閉じる → 左隣が表', () => {
		const ws = threeDocs(); // 表=C
		const closed = closeTab(ws, activeTab(ws).id);
		expect(urisInOrder(closed)).toEqual([A, B]);
		expect(uriOf(closed, activeTab(closed).id)).toBe(B);
	});

	test('表でないタブを閉じる → 表は変わらない', () => {
		const ws = threeDocs(); // 表=C
		const cId = activeTab(ws).id;
		const closed = closeTab(ws, tabsOf(ws)[0].id);
		expect(urisInOrder(closed)).toEqual([B, C]);
		expect(activeTab(closed).id).toBe(cId);
	});

	test('最後の 1 つを閉じる → グループは残り、新しい空のタブが 1 つ(id は新しい)', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const aId = activeTab(ws).id;
		const closed = closeTab(ws, aId);
		assertInvariants(closed);
		expect(Object.keys(closed.groups)).toEqual(Object.keys(ws.groups));
		expect(closed.focused).toBe(ws.focused);
		expect(tabsOf(closed)).toHaveLength(1);
		expect(activeTab(closed).content).toEqual({ kind: 'empty' });
		expect(activeTab(closed).id).not.toBe(aId);
		expect(closed.nextId).toBeGreaterThan(ws.nextId);
	});

	test('空のタブ 1 つの窓で Close → 空のタブ 1 つのまま(数は増えない)', () => {
		const ws = emptyWorkspace();
		const closed = closeTab(ws, activeTab(ws).id);
		assertInvariants(closed);
		expect(tabsOf(closed)).toHaveLength(1);
		expect(activeTab(closed).content).toEqual({ kind: 'empty' });
	});

	test('Close Others → そのタブだけ残り表になる', () => {
		const ws = threeDocs(); // 表=C
		const aId = tabsOf(ws)[0].id;
		const closed = closeTabs(ws, tabsToClose(ws, 'others', aId));
		assertInvariants(closed);
		expect(urisInOrder(closed)).toEqual([A]);
		expect(activeTab(closed).id).toBe(aId);
	});

	test('Close to the Right(表を含む)→ 残った左で最後のタブが表', () => {
		const ws = threeDocs(); // 表=C
		const aId = tabsOf(ws)[0].id;
		const closed = closeTabs(ws, tabsToClose(ws, 'to-the-right', aId));
		expect(urisInOrder(closed)).toEqual([A]);
		expect(activeTab(closed).id).toBe(aId);
	});

	test('Close All → 空のタブ 1 つ', () => {
		const ws = threeDocs();
		const closed = closeTabs(ws, tabsToClose(ws, 'all', activeTab(ws).id));
		assertInvariants(closed);
		expect(tabsOf(closed)).toHaveLength(1);
		expect(activeTab(closed).content).toEqual({ kind: 'empty' });
	});

	test('表を含む複数を閉じる → 閉じた表の右で最初に残るタブ、無ければ左で最後に残るタブ', () => {
		let ws = threeDocs();
		ws = openDocument(ws, D, 'new-tab', clean).workspace; // A B C D 表=D
		const [a, b, c, d] = tabsOf(ws).map((t) => t.id);
		ws = activateTab(ws, b);
		expect(activeTab(closeTabs(ws, [b, c])).id).toBe(d);
		expect(activeTab(closeTabs(ws, [b, c, d])).id).toBe(a);
	});

	test('知らない id を含んでも落ちず、知っている分だけ閉じる。空の一覧は何も変えない', () => {
		const ws = threeDocs();
		const bId = tabsOf(ws)[1].id;
		expect(urisInOrder(closeTabs(ws, ['nope', bId]))).toEqual([A, C]);
		expect(closeTabs(ws, [])).toEqual(ws);
	});

	test('入力は変えない', () => {
		const ws = threeDocs();
		const snapshot = frozen(ws);
		closeTab(ws, activeTab(ws).id);
		closeTabs(ws, tabsToClose(ws, 'all', activeTab(ws).id));
		moveTab(ws, activeTab(ws).id, -1);
		newEmptyTab(ws);
		expect(ws).toEqual(snapshot);
	});
});

// ---------------------------------------------------------------------------
// 契約10 の 5・12 の 4・20 の 2 — 閉じる前の確認(AC-92-17)
// ---------------------------------------------------------------------------

describe('AC-92-17: documentsNeedingConfirmation は未保存の文書を 1 回ずつ(同じ文書のタブが 2 つあっても 1 回)', () => {
	test('未保存の文書が 2 つある窓を閉じる(全部)→ 2 つ・タブの並びの順', () => {
		const ws = threeDocs();
		const all = tabsToClose(ws, 'all', activeTab(ws).id);
		expect(documentsNeedingConfirmation(ws, all, (u) => u === A || u === C)).toEqual([A, C]);
	});

	test('保存済みだけなら空。空のタブは数えない', () => {
		const ws = newEmptyTab(threeDocs()).workspace;
		const all = tabsToClose(ws, 'all', activeTab(ws).id);
		expect(documentsNeedingConfirmation(ws, all, () => false)).toEqual([]);
	});

	test('閉じるタブに入っていない未保存の文書は聞かない', () => {
		const ws = threeDocs();
		const [a, b] = tabsOf(ws).map((t) => t.id);
		expect(documentsNeedingConfirmation(ws, [a], (u) => u === A || u === B)).toEqual([A]);
		expect(documentsNeedingConfirmation(ws, [b], (u) => u === A)).toEqual([]);
	});

	test('同じ文書を 2 つのグループで開いているとき(第3段の形)、片方だけ閉じるなら聞かず、両方閉じるなら 1 回', () => {
		// 第2段の純関数で木は作れないので、2 グループの Workspace を手で組む(型は同じ)。
		const g1: Group = { id: 'g1', tabs: ['t1', 't2'], active: 't1' };
		const g2: Group = { id: 'g2', tabs: ['t3'], active: 't3' };
		const ws: Workspace = {
			version: 1,
			tree: { type: 'split', direction: 'row', children: [{ type: 'group', group: 'g1' }, { type: 'group', group: 'g2' }], sizes: [0.5, 0.5] },
			groups: { g1, g2 },
			tabs: {
				t1: { id: 't1', content: { kind: 'document', uri: A } },
				t2: { id: 't2', content: { kind: 'document', uri: B } },
				t3: { id: 't3', content: { kind: 'document', uri: A } },
			},
			focused: 'g1',
			nextId: 4,
		};
		const dirty = (u: string) => u === A;
		expect(documentsNeedingConfirmation(ws, ['t1'], dirty)).toEqual([]);
		expect(documentsNeedingConfirmation(ws, ['t3'], dirty)).toEqual([]);
		expect(documentsNeedingConfirmation(ws, ['t1', 't3'], dirty)).toEqual([A]);
		expect(documentsNeedingConfirmation(ws, ['t1', 't2', 't3'], dirty)).toEqual([A]);
	});
});

// ---------------------------------------------------------------------------
// AC-92-19 — URI の集合
// ---------------------------------------------------------------------------

describe('AC-92-19: documentUris は開いている URI の集合(重複なし・昇順)', () => {
	test('空のタブだけ → []', () => {
		expect(documentUris(emptyWorkspace())).toEqual([]);
	});

	test('3 つの文書と空のタブ → 文書の URI だけ昇順', () => {
		let ws = threeDocs();
		ws = newEmptyTab(ws).workspace;
		ws = moveTab(ws, tabsOf(ws)[0].id, 1);
		expect(documentUris(ws)).toEqual([A, B, C].sort());
	});

	test('タブを閉じると集合から外れる', () => {
		const ws = threeDocs();
		const closed = closeTab(ws, tabsOf(ws)[1].id);
		expect(documentUris(closed)).toEqual([A, C]);
	});

	test('同じ URI が 2 つのグループにあっても 1 回', () => {
		const ws: Workspace = {
			version: 1,
			tree: { type: 'split', direction: 'row', children: [{ type: 'group', group: 'g1' }, { type: 'group', group: 'g2' }], sizes: [0.5, 0.5] },
			groups: { g1: { id: 'g1', tabs: ['t1'], active: 't1' }, g2: { id: 'g2', tabs: ['t2'], active: 't2' } },
			tabs: { t1: { id: 't1', content: { kind: 'document', uri: A } }, t2: { id: 't2', content: { kind: 'document', uri: A } } },
			focused: 'g1',
			nextId: 3,
		};
		expect(documentUris(ws)).toEqual([A]);
	});
});

// ---------------------------------------------------------------------------
// 契約17 の 3 — Move Tab to New Window(AC-92-14)
// ---------------------------------------------------------------------------

describe('AC-92-14: planMoveTabToNewWindow は new_window の引数(同じ root・その文書)と、元のタブを閉じた Workspace を返す', () => {
	test('文書のタブ → path はその URI・root は今の root・元のタブは閉じている', () => {
		const ws = threeDocs(); // 表=C
		const cId = activeTab(ws).id;
		const plan = planMoveTabToNewWindow(ws, cId, ROOT);
		expect(plan).not.toBeNull();
		expect(plan!.path).toBe(C);
		expect(plan!.root).toBe(ROOT);
		expect(urisInOrder(plan!.workspace)).toEqual([A, B]);
		expect(plan!.workspace).toEqual(closeTab(ws, cId));
	});

	test('最後の 1 つを移す → 元の窓は空のタブ 1 つ', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const plan = planMoveTabToNewWindow(ws, activeTab(ws).id, ROOT);
		expect(plan!.path).toBe(A);
		expect(activeTab(plan!.workspace).content).toEqual({ kind: 'empty' });
	});

	test('空のタブ → path は null(root だけの新しい窓)', () => {
		const ws = emptyWorkspace();
		const plan = planMoveTabToNewWindow(ws, activeTab(ws).id, ROOT);
		expect(plan).toEqual({ path: null, root: ROOT, workspace: closeTab(ws, activeTab(ws).id) });
	});

	test("root が無い(null / '')→ null(履歴選択画面では窓を作れない)", () => {
		const ws = threeDocs();
		expect(planMoveTabToNewWindow(ws, activeTab(ws).id, null)).toBeNull();
		expect(planMoveTabToNewWindow(ws, activeTab(ws).id, '')).toBeNull();
	});

	test('知らない id → null', () => {
		expect(planMoveTabToNewWindow(threeDocs(), 'nope', ROOT)).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 補助
// ---------------------------------------------------------------------------

describe('findDocumentTab / tabsOf', () => {
	test('findDocumentTab はそのグループにある URI のタブ、無ければ undefined', () => {
		const ws = threeDocs();
		expect(findDocumentTab(ws, ws.focused, B)?.content).toEqual({ kind: 'document', uri: B });
		expect(findDocumentTab(ws, ws.focused, D)).toBeUndefined();
		expect(findDocumentTab(ws, 'no-such-group', A)).toBeUndefined();
	});

	test('tabsOf は並びの順。省略ならフォーカス中のグループ', () => {
		const ws = threeDocs();
		expect(tabsOf(ws).map((t) => t.id)).toEqual(focusedGroup(ws).tabs);
		expect(tabsOf(ws, ws.focused)).toEqual(tabsOf(ws));
		expect(tabsOf(ws, 'no-such-group')).toEqual([]);
	});
});
