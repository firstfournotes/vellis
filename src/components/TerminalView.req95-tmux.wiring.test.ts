/**
 * 要件95(tmux のパネル)段階1 の受け入れテスト — 部品 `TerminalView.svelte` の tmux の口(docs/requirements/req-95.md 契約6 の 3・6・
 * 契約7 の 4・契約8 の 1〜3 / AC-95-8・9・10・14 の部品の側。component プロジェクト・JSDOM)
 *
 * JSDOM には canvas と WebGL が無いので `@xterm/*` は `vi.mock` で差し替える(TerminalView.wiring.test.ts と同じ)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-05・docs/requirements/req-95-interfaces.md「TerminalView.svelte」)
 * ```ts
 * tmux?: { session: string; detachOthers: boolean };
 *   // あれば terminal_spawn の代わりに invoke('tmux_open', { session, detachOthers, cols, rows, onOutput, onExit }) → { id, notice } → onStarted(id)
 * front?: boolean;   // 既定 true。tmux のとき、初めて front が true になるまで tmux_open を呼ばない(契約8 の 1)
 * onTmuxFailed?: (message: string) => void;   // tmux_open が Err → その文言を 1 行書き・親に知らせる(terminal_kill は呼ばない)
 * // ホイール(契約6 の 6): tmux のときだけ .terminal-host に capture の wheel。term.modes.mouseTrackingMode === 'none' なら
 * //   preventDefault・stopPropagation して invoke('tmux_scroll', { id, direction, lines })。報告があれば触らない。普通のターミナルは触らない
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-05)
 * - 「矢印キーを送らない」は JSDOM では xterm.js の実物が動かないので、ホイールが xterm.js の要素(ホストの子)に**届かない**ことで
 *   固定する: ホストの capture で stopPropagation すれば、子に付けた受け手は呼ばれない
 * - 行の高さは部品が xterm.js から取る(モックには無い)。行数は 1 以上・上限以下であることだけを見る(換算は $lib/tmux-panel 側の純関数で固定)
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
import { TMUX_WHEEL_MAX_LINES, tmuxSessionGoneMessage } from '$lib/tmux-panel';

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

// ---------------------------------------------------------------------------
// AC-95-8・AC-95-10 attach の口
// ---------------------------------------------------------------------------

describe('AC-95-8: tmux prop があれば tmux_open で attach する(terminal_spawn は呼ばない)', () => {
	it('invoke("tmux_open", { session, detachOthers, cols, rows, onOutput, onExit }) → onStarted(id)', async () => {
		const onStarted = vi.fn();
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false }, onStarted } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		const args = of('tmux_open')[0].args!;
		expect(Object.keys(args).sort()).toEqual(['cols', 'detachOthers', 'onExit', 'onOutput', 'rows', 'session']);
		expect(args.session).toBe('vellis');
		expect(args.detachOthers).toBe(false);
		expect(typeof args.cols).toBe('number');
		expect(typeof args.rows).toBe('number');
		expect(args.onOutput).toBeInstanceOf(FakeChannel);
		expect(args.onExit).toBeInstanceOf(FakeChannel);
		expect(of('terminal_spawn')).toHaveLength(0);
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(7));
	});

	it('Open and Detach Others → detachOthers: true', async () => {
		render(TerminalView, { props: { tmux: { session: 'coo:2', detachOthers: true } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		expect(of('tmux_open')[0].args).toMatchObject({ session: 'coo:2', detachOthers: true });
	});

	it('tmux prop が無ければ今までどおり terminal_spawn(tmux_open は呼ばない)', async () => {
		render(TerminalView, {});
		await waitFor(() => expect(of('terminal_spawn')).toHaveLength(1));
		expect(of('tmux_open')).toHaveLength(0);
	});

	it('出力は書き・キー入力は terminal_write・終了コード 0 で onClose(切り離し=契約7 の 4)', async () => {
		const onClose = vi.fn();
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false }, onClose } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		const { onOutput, onExit } = of('tmux_open')[0].args as { onOutput: FakeChannel<Uint8Array>; onExit: FakeChannel<number> };
		await flush();
		onOutput.onmessage(new TextEncoder().encode('[detached (from session vellis)]'));
		expect(term().write).toHaveBeenCalled();
		term().dataListeners.forEach((l) => l('ls\r'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('terminal_write', { id: 7, data: Array.from(new TextEncoder().encode('ls\r')) }));
		onExit.onmessage(0);
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});

describe('AC-95-10: 復元の付け直しは表になったとき(front)', () => {
	it('front=false の間は tmux_open を呼ばず、front=true になったら 1 回呼ぶ', async () => {
		const { rerender } = render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false }, front: false } });
		await flush();
		await flush();
		expect(of('tmux_open')).toHaveLength(0);
		expect(of('terminal_spawn')).toHaveLength(0);
		await rerender({ tmux: { session: 'vellis', detachOthers: false }, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await rerender({ tmux: { session: 'vellis', detachOthers: false }, front: false });
		await rerender({ tmux: { session: 'vellis', detachOthers: false }, front: true });
		await flush();
		expect(of('tmux_open')).toHaveLength(1);
	});

	it('front を省けば今までどおりすぐ開く', async () => {
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
	});

	it('セッションが無い(Err)→ その文言を 1 行書いて onTmuxFailed(message)。terminal_kill は呼ばない', async () => {
		const gone = tmuxSessionGoneMessage('vellis');
		openAnswer = async () => {
			throw gone;
		};
		const onTmuxFailed = vi.fn();
		const onClose = vi.fn();
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false }, onTmuxFailed, onClose } });
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledWith(gone));
		expect(gone).toBe('tmux session vellis no longer exists.');
		const written = term().write.mock.calls.map((c) => String(c[0])).join('');
		expect(written).toContain(gone);
		expect(of('terminal_kill')).toHaveLength(0);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('tmux が無い(Err "tmux is not installed.")も同じ口で親に知らせる', async () => {
		openAnswer = async () => {
			throw new Error('tmux is not installed.');
		};
		const onTmuxFailed = vi.fn();
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false }, onTmuxFailed } });
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledWith('tmux is not installed.'));
	});
});

// ---------------------------------------------------------------------------
// AC-95-14 ホイール
// ---------------------------------------------------------------------------

describe('AC-95-14: tmux のタブのホイール(契約6 の 6)', () => {
	async function mountedTmux() {
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await flush();
		expect(screenEl()).toBeTruthy();
	}

	it('マウスの報告が無い: 上向きは xterm.js に届かず tmux_scroll(up)', async () => {
		await mountedTmux();
		term().modes.mouseTrackingMode = 'none';
		const ev = wheel(-100);
		expect(ev.defaultPrevented).toBe(true);
		expect(ev.childSaw).toBe(false);
		await waitFor(() => expect(of('tmux_scroll')).toHaveLength(1));
		const args = of('tmux_scroll')[0].args!;
		expect(Object.keys(args).sort()).toEqual(['direction', 'id', 'lines']);
		expect(args.id).toBe(7);
		expect(args.direction).toBe('up');
		expect(args.lines).toBeGreaterThanOrEqual(1);
		expect(args.lines).toBeLessThanOrEqual(TMUX_WHEEL_MAX_LINES);
		expect(Number.isInteger(args.lines)).toBe(true);
		expect(of('terminal_write')).toHaveLength(0);
	});

	it('下向きは tmux_scroll(down)(copy-mode の中かどうかは Rust が見る)', async () => {
		await mountedTmux();
		const ev = wheel(ROW_HEIGHT * 3);
		expect(ev.defaultPrevented).toBe(true);
		await waitFor(() => expect(of('tmux_scroll')).toHaveLength(1));
		expect(of('tmux_scroll')[0].args).toMatchObject({ id: 7, direction: 'down' });
		expect(of('tmux_scroll')[0].args!.lines).toBeGreaterThanOrEqual(1);
	});

	it('行の単位(deltaMode 1)でも動く。大きな値は上限で丸める', async () => {
		await mountedTmux();
		wheel(-3, 1);
		await waitFor(() => expect(of('tmux_scroll')).toHaveLength(1));
		expect(of('tmux_scroll')[0].args!.lines).toBe(3);
		wheel(-100000, 0);
		await waitFor(() => expect(of('tmux_scroll')).toHaveLength(2));
		expect(of('tmux_scroll')[1].args!.lines).toBe(TMUX_WHEEL_MAX_LINES);
	});

	it('マウスの報告がある(mouse 入の tmux): 触らずに xterm.js へ', async () => {
		await mountedTmux();
		for (const mode of ['any', 'vt200', 'x10', 'drag'] as const) {
			term().modes.mouseTrackingMode = mode;
			const ev = wheel(-100);
			expect(ev.defaultPrevented, mode).toBe(false);
			expect(ev.childSaw, mode).toBe(true);
		}
		await flush();
		expect(of('tmux_scroll')).toHaveLength(0);
	});

	it('deltaY が 0 なら送らない', async () => {
		await mountedTmux();
		wheel(0);
		await flush();
		expect(of('tmux_scroll')).toHaveLength(0);
	});

	it('普通のターミナル(tmux prop なし)のホイールは変わらない: 止めず・tmux_scroll を送らない', async () => {
		render(TerminalView, {});
		await waitFor(() => expect(of('terminal_spawn')).toHaveLength(1));
		await flush();
		term().modes.mouseTrackingMode = 'none';
		const ev = wheel(-100);
		expect(ev.defaultPrevented).toBe(false);
		expect(ev.childSaw).toBe(true);
		await flush();
		expect(of('tmux_scroll')).toHaveLength(0);
	});

	it('attach の前(セッション ID が無い)はホイールを送らない', async () => {
		let resolveOpen: (v: Started) => void = () => void 0;
		openAnswer = () => new Promise<Started>((r) => (resolveOpen = r));
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await flush();
		wheel(-100);
		await flush();
		expect(of('tmux_scroll')).toHaveLength(0);
		resolveOpen({ id: 7, notice: null });
		await flush();
		wheel(-100);
		await waitFor(() => expect(of('tmux_scroll')).toHaveLength(1));
	});
});
