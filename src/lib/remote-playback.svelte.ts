/**
 * 要件133 契約5・11・12・14: VideoViewer / AudioViewer と、ssh のファイルの読み取り(再生= `RemoteMedia`・波形とスペクトル=
 * `RemoteWaveform`)のつなぎ。いつ読み始め、いつやめるかだけを持つ。手元のファイルでは何もしない。
 */
import { untrack } from 'svelte';
import { RemoteMedia, isRemoteMedia, type RemoteMediaOptions } from './remote-media.svelte';
import { RemoteWaveform } from './remote-waveform.svelte';

/** ビューアの今の値(props と state)。 */
export interface RemotePlaybackInput extends RemoteMediaOptions {
	uri: () => string;
	src: () => string;
	/** アプリ内で再生する形式か。 */
	inline: () => boolean;
	/** このタブが表か。 */
	active: () => boolean;
	element: () => HTMLMediaElement | undefined;
}

export interface RemotePlayback {
	player: RemoteMedia;
	/** 波形とスペクトルのための読み取り(契約14)。再生が始められるようになってから受け付ける。 */
	analysis: RemoteWaveform;
	/** ssh のファイルか。 */
	readonly remote: boolean;
	/** 波形とスペクトルを読んでよいか(手元のファイルなら、すぐ)。 */
	readonly analyzable: boolean;
	/** 読み直す(Try Again)。 */
	retry: () => void;
}

/** 部品の初期化の中で 1 回だけ呼ぶ(`$effect` を置く)。 */
export function createRemotePlayback(input: RemotePlaybackInput): RemotePlayback {
	const player = new RemoteMedia(input);
	const analysis = new RemoteWaveform();

	// 部品を置いてある間だけ読む。追うのは値(`$derived`)―― props のまま読むと、親が同じ URI の別のオブジェクトに
	// 差し替えただけ(分割表示でフォーカスが移ったとき)でも読み直しになる(PdfViewer と同じ)。
	const uri = $derived(input.uri());
	const src = $derived(input.src());
	const remote = $derived(isRemoteMedia(uri));
	const analyzable = $derived(input.inline() && (!remote || player.opened));
	/** Try Again を押した回数(読み直しのきっかけ)。 */
	let tries = $state(0);

	$effect(() => {
		if (!remote || !input.inline()) return;
		const [target, name] = [src, uri.slice(uri.lastIndexOf('/') + 1)];
		void tries;
		return untrack(() => player.open(target, name));
	});

	$effect(() => {
		const el = input.element();
		if (!el || !remote) return;
		return untrack(() => player.attach(el));
	});

	// 要件92 契約14 の 2: 待っている間に裏へ回ったら、読めても再生しない(再生中のものは TabContent が止める)。
	$effect(() => {
		if (!input.active()) untrack(() => player.forgetPlay());
	});

	$effect(() => {
		const target = src;
		if (!remote || !analyzable) return;
		return untrack(() => analysis.open(target));
	});

	return {
		player,
		analysis,
		get remote() {
			return remote;
		},
		get analyzable() {
			return analyzable;
		},
		retry: () => (tries += 1),
	};
}
