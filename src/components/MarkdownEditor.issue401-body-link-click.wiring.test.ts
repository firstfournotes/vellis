/**
 * Issue #401 の受け入れテスト — Markdown の面(ProseMirror=file の Markdown)の本文のリンクの左クリックで、md 以外(画像・HTML・pdf・
 * 動画・音声・3D・テキスト・svg など)も開く(component プロジェクト・JSDOM に Viewer を載せる=MarkdownEditor.wiring.test.ts の「航行」・
 * Viewer.req92b-link-newtab.wiring.test.ts と同じ家風)
 *
 * 判断の記録の全文= Issue #401 のコメント(2026-12-19)。純関数の値は src/lib/body-link-click.acceptance.test.ts。
 * 閲覧面(ssh の Markdown の `a[data-vellis-link]`)は Viewer.issue401-body-link-click.wiring.test.ts。
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - `MarkdownEditor.svelte` の `navigate`: 外部 URL(`isExternal`)は今までどおり先に外へ(openLinkInWebTab / openUrl)。`#…` も今まで通り。
 *   それ以外は `planBodyLinkClick(href, uri, { shift: how.newWindow, meta: how.newTab })`(src/lib/body-link-click.ts)で決める
 *   (リンクの mark の href は原文のまま=sanitize を通らないので、`javascript:` 等もここで落ちる)
 *   - `none` → 何もしない(invoke も alert も無し)
 *   - `new-window` → `invoke('new_window', { path, root: windowState.root })`。失敗は `alert(openInNewWindowFailedMessage(err))`
 *   - `open` → `openForDisplay(uri)`(画像・pdf・動画・音声・3D は `open_binary_document`、ほかは `open_document`)→
 *     `workspace.openDocument(doc, how)`(未保存なら置き換えず新しいタブ=要件92 契約8 の 1)。失敗は `alert(openFileFailedMessage(err))`
 * - Option + クリックは今どおり航行しない。リンクの中の画像はリンク先を開く。素の画像(リンクでない)は何もしない
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - 参照リンク(`[x][r]` と `[r]: ./r.png`)も同じ動き(面の a の href は定義の URL=linkView)。契約の「リンクの mark の href」に含める
 * - `data:` / `mailto:` は `isExternal` なので今までどおり外へ渡る(openUrl)。この 2 つは「invoke を呼ばない」だけを見る
 *
 * ## 実装前の見立て(赤の理由)
 * - `navigate` は `.md`・`.markdown`・`.mdx` 以外を何もしないので、md 以外を開く・新しいタブ・新しい窓・失敗の alert・`?` 付き・
 *   日本語・リンク内の画像・参照リンク・未保存のときの新しいタブが赤(未実装)
 * - `javascript:alert(1)//a.md`・`vbscript:…//a.md`・`vellis-asset://…/a.md`・`irc://…/chan.md`・`xmpp:…/x.md` は今の正規表現(.md で終わる)に
 *   合って open_document / new_window が呼ばれるので赤
 * - binary・素の画像・外部 URL・`#…`・Option・md の既存の動き(`a.md#sec` を含む)・ほかの危険なスキームは最初から緑(守り)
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
import type { MarkdownEditorHandle } from '../editor/file-editor';
import { emptyWorkspace, tabsOf } from '$lib/layout/tabs';
import { invoke } from '$lib/ipc';
import { message } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { openFileFailedMessage } from '$lib/open-document';
import { openInNewWindowFailedMessage } from '$lib/open-in-new-window';

const invokeMock = vi.mocked(invoke);
const openUrlMock = vi.mocked(openUrl);
const messageMock = vi.mocked(message);
const alertMock = vi.fn((_m?: unknown) => {});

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
const DIR = 'file:///Users/a/notes';

const MD = [
	'# Plan',
	'',
	'[png](./a.png) [jpg](./photo.JPG) [svg](./icon.svg) [html](./page.html) [pdf](./doc.pdf) [mp4](./clip.mp4)',
	'[mp3](./song.mp3) [stl](./part.stl) [txt](./notes.txt) [zip](./a.zip) [dir](./sub)',
	'[sec-md](./a.md#sec) [q-png](./b.png?x) [jp](<./写真 1.png>) [outside](../../b/c.html) [ssh-pdf](ssh://bob@other.example/x/y.pdf)',
	'[ref-png][r] [other](./other.md) [upper](./Other.MARKDOWN) [ext](https://e.example/x.png) [mail](mailto:a@b.example) [top](#sec)',
	'',
	'[![thumb](./thumb.png)](./full.png)',
	'',
	'![bare](./bare.png)',
	'',
	'## sec',
	'',
	'Body.',
	'',
	'[r]: ./r.png',
	'',
].join('\n');

type OpenCmd = 'open_document' | 'open_binary_document';

/** [リンクの文言, 呼ぶコマンド, 開く URI] */
const OPENS: ReadonlyArray<readonly [string, OpenCmd, string]> = [
	['png', 'open_binary_document', `${DIR}/a.png`],
	['jpg', 'open_binary_document', `${DIR}/photo.JPG`],
	['svg', 'open_document', `${DIR}/icon.svg`],
	['html', 'open_document', `${DIR}/page.html`],
	['pdf', 'open_binary_document', `${DIR}/doc.pdf`],
	['mp4', 'open_binary_document', `${DIR}/clip.mp4`],
	['mp3', 'open_binary_document', `${DIR}/song.mp3`],
	['stl', 'open_binary_document', `${DIR}/part.stl`],
	['txt', 'open_document', `${DIR}/notes.txt`],
	['q-png', 'open_binary_document', `${DIR}/b.png`],
	['jp', 'open_binary_document', `${DIR}/写真 1.png`],
	['outside', 'open_document', 'file:///Users/b/c.html'],
	['ssh-pdf', 'open_binary_document', 'ssh://bob@other.example/x/y.pdf'],
	['ref-png', 'open_binary_document', `${DIR}/r.png`],
];

