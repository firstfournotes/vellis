/**
 * Issue #991 の受け入れテスト(要件95 契約12 の 4・由谷の判断 2026-12-11)— 部品 `TerminalView.svelte` を **本物の xterm.js 6**(JSDOM)で
 * 動かす(component プロジェクト。仕立ては TerminalView.issue978.wiring.test.ts と同じ)
 *
 * tmux 3.8 は、クライアントの端末に明暗を問い合わせる(`CSI ? 996 n` と OSC 11)。xterm.js 6 は `CSI ? 996 n` に答えず、OSC 11 には
 * テーマの背景(ライトなら白)で答える。そのため tmux は Vellis のライトのクライアントを「明るい」と見て、ステータスバーを seagreen に
 * する(症状)。iTerm2 は `CSI ? 996 n` に「暗い」(`CSI ? 997 ; 1 n`)と答えるので、tmux は暗い背景用の色(yellowgreen)を使う。
 *
 * ## 決めたこと(由谷 2026-12-11・req-95.md 契約12 の 4)
 * - 内蔵ターミナル(普通のタブと tmux のタブ)は `CSI ? 996 n` を受けたら、Vellis のテーマ(ライト=data-theme なし・ダーク=
 *   data-theme="dark")にかかわらず `CSI ? 997 ; 1 n` を、端末の入力としてアプリ(pty。`terminal_write`)へ返す
 * - 問い合わせ 1 回につき答えは 1 回。ほかの DSR(`CSI 5 n`・`CSI 6 n`・`CSI ? 6 n` など)への xterm.js の答え方は変えない
 * - tmux のサーバーの設定(`set-option`)は送らない(acceptance_req95.rs の ac95_12・acceptance_issue978.rs が守っている。ここでは触れない)
 *
 * ## なぜ本物の xterm.js か
 * 問い合わせを読むのは xterm.js のパーサーで、答えは xterm.js の `onData` から部品の `send`(`terminal_write`)へ出る。差し替えると
 * 「分割されて届く」「ほかの DSR への答えが変わらない」を確かめられない。
 *
 * ## 守りの期待値(test-writer が 2026-12-11 にこのブランチの xterm.js 6.0.0 で確かめた答え)
 * - `ESC[5n` → `ESC[0n`
 * - `ESC[6n` → `ESC[行;桁R`(画面を消して `abc` を書いた後なら `ESC[1;4R`)
 * - `ESC[?6n` → `ESC[?行;桁R`(同じく `ESC[?1;4R`)
 * - `ESC[?15n`・`ESC[996n`(? の無いもの)・`ESC[?996n`(今)→ 何も返さない
 *
 * ## 実装前の見立て(赤の理由)
 * - `ESC[?996n` に答える件(ライト・ダーク・2 回・挟まれ・分割・途中でテーマを替える・tmux のタブ・ほかの DSR と並ぶ)は、今の
 *   xterm.js が `?996` に何も返さないので `terminal_write` に `ESC[?997;1n` が届かず赤(未実装)
 * - 守り(`ESC[5n`・`ESC[6n`・`ESC[?6n` の答え・`?15n`・`996n`(? なし)・何も流さない・分割の前半だけ)は今すでに緑
 *
 * ## 判断の記録(test-writer 2026-12-11)
 * 1. 「ちょうど 1 回」は、問い合わせの後の `terminal_write` の中身を **まるごと** `ESC[?997;1n` と比べて見る(ほかの答え・ライトの
 *    `?997;2n` が混じっても赤になる)。答えは非同期でもよい(`vi.waitFor` で待ってから、少し置いて数が増えないことを見る)
 * 2. ほかの DSR と同じ列で届いたときは、それぞれの答えの**数**を見る(答えの順番は縛らない。決めたことに順番の定めが無いため)。
 *    ただし `ESC[?6n` は、実装が `CSI ? … n` の処理を丸ごと横取りすると壊れやすいので、単独でも答えを固定する
 * 3. 「途中でテーマを替える」は issue939 のテストと同じく `data-theme` を替え、`getComputedStyle` のモックがダークの背景
 *    (`--color-terminal-background`)を読まれたことを待ってから(=部品がテーマを当て直した後で)問い合わせる。本物の xterm.js の
 *    インスタンスはテストから見えないので、`options.theme` の代わりに「ダークの色を読んだ回数」で当て直しを確かめる
 * 4. 分割は `ESC[?99` と `6n` の 2 回の出力で流す(頼まれた形)。前半だけでは何も返さないことも見る
 * 5. tmux のタブは同じ部品の `tmux` の種類(`tmux_open` で始まる)。答えは同じ `terminal_write` へ出る
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// 本物の xterm.js を読み込んで開くので、既定の 5 秒より長く待つ
vi.setConfig({ testTimeout: 20_000 });

// ---------------------------------------------------------------------------
// xterm.js: 本体と Unicode 11 の addon は本物。fit / search / webgl だけ差し替える(issue978 と同じ)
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
// Tauri のモック(issue978 と同じ形)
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
// 列
// ---------------------------------------------------------------------------

const ESC = '\x1b';
/** 端末の明暗の問い合わせ(tmux 3.8 が出す)。 */
const QUERY = `${ESC}[?996n`;
/** 「暗い」の答え(iTerm2 と同じ)。 */
const DARK = `${ESC}[?997;1n`;
/** 「明るい」の答え(返してはいけない)。 */
const LIGHT = `${ESC}[?997;2n`;
/** 画面を消して左上に `abc` を書く(カーソルは 1 行 4 桁目)。 */
const ABC = `${ESC}[H${ESC}[2Jabc`;

