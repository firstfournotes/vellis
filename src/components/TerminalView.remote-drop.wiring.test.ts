/**
 * 要件120(リモートのターミナルにファイルを落とすと、そのホストへ送ってリモートのパスを貼る)の受け入れテスト — 部品 `TerminalView.svelte` の
 * 配線(component プロジェクト・JSDOM。AC-120-1・4・5・7・8 の部品の側。契約2・5・6・9・10)。純関数と送りの流れは
 * src/lib/terminal-remote-drop.acceptance.test.ts(名前と署名はそちらの先頭の「実装への契約」)。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回2。implementer はこれに従う)
 * ```ts
 * // src/components/TerminalView.svelte
 * interface Props { …今のまま…; sshHost?: SshHost | null }   // ③ 前面の ssh の行き先(ページの sshHostsOfTabs[tab.id]。変わったら追う)
 * ```
 * - 行き先= remoteDropHost({ kind: claudeAttach ? 'claude-attach' : tmux ? 'tmux' : 'terminal', rootUri, tmuxHost: tmux?.host, sshHost })
 *   を落としたときに見る(props の今の値)
 * - Finder のファイルの drop(今の `.terminal-host` の listener。isTrusted と 'Files' の確かめは今のまま):
 *   - 行き先が null → 今のまま(terminal_dropped_paths → 照合 → paste。Issue #908)
 *   - 行き先がある → terminal_dropped_paths を呼ばない。drop の中で droppedItems(event.dataTransfer) を取り、sendDroppedFiles(host, items,
 *     send, ui) に渡す。send = `invoke(DROP_SEND_COMMAND, body)`(body は Uint8Array の生の本文。$lib/ipc の invoke の 2 つ目の引数)
 * - insertDroppedPaths(paths)(一覧の行。ページは今のまま呼ぶ): treeDropPlan(rootUri, 行き先, paths) で
 *   paste → 今のまま貼る / send-local → sendLocalPaths(host, paths, (target, paths) => invoke(DROP_SEND_LOCAL_COMMAND, { host: target, paths }), ui)
 *   / notice → その 1 行
 * - ui.paste = pasteToTerminal(term, text) と term.focus()。ui.progress / ui.notice = ターミナルの右上の小さな表示
 *   `<div class="terminal-drop-status" role="status">…</div>`(`.terminal-view` の中。文字があるときだけ描く)。
 *   progress(null) で消す。notice の 1 行は DROP_NOTICE_MS で消える(次の表示が来たら置き換える)
 * - 置き方: `.terminal-view` は `position: relative`、`.terminal-drop-status` は `position: absolute` で `top`・`right` に。色はトークン(var(--…))だけ
 * - 確かめのダイアログは出さない(confirm / alert を呼ばない)
 *
 * ## 赤の源
 * `src/lib/terminal-remote-drop.ts` が無いので import が解けずにファイルごと赤。実装の前は、リモートのターミナルでも terminal_dropped_paths を
 * 呼んで手元のパスを貼るので、送り・表示のケースが赤。
 * 例外: 「手元のターミナルは今のまま」(AC-120-8)と「ssh の root の行を同じホストへ」の 2 つは今の振る舞いのままで成り立つ確かめ(壊さないことの見張り)。
 *
 * ## 判断の記録(test-writer 2026-12-20 周回2)
 * - 進みの表示の部品は新しい .svelte にしない(TerminalView の中の小さな要素)。AC-56-3 の部品の集合は変えない
 * - 知らせが消える時間は DROP_NOTICE_MS(src/lib/terminal-remote-drop.ts)で固定し、その少し前には出ていて、過ぎたら消えていることを見る
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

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

let droppedPathsAnswer: () => Promise<string[]> = async () => [];
let sendDropAnswer: (body: unknown) => Promise<Report> = async () => emptyReport();
let sendLocalAnswer: (args: unknown) => Promise<Report> = async () => emptyReport();
const invoke = vi.fn(async (cmd: string, args?: unknown) => {
	if (cmd === 'terminal_spawn' || cmd === 'tmux_open' || cmd === 'claude_attach_open') return { id: 7, notice: null };
	if (cmd === 'terminal_dropped_paths') return droppedPathsAnswer();
	if (cmd === 'terminal_send_drop') return sendDropAnswer(args);
	if (cmd === 'terminal_send_local_drop') return sendLocalAnswer(args);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: unknown) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { droppedPathsText } from '$lib/terminal';
import { DROP_NOTICE_MS, encodeDropRequest } from '$lib/terminal-remote-drop';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const require = createRequire(import.meta.url);
const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const LOCAL_ROOT = 'file:///Users/a/proj';
const DROPS = '/home/alice/.cache/vellis/drops/20261220-120000-ab12';

function calls(cmd: string): unknown[] {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

type Props = Record<string, unknown>;

async function mountTerminal(props: Props = {}) {
	const result = render(TerminalView, { props: props as never });
	const started = props.tmux ? 'tmux_open' : 'terminal_spawn';
	await vi.waitFor(() => expect(calls(started)).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.open).toHaveBeenCalledTimes(1));
	await new Promise((r) => setTimeout(r, 30));
	const host = term.element!;
	const screen = host.appendChild(document.createElement('div'));
	screen.className = 'xterm-screen';
	return { ...result, term, host, screen, component: result.component as unknown as { insertDroppedPaths: (p: readonly string[]) => void } };
}

type FileLike = { name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> };
type ItemLike = { kind: string; type: string; webkitGetAsEntry: () => { isDirectory: boolean; isFile: boolean } | null };
type Drag = { types: string[]; files: Array<File | FileLike>; items?: ItemLike[] };

const textFile = (name: string, text = 'x') => new File([text], name, { type: 'text/plain' });
const entry = (isDirectory: boolean): ItemLike => ({ kind: 'file', type: '', webkitGetAsEntry: () => ({ isDirectory, isFile: !isDirectory }) });

function attachDataTransfer(ev: Event, drag: Drag) {
	Object.defineProperty(ev, 'dataTransfer', {
		value: {
			types: drag.types,
			files: drag.files,
			items: drag.items ?? drag.files.map(() => entry(false)),
			getData: () => '',
			setData: () => {},
			clearData: () => {},
			dropEffect: 'none',
			effectAllowed: 'all'
		}
	});
}

/** 本物のドロップ(isTrusted = true)。TerminalView.drop.wiring.test.ts と同じ作り(jsdom の内部で事象を作る)。 */
function trustedDrop(target: Element, drag: Drag): Event {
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
	const wrapper = utils.wrapperForImpl(impl);
	attachDataTransfer(wrapper, drag);
	targetImpl._dispatch(impl);
	return wrapper;
}

