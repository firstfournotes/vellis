/**
 * 要件#64 追補g の受け入れテスト(docs/requirements/req-64.md「追補g(2026-10-25・Issue #589)」)
 * — 高さのドラッグ中は窓全体に ns-resize のカーソル
 *
 * **要件92 第1段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」・要件64 への波及)**:
 * Recent Files はパネルになり(要件92 契約3・5)、高さのドラッグはサイド領域の部品(`src/components/layout/Sidebar.svelte`)の
 * つかみ所の持ち場になった。追補g の契約(ドラッグの始まりと終わりを親に知らせ、ページが窓全体のカーソルを固定する)は、
 * `Sidebar` の prop `onDragChange` と `+page.svelte` の `.app.resizing-panel` で判定する(`.app.resizing-recent-files` は無くなる)。
 * (component プロジェクト・`layout/__fixtures__/SidebarHarness.svelte` を JSDOM にマウントする。`+page.svelte` はソース走査)
 *
 * ## 配線に求める契約(追補g 1〜3 の読み替え。implementer はこれに従う)
 * - `Sidebar.svelte` は省略できる prop **`onDragChange?: (dragging: boolean) => void`** を持ち、つかみ所のドラッグが始まったとき
 *   (3px 以上動いた最初の pointermove)に `true` で 1 回、終わったとき(pointerup / pointercancel)に `false` で 1 回呼ぶ。
 *   押しただけ・3px 未満で離したクリックでは呼ばない。ドラッグの最中に部品が消えたら(unmount)`false` が 1 回来る
 * - `+page.svelte` は `<Sidebar … onDragChange={…}>` で受けて(左右どちらの Sidebar も)`.app` に `class:resizing-panel` を付け外しし、
 *   `<style>` に `.app.resizing-panel`(とその子孫 ` *` / ` :global(*)`)へ `cursor: ns-resize` と `user-select: none` を当てる規則を
 *   書く(`.app.resizing-pane` と同じ形)。`resizing-recent-files` は無い
 * - 不変: `.app.resizing-pane`(要件9 の幅の仕切り=`SideDivider` のドラッグ)は残る
 *
 * ## 判定(AC-64-追g)
 * - (a) Sidebar: つかみ所で 3px 以上動かすと `onDragChange(true)` が 1 回、離すと `false` が 1 回。動かさずに離した(0px・2px)クリック
 *   では呼ばれない。pointercancel でも `false` で 1 回。省略しても落ちない。ドラッグの最中の unmount で `false` が 1 回
 * - (b) `+page.svelte`(ソース走査): `<Sidebar` に `onDragChange`・`.app` に `class:resizing-panel`・`<style>` に `.app.resizing-panel` の
 *   `cursor: ns-resize`・`user-select: none`・子孫の規則(` *` か ` :global(*)`)。`resizing-recent-files` は無い
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => null) }));

import SidebarHarness from './layout/__fixtures__/SidebarHarness.svelte';
import { panelRegistry } from '$lib/layout/panel-registry';
import { defaultSideLayout, type SideLayout } from '$lib/layout/side-layout';

const REGISTRY = panelRegistry(() => true);

/** 契約の名前(追補g 1・2 の読み替え)。 */
const PROP_NAME = 'onDragChange';
const APP_CLASS = 'resizing-panel';

// JSDOM は pointer capture を実装していない。
const elementProto = Element.prototype as unknown as Record<string, unknown>;
if (typeof elementProto.setPointerCapture !== 'function') {
	elementProto.setPointerCapture = () => {};
	elementProto.releasePointerCapture = () => {};
	elementProto.hasPointerCapture = () => false;
}

/** Sidebar(左・既定の配置)をマウントする。`onDragChange` を渡さなければ prop を省く(省略できることの判定)。 */
function mount(onDragChange?: (dragging: boolean) => void) {
	const onLayoutChange = vi.fn<(next: SideLayout) => void>();
	const props: Record<string, unknown> = { side: 'left', layout: defaultSideLayout(REGISTRY), panels: REGISTRY, width: 250, onLayoutChange };
	if (onDragChange) props[PROP_NAME] = onDragChange;
	const utils = render(SidebarHarness, { props: props as never });
	return { onLayoutChange, ...utils };
}

const header = (id: string) => screen.getByTestId(`panel-header-${id}`) as HTMLElement;
const sash = () => screen.getByTestId('panel-sash-recent-files') as HTMLElement;
const expanded = (id: string) => header(id).getAttribute('aria-expanded');

type PointerType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

function pointer(el: Element, type: PointerType, clientY: number) {
	const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent;
	const init: Record<string, unknown> = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: 20,
		clientY,
		button: 0,
		buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
		pointerId: 1,
		pointerType: 'mouse',
		isPrimary: true,
	};
	el.dispatchEvent(new Ctor(type, init as MouseEventInit));
}

