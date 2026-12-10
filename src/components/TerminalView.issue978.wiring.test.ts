/**
 * Issue #978(要件76 の試用・2026-12-09)の再現のテスト — 部品 `TerminalView.svelte` を **本物の xterm.js 6**(JSDOM)で動かす
 * (component プロジェクト)
 *
 * 由谷の試用で出た症状:
 * 1. Claude Code の中で Command + クリックすると、Vellis のタブで開くのと同時に、Claude Code の中にもファイルの中身が出る
 * 2. JSON など(Markdown・HTML 以外)のファイルは Vellis のタブで開かない
 * 3. 外部の URL を Command + クリックしても、ブラウザで開かない
 *
 * Claude Code は代替画面で、マウスの報告 any-event(`?1003h`)と SGR の符号化(`?1006h`)を有効にしている。xterm.js は、アプリが
 * マウスの報告を有効にしていると、Command + クリックもアプリに送る(`ESC [ < 0 ; 桁 ; 行 M` と `… m`)。リンクも同時に開く(症状 1)。
 *
 * ## 決めたこと(オーケストレーター 2026-12-09・Issue #978)
 * - (A) **リンクの上の Command + クリック(マウスを押す・離す)は、アプリがマウスの報告を有効にしていてもアプリに送らない**(iTerm2 と同じ)。
 *   リンクでない所の Command + クリックと、Command の無いクリックは今のまま送る
 * - (B) `Word(name.ext)` のかっこの中だけに入った、拡張子のある `/` の無い名前もパスのリンク(純関数の分は
 *   `src/lib/terminal-links.issue978.acceptance.test.ts`。ここは配線を 1 件)
 *
 * ## なぜ本物の xterm.js か
 * ほかの `TerminalView.*.wiring.test.ts` は `@xterm/xterm` を `vi.mock` で差し替えるが、(A) は「xterm.js がマウスの列を送る」ことそのものが
 * 相手なので、差し替えると確かめられない。xterm.js 6 は JSDOM でも開ける(DOM の描画に落ちる)。JSDOM に無いのは寸法だけなので、
 * 文字の寸法(`offsetWidth` / `offsetHeight` = 1 字 8 × 16 px)と `getComputedStyle` の padding(0px)だけを差し込む。これで xterm.js の
 * マウスの位置の計算(`MouseService`)とリンクの判定(`Linkifier`)が実物どおりに動く(test-writer が 2026-12-09 に、テストとは別の
 * 試しのスクリプトで xterm.js 単体を JSDOM に載せて確かめた: リンクの上の Command + クリックで `ESC[<0;7;1M`・`ESC[<0;7;1m` が出て、
 * リンクの `activate` も呼ばれる)。fit / search / webgl の addon は JSDOM で要らないので差し替える(Unicode 11 の addon は本物)。
 *
 * クリックは、ブラウザが 1 回のクリックで出す順に合成する: pointermove → mousemove → pointerdown → mousedown → pointerup → mouseup → click
 * (`pointerdown` が `preventDefault` されたら、ブラウザと同じく mousedown / mouseup を出さない)。Command は**マウスのイベントの
 * `metaKey`** で渡す(実機のゲートの本物のクリックも、キーのイベントなしで修飾のフラグだけが付く)。
 *
 * ## 実装が満たす口
 * - 見分けるのはマウスのイベントの `metaKey`(Command のキーの keydown / keyup を数えない)
 * - リンクの上で Command を押したクリックでは、`terminal_write` に SGR のマウスの列の「押す・離す」(`ESC [ < b ; x ; y M|m` で、
 *   b の 32 = 動き・64 = ホイールのビットが立っていないもの)を 1 つも送らない。リンクはちょうど 1 回開く
 *   (パス=`onOpenLink(plan)`・URL と OSC 8 の http(s)=`openUrl(url)`)
 * - ポインタの動き(b に 32 のビット)を送るかどうかは縛らない
 *
 * ## 症状 3 の候補(test-writer が読んで見つけた。判断の記録 2)
 * `TerminalView.svelte` の link provider は、リンクの範囲を `findTerminalLinks` の `start`(行の**文字**の位置)から作っている
 * (`x: link.start + 1`)。xterm.js の範囲は**セル**の位置で、全角の字は 2 セルを取る。行の中でリンクの前に全角の字が n 個あると、
 * 範囲が n セル左へずれる: リンクの終わりの n 字はクリックしても開かず、リンクの手前の全角の字の上が開いてしまう。日本語の文の中の
 * URL やパスで起きる(`⏺ Read(…)` の行は `⏺` が 1 セルなので起きない)。下の「全角の字の後ろ」の群がこの再現。
 *
 * ## 実装前の見立て(赤の理由)
 * - (A) の「リンクの上の Command + クリック」4 件(パス・URL・OSC 8・tmux のタブ): リンクは開くが、`terminal_write` に
 *   `ESC[<0;x;yM` と `ESC[<0;x;ym` が出る(未実装)→ 赤
 * - (A) の守り(Command なしのクリック・リンクでない所の Command + クリック・マウスの報告が無いとき・続くクリック): 今も緑。
 *   このうち「Command なしのクリックが SGR の列で出る」は、この JSDOM の仕立てで xterm.js がマウスを報告していることの確かめを兼ねる
 *   (これが赤なら仕立ての問題で、(A) の赤は読めない)
 * - (B) の配線 1 件: `Read(package.json)` がリンクにならない(未実装)→ 赤
 * - 全角の字の後ろ: 「終わりの字で開く」2 件と「手前の全角の字では開かない」1 件が赤(範囲のずれ=症状の再現)。「頭の字で開く」「半角だけの行」は今も緑
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * 1. (A) は「押す・離す」だけを縛る。any-event の動きの報告(Command を押したままリンクの上を動く)は決めた範囲の外なので縛らない
 * 2. 全角の字の後ろのリンクのずれは、オーケストレーターの決めたこと(A)(B) には入っていない。症状 3(URL が開かない)と症状 2 の
 *    一部の原因の候補として、再現のテストを足した(契約13 の「日本語の名前も拾う」「URL を Command + クリックで開く」の範囲で、
 *    新しい仕様ではない)。入れない判断なら、この群(describe 1 つ)を外せばよい
 * 3. tmux のタブは同じ部品なので、(A) は tmux のタブでも 1 件固定する(tmux がマウスの列を中継する形そのものは実機のゲート)
 * 4. リンクの上で押して別の所で離す(ドラッグ)・Command 以外の修飾との組み合わせは固定しない
 *
 * ## 3 周目(test-writer 2026-12-09): そのセルへの動きが無いまま押す(このファイルの最後の群)
 * 実機のゲートの tmux のタブの G1t が赤だった。xterm.js の Linkifier は、ポインタが**別のセルへ動いたとき**(mousemove)だけ link provider に
 * リンクを聞き、押したとき(mousedown)には聞かない。そのセルへの動きが無いまま Command + 押すと、xterm.js にとってはリンクが無く、
 * 押す・離すがアプリに送られて、リンクは開かない。G1t では、ゲートが hover した後・クリックの前に人がポインタを動かしていた(ポインタは
 * 端末の外へ出て、押すときだけ目標へ戻った)。実際の使い方でも起きる: 止まったポインタの下にリンクが描かれたとき・トラックパッドのタップ。
 *
 * 決めたこと(オーケストレーター 2026-12-09): 押したときに、押したセルのリンクを見つける。リンクがあれば押す・離すをアプリに送らず、
 * リンクを**ちょうど 1 回**開く(xterm.js が開く分と二重にしない)。リンクが無ければ今のままアプリに送る。見つけるために部品が自分で
 * 出す mousemove は、アプリに動きの報告として送らない。
 *
 * ここの群は、そのセルへの pointermove / mousemove を**出さずに** pointerdown → mousedown → pointerup → mouseup → click を出す(`pressCell`)。
 * - 赤になる見立て(ab039ada の前=a817db12 の実装): G1t の形(tmux のタブ)・止まったポインタ(中ほど・1 行目・最後の行)・一度も動いて
 *   いない・URL と OSC 8 の動き無し・古い hover(別のリンク)→ どれも開かない。古い hover のままリンクでない所を押す → 押す・離すが
 *   アプリに届かない(前の実装は「最後に hover したのがリンクか」だけを見ていた)
 * - ab039ada の後は、この群はすべて緑の見立て(実行していない。判定は test-runner)
 * - 守りの確かめる力: 「二重に開かない」は、離したときに部品がいつも開く作りにすると 2 回になって赤。「動きの報告として送らない」は、
 *   探しの mousemove を泡立たせると `ESC[<35;桁;行M` が出て赤(同じ `it` の中で、本物の動きが 35 の列で届くことを先に確かめている)
 *
 * ### 判断の記録(3 周目)
 * 5. 頼まれた 7 件のほかに足したもの: 止まったポインタの境界(1 行目・最後の行)・端末の上で一度も動いていないときの押す・URL(文字の
 *    まま)の動き無し・Command 無しの動き無しの押す(守り)。どれも「そのセルへの動きが無いまま押す」の範囲で、新しい仕様ではない
 * 6. 「二重に開かない」は (A) の群の 4 件(動いてから押す・1 回)が既に見ているが、動きに Command が付いていない形(人は動かしてから
 *    Command を押す)と、同じリンクの別のセルを動き無しで押す形を 1 件ずつ足した
 * 7. 動きの報告は、この群でも「部品が自分で出す mousemove」だけを縛る(テストが動きを 1 つも出さない区間に、32 のビットの列が無いこと)。
 *    Command を押したままリンクの上を動く本物の動きを送るかどうかは、今も縛らない(判断の記録 1)
 * 8. ふつうのシェル(マウスの報告なし)で動き無しに押す形は固定しない(開くとも開かないとも言わない)。決めたことは「押す・離すがアプリに
 *    送られる」場面のもので、ふつうのシェルは xterm.js の元の動きのまま。見立てと推奨は test-writer の報告に書いた
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// 本物の xterm.js を読み込んで開くので、既定の 5 秒より長く待つ(判定の待ちは下の各 waitFor の時間のまま)
vi.setConfig({ testTimeout: 20_000 });

// ---------------------------------------------------------------------------
// xterm.js: 本体と Unicode 11 の addon は本物。fit / search / webgl だけ差し替える
// ---------------------------------------------------------------------------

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
// Tauri のモック(TerminalView.req76s2.wiring.test.ts と同じ形)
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

const openUrl = vi.fn(async (_url: string) => undefined);
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: (...args: unknown[]) => openUrl(...(args as [string])),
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
// 画面(偽の TUI が出すもの)
// ---------------------------------------------------------------------------

const URL_PLAIN = 'https://example.com/vellis-gate-978';
const URL_OSC8 = 'https://example.com/vellis-gate-978-osc8';
const OSC8_LABEL = 'open-osc8-978';

/** 見えている字(行ごと)。Claude Code の形の行と、パス・URL・OSC 8 のリンク。 */
const APP_ROWS = ['⏺ Read(package.json)', 'K2 src/data/config.json', `K3 ${URL_PLAIN}`, `K4 ${OSC8_LABEL}`, 'K5 docs/guide.md', 'K6 plain words'];
const ROW_READ = 0;
const ROW_URL = 2;
const ROW_OSC8 = 3;
const ROW_GUIDE = 4;
const ROW_WORDS = 5;

