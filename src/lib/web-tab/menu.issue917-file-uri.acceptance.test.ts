/**
 * Issue #917 — 要件93 の `web_tab_repository` の `top` / `web_tab_local_file` の `uri` とページの判定(unit プロジェクト)
 *
 * ## 調べと決定(オーケストレーター 2026-12-10)
 * Issue の前提(「Rust は生のパス・ページは `%`・`#`・`?` を符号化するので食い違う」)は誤り。アプリの URI の形(app URI)は
 * 「`file://` + パスの文字そのまま(符号化しない)」で、Rust の `Uri::with_path`(src-tauri/src/fs/uri.rs)・ツリーの項目・
 * 文書タブの `content.uri`・窓の `root` はすべてこの形。`$lib/uri` が `%#?` を符号化するのは `appUriToUrl` で WHATWG の
 * `new URL` に渡す直前だけで、`urlToAppUri` / `decodePercentLenient` で生の形に戻す(Issue #845)。ページは `./menu` の
 * `isInsideTop` / `canOpenOnWeb` / `canOpenFileOnWeb` で `repo.top` と生の `content.uri` を文字列で比べ、`web_tab_local_file` の
 * `uri` は Open Local File で `open_document` 等にそのまま渡り、Rust の `Uri::parse`(復号しない)で読まれる。だから Rust で
 * `top` / `uri` を符号化すると、`#` や `%` を含むフォルダで判定と手元で開くパスが逆に壊れる。
 *
 * 直し: Rust に「手元のパス → app URI」の関数 `vellis_lib::fs::uri::file_uri` を 1 つ置き、`web_tab_repository` の `top` と
 * `web_tab_local_file` の `uri` はそれで作る(規則は今と同じ=符号化しない)。Rust とページが同じ規則であることを、共有の表
 * (リポジトリ直下の fixtures/issue917-file-uris.json)で両方のテストから固定する(Rust の側= src-tauri/tests/acceptance_issue917.rs)。
 *
 * ## 受け入れ
 * - AC-917-1 共有の表で Rust の file_uri と app URI の形が一致(Rust の側)
 * - AC-917-2 web_tab_repository / web_tab_local_file が本物の `#` / `%` 入りのフォルダで生の app URI を返す(Rust の側)
 * - AC-917-3 web_tab/mod.rs に手で組んだ file:// が無い(Rust の側)
 * - **AC-917-4** ページの判定と往復が同じ表で成り立つ(このファイル):
 *   - 各行で `appUriToUrl(appUri) === url`・`urlToAppUri(new URL(url)) === appUri`(生の形に往復する)・
 *     `resolveAppUri('./x.md', appUri)` が親の生の形 + `/x.md`
 *   - 表の appUri を top にした `WebRepository`(github)で、`isInsideTop` / `canOpenOnWeb` / `canOpenFileOnWeb` が
 *     生の文書の URI に対して真
 *   - top を符号化した形(表の url の列)にすると、生の文書の URI に対して偽(=Rust が符号化すると壊れることの固定)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 表は `node:fs` で読む(src/markdown/sample.test.ts と同じ流儀。JSON の import の設定に頼らない)
 * - 「ファイルとみなせる行」= パスが `.md` で終わる行。そのほかの行(フォルダ)は `appUri + '/'` を基にして `./x.md` を解決する
 * - 今の `$lib/uri`・`./menu` のままで緑になる見込みのテスト(今の規則の固定=回帰のテスト)。Rust の側の答えをページが
 *   そのまま受けられることを、同じ表を通して示す
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { emptyWorkspace, openDocument, type Workspace } from '$lib/layout/tabs';
import { appUriToUrl, parentUri, resolveAppUri, urlToAppUri } from '$lib/uri';
import { canOpenFileOnWeb, canOpenOnWeb, isInsideTop, type WebRepository } from './menu';

interface Row {
	path: string;
	appUri: string;
	url: string;
}

const tablePath = resolve(__dirname, '../../../fixtures/issue917-file-uris.json');
const rows = (JSON.parse(readFileSync(tablePath, 'utf8')) as { rows: Row[] }).rows;

const ctx = { isDirty: () => false };

function withDocument(uri: string): Workspace {
	return openDocument(emptyWorkspace(), uri, 'replace', ctx).workspace;
}

function repoAt(top: string): WebRepository {
	return { webUrl: 'https://github.com/o/r', host: 'github', top };
}

const isFileRow = (row: Row) => row.path.endsWith('.md');
/** その行を top にしたときの中の文書(生の形。`#`・`?`・`%`・空白を含む名前)。 */
const childOf = (top: string) => `${top}/docs/a#b?c%d メモ.md`;

