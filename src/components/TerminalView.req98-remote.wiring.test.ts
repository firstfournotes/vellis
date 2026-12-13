/**
 * 要件98 ステージ2 の受け入れテスト — 部品 `TerminalView.svelte` のリモートの tmux の口(docs/requirements/req-98.md 契約14 /
 * AC-98-9 の部品の側。component プロジェクト・JSDOM。準備は `TerminalView.req95-tmux.wiring.test.ts` の写し)。
 *
 * **実装の前に赤になる理由**: `tmux` の prop に `host` が無く、`tmux_open` に `host` が渡らない。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * ```ts
 * tmux?: { session: string; detachOthers: boolean; host?: string };
 *   // host があるときだけ invoke('tmux_open', { session, detachOthers, cols, rows, onOutput, onExit, host })。
 *   // host が無い(この Mac)ときの引数は要件95 のまま(鍵 `host` を足さない。undefined の鍵も作らない)
 * // ホイール: リモートのタブでは止めずに xterm.js へ渡し、tmux_scroll を送らない(普通のターミナルと同じ)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - リモートのタブのホイールは、この Mac の tmux の copy-mode(`tmux_scroll`)に届かない(Rust の控えはこの Mac のセッションだけ)。
 *   止めてしまうと何も動かないので、普通のターミナルと同じく xterm.js に渡す(リモートの tmux が mouse 入ならそちらでスクロールする)
 * - `tmux_pane_path`(相対パスのリンク)はリモートのタブでは呼ばない、までは縛らない(呼んでも Rust が None を返し、root のパスに戻る)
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
	resizeListeners: Listener<{ cols: number; rows: number }>[] = [];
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
		// xterm.js が開いた画面の要素(ホイールの実物はここに届く)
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
	static instances: FakeChannel<unknown>[] = [];
	onmessage: (message: T) => void = () => void 0;
	constructor(handler?: (message: T) => void) {
		if (handler) this.onmessage = handler;
		FakeChannel.instances.push(this as FakeChannel<unknown>);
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

type Started = { id: number; notice: string | null };
let openAnswer: () => Promise<Started> = async () => ({ id: 7, notice: null });
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_open') return openAnswer();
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
const term = () => MockTerminal.instances.at(-1)!;
const host = () => document.querySelector<HTMLElement>('.terminal-host')!;
const screenEl = () => host().querySelector<HTMLElement>('.xterm-screen')!;

function wheel(deltaY: number, deltaMode = 0): WheelEvent & { childSaw: boolean } {
	const target = screenEl();
	let childSaw = false;
	const onChild = () => {
		childSaw = true;
	};
	target.addEventListener('wheel', onChild);
	const event = new WheelEvent('wheel', { deltaY, deltaMode, bubbles: true, cancelable: true });
	target.dispatchEvent(event);
	target.removeEventListener('wheel', onChild);
	return Object.assign(event, { childSaw });
}

async function flush() {
	await tick();
	await Promise.resolve();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

beforeEach(() => {
	MockTerminal.instances = [];
	FakeChannel.instances = [];
	calls.length = 0;
	invoke.mockClear();
	openAnswer = async () => ({ id: 7, notice: null });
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


const REMOTE_KEYS = ['cols', 'detachOthers', 'host', 'onExit', 'onOutput', 'rows', 'session'];

describe('AC-98-9・契約14: リモートのタブは tmux_open に host を渡す', () => {
	it('host があれば tmux_open の引数に host(ほかは要件95 のまま)', async () => {
		const onStarted = vi.fn();
		render(TerminalView, { props: { tmux: { session: 'main', detachOthers: false, host: 'work' }, onStarted } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		const args = of('tmux_open')[0].args!;
		expect(Object.keys(args).sort()).toEqual(REMOTE_KEYS);
		expect(args).toMatchObject({ session: 'main', detachOthers: false, host: 'work' });
		expect(args.onOutput).toBeInstanceOf(FakeChannel);
		expect(args.onExit).toBeInstanceOf(FakeChannel);
		expect(of('terminal_spawn')).toHaveLength(0);
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(7));
	});

	it('Open and Detach Others → detachOthers: true と host', async () => {
		render(TerminalView, { props: { tmux: { session: 'my work', detachOthers: true, host: 'alice@nas:2222' } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		expect(of('tmux_open')[0].args).toMatchObject({ session: 'my work', detachOthers: true, host: 'alice@nas:2222' });
	});

	it('この Mac のタブ(host なし)の引数は今までどおり(host の鍵を作らない)', async () => {
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		expect(Object.keys(of('tmux_open')[0].args!).sort()).toEqual(['cols', 'detachOthers', 'onExit', 'onOutput', 'rows', 'session']);
	});

	it('つながらない(Err)→ 要件95 と同じ口で 1 行書いて onTmuxFailed', async () => {
		openAnswer = async () => {
			throw 'Connection timed out.';
		};
		const onTmuxFailed = vi.fn();
		render(TerminalView, { props: { tmux: { session: 'main', detachOthers: false, host: 'work' }, onTmuxFailed } });
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		expect(String(onTmuxFailed.mock.calls[0][0])).toContain('Connection timed out.');
		expect(of('terminal_kill')).toHaveLength(0);
	});

	it('リモートのタブのホイールは止めずに xterm.js へ・tmux_scroll を送らない', async () => {
		render(TerminalView, { props: { tmux: { session: 'main', detachOthers: false, host: 'work' } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await flush();
		term().modes.mouseTrackingMode = 'none';
		const ev = wheel(-100);
		expect(ev.defaultPrevented).toBe(false);
		expect(ev.childSaw).toBe(true);
		await flush();
		expect(of('tmux_scroll')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// 周回3(code-review 2)— つながらない・読めないリモートのタブは、次に表に出たときに付け直す
// ---------------------------------------------------------------------------
//
// 契約(test-writer 決定 2026-12-10): host のあるタブで tmux_open が失敗したら、今までどおり 1 行書いて onTmuxFailed(reason)。
// タブを空に戻すかはページが決める(`tmuxFailureEmptiesTab`。空に戻さないとき、この TerminalView はそのまま残る)。そのタブが
// 一度裏に回って(front: false)また表に出たら(front: true)、tmux_open をもう一度呼ぶ。表のままでは呼び直さない(続けて叩かない)。
// この Mac のタブ(host なし)は今までどおり呼び直さない(ページが空に戻す)。

describe('code-review 2: 失敗したリモートのタブは、次に表に出たときに付け直す', () => {
	it('失敗 → 裏 → 表 で tmux_open をもう 1 回。成功すれば onStarted', async () => {
		let fail = true;
		openAnswer = async () => {
			if (fail) throw 'Connection timed out.';
			return { id: 8, notice: null };
		};
		const onTmuxFailed = vi.fn();
		const onStarted = vi.fn();
		const props = { tmux: { session: 'main', detachOthers: false, host: 'work' }, front: true, onTmuxFailed, onStarted };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		await flush();
		expect(of('tmux_open'), 'no retry while it stays in front').toHaveLength(1);

		fail = false;
		await rerender({ ...props, front: false });
		await flush();
		expect(of('tmux_open'), 'no retry while it is behind').toHaveLength(1);
		await rerender({ ...props, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(2));
		expect(of('tmux_open')[1].args).toMatchObject({ session: 'main', detachOthers: false, host: 'work' });
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(8));
	});

	it('この Mac のタブは呼び直さない(要件95 のまま)', async () => {
		openAnswer = async () => {
			throw 'tmux is not installed.';
		};
		const onTmuxFailed = vi.fn();
		const props = { tmux: { session: 'main', detachOthers: false }, front: true, onTmuxFailed };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		await rerender({ ...props, front: false });
		await flush();
		await rerender({ ...props, front: true });
		await flush();
		expect(of('tmux_open')).toHaveLength(1);
	});
});
