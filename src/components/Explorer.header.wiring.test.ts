/**
 * 要件#55 追補c / 追補c-2 / 追補c-3(2026-09-25・docs/requirements/req-55.md「追補c」「追補c-2」「追補c-3」)— 「Find in Folder」ボタン
 * (component プロジェクト・`Explorer.svelte` と `Icon.svelte` を JSDOM にマウントし、`+page.svelte` はソース走査で固定する)
 *
 * **要件92 #889 で改めた(2026-12-06 由谷承認 (ar))**: ⌕(Find in Folder)と ↑(Go to Parent Folder)は Explorer の中の見出し行から
 * **EXPLORER パネルの見出しの右端**(`+page.svelte` の `Sidebar` の `actions` snippet。RECENT FILES の Clear と同じ所)へ移り、Explorer の
 * 見出し行そのものは無くなった。置き場所の判定だけを読み替え、動き・title・aria-label・虫眼鏡の形(AC-55-32)の判定は弱めていない:
 * - AC-55-23: ⌕ は ↑ の直前(並びは [⌕, ↑])・title / aria-label = `Find in Folder`・中身はインライン SVG の虫眼鏡だけ(文字なし)。
 *   押すと `MENU_FIND_IN_FOLDER_EVENT` の受け口(`handleMenuFindInFolder`)が呼ばれる(ページのボタンが直接呼ぶ=`onFindInFolder` の
 *   prop は経由しない)。Explorer の中には ⌕ も ↑ も見出し行も無い
 * - AC-55-24: ⌕ の onclick は listen が呼ぶのと同じ関数。`Explorer.svelte` は Tauri の検索コマンドもイベント名も知らない
 * - AC-55-32: ⌕ の svg は 20px 角以上・viewBox・`fill="none"`・`stroke="currentColor"`・画像や外部参照なし(`<Icon name="search" size={20}>`
 *   を `Icon.svelte` のマウントで判定)。↑ は `<Icon name="arrow-u">`(⌕ とは別のアイコン)
 *
 * ## 判定しないもの
 * - 見た目(ボタンの外形が ↑ と揃う・虫眼鏡に見えるか)・実際にパネルが開き入力欄にフォーカスが入る流れ → 開発版で確かめる
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));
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

import Explorer from './Explorer.svelte';
import Icon from './Icon.svelte';
import { windowState, type Entry } from '../stores/window-state.svelte';
import { contextMenu } from '../stores/context-menu.svelte';
import { readFileSync } from 'node:fs';
import {
	CJK,
	EXPLORER_PATH,
	actionsBranch,
	buttonsIn,
	markupOf,
	pageSource,
	withoutComments,
	type ScannedButton,
} from '$lib/layout/panel-actions-scan.testkit';

const ROOT = 'file:///Users/x/notes';
const FILE = 'file:///Users/x/notes/plan.md';
const DIR = 'file:///Users/x/notes/sub';
const WIDTH = 260;

const entries: Entry[] = [
	{ uri: FILE, name: 'plan.md', kind: 'file' },
	{ uri: DIR, name: 'sub', kind: 'dir' },
];

const FIND_LABEL = 'Find in Folder';
const UP_LABEL = 'Go to Parent Folder';
/** 追補c-3: SVG の表示サイズは 20px 角(`width="20" height="20"`)。属性値として 20 以上を求める。 */
const MIN_SVG_SIZE = 20;

