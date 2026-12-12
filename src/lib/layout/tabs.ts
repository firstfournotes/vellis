/**
 * 中央領域のタブの純関数(要件92 契約7・8・10・12 の 4・17 の 2・3・20・AC-92-6・14・17・19)。
 *
 * 中央領域の形(Workspace)は JSON にできる純粋なデータで、操作は「データを受けて新しいデータを返す」純関数
 * (設計記録 docs/layout-architecture.md §1・§3.2)。部品(TabStrip / MainArea)と store はこれを描く・呼ぶだけ。
 * どの関数も入力を変えない。第3段a で複数のグループ(分割・グループ間の移動・並べ替え)を足した。木の純関数は `group-tree.ts`。
 *
 * 不変条件: 各タブはちょうど 1 つのグループに 1 回・`active` はそのグループのタブ・`focused` は存在するグループ・
 * 同じグループに同じ URI のタブは 1 つ・グループは空にならない・id(タブ・グループで 1 つの通し番号)は再利用しない。
 */
import { CONTENT_KINDS, isReplaceable, type ContentContext, type DocumentContent, type TabContent } from './tab-content';
import {
	canSplit,
	closeGroup,
	detachTab,
	leafOrder,
	moveTabToGroup,
	neighborGroup,
	splitGroup,
	splitTree,
	type Size
} from './group-tree';

export { focusGroup, moveTabToGroup } from './group-tree';

export type TabId = string;
export type GroupId = string;
export interface Tab {
	id: TabId;
	content: TabContent;
}
export interface Group {
	id: GroupId;
	tabs: TabId[];
	active: TabId;
}
export type GroupTree =
	| { type: 'group'; group: GroupId }
	| { type: 'split'; direction: 'row' | 'column'; children: GroupTree[]; sizes: number[] };
export interface Workspace {
	version: 1;
	tree: GroupTree;
	groups: Record<GroupId, Group>;
	tabs: Record<TabId, Tab>;
	focused: GroupId;
	/** 次に振る id の番号(タブ・グループで 1 つの通し番号)。閉じた id は再利用しない。 */
	nextId: number;
	/**
	 * 要件92 第4段 (af): 最大化中のグループ(他のグループは隠す)。任意の欄で、無い = 最大化していない。復元はこの欄を読まない
	 * (起動直後に他のグループが隠れていると戸惑うため)。
	 */
	maximized?: GroupId;
}

export const WORKSPACE_VERSION = 1;
/** 'side' = Option + クリック・Open to the Side(契約8 の 3)。 */
export type OpenHow = 'replace' | 'new-tab' | 'side';
export type OpenAction = 'activated' | 'replaced' | 'opened';
export interface OpenResult {
	workspace: Workspace;
	tabId: TabId;
	action: OpenAction;
}
export type CloseScope = 'this' | 'others' | 'to-the-right' | 'all';

const EMPTY: TabContent = { kind: 'empty' };

/** グループ 1 つ・空のタブ 1 つ・そのグループがフォーカス。 */
export function emptyWorkspace(): Workspace {
	return {
		version: WORKSPACE_VERSION,
		tree: { type: 'group', group: 'g1' },
		groups: { g1: { id: 'g1', tabs: ['t2'], active: 't2' } },
		tabs: { t2: { id: 't2', content: { kind: 'empty' } } },
		focused: 'g1',
		nextId: 3
	};
}

export function focusedGroup(ws: Workspace): Group {
	return ws.groups[ws.focused];
}

/** フォーカス中のグループの表のタブ(=今のタブ)。 */
export function activeTab(ws: Workspace): Tab {
	return ws.tabs[focusedGroup(ws).active];
}

/** 省略=フォーカス中のグループ。並びの順。知らないグループ → []。 */
export function tabsOf(ws: Workspace, groupId: GroupId = ws.focused): Tab[] {
	const group = ws.groups[groupId];
	if (!group) return [];
	return group.tabs.map((id) => ws.tabs[id]).filter((t): t is Tab => t !== undefined);
}

export function findDocumentTab(ws: Workspace, groupId: GroupId, uri: string): Tab | undefined {
	return tabsOf(ws, groupId).find((t) => t.content.kind === 'document' && t.content.uri === uri);
}

/** タブを持つグループ(無ければ undefined)。 */
function groupOfTab(ws: Workspace, tabId: TabId): Group | undefined {
	return Object.values(ws.groups).find((g) => g.tabs.includes(tabId));
}

