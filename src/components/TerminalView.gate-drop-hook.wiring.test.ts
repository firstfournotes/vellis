/**
 * 要件120 AC-120-9 の実機の通しのための口(ゲート用の口)— 部品 `TerminalView.svelte` の配線(component プロジェクト・JSDOM)。
 * 口が有効なとき(この file)。無効なとき口が無いことは TerminalView.gate-drop-hook-off.wiring.test.ts。実機の通しは
 * tests/e2e/specs/req120-gate.e2e.ts の `hook`(run-gate-spec.sh req120 hook)。
 *
 * webdriver が組み立てる drop は isTrusted でないので onDrop が弾く(この守りは残す)。本物のドラッグには Accessibility が要り、
 * 背景のセッションでは回せない(req-120.md の判断の記録 2026-12-20)。そこで、ゲート用のビルドだけで、onDrop の後段
 * (isTrusted と 'Files' の確かめを通ったあとの処理=落とされた File の一覧から、リモートか決め・進みを出し・送り・貼る)を
 * 呼べる口を window に出す。
 *
 * ## 口に乗せる仕組み(新しい仕組み・設定・環境変数を作らない)
 * 既存の機能の旗 `devtools_menu`(kind=dev。dev-features を入れて組み、channel が dev のときだけ真= scripts/e2e.sh と
 * run-gate-spec.sh のゲート用のビルド・手元の開発のビルド)。開発版(dev-release.yml: channel=preview・dev-features なし)と
 * 公開版(release.yml)では偽で、その payload に `devtools_menu` のキーが無いことを CI が確かめ、
 * src-tauri/tests/acceptance_issue810.rs の 1・6 が固定している。この旗が真のビルドでは、ページの JS は Web inspector から
 * 何でも動かせる(invoke も直接呼べる)ので、口はそれ以上の力を足さない(口は送りの確かめを飛ばせない)。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回5。implementer はこれに従う)
 * ```ts
 * // src/lib/terminal-remote-drop.ts に足す
 * export const GATE_DROP_HOOK = '__vellisGateTerminalDrop';   // window の上の口の名前
 * export const GATE_DROP_FLAG = 'devtools_menu';              // 口を出す条件の旗(既存)
 * // window[GATE_DROP_HOOK]: (files: File[]) => boolean
 * //   前面の(front が真の)TerminalView のもの。true = リモートのターミナルとして送りに回した(onDrop の後段と同じ)。
 * //   false = 手元のターミナル(何もしない: 手元のパスの読み= terminal_dropped_paths は呼ばない)
 * ```
 * - TerminalView の中で、onDrop の後段を 1 つの関数 `sendDroppedToRemote(transfer: { files: ArrayLike<File>; items?: ArrayLike<DataTransferItem> }): boolean`
 *   にまとめる(行き先= dropHost()・印= remoteDropRoute・droppedItems・sendDroppedFiles(… invoke(DROP_SEND_COMMAND, body, dropRouteOptions(route)) …)・
 *   dropUiForSend())。onDrop は今の `if (!event.isTrusted || !transfer || !Array.from(transfer.types).includes('Files')) return;` のあと
 *   `if (sendDroppedToRemote(transfer)) return;`、続けて今の手元の処理
 * - 口= `(files) => sendDroppedToRemote({ files })`。`featureFlags.isEnabled(GATE_DROP_FLAG)`(`$lib/flags.svelte`)と `front` が真の間だけ
 *   window[GATE_DROP_HOOK] に置き($effect)、偽になったら・部品が消えたら、自分の置いたものなら消す(delete)
 * - TerminalView は featureFlags.init() を呼ばない(旗はページが読み込む= +page.svelte の onMount。IPC を増やさない)
 *
 * ## 赤の源
 * GATE_DROP_HOOK・GATE_DROP_FLAG が無く、口も無いので、どのケースも赤(ソースの走査の「isTrusted の守り」は今も緑=見張り)。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ---------------------------------------------------------------------------
// xterm.js のモック(TerminalView.remote-drop.wiring.test.ts と同じ形)
// ---------------------------------------------------------------------------

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	modes = { mouseTrackingMode: 'none' };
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

class FakeChannel<T> {
	onmessage: (message: T) => void = () => void 0;
}
vi.mock('@tauri-apps/api/core', () => ({
	Channel: FakeChannel,
	invoke: vi.fn(async () => undefined),
	convertFileSrc: (p: string) => p
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ destroy: vi.fn(), close: vi.fn(), label: 'vellis-1', onCloseRequested: vi.fn(async () => () => void 0) })
}));

type Report = { written: string[]; failed: { name: string; reason: string }[]; folders: string[]; unreadable: string[] };
const emptyReport = (): Report => ({ written: [], failed: [], folders: [], unreadable: [] });

/** A local development build's get_build_info (dev-features compiled, channel dev): both dev flags on. */
const DEV_BUILD_INFO = { version: '0.0.0', buildNumber: '1', buildTime: '2026-12-20 12:00 JST', buildName: '', channel: 'dev', flags: { ai_marks: true, devtools_menu: true } };

