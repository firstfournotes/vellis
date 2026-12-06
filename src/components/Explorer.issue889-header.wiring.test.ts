/**
 * 要件92 #889 (an)・(aq)(docs/requirements/req-92.md「#889・#890 の作りの確定(2026-12-06 由谷)」)— Explorer の部品の側
 * (component プロジェクト・`Explorer.svelte` を JSDOM にマウントする)
 *
 * 「Explorer の中の見出し行(`Explorer` の文字・⌕ Find in Folder・↑ Go to Parent Folder)を外し、⌕ と ↑ をパネルの見出し
 * EXPLORER の右端へ移す。ボタンの動き・title・aria-label・灰色になる条件は変えない」。ページ側(見出しの右端のボタン)は
 * `src/lib/layout/panel-actions.page-wiring.acceptance.test.ts`。ここは部品の側:
 * - `aside.explorer` の中身は `nav.explorer-list` だけ(見出し行・ボタン・`Explorer` の文字が無い)
 * - ↑ の動き(`goUp`)は Explorer に残して **export** する(ページが `bind:this` で呼ぶ=#888 の `openInNewTab` / `reloadFolder` と
 *   同じ形)。親があれば `invoke('set_root', { uri: parent })` → `windowState.applyRoot`(未保存の確認は聞かない=要件92 契約18)。
 *   親が無ければ何もしない(ボタンの灰色と同じ条件=`parentUri(root)` が null)。失敗の知らせは `open-failure.wiring`(AC-71-3)
 * - 領域の目印 `data-zoom-region="explorer"`・inline の `width`・`explorerZoom` の当て方(nav だけ)は今のまま
 * - (aq) `.explorer` の規則に罫線(`border-right`)が無い
 *
 * ## 配線に求める契約(implementer はこれに従う)
 * - `Explorer.svelte` から `.explorer-header`(`.explorer-title`・⌕・↑)を外す。`aside.explorer` の要素の子は `nav.explorer-list` だけ
 * - `export async function goUp(): Promise<void>`(今の `goUp` を export する)。`parent`(`parentUri(root)`)が無ければ即 return
 * - `onFindInFolder` の prop は残してよい(省略可のまま)。Explorer は `search_in_folder` もイベント名も知らない(AC-55-24 のまま)
 * - `.explorer { … }` に `border-right` を書かない(罫線は Sidebar の 1 本)
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - `goUp` を export(ページに移さない)にしたのは、要件#71 契約3 の失敗の知らせと root の不変を部品のテストで判定し続けるため。
 *   `open-failure.wiring` の AC-71-3 は ↑ のクリックの代わりに `goUp()` を直接呼ぶ形に改めた(2026-12-06 由谷承認 (ar))
 *
 * 実装前は赤(見出し行がある・`goUp` が export されていない・`.explorer` に `border-right` がある)。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';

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
	message: vi.fn(async () => 'Cancel'),
}));

import { invoke } from '$lib/ipc';
import { confirmDiscardEdits } from '$lib/edit-guard';
import Explorer from './Explorer.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import {
	EXPLORER_PATH,
	markupOf,
	ruleBodiesFor,
	styleOf,
	visibleBorderDeclarations,
	withoutComments,
} from '$lib/layout/panel-actions-scan.testkit';

const invokeMock = vi.mocked(invoke);
const confirmMock = vi.mocked(confirmDiscardEdits);

const ROOT = 'file:///Users/x/notes';
const PARENT = 'file:///Users/x';
/** 親の無い root(`parentUri` が null)。 */
const TOP = 'file:///Users';
const FILE = 'file:///Users/x/notes/plan.md';
const DIR = 'file:///Users/x/notes/sub';
const WIDTH = 260;

const entries: Entry[] = [
	{ uri: FILE, name: 'plan.md', kind: 'file' },
	{ uri: DIR, name: 'sub', kind: 'dir' },
];

/** Explorer が export する関数(ページは `bind:this` で受けて見出しの ↑ から呼ぶ)。 */
type ExplorerExports = { goUp: () => Promise<void> };

function installInvoke() {
	invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
		if (cmd === 'set_root') return { root_uri: args?.uri, entries: [], document_retained: false };
		return null;
	});
}

function mountExplorer(root = ROOT, explorerZoom?: number) {
	const props: Record<string, unknown> = {
		root,
		entries,
		selectedUri: undefined,
		width: WIDTH,
		onDuplicateWindow: vi.fn(),
		onOpenInNewWindow: vi.fn(),
	};
	if (explorerZoom !== undefined) props.explorerZoom = explorerZoom;
	const result = render(Explorer, { props: props as never });
	const aside = result.container.querySelector('aside.explorer');
	const nav = result.container.querySelector('nav.explorer-list');
	if (!(aside instanceof HTMLElement) || !(nav instanceof HTMLElement)) {
		throw new Error('Explorer must render aside.explorer > nav.explorer-list');
	}
	return { ...result, aside, nav, exports: result.component as unknown as ExplorerExports };
}

const flushAsync = () => new Promise<void>((r) => setTimeout(r, 0));
const callsOf = (cmd: string) => invokeMock.mock.calls.filter((c) => c[0] === cmd);

