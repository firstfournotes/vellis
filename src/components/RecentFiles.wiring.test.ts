/**
 * 要件#64 の受け入れテスト(docs/requirements/req-64.md)— Recent Files の区画の配線
 * (component プロジェクト・`RecentFiles.svelte` を JSDOM に単体マウントする)
 *
 * **要件92 第1段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」・要件64 への波及)**:
 * Recent Files は Explorer の下の区画ではなく**パネル**になった(要件92 契約3・5)。見出し行(見出し・開閉の目印・
 * aria-expanded)・開閉・高さ・つかみ所・開閉と高さの保存(`$lib/recent-files-section`)は、パネルの見出しとつかみ所
 * (`src/components/layout/Sidebar.svelte`=`Sidebar.wiring.test.ts`)と配置の保存(`$lib/layout/persist`)へ移った。
 * Clear は見出し行の操作として +page.svelte がパネルの見出しに置き、区画の `clear()` を呼ぶ。
 * 区画(`RecentFiles.svelte`)に残るのは一覧と行のクリックと読み直し。AC-64-15 は「区画は開閉・高さを持たない」に読み替える。
 *
 * 判定範囲(AC 番号は req-64.md の受け入れ基準):
 * - AC-64-14 区画の表示(行=ファイル名+相対フォルダ・`aria-current`・0 件の文言・自分の見出し行は無い・英語・
 *   `data-zoom-region` と `zoom`)(契約6)
 * - AC-64-15(読み替え)区画は開閉・高さ・つかみ所を持たず、localStorage に触れない(開閉と高さはパネルの持ち場)
 * - AC-64-16 クリックで開く(openForDisplay → workspace.openDocument → onOpened・
 *   Command + クリック=新しいタブ・Shift + クリック=new_window)(契約7。要件92 第2段で改めた(2026-11-30 由谷承認):
 *   要件92 契約8=未保存の確認は聞かず、未保存なら置き換えず新しいタブ。Command + クリックは OS のタブではなく中央領域の新しいタブ)
 * - AC-64-17 失敗・消去・読み直し(alert と読み直し・clear()・今の文書の変化で読み直す)(契約8〜10)
 * - AC-64-18 ページの配線(`+page.svelte` / `Explorer.svelte` のソース走査)(契約5〜7・10)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-09-28・2026-11-30 改め)
 * - `src/components/RecentFiles.svelte`。props:
 *   `rootUri: string`(今の窓の root・末尾 `/` 無し)・
 *   `currentUri: string | null`(今開いている文書の URI。選択色と、読み直しの合図)・
 *   `explorerZoom?: number`(既定 100=`DEFAULT_ZOOM`。一覧にだけ CSS `zoom` を当てる)・
 *   `onOpened: (uri: string) => void`(この窓で文書を開いた**後**に呼ぶ)。
 *   **`paneHeight` と `onDragChange` は無い**(高さとドラッグはパネルの持ち場)
 * - export: `reveal(): Promise<void>`(一覧を読み直して先頭の行へフォーカス=Go ▸ Recent Files。パネルを出して畳みを解くのは
 *   +page.svelte)・`refresh(): void`(読み直しの合図)・`clear(): Promise<void>`(`invoke('clear_recent_files', { root })` の後に
 *   一覧を空にする=パネルの見出しの Clear が呼ぶ)
 * - testid: `recent-files`(区画の外側の要素。`data-zoom-region="explorer"`・`aria-label` は `Recent Files`。inline の `height` は
 *   持たない)・`recent-files-list`(一覧の器。`explorerZoom !== 100` のとき inline `zoom: <n>%`・100 では宣言無し)・
 *   `recent-files-row`(1 行= `<button>`・`data-uri` と `title` に完全な URI・今の文書なら `aria-current="true"`)・
 *   `recent-files-row-name`・`recent-files-row-folder`・`recent-files-empty`(0 件の `No recent files`)。
 *   **無いもの**: `recent-files-header`・`recent-files-marker`・`recent-files-title`・`recent-files-clear`・`recent-files-sash`・
 *   `aria-expanded`・Close ボタン
 * - 文言は `$lib/recent-files` の定数(`Recent Files` / `No recent files`)。CJK 無し(要件#51)
 * - `$lib/recent-files-section` を import しない。localStorage / sessionStorage に触れない
 * - 読み直し: 描かれたとき・`currentUri` / `rootUri` が変わったとき・`refresh()` / `reveal()`・開くのに失敗したとき・`clear()` の後に
 *   `loadRecentFiles(rootUri)`(= `invoke('list_recent_files', { root })`)。描かれていない間(畳んだパネル)は部品が無いので読まない
 * - 行のクリック: `openForDisplay(uri)`(`.md` は `open_document`・`.png` は `open_binary_document`)→
 *   `workspace.openDocument(payload, 'replace')` → `onOpened(uri)`。失敗は `alert(recentFileOpenFailedMessage(err))` して
 *   一覧を読み直す(`onOpened` は呼ばない)。Command + クリック(Shift なし)= 同じ列を `'new-tab'` で(確認なし)。
 *   Shift + クリック= `invoke('new_window', { path, root })`(確認なし)。
 *   要件92 第2段で改めた(2026-11-30 由谷承認): `confirmDiscardEdits` は呼ばない(要件92 契約8 の 1)・`new_tab` は無い(契約17 の 1)
 * - +page.svelte: `<RecentFiles bind:this={…} rootUri= currentUri= explorerZoom= onOpened= />` を RECENT FILES パネルの中身
 *   (snippet)に置き、見出しの操作(actions snippet)に `<button … data-testid="recent-files-clear">Clear</button>` を置いて
 *   区画の `clear()` を呼ぶ。`MENU_RECENT_FILES_EVENT`(Command + Shift + R)の受け口は、パネルを出して畳みを解き `reveal()`
 *
 * ## スタブの設計(FindInFolder.wiring / Explorer.newtab wiring の家風)
 * - $lib/ipc: モジュールモック。`list_recent_files` はテスト側の配列を返し、`clear_recent_files` は
 *   その配列を空にする(Rust の鏡)。`open_document` / `open_binary_document` は DocumentPayload 形
 *   (失敗させたいときは reject)。`new_tab` / `new_window` はラベルを返す
 * - $lib/edit-guard: confirmDiscardEdits のモック
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn() }));
vi.mock('$lib/edit-guard', () => ({ confirmDiscardEdits: vi.fn(async () => true) }));
vi.mock('@tauri-apps/plugin-opener', () => ({
	revealItemInDir: vi.fn(async () => undefined),
	openPath: vi.fn(async () => undefined),
	openUrl: vi.fn(async () => undefined),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
	open: vi.fn(async () => null),
	ask: vi.fn(async () => false),
	message: vi.fn(async () => 'Cancel'), // #769 で改めた(2026-12-01 由谷指示): 確認は message 1 枚(追補o)。欠くと TypeError → 追補k の catch で黙って cancel に落ちる
}));

import { invoke } from '$lib/ipc';
import { confirmDiscardEdits } from '$lib/edit-guard';
import RecentFiles from './RecentFiles.svelte';
import { windowState } from '../stores/window-state.svelte';
// 要件92 第2段で改めた(2026-11-30 由谷承認): 開く宛先は中央領域のタブ(workspace の store)。
import { workspace } from '../stores/workspace.svelte';
import { emptyWorkspace, tabsOf } from '$lib/layout/tabs';

const invokeMock = vi.mocked(invoke);
const confirmMock = vi.mocked(confirmDiscardEdits);

/** CJK を含まない=英語の判定(要件#51 の走査と同じ考え方)。 */
const CJK = /[　-ヿ㐀-鿿豈-﫿＀-￯]/;

