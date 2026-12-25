/**
 * Tauri invoke wrapper.
 *
 * Thin abstraction so the rest of the frontend imports from one place,
 * making it easy to mock in tests or swap if the Tauri API changes.
 *
 * `args` may also be a raw body (`Uint8Array`, 要件120 `terminal_send_drop`):
 * Tauri hands it to the command as `tauri::ipc::Request`'s raw body, not JSON.
 * `options` (headers, 要件120 `vellis-drop-route`) is handed on only when given.
 * The named-arguments form is the last overload, so a mock typed with
 * `args?: Record<string, unknown>` still fits `vi.mocked(invoke)`.
 */
import { invoke as tauriInvoke, type InvokeOptions } from '@tauri-apps/api/core';

export async function invoke<T>(cmd: string, body: Uint8Array, options?: InvokeOptions): Promise<T>;
export async function invoke<T>(cmd: string, args?: Record<string, unknown>, options?: InvokeOptions): Promise<T>;
export async function invoke<T>(cmd: string, args?: Record<string, unknown> | Uint8Array, options?: InvokeOptions): Promise<T> {
	return options === undefined ? tauriInvoke<T>(cmd, args) : tauriInvoke<T>(cmd, args, options);
}
