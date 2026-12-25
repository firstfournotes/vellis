/**
 * 要件95(tmux のパネル)契約14 の受け入れテスト — 開いているタブを新しい名前に合わせる純関数(docs/requirements/req-95.md
 * 契約14 の 5・契約8 / AC-95-15・Issue #934。unit プロジェクト)
 *
 * ## 配線に求める契約(implementer はこれに従う=test-writer 決定 2026-12-06・docs/requirements/req-95-interfaces.md「契約14」)
 * ```ts
 * // src/lib/layout/tmux-tabs.ts
 * export function renameTmuxTabs(ws: Workspace, from: string, to: string): Workspace;
 * //   名前が from に完全に等しい tmux のタブ(どのグループでも・何枚でも)の session を to にする。id・並び・表のタブは保つ。
 * //   変わるタブが無い・from === to・from か to が空 → 同じ参照。ほかのタブの Tab は同じ参照のまま
 * // src/lib/tmux-panel.ts
 * export const TMUX_SESSION_RENAMED_EVENT = 'tmux_session_renamed';   // Rust の TMUX_SESSION_RENAMED_EVENT と同綴り。payload { from, to }
 * export interface TmuxSessionRenamed { from: string; to: string }
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-06)
 * - 付け替えは Workspace の純関数に閉じる(見出し `tmux: <名前>` は tab-content の title が session から作るので、session を変えれば
 *   付いてくる。復元の保存も Workspace の内容から作るので、新しい名前で保存される=契約14 の 5 の「復元も新しい名前で付け直す」)
 * - 同じ名前のタブが複数あっても全部を変える(契約6 の 1 では 1 つしか作らないが、復元で重なることはあり得る。残すと古い名前の
 *   タブが再起動で `no longer exists` になる)
 */
import { describe, expect, test } from 'vitest';
import { contentTitle, type ContentContext, type TabContent } from './tab-content';
import { emptyWorkspace, openDocument, tabsOf, type Workspace } from './tabs';
import { findTmuxTab, newTmuxTab, renameTmuxTabs, tmuxTabs } from './tmux-tabs';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';
import { TMUX_SESSION_RENAMED_EVENT, type TmuxSessionRenamed } from '$lib/tmux-panel';

const clean: ContentContext = { isDirty: () => false };
const DOC = 'file:///r/a.md';

function withDoc(): { ws: Workspace; docTab: string } {
	const r = openDocument(emptyWorkspace(), DOC, 'new-tab', clean);
	return { ws: r.workspace, docTab: r.tabId };
}

