/**
 * 要件131(GitHub・GitLab のページを外部のブラウザで開く項目)の受け入れテスト — 右クリックのメニューの純関数
 * (docs/requirements/req-131.md 契約1 の 3・契約2 の 4・2026-12-23。unit プロジェクト)
 *
 * 見る AC: **AC-131-3**(ツリーの行の Open in Browser の位置・有効/無効・計画)・**AC-131-6** の純関数の部分(本文のリンクの上の
 * Open in Browser=表示の面の `buildViewerMenu`・編集の面の `buildEditorContextMenu`)。押した後の動きと、リンクの上かどうかの判定は
 * component プロジェクト(`src/components/ContextMenu.req131.wiring.test.ts`・`Viewer.req131-link.wiring.test.ts`)と +page の走査
 * (`src/lib/req131.page-wiring.acceptance.test.ts`)。
 *
 * ## 実装が満たす口(オーケストレーターの取り決め 3・5。細部は test-writer 決定 2026-12-23)
 *
 * ```ts
 * // --- src/lib/context-menu.ts ---
 * ContextMenuItemId に 'open-in-browser' と 'open-link-in-browser'(LABELS はどちらも 'Open in Browser')
 * buildContextMenu: 'open-in-browser' を 'open-on-web' の直後に。enabled は open-on-web と同じ(webOpenable && !isRemote)
 * planContextAction('open-in-browser', entry) → { command: 'open-in-browser', uri: entry.uri, dir: isDirEntry(entry) }・ssh は null
 * buildViewerMenu(pinned, linkUri): linkUri が Git のホストの URL(`$lib/external-link` の isGitHostLink)なら、先頭は
 *   { id: 'open-link-in-browser', label: 'Open in Browser', enabled: true }(open-in-new-tab は出さない)。ほかは今のまま
 * // --- src/editor/editor-context-menu.ts ---
 * export const EDITOR_MENU_OPEN_IN_BROWSER = 'open-link-in-browser';
 * buildEditorContextMenu({ surface: 'markdown', link }): link が Git のホストの URL なら、先頭に
 *   { kind: 'item', id: EDITOR_MENU_OPEN_IN_BROWSER, label: 'Open in Browser' } と { kind: 'separator' }。code・raw の面には出さない
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-23)
 * - Git のホストの URL は、今ある `linkUri` / `link` の引数で渡す(新しい引数を足さない)。+page の `openViewerAt` は 4 引数のままと
 *   既存のテスト(context-menu.req92b-link-menu)が固定しているため。1 つのリンクの行き先は手元の文書か外の URL のどちらかなので、
 *   Open in New Tab と Open in Browser が同時に出ることはない
 * - Git のホストでない外の URL が渡っても Open in Browser は出ない(念のための守り。呼ぶ側はもともと null を渡す)
 *
 * ## 実装前の見立て(赤の理由)
 * - 'open-in-browser' の項目が無い・計画が open_path に落ちる・Git の URL で Open in New Tab が出る → 赤。「出ない」側の守りは最初から緑
 */
import { afterEach, describe, expect, test } from 'vitest';
import { buildContextMenu, buildViewerMenu, planContextAction, type ContextMenuEntry, type ContextMenuItemId } from './context-menu';
import { setExternalLinkTarget } from './external-link';
import * as editorMenu from '../editor/editor-context-menu';
import type { EditorMenuEntry, EditorSurface } from '../editor/editor-context-menu';

const { buildEditorContextMenu } = editorMenu;
const IN_BROWSER = 'open-in-browser' as ContextMenuItemId;

const localFile: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs/plan.md', name: 'plan.md', kind: 'file' };
const localDir: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs', name: 'docs', kind: 'dir' };
const localSymlink: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs/link', name: 'link', kind: 'symlink' };
const sshFile: ContextMenuEntry = { uri: 'ssh://alice@host:22/srv/repo/docs/plan.md', name: 'plan.md', kind: 'file' };
const sshDir: ContextMenuEntry = { uri: 'ssh://alice@host:22/srv/repo/docs', name: 'docs', kind: 'dir' };
const sshSymlink: ContextMenuEntry = { uri: 'ssh://alice@host:22/srv/repo/docs/link', name: 'link', kind: 'symlink' };
const ALL = [localFile, localDir, localSymlink, sshFile, sshDir, sshSymlink];

