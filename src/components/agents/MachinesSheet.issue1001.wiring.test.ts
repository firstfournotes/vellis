/**
 * Issue #1001(要件98 の試用での確認項目 6 の後半)の受け入れテスト — 日本語の変換中(isComposing)の Escape で Machines のシートが
 * 閉じないこと(component プロジェクト・JSDOM)。
 *
 * 試用での確認項目 6「日本語の変換中の Escape でシートが閉じないか」。変換中の Escape は IME が変換を取り消すための鍵で、シートを
 * 閉じてはいけない。WebKit は変換中の keydown を `isComposing: true`・`keyCode: 229` で送る。
 *
 * - シートの部品(`MachinesSheet.svelte`)は window で Escape を受ける(要件98 周回3 の code-review 1)。変換中の Escape では `onDone` を
 *   呼ばない(フォーカスがシートの中でも外でも)。変換が終わった後の普通の Escape では 1 回
 * - 書類の窓では、シートは Dashboard の上に開く。Dashboard(`sheetOpen: true`)も変換中の Escape で閉じない。続く普通の Escape は
 *   シートだけを閉じ、Dashboard は閉じない(同じ Escape で 2 つ閉じない)
 * - 実機の確かめは `tests/e2e/specs/issue1001-gate.e2e.ts` の G2(書類の窓と Agents の窓。webdriver で合成の keydown を送る)
 *
 * **今のコードでの見込み**: 緑(`handleWindowKeyDown` と Dashboard の Escape に `isComposing` の見送りがある)。変換中の Escape の
 * 試験が無かったので足す(壊れたら赤になる)。
 *
 * ## 判断の記録(test-writer 2026-12-13)
 * - 変換中の印は `isComposing: true` で表す(受け入れ基準の言葉)。WebKit が送る形に合わせて `keyCode: 229` も付けた形と、
 *   `isComposing` だけの形の両方で確かめる。`isComposing: false` で `keyCode: 229` だけの keydown(Safari で確定の Enter に見られる形)
 *   を見送るかは、このファイルでは縛らない(#1001 の受け入れ基準は isComposing)
 * - (2026-12-13 追記)上の「縛らない」とした形は、dev-issue-1001 #1 の試用で不具合になった(Issue #1026: 入力中の文字を取り消す
 *   2 回目の Escape でシートが閉じる)。`isComposing: false`・`keyCode: 229` の Escape(実機で確かめられた形)で閉じないことは
 *   `MachinesSheet.issue1026.wiring.test.ts` が縛る。このファイルの期待は変えていない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { tick, type Component, type ComponentProps } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/events', () => ({ listen: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import { listen } from '$lib/events';
import type { SshHostList } from '$lib/agents/snapshot';
import MachinesSheetModule from './MachinesSheet.svelte';
import Dashboard from '../Dashboard.svelte';
import { contextMenu } from '../../stores/context-menu.svelte';

const MachinesSheet = MachinesSheetModule as unknown as Component<Record<string, unknown>>;
const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

const hosts: SshHostList = { config_hosts: ['mac-mini', 'nas'], selected: ['nas'], warnings: [] };

const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
	await tick();
}

/** The keydown WebKit sends for Escape while the IME holds marked text (`keyCode` 229 when `withKeyCode`). */
function composingEscape(withKeyCode: boolean): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: true, bubbles: true, cancelable: true });
	if (withKeyCode) Object.defineProperty(event, 'keyCode', { get: () => 229 });
	return event;
}
function plainEscape(): KeyboardEvent {
	return new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
}
async function send(target: EventTarget, event: KeyboardEvent) {
	target.dispatchEvent(event);
	await tick();
	await flushAsync();
}

async function renderSheet() {
	const onSetRemoteHosts = vi.fn((_hosts: string[]) => {});
	const onDone = vi.fn(() => {});
	const result = render(MachinesSheet, { props: { sshHosts: hosts, onSetRemoteHosts, onDone } });
	await settle();
	return { ...result, onSetRemoteHosts, onDone };
}

