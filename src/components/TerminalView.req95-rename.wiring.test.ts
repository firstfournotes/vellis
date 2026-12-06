/**
 * 要件95(tmux のパネル)契約14 の受け入れテスト — 部品 `TerminalView.svelte` は session の名前が変わっても PTY を作り直さない
 * (docs/requirements/req-95.md 契約14 の 5 / AC-95-15・Issue #934。component プロジェクト・JSDOM)
 *
 * JSDOM には canvas と WebGL が無いので `@xterm/*` は `vi.mock` で差し替える(TerminalView.req95-tmux.wiring.test.ts と同じ)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-95-interfaces.md「契約14」)
 * ```ts
 * // tmux prop の session が変わっても(ページが renameTmuxTabs で tab.content.session を変える)、tmux_open を呼び直さない・
 * // terminal_kill を送らない・xterm.js の Terminal を作り直さない。attach は初めて表になったときの 1 回だけ(契約8 の 1 のまま)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 今の TerminalView は start を 1 回しか頼まないので、このテストは実装の前から緑になり得る。契約14 の 5「PTY を作り直さない」を
 *   部品の側で固定する守りのテストとして置く(session を `{#key}` や再マウントで追う作りに変えたら赤になる)。要件の達成の判定は
 *   このファイルだけでは決めない(赤→緑は acceptance_req95c.rs・TmuxPanel.req95-rename.wiring・tmux-rename.* が担う)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type Listener<T> = (arg: T) => void;

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	modes: { mouseTrackingMode: 'none' | 'x10' | 'vt200' | 'drag' | 'any' } = { mouseTrackingMode: 'none' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	dataListeners: Listener<string>[] = [];
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => {
		cb?.();
	});
	clear = vi.fn();
	focus = vi.fn();
	dispose = vi.fn();
	paste = vi.fn();
	clearSelection = vi.fn();
	open = vi.fn((el: HTMLElement) => {
		this.element = el;
		const screen = document.createElement('div');
		screen.className = 'xterm-screen';
		el.appendChild(screen);
	});
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => {
		addon.activate?.(this);
	});
	attachCustomKeyEventHandler = vi.fn();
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
	onResize() {
		return { dispose: () => void 0 };
	}
	onBell() {
		return { dispose: () => void 0 };
	}
	onSelectionChange() {
		return { dispose: () => void 0 };
	}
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

const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_open') return { id: 7, notice: null };
	if (cmd === 'terminal_spawn') return { id: 1, notice: null };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';

const ROW_HEIGHT = 17;
const TOKENS: Record<string, string> = {
	'--color-terminal-background': 'rgb(1, 1, 1)',
	'--color-terminal-foreground': 'rgb(2, 2, 2)',
};
let realGetComputedStyle: typeof getComputedStyle;

const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);

async function flush() {
	await tick();
	await Promise.resolve();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

beforeEach(() => {
	MockTerminal.instances = [];
	calls.length = 0;
	invoke.mockClear();
	realGetComputedStyle = window.getComputedStyle;
	window.getComputedStyle = ((el: Element) => {
		const style = realGetComputedStyle(el);
		return Object.assign(Object.create(style), { getPropertyValue: (n: string) => TOKENS[n] ?? style.getPropertyValue(n) });
	}) as typeof getComputedStyle;
	Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => ROW_HEIGHT * 24 });
});

afterEach(() => {
	cleanup();
	window.getComputedStyle = realGetComputedStyle;
});

describe('AC-95-15: session の名前が変わっても PTY を作り直さない(契約14 の 5)', () => {
	it('tmux.session が変わっても tmux_open は 1 回のまま・terminal_kill を送らない・Terminal は 1 つのまま', async () => {
		const onStarted = vi.fn();
		const onClose = vi.fn();
		const { rerender } = render(TerminalView, {
			props: { tmux: { session: 'vellis', detachOthers: false }, front: true, onStarted, onClose },
		});
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		expect(of('tmux_open')[0].args).toMatchObject({ session: 'vellis' });
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(7));
		const terminals = MockTerminal.instances.length;
		expect(terminals).toBe(1);

		await rerender({ tmux: { session: 'renamed', detachOthers: false }, front: true, onStarted, onClose });
		await flush();
		await rerender({ tmux: { session: 'renamed', detachOthers: false }, front: false, onStarted, onClose });
		await rerender({ tmux: { session: 'renamed', detachOthers: false }, front: true, onStarted, onClose });
		await flush();

		expect(of('tmux_open')).toHaveLength(1);
		expect(of('terminal_spawn')).toHaveLength(0);
		expect(of('terminal_kill')).toHaveLength(0);
		expect(MockTerminal.instances).toHaveLength(terminals);
		expect(MockTerminal.instances[0].dispose).not.toHaveBeenCalled();
		expect(onStarted).toHaveBeenCalledTimes(1);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('表でないあいだに名前が変わり、表になったとき初めて attach するなら、新しい名前で 1 回だけ', async () => {
		const { rerender } = render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false }, front: false } });
		await flush();
		await flush();
		expect(of('tmux_open')).toHaveLength(0);
		await rerender({ tmux: { session: 'renamed', detachOthers: false }, front: false });
		await flush();
		expect(of('tmux_open')).toHaveLength(0);
		await rerender({ tmux: { session: 'renamed', detachOthers: false }, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		expect(of('tmux_open')[0].args).toMatchObject({ session: 'renamed' });
		expect(of('terminal_kill')).toHaveLength(0);
	});
});
