/**
 * 動画と音声のプレーヤーのショートカットの一覧(要件105 契約4)。
 *
 * ボタンの列のすぐ下に、機能でまとめた組(Playback・Frame Step〔音声は Seek〕・Waveform)を英語で並べる。
 * 載せるのは今効くキーだけで、数とキーは、キーの割り当てが使う定数(`$lib/media-steps`)と画面の中のキーの表
 * (`$lib/shortcuts`。要件130 契約3 の 3)から作る ―― 手で書いた字面と割り当てがずれないように(契約4 の 2)。
 * 表はここ 1 か所に置き、2 つのビューアは `mediaShortcutGroups` の結果を描くだけ(新しい .svelte にしない)。
 */
import { PLAYBACK_SPEED_KEYS } from './playback-speed';
import { COARSE_STEP_SECONDS, FINE_STEP_SECONDS, LARGE_FRAME_STEP } from './media-steps';
import { shortcutKeys } from './shortcuts';

export { COARSE_STEP_SECONDS, FINE_STEP_SECONDS };

/** `← / →`。 */
const STEP_KEYS = `${shortcutKeys('media.back')} / ${shortcutKeys('media.forward')}`;
/** `Shift + ← / →`(後ろの矢印にも Shift が掛かる書き方)。 */
const SHIFT_STEP_KEYS = `${shortcutKeys('media.back-shift')} / ${shortcutKeys('media.forward')}`;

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
				{ keys: shortcutKeys('media.play'), action: 'Play / Pause' },
				{ keys: PLAYBACK_SPEED_KEYS, action: 'Speed up / down (> / <)' },
			],
		},
	];
	if (kind === 'audio') {
		groups.push({
			title: 'Seek',
			rows: [
				{ keys: STEP_KEYS, action: `${COARSE_STEP_SECONDS} s back / forward` },
				{ keys: SHIFT_STEP_KEYS, action: `${FINE_STEP_SECONDS} s back / forward` },
			],
		});
	} else if (options.frameStepping) {
		groups.push({
			title: 'Frame Step',
			rows: [
				{ keys: STEP_KEYS, action: '1 frame back / forward' },
				{ keys: SHIFT_STEP_KEYS, action: `${LARGE_FRAME_STEP} frames back / forward` },
			],
		});
	}
	groups.push({
		title: 'Waveform',
		rows: [
			{ keys: shortcutKeys('media.zoom-waveform'), action: 'Zoom in / out' },
			{ keys: shortcutKeys('media.move-waveform'), action: 'Move along' },
		],
	});
	return groups;
}
