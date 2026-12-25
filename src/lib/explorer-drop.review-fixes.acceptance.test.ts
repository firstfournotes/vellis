/**
 * 要件121 の受け入れテスト — 仕上げの検査(verify・code-review の 1 回目)の指摘を直すもの(test-writer 2026-12-20 仕上げ・既存のテストは変えない)。
 * 純関数と後段 `uploadDroppedToRemote` を、invoke をモックして直接呼ぶ(unit プロジェクト)。
 *
 * - F1(verify 穴2): 危ない名前の判定を Rust(`char::is_control` = U+0000〜U+001F・U+007F〜U+009F)と同じにする。U+0080〜U+009F の制御文字を
 *   含む名前も、落としたときに飛ばして skipped に数える(Rust が upload_conflicts で断って、送り全体が失敗にならないように)
 * - F2(code-review 7・verify 穴3): 落とした時の大きさ(`file.size`)と、実際に読めたバイト数が違う(縮んだ・伸びた)ファイルは成功にしない。
 *   送りを失敗にし(`Could not upload to <host>: <名前を含まない短い理由>`)、`explorer_upload_abort` を呼ぶ。そのファイルの
 *   `explorer_upload_file_end`(名前を付ける)と、送りの `explorer_upload_finish` は呼ばない。残りも送らない
 *
 * ## 判断の記録(test-writer 2026-12-20 仕上げ)
 * - F1 の境目: U+00A0(改行しない空白)は制御文字でないので送る(Rust の is_control も偽)
 * - F2 の「縮んだ」は、`slice()` が頼んだより短い(0 バイトも)中身を返すこと。「伸びた」は、`slice()` が頼んだより長い中身を返すこととして
 *   作った(Blob の slice は本来 size で切られるので、伸びたことが JS に見えるのは読んだ長さが合わないときだけ)。違いに気づくのが
 *   そのチャンクを送る前か後かは固定しない。固定するのは、名前を付けない(file_end なし)・終わりにしない(finish なし)・abort を呼ぶ・
 *   失敗の知らせ・終わりの知らせ(Uploaded …)を出さない・一覧の読み直し(reveal)をしない
 *
 * ## 赤の源
 * F1: isUnsafeName が U+0000〜U+001F・U+007F しか見ない。F2: 読んだ長さを見ずに、短いチャンク(0 バイトも)を送って file_end・finish まで進む。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import { invoke } from '$lib/ipc';
import * as api from '$lib/explorer-drop';
import { dirEntry, fileEntry, itemsOf } from './__fixtures__/explorer-drop-entries';

type Node = { kind: 'file'; name: string; size: number; file: Blob } | { kind: 'dir'; name: string; children: Node[] };
type Tree = { nodes: Node[]; skipped: number };
type Status = { kind: 'progress' | 'notice'; text: string } | null;

const lib = api as unknown as {
	readDroppedTree(items: unknown): Promise<Tree>;
	flattenTree(nodes: Node[]): Array<{ relPath: string; kind: string }>;
	formatDone(count: number, folderName: string, skipped: number): string;
	uploadDroppedToRemote(
		root: string,
		destDir: string,
		tree: Tree,
		ui: {
			ask(conflicts: unknown[], destDir: string): Promise<string>;
			show(status: Status): void;
			stopped(): boolean;
			reveal(destDir: string, firstName: string | null): Promise<void> | void;
		}
	): Promise<string>;
};

const invokeMock = vi.mocked(invoke);
const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const SUB = `${ROOT}/sub`;
const MiB = 1024 * 1024;

type Call = { cmd: string; args: unknown };
let log: Call[] = [];
let shown: Status[] = [];
let revealed: unknown[] = [];

beforeEach(() => {
	log = [];
	shown = [];
	revealed = [];
	invokeMock.mockReset();
	invokeMock.mockImplementation((async (cmd: string, args?: unknown) => {
		log.push({ cmd, args });
		switch (cmd) {
			case 'explorer_upload_conflicts':
				return [];
			case 'explorer_upload_begin':
				return 41;
			case 'explorer_upload_make_dir':
				return (args as { relPath: string }).relPath;
			case 'explorer_upload_file_end': {
				const starts = log.filter((c) => c.cmd === 'explorer_upload_file_start');
				return (starts.at(-1)?.args as { relPath: string } | undefined)?.relPath ?? '';
			}
			default:
				return null;
		}
	}) as never);
});

const callsOf = (cmd: string) => log.filter((c) => c.cmd === cmd);

function ui() {
	return {
		ask: async () => 'replace',
		show: (s: Status) => {
			shown.push(s);
		},
		stopped: () => false,
		reveal: (destDir: string, firstName: string | null) => {
			revealed.push([destDir, firstName]);
		}
	};
}

const lastNotice = () => [...shown].reverse().find((s) => s?.kind === 'notice')?.text ?? '';

// ---------------------------------------------------------------------------
// F1 — U+0080〜U+009F の制御文字も危ない名前(Rust と同じ)
// ---------------------------------------------------------------------------

describe('F1 危ない名前の判定は Rust と同じ(U+0080〜U+009F の制御文字も飛ばす)', () => {
	it('U+0080・U+0085・U+009F を含むファイル・フォルダは送らず skipped に数える(フォルダの中は読まない)。U+00A0 は送る', async () => {
		const inside = dirEntry('dir\u0090', [fileEntry('in.txt', 'in')]);
		const tree = await lib.readDroppedTree(
			itemsOf([
				fileEntry('ok.txt', 'ok'),
				fileEntry('nel\u0085.txt', 'x'),
				fileEntry('c1\u0080', 'x'),
				fileEntry('apc\u009f.md', 'x'),
				inside,
				fileEntry('nbsp\u00a0.txt', 'nb')
			])
		);
		expect(tree.nodes.map((n) => n.name)).toEqual(['ok.txt', 'nbsp\u00a0.txt']);
		expect(tree.skipped).toBe(4);
		expect(inside.readerCalls, 'the contents of a skipped folder are not read').toBe(0);
	});

	it('入れ子の中の U+0085 の名前も飛ばし、送り全体は失敗にならない(残りを送って · 1 skipped)', async () => {
		const tree = await lib.readDroppedTree(itemsOf([dirEntry('docs', [fileEntry('a.txt', 'alpha'), fileEntry('b\u0085.txt', 'beta')])]));
		expect(lib.flattenTree(tree.nodes).map((i) => i.relPath)).toEqual(['docs', 'docs/a.txt']);
		expect(tree.skipped).toBe(1);
		const outcome = await lib.uploadDroppedToRemote(ROOT, SUB, tree, ui());
		expect(outcome).toBe('done');
		expect((callsOf('explorer_upload_conflicts')[0].args as { items: Array<{ relPath: string }> }).items.map((i) => i.relPath)).toEqual(['docs', 'docs/a.txt']);
		expect(lastNotice()).toBe(lib.formatDone(2, 'sub', 1));
		for (const c of log) expect(JSON.stringify(c.args ?? null), `${c.cmd} carries no C1 control character`).not.toMatch(/[\u0080-\u009f]/);
	});
});

// ---------------------------------------------------------------------------
// F2 — 落とした時の大きさと読めたバイト数が違うファイルは成功にしない
// ---------------------------------------------------------------------------

/**
 * `declared` バイトと名乗り、slice() は `actual` から切り出す File。`grow` なら、size の終わりまでを頼む slice が `actual` の残り全部を返す
 * (頼んだより長い)。
 */
