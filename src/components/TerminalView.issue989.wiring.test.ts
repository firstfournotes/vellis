/**
 * Issue #989(2026-12-10・severity::blocker)の受け入れテスト — 部品 `TerminalView.svelte` を **本物の xterm.js 6**(JSDOM)で動かす
 * (component プロジェクト)
 *
 * 症状(由谷報告): Vellis のターミナル(tmux のタブを含む)で Claude Code(`tui: fullscreen`・マウスの報告 `?1003h ?1006h`)を動かすと、
 * Command + C / Command + V でコピー・貼り付けができず、リンクなどの文字がまったく写せない。
 * 1. ドラッグの選択は Claude Code が受け、Claude Code は選んだ文字を OSC 52(`ESC ] 52 ; c ; <base64> BEL` または ST `ESC \` 終わり)で
 *    クリップボードへ書こうとする。Vellis は OSC 52 を受けていないので捨てられる
 * 2. (Issue の起票時の見立て)編集メニューの Copy(Command + C)が選択のないときにクリップボードを空で上書きする。→ 調べた結果
 *    誤り: xterm.js 6.0.0 は `hasSelection()` のときだけ写す。主な原因は 1(tmux が外へ送る sel の空の OSC 52 `ESC ] 52 ; ; <base64>`
 *    を Vellis が捨てていた。オーケストレーター 2026-12-10 に確定)。(D) は守りのテストだけを置く
 * 3. (由谷の試用の追加の報告)Claude Code の中で Option + ドラッグで選ぶと反転が出るが、Option を離して(ポインタを動かすと)反転が消え、
 *    写せない。xterm.js の SelectionService は `coreService.onUserInput` で選択を消し、マウスの報告(SGR の列)も user input 扱いなので、
 *    ドラッグの後のボタンなしの動きの報告で選択が消える
 *
 * ## 決めたこと(オーケストレーター 2026-12-10)
 * - (A) ターミナルの出力の OSC 52 の書き込みの指示(`52;<sel>;<base64>`。`<sel>` はどれでも)は、base64 → UTF-8 に戻して、Rust の
 *   command `terminal_set_clipboard`(引数 `{ text }`)で一般のクリップボードへ書く。`invoke` は `$lib/ipc` のもの
 * - (B) 読み出しの問い合わせ(データが `?`)には答えない: `terminal_set_clipboard` を呼ばず、`terminal_write` で何も返さない
 * - (C) 不正な base64・不正な UTF-8・空のデータは何もしない(純関数の細かい分は `src/lib/terminal-clipboard.issue989.acceptance.test.ts`)
 * - (D) copy イベント: xterm.js に選択がある(`hasSelection()`)ときは今まで通り選択の文字が `text/plain` に入る。選択がないときは
 *   クリップボードに触らない(`clipboardData.setData` を呼ばない)
 * - (E) xterm.js に選択があるあいだ、ボタンを押していないポインタの動きで選択を消さない(iTerm2 と同じ)。Command + C でその選択の
 *   文字が入る。クリック(ボタンを押す)やキーの入力では今まで通り消えてよい。ボタンなしの動きの報告をアプリに送るかは縛らない
 * - tmux のタブ(`tmux` を渡したとき)も同じ部品なので同じに動く
 *
 * ## 仕立て
 * `TerminalView.issue978.wiring.test.ts` と同じ: xterm.js の本体と Unicode 11 の addon は本物・fit / search / webgl は差し替え・
 * JSDOM に無い文字の寸法(1 セル 8 × 16 px)と padding だけを差し込む。xterm.js の `Terminal` は、本物を継いだ「作ったものを控える」
 * クラスに差し替える(中身は本物のまま。`select` / `hasSelection` / `getSelection` を外から使うため)。
 *
 * copy イベントは、JSDOM に `ClipboardEvent` が無いので、`copy` の `Event` に偽の `clipboardData`(`setData` / `clearData` を数える)を
 * 付けて、フォーカスのある xterm.js の textarea(`.xterm-helper-textarea`)で起こす(WKWebView の編集メニューの Copy と同じく、
 * フォーカスのある要素から泡立つ)。
 *
 * ## 実装が満たす口
 * - OSC 52 は xterm.js の `t.parser.registerOscHandler(52, …)` で受け、`decodeOsc52`(`src/lib/terminal.ts`)の答えが文字なら
 *   `invoke('terminal_set_clipboard', { text })` を 1 回呼ぶ(引数はちょうど `{ text }`)。`null` なら何も呼ばない。答えを
 *   `terminal_write` で返さない
 * - copy イベント(`.xterm` まで泡立つもの): xterm.js に選択があるときは選択の文字が `setData('text/plain', 選択の文字)` で 1 回入る
 *   (今の xterm.js のまま)。選択がないときは `setData` も `clearData` も呼ばない
 * - 選択があるあいだのボタンなしの `mousemove` では、xterm.js の選択が残る
 *
 * ## 実装前の見立て(赤の理由)
 * - (A) の群・(B)(C) の群: `terminal_set_clipboard` が一度も呼ばれない(未実装)→ `waitFor` が切れて赤。(B)(C) は「後ろに流した
 *   正しい書き込みが届くこと」で受け口が生きていることを確かめるので、同じ理由で赤
 * - (D) の 3 件(選択がない・選択の文字が入る・tmux のタブ): 今も緑(守り。直すときに壊してはいけないこと)
 * - (E) の「ボタンなしの動きで消えない」2 件: 動きの報告(`ESC[<35;…M`)が user input になって選択が消える → 赤。
 *   「クリックで消える」: 今も緑(守り)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * 1. (D) は守りだけ(オーケストレーター 2026-12-10)。WKWebView の copy の既定の動き(`preventDefault()` の有無・DOM の選択)は
 *    JSDOM で確かめられないので縛らない。選択の文字が空のとき(空のセルだけを選んだ)の扱いも縛らない
 * 2. Option + ドラッグ(E)は、ドラッグのイベントに `altKey` と `shiftKey` の両方を付ける。xterm.js は `Platform.isMac` のときだけ
 *    `altKey`(macOptionClickForcesSelection)で選択を強制し、それ以外は `shiftKey` で強制する。vitest の JSDOM では `process` が
 *    あるので xterm.js は自分を Node と見て isMac が偽になる。両方を付ければ実機(Mac・Option)とテスト(Shift)の両方で同じ道を通る。
 *    ドラッグの後の動きとクリックには修飾を付けない
 * 3. (E) で「消えてよい」とされたキーの入力は、今まで通りの守りとして固定しない(頼まれたのはクリックの 1 件)
 * 4. OSC 52 の大きさの上限・セッションが終わった後の OSC 52・`terminal_set_clipboard` が失敗したときの扱いは縛らない
 * 5. 出力を 2 つのかたまりに分けて流す形(Rust は出力をまとめて送るので、OSC 52 がかたまりの境で切れうる)を 1 件足した
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import type { Terminal as XtermTerminal } from '@xterm/xterm';

// 本物の xterm.js を読み込んで開くので、既定の 5 秒より長く待つ
vi.setConfig({ testTimeout: 20_000 });

// ---------------------------------------------------------------------------
// xterm.js: 本体(作ったものを控えるだけの子クラス)と Unicode 11 の addon は本物。fit / search / webgl だけ差し替える
// ---------------------------------------------------------------------------

const captured = vi.hoisted(() => ({ terminals: [] as unknown[] }));

vi.mock('@xterm/xterm', async (importOriginal) => {
	const real = await importOriginal<typeof import('@xterm/xterm')>();
	class CapturingTerminal extends real.Terminal {
		constructor(...args: ConstructorParameters<typeof real.Terminal>) {
			super(...args);
			captured.terminals.push(this);
		}
	}
	return { ...real, Terminal: CapturingTerminal };
});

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

vi.mock('@xterm/addon-fit', () => ({ FitAddon: MockFitAddon }));
vi.mock('@xterm/addon-search', () => ({ SearchAddon: MockSearchAddon }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: MockWebglAddon }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

// ---------------------------------------------------------------------------
// Tauri のモック(TerminalView.issue978.wiring.test.ts と同じ形)
// ---------------------------------------------------------------------------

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

type Started = { id: number; notice: string | null; baseDir?: string | null; home?: string | null; hostName?: string };
const ROOT = 'file:///Users/a/notes';
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>): Promise<unknown> => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null, baseDir: '/Users/a/notes', home: '/Users/a', hostName: 'mac.local' } satisfies Started;
	if (cmd === 'tmux_open') return { id: 9, notice: null, baseDir: null, home: '/Users/a', hostName: 'mac.local' } satisfies Started;
	if (cmd === 'tmux_pane_path') return '/Users/a/notes';
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';

// ---------------------------------------------------------------------------
// 画面と OSC 52 の列
// ---------------------------------------------------------------------------

/** 見えている字(行ごと)。1 行目の頭の 7 字 `copy me` を選ぶ。 */
const APP_ROWS = ['copy me please', '⏺ Claude Code の画面', 'https://example.com/vellis-989', 'plain words'];
/** Claude Code と同じ条件: 代替画面に入り、画面を描いてから any-event と SGR のマウスの報告を有効にする。 */
const TUI_SCREEN = `\x1b[?1049h\x1b[H\x1b[2J${APP_ROWS.join('\r\n')}\x1b[?1003h\x1b[?1006h`;
/** ふつうのシェルの出力(マウスの報告なし)。 */
const SHELL_SCREEN = `${APP_ROWS.join('\r\n')}\r\n`;