beforeEach(() => {
	listenMock.mockImplementation(async () => () => {});
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'tmux_list':
				return { available: true, remote: false, defaultName: 'x', rows: [], groups: [] };
			case 'list_history':
			case 'list_bookmarks':
			case 'list_missing_paths':
				return [];
			case 'scan_recently_modified':
				return { generation: Number(args?.generation), files: [], folders: 0, truncated: false };
			default:
				return null;
		}
	});
	vi.stubGlobal('alert', vi.fn());
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('試用での確認項目 6: 変換中(isComposing)の Escape でシートは閉じない', () => {
	it('フォーカスがシートの中(Filter): 変換中の Escape(isComposing・keyCode 229)では onDone を呼ばない', async () => {
		const { onDone } = await renderSheet();
		const filter = screen.getByTestId('machines-filter');
		expect(document.activeElement, 'the focus is in the sheet (Filter) when it opens').toBe(filter);
		const event = composingEscape(true);
		await send(filter, event);
		expect(event.isComposing && event.keyCode === 229, 'the event is the composing Escape').toBe(true);
		expect(onDone).not.toHaveBeenCalled();
		expect(screen.getByTestId('machines-sheet')).toBeTruthy();
	});

	it('isComposing だけの Escape でも呼ばない', async () => {
		const { onDone } = await renderSheet();
		await send(screen.getByTestId('machines-filter'), composingEscape(false));
		expect(onDone).not.toHaveBeenCalled();
	});

	it('フォーカスがシートの外(body)でも、変換中の Escape では呼ばない', async () => {
		const { onDone } = await renderSheet();
		(document.activeElement as HTMLElement | null)?.blur();
		await send(document.body, composingEscape(true));
		expect(onDone).not.toHaveBeenCalled();
	});

	it('変換中の Escape を何度送っても閉じず、変換が終わった後の普通の Escape で 1 回', async () => {
		const { onDone } = await renderSheet();
		const filter = screen.getByTestId('machines-filter');
		await send(filter, composingEscape(true));
		await send(filter, composingEscape(true));
		expect(onDone).not.toHaveBeenCalled();
		await send(filter, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
	});

	it('変換中の Escape は既定の動作を止めない(IME に任せる=preventDefault しない)', async () => {
		await renderSheet();
		const event = composingEscape(true);
		await send(screen.getByTestId('machines-filter'), event);
		expect(event.defaultPrevented).toBe(false);
	});
});

describe('試用での確認項目 6: 書類の窓(Dashboard の上のシート)— 変換中の Escape ではどちらも閉じず、普通の Escape はシートだけ', () => {
	async function mountBoth() {
		const onClose = vi.fn();
		const dashboardProps = {
			error: null,
			currentRoot: null,
			onOpened: vi.fn(),
			onClose,
			onPickFolder: vi.fn(),
			remoteHosts: [],
			sheetOpen: true,
		};
		render(Dashboard, { props: dashboardProps as unknown as ComponentProps<typeof Dashboard> });
		await settle();
		const sheet = await renderSheet();
		return { onClose, onDone: sheet.onDone };
	}

	it('変換中の Escape: シートの onDone も Dashboard の onClose も呼ばない', async () => {
		const { onClose, onDone } = await mountBoth();
		const filter = screen.getByTestId('machines-filter');
		await send(filter, composingEscape(true));
		await send(document.body, composingEscape(false));
		expect(onDone).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();
	});

	it('続く普通の Escape: シートの onDone を 1 回、Dashboard の onClose は呼ばない', async () => {
		const { onClose, onDone } = await mountBoth();
		const filter = screen.getByTestId('machines-filter');
		await send(filter, composingEscape(true));
		await send(filter, plainEscape());
		expect(onDone).toHaveBeenCalledTimes(1);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('シートが無い(sheetOpen: false)Dashboard も、変換中の Escape では閉じない', async () => {
		const onClose = vi.fn();
		render(Dashboard, {
			props: { error: null, currentRoot: null, onOpened: vi.fn(), onClose, onPickFolder: vi.fn(), remoteHosts: [] } as unknown as ComponentProps<
				typeof Dashboard
			>,
		});
		await settle();
		await send(document.body, composingEscape(true));
		expect(onClose).not.toHaveBeenCalled();
		await send(document.body, plainEscape());
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
