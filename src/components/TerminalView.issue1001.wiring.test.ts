/**
 * Issue #1001(要件98 の試用での確認項目 7)の受け入れテスト — 部品 `TerminalView.svelte` のリモートの tmux のタブの付け直し
 * (component プロジェクト・JSDOM。xterm.js などの差し替えは `TerminalView.req98-remote.wiring.test.ts` の写し)。
 *
 * 試用での確認項目 7「オフラインで起動し直したとき、リモートの tmux のタブが空にならず 1 行が出て、つながったあとにほかのタブへ移って
 * 戻ると付け直されるか」。req-98.md の「直さないと決めた指摘」: **裏にいる間に付け直し(tmux_open)の失敗が返ると、次に表にしても
 * 付け直さない**。つながらないとき ssh の答えは遅れて(最長 15 秒)返るので、待つ間にほかのタブへ移ると、この形になる。
 *
 * ## implementer への契約(test-writer 2026-12-13。オーケストレーターの推奨の直し方)
 * - host のあるタブ(リモート)で `tmux_open` が失敗したら、今までどおり 1 行書いて `onTmuxFailed(reason)`。そのあと
 *   **失敗がいつ返っても**(表にいる間でも、裏に回った後でも)、次にタブが表になったとき `tmux_open` を **1 回** 呼び直す
 *   (`retryWhenFront` を反応する状態にする、など)
 * - 表のままでは呼び直さない(続けて叩かない)。裏に回ったまま(front: false)のうちも呼ばない
 * - この Mac のタブ(host なし)は今までどおり呼び直さない(ページが空のタブに戻す)
 *
 * **実装の前に赤になる理由**: 「失敗が裏にいる間に返る → 表にする」で `tmux_open` が 2 回目を呼ばない(`retryWhenFront` がただの
 * `let` なので、裏にいる間に立っても `$effect` が走らず、`startRequested` が戻らない)。
 * ほかの件(表で失敗 → 裏 → 表で 1 回・表のままでは繰り返さない・この Mac のタブ)は今すでに緑の見込み(守り)。
 *
 * 実機の確かめは `tests/e2e/specs/issue1001-gate.e2e.ts` の G3・G3b・G3c(使い捨ての sshd を止める・凍らせる)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 失敗の文は Rust の `remote_failure_message` の形(`Timed out after 15 s.`・`Could not connect. …`)を使う。空のタブに戻すかは
 *   ページ(`tmuxFailureEmptiesTab`)の仕事なので、この部品の試験は文の中身に頼らない
 * - 「1 回だけ」は、呼び直しの後に何度か待ち(flush)、数が増えないことで見る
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
/** What the terminal wrote (the failure's one line goes here). */
const written = () =>
	MockTerminal.instances
		.flatMap((t) => t.write.mock.calls.map((c) => c[0]))
		.filter((d): d is string => typeof d === 'string')
		.join('');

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

