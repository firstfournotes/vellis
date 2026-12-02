/**
 * 要件#60 追補e の受け入れテスト(docs/requirements/req-60.md「追補e(2026-10-25・Issue #572)」)
 * — Go to で跳べたらツリーの行へ運ぶ(検索パネルが出ていても)
 *
 * 要件92 第1段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」)。
 * 追補e の「検索パネルを閉じて Explorer に戻してから運ぶ」は、検索パネルが Explorer と**入れ替わっていた**ための手当て
 * だった。要件92 契約3 で Find in Folder は SEARCH パネルになり Explorer と同時に出る(入れ替わらない)ので、Go to は
 * パネルを閉じない(閉じる理由が無い)。残る契約は「跳べたらツリーの行へ運ぶ」と「跳べなかったときはパネルに触れない」:
 *
 * - `runGoTo` は `findInFolderOpen`(無くなった状態)を見ず、SEARCH パネルを隠す(`hidePanel(`・`'find-in-folder'`)ことも
 *   しない。跳べたら `scrollTreeItemIntoView(` で行を見せる(今までどおり)
 * - `revealPath` に渡す手段(open / selectTreeItem / newWindow / notFound / brokenLink)もパネルに触れない
 * - 不変の守り: `handleMenuRecentFiles`(Go ▸ Recent Files)は検索パネルを閉じない(要件92 の +page 走査が「RECENT FILES を
 *   出して reveal()」を見る)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE_PATH = resolve(__dirname, '../routes/+page.svelte');
const page = () => readFileSync(PAGE_PATH, 'utf-8');

/** 行コメント・ブロックコメントを落とす(位置関係の判定をコメントの文字で通さないため)。 */
function stripJsComments(code: string): string {
	return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
}

/**
 * `open` の位置の開き括弧(`(` / `{`)に対応する閉じ括弧までの中身。文字列・テンプレート・
 * コメントの中の括弧は数えない。
 */
function balanced(source: string, open: number): { inner: string; end: number } {
	const openCh = source[open];
	const closeCh = openCh === '(' ? ')' : '}';
	let depth = 0;
	let quote: string | null = null;
	for (let i = open; i < source.length; i++) {
		const ch = source[i];
		if (quote) {
			if (ch === '\\') {
				i++;
				continue;
			}
			if (ch === quote) quote = null;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '/' && source[i + 1] === '/') {
			const nl = source.indexOf('\n', i);
			i = nl === -1 ? source.length : nl;
			continue;
		}
		if (ch === '/' && source[i + 1] === '*') {
			const end = source.indexOf('*/', i + 2);
			i = end === -1 ? source.length : end + 1;
			continue;
		}
		if (ch === openCh) depth++;
		if (ch === closeCh) {
			depth--;
			if (depth === 0) return { inner: source.slice(open + 1, i), end: i };
		}
	}
	return { inner: source.slice(open + 1), end: source.length };
}

/** `function <name>(` の本体(波括弧の中・コメント抜き)。 */
function functionBody(src: string, name: string): string {
	const head = src.indexOf(`function ${name}(`);
	expect(head, `function ${name}( in +page.svelte`).toBeGreaterThanOrEqual(0);
	const paren = src.indexOf('(', head);
	const args = balanced(src, paren);
	const brace = src.indexOf('{', args.end);
	expect(brace, `function ${name}(…) { … }`).toBeGreaterThan(args.end);
	return stripJsComments(balanced(src, brace).inner);
}

const touchesSearchPanel = (code: string) => /\bfindInFolderOpen\b/.test(code) || /\bhidePanel\(\s*[^)]*'find-in-folder'/.test(code) || /setPanelVisible\(\s*[^)]*'find-in-folder'\s*,\s*false/.test(code);

describe('AC-60-追e(要件92 第1段で改めた): runGoTo は跳べたらツリーの行へ運び、SEARCH パネルには触れない', () => {
	test('runGoTo の本体に findInFolderOpen が無く、SEARCH パネルを隠す呼び出しも無い', () => {
		const body = functionBody(page(), 'runGoTo');
		expect(touchesSearchPanel(body), 'runGoTo leaves the SEARCH panel alone (it no longer replaces the Explorer)').toBe(false);
	});

	test('跳べたら scrollTreeItemIntoView( で行を見せる(revealed === null の早期の return の後)', () => {
		const body = functionBody(page(), 'runGoTo');
		const checks = [...body.matchAll(/revealed\s*===\s*null/g)];
		expect(checks.length, 'runGoTo keeps the `revealed === null` early return(s)').toBeGreaterThanOrEqual(1);
		const last = checks[checks.length - 1]!.index ?? 0;
		const scroll = body.indexOf('scrollTreeItemIntoView(', last);
		expect(scroll, 'scrollTreeItemIntoView( follows the last early return').toBeGreaterThan(last);
	});

	test('revealPath の手段(open / selectTreeItem / newWindow / notFound / brokenLink)の中でもパネルに触れない', () => {
		const body = functionBody(page(), 'runGoTo');
		const call = body.indexOf('revealPath(');
		expect(call).toBeGreaterThanOrEqual(0);
		const deps = balanced(body, body.indexOf('(', call)).inner;
		expect(touchesSearchPanel(deps)).toBe(false);
	});
});

