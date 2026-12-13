/**
 * 要件105 の受け入れテスト(正本 docs/requirements/req-105.md・main)— 動画と音声の操作部を大きくし、波形のズームを下の列へ戻し、
 * ショートカットの一覧を出し、スペクトラムの帯を高くする(jsdom の側・component プロジェクト)
 *
 * ## 作りの取り決め(loop-item・テストと実装の約束)
 * - 左右の組のボタンのアイコンは `<Icon size={24}>`、再生は `<Icon size={26}>`(Icon.svelte は size を svg の width / height に書く。
 *   既定の 16 は変えない)
 * - 波形のズームの 3 つは `.controls-right` の中、速度の器(`.speed-control`)の前に:
 *   `<div class="waveform-zoom">`(ボタン 3 つ。class は `video-button` / `audio-button` + `waveform-zoom-button`、中身は
 *   `<Icon size={24}>` と `<span class="control-label">`= Zoom In・Zoom Out・Fit All)と、その後の
 *   `<span class="controls-separator" aria-hidden="true">`。aria-label・title・押したときの働きは今のまま。
 *   帯の中の器と小さな名前 `.waveform-zoom-name` は消す
 * - ショートカットの一覧は、列(`.video-buttons` / `.audio-buttons`)の閉じタグのすぐ後の兄弟(列の中に置かない):
 *   ```
 *   <div class="media-shortcuts" role="group" aria-label="Keyboard Shortcuts">
 *     <div class="media-shortcuts-group">
 *       <span class="media-shortcuts-title">題</span>
 *       <span class="media-shortcuts-item"><kbd>キー</kbd><span>文</span></span> …
 *     </div> …
 *   </div>
 *   ```
 *   中身は `mediaShortcutGroups(kind, { frameStepping })`($lib/media-shortcuts)の結果。動画は `capabilities.frameStepping`、音声は false
 * - スペクトラムの帯(`[data-testid="audio-spectrum"]`)の既定の高さは `DEFAULT_SPECTRUM_HEIGHT` = 180
 *
 * ## AC との対応(このファイルが見るもの)
 * - AC-105-1  左右の組のボタンのアイコンが 24・再生が 26(svg の width / height)。Icon の既定は 16 のまま。
 *   **箱 44px・丸 44px・文字 12px の computed style は実機のゲート**(CSS の字面は src/lib/media-controls-source.req105.acceptance.test.ts)
 * - AC-105-2  右の組のボタンが Zoom In Waveform・Zoom Out Waveform・Reset Waveform Zoom・速度・Mute の順でこれだけ
 *   (動画の索引あり・索引なし・音声)。ズームの 3 つは器 `.waveform-zoom` の中。ズームと速度の間に aria-hidden の区切り。
 *   波形の帯の中にボタンも器も小さな名前も無い
 * - AC-105-3  ズームの 3 つの `.control-label` が Zoom In・Zoom Out・Fit All(アイコンは i-zoom-in・i-zoom-out・i-fit)。
 *   狭いとき(compact)も名前と文字は DOM に残る。**隣り合う文字の箱が 8px 以上離れることは実機のゲート**
 * - AC-105-4  ズームの働き(×2・÷2・全体)が前のまま・押しても再生位置が動かない(窓指標の幅で倍率を測る)。
 *   名前(aria-label)と title・押してもシークしないことは `media-controls.req101.wiring.test.ts`(要件105 で置き場だけ改めた)も見る
 * - AC-105-5  何も覚えていなければ帯の高さが 180px・覚えた高さがあればその高さ(純関数の側は src/lib/audio-spectrum.req105.acceptance.test.ts)
 * - AC-105-6  列のすぐ後の兄弟に `.media-shortcuts[role=group][aria-label="Keyboard Shortcuts"]` があり(列の中に無い・aria-hidden でない)、
 *   組の題と `<kbd>`・文が契約4 の 1 のとおりで、関数 `mediaShortcutGroups` の結果と同じ。フレームの情報が無い動画では Frame Step が出ない。
 *   狭いときも一覧は出たまま。**折り返さず右が見切れること(AC-105-7)は CSS の字面(media-controls-source.req105)と実機のゲート**
 * - AC-105-9  プレーヤー(`role="application"`)は 1 つで、aria-label の字面は今のまま(ソースの側は playback-speed-source.req100 の AC-100-8)
 *
 * ## スタブ(media-controls.req101.wiring.test.ts と同じ)
 * ResizeObserver 即発火版・clientWidth の getter(列= `rowWidth`、ほか 320)・getContext の null spy・fetch 失敗・
 * $lib/ipc のモック(`get_video_frame_index` が 30fps × 1800 フレームの索引)・play/pause の spy・
 * `<video>` / `<audio>` の currentTime / duration / paused を要素に被せる。jsdom の窓の高さは 768(4 割= 307.2 > 180)
 *
 * ## 実装前の見立て(赤の理由)
 * アイコンが 16 / 18 のまま・ズームの 3 つが帯の中にあり右の組に無い・区切りが無い・ズームのボタンに `.control-label` が無い・
 * 帯の高さが 120px・`.media-shortcuts` が無い・`$lib/media-shortcuts` が無い。
 * 実装の前から緑(変えないことの確認): Icon の既定 16・ズームの働き(×2・÷2・全体)とシークしないこと・覚えた高さの読み戻し・
 * プレーヤーの aria-label と数。
 *
 * ## 判断の記録(test-writer 2026-12-11)
 * 1. 速度のボタンの ▾(`chev-d`)の大きさは見ない(見本は 17px・取り決めに数が無い・速度のボタンの中身は要件100 の契約)。
 *    アイコンの大きさを見るのは、左の組の全部と、右の組のズームの 3 つ・消音
 * 2. アイコンの大きさは、ソースの `<Icon size={…}>` の字面ではなく、描かれた svg の width / height で見る
 *    (どのボタンのアイコンかまで分かり、再生中の Pause・消音中の Muted も同じ判定に乗るため)
 * 3. 区切りは「ズームの最後のボタンより後・速度のボタンより前にある、`aria-hidden="true"` で文字も押せる物も持たない要素」として見る。
 *    class は取り決めの `controls-separator`。器 `.waveform-zoom` の中か外かは固定しない
 * 4. 一覧の 1 行は「`<kbd>` が 1 つ、残りの文字が文」として読む(文を包む要素の種類は固定しない)。組と題と行の class は取り決めのとおり
 * 5. 帯の中は「ボタンが 1 つも無い」とした(今の帯にはズームのほかにボタンが無いので、ズームが出ていけば 0 になる)
 * 6. ズームの倍率は窓指標の幅で測る: ×2 を 1 回で指標が出て、もう 1 回で幅が半分、÷2 で元の幅、Reset で指標が消える。
 *    ×2 の後の ÷2 でも指標が消える(= 全体)。実装の前から緑になる判定だが、置き場を移したあとも働きが同じであることの確認として置く
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import VideoViewer from './VideoViewer.svelte';
import AudioViewer from './AudioViewer.svelte';
import Icon from './Icon.svelte';
import { invoke } from '$lib/ipc';
import { SPECTRUM_HEIGHT_STORAGE_KEY } from '$lib/audio-spectrum';
import { SEEK_THUMB_INSET_PX } from '$lib/waveform-zoom';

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

type Kind = 'video' | 'audio';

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
	// 覚えた高さ(vellis.spectrum-height)などを前のケースから持ち越さない。
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	localStorage.clear();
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

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

function row(kind: Kind): HTMLElement {
	const el = document.querySelector(`.${kind}-buttons`) as HTMLElement | null;
	expect(el, `.${kind}-buttons(ボタンの列)があること`).not.toBeNull();
	return el!;
}

/** 列の直下の組。直下にちょうど 1 つあることも見る。 */
function group(kind: Kind, side: 'left' | 'center' | 'right'): HTMLElement {
	const found = Array.from(row(kind).children).filter((c) => c.classList.contains(`controls-${side}`));
	expect(found.length, `.${kind}-buttons の直下の .controls-${side} はちょうど 1 つ`).toBe(1);
	return found[0] as HTMLElement;
}

