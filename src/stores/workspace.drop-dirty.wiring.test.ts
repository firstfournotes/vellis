/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 契約20「編集を失わない」・契約11 の 5【第4段】・起案時判断 (ai))—
 * **ドラッグで移す / 複製する / 割って移すときも未保存の編集が残る**(component プロジェクト・store(`workspace`)と `windowState` を直に動かす。
 * 第3段a の workspace.move-dirty.wiring.test.ts(P1-1)・#914 B と同じ見方)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * ```ts
 * // src/stores/workspace.svelte.ts
 * async dropTab(tabId: TabId, target: GroupDropTarget, copy = false, open: OpenForTab = openForDisplay): Promise<void>;
 *   // = this.#transition(dropTab(this.state, tabId, target, { copy, area: this.area }), open)
 * dropDocument(doc: DocumentPayload, target: GroupDropTarget): TabId;   // = rememberDocument + 純関数 dropDocument(…, this.context, this.area)
 * ```
 * - `#transition` の「離れる」(表のタブが変わる・今のタブの所属グループが変わる → `#leave(before)`: onLeave と `windowState.stashDraft()`)は
 *   dropTab でも同じに働く。移す(tabs / center / edge)のどれでも、移した後の下書き `windowState.drafts[uri]` に面の文字列と基準の版が残る
 * - copy((ai)): 元のタブは残り、フォーカスは宛先の複製へ移る(表のタブが変わる)ので同じく「離れる」。文書は未保存のまま(`isDirty` 真)
 * - dropDocument で開いた文書は `workspace.documentOf(uri)` で取れる(openDocument と同じ記憶)
 *
 * ## 実装前の見立て(赤の理由)
 * - `workspace.dropTab` / `workspace.dropDocument` が無い → TypeError で全件赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspace } from './workspace.svelte';
import { windowState, type DocumentPayload } from './window-state.svelte';
import type { FileEditorHandle } from '../editor/file-editor';
import { contentHash } from '$lib/document-edit';
import { emptyWorkspace, groupOfTabId } from '$lib/layout/tabs';
import { leafOrder } from '$lib/layout/group-tree';

type EdgeSide = 'top' | 'bottom' | 'left' | 'right';
type Target = { kind: 'edge'; groupId: string; side: EdgeSide } | { kind: 'center'; groupId: string } | { kind: 'tabs'; groupId: string; index: number };
type StoreWithDrop = {
	dropTab(tabId: string, target: Target, copy?: boolean, open?: (uri: string) => Promise<DocumentPayload | null>): Promise<void>;
	dropDocument(doc: DocumentPayload, target: Target): string;
};
const store = workspace as unknown as typeof workspace & StoreWithDrop;

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.txt`;
const D = `${ROOT}/d.md`;
const CONTENT = (uri: string) => `# ${uri}\n`;
const doc = (uri: string): DocumentPayload => ({ uri, content: CONTENT(uri), modified: 1 });
const open = async (uri: string) => doc(uri);

type FakeFace = FileEditorHandle & { setText(next: string): void };
function fakeFace(uri: string, base: string): FakeFace {
	let current = base;
	let savedBase = base;
	return {
		kind: 'text',
		uri,
		readOnly: false,
		get dirty() {
			return current !== savedBase;
		},
		conflict: false,
		notice: null,
		text: () => current,
		baseText: () => savedBase,
		expectedHash: () => contentHash(savedBase),
		markSaved(text: string) {
			savedBase = text;
			current = text;
		},
		applyFileChanged: () => 'apply',
		applyMerge(text: string, base: string) {
			current = text;
			savedBase = base;
		},
		keepMyEdits() {},
		useFileOnDisk() {},
		showSaveConflict() {},
		reset(content: string) {
			current = content;
			savedBase = content;
		},
		preparePrint: async () => undefined,
		setText(next: string) {
			current = next;
		}
	};
}

function makeCurrentDirty(edited: string): FakeFace {
	const current = windowState.currentDocument;
	if (!current) throw new Error('no current document');
	const face = fakeFace(current.uri, current.content);
	windowState.fileEditor = face;
	face.setText(edited);
	expect(windowState.dirty).toBe(true);
	return face;
}

/** A を開き、右へ割って B を開く(右=フォーカス)。 */
function twoColumns(): { left: string; right: string } {
	workspace.openDocument(doc(A), 'replace');
	const left = workspace.state.focused;
	workspace.splitGroup('right');
	const right = workspace.state.focused;
	workspace.openDocument(doc(B), 'replace');
	return { left, right };
}

function dropAllDrafts() {
	for (const uri of Object.keys(windowState.drafts)) windowState.dropDraft(uri);
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	dropAllDrafts();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	workspace.area = null;
	workspace.setLeaveHandler(null);
});

afterEach(() => {
	workspace.setLeaveHandler(null);
	windowState.fileEditor = null;
	windowState.clearDocument();
	dropAllDrafts();
	workspace.load(emptyWorkspace());
});

