/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約20・契約8 の 1 の精神「編集を失わない」・契約14 の 2)—
 * reviewer の照合 P1-1・P3-5(rv-92-3a-report §5): **フォーカス中の未保存のタブを別のグループへ移しても編集が残る・表示の控えも残る**
 * (component プロジェクト・store(`workspace`)と `windowState` を JSDOM で直に動かす=workspace.groups.wiring.test.ts の家風)
 *
 * 経路(reviewer の読み): Move to Group N / Move to Right|Below Group(`moveTabToGroup` / `moveTabTo`)で、移すタブが元のグループの表で
 * 宛先でも表になるとき、`#transition` は `activeTab(next).id !== before` が偽なので `#leave(before)` を呼ばず、`windowState.stashDraft()` も
 * 表示の控え(`onLeave` → `rememberTabView`)も走らない。一方 MainArea の枠はグループごとの `{#each}` なので面は破棄・再生成され、
 * 編集(dirty・文字列・●)が黙って消える。(z) の「割って移す」も同じ。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - `moveTabToGroup` / `moveTabTo`(= `#transition`)で、**今のタブの所属グループが変わる**ときは、表のタブが変わるときと同じに
 *   「離れる」(`#leave(before)`): `onLeave`(`setLeaveHandler` の受け口=ページの `rememberTabView`)を呼び、`windowState.stashDraft()` で
 *   面の未保存を下書きに残し、最後の中身を覚える。移した後も今のタブは同じ id・窓の今の文書は同じ URI
 * - 下書きの形は第2段のまま: `windowState.drafts[uri] = { text: 面の文字列, base: 面の基準の版, externalRemoved }`
 * - 作り直された面(宛先のグループで focused で mount)が `windowState.fileEditor` に置かれると、ページの既存の effect が `takeDraft → applyMerge`
 *   で戻す(ここでは判定しない。page-wiring の走査= review3a.page-wiring.acceptance.test.ts)
 * - 表示の控え: `onLeave(tabId)` が移すタブの id で呼ばれ、その中で `workspace.rememberView(tabId, …)` した値が移した後も `workspace.views[tabId]` に
 *   残る(P3-5 の控えの側。当て直しの側はページの走査)
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - 「離れる」の判定は「表のタブの id が変わる」または「今のタブの所属グループが変わる」(reviewer の推奨)。代案=面の後片付け
 *   (CodeEditor / MarkdownEditor の destroy)で dirty なら stashDraft する安全網。どちらでも本テストは緑になる(判定は結果=下書きと控え)
 * - 面は偽の handle(`FileEditorHandle` の形。edit-guard / root-switch-request の wiring と同じ fakeFace)で、`windowState.fileEditor` に置く
 *
 * ## 実装前の見立て(赤の理由)
 * - `changed=false` で `#leave` が走らず、`drafts` に無い・`onLeave` が呼ばれない → P1-1 の 3 件と P3-5 が赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workspace } from './workspace.svelte';
import { windowState, type DocumentPayload } from './window-state.svelte';
import type { FileEditorHandle } from '../editor/file-editor';
import { contentHash } from '$lib/document-edit';
import { emptyWorkspace, groupOfTabId } from '$lib/layout/tabs';
import { leafOrder } from '$lib/layout/group-tree';

const ROOT = 'file:///Users/a/notes';
const A = `${ROOT}/a.md`;
const B = `${ROOT}/b.txt`;
const CONTENT = (uri: string) => `# ${uri}\n`;
const doc = (uri: string): DocumentPayload => ({ uri, content: CONTENT(uri), modified: 1 });
const open = async (uri: string) => doc(uri);

/** 偽の面(第2段の wiring テストと同じ形)。 */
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
		},
	};
}

/** 窓の今の文書に dirty の面を載せる。 */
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

/**
 * 下書きはテスト側で片付ける(照合 P3-6・2026-12-03)。`workspace.load()` はテストの隔離のために下書きを捨てない(製品の規則で
 * はないので implementer が `load()` の 3 行を戻しても、ここは緑のまま)。Viewer.unfocused-pane.wiring と同じ流儀。
 */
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

