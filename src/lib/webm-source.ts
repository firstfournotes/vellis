/**
 * 要件133 契約11・12: リモートの webm を、`Range` で少しずつ読んで MediaSource に足す。
 *
 * 計算は `webm-stream.ts`。ここは読み取り(`fetch`)と `SourceBuffer` への出し入れだけを持つ。`srcObject` で渡すので `blob:` は要らない。
 */
import { contentRangeTotal } from './asset-load';
import {
	WEBM_CHUNK_BYTES,
	canStreamWebm,
	nextWebmRange,
	readWebmCues,
	readWebmHead,
	webmCuesLength,
	webmSeekPosition,
	type WebmCue,
} from './webm-stream';

/** 読めなかった。`message` は理由の 1 行(分からなければ空)。 */
export class WebmReadError extends Error {}

/** Cues がこれより大きければ読まない(8 時間の動画でも 1MB に届かない)。 */
const MAX_CUES_BYTES = 8 * 1024 * 1024;
/** 溜まっているところの始まりと今の位置の、ここまでのずれは同じところとみなす(秒。最初のコマや音は 0 ちょうどから始まらない)。 */
const START_SLACK = 0.5;
/** 溜まっているところの終わりと、読んだところの時刻のずれ(秒。映像と音は交互に入っていて、終わりがそろわない)。 */
const END_SLACK = 1;
/** 今の位置が尺からこれより手前でなければ、終わりに着いたとみなす(秒)。 */
const AT_END_SLACK = 0.1;
/** 控えがいっぱいになったとき、今の位置の手前に残す秒数。 */
const KEEP_BEHIND_SECONDS = 10;

type MediaSourceClass = typeof MediaSource;

/** Safari 17 からは ManagedMediaSource(古い控えを WebKit が自分で捨てる)。 */
const mediaSourceClass = (): MediaSourceClass | undefined =>
	(window as { ManagedMediaSource?: MediaSourceClass }).ManagedMediaSource ?? window.MediaSource;

/** `[start, end]`(両端を含む)と、ファイル全体の大きさ。 */
async function readRange(url: string, start: number, end: number): Promise<{ bytes: Uint8Array; total: number }> {
	let response: Response;
	let bytes: Uint8Array;
	try {
		response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
		if (!response.ok) throw new WebmReadError((await response.text()).trim());
		bytes = new Uint8Array(await response.arrayBuffer());
	} catch (err) {
		throw err instanceof WebmReadError ? err : new WebmReadError('');
	}
	const total = contentRangeTotal(response);
	if (bytes.length === 0 || !total) throw new WebmReadError('');
	return { bytes, total };
}

export interface WebmSourceOptions {
	/** 真になったら、続きを読まない。 */
	ended: () => boolean;
	/** 途中で読めなくなった。 */
	onFailure: (reason: string) => void;
}

/**
 * 頭と Cues を読む。少しずつ読めない webm(Cues が無い・再生できない種類・MediaSource が無い)なら null。
 * 読めなければ `WebmReadError` を投げる。
 */
export async function openWebmSource(url: string, options: WebmSourceOptions): Promise<WebmSource | null> {
	const Source = mediaSourceClass();
	if (!Source) return null;
	const { bytes: first, total } = await readRange(url, 0, WEBM_CHUNK_BYTES - 1);
	const head = readWebmHead(first);
	if (options.ended() || !head || head.cuesAt === null || head.cuesAt >= total) return null;

	let cuesBytes = new Uint8Array(0);
	let length = 1;
	while (cuesBytes.length < length) {
		const start = head.cuesAt + cuesBytes.length;
		const { bytes } = await readRange(url, start, Math.min(start + WEBM_CHUNK_BYTES, total) - 1);
		if (options.ended()) return null;
		const joined = new Uint8Array(cuesBytes.length + bytes.length);
		joined.set(cuesBytes);
		joined.set(bytes, cuesBytes.length);
		cuesBytes = joined;
		length = Math.min(webmCuesLength(cuesBytes) ?? 0, total - head.cuesAt);
		if (length > MAX_CUES_BYTES) return null;
	}
	const cues = readWebmCues(cuesBytes, head);
	if (!canStreamWebm(head, cues, (type) => Source.isTypeSupported(type))) return null;
	// 映像と音は Cues の手前まで(Cues が頭にあれば、ファイルの終わりまで)。
	const end = head.cuesAt > cues[cues.length - 1].at ? head.cuesAt : total;
	return new WebmSource(Source, url, first, { mimeType: head.mimeType!, duration: head.duration!, cues, end }, options);
}

