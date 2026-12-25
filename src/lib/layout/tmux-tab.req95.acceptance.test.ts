/**
 * 要件95(tmux のパネル)段階1 の受け入れテスト — タブの中身の種類 `tmux` と復元の純関数(docs/requirements/req-95.md
 * 契約7・契約8・契約12 の 2 / AC-95-8・9・10。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-05・docs/requirements/req-95-interfaces.md)
 * ```ts
 * // src/lib/layout/tab-content.ts
 * export type TmuxContent = { kind: 'tmux'; session: string };
 * export function tmuxTabTitle(session: string): string;            // `tmux: ${session}`
 * CONTENT_KINDS.tmux = { kind: 'tmux', title, tooltip: () => null, replaceable: () => false, onSplit: 'empty',
 *                        closeConfirm: () => 'none', whenHidden: () => 'keep', keepMounted: true }
 * isTabContent({ kind: 'tmux', session })  // session が空でない文字列で制御文字を含まないときだけ真
 * sameContent(tmux a, tmux b) === (a.session === b.session)
 * // src/lib/layout/workspace-persist.ts: tmux は種類とセッション名を保つ。不正な session は { kind: 'empty' }(id と並びは保つ)
 * // src/lib/layout/tmux-tabs.ts
 * export function newTmuxTab(ws, session): { workspace; tabId }     // 今のタブの右隣(今のタブが空なら置き換える)
 * export function tmuxTabs(ws, tabIds?): TabId[]                     // terminalTabs は tmux を含まない(変えない)
 * export function findTmuxTab(ws, session): TabId | null             // 名前が完全に等しい tmux のタブ
 * export function resetTmuxTab(ws, tabId): Workspace                 // 中身を { kind: 'empty' } に(契約8 の 2・3)
 * // src/lib/layout/tab-menu.ts
 * export const MENU_NEW_TMUX_SESSION_EVENT = 'menu_new_tmux_session';
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-05)
 * - `sameContent(tmux, tmux)` は同じセッション名なら真(terminal どうしは別のセッションなので偽だが、tmux は名前で同じものを指す。
 *   契約6 の 1「既に開いていればそのタブを表にする」の材料)
 * - 復元で不正な `session` のタブは捨てずに空のタブにする(契約8 の 4「読み込みで捨てて空のタブ」。terminal の空のタブへの
 *   戻し方と同じで、グループが空になって文書のタブまで失うのを避ける)
 * - `newTmuxTab` は newTerminalTab と同じく、今のタブが空なら置き換える(空のタブを取り残さない)
 */
import { describe, expect, test } from 'vitest';
import {
	CONTENT_KINDS,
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
	tmuxTabTitle,
	type ContentContext,
	type ContentKindDefinition,
	type TabContent,
} from './tab-content';
import { emptyWorkspace, newTerminalTab, openDocument, planMoveTabToNewWindow, tabsOf, terminalTabs, type Workspace } from './tabs';
import { findTmuxTab, newTmuxTab, resetTmuxTab, tabOfTerminal, tmuxTabs } from './tmux-tabs';
import * as tabMenu from './tab-menu';
import { buildTabMenu, type TabMenuItem } from './tab-menu';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';
import { CJK } from '$lib/cjk.testkit';

const clean: ContentContext = { isDirty: () => false };
const TMUX = (session: string): TabContent => ({ kind: 'tmux', session });
const DOC = 'file:///r/a.md';

function withDoc(): { ws: Workspace; docTab: string } {
	const r = openDocument(emptyWorkspace(), DOC, 'new-tab', clean);
	return { ws: r.workspace, docTab: r.tabId };
}

// ---------------------------------------------------------------------------
// 契約7 の 1・2 — 種類 tmux の決めごと
// ---------------------------------------------------------------------------

