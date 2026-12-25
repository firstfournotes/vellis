/**
 * Issue #401 の受け入れテスト — Markdown の本文のリンクの左クリックで、md 以外(画像・HTML・pdf・動画・音声・3D・テキスト・svg など)も開く
 * (unit プロジェクト。共通の純関数の値の固定と、2 つの面が同じ関数を使うことのソース走査)
 *
 * 判断の記録の全文= Issue #401 のコメント(2026-12-19・自動の方式の洗い出し)。開く集合は右クリック ▸ Open in New Tab
 * (`openableLinkUri`=要件92 追補b)と同じで、`detectFileType` が binary のものだけ除く(HTML の表示=要件88 決定② と同じ)。
 *
 * ## 確定契約(implementer はこれに従う)
 *
 * ```ts
 * // --- src/lib/body-link-click.ts(新設。src/markdown/** には置かない・触らない=AC-56-17 のハッシュ固定)
 * export type BodyLinkClickPlan =
 *   | { kind: 'none' }
 *   | { kind: 'new-window'; path: string }
 *   | { kind: 'open'; uri: string; how: 'replace' | 'new-tab' };
 * export function planBodyLinkClick(
 *   href: string | null | undefined,
 *   docUri: string,
 *   mods: { shift: boolean; meta: boolean }
 * ): BodyLinkClickPlan;
 * //   uri = openableLinkUri(href, docUri)(src/lib/context-menu.ts)。null なら { kind: 'none' }
 * //     (空・空白だけ・`#…` だけ・外部 URL=http/https/mailto/tel/data・file/ssh 以外のスキーム=javascript: vbscript: vellis-asset: irc: xmpp: ftp: …)
 * //   detectFileType(uri)(src/lib/file-type.ts)が 'binary' なら { kind: 'none' }(alert も出さない=開こうとしない)
 * //   mods.shift なら { kind: 'new-window', path: uri }(Command と一緒でも Shift が勝つ)
 * //   mods.meta なら { kind: 'open', uri, how: 'new-tab' }、それ以外は { kind: 'open', uri, how: 'replace' }
 * //   `#…` `?…` は落とした URI(openableLinkUri の動き)。root では絞らない。同期の純関数(invoke も DOM も触らない)
 * ```
 *
 * 開く手段(open_document / open_binary_document の選び分け)は `openForDisplay`(src/lib/open-document.ts)の持ち場なので、ここでは見ない
 * (配線のテスト= Viewer.issue401-body-link-click.wiring.test.ts・MarkdownEditor.issue401-body-link-click.wiring.test.ts)。
 *
 * ## 実装前の見立て(赤の理由)
 * - `src/lib/body-link-click.ts` が無い → import が解けず全件赤(未実装)。ソース走査の 2 件も Viewer.svelte / MarkdownEditor.svelte が
 *   `planBodyLinkClick` を使っていないので赤
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { planBodyLinkClick } from './body-link-click';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const DOC = 'file:///Users/a/notes/plan.md';
const DIR = 'file:///Users/a/notes';
const SSH_DOC = 'ssh://alice@host.example/srv/notes/plan.md';
const SSH_DIR = 'ssh://alice@host.example/srv/notes';

const PLAIN = { shift: false, meta: false };
const META = { shift: false, meta: true };
const SHIFT = { shift: true, meta: false };
const SHIFT_META = { shift: true, meta: true };

const NONE = { kind: 'none' } as const;
const replace = (uri: string) => ({ kind: 'open', uri, how: 'replace' }) as const;
const newTab = (uri: string) => ({ kind: 'open', uri, how: 'new-tab' }) as const;
const newWindow = (path: string) => ({ kind: 'new-window', path }) as const;

// ---------------------------------------------------------------------------
// 開く種類(binary 以外)— 普通のクリックは今のタブを置き換える
// ---------------------------------------------------------------------------

/** [説明, href, 文書の URI, 開く URI] */
const OPENABLE: ReadonlyArray<readonly [string, string, string, string]> = [
	['png(画像)', './a.png', DOC, `${DIR}/a.png`],
	['jpg(画像・大文字の拡張子)', './photo.JPG', DOC, `${DIR}/photo.JPG`],
	['jpeg', 'pic.jpeg', DOC, `${DIR}/pic.jpeg`],
	['svg', './icon.svg', DOC, `${DIR}/icon.svg`],
	['html', './page.html', DOC, `${DIR}/page.html`],
	['htm(大文字)', './Index.HTM', DOC, `${DIR}/Index.HTM`],
	['pdf', './doc.pdf', DOC, `${DIR}/doc.pdf`],
	['mp4(動画)', './clip.mp4', DOC, `${DIR}/clip.mp4`],
	['mov(動画)', './clip.MOV', DOC, `${DIR}/clip.MOV`],
	['mp3(音声)', './song.mp3', DOC, `${DIR}/song.mp3`],
	['wav(音声)', './voice.wav', DOC, `${DIR}/voice.wav`],
	['stl(3D)', './part.stl', DOC, `${DIR}/part.stl`],
	['3mf(3D)', './part.3mf', DOC, `${DIR}/part.3mf`],
	['txt(テキスト)', './notes.txt', DOC, `${DIR}/notes.txt`],
	['json(テキスト)', './data.json', DOC, `${DIR}/data.json`],
	['拡張子なし(Makefile=テキスト)', './Makefile', DOC, `${DIR}/Makefile`],
	['フォルダ名(拡張子なし=開くのは読む側が断る)', './sub', DOC, `${DIR}/sub`],
	['md(今までどおり)', './other.md', DOC, `${DIR}/other.md`],
	['markdown(大文字)', './Other.MARKDOWN', DOC, `${DIR}/Other.MARKDOWN`],
	['mdx', './x.mdx', DOC, `${DIR}/x.mdx`],
	['下のフォルダ', 'sub/deep.html', DOC, `${DIR}/sub/deep.html`],
	['上のフォルダ', '../up.png', DOC, 'file:///Users/a/up.png'],
	['root の外(root では絞らない)', '../../../outside.html', DOC, 'file:///outside.html'],
	['絶対パス', '/Users/b/c.pdf', DOC, 'file:///Users/b/c.pdf'],
	['file の絶対 URI', 'file:///Users/b/c.png', DOC, 'file:///Users/b/c.png'],
	['日本語・空白(字面のまま)', './写真 1.png', DOC, `${DIR}/写真 1.png`],
	['日本語・空白(パーセントエンコードは戻す)', './%E5%86%99%E7%9C%9F%201.png', DOC, `${DIR}/写真 1.png`],
	['`#…` 付きは落とす(md)', 'a.md#sec', DOC, `${DIR}/a.md`],
	['`#…` 付きは落とす(html)', './page.html#top', DOC, `${DIR}/page.html`],
	['`?…` 付きは落とす', 'b.png?x', DOC, `${DIR}/b.png`],
	['`?…#…` 付きは落とす', 'b.pdf?x=1#page=2', DOC, `${DIR}/b.pdf`],
	['前後の空白', '  ./a.png  ', DOC, `${DIR}/a.png`],
	['ssh の文書の相対リンク', './a.png', SSH_DOC, `${SSH_DIR}/a.png`],
	['ssh の文書の html', '../site/index.html', SSH_DOC, 'ssh://alice@host.example/srv/site/index.html'],
	['ssh の絶対 URI(ssh のリンクも開く)', 'ssh://bob@other.example/x/y.pdf', DOC, 'ssh://bob@other.example/x/y.pdf'],
	['文書のフォルダ名に # ? %(そのフォルダの中に解く=#845)', './a.png', 'file:///Users/a/b#c/q?r/50% off/plan.md', 'file:///Users/a/b#c/q?r/50% off/a.png'],
];

