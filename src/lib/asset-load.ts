/**
 * 要件133 契約5・7・9: リモートのファイルを `vellis-asset:` で読むときの、量・失敗の理由・やめる。
 *
 * `<iframe>` の中の PDF のビューアは、どこまで読めたかも、なぜ読めなかったかも教えない。そこで画面が読み取り 1 回ごとに id を作って
 * URL に付け、Rust(src-tauri/src/commands/asset_load.rs)がその id で知らせる。event の名前と payload の形は Rust と同じ。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';

/** Rust → この窓。 */
export const ASSET_LOAD_PROGRESS_EVENT = 'asset_load_progress';
/** Rust → この窓(要件133 契約12)。動画・音声の読み取りの待ち・届いた・失敗。 */
export const ASSET_LOAD_STATE_EVENT = 'asset_load_state';
/** この窓 → Rust(payload は `{ label, load }`)。 */
export const ASSET_LOAD_STOP_EVENT = 'asset_load_stop';

/** 読めた量。`total` は大きさが分かるまで null。`error` は失敗した読み取りの最後の知らせだけに付く。 */
export interface AssetLoadProgress {
	load: string;
	read: number;
	total: number | null;
	error: string | null;
}

/**
 * 動画・音声の読み取りの様子。`waiting`= 答えが 1 秒届いていない・`ready`= 届いた・`failed`= 読めない(`reason` は 1 行)。
 * すぐ届いた答えでは何も来ない。
 */
export interface AssetLoadState {
	load: string;
	state: 'waiting' | 'ready' | 'failed';
	reason: string | null;
}

/** 読み取り 1 回の id。URL にそのまま書ける文字だけ。 */
export function newLoadId(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** `src` に読み取りの id を付ける。版の query(要件#22)があれば、その後ろに足す。 */
export function assetSrcWithLoad(src: string, load: string): string {
	return `${src}${src.includes('?') ? '&' : '?'}load=${load}`;
}

/** 206 の `Content-Range` にある、ファイル全体の大きさ。分からなければ null。 */
export function contentRangeTotal(response: Response): number | null {
	const total = /\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
	return total ? Number(total[1]) : null;
}

/** その読み取りをやめる。もう終わっていれば何も起きない。Tauri の外では黙る。 */
export async function stopAssetLoad(load: string): Promise<void> {
	try {
		const current = getCurrentWindow();
		await current.emit(ASSET_LOAD_STOP_EVENT, { label: current.label, load });
	} catch {
		// Outside Tauri: nothing is being read.
	}
}
