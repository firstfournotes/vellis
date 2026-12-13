/**
 * 要件99 AC-99-2 の受け入れテスト — ターミナルのリンク(docs/requirements/req-99.md 契約2 の 1・契約3 の 2。component プロジェクト)
 *
 * 部品 `TerminalView.svelte` を **本物の xterm.js 6**(JSDOM)で動かす。仕立ては TerminalView.issue978.wiring.test.ts と同じ
 * (文字の寸法 8 × 16 px と padding だけを差し込み、fit / search / webgl の addon だけ差し替える。クリックはブラウザの順に
 * pointermove → mousemove → pointerdown → mousedown → pointerup → mouseup → click を合成し、Command はマウスのイベントの `metaKey`)。
 *
 * 見ること(AC-99-2):
 * - Command + クリックした GitHub の URL と OSC 8 のハイパーリンクは、窓が登録した口(`setExternalLinkTarget` の `openWebTab`)を
 *   元のままの URL で 1 回呼ぶ。`openUrl` は呼ばない
 * - `https://example.com/…`(URL と OSC 8)は今までどおり `openUrl` を 1 回。口は呼ばない
 * - どちらの場合も、マウスの報告を有効にしたアプリ(`?1003h ?1006h`=Claude Code の条件)へ押す・離すを送らない(#978 と同じ)
 * - ふつうのシェル(マウスの報告なし)と tmux のタブ(同じ部品)でも同じ
 *
 * 口の名前と形は src/lib/external-link.acceptance.test.ts のヘッダ(test-writer 決定 2026-12-10)。ここでは本物の
 * `$lib/external-link` を使い、`setExternalLinkTarget` で偽の口(remote= firstfournotes/product-vellis・openWebTab= 記録だけ)を
 * 登録する(部品は `openLinkInWebTab` を通るので、規則も本物で通る)。
 *
 * ## 実装前の見立て(赤の理由)
 * `src/lib/external-link.ts` が無いので、このファイルは import で落ちる(全件が赤)。それが入った後も、部品が `openUrl` を直に
 * 呼ぶままなら、GitHub の URL の件(口が呼ばれない・openUrl が呼ばれる)が赤。example.com の件・Command なしの件は緑。
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * 1. 押した所の「ターミナルの中身を変えない」(契約3 の 2)は、アプリへ何も送らない(押す・離すの SGR が無い)ことで見る。
 *    タブの並び(右隣・表)は +page の口=openNewWebTab の持ち場で、ここでは口が呼ばれたことだけを見る
 * 2. 窓が口を登録していないとき(+page の外で部品だけ動く形)は、今までどおり openUrl。守りとして 1 件
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// 本物の xterm.js を読み込んで開くので、既定の 5 秒より長く待つ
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
import { setExternalLinkTarget } from '$lib/external-link';

// ---------------------------------------------------------------------------
// 画面(偽の TUI が出すもの)
// ---------------------------------------------------------------------------

/** 窓の root の remote(webRepository.webUrl)。 */
const REMOTE = 'https://github.com/firstfournotes/product-vellis';
/** クエリと `#` を含む GitHub の URL(80 桁の 1 行に収まる長さ)。 */
const URL_GH = 'https://github.com/firstfournotes/v/issues/9?q=1#c2';
const URL_GH_OSC8 = 'https://github.com/firstfournotes/vellis-gate-99/pull/7';
const OSC8_GH_LABEL = 'open-gh-99';
const URL_OTHER = 'https://example.com/vellis-req99';
const URL_OTHER_OSC8 = 'https://example.com/vellis-req99-osc8';
const OSC8_OTHER_LABEL = 'open-ex-99';
const URL_GITLAB = 'https://gitlab.com/grp/sub/repo/-/issues/3';

const APP_ROWS = [`K1 ${URL_GH}`, `K2 ${OSC8_GH_LABEL}`, `K3 ${URL_OTHER}`, `K4 ${OSC8_OTHER_LABEL}`, `K5 ${URL_GITLAB}`, 'K6 plain words'];
const ROW_GH = 0;
const ROW_GH_OSC8 = 1;
const ROW_OTHER = 2;
const ROW_OTHER_OSC8 = 3;
const ROW_GITLAB = 4;

/** 端末へ書く列。K2・K4 の行のラベルを OSC 8 のハイパーリンクにする。 */
function appBytes(rows: readonly string[]): string {
	return rows
		.map((row) =>
			row.includes(OSC8_GH_LABEL)
				? row.replace(OSC8_GH_LABEL, `\x1b]8;;${URL_GH_OSC8}\x1b\\${OSC8_GH_LABEL}\x1b]8;;\x1b\\`)
				: row.includes(OSC8_OTHER_LABEL)
					? row.replace(OSC8_OTHER_LABEL, `\x1b]8;;${URL_OTHER_OSC8}\x1b\\${OSC8_OTHER_LABEL}\x1b]8;;\x1b\\`)
					: row,
		)
		.join('\r\n');
}

