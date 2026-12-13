/**
 * 要件101 の受け入れテスト(正本 docs/requirements/req-101.md)— 動画と音声の操作部を案C の形に(jsdom の側)
 *
 * 作りの取り決め(loop-item・テストと実装の約束):
 * - 列 `.video-buttons` / `.audio-buttons` の直下に組 `.controls-left` / `.controls-center` / `.controls-right`
 * - 左と右の組のボタンの中身= `<svg class="ui-icon"><use href="#i-…">`(Icon.svelte)と `<span class="control-label">文字</span>`。
 *   文字がボタンの名前(− は U+2212)。title は今のまま(音声の秒の送りは新しい title)。
 *   波形のズームの 3 つだけは、名前が aria-label(`Zoom In Waveform` など)で、文字は `Zoom In`・`Zoom Out`・`Fit All`(要件105)
 * - アイコン: −10 fr / −5 s = i-skip-back・−1 fr / −1 s = i-step-back・Play = i-play・Pause = i-pause・
 *   +1 fr / +1 s = i-step-fwd・+10 fr / +5 s = i-skip-fwd・Mute = i-volume・Muted = i-volume-x・波形の全体表示 = i-fit
 * - 波形のズームの 3 つは右の組(`.controls-right`)の中の `.waveform-zoom` に置き、速度のボタンの左に並べる。帯
 *   (`.video-waveform` / `.audio-waveform`)の中には置かない。名前と title は今のまま。元に戻すボタンは `1×` をやめて i-fit
 *   (要件105 で改めた: 要件101 では帯の右上に置き、小さな名前 `.waveform-zoom-name`「Waveform」を添えていた。下の「要件105 で改めた所」)
 * - 狭いとき: 列の幅(bind:clientWidth)が `mediaControlsCompact(width)`($lib/media-controls)で true なら列に class `compact`
 *
 * ## AC との対応(このファイルが見るもの)
 * - AC-101-1  動画の 3 組と順(左= −10 fr・−1 fr・Play・+1 fr・+10 fr/中央=位置の表示/右= ズームの 3 つ・Speed・Mute)・
 *   索引なしは左が Play だけ。
 *   左の組を押すとコマが動く(働きは今のまま)。**左寄せ・中央・右寄せの位置は jsdom で測れないので実機のゲート(AC-101-8)**。
 *   CSS の器は src/lib/media-controls-source.req101.acceptance.test.ts
 * - AC-101-2  左右の組のボタンが `<use href="#i-…">` と `.control-label` の文字を持ち、文字=名前・アイコンは取り決めのもの・
 *   title は今のまま・再生中は Pause・消音中は Muted(aria-pressed)。**丸い形と地の色の computed は実機のゲート**
 *   (ソースの検査は media-controls-source.req101)
 * - AC-101-3  ズームの 3 つが右の組の中の `.waveform-zoom` にあり、速度より左・帯の中に無い(要件105 で置き場を改めた)・
 *   名前と title は今のまま・元に戻すに `1×` が無い・押してもシークが起きない・押すとズームは効く(窓指標が出て消える)
 * - AC-101-4  音声の 3 組(左= −5 s・−1 s・Play・+1 s・+5 s)・押すと currentTime が −5/−1/+1/+5 秒動き 0 と尺で止まる・
 *   ズームの 3 つは右の組の中の `.waveform-zoom`(同上)
 * - AC-101-5  列の幅が境より狭いと列に `compact`・名前は変わらない(文字は DOM に残る)・広いと付かない。
 *   **文字が見えなくなること(computed)・1 行のままは実機のゲート**(CSS の形は media-controls-source.req101)
 *
 * ## スタブ(VideoViewer.waveform-axis / AudioViewer.wiring / ui-language の家風)
 * ResizeObserver 即発火版・clientWidth の getter(列= `rowWidth`、ほか 320)・getContext の null spy・fetch 失敗・
 * $lib/ipc のモック(`get_video_frame_index` が 30fps × 1800 フレームの索引)・play/pause の spy・
 * `<video>` / `<audio>` の currentTime / duration / paused を要素に被せる。canvas の rect は実機に似せて被せる
 * (rect が 0 のままだとシークが起きても値が変わらず、「起きない」を偶然で緑にするため)
 *
 * 実装前の見立て(赤の理由): 3 つの組の class が無い・フレーム送りの名前が −10 / −1 / +1 / +10・ボタンにアイコンと
 * `.control-label` が無い・ズームの 3 つが列の中・元に戻すが `1×`・音声に秒の送りのボタンが無い・
 * `$lib/media-controls` が無い(compact のケース)。
 *
 * ## 要件105 で改めた所(2026-12-11 由谷承認・docs/requirements/req-105.md「要件側更新の承認」の 1)
 * 要件105 契約2 で、波形のズームの 3 つを帯の右上から下の列の右の組(速度の左)へ移し、小さな名前「Waveform」を消した。
 * 足した分と置き場の向きだけを書き換え、振る舞いの判定(押すとズームする・シークしない・名前と title)はそのまま残す:
 * - 右の組のボタンの並び(動画の索引あり・索引なし・音声の 3 か所): `1× Speed`・`Mute` → ズームの 3 つ・`1× Speed`・`Mute`
 * - ズームの置き場(動画・音声): 「帯の中の `.waveform-zoom` にあり列に無い」→「右の組の中の `.waveform-zoom` にあり、
 *   速度より左・帯の中に無い」
 * - 小さな名前 `.waveform-zoom-name`「Waveform」の判定(動画・音声の 2 行ずつ)は、名前が無くなるので削った
 * - 押してもシークしない判定は、器を取る所だけ右の組に変えた(番兵・窓指標・帯のクリックの判定は元のまま)
 * ズームの文字(Zoom In・Zoom Out・Fit All)・区切り・帯に名前が残っていないことは `media-controls.req105.wiring.test.ts` が見る。
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import VideoViewer from './VideoViewer.svelte';
import AudioViewer from './AudioViewer.svelte';
import { invoke } from '$lib/ipc';
import { SEEK_THUMB_INSET_PX } from '$lib/waveform-zoom';
import { frameIndexFromPayload, frameNumberForMediaTime } from '$lib/video-frame';

vi.mock('$lib/ipc', () => ({
	invoke: vi.fn(async () => null),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined),
}));

const invokeMock = invoke as unknown as Mock<(cmd: string, args?: unknown) => Promise<unknown>>;

/** observe された要素を microtask で1回だけ通知する即発火 ResizeObserver。 */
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

