/**
 * Issue #989 の試用(2026-12-11)で分かった違いの受け入れテスト — 選ぶとクリップボードへ写す(iTerm2 の既定と同じ)
 * 部品 `TerminalView.svelte` を **本物の xterm.js 6**(JSDOM)で動かす(component プロジェクト)
 *
 * 試用で分かったこと(由谷・本物のマウスとキーで 24 通りを比べた): iTerm2 と Vellis の違いは 1 つだけ。Claude Code(マウスの報告
 * `?1003h ?1006h`)の中で Option + ドラッグすると、どちらも端末自身の選択になるが、iTerm2 は離した時点でクリップボードに写す
 * (「選ぶとクリップボードへ写す」が既定で入)。Vellis は Command + C を押すまで写さない。tmux のあり・なしとも同じ。
 *
 * ## 決めた直し(オーケストレーター 2026-12-11・iTerm2 の既定に合わせる)
 * 内蔵ターミナル(普通のタブと tmux のタブ)で、マウスで作った端末自身の選択(ドラッグ・Option + ドラッグ・ダブルクリックの語・
 * トリプルクリックの行)が、マウスのボタンを離した時点で空でなければ、その文字(xterm.js の `getSelection()`)を、Tauri の command
 * `terminal_set_clipboard`(`{ text }`)で 1 回、Mac のクリップボードへ写す。
 * - 写さないもの: 選択が空のとき(ただのクリック)・マウスの報告がアプリに渡ったドラッグ(端末自身の選択ができないとき)・
 *   ボタンを離していないあいだ(ドラッグの途中で何度も写さない)
 * - Command + C は今のまま使える(写すのが 2 回になってもよいが、Command + C の動きは変えない)
 * - 既存の OSC 52 の書き込みと同じ command を使う(新しい command を足さない)
 *
 * ## 仕立て
 * `TerminalView.issue989.wiring.test.ts` と同じ: xterm.js の本体と Unicode 11 の addon は本物・fit / search / webgl は差し替え・
 * JSDOM に無い文字の寸法(1 セル 8 × 16 px)と padding だけを差し込む。xterm.js の `Terminal` は、本物を継いだ「作ったものを控える」
 * クラスに差し替える(`hasSelection` / `getSelection` / `select` を外から使うため)。マウスはブラウザが出す順(pointer → mouse)で
 * 行の要素に起こす。xterm.js の選択は mousedown を `.xterm-screen` で受け、動きと離すのを document で受ける。
 *
 * ## 実装が満たす口
 * - マウスのボタンを離した(mouseup。document まで泡立つもの)後、xterm.js の選択が空でなければ、
 *   `invoke('terminal_set_clipboard', { text: term.getSelection() })` を 1 回呼ぶ(引数はちょうど `{ text }`)
 * - 押して動かしているあいだは呼ばない。選択が空・選択が無い(アプリへ報告されたドラッグ)ときは呼ばない
 * - マウスによらない選択(検索の一致を選ぶ `term.select`)では呼ばない
 * - copy イベント(Command + C)は今のまま: 選択の文字が `text/plain` に 1 回入る
 *
 * ## 実装前の見立て(赤の理由)
 * - 「離した時点で 1 回」の群(ふつうのシェルのドラッグ・外で離す・ダブルクリック・トリプルクリック・tmux のタブ・
 *   Claude Code の Option + ドラッグ・tmux のタブの Option + ドラッグ・Command + C の守りの前置き): `terminal_set_clipboard` が
 *   一度も呼ばれない(未実装)→ `waitFor` が切れて赤。各テストの「仕立て」の確かめ(xterm.js の選択がその文字になること)は今も通る
 * - 守りの群(ただのクリック・アプリへ報告されたドラッグ・プログラムでの選択): 今も緑(直すときに壊してはいけないこと)
 *
 * ## 判断の記録(test-writer 2026-12-11)
 * 1. トリプルクリックは、本物のブラウザと同じく 1 回目・2 回目・3 回目の押す(detail = 1・2・3)を続けて起こす。2 回目を離した時点で
 *    語が、3 回目を離した時点で行が写る(離すごとに 1 回ずつ・計 2 回)とした。「トリプルクリックで 1 回だけ」は、2 回目を離した時点で
 *    3 回目が来るかを知りえないので、iTerm2 と同じく離すごとに写す形を選んだ
 * 2. ダブルクリックの語は URL の行で見る(試用の主な使い道はリンクを写すこと)。xterm.js 6 の既定の `wordSeparator`
 *    (` ()[]{}',"`)に `:` と `/` は入らないので、URL がまるごと 1 語になる
 * 3. 「離した時点」は、端末の外(document.body)で離したときも含める(xterm.js の選択も document で離すのを受ける・iTerm2 も窓の外で
 *    離して写す)。行の端を越えて手が外へ出るのはよくある動きなので 1 件足した
 * 4. 守りに「マウスによらない選択(`term.select`。検索の一致を選ぶ SearchAddon と同じ口)では写さない」を足した。「マウスで作った
 *    選択」に限る基準の裏返しで、選択の変化(`onSelectionChange`)で写す実装だと検索のたびにクリップボードが上書きされるため
 * 5. 「途中で写さない」は、押して動かした後(選択ができたことを仕立てで確かめてから)150 ms 置いて 0 回を見る
 * 6. 0 回の確かめは 150 ms 置いてから見る(非同期に呼ぶ実装でも、遅れて届くものを取りこぼさない)
 * 7. Option + ドラッグは既存のテストと同じく `altKey` と `shiftKey` の両方を付ける(JSDOM の xterm.js は自分を Mac と見ないので、
 *    Shift で選択を強制する道を通る。既存の判断の記録 2 と同じ)
 * 8. Command + C の守りは、写した後(1 回目の `terminal_set_clipboard` を待ってから)に copy イベントを起こし、選択の文字が入ることを
 *    見る。Command + C の後の `terminal_set_clipboard` の回数は縛らない(2 回になってもよい)
 * 9. ダブル・トリプルクリックの押すと押すのあいだに 100 ms 空ける(本物の手と同じ)。間を空けずに続けると、離した後に少し遅らせて
 *    選択を読む実装(それ自体は正しい)が、次の押すで変わった選択を前の離すの分として写し、2 回に数えてしまう(仮の実装で確かめた)
 * 10. 端末の選択の前置き(各テストの「仕立て」)は、実装の前でも通ることを確かめた。後半(写した後の守り・3 回目の行・Command + C)は、
 *    テストの中だけに置いた仮の「離したら写す」で一度通し、仕立てとして成り立つことを確かめてから消した(製品のコードは変えていない)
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
// Tauri のモック(TerminalView.issue989.wiring.test.ts と同じ形)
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
// 画面
// ---------------------------------------------------------------------------

/** 見えている字(行ごと)。1 行目の頭の 7 字 `copy me`・3 行目の URL を選ぶ。 */
const URL_ROW = 2;
const URL_TEXT = 'https://example.com/vellis-989';
const APP_ROWS = ['copy me please', '⏺ Claude Code の画面', URL_TEXT, 'plain words'];
/** Claude Code と同じ条件: 代替画面に入り、画面を描いてから any-event と SGR のマウスの報告を有効にする。 */
const TUI_SCREEN = `\x1b[?1049h\x1b[H\x1b[2J${APP_ROWS.join('\r\n')}\x1b[?1003h\x1b[?1006h`;
/** ふつうのシェルの出力(マウスの報告なし)。 */
const SHELL_SCREEN = `${APP_ROWS.join('\r\n')}\r\n`;

