/**
 * Issue #1034 の受け入れテスト — Dashboard の Escape(`handleWindowKeyDown`。window の capture で受け、ドラッグの取りやめ・
 * メニューを閉じる・戻る〔onClose〕)で、変換を取り消す Escape(`isComposing: false`・`keyCode: 229`)では何もしない
 * (component プロジェクト・Dashboard を JSDOM にマウント。Dashboard.wiring.test.ts と同じ作り)。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape では onClose を呼ばない・ドラッグをやめない。preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり onClose を 1 回・
 *    ドラッグの途中ならドラッグをやめるだけ(Dashboard.wiring.test.ts の AC-83-24 (13)・(8) と同じ作りで keyCode 27 も見る)
 * 3. 変換中(`isComposing: true`)の Escape では onClose を呼ばない(今までどおり)
 *
 * **実装の前に赤になる理由**: 今の `handleWindowKeyDown` は `e.isComposing` だけを見るので、keyCode 229 の Escape で onClose を呼び、
 * ドラッグの途中ならドラッグをやめる(preventDefault もする)→ 1 が赤。2・3 は今も緑。
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - 「メニューが開いているときの keyCode 229 の Escape」は書かない。右クリックのメニュー(ContextMenu.svelte)は自分の window の
 *   keydown でも Escape で閉じ、そちらは直さない受け手(メニューだけの受け手=外す)なので、Dashboard を直しても直さなくてもメニューは
 *   閉じ、onClose も呼ばれない(見分けられない)
 * - tmux のセッションのメニュー(`tmuxMenu`)の Escape は、同じ 1 行の判定(Escape の受け手の入口)の後ろの枝なので、onClose と
 *   ドラッグの 2 つで入口を確かめる
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';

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
import type { Bookmark } from '$lib/bookmarks';
import Dashboard from './Dashboard.svelte';
import { windowState } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { bookmarks } from '../stores/bookmarks.svelte';

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

type Handler = (e: { payload: unknown }) => void;
const handlers: Record<string, Handler[]> = {};
/** ストアの `bookmarks_changed` の handler(最初の init で 1 回だけ購読する。Dashboard.wiring.test.ts と同じ扱い)。 */
let storeHandlers: Handler[] | null = null;

const AURORA = 'file:///Users/x/aurora';
const PLAN = 'file:///Users/x/aurora/plan.md';
const SSH_FOLDER = 'ssh://alice@host:22/srv/notes';
const BOOKMARKS: Bookmark[] = [
	{ uri: AURORA, kind: 'folder' },
	{ uri: PLAN, kind: 'file' },
	{ uri: SSH_FOLDER, kind: 'folder' },
];

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		switch (cmd) {
			case 'list_history':
				return [AURORA];
			case 'list_bookmarks':
				return BOOKMARKS;
			case 'list_missing_paths':
				return [];
			case 'scan_recently_modified':
				return { generation: Number(args?.generation), files: [], folders: 1, truncated: false };
			case 'add_bookmark':
			case 'remove_bookmark':
			case 'move_bookmark':
				return bookmarks.list;
			default:
				return null;
		}
	});
}

const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const argsOf = (cmd: string) => callsOf(cmd).map((c) => c[1] as Record<string, unknown> | undefined);
const flushAsync = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await flushAsync();
	await flushAsync();
	await tick();
}

function emit(event: string, payload: unknown) {
	const hs = handlers[event] ?? [];
	expect(hs.length, `someone subscribed to ${event}`).toBeGreaterThan(0);
	for (const h of hs) h({ payload });
}

type DashboardProps = ComponentProps<typeof Dashboard>;

async function mountDashboard() {
	const onClose = vi.fn();
	const props = {
		error: null,
		currentRoot: null,
		onOpened: vi.fn(),
		onClose,
		onPickFolder: vi.fn(),
	} as unknown as DashboardProps;
	const result = render(Dashboard, { props });
	await settle();
	await settle();
	return { ...result, onClose };
}

// --- Escape の形 ------------------------------------------------------------------------------------

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
const COMPOSING: EscapeShape = { name: 'isComposing true・keyCode 229(変換中)', isComposing: true, keyCode: 229 };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true });
	if (shape.keyCode !== null) {
		const keyCode = shape.keyCode;
		Object.defineProperty(event, 'keyCode', { get: () => keyCode });
		Object.defineProperty(event, 'which', { get: () => keyCode });
	}
	return event;
}

async function press(target: EventTarget, shape: EscapeShape): Promise<KeyboardEvent> {
	const event = escapeKey(shape);
	target.dispatchEvent(event);
	await tick();
	return event;
}

// --- 掴み手のドラッグ(Dashboard.wiring.test.ts の AC-83-24 (8) と同じ作り) ------------------------------