const VIDEO_PROPS = {
	uri: 'file:///Users/a/movies/clip.mp4',
	src: 'vellis-asset://local/Users/a/movies/clip.mp4',
};
const AUDIO_PROPS = {
	uri: 'file:///Users/a/music/take.wav',
	src: 'vellis-asset://local/Users/a/music/take.wav',
};

/** 横軸(帯・canvas)の幅= clientWidth の stub の既定。 */
const AXIS_WIDTH = 320;
/** 帯の左右の余白(要件#41 追補g)。 */
const m = SEEK_THUMB_INSET_PX - 1;
/** クリックの前に置く番兵(どの期待値とも一致しない値)。 */
const SENTINEL = 33.3;

/** 30fps × 1800 フレーム=尺 60 秒の CFR 索引(`get_video_frame_index` の応答)。 */
const FRAME_INDEX_PAYLOAD = {
	timescale: 30,
	sampleTimes: Array.from({ length: 1800 }, (_, i) => i),
	duration: 1800,
	fpsNum: 30,
	fpsDen: 1,
	isCfr: true,
};
const INDEX = frameIndexFromPayload(FRAME_INDEX_PAYLOAD)!;

/** 列(.video-buttons / .audio-buttons)の clientWidth。既定は十分に広い。 */
let rowWidth = 4000;

function rectOf(left: number, width: number): DOMRect {
	return {
		left,
		top: 0,
		right: left + width,
		bottom: 240,
		width,
		height: 240,
		x: left,
		y: 0,
		toJSON: () => ({}),
	} as DOMRect;
}

