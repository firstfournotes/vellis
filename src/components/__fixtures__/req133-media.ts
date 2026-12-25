/**
 * 要件133 ステージ2 の配線テストの道具: jsdom の `<video>`/`<audio>` に、再生状態とシークの観測口を被せる。
 * VideoViewer.req133・VideoViewer.req133-webm・AudioViewer.req133・TabContent.req133b の wiring テストが使う。
 *
 * jsdom はメディアを読まず、`play`/`pause` も持たない。ここでは本物と同じ順でイベントを出す:
 * `currentTime` への代入 → `seeking` → (`stall` でなければ)`seeked`、`play()` → `play`、`pause()` → `pause`。
 */
import { vi, type Mock } from 'vitest';

export interface FakeMedia {
	el: HTMLMediaElement;
	/** アプリが `currentTime` に代入した値(代入順)。 */
	assigned: number[];
	/** true の間はシークが終わらない。 */
	stall: boolean;
	/** 終わらなかったシークを終わらせる(本物と同じ順= `seeking` が false → `timeupdate` → `seeked`)。 */
	endSeek: () => void;
	readyState: number;
	paused: () => boolean;
	play: Mock<() => Promise<void>>;
	pause: Mock<() => void>;
	/** 再生が進んだ(代入ではない。`timeupdate` を出す)。 */
	advanceTo: (seconds: number) => void;
}

export function fakeMedia(el: HTMLMediaElement, options: { duration?: number; readyState?: number } = {}): FakeMedia {
	let time = 0;
	let paused = true;
	let seeking = false;
	const media: FakeMedia = {
		el,
		assigned: [],
		stall: false,
		endSeek: () => {
			media.stall = false;
			seeking = false;
			el.dispatchEvent(new Event('timeupdate'));
			el.dispatchEvent(new Event('seeked'));
		},
		readyState: options.readyState ?? 1,
		paused: () => paused,
		play: vi.fn(async () => {
			paused = false;
			el.dispatchEvent(new Event('play'));
		}),
		pause: vi.fn(() => {
			if (paused) return;
			paused = true;
			el.dispatchEvent(new Event('pause'));
		}),
		advanceTo: (seconds) => {
			time = seconds;
			el.dispatchEvent(new Event('timeupdate'));
		},
	};
	Object.defineProperty(el, 'currentTime', {
		configurable: true,
		get: () => time,
		set: (value: number) => {
			time = value;
			media.assigned.push(value);
			seeking = true;
			el.dispatchEvent(new Event('seeking'));
			if (media.stall) return;
			queueMicrotask(() => {
				seeking = false;
				el.dispatchEvent(new Event('seeked'));
			});
		},
	});
	const getter = (name: string, get: () => unknown) => Object.defineProperty(el, name, { configurable: true, get });
	getter('seeking', () => seeking);
	getter('paused', () => paused);
	getter('readyState', () => media.readyState);
	getter('duration', () => options.duration ?? 10);
	Object.defineProperty(el, 'play', { configurable: true, value: media.play });
	Object.defineProperty(el, 'pause', { configurable: true, value: media.pause });
	return media;
}

/** observe された要素を microtask で 1 回だけ知らせる ResizeObserver(jsdom に無い)。 */
export class ImmediateResizeObserver {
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

/** URL の `load=` の id。 */
export const loadOf = (url: string | null | undefined): string | null => /[?&]load=([^&]+)/.exec(url ?? '')?.[1] ?? null;

/** 待ちの表示の文(無ければ null)。 */
export const statusText = (): string | null => document.querySelector('.media-status')?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
