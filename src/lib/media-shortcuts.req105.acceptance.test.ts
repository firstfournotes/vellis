/**
 * 要件105 の受け入れテスト(正本 docs/requirements/req-105.md・main)— ショートカットの一覧の表(AC-105-6・契約4 の 1・2)
 * (純関数・unit プロジェクト)
 *
 * ## 作りの取り決め(loop-item・テストと実装の約束)
 * 新しいモジュール `src/lib/media-shortcuts.ts`(.svelte は作らない):
 * ```ts
 * export const COARSE_STEP_SECONDS = 5;   // 音声の ← / → の秒(AudioViewer.svelte のローカルの定数をここへ移す)
 * export const FINE_STEP_SECONDS = 1;     // 音声の Shift + ← / → の秒
 * export interface MediaShortcutRow { keys: string; action: string }
 * export interface MediaShortcutGroup { title: string; rows: MediaShortcutRow[] }
 * export function mediaShortcutGroups(kind: 'video' | 'audio', options: { frameStepping: boolean }): MediaShortcutGroup[];
 * ```
 *
 * ## 判定するもの
 * - 組の題と並び: 動画(フレーム送りあり)= Playback・Frame Step・Waveform/動画(フレームの情報なし)= Playback・Waveform
 *   (Frame Step は組ごと無い)/音声= Playback・Seek・Waveform
 * - 各行のキーと文が契約4 の 1 のとおり(字面で固定)
 * - 文の数がキーの割り当ての定数と一致する: `10 frames` = `LARGE_FRAME_STEP`(src/lib/video-frame.ts)・
 *   `5 s` = `COARSE_STEP_SECONDS`・`1 s` = `FINE_STEP_SECONDS`(このモジュール。値は 5 と 1 のまま)
 * - 速度のキーの字面が、速度のボタンの title(`PLAYBACK_SPEED_TITLE`・src/lib/playback-speed.ts)の括弧の中と一致する
 *
 * ## ほかのテストが見るもの
 * - 一覧の描画(置き場・role・`<kbd>`): `src/components/media-controls.req105.wiring.test.ts`
 * - AudioViewer がこのモジュールの秒の定数を使う(自前の定数を持たない)・一覧の CSS: `src/lib/media-controls-source.req105.acceptance.test.ts`
 * - キーの働きそのもの(変えない): `src/lib/playback-speed.test.ts`(`>` `<`)・`src/components/AudioViewer.wiring.test.ts`
 *   (← / → の 5 秒・1 秒)・`src/components/VideoViewer.wiring.test.ts`(Option / Shift + ホイール)ほか(どれも無改変)
 *
 * ## 実装前の見立て(赤の理由)
 * `src/lib/media-shortcuts.ts` が無いので、モジュールを読む 8 件がすべて赤(読めない旨の文で落ちる)。
 * `PLAYBACK_SPEED_TITLE` の字面の 1 件だけは実装の前から緑(変えないことの確認)。
 *
 * ## 判断の記録(test-writer 2026-12-11)
 * 1. モジュールは動的に読む(`media-controls.req101.wiring.test.ts` の `compactEdge()` と同じ流儀)。静的な import にすると、
 *    実装の前はファイルごと読み込みで落ち、どの基準が赤かが分からないため
 * 2. 音声は `frameStepping` が true でも Seek を返し、Frame Step を返さないとした(契約4 の 1 は「音声= Seek」で条件が無い。
 *    ビューアは音声で false を渡す取り決めだが、関数の側でも取り違えが起きない形に固定する)
 * 3. 数は「定数から組んだ文と一致」と「契約の字面(10 frames・5 s・1 s)と一致」の両方を見る。定数だけを変えると字面の判定が、
 *    文だけを手で書き換えると定数の判定が赤になり、ずれに気づける
 */
import { describe, expect, test } from 'vitest';
import { PLAYBACK_SPEED_TITLE } from './playback-speed';
import { LARGE_FRAME_STEP } from './video-frame';

