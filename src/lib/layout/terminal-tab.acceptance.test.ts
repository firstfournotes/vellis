/**
 * 要件76(ターミナル)段階1 の受け入れテスト — Main Area のタブへの組み込みの純関数(docs/requirements/req-76.md
 * 「要件92 に合わせた読み替え(2026-12-01)」2・3・4・6・契約7・契約10 のベルの印・AC-76-21 の純関数の部分。unit プロジェクト)
 *
 * 要件92 契約16(中身の枠)の表に種類 `terminal` を足し、Main Area のタブに入れる。種類ごとの決めごと(読み替え 2):
 * 見出し=`Terminal`・置き換えてよいか=いいえ(要件92 契約8 の 6)・閉じるときの確認=契約7(実行中のときだけ)・
 * 表でないあいだ=部品を隠したまま持ち、出力も受け続ける((p) 確定)・分割=複製しない。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-02)
 *
 * ```ts
 * // --- src/lib/layout/tab-content.ts(追記)---
 * export type TerminalContent = { kind: 'terminal' };            // セッション ID は持たない(タブの id ↔ セッションの対応はページが持つ)
 * export type TabContent = DocumentContent | EmptyContent | TerminalContent;
 * export type CloseConfirm = 'none' | 'unsaved' | 'terminal';    // 'terminal'=実行中なら確認(契約7。判定は terminal_busy=非同期なので呼ぶ側)
 * export const TERMINAL_TAB_TITLE = 'Terminal';
 * CONTENT_KINDS.terminal = { kind: 'terminal', title: () => TERMINAL_TAB_TITLE, tooltip: () => null, replaceable: () => false,
 *                            onSplit: 'empty', closeConfirm: () => 'terminal', whenHidden: () => 'keep', keepMounted: true }
 * isTabContent({ kind: 'terminal' }) === true      sameContent(terminal, terminal) === false(別のセッション)
 *
 * // --- src/lib/layout/tabs.ts(追記)---
 * /** 読み替え 3(File ▸ New Terminal Tab): フォーカス中のグループの今のタブの右隣に terminal のタブを作って表にする。
 *  *  今のタブが空なら置き換える(openDocument の 'new-tab' と同じ=空のタブを取り残さない)。 *\/
 * export function newTerminalTab(ws: Workspace): { workspace: Workspace; tabId: TabId };
 * /** 窓の terminal のタブ(tabIds を渡せばその中の terminal だけ。並びの順)。 *\/
 * export function terminalTabs(ws: Workspace, tabIds?: readonly TabId[]): TabId[];
 * planMoveTabToNewWindow(ws, <terminal のタブ>, root) === null       // 読み替え 4・(o) 確定
 *
 * // --- src/lib/layout/tab-menu.ts(追記)---
 * export const MENU_NEW_TERMINAL_TAB_EVENT = 'menu_new_terminal_tab';   // menu.rs の MENU_NEW_TERMINAL_TAB_EVENT と同じ綴り
 * buildTabMenu(ws, <terminal>): move-tab-to-new-window / copy-path / reveal-in-finder は enabled: false
 *
 * // --- src/lib/layout/workspace-persist.ts ---
 * parseWorkspaceSnapshot: 中身が terminal のタブは { kind: 'empty' } に戻す(id と並びは保つ。契約7「reload の後は普通のタブに戻ってよい」)
 *
 * // --- 新規 src/lib/layout/terminal-tabs.ts(ベルの印=契約10)---
 * export type BellMarks = ReadonlySet<TabId>;
 * /** BEL を受けた。そのタブが表(activeTabId)なら何もしない(同じ参照を返す)。表でなければ印を足す。 *\/
 * export function ringBell(marks: BellMarks, tabId: TabId, activeTabId: TabId): BellMarks;
 * /** そのタブが表になった(フォーカスが来た)→ 印を消す。無ければ同じ参照。 *\/
 * export function clearBell(marks: BellMarks, tabId: TabId): BellMarks;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-02)
 * - terminal の中身にセッション ID を持たせない: ID は terminal_spawn の後に決まり、復元もしない。タブの id → セッション ID の対応は
 *   ページ(onStarted)が持つ。要件92 のコメントの例 `{ kind: 'terminal'; sessionId }` は採らない
 * - New Terminal Tab で今のタブが空なら置き換える(本文は「右に作る」)。要件92 第2段の判断「空のタブを取り残さない」(`new-tab` の
 *   openDocument)と揃えた。代案=いつも右に作る(newEmptyTab と同じ)
 * - 「フォーカスが無いとき」=そのタブが表でないとき、で判定する(契約10)。表のタブの中でツリーにフォーカスがあるときの BEL は
 *   印にしない(見えている)。代案=document.activeElement で xterm の textarea を見る(部品の中の DOM に依る)
 * - reload の復元では terminal のタブを空のタブに戻す(捨てない)。捨てるとグループが空になって既定に戻り、文書のタブまで失う
 * - sameContent(terminal, terminal) は false(別のセッション。製品のコードでは未使用)
 * - 閉じる確認の文言に前面のプロセスの名前は入れない(terminal_busy は真偽だけを返す。名前を返す口は足さない)
 */
