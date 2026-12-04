/**
 * Issue #911 の受け入れテスト(要件92 契約21 段 3・要件76 契約9)— ターミナルにフォーカスがあっても Option + Command + 矢印で
 * 隣のグループへ移り、そのキーは pty へ送られない(component プロジェクト・JSDOM。xterm.js と Tauri は TerminalView.wiring.test.ts と
 * 同じ形で `vi.mock`)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03。全文は focus-neighbor-key.acceptance.test.ts)
 * - `TerminalView.svelte` の `attachCustomKeyEventHandler` は、Option + Command + ←→↑↓ の keydown に **false** を返す(xterm.js に
 *   渡さない=`terminal_write` が出ない)。Shift や Control が加わった矢印・修飾なしの矢印は今までどおり true(シェルへ)
 * - window の capture の listener(`installFocusNeighborKey`)は xterm の helper textarea に届く前に走るので、ターミナルの面で押しても
 *   `focusNeighbor(dir)` が 1 回呼ばれる
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - 「pty へ送られない」は handler が false を返すこと(xterm.js は false のキーを処理しない)と、`terminal_write` の invoke が無いことで見る。
 *   モックの xterm は keydown を自分では処理しないので、後者は守りの判定
 * - handler が `preventDefault` するかは縛らない(window の capture の listener が先に preventDefault している)
 *
 * ## 実装前の見立て(赤の理由)
 * - 今の handler は `metaKey` かつ `plain`(Option なし)の K / F だけを見て、ほかの Command キーは true → Option + Command + 矢印に true を返す → 赤
 * - `installFocusNeighborKey` が無い → 統合の 1 件も赤
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

type Listener<T> = (arg: T) => void;

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	lines: string[] = [];
	buffer = { active: { getLine: (y: number) => ({ translateToString: () => this.lines[y] ?? '' }) } };
	keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
	addons: unknown[] = [];
	dataListeners: Listener<string>[] = [];
	resizeListeners: Listener<{ cols: number; rows: number }>[] = [];
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => cb?.());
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
		this.addons.push(addon);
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
	onData(cb: Listener<string>) {
		this.dataListeners.push(cb);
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
	fit = vi.fn(() => this.term?.resize(80, 24));
	proposeDimensions = vi.fn(() => ({ cols: 80, rows: 24 }));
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

class FakeChannel<T> {
	onmessage: (message: T) => void = () => void 0;
	constructor(handler?: (message: T) => void) {
		if (handler) this.onmessage = handler;
	}
}
vi.mock('@tauri-apps/api/core', () => ({ Channel: FakeChannel, invoke: vi.fn(async () => undefined), convertFileSrc: (p: string) => p }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: vi.fn(), close: vi.fn(), label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) }),
}));

const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import * as tabMenu from '$lib/layout/tab-menu';
import type { NeighborDirection } from '$lib/layout/group-tree';

const mod = tabMenu as unknown as {
	installFocusNeighborKey?: (
		deps: { focusNeighbor: (dir: NeighborDirection) => unknown; blocked: () => boolean },
		target?: Window | Document
	) => () => void;
};

const calls = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);

async function mountTerminal() {
	const result = render(TerminalView, { props: {} as never });
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.keyHandler).toBeTypeOf('function'));
	return { ...result, term };
}

function keyEvent(init: Partial<KeyboardEvent> & { type: string; key: string }): KeyboardEvent {
	return { metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, isComposing: false, preventDefault: vi.fn(), ...init } as unknown as KeyboardEvent;
}
const optCmd = (k: string, extra: Partial<KeyboardEvent> = {}) => keyEvent({ type: 'keydown', key: k, metaKey: true, altKey: true, ...extra });
const ARROWS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];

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

describe('Issue #911・契約21 段 3: ターミナルの attachCustomKeyEventHandler は Option + Command + 矢印を xterm に渡さない(false)', () => {
	it('Option + Command + ←→↑↓ の keydown → false。pty へは何も書かない(terminal_write なし)', async () => {
		const { term } = await mountTerminal();
		for (const k of ARROWS) expect(term.keyHandler!(optCmd(k)), `Option + Command + ${k}`).toBe(false);
		await new Promise((r) => setTimeout(r, 30));
		expect(calls('terminal_write')).toEqual([]);
		expect(term.clear).not.toHaveBeenCalled();
	});

	it('守り: 修飾なしの矢印・Shift や Control の加わった矢印・Option だけの矢印は今までどおり xterm(シェル)へ(true)', async () => {
		const { term } = await mountTerminal();
		for (const k of ARROWS) {
			expect(term.keyHandler!(keyEvent({ type: 'keydown', key: k })), k).toBe(true);
			expect(term.keyHandler!(keyEvent({ type: 'keydown', key: k, altKey: true })), `Option + ${k}`).toBe(true);
			expect(term.keyHandler!(optCmd(k, { shiftKey: true })), `Shift + Option + Command + ${k}`).toBe(true);
			expect(term.keyHandler!(optCmd(k, { ctrlKey: true })), `Control + Option + Command + ${k}`).toBe(true);
		}
		// keyup は渡す
		expect(term.keyHandler!(optCmd('ArrowLeft', { type: 'keyup' } as Partial<KeyboardEvent>))).toBe(true);
	});
});

describe('Issue #911: ターミナルの面にフォーカスがあっても、window の capture の listener で隣のグループへ移る', () => {
	it('xterm の要素で Option + Command + Left の keydown を起こす → focusNeighbor("left") が 1 回・preventDefault・pty へは送らない', async () => {
		const { term } = await mountTerminal();
		expect(mod.installFocusNeighborKey, 'tab-menu exports installFocusNeighborKey').toBeTypeOf('function');
		const focusNeighbor = vi.fn();
		const off = mod.installFocusNeighborKey!({ focusNeighbor, blocked: () => false }, window);
		try {
			const host = term.element ?? document.body;
			const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', metaKey: true, altKey: true, bubbles: true, cancelable: true });
			host.dispatchEvent(event);
			expect(focusNeighbor).toHaveBeenCalledTimes(1);
			expect(focusNeighbor).toHaveBeenCalledWith('left');
			expect(event.defaultPrevented).toBe(true);
			await new Promise((r) => setTimeout(r, 30));
			expect(calls('terminal_write')).toEqual([]);
		} finally {
			off();
		}
	});
});
