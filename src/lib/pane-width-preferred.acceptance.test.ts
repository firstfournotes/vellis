/**
 * 要件#9 追補a の受け入れテスト(docs/requirements/req-09.md「追補a(2026-10-25・Issue #381)」)
 * — 窓を縮めてから広げ直したら、サイド領域の幅は利用者が選んだ幅へ戻る
 *
 * 要件92 第1段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」)。
 * Explorer の幅は Left Sidebar の幅になり(要件92 契約6 の 2・要件9 への波及)、`+page.svelte` の `explorerWidth` /
 * `handleWindowResize` / `clampPaneWidth` の配線は無くなった。追補a の契約(保存値=利用者が選んだ幅・表示中の幅=それを今の
 * 窓で収めたもの・窓のリサイズでは選んだ幅を書き換えない)は、配置の純関数(`$lib/layout/side-layout`)と保存
 * (`$lib/layout/persist`)に移して固定する:
 *
 * - 保存値の幅は窓の幅で丸めない(`parseSideLayout` は 200 未満だけ 200 に。400 を 400 のまま読む=契約 1-2)
 * - 表示中の幅は `fitSideWidths`(窓の 40 %・中央 400 px)で**毎回**選んだ幅から決める。入力(選んだ幅)は変えない
 * - 窓を縮めて(600 px)広げ直す(1600 px)と、表示は 240 → 400 に戻る。保存値は 400 のまま(`saveSideLayout` は呼ばれない)
 * - `+page.svelte`(ソース走査): 窓の `resize` の受け口で `saveSideLayout(` を呼ばない。`loadSideLayout(` に `innerWidth` を渡さない
 *
 * 判定しないもの: 実機のドラッグ・ウインドウのリサイズそのもの → E2E(`bundle736-left-pane-gate.e2e.ts` gate 9a)
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { panelRegistry } from './layout/panel-registry';
import { MIN_SIDE_WIDTH, defaultSideLayout, fitSideWidths, setSideWidth } from './layout/side-layout';
import { SIDE_LAYOUT_STORAGE_KEY, loadSideLayout, parseSideLayout, saveSideLayout, serializeSideLayout } from './layout/persist';

const REGISTRY = panelRegistry(() => true);
const PAGE_PATH = resolve(__dirname, '../routes/+page.svelte');

/** 行コメント・ブロックコメント・HTML コメントを落とす。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

beforeEach(() => {
	localStorage.clear();
});

afterEach(() => {
	localStorage.clear();
	vi.restoreAllMocks();
});

describe('AC-9-追a (a)(b): 選んだ幅は保存値そのもの(窓で丸めない)。表示中の幅は毎回そこから決める', () => {
	test('400 を保存して読むと 400(窓の幅は読みに関わらない)', () => {
		const chosen = setSideWidth(defaultSideLayout(REGISTRY), 'left', 400);
		expect(parseSideLayout(serializeSideLayout(chosen), REGISTRY).sides.left.width).toBe(400);
		saveSideLayout(chosen);
		expect(loadSideLayout(REGISTRY).sides.left.width).toBe(400);
	});

	test('窓 1600 → 表示 400。窓 600 → 表示 240(40 %)。窓 1600 に戻す → 表示 400。選んだ幅(入力)は 400 のまま', () => {
		const chosen = setSideWidth(defaultSideLayout(REGISTRY), 'left', 400);
		const show = (windowWidth: number) =>
			fitSideWidths({
				windowWidth,
				left: { width: chosen.sides.left.width, shown: true },
				right: { width: chosen.sides.right.width, shown: false },
				lastResized: 'left',
			}).left;
		expect(show(1600)).toBe(400);
		expect(show(600)).toBe(240);
		expect(show(1600)).toBe(400);
		expect(chosen.sides.left.width, 'the chosen width is not overwritten by the clamp').toBe(400);
	});

	test('窄い窓で起動しても保存値は縮まない(load は窓を知らない・下限だけ)', () => {
		saveSideLayout(setSideWidth(defaultSideLayout(REGISTRY), 'left', 640));
		expect(loadSideLayout(REGISTRY).sides.left.width).toBe(640);
		saveSideLayout(setSideWidth(defaultSideLayout(REGISTRY), 'left', 50));
		expect(loadSideLayout(REGISTRY).sides.left.width).toBe(MIN_SIDE_WIDTH);
	});
});

describe('AC-9-追a (c): 窓のリサイズでは保存しない(ソース走査=+page.svelte)', () => {
	const page = () => withoutComments(readFileSync(PAGE_PATH, 'utf-8'));

	test("'resize' の受け口の中で saveSideLayout( / localStorage / setItem( を呼ばない", () => {
		const src = page();
		const at = src.search(/addEventListener\(\s*'resize'\s*,\s*([A-Za-z_$][\w$]*)/);
		expect(at, "+page.svelte listens to the window 'resize' (to fit the side widths to the window)").toBeGreaterThanOrEqual(0);
		const handlerName = /addEventListener\(\s*'resize'\s*,\s*([A-Za-z_$][\w$]*)/.exec(src.slice(at))![1]!;
		// ハンドラの定義(const X = () => {…} / function X() {…})の本体を切り出す。
		const def = src.search(new RegExp(`(const|let|function)\\s+${handlerName}\\b`));
		expect(def, `the resize handler ${handlerName} is defined in +page.svelte`).toBeGreaterThanOrEqual(0);
		const open = src.indexOf('{', def);
		let depth = 0;
		let end = -1;
		for (let i = open; i < src.length; i++) {
			if (src[i] === '{') depth++;
			else if (src[i] === '}' && --depth === 0) {
				end = i;
				break;
			}
		}
		const body = src.slice(open, end + 1);
		expect(body).not.toMatch(/\bsaveSideLayout\(/);
		expect(body).not.toMatch(/localStorage|setItem\(/);
	});

	test('loadSideLayout( の引数に innerWidth を渡さない(保存値は窓で丸めない=契約 1-2)', () => {
		const src = page();
		const calls = [...src.matchAll(/loadSideLayout\(([^)]*)\)/g)].map((m) => m[1]!);
		expect(calls.length).toBeGreaterThanOrEqual(1);
		for (const args of calls) expect(args).not.toMatch(/innerWidth/);
	});

	test('保存キーは vellis.side-layout(今の vellis.explorer-width は初回の移し替えに読むだけ)', () => {
		expect(SIDE_LAYOUT_STORAGE_KEY).toBe('vellis.side-layout');
	});
});