function waveformBand(kind: Kind): HTMLElement {
	const el = document.querySelector(`.${kind}-waveform`) as HTMLElement | null;
	expect(el, `.${kind}-waveform(波形の帯)があること`).not.toBeNull();
	return el!;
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
	return label ? norm(label.textContent) : null;
}

/** ボタンの名前(aria-label があればそれ、無ければ `.control-label` の文字)。 */
function nameOf(button: HTMLElement): string {
	return button.getAttribute('aria-label') ?? labelOf(button) ?? '';
}

/** ボタンの中のアイコン(svg.ui-icon)の大きさ(`幅×高さ`。Icon.svelte が size から書く属性)。 */
function iconSizeOf(button: HTMLElement): string | null {
	const icons = button.querySelectorAll('svg.ui-icon');
	if (icons.length !== 1) return `アイコンが ${icons.length} 個`;
	return `${icons[0]!.getAttribute('width')}×${icons[0]!.getAttribute('height')}`;
}

/** 左右の組の、速度のボタンを除くボタンの「名前 → アイコンの大きさ」(判断の記録 1)。 */
function iconSizes(kind: Kind): Record<string, string | null> {
	const buttons = [
		...within(group(kind, 'left')).getAllByRole('button'),
		...within(group(kind, 'right')).getAllByRole('button'),
	].filter((b) => !b.classList.contains('speed-button'));
	return Object.fromEntries(buttons.map((b) => [nameOf(b), iconSizeOf(b)]));
}

