/**
 * 要件133 ステージ2(周回A)の受け入れテスト(docs/requirements/req-133.md)— リモートの webm を少しずつ読んで再生する(JSDOM に単体マウント)。
 *
 * - AC-133-8・契約11: 全部を読み終える前に始まり、シークすればその先だけを読む(webm は `<video src>` だと WebKit が全体を求めるので、MediaSource で足す)
 * - AC-133-11(契約12): 足りないと `Buffering…`、読めたら消える
 * - 少しずつ読めない webm は、今の読み方(全体)で読み、読んだ量を出す
 * - AC-133-12: 手元の webm は今のまま
 *
 * ## 確定契約(implementer はこれに従う。純関数の形は src/lib/webm-stream.req133.acceptance.test.ts)
 * - ssh の webm では、`fetch(assetSrcWithLoad(src, id), { headers: { Range: 'bytes=a-b' } })` で頭(0 から WEBM_CHUNK_BYTES)と Cues を読む。
 *   全体の大きさは `Content-Range` から。`canStreamWebm` が真なら `<video class="video">` を src なしで置き、`srcObject` に MediaSource を入れる
 *   (`window.ManagedMediaSource` があればそれ、無ければ `MediaSource`。`blob:` は CSP に無いので使わない)。`disableRemotePlayback = true`
 * - 今の位置の先に 10 秒溜まるまで 256KiB ずつ足す。溜まっていないところへシークしたら、行き先を含む Cluster の先頭から読む
 * - 待ちの表示(`.media-status` の `Buffering…`)は要素の `waiting` で出し、`playing`・`canplay`・`seeked` で消す。WebKit が自分で止まって自分で続けるので、
 *   `pause()`・`play()` は呼ばない(mp4 などの `asset_load_state` の `waiting`/`ready` は、webm では使わない)
 * - `canStreamWebm` が偽・MediaSource が無い → `<video src={assetSrcWithLoad(src, id)}>`。メタデータが来るまで `.media-status` に
 *   `Loading… <ファイル名> · 12.3 MB of 48.0 MB`(`asset_load_progress` の量。大きさが分かるまでは `Loading… <ファイル名>`)
 * - fetch が失敗(`!ok`)→ 応答の本文の理由と `Try Again`。閉じた・替えた → `stopAssetLoad(id)`、続きを読まない
 *
 * ## 偽物
 * - `fetch`: `load=` の付いた URL には、合成の webm(src/lib/__fixtures__/webm.ts)の範囲を 206 で返す。付いていない URL(波形。契約14 は周回B)は失敗させ、
 *   ここでは何も判定しない
 * - `MediaSource`/`SourceBuffer`: 足された塊がファイルのどこかを中身から読み取り、溜まった時間を答える。解析の状態も実機(WebKit)に合わせる:
 *   Cluster の途中で終わった続きのあとに、`abort()` を挟まず別の場所を足すと、壊れたデータとして `error` になり閉じる。終わりを告げたあと(`ended`)に
 *   足すと開き直るが、解析の状態は消えない。`abort()` は `open` のときだけ使え、途中までの Cluster を捨てる
 *
 * ## 赤の源
 * ssh はプレースホルダなので `<video>` を待つ所で赤。「手元の webm」は今の動きの守り(実装前から緑)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type Handler = (e: { payload: unknown }) => void;
const h = vi.hoisted(() => ({
	handlers: new Map<string, Handler[]>(),
	windowEmit: vi.fn(async (_event: string, _payload?: unknown) => undefined),
}));
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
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
vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import { ASSET_LOAD_PROGRESS_EVENT, ASSET_LOAD_STOP_EVENT, type AssetLoadProgress } from '$lib/asset-load';
import { makeWebm, offsetOf, type WebmFixture } from '$lib/__fixtures__/webm';
import { ImmediateResizeObserver, fakeMedia, loadOf, statusText, type FakeMedia } from './__fixtures__/req133-media';
import VideoViewer from './VideoViewer.svelte';

const KIB = 1024;
const MB = 1024 * 1024;
const REMOTE = { uri: 'ssh://alice@build-box:22/srv/clip.webm', src: 'vellis-asset://ssh/alice@build-box:22/srv/clip.webm' };
const REMOTE_2 = { uri: 'ssh://alice@build-box:22/srv/other.webm', src: 'vellis-asset://ssh/alice@build-box:22/srv/other.webm' };
const LOCAL = { uri: 'file:///Users/a/clip.webm', src: 'vellis-asset://local/Users/a/clip.webm' };

/** 60 秒・1 秒 128KiB ほど(256KiB で 2 秒ぶん)。 */
const longFile = () => makeWebm({ clusters: 60, clusterSeconds: 1, clusterBytes: 128 * KIB });

