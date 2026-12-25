/**
 * 要件133 契約11: リモートの webm を少しずつ読むための、DOM を持たない部分。
 *
 * WebKit は `<video src>` の webm に、`Range` なしで全体を求める(scripts/req133/README.md §4)。そこで ssh の webm だけ、
 * 画面が頭と Cues(時刻 → Cluster の位置の表)を読み、要るところだけを MediaSource に足す(`webm-source.ts`)。
 * ここは webm(EBML)の頭・Cues の読み取りと、次に読む範囲の計算だけ。壊れた中身でも投げない。
 */

/** 1 回に読む量。 */
export const WEBM_CHUNK_BYTES = 256 * 1024;
/** 今の位置の先に、これだけ溜まっていれば読まない(秒)。 */
export const WEBM_AHEAD_SECONDS = 10;

export interface WebmHead {
	/** `video/webm; codecs="vp9,opus"`。知らない CodecID が 1 つでもあれば null。 */
	mimeType: string | null;
	/** 秒。Info に無ければ null。 */
	duration: number | null;
	/** Cues のバイト位置。無ければ null。 */
	cuesAt: number | null;
	/** Segment の中身の先頭。Cues の中の位置はここから数える。 */
	segmentAt: number;
	/** 時刻の 1 目盛り(秒)。 */
	tickSeconds: number;
}

/** 秒と、Cluster の先頭のバイト位置(ファイルの先頭から)。 */
export interface WebmCue {
	time: number;
	at: number;
}

const ID = {
	ebml: 0x1a45dfa3,
	segment: 0x18538067,
	seekHead: 0x114d9b74,
	seek: 0x4dbb,
	seekId: 0x53ab,
	seekPosition: 0x53ac,
	info: 0x1549a966,
	timecodeScale: 0x2ad7b1,
	duration: 0x4489,
	tracks: 0x1654ae6b,
	trackEntry: 0xae,
	codecId: 0x86,
	cluster: 0x1f43b675,
	cues: 0x1c53bb6b,
	cuePoint: 0xbb,
	cueTime: 0xb3,
	cueTrackPositions: 0xb7,
	cueClusterPosition: 0xf1,
};

/** CodecID → MediaSource の書き方。AV1 は段とビット数まで書く決まりなので、よくある値にする。 */
const CODECS: Record<string, string> = {
	V_VP8: 'vp8',
	V_VP9: 'vp9',
	V_AV1: 'av01.0.08M.08',
	A_OPUS: 'opus',
	A_VORBIS: 'vorbis',
};

/** 要素 1 つ。`at`= ID の位置、`[start, end)`= 中身(大きさが不明なら `end` は Infinity)。 */
interface Element {
	id: number;
	at: number;
	start: number;
	end: number;
}

/** `at` から始まる要素の頭。足りない・壊れているときは null。 */
function elementAt(bytes: Uint8Array, at: number): Element | null {
	const id = vint(bytes, at, 4);
	const size = id && vint(bytes, id.next, 8);
	if (!id || !size) return null;
	const length = size.unknown ? Infinity : size.value;
	return { id: id.raw, at, start: size.next, end: size.next + length };
}

/** 可変長の数。`raw` は長さの印を含めた値(ID はこちらで書く)。 */
function vint(bytes: Uint8Array, at: number, maxWidth: number): { raw: number; value: number; unknown: boolean; next: number } | null {
	const first = bytes[at];
	if (!first) return null;
	const width = Math.clz32(first) - 23;
	if (width > maxWidth || at + width > bytes.length) return null;
	const mask = 0xff >> width;
	let raw = first;
	let value = first & mask;
	let unknown = value === mask;
	for (let i = at + 1; i < at + width; i++) {
		raw = raw * 256 + bytes[i];
		value = value * 256 + bytes[i];
		unknown &&= bytes[i] === 0xff;
	}
	return { raw, value, unknown, next: at + width };
}

/** `[from, to)` に並ぶ要素。最後の 1 つは、中身が途中で切れていることがある。 */
function* elements(bytes: Uint8Array, from: number, to: number): Generator<Element> {
	let at = from;
	while (at < Math.min(to, bytes.length)) {
		const found = elementAt(bytes, at);
		if (!found) return;
		yield found;
		at = found.end;
	}
}

/** 要素の中に並ぶ、全部届いている要素。 */
function* children(bytes: Uint8Array, parent: Element): Generator<Element> {
	for (const child of elements(bytes, parent.start, parent.end)) {
		if (child.end <= bytes.length) yield child;
	}
}

function uint(bytes: Uint8Array, { start, end }: Element): number {
	let value = 0;
	for (let i = start; i < end; i++) value = value * 256 + bytes[i];
	return value;
}

function float(bytes: Uint8Array, { start, end }: Element): number | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (end - start === 8) return view.getFloat64(start);
	return end - start === 4 ? view.getFloat32(start) : null;
}

