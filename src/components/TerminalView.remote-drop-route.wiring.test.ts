/**
 * 要件120 の受け入れテスト — 契約1 ③ の続き(2026-12-20 周回5)。部品 `TerminalView.svelte` の配線(component プロジェクト・JSDOM)。
 * 純関数は src/lib/terminal-remote-drop.route.acceptance.test.ts、Rust の決まりは src-tauri/tests/acceptance_req120_review3.rs。
 *
 * 依頼の場面: 手元の窓のふつうのターミナルのタブ(tmux のタブでない・root は手元)で、前面が `ssh -p 2222 dev`(要件107 の行き先は
 * `{ host: 'dev', user: null }`)、かつ `dev` が登録のホストでもある → 送らず `Cannot tell which host to send to.` を知らせ、何も貼らない
 * (登録にあるからと dev の既定のポートへ送らない)。ページは「分からない ssh」を知らないので、行き先を取ったタブの種類を Rust に渡し、
 * Rust が送る前に断る(何も読まず・つながない)。このテストの Rust の代わり(invoke のモック)は、Rust の決まりのとおり
 * 「印が tmux / root でなければ dev を断る」。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回5。implementer はこれに従う)
 * - Finder のファイル: send = `invoke(DROP_SEND_COMMAND, body, dropRouteOptions(route))`(route = remoteDropRoute(落とした時の props))
 * - 一覧の行(send-local): `invoke(DROP_SEND_LOCAL_COMMAND, { host: target, paths }, dropRouteOptions(route))`
 * - 本文(encodeDropRequest(target, files))・`{ host, paths }` は今のまま
 *
 * ## 赤の源
 * 今の TerminalView は invoke に 3 つ目の引数を渡さない(ヘッダーが無い)。このモックの Rust はヘッダーの無い dev を断るので、
 * ② の tmux のタブ(dev)のケースと、ヘッダーを見るケースが赤。依頼の場面(③ を断る)は今も断られる(見張り)。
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
/**
 * The window's foreground ssh whose options change where it connects: the plain tab's `ssh -p 2222 dev`, and an ssh with options to
 * `rootbox`, the window's ssh root that is not registered (要件111 契約19).
 */
const UNCLEAR_TARGETS = ['dev', 'rootbox'];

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
// 依頼の場面
// ---------------------------------------------------------------------------

describe('契約1 ③ 手元の窓のふつうのタブで前面が `ssh -p 2222 dev`、dev は登録のホストでもある', () => {
	it('Finder のファイル: 印 ssh で送りを頼み、Rust が断る → `Cannot tell which host to send to.` だけを出し、何も貼らない', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: { host: 'dev', user: null } });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		const sent = callsOf('terminal_send_drop')[0]!;
		expect(Array.from(sent.args as Uint8Array), 'the body is as before').toEqual(Array.from(encodeDropRequest('dev', [{ name: 'a.png', bytes: new TextEncoder().encode('a') }])));
		expect(sent.options, 'the page names the tab as ③ (not ② although dev is registered)').toEqual({ headers: { [ROUTE_HEADER]: 'ssh' } });
		await vi.waitFor(() => expect(status(container)).toBe(UNCLEAR));
		expect(term.paste, 'nothing is pasted (no path of dev’s default port, no local path)').not.toHaveBeenCalled();
		expect(callsOf('terminal_dropped_paths'), 'the local paths are not read either').toHaveLength(0);
	});

	it('一覧の行(手元の root): 印 ssh で terminal_send_local_drop を頼み、Rust が断る → 同じ 1 行、何も貼らない', async () => {
		const { term, component, container } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: { host: 'dev', user: null } });
		component.insertDroppedPaths(['/Users/a/proj/a.png']);
		await vi.waitFor(() => expect(callsOf('terminal_send_local_drop')).toHaveLength(1));
		const sent = callsOf('terminal_send_local_drop')[0]!;
		expect(sent.args, 'the arguments are as before').toEqual({ host: 'dev', paths: ['/Users/a/proj/a.png'] });
		expect(sent.options).toEqual({ headers: { [ROUTE_HEADER]: 'ssh' } });
		await vi.waitFor(() => expect(status(container)).toBe(UNCLEAR));
		expect(term.paste).not.toHaveBeenCalled();
	});
});

