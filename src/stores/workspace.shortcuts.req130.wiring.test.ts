/**
 * 要件130 の受け入れテスト — store の `openShortcutsTab`(component プロジェクト・store を直に動かす)
 * (docs/requirements/req-130.md 契約2 の 1・2 / AC-130-2)
 *
 * ## 実装への約束
 * `workspace.openShortcutsTab(): TabId`(src/stores/workspace.svelte.ts)= 要件96 の `openBranchesTab` と同じ形:
 * 離れるタブの控えを取り(`#leave`)、`$lib/layout/shortcuts-tab` の結果を当て、窓の今の文書を外す(`windowState.clearDocument()`)。
 * 既に表なら何もしない。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workspace } from './workspace.svelte';
import { windowState } from './window-state.svelte';
import { activeTab, emptyWorkspace, tabsOf } from '$lib/layout/tabs';

vi.mock('$lib/ipc', () => ({ invoke: vi.fn(async () => undefined) }));

const DOC = { uri: 'file:///Users/a/notes/a.md', content: '# a\n', modified: 1 };

beforeEach(() => {
	workspace.load(emptyWorkspace());
	windowState.clearDocument();
	windowState.fileEditor = null;
});

describe('AC-130-2: workspace.openShortcutsTab()', () => {
	it('文書の右隣に開いて表にし、窓の今の文書を外す(Save・Print・ファイルの操作の対象にならない)', () => {
		workspace.openDocument(DOC, 'new-tab');
		expect(windowState.currentDocument?.uri).toBe(DOC.uri);
		const count = tabsOf(workspace.state).length;
		const id = workspace.openShortcutsTab();
		expect(workspace.activeTabId).toBe(id);
		expect(activeTab(workspace.state).content).toEqual({ kind: 'shortcuts' });
		expect(tabsOf(workspace.state)).toHaveLength(count + 1);
		expect(windowState.currentDocument).toBeNull();
	});

	it('2 回目は同じタブで、タブは増えない(表のときも、ほかのタブが表のときも)', () => {
		workspace.openDocument(DOC, 'new-tab');
		const docTab = workspace.activeTabId;
		const id = workspace.openShortcutsTab();
		const before = workspace.state;
		expect(workspace.openShortcutsTab()).toBe(id);
		expect(workspace.state, '既に表なら何も変えない').toBe(before);
		void workspace.activate(docTab);
		expect(workspace.openShortcutsTab()).toBe(id);
		expect(workspace.activeTabId).toBe(id);
		expect(tabsOf(workspace.state).filter((t) => t.content.kind === 'shortcuts')).toHaveLength(1);
	});

	// 仕上げの /verify の 1 回目で見つかった不具合の回帰: 空のタブは同じ id のまま中身が替わるので、id だけを見ると結果が捨てられる。
	it('今のタブが空(起動した直後・New Tab)なら、そのタブを置き換えて表にする', () => {
		const empty = workspace.activeTabId;
		const id = workspace.openShortcutsTab();
		expect(id).toBe(empty);
		expect(activeTab(workspace.state).content).toEqual({ kind: 'shortcuts' });
		expect(tabsOf(workspace.state)).toHaveLength(1);

		workspace.load(emptyWorkspace());
		workspace.openDocument(DOC, 'replace');
		workspace.newEmptyTab();
		workspace.openShortcutsTab();
		expect(tabsOf(workspace.state).map((t) => t.content.kind)).toEqual(['document', 'shortcuts']);
		expect(activeTab(workspace.state).content).toEqual({ kind: 'shortcuts' });
	});
});
