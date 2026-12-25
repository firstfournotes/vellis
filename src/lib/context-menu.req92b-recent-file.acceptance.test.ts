/**
 * 要件92 追補b の受け入れテスト(docs/requirements/req-92.md「追補b」契約 1・Issue #897)— RECENT FILES の行の右クリック
 * (unit プロジェクト。純関数の値の固定と `+page.svelte` / `RecentFiles.svelte` のソース走査)
 *
 * 契約 1(追補b): RECENT FILES の行を右クリックすると、窓に 1 つの ContextMenu(要件19・#888 でページ側)に **Open in New Tab**・
 * **Open in New Window** を出す。Open in New Tab はフォーカス中のグループに新しいタブで開く(`workspace.openDocument(doc, 'new-tab')`)、
 * Open in New Window は今の Shift + クリックと同じ(`new_window { path, root }`・root は今の窓の root)【(a) 推奨案】。
 *
 * ## 確定契約(implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- src/lib/context-menu.ts に足す(既存の explorer のファイルの行の項目の表と同じ作り= id・LABELS・enabled)
 * export function buildRecentFileMenu(): ContextMenuItem[];
 * //   [{ id: 'open-in-new-tab', label: 'Open in New Tab', enabled: true },
 * //    { id: 'open-in-new-window', label: 'Open in New Window', enabled: true }]   separatorBefore は付けない
 * export function planRecentFileAction(id: ContextMenuItemId, uri: string, root: string): ContextAction | null;
 * //   'open-in-new-tab'    → { command: 'new-tab', path: uri }                 (Explorer の行と同じ計画=ページの onOpenInNewTab へ)
 * //   'open-in-new-window' → { command: 'new-window', root, path: uri }        (root は**今の窓の root**= Shift + クリックの new_window { path, root } と同じ。
 * //                                                                             Explorer の行の「親フォルダを root に」とは違う)
 * //   それ以外 → null。URI・root は変形しない(符号化も復号もしない。ssh でも null にしない)
 *
 * // --- src/stores/context-menu.svelte.ts に足す
 * recentFile: { uri: string; root: string } | null;                              // $state。ほかのメニューでは null・close() で null
 * openRecentFileAt(uri: string, root: string, x: number, y: number): void;      // entry / viewerUri / dashboardTarget は null・items = buildRecentFileMenu()
 *
 * // --- src/components/ContextMenu.svelte: recentFile があれば planRecentFileAction(id, uri, root) で計画し、既存の分岐へ
 * //     (new-tab → onOpenInNewTab?.(path)・new-window → onOpenInNewWindow(plan))。メニューは実行の前に閉じる(既存の activate の家風)
 * // --- src/components/RecentFiles.svelte: 行(button.recent-files-row)の contextmenu で preventDefault し
 * //     contextMenu.openRecentFileAt(uri, rootUri, e.clientX, e.clientY)。ContextMenu は import も描画もしない(窓に 1 つ=ページ側)
 * // --- src/routes/+page.svelte: ページの <ContextMenu …> の onOpenInNewTab は Explorer の bind(`explorer`)を**経由しない**
 * //     (RECENT FILES は EXPLORER パネルを隠していても出ている。#892 と同じ穴を開けない)。推奨: ページが
 * //     `openForDisplay(uri)` → `workspace.openDocument(doc, 'new-tab')`(失敗は alert(openFileFailedMessage(err))・バイナリは開かない)の
 * //     関数を 1 つ持ち、Explorer の行の Open in New Tab も同じ関数を通す。Explorer の export `openInNewTab` は
 * //     ContextMenu.reload.wiring.test.ts のフィクスチャが呼ぶので**残す**(ページが使わなくなるだけ)
 * ```
 *
 * ## 判定するもの
 * - `buildRecentFileMenu()` の項目列(id・label・enabled・separatorBefore 無し・英語)
 * - `planRecentFileAction` の計画(new-tab は path だけ・new-window は今の root と path・それ以外は null・URI は字面のまま・ssh でも)
 * - 既存の項目の表は変わらない(`buildContextMenu` / `buildTreePaneMenu` / `buildViewerMenu()` の守り)
 * - ソース走査: `+page.svelte` の `<ContextMenu` の `onOpenInNewTab=` の値に `explorer` が出ない・`RecentFiles.svelte` が
 *   `ContextMenu.svelte` を import しない
 *
 * ## 判定しないもの(置き場)
 * - 右クリック → メニュー → 項目 → prop の配線 = RecentFiles.contextmenu.wiring.test.ts(component)
 * - 新しいタブに開く実行列(openForDisplay → workspace.openDocument)は Explorer.newtab.wiring.test.ts が同じ列を見ている
 *
 * ## 判断の記録(test-writer 2026-12-01)
 * - 項目の表は Dashboard のメニュー(`buildRecentFolderMenu` など=Dashboard が実行)ではなく、Explorer の行の表(ページの
 *   `onOpenInNewTab` / `onOpenInNewWindow` が実行)に合わせた。RECENT FILES の行はファイルで、開く先はツリーの行と同じだから
 * - Open in New Window の root を「今の窓の root」にしたのは契約 1 の「今の Shift + クリックと同じ」のとおり。Explorer の行の
 *   メニュー(親フォルダを root に)とは意図して違える。そのため `planContextAction(id, entry)` は使わず別の純関数にした
 * - `+page.svelte` の `onOpenInNewTab` の走査は作りの細部を縛るが、EXPLORER を隠した状態で RECENT FILES の Open in New Tab が
 *   効くことを、+page をマウントせずに固定できる唯一の手がかりなので入れた(置き場の走査= side-layout.context-menu-placement と同じ家風)
 *
 * ## 実装前の見立て(赤の理由)
 * - `buildRecentFileMenu` / `planRecentFileAction` が無い(import で全件赤)。`+page.svelte` の `onOpenInNewTab={(path) => void explorer?.openInNewTab(path)}`
 *   に `explorer` があるので走査が赤。「既存の表の守り」と「RecentFiles が ContextMenu を import しない」は最初から緑(守り)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	buildContextMenu,
	buildRecentFileMenu,
	buildTreePaneMenu,
	buildViewerMenu,
	planRecentFileAction,
	type ContextMenuEntry,
	type ContextMenuItemId,
} from './context-menu';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const ROOT = 'file:///Users/x/notes';
const FILE = `${ROOT}/docs/spec/a.md`;
const SPACED = `${ROOT}/my docs/plan two.md`;
const ENCODED = 'file:///r/a%20b.md';
const SSH_ROOT = 'ssh://alice@host.example:22/srv/notes';
const SSH_FILE = `${SSH_ROOT}/a.md`;

const CJK = /[　-〿぀-ヿ一-鿿＀-￯]/;

// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約8 の 3): Open in New Tab の直後に Open to the Side。2 → 3 項目
// (context-menu.req92-side.acceptance.test.ts が同じ列を固定する)。
describe('追補b 契約 1 (#897): buildRecentFileMenu — Open in New Tab・Open to the Side・Open in New Window の 3 つ', () => {
	test('項目列は [open-in-new-tab, open-to-the-side, open-in-new-window]・ラベルは Explorer の行と同じ英語・全部有効・区切り線の印は無い', () => {
		const items = buildRecentFileMenu();
		expect(items).toEqual([
			{ id: 'open-in-new-tab', label: 'Open in New Tab', enabled: true },
			{ id: 'open-to-the-side', label: 'Open to the Side', enabled: true },
			{ id: 'open-in-new-window', label: 'Open in New Window', enabled: true },
		]);
		for (const item of items) {
			expect(item.separatorBefore ?? false, item.id).toBe(false);
			expect(item.label).not.toMatch(CJK);
		}
	});

	test('ラベルは Explorer のファイルの行の同じ id の項目と同じ綴り', () => {
		const file: ContextMenuEntry = { uri: FILE, name: 'a.md', kind: 'file' };
		const explorer = new Map(buildContextMenu(file).map((i) => [i.id, i.label]));
		for (const item of buildRecentFileMenu()) {
			expect(item.label, item.id).toBe(explorer.get(item.id));
		}
	});

	test('呼ぶたびに同じ(引数も状態も見ない)', () => {
		expect(buildRecentFileMenu()).toEqual(buildRecentFileMenu());
	});
});

describe('追補b 契約 1 (#897): planRecentFileAction(id, uri, root) — 新しいタブ / 新しい窓(Shift + クリックと同じ root)', () => {
	test("'open-in-new-tab' → { command: 'new-tab', path: uri }(root は入らない)", () => {
		expect(planRecentFileAction('open-in-new-tab', FILE, ROOT)).toEqual({ command: 'new-tab', path: FILE });
	});

	test("'open-in-new-window' → { command: 'new-window', root: <今の窓の root>, path: uri }(親フォルダではない)", () => {
		expect(planRecentFileAction('open-in-new-window', FILE, ROOT)).toEqual({ command: 'new-window', root: ROOT, path: FILE });
		// root の直下でなくても root は今の窓の root のまま(= Shift + クリックの new_window { path, root })。
		expect(planRecentFileAction('open-in-new-window', FILE, ROOT)).not.toMatchObject({ root: `${ROOT}/docs/spec` });
	});

	test('URI と root は字面のまま(空白は符号化しない・符号化済みは復号しない)', () => {
		expect(planRecentFileAction('open-in-new-tab', SPACED, ROOT)).toEqual({ command: 'new-tab', path: SPACED });
		expect(planRecentFileAction('open-in-new-window', SPACED, ROOT)).toEqual({ command: 'new-window', root: ROOT, path: SPACED });
		expect(planRecentFileAction('open-in-new-tab', ENCODED, 'file:///r')).toEqual({ command: 'new-tab', path: ENCODED });
		expect(planRecentFileAction('open-in-new-window', ENCODED, 'file:///r')).toEqual({ command: 'new-window', root: 'file:///r', path: ENCODED });
	});

	test('ssh でも null にしない(アプリの中で完結する)', () => {
		expect(planRecentFileAction('open-in-new-tab', SSH_FILE, SSH_ROOT)).toEqual({ command: 'new-tab', path: SSH_FILE });
		expect(planRecentFileAction('open-in-new-window', SSH_FILE, SSH_ROOT)).toEqual({ command: 'new-window', root: SSH_ROOT, path: SSH_FILE });
	});

	test('それ以外の id は null(メニューに無い項目は計画に落とさない)', () => {
		const others: ContextMenuItemId[] = [
			'reveal',
			'open',
			'open-with',
			'reload-file',
			'reload-folder',
			'copy-path',
			'pin-to-bookmarks',
			'unpin-from-bookmarks',
			'duplicate-window',
			'dashboard-open',
			'dashboard-open-in-new-window',
			'move-up',
			'move-down',
			'remove-from-recent-folders',
			'add-folder-bookmark',
			'add-file-bookmark',
		];
		for (const id of others) expect(planRecentFileAction(id, FILE, ROOT), id).toBeNull();
	});
});

// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約8 の 3): ファイルの行は Open to the Side が増えて 9 → 10 項目。ほかは変わらない。
describe('追補b 契約 1 (#897): 既存の項目の表は変わらない(守り)', () => {
	// 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md 契約2 の 5・「要件側更新の承認(案)」4): ツリーの行に
	// open-on-web が増えた(ファイル 9 → 10・フォルダ 6 → 7)。空白・本文は不変。
	// main の取り込み(2026-12-04): 要件92 第3段a の open-to-the-side と合わせてファイルは 11 項目。
	// 要件76 ステージ2 で改めた(2026-12-01 由谷承認・契約19): フォルダの行に open-in-terminal が増えた(7 → 8)。
	// 要件131 で改めた(2026-12-23・仕様の変更に合わせる。根拠= docs/requirements/req-131.md 契約1 の 3): ツリーの行に open-in-browser が増えた(ファイル 11 → 12・フォルダ 8 → 9)。
	test('buildContextMenu(ファイル)は 12 項目・フォルダは 9 項目・空白は 2 項目・本文は 2 項目のまま', () => {
		const file: ContextMenuEntry = { uri: FILE, name: 'a.md', kind: 'file' };
		const dir: ContextMenuEntry = { uri: `${ROOT}/docs`, name: 'docs', kind: 'dir' };
		expect(buildContextMenu(file, file.uri).map((i) => i.id)).toEqual([
			'reveal',
			'open',
			'open-with',
			'open-in-new-tab',
			'open-to-the-side',
			'open-in-new-window',
			'open-on-web',
			'open-in-browser',
			'reload-file',
			'copy-path',
			'pin-to-bookmarks',
			'duplicate-window',
		]);
		expect(buildContextMenu(dir).map((i) => i.id)).toEqual(['reveal', 'open-in-new-window', 'open-on-web', 'open-in-browser', 'open-in-terminal', 'reload-folder', 'copy-path', 'pin-to-bookmarks', 'duplicate-window']);
		expect(buildTreePaneMenu().map((i) => i.id)).toEqual(['reload-folder', 'duplicate-window']);
		expect(buildViewerMenu().map((i) => i.id)).toEqual(['reload-file', 'pin-to-bookmarks']);
	});
});

// ---------------------------------------------------------------------------
// ソース走査(配線の置き場)
// ---------------------------------------------------------------------------

/** `<ContextMenu …>` の開きタグ(属性の `{…}` の中の `>` を越えて読む)。 */
function contextMenuTags(src: string): string[] {
	const out: string[] = [];
	const re = /<ContextMenu\b/g;
	for (const m of src.matchAll(re)) {
		let depth = 0;
		let i = (m.index ?? 0) + m[0].length;
		for (; i < src.length; i += 1) {
			const c = src[i];
			if (c === '{') depth += 1;
			else if (c === '}') depth -= 1;
			else if (c === '>' && depth === 0) break;
		}
		out.push(src.slice(m.index ?? 0, i + 1));
	}
	return out;
}