// ---------------------------------------------------------------------------
// JSDOM の仕立て: 文字の寸法だけを差し込む(1 セル = 8 × 16 px)— issue978・issue989 と同じ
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

/** 「0 回」を見る前に置く時間(非同期に呼ぶ実装の遅れて届くものも取りこぼさない・判断の記録 6)。 */
const QUIET_MS = 150;

/**
 * ダブル・トリプルクリックの押すと押すのあいだ(本物の手でも 100 ms ほどは空く)。離した直後に選択を読まず、少し遅らせて読む
 * 実装でも、次の押すの選択を前の離すの分として読まないように空ける(判断の記録 9)。
 */
const CLICK_GAP_MS = 100;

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

/** `from` 件目より後の terminal_write の中の、SGR のマウスの列(ボタンの番号と押す M / 離す m)。 */
function sgrSince(from: number): Array<{ code: number; final: string }> {
	return [...writtenSince(from).matchAll(/\x1b\[<(\d+);\d+;\d+([Mm])/g)].map((match) => ({ code: Number(match[1]), final: match[2] }));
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

/** 偽の TUI(Claude Code の形: 代替画面・マウスの報告 any)を出した端末。 */
async function mountTui(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(TUI_SCREEN);
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: ?1003h の後、xterm.js がマウスの報告を有効にしている').toBe(true);
	expect(m.term.modes.mouseTrackingMode, '仕立て: マウスの報告は any').toBe('any');
	return m;
}

/** ふつうのシェルの出力を出した端末(マウスの報告なし)。 */
async function mountShell(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(SHELL_SCREEN);
	expect(m.term.modes.mouseTrackingMode, '仕立て: マウスの報告なし').toBe('none');
	return m;
}

const TMUX = { tmux: { session: 'notes', detachOthers: false }, front: true };

/** `terminal_set_clipboard` の呼び出し(引数)の並び。 */
function clipboardWrites(): Array<Record<string, unknown> | undefined> {
	return calls('terminal_set_clipboard');
}

/** `n` 件の `terminal_set_clipboard` が届くまで待ち、少し置いてから並びを返す(後から余分に届かないことも見る)。 */
async function waitForClipboardWrites(n: number): Promise<Array<Record<string, unknown> | undefined>> {
	await vi.waitFor(() => expect(clipboardWrites().length, `terminal_set_clipboard が ${n} 回届く`).toBeGreaterThanOrEqual(n), { timeout: 3_000 });
	await settle(QUIET_MS);
	return clipboardWrites();
}

/** 少し置いてから `terminal_set_clipboard` の並びを返す(「増えない」を見るため)。 */
async function clipboardWritesAfterQuiet(): Promise<Array<Record<string, unknown> | undefined>> {
	await settle(QUIET_MS);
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

/** フォーカスのある textarea で copy イベントを起こす(偽の clipboardData つき)— issue989 の (D) と同じ見方。 */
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

/** 選択の文字がちょうど `text/plain` に 1 回入った。 */
function expectCopied(r: CopyResult, text: string) {
	expect(r.setData).toHaveBeenCalledTimes(1);
	expect(r.setData).toHaveBeenCalledWith('text/plain', text);
	expect(r.defaultPrevented, '選択の文字を入れたときは既定の動きを止める').toBe(true);
}

// ---------------------------------------------------------------------------
// マウスの合成(ブラウザが出す順に pointer → mouse)
// ---------------------------------------------------------------------------

type Mods = { altKey?: boolean; shiftKey?: boolean; metaKey?: boolean };
type At = { clientX: number; clientY: number };

/** Option + ドラッグの修飾(Mac は Option・JSDOM の xterm.js は Shift で選択を強制する。判断の記録 7)。 */
const OPTION: Mods = { altKey: true, shiftKey: true };

/** 画面の行の要素(本物のマウスは行の要素に当たる)。 */
function rowTarget(m: Mounted, row: number): Element {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
	return screen!.querySelector('.xterm-rows')?.children[row] ?? screen!;
}

function fire(target: Element, type: string, at: At, init: MouseEventInit & Mods & { detail?: number }) {
	const base = { bubbles: true, cancelable: true, composed: true, ...at, ...init };
	if (type.startsWith('pointer')) {
		if (typeof PointerEvent !== 'function') return true;
		return target.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
	}
	return target.dispatchEvent(new MouseEvent(type, base));
}

/** セルの境目(左の辺)の位置。xterm.js の選択は近い方の境目に寄る。 */
function edge(col: number, row: number): At {
	return { clientX: col * CELL_W, clientY: row * CELL_H + CELL_H / 2 };
}

/** セルの真ん中。 */
function center(col: number, row: number): At {
	return { clientX: col * CELL_W + CELL_W / 2, clientY: row * CELL_H + CELL_H / 2 };
}

/**
 * 押して動かす(行 `row` の `fromCol` の境目で押し、`toCol` の境目まで 1 セルずつ動かす)。まだ離さない。
 * 返す `release` で離す(既定は最後の位置の行の要素。`target` を渡すとそこで離す)。
 */
function pressAndDrag(m: Mounted, row: number, fromCol: number, toCol: number, mods: Mods = {}): { release: (target?: Element) => void } {
	const target = rowTarget(m, row);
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
	return {
		release(at: Element = target) {
			fire(at, 'pointerup', end, { ...mods, button: 0, buttons: 0 });
			if (compat) fire(at, 'mouseup', end, { ...mods, button: 0, buttons: 0, detail: 1 });
		},
	};
}

/** 押して動かして離す。 */
function drag(m: Mounted, row: number, fromCol: number, toCol: number, mods: Mods = {}): void {
	pressAndDrag(m, row, fromCol, toCol, mods).release();
}

/** ボタンを押していないポインタの動き(修飾なし)。セル(col, row)の真ん中へ。 */
function hover(m: Mounted, col: number, row: number): void {
	const target = rowTarget(m, row);
	fire(target, 'pointermove', center(col, row), { button: -1, buttons: 0 });
	fire(target, 'mousemove', center(col, row), { button: 0, buttons: 0 });
}

/**
 * 主ボタンの 1 回の押して離す(動かさない)。`detail` は続けて押した回数(1 = クリック・2 = ダブルクリックの 2 回目・
 * 3 = トリプルクリックの 3 回目)。ブラウザと同じく、押す前に動き、離した後に click(2 回目は dblclick も)が来る。
 */
function clickAt(m: Mounted, col: number, row: number, detail = 1, mods: Mods = {}): void {
	const target = rowTarget(m, row);
	const at = center(col, row);
	if (detail === 1) {
		fire(target, 'pointermove', at, { ...mods, button: -1, buttons: 0 });
		fire(target, 'mousemove', at, { ...mods, button: 0, buttons: 0 });
	}
	const compat = fire(target, 'pointerdown', at, { ...mods, button: 0, buttons: 1 });
	if (compat) fire(target, 'mousedown', at, { ...mods, button: 0, buttons: 1, detail });
	fire(target, 'pointerup', at, { ...mods, button: 0, buttons: 0 });
	if (compat) fire(target, 'mouseup', at, { ...mods, button: 0, buttons: 0, detail });
	fire(target, 'click', at, { ...mods, button: 0, buttons: 0, detail });
	if (detail === 2) fire(target, 'dblclick', at, { ...mods, button: 0, buttons: 0, detail });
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
// (F-1) マウスの報告なし(ふつうのシェル): ドラッグ・ダブルクリック・トリプルクリックの選択を、離した時点で写す
// ---------------------------------------------------------------------------

describe('Issue #989 (F-1) 選ぶとクリップボードへ写す: マウスの報告なし(ふつうのシェル)', () => {
	it('ドラッグ: 押して動かしているあいだは 0 回、離した時点で選んだ文字が terminal_set_clipboard({ text }) で 1 回', async () => {
		const m = await mountShell();
		const dragging = pressAndDrag(m, 0, 0, 7);
		expect(m.term.getSelection(), '仕立て: 動かしているあいだに 1 行目の頭の 7 字が選ばれている').toBe('copy me');
		expect(await clipboardWritesAfterQuiet(), 'ボタンを離すまでは写さない').toEqual([]);
		dragging.release();
		expect(m.term.getSelection(), '仕立て: 離した後も選択が残る').toBe('copy me');
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
	});

	it('ドラッグして端末の外(document.body)で離しても、離した時点で 1 回写す', async () => {
		const m = await mountShell();
		const dragging = pressAndDrag(m, 0, 0, 7);
		expect(await clipboardWritesAfterQuiet(), 'ボタンを離すまでは写さない').toEqual([]);
		dragging.release(document.body);
		expect(m.term.getSelection(), '仕立て: 外で離しても選択は残る').toBe('copy me');
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
	});

	it('ダブルクリック: 1 回目を離した時点では写さず(選択が空)、2 回目を離した時点で語(URL)が 1 回写る', async () => {
		const m = await mountShell();
		clickAt(m, 5, URL_ROW, 1);
		expect(m.term.hasSelection(), '仕立て: 1 回目のクリックでは選択は空').toBe(false);
		expect(await clipboardWritesAfterQuiet(), '1 回目(選択が空)は写さない').toEqual([]);
		clickAt(m, 5, URL_ROW, 2);
		expect(m.term.getSelection(), '仕立て: ダブルクリックで URL がまるごと 1 語として選ばれる').toBe(URL_TEXT);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: URL_TEXT }]);
	});

	it('トリプルクリック: 2 回目を離した時点で語、3 回目を離した時点で行が、1 回ずつ写る', async () => {
		const m = await mountShell();
		clickAt(m, 1, 0, 1);
		await settle(CLICK_GAP_MS);
		clickAt(m, 1, 0, 2);
		expect(m.term.getSelection(), '仕立て: 2 回目で語').toBe('copy');
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy' }]);
		clickAt(m, 1, 0, 3);
		const line = m.term.getSelection();
		expect(line.trimEnd(), '仕立て: 3 回目で 1 行目の行').toBe('copy me please');
		expect(await waitForClipboardWrites(2)).toEqual([{ text: 'copy' }, { text: line }]);
	});

	it('tmux のタブ(マウスの報告なし)でも同じ: 途中は 0 回、離した時点で 1 回', async () => {
		const m = await mountShell(TMUX);
		const dragging = pressAndDrag(m, 0, 0, 4);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 4 字').toBe('copy');
		expect(await clipboardWritesAfterQuiet(), 'ボタンを離すまでは写さない').toEqual([]);
		dragging.release();
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy' }]);
	});

	it('tmux のタブのダブルクリックでも、語(URL)が 1 回写る', async () => {
		const m = await mountShell(TMUX);
		clickAt(m, 5, URL_ROW, 1);
		await settle(CLICK_GAP_MS);
		clickAt(m, 5, URL_ROW, 2);
		expect(m.term.getSelection(), '仕立て: URL').toBe(URL_TEXT);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: URL_TEXT }]);
	});
});