beforeEach(() => {
	installInvoke();
	windowState.applyRoot(ROOT, entries, false);
	windowState.setExpandedDirs([]);
});

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// (an) 見出し行が無い
// ---------------------------------------------------------------------------

describe('要件92 #889 (an): Explorer の中に見出し行が無い(aside.explorer の中身は nav.explorer-list だけ)', () => {
	it('.explorer-header / .explorer-title が無く、aside.explorer の要素の子は nav.explorer-list の 1 つだけ', () => {
		const { aside, nav } = mountExplorer();
		expect(aside.querySelector('.explorer-header')).toBeNull();
		expect(aside.querySelector('.explorer-title')).toBeNull();
		expect([...aside.children]).toEqual([nav]);
	});

	it('⌕ / ↑ のボタン(aria-label Find in Folder / Go to Parent Folder)が部品の中に無く、nav の外に <button> が無い', () => {
		const { aside, nav } = mountExplorer();
		expect(aside.querySelector('button[aria-label="Find in Folder"]')).toBeNull();
		expect(aside.querySelector('button[aria-label="Go to Parent Folder"]')).toBeNull();
		expect(aside.querySelector('[title="Find in Folder"], [title="Go to Parent Folder"]')).toBeNull();
		const outside = [...aside.querySelectorAll('button')].filter((b) => !nav.contains(b));
		expect(outside, 'no buttons outside the tree').toHaveLength(0);
	});

	it('「Explorer」の文字が部品の中に無い(nav の外の文字は空。見出しはパネル EXPLORER が持つ)', () => {
		const { aside, nav } = mountExplorer();
		const outsideText = [...aside.childNodes]
			.filter((n) => n !== nav)
			.map((n) => n.textContent ?? '')
			.join('')
			.trim();
		expect(outsideText).toBe('');
		expect(aside.querySelector('h1, h2, h3, header'), 'no heading element of its own').toBeNull();
	});

	it('Explorer.svelte の markup に explorer-header / explorer-title / Go to Parent Folder / Find in Folder が無い', () => {
		const markup = withoutComments(markupOf(readFileSync(EXPLORER_PATH, 'utf-8')));
		for (const token of ['explorer-header', 'explorer-title', 'Go to Parent Folder', 'Find in Folder', 'up-button', 'find-button']) {
			expect(markup, `Explorer.svelte markup must not contain "${token}"`).not.toContain(token);
		}
	});

	it('今のまま: data-zoom-region="explorer"・inline の width・explorerZoom=150 は nav にだけ zoom', () => {
		const { aside, nav } = mountExplorer(ROOT, 150);
		expect(aside.getAttribute('data-zoom-region')).toBe('explorer');
		expect(aside.style.width).toBe(`${WIDTH}px`);
		expect(nav.style.getPropertyValue('zoom')).toBe('150%');
		expect(aside.style.getPropertyValue('zoom')).toBe('');
	});
});

// ---------------------------------------------------------------------------
// (an) ↑ の動きは export した goUp()
// ---------------------------------------------------------------------------

describe('要件92 #889 (an): Explorer は goUp() を export し、動きは今のまま(set_root(parent) → applyRoot・確認は聞かない)', () => {
	it('goUp は関数として export されている', () => {
		const { exports } = mountExplorer();
		expect(typeof exports.goUp).toBe('function');
	});

	it('親があるとき: invoke("set_root", { uri: parent }) が 1 回・root が親に変わる・confirmDiscardEdits は呼ばない', async () => {
		const { exports } = mountExplorer();
		await exports.goUp();
		await flushAsync();

		expect(callsOf('set_root')).toHaveLength(1);
		expect(callsOf('set_root')[0]?.[1]).toEqual({ uri: PARENT });
		expect(windowState.root).toBe(PARENT);
		expect(confirmMock).not.toHaveBeenCalled();
	});

	it('親が無いとき(root が file:///Users): 何もしない(set_root を呼ばず root もそのまま・例外も出ない)', async () => {
		windowState.applyRoot(TOP, entries, false);
		const { exports } = mountExplorer(TOP);
		await expect(exports.goUp()).resolves.toBeUndefined();
		await flushAsync();

		expect(callsOf('set_root')).toHaveLength(0);
		expect(windowState.root).toBe(TOP);
	});
});

// ---------------------------------------------------------------------------
// (aq) 罫線
// ---------------------------------------------------------------------------

describe('要件92 #889 (aq): Explorer.svelte の .explorer に罫線が無い(罫線は Sidebar の 1 本だけ)', () => {
	it('.explorer の規則に border / border-right / border-left / border-inline* が無い', () => {
		const bodies = ruleBodiesFor(styleOf(EXPLORER_PATH), '.explorer');
		expect(bodies.length, 'the .explorer rule exists').toBeGreaterThan(0);
		expect(visibleBorderDeclarations(bodies).map((d) => `${d.prop}: ${d.value}`)).toEqual([]);
	});

	it('aside.explorer の inline style に border が無い', () => {
		const { aside } = mountExplorer();
		expect(aside.getAttribute('style') ?? '').not.toMatch(/border/);
	});
});
