/**
 * 要件133 ステージ2(周回A)の受け入れテスト(docs/requirements/req-133.md)— リモートの webm を少しずつ読むための、DOM を持たない部分。
 *
 * WebKit は `<video src>` の webm に、`Range` なしで全体を求める(scripts/req133/README.md §4)。契約11「全部を読み終える前に始まり、
 * シークすればその先だけを読む」を満たすため、ssh の webm だけ、画面が `Range` で少しずつ読んで MediaSource に足す。
 * 部品の動きは src/components/VideoViewer.req133-webm.wiring.test.ts。
 *
 * ## 確定契約(implementer はこれに従う)
 * ```ts
 * // src/lib/webm-stream.ts(新規。純関数だけ。DOM・Tauri を触らない)
 * export const WEBM_CHUNK_BYTES = 256 * 1024;   // 1 回に読む量
 * export const WEBM_AHEAD_SECONDS = 10;         // 今の位置の先に、これだけ溜まっていれば読まない
 * export interface WebmHead {
 *   mimeType: string | null;                    // `video/webm; codecs="vp9,opus"`。知らない CodecID が 1 つでもあれば null
 *   duration: number | null;                    // 秒。Info に無ければ null
 *   cuesAt: number | null;                      // Cues のバイト位置(SeekHead から)。無ければ null
 *   …                                           // Segment の先頭・TimecodeScale など、readWebmCues に要るもの(名前は自由)
 * }
 * export interface WebmCue { time: number; at: number }  // 秒・Cluster の先頭のバイト位置(ファイルの先頭から)
 * // ファイルの先頭の塊(最初の Cluster の手前までを含む)から。webm でない・足りないときは null(投げない)
 * export function readWebmHead(bytes: Uint8Array): WebmHead | null;
 * // `bytes` は cuesAt から先。時刻の順に返す。壊れている・足りないところは落とす(投げない)
 * export function readWebmCues(bytes: Uint8Array, head: WebmHead): WebmCue[];
 * // シークの行き先を含む Cluster の先頭(その時刻以前で最後の Cue。先頭の Cue より前なら先頭の Cue)
 * export function webmSeekPosition(cues: WebmCue[], time: number): number;
 * // 次に読む範囲(両端を含む)。`aheadSeconds`= 今の位置の先に溜まっている秒数。足りていれば・末尾まで来ていれば null
 * export function nextWebmRange(position: number, total: number, aheadSeconds: number): { start: number; end: number } | null;
 * // 少しずつ読めるか。偽なら、今の要素の読み方(全体)で読む
 * export function canStreamWebm(head: WebmHead | null, cues: WebmCue[], isTypeSupported: (type: string) => boolean): boolean;
 * ```
 * CodecID の写し: V_VP8 → vp8・V_VP9 → vp9・V_AV1 → av01 で始まる文字列・A_OPUS → opus・A_VORBIS → vorbis。
 *
 * ## 赤の源
 * `./webm-stream` が無い(import で赤)。
 */
import { describe, expect, test } from 'vitest';
import { makeWebm, offsetOf } from './__fixtures__/webm';
import { WEBM_AHEAD_SECONDS, WEBM_CHUNK_BYTES, canStreamWebm, nextWebmRange, readWebmCues, readWebmHead, webmSeekPosition } from './webm-stream';

const codecsOf = (type: string | null | undefined) =>
	/^video\/webm;\s*codecs="([^"]*)"$/.exec(type ?? '')?.[1].split(',').map((c) => c.trim()) ?? null;

/** 頭と Cues を読む(部品がする 2 回の読み取り)。 */
function parse(file: ReturnType<typeof makeWebm>) {
	const head = readWebmHead(file.bytes.subarray(0, file.clusters[1].at));
	const cues = head && head.cuesAt !== null ? readWebmCues(file.bytes.subarray(head.cuesAt), head) : [];
	return { head, cues };
}

