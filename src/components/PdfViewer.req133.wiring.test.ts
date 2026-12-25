/**
 * 要件133 ステージ1 の受け入れテスト(docs/requirements/req-133.md)— PdfViewer の画面の動き(JSDOM に単体マウント)。
 *
 * - AC-133-5(契約5・6・7・9): リモートの PDF が `<iframe>` に出る・読んでいる間の量・失敗の理由と `Try Again`・壊れた PDF は今の文・
 *   閉じる/替える/裏に回すと、続きの読み取りをやめる知らせを出す
 * - AC-133-6(契約8): 100MB を超える PDF は `Open` を押すまで本体を読まない
 * - AC-133-12: 手元の PDF は今のまま
 *
 * ## 確定契約(implementer はこれに従う。関数の形は src/lib/pdf-viewing.req133.acceptance.test.ts)
 * - リモートでは、読み取り 1 回ごとに `newLoadId()` の id を作り、先頭の確かめの fetch と `<iframe class="pdf-frame">` の src の両方に
 *   `assetSrcWithLoad(src, id)` を使う(id の付いた要求だけ、Rust が量と失敗の理由を知らせ、失敗の応答の本文が理由の 1 行になる)
 * - `ASSET_LOAD_PROGRESS_EVENT` は `$lib/events` の `listen` で聞き、**聞き始めてから** iframe を置く(すぐ失敗した知らせを落とさない)。
 *   聞けなくても(Tauri の外)iframe は置く
 * - iframe が読み終わる(`load`)まで、`.pdf-loading` に `pdfLoadingMessage(…)` を重ねる。大きさは先頭の確かめの `Content-Range` から
 * - 自分の id の `error` の付いた知らせ → iframe を外し、`.pdf-placeholder .pdf-message` に理由・`Try Again` のボタン。
 *   WebKit は 500 の応答でも iframe の `load` を出すので(周回0)、`load` の前後どちらに届いても同じ
 * - 先頭の確かめの応答が失敗(`!ok`)→ 本文の理由・`Try Again`。読めたが `%PDF-` が無い → 今の文(`Could not display this PDF …`)
 * - 100MB 超 → `.pdf-placeholder .pdf-message` に `largePdfMessage(…)`・`Open` のボタン。押した URI は、変更での出し直しや
 *   タブの表裏では聞き直さない
 * - 閉じた・src や uri が替わった・`active` が偽になった → `stopAssetLoad(id)`
 *
 * ## 判断の記録(test-writer 2026-12-24)
 * - 壊れた PDF の表示に `Try Again` を置くかは固定しない(契約9「壊れた PDF の知らせは今のまま」。今の文と、iframe が無いことを見る)
 * - 読み終わったあとに閉じたとき、やめる知らせを出すかは固定しない(相手が無ければ何も起きない)
 *
 * ## 赤の源
 * `$lib/asset-load` が無い(import で赤)。無くても、ssh はプレースホルダなので iframe を待つ所で赤。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';

type Handler = (e: { payload: unknown }) => void;
const h = vi.hoisted(() => ({
	handlers: new Map<string, Handler[]>(),
	/** listen の登録が終わるのを待たせる(null= すぐ終わる)。 */
	listenGate: null as Promise<void> | null,
	listenFails: false,
	windowEmit: vi.fn(async (_event: string, _payload?: unknown) => undefined),
}));

vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		if (h.listenFails) throw new Error('outside Tauri');
		if (h.listenGate) await h.listenGate;
		const cur = h.handlers.get(event) ?? [];
		cur.push(handler);
		h.handlers.set(event, cur);
		return () => {
			const at = cur.indexOf(handler);
			if (at >= 0) cur.splice(at, 1);
		};
	},
}));
vi.mock('@tauri-apps/api/window', () => ({
	getCurrentWindow: () => ({ label: 'main', emit: h.windowEmit }),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn(async () => undefined) }));

import { ASSET_LOAD_PROGRESS_EVENT, ASSET_LOAD_STOP_EVENT, type AssetLoadProgress } from '$lib/asset-load';
import PdfViewer from './PdfViewer.svelte';

