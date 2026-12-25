/**
 * Issue #1034 の受け入れテスト — ページ(`src/routes/+page.svelte`)の Go To の Escape(document の capture で受けて `closeGoTo`)で、
 * 変換を取り消す Escape(`isComposing: false`・`keyCode: 229`)ではバーを閉じない(component プロジェクト・ページ全体を JSDOM に
 * マウントし、`menu_go_to` の知らせでバーを開く)。GoToBar の入力欄の受け手は GoToBar.issue1034.wiring.test.ts。
 *
 * ## 振る舞い(オーケストレーターの決定 2026-12-19。判定は `$lib/ime-key` の isImeKey にそろえる。方法は縛らない)
 * 1. `isComposing: false`・`keyCode: 229` の Escape ではバーを閉じない(入力欄からでも、フォーカスが外にあっても)。
 *    preventDefault もしない
 * 2. ふつうの Escape(`keyCode: 27`、または keyCode の無い合成の Escape=`keyCode: 0`)では今までどおり閉じる
 * 3. 変換中(`isComposing: true`)の Escape では閉じない(今までどおり)
 *
 * **実装の前に赤になる理由**: ページの capture の受け手は `e.isComposing || goToComposing` だけを見るので、keyCode 229 の Escape で
 * `closeGoTo` を呼び、preventDefault もする → 1 が赤。2・3 は今も緑。
 *
 * ## 判断の記録(test-writer 2026-12-19)
 * - ページを描くテストはこれまで無かった(ページの配線はソース走査で見ていた)。この受け手は振る舞いで見るよう指示されたので、
 *   Tauri の口(`$lib/ipc`・`$lib/events`・window・path・dialog・opener)をフェイクにしてページを描く。`init_window` は root
 *   ありの窓を返す(Dashboard を出さない)。窓の API は使われる名前が多いので、どの名前にも「何もしない async」を返す Proxy にした
 * - 置き場は src/components(`src/routes` の中に置くと `+` で始まる名前は SvelteKit が予約していて使えず、ほかの名前でも
 *   routes の中にテストを置いた前例が無い)。GoToBar.brokenlink.wiring.test.ts がページの Go To の配線を見る前例に合わせ、
 *   名前を `GoToBar.page.issue1034` にした
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler[]>();

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async (cmd: string) => {
		if (cmd === 'init_window')
			return {
				window_id: 'w1',
				root_uri: 'file:///Users/a/notes',
				entries: [],
				initial_path: null,
				version: '1.0.0',
				needs_root_selection: false,
				show_marks: false,
				show_changed: false,
				expanded_dirs: [],
				web_url: null,
			};
		if (cmd === 'get_build_info') return { version: '1.0.0', buildNumber: '1', buildTime: '', buildName: '', channel: 'release', flags: {} };
		return null;
	}),
}));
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
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(async () => null), ask: vi.fn(async () => false), message: vi.fn(async () => 'Cancel') }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/api/path', () => ({ homeDir: vi.fn(async () => '/Users/a') }));
vi.mock('@tauri-apps/api/window', () => {
	// 窓の API: どの名前にも「何もしない async」を返す(on… と listen は購読を外す関数を返す)。
	const win = new Proxy({ label: 'main' } as Record<string | symbol, unknown>, {
		get: (target, prop) => {
			if (prop in target) return target[prop];
			if (prop === 'then') return undefined;
			return async () => {
				if (String(prop).startsWith('on') || prop === 'listen') return () => {};
				return false;
			};
		},
	});
	return { getCurrentWindow: () => win };
});

import Page from '../routes/+page.svelte';
import { MENU_GO_TO_EVENT } from '$lib/go-to-path';

// --- Escape の形 ------------------------------------------------------------------------------------

type EscapeShape = { name: string; isComposing: boolean; keyCode: number | null };
const CANCELLING: EscapeShape = { name: 'keyCode 229・isComposing false(変換の取り消し)', isComposing: false, keyCode: 229 };
const PLAIN: EscapeShape = { name: 'keyCode 27(ふつうの Escape)', isComposing: false, keyCode: 27 };
const SYNTHETIC: EscapeShape = { name: 'keyCode 0(合成の Escape)', isComposing: false, keyCode: null };
const COMPOSING: EscapeShape = { name: 'isComposing true・keyCode 229(変換中)', isComposing: true, keyCode: 229 };

function escapeKey(shape: EscapeShape): KeyboardEvent {
	const event = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', isComposing: shape.isComposing, bubbles: true, cancelable: true, composed: true });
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
	await settle();
	return event;
}

// --- 描画 ------------------------------------------------------------------------------------------

async function settle() {
	for (let i = 0; i < 10; i++) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

const bar = () => document.querySelector('[data-testid="go-to-bar"]');
const goToInput = () => document.querySelector('[data-testid="go-to-input"]') as HTMLInputElement;

/** ページを描き(root のある窓)、File ▸ Go to Path…(`menu_go_to`)でバーを開く。 */
async function mountPageWithGoTo() {
	render(Page, { props: { data: { theme: null } } as never });
	await settle();
	const list = handlers.get(MENU_GO_TO_EVENT) ?? [];
	expect(list.length, `the page listens to ${MENU_GO_TO_EVENT}`).toBeGreaterThan(0);
	for (const h of list) h({ payload: undefined });
	await settle();
	expect(bar(), 'the Go To bar is open').not.toBeNull();
	expect(document.activeElement, 'the Go To input has the focus').toBe(goToInput());
}

beforeEach(() => {
	handlers.clear();
	// ページは窓の状態(reload の復元の控え)を Web Storage に書く。前のテストの控えを持ち越さない。
	sessionStorage.clear();
	localStorage.clear();
});

afterEach(() => {
	cleanup();
});

describe('Issue #1034: ページの Go To の Escape', () => {
	it('1: 入力欄で keyCode 229・isComposing false の Escape → バーを閉じない。preventDefault もしない', async () => {
		await mountPageWithGoTo();
		const event = await press(goToInput(), CANCELLING);
		expect(bar(), 'the bar stays open').not.toBeNull();
		expect(event.defaultPrevented, 'the Escape is left to the IME').toBe(false);
	});

	it('1: フォーカスが入力欄の外でも、keyCode 229・isComposing false の Escape ではバーを閉じない', async () => {
		await mountPageWithGoTo();
		goToInput().blur();
		const event = await press(document.body, CANCELLING);
		expect(bar(), 'the bar stays open').not.toBeNull();
		expect(event.defaultPrevented).toBe(false);
	});

	it.each([PLAIN, SYNTHETIC])('2: 入力欄で $name → 今までどおりバーを閉じる', async (shape) => {
		await mountPageWithGoTo();
		await press(goToInput(), shape);
		expect(bar()).toBeNull();
	});

	it('3: 入力欄で変換中(isComposing true)の Escape → 閉じない', async () => {
		await mountPageWithGoTo();
		await press(goToInput(), COMPOSING);
		expect(bar()).not.toBeNull();
	});
});
