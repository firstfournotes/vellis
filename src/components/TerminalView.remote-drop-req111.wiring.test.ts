/**
 * 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 1)の受け入れテスト — 部品 `TerminalView.svelte`(component プロジェクト・JSDOM)。
 * 正本= docs/requirements/req-120.md 契約1 の ③・5・9・10、docs/requirements/req-111.md 契約9・11(m)。
 * 純関数は src/lib/terminal-remote-drop.req111.acceptance.test.ts、Rust の確かめは src-tauri/tests/acceptance_req111e.rs。
 *
 * 場面: 手元の窓の New Session… → Terminal(host の無い tmux のタブ)→ `ssh mini` → Finder からファイルを落とす・ツリーの行を落とす。
 * mini へ送ってリモートのパスを貼る(この Mac の /Users/… のパスを貼らない)。
 * 部品の道具(xterm のモック・本物のドロップ・Rust の代わり)は TerminalView.remote-drop-route.wiring.test.ts と同じ。
 *
 * ## 赤の源
 * 今の remoteDropHost は host の無い tmux をいつも手元にするので、送りの command が呼ばれず、手元のパスが貼られる。
 * 「前面が ssh でない」「host を持つタブ」は最初から緑の見張り。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { createRequire } from 'node:module';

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

type Report = { written: string[]; failed: { name: string; reason: string }[]; folders: string[]; unreadable: string[] };
const emptyReport = (): Report => ({ written: [], failed: [], folders: [], unreadable: [] });
type Options = { headers?: Record<string, string> } | undefined;

const UNCLEAR = 'Cannot tell which host to send to.';
const DROPS = '/home/me/.cache/vellis/drops/20261220-120000-ab12';
const ROUTE_HEADER = 'vellis-drop-route';

/** The window's `agents.remoteHosts` in this test (the page does not read it; only the stand-in for Rust does). */
const REGISTERED = ['dev'];
/** The window's foreground ssh whose options change where it connects: a tmux tab's pane running `ssh -p 2222 dev`. */
const UNCLEAR_TARGETS = ['dev'];

/**
 * The stand-in for Rust's checked_host (acceptance_req120_review3.rs): an unclear target is refused unless the page named the tab as
 * ② (tmux) and the target is registered, or as ① (root) and the target is the window's ssh root.
 */
function rustAnswer(target: string, options: Options, rootTarget: string | null): Promise<Report> {
	const route = options?.headers?.[ROUTE_HEADER];
	const counted = (route === 'tmux' && REGISTERED.includes(target)) || (route === 'root' && rootTarget === target);
	if (UNCLEAR_TARGETS.includes(target) && !counted) return Promise.reject(UNCLEAR);
	return Promise.resolve({ ...emptyReport(), written: [`${DROPS}/a.png`] });
}

let rootTargetNow: string | null = null;
const invoke = vi.fn(async (cmd: string, args?: unknown, options?: Options) => {
	if (cmd === 'terminal_spawn' || cmd === 'tmux_open' || cmd === 'claude_attach_open') return { id: 7, notice: null };
	if (cmd === 'terminal_dropped_paths') return ['/Users/a/Downloads/a.png'];
	if (cmd === 'terminal_send_drop') return rustAnswer(headerHost(args), options, rootTargetNow);
	if (cmd === 'terminal_send_local_drop') return rustAnswer((args as { host: string }).host, options, rootTargetNow);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: unknown, options?: unknown) => invoke(cmd, args, options as Options) }));

import TerminalView from './TerminalView.svelte';
import { encodeDropRequest } from '$lib/terminal-remote-drop';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const require = createRequire(import.meta.url);
const LOCAL_ROOT = 'file:///Users/a/proj';

/** The `host` of a terminal_send_drop body (u32 big-endian header length, the JSON header). */
function headerHost(body: unknown): string {
	const bytes = body as Uint8Array;
	const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
	return (JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + len))) as { host: string }).host;
}

function callsOf(cmd: string): Array<{ args: unknown; options: Options }> {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args, options]) => ({ args, options }));
}

async function mountTerminal(props: Record<string, unknown>) {
	const result = render(TerminalView, { props: props as never });
	const started = props.tmux ? 'tmux_open' : 'terminal_spawn';
	await vi.waitFor(() => expect(callsOf(started)).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.open).toHaveBeenCalledTimes(1));
	await new Promise((r) => setTimeout(r, 30));
	const host = term.element!;
	const screen = host.appendChild(document.createElement('div'));
	screen.className = 'xterm-screen';
	return { ...result, term, screen, component: result.component as unknown as { insertDroppedPaths: (p: readonly string[]) => void } };
}

function attachDataTransfer(ev: Event, files: File[]) {
	Object.defineProperty(ev, 'dataTransfer', {
		value: {
			types: ['Files'],
			files,
			items: files.map(() => ({ kind: 'file', type: '', webkitGetAsEntry: () => ({ isDirectory: false, isFile: true }) })),
			getData: () => '',
			setData: () => {},
			clearData: () => {},
			dropEffect: 'none',
			effectAllowed: 'all'
		}
	});
}

