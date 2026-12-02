/**
 * 要件92 追補b の受け入れテスト(docs/requirements/req-92.md「追補b」契約 2・3・Issue #898)— 本文のリンクの Open in New Tab(純関数と置き場)
 * (unit プロジェクト。純関数の値の固定と `+page.svelte` のソース走査)
 *
 * 契約 2: 本文のリンク(Markdown の閲覧面・編集面・HTML の表示)で、Vellis の中で開けるリンクを **Command + クリック**すると新しいタブ。
 * 契約 3: 本文のリンクの上で右クリックすると、本文のメニュー(要件80)に **Open in New Tab** を足して出す(リンクの上のときだけ)。
 * 外の URL(http / https)のリンクには出さない。契約 4: 普通のクリック・Shift + クリックは今どおり。
 *
 * ## HTML の表示は範囲外(判断の記録・test-writer 2026-12-01・追補b (d) のとおり記録)
 * HTML の表示は `sandbox=""`(opaque origin・スクリプト無効)の iframe で、リンクのクリックは「iframe が `vellis-asset://link/<token>?href=…` へ
 * 行こうとする → Rust の `on_navigation` が断って `html_link_clicked { url }` を送る」(要件88)。Rust に届くのは URL だけで修飾キーは無く
 * (`src-tauri/src/window/navigation.rs` の payload は `url: String`)、iframe の中の `contextmenu` は親のページ(`+page.svelte` の
 * `.viewer-main` の `oncontextmenu`)に届かない(別オリジンのフレームのイベントは越えない)。したがって HTML の表示では Command + クリックも
 * リンクの上の右クリックも拾えない。契約 2・3 は **Markdown の閲覧面・編集面だけ**で固定し、HTML の表示は範囲外とする(契約 4 の
 * 「普通のクリックは今どおり」は要件88 のテストがそのまま守る)。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- src/lib/context-menu.ts に足す
 * /** リンクの href(原文の綴り・相対でも絶対でも)から、Vellis の中で開ける行き先のアプリの形の URI。開けないリンクは null。 *\/
 * export function openableLinkUri(href: string | null | undefined, docUri: string): string | null;
 * //   null / 空(空白だけ)→ null。http / https / mailto / tel / data(`isExternal`)→ null。`#…`(文書の中)→ null。
 * //   file / ssh 以外のスキーム(javascript: など)→ null。それ以外は `resolveAppUri(href, docUri)`(#845 と同じ: フォルダ名の # ? % でも
 * //   その文書のフォルダの中に解け、パスは字面のまま・`#…` `?…` は落とす)。解けなければ null(投げない)。
 * //   拡張子では絞らない(.md 以外=.html / .pdf / .png も Vellis で開けるものとして返す)
 * export function buildViewerMenu(pinned?: boolean, linkUri?: string | null): ContextMenuItem[];
 * //   linkUri があれば **先頭**に { id: 'open-in-new-tab', label: 'Open in New Tab', enabled: true }(separatorBefore 無し)、続けて今の
 * //   [reload-file, pin|unpin]。無ければ(省略・null)今の 2 つのまま
 *
 * // --- src/stores/context-menu.svelte.ts
 * linkUri: string | null;                                                       // $state。本文のメニューをリンクの上で開いたときの行き先。ほかでは null・close() で null
 * openViewerAt(x: number, y: number, docUri?: string | null, linkUri?: string | null): void;   // items = buildViewerMenu(pinned, linkUri ?? null)
 * // --- src/components/ContextMenu.svelte: entry の無いメニューで 'open-in-new-tab' かつ linkUri があれば { command: 'new-tab', path: linkUri } → onOpenInNewTab?.(path)
 *
 * // --- src/editor/editor-context-menu.ts(編集面=ネイティブのメニュー・要件74 第2段 2-6)
 * export interface EditorContextMenuInput { surface; inTable?; pinned; active?; link?: string | null }
 * //   link があれば **先頭**に { kind: 'item', id: 'open-in-new-tab', label: 'Open in New Tab' } と { kind: 'separator' }。無ければ今の並び
 * // --- src/editor/editor-context-menu-handler.ts: event.target の閉じた <a>(host の中)の href を openableLinkUri(href, target.uri) で解き
 * //   link に渡す。onAction 'open-in-new-tab' → openForDisplay(link) → workspace.openDocument(doc, 'new-tab')(失敗は alert(openFileFailedMessage))
 *
 * // --- src/components/MarkdownEditor.svelte(編集面の Command + クリック=契約 2): handleClickEvent → navigate(href, { newWindow: shiftKey, newTab: metaKey })
 * //   相当。Shift が勝つ(Command + Shift は新しい窓=ツリーと同じ)。開く先は workspace.openDocument(doc, metaKey ? 'new-tab' : 'replace')
 * // --- src/components/Viewer.svelte(閲覧面= ssh / 閾値超えの Markdown の `a[data-vellis-link]`): handleClick も同じ(metaKey → 'new-tab')
 * // --- src/routes/+page.svelte: handleViewerContextMenu で e.target の閉じた <a> から openableLinkUri(href, 今の文書の URI) を解き、
 * //   contextMenu.openViewerAt(x, y, docUri, linkUri) の **4 引数**で開く(リンクの上でなければ null)
 * ```
 *
 * ## 判定しないもの(置き場)
 * - ContextMenu の描画と項目の実行 = ContextMenu.link.wiring.test.ts(component)
 * - 編集面・閲覧面の Command + クリックと、編集面のリンクの上の右クリック = Viewer.req92b-link-newtab.wiring.test.ts(component)
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - Open in New Tab の位置は**先頭**(ブラウザのリンクのメニューと同じ=リンクに効く項目を上に、文書に効く Reload File / Pin を下に)。
 *   区切り線は ContextMenu(自前)では引かない(今の規則=Duplicate Window の前だけ)。編集面(ネイティブ)は Cut / Copy / Paste の
 *   塊と分けるため区切り線を 1 本入れる
 * - `openableLinkUri` は拡張子で絞らない(Explorer の行の Open in New Tab と同じく「Vellis で表示できるものは開く」)。一方、
 *   Command + クリックの対象は今の航行(`.md` / `.markdown` / `.mdx` だけ)のまま=契約 4 の「今どおり」を優先。.md 以外のリンクの
 *   Command + クリックは固定しない(開発版で気になれば Issue)
 * - `+page.svelte` の走査は「`openViewerAt(` の呼び出しが 4 引数」と「`openableLinkUri(` を使う」の 2 点(リンクの検出の規則を
 *   編集面(editor-context-menu-handler)と同じ 1 つの純関数に寄せるため。e.target から <a> を探す書き方は縛らない)
 *
 * ## 実装前の見立て(赤の理由)
 * - `openableLinkUri` が無い(import で全件赤)。`buildViewerMenu(false, LINK)` が 2 項目のまま・`buildEditorContextMenu({ link })` が今の並びのまま・
 *   `+page.svelte` の `openViewerAt(e.clientX, e.clientY)` が 2 引数 → 赤。「link 無しは今のまま」は最初から緑(守り)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { buildViewerMenu, openableLinkUri } from './context-menu';
import { RELOAD_FILE_LABEL } from './reload-file';
import { buildEditorContextMenu, type EditorMenuEntry } from '../editor/editor-context-menu';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const DOC = 'file:///a/My Docs/plan.md';
const LINK = 'file:///a/My Docs/other.md';
const CJK = /[　-〿぀-ヿ一-鿿＀-￯]/;

describe('追補b 契約 2・3 (#898): openableLinkUri(href, docUri) — Vellis の中で開けるリンクだけアプリの形の URI に', () => {
	test('相対のリンクは文書のフォルダから解け、パスは字面のまま(空白・日本語・符号化済みは戻す)', () => {
		expect(openableLinkUri('./other.md', DOC)).toBe(LINK);
		expect(openableLinkUri('other.md', DOC)).toBe(LINK);
		expect(openableLinkUri('sub/deep.md', DOC)).toBe('file:///a/My Docs/sub/deep.md');
		expect(openableLinkUri('../up.md', DOC)).toBe('file:///a/up.md');
		expect(openableLinkUri('./メモ 1.md', DOC)).toBe('file:///a/My Docs/メモ 1.md');
		expect(openableLinkUri('notes%20two.md', DOC)).toBe('file:///a/My Docs/notes two.md');
		expect(openableLinkUri('50%off.md', DOC)).toBe('file:///a/My Docs/50%off.md');
	});

	test('`#…` `?…` の付いた別のファイルは、それを落とした URI(開いた先で位置へは跳ばない)', () => {
		expect(openableLinkUri('other.md#sec', DOC)).toBe(LINK);
		expect(openableLinkUri('other.md?x=1#sec', DOC)).toBe(LINK);
	});

	test('絶対の URI(閲覧面の a[data-vellis-link] の href= URL の形)はアプリの形に戻す。ssh も', () => {
		expect(openableLinkUri('file:///a/My%20Docs/other.md', DOC)).toBe(LINK);
		expect(openableLinkUri('file:///a/My Docs/other.md', DOC)).toBe(LINK);
		expect(openableLinkUri('ssh://alice@h:22/srv/x.md', 'ssh://alice@h:22/srv/doc.md')).toBe('ssh://alice@h:22/srv/x.md');
		expect(openableLinkUri('../x.md', 'ssh://alice@h:22/srv/notes/doc.md')).toBe('ssh://alice@h:22/srv/x.md');
	});

	test('文書のフォルダ名に # ? % があっても、そのフォルダの中に解ける(#845 と同じ)', () => {
		expect(openableLinkUri('other.md', 'file:///a/b#c/doc.md')).toBe('file:///a/b#c/other.md');
		expect(openableLinkUri('other.md', 'file:///a/q?r/doc.md')).toBe('file:///a/q?r/other.md');
		expect(openableLinkUri('other.md', 'file:///a/50% off/doc.md')).toBe('file:///a/50% off/other.md');
	});

	test('拡張子では絞らない(.html / .pdf / .png も Vellis で開けるものとして返す)', () => {
		expect(openableLinkUri('./spec.html', DOC)).toBe('file:///a/My Docs/spec.html');
		expect(openableLinkUri('./spec.pdf', DOC)).toBe('file:///a/My Docs/spec.pdf');
		expect(openableLinkUri('img/fig.png', DOC)).toBe('file:///a/My Docs/img/fig.png');
	});

	test('外の URL(http / https / mailto / tel / data)は null(メニューに出さない)', () => {
		for (const href of ['https://e.example/x', 'http://e.example/x', 'HTTPS://E.example/', 'mailto:a@e.example', 'tel:+81', 'data:text/plain,hi']) {
			expect(openableLinkUri(href, DOC), href).toBeNull();
		}
	});

	test('文書の中へのリンク(`#…` だけ)・javascript: などほかのスキームは null', () => {
		for (const href of ['#sec', '#', 'javascript:alert(1)', 'vbscript:x', 'blob:abc', 'about:blank', 'vellis-asset://local/a/x.md']) {
			expect(openableLinkUri(href, DOC), href).toBeNull();
		}
	});

	test('href が無い・空・空白だけは null。文書の URI が URL でなくても投げずに null', () => {
		expect(openableLinkUri(null, DOC)).toBeNull();
		expect(openableLinkUri(undefined, DOC)).toBeNull();
		expect(openableLinkUri('', DOC)).toBeNull();
		expect(openableLinkUri('   ', DOC)).toBeNull();
		expect(() => openableLinkUri('other.md', 'not a uri')).not.toThrow();
		expect(openableLinkUri('other.md', 'not a uri')).toBeNull();
	});
});

describe('追補b 契約 3 (#898): buildViewerMenu(pinned, linkUri) — リンクの上では先頭に Open in New Tab', () => {
	test('linkUri あり → [open-in-new-tab, reload-file, pin-to-bookmarks]。pinned なら 3 つ目が unpin', () => {
		expect(buildViewerMenu(false, LINK)).toEqual([
			{ id: 'open-in-new-tab', label: 'Open in New Tab', enabled: true },
			{ id: 'reload-file', label: RELOAD_FILE_LABEL, enabled: true },
			{ id: 'pin-to-bookmarks', label: 'Pin to Bookmarks', enabled: true },
		]);
		expect(buildViewerMenu(true, LINK)).toEqual([
			{ id: 'open-in-new-tab', label: 'Open in New Tab', enabled: true },
			{ id: 'reload-file', label: RELOAD_FILE_LABEL, enabled: true },
			{ id: 'unpin-from-bookmarks', label: 'Unpin from Bookmarks', enabled: true },
		]);
		expect(buildViewerMenu(undefined, LINK).map((i) => i.id)).toEqual(['open-in-new-tab', 'reload-file', 'pin-to-bookmarks']);
	});

	test('linkUri 無し(省略・null)は今の 2 つのまま(要件80・83 のテストがそのまま緑)', () => {
		const two = [
			{ id: 'reload-file', label: RELOAD_FILE_LABEL, enabled: true },
			{ id: 'pin-to-bookmarks', label: 'Pin to Bookmarks', enabled: true },
		];
		expect(buildViewerMenu()).toEqual(two);
		expect(buildViewerMenu(false)).toEqual(two);
		expect(buildViewerMenu(false, null)).toEqual(two);
		expect(buildViewerMenu(false, undefined)).toEqual(two);
		expect(buildViewerMenu(true, null).map((i) => i.id)).toEqual(['reload-file', 'unpin-from-bookmarks']);
	});

	test('区切り線の印は付けない・ラベルは英語', () => {
		for (const item of [...buildViewerMenu(false, LINK), ...buildViewerMenu(true, LINK)]) {
			expect(item.separatorBefore ?? false, item.id).toBe(false);
			expect(item.label).not.toMatch(CJK);
		}
	});
});

function shape(entries: EditorMenuEntry[]): string[] {
	return entries.map((e) => {
		if (e.kind === 'predefined') return `predefined:${e.item}`;
		if (e.kind === 'separator') return '—';
		if (e.kind === 'item') return `item:${e.id}:${e.label}`;
		return `submenu:${e.id}:${e.label}`;
	});
}

describe('追補b 契約 3 (#898): buildEditorContextMenu({ …, link }) — 編集面(ネイティブ)のリンクの上では先頭に Open in New Tab と区切り線', () => {
	test('link あり → 先頭に item:open-in-new-tab と —、続けて今の並び(Markdown・pinned の両方)', () => {
		for (const pinned of [false, true]) {
			const without = buildEditorContextMenu({ surface: 'markdown', pinned });
			const withLink = buildEditorContextMenu({ surface: 'markdown', pinned, link: LINK });
			expect(shape(withLink), `pinned=${pinned}`).toEqual(['item:open-in-new-tab:Open in New Tab', '—', ...shape(without)]);
			expect(withLink.slice(2), '後ろは今の並びそのもの').toEqual(without);
		}
	});

	test('表の中(inTable)でも先頭は同じ。Format ▸ / Table ▸ はそのまま後ろに残る', () => {
		const without = buildEditorContextMenu({ surface: 'markdown', pinned: false, inTable: true });
		const withLink = buildEditorContextMenu({ surface: 'markdown', pinned: false, inTable: true, link: LINK });
		expect(shape(withLink)).toEqual(['item:open-in-new-tab:Open in New Tab', '—', ...shape(without)]);
		expect(shape(withLink)).toContain('submenu:ctx-table-menu:Table');
	});

	test('link 無し(省略・null・undefined)は今の並びのまま(要件74 のテストがそのまま緑)', () => {
		for (const surface of ['markdown', 'code', 'raw'] as const) {
			const base = buildEditorContextMenu({ surface, pinned: false });
			expect(buildEditorContextMenu({ surface, pinned: false, link: null })).toEqual(base);
			expect(buildEditorContextMenu({ surface, pinned: false, link: undefined })).toEqual(base);
			expect(shape(base).some((s) => s.includes('open-in-new-tab')), surface).toBe(false);
		}
	});

	test('Open in New Tab のラベルは本文のメニュー(ContextMenu)と同じ綴り・英語', () => {
		const entry = buildEditorContextMenu({ surface: 'markdown', pinned: false, link: LINK })[0];
		expect(entry).toMatchObject({ kind: 'item', id: 'open-in-new-tab', label: 'Open in New Tab' });
		expect(buildViewerMenu(false, LINK)[0]?.label).toBe('Open in New Tab');
		if (entry.kind === 'item') expect(entry.label).not.toMatch(CJK);
	});
});

// ---------------------------------------------------------------------------
// ソース走査(+page.svelte の本文の右クリック)
// ---------------------------------------------------------------------------

/** `name(` の呼び出しの引数の文字列を全部返す(文字列リテラルを飛ばして括弧を数える。定義と import は除く)。 */
function callArgs(code: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`(?<![\\w$])${name.replace(/\./g, '\\.')}\\s*\\(`, 'g');
	for (const m of code.matchAll(re)) {
		const idx = m.index ?? 0;
		const before = code.slice(Math.max(0, idx - 40), idx);
		if (/function\s+$/.test(before) || /\bimport\b[^;]*$/.test(before)) continue;
		const open = idx + m[0].length - 1;
		let depth = 0;
		let quote: string | null = null;
		for (let i = open; i < code.length; i += 1) {
			const c = code[i];
			if (quote !== null) {
				if (c === '\\') i += 1;
				else if (c === quote) quote = null;
				continue;
			}
			if (c === "'" || c === '"' || c === '`') quote = c;
			else if (c === '(' || c === '[' || c === '{') depth += 1;
			else if (c === ')' || c === ']' || c === '}') {
				depth -= 1;
				if (depth === 0) {
					out.push(code.slice(open + 1, i));
					break;
				}
			}
		}
	}
	return out;
}

