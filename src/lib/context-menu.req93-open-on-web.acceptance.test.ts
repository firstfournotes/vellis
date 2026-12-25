/**
 * 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — ツリーの右クリックの Open on Web
 * (docs/requirements/req-93.md・2026-12-03。unit プロジェクト)
 *
 * 見る AC: **AC-93-10** の「ツリーの右クリックに Open on Web がある」(契約2 の 5)。既存の並びの固定(context-menu.acceptance.test.ts・
 * menu-language.acceptance.test.ts・context-menu.req92b-recent-file.acceptance.test.ts)は承認(案)3 の範囲で項目を足す分だけ更新済み。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- src/lib/context-menu.ts ---
 * ContextMenuItemId に 'open-on-web'(LABELS: 'Open on Web')。
 * ファイル・symlink の行: … 'open-in-new-window', 'open-on-web', 'reload-file', …(10 項目 → main の取り込み(2026-12-04)で要件92 第3段a の 'open-to-the-side' が入り 11 項目)
 * フォルダの行:          'reveal', 'open-in-new-window', 'open-on-web', 'reload-folder', 'copy-path', pin, 'duplicate-window'(7 項目)
 * /** webOpenable = その行のページの URL を作れる(root が GitHub / GitLab のリポジトリで、行がその中)。呼ぶ側(store)が決めて渡す。省略= false。 *\/
 * export function buildContextMenu(entry, openDocUri?: string | null, pinned = false, webOpenable = false): ContextMenuItem[];
 *   Open on Web の enabled = webOpenable && !isRemote(entry.uri)   (ssh は段階1 では常に灰色=契約12)
 * export type OpenOnWebAction = { command: 'open-on-web'; uri: string; dir: boolean };   // ContextAction の union に足す
 * planContextAction('open-on-web', entry) → { command: 'open-on-web', uri: entry.uri, dir: isDirEntry(entry) }・ssh は null
 *
 * // --- src/stores/context-menu.svelte.ts ---
 * openAt(entry, x, y, openDocUri?, pinned?, webOpenable?) → buildContextMenu(entry, openDocUri, pinned ?? …, webOpenable ?? false)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - 位置は Open in New Window の直後(「開く」系の並びに置く)。代案=Reload の後
 * - 「作れないとき灰色」の判定(リポジトリ・ホスト・root の中)は Rust の `web_tab_repository` の答えが要るので、純関数は呼ぶ側から真偽で
 *   受け取る(buildContextMenu の 4 つ目の引数)。symlink はファイルと同じ扱い(dir: false)
 * - ssh の行は webOpenable が true でも灰色(段階1)。計画も null
 */
import { describe, expect, test } from 'vitest';
import { buildContextMenu, planContextAction, type ContextMenuEntry } from './context-menu';

const localFile: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs/plan.md', name: 'plan.md', kind: 'file' };
const localDir: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs', name: 'docs', kind: 'dir' };
const localSymlink: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs/link', name: 'link', kind: 'symlink' };
const sshFile: ContextMenuEntry = { uri: 'ssh://alice@host:22/srv/repo/docs/plan.md', name: 'plan.md', kind: 'file' };
const sshDir: ContextMenuEntry = { uri: 'ssh://alice@host:22/srv/repo/docs', name: 'docs', kind: 'dir' };

function openOnWeb(items: ReturnType<typeof buildContextMenu>) {
	return items.find((i) => i.id === 'open-on-web');
}