/** A `tmux_open` answer the test settles by hand (the slow failure of an unreachable machine). */
function deferredOpen() {
	let resolve!: (value: Started) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<Started>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const REMOTE = { session: 'main', detachOthers: false, host: 'vellis-e2e' };
const TIMED_OUT = 'Timed out after 15 s.';
const CANT_CONNECT = 'Could not connect. ssh: connect to host 127.0.0.1 port 2222: Connection refused';

async function settleMany(n = 5) {
	for (let i = 0; i < n; i++) await flush();
}

describe('試用での確認項目 7: 裏にいる間に失敗が返ったリモートのタブは、次に表になったとき付け直す', () => {
	it('表で tmux_open → 答えを待つ間に裏へ → 裏で失敗が返る → 表に戻すと tmux_open をもう 1 回(1 回だけ)', async () => {
		const first = deferredOpen();
		let answer: () => Promise<Started> = () => first.promise;
		openAnswer = () => answer();
		const onTmuxFailed = vi.fn();
		const onStarted = vi.fn();
		const props = { tmux: REMOTE, front: true, onTmuxFailed, onStarted };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));

		// The user moves to another tab while ssh is still trying.
		await rerender({ ...props, front: false });
		await flush();
		first.reject(TIMED_OUT);
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		await settleMany();
		expect(String(onTmuxFailed.mock.calls[0][0])).toContain(TIMED_OUT);
		expect(written(), 'the one line is written into the terminal').toContain(TIMED_OUT);
		expect(of('tmux_open'), 'no retry while it is behind').toHaveLength(1);

		// The machine is back; the user comes back to the tab.
		answer = async () => ({ id: 9, notice: null });
		await rerender({ ...props, front: true });
		await waitFor(() => expect(of('tmux_open'), 'the tab attaches again when it comes to the front').toHaveLength(2));
		expect(of('tmux_open')[1].args).toMatchObject({ session: 'main', detachOthers: false, host: 'vellis-e2e' });
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(9));
		await settleMany();
		expect(of('tmux_open'), 'once, not again and again').toHaveLength(2);
	});

	it('裏で失敗 → 表にして付け直しもまた失敗(表のまま)→ 表のままでは呼ばない → 裏 → 表でもう 1 回', async () => {
		const first = deferredOpen();
		let answer: () => Promise<Started> = () => first.promise;
		openAnswer = () => answer();
		const onTmuxFailed = vi.fn();
		const props = { tmux: REMOTE, front: true, onTmuxFailed };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await rerender({ ...props, front: false });
		await flush();
		first.reject(TIMED_OUT);
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		await settleMany();

		answer = async () => {
			throw CANT_CONNECT;
		};
		await rerender({ ...props, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(2));
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(2));
		await settleMany();
		expect(of('tmux_open'), 'no retry while it stays in front').toHaveLength(2);

		answer = async () => ({ id: 10, notice: null });
		await rerender({ ...props, front: false });
		await settleMany();
		expect(of('tmux_open')).toHaveLength(2);
		await rerender({ ...props, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(3));
	});

	it('裏に回ったまま失敗が返り、そのまま裏にいる間は呼ばない', async () => {
		const first = deferredOpen();
		openAnswer = () => first.promise;
		const onTmuxFailed = vi.fn();
		const props = { tmux: REMOTE, front: true, onTmuxFailed };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await rerender({ ...props, front: false });
		first.reject(CANT_CONNECT);
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		await settleMany(8);
		expect(of('tmux_open')).toHaveLength(1);
	});
});

describe('試用での確認項目 7(守り): 表にいる間の失敗は今までどおり', () => {
	it('表で失敗(つながらない)→ 表のままでは呼ばない → 裏 → 表で 1 回', async () => {
		let fail = true;
		openAnswer = async () => {
			if (fail) throw CANT_CONNECT;
			return { id: 8, notice: null };
		};
		const onTmuxFailed = vi.fn();
		const onStarted = vi.fn();
		const props = { tmux: REMOTE, front: true, onTmuxFailed, onStarted };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		expect(written()).toContain(CANT_CONNECT);
		await settleMany();
		expect(of('tmux_open'), 'no retry while it stays in front').toHaveLength(1);
		fail = false;
		await rerender({ ...props, front: false });
		await settleMany();
		expect(of('tmux_open')).toHaveLength(1);
		await rerender({ ...props, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(2));
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(8));
		await settleMany();
		expect(of('tmux_open')).toHaveLength(2);
	});

	it('この Mac のタブ(host なし)は、裏で失敗が返っても呼び直さない(要件95 のまま)', async () => {
		const first = deferredOpen();
		openAnswer = () => first.promise;
		const onTmuxFailed = vi.fn();
		const props = { tmux: { session: 'main', detachOthers: false }, front: true, onTmuxFailed };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await rerender({ ...props, front: false });
		first.reject('tmux is not installed.');
		await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
		await settleMany();
		await rerender({ ...props, front: true });
		await settleMany();
		expect(of('tmux_open')).toHaveLength(1);
	});

	it('付け直しが成功したタブは、その後に裏・表を繰り返しても呼び直さない', async () => {
		const first = deferredOpen();
		let answer: () => Promise<Started> = () => first.promise;
		openAnswer = () => answer();
		const props = { tmux: REMOTE, front: true, onTmuxFailed: vi.fn() };
		const { rerender } = render(TerminalView, { props });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await rerender({ ...props, front: false });
		first.reject(TIMED_OUT);
		await settleMany();
		answer = async () => ({ id: 11, notice: null });
		await rerender({ ...props, front: true });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(2));
		await settleMany();
		for (const front of [false, true, false, true]) {
			await rerender({ ...props, front });
			await settleMany(2);
		}
		expect(of('tmux_open')).toHaveLength(2);
	});
});
