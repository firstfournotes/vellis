/**
 * 要件76(ターミナル)ステージ2 周回2 の受け入れテスト — 部品 `TerminalView.svelte` のリンクの配線と Open in Terminal の作業ディレクトリ
 * (docs/requirements/req-76.md「## ステージ2 の見直し(2026-12-08・由谷)」の 2〜4・7・8、本文の契約5・13。component プロジェクト・JSDOM)
 *
 * 見る AC:
 * - **AC-76-32 の配線**: link provider がパスのリンクも出し、**Command を押したクリックでだけ** `resolveTerminalLink` の計画を親へ渡す
 *   (`onOpenLink(plan)`)。基準のフォルダ=普通のターミナルは起動の応答の `baseDir`(無ければ root のパス)、tmux のタブは**クリックしたときに**
 *   `tmux_pane_path` で取った `pane_current_path`(取れなければ root のパス)。`~` は起動の応答の `home`(ssh では null)
 * - **AC-76-34 の配線**: `new Terminal({ linkHandler })` に OSC 8 のハンドラを渡す。Command を押したときだけ、`classifyOsc8Link` の振り分けで
 *   browser → `openUrl`・path → `resolveTerminalLink` の計画を親へ・ignore → 何もしない
 * - **契約2・5(見直し後の 8)の部品の側**: Open in Terminal のフォルダは `terminal_spawn` の任意の引数 `folder` で渡す(普通の起動では渡さない)
 *
 * 計画を受けて開く(+page の配線=同じグループのタブ・新しい窓・ツリーで表示・見つからない)と行へ跳ぶ(AC-76-35)は周回3。
 * URL のリンク(AC-76-19)と terminal_spawn の普通の引数(AC-76-20)は `TerminalView.wiring.test.ts` が無改変で固定している。
 *
 * JSDOM には canvas と WebGL が無いので `@xterm/*` は `vi.mock` で差し替える(TerminalView.wiring.test.ts と同じ作法)。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/components/TerminalView.svelte($props に足す)
 * rootUri?: string;                      // 窓の root(file:// か ssh://)。リンクの開き先を決める(resolveTerminalLink の ctx.rootUri)
 * folder?: string;                       // Open in Terminal のフォルダの URI。あれば invoke('terminal_spawn', { cols, rows, onOutput, onExit, folder })。
 *                                        //   無ければ今のまま(folder の鍵を渡さない)。root の配下かは Rust が確かめる(契約5・16-4)
 * onOpenLink?: (plan: TerminalLinkPlan) => void;   // パスのリンク・OSC 8 の file:// を Command + クリックしたときの計画(not-found も渡す)
 *
 * // 起動の応答(terminal_spawn・tmux_open の両方。Rust の TerminalStarted を camelCase で)
 * { id: number; notice: string | null; baseDir: string | null; home: string | null; hostName: string }
 *   // baseDir=起動したフォルダのターミナル側の絶対パス(ssh なら接続先のパス)。home=手元のホーム(ssh では null)。hostName=この Mac のホスト名
 *   // 古い形({ id, notice } だけ)でも動く: baseDir が無ければ root のパス・home が無ければ null・hostName が無ければ ''
 *
 * // link provider(既存の registerLinkProvider を広げる)
 * //   findTerminalLinks の全部(URL とパス)を返す。範囲は URL と同じ計算(start + 1 〜 start + text.length)
 * //   URL の activate: event.metaKey のときだけ openUrl(text)(今のまま)
 * //   パスの activate: event.metaKey のときだけ、ctx を作って onOpenLink(resolveTerminalLink({ path, line, column }, ctx))
 * //     ctx = { rootUri, baseDir, home }。baseDir は 普通=応答の baseDir ?? root のパス / tmux=invoke('tmux_pane_path', { id }) の値 ?? root のパス
 * //     (tmux_pane_path はクリックのたびに呼ぶ。Err・null なら root のパス)
 * // new Terminal({ …今のオプション, linkHandler: { activate(event, uri, range), allowNonHttpProtocols: true } })
 * //   activate: metaKey が無ければ何もしない。classifyOsc8Link(uri, { localHostName: 応答の hostName ?? '' }) で
 * //     browser → openUrl(url) / path → onOpenLink(resolveTerminalLink({ path, line, column }, ctx)) / ignore → 何もしない
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - Open in Terminal の作業ディレクトリの引数名は `folder`(`cwd` でない)。`acceptance_req76.rs` の ac76_13(無改変で緑のまま)が
 *   terminal_spawn の引数名に `cwd`・`root`・`dir` が無いことを固定しているため。中身は「右クリックしたフォルダの URI」で、root は今どおり
 *   Rust が窓のセッションから引き、`folder` が root の配下かを Rust が確かめる(acceptance_req76f.rs)。`TerminalView.wiring.test.ts` の
 *   「普通の起動は cwd / root を渡さない」も無改変で緑(普通の起動では folder の鍵も渡さないことをここで足して固定する)
 * - 基準のフォルダ・`~` の展開先・ホスト名は起動の応答に載せる(command を増やさない)。応答の型を固定する既存のテストは無い
 *   (acceptance_req76.rs の冒頭のコメントだけ)。古い形の応答でも動くこと(root のパスへ落ちる)を固定する=既存の部品のテストの
 *   `{ id, notice }` のモックがそのまま使える
 * - tmux のタブの基準は「クリックしたときに」取る((s2-b))。マウントの時やリンクを出す時(provideLinks)には取らない・クリックのたびに
 *   取り直す、を固定する。絶対パスのクリックで取るかどうかは固定しない
 * - 親へ渡すのは計画だけ(`onOpenLink(plan)`)。ファイルかフォルダかの確かめ・同じ窓で開く・新しい窓・「見つからない」の表示は親(周回3)
 * - OSC 8 は `allowNonHttpProtocols: true` を固定する(xterm.js 6 は false のとき http(s) 以外の OSC 8 をハンドラに渡さない=
 *   `OscLinkProvider`。file:// を開くのに要る)。危ないスキームを捨てるのは classifyOsc8Link(周回1 で値を固定済み)
 * - OSC 8 の `file://` のホストの見分けは起動の応答の `hostName`。ssh のターミナルでは手元の hostName のまま渡す(接続先のホスト名は
 *   分からない)。ホストの空な file:// が接続先のパスになることだけを固定する
 * - root の無い窓(rootUri が無い)でのクリックの扱いは固定しない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// ---------------------------------------------------------------------------
// xterm.js のモック
// ---------------------------------------------------------------------------

type Listener<T> = (arg: T) => void;

type ProvidedLink = {
	range: { start: { x: number; y: number }; end: { x: number; y: number } };
	text: string;
	activate: (event: MouseEvent, text: string) => void;
};

type LinkHandler = {
	activate: (event: MouseEvent, text: string, range: unknown) => void;
	allowNonHttpProtocols?: boolean;
};

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	modes = { mouseTrackingMode: 'none' };
	lines: string[] = [];
	buffer = {
		active: {
			getLine: (y: number) => ({ translateToString: () => this.lines[y] ?? '' }),
		},
	};
	linkProvider: { provideLinks: (y: number, cb: (links: ProvidedLink[] | undefined) => void) => void } | null = null;
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => {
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
		addon.activate?.(this);
	});
	attachCustomKeyEventHandler = vi.fn();
	registerLinkProvider = vi.fn((p: MockTerminal['linkProvider']) => {
		this.linkProvider = p;
		return { dispose: vi.fn() };
	});
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData(_cb: Listener<string>) {
		return { dispose: () => void 0 };
	}
	onBinary(_cb: Listener<string>) {
		return { dispose: () => void 0 };
	}
	onResize(_cb: Listener<{ cols: number; rows: number }>) {
		return { dispose: () => void 0 };
	}
	onBell(_cb: Listener<void>) {
		return { dispose: () => void 0 };
	}
	onSelectionChange(_cb: Listener<void>) {
		return { dispose: () => void 0 };
	}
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
let spawnAnswer: () => Promise<Started> = async () => LOCAL_STARTED;
let openAnswer: () => Promise<Started> = async () => ({ id: 9, notice: null, baseDir: null, home: '/Users/a', hostName: 'mac.local' });
let paneAnswer: () => Promise<string | null> = async () => '/Users/a/notes/deep';
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'terminal_spawn') return spawnAnswer();
	if (cmd === 'tmux_open') return openAnswer();
	if (cmd === 'tmux_pane_path') return paneAnswer();
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const ROOT = 'file:///Users/a/notes';
const SSH_ROOT = 'ssh://alice@host:2222/srv/notes';
const LOCAL_STARTED: Started = { id: 7, notice: null, baseDir: '/Users/a/notes', home: '/Users/a', hostName: 'mac.local' };

const META = { metaKey: true } as MouseEvent;
const PLAIN = { metaKey: false } as MouseEvent;
const RANGE = { start: { x: 1, y: 1 }, end: { x: 10, y: 1 } };

function calls(cmd: string): Array<Record<string, unknown> | undefined> {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function settle() {
	await new Promise((r) => setTimeout(r, 30));
}

/** 普通のターミナル(terminal_spawn)。セッションが始まるまで待つ。 */
async function mountTerminal(props: Record<string, unknown> = {}) {
	const onStarted = vi.fn();
	const result = render(TerminalView, { props: { onStarted, ...props } as never });
	await vi.waitFor(() => expect(calls('terminal_spawn')).toHaveLength(1));
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled());
	const term = MockTerminal.instances.at(-1)!;
	return { ...result, term, args: calls('terminal_spawn')[0]! };
}