describe('Issue #401 契約 1: binary 以外の内部リンクは開く(普通のクリック=今のタブを置き換える)', () => {
	test.each(OPENABLE)('%s: %s → open / replace', (_label, href, docUri, uri) => {
		expect(planBodyLinkClick(href, docUri, PLAIN)).toEqual(replace(uri));
	});
});

describe('Issue #401 契約 1: Command + クリックは新しいタブ', () => {
	test.each(OPENABLE)('%s: %s → open / new-tab', (_label, href, docUri, uri) => {
		expect(planBodyLinkClick(href, docUri, META)).toEqual(newTab(uri));
	});
});

describe('Issue #401 契約 1: Shift + クリックは新しい窓(Command と一緒でも Shift が勝つ)', () => {
	test.each(OPENABLE)('%s: %s → new-window', (_label, href, docUri, uri) => {
		expect(planBodyLinkClick(href, docUri, SHIFT)).toEqual(newWindow(uri));
		expect(planBodyLinkClick(href, docUri, SHIFT_META)).toEqual(newWindow(uri));
	});
});

// ---------------------------------------------------------------------------
// 開かない(none)— 修飾キーに関わらず
// ---------------------------------------------------------------------------

/** binary(既知のバイナリの拡張子)— 何もしない(alert も出さない) */
const BINARY: ReadonlyArray<readonly [string, string]> = [
	['zip', './a.zip'],
	['zip(大文字)', './A.ZIP'],
	['docx', './report.docx'],
	['woff2', './font.woff2'],
	['flac(版依存の音声=binary)', './song.flac'],
	['dmg', '../setup.dmg'],
	['`?…` 付きの zip(拡張子は落とした URI で見る)', './b.zip?x'],
	['`#…` 付きの tar', './c.tar#y'],
	['日本語・空白の zip', './資料 1.zip'],
];