/** 端末へ書く列。OSC 8 の行だけハイパーリンクにする。 */
function appBytes(rows: readonly string[]): string {
	return rows
		.map((row, i) => (i === ROW_OSC8 && row.includes(OSC8_LABEL) ? row.replace(OSC8_LABEL, `\x1b]8;;${URL_OSC8}\x1b\\${OSC8_LABEL}\x1b]8;;\x1b\\`) : row))
		.join('\r\n');
}

/** Claude Code と同じ条件: 代替画面に入り、画面を描いてから any-event と SGR のマウスの報告を有効にする。 */
const TUI_SCREEN = `\x1b[?1049h\x1b[H\x1b[2J${appBytes(APP_ROWS)}\x1b[?1003h\x1b[?1006h`;
/** ふつうのシェルの出力(マウスの報告なし)。 */
const shellScreen = (rows: readonly string[]) => `${rows.join('\r\n')}\r\n`;

/** フィクスチャの全角の字(かな・漢字・全角の記号): 1 字で 2 セル。 */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/;
/** 行の文字の位置 `index` が始まるセル(0 始まり)。 */
function cellOfIndex(line: string, index: number): number {
	let cell = 0;
	for (let i = 0; i < index; i++) cell += WIDE.test(line[i]!) ? 2 : 1;
	return cell;
}
/** 行の中の `text` の `offset` 文字目のセル。 */
function cellOf(line: string, text: string, offset = 0): number {
	const at = line.indexOf(text);
	if (at < 0) throw new Error(`fixture: ${text} is not in ${line}`);
	return cellOfIndex(line, at + offset);
}