function changedFile(name: string, declared: number, actual: Uint8Array, grow = false): Blob {
	const base = new File([], name);
	return Object.create(base, {
		size: { value: declared },
		name: { value: name },
		slice: {
			value: (start = 0, end = declared) => {
				const from = Math.min(start, actual.length);
				const to = grow && end >= declared ? actual.length : Math.min(end, declared, actual.length);
				return new Blob([actual.slice(from, Math.max(from, to)) as BlobPart]);
			}
		},
		arrayBuffer: { value: () => Promise.reject(new Error('fixture: read it in slices')) }
	}) as Blob;
}

const bytes = (n: number, seed = 0) => {
	const b = new Uint8Array(n);
	for (let i = 0; i < n; i++) b[i] = (i * 7 + seed) % 251;
	return b;
};

const fileNode = (name: string, file: Blob, size = file.size): Node => ({ kind: 'file', name, size, file });

describe('F2 落とした時の大きさ(file.size)と読めたバイト数が違うファイルは、送りを失敗にして abort を呼ぶ', () => {
	const cases: Array<[string, Blob]> = [
		['縮んだ(3 MiB と名乗り、1 MiB しか読めない)', changedFile('secret-shrunk.bin', 3 * MiB, bytes(MiB))],
		['縮んで空(10 バイトと名乗り、0 バイト)', changedFile('secret-shrunk.bin', 10, new Uint8Array(0))],
		['伸びた(5 バイトと名乗り、11 バイト読める)', changedFile('secret-shrunk.bin', 5, new TextEncoder().encode('hello world'), true)],
		['伸びた(1 MiB + 10 と名乗り、1 MiB + 20 読める)', changedFile('secret-shrunk.bin', MiB + 10, bytes(MiB + 20), true)]
	];

	for (const [label, blob] of cases) {
		it(label, async () => {
			const tree: Tree = { nodes: [fileNode('secret-shrunk.bin', blob), fileNode('z.txt', new Blob(['zz']))], skipped: 0 };
			const outcome = await lib.uploadDroppedToRemote(ROOT, SUB, tree, ui());
			expect(outcome).toBe('failed');
			expect(callsOf('explorer_upload_file_start').map((c) => (c.args as { relPath: string }).relPath), 'the rest is not sent').toEqual(['secret-shrunk.bin']);
			expect(callsOf('explorer_upload_file_end'), 'the file is not given its name').toHaveLength(0);
			expect(callsOf('explorer_upload_finish'), 'the send does not end as a success').toHaveLength(0);
			expect(callsOf('explorer_upload_abort').map((c) => c.args)).toEqual([{ uploadId: 41 }]);
			const notice = lastNotice();
			expect(notice).toMatch(/^Could not upload to devbox: \S/);
			expect(notice, 'the reason carries no name').not.toContain('secret-shrunk');
			expect(notice).not.toMatch(/[\r\n]/);
			expect(shown.some((s) => s?.kind === 'notice' && /^Uploaded/.test(s.text)), 'no done notice').toBe(false);
			expect(revealed, 'the list is not read again as after a send').toEqual([]);
		});
	}

	it('大きさが合うファイルは今のまま送れる(守り)', async () => {
		const content = bytes(MiB + 3);
		const tree: Tree = { nodes: [fileNode('ok.bin', new Blob([content as BlobPart]))], skipped: 0 };
		expect(await lib.uploadDroppedToRemote(ROOT, SUB, tree, ui())).toBe('done');
		expect(callsOf('explorer_upload_file_end')).toHaveLength(1);
		expect(callsOf('explorer_upload_finish')).toHaveLength(1);
		expect(callsOf('explorer_upload_abort')).toHaveLength(0);
		expect(callsOf('explorer_upload_chunk').reduce((n, c) => n + (c.args as Uint8Array).length, 0)).toBe(MiB + 3);
	});
});
