/**
 * 要件133 ステージ2(周回A)の受け入れテスト(docs/requirements/req-133.md)— リモートの mp4・mov を VideoViewer で再生する(JSDOM に単体マウント)。
 *
 * - AC-133-8(契約11・13・15): ssh の動画が手元と同じプレーヤーに出る・`mkv`/`avi` は 1 行の知らせだけ
 * - AC-133-11(契約12): 読み取りが追いつかないと止まって `Buffering…`、読めたら続ける
 * - 契約5: 閉じる・替えると、続きの読み取りをやめる知らせを出す
 * - AC-133-12: 手元の動画は今のまま
 * webm は VideoViewer.req133-webm.wiring.test.ts、音声は AudioViewer.req133.wiring.test.ts、裏のタブ・フォーカスは layout/TabContent.req133b.wiring.test.ts。
 *
 * ## 確定契約(implementer はこれに従う)
 * - ssh では、読み取り 1 回ごとに `newLoadId()` の id を作り、`<video class="video">` の src に `assetSrcWithLoad(src, id)` を使う。
 *   `ASSET_LOAD_STATE_EVENT` を `$lib/events` の `listen` で**聞き始めてから**要素を置く。聞けなくても(Tauri の外)置く
 * - 待ちの表示= `<p class="media-status" role="status">`(要素の上に重ねる)。文は `Buffering…`(ほかに webm の `Loading… …`)。待っていなければ DOM に無い
 * - 自分の id の `waiting`、またはコマの遅れ(下)で: 再生中だったか・位置を覚えて `pause()` し、`Buffering…`
 * - `ready` で: 覚えた位置へシークし、再生中だったなら `play()`。表示を消す。位置= シーク中ならその行き先。そうでなければ、最後に出たコマが
 *   `currentTime` のコマより遅れているときだけそのコマ、遅れていなければ(同じコマが長く続く所)`currentTime`。コマの索引が無い動画では、戻る幅は数秒まで
 * - シークのあとに届いた前の場所のコマは、最後に出たコマに数えない(`seeked` のあとに届くこともある)
 * - 待っている間の利用者の再生・一時停止・シークは、覚えを変えるだけ(`play()` は `ready` まで呼ばない)。再生のボタンは覚えのほうを表す
 * - 待ちが 9 秒を超え、要素がもう使えない(メタデータがまだ・止めているときのシーク〔WebKit があきらめて `seeked` を出したあとも〕・`error` が出た)とき、`ready` で要素を作り直して
 *   その位置に戻す(`rebuildStalledVideo` と同じ形)。待っている間の `error` は、失敗の表示にしない
 * - `failed` で: 要素を外し、`.video-placeholder .video-message` に理由・`Try Again` のボタン(押すと新しい id で読み直す。止まった状態から始め、
 *   コマの索引が無ければ取り直し、絵を出すためのシークもやり直す)
 * - コマの遅れ: 再生中・ページが見えている・シーク中でないのに、最後に出たコマ(`requestVideoFrameCallback` の mediaTime)が `currentTime` より
 *   0.5 秒を超えて遅れたら止める(WebKit は waiting を出さず、音と時計だけ進む)。そのあと 2 秒以内に `waiting` が来なければ、最後のコマから続ける
 * - 開いただけでは再生しない。閉じた・uri や src が替わった → `stopAssetLoad(id)`
 *
 * ## 判断の記録(test-writer 2026-12-24)
 * - コマの遅れで止めたあと `waiting` が来ない場合(要求が 1 秒以内に返った)の戻り方は設計に無い。`ready` は `waiting` のあとにしか来ないので、待ち続けると
 *   止まったままになる。2 秒で自分から続ける、とした
 * - 失敗の表示は契約9(PDF)と同じ「理由の 1 行と `Try Again`」にした。契約12 に失敗の書き方が無いため
 * - 作り直した要素が同じ id を使うか、新しい id にするかは固定しない
 * - 遅れの境目は 0.3 秒(止めない)と 0.8 秒(止める)、作り直しの境目は 4 秒と 12 秒で見る(ちょうどの値は判定に使わない)
 *
 * ## 赤の源
 * `ASSET_LOAD_STATE_EVENT` が無く、ssh はプレースホルダなので `<video>` を待つ所で赤。「手元の動画」は今の動きの守り(実装前から緑)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

type Handler = (e: { payload: unknown }) => void;
const h = vi.hoisted(() => ({
	handlers: new Map<string, Handler[]>(),
	listenGate: null as Promise<void> | null,
	listenFails: false,
	windowEmit: vi.fn(async (_event: string, _payload?: unknown) => undefined),
}));

vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		if (h.listenFails) throw new Error('outside Tauri');
		if (h.listenGate) await h.listenGate;
		const cur = h.handlers.get(event) ?? [];
		cur.push(handler);
		h.handlers.set(event, cur);
		return () => {
			const at = cur.indexOf(handler);
			if (at >= 0) cur.splice(at, 1);
		};
	},
}));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main', emit: h.windowEmit }) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn(async () => undefined) }));
vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));

import { invoke } from '$lib/ipc';
import { ASSET_LOAD_STATE_EVENT, ASSET_LOAD_STOP_EVENT, type AssetLoadState } from '$lib/asset-load';
import { ImmediateResizeObserver, fakeMedia, loadOf, statusText, type FakeMedia } from './__fixtures__/req133-media';
import VideoViewer from './VideoViewer.svelte';

const remote = (name: string) => ({
	uri: `ssh://alice@build-box:22/srv/${name}`,
	src: `vellis-asset://ssh/alice@build-box:22/srv/${name}`,
});
const REMOTE = remote('clip.mp4');
const REMOTE_2 = remote('other.mov');
const LOCAL = { uri: 'file:///Users/a/clip.mp4', src: 'vellis-asset://local/Users/a/clip.mp4' };

/** 30fps・300 コマ(10 秒)。 */
const FRAMES = { timescale: 30, sampleTimes: Array.from({ length: 300 }, (_, i) => i), duration: 300, fpsNum: 30, fpsDen: 1, isCfr: true };

