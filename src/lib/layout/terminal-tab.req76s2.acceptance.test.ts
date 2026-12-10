/**
 * 要件76(ターミナル)ステージ2 周回3 の受け入れテスト — Open in Terminal のフォルダを terminal のタブの中身に持たせる純関数
 * (docs/requirements/req-76.md「## ステージ2 の見直し(2026-12-08・由谷)」の 8・「要件92 に合わせた読み替え」の 3・AC-76-33。unit プロジェクト)
 *
 * 見る AC: **AC-76-33**(見直し後の 8)の画面の側=ツリーのフォルダの右クリックで Open in Terminal を押すと、フォーカス中のグループの
 * 今のタブの右に terminal のタブが開き、そのタブの中身が右クリックしたフォルダの URI を持つ(ページはそれを TerminalView の `folder` に
 * 渡し、TerminalView が `terminal_spawn` の `folder` に渡す=周回2 で固定)。ssh の root でも同じ。New Terminal Tab のタブは `folder` を
 * 持たない(今のまま)。reload の復元では今のとおり空のタブに戻る。
 * +page と store の配線は `src/lib/terminal-open-link.page-wiring.acceptance.test.ts`。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-09)
 *
 * ```ts
 * // --- src/lib/layout/tab-content.ts
 * export type TerminalContent = { kind: 'terminal'; folder?: string };
 *   // folder=Open in Terminal で右クリックしたフォルダの URI(file:// か ssh://。変形しない)。New Terminal Tab では鍵ごと無い。
 *   // CONTENT_KINDS.terminal の決めごと(見出し Terminal・置き換えない・確認 'terminal'・keepMounted・分割は 'empty')は folder によらず同じ
 *
 * // --- src/lib/layout/tabs.ts
 * export function newTerminalTab(ws: Workspace, folder?: string): { workspace: Workspace; tabId: TabId };
 *   // 今のまま(フォーカス中のグループの今のタブの右に作って表に・今のタブが空なら置き換える)。folder があれば中身を
 *   // { kind: 'terminal', folder }、無ければ { kind: 'terminal' }(folder の鍵を置かない)
 *
 * // --- src/lib/layout/workspace-persist.ts(変えない)
 * //   terminal のタブは folder があっても { kind: 'empty' } に戻す(セッションは reload で閉じる=契約7。フォルダも復元しない)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-09)
 * - フォルダはタブの中身(`TerminalContent.folder`)に持たせる。代案のページの表(タブの id → フォルダ)は、タブが消えたときの掃除が要り、
 *   純関数で固定できない。中身に持たせても、復元は今のとおり空のタブに戻すので保存の形の固定(workspace-persist)は壊れない。
 *   New Terminal Tab の中身は今のまま `{ kind: 'terminal' }`(既存の toEqual の固定がそのまま緑)
 * - フォルダの URI は変形しない(ContextMenu の計画 `{ command: 'open-in-terminal', cwd }` の cwd のまま。符号化も復号もしない)。
 *   root の配下かは Rust が確かめる(契約5・acceptance_req76f.rs)ので、ここでは確かめない
 * - store の口は `newTerminalTab(): TabId` を変えずに、新しい `openInTerminal(folder: string): TabId` を足す
 *   (terminal-tabs.page-wiring.acceptance.test.ts が `newTerminalTab(): TabId` の形を固定しているため)
 */
import { describe, expect, test } from 'vitest';
import {
	closeConfirmOf,
	contentTitle,
	isReplaceable,
	isTabContent,
	keepsMounted,
	kindOf,
	sameContent,
	type ContentContext,
	type TabContent,
} from './tab-content';
import {
	activeTab,
	emptyWorkspace,
	focusedGroup,
	newTerminalTab,
	openDocument,
	planMoveTabToNewWindow,
	terminalTabs,
	type Workspace,
} from './tabs';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';

const clean: ContentContext = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const FOLDER = 'file:///Users/a/notes/docs';
const FOLDER_SPACED = 'file:///Users/a/notes/my notes/日本語';
const SSH_FOLDER = 'ssh://alice@host:2222/srv/notes/docs';

/** 文書 A・文書 B(A が表)。 */
function twoDocs(): { ws: Workspace; a: string; b: string } {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const a = activeTab(ws).id;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	const b = activeTab(ws).id;
	ws = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...focusedGroup(ws), active: a } } };
	return { ws, a, b };
}