function status(container: HTMLElement): string {
	return (container.querySelector('.terminal-view .terminal-drop-status')?.textContent ?? '').trim();
}

function deferred<T>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function bodyBytes(body: unknown): number[] {
	expect(body, 'terminal_send_drop の本文は Uint8Array(生の本文)').toBeInstanceOf(Uint8Array);
	return Array.from(body as Uint8Array);
}

beforeEach(() => {
	MockTerminal.instances = [];
	droppedPathsAnswer = async () => [];
	sendDropAnswer = async () => emptyReport();
	sendLocalAnswer = async () => emptyReport();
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
	vi.useRealTimers();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-120-1・4 — リモートのターミナル(3 種)に落とすと送って、リモートのパスを貼る
// ---------------------------------------------------------------------------

describe('AC-120-4 ① ssh の root の窓のターミナル: 送って、エスケープしたリモートのパスを貼る', () => {
	it('terminal_dropped_paths を呼ばず、DataTransfer.files の中身を terminal_send_drop に送り、書けたパスを貼ってフォーカスする', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		const pending = deferred<Report>();
		sendDropAnswer = () => pending.promise;
		const focusBefore = term.focus.mock.calls.length;
		trustedDrop(screen, { types: ['Files'], files: [textFile('screen shot 1.png', 'png'), textFile('メモ.txt', 'メモ')] });
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(1));
		expect(calls('terminal_dropped_paths'), 'リモートではドラッグのペーストボード(macOS だけ)を読まない').toHaveLength(0);
		expect(bodyBytes(calls('terminal_send_drop')[0])).toEqual(
			Array.from(encodeDropRequest('alice@devbox:2222', [
				{ name: 'screen shot 1.png', bytes: new TextEncoder().encode('png') },
				{ name: 'メモ.txt', bytes: new TextEncoder().encode('メモ') }
			]))
		);
		await vi.waitFor(() => expect(status(container)).toBe('Uploading 2 files to devbox…'));
		expect(term.paste).not.toHaveBeenCalled();
		const written = [`${DROPS}/screen shot 1.png`, `${DROPS}/メモ.txt`];
		pending.resolve({ ...emptyReport(), written });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(1));
		expect(term.paste).toHaveBeenCalledWith(droppedPathsText(written));
		expect(term.paste.mock.calls[0][0]).toBe(`${DROPS}/screen\\ shot\\ 1.png ${DROPS}/メモ.txt `);
		await vi.waitFor(() => expect(term.focus.mock.calls.length).toBeGreaterThan(focusBefore));
		await vi.waitFor(() => expect(status(container), '終わったら進みの表示は消える').toBe(''));
	});
});

