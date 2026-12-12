/**
 * tmux のタブ(要件95 契約6 の 1・契約7・契約8)。中身は `{ kind: 'tmux', session }`(セッション名)。
 *
 * - 開く: そのセッションのタブがこの窓にあれば表にし(`findTmuxTab`)、無ければ今のタブの右隣に作る(`newTmuxTab`)
 * - 名前を変えたセッションのタブは新しい名前に付け替える(`renameTmuxTabs`=契約14 の 5)
 * - 付け直しに失敗した(セッションが無い・tmux が無い)タブは空のタブに戻す(`resetTmuxTab`)
 * - 閉じるときの確認と Command + Q の「実行中」は terminal だけ(`terminalTabs` は tmux を含まない=契約7 の 3)
 */
import { activeTab, newEmptyTab, type TabId, type Workspace } from './tabs';
import type { ContentKind, TabContent } from './tab-content';

function withContent(ws: Workspace, tabId: TabId, content: TabContent): Workspace {
	return { ...ws, tabs: { ...ws.tabs, [tabId]: { id: tabId, content } } };
}

/**
 * 今のタブの右隣に content のタブを作って表にする。今のタブが空なら置き換える(newTerminalTab と同じ)。
 * tmux と claude-attach(要件102)のタブが使う。
 */
export function newContentTab(ws: Workspace, content: TabContent): { workspace: Workspace; tabId: TabId } {
	const current = activeTab(ws);
	if (current.content.kind === 'empty') return { workspace: withContent(ws, current.id, content), tabId: current.id };
	const { workspace, tabId } = newEmptyTab(ws);
	return { workspace: withContent(workspace, tabId, content), tabId };
}

/** 窓の kind のタブ(グループの並びの順)。tabIds を渡せばその中の kind だけ(知らない id は無視)。 */
export function tabsOfKind(ws: Workspace, kind: ContentKind, tabIds?: readonly TabId[]): TabId[] {
	const wanted = tabIds === undefined ? null : new Set(tabIds);
	const out: TabId[] = [];
	for (const group of Object.values(ws.groups)) {
		for (const id of group.tabs) {
			if (ws.tabs[id]?.content.kind !== kind) continue;
			if (wanted !== null && !wanted.has(id)) continue;
			out.push(id);
		}
	}
	return out;
}

/** kind のタブを空のタブに戻す(id と並びは保つ)。知らない id・kind でない → 同じ参照。 */
export function resetTabOfKind(ws: Workspace, tabId: TabId, kind: ContentKind): Workspace {
	if (ws.tabs[tabId]?.content.kind !== kind) return ws;
	return withContent(ws, tabId, { kind: 'empty' });
}

/** 今のタブの右隣に tmux のタブを作って表にする。今のタブが空なら置き換える(newTerminalTab と同じ)。 */
export function newTmuxTab(ws: Workspace, session: string): { workspace: Workspace; tabId: TabId } {
	return newContentTab(ws, { kind: 'tmux', session });
}

/** 窓の tmux のタブ(グループの並びの順)。tabIds を渡せばその中の tmux だけ(知らない id は無視)。 */
export function tmuxTabs(ws: Workspace, tabIds?: readonly TabId[]): TabId[] {
	return tabsOfKind(ws, 'tmux', tabIds);
}

/** セッション名が完全に等しい tmux のタブ(契約6 の 1・5)。無ければ null。 */
export function findTmuxTab(ws: Workspace, session: string): TabId | null {
	if (session.length === 0) return null;
	for (const id of tmuxTabs(ws)) {
		const content = ws.tabs[id].content;
		if (content.kind === 'tmux' && content.session === session) return id;
	}
	return null;
}

/** 契約6 の 1: ターミナルのセッション ID → そのタブ(`tmux_reveal_tab` の受け手)。無ければ null。 */
export function tabOfTerminal(sessions: ReadonlyMap<TabId, number>, terminalId: number): TabId | null {
	for (const [tabId, id] of sessions) if (id === terminalId) return tabId;
	return null;
}

/** 契約8 の 2・3: 付け直せなかった tmux のタブを空のタブに戻す(id と並びは保つ)。知らない id・tmux でない → 同じ参照。 */
export function resetTmuxTab(ws: Workspace, tabId: TabId): Workspace {
	return resetTabOfKind(ws, tabId, 'tmux');
}

/**
 * 契約14 の 5: 名前が from に完全に等しい tmux のタブ(どのグループでも・何枚でも)の session を to にする。id・並び・表のタブ・
 * tree・nextId は保ち、ほかのタブは同じ参照のまま。変わるタブが無い・from === to・from か to が空 → 同じ参照。
 */
export function renameTmuxTabs(ws: Workspace, from: string, to: string): Workspace {
	if (from.length === 0 || to.length === 0 || from === to) return ws;
	let tabs: Workspace['tabs'] | null = null;
	for (const [id, tab] of Object.entries(ws.tabs)) {
		if (tab.content.kind !== 'tmux' || tab.content.session !== from) continue;
		tabs ??= { ...ws.tabs };
		tabs[id] = { ...tab, content: { kind: 'tmux', session: to } };
	}
	return tabs === null ? ws : { ...ws, tabs };
}
