/**
 * Issue #870 の受け入れテスト — HTML の表示の `<base href>` とリンクの基準の URI が、フォルダ名の `#` や `?` でずれる(#845 の残り)
 * (unit プロジェクト・純関数の値の固定)
 *
 * 症状(#870): `buildSrcdoc`(要件#8)が注入する `<base href>` は `toAssetUri(docUri)`= `new URL(docUri)` で作るので、文書の
 * フォルダ名に `#` / `?` があるとそこで fragment / query と読まれ、base がそのフォルダの手前で切れる(`file:///a/b#c/doc.html` →
 * `vellis-asset://local/a/b`)。要件#88 のリンク(`decideHtmlLink`)の基準 `new URL(href, docUri)` も同じ理由で上のフォルダに
 * 解ける。Markdown の側(#845)は `src/lib/uri.ts` の `resolveAppUri`= `appUriToUrl` → `new URL` → `urlToAppUri` で直した。
 *
 * ## 直した後の契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 * - アプリの URI(パスの字面をそのまま持つ `file://` / `ssh://`。Rust の `Uri::with_path` の形)を URL として読む前に
 *   `appUriToUrl`(パスの `%` `#` `?` を符号にする)を通す。対象は 2 か所:
 *   1. `buildSrcdoc(content, docUri, …)` の `<base href>`= `toAssetUri(appUriToUrl(docUri))` 相当。出力は今までどおり URL の形
 *      (パーセント符号化。空白は `%20`・日本語は UTF-8 の符号・`#` は `%23`・`?` は `%3F`・`%` は `%25`)
 *   2. `decideHtmlLink({ url, token, docUri })` の基準= `new URL(href, appUriToUrl(docUri))` 相当。今の文書自身の判定も同じ基準。
 *      返す `uri` は今までどおり URL の形(`toDocumentUri` でアプリの形に戻すのは +page=#845 と同じ分担)
 * - `toAssetUri` そのものの引数の形(URL の形で受ける=Markdown の画像 `resolveRelative → toAssetUri` が渡す)は変えない。
 *   `appUriToUrl` を `toAssetUri` の中で当てると、URL の形の `%20` が `%2520` に二重に符号化される
 *
 * ## 判定するもの
 * - base: フォルダ名に `#` / `?` / `%` と空白 / 日本語 / `&` を含む文書の `<base href>` が、その文書のフォルダを指す(属性値は
 *   `&` を `&amp;` にする今の規則のまま)。相対の `src` を base で解いた先が同じフォルダの中に落ちる。ssh も同じ
 * - リンク: 同じフォルダ名で、相対の href が同じフォルダの中に解け(`decideHtmlLink` → URL の形 → `toDocumentUri` でアプリの形)、
 *   `doc.html` / `./doc.html?x#y` は今の文書自身として none・`../up.html` は上のフォルダ。ssh も同じ
 * - 回帰の守り: 普通のフォルダ(`file:///a/b/doc.html`)の base と解決は変わらない
 *
 * ## 範囲外(判断の記録・test-writer 2026-12-01)
 * - Issue の「ついでに見ること」(`decodePercentLenient` の連なった `%XX` の一部が崩れたときの戻し方・`%2F` の `/`)は
 *   オーケストレーターの指示で範囲外。本テストでは固定しない
 * - 画面側(`+page.svelte` の `toDocumentUri(action.uri)`)の配線は html-link.page-wiring.acceptance.test.ts と #845 の
 *   テストが見ているので、ここでは純関数の値だけを固定する
 * - Rust の `vellis-asset://` の受け口がパスの符号を戻すことは、Markdown の画像(空白= `%20`)が今も表示できていることで
 *   成り立っている前提として扱う(Rust のテストは書かない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `#` / `?` のフォルダ: base が `vellis-asset://local/a/b` / `vellis-asset://local/a/q` に切れ、リンクも `file:///a/other.html` に
 *   解けて赤。`doc.html` が今の文書自身と判定されず `open` になって赤
 * - `%` と空白のフォルダ: `new URL('file:///a/50% off/doc.html')` の pathname は `/a/50%%20off/doc.html`(`%` が字面のまま)で、
 *   `%25` でないので赤。日本語・空白・`&` だけのフォルダは `new URL` が正しく符号化するので最初から緑(守り)
 */
import { describe, expect, test } from 'vitest';
import { buildSrcdoc } from './html-viewer';
import { decideHtmlLink, toDocumentUri } from './html-link';

const TOKEN = 'tok_ABC-123_xyz';
const NONE = { kind: 'none' } as const;