let sendDropAnswer: (body: unknown) => Promise<Report> = async () => emptyReport();
const invoke = vi.fn(async (cmd: string, args?: unknown, _options?: unknown) => {
	if (cmd === 'get_build_info') return DEV_BUILD_INFO;
	if (cmd === 'terminal_spawn' || cmd === 'tmux_open' || cmd === 'claude_attach_open') return { id: 7, notice: null };
	if (cmd === 'terminal_dropped_paths') return ['/Users/a/Downloads/a.png'];
	if (cmd === 'terminal_send_drop') return sendDropAnswer(args);
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: unknown, options?: unknown) => invoke(cmd, args, options) }));

import TerminalView from './TerminalView.svelte';
import { featureFlags } from '$lib/flags.svelte';
import { droppedPathsText } from '$lib/terminal';
import * as drop from '$lib/terminal-remote-drop';
import { encodeDropRequest } from '$lib/terminal-remote-drop';

const HOOK = '__vellisGateTerminalDrop';
const SSH_ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const LOCAL_ROOT = 'file:///Users/a/proj';
const DROPS = '/home/alice/.cache/vellis/drops/20261220-120000-ab12';

type Hook = (files: File[]) => boolean;
const w = window as unknown as Record<string, unknown>;
const hook = (): Hook | undefined => w[HOOK] as Hook | undefined;

function calls(cmd: string): unknown[] {
	return invoke.mock.calls.filter(([c]) => c === cmd).map(([, args]) => args);
}

async function mountTerminal(props: Record<string, unknown>) {
	const result = render(TerminalView, { props: props as never });
	const started = props.tmux ? 'tmux_open' : 'terminal_spawn';
	await vi.waitFor(() => expect(calls(started)).toHaveLength(1));
	const term = MockTerminal.instances.at(-1)!;
	await vi.waitFor(() => expect(term.open).toHaveBeenCalledTimes(1));
	await new Promise((r) => setTimeout(r, 30));
	const host = term.element!;
	const screen = host.appendChild(document.createElement('div'));
	screen.className = 'xterm-screen';
	return { ...result, term, screen };
}

function status(container: HTMLElement): string {
	return (container.querySelector('.terminal-view .terminal-drop-status')?.textContent ?? '').trim();
}

function deferred<T>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

const settle = () => new Promise((r) => setTimeout(r, 50));

beforeAll(async () => {
	await featureFlags.init();
});

