/**
 * 要件102(Agents のパネル)ステージ1 周回2 の受け入れテスト — 部品 `TerminalView.svelte` の claude-attach の口
 * (docs/requirements/req-102.md 契約7 の 3・契約8 の 2・4・5 / AC-102-9・10 の部品の側。component プロジェクト・JSDOM)
 *
 * JSDOM には canvas と WebGL が無いので `@xterm/*` は `vi.mock` で差し替える(TerminalView.req95-tmux.wiring.test.ts と同じ)。
 * OSC 7501 を見るため、モックの Terminal に `parser.registerOscHandler` を持たせる。
 *
 * ## 実装への契約(test-writer 2026-12-10 周回2。implementer はこれに従う)
 * ```ts
 * claudeAttach?: { sessionId: string; name: string };
 *   // あれば terminal_spawn・tmux_open の代わりに
 *   // invoke('claude_attach_open', { sessionId, cols, rows, onOutput, onExit }) → { id, notice } → onStarted(id)
 *   // front(既定 true)が初めて true になるまで呼ばない(契約8 の 5「表になったときにつなぎ直す」。tmux と同じ)
 * onClaudeAttachFailed?: (message: string) => void;
 *   // claude_attach_open が Err → claudeAttachFailureMessage(reason, name)($lib/layout/claude-attach-tabs)を 1 行書き、
 *   // 親に知らせる(terminal_kill は呼ばない・onClose も呼ばない)
 * // 終了コード 0 → onClose・0 以外 → `[Process exited with code N]`(要件76 のまま=契約8 の 4)
 * // OSC 7501 の記録は agents_report_records に送らない(reportsProgramStatus('claude-attach') が偽=周回0 の 3:
 * //   attach のタブの 7501 は行にしない)。種類 terminal・tmux は今までどおり送る
 * ```
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type Listener<T> = (arg: T) => void;
type OscHandler = { ident: number; cb: (data: string) => boolean | Promise<boolean> };

class MockTerminal {
	static instances: MockTerminal[] = [];
	options: Record<string, unknown>;
	cols = 80;
	rows = 24;
	element: HTMLElement | null = null;
	unicode = { activeVersion: '6' };
	modes: { mouseTrackingMode: 'none' | 'x10' | 'vt200' | 'drag' | 'any' } = { mouseTrackingMode: 'none' };
	buffer = { active: { getLine: () => ({ translateToString: () => '' }) } };
	dataListeners: Listener<string>[] = [];
	osc: OscHandler[] = [];
	parser = {
		registerOscHandler: vi.fn((ident: number, cb: OscHandler['cb']) => {
			this.osc.push({ ident, cb });
			return { dispose: vi.fn() };
		}),
	};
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
		const screen = document.createElement('div');
		screen.className = 'xterm-screen';
		el.appendChild(screen);
	});
	loadAddon = vi.fn((addon: { activate?: (t: MockTerminal) => void }) => {
		addon.activate?.(this);
	});
	attachCustomKeyEventHandler = vi.fn();
	registerLinkProvider = vi.fn(() => ({ dispose: vi.fn() }));
	constructor(options: Record<string, unknown>) {
		this.options = { ...options };
		MockTerminal.instances.push(this);
	}
	onData(cb: Listener<string>) {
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
	/** xterm.js が OSC 7501 を受けたときのように、登録された受け手に渡す。 */
	async osc7501(data: string) {
		for (const h of this.osc.filter((o) => o.ident === 7501)) await h.cb(data);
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
	static instances: FakeChannel<unknown>[] = [];
	onmessage: (message: T) => void = () => void 0;
	constructor(handler?: (message: T) => void) {
		if (handler) this.onmessage = handler;
		FakeChannel.instances.push(this as FakeChannel<unknown>);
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

type Started = { id: number; notice: string | null };
let attachAnswer: () => Promise<Started> = async () => ({ id: 9, notice: null });
const calls: Array<{ cmd: string; args: Record<string, unknown> | undefined }> = [];
const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	calls.push({ cmd, args });
	if (cmd === 'claude_attach_open') return attachAnswer();
	if (cmd === 'tmux_open') return { id: 7, notice: null };
	if (cmd === 'terminal_spawn') return { id: 1, notice: null };
	return undefined;
});
vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invoke(cmd, args) }));

