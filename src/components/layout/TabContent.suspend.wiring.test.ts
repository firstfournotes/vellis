/**
 * 要件92 第3段b の受け入れテスト(docs/requirements/req-92.md)— 契約14 の 2・3: 表でないあいだ、3D・動画・音声・PDF は負荷を止める
 * (component プロジェクト・JSDOM。TabContent を `shown` で隠して、ビューアの負荷(描画ループ・再生・読み込み)が止まることを見る。
 *  道具は VideoViewer.wiring / AudioViewer.wiring / ModelViewer.displayed.wiring の家風=three の WebGLRenderer のスタブ・media の play/pause の spy)
 *
 * 契約14 の 3 で表でないタブの中身は描いたまま残る(MainArea.keep-mounted.wiring.test.ts)。残したまま負荷だけ止めるのが契約14 の 2:
 * 3D は描画ループを止める・動画と音声は一時停止する(戻っても勝手に再生しない)・PDF は読み込みを止める。登録簿の `whenHidden`
 * ('suspend' | 'keep'=tab-content.acceptance.test.ts)がここで効く。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 *
 * ```ts
 * // TabContent.svelte の props に足す
 * shown?: boolean;   // = true。このタブがそのグループの表か(MainArea の content snippet の 3 つ目の引数)。偽の間、whenHidden が 'suspend' の種類は負荷を止める
 * ```
 * - 動画(VideoViewer)・音声(AudioViewer): `shown` が偽になった時に再生中なら `pause()` する。真に戻っても `play()` は呼ばない(人が押すまで止まったまま)
 * - 3D(ModelViewer): `shown` が偽の間は `renderer.render(...)` を呼ばない(入力が来ても)。真に戻ったら 1 回以上描く(今のカメラで)。部品(`.model-viewer`)は外さない
 * - PDF(PdfViewer): `shown` が偽の間は `<iframe class="pdf-frame">` に src を載せない(読み込みを始めない=先頭の検査の fetch もしない)。真になったら読み込んで出す
 * - `shown` を省けば今までどおり(既定 true)。ビューアへどう渡すか(prop の名前)は縛らない
 * - `whenHidden` が 'keep' の種類(Markdown・テキスト・画像・HTML)は `shown` で何も変えない(描いたまま)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 「負荷を止める」の観測点: 動画・音声=`HTMLMediaElement.prototype.pause` の呼び出し(JSDOM は再生しないので spy)・3D=スタブの renderer の
 *   `render` の回数・PDF=`iframe.pdf-frame[src]` の有無と `fetch` の呼び出し。代案=ビューアの内部状態(縛りすぎ)
 * - 戻ったときに再生を再開しない(契約14 の 2 の字面「一時停止」。VS Code / ブラウザのタブと同じ)。代案=再生中だったら再開
 * - 3D は戻ったら 1 回描く(隠れている間にリサイズやカメラの変化が来ても画が古いままにならないように)。代案=描かない(次の入力まで)
 * - `shown` が偽でマウントされた PDF は読み込みを始めない(「読み込みを止める」を開く前にも当てる)。代案=最初の 1 回は読む
 *
 * ## 実装前の見立て(赤の理由)
 * - TabContent に `shown` が無い(未知の prop は無視される)→ 動画・音声の pause が呼ばれない・3D の render が止まらない・PDF の iframe が
 *   残る/読み込みが走る → 全件赤。`shown` 省略の件と 'keep' の種類の件は今の実装で緑(退行の守り)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { tick, type Component } from 'svelte';

const captured = vi.hoisted(() => ({ renders: 0 }));

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined), openPath: vi.fn(async () => undefined) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(), message: vi.fn(), open: vi.fn() }));
vi.mock('$lib/mermaid-mounter', () => ({ mountMermaid: vi.fn(async () => undefined) }));
vi.mock('$lib/events', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('$lib/open-document', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/open-document')>();
	return { ...actual, openForDisplay: vi.fn(async (uri: string) => ({ uri, content: '', modified: 1 })) };
});
// JSDOM に WebGL は無い: WebGLRenderer だけをスタブへ差し替え、render の回数を数える。
vi.mock('three', async (importOriginal) => {
	const actual = await importOriginal<typeof import('three')>();
	class StubWebGLRenderer {
		domElement = document.createElement('canvas');
		constructor(_parameters?: unknown) {}
		setPixelRatio(_ratio: number): void {}
		setClearAlpha(_alpha: number): void {}
		setSize(_w: number, _h: number, _updateStyle?: boolean): void {}
		render(_scene: unknown, _camera: unknown): void {
			captured.renders += 1;
		}
		dispose(): void {}
	}
	return { ...actual, WebGLRenderer: StubWebGLRenderer };
});

import TabContent from './TabContent.svelte';
import { workspace } from '../../stores/workspace.svelte';
import { windowState, type DocumentPayload } from '../../stores/window-state.svelte';
import { emptyWorkspace, openDocument, type Tab } from '$lib/layout/tabs';

const ROOT = 'file:///Users/a/media';
const VIDEO = `${ROOT}/clip.mp4`;
const AUDIO = `${ROOT}/take.wav`;
const MODEL = `${ROOT}/part.obj`;
const PDF = `${ROOT}/paper.pdf`;
const TEXT = `${ROOT}/notes.txt`;
const clean = { isDirty: () => false };

/** 立方体 [0,5]^3・12 三角形(ModelViewer.displayed.wiring と同じ)。 */
const CUBE_OBJ = `v 0 0 0
v 5 0 0
v 5 5 0
v 0 5 0
v 0 0 5
v 5 0 5
v 5 5 5
v 0 5 5
f 1 2 3
f 1 3 4
f 5 6 7
f 5 7 8
f 1 2 6
f 1 6 5
f 2 3 7
f 2 7 6
f 3 4 8
f 3 8 7
f 4 1 5
f 4 5 8
`;