import { describe, expect, test } from 'vitest';
import {
	CONTENT_KINDS,
	EMPTY_TAB_TITLE,
	TERMINAL_TAB_TITLE,
	closeConfirmOf,
	contentTitle,
	contentTooltip,
	documentUriOf,
	hiddenPolicyOf,
	isReplaceable,
	isTabContent,
	keepsMounted,
	kindOf,
	sameContent,
	type ContentContext,
	type ContentKindDefinition,
	type TabContent,
} from './tab-content';
import {
	activeTab,
	closeTab,
	documentUris,
	documentsNeedingConfirmation,
	emptyWorkspace,
	findDocumentTab,
	focusedGroup,
	newEmptyTab,
	newTerminalTab,
	openDocument,
	planMoveTabToNewWindow,
	tabsOf,
	terminalTabs,
	type Workspace,
} from './tabs';
import * as tabMenu from './tab-menu';
import { buildTabMenu, type TabMenuEntry, type TabMenuItem, type TabMenuItemId } from './tab-menu';
import { tabLabels } from './tab-label';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';
import { clearBell, ringBell, type BellMarks } from './terminal-tabs';
import { CJK } from '$lib/cjk.testkit';

const clean: ContentContext = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';
const TERMINAL: TabContent = { kind: 'terminal' };
const EMPTY: TabContent = { kind: 'empty' };
const doc = (uri: string): TabContent => ({ kind: 'document', uri });

const isItem = (e: TabMenuEntry): e is TabMenuItem => 'id' in e;
const enabledOf = (entries: TabMenuEntry[], id: TabMenuItemId) => {
	const item = entries.find((e) => isItem(e) && e.id === id) as TabMenuItem | undefined;
	expect(item, `menu has ${id}`).toBeDefined();
	return item!.enabled;
};

/** 文書 A・terminal・文書 B(terminal が表)。 */
function docTerminalDoc(): { ws: Workspace; a: string; t: string; b: string } {
	let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
	const a = activeTab(ws).id;
	const made = newTerminalTab(ws);
	ws = made.workspace;
	const t = made.tabId;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	const b = activeTab(ws).id;
	ws = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...focusedGroup(ws), active: t } } };
	return { ws, a, t, b };
}

function snapshot(ws: Workspace): string {
	return JSON.stringify(ws);
}

// ---------------------------------------------------------------------------
// 読み替え 2 — 中身の枠の種類 terminal(要件92 契約16)
// ---------------------------------------------------------------------------