// ---------------------------------------------------------------------------
// JSDOM の仕立て: 文字の寸法だけを差し込む(1 セル = 8 × 16 px)
// ---------------------------------------------------------------------------

const CELL_W = 8;
const CELL_H = 16;
let restoreLayout: (() => void) | null = null;

function stubLayout(): () => void {
	const proto = HTMLElement.prototype;
	const width = Object.getOwnPropertyDescriptor(proto, 'offsetWidth');
	const height = Object.getOwnPropertyDescriptor(proto, 'offsetHeight');
	// xterm.js は「同じ字を n 個並べた要素の幅 ÷ n」で 1 字の幅を測る: 字数 × 8 を返せば 1 字 8 px になる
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

async function settle(ms = 40) {
	await new Promise((r) => setTimeout(r, ms));
}

/** xterm.js が読み終えたバイト数(部品は描いた分を `terminal_ack` で返す=契約8)。 */
function ackedBytes(): number {
	return calls('terminal_ack').reduce((sum, args) => sum + Number(args?.bytes ?? 0), 0);
}

interface Mounted {
	host: HTMLElement;
	xterm: HTMLElement;
	onOpenLink: ReturnType<typeof vi.fn>;
	/** 端末の出力として `text` を流し、xterm.js が読み終えるまで待つ。 */
	feed(text: string): Promise<void>;
}

async function mount(props: Record<string, unknown> = {}): Promise<Mounted> {
	const onStarted = vi.fn();
	const onOpenLink = vi.fn();
	const startCmd = props.tmux ? 'tmux_open' : 'terminal_spawn';
	const result = render(TerminalView, { props: { onStarted, onOpenLink, rootUri: ROOT, ...props } as never });
	// 本物の xterm.js を初めて読むので長めに待つ
	await vi.waitFor(() => expect(calls(startCmd)).toHaveLength(1), { timeout: 15_000 });
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled(), { timeout: 5_000 });
	const xterm = result.container.querySelector<HTMLElement>('.xterm');
	expect(xterm, '本物の xterm.js が開いている(.xterm)').not.toBeNull();
	const channel = calls(startCmd)[0]!.onOutput as FakeChannel<Uint8Array>;
	const encoder = new TextEncoder();
	return {
		host: result.container as HTMLElement,
		xterm: xterm!,
		onOpenLink,
		async feed(text: string) {
			const bytes = encoder.encode(text);
			const want = ackedBytes() + bytes.length;
			channel.onmessage(bytes);
			await vi.waitFor(() => expect(ackedBytes()).toBeGreaterThanOrEqual(want), { timeout: 5_000 });
		},
	};
}

