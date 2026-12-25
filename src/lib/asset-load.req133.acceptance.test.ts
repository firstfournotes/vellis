/**
 * 要件133 ステージ2(周回A)の受け入れテスト — 動画・音声の「待っている・届いた・失敗した」の知らせの口(契約12)。
 *
 * ## 確定契約(implementer はこれに従う)
 * ```ts
 * // src/lib/asset-load.ts(足す)
 * export const ASSET_LOAD_STATE_EVENT = 'asset_load_state';  // Rust → この窓
 * export interface AssetLoadState { load: string; state: 'waiting' | 'ready' | 'failed'; reason: string | null }
 * ```
 *
 * ## 赤の源
 * `ASSET_LOAD_STATE_EVENT` が無い(undefined)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { ASSET_LOAD_STATE_EVENT, type AssetLoadState } from './asset-load';

test('契約12 event の名前は Rust の定数と同じ', () => {
	const rust = readFileSync(resolve(__dirname, '../../src-tauri/src/commands/asset_load.rs'), 'utf-8');
	expect(ASSET_LOAD_STATE_EVENT).toBe('asset_load_state');
	expect(/ASSET_LOAD_STATE_EVENT: &str = "([^"]+)"/.exec(rust)?.[1]).toBe(ASSET_LOAD_STATE_EVENT);
	const example: AssetLoadState = { load: 'a1', state: 'waiting', reason: null };
	expect(Object.keys(example)).toEqual(['load', 'state', 'reason']);
});
