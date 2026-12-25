/**
 * 要件76(ターミナル)ステージ2 周回1 の受け入れテスト — ツリーのフォルダの右クリック「Open in Terminal」の純関数
 * (docs/requirements/req-76.md「## ステージ2 の見直し(2026-12-08・由谷)」の 8・本文 AC-76-33・契約2・5。unit プロジェクト)
 *
 * 見る AC: **AC-76-33** `buildContextMenu` の結果に、フォルダでだけ `open-in-terminal`(ラベル 'Open in Terminal'・ssh でも有効)。
 * ファイル・symlink には無い。`planContextAction('open-in-terminal', folder)` がそのフォルダを作業ディレクトリにした新しいターミナルの計画を返す。
 * 押したときの配線(ContextMenu.svelte → +page でフォーカス中のグループの今のタブの右に terminal のタブ・`terminal_spawn` に cwd を渡す・
 * Rust で root の配下かを確かめる)は周回2。
 *
 * 既存の並びの固定(context-menu.acceptance.test.ts・menu-language.acceptance.test.ts・context-menu.req92b-recent-file.acceptance.test.ts・
 * context-menu.req93-open-on-web.acceptance.test.ts・context-menu.req92-side.acceptance.test.ts・ContextMenu.bookmarks.wiring.test.ts・
 * ContextMenu.reload.wiring.test.ts)は、契約19 の承認(2026-12-01 由谷・ステージ2 の見直しの「既存テストの書き換え」)の範囲で、
 * フォルダの行の id 列・ラベル・enabled 列・項目数だけを +1 項目にした。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/lib/context-menu.ts ---
 * ContextMenuItemId に 'open-in-terminal'(LABELS: 'Open in Terminal')。
 * フォルダの行: 'reveal', 'open-in-new-window', 'open-on-web', 'open-in-terminal', 'reload-folder', 'copy-path', pin, 'duplicate-window'(8 項目)
 *   enabled は常に true(ssh の行でも=ssh の root では ssh -t で開く。契約6・見直し後の 8・9)
 * ファイル・symlink の行・ツリーの空白・本文・RECENT FILES のメニューは今のまま(open-in-terminal は無い)
 * export type OpenInTerminalAction = { command: 'open-in-terminal'; cwd: string };   // ContextAction の union に足す。cwd は行の URI のまま
 * planContextAction('open-in-terminal', dir) → { command: 'open-in-terminal', cwd: dir.uri }(ssh でも null にしない=リモート判定より手前)
 * planContextAction('open-in-terminal', file | symlink) → null(出さない項目の安全網)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - 位置は Open on Web の直後(Reveal in Finder・Open in New Window・Open on Web と「開く」系の並びの末尾。要件93 の Open on Web が
 *   「Open in New Window の直後」に入ったのと同じ考え)。代案= Reveal in Finder の直後(VS Code の並び)
 * - 計画は作業ディレクトリの URI だけを持つ(`cwd`)。root は Rust が窓のセッションから引いて確かめる(契約5・16-4=フロントの root を信用しない)ので
 *   計画に入れない。URI は変形しない(符号化も復号もしない)
 * - ツリーの空白(root そのもの)のメニューには足さない(見直し後の 8 は「フォルダの行」だけ。root で開くのは New Terminal Tab)
 */
import { describe, expect, test } from 'vitest';
import {
	buildContextMenu,
	buildRecentFileMenu,
	buildTreePaneMenu,
	buildViewerMenu,
	planContextAction,
	type ContextMenuEntry,
	type ContextMenuItemId,
} from './context-menu';

const localFile: ContextMenuEntry = { uri: 'file:///Users/x/notes/plan.md', name: 'plan.md', kind: 'file' };
const localDir: ContextMenuEntry = { uri: 'file:///Users/x/notes/docs', name: 'docs', kind: 'dir' };
const localSymlink: ContextMenuEntry = { uri: 'file:///Users/x/notes/link', name: 'link', kind: 'symlink' };
const sshFile: ContextMenuEntry = { uri: 'ssh://alice@host:2222/srv/notes/plan.md', name: 'plan.md', kind: 'file' };
const sshDir: ContextMenuEntry = { uri: 'ssh://alice@host:2222/srv/notes/docs', name: 'docs', kind: 'dir' };
const sshSymlink: ContextMenuEntry = { ...sshFile, kind: 'symlink' };

const OPEN_IN_TERMINAL = 'open-in-terminal' as ContextMenuItemId;

function ids(items: ReturnType<typeof buildContextMenu>) {
	return items.map((i) => i.id);
}

