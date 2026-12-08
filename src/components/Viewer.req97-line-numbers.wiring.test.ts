/**
 * 要件97 の受け入れテスト(docs/requirements/req-97.md)— plain text と Markdown の Raw Source にも行番号を出す
 * (AC-97-1〜7・契約 1〜7。component プロジェクト・JSDOM に Viewer を載せる。前提=要件74 契約5・23)
 *
 * `Viewer.svelte` に text 種別の文書(コードの面=`CodeEditor.svelte`)と Markdown の文書(`MENU_RAW_SOURCE_EVENT` で raw=
 * `RawSourceEditor.svelte`)を載せ、行番号の gutter(CodeMirror の `lineNumbers()`)を DOM で判定する。
 *
 * ## 対応する受け入れ基準
 * - AC-97-1(契約1) `.txt`・`.log`・拡張子の無いファイルの面に `.cm-gutters` があり、行番号の数字が原文の行番号(1 から)と合う。
 *                   `data-vellis-lang` は付かない(今のまま)。`.ts`・`settings.json` は今のまま gutter がある
 * - AC-97-2(契約1) SSH の root の読み取り専用の plain text の面にも gutter がある
 * - AC-97-3(契約2) Markdown で `MENU_RAW_SOURCE_EVENT` → raw の面に `.cm-gutters`。描画の面に戻ると gutter は無い。
 *                   閾値を超えた Markdown の raw だけの面にも gutter がある
 * - AC-97-4(契約3) 折り返しで見た目が複数行になる長い行の番号は 1 つだけ。CRLF のファイルでも行番号の数が原文の行の数と同じ
 *                   (契約3 の BOM も同じ場所で見る)
 * - AC-97-5(契約4) Raw Source の面の `.cm-gutters` の見た目(背景・右の罫線・文字の色)が、コードのファイルの面と同じ
 * - AC-97-6(契約7) plain text の面と Raw Source の面で、全体を選んでコピーした `text/plain` が原文と一致する。
 *                   `documentText` が CodeMirror の文書の文字列と一致する(今のまま)
 * - AC-97-7(契約6) 印刷の直前に作る `<pre>` に行番号の数字が無い(plain text・コードのファイルとも今のまま)
 * - 契約6(Raw Source の面。オーケストレーターの判断 2026-12-07) Markdown を Raw Source のまま印刷しても行番号を出さない:
 *                   RawSourceEditor.svelte の <style> の `@media print` で、raw の面の `.cm-gutters` を `display: none` にする
 *                   (AC-97-7 は plain text とコードのファイルの `<pre>` だけ。raw の面は `@media print` で隠されていないので、
 *                   gutter が付くと行番号が紙に出る。raw の面そのものが印刷に出るかどうかは今のまま=この要件の外)
 *
 * ## 確定契約(implementer はこれに従う。req-97.md の契約に無い細部は test-writer が固定)
 *
 * ```ts
 * // --- src/components/CodeEditor.svelte
 * //   `faceExtensions()` は言語の有無によらず CodeMirror の `lineNumbers()` を入れる(今の `lang ? lineNumbers() : []` をやめる)。
 * //   gutter の列は行番号の 1 本だけ(`.cm-gutters` の中に `.cm-gutter.cm-lineNumbers` が 1 つ。今のコードのファイルと同じ)。
 * //   `data-vellis-lang` は今のまま言語の分かるファイルにだけ。`.cm-gutters` の規則(<style>)は今のまま変えない:
 * //     .code-editor-surface :global(.cm-gutters) { background-color: transparent; border-right: none;
 * //                                                  color: var(--color-text-muted); padding-right: 1em; }
 * // --- src/components/RawSourceEditor.svelte
 * //   `faceExtensions()` に `lineNumbers()` を入れる(View ▸ Raw Source・閾値を超えた Markdown の raw だけの面の両方に出る)。
 * //   <style> の at-rule の外に、主語が `.cm-gutters` の規則を置く(`.raw-source-surface :global(.cm-gutters) { … }`。
 * //   先頭はこの部品の要素= `.raw-source-surface` か `.raw-source-editor`)。その宣言(プロパティと値)は CodeEditor.svelte の
 * //   `.cm-gutters` の規則と同じにする(AC-97-5 のソース走査)。
 * //   契約6(raw の面): <style> に `@media print` を置き、その中で raw の面の `.cm-gutters` を消す:
 * //     @media print { .raw-source-surface :global(.cm-gutters) { display: none; } }
 * //   `@media` は印刷だけに当たるもの(`print` か `only print`)。規則の先頭はこの部品の要素(`.raw-source-surface` か
 * //   `.raw-source-editor`)・主語は `.cm-gutters`・`!important` の有無は問わない。at-rule の外の `.cm-gutters` の規則には
 * //   `display` を足さない(画面では出す。AC-97-5 の宣言は CodeEditor.svelte と同じまま)。
 * // --- 変えないもの(契約7): `copySelection`(`src/editor/cm-face.ts`)・文書モデル(`text-document.ts`)・印刷の `<pre>`
 * //   (`code-editor-print`)・Markdown の描画の面(ProseMirror。コードフェンスの埋め込みの CodeMirror にも gutter を出さない)
 * ```
 *
 * ## 行番号の数え方(このテストの読み方)
 * - CodeMirror の `lineNumbers()` は `.cm-gutters > .cm-gutter.cm-lineNumbers > .cm-gutterElement` を作る。先頭の 1 つは幅を取る
 *   ための詰め物(最大の行番号 `9`・`99` … を入れた `visibility: hidden` の要素=@codemirror/view の `SingleGutterView` の
 *   `spacer`)。数字を読むときは、この詰め物を数に入れない(`lineNumbersIn`)。読み方そのものは下の「自己検査」で確かめる
 * - 「原文の行の数」は、改行(`\r\n`・`\r`・`\n`)で区切った数(`lineNumbers()` の既定と同じ)。最後の改行の後ろの空の行にも
 *   番号が付く(今のコードのファイルと同じ。`'a\nb\n'` は 3 行=1・2・3)
 * - JSDOM にはレイアウトが無い。CodeMirror は見積もりの高さ(1 行 14 px・上下 500 px)で描く範囲を決めるので、30 行以下の
 *   文書は全部の行に番号が付く(全部を照合する)。とても長い行を含む文書は、その行の後ろが描かれないことがある
 *   (1 から続く番号の先頭の部分であること・長い行の番号が 1 つだけであることを見る)
 *
 * ## JSDOM で確かめ切れないもの(本物の値は tests/e2e/specs/req97-gate.e2e.ts)
 * - AC-97-4 の本当の折り返し(行の高さが 2 行分以上になった行の番号が 1 つ)
 * - AC-97-5 の computed style(component の <style> は JSDOM の computed style に出ない。ここは CSS のソース走査=AC-74-42 と同じやり方)
 * - 契約6 の raw の面の、print の media での computed style(JSDOM は `@media print` を評価しない。ここは CSS のソース走査。
 *   req97-gate.e2e.ts にもこの分は無い)
 *
 * ## 修正前(要件97 が未実装)に赤になる理由と、今のままのケース
 * - 赤(理由=未実装): plain text の面に gutter が無い(`lang ? lineNumbers() : []`)・RawSourceEditor に `lineNumbers()` が無い・
 *   RawSourceEditor.svelte の <style> に `.cm-gutters` の規則が無い・RawSourceEditor.svelte の <style> に `@media print` が無い
 *   (契約6 の raw の面の分)。ケース名に「今のまま」と書いていない it がこれに当たる
 * - 緑(今のまま=要件97 で変えてはいけないものの固定): ケース名か describe 名に「今のまま」と書いた it と「自己検査」
 *
 * ## 判断の記録(test-writer 2026-12-07)
 * - 拡張子の無いファイルは `LICENSE`(`detectFileType`=text・`languageForFile`=null)。`Makefile`・`Dockerfile` は言語が分かるので使わない
 * - 契約3 の BOM は AC-97-4 の文には無いが、同じ数え方の話なので同じ describe に 1 件だけ置く(BOM+CRLF のフィクスチャ)
 * - AC-97-3 の「描画の面に戻ると gutter は無い」は、コードフェンス(埋め込みの CodeMirror)を含む Markdown で見る
 *   (共有の部品に `lineNumbers()` を入れてフェンスにも番号が出る、という作りを落とす)
 * - AC-97-6 のコピーは今も原文と一致する(`copySelection` は文書の文字列から作る)。gutter のある面で数字が入らないことは、
 *   同じ文書の AC-97-1・3 のケース(gutter がある)と合わせて読む。実装前に赤になるケースとは it を分けた
 * - 契約6 の raw の面の分(2026-12-07 追加)は受け入れ基準の番号が無いので、describe の名前は「契約6」。`@media` は印刷だけに
 *   当たるもの(`print`・`only print`)だけを数える。`screen, print`(画面の gutter も消える=契約2 に反する)・`not print`・
 *   条件付きの `print and (…)`(条件を満たさない紙で行番号が出る)は数えない
 * - 契約6 の分のヘルパーを足すとき、`topLevelRules` と `gutterDeclarations` の中身を、塊の走査(`topLevelBlocks`)と宣言の
 *   まとめ(`declarationsOf`・`gutterDeclarationsIn`)に分けた。読み方は同じ(at-rule の中を数えない。自己検査で確かめる)
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EditorView, lineNumbers } from '@codemirror/view';

import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { render as renderMarkdown } from '../markdown/renderer';
import type { SourceIndex } from '../markdown/types';
import { detectFileType } from '$lib/file-type';
import { languageForFile } from '$lib/code-language';
import type { FileEditorHandle, MarkdownEditorHandle } from '../editor/file-editor';
import { MARKDOWN_EDIT_LIMIT_BYTES } from '../editor/markdown-limits';
import { MENU_RAW_SOURCE_EVENT } from '../editor/raw-sync';
import { sliceStateText } from '../editor/text-document';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => {
	const handlers = new Map<string, Array<(e: { payload: unknown }) => void>>();
	return {
		listen: async (event: string, handler: (e: { payload: unknown }) => void) => {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
			return () => {
				const cur = handlers.get(event) ?? [];
				const at = cur.indexOf(handler);
				if (at >= 0) cur.splice(at, 1);
			};
		},
		__eventHandlers: handlers,
	};
});
vi.mock('@tauri-apps/api/window', async (orig) => {
	const actual = (await orig()) as Record<string, unknown>;
	const fake = {
		label: 'main',
		emit: vi.fn(async () => undefined),
		onFocusChanged: vi.fn(async () => () => {}),
		listen: vi.fn(async () => () => {}),
	};
	return { ...actual, getCurrentWindow: () => fake };
});

import { message } from '@tauri-apps/plugin-dialog';
import { invoke } from '$lib/ipc';
import * as eventsModule from '$lib/events';

const messageMock = vi.mocked(message);
const invokeMock = vi.mocked(invoke);
const menuHandlers = (eventsModule as unknown as { __eventHandlers: Map<string, Array<(e: { payload: unknown }) => void>> }).__eventHandlers;

const REPO_ROOT = resolve(__dirname, '../..');
const FIXTURES = resolve(REPO_ROOT, 'fixtures/editing');
const fixture = (name: string) => readFileSync(resolve(FIXTURES, name), 'utf8');

// ---------------------------------------------------------------------------
// JSDOM の polyfill(CodeMirror の計測が落ちないように。座標は 0)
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

const TXT_URI = 'file:///Users/a/notes/memo.txt';
const TXT_CONTENT = 'first line\nsecond line\nthird line\n';
const LOG_URI = 'file:///Users/a/logs/app.log';
const LOG_CONTENT = 'started\nrunning\nstopped\n';
/** 拡張子の無いファイル(`detectFileType`=text・`languageForFile`=null)。 */
const BARE_URI = 'file:///Users/a/project/LICENSE';
const BARE_CONTENT = 'MIT License\n\nCopyright (c) Example\n';
const NO_EOL_URI = 'file:///Users/a/notes/no-final-newline.txt';
const TS_URI = 'file:///Users/a/src/app.ts';
const SETTINGS_URI = 'file:///Users/a/Library/Application Support/vellis/settings.json';
const SSH_TXT_URI = 'ssh://host/srv/app/notes.txt';
const SSH_TXT_CONTENT = 'remote first\nremote second\n';
const MD_URI = 'file:///Users/a/notes/plan.md';
/** コードフェンス(描画の面では埋め込みの CodeMirror)を 1 つ含む Markdown。 */
const MD = ['# Plan', '', 'Intro paragraph.', '', '```ts', 'const a = 1;', '```', '', 'Tail paragraph.', ''].join('\n');
/** コードフェンスの無い Markdown(CRLF にして raw で見る。RawSource.wiring.test.ts の CRLF のケースと同じ本文)。 */
const MD_PLAIN = ['# Plan', '', 'Intro paragraph with **bold** word.', '', 'Second paragraph here.', '', '- item one', '- item two', '', 'Tail paragraph.', ''].join('\n');
const BIG_MD_URI = 'file:///Users/a/notes/big.md';
/** 折り返しの対象になる長い 1 行(空白で区切った 2999 字)。 */
const LONG_LINE = 'word '.repeat(600).trim();