const GH = 'https://github.com/firstfournotes/product-vellis/issues/978';
const GL = 'https://gitlab.com/grp/sub/repo';
const EXAMPLE = 'https://example.com/';
const DOC_LINK = 'file:///a/My Docs/other.md';

afterEach(() => {
	setExternalLinkTarget(null);
});

describe('AC-131-3 ツリーの行の Open in Browser(契約1 の 3)', () => {
	test('ファイル・symlink・フォルダの行(ssh も)で Open on Web の直後に 1 つだけ。ラベルは Open in Browser', () => {
		for (const entry of ALL) {
			const items = buildContextMenu(entry, null, false, true);
			const at = items.findIndex((i) => i.id === 'open-on-web');
			expect(at, entry.uri).toBeGreaterThan(-1);
			expect(items[at + 1], entry.uri).toMatchObject({ id: 'open-in-browser', label: 'Open in Browser' });
			expect(items.filter((i) => i.label === 'Open in Browser'), entry.uri).toHaveLength(1);
			expect(items[at]?.label, 'on Web の名前は変わらない').toBe('Open on Web');
		}
	});

	test('有効・無効は、どの組でも Open on Web と同じ(手元の行で作れるときだけ有効・ssh の行は灰色)', () => {
		for (const entry of ALL) {
			for (const openDoc of [null, entry.uri]) {
				for (const pinned of [false, true]) {
					for (const webOpenable of [undefined, false, true]) {
						const items = buildContextMenu(entry, openDoc, pinned, webOpenable);
						const web = items.find((i) => i.id === 'open-on-web');
						const browser = items.find((i) => i.id === IN_BROWSER);
						const local = entry.uri.startsWith('file:');
						expect(browser?.enabled, `${entry.uri} webOpenable=${webOpenable}`).toBe(web?.enabled);
						expect(browser?.enabled, `${entry.uri} webOpenable=${webOpenable}`).toBe(local && webOpenable === true);
					}
				}
			}
		}
	});

	test('計画は { open-in-browser, uri, dir }。ファイル・symlink は dir: false、フォルダは true。URI は変形しない', () => {
		expect(planContextAction(IN_BROWSER, localFile)).toEqual({ command: 'open-in-browser', uri: localFile.uri, dir: false });
		expect(planContextAction(IN_BROWSER, localSymlink)).toEqual({ command: 'open-in-browser', uri: localSymlink.uri, dir: false });
		expect(planContextAction(IN_BROWSER, localDir)).toEqual({ command: 'open-in-browser', uri: localDir.uri, dir: true });
		const encoded: ContextMenuEntry = { uri: 'file:///Users/x/repo/50%25 #1/設計 書.md', name: '設計 書.md', kind: 'file' };
		expect(planContextAction(IN_BROWSER, encoded)).toEqual({ command: 'open-in-browser', uri: encoded.uri, dir: false });
	});

	test('ssh の行の計画は null(灰色の項目の安全網)', () => {
		for (const entry of [sshFile, sshDir, sshSymlink]) expect(planContextAction(IN_BROWSER, entry), entry.uri).toBeNull();
	});

	test('Open on Web の計画は変わらない(契約1 の 4)', () => {
		expect(planContextAction('open-on-web', localFile)).toEqual({ command: 'open-on-web', uri: localFile.uri, dir: false });
		expect(planContextAction('open-on-web', localDir)).toEqual({ command: 'open-on-web', uri: localDir.uri, dir: true });
	});
});

