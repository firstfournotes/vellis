/**
 * Issue #1080 の受け入れテスト — `TerminalView.svelte` がつなげなかったときにターミナルへ書く 1 行(AC6・AC5 の tmux_open・AC8。
 * component プロジェクト・JSDOM。準備は TerminalView.req98-remote.wiring.test.ts・TerminalView.req102-attach.wiring.test.ts の写し)。
 *
 * ## implementer への契約(test-writer 決定 2026-12-23)
 * - tmux のタブ: `tmux_open` の失敗の文は、改行・タブ(`\r` `\n` `\t`)の並びを空白 1 つに置き換えてから `sanitizeUntrustedText` に通し、
 *   `<文>\r\n` の 1 行で書く(2026-12-23 のレビューの指摘。先に通すと前後の語がくっつく)。`onTmuxFailed` には**生の文**を渡す
 *   (ページの `tmuxFailureEmptiesTab` が生の名前の文と完全一致で照合する)
 * - claude-attach のタブ: `claudeAttachFailureMessage(生の文, 名前)` の答え(1 行目を取り出した後)を `sanitizeUntrustedText` に通して書く
 *   (先に通すと改行が落ち、2 行目以降までつながって出る)
 * - `tmux_open` の `session` は生の名前
 *
 * ## 赤の源(実装の前)
 * 今は生の文をそのまま書くので値で赤。`onTmuxFailed` の生の文・`tmux_open` の生の名前・普通の文は実装の前から緑(守り)。
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - `onClaudeAttachFailed` に渡す文が生か通したものかは固定しない(照合に使わない。知らせの行の表示はページのテストで縛る)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	modes = { mouseTrackingMode: 'none' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	parser = { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) };
	write = vi.fn((_data: string | Uint8Array, cb?: () => void) => {
		cb?.();
	});
	clear = vi.fn();
	focus = vi.fn();
	dispose = vi.fn();
	paste = vi.fn();
	clearSelection = vi.fn();
	open = vi.fn((el: HTMLElement) => {
		this.element = el;
	});
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => {
		addon.activate?.(this);
	});
	attachCustomKeyEventHandler = vi.fn();
	registerLinkProvider = vi.fn(() => ({ dispose: vi.fn() }));
	onData = () => ({ dispose: () => void 0 });
	onBinary = () => ({ dispose: () => void 0 });
	onResize = () => ({ dispose: () => void 0 });
	onBell = () => ({ dispose: () => void 0 });
	onSelectionChange = () => ({ dispose: () => void 0 });
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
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

/** tmux_open・claude_attach_open の失敗の文(Rust の Err)。 */
let failure = '';
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'tmux_open' || cmd === 'claude_attach_open') throw failure;
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { CLAUDE_ATTACH_GONE_ERROR, claudeAttachGoneMessage } from '$lib/layout/claude-attach-tabs';
import { tmuxFailureEmptiesTab } from '$lib/layout/tmux-tabs';
import { tmuxSessionGoneMessage } from '$lib/tmux-panel';

const RAW = 'ev\u202Eil\u200B-work';
const SHOWN = 'evil-work';
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';

/** ターミナルに文字列で書いたもの(PTY の出力は無い)。 */
const written = () => MockTerminal.instances.flatMap((t) => t.write.mock.calls.map((c) => c[0]));

async function failTmux(message: string, tmux: { session: string; detachOthers: boolean; host?: string }) {
	failure = message;
	const onTmuxFailed = vi.fn();
	render(TerminalView, { props: { tmux, onTmuxFailed } });
	await waitFor(() => expect(onTmuxFailed).toHaveBeenCalledTimes(1));
	return onTmuxFailed;
}

async function failAttach(message: string, name: string) {
	failure = message;
	const onClaudeAttachFailed = vi.fn();
	render(TerminalView, { props: { claudeAttach: { sessionId: 'd14cba8b', name }, onClaudeAttachFailed } });
	await waitFor(() => expect(onClaudeAttachFailed).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
	MockTerminal.instances = [];
	calls.length = 0;
	invoke.mockClear();
});

afterEach(() => {
	cleanup();
});

describe('AC6: tmux のタブがつなげなかったときの 1 行', () => {
	it('この Mac: 書く 1 行は sanitize した文字・onTmuxFailed には生の文・tmux_open には生の名前', async () => {
		const message = tmuxSessionGoneMessage(RAW);
		const onTmuxFailed = await failTmux(message, { session: RAW, detachOthers: false });
		expect(onTmuxFailed).toHaveBeenCalledWith(message);
		expect(calls.find((c) => c.cmd === 'tmux_open')?.args?.session).toBe(RAW);
		expect(written()).toEqual([`${tmuxSessionGoneMessage(SHOWN)}\r\n`]);
	});

	it('ssh: 渡った文で tmuxFailureEmptiesTab が今までどおり「もう無い」と分かる', async () => {
		const onTmuxFailed = await failTmux(tmuxSessionGoneMessage(RAW), { session: RAW, detachOthers: false, host: 'nas' });
		expect(tmuxFailureEmptiesTab(onTmuxFailed.mock.calls[0][0], RAW, 'nas')).toBe(true);
	});

	it('文の中の改行・エスケープ列も端末に届かない(1 行のまま)', async () => {
		const message = "Can't connect to nas.\u001b]0;owned\u0007\nsecond\u202E line";
		const onTmuxFailed = await failTmux(message, { session: 'main', detachOthers: false, host: 'nas' });
		expect(onTmuxFailed).toHaveBeenCalledWith(message);
		expect(written()).toEqual(["Can't connect to nas.]0;owned second line\r\n"]);
	});

	it('複数行の文: 改行・タブの並びは空白 1 つ(前後の語がくっつかない)・onTmuxFailed には生の文', async () => {
		const message = 'line one\r\n\tline two\nline\tthree';
		const onTmuxFailed = await failTmux(message, { session: 'main', detachOthers: false });
		expect(onTmuxFailed).toHaveBeenCalledWith(message);
		expect(written()).toEqual(['line one line two line three\r\n']);
	});
});

describe('AC6: claude-attach のタブがつなげなかったときの 1 行', () => {
	it('無くなっていた: 名前は sanitize した文字', async () => {
		await failAttach(CLAUDE_ATTACH_GONE_ERROR, RAW);
		expect(written()).toEqual([`${claudeAttachGoneMessage(SHOWN)}\r\n`]);
	});

	it('ほかの誤り: 最初の行だけを sanitize して書く(2 行目はつながらない)', async () => {
		await failAttach('Claude\u200B Code was not\u202E found.\nsecond line', 'fix-tests');
		expect(written()).toEqual(['Claude Code was not found.\r\n']);
	});
});

describe('AC8: 普通の名前・ZWJ の絵文字は今までと同じ 1 行', () => {
	it('tmux のタブ', async () => {
		for (const name of ['vellis', `${FAMILY} home`]) {
			MockTerminal.instances = [];
			const message = tmuxSessionGoneMessage(name);
			await failTmux(message, { session: name, detachOthers: false });
			expect(written()).toEqual([`${message}\r\n`]);
			cleanup();
		}
	});

	it('claude-attach のタブ', async () => {
		await failAttach(CLAUDE_ATTACH_GONE_ERROR, 'fix-tests');
		expect(written()).toEqual([`${claudeAttachGoneMessage('fix-tests')}\r\n`]);
	});
});
