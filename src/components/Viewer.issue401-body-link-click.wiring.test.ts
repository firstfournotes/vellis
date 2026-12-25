/**
 * Issue #401 の受け入れテスト — 閲覧面(今の描画の `a[data-vellis-link]`=ssh の Markdown)の本文のリンクの左クリックで、
 * md 以外(画像・HTML・pdf・動画・音声・3D・テキスト・svg など)も開く(component プロジェクト・`Viewer.svelte` を JSDOM にマウントする=
 * Viewer.req92b-link-newtab.wiring.test.ts / open-failure.wiring.test.ts と同じ家風)
 *
 * 判断の記録の全文= Issue #401 のコメント(2026-12-19)。純関数の値は src/lib/body-link-click.acceptance.test.ts。
 * Markdown の面(ProseMirror=file の Markdown)は MarkdownEditor.issue401-body-link-click.wiring.test.ts。
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - `Viewer.svelte` の `handleClick`: 外部 URL(`isExternal`)は今までどおり先に外へ(openLinkInWebTab / openUrl)。`#…` も今まで通り。
 *   `data-vellis-link` の付いたリンクだけ、`planBodyLinkClick(href, document.uri, { shift: e.shiftKey, meta: e.metaKey })`(src/lib/body-link-click.ts)で決める
 *   - `none` → 何もしない(invoke も alert も無し)。binary(zip など)・`javascript:` `vbscript:` `vellis-asset:` `irc:` `xmpp:` 等
 *   - `new-window` → `invoke('new_window', { path, root: windowState.root })`。失敗は `alert(openInNewWindowFailedMessage(err))`
 *   - `open` → `openForDisplay(uri)`(画像・pdf・動画・音声・3D は `open_binary_document`、ほかは `open_document`)→
 *     `workspace.openDocument(doc, how)`。失敗は `alert(openFileFailedMessage(err))`・今の文書は前のまま
 * - リンクの中の画像(`[![](thumb.png)](full.png)`)はリンク先を開く。素の `<img>`(closest('a') が null)は何もしない
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - `data:` / `mailto:` は `isExternal` なので今までどおり外へ渡る(openUrl)。この 2 つは「invoke を呼ばない」だけを見る(openUrl は見ない)
 * - 危険なスキームの `a[data-vellis-link]` は描画器(sanitize)が作らないので、`html` を手で書いて載せる(「付いていても開かない」の守り)
 * - `data-vellis-link` の無い `<a>`(手で書いた file の URI)は今までどおり何もしない(開く先は data-vellis-link の付いたリンクだけ)
 *
 * ## 実装前の見立て(赤の理由)
 * - md 以外は「Non-md files … noop」なので、開く・新しいタブ・新しい窓・失敗の alert・`#` `?` 付き・日本語・リンク内の画像が赤(未実装)
 * - `a.md#sec` は今の正規表現(`$` で終わる)に合わないので赤
 * - `javascript:alert(1)//a.md`・`vellis-asset://…/a.md`・`irc://…/chan.md` は今の正規表現(.md で終わる)に合って open_document が呼ばれるので赤
 * - binary・素の `<img>`・外部 URL・`#…`・md の既存の動き・ほかの危険なスキーム・data-vellis-link の無いリンクは最初から緑(守り)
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
import { openFileFailedMessage } from '$lib/open-document';
import { openInNewWindowFailedMessage } from '$lib/open-in-new-window';

const invokeMock = vi.mocked(invoke);
const openUrlMock = vi.mocked(openUrl);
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

const SSH_ROOT = 'ssh://alice@host.example/srv/notes';
const SSH_DOC = `${SSH_ROOT}/plan.md`;

const MD = [
	'# Plan',
	'',
	'[png](./a.png) [jpg](./photo.JPG) [svg](./icon.svg) [html](./page.html) [pdf](./doc.pdf) [mp4](./clip.mp4)',
	'[mp3](./song.mp3) [stl](./part.stl) [txt](./notes.txt) [zip](./a.zip) [dir](./sub)',
	'[sec-md](./a.md#sec) [q-png](./b.png?x) [jp](<./写真 1.png>) [up-html](../site/index.html)',
	'[other](./other.md) [upper](./Other.MARKDOWN) [ext](https://e.example/x.png) [mail](mailto:a@b.example) [top](#sec)',
	'',
	'[![thumb](./thumb.png)](./full.png)',
	'',
	'![bare](./bare.png)',
	'',
	'## sec',
	'',
	'Body.',
	'',
].join('\n');

type OpenCmd = 'open_document' | 'open_binary_document';

/** [リンクの文言, 呼ぶコマンド, 開く URI] */
const OPENS: ReadonlyArray<readonly [string, OpenCmd, string]> = [
	['png', 'open_binary_document', `${SSH_ROOT}/a.png`],
	['jpg', 'open_binary_document', `${SSH_ROOT}/photo.JPG`],
	['svg', 'open_document', `${SSH_ROOT}/icon.svg`],
	['html', 'open_document', `${SSH_ROOT}/page.html`],
	['pdf', 'open_binary_document', `${SSH_ROOT}/doc.pdf`],
	['mp4', 'open_binary_document', `${SSH_ROOT}/clip.mp4`],
	['mp3', 'open_binary_document', `${SSH_ROOT}/song.mp3`],
	['stl', 'open_binary_document', `${SSH_ROOT}/part.stl`],
	['txt', 'open_document', `${SSH_ROOT}/notes.txt`],
	['sec-md', 'open_document', `${SSH_ROOT}/a.md`],
	['q-png', 'open_binary_document', `${SSH_ROOT}/b.png`],
	['jp', 'open_binary_document', `${SSH_ROOT}/写真 1.png`],
	['up-html', 'open_document', 'ssh://alice@host.example/srv/site/index.html'],
];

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