/** タブを持つグループの id(無ければ undefined)。 */
export function groupOfTabId(ws: Workspace, tabId: TabId): GroupId | undefined {
	return groupOfTab(ws, tabId)?.id;
}

/** その URI のタブ(フォーカス中のグループを先に、次に左上から数える順)。無ければ undefined。 */
export function findDocumentTabInWorkspace(ws: Workspace, uri: string): { groupId: GroupId; tab: Tab } | undefined {
	for (const groupId of [ws.focused, ...leafOrder(ws.tree).filter((id) => id !== ws.focused)]) {
		const tab = findDocumentTab(ws, groupId, uri);
		if (tab) return { groupId, tab };
	}
	return undefined;
}

/** グループを差し替えた新しい Workspace。 */
function withGroup(ws: Workspace, group: Group): Workspace {
	return { ...ws, groups: { ...ws.groups, [group.id]: group } };
}

/** フォーカス中のグループの今のタブの右隣に新しいタブを入れて表にする。 */
function insertAfterActive(ws: Workspace, content: TabContent): { workspace: Workspace; tabId: TabId } {
	const group = focusedGroup(ws);
	const tabId = `t${ws.nextId}`;
	const at = group.tabs.indexOf(group.active);
	const tabs = [...group.tabs.slice(0, at + 1), tabId, ...group.tabs.slice(at + 1)];
	const workspace: Workspace = {
		...withGroup(ws, { ...group, tabs, active: tabId }),
		tabs: { ...ws.tabs, [tabId]: { id: tabId, content } },
		nextId: ws.nextId + 1
	};
	return { workspace, tabId };
}

/**
 * 契約8 の 1・2・3・6・契約12 の 1・(ad):
 * - その URI のタブがフォーカス中のグループにあれば表にする → 'activated'(how に関係なく。1 つのグループの中では 1 つだけ)
 * - (ad) 第3段b: 別のグループにあっても見ない。フォーカス中のグループに開く(同じ文書を共有するタブ。他のグループ・フォーカスは不変)
 * - how='replace': 今のタブが置き換えてよい(空・未保存でない文書)なら中身を差し替える → 'replaced'(id はそのまま)。
 *   置き換えてはいけないなら今のタブの右隣に新しいタブ → 'opened'
 * - how='new-tab': 今のタブの右隣に新しいタブ → 'opened'。ただし今のタブが空なら置き換える → 'replaced'
 * - how='side': 右隣のグループに 'new-tab' の規則で開いてフォーカス(右隣に同じ URI があればそれを表に → 'activated')。
 *   右隣が無ければ右へ割って開く → 'opened'(フォーカス中に同じ URI があっても)。
 *   割れない(canSplit(…, area) が偽)ときはフォーカス中のグループに 'new-tab' で開く
 */
export function openDocument(ws: Workspace, uri: string, how: OpenHow, ctx: ContentContext, area: Size | null = null): OpenResult {
	const content: DocumentContent = { kind: 'document', uri };
	if (how === 'side') {
		const right = neighborGroup(ws, ws.focused, 'right');
		if (right !== null) return openInFocused({ ...ws, focused: right }, content, 'new-tab', ctx);
		if (canSplit(ws, ws.focused, 'right', area)) {
			const split = splitGroup(ws, ws.focused, 'right', content);
			return { workspace: split.workspace, tabId: split.tabId, action: 'opened' };
		}
		return openInFocused(ws, content, 'new-tab', ctx);
	}
	return openInFocused(ws, content, how, ctx);
}

/** フォーカス中のグループに開く(そこに同じ URI のタブがあれば表にする。無ければ 'replace' / 'new-tab' の規則)。 */
function openInFocused(
	ws: Workspace,
	content: DocumentContent,
	how: 'replace' | 'new-tab',
	ctx: ContentContext
): OpenResult {
	const existing = findDocumentTab(ws, ws.focused, content.uri);
	if (existing) return { workspace: activateTab(ws, existing.id), tabId: existing.id, action: 'activated' };
	const current = activeTab(ws);
	const replace = how === 'replace' ? isReplaceable(current.content, ctx) : current.content.kind === 'empty';
	if (replace) {
		return {
			workspace: { ...ws, tabs: { ...ws.tabs, [current.id]: { id: current.id, content } } },
			tabId: current.id,
			action: 'replaced'
		};
	}
	const { workspace, tabId } = insertAfterActive(ws, content);
	return { workspace, tabId, action: 'opened' };
}

