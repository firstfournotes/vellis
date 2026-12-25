/**
 * 要件133 ステージ2(周回B)の受け入れテスト(docs/requirements/req-133.md)— リモートの動画・音声の波形とスペクトル(契約14)。
 * VideoViewer と AudioViewer を JSDOM に単体マウントする。
 *
 * - AC-133-10: 読む量が 50MB 以下なら自動で作る。超えると帯に `Load waveform (180 MB)` のボタンが出て、押すまで本体を読まない
 * - AC-133-3: 波形とスペクトルが同じものを読むとき、1 回だけ読む(wav は command が 2 つなので、Rust の側= acceptance_req133c_sshd.rs が見る)
 * - 契約5: 閉じた・替えた → 読みかけの波形をやめる知らせを出す
 * - 上限(256MiB・512MiB)は今のまま・AC-133-12: 手元のファイルは今のまま
 *
 * ## 確定契約(implementer はこれに従う。Rust の側は src-tauri/tests/acceptance_req133c_sshd.rs の先頭)
 * - 境目は 50 * 1024 * 1024 バイト(ちょうどは自動)。量の書き方は PDF の確かめ(pdf-viewing.ts)と同じ: MB = 2 ** 20・切り上げの整数
 * - mp4・mov(音声の取り出し)・wav: `invoke(command, { uri, load, limit: 52428800 })`。ボタンを押したあとは `limit: null`。
 *   `load` は `newLoadId()` で作る、波形の読み取りの id(プレーヤーの id とは別)。`needs-confirm:<バイト数>` で断られたらボタンを出す。
 *   wav の波形= `analyze_wav_waveform`、wav のスペクトルと動画の音声= `extract_waveform_audio`(今と同じ)
 * - webm・mp3・m4a: 先に大きさだけを聞く= `fetch(<vellis-asset の URL>, { headers: { Range: 'bytes=0-0' } })`(id を付けない)の `Content-Range`。
 *   本体は `fetch(<vellis-asset の URL>?waveform=<id>)`(Range なし)を、波形とスペクトルで 1 回。
 *   512MiB を超えると分かったら、ボタンを出さず、読まずに今の `too-large` の文
 * - 波形の読み取りのやめる知らせ= `stopAssetLoad(<波形の id>)`。読み終えたもの・始めていないものには出さない
 * - DOM: 波形の帯(`.video-waveform`・`.audio-waveform`)とスペクトルの帯(`[data-testid="audio-spectrum"]`)に `<button type="button">`、
 *   文はどちらも `Load waveform (180 MB)`。ボタンがある間 `.waveform-note`・`.spectrum-note` は出さない。どちらを押しても両方を作る
 *   (読むものが同じ)。ボタンを押しても帯のシークは起きない。押したことは、そのファイルを開いている間だけ覚える
 * - 手元のファイルの呼び方は変えない: `invoke(command, { uri })`・`fetch(<URL>)`(引数 1 つ)
 *
 * ## 判定しないもの
 * - ボタンの見た目・帯が低いときの収まり(試用での確認項目)・再生と波形の順番(Rust の側)
 *
 * ## 赤の源
 * ssh の帯は「The waveform is not available for remote files」のままなので、できた波形・ボタンを待つ所で赤。「手元」は今の動きの守り(実装前から緑)。
 *
 * ## 判断の記録(test-writer 2026-12-24)
 * - どちらの帯のボタンも両方を作る: 同じバイトを読むので、2 回押させても減る転送がない
 * - スペクトルの帯のボタンも `Load waveform (…)`: 契約14 の文をそのまま使う(別の文を作らない)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { tick } from 'svelte';

const h = vi.hoisted(() => ({
	invoke: vi.fn(),
	windowEmit: vi.fn(async (_event: string, _payload?: unknown) => undefined),
}));
vi.mock('$lib/ipc', () => ({ invoke: h.invoke }));
vi.mock('$lib/events', () => ({ listen: async () => () => {} }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: 'main', emit: h.windowEmit }) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn(async () => undefined) }));

import { ASSET_LOAD_STOP_EVENT } from '$lib/asset-load';
import { applySpectrumShown, setSpectrumAvailable } from '$lib/spectrum-visibility';
import { ImmediateResizeObserver, fakeMedia, loadOf } from './__fixtures__/req133-media';
import AudioViewer from './AudioViewer.svelte';
import VideoViewer from './VideoViewer.svelte';

const MB = 1024 * 1024;
const LIMIT = 50 * MB;

const remote = (name: string) => ({
	uri: `ssh://alice@build-box:22/srv/${name}`,
	src: `vellis-asset://ssh/alice@build-box:22/srv/${name}`,
});
const local = (name: string) => ({ uri: `file:///Users/a/${name}`, src: `vellis-asset://local/Users/a/${name}` });
const isVideo = (name: string) => /\.(mp4|mov|webm)$/i.test(name);

/** 本体を fetch で読むもの。 */
const FETCHED = ['clip.webm', 'take.mp3', 'take.m4a'];
/** command が読むもの。 */
const COMMANDS = ['clip.mp4', 'clip.mov', 'take.wav'];
const ALL = [...COMMANDS, ...FETCHED];

