/**
 * ブランチのツリーのタブ(要件96 契約1 の 1)。中身は `{ kind: 'branches' }`(窓のルートのリポジトリを映す)。
 *
 * - 開く: この窓にあれば表にし(`findBranchesTab`)、無ければ今のタブの右隣に作る(`newBranchesTab`)=1 つの窓に 1 つ
 * - 今のタブが空なら置き換える(newTerminalTab・newTmuxTab と同じ=空のタブを取り残さない)
 */
import { activateTab, activeTab, newEmptyTab, type TabId, type Workspace } from './tabs';
import type { TabContent } from './tab-content';

const BRANCHES: TabContent = { kind: 'branches' };

/** 今のタブの右隣にブランチのツリーのタブを作って表にする。今のタブが空なら置き換える。 */
export function newBranchesTab(ws: Workspace): { workspace: Workspace; tabId: TabId } {
	const current = activeTab(ws);
	if (current.content.kind === 'empty') {
		return { workspace: { ...ws, tabs: { ...ws.tabs, [current.id]: { id: current.id, content: BRANCHES } } }, tabId: current.id };
	}
	const { workspace, tabId } = newEmptyTab(ws);
	return { workspace: { ...workspace, tabs: { ...workspace.tabs, [tabId]: { id: tabId, content: BRANCHES } } }, tabId };
}

/** この窓のブランチのツリーのタブ(グループの並びの順で最初の 1 つ)。無ければ null。 */
export function findBranchesTab(ws: Workspace): TabId | null {
	for (const group of Object.values(ws.groups)) {
		for (const id of group.tabs) {
			if (ws.tabs[id]?.content.kind === 'branches') return id;
		}
	}
	return null;
}

/** View ▸ Branches: あれば表にする(新しいタブを作らない)、無ければ newBranchesTab。 */
export function openBranchesTab(ws: Workspace): { workspace: Workspace; tabId: TabId } {
	const found = findBranchesTab(ws);
	if (found !== null) return { workspace: activateTab(ws, found), tabId: found };
	return newBranchesTab(ws);
}