function bytesOf(source: string): ArrayBuffer {
	const bytes = new TextEncoder().encode(source);
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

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

/** fetch: 3D の本体には OBJ・PDF の先頭には `%PDF-`(200)。それ以外は失敗。 */
function stubFetch(): ReturnType<typeof vi.fn> {
	const fetchSpy = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith('.obj')) {
			return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => bytesOf(CUBE_OBJ) };
		}
		if (url.endsWith('.pdf')) {
			return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => bytesOf('%PDF-1.7\n') };
		}
		throw new TypeError('Failed to fetch');
	});
	vi.stubGlobal('fetch', fetchSpy);
	return fetchSpy;
}

async function settle(): Promise<void> {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
	await new Promise((r) => setTimeout(r, 0));
	await tick();
}

/** フォーカス中でないグループの表のタブとして文書を置く(TabContent が自分で renderForDisplay する経路)。 */
function tabFor(uri: string): Tab {
	const ws = openDocument(emptyWorkspace(), uri, 'replace', clean).workspace;
	workspace.load(ws);
	const d: DocumentPayload = { uri, content: '', modified: 1 };
	workspace.rememberDocument(d);
	return ws.tabs[ws.groups[ws.focused].active];
}

function mount(tab: Tab, props: Record<string, unknown> = {}) {
	return render(TabContent as unknown as Component<Record<string, unknown>>, { props: { tab, focused: false, ...props } });
}

let playSpy: ReturnType<typeof vi.fn>;
let pauseSpy: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.fn>;

/** JSDOM のメディアに再生中の見かけを被せる(paused を切り替えられる)。 */
function stubMedia(el: HTMLMediaElement) {
	let paused = true;
	Object.defineProperty(el, 'paused', { configurable: true, get: () => paused });
	Object.defineProperty(el, 'duration', { configurable: true, get: () => 60 });
	Object.defineProperty(el, 'currentTime', { configurable: true, get: () => 1, set: () => {} });
	return { setPaused: (value: boolean) => (paused = value) };
}

