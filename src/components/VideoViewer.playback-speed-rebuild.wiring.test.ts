/**
 * 要件100 AC-100-6(覚え方)— 止まったシークで `<video>` が作り直されたとき(要件37 追補i の `{#key videoGeneration}`)も、
 * 新しい要素に選んだ速度を当てる。配線テスト(JSDOM・component プロジェクト・偽のタイマー)。
 * 正本: docs/requirements/req-100.md(main)。`{#key src}` の作り直しと同じファイルの開き直しは
 * VideoViewer.playback-speed.wiring.test.ts が見る。
 *
 * ## 判定するもの
 * 索引のある mp4 で速度を 1.5× にする → ページが hidden を経験 → シークバーで 3 秒へ動かしたシークが 1.5 秒以上
 * 止まる → `<video>` が同じ src の別の要素に替わる(前提)→ 新しい要素の `playbackRate`・`defaultPlaybackRate` が 1.5・
 * `preservesPitch` が true(`loadedmetadata` の前後とも)・ボタンの表示は `1.5×` のまま。
 *
 * ## スタブと段取り
 * VideoViewer.seek-stall.wiring.test.ts(要件37 追補i)の段取りを最小で写す(索引 30fps・300 フレーム・波形の抽出は
 * 小さな ArrayBuffer・decode はステレオ・`<video>` の currentTime / seeking / paused / play / pause を被せる・
 * visibilityState を被せる・偽のタイマー)。メニューの操作は fireEvent(偽のタイマーの下で user-event を使わない)。
 *
 * ## 実装前の見立て(赤の理由)
 * 速度のボタン(`.speed-button`)が無いので、速度を選ぶ段で赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import VideoViewer from './VideoViewer.svelte';
import { invoke } from '$lib/ipc';
import type { VideoFrameIndexPayload } from '$lib/video-frame';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openPath: vi.fn(async () => undefined),
}));

const invokeMock = invoke as unknown as Mock<(cmd: string, args?: unknown) => Promise<unknown>>;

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

type FakeAudioBuffer = {
	numberOfChannels: number;
	length: number;
	sampleRate: number;
	getChannelData(channel: number): Float32Array;
};

function stereoBuffer(): FakeAudioBuffer {
	const l = Float32Array.from([0.5, -0.5, 0.25, -0.25]);
	const r = Float32Array.from([0.1, -0.1, 0.75, -0.75]);
	return { numberOfChannels: 2, length: l.length, sampleRate: 8000, getChannelData: (c: number) => (c === 0 ? l : r) };
}

const MP4_PROPS = {
	uri: 'file:///Users/a/movies/clip.mp4',
	src: 'vellis-asset://local/Users/a/movies/clip.mp4',
};

const FRAME_INDEX_PAYLOAD: VideoFrameIndexPayload = {
	timescale: 30,
	sampleTimes: Array.from({ length: 300 }, (_, i) => i),
	duration: 300,
	fpsNum: 30,
	fpsDen: 1,
	isCfr: true,
};

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const videoElement = () => document.querySelector('video.video') as HTMLVideoElement | null;
const seekSlider = () => document.querySelector('input.video-seek') as HTMLInputElement;
const frameText = () => document.querySelector('.video-frame')?.textContent ?? null;
const speedButton = () => document.querySelector('.controls-right button.speed-button') as HTMLButtonElement | null;
const speedValue = () => norm(speedButton()?.querySelector('.speed-value')?.textContent);

async function flush(): Promise<void> {
	await tick();
	await vi.advanceTimersByTimeAsync(0);
	await tick();
}

async function advance(ms: number): Promise<void> {
	await vi.advanceTimersByTimeAsync(ms);
	await tick();
}

let visibilityState: DocumentVisibilityState = 'visible';
async function setPageVisibility(state: DocumentVisibilityState): Promise<void> {
	visibilityState = state;
	document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
	await flush();
}

type MediaStub = { el: HTMLVideoElement; stall: boolean; isSeeking: () => boolean };

/** VideoViewer.seek-stall.wiring.test.ts の instrumentMedia と同じ形(playbackRate は jsdom の素のまま)。 */
function instrumentMedia(el: HTMLVideoElement, options: { stall: boolean }): MediaStub {
	let currentTime = 0;
	let seeking = false;
	let paused = true;
	const stub: MediaStub = { el, stall: options.stall, isSeeking: () => seeking };
	Object.defineProperty(el, 'currentTime', {
		configurable: true,
		get: () => currentTime,
		set: (value: number) => {
			currentTime = value;
			seeking = true;
			el.dispatchEvent(new Event('seeking'));
			if (stub.stall) return;
			queueMicrotask(() => {
				seeking = false;
				el.dispatchEvent(new Event('seeked'));
			});
		},
	});
	Object.defineProperty(el, 'seeking', { configurable: true, get: () => seeking });
	Object.defineProperty(el, 'paused', { configurable: true, get: () => paused });
	Object.defineProperty(el, 'play', {
		configurable: true,
		value: vi.fn(async () => {
			paused = false;
			el.dispatchEvent(new Event('play'));
		}),
	});
	Object.defineProperty(el, 'pause', {
		configurable: true,
		value: vi.fn(() => {
			paused = true;
			el.dispatchEvent(new Event('pause'));
		}),
	});
	Object.defineProperty(el, 'readyState', { configurable: true, get: () => 1 });
	Object.defineProperty(el, 'duration', { configurable: true, get: () => 10 });
	return stub;
}