const MB = 1024 * 1024;
/**
 * リモートの PDF。フォルダをテストごとに変える(beforeEach): `Open` を押した記録は URI ごとに部品の外に残るので、同じ URI を使い回すと、
 * 前のテストで押したかどうかで結果が変わる。
 */
const remotePdf = (folder: string, name: string) => ({
	uri: `ssh://alice@build-box:22/srv/${folder}/${name}`,
	src: `vellis-asset://ssh/alice@build-box:22/srv/${folder}/${name}`,
});
let testNumber = 0;
let REMOTE = remotePdf('0', 'plan.pdf');
let REMOTE_2 = remotePdf('0', 'spec.pdf');
const LOCAL = { uri: 'file:///Users/a/plan.pdf', src: 'vellis-asset://local/Users/a/plan.pdf' };

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

/** 先頭の確かめに、`total` バイトの PDF の先頭として答える fetch。 */
function serveHead(total: number, head = '%PDF-1.7\n') {
	const spy = vi.fn(async (_url: string, _init?: RequestInit) => {
		const body = new TextEncoder().encode(head);
		return new Response(body, { status: 206, headers: { 'Content-Range': `bytes 0-${body.length - 1}/${total}` } });
	});
	vi.stubGlobal('fetch', spy);
	return spy;
}

/** 先頭の確かめに、失敗で答える fetch。 */
function serveFailure(status: number, reason: string) {
	const spy = vi.fn(async (_url: string, _init?: RequestInit) => new Response(reason, { status }));
	vi.stubGlobal('fetch', spy);
	return spy;
}

async function settle(): Promise<void> {
	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await tick();
	}
}

const frame = () => document.querySelector<HTMLIFrameElement>('iframe.pdf-frame');
const text = (selector: string) => document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const loading = () => text('.pdf-loading');
const message = () => text('.pdf-placeholder .pdf-message');
const button = (label: string) =>
	Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;

async function shownFrame(): Promise<HTMLIFrameElement> {
	await waitFor(() => expect(frame(), 'the PDF is in an iframe').not.toBeNull());
	return frame()!;
}

const loadOf = (url: string | null | undefined): string | null => /[?&]load=([^&]+)/.exec(url ?? '')?.[1] ?? null;
const frameLoad = () => loadOf(frame()?.getAttribute('src'));

async function notice(p: Partial<AssetLoadProgress> & { load: string }): Promise<void> {
	const payload: AssetLoadProgress = { read: 0, total: null, error: null, ...p };
	for (const handler of [...(h.handlers.get(ASSET_LOAD_PROGRESS_EVENT) ?? [])]) handler({ payload });
	await tick();
}

const stopped = (): unknown[] => h.windowEmit.mock.calls.filter(([event]) => event === ASSET_LOAD_STOP_EVENT).map(([, p]) => p);