beforeEach(() => {
	captured.renders = 0;
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	workspace.load(emptyWorkspace());
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	fetchSpy = stubFetch();
	// rAF は次のマクロタスクで 1 回起こす(同期に呼ぶと AudioViewer の再生中の rAF ループが無限再帰になる)。settle() が 1 周流す。
	vi.stubGlobal(
		'requestAnimationFrame',
		vi.fn((cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number),
	);
	vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => clearTimeout(id)));
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	playSpy = vi.fn(async () => undefined);
	pauseSpy = vi.fn(() => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(playSpy as unknown as HTMLMediaElement['play']);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pauseSpy as unknown as HTMLMediaElement['pause']);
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

// ---------------------------------------------------------------------------
// 動画・音声 — 一時停止・勝手に再開しない
// ---------------------------------------------------------------------------

describe('契約14 の 2: 動画は表でなくなると一時停止し、戻っても勝手に再生しない', () => {
	async function playingVideo(props: Record<string, unknown> = {}) {
		const utils = mount(tabFor(VIDEO), { shown: true, ...props });
		await waitFor(() => expect(document.querySelector('video.video')).not.toBeNull());
		const video = document.querySelector('video.video') as HTMLVideoElement;
		const media = stubMedia(video);
		await fireEvent(video, new Event('loadedmetadata'));
		media.setPaused(false);
		await fireEvent(video, new Event('play'));
		await settle();
		pauseSpy.mockClear();
		playSpy.mockClear();
		return { ...utils, video, media };
	}

	it('再生中に shown=false → pause() が呼ばれる。shown=true に戻しても play() は呼ばれない。<video> は外されない', async () => {
		const { rerender, video, media } = await playingVideo();
		expect(pauseSpy).not.toHaveBeenCalled();

		await rerender({ shown: false });
		await settle();
		expect(pauseSpy, 'hidden → pause()').toHaveBeenCalled();
		expect(document.querySelector('video.video'), 'the video element stays in the DOM').toBe(video);

		media.setPaused(true);
		await fireEvent(video, new Event('pause'));
		pauseSpy.mockClear();
		await rerender({ shown: true });
		await settle();
		expect(playSpy, 'shown again → no automatic play()').not.toHaveBeenCalled();
	});

	it('shown を省けば(既定 true)何も止めない(退行の守り)', async () => {
		const utils = mount(tabFor(VIDEO));
		await waitFor(() => expect(document.querySelector('video.video')).not.toBeNull());
		const video = document.querySelector('video.video') as HTMLVideoElement;
		const media = stubMedia(video);
		await fireEvent(video, new Event('loadedmetadata'));
		media.setPaused(false);
		await fireEvent(video, new Event('play'));
		await settle();
		pauseSpy.mockClear();
		await utils.rerender({ focused: false });
		await settle();
		expect(pauseSpy).not.toHaveBeenCalled();
	});
});

describe('契約14 の 2: 音声は表でなくなると一時停止し、戻っても勝手に再生しない', () => {
	it('再生中に shown=false → pause()。shown=true に戻しても play() は呼ばれない', async () => {
		const { rerender } = mount(tabFor(AUDIO), { shown: true });
		await waitFor(() => expect(document.querySelector('audio')).not.toBeNull());
		const audio = document.querySelector('audio') as HTMLAudioElement;
		const media = stubMedia(audio);
		await fireEvent(audio, new Event('loadedmetadata'));
		await fireEvent(audio, new Event('durationchange'));
		media.setPaused(false);
		await fireEvent(audio, new Event('play'));
		await settle();
		pauseSpy.mockClear();
		playSpy.mockClear();

		await rerender({ shown: false });
		await settle();
		expect(pauseSpy, 'hidden → pause()').toHaveBeenCalled();
		expect(document.querySelector('audio'), 'the audio element stays in the DOM').toBe(audio);

		media.setPaused(true);
		await fireEvent(audio, new Event('pause'));
		await rerender({ shown: true });
		await settle();
		expect(playSpy, 'shown again → no automatic play()').not.toHaveBeenCalled();
	});
});

// ---------------------------------------------------------------------------
// 3D — 描画ループを止める
// ---------------------------------------------------------------------------

describe('契約14 の 2: 3D は表でないあいだ描画を止め、戻ったら描き直す', () => {
	const statsText = () => document.querySelector('.model-stats')?.textContent ?? null;

	it('shown=false の間は入力(wheel)が来ても renderer.render を呼ばない。shown=true に戻すと 1 回以上描く。部品は外さない', async () => {
		const { rerender } = mount(tabFor(MODEL), { shown: true });
		await waitFor(() => expect(statsText()).toBe('12 triangles'), { timeout: 3000 });
		await settle();
		expect(captured.renders, 'the model was drawn at least once while shown').toBeGreaterThan(0);
		const stage = document.querySelector('.model-stage') as HTMLElement;
		expect(stage).not.toBeNull();

		await rerender({ shown: false });
		await settle();
		const before = captured.renders;
		await fireEvent.wheel(stage, { deltaY: 120 });
		await settle();
		await fireEvent.wheel(stage, { deltaY: -120 });
		await settle();
		expect(captured.renders, 'no render while hidden').toBe(before);
		expect(document.querySelector('.model-viewer'), 'the viewer stays mounted while hidden').not.toBeNull();

		await rerender({ shown: true });
		await settle();
		expect(captured.renders, 'shown again → drawn once more').toBeGreaterThan(before);
	});
});

// ---------------------------------------------------------------------------
// PDF — 読み込みを止める
// ---------------------------------------------------------------------------

describe('契約14 の 2: PDF は表でないあいだ読み込みを止める', () => {
	const frameWithSrc = () => document.querySelector('iframe.pdf-frame[src]:not([src=""])');
	const pdfFetches = () => fetchSpy.mock.calls.filter(([input]) => String(input).includes('paper.pdf'));

	it('shown=true で出ていた iframe は、shown=false の間は src を持たない。shown=true に戻すと再び出る', async () => {
		const { rerender } = mount(tabFor(PDF), { shown: true });
		await waitFor(() => expect(frameWithSrc()).not.toBeNull());

		await rerender({ shown: false });
		await settle();
		expect(frameWithSrc(), 'no loading iframe while hidden').toBeNull();

		await rerender({ shown: true });
		await waitFor(() => expect(frameWithSrc()).not.toBeNull());
	});

	it('shown=false でマウントされた PDF は読み込みを始めない(先頭の検査の fetch も iframe も無い)。shown=true で読み込んで出す', async () => {
		const { rerender } = mount(tabFor(PDF), { shown: false });
		await settle();
		await settle();
		expect(frameWithSrc()).toBeNull();
		expect(pdfFetches(), 'no head check while hidden').toHaveLength(0);

		await rerender({ shown: true });
		await waitFor(() => expect(frameWithSrc()).not.toBeNull());
		expect(pdfFetches().length).toBeGreaterThan(0);
	});
});

// ---------------------------------------------------------------------------
// 'keep' の種類 — 何も変えない
// ---------------------------------------------------------------------------

describe("whenHidden が 'keep' の種類(テキスト)は shown で何も変えない(退行の守り)", () => {
	it('shown=false にしても面(CodeMirror)は描いたまま同じ DOM', async () => {
		workspace.load(openDocument(emptyWorkspace(), TEXT, 'replace', clean).workspace);
		workspace.rememberDocument({ uri: TEXT, content: 'hello\n', modified: 1 });
		const tab = workspace.state.tabs[workspace.state.groups[workspace.state.focused].active];
		const { rerender } = mount(tab, { shown: true });
		await waitFor(() => expect(document.querySelector('.code-editor .cm-editor')).not.toBeNull());
		const cm = document.querySelector('.code-editor .cm-editor');
		await rerender({ shown: false });
		await settle();
		expect(document.querySelector('.code-editor .cm-editor')).toBe(cm);
	});
});
