/**
 * 要件76(ターミナル)段階1 の追補「ファイルのドラッグ&ドロップ」(2026-12-03・Issue #908)の受け入れテスト — 部品 `TerminalView.svelte` の配線
 * (docs/requirements/req-76.md「### 段階1 の追補: ファイルのドラッグ&ドロップ(2026-12-03・Issue #908)」。component プロジェクト・JSDOM)
 *
 * 契約(要件の文書より): ターミナルの drop を受けたら、Tauri の command `terminal_dropped_paths()` で Rust がドラッグのペーストボードの
 * file URL を読み、本物のパスにして返す。前のドラッグの中身が残っていることがあるので、`isTrusted` と、`dataTransfer.files` の名前の
 * 集合とパスの名前の集合の一致(NFC)を見てから入れる。入れ方は貼り付けと同じ(`term.paste`)で改行は付けない。入れたあとターミナルに
 * フォーカスを移す。ターミナル以外の場所のドロップは今のまま(file-drop-guard・drag_drop_enabled = false・navigation.rs は変えない)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- src/components/TerminalView.svelte
 * // `.terminal-host`(container・xterm の open 先)に bubble の段で `drop` の listener を付ける(window / document には付けない。
 * // xterm の中の要素(.xterm-screen など)から上がってくる drop を受ける)。handler:
 * //   1. `event.isTrusted` が偽 → 何もしない(invoke も呼ばない)
 * //   2. `dataTransfer.types` に 'Files' が無い → 何もしない(invoke も呼ばない)
 * //   3. `invoke<string[]>('terminal_dropped_paths')`(引数なし)→ paths
 * //   4. paths が 0 件、または `matchesDroppedNames(Array.from(dataTransfer.files, f => f.name), paths)` が偽 → 何もしない
 * //   5. `term.paste(droppedPathsText(paths))`(pasteToTerminal でよい)→ `term.focus()`
 * // 直接 `terminal_write` に送らない(xterm の paste がブラケットペーストを括る=契約9 と同じ)。file-drop-guard は変えない
 * // (guard は window の capture で preventDefault するだけなので、bubble の listener にも drop は届く)。
 * // 任意: `dragover` で `dataTransfer.dropEffect = 'copy'`(判定しない)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - jsdom は `dispatchEvent` した事象の `isTrusted` を必ず false にし、上書きもできない(own の configurable: false)。本物のドロップ
 *   (isTrusted = true)を作るため、jsdom 29 の内部(`lib/jsdom/living/helpers/events.js` の `createAnEvent` と `lib/generated/idl/utils.js`
 *   の impl ↔ wrapper)で事象を作り、impl の `_dispatch` で流す。内部の経路が変わったら(jsdom の大きな更新)このヘルパを直す
 *   (`trustedDrop` が分かる文言で落ちる)。代案=部品が「isTrusted を見る関数」を外から差し替えられる形にする(配線の判定が実装の呼び方に
 *   寄るので採らなかった)
 * - 偽のドロップ(isTrusted = false)は普通の `dispatchEvent` で作る(jsdom がそのまま false にする)
 * - 「何もしない」の判定: isTrusted が偽・Files が無いときは `terminal_dropped_paths` の invoke そのものを呼ばない(ペーストボードを読む
 *   理由が無い)。照合が合わない・0 件のときは invoke は呼ばれてよく、paste と focus(マウント直後の 1 回を除く)を呼ばないことを見る
 * - drop の送り先は host の中に足した子要素(xterm の DOM の代わり)。bubble で host に上がる。window / document に付けた listener だと
 *   「ターミナル以外の場所」(body・.terminal-view の外)のケースが赤になるので、置き場も決まる
 * - `terminal_dropped_paths` の引数は「なし」= invoke の第 2 引数が undefined か空のオブジェクト
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { createRequire } from 'node:module';

// ---------------------------------------------------------------------------
// xterm.js のモック(TerminalView.wiring.test.ts と同じ形・最小限)
// ---------------------------------------------------------------------------

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	dataListeners: Array<(s: string) => void> = [];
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
	onData(cb: (s: string) => void) {
		this.dataListeners.push(cb);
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

// ---------------------------------------------------------------------------
// Tauri のモック
// ---------------------------------------------------------------------------

class FakeChannel<T> {
	onmessage: (message: T) => void = () => void 0;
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
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: vi.fn(), close: vi.fn(), label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) }),
}));

let droppedPathsAnswer: () => Promise<string[]> = async () => [];
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return { id: 7, notice: null };
	if (cmd === 'terminal_dropped_paths') return droppedPathsAnswer();
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { installFileDropGuard } from '$lib/file-drop-guard';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const require = createRequire(import.meta.url);

function calls(cmd: string): Array<Record<string, unknown> | undefined> {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function settle() {
	await new Promise((r) => setTimeout(r, 30));
}

async function mountTerminal() {
	const result = render(TerminalView, { props: {} as never });
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.open).toHaveBeenCalledTimes(1));
	await settle();
	const host = term.element!;
	expect(host.classList.contains('terminal-host'), '前提: xterm は .terminal-host に開く').toBe(true);
	// xterm の DOM の代わり(本物の drop は .xterm-screen などから上がってくる)
	const screen = host.appendChild(document.createElement('div'));
	screen.className = 'xterm-screen';
	const focusBefore = term.focus.mock.calls.length;
	return { ...result, term, host, screen, focusBefore };
}

type Drag = { types: string[]; files?: File[] };

const file = (name: string) => new File(['x'], name, { type: 'text/plain' });

function attachDataTransfer(ev: Event, drag: Drag) {
	Object.defineProperty(ev, 'dataTransfer', {
		value: {
			types: drag.types,
			files: drag.files ?? [],
			items: [],
			getData: () => '',
			setData: () => {},
			clearData: () => {},
			dropEffect: 'none',
			effectAllowed: 'all',
		},
	});
}

/**
 * 本物のドロップ(isTrusted = true)を `target` に流す。jsdom の内部で事象を作る(判断の記録)。
 * 返り値は流した事象(defaultPrevented を見る)。
 */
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
	if (!targetImpl) throw new Error('trustedDrop: implForWrapper が undefined(vitest と test の jsdom が別のインスタンス)');
	const impl = createAnEvent('drop', targetImpl._globalObject, MouseEventInterface, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
	const wrapper = utils.wrapperForImpl(impl);
	attachDataTransfer(wrapper, drag);
	targetImpl._dispatch(impl);
	return wrapper;
}