/** plain text(言語の分からない text 種別)の文書。[名前, uri, 中身] */
const PLAIN_FILES: Array<[string, string, string]> = [
	['.txt', TXT_URI, TXT_CONTENT],
	['.log', LOG_URI, LOG_CONTENT],
	['拡張子の無いファイル(LICENSE)', BARE_URI, BARE_CONTENT],
	['末尾に改行の無い .txt', NO_EOL_URI, fixture('no-final-newline.txt')],
];

function doc(uri: string, content: string): DocumentPayload {
	return { uri, content, modified: 1 };
}

/** file-type.ts の renderPlainText と同形(ページが html prop に渡すもの)。 */
function plainTextHtml(content: string): string {
	const escaped = content.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
	);
	return `<pre class="vellis-plaintext">\n${escaped}</pre>`;
}

type ViewerProps = { fileEditor?: boolean; zoom?: number; codeTheme?: string };
function baseProps(d: DocumentPayload, html: string, index: SourceIndex | null, extra: ViewerProps) {
	return { document: d, html, index, onRequestAddMark: vi.fn(), onToggleMarks: vi.fn(), marksOpen: false, ...extra };
}

async function settle(rounds = 8) {
	for (let i = 0; i < rounds; i++) await Promise.resolve();
	await tick();
}
/** 言語の遅延読み込みと CodeMirror の計測が落ち着くまで(マクロタスクを 1 つ挟む)。 */
async function settleLong() {
	await settle();
	await new Promise((r) => setTimeout(r, 0));
	await settle();
}