describe('AC-95-9: 中身の種類 tmux の決めごと(契約7)', () => {
	test('CONTENT_KINDS に tmux の行がある(document・empty・terminal・tmux・web)', () => {
		// 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 4): claude-attach の行を足す(値は claude-attach-tab.req102.acceptance.test.ts)。
		// 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約2 の 1・2): shortcuts の行を足す(値は shortcuts-tab.req130.acceptance.test.ts)。
		expect(Object.keys(CONTENT_KINDS).sort()).toEqual(['branches', 'claude-attach', 'document', 'empty', 'shortcuts', 'terminal', 'tmux', 'web']); // 要件96(2026-12-06 要件側更新の承認 3): branches
		const row = (CONTENT_KINDS as Record<string, ContentKindDefinition>).tmux;
		expect(row.kind).toBe('tmux');
		expect(kindOf(TMUX('vellis')).kind).toBe('tmux');
	});

	// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (j)・契約11・AC-111-11): セッションのタブの見出しは名前だけ。
	//   前: tmuxTabTitle('vellis') = 'tmux: vellis'・contentTitle = 'tmux: coo:2'
	//   後: tmuxTabTitle('vellis') = 'vellis'・contentTitle = 'coo:2'(説明が無いことは同じ)
	test('見出しは名前だけ(英語の飾りを付けない)・説明は無い', () => {
		expect(tmuxTabTitle('vellis')).toBe('vellis');
		expect(contentTitle(TMUX('coo:2'))).toBe('coo:2');
		expect(CJK.test(contentTitle(TMUX('x')))).toBe(false);
		expect(contentTooltip(TMUX('vellis'))).toBeNull();
	});

	test('置き換えてはいけない(ツリーのクリックは新しいタブ=terminal と同じ)。未保存の判定は呼ばれない', () => {
		let asked = 0;
		const ctx: ContentContext = {
			isDirty: () => {
				asked++;
				return false;
			},
		};
		expect(isReplaceable(TMUX('vellis'), ctx)).toBe(false);
		expect(asked).toBe(0);
	});

	test('閉じるときの確認は none(切り離すだけ=契約7 の 3)。terminal は terminal のまま', () => {
		expect(closeConfirmOf(TMUX('vellis'), clean)).toBe('none');
		expect(closeConfirmOf(TMUX('vellis'), { isDirty: () => true })).toBe('none');
		expect(closeConfirmOf({ kind: 'terminal' }, clean)).toBe('terminal');
	});

	test('表でないあいだも部品を持ち続け(keepMounted)、負荷は止めない(keep)・分割は複製しない(empty)', () => {
		expect(CONTENT_KINDS.tmux.keepMounted).toBe(true);
		expect(keepsMounted(TMUX('vellis'))).toBe(true);
		expect(hiddenPolicyOf(TMUX('vellis'))).toBe('keep');
		expect(CONTENT_KINDS.tmux.onSplit).toBe('empty');
	});

	test('documentUriOf は null・sameContent は同じセッション名なら真', () => {
		expect(documentUriOf(TMUX('vellis'))).toBeNull();
		expect(sameContent(TMUX('vellis'), TMUX('vellis'))).toBe(true);
		expect(sameContent(TMUX('vellis'), TMUX('vellis-2'))).toBe(false);
		expect(sameContent(TMUX('vellis'), { kind: 'terminal' })).toBe(false);
		expect(sameContent({ kind: 'terminal' }, { kind: 'terminal' })).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// 契約8 の 4 — 保存値の形
// ---------------------------------------------------------------------------

describe('AC-95-10: isTabContent は tmux の session を確かめる(契約8 の 4)', () => {
	test('空でない文字列で制御文字を含まなければ受け入れる(余計な欄は無視)', () => {
		expect(isTabContent({ kind: 'tmux', session: 'vellis' })).toBe(true);
		expect(isTabContent({ kind: 'tmux', session: 'coo:2' })).toBe(true);
		expect(isTabContent({ kind: 'tmux', session: '日本語' })).toBe(true);
		expect(isTabContent({ kind: 'tmux', session: 'vellis', detachOthers: true })).toBe(true);
	});

	test('文字列でない・空・制御文字を含む・無い → 拒む', () => {
		expect(isTabContent({ kind: 'tmux', session: '' })).toBe(false);
		expect(isTabContent({ kind: 'tmux', session: 42 })).toBe(false);
		expect(isTabContent({ kind: 'tmux', session: null })).toBe(false);
		expect(isTabContent({ kind: 'tmux' })).toBe(false);
		expect(isTabContent({ kind: 'tmux', session: 'a\u0007b' })).toBe(false);
		expect(isTabContent({ kind: 'tmux', session: 'a\nb' })).toBe(false);
		expect(isTabContent({ kind: 'tmux', session: '\u001b[0m' })).toBe(false);
		expect(isTabContent({ kind: 'tmux', session: 'x\u007f' })).toBe(false);
		// 知らない種類は今までどおり
		expect(isTabContent({ kind: 'agent', sessionId: 'x' })).toBe(false);
		expect(() => kindOf({ kind: 'agent' } as unknown as TabContent)).toThrow();
	});
});

describe('AC-95-10: 復元は tmux のタブを種類とセッション名を保って戻す(契約8 の 1・4)。terminal は空のタブのまま(契約12 の 2)', () => {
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

	test('tmux は { kind, session } だけを保つ・terminal は empty・不正な session は empty(id と並びは保つ)', () => {
		const raw = snapshotWithTabs(
			{
				t1: { id: 't1', content: { kind: 'document', uri: DOC } },
				t2: { id: 't2', content: { kind: 'terminal' } },
				t3: { id: 't3', content: { kind: 'tmux', session: 'vellis', detachOthers: true } },
				t4: { id: 't4', content: { kind: 'tmux', session: '' } },
				t5: { id: 't5', content: { kind: 'tmux', session: 'bad\u0007name' } },
				t6: { id: 't6', content: { kind: 'tmux', session: 7 } },
			},
			['t1', 't2', 't3', 't4', 't5', 't6']
		);
		const snap = parseWorkspaceSnapshot(raw);
		expect(snap).not.toBeNull();
		const ws = snap!.workspace;
		expect(ws.groups.g1.tabs).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
		expect(ws.tabs.t1.content).toEqual({ kind: 'document', uri: DOC });
		expect(ws.tabs.t2.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t3.content).toEqual({ kind: 'tmux', session: 'vellis' });
		expect(ws.tabs.t4.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t5.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t6.content).toEqual({ kind: 'empty' });
	});

	test('serialize → parse の往復で tmux のタブが残る', () => {
		const { ws } = withDoc();
		const { workspace } = newTmuxTab(ws, 'coo:2');
		const back = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(workspace, {}));
		expect(back).not.toBeNull();
		const tmux = Object.values(back!.workspace.tabs).filter((t) => t.content.kind === 'tmux');
		expect(tmux).toHaveLength(1);
		expect(tmux[0].content).toEqual({ kind: 'tmux', session: 'coo:2' });
		expect(findTmuxTab(back!.workspace, 'coo:2')).toBe(tmux[0].id);
	});
});

// ---------------------------------------------------------------------------
// 契約6 の 1・契約7 — tmux のタブの作り方・探し方
// ---------------------------------------------------------------------------

describe('AC-95-8: newTmuxTab / findTmuxTab / tmuxTabs(契約6 の 1)', () => {
	test('今のタブが空なら置き換える(同じ id)。文書が表なら右隣に作って表にする', () => {
		const empty = emptyWorkspace();
		const emptyId = tabsOf(empty)[0].id;
		const a = newTmuxTab(empty, 'vellis');
		expect(a.tabId).toBe(emptyId);
		expect(a.workspace.tabs[emptyId].content).toEqual({ kind: 'tmux', session: 'vellis' });
		expect(tabsOf(a.workspace)).toHaveLength(1);

		const { ws, docTab } = withDoc();
		const b = newTmuxTab(ws, 'vellis');
		expect(b.tabId).not.toBe(docTab);
		const order = tabsOf(b.workspace).map((t) => t.id);
		expect(order.indexOf(b.tabId)).toBe(order.indexOf(docTab) + 1);
		expect(b.workspace.groups[b.workspace.focused].active).toBe(b.tabId);
		expect(b.workspace.tabs[b.tabId].content).toEqual({ kind: 'tmux', session: 'vellis' });
		expect(ws.tabs[b.tabId]).toBeUndefined();
	});

	test('findTmuxTab は名前が完全に等しい tmux のタブだけ(前方一致・coo と coo:2 を取り違えない)', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'coo');
		const b = newTmuxTab(a.workspace, 'coo:2');
		const c = newTmuxTab(b.workspace, 'vellis');
		expect(findTmuxTab(c.workspace, 'coo')).toBe(a.tabId);
		expect(findTmuxTab(c.workspace, 'coo:2')).toBe(b.tabId);
		expect(findTmuxTab(c.workspace, 'vellis')).toBe(c.tabId);
		expect(findTmuxTab(c.workspace, 'vel')).toBeNull();
		expect(findTmuxTab(c.workspace, 'coo:')).toBeNull();
		expect(findTmuxTab(c.workspace, '')).toBeNull();
	});

	test('tmuxTabs は tmux のタブだけ(並びの順・tabIds で絞れる)。terminalTabs は tmux を含まない', () => {
		const { ws } = withDoc();
		const t = newTerminalTab(ws);
		const a = newTmuxTab(t.workspace, 'a');
		const b = newTmuxTab(a.workspace, 'b');
		expect(tmuxTabs(b.workspace)).toEqual([a.tabId, b.tabId]);
		expect(tmuxTabs(b.workspace, [b.tabId, 'nope'])).toEqual([b.tabId]);
		expect(terminalTabs(b.workspace)).toEqual([t.tabId]);
	});

	test('resetTmuxTab は中身を空に戻す(id と並びは保つ)。知らない id・tmux でないタブは同じ参照', () => {
		const { ws, docTab } = withDoc();
		const a = newTmuxTab(ws, 'gone');
		const reset = resetTmuxTab(a.workspace, a.tabId);
		expect(reset.tabs[a.tabId].content).toEqual({ kind: 'empty' });
		expect(tabsOf(reset).map((t) => t.id)).toEqual(tabsOf(a.workspace).map((t) => t.id));
		expect(reset.tabs[docTab].content).toEqual({ kind: 'document', uri: DOC });
		expect(resetTmuxTab(a.workspace, 'nope')).toBe(a.workspace);
		expect(resetTmuxTab(a.workspace, docTab)).toBe(a.workspace);
	});
});

describe('AC-95-8: tabOfTerminal — ターミナル ID からタブを引く(契約6 の 1 の前半・reviewer P2: tmux_reveal_tab の受け手の材料)', () => {
	test('一致するタブの id・無ければ null・空の対応でも落ちない', () => {
		const sessions = new Map<string, number>([
			['t1', 7],
			['t2', 12],
		]);
		expect(tabOfTerminal(sessions, 7)).toBe('t1');
		expect(tabOfTerminal(sessions, 12)).toBe('t2');
		expect(tabOfTerminal(sessions, 1)).toBeNull();
		expect(tabOfTerminal(new Map(), 7)).toBeNull();
		expect(tabOfTerminal(sessions, Number.NaN)).toBeNull();
	});
});

describe('AC-95-9: tmux のタブはほかの窓へ移せない・右クリックは terminal と同じ', () => {
	test('planMoveTabToNewWindow は null', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'vellis');
		expect(planMoveTabToNewWindow(a.workspace, a.tabId, 'file:///r')).toBeNull();
	});

	test('buildTabMenu: Move Tab to New Window / Copy Path / Reveal in Finder は無効・Close は有効', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'vellis');
		const items = buildTabMenu(a.workspace, a.tabId).filter((e): e is TabMenuItem => !('separator' in e));
		const byId = Object.fromEntries(items.map((i) => [i.id, i.enabled]));
		expect(byId['move-tab-to-new-window']).toBe(false);
		expect(byId['copy-path']).toBe(false);
		expect(byId['reveal-in-finder']).toBe(false);
		expect(byId.close).toBe(true);
	});

	// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約7・AC-111-6): File ▸ New tmux Session は無くなり New Session… に。
	//   前: MENU_NEW_TMUX_SESSION_EVENT = 'menu_new_tmux_session'・後: その定数は無く、MENU_NEW_SESSION_EVENT = 'menu_new_session'
	test('File ▸ New Session… のイベント名は menu.rs と同じ綴り(New tmux Session のイベントは無い)', () => {
		const names = tabMenu as unknown as Record<string, unknown>;
		expect(names.MENU_NEW_TMUX_SESSION_EVENT).toBeUndefined();
		expect(names.MENU_NEW_SESSION_EVENT).toBe('menu_new_session');
	});
});