const BEL = '\x07';
const ST = '\x1b\\';

/** 文字 → UTF-8 → base64。 */
function b64(text: string): string {
	return Buffer.from(text, 'utf8').toString('base64');
}

/** OSC 52 の書き込みの指示(`ESC ] 52 ; sel ; base64` + 終わり)。 */
function osc52(text: string, sel = 'c', end: string = BEL): string {
	return `\x1b]52;${sel};${b64(text)}${end}`;
}

// ---------------------------------------------------------------------------
// JSDOM の仕立て: 文字の寸法だけを差し込む(1 セル = 8 × 16 px)— issue978 と同じ
// ---------------------------------------------------------------------------

const CELL_W = 8;
const CELL_H = 16;
let restoreLayout: (() => void) | null = null;

function stubLayout(): () => void {
	const proto = HTMLElement.prototype;
	const width = Object.getOwnPropertyDescriptor(proto, 'offsetWidth');
	const height = Object.getOwnPropertyDescriptor(proto, 'offsetHeight');
	Object.defineProperty(proto, 'offsetWidth', {
		configurable: true,
		get(this: HTMLElement) {
			return CELL_W * Math.max(1, (this.textContent ?? '').length);
		},
	});
	Object.defineProperty(proto, 'offsetHeight', { configurable: true, get: () => CELL_H });
	return () => {
		if (width) Object.defineProperty(proto, 'offsetWidth', width);
		if (height) Object.defineProperty(proto, 'offsetHeight', height);
	};
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function calls(cmd: string): Array<Record<string, unknown> | undefined> {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function settle(ms = 60) {
	await new Promise((r) => setTimeout(r, ms));
}

function ackedBytes(): number {
	return calls('terminal_ack').reduce((sum, args) => sum + Number(args?.bytes ?? 0), 0);
}

/** `from` 件目より後の `terminal_write`(アプリへの入力)を 1 つの文字列に。 */
function writtenSince(from: number): string {
	return calls('terminal_write')
		.slice(from)
		.map((args) => String.fromCharCode(...((args?.data as number[] | undefined) ?? [])))
		.join('');
}

interface Mounted {
	host: HTMLElement;
	xterm: HTMLElement;
	term: XtermTerminal;
	/** 端末の出力として `text` を流し(1 つのかたまり)、xterm.js が読み終えるまで待つ。 */
	feed(text: string): Promise<void>;
}

async function mount(props: Record<string, unknown> = {}): Promise<Mounted> {
	const onStarted = vi.fn();
	const startCmd = props.tmux ? 'tmux_open' : 'terminal_spawn';
	const before = captured.terminals.length;
	const result = render(TerminalView, { props: { onStarted, onOpenLink: vi.fn(), rootUri: ROOT, ...props } as never });
	await vi.waitFor(() => expect(calls(startCmd)).toHaveLength(1), { timeout: 15_000 });
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled(), { timeout: 5_000 });
	const xterm = result.container.querySelector<HTMLElement>('.xterm');
	expect(xterm, '本物の xterm.js が開いている(.xterm)').not.toBeNull();
	expect(captured.terminals.length, '仕立て: 部品が作った xterm.js の Terminal を控えた').toBe(before + 1);
	const term = captured.terminals[captured.terminals.length - 1] as XtermTerminal;
	const channel = calls(startCmd)[0]!.onOutput as FakeChannel<Uint8Array>;
	const encoder = new TextEncoder();
	return {
		host: result.container as HTMLElement,
		xterm: xterm!,
		term,
		async feed(text: string) {
			const bytes = encoder.encode(text);
			const want = ackedBytes() + bytes.length;
			channel.onmessage(bytes);
			await vi.waitFor(() => expect(ackedBytes()).toBeGreaterThanOrEqual(want), { timeout: 5_000 });
		},
	};
}

/** 偽の TUI(Claude Code の形: 代替画面・マウスの報告あり)を出した端末。 */
async function mountTui(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(TUI_SCREEN);
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: ?1003h の後、xterm.js がマウスの報告を有効にしている').toBe(true);
	return m;
}

/** ふつうのシェルの出力を出した端末。 */
async function mountShell(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(SHELL_SCREEN);
	return m;
}

const TMUX = { tmux: { session: 'notes', detachOthers: false }, front: true };

/** `terminal_set_clipboard` の呼び出し(引数)の並び。 */
function clipboardWrites(): Array<Record<string, unknown> | undefined> {
	return calls('terminal_set_clipboard');
}

/** `n` 件の `terminal_set_clipboard` が届くまで待ち、少し置いてから並びを返す(後から余分に届かないことも見る)。 */
async function waitForClipboardWrites(n: number): Promise<Array<Record<string, unknown> | undefined>> {
	await vi.waitFor(() => expect(clipboardWrites().length).toBeGreaterThanOrEqual(n), { timeout: 3_000 });
	await settle();
	return clipboardWrites();
}

/** xterm.js の入力の textarea(編集メニューの Copy の copy イベントは、フォーカスのあるここから泡立つ)。 */
function helperTextarea(m: Mounted): HTMLTextAreaElement {
	const textarea = m.xterm.querySelector<HTMLTextAreaElement>('textarea.xterm-helper-textarea');
	expect(textarea, '仕立て: xterm.js の textarea').not.toBeNull();
	return textarea!;
}

interface CopyResult {
	setData: ReturnType<typeof vi.fn>;
	clearData: ReturnType<typeof vi.fn>;
	defaultPrevented: boolean;
}

/** フォーカスのある textarea で copy イベントを起こす(偽の clipboardData つき)。 */
function fireCopy(m: Mounted): CopyResult {
	const textarea = helperTextarea(m);
	m.term.focus();
	textarea.focus();
	expect(document.activeElement, '仕立て: フォーカスは xterm.js の textarea').toBe(textarea);
	const setData = vi.fn();
	const clearData = vi.fn();
	const event = new Event('copy', { bubbles: true, cancelable: true, composed: true });
	Object.defineProperty(event, 'clipboardData', {
		value: { setData, clearData, getData: () => '', types: [] as string[], items: [], files: [] },
	});
	textarea.dispatchEvent(event);
	return { setData, clearData, defaultPrevented: event.defaultPrevented };
}

/** クリップボードに触っていない: `setData` も `clearData` も呼ばない。 */
function expectUntouched(r: CopyResult) {
	expect(r.setData, 'setData を呼ばない').not.toHaveBeenCalled();
	expect(r.clearData, 'clearData を呼ばない').not.toHaveBeenCalled();
}

/** 選択の文字がちょうど `text/plain` に 1 回入った。 */
function expectCopied(r: CopyResult, text: string) {
	expect(r.setData).toHaveBeenCalledTimes(1);
	expect(r.setData).toHaveBeenCalledWith('text/plain', text);
	expect(r.defaultPrevented, '選択の文字を入れたときは既定の動きを止める').toBe(true);
}

// ---------------------------------------------------------------------------
// マウスの合成(issue978 の clickCell と同じ考え方: ブラウザが出す順に)
// ---------------------------------------------------------------------------

type Mods = { altKey?: boolean; shiftKey?: boolean; metaKey?: boolean };

/** 画面の行の要素(本物のマウスは行の要素に当たる)。 */
function rowTarget(m: Mounted, row: number): Element {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
	return screen!.querySelector('.xterm-rows')?.children[row] ?? screen!;
}

function fire(target: Element, type: string, at: { clientX: number; clientY: number }, init: MouseEventInit & Mods & { detail?: number }) {
	const base = { bubbles: true, cancelable: true, composed: true, ...at, ...init };
	if (type.startsWith('pointer')) {
		if (typeof PointerEvent !== 'function') return true;
		return target.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
	}
	return target.dispatchEvent(new MouseEvent(type, base));
}

/** セルの境目(左の辺)の位置。xterm.js の選択は近い方の境目に寄る。 */
function edge(col: number, row: number) {
	return { clientX: col * CELL_W, clientY: row * CELL_H + CELL_H / 2 };
}

/** セルの真ん中。 */
function center(col: number, row: number) {
	return { clientX: col * CELL_W + CELL_W / 2, clientY: row * CELL_H + CELL_H / 2 };
}

/**
 * Option + ドラッグ(行 `row` の `fromCol` の境目から `toCol` の境目まで)。xterm.js の選択を強制する修飾は、Mac では Option(altKey)・
 * ほかでは Shift なので、両方を付ける(判断の記録 2)。
 */
function optionDrag(m: Mounted, row: number, fromCol: number, toCol: number): void {
	const target = rowTarget(m, row);
	const mods = { altKey: true, shiftKey: true };
	const start = edge(fromCol, row);
	fire(target, 'pointermove', start, { ...mods, button: -1, buttons: 0 });
	fire(target, 'mousemove', start, { ...mods, button: 0, buttons: 0 });
	const compat = fire(target, 'pointerdown', start, { ...mods, button: 0, buttons: 1 });
	if (compat) fire(target, 'mousedown', start, { ...mods, button: 0, buttons: 1, detail: 1 });
	for (let col = fromCol + 1; col <= toCol; col++) {
		fire(target, 'pointermove', edge(col, row), { ...mods, button: -1, buttons: 1 });
		fire(target, 'mousemove', edge(col, row), { ...mods, button: 0, buttons: 1 });
	}
	const end = edge(toCol, row);
	fire(target, 'pointerup', end, { ...mods, button: 0, buttons: 0 });
	if (compat) fire(target, 'mouseup', end, { ...mods, button: 0, buttons: 0, detail: 1 });
}

/** ボタンを押していないポインタの動き(修飾なし)。セル(col, row)の真ん中へ。 */
function hover(m: Mounted, col: number, row: number): void {
	const target = rowTarget(m, row);
	fire(target, 'pointermove', center(col, row), { button: -1, buttons: 0 });
	fire(target, 'mousemove', center(col, row), { button: 0, buttons: 0 });
}

/** 修飾なしの主ボタンの 1 回のクリック(動いてから押す・離す)。 */
function click(m: Mounted, col: number, row: number): void {
	const target = rowTarget(m, row);
	const at = center(col, row);
	fire(target, 'pointermove', at, { button: -1, buttons: 0 });
	fire(target, 'mousemove', at, { button: 0, buttons: 0 });
	const compat = fire(target, 'pointerdown', at, { button: 0, buttons: 1 });
	if (compat) fire(target, 'mousedown', at, { button: 0, buttons: 1, detail: 1 });
	fire(target, 'pointerup', at, { button: 0, buttons: 0 });
	if (compat) fire(target, 'mouseup', at, { button: 0, buttons: 0, detail: 1 });
	fire(target, 'click', at, { button: 0, buttons: 0, detail: 1 });
}

beforeEach(() => {
	invoke.mockClear();
	restoreLayout = stubLayout();
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		() => ({ getPropertyValue: (name: string) => (name.startsWith('padding') ? '0px' : '') }) as unknown as CSSStyleDeclaration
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
	restoreLayout?.();
	restoreLayout = null;
});

// ---------------------------------------------------------------------------
// (A) OSC 52 の書き込みの指示 → terminal_set_clipboard({ text })
// ---------------------------------------------------------------------------

describe('Issue #989 (A) 症状 1: 出力の OSC 52 の書き込みの指示は、戻した文字で terminal_set_clipboard({ text }) を 1 回呼ぶ', () => {
	it('Claude Code の形(マウスの報告あり・BEL 終わり・sel = c): URL が 1 回、ちょうど { text } で書かれる', async () => {
		const m = await mountTui();
		const text = 'https://example.com/vellis-989?q=1&r=2#frag';
		await m.feed(osc52(text, 'c', BEL));
		expect(await waitForClipboardWrites(1)).toEqual([{ text }]);
	});

	it('ST(ESC \\)終わりでも同じ: 日本語(UTF-8 の多バイト)と絵文字がそのまま書かれる', async () => {
		const m = await mountTui();
		const text = '日本語のリンク https://ja.wikipedia.org/wiki/端末 👍🏽';
		await m.feed(osc52(text, 'c', ST));
		expect(await waitForClipboardWrites(1)).toEqual([{ text }]);
	});

	it('改行入りの文字は改行ごと書かれる', async () => {
		const m = await mountTui();
		const text = '⏺ 結果:\n  line 1\n  line 2\n';
		await m.feed(osc52(text));
		expect(await waitForClipboardWrites(1)).toEqual([{ text }]);
	});

	it('sel が空・p・s・0 でも書き込みとして受ける(届いた順に 1 回ずつ)', async () => {
		const m = await mountTui();
		await m.feed(`${osc52('empty-sel', '')}${osc52('primary', 'p', ST)}${osc52('select', 's')}${osc52('cut0', '0', ST)}`);
		expect(await waitForClipboardWrites(4)).toEqual([{ text: 'empty-sel' }, { text: 'primary' }, { text: 'select' }, { text: 'cut0' }]);
	});

	it('前後のふつうの出力に挟まれても、2 回の書き込みは 2 回・順に呼ばれる', async () => {
		const m = await mountTui();
		await m.feed(`before ${osc52('first')} middle ${osc52('second', 'c', ST)} after`);
		expect(await waitForClipboardWrites(2)).toEqual([{ text: 'first' }, { text: 'second' }]);
	});

	it('出力の 2 つのかたまりの境で切れた OSC 52 も、つないだ 1 回として書かれる', async () => {
		const m = await mountTui();
		const text = 'split across two chunks: 分かれた出力';
		const seq = osc52(text);
		const cut = Math.floor(seq.length / 2);
		await m.feed(seq.slice(0, cut));
		await settle();
		expect(clipboardWrites(), '前半だけではまだ書かない').toEqual([]);
		await m.feed(seq.slice(cut));
		expect(await waitForClipboardWrites(1)).toEqual([{ text }]);
	});

	it('ふつうのシェル(マウスの報告なし)の出力の OSC 52 も書かれる(printf で出した形)', async () => {
		const m = await mountShell();
		await m.feed(`${osc52('from the shell')}\r\n$ `);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'from the shell' }]);
	});

	it('tmux のタブ: BEL 終わりと ST 終わりの OSC 52 が順に書かれる', async () => {
		const m = await mountTui(TMUX);
		await m.feed(`${osc52('tmux BEL https://example.com/t')}${osc52('tmux ST 日本語', 'c', ST)}`);
		expect(await waitForClipboardWrites(2)).toEqual([{ text: 'tmux BEL https://example.com/t' }, { text: 'tmux ST 日本語' }]);
	});
});

