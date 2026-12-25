/**
 * @vitest-environment node
 *
 * 要件120 の受け入れテスト — /code-review(2026-12-20・63f0ccfd)の指摘を受けた追加(フロントの純関数の側)。Rust の側は
 * src-tauri/tests/acceptance_req120_review.rs、部品の配線は src/components/TerminalView.remote-drop.wiring.test.ts の末尾の describe。
 *
 * (重要) 契約1 ③「行き先の分かる」: 前面の ssh に接続先を変えるオプション(`ssh -p 2222 dev` など)が付いていると、Rust は送る前に
 * `Cannot tell which host to send to.` で断る(acceptance_req120_review.rs)。ページはその 1 行をそのまま知らせに出し、何も貼らない。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回3。implementer はこれに従う)
 * ```ts
 * // src/lib/terminal-remote-drop.ts に足す
 * export const UNCLEAR_HOST_MESSAGE = 'Cannot tell which host to send to.';   // Rust の UNCLEAR_HOST_MESSAGE と同じ
 * // sendFailedMessage(label, reason): 理由の 1 行目が UNCLEAR_HOST_MESSAGE そのものなら UNCLEAR_HOST_MESSAGE だけ(TOO_LARGE_MESSAGE と同じ扱い)
 * ```
 * - remoteDropHost・SshHost(要件107 の形)は変えない。ページは ③ のタブにオプションが付いているかを知らない(Rust が断る)
 *
 * ## 赤の源
 * UNCLEAR_HOST_MESSAGE が無い(undefined)ので文言のケースが赤。sendFailedMessage は今は `Could not send to dev: …` を返すので、
 * 知らせのケースが赤。
 */
import { describe, expect, test, vi } from 'vitest';

import * as drop from './terminal-remote-drop';
import { hostOfTarget, remoteDropHost, sendDroppedFiles, sendFailedMessage, sendLocalPaths, type DropReport, type DroppedItem } from './terminal-remote-drop';

const UNCLEAR = 'Cannot tell which host to send to.';

function ui() {
	return { progress: vi.fn((_t: string | null) => {}), notice: vi.fn((_l: string) => {}), paste: vi.fn((_t: string) => {}) };
}

function item(name: string, text: string): DroppedItem {
	const bytes = new TextEncoder().encode(text);
	return { name, size: bytes.length, folder: false, read: async () => bytes };
}

describe('契約1 ③ 行き先の分からない ssh — 文言', () => {
	test('UNCLEAR_HOST_MESSAGE = "Cannot tell which host to send to."(Rust と同じ)', () => {
		expect((drop as unknown as Record<string, unknown>).UNCLEAR_HOST_MESSAGE).toBe(UNCLEAR);
	});
	test('sendFailedMessage: 理由の 1 行目がこの文言なら、それだけ(ホストの名前を付けない)', () => {
		expect(sendFailedMessage('dev', UNCLEAR)).toBe(UNCLEAR);
		expect(sendFailedMessage('dev', new Error(UNCLEAR))).toBe(UNCLEAR);
		expect(sendFailedMessage('dev', `${UNCLEAR}\nmore detail`)).toBe(UNCLEAR);
		expect(sendFailedMessage('dev', 'connection refused'), 'ほかの理由は今のまま').toBe('Could not send to dev: connection refused');
	});
	test('ページの ③ の行き先は今のまま(SshHost の形は要件107 のまま。断るのは Rust)', () => {
		expect(remoteDropHost({ kind: 'terminal', rootUri: 'file:///Users/a/proj', sshHost: { host: 'dev', user: null } })?.target).toBe('dev');
	});
});

describe('契約1 ③ 行き先の分からない ssh — Rust が断ったとき', () => {
	test('Finder のファイル: 何も貼らず、知らせは "Cannot tell which host to send to." の 1 行。進みの表示は消える', async () => {
		const u = ui();
		const h = hostOfTarget('dev')!;
		await sendDroppedFiles(h, [item('a.png', 'a')], async () => Promise.reject(UNCLEAR), u);
		expect(u.paste).not.toHaveBeenCalled();
		expect(u.notice.mock.calls).toEqual([[UNCLEAR]]);
		expect(u.progress.mock.calls.at(-1), '進みの表示は消える').toEqual([null]);
	});
	test('一覧の行: 何も貼らず、同じ 1 行', async () => {
		const u = ui();
		const h = hostOfTarget('alice@dev')!;
		const send = vi.fn(async (): Promise<DropReport> => Promise.reject(UNCLEAR));
		await sendLocalPaths(h, ['/Users/a/proj/x.png'], send, u);
		expect(send).toHaveBeenCalledTimes(1);
		expect(u.paste).not.toHaveBeenCalled();
		expect(u.notice.mock.calls).toEqual([[UNCLEAR]]);
	});
});