beforeEach(() => {
	vi.useFakeTimers({
		toFake: [
			'setTimeout',
			'clearTimeout',
			'setInterval',
			'clearInterval',
			'setImmediate',
			'clearImmediate',
			'Date',
			'performance',
			'requestAnimationFrame',
			'cancelAnimationFrame',
		],
	});
	invokeMock.mockReset();
	invokeMock.mockImplementation(async (command: string) => {
		if (command === 'get_video_frame_index') return FRAME_INDEX_PAYLOAD;
		if (command === 'extract_waveform_audio') return new ArrayBuffer(8);
		return null;
	});
	vi.stubGlobal(
		'OfflineAudioContext',
		class {
			sampleRate: number;
			constructor(...args: unknown[]) {
				const first = args[0];
				this.sampleRate =
					typeof first === 'object' && first !== null ? (first as { sampleRate: number }).sampleRate : (args[2] as number);
			}
			decodeAudioData(_bytes: ArrayBuffer): Promise<FakeAudioBuffer> {
				return Promise.resolve(stereoBuffer());
			}
		},
	);
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}),
	);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
	visibilityState = 'visible';
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibilityState });
	Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibilityState === 'hidden' });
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

describe('VideoViewer 配線(要件100 AC-100-6: 止まったシークの作り直し {#key videoGeneration} でも速度を保つ)', () => {
	it('1.5× にしてから止まったシークで <video> が作り直されても、新しい要素の playbackRate は 1.5', async () => {
		render(VideoViewer, { props: MP4_PROPS });
		const el = videoElement() as HTMLVideoElement;
		expect(el).not.toBeNull();
		const stub = instrumentMedia(el, { stall: false });
		await fireEvent(el, new Event('loadedmetadata'));
		await vi.waitFor(() => {
			expect(frameText(), '索引が届いて #0 が出ること(前提)').toBe('#0');
		});
		await flush();

		// 速度を 1.5× に(メニューから選ぶ)。
		const button = speedButton();
		expect(button, '右の組に速度のボタン(button.speed-button)があること').not.toBeNull();
		await fireEvent.click(button as HTMLButtonElement);
		await flush();
		const menu = screen.getByRole('menu');
		const item = within(menu)
			.getAllByRole('menuitemradio')
			.find((b) => norm(b.textContent) === '1.5×');
		expect(item, 'メニューに 1.5× の項目があること').toBeDefined();
		await fireEvent.click(item as HTMLElement);
		await flush();
		expect(el.playbackRate).toBe(1.5);

		// hidden を経験 → 3 秒へのシークが止まる → 1.6 秒で作り直し(要件37 追補i)。
		await setPageVisibility('hidden');
		await setPageVisibility('visible');
		stub.stall = true;
		await fireEvent.input(seekSlider(), { target: { value: '3' } });
		await fireEvent.change(seekSlider(), { target: { value: '3' } });
		await flush();
		expect(stub.isSeeking(), 'シークが止まっていること(前提)').toBe(true);
		await advance(1600);

		const next = videoElement() as HTMLVideoElement;
		expect(next, '作り直しの後も <video> が居ること').not.toBeNull();
		expect(next, '<video> が別の要素に替わること(前提)').not.toBe(el);
		expect(next.getAttribute('src')).toBe(MP4_PROPS.src);
		instrumentMedia(next, { stall: false });
		await flush();
		expect(next.playbackRate, '作り直した要素にも選んだ速度を当てる').toBe(1.5);
		expect(next.defaultPlaybackRate).toBe(1.5);
		expect((next as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch).toBe(true);

		await fireEvent(next, new Event('loadedmetadata'));
		await flush();
		expect(next.playbackRate, 'loadedmetadata のあとも 1.5').toBe(1.5);
		expect(speedValue(), 'ボタンの表示は 1.5× のまま').toBe('1.5×');
	});
});