// ---------------------------------------------------------------------------
// (F-2) マウスの報告 any(Claude Code)で Option + ドラッグ: 試用で分かった違いそのもの
// ---------------------------------------------------------------------------

describe('Issue #989 (F-2) 選ぶとクリップボードへ写す: Claude Code(マウスの報告 any)の中の Option + ドラッグ', () => {
	it('途中は 0 回、離した時点で選択の文字が 1 回。その後のボタンなしの動きで増えない', async () => {
		const m = await mountTui();
		const dragging = pressAndDrag(m, 0, 0, 7, OPTION);
		expect(m.term.getSelection(), '仕立て: Option + ドラッグで xterm.js の選択ができている').toBe('copy me');
		expect(await clipboardWritesAfterQuiet(), 'ボタンを離すまでは写さない').toEqual([]);
		dragging.release();
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
		// Option を離してポインタを動かす(ボタンは押していない)
		hover(m, 20, 1);
		hover(m, 21, 2);
		hover(m, 5, 0);
		expect(await clipboardWritesAfterQuiet(), 'ボタンなしの動きでは写さない(1 回のまま)').toEqual([{ text: 'copy me' }]);
		expect(m.term.getSelection(), '仕立て: 選択は残っている(既存の (E))').toBe('copy me');
	});

	it('tmux のタブでも同じ: 途中は 0 回、離した時点で 1 回、その後の動きで増えない', async () => {
		const m = await mountTui(TMUX);
		const dragging = pressAndDrag(m, 0, 0, 4, OPTION);
		expect(m.term.getSelection(), '仕立て: 1 行目の頭の 4 字').toBe('copy');
		expect(await clipboardWritesAfterQuiet(), 'ボタンを離すまでは写さない').toEqual([]);
		dragging.release();
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy' }]);
		hover(m, 12, 1);
		hover(m, 13, 2);
		expect(await clipboardWritesAfterQuiet(), 'ボタンなしの動きでは写さない').toEqual([{ text: 'copy' }]);
	});
});

