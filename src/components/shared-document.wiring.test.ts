/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— 契約12 の 2〜4・起案時判断 (ac): 同じファイルを 2 つのグループで開くと**文書は 1 つ**
 * (component プロジェクト・JSDOM。TabContent を同じ URI の 2 つのタブで 2 枚マウントし(片方 focused)、本物の Viewer と編集面
 * (CodeMirror=CodeEditor / ProseMirror=MarkdownEditor)で見る。道具は CodeEditor.wiring / MarkdownEditor.wiring / Viewer.unfocused-pane.wiring の家風)
 *
 * 契約12 の 2: 2 つのタブは 1 つの文書を共有する(ディスクの中身・外の変更の追従・未保存の編集・●・保存)。片方で打った文字はもう片方にすぐ出る。
 * 契約12 の 3: スクロール・選択・検索バーと語・Raw Source はタブごと。
 * 契約12 の 4: どちらから保存しても 1 回の保存で、両方が保存済みになる。閉じる確認は文書の最後のタブを閉じるときだけ(純関数=tabs.stage3b)。
 * (ac): undo の履歴は文書ごとに 1 つ(どちらのタブからでも、その文書の最後の編集が戻る)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - 同じ URI の 2 つの pane(TabContent)で、フォーカス中の面(`windowState.fileEditor` の持ち主)に入った編集は、もう片方の面にも出る
 *   (`settle()` の後。1 回の再描画にまとめる (w) は JSDOM では数えない)。フォーカスを入れ替えれば逆向きも同じ
 * - 未保存の状態は文書のもの: `windowState.isDirty(uri)` が真・両方の pane に `unsaved-badge`。`saveFileEditor(windowState.fileEditor)` は
 *   `save_document` を 1 回だけ呼び、両方の pane の札が消える・`isDirty(uri)` が偽・両方の面の文字列は保存した文字列のまま
 * - undo はどちらの面からでも文書の最後の編集を戻す(Ctrl+Z=JSDOM の Mod、既存の家風)。戻った結果は両方の面に出て、`isDirty(uri)` も戻る
 * - 外の変更(`windowState.applyFileChanged` が 'apply')は両方の面に出る(編集ありできれいにマージできる形=追記)。重なる変更の衝突
 *   (`external-conflict`)は文書のもの: フォーカスを入れ替えても、フォーカス中の pane に `external-conflict-banner` が出て、編集は残る
 * - 編集中の文書を別のグループで開く(2 枚目の pane を後からマウント)と、その面はディスクの中身ではなく今の編集後の文字列で出て、札も出る
 * - タブごと(契約12 の 3): 検索バー(`findRequest`)は頼んだ pane にだけ開く。Raw Source(`handle.toggleRaw()`)は押した pane だけ raw になる
 * - **作りは縛らない**: 2 つの CodeMirror / ProseMirror の面が 1 つの EditorState を共有するか、取引を写し合う(relay)かは implementer の選択。
 *   `windowState.drafts`(第2段の下書き)を残すかも縛らない(workspace.move-dirty.wiring.test.ts と両立すること)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 「もう片方にすぐ出る」は非同期を 1 周流した後(`settle()`)で判定(同期の写しも通る)。代案=同期(dispatch の直後)。(w) は JSDOM で測れない
 * - 編集は常にフォーカス中の面から入る(第3段a P1-2 の後、pane を押すとフォーカスが移る)ので、「反対向き」はフォーカスの入れ替えで見る。
 *   代案=フォーカス中でない面に dispatch して写るか(製品では起きない経路)
 * - 衝突の帯は「フォーカス中の pane に出る」だけ縛る(フォーカス中でない pane にも出すかは縛らない。文書の状態=conflict が共有されていれば両方に出せる)
 * - 外の変更の到着は `windowState.applyFileChanged(payload)` と `workspace.applyBackgroundFileChanged(payload)` の両方を呼ぶ。ページ(`+page.svelte`)は
 *   if/else でどちらか一方しか呼ばない(reviewer P3-5)が、ここでは続けて両方を呼び、2 回目がエコーとして捨てられる堅さも見る(判定は変えない)
 *
 * ## 実装前の見立て(赤の理由)
 * - 2 つの面は別々の文書モデルを持ち、打鍵は自分の面にしか入らない → 追従・反対向き・undo(反対側)・後からの pane の中身・編集ありの外部変更
 *   (フォーカス中でない面は下書きが無いのでディスクの中身で作り直される=編集が消える)・衝突の持ち越しが赤。札は `windowState.isDirty` が
 *   下書きを見るので、フォーカス中でない pane の札も赤
 * - 検索バー・Raw Source のタブごとは今の実装で緑(退行の守り。面を共有しすぎたときに赤になる)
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
	return { ...actual, openForDisplay: vi.fn(async (uri: string) => ({ uri, content: '', modified: 1 })) };
});

