/**
 * Issue #914 原因 B(要件92 第3段b・契約12 の 2・契約20・(ac))— グループの木の形が変わっても、未保存の編集は消えない
 * (component プロジェクト・JSDOM。本物の MainArea に TabContent を snippet で渡した土台 `__fixtures__/MainAreaDocsHarness.svelte` で、
 * 本物の Viewer と編集面(CodeMirror=CodeEditor / ProseMirror=MarkdownEditor)を見る。道具は shared-document.wiring の家風)
 *
 * MainArea はグループの木を再帰して描くので、グループを閉じる・分割すると、**残るグループの面も作り直される**。作り直しの順は
 * 「新しい面の script → 古い面の leave → 新しい面の onMount」。新しい面が onMount を迎えるとき主はもう外れているので、引き継げない:
 * MarkdownEditor は未保存の文字列を基準の版にして dirty が偽に・CodeEditor はディスクの中身で始まり打った文字が消える。下書き
 * (`windowState.drafts`)が無い形(共有の文書=下書きは面の dirty で捨てられている)では救われず、確認なしで閉じられる(契約20 の違反)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - 同じ文書(README)を g1=[t1] と g2=[t2, other] で開き、g1 の面で打って dirty にし、g1 にフォーカスを置いたまま t1 を閉じる(g1 が閉じ、木は
 *   グループ 1 つに戻る)。直後(ページの下書きの復元を待たずに):
 *   - `windowState.isDirty(README)` が真
 *   - 残った面(その URI の主の面の handle)の `text()` に打った文字がある
 *   - `baseText()` がディスクの中身(未保存の文字列を基準の版にしていない)
 *   - `documentsNeedingConfirmation(workspace.state, [t2], windowState.isDirty)` が README を返す(閉じるときに確認が出る)
 *   Markdown(ProseMirror)と .txt(CodeMirror)の両方
 * - 1 グループで dirty にして Split Right すると、元の面が作り直される。フォーカスを戻す前から、作り直された面の `dirty` が真で、
 *   `baseText()` がディスクの中身・`text()` に打った文字がある
 * - 守り: 共有でない文書(右のグループで dirty・下書きあり)は、左のグループを閉じても下書きが残り、`isDirty` が真・確認も出る(今のまま)
 * - **作りは縛らない**: 新しい面が script の時点で主の文書を控えて onMount で引き継ぐ / leave のときに下書きへ残す / 文書の面を平らな
 *   kept-panel に置いて作り直さない、のどれでもよい
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 「残った面」は `sharedDocuments.primary(uri, kind)!.handle` で取る(作り直しの後にその URI に残る面。`windowState.fileEditor` は
 *   ページのフォーカスの配線に依るので使わない)。代案=`windowState.fileEditor`(フォーカスの移り方に依って不安定)
 * - 木の形の変更は store の口(`workspace.close` / `workspace.splitGroup`)で起こす。ページの `closeTabs`(確認の分岐)は通さない:
 *   見たいのは面の作り直しだけ。確認が出るかは `documentsNeedingConfirmation` の返りで見る(ページはこれで分岐する)
 * - `splitGroup` は `canSplit` が面の大きさを見るので、`workspace.area` に十分な大きさを入れる
 * - 守りのケースは下書きを `windowState.stashDraft()` で残す(ページの `#leave` がすること)。ページの復元(fileEditor が置かれたら
 *   takeDraft → applyMerge の effect)は JSDOM にページが無いので、同じ手順を手で行ってから isDirty と確認を見る
 *
 * ## 実装前の見立て(赤の理由)
 * - 閉じる形(Markdown): 作り直された面の `model.base` が未保存の文字列 → `dirty` 偽・`isDirty` 偽・`baseText()` がディスクの中身でない・確認が出ない
 * - 閉じる形(.txt): 作り直された面がディスクの中身で始まる → `text()` に打った文字が無い・`isDirty` 偽・確認が出ない
 * - 分割の形: 同じ理由で `dirty` 偽(Markdown)/ 文字が消える(.txt)
 * - 守り(共有でない・下書きあり)は今の実装で緑
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick, type Component } from 'svelte';
import { EditorView } from '@codemirror/view';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('$lib/open-document', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/open-document')>();
	return {
		...actual,
		openForDisplay: vi.fn(async (uri: string) => workspace.documentOf(uri) ?? { uri, content: '', modified: 1 }),
	};
});

import Harness from './__fixtures__/MainAreaDocsHarness.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { sharedDocuments, type SharedFaceKind } from '../../editor/shared-document.svelte';
import { documentsNeedingConfirmation, emptyWorkspace, openDocument, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';
import { renderForDisplay } from '$lib/file-type';
import type { MarkdownEditorHandle } from '../../editor/file-editor';
import { textSpots } from '../../editor/markdown.testkit';

beforeAll(() => {
	const zeroRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
	const emptyRects = () => Object.assign([] as DOMRect[], { item: (_i: number) => null }) as unknown as DOMRectList;
	const rangeProto = Range.prototype as unknown as Record<string, unknown>;
	if (typeof rangeProto.getClientRects !== 'function') rangeProto.getClientRects = emptyRects;
	if (typeof rangeProto.getBoundingClientRect !== 'function') rangeProto.getBoundingClientRect = zeroRect;
	if (typeof (document as unknown as Record<string, unknown>).elementFromPoint !== 'function') {
		(document as unknown as Record<string, unknown>).elementFromPoint = () => null;
	}
});

const ROOT = 'file:///Users/a/notes';
const MD = `${ROOT}/README.md`;
const TXT = `${ROOT}/README.txt`;
const OTHER = `${ROOT}/other.md`;
const MD_CONTENT = ['# Plan', '', 'Intro paragraph here.', '', 'Second paragraph.', ''].join('\n');
const TXT_CONTENT = 'one two\nthree\n';
const OTHER_CONTENT = ['# Other', '', 'Some text.', ''].join('\n');
const clean = { isDirty: () => false };
const doc = (uri: string, content: string): DocumentPayload => ({ uri, content, modified: 1 });

async function settle(rounds = 8) {
	for (let i = 0; i < rounds; i++) await Promise.resolve();
	await tick();
}
async function settleLong() {
	await settle();
	await new Promise((r) => setTimeout(r, 0));
	await settle();
}

const kindOf = (uri: string): SharedFaceKind => (uri.endsWith('.md') ? 'markdown' : 'text');
/** その URI に残っている面(主)の handle。 */
function faceOf(uri: string) {
	const face = sharedDocuments.primary(uri, kindOf(uri));
	expect(face, `a face for ${uri} remains registered`).toBeDefined();
	return face!.handle;
}

