/**
 * 要件131 の受け入れテスト — ターミナルのリンクの Command + Option + クリック(docs/requirements/req-131.md 契約2 の 1〜3・2026-12-23。
 * component プロジェクト)
 *
 * 部品 `TerminalView.svelte` を **本物の xterm.js 6**(JSDOM)で動かす。仕立ては TerminalView.req99.wiring.test.ts と同じ(クリックに
 * Option と `detail: 1` を足した)。
 *
 * 見る AC:
 * - **AC-131-4**: Git のホストの URL と OSC 8 のハイパーリンクの Command + Option + クリックは `openUrl` だけを 1 回、Command + クリックは
 *   Web のタブ(登録した口の `openWebTab`)だけを 1 回呼ぶ。ふつうのシェル・マウスの報告を有効にしたアプリ(Claude Code の条件)・
 *   tmux のタブ(同じ部品)の 3 つで同じ
 * - **AC-131-5**: `https://example.com/…` はどちらの押し方でも `openUrl`(今と同じ)
 * - 周回0 の確かめ(`macOptionClickForcesSelection`)の部分: 押したことをアプリへ送らない・選択が残らない。本物のクリックは
 *   tests/e2e/specs/req131-gate.e2e.ts(AC-131-9)
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - ふつうのシェルでは、Git のホストのリンクの Command + Option + クリックのとき、端末へ何も送らない(`terminal_write` が 0 回)ことも
 *   見る。xterm.js は Option + クリックでカーソルを動かす矢印キーの列を送る(`altClickMovesCursor` が既定の true)ので、そのままだと
 *   リンクを開くたびにシェルの入力の行へ矢印キーが届く。根拠= req-99.md 契約3 の 2「ターミナルには押したことを送らない」
 * - リンクの外の Option + クリックの矢印キーは今のまま(直すのは、ブラウザで開いたクリックだけ)。example.com の Command + Option +
 *   クリックで送られる列は、今と同じ働き(契約2 の 3)なので判定しない
 *
 * ## 実装前の見立て(赤の理由)
 * Command + Option + クリックが Command + クリックと同じ道を通り、Git のホストで Web のタブが開く(`openUrl` が呼ばれない)→ 赤。
 * Command + クリック・example.com・Option だけの件は最初から緑(変えないことの守り)。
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

/** セル(col, row・0 始まり)の真ん中での、主ボタンの 1 回のクリック(issue978 のテストと同じ合成。Option と、本物のクリックと同じ detail: 1 を足した)。 */
function clickCell(m: Mounted, col: number, row: number, mods: { metaKey?: boolean; altKey?: boolean } = {}): void {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen');
	expect(screen, '.xterm-screen').not.toBeNull();
	const target: Element = screen!.querySelector('.xterm-rows')?.children[row] ?? screen!;
	const at = { clientX: col * CELL_W + CELL_W / 2, clientY: row * CELL_H + CELL_H / 2 };
	const base = { bubbles: true, cancelable: true, composed: true, ...at, detail: 1, metaKey: mods.metaKey === true, altKey: mods.altKey === true };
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

/** 選択の印(DOM の描画の `.xterm-selection` の中)が無い。クリックの後にポインタを動かしても選択が始まらない。 */
async function expectNoSelection(m: Mounted): Promise<void> {
	const screen = m.xterm.querySelector<HTMLElement>('.xterm-screen')!;
	const drawn = () => m.xterm.querySelector('.xterm-selection')?.childElementCount ?? 0;
	expect(drawn(), 'no selection after the click').toBe(0);
	screen.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, composed: true, clientX: CELL_W * 30, clientY: CELL_H * 4 + 4, buttons: 0, altKey: true, metaKey: true }));
	await settle();
	expect(drawn(), 'moving the pointer after the click does not select').toBe(0);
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

const CMD_OPT = { metaKey: true, altKey: true };
/** [名前, 行, 行の中で押す文字列, 開く URL] */
const GIT_LINKS = [
	['GitHub の URL', ROW_GH, URL_GH, URL_GH],
	['OSC 8 の GitHub', ROW_GH_OSC8, OSC8_GH_LABEL, URL_GH_OSC8],
	['gitlab.com の URL', ROW_GITLAB, URL_GITLAB, URL_GITLAB],
] as const;
const OTHER_LINKS = [
	['example.com の URL', ROW_OTHER, URL_OTHER, URL_OTHER],
	['OSC 8 の example.com', ROW_OTHER_OSC8, OSC8_OTHER_LABEL, URL_OTHER_OSC8],
] as const;
const TMUX = { tmux: { session: 'notes', detachOthers: false }, front: true };
const PLACES = [
	['ふつうのシェル', () => mountShell()],
	['マウスの報告が有効なアプリ(?1003h ?1006h)', () => mountTui()],
	['tmux のタブの中の同じアプリ', () => mountTui(TMUX)],
] as const;

