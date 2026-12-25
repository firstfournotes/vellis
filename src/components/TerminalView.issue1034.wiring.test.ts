/**
 * Issue #1034 の受け入れテスト — ターミナルの検索バー(`TerminalView.svelte` の `onSearchKey`。Escape で `closeSearch`)で、変換を
 * 取り消す Escape(`isComposing: false`・`keyCode: 229`)では閉じない(component プロジェクト・JSDOM。xterm.js と Tauri は
 * TerminalView.wiring.test.ts と同じく vi.mock で差し替える)。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では検索バーを閉じない。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり閉じる
 * 3. 変換中(`isComposing: true`)の Escape では閉じない(今までどおり)
 * Return は変えない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `onSearchKey` は `event.isComposing` だけを見るので、keyCode 229 の Escape で閉じ、preventDefault
 * もする → 1 が赤。2・3 は今も緑。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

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
	findNext = vi.fn(() => true);
	findPrevious = vi.fn(() => true);
	clearDecorations = vi.fn();
	dispose = vi.fn();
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
	await settle();
	return event;
}

// --- 描画 ------------------------------------------------------------------------------------------

async function settle() {
	await new Promise((r) => setTimeout(r, 30));
}

const searchBar = (container: HTMLElement) => container.querySelector<HTMLElement>('[role="search"]');

/** 描いて、Command + F で検索バーを開く。 */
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
	return { ...result, input };
}

beforeEach(() => {
	MockTerminal.instances = [];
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

describe('Issue #1034: ターミナルの検索バーの Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では検索バーを閉じない。preventDefault もしない', async () => {
		const { container, input } = await mountWithSearch();
		const event = await press(input, CANCELLING);
		expect(searchBar(container), 'the search bar stays open').not.toBeNull();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり検索バーを閉じる', async (shape) => {
		const { container, input } = await mountWithSearch();
		await press(input, shape);
		await vi.waitFor(() => expect(searchBar(container)).toBeNull());
	});

	it('3: 変換中(isComposing true)の Escape では閉じない', async () => {
		const { container, input } = await mountWithSearch();
		await press(input, COMPOSING);
		expect(searchBar(container)).not.toBeNull();
	});
});