// ---------------------------------------------------------------------------
// (B)(C) 読み出しの問い合わせ・不正なもの・空のもの
// ---------------------------------------------------------------------------

describe('Issue #989 (B) 読み出しの問い合わせ(?)には答えない', () => {
	it('52;c;? では terminal_set_clipboard を呼ばず、terminal_write で何も返さない(後ろの書き込みは 1 回だけ届く)', async () => {
		const m = await mountTui();
		const mark = calls('terminal_write').length;
		await m.feed(`\x1b]52;c;?${BEL}`);
		await m.feed(`\x1b]52;;?${ST}`);
		await m.feed(osc52('after the query'));
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'after the query' }]);
		expect(writtenSince(mark), 'クリップボードの中身もほかの答えも端末のプログラムに渡さない').toBe('');
	});

	it('tmux のタブでも同じ: ? には答えない', async () => {
		const m = await mountTui(TMUX);
		const mark = calls('terminal_write').length;
		await m.feed(`\x1b]52;c;?${ST}`);
		await m.feed(osc52('tmux after the query'));
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'tmux after the query' }]);
		expect(writtenSince(mark)).toBe('');
	});
});

describe('Issue #989 (C) 不正な base64・不正な UTF-8・空のデータは何もしない', () => {
	it('どれも terminal_set_clipboard を呼ばない(空で上書きもしない)。後ろの正しい書き込みだけが 1 回届く', async () => {
		const m = await mountTui();
		const mark = calls('terminal_write').length;
		await m.feed(`\x1b]52;c;@@@@${BEL}`); // 不正な base64
		await m.feed(`\x1b]52;c;${Buffer.from([0xff, 0xfe]).toString('base64')}${ST}`); // 不正な UTF-8
		await m.feed(`\x1b]52;c;${BEL}`); // 空のデータ
		await m.feed(osc52('the valid one'));
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'the valid one' }]);
		expect(writtenSince(mark)).toBe('');
	});
});