// ---------------------------------------------------------------------------
// 偽の配信
// ---------------------------------------------------------------------------

let file: WebmFixture;
/** `load=` の付いた要求の範囲(出た順)。Range の無い要求は null。 */
let asked: ({ start: number; end: number } | null)[] = [];
/** 真なら、次からの範囲の要求に失敗で答える。 */
let failWith: string | null = null;

function serve(): void {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input instanceof Request ? input.url : input);
			if (!loadOf(url)) throw new TypeError('Failed to fetch');
			const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('Range') ?? '');
			if (!range) {
				asked.push(null);
				throw new TypeError('the whole file was asked for');
			}
			const start = Number(range[1]);
			const end = Math.min(Number(range[2]), file.bytes.length - 1);
			asked.push({ start, end });
			if (failWith !== null) return new Response(failWith, { status: 500 });
			return new Response(file.bytes.slice(start, end + 1), {
				status: 206,
				headers: { 'Content-Range': `bytes ${start}-${end}/${file.bytes.length}` },
			});
		}),
	);
}

// ---------------------------------------------------------------------------
// 偽の MediaSource
// ---------------------------------------------------------------------------

class FakeSourceBuffer extends EventTarget {
	updating = false;
	mode = 'segments';
	timestampOffset = 0;
	/** 足された範囲(ファイルのバイト位置)。`run`= 切れ目なく解析された続きの番号。 */
	appended: { start: number; end: number; run: number }[] = [];
	readonly #source: FakeMediaSource;
	#run = 0;
	/** 解析中の続きの終わり(次に来るはずのバイト位置)。null= 解析の状態が無い。 */
	#parsedTo: number | null = null;
	/** 捨てられた Cluster(先頭のバイト位置)と、そのときの続きの番号。そのあとの続きで足し直すまで、溜まっていない。 */
	#evicted = new Map<number, number>();
	/** 進行中の `appendBuffer` / `remove`。 */
	#job: { kind: 'append' | 'remove' } | null = null;
	constructor(source: FakeMediaSource) {
		super();
		this.#source = source;
	}
	#later(kind: 'append' | 'remove', change: () => void): void {
		if (this.updating || this.#source.readyState === 'closed') throw new DOMException('updating or closed', 'InvalidStateError');
		// 解析の状態はそのまま、開き直るだけ。
		if (this.#source.readyState === 'ended') this.#source.readyState = 'open';
		this.updating = true;
		const job = (this.#job = { kind });
		queueMicrotask(() => {
			if (this.#job !== job) return;
			this.#job = null;
			change();
			this.updating = false;
			this.dispatchEvent(new Event('update'));
			this.dispatchEvent(new Event('updateend'));
		});
	}
	appendBuffer(data: ArrayBuffer | ArrayBufferView): void {
		const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
		// 頭だけの塊(Cluster を含まない)は位置が分からない= 先頭。
		const start = offsetOf(bytes) ?? 0;
		this.#later('append', () => {
			if (bytes.length === 0) return;
			if (this.#parsedTo !== start) {
				const edges = [...file.clusters.map((c) => c.at), file.cuesAt, file.bytes.length];
				if (this.#parsedTo !== null && !edges.includes(this.#parsedTo)) return this.#source.fail(this);
				this.#run += 1;
			}
			this.#parsedTo = start + bytes.length;
			this.appended.push({ start, end: this.#parsedTo, run: this.#run });
		});
	}
	remove(): void {
		this.#later('remove', () => {});
	}
	abort(): void {
		if (this.#source.readyState !== 'open' || this.#job?.kind === 'remove') throw new DOMException('not open or removing', 'InvalidStateError');
		this.#parsedTo = null;
		if (!this.updating) return;
		this.#job = null;
		this.updating = false;
		queueMicrotask(() => {
			this.dispatchEvent(new Event('abort'));
			this.dispatchEvent(new Event('updateend'));
		});
	}
	/** WebKit が `[from, to)` 秒の控えを自分で捨てる(ManagedMediaSource)。 */
	evict(from: number, to: number): void {
		for (const { time, at } of file.clusters) if (time >= from && time < to) this.#evicted.set(at, this.#run);
	}
	/** 溜まった時間。1 つの続きの中で、先頭から終わりまで足された Cluster だけ(途中から足した分は、次の Cluster の先頭から)。 */
	get buffered(): TimeRanges {
		const ends = [...file.clusters.slice(1).map((c) => c.at), file.cuesAt ?? file.bytes.length];
		const step = file.clusters[1].time - file.clusters[0].time;
		const runs = new Map<number, { start: number; end: number }>();
		for (const { start, end, run } of this.appended) runs.set(run, { start: runs.get(run)?.start ?? start, end });
		const whole = file.clusters.filter((c, i) =>
			[...runs].some(([run, { start, end }]) => c.at >= start && ends[i] <= end && run > (this.#evicted.get(c.at) ?? 0)),
		);
		const ranges: [number, number][] = [];
		for (const { time } of whole) {
			const last = ranges.at(-1);
			if (last && Math.abs(last[1] - time) < 1e-6) last[1] = time + step;
			else ranges.push([time, time + step]);
		}
		return { length: ranges.length, start: (i: number) => ranges[i][0], end: (i: number) => ranges[i][1] };
	}
}

let sources: FakeMediaSource[] = [];
let supported = true;
class FakeMediaSource extends EventTarget {
	static isTypeSupported = (): boolean => supported;
	readyState = 'closed';
	duration = NaN;
	types: string[] = [];
	sourceBuffers: FakeSourceBuffer[] = [];
	#el: HTMLMediaElement | null = null;
	constructor() {
		super();
		sources.push(this);
	}
	attached(el: HTMLMediaElement): void {
		this.#el = el;
		queueMicrotask(() => {
			this.readyState = 'open';
			this.dispatchEvent(new Event('sourceopen'));
		});
	}
	addSourceBuffer(type: string): FakeSourceBuffer {
		if (this.readyState !== 'open') throw new DOMException('not open', 'InvalidStateError');
		this.types.push(type);
		const buffer = new FakeSourceBuffer(this);
		this.sourceBuffers.push(buffer);
		return buffer;
	}
	endOfStream(): void {
		if (this.readyState !== 'open' || this.sourceBuffers.some((b) => b.updating)) throw new DOMException('not open or updating', 'InvalidStateError');
		this.readyState = 'ended';
	}
	/** 壊れたデータ。閉じて、要素も `error` になる。 */
	fail(buffer: FakeSourceBuffer): void {
		this.readyState = 'closed';
		buffer.dispatchEvent(new Event('error'));
		this.#el?.dispatchEvent(new Event('error'));
	}
}
const srcObjects = new WeakMap<HTMLMediaElement, unknown>();

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

const video = () => document.querySelector<HTMLVideoElement>('video.video');
const message = () => document.querySelector('.video-placeholder .video-message')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;
const stopped = () => h.windowEmit.mock.calls.filter(([event]) => event === ASSET_LOAD_STOP_EVENT).map(([, p]) => p as { label: string; load: string });
const ranges = () => asked.filter((r) => r !== null);
/** 映像・音声の中身を読んだ範囲(Cues の読み取りを除く)。 */
const mediaRanges = () => ranges().filter((r) => r.start < (file.cuesAt ?? Infinity));

/** 要求が出なくなるまで待つ(0.3 秒のあいだ増えない)。 */
async function settle(): Promise<void> {
	let last = -1;
	while (asked.length !== last) {
		last = asked.length;
		await new Promise((r) => setTimeout(r, 300));
		await tick();
	}
}

async function open(props: Record<string, unknown> = REMOTE) {
	const view = render(VideoViewer, { props: props as never });
	await waitFor(() => expect(video(), 'the player is there').not.toBeNull(), { timeout: 3000 });
	const el = video()!;
	return { ...view, el, media: fakeMedia(el, { duration: file.duration }) };
}
async function streaming(props: Record<string, unknown> = REMOTE) {
	const opened = await open(props);
	await waitFor(() => expect(sources.at(-1)?.sourceBuffers).toHaveLength(1), { timeout: 3000 });
	await settle();
	return { ...opened, source: sources.at(-1)!, buffer: sources.at(-1)!.sourceBuffers[0] };
}
async function metadata(media: FakeMedia): Promise<void> {
	media.readyState = 4;
	await fireEvent(media.el, new Event('loadedmetadata'));
	await fireEvent(media.el, new Event('durationchange'));
	await tick();
}
async function progress(p: Partial<AssetLoadProgress> & { load: string }): Promise<void> {
	const payload: AssetLoadProgress = { read: 0, total: null, error: null, ...p };
	for (const handler of [...(h.handlers.get(ASSET_LOAD_PROGRESS_EVENT) ?? [])]) handler({ payload });
	await tick();
}

beforeEach(() => {
	h.handlers.clear();
	h.windowEmit.mockClear();
	file = longFile();
	asked = [];
	failWith = null;
	sources = [];
	supported = true;
	serve();
	vi.stubGlobal('MediaSource', FakeMediaSource);
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
	Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
		configurable: true,
		get(this: HTMLMediaElement) {
			return srcObjects.get(this) ?? null;
		},
		set(this: HTMLMediaElement, value: unknown) {
			srcObjects.set(this, value);
			if (value instanceof FakeMediaSource) value.attached(this);
		},
	});
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	Reflect.deleteProperty(HTMLMediaElement.prototype, 'srcObject');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------

describe('契約11 リモートの webm を、全部を読み終える前に出す', () => {
	it('MediaSource を srcObject で渡し、頭・Cues・10 秒ぶんだけを Range で読む。勝手に再生しない', async () => {
		const { el, media, source, buffer } = await streaming();
		expect(el.hasAttribute('src'), 'no src: WebKit would ask for the whole file').toBe(false);
		expect(el.srcObject).toBe(source);
		expect(source.types).toHaveLength(1);
		expect(source.types[0]).toMatch(/^video\/webm;\s*codecs="vp9,\s*opus"$/);
		expect(source.duration).toBeCloseTo(60, 3);

		expect(asked, 'every request has a Range').not.toContain(null);
		for (const { start, end } of mediaRanges()) expect(end - start + 1).toBeLessThanOrEqual(256 * KIB);
		expect(buffer.buffered.length).toBe(1);
		expect(buffer.buffered.start(0)).toBe(0);
		expect(buffer.buffered.end(0)).toBeGreaterThanOrEqual(8);
		expect(buffer.buffered.end(0), 'about 10 s ahead and no more').toBeLessThanOrEqual(15);

		await metadata(media);
		expect(statusText()).toBeNull();
		expect(message()).toBeNull();
		expect(document.querySelector('.video-controls')).not.toBeNull();
		expect(media.play).not.toHaveBeenCalled();
	});

	it('再生が進むと、続きを足す。同じところを 2 回読まない', async () => {
		const { media, buffer } = await streaming();
		await metadata(media);
		media.advanceTo(9);
		await waitFor(() => expect(buffer.buffered.end(0)).toBeGreaterThanOrEqual(17), { timeout: 3000 });
		await settle();
		expect(buffer.buffered.end(0)).toBeLessThanOrEqual(24);
		const parts = [...buffer.appended].sort((a, b) => a.start - b.start);
		for (let i = 1; i < parts.length; i++) expect(parts[i].start, 'nothing is appended twice').toBeGreaterThanOrEqual(parts[i - 1].end);
	});

	it('シークすると、行き先を含む Cluster の先頭から読む(間は読まない)', async () => {
		const { media, buffer } = await streaming();
		await metadata(media);
		await settle();
		const before = asked.length;
		media.el.currentTime = 40.5;
		await waitFor(() => expect(asked.length).toBeGreaterThan(before), { timeout: 3000 });
		await settle();
		const after = asked.slice(before).filter((r) => r !== null);
		expect(after[0].start).toBe(file.clusters[40].at);
		for (const { start } of after) expect(start, 'nothing before the target').toBeGreaterThanOrEqual(file.clusters[40].at);
		const last = buffer.buffered.length - 1;
		expect(buffer.buffered.start(last)).toBe(40);
		expect(buffer.buffered.end(last)).toBeGreaterThanOrEqual(48);
	});

	it('溜まっているところへのシークは、行き先まで飛んで読み直さない', async () => {
		const { media, buffer } = await streaming();
		await metadata(media);
		await settle();
		const read = Math.max(...buffer.appended.map((p) => p.end));
		const before = asked.length;
		media.el.currentTime = 5;
		await settle();
		for (const range of asked.slice(before)) expect(range!.start).toBeGreaterThanOrEqual(read);
	});
});

// レビューの指摘(2026-12-24・実機で確かめた原因): 終わりを告げたあとの別の場所へのシークで、前の続きの途中までの Cluster が残ったまま足され、
// プレーヤーが消えて「The codec may be unsupported」になった。どう直すかは固定しない(失敗しないこと・行き先が溜まることだけを見る)。
describe('契約11 webm の終わりの近くと、ほかの場所を行き来する', () => {
	/** `time` 秒を含む、溜まっているところの終わり(無ければ null)。 */
	function bufferedEnd(buffer: FakeSourceBuffer, time: number): number | null {
		const { buffered } = buffer;
		for (let i = 0; i < buffered.length; i++) if (buffered.start(i) <= time && time < buffered.end(i)) return buffered.end(i);
		return null;
	}
	/** 終わりの近く(末尾まで読む)→ 中ほど(続きが Cluster の途中で止まる)→ 溜まっている終わりの近くへ戻る(終わりを告げる)。 */
	async function backAtTheEnd() {
		const opened = await streaming();
		const { media, source, buffer } = opened;
		await metadata(media);
		media.el.currentTime = 57.5;
		await settle();
		expect(source.readyState, 'test setup: read to the end').toBe('ended');
		media.el.currentTime = 20;
		await settle();
		expect(bufferedEnd(buffer, 20), 'test setup: the middle is buffered').toBeGreaterThanOrEqual(28);
		expect(file.clusters.map((c) => c.at), 'test setup: it stopped inside a Cluster').not.toContain(buffer.appended.at(-1)!.end);
		media.el.currentTime = 57.5;
		await settle();
		expect(source.readyState, 'test setup: nothing more to read').toBe('ended');
		return opened;
	}

	it('溜まっていない別の場所へシークしても失敗せず、行き先から先が溜まる', async () => {
		const { el, media, source, buffer } = await backAtTheEnd();
		const before = asked.length;
		media.el.currentTime = 40.5;
		await settle();
		expect(message()).toBeNull();
		expect(video()).toBe(el);
		expect(source.readyState).not.toBe('closed');
		expect(bufferedEnd(buffer, 40.5)).toBeGreaterThanOrEqual(48);
		const after = asked.slice(before).filter((r) => r !== null);
		expect(after[0].start).toBe(file.clusters[40].at);
	});

	it('終わりまで再生しても失敗せず、終わったままになる', async () => {
		const { el, media, source, buffer } = await backAtTheEnd();
		for (const t of [58, 59, 59.9, 60]) {
			media.advanceTo(t);
			await tick();
		}
		await settle();
		expect(message()).toBeNull();
		expect(video()).toBe(el);
		expect(source.readyState, 'the element can say ended').toBe('ended');
		expect(bufferedEnd(buffer, 59.5)).toBe(60);

		// そのあとも、別の場所へシークできる。
		media.el.currentTime = 40.5;
		await settle();
		expect(message()).toBeNull();
		expect(bufferedEnd(buffer, 40.5)).toBeGreaterThanOrEqual(48);
	});

	describe('終わりを告げたあと、最後の Cue より後ろが控えから捨てられたとき', () => {
		/** 1 つの Cluster が 12 秒(最後の Cue は 48 秒)。40 秒から終わりまで溜まり、終わりを告げたところ。 */
		async function readToTheEnd() {
			file = makeWebm({ clusters: 5, clusterSeconds: 12, clusterBytes: 600 * KIB });
			const opened = await streaming();
			await metadata(opened.media);
			opened.media.el.currentTime = 40;
			await settle();
			expect(opened.source.readyState, 'test setup: read to the end').toBe('ended');
			expect(bufferedEnd(opened.buffer, 40), 'test setup').toBe(60);
			return opened;
		}

		it.each([
			['そこへシークする', (media: FakeMedia) => void (media.el.currentTime = 52), 52],
			['手前から再生していく', (media: FakeMedia) => [41, 44, 47].forEach((t) => media.advanceTo(t)), 47],
		])('%s: 読み直して、終わりまで溜まる', async (_name, go, now) => {
			const { media, source, buffer } = await readToTheEnd();
			buffer.evict(48, 60);
			expect(bufferedEnd(buffer, 52), 'test setup: thrown away').toBeNull();
			const before = asked.length;
			go(media);
			await settle();
			expect(asked.slice(before)[0]?.start, 'it is read again, from its Cluster').toBe(file.clusters[4].at);
			expect(bufferedEnd(buffer, now)).toBe(60);
			expect(source.readyState).toBe('ended');
			expect(message()).toBeNull();
		});

		it('捨てられていなければ、終わりに着いても読み直さない', async () => {
			const { media, source } = await readToTheEnd();
			const before = asked.length;
			for (const t of [47, 48, 55, 59.9, 60]) media.advanceTo(t);
			await settle();
			expect(asked).toHaveLength(before);
			expect(source.readyState).toBe('ended');
			expect(message()).toBeNull();
		});
	});

	it('中ほどの続きの中へ戻ったときも、切れ目なく溜まる', async () => {
		const { media, source, buffer } = await backAtTheEnd();
		media.el.currentTime = bufferedEnd(buffer, 20)! - 1.5;
		const now = media.el.currentTime;
		await settle();
		expect(message()).toBeNull();
		expect(source.readyState).not.toBe('closed');
		expect(bufferedEnd(buffer, now)).toBeGreaterThanOrEqual(now + 8);
	});
});

describe('AC-133-11 webm の待ち(契約12)', () => {
	it.each(['playing', 'canplay', 'seeked'])('要素の waiting で Buffering…、%s で消える。アプリは止めも再生もしない', async (event) => {
		const { media } = await streaming();
		await metadata(media);
		await settle();
		await fireEvent(media.el, new Event('waiting'));
		await tick();
		expect(statusText()).toBe('Buffering…');
		await fireEvent(media.el, new Event(event));
		await tick();
		expect(statusText()).toBeNull();
		expect(media.play).not.toHaveBeenCalled();
		expect(media.pause).not.toHaveBeenCalled();
	});
});

describe('契約11 少しずつ読めない webm は、全体を読む', () => {
	async function whole() {
		const { el, media } = await open();
		await waitFor(() => expect(video()?.getAttribute('src')).not.toBeNull(), { timeout: 3000 });
		const src = video()!.getAttribute('src')!;
		expect(src.startsWith(`${REMOTE.src}?load=`)).toBe(true);
		expect(video()!.srcObject).toBeNull();
		return { el, media, load: loadOf(src)! };
	}

	it.each([
		['Cues が無い', () => void (file = makeWebm({ clusters: 60, clusterSeconds: 1, clusterBytes: 128 * KIB, cues: false }))],
		['コーデックを再生できない', () => void (supported = false)],
		['MediaSource が無い', () => void vi.stubGlobal('MediaSource', undefined)],
	])('%s: 量を出し、メタデータが来たら消える', async (_name, arrange) => {
		arrange();
		const { load } = await whole();
		expect(statusText()).toMatch(/^Loading… clip\.webm/);
		await progress({ load, read: 12.3 * MB, total: 48 * MB });
		expect(statusText()).toBe('Loading… clip.webm · 12.3 MB of 48.0 MB');
		await progress({ load: 'someone-else', read: 1, total: 2 });
		expect(statusText()).toBe('Loading… clip.webm · 12.3 MB of 48.0 MB');
		await fireEvent(video()!, new Event('loadedmetadata'));
		await tick();
		expect(statusText()).toBeNull();
		expect(message()).toBeNull();
	});

	it('全体の読み取りが失敗したら、理由と Try Again', async () => {
		supported = false;
		const { load } = await whole();
		await progress({ load, read: MB, total: 48 * MB, error: 'The connection was lost.' });
		await waitFor(() => expect(message()).toContain('The connection was lost.'));
		expect(video()).toBeNull();
		expect(button('Try Again')).not.toBeNull();
	});
});

describe('契約5・9 webm の失敗と、やめる', () => {
	it('頭が読めないと、応答の本文の理由と Try Again。押すと読み直す', async () => {
		failWith = 'Permission denied.';
		render(VideoViewer, { props: REMOTE });
		await waitFor(() => expect(message()).toContain('Permission denied.'), { timeout: 3000 });
		expect(video()).toBeNull();
		failWith = null;
		await fireEvent.click(button('Try Again')!);
		await waitFor(() => expect(video()?.srcObject).toBeInstanceOf(FakeMediaSource), { timeout: 3000 });
		expect(message()).toBeNull();
	});

	it('途中で読めなくなっても、理由を出す', async () => {
		const { media } = await streaming();
		await metadata(media);
		await settle();
		failWith = 'The connection was lost.';
		media.el.currentTime = 40;
		await waitFor(() => expect(message()).toContain('The connection was lost.'), { timeout: 3000 });
		expect(button('Try Again')).not.toBeNull();
	});

	it('閉じる・替えると、やめる知らせを出し、続きを読まない', async () => {
		const { media, rerender, unmount } = await streaming();
		await metadata(media);
		const loads = () =>
			(vi.mocked(fetch).mock.calls as [unknown][]).map(([url]) => ({ url: String(url), load: loadOf(String(url)) })).filter((c) => c.load !== null);
		const first = loads()[0];
		expect(new Set(loads().map((c) => c.load)).size, 'one id for one read').toBe(1);

		await rerender(REMOTE_2);
		await waitFor(() => expect(loads().some((c) => c.url.startsWith(REMOTE_2.src))).toBe(true), { timeout: 3000 });
		expect(stopped()).toContainEqual({ label: 'main', load: first.load });
		const ofFirst = loads().filter((c) => c.load === first.load).length;
		media.advanceTo(9);
		await settle();
		expect(loads().filter((c) => c.load === first.load), 'the first file is read no more').toHaveLength(ofFirst);

		const second = loads().at(-1)!.load!;
		expect(second).not.toBe(first.load);
		unmount();
		await settle();
		const total = asked.length;
		expect(stopped()).toContainEqual({ label: 'main', load: second });
		await new Promise((r) => setTimeout(r, 400));
		expect(asked).toHaveLength(total);
	});
});

describe('AC-133-12 手元の webm は今のまま', () => {
	it('src をそのまま渡し、MediaSource も Range の読み取りも使わない', async () => {
		render(VideoViewer, { props: LOCAL });
		expect(video()?.getAttribute('src'), 'at once').toBe(LOCAL.src);
		await settle();
		expect(sources).toEqual([]);
		expect(asked).toEqual([]);
		expect(statusText()).toBeNull();
	});
});
