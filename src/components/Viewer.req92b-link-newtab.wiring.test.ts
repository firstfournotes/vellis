/**
 * 要件92 追補b の受け入れテスト(docs/requirements/req-92.md「追補b」契約 2・3・4・Issue #898)— 本文のリンクを新しいタブで開く配線
 * (component プロジェクト・`Viewer.svelte` を JSDOM にマウントする=MarkdownEditor.issue845-link-uri.wiring.test.ts /
 * EditorContextMenu.wiring.test.ts と同じ家風)
 *
 * - 契約 2: 本文のリンク(Markdown の閲覧面・編集面)で、Vellis の中で開けるリンクを **Command + クリック**すると新しいタブ
 *   (`workspace.openDocument(doc, 'new-tab')`=ツリーの Command + クリックと同じ鍵)
 * - 契約 3: 編集面(ProseMirror=ネイティブのメニュー・要件74 第2段 2-6)のリンクの上の右クリック → 先頭に **Open in New Tab**(と区切り線)。
 *   外の URL(http / https)のリンクと、リンクでないところには出さない。押すと新しいタブで開く
 * - 契約 4: 普通のクリック(今のタブを置き換える)・Shift + クリック(新しい窓)は今どおり。Command + Shift は Shift が勝つ(ツリーと同じ)
 *
 * 閲覧面(ssh の Markdown など `a[data-vellis-link]`)の右クリックは `+page.svelte` の持ち場なので、ここでは Command + クリックだけを見る
 * (メニューの描画と実行は ContextMenu.link.wiring.test.ts・+page の走査は context-menu.req92b-link-menu.acceptance.test.ts)。
 * **HTML の表示は範囲外**(理由は context-menu.req92b-link-menu.acceptance.test.ts のヘッダ=sandbox の iframe では修飾キーも右クリックも拾えない)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - `MarkdownEditor.svelte` の `handleClickEvent` → `navigate`: Shift なら今どおり `new_window { path, root }`。それ以外は
 *   `open_document` で開き `workspace.openDocument(doc, event.metaKey ? 'new-tab' : 'replace')`。Option + クリックは今どおり航行しない
 * - `Viewer.svelte` の `handleClick`(閲覧面の `a[data-vellis-link]`・`.md` のリンク): 同じく `metaKey ? 'new-tab' : 'replace'`
 * - `editor-context-menu-handler.ts` の `handleEditorContextMenu`: `event.target` の閉じた `<a>`(host の中)の href を
 *   `openableLinkUri(href, target.uri)` で解いて `buildEditorContextMenu({ …, link })` に渡す。`onAction('open-in-new-tab')` →
 *   `openForDisplay(link)`(`.md` は `open_document`)→ `workspace.openDocument(doc, 'new-tab')`。失敗は `alert(openFileFailedMessage(err))`
 *
 * ## 判定しないもの
 * - 外の URL の Command + クリック(`openUrl` のまま=今どおり)は守りとして 1 件だけ見る。`.md` 以外のリンクの Command + クリックは固定しない
 *   (判断の記録=context-menu.req92b-link-menu.acceptance.test.ts)
 *
 * ## 実装前の見立て(赤の理由)
 * - 編集面・閲覧面とも `workspace.openDocument(doc, 'replace')` 固定なので、Command + クリックで今のタブが置き換わり(タブは増えない)赤。
 *   編集面の右クリックは link を見ないので Open in New Tab が無く赤。普通のクリック・Shift・Option・外の URL の守りは最初から緑
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(async () => 'Cancel'), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/native-menu', () => ({ popupMenu: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/window', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	const fake = { label: 'main', emit: vi.fn(async () => undefined), onFocusChanged: vi.fn(async () => () => {}), listen: vi.fn(async () => () => {}) };
	return { ...actual, getCurrentWindow: () => fake };
});

import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { workspace } from '../stores/workspace.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';
import { render as renderMarkdown } from '../markdown/renderer';
import type { SourceIndex } from '../markdown/types';
import { activeTab, emptyWorkspace, tabsOf } from '$lib/layout/tabs';
import { invoke } from '$lib/ipc';
import { openUrl } from '@tauri-apps/plugin-opener';
import { popupMenu } from '$lib/native-menu';

const invokeMock = vi.mocked(invoke);
const openUrlMock = vi.mocked(openUrl);
const popupMock = vi.mocked(popupMenu);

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

const ROOT = 'file:///Users/a';
const DOC = 'file:///Users/a/notes/plan.md';
const OTHER = 'file:///Users/a/notes/other.md';
const SPACED_DOC = 'file:///Users/a/My Docs/plan.md';
const SPACED_OTHER = 'file:///Users/a/My Docs/メモ 1.md';
const MD = [
	'# Plan',
	'',
	'See [other](./other.md), [ext](https://e.example/x), [sec](#sec), [spaced](<./メモ 1.md>) and plain text.',
	'',
	'## sec',
	'',
	'Body.',
	'',
].join('\n');

const SSH_ROOT = 'ssh://alice@host.example/srv/notes';
const SSH_DOC = `${SSH_ROOT}/plan.md`;
const SSH_OTHER = `${SSH_ROOT}/other.md`;

function doc(uri: string, content: string): DocumentPayload {
	return { uri, content, modified: 1 };
}
function baseProps(d: DocumentPayload, html: string, index: SourceIndex | null) {
	return { document: d, html, index, onRequestAddMark: vi.fn(), onToggleMarks: vi.fn(), marksOpen: false };
}
async function settle(rounds = 8) {
	for (let i = 0; i < rounds; i++) await Promise.resolve();
	await tick();
}
async function settleLong() {
	await settle();
	await new Promise((r) => setTimeout(r, 0));
	await settle();
}

/** 文書を今のタブに開いた状態(ワークスペースは [DOC])で Viewer をマウントする。 */
async function mountDoc(uri: string, content = MD) {
	const d = doc(uri, content);
	workspace.openDocument(d, 'replace');
	expect(urisInOrder()).toEqual([uri]);
	const r = await renderMarkdown(content, uri);
	const result = render(Viewer, { props: baseProps(d, r.html, r.index) });
	await settleLong();
	return result;
}