describe('AC-917-4 共有の表', () => {
	test('表は Rust の側と同じ形で、URL の解析が特別に読む文字を含む', () => {
		expect(rows.length).toBeGreaterThanOrEqual(8);
		for (const row of rows) {
			expect(row.appUri, row.path).toBe(`file://${row.path}`);
		}
		for (const needle of ['%', '#', '?', ' ', '+', '設計', '50% off', 'a#b?c%d']) {
			expect(rows.some((r) => r.path.includes(needle)), needle).toBe(true);
		}
		expect(rows.filter((r) => r.url !== r.appUri).length, '符号化で形の変わる行').toBeGreaterThanOrEqual(4);
		expect(rows.some((r) => r.url === r.appUri), '形の変わらない行').toBe(true);
	});
});

describe('AC-917-4 app URI と URL の往復(Issue #845 の規則)', () => {
	test.each(rows)('appUriToUrl($appUri) は url の列', (row) => {
		expect(appUriToUrl(row.appUri)).toBe(row.url);
	});

	test.each(rows)('urlToAppUri(new URL($url)) は生の appUri に戻る', (row) => {
		expect(urlToAppUri(new URL(row.url))).toBe(row.appUri);
	});

	test.each(rows)('resolveAppUri("./x.md", $appUri) は親の生の形 + /x.md', (row) => {
		if (isFileRow(row)) {
			const parent = parentUri(row.appUri);
			expect(parent).not.toBeNull();
			expect(parent).toBe(row.appUri.slice(0, row.appUri.lastIndexOf('/')));
			expect(resolveAppUri('./x.md', row.appUri)).toBe(`${parent}/x.md`);
		} else {
			expect(resolveAppUri('./x.md', `${row.appUri}/`)).toBe(`${row.appUri}/x.md`);
		}
	});
});

describe('AC-917-4 ページの判定は生の top と生の文書の URI で成り立つ', () => {
	test.each(rows)('isInsideTop: $appUri の中の文書・$appUri はその親の中', (row) => {
		expect(isInsideTop(childOf(row.appUri), row.appUri)).toBe(true);
		const parent = parentUri(row.appUri);
		expect(parent).not.toBeNull();
		expect(isInsideTop(row.appUri, parent as string)).toBe(true);
		// top そのものは中に入らない。
		expect(isInsideTop(row.appUri, row.appUri)).toBe(false);
	});

	test.each(rows)('canOpenOnWeb / canOpenFileOnWeb: top=$appUri', (row) => {
		const repo = repoAt(row.appUri);
		const child = childOf(row.appUri);
		expect(canOpenOnWeb(row.appUri, repo), 'top そのもの').toBe(true);
		expect(canOpenOnWeb(child, repo), 'top の中の文書').toBe(true);
		expect(canOpenFileOnWeb(withDocument(child), repo), '表のタブが top の中の文書').toBe(true);
	});

	test.each(rows)('文書の行: その親を top にすると、表のタブ=$appUri で Open File on Web が開ける', (row) => {
		if (!isFileRow(row)) return;
		const top = parentUri(row.appUri) as string;
		expect(canOpenFileOnWeb(withDocument(row.appUri), repoAt(top))).toBe(true);
	});
});

describe('AC-917-4 top を符号化した形にすると判定が壊れる(Rust で符号化してはいけないことの固定)', () => {
	const changed = rows.filter((r) => r.url !== r.appUri);

	test('形の変わる行がある', () => {
		expect(changed.length).toBeGreaterThanOrEqual(4);
	});

	test.each(changed)('top=$url(符号化)では生の文書の URI に対して偽', (row) => {
		const encoded = repoAt(row.url);
		const child = childOf(row.appUri);
		expect(isInsideTop(child, row.url)).toBe(false);
		expect(canOpenOnWeb(row.appUri, encoded)).toBe(false);
		expect(canOpenOnWeb(child, encoded)).toBe(false);
		expect(canOpenFileOnWeb(withDocument(child), encoded)).toBe(false);
	});
});