const TMUX = { tmux: { session: 'notes', detachOthers: false }, front: true };

// ---------------------------------------------------------------------------
// JSDOM の仕立て: 文字の寸法と、モードごとの端末の背景の色(issue978・issue939 と同じ)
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

/** モードごとの `--color-terminal-background`(`getComputedStyle` のモックが返す値)。 */
const BACKGROUND_OF = { light: 'rgb(255, 255, 255)', dark: 'rgb(27, 28, 32)' } as const;

function currentMode(): 'light' | 'dark' {
	return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

/** 部品が端末の背景の色を読んだ回数(モードごと)。テーマを当て直したことを見る。 */
const backgroundReads = { light: 0, dark: 0 };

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

/** `text` の中の `needle` の数(重ならない)。 */
function count(text: string, needle: string): number {
	return text.split(needle).length - 1;
}

/** 読める形(ESC を `ESC` に)。失敗の知らせ用。 */
const show = (text: string) => JSON.stringify(text.replaceAll(ESC, 'ESC'));

interface Mounted {
	/** 端末の出力として `text` を流し、xterm.js が読み終えるまで待つ。 */
	feed(text: string): Promise<void>;
	/** いまの `terminal_write` の件数(これより後を `writtenSince` で読む)。 */
	mark(): number;
	/** `terminal_write` の id(普通のタブ=7・tmux のタブ=9)。 */
	id: number;
}

async function mount(props: Record<string, unknown> = {}): Promise<Mounted> {
	const onStarted = vi.fn();
	const startCmd = props.tmux ? 'tmux_open' : 'terminal_spawn';
	const result = render(TerminalView, { props: { onStarted, onOpenLink: vi.fn(), rootUri: ROOT, ...props } as never });
	await vi.waitFor(() => expect(calls(startCmd)).toHaveLength(1), { timeout: 15_000 });
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled(), { timeout: 5_000 });
	expect(result.container.querySelector('.xterm'), '本物の xterm.js が開いている(.xterm)').not.toBeNull();
	const channel = calls(startCmd)[0]!.onOutput as FakeChannel<Uint8Array>;
	const encoder = new TextEncoder();
	return {
		id: props.tmux ? 9 : 7,
		mark: () => calls('terminal_write').length,
		async feed(text: string) {
			const bytes = encoder.encode(text);
			const want = ackedBytes() + bytes.length;
			channel.onmessage(bytes);
			await vi.waitFor(() => expect(ackedBytes()).toBeGreaterThanOrEqual(want), { timeout: 5_000 });
		},
	};
}