/** 引数の文字列を最上位のコンマで分ける。 */
function splitArgs(args: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let start = 0;
	for (let i = 0; i < args.length; i += 1) {
		const c = args[i];
		if (quote !== null) {
			if (c === '\\') i += 1;
			else if (c === quote) quote = null;
			continue;
		}
		if (c === "'" || c === '"' || c === '`') quote = c;
		else if (c === '(' || c === '[' || c === '{') depth += 1;
		else if (c === ')' || c === ']' || c === '}') depth -= 1;
		else if (c === ',' && depth === 0) {
			parts.push(args.slice(start, i).trim());
			start = i + 1;
		}
	}
	const last = args.slice(start).trim();
	if (last !== '') parts.push(last);
	return parts;
}

describe('追補b 契約 3 (#898): +page.svelte の本文の右クリックはリンクの行き先を ContextMenu のストアへ渡す(ソース走査)', () => {
	const page = read('src/routes/+page.svelte');

	test('contextMenu.openViewerAt( の呼び出しは 4 引数(x, y, 文書の URI, リンクの行き先)', () => {
		const calls = callArgs(page, 'contextMenu.openViewerAt');
		expect(calls.length, '+page.svelte に openViewerAt の呼び出しが 1 つ以上').toBeGreaterThanOrEqual(1);
		for (const args of calls) {
			expect(splitArgs(args).length, `openViewerAt(${args})`).toBe(4);
		}
	});

	test('openableLinkUri を $lib/context-menu から使う(リンクの検出の規則を 1 か所に)', () => {
		expect(page).toMatch(/\bopenableLinkUri\s*\(/);
	});
});