function doc(uri: string, content: string): DocumentPayload {
	return { uri, content, modified: 1 };
}
function baseProps(d: DocumentPayload, html: string, index: SourceIndex | null) {
	return { document: d, html, index, onRequestAddMark: vi.fn(), onToggleMarks: vi.fn(), marksOpen: false, fileEditor: true };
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

const PM = 'article.viewer .markdown-body [data-testid="markdown-editor"] .ProseMirror';
const urisInOrder = () => tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null));

/** file の Markdown を今のタブに開いた状態で Viewer をマウントする(Markdown の面=ProseMirror)。 */
async function mountMd(content = MD) {
	const d = doc(DOC, content);
	workspace.openDocument(d, 'replace');
	const r = await renderMarkdown(content, DOC);
	const result = render(Viewer, { props: baseProps(d, r.html, r.index) });
	await settleLong();
	expect(result.container.querySelector(PM), '前提: file の Markdown は ProseMirror の面').not.toBeNull();
	return { ...result, doc: d };
}

function handle(): MarkdownEditorHandle {
	const h = windowState.fileEditor as MarkdownEditorHandle | null;
	if (!h || h.kind !== 'markdown') throw new Error('Markdown の handle が無い');
	return h;
}
/** 面の中の、文言 `label` のリンク。 */
function editorLink(container: ParentNode, label: string): HTMLAnchorElement {
	const a = [...container.querySelectorAll<HTMLAnchorElement>(`${PM} a`)].find((x) => x.textContent === label);
	if (!a) throw new Error(`面にリンク「${label}」が無い`);
	return a;
}
function editorImg(container: ParentNode, alt: string): HTMLImageElement {
	const img = [...container.querySelectorAll<HTMLImageElement>(`${PM} img`)].find((x) => x.getAttribute('alt') === alt);
	if (!img) throw new Error(`面に画像「${alt}」が無い`);
	return img;
}
async function click(el: HTMLElement, init: MouseEventInit = {}) {
	await fireEvent.click(el, init);
	await settleLong();
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
/** open_document と open_binary_document の両方を、呼ばれた順に [コマンド, uri] で。 */
const openCalls = () =>
	invokeMock.mock.calls
		.filter((c) => c[0] === 'open_document' || c[0] === 'open_binary_document')
		.map((c) => [c[0], String((c[1] as { uri: string }).uri)] as const);
function expectNothingOpened() {
	expect(openCalls()).toEqual([]);
	expect(callsOf('new_window')).toEqual([]);
}

const MODS: ReadonlyArray<readonly [string, MouseEventInit]> = [
	['普通', {}],
	['Command', { metaKey: true }],
	['Shift', { shiftKey: true }],
	['Command + Shift', { shiftKey: true, metaKey: true }],
];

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
		if (cmd === 'open_document') return doc((args as { uri: string }).uri, 'text\n');
		if (cmd === 'open_binary_document') return doc((args as { uri: string }).uri, '');
		if (cmd === 'new_window') return 'vellis-2';
		return null;
	});
	openUrlMock.mockClear();
	messageMock.mockClear();
	alertMock.mockReset();
	vi.stubGlobal('alert', alertMock);
});
afterEach(() => {
	cleanup();
	windowState.clearDocument();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 契約 1・2 — 普通のクリック・Command・Shift
// ---------------------------------------------------------------------------

describe('Issue #401 契約 1・2: Markdown の面の md 以外のリンクの普通のクリック → 開いて今のタブを置き換える', () => {
	it.each(OPENS)('「%s」→ %s(%s)が 1 回・今のタブが置き換わる・new_window も alert も確認も無い', async (label, cmd, uri) => {
		const { container } = await mountMd();

		await click(editorLink(container, label));

		expect(openCalls()).toEqual([[cmd, uri]]);
		expect(callsOf('new_window')).toEqual([]);
		expect(urisInOrder()).toEqual([uri]);
		expect(windowState.currentDocument?.uri).toBe(uri);
		expect(alertMock).not.toHaveBeenCalled();
		expect(messageMock).not.toHaveBeenCalled();
		expect(openUrlMock).not.toHaveBeenCalled();
	});
});

describe('Issue #401 契約 1・2: Command + クリック → 新しいタブ(今のタブは残る)', () => {
	it.each(OPENS.filter(([l]) => ['png', 'html', 'pdf', 'txt', 'mp3', 'svg', 'jp'].includes(l)))(
		'「%s」→ %s(%s)・右隣に新しいタブで表になる',
		async (label, cmd, uri) => {
			const { container } = await mountMd();

			await click(editorLink(container, label), { metaKey: true });

			expect(openCalls()).toEqual([[cmd, uri]]);
			expect(callsOf('new_window')).toEqual([]);
			expect(urisInOrder()).toEqual([DOC, uri]);
			expect(windowState.currentDocument?.uri).toBe(uri);
		}
	);
});

describe('Issue #401 契約 1・2: Shift + クリック → 新しい窓(Command + Shift も Shift が勝つ)', () => {
	it.each(OPENS.filter(([l]) => ['png', 'html', 'pdf', 'txt', 'jp', 'outside'].includes(l)))(
		'「%s」→ new_window { path: %s の URI, root: 今の窓の root }・この窓では開かない',
		async (label, _cmd, uri) => {
			const { container } = await mountMd();

			await click(editorLink(container, label), { shiftKey: true });
			await click(editorLink(container, label), { shiftKey: true, metaKey: true });

			expect(callsOf('new_window').map((c) => c[1])).toEqual([
				{ path: uri, root: ROOT },
				{ path: uri, root: ROOT },
			]);
			expect(openCalls()).toEqual([]);
			expect(urisInOrder()).toEqual([DOC]);
			expect(alertMock).not.toHaveBeenCalled();
		}
	);
});

describe('Issue #401 契約 2: 未保存のときの普通のクリックは、置き換えず右隣の新しいタブ(要件92 契約8 の 1=workspace の既存の動き)', () => {
	it('面を編集してから png のリンクを普通のクリック → 確認なしで open_binary_document・元のタブは残り未保存のまま', async () => {
		const { container } = await mountMd();
		const v = handle().view;
		v.dispatch(v.state.tr.insertText('x', 1));
		await settleLong();
		expect(handle().dirty).toBe(true);

		await click(editorLink(container, 'png'));

		expect(messageMock).not.toHaveBeenCalled();
		expect(openCalls()).toEqual([['open_binary_document', `${DIR}/a.png`]]);
		expect(urisInOrder()).toEqual([DOC, `${DIR}/a.png`]);
		expect(windowState.isDirty(DOC)).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// 契約 1 — binary は何もしない
// ---------------------------------------------------------------------------

describe('Issue #401 契約 1: binary(zip)のリンクは何もしない(alert も出さない)', () => {
	it.each(MODS)('%s クリック → invoke なし・alert なし・openUrl なし・タブは動かない', async (_m, init) => {
		const { container } = await mountMd();

		await click(editorLink(container, 'zip'), init);

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
		expect(openUrlMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([DOC]);
	});
});

// ---------------------------------------------------------------------------
// 契約 3 — 失敗(要件71)
// ---------------------------------------------------------------------------

describe('Issue #401 契約 3: 開けなければ alert・今の文書は前のまま', () => {
	const REASON = 'No such file or directory (os error 2)';

	it('pdf(open_binary_document)が失敗 → alert(openFileFailedMessage)が 1 回・今の文書とタブは前のまま', async () => {
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'open_binary_document') throw REASON;
			return null;
		});
		const { container, doc: d } = await mountMd();

		await click(editorLink(container, 'pdf'));

		expect(openCalls()).toEqual([['open_binary_document', `${DIR}/doc.pdf`]]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openFileFailedMessage(REASON));
		expect(windowState.currentDocument).toEqual(d);
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('HTML(open_document)が失敗(Command)→ alert(openFileFailedMessage)が 1 回・タブは増えない', async () => {
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'open_document') throw REASON;
			return null;
		});
		const { container, doc: d } = await mountMd();

		await click(editorLink(container, 'html'), { metaKey: true });

		expect(openCalls()).toEqual([['open_document', `${DIR}/page.html`]]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openFileFailedMessage(REASON));
		expect(windowState.currentDocument).toEqual(d);
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('フォルダへのリンク(拡張子なし)→ open_document が断る → alert が 1 回・今の文書は前のまま', async () => {
		const IS_DIR = 'Is a directory (os error 21)';
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'open_document') throw IS_DIR;
			return null;
		});
		const { container, doc: d } = await mountMd();

		await click(editorLink(container, 'dir'));

		expect(openCalls()).toEqual([['open_document', `${DIR}/sub`]]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openFileFailedMessage(IS_DIR));
		expect(windowState.currentDocument).toEqual(d);
	});

	it('新しい窓(new_window)が失敗 → alert(openInNewWindowFailedMessage)が 1 回・この窓では開かない', async () => {
		const NW = 'window creation failed';
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'new_window') throw NW;
			return null;
		});
		const { container, doc: d } = await mountMd();

		await click(editorLink(container, 'png'), { shiftKey: true });

		expect(callsOf('new_window').map((c) => c[1])).toEqual([{ path: `${DIR}/a.png`, root: ROOT }]);
		expect(openCalls()).toEqual([]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openInNewWindowFailedMessage(NW));
		expect(windowState.currentDocument).toEqual(d);
	});
});