/** 偽のドロップ(isTrusted = false。JS で作った DragEvent と同じ)。 */
function untrustedDrop(target: Element, drag: Drag): Event {
	const ev = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
	attachDataTransfer(ev, drag);
	target.dispatchEvent(ev);
	return ev;
}

const FX = '/Users/alice/Downloads/fx';
let disposeGuard: (() => void) | null = null;

beforeEach(() => {
	MockTerminal.instances = [];
	droppedPathsAnswer = async () => [];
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
	disposeGuard?.();
	disposeGuard = null;
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 前提: ヘルパが本物のドロップを作れること(jsdom の内部に頼るので、まずこれを確かめる)
// ---------------------------------------------------------------------------

describe('#908 前提: テストのヘルパ', () => {
	it('trustedDrop は isTrusted = true の drop を bubble で流し、untrustedDrop は isTrusted = false', () => {
		const outer = document.body.appendChild(document.createElement('div'));
		const inner = outer.appendChild(document.createElement('div'));
		const seen: Array<{ trusted: boolean; types: string[]; names: string[] }> = [];
		outer.addEventListener('drop', (e) => {
			const dt = (e as DragEvent).dataTransfer!;
			seen.push({ trusted: e.isTrusted, types: Array.from(dt.types), names: Array.from(dt.files, (f) => f.name) });
		});
		trustedDrop(inner, { types: ['Files'], files: [file('a.txt')] });
		untrustedDrop(inner, { types: ['Files'], files: [file('b.txt')] });
		expect(seen).toEqual([
			{ trusted: true, types: ['Files'], names: ['a.txt'] },
			{ trusted: false, types: ['Files'], names: ['b.txt'] },
		]);
		outer.remove();
	});
});

// ---------------------------------------------------------------------------
// 入る: 本物のドロップ + Files + 照合が合う → terminal_dropped_paths → term.paste → term.focus
// ---------------------------------------------------------------------------

describe('#908 ターミナルの上の本物のドロップで、パスがターミナルに入る', () => {
	it('1 本: terminal_dropped_paths(引数なし)を呼び、エスケープ済み + 空白を term.paste し、term.focus する。terminal_write には直接送らない', async () => {
		const { term, screen, focusBefore } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		const writesBefore = calls('terminal_write').length;
		trustedDrop(screen, { types: ['Files'], files: [file('plain.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(1));
		expect(calls('terminal_dropped_paths')).toHaveLength(1);
		const args = calls('terminal_dropped_paths')[0];
		expect(args === undefined || Object.keys(args).length === 0, `terminal_dropped_paths は引数を持たない: ${JSON.stringify(args)}`).toBe(true);
		expect(term.paste).toHaveBeenCalledWith(`${FX}/plain.txt `);
		await vi.waitFor(() => expect(term.focus.mock.calls.length).toBeGreaterThan(focusBefore));
		expect(calls('terminal_write').length, 'paste を通す(terminal_write へ直接送らない)').toBe(writesBefore);
	});

	it('複数(空白・日本語・記号・\\ を含む 8 本): Finder の並びのまま空白で区切り、最後に空白 1 つ。改行は付けない', async () => {
		const { term, screen } = await mountTerminal();
		const names = ['-dash.txt', 'back\\slash.txt', 'dir with space', 'plain.txt', `q'uo"te $HOME &;()|<>*?[]{}!#~=^\`.txt`, 'with space.md', 'ダウンロード済み.txt', '日本語 ファイル.txt'];
		droppedPathsAnswer = async () => names.map((n) => `${FX}/${n}`);
		// 掴んだ順(dataTransfer.files)は Finder の並びと違ってよい
		trustedDrop(screen, { types: ['Files'], files: [...names].reverse().map(file) });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(1));
		const text = term.paste.mock.calls[0]![0] as string;
		expect(text).toBe(
			`${FX}/-dash.txt ${FX}/back\\\\slash.txt ${FX}/dir\\ with\\ space ${FX}/plain.txt ` +
				`${FX}/q\\'uo\\"te\\ \\$HOME\\ \\&\\;\\(\\)\\|\\<\\>\\*\\?\\[\\]\\{\\}\\!\\#\\~\\=\\^\\\`.txt ` +
				`${FX}/with\\ space.md ${FX}/ダウンロード済み.txt ${FX}/日本語\\ ファイル.txt `
		);
		expect(text).not.toMatch(/[\r\n]/);
	});

	it('フォルダ 1 つ(空白つき)も同じ', async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/dir with space`];
		trustedDrop(screen, { types: ['Files'], files: [file('dir with space')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${FX}/dir\\ with\\ space `));
	});

	it('名前が NFD(濁点が結合文字)でパスが NFC でも、照合は合って入る', async () => {
		const { term, screen } = await mountTerminal();
		const nfc = 'ダウンロード済み.txt'.normalize('NFC');
		const nfd = 'ダウンロード済み.txt'.normalize('NFD');
		expect(nfc).not.toBe(nfd);
		droppedPathsAnswer = async () => [`${FX}/${nfc}`];
		trustedDrop(screen, { types: ['Files'], files: [file(nfd)] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${FX}/${nfc} `));
	});

	it("タブを含む名前は $'…' で入る", async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => ['/tmp/a\tb.txt'];
		trustedDrop(screen, { types: ['Files'], files: [file('a\tb.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith("$'/tmp/a\\tb.txt' "));
	});

	it('types に Files とほかの型(text/uri-list)が並んでいても Files があれば入る', async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		trustedDrop(screen, { types: ['text/uri-list', 'Files'], files: [file('plain.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${FX}/plain.txt `));
	});

	it('host そのもの(xterm の外側の余白)への drop も受ける', async () => {
		const { term, host } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		trustedDrop(host, { types: ['Files'], files: [file('plain.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${FX}/plain.txt `));
	});

	it('2 回目のドロップも入る(1 回限りの listener ではない)', async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/a.txt`];
		trustedDrop(screen, { types: ['Files'], files: [file('a.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(1));
		droppedPathsAnswer = async () => [`${FX}/b.txt`];
		trustedDrop(screen, { types: ['Files'], files: [file('b.txt')] });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(2));
		expect(term.paste.mock.calls.map(([t]) => t)).toEqual([`${FX}/a.txt `, `${FX}/b.txt `]);
	});
});

// ---------------------------------------------------------------------------
// 入らない: isTrusted が偽・Files が無い・照合が合わない・0 件
// ---------------------------------------------------------------------------

describe('#908 何もしないとき', () => {
	it('isTrusted が偽(JS で作った DragEvent)→ terminal_dropped_paths を呼ばず、paste も focus もしない', async () => {
		const { term, screen, focusBefore } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		untrustedDrop(screen, { types: ['Files'], files: [file('plain.txt')] });
		await settle();
		expect(calls('terminal_dropped_paths')).toEqual([]);
		expect(term.paste).not.toHaveBeenCalled();
		expect(term.focus.mock.calls.length).toBe(focusBefore);
	});

	it('Files が無い(文字のドラッグ)→ terminal_dropped_paths を呼ばず、paste もしない(テキストのドロップは今も何もしない=対象外)', async () => {
		const { term, screen, focusBefore } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		trustedDrop(screen, { types: ['text/plain'] });
		trustedDrop(screen, { types: ['text/html', 'text/plain'] });
		trustedDrop(screen, { types: [] });
		await settle();
		expect(calls('terminal_dropped_paths')).toEqual([]);
		expect(term.paste).not.toHaveBeenCalled();
		expect(term.focus.mock.calls.length).toBe(focusBefore);
	});

	it('照合が合わない(名前が違う)→ paste も focus もしない', async () => {
		const { term, screen, focusBefore } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/other.txt`];
		trustedDrop(screen, { types: ['Files'], files: [file('plain.txt')] });
		await vi.waitFor(() => expect(calls('terminal_dropped_paths')).toHaveLength(1));
		await settle();
		expect(term.paste).not.toHaveBeenCalled();
		expect(term.focus.mock.calls.length).toBe(focusBefore);
	});

	it('前のドラッグの中身が残っている形(パスの側が多い)→ paste しない', async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`, `${FX}/old-drag.txt`];
		trustedDrop(screen, { types: ['Files'], files: [file('plain.txt')] });
		await vi.waitFor(() => expect(calls('terminal_dropped_paths')).toHaveLength(1));
		await settle();
		expect(term.paste).not.toHaveBeenCalled();
	});

	it('パスが 0 件(file promise など)→ paste も focus もしない', async () => {
		const { term, screen, focusBefore } = await mountTerminal();
		droppedPathsAnswer = async () => [];
		trustedDrop(screen, { types: ['Files'], files: [file('IMG_0001.HEIC')] });
		await vi.waitFor(() => expect(calls('terminal_dropped_paths')).toHaveLength(1));
		await settle();
		expect(term.paste).not.toHaveBeenCalled();
		expect(term.focus.mock.calls.length).toBe(focusBefore);
	});

	it('Files はあるが files が空(dragover の形)→ paste しない', async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		trustedDrop(screen, { types: ['Files'], files: [] });
		await settle();
		expect(term.paste).not.toHaveBeenCalled();
	});

	it('terminal_dropped_paths が失敗(reject)しても paste しない(reject は部品が受ける=未処理の reject を残さない)', async () => {
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => {
			throw new Error('pasteboard unavailable');
		};
		trustedDrop(screen, { types: ['Files'], files: [file('plain.txt')] });
		await vi.waitFor(() => expect(calls('terminal_dropped_paths')).toHaveLength(1));
		await settle();
		expect(term.paste).not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// file-drop-guard との兼ね合い・ターミナル以外の場所
// ---------------------------------------------------------------------------

describe('#908 file-drop-guard と、ターミナル以外の場所のドロップ', () => {
	it('guard(window の capture で preventDefault)を付けたままでも、ターミナルの drop は届いて入る。既定の動きは止まったまま', async () => {
		disposeGuard = installFileDropGuard(window);
		const { term, screen } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		const ev = trustedDrop(screen, { types: ['Files'], files: [file('plain.txt')] });
		expect(ev.defaultPrevented, 'guard が止める(WKWebView がファイルへ移らない)').toBe(true);
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledWith(`${FX}/plain.txt `));
	});

	it('body・.terminal-view(host の外)へのドロップでは terminal_dropped_paths を呼ばず、paste もしない(listener は host だけ)', async () => {
		disposeGuard = installFileDropGuard(window);
		const { term, container } = await mountTerminal();
		droppedPathsAnswer = async () => [`${FX}/plain.txt`];
		const view = container.querySelector('.terminal-view')!;
		expect(view).not.toBeNull();
		const outside = document.body.appendChild(document.createElement('main'));
		const onView = trustedDrop(view, { types: ['Files'], files: [file('plain.txt')] });
		const onBody = trustedDrop(outside, { types: ['Files'], files: [file('plain.txt')] });
		await settle();
		expect(calls('terminal_dropped_paths')).toEqual([]);
		expect(term.paste).not.toHaveBeenCalled();
		// guard は今までどおり、どこでもファイルのドロップを止める
		expect(onView.defaultPrevented).toBe(true);
		expect(onBody.defaultPrevented).toBe(true);
		outside.remove();
	});
});