const PM = 'article.viewer .markdown-body [data-testid="markdown-editor"] .ProseMirror';

/** 編集面(ProseMirror)の中の、文言 `label` のリンク。 */
function editorLink(container: ParentNode, label: string): HTMLAnchorElement {
	const a = [...container.querySelectorAll<HTMLAnchorElement>(`${PM} a`)].find((x) => x.textContent === label);
	if (!a) throw new Error(`編集面にリンク「${label}」が無い`);
	return a;
}
/** 閲覧面(今の描画)の中の、文言 `label` のリンク(`a[data-vellis-link]`)。 */
function viewerLink(container: ParentNode, label: string): HTMLAnchorElement {
	const a = [...container.querySelectorAll<HTMLAnchorElement>('article.viewer .markdown-body a')].find((x) => x.textContent === label);
	if (!a) throw new Error(`閲覧面にリンク「${label}」が無い`);
	return a;
}
async function click(el: HTMLElement, init: MouseEventInit = {}) {
	await fireEvent.click(el, init);
	await settleLong();
}
function rightClick(target: HTMLElement, container: HTMLElement, init: MouseEventInit = {}) {
	const reached = vi.fn();
	container.addEventListener('contextmenu', reached, { once: true });
	const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 50, ...init });
	target.dispatchEvent(ev);
	container.removeEventListener('contextmenu', reached);
	return { ev, reachedAncestor: reached.mock.calls.length > 0 };
}
function lastPopup() {
	const call = popupMock.mock.calls.at(-1);
	if (!call) throw new Error('popupMenu が呼ばれていない');
	const [entries, onAction] = call as unknown as [Array<Record<string, unknown>>, (id: string) => void];
	return { entries, onAction };
}
function shape(entries: Array<Record<string, unknown>>): string[] {
	return entries.map((e) => (e.kind === 'predefined' ? `predefined:${e.item}` : e.kind === 'separator' ? '—' : `${e.kind}:${e.id}`));
}
const EXPECTED_MD_UNPINNED = ['predefined:Cut', 'predefined:Copy', 'predefined:Paste', '—', 'submenu:ctx-format-menu', '—', 'item:reload-file', 'item:pin-to-bookmarks'];

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const openedUris = () => callsOf('open_document').map((c) => String((c[1] as { uri: string }).uri));
const urisInOrder = () => tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null));

beforeEach(() => {
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.fileEditor = null;
	windowState.editBlocked = false;
	windowState.externalRemoved = false;
	windowState.root = ROOT;
	bookmarks.list = [];
	invokeMock.mockReset();
	invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
		if (cmd === 'open_document') return doc((args as { uri: string }).uri, '# Other\n');
		if (cmd === 'new_window') return 'vellis-2';
		return null;
	});
	openUrlMock.mockClear();
	popupMock.mockClear();
	vi.stubGlobal('alert', vi.fn());
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 契約 2・4 — 編集面(ProseMirror)の Command + クリック
// ---------------------------------------------------------------------------