/** 契約17 の 2(File ▸ New Tab): 今のタブの右隣に空のタブを作り表にする(今のタブが空でも作る)。 */
export function newEmptyTab(ws: Workspace): { workspace: Workspace; tabId: TabId } {
	return insertAfterActive(ws, EMPTY);
}

/**
 * 要件76 読み替え 3(File ▸ New Terminal Tab): フォーカス中のグループの今のタブの右隣に terminal のタブを作って表にする。
 * 今のタブが空なら置き換える(openDocument の 'new-tab' と同じ=空のタブを取り残さない)。
 */
export function newTerminalTab(ws: Workspace, folder?: string): { workspace: Workspace; tabId: TabId } {
	const current = activeTab(ws);
	// 要件76 ステージ2(AC-76-33): Open in Terminal のフォルダ。New Terminal Tab では鍵を置かない
	const content: TabContent = folder === undefined ? { kind: 'terminal' } : { kind: 'terminal', folder };
	if (current.content.kind === 'empty') {
		return { workspace: { ...ws, tabs: { ...ws.tabs, [current.id]: { id: current.id, content } } }, tabId: current.id };
	}
	return insertAfterActive(ws, content);
}

/** 要件93 契約2 の 6: Web のタブを今のタブの右隣に作って表にする(今のタブが空なら置き換える=newTerminalTab と同じ)。 */
export function newWebTab(ws: Workspace, url: string): { workspace: Workspace; tabId: TabId } {
	const current = activeTab(ws);
	const content: TabContent = { kind: 'web', url };
	if (current.content.kind === 'empty') {
		return { workspace: { ...ws, tabs: { ...ws.tabs, [current.id]: { id: current.id, content } } }, tabId: current.id };
	}
	return insertAfterActive(ws, content);
}

/** 要件93 契約9 の 1・4: Web のタブの URL とタイトルを差し替える(別の種類・知らない id は同じ Workspace)。 */
export function updateWebTab(ws: Workspace, tabId: TabId, url: string, title: string | undefined): Workspace {
	const tab = ws.tabs[tabId];
	if (!tab || tab.content.kind !== 'web') return ws;
	if (tab.content.url === url && tab.content.title === title) return ws;
	return { ...ws, tabs: { ...ws.tabs, [tabId]: { id: tabId, content: { kind: 'web', url, title } } } };
}

/** 窓の terminal のタブ(グループの並びの順)。tabIds を渡せばその中の terminal だけ(知らない id は無視)。 */
export function terminalTabs(ws: Workspace, tabIds?: readonly TabId[]): TabId[] {
	const wanted = tabIds === undefined ? null : new Set(tabIds);
	const out: TabId[] = [];
	for (const group of Object.values(ws.groups)) {
		for (const id of group.tabs) {
			if (ws.tabs[id]?.content.kind !== 'terminal') continue;
			if (wanted !== null && !wanted.has(id)) continue;
			out.push(id);
		}
	}
	return out;
}

/** 表を移す(そのタブのグループの表にし、そのグループをフォーカスする)。知らない id → そのまま。 */
export function activateTab(ws: Workspace, tabId: TabId): Workspace {
	const group = groupOfTab(ws, tabId);
	if (!group || !ws.tabs[tabId]) return ws;
	if (group.active === tabId && ws.focused === group.id) return ws;
	return { ...withGroup(ws, { ...group, active: tabId }), focused: group.id };
}

/** 同じグループの隣へ(端で巡る)。 */
function stepTab(ws: Workspace, delta: -1 | 1): Workspace {
	const group = focusedGroup(ws);
	if (group.tabs.length < 2) return ws;
	const at = group.tabs.indexOf(group.active);
	const next = group.tabs[(at + delta + group.tabs.length) % group.tabs.length];
	return activateTab(ws, next);
}

/** 契約7 の 4: 同じグループの次(端で巡る)。 */
export function nextTab(ws: Workspace): Workspace {
	return stepTab(ws, 1);
}

export function previousTab(ws: Workspace): Workspace {
	return stepTab(ws, -1);
}