describe('契約20: ドラッグで移しても編集は消えない(下書きに残る)', () => {
	it('tabs: 右の B(dirty)を左の index 0 へ → drafts[B] に面の文字列と基準の版・今のタブは B のまま・グループは 1 つ', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		const edited = CONTENT(B) + 'my edit\n';
		makeCurrentDirty(edited);

		await store.dropTab(b, { kind: 'tabs', groupId: left, index: 0 }, false, open);

		expect(leafOrder(workspace.state.tree)).toEqual([left]);
		expect(workspace.state.groups[left].tabs[0]).toBe(b);
		expect(groupOfTabId(workspace.state, b)).toBe(left);
		expect(workspace.activeTabId).toBe(b);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(windowState.drafts[B], 'the unsaved text survives the drag as a draft').toEqual({ text: edited, base: CONTENT(B), externalRemoved: false });
		expect(windowState.isDirty(B)).toBe(true);
	});
	it('center: 左の A(dirty)を右の center へ → drafts[A] が残る', async () => {
		const { left, right } = twoColumns();
		await workspace.focusGroup(left, open);
		const a = workspace.state.groups[left].active;
		const edited = CONTENT(A) + 'edit on the left\n';
		makeCurrentDirty(edited);

		await store.dropTab(a, { kind: 'center', groupId: right }, false, open);

		expect(leafOrder(workspace.state.tree)).toEqual([right]);
		expect(groupOfTabId(workspace.state, a)).toBe(right);
		expect(workspace.activeTabId).toBe(a);
		expect(windowState.drafts[A]).toEqual({ text: edited, base: CONTENT(A), externalRemoved: false });
	});
	it('edge: 表の B(dirty)を左の bottom へ(割って移す)→ drafts[B] が残る・グループは 3 つ', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		const edited = CONTENT(B) + 'edit before split\n';
		makeCurrentDirty(edited);

		await store.dropTab(b, { kind: 'edge', groupId: left, side: 'bottom' }, false, open);

		expect(leafOrder(workspace.state.tree)).toHaveLength(2); // 右(B だけ)は空になって閉じ、左の下に新しいグループ
		expect(groupOfTabId(workspace.state, b)).not.toBe(right);
		expect(groupOfTabId(workspace.state, b)).not.toBe(left);
		expect(workspace.activeTabId).toBe(b);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(windowState.drafts[B]).toEqual({ text: edited, base: CONTENT(B), externalRemoved: false });
	});
	it('(ai) copy: 右の B(dirty)を左へ複製 → 文書は未保存のまま(isDirty 真・下書きに残る)、元のタブも残る', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		const edited = CONTENT(B) + 'copy keeps my edit\n';
		makeCurrentDirty(edited);

		await store.dropTab(b, { kind: 'tabs', groupId: left, index: 0 }, true, open);

		expect(leafOrder(workspace.state.tree)).toEqual([left, right]);
		expect(workspace.state.groups[right].tabs).toEqual([b]);
		const copyId = workspace.state.groups[left].tabs[0];
		expect(copyId).not.toBe(b);
		expect(workspace.state.tabs[copyId].content).toEqual({ kind: 'document', uri: B });
		expect(workspace.activeTabId).toBe(copyId);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(windowState.isDirty(B)).toBe(true);
		expect(windowState.drafts[B]).toEqual({ text: edited, base: CONTENT(B), externalRemoved: false });
	});
	it('dirty でないタブを移しても下書きは作らない(守り)', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		windowState.fileEditor = fakeFace(B, CONTENT(B));
		await store.dropTab(b, { kind: 'tabs', groupId: left, index: 1 }, false, open);
		expect(windowState.drafts[B]).toBeUndefined();
		expect(windowState.isDirty(B)).toBe(false);
	});
	it('表示の控え(onLeave → rememberView)も残る(契約14 の 2)', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		const onLeave = vi.fn((tabId: string) => workspace.rememberView(tabId, { scrollTop: 120 }));
		workspace.setLeaveHandler(onLeave);
		await store.dropTab(b, { kind: 'center', groupId: left }, false, open);
		expect(onLeave).toHaveBeenCalledWith(b);
		expect(workspace.views[b]?.scrollTop).toBe(120);
	});
});

describe('dropDocument: 落とした文書を開く(store の受け口)', () => {
	it('右の center に D を落とす → 右に新しいタブ(D)・表・右フォーカス・documentOf(D) が取れる・今の文書は D', () => {
		const { left, right } = twoColumns();
		const tabId = store.dropDocument(doc(D), { kind: 'center', groupId: right });
		expect(workspace.state.groups[right].tabs).toContain(tabId);
		expect(workspace.state.groups[right].active).toBe(tabId);
		expect(workspace.state.focused).toBe(right);
		expect(workspace.documentOf(D)?.uri).toBe(D);
		expect(windowState.currentDocument?.uri).toBe(D);
		void left;
	});
	it('左の edge right に D を落とす → 左と右の間に新しいグループ(D だけ)・フォーカス', () => {
		const { left, right } = twoColumns();
		const tabId = store.dropDocument(doc(D), { kind: 'edge', groupId: left, side: 'right' });
		const order = leafOrder(workspace.state.tree);
		expect(order).toHaveLength(3);
		expect(order[0]).toBe(left);
		expect(order[2]).toBe(right);
		const middle = order[1];
		expect(workspace.state.groups[middle].tabs).toEqual([tabId]);
		expect(workspace.state.focused).toBe(middle);
		expect(windowState.currentDocument?.uri).toBe(D);
	});
	it('dirty の面がある状態で別のグループに文書を落とす(フォーカスが移る)→ 元の文書の下書きが残る', () => {
		const { left, right } = twoColumns();
		const edited = CONTENT(B) + 'typing before drop\n';
		makeCurrentDirty(edited);
		store.dropDocument(doc(D), { kind: 'center', groupId: left });
		expect(workspace.state.focused).toBe(left);
		expect(windowState.drafts[B]).toEqual({ text: edited, base: CONTENT(B), externalRemoved: false });
		void right;
	});
});