// ---------------------------------------------------------------------------
// 偽の読み取り(command と fetch)
// ---------------------------------------------------------------------------

/** 読む量(動画は音声の分、ほかはファイルの大きさ)。 */
let size = MB;
/** URL ごとの大きさ(無ければ `size`)と、大きさの問い合わせを止めておくもの。 */
let sizes = new Map<string, number>();
let probeGates = new Map<string, Promise<void>>();
/** 本体の読み取りに、量のほかに起きること。文字列= command がその理由で断る・fetch が 500 を返す。 */
let refusal: string | null = null;
/** 本体の読み取りを止めておく(null= すぐ答える)。 */
let gate: Promise<void> | null = null;

type Read = { how: 'command' | 'fetch'; what: string; id: string | null; limit?: unknown };
/** 本体の読み取り(始まった順)。境目で断った command は入れない。 */
let reads: Read[] = [];
/** 波形のための command の引数(断ったものも)。 */
let asked: { command: string; args: Record<string, unknown> }[] = [];
/** id の無い、Range の付いた fetch(大きさを聞く)。 */
let probes: { url: string; range: string }[] = [];
/** どれにも当たらない fetch。 */
let others: string[] = [];

const waveformIdOf = (url: string): string | null => /[?&]waveform=([^&]+)/.exec(url)?.[1] ?? null;

/** `analyze_wav_waveform` の raw 応答(2ch・標本あり。acceptance_req50.rs のレイアウト)。 */
function wavAnalysis(): ArrayBuffer {
	const frames = 16;
	const buffer = new ArrayBuffer(32 + 2 * frames * 4 + 2 * 8);
	const view = new DataView(buffer);
	[2, 8000, frames, 512, 1, 1].forEach((v, i) => view.setUint32(i * 4, v, true));
	view.setFloat64(24, 10, true);
	for (let i = 0; i < 2 * frames; i++) view.setFloat32(32 + i * 4, ((i % 4) - 2) / 4, true);
	for (let i = 0; i < 4; i++) view.setFloat32(32 + 2 * frames * 4 + i * 4, i % 2 ? 0.25 : -0.5, true);
	return buffer;
}

async function answerCommand(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
	if (command !== 'extract_waveform_audio' && command !== 'analyze_wav_waveform') return null;
	asked.push({ command, args });
	// Tauri は Rust の Err(String) を文字列のまま投げる。
	if (refusal !== null) throw refusal;
	if (typeof args.limit === 'number' && size > args.limit) throw `needs-confirm:${size}`;
	reads.push({ how: 'command', what: command, id: (args.load as string | undefined) ?? null, limit: args.limit });
	await gate;
	return command === 'analyze_wav_waveform' ? wavAnalysis() : new ArrayBuffer(64);
}