/**
 * g1=[t1: README]・g2=[t2: README, t3: other]。t1・t2 とも表。フォーカスは g1。窓の今の文書は README。
 * (sharedTabs と同じく右のタブは手で組む)
 */
async function twoGroups(uri: string, content: string): Promise<{ g1: string; g2: string; t1: string; t2: string; t3: string }> {
	const ws0 = openDocument(emptyWorkspace(), uri, 'replace', clean).workspace;
	const g1 = ws0.focused;
	const t1 = ws0.groups[g1].active;
	const split = splitGroup(ws0, g1, 'right');
	const g2 = split.groupId;
	const t2 = split.tabId;
	const t3 = `t${split.workspace.nextId}`;
	const ws: Workspace = {
		...split.workspace,
		nextId: split.workspace.nextId + 1,
		groups: { ...split.workspace.groups, [g2]: { id: g2, tabs: [t2, t3], active: t2 } },
		tabs: {
			...split.workspace.tabs,
			[t2]: { id: t2, content: { kind: 'document', uri } },
			[t3]: { id: t3, content: { kind: 'document', uri: OTHER } },
		},
		focused: g1,
	};
	workspace.load(ws);
	workspace.rememberDocument(doc(uri, content));
	workspace.rememberDocument(doc(OTHER, OTHER_CONTENT));
	windowState.setDocument(doc(uri, content));
	windowState.setRenderResult(uri, await renderForDisplay(uri, content));
	return { g1, g2, t1, t2, t3 };
}

const panel = (tabId: string) => document.querySelector(`[data-testid="tab-panel-${tabId}"]`) as HTMLElement;