describe('AC-131-6 表示の面のメニュー buildViewerMenu(契約2 の 4)', () => {
	test('Git のホストの URL のリンクの上 → 先頭に Open in Browser。続きは今の 2 つ。Open in New Tab は出ない', () => {
		for (const url of [GH, GL, 'https://gist.github.com/someone/1']) {
			for (const pinned of [false, true]) {
				expect(buildViewerMenu(pinned, url), url).toEqual([{ id: 'open-link-in-browser', label: 'Open in Browser', enabled: true }, ...buildViewerMenu(pinned)]);
			}
		}
	});

	test('窓の root の remote のホストの URL でも出る。登録が無ければ(remote が無ければ)出ない', () => {
		const url = 'https://git.example.co.jp/grp/repo/issues/1';
		const ids = () => buildViewerMenu(false, url).map((i) => String(i.id));
		expect(ids()).not.toContain('open-link-in-browser');
		setExternalLinkTarget({ remoteWebUrl: () => 'https://git.example.co.jp/grp/repo', openWebTab: () => undefined });
		expect(ids()[0]).toBe('open-link-in-browser');
	});

	test('手元の文書へのリンク・https://example.com/・リンクの外では出ない(手元の文書は今の Open in New Tab のまま)', () => {
		const idsOf = (link?: string | null) => buildViewerMenu(false, link).map((i) => String(i.id));
		expect(idsOf(DOC_LINK)).toEqual(['open-in-new-tab', 'reload-file', 'pin-to-bookmarks']);
		expect(idsOf(null)).toEqual(['reload-file', 'pin-to-bookmarks']);
		expect(idsOf()).toEqual(['reload-file', 'pin-to-bookmarks']);
		for (const url of [EXAMPLE, 'http://github.com/a/b', 'https://github.com.evil.example/x']) expect(idsOf(url), url).not.toContain('open-link-in-browser');
	});
});

/** 項目の並び(Format ▸ などの中身は見ない)。 */
function shape(entries: EditorMenuEntry[]): string[] {
	return entries.map((e) => {
		if (e.kind === 'predefined') return `predefined:${e.item}`;
		if (e.kind === 'separator') return '—';
		return `${e.kind}:${e.id}:${e.label}`;
	});
}

describe('AC-131-6 編集の面のメニュー buildEditorContextMenu(契約2 の 4)', () => {
	test('id の綴りは表示の面と同じ open-link-in-browser(メニューバーの id と重ならない)', () => {
		expect((editorMenu as unknown as Record<string, unknown>).EDITOR_MENU_OPEN_IN_BROWSER).toBe('open-link-in-browser');
	});

	test('Markdown の面で Git のホストの URL → 先頭に Open in Browser と区切り線。続きは今の並びそのもの(表の中・Bookmark 済みでも)', () => {
		for (const url of [GH, GL]) {
			for (const pinned of [false, true]) {
				for (const inTable of [false, true]) {
					const without = buildEditorContextMenu({ surface: 'markdown', pinned, inTable });
					const withLink = buildEditorContextMenu({ surface: 'markdown', pinned, inTable, link: url });
					expect(shape(withLink), `${url} pinned=${pinned} inTable=${inTable}`).toEqual(['item:open-link-in-browser:Open in Browser', '—', ...shape(without)]);
					expect(withLink.slice(2)).toEqual(without);
				}
			}
		}
	});

	test('手元の文書へのリンク・https://example.com/・リンクの外では出ない(手元の文書は今の Open in New Tab のまま)', () => {
		const labels = (link: string | null) => shape(buildEditorContextMenu({ surface: 'markdown', pinned: false, link }));
		expect(labels(DOC_LINK)[0]).toBe('item:open-in-new-tab:Open in New Tab');
		for (const link of [DOC_LINK, EXAMPLE, null]) expect(labels(link).filter((s) => s.includes('Open in Browser')), String(link)).toEqual([]);
	});

	test('コードの面・raw の面には出さない(契約2 の 4=Markdown の表示と編集の面だけ)', () => {
		for (const surface of ['code', 'raw'] as EditorSurface[]) {
			const labels = shape(buildEditorContextMenu({ surface, pinned: false, link: GH }));
			expect(labels.filter((s) => s.includes('Open in Browser')), surface).toEqual([]);
		}
	});
});