/** 押して(必要なら動かして)離し、ブラウザと同じく click も送る。 */
async function press(el: Element, fromY: number, toY: number = fromY) {
	pointer(el, 'pointerdown', fromY);
	await tick();
	if (toY !== fromY) {
		pointer(el, 'pointermove', toY);
		await tick();
	}
	pointer(el, 'pointerup', toY);
	await tick();
	await fireEvent.click(el, { clientX: 20, clientY: toY });
	await tick();
}

/** `onDragChange` に渡った値の列。 */
const calls = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.map((c) => c[0]);

beforeEach(() => {
	try {
		localStorage.clear();
		sessionStorage.clear();
	} catch {
		// storage が無い環境は無視
	}
});

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// AC-64-追g (a) — ドラッグの始まりと終わりを onDragChange で知らせる
// ---------------------------------------------------------------------------

describe('AC-64-追g (a)(要件92 第1段で改めた): つかみ所のドラッグで onDragChange(true) → 離して onDragChange(false) が各 1 回', () => {
	it('pointerdown だけでは呼ばれず、3px 以上動かすと true で 1 回、続けて動かしても増えず、離すと false で 1 回', async () => {
		const onDragChange = vi.fn();
		mount(onDragChange);
		const el = sash();
		pointer(el, 'pointerdown', 300);
		await tick();
		expect(calls(onDragChange)).toEqual([]);
		pointer(el, 'pointermove', 260);
		await tick();
		expect(calls(onDragChange)).toEqual([true]);
		pointer(el, 'pointermove', 240);
		pointer(el, 'pointermove', 220);
		await tick();
		expect(calls(onDragChange)).toEqual([true]);
		pointer(el, 'pointerup', 220);
		await tick();
		expect(calls(onDragChange)).toEqual([true, false]);
		expect(expanded('explorer')).toBe('true');
		expect(expanded('recent-files')).toBe('true');
	});

	it('pointercancel(取り消し)でも false で 1 回', async () => {
		const onDragChange = vi.fn();
		mount(onDragChange);
		const el = sash();
		pointer(el, 'pointerdown', 300);
		pointer(el, 'pointermove', 260);
		await tick();
		pointer(el, 'pointercancel', 260);
		await tick();
		expect(calls(onDragChange)).toEqual([true, false]);
	});

	it('2 回続けてドラッグすると、それぞれ true / false が 1 回ずつ(状態が残らない)', async () => {
		const onDragChange = vi.fn();
		mount(onDragChange);
		await press(sash(), 300, 260);
		await press(sash(), 300, 340);
		expect(calls(onDragChange)).toEqual([true, false, true, false]);
	});

	it('ドラッグの最中に部品が消えた(unmount)ら false が 1 回来る。ドラッグしていないときの unmount では呼ばれない', async () => {
		const onDragChange = vi.fn();
		const { unmount } = mount(onDragChange);
		const el = sash();
		pointer(el, 'pointerdown', 300);
		pointer(el, 'pointermove', 260);
		await tick();
		expect(calls(onDragChange)).toEqual([true]);
		unmount();
		await tick();
		expect(calls(onDragChange)).toEqual([true, false]);

		const idle = vi.fn();
		const second = mount(idle);
		second.unmount();
		await tick();
		expect(calls(idle)).toEqual([]);
	});
});

describe('AC-64-追g (a)(要件92 第1段で改めた): 動かさずに離した(クリック)では呼ばれない(3px の見分けは不変)', () => {
	it('つかみ所: 0px・2px で離して click まで届いても呼ばれない', async () => {
		const onDragChange = vi.fn();
		mount(onDragChange);
		await press(sash(), 300);
		await press(sash(), 300, 298);
		expect(calls(onDragChange)).toEqual([]);
	});

	it('見出し行のクリック(畳む)では呼ばれない', async () => {
		const onDragChange = vi.fn();
		mount(onDragChange);
		await press(header('recent-files'), 300);
		expect(expanded('recent-files')).toBe('false');
		expect(calls(onDragChange)).toEqual([]);
	});
});

describe('AC-64-追g (a)(要件92 第1段で改めた): onDragChange を省略しても落ちない(省略できる prop)', () => {
	it('prop 無しでつかみ所をドラッグしても例外なく、離した時点で onLayoutChange が呼ばれる', async () => {
		const { onLayoutChange } = mount();
		await press(sash(), 300, 260);
		expect(onLayoutChange).toHaveBeenCalledTimes(1);
	});
});

// ---------------------------------------------------------------------------
// AC-64-追g (b) — +page.svelte の配線(ソース走査)
// ---------------------------------------------------------------------------

const PAGE_PATH = resolve(__dirname, '../routes/+page.svelte');
const pageSource = () => readFileSync(PAGE_PATH, 'utf-8');

type Rule = { selectors: string[]; declarations: string };