describe('AC-120-1 ② リモートの tmux のタブ・③ 手で ssh したタブも送る', () => {
	it('② tmux.host がある → その host へ', async () => {
		const { screen } = await mountTerminal({ rootUri: LOCAL_ROOT, tmux: { session: 'work', detachOthers: false, host: 'bob@ci:22' }, front: true });
		trustedDrop(screen, { types: ['Files'], files: [textFile('a.png', 'a')] });
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(1));
		expect(bodyBytes(calls('terminal_send_drop')[0])).toEqual(Array.from(encodeDropRequest('bob@ci:22', [{ name: 'a.png', bytes: new TextEncoder().encode('a') }])));
		expect(calls('terminal_dropped_paths')).toHaveLength(0);
	});
	it('③ sshHost(前面の ssh の行き先)→ その別名へ。後から sshHost が来ても追う', async () => {
		const props = { rootUri: LOCAL_ROOT, sshHost: null };
		const { screen, rerender } = await mountTerminal(props);
		await rerender({ ...props, sshHost: { host: 'mybox', user: 'carol' } } as never);
		trustedDrop(screen, { types: ['Files'], files: [textFile('a.png', 'a')] });
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(1));
		expect(bodyBytes(calls('terminal_send_drop')[0])).toEqual(Array.from(encodeDropRequest('carol@mybox', [{ name: 'a.png', bytes: new TextEncoder().encode('a') }])));
		expect(calls('terminal_dropped_paths')).toHaveLength(0);
	});
});

