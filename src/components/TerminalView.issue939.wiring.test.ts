/**
 * Issue #939 の受け入れテスト(要件76 契約10「ANSI の色を背景にしても読める」の自動の調整の分)— マウントした部品の xterm.js の
 * オプションに `minimumContrastRatio: 4.5` があり、ライト・ダークのどちらでも、モードの切替でテーマを当て直しても消えない
 * (component プロジェクト・JSDOM。xterm.js と Tauri は TerminalView.wiring.test.ts / TerminalView.issue911.wiring.test.ts と同じ形で `vi.mock`)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 2026-12-06。値の正本は terminal-palette.acceptance.test.ts)
 * - `new x.Terminal({ ..., minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO })`(`$lib/terminal` の定数 = 4.5)
 * - `applyTheme`(`data-theme` の変更・`prefers-color-scheme` の変化)は `options.theme` だけを当て直し、`minimumContrastRatio` は変えない
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 「ライトとダークの両方に効かせる」は、(a) 属性なし(ライト)で始める・(b) `data-theme="dark"` で始める・(c) 途中で dark に替える、の
 *   3 つで見る。(c) は `getComputedStyle` のモックを `data-theme` で値を変える形にして、`options.theme` が替わった(当て直しが走った)
 *   ことを待ってから `minimumContrastRatio` を確かめる
 * - 値は定数 `TERMINAL_MINIMUM_CONTRAST_RATIO` と数の 4.5 の両方で固定する(定数がずれても気づけるように)
 *
 * ## 実装前の見立て(赤の理由)
 * - 今の `new x.Terminal({...})` に `minimumContrastRatio` が無い → `options.minimumContrastRatio` が undefined → 3 件とも赤
 * - `$lib/terminal` に `TERMINAL_MINIMUM_CONTRAST_RATIO` が無い → import が undefined(pnpm check も赤)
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
import { TERMINAL_MINIMUM_CONTRAST_RATIO } from '$lib/terminal';

const calls = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);

/** モードごとの `--color-terminal-background`(`getComputedStyle` のモックが返す値)。当て直しが走ったことを見るために分ける。 */
const BACKGROUND_OF = { light: 'rgb(255, 255, 255)', dark: 'rgb(27, 28, 32)' } as const;

function currentMode(): 'light' | 'dark' {
	return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

async function mountTerminal() {
	const result = render(TerminalView, { props: {} as never });
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	return { ...result, term };
}

const themeOf = (term: MockTerminal) => term.options.theme as Record<string, string>;

beforeEach(() => {
	MockTerminal.instances = [];
	invoke.mockClear();
	document.documentElement.removeAttribute('data-theme');
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		() =>
			({
				getPropertyValue: (name: string) => (name === '--color-terminal-background' ? BACKGROUND_OF[currentMode()] : ''),
			}) as unknown as CSSStyleDeclaration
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
	document.documentElement.removeAttribute('data-theme');
	vi.restoreAllMocks();
});

describe('Issue #939・要件76 契約10: xterm.js のオプションに minimumContrastRatio: 4.5 がある(ライトとダークの両方)', () => {
	it('ライト(data-theme なし)でマウントすると options.minimumContrastRatio が 4.5(= TERMINAL_MINIMUM_CONTRAST_RATIO)', async () => {
		const { term } = await mountTerminal();
		expect(themeOf(term).background, 'the light colours were read').toBe(BACKGROUND_OF.light);
		expect(term.options.minimumContrastRatio).toBe(4.5);
		expect(term.options.minimumContrastRatio).toBe(TERMINAL_MINIMUM_CONTRAST_RATIO);
	});

	it('ダーク(data-theme="dark")でマウントしても 4.5', async () => {
		document.documentElement.setAttribute('data-theme', 'dark');
		const { term } = await mountTerminal();
		expect(themeOf(term).background, 'the dark colours were read').toBe(BACKGROUND_OF.dark);
		expect(term.options.minimumContrastRatio).toBe(4.5);
	});

	it('途中でダークに替えてテーマを当て直しても(options.theme が替わる)minimumContrastRatio は 4.5 のまま', async () => {
		const { term } = await mountTerminal();
		expect(themeOf(term).background).toBe(BACKGROUND_OF.light);
		document.documentElement.setAttribute('data-theme', 'dark');
		await vi.waitFor(() => expect(themeOf(term).background).toBe(BACKGROUND_OF.dark));
		expect(term.options.minimumContrastRatio).toBe(4.5);
		document.documentElement.setAttribute('data-theme', 'light');
		await vi.waitFor(() => expect(themeOf(term).background).toBe(BACKGROUND_OF.light));
		expect(term.options.minimumContrastRatio).toBe(4.5);
	});
});