describe('AC-93-10 Open on Web の項目(契約2 の 5)', () => {
	// 要件131 で改めた(2026-12-23・仕様の変更に合わせる。根拠= docs/requirements/req-131.md 契約1 の 3): open-on-web の直後に open-in-browser。ファイル・symlink 11 → 12 項目・フォルダ 8 → 9 項目。
	test('ファイル・symlink・フォルダの行にあり、Open in New Window の直後', () => {
		for (const entry of [localFile, localSymlink]) {
			const ids = buildContextMenu(entry, null, false, true).map((i) => i.id);
			// main の取り込み(2026-12-04): 要件92 第3段a の open-to-the-side(Open in New Tab の直後)が入り 11 項目。
			expect(ids, entry.kind).toEqual([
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
				'duplicate-window'
			]);
		}
		// 要件76 ステージ2 で改めた(2026-12-01 由谷承認・契約19): フォルダの行の open-on-web の直後に open-in-terminal(8 項目)。
		expect(buildContextMenu(localDir, null, false, true).map((i) => i.id)).toEqual([
			'reveal',
			'open-in-new-window',
			'open-on-web',
			'open-in-browser',
			'open-in-terminal',
			'reload-folder',
			'copy-path',
			'pin-to-bookmarks',
			'duplicate-window'
		]);
	});

	test('ラベルは Open on Web(英語)', () => {
		expect(openOnWeb(buildContextMenu(localFile, null, false, true))?.label).toBe('Open on Web');
		expect(openOnWeb(buildContextMenu(localDir, null, false, true))?.label).toBe('Open on Web');
	});

	test('作れるとき(webOpenable)だけ有効。省略・false は灰色', () => {
		expect(openOnWeb(buildContextMenu(localFile, null, false, true))?.enabled).toBe(true);
		expect(openOnWeb(buildContextMenu(localDir, null, false, true))?.enabled).toBe(true);
		expect(openOnWeb(buildContextMenu(localSymlink, null, false, true))?.enabled).toBe(true);
		expect(openOnWeb(buildContextMenu(localFile, null, false, false))?.enabled).toBe(false);
		expect(openOnWeb(buildContextMenu(localFile))?.enabled).toBe(false);
		expect(openOnWeb(buildContextMenu(localDir, null))?.enabled).toBe(false);
		expect(openOnWeb(buildContextMenu(localFile, localFile.uri, true))?.enabled).toBe(false);
	});

	test('ssh の行は段階1 では常に灰色(項目は出す)', () => {
		expect(openOnWeb(buildContextMenu(sshFile, null, false, true))?.enabled).toBe(false);
		expect(openOnWeb(buildContextMenu(sshDir, null, false, true))?.enabled).toBe(false);
		expect(buildContextMenu(sshFile, null, false, true)).toHaveLength(12); // main の取り込み(2026-12-04): + open-to-the-side(要件92 第3段a)・要件131: + open-in-browser
		expect(buildContextMenu(sshDir, null, false, true)).toHaveLength(9); // 要件76 ステージ2 で改めた(2026-12-01 由谷承認・契約19): + open-in-terminal・要件131: + open-in-browser
	});

	test('webOpenable はほかの項目の有効・無効を変えない', () => {
		// 要件131 で改めた(2026-12-23・仕様の変更に合わせる。根拠= docs/requirements/req-131.md 契約1 の 3): open-in-browser の有効・無効は open-on-web と同じ webOpenable で決まるので、2 つを除いて比べる。
		const strip = (items: ReturnType<typeof buildContextMenu>) => items.filter((i) => !['open-on-web', 'open-in-browser'].includes(i.id));
		expect(strip(buildContextMenu(localFile, localFile.uri, true, true))).toEqual(strip(buildContextMenu(localFile, localFile.uri, true, false)));
		expect(strip(buildContextMenu(sshDir, null, false, true))).toEqual(strip(buildContextMenu(sshDir, null, false)));
	});
});

describe('AC-93-10 Open on Web の計画', () => {
	test('ファイル・symlink は dir: false、フォルダは dir: true。URI は変形しない', () => {
		expect(planContextAction('open-on-web', localFile)).toEqual({ command: 'open-on-web', uri: localFile.uri, dir: false });
		expect(planContextAction('open-on-web', localSymlink)).toEqual({ command: 'open-on-web', uri: localSymlink.uri, dir: false });
		expect(planContextAction('open-on-web', localDir)).toEqual({ command: 'open-on-web', uri: localDir.uri, dir: true });
		const encoded: ContextMenuEntry = { uri: 'file:///Users/x/repo/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md', name: '設計 書.md', kind: 'file' };
		expect(planContextAction('open-on-web', encoded)).toEqual({ command: 'open-on-web', uri: encoded.uri, dir: false });
	});

	test('ssh の行は null', () => {
		expect(planContextAction('open-on-web', sshFile)).toBeNull();
		expect(planContextAction('open-on-web', sshDir)).toBeNull();
	});

	test('ほかの項目の計画は変わらない', () => {
		expect(planContextAction('copy-path', localFile)).toEqual({ command: 'copy', text: '/Users/x/repo/docs/plan.md' });
		expect(planContextAction('open-in-new-tab', localFile)).toEqual({ command: 'new-tab', path: localFile.uri });
		expect(planContextAction('duplicate-window', localDir)).toEqual({ command: 'duplicate-window' });
	});
});
