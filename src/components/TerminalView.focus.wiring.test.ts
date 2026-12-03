/**
 * 要件76(ターミナル)段階1 の受け入れテスト — 部品 `TerminalView.svelte` のフォーカスの口(component プロジェクト・JSDOM)
 *
 * 新しい基準(オーケストレーター決定 2026-12-02): ターミナルのタブが表になったら(新しく開いたとき・タブを切り替えたとき・
 * Dashboard から戻ったとき)、そのターミナルにフォーカスを移す。部品は「フォーカスする口」を持ち、呼ぶのは親(+page.svelte。
 * 配線は src/lib/layout/terminal-tabs.page-wiring.acceptance.test.ts)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-02)
 *
 * ```svelte
 * <!-- src/components/TerminalView.svelte -->
 * <script lang="ts">
 *   export function focus(): void;   // xterm の term.focus()(まだ開いていなければ何もしない・投げない)
 * </script>
 * ```
 * 親は `<TerminalView bind:this={…}>` で実体を受け、`.focus()` を呼ぶ(Svelte 5 の部品の export)。
 *
 * ## 判断の記録(test-writer 2026-12-02)
 * - 口の形は prop(`active` を渡して部品が自分でフォーカスする)でなく、部品の export `focus()` を親が呼ぶ形にした。
 *   オーケストレーターの指示(「TerminalView の `focus()` のような口を親が呼ぶ配線」)どおり。名前は部品の中で今も呼んでいる
 *   `term.focus()`(起動直後・検索バーを閉じたとき)に合わせて `focus`。代案=prop `active?: boolean`(表のタブが Dashboard の
 *   間も active のままなので、Dashboard から戻ったときの再フォーカスには親の別の仕掛けが要る)
 * - xterm は JSDOM に開けないので `@xterm/*` は TerminalView.wiring.test.ts と同じ形の `vi.mock`(最小限)で差し替える
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => cb?.());
	clear = vi.fn();
	focus = vi.fn();
	dispose = vi.fn();
	paste = vi.fn();
	clearSelection = vi.fn();
	getSelection = vi.fn(() => '');
	hasSelection = vi.fn(() => false);
	open = vi.fn();
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => addon.activate?.(this));
	attachCustomKeyEventHandler = vi.fn();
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
	getCurrentWindow: () => ({
		destroy: vi.fn(async () => undefined),
		close: vi.fn(async () => undefined),
		label: 'vellis-1',
		onCloseRequested: vi.fn(async () => () => void 0),
	}),
}));

let spawnGate: Promise<void> = Promise.resolve();
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') {
		await spawnGate;
		return { id: 7, notice: null };
	}
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';

type Exposed = { focus: () => void };

const spawnCalls = () => invoke.mock.calls.filter(([c]) => c === 'terminal_spawn');

beforeEach(() => {
	MockTerminal.instances = [];
	spawnGate = Promise.resolve();
	invoke.mockClear();
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		() => ({ getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration
	);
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

describe('新基準(2026-12-02): TerminalView は export function focus() を持ち、親が呼ぶと xterm にフォーカスが移る', () => {
	it('部品の実体に focus が関数として生えている(Svelte 5 の export)', async () => {
		const { component } = render(TerminalView);
		await vi.waitFor(() => expect(spawnCalls()).toHaveLength(1));
		expect(typeof (component as unknown as Exposed).focus).toBe('function');
	});

	it('focus() を呼ぶと、開いている xterm の term.focus() が呼ばれる(起動直後の 1 回とは別に数える)', async () => {
		const { component } = render(TerminalView);
		await vi.waitFor(() => expect(spawnCalls()).toHaveLength(1));
		const term = MockTerminal.instances.at(-1)!;
		await vi.waitFor(() => expect(term.focus).toHaveBeenCalled());
		const before = term.focus.mock.calls.length;
		(component as unknown as Exposed).focus();
		expect(term.focus).toHaveBeenCalledTimes(before + 1);
		(component as unknown as Exposed).focus();
		expect(term.focus).toHaveBeenCalledTimes(before + 2);
	});

	it('xterm がまだ開いていない(spawn が終わる前)うちに focus() を呼んでも投げない', async () => {
		let release: () => void = () => void 0;
		spawnGate = new Promise<void>((r) => (release = r));
		const { component } = render(TerminalView);
		expect(() => (component as unknown as Exposed).focus()).not.toThrow();
		release();
		await vi.waitFor(() => expect(spawnCalls()).toHaveLength(1));
	});
});
