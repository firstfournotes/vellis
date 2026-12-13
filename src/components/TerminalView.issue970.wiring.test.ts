/**
 * Issue #970 の受け入れテスト — ターミナルだけの配色の配線(AC-970-6。component プロジェクト・JSDOM)。
 *
 * 仕様(由谷の決定 2026-12-08): View ▸ Appearance ▸ Terminal ▸ で Light か Dark を選ぶと、アプリの配色(View ▸ Appearance の
 * Light / Dark / System と OS の外観)とは関係なく、ターミナルだけその配色になる。全部の窓のターミナル(tmux のタブも同じ部品)に
 * すぐ効く。タブの周り(帯・パネル・検索バーなど)はアプリの配色のまま。変わるのは xterm の色と、xterm を囲む地
 * (部品の根の `--color-terminal-background`)だけ。
 *
 * 判定(AC-970-6):
 * 1. 起動時(`get_theme` の terminal)に Dark / Light なら、アプリの配色と逆でも xterm の theme と根の地がその配色になる
 * 2. Same as App(と terminal の無い・取れないテーマ)ではアプリの配色に従い、根に上書きを付けない
 * 3. `theme_changed` の terminal を受けて付け直す(Same as App → Dark → Same as App)。Same as App に戻すとアプリの配色に従う
 *    (そのあとアプリのモードを替えてもそれに従う)
 * 4. Dark / Light の間はアプリのモード(`<html data-theme>`)を替えても変わらない。`theme_changed` でテーマの値が変われば付け直す
 * 5. 上書きは部品の根(`.terminal-view`)だけに付ける: `<html>`・`<body>`・部品の外の親には付けない。ターミナルの 21 名のほかの
 *    トークンも付けない。検索バーの CSS はターミナルのトークンを使わない(=アプリの配色のまま。見張り)
 * 6. 2 つの部品(例 ターミナルのタブと tmux のタブ)が同時にあれば、1 回の `theme_changed` で両方とも変わる
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 2026-12-10)
 * ```ts
 * // --- src/components/TerminalView.svelte
 * // 根 <div class="terminal-view"> に、terminalColorOverrides(terminalThemeMode(theme), theme) の値の組をインラインの
 * //   カスタムプロパティとして付ける('app' なら 21 名とも外す)。付けるのはこの要素だけ(<html> や親には付けない)。
 * // xterm の theme(term.options.theme)の 21 色は、根の computed style から読まない(周回2 で改めた。下の「周回2」):
 * //   Light / Dark なら terminalColorOverrides の組そのもの、Same as App なら <html>(根の外)の computed style の値。
 * //   terminalTheme(readVar) の形はそのまま(readVar の読み先を替える)。
 * // マウント時: fetchTheme()($lib/theme・command get_theme)で今のテーマを取る。null / undefined / 失敗 → 'app'。
 * // 変化: registerThemeChangedListener($lib/theme・イベント theme_changed)で受けたテーマで付け直し、xterm の theme を当て直す。
 * //   アプリのモード・OS の外観の変化での当て直し(MutationObserver / matchMedia)は残す。アンマウントで購読を外す。
 * //   購読の失敗(Tauri の外=既存の TerminalView.*.wiring.test.ts は listen をモックしない)は握りつぶして部品は動かし続ける
 * //   (未処理の reject を残さない)。
 *
 * // --- 周回2(Issue #970 周回2・test-writer 2026-12-10。/verify 1b1a4058 の「xterm だけ 1 手遅れる」への契約)
 * // A. requestAnimationFrame に頼らない: <html data-theme>・<head> の変化(MutationObserver)と matchMedia の change では、
 * //    コールバックの中で同期に xterm の theme を当て直す(rAF は描画の後押しに使ってよいが、当て直しの唯一の経路にしない)。
 * //    窓が隠れて rAF が止まっていても、変化のマイクロタスクのあとには xterm が新しい値になっている。
 * // B. xterm の 21 色は根(.terminal-view)とその中の要素の computed style に頼らない(WebKit は display:none の中の要素の
 * //    computed style が、インラインのカスタムプロパティを替えたあとも古いことがある)。Light / Dark は選んだ組の値、
 * //    Same as App は <html> の値。根のインラインのカスタムプロパティ(地の色)は今のまま付ける。遅れて走った当て直しも
 * //    今の値を書く(古い値で上書きしない)。
 * // C. 表に戻ったときに今の値で当て直す。きっかけは 2 つ:
 * //    (1) document の visibilitychange で document.visibilityState === 'visible' になったとき(窓が見えるようになった)
 * //    (2) prop `front` が false → true になったとき(タブが前に来た。既存の prop。要件95 契約8 の 1 と同じもの)
 * //    +page.svelte は terminal のタブにも tmux のタブと同じく front={isFront} を渡す(今は tmux のタブだけ)。
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - JSDOM の getComputedStyle はカスタムプロパティの継承もテーマの CSS も持たないので、モックで「要素から親へ辿って最初に見つかった
 *   インラインのカスタムプロパティ、無ければ `<html data-theme>` で決まるアプリの値」を返す(ブラウザのカスケードの必要な分だけを写す)。
 *   こうしておけば実装が根から読んでも、`.terminal-host` から読んでも、上書きの組をじかに xterm に渡しても通る
 * - 今のテーマの取り方は `fetchTheme`(get_theme)に決めた(部品が自分で取れば、ターミナルのタブ・tmux のタブ・別の窓のどれでも
 *   同じに効く。+page.svelte からの props にすると 2 か所の呼び出しと別の窓の扱いが要る)。Tauri の層(`$lib/ipc` の invoke と
 *   `@tauri-apps/api/webviewWindow` / `event` の listen)をモックし、`$lib/theme` の関数は本物を通す
 * - 検索バーは JSDOM で色を計算できないので、部品の CSS の `.terminal-search` の規則がターミナルのトークンを使わないことを
 *   ソースで見る(今も緑の見張り)
 * - tmux のタブは同じ部品(要件95)なので、tmux の口(tmux_open)は使わず、部品 2 つで「全部のターミナルに効く」を見る
 *
 * - 周回2: 表に戻ったきっかけは、窓=document の visibilitychange、タブ=既存の prop `front`(false → true)に決めた。新しい prop を
 *   作らず、tmux のタブで既に使っている `front` を terminal のタブにも渡す形にする(+page.svelte のソースで見る)。当て直しの確かめは、
 *   xterm の theme をテストでわざと古い値にしてから、きっかけを起こして今の値に戻るかで見る(JSDOM では「隠れた窓」を作れないため)
 * - 周回2: 「根の computed style が古い」は、getComputedStyle のモックが根とその中の要素にだけ別の値(STALE)を返す形で写す
 *   (`staleRoot`)。「rAF が止まる」は rAF をためるだけで走らせない形で写す(`holdFrames`)
 * - 周回2: OS の外観(matchMedia の change)は今も同期に当て直しているので、rAF を止めた形だけでは今も緑になる(見張り)。
 *   根の computed style を古くした形(B)では赤になる
 *
 * ## 実装前の見立て(赤の理由)
 * - 部品は get_theme も theme_changed も見ず、readVar は `<html>` から読む → 1・3・4・6 の xterm の値と根の地が期待と違う
 * - 2 と 5 の一部(上書きが無いこと)は今も緑(Same as App が今の動き)
 * - 周回2(HEAD 1b1a4058 に対して): data-theme の変化は rAF の中でだけ当て直す → A が赤。readVar は根の computed style から読む
 *   → B が赤。visibilitychange も front の変化も見ていない・+page.svelte は terminal のタブに front を渡さない → C が赤
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';

type Listener<T> = (arg: T) => void;

// ---------------------------------------------------------------------------
// xterm.js のモック(TerminalView.issue939.wiring.test.ts と同じ形)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Tauri のモック(invoke = get_theme の答え・listen = theme_changed を送れるように)
// ---------------------------------------------------------------------------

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

type Handler = (e: { payload: unknown }) => void;
const { registry } = vi.hoisted(() => ({ registry: new Map<string, Handler[]>() }));

function record(event: string, handler: Handler): Promise<() => void> {
	const list = registry.get(event) ?? [];
	list.push(handler);
	registry.set(event, list);
	return Promise.resolve(() => {
		const now = registry.get(event) ?? [];
		registry.set(
			event,
			now.filter((h) => h !== handler)
		);
	});
}

vi.mock('@tauri-apps/api/event', () => ({ listen: (event: string, handler: Handler) => record(event, handler) }));
vi.mock('@tauri-apps/api/webviewWindow', () => {
	class FakeWebviewWindow {
		readonly label = 'vellis-1';
		listen(event: string, handler: Handler): Promise<() => void> {
			return record(event, handler);
		}
	}
	return { getCurrentWebviewWindow: () => new FakeWebviewWindow(), WebviewWindow: FakeWebviewWindow };
});

let themeAnswer: () => Promise<unknown> = async () => undefined;
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null };
	if (cmd === 'get_theme') return themeAnswer();
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { TERMINAL_TOKEN_NAMES } from '$lib/terminal';

// ---------------------------------------------------------------------------
// 値
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(__dirname, '../..');

/** xterm の theme の鍵 → トークン名(`--color-terminal-` の後ろ)。$lib/terminal の THEME_TOKENS と同じ対応。 */
const XTERM_KEY_OF: Record<string, string> = {
	background: 'background',
	foreground: 'foreground',
	cursor: 'cursor',
	cursorAccent: 'cursor-accent',
	selectionBackground: 'selection',
	black: 'black',
	red: 'red',
	green: 'green',
	yellow: 'yellow',
	blue: 'blue',
	magenta: 'magenta',
	cyan: 'cyan',
	white: 'white',
	brightBlack: 'bright-black',
	brightRed: 'bright-red',
	brightGreen: 'bright-green',
	brightYellow: 'bright-yellow',
	brightBlue: 'bright-blue',
	brightMagenta: 'bright-magenta',
	brightCyan: 'bright-cyan',
	brightWhite: 'bright-white',
};

