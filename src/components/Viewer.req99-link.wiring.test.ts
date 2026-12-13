/**
 * 要件99 AC-99-3 の受け入れテスト — Markdown の表示と編集の面のリンク(docs/requirements/req-99.md 契約2 の 2・3。component
 * プロジェクト・`Viewer.svelte` を JSDOM にマウントする=Viewer.req92b-link-newtab.wiring.test.ts と同じ家風)
 *
 * - 編集の面(ProseMirror。手元の root の Markdown)= `MarkdownEditor.svelte` の `navigate`
 * - 表示の面(ssh の Markdown など `a[data-vellis-link]` の今の描画)= `Viewer.svelte` の `handleClick`
 *
 * 見ること(AC-99-3):
 * - GitHub・GitLab の URL のクリックは、窓が登録した口(`setExternalLinkTarget` の `openWebTab`)を元のままの URL
 *   (クエリと `#` を含む)で 1 回呼び、`openUrl` を呼ばない
 * - 編集の面では Command・Shift・Command + Shift 付きでも Web のタブ(Web のタブには「新しい窓」が無い=Shift でも今の窓。
 *   `new_window` を呼ばない)。どれも文書を開かず(`open_document` なし)、今のタブはそのまま
 * - `https://example.com/…` は今までどおり `openUrl` を 1 回。口は呼ばない。`mailto:` も今までどおり `openUrl`
 *
 * 口の名前と形は src/lib/external-link.acceptance.test.ts のヘッダ(test-writer 決定 2026-12-10)。本物の `$lib/external-link` を
 * 使い、偽の口(remote= firstfournotes/product-vellis・openWebTab= 記録だけ)を登録する。
 *
 * ## 実装前の見立て(赤の理由)
 * `src/lib/external-link.ts` が無いので import で落ちる(全件が赤)。それが入った後も、部品が `openUrl` を直に呼ぶままなら、
 * GitHub・GitLab の件が赤(口が呼ばれず openUrl が呼ばれる)。example.com・mailto の件は緑。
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
import { emptyWorkspace, tabsOf } from '$lib/layout/tabs';
import { invoke } from '$lib/ipc';
import { openUrl } from '@tauri-apps/plugin-opener';
import { setExternalLinkTarget } from '$lib/external-link';

const invokeMock = vi.mocked(invoke);
const openUrlMock = vi.mocked(openUrl);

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

const REMOTE = 'https://github.com/firstfournotes/product-vellis';
const URL_GH = 'https://github.com/firstfournotes/product-vellis/issues/978?tab=a#issuecomment-1';
const URL_LAB = 'https://gitlab.com/grp/sub/repo';
const URL_EXT = 'https://example.com/x';
const URL_MAIL = 'mailto:a@example.com';

const ROOT = 'file:///Users/a';
const DOC = 'file:///Users/a/notes/plan.md';
const MD = `# Plan\n\nSee [gh](${URL_GH}), [lab](${URL_LAB}), [ext](${URL_EXT}) and [mail](${URL_MAIL}).\n`;

const SSH_ROOT = 'ssh://alice@host.example/srv/notes';
const SSH_DOC = `${SSH_ROOT}/plan.md`;
const SSH_MD = `See [gh](${URL_GH}), [lab](${URL_LAB}) and [ext](${URL_EXT}).\n`;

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

const urisInOrder = () => tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null));

/** 文書を今のタブに開いた状態(ワークスペースは [uri])で Viewer をマウントする。 */
async function mountDoc(uri: string, content: string) {
	const d = doc(uri, content);
	workspace.openDocument(d, 'replace');
	expect(urisInOrder()).toEqual([uri]);
	const r = await renderMarkdown(content, uri);
	const result = render(Viewer, { props: baseProps(d, r.html, r.index) });
	await settleLong();
	return result;
}

const PM = 'article.viewer .markdown-body [data-testid="markdown-editor"] .ProseMirror';

