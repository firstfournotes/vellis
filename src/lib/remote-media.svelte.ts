/**
 * 要件133 契約5・11・12: ssh の動画・音声を VideoViewer / AudioViewer で再生するときの、読み取り・待ち・失敗。
 *
 * WebKit は 1 つの答えを 10 秒ほどしか待たず、待っていることも、あきらめたことも教えない(scripts/req133/README.md §2・§4)。
 * 音と時計だけが先へ進む。そこで Rust(src-tauri/src/commands/asset_load.rs)が、答えが遅いこと・届いたことをこの窓に知らせ、
 * ここが要素を止めて `Buffering…` を出し、届いたら続ける(位置= `#resumePosition`)。
 *
 * webm だけは、WebKit が `<video src>` に全体を求めるので MediaSource で足す(`webm-source.ts`)。待ちは要素の `waiting` で分かり、
 * WebKit が自分で止まって自分で続けるので、ここは表示だけを出す。
 *
 * 手元のファイルでは使わない(要素も `src` も今までどおり)。
 */
import {
	ASSET_LOAD_PROGRESS_EVENT,
	ASSET_LOAD_STATE_EVENT,
	assetSrcWithLoad,
	newLoadId,
	stopAssetLoad,
	type AssetLoadProgress,
	type AssetLoadState,
} from './asset-load';
import { listen } from './events';
import { pdfLoadingMessage } from './pdf-viewing';
import { sanitizeUntrustedText } from './untrusted-text';
import { WebmReadError, openWebmSource, type WebmSource } from './webm-source';

/** コマが時計からこれより遅れたら止める(秒)。 */
const LATE_FRAME_SECONDS = 0.5;
/** コマの遅れで止めたあと、待ちの知らせが来なければ続けるまで(ms)。知らせは 1 秒で来る。 */
const NO_WAIT_MS = 2000;
/** WebKit が 1 つの答えをあきらめるころ(ms)。これより長く待った要素は、使えなくなっていることがある。 */
const GIVE_UP_MS = 9000;
/** webm のシークがこれより長くかかったら `Buffering…` を出す(ms)。止めているときのシークでは `waiting` が来ない。 */
const LATE_SEEK_MS = 1000;
/** 音声の待ちで、続けるときに戻す時間(秒。再生の速さを掛ける)。知らせは要求から 1 秒後に来て、その間は音の無いまま時計が進む。 */
const UNHEARD_SECONDS = 1;
/** コマの時刻が分からない動画で、続けるときに最後のコマへ戻す幅の上限(秒)。これより長ければ、同じコマが続く所とみなす。 */
const MAX_REWIND_SECONDS = 3;
/** 同じコマの遅れで止める回数。コマの時刻が分からない動画では 1 回(1 つのコマが長く続くだけかもしれない)。 */
const MAX_STOPS_AT_FRAME = 3;

/** ssh のファイルか。 */
export function isRemoteMedia(uri: string): boolean {
	return /^ssh:/i.test(uri);
}

export interface RemoteMediaOptions {
	/**
	 * 要素を作り直す。`at`(秒。null= まだどこも出していない)へは、新しい要素の `loadedmetadata` で戻す。
	 * 再生の続きはこちらがする。
	 */
	rebuild: (at: number | null) => void;
	/** `time` のコマの次のコマの時刻(秒。最後のコマなら Infinity)。コマの時刻が分からない動画では null。 */
	nextFrameTime?: (time: number) => number | null;
}

export class RemoteMedia {
	/** 要素に渡すもの。`of`= 元の src、`src`= 読み取りの id を付けた URL(webm を足していくときは undefined)。null= まだ置かない。 */
	placed = $state.raw<{ of: string; src: string | undefined } | null>(null);
	/** 要素のメタデータが読めた。波形の読み取りはこのあとに始める(契約14)。 */
	opened = $state(false);
	/** 読めなかった理由の 1 行(分からなければ空)。null= 失敗していない。 */
	failure = $state<string | null>(null);
	/** 待っている(要素は止めてある)か、作り直した要素の準備ができていない。この間の再生・一時停止は `togglePlay` で覚えだけを変える。 */
	held = $state(false);
	/** 読めたら再生するか(`held` の間)。 */
	resumes = $state(false);