/** アプリの配色(theme.css が `<html>` に効かせる値の代わり)。`<html data-theme>` で light / dark が替わる。 */
const APP: Record<'light' | 'dark', Record<string, string>> = { light: {}, dark: {} };
TERMINAL_TOKEN_NAMES.forEach((name, i) => {
	APP.light[name] = `rgb(250, ${i}, 3)`;
	APP.dark[name] = `rgb(5, ${i}, 4)`;
});

/** 解決済みテーマ(Rust の ResolvedTheme の JSON)。terminal の 21 名は APP と別の値にして、どちらが効いたか分かるようにする。 */
function resolvedTheme(terminal: unknown, tag = 0): Record<string, unknown> {
	const light: Record<string, string> = { 'color-bg-base': '#fafafa', 'color-accent': '#3f51b5' };
	const dark: Record<string, string> = { 'color-bg-base': '#101010', 'color-accent': '#8c9eff' };
	TERMINAL_TOKEN_NAMES.forEach((name, i) => {
		light[name.slice(2)] = `rgb(200, ${i}, ${10 + tag})`;
		dark[name.slice(2)] = `rgb(30, ${i}, ${20 + tag})`;
	});
	const theme: Record<string, unknown> = { name: 'default', light, dark, code: ['github-light', 'github-dark'], warnings: [] };
	if (terminal !== undefined) theme.terminal = terminal;
	return theme;
}

