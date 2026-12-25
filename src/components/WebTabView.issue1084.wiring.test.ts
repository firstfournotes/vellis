/**
 * Issue #1084 の受け入れテスト — Web のタブの URL の欄(`onUrlKey`)と検索の欄(`onFindKey`)で、変換を確定する Enter では移動・検
 * 索をしない(component プロジェクト・`WebTabView.svelte` を JSDOM にマウント。Tauri の invoke と listen はフェイク=
 * WebTabView.issue1034 と同じ作り)。
 *
 * ## 振る舞い(Issue #1084 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034 の実機の形)と、変換中
 *    の Enter(`isComposing: true`・`keyCode: 229`)では、URL へ移動しない(`web_tab_navigate`)・検索しない(`web_tab_find`)。打っ
 *    た文字・フォーカス・検索の欄の開閉もそのまま。preventDefault もしない(確定するのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおり移動する・検索する(検索の欄は
 *    Enter=次へ・Shift + Enter=前へ)
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * キーリピート(`event.repeat`)は範囲外(このテストでは見ない)。Escape は issue1034 のテスト。
 *
 * **実装の前に赤になる理由**: 今の `onUrlKey`・`onFindKey` は `event.isComposing` だけを見るので、keyCode 229 の Enter でも移
 * 動・検索し、preventDefault もする → 1 の `isComposing: false` と 3 が赤。1 の `isComposing: true` と 2 は今も緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler[]>();
const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	if (cmd === 'web_tab_create') return { label: 'web-7', url: String(args?.url ?? '') };
	if (cmd === 'web_tab_navigate') return `https://${String(args?.input ?? '')}`;
	if (cmd === 'web_tab_reset_window') return 0;
	if (cmd === 'web_tab_local_file') return null;
	return null;
});

vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invokeMock(cmd, args) }));
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		const list = handlers.get(event) ?? [];
		list.push(handler);
		handlers.set(event, list);
		return () => {
			handlers.set(
				event,
				(handlers.get(event) ?? []).filter((h) => h !== handler)
			);
		};
	},
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined) }));

import WebTabView from './WebTabView.svelte';

class ImmediateResizeObserver {
	#callback: (entries: { target: Element }[], observer: unknown) => void;
	constructor(callback: (entries: { target: Element }[], observer: unknown) => void) {
		this.#callback = callback;
	}
	observe(target: Element): void {
		queueMicrotask(() => this.#callback([{ target }], this));
	}
	unobserve(): void {}
	disconnect(): void {}
}

const URL0 = 'https://github.com/o/r';
const TYPED = 'gitlab.com/g/r';

const WORD = 'needle';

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

function enterKey(shape: EnterShape, shiftKey = false): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: shape.isComposing, shiftKey, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: Element, shape: EnterShape, shiftKey = false): Promise<KeyboardEvent> {
	const event = enterKey(shape, shiftKey);
	target.dispatchEvent(event);
	await settle();
	return event;
}

/** Enter=次へ・Shift + Enter=前へ。 */
const DIRECTIONS = [
	{ keys: 'Enter', shiftKey: false },
	{ keys: 'Shift + Enter', shiftKey: true },
];

// --- 描画 ------------------------------------------------------------------------------------------

async function settle(rounds = 4) {
	for (let i = 0; i < rounds; i += 1) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

async function mountTab() {
	const utils = render(WebTabView, { props: { url: URL0, active: true, visible: true, zoom: 100, root: 'file:///Users/x/repo', onState: vi.fn() } });
	await settle();
	expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'web_tab_create was invoked').toBe(true);
	return utils;
}

const urlField = () => document.querySelector('.web-strip input.web-url') as HTMLInputElement;
const findField = () => document.querySelector('.web-find input') as HTMLInputElement | null;

/** URL の欄にフォーカスを置いて打つ(編集中)。 */
async function typeInUrl() {
	const field = urlField();
	field.focus();
	await fireEvent.input(field, { target: { value: TYPED } });
	expect(field.value).toBe(TYPED);
	expect(document.activeElement).toBe(field);
	return field;
}

/** Edit ▸ Find(ページが呼ぶ `openFind`)で検索の欄を開く。 */
async function openFindField(component: unknown) {
	await (component as { openFind: () => Promise<void> }).openFind();
	await settle();
	const field = findField();
	expect(field, 'the find field is open').not.toBeNull();
	return field!;
}

/** 検索の欄を開いて語を打つ(空の語では検索しないので、語を入れておく)。 */
async function typeInFind(component: unknown) {
	const field = await openFindField(component);
	field.focus();
	await fireEvent.input(field, { target: { value: WORD } });
	expect(field.value).toBe(WORD);
	return field;
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);

beforeEach(() => {
	handlers.clear();
	invokeMock.mockClear();
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('Issue #1084: URL の欄の Enter', () => {
	it.each([CONFIRMING, COMPOSING])('1: $name では移動しない(打った文字もフォーカスもそのまま)。preventDefault もしない', async (shape) => {
		await mountTab();
		const field = await typeInUrl();
		const event = await press(field, shape);
		expect(callsOf('web_tab_navigate'), 'the tab does not navigate').toEqual([]);
		expect(field.value, 'the typed text stays').toBe(TYPED);
		expect(document.activeElement, 'the field keeps the focus').toBe(field);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり打った URL へ移動する', async (shape) => {
		await mountTab();
		const field = await typeInUrl();
		const event = await press(field, shape);
		expect(callsOf('web_tab_navigate')).toEqual([{ label: 'web-7', input: TYPED }]);
		expect(field.value).toBe(`https://${TYPED}`);
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter のすぐ後のふつうの Enter で 1 回だけ移動する', async () => {
		await mountTab();
		const field = await typeInUrl();
		await press(field, CONFIRMING);
		await press(field, PLAIN);
		expect(callsOf('web_tab_navigate')).toEqual([{ label: 'web-7', input: TYPED }]);
	});
});

describe.each(DIRECTIONS)('Issue #1084: 検索の欄の $keys', ({ shiftKey }) => {
	it.each([CONFIRMING, COMPOSING])('1: $name では検索しない(語も欄もそのまま)。preventDefault もしない', async (shape) => {
		const { component } = await mountTab();
		const field = await typeInFind(component);
		const event = await press(field, shape, shiftKey);
		expect(callsOf('web_tab_find'), 'no find runs').toEqual([]);
		expect(findField(), 'the find field stays open').toBe(field);
		expect(field.value).toBe(WORD);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり検索する', async (shape) => {
		const { component } = await mountTab();
		const field = await typeInFind(component);
		const event = await press(field, shape, shiftKey);
		expect(callsOf('web_tab_find')).toEqual([{ label: 'web-7', query: WORD, backwards: shiftKey }]);
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter のすぐ後のふつうの Enter で 1 回だけ検索する', async () => {
		const { component } = await mountTab();
		const field = await typeInFind(component);
		await press(field, CONFIRMING, shiftKey);
		await press(field, PLAIN, shiftKey);
		expect(callsOf('web_tab_find')).toEqual([{ label: 'web-7', query: WORD, backwards: shiftKey }]);
	});
});