// ---------------------------------------------------------------------------
// (D) copy イベント(編集メニューの Copy・Command + C)
// ---------------------------------------------------------------------------

describe('Issue #989 (D) 守り: copy イベントは xterm.js の選択があるときだけその文字を入れ、ないときは setData を呼ばない', () => {
	it('選択がない(Claude Code の画面・マウスの報告あり): setData も clearData も呼ばない', async () => {
		const m = await mountTui();
		expect(m.term.hasSelection(), '仕立て: 選択はない').toBe(false);
		expectUntouched(fireCopy(m));
	});

	it('選択がある(Option + ドラッグに当たる term.select): 選択の文字が text/plain にちょうど 1 回入る', async () => {
		const m = await mountTui();
		m.term.select(0, 0, 7);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 7 字').toBe('copy me');
		expectCopied(fireCopy(m), 'copy me');
	});

	it('tmux のタブ: 選択なしは触らず、選択ありはその文字が入る', async () => {
		const m = await mountTui(TMUX);
		expectUntouched(fireCopy(m));
		m.term.select(0, 0, 4);
		expect(m.term.getSelection()).toBe('copy');
		expectCopied(fireCopy(m), 'copy');
	});
});

// ---------------------------------------------------------------------------
// (E) Option + ドラッグの選択は、ボタンなしのポインタの動きで消えない
// ---------------------------------------------------------------------------