function terminalValues(theme: Record<string, unknown>, mode: 'light' | 'dark'): Record<string, string> {
	const block = theme[mode] as Record<string, string>;
	return Object.fromEntries(TERMINAL_TOKEN_NAMES.map((name) => [name, block[name.slice(2)]]));
}

/** OS の外観(周回2。data-theme が無いときのアプリの配色=System)。 */
let osDark = false;

function appMode(): 'light' | 'dark' {
	const attr = document.documentElement.getAttribute('data-theme');
	if (attr === 'dark' || attr === 'light') return attr;
	return osDark ? 'dark' : 'light';
}

/** 周回2: 根(.terminal-view)とその中の要素の computed style が古い(WebKit の display:none の中)ことを写すときの値。 */
const STALE: Record<string, string> = {};
TERMINAL_TOKEN_NAMES.forEach((name, i) => {
	STALE[name] = `rgb(99, ${i}, 99)`;
});
let staleRoot = false;

/** 周回2: 窓が隠れて rAF が止まっていることを写す(ためるだけで走らせない)。 */
let holdFrames = false;
let heldFrames: FrameRequestCallback[] = [];
function flushFrames() {
	const frames = heldFrames;
	heldFrames = [];
	for (const cb of frames) cb(performance.now());
}

/** 要素から親へ辿って最初に見つかったインラインのカスタムプロパティ(ブラウザの継承の代わり)。 */
function inlineVar(el: Element | null, name: string): string {
	for (let node: Element | null = el; node; node = node.parentElement) {
		const value = (node as HTMLElement).style?.getPropertyValue(name)?.trim();
		if (value) return value;
	}
	return '';
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const calls = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd);

async function mountTerminal() {
	const before = MockTerminal.instances.length;
	const result = render(TerminalView, { props: {} as never });
	await vi.waitFor(() => expect(MockTerminal.instances.length).toBe(before + 1));
	const term = MockTerminal.instances.at(-1)!;
	const root = result.container.querySelector('.terminal-view') as HTMLElement | null;
	expect(root, 'the component root is <div class="terminal-view">').not.toBeNull();
	return { ...result, term, root: root! };
}

const xtermTheme = (term: MockTerminal) => (term.options.theme ?? {}) as Record<string, string>;

/** xterm の theme の 21 色が `values`(`--color-terminal-*` → 値)と同じ。 */
function expectXtermColours(term: MockTerminal, values: Record<string, string>, what: string) {
	const theme = xtermTheme(term);
	for (const [key, token] of Object.entries(XTERM_KEY_OF)) {
		expect(theme[key], `${what}: xterm ${key}`).toBe(values[`--color-terminal-${token}`]);
	}
}

