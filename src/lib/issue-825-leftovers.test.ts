/**
 * Issue #825 のテスト — 要件74 で撤去した編集面の消し残り(死んだセレクタと古いコメント)
 *
 * 要件74 で `<pre contenteditable>` のソース編集(⌘E)と HTML の編集面(`html-edit-surface`)は撤去した。
 * 今の作り: コード / plain text = CodeEditor(CodeMirror)・Markdown = MarkdownEditor(ProseMirror)・
 * Markdown の原文 = raw(RawSourceEditor)・HTML の検索 = 読み取り専用の複製面 `.html-find-surface`。
 *
 * 判定(ソース検査型。ファイルをテキストとして読む):
 * 1. markdown.css(コメントを除いた規則)に `:read-write`・`:read-only` と `.html-edit-surface` が無い(死んだ枝)
 * 2. 守り: 中央寄せ(`padding-left: max(3rem, …)`)の規則が、`.vellis-plaintext[data-vellis-lang]` と
 *    `.html-find-surface` を直下に持つ `.markdown-body` を今も外す(振る舞いを変えない)
 * 3. markdown.css のコメントに、撤去した面(source editor・edit surface(s))の説明が残らない
 * 4. Viewer.svelte・find-in-document.ts・document-edit.ts のコメントに `<pre contenteditable>` の
 *    ソース編集・「ソース編集」が残らない。Viewer.svelte に ⌘E のモード切替が残らない
 * 5. Viewer.svelte・find-in-document.ts に、撤去した ⌘E の編集モードとその「確定・破棄」を今あるものとして
 *    書いた字面(「編集の確定」「編集の破棄」「確定・破棄」「編集モードの出入り」「ブロック編集」
 *    「確定の前」「確定が `<mark>`」「要件#48/#49/#52/#53 の Esc」)が無い。コメントは行をまたぐので、
 *    改行と行頭の `*`・`//` を詰めてから探す。document-edit.ts の「編集モードへ入れてよいか」
 *    (canEnterEdit の今の意味)は対象外
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const MARKDOWN_CSS = 'src/styles/markdown.css';
const COMMENT_FILES = ['src/components/Viewer.svelte', 'src/lib/find-in-document.ts', 'src/lib/document-edit.ts'];

const CSS_COMMENT = /\/\*[\s\S]*?\*\//g;
const stripCssComments = (css: string) => css.replace(CSS_COMMENT, ' ');
const cssComments = (css: string) => (css.match(CSS_COMMENT) ?? []).join('\n');

/** 中央寄せの規則(`padding-left: max(3rem, …)` を持つ規則)のセレクタを全部返す。 */
function centringSelectors(css: string): string[] {
	const body = stripCssComments(css);
	const out: string[] = [];
	const re = /([^{}]+)\{([^{}]*)\}/g;
	for (let m = re.exec(body); m; m = re.exec(body)) {
		if (/padding-left\s*:\s*max\(\s*3rem\s*,/.test(m[2])) out.push(m[1].replace(/\s+/g, ' ').trim());
	}
	return out;
}

describe('Issue #825: markdown.css の死んだセレクタ', () => {
	test('コメントを除いた規則に `:read-write`・`:read-only` と `.html-edit-surface` が無い', () => {
		const rules = stripCssComments(read(MARKDOWN_CSS));
		expect(rules, '`:read-write`(撤去した <pre contenteditable> のソース編集)の枝が残っている').not.toContain(':read-write');
		expect(rules, '`:read-only`(<pre contenteditable> を外すための絞り。今の面には常に当たる)が残っている').not.toContain(':read-only');
		expect(rules, '`.html-edit-surface`(撤去した HTML の編集面)の枝が残っている').not.toContain('.html-edit-surface');
	});

	/** 中央寄せの規則が :not(:has(…)) で外す直下の面(正規化した字面)。 */
	function excludedFromCentring(): string[] {
		const selectors = centringSelectors(read(MARKDOWN_CSS));
		expect(selectors, '中央寄せ(padding-left: max(3rem, …))の規則がちょうど 1 つあること').toHaveLength(1);
		const sel = selectors[0];
		expect(sel.startsWith('.markdown-body'), `中央寄せの規則が .markdown-body に当たること: ${sel}`).toBe(true);
		expect(sel, `中央寄せの規則が :not(:has(…)) で外す形であること: ${sel}`).toMatch(/:not\(\s*:has\(/);
		return [...sel.matchAll(/:has\(([^()]*)\)/g)]
			.flatMap((m) => m[1].split(','))
			.map((s) => s.replace(/\s+/g, ' ').trim());
	}

	test('守り: 中央寄せの規則は、コードのファイルと HTML の検索の複製面を直下に持つ .markdown-body を今も外す', () => {
		const excluded = excludedFromCentring();
		expect(excluded, 'コードのファイル(> .vellis-plaintext[data-vellis-lang])を中央寄せから外す条件が消えた').toContain('> .vellis-plaintext[data-vellis-lang]');
		expect(excluded, 'HTML の検索の複製面(> .html-find-surface)を中央寄せから外す条件が消えた').toContain('> .html-find-surface');
	});

	test('中央寄せから外す直下の面は今ある 2 つだけ(死んだ枝を足し戻さない)', () => {
		expect(new Set(excludedFromCentring()), '中央寄せから外す面が コードのファイル・HTML の検索の複製面 の 2 つだけであること').toEqual(
			new Set(['> .vellis-plaintext[data-vellis-lang]', '> .html-find-surface']),
		);
	});

	test('コメントに、撤去した面(source editor・edit surface)を今あるものとした説明が無い', () => {
		const comments = cssComments(read(MARKDOWN_CSS));
		expect(comments, 'markdown.css のコメントに「source editor」(撤去したソース編集)が残っている').not.toMatch(/source editor/i);
		expect(comments, 'markdown.css のコメントに「edit surface(s)」(撤去した HTML の編集面)が残っている').not.toMatch(/edit surfaces?/i);
	});
});

describe('Issue #825: 撤去したソース編集を今あるものとして書いたコメント', () => {
	for (const rel of COMMENT_FILES) {
		test(`${rel}: \`<pre contenteditable>\` と「ソース編集」の字面が無い`, () => {
			const src = read(rel);
			expect(src, `${rel} に「pre contenteditable」(撤去したソース編集)が残っている`).not.toContain('pre contenteditable');
			expect(src, `${rel} に「ソース編集」(撤去したモード)が残っている`).not.toContain('ソース編集');
		});
	}

	test('src/components/Viewer.svelte: 「⌘E」(撤去したモード切替)の字面が無い', () => {
		expect(read('src/components/Viewer.svelte'), 'Viewer.svelte に「⌘E」が残っている').not.toContain('⌘E');
	});
});

/**
 * 撤去した ⌘E の編集モードとその「確定・破棄」を今あるものとして書いた字面。
 * 今の作り: Markdown の面(ProseMirror)は文書が変わると handleMdDocChange から検索を張り直し、
 * Highlight API だけで塗る(DOM を書き換えない)。モードの出入り・確定・破棄という契機は無い。
 */
const STALE_EDIT_PHRASES: { pattern: RegExp; why: string }[] = [
	{ pattern: /編集の確定/, why: '「編集の確定」(撤去した編集モードの確定)' },
	{ pattern: /編集の破棄/, why: '「編集の破棄」(撤去した編集モードの破棄)' },
	{ pattern: /確定・破棄/, why: '「確定・破棄」(撤去した編集モードの確定・破棄)' },
	{ pattern: /編集モードの出入り/, why: '「編集モードの出入り」(撤去した ⌘E のモード切替)' },
	{ pattern: /ブロック編集/, why: '「ブロック編集」(撤去したブロック単位の編集)' },
	{ pattern: /確定の前/, why: '「確定の前」(撤去した編集の確定を理由に挙げた説明)' },
	{ pattern: /確定が`?<mark>/, why: '「確定が <mark> ごと…」(撤去した編集の確定を理由に挙げた説明)' },
	{ pattern: /要件#48\/#49\/#52\/#53 の Esc/, why: '「要件#48/#49/#52/#53 の Esc」(撤去した編集の Esc ハンドラ)' },
];

/** コメントの行またぎを詰める(改行・行頭の空白と `*`・`//` を取り除いて 1 続きにする)。 */
const joinCommentLines = (src: string) => src.replace(/[ \t]*\r?\n[ \t]*(?:\*(?!\/)|\/\/)?[ \t]*/g, '');

const STALE_EDIT_FILES = ['src/components/Viewer.svelte', 'src/lib/find-in-document.ts'];

describe('Issue #825: 撤去した ⌘E の編集モードの「確定・破棄」を今あるものとして書いたコメント', () => {
	for (const rel of STALE_EDIT_FILES) {
		test(`${rel}: 編集モードの出入り・編集の確定・破棄を今の契機や理由として書いた字面が無い`, () => {
			const joined = joinCommentLines(read(rel));
			// 出た箇所をすべて挙げる(同じ語が複数のコメントに残っていても 1 回で分かるように)。
			const hits = STALE_EDIT_PHRASES.flatMap(({ pattern, why }) =>
				[...joined.matchAll(new RegExp(pattern.source, 'g'))].map((m) => {
					const at = m.index ?? 0;
					return `${why}: …${joined.slice(Math.max(0, at - 20), at + m[0].length + 20)}…`;
				}),
			);
			expect(
				hits,
				`${rel} に、撤去した編集モード(⌘E)とその確定・破棄を今あるものとして書いた説明が残っている。` +
					'今の作り(Markdown の面の文書の変化で張り直す・Highlight API で塗る)に直すこと',
			).toEqual([]);
		});
	}
});
