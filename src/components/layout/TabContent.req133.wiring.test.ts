/**
 * 要件133 ステージ1 の受け入れテスト(docs/requirements/req-133.md)— 分割表示でフォーカスを移しても、リモートの PDF を読み直さない(契約5・6)。
 *
 * フォーカスが移ると、TabContent が描く文書は窓の今の文書(`windowState.currentDocument`)と store の覚え(`workspace.documentOf`)の間で
 * 入れ替わる。URI は同じでも別のオブジェクトなので、PdfViewer の props が変わったと伝わる。ここで読み直すと、ページの位置と拡大率が失われ、
 * 控えに入りきらない PDF はもう一度転送される。URI と src の文字列が同じなら、同じ読み取りのまま続ける。
 *
 * PdfViewer だけの動きは src/components/PdfViewer.req133.wiring.test.ts(そこからは「同じ URI の別のオブジェクト」を渡せないので、ここで見る)。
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
import { ASSET_LOAD_PROGRESS_EVENT, ASSET_LOAD_STOP_EVENT } from '$lib/asset-load';
import { emptyWorkspace, openDocument, type Tab } from '$lib/layout/tabs';

const MB = 1024 * 1024;
const PDF = 'ssh://alice@build-box:22/srv/plan.pdf';

const frame = () => document.querySelector<HTMLIFrameElement>('iframe.pdf-frame');
const loading = () => document.querySelector('.pdf-loading')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;
const stopped = () => h.windowEmit.mock.calls.filter(([event]) => event === ASSET_LOAD_STOP_EVENT);

async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await tick();
	}
}

/**
 * ページ(MainArea)と同じ渡し方で TabContent を置く: 変わったと伝わるのは `focused` だけ(`tab` と `shown` は値が変わらなければ伝わらない)。
 * testing-library の `rerender` は全部の props が変わったと伝えるので、ここでは使わない。
 */
function mountPane(tab: Tab) {
	let focused = false;
	let changed = () => {};
	const track = createSubscriber((update) => {
		changed = update;
	});
	const props = {
		tab,
		shown: true,
		get focused() {
			track();
			return focused;
		},
	};
	mounted = mount(TabContent, { target: document.body, props });
	return {
		focus(value: boolean) {
			focused = value;
			changed();
			flushSync();
		},
	};
}
let mounted: Record<string, unknown> | null = null;

beforeEach(() => {
	h.handlers = [];
	h.windowEmit.mockClear();
	windowState.clearDocument();
	windowState.applyRoot('ssh://alice@build-box:22/srv', [], false);
	workspace.load(emptyWorkspace());
});

afterEach(async () => {
	if (mounted) await unmount(mounted);
	mounted = null;
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.unstubAllGlobals();
});

describe('フォーカスを移しても、リモートの PDF は同じ読み取りのまま(契約5・6)', () => {
	it.each([
		['48MB', 48 * MB],
		['100MB を超える(Open を押したあと)', 160 * MB],
	])('%s', async (_name, total) => {
		const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => {
			const body = new TextEncoder().encode('%PDF-1.7\n');
			return new Response(body, { status: 206, headers: { 'Content-Range': `bytes 0-${body.length - 1}/${total}` } });
		});
		vi.stubGlobal('fetch', fetchSpy);

		// フォーカス中でない pane の表のタブ。文書は store の覚え。
		const ws = openDocument(emptyWorkspace(), PDF, 'replace', { isDirty: () => false }).workspace;
		workspace.load(ws);
		const opened: DocumentPayload = { uri: PDF, content: '', modified: 1 };
		workspace.rememberDocument(opened);
		const tab = ws.tabs[ws.groups[ws.focused].active];
		const pane = mountPane(tab);
		if (total > 100 * MB) {
			await waitFor(() => expect(button('Open')).not.toBeNull());
			await fireEvent.click(button('Open')!);
		}
		await waitFor(() => expect(frame(), 'the PDF is in an iframe').not.toBeNull());
		await settle();
		const shown = frame()!;
		const src = shown.getAttribute('src')!;
		const load = /[?&]load=([^&]+)/.exec(src)![1];
		const asked = fetchSpy.mock.calls.length;

		const sameRead = async (when: string) => {
			await settle();
			expect(stopped(), `${when}: the read is not stopped`).toEqual([]);
			expect(fetchSpy.mock.calls.length, `${when}: the head is not checked again`).toBe(asked);
			expect(frame(), `${when}: the same iframe`).toBe(shown);
			expect(shown.getAttribute('src'), `${when}: the same src`).toBe(src);
		};

		// フォーカスが来る: 窓の今の文書(同じ URI の別のオブジェクト)を描く。
		windowState.setDocument(opened);
		expect(windowState.currentDocument, 'test setup: another object').not.toBe(opened);
		pane.focus(true);
		await sameRead('focused');

		// 同じファイルを開き直す。
		windowState.setDocument({ ...opened });
		await sameRead('opened again');

		// 量の知らせは、まだこの読み取りに届く。
		for (const { event, handler } of [...h.handlers]) {
			if (event === ASSET_LOAD_PROGRESS_EVENT) handler({ payload: { load, read: 12 * MB, total, error: null } });
		}
		await tick();
		expect(loading()).toContain('12.0 MB of');

		// フォーカスが離れる: 窓の今の文書を store が覚え、それを描く(workspace の #leave と同じ順)。
		workspace.rememberDocument(windowState.currentDocument!);
		pane.focus(false);
		await sameRead('focus left');
	});
});