/** 根のインラインの `--color-terminal-*`(付いていないものは '')。 */
function rootOverrides(root: HTMLElement): Record<string, string> {
	return Object.fromEntries(TERMINAL_TOKEN_NAMES.map((name) => [name, root.style.getPropertyValue(name).trim()]));
}

function fireThemeChanged(theme: Record<string, unknown>) {
	const handlers = registry.get('theme_changed') ?? [];
	expect(handlers.length, 'the terminal must listen to theme_changed').toBeGreaterThan(0);
	for (const h of [...handlers]) h({ payload: theme });
}

async function settle() {
	await new Promise((r) => setTimeout(r, 30));
}

beforeEach(() => {
	MockTerminal.instances = [];
	registry.clear();
	invoke.mockClear();
	themeAnswer = async () => undefined;
	document.documentElement.removeAttribute('data-theme');
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		(el: Element) =>
			({
				getPropertyValue: (name: string) =>
					(staleRoot && el.closest?.('.terminal-view') ? STALE[name] : undefined) ||
					inlineVar(el, name) ||
					APP[appMode()][name] ||
					'',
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
	osDark = false;
	staleRoot = false;
	holdFrames = false;
	heldFrames = [];
	window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
		if (holdFrames) {
			heldFrames.push(cb);
			return heldFrames.length;
		}
		return setTimeout(() => cb(performance.now()), 0) as unknown as number;
	}) as typeof window.requestAnimationFrame;
	window.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof window.cancelAnimationFrame;
});

afterEach(() => {
	cleanup();
	document.documentElement.removeAttribute('data-theme');
	document.documentElement.removeAttribute('style');
	document.body.removeAttribute('style');
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1・2 — 起動時の値(get_theme の terminal)
// ---------------------------------------------------------------------------

describe('Issue #970 AC-970-6: 起動時は get_theme の terminal に従う', () => {
	it('アプリ Light + ターミナル Dark → xterm はテーマの dark の 21 色・根の地も dark の背景', async () => {
		const theme = resolvedTheme('dark');
		themeAnswer = async () => theme;
		const { term, root } = await mountTerminal();
		const dark = terminalValues(theme, 'dark');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(dark['--color-terminal-background']));
		expectXtermColours(term, dark, 'Dark under a light app');
		expect(root.style.getPropertyValue('--color-terminal-background').trim(), 'the ground around xterm').toBe(dark['--color-terminal-background']);
		expect(rootOverrides(root)).toEqual(dark);
		expect(calls('get_theme').length, 'the component asks get_theme for the theme in effect').toBeGreaterThanOrEqual(1);
	});

	it('アプリ Dark + ターミナル Light → xterm はテーマの light の 21 色・根の地も light の背景', async () => {
		document.documentElement.setAttribute('data-theme', 'dark');
		const theme = resolvedTheme('light');
		themeAnswer = async () => theme;
		const { term, root } = await mountTerminal();
		const light = terminalValues(theme, 'light');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(light['--color-terminal-background']));
		expectXtermColours(term, light, 'Light under a dark app');
		expect(rootOverrides(root)).toEqual(light);
	});

	it('Same as App → アプリの配色に従い、根に上書きを付けない', async () => {
		document.documentElement.setAttribute('data-theme', 'dark');
		themeAnswer = async () => resolvedTheme('app');
		const { term, root } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThanOrEqual(1));
		await settle();
		expectXtermColours(term, APP.dark, 'Same as App under a dark app');
		for (const [name, value] of Object.entries(rootOverrides(root))) {
			expect(value, `no inline ${name} for Same as App`).toBe('');
		}
	});

	it('terminal の無いテーマ・get_theme が取れない(undefined / null / 失敗)→ Same as App と同じ', async () => {
		const answers: Array<() => Promise<unknown>> = [
			async () => resolvedTheme(undefined),
			async () => resolvedTheme('Dark'),
			async () => undefined,
			async () => null,
			async () => {
				throw new Error('get_theme is not available');
			},
		];
		for (const [i, answer] of answers.entries()) {
			themeAnswer = answer;
			invoke.mockClear();
			const { term, root, unmount } = await mountTerminal();
			await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThanOrEqual(1));
			await settle();
			expectXtermColours(term, APP.light, `answer ${i}`);
			for (const [name, value] of Object.entries(rootOverrides(root))) {
				expect(value, `answer ${i}: no inline ${name}`).toBe('');
			}
			unmount();
		}
	});
});

// ---------------------------------------------------------------------------
// 3・4 — theme_changed で付け直す・アプリのモードとの関係
// ---------------------------------------------------------------------------