describe('追補b 契約 2 (#898): 編集面のリンクの Command + クリック → 新しいタブ', () => {
	it('Command + クリック → open_document が 1 回(アプリの形の URI)・今のタブの右隣に新しいタブで表になる・new_window は呼ばない', async () => {
		const { container } = await mountDoc(DOC);
		const before = activeTab(workspace.state).id;

		await click(editorLink(container, 'other'), { metaKey: true });

		expect(openedUris()).toEqual([OTHER]);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(urisInOrder()).toEqual([DOC, OTHER]);
		expect(activeTab(workspace.state).id).not.toBe(before);
		expect(windowState.currentDocument?.uri).toBe(OTHER);
	});

	it('空白・日本語のリンク(<./メモ 1.md>)でも新しいタブの URI は字面のまま(#845 と同じ形)', async () => {
		const { container } = await mountDoc(SPACED_DOC);

		await click(editorLink(container, 'spaced'), { metaKey: true });

		expect(openedUris()).toEqual([SPACED_OTHER]);
		expect(urisInOrder()).toEqual([SPACED_DOC, SPACED_OTHER]);
	});

	it('契約 4: 普通のクリックは今のタブを置き換える(タブは増えない)', async () => {
		const { container } = await mountDoc(DOC);

		await click(editorLink(container, 'other'));

		expect(openedUris()).toEqual([OTHER]);
		expect(urisInOrder()).toEqual([OTHER]);
		expect(windowState.currentDocument?.uri).toBe(OTHER);
	});

	it('契約 4: Shift + クリックは新しい窓(new_window { path, root })。Command + Shift も Shift が勝つ(この窓のタブは動かない)', async () => {
		const { container } = await mountDoc(DOC);

		await click(editorLink(container, 'other'), { shiftKey: true });
		expect(callsOf('new_window')).toHaveLength(1);
		expect(callsOf('new_window')[0]?.[1]).toEqual({ path: OTHER, root: ROOT });

		await click(editorLink(container, 'other'), { shiftKey: true, metaKey: true });
		expect(callsOf('new_window')).toHaveLength(2);
		expect(openedUris()).toEqual([]);
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('外の URL の Command + クリックは今どおり openUrl(タブは増えない)。`#…` のリンクも開かない', async () => {
		const { container } = await mountDoc(DOC);

		await click(editorLink(container, 'ext'), { metaKey: true });
		expect(openUrlMock).toHaveBeenCalledTimes(1);
		expect(openUrlMock).toHaveBeenCalledWith('https://e.example/x');

		await click(editorLink(container, 'sec'), { metaKey: true });
		expect(openedUris()).toEqual([]);
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('Option + クリックは今どおり航行しない(カーソルを置く)', async () => {
		const { container } = await mountDoc(DOC);

		await click(editorLink(container, 'other'), { altKey: true, metaKey: true });

		expect(openedUris()).toEqual([]);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(urisInOrder()).toEqual([DOC]);
	});
});

// ---------------------------------------------------------------------------
// 契約 3 — 編集面のリンクの上の右クリック(ネイティブのメニュー)
// ---------------------------------------------------------------------------

describe('追補b 契約 3 (#898): 編集面のリンクの上の右クリック → 先頭に Open in New Tab', () => {
	it('Vellis で開けるリンクの上 → popupMenu の並びは [open-in-new-tab, —, …今の並び]。既定は止め、祖先(+page)に届かない', async () => {
		const { container } = await mountDoc(DOC);

		const { ev, reachedAncestor } = rightClick(editorLink(container, 'other'), container);
		await settleLong();

		expect(ev.defaultPrevented).toBe(true);
		expect(reachedAncestor).toBe(false);
		expect(popupMock).toHaveBeenCalledTimes(1);
		expect(shape(lastPopup().entries)).toEqual(['item:open-in-new-tab', '—', ...EXPECTED_MD_UNPINNED]);
		expect(lastPopup().entries[0]).toMatchObject({ kind: 'item', id: 'open-in-new-tab', label: 'Open in New Tab' });
	});

	it('Open in New Tab を押すと open_document(リンクの行き先・アプリの形)→ 新しいタブで表になる(今のタブは残る)', async () => {
		const { container } = await mountDoc(DOC);
		rightClick(editorLink(container, 'other'), container);
		await settleLong();

		lastPopup().onAction('open-in-new-tab');
		await settleLong();

		expect(openedUris()).toEqual([OTHER]);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(urisInOrder()).toEqual([DOC, OTHER]);
		expect(windowState.currentDocument?.uri).toBe(OTHER);
	});

	it('空白・日本語のリンクの行き先も字面のまま', async () => {
		const { container } = await mountDoc(SPACED_DOC);
		rightClick(editorLink(container, 'spaced'), container);
		await settleLong();

		lastPopup().onAction('open-in-new-tab');
		await settleLong();

		expect(openedUris()).toEqual([SPACED_OTHER]);
		expect(urisInOrder()).toEqual([SPACED_DOC, SPACED_OTHER]);
	});

	it('外の URL(https)のリンクの上では Open in New Tab を出さない(今の並びのまま)', async () => {
		const { container } = await mountDoc(DOC);

		rightClick(editorLink(container, 'ext'), container);
		await settleLong();

		expect(shape(lastPopup().entries)).toEqual(EXPECTED_MD_UNPINNED);
	});

	it('`#…`(文書の中)のリンクの上でも出さない', async () => {
		const { container } = await mountDoc(DOC);

		rightClick(editorLink(container, 'sec'), container);
		await settleLong();

		expect(shape(lastPopup().entries)).toEqual(EXPECTED_MD_UNPINNED);
	});

	it('リンクでないところ(段落の文字)では今の並びのまま', async () => {
		const { container } = await mountDoc(DOC);
		const pm = container.querySelector<HTMLElement>(PM);
		if (!pm) throw new Error('編集面が無い');
		const heading = pm.querySelector<HTMLElement>('h1') ?? pm;

		rightClick(heading, container);
		await settleLong();

		expect(shape(lastPopup().entries)).toEqual(EXPECTED_MD_UNPINNED);
	});

	it('Reload File / Pin to Bookmarks は今どおり後ろに残り、Open in New Tab を足しても id は変わらない', async () => {
		const { container } = await mountDoc(DOC);
		rightClick(editorLink(container, 'other'), container);
		await settleLong();

		const ids = shape(lastPopup().entries);
		expect(ids.indexOf('item:open-in-new-tab')).toBeLessThan(ids.indexOf('item:reload-file'));
		expect(ids.indexOf('item:reload-file')).toBeLessThan(ids.indexOf('item:pin-to-bookmarks'));
	});
});

// ---------------------------------------------------------------------------
// 契約 2・4 — 閲覧面(ssh の Markdown=今の描画の a[data-vellis-link])の Command + クリック
// ---------------------------------------------------------------------------

describe('追補b 契約 2 (#898): 閲覧面(ssh の Markdown)のリンクの Command + クリック → 新しいタブ', () => {
	const SSH_MD = 'See [other](./other.md) and [ext](https://e.example/x).\n';

	it('前提: ssh の Markdown は編集面を作らず、今の描画の a[data-vellis-link] を出す', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);
		expect(container.querySelector(PM), 'ssh では ProseMirror の面は無い').toBeNull();
		const a = viewerLink(container, 'other');
		expect(a.hasAttribute('data-vellis-link')).toBe(true);
		expect(a.getAttribute('href')).toBe(SSH_OTHER);
	});

	it('Command + クリック → open_document(そのリンクの URI)が 1 回・右隣に新しいタブで表になる', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);

		await click(viewerLink(container, 'other'), { metaKey: true });

		expect(openedUris()).toEqual([SSH_OTHER]);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(urisInOrder()).toEqual([SSH_DOC, SSH_OTHER]);
		expect(windowState.currentDocument?.uri).toBe(SSH_OTHER);
	});

	it('契約 4: 普通のクリックは今のタブを置き換え、Shift + クリックは新しい窓(Command + Shift も Shift が勝つ)', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);

		await click(viewerLink(container, 'other'), { shiftKey: true, metaKey: true });
		expect(callsOf('new_window')).toHaveLength(1);
		expect(callsOf('new_window')[0]?.[1]).toEqual({ path: SSH_OTHER, root: SSH_ROOT });
		expect(urisInOrder()).toEqual([SSH_DOC]);

		await click(viewerLink(container, 'other'));
		expect(openedUris()).toEqual([SSH_OTHER]);
		expect(urisInOrder()).toEqual([SSH_OTHER]);
	});

	it('外の URL の Command + クリックは今どおり openUrl(タブは増えない)', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);

		await click(viewerLink(container, 'ext'), { metaKey: true });

		expect(openUrlMock).toHaveBeenCalledWith('https://e.example/x');
		expect(openedUris()).toEqual([]);
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});
});