import { invoke } from '$lib/ipc';
import TabContent from './layout/TabContent.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { emptyWorkspace, openDocument, type Tab, type Workspace } from '$lib/layout/tabs';
import { splitGroup } from '$lib/layout/group-tree';
import { renderForDisplay } from '$lib/file-type';
import { saveFileEditor, type MarkdownEditorHandle } from '../editor/file-editor';
import { textSpots } from '../editor/markdown.testkit';

const invokeMock = vi.mocked(invoke);

// ---------------------------------------------------------------------------
// JSDOM の polyfill(ProseMirror の計測が落ちないように=MarkdownEditor.wiring と同じ)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const ROOT = 'file:///Users/a/notes';
const TXT = `${ROOT}/notes.txt`;
const MD = `${ROOT}/plan.md`;
const TXT_CONTENT = 'one two\nthree\n';
const MD_CONTENT = ['# Plan', '', 'Intro paragraph here.', '', 'Second paragraph.', ''].join('\n');
const clean = { isDirty: () => false };

const doc = (uri: string, content: string): DocumentPayload => ({ uri, content, modified: 1 });

const BADGE = '[data-testid="unsaved-badge"]';
const CONFLICT = '[data-testid="external-conflict-banner"]';
const FIND_INPUT = '[data-testid="find-input"]';

async function settle(rounds = 8) {
	for (let i = 0; i < rounds; i++) await Promise.resolve();
	await tick();
}
async function settleLong() {
	await settle();
	await new Promise((r) => setTimeout(r, 0));
	await settle();
}

/**
 * 同じ URI のタブを 2 つのグループに置く(左=元・右=共有・フォーカスは右)。(ad) の純関数は実装前なので右のタブは手で組む。
 * 窓の今の文書は右(フォーカス中)。store に文書を覚えさせ、窓の描画の結果も置く(ページがすること)。
 */
async function sharedTabs(uri: string, content: string): Promise<{ left: Tab; right: Tab }> {
	const d = doc(uri, content);
	const ws0 = openDocument(emptyWorkspace(), uri, 'replace', clean).workspace;
	const leftGroup = ws0.focused;
	const split = splitGroup(ws0, leftGroup, 'right');
	const rightTabId = split.tabId;
	const ws: Workspace = {
		...split.workspace,
		tabs: { ...split.workspace.tabs, [rightTabId]: { id: rightTabId, content: { kind: 'document', uri } } },
	};
	workspace.load(ws);
	workspace.rememberDocument(d);
	windowState.setDocument(d);
	windowState.setRenderResult(uri, await renderForDisplay(uri, content));
	return { left: ws.tabs[ws.groups[leftGroup].active], right: ws.tabs[rightTabId] };
}

function mountPane(tab: Tab, focused: boolean, extra: Record<string, unknown> = {}) {
	return render(TabContent as unknown as Component<Record<string, unknown>>, { props: { tab, focused, ...extra } });
}

/** その pane の CodeMirror の EditorView(待つ)。 */
async function cmViewOf(container: ParentNode): Promise<EditorView> {
	let view: EditorView | null = null;
	await waitFor(() => {
		const cm = container.querySelector('.code-editor .cm-editor, .markdown-editor .cm-editor');
		expect(cm, 'the pane shows a CodeMirror face').not.toBeNull();
		view = EditorView.findFromDOM(cm as HTMLElement);
		expect(view).not.toBeNull();
	});
	return view!;
}
const cmText = (view: EditorView) => view.state.doc.toString();