const TILE_W = 100;
const tiles = () => [...document.querySelectorAll<HTMLButtonElement>('.bookmark-tile')];
const addTile = () => document.querySelector<HTMLButtonElement>('.add-bookmark')!;
const tileOf = (uri: string) => {
	const found = tiles().filter((t) => t.title === uri);
	expect(found, `exactly one tile with title === ${uri}`).toHaveLength(1);
	return found[0]!;
};

/** タイルの rect を横一列に差し、`document.elementFromPoint` も同じ値で答える。 */
function layoutTiles() {
	const all = [...tiles(), addTile()];
	all.forEach((tile, i) => {
		const rect = { x: i * TILE_W, y: 0, left: i * TILE_W, right: (i + 1) * TILE_W, top: 0, bottom: 50, width: TILE_W, height: 50, toJSON: () => ({}) };
		tile.getBoundingClientRect = () => rect as DOMRect;
		for (const child of tile.querySelectorAll<HTMLElement>('*')) child.getBoundingClientRect = () => rect as DOMRect;
	});
	document.elementFromPoint = (x: number, y: number) => {
		if (y < 0 || y > 50) return null;
		return all[Math.floor(x / TILE_W)] ?? null;
	};
}

const pointer = (x: number, y = 25) => ({ clientX: x, clientY: y, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, isPrimary: true });

/** 1 枚目の掴み手を押して 2 枚目の上まで動かす(ドラッグの途中)。 */
async function dragHalfway() {
	layoutTiles();
	const grip = tileOf(AURORA).querySelector<HTMLElement>('.bookmark-grip');
	expect(grip, 'the tile has a grip').not.toBeNull();
	await fireEvent.pointerDown(grip!, pointer(10));
	await fireEvent.pointerMove(grip!, pointer(30));
	await fireEvent.pointerMove(grip!, pointer(150));
	return grip!;
}

/** 3 枚目の上で離す。 */
async function dropOnThird(grip: HTMLElement) {
	await fireEvent.pointerUp(grip, { ...pointer(250), buttons: 0 });
	await settle();
}

beforeEach(async () => {
	for (const k of Object.keys(handlers)) delete handlers[k];
	listenMock.mockImplementation(async (event, handler) => {
		(handlers[event] ??= []).push(handler as Handler);
		return () => {};
	});
	installInvoke();
	vi.stubGlobal('alert', vi.fn());
	windowState.version = '1.2.3';
	await bookmarks.init();
	storeHandlers ??= [...(handlers['bookmarks_changed'] ?? [])];
	handlers['bookmarks_changed'] = [...storeHandlers];
	emit('bookmarks_changed', BOOKMARKS);
	await tick();
	const proto = Element.prototype as unknown as Record<string, unknown>;
	if (typeof proto['setPointerCapture'] !== 'function') proto['setPointerCapture'] = () => {};
	if (typeof proto['releasePointerCapture'] !== 'function') proto['releasePointerCapture'] = () => {};
	if (typeof proto['hasPointerCapture'] !== 'function') proto['hasPointerCapture'] = () => false;
	invokeMock.mockClear();
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('Issue #1034: Dashboard の Escape(戻る)', () => {
	it('1: keyCode 229・isComposing false の Escape では onClose を呼ばない。preventDefault もしない', async () => {
		const { onClose } = await mountDashboard();
		const event = await press(window, CANCELLING);
		expect(onClose).not.toHaveBeenCalled();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it('1: フォーカスが中の要素にあっても(body から)、keyCode 229 の Escape では onClose を呼ばない', async () => {
		const { onClose } = await mountDashboard();
		const event = await press(document.body, CANCELLING);
		expect(onClose).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり onClose を 1 回', async (shape) => {
		const { onClose } = await mountDashboard();
		await press(window, shape);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('3: 変換中(isComposing true)の Escape では onClose を呼ばない', async () => {
		const { onClose } = await mountDashboard();
		await press(window, COMPOSING);
		expect(onClose).not.toHaveBeenCalled();
	});
});

describe('Issue #1034: Dashboard の Escape(ドラッグの取りやめ)', () => {
	it('1: ドラッグの途中で keyCode 229・isComposing false の Escape → ドラッグを続ける(離した所へ move_bookmark が 1 回)。onClose も呼ばない', async () => {
		const { onClose } = await mountDashboard();
		const grip = await dragHalfway();
		const event = await press(grip, CANCELLING);
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
		await dropOnThird(grip);
		expect(argsOf('move_bookmark')).toEqual([{ uri: AURORA, to: 2 }]);
		expect(onClose).not.toHaveBeenCalled();
	});

	it('2: ドラッグの途中で keyCode 27 の Escape → 今までどおりドラッグをやめる(move_bookmark を呼ばない・onClose も呼ばない)', async () => {
		const { onClose } = await mountDashboard();
		const grip = await dragHalfway();
		await press(grip, PLAIN);
		await dropOnThird(grip);
		expect(callsOf('move_bookmark')).toHaveLength(0);
		expect(onClose).not.toHaveBeenCalled();
	});
});
