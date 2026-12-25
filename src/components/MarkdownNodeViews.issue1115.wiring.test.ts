/**
 * Issue #1115 の受け入れテスト — コードブロックの言語の欄(`src/editor/node-views/index.ts` の `buildPre` が作る
 * `code-lang-chip` の keydown)で、変換を確定する Enter では言語を確定しない(component プロジェクト・Viewer を fileEditor で
 * JSDOM にマウントし、面の中の欄にキーを送る。MarkdownEditor.issue1084 と同じ作り)。
 *
 * ## 振る舞い(Issue #1115 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く)と、変換中の Enter
 *    (`isComposing: true`・`keyCode: 229`)では、言語を確定しない=文書(code_block の lang と書き出し)は変わらず、打った文字も
 *    そのまま。preventDefault もしない(確定するのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおり打った文字が言語になる
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * 欄の `change`(フォーカスが外れたときの確定)は範囲外(このテストでは change を送らない)。
 *
 * **実装の前に赤になる理由**: 今の keydown は `key === 'Enter'` だけを見て preventDefault と `applyLang` をするので、1 の 2 件
 * (変換中の Enter も)と 3 が赤。2 は今も緑(守り)。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

import Viewer from './Viewer.svelte';
import { windowState, type DocumentPayload } from '../stores/window-state.svelte';
import { render as renderMarkdown } from '../markdown/renderer';
import type { MarkdownEditorHandle } from '../editor/file-editor';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: async () => () => {} }));

// JSDOM の polyfill(ProseMirror・CodeMirror の計測が落ちないように。MarkdownNodeViews.wiring.test.ts と同じ)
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
const BEFORE = 'intro\n\n```ts\nconst x = 1;\n```\n\noutro\n';
const TYPED = '構文';
const APPLIED = BEFORE.replace('```ts\n', `\`\`\`${TYPED}\n`);

const CHIP = 'article.viewer .markdown-body [data-testid="markdown-editor"] pre[data-lang] [data-testid="code-lang-chip"]';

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

/** 文書の中のコードブロックの言語(1 つだけの文書)。 */
function lang(): unknown {
	const found: unknown[] = [];
	handle().view.state.doc.forEach((n) => {
		if (n.type.name === 'code_block') found.push(n.attrs.lang);
	});
	expect(found, 'the document has one code block').toHaveLength(1);
	return found[0];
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

/** 面を描き、言語の欄に変換で打つ。`composing` なら変換の途中、でなければ compositionend まで済ませる。 */
async function mountTyped(composing = false): Promise<HTMLInputElement> {
	const { container } = await mountMd(BEFORE);
	const chip = container.querySelector<HTMLInputElement>(CHIP);
	expect(chip, 'the code block has a language field').not.toBeNull();
	expect(chip!.value).toBe('ts');
	chip!.focus();
	await fireEvent.compositionStart(chip!, { data: '' });
	await fireEvent.input(chip!, { target: { value: TYPED } });
	if (!composing) await fireEvent.compositionEnd(chip!, { data: TYPED });
	await settleLong();
	expect(chip!.value).toBe(TYPED);
	expect(lang(), 'typing alone does not set the language').toBe('ts');
	expect(handle().text()).toBe(BEFORE);
	return chip!;
}

function expectNotApplied(chip: HTMLInputElement, event: KeyboardEvent) {
	expect(lang(), 'the language is not set').toBe('ts');
	expect(handle().text(), 'the document is unchanged').toBe(BEFORE);
	expect(handle().dirty).toBe(false);
	expect(chip.isConnected, 'the field stays').toBe(true);
	expect(chip.value, 'the typed text stays').toBe(TYPED);
	expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
}

beforeEach(() => {
	windowState.clearDocument();
});
afterEach(() => {
	cleanup();
	windowState.clearDocument();
});

describe('Issue #1115: コードブロックの言語の欄の Enter', () => {
	it.each([CONFIRMING, COMPOSING])('1: $name では言語を確定しない(文書は不変・打った文字もそのまま)。preventDefault もしない', async (shape) => {
		const chip = await mountTyped(shape.isComposing);
		const event = await press(chip, shape);
		expectNotApplied(chip, event);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり、打った文字が言語になる', async (shape) => {
		const chip = await mountTyped();
		const event = await press(chip, shape);
		expect(lang()).toBe(TYPED);
		expect(handle().text()).toBe(APPLIED);
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter では確定せず、すぐ後のふつうの Enter で言語が確定する', async () => {
		const chip = await mountTyped();
		expectNotApplied(chip, await press(chip, CONFIRMING));
		await press(chip, PLAIN);
		expect(lang()).toBe(TYPED);
		expect(handle().text()).toBe(APPLIED);
	});
});
