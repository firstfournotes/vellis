/**
 * Keyboard Shortcuts のタブ(要件130 契約2 の 1)。中身は `{ kind: 'shortcuts' }`。開き方は Branches のタブ(branches-tab.ts)と
 * 同じ: この窓にあれば表にし、無ければ今のタブの右隣に作る(今のタブが空なら置き換える)=1 つの窓に 1 つ。
 */
import { activateTab, type TabId, type Workspace } from './tabs';
import { newContentTab, tabsOfKind } from './tmux-tabs';

/** 今のタブの右隣に Keyboard Shortcuts のタブを作って表にする。今のタブが空なら置き換える。 */
export function newShortcutsTab(ws: Workspace): { workspace: Workspace; tabId: TabId } {
	return newContentTab(ws, { kind: 'shortcuts' });
}

/** この窓の Keyboard Shortcuts のタブ。無ければ null。 */
export function findShortcutsTab(ws: Workspace): TabId | null {
	return tabsOfKind(ws, 'shortcuts')[0] ?? null;
}

/** Help ▸ Keyboard Shortcuts: あれば表にする(新しいタブを作らない)、無ければ newShortcutsTab。 */
export function openShortcutsTab(ws: Workspace): { workspace: Workspace; tabId: TabId } {
	const found = findShortcutsTab(ws);
	if (found !== null) return { workspace: activateTab(ws, found), tabId: found };
	return newShortcutsTab(ws);
}