describe('Issue #970 AC-970-6: theme_changed の terminal を受けて付け直す', () => {
	it('Same as App → Dark → Same as App: xterm と根の地が替わり、戻すとアプリの配色に従う', async () => {
		themeAnswer = async () => resolvedTheme('app');
		const { term, root } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThanOrEqual(1));
		await settle();
		expectXtermColours(term, APP.light, 'start: Same as App under a light app');

		const dark = resolvedTheme('dark');
		fireThemeChanged(dark);
		const darkValues = terminalValues(dark, 'dark');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(darkValues['--color-terminal-background']));
		expectXtermColours(term, darkValues, 'after choosing Dark');
		expect(rootOverrides(root)).toEqual(darkValues);

		fireThemeChanged(resolvedTheme('app'));
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(APP.light['--color-terminal-background']));
		expectXtermColours(term, APP.light, 'back to Same as App');
		for (const [name, value] of Object.entries(rootOverrides(root))) {
			expect(value, `Same as App takes ${name} off`).toBe('');
		}

		// Same as App に戻したあとは、アプリのモードの変化にも今までどおり従う
		document.documentElement.setAttribute('data-theme', 'dark');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(APP.dark['--color-terminal-background']));
		expectXtermColours(term, APP.dark, 'Same as App follows the app to dark');
	});

	it('Light を選ぶと、アプリ Light のままでもテーマの light の値(アプリの値ではない)になる', async () => {
		themeAnswer = async () => resolvedTheme('app');
		const { term, root } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThanOrEqual(1));
		const light = resolvedTheme('light');
		fireThemeChanged(light);
		const values = terminalValues(light, 'light');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(values['--color-terminal-background']));
		expectXtermColours(term, values, 'Light chosen');
		expect(rootOverrides(root)).toEqual(values);
	});

	it('Dark の間はアプリのモードを替えても(Light ⇄ Dark)ターミナルは dark のまま', async () => {
		const theme = resolvedTheme('dark');
		themeAnswer = async () => theme;
		const { term } = await mountTerminal();
		const dark = terminalValues(theme, 'dark');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(dark['--color-terminal-background']));

		document.documentElement.setAttribute('data-theme', 'dark');
		await settle();
		expectXtermColours(term, dark, 'app switched to Dark');
		document.documentElement.setAttribute('data-theme', 'light');
		await settle();
		expectXtermColours(term, dark, 'app switched back to Light');
	});

	it('Dark のままテーマの値が変わった theme_changed(テーマの編集)→ 新しい dark の値で付け直す', async () => {
		const first = resolvedTheme('dark', 0);
		themeAnswer = async () => first;
		const { term, root } = await mountTerminal();
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(terminalValues(first, 'dark')['--color-terminal-background']));

		const edited = resolvedTheme('dark', 5);
		fireThemeChanged(edited);
		const values = terminalValues(edited, 'dark');
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(values['--color-terminal-background']));
		expectXtermColours(term, values, 'the edited dark values');
		expect(rootOverrides(root)).toEqual(values);
	});
});

// ---------------------------------------------------------------------------
// 5 — タブの周りには付けない
// ---------------------------------------------------------------------------

describe('Issue #970 AC-970-6: 上書きは部品の根だけ(タブの周りはアプリの配色のまま)', () => {
	it('Dark の間も <html>・<body>・部品の外の親にはターミナルのトークンを付けない', async () => {
		const theme = resolvedTheme('dark');
		themeAnswer = async () => theme;
		const { term, root, container } = await mountTerminal();
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(terminalValues(theme, 'dark')['--color-terminal-background']));
		for (const [what, el] of [
			['<html>', document.documentElement],
			['<body>', document.body],
			['the parent outside the component', container],
		] as const) {
			for (const name of TERMINAL_TOKEN_NAMES) {
				expect((el as HTMLElement).style.getPropertyValue(name), `${what} must not carry ${name}`).toBe('');
			}
		}
		expect(root.parentElement, 'the root sits in the render container').toBe(container);
	});

	it('根に付けるのはターミナルの 21 名だけ(アプリのほかのトークンは付けない)', async () => {
		const theme = resolvedTheme('light');
		themeAnswer = async () => theme;
		const { term, root } = await mountTerminal();
		await vi.waitFor(() => expect(xtermTheme(term).background).toBe(terminalValues(theme, 'light')['--color-terminal-background']));
		const custom: string[] = [];
		for (let i = 0; i < root.style.length; i++) {
			const name = root.style.item(i);
			if (name.startsWith('--')) custom.push(name);
		}
		expect(custom.sort()).toEqual([...TERMINAL_TOKEN_NAMES].sort());
		expect(root.style.getPropertyValue('--color-bg-base')).toBe('');
		expect(root.style.getPropertyValue('--color-accent')).toBe('');
	});

	it('検索バーの CSS はターミナルのトークンを使わない(=アプリの配色のまま。見張り)', () => {
		const src = readFileSync(resolve(REPO_ROOT, 'src/components/TerminalView.svelte'), 'utf8');
		const style = src.slice(src.indexOf('<style'));
		const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes('.terminal-search'));
		expect(rules.length, 'the search bar has its own rules').toBeGreaterThan(0);
		for (const [, selector, body] of rules) {
			expect(body, `${selector.trim()} must not use the terminal tokens`).not.toMatch(/--color-terminal-/);
		}
	});
});