// ---------------------------------------------------------------------------
// 契約 4 — リンクの中の画像・素の画像・Option・外部 URL・`#…`・md の既存の動き
// ---------------------------------------------------------------------------

describe('Issue #401 契約 4: リンクの中の画像と素の画像', () => {
	it('[![thumb](./thumb.png)](./full.png) の画像のクリック → リンク先(full.png)を open_binary_document で開く', async () => {
		const { container } = await mountMd();
		const img = editorImg(container, 'thumb');
		expect(img.closest('a')?.getAttribute('href'), '前提: 画像はリンクの中').toBe('./full.png');

		await click(img);

		expect(openCalls()).toEqual([['open_binary_document', `${DIR}/full.png`]]);
		expect(urisInOrder()).toEqual([`${DIR}/full.png`]);
	});

	it('素の画像(リンクでない)のクリックは何もしない(修飾キーに関わらず)', async () => {
		const { container } = await mountMd();
		const img = editorImg(container, 'bare');
		expect(img.closest('a'), '前提: 素の画像はリンクの外').toBeNull();

		for (const [, init] of MODS) await click(img, init);

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([DOC]);
	});
});

describe('Issue #401 契約 4: Option・外部 URL・`#…` は今までどおり', () => {
	it('Option + クリック(png)は航行しない(カーソルを置く)', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'png'), { altKey: true });
		await click(editorLink(container, 'png'), { altKey: true, metaKey: true });
		await click(editorLink(container, 'png'), { altKey: true, shiftKey: true });

		expectNothingOpened();
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('https の画像の URL → openUrl(外へ)・invoke は無い(Command でも)', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'ext'));
		await click(editorLink(container, 'ext'), { metaKey: true });

		expect(openUrlMock).toHaveBeenCalledTimes(2);
		expect(openUrlMock).toHaveBeenCalledWith('https://e.example/x.png');
		expectNothingOpened();
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('mailto → openUrl(外へ)・invoke は無い', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'mail'));

		expect(openUrlMock).toHaveBeenCalledWith('mailto:a@b.example');
		expectNothingOpened();
	});

	it('`#sec`(同じ文書の中)→ 文書を開かない', async () => {
		const { container } = await mountMd();

		for (const [, init] of MODS) await click(editorLink(container, 'top'), init);

		expectNothingOpened();
		expect(openUrlMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([DOC]);
	});
});