/** 偽の TUI の画面(代替画面・マウスの報告あり)を出した端末。 */
async function mountTui(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(TUI_SCREEN);
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: ?1003h の後、xterm.js がマウスの報告を有効にしている').toBe(true);
	return m;
}

/** ふつうのシェルの出力(マウスの報告なし)を出した端末。 */
async function mountShell(rows: readonly string[], props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(shellScreen(rows));
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: マウスの報告は無い').toBe(false);
	return m;
}

/**
 * セル(col, row・0 始まり)の真ん中での、主ボタンの 1 回のクリック。ブラウザが出す順に合成する。
 * `pointerdown` が `preventDefault` されたら、ブラウザと同じく mousedown / mouseup(互換のマウスのイベント)を出さない。
 */
function clickCell(m: Mounted, col: number, row: number, mods: { metaKey?: boolean } = {}): void {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
	// 本物のクリックは画面の要素の子孫(DOM の描画なら行の要素)に当たる
	const target: Element = screen!.querySelector('.xterm-rows')?.children[row] ?? screen!;
	const at = { clientX: col * CELL_W + CELL_W / 2, clientY: row * CELL_H + CELL_H / 2 };
	const base = { bubbles: true, cancelable: true, composed: true, ...at, metaKey: mods.metaKey === true };
	const mouse = (type: string, buttons: number) => target.dispatchEvent(new MouseEvent(type, { ...base, button: 0, buttons }));
	const hasPointer = typeof PointerEvent === 'function';
	const pointer = (type: string, button: number, buttons: number) =>
		hasPointer ? target.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, isPrimary: true, pointerType: 'mouse', button, buttons })) : true;

	pointer('pointermove', -1, 0);
	mouse('mousemove', 0);
	const compat = pointer('pointerdown', 0, 1);
	if (compat) mouse('mousedown', 1);
	pointer('pointerup', 0, 0);
	if (compat) mouse('mouseup', 0);
	mouse('click', 0);
}

interface Sgr {
	code: number;
	col: number;
	row: number;
	final: 'M' | 'm';
}

/** `from` 件目より後の `terminal_write`(アプリへの入力)を 1 つの文字列に。 */
function writtenSince(from: number): string {
	return calls('terminal_write')
		.slice(from)
		.map((args) => String.fromCharCode(...((args?.data as number[] | undefined) ?? [])))
		.join('');
}

/** 文字列の中の SGR のマウスの列(`ESC [ < b ; x ; y M|m`)。 */
function sgrEvents(text: string): Sgr[] {
	return Array.from(text.matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g), (m) => ({
		code: Number(m[1]),
		col: Number(m[2]),
		row: Number(m[3]),
		final: m[4] as 'M' | 'm',
	}));
}

/** 「押す・離す」だけ(動き=32・ホイール=64 のビットが立っていないもの)。 */
function buttonEvents(text: string): Sgr[] {
	return sgrEvents(text).filter((e) => (e.code & 32) === 0 && (e.code & 64) === 0);
}

/** セル(col, row・0 始まり)での左ボタンの「押す」と「離す」(SGR は 1 始まり)。 */
function pressAndRelease(col: number, row: number): Sgr[] {
	return [
		{ code: 0, col: col + 1, row: row + 1, final: 'M' },
		{ code: 0, col: col + 1, row: row + 1, final: 'm' },
	];
}

