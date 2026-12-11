/**
 * 要件100(再生速度)AC-100-6「新しく開いたファイルは x1」の、TabContent の段の配線テスト(JSDOM・component プロジェクト)。
 * 正本: docs/requirements/req-100.md(main)。ビューアの段のテストは VideoViewer / AudioViewer.playback-speed.wiring.test.ts
 * (同じ部品のまま `uri` と `src` を変える rerender)。
 *
 * ## 判定するもの(周回2・reviewer の差し戻し/code-review の指摘1 の決定)
 * - フォーカス中のグループの表のタブで動画(音声)を 2× にしたあと、同じタブへ別の動画(音声)を開く
 *   (`workspace.openDocument(doc, 'replace')`=Explorer のクリック・最近のファイルの経路。タブの id はそのまま中身が差し替わる)と、
 *   新しいファイルの速度のボタンは 1×・要素の playbackRate は 1
 * - 同じタブへ別の種類(動画 → 音声)を開いても 1×(部品が替わるので当然だが、退行の守り)
 *
 * ## 段取り(ページの描画の流れを写す)
 * - 窓の今の文書(`windowState.currentDocument`)は store の `openDocument` が同期で差し替え、描画の結果は
 *   `+page.svelte` の effect と同じく `renderForDisplay(uri).then(setRenderResult)` で後から届く
 * - TabContent の `tab` は MainArea の `{#each}` が渡すものを写す(同じ id・新しい中身)
 *
 * ## 実装前の見立て(赤/緑)
 * 今の TabContent は、窓の今の文書が替わってから描画の結果が届くまでの間 `view` が空(EMPTY_VIEW)になり、ビューアの
 * 部品を外してから作り直す。そのため、この段では実装の前から x1 になり得る(=このファイルは守りとして緑の見込み)。
 * ビューアの部品が使い回される経路(同じインスタンスのまま uri が替わる)はビューアの段のテストが赤で押さえる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { tick, type Component } from 'svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('$lib/open-document', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/open-document')>();
	return { ...actual, openForDisplay: vi.fn(async (uri: string) => ({ uri, content: '', modified: 1 })) };
});

import TabContent from './TabContent.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import { emptyWorkspace, type Tab } from '$lib/layout/tabs';
import { renderForDisplay } from '$lib/file-type';

const ROOT = 'file:///Users/a/media';
const VIDEO_A = `${ROOT}/clip.mp4`;
const VIDEO_B = `${ROOT}/other.mp4`;
const AUDIO_A = `${ROOT}/take.wav`;
const AUDIO_B = `${ROOT}/other.wav`;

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

const doc = (uri: string): DocumentPayload => ({ uri, content: '', modified: 1 });
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const speedButton = () => document.querySelector('.controls-right button.speed-button') as HTMLButtonElement | null;
const speedValue = () => norm(speedButton()?.querySelector('.speed-value')?.textContent);
const media = () => document.querySelector('video.video, audio') as HTMLMediaElement | null;

async function settle(): Promise<void> {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

/** ページの描画の effect と同じ: 窓の今の文書の描画を始め、結果が届いたら窓へ渡す。 */
function renderCurrent(uri: string): Promise<void> {
	return renderForDisplay(uri, '').then((result) => windowState.setRenderResult(uri, result));
}

const activeTab = (): Tab => {
	const ws = workspace.state;
	return ws.tabs[ws.groups[ws.focused].active];
};

/** 表のタブに `uri` を開き(クリック=replace)、フォーカス中の TabContent で描く。 */
async function mountFocused(uri: string) {
	workspace.openDocument(doc(uri), 'replace');
	const rendered = renderCurrent(uri);
	const utils = render(TabContent as unknown as Component<Record<string, unknown>>, {
		props: { tab: activeTab(), focused: true },
	});
	await rendered;
	await settle();
	await waitFor(() => expect(speedButton(), '速度のボタンが出ること').not.toBeNull());
	return utils;
}

/** 同じタブへ別のファイルを開く(how='replace')。MainArea は同じ id のタブを同じ TabContent に渡す。 */
async function replaceWith(rerender: (props: Record<string, unknown>) => Promise<void>, uri: string): Promise<void> {
	const before = activeTab().id;
	workspace.openDocument(doc(uri), 'replace');
	expect(activeTab().id, '前提: replace はタブの id を据え置いて中身を差し替える').toBe(before);
	const rendered = renderCurrent(uri);
	await rerender({ tab: activeTab(), focused: true });
	await rendered;
	await settle();
	await waitFor(() => expect(speedButton(), '新しいファイルにも速度のボタンが出ること').not.toBeNull());
}

async function choose(user: ReturnType<typeof userEvent.setup>, text: string): Promise<void> {
	await user.click(speedButton() as HTMLButtonElement);
	await tick();
	const menu = screen.getByRole('menu');
	const item = within(menu)
		.getAllByRole('menuitemradio')
		.find((el) => norm(el.textContent) === text);
	expect(item, `メニューに ${text} があること`).toBeTruthy();
	await user.click(item as HTMLElement);
	await settle();
}

beforeEach(() => {
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}),
	);
	vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
	vi.stubGlobal('cancelAnimationFrame', vi.fn(() => undefined));
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation((async () => undefined) as unknown as HTMLMediaElement['play']);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation((() => undefined) as unknown as HTMLMediaElement['pause']);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
	Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 240 });
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
	windowState.clearDocument();
	workspace.load(emptyWorkspace());
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('AC-100-6 同じタブへ別のファイルを開くと x1(TabContent の段・how="replace")', () => {
	it.each([
		['動画 → 別の動画', VIDEO_A, VIDEO_B],
		['音声 → 別の音声', AUDIO_A, AUDIO_B],
		['動画 → 音声', VIDEO_A, AUDIO_A],
	] as const)('%s: 2× にしたあと同じタブへ開くと、ボタンは 1×・要素の playbackRate は 1', async (_label, first, second) => {
		const { rerender } = await mountFocused(first);
		const user = userEvent.setup();
		await choose(user, '2×');
		expect(speedValue(), '前提: 2× にした').toBe('2×');
		expect(media()?.playbackRate).toBe(2);

		await replaceWith(rerender, second);
		expect(windowState.currentDocument?.uri, '前提: 窓の今の文書が新しいファイル').toBe(second);
		expect(speedValue(), '新しく開いたファイルは 1×').toBe('1×');
		expect(speedButton()?.classList.contains('speed-changed')).toBe(false);
		expect(media()?.playbackRate, '新しいファイルの要素は 1').toBe(1);
		expect(media()?.defaultPlaybackRate).toBe(1);
	});
});
