/**
 * 要件99 の受け入れテスト — 窓の配線(+page.svelte。unit プロジェクト・ソースの文字列の走査=html-link.page-wiring.acceptance.test.ts /
 * web-tab/page-wiring.acceptance.test.ts と同じ家風。+page.svelte は大きな runes の部品で、単体でマウントできないため)
 *
 * 見る AC:
 * - **AC-99-4**(HTML の表示): `decideHtmlLink` が `external` を返した URL を、画面が規則 1 で振り分ける
 *   (`openLinkInWebTab(action.url)` が false のときだけ今までどおり `openUrl(action.url)`)
 * - **AC-99-5**(開き方): 窓が `setExternalLinkTarget` で口を登録する。remote = `webRepository` の `webUrl`(無ければ null)・
 *   開く = `openNewWebTab`(今のタブの右隣に作って表に・空のタブなら置き換え=要件93 契約2 の 6)。root を選ぶ画面の間は
 *   `openNewWebTab` が何もしない(その分岐が残っている)
 * - 範囲の外(契約4・前提「Web のタブの中のリンクの移動は要件93 契約4 で別に決まっている」): WebTabView・UpdateBanner は
 *   この口を使わない
 *
 * 右隣に作る・空のタブを置き換える・押した所のタブの中身を変えない、の純粋な部分は、要件93 の既存のテスト
 * `src/lib/layout/web-tab.acceptance.test.ts`(describe「契約2 の 6 newWebTab / updateWebTab」)が持つ。ここでは
 * ターミナルのタブから開く形だけを足す(要件93 のテストは文書のタブからだけを見ている)。
 *
 * 口の名前と形は src/lib/external-link.acceptance.test.ts のヘッダ(test-writer 決定 2026-12-10)。
 *
 * ## 実装前の見立て(赤の理由)
 * +page.svelte に `$lib/external-link` の import も `setExternalLinkTarget(` も `openLinkInWebTab(` も無い → 配線の 4 件が赤。
 * openNewWebTab の root の分岐・WebTabView / UpdateBanner の不使用・ターミナルのタブからの newWebTab は今も緑(守り)。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import { activateTab, activeTab, emptyWorkspace, newTerminalTab, newWebTab, openDocument, tabsOf } from '$lib/layout/tabs';

const REPO_ROOT = resolve(__dirname, '../..');
const PAGE = 'src/routes/+page.svelte';

function read(rel: string): string {
	return readFileSync(resolve(REPO_ROOT, rel), 'utf8');
}
function readOptional(rel: string): string {
	return existsSync(resolve(REPO_ROOT, rel)) ? read(rel) : '';
}

/** コメント(`//`・`/* *\/`・`<!-- -->`)を落とす(`://` は残す素朴な落とし方)。 */
function stripComments(source: string): string {
	return source
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** `{` の位置から、対応する `}` までの中身(文字列とテンプレートを飛ばして数える)。 */
function block(code: string, open: number): string {
	let depth = 0;
	let quote: string | null = null;
	for (let i = open; i < code.length; i++) {
		const c = code[i]!;
		if (quote) {
			if (c === '\\') i++;
			else if (c === quote) quote = null;
			continue;
		}
		if (c === '"' || c === "'" || c === '`') quote = c;
		else if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return code.slice(open + 1, i);
		}
	}
	throw new Error('unbalanced braces');
}

/** `function name(…) { … }`(async も)の中身。 */
function functionBody(code: string, name: string): string {
	const m = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(code);
	if (!m) throw new Error(`function ${name} not found`);
	// 引数の括弧を越えてから本体の `{`(戻り値の型注釈の中の `{` は無い前提=このファイルの関数の形)
	let depth = 0;
	let i = m.index + m[0].length - 1;
	for (; i < code.length; i++) {
		if (code[i] === '(') depth++;
		else if (code[i] === ')') {
			depth--;
			if (depth === 0) break;
		}
	}
	const open = code.indexOf('{', i);
	return block(code, open);
}

