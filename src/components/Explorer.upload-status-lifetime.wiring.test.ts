/**
 * 要件121 の受け入れテスト — 送りの表示の状態(進みの行・知らせ・Stop の口)を Explorer の寿命の外(モジュール=窓に 1 つ)に置く
 * (code-review 3 回目の nit 4 を直すもの・test-writer 2026-12-21・component プロジェクト・JSDOM。既存のテストは変えない)。
 *
 * 今は送りを続けたまま EXPLORER を閉じて開き直すと(Explorer が破棄されて作り直される)、進みの行・Stop・知らせが新しい Explorer に
 * 出ない(状態が部品の中の `uploadStatus`・`stopRequested`・`noticeTimer` にあり、破棄で `destroyed` になると `show` を捨てる)。
 *
 * ## 実装への約束(implementer はこれに従う)
 * - 送りの表示の状態(今の進みの行か知らせ・知らせを消す時計・Stop が押されたか)は、`windowUploadQueue` と同じくモジュールに窓で 1 つ置く。
 *   Explorer.svelte はそれを読んで ExplorerUploadBar を描き、Stop はその状態に「押された」を立てる(`ui.stopped()` はそれを見る)
 * - Explorer を破棄して作り直したとき、続いている送りの進みの行(同じ文・Stop 付き)が新しい Explorer に出て、そこでの Stop は
 *   `explorer_upload_abort` を呼んで止める(今のファイルの file_end も残りも送らない。既存の Stop と同じ)
 * - 送りが続く間の進みも、新しい Explorer の行で進む。Explorer の無い間に送りが終わった・失敗したときの知らせ(UPLOAD_NOTICE_MS の間)は、
 *   その間に作られた Explorer に出る
 * - 次の送りが始まる(待ち行列でその番になる)と、前の送りの知らせは消える(同じ名前のダイアログで答えを待つ間に、前の知らせを出したままにしない)。
 *   表示の状態が窓に 1 つになっても、前の送りの知らせが次の送りの表示に混ざらない
 * - 同じ名前のダイアログ(答えを待つ間)は今のまま部品の中でよい(破棄で Stop と同じ= Explorer.upload-lifetime.wiring.test.ts の 3 つ目)
 *
 * ## 判断の記録(test-writer 2026-12-21)
 * - 「次の送りが始まると前の知らせは消える」は指示の F4 に無いが、知らせを窓に 1 つ置くと、前の送りの知らせ(4 秒)が次の送りの
 *   ダイアログの間も残り、Explorer.upload.wiring.test.ts の「Stop → 終わりの知らせは出ない」(同じファイルの前のテストの知らせが
 *   モジュールに残る)と食い違うおそれがある。推奨の案として、送りの番が来たときに前の知らせを消すことを固定した(進みを出せば
 *   上書きされるので、見た目が変わるのはダイアログ・上限・空の送りのときだけ)
 * - 表示の状態を持つモジュールの名前・形は固定しない(DOM の行と invoke の呼び出しだけを見る)
 *
 * ## 赤の源
 * 破棄で `destroyed` が真になり、`showUploadStatus` は何もしない。新しい Explorer の `uploadStatus` は null から始まり、進みの行も
 * 知らせも出ない(Stop も無い)。前の送りの知らせは次の送りのダイアログの間も残る。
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
import * as lib from '$lib/explorer-drop';
import Explorer from './Explorer.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { fileEntry, itemsOf, type FakeEntry } from '$lib/__fixtures__/explorer-drop-entries';
import { osDrop } from '$lib/__fixtures__/trusted-drag';

const invokeMock = vi.mocked(invoke);

const ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const SUB = `${ROOT}/sub`;
const README = `${ROOT}/README.md`;
const ENTRIES: Entry[] = [
	{ uri: SUB, name: 'sub', kind: 'dir' },
	{ uri: README, name: 'README.md', kind: 'file' }
];
const MiB = 1024 * 1024;

type Call = { cmd: string; args: unknown };
let log: Call[] = [];
let conflictsAnswer: (args: Record<string, unknown>) => Promise<unknown[]> = async () => [];
let chunkAnswer: (n: number) => Promise<unknown> = async () => null;
let nextId = 41;
let current: string | null = null;
let chunkCount = 0;
let bytesOf: Record<string, number> = {};

function installInvoke() {
	invokeMock.mockImplementation((async (cmd: string, args?: unknown) => {
		log.push({ cmd, args });
		const a = (args ?? {}) as Record<string, unknown>;
		switch (cmd) {
			case 'list_dir':
				return [];
			case 'get_build_info':
				return { version: '0.0.0', buildNumber: '1', buildTime: '', buildName: '', channel: 'preview', flags: {} };
			case 'explorer_upload_conflicts':
				return conflictsAnswer(a);
			case 'explorer_upload_begin':
				return nextId++;
			case 'explorer_upload_make_dir':
				return String(a.relPath);
			case 'explorer_upload_file_start':
				current = String(a.relPath);
				bytesOf[current] = 0;
				return null;
			case 'explorer_upload_chunk': {
				if (current !== null) bytesOf[current] += (args as Uint8Array).length;
				return chunkAnswer(++chunkCount);
			}
			case 'explorer_upload_file_end': {
				const p = current ?? '';
				current = null;
				return p;
			}
			default:
				return null;
		}
	}) as never);
}

const callsOf = (cmd: string) => log.filter((c) => c.cmd === cmd);

function deferred<T = unknown>() {
	let resolve!: (v: T) => void;
	let reject!: (e: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function mountExplorer() {
	installInvoke();
	windowState.applyRoot(ROOT, ENTRIES, false);
	return render(Explorer, { props: { root: ROOT, entries: ENTRIES, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
}

const nameOf = (uri: string) => screen.getByTitle(uri).querySelector('.name') ?? screen.getByTitle(uri);
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));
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

function drop(target: Element, entries: FakeEntry[]) {
	osDrop(target, itemsOf(entries));
}

function bigContent(n: number) {
	const b = new Uint8Array(n);
	for (let i = 0; i < n; i++) b[i] = i % 251;
	return b;
}

/** 送りを始め、最初のチャンクが返る前に Explorer を破棄して作り直す。最初のチャンクの返りを握る。 */
async function sendThenRemount(entries: FakeEntry[]) {
	const first = mountExplorer();
	const gate = deferred();
	chunkAnswer = (n) => (n === 1 ? gate.promise : Promise.resolve(null));
	drop(nameOf(SUB), entries);
	await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
	await vi.waitFor(() => expect(bar(), 'the first Explorer shows the progress').not.toBeNull());
	const before = barText();
	first.unmount();
	expect(bar(), 'no Explorer, no line').toBeNull();
	mountExplorer();
	await vi.waitFor(() => expect(screen.getByTitle(SUB)).toBeTruthy());
	return { gate, before };
}