/** `text` を流し、その後の `terminal_write` がちょうど `expected` になるのを待ってから、少し置いても増えないことを見る。 */
async function expectAnswer(m: Mounted, text: string, expected: string, what: string) {
	const mark = m.mark();
	await m.feed(text);
	await vi.waitFor(() => expect(writtenSince(mark).length, `${what}: 答えが届く(今=${show(writtenSince(mark))})`).toBeGreaterThanOrEqual(expected.length), {
		timeout: 3_000,
	});
	await settle();
	expect(show(writtenSince(mark)), what).toBe(show(expected));
	for (const args of calls('terminal_write').slice(mark)) expect(args?.id, `${what}: このタブのセッションへ`).toBe(m.id);
}

/** `text` を流しても、少し置いて `terminal_write` に何も届かない。 */
async function expectNoAnswer(m: Mounted, text: string, what: string) {
	const mark = m.mark();
	await m.feed(text);
	await settle(120);
	expect(show(writtenSince(mark)), what).toBe(show(''));
}

beforeEach(() => {
	invoke.mockClear();
	backgroundReads.light = 0;
	backgroundReads.dark = 0;
	document.documentElement.removeAttribute('data-theme');
	restoreLayout = stubLayout();
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		() =>
			({
				getPropertyValue: (name: string) => {
					if (name.startsWith('padding')) return '0px';
					if (name === '--color-terminal-background') {
						const mode = currentMode();
						backgroundReads[mode] += 1;
						return BACKGROUND_OF[mode];
					}
					return '';
				},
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
	window.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number) as typeof window.requestAnimationFrame;
	window.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof window.cancelAnimationFrame;
});

afterEach(() => {
	cleanup();
	document.documentElement.removeAttribute('data-theme');
	vi.restoreAllMocks();
	restoreLayout?.();
	restoreLayout = null;
});

// ---------------------------------------------------------------------------
// 答える: CSI ? 996 n → CSI ? 997 ; 1 n(テーマにかかわらず)
// ---------------------------------------------------------------------------

describe('Issue #991: 端末の明暗の問い合わせ(ESC[?996n)に、Vellis のテーマにかかわらず「暗い」(ESC[?997;1n)を terminal_write でちょうど 1 回返す', () => {
	it('ライト(data-theme なし): ESC[?996n → ESC[?997;1n が 1 回(?997;2n ではない)', async () => {
		const m = await mount();
		expect(backgroundReads.light, '仕立て: ライトの色を読んだ').toBeGreaterThan(0);
		expect(backgroundReads.dark).toBe(0);
		await expectAnswer(m, QUERY, DARK, 'ライトのタブの明暗の問い合わせへの答え');
		expect(count(writtenSince(0), LIGHT), '「明るい」は返さない').toBe(0);
	});

	it('ダーク(data-theme="dark"): ESC[?996n → ESC[?997;1n が 1 回', async () => {
		document.documentElement.setAttribute('data-theme', 'dark');
		const m = await mount();
		expect(backgroundReads.dark, '仕立て: ダークの色を読んだ').toBeGreaterThan(0);
		await expectAnswer(m, QUERY, DARK, 'ダークのタブの明暗の問い合わせへの答え');
	});

	it('問い合わせが 2 回(同じ出力の中)→ 答えも 2 回', async () => {
		const m = await mount();
		await expectAnswer(m, `${QUERY}${QUERY}`, `${DARK}${DARK}`, '2 回の問い合わせへの答え');
	});

	it('問い合わせが 2 回(別々の出力)→ それぞれに 1 回ずつ', async () => {
		const m = await mount();
		await expectAnswer(m, QUERY, DARK, '1 回目');
		await expectAnswer(m, QUERY, DARK, '2 回目');
		expect(count(writtenSince(0), DARK)).toBe(2);
	});

	it('ほかの文字に挟まれていても答える(表示は乱さない文字の前後)', async () => {
		const m = await mount();
		await expectAnswer(m, `hello ${QUERY}world\r\n`, DARK, '文字に挟まれた問い合わせへの答え');
	});

	it('分割されて届いても(ESC[?99 と 6n)答える。前半だけでは何も返さない', async () => {
		const m = await mount();
		const mark = m.mark();
		await expectNoAnswer(m, `${ESC}[?99`, '前半だけ(まだ問い合わせではない)');
		await expectAnswer(m, '6n', DARK, '後半が届いたときの答え');
		expect(show(writtenSince(mark))).toBe(show(DARK));
	});

	it('途中でダークに替えても(テーマを当て直した後)、答えは ESC[?997;1n のまま。ライトに戻しても同じ', async () => {
		const m = await mount();
		await expectAnswer(m, QUERY, DARK, 'ライトで');
		document.documentElement.setAttribute('data-theme', 'dark');
		await vi.waitFor(() => expect(backgroundReads.dark, '部品がダークの色を読み直した(テーマの当て直し)').toBeGreaterThan(0));
		await settle();
		await expectAnswer(m, QUERY, DARK, 'ダークに替えた後で');
		const lightReads = backgroundReads.light;
		document.documentElement.setAttribute('data-theme', 'light');
		await vi.waitFor(() => expect(backgroundReads.light, '部品がライトの色を読み直した').toBeGreaterThan(lightReads));
		await settle();
		await expectAnswer(m, QUERY, DARK, 'ライトに戻した後で');
		expect(count(writtenSince(0), LIGHT), '「明るい」は一度も返さない').toBe(0);
	});

	it('tmux のタブ(tmux_open で始まる同じ部品)・ライト: ESC[?996n → ESC[?997;1n が 1 回(id=9 のセッションへ)', async () => {
		const m = await mount(TMUX);
		await expectAnswer(m, QUERY, DARK, 'tmux のタブの明暗の問い合わせへの答え');
	});

	it('tmux のタブ・ダーク: tmux 3.8 が attach のときに出す形(?2031h → ?996n → OSC 11 の問い合わせ)でも ?997;1n は 1 回', async () => {
		document.documentElement.setAttribute('data-theme', 'dark');
		const m = await mount(TMUX);
		const mark = m.mark();
		await m.feed(`${ESC}[?2031h${QUERY}${ESC}]11;?${ESC}\\`);
		await vi.waitFor(() => expect(count(writtenSince(mark), DARK)).toBe(1), { timeout: 3_000 });
		await settle();
		expect(count(writtenSince(mark), DARK), `明暗の答えは 1 回: ${show(writtenSince(mark))}`).toBe(1);
		expect(count(writtenSince(mark), LIGHT)).toBe(0);
	});

	it('ほかの DSR と同じ出力で届いても、それぞれに 1 回ずつ答える(ESC[5n・ESC[?996n・ESC[6n)', async () => {
		const m = await mount();
		await m.feed(ABC);
		const mark = m.mark();
		await m.feed(`${ESC}[5n${QUERY}${ESC}[6n`);
		await vi.waitFor(() => expect(count(writtenSince(mark), DARK)).toBe(1), { timeout: 3_000 });
		await settle();
		const out = writtenSince(mark);
		expect(count(out, DARK), show(out)).toBe(1);
		expect(count(out, `${ESC}[0n`), show(out)).toBe(1);
		expect(count(out, `${ESC}[1;4R`), show(out)).toBe(1);
		expect(out.length, `答えはこの 3 つだけ: ${show(out)}`).toBe(DARK.length + `${ESC}[0n`.length + `${ESC}[1;4R`.length);
	});
});

// ---------------------------------------------------------------------------
// 守り: ほかの DSR への答えは今のまま(xterm.js 6.0.0 の答えを固定)・関係の無い問い合わせに ?997 を返さない
// ---------------------------------------------------------------------------

describe('Issue #991 守り: ほかの DSR への xterm.js の答えは変えない・ESC[?996n 以外に ?997 を返さない', () => {
	it('何も流さなければ terminal_write に何も送らない(普通のタブ・tmux のタブ)', async () => {
		await mount();
		await settle(120);
		expect(show(writtenSince(0)), '普通のタブ').toBe(show(''));
		cleanup();
		invoke.mockClear();
		await mount(TMUX);
		await settle(120);
		expect(show(writtenSince(0)), 'tmux のタブ').toBe(show(''));
	});

	it('ふつうの文字だけを流しても何も送らない', async () => {
		const m = await mount();
		await expectNoAnswer(m, 'plain words\r\n996n ?996n [?996n\r\n', 'ふつうの文字');
	});

	it('ESC[5n(状態の報告)→ ESC[0n(今のまま)', async () => {
		const m = await mount();
		await expectAnswer(m, `${ESC}[5n`, `${ESC}[0n`, 'ESC[5n への答え');
	});

	it('ESC[6n(カーソルの位置)→ ESC[1;4R(画面を消して abc を書いた後。今のまま)', async () => {
		const m = await mount();
		await m.feed(ABC);
		await expectAnswer(m, `${ESC}[6n`, `${ESC}[1;4R`, 'ESC[6n への答え');
	});

	it('ESC[?6n(DEC のカーソルの位置)→ ESC[?1;4R(今のまま)', async () => {
		const m = await mount();
		await m.feed(ABC);
		await expectAnswer(m, `${ESC}[?6n`, `${ESC}[?1;4R`, 'ESC[?6n への答え');
	});

	it('tmux のタブでも ESC[5n → ESC[0n・ESC[6n → ESC[1;4R(今のまま)', async () => {
		const m = await mount(TMUX);
		await expectAnswer(m, `${ESC}[5n`, `${ESC}[0n`, 'tmux のタブの ESC[5n');
		await m.feed(ABC);
		await expectAnswer(m, `${ESC}[6n`, `${ESC}[1;4R`, 'tmux のタブの ESC[6n');
	});

	it.each([
		{ query: `${ESC}[?15n`, what: 'ESC[?15n(プリンタの状態)' },
		{ query: `${ESC}[?25n`, what: 'ESC[?25n(UDK の状態)' },
		{ query: `${ESC}[?26n`, what: 'ESC[?26n(キーボードの状態)' },
		{ query: `${ESC}[?53n`, what: 'ESC[?53n(ロケータの状態)' },
		{ query: `${ESC}[996n`, what: 'ESC[996n(? の無い 996)' },
		{ query: `${ESC}[?997n`, what: 'ESC[?997n(答えの番号そのもの)' },
		{ query: `${ESC}[?9960n`, what: 'ESC[?9960n(996 で始まる別の番号)' },
	])('$what には何も返さない(今のまま・?997 を返さない)', async ({ query, what }) => {
		const m = await mount();
		await expectNoAnswer(m, query, what);
	});
});

// ---------------------------------------------------------------------------
// セッションの id が決まる前に届いた問い合わせ(/code-review の指摘・2026-12-11)
//
// `ESC[?996n` への答えは `term.input` → `onData` → `send()` で出るが、`send()` は `sessionId === null` のあいだ捨てる。
// `tmux_open` / `terminal_spawn` の invoke が戻る前に、出力のチャンネル(onOutput)で問い合わせが届くと答えが失われ、
// tmux はクライアントを明るいと見てステータスバーが seagreen に戻る(#991 の症状)。部品の出力のリスナーは id で絞らない
// (TerminalView.svelte の onOutput.onmessage は t.write するだけ・ack は pendingAck に貯める)ので、この順は起きる。
//
// 決めた直し方: id が決まる前に生まれた `?996n` への答えは持っておき、id が決まった直後に、そのセッションへ問い合わせの数だけ
// 送る。id が決まった後の問い合わせは今のまま即座に 1 回。ほかの答え(DSR・OSC 11 など)の扱いは変えない(範囲外・ここでは見ない)。
//
// ## 仕立て
// - invoke の戻りを遅らせる: 既存のテスト(TerminalView.focus の spawnGate・req95-tmux の openAnswer)と同じく、始めるコマンドだけ
//   門(Promise)を待たせる。このファイルの invoke のモックは変えず、この describe の中で mockImplementation を被せ、後で元に戻す
// - 戻る前の出力は terminal_ack が出ない(pendingAck に貯まる)ので、xterm.js が読み終えたことは、問い合わせの後ろに足した
//   BEL(`\x07`)で `onBell` が呼ばれたことで見る(BEL は terminal_write に何も出さない)
// - 戻った後、貯まった ack が terminal_ack で出たこと(=部品が id を受け取って後始末をした)を待ってから、答えを数える
//
// ## 赤の理由(実装前の見立て)
// - 戻る前の問い合わせへの答えは、今は send() で捨てられるので terminal_write に届かず赤(未実装)
// - 守り(戻る前に問い合わせが無ければ、戻った後に何も送らない)は今すでに緑
// ---------------------------------------------------------------------------

const BEL = '\x07';
/** このファイルの invoke のモックの元の実装(この describe の後で戻す)。 */
const baseInvoke = invoke.getMockImplementation()!;

interface EarlyMounted {
	/** invoke が戻る前に、端末の出力として `text` を流し、xterm.js が読み終えるまで待つ(後ろに BEL を足して見る)。 */
	feedEarly(text: string): Promise<void>;
	/** 始めるコマンドの invoke を戻し、部品が id を受け取って貯めた ack を送り終えるまで待つ。 */
	release(): Promise<void>;
	/** invoke が戻った後に、端末の出力として `text` を流し、xterm.js が読み終えるまで待つ。 */
	feed(text: string): Promise<void>;
	/** そのタブのセッションの id(普通のタブ=7・tmux のタブ=9)。 */
	id: number;
}

/** 始めるコマンド(`tmux_open` / `terminal_spawn`)の戻りを門で止めて開く。 */
async function mountWithHeldStart(props: Record<string, unknown>): Promise<EarlyMounted> {
	const startCmd = props.tmux ? 'tmux_open' : 'terminal_spawn';
	let openGate: () => void = () => void 0;
	const gate = new Promise<void>((r) => (openGate = r));
	invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === startCmd) await gate;
		return baseInvoke(cmd, args);
	});
	const onStarted = vi.fn();
	const onBell = vi.fn();
	const result = render(TerminalView, { props: { onStarted, onBell, onOpenLink: vi.fn(), rootUri: ROOT, ...props } as never });
	await vi.waitFor(() => expect(calls(startCmd)).toHaveLength(1), { timeout: 15_000 });
	expect(result.container.querySelector('.xterm'), '本物の xterm.js が開いている(.xterm)').not.toBeNull();
	expect(onStarted, '仕立て: invoke はまだ戻っていない').not.toHaveBeenCalled();
	const channel = calls(startCmd)[0]!.onOutput as FakeChannel<Uint8Array>;
	const encoder = new TextEncoder();
	let earlyBytes = 0;
	return {
		id: props.tmux ? 9 : 7,
		async feedEarly(text: string) {
			const bells = onBell.mock.calls.length;
			const bytes = encoder.encode(`${text}${BEL}`);
			earlyBytes += bytes.length;
			channel.onmessage(bytes);
			await vi.waitFor(() => expect(onBell.mock.calls.length, '仕立て: xterm.js が戻る前の出力を読み終えた(BEL)').toBeGreaterThan(bells), {
				timeout: 5_000,
			});
			await settle(30);
			expect(onStarted, '仕立て: 読み終えた時点で invoke はまだ戻っていない').not.toHaveBeenCalled();
		},
		async release() {
			openGate();
			await vi.waitFor(() => expect(onStarted).toHaveBeenCalled(), { timeout: 5_000 });
			await vi.waitFor(() => expect(ackedBytes(), '仕立て: 戻る前に貯まった ack が送られた').toBeGreaterThanOrEqual(earlyBytes), {
				timeout: 5_000,
			});
		},
		async feed(text: string) {
			const bytes = encoder.encode(text);
			const want = ackedBytes() + bytes.length;
			channel.onmessage(bytes);
			await vi.waitFor(() => expect(ackedBytes()).toBeGreaterThanOrEqual(want), { timeout: 5_000 });
		},
	};
}