async function answerFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
	const url = String(input instanceof Request ? input.url : input);
	const range = new Headers(init?.headers).get('Range');
	const id = waveformIdOf(url);
	if (id === null && loadOf(url) === null && range !== null) {
		probes.push({ url, range });
		if (refusal !== null) return new Response(refusal, { status: 500 });
		await probeGates.get(url);
		return new Response(new Uint8Array(1), { status: 206, headers: { 'Content-Range': `bytes 0-0/${sizes.get(url) ?? size}` } });
	}
	if ((id !== null || url.startsWith('vellis-asset://local/')) && range === null) {
		reads.push({ how: 'fetch', what: url, id });
		await gate;
		return new Response(new Uint8Array(64));
	}
	others.push(url);
	throw new TypeError('Failed to fetch');
}

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

const media = () => document.querySelector<HTMLMediaElement>('video.video, audio');
const waveformBand = () => document.querySelector<HTMLElement>('.video-waveform, .audio-waveform')!;
const spectrumBand = () => document.querySelector<HTMLElement>('[data-testid="audio-spectrum"]');
const BANDS = [
	['波形', waveformBand],
	['スペクトル', spectrumBand],
] as const;
const buttonIn = (band: HTMLElement | null) => band?.querySelector<HTMLButtonElement>('button') ?? null;
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
/** 帯ごとの、ボタンの文・知らせの文・レーンのラベル。 */
const bands = () => ({
	waveform: {
		button: textOf(buttonIn(waveformBand())),
		note: textOf(document.querySelector('.waveform-note')),
		lanes: Array.from(document.querySelectorAll('.waveform-lane-label')).map(textOf),
	},
	spectrum: {
		button: textOf(buttonIn(spectrumBand())),
		note: textOf(document.querySelector('.spectrum-note')),
		lanes: Array.from(document.querySelectorAll('.spectrum-lane-label')).map(textOf),
	},
});
const READY = { button: null, note: null, lanes: ['L', 'R'] };
const asking = (label: string) => ({ button: label, note: null, lanes: [] });

const stopped = () =>
	h.windowEmit.mock.calls.filter(([event]) => event === ASSET_LOAD_STOP_EVENT).map(([, p]) => p as { label: string; load: string });
/** 使った波形の id(重なりを除く)。 */
const waveformIds = () => [...new Set(reads.map((r) => r.id))];

async function settle(): Promise<void> {
	for (let i = 0; i < 12; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await tick();
	}
}

async function metadata(): Promise<ReturnType<typeof fakeMedia>> {
	const el = media();
	expect(el, 'the player is there').not.toBeNull();
	const fake = fakeMedia(el!, { duration: 10, readyState: 4 });
	await fireEvent(el!, new Event('loadedmetadata'));
	await fireEvent(el!, new Event('durationchange'));
	await settle();
	return fake;
}
/** 開いて、メタデータまで読めたところ。 */
async function open(name: string, props: { uri: string; src: string } = remote(name)) {
	const view = isVideo(name) ? render(VideoViewer, { props }) : render(AudioViewer, { props });
	await settle();
	return { ...view, media: await metadata() };
}

beforeEach(() => {
	localStorage.clear();
	size = MB;
	sizes = new Map();
	probeGates = new Map();
	refusal = null;
	gate = null;
	reads = [];
	asked = [];
	probes = [];
	others = [];
	h.windowEmit.mockClear();
	h.invoke.mockReset();
	h.invoke.mockImplementation(answerCommand);
	setSpectrumAvailable(false);
	applySpectrumShown(true);
	vi.stubGlobal('fetch', vi.fn(answerFetch));
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	// webm は全体を読む再生(`<video src>`)にして、プレーヤーの fetch を出さない。
	vi.stubGlobal('MediaSource', undefined);
	class FakeOfflineAudioContext {
		sampleRate: number;
		constructor(...args: unknown[]) {
			this.sampleRate = typeof args[0] === 'object' ? (args[0] as { sampleRate: number }).sampleRate : (args[2] as number);
		}
		async decodeAudioData(): Promise<unknown> {
			const channel = new Float32Array(this.sampleRate).map((_, i) => Math.sin(i / 4));
			return { numberOfChannels: 2, length: channel.length, sampleRate: this.sampleRate, getChannelData: () => channel };
		}
	}
	vi.stubGlobal('OfflineAudioContext', FakeOfflineAudioContext);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 320 });
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// AC-133-10 — 自動か、ボタンか
// ---------------------------------------------------------------------------

