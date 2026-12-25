/**
 * 要件133 契約5・14: ssh の動画・音声の、波形とスペクトルのための読み取り。VideoViewer / AudioViewer が使う。
 *
 * 読む量(mp4・mov は音声の分、ほかはファイルの大きさ)が `WAVEFORM_AUTO_BYTES` までならそのまま読む。超えるなら、
 * 読む前に帯のボタン(`label`)で確かめ、押される(`confirm`)まで待つ。待っている間も解析は「途中」のまま。
 *
 * 読み取り 1 回ごとに、プレーヤーとは別の id を付ける。閉じた・別のファイルになったときは、読みかけのものだけをその id でやめる。
 * 再生の読み取りが先になるのは Rust の側(src-tauri/src/fs/ssh_read.rs)。
 *
 * 手元のファイルでは使わない(`extractWaveformAudio` などを今までどおり呼ぶ)。
 */
import { contentRangeTotal, newLoadId, stopAssetLoad } from './asset-load';
import {
	WAVEFORM_MAX_FETCH_BYTES,
	fetchWaveformSource,
	invokeWaveformBytes,
	waveformPlan,
	type WaveformExtraction,
	type WaveformNeedsConfirm,
} from './audio-waveform';
import { toAssetUri } from './uri';

/** 聞かずに読む量(50MB。ちょうどは聞かない)。 */
export const WAVEFORM_AUTO_BYTES = 50 * 2 ** 20;

/** 1 つの `src` を開いている間。 */
interface Session {
	src: string;
	/** 読んでよいと押された。 */
	confirmed: boolean;
	ended: boolean;
	/** 読みかけのものの id。 */
	reads: Set<string>;
	/** 押されるのを待っている読み取りの続き。 */
	waiting: (() => void)[];
}

/** id が `load` の読み取り。`limit`(null= なし)を超えるなら、読まずに量を返す。 */
type Read = (load: string, limit: number | null) => Promise<WaveformExtraction | WaveformNeedsConfirm>;

export class RemoteWaveform {
	/** 押されるのを待っている読み取りの量。 */
	#asking = $state<number | null>(null);
	#session: Session | null = null;
	/** 押された `src`。開き直しても、もう聞かない。 */
	#confirmedSrc: string | null = null;

	/** 帯に出すボタンの文(大きさは切り上げ)。聞いていなければ null。 */
	label = $derived(this.#asking === null ? null : `Load waveform (${Math.ceil(this.#asking / 2 ** 20)} MB)`);

	/** `src` のための読み取りを受け付ける。返り値を呼ぶと、読みかけのものをやめる。 */
	open(src: string): () => void {
		const session: Session = { src, confirmed: src === this.#confirmedSrc, ended: false, reads: new Set(), waiting: [] };
		this.#session = session;
		return () => {
			session.ended = true;
			for (const load of session.reads) void stopAssetLoad(load);
			this.#resume(session);
			if (this.#session === session) this.#session = null;
		};
	}

	/** ボタンが押された。 */
	confirm(): void {
		if (!this.#session) return;
		this.#session.confirmed = true;
		this.#confirmedSrc = this.#session.src;
		this.#resume(this.#session);
	}

	#resume(session: Session): void {
		this.#asking = null;
		for (const go of session.waiting.splice(0)) go();
	}

	/** decode に渡すバイト列: 動画の音声・wav のスペクトルの音声は command、ほかはファイルの全体。 */
	audioBytes = async (uri: string): Promise<WaveformExtraction> => {
		if (waveformPlan(uri, null, null).route !== 'fetch') return await this.#command('extract_waveform_audio', uri);

		// 大きさを聞いている間に別のファイルになることがある。その答えで、次のファイルの読み取りに混ざらない。
		const session = this.#session;
		const url = toAssetUri(uri);
		const size = await fileSize(url);
		if (size === null) return { state: 'unreadable' };
		if (size > WAVEFORM_MAX_FETCH_BYTES) return { state: 'too-large' };
		return await this.#read(async (load, limit) =>
			limit !== null && size > limit
				? { state: 'needs-confirm', bytes: size }
				: await fetchWaveformSource(`${url}?waveform=${load}`),
			session,
		);
	};

	/** wav の波形。 */
	analyzeWav = (uri: string): Promise<WaveformExtraction> => this.#command('analyze_wav_waveform', uri);

	#command(command: string, uri: string): Promise<WaveformExtraction> {
		return this.#read((load, limit) => invokeWaveformBytes(command, { uri, load, limit }));
	}

	async #read(read: Read, session = this.#session): Promise<WaveformExtraction> {
		while (session && !session.ended) {
			const load = newLoadId();
			session.reads.add(load);
			const answer = await read(load, session.confirmed ? null : WAVEFORM_AUTO_BYTES);
			session.reads.delete(load);
			if (answer.state !== 'needs-confirm') return answer;
			if (session.ended || session.confirmed) continue;
			this.#asking = answer.bytes;
			await new Promise<void>((go) => session.waiting.push(go));
		}
		return { state: 'unreadable' };
	}
}

/** ファイルの大きさ。1 バイトだけ求めて `Content-Range` を読む。分からなければ null。 */
async function fileSize(url: string): Promise<number | null> {
	try {
		const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });
		return response.ok ? contentRangeTotal(response) : null;
	} catch {
		return null;
	}
}