beforeEach(() => {
	log = [];
	conflictsAnswer = async () => [];
	chunkAnswer = async () => null;
	nextId = 41;
	current = null;
	chunkCount = 0;
	bytesOf = {};
	(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
	vi.spyOn(window, 'confirm').mockImplementation(() => false);
	vi.spyOn(window, 'alert').mockImplementation(() => {});
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe('F4 送りの進みの行・知らせ・Stop は、Explorer を作り直しても新しい Explorer に出る(状態は窓に 1 つ)', () => {
	const BIG = 2 * MiB + 5;
	const TOTAL = BIG + 2;

	it('送っている途中で作り直す → 新しい Explorer に同じ進みの行と Stop が出る。その Stop は abort を呼んで止める', async () => {
		const { gate, before } = await sendThenRemount([fileEntry('big.bin', bigContent(BIG)), fileEntry('z.txt', 'zz')]);
		expect(before).toBe(lib.formatProgress(1, 2, 0, TOTAL));

		await vi.waitFor(() => expect(barText(), 'the new Explorer shows the send still running').toBe(before));
		const stop = within(bar()!).getByRole('button', { name: 'Stop' });
		await fireEvent.click(stop);
		gate.resolve(null);

		await vi.waitFor(() => expect(callsOf('explorer_upload_abort')).toHaveLength(1));
		await settle(100);
		expect(callsOf('explorer_upload_abort')[0].args, 'Stop on the new Explorer stops this send').toEqual({ uploadId: 41 });
		expect(callsOf('explorer_upload_chunk'), 'no chunk after Stop').toHaveLength(1);
		expect(callsOf('explorer_upload_file_end'), 'the current file is not finished').toHaveLength(0);
		expect(callsOf('explorer_upload_finish')).toHaveLength(0);
		expect(callsOf('explorer_upload_file_start').map((c) => (c.args as { relPath: string }).relPath), 'the rest is not sent').toEqual(['big.bin']);
		expect(barText(), 'the line goes away after Stop').not.toMatch(/Uploading|Uploaded/);
	});

	it('作り直したあとも進みは新しい Explorer の行で進み、終わりの知らせもそこに出る', async () => {
		const gate2 = deferred();
		const { gate } = await sendThenRemount([fileEntry('big.bin', bigContent(BIG)), fileEntry('z.txt', 'zz')]);
		await vi.waitFor(() => expect(bar()).not.toBeNull());
		chunkAnswer = (n) => (n === 2 ? gate2.promise : Promise.resolve(null));
		gate.resolve(null);

		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(2));
		const firstChunk = (callsOf('explorer_upload_chunk')[0].args as Uint8Array).length;
		await vi.waitFor(() => expect(barText(), 'the progress moves on the new Explorer').toBe(lib.formatProgress(1, 2, firstChunk, TOTAL)));
		expect(within(bar()!).getByRole('button', { name: 'Stop' })).toBeTruthy();

		gate2.resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 2 items to sub'));
		expect(callsOf('explorer_upload_abort')).toHaveLength(0);
		expect(bytesOf).toEqual({ 'big.bin': BIG, 'z.txt': 2 });
	});

	it('Explorer の無い間に送りが終わったら、その知らせは(UPLOAD_NOTICE_MS の間に)作られた Explorer に出る', async () => {
		const first = mountExplorer();
		const gate = deferred();
		chunkAnswer = (n) => (n === 1 ? gate.promise : Promise.resolve(null));
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
		first.unmount();
		gate.resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		await settle();

		mountExplorer();
		await vi.waitFor(() => expect(barText(), 'the notice of the send that ended meanwhile').toBe('Uploaded 1 item to sub'));
		expect(within(bar()!).queryByRole('button', { name: 'Stop' }), 'a notice has no Stop').toBeNull();
	});

	it('Explorer の無い間に送りが失敗したら、Could not upload to <host>: <理由> が作られた Explorer に出る', async () => {
		const first = mountExplorer();
		const gate = deferred();
		chunkAnswer = (n) => (n === 1 ? gate.promise : Promise.resolve(null));
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha'), fileEntry('b.txt', 'beta')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
		first.unmount();
		gate.reject('Permission denied');
		await vi.waitFor(() => expect(callsOf('explorer_upload_abort')).toHaveLength(1));
		await settle();

		mountExplorer();
		await vi.waitFor(() => expect(barText()).toBe('Could not upload to devbox: Permission denied'));
		expect(callsOf('explorer_upload_finish')).toHaveLength(0);
	});

	it('次の送りの番が来たら、前の送りの知らせは消える(同じ名前のダイアログで待つ間に前の知らせを出したままにしない)', async () => {
		mountExplorer();
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(barText()).toBe('Uploaded 1 item to sub'));

		conflictsAnswer = async () => [{ relPath: 'b.txt', existing: 'file' }];
		drop(nameOf(SUB), [fileEntry('b.txt', 'beta')]);
		await vi.waitFor(() => expect(dialogs()).toHaveLength(1));
		expect(barText(), 'the earlier notice is gone while the next send asks').toBe('');
		await fireEvent.click(within(dialogs()[0]).getByRole('button', { name: 'Stop' }));
		await settle(100);
		expect(barText()).not.toMatch(/Uploaded/);
	});
});
