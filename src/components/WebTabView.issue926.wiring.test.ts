/**
 * Issue #926 の受け入れテスト — WebTabView が「ページの中が押された」の知らせを受けて伝える
 * (component プロジェクト・`WebTabView.svelte` を JSDOM にマウントする。WebTabView.wiring.test.ts と同じ家風)
 *
 * 不具合: 分割したとき、フォーカスしていないグループの Web のタブ(要件93)の**ページの中**をクリックしても、そのグループにフォーカスが
 * 移らない(要件92 契約11 の 6)。ページは子の WKWebView がクリックを取るので、HTML の `onpointerdowncapture` に届かない。
 *
 * 見る AC: **AC-926-2** の受け取る側。Rust は、子の Web ビューの中のマウスの押下を、その Web ビューを持つ窓のページへ
 * `web_tab_pointer_down`(payload `{ label }`)で知らせる(src-tauri/tests/acceptance_issue926.rs)。WebTabView は label が自分のものの
 * ときだけ `onPagePointerDown` を呼ぶ。+page.svelte がそれを受けてグループへフォーカスを移す
 * (src/lib/web-tab/pointer-focus.page-wiring.issue926.acceptance.test.ts)。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-07)
 * - props に `onPagePointerDown?: () => void` を足す(任意。渡されなくても落ちない)
 * - マウント(onMount)で `listen<{ label: string }>('web_tab_pointer_down', …)` を登録し、外すとき(unmount)に解除する。
 *   子の Web ビューをまだ作っていないタブ(Open URL… の空のタブ= label が無い)でも登録はしておく
 * - 知らせの `label` が自分の子の Web ビューの label(`web_tab_create` の戻り)と同じときだけ `onPagePointerDown()` を呼ぶ。
 *   label が無い間・別の label は無視する。押すたびに 1 回
 *
 * ## 判断の記録(test-writer 2026-12-07)
 * - WKWebView は JSDOM に無いので、知らせを手で流して prop が呼ばれるかを見る(AC-93-17 のテストと同じやり方)
 * - `onPagePointerDown` の引数は固定しない(呼ばれた回数だけを見る)
 * - 押下の知らせで WebTabView が自分から command を呼ぶかどうか(`web_tab_focus` など)は固定しない
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';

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
			const current = handlers.get(event) ?? [];
			handlers.set(
				event,
				current.filter((h) => h !== handler)
			);
		};
	}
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

const EVENT = 'web_tab_pointer_down';
const URL0 = 'https://github.com/o/r';
/** invokeMock の `web_tab_create` が返す label。 */
const OWN_LABEL = 'web-7';

async function settle(rounds = 4) {
	for (let i = 0; i < rounds; i += 1) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

function listeners(): number {
	return handlers.get(EVENT)?.length ?? 0;
}

async function emitPointerDown(label: string) {
	for (const h of handlers.get(EVENT) ?? []) h({ payload: { label } });
	await tick();
}

/** 今ある props に、この Issue で足す `onPagePointerDown` を加えて描く(型は実装の Props に合わせる)。 */
async function mountTab(extra: Record<string, unknown> = {}) {
	const onPagePointerDown = vi.fn();
	const props = {
		url: URL0,
		active: true,
		visible: true,
		zoom: 100,
		root: 'file:///Users/x/repo',
		onPagePointerDown,
		...extra
	} as ComponentProps<typeof WebTabView>;
	const utils = render(WebTabView, { props });
	await settle();
	return { ...utils, onPagePointerDown };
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

describe('AC-926-2: WebTabView は web_tab_pointer_down を受け、自分の label のときだけ onPagePointerDown を呼ぶ', () => {
	it('自分の子の Web ビューの中が押された知らせで onPagePointerDown を呼ぶ(押すたびに 1 回)', async () => {
		const { onPagePointerDown } = await mountTab();
		expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'web_tab_create was invoked').toBe(true);
		expect(listeners(), `${EVENT} is listened to`).toBeGreaterThanOrEqual(1);
		expect(onPagePointerDown, 'nothing before a press').not.toHaveBeenCalled();

		await emitPointerDown(OWN_LABEL);
		expect(onPagePointerDown).toHaveBeenCalledTimes(1);
		await emitPointerDown(OWN_LABEL);
		expect(onPagePointerDown).toHaveBeenCalledTimes(2);
	});

	it('別の Web ビュー(別の label)の押下は無視する', async () => {
		const { onPagePointerDown } = await mountTab();
		expect(listeners(), `${EVENT} is listened to`).toBeGreaterThanOrEqual(1);

		await emitPointerDown('web-8');
		await emitPointerDown('web-70');
		await emitPointerDown('web-');
		await emitPointerDown('');
		expect(onPagePointerDown, 'another tab’s press is not this tab’s').not.toHaveBeenCalled();

		await emitPointerDown(OWN_LABEL);
		expect(onPagePointerDown, 'its own press still arrives').toHaveBeenCalledTimes(1);
	});

	it('子の Web ビューをまだ作っていないタブ(Open URL… の空のタブ)は、どの label の押下でも呼ばない', async () => {
		const { onPagePointerDown } = await mountTab({ url: '' });
		expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'no child webview yet').toBe(false);
		expect(listeners(), `${EVENT} is listened to even before the child webview exists`).toBeGreaterThanOrEqual(1);

		await emitPointerDown(OWN_LABEL);
		await emitPointerDown('');
		expect(onPagePointerDown).not.toHaveBeenCalled();
	});

	it('押下の知らせは、帯の状態(URL の欄・Back / Forward)と onState を変えない', async () => {
		const onState = vi.fn();
		const { onPagePointerDown } = await mountTab({ onState });
		expect(listeners(), `${EVENT} is listened to`).toBeGreaterThanOrEqual(1);
		const field = document.querySelector('input.web-url') as HTMLInputElement;
		expect(field.value).toBe(URL0);
		onState.mockClear();

		await emitPointerDown(OWN_LABEL);
		expect(onPagePointerDown).toHaveBeenCalledTimes(1);
		expect(field.value).toBe(URL0);
		expect((document.querySelector('[aria-label="Back"]') as HTMLButtonElement).disabled).toBe(true);
		expect((document.querySelector('[aria-label="Forward"]') as HTMLButtonElement).disabled).toBe(true);
		expect(onState).not.toHaveBeenCalled();
	});

	it('onPagePointerDown を渡さなくても、知らせで落ちない', async () => {
		await mountTab({ onPagePointerDown: undefined });
		expect(listeners(), `${EVENT} is listened to`).toBeGreaterThanOrEqual(1);
		await expect(emitPointerDown(OWN_LABEL)).resolves.toBeUndefined();
		expect(document.querySelector('[data-testid="web-tab"]')).not.toBeNull();
	});

	it('部品を外したら購読も外れ、後から届いた知らせでは呼ばない', async () => {
		const { onPagePointerDown, unmount } = await mountTab();
		expect(listeners(), `${EVENT} is listened to`).toBeGreaterThanOrEqual(1);

		unmount();
		await settle();
		expect(listeners(), 'the listener is removed on unmount').toBe(0);
		await emitPointerDown(OWN_LABEL);
		expect(onPagePointerDown).not.toHaveBeenCalled();
	});
});
