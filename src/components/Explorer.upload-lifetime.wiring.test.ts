/**
 * 要件121 の受け入れテスト — Explorer が破棄されても(サイドのパネルを畳む・EXPLORER を隠す)、送りは止めずに続け、待ち行列も捨てない
 * (code-review 1 回目の指摘 4 を直すもの・test-writer 2026-12-20 仕上げ。component プロジェクト・JSDOM。既存のテストは変えない)。
 *
 * ## 実装への契約(implementer はこれに従う)
 * - Explorer.svelte が破棄されても、今の送りは続け、Rust の `explorer_upload_finish` まで呼ぶ。破棄したことで `explorer_upload_abort` を
 *   呼ばない(窓が閉じる・ページを読み直すときの後始末は Rust の forget の持ち場)。進みの行は部品が無いので出ない
 * - 送っている間に落として待っていたもの(待ち行列)も、破棄のあとに順に送る(捨てない)
 * - 部品が消えたとき、同じ名前のダイアログで答えを待っていた送りは Stop と同じ(今のとおり。何も送らない)。待ち行列の次はそのあと送る
 * - 窓の送りは 1 つずつ(契約6)のまま: 破棄のあと Explorer がまた作られ、そこへ落としたものは、前の部品の送りが終わってから(finish のあとに)
 *   begin を呼ぶ(待ち行列を部品の寿命の外=窓に 1 つ置く)
 *
 * ## 判断の記録(test-writer 2026-12-20 仕上げ)
 * - 「また作られた Explorer へ落としたもの」は指示の F3 に無いが、破棄のあとも送りを続ける以上、新しい部品の待ち行列が別だと窓に
 *   送りが 2 つ開き(Rust の begin が「An upload is already running in this window.」で断る)、契約6 の「続けて送る」が崩れる。
 *   推奨の案として「窓に 1 つの待ち行列」を固定した(順は begin の前後だけを見る)
 * - 既存のテストに「部品が消えたら送りを止める」を固定したものは無い(Explorer.upload.wiring.test.ts・os-drop・gate-drop-hook を確かめた)。
 *   Explorer.gate-drop-hook.wiring.test.ts の「部品が消えたら口も無い」は口の話で、この契約と食い違わない(変えない)
 *
 * ## 赤の源
 * 破棄のとき `destroyed` が真になり、`stopped()` が真を返して abort を呼んで止め、待ち行列の次は `if (destroyed) return` で捨てる。
 * 待ち行列は部品ごと(`createUploadQueue()` を部品の中で作る)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	openUrl: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	revealItemInDir: vi.fn(async () => undefined)
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ ask: vi.fn(async () => true), confirm: vi.fn(async () => true), message: vi.fn(async () => undefined), open: vi.fn(async () => null) }));

import { invoke } from '$lib/ipc';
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

const UPLOAD = 'explorer_upload_';
const uploadLog = () => log.filter((c) => c.cmd.startsWith(UPLOAD));
const callsOf = (cmd: string) => log.filter((c) => c.cmd === cmd);
const nth = (cmd: string, n: number) => {
	let seen = 0;
	return log.findIndex((c) => c.cmd === cmd && seen++ === n);
};

function deferred<T = unknown>() {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

function mountExplorer() {
	installInvoke();
	windowState.applyRoot(ROOT, ENTRIES, false);
	return render(Explorer, { props: { root: ROOT, entries: ENTRIES, selectedUri: undefined, onDuplicateWindow: vi.fn(), onOpenInNewWindow: vi.fn() } });
}

const nameOf = (uri: string) => screen.getByTitle(uri).querySelector('.name') ?? screen.getByTitle(uri);
const list = () => document.querySelector('nav.explorer-list') as HTMLElement;
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));

function drop(target: Element, entries: FakeEntry[]) {
	osDrop(target, itemsOf(entries));
}

function bigContent(n: number) {
	const b = new Uint8Array(n);
	for (let i = 0; i < n; i++) b[i] = i % 251;
	return b;
}

/** 開いている送りは、いつも 1 つまで(begin から finish / abort まで)。 */
function expectOneOpenAtATime() {
	let open = 0;
	for (const c of uploadLog()) {
		if (c.cmd === 'explorer_upload_begin') open++;
		if (c.cmd === 'explorer_upload_finish' || c.cmd === 'explorer_upload_abort') open--;
		expect(open, 'one open upload per window at a time').toBeLessThanOrEqual(1);
	}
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

describe('F3 Explorer が破棄されても、送りは止めずに続け、待ち行列も捨てない', () => {
	it('送っている途中で破棄 → 残りのチャンク・次のファイルを送り、file_end と finish まで呼ぶ。abort は呼ばない', async () => {
		const view = mountExplorer();
		const gate = deferred();
		chunkAnswer = (n) => (n === 1 ? gate.promise : Promise.resolve(null));
		const BIG = 2 * MiB + 5;
		drop(nameOf(SUB), [fileEntry('big.bin', bigContent(BIG)), fileEntry('z.txt', 'zz')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));

		view.unmount();
		gate.resolve(null);

		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		await settle();
		expect(callsOf('explorer_upload_abort'), 'destroying the Explorer does not stop the send').toHaveLength(0);
		expect(callsOf('explorer_upload_finish')[0].args).toEqual({ uploadId: 41 });
		expect(callsOf('explorer_upload_file_end')).toHaveLength(2);
		expect(bytesOf, 'every byte of both files is sent').toEqual({ 'big.bin': BIG, 'z.txt': 2 });
	});

	it('待ち行列の次のもの(破棄の前に落とした)も、破棄のあとに今の送りの finish のあとで送る', async () => {
		const view = mountExplorer();
		const gate = deferred();
		chunkAnswer = (n) => (n === 1 ? gate.promise : Promise.resolve(null));
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
		drop(list(), [fileEntry('b.txt', 'beta')]);
		await settle(100);
		expect(callsOf('explorer_upload_begin'), 'the second waits').toHaveLength(1);

		view.unmount();
		gate.resolve(null);

		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(2));
		await settle();
		expect(callsOf('explorer_upload_abort')).toHaveLength(0);
		expect(nth('explorer_upload_begin', 1)).toBeGreaterThan(nth('explorer_upload_finish', 0));
		expect(callsOf('explorer_upload_conflicts')[1].args).toMatchObject({ root: ROOT, destDir: ROOT, items: [{ relPath: 'b.txt', kind: 'file', size: 4 }] });
		expect(callsOf('explorer_upload_finish').map((c) => c.args)).toEqual([{ uploadId: 41 }, { uploadId: 42 }]);
		expect(bytesOf).toEqual({ 'a.txt': 5, 'b.txt': 4 });
		expectOneOpenAtATime();
	});

	it('同じ名前のダイアログで待っている送りは、破棄で Stop と同じ(何も送らない)。待ち行列の次は送る', async () => {
		const view = mountExplorer();
		conflictsAnswer = async (a) => (a.destDir === SUB ? [{ relPath: 'a.txt', existing: 'file' }] : []);
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(screen.queryAllByRole('dialog')).toHaveLength(1));
		drop(list(), [fileEntry('b.txt', 'beta')]);
		await settle(100);

		view.unmount();

		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(1));
		await settle();
		const begins = callsOf('explorer_upload_begin').map((c) => (c.args as { destDir: string }).destDir);
		expect(begins, 'the one waiting on the dialog sends nothing; the next one is sent').toEqual([ROOT]);
		expect(callsOf('explorer_upload_abort')).toHaveLength(0);
		expect(bytesOf).toEqual({ 'b.txt': 4 });
	});

	it('破棄のあとにまた作られた Explorer へ落としたものは、前の送りの finish のあとで begin する(窓の送りは 1 つずつ)', async () => {
		const first = mountExplorer();
		const gate = deferred();
		chunkAnswer = (n) => (n === 1 ? gate.promise : Promise.resolve(null));
		drop(nameOf(SUB), [fileEntry('a.txt', 'alpha')]);
		await vi.waitFor(() => expect(callsOf('explorer_upload_chunk')).toHaveLength(1));
		first.unmount();

		mountExplorer();
		await vi.waitFor(() => expect(screen.getByTitle(SUB)).toBeTruthy());
		drop(nameOf(SUB), [fileEntry('c.txt', 'gamma')]);
		await settle(100);
		expect(callsOf('explorer_upload_begin'), 'the drop on the new Explorer waits for the send still running').toHaveLength(1);

		gate.resolve(null);
		await vi.waitFor(() => expect(callsOf('explorer_upload_finish')).toHaveLength(2));
		await settle();
		expect(nth('explorer_upload_begin', 1)).toBeGreaterThan(nth('explorer_upload_finish', 0));
		expect(callsOf('explorer_upload_abort')).toHaveLength(0);
		expect(bytesOf).toEqual({ 'a.txt': 5, 'c.txt': 5 });
		expectOneOpenAtATime();
	});
});