import TerminalView from './TerminalView.svelte';
import { CLAUDE_ATTACH_GONE_ERROR, claudeAttachGoneMessage } from '$lib/layout/claude-attach-tabs';

const ATTACH = { sessionId: 'd14cba8b', name: 'fix-tests' };
const of = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const term = () => MockTerminal.instances.at(-1)!;
const written = () => term().write.mock.calls.map((c) => (typeof c[0] === 'string' ? c[0] : new TextDecoder().decode(c[0]))).join('');

async function flush() {
	await tick();
	await Promise.resolve();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

beforeEach(() => {
	MockTerminal.instances = [];
	FakeChannel.instances = [];
	calls.length = 0;
	invoke.mockClear();
	attachAnswer = async () => ({ id: 9, notice: null });
});

afterEach(() => {
	cleanup();
});

// ---------------------------------------------------------------------------
// AC-102-9 起動の口
// ---------------------------------------------------------------------------

describe('AC-102-9: claudeAttach prop があれば claude_attach_open でつなぐ(terminal_spawn・tmux_open は呼ばない)', () => {
	it('invoke("claude_attach_open", { sessionId, cols, rows, onOutput, onExit }) → onStarted(id)。名前もコマンドの文字も渡さない', async () => {
		const onStarted = vi.fn();
		render(TerminalView, { props: { claudeAttach: ATTACH, onStarted } as never });
		await waitFor(() => expect(of('claude_attach_open')).toHaveLength(1));
		const args = of('claude_attach_open')[0].args!;
		expect(Object.keys(args).sort()).toEqual(['cols', 'onExit', 'onOutput', 'rows', 'sessionId']);
		expect(args.sessionId).toBe('d14cba8b');
		expect(typeof args.cols).toBe('number');
		expect(typeof args.rows).toBe('number');
		expect(args.onOutput).toBeInstanceOf(FakeChannel);
		expect(args.onExit).toBeInstanceOf(FakeChannel);
		expect(of('terminal_spawn')).toHaveLength(0);
		expect(of('tmux_open')).toHaveLength(0);
		await waitFor(() => expect(onStarted).toHaveBeenCalledWith(9));
	});

	it('出力は書き・キー入力は terminal_write(同じ PTY の口)', async () => {
		render(TerminalView, { props: { claudeAttach: ATTACH } as never });
		await waitFor(() => expect(of('claude_attach_open')).toHaveLength(1));
		const { onOutput } = of('claude_attach_open')[0].args as { onOutput: FakeChannel<Uint8Array> };
		await flush();
		onOutput.onmessage(new TextEncoder().encode('Attached to d14cba8b'));
		expect(written()).toContain('Attached to d14cba8b');
		term().dataListeners.forEach((l) => l('y'));
		await waitFor(() => expect(invoke).toHaveBeenCalledWith('terminal_write', { id: 9, data: Array.from(new TextEncoder().encode('y')) }));
	});
});

// ---------------------------------------------------------------------------
// AC-102-10 終わり方・つなぎ直し・無くなっていたとき
// ---------------------------------------------------------------------------

describe('AC-102-10: 終了コード 0 でタブを閉じ、0 以外は残して [Process exited with code N](契約8 の 4)', () => {
	it('0 → onClose', async () => {
		const onClose = vi.fn();
		render(TerminalView, { props: { claudeAttach: ATTACH, onClose } as never });
		await waitFor(() => expect(of('claude_attach_open')).toHaveLength(1));
		await flush();
		(of('claude_attach_open')[0].args!.onExit as FakeChannel<number>).onmessage(0);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('0 以外 → 残して終了コードの行', async () => {
		const onClose = vi.fn();
		render(TerminalView, { props: { claudeAttach: ATTACH, onClose } as never });
		await waitFor(() => expect(of('claude_attach_open')).toHaveLength(1));
		await flush();
		(of('claude_attach_open')[0].args!.onExit as FakeChannel<number>).onmessage(3);
		expect(onClose).not.toHaveBeenCalled();
		expect(written()).toContain('[Process exited with code 3]');
	});
});

describe('AC-102-10: 復元のつなぎ直しは表になったとき(front)', () => {
	it('front=false の間は claude_attach_open を呼ばず、front=true になったら 1 回だけ呼ぶ', async () => {
		const { rerender } = render(TerminalView, { props: { claudeAttach: ATTACH, front: false } as never });
		await flush();
		await flush();
		expect(of('claude_attach_open')).toHaveLength(0);
		expect(of('terminal_spawn')).toHaveLength(0);
		await rerender({ claudeAttach: ATTACH, front: true } as never);
		await waitFor(() => expect(of('claude_attach_open')).toHaveLength(1));
		await rerender({ claudeAttach: ATTACH, front: false } as never);
		await rerender({ claudeAttach: ATTACH, front: true } as never);
		await flush();
		expect(of('claude_attach_open')).toHaveLength(1);
	});

	it('無くなっていた(Rust の gone の誤り)→ `Background session <名前> is no longer running.` を 1 行書いて onClaudeAttachFailed', async () => {
		attachAnswer = async () => {
			throw CLAUDE_ATTACH_GONE_ERROR;
		};
		const onClaudeAttachFailed = vi.fn();
		const onClose = vi.fn();
		render(TerminalView, { props: { claudeAttach: ATTACH, onClaudeAttachFailed, onClose } as never });
		const line = claudeAttachGoneMessage('fix-tests');
		expect(line).toBe('Background session fix-tests is no longer running.');
		await waitFor(() => expect(onClaudeAttachFailed).toHaveBeenCalledWith(line));
		expect(written()).toContain(line);
		expect(of('terminal_kill')).toHaveLength(0);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('ほかの誤り(Error)もその 1 行で親に知らせる', async () => {
		attachAnswer = async () => {
			throw new Error('Claude Code was not found.');
		};
		const onClaudeAttachFailed = vi.fn();
		render(TerminalView, { props: { claudeAttach: ATTACH, onClaudeAttachFailed } as never });
		await waitFor(() => expect(onClaudeAttachFailed).toHaveBeenCalledWith('Claude Code was not found.'));
	});
});

// ---------------------------------------------------------------------------
// AC-102-10 attach のタブの OSC 7501 は行にしない(周回0 の 3)。terminal・tmux は今までどおり
// ---------------------------------------------------------------------------

describe('AC-102-10: claude-attach のタブの OSC 7501 は agents_report_records に送らない', () => {
	it('claude-attach: 記録が来ても送らない', async () => {
		render(TerminalView, { props: { claudeAttach: ATTACH } as never });
		await waitFor(() => expect(of('claude_attach_open')).toHaveLength(1));
		await flush();
		await term().osc7501('state=done:app=claude-code');
		await term().osc7501('state=working:app=claude-code');
		await flush();
		expect(of('agents_report_records')).toHaveLength(0);
	});

	it('種類 terminal(prop 無し)は今までどおり送る', async () => {
		render(TerminalView, {});
		await waitFor(() => expect(of('terminal_spawn')).toHaveLength(1));
		await flush();
		expect(term().osc.some((o) => o.ident === 7501)).toBe(true);
		await term().osc7501('state=done:app=claude-code');
		await waitFor(() => expect(of('agents_report_records').length).toBeGreaterThanOrEqual(1));
		expect(of('agents_report_records').at(-1)!.args).toMatchObject({ sessionId: 1 });
	});

	it('種類 tmux も今までどおり送る', async () => {
		render(TerminalView, { props: { tmux: { session: 'vellis', detachOthers: false } } });
		await waitFor(() => expect(of('tmux_open')).toHaveLength(1));
		await flush();
		await term().osc7501('state=done:app=codex');
		await waitFor(() => expect(of('agents_report_records').length).toBeGreaterThanOrEqual(1));
		expect(of('agents_report_records').at(-1)!.args).toMatchObject({ sessionId: 7 });
	});
});