/** text の文書を windowState と Viewer に載せる(コードのファイルと plain text の面)。 */
async function mountText(uri: string, content: string, extra: ViewerProps = {}) {
	const d = doc(uri, content);
	windowState.setDocument(d);
	const result = render(Viewer, { props: baseProps(d, plainTextHtml(content), null, { fileEditor: true, ...extra }) });
	await settleLong();
	return result;
}

/** Markdown の文書を windowState と Viewer に載せる(描画の面。閾値を超えていれば今の描画+知らせ)。 */
async function mountMd(content: string, uri = MD_URI, extra: ViewerProps = {}) {
	const d = doc(uri, content);
	windowState.setDocument(d);
	const r = await renderMarkdown(content, uri);
	const result = render(Viewer, { props: baseProps(d, r.html, r.index, { fileEditor: true, ...extra }) });
	await settleLong();
	return result;
}

const CODE_FACE = '[data-testid="code-editor"]';
const MD_FACE = 'article.viewer .markdown-body [data-testid="markdown-editor"]';
const PM = `${MD_FACE} .ProseMirror`;
const RAW = 'article.viewer .markdown-body [data-testid="raw-source-editor"]';
const TOO_LARGE = '[data-testid="markdown-too-large-notice"]';
const PRINT = '[data-testid="code-editor-print"]';

function q(container: ParentNode, selector: string): HTMLElement | null {
	return container.querySelector(selector);
}

/** コードのファイルと plain text の面の根。 */
function codeFace(container: ParentNode): HTMLElement {
	const el = q(container, CODE_FACE);
	if (!el) throw new Error('面の根(data-testid="code-editor")が無い');
	return el;
}

/** Raw Source の面の根。 */
function rawFace(container: ParentNode): HTMLElement {
	const el = q(container, RAW);
	if (!el) throw new Error('raw の面(data-testid="raw-source-editor")が無い');
	return el;
}

function viewIn(face: HTMLElement): EditorView {
	const cm = face.querySelector<HTMLElement>('.cm-editor');
	if (!cm) throw new Error('面の中に .cm-editor が無い');
	const view = EditorView.findFromDOM(cm);
	if (!view) throw new Error('EditorView.findFromDOM が EditorView を返さない');
	return view;
}

function handle(): FileEditorHandle {
	const h = windowState.fileEditor;
	if (!h) throw new Error('windowState.fileEditor が登録されていない');
	return h;
}

/** View ▸ Raw Source(lib.rs → 前面の窓の `menu_raw_source`)。 */
async function emitRawSource() {
	await settle();
	const list = [...(menuHandlers.get(MENU_RAW_SOURCE_EVENT) ?? [])];
	expect(list.length, `面が '${MENU_RAW_SOURCE_EVENT}' を購読していること`).toBeGreaterThan(0);
	for (const h of list) h({ payload: undefined });
	await settleLong();
	await new Promise((r) => setTimeout(r, 20));
	await settle();
}

function clipboard() {
	const data = new Map<string, string>();
	return {
		data,
		api: {
			setData: (type: string, value: string) => void data.set(type, value),
			getData: (type: string) => data.get(type) ?? '',
			clearData: () => data.clear(),
			types: [...data.keys()],
		},
	};
}

/** 全体を選んでコピーし、クリップボードの text/plain を返す。 */
async function copyAll(view: EditorView): Promise<string | undefined> {
	view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
	const clip = clipboard();
	await fireEvent.copy(view.contentDOM, { clipboardData: clip.api });
	await settle();
	return clip.data.get('text/plain');
}

// ---------------------------------------------------------------------------
// 行番号の読み方
// ---------------------------------------------------------------------------

/** JSDOM で CodeMirror が全部の行を描く行数の上限(見積もり 14 px × 上下 500 px ≒ 36 行。余裕を見て 30)。 */
const JSDOM_DRAWN_LINES = 30;

/** 原文の行の数(改行 `\r\n`・`\r`・`\n` で区切った数。最後の改行の後ろの空の行も 1 行)。 */
function lineCount(content: string): number {
	return content.split(/\r\n|\r|\n/).length;
}

function oneTo(n: number): string[] {
	return Array.from({ length: n }, (_, i) => String(i + 1));
}

/** 幅を取るための詰め物(`lineNumbers()` が先頭に置く `visibility: hidden` の `.cm-gutterElement`)か。 */
function isSpacer(el: HTMLElement): boolean {
	return el.style.visibility === 'hidden' || /visibility:\s*hidden/.test(el.getAttribute('style') ?? '');
}

/** 面の行番号の数字(描かれている行の分・上から順)。詰め物は数に入れない。行番号の gutter が無ければ空。 */
function lineNumbersIn(face: ParentNode): string[] {
	const lane = face.querySelector('.cm-gutters .cm-lineNumbers');
	if (!lane) return [];
	return Array.from(lane.querySelectorAll<HTMLElement>('.cm-gutterElement'))
		.filter((el) => !isSpacer(el))
		.map((el) => (el.textContent ?? '').trim());
}

/** 行番号の gutter がある(`.cm-gutters` が 1 つ・その列は行番号の 1 本だけ)。無ければ「未実装」と読める文で落とす。 */
function expectGutter(face: ParentNode, what: string): HTMLElement {
	const gutters = face.querySelectorAll<HTMLElement>('.cm-gutters');
	expect(gutters.length, `${what}: 行番号の gutter(.cm-gutters)が 1 つある(0 なら要件97 が未実装)`).toBe(1);
	const lanes = Array.from(gutters[0]!.querySelectorAll<HTMLElement>('.cm-gutter'));
	expect(lanes.map((l) => l.classList.contains('cm-lineNumbers')), `${what}: gutter の列は行番号(.cm-lineNumbers)の 1 本だけ`).toEqual([true]);
	return gutters[0]!;
}