/** Claude Code と同じ条件: 代替画面に入り、画面を描いてから any-event と SGR のマウスの報告を有効にする。 */
const TUI_SCREEN = `\x1b[?1049h\x1b[H\x1b[2J${appBytes(APP_ROWS)}\x1b[?1003h\x1b[?1006h`;
/** ふつうのシェルの出力(マウスの報告なし)。 */
const SHELL_SCREEN = `${appBytes(APP_ROWS)}\r\n`;

/** 行の中の `text` の `offset` 文字目のセル(このファイルの行は半角だけ)。 */
function cellOf(line: string, text: string, offset = 0): number {
	const at = line.indexOf(text);
	if (at < 0) throw new Error(`fixture: ${text} is not in ${line}`);
	return at + offset;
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

function ackedBytes(): number {
	return calls('terminal_ack').reduce((sum, args) => sum + Number(args?.bytes ?? 0), 0);
}

interface Mounted {
	xterm: HTMLElement;
	onOpenLink: ReturnType<typeof vi.fn>;
	feed(text: string): Promise<void>;
}

async function mount(props: Record<string, unknown> = {}): Promise<Mounted> {
	const onStarted = vi.fn();
	const onOpenLink = vi.fn();
	const startCmd = props.tmux ? 'tmux_open' : 'terminal_spawn';
	const result = render(TerminalView, { props: { onStarted, onOpenLink, rootUri: ROOT, ...props } as never });
	await vi.waitFor(() => expect(calls(startCmd)).toHaveLength(1), { timeout: 15_000 });
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled(), { timeout: 5_000 });
	const xterm = result.container.querySelector<HTMLElement>('.xterm');
	expect(xterm, '本物の xterm.js が開いている(.xterm)').not.toBeNull();
	const channel = calls(startCmd)[0]!.onOutput as FakeChannel<Uint8Array>;
	const encoder = new TextEncoder();
	return {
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

async function mountTui(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(TUI_SCREEN);
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: ?1003h の後、xterm.js がマウスの報告を有効にしている').toBe(true);
	return m;
}

async function mountShell(props: Record<string, unknown> = {}): Promise<Mounted> {
	const m = await mount(props);
	await m.feed(SHELL_SCREEN);
	expect(m.xterm.classList.contains('enable-mouse-events'), '仕立て: マウスの報告は無い').toBe(false);
	return m;
}

/** セル(col, row・0 始まり)の真ん中での、主ボタンの 1 回のクリック(issue978 のテストと同じ合成)。 */
function clickCell(m: Mounted, col: number, row: number, mods: { metaKey?: boolean } = {}): void {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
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

function writtenSince(from: number): string {
	return calls('terminal_write')
		.slice(from)
		.map((args) => String.fromCharCode(...((args?.data as number[] | undefined) ?? [])))
		.join('');
}

/** SGR のマウスの列のうち「押す・離す」(動き=32・ホイール=64 のビットが立っていないもの)。 */
function buttonEvents(text: string): string[] {
	return Array.from(text.matchAll(/\x1b\[<(\d+);(\d+);(\d+)([Mm])/g))
		.filter((m) => (Number(m[1]) & 96) === 0)
		.map((m) => `${m[1]};${m[2]};${m[3]}${m[4]}`);
}

const openWebTab = vi.fn((_url: string) => 't9');

beforeEach(() => {
	invoke.mockClear();
	openUrl.mockClear();
	openWebTab.mockClear();
	setExternalLinkTarget({ remoteWebUrl: () => REMOTE, openWebTab });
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
	setExternalLinkTarget(null);
	vi.restoreAllMocks();
	restoreLayout?.();
	restoreLayout = null;
});

// ---------------------------------------------------------------------------
// AC-99-2: マウスの報告が有効なアプリ(Claude Code の条件)の中
// ---------------------------------------------------------------------------

describe('AC-99-2 マウスの報告が有効(?1003h ?1006h)なとき: Git のホストは Web のタブ・ほかは openUrl・どちらもアプリに押したことを送らない', () => {
	it('GitHub の URL(クエリと # 付き): 口の openWebTab を元のままの URL で 1 回。openUrl は呼ばない。SGR の押す・離すは送らない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_GH]!, URL_GH, 12);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GH, { metaKey: true });
		await vi.waitFor(() => expect(openWebTab).toHaveBeenCalledTimes(1));
		await settle();
		expect(openWebTab).toHaveBeenCalledTimes(1);
		expect(openWebTab).toHaveBeenCalledWith(URL_GH);
		expect(openUrl).not.toHaveBeenCalled();
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'GitHub の URL の上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});

	it('OSC 8 の GitHub のハイパーリンク(見えているのは文字だけ): 口の openWebTab を 1 回。openUrl は呼ばない。押す・離すは送らない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_GH_OSC8]!, OSC8_GH_LABEL, 4);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GH_OSC8, { metaKey: true });
		await vi.waitFor(() => expect(openWebTab).toHaveBeenCalledTimes(1));
		await settle();
		expect(openWebTab).toHaveBeenCalledTimes(1);
		expect(openWebTab).toHaveBeenCalledWith(URL_GH_OSC8);
		expect(openUrl).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'OSC 8 の上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});

	it('gitlab.com の URL も Web のタブ', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_GITLAB]!, URL_GITLAB, 10);
		clickCell(m, col, ROW_GITLAB, { metaKey: true });
		await vi.waitFor(() => expect(openWebTab).toHaveBeenCalledTimes(1));
		await settle();
		expect(openWebTab).toHaveBeenCalledWith(URL_GITLAB);
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('https://example.com/… は今までどおり openUrl を 1 回。口は呼ばない。押す・離すは送らない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_OTHER]!, URL_OTHER, 10);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_OTHER, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledTimes(1);
		expect(openUrl).toHaveBeenCalledWith(URL_OTHER);
		expect(openWebTab).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'example.com の上の Command + クリックの押す・離すがアプリへ送られた').toEqual([]);
	});

	it('OSC 8 の example.com も今までどおり openUrl。口は呼ばない', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_OTHER_OSC8]!, OSC8_OTHER_LABEL, 4);
		clickCell(m, col, ROW_OTHER_OSC8, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledWith(URL_OTHER_OSC8);
		expect(openWebTab).not.toHaveBeenCalled();
	});

	it('Command の無いクリックは、GitHub の URL の上でも何も開かない(口も openUrl も呼ばない)', async () => {
		const m = await mountTui();
		const col = cellOf(APP_ROWS[ROW_GH]!, URL_GH, 12);
		clickCell(m, col, ROW_GH);
		await settle(120);
		expect(openWebTab).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('tmux のタブ(同じ部品)でも: GitHub の URL は口を 1 回・openUrl は呼ばない・押す・離すは送らない', async () => {
		const m = await mountTui({ tmux: { session: 'notes', detachOthers: false }, front: true });
		const col = cellOf(APP_ROWS[ROW_GH]!, URL_GH, 12);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GH, { metaKey: true });
		await vi.waitFor(() => expect(openWebTab).toHaveBeenCalledTimes(1));
		await settle();
		expect(openWebTab).toHaveBeenCalledWith(URL_GH);
		expect(openUrl).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark)), 'tmux のタブで、押す・離すがアプリへ送られた').toEqual([]);
	});

	it('tmux のタブの example.com は今までどおり openUrl', async () => {
		const m = await mountTui({ tmux: { session: 'notes', detachOthers: false }, front: true });
		const col = cellOf(APP_ROWS[ROW_OTHER]!, URL_OTHER, 10);
		clickCell(m, col, ROW_OTHER, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledWith(URL_OTHER);
		expect(openWebTab).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// AC-99-2: ふつうのシェル(マウスの報告なし)
// ---------------------------------------------------------------------------

describe('AC-99-2 ふつうのシェル(マウスの報告なし)でも同じ振り分け', () => {
	it('GitHub の URL → 口を 1 回(元のまま)・openUrl は呼ばない・マウスの列は何も送らない', async () => {
		const m = await mountShell();
		const col = cellOf(APP_ROWS[ROW_GH]!, URL_GH, 12);
		const mark = calls('terminal_write').length;
		clickCell(m, col, ROW_GH, { metaKey: true });
		await vi.waitFor(() => expect(openWebTab).toHaveBeenCalledTimes(1));
		await settle();
		expect(openWebTab).toHaveBeenCalledWith(URL_GH);
		expect(openUrl).not.toHaveBeenCalled();
		expect(buttonEvents(writtenSince(mark))).toEqual([]);
	});

	it('OSC 8 の GitHub → 口を 1 回・openUrl は呼ばない', async () => {
		const m = await mountShell();
		const col = cellOf(APP_ROWS[ROW_GH_OSC8]!, OSC8_GH_LABEL, 4);
		clickCell(m, col, ROW_GH_OSC8, { metaKey: true });
		await vi.waitFor(() => expect(openWebTab).toHaveBeenCalledTimes(1));
		await settle();
		expect(openWebTab).toHaveBeenCalledWith(URL_GH_OSC8);
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('https://example.com/… → openUrl を 1 回・口は呼ばない', async () => {
		const m = await mountShell();
		const col = cellOf(APP_ROWS[ROW_OTHER]!, URL_OTHER, 10);
		clickCell(m, col, ROW_OTHER, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledWith(URL_OTHER);
		expect(openWebTab).not.toHaveBeenCalled();
	});
});

describe('守り: 窓が口を登録していないときは、GitHub の URL も今までどおり openUrl', () => {
	it('setExternalLinkTarget(null) の後の GitHub の URL → openUrl を 1 回', async () => {
		setExternalLinkTarget(null);
		const m = await mountShell();
		const col = cellOf(APP_ROWS[ROW_GH]!, URL_GH, 12);
		clickCell(m, col, ROW_GH, { metaKey: true });
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		await settle();
		expect(openUrl).toHaveBeenCalledWith(URL_GH);
		expect(openWebTab).not.toHaveBeenCalled();
	});
});