const DOC_HTML = '<!doctype html>\n<html><head><title>t</title></head><body><a href="other.html">o</a><img src="img.png"></body></html>';

/** 最初の `<base …>` の `href` 属性の値(属性値の `&amp;` は `&` に戻す)。 */
function baseHref(srcdoc: string): string {
	const tag = srcdoc.match(/<base\b[^>]*>/i)?.[0];
	if (!tag) throw new Error(`<base> が無い: ${srcdoc.slice(0, 160)}`);
	const m = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
	const href = m?.[1] ?? m?.[2] ?? m?.[3];
	if (href === undefined) throw new Error(`<base> に href が無い: ${tag}`);
	return href.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

/** srcdoc が作るのと同じ形の専用の URL。 */
function clicked(raw: string): string {
	return `vellis-asset://link/${TOKEN}?href=${encodeURIComponent(raw)}`;
}

function decide(raw: string, docUri: string) {
	return decideHtmlLink({ url: clicked(raw), token: TOKEN, docUri });
}

/** `decideHtmlLink` が open と言ったときの、アプリの形の URI(+page が `toDocumentUri` で戻す形)。 */
function opened(raw: string, docUri: string): string {
	const action = decide(raw, docUri);
	expect(action.kind, `${raw} from ${docUri}`).toBe('open');
	return toDocumentUri((action as { uri: string }).uri);
}

/**
 * 症状の出るフォルダ名と、期待する base(URL の形)・アプリの形のフォルダ。
 * `urlFolder` は `vellis-asset://local` の後ろ(=`new URL` の pathname の形)。
 */
const CASES: { name: string; docUri: string; urlFolder: string; appFolder: string }[] = [
	{ name: '# を含む', docUri: 'file:///a/b#c/doc.html', urlFolder: '/a/b%23c', appFolder: 'file:///a/b#c' },
	{ name: '? を含む', docUri: 'file:///a/q?r/doc.html', urlFolder: '/a/q%3Fr', appFolder: 'file:///a/q?r' },
	{ name: '% と空白を含む', docUri: 'file:///a/50% off/doc.html', urlFolder: '/a/50%25%20off', appFolder: 'file:///a/50% off' },
	{ name: '# と ? と % が同居', docUri: 'file:///a/x#1?2%3/doc.html', urlFolder: '/a/x%231%3F2%253', appFolder: 'file:///a/x#1?2%3' },
	{ name: '空白を含む(守り)', docUri: 'file:///a/My Docs/doc.html', urlFolder: '/a/My%20Docs', appFolder: 'file:///a/My Docs' },
	{ name: '日本語を含む(守り)', docUri: 'file:///a/メモ 1/doc.html', urlFolder: '/a/%E3%83%A1%E3%83%A2%201', appFolder: 'file:///a/メモ 1' },
	{ name: '& を含む(守り)', docUri: 'file:///a/b&c/doc.html', urlFolder: '/a/b&c', appFolder: 'file:///a/b&c' },
	{ name: '普通のフォルダ(回帰の守り)', docUri: 'file:///a/b/doc.html', urlFolder: '/a/b', appFolder: 'file:///a/b' },
];

describe('Issue #870: buildSrcdoc の <base href> は文書のフォルダを指す(フォルダ名の # ? % で切れない)', () => {
	for (const c of CASES) {
		test(`${c.name}: ${c.docUri} → vellis-asset://local${c.urlFolder}/doc.html`, () => {
			const base = baseHref(buildSrcdoc(DOC_HTML, c.docUri));
			expect(base).toBe(`vellis-asset://local${c.urlFolder}/doc.html`);
			// 相対の src / href を base で解くと、同じフォルダの中・上のフォルダに落ちる(ブラウザの base の解決を URL で再現)。
			expect(new URL('img.png', base).toString()).toBe(`vellis-asset://local${c.urlFolder}/img.png`);
			expect(new URL('./sub/x.png', base).toString()).toBe(`vellis-asset://local${c.urlFolder}/sub/x.png`);
			expect(new URL('../up.png', base).toString()).toBe('vellis-asset://local/a/up.png');
		});
	}

	test('属性値の中では & は &amp; のまま(追補d の規則は変えない)・<base> は 1 つ', () => {
		const out = buildSrcdoc(DOC_HTML, 'file:///a/b&c#d/doc.html');
		const tag = out.match(/<base\b[^>]*>/i)?.[0] ?? '';
		expect(tag).toContain('vellis-asset://local/a/b&amp;c%23d/doc.html');
		expect((out.match(/<base\b/gi) ?? []).length).toBe(1);
	});

	test('zoom と links を渡しても base は同じ(第 3・4 引数に左右されない)', () => {
		const docUri = 'file:///a/b#c/doc.html';
		expect(baseHref(buildSrcdoc(DOC_HTML, docUri, 150))).toBe('vellis-asset://local/a/b%23c/doc.html');
		expect(baseHref(buildSrcdoc(DOC_HTML, docUri, 100, { token: TOKEN }))).toBe('vellis-asset://local/a/b%23c/doc.html');
	});

	test('ssh の文書: 利用者名・host・port を保ち、# のフォルダで切れない', () => {
		expect(baseHref(buildSrcdoc(DOC_HTML, 'ssh://alice@host.example:22/srv/d#1/doc.html'))).toBe(
			'vellis-asset://ssh/alice@host.example:22/srv/d%231/doc.html',
		);
		expect(baseHref(buildSrcdoc(DOC_HTML, 'ssh://host.example/srv/q?r/doc.html'))).toBe(
			'vellis-asset://ssh/host.example/srv/q%3Fr/doc.html',
		);
	});
});

describe('Issue #870: decideHtmlLink の基準の URI は文書のフォルダ(フォルダ名の # ? % で上のフォルダに解けない)', () => {
	for (const c of CASES) {
		test(`${c.name}: ${c.docUri} の other.html → ${c.appFolder}/other.html・doc.html は今の文書自身・../up.html は上`, () => {
			// URL の形(decideHtmlLink の返り)は base と同じフォルダ。
			expect(decide('other.html', c.docUri)).toEqual({ kind: 'open', uri: `file://${c.urlFolder}/other.html` });
			// +page が toDocumentUri で戻すと、アプリの形(パスは字面のまま)。
			expect(opened('other.html', c.docUri)).toBe(`${c.appFolder}/other.html`);
			expect(opened('./sub/deep.html', c.docUri)).toBe(`${c.appFolder}/sub/deep.html`);
			expect(opened('../up.html', c.docUri)).toBe('file:///a/up.html');
			// 今の文書自身は none(`?…` `#…` が付いても)。
			expect(decide('doc.html', c.docUri)).toEqual(NONE);
			expect(decide('./doc.html?x=1#sec', c.docUri)).toEqual(NONE);
			expect(decide('#top', c.docUri)).toEqual(NONE);
		});
	}

	test('base で解いた相対の src と、decideHtmlLink で解いた相対の href は同じ場所を指す(表示とリンクの基準が一致)', () => {
		for (const c of CASES) {
			const base = baseHref(buildSrcdoc(DOC_HTML, c.docUri));
			const viaBase = new URL('other.html', base).pathname;
			const viaLink = new URL((decide('other.html', c.docUri) as { uri: string }).uri).pathname;
			expect(viaLink, c.name).toBe(viaBase);
		}
	});

	test('ssh の文書: # のフォルダの中に解け、利用者名・host・port を保つ。今の文書自身は none', () => {
		const ssh = 'ssh://alice@host.example:22/srv/d#1/index.html';
		expect(decide('other.html', ssh)).toEqual({ kind: 'open', uri: 'ssh://alice@host.example:22/srv/d%231/other.html' });
		expect(opened('other.html', ssh)).toBe('ssh://alice@host.example:22/srv/d#1/other.html');
		expect(decide('index.html', ssh)).toEqual(NONE);
		expect(decide('index.html#top', ssh)).toEqual(NONE);
		expect(opened('../up.html', ssh)).toBe('ssh://alice@host.example:22/srv/up.html');
	});

	test('外部の URL・javascript: の判定はフォルダ名に左右されない(回帰の守り)', () => {
		const docUri = 'file:///a/b#c/doc.html';
		expect(decide('https://e.example/x', docUri)).toEqual({ kind: 'external', url: 'https://e.example/x' });
		expect(decide('mailto:a@e.example', docUri)).toEqual({ kind: 'external', url: 'mailto:a@e.example' });
		expect(decide('javascript:alert(1)', docUri)).toEqual(NONE);
	});

	test('href の側のパーセント符号化・空白・日本語は今までどおり(フォルダ名の直しで変わらない)', () => {
		const docUri = 'file:///a/b#c/doc.html';
		expect(opened('My%20Docs/x.html', docUri)).toBe('file:///a/b#c/My Docs/x.html');
		expect(opened('メモ 1.html', docUri)).toBe('file:///a/b#c/メモ 1.html');
		expect(opened('other&#47;page.html', docUri)).toBe('file:///a/b#c/other/page.html');
	});
});