describe('契約11 webm の頭を読む', () => {
	test.each([false, true])('長さ・種類・Cues の位置(Segment の大きさが不明= %s)', (unknownSegmentSize) => {
		const file = makeWebm({ unknownSegmentSize });
		const { head } = parse(file);
		expect(head).not.toBeNull();
		expect(head!.duration).toBeCloseTo(file.duration, 6);
		expect(head!.cuesAt).toBe(file.cuesAt);
		expect(codecsOf(head!.mimeType)).toEqual(['vp9', 'opus']);
	});

	test('CodecID を MediaSource の書き方に写す。音の無い映像も', () => {
		const codecs = (video: string, audio: string | null) => codecsOf(parse(makeWebm({ video, audio })).head?.mimeType);
		expect(codecs('V_VP8', 'A_VORBIS')).toEqual(['vp8', 'vorbis']);
		expect(codecs('V_VP9', null)).toEqual(['vp9']);
		expect(codecs('V_AV1', 'A_OPUS')?.[0]).toMatch(/^av01/);
		expect(parse(makeWebm({ video: 'V_UNKNOWN' })).head?.mimeType).toBeNull();
	});

	test('Cues や長さが無ければ null。webm でない・途中までの中身でも投げない', () => {
		expect(parse(makeWebm({ cues: false })).head).toMatchObject({ cuesAt: null });
		expect(parse(makeWebm({ duration: false })).head).toMatchObject({ duration: null });
		expect(readWebmHead(new Uint8Array(0))).toBeNull();
		expect(readWebmHead(new TextEncoder().encode('not a webm at all, just some text'))).toBeNull();
		const { bytes } = makeWebm();
		for (let n = 0; n < 200; n++) expect(() => readWebmHead(bytes.subarray(0, n))).not.toThrow();
	});
});

describe('契約11 Cues を読み、シークの行き先を決める', () => {
	test('Cue は Cluster の秒と、ファイルの先頭からの位置', () => {
		const file = makeWebm({ clusters: 40, clusterSeconds: 5 });
		const { cues } = parse(file);
		expect(cues.map(({ time, at }) => ({ time, at }))).toEqual(file.clusters);
	});

	test('途中で切れた Cues は、読めたところまで(投げない)', () => {
		const file = makeWebm();
		const head = readWebmHead(file.bytes)!;
		const whole = file.bytes.subarray(file.cuesAt!);
		for (let n = 0; n < whole.length; n++) {
			const cues = readWebmCues(whole.subarray(0, n), head);
			expect(file.clusters.slice(0, cues.length)).toEqual(cues.map(({ time, at }) => ({ time, at })));
		}
	});

	test('行き先を含む Cluster の先頭から読む', () => {
		const file = makeWebm({ clusters: 10, clusterSeconds: 2 });
		const { cues } = parse(file);
		const at = (i: number) => file.clusters[i].at;
		expect(webmSeekPosition(cues, 0)).toBe(at(0));
		expect(webmSeekPosition(cues, 7.9)).toBe(at(3));
		expect(webmSeekPosition(cues, 8)).toBe(at(4));
		expect(webmSeekPosition(cues, 999)).toBe(at(9));
		expect(webmSeekPosition(cues.slice(2), 1), 'before the first cue').toBe(at(2));
	});
});

describe('契約11 次に読む範囲', () => {
	test('256KiB ずつ。末尾で切る。両端を含む', () => {
		expect(WEBM_CHUNK_BYTES).toBe(256 * 1024);
		expect(nextWebmRange(0, 10_000_000, 0)).toEqual({ start: 0, end: WEBM_CHUNK_BYTES - 1 });
		expect(nextWebmRange(9_900_000, 10_000_000, 3)).toEqual({ start: 9_900_000, end: 9_999_999 });
	});

	test('先に 10 秒溜まっていれば読まない。末尾まで来ていれば読まない', () => {
		expect(WEBM_AHEAD_SECONDS).toBe(10);
		expect(nextWebmRange(1000, 10_000_000, 9.9)).not.toBeNull();
		expect(nextWebmRange(1000, 10_000_000, 10.1)).toBeNull();
		expect(nextWebmRange(10_000_000, 10_000_000, 0)).toBeNull();
	});
});

describe('契約11 少しずつ読めないときは、全体を読む', () => {
	const yes = () => true;

	test('Cues・長さ・再生できる種類がそろっているときだけ', () => {
		const good = parse(makeWebm());
		const asked: string[] = [];
		expect(canStreamWebm(good.head, good.cues, (type) => (asked.push(type), true))).toBe(true);
		expect(new Set(asked)).toEqual(new Set([good.head!.mimeType]));
		expect(canStreamWebm(good.head, good.cues, () => false), 'the codec is not supported').toBe(false);
		expect(canStreamWebm(good.head, [], yes), 'the cues could not be read').toBe(false);
		expect(canStreamWebm(null, [], yes)).toBe(false);
		for (const options of [{ cues: false }, { duration: false }, { video: 'V_UNKNOWN' }]) {
			const { head, cues } = parse(makeWebm(options));
			expect(canStreamWebm(head, cues, yes), JSON.stringify(options)).toBe(false);
		}
	});
});

test('フィクスチャの確かめ: 切り出した塊の位置が、中身だけから分かる', () => {
	const { bytes, clusters } = makeWebm();
	for (const at of [0, clusters[1].at, clusters[2].at + 1234]) expect(offsetOf(bytes.subarray(at, at + 9000))).toBe(at);
});
