/**
 * 要件92 第1段の受け入れテスト(docs/requirements/req-92.md)— `+page.svelte` の組み立て(ソース走査)
 * (unit プロジェクト。契約1 の 1・契約3(Find in Folder は Explorer と入れ替わらない)・契約4 の 2・5・契約6 の 1・契約21)
 *
 * 画面の 3 領域(Left Sidebar・Main Area・Right Sidebar)は `+page.svelte` が組む。左右は `Sidebar` の部品、仕切りは
 * `SideDivider`、中央は今の `.viewer-stack`(第1段では 1 文書のまま)。パネルの中身(Explorer / RecentFiles / FindInFolder /
 * MarkList)は `+page.svelte` が snippet で `Sidebar` に渡す(root・entries・ハンドラを持つのは +page)。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-11-30)
 * - import: `Sidebar` = `'../components/layout/Sidebar.svelte'`・`SideDivider` = `'../components/layout/SideDivider.svelte'`・
 *   `panelRegistry` = `'$lib/layout/panel-registry'`・`loadSideLayout` / `saveSideLayout` / `watchSideLayout` = `'$lib/layout/persist'`・
 *   4 つの MENU_* イベント名と `announceSideLayoutState` = `'$lib/layout/side-layout-menu'`
 * - `<Sidebar side="left" …>` と `<Sidebar side="right" …>` がちょうど 1 つずつ。どちらも `layout=`・`panels=`・`width=`・
 *   `onLayoutChange=` を渡す。`<SideDivider side="left" …>` / `<SideDivider side="right" …>` もちょうど 1 つずつで `onCollapse=` を渡す
 * - `<Explorer`・`<RecentFiles`・`<FindInFolder`・`<MarkList` は +page.svelte に残る(パネルの中身)。~~`<FindInFolder` の `onClose=` は
 *   SEARCH パネルを隠す(`'find-in-folder'` を含む)~~ → 要件92 #889 で改めた(2026-12-06 由谷承認 (ar)): Close は部品の見出し行から
 *   SEARCH パネルの見出しの右端(`actions` snippet の `data-testid="find-in-folder-close"`)へ移り、その `onclick` が SEARCH パネルを隠す
 * - 消すもの: `{#if showFindInFolder}` の入れ替え・`.explorer-pane`・`.find-in-folder-pane`・`.pane-divider`・`findInFolderOpen`・
 *   `showFindInFolder`・`showRecentFiles`・`explorerWidth`・`$lib/pane-resize` と `$lib/recent-files-section` の import
 *   (幅・開閉・高さは配置の一部=`$lib/layout/persist` が移し替える)
 * - MENU_FIND_IN_FOLDER_EVENT の受け口(`handleMenuFindInFolder`)は SEARCH パネルを出して入力欄にフォーカス
 *   (`'find-in-folder'` と `find-in-folder-input` を含む)。MENU_RECENT_FILES_EVENT の受け口(`handleMenuRecentFiles`)は
 *   RECENT FILES パネルを出して畳みを解き `reveal()`(`'recent-files'` と `reveal(` を含む・`findInFolderOpen` は見ない)
 * - 4 つの MENU_* を listen する。配置を変えるたびに `saveSideLayout(` と `announceSideLayoutState(`。起動時に `loadSideLayout(`、
 *   他の窓の変更は `watchSideLayout(` で追う
 * - ~~`<StatusBar` に `onToggleLeftSidebar=` / `onToggleRightSidebar=`(契約6 の 1 の StatusBar のボタン)~~
 *   → 要件92 追補a で改めた(2026-12-01 由谷承認): 左右の切り替えボタンはタイトルバーの帯(TitleBar)へ移し、StatusBar には渡さない
 *   (追補a 契約5)。帯の配線は `title-bar.page-wiring.acceptance.test.ts`
 * - `'show_marks'` の受け口(`--marks` / 開発用)は MARKS パネルを出す(`'marks'` を含む)
 * - `.viewer-stack` の `data-zoom-region="viewer"` は今のまま(zoom-target.acceptance.test.ts が見る)
 *
 * ## 判断の記録(test-writer 2026-11-30)
 * - 第1段では `Workbench.svelte` を作らず、+page.svelte が左右の `Sidebar` と仕切りを直接置く(中央が部品になる第2段で
 *   `Workbench` / `MainArea` に移す)。設計記録 §2 の形は第2段から
 * - FindInFolder の Close ボタンは「SEARCH パネルを隠す」に読み替える(今まで=Explorer に戻す)
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// 要件92 #889 で改めた(2026-12-06 由谷承認 (ar)): actions snippet の枝とボタンの切り出し。
import { actionsBranch, buttonsIn } from './panel-actions-scan.testkit';

const PAGE_PATH = resolve(__dirname, '../../routes/+page.svelte');
const page = () => readFileSync(PAGE_PATH, 'utf-8');

/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

/**
 * `<Name …>` の開始タグを全部(`<NameX` は除く)。属性の `{…}` の中の `>` でタグを切らないよう波括弧の深さを数える。
 */