describe('P1-1・契約20: フォーカス中の未保存のタブを別のグループへ移しても編集は消えない(下書きに残る)', () => {
	it('moveTabToGroup(Move to Group N): 右の B(dirty)を左へ → drafts[B] に面の文字列と基準の版。今のタブは B のまま', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		const edited = CONTENT(B) + 'my edit\n';
		makeCurrentDirty(edited);

		await workspace.moveTabToGroup(b, left, open);

		expect(leafOrder(workspace.state.tree)).toEqual([left]);
		expect(groupOfTabId(workspace.state, b)).toBe(left);
		expect(workspace.activeTabId).toBe(b);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(windowState.drafts[B], 'the unsaved text survives the move as a draft').toEqual({
			text: edited,
			base: CONTENT(B),
			externalRemoved: false,
		});
		expect(windowState.isDirty(B)).toBe(true);
	});

	it('moveTabTo("right")(Move to Right Group・隣がある): 左の A(dirty)を右へ → drafts[A] が残る', async () => {
		const { left, right } = twoColumns();
		await workspace.focusGroup(left, open);
		expect(windowState.currentDocument?.uri).toBe(A);
		const a = workspace.state.groups[left].active;
		const edited = CONTENT(A) + 'edit on the left\n';
		makeCurrentDirty(edited);

		await workspace.moveTabTo(a, 'right', open);

		expect(leafOrder(workspace.state.tree)).toEqual([right]);
		expect(groupOfTabId(workspace.state, a)).toBe(right);
		expect(workspace.activeTabId).toBe(a);
		expect(windowState.currentDocument?.uri).toBe(A);
		expect(windowState.drafts[A]).toEqual({ text: edited, base: CONTENT(A), externalRemoved: false });
	});

	it('(z) 隣が無く割って移す(moveTabTo("below")・タブ 2 つ): 表の B(dirty)を下へ → drafts[B] が残る', async () => {
		workspace.openDocument(doc(A), 'replace');
		workspace.openDocument(doc(B), 'new-tab');
		const b = workspace.activeTabId;
		const source = workspace.state.focused;
		const edited = CONTENT(B) + 'edit before split\n';
		makeCurrentDirty(edited);

		await workspace.moveTabTo(b, 'below', open);

		expect(leafOrder(workspace.state.tree)).toHaveLength(2);
		expect(groupOfTabId(workspace.state, b)).not.toBe(source);
		expect(workspace.activeTabId).toBe(b);
		expect(windowState.currentDocument?.uri).toBe(B);
		expect(windowState.drafts[B]).toEqual({ text: edited, base: CONTENT(B), externalRemoved: false });
	});

	it('dirty でないタブを移しても下書きは作らない(守り)', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		windowState.fileEditor = fakeFace(B, CONTENT(B));
		await workspace.moveTabToGroup(b, left, open);
		expect(windowState.drafts[B]).toBeUndefined();
		expect(windowState.isDirty(B)).toBe(false);
	});
});

describe('P3-5・契約14 の 2: タブを別のグループへ移すとき、表示の控え(onLeave → rememberView)も残る', () => {
	it('moveTabToGroup: onLeave(移すタブ) が 1 回呼ばれ、その中で控えた scrollTop が移した後も views に残る', async () => {
		const { left, right } = twoColumns();
		const b = workspace.state.groups[right].active;
		const onLeave = vi.fn((tabId: string) => {
			workspace.rememberView(tabId, { scrollTop: 120 });
		});
		workspace.setLeaveHandler(onLeave);

		await workspace.moveTabToGroup(b, left, open);

		expect(onLeave).toHaveBeenCalledTimes(1);
		expect(onLeave).toHaveBeenCalledWith(b);
		expect(workspace.views[b]?.scrollTop).toBe(120);
	});

	it('moveTabTo("right")(隣がある)でも onLeave(移すタブ) が呼ばれる', async () => {
		const { left } = twoColumns();
		await workspace.focusGroup(left, open);
		const a = workspace.state.groups[left].active;
		const onLeave = vi.fn();
		workspace.setLeaveHandler(onLeave);

		await workspace.moveTabTo(a, 'right', open);

		expect(onLeave).toHaveBeenCalledWith(a);
	});
});