describe('Issue #989 (E) マウスの報告が有効でも、Option + ドラッグの選択はボタンを押していないポインタの動きで消えない', () => {
	it('Claude Code の画面: Option + ドラッグで選び、修飾なしで何度か動かしても選択が残り、Command + C でその文字が入る', async () => {
		const m = await mountTui();
		optionDrag(m, 0, 0, 7);
		expect(m.term.hasSelection(), '仕立て: Option + ドラッグで xterm.js の選択ができた').toBe(true);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 7 字').toBe('copy me');
		// Option を離してポインタを動かす(別々のセルへ。ボタンは押していない)
		hover(m, 20, 1);
		hover(m, 21, 2);
		hover(m, 30, 3);
		hover(m, 5, 0);
		await settle();
		expect(m.term.hasSelection(), 'ボタンなしの動きでは選択を消さない').toBe(true);
		expect(m.term.getSelection()).toBe('copy me');
		expectCopied(fireCopy(m), 'copy me');
	});

	it('tmux のタブでも同じ: 動いても選択が残り、Command + C でその文字が入る', async () => {
		const m = await mountTui(TMUX);
		optionDrag(m, 0, 0, 4);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 4 字').toBe('copy');
		hover(m, 12, 1);
		hover(m, 13, 2);
		await settle();
		expect(m.term.hasSelection()).toBe(true);
		expectCopied(fireCopy(m), 'copy');
	});

	it('今まで通り: ボタンを押すクリック(修飾なし)で選択は消える', async () => {
		const m = await mountTui();
		optionDrag(m, 0, 0, 7);
		expect(m.term.getSelection(), '仕立て').toBe('copy me');
		click(m, 10, 3);
		await settle();
		expect(m.term.hasSelection(), 'クリックで選択が消える').toBe(false);
	});
});

