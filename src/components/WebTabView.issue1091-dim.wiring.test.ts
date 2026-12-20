/**
 * Issue #1091 の 6(要件119 の試用で出た改良。2026-12-20 由谷が案A を選んだ)の受け入れテスト — Web のタブがフォーカスしていない
 * グループにあるとき、ツールバーとページを一緒に薄くする(本文と同じ濃さ)。component プロジェクト・`WebTabView.svelte` を JSDOM に
 * マウントする(WebTabView.wiring.test.ts と同じ家風)。
 *
 * ツールバーなど枠の DOM は MainArea の `.kept-panel` の濃さで薄くなる(MainArea.req119-pane-borders.wiring.test.ts)。ページの本体は
 * 子の Web ビュー(HTML の上に描く別の窓)なので CSS の濃さが効かない。そこで WebTabView が子の Web ビューの濃さを Rust へ渡す
 * (ネイティブのビューの濃さで薄くする=src-tauri/tests/acceptance_issue1091.rs)。
 *
 * ## 実装が満たす口(test-writer 2026-12-20)
 * - props に `dimmed?: boolean`(そのタブのグループが薄くされている=グループが 2 つ以上・フォーカスしていない。既定 false)。
 *   ページは MainArea の kept の snippet の 3 つ目の引数をそのまま渡す(src/lib/web-tab/page-wiring.issue1091.acceptance.test.ts)
 * - 子の Web ビューができたあと(`web_tab_create` が label を返したあと)、`dimmed` のとき、引数に `{ label, opacity }`
 *   (`opacity` は数)を持つ invoke で、本文と同じ濃さ= 今のテーマのトークン `--opacity-pane-dimmed` の値(明るいテーマ 0.62・
 *   暗いテーマ 0.75。利用者のテーマが値を変えればその値)を渡す。`dimmed` でなくなったら `opacity: 1` を渡す。
 *   どの command に載せるかは実装の自由(新しい command を足さないことは今の守りのテストが見る)
 * - `dimmed` のまま見え方(モード=`<html data-theme>` の付け外し・テーマ・OS の外観)が変わったら、新しい値を渡し直す
 *   (`$lib/theme` の `observeAppearance` と同じ 3 つの経路。このテストはモードの付け外しで見る)
 * - WebTabView の `<style>` は自分で濃さ(opacity)を持たない(ツールバーは `.kept-panel` の濃さで薄くなるので、重ねると二重に薄くなる)
 *
 * 判定: invoke の呼び出しのうち、引数の `label` がこのタブ(`web-7`)で `opacity` が数のものを順に見る。最後の値が今の濃さ。
 * テーマの値は生成物 src/styles/theme.css をそのまま `<style>` で入れて決める(JSDOM は `@media` の中の規則を当てないので、
 * 明るいテーマ= `data-theme="light"`・暗いテーマ= `data-theme="dark"` で見る。OS に合わせる暗い側は E2E と MainArea のテストが見る)。
 *
 * 赤の源(実装の前): `dimmed` を受け取らず、`opacity` を渡す invoke が無い。theme.css に `--opacity-pane-dimmed` が無い。
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - 濃さの値は WebTabView が CSS のトークンから読む形にした(ツールバー= CSS と同じ値の正本 1 か所。JS に 0.62・0.75 を書かない)。
 *   利用者のテーマで値を変えた場合もそろうことを、上書きの `<style>` で見る
 * - 見えていない(visible=false)ときに送るか・送る回数は縛らない。見るのは「最後に送った値」
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';
import { tick, type Component } from 'svelte';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Handler = (e: { payload: unknown }) => void;
const handlers = new Map<string, Handler[]>();
const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
	if (cmd === 'web_tab_create') return { label: 'web-7', url: String(args?.url ?? '') };
	if (cmd === 'web_tab_navigate') return String(args?.input ?? '');
	if (cmd === 'web_tab_reset_window') return 0;
	if (cmd === 'web_tab_local_file') return null;
	return null;
});

vi.mock('$lib/ipc', () => ({ invoke: (cmd: string, args?: Record<string, unknown>) => invokeMock(cmd, args) }));
vi.mock('$lib/events', () => ({
	listen: async (event: string, handler: Handler) => {
		const list = handlers.get(event) ?? [];
		list.push(handler);
		handlers.set(event, list);
		return () => {
			handlers.set(
				event,
				(handlers.get(event) ?? []).filter((h) => h !== handler)
			);
		};
	}
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => undefined) }));

import WebTabView from './WebTabView.svelte';

class ImmediateResizeObserver {
	#callback: (entries: { target: Element }[], observer: unknown) => void;
	constructor(callback: (entries: { target: Element }[], observer: unknown) => void) {
		this.#callback = callback;
	}
	observe(target: Element): void {
		queueMicrotask(() => this.#callback([{ target }], this));
	}
	unobserve(): void {}
	disconnect(): void {}
}

const URL0 = 'https://github.com/o/r';
const LABEL = 'web-7';
const THEME_CSS = readFileSync(resolve(__dirname, '../styles/theme.css'), 'utf-8');
const WEBTABVIEW_FILE = resolve(__dirname, 'WebTabView.svelte');

async function settle(rounds = 6) {
	for (let i = 0; i < rounds; i += 1) {
		await tick();
		await new Promise((r) => setTimeout(r, 0));
	}
}

/** 生成物 theme.css を入れる(明るい・暗いは `<html data-theme>` で選ぶ)。 */
function installTheme(extra = ''): void {
	const style = document.createElement('style');
	style.setAttribute('data-test-theme', '');
	style.textContent = THEME_CSS + extra;
	document.head.append(style);
}