async function cmViewIn(container: ParentNode): Promise<EditorView> {
	let view: EditorView | null = null;
	await waitFor(() => {
		const cm = container.querySelector('.code-editor .cm-editor');
		expect(cm, 'the pane shows a CodeMirror face').not.toBeNull();
		view = EditorView.findFromDOM(cm as HTMLElement);
		expect(view).not.toBeNull();
	});
	return view!;
}
async function pmIn(container: ParentNode): Promise<void> {
	await waitFor(() => expect(container.querySelector('.markdown-editor .ProseMirror')).not.toBeNull());
}
function mdHandle(): MarkdownEditorHandle {
	const h = windowState.fileEditor as MarkdownEditorHandle | null;
	if (!h) throw new Error('windowState.fileEditor が登録されていない');
	if (h.kind !== 'markdown') throw new Error(`handle.kind が markdown でない: ${String(h.kind)}`);
	return h;
}
/** フォーカス中の ProseMirror の面の最上位ブロック `block` の先頭に `s` を打つ。 */
function typePm(s: string, block: number) {
	const v = mdHandle().view;
	const spot = textSpots(v.state.doc, block).find((t) => !t.inCode)!;
	v.dispatch(v.state.tr.insertText(s, spot.pos));
}
function typeCm(view: EditorView, s: string, at: number) {
	view.dispatch({ changes: { from: at, insert: s }, selection: { anchor: at + s.length }, userEvent: 'input.type' });
}