const video = () => document.querySelector<HTMLVideoElement>('video.video');
const message = () => document.querySelector('.video-placeholder .video-message')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;
const playButton = () => document.querySelector<HTMLButtonElement>('button.video-play')!;
const playLabel = () => playButton().querySelector('.control-label')?.textContent?.trim();
const seekBar = () => document.querySelector<HTMLInputElement>('input.video-seek')!;
const stopped = () => h.windowEmit.mock.calls.filter(([event]) => event === ASSET_LOAD_STOP_EVENT).map(([, p]) => p);

async function flush(): Promise<void> {
	for (let i = 0; i < 6; i++) {
		await tick();
		await vi.advanceTimersByTimeAsync(0);
	}
}
async function advance(ms: number): Promise<void> {
	await vi.advanceTimersByTimeAsync(ms);
	await flush();
}

async function tell(load: string, state: AssetLoadState['state'], reason: string | null = null): Promise<void> {
	const payload: AssetLoadState = { load, state, reason };
	for (const handler of [...(h.handlers.get(ASSET_LOAD_STATE_EVENT) ?? [])]) handler({ payload });
	await flush();
}
/** 今の要素の読み取りについて知らせる。 */
const tellMine = (state: AssetLoadState['state'], reason: string | null = null) => tell(loadOf(video()!.getAttribute('src'))!, state, reason);

async function scrubTo(seconds: number): Promise<void> {
	await fireEvent.input(seekBar(), { target: { value: String(seconds) } });
	await fireEvent.change(seekBar(), { target: { value: String(seconds) } });
	await flush();
}

/** 置いて、要素が出るまで進め、偽物を被せる(メタデータはまだ)。 */
async function place(props: Record<string, unknown> = REMOTE) {
	const view = render(VideoViewer, { props: props as never });
	await flush();
	const el = video();
	expect(el, 'the player is there').not.toBeNull();
	return { ...view, el: el!, media: fakeMedia(el!, { readyState: 0 }) };
}
async function metadata(media: FakeMedia): Promise<void> {
	media.readyState = 4;
	await fireEvent(media.el, new Event('loadedmetadata'));
	await fireEvent(media.el, new Event('durationchange'));
	await flush();
}
/** メタデータまで読めた。 */
async function ready(props: Record<string, unknown> = REMOTE) {
	const placed = await place(props);
	await metadata(placed.media);
	return placed;
}
/** 再生中(`seconds` まで進んだ)。 */
async function playing(seconds: number, props: Record<string, unknown> = REMOTE) {
	const placed = await ready(props);
	await fireEvent.click(playButton());
	await flush();
	expect(placed.media.paused(), 'test setup: it plays').toBe(false);
	placed.media.advanceTo(seconds);
	await flush();
	placed.media.play.mockClear();
	placed.media.pause.mockClear();
	placed.media.assigned.length = 0;
	return placed;
}

