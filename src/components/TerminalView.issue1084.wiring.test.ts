/**
 * Issue #1084 の受け入れテスト — ターミナルの検索バー(`TerminalView.svelte` の `onSearchKey`)で、変換を確定する Enter では検索
 * しない(component プロジェクト・JSDOM。xterm.js と Tauri は TerminalView.issue1034 と同じく vi.mock で差し替える)。
 *
 * ## 振る舞い(Issue #1084 の「期待」。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. 変換を確定する Enter(compositionend の後に `isComposing: false`・`keyCode: 229` で届く。#1033・#1034 の実機の形)と、変換中
 *    の Enter(`isComposing: true`・`keyCode: 229`)では、`findNext`・`findPrevious` を呼ばない。語も検索バーの開閉もそのまま。
 *    preventDefault もしない(確定するのは IME の仕事)
 * 2. ふつうの Enter(`keyCode: 13`、または keyCode の無い合成の Enter=`keyCode: 0`)では今までどおり Enter=次へ・Shift + Enter=前
 *    へ
 * 3. 確定の Enter のすぐ後のふつうの Enter は効く(確定の後を時間や状態で塞がない=`$lib/ime-key` の決まり)
 * キーリピート(`event.repeat`)は範囲外(このテストでは見ない)。Escape は issue1034 のテスト。
 *
 * **実装の前に赤になる理由**: 今の `onSearchKey` は `event.isComposing` だけを見るので、keyCode 229 の Enter でも検索し、
 * preventDefault もする → 1 の `isComposing: false` と 3 が赤。1 の `isComposing: true` と 2 は今も緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';

// --- xterm.js のモック(TerminalView.wiring.test.ts と同じ形の、検索バーに要る分) ---------------------------

type Listener<T> = (arg: T) => void;

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
	resizeListeners: Listener<{ cols: number; rows: number }>[] = [];
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => {
		cb?.();
	});
	clear = vi.fn();
	focus = vi.fn();
	dispose = vi.fn();
	paste = vi.fn();
	clearSelection = vi.fn();
	getSelection = vi.fn(() => '');
	hasSelection = vi.fn(() => false);
	open = vi.fn((el: HTMLElement) => {
		this.element = el;
	});
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => {
		addon.activate?.(this);
	});
	attachCustomKeyEventHandler = vi.fn((h: (e: KeyboardEvent) => boolean) => {
		this.keyHandler = h;
	});
	registerLinkProvider = vi.fn(() => ({ dispose: vi.fn() }));
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData() {
		return { dispose: () => void 0 };
	}
	onBinary() {
		return { dispose: () => void 0 };
	}
	onResize(cb: Listener<{ cols: number; rows: number }>) {
		this.resizeListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onBell() {
		return { dispose: () => void 0 };
	}
	onSelectionChange() {
		return { dispose: () => void 0 };
	}
	resize(cols: number, rows: number) {
		if (cols === this.cols && rows === this.rows) return;
		this.cols = cols;
		this.rows = rows;
		for (const l of this.resizeListeners) l({ cols, rows });
	}
}

class MockFitAddon {
	term: MockTerminal | null = null;
	fit = vi.fn(() => {
		this.term?.resize(80, 24);
	});
	proposeDimensions = vi.fn(() => ({ cols: this.term?.cols ?? 80, rows: 24 }));
	dispose = vi.fn();
	activate(t: MockTerminal) {
		this.term = t;
	}
}

class MockSearchAddon {
	static instances: MockSearchAddon[] = [];
	findNext = vi.fn((_query: string, _options?: unknown) => true);
	findPrevious = vi.fn((_query: string, _options?: unknown) => true);
	clearDecorations = vi.fn();
	dispose = vi.fn();
	constructor() {
		MockSearchAddon.instances.push(this);
	}
	activate() {}
}

class MockWebglAddon {
	dispose = vi.fn();
	onContextLoss = vi.fn(() => ({ dispose: vi.fn() }));
	activate() {}
}

class MockUnicode11Addon {
	dispose = vi.fn();
	activate() {}
}

vi.mock('@xterm/xterm', () => ({ Terminal: MockTerminal }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: MockFitAddon }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: MockSearchAddon }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: MockWebglAddon }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: MockUnicode11Addon }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

// --- Tauri のモック ---------------------------------------------------------------------------------

class FakeChannel<T> {
	onmessage: (message: T) => void = () => void 0;
	constructor(handler?: (message: T) => void) {
		if (handler) this.onmessage = handler;
	}
}

vi.mock('@tauri-apps/api/core', () => ({
	Channel: FakeChannel,
	invoke: vi.fn(async () => undefined),
	convertFileSrc: (p: string) => p,
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: vi.fn(async () => undefined), close: vi.fn(async () => undefined), label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) }),
}));

const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';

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

async function settle() {
	await new Promise((r) => setTimeout(r, 30));
}

const searchBar = (container: HTMLElement) => container.querySelector<HTMLElement>('[role="search"]');

/** 描いて、Command + F で検索バーを開き、語を打つ。 */
async function mountWithSearch() {
	const result = render(TerminalView, { props: {} as never });
	await vi.waitFor(() => expect(invoke.mock.calls.some(([c]) => c === 'terminal_spawn')).toBe(true));
	const term = MockTerminal.instances.at(-1)!;
	const ev = { type: 'keydown', key: 'f', metaKey: true, shiftKey: false, altKey: false, ctrlKey: false, isComposing: false, preventDefault: vi.fn() };
	expect(term.keyHandler!(ev as unknown as KeyboardEvent)).toBe(false);
	const bar = await vi.waitFor(() => {
		const el = searchBar(result.container);
		expect(el).not.toBeNull();
		return el!;
	});
	const input = bar.querySelector<HTMLInputElement>('input[aria-label="Find in terminal"]')!;
	expect(input).not.toBeNull();
	const search = MockSearchAddon.instances.at(-1)!;
	await fireEvent.input(input, { target: { value: WORD } });
	await vi.waitFor(() => expect(search.findNext.mock.calls.at(-1)?.[0]).toBe(WORD));
	await settle();
	// 打った時の検索(oninput)は数えない。
	search.findNext.mockClear();
	search.findPrevious.mockClear();
	/** Enter で動いた検索(向きと語)。 */
	const searches = () => ({ next: search.findNext.mock.calls.map(([query]) => query), previous: search.findPrevious.mock.calls.map(([query]) => query) });
	return { ...result, input, searches };
}

