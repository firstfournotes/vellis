/**
 * 要件131 の受け入れテスト — Markdown の編集の面と表示の面のリンク(docs/requirements/req-131.md 契約2 の 1〜4・2026-12-23。component
 * プロジェクト・`Viewer.svelte` を JSDOM にマウントする=Viewer.req99-link.wiring.test.ts と同じ家風)
 *
 * - 編集の面(ProseMirror。手元の root の Markdown)= `MarkdownEditor.svelte` の `handleClickEvent` / `navigate`
 * - 表示の面(ssh の Markdown など `a[data-vellis-link]` の今の描画)= `Viewer.svelte` の `handleClick`
 *
 * 見る AC:
 * - **AC-131-4**: Git のホストの URL(github.com・gitlab.com・root の remote のホスト)の Command + Option + クリックは `openUrl` だけを、
 *   ふつうのクリックは Web のタブ(登録した口の `openWebTab`)だけを呼ぶ
 * - **AC-131-5**: 編集の面の Option + クリックは何も開かない。手元の文書へのリンクと `https://example.com/` は、修飾キーのどの組でも
 *   今と同じ働き(下の表が 2026-12-23 の働き)
 * - **AC-131-6** の編集の面: 右クリックの Open in Browser は Git のホストの URL の上だけで先頭に出て、押すと `openUrl` だけ
 *   (表示の面の右クリックは +page の持ち場= src/lib/req131.page-wiring.acceptance.test.ts と ContextMenu.req131.wiring.test.ts)
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - 表示の面の Option だけのクリック(Git のホスト)は、今までどおり Web のタブ(例外は Command + Option だけ)。編集の面では何も開かない
 * - Command + Option に Shift や Control も足した組は、Git のホストでは決めていないので判定しない
 * - 編集の面の Option + クリックで「カーソルが置かれる」ことは JSDOM では見えない(位置の計算が無い)。開かないことだけを見る
 *
 * ## 実装前の見立て(赤の理由)
 * 編集の面の Command + Option + クリックは Option で止まって何も開かず、表示の面では Web のタブになる → 赤。右クリックの Open in Browser が
 * 無い → 赤。ふつうのクリック・Option だけ・手元の文書・example.com の表は最初から緑(変えないことの守り)。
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
import { popupMenu } from '$lib/native-menu';
import { setExternalLinkTarget } from '$lib/external-link';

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

const REMOTE = 'https://github.com/firstfournotes/product-vellis';
const URL_GH = 'https://github.com/firstfournotes/product-vellis/issues/978?tab=a#issuecomment-1';
const URL_LAB = 'https://gitlab.com/grp/sub/repo';
const URL_REMOTE = 'https://git.example.co.jp/grp/repo/issues/2';
const URL_EXT = 'https://example.com/';

const ROOT = 'file:///Users/a';
const DOC = 'file:///Users/a/notes/plan.md';
const OTHER = 'file:///Users/a/notes/other.md';
const LINKS = `See [gh](${URL_GH}), [lab](${URL_LAB}), [own](${URL_REMOTE}), [ext](${URL_EXT}) and [other](./other.md).\n`;
const MD = `# Plan\n\n${LINKS}`;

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
	popupMock.mockClear();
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

/** 編集の面 / 表示の面のどちらかを開く。 */
type Surface = 'editor' | 'viewer';
interface Opened {
	uri: string;
	link: (label: string) => HTMLAnchorElement;
	container: HTMLElement;
}
async function open(surface: Surface): Promise<Opened> {
	const ssh = surface === 'viewer';
	windowState.root = ssh ? SSH_ROOT : ROOT;
	const uri = ssh ? SSH_DOC : DOC;
	const { container } = await mountDoc(uri, ssh ? LINKS : MD);
	expect(container.querySelector(PM) !== null, '仕立て: 手元は編集の面・ssh は表示の面').toBe(!ssh);
	return { uri, container, link: (label) => (ssh ? viewerLink(container, label) : editorLink(container, label)) };
}

