/**
 * 要件121(ssh の root の窓の Explorer にファイルやフォルダを落とすと、リモートのマシンのそのフォルダへ送る)の受け入れテスト —
 * フロントの純関数(docs/requirements/req-121.md 契約1・2・3・6・7・8・AC-121-1・3・6・7)。
 * 部品の配線(落とし込みの受け方・行き先の色・0.8 秒で開く)は src/components/Explorer.os-drop.wiring.test.ts、
 * 後段の流れ(同じ名前のダイアログ・送り・進み・読み直し)は src/components/Explorer.upload.wiring.test.ts、
 * ゲート用の口は src/components/Explorer.gate-drop-hook*.wiring.test.ts、Rust の書き込みは src-tauri/tests/ の acceptance_req121*。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回1。implementer はこれに従う)
 * 新しいファイル `src/lib/explorer-drop.ts`(純関数・副作用なしを中心。Explorer.svelte の中にロジックを埋めない):
 * ```ts
 * export const OVER_LIMIT = 1024 ** 3;                                        // Rust の upload_begin の上限と同じ(契約7)
 * export const OVER_LIMIT_MESSAGE = 'Items over 1 GB in total cannot be sent.';
 * export const UPLOAD_NOTICE_MS: number;                                      // 終わりの知らせを出しておく時間(2000〜10000。契約6「数秒」)
 * export const GATE_EXPLORER_DROP_HOOK = '__vellisGateExplorerDrop';          // ゲート用の口の名前(旗は既存の devtools_menu)
 *
 * // 落としたものの木(readDroppedTree が作る。ゲート用の口もこの形を受ける)
 * export type DroppedNode =
 *   | { kind: 'file'; name: string; size: number; file: Blob }    // file = entry.file() が返したもの(中身は slice で読む)
 *   | { kind: 'dir'; name: string; children: DroppedNode[] };
 * export interface DroppedTree { nodes: DroppedNode[]; skipped: number }
 *
 * // Rust の explorer_upload_conflicts に渡す形(serde: tag = "kind"・フィールドは camelCase)
 * export type UploadItem = { relPath: string; kind: 'dir' } | { relPath: string; kind: 'file'; size: number };
 *
 * export function resolveDropTarget(a: { root: string; rowUri: string | null; rowKind: 'dir' | 'file' | null }): string | null;
 *   // 行き先のフォルダの URI。root が ssh:// でなければ null(手元の窓は何もしない)。rowUri が null(空き場所)→ root、
 *   // rowKind 'dir' → rowUri、'file' → その親(`$lib/uri` の parentUri)。root の下(root そのものか root + '/' で始まる)でなければ null。
 *   // `.`・`..` の成分を含む rowUri も null(root の外を指し得る)
 * export function readDroppedTree(items: ArrayLike<DataTransferItem-like>): Promise<DroppedTree>;
 *   // items の webkitGetAsEntry() は、呼んだその場で(最初の await より前に)全部呼ぶ(drop の事象が終わると読めない)。
 *   // kind が 'file' でない item(URL の文字など)は数えずに無視。webkitGetAsEntry() が null・投げる、entry.file() が失敗、
 *   // フォルダの readEntries が失敗、ファイルでもフォルダでもない(シンボリックリンクに当たる)、名前が空・`.`・`..`・`/` を含む・
 *   // 制御文字(U+0000〜U+001F・U+007F)を含む → 送らず skipped に 1 足す(飛ばしたフォルダの中は読まない・数えない)。
 *   // フォルダは readEntries を [] が返るまで繰り返して全部読む。並びは items と readEntries の順
 * export function flattenTree(nodes: DroppedNode[]): UploadItem[];   // 前順(親が子より先)。relPath は '/' でつなぐ
 * export function totalBytes(nodes: DroppedNode[]): number;           // ファイルの size の合計(入れ子も)
 * export function formatProgress(current: number, total: number, doneBytes: number, totalBytes: number): string;
 *   // `Uploading ${current} of ${total} · ${MB(doneBytes)} of ${MB(totalBytes)}`。MB = バイト / 2^20 を小数 1 桁 + ' MB'
 * export function formatDone(count: number, folderName: string, skipped: number): string;
 *   // `Uploaded ${count} items to ${folderName}`(1 つなら `1 item`)+ 飛ばしたものがあれば ` · ${skipped} skipped`
 * export function formatFailure(host: string, reason: string): string;   // `Could not upload to ${host}: ${reason}`
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-20・推奨で進めた)
 * - MB は 2^20 バイト(既存の表示の関数は無い。同じ機能の上限 1 GB = 1024^3 と単位をそろえる)
 * - 「何個」は flattenTree の数(ファイルとフォルダを入れ子まで全部数える)。「何個中何個」の前の数は、今送っているものの番号(1 から)
 * - 名前の危ないフォルダ・読めないフォルダは、フォルダ 1 つとして 1 つ数え、中は読まない
 * - シンボリックリンクに当たるもの= entry がファイルでもフォルダでもないもの(WebKit がリンクの先をたどって渡すものは JS では
 *   見分けられない。リンクの扱いの残りは Rust の側の確かめと試用で見る)
 *
 * ## 赤の源
 * `src/lib/explorer-drop.ts` が無い → import で落ち、ファイル全体が赤(未実装)。
 */
