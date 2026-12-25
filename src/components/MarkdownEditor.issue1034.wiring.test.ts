/**
 * Issue #1034 の受け入れテスト — Markdown の編集面の Link… の欄(`MarkdownEditor.svelte` の `onLinkKeydown`。Escape で
 * `closeLinkInput`)で、変換を取り消す Escape(`isComposing: false`・`keyCode: 229`)では欄を閉じない(component プロジェクト・
 * Viewer を fileEditor で JSDOM にマウント。MarkdownEditor.wiring.test.ts の「4-5: リンクの欄」と同じ作り)。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では欄を閉じない(Text の欄でも Link の欄でも。打った値もそのまま)。
 *    preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり閉じ、文書は変わらない
 * 3. 変換中(`isComposing: true`)の Escape では閉じない(今までどおり)
 * Enter は変えない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `onLinkKeydown` は `event.isComposing` だけを見るので、keyCode 229 の Escape で欄を閉じ、
 * preventDefault もする → 1 が赤。2・3 は今も緑。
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

// --- Escape の形 ------------------------------------------------------------------------------------

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
const COMPOSING: EscapeShape = { name: 'isComposing true・keyCode 229(変換中)', isComposing: true, keyCode: 229 };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EscapeShape): Promise<KeyboardEvent> {
	const event = escapeKey(shape);
	target.dispatchEvent(event);
	await settleLong();
	return event;
}

beforeEach(() => {
	windowState.clearDocument();
});
afterEach(() => {
	cleanup();
	windowState.clearDocument();
});

describe('Issue #1034: Link… の欄の Escape', () => {
	it.each([
		{ field: 'Link', selector: URL_FIELD, typed: 'https://x.example' },
		{ field: 'Text', selector: TEXT, typed: 'changed' },
	])('1: $field の欄で keyCode 229・isComposing false の Escape → 欄を閉じない(打った値もそのまま)。preventDefault もしない', async ({ selector, typed }) => {
		const { container } = await mountMd(LINKED);
		await openInLink(container);
		await fireEvent.input(q(container, selector)!, { target: { value: typed } });
		const event = await press(q(container, selector)!, CANCELLING);
		expect(q(container, EDITOR), 'the link editor stays open').not.toBeNull();
		expect(q(container, selector)!.value).toBe(typed);
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
		expect(handle().text(), 'the document is unchanged').toBe(LINKED);
	});

	it.each([PLAIN, SYNTHETIC])('2: Link の欄で $name → 今までどおり閉じて文書は不変', async (shape) => {
		const { container } = await mountMd(LINKED);
		await openInLink(container);
		await fireEvent.input(q(container, URL_FIELD)!, { target: { value: 'https://x.example' } });
		await press(q(container, URL_FIELD)!, shape);
		expect(q(container, EDITOR)).toBeNull();
		expect(handle().text()).toBe(LINKED);
		expect(handle().dirty).toBe(false);
	});

	it('3: Link の欄で変換中(isComposing true)の Escape → 閉じない', async () => {
		const { container } = await mountMd(LINKED);
		await openInLink(container);
		await press(q(container, URL_FIELD)!, COMPOSING);
		expect(q(container, EDITOR)).not.toBeNull();
	});
});
