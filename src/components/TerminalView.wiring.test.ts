/**
 * 要件76(ターミナル)段階1a の受け入れテスト — 部品 `TerminalView.svelte` の配線(docs/requirements/req-76.md)。
 * (AC-76-20 部品の配線・AC-76-24 Command + K・AC-76-22 拡大縮小の配線・AC-76-19 のリンクの活性化・AC-76-25 の起動の失敗・
 *  契約9 の既定(Option はメタにしない・Option + ドラッグで選択・選択で自動コピーしない・Command 単独を xterm に渡さない)・
 *  契約10 の色とベルの口・契約12 の検索バー・絵文字の幅(addon-unicode11)。component プロジェクト・JSDOM)
 *
 * JSDOM には canvas と WebGL が無いので `@xterm/*` は `vi.mock` で差し替える(req-76.md「受け入れ基準」の実体の案どおり)。
 * Tauri の `Channel` も差し替え、`invoke('terminal_spawn', …)` に渡された Channel の `onmessage` をテストから呼ぶ。
 *
 * ## 確定契約(implementer はこれに従う。試作の `TerminalView.svelte` を土台に、試作だけの仕込みを外す)
 *
 * ```ts
 * // --- src/components/TerminalView.svelte($props)
 * zoom?: number;                        // 本文の倍率(%・100 = 1.0)。文字 = terminalFontSize(zoom)。変わったら fit し直す(契約11)
 * onClose?: () => void;                 // シェルが 0 で終わった(should_close_on_exit)→ 閉じるのは親(段階1 はタブを閉じる)
 * onBell?: () => void;                  // BEL(xterm の onBell)を受けた → 親が見出しに印を付ける(契約10。フォーカスの判定は親)
 * onStarted?: (sessionId: number) => void;   // terminal_spawn が返した id(段階1 の閉じる確認が terminal_busy に渡す)
 * // 根: <div class="terminal-view"> 中に <div class="terminal-host">(xterm の open 先)。検索バーは <div class="terminal-search" role="search"> に <input aria-label="Find in terminal">
 * // mount: loadXterm() → new Terminal({ fontFamily: TERMINAL_FONT_FAMILY, fontSize: terminalFontSize(zoom), scrollback: TERMINAL_SCROLLBACK,
 * //        cursorBlink: true, cursorStyle: 'block', macOptionIsMeta: false, macOptionClickForcesSelection: true, allowProposedApi: true, theme: terminalTheme(readVar) })
 * //        lineHeight と letterSpacing は xterm.js の既定のまま(書かない。書くなら 1 と 0)=契約10(2026-12-03 改定)。fontSize は 14 × 倍率
 * //        loadAddon(FitAddon・SearchAddon・Unicode11Addon → term.unicode.activeVersion = '11'・WebglAddon(失敗したら DOM 描画のまま))
 * //        attachCustomKeyEventHandler: isCommandKeyAlone → false / Command + K → term.clear()・false / Command + F → 検索バー・false / ほかの Command → true
 * //        registerLinkProvider(findTerminalLinks → activate は event.metaKey のときだけ openUrl(text))
 * //        invoke('terminal_spawn', { cols, rows, onOutput: Channel, onExit: Channel }) を 1 回 → { id, notice } → onStarted(id)・notice があれば 1 行書く
 * //        失敗 → term.write(`${TERMINAL_START_FAILURE_PREFIX}${reason}\r\n`)(alert にしない)
 * // onOutput.onmessage(ArrayBuffer | Uint8Array) → term.write(Uint8Array, () => invoke('terminal_ack', { id, bytes: n }))
 * // onExit.onmessage(code): 0 → onClose() / それ以外 → term.write(`\r\n${exitLine(code)}\r\n`)・term.options.disableStdin = true・onClose は呼ばない
 * // term.onData(s) → invoke('terminal_write', { id, data: Array.from(new TextEncoder().encode(s)) })   (onBinary も同じ口)
 * // term.onResize({cols, rows}) → invoke('terminal_resize', { id, cols, rows })
 * // term.onBell → onBell()
 * // unmount → invoke('terminal_kill', { id })・term.dispose()
 * // 選択で自動コピーしない: onSelectionChange でクリップボードに書かない
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 終了コード 0 で「閉じる側の関数」は prop `onClose`。部品は窓を destroy しない(試作は窓ごと閉じていた)。段階1 で Main Area のタブを
 *   閉じるのは親の持ち場(要件92 契約16 の中身の種類ごとの決めごと)
 * - ベルの印は「フォーカスが無いときだけ」が契約10 だが、見出しを持つのは親なので、部品は BEL のたびに `onBell` を呼び、フォーカスの判定と
 *   印の付け外しは段階1 の親に置く(部品からフォーカスを取る口を足さない)
 * - Karabiner の回帰(周回0): jsdom に xterm.js の実物は開けない(canvas が無い)ので、`attachCustomKeyEventHandler` に渡された関数の
 *   値で固定する: 変換中の keydown Meta(91・metaKey・isComposing)→ false(xterm に渡さない)、keyup Meta → true、keydown 'a' → true
 * - fit のモックは fontSize から桁を出す(1040 / fontSize)。倍率が変わると桁が変わり onResize → terminal_resize が呼ばれることを見る
 * - Command + V は xterm.js に任せる(WKWebView の paste イベント → xterm の paste → ブラケットペースト)ので、handler が true を返すことだけ見る
 *
 * ## 判断の記録(test-writer 2026-12-03)— 要件76 契約10 を改めた(2026-12-03 由谷指示「ターミナルのフォントを iTerm に合わせて」)
 * - 基準の文字の大きさ 13px → 14px に合わせ、fontSize の期待値を 14(倍率 150 で 21)に直した。fit のモックの既定値も 14 に
 * - 行間と文字の間隔は「xterm.js の既定のまま」が契約。実装に寄せすぎないよう、Terminal のオプションに `lineHeight` / `letterSpacing` が
 *   無い(既定に任せる)か、あるなら 1 / 0 である、のどちらでも通る形で固定した(`?? 既定値` で読む)。倍率を変えたあとも同じ
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// ---------------------------------------------------------------------------
// xterm.js のモック
// ---------------------------------------------------------------------------

type Listener<T> = (arg: T) => void;

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	lines: string[] = [];
	buffer = {
		active: {
			getLine: (y: number) => ({ translateToString: () => this.lines[y] ?? '' }),
		},
	};
	keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
	linkProvider: { provideLinks: (y: number, cb: (links: unknown[] | undefined) => void) => void } | null = null;
	addons: unknown[] = [];
	dataListeners: Listener<string>[] = [];
	binaryListeners: Listener<string>[] = [];
	resizeListeners: Listener<{ cols: number; rows: number }>[] = [];
	bellListeners: Listener<void>[] = [];
	selectionListeners: Listener<void>[] = [];
	write = vi.fn((data: string | Uint8Array, cb?: () => void) => {
		cb?.();
	});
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
	registerLinkProvider = vi.fn((p: MockTerminal['linkProvider']) => {
		this.linkProvider = p;
		return { dispose: vi.fn() };
	});
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData(cb: Listener<string>) {
		this.dataListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onBinary(cb: Listener<string>) {
		this.binaryListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onResize(cb: Listener<{ cols: number; rows: number }>) {
		this.resizeListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onBell(cb: Listener<void>) {
		this.bellListeners.push(cb);
		return { dispose: () => void 0 };
	}
	onSelectionChange(cb: Listener<void>) {
		this.selectionListeners.push(cb);
		return { dispose: () => void 0 };
	}
	resize(cols: number, rows: number) {
		if (cols === this.cols && rows === this.rows) return;
		this.cols = cols;
		this.rows = rows;
		for (const l of this.resizeListeners) l({ cols, rows });
	}
	emitData(s: string) {
		for (const l of this.dataListeners) l(s);
	}
	emitBell() {
		for (const l of this.bellListeners) l();
	}
}

class MockFitAddon {
	static instances: MockFitAddon[] = [];
	term: MockTerminal | null = null;
	fit = vi.fn(() => {
		if (!this.term) return;
		const size = Number(this.term.options.fontSize) || 14; // 要件76 契約10 を改めた(2026-12-03 由谷指示): 既定 13 → 14
		this.term.resize(Math.max(2, Math.round(1040 / size)), 24);
	});
	proposeDimensions = vi.fn(() => ({ cols: this.term?.cols ?? 80, rows: 24 }));
	dispose = vi.fn();
	constructor() {
		MockFitAddon.instances.push(this);
	}
	activate(t: MockTerminal) {
		this.term = t;
	}
}

class MockSearchAddon {
	static instances: MockSearchAddon[] = [];
	findNext = vi.fn((_term: string, _opts?: Record<string, unknown>) => true);
	findPrevious = vi.fn((_term: string, _opts?: Record<string, unknown>) => true);
	clearDecorations = vi.fn();
	dispose = vi.fn();
	constructor() {
		MockSearchAddon.instances.push(this);
	}
	activate() {}
}

let webglThrows = false;
class MockWebglAddon {
	static instances: MockWebglAddon[] = [];
	contextLoss: (() => void) | null = null;
	dispose = vi.fn();
	onContextLoss = vi.fn((cb: () => void) => {
		this.contextLoss = cb;
		return { dispose: vi.fn() };
	});
	constructor() {
		if (webglThrows) throw new Error('WebGL is not available');
		MockWebglAddon.instances.push(this);
	}
	activate() {}
}

class MockUnicode11Addon {
	static instances: MockUnicode11Addon[] = [];
	dispose = vi.fn();
	constructor() {
		MockUnicode11Addon.instances.push(this);
	}
	activate() {}
}

vi.mock('@xterm/xterm', () => ({ Terminal: MockTerminal }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: MockFitAddon }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: MockSearchAddon }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: MockWebglAddon }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: MockUnicode11Addon }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

// ---------------------------------------------------------------------------
// Tauri のモック
// ---------------------------------------------------------------------------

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

const openUrl = vi.fn(async () => undefined);
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: (...args: unknown[]) => openUrl(...(args as [])),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined),
}));

const destroyWindow = vi.fn(async () => undefined);
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: destroyWindow, close: destroyWindow, label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) }),
}));

type SpawnAnswer = { id: number; notice: string | null };
let spawnAnswer: () => Promise<SpawnAnswer> = async () => ({ id: 7, notice: null });
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return spawnAnswer();
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { TERMINAL_FONT_FAMILY, TERMINAL_SCROLLBACK, exitLine } from '$lib/terminal';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const TOKENS: Record<string, string> = {
	'--color-terminal-background': 'rgb(1, 1, 1)',
	'--color-terminal-foreground': 'rgb(2, 2, 2)',
	'--color-terminal-cursor': 'rgb(3, 3, 3)',
	'--color-terminal-cursor-accent': 'rgb(4, 4, 4)',
	'--color-terminal-selection': 'rgba(5, 5, 5, 0.5)',
	'--color-terminal-black': 'rgb(10, 0, 0)',
	'--color-terminal-red': 'rgb(11, 0, 0)',
	'--color-terminal-green': 'rgb(12, 0, 0)',
	'--color-terminal-yellow': 'rgb(13, 0, 0)',
	'--color-terminal-blue': 'rgb(14, 0, 0)',
	'--color-terminal-magenta': 'rgb(15, 0, 0)',
	'--color-terminal-cyan': 'rgb(16, 0, 0)',
	'--color-terminal-white': 'rgb(17, 0, 0)',
	'--color-terminal-bright-black': 'rgb(20, 0, 0)',
	'--color-terminal-bright-red': 'rgb(21, 0, 0)',
	'--color-terminal-bright-green': 'rgb(22, 0, 0)',
	'--color-terminal-bright-yellow': 'rgb(23, 0, 0)',
	'--color-terminal-bright-blue': 'rgb(24, 0, 0)',
	'--color-terminal-bright-magenta': 'rgb(25, 0, 0)',
	'--color-terminal-bright-cyan': 'rgb(26, 0, 0)',
	'--color-terminal-bright-white': 'rgb(27, 0, 0)',
};

function calls(cmd: string): Array<Record<string, unknown> | undefined> {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function waitForSpawn(): Promise<{ term: MockTerminal; args: Record<string, unknown> }> {
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	const args = calls('terminal_spawn')[0]!;
	const term = MockTerminal.instances.at(-1)!;
	return { term, args };
}

async function mountTerminal(props: Record<string, unknown> = {}) {
	const result = render(TerminalView, { props: props as never });
	const { term, args } = await waitForSpawn();
	// セッション ID が届くまで(onStarted か、write の経路が id を持つまで)
	await vi.waitFor(() => expect(invoke.mock.calls.length).toBeGreaterThanOrEqual(1));
	return { ...result, term, args };
}

const outputOf = (args: Record<string, unknown>) => args.onOutput as FakeChannel<ArrayBuffer | Uint8Array>;
const exitOf = (args: Record<string, unknown>) => args.onExit as FakeChannel<number>;

function keyEvent(init: Partial<KeyboardEvent> & { type: string; key: string }): KeyboardEvent {
	const preventDefault = vi.fn();
	return { metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, isComposing: false, preventDefault, ...init } as unknown as KeyboardEvent;
}

async function settle() {
	await new Promise((r) => setTimeout(r, 30));
}

beforeEach(() => {
	MockTerminal.instances = [];
	MockFitAddon.instances = [];
	MockSearchAddon.instances = [];
	MockWebglAddon.instances = [];
	MockUnicode11Addon.instances = [];
	FakeChannel.instances = [];
	webglThrows = false;
	spawnAnswer = async () => ({ id: 7, notice: null });
	invoke.mockClear();
	openUrl.mockClear();
	destroyWindow.mockClear();
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		() => ({ getPropertyValue: (name: string) => TOKENS[name] ?? '' }) as unknown as CSSStyleDeclaration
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

// ---------------------------------------------------------------------------
// AC-76-20 部品の配線(契約3・7・8)
// ---------------------------------------------------------------------------

describe('AC-76-20 部品の配線: terminal_spawn が 1 回(行と桁つき)、onData → terminal_write、Channel → term.write → terminal_ack、unmount → terminal_kill', () => {
	it('マウントすると terminal_spawn が 1 回、cols / rows と 2 本の Channel を渡す。作業ディレクトリは渡さない(root は Rust が引く)', async () => {
		const onStarted = vi.fn();
		const { term, args } = await mountTerminal({ onStarted });
		expect(args.cols).toBe(term.cols);
		expect(args.rows).toBe(term.rows);
		expect(args.onOutput).toBeInstanceOf(FakeChannel);
		expect(args.onExit).toBeInstanceOf(FakeChannel);
		for (const forbidden of ['cwd', 'root', 'program', 'shell', 'args', 'env']) {
			expect(args, `terminal_spawn must not take ${forbidden}`).not.toHaveProperty(forbidden);
		}
		expect(term.open).toHaveBeenCalledTimes(1);
		expect(term.element?.classList.contains('terminal-host')).toBe(true);
		await vi.waitFor(() => expect(onStarted).toHaveBeenCalledWith(7));
	});

	it('xterm の onData は、そのセッション ID で terminal_write(UTF-8 のバイト列)になる', async () => {
		const { term } = await mountTerminal();
		await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('terminal_spawn', expect.anything()));
		await settle();
		term.emitData('ls\r');
		await vi.waitFor(() => expect(calls('terminal_write')).toHaveLength(1));
		expect(calls('terminal_write')[0]).toEqual({ id: 7, data: Array.from(new TextEncoder().encode('ls\r')) });
		term.emitData('メモ');
		await vi.waitFor(() => expect(calls('terminal_write')).toHaveLength(2));
		expect(calls('terminal_write')[1]).toEqual({ id: 7, data: Array.from(new TextEncoder().encode('メモ')) });
	});

	it('Channel に届いたバイト列が term.write に Uint8Array で渡り、書き終えたら terminal_ack(そのバイト数)', async () => {
		const { term, args } = await mountTerminal();
		await settle();
		const bytes = new TextEncoder().encode('hello\r\n日本語');
		outputOf(args).onmessage(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
		await vi.waitFor(() => expect(calls('terminal_ack')).toHaveLength(1));
		const written = term.write.mock.calls.find(([d]) => d instanceof Uint8Array)?.[0] as Uint8Array;
		expect(written).toBeInstanceOf(Uint8Array);
		expect(Array.from(written)).toEqual(Array.from(bytes));
		expect(calls('terminal_ack')[0]).toEqual({ id: 7, bytes: bytes.byteLength });
		// 2 回目も数える
		outputOf(args).onmessage(new Uint8Array([0x24, 0x20]));
		await vi.waitFor(() => expect(calls('terminal_ack')).toHaveLength(2));
		expect(calls('terminal_ack')[1]).toEqual({ id: 7, bytes: 2 });
	});

	it('アンマウントで terminal_kill(そのセッション ID)と term.dispose', async () => {
		const { term, unmount } = await mountTerminal();
		await settle();
		unmount();
		await vi.waitFor(() => expect(calls('terminal_kill')).toEqual([{ id: 7 }]));
		expect(term.dispose).toHaveBeenCalledTimes(1);
	});

	it('終了の知らせが 0 なら onClose が 1 回呼ばれ、欄には何も書かない・窓は destroy しない', async () => {
		const onClose = vi.fn();
		const { term, args } = await mountTerminal({ onClose });
		await settle();
		const before = term.write.mock.calls.length;
		exitOf(args).onmessage(0);
		await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(term.write.mock.calls.length).toBe(before);
		expect(destroyWindow).not.toHaveBeenCalled();
		expect(term.options.disableStdin).not.toBe(true);
	});

	it('終了の知らせが 3 なら `[Process exited with code 3]` を書いて入力を受けず、onClose は呼ばない', async () => {
		const onClose = vi.fn();
		const { term, args } = await mountTerminal({ onClose });
		await settle();
		exitOf(args).onmessage(3);
		await vi.waitFor(() => expect(term.write.mock.calls.some(([d]) => typeof d === 'string' && d.includes(exitLine(3)))).toBe(true));
		expect(term.options.disableStdin).toBe(true);
		expect(onClose).not.toHaveBeenCalled();
		expect(destroyWindow).not.toHaveBeenCalled();
		// 終わった後の onData は PTY へ送らない
		const writes = calls('terminal_write').length;
		term.emitData('x');
		await settle();
		expect(calls('terminal_write')).toHaveLength(writes);
	});

	it('終了コード 255(ssh の切断)も欄に残す', async () => {
		const onClose = vi.fn();
		const { term, args } = await mountTerminal({ onClose });
		await settle();
		exitOf(args).onmessage(255);
		await vi.waitFor(() => expect(term.write.mock.calls.some(([d]) => typeof d === 'string' && d.includes('[Process exited with code 255]'))).toBe(true));
		expect(onClose).not.toHaveBeenCalled();
	});

	it('terminal_spawn の notice(Folder not found …)は最初に 1 行書く', async () => {
		spawnAnswer = async () => ({ id: 8, notice: 'Folder not found: file:///gone. Started in /Users/alice.' });
		const { term } = await mountTerminal();
		await vi.waitFor(() =>
			expect(term.write.mock.calls.some(([d]) => typeof d === 'string' && d.startsWith('Folder not found: file:///gone. Started in /Users/alice.'))).toBe(true)
		);
		term.emitData('x');
		await vi.waitFor(() => expect(calls('terminal_write')[0]).toEqual({ id: 8, data: [0x78] }));
	});

	it('AC-76-25: terminal_spawn が失敗したら欄に `Could not start a terminal: <理由>` を書く(alert にしない・onClose は呼ばない)', async () => {
		spawnAnswer = async () => {
			throw new Error("the window 'print-1' cannot use a terminal");
		};
		const alert = vi.spyOn(window, 'alert').mockImplementation(() => void 0);
		const onClose = vi.fn();
		const { term } = await mountTerminal({ onClose });
		await vi.waitFor(() =>
			expect(term.write.mock.calls.some(([d]) => typeof d === 'string' && d.startsWith("Could not start a terminal: the window 'print-1' cannot use a terminal"))).toBe(true)
		);
		expect(alert).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
		term.emitData('x');
		await settle();
		expect(calls('terminal_write')).toEqual([]);
		expect(calls('terminal_kill')).toEqual([]);
	});

	it('onResize は terminal_resize(そのセッション ID・cols・rows)', async () => {
		const { term } = await mountTerminal();
		await settle();
		term.resize(120, 30);
		await vi.waitFor(() => expect(calls('terminal_resize').at(-1)).toEqual({ id: 7, cols: 120, rows: 30 }));
	});
});

// ---------------------------------------------------------------------------
// 契約8・10・(m) 起動時の設定(xterm のオプション)
// ---------------------------------------------------------------------------

describe('契約8・9・10・(m): xterm の設定', () => {
	// 要件76 契約10 を改めた(2026-12-03 由谷指示): 13px → 14px・フォントの先頭は HackGen35 Console
	it('fontFamily(先頭は HackGen35 Console)・14px・scrollback 10,000・ブロックカーソル点滅・Option はメタにしない・Option + ドラッグで選択・テーマはトークンから', async () => {
		const { term } = await mountTerminal();
		expect(term.options.fontFamily).toBe(TERMINAL_FONT_FAMILY);
		expect(String(term.options.fontFamily).startsWith('"HackGen35 Console",')).toBe(true);
		expect(term.options.fontSize).toBe(14);
		expect(term.options.scrollback).toBe(TERMINAL_SCROLLBACK);
		expect(term.options.scrollback).toBe(10_000);
		expect(term.options.cursorBlink).toBe(true);
		expect(term.options.cursorStyle).toBe('block');
		expect(term.options.macOptionIsMeta).toBe(false);
		expect(term.options.macOptionClickForcesSelection).toBe(true);
		expect(term.options.allowProposedApi).toBe(true);
		const theme = term.options.theme as Record<string, string>;
		expect(theme.background).toBe('rgb(1, 1, 1)');
		expect(theme.foreground).toBe('rgb(2, 2, 2)');
		expect(theme.cursor).toBe('rgb(3, 3, 3)');
		expect(theme.cursorAccent).toBe('rgb(4, 4, 4)');
		expect(theme.selectionBackground).toBe('rgba(5, 5, 5, 0.5)');
		expect(theme.red).toBe('rgb(11, 0, 0)');
		expect(theme.brightWhite).toBe('rgb(27, 0, 0)');
		expect(Object.keys(theme)).toHaveLength(21);
	});

	// 要件76 契約10 を改めた(2026-12-03 由谷指示): 行間と文字の間隔は xterm.js の既定(lineHeight 1.0・letterSpacing 0)のまま
	it('行間と文字の間隔は xterm.js の既定のまま(lineHeight を書かないか 1・letterSpacing を書かないか 0)', async () => {
		const { term } = await mountTerminal();
		expect(term.options.lineHeight ?? 1, 'lineHeight は既定(1.0)のまま').toBe(1);
		expect(term.options.letterSpacing ?? 0, 'letterSpacing は既定(0)のまま').toBe(0);
	});

	it('倍率を変えても行間と文字の間隔は既定のまま(文字の大きさだけが変わる)', async () => {
		const { term, rerender } = await mountTerminal({ zoom: 100 });
		await settle();
		await rerender({ zoom: 150 } as never);
		await vi.waitFor(() => expect(term.options.fontSize).toBe(21));
		expect(term.options.lineHeight ?? 1).toBe(1);
		expect(term.options.letterSpacing ?? 0).toBe(0);
	});

	it('addon: fit・search・unicode11(activeVersion = 11)・webgl が読まれる', async () => {
		const { term } = await mountTerminal();
		expect(MockFitAddon.instances).toHaveLength(1);
		expect(MockSearchAddon.instances).toHaveLength(1);
		expect(MockUnicode11Addon.instances).toHaveLength(1);
		expect(MockWebglAddon.instances).toHaveLength(1);
		expect(term.addons).toEqual(expect.arrayContaining([MockFitAddon.instances[0], MockSearchAddon.instances[0], MockUnicode11Addon.instances[0], MockWebglAddon.instances[0]]));
		expect(term.unicode.activeVersion).toBe('11');
		expect(MockFitAddon.instances[0].fit).toHaveBeenCalled();
	});

	it('WebGL が使えなければ DOM 描画のまま動く(spawn は進む)・コンテキストが失われたら WebGL の addon を捨てる', async () => {
		webglThrows = true;
		const first = await mountTerminal();
		expect(MockWebglAddon.instances).toHaveLength(0);
		expect(first.term.unicode.activeVersion).toBe('11');
		first.unmount();
		webglThrows = false;
		invoke.mockClear();
		const second = await mountTerminal();
		const webgl = MockWebglAddon.instances[0];
		expect(webgl.onContextLoss).toHaveBeenCalled();
		webgl.contextLoss?.();
		expect(webgl.dispose).toHaveBeenCalledTimes(1);
		second.term.emitData('still alive');
		await vi.waitFor(() => expect(calls('terminal_write')).toHaveLength(1));
	});

	it('選択しただけでは自動でコピーしない(onSelectionChange でクリップボードに書かない)', async () => {
		const writeText = vi.fn(async () => undefined);
		Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
		const { term } = await mountTerminal();
		term.getSelection.mockReturnValue('selected text');
		term.hasSelection.mockReturnValue(true);
		for (const l of term.selectionListeners) l();
		await settle();
		expect(writeText).not.toHaveBeenCalled();
	});

	it('契約10 ベルの口: xterm の onBell で onBell が呼ばれる(音は足さない)', async () => {
		const onBell = vi.fn();
		const { term } = await mountTerminal({ onBell });
		expect(term.bellListeners.length).toBeGreaterThan(0);
		term.emitBell();
		expect(onBell).toHaveBeenCalledTimes(1);
		term.emitBell();
		expect(onBell).toHaveBeenCalledTimes(2);
		expect(term.options.bellStyle ?? 'none').not.toBe('sound');
	});
});

// ---------------------------------------------------------------------------
// AC-76-24 Command + K・契約9 のキー・周回0 の Karabiner の回帰・契約12 の検索
// ---------------------------------------------------------------------------

describe('AC-76-24・契約9・契約12: attachCustomKeyEventHandler', () => {
	it('Command + K で term.clear()、PTY へは何も書かない、xterm にも渡さない(false)', async () => {
		const { term } = await mountTerminal();
		await settle();
		expect(term.keyHandler).toBeTypeOf('function');
		const ev = keyEvent({ type: 'keydown', key: 'k', metaKey: true });
		expect(term.keyHandler!(ev)).toBe(false);
		expect(term.clear).toHaveBeenCalledTimes(1);
		expect(ev.preventDefault).toHaveBeenCalled();
		await settle();
		expect(calls('terminal_write')).toEqual([]);
		// Shift や Option の付いた K は消さない
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'k', metaKey: true, shiftKey: true }))).toBe(true);
		expect(term.clear).toHaveBeenCalledTimes(1);
		// Control + K(行末まで削除)はシェルへ(xterm に渡す)
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'k', ctrlKey: true }))).toBe(true);
	});

	it('周回0 の回帰(Karabiner の英数): 変換中の Command 単独の keydown は xterm に渡さない(false)、keyup と文字キーは渡す(true)', async () => {
		const { term } = await mountTerminal();
		// compositionstart → compositionupdate('かな') → keydown Meta(91・metaKey・isComposing) → keyup Meta → compositionend
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'Meta', code: 'MetaLeft', keyCode: 91, metaKey: true, isComposing: true }))).toBe(false);
		expect(term.keyHandler!(keyEvent({ type: 'keyup', key: 'Meta', code: 'MetaLeft', keyCode: 91, metaKey: false, isComposing: true }))).toBe(true);
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'Meta', code: 'MetaRight', keyCode: 93, metaKey: true }))).toBe(false);
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'a', isComposing: true }))).toBe(true);
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'Process', keyCode: 229, isComposing: true }))).toBe(true);
		expect(term.keyHandler!(keyEvent({ type: 'keydown', key: 'Enter' }))).toBe(true);
		expect(term.clear).not.toHaveBeenCalled();
	});

	it('Command + C / V / A / Plus / Minus / 0 / E / S / P は部品が横取りしない(true=メニューと xterm に任せる)', async () => {
		const { term } = await mountTerminal();
		for (const key of ['c', 'v', 'a', '+', '=', '-', '0', 'e', 's', 'p', 'w', 'q', 't']) {
			expect(term.keyHandler!(keyEvent({ type: 'keydown', key, metaKey: true })), `Command + ${key}`).toBe(true);
		}
		expect(term.clear).not.toHaveBeenCalled();
		expect(term.paste).not.toHaveBeenCalled();
	});

	it('Control + C / D / Z / R はそのまま xterm(シェル)へ(true)', async () => {
		const { term } = await mountTerminal();
		for (const key of ['c', 'd', 'z', 'r', 'l']) {
			expect(term.keyHandler!(keyEvent({ type: 'keydown', key, ctrlKey: true })), `Control + ${key}`).toBe(true);
		}
	});

	it('契約12: Command + F で検索バー(role=search・Find in terminal)が開いて入力にフォーカス、Return で次・Shift + Return で前、Escape で閉じてターミナルへ戻る', async () => {
		const { term, container } = await mountTerminal();
		expect(container.querySelector('[role="search"]')).toBeNull();
		const ev = keyEvent({ type: 'keydown', key: 'f', metaKey: true });
		expect(term.keyHandler!(ev)).toBe(false);
		expect(ev.preventDefault).toHaveBeenCalled();
		const bar = await vi.waitFor(() => {
			const el = container.querySelector<HTMLElement>('[role="search"]');
			expect(el).not.toBeNull();
			return el!;
		});
		const input = bar.querySelector<HTMLInputElement>('input[aria-label="Find in terminal"]')!;
		expect(input).not.toBeNull();
		await vi.waitFor(() => expect(document.activeElement).toBe(input));
		const search = MockSearchAddon.instances[0];
		input.value = 'needle';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await vi.waitFor(() => expect(search.findNext).toHaveBeenCalled());
		expect(search.findNext.mock.calls.at(-1)?.[0]).toBe('needle');
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
		await settle();
		expect(search.findNext.mock.calls.length).toBeGreaterThanOrEqual(2);
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true }));
		await settle();
		expect(search.findPrevious).toHaveBeenCalledWith('needle', expect.anything());
		// Aa / ab / .* の 3 つの切り替え(要件#66 と同じ)
		const toggles = Array.from(bar.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
		expect(toggles.map((b) => b.textContent?.trim())).toEqual(['Aa', 'ab', '.*']);
		toggles[0].click();
		await settle();
		expect(search.findNext.mock.calls.at(-1)?.[1]).toMatchObject({ caseSensitive: true });
		toggles[1].click();
		await settle();
		expect(search.findNext.mock.calls.at(-1)?.[1]).toMatchObject({ wholeWord: true });
		toggles[2].click();
		await settle();
		expect(search.findNext.mock.calls.at(-1)?.[1]).toMatchObject({ regex: true });
		// Escape で閉じ、装飾を消し、ターミナルへフォーカス
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
		await vi.waitFor(() => expect(container.querySelector('[role="search"]')).toBeNull());
		expect(search.clearDecorations).toHaveBeenCalled();
		expect(term.focus).toHaveBeenCalled();
		// 検索バーの文言は英語
		expect(/[぀-ヿ一-鿿]/.test(container.textContent ?? '')).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-76-22 拡大縮小(契約11)の配線
// ---------------------------------------------------------------------------

// 要件76 契約10 を改めた(2026-12-03 由谷指示): 基準が 13px → 14px になったので 150% は 19.5 → 21
describe('AC-76-22 拡大縮小(契約11): 文字 = 14 × 倍率、変わったら行と桁を計算し直して terminal_resize', () => {
	it('zoom 150 で始めると fontSize 21', async () => {
		const { term } = await mountTerminal({ zoom: 150 });
		expect(term.options.fontSize).toBe(21);
	});

	it('倍率が 100 → 150 に変わると fontSize が 21 になり、fit し直して terminal_resize(新しい桁)が呼ばれる', async () => {
		const { term, rerender } = await mountTerminal({ zoom: 100 });
		await settle();
		const fit = MockFitAddon.instances[0];
		const fits = fit.fit.mock.calls.length;
		const resizes = calls('terminal_resize').length;
		await rerender({ zoom: 150 } as never);
		await vi.waitFor(() => expect(term.options.fontSize).toBe(21));
		await vi.waitFor(() => expect(fit.fit.mock.calls.length).toBeGreaterThan(fits));
		await vi.waitFor(() => expect(calls('terminal_resize').length).toBeGreaterThan(resizes));
		const last = calls('terminal_resize').at(-1)!;
		expect(last.id).toBe(7);
		expect(last.cols).toBe(Math.round(1040 / 21));
		expect(last.rows).toBe(24);
	});
});

// ---------------------------------------------------------------------------
// AC-76-19 URL のリンク(契約13・段階1)の活性化
// ---------------------------------------------------------------------------

describe('AC-76-19 URL のリンク: link provider が findTerminalLinks の結果を返し、Command + クリックで openUrl が 1 回', () => {
	it('provideLinks は行の URL を 1 ベースの範囲で返し、metaKey のクリックだけで openUrl', async () => {
		const { term } = await mountTerminal();
		expect(term.registerLinkProvider).toHaveBeenCalledTimes(1);
		term.lines[0] = 'see https://example.com/a?b=1). and http://x.test/';
		const links = await new Promise<Array<{ range: { start: { x: number; y: number }; end: { x: number; y: number } }; text: string; activate: (e: MouseEvent, t: string) => void }>>(
			(resolve) => term.linkProvider!.provideLinks(1, (l) => resolve((l ?? []) as never))
		);
		expect(links.map((l) => l.text)).toEqual(['https://example.com/a?b=1', 'http://x.test/']);
		expect(links[0].range).toEqual({ start: { x: 5, y: 1 }, end: { x: 4 + 'https://example.com/a?b=1'.length, y: 1 } });
		links[0].activate({ metaKey: false } as MouseEvent, links[0].text);
		await settle();
		expect(openUrl).not.toHaveBeenCalled();
		links[0].activate({ metaKey: true } as MouseEvent, links[0].text);
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		expect(openUrl).toHaveBeenCalledWith('https://example.com/a?b=1');
	});

	it('URL の無い行は undefined(リンクなし)。file: は拾わない', async () => {
		const { term } = await mountTerminal();
		term.lines[2] = 'open file:///Users/a/n.md and javascript:alert(1)';
		const links = await new Promise<unknown>((resolve) => term.linkProvider!.provideLinks(3, resolve));
		expect(links).toBeUndefined();
	});
});