describe('AC-76-33 Open in Terminal はフォルダの行にだけある(契約2)', () => {
	// 要件131 で改めた(2026-12-23・仕様の変更に合わせる。根拠= docs/requirements/req-131.md 契約1 の 3): フォルダの行の Open on Web と Open in Terminal の間に Open in Browser(8 → 9 項目)。ファイル・symlink は 11 → 12 項目。
	test('フォルダの行: Open on Web・Open in Browser の直後・9 項目・ラベル Open in Terminal・有効', () => {
		const items = buildContextMenu(localDir, null, false, true);
		expect(ids(items)).toEqual([
			'reveal',
			'open-in-new-window',
			'open-on-web',
			'open-in-browser',
			'open-in-terminal',
			'reload-folder',
			'copy-path',
			'pin-to-bookmarks',
			'duplicate-window',
		]);
		expect(items.find((i) => i.id === OPEN_IN_TERMINAL)).toEqual({ id: 'open-in-terminal', label: 'Open in Terminal', enabled: true });
	});

	test('ssh のフォルダの行でも有効(ssh の root では ssh -t で開く=契約6)', () => {
		const items = buildContextMenu(sshDir);
		expect(ids(items)).toEqual([
			'reveal',
			'open-in-new-window',
			'open-on-web',
			'open-in-browser',
			'open-in-terminal',
			'reload-folder',
			'copy-path',
			'pin-to-bookmarks',
			'duplicate-window',
		]);
		expect(items.find((i) => i.id === OPEN_IN_TERMINAL)).toEqual({ id: 'open-in-terminal', label: 'Open in Terminal', enabled: true });
	});

	test('開いている文書・Bookmark 済み・Web のページの有無に左右されない(常に有効)', () => {
		for (const dir of [localDir, sshDir]) {
			for (const openDocUri of [undefined, null, dir.uri, localFile.uri]) {
				for (const pinned of [false, true]) {
					for (const webOpenable of [false, true]) {
						const item = buildContextMenu(dir, openDocUri, pinned, webOpenable).find((i) => i.id === OPEN_IN_TERMINAL);
						expect(item, `${dir.uri} ${openDocUri} ${pinned} ${webOpenable}`).toEqual({
							id: 'open-in-terminal',
							label: 'Open in Terminal',
							enabled: true,
						});
					}
				}
			}
		}
	});

	test('ファイル・symlink の行には無い(local・ssh とも 12 項目のまま)', () => {
		for (const entry of [localFile, localSymlink, sshFile, sshSymlink]) {
			const items = buildContextMenu(entry, entry.uri, false, true);
			expect(ids(items), entry.uri).not.toContain('open-in-terminal');
			expect(items, entry.uri).toHaveLength(12);
		}
	});

	test('ツリーの空白・本文・RECENT FILES のメニューには無い(今のまま)', () => {
		expect(ids(buildTreePaneMenu())).toEqual(['reload-folder', 'duplicate-window']);
		expect(ids(buildViewerMenu())).toEqual(['reload-file', 'pin-to-bookmarks']);
		expect(ids(buildViewerMenu(false, 'file:///Users/x/notes/b.md'))).toEqual(['open-in-new-tab', 'reload-file', 'pin-to-bookmarks']);
		expect(ids(buildRecentFileMenu())).toEqual(['open-in-new-tab', 'open-to-the-side', 'open-in-new-window']);
	});

	test('ラベルは英語(CJK なし)', () => {
		const label = buildContextMenu(localDir).find((i) => i.id === OPEN_IN_TERMINAL)?.label ?? '';
		expect(label).toBe('Open in Terminal');
		expect(label).not.toMatch(/[　-〿぀-ヿ一-鿿＀-￯]/);
	});
});

describe("AC-76-33 planContextAction('open-in-terminal', folder) → そのフォルダを作業ディレクトリにした新しいターミナル", () => {
	test('local のフォルダ → { command: open-in-terminal, cwd: フォルダの URI }', () => {
		expect(planContextAction(OPEN_IN_TERMINAL, localDir)).toEqual({ command: 'open-in-terminal', cwd: 'file:///Users/x/notes/docs' });
	});

	test('ssh のフォルダでも null にしない(cwd は ssh:// の URI のまま)', () => {
		expect(planContextAction(OPEN_IN_TERMINAL, sshDir)).toEqual({ command: 'open-in-terminal', cwd: 'ssh://alice@host:2222/srv/notes/docs' });
	});

	test('URI は変形しない(符号化も復号もしない)', () => {
		const encoded: ContextMenuEntry = { uri: 'file:///Users/x/my%20notes/a%20b', name: 'a b', kind: 'dir' };
		expect(planContextAction(OPEN_IN_TERMINAL, encoded)).toEqual({ command: 'open-in-terminal', cwd: 'file:///Users/x/my%20notes/a%20b' });
		const raw: ContextMenuEntry = { uri: 'file:///Users/x/my notes/メモ', name: 'メモ', kind: 'dir' };
		expect(planContextAction(OPEN_IN_TERMINAL, raw)).toEqual({ command: 'open-in-terminal', cwd: 'file:///Users/x/my notes/メモ' });
	});

	test('ファイル・symlink の行では null(出さない項目の安全網)', () => {
		for (const entry of [localFile, localSymlink, sshFile, sshSymlink]) {
			expect(planContextAction(OPEN_IN_TERMINAL, entry), entry.uri).toBeNull();
		}
	});
});