/** 契約7 の 5 Move Left / Right。端・知らない id はそのまま。 */
export function moveTab(ws: Workspace, tabId: TabId, delta: -1 | 1): Workspace {
	const group = groupOfTab(ws, tabId);
	if (!group) return ws;
	const at = group.tabs.indexOf(tabId);
	const to = at + delta;
	if (to < 0 || to >= group.tabs.length) return ws;
	const tabs = [...group.tabs];
	[tabs[at], tabs[to]] = [tabs[to], tabs[at]];
	return withGroup(ws, { ...group, tabs });
}

/**
 * 契約10 の 1・3: 閉じる対象。'this'=そのタブ・'others'=そのタブ以外・'to-the-right'=そのタブより右・
 * 'all'=そのグループ全部。知らない id → []。
 */
export function tabsToClose(ws: Workspace, scope: CloseScope, tabId: TabId): TabId[] {
	const group = groupOfTab(ws, tabId);
	if (!group) return [];
	const at = group.tabs.indexOf(tabId);
	switch (scope) {
		case 'this':
			return [tabId];
		case 'others':
			return group.tabs.filter((id) => id !== tabId);
		case 'to-the-right':
			return group.tabs.slice(at + 1);
		case 'all':
			return [...group.tabs];
	}
}

/**
 * 契約10 の 1・4: 閉じる。表のタブを閉じたら右隣(無ければ左隣)が表に。グループの最後のタブを閉じたら、グループが 2 つ以上
 * あればそのグループも閉じる(closeGroup)。全部のグループが空になるなら、フォーカス中のグループだけ残して新しい空のタブを 1 つ。
 */
export function closeTabs(ws: Workspace, tabIds: TabId[]): Workspace {
	const closing = new Set(tabIds.filter((id) => ws.tabs[id] !== undefined));
	if (closing.size === 0) return ws;
	const tabs = { ...ws.tabs };
	for (const id of closing) delete tabs[id];
	const groups: Record<GroupId, Group> = {};
	const emptied: GroupId[] = [];
	for (const group of Object.values(ws.groups)) {
		const remaining = group.tabs.filter((id) => !closing.has(id));
		if (remaining.length === 0) {
			emptied.push(group.id);
			groups[group.id] = { ...group, tabs: [] };
			continue;
		}
		let active = group.active;
		if (closing.has(active)) {
			const at = group.tabs.indexOf(active);
			const right = group.tabs.slice(at + 1).find((id) => !closing.has(id));
			const left = group.tabs
				.slice(0, at)
				.filter((id) => !closing.has(id))
				.at(-1);
			active = (right ?? left) as TabId;
		}
		groups[group.id] = group.tabs.length === remaining.length && active === group.active ? group : { ...group, tabs: remaining, active };
	}
	if (emptied.length === Object.keys(ws.groups).length) {
		// 全部空: フォーカス中のグループだけ残して空のタブ 1 つ(木は葉 1 つ)。
		const tabId = `t${ws.nextId}`;
		const focused = ws.groups[ws.focused];
		return {
			...ws,
			tree: { type: 'group', group: focused.id },
			groups: { [focused.id]: { ...focused, tabs: [tabId], active: tabId } },
			tabs: { ...tabs, [tabId]: { id: tabId, content: EMPTY } },
			nextId: ws.nextId + 1
		};
	}
	let next: Workspace = { ...ws, groups, tabs };
	for (const id of emptied) next = closeGroup(next, id);
	return next;
}

/** = closeTabs(ws, [tabId]) */
export function closeTab(ws: Workspace, tabId: TabId): Workspace {
	return closeTabs(ws, [tabId]);
}

/**
 * 契約10 の 5・12 の 4・20 の 2: 閉じる前に確認する文書の URI(重複なし・閉じるタブの並びの順)。
 * 未保存で、かつ閉じた後にその文書を表示するタブが残らないものだけ(その文書の最後のタブを閉じるときだけ)。
 */
export function documentsNeedingConfirmation(ws: Workspace, closing: TabId[], isDirty: (uri: string) => boolean): string[] {
	const closingSet = new Set(closing);
	const remaining = new Set<string>();
	for (const tab of Object.values(ws.tabs)) {
		if (!closingSet.has(tab.id) && tab.content.kind === 'document') remaining.add(tab.content.uri);
	}
	const out: string[] = [];
	for (const id of closing) {
		const content = ws.tabs[id]?.content;
		if (!content || content.kind !== 'document') continue;
		const uri = content.uri;
		if (remaining.has(uri) || out.includes(uri)) continue;
		if (isDirty(uri)) out.push(uri);
	}
	return out;
}

