/**
 * 要件102(Agents のパネル)ステージ1 周回2 の受け入れテスト — タブの中身の種類 `claude-attach` と復元の純関数
 * (docs/requirements/req-102.md 契約7 の 3・契約8・契約11 の 4・契約12 / AC-102-9・10。unit プロジェクト)
 *
 * ## 実装への契約(test-writer 2026-12-10 周回2。implementer はこれに従う)
 * ```ts
 * // src/lib/layout/tab-content.ts
 * export type ClaudeAttachContent = { kind: 'claude-attach'; sessionId: string; name: string };
 * export function claudeAttachTabTitle(name: string): string;      // `claude: ${name}`
 * CONTENT_KINDS['claude-attach'] = { kind: 'claude-attach', title, tooltip: () => null, replaceable: () => false, onSplit: 'empty',
 *                                    closeConfirm: () => 'none', whenHidden: () => 'keep', keepMounted: true }   // tmux と同じ
 * isTabContent({ kind: 'claude-attach', sessionId, name })
 *   // sessionId=英数字で始まり英数字と - _ だけ・64 文字以下(契約11 の 4。Rust の is_claude_attach_id と同じ形)、
 *   // name=空でない文字列で制御文字を含まない。どちらかが違えば偽
 * sameContent(a, b) === (a.sessionId === b.sessionId)              // 同じ background のセッションを指す
 * // src/lib/layout/workspace-persist.ts: claude-attach は { kind, sessionId, name } だけを保つ。形の悪いものは { kind: 'empty' }
 * // src/lib/layout/tabs.ts: planMoveTabToNewWindow は claude-attach でも null・terminalTabs は claude-attach を含まない
 * // src/lib/layout/claude-attach-tabs.ts(新しいファイル)
 * export const CLAUDE_ATTACH_GONE_ERROR = 'claude-attach: the background session is gone';   // Rust と同じ綴り
 * export function claudeAttachGoneMessage(name: string): string;   // `Background session ${name} is no longer running.`
 * export function claudeAttachFailureMessage(error: string, name: string): string;
 *   // error に CLAUDE_ATTACH_GONE_ERROR を含めば claudeAttachGoneMessage(name)・ほかは error の最初の行(前後の空白を除く)
 * export function newClaudeAttachTab(ws, sessionId, name): { workspace; tabId }   // 今のタブの右隣(今のタブが空なら置き換える)
 * export function claudeAttachTabs(ws, tabIds?): TabId[]             // 並びの順・tabIds で絞れる
 * export function findClaudeAttachTab(ws, sessionId): TabId | null   // sessionId が完全に等しいタブ
 * export function resetClaudeAttachTab(ws, tabId): Workspace         // 中身を { kind: 'empty' } に(id と並びは保つ)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-10 周回2)
 * - `name` も復元で確かめる(見出しに出るので、空・制御文字入りは sessionId の形が悪いときと同じく空のタブに戻す)
 * - `sameContent` は sessionId で比べる(名前は表示のためで、同じ background のセッションを指すかは id で決まる)
 * - id の形は Rust の `is_claude_attach_id` と同じにする(先頭が `-` の id は `claude attach` のオプションに読まれ得るので、先頭は英数字)
 */