describe('Issue #401 契約 4: md のリンクの既存の動きは変えない', () => {
	it('./other.md の普通のクリック → open_document で今のタブを置き換える', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'other'));

		expect(openCalls()).toEqual([['open_document', `${DIR}/other.md`]]);
		expect(urisInOrder()).toEqual([`${DIR}/other.md`]);
	});

	it('./a.md#sec → `#sec` を落として open_document', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'sec-md'));

		expect(openCalls()).toEqual([['open_document', `${DIR}/a.md`]]);
	});

	it('./Other.MARKDOWN(大文字)も open_document', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'upper'));

		expect(openCalls()).toEqual([['open_document', `${DIR}/Other.MARKDOWN`]]);
	});

	it('Command → 新しいタブ・Shift → 新しい窓(Command + Shift も Shift)', async () => {
		const { container } = await mountMd();

		await click(editorLink(container, 'other'), { shiftKey: true, metaKey: true });
		expect(callsOf('new_window').map((c) => c[1])).toEqual([{ path: `${DIR}/other.md`, root: ROOT }]);
		expect(urisInOrder()).toEqual([DOC]);

		await click(editorLink(container, 'other'), { metaKey: true });
		expect(openCalls()).toEqual([['open_document', `${DIR}/other.md`]]);
		expect(urisInOrder()).toEqual([DOC, `${DIR}/other.md`]);
	});
});