/** AC-92-19: この窓のタブが開いている URI の集合(重複なし・文字列の昇順)。Rust の retain_documents に渡す。 */
export function documentUris(ws: Workspace): string[] {
	const uris = new Set<string>();
	for (const tab of Object.values(ws.tabs)) {
		if (tab.content.kind === 'document') uris.add(tab.content.uri);
	}
	return [...uris].sort();
}

/**
 * 契約17 の 3(Move Tab to New Window): new_window の引数と、元のタブを閉じた後の Workspace。
 * root が無い('' / null)・知らない id・terminal / tmux / claude-attach のタブ(要件76 読み替え 4・要件95 契約7 の 2・
 * 要件102 契約8 の 3=移せない)→ null。
 * 空のタブなら path は null(root だけの新しい窓)。
 * web のタブ(要件93 契約9 の 3)は path が null で `url` に今の URL を載せる(新しい窓はその URL の Web のタブを開く)。
 * URL の無い Web のタブ(Open URL… の空のタブ)は運ぶものが無いので null。文書・空の計画は `url` のキーを持たない。
 */
export function planMoveTabToNewWindow(
	ws: Workspace,
	tabId: TabId,
	rootUri: string | null
): { path: string | null; root: string; url?: string; branches?: boolean; workspace: Workspace } | null {
	if (rootUri === null || rootUri === '') return null;
	const tab = ws.tabs[tabId];
	if (!tab || !CONTENT_KINDS[tab.content.kind].movesToNewWindow) return null;
	// 要件96 契約1 の 2: 新しい窓はブランチのツリーのタブを開いて始まる(こちらのタブは閉じる)。
	if (tab.content.kind === 'branches') return { path: null, root: rootUri, branches: true, workspace: closeTab(ws, tabId) };
	if (tab.content.kind === 'web') {
		if (tab.content.url === '') return null;
		return { path: null, root: rootUri, url: tab.content.url, workspace: closeTab(ws, tabId) };
	}
	return {
		path: tab.content.kind === 'document' ? tab.content.uri : null,
		root: rootUri,
		workspace: closeTab(ws, tabId)
	};
}

/** 契約7 の 5(ドラッグ): 同じグループの toIndex へ動かす(端で止める)。表は変えない。同じ位置・知らない id → 同じ参照。 */
export function reorderTab(ws: Workspace, tabId: TabId, toIndex: number): Workspace {
	const group = groupOfTab(ws, tabId);
	if (!group) return ws;
	const at = group.tabs.indexOf(tabId);
	const to = Math.min(Math.max(Math.trunc(toIndex), 0), group.tabs.length - 1);
	if (to === at) return ws;
	const tabs = group.tabs.filter((id) => id !== tabId);
	tabs.splice(to, 0, tabId);
	return withGroup(ws, { ...group, tabs });
}

export type MoveTabDirection = 'right' | 'below';

/**
 * 契約11 の 5 Move to Right / Below Group・(z): その向きに隣があれば moveTabToGroup、無ければその向きに割って新しいグループに
 * そのタブ(id のまま)だけを入れる。隣が無く、そのタブがグループの唯一のタブ(動かしても形が変わらない)・割れない → null。
 */
export function planMoveTab(
	ws: Workspace,
	tabId: TabId,
	direction: MoveTabDirection,
	area: Size | null
): { workspace: Workspace; groupId: GroupId } | null {
	const source = groupOfTab(ws, tabId);
	if (!source || !ws.tabs[tabId]) return null;
	const neighbor = neighborGroup(ws, source.id, direction);
	if (neighbor !== null) return { workspace: moveTabToGroup(ws, tabId, neighbor), groupId: neighbor };
	if (source.tabs.length < 2) return null;
	const splitDirection = direction === 'right' ? 'right' : 'down';
	if (!canSplit(ws, source.id, splitDirection, area)) return null;
	const groupId = `g${ws.nextId}`;
	const workspace: Workspace = {
		...ws,
		tree: splitTree(ws.tree, source.id, splitDirection, groupId),
		groups: { ...ws.groups, [source.id]: detachTab(source, tabId), [groupId]: { id: groupId, tabs: [tabId], active: tabId } },
		focused: groupId,
		nextId: ws.nextId + 1
	};
	return { workspace, groupId };
}
