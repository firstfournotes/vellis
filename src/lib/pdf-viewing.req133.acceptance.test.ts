/**
 * 要件133 ステージ1 の受け入れテスト(docs/requirements/req-133.md)— リモートの PDF の、DOM を持たない部分。
 *
 * - AC-133-5: 読んでいる間の量の文(契約7)・読み取りの id と「やめる」の知らせ(契約5)
 * - AC-133-6: 100MB を超えたら確かめる(契約8)
 * - `pdfViewMode` の ssh は pdf-viewing.acceptance.test.ts(「テストの変更」)
 * 画面の動きは src/components/PdfViewer.req133.wiring.test.ts。Rust の側は src-tauri/tests/acceptance_req133.rs(公開の形の全体)。
 *
 * ## 確定契約(implementer はこれに従う)
 * ```ts
 * // src/lib/asset-load.ts(新規)
 * export const ASSET_LOAD_PROGRESS_EVENT = 'asset_load_progress'; // Rust → この窓
 * export const ASSET_LOAD_STOP_EVENT = 'asset_load_stop';         // この窓 → Rust(payload { label, load })
 * export interface AssetLoadProgress { load: string; read: number; total: number | null; error: string | null }
 * export function newLoadId(): string;                            // 1 回ごとに違う。URL にそのまま書ける文字だけ
 * export function assetSrcWithLoad(src: string, load: string): string; // `?load=…` / 版の query があれば `&load=…`
 * export function stopAssetLoad(load: string): Promise<void>;     // getCurrentWindow().emit(ASSET_LOAD_STOP_EVENT, { label, load })。Tauri の外では黙る
 *
 * // src/lib/pdf-viewing.ts(足す)
 * export const LARGE_PDF_BYTES = 100 * 1024 * 1024;
 * export function needsOpenConfirm(uri: string, total: number | null): boolean; // ssh で LARGE_PDF_BYTES を超えたとき
 * export function largePdfMessage(uri: string, total: number): string;          // `This PDF is 240 MB on <host>.`
 * export function pdfLoadingMessage(fileName: string, read: number, total: number | null): string;
 * ```
 * MB は 2^20(explorer-drop.ts の `24.1 MB of 80.0 MB` と同じ)。host はユーザーとポートの無い形(explorer-drop.ts の `hostOfRoot`)。
 *
 * ## 判断の記録(test-writer 2026-12-24)
 * - 大きさの文の MB は切り上げの整数(契約8 の例が整数。100MB を 1 バイト超えた PDF を `100 MB` と出すと、なぜ聞かれたか分からない。
 *   ModelViewer の上限の文も切り上げ)
 *
 * ## 赤の源
 * `./asset-load` が無い(import で赤)。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const windowEmit = vi.hoisted(() => vi.fn(async (_event: string, _payload?: unknown) => undefined));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ label: 'vellis-7', emit: windowEmit }),
}));

import {
	ASSET_LOAD_PROGRESS_EVENT,
	ASSET_LOAD_STOP_EVENT,
	assetSrcWithLoad,
	newLoadId,
	stopAssetLoad,
} from './asset-load';
import { imageSrcWithVersion } from './image-watch';
import { LARGE_PDF_BYTES, largePdfMessage, needsOpenConfirm, pdfLoadingMessage } from './pdf-viewing';

const MB = 1024 * 1024;
const SSH = 'ssh://alice@build-box:2222/srv/docs/paper.pdf';
const LOCAL = 'file:///Users/a/docs/paper.pdf';
const SRC = 'vellis-asset://ssh/alice@build-box:2222/srv/docs/paper.pdf';

beforeEach(() => {
	windowEmit.mockReset();
	windowEmit.mockResolvedValue(undefined);
});

describe('AC-133-5 読んでいる間の量の文(契約7)', () => {
	test('`Loading… <ファイル名> · 12.3 MB of 48.0 MB`', () => {
		expect(pdfLoadingMessage('paper.pdf', 12.3 * MB, 48 * MB)).toBe('Loading… paper.pdf · 12.3 MB of 48.0 MB');
		expect(pdfLoadingMessage('報告 書.pdf', 0, 1.5 * MB)).toBe('Loading… 報告 書.pdf · 0.0 MB of 1.5 MB');
	});

	test('大きさがまだ分からない間は、ファイル名だけ', () => {
		expect(pdfLoadingMessage('paper.pdf', 0, null)).toBe('Loading… paper.pdf');
	});
});

describe('AC-133-6 大きな PDF(契約8)', () => {
	test('リモートで 100MB を超えたときだけ確かめる(ちょうど 100MB は確かめない)', () => {
		expect(LARGE_PDF_BYTES).toBe(100 * MB);
		expect(needsOpenConfirm(SSH, 100 * MB)).toBe(false);
		expect(needsOpenConfirm(SSH, 100 * MB + 1)).toBe(true);
		expect(needsOpenConfirm(SSH, null)).toBe(false);
	});

	test('手元の PDF は、大きくても確かめない', () => {
		expect(needsOpenConfirm(LOCAL, 900 * MB)).toBe(false);
	});

	test('文は大きさ(整数の MB・切り上げ)とホスト(ユーザーとポートは出さない)', () => {
		expect(largePdfMessage(SSH, 240 * MB)).toBe('This PDF is 240 MB on build-box.');
		expect(largePdfMessage('ssh://build-box/srv/paper.pdf', 100 * MB + 1)).toBe('This PDF is 101 MB on build-box.');
	});
});

describe('契約5 読み取りの id と、やめる知らせ', () => {
	test('id は毎回違い、URL にそのまま書ける', () => {
		const ids = Array.from({ length: 200 }, () => newLoadId());
		expect(new Set(ids).size).toBe(200);
		for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
	});

	test('src に load を足す。版の query(要件#22)は残す', () => {
		expect(assetSrcWithLoad(SRC, 'a1')).toBe(`${SRC}?load=a1`);
		const versioned = imageSrcWithVersion(SRC, 3);
		expect(assetSrcWithLoad(versioned, 'a1')).toBe(`${versioned}&load=a1`);
	});

	test('やめる知らせは、この窓の名前と id を付けた event 1 つ', async () => {
		await stopAssetLoad('a1');
		expect(windowEmit.mock.calls).toEqual([[ASSET_LOAD_STOP_EVENT, { label: 'vellis-7', load: 'a1' }]]);
	});

	test('知らせられなくても例外にしない(Tauri の外)', async () => {
		windowEmit.mockRejectedValue(new Error('no window'));
		await expect(stopAssetLoad('a1')).resolves.toBeUndefined();
	});

	test('event の名前は Rust の定数と同じ', () => {
		const rust = readFileSync(resolve(__dirname, '../../src-tauri/src/commands/asset_load.rs'), 'utf-8');
		const constant = (name: string) => new RegExp(`${name}: &str = "([^"]+)"`).exec(rust)?.[1];
		expect(constant('ASSET_LOAD_PROGRESS_EVENT')).toBe(ASSET_LOAD_PROGRESS_EVENT);
		expect(constant('ASSET_LOAD_STOP_EVENT')).toBe(ASSET_LOAD_STOP_EVENT);
	});
});
