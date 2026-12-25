/**
 * 要件111(Sessions のパネル)ステージ2 の受け入れテスト — 部品 `TerminalView.svelte`: 窓の root と違うマシンのセッションのタブの、相対パスの
 * リンク(docs/requirements/req-111.md 契約9・19 / AC-111-15。code-review 1 回目の指摘 3。component プロジェクト・JSDOM)。
 *
 * 起きていること: ステージ2 で `tmux_pane_path` が接続先のセッションのタブにも答えるようになった。リンクの開き先は窓の root の scheme・ホストで
 * 組む(`resolveTerminalLink`)ので、窓の root を替える前から持ち越したタブで `src/a.ts` を Command + クリックすると、接続先のペインの
 * フォルダを手元(や別のマシン)のパスとして開く。同じ利用者名の Mac どうしなら、手元の同じパスの別のファイルが開いてしまう。
 *
 * ## implementer への契約(test-writer 2026-12-23)
 * ```ts
 * // src/components/TerminalView.svelte の openPathLink(パスのリンク・OSC 8 の両方が通る)
 * //   tmux のタブで相対パスのとき、タブのマシンと窓の root のマシンを比べる:
 * //     タブのマシン= tmux.host(無ければ この Mac)・root のマシン= sshUriHost(rootUri)(`$lib/layout/drop`。ssh:// でなければ この Mac)
 * //     比べるのは書いたままの文字(`alice@nas:2222` と `nas` は別。落とし先の terminalTargetOf と同じ)。クリックした時の rootUri で決める
 * //   違う → tmux_pane_path を呼ばず、onOpenLink({ kind: 'not-found' }) を 1 回(既存の「基準のフォルダが決まらない」計画。ページは
 * //          要件60 と同じ `File or folder not found` を 1 回出す)。root のパスを基準にもしない
 * //   同じ → 今のまま(tmux_pane_path の答え。取れなければ root のパス)
 * // 変えないもの: 絶対パスと `~/…` のリンク・tmux でないタブ・Rust の tmux_pane_path
 * ```
 *
 * ## 赤の源
 * 今の openPathLink はタブのマシンを見ない: 「違うマシン」の it は、tmux_pane_path が呼ばれ、inside / outside の計画が渡るので赤。
 * 「変えないこと」の it は最初から緑の見張り。
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * 1. 開かないときは既存の知らせに合わせる: 計画 `not-found`(ssh のターミナルで接続先のホームが分からない `~/…` と同じ扱い)。新しい文は足さない
 * 2. ssh の root の窓に持ち越した この Mac のタブ(host 無し)も同じ決まりに含める。今は手元のペインのフォルダを接続先のパスとして開いており、
 *    同じ取り違えの逆向き。手元の root の窓の手元のタブは変わらない(TerminalView.req76s2.wiring.test.ts)
 * 3. 絶対パスと `~/…` にも同じ取り違えがあるが、今回は変えない(下の 1 件で今の動きを見張る。直すと決めたらこの期待を変える)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

// ---------------------------------------------------------------------------
// xterm.js と Tauri のモック(TerminalView.req76s2.wiring.test.ts と同じ形)
// ---------------------------------------------------------------------------

type ProvidedLink = { text: string; activate: (event: MouseEvent, text: string) => void };

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	modes = { mouseTrackingMode: 'none' };
	lines: string[] = [];
	buffer = { active: { getLine: (y: number) => ({ translateToString: () => this.lines[y] ?? '' }) } };
	linkProvider: { provideLinks: (y: number, cb: (links: ProvidedLink[] | undefined) => void) => void } | null = null;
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
	registerLinkProvider = vi.fn((p: MockTerminal['linkProvider']) => {
		this.linkProvider = p;
		return { dispose: vi.fn() };
	});
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData() {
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

/** ペインの今のフォルダ。手元にも接続先にも同じパスがある場面(同じ利用者名の Mac どうし)。 */
const PANE = '/Users/a/notes/deep';
let paneAnswer: string | null = PANE;
const invoke = vi.fn(async (cmd: string, _args?: Record<string, unknown>) => {
	if (cmd === 'tmux_open') return { id: 9, notice: null, baseDir: null, home: '/Users/a', hostName: 'mac.local' };
	if (cmd === 'tmux_pane_path') return paneAnswer;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const LOCAL_ROOT = 'file:///Users/a/notes';
const sshRoot = (host: string) => `ssh://${host}/Users/a/notes`;

const calls = (cmd: string) => invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
const settle = () => new Promise((r) => setTimeout(r, 30));

/** セッションのタブ(`host` のマシン。無ければ この Mac)を、root が `rootUri` の窓に出す。 */
async function mountTab(rootUri: string, host?: string) {
	const onStarted = vi.fn();
	const onOpenLink = vi.fn();
	const tmux = { session: 'notes', detachOthers: false, ...(host === undefined ? {} : { host }) };
	const result = render(TerminalView, { props: { onStarted, onOpenLink, tmux, front: true, rootUri } as never });
	await vi.waitFor(() => expect(onStarted).toHaveBeenCalled());
	return { ...result, term: MockTerminal.instances.at(-1)!, onOpenLink };
}

/** 1 行目の `text` のリンクを Command + クリックする。 */
async function commandClick(term: MockTerminal, text: string) {
	term.lines[0] = `M  ${text}`;
	expect(term.linkProvider, 'registerLinkProvider was called').not.toBeNull();
	const links = await new Promise<ProvidedLink[]>((done) => term.linkProvider!.provideLinks(1, (l) => done(l ?? [])));
	const link = links.find((l) => l.text === text);
	expect(link, `a link ${text}: ${JSON.stringify(links.map((l) => l.text))}`).toBeDefined();
	link!.activate({ metaKey: true } as MouseEvent, text);
	await settle();
}

beforeEach(() => {
	MockTerminal.instances = [];
	paneAnswer = PANE;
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
	cleanup();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 違うマシンのタブ
// ---------------------------------------------------------------------------

describe('契約9・19: 窓の root と違うマシンのセッションのタブでは、相対パスのリンクを開かない(見つからないの計画を 1 回)', () => {
	it.each([
		{ what: '手元の root に持ち越したリモートのタブ', root: LOCAL_ROOT, host: 'dev' },
		{ what: '別のマシンの ssh の root の窓のリモートのタブ', root: sshRoot('nas'), host: 'dev' },
		{ what: 'ssh の root の窓に持ち越した この Mac のタブ', root: sshRoot('dev'), host: undefined },
		{ what: 'ホストは書いたままの文字で比べる(ユーザーとポート)', root: sshRoot('alice@nas:2222'), host: 'nas' },
		{ what: 'ホストは書いたままの文字で比べる(ユーザー)', root: sshRoot('alice@nas'), host: 'bob@nas' },
	])('$what', async ({ root, host }) => {
		const { term, onOpenLink } = await mountTab(root, host);
		for (const [n, text] of ['src/a.ts:12:3', './a.md', '../a.md'].entries()) {
			await commandClick(term, text);
			expect(onOpenLink, text).toHaveBeenCalledTimes(n + 1);
			expect(onOpenLink, text).toHaveBeenLastCalledWith({ kind: 'not-found' });
		}
		expect(calls('tmux_pane_path'), 'そのペインのフォルダは使わないので聞かない').toEqual([]);
	});

	it('クリックした時の root で決まる: 同じマシンの root なら開き、窓の root を手元に替えた後は開かない。戻せばまた開く', async () => {
		const { term, onOpenLink, rerender } = await mountTab(sshRoot('dev'), 'dev');
		await commandClick(term, 'x/a.md');
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'inside', uri: `${sshRoot('dev')}/deep/x/a.md` });
		await rerender({ rootUri: LOCAL_ROOT } as never);
		await commandClick(term, 'x/a.md');
		expect(onOpenLink).toHaveBeenCalledTimes(2);
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'not-found' });
		await rerender({ rootUri: sshRoot('dev') } as never);
		await commandClick(term, 'x/a.md');
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'inside', uri: `${sshRoot('dev')}/deep/x/a.md` });
		expect(calls('tmux_pane_path')).toHaveLength(2);
	});
});