// ---------------------------------------------------------------------------
// 6 — 全部のターミナルに効く(ターミナルのタブと tmux のタブは同じ部品)
// ---------------------------------------------------------------------------

describe('Issue #970 AC-970-6: 1 回の theme_changed で、開いているターミナルすべてが替わる', () => {
	it('部品 2 つ(例 ターミナルのタブと tmux のタブ)が両方とも Dark になり、Same as App で両方とも戻る', async () => {
		themeAnswer = async () => resolvedTheme('app');
		const a = await mountTerminal();
		const b = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThanOrEqual(2));

		const dark = resolvedTheme('dark');
		fireThemeChanged(dark);
		const values = terminalValues(dark, 'dark');
		await vi.waitFor(() => {
			expect(xtermTheme(a.term).background).toBe(values['--color-terminal-background']);
			expect(xtermTheme(b.term).background).toBe(values['--color-terminal-background']);
		});
		expectXtermColours(a.term, values, 'first terminal');
		expectXtermColours(b.term, values, 'second terminal');
		expect(rootOverrides(a.root)).toEqual(values);
		expect(rootOverrides(b.root)).toEqual(values);

		fireThemeChanged(resolvedTheme('app'));
		await vi.waitFor(() => {
			expect(xtermTheme(a.term).background).toBe(APP.light['--color-terminal-background']);
			expect(xtermTheme(b.term).background).toBe(APP.light['--color-terminal-background']);
		});
	});
});

// ---------------------------------------------------------------------------
// 周回2 — xterm だけ 1 手遅れる(/verify 1b1a4058)への見張り。契約は冒頭の「周回2」の A・B・C
// ---------------------------------------------------------------------------

