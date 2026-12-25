/**
 * ドラッグで落とした結果を作る純関数(要件92 第4段・契約11 の 3・5・契約4 の 3・起案時判断 (ah)(ai)(ak))。
 *
 * 落とす先(`drop-target.ts` の GroupDropTarget)と、掴んだもの(タブ・ツリーのファイル)から新しい Workspace を返す。
 * どの関数も入力を変えない。id(タブ・グループの通し番号)は再利用しない。
 *
 * dropTab:
 * - `tabs` / `center`: 別のグループなら差し込み(center は末尾)・表に・宛先へフォーカス。元が空になれば閉じる。
 *   同じグループのリストは並べ替え(reorderTab。index は落とす前のリストでの位置)、同じグループの center は何もしない
 * - `edge`: その側に新しいグループ(`g${nextId}`)を作って移す(左 / 上は前・右 / 下は後ろ)。割れない・唯一のタブを自分の端へ → 何もしない
 * - 宛先に同じ URI の文書があれば、動かすタブは消えて既存が表に(第3段b「同じグループに同じ文書は 1 つ」)
 * - `copy`((ai) Option): 元に残し、宛先に新しい id のタブ。ターミナル・同じグループへの copy は何もしない
 */
import {
	activateTab,
	activeTab,
	findDocumentTab,
	groupOfTabId,
	openDocument,
	reorderTab,
	type Group,
	type Tab,
	type TabId,
	type Workspace
} from './tabs';
import { canSplit, closeGroup, detachTab, splitDirectionOfEdge, splitTreeAt, type Size } from './group-tree';
import { documentUriOf, isLocalTerminalContent, type ContentContext, type DocumentContent } from './tab-content';
import type { EdgeSide, GroupDropTarget } from './drop-target';
import { sshRootTarget } from '$lib/terminal-remote-drop';

export type { GroupDropTarget } from './drop-target';

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(Math.trunc(value), min), max);

/** (ai) 複製できるか: ターミナルはできない(シェルは 1 つ)。知らない id → false。 */
export function canCopyTab(ws: Workspace, tabId: TabId): boolean {
	const tab = ws.tabs[tabId];
	if (!tab || groupOfTabId(ws, tabId) === undefined) return false;
	return tab.content.kind !== 'terminal';
}

/** そのグループの、その URI の文書のタブの id(無い・文書でない → undefined)。 */
function sameDocumentIn(ws: Workspace, group: Group, tab: Tab): TabId | undefined {
	const uri = documentUriOf(tab.content);
	return uri === null ? undefined : findDocumentTab(ws, group.id, uri)?.id;
}

function insertAt(tabs: readonly TabId[], index: number, tabId: TabId): TabId[] {
	const at = clamp(index, 0, tabs.length);
	return [...tabs.slice(0, at), tabId, ...tabs.slice(at)];
}

export function dropTab(
	ws: Workspace,
	tabId: TabId,
	target: GroupDropTarget,
	options: { copy?: boolean; area?: Size | null } = {}
): Workspace {
	const tab = ws.tabs[tabId];
	const sourceId = groupOfTabId(ws, tabId);
	const dest = ws.groups[target.groupId];
	if (!tab || sourceId === undefined || !dest) return ws;
	const source = ws.groups[sourceId];
	const copy = options.copy === true;
	if (copy && !canCopyTab(ws, tabId)) return ws;
	if (target.kind === 'edge') return dropTabOnEdge(ws, tab, source, dest, target.side, copy, options.area ?? null);

	const index = target.kind === 'tabs' ? target.index : dest.tabs.length;
	if (dest.id === source.id) {
		// 同じグループ: リストの上は並べ替え(自分の前後は何もしない)・面(center)と copy は何もしない。
		if (copy || target.kind === 'center') return ws;
		const at = source.tabs.indexOf(tabId);
		const position = clamp(index, 0, source.tabs.length);
		return reorderTab(ws, tabId, position > at ? position - 1 : position);
	}

	const duplicate = sameDocumentIn(ws, dest, tab);
	if (copy) {
		if (duplicate !== undefined) {
			return { ...ws, groups: { ...ws.groups, [dest.id]: { ...dest, active: duplicate } }, focused: dest.id };
		}
		const copyId = `t${ws.nextId}`;
		return {
			...ws,
			groups: { ...ws.groups, [dest.id]: { ...dest, tabs: insertAt(dest.tabs, index, copyId), active: copyId } },
			tabs: { ...ws.tabs, [copyId]: { id: copyId, content: tab.content } },
			focused: dest.id,
			nextId: ws.nextId + 1
		};
	}

	const sourceAfter = detachTab(source, tabId);
	let tabs = ws.tabs;
	let destAfter: Group;
	if (duplicate !== undefined) {
		tabs = { ...ws.tabs };
		delete tabs[tabId];
		destAfter = { ...dest, active: duplicate };
	} else {
		destAfter = { ...dest, tabs: insertAt(dest.tabs, index, tabId), active: tabId };
	}
	const next: Workspace = {
		...ws,
		groups: { ...ws.groups, [source.id]: sourceAfter, [dest.id]: destAfter },
		tabs,
		focused: dest.id
	};
	return sourceAfter.tabs.length === 0 ? closeGroup(next, source.id) : next;
}