interface WebmPlan {
	mimeType: string;
	duration: number;
	cues: WebmCue[];
	/** 映像と音の終わりのバイト位置。 */
	end: number;
}

export class WebmSource {
	readonly #Source: MediaSourceClass;
	readonly #url: string;
	/** ファイルの先頭の塊(頭を含む)。要素を作り直したら、また最初に足す。 */
	readonly #first: Uint8Array;
	readonly #plan: WebmPlan;
	readonly #options: WebmSourceOptions;

	constructor(Source: MediaSourceClass, url: string, first: Uint8Array, plan: WebmPlan, options: WebmSourceOptions) {
		this.#Source = Source;
		this.#url = url;
		this.#first = first;
		this.#plan = plan;
		this.#options = options;
	}

	/** 要素につなぎ、今の位置の先を足し続ける。返り値を呼ぶとやめる。 */
	attach(el: HTMLMediaElement): () => void {
		const source = new this.#Source();
		let detached = false;
		let feed: Feed | null = null;
		const pump = () => feed?.pump();
		const onSeeking = () => feed?.seeked();
		source.addEventListener(
			'sourceopen',
			() => {
				if (detached) return;
				const buffer = source.addSourceBuffer(this.#plan.mimeType);
				source.duration = this.#plan.duration;
				feed = new Feed(el, source, buffer, this.#url, this.#plan, {
					...this.#options,
					ended: () => detached || this.#options.ended(),
				});
				void feed.start(this.#first);
			},
			{ once: true },
		);
		el.addEventListener('timeupdate', pump);
		el.addEventListener('seeking', onSeeking);
		// ManagedMediaSource は、これか AirPlay の別の口が無いと開かない。
		el.disableRemotePlayback = true;
		el.srcObject = source;
		return () => {
			detached = true;
			el.removeEventListener('timeupdate', pump);
			el.removeEventListener('seeking', onSeeking);
			el.srcObject = null;
		};
	}
}

/**
 * 1 つの SourceBuffer に足していく。
 *
 * 足すのは「続き」= あるバイト位置から切れ目なく。今の位置(溜まっていればその終わり)がこの続きの先にないとき
 * (シーク・別の続きで溜めたところを使い切った)は、そこを含む Cluster の先頭から新しい続きを始める。
 */
class Feed {
	/** 頭を足し終えたか。それまでは、読む位置を変えない(頭が途中で切れる)。 */
	#started = false;
	/** 続きの番号。変わったら、前の続きの答えは捨てる。 */
	#run = 0;
	/** 次に読むバイト位置。 */
	#position = 0;
	/** 今の続きを始めた位置(シークのたびに忘れる)。中身に隙間があるとき、同じところを読み直し続けない。 */
	#restartedAt: number | null = null;
	#reading = false;
	/** 古いところを消している(この間は `abort()` できない)。 */
	#removing = false;
	/** 控えがいっぱいで足せない。今の位置がここを過ぎるまで待つ(秒)。 */
	#fullUntil: number | null = null;

	constructor(
		readonly el: HTMLMediaElement,
		readonly source: MediaSource,
		readonly buffer: SourceBuffer,
		readonly url: string,
		readonly plan: WebmPlan,
		readonly options: WebmSourceOptions,
	) {}

	async start(first: Uint8Array): Promise<void> {
		this.#reading = true;
		const run = this.#run;
		await this.#append(first, run);
		this.#started = true;
		this.#done(run, first.length);
	}

	seeked(): void {
		this.#restartedAt = null;
		this.#fullUntil = null;
		this.pump();
	}