// 要件92 第1段で改めた(2026-11-30 由谷承認・周回 2・reviewer P2-2): 追補e の症状(Issue #572=跳んでも行が見えない)は、第1段では
// EXPLORER パネルが隠れている / 畳まれている / 左が畳まれているときに再発する。跳べたときは `revealPanel('explorer')`(出す・畳みを
// 解く・側を開く=`+page.svelte` の `revealPanel`)を呼び、`await tick()` を経てから `scrollTreeItemIntoView(` する。跳べなかったとき
//(`revealed === null` の早期の return より前)は配置に触れない。
describe('AC-60-追e(周回 2・P2-2): 跳べたら EXPLORER パネルを出してから行へ運ぶ', () => {
	test("runGoTo の本体で、最後の早期の return の後に revealPanel('explorer') → await tick() → scrollTreeItemIntoView( の順に並ぶ", () => {
		const body = functionBody(page(), 'runGoTo');
		const checks = [...body.matchAll(/revealed\s*===\s*null/g)];
		const last = checks[checks.length - 1]!.index ?? 0;
		const ret = body.indexOf('return', last) + 'return'.length;
		const reveal = body.indexOf("revealPanel('explorer')", ret);
		expect(reveal, "runGoTo reveals the EXPLORER panel (revealPanel('explorer')) once it could reveal a tree row").toBeGreaterThan(ret);
		const tickAt = body.slice(reveal).search(/\bawait\s+tick\s*\(\s*\)/);
		expect(tickAt, 'an `await tick()` follows the reveal (the panel must be in the DOM before scrolling)').toBeGreaterThanOrEqual(0);
		const scroll = body.indexOf('scrollTreeItemIntoView(', reveal);
		expect(scroll, 'scrollTreeItemIntoView( follows the reveal').toBeGreaterThan(reveal + tickAt);
	});

	test("revealPanel('explorer') は早期の return より前には無い(跳べなかったときは配置に触れない)", () => {
		const body = functionBody(page(), 'runGoTo');
		const checks = [...body.matchAll(/revealed\s*===\s*null/g)];
		const last = checks[checks.length - 1]!.index ?? 0;
		const ret = body.indexOf('return', last);
		expect(body.slice(0, ret)).not.toContain('revealPanel(');
	});

	test("+page.svelte の revealPanel(id) は出す・畳みを解く・側を開く(showPanel / setPanelFolded(…, false) / setSideCollapsed(…, false) か、$lib/layout/side-layout の revealPanel を使う)", () => {
		const src = page();
		const at = src.search(/function\s+revealPanel\s*\(/);
		expect(at, 'function revealPanel( in +page.svelte').toBeGreaterThanOrEqual(0);
		const body = functionBody(src, 'revealPanel');
		// 純関数を使う形: `$lib/layout/side-layout` の `revealPanel` を import(別名でもよい)している。
		const usesPure = /import\s*\{[^}]*\brevealPanel\b[^}]*\}\s*from\s*'\$lib\/layout\/side-layout'/.test(src);
		const spellsItOut = /\bshowPanel\(/.test(body) && /setPanelFolded\([^)]*,\s*false\s*\)/.test(body) && /setSideCollapsed\([^)]*,\s*false\s*\)/.test(body);
		expect(usesPure || spellsItOut, 'revealPanel shows the panel, unfolds it and opens its side').toBe(true);
	});
});

describe('AC-60-追e(不変の読み替え): handleMenuRecentFiles も SEARCH パネルを閉じない(パネルは同時に出る=要件92 契約3)', () => {
	test('handleMenuRecentFiles の本体に findInFolderOpen が無い', () => {
		const body = functionBody(page(), 'handleMenuRecentFiles');
		expect(touchesSearchPanel(body)).toBe(false);
	});
});