// ---------------------------------------------------------------------------
// 変えないこと(最初から緑の見張り)
// ---------------------------------------------------------------------------

describe('変えないこと', () => {
	it.each([
		{ what: 'root のマシンのセッションのタブ', root: sshRoot('dev'), host: 'dev' },
		{ what: 'ユーザーとポートまで同じ', root: sshRoot('alice@nas:2222'), host: 'alice@nas:2222' },
		{ what: '手元の root の窓の この Mac のタブ', root: LOCAL_ROOT, host: undefined },
	])('$what: 相対パスはペインの今のフォルダから、取れなければ root のパスから', async ({ root, host }) => {
		const { term, onOpenLink } = await mountTab(root, host);
		await commandClick(term, 'x/a.md');
		expect(calls('tmux_pane_path')).toEqual([{ id: 9 }]);
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'inside', uri: `${root}/deep/x/a.md` });
		paneAnswer = null;
		await commandClick(term, 'x/a.md');
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'inside', uri: `${root}/x/a.md` });
	});

	it('違うマシンのタブの絶対パスと ~/ のリンクは今のまま(判断の記録 3)', async () => {
		const { term, onOpenLink } = await mountTab(LOCAL_ROOT, 'dev');
		await commandClick(term, '/Users/a/notes/b.md');
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'inside', uri: `${LOCAL_ROOT}/b.md` });
		await commandClick(term, '~/notes/c.md');
		expect(onOpenLink).toHaveBeenLastCalledWith({ kind: 'inside', uri: `${LOCAL_ROOT}/c.md` });
		expect(calls('tmux_pane_path')).toEqual([]);
	});
});