beforeEach(() => {
	MockTerminal.instances = [];
	MockSearchAddon.instances = [];
	invoke.mockClear();
	vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({ getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration);
	if (!('ResizeObserver' in window)) {
		(window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	}
	if (!window.matchMedia) {
		window.matchMedia = ((query: string) =>
			({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }) as MediaQueryList) as typeof window.matchMedia;
	}
	window.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number) as typeof window.requestAnimationFrame;
	window.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof window.cancelAnimationFrame;
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe.each(DIRECTIONS)('Issue #1084: ターミナルの検索バーの $keys', ({ shiftKey }) => {
	const once = shiftKey ? { next: [], previous: [WORD] } : { next: [WORD], previous: [] };

	it.each([CONFIRMING, COMPOSING])('1: $name では検索しない(語も検索バーもそのまま)。preventDefault もしない', async (shape) => {
		const { container, input, searches } = await mountWithSearch();
		const event = await press(input, shape, shiftKey);
		expect(searches(), 'no search runs').toEqual({ next: [], previous: [] });
		expect(searchBar(container), 'the search bar stays open').not.toBeNull();
		expect(input.value).toBe(WORD);
		expect(event.defaultPrevented, 'the Enter is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり検索する', async (shape) => {
		const { input, searches } = await mountWithSearch();
		const event = await press(input, shape, shiftKey);
		expect(searches()).toEqual(once);
		expect(event.defaultPrevented).toBe(true);
	});

	it('3: 確定の Enter のすぐ後のふつうの Enter で 1 回だけ検索する', async () => {
		const { input, searches } = await mountWithSearch();
		await press(input, CONFIRMING, shiftKey);
		await press(input, PLAIN, shiftKey);
		expect(searches()).toEqual(once);
	});
});