/** クリックで起きたことの一覧(何も起きなければ空)。 */
function happened(): string[] {
	return [
		...openUrlMock.mock.calls.map((c) => `browser ${c.join(' ')}`),
		...openWebTab.mock.calls.map((c) => `web ${c.join(' ')}`),
		...callsOf('new_window').map((c) => `window ${(c[1] as { path: string }).path}`),
		...callsOf('open_document').map((c) => `document ${(c[1] as { uri: string }).uri}`),
	];
}

const GIT_LINKS = [
	['gh', URL_GH],
	['lab', URL_LAB],
	['own', URL_REMOTE],
] as const;
const CMD_OPT = { metaKey: true, altKey: true };

beforeEach(() => {
	// 窓の root の remote が GitHub でも gitlab.com でもないとき(契約の「Git のホストの URL」の 3 つ目)
	setExternalLinkTarget({ remoteWebUrl: () => 'https://git.example.co.jp/grp/repo', openWebTab });
});

// ---------------------------------------------------------------------------
// AC-131-4 — Git のホストの URL
// ---------------------------------------------------------------------------

describe.each(['editor', 'viewer'] as const)('AC-131-4 Git のホストの URL(%s の面)', (surface) => {
	it.each(GIT_LINKS)('%s: Command + Option + クリック → openUrl(元のままの URL) だけを 1 回。今のタブはそのまま', async (label, url) => {
		const { uri, link } = await open(surface);
		await click(link(label), CMD_OPT);
		expect(happened()).toEqual([`browser ${url}`]);
		expect(urisInOrder()).toEqual([uri]);
	});

	it.each(GIT_LINKS)('%s: ふつうのクリックと Command + クリック → Web のタブだけ(今までどおり)', async (label, url) => {
		const { uri, link } = await open(surface);
		await click(link(label));
		expect(happened()).toEqual([`web ${url}`]);
		openWebTab.mockClear();
		await click(link(label), { metaKey: true });
		expect(happened()).toEqual([`web ${url}`]);
		expect(urisInOrder()).toEqual([uri]);
	});
});

// ---------------------------------------------------------------------------
// AC-131-5 — Option だけ・手元の文書・example.com は今と同じ
// ---------------------------------------------------------------------------

describe('AC-131-5 Option だけのクリック', () => {
	it.each(['gh', 'lab', 'own', 'ext', 'other'])('編集の面の %s: Option + クリックは何も開かない(カーソルを置く)', async (label) => {
		const { uri, link } = await open('editor');
		await click(link(label), { altKey: true });
		expect(happened()).toEqual([]);
		expect(urisInOrder()).toEqual([uri]);
	});

	it('表示の面の Git のホスト: Option だけなら今までどおり Web のタブ(例外は Command + Option だけ)', async () => {
		const { link } = await open('viewer');
		await click(link('gh'), { altKey: true });
		expect(happened()).toEqual([`web ${URL_GH}`]);
	});
});

const MODS = {
	なし: {},
	Command: { metaKey: true },
	Shift: { shiftKey: true },
	'Command + Shift': { metaKey: true, shiftKey: true },
	Option: { altKey: true },
	'Command + Option': CMD_OPT,
	'Shift + Option': { shiftKey: true, altKey: true },
	'Command + Shift + Option': { metaKey: true, shiftKey: true, altKey: true },
} satisfies Record<string, MouseEventInit>;
type Mods = keyof typeof MODS;