// ---------------------------------------------------------------------------
// 契約 5 — 安全(リンクの mark の href は原文のまま=sanitize を通らない)
// ---------------------------------------------------------------------------

describe('Issue #401 契約 5: 危険なスキームのリンクは何も開かない(invoke を呼ばない)', () => {
	/** [文言, href] — file / ssh 以外のスキーム。.md・.png で終わるものは今の正規表現を通り抜ける形 */
	const DANGEROUS: ReadonlyArray<readonly [string, string]> = [
		['js-md', 'javascript:alert(1)//a.md'],
		['js-png', 'javascript:alert(1)//x.png'],
		['js-upper', 'JavaScript:alert(1)//b.markdown'],
		['vb', 'vbscript:msgbox(1)//a.md'],
		['asset-md', 'vellis-asset://local/Users/a/notes/a.md'],
		['asset-png', 'vellis-asset://local/Users/a/notes/a.png'],
		['irc', 'irc://irc.example/chan.md'],
		['xmpp', 'xmpp:a@b.example/x.md'],
		['ftp', 'ftp://ftp.example/a.pdf'],
	];
	const DANGEROUS_MD = ['# Plan', '', DANGEROUS.map(([label, href]) => `[${label}](${href})`).join(' '), ''].join('\n');

	it('前提: 面のリンクの href は原文のまま', async () => {
		const { container } = await mountMd(DANGEROUS_MD);
		for (const [label, href] of DANGEROUS) expect(editorLink(container, label).getAttribute('href')).toBe(href);
	});

	it.each(DANGEROUS)('「%s」(%s)→ 修飾キーに関わらず invoke なし・alert なし・openUrl なし', async (label) => {
		const { container } = await mountMd(DANGEROUS_MD);

		for (const [, init] of MODS) await click(editorLink(container, label), init);

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
		expect(openUrlMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([DOC]);
	});

	it('data: と mailto: は invoke を呼ばない(外へ渡すかは今までどおり)', async () => {
		const { container } = await mountMd(['# Plan', '', '[data-md](data:text/html,x.md) [mail-png](mailto:a@b.example/x.png)', ''].join('\n'));

		for (const [, init] of MODS) {
			await click(editorLink(container, 'data-md'), init);
			await click(editorLink(container, 'mail-png'), init);
		}

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
	});
});