afterEach(() => {
	contextMenu.close();
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// ページの EXPLORER の見出しの右端(ソース走査)
// ---------------------------------------------------------------------------

const page = pageSource();
const explorerActions = buttonsIn(actionsBranch(page, 'explorer'));

function byLabel(label: string): ScannedButton {
	const found = explorerActions.find((b) => b.attr('aria-label') === label);
	expect(found, `a <button aria-label="${label}"> in the EXPLORER actions of +page.svelte`).toBeTruthy();
	return found as ScannedButton;
}

/** `<Icon name="…" size={n} />` の name と size(size が無ければ Icon の既定 16)。 */
function iconsIn(inner: string): Array<{ name: string; size: number }> {
	return [...inner.matchAll(/<Icon\b([^>]*)\/?>/g)].map((m) => {
		const attrs = m[1]!;
		const name = /name=["']([^"']+)["']/.exec(attrs)?.[1] ?? '';
		const size = /size=\{?\s*(\d+)\s*\}?/.exec(attrs)?.[1];
		return { name, size: size ? Number(size) : 16 };
	});
}

// ---------------------------------------------------------------------------
// AC-55-23 — Find in Folder ボタン(位置・文言・受け口・Explorer の中には無い)
// ---------------------------------------------------------------------------

describe('要件#55 追補c・AC-55-23(要件92 #889 で改めた): EXPLORER の見出しの右端に Find in Folder ボタン — ↑ の直前・title / aria-label・文字なし', () => {
	it('EXPLORER の見出しの右端の <button> は [Find in Folder, Go to Parent Folder] の順(⌕ が ↑ の直前の兄弟=追補c-2)', () => {
		expect(explorerActions.map((b) => b.attr('aria-label'))).toEqual([FIND_LABEL, UP_LABEL]);
	});

	it('⌕ の title / aria-label は Find in Folder・type=button・aria-label は CJK を含まない(英語=要件#51)', () => {
		const find = byLabel(FIND_LABEL);
		expect(find.attr('title')).toBe(FIND_LABEL);
		expect(find.attr('aria-label')).toBe(FIND_LABEL);
		expect(find.attr('type')).toBe('button');
		expect(FIND_LABEL).not.toMatch(CJK);
	});

	it('ラベルはインライン SVG の虫眼鏡だけ: <Icon name="search"> がちょうど 1 つ・文字は無い(追補c-3)', () => {
		const find = byLabel(FIND_LABEL);
		expect(iconsIn(find.inner).map((i) => i.name)).toEqual(['search']);
		expect(find.text, 'no text label next to the svg').toBe('');
	});

	it('↑ は title / aria-label = Go to Parent Folder・中身は <Icon name="arrow-u">(⌕ とは別のアイコン)', () => {
		const up = byLabel(UP_LABEL);
		expect(up.attr('title')).toBe(UP_LABEL);
		expect(iconsIn(up.inner).map((i) => i.name)).toEqual(['arrow-u']);
		expect(up.text).toBe('');
	});

	it('Explorer の中には ⌕ も ↑ も見出し行も無い(aside.explorer の子は nav.explorer-list だけ・zoom は nav にだけ)', () => {
		windowState.applyRoot(ROOT, entries, false);
		const { container } = render(Explorer, {
			props: {
				root: ROOT,
				entries,
				selectedUri: undefined,
				width: WIDTH,
				explorerZoom: 150,
				onDuplicateWindow: vi.fn(),
				onOpenInNewWindow: vi.fn(),
			} as never,
		});
		const aside = container.querySelector('aside.explorer') as HTMLElement;
		const nav = container.querySelector('nav.explorer-list') as HTMLElement;
		expect(aside).toBeTruthy();
		expect(nav).toBeTruthy();
		expect([...aside.children]).toEqual([nav]);
		expect(aside.querySelector('.explorer-header, .explorer-title')).toBeNull();
		expect(aside.querySelector(`button[aria-label="${FIND_LABEL}"], button[aria-label="${UP_LABEL}"]`)).toBeNull();
		expect(nav.style.getPropertyValue('zoom')).toBe('150%');
		expect(aside.style.getPropertyValue('zoom')).toBe('');
		expect(aside.getAttribute('data-zoom-region')).toBe('explorer');
		expect(aside.getAttribute('style')).toContain(`width: ${WIDTH}px`);
	});
});

// ---------------------------------------------------------------------------
// AC-55-24(ソース走査)— ⌕ はメニューと同じ受け口を呼ぶ
// ---------------------------------------------------------------------------

describe('要件#55 追補c・AC-55-24(ソース走査・要件92 #889 で改めた): ⌕ の onclick は MENU_FIND_IN_FOLDER_EVENT の受け口と同じ関数', () => {
	it('listen(MENU_FIND_IN_FOLDER_EVENT, () => <fn>()) の <fn> を ⌕ の onclick が呼ぶ', () => {
		const listenMatch = /listen\(\s*MENU_FIND_IN_FOLDER_EVENT\s*,\s*\(\)\s*=>\s*\{?\s*(?:void\s+)?(\w+)\(/.exec(page);
		expect(listenMatch, 'listen(MENU_FIND_IN_FOLDER_EVENT, () => <fn>()) exists').toBeTruthy();
		const menuHandler = (listenMatch as RegExpExecArray)[1]!;
		const find = byLabel(FIND_LABEL);
		expect(find.attr('onclick') ?? '').toMatch(new RegExp(`\\b${menuHandler}\\s*\\(`));
	});

	it('Explorer.svelte は Tauri の検索コマンドもイベント名も知らない・markup に Find in Folder のボタンが無い', () => {
		const src = readFileSync(EXPLORER_PATH, 'utf-8');
		expect(src).not.toMatch(/search_in_folder/);
		expect(src).not.toMatch(/MENU_FIND_IN_FOLDER_EVENT/);
		expect(src).not.toMatch(/menu_find_in_folder/);
		const markup = withoutComments(markupOf(src));
		expect(markup).not.toContain(FIND_LABEL);
		expect(markup).not.toContain(UP_LABEL);
		expect(markup).not.toContain('explorer-header');
	});
});

// ---------------------------------------------------------------------------
// AC-55-32(追補c-2 → 追補c-3 で更新)— ⌕ の svg は 20px 角以上の線画
// ---------------------------------------------------------------------------

/** 属性値を数値で読む(`20` / `20px` を許す。無い・数にならないときは NaN)。 */
function attrPx(el: Element, name: string): number {
	const raw = el.getAttribute(name);
	if (raw === null) return Number.NaN;
	const m = /^\s*([\d.]+)(?:px)?\s*$/.exec(raw);
	return m ? Number(m[1]) : Number.NaN;
}

/** `el` 自身かその子孫のどれかが `attr="value"` を持つか(`fill` / `stroke` は svg 自身でも path でもよい)。 */
function selfOrDescendantHas(el: Element, attr: string, value: string): boolean {
	if (el.getAttribute(attr) === value) return true;
	return el.querySelector(`[${attr}="${value}"]`) !== null;
}

describe('要件#55 追補c-2/c-3・AC-55-32(要件92 #889 で改めた): ⌕ は <Icon name="search" size>=20>・その svg は 20px 角以上の線画・↑ とは別のアイコン', () => {
	/** ページの ⌕ が使う Icon の size(属性のまま)。 */
	function searchIconSize(): number {
		const icons = iconsIn(byLabel(FIND_LABEL).inner);
		expect(icons.map((i) => i.name)).toEqual(['search']);
		return icons[0]!.size;
	}

	/** ページが書くとおりの `<Icon name="search" size={n} />` を描いた svg。 */
	function renderSearchIcon(): SVGElement {
		const { container } = render(Icon, { props: { name: 'search', size: searchIconSize() } });
		const svg = container.querySelector('svg');
		expect(svg, '<svg> rendered by Icon').toBeTruthy();
		return svg as SVGElement;
	}

	it('⌕ の Icon の size は 20 以上(追補c-3)・↑ の Icon は arrow-u で ⌕ と別', () => {
		expect(searchIconSize()).toBeGreaterThanOrEqual(MIN_SVG_SIZE);
		expect(iconsIn(byLabel(UP_LABEL).inner).map((i) => i.name)).toEqual(['arrow-u']);
	});

	it('⌕ の svg は width / height 属性がともに 20 以上・viewBox がある(追補c-3)', () => {
		const icon = renderSearchIcon();
		expect(attrPx(icon, 'width'), 'svg width attribute (number, >= 20)').toBeGreaterThanOrEqual(MIN_SVG_SIZE);
		expect(attrPx(icon, 'height'), 'svg height attribute (number, >= 20)').toBeGreaterThanOrEqual(MIN_SVG_SIZE);
		expect((icon.getAttribute('viewBox') ?? '').trim(), 'svg viewBox attribute').not.toBe('');
		expect(icon.getAttribute('aria-hidden')).toBe('true');
	});

	it('⌕ の svg は線画: fill="none" と stroke="currentColor" を svg 自身か子要素に持ち、画像や外部参照を使わない(追補c-3)', () => {
		const icon = renderSearchIcon();
		expect(selfOrDescendantHas(icon, 'fill', 'none'), 'fill="none" on svg or a child').toBe(true);
		expect(selfOrDescendantHas(icon, 'stroke', 'currentColor'), 'stroke="currentColor" on svg or a child').toBe(true);
		expect(icon.querySelector('*'), 'svg has at least one drawing child (the <use> of the sprite)').not.toBeNull();
		expect(icon.querySelector('img, image'), 'no raster/external image inside the icon').toBeNull();
		for (const use of icon.querySelectorAll('use')) {
			const href = use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '';
			expect(href, '<use> must not reference an external file').toMatch(/^#/);
		}
	});

	it('ページの sprite に i-search と i-arrow-u の symbol がある(⌕ と ↑ の字形)', () => {
		expect(page).toMatch(/<symbol\s+id="i-search"/);
		expect(page).toMatch(/<symbol\s+id="i-arrow-u"/);
	});
});
