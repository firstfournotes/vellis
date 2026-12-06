/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— workspace store: 同じファイルを 2 つのグループで開く((ad)・契約12 の 1・4)
 * (component プロジェクト・実物の `workspace` と `windowState`。workspace.groups.wiring.test.ts の家風)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - `workspace.openDocument(doc, how)` は純関数の (ad)(tabs.stage3b.acceptance.test.ts)に従う: 別のグループにあってもフォーカス中のグループに
 *   開き、フォーカスは移らない。窓の今の文書はその文書。store の覚え(`documentOf`)は URI ごとに 1 つのまま
 * - 同じ URI のタブが 2 つあるとき、片方を `close` しても文書の覚え・下書き(`windowState.drafts`)・消えた印(`isRemoved`)は残る。
 *   最後のタブを閉じたときに捨てる(契約12 の 4「閉じるのは文書の最後のタブのとき」の store の分)
 * - 同じ URI の pane の間でフォーカスを移しても(`focusGroup`)、文書を開き直さず・未保存の状態(`isDirty`)も変わらない
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - 下書き(第2段の器)を残すかは縛らないが、残すなら「最後のタブで捨てる」(今の `close` の `remaining.has(uri)` のまま)。
 *   これは今の実装で緑(退行の守り)。(ad) の件が赤
 *
 * ## 実装前の見立て(赤の理由)
 * - `openDocument` が (v) で左へフォーカスを移す → (ad) の 3 件が赤。閉じる・フォーカスの件は共有の形を (ad) で組むので同じく赤(形が作れない)
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { workspace } from './workspace.svelte';
import { windowState, type DocumentPayload } from './window-state.svelte';
import { emptyWorkspace, type Workspace } from '$lib/layout/tabs';
import { leafOrder } from '$lib/layout/group-tree';
import type { FileEditorHandle } from '../editor/file-editor';

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.md`;
const doc = (uri: string): DocumentPayload => ({ uri, content: `# ${uri}\n`, modified: 1 });
const opens: string[] = [];
const open = async (uri: string) => {
	opens.push(uri);
	return doc(uri);
};
const urisOf = (ws: Workspace, groupId: string) =>
	ws.groups[groupId].tabs.map((id) => {
		const c = ws.tabs[id].content;
		return c.kind === 'document' ? c.uri : null;
	});
const uriOfActive = (ws: Workspace, groupId: string) => urisOf(ws, groupId)[ws.groups[groupId].tabs.indexOf(ws.groups[groupId].active)];

/** 面の代わり(dirty だけを持つ handle)。 */
function fakeFace(uri: string, dirty: boolean): FileEditorHandle {
	return {
		uri,
		readOnly: false,
		dirty,
		conflict: false,
		notice: null,
		text: () => 'edited',
		expectedHash: () => 'h',
		markSaved: () => {},
		applyFileChanged: () => 'apply',
		keepMyEdits: () => {},
		useFileOnDisk: () => {},
		showSaveConflict: () => {},
		reset: () => {},
		preparePrint: () => null,
		baseText: () => doc(uri).content,
	} as unknown as FileEditorHandle;
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	workspace.area = null;
	opens.length = 0;
});

afterEach(() => {
	windowState.fileEditor = null;
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	workspace.area = null;
});

/** A を開き、右へ割って B を開く(右=フォーカス)。 */
function twoColumns(): { left: string; right: string } {
	workspace.openDocument(doc(A), 'replace');
	const left = workspace.state.focused;
	expect(workspace.splitGroup('right')).not.toBeNull();
	const right = workspace.state.focused;
	workspace.openDocument(doc(B), 'replace');
	return { left, right };
}

/** A | [B, A](右・フォーカス・A が表)= 共有の形を (ad) で組む。 */
function shared(): { left: string; right: string; leftA: string; rightA: string } {
	const { left, right } = twoColumns();
	const rightA = workspace.openDocument(doc(A), 'new-tab');
	expect(urisOf(workspace.state, right)).toEqual([B, A]);
	return { left, right, leftA: workspace.state.groups[left].active, rightA };
}

