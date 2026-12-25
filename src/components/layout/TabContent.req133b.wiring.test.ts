/**
 * 要件133 ステージ2(周回A)の受け入れテスト(docs/requirements/req-133.md)— タブの中のリモートの動画・音声。
 *
 * - 契約12 と要件92 契約14 の 2: 待っている間にタブが裏に回ったら、読めても再生しない(裏で音を鳴らさない。表に戻っても勝手に再開しない)。
 *   裏に回すときの TabContent は、止まっている要素に `pause()` を呼ばないので、待っている間は要素の `pause` だけを見ていると気づけない
 * - 契約5: 分割表示でフォーカスを移しても、読み直さない(ステージ1 の PDF と同じ。TabContent.req133.wiring.test.ts)
 *
 * 部品だけの動きは ../VideoViewer.req133.wiring.test.ts・../AudioViewer.req133.wiring.test.ts。
 *
 * ## 赤の源
 * `ASSET_LOAD_STATE_EVENT` が無く、ssh はプレースホルダなので要素を待つ所で赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/svelte';
import { flushSync, mount, tick, unmount } from 'svelte';
import { createSubscriber } from 'svelte/reactivity';

type Handler = (e: { payload: unknown }) => void;
const h = vi.hoisted(() => ({
	handlers: [] as { event: string; handler: Handler }[],
	windowEmit: vi.fn(async (_event: string, _payload?: unknown) => undefined),
}));

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		const entry = { event, handler };
		h.handlers.push(entry);
		return () => {
			h.handlers = h.handlers.filter((e) => e !== entry);
		};
	},
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main', emit: h.windowEmit }) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));

import TabContent from './TabContent.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import { ASSET_LOAD_STATE_EVENT, ASSET_LOAD_STOP_EVENT } from '$lib/asset-load';
import { emptyWorkspace, openDocument } from '$lib/layout/tabs';
import { ImmediateResizeObserver, fakeMedia, loadOf, statusText } from '../__fixtures__/req133-media';

const ROOT = 'ssh://alice@build-box:22/srv';
const KINDS = [
	['動画', `${ROOT}/clip.mp4`, 'video.video', 'button.video-play'],
	['音声', `${ROOT}/take.mp3`, 'audio', 'button.audio-play'],
] as const;

async function settle(): Promise<void> {
	for (let i = 0; i < 6; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await tick();
	}
}

let mounted: Record<string, unknown> | null = null;
/** ページと同じ渡し方で TabContent を置く: 変えた props だけが変わったと伝わる。 */
function mountTab(uri: string) {
	const ws = openDocument(emptyWorkspace(), uri, 'replace', { isDirty: () => false }).workspace;
	workspace.load(ws);
	const opened: DocumentPayload = { uri, content: '', modified: 1 };
	workspace.rememberDocument(opened);
	const tab = ws.tabs[ws.groups[ws.focused].active];
	const state = { shown: true, focused: false };
	let changed = () => {};
	const track = createSubscriber((update) => {
		changed = update;
	});
	const props = {
		tab,
		get shown() {
			track();
			return state.shown;
		},
		get focused() {
			track();
			return state.focused;
		},
	};
	mounted = mount(TabContent, { target: document.body, props });
	const set = async (next: Partial<typeof state>) => {
		Object.assign(state, next);
		changed();
		flushSync();
		await settle();
	};
	return { opened, set };
}

async function player(selector: string) {
	await waitFor(() => expect(document.querySelector(selector), 'the player is there').not.toBeNull(), { timeout: 3000 });
	const el = document.querySelector<HTMLMediaElement>(selector)!;
	const media = fakeMedia(el);
	media.readyState = 4;
	await fireEvent(el, new Event('loadedmetadata'));
	await fireEvent(el, new Event('durationchange'));
	await settle();
	return { el, media, load: loadOf(el.getAttribute('src'))! };
}

async function tell(load: string, state: 'waiting' | 'ready'): Promise<void> {
	for (const { event, handler } of [...h.handlers]) {
		if (event === ASSET_LOAD_STATE_EVENT) handler({ payload: { load, state, reason: null } });
	}
	await settle();
}

beforeEach(() => {
	h.handlers = [];
	h.windowEmit.mockClear();
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
	// rAF は次のマクロタスクで 1 回(TabContent.suspend.wiring.test.ts と同じ)。
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number);
	vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
});

afterEach(async () => {
	if (mounted) await unmount(mounted);
	mounted = null;
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe.each(KINDS)('リモートの%s', (_kind, uri, selector, play) => {
	it('待っている間に裏へ回ったら、読めても、表に戻っても、再生しない(契約12・要件92 契約14 の 2)', async () => {
		const pane = mountTab(uri);
		const { media, load } = await player(selector);
		await fireEvent.click(document.querySelector(play)!);
		await settle();
		expect(media.paused(), 'test setup: it plays').toBe(false);
		media.play.mockClear();

		await tell(load, 'waiting');
		expect(statusText()).toBe('Buffering…');
		await pane.set({ shown: false });
		await tell(load, 'ready');
		expect(statusText()).toBeNull();
		expect(media.play).not.toHaveBeenCalled();
		await pane.set({ shown: true });
		expect(media.play).not.toHaveBeenCalled();

		// 表に戻って利用者が押せば、ふつうに再生する。
		await fireEvent.click(document.querySelector(play)!);
		await settle();
		expect(media.play).toHaveBeenCalledTimes(1);
	});

	it('フォーカスを移しても、同じ要素・同じ読み取りのまま(契約5)', async () => {
		const pane = mountTab(uri);
		const { el, load } = await player(selector);
		windowState.setDocument(pane.opened);
		await pane.set({ focused: true });
		windowState.setDocument({ ...pane.opened });
		await settle();
		workspace.rememberDocument(windowState.currentDocument!);
		await pane.set({ focused: false });
		const now = document.querySelector<HTMLMediaElement>(selector);
		expect(now, 'the same element').toBe(el);
		expect(loadOf(now!.getAttribute('src'))).toBe(load);
		expect(h.windowEmit.mock.calls.filter(([event]) => event === ASSET_LOAD_STOP_EVENT)).toEqual([]);
	});
});