// ---------------------------------------------------------------------------
// (E) の続き(/code-review の指摘 3・2026-12-11): screen の外(スクロールバー・fit が残す下と右の余白)での動き
// ---------------------------------------------------------------------------
//
// xterm.js 6 は、ボタンなしの動きの報告(any)を `.xterm` 要素のリスナー(bindMouse の `mousemove`)で送る。スクロールバーは
// `.xterm-scrollable-element` の中で `.xterm-screen` の隣にあり、余白の上の動きは `.xterm` 自身(または `.xterm-scrollable-element`)
// に当たるので、どちらも `.xterm-screen` を通らない。そこでのボタンなしの動きの報告が user input になって選択が消える。
//
// 期待(オーケストレーター 2026-12-11): マウスの報告が any で選択があるとき、`.xterm` の中のどこでの(screen の外を含む)ボタンなしの
// 動きでも、選択が消えず、動きの報告(SGR の 32 のビットの列)が terminal_write に送られない。選択が無いとき・ボタンを押した動きは今のまま
// 報告する(守り)。screen の上のリンクの hover は TerminalView.issue978.wiring.test.ts が守る。
//
// 赤の理由(実装前の見立て): 今の直しは `.xterm-screen` の mousemove だけを止めるので、screen の外の動きは `.xterm` のリスナーに届き、
// SGR `ESC[<35;…M` が terminal_write に送られて選択が消える。守りの 3 件は今も緑。
//
// 判断の記録(test-writer 2026-12-11):
// 1. 動きを出す要素は xterm.js 6 が JSDOM でも作る実際の要素: ① 縦のスクロールバー(`.xterm-scrollable-element > .scrollbar.vertical`)
//    ② その中のつまみ(`.slider`)③ `.xterm` 自身(右と下の余白)④ `.xterm-scrollable-element` 自身。位置は格子の右の外・下の外にとる
//    (JSDOM の getBoundingClientRect は 0 なので、clientX / clientY がそのまま screen からの位置になる)
// 2. screen の上(行の要素)も同じ表に入れて、「`.xterm` の中のどこでも」を 1 つの約束として見る(今も緑の行)
// 3. 動きの報告は「SGR の列で、ボタンの番号に 32 のビットが付いたもの」で数える(押す・離すは数えない)
// 4. ボタンを押した動きの守りは、選択のある所から screen を押して(選択はここで消えてよい)、ボタンを押したままスクロールバーへ
//    動かす形にした。押したままの動き(32 のビット・ボタン 0 → 番号 32)が送られることを見る

