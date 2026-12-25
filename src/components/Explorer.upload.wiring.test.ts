/**
 * 要件121 の受け入れテスト — 落としたあとの流れ(後段 uploadDroppedToRemote)を、部品 `Explorer.svelte` に本物と同じ drop を
 * 流して確かめる(docs/requirements/req-121.md 契約3〜9・AC-121-3・4・6・7 の JS の側。component プロジェクト・JSDOM)。
 * Tauri の invoke はモックし、呼ばれる順と引数を見る。Rust の書き込みそのものは src-tauri/tests/ の acceptance_req121*。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回1。implementer はこれに従う)
 * 後段 `uploadDroppedToRemote(root, destDirUri, tree)`(drop と、ゲート用の口の両方がこれを呼ぶ)が、この順で行う:
 * 1. 合計(`totalBytes(tree.nodes)`)が `OVER_LIMIT` を超えたら、何も呼ばずに `OVER_LIMIT_MESSAGE` を進みの行に出して終わる
 * 2. `invoke('explorer_upload_conflicts', { root, destDir, items: flattenTree(tree.nodes) })`(destDir は行き先のフォルダの URI)
 * 3. 同じ名前があれば(返りの配列が空でなければ)、ページの中のダイアログ(`role="dialog"`。ボタン `Replace`・`Keep Both`・`Stop`)を
 *    **1 回だけ**出す(OS のダイアログ= @tauri-apps/plugin-dialog・window.confirm は使わない)。`Stop` → 何も送らずに終わる
 * 4. `invoke('explorer_upload_begin', { root, destDir, resolution: 'replace' | 'keepBoth', totalBytes })` → uploadId
 * 5. flattenTree の順に: フォルダ= `invoke('explorer_upload_make_dir', { uploadId, relPath })`(返り= 実際の relPath)、
 *    ファイル= `invoke('explorer_upload_file_start', { uploadId, relPath })` → 中身を `file.slice()` で 1 MiB 前後ずつ切って
 *    `invoke('explorer_upload_chunk', <Uint8Array の生の本文>, { headers: { <名前は Rust と合わせる>: String(uploadId) } })` を
 *    1 つずつ(前のが返ってから次)→ `invoke('explorer_upload_file_end', { uploadId })`(返り= 最終の relPath)
 * 6. `invoke('explorer_upload_finish', { uploadId })` → 行き先のフォルダを `list_dir` で読み直して一覧に当て、行き先が閉じた
 *    フォルダなら開き、送った最上位の最初のもの(最終の名前)の行を選び(`windowState.selectTreeItem`)、その行を
 *    `scrollIntoView` で見えるところへ出す。進みの行に `formatDone(flattenTree の数, 行き先のフォルダ名, tree.skipped)` を
 *    `UPLOAD_NOTICE_MS` の間出して消す
 * - 進みの行= `aside.explorer` の中の `[data-testid="explorer-upload-bar"]`(例: ExplorerUploadBar.svelte)。送っている間は
 *   `formatProgress(今のものの番号(1 から), flattenTree の数, 返ってきたチャンクのバイトの合計, 合計)` と、ボタン `Stop`
 * - 進みの行の `Stop` → `invoke('explorer_upload_abort', { uploadId })`。今のファイルを書き終えずに止め(file_end を呼ばない)、
 *   残りを送らない。終わりの知らせは出さない
 * - 失敗(どの invoke が断っても)→ その時点で止め、進みの行に `formatFailure(<root のホスト>, <理由の文>)`。begin の後なら
 *   `explorer_upload_abort` を呼ぶ。終わりの知らせは出さない
 * - 送っている間に同じ窓で落とされたものは待ち行列に入れ、今の送りが終わってから(finish のあとに)conflicts から始める(1 つずつ)
 * - 送っている間も一覧の操作はできる(ダイアログは同じ名前のときだけ)
 *
 * ## 判断の記録(test-writer 2026-12-20・推奨で進めた)
 * - invoke の引数の名前(root・destDir・items・resolution・totalBytes・uploadId・relPath)は共通ファイルの設計の Tauri コマンドの
 *   名前のまま camelCase。resolution の値は 'replace' / 'keepBoth'(serde の rename_all = "camelCase")。destDir は URI
 * - チャンクの uploadId は、生の本文なので見出し(headers)で渡す(要件120 の vellis-drop-route と同じ渡し方)。見出しの名前は
 *   問わず、値が String(uploadId) のものがあることを見る
 * - 「1 MiB 前後」は、1 回のチャンクが 2 MiB 以下で、2.5 MiB のファイルが 2 回以上に分かれることで見る
 * - 失敗・上限の知らせも進みの行に出す(要件120 のターミナルの 1 行と同じ置き方)。<host> は root の host(user・port を除く)
 *
 * ## 赤の源
 * Explorer が OS からの drop を受けない・`$lib/explorer-drop` が無い ので、どのケースも赤(未実装)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(async () => true), confirm: vi.fn(async () => true), message: vi.fn(async () => undefined), open: vi.fn(async () => null) }));

import { invoke } from '$lib/ipc';
import * as osDialog from '@tauri-apps/plugin-dialog';
import Explorer from './Explorer.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import * as dropApi from '$lib/explorer-drop';
import { dirEntry, fileEntry, itemsOf, linkEntry, type FakeEntry } from '$lib/__fixtures__/explorer-drop-entries';
import { osDrop } from '$lib/__fixtures__/trusted-drag';

const lib = dropApi as unknown as {
	OVER_LIMIT: number;
	OVER_LIMIT_MESSAGE: string;
	UPLOAD_NOTICE_MS: number;
	formatProgress(current: number, total: number, doneBytes: number, totalBytes: number): string;
	formatDone(count: number, folderName: string, skipped: number): string;
	formatFailure(host: string, reason: string): string;
};

const invokeMock = vi.mocked(invoke);

const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const SUB = `${ROOT}/sub`;
const OPEN = `${ROOT}/open`;
const README = `${ROOT}/README.md`;
const INNER = `${OPEN}/inner.md`;
const ENTRIES: Entry[] = [
	{ uri: OPEN, name: 'open', kind: 'dir' },
	{ uri: SUB, name: 'sub', kind: 'dir' },
	{ uri: README, name: 'README.md', kind: 'file' }
];

// ---------------------------------------------------------------------------
// invoke のモック(呼ばれた順を 1 本の記録に残す)
// ---------------------------------------------------------------------------

type Call = { cmd: string; args: unknown; options: unknown };
let log: Call[] = [];
let listing: Record<string, Entry[]> = {};
let conflictsAnswer: (args: Record<string, unknown>) => Promise<unknown[]> = async () => [];
let beginAnswer: (args: Record<string, unknown>) => Promise<unknown> = async () => 41;
let chunkAnswer: (body: Uint8Array, n: number) => Promise<unknown> = async () => null;
let makeDirAnswer: (relPath: string) => Promise<unknown> = async (p) => p;
let fileEndAnswer: (relPath: string) => Promise<unknown> = async (p) => p;
let nextIds: number[] = [];
let current: string | null = null;
let chunkCount = 0;
let bytesOf: Record<string, Uint8Array[]> = {};
/** 送ったファイルごとの中身(チャンクをつないだもの)。 */
function sentBytes(): Record<string, number[]> {
	return Object.fromEntries(Object.entries(bytesOf).map(([k, parts]) => [k, Array.from(joined(parts))]));
}
function joined(parts: Uint8Array[]): Uint8Array {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

function installInvoke() {
	invokeMock.mockImplementation((async (cmd: string, args?: unknown, options?: unknown) => {
		log.push({ cmd, args, options });
		const a = (args ?? {}) as Record<string, unknown>;
		switch (cmd) {
			case 'list_dir':
				return listing[String(a.uri)] ?? [];
			case 'get_build_info':
				return { version: '0.0.0', buildNumber: '1', buildTime: '', buildName: '', channel: 'preview', flags: {} };
			case 'explorer_upload_conflicts':
				return conflictsAnswer(a);
			case 'explorer_upload_begin': {
				const id = await beginAnswer(a);
				return nextIds.length ? nextIds.shift() : id;
			}
			case 'explorer_upload_make_dir':
				return makeDirAnswer(String(a.relPath));
			case 'explorer_upload_file_start':
				current = String(a.relPath);
				bytesOf[current] = [];
				return null;
			case 'explorer_upload_chunk': {
				const body = args as Uint8Array;
				if (current !== null) bytesOf[current].push(new Uint8Array(body));
				return chunkAnswer(body, ++chunkCount);
			}
			case 'explorer_upload_file_end': {
				const p = current ?? '';
				current = null;
				return fileEndAnswer(p);
			}
			default:
				return null;
		}
	}) as never);
}

const UPLOAD = 'explorer_upload_';
const uploadLog = () => log.filter((c) => c.cmd.startsWith(UPLOAD));
const callsOf = (cmd: string) => log.filter((c) => c.cmd === cmd);
const indexOf = (pred: (c: Call) => boolean, from = 0) => log.findIndex((c, i) => i >= from && pred(c));

/** 送りのコマンドの並び(続くチャンクは 1 つにまとめる)。 */
function sequence(): string[] {
	const out: string[] = [];
	for (const c of uploadLog()) {
		const name = c.cmd.slice(UPLOAD.length);
		const rel = (c.args as Record<string, unknown> | undefined)?.relPath;
		const step = name === 'chunk' ? 'chunk+' : typeof rel === 'string' ? `${name} ${rel}` : name;
		if (step === 'chunk+' && out.at(-1) === 'chunk+') continue;
		out.push(step);
	}
	return out;
}

function deferred<T = unknown>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// 画面
// ---------------------------------------------------------------------------

let scrolled: Element[] = [];

async function mountExplorer() {
	installInvoke();
	windowState.applyRoot(ROOT, ENTRIES, false);
	windowState.setExpandedDirs([OPEN]);
	listing[OPEN] = [{ uri: INNER, name: 'inner.md', kind: 'file' }];
	windowState.setChildEntries(OPEN, listing[OPEN]);
	render(Explorer, { props: { root: ROOT, entries: ENTRIES, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
	await vi.waitFor(() => expect(screen.getByTitle(INNER)).toBeTruthy());
}

const nameOf = (uri: string) => screen.getByTitle(uri).querySelector('.name') ?? screen.getByTitle(uri);
const list = () => document.querySelector('nav.explorer-list') as HTMLElement;
const bar = () => document.querySelector('aside.explorer [data-testid="explorer-upload-bar"]') as HTMLElement | null;
/** 進みの行の文(ボタンの文字を除く・空白をまとめる)。行が無ければ ''。 */
function barText(): string {
	const el = bar();
	if (!el) return '';
	const copy = el.cloneNode(true) as HTMLElement;
	copy.querySelectorAll('button').forEach((b) => b.remove());
	return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}
const dialogs = () => screen.queryAllByRole('dialog');
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));

function drop(target: Element, entries: Array<FakeEntry | null | 'throws' | { string: string }>) {
	osDrop(target, itemsOf(entries));
}

const text = (s: string) => Array.from(new TextEncoder().encode(s));

beforeEach(() => {
	log = [];
	listing = {};
	conflictsAnswer = async () => [];
	beginAnswer = async () => 41;
	chunkAnswer = async () => null;
	makeDirAnswer = async (p) => p;
	fileEndAnswer = async (p) => p;
	nextIds = [];
	current = null;
	chunkCount = 0;
	bytesOf = {};
	scrolled = [];
	(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function (this: Element) {
		scrolled.push(this);
	};
	const proto = Element.prototype as unknown as Record<string, unknown>;
	if (typeof proto.setPointerCapture !== 'function') proto.setPointerCapture = () => {};
	vi.spyOn(window, 'confirm').mockImplementation(() => false);
	vi.spyOn(window, 'alert').mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	contextMenu.close();
	cleanup();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-121-3(JS の側)・契約9: ファイル 2 つと入れ子のフォルダを送り、一覧を読み直して最初の行を選ぶ
// ---------------------------------------------------------------------------

describe('AC-121-3・契約9 ファイル 2 つと入れ子のフォルダを、形のまま・中身のまま送り、一覧を読み直す', () => {
	it('conflicts → begin → 前順に make_dir / file_start・chunk・file_end → finish → list_dir(行き先)→ 開いて最初の行を選ぶ', async () => {
		await mountExplorer();
		listing[SUB] = [
			{ uri: `${SUB}/a.txt`, name: 'a.txt', kind: 'file' },
			{ uri: `${SUB}/b.png`, name: 'b.png', kind: 'file' },
			{ uri: `${SUB}/docs`, name: 'docs', kind: 'dir' }
		];
		drop(nameOf(SUB), [
			fileEntry('a.txt', 'alpha', { wholeReadForbidden: true }),
			fileEntry('b.png', new Uint8Array([1, 2, 3]), { wholeReadForbidden: true }),
			dirEntry('docs', [fileEntry('c.md', 'gamma'), dirEntry('deep', [fileEntry('d.txt', 'delta!')]), dirEntry('empty', [])])
		]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));

		expect(callsOf('explorer_upload_conflicts')[0].args).toEqual({
			root: ROOT,
			destDir: SUB,
			items: [
				{ relPath: 'a.txt', kind: 'file', size: 5 },
				{ relPath: 'b.png', kind: 'file', size: 3 },
				{ relPath: 'docs', kind: 'dir' },
				{ relPath: 'docs/c.md', kind: 'file', size: 5 },
				{ relPath: 'docs/deep', kind: 'dir' },
				{ relPath: 'docs/deep/d.txt', kind: 'file', size: 6 },
				{ relPath: 'docs/empty', kind: 'dir' }
			]
		});
		const begin = callsOf('explorer_upload_begin')[0].args as Record<string, unknown>;
		expect(begin).toMatchObject({ root: ROOT, destDir: SUB, totalBytes: 19 });
		expect(['replace', 'keepBoth']).toContain(begin.resolution);
		expect(sequence()).toEqual([
			'conflicts',
			'begin',
			'file_start a.txt',
			'chunk+',
			'file_end',
			'file_start b.png',
			'chunk+',
			'file_end',
			'make_dir docs',
			'file_start docs/c.md',
			'chunk+',
			'file_end',
			'make_dir docs/deep',
			'file_start docs/deep/d.txt',
			'chunk+',
			'file_end',
			'make_dir docs/empty',
			'finish'
		]);
		// 中身は同じ(切って送っても、つなぐと元のまま)
		expect(sentBytes()).toEqual({ 'a.txt': text('alpha'), 'b.png': [1, 2, 3], 'docs/c.md': text('gamma'), 'docs/deep/d.txt': text('delta!') });
		// begin のあとのコマンドは、begin が返した uploadId で呼ぶ
		for (const c of uploadLog().filter((c) => !/conflicts|begin|chunk/.test(c.cmd))) expect((c.args as Record<string, unknown>).uploadId, c.cmd).toBe(41);
		for (const c of callsOf('explorer_upload_chunk')) {
			expect(c.args, 'a chunk is a raw body').toBeInstanceOf(Uint8Array);
			expect(Object.values((c.options as { headers?: Record<string, string> } | undefined)?.headers ?? {}), 'the uploadId goes in a header').toContain('41');
		}
		// 契約9: 送り終えたら、行き先のフォルダをすぐ読み直す・開く・最初の行を選んで見えるところへ出す
		const finishAt = indexOf((c) => c.cmd === 'explorer_upload_finish');
		await vi.waitFor(() => expect(indexOf((c) => c.cmd === 'list_dir' && (c.args as { uri?: string }).uri === SUB, finishAt + 1)).toBeGreaterThan(finishAt));
		await vi.waitFor(() => expect(windowState.isExpanded(SUB)).toBe(true));
		await vi.waitFor(() => expect(windowState.selectedUri).toBe(`${SUB}/a.txt`));
		await vi.waitFor(() => expect(scrolled.some((el) => (el as HTMLElement).title === `${SUB}/a.txt`), 'the first row is scrolled into view').toBe(true));
		// 契約6: 終わりの知らせ(7 個= ファイル 4 つとフォルダ 3 つ)
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 7 items to sub'));
		expect(dialogs(), 'no dialog without a conflict').toEqual([]);
	});

	it('空き場所に落とすと root へ送り、root の一覧を読み直す(知らせのフォルダ名は root の名前)', async () => {
		await mountExplorer();
		listing[ROOT] = [...ENTRIES, { uri: `${ROOT}/new.txt`, name: 'new.txt', kind: 'file' }];
		drop(list(), [fileEntry('new.txt', 'n')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		expect(callsOf('explorer_upload_begin')[0].args).toMatchObject({ root: ROOT, destDir: ROOT, totalBytes: 1 });
		const finishAt = indexOf((c) => c.cmd === 'explorer_upload_finish');
		await vi.waitFor(() => expect(indexOf((c) => c.cmd === 'list_dir' && (c.args as { uri?: string }).uri === ROOT, finishAt + 1)).toBeGreaterThan(finishAt));
		await vi.waitFor(() => expect(windowState.entries.map((e) => e.uri)).toContain(`${ROOT}/new.txt`));
		await vi.waitFor(() => expect(windowState.selectedUri).toBe(`${ROOT}/new.txt`));
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 1 item to proj'));
	});
});

// ---------------------------------------------------------------------------
// AC-121-4(JS の側): 同じ名前 → ダイアログはまとめて 1 回・Replace / Keep Both / Stop
// ---------------------------------------------------------------------------

describe('AC-121-4 同じ名前があるときは、送る前にページの中のダイアログで 1 回だけ聞く', () => {
	const TREE = () => [fileEntry('a.txt', 'alpha'), dirEntry('docs', [fileEntry('c.md', 'gamma')])];
	const CONFLICTS = [
		{ relPath: 'a.txt', existing: 'file' },
		{ relPath: 'docs', existing: 'dir' },
		{ relPath: 'docs/c.md', existing: 'file' }
	];

	async function dropWithConflicts() {
		await mountExplorer();
		listing[SUB] = [
			{ uri: `${SUB}/a.txt`, name: 'a.txt', kind: 'file' },
			{ uri: `${SUB}/a 2.txt`, name: 'a 2.txt', kind: 'file' },
			{ uri: `${SUB}/docs`, name: 'docs', kind: 'dir' },
			{ uri: `${SUB}/docs 2`, name: 'docs 2', kind: 'dir' }
		];
		conflictsAnswer = async () => CONFLICTS;
		drop(nameOf(SUB), TREE());
		await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
		expect(callsOf('explorer_upload_begin'), 'nothing is sent before the answer').toHaveLength(0);
		const dialog = dialogs()[0];
		for (const name of ['Replace', 'Keep Both', 'Stop']) expect(within(dialog).getByRole('button', { name })).toBeTruthy();
		return dialog;
	}

	it('ダイアログは OS のものではない(plugin-dialog・window.confirm を使わない)。同じ名前が 3 つでも 1 枚', async () => {
		await dropWithConflicts();
		await settle();
		expect(dialogs()).toHaveLength(1);
		expect(vi.mocked(osDialog.ask)).not.toHaveBeenCalled();
		expect(vi.mocked(osDialog.confirm)).not.toHaveBeenCalled();
		expect(vi.mocked(osDialog.message)).not.toHaveBeenCalled();
		expect(window.confirm).not.toHaveBeenCalled();
	});

	it('Replace → begin(resolution: replace)で送り、ダイアログはもう出ない(まとめて 1 回)', async () => {
		const dialog = await dropWithConflicts();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		expect(callsOf('explorer_upload_begin')[0].args).toMatchObject({ root: ROOT, destDir: SUB, resolution: 'replace', totalBytes: 10 });
		expect(callsOf('explorer_upload_conflicts')).toHaveLength(1);
		expect(dialogs()).toEqual([]);
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 3 items to sub'));
		await vi.waitFor(() => expect(windowState.selectedUri).toBe(`${SUB}/a.txt`));
	});

	it('Keep Both → begin(resolution: keepBoth)。付け直した名前(Rust の返り)の行を選ぶ', async () => {
		fileEndAnswer = async (p) => (p === 'a.txt' ? 'a 2.txt' : p);
		makeDirAnswer = async (p) => (p === 'docs' ? 'docs 2' : p);
		const dialog = await dropWithConflicts();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Keep Both' }));
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		expect(callsOf('explorer_upload_begin')[0].args).toMatchObject({ resolution: 'keepBoth' });
		expect(dialogs()).toEqual([]);
		await vi.waitFor(() => expect(windowState.selectedUri).toBe(`${SUB}/a 2.txt`));
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 3 items to sub'));
	});

	it('Stop → 何も送らない(begin も書き込みも呼ばない)・ダイアログは消える・終わりの知らせは出ない', async () => {
		const dialog = await dropWithConflicts();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Stop' }));
		await settle(100);
		expect(dialogs()).toEqual([]);
		expect(sequence()).toEqual(['conflicts']);
		expect(barText()).not.toMatch(/Uploaded/);
	});

	it('同じ名前が無ければダイアログを出さずに送る', async () => {
		await mountExplorer();
		drop(nameOf(SUB), TREE());
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		expect(dialogs()).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// AC-121-7: チャンクで送り、進みの行が 1 チャンクごとに進む・Stop・続けて送る
// ---------------------------------------------------------------------------

describe('AC-121-7 チャンクで送り、進みの行(何個中何個・バイト)が 1 チャンクごとに進む', () => {
	const MiB = 1024 * 1024;
	const BIG = 2.5 * MiB + 7;
	const bigContent = () => {
		const b = new Uint8Array(BIG);
		for (let i = 0; i < BIG; i++) b[i] = i % 251;
		return b;
	};

	it('2.5 MiB のファイルは 2 回以上に分けて送る(1 回は 2 MiB 以下)。進みの行は返ったチャンクの分だけ進み、次のものへ移る', async () => {
		await mountExplorer();
		const pending: Array<ReturnType<typeof deferred>> = [];
		chunkAnswer = () => {
			const d = deferred();
			pending.push(d);
			return d.promise;
		};
		const content = bigContent();
		drop(nameOf(SUB), [fileEntry('big.bin', content, { wholeReadForbidden: true }), fileEntry('z.txt', 'zz')]);
		const total = BIG + 2;
		let sent = 0;
		let n = 0;
		await vi.waitFor(() => expect(pending).toHaveLength(1));
		expect(callsOf('explorer_upload_chunk')[0].args, 'one chunk is not the whole file').toSatisfy((b: Uint8Array) => b.length > 0 && b.length <= 2 * MiB && b.length < BIG);
		while (current === 'big.bin' && pending.length > n) {
			const body = callsOf('explorer_upload_chunk')[n].args as Uint8Array;
			expect(body.length).toBeLessThanOrEqual(2 * MiB);
			pending[n].resolve(null);
			sent += body.length;
			n++;
			if (sent < BIG) {
				await vi.waitFor(() => expect(pending.length).toBeGreaterThan(n));
				const shown = lib.formatProgress(1, 2, sent, total);
				await vi.waitFor(() => expect(barText(), `after chunk ${n}`).toBe(shown));
				expect(within(bar()!).getByRole('button', { name: 'Stop' })).toBeTruthy();
			} else {
				await vi.waitFor(() => expect(callsOf('explorer_upload_file_start').map((c) => (c.args as { relPath: string }).relPath)).toContain('z.txt'));
			}
		}
		expect(n, 'split into 2 or more chunks').toBeGreaterThanOrEqual(2);
		expect(Buffer.from(joined(bytesOf['big.bin'])).equals(Buffer.from(content)), 'the chunks joined are the file').toBe(true);
		// 2 つ目(z.txt)のチャンクが返る前: 2 of 2・前のファイルの分のバイト
		await vi.waitFor(() => expect(pending.length).toBeGreaterThan(n));
		await vi.waitFor(() => expect(barText()).toBe(lib.formatProgress(2, 2, BIG, total)));
		pending[n].resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 2 items to sub'));
	});

	it('進みの行の Stop: abort を呼び、今のファイルを書き終えず(file_end なし)、残りを送らない。終わりの知らせは出ない', async () => {
		await mountExplorer();
		const pending: Array<ReturnType<typeof deferred>> = [];
		chunkAnswer = () => {
			const d = deferred();
			pending.push(d);
			return d.promise;
		};
		drop(nameOf(SUB), [fileEntry('big.bin', bigContent()), fileEntry('z.txt', 'zz')]);
		await vi.waitFor(() => expect(pending).toHaveLength(1));
		await vi.waitFor(() => expect(bar()).not.toBeNull());
		await fireEvent.click(within(bar()!).getByRole('button', { name: 'Stop' }));
		pending[0].resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_abort')).toHaveLength(1));
		await settle(100);
		for (const d of pending) d.resolve(null);
		await settle(50);
		expect(callsOf('explorer_upload_abort')[0].args).toEqual({ uploadId: 41 });
		expect(callsOf('explorer_upload_chunk'), 'no chunk after Stop').toHaveLength(1);
		expect(callsOf('explorer_upload_file_end')).toHaveLength(0);
		expect(callsOf('explorer_upload_file_start').map((c) => (c.args as { relPath: string }).relPath)).toEqual(['big.bin']);
		expect(barText()).not.toMatch(/Uploaded|Uploading/);
	});

	it('送っている間に落とした次のもの(別の行き先)は、今の送りが終わってから続けて送る(1 つずつ)', async () => {
		await mountExplorer();
		nextIds = [41, 42];
		const gate = deferred();
		let first = true;
		chunkAnswer = () => {
			if (!first) return Promise.resolve(null);
			first = false;
			return gate.promise;
		};
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
		drop(list(), [fileEntry('b.txt', 'beta')]);
		await settle(100);
		expect(callsOf('explorer_upload_conflicts'), 'the second waits').toHaveLength(1);
		expect(callsOf('explorer_upload_begin')).toHaveLength(1);
		gate.resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(2));
		const finish1 = indexOf((c) => c.cmd === 'explorer_upload_finish');
		const conflicts2 = indexOf((c) => c.cmd === 'explorer_upload_conflicts', indexOf((c) => c.cmd === 'explorer_upload_conflicts') + 1);
		const begin2 = indexOf((c) => c.cmd === 'explorer_upload_begin', indexOf((c) => c.cmd === 'explorer_upload_begin') + 1);
		expect(conflicts2).toBeGreaterThan(finish1);
		expect(begin2).toBeGreaterThan(finish1);
		expect(log[conflicts2].args).toMatchObject({ root: ROOT, destDir: ROOT, items: [{ relPath: 'b.txt', kind: 'file', size: 4 }] });
		expect(log[begin2].args).toMatchObject({ root: ROOT, destDir: ROOT, totalBytes: 4 });
		// 開いている送りはいつも 1 つまで
		let open = 0;
		for (const c of uploadLog()) {
			if (c.cmd === 'explorer_upload_begin') open++;
			if (c.cmd === 'explorer_upload_finish' || c.cmd === 'explorer_upload_abort') open--;
			expect(open).toBeLessThanOrEqual(1);
		}
		expect(callsOf('explorer_upload_finish').map((c) => c.args)).toEqual([{ uploadId: 41 }, { uploadId: 42 }]);
		expect(sentBytes()).toEqual({ 'a.txt': text('alpha'), 'b.txt': text('beta') });
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 1 item to proj'));
	});

	it('送っている間も一覧の操作はできる(開いたフォルダの行のクリックで閉じる)', async () => {
		await mountExplorer();
		const gate = deferred();
		chunkAnswer = () => gate.promise;
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
		await fireEvent.click(screen.getByTitle(OPEN));
		expect(windowState.isExpanded(OPEN)).toBe(false);
		gate.resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
	});

	it('終わりの知らせは数秒(UPLOAD_NOTICE_MS)出して消す', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
		await mountExplorer();
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 1 item to sub'));
		vi.advanceTimersByTime(lib.UPLOAD_NOTICE_MS - 500);
		await Promise.resolve();
		expect(barText(), 'still shown shortly before UPLOAD_NOTICE_MS').toBe('Uploaded 1 item to sub');
		vi.advanceTimersByTime(1000);
		await vi.waitFor(() => expect(barText()).toBe(''));
	});
});

// ---------------------------------------------------------------------------
// AC-121-6(JS の側): 上限・飛ばしたものの数
// ---------------------------------------------------------------------------

describe('AC-121-6 合計 1GB 超えは何も送らない・飛ばしたものは知らせに数を出す', () => {
	it('1 つで 1024^3 + 1 バイト → 何も呼ばず(conflicts も呼ばない)、Items over 1 GB in total cannot be sent.', async () => {
		await mountExplorer();
		drop(nameOf(SUB), [fileEntry('huge.bin', '', { fakeSize: 1024 ** 3 + 1 })]);
		await vi.waitFor(() => expect(barText()).toBe(lib.OVER_LIMIT_MESSAGE));
		expect(lib.OVER_LIMIT_MESSAGE).toBe('Items over 1 GB in total cannot be sent.');
		await settle();
		expect(uploadLog()).toEqual([]);
	});

	it('フォルダの中を足して 1GB を超えるときも同じ(何も送らない)', async () => {
		await mountExplorer();
		drop(nameOf(SUB), [dirEntry('media', [fileEntry('a.mov', '', { fakeSize: 1024 ** 3 / 2 }), fileEntry('b.mov', '', { fakeSize: 1024 ** 3 / 2 + 1 })])]);
		await vi.waitFor(() => expect(barText()).toBe('Items over 1 GB in total cannot be sent.'));
		expect(uploadLog()).toEqual([]);
	});

	it('ちょうど 1024^3 は送りに進む(conflicts を呼ぶ)', async () => {
		await mountExplorer();
		conflictsAnswer = async () => [{ relPath: 'a.mov', existing: 'file' }];
		drop(nameOf(SUB), [fileEntry('a.mov', '', { fakeSize: 1024 ** 3 / 2 }), fileEntry('b.mov', '', { fakeSize: 1024 ** 3 / 2 })]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_conflicts')).toHaveLength(1));
		await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
		await fireEvent.click(within(dialogs()[0]).getByRole('button', { name: 'Stop' }));
		await settle();
		expect(sequence()).toEqual(['conflicts']);
	});

	it('シンボリックリンク・危ない名前・読めないものは飛ばして送らず、終わりの知らせに · 3 skipped', async () => {
		await mountExplorer();
		drop(nameOf(SUB), [fileEntry('ok.txt', 'ok'), linkEntry('link'), fileEntry('bad\u0001.txt', 'x'), fileEntry('unreadable.bin', 'x', { unreadable: true })]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		expect((callsOf('explorer_upload_conflicts')[0].args as { items: unknown }).items).toEqual([{ relPath: 'ok.txt', kind: 'file', size: 2 }]);
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 1 item to sub · 3 skipped'));
	});
});

// ---------------------------------------------------------------------------
// AC-121-8 の失敗(契約8): その時点で止め、Could not upload to <host>: <理由>
// ---------------------------------------------------------------------------

describe('契約8 失敗: その時点で止め、Could not upload to <host>: <理由> を出す', () => {
	it('チャンクが断られた(書く権限が無い)→ abort を呼び、残りを送らない。終わりの知らせは出ない', async () => {
		await mountExplorer();
		chunkAnswer = async () => {
			throw 'Permission denied';
		};
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha'), fileEntry('b.txt', 'beta')]);
		await vi.waitFor(() => expect(barText()).toBe('Could not upload to devbox: Permission denied'));
		expect(lib.formatFailure('devbox', 'Permission denied')).toBe('Could not upload to devbox: Permission denied');
		await vi.waitFor(() => expect(callsOf('explorer_upload_abort')).toHaveLength(1));
		expect(callsOf('explorer_upload_abort')[0].args).toEqual({ uploadId: 41 });
		expect(callsOf('explorer_upload_file_start').map((c) => (c.args as { relPath: string }).relPath)).toEqual(['a.txt']);
		expect(callsOf('explorer_upload_file_end')).toHaveLength(0);
		expect(barText()).not.toMatch(/Uploaded/);
	});

	it('同じ名前の確かめでつながらない → begin を呼ばずに Could not upload to devbox: <理由>', async () => {
		await mountExplorer();
		conflictsAnswer = async () => {
			throw 'Connection refused';
		};
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(barText()).toBe('Could not upload to devbox: Connection refused'));
		expect(sequence()).toEqual(['conflicts']);
	});

	it('begin で断られた(認証できない・容量が足りない)→ 書き込みを呼ばずに Could not upload to devbox: <理由>', async () => {
		await mountExplorer();
		beginAnswer = async () => {
			throw 'No space left on the remote disk';
		};
		drop(nameOf(SUB), [dirEntry('docs', [fileEntry('a.txt', 'alpha')])]);
		await vi.waitFor(() => expect(barText()).toBe('Could not upload to devbox: No space left on the remote disk'));
		await settle();
		expect(sequence().filter((s) => /make_dir|file_start|chunk/.test(s))).toEqual([]);
	});

	it('失敗のあとに落とした次のものは、また送れる(待ち行列が止まらない)', async () => {
		await mountExplorer();
		conflictsAnswer = async () => {
			throw 'Connection refused';
		};
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(barText()).toBe('Could not upload to devbox: Connection refused'));
		conflictsAnswer = async () => [];
		drop(nameOf(SUB), [fileEntry('b.txt', 'beta')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 1 item to sub'));
	});
});
