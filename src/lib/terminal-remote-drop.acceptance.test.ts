/**
 * @vitest-environment node
 *
 * 要件120(リモートのターミナルにファイルを落とすと、そのホストへ送ってリモートのパスを貼る)の受け入れテスト — フロントの純関数と
 * 送りの流れ(docs/requirements/req-120.md 契約1〜10・AC-120-1・5・7)。部品の配線は src/components/TerminalView.remote-drop.wiring.test.ts、
 * ページの配線は src/lib/layout/terminal-remote-drop.page-wiring.acceptance.test.ts、Rust の command は src-tauri/tests/acceptance_req120_command.rs。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回2。implementer はこれに従う)
 * 新しいファイル `src/lib/terminal-remote-drop.ts`(TerminalView.svelte の中にロジックを埋めない):
 * ```ts
 * import type { SshHost } from '$lib/layout/ssh-title';
 * export const DROP_SEND_COMMAND = 'terminal_send_drop';              // 本文= encodeDropRequest の Uint8Array(生の本文)
 * export const DROP_SEND_LOCAL_COMMAND = 'terminal_send_local_drop';  // 引数= { host: <target>, paths: string[] }
 * export const DROP_MAX_TOTAL_BYTES = 100 * 1024 * 1024;              // Rust の DROP_MAX_TOTAL_BYTES と同じ(契約7)
 * export const DROP_NOTICE_MS: number;                                // 失敗の 1 行を出しておく時間(2000〜8000。契約6「数秒」)
 * export const FOLDERS_MESSAGE = 'Folders cannot be sent.';
 * export const TOO_LARGE_MESSAGE = 'Files over 100 MB in total cannot be sent.';
 * export const ANOTHER_HOST_MESSAGE = 'Files from another host cannot be sent.';
 * export function unreadableMessage(name: string): string;           // `${name} could not be read.`
 * export function notSentMessage(name: string): string;              // `${name} could not be sent.`(一部の失敗・契約5)
 * export function uploadingMessage(count: number, label: string): string;  // `Uploading ${count} files to ${label}…`(1 つなら `Uploading 1 file to ${label}…`)
 * export function sendFailedMessage(label: string, reason: unknown): string;
 *   // `Could not send to ${label}: ${理由の 1 行目}`。理由が TOO_LARGE_MESSAGE そのものなら TOO_LARGE_MESSAGE だけ
 *
 * // 行き先のホスト。target = Rust に渡す `[user@]host[:port]`・label = 知らせに出す host・user/host/port = 同じホストかの比べ(契約9)
 * export interface RemoteDropHost { target: string; label: string; user: string | null; host: string; port: number | null }
 * export function hostOfTarget(target: string): RemoteDropHost | null;   // `[user@]host[:port]` を分ける。正しくなければ null
 * export interface DropTerminal { kind: 'terminal' | 'tmux' | 'claude-attach'; rootUri?: string | null; tmuxHost?: string; sshHost?: SshHost | null }
 * export function remoteDropHost(t: DropTerminal): RemoteDropHost | null;
 *   // ② tmux で tmuxHost がある → hostOfTarget(tmuxHost)
 *   // ① kind 'terminal' で rootUri が ssh:// → root の `[user@]host[:port]`(書かれたまま)
 *   // ③ sshHost がある(前面の ssh の行き先。要件107)→ `user@host` か `host`(port は null)
 *   // ④ どれでもない → null(手元: 今のまま)
 *
 * // ページからの送りの本文(Rust の decode_drop_request と同じ形。tests/fixtures/req120/drop-request.bin で両方から固定):
 * //   u32 BE のヘッダーの長さ + UTF-8 の JSON.stringify({ host, files: [{ name, size }] })(鍵はこの順) + 中身を順に詰めたもの
 * export function encodeDropRequest(target: string, files: ReadonlyArray<{ name: string; bytes: Uint8Array }>): Uint8Array;
 *
 * // 落としたもの(契約2): DataTransfer.files の順。folder は items の同じ番目(kind 'file' のもの)の webkitGetAsEntry()?.isDirectory。
 * // 中身は read() で(file.arrayBuffer() → Uint8Array。OS を問わない)。drop の中で同期に呼ぶ(items は drop の後に読めなくなる)
 * export interface DroppedItem { name: string; size: number; folder: boolean; read: () => Promise<Uint8Array> }
 * export function droppedItems(transfer: { files: ArrayLike<File>; items?: ArrayLike<DataTransferItem> }): DroppedItem[];
 *
 * // Rust の答え(DropReport の JSON)と、そこから出す知らせ
 * export interface DropReport { written: string[]; failed: { name: string; reason: string }[]; folders: string[]; unreadable: string[] }
 * export function reportNotices(report: DropReport): string[];  // folders があれば FOLDERS_MESSAGE 1 つ → unreadable → failed の順
 *
 * export interface DropUi { progress(text: string | null): void; notice(line: string): void; paste(text: string): void }
 * export function sendDroppedFiles(host: RemoteDropHost, items: readonly DroppedItem[], send: (body: Uint8Array) => Promise<DropReport>, ui: DropUi): Promise<void>;
 * export function sendLocalPaths(host: RemoteDropHost, paths: readonly string[], send: (target: string, paths: string[]) => Promise<DropReport>, ui: DropUi): Promise<void>;
 *
 * // 一覧の行をターミナルへ落としたとき(契約9・10)。rows は窓の root の下にある(一覧の行は窓の root のもの)
 * export type TreeDropPlan =
 *   | { kind: 'paste'; paths: string[] }                                 // 手元のターミナル(今のまま)・ssh の root の行を同じホストへ
 *   | { kind: 'send-local'; host: RemoteDropHost; paths: string[] }      // 手元の root の行をリモートへ(Rust が読んで送る)
 *   | { kind: 'notice'; message: string };                               // ssh の root の行を違うホストへ(ANOTHER_HOST_MESSAGE)
 * export function treeDropPlan(rootUri: string | null | undefined, host: RemoteDropHost | null, paths: readonly string[]): TreeDropPlan;
 * ```
 * sendDroppedFiles の流れ(契約2・5・6・7):
 *   1. folder のものは送らない(FOLDERS_MESSAGE)。ファイルが 0 なら知らせて終わり(send も progress も呼ばない)
 *   2. ファイルの size の合計が DROP_MAX_TOTAL_BYTES を超えたら、どれも読まず・送らず TOO_LARGE_MESSAGE を知らせて終わり
 *   3. 各ファイルを read()。読めないものは unreadableMessage(名前)。読めたものが 0 なら知らせて終わり
 *   4. progress(uploadingMessage(読めた数, label)) → send(encodeDropRequest(target, 読めたもの))
 *   5. 失敗(reject)→ progress(null)・sendFailedMessage(label, 理由)。貼らない
 *   6. 成功 → progress(null)・written が 1 つ以上なら paste(droppedPathsText(written))(書けたものだけ)・reportNotices を足す
 *   7. 知らせは 1 回の notice(…) に、出た順に空白 1 つで並べた 1 行で(何も無ければ notice を呼ばない)
 * sendLocalPaths: paths が 0 なら何もしない。progress(uploadingMessage(paths の数, label)) → send(target, paths) → 5・6・7 と同じ
 *
 * ## 赤の源
 * `src/lib/terminal-remote-drop.ts` が無いので import が解けずに赤(ファイルごと)。
 *
 * ## 判断の記録(test-writer 2026-12-20 周回2)
 * - 1 つのときは `Uploading 1 file to <host>…`(契約の `Uploading N files` は数の型として読み、英語の単数にした)。2 つ以上は契約どおり
 * - 失敗の 1 行(つながらない・認証できない・書けない)は契約に文言が無いので `Could not send to <host>: <理由>` にした。上限は契約の文言そのまま
 * - 一部の失敗の知らせは `<名前> could not be sent.`(読めないものの `could not be read.` と分けた)
 * - 知らせが重なるとき(フォルダ混じり+読めない+一部の失敗)も、契約6 の「1 行」に従って空白で並べた 1 行にする
 * - 優先は ② tmux の host → ① ssh の root(ふつうのターミナルのタブだけ)→ ③ 前面の ssh。ssh の root の窓のターミナルは手元の ssh が前面に
 *   なるので ③ でも見えるが、port を持つ ① を先にする。手元の tmux・claude-attach のタブは ① にしない(手元で動くため)
 * - 同じホストかは user・host・port を書かれたまま比べる(要件76 の「compared as written」と同じ)。別名を解いて比べない
 * - IPv6 の root(`[::1]:2222`)は Rust の is_valid_host_target が通さないので、今回は送れない(知らせが出る)。固定しない
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';

import { droppedPathsText } from './terminal';
import {
	ANOTHER_HOST_MESSAGE,
	DROP_MAX_TOTAL_BYTES,
	DROP_NOTICE_MS,
	DROP_SEND_COMMAND,
	DROP_SEND_LOCAL_COMMAND,
	FOLDERS_MESSAGE,
	TOO_LARGE_MESSAGE,
	droppedItems,
	encodeDropRequest,
	hostOfTarget,
	notSentMessage,
	remoteDropHost,
	reportNotices,
	sendDroppedFiles,
	sendFailedMessage,
	sendLocalPaths,
	treeDropPlan,
	unreadableMessage,
	uploadingMessage,
	type DropReport,
	type DroppedItem,
	type RemoteDropHost
} from './terminal-remote-drop';

const REPO_ROOT = resolve(__dirname, '../..');
const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';

function host(target: string): RemoteDropHost {
	const h = hostOfTarget(target);
	expect(h, `前提: ${target} は正しい行き先`).not.toBeNull();
	return h!;
}

function report(partial: Partial<DropReport> = {}): DropReport {
	return { written: [], failed: [], folders: [], unreadable: [], ...partial };
}

const enc = new TextEncoder();

function item(name: string, content: string | Uint8Array, opts: { folder?: boolean; size?: number; fails?: boolean } = {}): DroppedItem & { reads: number } {
	const bytes = typeof content === 'string' ? enc.encode(content) : content;
	const it: DroppedItem & { reads: number } = {
		name,
		size: opts.size ?? bytes.length,
		folder: opts.folder ?? false,
		reads: 0,
		read: async () => {
			it.reads += 1;
			if (opts.fails) throw new Error('NotReadableError');
			return bytes;
		}
	};
	return it;
}

function ui() {
	const events: Array<[string, string | null]> = [];
	return {
		events,
		progress: vi.fn((text: string | null) => void events.push(['progress', text])),
		notice: vi.fn((line: string) => void events.push(['notice', line])),
		paste: vi.fn((text: string) => void events.push(['paste', text]))
	};
}

/** 本文を読む(テストの中で Rust の decode_drop_request の代わり)。 */
function decode(body: Uint8Array): { header: { host: string; files: Array<{ name: string; size: number }> }; contents: Uint8Array[] } {
	const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
	const len = view.getUint32(0, false);
	const header = JSON.parse(new TextDecoder().decode(body.subarray(4, 4 + len)));
	let at = 4 + len;
	const contents = header.files.map((f: { size: number }) => {
		const c = body.subarray(at, at + f.size);
		at += f.size;
		return c;
	});
	expect(at, '中身の長さの合計=残り').toBe(body.length);
	return { header, contents };
}