describe('AC-131-5 手元の文書へのリンクと https://example.com/ は、どのキーの組でも今と同じ', () => {
	const EXT = `browser ${URL_EXT}`;
	/** [キー, example.com で起きること, 手元の文書で起きること] */
	const EDITOR: Array<[Mods, string[], string[]]> = [
		['なし', [EXT], [`document ${OTHER}`]],
		['Command', [EXT], [`document ${OTHER}`]],
		['Shift', [EXT], [`window ${OTHER}`]],
		['Command + Shift', [EXT], [`window ${OTHER}`]],
		['Option', [], []],
		['Command + Option', [], []],
		['Shift + Option', [], []],
		['Command + Shift + Option', [], []],
	];
	const VIEWER: Array<[Mods, string[], string[]]> = [
		['なし', [EXT], [`document ${SSH_OTHER}`]],
		['Command', [EXT], [`document ${SSH_OTHER}`]],
		['Shift', [EXT], [`window ${SSH_OTHER}`]],
		['Command + Shift', [EXT], [`window ${SSH_OTHER}`]],
		['Option', [EXT], [`document ${SSH_OTHER}`]],
		['Command + Option', [EXT], [`document ${SSH_OTHER}`]],
		['Shift + Option', [EXT], [`window ${SSH_OTHER}`]],
		['Command + Shift + Option', [EXT], [`window ${SSH_OTHER}`]],
	];
	/** 新しいタブになる組(ほかの「文書」は今のタブの置き換え)。 */
	const newTab = (mods: Mods) => mods === 'Command' || mods === 'Command + Option';

	describe.each([
		['editor', EDITOR, OTHER],
		['viewer', VIEWER, SSH_OTHER],
	] as const)('%s の面', (surface, table, other) => {
		it.each(table)('%s + クリック: https://example.com/', async (mods, ext) => {
			const { uri, link } = await open(surface);
			await click(link('ext'), MODS[mods]);
			expect(happened()).toEqual(ext);
			expect(urisInOrder()).toEqual([uri]);
		});

		it.each(table)('%s + クリック: 手元の文書', async (mods, _ext, local) => {
			const { uri, link } = await open(surface);
			await click(link('other'), MODS[mods]);
			expect(happened()).toEqual(local);
			const opened = local[0]?.startsWith('document') === true;
			expect(urisInOrder()).toEqual(!opened ? [uri] : newTab(mods) ? [uri, other] : [other]);
		});
	});
});

// ---------------------------------------------------------------------------
// AC-131-6 — 編集の面の右クリック(ネイティブのメニュー)
// ---------------------------------------------------------------------------

describe('AC-131-6 編集の面の右クリックの Open in Browser', () => {
	type Entry = { kind: string; id?: string; item?: string; label?: string };
	const shape = (entries: Entry[]) => entries.map((e) => (e.kind === 'predefined' ? `predefined:${e.item}` : e.kind === 'separator' ? '—' : `${e.kind}:${e.id}`));
	const PLAIN = ['predefined:Cut', 'predefined:Copy', 'predefined:Paste', '—', 'submenu:ctx-format-menu', '—', 'item:reload-file', 'item:pin-to-bookmarks'];

	async function rightClick(target: HTMLElement): Promise<{ entries: Entry[]; onAction: (id: string) => void }> {
		popupMock.mockClear();
		target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 50 }));
		await settleLong();
		expect(popupMock).toHaveBeenCalledTimes(1);
		const [entries, onAction] = popupMock.mock.calls[0] as unknown as [Entry[], (id: string) => void];
		return { entries, onAction };
	}

	it.each(GIT_LINKS)('%s のリンクの上: 先頭に Open in Browser と区切り線、続きは今の並び。押すと openUrl(元のままの URL) だけを 1 回', async (label, url) => {
		const { uri, link } = await open('editor');
		const { entries, onAction } = await rightClick(link(label));
		expect(shape(entries)).toEqual(['item:open-link-in-browser', '—', ...PLAIN]);
		expect(entries[0]?.label).toBe('Open in Browser');
		onAction(entries[0]!.id!);
		await settleLong();
		expect(happened()).toEqual([`browser ${url}`]);
		expect(urisInOrder()).toEqual([uri]);
	});

	it('手元の文書へのリンク(今の Open in New Tab のまま)・https://example.com/・リンクの外では出ない', async () => {
		const { container, link } = await open('editor');
		expect(shape((await rightClick(link('other'))).entries)).toEqual(['item:open-in-new-tab', '—', ...PLAIN]);
		expect(shape((await rightClick(link('ext'))).entries)).toEqual(PLAIN);
		expect(shape((await rightClick(container.querySelector<HTMLElement>(`${PM} h1`)!)).entries)).toEqual(PLAIN);
	});
});