/** tmux のタブ(tmux_open)。セッションが始まるまで待つ。 */
async function mountTmux(props: Record<string, unknown> = {}) {
	const onStarted = vi.fn();
	const result = render(TerminalView, {
		props: { onStarted, tmux: { session: 'notes', detachOthers: false }, front: true, ...props } as never,
	});
	await vi.waitFor(() => expect(calls('tmux_open')).toHaveLength(1));
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled());
	const term = MockTerminal.instances.at(-1)!;
	return { ...result, term };
}

/** 1 行目に `line` を置いて、link provider が返すリンクを取る。 */
async function linksOf(term: MockTerminal, line: string): Promise<ProvidedLink[]> {
	term.lines[0] = line;
	expect(term.linkProvider, 'registerLinkProvider was called').not.toBeNull();
	return new Promise<ProvidedLink[]>((resolve) => term.linkProvider!.provideLinks(1, (links) => resolve(links ?? [])));
}

async function linkFor(term: MockTerminal, line: string, text: string): Promise<ProvidedLink> {
	const links = await linksOf(term, line);
	const link = links.find((l) => l.text === text);
	expect(link, `a link ${text} in ${JSON.stringify(line)}: ${JSON.stringify(links.map((l) => l.text))}`).toBeDefined();
	return link!;
}