/** その pane の ProseMirror の DOM(待つ)。 */
async function pmDomOf(container: ParentNode): Promise<HTMLElement> {
	await waitFor(() => expect(container.querySelector('.markdown-editor .ProseMirror')).not.toBeNull());
	return container.querySelector('.markdown-editor .ProseMirror') as HTMLElement;
}

function typeCm(view: EditorView, s: string, at: number) {
	view.dispatch({ changes: { from: at, insert: s }, selection: { anchor: at + s.length }, userEvent: 'input.type' });
}
function keyOn(target: HTMLElement, k: string, init: KeyboardEventInit = {}) {
	target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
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
const saveCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'save_document');

/** フォーカスを pane A → pane B に入れ替える(ページがすること: 先に外し、次に付ける)。 */
async function swapFocus(from: { rerender: (p: Record<string, unknown>) => Promise<void> }, to: { rerender: (p: Record<string, unknown>) => Promise<void> }) {
	await from.rerender({ focused: false });
	await settle();
	await to.rerender({ focused: true });
	await settleLong();
	expect(windowState.fileEditor, 'the newly focused face owns the window handle').not.toBeNull();
}

beforeEach(() => {
	invokeMock.mockReset();
	invokeMock.mockResolvedValue(null);
	windowState.clearDocument();
	windowState.fileEditor = null;
	windowState.externalRemoved = false;
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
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

// ---------------------------------------------------------------------------
// CodeMirror の面(テキスト)
// ---------------------------------------------------------------------------

describe('契約12 の 2・4・(ac): テキストの面(CodeMirror)— 同じ文書を 2 つの pane で', () => {
	it('フォーカス中の pane で打った文字が、もう片方の pane にすぐ出る。未保存は文書のもの(isDirty・両方の札)', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);
		expect(cmText(v2)).toBe(TXT_CONTENT);

		typeCm(v1, 'X', 0);
		await settleLong();

		expect(cmText(v1)).toBe('X' + TXT_CONTENT);
		expect(cmText(v2), 'the other pane shows the typed text').toBe('X' + TXT_CONTENT);
		expect(windowState.isDirty(TXT)).toBe(true);
		expect(p1.container.querySelector(BADGE), 'Unsaved in the focused pane').not.toBeNull();
		expect(p2.container.querySelector(BADGE), 'Unsaved in the other pane').not.toBeNull();
	});

	it('どちらから保存しても 1 回の保存で、両方が保存済みになる(札が消え、isDirty が偽・文字列は保存した中身のまま)', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);
		typeCm(v1, 'X', 0);
		await settleLong();
		expect(p2.container.querySelector(BADGE)).not.toBeNull();

		await saveFileEditor(windowState.fileEditor!);
		await settleLong();

		expect(saveCalls()).toHaveLength(1);
		expect(saveCalls()[0][1]).toMatchObject({ uri: TXT, content: 'X' + TXT_CONTENT });
		expect(windowState.isDirty(TXT)).toBe(false);
		expect(p1.container.querySelector(BADGE)).toBeNull();
		expect(p2.container.querySelector(BADGE)).toBeNull();
		expect(cmText(v1)).toBe('X' + TXT_CONTENT);
		expect(cmText(v2)).toBe('X' + TXT_CONTENT);
	});

	it('フォーカスを入れ替えると逆向きも同じ: 新しくフォーカスした pane で打った文字が元の pane に出る', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);

		await swapFocus(p1, p2);
		typeCm(v2, 'Y', 0);
		await settleLong();

		expect(cmText(v2)).toBe('Y' + TXT_CONTENT);
		expect(cmText(v1), 'the formerly focused pane follows').toBe('Y' + TXT_CONTENT);
		expect(windowState.isDirty(TXT)).toBe(true);
		expect(windowState.fileEditor?.text()).toBe('Y' + TXT_CONTENT);
	});

	it('(ac) undo の履歴は文書で 1 つ: 片方で打ち、フォーカスを替えたもう片方で Ctrl+Z → 両方が元に戻り、未保存も消える', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);
		typeCm(v1, 'X', 0);
		await settleLong();
		expect(cmText(v2)).toBe('X' + TXT_CONTENT);

		await swapFocus(p1, p2);
		keyOn(v2.contentDOM, 'z', { ctrlKey: true });
		await settleLong();

		expect(cmText(v2), 'undo from the other pane reverts the document').toBe(TXT_CONTENT);
		expect(cmText(v1)).toBe(TXT_CONTENT);
		expect(windowState.isDirty(TXT)).toBe(false);
	});

	it('(ac) 打った pane で undo しても、もう片方に戻った結果が出る', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);
		typeCm(v1, 'X', 0);
		await settleLong();
		expect(cmText(v2), 'the edit reached the other pane first').toBe('X' + TXT_CONTENT);
		keyOn(v1.contentDOM, 'z', { ctrlKey: true });
		await settleLong();
		expect(cmText(v1)).toBe(TXT_CONTENT);
		expect(cmText(v2)).toBe(TXT_CONTENT);
		expect(windowState.isDirty(TXT)).toBe(false);
		expect(p2.container.querySelector(BADGE)).toBeNull();
	});

	it('外の変更の追従は文書のもの: 編集あり+きれいにマージできる変更 → 両方の面にマージ後の文字列。未保存のまま', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);
		typeCm(v1, 'X', 0);
		await settleLong();

		const incoming = doc(TXT, TXT_CONTENT + 'tail\n');
		expect(windowState.applyFileChanged(incoming)).toBe('apply');
		workspace.applyBackgroundFileChanged(incoming);
		await settleLong();

		expect(cmText(v1)).toBe('X' + TXT_CONTENT + 'tail\n');
		expect(cmText(v2), 'the other pane shows the merged text, not the disk text').toBe('X' + TXT_CONTENT + 'tail\n');
		expect(windowState.isDirty(TXT)).toBe(true);
		expect(p2.container.querySelector(BADGE)).not.toBeNull();
	});

	it('重なる外の変更(衝突)は文書のもの: フォーカスを入れ替えても、フォーカス中の pane に衝突の帯が出て編集は残る', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const v1 = await cmViewOf(p1.container);
		const v2 = await cmViewOf(p2.container);
		typeCm(v1, 'X', 0);
		await settleLong();

		const incoming = doc(TXT, 'Z' + TXT_CONTENT);
		expect(windowState.applyFileChanged(incoming)).toBe('external-conflict');
		workspace.applyBackgroundFileChanged(incoming);
		await settleLong();
		expect(p1.container.querySelector(CONFLICT), 'conflict banner in the focused pane').not.toBeNull();
		expect(cmText(v1)).toBe('X' + TXT_CONTENT);

		await swapFocus(p1, p2);
		expect(windowState.fileEditor?.conflict, 'the conflict belongs to the document').toBe(true);
		expect(p2.container.querySelector(CONFLICT), 'conflict banner in the newly focused pane').not.toBeNull();
		expect(cmText(v2), 'my edits are kept in the other pane').toBe('X' + TXT_CONTENT);
	});

	it('編集中の文書を別のグループで開く(後から 2 枚目の pane)→ ディスクの中身ではなく編集後の文字列で出て、札も出る', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const v1 = await cmViewOf(p1.container);
		typeCm(v1, 'X', 0);
		await settleLong();
		expect(windowState.isDirty(TXT)).toBe(true);

		const p2 = mountPane(left, false);
		const v2 = await cmViewOf(p2.container);
		await settleLong();

		expect(cmText(v2), 'the late pane opens on the edited text').toBe('X' + TXT_CONTENT);
		expect(p2.container.querySelector(BADGE)).not.toBeNull();
	});

	it('契約12 の 3(退行の守り): 検索バーは頼んだ pane にだけ開く', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await cmViewOf(p1.container);
		await cmViewOf(p2.container);

		await p1.rerender({ tab: right, focused: true, findRequest: 1 });
		await settleLong();

		expect(p1.container.querySelector(FIND_INPUT), 'find bar in the pane that asked').not.toBeNull();
		expect(p2.container.querySelector(FIND_INPUT), 'no find bar in the other pane').toBeNull();
	});
});