import { describe, expect, test } from 'vitest';
import {
	CONTENT_KINDS,
	claudeAttachTabTitle,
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
import { emptyWorkspace, newTerminalTab, openDocument, planMoveTabToNewWindow, tabsOf, terminalTabs, type Workspace } from './tabs';
import { newTmuxTab, tmuxTabs } from './tmux-tabs';
import {
	CLAUDE_ATTACH_GONE_ERROR,
	claudeAttachFailureMessage,
	claudeAttachGoneMessage,
	claudeAttachTabs,
	findClaudeAttachTab,
	newClaudeAttachTab,
	resetClaudeAttachTab,
} from './claude-attach-tabs';
import { buildTabMenu, type TabMenuItem } from './tab-menu';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';
import { CJK } from '$lib/cjk.testkit';

const clean: ContentContext = { isDirty: () => false };
const ATTACH = (sessionId: string, name = 'fix-tests'): TabContent =>
	({ kind: 'claude-attach', sessionId, name }) as unknown as TabContent;
const DOC = 'file:///r/a.md';

function withDoc(): { ws: Workspace; docTab: string } {
	const r = openDocument(emptyWorkspace(), DOC, 'new-tab', clean);
	return { ws: r.workspace, docTab: r.tabId };
}

// ---------------------------------------------------------------------------
// 契約8 の 1・3 — 種類 claude-attach の決めごと
// ---------------------------------------------------------------------------

describe('AC-102-10: 中身の種類 claude-attach の決めごと(契約8 の 1・3)', () => {
	test('CONTENT_KINDS に claude-attach の行がある', () => {
		const row = (CONTENT_KINDS as Record<string, ContentKindDefinition>)['claude-attach'];
		expect(row).toBeDefined();
		expect(row.kind).toBe('claude-attach');
		expect(kindOf(ATTACH('d14cba8b')).kind).toBe('claude-attach');
	});

	test('見出しは `claude: <名前>`(英語)・説明は無い', () => {
		expect(claudeAttachTabTitle('fix-tests')).toBe('claude: fix-tests');
		expect(contentTitle(ATTACH('d14cba8b', 'nightly'))).toBe('claude: nightly');
		expect(CJK.test(contentTitle(ATTACH('d14cba8b', 'x')))).toBe(false);
		expect(contentTooltip(ATTACH('d14cba8b'))).toBeNull();
	});

	test('置き換えてはいけない。未保存の判定は呼ばれない', () => {
		let asked = 0;
		const ctx: ContentContext = {
			isDirty: () => {
				asked++;
				return false;
			},
		};
		expect(isReplaceable(ATTACH('d14cba8b'), ctx)).toBe(false);
		expect(asked).toBe(0);
	});

	test('閉じるときの確認は none(閉じても background のセッションは動き続ける)。terminal は terminal のまま', () => {
		expect(closeConfirmOf(ATTACH('d14cba8b'), clean)).toBe('none');
		expect(closeConfirmOf(ATTACH('d14cba8b'), { isDirty: () => true })).toBe('none');
		expect(closeConfirmOf({ kind: 'terminal' }, clean)).toBe('terminal');
		expect(closeConfirmOf({ kind: 'tmux', session: 'vellis' }, clean)).toBe('none');
	});

	test('表でないあいだも部品を持ち続け(keepMounted・keep)・分割は複製しない(empty)', () => {
		const row = (CONTENT_KINDS as Record<string, ContentKindDefinition>)['claude-attach'];
		expect(row.keepMounted).toBe(true);
		expect(keepsMounted(ATTACH('d14cba8b'))).toBe(true);
		expect(hiddenPolicyOf(ATTACH('d14cba8b'))).toBe('keep');
		expect(row.onSplit).toBe('empty');
	});

	test('documentUriOf は null・sameContent は同じ sessionId なら真(名前は問わない)', () => {
		expect(documentUriOf(ATTACH('d14cba8b'))).toBeNull();
		expect(sameContent(ATTACH('d14cba8b', 'a'), ATTACH('d14cba8b', 'b'))).toBe(true);
		expect(sameContent(ATTACH('d14cba8b'), ATTACH('a1b2c3d4'))).toBe(false);
		expect(sameContent(ATTACH('d14cba8b'), { kind: 'terminal' })).toBe(false);
		expect(sameContent(ATTACH('vellis'), { kind: 'tmux', session: 'vellis' })).toBe(false);
	});

	test('種類 terminal・tmux の決めごとは変わらない(契約12)', () => {
		expect(CONTENT_KINDS.terminal.onSplit).toBe('empty');
		expect(CONTENT_KINDS.terminal.keepMounted).toBe(true);
		expect(CONTENT_KINDS.tmux.onSplit).toBe('empty');
		expect(CONTENT_KINDS.tmux.keepMounted).toBe(true);
		// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (j)・契約11・AC-111-11): セッションのタブの見出しは名前だけ。
		// 前= 'tmux: vellis'・後= 'vellis'(onSplit・keepMounted は同じ)。
		expect(contentTitle({ kind: 'tmux', session: 'vellis' })).toBe('vellis');
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 5・契約11 の 4 — 保存値の形
// ---------------------------------------------------------------------------

describe('AC-102-10: isTabContent は claude-attach の sessionId と name を確かめる(契約8 の 5・契約11 の 4)', () => {
	test('id=英数字で始まり英数字と - _ だけ・64 文字以下、name=空でない文字列なら受け入れる(余計な欄は無視)', () => {
		for (const id of ['d14cba8b', 'd14cba8b-6336-40e6-806c-16130d274549', 'a_b-C9', 'x'.repeat(64)]) {
			expect(isTabContent({ kind: 'claude-attach', sessionId: id, name: 'fix-tests' })).toBe(true);
		}
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b', name: '日本語の名前' })).toBe(true);
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b', name: 'x', pid: 4 })).toBe(true);
	});

	test('形の悪い id は拒む', () => {
		for (const id of ['', ' ', 'a b', "a'b", 'a;b', 'a$b', '../x', '-', '-x', '_x', '--help', '日本', 'a\nb', 'x'.repeat(65)]) {
			expect(isTabContent({ kind: 'claude-attach', sessionId: id, name: 'x' }), JSON.stringify(id)).toBe(false);
		}
		expect(isTabContent({ kind: 'claude-attach', sessionId: 42, name: 'x' })).toBe(false);
		expect(isTabContent({ kind: 'claude-attach', sessionId: null, name: 'x' })).toBe(false);
		expect(isTabContent({ kind: 'claude-attach', name: 'x' })).toBe(false);
	});

	test('name が無い・文字列でない・空・制御文字を含む → 拒む', () => {
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b' })).toBe(false);
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b', name: 7 })).toBe(false);
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b', name: '' })).toBe(false);
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b', name: 'a\u0007b' })).toBe(false);
		expect(isTabContent({ kind: 'claude-attach', sessionId: 'd14cba8b', name: '\u001b[0m' })).toBe(false);
	});
});

describe('AC-102-10: 復元は claude-attach を種類と id と名前を保って戻す・形の悪いものは空のタブ(契約8 の 5)', () => {
	function snapshotWithTabs(tabs: Record<string, unknown>, order: string[]): string {
		return JSON.stringify({
			version: 1,
			workspace: {
				version: 1,
				tree: { type: 'group', group: 'g1' },
				groups: { g1: { id: 'g1', tabs: order, active: order[0] } },
				tabs,
				focused: 'g1',
				nextId: order.length + 1,
			},
			scroll: {},
		});
	}

	test('{ kind, sessionId, name } だけを保つ・形の悪いものは empty(id と並びは保つ)・terminal と tmux は今のまま', () => {
		const raw = snapshotWithTabs(
			{
				t1: { id: 't1', content: { kind: 'document', uri: DOC } },
				t2: { id: 't2', content: { kind: 'claude-attach', sessionId: 'd14cba8b', name: 'fix-tests', pid: 45898 } },
				t3: { id: 't3', content: { kind: 'claude-attach', sessionId: "d14c'; rm -rf ~", name: 'x' } },
				t4: { id: 't4', content: { kind: 'claude-attach', sessionId: 'x'.repeat(65), name: 'x' } },
				t5: { id: 't5', content: { kind: 'claude-attach', sessionId: 'd14cba8b' } },
				t6: { id: 't6', content: { kind: 'terminal' } },
				t7: { id: 't7', content: { kind: 'tmux', session: 'vellis' } },
			},
			['t1', 't2', 't3', 't4', 't5', 't6', 't7']
		);
		const snap = parseWorkspaceSnapshot(raw);
		expect(snap).not.toBeNull();
		const ws = snap!.workspace;
		expect(ws.groups.g1.tabs).toEqual(['t1', 't2', 't3', 't4', 't5', 't6', 't7']);
		expect(ws.tabs.t1.content).toEqual({ kind: 'document', uri: DOC });
		expect(ws.tabs.t2.content).toEqual({ kind: 'claude-attach', sessionId: 'd14cba8b', name: 'fix-tests' });
		expect(ws.tabs.t3.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t4.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t5.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t6.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t7.content).toEqual({ kind: 'tmux', session: 'vellis' });
	});

	test('serialize → parse の往復で claude-attach のタブが残る', () => {
		const { ws } = withDoc();
		const { workspace } = newClaudeAttachTab(ws, 'd14cba8b', 'fix-tests');
		const back = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(workspace, {}));
		expect(back).not.toBeNull();
		const tabs = Object.values(back!.workspace.tabs).filter((t) => t.content.kind === ('claude-attach' as TabContent['kind']));
		expect(tabs).toHaveLength(1);
		expect(tabs[0].content).toEqual({ kind: 'claude-attach', sessionId: 'd14cba8b', name: 'fix-tests' });
		expect(findClaudeAttachTab(back!.workspace, 'd14cba8b')).toBe(tabs[0].id);
	});
});

// ---------------------------------------------------------------------------
// 契約7 の 3 — claude-attach のタブの作り方・探し方
// ---------------------------------------------------------------------------

describe('AC-102-9: newClaudeAttachTab / findClaudeAttachTab / claudeAttachTabs / resetClaudeAttachTab(契約7 の 3)', () => {
	test('今のタブが空なら置き換える(同じ id)。文書が表なら右隣に作って表にする', () => {
		const empty = emptyWorkspace();
		const emptyId = tabsOf(empty)[0].id;
		const a = newClaudeAttachTab(empty, 'd14cba8b', 'fix-tests');
		expect(a.tabId).toBe(emptyId);
		expect(a.workspace.tabs[emptyId].content).toEqual({ kind: 'claude-attach', sessionId: 'd14cba8b', name: 'fix-tests' });

		const { ws, docTab } = withDoc();
		const b = newClaudeAttachTab(ws, 'd14cba8b', 'fix-tests');
		expect(b.tabId).not.toBe(docTab);
		const order = tabsOf(b.workspace).map((t) => t.id);
		expect(order.indexOf(b.tabId)).toBe(order.indexOf(docTab) + 1);
		expect(b.workspace.groups[b.workspace.focused].active).toBe(b.tabId);
		expect(ws.tabs[b.tabId]).toBeUndefined();
	});

	test('findClaudeAttachTab は sessionId が完全に等しいタブだけ', () => {
		const { ws } = withDoc();
		const a = newClaudeAttachTab(ws, 'd14cba8b', 'one');
		const b = newClaudeAttachTab(a.workspace, 'd14cba8b-2', 'two');
		const t = newTmuxTab(b.workspace, 'd14cba8b');
		expect(findClaudeAttachTab(t.workspace, 'd14cba8b')).toBe(a.tabId);
		expect(findClaudeAttachTab(t.workspace, 'd14cba8b-2')).toBe(b.tabId);
		expect(findClaudeAttachTab(t.workspace, 'd14cba8')).toBeNull();
		expect(findClaudeAttachTab(t.workspace, '')).toBeNull();
		expect(findClaudeAttachTab(t.workspace, 'nope')).toBeNull();
	});

	test('claudeAttachTabs は claude-attach のタブだけ(並びの順・tabIds で絞れる)。terminalTabs・tmuxTabs は含まない(Command + Q で数えない)', () => {
		const { ws } = withDoc();
		const t = newTerminalTab(ws);
		const m = newTmuxTab(t.workspace, 'coo');
		const a = newClaudeAttachTab(m.workspace, 'd14cba8b', 'one');
		const b = newClaudeAttachTab(a.workspace, 'a1b2c3d4', 'two');
		expect(claudeAttachTabs(b.workspace)).toEqual([a.tabId, b.tabId]);
		expect(claudeAttachTabs(b.workspace, [b.tabId, 'nope'])).toEqual([b.tabId]);
		expect(terminalTabs(b.workspace)).toEqual([t.tabId]);
		expect(tmuxTabs(b.workspace)).toEqual([m.tabId]);
	});

	test('resetClaudeAttachTab は中身を空に戻す(id と並びは保つ)。知らない id・claude-attach でないタブは同じ参照', () => {
		const { ws, docTab } = withDoc();
		const a = newClaudeAttachTab(ws, 'gone', 'old');
		const reset = resetClaudeAttachTab(a.workspace, a.tabId);
		expect(reset.tabs[a.tabId].content).toEqual({ kind: 'empty' });
		expect(tabsOf(reset).map((t) => t.id)).toEqual(tabsOf(a.workspace).map((t) => t.id));
		expect(reset.tabs[docTab].content).toEqual({ kind: 'document', uri: DOC });
		expect(resetClaudeAttachTab(a.workspace, 'nope')).toBe(a.workspace);
		expect(resetClaudeAttachTab(a.workspace, docTab)).toBe(a.workspace);
	});
});

describe('AC-102-10: claude-attach のタブはほかの窓へ移せない・右クリックは tmux と同じ(契約8 の 3)', () => {
	test('planMoveTabToNewWindow は null', () => {
		const { ws } = withDoc();
		const a = newClaudeAttachTab(ws, 'd14cba8b', 'fix-tests');
		expect(planMoveTabToNewWindow(a.workspace, a.tabId, 'file:///r')).toBeNull();
	});

	test('buildTabMenu: Move Tab to New Window / Copy Path / Reveal in Finder は無効・Close は有効', () => {
		const { ws } = withDoc();
		const a = newClaudeAttachTab(ws, 'd14cba8b', 'fix-tests');
		const items = buildTabMenu(a.workspace, a.tabId).filter((e): e is TabMenuItem => !('separator' in e));
		const byId = Object.fromEntries(items.map((i) => [i.id, i.enabled]));
		expect(byId['move-tab-to-new-window']).toBe(false);
		expect(byId['copy-path']).toBe(false);
		expect(byId['reveal-in-finder']).toBe(false);
		expect(byId.close).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 5 — 無くなっていたときの 1 行
// ---------------------------------------------------------------------------

describe('AC-102-10: 無くなった background のセッションの 1 行(契約8 の 5)', () => {
	test('Rust の誤りの文字と同じ綴り・決まった 1 行', () => {
		expect(CLAUDE_ATTACH_GONE_ERROR).toBe('claude-attach: the background session is gone');
		expect(claudeAttachGoneMessage('fix-tests')).toBe('Background session fix-tests is no longer running.');
	});

	test('claudeAttachFailureMessage: gone を含めば決まった 1 行・ほかは誤りの最初の行', () => {
		expect(claudeAttachFailureMessage(CLAUDE_ATTACH_GONE_ERROR, 'nightly')).toBe('Background session nightly is no longer running.');
		expect(claudeAttachFailureMessage(`Error: ${CLAUDE_ATTACH_GONE_ERROR}`, 'nightly')).toBe(
			'Background session nightly is no longer running.'
		);
		expect(claudeAttachFailureMessage('  Claude Code was not found.\nmore  ', 'nightly')).toBe('Claude Code was not found.');
		expect(CJK.test(claudeAttachFailureMessage(CLAUDE_ATTACH_GONE_ERROR, 'x'))).toBe(false);
	});
});