function linkHandlerOf(term: MockTerminal): LinkHandler {
	const handler = term.options.linkHandler as LinkHandler | undefined;
	expect(handler, 'new Terminal({ linkHandler }) が渡されている').toBeDefined();
	expect(typeof handler!.activate).toBe('function');
	return handler!;
}

beforeEach(() => {
	MockTerminal.instances = [];
	spawnAnswer = async () => LOCAL_STARTED;
	openAnswer = async () => ({ id: 9, notice: null, baseDir: null, home: '/Users/a', hostName: 'mac.local' });
	paneAnswer = async () => '/Users/a/notes/deep';
	invoke.mockClear();
	openUrl.mockClear();
	vi.spyOn(window, 'getComputedStyle').mockImplementation(
		() => ({ getPropertyValue: () => '' }) as unknown as CSSStyleDeclaration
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
// 契約2・5(見直し後の 8): Open in Terminal のフォルダ
// ---------------------------------------------------------------------------

describe('契約5・見直し後の 8: Open in Terminal のフォルダは terminal_spawn の任意の引数 folder で渡す', () => {
	it('folder があれば terminal_spawn に folder(URI のまま)を渡す。cwd / root の鍵は使わない', async () => {
		const { args } = await mountTerminal({ rootUri: ROOT, folder: 'file:///Users/a/notes/my docs' });
		expect(args.folder).toBe('file:///Users/a/notes/my docs');
		for (const forbidden of ['cwd', 'root', 'rootUri', 'program', 'shell', 'args', 'env']) {
			expect(args, `terminal_spawn must not take ${forbidden}`).not.toHaveProperty(forbidden);
		}
		expect(args.cols).toBeTypeOf('number');
		expect(args.rows).toBeTypeOf('number');
	});

	it('ssh のフォルダも URI のまま渡す', async () => {
		const { args } = await mountTerminal({ rootUri: SSH_ROOT, folder: 'ssh://alice@host:2222/srv/notes/docs' });
		expect(args.folder).toBe('ssh://alice@host:2222/srv/notes/docs');
	});

	it('folder が無い普通の起動(New Terminal Tab)では folder の鍵を渡さない', async () => {
		const { args } = await mountTerminal({ rootUri: ROOT });
		expect(args).not.toHaveProperty('folder');
		expect(args).not.toHaveProperty('cwd');
	});
});

// ---------------------------------------------------------------------------
// AC-76-32 の配線: パスのリンク(普通のターミナル)
// ---------------------------------------------------------------------------

describe('AC-76-32 の配線: link provider がパスのリンクも出し、Command + クリックでだけ計画を親へ(onOpenLink)', () => {
	it('provideLinks は URL とパスの両方を始まりの順に返す(範囲は 1 始まり・行の指定を含む)', async () => {
		const { term } = await mountTerminal({ rootUri: ROOT });
		const line = 'see src/lib/a.ts:12:3 and https://x.test/';
		const links = await linksOf(term, line);
		expect(links.map((l) => l.text)).toEqual(['src/lib/a.ts:12:3', 'https://x.test/']);
		const start = line.indexOf('src/lib/a.ts:12:3');
		expect(links[0].range).toEqual({ start: { x: start + 1, y: 1 }, end: { x: start + 'src/lib/a.ts:12:3'.length, y: 1 } });
	});

	it('Command を押さないクリックは何もしない(onOpenLink も openUrl も呼ばない)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'M  docs/a.md', 'docs/a.md');
		link.activate(PLAIN, link.text);
		await settle();
		expect(onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('Command + クリック: 相対パスは起動の応答の baseDir を基準に、行と桁つきの計画(root の配下 → inside)', async () => {
		spawnAnswer = async () => ({ ...LOCAL_STARTED, baseDir: '/Users/a/notes/docs' });
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, folder: 'file:///Users/a/notes/docs', onOpenLink });
		const link = await linkFor(term, 'error at src/lib/a.ts:12:3', 'src/lib/a.ts:12:3');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/docs/src/lib/a.ts', line: 12, column: 3 });
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('root の外の絶対パス → outside(新しい窓の材料つき)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, '⏺ Read(/Users/a/other/x.md)', '/Users/a/other/x.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({
			kind: 'outside',
			uri: 'file:///Users/a/other/x.md',
			parentUri: 'file:///Users/a/other',
			name: 'x.md',
		});
	});

	it('~/ は起動の応答の home で解く(手元のホーム)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'see ~/notes/n.md now', '~/notes/n.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/n.md' });
	});

	it('応答に baseDir が無い(古い形 { id, notice })なら root のパスを基準にする', async () => {
		spawnAnswer = async () => ({ id: 7, notice: null });
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'wrote ./sub/a.md', './sub/a.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/sub/a.md' });
	});

	it('URL のリンクは今のまま openUrl(onOpenLink は呼ばない)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'see https://x.test/a.md', 'https://x.test/a.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		expect(openUrl).toHaveBeenCalledWith('https://x.test/a.md');
		await settle();
		expect(onOpenLink).not.toHaveBeenCalled();
	});

	it('リンクを出すだけ(provideLinks)では command を呼ばない(存在を確かめてから下線を引かない=見直し後の 2)', async () => {
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink: vi.fn() });
		const before = invoke.mock.calls.length;
		await linksOf(term, 'M src/a.ts, M src/b.ts and /Users/a/n.md');
		await settle();
		expect(invoke.mock.calls.length).toBe(before);
	});
});

