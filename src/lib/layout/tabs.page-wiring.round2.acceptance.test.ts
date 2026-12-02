/**
 * 要件92 第2段・周回 2 の受け入れテスト(docs/requirements/req-92.md)— reviewer の P2-1・P3-3(ソース走査。unit プロジェクト)
 *
 * - P2-1(契約8 の 1・確定 (i)): 本文のリンク=編集面(MarkdownEditor.svelte の .md リンク)と HTML のリンク(+page.svelte の
 *   handleHtmlLinkClicked)は `confirmDiscardEdits` を聞かず、開いた文書を `workspace.openDocument(doc, 'replace')` に渡す
 *   (未保存なら純関数が右隣の新しいタブ)。編集面の振る舞いは MarkdownEditor.wiring.test.ts の「AC-74-48(→ 契約8 の 1)」
 * - P3-3: Dashboard(root 無し・履歴選択画面)のとき Command + W(Close Tab)は窓を閉じる(以前の Command + W と同じ)。
 *   今は `closeTabFromMenu` が `rootPicker.open` で return して無反応
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-01・周回 2)
 * - `+page.svelte` の `handleHtmlLinkClicked` の本体: `confirmDiscardEdits(` を呼ばず、`openForDisplay(` の結果を
 *   `workspace.openDocument(…, 'replace')` に渡す(`windowState.setDocument(` を直に呼ばない)
 * - `MarkdownEditor.svelte`: `confirmDiscardEdits(` を呼ばない(`$lib/edit-guard` を import しない)。.md リンクの行き先は
 *   `workspace.openDocument(doc, 'replace')`(今の `handle.reset(` で編集を捨てる行も無くす=編集は下書きに残る)
 * - `+page.svelte` の `closeTabFromMenu` の本体: `rootPicker.open`(Dashboard・root 無し)なら `closeWindowFromDashboard()` で今の窓を閉じる
 *   (`handleCloseRequested` で未保存の確認を通してから `destroy()`。`close()` は capability が無く権限エラーになる)。そうでなければ今のタブを閉じる
 *   (`closeTabsConfirmed(`)。黙って return しない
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

function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	expect(at, `must define function ${name}(`).toBeGreaterThanOrEqual(0);
	const open = src.indexOf('{', src.indexOf(')', at));
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '{') depth++;
		else if (c === '}') {
			depth--;
			if (depth === 0) return src.slice(open, i + 1);
		}
	}
	throw new Error(`unterminated function ${name}`);
}

describe('P2-1(契約8 の 1): 本文のリンクは確認を聞かず workspace.openDocument(replace) へ', () => {
	test('+page.svelte の handleHtmlLinkClicked は confirmDiscardEdits を呼ばず、openForDisplay の結果を workspace.openDocument(…, replace) に渡す', () => {
		const body = functionBody(withoutComments(read('routes/+page.svelte')), 'handleHtmlLinkClicked');
		expect(body).not.toContain('confirmDiscardEdits(');
		expect(body).toContain('openForDisplay(');
		expect(body).toMatch(/workspace\.openDocument\([\s\S]*?'replace'/);
		expect(body).not.toContain('windowState.setDocument(');
	});

	test('MarkdownEditor.svelte は confirmDiscardEdits を呼ばず($lib/edit-guard を import しない)、.md リンクを workspace.openDocument(…, replace) に渡す', () => {
		const src = withoutComments(read('components/MarkdownEditor.svelte'));
		expect(src).not.toMatch(/from '\$lib\/edit-guard'/);
		expect(src).not.toContain('confirmDiscardEdits(');
		expect(src).toMatch(/workspace\.openDocument\([\s\S]*?'replace'/);
	});
});

describe('P3-3: Dashboard(root 無し)のとき Command + W は窓を閉じる', () => {
	// close() は capability に core:window:allow-close が無く必ず権限エラーになる(capability は足さない)ので、閉じる要求と同じ
	// 経路= handleCloseRequested(未保存の確認)を通してから destroy() する(閉じるボタンと同じ結果)。
	test('closeTabFromMenu は rootPicker.open なら closeWindowFromDashboard( を呼び、そうでなければ今のタブを閉じる', () => {
		const src = withoutComments(read('routes/+page.svelte'));
		const body = functionBody(src, 'closeTabFromMenu');
		expect(body).toContain('rootPicker.open');
		expect(body).toContain('closeWindowFromDashboard(');
		expect(body).toContain('closeTabsConfirmed(');
		// 黙って抜ける分岐(`if (rootPicker.open) return;`)は無い。
		expect(body).not.toMatch(/if\s*\(\s*rootPicker\.open\s*\)\s*return\s*;/);
		expect(body).not.toMatch(/\.close\(\)/);
	});

	test('closeWindowFromDashboard は handleCloseRequested(未保存の確認)を通してから destroy() する(close() は使わない)', () => {
		const body = functionBody(withoutComments(read('routes/+page.svelte')), 'closeWindowFromDashboard');
		expect(body).toContain('handleCloseRequested(');
		expect(body).toMatch(/\.destroy\(\)/);
		expect(body).not.toMatch(/\.close\(\)/);
	});
});