beforeEach(() => {
	rowWidth = 4000;
	invokeMock.mockReset();
	invokeMock.mockImplementation(async () => null);
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		}),
	);
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
	vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => undefined);
	vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
	Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
		configurable: true,
		get(this: HTMLElement) {
			const list = this.classList;
			if (list?.contains('video-buttons') || list?.contains('audio-buttons')) return rowWidth;
			return AXIS_WIDTH;
		},
	});
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** 本物のクリックに近い順(pointerdown → mousedown → pointerup → mouseup → click)で押す。 */
async function press(el: HTMLElement): Promise<void> {
	await fireEvent.pointerDown(el, { button: 0 });
	await fireEvent.mouseDown(el, { button: 0 });
	await fireEvent.pointerUp(el, { button: 0 });
	await fireEvent.mouseUp(el, { button: 0 });
	await fireEvent.click(el, { button: 0 });
}

function row(kind: 'video' | 'audio'): HTMLElement {
	const el = document.querySelector(`.${kind}-buttons`) as HTMLElement | null;
	expect(el, `.${kind}-buttons(ボタンの列)があること`).not.toBeNull();
	return el!;
}

/** 列の直下の組。直下にちょうど 1 つあることも見る。 */
function group(kind: 'video' | 'audio', side: 'left' | 'center' | 'right'): HTMLElement {
	const found = Array.from(row(kind).children).filter((c) => c.classList.contains(`controls-${side}`));
	expect(found.length, `.${kind}-buttons の直下の .controls-${side} はちょうど 1 つ`).toBe(1);
	return found[0] as HTMLElement;
}

/** 組の中のボタンを、名前で引いて DOM の順と一致することまで見る。 */
function expectButtonsInOrder(container: HTMLElement, names: string[]): HTMLButtonElement[] {
	const byName = names.map((name) => within(container).getByRole('button', { name }) as HTMLButtonElement);
	const all = within(container).getAllByRole('button');
	expect(all, `組の中のボタンは ${names.join('・')} の順でこれだけ`).toEqual(byName);
	return byName;
}

/** ボタンの中の sprite のアイコン名(`#i-…`)。 */
function iconOf(button: HTMLElement): string | null {
	const use = button.querySelector('svg use');
	return use?.getAttribute('href') ?? use?.getAttribute('xlink:href') ?? null;
}

/** ボタンの中の `.control-label` の文字。 */
function labelOf(button: HTMLElement): string | null {
	const label = button.querySelector('.control-label');
	return label ? (label.textContent ?? '').trim() : null;
}