/** ssh の Markdown を今のタブに開いた状態で Viewer をマウントする(閲覧面=今の描画)。 */
async function mountSsh(content = MD) {
	windowState.root = SSH_ROOT;
	const d = doc(SSH_DOC, content);
	workspace.openDocument(d, 'replace');
	const r = await renderMarkdown(content, SSH_DOC);
	const result = render(Viewer, { props: baseProps(d, r.html, r.index) });
	await settleLong();
	expect(result.container.querySelector('[data-testid="markdown-editor"]'), '前提: ssh では Markdown の面を作らない').toBeNull();
	return { ...result, doc: d };
}

/** 手で書いた本文の html を載せる(危険なスキームに data-vellis-link が付いた a など、描画器が作らないもの)。 */
async function mountHtml(html: string) {
	windowState.root = SSH_ROOT;
	const d = doc(SSH_DOC, '# Plan\n');
	workspace.openDocument(d, 'replace');
	const result = render(Viewer, { props: baseProps(d, `<h1>Plan</h1><p>${html}</p>`, null) });
	await settleLong();
	return { ...result, doc: d };
}

/** 閲覧面の中の、文言 `label` のリンク。 */
function viewerLink(container: ParentNode, label: string): HTMLAnchorElement {
	const a = [...container.querySelectorAll<HTMLAnchorElement>('article.viewer .markdown-body a')].find((x) => x.textContent === label);
	if (!a) throw new Error(`閲覧面にリンク「${label}」が無い`);
	return a;
}
function viewerImg(container: ParentNode, alt: string): HTMLImageElement {
	const img = [...container.querySelectorAll<HTMLImageElement>('article.viewer .markdown-body img')].find((x) => x.getAttribute('alt') === alt);
	if (!img) throw new Error(`閲覧面に画像「${alt}」が無い`);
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
/** 文書を開く・窓を作るコマンドが 1 つも呼ばれていない。 */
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
	windowState.root = SSH_ROOT;
	bookmarks.list = [];
	invokeMock.mockReset();
	invokeMock.mockImplementation(async (cmd: string, args?: unknown) => {
		if (cmd === 'open_document') return doc((args as { uri: string }).uri, 'text\n');
		if (cmd === 'open_binary_document') return doc((args as { uri: string }).uri, '');
		if (cmd === 'new_window') return 'vellis-2';
		return null;
	});
	openUrlMock.mockClear();
	alertMock.mockReset();
	vi.stubGlobal('alert', alertMock);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// 契約 1・2 — 普通のクリック・Command・Shift
// ---------------------------------------------------------------------------

describe('Issue #401 契約 1・2: 閲覧面の md 以外のリンクの普通のクリック → 開いて今のタブを置き換える', () => {
	it.each(OPENS)('「%s」→ %s(%s)が 1 回・今のタブが置き換わる・new_window も alert も無い', async (label, cmd, uri) => {
		const { container } = await mountSsh();

		await click(viewerLink(container, label));

		expect(openCalls()).toEqual([[cmd, uri]]);
		expect(callsOf('new_window')).toEqual([]);
		expect(urisInOrder()).toEqual([uri]);
		expect(windowState.currentDocument?.uri).toBe(uri);
		expect(alertMock).not.toHaveBeenCalled();
		expect(openUrlMock).not.toHaveBeenCalled();
	});
});

describe('Issue #401 契約 1・2: Command + クリック → 新しいタブ(今のタブは残る)', () => {
	it.each(OPENS.filter(([l]) => ['png', 'html', 'pdf', 'txt', 'mp4', 'svg'].includes(l)))(
		'「%s」→ %s(%s)・右隣に新しいタブで表になる',
		async (label, cmd, uri) => {
			const { container } = await mountSsh();

			await click(viewerLink(container, label), { metaKey: true });

			expect(openCalls()).toEqual([[cmd, uri]]);
			expect(callsOf('new_window')).toEqual([]);
			expect(urisInOrder()).toEqual([SSH_DOC, uri]);
			expect(windowState.currentDocument?.uri).toBe(uri);
		}
	);
});

describe('Issue #401 契約 1・2: Shift + クリック → 新しい窓(Command + Shift も Shift が勝つ)', () => {
	it.each(OPENS.filter(([l]) => ['png', 'html', 'pdf', 'txt', 'jp'].includes(l)))(
		'「%s」→ new_window { path: %s の URI, root: 今の窓の root }・この窓では開かない',
		async (label, _cmd, uri) => {
			const { container } = await mountSsh();

			await click(viewerLink(container, label), { shiftKey: true });
			await click(viewerLink(container, label), { shiftKey: true, metaKey: true });

			expect(callsOf('new_window').map((c) => c[1])).toEqual([
				{ path: uri, root: SSH_ROOT },
				{ path: uri, root: SSH_ROOT },
			]);
			expect(openCalls()).toEqual([]);
			expect(urisInOrder()).toEqual([SSH_DOC]);
			expect(alertMock).not.toHaveBeenCalled();
		}
	);
});

// ---------------------------------------------------------------------------
// 契約 1 — binary は何もしない
// ---------------------------------------------------------------------------

describe('Issue #401 契約 1: binary(zip)のリンクは何もしない(alert も出さない)', () => {
	it.each(MODS)('%s クリック → invoke なし・alert なし・openUrl なし・タブは動かない', async (_m, init) => {
		const { container } = await mountSsh();

		await click(viewerLink(container, 'zip'), init);

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
		expect(openUrlMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});
});

// ---------------------------------------------------------------------------
// 契約 3 — 失敗(要件71)
// ---------------------------------------------------------------------------

describe('Issue #401 契約 3: 開けなければ alert・今の文書は前のまま', () => {
	const REASON = 'No such file or directory (os error 2)';

	it('画像(open_binary_document)が失敗 → alert(openFileFailedMessage)が 1 回・今の文書とタブは前のまま', async () => {
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'open_binary_document') throw REASON;
			return null;
		});
		const { container, doc: d } = await mountSsh();

		await click(viewerLink(container, 'png'));

		expect(openCalls()).toEqual([['open_binary_document', `${SSH_ROOT}/a.png`]]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openFileFailedMessage(REASON));
		expect(windowState.currentDocument).toEqual(d);
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});

	it('HTML(open_document)が失敗 → alert(openFileFailedMessage)が 1 回・今の文書は前のまま', async () => {
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'open_document') throw REASON;
			return null;
		});
		const { container, doc: d } = await mountSsh();

		await click(viewerLink(container, 'html'), { metaKey: true });

		expect(openCalls()).toEqual([['open_document', `${SSH_ROOT}/page.html`]]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openFileFailedMessage(REASON));
		expect(windowState.currentDocument).toEqual(d);
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});

	it('フォルダへのリンク(拡張子なし)→ open_document が断る → alert が 1 回・今の文書は前のまま', async () => {
		const IS_DIR = 'Is a directory (os error 21)';
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'open_document') throw IS_DIR;
			return null;
		});
		const { container, doc: d } = await mountSsh();

		await click(viewerLink(container, 'dir'));

		expect(openCalls()).toEqual([['open_document', `${SSH_ROOT}/sub`]]);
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
		const { container, doc: d } = await mountSsh();

		await click(viewerLink(container, 'pdf'), { shiftKey: true });

		expect(callsOf('new_window').map((c) => c[1])).toEqual([{ path: `${SSH_ROOT}/doc.pdf`, root: SSH_ROOT }]);
		expect(openCalls()).toEqual([]);
		expect(alertMock).toHaveBeenCalledTimes(1);
		expect(alertMock.mock.calls[0]![0]).toBe(openInNewWindowFailedMessage(NW));
		expect(windowState.currentDocument).toEqual(d);
	});
});