describe('(ad) 確定: 別のグループで開いているファイルも、フォーカス中のグループに開く', () => {
	it("new-tab: 右で A を開く → 右 = [B, A]・A が表・フォーカスは右のまま・左は変わらない。windowState は A。文書の覚えは 1 つ", () => {
		const { left, right } = twoColumns();
		const leftBefore = workspace.state.groups[left];
		const tabId = workspace.openDocument(doc(A), 'new-tab');
		expect(workspace.state.focused).toBe(right);
		expect(workspace.state.groups[right].active).toBe(tabId);
		expect(urisOf(workspace.state, right)).toEqual([B, A]);
		expect(workspace.state.groups[left]).toEqual(leftBefore);
		expect(windowState.currentDocument?.uri).toBe(A);
		expect(workspace.documentOf(A)).toBeDefined();
		expect(workspace.documentOf(B), 'B is still remembered (its tab is not front but still open)').toBeDefined();
	});

	it("replace: 右の表(B・保存済み)が A に置き換わる。フォーカスは右・左は A のまま", () => {
		const { left, right } = twoColumns();
		workspace.openDocument(doc(A), 'replace');
		expect(workspace.state.focused).toBe(right);
		expect(urisOf(workspace.state, right)).toEqual([A]);
		expect(urisOf(workspace.state, left)).toEqual([A]);
		expect(windowState.currentDocument?.uri).toBe(A);
	});

	it("side: 左(フォーカス)で A(左にある)を side → 右隣に A が増えて右がフォーカス。左の A も残る", async () => {
		const { left, right } = twoColumns();
		await workspace.focusGroup(left, open);
		workspace.openDocument(doc(A), 'side');
		expect(leafOrder(workspace.state.tree)).toEqual([left, right]);
		expect(workspace.state.focused).toBe(right);
		expect(urisOf(workspace.state, right)).toEqual([B, A]);
		expect(urisOf(workspace.state, left)).toEqual([A]);
		expect(windowState.currentDocument?.uri).toBe(A);
	});
});

describe('契約12 の 4(store の分): 同じ文書のタブが 2 つあるとき、片方を閉じても文書の覚え・未保存・消えた印は残り、最後のタブで捨てる', () => {
	it('右の A を閉じる → documentOf(A) と下書きは残る(isDirty 真)。左の A も閉じる → 捨てる', async () => {
		const { left, leftA, rightA } = shared();
		// 右の A の面が dirty のまま、下書きの形で未保存を持たせる(どの器で持つかは縛らない: isDirty で見る)
		windowState.putDraft(A, { text: 'edited', base: doc(A).content, externalRemoved: false });
		expect(windowState.isDirty(A)).toBe(true);

		await workspace.close([rightA], open);
		expect(uriOfActive(workspace.state, workspace.state.focused)).toBe(B);
		expect(workspace.documentOf(A), 'the document stays remembered while its other tab is open').toBeDefined();
		expect(windowState.isDirty(A), 'unsaved state survives closing one of the two tabs').toBe(true);

		await workspace.focusGroup(left, open);
		expect(windowState.currentDocument?.uri).toBe(A);
		await workspace.close([leftA], open);
		expect(workspace.documentOf(A), 'the last tab drops the document').toBeUndefined();
		expect(windowState.isDirty(A)).toBe(false);
	});

	it('消えた印(isRemoved)も片方を閉じても残り、最後のタブで下りる', async () => {
		const { left, leftA, rightA } = shared();
		workspace.applyBackgroundFileRemoved(A);
		expect(workspace.isRemoved(A)).toBe(true);

		await workspace.close([rightA], open);
		expect(workspace.isRemoved(A), 'the removed mark survives while the other tab is open').toBe(true);

		await workspace.focusGroup(left, open);
		await workspace.close([leftA], open);
		expect(workspace.isRemoved(A)).toBe(false);
	});
});

describe('契約12 の 2: 同じ文書の pane の間でフォーカスを移しても、開き直さず未保存の状態も変わらない', () => {
	it('右の A(dirty な面)→ 左の A: open は呼ばれず、windowState は A のまま、isDirty(A) は真のまま', async () => {
		const { left } = shared();
		windowState.fileEditor = fakeFace(A, true);
		expect(windowState.isDirty(A)).toBe(true);

		await workspace.focusGroup(left, open);

		expect(opens).toEqual([]);
		expect(windowState.currentDocument?.uri).toBe(A);
		expect(windowState.isDirty(A)).toBe(true);
	});
});