// ---------------------------------------------------------------------------
// 文言と定数
// ---------------------------------------------------------------------------

describe('要件120 知らせの文言と定数(契約2・6・7・9)', () => {
	test('契約の文言どおり', () => {
		expect(FOLDERS_MESSAGE).toBe('Folders cannot be sent.');
		expect(TOO_LARGE_MESSAGE).toBe('Files over 100 MB in total cannot be sent.');
		expect(ANOTHER_HOST_MESSAGE).toBe('Files from another host cannot be sent.');
		expect(unreadableMessage('画面の写し.png')).toBe('画面の写し.png could not be read.');
		expect(notSentMessage('b.png')).toBe('b.png could not be sent.');
		expect(uploadingMessage(2, 'devbox')).toBe('Uploading 2 files to devbox…');
		expect(uploadingMessage(12, 'build-1')).toBe('Uploading 12 files to build-1…');
		expect(uploadingMessage(1, 'devbox')).toBe('Uploading 1 file to devbox…');
	});
	test('失敗の 1 行: 理由の 1 行目だけ。上限の理由は契約の文言そのまま', () => {
		expect(sendFailedMessage('devbox', 'connection refused')).toBe('Could not send to devbox: connection refused');
		expect(sendFailedMessage('devbox', new Error('authentication failed\nmore detail'))).toBe('Could not send to devbox: authentication failed');
		expect(sendFailedMessage('devbox', TOO_LARGE_MESSAGE)).toBe(TOO_LARGE_MESSAGE);
		expect(sendFailedMessage('devbox', 'x')).not.toMatch(/[\r\n]/);
	});
	test('command の名前・上限・知らせの時間(数秒)', () => {
		expect(DROP_SEND_COMMAND).toBe('terminal_send_drop');
		expect(DROP_SEND_LOCAL_COMMAND).toBe('terminal_send_local_drop');
		expect(DROP_MAX_TOTAL_BYTES).toBe(100 * 1024 * 1024);
		expect(DROP_NOTICE_MS).toBeGreaterThanOrEqual(2000);
		expect(DROP_NOTICE_MS).toBeLessThanOrEqual(8000);
	});
});