describe('AC-95-15: renameTmuxTabs は名前が完全に等しい tmux のタブの session を新しい名前にする(契約14 の 5)', () => {
	// 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約11・AC-111-11): 見出しは名前だけ。前= 'tmux: work'・後= 'work'。
	test('そのタブだけ変わり、見出しが <新しい名前> になる。id・並び・表のタブは保つ', () => {
		const { ws, docTab } = withDoc();
		const a = newTmuxTab(ws, 'coo');
		const b = newTmuxTab(a.workspace, 'coo:2');
		const c = newTmuxTab(b.workspace, 'vellis');
		const before = c.workspace;
		const after = renameTmuxTabs(before, 'coo', 'work');
		expect(after).not.toBe(before);
		expect(after.tabs[a.tabId].content).toEqual({ kind: 'tmux', session: 'work' });
		expect(contentTitle(after.tabs[a.tabId].content)).toBe('work');
		expect(after.tabs[b.tabId].content).toEqual({ kind: 'tmux', session: 'coo:2' });
		expect(after.tabs[c.tabId].content).toEqual({ kind: 'tmux', session: 'vellis' });
		expect(after.tabs[docTab].content).toEqual({ kind: 'document', uri: DOC });
		// ほかのタブは同じ参照(描き直しを起こさない)
		expect(after.tabs[b.tabId]).toBe(before.tabs[b.tabId]);
		expect(after.tabs[docTab]).toBe(before.tabs[docTab]);
		expect(tabsOf(after).map((t) => t.id)).toEqual(tabsOf(before).map((t) => t.id));
		expect(after.groups[after.focused].active).toBe(before.groups[before.focused].active);
		expect(after.focused).toBe(before.focused);
		expect(after.tree).toEqual(before.tree);
		expect(after.nextId).toBe(before.nextId);
		// 前の名前では見つからず、新しい名前で見つかる(契約6 の 1 の「既に開いていれば」が新しい名前で働く)
		expect(findTmuxTab(after, 'coo')).toBeNull();
		expect(findTmuxTab(after, 'work')).toBe(a.tabId);
		expect(tmuxTabs(after)).toEqual([a.tabId, b.tabId, c.tabId]);
		// 元は不変
		expect(before.tabs[a.tabId].content).toEqual({ kind: 'tmux', session: 'coo' });
	});

	test('紛らわしい名前を取り違えない: coo を変えても coo:2・coo-2 は変わらず、coo:2 を変えても coo は変わらない', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'coo');
		const b = newTmuxTab(a.workspace, 'coo:2');
		const c = newTmuxTab(b.workspace, 'coo-2');
		const r1 = renameTmuxTabs(c.workspace, 'coo:2', 'second');
		expect(r1.tabs[a.tabId].content).toEqual({ kind: 'tmux', session: 'coo' });
		expect(r1.tabs[b.tabId].content).toEqual({ kind: 'tmux', session: 'second' });
		expect(r1.tabs[c.tabId].content).toEqual({ kind: 'tmux', session: 'coo-2' });
		const r2 = renameTmuxTabs(c.workspace, 'coo', 'x');
		expect(r2.tabs[a.tabId].content).toEqual({ kind: 'tmux', session: 'x' });
		expect(r2.tabs[b.tabId].content).toEqual({ kind: 'tmux', session: 'coo:2' });
		expect(r2.tabs[c.tabId].content).toEqual({ kind: 'tmux', session: 'coo-2' });
		expect(renameTmuxTabs(c.workspace, 'co', 'x')).toBe(c.workspace);
		expect(renameTmuxTabs(c.workspace, 'coo:', 'x')).toBe(c.workspace);
	});

	test('同じ名前のタブが複数(別のグループにも)あれば全部を変える', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'vellis');
		const b = newTmuxTab(a.workspace, 'other');
		// 2 つ目の同名のタブ(復元で重なった形)を直接置く
		const dup: Workspace = {
			...b.workspace,
			tabs: { ...b.workspace.tabs, dup: { id: 'dup', content: { kind: 'tmux', session: 'vellis' } as TabContent } },
			groups: {
				...b.workspace.groups,
				g2: { id: 'g2', tabs: ['dup'], active: 'dup' },
			},
			tree: { type: 'split', direction: 'row', children: [b.workspace.tree, { type: 'group', group: 'g2' }], sizes: [0.5, 0.5] },
		};
		const after = renameTmuxTabs(dup, 'vellis', 'renamed');
		expect(after.tabs[a.tabId].content).toEqual({ kind: 'tmux', session: 'renamed' });
		expect(after.tabs.dup.content).toEqual({ kind: 'tmux', session: 'renamed' });
		expect(after.tabs[b.tabId].content).toEqual({ kind: 'tmux', session: 'other' });
		expect(findTmuxTab(after, 'vellis')).toBeNull();
	});

	test('変わるタブが無い・from === to・空の名前 → 同じ参照(terminal・document・empty のタブには触れない)', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'vellis');
		expect(renameTmuxTabs(a.workspace, 'nope', 'x')).toBe(a.workspace);
		expect(renameTmuxTabs(a.workspace, 'vellis', 'vellis')).toBe(a.workspace);
		expect(renameTmuxTabs(a.workspace, '', 'x')).toBe(a.workspace);
		expect(renameTmuxTabs(a.workspace, 'vellis', '')).toBe(a.workspace);
		expect(renameTmuxTabs(emptyWorkspace(), 'vellis', 'x')).toEqual(emptyWorkspace());
		// document のタブは名前が合っても tmux でないので変わらない
		const doc = openDocument(emptyWorkspace(), 'file:///vellis', 'new-tab', clean).workspace;
		expect(renameTmuxTabs(doc, 'file:///vellis', 'x')).toBe(doc);
	});

	test('復元(契約8)も新しい名前で付け直す: 付け替えた Workspace を保存して読むと session は新しい名前', () => {
		const { ws } = withDoc();
		const a = newTmuxTab(ws, 'coo:2');
		const renamed = renameTmuxTabs(a.workspace, 'coo:2', 'second');
		const back = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(renamed, {}));
		expect(back).not.toBeNull();
		expect(back!.workspace.tabs[a.tabId].content).toEqual({ kind: 'tmux', session: 'second' });
		expect(findTmuxTab(back!.workspace, 'coo:2')).toBeNull();
		expect(findTmuxTab(back!.workspace, 'second')).toBe(a.tabId);
	});
});

describe('AC-95-15: 全窓への知らせ(契約14 の 5)の名前と形', () => {
	test('イベント名は Rust の TMUX_SESSION_RENAMED_EVENT と同じ綴り・payload は { from, to }', () => {
		expect(TMUX_SESSION_RENAMED_EVENT).toBe('tmux_session_renamed');
		const payload: TmuxSessionRenamed = { from: 'coo', to: 'work' };
		expect(Object.keys(payload).sort()).toEqual(['from', 'to']);
	});
});