/** `a` が文書の順で `b` より前にあるか(列は 1 行で折り返さないので、前=左)。 */
function isBefore(a: Element, b: Element): boolean {
	return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** 列の幅の判定の境を、実装のモジュールから読む(無いときはこのケースだけ赤)。 */
async function compactEdge(): Promise<number> {
	const path = '../lib/media-controls';
	const mod = (await import(/* @vite-ignore */ path)) as { MEDIA_CONTROLS_COMPACT_WIDTH_PX: number };
	expect(typeof mod.MEDIA_CONTROLS_COMPACT_WIDTH_PX).toBe('number');
	return mod.MEDIA_CONTROLS_COMPACT_WIDTH_PX;
}

// --- video ---------------------------------------------------------------

async function mountVideo(options: { indexed?: boolean } = {}) {
	const { indexed = false } = options;
	invokeMock.mockImplementation(async (command: string) => {
		if (command === 'get_video_frame_index') return indexed ? FRAME_INDEX_PAYLOAD : null;
		return null;
	});

	const utils = render(VideoViewer, { props: VIDEO_PROPS });
	const video = document.querySelector('video.video') as HTMLVideoElement;
	expect(video).not.toBeNull();

	let time = 0;
	Object.defineProperty(video, 'currentTime', {
		configurable: true,
		get: () => time,
		set: (value: number) => {
			time = value;
		},
	});
	Object.defineProperty(video, 'duration', { configurable: true, get: () => 60 });
	await fireEvent(video, new Event('durationchange'));

	if (indexed) {
		// 索引の到着=フレームの表記が出る(要件37 の 3 表記。今の DOM にもある観測点)。
		await vi.waitFor(() => {
			expect(document.querySelector('.video-frame')).not.toBeNull();
		});
	}
	await vi.waitFor(() => {
		expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledWith('2d');
	});

	const media = {
		get time() {
			return time;
		},
		set time(value: number) {
			time = value;
		},
	};
	return { ...utils, video, media };
}

// --- audio ---------------------------------------------------------------

async function mountAudio(duration = 300) {
	const utils = render(AudioViewer, { props: AUDIO_PROPS });
	const audio = document.querySelector('audio') as HTMLAudioElement;
	expect(audio).not.toBeNull();
	let time = 0;
	Object.defineProperty(audio, 'currentTime', {
		configurable: true,
		get: () => time,
		set: (value: number) => {
			time = value;
		},
	});
	Object.defineProperty(audio, 'paused', { configurable: true, get: () => true });
	Object.defineProperty(audio, 'duration', { configurable: true, get: () => duration });
	await fireEvent(audio, new Event('loadedmetadata'));
	await fireEvent(audio, new Event('durationchange'));
	const media = {
		get time() {
			return time;
		},
		set time(value: number) {
			time = value;
		},
	};
	return { ...utils, audio, media };
}

const ZOOM_BUTTONS = [
	{ name: 'Zoom In Waveform', title: 'Zoom In Waveform (×2)' },
	{ name: 'Zoom Out Waveform', title: 'Zoom Out Waveform (÷2)' },
	{ name: 'Reset Waveform Zoom', title: 'Reset Waveform Zoom' },
] as const;

/** 右の組のボタンの並び(要件105 で改めた: ズームの 3 つが速度の左に入った。前は `1× Speed`・`Mute` だけ)。 */
const RIGHT_GROUP = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom', '1× Speed', 'Mute'];

// ---------------------------------------------------------------------------
// AC-101-1 — 動画の並び
// ---------------------------------------------------------------------------

describe('AC-101-1 動画の並び: 列が左・中央・右の 3 組(位置は実機のゲート AC-101-8)', () => {
	it('索引ありの動画: 左= −10 fr・−1 fr・Play・+1 fr・+10 fr の順/中央=位置の表示/右= ズームの 3 つ・Speed・Mute', async () => {
		await mountVideo({ indexed: true });

		// 3 つの組は列の直下に、左・中央・右の順で並ぶ。
		const groups = Array.from(row('video').children).filter((c) =>
			['controls-left', 'controls-center', 'controls-right'].some((cls) => c.classList.contains(cls)),
		);
		expect(groups.map((g) => g.className.match(/controls-(left|center|right)/)?.[1])).toEqual([
			'left',
			'center',
			'right',
		]);

		expectButtonsInOrder(group('video', 'left'), ['−10 fr', '−1 fr', 'Play', '+1 fr', '+10 fr']);

		const center = group('video', 'center');
		expect(center.querySelector('.video-readout'), '中央の組に位置の表示').not.toBeNull();
		expect(center.querySelector('.video-time')).not.toBeNull();
		expect(center.querySelector('.video-frame'), '索引ありならフレームの表記も中央に').not.toBeNull();
		expect(within(center).queryAllByRole('button')).toHaveLength(0);

		expectButtonsInOrder(group('video', 'right'), RIGHT_GROUP);
	});

	it('索引なしの動画: 左の組は Play だけ(中央=位置の表示・右= ズームの 3 つ・Speed・Mute は同じ)', async () => {
		await mountVideo({ indexed: false });

		expectButtonsInOrder(group('video', 'left'), ['Play']);
		expect(group('video', 'center').querySelector('.video-readout')).not.toBeNull();
		expectButtonsInOrder(group('video', 'right'), RIGHT_GROUP);
		// フレーム送りのボタンはどこにも無い(出し分けは今のまま)。
		for (const name of ['−10 fr', '−1 fr', '+1 fr', '+10 fr']) {
			expect(screen.queryByRole('button', { name })).toBeNull();
		}
	});

	it('左の組のボタンでコマが動く(+10 fr → −1 fr → +1 fr → −10 fr。働きは今のまま)', async () => {
		const { media } = await mountVideo({ indexed: true });
		const left = group('video', 'left');
		const frame = () => frameNumberForMediaTime(INDEX, media.time);
		const f0 = frame();

		await press(within(left).getByRole('button', { name: '+10 fr' }));
		expect(frame()).toBe(f0 + 10);
		await press(within(left).getByRole('button', { name: '−1 fr' }));
		expect(frame()).toBe(f0 + 9);
		await press(within(left).getByRole('button', { name: '+1 fr' }));
		expect(frame()).toBe(f0 + 10);
		await press(within(left).getByRole('button', { name: '−10 fr' }));
		expect(frame()).toBe(f0);
	});
});

// ---------------------------------------------------------------------------
// AC-101-2 — アイコンと文字(動画)
// ---------------------------------------------------------------------------

describe('AC-101-2 アイコンと文字: 左右の組のボタンが <use href="#i-…"> と .control-label(=名前)を持つ・title は今のまま', () => {
	const VIDEO_LEFT = [
		{ name: '−10 fr', icon: '#i-skip-back', title: 'Step back 10 frames (Shift+←)' },
		{ name: '−1 fr', icon: '#i-step-back', title: 'Step back 1 frame (←, hold to repeat)' },
		{ name: 'Play', icon: '#i-play', title: 'Play (Space)' },
		{ name: '+1 fr', icon: '#i-step-fwd', title: 'Step forward 1 frame (→, hold to repeat)' },
		{ name: '+10 fr', icon: '#i-skip-fwd', title: 'Step forward 10 frames (Shift+→)' },
	] as const;

	it('動画: 左の組の 5 つと右の組の Mute が、アイコン・文字・title を持つ(文字の − は U+2212)', async () => {
		await mountVideo({ indexed: true });
		const left = group('video', 'left');

		for (const spec of VIDEO_LEFT) {
			const button = within(left).getByRole('button', { name: spec.name });
			expect(iconOf(button), `${spec.name} のアイコン`).toBe(spec.icon);
			expect(labelOf(button), `${spec.name} の .control-label`).toBe(spec.name);
			expect(button.getAttribute('title'), `${spec.name} の title`).toBe(spec.title);
		}
		expect('−10 fr'.codePointAt(0)).toBe(0x2212);

		const mute = within(group('video', 'right')).getByRole('button', { name: 'Mute' });
		expect(iconOf(mute)).toBe('#i-volume');
		expect(labelOf(mute)).toBe('Mute');
		expect(mute.getAttribute('title')).toBe('Mute');
		expect(mute.getAttribute('aria-pressed')).toBe('false');
	});

	it('動画: 再生のボタンは .video-play のまま(丸い形と地の色は CSS と実機のゲート)', async () => {
		await mountVideo({ indexed: false });
		const play = within(group('video', 'left')).getByRole('button', { name: 'Play' });
		expect(play.classList.contains('video-play')).toBe(true);
	});

	it('動画: 再生中は Pause(i-pause・title "Pause (Space)")・消音中は Muted(i-volume-x・aria-pressed・title "Unmute")', async () => {
		const { video } = await mountVideo({ indexed: false });

		await fireEvent(video, new Event('play'));
		const pause = within(group('video', 'left')).getByRole('button', { name: 'Pause' });
		expect(iconOf(pause)).toBe('#i-pause');
		expect(labelOf(pause)).toBe('Pause');
		expect(pause.getAttribute('title')).toBe('Pause (Space)');

		await press(within(group('video', 'right')).getByRole('button', { name: 'Mute' }));
		await fireEvent(video, new Event('volumechange'));
		const muted = within(group('video', 'right')).getByRole('button', { name: 'Muted' });
		expect(iconOf(muted)).toBe('#i-volume-x');
		expect(labelOf(muted)).toBe('Muted');
		expect(muted.getAttribute('aria-pressed')).toBe('true');
		expect(muted.getAttribute('title')).toBe('Unmute');
	});
});

// ---------------------------------------------------------------------------
// AC-101-3 — 波形のズーム(動画)
// ---------------------------------------------------------------------------

// 要件105 で改めた(2026-12-11 由谷承認): ズームの置き場が帯の右上から右の組(速度の左)へ。置き場の向きだけを反転し、
// 名前・title・押したときの働きの判定はそのまま。小さな名前「Waveform」の判定は、名前が無くなるので削った。
describe('AC-101-3 波形のズーム: 3 つは右の組の中の .waveform-zoom にあり帯の中に無い・1× の文字が無い・押してもシークしない', () => {
	it('動画: 3 つが .video-buttons の右の組の中の .waveform-zoom にあり、速度より左・.video-waveform には無い・名前と title は今のまま', async () => {
		await mountVideo({ indexed: false });
		const band = document.querySelector('.video-waveform') as HTMLElement;
		expect(band).not.toBeNull();
		const right = group('video', 'right');
		const zoom = right.querySelector('.waveform-zoom') as HTMLElement | null;
		expect(zoom, '右の組の中に .waveform-zoom').not.toBeNull();
		const speed = within(right).getByRole('button', { name: '1× Speed' });

		for (const spec of ZOOM_BUTTONS) {
			const button = within(zoom!).getByRole('button', { name: spec.name });
			expect(button.getAttribute('title')).toBe(spec.title);
			expect(isBefore(button, speed), `${spec.name} は速度のボタンより左`).toBe(true);
			expect(band.contains(button), `${spec.name} は波形の帯の中に無い`).toBe(false);
		}
		expect(within(band).queryByRole('button', { name: /Waveform/ })).toBeNull();
		expect(band.querySelector('.waveform-zoom'), '帯の中に .waveform-zoom は無い').toBeNull();
	});

	it('動画: 元に戻すボタンに 1× の文字が無く、全体を表示のアイコン(i-fit)', async () => {
		await mountVideo({ indexed: false });
		const reset = screen.getByRole('button', { name: 'Reset Waveform Zoom' });
		expect(reset.textContent ?? '').not.toContain('1×');
		expect(reset.textContent ?? '').not.toContain('×');
		expect(iconOf(reset)).toBe('#i-fit');
		expect(reset.closest('.waveform-zoom')).not.toBeNull();
	});

	it('動画: ズームの 3 つを押しても波形のシークは起きず(currentTime は番兵のまま)、ズームは効く', async () => {
		const { media } = await mountVideo({ indexed: false });
		const band = document.querySelector('.video-waveform') as HTMLElement;
		const canvas = band.querySelector('canvas.waveform-canvas') as HTMLCanvasElement;
		band.getBoundingClientRect = () => rectOf(0, AXIS_WIDTH + 2 * m);
		canvas.getBoundingClientRect = () => rectOf(m, AXIS_WIDTH);
		const indicator = () => document.querySelector('.seek-window-indicator');
		// 要件105 で改めた: 器を取る所だけ(帯の中 → 右の組の中)。下の振る舞いの判定は元のまま。
		const zoom = group('video', 'right').querySelector('.waveform-zoom') as HTMLElement | null;
		expect(zoom, '右の組の中に .waveform-zoom').not.toBeNull();

		media.time = SENTINEL;
		await press(within(zoom!).getByRole('button', { name: 'Zoom In Waveform' }));
		await vi.waitFor(() => expect(indicator(), '拡大で窓指標が出る').not.toBeNull());
		await press(within(zoom!).getByRole('button', { name: 'Zoom Out Waveform' }));
		await press(within(zoom!).getByRole('button', { name: 'Reset Waveform Zoom' }));
		await vi.waitFor(() => expect(indicator(), '元に戻すで窓指標が消える').toBeNull());
		expect(media.time, 'ボタンの押下で帯のクリックのシークが起きないこと').toBe(SENTINEL);

		// 前提の確認: 帯そのもののクリックは今までどおりシークする(番兵から動く)。
		await fireEvent.click(canvas, { clientX: m + AXIS_WIDTH / 4 });
		expect(media.time).not.toBe(SENTINEL);
	});
});

// ---------------------------------------------------------------------------
// AC-101-4 — 音声
// ---------------------------------------------------------------------------

describe('AC-101-4 音声: 同じ 3 組・左= −5 s・−1 s・Play・+1 s・+5 s・押すと秒が動き端で止まる・ズームは右の組(要件105 で改めた)', () => {
	const AUDIO_LEFT = [
		{ name: '−5 s', icon: '#i-skip-back', title: 'Seek back 5 s (←)' },
		{ name: '−1 s', icon: '#i-step-back', title: 'Seek back 1 s (Shift+←)' },
		{ name: 'Play', icon: '#i-play', title: 'Play (Space)' },
		{ name: '+1 s', icon: '#i-step-fwd', title: 'Seek forward 1 s (Shift+→)' },
		{ name: '+5 s', icon: '#i-skip-fwd', title: 'Seek forward 5 s (→)' },
	] as const;

	it('音声: 左= −5 s・−1 s・Play・+1 s・+5 s の順/中央=位置の表示/右= ズームの 3 つ・Speed・Mute', async () => {
		await mountAudio();

		const groups = Array.from(row('audio').children).filter((c) =>
			['controls-left', 'controls-center', 'controls-right'].some((cls) => c.classList.contains(cls)),
		);
		expect(groups.map((g) => g.className.match(/controls-(left|center|right)/)?.[1])).toEqual([
			'left',
			'center',
			'right',
		]);

		expectButtonsInOrder(
			group('audio', 'left'),
			AUDIO_LEFT.map((s) => s.name),
		);
		const center = group('audio', 'center');
		expect(center.querySelector('.audio-readout')).not.toBeNull();
		expect(center.querySelector('.audio-time')).not.toBeNull();
		expect(within(center).queryAllByRole('button')).toHaveLength(0);
		expectButtonsInOrder(group('audio', 'right'), RIGHT_GROUP);
	});

	it('音声: 左右の組のボタンがアイコン・.control-label(=名前)・title を持つ(− は U+2212・title に CJK なし)', async () => {
		await mountAudio();
		const left = group('audio', 'left');
		for (const spec of AUDIO_LEFT) {
			const button = within(left).getByRole('button', { name: spec.name });
			expect(iconOf(button), `${spec.name} のアイコン`).toBe(spec.icon);
			expect(labelOf(button), `${spec.name} の .control-label`).toBe(spec.name);
			expect(button.getAttribute('title'), `${spec.name} の title`).toBe(spec.title);
		}
		expect('−5 s'.codePointAt(0)).toBe(0x2212);
		const play = within(left).getByRole('button', { name: 'Play' });
		expect(play.classList.contains('audio-play')).toBe(true);

		const mute = within(group('audio', 'right')).getByRole('button', { name: 'Mute' });
		expect(iconOf(mute)).toBe('#i-volume');
		expect(labelOf(mute)).toBe('Mute');
		expect(mute.getAttribute('title')).toBe('Mute');
	});

	it('音声: 再生中は Pause(i-pause)・消音中は Muted(i-volume-x・aria-pressed・title "Unmute")', async () => {
		const { audio } = await mountAudio();
		await fireEvent(audio, new Event('play'));
		const pause = within(group('audio', 'left')).getByRole('button', { name: 'Pause' });
		expect(iconOf(pause)).toBe('#i-pause');
		expect(labelOf(pause)).toBe('Pause');
		expect(pause.getAttribute('title')).toBe('Pause (Space)');

		await press(within(group('audio', 'right')).getByRole('button', { name: 'Mute' }));
		await fireEvent(audio, new Event('volumechange'));
		const muted = within(group('audio', 'right')).getByRole('button', { name: 'Muted' });
		expect(iconOf(muted)).toBe('#i-volume-x');
		expect(muted.getAttribute('aria-pressed')).toBe('true');
		expect(muted.getAttribute('title')).toBe('Unmute');
	});

	it('音声: −5 s・−1 s・+1 s・+5 s を押すと currentTime が −5・−1・+1・+5 秒動く(1 回の押下で 1 回だけ)', async () => {
		const { media } = await mountAudio(300);
		const left = group('audio', 'left');
		const cases = [
			{ name: '−5 s', expected: 25 },
			{ name: '−1 s', expected: 29 },
			{ name: '+1 s', expected: 31 },
			{ name: '+5 s', expected: 35 },
		] as const;
		for (const c of cases) {
			media.time = 30;
			await press(within(left).getByRole('button', { name: c.name }));
			expect(media.time, `${c.name} を押した後`).toBeCloseTo(c.expected, 6);
		}
	});

	it('音声: 端で止まる(先頭の近くで −5 s・−1 s → 0、尺の近くで +5 s・+1 s → 尺)', async () => {
		const { media } = await mountAudio(300);
		const left = group('audio', 'left');

		media.time = 3;
		await press(within(left).getByRole('button', { name: '−5 s' }));
		expect(media.time).toBeCloseTo(0, 6);
		media.time = 0.4;
		await press(within(left).getByRole('button', { name: '−1 s' }));
		expect(media.time).toBeCloseTo(0, 6);
		media.time = 298;
		await press(within(left).getByRole('button', { name: '+5 s' }));
		expect(media.time).toBeCloseTo(300, 6);
		media.time = 299.5;
		await press(within(left).getByRole('button', { name: '+1 s' }));
		expect(media.time).toBeCloseTo(300, 6);
	});

	// 要件105 で改めた(2026-12-11 由谷承認): 置き場の向きだけを反転し、小さな名前「Waveform」の判定を削った。押してもシークしない判定は元のまま。
	it('音声: ズームの 3 つは .audio-buttons の右の組の中の .waveform-zoom にあり、速度より左・.audio-waveform には無い・1× が無い(i-fit)・押してもシークしない', async () => {
		const { media } = await mountAudio(60);
		const band = document.querySelector('.audio-waveform') as HTMLElement;
		expect(band).not.toBeNull();
		const right = group('audio', 'right');
		const zoom = right.querySelector('.waveform-zoom') as HTMLElement | null;
		expect(zoom, '右の組の中に .waveform-zoom').not.toBeNull();
		const speed = within(right).getByRole('button', { name: '1× Speed' });

		for (const spec of ZOOM_BUTTONS) {
			const button = within(zoom!).getByRole('button', { name: spec.name });
			expect(button.getAttribute('title')).toBe(spec.title);
			expect(isBefore(button, speed), `${spec.name} は速度のボタンより左`).toBe(true);
			expect(band.contains(button), `${spec.name} は波形の帯の中に無い`).toBe(false);
		}
		expect(band.querySelector('.waveform-zoom'), '帯の中に .waveform-zoom は無い').toBeNull();
		const reset = within(zoom!).getByRole('button', { name: 'Reset Waveform Zoom' });
		expect(reset.textContent ?? '').not.toContain('1×');
		expect(iconOf(reset)).toBe('#i-fit');

		const canvas = band.querySelector('canvas.waveform-canvas') as HTMLCanvasElement;
		canvas.getBoundingClientRect = () => rectOf(m, AXIS_WIDTH);
		band.getBoundingClientRect = () => rectOf(0, AXIS_WIDTH + 2 * m);
		media.time = SENTINEL;
		for (const spec of ZOOM_BUTTONS) {
			await press(within(zoom!).getByRole('button', { name: spec.name }));
		}
		expect(media.time, 'ボタンの押下で帯のクリックのシークが起きないこと').toBe(SENTINEL);
	});
});

// ---------------------------------------------------------------------------
// AC-101-5 — 狭いとき(DOM の側)
// ---------------------------------------------------------------------------

describe('AC-101-5 狭いとき: 列の幅が境より狭いと列に compact・名前は変わらない・広いと付かない(見え方は実機のゲート)', () => {
	it('動画: 境より狭いと .video-buttons に compact が付き、ボタンの名前と .control-label は残る', async () => {
		const edge = await compactEdge();
		rowWidth = Math.max(1, edge - 1);
		await mountVideo({ indexed: true });

		await vi.waitFor(() => expect(row('video').classList.contains('compact')).toBe(true));
		for (const name of ['−10 fr', '−1 fr', 'Play', '+1 fr', '+10 fr', 'Mute']) {
			const button = within(row('video')).getByRole('button', { name });
			expect(labelOf(button), `${name} の文字は DOM に残る(見えなくするだけ)`).toBe(name);
		}
	});

	it('動画: 境より広いと compact が付かない', async () => {
		const edge = await compactEdge();
		rowWidth = edge + 200;
		await mountVideo({ indexed: true });
		// 幅の通知(ResizeObserver)が届いた後の状態で見る。
		await vi.waitFor(() => expect(within(row('video')).getByRole('button', { name: '+10 fr' })).toBeTruthy());
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(row('video').classList.contains('compact')).toBe(false);
	});

	it('音声: 境より狭いと .audio-buttons に compact が付き、名前は変わらない・広いと付かない', async () => {
		const edge = await compactEdge();
		rowWidth = Math.max(1, edge - 1);
		await mountAudio();
		await vi.waitFor(() => expect(row('audio').classList.contains('compact')).toBe(true));
		for (const name of ['−5 s', '−1 s', 'Play', '+1 s', '+5 s', 'Mute']) {
			const button = within(row('audio')).getByRole('button', { name });
			expect(labelOf(button)).toBe(name);
		}
		cleanup();

		rowWidth = edge + 200;
		await mountAudio();
		await new Promise((resolve) => setTimeout(resolve, 0));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(row('audio').classList.contains('compact')).toBe(false);
		expect(within(row('audio')).getByRole('button', { name: '+5 s' })).toBeTruthy();
	});
});