describe('読み替え 2・要件92 契約16: 登録簿に terminal の行がある', () => {
	// 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md 契約1 の 1): 要件93 が web の行を足した(値は要件93 のテスト)。
	test('CONTENT_KINDS のキーは document・empty・terminal・tmux・web', () => {
		// 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 4): claude-attach の行を足す(値は claude-attach-tab.req102.acceptance.test.ts)。
		// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1・2): shortcuts の行を足す(値は shortcuts-tab.req130.acceptance.test.ts)。
		expect(Object.keys(CONTENT_KINDS).sort()).toEqual(['branches', 'claude-attach', 'document', 'empty', 'shortcuts', 'terminal', 'tmux', 'web']); // 要件95(2026-12-05 由谷承認): tmux・要件96(2026-12-06 要件側更新の承認 3): branches
	});

	test('terminal の行は 8 つの決めごとを持つ(kind・title・tooltip・replaceable・onSplit・closeConfirm・whenHidden・keepMounted)', () => {
		const row = (CONTENT_KINDS as Record<string, ContentKindDefinition>).terminal;
		expect(row).toBeDefined();
		expect(row.kind).toBe('terminal');
		expect(typeof row.title).toBe('function');
		expect(typeof row.tooltip).toBe('function');
		expect(typeof row.replaceable).toBe('function');
		expect(typeof row.closeConfirm).toBe('function');
		expect(typeof row.whenHidden).toBe('function');
		expect(typeof row.keepMounted).toBe('boolean');
		expect(kindOf(TERMINAL).kind).toBe('terminal');
	});

	test('見出しは TERMINAL_TAB_TITLE = Terminal(英語)・説明(tooltip)は無い', () => {
		expect(TERMINAL_TAB_TITLE).toBe('Terminal');
		expect(CJK.test(TERMINAL_TAB_TITLE)).toBe(false);
		expect(contentTitle(TERMINAL)).toBe('Terminal');
		expect(contentTooltip(TERMINAL)).toBeNull();
		expect(TERMINAL_TAB_TITLE).not.toBe(EMPTY_TAB_TITLE);
	});

	test('置き換えてはいけない(要件92 契約8 の 6)。未保存の判定は呼ばれない', () => {
		let asked = 0;
		const ctx: ContentContext = {
			isDirty: () => {
				asked++;
				return false;
			},
		};
		expect(isReplaceable(TERMINAL, ctx)).toBe(false);
		expect(asked).toBe(0);
	});

	test('閉じるときの確認は terminal(実行中かは呼ぶ側が terminal_busy で確かめる=契約7)', () => {
		expect(closeConfirmOf(TERMINAL, clean)).toBe('terminal');
		expect(closeConfirmOf(TERMINAL, { isDirty: () => true })).toBe('terminal');
		// 文書と空の値は変わらない
		expect(closeConfirmOf(EMPTY, clean)).toBe('none');
		expect(closeConfirmOf(doc(A), clean)).toBe('none');
	});

	test('表でないあいだも部品を持ち続け(keepMounted)、負荷は止めない(keep)=(p) 確定', () => {
		expect(CONTENT_KINDS.terminal.keepMounted).toBe(true);
		expect(keepsMounted(TERMINAL)).toBe(true);
		expect(hiddenPolicyOf(TERMINAL)).toBe('keep');
		// 要件92 第3段b で改めた(2026-11-30 由谷承認・契約14 の 3): document も持ち続ける(true)。empty は false のまま
		// (tab-content.stage3b.acceptance.test.ts)。
		expect(keepsMounted(doc(A))).toBe(true);
		expect(keepsMounted(EMPTY)).toBe(false);
	});

	test('分割したとき新しいグループには複製しない(onSplit = empty。読み替え 2「ターミナルは複製しない」)', () => {
		expect(CONTENT_KINDS.terminal.onSplit).toBe('empty');
	});

	test('isTabContent は { kind: terminal } を受け入れる。余計な欄は無視・知らない kind は拒む', () => {
		expect(isTabContent({ kind: 'terminal' })).toBe(true);
		expect(isTabContent({ kind: 'terminal', sessionId: 'x' })).toBe(true);
		expect(isTabContent({ kind: 'agent' })).toBe(false);
		expect(() => kindOf({ kind: 'agent' } as unknown as TabContent)).toThrow();
	});

	test('documentUriOf は null・sameContent(terminal, terminal) は false(別のセッション)', () => {
		expect(documentUriOf(TERMINAL)).toBeNull();
		expect(sameContent(TERMINAL, TERMINAL)).toBe(false);
		expect(sameContent(TERMINAL, EMPTY)).toBe(false);
		expect(sameContent(TERMINAL, doc(A))).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 読み替え 3 — New Terminal Tab の純関数
// ---------------------------------------------------------------------------

describe('読み替え 3: newTerminalTab はフォーカス中のグループの今のタブの右隣に terminal のタブを作って表にする', () => {
	test('文書のタブの右隣に入り、新しいタブが表になる。元の文書は残る', () => {
		const ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const before = snapshot(ws);
		const a = activeTab(ws).id;
		const { workspace, tabId } = newTerminalTab(ws);
		expect(tabsOf(workspace).map((t) => t.id)).toEqual([a, tabId]);
		expect(activeTab(workspace).id).toBe(tabId);
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'terminal' });
		expect(workspace.tabs[a].content).toEqual({ kind: 'document', uri: A });
		expect(workspace.nextId).toBe(ws.nextId + 1);
		expect(snapshot(ws)).toBe(before);
	});

	test('真ん中のタブが表なら、その右隣(末尾ではない)', () => {
		let ws = openDocument(emptyWorkspace(), A, 'replace', clean).workspace;
		const a = activeTab(ws).id;
		ws = openDocument(ws, B, 'new-tab', clean).workspace;
		const b = activeTab(ws).id;
		ws = { ...ws, groups: { ...ws.groups, [ws.focused]: { ...focusedGroup(ws), active: a } } };
		const { workspace, tabId } = newTerminalTab(ws);
		expect(tabsOf(workspace).map((t) => t.id)).toEqual([a, tabId, b]);
	});

	test('今のタブが空なら置き換える(空のタブを取り残さない=要件92 の new-tab と同じ)', () => {
		const ws = emptyWorkspace();
		const empty = activeTab(ws).id;
		const { workspace, tabId } = newTerminalTab(ws);
		expect(tabId).toBe(empty);
		expect(tabsOf(workspace).map((t) => t.id)).toEqual([empty]);
		expect(workspace.tabs[empty].content).toEqual({ kind: 'terminal' });
	});

	test('今のタブが terminal でも、その右隣にもう 1 つ作る(ターミナルは何個でも)', () => {
		const first = newTerminalTab(emptyWorkspace());
		const second = newTerminalTab(first.workspace);
		expect(second.tabId).not.toBe(first.tabId);
		expect(tabsOf(second.workspace).map((t) => t.id)).toEqual([first.tabId, second.tabId]);
		expect(terminalTabs(second.workspace)).toEqual([first.tabId, second.tabId]);
	});
});

describe('読み替え 2・要件92 契約8 の 6: terminal のタブは置き換えず、ツリーのクリックは右隣の新しいタブで開く', () => {
	test("openDocument(…, 'replace') は terminal を置き換えず 'opened'(右隣)。terminal の中身はそのまま", () => {
		const { ws, t, b } = docTerminalDoc();
		const result = openDocument(ws, 'file:///Users/a/notes/c.md', 'replace', clean);
		expect(result.action).toBe('opened');
		expect(result.tabId).not.toBe(t);
		const ids = tabsOf(result.workspace).map((x) => x.id);
		expect(ids.indexOf(result.tabId)).toBe(ids.indexOf(t) + 1);
		expect(ids.indexOf(b)).toBe(ids.indexOf(result.tabId) + 1);
		expect(result.workspace.tabs[t].content).toEqual({ kind: 'terminal' });
	});

	test("openDocument(…, 'new-tab') も右隣。同じグループに既にある文書なら表にするだけ('activated')", () => {
		const { ws, t, a } = docTerminalDoc();
		const opened = openDocument(ws, 'file:///Users/a/notes/d.md', 'new-tab', clean);
		expect(opened.action).toBe('opened');
		expect(opened.workspace.tabs[t].content).toEqual({ kind: 'terminal' });
		const existing = openDocument(ws, A, 'replace', clean);
		expect(existing.action).toBe('activated');
		expect(existing.tabId).toBe(a);
		expect(existing.workspace.tabs[t].content).toEqual({ kind: 'terminal' });
	});

	test('File ▸ New Tab(newEmptyTab)は terminal の右隣に空のタブ(今どおり)', () => {
		const { ws, t } = docTerminalDoc();
		const { workspace, tabId } = newEmptyTab(ws);
		const ids = tabsOf(workspace).map((x) => x.id);
		expect(ids.indexOf(tabId)).toBe(ids.indexOf(t) + 1);
		expect(workspace.tabs[t].content).toEqual({ kind: 'terminal' });
	});
});

describe('契約7(読み替え 4): タブを閉じる・URI の集合・未保存の確認は terminal を文書として数えない', () => {
	test('terminal のタブを閉じると右隣(無ければ左隣)が表に(要件92 契約10 の 4)', () => {
		const { ws, t, b, a } = docTerminalDoc();
		const closed = closeTab(ws, t);
		expect(closed.tabs[t]).toBeUndefined();
		expect(activeTab(closed).id).toBe(b);
		expect(tabsOf(closed).map((x) => x.id)).toEqual([a, b]);
	});

	test('documentUris は terminal を含めない(AC-92-19 の retain_documents に渡す集合)', () => {
		const { ws } = docTerminalDoc();
		expect(documentUris(ws)).toEqual([A, B]);
	});

	test('documentsNeedingConfirmation は terminal を数えない(未保存の確認は文書だけ。terminal の確認は別=AC-76-21)', () => {
		const { ws, t, a } = docTerminalDoc();
		expect(documentsNeedingConfirmation(ws, [t], () => true)).toEqual([]);
		expect(documentsNeedingConfirmation(ws, [t, a], (uri) => uri === A)).toEqual([A]);
	});

	test('terminalTabs(ws) は窓の terminal のタブ(並びの順)。tabIds を渡せばその中の terminal だけ', () => {
		const { ws, t, a, b } = docTerminalDoc();
		expect(terminalTabs(ws)).toEqual([t]);
		expect(terminalTabs(ws, [a, b])).toEqual([]);
		expect(terminalTabs(ws, [b, t, a])).toEqual([t]);
		expect(terminalTabs(ws, ['nope'])).toEqual([]);
		expect(terminalTabs(emptyWorkspace())).toEqual([]);
		const two = newTerminalTab(ws);
		expect(terminalTabs(two.workspace)).toEqual([t, two.tabId]);
	});

	test('findDocumentTab は terminal を文書として見つけない', () => {
		const { ws } = docTerminalDoc();
		expect(findDocumentTab(ws, ws.focused, 'terminal')).toBeUndefined();
	});
});

// ---------------------------------------------------------------------------
// 読み替え 4・(o) 確定 — Move Tab to New Window は terminal では無効
// ---------------------------------------------------------------------------

describe('読み替え 4・(o) 確定: ターミナルのタブは Move Tab to New Window で移せない(灰色)', () => {
	test('planMoveTabToNewWindow(terminal) は null(root があっても)', () => {
		const { ws, t, a } = docTerminalDoc();
		expect(planMoveTabToNewWindow(ws, t, 'file:///Users/a/notes')).toBeNull();
		// 文書のタブは今どおり計画を返す
		const plan = planMoveTabToNewWindow(ws, a, 'file:///Users/a/notes');
		expect(plan).not.toBeNull();
		expect(plan!.path).toBe(A);
	});

	// reviewer P2-1(2026-12-02 の決定): 表が terminal のときの Go to Path は、New Tab と同じく右隣に空のタブを作って表にし、そこで
	// バーを開く(要件92 契約8 の 6 と同じ結果)。ページの配線は terminal-tabs.page-wiring。ここは純関数の形: newEmptyTab は terminal を
	// 置き換えず右隣に空のタブを作って表にする(terminal は残る)。
	test('契約1(P2-1): 表が terminal のとき newEmptyTab は terminal を置き換えず、右隣に空のタブを作って表にする', () => {
		const { ws, a, t, b } = docTerminalDoc();
		const made = newEmptyTab(ws);
		const ids = tabsOf(made.workspace).map((x) => x.id);
		expect(ids).toEqual([a, t, made.tabId, b]);
		expect(activeTab(made.workspace).id).toBe(made.tabId);
		expect(activeTab(made.workspace).content).toEqual(EMPTY);
		expect(made.workspace.tabs[t].content).toEqual(TERMINAL);
	});

	test('右クリックのメニュー: move-tab-to-new-window・copy-path・reveal-in-finder は無効。Close 系・Move Left / Right は今どおり', () => {
		const { ws, t } = docTerminalDoc();
		const entries = buildTabMenu(ws, t);
		expect(enabledOf(entries, 'move-tab-to-new-window')).toBe(false);
		expect(enabledOf(entries, 'copy-path')).toBe(false);
		expect(enabledOf(entries, 'reveal-in-finder')).toBe(false);
		expect(enabledOf(entries, 'close')).toBe(true);
		expect(enabledOf(entries, 'close-others')).toBe(true);
		expect(enabledOf(entries, 'close-to-the-right')).toBe(true);
		expect(enabledOf(entries, 'close-all')).toBe(true);
		expect(enabledOf(entries, 'move-left')).toBe(true);
		expect(enabledOf(entries, 'move-right')).toBe(true);
		// 並びは文書のタブと同じ(項目を増減しない)
		expect(entries.map((e) => (isItem(e) ? e.id : '─'))).toEqual(buildTabMenu(ws, tabsOf(ws)[0].id).map((e) => (isItem(e) ? e.id : '─')));
	});
});

// ---------------------------------------------------------------------------
// 契約2(読み替え 3)— メニューのイベント名
// ---------------------------------------------------------------------------

// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約7・AC-111-6): File ▸ New Terminal Tab は無くなり、
// File ▸ New Session…(MENU_NEW_SESSION_EVENT = 'menu_new_session')に替わった。
//   前: MENU_NEW_TERMINAL_TAB_EVENT = 'menu_new_terminal_tab'
//   後: tab-menu.ts に MENU_NEW_TERMINAL_TAB_EVENT は無く、MENU_NEW_SESSION_EVENT = 'menu_new_session'(Rust と同じ綴り)
describe('AC-76-15(読み替え 3・要件111 で改めた): File のターミナルのイベント名は Rust と同じ綴り', () => {
	test("MENU_NEW_TERMINAL_TAB_EVENT は無く、MENU_NEW_SESSION_EVENT = 'menu_new_session'", () => {
		const names = tabMenu as unknown as Record<string, unknown>;
		expect(names.MENU_NEW_TERMINAL_TAB_EVENT).toBeUndefined();
		expect(names.MENU_NEW_SESSION_EVENT).toBe('menu_new_session');
	});
});

// ---------------------------------------------------------------------------
// 要件92 契約9 — 見出しの区別
// ---------------------------------------------------------------------------

describe('要件92 契約9 の 2: terminal のタブは何個あっても見出しは Terminal・親フォルダの区別は添えない', () => {
	test('2 つの terminal: title = Terminal・hint = null・tooltip = null。文書の区別には影響しない', () => {
		const { ws } = docTerminalDoc();
		const two = newTerminalTab(ws).workspace;
		const labels = tabLabels(Object.values(two.tabs));
		for (const id of terminalTabs(two)) {
			expect(labels[id]).toEqual({ title: 'Terminal', hint: null, tooltip: null });
		}
		const docs = Object.values(two.tabs).filter((t) => t.content.kind === 'document');
		for (const d of docs) expect(labels[d.id].hint).toBeNull();
	});
});

// ---------------------------------------------------------------------------
// 契約7 — reload の復元
// ---------------------------------------------------------------------------

describe('契約7: reload の復元では terminal のタブは空のタブに戻る(セッションは Rust が on_page_load で閉じる)', () => {
	test('parseWorkspaceSnapshot は terminal の中身を empty に戻し、id と並びと表のタブは保つ', () => {
		const { ws, t, a, b } = docTerminalDoc();
		const parsed = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(ws, {}));
		expect(parsed).not.toBeNull();
		expect(parsed!.workspace.tabs[t]).toEqual({ id: t, content: { kind: 'empty' } });
		expect(parsed!.workspace.groups[ws.focused].tabs).toEqual([a, t, b]);
		expect(parsed!.workspace.groups[ws.focused].active).toBe(t);
		expect(parsed!.workspace.tabs[a].content).toEqual({ kind: 'document', uri: A });
	});

	test('保存値に余計な欄(sessionId)があっても empty に戻す', () => {
		const ws = emptyWorkspace();
		const id = activeTab(ws).id;
		const raw = { ...ws, tabs: { [id]: { id, content: { kind: 'terminal', sessionId: 7 } } } };
		const parsed = parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: raw, scroll: {} }));
		expect(parsed).not.toBeNull();
		expect(parsed!.workspace.tabs[id].content).toEqual({ kind: 'empty' });
		expect(parsed!.workspace.groups[ws.focused].tabs).toEqual([id]);
	});

	test('窓が terminal だけでも既定に戻らない(空のタブ 1 つの窓になる)', () => {
		const { workspace, tabId } = newTerminalTab(emptyWorkspace());
		const parsed = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(workspace, {}));
		expect(parsed).not.toBeNull();
		expect(parsed!.workspace.tabs[tabId].content).toEqual({ kind: 'empty' });
		expect(parsed!.workspace.nextId).toBe(workspace.nextId);
	});
});