// ---------------------------------------------------------------------------
// ProseMirror の面(Markdown)
// ---------------------------------------------------------------------------

describe('契約12 の 2・3・4・(ac): Markdown の面(ProseMirror)— 同じ文書を 2 つの pane で', () => {
	it('フォーカス中の pane で打った文字が、もう片方の pane に出る。未保存は文書のもの(両方の札)', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await pmDomOf(p1.container);
		const pm2 = await pmDomOf(p2.container);
		await settleLong();
		expect(pm2.textContent).toContain('Intro paragraph here.');

		typePm('QQ', 1);
		await settleLong();

		expect(mdHandle().text()).toContain('QQIntro paragraph here.');
		expect(pm2.textContent, 'the other pane shows the typed text').toContain('QQIntro paragraph here.');
		expect(windowState.isDirty(MD)).toBe(true);
		expect(p1.container.querySelector(BADGE)).not.toBeNull();
		expect(p2.container.querySelector(BADGE)).not.toBeNull();
	});

	it('保存は 1 回で両方が保存済み', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await pmDomOf(p1.container);
		const pm2 = await pmDomOf(p2.container);
		await settleLong();
		typePm('QQ', 1);
		await settleLong();
		expect(p2.container.querySelector(BADGE)).not.toBeNull();

		await saveFileEditor(windowState.fileEditor!);
		await settleLong();

		expect(saveCalls()).toHaveLength(1);
		expect(saveCalls()[0][1]).toMatchObject({ uri: MD, content: mdHandle().text() });
		expect(windowState.isDirty(MD)).toBe(false);
		expect(p1.container.querySelector(BADGE)).toBeNull();
		expect(p2.container.querySelector(BADGE)).toBeNull();
		expect(pm2.textContent, 'the other pane shows the saved text').toContain('QQIntro paragraph here.');
	});

	it('(ac) 片方で打ち、フォーカスを替えたもう片方で Ctrl+Z → 両方が元に戻る', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		const pm1 = await pmDomOf(p1.container);
		const pm2 = await pmDomOf(p2.container);
		await settleLong();
		typePm('QQ', 1);
		await settleLong();
		expect(pm2.textContent).toContain('QQIntro');

		await swapFocus(p1, p2);
		keyOn(pm2, 'z', { ctrlKey: true });
		await settleLong();

		expect(mdHandle().text(), 'undo from the other pane reverts the document').toBe(MD_CONTENT);
		expect(pm2.textContent).not.toContain('QQ');
		expect(pm1.textContent, 'the pane that typed follows').not.toContain('QQ');
		expect(windowState.isDirty(MD)).toBe(false);
	});

	it('編集中の文書を別のグループで開く(後から 2 枚目の pane)→ 編集後の文字列で出る', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		await pmDomOf(p1.container);
		await settleLong();
		typePm('QQ', 1);
		await settleLong();

		const p2 = mountPane(left, false);
		const pm2 = await pmDomOf(p2.container);
		await settleLong();

		expect(pm2.textContent, 'the late pane opens on the edited text').toContain('QQIntro paragraph here.');
		expect(p2.container.querySelector(BADGE)).not.toBeNull();
	});

	it('契約12 の 3(退行の守り): Raw Source は押した pane だけ raw になる', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await pmDomOf(p1.container);
		await pmDomOf(p2.container);
		await settleLong();

		mdHandle().toggleRaw();
		await settleLong();

		expect(mdHandle().raw).toBe(true);
		expect(p1.container.querySelector('.markdown-editor .cm-editor'), 'raw (CodeMirror) in the pane that toggled').not.toBeNull();
		expect(p1.container.querySelector('.markdown-editor .ProseMirror')).toBeNull();
		expect(p2.container.querySelector('.markdown-editor .ProseMirror'), 'the other pane stays rendered').not.toBeNull();
		expect(p2.container.querySelector('.markdown-editor .cm-editor')).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// reviewer の照合(rv-92-3b-report §5)P3-2・P3-3 — 追補 2026-12-04
// ---------------------------------------------------------------------------

/**
 * ## 追補の契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - **P3-3**: window の `beforeprint` には、表のタブ(フォーカス中のグループ)の面だけが応える。表でない面(`focused` でない CodeEditor /
 *   MarkdownEditor)は印刷の描画(`code-editor-print` / `markdown-editor-print`)を作らない(タブが多いと印刷のたびに全部が描くのを避ける)
 * - **P3-2**: 主でない面の Markdown の文書モデルも、主の保存の後は保存した文字列を基準の版(`model().base`)にして origin を付け替える
 *   (主の `markSaved` の後に主でない面も `rekeyAfterSave` 相当=`resyncFollowers` の origin だけの版。state は作り直さない)。主でない面で
 *   Raw Source に入ると、書き出しは主の `text()` と同じ文字列
 *
 * ## 判断の記録
 * - P3-2 の観測は `model().base`(保存した文字列)と raw の文字列の一致。origin の表そのものは見ない(内部)。代案=raw の文字列だけ
 *   (origin の差が文字列に出るのは「保存 → 主でない面で raw → 触る」の後なので、ここで組むには遠い)
 *
 * ## 実装前の見立て(赤の理由)
 * - 面ごとに `beforeprint` を登録し `focused` を見ない → 表でない pane にも印刷の描画が出て P3-3 が赤
 * - 主でない面の `markSaved` は主へ回すだけで自分の `model` を付け替えない → `model().base` が古いままで P3-2 が赤
 */
describe('P3-3: 印刷(beforeprint)には表のタブ(フォーカス中のグループ)の面だけが応える', () => {
	const CM_PRINT = '[data-testid="code-editor-print"]';
	const MD_PRINT = '[data-testid="markdown-editor-print"]';

	it('テキストの面: フォーカス中の pane にだけ印刷の描画が出る。afterprint で消える', async () => {
		const { left, right } = await sharedTabs(TXT, TXT_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await cmViewOf(p1.container);
		await cmViewOf(p2.container);

		window.dispatchEvent(new Event('beforeprint'));
		await waitFor(() => expect(p1.container.querySelector(CM_PRINT), 'the focused pane prepares the print').not.toBeNull());
		await settleLong();
		expect(p2.container.querySelector(CM_PRINT), 'the unfocused pane does not').toBeNull();

		window.dispatchEvent(new Event('afterprint'));
		await settleLong();
		expect(p1.container.querySelector(CM_PRINT)).toBeNull();
	});

	it('Markdown の面: フォーカス中の pane にだけ印刷の描画が出る', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await pmDomOf(p1.container);
		await pmDomOf(p2.container);
		await settleLong();

		window.dispatchEvent(new Event('beforeprint'));
		await waitFor(() => expect(p1.container.querySelector(MD_PRINT), 'the focused pane prepares the print').not.toBeNull());
		await settleLong();
		expect(p2.container.querySelector(MD_PRINT), 'the unfocused pane does not').toBeNull();

		window.dispatchEvent(new Event('afterprint'));
		await settleLong();
		expect(p1.container.querySelector(MD_PRINT)).toBeNull();
	});
});

describe('P3-2: 主でない面の Markdown も、主の保存の後は保存した文字列が基準の版になり、Raw Source は主と同じ文字列を書き出す', () => {
	it('主で打って保存 → フォーカスを主でない面へ → model().base は保存した文字列・toggleRaw の文字列は主の text() と同じ', async () => {
		const { left, right } = await sharedTabs(MD, MD_CONTENT);
		const p1 = mountPane(right, true);
		const p2 = mountPane(left, false);
		await pmDomOf(p1.container);
		await pmDomOf(p2.container);
		await settleLong();
		typePm('QQ', 1);
		await settleLong();
		await saveFileEditor(windowState.fileEditor!);
		await settleLong();
		const saved = mdHandle().text();
		expect(saveCalls()[0][1]).toMatchObject({ content: saved });

		await swapFocus(p1, p2);
		const follower = mdHandle();
		expect(follower.model().base, 'the follower is re-keyed to the saved text').toBe(saved);

		follower.toggleRaw();
		await settleLong();
		const rawView = await cmViewOf(p2.container);
		expect(cmText(rawView), 'raw source of the follower equals the saved text').toBe(saved);
		expect(follower.text()).toBe(saved);
		expect(windowState.isDirty(MD)).toBe(false);
	});
});