// ---------------------------------------------------------------------------
// AC-120-1 — リモートかどうかとホスト
// ---------------------------------------------------------------------------

describe('AC-120-1 hostOfTarget: `[user@]host[:port]` を分ける', () => {
	test('user・port の有る無し', () => {
		expect(hostOfTarget('alice@devbox:2222')).toEqual({ target: 'alice@devbox:2222', label: 'devbox', user: 'alice', host: 'devbox', port: 2222 });
		expect(hostOfTarget('devbox')).toEqual({ target: 'devbox', label: 'devbox', user: null, host: 'devbox', port: null });
		expect(hostOfTarget('bob@ci')).toEqual({ target: 'bob@ci', label: 'ci', user: 'bob', host: 'ci', port: null });
		expect(hostOfTarget('ci.example.com:22')).toEqual({ target: 'ci.example.com:22', label: 'ci.example.com', user: null, host: 'ci.example.com', port: 22 });
	});
	test('正しくない指定は null', () => {
		for (const bad of ['', ' ', 'a b', '-oProxyCommand=x', 'host/path', 'ssh://devbox', 'a@b@c', '@devbox', 'devbox:', 'devbox:x', 'devbox:70000', 'dev\nbox']) {
			expect(hostOfTarget(bad), JSON.stringify(bad)).toBeNull();
		}
	});
});