describe('AC-133-10 50MB までは、開いたときに自動で作る', () => {
	it.each(ALL)('%s: ちょうど 50MB で、波形とスペクトルが出る。本体を読むのは 1 回', async (name) => {
		size = LIMIT;
		await open(name);
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: READY, spectrum: READY }));
		await settle();

		const { uri, src } = remote(name);
		if (name === 'take.wav') {
			expect(reads.map((r) => r.what).sort()).toEqual(['analyze_wav_waveform', 'extract_waveform_audio']);
		} else {
			expect(reads).toHaveLength(1);
		}
		for (const { how, what, id } of reads) {
			expect(id, 'it can be stopped').toMatch(/^[A-Za-z0-9_-]+$/);
			expect(id, 'not the id of the player').not.toBe(loadOf(media()!.getAttribute('src')));
			if (how === 'fetch') expect(what).toBe(`${src}?waveform=${id}`);
		}
		for (const { args } of asked) expect(args).toEqual({ uri, load: expect.any(String), limit: LIMIT });
		expect(others).toEqual([]);
	});
});

describe('AC-133-10 50MB を超えると、量つきのボタンが出て、押すまで読まない', () => {
	it.each(ALL.flatMap((name) => [[name, LIMIT + 1, 'Load waveform (51 MB)'], [name, 180 * MB, 'Load waveform (180 MB)']] as const))(
		'%s(%i バイト): %s',
		async (name, bytes, label) => {
			size = bytes;
			const { media: player } = await open(name);
			await vi.waitFor(() => expect(bands()).toEqual({ waveform: asking(label), spectrum: asking(label) }));
			for (const [, band] of BANDS) expect(buttonIn(band())!.type).toBe('button');

			// 再生・シークをしても読まない。
			await player.el.play();
			player.advanceTo(3);
			player.el.currentTime = 5;
			await settle();
			expect(reads, 'nothing of it is read before the press').toEqual([]);
			expect(others).toEqual([]);
			for (const { url, range } of probes) expect([url, range]).toEqual([remote(name).src, 'bytes=0-0']);
			expect(bands()).toEqual({ waveform: asking(label), spectrum: asking(label) });
		},
	);

	it.each(ALL.flatMap((name) => BANDS.map(([which, band]) => [name, which, band] as const)))(
		'%s: %s の帯のボタンを押すと、両方を作る。シークはしない',
		async (name, _which, band) => {
			size = 180 * MB;
			const { media: player } = await open(name);
			await vi.waitFor(() => expect(buttonIn(band())).not.toBeNull());
			const before = [...player.assigned];
			let release = () => {};
			gate = new Promise((r) => (release = r));

			await fireEvent.click(buttonIn(band())!);
			await settle();
			const meanwhile = bands();
			for (const { button, note } of [meanwhile.waveform, meanwhile.spectrum]) {
				expect(button, 'it cannot be pressed twice').toBeNull();
				expect(note).toBe('Analyzing audio…');
			}
			release();
			await vi.waitFor(() => expect(bands()).toEqual({ waveform: READY, spectrum: READY }));

			expect(player.assigned, 'the press does not seek').toEqual(before);
			expect(player.play).not.toHaveBeenCalled();
			expect(reads).toHaveLength(name === 'take.wav' ? 2 : 1);
			for (const read of reads) {
				expect(read.id).toMatch(/^[A-Za-z0-9_-]+$/);
				if (read.how === 'command') expect(read.limit ?? null, 'no limit after the press').toBeNull();
			}
		},
	);

	it.each(['clip.mp4', 'take.wav', 'take.mp3'])('%s: スペクトルを隠していれば波形の帯だけ。押したあとに出したスペクトルは、もう聞かない', async (name) => {
		applySpectrumShown(false);
		size = 180 * MB;
		await open(name);
		await vi.waitFor(() => expect(bands().waveform).toEqual(asking('Load waveform (180 MB)')));
		expect(spectrumBand()).toBeNull();
		await fireEvent.click(buttonIn(waveformBand())!);
		await vi.waitFor(() => expect(bands().waveform).toEqual(READY));
		applySpectrumShown(true);
		await vi.waitFor(() => expect(bands().spectrum).toEqual(READY));
		expect(bands().waveform).toEqual(READY);
	});

	it.each([['clip.mp4', 'other.mov'], ['take.mp3', 'other.m4a'], ['take.wav', 'other.wav']])(
		'%s で押しても、次に開いた %s では、また聞く',
		async (name, next) => {
			size = 180 * MB;
			const { rerender } = await open(name);
			await vi.waitFor(() => expect(buttonIn(waveformBand())).not.toBeNull());
			await fireEvent.click(buttonIn(waveformBand())!);
			await vi.waitFor(() => expect(bands().waveform).toEqual(READY));

			reads = [];
			size = 90 * MB;
			await rerender(remote(next));
			await settle();
			await metadata();
			const label = 'Load waveform (90 MB)';
			await vi.waitFor(() => expect(bands()).toEqual({ waveform: asking(label), spectrum: asking(label) }));
			expect(reads).toEqual([]);
		},
	);
});