/** `name(` の呼び出しの括弧の中(定義と import は除く)。 */
function callArgs(code: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`(?<![\\w$.])${name}\\s*\\(`, 'g');
	for (const m of code.matchAll(re)) {
		const idx = m.index ?? 0;
		const before = code.slice(Math.max(0, idx - 40), idx);
		if (/function\s+$/.test(before) || /\bimport\b[^;]*$/.test(before)) continue;
		let depth = 0;
		let quote: string | null = null;
		const open = idx + m[0].length - 1;
		for (let i = open; i < code.length; i++) {
			const c = code[i]!;
			if (quote) {
				if (c === '\\') i++;
				else if (c === quote) quote = null;
				continue;
			}
			if (c === '"' || c === "'" || c === '`') quote = c;
			else if (c === '(') depth++;
			else if (c === ')') {
				depth--;
				if (depth === 0) {
					out.push(code.slice(open + 1, i));
					break;
				}
			}
		}
	}
	return out;
}

/** `import { … } from 'module'` の名前(`as` の前の名前)。 */
function importedNames(code: string, module: string): string[] {
	const names: string[] = [];
	const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*['"]${module.replace(/[$/]/g, (c) => `\\${c}`)}['"]`, 'g');
	for (const m of code.matchAll(re)) {
		for (const part of m[1]!.split(',')) {
			const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim();
			if (name) names.push(name);
		}
	}
	return names;
}

const page = () => stripComments(read(PAGE));

// ---------------------------------------------------------------------------
// AC-99-5 窓が口を登録する
// ---------------------------------------------------------------------------

describe('AC-99-5 +page.svelte は setExternalLinkTarget で窓の口を登録する(remote=webRepository.webUrl・開く=openNewWebTab)', () => {
	test('setExternalLinkTarget を $lib/external-link から import する', () => {
		expect(importedNames(page(), '$lib/external-link')).toContain('setExternalLinkTarget');
	});

	test('登録の引数は、remote に webRepository の webUrl(無ければ null)を、開くのに openNewWebTab を使う', () => {
		const calls = callArgs(page(), 'setExternalLinkTarget').filter((a) => a.trim() !== 'null');
		expect(calls.length, 'setExternalLinkTarget({ … }) の呼び出しが 1 つ以上').toBeGreaterThanOrEqual(1);
		const arg = calls.join('\n');
		expect(arg, 'remoteWebUrl は webRepository を読む').toMatch(/\bwebRepository\b/);
		expect(arg, 'remoteWebUrl は webUrl を返す').toMatch(/\bwebUrl\b/);
		expect(arg, 'openWebTab は openNewWebTab を通す(右隣・空なら置き換え・root を選ぶ画面の間は開かない)').toMatch(/\bopenNewWebTab\s*\(/);
	});

	test('openNewWebTab は今のまま、root を選ぶ画面の間は何もしない(契約3 の 3)', () => {
		const body = functionBody(page(), 'openNewWebTab');
		expect(body).toMatch(/if\s*\(\s*rootPicker\.open\s*\)\s*return\b/);
		expect(body).toMatch(/\bworkspace\.newWebTab\s*\(/);
		expect(body.search(/rootPicker\.open/), 'root の分岐が newWebTab より前').toBeLessThan(body.search(/workspace\.newWebTab/));
	});
});

// ---------------------------------------------------------------------------
// AC-99-4 HTML の表示の external の URL
// ---------------------------------------------------------------------------

describe('AC-99-4 handleHtmlLinkClicked: external の URL を規則 1 で振り分ける', () => {
	function externalBranch(): string {
		const body = functionBody(page(), 'handleHtmlLinkClicked');
		const m = /if\s*\(\s*action\.kind\s*===\s*['"]external['"]\s*\)\s*\{/.exec(body);
		expect(m, "if (action.kind === 'external') { の枝が今のままあること").not.toBeNull();
		return block(body, m!.index + m![0].length - 1);
	}

	test('openLinkInWebTab を $lib/external-link から import する', () => {
		expect(importedNames(page(), '$lib/external-link')).toContain('openLinkInWebTab');
	});

	test('external の枝は先に openLinkInWebTab(action.url) を呼び、そうでないときだけ openUrl(action.url)', () => {
		const branch = externalBranch();
		const route = branch.search(/\bopenLinkInWebTab\(\s*action\.url\s*\)/);
		const browser = branch.search(/\bopenUrl\(\s*action\.url\s*\)/);
		expect(route, 'openLinkInWebTab(action.url) が external の枝にあること').toBeGreaterThanOrEqual(0);
		expect(browser, 'openUrl(action.url) は残る(既定のブラウザの URL=要件88 のまま)').toBeGreaterThanOrEqual(0);
		expect(route, '振り分けが先').toBeLessThan(browser);
		// openUrl は「Web のタブでない」ときだけ: `if (!openLinkInWebTab(…))` の中か、true のときに return してから。
		const guarded =
			/if\s*\(\s*!\s*openLinkInWebTab\(\s*action\.url\s*\)\s*\)/.test(branch) ||
			/if\s*\(\s*openLinkInWebTab\(\s*action\.url\s*\)\s*\)\s*(?:\{\s*)?return\b/.test(branch) ||
			/openLinkInWebTab\(\s*action\.url\s*\)\s*\|\|/.test(branch);
		expect(guarded, 'openUrl は openLinkInWebTab が false のときだけ呼ばれる形').toBe(true);
	});
});

// ---------------------------------------------------------------------------
// 範囲の外: Web のタブの中の移動(要件93 契約4)と更新の知らせは変えない
// ---------------------------------------------------------------------------

describe('契約4・前提: WebTabView と UpdateBanner は $lib/external-link を使わない', () => {
	test.each(['src/components/WebTabView.svelte', 'src/components/UpdateBanner.svelte'])('%s', (rel) => {
		const code = stripComments(readOptional(rel));
		expect(code.length, `前提: ${rel} を読めた`).toBeGreaterThan(0);
		expect(code).not.toMatch(/['"]\$lib\/external-link['"]/);
	});
});

// ---------------------------------------------------------------------------
// AC-99-5 ターミナルのタブから開く形(要件93 の newWebTab のテストは文書のタブから)
// ---------------------------------------------------------------------------

describe('AC-99-5 newWebTab: ターミナルのタブから開いても、右隣に表で作り、ターミナルのタブはそのまま', () => {
	const URL_ISSUE = 'https://github.com/firstfournotes/product-vellis/issues/978';

	test('文書 → ターミナル(表)→ Web のタブ: 並びは [文書, ターミナル, Web]・Web が表・ターミナルの中身は同じ', () => {
		const withDoc = openDocument(emptyWorkspace(), 'file:///Users/x/notes/a.md', 'replace', { isDirty: () => false }).workspace;
		const term = newTerminalTab(withDoc, '/Users/x/notes');
		const termTab = activeTab(term.workspace);
		expect(termTab.content.kind, '前提: ターミナルのタブが表').toBe('terminal');
		const { workspace, tabId } = newWebTab(term.workspace, URL_ISSUE);
		const ids = tabsOf(workspace).map((t) => t.id);
		expect(ids.indexOf(tabId)).toBe(ids.indexOf(term.tabId) + 1);
		expect(activeTab(workspace).id).toBe(tabId);
		expect(activeTab(workspace).content).toEqual({ kind: 'web', url: URL_ISSUE });
		expect(workspace.tabs[term.tabId]!.content).toEqual(termTab.content);
		expect(tabsOf(workspace)).toHaveLength(3);
	});

	test('ターミナルが左端で右に文書があっても、ターミナルの直後に入る', () => {
		const term = newTerminalTab(emptyWorkspace(), '/Users/x/notes');
		const withDoc = openDocument(term.workspace, 'file:///Users/x/notes/a.md', 'new-tab', { isDirty: () => false }).workspace;
		// ターミナルのタブを表に戻す(押した所=ターミナル)
		const again = activateTab(withDoc, term.tabId);
		expect(activeTab(again).id, '前提: ターミナルが表').toBe(term.tabId);
		expect(tabsOf(again).map((t) => t.content.kind), '前提: [ターミナル, 文書]').toEqual(['terminal', 'document']);
		const { workspace, tabId } = newWebTab(again, URL_ISSUE);
		const ids = tabsOf(workspace).map((t) => t.id);
		expect(ids.indexOf(tabId)).toBe(ids.indexOf(term.tabId) + 1);
		expect(activeTab(workspace).id).toBe(tabId);
	});
});