describe('AC-120-1 remoteDropHost: ① ssh の root ② tmux.host ③ ssh の行き先 ④ どれでもない', () => {
	test('① ふつうのターミナルのタブで root が ssh:// → root の `[user@]host[:port]`(書かれたまま)', () => {
		expect(remoteDropHost({ kind: 'terminal', rootUri: ROOT })).toEqual({ target: 'alice@devbox:2222', label: 'devbox', user: 'alice', host: 'devbox', port: 2222 });
		expect(remoteDropHost({ kind: 'terminal', rootUri: 'ssh://devbox/srv/notes' })).toEqual({ target: 'devbox', label: 'devbox', user: null, host: 'devbox', port: null });
	});
	test('② tmux のタブの host(要件98)', () => {
		expect(remoteDropHost({ kind: 'tmux', tmuxHost: 'bob@ci:22', rootUri: 'file:///Users/a/proj' })).toEqual({ target: 'bob@ci:22', label: 'ci', user: 'bob', host: 'ci', port: 22 });
		expect(remoteDropHost({ kind: 'tmux', tmuxHost: 'build-1' })?.target).toBe('build-1');
		// ssh の root の窓の tmux のタブでも、tmux.host が行き先
		expect(remoteDropHost({ kind: 'tmux', tmuxHost: 'build-1', rootUri: ROOT })?.target).toBe('build-1');
	});
	test('③ 前面の ssh の行き先(要件107。打ったままの別名)', () => {
		expect(remoteDropHost({ kind: 'terminal', rootUri: 'file:///Users/a/proj', sshHost: { host: 'mybox', user: null } })).toEqual({ target: 'mybox', label: 'mybox', user: null, host: 'mybox', port: null });
		expect(remoteDropHost({ kind: 'terminal', sshHost: { host: 'work', user: 'carol' } })).toEqual({ target: 'carol@work', label: 'work', user: 'carol', host: 'work', port: null });
	});
	test('① は ③ より先(ssh の root のターミナルは手元の ssh が前面に見えるが、port を持つ root の指定で送る)', () => {
		expect(remoteDropHost({ kind: 'terminal', rootUri: ROOT, sshHost: { host: 'devbox', user: 'alice' } })?.target).toBe('alice@devbox:2222');
	});
	test('④ 手元: 手元の root・root 無し・手元の tmux・claude-attach(ssh の root の窓でも手元で動く)', () => {
		expect(remoteDropHost({ kind: 'terminal', rootUri: 'file:///Users/a/proj' })).toBeNull();
		expect(remoteDropHost({ kind: 'terminal' })).toBeNull();
		expect(remoteDropHost({ kind: 'terminal', rootUri: null, sshHost: null })).toBeNull();
		expect(remoteDropHost({ kind: 'tmux', rootUri: 'file:///Users/a/proj' })).toBeNull();
		expect(remoteDropHost({ kind: 'tmux', rootUri: ROOT })).toBeNull();
		expect(remoteDropHost({ kind: 'claude-attach', rootUri: ROOT })).toBeNull();
	});
	test('正しくない tmux.host・ssh の行き先は手元扱い(送らない)', () => {
		expect(remoteDropHost({ kind: 'tmux', tmuxHost: '-oProxyCommand=x' })).toBeNull();
		expect(remoteDropHost({ kind: 'terminal', sshHost: { host: 'a b', user: null } })).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約2 — 送りの本文(Rust と同じフィクスチャ)
// ---------------------------------------------------------------------------

describe('契約2 encodeDropRequest: Rust の decode_drop_request と同じ形', () => {
	test('tests/fixtures/req120/drop-request.bin とバイトまで同じ(空白・日本語の名前・空のファイル)', () => {
		const fixture = new Uint8Array(readFileSync(resolve(REPO_ROOT, 'src-tauri/tests/fixtures/req120/drop-request.bin')));
		const body = encodeDropRequest('alice@devbox:2222', [
			{ name: 'screen shot 1.png', bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]) },
			{ name: 'メモ.txt', bytes: enc.encode('こんにちは\n') },
			{ name: 'empty', bytes: new Uint8Array(0) }
		]);
		expect(body).toBeInstanceOf(Uint8Array);
		expect(Array.from(body)).toEqual(Array.from(fixture));
	});
	test('ヘッダーの長さは UTF-8 のバイト数・中身は順に詰める', () => {
		const body = encodeDropRequest('devbox', [
			{ name: '画像.png', bytes: Uint8Array.from([1, 2, 3]) },
			{ name: 'b', bytes: Uint8Array.from([9]) }
		]);
		const { header, contents } = decode(body);
		expect(header).toEqual({ host: 'devbox', files: [{ name: '画像.png', size: 3 }, { name: 'b', size: 1 }] });
		expect(contents.map((c) => Array.from(c))).toEqual([[1, 2, 3], [9]]);
	});
});

// ---------------------------------------------------------------------------
// 契約2 — 落としたもの(DataTransfer.files から。フォルダの見分け)
// ---------------------------------------------------------------------------

describe('契約2 droppedItems: DataTransfer.files の順・フォルダは items の webkitGetAsEntry', () => {
	test('名前・大きさ・フォルダの見分け・中身(file.arrayBuffer)', async () => {
		const a = new File([Uint8Array.from([1, 2])], 'a b.png');
		const dir = new File([], 'photos');
		const c = new File(['こんにちは'], 'メモ.txt');
		const entry = (isDirectory: boolean) => ({ kind: 'file', type: '', webkitGetAsEntry: () => ({ isDirectory, isFile: !isDirectory }) });
		const items = droppedItems({
			files: [a, dir, c],
			items: [entry(false), entry(true), entry(false)] as unknown as ArrayLike<DataTransferItem>
		});
		expect(items.map((i) => [i.name, i.size, i.folder])).toEqual([
			['a b.png', 2, false],
			['photos', 0, true],
			['メモ.txt', enc.encode('こんにちは').length, false]
		]);
		expect(Array.from(await items[0].read())).toEqual([1, 2]);
		expect(new TextDecoder().decode(await items[2].read())).toBe('こんにちは');
	});
	test('items が無い・webkitGetAsEntry が無い・null を返す → フォルダでないとみなす(読めなければ読めないと知らせる)', () => {
		const f = new File(['x'], 'x.txt');
		expect(droppedItems({ files: [f] }).map((i) => i.folder)).toEqual([false]);
		expect(droppedItems({ files: [f], items: [{ kind: 'file' }] as unknown as ArrayLike<DataTransferItem> }).map((i) => i.folder)).toEqual([false]);
		expect(droppedItems({ files: [f], items: [{ kind: 'file', webkitGetAsEntry: () => null }] as unknown as ArrayLike<DataTransferItem> }).map((i) => i.folder)).toEqual([false]);
	});
	test('kind が file でない items(文字列のドラッグ)は数えない', () => {
		const f = new File(['x'], 'x.txt');
		const items = [
			{ kind: 'string', type: 'text/plain', webkitGetAsEntry: () => null },
			{ kind: 'file', type: '', webkitGetAsEntry: () => ({ isDirectory: true }) }
		] as unknown as ArrayLike<DataTransferItem>;
		expect(droppedItems({ files: [f], items }).map((i) => [i.name, i.folder])).toEqual([['x.txt', true]]);
	});
	test('drop の中で見分けを済ませる(後で items が読めなくなっても folder は変わらない)', () => {
		const f = new File([], 'photos');
		let alive = true;
		const items = [{ kind: 'file', webkitGetAsEntry: () => (alive ? { isDirectory: true } : null) }] as unknown as ArrayLike<DataTransferItem>;
		const out = droppedItems({ files: [f], items });
		alive = false;
		expect(out[0].folder).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-120-4・5 — 送りの流れ(sendDroppedFiles)
// ---------------------------------------------------------------------------

describe('AC-120-4 sendDroppedFiles: 送って、書けたリモートのパスを貼る', () => {
	test('進みの表示 → 送る → 消す → エスケープしたリモートのパスを空白で区切って貼る(空白・日本語)', async () => {
		const h = host('alice@devbox:2222');
		const u = ui();
		const written = ['/home/alice/.cache/vellis/drops/20261220-120000-ab12/screen shot 1.png', '/home/alice/.cache/vellis/drops/20261220-120000-ab12/メモ.txt'];
		const send = vi.fn(async (body: Uint8Array) => {
			expect(u.events.at(-1), '送っている間は進みの表示').toEqual(['progress', 'Uploading 2 files to devbox…']);
			const { header, contents } = decode(body);
			expect(header).toEqual({ host: 'alice@devbox:2222', files: [{ name: 'screen shot 1.png', size: 3 }, { name: 'メモ.txt', size: enc.encode('メモ').length }] });
			expect(new TextDecoder().decode(contents[1])).toBe('メモ');
			return report({ written });
		});
		await sendDroppedFiles(h, [item('screen shot 1.png', 'png'), item('メモ.txt', 'メモ')], send, u);
		expect(send).toHaveBeenCalledTimes(1);
		expect(u.paste).toHaveBeenCalledTimes(1);
		expect(u.paste).toHaveBeenCalledWith(droppedPathsText(written));
		expect(u.paste.mock.calls[0][0]).toBe('/home/alice/.cache/vellis/drops/20261220-120000-ab12/screen\\ shot\\ 1.png /home/alice/.cache/vellis/drops/20261220-120000-ab12/メモ.txt ');
		const progress = u.events.filter(([k]) => k === 'progress').map(([, t]) => t);
		expect(progress).toEqual(['Uploading 2 files to devbox…', null]);
		expect(u.notice).not.toHaveBeenCalled();
	});
});

describe('AC-120-5 sendDroppedFiles: 知らせと、書けたものだけ貼る', () => {
	test('フォルダだけ → 送らない・進みも出さない・Folders cannot be sent.', async () => {
		const u = ui();
		const send = vi.fn(async () => report());
		const dir = item('photos', '', { folder: true });
		await sendDroppedFiles(host('devbox'), [dir], send, u);
		expect(send).not.toHaveBeenCalled();
		expect(dir.reads, 'フォルダは読まない').toBe(0);
		expect(u.progress).not.toHaveBeenCalled();
		expect(u.paste).not.toHaveBeenCalled();
		expect(u.notice.mock.calls).toEqual([[FOLDERS_MESSAGE]]);
	});
	test('フォルダ混じり → ファイルだけ送って貼り、Folders cannot be sent. を知らせる', async () => {
		const u = ui();
		const send = vi.fn(async (body: Uint8Array) => {
			expect(decode(body).header.files.map((f) => f.name)).toEqual(['a.png']);
			return report({ written: ['/home/u/.cache/vellis/drops/x/a.png'] });
		});
		await sendDroppedFiles(host('devbox'), [item('photos', '', { folder: true }), item('a.png', 'a')], send, u);
		expect(send).toHaveBeenCalledTimes(1);
		expect(u.events.find(([k]) => k === 'progress')).toEqual(['progress', 'Uploading 1 file to devbox…']);
		expect(u.paste).toHaveBeenCalledWith('/home/u/.cache/vellis/drops/x/a.png ');
		expect(u.notice.mock.calls).toEqual([[FOLDERS_MESSAGE]]);
	});
	test('合計 100MB 超え → どれも読まず・送らず・進みも出さず、Files over 100 MB in total cannot be sent.', async () => {
		const u = ui();
		const send = vi.fn(async () => report());
		const a = item('big.mov', 'x', { size: DROP_MAX_TOTAL_BYTES - 10 });
		const b = item('b.png', 'y', { size: 11 });
		await sendDroppedFiles(host('devbox'), [a, b], send, u);
		expect(send).not.toHaveBeenCalled();
		expect(a.reads + b.reads, '超えたら中身を読まない').toBe(0);
		expect(u.progress).not.toHaveBeenCalled();
		expect(u.paste).not.toHaveBeenCalled();
		expect(u.notice).toHaveBeenCalledTimes(1);
		expect(u.notice.mock.calls[0][0]).toContain(TOO_LARGE_MESSAGE);
	});
	test('ちょうど 100MB は送る', async () => {
		const u = ui();
		const send = vi.fn(async () => report({ written: ['/r/a', '/r/b'] }));
		await sendDroppedFiles(host('devbox'), [item('a', 'x', { size: DROP_MAX_TOTAL_BYTES - 1 }), item('b', 'y', { size: 1 })], send, u);
		expect(send).toHaveBeenCalledTimes(1);
	});
	test('つながらない(send が失敗)→ 進みを消し、1 行の知らせ・貼らない', async () => {
		const u = ui();
		const send = vi.fn(async () => {
			throw 'Could not connect: connection refused';
		});
		await sendDroppedFiles(host('alice@devbox:2222'), [item('a.png', 'a')], send, u);
		expect(u.events.filter(([k]) => k === 'progress').map(([, t]) => t)).toEqual(['Uploading 1 file to devbox…', null]);
		expect(u.paste).not.toHaveBeenCalled();
		expect(u.notice.mock.calls).toEqual([['Could not send to devbox: Could not connect: connection refused']]);
	});
	test('Rust が上限で断ったときは契約の文言のまま', async () => {
		const u = ui();
		await sendDroppedFiles(host('devbox'), [item('a.png', 'a')], async () => Promise.reject(TOO_LARGE_MESSAGE), u);
		expect(u.notice.mock.calls).toEqual([[TOO_LARGE_MESSAGE]]);
	});
	test('一部の失敗 → 書けたものだけ貼り、書けなかったものを知らせる', async () => {
		const u = ui();
		const send = vi.fn(async () => report({ written: ['/r/drops/x/a.png'], failed: [{ name: 'b.png', reason: 'permission denied' }] }));
		await sendDroppedFiles(host('devbox'), [item('a.png', 'a'), item('b.png', 'b')], send, u);
		expect(u.paste.mock.calls).toEqual([['/r/drops/x/a.png ']]);
		expect(u.notice.mock.calls).toEqual([[notSentMessage('b.png')]]);
	});
	test('全部書けなかった → 貼らない・知らせる', async () => {
		const u = ui();
		await sendDroppedFiles(host('devbox'), [item('a.png', 'a')], async () => report({ failed: [{ name: 'a.png', reason: 'x' }] }), u);
		expect(u.paste).not.toHaveBeenCalled();
		expect(u.notice.mock.calls).toEqual([['a.png could not be sent.']]);
	});
	test('読めないもの → 送らず <名前> could not be read.、ほかは送る', async () => {
		const u = ui();
		const send = vi.fn(async (body: Uint8Array) => {
			expect(decode(body).header.files.map((f) => f.name)).toEqual(['ok.txt']);
			return report({ written: ['/r/ok.txt'] });
		});
		await sendDroppedFiles(host('devbox'), [item('locked.bin', 'z', { fails: true }), item('ok.txt', 'o')], send, u);
		expect(u.paste).toHaveBeenCalledWith('/r/ok.txt ');
		expect(u.notice.mock.calls).toEqual([['locked.bin could not be read.']]);
	});
	test('全部読めない → 送らない・進みも出さない', async () => {
		const u = ui();
		const send = vi.fn(async () => report());
		await sendDroppedFiles(host('devbox'), [item('a', 'z', { fails: true })], send, u);
		expect(send).not.toHaveBeenCalled();
		expect(u.progress).not.toHaveBeenCalled();
		expect(u.notice.mock.calls).toEqual([['a could not be read.']]);
	});
	test('知らせが重なっても 1 回・1 行(フォルダ → 読めない → 書けない の順に空白で並べる)', async () => {
		const u = ui();
		const send = async () => report({ written: ['/r/c'], failed: [{ name: 'b', reason: 'x' }] });
		await sendDroppedFiles(host('devbox'), [item('d', '', { folder: true }), item('a', 'z', { fails: true }), item('b', 'b'), item('c', 'c')], send, u);
		expect(u.notice).toHaveBeenCalledTimes(1);
		expect(u.notice.mock.calls[0][0]).toBe('Folders cannot be sent. a could not be read. b could not be sent.');
		expect(u.notice.mock.calls[0][0]).not.toMatch(/[\r\n]/);
		expect(u.paste).toHaveBeenCalledWith('/r/c ');
	});
});

describe('reportNotices: Rust の答えからの知らせ', () => {
	test('folders → FOLDERS_MESSAGE 1 つ・unreadable → could not be read・failed → could not be sent', () => {
		expect(reportNotices(report())).toEqual([]);
		expect(reportNotices(report({ folders: ['a', 'b'], unreadable: ['x.txt'], failed: [{ name: 'y.png', reason: 'r' }] }))).toEqual([
			FOLDERS_MESSAGE,
			'x.txt could not be read.',
			'y.png could not be sent.'
		]);
	});
});

// ---------------------------------------------------------------------------
// AC-120-7 — 一覧の行
// ---------------------------------------------------------------------------

describe('AC-120-7 treeDropPlan: 一覧の行をターミナルへ落としたとき', () => {
	const local = 'file:///Users/a/proj';
	test('手元のターミナル → 今のまま貼る(契約10)', () => {
		expect(treeDropPlan(local, null, ['/Users/a/proj/x.md'])).toEqual({ kind: 'paste', paths: ['/Users/a/proj/x.md'] });
		expect(treeDropPlan(ROOT, null, ['/home/alice/proj/x.md'])).toEqual({ kind: 'paste', paths: ['/home/alice/proj/x.md'] });
	});
	test('手元の root の行をリモートのターミナルへ → 送る(Rust が読む)', () => {
		const h = host('mybox');
		expect(treeDropPlan(local, h, ['/Users/a/proj/x.md', '/Users/a/proj/sub'])).toEqual({ kind: 'send-local', host: h, paths: ['/Users/a/proj/x.md', '/Users/a/proj/sub'] });
	});
	test('ssh の root の行を同じホスト(user・host・port が同じ)へ → 送らずリモートのパスを貼る', () => {
		expect(treeDropPlan(ROOT, host('alice@devbox:2222'), ['/home/alice/proj/x.md'])).toEqual({ kind: 'paste', paths: ['/home/alice/proj/x.md'] });
		expect(treeDropPlan('ssh://devbox/srv', host('devbox'), ['/srv/a b.md'])).toEqual({ kind: 'paste', paths: ['/srv/a b.md'] });
	});
	test('ssh の root の行を違うホストへ → 送らず Files from another host cannot be sent.(user・port の違いも違うホスト)', () => {
		for (const other of ['build-1', 'devbox', 'alice@devbox', 'devbox:2222', 'bob@devbox:2222', 'alice@devbox:22']) {
			expect(treeDropPlan(ROOT, host(other), ['/home/alice/proj/x.md']), other).toEqual({ kind: 'notice', message: ANOTHER_HOST_MESSAGE });
		}
	});
});

describe('AC-120-7 sendLocalPaths: 手元の行を Rust に読ませて送る', () => {
	test('進み → send(target, paths) → 消す → 書けたリモートのパスを貼る', async () => {
		const u = ui();
		const send = vi.fn(async (target: string, paths: string[]) => {
			expect(target).toBe('mybox');
			expect(paths).toEqual(['/Users/a/proj/a b.md', '/Users/a/proj/c.png']);
			expect(u.events.at(-1)).toEqual(['progress', 'Uploading 2 files to mybox…']);
			return report({ written: ['/home/me/.cache/vellis/drops/x/a b.md', '/home/me/.cache/vellis/drops/x/c.png'] });
		});
		await sendLocalPaths(host('mybox'), ['/Users/a/proj/a b.md', '/Users/a/proj/c.png'], send, u);
		expect(send).toHaveBeenCalledTimes(1);
		expect(u.paste.mock.calls).toEqual([['/home/me/.cache/vellis/drops/x/a\\ b.md /home/me/.cache/vellis/drops/x/c.png ']]);
		expect(u.events.filter(([k]) => k === 'progress').at(-1)).toEqual(['progress', null]);
		expect(u.notice).not.toHaveBeenCalled();
	});
	test('Rust の答えのフォルダ・読めないもの・書けないものを 1 行で知らせ、書けたものだけ貼る', async () => {
		const u = ui();
		await sendLocalPaths(
			host('mybox'),
			['/p/sub', '/p/gone.txt', '/p/b', '/p/c'],
			async () => report({ written: ['/r/c'], folders: ['sub'], unreadable: ['gone.txt'], failed: [{ name: 'b', reason: 'x' }] }),
			u
		);
		expect(u.paste.mock.calls).toEqual([['/r/c ']]);
		expect(u.notice.mock.calls).toEqual([['Folders cannot be sent. gone.txt could not be read. b could not be sent.']]);
	});
	test('上限・つながらない(reject)→ 貼らずに 1 行', async () => {
		const u = ui();
		await sendLocalPaths(host('mybox'), ['/p/big.mov'], async () => Promise.reject(TOO_LARGE_MESSAGE), u);
		expect(u.notice.mock.calls).toEqual([[TOO_LARGE_MESSAGE]]);
		const v = ui();
		await sendLocalPaths(host('mybox'), ['/p/a'], async () => Promise.reject(new Error('host key mismatch')), v);
		expect(v.notice.mock.calls).toEqual([['Could not send to mybox: host key mismatch']]);
		expect(u.paste).not.toHaveBeenCalled();
		expect(v.paste).not.toHaveBeenCalled();
	});
	test('0 本なら何もしない', async () => {
		const u = ui();
		const send = vi.fn(async () => report());
		await sendLocalPaths(host('mybox'), [], send, u);
		expect(send).not.toHaveBeenCalled();
		expect(u.events).toEqual([]);
	});
});