/** リンクの 4 文字目を押し、口か openUrl が呼ばれるのを待つ。押した後に端末へ送られた列を返す。 */
async function press(m: Mounted, row: number, text: string, mods: { metaKey?: boolean; altKey?: boolean }): Promise<string> {
	const mark = calls('terminal_write').length;
	clickCell(m, cellOf(APP_ROWS[row]!, text, 4), row, mods);
	await vi.waitFor(() => expect(openUrl.mock.calls.length + openWebTab.mock.calls.length, 'the click opened something').toBeGreaterThan(0));
	await settle();
	return writtenSince(mark);
}

describe.each(PLACES)('AC-131-4・5 %s', (_place, mountPlace) => {
	it.each(GIT_LINKS)('%s: Command + Option + クリック → openUrl(元のままの URL) だけを 1 回・押したことを送らない・選択が残らない', async (_name, row, text, url) => {
		const m = await mountPlace();
		const sent = await press(m, row, text, CMD_OPT);
		expect(openUrl.mock.calls).toEqual([[url]]);
		expect(openWebTab).not.toHaveBeenCalled();
		expect(m.onOpenLink).not.toHaveBeenCalled();
		expect(buttonEvents(sent), '押す・離すがアプリへ送られた').toEqual([]);
		await expectNoSelection(m);
	});

	it.each(GIT_LINKS)('%s: Command + クリック → Web のタブだけを 1 回(今までどおり)', async (_name, row, text, url) => {
		const m = await mountPlace();
		await press(m, row, text, { metaKey: true });
		expect(openWebTab.mock.calls).toEqual([[url]]);
		expect(openUrl).not.toHaveBeenCalled();
	});

	it.each(OTHER_LINKS)('%s: Command + Option でも Command だけでも openUrl を 1 回(今までどおり)', async (_name, row, text, url) => {
		const m = await mountPlace();
		for (const mods of [CMD_OPT, { metaKey: true }]) {
			openUrl.mockClear();
			await press(m, row, text, mods);
			expect(openUrl.mock.calls).toEqual([[url]]);
			expect(openWebTab).not.toHaveBeenCalled();
		}
	});

	it('Git のホストの URL の Option だけのクリックは何も開かない(今までどおり)', async () => {
		const m = await mountPlace();
		clickCell(m, cellOf(APP_ROWS[ROW_GH]!, URL_GH, 4), ROW_GH, { altKey: true });
		await settle(120);
		expect(openUrl).not.toHaveBeenCalled();
		expect(openWebTab).not.toHaveBeenCalled();
	});
});

describe('対照: 選択の印の見方', () => {
	it('ドラッグで選ぶと .xterm-selection に箱ができる(上の「選択が残らない」が空振りでない)', async () => {
		const m = await mountShell();
		const target = m.xterm.querySelector('.xterm-screen')!;
		const y = 5 * CELL_H + CELL_H / 2;
		const mouse = (type: string, col: number, buttons: number) =>
			target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, detail: 1, button: 0, buttons, clientX: col * CELL_W + 4, clientY: y }));
		mouse('mousedown', 3, 1);
		mouse('mousemove', 9, 1);
		mouse('mouseup', 9, 0);
		await settle();
		expect(m.xterm.querySelector('.xterm-selection')?.childElementCount ?? 0).toBeGreaterThan(0);
	});
});

describe('ふつうのシェルで、ブラウザで開いたクリックは端末へ何も送らない(xterm.js の Option + クリックの矢印キー)', () => {
	it.each(GIT_LINKS)('%s: Command + Option + クリックの後、terminal_write は空', async (_name, row, text, url) => {
		const m = await mountShell();
		const sent = await press(m, row, text, CMD_OPT);
		expect(openUrl.mock.calls).toEqual([[url]]);
		expect(sent, 'arrow keys (or anything else) went to the shell').toBe('');
	});

	it('リンクの外の Option + クリックは今のまま(カーソルを動かす矢印キーを送る)', async () => {
		const m = await mountShell();
		await m.feed('$ echo hello');
		const mark = calls('terminal_write').length;
		clickCell(m, 4, APP_ROWS.length, { altKey: true });
		await settle(120);
		expect(writtenSince(mark)).toMatch(/^(?:\x1b(?:\[|O)D)+$/);
	});
});

describe('窓が口を登録していないとき', () => {
	it('Git のホストの URL の Command + Option + クリックも openUrl を 1 回だけ(二重に開かない)', async () => {
		setExternalLinkTarget(null);
		const m = await mountShell();
		await press(m, ROW_GH, URL_GH, CMD_OPT);
		expect(openUrl.mock.calls).toEqual([[URL_GH]]);
	});
});
