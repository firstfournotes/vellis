/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 契約14 の 1・AC-92-11)— reviewer の照合 P2-1(rv-92-4-report §5):
 * **最大化を解いたあと、隠れていたグループの表の文書に控えの scrollTop を当て直す DOM の関数**(unit プロジェクト・JSDOM)。
 *
 * 背景: `.group[hidden] { display: none }` で WebKit は scroll offset を捨てる。最大化に入る直前に store が `#onLeave`(ページの
 * `rememberTabView`)で控え(workspace.maximize.wiring.test.ts)、解けたら store の `setRestoreHandler` の受け口(ページ)が tick() の後に
 * この関数で **scrollTop だけ** を当て直す(倍率・Raw Source・検索・再生位置は面に残っているので当てない)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * ```ts
 * // src/lib/layout/scroll-restore.ts(新規・DOM だけに依存。svelte / store / ページは import しない)
 * export function restoreScrollTops(tabIds: readonly TabId[], views: TabViews, root: ParentNode = document): void;
 * ```
 * - 各 `tabId` について `root.querySelector('.tab-panel[data-tab-id="<id>"]')` の中の `article.viewer` に、`viewOf(views, id).scrollTop` が
 *   0 より大きければ `scrollTop` を代入する(ページの `restoreTabView` のスクロールの当て方と同じ)
 * - 控えが無い・0 のタブ、枠(`.tab-panel`)や `article.viewer` が無いタブ(空のタブ・ターミナル・画像)は何もしない(例外を投げない)
 * - 渡していないタブの枠には触らない
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 当て直しをページの中(`restoreTabView` の隣)に書くだけだと走査でしか確かめられないので、DOM の関数を `$lib/layout` に切り出す契約にした。
 *   JSDOM で `scrollTop` の代入が見える(team-lead の指示)。ページ側はこの関数を tick() の後に呼ぶだけ(maximize-restore.page-wiring.acceptance.test.ts)
 * - 観測は要素ごとの `scrollTop` の setter の記録(TabContent.scroll-restore.wiring と同じ家風。JSDOM の素の scrollTop は layout が無く値を持たない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/lib/layout/scroll-restore.ts` が無い → import で全件赤
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rememberView, type TabViews } from './tab-view';
import { restoreScrollTops } from './scroll-restore';

/** scrollTop の代入の記録(要素・値)。 */
let sets: Array<{ el: Element; value: number }> = [];
const stored = new WeakMap<Element, number>();

/** `.main-area > .tab-panel[data-tab-id] > article.viewer` の枠を作る(`viewer=false` なら枠だけ=空のタブ・ターミナル)。 */
function panel(root: HTMLElement, tabId: string, viewer = true): HTMLElement | null {
	const frame = document.createElement('div');
	frame.className = 'tab-panel';
	frame.dataset.tabId = tabId;
	root.appendChild(frame);
	if (!viewer) return null;
	const article = document.createElement('article');
	article.className = 'viewer';
	frame.appendChild(article);
	return article;
}

let main: HTMLElement;

beforeEach(() => {
	sets = [];
	main = document.createElement('div');
	main.className = 'main-area';
	document.body.appendChild(main);
	Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
		configurable: true,
		get(this: Element) {
			return stored.get(this) ?? 0;
		},
		set(this: Element, value: number) {
			stored.set(this, value);
			sets.push({ el: this, value });
		},
	});
});

afterEach(() => {
	Reflect.deleteProperty(HTMLElement.prototype, 'scrollTop');
	document.body.innerHTML = '';
});

describe('restoreScrollTops: 隠れていたグループの表のタブの article.viewer に控えの scrollTop を当てる', () => {
	test('2 つのタブ(控え 120・480)→ それぞれの article.viewer に代入される(他の値は触らない)', () => {
		const a = panel(main, 't1')!;
		const b = panel(main, 't3')!;
		let views: TabViews = {};
		views = rememberView(views, 't1', { scrollTop: 120 });
		views = rememberView(views, 't3', { scrollTop: 480 });

		restoreScrollTops(['t1', 't3'], views, main);

		expect(sets).toEqual([
			{ el: a, value: 120 },
			{ el: b, value: 480 },
		]);
		expect(a.scrollTop).toBe(120);
		expect(b.scrollTop).toBe(480);
	});

	test('控えが無い・0 のタブには代入しない', () => {
		panel(main, 't1');
		panel(main, 't3');
		const views = rememberView({}, 't3', { scrollTop: 0 });

		restoreScrollTops(['t1', 't3'], views, main);

		expect(sets).toEqual([]);
	});

	test('枠が無いタブ・article.viewer が無い枠(空のタブ・ターミナル)は何もしない(例外を投げない)', () => {
		panel(main, 't5', false);
		let views: TabViews = {};
		views = rememberView(views, 't5', { scrollTop: 300 });
		views = rememberView(views, 't9', { scrollTop: 300 });

		expect(() => restoreScrollTops(['t5', 't9'], views, main)).not.toThrow();
		expect(sets).toEqual([]);
	});

	test('渡していないタブの枠には触らない(最大化していたグループの表は当て直さない)', () => {
		const left = panel(main, 't1')!;
		panel(main, 't3');
		let views: TabViews = {};
		views = rememberView(views, 't1', { scrollTop: 50 });
		views = rememberView(views, 't3', { scrollTop: 999 });

		restoreScrollTops(['t1'], views, main);

		expect(sets).toEqual([{ el: left, value: 50 }]);
	});

	test('root を省くと document から探す(ページは document で呼ぶ)', () => {
		const a = panel(main, 't1')!;
		const views = rememberView({}, 't1', { scrollTop: 77 });

		restoreScrollTops(['t1'], views);

		expect(sets).toEqual([{ el: a, value: 77 }]);
	});

	test('モジュールは DOM だけに依存する(svelte・store・ページを import しない)', () => {
		const src = readFileSync(resolve(__dirname, 'scroll-restore.ts'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
		const imports = [...src.matchAll(/^\s*import\b[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
		for (const spec of imports) {
			expect(spec, `scroll-restore.ts must not import ${spec}`).not.toMatch(/^svelte|\/stores\/|\$lib\/ipc|routes\//);
		}
	});
});