	/** `Buffering…` を出すか。 */
	#buffering = $state(false);
	/** 全体を読んでいる webm の、読んだ量。 */
	#loading = $state.raw<{ name: string; read: number; total: number | null } | null>(null);

	/** 要素に重ねる待ちの文。待っていなければ null。 */
	status = $derived.by(() => {
		if (this.failure !== null) return null;
		if (this.#loading) return pdfLoadingMessage(this.#loading.name, this.#loading.read, this.#loading.total);
		return this.#buffering ? 'Buffering…' : null;
	});

	readonly #options: RemoteMediaOptions;
	#el: HTMLMediaElement | null = null;
	#isWebm = false;
	#webm: WebmSource | null = null;

	/** 待ちを始めた時刻(ms)。null= 待っていない。 */
	#since: number | null = null;
	/** 続ける位置(秒)。null= まだどこも出していない。 */
	#at: number | null = null;
	/** 再生中の要素を止めた(続けるときに `#at` へ戻す)。 */
	#stopped = false;
	/** 待っている間に要素が `error` を出した。 */
	#broken = false;
	#noWaitTimer: ReturnType<typeof setTimeout> | undefined;

	/** 最後に出たコマ(秒)。null= シークのあと・見えなかったあとで、まだ出ていない。 */
	#frame: number | null = null;
	/** シークの行き先(秒)。そこに合うコマが出たら null。それまでに届くのは、前の場所のコマ。 */
	#sought: number | null = null;
	/** 再生を始めた・シークした位置(秒)。ここより前は鳴らし終えたか、利用者が飛ばした所なので、音声の待ちでも戻らない。 */
	#from = 0;
	/** 遅れて止めたときのコマと、続けて止めた回数。 */
	#late = { frame: -1, stops: 0 };

	constructor(options: RemoteMediaOptions) {
		this.#options = options;
	}

	/** 読み始める。返り値を呼ぶとやめる(閉じた・別のファイルになった・読み直す)。 */
	open(src: string, name: string): () => void {
		const load = newLoadId();
		const url = assetSrcWithLoad(src, load);
		let ended = false;
		const heard: (() => void)[] = [];
		const hear = async <T extends { load: string }>(event: string, handler: (payload: T) => void) => {
			try {
				const off = await listen<T>(event, ({ payload }) => {
					if (!ended && payload.load === load) handler(payload);
				});
				if (ended) off();
				else heard.push(off);
			} catch {
				// Outside Tauri: the element is shown without the notices.
			}
		};
		const place = (webm: WebmSource | null) => {
			this.#webm = webm;
			this.placed = { of: src, src: webm ? undefined : url };
		};

		this.#reset();
		this.opened = false;
		this.failure = null;
		this.#isWebm = /\.webm$/i.test(name);
		void (async () => {
			if (!this.#isWebm) {
				await hear<AssetLoadState>(ASSET_LOAD_STATE_EVENT, (payload) => this.#told(payload));
				if (!ended) place(null);
				return;
			}
			this.#loading = { name, read: 0, total: null };
			await hear<AssetLoadProgress>(ASSET_LOAD_PROGRESS_EVENT, ({ read, total, error }) => {
				if (error !== null) this.#fail(error);
				else if (this.#loading) this.#loading = { name, read, total: total ?? this.#loading.total };
			});
			if (ended) return;
			try {
				const onFailure = (reason: string) => {
					if (!ended) this.#fail(reason);
				};
				const webm = await openWebmSource(url, { ended: () => ended, onFailure });
				if (!ended) place(webm);
			} catch (err) {
				if (!ended) this.#fail(err instanceof WebmReadError ? err.message : '');
			}
		})();

		return () => {
			ended = true;
			for (const off of heard) off();
			this.#reset();
			this.placed = null;
			void stopAssetLoad(load);
		};
	}

	/** 置いた要素を見る。返り値を呼ぶとやめる(要素が替わった・外れた)。 */
	attach(el: HTMLMediaElement): () => void {
		this.#el = el;
		this.#frame = null;
		this.#sought = null;
		this.#from = el.currentTime;
		const offs: (() => void)[] = [];
		const on = (target: EventTarget, events: string[], handler: () => void) => {
			for (const event of events) {
				target.addEventListener(event, handler);
				offs.push(() => target.removeEventListener(event, handler));
			}
		};
		on(el, ['loadedmetadata'], () => (this.opened = true));
		on(el, ['seeking'], () => {
			this.#frame = null;
			this.#sought = el.currentTime;
		});
		if (this.#isWebm) this.#watchWebm(el, on, offs);
		else this.#watch(el, on);
		return () => {
			for (const off of offs) off();
			if (this.#el === el) this.#el = null;
		};
	}

	#watchWebm(
		el: HTMLMediaElement,
		on: (target: EventTarget, events: string[], handler: () => void) => void,
		offs: (() => void)[],
	): void {
		on(el, ['loadedmetadata'], () => (this.#loading = null));
		const webm = this.#webm;
		if (!webm) return;
		let lateSeek: ReturnType<typeof setTimeout> | undefined;
		on(el, ['waiting'], () => (this.#buffering = true));
		on(el, ['seeking'], () => {
			clearTimeout(lateSeek);
			lateSeek = setTimeout(() => (this.#buffering = true), LATE_SEEK_MS);
		});
		on(el, ['playing', 'canplay', 'seeked'], () => {
			clearTimeout(lateSeek);
			this.#buffering = false;
		});
		offs.push(webm.attach(el), () => {
			clearTimeout(lateSeek);
			this.#buffering = false;
		});
	}

	#watch(el: HTMLMediaElement, on: (target: EventTarget, events: string[], handler: () => void) => void): void {
		on(el, ['timeupdate'], () => this.#checkFrame(el));
		on(el, ['play'], () => (this.#from = el.currentTime));
		on(el, ['seeking'], () => {
			this.#from = el.currentTime;
			if (this.#since !== null) this.#at = el.currentTime;
		});
		// 見えない間、コマは出ない。
		on(document, ['visibilitychange'], () => (this.#frame = null));
		// ビューアの loadedmetadata(位置を戻す)のあとに来る。
		on(el, ['loadedmetadata'], () => {
			if (this.#since === null && this.held) this.#go(el);
		});
	}

	/**
	 * コマが出た(`requestVideoFrameCallback` の mediaTime)。シークの前の場所のコマなら、数えずに偽を返す
	 * (前の場所のコマは、`seeking` のあとにも、`seeked` のあとにも遅れて届く)。
	 */
	frameShown(mediaTime: number): boolean {
		const el = this.#el;
		// `seeking` のイベントは、シークが始まったあとで届く。
		const sought = el?.seeking ? el.currentTime : this.#sought;
		if (el && sought !== null) {
			if (mediaTime - el.currentTime > LATE_FRAME_SECONDS || this.#lag(mediaTime, sought) > LATE_FRAME_SECONDS) return false;
			this.#sought = null;
		}
		this.#frame = document.visibilityState === 'visible' ? mediaTime : null;
		return true;
	}

	/** `frame` のコマが、時計(`now`)からどれだけ遅れているか(秒)。次のコマの時刻が分かれば、そこから数える(1 つのコマが長く続く所は遅れではない)。 */
	#lag(frame: number, now: number): number {
		return now - (this.#options.nextFrameTime?.(frame) ?? frame);
	}

	/** 待ちのあとに続ける位置(秒)。 */
	#resumePosition(el: HTMLMediaElement): number {
		const now = el.currentTime;
		if (el.seeking) return now;
		if (el instanceof HTMLAudioElement) {
			return el.paused ? now : Math.max(this.#from, now - UNHEARD_SECONDS * el.playbackRate);
		}
		const frame = this.#frame;
		if (frame === null || frame > now) return now;
		const next = this.#options.nextFrameTime?.(frame) ?? null;
		if (next === null) return now - frame > MAX_REWIND_SECONDS ? now : frame;
		if (next > now) return now;
		// 出なかったのは次のコマから。長く続いたコマの始まりまでは戻らない。
		return Math.max(frame, next - LATE_FRAME_SECONDS);
	}

	/** 待っている間の再生・一時停止。読めたら再生するかどうかだけを変える。 */
	togglePlay(): void {
		this.resumes = !this.resumes;
	}

	/** タブが裏に回った。読めても再生しない(要件92 契約14 の 2)。 */
	forgetPlay(): void {
		this.resumes = false;
	}

	/** 要素の `error`。待っている間のもの(WebKit があきらめた)なら真を返し、読めたときに作り直す。 */
	tookError(): boolean {
		if (this.#since === null) return false;
		this.#broken = true;
		return true;
	}

	#told({ state, reason }: AssetLoadState): void {
		if (state === 'failed') {
			this.#fail(reason ?? '');
		} else if (state === 'waiting') {
			clearTimeout(this.#noWaitTimer);
			this.#hold();
		} else {
			this.#continue();
		}
	}

	#fail(reason: string): void {
		this.#reset();
		this.failure = sanitizeUntrustedText(reason);
	}

	#reset(): void {
		clearTimeout(this.#noWaitTimer);
		this.held = false;
		this.resumes = false;
		this.#buffering = false;
		this.#loading = null;
		this.#webm = null;
		this.#since = null;
		this.#at = null;
		this.#stopped = false;
		this.#broken = false;
		this.#frame = null;
		this.#sought = null;
		this.#late = { frame: -1, stops: 0 };
	}

	/** 止めて、位置と再生中だったかを覚える。 */
	#hold(): void {
		if (this.#since !== null || this.failure !== null) return;
		this.#since = Date.now();
		this.#broken = false;
		this.held = true;
		this.#buffering = true;
		const el = this.#el;
		if (!el) return;
		if (el.readyState >= el.HAVE_METADATA) this.#at = this.#resumePosition(el);
		if (!el.paused) {
			this.#stopped = true;
			this.resumes = true;
			el.pause();
		}
	}

	/** 読めた。覚えたところから続ける。 */
	#continue(): void {
		if (this.#since === null) return;
		clearTimeout(this.#noWaitTimer);
		const long = Date.now() - this.#since > GIVE_UP_MS;
		this.#since = null;
		this.#buffering = false;
		const el = this.#el;
		const opened = el !== null && el.readyState >= el.HAVE_METADATA;
		// 止まったままの要素は、WebKit があきらめたあとは読み直さない(`seeked` を出すので `seeking` では分からない。絵は前の位置のまま)。
		if (this.#broken || (long && (!opened || el.seeking || !this.resumes))) {
			this.#stopped = false;
			this.#options.rebuild(this.#at);
		} else if (opened) {
			if (this.#stopped && this.#at !== null) el.currentTime = this.#at;
			this.#go(el);
		}
		// どちらでもなければ、要素の `loadedmetadata` で続ける。
	}

	#go(el: HTMLMediaElement): void {
		const play = this.resumes;
		this.held = false;
		this.resumes = false;
		this.#stopped = false;
		if (play) void el.play().catch((err) => console.warn('play failed after a wait:', err));
	}

	/** 再生中なのにコマが時計から遅れていたら止める(WebKit は `waiting` を出さず、時計だけを進める)。 */
	#checkFrame(el: HTMLMediaElement): void {
		const frame = this.#frame;
		if (frame === null || this.#since !== null || el.paused || el.seeking || document.visibilityState !== 'visible') return;
		if (this.#lag(frame, el.currentTime) <= LATE_FRAME_SECONDS) return;
		const stops = Math.abs(frame - this.#late.frame) < 0.001 ? this.#late.stops + 1 : 1;
		const known = (this.#options.nextFrameTime?.(frame) ?? null) !== null;
		if (stops > (known ? MAX_STOPS_AT_FRAME : 1)) return;
		this.#late = { frame, stops };
		this.#hold();
		// 答えが 1 秒以内に返っていれば、待ちの知らせは来ない。
		this.#noWaitTimer = setTimeout(() => this.#continue(), NO_WAIT_MS);
	}
}
