/**
 * 要件92 第4段の受け入れテスト(docs/requirements/req-92.md 契約14 の 1・AC-92-11)— reviewer の照合 P2-1(rv-92-4-report §5)の
 * **+page.svelte の配線**(ソース走査・unit プロジェクト。+page.svelte を JSDOM にマウントする土台が無いので stage3b-review.page-wiring と同じ家風)。
 *
 * 経路: 最大化を解くと `.group[hidden] { display: none }` だった他のグループが再表示されるが、WebKit はスクロール位置を捨てている。
 * store が解けた直後に `setRestoreHandler` の受け口を隠れていたグループの表のタブの id で呼ぶ(workspace.maximize.wiring.test.ts)ので、
 * ページはその受け口で **tick() の後に scrollTop だけ**(`restoreScrollTops`=scroll-restore.stage4.acceptance.test.ts)を当て直す。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-04)
 * - `+page.svelte` は `$lib/layout/scroll-restore` から `restoreScrollTops` を import する
 * - `onMount` で `workspace.setRestoreHandler(<名前付きの関数>)` を登録し、後片付けで `workspace.setRestoreHandler(null)` で外す
 *   (`setLeaveHandler(rememberTabView)` と同じ形)
 * - その関数(`function 名前(tabIds…)` / `async function`)の本文は、`tick()` を待ってから `restoreScrollTops(tabIds, workspace.views…)` を呼ぶ。
 *   Raw Source(`toggleRaw`)・検索(`pendingFolderFind`)・再生位置(`currentTime`)・倍率(`zoomLevel`)・画像の Fit(`imageSizeMode`)・
 *   3D のカメラ(`modelCamera`)・下書き(`stashDraft`)には触らない(面に残っているので当てない=第3段b の shown の枝と同じ範囲)
 *
 * ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
 * - 受け口は名前付きの関数に限る(矢印関数を inline に書くと走査で本文を取れない)。`setLeaveHandler(rememberTabView)` と同じ形なので縛りは軽い
 * - `restoreTabView(id, uri, view, true)` の再利用(reviewer の文「同じ形で」)は、`workspace.activeTabId !== tabId` で抜ける守りがあり
 *   フォーカス中でないタブには使えないので、切り出した `restoreScrollTops` を呼ぶ契約にした
 *
 * ## 実装前の見立て(赤の理由)
 * - `setRestoreHandler` の登録・`restoreScrollTops` の import が無い → 3 件とも赤
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(SRC, rel), 'utf-8');

function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/** `at` 以降の最初の `{` から対応する `}` までの塊。 */
function balancedBlock(src: string, at: number): string {
	const open = src.indexOf('{', at);
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return src.slice(open, i + 1);
		}
	}
	throw new Error('unterminated block');
}

/** `function name(` / `async function name(` の本体。 */
function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	expect(at, `+page.svelte must define function ${name}(`).toBeGreaterThanOrEqual(0);
	return balancedBlock(src, src.indexOf(')', at));
}

const page = () => withoutComments(read('routes/+page.svelte'));

/** `workspace.setRestoreHandler(<ident>)` の ident。 */
function restoreHandlerName(src: string): string {
	const m = src.match(/workspace\.setRestoreHandler\(\s*([A-Za-z_$][\w$]*)\s*\)/);
	expect(m, '+page.svelte registers a named function with workspace.setRestoreHandler(…)').not.toBeNull();
	expect(m![1]).not.toBe('null');
	return m![1];
}

describe('P2-1(契約14 の 1): 最大化を解いたら、隠れていたグループの表の文書に scrollTop を当て直す(ページの配線)', () => {
	test('restoreScrollTops を $lib/layout/scroll-restore から import する', () => {
		expect(page()).toMatch(/import\s*\{[^}]*\brestoreScrollTops\b[^}]*\}\s*from\s*['"]\$lib\/layout\/scroll-restore['"]/);
	});

	test('onMount で workspace.setRestoreHandler(名前付きの関数) を登録し、後片付けで setRestoreHandler(null) で外す', () => {
		const src = page();
		const name = restoreHandlerName(src);
		expect(name).not.toBe('rememberTabView');
		expect(src).toMatch(/workspace\.setRestoreHandler\(\s*null\s*\)/);
		// 登録は onMount の塊の中(setLeaveHandler と同じ場所)。
		const mounts = [...src.matchAll(/onMount\s*\(/g)].map((m) => balancedBlock(src, m.index! + m[0].length));
		expect(mounts.some((b) => b.includes(`setRestoreHandler(${name})`) || new RegExp(`setRestoreHandler\\(\\s*${name}\\s*\\)`).test(b)), 'registered inside an onMount block').toBe(true);
	});

	test('受け口の本文: tick() の後に restoreScrollTops(…, workspace.views…) を呼び、scrollTop 以外(Raw Source・検索・再生位置・倍率・Fit・カメラ・下書き)には触らない', () => {
		const src = page();
		const body = functionBody(src, restoreHandlerName(src));
		expect(body, 'waits for the DOM to re-show the groups').toMatch(/\btick\(\)/);
		expect(body).toMatch(/\brestoreScrollTops\(/);
		expect(body).toMatch(/workspace\.views\b/);
		for (const forbidden of ['toggleRaw', 'pendingFolderFind', 'currentTime', 'zoomLevel', 'imageSizeMode', 'imageSvgViewMode', 'modelCamera', 'stashDraft', 'restoreTabView(']) {
			expect(body, `the restore handler must not touch ${forbidden}`).not.toContain(forbidden);
		}
		// tick() が restoreScrollTops( より前にある(描き直しの後に当てる)。
		expect(body.indexOf('tick()')).toBeLessThan(body.indexOf('restoreScrollTops('));
	});
});