/** `.xterm` の中で `.xterm-screen` の外にある、xterm.js 6 が作る実際の要素。 */
function outsideScreenTargets(m: Mounted): Array<[string, Element]> {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	const scrollable = m.xterm.querySelector<HTMLElement>('.xterm-scrollable-element');
	const scrollbar = scrollable?.querySelector<HTMLElement>(':scope > .scrollbar.vertical') ?? null;
	const slider = scrollbar?.querySelector<HTMLElement>('.slider') ?? null;
	expect(screen, '仕立て: .xterm-screen').not.toBeNull();
	expect(scrollable, '仕立て: xterm.js 6 の .xterm-scrollable-element').not.toBeNull();
	expect(scrollbar, '仕立て: 縦のスクロールバー(.xterm-scrollable-element > .scrollbar.vertical)').not.toBeNull();
	const targets: Array<[string, Element]> = [
		['縦のスクロールバー', scrollbar!],
		['.xterm 自身(余白)', m.xterm],
		['.xterm-scrollable-element 自身', scrollable!],
	];
	if (slider) targets.splice(1, 0, ['スクロールバーのつまみ', slider]);
	for (const [label, el] of targets) {
		expect(screen!.contains(el), `仕立て: ${label} は .xterm-screen の外`).toBe(false);
		expect(m.xterm.contains(el), `仕立て: ${label} は .xterm の中`).toBe(true);
	}
	return targets;
}

/** 格子(80 × 24 の想定)の右の外・下の外の位置。 */
const RIGHT_OF_GRID = { clientX: 80 * CELL_W + 3, clientY: 1 * CELL_H + CELL_H / 2 };
const BELOW_GRID = { clientX: 10 * CELL_W + CELL_W / 2, clientY: 24 * CELL_H + 5 };

/** ボタンを押していない動きを `target` で(ブラウザが出す順に pointermove → mousemove)。 */
function hoverAt(target: Element, at: { clientX: number; clientY: number }): void {
	fire(target, 'pointermove', at, { button: -1, buttons: 0 });
	fire(target, 'mousemove', at, { button: 0, buttons: 0 });
}