describe('Issue #970 周回2', () => {
	/** prefers-color-scheme の change を送れる matchMedia(OS の外観)。 */
	let mediaListeners: Array<(e: MediaQueryListEvent) => void> = [];
	let savedMatchMedia: typeof window.matchMedia;
	let visibility: DocumentVisibilityState = 'visible';

	beforeEach(() => {
		mediaListeners = [];
		savedMatchMedia = window.matchMedia;
		window.matchMedia = ((query: string) =>
			({
				get matches() {
					return query.includes('dark') ? osDark : !osDark;
				},
				media: query,
				onchange: null,
				addEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => mediaListeners.push(cb),
				removeEventListener: (_type: string, cb: (e: MediaQueryListEvent) => void) => {
					mediaListeners = mediaListeners.filter((l) => l !== cb);
				},
				addListener: (cb: (e: MediaQueryListEvent) => void) => mediaListeners.push(cb),
				removeListener: (cb: (e: MediaQueryListEvent) => void) => {
					mediaListeners = mediaListeners.filter((l) => l !== cb);
				},
				dispatchEvent: () => false,
			}) as unknown as MediaQueryList) as typeof window.matchMedia;
		visibility = 'visible';
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });
	});

	afterEach(() => {
		window.matchMedia = savedMatchMedia;
		delete (document as unknown as Record<string, unknown>).visibilityState;
		delete (document as unknown as Record<string, unknown>).hidden;
	});

	function setOsDark(dark: boolean) {
		osDark = dark;
		for (const l of [...mediaListeners]) l({ matches: dark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent);
	}

	function setVisibility(state: DocumentVisibilityState) {
		visibility = state;
		document.dispatchEvent(new Event('visibilitychange'));
	}

	async function mountWith(props: Record<string, unknown>) {
		const before = MockTerminal.instances.length;
		const result = render(TerminalView, { props: props as never });
		await vi.waitFor(() => expect(MockTerminal.instances.length).toBe(before + 1));
		const term = MockTerminal.instances.at(-1)!;
		const root = result.container.querySelector('.terminal-view') as HTMLElement;
		return { ...result, term, root };
	}

	/** マイクロタスク(MutationObserver の通知・Svelte の更新)を流す。rAF はためたまま(holdFrames)。 */
	async function microtasks() {
		for (let i = 0; i < 5; i++) await Promise.resolve();
		await tick();
		for (let i = 0; i < 5; i++) await Promise.resolve();
	}

	/** xterm が古い値のまま残った状態をわざと作る(当て直しのきっかけの確かめ用)。 */
	function makeXtermStale(term: MockTerminal) {
		term.options.theme = Object.fromEntries(Object.keys(XTERM_KEY_OF).map((key) => [key, 'rgb(1, 2, 3)']));
	}

	// --- A: requestAnimationFrame に頼らない ---------------------------------------------------

	it('Issue #970 周回2 A: Same as App のまま <html data-theme> を替えると、rAF が止まっていても xterm がアプリの新しい値になる', async () => {
		themeAnswer = async () => resolvedTheme('app');
		document.documentElement.setAttribute('data-theme', 'light');
		const { term } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThan(0));
		await settle();
		expectXtermColours(term, APP.light, 'before the change');

		holdFrames = true; // 窓が隠れて rAF が止まった
		document.documentElement.setAttribute('data-theme', 'dark');
		await microtasks();
		expectXtermColours(term, APP.dark, 'after data-theme=dark, no animation frame has run');

		document.documentElement.setAttribute('data-theme', 'light');
		await microtasks();
		expectXtermColours(term, APP.light, 'after data-theme=light again, no animation frame has run');
	});

	it('Issue #970 周回2 A: Same as App のまま OS の外観が替わると(matchMedia の change)、rAF が止まっていても xterm がアプリの新しい値になる', async () => {
		themeAnswer = async () => resolvedTheme('app');
		const { term } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThan(0));
		await settle();
		expectXtermColours(term, APP.light, 'before the change (OS light)');

		holdFrames = true;
		setOsDark(true);
		await microtasks();
		expectXtermColours(term, APP.dark, 'after the OS turned dark, no animation frame has run');
	});

	// --- B: 根の computed style に頼らない -------------------------------------------------------

	it('Issue #970 周回2 B: 根の computed style が古くても、起動時 Dark(アプリ Light)なら xterm は選んだ dark の組・根の地も dark', async () => {
		staleRoot = true;
		const theme = resolvedTheme('dark');
		themeAnswer = async () => theme;
		document.documentElement.setAttribute('data-theme', 'light');
		const { term, root } = await mountTerminal();
		const values = terminalValues(theme, 'dark');
		await vi.waitFor(() => expect(rootOverrides(root)).toEqual(values));
		await settle();
		expectXtermColours(term, values, 'Terminal Dark with a stale root');
	});

	it('Issue #970 周回2 B: 根の computed style が古くても、起動時 Light(アプリ Dark)なら xterm は選んだ light の組', async () => {
		staleRoot = true;
		const theme = resolvedTheme('light');
		themeAnswer = async () => theme;
		document.documentElement.setAttribute('data-theme', 'dark');
		const { term, root } = await mountTerminal();
		const values = terminalValues(theme, 'light');
		await vi.waitFor(() => expect(rootOverrides(root)).toEqual(values));
		await settle();
		expectXtermColours(term, values, 'Terminal Light with a stale root');
	});

	it('Issue #970 周回2 B: 根の computed style が古くても、Same as App なら xterm は <html> のアプリの値(起動時・data-theme の変化・OS の変化)', async () => {
		staleRoot = true;
		themeAnswer = async () => resolvedTheme('app');
		document.documentElement.setAttribute('data-theme', 'dark');
		const { term, root } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThan(0));
		await settle();
		expectXtermColours(term, APP.dark, 'Same as App at start (app Dark)');
		expect(Object.values(rootOverrides(root)).every((v) => v === '')).toBe(true);

		document.documentElement.setAttribute('data-theme', 'light');
		await settle();
		expectXtermColours(term, APP.light, 'Same as App after data-theme=light');

		document.documentElement.removeAttribute('data-theme'); // System
		await settle();
		setOsDark(true);
		await settle();
		expectXtermColours(term, APP.dark, 'Same as App (System) after the OS turned dark');
	});

	it('Issue #970 周回2 B: 根の computed style が古くても、1 つの窓の 2 つのタブが theme_changed(Same as App → Dark → Light → Same as App)のたびに両方とも今の値になる', async () => {
		staleRoot = true;
		themeAnswer = async () => resolvedTheme('app');
		document.documentElement.setAttribute('data-theme', 'light');
		const a = await mountTerminal();
		const b = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThanOrEqual(2));
		await settle();

		const dark = resolvedTheme('dark');
		fireThemeChanged(dark);
		await settle();
		expectXtermColours(a.term, terminalValues(dark, 'dark'), 'tab 1 after Terminal Dark');
		expectXtermColours(b.term, terminalValues(dark, 'dark'), 'tab 2 after Terminal Dark');
		expect(rootOverrides(a.root)).toEqual(terminalValues(dark, 'dark'));
		expect(rootOverrides(b.root)).toEqual(terminalValues(dark, 'dark'));

		const light = resolvedTheme('light');
		fireThemeChanged(light);
		await settle();
		expectXtermColours(a.term, terminalValues(light, 'light'), 'tab 1 after Terminal Light');
		expectXtermColours(b.term, terminalValues(light, 'light'), 'tab 2 after Terminal Light');

		fireThemeChanged(resolvedTheme('app'));
		await settle();
		expectXtermColours(a.term, APP.light, 'tab 1 after Same as App');
		expectXtermColours(b.term, APP.light, 'tab 2 after Same as App');
	});

	it('Issue #970 周回2 B: アプリのモードの変化のあとに Terminal ▸ Dark を選び、ためていた rAF が遅れて走っても、xterm は dark の組のまま', async () => {
		staleRoot = true;
		themeAnswer = async () => resolvedTheme('app');
		document.documentElement.setAttribute('data-theme', 'dark');
		const { term } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThan(0));
		await settle();

		holdFrames = true;
		document.documentElement.setAttribute('data-theme', 'light'); // 当て直しの rAF がたまるかもしれない
		await microtasks();
		const dark = resolvedTheme('dark');
		fireThemeChanged(dark);
		await microtasks();
		holdFrames = false;
		flushFrames(); // 遅れて走る
		await settle();
		expectXtermColours(term, terminalValues(dark, 'dark'), 'Terminal Dark after a late animation frame');
	});

	// --- C: 表に戻ったときに当て直す --------------------------------------------------------------

	it('Issue #970 周回2 C: 窓が見えるようになったとき(visibilitychange → visible)、xterm を今の値で当て直す(Same as App)', async () => {
		themeAnswer = async () => resolvedTheme('app');
		document.documentElement.setAttribute('data-theme', 'dark');
		const { term } = await mountTerminal();
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThan(0));
		await settle();

		setVisibility('hidden');
		await settle();
		makeXtermStale(term);
		setVisibility('visible');
		await settle();
		flushFrames();
		await settle();
		expectXtermColours(term, APP.dark, 'Same as App after the window became visible');
	});

	it('Issue #970 周回2 C: 窓が見えるようになったとき(visibilitychange → visible)、xterm を今の値で当て直す(Terminal Dark)', async () => {
		const theme = resolvedTheme('dark');
		themeAnswer = async () => theme;
		document.documentElement.setAttribute('data-theme', 'light');
		const { term, root } = await mountTerminal();
		const values = terminalValues(theme, 'dark');
		await vi.waitFor(() => expect(rootOverrides(root)).toEqual(values));
		await settle();

		setVisibility('hidden');
		await settle();
		makeXtermStale(term);
		setVisibility('visible');
		await settle();
		flushFrames();
		await settle();
		expectXtermColours(term, values, 'Terminal Dark after the window became visible');
	});

	it('Issue #970 周回2 C: タブが前に来たとき(prop front が false → true)、xterm を今の値で当て直す', async () => {
		themeAnswer = async () => resolvedTheme('app');
		document.documentElement.setAttribute('data-theme', 'dark');
		const { term, rerender } = await mountWith({ front: false });
		await vi.waitFor(() => expect(calls('get_theme').length).toBeGreaterThan(0));
		await settle();

		makeXtermStale(term);
		await rerender({ front: true });
		await settle();
		flushFrames();
		await settle();
		expectXtermColours(term, APP.dark, 'Same as App after the tab came to the front');

		const dark = resolvedTheme('dark');
		fireThemeChanged(dark);
		await settle();
		await rerender({ front: false });
		await settle();
		makeXtermStale(term);
		await rerender({ front: true });
		await settle();
		flushFrames();
		await settle();
		expectXtermColours(term, terminalValues(dark, 'dark'), 'Terminal Dark after the tab came to the front again');
	});

	it('Issue #970 周回2 C: +page.svelte は terminal のタブにも tmux のタブにも front を渡す', () => {
		const page = readFileSync(resolve(REPO_ROOT, 'src/routes/+page.svelte'), 'utf8');
		const uses = [...page.matchAll(/<TerminalView\b[\s\S]*?\/>/g)].map((m) => m[0]);
		expect(uses.length, 'the page renders TerminalView for the terminal tab and the tmux tab').toBeGreaterThanOrEqual(2);
		const terminalTab = uses.find((u) => u.includes('folder={tab.content.folder}'));
		const tmuxTab = uses.find((u) => u.includes('tmux={'));
		expect(terminalTab, 'the TerminalView of the terminal tab').toBeDefined();
		expect(tmuxTab, 'the TerminalView of the tmux tab').toBeDefined();
		expect(terminalTab, 'the terminal tab passes front').toMatch(/\bfront=\{/);
		expect(tmuxTab, 'the tmux tab passes front').toMatch(/\bfront=\{/);
	});
});