describe('AC-120-8 ④ 手元のターミナルは今のまま(Issue #908)', () => {
	it('手元の root・sshHost 無し → terminal_dropped_paths で手元のパスを貼り、terminal_send_drop は呼ばない', async () => {
		const { term, screen } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: null });
		droppedPathsAnswer = async () => ['/Users/a/Downloads/plain.txt'];
		trustedDrop(screen, { types: ['Files'], files: [textFile('plain.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith('/Users/a/Downloads/plain.txt '));
		expect(calls('terminal_send_drop')).toHaveLength(0);
		expect(calls('terminal_send_local_drop')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// AC-120-5 — 知らせ(右上の 1 行・数秒で消える)と、書けたものだけ貼る
// ---------------------------------------------------------------------------

describe('AC-120-5 知らせ', () => {
	it('フォルダだけ → 送らず Folders cannot be sent.', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		trustedDrop(screen, { types: ['Files'], files: [new File([], 'photos')], items: [entry(true)] });
		await vi.waitFor(() => expect(status(container)).toBe('Folders cannot be sent.'));
		expect(calls('terminal_send_drop')).toHaveLength(0);
		expect(term.paste).not.toHaveBeenCalled();
	});
	it('フォルダ混じり → ファイルだけ送って貼り、Folders cannot be sent.', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		sendDropAnswer = async () => ({ ...emptyReport(), written: [`${DROPS}/a.png`] });
		trustedDrop(screen, { types: ['Files'], files: [new File([], 'photos'), textFile('a.png', 'a')], items: [entry(true), entry(false)] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		expect(bodyBytes(calls('terminal_send_drop')[0])).toEqual(Array.from(encodeDropRequest('alice@devbox:2222', [{ name: 'a.png', bytes: new TextEncoder().encode('a') }])));
		await vi.waitFor(() => expect(status(container)).toBe('Folders cannot be sent.'));
	});
	it('合計 100MB 超え → 読まず・送らず Files over 100 MB in total cannot be sent.', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		const read = vi.fn(async () => new ArrayBuffer(0));
		const big: FileLike = { name: 'big.mov', size: 100 * 1024 * 1024 + 1, arrayBuffer: read };
		trustedDrop(screen, { types: ['Files'], files: [big] });
		await vi.waitFor(() => expect(status(container)).toContain('Files over 100 MB in total cannot be sent.'));
		expect(read, '中身を読まない').not.toHaveBeenCalled();
		expect(calls('terminal_send_drop')).toHaveLength(0);
		expect(term.paste).not.toHaveBeenCalled();
	});
	it('一部の失敗 → 書けたものだけ貼り、書けなかったものを知らせる', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		sendDropAnswer = async () => ({ ...emptyReport(), written: [`${DROPS}/a.png`], failed: [{ name: 'b.png', reason: 'permission denied' }] });
		trustedDrop(screen, { types: ['Files'], files: [textFile('a.png', 'a'), textFile('b.png', 'b')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(1));
		expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `);
		await vi.waitFor(() => expect(status(container)).toBe('b.png could not be sent.'));
	});
	it('読めないもの → <名前> could not be read.、ほかは送る', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		sendDropAnswer = async () => ({ ...emptyReport(), written: [`${DROPS}/ok.txt`] });
		const locked: FileLike = { name: 'locked.bin', size: 3, arrayBuffer: async () => Promise.reject(new Error('NotReadableError')) };
		trustedDrop(screen, { types: ['Files'], files: [locked, textFile('ok.txt', 'o')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/ok.txt `));
		await vi.waitFor(() => expect(status(container)).toBe('locked.bin could not be read.'));
	});
	it('つながらない → 進みが 1 行の失敗に替わり、DROP_NOTICE_MS で消える。貼らない・ダイアログを出さない', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
		const confirm = vi.spyOn(window, 'confirm').mockImplementation(() => true);
		const { term, screen, container } = await mountTerminal({ rootUri: ROOT });
		const pending = deferred<Report>();
		sendDropAnswer = () => pending.promise;
		trustedDrop(screen, { types: ['Files'], files: [textFile('a.png', 'a')] });
		await vi.waitFor(() => expect(status(container)).toBe('Uploading 1 file to devbox…'));
		pending.reject('Could not connect to devbox: connection refused');
		await vi.waitFor(() => expect(status(container)).toBe('Could not send to devbox: Could not connect to devbox: connection refused'));
		expect(term.paste).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(DROP_NOTICE_MS - 500);
		expect(status(container), '数秒は出ている').toBe('Could not send to devbox: Could not connect to devbox: connection refused');
		await vi.advanceTimersByTimeAsync(1000);
		await vi.waitFor(() => expect(status(container), 'DROP_NOTICE_MS を過ぎたら消える').toBe(''));
		expect(alert).not.toHaveBeenCalled();
		expect(confirm).not.toHaveBeenCalled();
	});
	it('表示は .terminal-view の中の role="status"(右上の小さな表示)', async () => {
		const { screen, container } = await mountTerminal({ rootUri: ROOT });
		trustedDrop(screen, { types: ['Files'], files: [new File([], 'photos')], items: [entry(true)] });
		await vi.waitFor(() => expect(status(container)).not.toBe(''));
		const el = container.querySelector('.terminal-view .terminal-drop-status')!;
		expect(el.getAttribute('role')).toBe('status');
	});
});

describe('契約6 表示の置き方と色(ソース)', () => {
	const src = readFileSync(resolve(__dirname, 'TerminalView.svelte'), 'utf-8');
	const style = src.slice(src.indexOf('<style'), src.indexOf('</style>'));
	const rule = (selector: string) => {
		const m = style.match(new RegExp(`(^|\\n)\\s*${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`));
		return m ? m[2] : null;
	};
	it('.terminal-view は position: relative、.terminal-drop-status は position: absolute で top・right', () => {
		expect(rule('.terminal-view'), '.terminal-view の規則').toMatch(/position:\s*relative/);
		const status = rule('.terminal-drop-status');
		expect(status, '.terminal-drop-status の規則がある').not.toBeNull();
		expect(status!).toMatch(/position:\s*absolute/);
		expect(status!).toMatch(/(^|[\s;])top:/);
		expect(status!).toMatch(/(^|[\s;])right:/);
	});
	it('色はトークンだけ(16 進・rgb・hsl・色の名前を書かない)', () => {
		const status = rule('.terminal-drop-status') ?? '';
		expect(status).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
		expect(status).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
		const colorProperty = /(?:^|[\s;])(background(?:-color)?|color|border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?)\s*:\s*([^;]+)/g;
		for (const m of status.matchAll(colorProperty)) {
			const value = m[2].trim();
			expect(value, `${m[1]}: ${value}`).toMatch(/^(var\(--[a-z0-9-]+\)|none|transparent|0|\d+px\s+(?:solid|dashed)\s+var\(--[a-z0-9-]+\))$/);
		}
	});
});

// ---------------------------------------------------------------------------
// AC-120-7 — 一覧の行(insertDroppedPaths。ページは今のまま呼ぶ)
// ---------------------------------------------------------------------------

describe('AC-120-7 一覧の行をリモートのターミナルへ', () => {
	it('手元の root の行を ③ のターミナルへ → terminal_send_local_drop({ host, paths }) で送り、リモートのパスを貼る(手元のパスは貼らない)', async () => {
		const { term, component, container } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: { host: 'mybox', user: null } });
		const pending = deferred<Report>();
		sendLocalAnswer = () => pending.promise;
		component.insertDroppedPaths(['/Users/a/proj/a b.md']);
		await vi.waitFor(() => expect(calls('terminal_send_local_drop')).toHaveLength(1));
		expect(calls('terminal_send_local_drop')[0]).toEqual({ host: 'mybox', paths: ['/Users/a/proj/a b.md'] });
		await vi.waitFor(() => expect(status(container)).toBe('Uploading 1 file to mybox…'));
		expect(term.paste, '手元のパスは貼らない').not.toHaveBeenCalled();
		pending.resolve({ ...emptyReport(), written: ['/home/me/.cache/vellis/drops/x/a b.md'] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith('/home/me/.cache/vellis/drops/x/a\\ b.md '));
		expect(term.paste).toHaveBeenCalledTimes(1);
		await vi.waitFor(() => expect(status(container)).toBe(''));
	});
	it('手元の root の行を ② のターミナルへ → 送る', async () => {
		const { component } = await mountTerminal({ rootUri: LOCAL_ROOT, tmux: { session: 'w', detachOthers: false, host: 'build-1' }, front: true });
		component.insertDroppedPaths(['/Users/a/proj/x.png']);
		await vi.waitFor(() => expect(calls('terminal_send_local_drop')).toEqual([{ host: 'build-1', paths: ['/Users/a/proj/x.png'] }]));
	});
	it('ssh の root の行を同じホストのターミナルへ → 送らずにそのリモートのパスを貼る', async () => {
		const { term, component } = await mountTerminal({ rootUri: ROOT });
		component.insertDroppedPaths(['/home/alice/proj/メモ.md']);
		expect(term.paste).toHaveBeenCalledWith('/home/alice/proj/メモ.md ');
		expect(calls('terminal_send_local_drop')).toHaveLength(0);
		expect(calls('terminal_send_drop')).toHaveLength(0);
	});
	it('ssh の root の行を違うホストのターミナルへ → 貼らず・送らず Files from another host cannot be sent.', async () => {
		const { term, component, container } = await mountTerminal({ rootUri: ROOT, tmux: { session: 'w', detachOthers: false, host: 'build-1' }, front: true });
		component.insertDroppedPaths(['/home/alice/proj/x.md']);
		await vi.waitFor(() => expect(status(container)).toBe('Files from another host cannot be sent.'));
		expect(term.paste).not.toHaveBeenCalled();
		expect(calls('terminal_send_local_drop')).toHaveLength(0);
	});
	it('手元のターミナルへ → 今のまま貼る(要件92 (ak))', async () => {
		const { term, component } = await mountTerminal({ rootUri: LOCAL_ROOT });
		component.insertDroppedPaths(['/Users/a/proj/x.md']);
		expect(term.paste).toHaveBeenCalledWith('/Users/a/proj/x.md ');
		expect(calls('terminal_send_local_drop')).toHaveLength(0);
	});
});

// ---------------------------------------------------------------------------
// /code-review(2026-12-20・63f0ccfd)の指摘を受けた追加(test-writer 周回3)
//
// 実装への契約:
// - 右上の表示は「送っている最中の数」で持つ。同じターミナルに続けて落とし、先の送りがまだ終わっていないうちに後の送りが終わっても
//   (どちらの順でも)、`Uploading …` は残る。最後の送りが終わったときだけ消える。後の送りの知らせ(1 行)は出してよいが、
//   DROP_NOTICE_MS で消えたあと、送りがまだ残っていれば `Uploading …` に戻る
// - 契約1 ③: Rust が `Cannot tell which host to send to.` で断ったら、その 1 行をそのまま出し、何も貼らない
// 赤の源: 今は進みの表示も知らせも 1 つの欄とタイマーを共有し、後の完了の progress(null) が先の `Uploading …` を消す。
//   ③ の知らせは今は `Could not send to mybox: Cannot tell which host to send to.` になる
// ---------------------------------------------------------------------------

describe('契約6 続けて落としたとき: 送っている最中の数で進みの表示を持つ', () => {
	async function twoDrops() {
		const mounted = await mountTerminal({ rootUri: ROOT });
		const first = deferred<Report>();
		const second = deferred<Report>();
		const answers = [first, second];
		sendDropAnswer = () => answers.shift()!.promise;
		trustedDrop(mounted.screen, { types: ['Files'], files: [textFile('a.png', 'a')] });
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(1));
		await vi.waitFor(() => expect(status(mounted.container)).toBe('Uploading 1 file to devbox…'));
		trustedDrop(mounted.screen, { types: ['Files'], files: [textFile('b.png', 'b')] });
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(2));
		return { ...mounted, first, second };
	}

	it('後に落とした方が先に終わっても、先の送りの Uploading は消えない。両方終わったら消える', async () => {
		const { term, container, first, second } = await twoDrops();
		second.resolve({ ...emptyReport(), written: [`${DROPS}/b.png`] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/b.png `));
		await new Promise((r) => setTimeout(r, 30));
		expect(status(container), '先の送りはまだ終わっていない').toBe('Uploading 1 file to devbox…');
		first.resolve({ ...emptyReport(), written: [`${DROPS}/a.png`] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		await vi.waitFor(() => expect(status(container), '両方終わったら消える').toBe(''));
	});

	it('先に落とした方が先に終わっても、後の送りの Uploading は消えない', async () => {
		const { term, container, first, second } = await twoDrops();
		first.resolve({ ...emptyReport(), written: [`${DROPS}/a.png`] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		await new Promise((r) => setTimeout(r, 30));
		expect(status(container), '後の送りはまだ終わっていない').toBe('Uploading 1 file to devbox…');
		second.resolve({ ...emptyReport(), written: [`${DROPS}/b.png`] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/b.png `));
		await vi.waitFor(() => expect(status(container)).toBe(''));
	});

	it('一方の失敗の知らせが DROP_NOTICE_MS で消えたあと、もう一方がまだ送っていれば Uploading に戻る', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		const { term, container, first, second } = await twoDrops();
		second.reject('Could not connect to devbox: connection refused');
		await vi.waitFor(() => expect(status(container)).toBe('Could not send to devbox: Could not connect to devbox: connection refused'));
		await vi.advanceTimersByTimeAsync(DROP_NOTICE_MS + 500);
		await vi.waitFor(() => expect(status(container), '先の送りが残っている').toBe('Uploading 1 file to devbox…'));
		first.resolve({ ...emptyReport(), written: [`${DROPS}/a.png`] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${DROPS}/a.png `));
		await vi.waitFor(() => expect(status(container)).toBe(''));
	});
});

describe('契約1 ③ 前面の ssh の行き先が分からない(接続先を変えるオプション付き)', () => {
	it('Rust が Cannot tell which host to send to. で断ったら、その 1 行だけを出し、何も貼らない', async () => {
		const { term, screen, container } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: { host: 'mybox', user: null } });
		sendDropAnswer = () => Promise.reject('Cannot tell which host to send to.');
		trustedDrop(screen, { types: ['Files'], files: [textFile('a.png', 'a')] });
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(1));
		await vi.waitFor(() => expect(status(container)).toBe('Cannot tell which host to send to.'));
		expect(term.paste).not.toHaveBeenCalled();
		expect(calls('terminal_dropped_paths'), '手元のパスも貼らない').toHaveLength(0);
	});
});