const ROOT = 'file:///Users/x/notes';
const OTHER_ROOT = 'file:///Users/x/other';
const MD = `${ROOT}/docs/spec/a.md`;
const PNG = `${ROOT}/img/photo.png`;
const TOP = `${ROOT}/plan.md`;
const SPACED = `${ROOT}/my docs/plan two.md`;
/** 展開中として windowState に入れる URI(new_tab の expandedDirs に載る)。 */
const EXPANDED = `${ROOT}/archive`;

/** invoke のモックが `list_recent_files` に返す一覧(Rust の recent-files.json の鏡)。 */
let recent: string[] = [];
/** true なら `open_document` / `open_binary_document` を reject する(「見つからない」)。 */
let openFails = false;

function installInvoke() {
	recent = [];
	openFails = false;
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'list_recent_files') return [...recent];
		if (cmd === 'clear_recent_files') {
			recent = [];
			return null;
		}
		if (cmd === 'open_document' || cmd === 'open_binary_document') {
			if (openFails) throw new Error(`not found: ${String(args?.uri)}`);
			return { uri: args?.uri, content: '', modified: null };
		}
		if (cmd === 'new_tab' || cmd === 'new_window') return 'vellis-2';
		return null;
	});
}

/** command 名で invoke の呼び出しを引く。 */
const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);
const listCalls = () => callsOf('list_recent_files');

async function settle() {
	for (let i = 0; i < 8; i++) await Promise.resolve();
	await tick();
}

type MountOptions = {
	rootUri?: string;
	currentUri?: string | null;
	explorerZoom?: number;
};