// レビューの指摘(2026-12-24)。
describe('契約5・14 大きさを聞いている間に別のファイルへ替えると、前のファイルの答えは捨てる', () => {
	const PAIRS = [['take.mp3', 'other.m4a'], ['clip.webm', 'other.webm'], ['clip.webm', 'other.mp4']] as const;

	/** `name`(`bytes`)の大きさの答えが来ないうちに `next`(90MB)へ替え、`next` のボタンが出たところ。`answer`= 前の答えが来る。 */
	async function switched(name: string, bytes: number, next: string) {
		const { src } = remote(name);
		let answer = () => {};
		probeGates.set(src, new Promise((r) => (answer = r)));
		sizes.set(src, bytes);
		size = 90 * MB;
		const { rerender } = await open(name);
		expect(probes.map((p) => p.url), 'test setup: its size is being asked').toContain(src);
		await rerender(remote(next));
		await settle();
		await metadata();
		const label = 'Load waveform (90 MB)';
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: asking(label), spectrum: asking(label) }));
		expect(reads).toEqual([]);
		return {
			label,
			answer: async () => {
				answer();
				await settle();
			},
		};
	}

	it.each(PAIRS)('%s(180MB)→ %s(90MB): ボタンの大きさは今のファイルのまま', async (name, next) => {
		const { label, answer } = await switched(name, 180 * MB, next);
		await answer();
		expect(bands()).toEqual({ waveform: asking(label), spectrum: asking(label) });
		expect(reads).toEqual([]);
	});

	it.each(PAIRS)('%s(10MB)→ %s(90MB): 聞かずに読める大きさでも、前のファイルを読まない', async (name, next) => {
		const { label, answer } = await switched(name, 10 * MB, next);
		await answer();
		expect(reads).toEqual([]);
		expect(bands()).toEqual({ waveform: asking(label), spectrum: asking(label) });
	});

	it.each(PAIRS)('%s(180MB)→ %s(90MB)のボタンを押したあと: 読むのは今のファイルだけ', async (name, next) => {
		const { answer } = await switched(name, 180 * MB, next);
		await fireEvent.click(buttonIn(waveformBand())!);
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: READY, spectrum: READY }));
		await answer();
		expect(reads.filter((r) => r.what.startsWith(remote(name).src))).toEqual([]);
		expect(reads).toHaveLength(1);
		expect(bands()).toEqual({ waveform: READY, spectrum: READY });
	});
});

