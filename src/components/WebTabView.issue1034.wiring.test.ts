/**
 * Issue #1034 の受け入れテスト — Web のタブの URL の欄と検索の欄で、変換を取り消す Escape(`isComposing: false`・`keyCode: 229`)
 * では取り消さない/閉じない(component プロジェクト・`WebTabView.svelte` を JSDOM にマウント。Tauri の invoke と listen はフェイク=
 * WebTabView.wiring.test.ts と同じ作り)。
 *
 * ## 受け手と振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * - URL の欄(`onUrlKey`): Escape で、打った文字を今の URL に戻してフォーカスを外す
 * - 検索の欄(`onFindKey`): Escape で検索の欄を閉じる
 * 1. `isComposing: false`・`keyCode: 229` の Escape(変換を取り消す Escape。Issue #1026 の実機の形)では何もしない。
 *    既定の動作も止めない(preventDefault しない=取り消すのは IME の仕事)
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり
 * 3. 変換中(`isComposing: true`)の Escape では何もしない(今までどおり)
 * Enter など Escape のほかの鍵は変えない(このテストでは見ない)。
 *
 * **実装の前に赤になる理由**: 今の `onUrlKey`・`onFindKey` は `event.isComposing` だけを見るので、keyCode 229 の Escape でも
 * 取り消し(閉じ)、preventDefault もする → 1 が赤。2・3 は今も緑(守り)。
 *
 * JSDOM の `KeyboardEvent` は鍵から `keyCode` を決めないので、`keyCode` と `which` を同じ値で足す(MachinesSheet.issue1026 と同じ)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler[]>();
const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	if (cmd === 'web_tab_create') return { label: 'web-7', url: String(args?.url ?? '') };
	if (cmd === 'web_tab_navigate') return String(args?.input ?? '');
	if (cmd === 'web_tab_reset_window') return 0;
	if (cmd === 'web_tab_local_file') return null;
	return null;
});

vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invokeMock(cmd, args) }));
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		const list = handlers.get(event) ?? [];
		list.push(handler);
		handlers.set(event, list);
		return () => {
			handlers.set(
				event,
				(handlers.get(event) ?? []).filter((h) => h !== handler)
			);
		};
	},
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined) }));

import WebTabView from './WebTabView.svelte';

class ImmediateResizeObserver {
	#callback: (entries: { target: Element }[], observer: unknown) => void;
	constructor(callback: (entries: { target: Element }[], observer: unknown) => void) {
		this.#callback = callback;
	}
	observe(target: Element): void {
		queueMicrotask(() => this.#callback([{ target }], this));
	}
	unobserve(): void {}
	disconnect(): void {}
}

const URL0 = 'https://github.com/o/r';
const TYPED = 'gitlab.com/g/r';

// --- Escape の形 ------------------------------------------------------------------------------------

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
/** 変換を取り消す Escape(compositionend の後。WebKit は `isComposing: false`・`keyCode: 229` で送る)。 */
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
/** ふつうの Escape。 */
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
/** keyCode の無い合成の Escape(JSDOM の既定=keyCode 0)。 */
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
/** 変換中の Escape。 */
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

async function press(target: Element, shape: EscapeShape): Promise<KeyboardEvent> {
	const event = escapeKey(shape);
	target.dispatchEvent(event);
	await settle();
	return event;
}

// --- 描画 ------------------------------------------------------------------------------------------

async function settle(rounds = 4) {
	for (let i = 0; i < rounds; i += 1) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

async function mountTab() {
	const utils = render(WebTabView, { props: { url: URL0, active: true, visible: true, zoom: 100, root: 'file:///Users/x/repo', onState: vi.fn() } });
	await settle();
	expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'web_tab_create was invoked').toBe(true);
	return utils;
}

const urlField = () => document.querySelector('.web-strip input.web-url') as HTMLInputElement;
const findField = () => document.querySelector('.web-find input') as HTMLInputElement | null;

/** URL の欄にフォーカスを置いて打つ(編集中)。 */
async function typeInUrl() {
	const field = urlField();
	field.focus();
	await fireEvent.input(field, { target: { value: TYPED } });
	expect(field.value).toBe(TYPED);
	expect(document.activeElement).toBe(field);
	return field;
}

/** Edit ▸ Find(ページが呼ぶ `openFind`)で検索の欄を開く。 */
async function openFindField(component: unknown) {
	await (component as { openFind: () => Promise<void> }).openFind();
	await settle();
	const field = findField();
	expect(field, 'the find field is open').not.toBeNull();
	return field!;
}

beforeEach(() => {
	handlers.clear();
	invokeMock.mockClear();
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------------------------------
// URL の欄(onUrlKey)
// ---------------------------------------------------------------------------------------------------

describe('Issue #1034: URL の欄の Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では、打った文字を戻さず、フォーカスも外さない。preventDefault もしない', async () => {
		await mountTab();
		const field = await typeInUrl();
		const event = await press(field, CANCELLING);
		expect(field.value, 'the typed text stays').toBe(TYPED);
		expect(document.activeElement, 'the field keeps the focus').toBe(field);
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり今の URL に戻してフォーカスを外す', async (shape) => {
		await mountTab();
		const field = await typeInUrl();
		await press(field, shape);
		expect(field.value).toBe(URL0);
		expect(document.activeElement).not.toBe(field);
	});

	it('3: 変換中(isComposing true)の Escape では戻さない', async () => {
		await mountTab();
		const field = await typeInUrl();
		await press(field, COMPOSING);
		expect(field.value).toBe(TYPED);
		expect(document.activeElement).toBe(field);
	});
});

// ---------------------------------------------------------------------------------------------------
// 検索の欄(onFindKey)
// ---------------------------------------------------------------------------------------------------

describe('Issue #1034: 検索の欄の Escape', () => {
	it('1: keyCode 229・isComposing false の Escape では検索の欄を閉じない。preventDefault もしない', async () => {
		const { component } = await mountTab();
		const field = await openFindField(component);
		const event = await press(field, CANCELLING);
		expect(findField(), 'the find field stays open').not.toBeNull();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: $name では今までどおり検索の欄を閉じる', async (shape) => {
		const { component } = await mountTab();
		const field = await openFindField(component);
		await press(field, shape);
		expect(findField()).toBeNull();
	});

	it('3: 変換中(isComposing true)の Escape では閉じない', async () => {
		const { component } = await mountTab();
		const field = await openFindField(component);
		await press(field, COMPOSING);
		expect(findField()).not.toBeNull();
	});
});