	/** 要るなら、次の 1 回を読む。何度呼んでもよい。 */
	pump(): void {
		if (!this.#started || this.options.ended() || this.source.readyState === 'closed' || this.#removing) return;
		const now = this.el.currentTime;
		if (this.#fullUntil !== null && now < this.#fullUntil) return;
		const buffered = this.#bufferedEnd(now);
		if (!this.#leadsTo(buffered ?? now, buffered !== null)) {
			if (buffered !== null && buffered >= this.plan.duration - END_SLACK) {
				this.#finish();
				return;
			}
			const at = webmSeekPosition(this.plan.cues, buffered ?? now);
			if (at !== this.#restartedAt) this.#restart(at);
		}
		if (this.#reading) return;
		const ahead = buffered !== null ? buffered - now : Math.max(0, this.#cueBefore(this.#position).time - now);
		const range = nextWebmRange(this.#position, this.plan.end, ahead);
		if (range) void this.#read(range);
		else if (this.#position >= this.plan.end) this.#finish();
	}

	/** 今の位置を含む、溜まっているところの終わり(秒)。 */
	#bufferedEnd(now: number): number | null {
		const { buffered } = this.buffer;
		for (let i = 0; i < buffered.length; i++) {
			if (buffered.start(i) - START_SLACK <= now && now < buffered.end(i)) return buffered.end(i);
		}
		return null;
	}

	#cueBefore(position: number): WebmCue {
		return this.plan.cues.findLast((cue) => cue.at <= position) ?? this.plan.cues[0];
	}

	/** 今の続きを読んでいけば `time` に届くか。`edge`= 溜まっているところの終わり(ずれを許す)。 */
	#leadsTo(time: number, edge: boolean): boolean {
		const { cues } = this.plan;
		if (this.#position >= this.plan.end) {
			// 読むものは残っていない。終わりまで溜まっていなければ(控えから捨てられた)、読み直す。
			// 終わりを告げると、尺は実際に溜まった終わりまで縮む。
			const duration = Math.min(this.plan.duration, this.source.duration);
			return time >= duration - (edge ? END_SLACK : AT_END_SLACK);
		}
		const slack = edge ? END_SLACK : 0;
		const from = this.#cueBefore(this.#position);
		const next = cues[cues.indexOf(from) + 1];
		return (from === cues[0] || from.time - slack <= time) && (!next || time < next.time + slack);
	}

	#restart(at: number): void {
		// 途中までの Cluster を忘れさせる。終わりを告げたあと(ended)は `#finish` が忘れさせてあり、次の appendBuffer で開き直る。
		if (this.source.readyState === 'open') this.buffer.abort();
		this.#run += 1;
		this.#reading = false;
		this.#position = at;
		this.#restartedAt = at;
	}

	async #read({ start, end }: { start: number; end: number }): Promise<void> {
		const run = this.#run;
		this.#reading = true;
		try {
			const { bytes } = await readRange(this.url, start, end);
			if (!this.#current(run)) return;
			if (await this.#append(bytes, run)) this.#done(run, start + bytes.length);
		} catch (err) {
			if (!this.#current(run)) return;
			this.#reading = false;
			this.options.onFailure(err instanceof WebmReadError ? err.message : '');
		}
	}

	#current(run: number): boolean {
		return run === this.#run && !this.options.ended();
	}

	#done(run: number, position: number): void {
		if (!this.#current(run)) return;
		this.#reading = false;
		this.#position = position;
		this.pump();
	}

	/** 足す。控えがいっぱいなら古いところを消して 1 回だけやり直す。それでも足せなければ偽(あとで読み直す)。 */
	async #append(bytes: Uint8Array, run: number): Promise<boolean> {
		for (const retry of [true, false]) {
			await this.#settled();
			if (!this.#current(run)) return false;
			try {
				this.buffer.appendBuffer(bytes);
				await this.#settled();
				return true;
			} catch (err) {
				if (!(err instanceof DOMException) || err.name !== 'QuotaExceededError') throw err;
				if (retry) await this.#dropOld();
			}
		}
		if (this.#current(run)) {
			this.#reading = false;
			this.#fullUntil = this.el.currentTime + 1;
		}
		return false;
	}

	/** 今の位置から離れた手前と、シークで離れた先を消す。 */
	async #dropOld(): Promise<void> {
		const now = this.el.currentTime;
		const keepTo = this.#bufferedEnd(now) ?? now;
		this.#removing = true;
		try {
			if (now > KEEP_BEHIND_SECONDS) {
				this.buffer.remove(0, now - KEEP_BEHIND_SECONDS);
				await this.#settled();
			}
			if (!this.options.ended() && keepTo + END_SLACK < this.source.duration) {
				this.buffer.remove(keepTo + END_SLACK, Infinity);
				await this.#settled();
			}
		} finally {
			this.#removing = false;
		}
	}

	#settled(): Promise<void> {
		if (!this.buffer.updating) return Promise.resolve();
		return new Promise((resolve) => this.buffer.addEventListener('updateend', () => resolve(), { once: true }));
	}

	/**
	 * 終わりまで溜まった。告げないと、要素は最後に `ended` でなく待ちになる。
	 *
	 * 今の続きは別の場所の Cluster の途中で終わっていることがある。告げたあと(ended)は `abort()` できず、次に足したときにも
	 * 解析の途中の状態が残っていて、別の Cluster を足すと decode error になる。先に忘れさせ、次はいつも Cluster の先頭から始める。
	 */
	#finish(): void {
		if (this.source.readyState !== 'open' || this.buffer.updating || this.#reading) return;
		this.buffer.abort();
		this.#position = this.plan.end;
		this.source.endOfStream();
	}
}