import { describe, expect, it } from 'vitest';
import * as api from '$lib/explorer-drop';
import { dirEntry, fileEntry, itemsOf, linkEntry } from './__fixtures__/explorer-drop-entries';

type Node = { kind: 'file'; name: string; size: number; file: Blob } | { kind: 'dir'; name: string; children: Node[] };
type Tree = { nodes: Node[]; skipped: number };
type Item = { relPath: string; kind: 'dir' } | { relPath: string; kind: 'file'; size: number };

const lib = api as unknown as {
	OVER_LIMIT: number;
	OVER_LIMIT_MESSAGE: string;
	UPLOAD_NOTICE_MS: number;
	GATE_EXPLORER_DROP_HOOK: string;
	resolveDropTarget(a: { root: string; rowUri: string | null; rowKind: 'dir' | 'file' | null }): string | null;
	readDroppedTree(items: unknown): Promise<Tree> | Tree;
	flattenTree(nodes: Node[]): Item[];
	totalBytes(nodes: Node[]): number;
	formatProgress(current: number, total: number, doneBytes: number, totalBytes: number): string;
	formatDone(count: number, folderName: string, skipped: number): string;
	formatFailure(host: string, reason: string): string;
};

/** 木を比べやすい形に(file の Blob は外す)。 */
function shape(nodes: Node[]): unknown[] {
	return nodes.map((n) => (n.kind === 'file' ? { kind: 'file', name: n.name, size: n.size } : { kind: 'dir', name: n.name, children: shape(n.children) }));
}

const fileNode = (name: string, size: number): Node => ({ kind: 'file', name, size, file: new Blob([new Uint8Array(size)]) });
const dirNode = (name: string, children: Node[]): Node => ({ kind: 'dir', name, children });

// ---------------------------------------------------------------------------
// 定数(契約6・7)
// ---------------------------------------------------------------------------

describe('定数: 上限・知らせの文・知らせの時間・ゲート用の口の名前', () => {
	it('OVER_LIMIT = 1024^3(1 GB)・OVER_LIMIT_MESSAGE は契約7 の文のまま', () => {
		expect(lib.OVER_LIMIT).toBe(1024 ** 3);
		expect(lib.OVER_LIMIT_MESSAGE).toBe('Items over 1 GB in total cannot be sent.');
	});
	it('UPLOAD_NOTICE_MS は「数秒」(2000〜10000 ms)', () => {
		expect(typeof lib.UPLOAD_NOTICE_MS).toBe('number');
		expect(lib.UPLOAD_NOTICE_MS).toBeGreaterThanOrEqual(2000);
		expect(lib.UPLOAD_NOTICE_MS).toBeLessThanOrEqual(10000);
	});
	it('GATE_EXPLORER_DROP_HOOK = "__vellisGateExplorerDrop"', () => {
		expect(lib.GATE_EXPLORER_DROP_HOOK).toBe('__vellisGateExplorerDrop');
	});
});

// ---------------------------------------------------------------------------
// AC-121-1: 行き先の決め方(契約1・2)
// ---------------------------------------------------------------------------

