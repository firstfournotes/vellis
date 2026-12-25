/**
 * 要件133 ステージ2 のテストのフィクスチャ: 合成の webm(EBML)。src/lib/webm-stream.req133.acceptance.test.ts と
 * src/components/VideoViewer.req133-webm.wiring.test.ts が使う。映像・音声の中身は入っていない(箱の位置と時刻だけが本物の形)。
 *
 * 並び: EBML ヘッダ・Segment( SeekHead・Info・Tracks・Cluster × n・Cues )。
 * Cluster の中身は、4 バイトごとに**そのバイト位置そのもの**(u32・大きい桁が先)を書いてある。切り出した塊がファイルのどこかを、
 * 中身だけから言える(`offsetOf`)。
 */

export interface WebmOptions {
	/** Cluster の数(1 つ `clusterSeconds` 秒)。 */
	clusters?: number;
	clusterSeconds?: number;
	clusterBytes?: number;
	/** CodecID。null= そのトラックなし。 */
	video?: string | null;
	audio?: string | null;
	/** Cues(と SeekHead の中の指し示し)を置くか。 */
	cues?: boolean;
	duration?: boolean;
	/** Segment の大きさを「不明」(0x01FFFFFFFFFFFFFF)にする。 */
	unknownSegmentSize?: boolean;
}

export interface WebmFixture {
	bytes: Uint8Array;
	/** 秒。 */
	duration: number;
	/** 各 Cluster の先頭のバイト位置と、始まりの秒。 */
	clusters: { time: number; at: number }[];
	/** Cues の先頭のバイト位置(無ければ null)。 */
	cuesAt: number | null;
}

const concat = (parts: Uint8Array[]): Uint8Array => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

/** 8 バイトの大きさ(値を埋めても長さが変わらないように、いつも 8 バイトで書く)。 */
const size8 = (n: number): number[] => {
	const out = [0x01];
	for (let i = 6; i >= 0; i--) out.push(Math.floor(n / 2 ** (8 * i)) % 256);
	return out;
};
const uint = (n: number, width = 8): Uint8Array => Uint8Array.from({ length: width }, (_, i) => Math.floor(n / 2 ** (8 * (width - 1 - i))) % 256);
const element = (id: number[], ...body: Uint8Array[]): Uint8Array => {
	const payload = concat(body);
	return concat([Uint8Array.from([...id, ...size8(payload.length)]), payload]);
};
const text = (value: string): Uint8Array => new TextEncoder().encode(value);
const float64 = (value: number): Uint8Array => {
	const out = new Uint8Array(8);
	new DataView(out.buffer).setFloat64(0, value);
	return out;
};

export function makeWebm(options: WebmOptions = {}): WebmFixture {
	const { clusters: count = 6, clusterSeconds = 2, clusterBytes = 4096, video = 'V_VP9', audio = 'A_OPUS', cues = true, duration = true } = options;
	const seconds = count * clusterSeconds;
	const track = (n: number, type: number, codec: string) =>
		element([0xae], element([0xd7], uint(n, 1)), element([0x83], uint(type, 1)), element([0x86], text(codec)));

	const ebml = element([0x1a, 0x45, 0xdf, 0xa3], element([0x42, 0x82], text('webm')));
	const segmentHead = 12; // ID 4 + 大きさ 8
	const seekHead = (cuesFrom: number) =>
		element(
			[0x11, 0x4d, 0x9b, 0x74],
			// Cues でない指し示しも混ぜる(Info)。
			element([0x4d, 0xbb], element([0x53, 0xab], Uint8Array.from([0x15, 0x49, 0xa9, 0x66])), element([0x53, 0xac], uint(100))),
			...(cues ? [element([0x4d, 0xbb], element([0x53, 0xab], Uint8Array.from([0x1c, 0x53, 0xbb, 0x6b])), element([0x53, 0xac], uint(cuesFrom)))] : []),
		);
	// TimecodeScale = 1ms(既定と同じ値を明記する)。Duration は浮動小数。
	const info = element([0x15, 0x49, 0xa9, 0x66], element([0x2a, 0xd7, 0xb1], uint(1_000_000)), ...(duration ? [element([0x44, 0x89], float64(seconds * 1000))] : []));
	const tracks = element([0x16, 0x54, 0xae, 0x6b], ...(video ? [track(1, 1, video)] : []), ...(audio ? [track(2, 2, audio)] : []));

	const segmentAt = ebml.length + segmentHead; // Segment の中身の先頭。Cues の位置はここから数える
	const firstCluster = seekHead(0).length + info.length + tracks.length;
	const clusterLength = 12 + 17 + clusterBytes; // Cluster の頭 12 + Timecode の要素 17 + 中身
	const clusters = Array.from({ length: count }, (_, i) => ({ time: i * clusterSeconds, at: segmentAt + firstCluster + i * clusterLength }));
	const cuesFrom = firstCluster + count * clusterLength;

	const clusterParts = clusters.map(({ time, at }) => {
		const timecode = element([0xe7], uint(time * 1000, 8));
		const bodyAt = at + clusterLength - clusterBytes;
		const body = new Uint8Array(clusterBytes);
		// 4 の倍数の位置に、その位置を書く。
		const view = new DataView(body.buffer);
		for (let p = Math.ceil(bodyAt / 4) * 4; p + 4 <= bodyAt + clusterBytes; p += 4) view.setUint32(p - bodyAt, p);
		return element([0x1f, 0x43, 0xb6, 0x75], timecode, body);
	});
	const cuesElement = element(
		[0x1c, 0x53, 0xbb, 0x6b],
		...clusters.map(({ time, at }) =>
			element([0xbb], element([0xb3], uint(time * 1000)), element([0xb7], element([0xf7], uint(1, 1)), element([0xf1], uint(at - segmentAt)))),
		),
	);
	const body = concat([seekHead(cuesFrom), info, tracks, ...clusterParts, ...(cues ? [cuesElement] : [])]);
	const segmentSize = options.unknownSegmentSize ? [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff] : size8(body.length);
	const bytes = concat([ebml, Uint8Array.from([0x18, 0x53, 0x80, 0x67, ...segmentSize]), body]);
	return { bytes, duration: seconds, clusters, cuesAt: cues ? segmentAt + cuesFrom : null };
}

/** 切り出した塊の先頭が、ファイルの何バイト目か(Cluster の中身を 16 バイト以上含むとき)。分からなければ null。 */
export function offsetOf(chunk: Uint8Array): number | null {
	const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
	for (let i = 0; i + 16 <= chunk.length; i++) {
		const first = view.getUint32(i);
		if (first < i || first % 4 !== 0) continue;
		if ([4, 8, 12].every((d) => view.getUint32(i + d) === first + d)) return first - i;
	}
	return null;
}