beforeEach(() => {
	MockTerminal.instances = [];
	sendDropAnswer = async () => emptyReport();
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

describe('ゲート用の口の名前と条件', () => {
	it('GATE_DROP_HOOK = "__vellisGateTerminalDrop"・GATE_DROP_FLAG = "devtools_menu"(既存の旗)', () => {
		const api = drop as unknown as Record<string, unknown>;
		expect(api.GATE_DROP_HOOK).toBe(HOOK);
		expect(api.GATE_DROP_FLAG).toBe('devtools_menu');
		expect(featureFlags.isEnabled('devtools_menu'), 'test setup: the dev build’s flag is on').toBe(true);
	});
});

describe('AC-120-9 の口(旗 devtools_menu が真のビルド): onDrop の後段を呼ぶ', () => {
	it('ssh の root のターミナル: 口に File(空白・日本語の名前)を渡すと、本物の drop と同じに送り・進みを出し・エスケープしたリモートのパスを貼る', async () => {
		const { term, container } = await mountTerminal({ rootUri: SSH_ROOT });
		await vi.waitFor(() => expect(typeof hook(), 'the front terminal’s hook is on window').toBe('function'));
		const pending = deferred<Report>();
		sendDropAnswer = () => pending.promise;
		const files = [new File(['png'], 'screen shot 1.png', { type: 'image/png' }), new File(['メモ'], '日本語 の メモ.txt', { type: 'text/plain' })];
		expect(hook()!(files), 'handed to the remote send').toBe(true);
		await vi.waitFor(() => expect(calls('terminal_send_drop')).toHaveLength(1));
		const enc = new TextEncoder();
		expect(Array.from(calls('terminal_send_drop')[0] as Uint8Array)).toEqual(
			Array.from(encodeDropRequest('alice@devbox:2222', [
				{ name: 'screen shot 1.png', bytes: enc.encode('png') },
				{ name: '日本語 の メモ.txt', bytes: enc.encode('メモ') }
			]))
		);
		expect(calls('terminal_dropped_paths'), 'the drag pasteboard is not read').toHaveLength(0);
		await vi.waitFor(() => expect(status(container)).toBe('Uploading 2 files to devbox…'));
		expect(term.paste).not.toHaveBeenCalled();
		const written = [`${DROPS}/screen shot 1.png`, `${DROPS}/日本語 の メモ.txt`];
		pending.resolve({ ...emptyReport(), written });
		await vi.waitFor(() => expect(term.paste).toHaveBeenCalledTimes(1));
		expect(term.paste).toHaveBeenCalledWith(droppedPathsText(written));
		expect(term.paste.mock.calls[0][0]).toBe(`${DROPS}/screen\\ shot\\ 1.png ${DROPS}/日本語\\ の\\ メモ.txt `);
		await vi.waitFor(() => expect(status(container)).toBe(''));
	});

	it('上限は飛ばさない: 合計 100MB を超えたら読まず・送らず Files over 100 MB in total cannot be sent.', async () => {
		const { term, container } = await mountTerminal({ rootUri: SSH_ROOT });
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		const read = vi.fn(async () => new ArrayBuffer(0));
		const big = { name: 'big.mov', size: 100 * 1024 * 1024 + 1, arrayBuffer: read } as unknown as File;
		expect(hook()!([big])).toBe(true);
		await vi.waitFor(() => expect(status(container)).toBe('Files over 100 MB in total cannot be sent.'));
		expect(read, 'not read').not.toHaveBeenCalled();
		expect(calls('terminal_send_drop')).toHaveLength(0);
		expect(term.paste).not.toHaveBeenCalled();
	});

	it('ホストの決め方は飛ばさない: 手元のターミナルでは false を返し、何も呼ばない・貼らない(手元のパスも読まない)', async () => {
		const { term } = await mountTerminal({ rootUri: LOCAL_ROOT, sshHost: null });
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		expect(hook()!([new File(['a'], 'a.png')])).toBe(false);
		await settle();
		expect(calls('terminal_send_drop')).toHaveLength(0);
		expect(calls('terminal_send_local_drop')).toHaveLength(0);
		expect(calls('terminal_dropped_paths')).toHaveLength(0);
		expect(term.paste).not.toHaveBeenCalled();
	});

	it('口は前面のターミナルのもの: front が偽の間は無く、真に戻ると出る。部品が消えたら無い', async () => {
		const props = { rootUri: SSH_ROOT, front: true };
		const { rerender, unmount } = await mountTerminal(props);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		await rerender({ ...props, front: false } as never);
		await vi.waitFor(() => expect(HOOK in window, 'not in front: no hook').toBe(false));
		await rerender({ ...props, front: true } as never);
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		unmount();
		await settle();
		expect(HOOK in window, 'gone with the terminal').toBe(false);
	});

	it('isTrusted の守りは残る: 口が出ていても、合成の drop(isTrusted が偽)では送らない・貼らない', async () => {
		const { term, screen } = await mountTerminal({ rootUri: SSH_ROOT });
		await vi.waitFor(() => expect(typeof hook()).toBe('function'));
		const ev = new Event('drop', { bubbles: true, cancelable: true });
		Object.defineProperty(ev, 'dataTransfer', {
			value: { types: ['Files'], files: [new File(['a'], 'a.png')], items: [], getData: () => '', setData: () => {}, clearData: () => {}, dropEffect: 'none', effectAllowed: 'all' }
		});
		expect(ev.isTrusted).toBe(false);
		screen.dispatchEvent(ev);
		await settle();
		expect(calls('terminal_send_drop')).toHaveLength(0);
		expect(calls('terminal_dropped_paths')).toHaveLength(0);
		expect(term.paste).not.toHaveBeenCalled();
	});
});

describe('口の作り(ソース): onDrop の後段の 1 つの関数を呼ぶだけ。条件は既存の旗だけ', () => {
	const raw = readFileSync(resolve(__dirname, 'TerminalView.svelte'), 'utf-8');
	const script = raw.slice(0, raw.indexOf('</script>'));
	const code = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

	it('onDrop は今の isTrusted・Files の確かめのあとで sendDroppedToRemote を呼ぶ(確かめは変えない)', () => {
		const guard = "if (!event.isTrusted || !transfer || !Array.from(transfer.types).includes('Files')) return;";
		const onDrop = code.indexOf('const onDrop = (event: DragEvent) =>');
		expect(onDrop, 'onDrop is in TerminalView.svelte').toBeGreaterThan(-1);
		const at = code.indexOf(guard, onDrop);
		expect(at, 'the isTrusted / Files guard is as before').toBeGreaterThan(onDrop);
		const next = code.indexOf('sendDroppedToRemote(transfer)', at);
		expect(next, 'onDrop hands the transfer to sendDroppedToRemote after the guard').toBeGreaterThan(at);
		expect(code.slice(onDrop, at), 'nothing runs before the guard').not.toMatch(/sendDroppedToRemote|invoke\(|droppedItems\(/);
	});

	it('送りの道は 1 つ: sendDroppedFiles と DROP_SEND_COMMAND の呼び出しは sendDroppedToRemote の中に 1 回だけ。口は sendDroppedToRemote を呼ぶ', () => {
		expect(code.match(/function sendDroppedToRemote\(/g) ?? [], 'one function for the later half of onDrop').toHaveLength(1);
		expect(code.match(/sendDroppedFiles\(/g) ?? []).toHaveLength(1);
		expect(code.match(/\(DROP_SEND_COMMAND\b/g) ?? []).toHaveLength(1);
		const fn = code.indexOf('function sendDroppedToRemote(');
		const send = code.indexOf('sendDroppedFiles(');
		const nextFn = code.indexOf('\n\tfunction ', fn + 1);
		expect(send > fn && (nextFn === -1 || send < nextFn), 'sendDroppedFiles is called inside sendDroppedToRemote').toBe(true);
		expect(code).toMatch(/sendDroppedToRemote\(\{\s*files\s*\}\)/);
		expect(code.match(/GATE_DROP_HOOK/g)?.length ?? 0, 'the hook is put on window and taken off by name').toBeGreaterThanOrEqual(2);
	});

	it('条件は既存の旗(featureFlags.isEnabled(GATE_DROP_FLAG))だけ。新しい環境変数・設定を見ない・旗を読み込まない(IPC を増やさない)', () => {
		expect(code).toMatch(/featureFlags\.isEnabled\(\s*GATE_DROP_FLAG\s*\)/);
		expect(code).not.toMatch(/featureFlags\.init\(/);
		expect(code).not.toMatch(/getBuildInfo\(|['"]get_build_info['"]/);
		expect(code).not.toMatch(/import\.meta\.env|process\.env|localStorage|sessionStorage|VITE_/);
	});
});
