/**
 * Issue #1084 の受け入れテスト — Markdown の編集面の Link… の欄(`MarkdownEditor.svelte` の `onLinkKeydown`)で、変換を確定する
 * Enter ではリンクを当てない(component プロジェクト・Viewer を fileEditor で JSDOM にマウント。MarkdownEditor.issue1034 と同じ
 * 作り)。
 *
 * ## 振る舞い(Issue #1084 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034 の実機の形)と、変換中
 *    の Enter(`isComposing: true`・`keyCode: 229`)では、`applyLink` をしない=文書は変わらず、欄は開いたままで打った値もそのまま
 *    (Text の欄でも Link の欄でも)。preventDefault もしない(確定するのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおりリンクを当てて欄を閉じる
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * キーリピート(`event.repeat`)は範囲外(このテストでは見ない)。Escape は issue1034 のテスト。
 *
 * **実装の前に赤になる理由**: 今の `onLinkKeydown` は `event.isComposing` だけを見るので、keyCode 229 の Enter でリンクを当てて
 * 欄を閉じ、preventDefault もする → 1 の `isComposing: false` と 3 が赤。1 の `isComposing: true` と 2 は今も緑(守り)。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { render as renderMarkdown } from '../markdown/renderer';
import type { MarkdownEditorHandle } from '../editor/file-editor';
import { runFormatCommand } from '../editor/commands';
import { textSpots } from '../editor/markdown.testkit';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({
	mountMermaid: vi.fn(async () => undefined),
}));
vi.mock('$lib/events', () => ({ listen: async () => () => {} }));

// JSDOM の polyfill(ProseMirror の計測が落ちないように。MarkdownEditor.wiring.test.ts と同じ)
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

const MD_URI = 'file:///Users/a/notes/plan.md';
const LINKED = 'see [here](https://a.example/old) now\n';

const FACE = 'article.viewer .markdown-body [data-testid="markdown-editor"]';
const EDITOR = `${FACE} [data-testid="link-editor"]`;
const TEXT = `${FACE} [data-testid="link-text"]`;
const URL_FIELD = `${FACE} [data-testid="link-url"]`;

async function settle(rounds = 8) {
	for (let i = 0; i < rounds; i++) await Promise.resolve();
	await tick();
}
async function settleLong() {
	await settle();
	await new Promise((r) => setTimeout(r, 0));
	await settle();
}

async function mountMd(content: string) {
	const d: DocumentPayload = { uri: MD_URI, content, modified: 1 };
	windowState.setDocument(d);
	const r = await renderMarkdown(content, MD_URI);
	// MarkdownEditor.wiring.test.ts の mountMd と同じ props(fileEditor: true を足す)。
	const props = { document: d, html: r.html, index: r.index, onRequestAddMark: vi.fn(), onToggleMarks: vi.fn(), marksOpen: false, fileEditor: true };
	const result = render(Viewer, { props });
	await settleLong();
	return result;
}

function handle(): MarkdownEditorHandle {
	const h = windowState.fileEditor as MarkdownEditorHandle | null;
	if (!h || h.kind !== 'markdown') throw new Error('the markdown editor handle is not registered');
	return h;
}
const view = (): EditorView => handle().view;
const q = (container: ParentNode, selector: string) => container.querySelector(selector) as HTMLInputElement | null;

/** リンクの中にカーソルを置いて Link…(Command + K)で欄を開く。 */
async function openInLink(container: ParentNode) {
	const link = textSpots(view().state.doc, 0).find((s) => s.marks.includes('link'))!;
	const v = view();
	v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, link.pos + 1, link.pos + 1)));
	expect(runFormatCommand('format-link', handle()), 'the Command returns false').toBe(false);
	await settleLong();
	expect(q(container, EDITOR), 'the link editor is open').not.toBeNull();
}

// --- Enter の形 -------------------------------------------------------------------------------------

type EnterShape = { name: string; isComposing: boolean; keyCode: number | null };
/** 変換を確定する Enter(compositionend の後。WebKit は `isComposing: false`・`keyCode: 229` で送る)。 */
const CONFIRMING: EnterShape = { name: 'keyCode 229・isComposing false(変換の確定)', isComposing: false, keyCode: 229 };
/** 変換中の Enter。 */
const COMPOSING: EnterShape = { name: 'keyCode 229・isComposing true(変換中)', isComposing: true, keyCode: 229 };
/** ふつうの Enter。 */
const PLAIN: EnterShape = { name: 'keyCode 13(ふつうの Enter)', isComposing: false, keyCode: 13 };
/** keyCode の無い合成の Enter(JSDOM の既定=keyCode 0)。 */
const SYNTHETIC: EnterShape = { name: 'keyCode 0(合成の Enter)', isComposing: false, keyCode: null };

function enterKey(shape: EnterShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: shape.isComposing, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EnterShape): Promise<KeyboardEvent> {
	const event = enterKey(shape);
	target.dispatchEvent(event);
	await settleLong();
	return event;
}

/** 打つ欄ごとの、打つ値と、Enter で当てた後の文書。 */
const FIELDS = [
	{ field: 'Link', selector: URL_FIELD, typed: 'https://x.example', applied: 'see [here](https://x.example) now\n' },
	{ field: 'Text', selector: TEXT, typed: '変更', applied: 'see [変更](https://a.example/old) now\n' },
];

/** リンクの中で Link… の欄を開き、欄の 1 つに打つ。 */
async function mountTyped(selector: string, typed: string) {
	const { container } = await mountMd(LINKED);
	await openInLink(container);
	const field = q(container, selector)!;
	field.focus();
	await fireEvent.input(field, { target: { value: typed } });
	return { container, field };
}

beforeEach(() => {
	windowState.clearDocument();
});
afterEach(() => {
	cleanup();
	windowState.clearDocument();
});

describe.each(FIELDS)('Issue #1084: Link… の $field の欄の Enter', ({ selector, typed, applied }) => {
	it.each([CONFIRMING, COMPOSING])('1: $name ではリンクを当てない(欄は開いたまま・打った値もそのまま)。preventDefault もしない', async (shape) => {
		const { container, field } = await mountTyped(selector, typed);
		const event = await press(field, shape);
		expect(handle().text(), 'the document is unchanged').toBe(LINKED);
		expect(handle().dirty).toBe(false);
		expect(q(container, EDITOR), 'the link editor stays open').not.toBeNull();
		expect(q(container, selector)!.value).toBe(typed);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおりリンクを当てて欄を閉じる', async (shape) => {
		const { container, field } = await mountTyped(selector, typed);
		const event = await press(field, shape);
		expect(handle().text()).toBe(applied);
		expect(q(container, EDITOR)).toBeNull();
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter では当てず、すぐ後のふつうの Enter で当てる', async () => {
		const { container, field } = await mountTyped(selector, typed);
		await press(field, CONFIRMING);
		expect(handle().text(), 'not applied by the confirming Enter').toBe(LINKED);
		await press(field, PLAIN);
		expect(handle().text()).toBe(applied);
		expect(q(container, EDITOR)).toBeNull();
	});
});
