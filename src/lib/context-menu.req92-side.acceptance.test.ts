/**
 * 要件92 第3段a の受け入れテスト(docs/requirements/req-92.md 契約8 の 3・AC-92-6)— 右クリックの **Open to the Side** の純関数と置き場
 * (unit プロジェクト。クリックの入口と ContextMenu の配線は src/components/open-to-the-side.wiring.test.ts)
 *
 * 契約8 の 3: **Option + クリック**・右クリックの **Open to the Side**: 右隣のグループに開く。右隣が無ければ右へ分割して開く(VS Code と同じ
 * 鍵と言葉)。純関数(tabs.ts の `openDocument(…, 'side')`)と store(`workspace.openDocument(doc, 'side')`)は第3段a の最初の周回で入った
 * (group-tree.acceptance / workspace.groups.wiring)。ここはその**入口**=右クリックのメニューの項目と計画。
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-03)
 * - `$lib/context-menu` の `ContextMenuItemId` に `'open-to-the-side'`、`LABELS` に `'Open to the Side'`(英語固定=要件51・要件35 ①)
 * - `buildContextMenu(entry)`: ファイル・symlink の行で **Open in New Tab の直後・Open in New Window の直前**に 1 つ。常に有効(ssh でも=
 *   アプリの中で完結する)。フォルダの行には出さない。9 → 10 項目
 * - `buildRecentFileMenu()`: `[open-in-new-tab, open-to-the-side, open-in-new-window]`(Open in New Tab の直後)。全部有効・区切り線なし
 * - 計画: `planContextAction('open-to-the-side', file)` と `planRecentFileAction('open-to-the-side', uri, root)` → `{ command: 'side', path: <URI> }`
 *   (`ContextAction` に `{ command: 'side'; path: string }` を足す。URI は字面のまま・root は入らない)
 * - `ContextMenu.svelte`: prop `onOpenToTheSide?: (path: string) => void`。`action.command === 'side'` で `onOpenToTheSide?.(action.path)`
 *   (`onOpenInNewTab` と同じ形。メニューは実行の前に閉じる)
 * - `+page.svelte`: `<ContextMenu … onOpenToTheSide={…}>` を渡し、その実行列は開いた文書を `workspace.openDocument(doc, 'side')` に渡す
 *   (Open in New Tab の `openInNewTabFromMenu` と同じ列を 'side' で。バイナリは開かない・失敗は 1 回知らせる)
 *
 * ## 判断の記録(test-writer 2026-12-03・推奨で進めた)
 * - **Open to the Side を出す面**: ツリーのファイル・symlink の行と RECENT FILES の行(契約8 の 2 で Open in New Tab を出している 2 つの面)。
 *   本文のリンクのメニュー(追補b 契約 3)には出さない。理由: オーケストレーターの指示の Option + クリックの列挙(ツリー・Recent Files・
 *   検索の結果)に合わせ、追補b の面(リンク)は契約8 の 2 を広げた追補の範囲なので別に決める。代案=リンクのメニューにも足す(Open in New Tab
 *   の直後)。足すなら ContextMenu.link.wiring / context-menu.req92b-link-menu.acceptance / Viewer.req92b-link-newtab.wiring の項目列を改める
 * - 検索の結果の行には右クリックのメニューが無いので Open to the Side も無し(Option + クリックだけ)
 * - 計画の `command` の名前は `'side'`(`OpenHow` と同じ綴り。`'new-tab'` が `OpenHow` の 'new-tab' と同じ綴りなのにそろえる)
 *
 * ## 書き換えた既存テスト(2026-11-30 由谷承認・契約8 の範囲。注記を付けた)
 * - context-menu.acceptance(9 項目の列 ×5・AC-62-12 の「open-in-new-window の直前」)・menu-language.acceptance(9 項目の列・enabled の列)・
 *   context-menu.req92b-recent-file.acceptance(2 項目 → 3・守りの 9 → 10)・RecentFiles.contextmenu.wiring(ラベル 2 → 3 ×3)・
 *   ContextMenu.bookmarks.wiring(ファイルの行のラベル 9 → 10)
 *
 * ## 実装前の見立て(赤の理由)
 * - `'open-to-the-side'` が id の表に無く、メニューにも計画にも出ない → 項目列・計画・置き場の走査が赤
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
	buildContextMenu,
	buildRecentFileMenu,
	buildTreePaneMenu,
	buildViewerMenu,
	planContextAction,
	planRecentFileAction,
	type ContextMenuEntry,
	type ContextMenuItemId,
} from './context-menu';
import { CJK } from '$lib/cjk.testkit';

const REPO_ROOT = resolve(__dirname, '../..');
const read = (rel: string) => readFileSync(resolve(REPO_ROOT, rel), 'utf8');

const ROOT = 'file:///Users/x/notes';
const FILE = `${ROOT}/docs/spec/a.md`;
const SPACED = `${ROOT}/my docs/plan two.md`;
const SSH_ROOT = 'ssh://alice@host.example:22/srv/notes';
const SSH_FILE = `${SSH_ROOT}/plan.md`;

// 実装前は `'open-to-the-side'` が ContextMenuItemId に無い。型だけを通し、判定は値で行う(実装後も同じ字面でよい)。
const SIDE = 'open-to-the-side' as unknown as ContextMenuItemId;
const ids = (items: { id: string }[]) => items.map((i) => i.id as string);

const localFile: ContextMenuEntry = { uri: FILE, name: 'a.md', kind: 'file' };
const localSymlink: ContextMenuEntry = { uri: `${ROOT}/link.md`, name: 'link.md', kind: 'symlink' };
const localDir: ContextMenuEntry = { uri: `${ROOT}/docs`, name: 'docs', kind: 'dir' };
const sshFile: ContextMenuEntry = { uri: SSH_FILE, name: 'plan.md', kind: 'file' };
const sshDir: ContextMenuEntry = { uri: `${SSH_ROOT}/docs`, name: 'docs', kind: 'dir' };

// ---------------------------------------------------------------------------
// 契約8 の 3 — ツリーの行(buildContextMenu)
// ---------------------------------------------------------------------------

// main の取り込み(2026-12-04): 要件93 の open-on-web(Open in New Window の直後・webOpenable を渡さなければ灰色・フォルダにも)を足して、ファイル 11 項目・フォルダ 7 項目。
describe('契約8 の 3: buildContextMenu — ファイル・symlink の行に "Open to the Side"(Open in New Tab の直後・Open in New Window の直前)', () => {
	// 要件131 で改めた(2026-12-23・仕様の変更に合わせる。根拠= docs/requirements/req-131.md 契約1 の 3): open-on-web の直後に open-in-browser(灰色の条件は open-on-web と同じ)。ファイル 11 → 12 項目・フォルダ 8 → 9 項目。
	test('local ファイル: 12 項目。open-in-new-tab の直後・open-in-new-window の直前に 1 つ。ラベル "Open to the Side"・有効', () => {
		// webOpenable=true は要件93 の open-on-web を有効にするためだけ(「すべて有効」の判定を保つ)。
		const items = buildContextMenu(localFile, localFile.uri, false, true);
		expect(ids(items)).toEqual([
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
		const idx = ids(items).indexOf('open-to-the-side');
		expect(items[idx]).toEqual({ id: 'open-to-the-side', label: 'Open to the Side', enabled: true });
		expect(items.every((i) => i.enabled)).toBe(true);
	});

	test('symlink もファイルと同じ位置に 1 つ', () => {
		const items = buildContextMenu(localSymlink, localSymlink.uri);
		expect(ids(items).filter((id) => id === 'open-to-the-side')).toHaveLength(1);
		const idx = ids(items).indexOf('open-to-the-side');
		expect(ids(items)[idx - 1]).toBe('open-in-new-tab');
		expect(ids(items)[idx + 1]).toBe('open-in-new-window');
	});

	// 要件76 ステージ2 で改めた(2026-12-01 由谷承認・契約19): フォルダの行に open-in-terminal が増えて 7 → 8 項目。
	test('フォルダには出さない(local / ssh とも 9 項目のまま=要件93 の open-on-web・要件131 の open-in-browser・要件76 の open-in-terminal だけが増えた)', () => {
		expect(ids(buildContextMenu(localDir))).not.toContain('open-to-the-side');
		expect(ids(buildContextMenu(sshDir))).not.toContain('open-to-the-side');
		expect(buildContextMenu(localDir)).toHaveLength(9);
		expect(buildContextMenu(sshDir)).toHaveLength(9);
	});

	test('ssh のファイル / symlink でも有効(アプリの中で完結する=Open in New Tab と同じ理由)。reveal / open / open-with の無効は変わらない', () => {
		const items = buildContextMenu(sshFile);
		expect(ids(items)).toEqual([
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
		expect(items.map((i) => i.enabled)).toEqual([false, false, false, true, true, true, false, false, false, true, true, true]); // open-on-web(7 番目=要件93)と open-in-browser(8 番目=要件131)は ssh では灰色
		expect(buildContextMenu({ ...sshFile, kind: 'symlink' }).find((i) => (i.id as string) === 'open-to-the-side')?.enabled).toBe(true);
	});

	test('ラベルは英語固定(要件51)。Open in New Tab と同じ綴りの系(Open …)', () => {
		const item = buildContextMenu(localFile).find((i) => (i.id as string) === 'open-to-the-side');
		expect(item?.label).toBe('Open to the Side');
		expect(item?.label).not.toMatch(CJK);
	});

	test('ツリーの空白・本文(リンクでない)のメニューには出ない(判断の記録: 出す面はツリーの行と RECENT FILES の行)', () => {
		expect(ids(buildTreePaneMenu())).toEqual(['reload-folder', 'duplicate-window']);
		expect(ids(buildViewerMenu())).toEqual(['reload-file', 'pin-to-bookmarks']);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 3 — RECENT FILES の行(buildRecentFileMenu)
// ---------------------------------------------------------------------------

describe('契約8 の 3: buildRecentFileMenu — Open in New Tab・Open to the Side・Open in New Window の 3 つ', () => {
	test('項目列は [open-in-new-tab, open-to-the-side, open-in-new-window]・全部有効・区切り線の印は無い', () => {
		const items = buildRecentFileMenu();
		expect(items).toEqual([
			{ id: 'open-in-new-tab', label: 'Open in New Tab', enabled: true },
			{ id: 'open-to-the-side', label: 'Open to the Side', enabled: true },
			{ id: 'open-in-new-window', label: 'Open in New Window', enabled: true },
		]);
		for (const item of items) expect(item.separatorBefore ?? false, item.id).toBe(false);
	});

	test('ラベルは Explorer のファイルの行の同じ id の項目と同じ綴り', () => {
		const explorer = new Map(buildContextMenu(localFile).map((i) => [i.id as string, i.label]));
		for (const item of buildRecentFileMenu()) expect(item.label, item.id).toBe(explorer.get(item.id as string));
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 3 — 計画(planContextAction / planRecentFileAction)
// ---------------------------------------------------------------------------

describe("契約8 の 3: 'open-to-the-side' の計画は { command: 'side', path: <URI> }(URI は字面のまま・root は入らない)", () => {
	test('ツリーの行(planContextAction)', () => {
		expect(planContextAction(SIDE, localFile)).toEqual({ command: 'side', path: FILE });
		expect(planContextAction(SIDE, localSymlink)).toEqual({ command: 'side', path: localSymlink.uri });
		expect(planContextAction(SIDE, { uri: SPACED, name: 'plan two.md', kind: 'file' })).toEqual({ command: 'side', path: SPACED });
		expect(planContextAction(SIDE, sshFile)).toEqual({ command: 'side', path: SSH_FILE });
	});

	test('フォルダの行では null(メニューに無い項目は計画に落とさない)', () => {
		expect(planContextAction(SIDE, localDir)).toBeNull();
	});

	test('RECENT FILES の行(planRecentFileAction)', () => {
		expect(planRecentFileAction(SIDE, FILE, ROOT)).toEqual({ command: 'side', path: FILE });
		expect(planRecentFileAction(SIDE, SPACED, ROOT)).toEqual({ command: 'side', path: SPACED });
		expect(planRecentFileAction(SIDE, SSH_FILE, SSH_ROOT)).toEqual({ command: 'side', path: SSH_FILE });
	});

	test("既存の計画は変わらない('open-in-new-tab' → new-tab・'open-in-new-window' → new-window)", () => {
		expect(planContextAction('open-in-new-tab', localFile)).toEqual({ command: 'new-tab', path: FILE });
		expect(planRecentFileAction('open-in-new-tab', FILE, ROOT)).toEqual({ command: 'new-tab', path: FILE });
		expect(planRecentFileAction('open-in-new-window', FILE, ROOT)).toEqual({ command: 'new-window', root: ROOT, path: FILE });
	});
});

// ---------------------------------------------------------------------------
// 置き場(ソース走査)
// ---------------------------------------------------------------------------

/** `<Name …>` の開きタグ(属性の `{…}` の中の `>` を越えて読む)。 */
function openingTags(src: string, name: string): string[] {
	const out: string[] = [];
	for (const m of src.matchAll(new RegExp(`<${name}\\b`, 'g'))) {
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

/** `function <name>(` の本体(括弧の対応で読む)。無ければ ''。 */
function functionBody(src: string, name: string): string {
	const at = src.search(new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`));
	if (at < 0) return '';
	const open = src.indexOf('{', src.indexOf(')', at));
	let depth = 0;
	for (let i = open; i < src.length; i++) {
		if (src[i] === '{') depth++;
		else if (src[i] === '}' && --depth === 0) return src.slice(open, i + 1);
	}
	return '';
}

describe('契約8 の 3: 配線の置き場(ソース走査)', () => {
	const strip = (src: string) =>
		src
			.replace(/<!--[\s\S]*?-->/g, '')
			.replace(/\/\*[\s\S]*?\*\//g, '')
			.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');

	test("ContextMenu.svelte は prop onOpenToTheSide を持ち、command 'side' の計画でそれを呼ぶ(onOpenInNewTab と同じ形)", () => {
		const src = strip(read('src/components/ContextMenu.svelte'));
		expect(src).toMatch(/\bonOpenToTheSide\b/);
		expect(src).toMatch(/action\.command\s*===\s*'side'/);
		expect(src).toMatch(/onOpenToTheSide\?\.\(\s*action\.path\s*\)/);
	});

	test("+page.svelte の <ContextMenu …> は onOpenToTheSide を渡し、その実行列は workspace.openDocument(…, 'side') に至る", () => {
		const src = strip(read('src/routes/+page.svelte'));
		const tags = openingTags(src, 'ContextMenu');
		expect(tags.length, '+page.svelte renders <ContextMenu …>').toBeGreaterThanOrEqual(1);
		for (const tag of tags) {
			const expr = attrExpr(tag, 'onOpenToTheSide');
			expect(expr, `onOpenToTheSide on ${tag.slice(0, 40)}…`).not.toBeNull();
			// 直接 'side' を書くか、呼んでいる関数の本体が 'side' で workspace.openDocument を呼ぶ。
			let text = expr ?? '';
			for (const m of text.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)) text += functionBody(src, m[1]);
			expect(text).toContain("'side'");
			expect(text).toMatch(/workspace\.openDocument\(/);
		}
	});

	test("Explorer.svelte / RecentFiles.svelte / FindInFolder.svelte は Option(altKey)で 'side' を選ぶ(Option + クリック=契約8 の 3)", () => {
		for (const rel of ['src/components/Explorer.svelte', 'src/components/RecentFiles.svelte', 'src/components/FindInFolder.svelte']) {
			const src = strip(read(rel));
			expect(src, rel).toMatch(/\baltKey\b/);
			expect(src, rel).toContain("'side'");
		}
	});
});