describe('AC-76-32 の配線: ssh のターミナル(root が ssh://)', () => {
	const SSH_STARTED: Started = { id: 7, notice: null, baseDir: '/srv/notes/docs', home: null, hostName: 'mac.local' };

	it('相対パスは接続先の起動したフォルダを基準に、同じ接続先の ssh:// の計画', async () => {
		spawnAnswer = async () => SSH_STARTED;
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: SSH_ROOT, folder: 'ssh://alice@host:2222/srv/notes/docs', onOpenLink });
		const link = await linkFor(term, 'wrote ./a.md', './a.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'ssh://alice@host:2222/srv/notes/docs/a.md' });
	});

	it('接続先のホームが分からない(home: null)ときの ~/ は not-found を親へ渡す(手元のホームで解かない)', async () => {
		spawnAnswer = async () => SSH_STARTED;
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: SSH_ROOT, onOpenLink });
		const link = await linkFor(term, 'see ~/n.md now', '~/n.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'not-found' });
	});
});

// ---------------------------------------------------------------------------
// AC-76-32 の配線: tmux のタブの基準は、クリックしたときの pane_current_path((s2-b))
// ---------------------------------------------------------------------------

describe('AC-76-32 の配線((s2-b)): tmux のタブの相対パスは、クリックしたときに tmux_pane_path で取った今のフォルダを基準にする', () => {
	it('マウントとリンクを出すだけでは tmux_pane_path を呼ばない。Command + クリックで { id: そのセッション } を 1 回呼び、その値で解く', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, '⏺ Update(x/a.md)', 'x/a.md');
		await settle();
		expect(calls('tmux_pane_path')).toEqual([]);
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(calls('tmux_pane_path')).toEqual([{ id: 9 }]);
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/deep/x/a.md' });
	});

	it('クリックのたびに取り直す(ペインで cd した後は新しいフォルダ)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'M  x/a.md', 'x/a.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		paneAnswer = async () => '/Users/a/notes/other';
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(2));
		expect(onOpenLink.mock.calls[1][0]).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/other/x/a.md' });
		expect(calls('tmux_pane_path')).toHaveLength(2);
	});

	it('取れない(null)ときは root のパスを基準にする', async () => {
		paneAnswer = async () => null;
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'M  x/a.md', 'x/a.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/x/a.md' });
	});

	it('tmux_pane_path が失敗(Err)しても root のパスを基準にする', async () => {
		paneAnswer = async () => {
			throw new Error('tmux did not answer');
		};
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'M  x/a.md', 'x/a.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/x/a.md' });
	});

	it('Command を押さないクリックでは tmux_pane_path も呼ばない', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'M  x/a.md', 'x/a.md');
		link.activate(PLAIN, link.text);
		await settle();
		expect(calls('tmux_pane_path')).toEqual([]);
		expect(onOpenLink).not.toHaveBeenCalled();
	});

	it('~/ は tmux_open の応答の home で解く', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		const link = await linkFor(term, 'see ~/notes/n.md', '~/notes/n.md');
		link.activate(META, link.text);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/n.md' });
	});
});