/** Vellis の中で開くリンクでないもの(openableLinkUri が null) */
const NOT_OPENABLE: ReadonlyArray<readonly [string, string | null | undefined]> = [
	['null', null],
	['undefined', undefined],
	['空', ''],
	['空白だけ', '   '],
	['`#…` だけ(同じ文書の中)', '#sec'],
	['`#` だけ', '#'],
	['https', 'https://e.example/x.png'],
	['http', 'http://e.example/page.html'],
	['mailto', 'mailto:a@b.example'],
	['tel', 'tel:+81-3-0000-0000'],
	['data', 'data:image/png;base64,iVBORw0KGgo='],
	['javascript', 'javascript:alert(1)'],
	['javascript(大文字・md で終わる)', 'JavaScript:alert(1)//a.md'],
	['javascript(先頭の空白)', '  javascript:alert(1)//x.png'],
	['vbscript', 'vbscript:msgbox(1)//a.png'],
	['vellis-asset', 'vellis-asset://local/Users/a/notes/a.png'],
	['irc', 'irc://irc.example/chan.md'],
	['xmpp', 'xmpp:a@b.example/x.md'],
	['ftp', 'ftp://ftp.example/a.pdf'],
];

describe('Issue #401 契約 1: binary は開かない(none)', () => {
	test.each(BINARY)('%s: %s → none(修飾キーに関わらず)', (_label, href) => {
		for (const mods of [PLAIN, META, SHIFT, SHIFT_META]) {
			expect(planBodyLinkClick(href, DOC, mods)).toEqual(NONE);
			expect(planBodyLinkClick(href, SSH_DOC, mods)).toEqual(NONE);
		}
	});
});

describe('Issue #401 契約 1・5: 外部 URL・`#…`・file/ssh 以外のスキーム・空は開かない(none)', () => {
	test.each(NOT_OPENABLE)('%s: %s → none(修飾キーに関わらず)', (_label, href) => {
		for (const mods of [PLAIN, META, SHIFT, SHIFT_META]) {
			expect(planBodyLinkClick(href, DOC, mods)).toEqual(NONE);
			expect(planBodyLinkClick(href, SSH_DOC, mods)).toEqual(NONE);
		}
	});
});

describe('Issue #401 契約 1: 純関数の性質', () => {
	test('同期で値を返す(Promise でない)・同じ入力に同じ値', () => {
		const a = planBodyLinkClick('./a.png', DOC, PLAIN);
		expect(a).not.toBeInstanceOf(Promise);
		expect(planBodyLinkClick('./a.png', DOC, PLAIN)).toEqual(a);
	});
});

// ---------------------------------------------------------------------------
// 契約 4: 2 つの面が同じ関数を使う(ソース走査)・置き場
// ---------------------------------------------------------------------------

describe('Issue #401 契約 4: 閲覧面と Markdown の面は同じ純関数を使う', () => {
	test('Viewer.svelte(閲覧面の handleClick)は planBodyLinkClick を使う', () => {
		expect(read('src/components/Viewer.svelte')).toMatch(/\bplanBodyLinkClick\s*\(/);
	});
	test('MarkdownEditor.svelte(Markdown の面の navigate)は planBodyLinkClick を使う', () => {
		expect(read('src/components/MarkdownEditor.svelte')).toMatch(/\bplanBodyLinkClick\s*\(/);
	});
});