/** `terminal_write` に `DARK` がちょうど `n` 回(ほかには何も無い)、すべてそのセッションの id で届くことを見る。 */
async function expectDarkAnswers(m: EarlyMounted, n: number, what: string) {
	await vi.waitFor(() => expect(count(writtenSince(0), DARK), `${what}: 答えが届く(今=${show(writtenSince(0))})`).toBeGreaterThanOrEqual(n), {
		timeout: 3_000,
	});
	await settle(120);
	expect(show(writtenSince(0)), `${what}: ESC[?997;1n がちょうど ${n} 回`).toBe(show(DARK.repeat(n)));
	for (const args of calls('terminal_write')) expect(args?.id, `${what}: このタブのセッション(id=${m.id})へ`).toBe(m.id);
}

describe.each([
	{ tab: '普通のタブ(terminal_spawn)', props: {} as Record<string, unknown> },
	{ tab: 'tmux のタブ(tmux_open)', props: TMUX as Record<string, unknown> },
])('Issue #991(/code-review): $tab — invoke が戻る前に届いた ESC[?996n にも、id が決まった直後にそのセッションへ答える', ({ props }) => {
	afterEach(() => {
		invoke.mockImplementation(baseInvoke);
	});

	it('戻る前に 1 回 → 戻る前には何も送らず、戻った後に ESC[?997;1n がちょうど 1 回', async () => {
		const m = await mountWithHeldStart(props);
		await m.feedEarly(QUERY);
		expect(calls('terminal_write'), '戻る前(id が決まる前)には送らない').toHaveLength(0);
		await m.release();
		await expectDarkAnswers(m, 1, '戻る前の 1 回の問い合わせへの答え');
	});

	it('戻る前に 2 回(別々の出力)→ 戻った後に 2 回', async () => {
		const m = await mountWithHeldStart(props);
		await m.feedEarly(QUERY);
		await m.feedEarly(QUERY);
		expect(calls('terminal_write'), '戻る前(id が決まる前)には送らない').toHaveLength(0);
		await m.release();
		await expectDarkAnswers(m, 2, '戻る前の 2 回(別々の出力)の問い合わせへの答え');
	});

	it('戻る前に 2 回(同じ出力の中)→ 戻った後に 2 回', async () => {
		const m = await mountWithHeldStart(props);
		await m.feedEarly(`${QUERY}${QUERY}`);
		await m.release();
		await expectDarkAnswers(m, 2, '戻る前の 2 回(同じ出力)の問い合わせへの答え');
	});

	it('戻る前に 1 回・戻った後に 1 回 → 合わせて 2 回(重複しない)', async () => {
		const m = await mountWithHeldStart(props);
		await m.feedEarly(QUERY);
		await m.release();
		await settle(120);
		await m.feed(QUERY);
		await expectDarkAnswers(m, 2, '戻る前の 1 回と戻った後の 1 回への答え');
	});

	it('守り: 戻る前に問い合わせが無ければ(ふつうの文字だけ)、戻った後に何も送らない', async () => {
		const m = await mountWithHeldStart(props);
		await m.feedEarly('plain words\r\n996n ?996n [?996n\r\n');
		await m.release();
		await settle(150);
		expect(show(writtenSince(0)), '何も送らない').toBe(show(''));
	});
});

describe('Issue #991(/code-review): tmux のタブ — attach のときの形(?2031h → ?996n → OSC 11)が invoke の戻る前に届いても、?997;1n は 1 回', () => {
	afterEach(() => {
		invoke.mockImplementation(baseInvoke);
	});

	it('戻った後、id=9 のセッションへ ESC[?997;1n がちょうど 1 回・ESC[?997;2n は 0 回(OSC 11 の答えの扱いはここでは見ない)', async () => {
		const m = await mountWithHeldStart(TMUX);
		await m.feedEarly(`${ESC}[?2031h${QUERY}${ESC}]11;?${ESC}\\`);
		await m.release();
		await vi.waitFor(() => expect(count(writtenSince(0), DARK), `答えが届く(今=${show(writtenSince(0))})`).toBe(1), { timeout: 3_000 });
		await settle(120);
		const out = writtenSince(0);
		expect(count(out, DARK), `明暗の答えは 1 回: ${show(out)}`).toBe(1);
		expect(count(out, LIGHT)).toBe(0);
		for (const args of calls('terminal_write')) expect(args?.id, 'tmux のタブのセッション(id=9)へ').toBe(9);
	});
});
