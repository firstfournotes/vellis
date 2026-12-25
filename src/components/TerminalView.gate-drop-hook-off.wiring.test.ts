/**
 * 要件120 AC-120-9 のゲート用の口 — 口が無効なとき(開発版・公開版の get_build_info の形)は window に口が無い。
 * 部品 `TerminalView.svelte` の配線(component プロジェクト・JSDOM)。有効なときと契約は TerminalView.gate-drop-hook.wiring.test.ts。
 *
 * 開発版(dev-release.yml)は channel=preview・dev-features なしで組み、get_build_info の flags に `devtools_menu` のキーが無い
 * (CI の漏れの検査と src-tauri/tests/acceptance_issue810.rs の 1・6 が固定)。公開版(release.yml)も同じ(channel=release)。
 * この payload では口が無いこと、旗が読み込まれる前(featureFlags が ready でない間)も無いことを、ここで固定する。
 *
 * ## 赤の源
 * 無いことの確かめなので、口が無い今も緑(見張り)。口を付けたあと、旗に関わらず出す作りにすると赤になる。
 * 先頭のケースは、口の名前(GATE_DROP_HOOK)が terminal-remote-drop.ts に無い今は赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// ---------------------------------------------------------------------------
// xterm.js のモック(TerminalView.remote-drop.wiring.test.ts と同じ形)
// ---------------------------------------------------------------------------

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	modes = { mouseTrackingMode: 'none' };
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

/** A development build's get_build_info (dev-release.yml: channel preview, no dev-features → no dev flags in the payload). */
const PREVIEW_BUILD_INFO = { version: '0.0.0', buildNumber: '3', buildTime: '2026-12-20 12:00 JST', buildName: 'dev-req-120 #3（2026-12-20 12:00 JST）', channel: 'preview', flags: {} };

const invoke = vi.fn(async (cmd: string, _args?: unknown, _options?: unknown) => {
	if (cmd === 'get_build_info') return PREVIEW_BUILD_INFO;
	if (cmd === 'terminal_spawn' || cmd === 'tmux_open' || cmd === 'claude_attach_open') return { id: 7, notice: null };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: unknown, options?: unknown) => invoke(cmd, args, options) }));

import TerminalView from './TerminalView.svelte';
import { featureFlags } from '$lib/flags.svelte';
import * as drop from '$lib/terminal-remote-drop';

const HOOK = '__vellisGateTerminalDrop';
const SSH_ROOT = 'ssh://alice@devbox:2222/home/alice/proj';

function calls(cmd: string): unknown[] {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function mountTerminal(props: Record<string, unknown>) {
	const result = render(TerminalView, { props: props as never });
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.open).toHaveBeenCalledTimes(1));
	await new Promise((r) => setTimeout(r, 50));
	return result;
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

// The order matters: the flags are read once per process (featureFlags is the page's one store).
describe('AC-120-9 の口は、旗 devtools_menu が真でなければ無い', () => {
	it('口の名前は GATE_DROP_HOOK(この file が見る名前と同じ)', () => {
		expect((drop as unknown as Record<string, unknown>).GATE_DROP_HOOK).toBe(HOOK);
	});

	it('旗が読み込まれる前(featureFlags が ready でない): ssh の root の前面のターミナルでも window に口が無い', async () => {
		expect(featureFlags.ready).toBe(false);
		await mountTerminal({ rootUri: SSH_ROOT, front: true });
		expect(HOOK in window).toBe(false);
		expect(calls('get_build_info'), 'TerminalView does not load the flags itself').toHaveLength(0);
	});

	it('開発版・公開版の payload(flags に devtools_menu が無い)を読んだあと: 口が無い', async () => {
		await featureFlags.init();
		expect(featureFlags.ready).toBe(true);
		expect(featureFlags.isEnabled('devtools_menu')).toBe(false);
		await mountTerminal({ rootUri: SSH_ROOT, front: true });
		expect(HOOK in window).toBe(false);
	});
});
