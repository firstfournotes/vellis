/**
 * 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — 操作の帯が状態の知らせに追従する
 * (docs/requirements/req-93.md・2026-12-04。component プロジェクト・`WebTabView.svelte` を JSDOM にマウントする)
 *
 * 見る AC: **AC-93-17**(契約5 の 2・3・契約9 の 1・4)の受け取る側。Rust は WKWebView の URL・タイトル・戻る / 進むを `web_tab_state`
 * で知らせる(ページを読み直さない移動=pushState / replaceState / fragment でも。送り続ける作りは acceptance_req93c.rs)。
 * 帯はその知らせで URL の欄・Back / Forward の灰色を直し、`onState(url, title)` で見出しと復元の URL(workspace.updateWebTab)を直す。
 *
 * ## 実装が満たす口(WebTabView.svelte の今の形=test-writer 2026-12-04)
 * - props: url・active・visible・zoom・root・onState?(url, title | undefined)
 * - マウントで `web_tab_create` を invoke(戻り `{ label, url }`)し、`listen('web_tab_state', …)` で
 *   `{ label, url, title, loading, canGoBack, canGoForward, progress }` を受ける。自分の label の分だけ
 * - URL の欄(`input.web-url`)は知らせの url に追従する。ただし欄を編集中(フォーカス中)は書き換えない(契約5 の 3)。Escape で今の URL に戻す
 * - Back / Forward(aria-label)の disabled は canGoBack / canGoForward の否定。loading なら Stop・でなければ Reload
 * - 知らせの url が https なら `onState(url, title ?? undefined)`。url が null(読み込み中の途中)なら欄も onState も変えない
 *
 * ## 判断の記録(test-writer 2026-12-04)
 * - 「追従」は受け取る側の振る舞い(この部品)と、送り続ける側の作り(Rust の走査)に分けた。WKWebView は JSDOM に無いので、
 *   知らせを手で流して帯の表示と onState を見る
 * - fragment だけの変化(`#readme`)でも新しい URL として扱う(契約9 の 4 の復元は今の URL で作り直す)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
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

type StatePayload = {
	label: string;
	url: string | null;
	title: string | null;
	loading: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	progress: number;
};

const URL0 = 'https://github.com/o/r';

function state(patch: Partial<StatePayload>): StatePayload {
	return { label: 'web-7', url: URL0, title: 'o/r', loading: false, canGoBack: false, canGoForward: false, progress: 1, ...patch };
}

async function settle(rounds = 4) {
	for (let i = 0; i < rounds; i += 1) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

function emitState(payload: StatePayload) {
	for (const h of handlers.get('web_tab_state') ?? []) h({ payload });
}

function urlField(): HTMLInputElement {
	return document.querySelector('input.web-url') as HTMLInputElement;
}

function button(label: string): HTMLButtonElement {
	return screen.getByLabelText(label) as HTMLButtonElement;
}

async function mountTab(onState = vi.fn()) {
	const utils = render(WebTabView, { props: { url: URL0, active: true, visible: true, zoom: 100, root: 'file:///Users/x/repo', onState } });
	await settle();
	expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'web_tab_create was invoked').toBe(true);
	expect(handlers.get('web_tab_state')?.length ?? 0, 'web_tab_state is listened to').toBeGreaterThanOrEqual(1);
	return { ...utils, onState };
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

describe('AC-93-17: 帯は web_tab_state に追従する(契約5 の 2・3・契約9 の 1・4)', () => {
	it('作った直後は開いた URL が欄にあり、Back / Forward は灰色', async () => {
		await mountTab();
		expect(urlField().value).toBe(URL0);
		expect(button('Back').disabled).toBe(true);
		expect(button('Forward').disabled).toBe(true);
		expect(screen.getByLabelText('Reload')).toBeTruthy();
	});

	it('ページを読み直さない移動(pushState)の知らせで、欄・Back の灰色・onState(見出しと復元の URL)が新しくなる', async () => {
		const { onState } = await mountTab();
		onState.mockClear();
		emitState(state({ url: `${URL0}/issues`, title: 'Issues · o/r', canGoBack: true }));
		await tick();
		expect(urlField().value).toBe(`${URL0}/issues`);
		expect(button('Back').disabled).toBe(false);
		expect(button('Forward').disabled).toBe(true);
		expect(onState).toHaveBeenCalledWith(`${URL0}/issues`, 'Issues · o/r');
	});

	it('fragment だけの変化でも新しい URL として欄と onState に出る', async () => {
		const { onState } = await mountTab();
		emitState(state({ url: `${URL0}/issues`, title: 'Issues · o/r', canGoBack: true }));
		await tick();
		onState.mockClear();
		emitState(state({ url: `${URL0}/issues#top`, title: 'Issues · o/r', canGoBack: true }));
		await tick();
		expect(urlField().value).toBe(`${URL0}/issues#top`);
		expect(onState).toHaveBeenCalledWith(`${URL0}/issues#top`, 'Issues · o/r');
	});

	it('戻った後は Forward が押せ、Back は履歴しだい', async () => {
		await mountTab();
		emitState(state({ url: `${URL0}/issues`, canGoBack: true }));
		await tick();
		emitState(state({ url: URL0, canGoBack: false, canGoForward: true }));
		await tick();
		expect(urlField().value).toBe(URL0);
		expect(button('Back').disabled).toBe(true);
		expect(button('Forward').disabled).toBe(false);
	});

	it('タイトルだけ変わっても onState で見出しが直る(URL は同じ)', async () => {
		const { onState } = await mountTab();
		onState.mockClear();
		emitState(state({ url: URL0, title: 'o/r: a repository' }));
		await tick();
		expect(onState).toHaveBeenCalledWith(URL0, 'o/r: a repository');
		expect(urlField().value).toBe(URL0);
	});

	it('読み込み中は Stop が出て進み具合が出る。url が null の知らせは欄も onState も変えない', async () => {
		const { onState } = await mountTab();
		onState.mockClear();
		emitState(state({ url: null, title: null, loading: true, progress: 0.3 }));
		await tick();
		expect(screen.getByLabelText('Stop')).toBeTruthy();
		expect(screen.queryByLabelText('Reload')).toBeNull();
		expect(urlField().value).toBe(URL0);
		expect(onState).not.toHaveBeenCalled();
		emitState(state({ url: URL0, loading: false }));
		await tick();
		expect(screen.getByLabelText('Reload')).toBeTruthy();
	});

	it('別の Web ビュー(別の label)の知らせは無視する', async () => {
		const { onState } = await mountTab();
		onState.mockClear();
		emitState(state({ label: 'web-8', url: 'https://gitlab.com/g/r', title: 'other', canGoBack: true }));
		await tick();
		expect(urlField().value).toBe(URL0);
		expect(button('Back').disabled).toBe(true);
		expect(onState).not.toHaveBeenCalled();
	});

	it('欄を編集している間は知らせで書き換えない。Escape で今の URL(新しい方)に戻す(契約5 の 3)', async () => {
		const { onState } = await mountTab();
		const field = urlField();
		await fireEvent.focus(field);
		await fireEvent.input(field, { target: { value: 'gitlab.com/g/r' } });
		expect(field.value).toBe('gitlab.com/g/r');
		onState.mockClear();
		emitState(state({ url: `${URL0}/pulls`, title: 'Pull requests', canGoBack: true }));
		await tick();
		expect(field.value, 'the typed text stays while editing').toBe('gitlab.com/g/r');
		expect(onState, 'the tab title and the restore URL still follow').toHaveBeenCalledWith(`${URL0}/pulls`, 'Pull requests');
		await fireEvent.keyDown(field, { key: 'Escape' });
		await tick();
		expect(field.value).toBe(`${URL0}/pulls`);
	});

	it('https でない URL の知らせは onState に流さない(復元の URL は https だけ)', async () => {
		const { onState } = await mountTab();
		onState.mockClear();
		emitState(state({ url: 'about:blank', title: '' }));
		await tick();
		expect(onState).not.toHaveBeenCalled();
	});
});