function openingTags(src: string, name: string): string[] {
	const out: string[] = [];
	const re = new RegExp(`<${name}(?=[\\s/>])`, 'g');
	for (const m of src.matchAll(re)) {
		const start = m.index ?? 0;
		let depth = 0;
		for (let i = start; i < src.length; i++) {
			const c = src[i];
			if (c === '{') depth++;
			else if (c === '}') depth = Math.max(0, depth - 1);
			else if (c === '>' && depth === 0) {
				out.push(src.slice(start, i + 1));
				break;
			}
		}
	}
	return out;
}

/** `function name(` / `async function name(` の本体(対応する閉じ波括弧まで)。 */
function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(async\\s+)?function\\s+${name}\\s*\\(`));
	expect(at, `+page.svelte must define function ${name}(`).toBeGreaterThanOrEqual(0);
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

/** `listen(EVENT, …)` の第 2 引数以降(対応する閉じ括弧まで)。 */
function listenArgs(src: string, event: string): string {
	const at = src.search(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
	expect(at, `+page.svelte must listen(${event}, …)`).toBeGreaterThanOrEqual(0);
	const open = src.indexOf('(', at);
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		const c = src[i];
		if (c === '(') depth++;
		else if (c === ')') {
			depth--;
			if (depth === 0) return src.slice(open, i + 1);
		}
	}
	throw new Error(`unterminated listen(${event}`);
}

describe('契約1 の 1: +page.svelte が左右の Sidebar と仕切りを置く', () => {
	test('Sidebar / SideDivider を部品の置き場から import する', () => {
		const src = page();
		expect(src).toMatch(/import Sidebar from '\.\.\/components\/layout\/Sidebar\.svelte'/);
		expect(src).toMatch(/import SideDivider from '\.\.\/components\/layout\/SideDivider\.svelte'/);
	});

	test('<Sidebar side="left"> と <Sidebar side="right"> がちょうど 1 つずつ。layout / panels / width / onLayoutChange を渡す', () => {
		const tags = openingTags(withoutComments(page()), 'Sidebar');
		expect(tags, '<Sidebar …> twice').toHaveLength(2);
		const left = tags.filter((t) => /\bside=["']left["']/.test(t));
		const right = tags.filter((t) => /\bside=["']right["']/.test(t));
		expect(left).toHaveLength(1);
		expect(right).toHaveLength(1);
		for (const tag of tags) {
			for (const prop of ['layout', 'panels', 'width', 'onLayoutChange']) {
				expect(tag, `<Sidebar …> passes ${prop}=`).toMatch(new RegExp(`(^|\\s)${prop}=`));
			}
		}
	});

	test('<SideDivider side="left"> と <SideDivider side="right"> がちょうど 1 つずつで onCollapse を渡す(仕切りのダブルクリック=契約6 の 3)', () => {
		const tags = openingTags(withoutComments(page()), 'SideDivider');
		expect(tags).toHaveLength(2);
		expect(tags.filter((t) => /\bside=["']left["']/.test(t))).toHaveLength(1);
		expect(tags.filter((t) => /\bside=["']right["']/.test(t))).toHaveLength(1);
		for (const tag of tags) expect(tag).toMatch(/(^|\s)onCollapse=/);
	});

	test('中央の .viewer-stack は data-zoom-region="viewer" のまま(第1段は 1 文書)', () => {
		const tag = openingTags(page(), 'div').find((t) => t.includes('class="viewer-stack"'));
		expect(tag).toBeTruthy();
		expect(tag).toMatch(/data-zoom-region=["']viewer["']/);
	});
});

describe('契約3: パネルの中身は +page.svelte が持ち、Find in Folder は Explorer と入れ替わらない', () => {
	test('<Explorer・<RecentFiles・<FindInFolder・<MarkList が残る', () => {
		const src = withoutComments(page());
		for (const name of ['Explorer', 'RecentFiles', 'FindInFolder', 'MarkList']) {
			expect(openingTags(src, name).length, `<${name} …>`).toBeGreaterThanOrEqual(1);
		}
	});

	test('入れ替えの分岐 {#if showFindInFolder} と左ペインの器(.explorer-pane / .find-in-folder-pane / .pane-divider)が無い', () => {
		const src = withoutComments(page());
		expect(src).not.toContain('{#if showFindInFolder}');
		expect(src).not.toMatch(/class="explorer-pane"/);
		expect(src).not.toMatch(/class="find-in-folder-pane"/);
		expect(src).not.toMatch(/class="pane-divider"/);
		expect(src).not.toMatch(/\.explorer-pane\b/);
		expect(src).not.toMatch(/\.find-in-folder-pane\b/);
		expect(src).not.toMatch(/\.pane-divider\b/);
	});

	test('左ペインの状態(findInFolderOpen / showFindInFolder / showRecentFiles / explorerWidth)を持たない', () => {
		const src = withoutComments(page());
		for (const ident of ['findInFolderOpen', 'showFindInFolder', 'showRecentFiles', 'explorerWidth', 'preferredExplorerWidth', 'explorerPaneHeight']) {
			expect(src, `+page.svelte must not use ${ident}`).not.toMatch(new RegExp(`\\b${ident}\\b`));
		}
	});

	test('$lib/pane-resize と $lib/recent-files-section は import しない(幅・開閉・高さは配置の保存値へ移し替え)', () => {
		const src = withoutComments(page());
		expect(src).not.toMatch(/from\s+'\$lib\/pane-resize'/);
		expect(src).not.toMatch(/from\s+'\$lib\/recent-files-section'/);
		expect(src).not.toMatch(/\b(savePaneWidth|loadPaneWidth|clampPaneWidth)\(/);
	});

	// 要件92 #889 で改めた(2026-12-06 由谷承認 (ar)): Close は `<FindInFolder onClose>` でなく、SEARCH パネルの見出しの右端
	// (actions snippet の `data-testid="find-in-folder-close"`)にある。その onclick が SEARCH パネルを隠すことを見る。
	test("SEARCH パネルの見出しの Close(find-in-folder-close)は SEARCH パネルを隠す(hidePanel と 'find-in-folder' を含む)", () => {
		const src = withoutComments(page());
		expect(openingTags(src, 'FindInFolder')[0], '<FindInFolder …> still exists').toBeTruthy();
		const close = buttonsIn(actionsBranch(src, 'find-in-folder')).find((b) => b.attr('data-testid') === 'find-in-folder-close');
		expect(close, '<button data-testid="find-in-folder-close"> in the actions snippet').toBeTruthy();
		const onclick = close?.attr('onclick') ?? '';
		expect(onclick).toMatch(/\bhidePanel\s*\(/);
		expect(onclick).toContain("'find-in-folder'");
	});

	test("MENU_FIND_IN_FOLDER_EVENT の受け口は SEARCH パネルを出して入力欄にフォーカス('find-in-folder' と find-in-folder-input)", () => {
		const src = withoutComments(page());
		expect(src).toMatch(/listen\(\s*MENU_FIND_IN_FOLDER_EVENT\s*,/);
		const body = functionBody(src, 'handleMenuFindInFolder');
		expect(body).toContain("'find-in-folder'");
		expect(body).toContain('find-in-folder-input');
		expect(body).not.toMatch(/\bfindInFolderOpen\b/);
	});

	test("MENU_RECENT_FILES_EVENT の受け口は RECENT FILES パネルを出して畳みを解き reveal()('recent-files' と reveal()", () => {
		const src = withoutComments(page());
		expect(src).toMatch(/listen\(\s*MENU_RECENT_FILES_EVENT\s*,/);
		const body = functionBody(src, 'handleMenuRecentFiles');
		expect(body).toContain("'recent-files'");
		expect(body).toMatch(/\breveal\(\)/);
		expect(body).not.toMatch(/\bfindInFolderOpen\b/);
	});

	test("'show_marks' の受け口は MARKS パネルを出す('marks' を含む)", () => {
		const src = withoutComments(page());
		const args = listenArgs(src, "'show_marks'");
		expect(args).toContain("'marks'");
	});
});

// 要件92 第1段で改めた(2026-11-30 由谷承認・周回 2・reviewer P3-1): ズームの対象の判別(契約15 の 4 の第1段分)は「ポインタが
// サイド領域の上ならパネル側」。`resolveZoomTarget` の `explorerShown` には EXPLORER パネルの有無ではなく「どちらかのサイド領域が
// 描かれているか」(`isSideShown(layout, 'left') || isSideShown(layout, 'right')`=`sidebarShown`)を渡す。Explorer を隠して
// RECENT FILES だけ出しているときも、サイド領域の上ではパネル側に当たる。
// 要件92 第1段で改めた(#888・2026-12-01 由谷指示): `viewerContextMenuMode` の `menuAvailable` は `explorerShown` に依存しない
// (ContextMenu はページ側に 1 つ。置き場の契約は side-layout.context-menu-placement.acceptance.test.ts)。
describe('契約15 の 4(第1段分・P3-1): resolveZoomTarget にはサイド領域が描かれているか(sidebarShown)を渡す', () => {
	test("isSideShown を $lib/layout/side-layout から import し、sidebarShown = $derived(… isSideShown(…, 'left') … isSideShown(…, 'right') …) を持つ", () => {
		const src = withoutComments(page());
		expect(page()).toMatch(/import\s*\{[^}]*\bisSideShown\b[^}]*\}\s*from\s*'\$lib\/layout\/side-layout'/);
		const decl = /\bsidebarShown\s*=\s*\$derived(?:\.by)?\(([\s\S]*?)\);/.exec(src);
		expect(decl, '+page.svelte declares `sidebarShown = $derived(…)`').toBeTruthy();
		const expr = (decl as RegExpExecArray)[1];
		expect(expr).toMatch(/isSideShown\([^)]*'left'\s*\)/);
		expect(expr).toMatch(/isSideShown\([^)]*'right'\s*\)/);
		expect(expr).toMatch(/\|\|/);
	});

	test('resolveZoomTarget({ … explorerShown: sidebarShown }) — explorerShown(EXPLORER パネルの有無)は渡さない', () => {
		const src = withoutComments(page());
		const at = src.indexOf('resolveZoomTarget(');
		expect(at, '+page.svelte calls resolveZoomTarget(').toBeGreaterThanOrEqual(0);
		let depth = 0;
		let end = -1;
		for (let i = src.indexOf('(', at); i < src.length; i++) {
			if (src[i] === '(') depth++;
			else if (src[i] === ')' && --depth === 0) {
				end = i;
				break;
			}
		}
		const call = src.slice(at, end + 1);
		expect(call).toMatch(/explorerShown\s*:\s*sidebarShown\b/);
		expect(call).not.toMatch(/explorerShown\s*:\s*explorerShown\b/);
		expect(call).not.toMatch(/\bexplorerShown\s*[,}]/);
	});

	// 要件92 第1段で改めた(#888・2026-12-01 由谷指示): 以前は「menuAvailable は explorerShown のまま(ContextMenu は Explorer の中)」。
	// ContextMenu をページ側へ出したので、EXPLORER パネルを隠しても・Left Sidebar を畳んでも本文の右クリックのメニューが出る。
	test('viewerContextMenuMode の menuAvailable は explorerShown に依存しない(ContextMenu はページ側=#888)', () => {
		const src = withoutComments(page());
		const at = src.indexOf('viewerContextMenuMode(');
		expect(at).toBeGreaterThanOrEqual(0);
		const call = src.slice(at, src.indexOf('})', at) + 2);
		expect(call).toMatch(/\bmenuAvailable\s*:/);
		expect(call).not.toMatch(/menuAvailable\s*:\s*[^,}\n]*\b(explorerShown|sidebarShown|isPanelShown|isSideShown|sideLayout)\b/);
	});
});

describe('契約4 の 2・5、契約6 の 1、契約21: 配置の読み書き・他の窓への追従・メニューのイベント・StatusBar のボタン', () => {
	test('登録簿・保存・メニューのモジュールを import する', () => {
		const src = page();
		expect(src).toMatch(/import\s*\{[^}]*\bpanelRegistry\b[^}]*\}\s*from\s*'\$lib\/layout\/panel-registry'/);
		expect(src).toMatch(/import\s*\{[^}]*\bloadSideLayout\b[^}]*\}\s*from\s*'\$lib\/layout\/persist'/);
		expect(src).toMatch(/import\s*\{[^}]*\bsaveSideLayout\b[^}]*\}\s*from\s*'\$lib\/layout\/persist'/);
		expect(src).toMatch(/import\s*\{[^}]*\bwatchSideLayout\b[^}]*\}\s*from\s*'\$lib\/layout\/persist'/);
		expect(src).toMatch(/import\s*\{[^}]*\bannounceSideLayoutState\b[^}]*\}\s*from\s*'\$lib\/layout\/side-layout-menu'/);
	});

	test('起動時に loadSideLayout(・変更のたびに saveSideLayout( と announceSideLayoutState(・他の窓は watchSideLayout( で追う', () => {
		const src = withoutComments(page());
		expect(src).toMatch(/\bloadSideLayout\(/);
		expect(src).toMatch(/\bsaveSideLayout\(/);
		expect(src).toMatch(/\bannounceSideLayoutState\(/);
		expect(src).toMatch(/\bwatchSideLayout\(/);
		// 登録簿はフラグから組む(marks は ai_marks の下)
		expect(src).toMatch(/\bpanelRegistry\(/);
	});

	test('4 つの MENU_* イベントを $lib/layout/side-layout-menu から import して listen する', () => {
		const src = withoutComments(page());
		for (const event of ['MENU_SHOW_LEFT_SIDEBAR_EVENT', 'MENU_SHOW_RIGHT_SIDEBAR_EVENT', 'MENU_TOGGLE_PANEL_EVENT', 'MENU_RESET_PANEL_LAYOUT_EVENT']) {
			expect(page()).toMatch(new RegExp(`import\\s*\\{[^}]*\\b${event}\\b[^}]*\\}\\s*from\\s*'\\$lib\\/layout\\/side-layout-menu'`));
			expect(src, `listen(${event}, …)`).toMatch(new RegExp(`listen(<[^>]*>)?\\(\\s*${event}\\s*,`));
		}
	});

	// 要件92 追補a で改めた(2026-12-01 由谷承認): 左右の切り替えボタンは StatusBar からタイトルバーの帯(TitleBar)へ(追補a 契約5)。
	// 第1段の契約6 の 1「左右の端のボタン」は TitleBar が引き継ぐ(title-bar.page-wiring.acceptance.test.ts が見る)。
	test('<StatusBar …> は 1 つのまま。onToggleLeftSidebar / onToggleRightSidebar は渡さない(ボタンは TitleBar へ=要件92 追補a 契約5)', () => {
		const tags = openingTags(withoutComments(page()), 'StatusBar');
		expect(tags).toHaveLength(1);
		expect(tags[0]).not.toMatch(/(^|\s)onToggleLeftSidebar=/);
		expect(tags[0]).not.toMatch(/(^|\s)onToggleRightSidebar=/);
		expect(openingTags(withoutComments(page()), 'TitleBar')).toHaveLength(1);
	});

	test('+page.svelte は配置を localStorage に直接書かない(保存は $lib/layout/persist の中だけ)', () => {
		for (const line of withoutComments(page()).split('\n')) {
			if (/localStorage/.test(line)) expect(line, '+page.svelte must not touch the side layout storage itself').not.toMatch(/side-layout|sideLayout/i);
		}
	});
});