/** `from` 件目より後の terminal_write の中の、SGR のマウスの列のボタンの番号の並び。 */
function sgrCodesSince(from: number): number[] {
	return [...writtenSince(from).matchAll(/\x1b\[<(\d+);\d+;\d+[Mm]/g)].map((match) => Number(match[1]));
}

/** 動きの報告(32 のビットの付いた SGR の列)の番号。 */
function motionCodesSince(from: number): number[] {
	return sgrCodesSince(from).filter((code) => (code & 32) !== 0);
}

describe('Issue #989 (E) 指摘 3: 選択があるとき、screen の外(スクロールバー・余白)でのボタンなしの動きでも選択は消えず、動きの報告も送らない', () => {
	it('Claude Code の画面: Option + ドラッグの後、スクロールバー・つまみ・.xterm の余白・scrollable の上を右と下へ動いても選択が残り、動きの報告は 0 件', async () => {
		const m = await mountTui();
		optionDrag(m, 0, 0, 7);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 7 字').toBe('copy me');
		const mark = calls('terminal_write').length;
		for (const [label, target] of outsideScreenTargets(m)) {
			hoverAt(target, RIGHT_OF_GRID);
			hoverAt(target, BELOW_GRID);
			await settle(20);
			expect(m.term.hasSelection(), `${label} の上の動きで選択を消さない`).toBe(true);
			expect(motionCodesSince(mark), `${label} の上の動きを報告しない`).toEqual([]);
		}
		expect(m.term.getSelection()).toBe('copy me');
		expectCopied(fireCopy(m), 'copy me');
	});

	it('screen の上から右へ、スクロールバーを越えて .xterm の余白まで続けて動いても(Option を離した後の実際の手の動き)、選択が残り、動きの報告は 0 件', async () => {
		const m = await mountTui();
		optionDrag(m, 0, 0, 7);
		const mark = calls('terminal_write').length;
		const targets = new Map(outsideScreenTargets(m));
		hover(m, 40, 0);
		hover(m, 79, 0);
		hoverAt(targets.get('縦のスクロールバー')!, RIGHT_OF_GRID);
		hoverAt(m.xterm, { clientX: 80 * CELL_W + 20, clientY: RIGHT_OF_GRID.clientY });
		hoverAt(m.xterm, BELOW_GRID);
		await settle();
		expect(m.term.hasSelection(), '選択を消さない').toBe(true);
		expect(m.term.getSelection()).toBe('copy me');
		expect(motionCodesSince(mark), '`.xterm` の中のどこでも動きの報告を送らない').toEqual([]);
		expectCopied(fireCopy(m), 'copy me');
	});

	it('tmux のタブでも同じ: スクロールバーと余白の上の動きで選択は消えず、動きの報告は 0 件', async () => {
		const m = await mountTui(TMUX);
		optionDrag(m, 0, 0, 4);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 4 字').toBe('copy');
		const mark = calls('terminal_write').length;
		for (const [label, target] of outsideScreenTargets(m)) {
			hoverAt(target, RIGHT_OF_GRID);
			hoverAt(target, BELOW_GRID);
			await settle(20);
			expect(m.term.hasSelection(), `${label} の上の動きで選択を消さない`).toBe(true);
		}
		expect(motionCodesSince(mark)).toEqual([]);
		expectCopied(fireCopy(m), 'copy');
	});
});

describe('Issue #989 (E) 指摘 3 の守り: 選択が無いとき・ボタンを押した動きは、screen の外でも今のまま報告する', () => {
	it('選択が無いとき: スクロールバーと .xterm の余白の上のボタンなしの動きは、動きの報告(32 のビット・ボタンなし = 35)として送る', async () => {
		const m = await mountTui();
		expect(m.term.hasSelection(), '仕立て: 選択はない').toBe(false);
		const targets = new Map(outsideScreenTargets(m));
		const mark = calls('terminal_write').length;
		hoverAt(targets.get('縦のスクロールバー')!, RIGHT_OF_GRID);
		await vi.waitFor(() => expect(motionCodesSince(mark)).toContain(35), { timeout: 3_000 });
		const mark2 = calls('terminal_write').length;
		hoverAt(m.xterm, BELOW_GRID);
		await vi.waitFor(() => expect(motionCodesSince(mark2)).toContain(35), { timeout: 3_000 });
	});

	it('ボタンを押した動き: 選択のある所で screen を押し、押したままスクロールバーへ動くと、押したままの動きの報告(32 のビット・左 = 32)を送る', async () => {
		const m = await mountTui();
		optionDrag(m, 0, 0, 7);
		expect(m.term.getSelection(), '仕立て').toBe('copy me');
		const targets = new Map(outsideScreenTargets(m));
		const mark = calls('terminal_write').length;
		const row = rowTarget(m, 2);
		const at = center(10, 2);
		fire(row, 'pointermove', at, { button: -1, buttons: 0 });
		fire(row, 'mousemove', at, { button: 0, buttons: 0 });
		const compat = fire(row, 'pointerdown', at, { button: 0, buttons: 1 });
		if (compat) fire(row, 'mousedown', at, { button: 0, buttons: 1, detail: 1 });
		const scrollbar = targets.get('縦のスクロールバー')!;
		fire(scrollbar, 'pointermove', RIGHT_OF_GRID, { button: -1, buttons: 1 });
		fire(scrollbar, 'mousemove', RIGHT_OF_GRID, { button: 0, buttons: 1 });
		fire(scrollbar, 'pointerup', RIGHT_OF_GRID, { button: 0, buttons: 0 });
		if (compat) fire(scrollbar, 'mouseup', RIGHT_OF_GRID, { button: 0, buttons: 0, detail: 1 });
		await vi.waitFor(() => expect(motionCodesSince(mark), '押したままの動きは報告する').toContain(32), { timeout: 3_000 });
		expect(sgrCodesSince(mark), '押す(0)も今のまま送る').toContain(0);
	});
});