/** `a` が文書の順で `b` より前にあるか(列は 1 行で折り返さないので、前=左)。 */
function isBefore(a: Element, b: Element): boolean {
	return (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** 列の幅の判定の境を、実装のモジュールから読む。 */
async function compactEdge(): Promise<number> {
	const path = '../lib/media-controls';
	const mod = (await import(/* @vite-ignore */ path)) as { MEDIA_CONTROLS_COMPACT_WIDTH_PX: number };
	expect(typeof mod.MEDIA_CONTROLS_COMPACT_WIDTH_PX).toBe('number');
	return mod.MEDIA_CONTROLS_COMPACT_WIDTH_PX;
}

async function flushTasks(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
	await new Promise((resolve) => setTimeout(resolve, 0));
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
		// 索引の到着=フレームの表記が出る(要件37 の 3 表記)。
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

// ---------------------------------------------------------------------------
// AC-105-1 — アイコンの大きさ(箱と文字の computed style は実機のゲート)
// ---------------------------------------------------------------------------

describe('AC-105-1 大きさ: 左右の組のボタンのアイコンが 24・再生が 26(svg の width / height。箱 44px・文字 12px の computed は実機のゲート)', () => {
	it('動画(索引あり): 左の組のフレーム送り 4 つ・右の組のズームの 3 つと消音が 24×24、再生が 26×26', async () => {
		await mountVideo({ indexed: true });
		expect(iconSizes('video')).toEqual({
			'−10 fr': '24×24',
			'−1 fr': '24×24',
			Play: '26×26',
			'+1 fr': '24×24',
			'+10 fr': '24×24',
			'Zoom In Waveform': '24×24',
			'Zoom Out Waveform': '24×24',
			'Reset Waveform Zoom': '24×24',
			Mute: '24×24',
		});
	});

	it('動画: 再生中の Pause も 26×26・消音中の Muted も 24×24(状態でアイコンが替わっても大きさは同じ)', async () => {
		const { video } = await mountVideo({ indexed: false });
		await fireEvent(video, new Event('play'));
		await press(within(group('video', 'right')).getByRole('button', { name: 'Mute' }));
		await fireEvent(video, new Event('volumechange'));

		const pause = within(group('video', 'left')).getByRole('button', { name: 'Pause' });
		const muted = within(group('video', 'right')).getByRole('button', { name: 'Muted' });
		expect(iconOf(pause)).toBe('#i-pause');
		expect(iconSizeOf(pause)).toBe('26×26');
		expect(iconOf(muted)).toBe('#i-volume-x');
		expect(iconSizeOf(muted)).toBe('24×24');
	});

	it('音声: 左の組の秒の送り 4 つ・右の組のズームの 3 つと消音が 24×24、再生が 26×26', async () => {
		await mountAudio();
		expect(iconSizes('audio')).toEqual({
			'−5 s': '24×24',
			'−1 s': '24×24',
			Play: '26×26',
			'+1 s': '24×24',
			'+5 s': '24×24',
			'Zoom In Waveform': '24×24',
			'Zoom Out Waveform': '24×24',
			'Reset Waveform Zoom': '24×24',
			Mute: '24×24',
		});
	});

	it('音声: 再生中の Pause も 26×26・消音中の Muted も 24×24', async () => {
		const { audio } = await mountAudio();
		await fireEvent(audio, new Event('play'));
		await press(within(group('audio', 'right')).getByRole('button', { name: 'Mute' }));
		await fireEvent(audio, new Event('volumechange'));

		const pause = within(group('audio', 'left')).getByRole('button', { name: 'Pause' });
		const muted = within(group('audio', 'right')).getByRole('button', { name: 'Muted' });
		expect(iconSizeOf(pause)).toBe('26×26');
		expect(iconSizeOf(muted)).toBe('24×24');
	});

	it('Icon.svelte の既定は 16 のまま(size を渡さないアイコンは 16×16・渡せばその大きさ)', () => {
		render(Icon, { props: { name: 'x' } });
		const plain = document.querySelector('svg.ui-icon') as SVGElement | null;
		expect(plain, 'Icon が svg.ui-icon を描くこと').not.toBeNull();
		expect(`${plain!.getAttribute('width')}×${plain!.getAttribute('height')}`).toBe('16×16');
		cleanup();

		render(Icon, { props: { name: 'x', size: 24 } });
		const sized = document.querySelector('svg.ui-icon') as SVGElement | null;
		expect(`${sized!.getAttribute('width')}×${sized!.getAttribute('height')}`).toBe('24×24');
	});
});

// ---------------------------------------------------------------------------
// AC-105-2 — 波形のズームは右の組(速度の左)・区切り・帯の中に無い
// ---------------------------------------------------------------------------

const RIGHT_GROUP = ['Zoom In Waveform', 'Zoom Out Waveform', 'Reset Waveform Zoom', '1× Speed', 'Mute'];

const ZOOM_BUTTONS = [
	{ name: 'Zoom In Waveform', label: 'Zoom In', icon: '#i-zoom-in' },
	{ name: 'Zoom Out Waveform', label: 'Zoom Out', icon: '#i-zoom-out' },
	{ name: 'Reset Waveform Zoom', label: 'Fit All', icon: '#i-fit' },
] as const;

/** 右の組の並び・器・区切り・帯の中に無いこと(AC-105-2 の全部)。 */
function expectZoomInRightGroup(kind: Kind): void {
	const right = group(kind, 'right');
	const [zoomIn, zoomOut, reset, speed] = expectButtonsInOrder(right, RIGHT_GROUP);

	// 器 .waveform-zoom は右の組の中に 1 つで、ズームの 3 つだけを持つ(class は残し、置き場だけ変える)。
	const zooms = document.querySelectorAll('.waveform-zoom');
	expect(zooms.length, 'ビューアの中の .waveform-zoom はちょうど 1 つ').toBe(1);
	const zoom = zooms[0] as HTMLElement;
	expect(right.contains(zoom), '.waveform-zoom は右の組の中').toBe(true);
	expect(within(zoom).getAllByRole('button'), '.waveform-zoom の中のボタンはズームの 3 つだけ').toEqual([
		zoomIn,
		zoomOut,
		reset,
	]);
	// 列のほかのボタンと同じ見た目の class を持つ(枠なし・アイコンの下に文字)。
	for (const button of [zoomIn!, zoomOut!, reset!]) {
		expect(button.classList.contains(`${kind}-button`), `${nameOf(button)} は .${kind}-button`).toBe(true);
	}
	// 移しただけで、増えていない。
	for (const spec of ZOOM_BUTTONS) {
		expect(screen.getAllByRole('button', { name: spec.name }), `${spec.name} はビューアに 1 つ`).toHaveLength(1);
	}

	// ズームと速度の間の区切り: 読み上げに出さない(aria-hidden)・文字も押せる物も持たない。
	const separators = row(kind).querySelectorAll('.controls-separator');
	expect(separators.length, '区切り(.controls-separator)は列にちょうど 1 つ').toBe(1);
	const separator = separators[0] as HTMLElement;
	expect(right.contains(separator), '区切りは右の組の中').toBe(true);
	expect(separator.getAttribute('aria-hidden')).toBe('true');
	expect(isBefore(reset!, separator), '区切りはズームの最後のボタンより後').toBe(true);
	expect(isBefore(separator, speed!), '区切りは速度のボタンより前').toBe(true);
	expect(norm(separator.textContent), '区切りに文字(単独の記号など)を書かない').toBe('');
	expect(separator.matches('button, a, input, select, textarea, [tabindex]'), '区切りは押せる物ではない').toBe(false);
	expect(separator.querySelector('button, a, input, select, textarea, [tabindex]')).toBeNull();

	// 波形の帯の中には、ボタンも器も小さな名前も無い。
	const band = waveformBand(kind);
	expect(within(band).queryAllByRole('button'), '波形の帯の中にボタンは無い').toEqual([]);
	expect(band.querySelector('.waveform-zoom, .waveform-zoom-button'), '帯の中にズームの器・ボタンは無い').toBeNull();
	expect(document.querySelector('.waveform-zoom-name'), '小さな名前 .waveform-zoom-name は無い').toBeNull();
	const smallNames = Array.from(band.querySelectorAll('*')).filter(
		(el) => el.children.length === 0 && norm(el.textContent) === 'Waveform',
	);
	expect(smallNames, '帯の中に「Waveform」の小さな名前は無い').toEqual([]);
}

describe('AC-105-2 波形のズームは右の組: Zoom In Waveform・Zoom Out Waveform・Reset Waveform Zoom・速度・Mute の順・区切り・帯の中に無い', () => {
	it('動画(索引あり)', async () => {
		await mountVideo({ indexed: true });
		expectZoomInRightGroup('video');
	});

	it('動画(索引なし)', async () => {
		await mountVideo({ indexed: false });
		expectZoomInRightGroup('video');
	});

	it('音声', async () => {
		await mountAudio();
		expectZoomInRightGroup('audio');
	});
});

// ---------------------------------------------------------------------------
// AC-105-3 — ズームの 3 つの下の文字(文字どうしの間は実機のゲート)
// ---------------------------------------------------------------------------

/** ズームの 3 つの名前・`.control-label`・アイコン。 */
function expectZoomLabels(kind: Kind): void {
	const right = group(kind, 'right');
	for (const spec of ZOOM_BUTTONS) {
		const button = within(right).getByRole('button', { name: spec.name });
		expect(button.querySelectorAll('.control-label'), `${spec.name} の .control-label は 1 つ`).toHaveLength(1);
		expect(labelOf(button), `${spec.name} の .control-label`).toBe(spec.label);
		expect(iconOf(button), `${spec.name} のアイコン`).toBe(spec.icon);
		expect(button.textContent ?? '', `${spec.name} に 1× の文字が無い`).not.toContain('×');
	}
}

describe('AC-105-3 ズームの 3 つの下の文字: Zoom In・Zoom Out・Fit All(隣り合う文字の箱が 8px 以上離れることは実機のゲート)', () => {
	it('動画: 3 つの .control-label が Zoom In・Zoom Out・Fit All で、アイコンは i-zoom-in・i-zoom-out・i-fit', async () => {
		await mountVideo({ indexed: false });
		expectZoomLabels('video');
	});

	it('音声: 3 つの .control-label が Zoom In・Zoom Out・Fit All で、アイコンは i-zoom-in・i-zoom-out・i-fit', async () => {
		await mountAudio();
		expectZoomLabels('audio');
	});

	it('狭いとき(compact)も、ズームの 3 つの名前と .control-label は DOM に残る(動画・音声)', async () => {
		const edge = await compactEdge();
		rowWidth = Math.max(1, edge - 1);

		await mountVideo({ indexed: true });
		await vi.waitFor(() => expect(row('video').classList.contains('compact')).toBe(true));
		expectButtonsInOrder(group('video', 'right'), RIGHT_GROUP);
		expectZoomLabels('video');
		cleanup();

		await mountAudio();
		await vi.waitFor(() => expect(row('audio').classList.contains('compact')).toBe(true));
		expectButtonsInOrder(group('audio', 'right'), RIGHT_GROUP);
		expectZoomLabels('audio');
	});
});

// ---------------------------------------------------------------------------
// AC-105-4 — ズームの働き(×2・÷2・全体)は前のまま・押しても再生位置が動かない
// ---------------------------------------------------------------------------

/**
 * ズームの 3 つを押して、窓指標(`.seek-window-indicator`。幅= 窓の秒 ÷ 尺 × バーの幅)で倍率を測る。
 * 帯と canvas の rect は実機に似せて被せる(rect が 0 のままだと、シークが起きても値が変わらず「動かない」を偶然で緑にするため)。
 */
async function expectZoomSteps(kind: Kind, media: { time: number }): Promise<void> {
	const band = waveformBand(kind);
	const canvas = band.querySelector('canvas.waveform-canvas') as HTMLCanvasElement;
	band.getBoundingClientRect = () => rectOf(0, AXIS_WIDTH + 2 * m);
	canvas.getBoundingClientRect = () => rectOf(m, AXIS_WIDTH);

	const indicator = () => document.querySelector('.seek-window-indicator') as HTMLElement | null;
	const width = () => Number.parseFloat(indicator()?.style.width ?? 'NaN');
	const button = (name: string) => screen.getByRole('button', { name });

	expect(indicator(), '全体を表示しているとき、窓指標は無い').toBeNull();
	media.time = SENTINEL;

	// Zoom In = ×2: 窓指標が出る。もう 1 回で幅が半分(×4)。
	await press(button('Zoom In Waveform'));
	await vi.waitFor(() => expect(indicator(), 'Zoom In で窓指標が出る').not.toBeNull());
	const half = width();
	expect(half, '×2 の窓指標の幅').toBeGreaterThan(0);
	await press(button('Zoom In Waveform'));
	await vi.waitFor(() => expect(width(), 'Zoom In をもう 1 回で、窓指標の幅が半分(×2)').toBeCloseTo(half / 2, 3));

	// Zoom Out = ÷2: 幅が元(×2 のときの幅)へ戻る。
	await press(button('Zoom Out Waveform'));
	await vi.waitFor(() => expect(width(), 'Zoom Out で、窓指標の幅が 2 倍(÷2)').toBeCloseTo(half, 3));

	// Reset = 全体: ×4 からでも 1 回で窓指標が消える。
	await press(button('Zoom In Waveform'));
	await vi.waitFor(() => expect(width()).toBeCloseTo(half / 2, 3));
	await press(button('Reset Waveform Zoom'));
	await vi.waitFor(() => expect(indicator(), 'Reset で全体に戻り、窓指標が消える').toBeNull());

	// ×2 の後の ÷2 でも全体に戻る。
	await press(button('Zoom In Waveform'));
	await vi.waitFor(() => expect(indicator()).not.toBeNull());
	await press(button('Zoom Out Waveform'));
	await vi.waitFor(() => expect(indicator(), '×2 の後の ÷2 で全体に戻る').toBeNull());

	expect(media.time, 'ズームのボタンを押しても再生位置は番兵のまま').toBe(SENTINEL);

	// 前提の確認: 帯そのもののクリックは今までどおりシークする(番兵から動く)。
	await fireEvent.click(canvas, { clientX: m + AXIS_WIDTH / 4 });
	expect(media.time, '帯のクリックはシークする(rect の被せが効いていること)').not.toBe(SENTINEL);
}

describe('AC-105-4 ズームの働きは前のまま: Zoom In = ×2・Zoom Out = ÷2・Reset = 全体・押しても再生位置が動かない', () => {
	it('動画: 窓指標の幅が ×2 ごとに半分・÷2 で 2 倍・Reset で消える。currentTime は番兵のまま', async () => {
		const { media } = await mountVideo({ indexed: false });
		await expectZoomSteps('video', media);
	});

	it('音声: 窓指標の幅が ×2 ごとに半分・÷2 で 2 倍・Reset で消える。currentTime は番兵のまま', async () => {
		const { media } = await mountAudio(60);
		await expectZoomSteps('audio', media);
	});
});

// ---------------------------------------------------------------------------
// AC-105-5 — スペクトラムの帯の既定の高さ(DOM の側)
// ---------------------------------------------------------------------------

const spectrumBand = () => document.querySelector('[data-testid="audio-spectrum"]') as HTMLElement | null;

describe('AC-105-5 スペクトラムの帯: 何も覚えていなければ 180px・覚えた高さがあればその高さ', () => {
	it('前提: jsdom の窓の高さの 4 割(上限)は 180px より大きい', () => {
		expect(window.innerHeight * 0.4).toBeGreaterThan(180);
	});

	it('動画: 何も覚えていないとき、帯の高さは 180px', async () => {
		expect(localStorage.getItem(SPECTRUM_HEIGHT_STORAGE_KEY)).toBeNull();
		await mountVideo({ indexed: false });
		await flushTasks();
		expect(spectrumBand(), 'スペクトラムの帯があること').not.toBeNull();
		expect(spectrumBand()!.style.height).toBe('180px');
	});

	it('音声: 何も覚えていないとき、帯の高さは 180px', async () => {
		expect(localStorage.getItem(SPECTRUM_HEIGHT_STORAGE_KEY)).toBeNull();
		await mountAudio();
		await flushTasks();
		expect(spectrumBand(), 'スペクトラムの帯があること').not.toBeNull();
		expect(spectrumBand()!.style.height).toBe('180px');
	});

	it('覚えた高さ(前の既定の 120)があれば、動画も音声も 120px のまま', async () => {
		localStorage.setItem(SPECTRUM_HEIGHT_STORAGE_KEY, '120');
		await mountVideo({ indexed: false });
		await vi.waitFor(() => expect(spectrumBand()?.style.height).toBe('120px'));
		cleanup();

		await mountAudio();
		await vi.waitFor(() => expect(spectrumBand()?.style.height).toBe('120px'));
		expect(localStorage.getItem(SPECTRUM_HEIGHT_STORAGE_KEY), '開いただけでは覚えた値を書き換えない').toBe('120');
	});
});

// ---------------------------------------------------------------------------
// AC-105-6 — ショートカットの一覧(描画)
// ---------------------------------------------------------------------------

type ShortcutRow = { keys: string; action: string };
type ShortcutGroup = { title: string; rows: ShortcutRow[] };

const PLAYBACK: ShortcutGroup = {
	title: 'Playback',
	rows: [
		{ keys: 'Space', action: 'Play / Pause' },
		{ keys: 'Shift + . / Shift + ,', action: 'Speed up / down (> / <)' },
	],
};
const FRAME_STEP: ShortcutGroup = {
	title: 'Frame Step',
	rows: [
		{ keys: '← / →', action: '1 frame back / forward' },
		{ keys: 'Shift + ← / →', action: '10 frames back / forward' },
	],
};
const SEEK: ShortcutGroup = {
	title: 'Seek',
	rows: [
		{ keys: '← / →', action: '5 s back / forward' },
		{ keys: 'Shift + ← / →', action: '1 s back / forward' },
	],
};
const WAVEFORM: ShortcutGroup = {
	title: 'Waveform',
	rows: [
		{ keys: 'Option + scroll', action: 'Zoom in / out' },
		{ keys: 'Shift + scroll', action: 'Move along' },
	],
};

/** 実装の関数を読む(無いときは、読んだケースだけが赤)。結果は題と行だけの素の形にする。 */
async function shortcutGroupsFromModule(kind: Kind, frameStepping: boolean): Promise<ShortcutGroup[]> {
	const path = '../lib/media-shortcuts';
	let mod: { mediaShortcutGroups: (kind: Kind, options: { frameStepping: boolean }) => ShortcutGroup[] };
	try {
		mod = (await import(/* @vite-ignore */ path)) as typeof mod;
	} catch (error) {
		throw new Error(
			`src/lib/media-shortcuts.ts を読めない(要件105 契約4 のモジュールがまだ無い): ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	return mod
		.mediaShortcutGroups(kind, { frameStepping })
		.map((g) => ({ title: g.title, rows: g.rows.map((r) => ({ keys: r.keys, action: r.action })) }));
}

/** 一覧の要素。ビューアにちょうど 1 つあることも見る。 */
function shortcutList(): HTMLElement {
	const lists = document.querySelectorAll('.media-shortcuts');
	expect(lists.length, 'ショートカットの一覧(.media-shortcuts)はビューアにちょうど 1 つ').toBe(1);
	return lists[0] as HTMLElement;
}

/** 描かれた一覧を、組の題と行(`<kbd>` の文字・残りの文字)に読む(判断の記録 4)。 */
function drawnGroups(list: HTMLElement): ShortcutGroup[] {
	return Array.from(list.querySelectorAll('.media-shortcuts-group')).map((g) => ({
		title: norm(g.querySelector('.media-shortcuts-title')?.textContent),
		rows: Array.from(g.querySelectorAll('.media-shortcuts-item')).map((item) => {
			const keys = item.querySelectorAll('kbd');
			expect(keys.length, `1 行に <kbd> はちょうど 1 つ(行: ${norm(item.textContent)})`).toBe(1);
			const rest = item.cloneNode(true) as HTMLElement;
			rest.querySelector('kbd')?.remove();
			return { keys: norm(keys[0]?.textContent), action: norm(rest.textContent) };
		}),
	}));
}

/** 置き場(列のすぐ後の兄弟・列の中に無い)と読み上げ(role=group・aria-label・aria-hidden でない)。 */
function expectShortcutListPlacement(kind: Kind): HTMLElement {
	const list = shortcutList();
	const buttons = row(kind);
	expect(buttons.nextElementSibling, '一覧は列のすぐ後の兄弟').toBe(list);
	expect(buttons.contains(list), '一覧は列の中に無い').toBe(false);
	// 列の子は 3 つの組だけのまま(一覧を列の中に置くと、中央の組が真ん中からずれる)。
	expect(
		Array.from(buttons.children).map((c) => c.className.match(/controls-(left|center|right)/)?.[1] ?? c.className),
		'列の直下は左・中央・右の 3 つの組だけ',
	).toEqual(['left', 'center', 'right']);

	expect(list.getAttribute('role')).toBe('group');
	expect(list.getAttribute('aria-label')).toBe('Keyboard Shortcuts');
	expect(screen.getByRole('group', { name: 'Keyboard Shortcuts' }), '読み上げに出るまとまり').toBe(list);
	expect(list.closest('[aria-hidden="true"]'), '一覧もその祖先も aria-hidden でない').toBeNull();
	expect(list.querySelector('[aria-hidden="true"]'), '一覧の中身を aria-hidden にしない').toBeNull();
	return list;
}

/** 一覧の中身が、契約4 の 1 の字面と、関数の結果の両方と同じ。 */
async function expectShortcutListContent(kind: Kind, frameStepping: boolean, expected: ShortcutGroup[]): Promise<void> {
	const list = shortcutList();
	const drawn = drawnGroups(list);
	expect(drawn, '組の題と各行のキー・文(契約4 の 1)').toEqual(expected);
	const rowCount = expected.reduce((n, g) => n + g.rows.length, 0);
	expect(list.querySelectorAll('kbd').length, '<kbd> は行の数だけ').toBe(rowCount);
	expect(drawn, 'mediaShortcutGroups の結果どおり').toEqual(await shortcutGroupsFromModule(kind, frameStepping));
}

describe('AC-105-6 ショートカットの一覧: 列のすぐ下(列の外の兄弟)に、機能でまとめた組が並ぶ', () => {
	it('動画(索引あり): 置き場と読み上げ・組は Playback・Frame Step・Waveform・各行は契約どおり(10 frames)', async () => {
		await mountVideo({ indexed: true });
		expectShortcutListPlacement('video');
		await expectShortcutListContent('video', true, [PLAYBACK, FRAME_STEP, WAVEFORM]);
	});

	it('動画(フレームの情報なし): Frame Step の組が出ない(Playback・Waveform だけ)', async () => {
		await mountVideo({ indexed: false });
		const list = expectShortcutListPlacement('video');
		await expectShortcutListContent('video', false, [PLAYBACK, WAVEFORM]);
		expect(within(list).queryByText('Frame Step')).toBeNull();
		expect(norm(list.textContent)).not.toContain('frame');
	});

	it('音声: 置き場と読み上げ・組は Playback・Seek・Waveform・各行は契約どおり(5 s・1 s)', async () => {
		await mountAudio();
		const list = expectShortcutListPlacement('audio');
		await expectShortcutListContent('audio', false, [PLAYBACK, SEEK, WAVEFORM]);
		expect(within(list).queryByText('Frame Step')).toBeNull();
	});

	it('狭いとき(compact)も一覧は出たままで、中身は同じ(隠さない。右が見切れるのは CSS と実機のゲート)', async () => {
		const edge = await compactEdge();
		rowWidth = Math.max(1, edge - 1);

		await mountVideo({ indexed: true });
		await vi.waitFor(() => expect(row('video').classList.contains('compact')).toBe(true));
		expectShortcutListPlacement('video');
		await expectShortcutListContent('video', true, [PLAYBACK, FRAME_STEP, WAVEFORM]);
		cleanup();

		await mountAudio();
		await vi.waitFor(() => expect(row('audio').classList.contains('compact')).toBe(true));
		expectShortcutListPlacement('audio');
		await expectShortcutListContent('audio', false, [PLAYBACK, SEEK, WAVEFORM]);
	});
});

// ---------------------------------------------------------------------------
// AC-105-9 — プレーヤーの aria-label と数は変わらない
// ---------------------------------------------------------------------------

describe('AC-105-9 不変: プレーヤー(role="application")は 1 つで、aria-label の字面は今のまま', () => {
	it('動画: Video player (clip.mp4). Space to play/pause, ←/→ to step one frame, Shift+←/→ to step 10 frames', async () => {
		await mountVideo({ indexed: true });
		const players = document.querySelectorAll('[role="application"]');
		expect(players.length, 'role="application" の数').toBe(1);
		expect(players[0]!.getAttribute('aria-label')).toBe(
			'Video player (clip.mp4). Space to play/pause, ←/→ to step one frame, Shift+←/→ to step 10 frames',
		);
	});

	it('音声: Audio player (take.wav). Space to play/pause, ←/→ to seek 5 s, Shift+←/→ to seek 1 s', async () => {
		await mountAudio();
		const players = document.querySelectorAll('[role="application"]');
		expect(players.length, 'role="application" の数').toBe(1);
		expect(players[0]!.getAttribute('aria-label')).toBe(
			'Audio player (take.wav). Space to play/pause, ←/→ to seek 5 s, Shift+←/→ to seek 1 s',
		);
	});
});