// ---------------------------------------------------------------------------
// 上限と、読めないとき
// ---------------------------------------------------------------------------

describe('契約14 上限(256MiB・512MiB)と、読めないときの文は今のまま', () => {
	it.each(FETCHED)('%s: ちょうど 512MB はボタン。超えると、読まずに大きすぎると出す', async (name) => {
		size = 512 * MB;
		const view = await open(name);
		await vi.waitFor(() => expect(bands().waveform).toEqual(asking('Load waveform (512 MB)')));
		view.unmount();

		size = 512 * MB + 1;
		await open(name);
		const tooLarge = { button: null, note: 'The file is too large to build a waveform', lanes: [] };
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: tooLarge, spectrum: tooLarge }));
		expect(reads).toEqual([]);
	});

	it.each([
		['clip.mp4', 'too-large', 'The file is too large to build a waveform'],
		['clip.mov', 'no-audio', 'This video has no audio track'],
		['clip.mp4', 'unsupported-codec', 'Waveforms are not available for this audio codec'],
		['clip.mp4', 'unreadable', 'Could not read the audio'],
		['take.wav', 'unreadable', 'Could not read this audio'],
		['take.mp3', 'Permission denied.', 'Could not read this audio'],
		['clip.webm', 'Permission denied.', 'Could not read the audio'],
	])('%s が %s: 帯に理由を出し、ボタンは出さない。プレーヤーはそのまま', async (name, reason, note) => {
		refusal = reason;
		await open(name);
		const degraded = { button: null, note, lanes: [] };
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: degraded, spectrum: degraded }));
		expect(reads).toEqual([]);
		expect(media()).not.toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約5 — やめる
// ---------------------------------------------------------------------------

describe('契約5 閉じる・替えると、読みかけの波形をやめる', () => {
	it.each(ALL.flatMap((name) => [[name, '閉じる'], [name, '替える']] as const))('%s を読んでいる間に%s', async (name, how) => {
		gate = new Promise(() => {});
		const { rerender, unmount } = await open(name);
		await vi.waitFor(() => expect(reads.length).toBeGreaterThan(0));
		await settle();
		const ids = waveformIds();
		const stoppedIds = () => stopped().map((s) => s.load);
		for (const id of ids) expect(stoppedIds()).not.toContain(id);

		if (how === '閉じる') unmount();
		else await rerender(remote(isVideo(name) ? 'other.mp4' : 'other.mp3'));
		await settle();
		for (const id of ids) expect(stopped()).toContainEqual({ label: 'main', load: id });
	});

	it.each(ALL)('%s: 読み終えた波形には、やめる知らせを出さない', async (name) => {
		const { unmount } = await open(name);
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: READY, spectrum: READY }));
		await settle();
		const player = loadOf(media()!.getAttribute('src'));
		unmount();
		await settle();
		expect(stopped()).toEqual([{ label: 'main', load: player }]);
	});
});

// ---------------------------------------------------------------------------
// AC-133-12 — 手元のファイル
// ---------------------------------------------------------------------------

describe('AC-133-12 手元のファイルは今のまま', () => {
	it.each(ALL)('%s: 大きくても聞かずに、今の呼び方で作る', async (name) => {
		size = 180 * MB;
		const props = local(name);
		const { unmount } = await open(name, props);
		await vi.waitFor(() => expect(bands()).toEqual({ waveform: READY, spectrum: READY }));
		for (const { args } of asked) expect(args).toEqual({ uri: props.uri });
		for (const read of reads.filter((r) => r.how === 'fetch')) expect(read.what).toBe(props.src);
		expect(probes).toEqual([]);
		expect(others).toEqual([]);
		unmount();
		await settle();
		expect(stopped()).toEqual([]);
	});
});