describe('AC-121-1 resolveDropTarget: 行き先のフォルダ', () => {
	const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';

	it('フォルダの行 → そのフォルダ(入れ子でも)', () => {
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/sub`, rowKind: 'dir' })).toBe(`${ROOT}/sub`);
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/sub/deeper`, rowKind: 'dir' })).toBe(`${ROOT}/sub/deeper`);
	});

	it('ファイルの行 → そのファイルのフォルダ(root 直下のファイルなら root)', () => {
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/sub/a.png`, rowKind: 'file' })).toBe(`${ROOT}/sub`);
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/README.md`, rowKind: 'file' })).toBe(ROOT);
	});

	it('行の無い空き場所 → root', () => {
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: null, rowKind: null })).toBe(ROOT);
	});

	it('ポートや user の無い ssh の root でも同じ', () => {
		const root = 'ssh://devbox/srv/data';
		expect(lib.resolveDropTarget({ root, rowUri: null, rowKind: null })).toBe(root);
		expect(lib.resolveDropTarget({ root, rowUri: `${root}/x`, rowKind: 'dir' })).toBe(`${root}/x`);
		expect(lib.resolveDropTarget({ root, rowUri: `${root}/x/y.txt`, rowKind: 'file' })).toBe(`${root}/x`);
	});

	it('root の外を指す行 → null(親のフォルダ・名前が前方だけ同じフォルダ・別のホスト・別のポート・`..` を含む)', () => {
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: 'ssh://alice@devbox:2222/home/alice', rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: 'ssh://alice@devbox:2222/home/alice/project2', rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: 'ssh://alice@devbox:2222/home/alice/project2/a.txt', rowKind: 'file' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: 'ssh://alice@other:2222/home/alice/proj/sub', rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: 'ssh://alice@devbox:22/home/alice/proj/sub', rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/../other`, rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/sub/../../etc`, rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: ROOT, rowUri: `${ROOT}/./sub`, rowKind: 'dir' })).toBeNull();
	});

	it('手元の root の窓 → いつも null(何もしない。行・空き場所のどれでも)', () => {
		const local = 'file:///Users/a/proj';
		expect(lib.resolveDropTarget({ root: local, rowUri: null, rowKind: null })).toBeNull();
		expect(lib.resolveDropTarget({ root: local, rowUri: `${local}/sub`, rowKind: 'dir' })).toBeNull();
		expect(lib.resolveDropTarget({ root: local, rowUri: `${local}/a.md`, rowKind: 'file' })).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-121-3・6(JS の側): 木の読み取り(契約3)
// ---------------------------------------------------------------------------

describe('AC-121-3 readDroppedTree: webkitGetAsEntry でフォルダを形のまま、中身ごとたどる', () => {
	it('ファイル 2 つと入れ子のフォルダ(空のフォルダ・分けて返る readEntries を含む)を、形・名前・大きさのまま読む', async () => {
		const a = fileEntry('a.txt', 'alpha');
		const b = fileEntry('b.png', new Uint8Array([1, 2, 3]));
		const c = fileEntry('c.md', 'gamma');
		const d = fileEntry('d.txt', 'delta!');
		const e = fileEntry('e.txt', 'e');
		// docs の中身は 4 つ・readEntries は 2 個ずつ返す(全部読むには [] まで繰り返す)
		const docs = dirEntry('docs', [c, dirEntry('deep', [d]), dirEntry('empty', []), e], { batch: 2 });
		const tree = await lib.readDroppedTree(itemsOf([a, b, docs]));
		expect(tree.skipped).toBe(0);
		expect(shape(tree.nodes)).toEqual([
			{ kind: 'file', name: 'a.txt', size: 5 },
			{ kind: 'file', name: 'b.png', size: 3 },
			{
				kind: 'dir',
				name: 'docs',
				children: [
					{ kind: 'file', name: 'c.md', size: 5 },
					{ kind: 'dir', name: 'deep', children: [{ kind: 'file', name: 'd.txt', size: 6 }] },
					{ kind: 'dir', name: 'empty', children: [] },
					{ kind: 'file', name: 'e.txt', size: 1 }
				]
			}
		]);
	});

	it('ファイルの node の file は entry.file() が返したもの(中身はあとで読む。ここでは読まない)', async () => {
		const a = fileEntry('a.txt', 'alpha', { wholeReadForbidden: true });
		const tree = await lib.readDroppedTree(itemsOf([a]));
		const node = tree.nodes[0] as Extract<Node, { kind: 'file' }>;
		expect(node.kind).toBe('file');
		expect(node.file).toBe(a.blob);
	});

	it('webkitGetAsEntry は呼んだその場で全部呼ぶ: 呼んだ直後に items が読めなくなっても(drop の事象の終わり)、全部読める', async () => {
		const items = itemsOf([fileEntry('a.txt', 'a'), dirEntry('docs', [fileEntry('b.txt', 'bb')]), fileEntry('c.txt', 'ccc')]);
		const pending = lib.readDroppedTree(items);
		items.alive = false;
		const tree = await pending;
		expect(tree.skipped).toBe(0);
		expect(shape(tree.nodes)).toEqual([
			{ kind: 'file', name: 'a.txt', size: 1 },
			{ kind: 'dir', name: 'docs', children: [{ kind: 'file', name: 'b.txt', size: 2 }] },
			{ kind: 'file', name: 'c.txt', size: 3 }
		]);
	});

	it('kind が file でない item(ドラッグに付く URL の文字など)は数えずに無視する', async () => {
		const tree = await lib.readDroppedTree(itemsOf([{ string: 'file:///Users/a/x.txt' }, fileEntry('x.txt', 'x')]));
		expect(shape(tree.nodes)).toEqual([{ kind: 'file', name: 'x.txt', size: 1 }]);
		expect(tree.skipped).toBe(0);
	});
});

describe('AC-121-6(JS の側) readDroppedTree: シンボリックリンク・読めないもの・危ない名前は飛ばし、数を出す', () => {
	it('シンボリックリンクに当たるもの(ファイルでもフォルダでもない)は飛ばす(最上位でも入れ子でも)', async () => {
		const tree = await lib.readDroppedTree(itemsOf([linkEntry('link-top'), dirEntry('docs', [linkEntry('link-in'), fileEntry('ok.txt', 'ok')])]));
		expect(shape(tree.nodes)).toEqual([{ kind: 'dir', name: 'docs', children: [{ kind: 'file', name: 'ok.txt', size: 2 }] }]);
		expect(tree.skipped).toBe(2);
	});

	it('読めないもの: webkitGetAsEntry が null・投げる、file() が失敗、フォルダの readEntries が失敗 → それぞれ 1 つ飛ばす', async () => {
		const tree = await lib.readDroppedTree(
			itemsOf([null, 'throws', fileEntry('bad.bin', 'x', { unreadable: true }), dirEntry('locked', [fileEntry('in.txt', 'x')], { unreadable: true }), fileEntry('ok.txt', 'ok')])
		);
		expect(shape(tree.nodes)).toEqual([{ kind: 'file', name: 'ok.txt', size: 2 }]);
		expect(tree.skipped).toBe(4);
	});

	it('危ない名前(空・`.`・`..`・`/` を含む・制御文字を含む)は送らない。入れ子の中も', async () => {
		const tree = await lib.readDroppedTree(
			itemsOf([
				fileEntry('', 'x'),
				fileEntry('.', 'x'),
				fileEntry('..', 'x'),
				fileEntry('a/b.txt', 'x'),
				fileEntry('bell\u0007.txt', 'x'),
				fileEntry('nul\u0000.txt', 'x'),
				fileEntry('line\nbreak.txt', 'x'),
				fileEntry('del\u007f.txt', 'x'),
				dirEntry('docs', [fileEntry('tab\t.txt', 'x'), fileEntry('fine.txt', 'fine')]),
				fileEntry('.hidden', 'h'),
				fileEntry('日本語 の 名前.txt', 'ja')
			])
		);
		// 先頭が `.` の名前・空白・日本語は危なくない(送る)
		expect(shape(tree.nodes)).toEqual([
			{ kind: 'dir', name: 'docs', children: [{ kind: 'file', name: 'fine.txt', size: 4 }] },
			{ kind: 'file', name: '.hidden', size: 1 },
			{ kind: 'file', name: '日本語 の 名前.txt', size: 2 }
		]);
		expect(tree.skipped).toBe(9);
	});

	it('名前の危ないフォルダ・読めないフォルダは 1 つとして数え、中は読まない', async () => {
		const inside = dirEntry('..', [fileEntry('a.txt', 'a'), fileEntry('b.txt', 'b')]);
		const ctrl = dirEntry('ctl\u001b', [fileEntry('c.txt', 'c')]);
		const tree = await lib.readDroppedTree(itemsOf([inside, ctrl, fileEntry('ok.txt', 'ok')]));
		expect(shape(tree.nodes)).toEqual([{ kind: 'file', name: 'ok.txt', size: 2 }]);
		expect(tree.skipped).toBe(2);
		expect(inside.readerCalls, 'the contents of a skipped folder are not read').toBe(0);
		expect(ctrl.readerCalls).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// flattenTree・totalBytes(Rust に渡す形・契約7)
// ---------------------------------------------------------------------------

describe('flattenTree・totalBytes: Rust に渡す形と合計', () => {
	const nodes: Node[] = [
		fileNode('a.txt', 5),
		dirNode('docs', [fileNode('c.md', 5), dirNode('deep', [fileNode('d.txt', 6)]), dirNode('empty', [])]),
		fileNode('b.png', 3)
	];

	it('前順(親のフォルダが中身より先)・relPath は "/" でつなぐ・フォルダは kind dir(大きさなし)', () => {
		expect(lib.flattenTree(nodes)).toEqual([
			{ relPath: 'a.txt', kind: 'file', size: 5 },
			{ relPath: 'docs', kind: 'dir' },
			{ relPath: 'docs/c.md', kind: 'file', size: 5 },
			{ relPath: 'docs/deep', kind: 'dir' },
			{ relPath: 'docs/deep/d.txt', kind: 'file', size: 6 },
			{ relPath: 'docs/empty', kind: 'dir' },
			{ relPath: 'b.png', kind: 'file', size: 3 }
		]);
	});

	it('空の木 → []・0', () => {
		expect(lib.flattenTree([])).toEqual([]);
		expect(lib.totalBytes([])).toBe(0);
	});

	it('totalBytes は入れ子のファイルも足す(フォルダは 0)', () => {
		expect(lib.totalBytes(nodes)).toBe(19);
	});
});

describe('AC-121-6 上限: 合計 1GB 超えは送らない(ちょうど 1024^3 は送る)', () => {
	it('ちょうど 1024^3 は上限の内・1 バイト超えると外', () => {
		const exactly = [fileNode('half-1.bin', 0), fileNode('half-2.bin', 0)];
		(exactly[0] as { size: number }).size = 1024 ** 3 / 2;
		(exactly[1] as { size: number }).size = 1024 ** 3 / 2;
		expect(lib.totalBytes(exactly)).toBe(lib.OVER_LIMIT);
		expect(lib.totalBytes(exactly) > lib.OVER_LIMIT).toBe(false);
		const over = [...exactly, fileNode('one-more.bin', 1)];
		expect(lib.totalBytes(over) > lib.OVER_LIMIT).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// AC-121-7: 進みの行と終わりの知らせ(契約6)・AC-121-8 の失敗の文(契約8)
// ---------------------------------------------------------------------------

describe('AC-121-7 formatProgress・formatDone: 進みの行と終わりの知らせの文', () => {
	it('契約6 の例: Uploading 3 of 12 · 24.1 MB of 80.0 MB', () => {
		expect(lib.formatProgress(3, 12, 25_270_682, 80 * 1024 * 1024)).toBe('Uploading 3 of 12 · 24.1 MB of 80.0 MB');
	});

	it('MB は 2^20 バイト・小数 1 桁(0 バイト・1 GB ちょうど)', () => {
		expect(lib.formatProgress(1, 1, 0, 0)).toBe('Uploading 1 of 1 · 0.0 MB of 0.0 MB');
		expect(lib.formatProgress(1, 2, 1024 * 1024, 2.5 * 1024 * 1024)).toBe('Uploading 1 of 2 · 1.0 MB of 2.5 MB');
		expect(lib.formatProgress(12, 12, 1024 ** 3, 1024 ** 3)).toBe('Uploading 12 of 12 · 1024.0 MB of 1024.0 MB');
	});

	it('契約6 の例: Uploaded 12 items to <フォルダ名>、飛ばしたものがあれば · 2 skipped', () => {
		expect(lib.formatDone(12, 'assets', 0)).toBe('Uploaded 12 items to assets');
		expect(lib.formatDone(12, 'assets', 2)).toBe('Uploaded 12 items to assets · 2 skipped');
	});

	it('1 つなら item(単数)・飛ばしたものが 1 つでも数を出す', () => {
		expect(lib.formatDone(1, 'proj', 0)).toBe('Uploaded 1 item to proj');
		expect(lib.formatDone(1, 'proj', 1)).toBe('Uploaded 1 item to proj · 1 skipped');
	});
});

describe('formatFailure: Could not upload to <host>: <理由>(契約8)', () => {
	it('ホストと理由をそのまま並べる', () => {
		expect(lib.formatFailure('devbox', 'Permission denied')).toBe('Could not upload to devbox: Permission denied');
		expect(lib.formatFailure('build.example.com', 'No space left on the remote disk')).toBe('Could not upload to build.example.com: No space left on the remote disk');
	});
});