/** タグの中の `name={…}` の中身(括弧の対応で読む)。無ければ null。 */
function attrExpr(tag: string, name: string): string | null {
	const at = tag.indexOf(`${name}={`);
	if (at === -1) return null;
	let depth = 0;
	const open = at + name.length + 1;
	for (let i = open; i < tag.length; i += 1) {
		if (tag[i] === '{') depth += 1;
		else if (tag[i] === '}') {
			depth -= 1;
			if (depth === 0) return tag.slice(open + 1, i);
		}
	}
	return null;
}

describe('追補b 契約 1 (#897): 配線の置き場(ソース走査)', () => {
	const page = read('src/routes/+page.svelte');
	const recentFiles = read('src/components/RecentFiles.svelte');

	test('+page.svelte の <ContextMenu …> の onOpenInNewTab は Explorer の bind(explorer)を経由しない(EXPLORER を隠していても RECENT FILES から開ける)', () => {
		const tags = contextMenuTags(page);
		expect(tags.length, '+page.svelte に <ContextMenu が 1 つ以上').toBeGreaterThanOrEqual(1);
		for (const tag of tags) {
			const expr = attrExpr(tag, 'onOpenInNewTab');
			expect(expr, `onOpenInNewTab={…} がある: ${tag.slice(0, 80)}…`).not.toBeNull();
			expect(expr, 'Explorer の bind を通らない').not.toMatch(/\bexplorer\b/);
			expect(attrExpr(tag, 'onOpenInNewWindow'), 'onOpenInNewWindow={…} がある(新しい窓の実行列はページ)').not.toBeNull();
		}
	});

	test('RecentFiles.svelte は ContextMenu.svelte を import も描画もしない(窓に 1 つ=ページ側)', () => {
		expect(recentFiles).not.toMatch(/ContextMenu\.svelte/);
		expect(recentFiles).not.toMatch(/<ContextMenu\b/);
	});
});