// ---------------------------------------------------------------------------
// 契約10 — ベルの印(純関数)
// ---------------------------------------------------------------------------

describe('契約10 ベルの印: 表でないターミナルの BEL だけ印を付け、表になったら消す', () => {
	const none: BellMarks = new Set();

	test('表でないタブの BEL → 印が付く(新しい Set・元は変えない)', () => {
		const marks = ringBell(none, 't5', 't2');
		expect(marks.has('t5')).toBe(true);
		expect(marks.size).toBe(1);
		expect(none.size).toBe(0);
		expect(marks).not.toBe(none);
	});

	test('表のタブ(フォーカスがある)の BEL → 何もしない(同じ参照)', () => {
		expect(ringBell(none, 't2', 't2')).toBe(none);
		const withOther = ringBell(none, 't5', 't2');
		expect(ringBell(withOther, 't2', 't2')).toBe(withOther);
	});

	test('同じタブが 2 回鳴っても印は 1 つ', () => {
		const once = ringBell(none, 't5', 't2');
		const twice = ringBell(once, 't5', 't2');
		expect(twice.size).toBe(1);
		expect(twice.has('t5')).toBe(true);
	});

	test('clearBell は表になったタブの印だけを消す。無ければ同じ参照', () => {
		let marks = ringBell(none, 't5', 't2');
		marks = ringBell(marks, 't6', 't2');
		const cleared = clearBell(marks, 't5');
		expect(cleared.has('t5')).toBe(false);
		expect(cleared.has('t6')).toBe(true);
		expect(marks.has('t5')).toBe(true);
		expect(clearBell(cleared, 't5')).toBe(cleared);
		expect(clearBell(none, 'nope')).toBe(none);
	});
});