let protoPlay: ReturnType<typeof vi.spyOn>;
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
	});
	h.handlers.clear();
	h.listenGate = null;
	h.listenFails = false;
	h.windowEmit.mockClear();
	vi.mocked(invoke).mockReset();
	vi.mocked(invoke).mockImplementation(async (command: string) => {
		if (command === 'get_video_frame_index') return FRAMES;
		if (command === 'extract_waveform_audio') throw new Error('no audio in this test');
		return null;
	});
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	// 作り直された要素に偽物を被せる前の play() も捕まえる。
	protoPlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
	visibility = 'visible';
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	Reflect.deleteProperty(document, 'visibilityState');
	Reflect.deleteProperty(document, 'hidden');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-133-8 — 手元と同じプレーヤー
// ---------------------------------------------------------------------------

describe('AC-133-8 リモートの動画は、手元と同じプレーヤーに出る(契約11・13)', () => {
	it.each(['clip.mp4', 'clip.mov', 'CLIP.MP4'])('%s: 要素・操作の帯・Sources・コマ番号・コマ送りがそろい、勝手に再生しない', async (name) => {
		const onDisplayed = vi.fn();
		const onToggleProvenance = vi.fn();
		const props = remote(name);
		const { el, media } = await place({ ...props, onDisplayed, onToggleProvenance });
		const src = el.getAttribute('src')!;
		expect(src.startsWith(`${props.src}?load=`), src).toBe(true);
		expect(el.hasAttribute('autoplay')).toBe(false);
		expect(onDisplayed).not.toHaveBeenCalled();

		await metadata(media);
		expect(onDisplayed).toHaveBeenCalledTimes(1);
		expect(message()).toBeNull();
		expect(statusText()).toBeNull();
		expect(document.querySelector('.video-controls')).not.toBeNull();
		expect(document.querySelector('.media-shortcuts')).not.toBeNull();
		await fireEvent.click(button('Sources')!);
		expect(onToggleProvenance).toHaveBeenCalledTimes(1);

		expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === 'get_video_frame_index')).toEqual([['get_video_frame_index', { uri: props.uri }]]);
		expect(document.querySelector('.video-frame')?.textContent).toBe('#0');
		await fireEvent.keyDown(document.querySelector('.video-pane')!, { key: 'ArrowRight' });
		await flush();
		expect(document.querySelector('.video-frame')?.textContent).toBe('#1');

		expect(media.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
	});

	it('知らせを聞き始めてから要素を置く。聞けなくても置く', async () => {
		let open = () => {};
		h.listenGate = new Promise<void>((r) => (open = r));
		const view = render(VideoViewer, { props: REMOTE });
		await flush();
		expect(video(), 'not before the listener is there').toBeNull();
		expect(message(), 'and no failure meanwhile').toBeNull();
		open();
		await flush();
		expect(video()).not.toBeNull();
		view.unmount();

		h.listenGate = null;
		h.listenFails = true;
		await place();
	});

	it.each(['clip.mkv', 'clip.avi'])('%s: 1 行の知らせだけ。ボタンも操作の帯も無い(契約15)', async (name) => {
		const onDisplayed = vi.fn();
		render(VideoViewer, { props: { ...remote(name), onDisplayed, onToggleProvenance: vi.fn() } });
		await flush();
		expect(message()).toBe(`This video format cannot be played in the app (${name}).`);
		expect(document.querySelector('video')).toBeNull();
		expect(document.querySelectorAll('button')).toHaveLength(0);
		expect(document.querySelector('.video-controls')).toBeNull();
		expect(onDisplayed).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// AC-133-11 — 待ち
// ---------------------------------------------------------------------------

describe('AC-133-11 読み取りが追いつかないと止まり、読めたら続ける(契約12)', () => {
	it('再生中: 止めて Buffering…。読めたら同じ位置から続け、表示が消える', async () => {
		const { el, media } = await playing(4.2);
		await tell('someone-else', 'waiting');
		expect(statusText(), 'another load does not stop it').toBeNull();
		expect(media.pause).not.toHaveBeenCalled();

		await tellMine('waiting');
		expect(statusText()).toBe('Buffering…');
		expect(document.querySelector('.media-status')?.getAttribute('role')).toBe('status');
		expect(media.paused()).toBe(true);
		await advance(3000);
		expect(statusText()).toBe('Buffering…');
		await tell('someone-else', 'ready');
		expect(statusText()).toBe('Buffering…');
		expect(media.play).not.toHaveBeenCalled();

		await tellMine('ready');
		expect(statusText()).toBeNull();
		expect(media.assigned.at(-1)).toBeCloseTo(4.2, 1);
		expect(media.play).toHaveBeenCalledTimes(1);
		expect(video(), 'the same element').toBe(el);
		expect(message()).toBeNull();
	});

	it('一時停止中: Buffering… が出て消えるだけ。再生しない', async () => {
		const { media } = await ready();
		await scrubTo(3);
		await tellMine('waiting');
		expect(statusText()).toBe('Buffering…');
		await tellMine('ready');
		expect(statusText()).toBeNull();
		expect(media.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
		expect(media.el.currentTime).toBeCloseTo(3, 1);
	});

	it('待っている間に一時停止を押すと、読めても再生しない', async () => {
		const { media } = await playing(4.2);
		await tellMine('waiting');
		expect(playLabel(), 'it is still meant to play').toBe('Pause');
		await fireEvent.click(playButton());
		await flush();
		expect(playLabel()).toBe('Play');
		await tellMine('ready');
		expect(statusText()).toBeNull();
		expect(media.play).not.toHaveBeenCalled();
	});

	it('待っている間に再生を押すと、読めたら再生する(それまで play() を呼ばない)', async () => {
		const { media } = await ready();
		await tellMine('waiting');
		await fireEvent.click(playButton());
		await flush();
		expect(playLabel()).toBe('Pause');
		expect(media.play).not.toHaveBeenCalled();
		expect(statusText()).toBe('Buffering…');
		await tellMine('ready');
		expect(media.play).toHaveBeenCalledTimes(1);
	});

	it('待っている間にシークすると、読めたらその位置から続ける', async () => {
		const { media } = await playing(4.2);
		await tellMine('waiting');
		await scrubTo(8);
		expect(statusText()).toBe('Buffering…');
		await tellMine('ready');
		expect(media.assigned.at(-1)).toBeCloseTo(8, 1);
		expect(media.play).toHaveBeenCalledTimes(1);
	});

	it('再生中のシークの先が遅いとき、戻るのは前の位置でなく行き先', async () => {
		const { media } = await playing(4.2);
		media.stall = true;
		await scrubTo(8);
		await tellMine('waiting');
		media.stall = false;
		await tellMine('ready');
		expect(media.assigned.at(-1)).toBeCloseTo(8, 1);
		expect(media.play).toHaveBeenCalledTimes(1);
	});

	it('待ちは何度でも', async () => {
		const { media } = await playing(1);
		for (const at of [2, 5]) {
			media.advanceTo(at);
			await tellMine('waiting');
			expect(statusText()).toBe('Buffering…');
			await tellMine('ready');
			expect(statusText()).toBeNull();
			expect(media.assigned.at(-1)).toBeCloseTo(at, 1);
		}
		expect(media.play).toHaveBeenCalledTimes(2);
	});
});

describe('AC-133-11 長い待ちで要素が使えなくなったら、作り直す(WebKit は 1 つの答えを 10 秒ほどしか待たない)', () => {
	/** 作り直された要素。 */
	function replaced(before: HTMLVideoElement): FakeMedia {
		const next = video();
		expect(next).not.toBeNull();
		expect(next, 'another element').not.toBe(before);
		expect(before.isConnected).toBe(false);
		expect(next!.getAttribute('src')!.startsWith(`${REMOTE.src}?load=`)).toBe(true);
		return fakeMedia(next!, { readyState: 0 });
	}

	it('開くところ: メタデータが来ないまま 12 秒 → 読めたら作り直す。再生しない。4 秒なら作り直さない', async () => {
		const short = await place();
		await tellMine('waiting');
		await advance(4000);
		await tellMine('ready');
		expect(video(), 'after a short wait the same element goes on').toBe(short.el);
		short.unmount();

		const { el } = await place();
		await tellMine('waiting');
		expect(statusText()).toBe('Buffering…');
		await advance(12_000);
		expect(video(), 'not before the data is there').toBe(el);
		await tellMine('ready');
		const next = replaced(el);
		expect(statusText()).toBeNull();
		await metadata(next);
		expect(message()).toBeNull();
		expect(next.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
	});

	it('一時停止中のシークが終わらないまま 12 秒 → 作り直して、行き先に戻す', async () => {
		const { el, media } = await ready();
		media.stall = true;
		await scrubTo(8);
		await tellMine('waiting');
		await advance(12_000);
		await tellMine('ready');
		const next = replaced(el);
		await metadata(next);
		expect(next.assigned.at(-1)).toBeCloseTo(8, 1);
		expect(next.play).not.toHaveBeenCalled();
	});

	it('待っている間の error は失敗にしない。読めたら作り直し、再生中だったなら同じ位置から続ける', async () => {
		const { el } = await playing(4.2);
		await tellMine('waiting');
		await advance(10_000);
		await fireEvent(el, new Event('error'));
		await flush();
		expect(message()).toBeNull();
		expect(statusText()).toBe('Buffering…');
		await tellMine('ready');
		const next = replaced(el);
		await metadata(next);
		await flush();
		expect(next.assigned.at(-1)).toBeCloseTo(4.2, 1);
		expect(next.play).toHaveBeenCalledTimes(1);
		expect(statusText()).toBeNull();
	});

	// レビューの指摘(2026-12-24): WebKit は 10 秒ほどであきらめると `seeked` を出す。`seeking` は false だが、絵は前の位置のまま。
	it.each([
		['止めてからのシーク', false],
		['再生中の待ちの間に、止めてからシーク', true],
	])('%s: WebKit があきらめて seeked を出したあとに読めても、作り直して行き先の絵を出す', async (_label, whilePlaying) => {
		const { el, media } = whilePlaying ? await playing(4.2) : await ready();
		if (whilePlaying) {
			await tellMine('waiting');
			await fireEvent.click(playButton());
		}
		media.stall = true;
		await scrubTo(8);
		if (!whilePlaying) await tellMine('waiting');
		await advance(10_000);
		media.endSeek();
		await advance(3000);
		expect(statusText(), 'the data is not there yet').toBe('Buffering…');
		expect(video()).toBe(el);

		await tellMine('ready');
		const next = replaced(el);
		await metadata(next);
		expect(next.assigned.at(-1)).toBeCloseTo(8, 1);
		expect(statusText()).toBeNull();
		expect(next.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
	});

	it('止めてからのシークでも、10 秒より前に読めたら作り直さない', async () => {
		const { el, media } = await ready();
		media.stall = true;
		await scrubTo(8);
		await tellMine('waiting');
		await advance(5000);
		media.endSeek();
		await tellMine('ready');
		expect(video()).toBe(el);
		expect(media.el.currentTime).toBeCloseTo(8, 1);
		expect(statusText()).toBeNull();
	});

	it('再生中の長い待ちは、要素が使えるなら作り直さない', async () => {
		const { el, media } = await playing(4.2);
		await tellMine('waiting');
		await advance(12_000);
		await tellMine('ready');
		expect(video()).toBe(el);
		expect(media.assigned.at(-1)).toBeCloseTo(4.2, 1);
		expect(media.play).toHaveBeenCalledTimes(1);
	});
});

describe('AC-133-11 コマが遅れたら止める(WebKit は waiting を出さず、時計だけ進む)', () => {
	let frames: ((now: number, metadata: { mediaTime: number }) => void)[] = [];
	beforeEach(() => {
		frames = [];
		const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
		proto.requestVideoFrameCallback = (cb: (typeof frames)[number]) => frames.push(cb);
		proto.cancelVideoFrameCallback = () => undefined;
	});
	afterEach(() => {
		cleanup(); // 外すときに cancelVideoFrameCallback を呼ぶので、消す前に外す(外側の afterEach はこのあとに走る)
		const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
		delete proto.requestVideoFrameCallback;
		delete proto.cancelVideoFrameCallback;
	});
	async function frame(mediaTime: number): Promise<void> {
		for (const cb of frames.splice(0)) cb(0, { mediaTime });
		await flush();
	}
	/** 1 秒のコマまで再生が進んだ。 */
	async function rolling(props: Record<string, unknown> = REMOTE): Promise<FakeMedia> {
		const { media } = await ready(props);
		await frame(0);
		await fireEvent.click(playButton());
		await flush();
		for (const t of [0.25, 0.5, 0.75, 1]) {
			await frame(t);
			media.advanceTo(t);
			await advance(250);
		}
		expect(media.paused(), 'test setup: it plays').toBe(false);
		media.play.mockClear();
		media.pause.mockClear();
		media.assigned.length = 0;
		return media;
	}
	/** コマが `shown` 秒で止まり、時計だけ `clock` 秒まで進む(0.25 秒ごとの timeupdate)。 */
	async function drift(media: FakeMedia, shown: number, clock: number): Promise<void> {
		await frame(shown);
		media.advanceTo(shown);
		for (let t = shown; t < clock; t += 0.25) {
			media.advanceTo(Math.min(t + 0.25, clock));
			await advance(250);
		}
	}

	it('0.5 秒を超えて遅れたら止めて Buffering…。続くのは最後に出たコマから', async () => {
		const media = await rolling();
		await drift(media, 2, 2.3);
		expect(statusText(), '0.3 s behind is not late').toBeNull();
		await drift(media, 2, 2.8);
		expect(statusText()).toBe('Buffering…');
		expect(media.paused()).toBe(true);

		await tellMine('waiting');
		await advance(5000);
		expect(media.play, 'it waits for the data').not.toHaveBeenCalled();
		await tellMine('ready');
		expect(media.assigned.at(-1)).toBeGreaterThan(1.95);
		expect(media.assigned.at(-1), 'the last frame shown, not where the clock had gone').toBeLessThan(2.1);
		expect(media.play).toHaveBeenCalledTimes(1);
		expect(statusText()).toBeNull();
	});

	it('待ちの知らせが来なければ、自分から続ける(止まったままにしない)', async () => {
		const media = await rolling();
		await drift(media, 2, 2.8);
		expect(statusText()).toBe('Buffering…');
		await advance(2500);
		expect(statusText()).toBeNull();
		expect(media.assigned.at(-1)).toBeLessThan(2.1);
		expect(media.play).toHaveBeenCalledTimes(1);
	});

	it('窓が見えない間(コマは出ないのが普通)と、シークした直後は、遅れと数えない', async () => {
		const media = await rolling();
		visibility = 'hidden';
		document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
		await drift(media, 1, 4);
		expect(media.pause).not.toHaveBeenCalled();
		visibility = 'visible';
		document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
		await flush();
		await frame(4);

		media.stall = true;
		await scrubTo(8);
		media.advanceTo(8);
		await advance(100);
		expect(media.pause, 'the frame at 4 s is not late for a seek to 8 s').not.toHaveBeenCalled();
		expect(statusText()).toBeNull();
	});

	// レビューの指摘(2026-12-24・実機): `seeking` のあとに、前の場所のコマの rVFC が遅れて届く。`seeked` のあと(`seeking` は false)に届くこともある。
	describe('シークのあとに遅れて届いた前のコマ', () => {
		type When = 'seeked の前' | 'seeked のあと';
		const WHEN: When[] = ['seeked の前', 'seeked のあと'];
		/** `from` 秒まで再生し、`to` 秒へシークする。行き先のコマより先に、前の場所のコマが 2 つ届く。 */
		async function seekWithOldFrames(from: number, to: number, when: When): Promise<FakeMedia> {
			const media = await rolling();
			await drift(media, from, from);
			media.stall = true;
			await scrubTo(to);
			if (when === 'seeked のあと') media.endSeek();
			await frame(from + 1 / 30);
			await frame(from + 2 / 30);
			if (when === 'seeked の前') media.endSeek();
			await flush();
			return media;
		}

		it.each(WHEN)('%s: コマの遅れと数えない。止まらず、行き先から再生が続く', async (when) => {
			const media = await seekWithOldFrames(1.6, 8, when);
			media.advanceTo(8.1);
			await advance(100);
			expect(statusText()).toBeNull();
			expect(media.pause).not.toHaveBeenCalled();
			await frame(8.1);
			await advance(3000);
			expect(media.assigned.at(-1), 'it does not go back').toBeCloseTo(8, 1);
			expect(media.paused()).toBe(false);

			// 行き先のコマが出てからの遅れは、今までどおり数える。
			await drift(media, 8.5, 9.3);
			expect(statusText()).toBe('Buffering…');
		});

		it('同じコマが長く続く所へのシーク: 行き先のコマの時刻が前でも、出たコマに数える(次のコマが遅れたら止める)', async () => {
			// 2 秒のコマが 8 秒まで続く。
			const index = { ...FRAMES, sampleTimes: [...Array.from({ length: 61 }, (_, i) => i), ...Array.from({ length: 60 }, (_, i) => 240 + i)], isCfr: false };
			vi.mocked(invoke).mockImplementation(async (command: string) => {
				if (command === 'get_video_frame_index') return index;
				throw new Error('no audio in this test');
			});
			const media = await seekWithOldFrames(1.2, 7, 'seeked のあと');
			media.advanceTo(7.1);
			await advance(100);
			expect(statusText()).toBeNull();
			await frame(2);
			for (const t of [7.5, 8, 8.3]) media.advanceTo(t);
			await flush();
			expect(statusText(), 'the frame at 2 s is the one to see until 8 s').toBeNull();
			media.advanceTo(8.9);
			await flush();
			expect(statusText()).toBe('Buffering…');
		});

		it.each(WHEN.flatMap((when) => [[1.6, 8, when], [6, 2, when]] as const))('%s 秒から %s 秒へシークした直後(%s)に待ちになっても、続くのは行き先から', async (from, to, when) => {
			const media = await seekWithOldFrames(from, to, when);
			await tellMine('waiting');
			expect(statusText()).toBe('Buffering…');
			await tellMine('ready');
			expect(media.assigned.at(-1)).toBeCloseTo(to, 1);
			expect(media.play).toHaveBeenCalledTimes(1);
		});
	});

	// レビューの指摘(2026-12-24): 画面の録画などでは、同じコマが何十秒も続く。最後に出たコマの時刻は、そのコマの始まり。
	describe('同じコマが長く続く所での待ち', () => {
		/** `shown` 秒のコマのまま、`clock` 秒まで再生が進む(遅れではないので、音も続いている)。 */
		async function still(media: FakeMedia, shown: number, clock: number): Promise<void> {
			await frame(shown);
			for (let t = shown; t <= clock; t += 0.25) {
				media.advanceTo(t);
				await advance(250);
			}
		}

		it.each([
			['途中(2 秒のコマが 40 秒まで続く)', { ...FRAMES, sampleTimes: [...Array.from({ length: 61 }, (_, i) => i), 1200], duration: 1500, isCfr: false }, 2],
			['末尾(絵は 10 秒まで・音はそのあとも続く)', FRAMES, 299 / 30],
		])('%s: 続くのは今の位置から。コマの始まりへ戻らない', async (_label, index, shown) => {
			vi.mocked(invoke).mockImplementation(async (command: string) => {
				if (command === 'get_video_frame_index') return index;
				throw new Error('no audio in this test');
			});
			const media = await rolling();
			await still(media, shown, 32);
			expect(media.pause, 'one long frame is not late').not.toHaveBeenCalled();
			await tellMine('waiting');
			await tellMine('ready');
			expect(media.assigned.at(-1)).toBeGreaterThan(30.9);
			expect(media.assigned.at(-1)).toBeLessThan(32.1);
			expect(media.play).toHaveBeenCalledTimes(1);
		});

		it('コマの索引が無い動画: 少しの遅れなら最後のコマから。長く続くコマでは、戻っても数秒まで', async () => {
			vi.mocked(invoke).mockImplementation(async () => {
				throw new Error('no index');
			});
			const media = await rolling();
			await drift(media, 2, 2.8);
			expect(statusText()).toBe('Buffering…');
			await advance(2500);
			expect(statusText()).toBeNull();
			expect(media.assigned.at(-1), 'the last frame shown').toBeCloseTo(2, 1);

			// 同じコマが続いている(止めて戻しても、出るのは同じコマ)。
			await still(media, 2, 32);
			expect(media.paused(), 'test setup: it goes on').toBe(false);
			await tellMine('waiting');
			await tellMine('ready');
			expect(media.assigned.at(-1)).toBeGreaterThan(26.9);
			expect(media.assigned.at(-1)).toBeLessThan(32.1);
		});
	});

	it('手元の動画には当てない(AC-133-12)', async () => {
		const media = await rolling(LOCAL);
		await drift(media, 2, 4);
		expect(media.pause).not.toHaveBeenCalled();
		expect(statusText()).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 失敗・やめる
// ---------------------------------------------------------------------------

describe('読めないとき(契約12・9)', () => {
	it('理由と Try Again。押すと新しい id で読み直す', async () => {
		const { el, media } = await playing(4.2);
		const first = loadOf(el.getAttribute('src'))!;
		await tell('someone-else', 'failed', 'Not mine.');
		expect(video()).toBe(el);

		await tellMine('waiting');
		await tellMine('failed', 'The connection was lost.');
		expect(video()).toBeNull();
		expect(message()).toContain('The connection was lost.');
		expect(message()).not.toContain('codec');
		expect(statusText()).toBeNull();
		expect(button('Open with Default App')).toBeNull();
		expect(media.play).not.toHaveBeenCalled();

		await fireEvent.click(button('Try Again')!);
		await flush();
		expect(video()).not.toBeNull();
		expect(loadOf(video()!.getAttribute('src')), 'a new read').not.toBe(first);
		expect(message()).toBeNull();
		expect(button('Try Again')).toBeNull();
	});

	// レビューの指摘(2026-12-24)。
	it('Try Again のあと: 止まった状態から始まり(ボタンは Play)、シークしたあとの動画でも絵が出る', async () => {
		const { media } = await playing(4.2);
		await scrubTo(3);
		// 待ちの知らせより前に切れた(要素は再生中のまま外れ、`pause` は届かない)。
		await tellMine('failed', 'The connection was lost.');
		expect(media.paused(), 'test setup: no pause event').toBe(false);

		await fireEvent.click(button('Try Again')!);
		await flush();
		const next = fakeMedia(video()!, { readyState: 0 });
		expect(playLabel()).toBe('Play');
		await fireEvent(next.el, new Event('durationchange'));
		next.readyState = 1;
		await fireEvent(next.el, new Event('loadedmetadata'));
		await flush();
		expect(playLabel()).toBe('Play');
		expect(next.assigned, 'without a seek the picture stays blank').not.toEqual([]);
		// 位置の表示と、出ている絵が合う(どこから始めるかは固定しない)。
		expect(document.querySelector('.video-frame')?.textContent).toBe(`#${Math.floor(next.el.currentTime * 30 + 1e-6)}`);
		expect(next.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
	});

	it('Try Again のあと: 読めなかったコマの索引を取り直し、コマ番号とコマ送りが戻る', async () => {
		let connected = false;
		vi.mocked(invoke).mockImplementation(async (command: string) => {
			if (command === 'get_video_frame_index' && connected) return FRAMES;
			throw new Error('The connection was lost.');
		});
		await place();
		await tellMine('failed', 'The connection was lost.');
		connected = true;
		await fireEvent.click(button('Try Again')!);
		await flush();
		await metadata(fakeMedia(video()!, { readyState: 0 }));
		expect(document.querySelector('.video-frame')?.textContent).toBe('#0');
		await fireEvent.keyDown(document.querySelector('.video-pane')!, { key: 'ArrowRight' });
		await flush();
		expect(document.querySelector('.video-frame')?.textContent).toBe('#1');
	});

	it('知らせの無い error は、今の文(コーデックの非対応)', async () => {
		const { el } = await place();
		await fireEvent(el, new Event('error'));
		await flush();
		expect(message()).toBe('Could not play this video (clip.mp4). The codec may be unsupported.');
	});
});

describe('契約5 閉じる・替えると、続きの読み取りをやめる', () => {
	it('閉じた・別のファイルに替えた・変更で出し直した', async () => {
		const { el, rerender, unmount } = await ready();
		const first = loadOf(el.getAttribute('src'))!;
		expect(stopped()).toEqual([]);

		await rerender(REMOTE_2);
		await flush();
		expect(stopped()).toContainEqual({ label: 'main', load: first });
		const second = loadOf(video()!.getAttribute('src'))!;
		expect(second).not.toBe(first);

		await rerender({ ...REMOTE_2, src: `${REMOTE_2.src}?v=1` });
		await flush();
		expect(stopped()).toContainEqual({ label: 'main', load: second });
		expect(video()!.getAttribute('src')).toContain('?v=1&load=');
		const third = loadOf(video()!.getAttribute('src'))!;
		expect(new Set([first, second, third]).size).toBe(3);

		expect(stopped()).not.toContainEqual({ label: 'main', load: third });
		unmount();
		await flush();
		expect(stopped()).toContainEqual({ label: 'main', load: third });
		expect(h.handlers.get(ASSET_LOAD_STATE_EVENT) ?? [], 'nothing listens after it is closed').toEqual([]);
	});

	it('聞き始める前に閉じたら、要素を置かない', async () => {
		let open = () => {};
		h.listenGate = new Promise<void>((r) => (open = r));
		const { unmount } = render(VideoViewer, { props: REMOTE });
		await flush();
		unmount();
		open();
		await flush();
		expect(document.querySelector('video')).toBeNull();
		expect(h.handlers.get(ASSET_LOAD_STATE_EVENT) ?? []).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-133-12 — 手元の動画は今のまま
// ---------------------------------------------------------------------------

describe('AC-133-12 手元の動画', () => {
	it('src に id を付けず、すぐ出し、知らせも聞かず、やめる知らせも出さない', async () => {
		const { unmount } = render(VideoViewer, { props: LOCAL });
		expect(video()?.getAttribute('src'), 'at once').toBe(LOCAL.src);
		await flush();
		expect(h.handlers.get(ASSET_LOAD_STATE_EVENT) ?? []).toEqual([]);
		expect(statusText()).toBeNull();
		unmount();
		await flush();
		expect(stopped()).toEqual([]);
	});
});