// ---------------------------------------------------------------------------
// (F-3) 守り: 写さないもの
// ---------------------------------------------------------------------------

describe('Issue #989 (F-3) 守り: 選択が空・アプリへ報告されたドラッグ・マウスによらない選択では写さない', () => {
	it('ただのクリック(ふつうのシェル・選択が空)は 0 回', async () => {
		const m = await mountShell();
		clickAt(m, 3, 1, 1);
		expect(m.term.hasSelection(), '仕立て: 選択は空').toBe(false);
		expect(await clipboardWritesAfterQuiet()).toEqual([]);
	});

	it('Claude Code の中の Option + クリック(動かさない・選択が空)は 0 回', async () => {
		const m = await mountTui();
		clickAt(m, 3, 1, 1, OPTION);
		expect(m.term.hasSelection(), '仕立て: 選択は空').toBe(false);
		expect(await clipboardWritesAfterQuiet()).toEqual([]);
	});

	it('Claude Code の中の修飾なしのドラッグ(アプリへ報告される)は 0 回。押す・押したままの動き・離すの報告は今のまま送る', async () => {
		const m = await mountTui();
		const mark = calls('terminal_write').length;
		drag(m, 0, 0, 7);
		expect(m.term.hasSelection(), '仕立て: 端末自身の選択はできない').toBe(false);
		expect(await clipboardWritesAfterQuiet()).toEqual([]);
		const sgr = sgrSince(mark);
		expect(sgr, '押す(0・M)を送る').toContainEqual({ code: 0, final: 'M' });
		expect(sgr, '押したままの動き(32・M)を送る').toContainEqual({ code: 32, final: 'M' });
		expect(sgr, '離す(0・m)を送る').toContainEqual({ code: 0, final: 'm' });
	});

	it('Option + ドラッグで写した後の、修飾なしのドラッグ(アプリへ報告される)では増えない(前の選択を写し直さない)', async () => {
		const m = await mountTui();
		drag(m, 0, 0, 7, OPTION);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
		const mark = calls('terminal_write').length;
		drag(m, 3, 0, 5);
		expect(m.term.hasSelection(), '仕立て: 修飾なしの押すで選択は消える').toBe(false);
		expect(await clipboardWritesAfterQuiet(), '1 回のまま').toEqual([{ text: 'copy me' }]);
		expect(sgrSince(mark), 'アプリへの報告(押す)は今のまま送る').toContainEqual({ code: 0, final: 'M' });
	});

	it('ふつうのシェルで写した後の、ただのクリック(選択が消える)では増えない', async () => {
		const m = await mountShell();
		drag(m, 0, 0, 7);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
		clickAt(m, 5, 3, 1);
		expect(m.term.hasSelection(), '仕立て: クリックで選択は消える').toBe(false);
		expect(await clipboardWritesAfterQuiet(), '1 回のまま').toEqual([{ text: 'copy me' }]);
	});

	it('tmux のタブでも同じ: ただのクリック(選択が空)は 0 回', async () => {
		const shell = await mountShell(TMUX);
		clickAt(shell, 3, 1, 1);
		expect(shell.term.hasSelection(), '仕立て: 選択は空').toBe(false);
		expect(await clipboardWritesAfterQuiet(), 'tmux のタブのただのクリック').toEqual([]);
	});

	it('tmux のタブでも同じ: Claude Code の中の修飾なしのドラッグは 0 回で、報告は送る', async () => {
		const tui = await mountTui(TMUX);
		const mark = calls('terminal_write').length;
		drag(tui, 0, 0, 7);
		expect(tui.term.hasSelection(), '仕立て: 端末自身の選択はできない').toBe(false);
		expect(await clipboardWritesAfterQuiet(), 'tmux のタブの修飾なしのドラッグ').toEqual([]);
		expect(sgrSince(mark), '押す(0・M)を送る').toContainEqual({ code: 0, final: 'M' });
		expect(sgrSince(mark), '離す(0・m)を送る').toContainEqual({ code: 0, final: 'm' });
	});

	it('マウスによらない選択(検索の一致を選ぶのと同じ term.select)では写さない', async () => {
		const m = await mountShell();
		m.term.select(0, 0, 7);
		expect(m.term.getSelection(), '仕立て').toBe('copy me');
		expect(await clipboardWritesAfterQuiet()).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// (F-4) 守り: 写した後の Command + C は今のとおり選択の文字を入れる(issue989 の (D) と同じ見方)
// ---------------------------------------------------------------------------

describe('Issue #989 (F-4) 守り: 写した後に Command + C を押しても、今のとおり選択の文字がコピーされる', () => {
	it('ふつうのシェルのドラッグで写した後: copy イベントで選択の文字が text/plain に 1 回入る', async () => {
		const m = await mountShell();
		drag(m, 0, 0, 7);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
		expectCopied(fireCopy(m), 'copy me');
	});

	it('Claude Code の中の Option + ドラッグで写した後(ボタンなしの動きを挟む): 選択の文字が入る', async () => {
		const m = await mountTui();
		drag(m, 0, 0, 7, OPTION);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
		hover(m, 20, 1);
		await settle();
		expectCopied(fireCopy(m), 'copy me');
	});

	it('tmux のタブの Option + ドラッグで写した後: 選択の文字が入る', async () => {
		const m = await mountTui(TMUX);
		drag(m, 0, 0, 4, OPTION);
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy' }]);
		expectCopied(fireCopy(m), 'copy');
	});
});

// ---------------------------------------------------------------------------
// (F-5) /code-review 3 回目の指摘 1: 押しに対応する離しが届かないとき、後の関係ない離しで端末の選択を写さない
// ---------------------------------------------------------------------------
//
// 指摘: 端末で押した後、その離しが届かない(Control + クリックのコンテキストメニューが離しを飲む・窓を離れる)と、押しの控えが残り、
// 後の関係ない離し(端末の外の要素のクリック・押しの届かなかった離し)で、端末の今の選択を写してしまう。
// 決めた直し(オーケストレーター 2026-12-11):
// - Control + 押し(ctrlKey 付きの主ボタンの押し。Mac の Control + クリックは button 0 + ctrlKey で来る)は「選ぶと写す」の押しに数えない
// - 端末で contextmenu が起きたら、押しの控えを消す
// - window の blur で、押しの控えを消す
// - 押しと離しを対にする: 端末で押した後、離しが来ないまま端末の外の要素で新しく押して離しても、端末の選択を写さない
//
// ## 判断の記録(test-writer 2026-12-11)
// 11. Control + クリックの語の選択は、xterm.js の本物の contextmenu の処理(`rightClickSelectsWord`。Mac で既定で入)で作る。JSDOM の
//     xterm.js は自分を Mac と見ないので、`term.options.rightClickSelectsWord = true` で Mac と同じにする(仕立て)
// 12. 4 つの直しを 1 件ずつ見分けられるように分けた: Control の規則は contextmenu を起こさない Control + ドラッグ(JSDOM の xterm.js は
//     Control で選択を止めない)の離しで、contextmenu の規則は修飾なしの押しの後の contextmenu と「押しのない離し」(メニューを閉じる押しは
//     メニューが飲み、離しだけが届く)で、blur の規則は blur の後の押しのない離しで、対の規則は端末の外の要素の押して離すで見る。
//     試用の場面そのもの(Control + クリック → メニュー → 外のクリック)も 1 件置く
// 13. 各件の最後に、その後の端末のふつうのドラッグが今までどおり 1 回写ることを見る(押しの控えを消した後も「選ぶと写す」が働く)

const CONTROL: Mods & { ctrlKey: boolean } = { ctrlKey: true };

/** 主ボタンを押す(離さない)。 */
function pressAt(target: Element, at: At, init: MouseEventInit = {}): void {
	const compat = fire(target, 'pointerdown', at, { ...init, button: 0, buttons: 1 });
	if (compat) fire(target, 'mousedown', at, { ...init, button: 0, buttons: 1, detail: 1 });
}

/** 主ボタンを離す(押しの有無によらず、pointerup と mouseup を起こす)。 */
function releaseAt(target: Element, at: At, init: MouseEventInit = {}): void {
	fire(target, 'pointerup', at, { ...init, button: 0, buttons: 0 });
	fire(target, 'mouseup', at, { ...init, button: 0, buttons: 0, detail: 1 });
}

/** 端末のセルの上で contextmenu を起こす(xterm.js は `.xterm` で受け、rightClickSelectsWord なら語を選ぶ)。 */
function contextMenuAt(m: Mounted, col: number, row: number, init: MouseEventInit = {}): void {
	fire(rowTarget(m, row), 'contextmenu', center(col, row), { ...init, button: 2, buttons: 0 });
}

const outsides: HTMLElement[] = [];

/** 端末の外の要素(窓の別の所のボタン)。 */
function outsideElement(): HTMLElement {
	const el = document.createElement('button');
	el.textContent = '端末の外';
	document.body.appendChild(el);
	outsides.push(el);
	return el;
}

const OUTSIDE_AT: At = { clientX: 900, clientY: 900 };

/** 端末の外の要素での、ふつうのクリック(押して離す)。 */
function clickOutside(): void {
	const el = outsideElement();
	pressAt(el, OUTSIDE_AT);
	releaseAt(el, OUTSIDE_AT);
	fire(el, 'click', OUTSIDE_AT, { button: 0, buttons: 0, detail: 1 });
}

/** 押しの届かなかった離し(document.body に離しだけが来る)。 */
function strayRelease(): void {
	releaseAt(document.body, OUTSIDE_AT);
}

describe('Issue #989 (F-5) 押しの離しが届かないとき、後の関係ない離しで端末の選択を写さない(/code-review 3 回目の指摘 1)', () => {
	afterEach(() => {
		for (const el of outsides.splice(0)) el.remove();
	});

	it('試用の場面: Control + クリック → contextmenu で語が選ばれ、離しはメニューが飲む → 窓の別の所をクリックしても写さない', async () => {
		const m = await mountShell();
		m.term.options.rightClickSelectsWord = true;
		const target = rowTarget(m, URL_ROW);
		pressAt(target, center(5, URL_ROW), CONTROL);
		contextMenuAt(m, 5, URL_ROW, CONTROL);
		expect(m.term.getSelection(), '仕立て: contextmenu で URL の語が選ばれる(Mac の rightClickSelectsWord)').toBe(URL_TEXT);
		// 離しはコンテキストメニューが飲む(届かない)。後で窓の別の所をクリックする
		clickOutside();
		expect(m.term.getSelection(), '仕立て: 外のクリックの離しの時点でも、端末の選択は残っている').toBe(URL_TEXT);
		expect(await clipboardWritesAfterQuiet(), '関係ない離しで端末の選択を写さない').toEqual([]);
		drag(m, 0, 0, 7);
		expect(await waitForClipboardWrites(1), 'その後の端末のふつうのドラッグは今までどおり 1 回写す').toEqual([{ text: 'copy me' }]);
	});

	it('Control + 押し(ctrlKey 付きの主ボタン)は数えない: Control を押したまま動かして離しても写さない', async () => {
		const m = await mountShell();
		pressAndDrag(m, 0, 0, 7, CONTROL).release();
		expect(m.term.getSelection(), '仕立て: JSDOM の xterm.js は Control で選択を止めないので、選択ができている').toBe('copy me');
		expect(await clipboardWritesAfterQuiet(), 'Control + 押しの離しでは写さない').toEqual([]);
		drag(m, 3, 0, 5);
		expect(await waitForClipboardWrites(1), 'その後のふつうのドラッグは今までどおり 1 回写す').toEqual([{ text: 'plain' }]);
	});

	it('端末で contextmenu が起きたら押しの控えを消す: 修飾なしの押し → contextmenu で語 → 押しのない離しが届いても写さない', async () => {
		const m = await mountShell();
		m.term.options.rightClickSelectsWord = true;
		pressAt(rowTarget(m, URL_ROW), center(5, URL_ROW));
		contextMenuAt(m, 5, URL_ROW);
		expect(m.term.getSelection(), '仕立て: contextmenu で URL の語が選ばれる').toBe(URL_TEXT);
		// メニューを閉じる押しはメニューが飲み、離しだけが届く
		strayRelease();
		expect(m.term.getSelection(), '仕立て: 離しの時点でも、端末の選択は残っている').toBe(URL_TEXT);
		expect(await clipboardWritesAfterQuiet(), 'contextmenu の後の離しでは写さない').toEqual([]);
		drag(m, 0, 0, 7);
		expect(await waitForClipboardWrites(1), 'その後のふつうのドラッグは今までどおり 1 回写す').toEqual([{ text: 'copy me' }]);
	});

	it('window の blur で押しの控えを消す: 押して動かした後に窓を離れ、押しのない離しが届いても写さない', async () => {
		const m = await mountShell();
		pressAndDrag(m, 0, 0, 7);
		expect(m.term.getSelection(), '仕立て: 押して動かして選択ができている').toBe('copy me');
		window.dispatchEvent(new FocusEvent('blur'));
		strayRelease();
		expect(m.term.getSelection(), '仕立て: 離しの時点でも、端末の選択は残っている').toBe('copy me');
		expect(await clipboardWritesAfterQuiet(), 'blur の後の離しでは写さない').toEqual([]);
		drag(m, 3, 0, 5);
		expect(await waitForClipboardWrites(1), 'その後のふつうのドラッグは今までどおり 1 回写す').toEqual([{ text: 'plain' }]);
	});

	it('押しと離しを対にする: 端末で押して動かした後、離しが来ないまま端末の外の要素で押して離しても写さない', async () => {
		const m = await mountShell();
		pressAndDrag(m, 0, 0, 7);
		expect(m.term.getSelection(), '仕立て: 押して動かして選択ができている').toBe('copy me');
		// 端末での離しは届かない。端末の外の要素で新しく押して離す
		clickOutside();
		expect(m.term.getSelection(), '仕立て: 外のクリックの離しの時点でも、端末の選択は残っている').toBe('copy me');
		expect(await clipboardWritesAfterQuiet(), '端末の外の押しの離しでは、端末の選択を写さない').toEqual([]);
		drag(m, 3, 0, 5);
		expect(await waitForClipboardWrites(1), 'その後のふつうのドラッグは今までどおり 1 回写す').toEqual([{ text: 'plain' }]);
	});
});

// ---------------------------------------------------------------------------
// (F-6) /code-review 3 回目の指摘 2: xterm.js の押しの処理まで届かない押し(リンクの Command + 押し)では、選択の位置がずれても写し直さない
// ---------------------------------------------------------------------------
//
// 指摘: 選択の比べが位置だけなので、マウスを受けるアプリの上でリンクを Command + 押している間(`.xterm-screen` の押しの処理が伝わりを
// 止めるので、xterm.js の `.xterm` の mousedown まで届かない)に、スクロールバックが一杯で出力が流れて選択の y がずれると、離した時点で
// 「選択が変わった」と見て写し直す。
// 決めた直し(オーケストレーター 2026-12-11): xterm.js の押しの処理(`.xterm` の mousedown)まで届かなかった押しでは写さない。
//
// ## 判断の記録(test-writer 2026-12-11)
// 14. 代替画面にはスクロールバックが無いので、ふつうの画面のままマウスの報告 any(?1003h ?1006h)を有効にする。スクロールバックは仕立てで
//     `term.options.scrollback = 3` に小さくし、画面の行数より多く流して一杯にしておく(1 行流れるごとに 1 行切り詰められ、選択の y が 1 減る)
// 15. 選択は Option + ドラッグで作り、写した 1 回を待ってから、URL の上で Command + 押す。押しが xterm.js に届いていないことは、
//     マウスの報告(SGR)が 1 つも送られないことと、選択が消えないことで確かめる(仕立て)

describe('Issue #989 (F-6) リンクの Command + 押しの間に選択の位置がずれても、離した時点で写し直さない(/code-review 3 回目の指摘 2)', () => {
	it('マウスの報告 any・スクロールバックが一杯: Option + ドラッグで写した後、URL を Command + 押す → 押している間に 2 行流れる → 離しても増えない', async () => {
		const m = await mount();
		m.term.options.scrollback = 3;
		const filler = Array.from({ length: 40 }, (_, i) => `filler ${i}`).join('\r\n');
		await m.feed(`${filler}\r\n${APP_ROWS.join('\r\n')}\x1b[?1003h\x1b[?1006h`);
		expect(m.term.buffer.active.type, '仕立て: ふつうの画面(スクロールバックがある)').toBe('normal');
		expect(m.term.modes.mouseTrackingMode, '仕立て: マウスの報告は any').toBe('any');
		const rows = m.term.rows;
		const copyRow = rows - 4;
		const urlRow = rows - 2;
		const viewportLine = (row: number) => m.term.buffer.active.getLine(m.term.buffer.active.viewportY + row)?.translateToString(true);
		expect(viewportLine(copyRow), '仕立て: 下から 4 行目が copy me please').toBe(APP_ROWS[0]);
		expect(viewportLine(urlRow), '仕立て: 下から 2 行目が URL').toBe(URL_TEXT);
		expect(m.term.buffer.active.length, '仕立て: スクロールバックが一杯(画面の行数 + 3)').toBe(rows + 3);

		drag(m, copyRow, 0, 7, OPTION);
		expect(m.term.getSelection(), '仕立て: Option + ドラッグで選択ができている').toBe('copy me');
		expect(await waitForClipboardWrites(1)).toEqual([{ text: 'copy me' }]);
		const before = m.term.getSelectionPosition();
		expect(before, '仕立て: 選択の位置').toBeDefined();

		const mark = calls('terminal_write').length;
		const at = center(5, urlRow);
		pressAt(rowTarget(m, urlRow), at, { metaKey: true });
		expect(sgrSince(mark), '仕立て: リンクの Command + 押しは xterm.js(アプリへの報告)に届かない').toEqual([]);
		expect(m.term.getSelection(), '仕立て: 押しが xterm.js に届かないので選択は残る').toBe('copy me');

		// 押している間に出力が 2 行流れ、スクロールバックの切り詰めで選択の y がずれる
		await m.feed('\r\nmore 1\r\nmore 2');
		const after = m.term.getSelectionPosition();
		expect(after?.start.y, '仕立て: 切り詰めで選択の y が 2 減った').toBe(before!.start.y - 2);
		expect(m.term.getSelection(), '仕立て: 選択の文字は同じ').toBe('copy me');

		releaseAt(rowTarget(m, urlRow), at, { metaKey: true });
		expect(await clipboardWritesAfterQuiet(), 'xterm.js の押しの処理まで届かなかった押しの離しでは写し直さない(1 回のまま)').toEqual([{ text: 'copy me' }]);
	});
});