function setMode(mode: 'light' | 'dark'): void {
	document.documentElement.setAttribute('data-theme', mode);
}

/** このタブの label で opacity(数)を持つ invoke の値(呼ばれた順)。 */
function opacitiesSent(): number[] {
	return invokeMock.mock.calls
		.map(([, args]) => args)
		.filter((a): a is Record<string, unknown> => !!a && a.label === LABEL && typeof a.opacity === 'number')
		.map((a) => a.opacity as number);
}
const lastOpacity = () => opacitiesSent().at(-1);

async function mountTab(dimmed: boolean) {
	const utils = render(WebTabView as unknown as Component<Record<string, unknown>>, {
		props: { url: URL0, active: true, visible: true, zoom: 100, root: 'file:///Users/x/repo', dimmed },
	});
	await settle();
	expect(invokeMock.mock.calls.some(([cmd]) => cmd === 'web_tab_create'), 'web_tab_create was invoked').toBe(true);
	return utils;
}

beforeEach(() => {
	handlers.clear();
	invokeMock.mockClear();
	vi.stubGlobal('ResizeObserver', ImmediateResizeObserver);
	vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	for (const s of document.head.querySelectorAll('style[data-test-theme]')) s.remove();
	document.documentElement.removeAttribute('data-theme');
});

describe('前提: 生成物 theme.css を入れると、フォーカスしていないグループの濃さのトークンが明るい・暗いで読める', () => {
	it('--opacity-pane-dimmed: 明るい 0.62・暗い 0.75(Issue #1091 の 4)', () => {
		installTheme();
		setMode('light');
		expect(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--opacity-pane-dimmed'))).toBeCloseTo(0.62, 3);
		setMode('dark');
		expect(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--opacity-pane-dimmed'))).toBeCloseTo(0.75, 3);
	});
});

describe('Issue #1091 の 6: フォーカスしていないグループの Web のタブは、ページ(子の Web ビュー)も本文と同じ濃さで薄くする', () => {
	for (const [mode, want] of [
		['light', 0.62],
		['dark', 0.75],
	] as const) {
		it(`${mode}: dimmed で開くと、子の Web ビューに opacity ${want} を渡す`, async () => {
			installTheme();
			setMode(mode);
			await mountTab(true);
			expect(opacitiesSent().length, 'an invoke carrying { label, opacity } was sent').toBeGreaterThan(0);
			expect(lastOpacity()).toBeCloseTo(want, 3);
		});
	}

	it('dimmed でなく開くと、子の Web ビューを薄くしない(1 より小さい opacity を送らない)', async () => {
		installTheme();
		setMode('light');
		await mountTab(false);
		expect(opacitiesSent().filter((o) => o < 1), 'no dimming opacity for a tab in the focused group').toEqual([]);
	});

	it('light: dimmed → dimmed でない(フォーカスが来た)で opacity 1 に戻し、また dimmed で 0.62', async () => {
		installTheme();
		setMode('light');
		const { rerender } = await mountTab(true);
		expect(lastOpacity()).toBeCloseTo(0.62, 3);
		await rerender({ dimmed: false });
		await settle();
		expect(lastOpacity(), 'back to full opacity').toBe(1);
		await rerender({ dimmed: true });
		await settle();
		expect(lastOpacity()).toBeCloseTo(0.62, 3);
	});

	it('dark: dimmed でなく開いてから dimmed になると 0.75', async () => {
		installTheme();
		setMode('dark');
		const { rerender } = await mountTab(false);
		await rerender({ dimmed: true });
		await settle();
		expect(lastOpacity()).toBeCloseTo(0.75, 3);
	});

	it('dimmed のままモードが明るい → 暗いに変わると、0.62 から 0.75 に渡し直す(暗い → 明るいで 0.62 に戻す)', async () => {
		installTheme();
		setMode('light');
		await mountTab(true);
		expect(lastOpacity()).toBeCloseTo(0.62, 3);
		setMode('dark');
		await settle();
		expect(lastOpacity(), 'after the mode changed to dark').toBeCloseTo(0.75, 3);
		setMode('light');
		await settle();
		expect(lastOpacity(), 'after the mode changed back to light').toBeCloseTo(0.62, 3);
	});

	it('値はトークンから読む: 利用者のテーマが --opacity-pane-dimmed を 0.5 にしていれば 0.5 を渡す(本文と同じ値)', async () => {
		installTheme(':root, :root[data-theme="dark"] { --opacity-pane-dimmed: 0.5; }');
		setMode('light');
		await mountTab(true);
		expect(lastOpacity()).toBeCloseTo(0.5, 3);
	});

	it('WebTabView の <style> は自分で濃さ(opacity)を持たない(ツールバーは .kept-panel の濃さで薄くなる。二重に薄くしない)', () => {
		const src = readFileSync(WEBTABVIEW_FILE, 'utf-8');
		const style = src.match(/^<style[^>]*>([\s\S]*?)^<\/style>/m)?.[1] ?? '';
		expect(style.length, 'WebTabView.svelte has a <style>').toBeGreaterThan(0);
		const css = style.replace(/\/\*[\s\S]*?\*\//g, '');
		expect(/(^|[;{\s])opacity\s*:/.test(css), 'no opacity declaration in WebTabView.svelte').toBe(false);
		expect(css.includes('--opacity-pane-dimmed'), 'the token is not used in its own CSS').toBe(false);
	});
});