/** 区画をマウントする。`explorerZoom` は渡したときだけ props に載せる(既定 100 の判定用)。 */
function mountSection(options: MountOptions = {}) {
	/** onOpened が呼ばれた時点で windowState に入っていた文書の URI(「開いた後に呼ぶ」の判定)。 */
	const seenAtOpened: (string | null | undefined)[] = [];
	const onOpened = vi.fn((_uri: string) => {
		seenAtOpened.push(windowState.currentDocument?.uri ?? null);
	});
	const props: Record<string, unknown> = {
		rootUri: options.rootUri ?? ROOT,
		currentUri: options.currentUri ?? null,
		onOpened,
	};
	if (options.explorerZoom !== undefined) props.explorerZoom = options.explorerZoom;
	const utils = render(RecentFiles, { props: props as never });
	return { onOpened, seenAtOpened, ...utils };
}

const section = () => screen.getByTestId('recent-files') as HTMLElement;
const list = () => screen.queryByTestId('recent-files-list') as HTMLElement | null;
const rows = () => screen.queryAllByTestId('recent-files-row') as HTMLElement[];
const emptyNote = () => screen.queryByTestId('recent-files-empty');

/** マウント後の読み込み(list_recent_files → 行の描画)を待つ。 */
async function loaded(count: number) {
	await waitFor(() => expect(listCalls().length).toBeGreaterThanOrEqual(1));
	await waitFor(() => expect(rows()).toHaveLength(count));
	await settle();
}

/** inline の `zoom` 宣言があるか(Explorer.zoom.wiring と同じ見方)。 */
function hasInlineZoom(el: HTMLElement): boolean {
	if (el.style.getPropertyValue('zoom') !== '') return true;
	return /(^|;)\s*zoom\s*:/i.test(el.getAttribute('style') ?? '');
}

const alertMock = vi.fn((_message?: unknown) => {});