function editorLink(container: ParentNode, label: string): HTMLAnchorElement {
	const a = [...container.querySelectorAll<HTMLAnchorElement>(`${PM} a`)].find((x) => x.textContent === label);
	if (!a) throw new Error(`編集の面にリンク「${label}」が無い`);
	return a;
}
function viewerLink(container: ParentNode, label: string): HTMLAnchorElement {
	const a = [...container.querySelectorAll<HTMLAnchorElement>('article.viewer .markdown-body a')].find((x) => x.textContent === label);
	if (!a) throw new Error(`表示の面にリンク「${label}」が無い`);
	return a;
}
async function click(el: HTMLElement, init: MouseEventInit = {}) {
	await fireEvent.click(el, init);
	await settleLong();
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const openWebTab = vi.fn((_url: string) => 't9');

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
	openWebTab.mockClear();
	setExternalLinkTarget({ remoteWebUrl: () => REMOTE, openWebTab });
	vi.stubGlobal('alert', vi.fn());
});
afterEach(() => {
	cleanup();
	setExternalLinkTarget(null);
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Web のタブになったクリックの後: 口が 1 回(元のままの URL)・openUrl なし・文書も窓も開かない・今のタブのまま。 */
function expectWebTab(url: string, docUri: string) {
	expect(openWebTab).toHaveBeenCalledTimes(1);
	expect(openWebTab).toHaveBeenCalledWith(url);
	expect(openUrlMock).not.toHaveBeenCalled();
	expect(callsOf('open_document')).toHaveLength(0);
	expect(callsOf('new_window')).toHaveLength(0);
	expect(urisInOrder()).toEqual([docUri]);
}
/** 既定のブラウザになったクリックの後: openUrl が 1 回・口は呼ばない・今のタブのまま。 */
function expectBrowser(url: string, docUri: string) {
	expect(openUrlMock).toHaveBeenCalledTimes(1);
	expect(openUrlMock).toHaveBeenCalledWith(url);
	expect(openWebTab).not.toHaveBeenCalled();
	expect(urisInOrder()).toEqual([docUri]);
}

// ---------------------------------------------------------------------------
// 契約2 の 3 — 編集の面(ProseMirror)
// ---------------------------------------------------------------------------

describe('AC-99-3 編集の面(MarkdownEditor の navigate): Git のホストは Web のタブ(修飾キーがあっても)・ほかは openUrl', () => {
	it('GitHub の URL のクリック → 口を 1 回、クエリと # を含めて元のまま。openUrl は呼ばない', async () => {
		const { container } = await mountDoc(DOC, MD);
		await click(editorLink(container, 'gh'));
		expectWebTab(URL_GH, DOC);
	});

	it.each([
		['Command', { metaKey: true }],
		['Shift', { shiftKey: true }],
		['Command + Shift', { metaKey: true, shiftKey: true }],
	] as const)('%s + クリックでも Web のタブ(新しいタブの文書・新しい窓にしない)', async (_name, mods) => {
		const { container } = await mountDoc(DOC, MD);
		await click(editorLink(container, 'gh'), mods);
		expectWebTab(URL_GH, DOC);
	});

	it('gitlab.com の URL も Web のタブ', async () => {
		const { container } = await mountDoc(DOC, MD);
		await click(editorLink(container, 'lab'));
		expectWebTab(URL_LAB, DOC);
	});

	it('https://example.com/… は今までどおり openUrl を 1 回(口は呼ばない)', async () => {
		const { container } = await mountDoc(DOC, MD);
		await click(editorLink(container, 'ext'));
		expectBrowser(URL_EXT, DOC);
	});

	it('https://example.com/… の Command + クリックも openUrl(口は呼ばない)', async () => {
		const { container } = await mountDoc(DOC, MD);
		await click(editorLink(container, 'ext'), { metaKey: true });
		expectBrowser(URL_EXT, DOC);
	});

	it('mailto: は今までどおり openUrl(口は呼ばない)', async () => {
		const { container } = await mountDoc(DOC, MD);
		await click(editorLink(container, 'mail'));
		expectBrowser(URL_MAIL, DOC);
	});
});

// ---------------------------------------------------------------------------
// 契約2 の 2 — 表示の面(ssh の Markdown=今の描画の a[data-vellis-link])
// ---------------------------------------------------------------------------

describe('AC-99-3 表示の面(Viewer の handleClick・ssh の Markdown): Git のホストは Web のタブ・ほかは openUrl', () => {
	it('前提: ssh の Markdown は編集の面を作らず、今の描画のリンクを出す', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);
		expect(container.querySelector(PM), 'ssh では ProseMirror の面は無い').toBeNull();
		expect(viewerLink(container, 'gh').getAttribute('href')).toBe(URL_GH);
	});

	it('GitHub の URL のクリック → 口を 1 回(元のまま)。openUrl は呼ばない', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);
		await click(viewerLink(container, 'gh'));
		expectWebTab(URL_GH, SSH_DOC);
	});

	it('GitHub の URL の Command + クリックも Web のタブ', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);
		await click(viewerLink(container, 'gh'), { metaKey: true });
		expectWebTab(URL_GH, SSH_DOC);
	});

	it('gitlab.com の URL も Web のタブ', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);
		await click(viewerLink(container, 'lab'));
		expectWebTab(URL_LAB, SSH_DOC);
	});

	it('https://example.com/… は今までどおり openUrl を 1 回(口は呼ばない)', async () => {
		windowState.root = SSH_ROOT;
		const { container } = await mountDoc(SSH_DOC, SSH_MD);
		await click(viewerLink(container, 'ext'));
		expectBrowser(URL_EXT, SSH_DOC);
	});
});
