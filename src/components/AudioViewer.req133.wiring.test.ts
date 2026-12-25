/**
 * 要件133 ステージ2(周回A)の受け入れテスト(docs/requirements/req-133.md)— リモートの wav・mp3・m4a を AudioViewer で再生する(JSDOM に単体マウント)。
 *
 * - AC-133-8(契約11): ssh の音声が手元と同じプレーヤーに出る
 * - AC-133-11(契約12): 読み取りが追いつかないと止まって `Buffering…`、読めたら続ける
 * - 契約5: 閉じる・替えると、続きの読み取りをやめる知らせを出す
 * - AC-133-12: 手元の音声は今のまま
 *
 * ## 確定契約(implementer はこれに従う)
 * VideoViewer.req133.wiring.test.ts の先頭と同じ(id の付いた src・聞き始めてから置く・`.media-status`・待ち・作り直し・失敗・やめる)。違いは、
 * コマの遅れが無いことと、失敗の表示が `.audio-placeholder .audio-message` であること。もう 1 つ:
 * - 再生中の待ちでは、約 1 秒ぶん戻った位置から続ける(知らせは要求から 1 秒後に来て、その間は音の無いまま `currentTime` が進むため。速度を変えて
 *   いれば、その速さで進んだぶん)。シーク中は行き先のまま。止まっているときは戻らない。先頭と、再生を続けた・シークした位置より前へは戻らない
 *   (レビューの指摘で改めた。2026-12-24。前は「同じ位置から」)
 *
 * ## 判定しないもの
 * - 波形・スペクトルの帯(契約14・周回B)。ここの偽の fetch と command は失敗を返すだけで、帯に何が出るかは見ない
 *
 * ## 赤の源
 * `ASSET_LOAD_STATE_EVENT` が無く、ssh はプレースホルダなので `<audio>` を待つ所で赤。「手元の音声」は今の動きの守り(実装前から緑)。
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
vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));

import { invoke } from '$lib/ipc';
import { ASSET_LOAD_STATE_EVENT, ASSET_LOAD_STOP_EVENT, type AssetLoadState } from '$lib/asset-load';
import { ImmediateResizeObserver, fakeMedia, loadOf, statusText, type FakeMedia } from './__fixtures__/req133-media';
import AudioViewer from './AudioViewer.svelte';

const remote = (name: string) => ({
	uri: `ssh://alice@build-box:22/srv/${name}`,
	src: `vellis-asset://ssh/alice@build-box:22/srv/${name}`,
});
const REMOTE = remote('take.wav');
const REMOTE_2 = remote('other.mp3');
const LOCAL = { uri: 'file:///Users/a/take.wav', src: 'vellis-asset://local/Users/a/take.wav' };

const audio = () => document.querySelector<HTMLAudioElement>('audio');
const message = () => document.querySelector('.audio-placeholder .audio-message')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;
const playButton = () => document.querySelector<HTMLButtonElement>('button.audio-play')!;
const playLabel = () => playButton().querySelector('.control-label')?.textContent?.trim();
const seekBar = () => document.querySelector<HTMLInputElement>('input.audio-seek')!;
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
const tellMine = (state: AssetLoadState['state'], reason: string | null = null) => tell(loadOf(audio()!.getAttribute('src'))!, state, reason);

async function scrubTo(seconds: number): Promise<void> {
	await fireEvent.input(seekBar(), { target: { value: String(seconds) } });
	await fireEvent.change(seekBar(), { target: { value: String(seconds) } });
	await flush();
}

/** 置いて、要素が出るまで進め、偽物を被せる(メタデータはまだ)。 */
async function place(props: Record<string, unknown> = REMOTE) {
	const view = render(AudioViewer, { props: props as never });
	await flush();
	const el = audio();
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

/** `at` 秒で待ちになったあと、続ける位置は約 1 秒前。 */
function expectAboutASecondBefore(at: number, resumed: number | undefined): void {
	expect(resumed).toBeGreaterThanOrEqual(at - 1.5);
	expect(resumed, 'what was not heard is played').toBeLessThanOrEqual(at - 0.8);
}

let protoPlay: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	vi.useFakeTimers({
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
	});
	h.handlers.clear();
	h.listenGate = null;
	h.listenFails = false;
	h.windowEmit.mockClear();
	vi.mocked(invoke).mockReset();
	vi.mocked(invoke).mockImplementation(async () => {
		throw new Error('no waveform in this test');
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
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

// ---------------------------------------------------------------------------
// AC-133-8 — 手元と同じプレーヤー
// ---------------------------------------------------------------------------

describe('AC-133-8 リモートの音声は、手元と同じプレーヤーに出る(契約11)', () => {
	it.each(['take.wav', 'take.mp3', 'take.m4a', 'TAKE.WAV'])('%s: 要素と操作の帯がそろい、勝手に再生しない', async (name) => {
		const onDisplayed = vi.fn();
		const props = remote(name);
		const { el, media } = await place({ ...props, onDisplayed });
		const src = el.getAttribute('src')!;
		expect(src.startsWith(`${props.src}?load=`), src).toBe(true);
		expect(el.hasAttribute('autoplay')).toBe(false);
		expect(onDisplayed).not.toHaveBeenCalled();

		await metadata(media);
		expect(onDisplayed).toHaveBeenCalledTimes(1);
		expect(message()).toBeNull();
		expect(statusText()).toBeNull();
		expect(document.querySelector('.audio-controls')).not.toBeNull();
		expect(document.querySelector('.media-shortcuts')).not.toBeNull();
		await fireEvent.keyDown(document.querySelector('[role="application"]')!, { key: 'ArrowRight' });
		await flush();
		expect(media.assigned.at(-1), 'the shortcuts work').toBeCloseTo(5, 3);

		expect(media.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
	});

	it('知らせを聞き始めてから要素を置く。聞けなくても置く', async () => {
		let open = () => {};
		h.listenGate = new Promise<void>((r) => (open = r));
		const view = render(AudioViewer, { props: REMOTE });
		await flush();
		expect(audio(), 'not before the listener is there').toBeNull();
		expect(message(), 'and no failure meanwhile').toBeNull();
		open();
		await flush();
		expect(audio()).not.toBeNull();
		view.unmount();

		h.listenGate = null;
		h.listenFails = true;
		await place();
	});
});

// ---------------------------------------------------------------------------
// AC-133-11 — 待ち
// ---------------------------------------------------------------------------

describe('AC-133-11 読み取りが追いつかないと止まり、読めたら続ける(契約12)', () => {
	it('再生中: 止めて Buffering…。読めたら約 1 秒戻った所から続け、表示が消える', async () => {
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
		expectAboutASecondBefore(4.2, media.assigned.at(-1));
		expect(media.play).toHaveBeenCalledTimes(1);
		expect(audio(), 'the same element').toBe(el);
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
		for (const at of [3, 6]) {
			media.advanceTo(at);
			await tellMine('waiting');
			expect(statusText()).toBe('Buffering…');
			await tellMine('ready');
			expect(statusText()).toBeNull();
			expectAboutASecondBefore(at, media.assigned.at(-1));
		}
		expect(media.play).toHaveBeenCalledTimes(2);
	});

	it('2 倍で聴いていれば、1 秒の間に進んだ 2 秒ぶん戻る', async () => {
		const { media } = await playing(6.2);
		media.el.playbackRate = 2;
		await tellMine('waiting');
		await tellMine('ready');
		expect(media.assigned.at(-1)).toBeGreaterThanOrEqual(3.2);
		expect(media.assigned.at(-1)).toBeLessThanOrEqual(4.6);
	});

	it('先頭より前・再生を続けた位置より前・シークした位置より前へは戻らない(待ちが続いても、じりじり戻らない)', async () => {
		const { media } = await playing(0.4);
		await tellMine('waiting');
		await tellMine('ready');
		expect(media.assigned.at(-1)).toBe(0);

		media.advanceTo(5);
		await tellMine('waiting');
		await tellMine('ready');
		const resumed = media.assigned.at(-1)!;
		expectAboutASecondBefore(5, resumed);
		for (let i = 0; i < 3; i++) {
			media.advanceTo(resumed + 0.3);
			await tellMine('waiting');
			await tellMine('ready');
			expect(media.assigned.at(-1)).toBeGreaterThanOrEqual(resumed - 0.01);
		}

		await scrubTo(8);
		media.advanceTo(8.3);
		await tellMine('waiting');
		await tellMine('ready');
		expect(media.assigned.at(-1)).toBeGreaterThanOrEqual(7.99);
		expect(media.assigned.at(-1)).toBeLessThanOrEqual(8.31);
	});
});

describe('AC-133-11 長い待ちで要素が使えなくなったら、作り直す(WebKit は 1 つの答えを 10 秒ほどしか待たない)', () => {
	/** 作り直された要素。 */
	function replaced(before: HTMLAudioElement): FakeMedia {
		const next = audio();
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
		expect(audio(), 'after a short wait the same element goes on').toBe(short.el);
		short.unmount();

		const { el } = await place();
		await tellMine('waiting');
		expect(statusText()).toBe('Buffering…');
		await advance(12_000);
		expect(audio(), 'not before the data is there').toBe(el);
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

	it('待っている間の error は失敗にしない。読めたら作り直し、再生中だったなら約 1 秒戻った所から続ける', async () => {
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
		expectAboutASecondBefore(4.2, next.assigned.at(-1));
		expect(next.play).toHaveBeenCalledTimes(1);
		expect(statusText()).toBeNull();
	});

	it('再生中の長い待ちは、要素が使えるなら作り直さない', async () => {
		const { el, media } = await playing(4.2);
		await tellMine('waiting');
		await advance(12_000);
		await tellMine('ready');
		expect(audio()).toBe(el);
		expectAboutASecondBefore(4.2, media.assigned.at(-1));
		expect(media.play).toHaveBeenCalledTimes(1);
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
		expect(audio()).toBe(el);

		await tellMine('waiting');
		await tellMine('failed', 'The connection was lost.');
		expect(audio()).toBeNull();
		expect(message()).toContain('The connection was lost.');
		expect(statusText()).toBeNull();
		expect(media.play).not.toHaveBeenCalled();

		await fireEvent.click(button('Try Again')!);
		await flush();
		expect(audio()).not.toBeNull();
		expect(loadOf(audio()!.getAttribute('src')), 'a new read').not.toBe(first);
		expect(message()).toBeNull();
		expect(button('Try Again')).toBeNull();
	});

	// レビューの指摘(2026-12-24)。
	it('Try Again のあと: 止まった状態から始まり(ボタンは Play)、つまみと要素の位置が合う', async () => {
		const { media } = await playing(4.2);
		await scrubTo(3);
		// 待ちの知らせより前に切れた(要素は再生中のまま外れ、`pause` は届かない)。
		await tellMine('failed', 'The connection was lost.');
		expect(media.paused(), 'test setup: no pause event').toBe(false);

		await fireEvent.click(button('Try Again')!);
		await flush();
		const next = fakeMedia(audio()!, { readyState: 0 });
		await metadata(next);
		expect(playLabel()).toBe('Play');
		expect(Number(seekBar().value), 'どこから始めるかは固定しない').toBeCloseTo(next.el.currentTime, 1);
		expect(next.play).not.toHaveBeenCalled();
		expect(protoPlay).not.toHaveBeenCalled();
	});

	it('知らせの無い error は、今の文', async () => {
		const { el } = await place();
		await fireEvent(el, new Event('error'));
		await flush();
		expect(message()).toBe('Could not play this audio (take.wav).');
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
		const second = loadOf(audio()!.getAttribute('src'))!;
		expect(second).not.toBe(first);

		await rerender({ ...REMOTE_2, src: `${REMOTE_2.src}?v=1` });
		await flush();
		expect(stopped()).toContainEqual({ label: 'main', load: second });
		expect(audio()!.getAttribute('src')).toContain('?v=1&load=');
		const third = loadOf(audio()!.getAttribute('src'))!;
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
		const { unmount } = render(AudioViewer, { props: REMOTE });
		await flush();
		unmount();
		open();
		await flush();
		expect(document.querySelector('audio')).toBeNull();
		expect(h.handlers.get(ASSET_LOAD_STATE_EVENT) ?? []).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-133-12 — 手元の音声は今のまま
// ---------------------------------------------------------------------------

describe('AC-133-12 手元の音声', () => {
	it('src に id を付けず、すぐ出し、知らせも聞かず、やめる知らせも出さない', async () => {
		const { unmount } = render(AudioViewer, { props: LOCAL });
		expect(audio()?.getAttribute('src'), 'at once').toBe(LOCAL.src);
		await flush();
		expect(h.handlers.get(ASSET_LOAD_STATE_EVENT) ?? []).toEqual([]);
		expect(statusText()).toBeNull();
		unmount();
		await flush();
		expect(stopped()).toEqual([]);
	});
});