describe('AC-76-33(見直し後の 8): Open in Terminal はフォーカス中のグループの今のタブの右に、フォルダを持った terminal のタブを開く', () => {
	test('newTerminalTab(ws, folder): 今のタブ(A)の右隣に作って表に。中身は { kind: terminal, folder }', () => {
		const { ws, a, b } = twoDocs();
		const { workspace, tabId } = newTerminalTab(ws, FOLDER);
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'terminal', folder: FOLDER });
		expect(focusedGroup(workspace).tabs).toEqual([a, tabId, b]);
		expect(focusedGroup(workspace).active).toBe(tabId);
		expect(workspace.focused).toBe(ws.focused);
	});

	test('今のタブが空なら置き換える(New Terminal Tab と同じ=空のタブを取り残さない)', () => {
		const ws = emptyWorkspace();
		const empty = activeTab(ws).id;
		const { workspace, tabId } = newTerminalTab(ws, FOLDER);
		expect(tabId).toBe(empty);
		expect(workspace.tabs[empty].content).toEqual({ kind: 'terminal', folder: FOLDER });
		expect(focusedGroup(workspace).tabs).toEqual([empty]);
	});

	test('ssh の root のフォルダもそのまま持つ(ssh でも有効)', () => {
		const { ws } = twoDocs();
		const { workspace, tabId } = newTerminalTab(ws, SSH_FOLDER);
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'terminal', folder: SSH_FOLDER });
	});

	test('フォルダの URI は変形しない(空白・日本語をそのまま=符号化も復号もしない)', () => {
		const { ws } = twoDocs();
		const { workspace, tabId } = newTerminalTab(ws, FOLDER_SPACED);
		expect((workspace.tabs[tabId].content as { folder?: string }).folder).toBe(FOLDER_SPACED);
	});

	test('同じフォルダでも押すたびに新しいタブ(ターミナルは何個でも=別のセッション)', () => {
		const { ws } = twoDocs();
		const first = newTerminalTab(ws, FOLDER);
		const second = newTerminalTab(first.workspace, FOLDER);
		expect(second.tabId).not.toBe(first.tabId);
		expect(terminalTabs(second.workspace)).toEqual([first.tabId, second.tabId]);
	});

	test('元の Workspace は変えない(不変)', () => {
		const { ws } = twoDocs();
		const before = JSON.stringify(ws);
		newTerminalTab(ws, FOLDER);
		expect(JSON.stringify(ws)).toBe(before);
	});
});

describe('New Terminal Tab のタブは folder を持たない(今のまま)', () => {
	test('newTerminalTab(ws) の中身は鍵が kind だけ', () => {
		const { ws } = twoDocs();
		const { workspace, tabId } = newTerminalTab(ws);
		expect(Object.keys(workspace.tabs[tabId].content)).toEqual(['kind']);
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'terminal' });
	});

	test('空のタブを置き換えるときも鍵は kind だけ', () => {
		const { workspace, tabId } = newTerminalTab(emptyWorkspace());
		expect(Object.keys(workspace.tabs[tabId].content)).toEqual(['kind']);
	});
});

describe('folder を持つ terminal のタブも、terminal の決めごと(読み替え 2・契約7)はそのまま', () => {
	const withFolder: TabContent = { kind: 'terminal', folder: FOLDER } as TabContent;

	test('見出し Terminal・置き換えない・閉じるときは実行中なら確認・表でないあいだも持つ・分割は空', () => {
		expect(contentTitle(withFolder)).toBe('Terminal');
		expect(isReplaceable(withFolder, clean)).toBe(false);
		expect(closeConfirmOf(withFolder, clean)).toBe('terminal');
		expect(keepsMounted(withFolder)).toBe(true);
		expect(kindOf(withFolder).onSplit).toBe('empty');
	});

	test('isTabContent は受け入れる・sameContent は別のセッションなので false', () => {
		expect(isTabContent({ kind: 'terminal', folder: FOLDER })).toBe(true);
		expect(sameContent(withFolder, withFolder)).toBe(false);
	});

	test('ツリーのクリック(replace)はこのタブを置き換えず右隣に開く(要件92 契約8 の 6)', () => {
		const { ws } = twoDocs();
		const made = newTerminalTab(ws, FOLDER);
		const opened = openDocument(made.workspace, 'file:///Users/a/notes/c.md', 'replace', clean);
		expect(opened.action).toBe('opened');
		expect(opened.workspace.tabs[made.tabId].content).toEqual({ kind: 'terminal', folder: FOLDER });
	});

	test('閉じる確認と Command + Q の対象(terminalTabs)に入る・Move Tab to New Window は無効((o))', () => {
		const { ws } = twoDocs();
		const made = newTerminalTab(ws, FOLDER);
		expect(terminalTabs(made.workspace)).toEqual([made.tabId]);
		expect(planMoveTabToNewWindow(made.workspace, made.tabId, 'file:///Users/a/notes')).toBeNull();
	});
});

describe('契約7: reload の復元では folder を持つ terminal のタブも空のタブに戻る(フォルダも復元しない)', () => {
	test('parseWorkspaceSnapshot は { kind: terminal, folder } を { kind: empty } に戻し、並びと表は保つ', () => {
		const { ws, a, b } = twoDocs();
		const made = newTerminalTab(ws, FOLDER);
		const parsed = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(made.workspace, {}));
		expect(parsed).not.toBeNull();
		expect(parsed!.workspace.tabs[made.tabId]).toEqual({ id: made.tabId, content: { kind: 'empty' } });
		expect(parsed!.workspace.groups[ws.focused].tabs).toEqual([a, made.tabId, b]);
		expect(parsed!.workspace.groups[ws.focused].active).toBe(made.tabId);
	});

	test('ssh のフォルダでも同じ', () => {
		const made = newTerminalTab(emptyWorkspace(), SSH_FOLDER);
		const parsed = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(made.workspace, {}));
		expect(parsed!.workspace.tabs[made.tabId].content).toEqual({ kind: 'empty' });
	});
});