/** `<style>…</style>` の中の `selector { declarations }` を順に拾う(コメントは落とす)。 */
function styleRules(source: string, what: string): Rule[] {
	const m = /<style[^>]*>([\s\S]*?)<\/style>/.exec(source);
	expect(m, `${what} has a <style> block`).toBeTruthy();
	const css = (m as RegExpExecArray)[1].replace(/\/\*[\s\S]*?\*\//g, '');
	const out: Rule[] = [];
	const re = /([^{}]+)\{([^{}]*)\}/g;
	let hit: RegExpExecArray | null;
	while ((hit = re.exec(css)) !== null) {
		out.push({
			selectors: hit[1].split(',').map((s) => s.trim()).filter((s) => s.length > 0),
			declarations: hit[2],
		});
	}
	return out;
}

const declares = (declarations: string, property: string, value: string) =>
	new RegExp(`(^|;|\\s)${property}\\s*:\\s*${value}\\s*(!important)?\\s*(;|$)`, 'm').test(declarations);

/** セレクタに `.app.resizing-panel` を含む規則(子孫の列挙 `… *` も含む)。 */
const appResizingRules = (rules: Rule[]) => rules.filter((r) => r.selectors.some((s) => s.includes(`.app.${APP_CLASS}`)));

/** `<Sidebar …>` の開きタグを全部(属性の `{…}` の中の `>` でタグを切らない)。 */
function sidebarTags(src: string): string[] {
	const out: string[] = [];
	for (const m of src.matchAll(/<Sidebar(?=[\s/>])/g)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push(src.slice(start, i + 1));
				break;
			}
		}
	}
	return out;
}

describe('AC-64-追g (b)(要件92 第1段で改めた): +page.svelte の配線(ソース走査)— onDragChange を受けて .app に resizing-panel を付け、窓全体に ns-resize', () => {
	it(`<Sidebar …>(左右とも)に ${PROP_NAME} を渡す`, () => {
		const tags = sidebarTags(pageSource());
		expect(tags.length, '+page.svelte renders <Sidebar twice (left / right)').toBe(2);
		for (const tag of tags) {
			expect(new RegExp(`(^|\\s)${PROP_NAME}\\s*=|(^|\\s)\\{\\s*${PROP_NAME}\\s*\\}`).test(tag), `<Sidebar … ${PROP_NAME}={…}> — the page listens to the drag: ${tag}`).toBe(true);
		}
	});

	it(`.app の開きタグに class:${APP_CLASS} がある(.app.resizing-pane と同じ形)。resizing-recent-files は無い`, () => {
		const source = pageSource();
		const tag = /<div\s[^>]*\bclass="app"[^>]*>/.exec(source);
		expect(tag, '+page.svelte has <div class="app" …>').toBeTruthy();
		const open = (tag as RegExpExecArray)[0];
		expect(open, 'the existing class:resizing-pane stays (requirement 9: the side divider)').toContain('class:resizing-pane');
		expect(open, `<div class="app" … class:${APP_CLASS}={…}>`).toMatch(new RegExp(`class:${APP_CLASS}\\s*=`));
		expect(source).not.toContain('resizing-recent-files');
	});

	it(`<style> に .app.${APP_CLASS} へ cursor: ns-resize を当てる規則がある`, () => {
		const rules = styleRules(pageSource(), '+page.svelte');
		// パーサの自己点検: 既存の .app.resizing-pane の規則(col-resize)が拾えている。
		const pane = rules.filter((r) => r.selectors.some((s) => s.includes('.app.resizing-pane')));
		expect(pane.some((r) => declares(r.declarations, 'cursor', 'col-resize'))).toBe(true);

		const mine = appResizingRules(rules);
		expect(mine.length, `a rule targets .app.${APP_CLASS}`).toBeGreaterThan(0);
		expect(mine.some((r) => declares(r.declarations, 'cursor', 'ns-resize')), `one of the .app.${APP_CLASS} rules declares cursor: ns-resize`).toBe(true);
	});

	it(`<style> に .app.${APP_CLASS} の子孫(\` *\` か \` :global(*)\`)へ cursor: ns-resize を当てる規則がある(「とその子孫」)`, () => {
		const descendant = new RegExp(`\\.app\\.${APP_CLASS}\\s+(?::global\\(\\s*\\*\\s*\\)|\\*)$`);
		const rules = appResizingRules(styleRules(pageSource(), '+page.svelte')).filter((r) => r.selectors.some((s) => descendant.test(s)));
		expect(rules.length, `a rule targets the descendants: \`.app.${APP_CLASS} *\` or \`.app.${APP_CLASS} :global(*)\``).toBeGreaterThan(0);
		expect(rules.some((r) => declares(r.declarations, 'cursor', 'ns-resize')), "the descendant rule declares cursor: ns-resize (it is what beats the rows' cursor: pointer)").toBe(true);
	});

	it(`<style> の .app.${APP_CLASS} に user-select: none もある`, () => {
		const mine = appResizingRules(styleRules(pageSource(), '+page.svelte'));
		expect(mine.some((r) => declares(r.declarations, 'user-select', 'none')), `one of the .app.${APP_CLASS} rules declares user-select: none (as .app.resizing-pane does)`).toBe(true);
	});
});