/** フォーカス中の pane の面が窓の handle を取るまで待つ。 */
async function focusedFaceReady() {
	await waitFor(() => expect(windowState.fileEditor, 'the focused face owns the window handle').not.toBeNull());
	await settleLong();
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	windowState.externalRemoved = false;
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	workspace.area = { width: 2000, height: 1200 };
	Element.prototype.scrollIntoView = vi.fn();
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	cleanup();
	windowState.fileEditor = null;
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('#914 B: 同じ文書を 2 つのグループで開き、片方のグループを閉じても、残る面の未保存は消えない', () => {
	it('Markdown: g1 で打つ → t1 を閉じる(g1 が閉じる)→ 残った面は dirty・文字あり・基準の版はディスク・閉じるときは確認', async () => {
		const { t1, t2 } = await twoGroups(MD, MD_CONTENT);
		render(Harness as unknown as Component<Record<string, unknown>>);
		await pmIn(panel(t1));
		await pmIn(panel(t2));
		await focusedFaceReady();

		typePm('QQ', 1);
		await settleLong();
		expect(windowState.isDirty(MD), 'typing in g1 makes the document dirty').toBe(true);
		expect(faceOf(MD).text()).toContain('QQIntro');

		await workspace.close([t1]);
		await settleLong();
		await waitFor(() => expect(panel(t1)).toBeNull());
		await pmIn(panel(t2));
		await settleLong();

		const face = faceOf(MD);
		expect(face.text(), 'the typed text survives the re-created face').toContain('QQIntro');
		expect(face.baseText?.(), 'the base is still the disk content').toBe(MD_CONTENT);
		expect(face.dirty, 'the re-created face is dirty').toBe(true);
		expect(windowState.isDirty(MD)).toBe(true);
		expect(documentsNeedingConfirmation(workspace.state, [t2], (u) => windowState.isDirty(u)), 'closing the last tab asks').toEqual([MD]);
	});

	it('.txt(CodeMirror): g1 で打つ → t1 を閉じる → 残った面に打った文字が残り dirty・基準の版はディスク・閉じるときは確認', async () => {
		const { t1, t2 } = await twoGroups(TXT, TXT_CONTENT);
		render(Harness as unknown as Component<Record<string, unknown>>);
		const v1 = await cmViewIn(panel(t1));
		await cmViewIn(panel(t2));
		await focusedFaceReady();

		typeCm(v1, 'ZZ', 0);
		await settleLong();
		expect(windowState.isDirty(TXT)).toBe(true);
		expect(faceOf(TXT).text()).toBe('ZZ' + TXT_CONTENT);

		await workspace.close([t1]);
		await settleLong();
		await waitFor(() => expect(panel(t1)).toBeNull());
		const v2 = await cmViewIn(panel(t2));
		await settleLong();

		expect(v2.state.doc.toString(), 'the typed text is still on screen').toBe('ZZ' + TXT_CONTENT);
		const face = faceOf(TXT);
		expect(face.text()).toBe('ZZ' + TXT_CONTENT);
		expect(face.baseText?.()).toBe(TXT_CONTENT);
		expect(face.dirty).toBe(true);
		expect(windowState.isDirty(TXT)).toBe(true);
		expect(documentsNeedingConfirmation(workspace.state, [t2], (u) => windowState.isDirty(u))).toEqual([TXT]);
	});
});

describe('#914 B: 1 グループで dirty にして Split Right しても、作り直された元の面は dirty のまま(フォーカスを戻す前から)', () => {
	async function oneGroup(uri: string, content: string): Promise<string> {
		const ws = openDocument(emptyWorkspace(), uri, 'replace', clean).workspace;
		workspace.load(ws);
		workspace.rememberDocument(doc(uri, content));
		windowState.setDocument(doc(uri, content));
		windowState.setRenderResult(uri, await renderForDisplay(uri, content));
		return ws.groups[ws.focused].active;
	}

	it('Markdown: 打つ → Split Right → 元の面(フォーカス外)は dirty・基準の版はディスク・文字あり', async () => {
		const t1 = await oneGroup(MD, MD_CONTENT);
		render(Harness as unknown as Component<Record<string, unknown>>);
		await pmIn(panel(t1));
		await focusedFaceReady();
		typePm('QQ', 1);
		await settleLong();
		expect(windowState.isDirty(MD)).toBe(true);

		const newTab = workspace.splitGroup('right');
		expect(newTab, 'the split happened').not.toBeNull();
		await settleLong();
		await pmIn(panel(t1));
		await settleLong();

		const face = faceOf(MD);
		expect(face.text()).toContain('QQIntro');
		expect(face.baseText?.()).toBe(MD_CONTENT);
		expect(face.dirty, 'the re-created face is dirty before focus returns').toBe(true);
		expect(windowState.isDirty(MD)).toBe(true);
	});

	it('.txt(CodeMirror): 打つ → Split Right → 元の面に文字が残り dirty・基準の版はディスク', async () => {
		const t1 = await oneGroup(TXT, TXT_CONTENT);
		render(Harness as unknown as Component<Record<string, unknown>>);
		const v1 = await cmViewIn(panel(t1));
		await focusedFaceReady();
		typeCm(v1, 'ZZ', 0);
		await settleLong();
		expect(windowState.isDirty(TXT)).toBe(true);

		expect(workspace.splitGroup('right')).not.toBeNull();
		await settleLong();
		const v2 = await cmViewIn(panel(t1));
		await settleLong();

		expect(v2.state.doc.toString()).toBe('ZZ' + TXT_CONTENT);
		const face = faceOf(TXT);
		expect(face.baseText?.()).toBe(TXT_CONTENT);
		expect(face.dirty).toBe(true);
		expect(windowState.isDirty(TXT)).toBe(true);
	});
});

describe('守り: 共有でない文書(右で dirty・下書きあり)は、左のグループを閉じても下書きが残り、確認も出る', () => {
	it('g2 の other で打つ → 下書きを残して g1 へ → t1 を閉じる → other は isDirty・下書きに文字・確認が要る', async () => {
		const { g1, g2, t1, t3 } = await twoGroups(MD, MD_CONTENT);
		// g2 の表を other にし、フォーカスを g2 に(ページの focusGroup 相当)
		workspace.load({ ...workspace.state, groups: { ...workspace.state.groups, [g2]: { ...workspace.state.groups[g2], active: t3 } }, focused: g2 });
		windowState.setDocument(doc(OTHER, OTHER_CONTENT));
		windowState.setRenderResult(OTHER, await renderForDisplay(OTHER, OTHER_CONTENT));
		render(Harness as unknown as Component<Record<string, unknown>>);
		await pmIn(panel(t3));
		await focusedFaceReady();
		typePm('WW', 1);
		await settleLong();
		expect(windowState.isDirty(OTHER)).toBe(true);

		// ページの #leave: 下書きを残してフォーカスを g1 へ
		windowState.stashDraft();
		windowState.fileEditor = null;
		await workspace.focusGroup(g1);
		windowState.setDocument(doc(MD, MD_CONTENT));
		await settleLong();
		expect(windowState.drafts[OTHER]?.text, 'the draft holds the edit').toContain('WWSome');

		await workspace.close([t1]);
		await settleLong();
		await waitFor(() => expect(panel(t1)).toBeNull());
		await settleLong();

		expect(windowState.drafts[OTHER]?.text, 'the draft survives the regroup').toContain('WWSome');

		// ページの復元の effect(+page.svelte: fileEditor が置かれたら takeDraft → applyMerge)を手で行う
		await focusedFaceReady();
		const face = windowState.fileEditor!;
		expect(face.uri).toBe(OTHER);
		const draft = windowState.takeDraft(OTHER)!;
		expect(draft).not.toBeNull();
		if (!face.dirty) face.applyMerge!(draft.text, draft.base);
		await settleLong();

		expect(face.text(), 'the edit is back on the face').toContain('WWSome');
		expect(windowState.isDirty(OTHER)).toBe(true);
		expect(documentsNeedingConfirmation(workspace.state, [t3], (u) => windowState.isDirty(u))).toEqual([OTHER]);
	});
});