beforeEach(() => {
	installInvoke();
	confirmMock.mockResolvedValue(true);
	// 要件92 第2段で改めた(2026-11-30 由谷承認): タブは空の 1 つから。
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.applyRoot(ROOT, [], false);
	windowState.setExpandedDirs([EXPANDED, EXPANDED]);
	Element.prototype.scrollIntoView = vi.fn() as unknown as typeof Element.prototype.scrollIntoView;
	alertMock.mockClear();
	vi.stubGlobal('alert', alertMock);
	try {
		localStorage.clear();
		sessionStorage.clear();
	} catch {
		// storage が無い環境は無視
	}
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-64-14 — 区画の表示(契約6)
// ---------------------------------------------------------------------------

describe('AC-64-14: 区画の表示 — 行・aria-current・0 件・自分の見出し行は無い(契約6・要件92 契約5)', () => {
	it('描かれると list_recent_files が { root } で 1 回呼ばれ、渡した順に 3 行が出る', async () => {
		recent = [MD, PNG, TOP];
		mountSection();
		await loaded(3);

		expect(listCalls()).toHaveLength(1);
		expect(listCalls()[0][1]).toEqual({ root: ROOT });
		expect(rows().map((r) => r.getAttribute('data-uri'))).toEqual([MD, PNG, TOP]);
		expect(rows().map((r) => r.getAttribute('title'))).toEqual([MD, PNG, TOP]);
		for (const row of rows()) expect(row.tagName, 'a row is a button (Tab / Enter work)').toBe('BUTTON');
	});

	it('各行にファイル名(太め)と root からの相対フォルダ(root 直下は空)が出る', async () => {
		recent = [MD, PNG, TOP];
		mountSection();
		await loaded(3);

		const name = (row: HTMLElement) =>
			row.querySelector('[data-testid="recent-files-row-name"]')?.textContent?.trim();
		const folder = (row: HTMLElement) =>
			row.querySelector('[data-testid="recent-files-row-folder"]')?.textContent?.trim();
		expect(rows().map(name)).toEqual(['a.md', 'photo.png', 'plan.md']);
		expect(rows().map(folder)).toEqual(['docs/spec', 'img', '']);
	});

	it('空白を含むパスは %エンコードせずそのまま出る(名前・フォルダ・title)', async () => {
		recent = [SPACED];
		mountSection();
		await loaded(1);

		const row = rows()[0];
		expect(row.querySelector('[data-testid="recent-files-row-name"]')?.textContent?.trim()).toBe('plan two.md');
		expect(row.querySelector('[data-testid="recent-files-row-folder"]')?.textContent?.trim()).toBe('my docs');
		expect(row.getAttribute('title')).toBe(SPACED);
		expect(row.getAttribute('title')).not.toContain('%20');
	});

	it('今開いている文書(currentUri)の行だけに aria-current="true" がある', async () => {
		recent = [MD, PNG, TOP];
		mountSection({ currentUri: PNG });
		await loaded(3);

		expect(rows()[1].getAttribute('aria-current')).toBe('true');
		expect(rows()[0].getAttribute('aria-current')).not.toBe('true');
		expect(rows()[2].getAttribute('aria-current')).not.toBe('true');
	});

	it('文書を開いていない(currentUri=null)ときは、どの行にも aria-current="true" が無い', async () => {
		recent = [MD, PNG, TOP];
		mountSection({ currentUri: null });
		await loaded(3);

		for (const row of rows()) expect(row.getAttribute('aria-current')).not.toBe('true');
	});

	it('0 件では `No recent files` が出て、行は無い', async () => {
		recent = [];
		mountSection();
		await waitFor(() => expect(listCalls()).toHaveLength(1));
		await waitFor(() => expect(emptyNote()).toBeTruthy());

		expect(emptyNote()?.textContent?.trim()).toBe('No recent files');
		expect(rows()).toHaveLength(0);
	});

	// 要件92 第1段で改めた(2026-11-30 由谷承認): 見出し行(見出し・目印・Clear・つかみ所)はパネルの見出しへ移った。
	it('区画は自分の見出し行・目印・Clear・つかみ所・Close ボタンを持たない(見出しはパネル=要件92 契約5)。aria-label は Recent Files', async () => {
		recent = [MD];
		mountSection();
		await loaded(1);

		for (const id of ['recent-files-header', 'recent-files-marker', 'recent-files-title', 'recent-files-clear', 'recent-files-sash']) {
			expect(screen.queryByTestId(id), `no ${id} inside the section`).toBeNull();
		}
		expect(section().querySelector('[aria-expanded]'), 'no fold control of its own').toBeNull();
		expect(section().querySelector('[role="separator"]'), 'no sash of its own').toBeNull();
		const buttons = [...section().querySelectorAll('button')].filter((b) => !b.hasAttribute('data-uri'));
		expect(buttons, 'the only buttons are the rows').toHaveLength(0);
		expect(section().getAttribute('aria-label')).toBe('Recent Files');
		expect(section().style.height, 'the panel stack decides the height').toBe('');
	});

	it('区画の文字列に CJK が無い(要件#51)— 行が出ている状態で textContent と title / aria-label', async () => {
		recent = [MD, PNG, TOP];
		mountSection({ currentUri: MD });
		await loaded(3);

		expect(section().textContent ?? '').not.toMatch(CJK);
		for (const el of [section(), ...section().querySelectorAll('*')]) {
			for (const attr of ['title', 'aria-label']) {
				const value = el.getAttribute(attr);
				if (value !== null) expect(value, `${attr} on <${el.tagName.toLowerCase()}>`).not.toMatch(CJK);
			}
		}
	});
});

describe('AC-64-14: 区画は Explorer の領域(data-zoom-region="explorer")に属し、一覧にだけ zoom が当たる(要件#63)', () => {
	it('区画の外側の要素が data-zoom-region="explorer" を持ち、一覧もその中にある', async () => {
		recent = [MD];
		mountSection();
		await loaded(1);

		expect(section().getAttribute('data-zoom-region')).toBe('explorer');
		expect(rows()[0].closest('[data-zoom-region]')).toBe(section());
		expect(section().querySelectorAll('[data-zoom-region]'), 'no nested region marker').toHaveLength(0);
	});

	it('explorerZoom=150 で一覧に zoom: 150% が付き、区画の外側には付かない', async () => {
		recent = [MD];
		mountSection({ explorerZoom: 150 });
		await loaded(1);

		const listEl = list();
		expect(listEl, 'recent-files-list exists').toBeTruthy();
		expect((listEl as HTMLElement).style.getPropertyValue('zoom')).toBe('150%');
		expect(hasInlineZoom(section())).toBe(false);
	});

	it('explorerZoom=100(既定・省略)では zoom の宣言そのものを出さない(Explorer と同じ流儀)', async () => {
		recent = [MD];
		mountSection({ explorerZoom: 100 });
		await loaded(1);
		expect(hasInlineZoom(list() as HTMLElement)).toBe(false);
		cleanup();

		mountSection();
		await loaded(1);
		expect(hasInlineZoom(list() as HTMLElement)).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// AC-64-15(要件92 第1段で読み替え)— 開閉と高さは区画の外
// ---------------------------------------------------------------------------

describe('AC-64-15(要件92 第1段で改めた): 開閉・高さ・つかみ所はパネルの持ち場。区画は保存に触れず recent-files-section を使わない', () => {
	const componentSource = () => readFileSync(resolve(__dirname, 'RecentFiles.svelte'), 'utf-8');
	const withoutComments = (src: string) =>
		src
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

	it('RecentFiles.svelte は $lib/recent-files-section を import せず、aria-expanded / recent-files-header / recent-files-sash / paneHeight / onDragChange を持たない', () => {
		const src = withoutComments(componentSource());
		expect(src).not.toMatch(/\$lib\/recent-files-section/);
		for (const token of ['aria-expanded', 'recent-files-header', 'recent-files-sash', 'recent-files-marker', 'recent-files-clear', 'paneHeight', 'onDragChange', 'saveSectionExpanded', 'saveSectionHeight', 'dragSectionHeight']) {
			expect(src, `RecentFiles.svelte must not contain "${token}"`).not.toContain(token);
		}
		expect(src).not.toMatch(/(local|session)Storage/);
	});

	it('描いて行を押しても localStorage / sessionStorage は空のまま(開閉・高さの保存値を区画は書かない)', async () => {
		recent = [MD, PNG];
		mountSection();
		await loaded(2);
		await fireEvent.click(rows()[0]);
		await settle();
		expect(localStorage.length).toBe(0);
		expect(sessionStorage.length).toBe(0);
	});

	it('export: reveal() / refresh() / clear() がある(見出しの Clear とページの受け口が呼ぶ)', async () => {
		recent = [MD];
		const { component } = mountSection();
		await loaded(1);
		expect(typeof component.reveal).toBe('function');
		expect(typeof component.refresh).toBe('function');
		expect(typeof component.clear).toBe('function');
	});

	it('reveal() は一覧を読み直して先頭の行へフォーカスする(パネルを出す・畳みを解くのはページ)', async () => {
		recent = [MD, PNG];
		const { component } = mountSection();
		await loaded(2);
		expect(listCalls()).toHaveLength(1);
		await component.reveal();
		await settle();
		expect(listCalls()).toHaveLength(2);
		expect(document.activeElement).toBe(rows()[0]);
	});
});

// ---------------------------------------------------------------------------
// AC-64-16 — クリックで開く(契約7)
// ---------------------------------------------------------------------------

// 要件92 第2段で改めた(2026-11-30 由谷承認): 要件92 契約8 の 1=未保存の確認は聞かず、開いた文書を workspace.openDocument(replace) に渡す。
describe('AC-64-16: 行のクリック → openForDisplay → workspace.openDocument(replace) → onOpened(契約7・要件92 契約8)', () => {
	it('.md の行 → open_document { uri } が 1 回(確認は聞かない)・今のタブがその文書・onOpened(uri) が 1 回(開いた後)', async () => {
		recent = [MD, PNG, TOP];
		const { onOpened, seenAtOpened } = mountSection();
		await loaded(3);

		await fireEvent.click(rows()[0]);
		await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
		await settle();

		expect(confirmMock).not.toHaveBeenCalled();
		expect(callsOf('open_document')).toHaveLength(1);
		expect(callsOf('open_document')[0][1]).toEqual({ uri: MD });
		expect(callsOf('open_binary_document')).toHaveLength(0);
		expect(tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null))).toEqual([MD]);
		expect(windowState.currentDocument?.uri).toBe(MD);
		expect(onOpened.mock.calls[0][0]).toBe(MD);
		expect(seenAtOpened, 'onOpened is called after the document is in windowState').toEqual([MD]);
		expect(callsOf('new_tab')).toHaveLength(0);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(rows().length, 'the section stays').toBeGreaterThan(0);
	});

	it('.png の行 → open_binary_document { uri }(ラスタ画像は読まずに開く=要件#22)', async () => {
		recent = [MD, PNG, TOP];
		const { onOpened } = mountSection();
		await loaded(3);

		await fireEvent.click(rows()[1]);
		await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));

		expect(callsOf('open_binary_document')).toHaveLength(1);
		expect(callsOf('open_binary_document')[0][1]).toEqual({ uri: PNG });
		expect(callsOf('open_document')).toHaveLength(0);
		expect(windowState.currentDocument?.uri).toBe(PNG);
		expect(onOpened.mock.calls[0][0]).toBe(PNG);
	});

	// 要件92 第2段で改めた(2026-11-30 由谷承認): 要件92 契約8 の 1=今のタブが未保存なら、確認を聞かずに置き換えず新しいタブで開く。
	it('今のタブが未保存なら確認を聞かず、置き換えずに新しいタブで開く(要件92 契約8 の 1)', async () => {
		confirmMock.mockResolvedValue(false);
		workspace.openDocument({ uri: TOP, content: '', modified: null }, 'replace');
		vi.spyOn(windowState, 'isDirty').mockImplementation((uri: string) => uri === TOP);
		recent = [MD, PNG, TOP];
		const { onOpened } = mountSection({ currentUri: TOP });
		await loaded(3);

		await fireEvent.click(rows()[0]);
		await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
		await settle();

		expect(confirmMock).not.toHaveBeenCalled();
		expect(callsOf('open_document')).toHaveLength(1);
		expect(tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null))).toEqual([TOP, MD]);
		expect(windowState.currentDocument?.uri).toBe(MD);
		expect(rows()).toHaveLength(3);
		vi.restoreAllMocks();
	});

	// 要件92 第2段で改めた(2026-11-30 由谷承認): 要件92 契約8 の 2・契約17 の 1=Command + クリックは中央領域の新しいタブ(new_tab は無い)。
	it("Command + クリック → open_document が 1 回で、今のタブの右隣に新しいタブ(new_tab は呼ばない・確認は聞かない)", async () => {
		workspace.openDocument({ uri: TOP, content: '', modified: null }, 'replace');
		recent = [MD, PNG, TOP];
		const { onOpened } = mountSection({ currentUri: TOP });
		await loaded(3);

		await fireEvent.click(rows()[0], { metaKey: true });
		await waitFor(() => expect(callsOf('open_document')).toHaveLength(1));
		await settle();

		expect(callsOf('open_document')[0][1]).toEqual({ uri: MD });
		expect(confirmMock).not.toHaveBeenCalled();
		expect(callsOf('new_tab')).toHaveLength(0);
		expect(callsOf('open_binary_document')).toHaveLength(0);
		expect(callsOf('new_window')).toHaveLength(0);
		expect(tabsOf(workspace.state).map((t) => (t.content.kind === 'document' ? t.content.uri : null))).toEqual([TOP, MD]);
		expect(windowState.currentDocument?.uri).toBe(MD);
		expect(onOpened).toHaveBeenCalledTimes(1);
		expect(onOpened.mock.calls[0][0]).toBe(MD);
	});

	it("Shift + クリック → invoke('new_window', { path, root }) が 1 回。confirmDiscardEdits と open_document は呼ばない", async () => {
		recent = [MD, PNG, TOP];
		const { onOpened } = mountSection();
		await loaded(3);

		await fireEvent.click(rows()[2], { shiftKey: true });
		await waitFor(() => expect(callsOf('new_window')).toHaveLength(1));
		await settle();

		expect(callsOf('new_window')[0][1]).toEqual({ path: TOP, root: ROOT });
		expect(confirmMock).not.toHaveBeenCalled();
		expect(callsOf('open_document')).toHaveLength(0);
		expect(callsOf('open_binary_document')).toHaveLength(0);
		expect(callsOf('new_tab')).toHaveLength(0);
		expect(onOpened).not.toHaveBeenCalled();
		expect(windowState.currentDocument).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// AC-64-17 — 失敗・消去・読み直し(契約8〜10)
// ---------------------------------------------------------------------------

describe('AC-64-17: 開くのが失敗すると alert が出て一覧を読み直す(契約8)', () => {
	it('open_document が reject → alert(`Could not open the file: …`)が 1 回・list_recent_files がもう一度・onOpened は呼ばれない', async () => {
		recent = [MD, PNG, TOP];
		const { onOpened } = mountSection();
		await loaded(3);
		expect(listCalls()).toHaveLength(1);
		openFails = true;
		// Rust が「見つからない」で除いた後の一覧(読み直すと消えた行が無くなる)。
		recent = [PNG, TOP];

		await fireEvent.click(rows()[0]);
		await waitFor(() => expect(alertMock).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(listCalls()).toHaveLength(2));
		await settle();

		expect(String(alertMock.mock.calls[0][0])).toMatch(/^Could not open the file: /);
		expect(String(alertMock.mock.calls[0][0])).not.toMatch(CJK);
		expect(onOpened).not.toHaveBeenCalled();
		expect(windowState.currentDocument).toBeNull();
		expect(listCalls()[1][1]).toEqual({ root: ROOT });
		await waitFor(() => expect(rows().map((r) => r.getAttribute('data-uri'))).toEqual([PNG, TOP]));
	});
});

// 要件92 第1段で改めた(2026-11-30 由谷承認): Clear のボタンはパネルの見出し(+page.svelte の actions)にあり、区画の clear() を呼ぶ。
describe('AC-64-17: clear() → clear_recent_files { root } の後に一覧が空になる(契約9)', () => {
	it('clear() で clear_recent_files が { root } で 1 回・行が消えて `No recent files`・確認ダイアログは出さない', async () => {
		recent = [MD, PNG, TOP];
		const { component } = mountSection();
		await loaded(3);

		await component.clear();
		await waitFor(() => expect(callsOf('clear_recent_files')).toHaveLength(1));
		await waitFor(() => expect(rows()).toHaveLength(0));
		await settle();

		expect(callsOf('clear_recent_files')[0][1]).toEqual({ root: ROOT });
		expect(emptyNote()?.textContent?.trim()).toBe('No recent files');
		expect(confirmMock).not.toHaveBeenCalled();
	});

	it('clear_recent_files が reject しても例外を外へ出さず、一覧を読み直す', async () => {
		recent = [MD];
		const { component } = mountSection();
		await loaded(1);
		invokeMock.mockImplementation(async (cmd: string) => {
			if (cmd === 'clear_recent_files') throw new Error('io');
			if (cmd === 'list_recent_files') return [...recent];
			return null;
		});
		await expect(component.clear()).resolves.toBeUndefined();
		await settle();
		expect(callsOf('clear_recent_files')).toHaveLength(1);
		await waitFor(() => expect(listCalls().length).toBeGreaterThanOrEqual(2));
	});
});

describe('AC-64-17: 反映の時機 — 描かれている間は今の文書 / root が変わるたびに読み直す(契約10)', () => {
	it('currentUri(prop)が変わると list_recent_files がもう一度呼ばれ、aria-current が移る', async () => {
		recent = [MD, PNG, TOP];
		const { rerender } = mountSection({ currentUri: null });
		await loaded(3);
		expect(listCalls()).toHaveLength(1);
		// 開いた文書が先頭へ来た後の一覧(Rust が記録した鏡)。
		recent = [PNG, MD, TOP];

		await rerender({ currentUri: PNG });
		await waitFor(() => expect(listCalls()).toHaveLength(2));
		await settle();

		expect(listCalls()[1][1]).toEqual({ root: ROOT });
		await waitFor(() => expect(rows().map((r) => r.getAttribute('data-uri'))).toEqual([PNG, MD, TOP]));
		expect(rows()[0].getAttribute('aria-current')).toBe('true');
		expect(rows()[1].getAttribute('aria-current')).not.toBe('true');
	});

	it('rootUri(prop)が変わると、新しい root で読み直す(↑・Open Folder…=契約10)', async () => {
		recent = [MD];
		const { rerender } = mountSection();
		await loaded(1);
		recent = [`${OTHER_ROOT}/x.md`];

		await rerender({ rootUri: OTHER_ROOT });
		await waitFor(() => expect(listCalls()).toHaveLength(2));
		await settle();

		expect(listCalls()[1][1]).toEqual({ root: OTHER_ROOT });
		await waitFor(() => expect(rows().map((r) => r.getAttribute('data-uri'))).toEqual([`${OTHER_ROOT}/x.md`]));
	});

	// 要件92 第1段で改めた(2026-11-30 由谷承認): 「閉じている間は読まない」は、畳んだパネルの中身を Sidebar が描かない
	// (部品が無い)ことで満たす。描かれている区画は常に開いている。
	it('描かれていない(unmount)間は読まず、描き直すと 1 回読む(畳んだパネル=部品が無い)', async () => {
		recent = [MD, PNG, TOP];
		const first = mountSection({ currentUri: null });
		await loaded(3);
		expect(listCalls()).toHaveLength(1);
		first.unmount();
		await settle();
		recent = [PNG];
		await settle();
		expect(listCalls()).toHaveLength(1);

		mountSection({ currentUri: PNG });
		await loaded(1);
		expect(listCalls()).toHaveLength(2);
		expect(rows()[0].getAttribute('aria-current')).toBe('true');
	});
});

// ---------------------------------------------------------------------------
// AC-64-18 — ページの配線(+page.svelte / Explorer.svelte のソース走査)(契約5〜7・10)
// ---------------------------------------------------------------------------

// 要件92 第1段で改めた(2026-11-30 由谷承認): 区画は RECENT FILES パネルの中身(Explorer と同時に出る)。Clear は見出しの操作。
describe('AC-64-18(ソース走査): +page.svelte が Command + Shift + R を受けて RECENT FILES パネルを出し、区画をパネルの中身に置く・Explorer.svelte は不変(契約5〜7・10・要件92 契約3・5)', () => {
	const page = () => readFileSync(resolve(__dirname, '../routes/+page.svelte'), 'utf-8');
	const explorer = () => readFileSync(resolve(__dirname, 'Explorer.svelte'), 'utf-8');
	const componentSource = () => readFileSync(resolve(__dirname, 'RecentFiles.svelte'), 'utf-8');
	const libSource = () => readFileSync(resolve(__dirname, '../lib/recent-files.ts'), 'utf-8');

	/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす(要件#51 の走査と同じ考え方の簡易版)。 */
	const withoutComments = (src: string) =>
		src
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/(^|[^:])\/\/.*$/gm, '$1');

	/** `<Name …>` の開始タグ(属性の `{…}` の中の `>` でタグを切らない)。 */
	const openingTag = (src: string, name: string): string | null => {
		const start = src.search(new RegExp(`<${name}(?=[\\s/>])`));
		if (start < 0) return null;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) return src.slice(start, i + 1);
		}
		return null;
	};

	/** `function name(` の本体。 */
	const functionBody = (src: string, name: string): string => {
		const at = src.search(new RegExp(`(async\\s+)?function\\s+${name}\\s*\\(`));
		expect(at, `function ${name}( in +page.svelte`).toBeGreaterThanOrEqual(0);
		const open = src.indexOf('{', src.indexOf(')', at));
		let depth = 0;
		for (let i = open; i < src.length; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
		}
		throw new Error(`unterminated function ${name}`);
	};

	it('+page.svelte が MENU_RECENT_FILES_EVENT を $lib/recent-files から import して listen する', () => {
		const src = page();
		expect(src).toMatch(/import\s*\{[^}]*MENU_RECENT_FILES_EVENT[^}]*\}\s*from\s*'\$lib\/recent-files'/);
		expect(src).toMatch(/listen\(\s*MENU_RECENT_FILES_EVENT\s*,/);
	});

	it("受け口(handleMenuRecentFiles)は RECENT FILES パネルを出して畳みを解き('recent-files')、区画の reveal() を呼ぶ。検索パネルは閉じない", () => {
		const body = functionBody(withoutComments(page()), 'handleMenuRecentFiles');
		expect(body).toContain("'recent-files'");
		expect(body).toMatch(/\breveal\(\)/);
		expect(body).not.toMatch(/\bfindInFolderOpen\b/);
	});

	it('+page.svelte が RecentFiles を rootUri / onOpened / explorerZoom / currentUri 付きでマウントする(paneHeight / onDragChange は無い)', () => {
		const src = page();
		expect(src).toMatch(/import RecentFiles from '\.\.\/components\/RecentFiles\.svelte'/);
		const tag = openingTag(src, 'RecentFiles');
		expect(tag, '<RecentFiles … /> tag exists').toBeTruthy();
		expect(tag).toMatch(/\brootUri=/);
		expect(tag).toMatch(/\bonOpened=/);
		expect(tag).toMatch(/\bexplorerZoom=/);
		expect(tag).toMatch(/\bcurrentUri=/);
		expect(tag).toMatch(/\bbind:this=/);
		expect(tag).not.toMatch(/\bpaneHeight=/);
		expect(tag).not.toMatch(/\bonDragChange=/);
	});

	it('<RecentFiles・<Explorer・<FindInFolder は同時に出る(入れ替えの {#if showFindInFolder} は無い)', () => {
		const src = withoutComments(page());
		expect(src).not.toContain('{#if showFindInFolder}');
		expect(src).not.toMatch(/class="explorer-pane"/);
		expect(src).toMatch(/<RecentFiles\b/);
		expect(src).toMatch(/<Explorer\b/);
		expect(src).toMatch(/<FindInFolder[\s\S]*?rootUri=/);
	});

	it("+page.svelte はパネルの見出しの操作に Clear(data-testid=\"recent-files-clear\"・文言 Clear)を置き、区画の clear() を呼ぶ", () => {
		const src = withoutComments(page());
		const at = src.indexOf('data-testid="recent-files-clear"');
		expect(at, '<button … data-testid="recent-files-clear" …> in +page.svelte').toBeGreaterThanOrEqual(0);
		const start = src.lastIndexOf('<button', at);
		expect(start).toBeGreaterThanOrEqual(0);
		const end = src.indexOf('</button>', at);
		expect(end).toBeGreaterThan(at);
		const button = src.slice(start, end);
		expect(button, 'the Clear button calls the section\'s clear()').toMatch(/\.clear\(\)/);
		expect(button).toMatch(/>\s*Clear\s*$/);
	});

	it('RecentFiles.svelte が clear() / reveal() / refresh() を export する', () => {
		const src = withoutComments(componentSource());
		expect(src).toMatch(/export\s+(async\s+)?function\s+clear\s*\(/);
		expect(src).toMatch(/export\s+(async\s+)?function\s+reveal\s*\(/);
		expect(src).toMatch(/export\s+(async\s+)?function\s+refresh\s*\(/);
	});

	it('Recent Files 用の sessionStorage / localStorage のキーを +page.svelte・RecentFiles.svelte・recent-files.ts は持たない(開閉・高さは配置の保存=$lib/layout/persist)', () => {
		for (const line of page().split('\n')) {
			if (/(local|session)Storage/.test(line)) {
				expect(line, '+page.svelte must not persist anything for Recent Files itself').not.toMatch(/recent/i);
			}
		}
		expect(withoutComments(componentSource())).not.toMatch(/(local|session)Storage/);
		expect(withoutComments(libSource())).not.toMatch(/(local|session)Storage/);
		// 要件92 第1段で改めた: 区画は recent-files-section を使わない(移し替えは persist.ts が読むだけ)。
		expect(withoutComments(componentSource())).not.toMatch(/\$lib\/recent-files-section/);
	});

	it('Explorer.svelte は Recent Files を知らない(見出し行にボタンを足していない=契約12)', () => {
		const src = explorer();
		for (const token of ['Recent Files', 'list_recent_files', 'MENU_RECENT_FILES_EVENT', 'menu_recent_files', 'onRecentFiles']) {
			expect(src, `Explorer.svelte must not contain "${token}"`).not.toContain(token);
		}
	});
});