/** 30 行以下の文書: 行番号が 1 から原文の行の数まで、行ごとに 1 つずつ並ぶ。 */
function expectAllLineNumbers(face: ParentNode, content: string, what: string): void {
	expectGutter(face, what);
	const total = lineCount(content);
	expect(total, `${what}: このヘルパは ${JSDOM_DRAWN_LINES} 行以下の文書に使う`).toBeLessThanOrEqual(JSDOM_DRAWN_LINES);
	const numbers = lineNumbersIn(face);
	expect(numbers, `${what}: 行番号の数字=原文の行番号(1〜${total})`).toEqual(oneTo(total));
	expect(face.querySelectorAll('.cm-content .cm-line').length, `${what}: 番号の数=描かれた行(.cm-line)の数`).toBe(numbers.length);
}

/**
 * とても長い行を含む文書(JSDOM では長い行の後ろが描かれないことがある): 行番号は 1 から続く番号の先頭の部分で、
 * `lineNo` 行目(長い行)の番号がちょうど 1 つ。
 */
function expectOneNumberForLine(face: ParentNode, content: string, lineNo: number, what: string): void {
	expectGutter(face, what);
	const numbers = lineNumbersIn(face);
	expect(numbers.length, `${what}: 少なくとも ${lineNo} 行目まで番号が出ている`).toBeGreaterThanOrEqual(lineNo);
	expect(numbers.length, `${what}: 番号の数は原文の行の数(${lineCount(content)})を超えない`).toBeLessThanOrEqual(lineCount(content));
	expect(numbers, `${what}: 1 から 1 つずつ増える(同じ番号・飛んだ番号が無い)`).toEqual(oneTo(numbers.length));
	expect(numbers.filter((n) => n === String(lineNo)), `${what}: 長い行(${lineNo} 行目)の番号は 1 つだけ`).toHaveLength(1);
}

// ---------------------------------------------------------------------------
// CSS のソース走査(AC-97-5。AC-74-42 と同じやり方)
// ---------------------------------------------------------------------------

/** `.svelte` の <style>(行頭の <style>〜</style>)の中身。コメントは落とす。 */
function styleOf(file: string): string {
	const src = readFileSync(resolve(REPO_ROOT, file), 'utf8');
	const m = /^<style[^>]*>\r?\n([\s\S]*?)^<\/style>/m.exec(src);
	if (!m) throw new Error(`${file} に <style> が無い`);
	return m[1]!.replace(/\/\*[\s\S]*?\*\//g, '');
}

type CssRule = { selector: string; body: string };

/** いちばん外の塊(`{` の前の文=セレクタか at-rule の頭と、`{}` の中身)を順に返す。中の入れ子は中身の文字列のまま。 */
function topLevelBlocks(css: string): Array<{ prelude: string; body: string }> {
	const blocks: Array<{ prelude: string; body: string }> = [];
	let i = 0;
	while (i < css.length) {
		const open = css.indexOf('{', i);
		if (open < 0) break;
		const prelude = css.slice(i, open).trim();
		let depth = 1;
		let j = open + 1;
		for (; j < css.length && depth > 0; j++) {
			if (css[j] === '{') depth++;
			else if (css[j] === '}') depth--;
		}
		blocks.push({ prelude, body: css.slice(open + 1, j - 1) });
		i = j;
	}
	return blocks;
}

/** at-rule の外の規則(セレクタと宣言の塊)を順に返す。at-rule(@media など)の中は数えない。 */
function topLevelRules(css: string): CssRule[] {
	return topLevelBlocks(css)
		.filter((b) => !b.prelude.startsWith('@'))
		.map((b) => ({ selector: b.prelude, body: b.body }));
}

/**
 * at-rule の頭が、印刷だけに当たる `@media` か(`@media print`・`@media only print`)。`screen, print`(画面にも当たる)・
 * `not print`・条件付きの `print and (…)` は数えない。
 */
function isPrintMedia(prelude: string): boolean {
	const m = /^@media\s+([\s\S]+)$/i.exec(prelude.trim());
	return !!m && m[1]!.split(',').every((query) => /^(only\s+)?print$/i.test(query.trim()));
}

/** 印刷だけに当たる `@media` の中の規則を順に返す(契約6)。at-rule の外の規則・ほかの at-rule の中の規則は数えない。 */
function printRules(css: string): CssRule[] {
	return topLevelBlocks(css)
		.filter((b) => isPrintMedia(b.prelude))
		.flatMap((b) => topLevelRules(b.body));
}

/** セレクタの主語(最後の複合セレクタ。Svelte の `:global()` は外す)が `.cm-gutters` を持つか。 */
function subjectIsGutters(selector: string): boolean {
	const subject = selector.replace(/:global\(([^)]*)\)/g, '$1').trim().split(/[\s>+~]+/).filter(Boolean).at(-1) ?? '';
	return /(^|[^\w-])\.cm-gutters(?![\w-])/.test(subject);
}

/** 規則の宣言をまとめる(プロパティ → 値。プロパティは小文字・値の空白は 1 つに。後ろの規則が上書き)。無ければ空。 */
function declarationsOf(rules: CssRule[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (const rule of rules) {
		for (const decl of rule.body.split(';')) {
			const at = decl.indexOf(':');
			if (at < 0) continue;
			out[decl.slice(0, at).trim().toLowerCase()] = decl.slice(at + 1).trim().replace(/\s+/g, ' ');
		}
	}
	return out;
}

/** `css` の at-rule の外で、主語が `.cm-gutters` の規則の宣言(プロパティ → 値。後ろの規則が上書き)。無ければ空。 */
function gutterDeclarationsIn(css: string): Record<string, string> {
	return declarationsOf(topLevelRules(css).filter((rule) => rule.selector.split(',').some(subjectIsGutters)));
}

/** `file` の <style> で、主語が `.cm-gutters` の規則の宣言(プロパティ → 値。後ろの規則が上書き)。無ければ空。 */
function gutterDeclarations(file: string): Record<string, string> {
	return gutterDeclarationsIn(styleOf(file));
}

/**
 * セレクタが、Raw Source の面の中の `.cm-gutters` を指すか(主語が `.cm-gutters`・先頭がこの部品の要素= `.raw-source-surface` か
 * `.raw-source-editor`。Svelte の `:global()` は外して見る= AC-97-5 の 2 つ目のケースと同じ読み方)。
 */
function isRawFaceGutters(selector: string): boolean {
	const plain = selector.replace(/:global\(([^)]*)\)/g, '$1').trim();
	return subjectIsGutters(selector) && /^\.raw-source-(surface|editor)(?![\w-])/.test(plain);
}

/** `css` の印刷だけに当たる `@media` の中で、Raw Source の面の中の `.cm-gutters` を指す規則(契約6)。無ければ空。 */
function rawFacePrintGutterRules(css: string): CssRule[] {
	return printRules(css).filter((rule) => rule.selector.split(',').some(isRawFaceGutters));
}

// ---------------------------------------------------------------------------

