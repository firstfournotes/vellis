/**
 * 動画と音声のプレーヤーのショートカットの一覧(要件105 契約4)。
 *
 * ボタンの列のすぐ下に、機能でまとめた組(Playback・Frame Step〔音声は Seek〕・Waveform)を英語で並べる。
 * 載せるのは今効くキーだけで、数と速度のキーは、キーの割り当てが使う定数(`LARGE_FRAME_STEP`・
 * 音声の秒・`PLAYBACK_SPEED_KEYS`)から作る ―― 手で書いた数と割り当てがずれないように(契約4 の 2)。
 * Space・← / →・Option / Shift + scroll の字面はここで手で書いている(割り当てを変えたらここも直す)。
 * 表はここ 1 か所に置き、2 つのビューアは `mediaShortcutGroups` の結果を描くだけ(新しい .svelte にしない)。
 */
import { PLAYBACK_SPEED_KEYS } from './playback-speed';
import { LARGE_FRAME_STEP } from './video-frame';

/** 音声の ← / → の秒送り(要件#42 契約⑩)。音声にフレームは無いのでコマ送りを秒送りへ置き換える。 */
export const COARSE_STEP_SECONDS = 5;
/** 音声の Shift + ← / → の細かい秒送り(要件#42 契約⑩)。 */
export const FINE_STEP_SECONDS = 1;

/** 一覧の 1 行(キーの字面と、その働きの文)。 */
export interface MediaShortcutRow {
	keys: string;
	action: string;
}

/** 機能でまとめた 1 組(題と行)。 */
export interface MediaShortcutGroup {
	title: string;
	rows: MediaShortcutRow[];
}

/**
 * プレーヤーの種類ごとの一覧(契約4 の 1)。並びは 動画= Playback・Frame Step・Waveform/音声= Playback・Seek・Waveform。
 * フレームの情報が無い動画(`frameStepping` が false)では ← / → が効かないので、Frame Step の組ごと出さない。
 * 音声は `frameStepping` に関わらず Seek。呼ぶたびに新しい配列を返す。
 */
export function mediaShortcutGroups(
	kind: 'video' | 'audio',
	options: { frameStepping: boolean },
): MediaShortcutGroup[] {
	const groups: MediaShortcutGroup[] = [
		{
			title: 'Playback',
			rows: [
				{ keys: 'Space', action: 'Play / Pause' },
				{ keys: PLAYBACK_SPEED_KEYS, action: 'Speed up / down (> / <)' },
			],
		},
	];
	if (kind === 'audio') {
		groups.push({
			title: 'Seek',
			rows: [
				{ keys: '← / →', action: `${COARSE_STEP_SECONDS} s back / forward` },
				{ keys: 'Shift + ← / →', action: `${FINE_STEP_SECONDS} s back / forward` },
			],
		});
	} else if (options.frameStepping) {
		groups.push({
			title: 'Frame Step',
			rows: [
				{ keys: '← / →', action: '1 frame back / forward' },
				{ keys: 'Shift + ← / →', action: `${LARGE_FRAME_STEP} frames back / forward` },
			],
		});
	}
	groups.push({
		title: 'Waveform',
		rows: [
			{ keys: 'Option + scroll', action: 'Zoom in / out' },
			{ keys: 'Shift + scroll', action: 'Move along' },
		],
	});
	return groups;
}