/** 本物のドロップ(isTrusted = true)。TerminalView.drop.wiring.test.ts と同じ作り。 */
function trustedDrop(target: Element, files: File[]): void {
	let createAnEvent: (type: string, globalObject: unknown, iface: unknown, attrs: Record<string, unknown>) => unknown;
	let utils: { implForWrapper: (w: unknown) => { _globalObject: unknown; _dispatch: (impl: unknown) => boolean } | undefined; wrapperForImpl: (i: unknown) => Event };
	let MouseEventInterface: unknown;
	try {
		({ createAnEvent } = require('jsdom/lib/jsdom/living/helpers/events.js'));
		utils = require('jsdom/lib/generated/idl/utils.js');
		MouseEventInterface = require('jsdom/lib/generated/idl/MouseEvent.js');
	} catch (err) {
		throw new Error(`trustedDrop: jsdom の内部の経路が変わった(jsdom を更新したならヘルパを直す): ${String(err)}`);
	}
	const targetImpl = utils.implForWrapper(target);
	if (!targetImpl) throw new Error('trustedDrop: implForWrapper が undefined');
	const impl = createAnEvent('drop', targetImpl._globalObject, MouseEventInterface, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
	attachDataTransfer(utils.wrapperForImpl(impl), files);
	targetImpl._dispatch(impl);
}

function status(container: HTMLElement): string {
	return (container.querySelector('.terminal-view .terminal-drop-status')?.textContent ?? '').trim();
}

const png = () => new File(['a'], 'a.png', { type: 'image/png' });

beforeEach(() => {
	MockTerminal.instances = [];
	rootTargetNow = null;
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

// ---------------------------------------------------------------------------
// 手元の tmux のタブ
// ---------------------------------------------------------------------------

const TMUX_TAB = { rootUri: LOCAL_ROOT, tmux: { session: 'notes', detachOthers: false }, front: true };

describe('要件120 契約1 ③: 手元の tmux のタブで、選んでいるペインの前面が ssh', () => {
	it('Finder のファイル: 印 ssh でそのホストへ送り、書けたリモートのパスだけを貼る(手元のパスは読まない)', async () => {
		const { term, screen } = await mountTerminal({ ...TMUX_TAB, sshHost: { host: 'mini', user: 'carol' } });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		const sent = callsOf('terminal_send_drop')[0]!;
		expect(Array.from(sent.args as Uint8Array)).toEqual(Array.from(encodeDropRequest('carol@mini', [{ name: 'a.png', bytes: new TextEncoder().encode('a') }])));
		expect(sent.options).toEqual({ headers: { [ROUTE_HEADER]: 'ssh' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		expect(term.paste).toHaveBeenCalledTimes(1);
		expect(callsOf('terminal_dropped_paths')).toHaveLength(0);
	});

	it('一覧の行(手元の root): 印 ssh で terminal_send_local_drop に渡し、書けたパスだけを貼る', async () => {
		const { term, component } = await mountTerminal({ ...TMUX_TAB, sshHost: { host: 'mini', user: null } });
		component.insertDroppedPaths(['/Users/a/proj/a.png']);
		await vi.waitFor(() => expect(callsOf('terminal_send_local_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_local_drop')[0]).toEqual({ args: { host: 'mini', paths: ['/Users/a/proj/a.png'] }, options: { headers: { [ROUTE_HEADER]: 'ssh' } } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		expect(term.paste).toHaveBeenCalledTimes(1);
	});

	it('`ssh -p 2222 dev`(行き先が分からない・dev は登録済み): 印 ssh なので Rust が断る → その 1 行だけを出し、何も貼らない', async () => {
		const { term, screen, container } = await mountTerminal({ ...TMUX_TAB, sshHost: { host: 'dev', user: null } });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(status(container)).toBe(UNCLEAR));
		expect(callsOf('terminal_send_drop').map((c) => c.options)).toEqual([{ headers: { [ROUTE_HEADER]: 'ssh' } }]);
		expect(term.paste).not.toHaveBeenCalled();
		expect(callsOf('terminal_dropped_paths')).toHaveLength(0);
	});

	it('落とした時の前面で決まる: ssh を始めたら送り、終わったら手元のパスを貼る', async () => {
		const { term, screen, rerender } = await mountTerminal({ ...TMUX_TAB, sshHost: null });
		await rerender({ ...TMUX_TAB, sshHost: { host: 'mini', user: null } } as never);
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		await rerender({ ...TMUX_TAB, sshHost: null } as never);
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(term.paste).toHaveBeenLastCalledWith('/Users/a/Downloads/a.png '));
		expect(callsOf('terminal_send_drop')).toHaveLength(1);
	});
});

describe('変えないこと', () => {
	it('前面が ssh でない手元の tmux のタブ: Finder のファイルも一覧の行も手元のパスを貼り、送りの command を呼ばない', async () => {
		const { term, screen, component } = await mountTerminal({ ...TMUX_TAB, sshHost: null });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith('/Users/a/Downloads/a.png '));
		component.insertDroppedPaths(['/Users/a/proj/b.png']);
		expect(term.paste).toHaveBeenLastCalledWith('/Users/a/proj/b.png ');
		expect(callsOf('terminal_send_drop')).toHaveLength(0);
		expect(callsOf('terminal_send_local_drop')).toHaveLength(0);
	});

	it('host を持つ tmux のタブ(別のマシン)は、sshHost が来ても host へ・印 tmux', async () => {
		const { term, screen } = await mountTerminal({ rootUri: LOCAL_ROOT, tmux: { session: 'w', detachOthers: false, host: 'dev' }, front: true, sshHost: { host: 'mini', user: null } });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		const sent = callsOf('terminal_send_drop')[0]!;
		expect(headerHost(sent.args)).toBe('dev');
		expect(sent.options).toEqual({ headers: { [ROUTE_HEADER]: 'tmux' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
	});
});