describe('契約1 ②・① は今のまま送る(同じ窓に `ssh -p 2222 dev` のタブがあっても)', () => {
	it('② tmux のタブ(host=dev・登録のホスト): 印 tmux で送り、書けたパスを貼る', async () => {
		const { term, screen } = await mountTerminal({ rootUri: LOCAL_ROOT, tmux: { session: 'w', detachOthers: false, host: 'dev' }, front: true });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_drop')[0]!.options).toEqual({ headers: { [ROUTE_HEADER]: 'tmux' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
	});

	it('② tmux のタブへ一覧の行: 印 tmux で送り、貼る', async () => {
		const { term, component } = await mountTerminal({ rootUri: LOCAL_ROOT, tmux: { session: 'w', detachOthers: false, host: 'dev' }, front: true });
		component.insertDroppedPaths(['/Users/a/proj/a.png']);
		await vi.waitFor(() => expect(callsOf('terminal_send_local_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_local_drop')[0]).toEqual({ args: { host: 'dev', paths: ['/Users/a/proj/a.png'] }, options: { headers: { [ROUTE_HEADER]: 'tmux' } } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
	});

	it('① ssh の root の窓のふつうのタブ(root=ssh://dev/…): 印 root で送り、貼る', async () => {
		rootTargetNow = 'dev';
		const { term, screen } = await mountTerminal({ rootUri: 'ssh://dev/home/a/proj', sshHost: { host: 'dev', user: null } });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_drop')[0]!.options).toEqual({ headers: { [ROUTE_HEADER]: 'root' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
	});

	it('③ 行き先の分かる前面の ssh(mybox): 印 ssh で送り、貼る', async () => {
		const { term, screen } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: { host: 'mybox', user: 'carol' } });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_drop')[0]!.options).toEqual({ headers: { [ROUTE_HEADER]: 'ssh' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
	});

	it('印は落とした時の props で決まる: tmux でないタブの sshHost が後から dev になっても ssh(tmux にならない)', async () => {
		const props = { rootUri: LOCAL_ROOT, sshHost: null };
		const { screen, rerender, container } = await mountTerminal(props);
		await rerender({ ...props, sshHost: { host: 'dev', user: null } } as never);
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_drop')[0]!.options).toEqual({ headers: { [ROUTE_HEADER]: 'ssh' } });
		await vi.waitFor(() => expect(status(container)).toBe(UNCLEAR));
	});
});

// 要件111 ステージ2 の後戻り(2026-12-23 に足した)。契約19 で ssh の root の窓のターミナルは host=root のホストの tmux のタブになった。
// 純関数は src/lib/terminal-remote-drop.req111s2.acceptance.test.ts。赤の源= remoteDropRoute が host のある tmux のタブをいつも tmux にする。
describe('要件111 契約19: ssh の root(未登録の rootbox)の窓の tmux のタブ。窓に rootbox へのオプション付きの ssh がある', () => {
	const tmuxOn = (host: string) => ({ rootUri: 'ssh://rootbox/home/a/proj', tmux: { session: 'w', detachOthers: false, host }, front: true });

	it('root と同じホストのタブ: 印 root で送り(Rust は断らない)、書けたパスを貼る', async () => {
		rootTargetNow = 'rootbox';
		const { term, screen, container } = await mountTerminal(tmuxOn('rootbox'));
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		const sent = callsOf('terminal_send_drop')[0]!;
		expect(headerHost(sent.args)).toBe('rootbox');
		expect(sent.options).toEqual({ headers: { [ROUTE_HEADER]: 'root' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		expect(status(container)).not.toBe(UNCLEAR);
	});

	it('別のマシンのタブ(登録の dev): 印 tmux のまま送り、貼る', async () => {
		rootTargetNow = 'rootbox';
		const { term, screen } = await mountTerminal(tmuxOn('dev'));
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(callsOf('terminal_send_drop')).toHaveLength(1));
		expect(callsOf('terminal_send_drop')[0]!.options).toEqual({ headers: { [ROUTE_HEADER]: 'tmux' } });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
	});
});

describe('手元のターミナルは今のまま(印を付けて送らない)', () => {
	it('手元の root・sshHost 無し → terminal_dropped_paths で手元のパスを貼り、送りの command は呼ばない', async () => {
		const { term, screen } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: null });
		trustedDrop(screen, [png()]);
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith('/Users/a/Downloads/a.png '));
		expect(callsOf('terminal_send_drop')).toHaveLength(0);
		expect(callsOf('terminal_send_local_drop')).toHaveLength(0);
	});
});
