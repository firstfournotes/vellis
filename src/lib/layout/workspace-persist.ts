/**
 * reload の復元(要件92 契約19・AC-92-16 の純関数の部分)。
 *
 * reload(Web ビューの読み直し)では、グループの木・各グループのタブと表のタブ・フォーカス中のグループ・各タブのスクロール位置を
 * 戻す。置き場は sessionStorage の `vellis.workspace`(要件10 と同じ寿命=窓を閉じる・再起動で消える)。要件10 の
 * `vellis.reload-state`(`{ rootUri, docUri, expandedDirs }`)はそのまま残す(`docUri`=今のタブの文書)。
 * 保存値が壊れている・知らない形のときは黙って既定で始める(契約19 の 3)。部分的に壊れた値は正して受け入れる。
 */
import { normalizeTree } from './group-tree';
import { isTabContent, tmuxContent, type TabContent } from './tab-content';
import { viewOf, type TabViews } from './tab-view';
import { WORKSPACE_VERSION, type Group, type GroupId, type GroupTree, type Tab, type TabId, type Workspace } from './tabs';

/** sessionStorage(reload をまたぎ、窓を閉じる・再起動で消える)。 */
export const WORKSPACE_STORAGE_KEY = 'vellis.workspace';

export interface WorkspaceSnapshot {
	version: 1;
	workspace: Workspace;
	scroll: Record<TabId, number>;
}