beforeEach(() => {
	testNumber += 1;
	REMOTE = remotePdf(`${testNumber}`, 'plan.pdf');
	REMOTE_2 = remotePdf(`${testNumber}`, 'spec.pdf');
	h.handlers.clear();
	h.listenGate = null;
	h.listenFails = false;
	h.windowEmit.mockClear();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// AC-133-5 — 出す・量
// ---------------------------------------------------------------------------

describe('AC-133-5 リモートの PDF をタブに出す(契約6・7)', () => {
	it('先頭を確かめてから iframe に出す。プレースホルダの文は出ない。表示できたと 1 回知らせる', async () => {
		const fetchSpy = serveHead(48 * MB);
		const onDisplayed = vi.fn();
		render(PdfViewer, { props: { ...REMOTE, onDisplayed } });
		const f = await shownFrame();
		await settle();

		const src = f.getAttribute('src')!;
		expect(src.startsWith(`${REMOTE.src}?`)).toBe(true);
		expect(frameLoad(), 'the iframe asks with a load id').not.toBeNull();
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [headUrl, init] = fetchSpy.mock.calls[0]!;
		expect(new Headers(init?.headers).get('Range')).toBe('bytes=0-1023');
		expect(loadOf(headUrl), 'the head check carries the load id too').toBe(frameLoad());
		expect(document.body.textContent).not.toContain('cannot be displayed');
		expect(onDisplayed).toHaveBeenCalledTimes(1);
	});

	it('読んでいる間は量を重ね、iframe が読み終わると消える', async () => {
		serveHead(48 * MB);
		render(PdfViewer, { props: REMOTE });
		const f = await shownFrame();
		expect(loading()).toBe('Loading… plan.pdf · 0.0 MB of 48.0 MB');

		await notice({ load: frameLoad()!, read: 12.3 * MB, total: 48 * MB });
		expect(loading()).toBe('Loading… plan.pdf · 12.3 MB of 48.0 MB');
		await notice({ load: 'someone-else', read: 40 * MB, total: 41 * MB });
		expect(loading(), 'another load does not change it').toBe('Loading… plan.pdf · 12.3 MB of 48.0 MB');

		await fireEvent.load(f);
		await settle();
		expect(loading()).toBeNull();
		expect(frame(), 'the same iframe stays').toBe(f);
		await notice({ load: frameLoad()!, read: 48 * MB, total: 48 * MB });
		expect(loading(), 'a late notice does not bring it back').toBeNull();
	});

	it('知らせを聞き始めてから iframe を置く。聞けなくても iframe は置く', async () => {
		serveHead(MB);
		let open = () => {};
		h.listenGate = new Promise<void>((r) => (open = r));
		const view = render(PdfViewer, { props: REMOTE });
		await settle();
		expect(frame(), 'not before the listener is there').toBeNull();
		open();
		await shownFrame();
		view.unmount();

		h.listenGate = null;
		h.listenFails = true;
		render(PdfViewer, { props: REMOTE });
		await shownFrame();
	});

	it('変更されたら(版が上がったら)新しい id で出し直す', async () => {
		serveHead(MB);
		const { rerender } = render(PdfViewer, { props: REMOTE });
		await shownFrame();
		const first = frameLoad()!;
		await rerender({ ...REMOTE, src: `${REMOTE.src}?v=1` });
		await waitFor(() => expect(frame()?.getAttribute('src')).toContain('?v=1&load='));
		expect(frameLoad()).not.toBe(first);
	});
});

// ---------------------------------------------------------------------------
// AC-133-5 — 失敗
// ---------------------------------------------------------------------------

describe('AC-133-5 読めないとき(契約9)', () => {
	it.each(['before', 'after'] as const)('本体の失敗は、理由と Try Again(知らせが iframe の load の %s)', async (when) => {
		serveHead(48 * MB);
		render(PdfViewer, { props: REMOTE });
		const f = await shownFrame();
		const first = frameLoad()!;
		await notice({ load: 'someone-else', error: 'Not mine.' });
		expect(frame(), 'the failure of another load is not ours').not.toBeNull();

		if (when === 'after') await fireEvent.load(f);
		await notice({ load: first, read: 8 * MB, total: 48 * MB, error: 'The connection was lost.' });
		if (when === 'before') await fireEvent.load(f);
		await settle();
		expect(frame()).toBeNull();
		expect(loading()).toBeNull();
		expect(message()).toContain('The connection was lost.');
		expect(button('Open with Default App')).toBeNull();

		await fireEvent.click(button('Try Again')!);
		await shownFrame();
		expect(frameLoad(), 'a new read').not.toBe(first);
		expect(button('Try Again')).toBeNull();
		expect(document.body.textContent).not.toContain('The connection was lost.');
	});

	it('先頭の確かめで読めないときも、応答の本文の理由と Try Again。押すと読み直す', async () => {
		serveFailure(500, 'Permission denied.');
		const onDisplayed = vi.fn();
		render(PdfViewer, { props: { ...REMOTE, onDisplayed } });
		await waitFor(() => expect(message()).toContain('Permission denied.'));
		expect(message()).not.toContain('corrupted');
		expect(frame()).toBeNull();
		expect(onDisplayed).not.toHaveBeenCalled();

		serveHead(MB);
		await fireEvent.click(button('Try Again')!);
		await shownFrame();
		await settle();
		expect(onDisplayed).toHaveBeenCalledTimes(1);
	});

	it('応答が来ない(fetch の失敗)ときも、1 行と Try Again', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
		render(PdfViewer, { props: REMOTE });
		await waitFor(() => expect(button('Try Again')).not.toBeNull());
		expect(message()).toBeTruthy();
		expect(frame()).toBeNull();
	});

	// 理由の文には、相手のサーバーが書いた文(sftp の error_message など)が入りうる。
	it.each(['notice', 'head'] as const)('理由の、向きを変える文字・見えない文字・制御文字は出さない(%s)', async (from) => {
		const raw = 'Could not read \u202Ethe\u2066 file\u200B (日本語 \u0007disk\uFEFF error).';
		if (from === 'head') {
			serveFailure(500, raw);
			render(PdfViewer, { props: REMOTE });
		} else {
			serveHead(48 * MB);
			render(PdfViewer, { props: REMOTE });
			await shownFrame();
			await notice({ load: frameLoad()!, error: raw });
		}
		await waitFor(() => expect(button('Try Again')).not.toBeNull());
		expect(message()).toContain('Could not read the file (日本語 disk error).');
	});

	it('壊れた PDF の知らせは今のまま', async () => {
		serveHead(MB, 'this is not a pdf at all');
		render(PdfViewer, { props: REMOTE });
		await waitFor(() =>
			expect(message()).toBe('Could not display this PDF (plan.pdf). The file may be corrupted or encrypted.'),
		);
		expect(frame()).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-133-6 — 大きな PDF
// ---------------------------------------------------------------------------

describe('AC-133-6 100MB を超える PDF(契約8)', () => {
	it('Open を押すまで本体を読まない。押すと出る', async () => {
		const fetchSpy = serveHead(240 * MB);
		const onDisplayed = vi.fn();
		render(PdfViewer, { props: { ...REMOTE, onDisplayed } });
		await waitFor(() => expect(message()).toBe('This PDF is 240 MB on build-box.'));
		await settle();
		expect(frame()).toBeNull();
		expect(loading()).toBeNull();
		expect(onDisplayed).not.toHaveBeenCalled();
		for (const [, init] of fetchSpy.mock.calls) {
			expect(new Headers(init?.headers).get('Range'), 'only the head is read').toBe('bytes=0-1023');
		}

		await fireEvent.click(button('Open')!);
		await shownFrame();
		await settle();
		expect(loading()).toBe('Loading… plan.pdf · 0.0 MB of 240.0 MB');
		expect(onDisplayed).toHaveBeenCalledTimes(1);
	});

	it('ちょうど 100MB は聞かずに出し、1 バイトでも超えると聞く', async () => {
		serveHead(100 * MB);
		const view = render(PdfViewer, { props: REMOTE });
		await shownFrame();
		view.unmount();
		serveHead(100 * MB + 1);
		render(PdfViewer, { props: REMOTE });
		await waitFor(() => expect(button('Open')).not.toBeNull());
		expect(frame()).toBeNull();
	});

	// pane を分割する・タブを別のグループへ移すと、部品が作り直される。
	it.each([
		['そのまま', ''],
		['その間にリモートのファイルが変わっていても', '?v=1'],
	])('一度開いたら、部品が作り直されても聞き直さない(%s)', async (_name, version) => {
		serveHead(240 * MB);
		const first = render(PdfViewer, { props: REMOTE });
		await waitFor(() => expect(button('Open')).not.toBeNull());
		await fireEvent.click(button('Open')!);
		await shownFrame();
		first.unmount();
		expect(frame()).toBeNull();

		const { rerender } = render(PdfViewer, { props: { ...REMOTE, src: `${REMOTE.src}${version}` } });
		await settle();
		expect(button('Open'), 'not asked again').toBeNull();
		expect(frame(), 'the PDF is in an iframe').not.toBeNull();

		// 作り直された部品でも、変更での出し直しでは聞かず、別のファイルでは聞く。
		await rerender({ ...REMOTE, src: `${REMOTE.src}?v=2` });
		await settle();
		expect(button('Open'), 'not asked again after a change').toBeNull();
		expect(frame()?.getAttribute('src')).toContain('?v=2&load=');
		await rerender(REMOTE_2);
		await waitFor(() => expect(button('Open'), 'another file is asked about').not.toBeNull());
		expect(frame()).toBeNull();
	});

	it('Open を押していなければ、作り直されてもまた聞く。別の URI で押したことは数えない', async () => {
		serveHead(240 * MB);
		const first = render(PdfViewer, { props: REMOTE });
		await waitFor(() => expect(button('Open')).not.toBeNull());
		first.unmount();

		const other = render(PdfViewer, { props: REMOTE_2 });
		await waitFor(() => expect(button('Open')).not.toBeNull());
		await fireEvent.click(button('Open')!);
		await shownFrame();
		other.unmount();

		// 同じ名前・同じパスでも、ホストが違えば別の URI。
		const elsewhere = { uri: REMOTE_2.uri.replace('build-box', 'mini'), src: REMOTE_2.src.replace('build-box', 'mini') };
		for (const props of [REMOTE, elsewhere]) {
			const again = render(PdfViewer, { props });
			await waitFor(() => expect(button('Open'), props.uri).not.toBeNull());
			expect(frame(), props.uri).toBeNull();
			again.unmount();
		}
	});

	it('一度開いたら、変更での出し直しとタブの表裏では聞き直さない。別のファイルでは聞く', async () => {
		serveHead(240 * MB);
		const { rerender } = render(PdfViewer, { props: REMOTE });
		await waitFor(() => expect(button('Open')).not.toBeNull());
		await fireEvent.click(button('Open')!);
		await shownFrame();

		await rerender({ ...REMOTE, src: `${REMOTE.src}?v=1` });
		await waitFor(() => expect(frame()?.getAttribute('src')).toContain('?v=1&load='));
		await rerender({ ...REMOTE, src: `${REMOTE.src}?v=1`, active: false });
		await settle();
		expect(frame()).toBeNull();
		await rerender({ ...REMOTE, src: `${REMOTE.src}?v=1`, active: true });
		await shownFrame();

		await rerender({ ...REMOTE_2, active: true });
		await waitFor(() => expect(button('Open')).not.toBeNull());
		expect(frame()).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-133-4・5 — やめる
// ---------------------------------------------------------------------------

describe('契約5 タブを閉じる・別のファイルに替えると、続きの読み取りをやめる', () => {
	interface View {
		unmount(): void;
		rerender(props: { uri: string; src: string; active?: boolean }): Promise<void>;
	}
	const cases: Array<[string, (view: View) => unknown]> = [
		['タブを閉じる', (v) => v.unmount()],
		['別のファイルに替える', (v) => v.rerender({ ...REMOTE_2 })],
		['変更で出し直す', (v) => v.rerender({ ...REMOTE, src: `${REMOTE.src}?v=1` })],
		['タブを裏に回す', (v) => v.rerender({ ...REMOTE, active: false })],
	];
	it.each(cases)('%s', async (_name, act) => {
		serveHead(48 * MB);
		const view = render(PdfViewer, { props: REMOTE });
		await shownFrame();
		await settle();
		const load = frameLoad()!;
		await notice({ load, read: MB, total: 48 * MB });
		expect(stopped(), 'nothing is stopped while it is shown').not.toContainEqual({ label: 'main', load });

		await act(view);
		await settle();
		expect(stopped()).toContainEqual({ label: 'main', load });
		if (frame()) {
			expect(stopped(), 'the new read goes on').not.toContainEqual({ label: 'main', load: frameLoad() });
		}
	});
});

// ---------------------------------------------------------------------------
// AC-133-12 — 手元の PDF は今のまま
// ---------------------------------------------------------------------------

describe('AC-133-12 手元の PDF は今のまま', () => {
	it('src はそのまま・量も確かめも出さない・やめる知らせも出さない', async () => {
		const fetchSpy = serveHead(900 * MB);
		const view = render(PdfViewer, { props: LOCAL });
		const f = await shownFrame();
		await settle();
		expect(f.getAttribute('src')).toBe(LOCAL.src);
		expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([LOCAL.src]);
		expect(loading()).toBeNull();
		expect(button('Open')).toBeNull();
		view.unmount();
		await settle();
		expect(stopped()).toEqual([]);
	});

	it('読めないときの文とボタンも今のまま', async () => {
		serveFailure(404, 'not found');
		render(PdfViewer, { props: LOCAL });
		await waitFor(() =>
			expect(message()).toBe('Could not display this PDF (plan.pdf). The file may be corrupted or encrypted.'),
		);
		expect(button('Open with Default App')).not.toBeNull();
		expect(button('Try Again')).toBeNull();
	});
});