beforeEach(() => {
	windowState.clearDocument();
	windowState.fileEditor = null;
	windowState.editBlocked = false;
	windowState.externalRemoved = false;
	menuHandlers.clear();
	invokeMock.mockReset();
	invokeMock.mockImplementation(async () => null);
	messageMock.mockReset();
	vi.spyOn(window, 'confirm').mockImplementation(() => {
		throw new Error('window.confirm が呼ばれた');
	});
});

afterEach(() => {
	cleanup();
	windowState.clearDocument();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 自己検査 — 行番号の読み方(要件97 の実装によらず緑)
// ---------------------------------------------------------------------------

describe('自己検査(今のまま): 行番号の読み方が CodeMirror の lineNumbers() の DOM に合っている', () => {
	function bare(text: string, numbered: boolean): { host: HTMLElement; view: EditorView } {
		const host = document.createElement('div');
		document.body.appendChild(host);
		const view = new EditorView({ parent: host, doc: text, extensions: [numbered ? lineNumbers() : [], EditorView.lineWrapping] });
		return { host, view };
	}

	it('詰め物(visibility: hidden の .cm-gutterElement)を数に入れず、行ごとに 1 つの番号を読む', () => {
		const { host, view } = bare('a\nb\nc\n', true);
		try {
			const all = Array.from(host.querySelectorAll<HTMLElement>('.cm-gutters .cm-lineNumbers .cm-gutterElement'));
			expect(all.length, '詰め物 1 つ+ 4 行').toBe(5);
			expect(all.filter(isSpacer).map((el) => el.textContent), '詰め物は最大の行番号(9)を入れた 1 つ').toEqual(['9']);
			expect(lineNumbersIn(host)).toEqual(['1', '2', '3', '4']);
			expect(lineCount('a\nb\nc\n'), '最後の改行の後ろの空の行も 1 行').toBe(4);
			expectAllLineNumbers(host, 'a\nb\nc\n', '素の EditorView');
		} finally {
			view.destroy();
			host.remove();
		}
	});

	it('lineNumbers() の無い EditorView では空(gutter が無い)', () => {
		const { host, view } = bare('a\nb\nc\n', false);
		try {
			expect(host.querySelector('.cm-gutters')).toBeNull();
			expect(lineNumbersIn(host)).toEqual([]);
		} finally {
			view.destroy();
			host.remove();
		}
	});

	it('原文の行の数: LF・CRLF・BOM・末尾の改行なしで同じ数え方', () => {
		expect(lineCount(fixture('lf.txt'))).toBe(7);
		expect(lineCount(fixture('crlf.txt'))).toBe(7);
		expect(lineCount(fixture('bom-crlf.txt'))).toBe(3);
		expect(lineCount(fixture('no-final-newline.txt'))).toBe(3);
	});

	it('CSS の走査: at-rule の中を数えず、主語が .cm-gutters の規則の宣言だけを集める', () => {
		const css = [
			'.a :global(.cm-gutters) { color: red; padding-right: 1em; }',
			'.a :global(.cm-gutters-before) { color: blue; }',
			'.a :global(.cm-gutters) :global(.cm-gutterElement) { color: green; }',
			'@media print { .a :global(.cm-gutters) { display: none; } }',
		].join('\n');
		const rules = topLevelRules(css);
		expect(rules.map((r) => r.selector)).toEqual([
			'.a :global(.cm-gutters)',
			'.a :global(.cm-gutters-before)',
			'.a :global(.cm-gutters) :global(.cm-gutterElement)',
		]);
		expect(rules.map((r) => subjectIsGutters(r.selector))).toEqual([true, false, false]);
	});

	it('CSS の走査(契約6): 印刷だけに当たる @media の中の規則だけを拾い、at-rule の外の .cm-gutters の宣言(AC-97-5 の読み)には混ざらない', () => {
		const css = [
			'.raw-source-surface :global(.cm-gutters) { color: red; }',
			'@media screen { .raw-source-surface :global(.cm-gutters) { display: flex; } }',
			'@media screen, print { .raw-source-surface :global(.cm-gutters) { display: block; } }',
			'@media not print { .raw-source-surface :global(.cm-gutters) { display: grid; } }',
			'@media print and (min-width: 10cm) { .raw-source-surface :global(.cm-gutters) { display: inline; } }',
			'@media print {',
			'  .raw-source-surface { color: black; }',
			'  .raw-source-surface :global(.cm-gutters) { display: none !important; }',
			'  .other :global(.cm-gutters) { display: none; }',
			'  .raw-source-surface :global(.cm-gutters) :global(.cm-gutterElement) { display: none; }',
			'}',
			'@media only print { .raw-source-editor :global(.cm-gutters) { visibility: hidden; } }',
		].join('\n');
		expect(
			['@media print', '@media only print', '@MEDIA  PRINT', '@media screen', '@media screen, print', '@media not print', '@media print and (min-width: 10cm)', '@supports (display: grid)', '.print'].map(isPrintMedia),
			'印刷だけに当たる @media は print と only print だけ',
		).toEqual([true, true, true, false, false, false, false, false, false]);
		const printed = printRules(css);
		expect(printed.map((r) => r.selector), '@media print・@media only print の中の規則だけ(at-rule の外・ほかの @media の中は入らない)').toEqual([
			'.raw-source-surface',
			'.raw-source-surface :global(.cm-gutters)',
			'.other :global(.cm-gutters)',
			'.raw-source-surface :global(.cm-gutters) :global(.cm-gutterElement)',
			'.raw-source-editor :global(.cm-gutters)',
		]);
		expect(printed.map((r) => isRawFaceGutters(r.selector)), 'Raw Source の面の中の .cm-gutters を指す規則だけ').toEqual([false, true, false, false, true]);
		expect(declarationsOf(rawFacePrintGutterRules(css))).toEqual({ display: 'none !important', visibility: 'hidden' });
		// AC-97-5 の読み(at-rule の外の .cm-gutters の宣言)には、@media の中の display が混ざらない
		expect(gutterDeclarationsIn(css)).toEqual({ color: 'red' });
		// @media print が無い <style>(要件97 の前の RawSourceEditor.svelte と同じ形)では空
		expect(rawFacePrintGutterRules('.raw-source-surface :global(.cm-gutters) { display: none; }')).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-97-1 — plain text の行番号(契約1)
// ---------------------------------------------------------------------------

describe('AC-97-1(契約1): plain text(言語の分からない text 種別のファイル)の面にも行番号の gutter を出す', () => {
	it.each(PLAIN_FILES)('%s: 面に .cm-gutters があり、行番号の数字が原文の行番号(1 から)と合う', async (name, uri, content) => {
		expect(detectFileType(uri), `前提: ${name} は text 種別`).toBe('text');
		expect(languageForFile(uri), `前提: ${name} は言語が分からない(plain text)`).toBeNull();
		const { container } = await mountText(uri, content);
		const face = codeFace(container);
		expectAllLineNumbers(face, content, name);
		expect(viewIn(face).state.doc.lines, `${name}: CodeMirror の文書の行の数=原文の行の数`).toBe(lineCount(content));
	});
});

describe('AC-97-1(今のまま): data-vellis-lang の出し分けと、コードのファイルの行番号は変わらない', () => {
	it('plain text(.txt・.log・拡張子なし)の面に data-vellis-lang は付かない', async () => {
		for (const [name, uri, content] of PLAIN_FILES) {
			const { container } = await mountText(uri, content);
			expect(codeFace(container).hasAttribute('data-vellis-lang'), `${name}: data-vellis-lang なし`).toBe(false);
			cleanup();
			windowState.clearDocument();
		}
	});

	it('.ts: gutter があり、行番号の数字が原文の行番号と合い、data-vellis-lang="typescript"', async () => {
		const content = fixture('indent-two-spaces.ts');
		const { container } = await mountText(TS_URI, content);
		const face = codeFace(container);
		expectAllLineNumbers(face, content, '.ts');
		expect(face.getAttribute('data-vellis-lang')).toBe('typescript');
	});

	it('settings.json: gutter があり、行番号の数字が原文の行番号と合い、data-vellis-lang="json"', async () => {
		const content = fixture('settings.json');
		const { container } = await mountText(SETTINGS_URI, content);
		const face = codeFace(container);
		expectAllLineNumbers(face, content, 'settings.json');
		expect(face.getAttribute('data-vellis-lang')).toBe('json');
	});
});

// ---------------------------------------------------------------------------
// AC-97-2 — SSH の root の読み取り専用の plain text(契約1)
// ---------------------------------------------------------------------------

describe('AC-97-2(契約1): SSH の root の読み取り専用の plain text の面にも gutter がある', () => {
	it('ssh:// の .txt: 面は editable=false のまま、.cm-gutters があり、行番号の数字が原文の行番号と合う', async () => {
		const { container } = await mountText(SSH_TXT_URI, SSH_TXT_CONTENT);
		const face = codeFace(container);
		const view = viewIn(face);
		expect(handle().readOnly, '前提: SSH の root の面は読み取り専用').toBe(true);
		expect(view.state.readOnly, '前提: EditorState.readOnly').toBe(true);
		expect(q(face, '.cm-content[contenteditable="false"]'), '前提: .cm-content は contenteditable="false"').not.toBeNull();
		expectAllLineNumbers(face, SSH_TXT_CONTENT, 'SSH の plain text');
		expect(face.hasAttribute('data-vellis-lang'), 'plain text なので data-vellis-lang なし').toBe(false);
		expect(handle().text(), '文書は変わらない').toBe(SSH_TXT_CONTENT);
	});
});

// ---------------------------------------------------------------------------
// AC-97-3 — Markdown の Raw Source の行番号(契約2)
// ---------------------------------------------------------------------------

describe('AC-97-3(契約2): Markdown の Raw Source の面に行番号の gutter を出す', () => {
	it('MENU_RAW_SOURCE_EVENT で raw に入ると、raw の面に .cm-gutters があり、行番号の数字が原文の行番号と合う', async () => {
		const { container } = await mountMd(MD);
		await emitRawSource();
		const face = rawFace(container);
		expect((handle() as MarkdownEditorHandle).raw, '前提: raw の面').toBe(true);
		expect(viewIn(face).state.doc.toString(), '前提: raw の文字列=原文').toBe(MD);
		const gutter = expectGutter(face, 'Raw Source');
		expect(gutter.closest('.raw-source-surface'), 'gutter は .raw-source-surface の中(RawSourceEditor の <style> の規則が当たる場所)').not.toBeNull();
		expectAllLineNumbers(face, MD, 'Raw Source');
	});

	it('閾値を超えた Markdown の raw だけの面にも .cm-gutters があり、行番号は 1 から始まる', async () => {
		const big = `# Big\n\nfirst paragraph\n\n${'a'.repeat(MARKDOWN_EDIT_LIMIT_BYTES)}\n`;
		const { container } = await mountMd(big, BIG_MD_URI);
		expect(q(container, TOO_LARGE), '前提: 閾値を超えた Markdown は知らせつきの今の描画').not.toBeNull();
		expect(windowState.fileEditor, '前提: raw に入る前は面の handle が無い').toBeNull();
		await emitRawSource();
		const face = rawFace(container);
		expect((windowState.fileEditor as MarkdownEditorHandle | null)?.raw, '前提: raw だけの面').toBe(true);
		// 5 行目が 2 MiB の 1 行。JSDOM ではその後ろ(6 行目)が描かれないことがあるので、1〜5 行目の番号で見る
		expectOneNumberForLine(face, big, 5, '閾値を超えた Markdown の raw');
	}, 30_000);
});

describe('AC-97-3(今のまま・契約2): Markdown の描画の面(ProseMirror)には行番号を出さない', () => {
	it('開いた直後の描画の面に .cm-gutters が無い(コードフェンスの埋め込みの CodeMirror にも無い)', async () => {
		const { container } = await mountMd(MD);
		expect(q(container, PM), '前提: 描画の面(ProseMirror)').not.toBeNull();
		expect(q(container, `${PM} .cm-editor`), '前提: コードフェンスは埋め込みの CodeMirror').not.toBeNull();
		expect(q(container, RAW), '前提: raw ではない').toBeNull();
		expect(container.querySelectorAll('.cm-gutters')).toHaveLength(0);
		expect(container.querySelectorAll('.cm-lineNumbers')).toHaveLength(0);
	});

	it('raw に入って描画の面に戻ると .cm-gutters が無い', async () => {
		const { container } = await mountMd(MD);
		await emitRawSource();
		expect(q(container, RAW), '前提: raw に入った').not.toBeNull();
		await emitRawSource();
		expect(q(container, RAW), '前提: 描画の面に戻った(raw の面は無い)').toBeNull();
		expect(q(container, PM)?.getAttribute('contenteditable'), '前提: ProseMirror の面').toBe('true');
		expect(q(container, `${PM} .cm-editor`), '前提: コードフェンスは埋め込みの CodeMirror').not.toBeNull();
		expect(container.querySelectorAll('.cm-gutters')).toHaveLength(0);
		expect(container.querySelectorAll('.cm-lineNumbers')).toHaveLength(0);
		expect(handle().text(), '往復で文書は変わらない').toBe(MD);
	});
});

// ---------------------------------------------------------------------------
// AC-97-4 — 数え方(契約3)
// ---------------------------------------------------------------------------

describe('AC-97-4(契約3): 行番号は原文の 1 行ごと(折り返す長い行も番号は 1 つ・改行コードと BOM で数え方が変わらない)', () => {
	it('plain text: 折り返しの対象になる長い 1 行(2999 字)の番号は 1 つだけ', async () => {
		const content = ['alpha line', LONG_LINE, 'omega line', ''].join('\n');
		const { container } = await mountText('file:///Users/a/notes/wrap.txt', content);
		const face = codeFace(container);
		const view = viewIn(face);
		expect(view.contentDOM.classList.contains('cm-lineWrapping'), '前提: 面は折り返す(EditorView.lineWrapping)').toBe(true);
		expect(view.state.doc.lines, '前提: 長い行は原文の 1 行').toBe(4);
		expectOneNumberForLine(face, content, 2, '長い行のある plain text');
	});

	it('Raw Source: 折り返しの対象になる長い 1 行(2999 字)の番号は 1 つだけ', async () => {
		const md = ['# Wrap', '', LONG_LINE, '', 'Tail paragraph.', ''].join('\n');
		const { container } = await mountMd(md, 'file:///Users/a/notes/wrap.md');
		await emitRawSource();
		const face = rawFace(container);
		const view = viewIn(face);
		expect(view.contentDOM.classList.contains('cm-lineWrapping'), '前提: raw の面は折り返す(EditorView.lineWrapping)').toBe(true);
		expect(view.state.doc.toString(), '前提: raw の文字列=原文').toBe(md);
		expectOneNumberForLine(face, md, 3, '長い行のある Raw Source');
	});

	it('CRLF のファイル: 行番号の数が原文の行の数と同じ(同じ本文の LF のファイルと同じ番号)', async () => {
		const crlf = fixture('crlf.txt');
		const lf = fixture('lf.txt');
		expect(crlf.replace(/\r\n/g, '\n'), '前提: crlf.txt は lf.txt と同じ本文').toBe(lf);
		const crlfMount = await mountText('file:///Users/a/crlf.txt', crlf);
		const crlfFace = codeFace(crlfMount.container);
		expectAllLineNumbers(crlfFace, crlf, 'CRLF');
		const crlfNumbers = lineNumbersIn(crlfFace);
		expect(crlfNumbers, 'CRLF: \\r\\n を 2 回の改行として数えない(7 行)').toHaveLength(crlf.split('\r\n').length);
		expect(handle().text(), 'CRLF: 文書の改行コードは変わらない').toBe(crlf);
		cleanup();
		windowState.clearDocument();
		const lfMount = await mountText('file:///Users/a/lf.txt', lf);
		expectAllLineNumbers(codeFace(lfMount.container), lf, 'LF');
		expect(lineNumbersIn(codeFace(lfMount.container)), 'LF と CRLF で同じ番号').toEqual(crlfNumbers);
	});

	it('BOM 付き(BOM+CRLF)のファイルでも 1 から数え、行番号の数が原文の行の数と同じ', async () => {
		const bom = fixture('bom-crlf.txt');
		expect(bom.charCodeAt(0), '前提: 先頭は BOM(U+FEFF)').toBe(0xfeff);
		const { container } = await mountText('file:///Users/a/bom.txt', bom);
		expectAllLineNumbers(codeFace(container), bom, 'BOM+CRLF');
		expect(handle().text(), 'BOM は変わらない').toBe(bom);
	});

	it('CRLF の Markdown の Raw Source でも、行番号の数が原文の行の数と同じ', async () => {
		const crlf = MD_PLAIN.replace(/\n/g, '\r\n');
		const { container } = await mountMd(crlf);
		await emitRawSource();
		expect(handle().text(), '前提: raw の文字列は \\r\\n のまま').toBe(crlf);
		const face = rawFace(container);
		expectAllLineNumbers(face, crlf, 'CRLF の Raw Source');
		expect(lineNumbersIn(face), 'LF の同じ文書と同じ番号(\\r\\n を 2 回の改行として数えない)').toEqual(oneTo(MD_PLAIN.split('\n').length));
	});
});

// ---------------------------------------------------------------------------
// AC-97-5 — 見た目(契約4。CSS のソース走査。computed style は tests/e2e/specs/req97-gate.e2e.ts)
// ---------------------------------------------------------------------------

describe('AC-97-5(契約4): Raw Source の面の .cm-gutters の規則が、コードのファイルの面と同じ', () => {
	it('RawSourceEditor.svelte の <style> に主語が .cm-gutters の規則があり、宣言が CodeEditor.svelte の .cm-gutters の規則と同じ', () => {
		const code = gutterDeclarations('src/components/CodeEditor.svelte');
		const raw = gutterDeclarations('src/components/RawSourceEditor.svelte');
		expect(Object.keys(code).length, '前提: CodeEditor.svelte に .cm-gutters の規則がある').toBeGreaterThan(0);
		expect(Object.keys(raw).length, 'RawSourceEditor.svelte に .cm-gutters の規則がある(0 なら要件97 が未実装)').toBeGreaterThan(0);
		expect(raw).toEqual(code);
	});

	it('RawSourceEditor.svelte の .cm-gutters の規則は、この部品の要素(.raw-source-surface か .raw-source-editor)の子孫を指す', () => {
		const selectors = topLevelRules(styleOf('src/components/RawSourceEditor.svelte'))
			.flatMap((r) => r.selector.split(',').map((s) => s.trim()))
			.filter(subjectIsGutters);
		expect(selectors.length, 'RawSourceEditor.svelte に .cm-gutters の規則がある(0 なら要件97 が未実装)').toBeGreaterThan(0);
		for (const s of selectors) {
			// Svelte の `:global()` は外して見る(`:global(.raw-source-surface .cm-gutters)` と書いても同じ先を指す)
			const plain = s.replace(/:global\(([^)]*)\)/g, '$1').trim();
			expect(/^\.raw-source-(surface|editor)(?![\w-])/.test(plain), `"${s}" は Raw Source の面の中の .cm-gutters を指す`).toBe(true);
		}
	});
});

describe('AC-97-5(今のまま・契約4): コードのファイルの面の .cm-gutters の規則は変えない', () => {
	it('CodeEditor.svelte: 背景は透明・右の罫線なし・文字は --color-text-muted・右に 1em', () => {
		expect(gutterDeclarations('src/components/CodeEditor.svelte')).toEqual({
			'background-color': 'transparent',
			'border-right': 'none',
			color: 'var(--color-text-muted)',
			'padding-right': '1em',
		});
	});
});

// ---------------------------------------------------------------------------
// AC-97-6 — コピーと documentText(契約7)
// ---------------------------------------------------------------------------

describe('AC-97-6(今のまま・契約7): 全体を選んでコピーした text/plain は原文と一致し、行番号の数字が入らない', () => {
	it('plain text(LF): text/plain=原文', async () => {
		const { container } = await mountText(TXT_URI, TXT_CONTENT);
		expect(await copyAll(viewIn(codeFace(container)))).toBe(TXT_CONTENT);
		expect(handle().text(), 'コピーで文書は変わらない').toBe(TXT_CONTENT);
		expect(handle().dirty).toBe(false);
	});

	it('plain text(CRLF): text/plain=原文(\\r\\n のまま)', async () => {
		const crlf = fixture('crlf.txt');
		const { container } = await mountText('file:///Users/a/crlf.txt', crlf);
		expect(await copyAll(viewIn(codeFace(container)))).toBe(crlf);
		expect(handle().text()).toBe(crlf);
	});

	it('Raw Source: text/plain=原文', async () => {
		const { container } = await mountMd(MD);
		await emitRawSource();
		expect(await copyAll(viewIn(rawFace(container)))).toBe(MD);
		expect(handle().text(), 'コピーで文書は変わらない').toBe(MD);
		expect(handle().dirty).toBe(false);
	});
});

describe('AC-97-6(今のまま・契約7): documentText が CodeMirror の文書の文字列と一致する', () => {
	it('plain text(LF): handle.text()=原文=EditorState の文書の文字列。本文の行(.cm-line)は原文の行のまま', async () => {
		const { container } = await mountText(TXT_URI, TXT_CONTENT);
		const view = viewIn(codeFace(container));
		expect(handle().text()).toBe(TXT_CONTENT);
		expect(view.state.doc.toString()).toBe(TXT_CONTENT);
		expect(sliceStateText(view.state)).toBe(TXT_CONTENT);
		const lines = Array.from(view.contentDOM.querySelectorAll('.cm-line')).map((l) => l.textContent ?? '');
		expect(lines, '本文の DOM に行番号の数字が入らない').toEqual(TXT_CONTENT.split('\n'));
	});

	it('plain text(CRLF・BOM): handle.text()=原文=文書モデルの文字列', async () => {
		for (const name of ['crlf.txt', 'bom-crlf.txt']) {
			const content = fixture(name);
			const { container } = await mountText(`file:///Users/a/${name}`, content);
			expect(handle().text(), name).toBe(content);
			expect(sliceStateText(viewIn(codeFace(container)).state), name).toBe(content);
			cleanup();
			windowState.clearDocument();
		}
	});

	it('Raw Source: handle.text()=原文=raw の EditorState の文書の文字列。本文の行(.cm-line)は原文の行のまま', async () => {
		const { container } = await mountMd(MD);
		await emitRawSource();
		const view = viewIn(rawFace(container));
		expect(handle().text()).toBe(MD);
		expect(view.state.doc.toString()).toBe(MD);
		const lines = Array.from(view.contentDOM.querySelectorAll('.cm-line')).map((l) => l.textContent ?? '');
		expect(lines, '本文の DOM に行番号の数字が入らない').toEqual(MD.split('\n'));
	});
});

// ---------------------------------------------------------------------------
// AC-97-7 — 印刷(契約6)
// ---------------------------------------------------------------------------

describe('AC-97-7(今のまま・契約6): 印刷の直前に作る <pre> に行番号の数字が無い', () => {
	/** 末尾の改行の有無は描画(plain / Shiki)で違いうるので、比べる前に落とす。 */
	const body = (s: string) => s.replace(/\n+$/, '');

	/** beforeprint を送り、刷る直前の描画の置き場を返す。`coloured` なら色付きの描画(Shiki)に差し替わるのを少し待つ。 */
	async function printRoot(container: ParentNode, coloured: boolean): Promise<HTMLElement> {
		window.dispatchEvent(new Event('beforeprint'));
		await settleLong();
		if (coloured) {
			// 色付きの描画は後から差し替わる(CodeEditor の onBeforePrint)。来なければ plain の <pre> のまま判定する
			for (let i = 0; i < 60 && !q(container, `${PRINT} pre span`); i++) await new Promise((r) => setTimeout(r, 25));
			await settle();
		}
		const root = q(container, PRINT);
		if (!root) throw new Error('刷る直前の描画の置き場(data-testid="code-editor-print")が無い');
		return root;
	}

	function expectNoLineNumbers(root: HTMLElement, text: string, what: string): void {
		const pres = root.querySelectorAll('pre');
		expect(pres.length, `${what}: 刷る描画は <pre> 1 つ`).toBe(1);
		expect(body(pres[0]!.textContent ?? ''), `${what}: <pre> の文字=原文(行番号の数字が入らない)`).toBe(body(text));
		expect(root.querySelector('.cm-gutters, .cm-lineNumbers, .cm-gutterElement'), `${what}: 刷る描画に gutter の要素が無い`).toBeNull();
	}

	it('plain text(.txt)', async () => {
		const { container } = await mountText(TXT_URI, TXT_CONTENT);
		expectNoLineNumbers(await printRoot(container, false), TXT_CONTENT, '.txt');
		window.dispatchEvent(new Event('afterprint'));
		await settleLong();
		expect(q(container, PRINT), 'afterprint で消える').toBeNull();
		expect(handle().text(), '面の文書は印刷で変わらない').toBe(TXT_CONTENT);
	});

	it('コードのファイル(.ts)', async () => {
		const content = fixture('indent-two-spaces.ts');
		const { container } = await mountText(TS_URI, content);
		expectNoLineNumbers(await printRoot(container, true), content, '.ts');
		window.dispatchEvent(new Event('afterprint'));
		await settleLong();
		expect(q(container, PRINT), 'afterprint で消える').toBeNull();
		expect(handle().text(), '面の文書は印刷で変わらない').toBe(content);
	}, 15_000);
});

// ---------------------------------------------------------------------------
// 契約6 — Raw Source の面の行番号は印刷に出さない(オーケストレーターの判断 2026-12-07。CSS のソース走査)
//
// Markdown を Raw Source のまま印刷すると、raw の面(.raw-source-editor / .raw-source-surface)は @media print で隠されて
// いない(MarkdownEditor.svelte の @media print が隠すのは .markdown-editor-surface と .link-editor だけ・print.css にも raw の
// 面の規則は無い)。要件97 で raw の面に gutter が付くので、RawSourceEditor.svelte の @media print で .cm-gutters を消す。
// JSDOM は print の media を評価できないので、AC-97-5 と同じ CSS のソース走査で見る。
// ---------------------------------------------------------------------------

describe('契約6: Raw Source の面の行番号は印刷に出さない(RawSourceEditor.svelte の @media print)', () => {
	it('RawSourceEditor.svelte の <style> の @media print の中に、Raw Source の面(.raw-source-surface か .raw-source-editor)の子孫の .cm-gutters を主語にした規則があり、宣言に display: none がある', () => {
		const css = styleOf('src/components/RawSourceEditor.svelte');
		const rules = rawFacePrintGutterRules(css);
		expect(
			rules.length,
			'RawSourceEditor.svelte の @media print の中に、Raw Source の面の .cm-gutters の規則がある(0 なら契約6 の raw の面の分が未実装)',
		).toBeGreaterThan(0);
		// `!important` の有無は問わない(値の空白は 1 つにそろえてある)
		expect(
			declarationsOf(rules).display ?? '(display の宣言が無い)',
			`@media print の中の ${rules.map((r) => `"${r.selector}"`).join('・')} の宣言に display: none がある`,
		).toMatch(/^none( ?!important)?$/i);
	});
});