/** edge: その側に割って新しいグループへ移す(copy なら複製)。 */
function dropTabOnEdge(
	ws: Workspace,
	tab: Tab,
	source: Group,
	dest: Group,
	side: EdgeSide,
	copy: boolean,
	area: Size | null
): Workspace {
	// 唯一のタブを自分の端へ動かしても形は変わらない(新しいグループができて元が閉じるだけ)。
	if (!copy && dest.id === source.id && source.tabs.length === 1) return ws;
	if (!canSplit(ws, dest.id, splitDirectionOfEdge(side), area)) return ws;
	const groupId = `g${ws.nextId}`;
	const tree = splitTreeAt(ws.tree, dest.id, side, groupId);
	if (copy) {
		const copyId = `t${ws.nextId + 1}`;
		return {
			...ws,
			tree,
			groups: { ...ws.groups, [groupId]: { id: groupId, tabs: [copyId], active: copyId } },
			tabs: { ...ws.tabs, [copyId]: { id: copyId, content: tab.content } },
			focused: groupId,
			nextId: ws.nextId + 2
		};
	}
	const sourceAfter = detachTab(source, tab.id);
	const next: Workspace = {
		...ws,
		tree,
		groups: { ...ws.groups, [source.id]: sourceAfter, [groupId]: { id: groupId, tabs: [tab.id], active: tab.id } },
		focused: groupId,
		nextId: ws.nextId + 1
	};
	return sourceAfter.tabs.length === 0 ? closeGroup(next, source.id) : next;
}

/**
 * (ah) ツリーのファイルを落とす。edge = その側に割って新しいグループにその文書 1 つ(割れなければ center)・
 * center = そのグループに openDocument('new-tab') の規則・tabs = その位置に差し込む。どれも宛先へフォーカスし、
 * 宛先のグループに同じ URI があればそれを表にする。知らないグループ → 同じ参照と今のタブ。
 */
export function dropDocument(
	ws: Workspace,
	uri: string,
	target: GroupDropTarget,
	ctx: ContentContext,
	area: Size | null = null
): { workspace: Workspace; tabId: TabId } {
	const dest = ws.groups[target.groupId];
	if (!dest) return { workspace: ws, tabId: activeTab(ws).id };
	const content: DocumentContent = { kind: 'document', uri };
	if (target.kind === 'edge' && canSplit(ws, dest.id, splitDirectionOfEdge(target.side), area)) {
		const groupId = `g${ws.nextId}`;
		const tabId = `t${ws.nextId + 1}`;
		const workspace: Workspace = {
			...ws,
			tree: splitTreeAt(ws.tree, dest.id, target.side, groupId),
			groups: { ...ws.groups, [groupId]: { id: groupId, tabs: [tabId], active: tabId } },
			tabs: { ...ws.tabs, [tabId]: { id: tabId, content } },
			focused: groupId,
			nextId: ws.nextId + 2
		};
		return { workspace, tabId };
	}
	const existing = findDocumentTab(ws, dest.id, uri);
	if (target.kind === 'tabs') {
		if (existing) return { workspace: activateTab(ws, existing.id), tabId: existing.id };
		const tabId = `t${ws.nextId}`;
		const workspace: Workspace = {
			...ws,
			groups: { ...ws.groups, [dest.id]: { ...dest, tabs: insertAt(dest.tabs, target.index, tabId), active: tabId } },
			tabs: { ...ws.tabs, [tabId]: { id: tabId, content } },
			focused: dest.id,
			nextId: ws.nextId + 1
		};
		return { workspace, tabId };
	}
	const focused = ws.focused === dest.id ? ws : { ...ws, focused: dest.id };
	const result = openDocument(focused, uri, 'new-tab', ctx, area);
	return { workspace: result.workspace, tabId: result.tabId };
}

/**
 * (ak) ターミナルの面の上か: center で、そのグループの表のタブがターミナルか、この Mac のセッションのタブ(kind tmux で
 * host の無いもの=要件111 契約9。中身は同じ TerminalView)→ その id。host を持つ tmux のタブ(リモートのセッション)は
 * この Mac のパスを入れても意味が無いので null(+page.svelte の frontTabIsTerminal と同じ条件)。それ以外 → null。
 *
 * 要件111 契約19: `uri`(落としたツリーの行)が `ssh://<ホスト>/…` なら、パスはそのマシンのものなので、落とし先は同じマシンの
 * セッションのタブ(kind tmux で host が <ホスト>。書いたままの文字で比べる)だけ。`uri` が無い・ほかの scheme は上のまま。
 */
export function terminalTargetOf(ws: Workspace, target: GroupDropTarget, uri?: string): TabId | null {
	if (target.kind !== 'center') return null;
	const group = ws.groups[target.groupId];
	if (!group) return null;
	const content = ws.tabs[group.active]?.content;
	if (uri?.startsWith('ssh://')) {
		const host = sshUriHost(uri);
		return host !== null && content?.kind === 'tmux' && content.host === host ? group.active : null;
	}
	return isLocalTerminalContent(content) ? group.active : null;
}

/**
 * `ssh://<ホスト>/…` の <ホスト>(書いたまま。`ssh://` の後ろから最初の `/` の前まで=Rust の ssh_root_target と同じ切り方)。
 * `ssh://` でない・切り出せなければ null。+page の sshRootMachine(タブの host)もこれなので、落とし先の比べ方と必ずそろう。
 */
export function sshUriHost(uri: string): string | null {
	const host = sshRootTarget(uri);
	return host && uri.length > 'ssh://'.length + host.length ? host : null;
}

/**
 * (ak) ツリーの URI → シェルに入れるパス。`file://` も `ssh://` もパスの部分をパーセント復号したもの(ssh はリモートのパス)。
 * `://` の無いものはそのまま。
 */
export function treeDropPaths(uris: readonly string[]): string[] {
	return uris.map((uri) => {
		const scheme = uri.indexOf('://');
		if (scheme < 0) return uri;
		const rest = uri.slice(scheme + 3);
		const slash = rest.indexOf('/');
		const path = slash < 0 ? '/' : rest.slice(slash);
		try {
			return decodeURIComponent(path);
		} catch {
			return path;
		}
	});
}

