/**
 * 要件131 の受け入れテスト — Web のタブのログインの画面の知らせ(docs/requirements/req-131.md 契約3・2026-12-23。component プロジェクト・
 * `WebTabView.svelte` を JSDOM にマウントする=WebTabView.wiring.test.ts と同じ家風)
 *
 * 見る AC: **AC-131-7**(出る・出ない・閉じたら同じタブで再び出ない・離れたら消える)。URL の判定の細かい場合は
 * `src/lib/web-tab/login-notice.req131.acceptance.test.ts`。
 *
 * ## 実装が満たす口(オーケストレーターの取り決め 6)
 * - 帯と Web ビューの場所(`[data-testid="web-surface"]`)の間に `.web-login-notice` の 1 行(推奨 class= `web-message web-login-notice`)。
 *   中に、文字 `Passkeys do not work in Vellis.`・`Open in Browser` のボタン・`aria-label="Dismiss"` の閉じるボタン
 * - 出す条件= 今の URL(`currentUrl`。始めは web_tab_create の答え、後は web_tab_state)が `isLoginPage` で、この部品でまだ閉じていない
 * - Open in Browser= 今の URL を `openUrl`(帯のボタンと同じ)。Web のタブはそのまま(`web_tab_close`・`web_tab_navigate`・`web_tab_go` を呼ばない)
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - 「そのタブでは出さない」は部品のインスタンスごと(タブごとに 1 つ)。別のタブでは出る。窓の再読み込みで作り直した後は決めていない
 * - 知らせの Open in Browser を押した後に行が残るかは契約に無いので判定しない
 *
 * ## 実装前の見立て(赤の理由)
 * `.web-login-notice` が無い。「出ない」の件は最初から緑(守り)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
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
const openUrl = vi.fn(async (_url: string) => undefined);
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (...args: unknown[]) => openUrl(...(args as [string])) }));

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

async function mountTab(url = URL0) {
	const utils = render(WebTabView, { props: { url, active: true, visible: true, zoom: 100, root: 'file:///Users/x/repo' } });
	await settle();
	expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'web_tab_create was invoked').toBe(true);
	expect(handlers.get('web_tab_state')?.length ?? 0, 'web_tab_state is listened to').toBeGreaterThanOrEqual(1);
	return utils;
}

beforeEach(() => {
	handlers.clear();
	invokeMock.mockClear();
	openUrl.mockClear();
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const GH_LOGIN = 'https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Fo%2Fr';
const GL_LOGIN = 'https://gitlab.com/users/sign_in';
const TEXT = 'Passkeys do not work in Vellis.';

const line = (root: ParentNode = document) => root.querySelector<HTMLElement>('.web-login-notice');
function shownLine(root: ParentNode = document): HTMLElement {
	const el = line(root);
	if (!el) throw new Error('the login notice (.web-login-notice) is not shown');
	return el;
}
async function goTo(url: string, patch: Partial<StatePayload> = {}) {
	emitState(state({ url, title: 'page', canGoBack: true, ...patch }));
	await settle();
}
const commands = () => invokeMock.mock.calls.map(([cmd]) => cmd);

describe('AC-131-7 ログインの画面で 1 行出る(契約3 の 1)', () => {
	it.each([GH_LOGIN, GL_LOGIN])('%s へ移ると、文・Open in Browser・閉じるボタンが、帯の下で Web ビューの上に出る', async (url) => {
		const { container } = await mountTab();
		expect(line(), 'not on the first page').toBeNull();
		await goTo(url);
		const el = shownLine();
		expect(within(el).getByText(TEXT)).toBeTruthy();
		expect(within(el).getByRole('button', { name: 'Open in Browser' })).toBeTruthy();
		expect(within(el).getByRole('button', { name: 'Dismiss' })).toBeTruthy();
		expect(container.querySelectorAll('.web-login-notice')).toHaveLength(1);
		const after = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
		expect(after(container.querySelector('.web-strip')!, el), 'below the strip').toBe(true);
		expect(after(el, container.querySelector('[data-testid="web-surface"]')!), 'above the web view (the surface shrinks by one line)').toBe(true);
	});

	it('始めからログインの画面で開いたタブでも出る', async () => {
		await mountTab(GH_LOGIN);
		expect(within(shownLine()).getByText(TEXT)).toBeTruthy();
	});

	it.each(['https://github.com/', 'https://github.com/login-org/repo', 'https://github.com/o/r/blob/main/login', 'https://example.com/login'])('%s では出ない', async (url) => {
		await mountTab();
		await goTo(url);
		expect(line()).toBeNull();
	});

	it('ほかの Web のタブ(別の label)の知らせでは出ない', async () => {
		await mountTab();
		await goTo(GH_LOGIN, { label: 'web-8' });
		expect(line()).toBeNull();
	});
});

describe('AC-131-7 Open in Browser(契約3 の 2)', () => {
	it('今の URL を openUrl で 1 回。Web のタブはそのまま(閉じない・移動しない)', async () => {
		await mountTab();
		await goTo(GH_LOGIN);
		invokeMock.mockClear();
		await fireEvent.click(within(shownLine()).getByRole('button', { name: 'Open in Browser' }));
		await settle();
		expect(openUrl.mock.calls).toEqual([[GH_LOGIN]]);
		for (const cmd of ['web_tab_close', 'web_tab_navigate', 'web_tab_go']) expect(commands(), cmd).not.toContain(cmd);
		expect(screen.getByTestId('web-tab')).toBeTruthy();
	});
});

describe('AC-131-7 消え方(契約3 の 3)', () => {
	it('ログインの画面から離れたら消え、閉じていなければ、戻るとまた出る', async () => {
		await mountTab();
		await goTo(GH_LOGIN);
		shownLine();
		await goTo('https://github.com/o/r');
		expect(line()).toBeNull();
		await goTo(GH_LOGIN);
		shownLine();
	});

	it('ログインの画面の中の移動(/login → /login/device)では出たまま', async () => {
		await mountTab();
		await goTo(GH_LOGIN);
		await goTo('https://github.com/login/device');
		shownLine();
	});

	it('閉じたら消え、同じタブでは再び出ない(別のログインの画面・離れて戻っても)。ブラウザも開かない', async () => {
		await mountTab();
		await goTo(GH_LOGIN);
		await fireEvent.click(within(shownLine()).getByRole('button', { name: 'Dismiss' }));
		await settle();
		expect(line()).toBeNull();
		for (const url of ['https://github.com/login/device', 'https://github.com/o/r', GH_LOGIN, GL_LOGIN]) {
			await goTo(url);
			expect(line(), url).toBeNull();
		}
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('閉じたのはそのタブだけ: ほかのタブ(別のインスタンス)では出る', async () => {
		const first = await mountTab();
		await goTo(GH_LOGIN);
		await fireEvent.click(within(shownLine(first.container)).getByRole('button', { name: 'Dismiss' }));
		await settle();
		expect(line(first.container)).toBeNull();
		const second = await mountTab(GH_LOGIN);
		shownLine(second.container);
		expect(line(first.container)).toBeNull();
	});
});

describe('契約3 の 4 見るのは URL だけ', () => {
	it('知らせのために Web ビューへ新しい command を送らない', async () => {
		await mountTab();
		await goTo('https://github.com/o/r');
		const known = new Set(commands());
		await goTo(GH_LOGIN);
		shownLine();
		expect(commands().filter((c) => !known.has(c))).toEqual([]);
	});
});