// ---------------------------------------------------------------------------
// 契約 4 — リンクの中の画像・素の <img>・外部 URL・`#…`・md の既存の動き
// ---------------------------------------------------------------------------

describe('Issue #401 契約 4: リンクの中の画像と素の <img>', () => {
	it('[![thumb](./thumb.png)](./full.png) の画像のクリック → リンク先(full.png)を open_binary_document で開く', async () => {
		const { container } = await mountSsh();

		await click(viewerImg(container, 'thumb'));

		expect(openCalls()).toEqual([['open_binary_document', `${SSH_ROOT}/full.png`]]);
		expect(urisInOrder()).toEqual([`${SSH_ROOT}/full.png`]);
	});

	it('素の <img>(リンクでない)のクリックは何もしない(修飾キーに関わらず)', async () => {
		const { container } = await mountSsh();

		for (const [, init] of MODS) await click(viewerImg(container, 'bare'), init);

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});
});

describe('Issue #401 契約 4: 外部 URL と `#…` は今までどおり', () => {
	it('https の画像の URL → openUrl(外へ)・invoke は無い(Command でも)', async () => {
		const { container } = await mountSsh();

		await click(viewerLink(container, 'ext'));
		await click(viewerLink(container, 'ext'), { metaKey: true });

		expect(openUrlMock).toHaveBeenCalledTimes(2);
		expect(openUrlMock).toHaveBeenCalledWith('https://e.example/x.png');
		expectNothingOpened();
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});

	it('mailto → openUrl(外へ)・invoke は無い', async () => {
		const { container } = await mountSsh();

		await click(viewerLink(container, 'mail'));

		expect(openUrlMock).toHaveBeenCalledWith('mailto:a@b.example');
		expectNothingOpened();
	});

	it('`#sec`(同じ文書の中)→ 文書を開かない', async () => {
		const { container } = await mountSsh();

		for (const [, init] of MODS) await click(viewerLink(container, 'top'), init);

		expectNothingOpened();
		expect(openUrlMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});
});

describe('Issue #401 契約 4: md のリンクの既存の動きは変えない', () => {
	it('./other.md の普通のクリック → open_document で今のタブを置き換える', async () => {
		const { container } = await mountSsh();

		await click(viewerLink(container, 'other'));

		expect(openCalls()).toEqual([['open_document', `${SSH_ROOT}/other.md`]]);
		expect(urisInOrder()).toEqual([`${SSH_ROOT}/other.md`]);
	});

	it('./Other.MARKDOWN(大文字)も open_document', async () => {
		const { container } = await mountSsh();

		await click(viewerLink(container, 'upper'));

		expect(openCalls()).toEqual([['open_document', `${SSH_ROOT}/Other.MARKDOWN`]]);
	});

	it('Command → 新しいタブ・Shift → 新しい窓(Command + Shift も Shift)', async () => {
		const { container } = await mountSsh();

		await click(viewerLink(container, 'other'), { shiftKey: true, metaKey: true });
		expect(callsOf('new_window').map((c) => c[1])).toEqual([{ path: `${SSH_ROOT}/other.md`, root: SSH_ROOT }]);
		expect(urisInOrder()).toEqual([SSH_DOC]);

		await click(viewerLink(container, 'other'), { metaKey: true });
		expect(openCalls()).toEqual([['open_document', `${SSH_ROOT}/other.md`]]);
		expect(urisInOrder()).toEqual([SSH_DOC, `${SSH_ROOT}/other.md`]);
	});
});

// ---------------------------------------------------------------------------
// 契約 5 — 安全(data-vellis-link が付いていても、file / ssh 以外は開かない)
// ---------------------------------------------------------------------------

describe('Issue #401 契約 5: 危険なスキームの href は data-vellis-link が付いていても何も開かない', () => {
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
	const html = DANGEROUS.map(([label, href]) => `<a href="${href}" data-vellis-link="">${label}</a>`).join(' ');

	it.each(DANGEROUS)('「%s」(%s)→ 修飾キーに関わらず invoke なし・alert なし・openUrl なし', async (label) => {
		const { container } = await mountHtml(html);

		for (const [, init] of MODS) await click(viewerLink(container, label), init);

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
		expect(openUrlMock).not.toHaveBeenCalled();
		expect(urisInOrder()).toEqual([SSH_DOC]);
	});

	it('data: と mailto: に data-vellis-link が付いていても invoke を呼ばない(外へ渡すかは今までどおり)', async () => {
		const { container } = await mountHtml(
			'<a href="data:text/html,x.md" data-vellis-link="">data-md</a> <a href="mailto:a@b.example/x.png" data-vellis-link="">mail-png</a>'
		);

		for (const [, init] of MODS) {
			await click(viewerLink(container, 'data-md'), init);
			await click(viewerLink(container, 'mail-png'), init);
		}

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
	});

	it('data-vellis-link の無い <a>(手で書いた URI)は今までどおり開かない', async () => {
		const { container } = await mountHtml(`<a href="${SSH_ROOT}/no-mark.png">no-mark</a> <a href="${SSH_ROOT}/no-mark.md">no-mark-md</a>`);

		for (const [, init] of MODS) {
			await click(viewerLink(container, 'no-mark'), init);
			await click(viewerLink(container, 'no-mark-md'), init);
		}

		expectNothingOpened();
		expect(alertMock).not.toHaveBeenCalled();
	});
});