type MediaShortcutRow = { keys: string; action: string };
type MediaShortcutGroup = { title: string; rows: MediaShortcutRow[] };
type MediaShortcutsModule = {
	COARSE_STEP_SECONDS: number;
	FINE_STEP_SECONDS: number;
	mediaShortcutGroups: (kind: 'video' | 'audio', options: { frameStepping: boolean }) => MediaShortcutGroup[];
};

/** 実装のモジュールを読む(無いときは、読んだケースだけが赤)。 */
async function loadModule(): Promise<MediaShortcutsModule> {
	const path = './media-shortcuts';
	let mod: MediaShortcutsModule;
	try {
		mod = (await import(/* @vite-ignore */ path)) as MediaShortcutsModule;
	} catch (error) {
		throw new Error(
			`src/lib/media-shortcuts.ts を読めない(要件105 契約4 のモジュールがまだ無い): ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	expect(typeof mod.mediaShortcutGroups, 'mediaShortcutGroups が関数として export されていること').toBe('function');
	return mod;
}

/** 関数の結果を、題と行だけの素の形にする(余分なプロパティや凍結の有無で判定が変わらないように)。 */
function plain(groups: MediaShortcutGroup[]): MediaShortcutGroup[] {
	return groups.map((g) => ({ title: g.title, rows: g.rows.map((r) => ({ keys: r.keys, action: r.action })) }));
}

// --- 契約4 の 1 の字面 --------------------------------------------------------

const PLAYBACK: MediaShortcutGroup = {
	title: 'Playback',
	rows: [
		{ keys: 'Space', action: 'Play / Pause' },
		{ keys: 'Shift + . / Shift + ,', action: 'Speed up / down (> / <)' },
	],
};
const FRAME_STEP: MediaShortcutGroup = {
	title: 'Frame Step',
	rows: [
		{ keys: '← / →', action: '1 frame back / forward' },
		{ keys: 'Shift + ← / →', action: '10 frames back / forward' },
	],
};
const SEEK: MediaShortcutGroup = {
	title: 'Seek',
	rows: [
		{ keys: '← / →', action: '5 s back / forward' },
		{ keys: 'Shift + ← / →', action: '1 s back / forward' },
	],
};
const WAVEFORM: MediaShortcutGroup = {
	title: 'Waveform',
	rows: [
		{ keys: 'Option + scroll', action: 'Zoom in / out' },
		{ keys: 'Shift + scroll', action: 'Move along' },
	],
};

// ---------------------------------------------------------------------------
// AC-105-6 — 組の題・並び・各行
// ---------------------------------------------------------------------------

describe('AC-105-6 mediaShortcutGroups: 組の題と各行のキー・文が契約4 の 1 のとおり', () => {
	test('動画(フレーム送りあり): Playback・Frame Step・Waveform の順で、各行が契約どおり', async () => {
		const { mediaShortcutGroups } = await loadModule();
		expect(plain(mediaShortcutGroups('video', { frameStepping: true }))).toEqual([PLAYBACK, FRAME_STEP, WAVEFORM]);
	});

	test('動画(フレームの情報なし): Frame Step は組ごと無く、Playback・Waveform だけ', async () => {
		const { mediaShortcutGroups } = await loadModule();
		const groups = plain(mediaShortcutGroups('video', { frameStepping: false }));
		expect(groups).toEqual([PLAYBACK, WAVEFORM]);
		expect(groups.map((g) => g.title)).not.toContain('Frame Step');
		expect(groups.map((g) => g.title)).not.toContain('Seek');
	});

	test('音声: Playback・Seek・Waveform の順で、各行が契約どおり(Frame Step は無い)', async () => {
		const { mediaShortcutGroups } = await loadModule();
		const groups = plain(mediaShortcutGroups('audio', { frameStepping: false }));
		expect(groups).toEqual([PLAYBACK, SEEK, WAVEFORM]);
		expect(groups.map((g) => g.title)).not.toContain('Frame Step');
	});

	test('音声は frameStepping が true でも Seek(Frame Step に替わらない・足されない)', async () => {
		const { mediaShortcutGroups } = await loadModule();
		expect(plain(mediaShortcutGroups('audio', { frameStepping: true }))).toEqual([PLAYBACK, SEEK, WAVEFORM]);
	});

});

// ---------------------------------------------------------------------------
// AC-105-6 — 文の数はキーの割り当ての定数と一致する(契約4 の 2)
// ---------------------------------------------------------------------------

describe('AC-105-6 文の数(10 frames・5 s・1 s)はキーの割り当ての定数と一致する', () => {
	test('音声の秒の定数は COARSE_STEP_SECONDS = 5・FINE_STEP_SECONDS = 1(キーの割り当ては変えない)', async () => {
		const mod = await loadModule();
		expect(mod.COARSE_STEP_SECONDS).toBe(5);
		expect(mod.FINE_STEP_SECONDS).toBe(1);
	});

	test('Frame Step の 2 行目の数は LARGE_FRAME_STEP(= 10)', async () => {
		const { mediaShortcutGroups } = await loadModule();
		const frameStep = mediaShortcutGroups('video', { frameStepping: true }).find((g) => g.title === 'Frame Step');
		expect(frameStep, 'Frame Step の組があること').toBeDefined();
		expect(frameStep!.rows.map((r) => r.action)).toEqual([
			'1 frame back / forward',
			`${LARGE_FRAME_STEP} frames back / forward`,
		]);
		expect(LARGE_FRAME_STEP).toBe(10);
	});

	test('Seek の数は COARSE_STEP_SECONDS(← / →)と FINE_STEP_SECONDS(Shift + ← / →)', async () => {
		const mod = await loadModule();
		const seek = mod.mediaShortcutGroups('audio', { frameStepping: false }).find((g) => g.title === 'Seek');
		expect(seek, 'Seek の組があること').toBeDefined();
		expect(seek!.rows).toHaveLength(2);
		expect({ keys: seek!.rows[0]!.keys, action: seek!.rows[0]!.action }).toEqual({
			keys: '← / →',
			action: `${mod.COARSE_STEP_SECONDS} s back / forward`,
		});
		expect({ keys: seek!.rows[1]!.keys, action: seek!.rows[1]!.action }).toEqual({
			keys: 'Shift + ← / →',
			action: `${mod.FINE_STEP_SECONDS} s back / forward`,
		});
	});
});

// ---------------------------------------------------------------------------
// AC-105-6 — 速度のキーの字面は速度のボタンの title と一致する
// ---------------------------------------------------------------------------

describe('AC-105-6 速度のキーの字面は PLAYBACK_SPEED_TITLE の括弧の中と一致する', () => {
	/** title の括弧の中(キーの字面)。 */
	function speedKeysInTitle(): string {
		const inner = /\(([^)]*)\)\s*$/.exec(PLAYBACK_SPEED_TITLE)?.[1];
		expect(inner, 'PLAYBACK_SPEED_TITLE の末尾に括弧でキーが書かれていること').toBeTruthy();
		return inner!;
	}

	test('PLAYBACK_SPEED_TITLE の字面は今のまま(Playback Speed (Shift + . / Shift + ,))', () => {
		expect(PLAYBACK_SPEED_TITLE).toBe('Playback Speed (Shift + . / Shift + ,)');
		expect(speedKeysInTitle()).toBe('Shift + . / Shift + ,');
	});

	test('動画と音声のどの一覧でも、Playback の 2 行目のキーが title の括弧の中と同じ字面', async () => {
		const { mediaShortcutGroups } = await loadModule();
		const lists = [
			mediaShortcutGroups('video', { frameStepping: true }),
			mediaShortcutGroups('video', { frameStepping: false }),
			mediaShortcutGroups('audio', { frameStepping: false }),
		];
		for (const groups of lists) {
			const playback = groups.find((g) => g.title === 'Playback');
			expect(playback, 'Playback の組があること').toBeDefined();
			expect(playback!.rows[1]?.keys).toBe(speedKeysInTitle());
			expect(playback!.rows[1]?.action).toBe('Speed up / down (> / <)');
		}
	});
});