// ---------------------------------------------------------------------------
// AC-76-34 の配線: OSC 8(linkHandler)
// ---------------------------------------------------------------------------

describe('AC-76-34 の配線: new Terminal({ linkHandler }) が OSC 8 を Command + クリックでだけ開く', () => {
	it('linkHandler を渡し、http(s) 以外も受ける(allowNonHttpProtocols: true。捨てるのは classifyOsc8Link)', async () => {
		const { term } = await mountTerminal({ rootUri: ROOT });
		const handler = linkHandlerOf(term);
		expect(handler.allowNonHttpProtocols).toBe(true);
	});

	it('https → Command + クリックで openUrl を 1 回(onOpenLink は呼ばない)。Command なしは何もしない', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const handler = linkHandlerOf(term);
		handler.activate(PLAIN, 'https://example.com/x?y=1', RANGE);
		await settle();
		expect(openUrl).not.toHaveBeenCalled();
		handler.activate(META, 'https://example.com/x?y=1', RANGE);
		await vi.waitFor(() => expect(openUrl).toHaveBeenCalledTimes(1));
		expect(openUrl).toHaveBeenCalledWith('https://example.com/x?y=1');
		expect(onOpenLink).not.toHaveBeenCalled();
	});

	it('file:///…#L12 → 手元のパスとして計画を親へ(行つき)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		linkHandlerOf(term).activate(META, 'file:///Users/a/notes/n.md#L12', RANGE);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/n.md', line: 12 });
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('file://localhost/… と file://<この Mac(起動の応答の hostName)>/…(パーセント復号)も手元のパス', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const handler = linkHandlerOf(term);
		handler.activate(META, 'file://localhost/Users/a/notes/a.md', RANGE);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink.mock.calls[0][0]).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/a.md' });
		handler.activate(META, 'file://Mac.Local/Users/a/notes/my%20n.md', RANGE);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(2));
		expect(onOpenLink.mock.calls[1][0]).toEqual({ kind: 'inside', uri: 'file:///Users/a/notes/my n.md' });
	});

	it('root の外の file:// → outside', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		linkHandlerOf(term).activate(META, 'file:///etc/hosts', RANGE);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'outside', uri: 'file:///etc/hosts', parentUri: 'file:///etc', name: 'hosts' });
	});

	it('ほかのホストの file://・javascript:・data:・vscode: は何もしない(openUrl も onOpenLink も呼ばない)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		const handler = linkHandlerOf(term);
		for (const uri of [
			'file://other.host/Users/a/notes/n.md',
			'javascript:alert(1)',
			'data:text/html,<script>alert(1)</script>',
			'vscode://file/Users/a/notes/n.md',
			'ftp://x.test/f.md',
		]) {
			handler.activate(META, uri, RANGE);
		}
		await settle();
		expect(openUrl).not.toHaveBeenCalled();
		expect(onOpenLink).not.toHaveBeenCalled();
	});

	it('Command なしの file:// のクリックも何もしない', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: ROOT, onOpenLink });
		linkHandlerOf(term).activate(PLAIN, 'file:///Users/a/notes/n.md', RANGE);
		await settle();
		expect(onOpenLink).not.toHaveBeenCalled();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('ssh のターミナルでは、ホストの空な file:// は接続先のパス(同じ接続先の ssh://)', async () => {
		spawnAnswer = async () => ({ id: 7, notice: null, baseDir: '/srv/notes', home: null, hostName: 'mac.local' });
		const onOpenLink = vi.fn();
		const { term } = await mountTerminal({ rootUri: SSH_ROOT, onOpenLink });
		linkHandlerOf(term).activate(META, 'file:///srv/notes/a.md', RANGE);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'ssh://alice@host:2222/srv/notes/a.md' });
	});

	it('tmux のタブにも linkHandler がある(同じ部品)', async () => {
		const onOpenLink = vi.fn();
		const { term } = await mountTmux({ rootUri: ROOT, onOpenLink });
		linkHandlerOf(term).activate(META, 'file:///Users/a/notes/n.md', RANGE);
		await vi.waitFor(() => expect(onOpenLink).toHaveBeenCalledTimes(1));
		expect(onOpenLink).toHaveBeenCalledWith({ kind: 'inside', uri: 'file:///Users/a/notes/n.md' });
	});
});