beforeEach(() => {
	invoke.mockClear();
	openUrl.mockClear();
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
// (A) 症状 1: リンクの上の Command + クリックは、マウスの報告が有効でもアプリに送らない
// ---------------------------------------------------------------------------

describe('Issue #978 (A) 症状 1: マウスの報告が有効(?1003h ?1006h)でも、リンクの上の Command + クリックの押す・離すはアプリ(terminal_write)に送らない', () => {
	it('パスのリンク(docs/guide.md): リンクは 1 回開き(onOpenLink)、SGR の押す・離すは 1 つも送らない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 3);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: `${ROOT}/docs/guide.md` });
		expect(openUrl).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'リンクの上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});

	it('URL のリンク: openUrl を 1 回呼び、SGR の押す・離すは 1 つも送らない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_URL]!, URL_PLAIN, 10);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_URL, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(URL_PLAIN);
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'URL の上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});

	it('OSC 8 のリンク(見えているのは文字だけ): openUrl を 1 回呼び、SGR の押す・離すは 1 つも送らない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_OSC8]!, OSC8_LABEL, 4);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_OSC8, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(URL_OSC8);
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'OSC 8 のリンクの上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});

	it('tmux のタブ(同じ部品)でも: リンクは 1 回開き、SGR の押す・離すは 1 つも送らない', async () => {
		const m = await mountTui({ tmux: { session: 'notes', detachOthers: false }, front: true });
		const col = cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 3);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: `${ROOT}/docs/guide.md` });
		expect(buttonEvents(writtenSince(mark)), 'tmux のタブで、リンクの上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});
});

describe('Issue #978 (A) 今のまま送るもの・開くもの(守り。この JSDOM の仕立てで xterm.js がマウスを報告していることの確かめを兼ねる)', () => {
	it('Command の無いクリックは、リンクの上でもアプリに送る(SGR の押す・離す)。リンクは開かない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 3);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GUIDE);
		await settle();
		expect(buttonEvents(writtenSince(mark))).toEqual(pressAndRelease(col, ROW_GUIDE));
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('リンクでない所の Command + クリックは、アプリに送る(SGR の押す・離す)。何も開かない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_WORDS]!, 'plain', 2);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_WORDS, { metaKey: true });
		await settle();
		expect(buttonEvents(writtenSince(mark))).toEqual(pressAndRelease(col, ROW_WORDS));
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('何も無いセルの Command + クリックも、アプリに送る', async () => {
		const m = await mountTui();
		const mark = calls('terminal_write').length;
		clickCell(m, 40, 12, { metaKey: true });
		await settle();
		expect(buttonEvents(writtenSince(mark))).toEqual(pressAndRelease(40, 12));
		expect(m.onOpenLink).not.toHaveBeenCalled();
	});

	it('リンクを Command + クリックで開いた後も、続く Command なしのクリックはアプリに送る(止めたままにしない)', async () => {
		const m = await mountTui();
		const linkCol = cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 3);
		clickCell(m, linkCol, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		const col = cellOf(APP_ROWS[ROW_WORDS]!, 'words', 1);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_WORDS);
		await settle();
		expect(buttonEvents(writtenSince(mark))).toEqual(pressAndRelease(col, ROW_WORDS));
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
	});

	it('マウスの報告が無いとき(ふつうのシェル)は今のまま: Command + クリックでリンクが 1 回開き、マウスの列は何も送らない', async () => {
		const m = await mountShell(APP_ROWS);
		const col = cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 3);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: `${ROOT}/docs/guide.md` });
		expect(sgrEvents(writtenSince(mark))).toEqual([]);
	});

	it('マウスの報告が無いときの Command なしのクリックは、何も開かず何も送らない', async () => {
		const m = await mountShell(APP_ROWS);
		const col = cellOf(APP_ROWS[ROW_URL]!, URL_PLAIN, 10);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_URL);
		await settle();
		expect(openUrl).not.toHaveBeenCalled();
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(sgrEvents(writtenSince(mark))).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// (B) 症状 2 の配線: Read(package.json) のかっこの中の名前が開く
// ---------------------------------------------------------------------------

describe('Issue #978 (B) 症状 2 の配線: ⏺ Read(package.json) のかっこの中の名前を Command + クリックすると計画を親へ渡す', () => {
	it('package.json(/ の無い名前)→ root の配下の計画(inside)を 1 回', async () => {
		const m = await mountShell(APP_ROWS);
		const col = cellOf(APP_ROWS[ROW_READ]!, 'package.json', 3);
		clickCell(m, col, ROW_READ, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: `${ROOT}/package.json` });
	});

	it('かっこの前の語(Read)の上の Command + クリックでは何も開かない(守り)', async () => {
		const m = await mountShell(APP_ROWS);
		clickCell(m, cellOf(APP_ROWS[ROW_READ]!, 'Read', 1), ROW_READ, { metaKey: true });
		await settle();
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 症状 3 の候補: 全角の字の後ろのリンクは、見えている位置でクリックできる
// ---------------------------------------------------------------------------

describe('Issue #978 症状 3 の候補: 行の中でリンクの前に全角の字(2 セル)があっても、リンクは見えている位置でクリックできる', () => {
	const WIDE_URL_ROW = `詳細は ${URL_PLAIN} を参照`;
	const WIDE_PATH_ROW = '更新: docs/guide.md';
	const HALF_URL_ROW = `K3 ${URL_PLAIN}`;
	const ROWS = [WIDE_URL_ROW, WIDE_PATH_ROW, HALF_URL_ROW];

	it('URL の終わりの字を Command + クリック → openUrl を 1 回(全角の字の数だけ終わりが切れない)', async () => {
		const m = await mountShell(ROWS);
		clickCell(m, cellOf(WIDE_URL_ROW, URL_PLAIN, URL_PLAIN.length - 1), 0, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(URL_PLAIN);
	});

	it('URL の手前の全角の字(は)を Command + クリック → 何も開かない(リンクの範囲が左へずれていない)', async () => {
		const m = await mountShell(ROWS);
		clickCell(m, cellOf(WIDE_URL_ROW, 'は'), 0, { metaKey: true });
		await settle(80);
		expect(openUrl).not.toHaveBeenCalled();
		expect(m.onOpenLink).not.toHaveBeenCalled();
	});

	it('パスの終わりの字を Command + クリック → 計画を親へ 1 回(更新: docs/guide.md)', async () => {
		const m = await mountShell(ROWS);
		clickCell(m, cellOf(WIDE_PATH_ROW, 'docs/guide.md', 'docs/guide.md'.length - 1), 1, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: `${ROOT}/docs/guide.md` });
	});

	it('URL の頭の字を Command + クリック → openUrl を 1 回(今も緑=守り)', async () => {
		const m = await mountShell(ROWS);
		clickCell(m, cellOf(WIDE_URL_ROW, URL_PLAIN, 0), 0, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(URL_PLAIN);
	});

	it('半角だけの行は、終わりの字でも今のまま開く(守り)', async () => {
		const m = await mountShell(ROWS);
		clickCell(m, cellOf(HALF_URL_ROW, URL_PLAIN, URL_PLAIN.length - 1), 2, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(URL_PLAIN);
	});
});

// ---------------------------------------------------------------------------
// 3 周目: そのセルへの動き(mousemove)が無いまま押す(実機のゲートの G1t の再現)
// ---------------------------------------------------------------------------

/** セル(col, row・0 始まり)に当たる要素と、その真ん中の座標(clickCell と同じ決め方)。 */
function cellTarget(m: Mounted, col: number, row: number): { target: Element; at: { clientX: number; clientY: number } } {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
	return {
		target: screen!.querySelector('.xterm-rows')?.children[row] ?? screen!,
		at: { clientX: col * CELL_W + CELL_W / 2, clientY: row * CELL_H + CELL_H / 2 },
	};
}

/** ポインタをセルへ動かす(ボタンなし): pointermove → mousemove。人がリンクへ寄せるときの動きは Command 無し。 */
function moveTo(m: Mounted, col: number, row: number, mods: { metaKey?: boolean } = {}): void {
	const { target, at } = cellTarget(m, col, row);
	const base = { bubbles: true, cancelable: true, composed: true, ...at, metaKey: mods.metaKey === true, buttons: 0 };
	if (typeof PointerEvent === 'function') {
		target.dispatchEvent(new PointerEvent('pointermove', { ...base, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: -1 }));
	}
	target.dispatchEvent(new MouseEvent('mousemove', { ...base, button: 0 }));
}

/**
 * そのセルへの動き(pointermove / mousemove)を**出さずに**、セルの真ん中で主ボタンを押して離す:
 * pointerdown → mousedown → pointerup → mouseup → click(clickCell から動きの 2 つを抜いただけ。`pointerdown` が
 * `preventDefault` されたら、ブラウザと同じく mousedown / mouseup を出さない)。
 */
function pressCell(m: Mounted, col: number, row: number, mods: { metaKey?: boolean } = {}): void {
	const { target, at } = cellTarget(m, col, row);
	const base = { bubbles: true, cancelable: true, composed: true, ...at, metaKey: mods.metaKey === true };
	const mouse = (type: string, buttons: number) => target.dispatchEvent(new MouseEvent(type, { ...base, button: 0, buttons }));
	const hasPointer = typeof PointerEvent === 'function';
	const pointer = (type: string, buttons: number) =>
		hasPointer ? target.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, isPrimary: true, pointerType: 'mouse', button: 0, buttons })) : true;

	const compat = pointer('pointerdown', 1);
	if (compat) mouse('mousedown', 1);
	pointer('pointerup', 0);
	if (compat) mouse('mouseup', 0);
	mouse('click', 0);
}

/** ポインタが端末の外へ出る(mouseleave は泡立たない。xterm.js は `.xterm-screen` の mouseleave で今のリンクを手放す)。 */
function leaveTerminal(m: Mounted): void {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
	screen!.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, cancelable: false }));
}

/** 動きの報告だけ(32 のビットが立っているもの)。 */
function motionEvents(text: string): Sgr[] {
	return sgrEvents(text).filter((e) => (e.code & 32) !== 0);
}

/** `rows` を出した偽の TUI の画面(TUI_SCREEN と同じ条件: 代替画面・描いてから any-event と SGR)。 */
async function mountTuiRows(rows: readonly string[], props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(`\x1b[?1049h\x1b[H\x1b[2J${appBytes(rows)}\x1b[?1003h\x1b[?1006h`);
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: ?1003h の後、xterm.js がマウスの報告を有効にしている').toBe(true);
	return m;
}

/** 画面の最後の行(0 始まり)。DOM の描画は、画面の行の数だけ行の要素を持つ。 */
function lastRow(m: Mounted): number {
	const count = m.xterm.querySelector('.xterm-rows')?.children.length ?? 0;
	expect(count, '仕立て: 画面の行の要素がある(DOM の描画)').toBeGreaterThan(APP_ROWS.length + 1);
	return count - 1;
}

describe('Issue #978 3 周目: そのセルへの動き(mousemove)が無いまま Command + 押しても、押したセルのリンクをちょうど 1 回開き、押す・離すはアプリ(terminal_write)に送らない', () => {
	/** `K5 docs/guide.md` の `s`(パスの 4 字目)のセル。 */
	const GUIDE_COL = cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 3);
	const GUIDE_PLAN = { kind: 'inside', uri: `${ROOT}/docs/guide.md` };
	/** 何も描かれていないセル。 */
	const EMPTY = { col: 40, row: 12 };
	const TMUX = { tmux: { session: 'notes', detachOthers: false }, front: true };

	it('tmux のタブ(G1t そのもの): リンクを hover → 別の所へ動く → 端末の外へ出る → 動き無しで docs/guide.md を押す → 1 回開き(tmux_pane_path も 1 回)、押す・離すは送らない', async () => {
		const m = await mountTui(TMUX);
		moveTo(m, GUIDE_COL, ROW_GUIDE);
		moveTo(m, EMPTY.col, EMPTY.row);
		leaveTerminal(m);
		await settle();
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith(GUIDE_PLAN);
		expect(calls('tmux_pane_path'), 'tmux のタブは、クリックのたびに今のフォルダを 1 回だけ聞く').toEqual([{ id: 9 }]);
		expect(openUrl).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), '動き無しで押したリンクの上の Command + クリックの押す・離すが、アプリへ送られた').toEqual([]);
	});

	it.each([
		{ where: '画面の中ほどの行', rowOf: (_m: Mounted) => ROW_GUIDE },
		{ where: '1 行目(境界)', rowOf: (_m: Mounted) => 0 },
		{ where: '最後の行(境界)', rowOf: (m: Mounted) => lastRow(m) },
	])('止まったポインタ・$where: 空のセルへ動いて止まる → その下に K5 docs/guide.md が描かれる → 動かずに押す → 1 回開き、押す・離すは送らない', async ({ rowOf }) => {
		// 1 行目と K5 の行を空けた画面(ほかの行は APP_ROWS のまま)
		const m = await mountTuiRows(APP_ROWS.map((text, i) => (i === 0 || i === ROW_GUIDE ? '' : text)));
		const row = rowOf(m);
		moveTo(m, GUIDE_COL, row);
		await settle();
		// ポインタは動かないまま、アプリがその行に描く
		await m.feed(`\x1b[${row + 1};1H${APP_ROWS[ROW_GUIDE]}`);
		await settle();
		expect(m.onOpenLink, '仕立て: 描かれただけでは開かない').not.toHaveBeenCalled();
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, row, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith(GUIDE_PLAN);
		expect(openUrl).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), '止まったポインタの下に描かれたリンクの Command + クリックの押す・離すが、アプリへ送られた').toEqual([]);
	});

	it('端末の上でポインタが一度も動いていない(タブを開いてすぐのタップ): 動き無しで docs/guide.md を押す → 1 回開き、押す・離すは送らない', async () => {
		const m = await mountTui();
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith(GUIDE_PLAN);
		expect(sgrEvents(writtenSince(mark)), 'テストは動きを 1 つも出していない: 押す・離すも、動きの報告も、アプリへ送られない').toEqual([]);
	});

	it.each([
		{ what: 'OSC 8 のリンク(見えているのは文字だけ)', row: ROW_OSC8, col: cellOf(APP_ROWS[ROW_OSC8]!, OSC8_LABEL, 4), url: URL_OSC8 },
		{ what: 'URL(文字のまま)', row: ROW_URL, col: cellOf(APP_ROWS[ROW_URL]!, URL_PLAIN, 10), url: URL_PLAIN },
	])('$what: ポインタは別の所(空のセル)に止まったまま、動き無しで押す → openUrl をその URL で 1 回、押す・離すは送らない', async ({ row, col, url }) => {
		const m = await mountTui();
		moveTo(m, EMPTY.col, EMPTY.row);
		await settle();
		const mark = calls('terminal_write').length;
		pressCell(m, col, row, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(url);
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), '動き無しで押したリンクの上の Command + クリックの押す・離すが、アプリへ送られた').toEqual([]);
	});

	it('古い hover(別のリンク): URL の行を hover したまま、動き無しで docs/guide.md を押す → guide.md だけを 1 回開く(openUrl は 0 回)。押す・離すは送らない', async () => {
		const m = await mountTui();
		moveTo(m, cellOf(APP_ROWS[ROW_URL]!, URL_PLAIN, 10), ROW_URL);
		await settle();
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle();
		expect(m.onOpenLink).toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith(GUIDE_PLAN);
		expect(openUrl, '押していない方(最後に hover した URL)は開かない').not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), '動き無しで押したリンクの上の Command + クリックの押す・離すが、アプリへ送られた').toEqual([]);
	});

	it('守り・古い hover のままリンクでない所を押す: docs/guide.md を hover → 動き無しで K6 plain words を Command + 押す → 押す・離す 1 組をアプリに送り、何も開かない', async () => {
		const m = await mountTui();
		moveTo(m, GUIDE_COL, ROW_GUIDE);
		await settle();
		const col = cellOf(APP_ROWS[ROW_WORDS]!, 'plain', 2);
		const mark = calls('terminal_write').length;
		pressCell(m, col, ROW_WORDS, { metaKey: true });
		await settle(80);
		expect(buttonEvents(writtenSince(mark)), 'リンクでない所の Command + クリックは、最後に hover したのがリンクでも、今のままアプリに送る').toEqual(pressAndRelease(col, ROW_WORDS));
		expect(m.onOpenLink, '最後に hover したリンクを開かない').not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('守り・Command の無い押す: 動き無しでリンクの上を押しても、今のまま押す・離す 1 組をアプリに送り、何も開かない', async () => {
		const m = await mountTui();
		moveTo(m, EMPTY.col, EMPTY.row);
		await settle();
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, ROW_GUIDE);
		await settle(80);
		expect(sgrEvents(writtenSince(mark)), 'アプリに届くのは押す・離すの 1 組だけ').toEqual(pressAndRelease(GUIDE_COL, ROW_GUIDE));
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('二重に開かない・hover したセルをそのまま押す: Command 無しでリンクへ動いて止まる → 動かずに Command + 押す → 1 回だけ開く', async () => {
		const m = await mountTui();
		moveTo(m, GUIDE_COL, ROW_GUIDE);
		await settle();
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle(80);
		expect(m.onOpenLink, 'xterm.js が開く分と、部品が開く分で 2 回にならない').toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith(GUIDE_PLAN);
		expect(buttonEvents(writtenSince(mark))).toEqual([]);
	});

	it('二重に開かない・同じリンクの別のセルを押す: docs/guide.md の頭を hover → 動き無しで終わりの字を Command + 押す → 1 回だけ開く', async () => {
		const m = await mountTui();
		moveTo(m, cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 0), ROW_GUIDE);
		await settle();
		const mark = calls('terminal_write').length;
		pressCell(m, cellOf(APP_ROWS[ROW_GUIDE]!, 'docs/guide.md', 'docs/guide.md'.length - 1), ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle(80);
		expect(m.onOpenLink, 'xterm.js が開く分と、部品が開く分で 2 回にならない').toHaveBeenCalledTimes(1);
		expect(m.onOpenLink).toHaveBeenCalledWith(GUIDE_PLAN);
		expect(buttonEvents(writtenSince(mark))).toEqual([]);
	});

	it('守り・リンクの上: 押したセルのリンクを見つけるための動きは、アプリに動きの報告(32 のビットの付いた SGR の列)として送らない', async () => {
		const m = await mountTui();
		// 仕立ての確かめ: この画面(any-event)では、本物の(泡立つ)ポインタの動きは、動きの報告(`ESC[<35;桁;行M`)でアプリに届く
		const before = calls('terminal_write').length;
		moveTo(m, EMPTY.col, EMPTY.row);
		await settle();
		expect(motionEvents(writtenSince(before)), '仕立て: 本物の動きは動きの報告として送られる(これが赤なら、下の「送らない」は読めない)').toContainEqual(
			expect.objectContaining({ col: EMPTY.col + 1, row: EMPTY.row + 1, final: 'M' })
		);
		// ここからテストは動きを出さない: 出てくる動きの報告は、部品が自分で出したもの
		const mark = calls('terminal_write').length;
		pressCell(m, GUIDE_COL, ROW_GUIDE, { metaKey: true });
		await vi.waitFor(() => expect(m.onOpenLink).toHaveBeenCalledTimes(1));
		await settle(80);
		expect(motionEvents(writtenSince(mark)), '押したセルのリンクを見つけるための動きが、アプリへ動きの報告として送られた').toEqual([]);
		expect(buttonEvents(writtenSince(mark))).toEqual([]);
	});

	it('守り・リンクでない所: 動き無しで Command + 押したとき、アプリに届くのは押す・離すの 1 組だけ(動きの報告は無い)', async () => {
		const m = await mountTui();
		moveTo(m, EMPTY.col, EMPTY.row);
		await settle();
		const col = cellOf(APP_ROWS[ROW_WORDS]!, 'plain', 2);
		const mark = calls('terminal_write').length;
		pressCell(m, col, ROW_WORDS, { metaKey: true });
		await settle(80);
		expect(motionEvents(writtenSince(mark)), '押したセルのリンクを見つけるための動きが、アプリへ動きの報告として送られた').toEqual([]);
		expect(buttonEvents(writtenSince(mark))).toEqual(pressAndRelease(col, ROW_WORDS));
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});
});
