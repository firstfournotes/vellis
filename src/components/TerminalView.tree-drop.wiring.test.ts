/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 起案時判断 (ak))— **ツリーのファイル / フォルダをターミナルのタブへ落とす**
 * (component プロジェクト・JSDOM。TerminalView の受け口だけ。ページの配線は drop.page-wiring.acceptance.test.ts)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * ```ts
 * // src/components/TerminalView.svelte
 * export function insertDroppedPaths(paths: readonly string[]): void;   // (ak) ページが tree の payload をターミナルの面に落としたとき呼ぶ
 * ```
 * - `insertDroppedPaths(paths)` は #908 と同じ形の文字列 `droppedPathsText(paths)`(エスケープしたパスを空白で区切り、末尾に空白 1 つ・
 *   改行なし)を `pasteToTerminal`(= `term.paste`)で入れ、ターミナルにフォーカスする(`term.focus()`)
 * - 空の配列 → 何も貼らない(フォーカスも動かさない)
 * - OS のファイルの drop(#908 の `terminal_dropped_paths`)は呼ばない(ツリーからのパスは窓の中で分かっている)
 *
 * ## 実装前の見立て(赤の理由)
 * - `insertDroppedPaths` が export されていない → component に無い(TypeError)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// ---------------------------------------------------------------------------
// xterm.js のモック(TerminalView.drop.wiring.test.ts と同じ形・最小限)
// ---------------------------------------------------------------------------

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	dataListeners: Array<(s: string) => void> = [];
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
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => addon.activate?.(this));
	attachCustomKeyEventHandler = vi.fn();
	registerLinkProvider = vi.fn(() => ({ dispose: vi.fn() }));
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData(cb: (s: string) => void) {
		this.dataListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onBinary() {
		return { dispose: () => void 0 };
	}
	onResize() {
		return { dispose: () => void 0 };
	}
	onBell() {
		return { dispose: () => void 0 };
	}
	onSelectionChange() {
		return { dispose: () => void 0 };
	}
	resize() {}
}

class MockFitAddon {
	fit = vi.fn();
	proposeDimensions = vi.fn(() => ({ cols: 80, rows: 24 }));
	dispose = vi.fn();
	activate() {}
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
}
vi.mock('@tauri-apps/api/core', () => ({
	Channel: FakeChannel,
	invoke: vi.fn(async () => undefined),
	convertFileSrc: (p: string) => p
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: vi.fn(), close: vi.fn(), label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) })
}));

const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null };
	if (cmd === 'terminal_dropped_paths') return [];
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { droppedPathsText } from '$lib/terminal';

type Exports = { insertDroppedPaths?: (paths: readonly string[]) => void; focus?: () => void };

function calls(cmd: string): Array<Record<string, unknown> | undefined> {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function mountTerminal() {
	const result = render(TerminalView, { props: {} as never });
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.open).toHaveBeenCalledTimes(1));
	await new Promise((r) => setTimeout(r, 30));
	const focusBefore = term.focus.mock.calls.length;
	return { component: result.component as unknown as Exports, term, focusBefore };
}

beforeEach(() => {
	MockTerminal.instances = [];
	invoke.mockClear();
	// TerminalView.drop.wiring.test.ts と同じ土台(JSDOM に無い API)。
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
});

describe('(ak) insertDroppedPaths: ツリーのパスを #908 と同じ形で貼り、フォーカスする', () => {
	it('export されている', async () => {
		const { component } = await mountTerminal();
		expect(typeof component.insertDroppedPaths, 'TerminalView exports insertDroppedPaths(paths)').toBe('function');
	});
	it('1 つのパス → paste("<escaped> ")(末尾に空白・改行なし)・focus が 1 回増える', async () => {
		const { component, term, focusBefore } = await mountTerminal();
		component.insertDroppedPaths!(['/Users/a/my notes/plan.md']);
		expect(term.paste).toHaveBeenCalledTimes(1);
		const text = term.paste.mock.calls[0][0] as string;
		expect(text).toBe(droppedPathsText(['/Users/a/my notes/plan.md']));
		expect(text).toBe('/Users/a/my\\ notes/plan.md ');
		expect(text).not.toMatch(/[\r\n]/);
		expect(term.focus.mock.calls.length).toBe(focusBefore + 1);
	});
	it('複数(ファイルとフォルダ)→ 空白区切りで 1 回の paste・それぞれエスケープ', async () => {
		const { component, term } = await mountTerminal();
		const paths = ['/srv/notes/メモ.md', "/Users/a/it's/sub"];
		component.insertDroppedPaths!(paths);
		expect(term.paste).toHaveBeenCalledTimes(1);
		expect(term.paste.mock.calls[0][0]).toBe(droppedPathsText(paths));
		expect(term.paste.mock.calls[0][0]).toBe("/srv/notes/メモ.md /Users/a/it\\'s/sub ");
	});
	it('空の配列 → 貼らない・フォーカスも動かさない', async () => {
		const { component, term, focusBefore } = await mountTerminal();
		component.insertDroppedPaths!([]);
		expect(term.paste).not.toHaveBeenCalled();
		expect(term.focus.mock.calls.length).toBe(focusBefore);
	});
	it('OS の drop の command(terminal_dropped_paths)は呼ばない', async () => {
		const { component } = await mountTerminal();
		component.insertDroppedPaths!(['/Users/a/x.md']);
		expect(calls('terminal_dropped_paths')).toHaveLength(0);
	});
});