/** JSON。scroll は Workspace のタブごとのスクロール位置(views に無いタブは既定の 0。閉じたタブの分は残さない)。 */
export function serializeWorkspaceSnapshot(ws: Workspace, views: TabViews): string {
	const scroll: Record<TabId, number> = {};
	for (const id of Object.keys(ws.tabs)) scroll[id] = viewOf(views, id).scrollTop;
	const snapshot: WorkspaceSnapshot = { version: 1, workspace: ws, scroll };
	return JSON.stringify(snapshot);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 木の形を確かめて、正した木を返す(知らない形なら null)。葉のグループ id を `leaves` に集める。 */
function parseTree(value: unknown, leaves: GroupId[]): GroupTree | null {
	if (!isRecord(value)) return null;
	if (value.type === 'group') {
		if (typeof value.group !== 'string') return null;
		leaves.push(value.group);
		return { type: 'group', group: value.group };
	}
	if (value.type === 'split') {
		if (value.direction !== 'row' && value.direction !== 'column') return null;
		if (!Array.isArray(value.children) || !Array.isArray(value.sizes) || value.children.length === 0) return null;
		const children: GroupTree[] = [];
		for (const child of value.children) {
			const parsed = parseTree(child, leaves);
			if (!parsed) return null;
			children.push(parsed);
		}
		// 契約19 の 3: 壊れた比率(和 ≠ 1・0・負・非数・長さ違い)は捨てずに正す(normalizeTree が等分・割合で 1 に)。
		const sizes = (value.sizes as unknown[]).map((s) => (typeof s === 'number' ? s : Number.NaN));
		return { type: 'split', direction: value.direction, children, sizes };
	}
	return null;
}

function parseWorkspace(value: unknown): Workspace | null {
	if (!isRecord(value)) return null;
	const { tree: rawTree, groups: rawGroups, tabs: rawTabs, focused, nextId } = value;
	if (!isRecord(rawGroups) || !isRecord(rawTabs) || typeof focused !== 'string') return null;
	if (typeof nextId !== 'number' || !Number.isInteger(nextId) || nextId < 1) return null;
	const leaves: GroupId[] = [];
	const parsedTree = parseTree(rawTree, leaves);
	if (!parsedTree) return null;
	// 同じ向きの入れ子は平らに・子 1 つの split は外す・sizes を正す(group-tree の不変条件)。
	const tree = normalizeTree(parsedTree);

	// タブ: 中身が受け入れられないもの(知らない kind・uri の無い document)は捨てる。
	// terminal は空のタブに戻す(要件76 契約7: セッションは reload で閉じる。捨てるとグループが空になり得る)。
	// tmux は種類とセッション名を保つ(要件95 契約8 の 1)。セッション名が不正なものは空のタブ(契約8 の 4)。
	// 要件98 契約14: マシン(host)も保つ。host が不正なものも空のタブ(この Mac のタブに読み替えない)。
	// claude-attach は種類と id と名前を保つ(要件102 契約8 の 5)。形の悪いものは空のタブ。
	const tabs: Record<TabId, Tab> = {};
	for (const [id, raw] of Object.entries(rawTabs)) {
		if (!isRecord(raw)) continue;
		if (isRecord(raw.content) && (raw.content.kind === 'tmux' || raw.content.kind === 'claude-attach') && !isTabContent(raw.content)) {
			tabs[id] = { id, content: { kind: 'empty' } };
			continue;
		}
		if (!isTabContent(raw.content)) continue;
		const content: TabContent =
			raw.content.kind === 'document'
				? { kind: 'document', uri: raw.content.uri }
				: raw.content.kind === 'web'
					? { kind: 'web', url: raw.content.url }
					: raw.content.kind === 'tmux'
						? tmuxContent(raw.content.session, raw.content.host)
						: raw.content.kind === 'branches' || raw.content.kind === 'shortcuts'
							? { kind: raw.content.kind }
							: raw.content.kind === 'claude-attach'
								? { kind: 'claude-attach', sessionId: raw.content.sessionId, name: raw.content.name }
								: { kind: 'empty' };
		tabs[id] = { id, content };
	}

	// グループ: 存在しないタブの id は並びから外し、active が並びに無ければ先頭。並びが空なら null。
	const groups: Record<GroupId, Group> = {};
	const used = new Set<TabId>();
	for (const [id, raw] of Object.entries(rawGroups)) {
		if (!isRecord(raw) || !Array.isArray(raw.tabs)) return null;
		const list = (raw.tabs as unknown[]).filter((t): t is TabId => typeof t === 'string' && tabs[t] !== undefined && !used.has(t));
		const unique = [...new Set(list)];
		if (unique.length === 0) return null;
		for (const t of unique) used.add(t);
		const active = typeof raw.active === 'string' && unique.includes(raw.active) ? raw.active : unique[0];
		groups[id] = { id, tabs: unique, active };
	}

	// 木と groups は同じグループの集合でなければならない。
	const leafSet = new Set(leaves);
	if (leafSet.size !== leaves.length) return null;
	if (leaves.some((g) => groups[g] === undefined)) return null;
	if (Object.keys(groups).some((g) => !leafSet.has(g))) return null;

	// どのグループにも載っていないタブは捨てる。
	for (const id of Object.keys(tabs)) if (!used.has(id)) delete tabs[id];

	return {
		version: WORKSPACE_VERSION,
		tree,
		groups,
		tabs,
		focused: groups[focused] ? focused : leaves[0],
		nextId
	};
}

/** 読めなければ null(=既定で始める)。読めたら形を正す。 */
export function parseWorkspaceSnapshot(raw: string | null): WorkspaceSnapshot | null {
	if (raw === null) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (!isRecord(parsed) || parsed.version !== 1) return null;
	if (!('workspace' in parsed) || !isRecord(parsed.scroll)) return null;
	const workspace = parseWorkspace(parsed.workspace);
	if (!workspace) return null;
	const scroll: Record<TabId, number> = {};
	for (const [id, value] of Object.entries(parsed.scroll)) {
		if (workspace.tabs[id] === undefined) continue;
		if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
		scroll[id] = value;
	}
	return { version: 1, workspace, scroll };
}

/** sessionStorage へ。失敗は黙る。 */
export function saveWorkspaceSnapshot(ws: Workspace, views: TabViews): void {
	try {
		sessionStorage.setItem(WORKSPACE_STORAGE_KEY, serializeWorkspaceSnapshot(ws, views));
	} catch {
		// 書けなくても reload で既定に戻るだけ。
	}
}

/** sessionStorage から parse。 */
export function loadWorkspaceSnapshot(): WorkspaceSnapshot | null {
	try {
		return parseWorkspaceSnapshot(sessionStorage.getItem(WORKSPACE_STORAGE_KEY));
	} catch {
		return null;
	}
}

export function clearWorkspaceSnapshot(): void {
	try {
		sessionStorage.removeItem(WORKSPACE_STORAGE_KEY);
	} catch {
		// 消せなくても次の保存で上書きされる。
	}
}
