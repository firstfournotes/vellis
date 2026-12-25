/**
 * 要件120 の受け入れテスト — 契約1 ③ の続き(2026-12-20 周回5): `$lib/ipc` の invoke が 3 つ目の引数(Tauri の InvokeOptions。
 * ここではヘッダー)をそのまま Tauri に渡す。ページはこれで、行き先を取ったタブの種類(DROP_ROUTE_HEADER)を Rust に渡す
 * (src/lib/terminal-remote-drop.route.acceptance.test.ts・src-tauri/tests/acceptance_req120_review3.rs)。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回5)
 * ```ts
 * // src/lib/ipc.ts
 * export async function invoke<T>(cmd: string, body: Uint8Array, options?: { headers?: Record<string, string> }): Promise<T>;
 * export async function invoke<T>(cmd: string, args?: Record<string, unknown>, options?: { headers?: Record<string, string> }): Promise<T>;
 * // 中身: tauriInvoke(cmd, args, options)。options が無い呼び出しは今のまま(3 つ目は undefined)
 * ```
 *
 * ## 赤の源
 * 今の invoke は 3 つ目の引数を捨てる(tauriInvoke(cmd, args))ので、ヘッダーのケースが赤。
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';

const tauriInvoke = vi.fn(async (..._args: unknown[]) => 'answer');
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => tauriInvoke(...args) }));

import { invoke } from './ipc';

const call = invoke as unknown as (cmd: string, args?: unknown, options?: unknown) => Promise<unknown>;

beforeEach(() => {
	tauriInvoke.mockClear();
});

describe('$lib/ipc invoke: 3 つ目の引数(ヘッダー)を Tauri に渡す', () => {
	test('生の本文 + ヘッダー → tauriInvoke(cmd, body, { headers })', async () => {
		const body = new Uint8Array([0, 0, 0, 2, 123, 125]);
		const options = { headers: { 'vellis-drop-route': 'ssh' } };
		await expect(call('terminal_send_drop', body, options)).resolves.toBe('answer');
		expect(tauriInvoke).toHaveBeenCalledTimes(1);
		expect(tauriInvoke.mock.calls[0]).toEqual(['terminal_send_drop', body, options]);
		expect(tauriInvoke.mock.calls[0][1], 'the same Uint8Array, not a copy').toBe(body);
	});

	test('名前付きの引数 + ヘッダー → tauriInvoke(cmd, args, { headers })', async () => {
		const args = { host: 'dev', paths: ['/Users/a/proj/x.md'] };
		const options = { headers: { 'vellis-drop-route': 'tmux' } };
		await call('terminal_send_local_drop', args, options);
		expect(tauriInvoke.mock.calls[0]).toEqual(['terminal_send_local_drop', args, options]);
	});

	test('3 つ目の引数が無い呼び出しは今のまま(tauriInvoke の 3 つ目は undefined)', async () => {
		await call('init_window');
		await call('terminal_write', { id: 7, data: [97] });
		expect(tauriInvoke.mock.calls[0][0]).toBe('init_window');
		expect(tauriInvoke.mock.calls[0][2]).toBeUndefined();
		expect(tauriInvoke.mock.calls[1].slice(0, 2)).toEqual(['terminal_write', { id: 7, data: [97] }]);
		expect(tauriInvoke.mock.calls[1][2]).toBeUndefined();
	});
});