/**
 * ファイルの先頭の塊から。webm でない・トラックの表まで届いていないときは null。
 */
export function readWebmHead(bytes: Uint8Array): WebmHead | null {
	const ebml = elementAt(bytes, 0);
	if (ebml?.id !== ID.ebml) return null;
	const segment = elementAt(bytes, ebml.end);
	if (segment?.id !== ID.segment) return null;

	let codecs: (string | undefined)[] | null = null;
	let ticks: number | null = null;
	let scale = 1_000_000;
	let cuesAt: number | null = null;
	for (const part of elements(bytes, segment.start, segment.end)) {
		if (part.id === ID.cluster) break;
		// Cues は頭に置いてあることもある。
		if (part.id === ID.cues) cuesAt = part.at;
		if (part.end > bytes.length) break;
		if (part.id === ID.seekHead) {
			for (const seek of children(bytes, part)) {
				const fields = [...children(bytes, seek)];
				const of = fields.find((field) => field.id === ID.seekId);
				const position = fields.find((field) => field.id === ID.seekPosition);
				if (of && position && uint(bytes, of) === ID.cues) cuesAt = segment.start + uint(bytes, position);
			}
		} else if (part.id === ID.info) {
			for (const field of children(bytes, part)) {
				if (field.id === ID.timecodeScale) scale = uint(bytes, field);
				if (field.id === ID.duration) ticks = float(bytes, field);
			}
		} else if (part.id === ID.tracks) {
			codecs = [...children(bytes, part)]
				.filter((track) => track.id === ID.trackEntry)
				.map((track) => {
					const codec = [...children(bytes, track)].find((field) => field.id === ID.codecId);
					return codec && CODECS[String.fromCharCode(...bytes.subarray(codec.start, codec.end)).replace(/\0+$/, '')];
				});
		}
	}
	if (codecs === null) return null;

	const tickSeconds = scale / 1e9;
	const duration = ticks === null ? NaN : ticks * tickSeconds;
	const known = codecs.length > 0 && codecs.every((codec) => codec !== undefined);
	return {
		mimeType: known ? `video/webm; codecs="${codecs.join(',')}"` : null,
		duration: duration > 0 && Number.isFinite(duration) ? duration : null,
		cuesAt,
		segmentAt: segment.start,
		tickSeconds,
	};
}

/** `bytes`(Cues の先頭から)の Cues の全体の長さ。Cues でない・大きさが分からなければ null。 */
export function webmCuesLength(bytes: Uint8Array): number | null {
	const cues = elementAt(bytes, 0);
	return cues?.id === ID.cues && Number.isFinite(cues.end) ? cues.end : null;
}

/** `bytes` は `cuesAt` から先。時刻の順に、Cluster ごとに 1 つ。途中で切れていれば、読めたところまで。 */
export function readWebmCues(bytes: Uint8Array, head: WebmHead): WebmCue[] {
	const element = elementAt(bytes, 0);
	if (element?.id !== ID.cues) return [];
	const cues: WebmCue[] = [];
	for (const point of children(bytes, element)) {
		if (point.id !== ID.cuePoint) continue;
		const fields = [...children(bytes, point)];
		const time = fields.find((field) => field.id === ID.cueTime);
		const track = fields.find((field) => field.id === ID.cueTrackPositions);
		const cluster = track && [...children(bytes, track)].find((field) => field.id === ID.cueClusterPosition);
		if (time && cluster) cues.push({ time: uint(bytes, time) * head.tickSeconds, at: head.segmentAt + uint(bytes, cluster) });
	}
	cues.sort((a, b) => a.time - b.time || a.at - b.at);
	return cues.filter((cue, i) => i === 0 || cue.at > cues[i - 1].at);
}

/** シークの行き先を含む Cluster の先頭(その時刻以前で最後の Cue。先頭の Cue より前なら先頭の Cue)。 */
export function webmSeekPosition(cues: WebmCue[], time: number): number {
	return (cues.findLast((cue) => cue.time <= time) ?? cues[0]).at;
}

/**
 * 次に読む範囲(両端を含む)。`aheadSeconds`= 今の位置の先に溜まっている秒数。足りていれば・末尾まで来ていれば null。
 */
export function nextWebmRange(position: number, total: number, aheadSeconds: number): { start: number; end: number } | null {
	if (aheadSeconds > WEBM_AHEAD_SECONDS || position >= total) return null;
	return { start: position, end: Math.min(position + WEBM_CHUNK_BYTES, total) - 1 };
}

/** 少しずつ読めるか。偽なら `<video src>` で全体を読む。 */
export function canStreamWebm(head: WebmHead | null, cues: WebmCue[], isTypeSupported: (type: string) => boolean): boolean {
	return (
		head !== null &&
		head.cuesAt !== null &&
		head.duration !== null &&
		head.mimeType !== null &&
		cues.length > 0 &&
		isTypeSupported(head.mimeType)
	);
}
