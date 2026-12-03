/**
 * 要件92 第2段の受け入れテスト(docs/requirements/req-92.md)— reload の復元(契約19・AC-92-16 の純関数の部分)
 * (unit プロジェクト・jsdom の sessionStorage)
 *
 * reload(Web ビューの読み直し)では、グループの木・比率・各グループのタブと表のタブ・フォーカス中のグループ・各タブの
 * スクロール位置を戻す(sessionStorage。要件10 と同じ寿命)。アプリの再起動では戻さない。保存値が壊れている・知らない形の
 * ときは黙って既定で始める(契約19 の 1〜3)。
 *
 * 要件10 の `vellis.reload-state`(`{ rootUri, docUri, expandedDirs }`)はそのまま残し(`docUri`=今のタブの文書)、タブの集合は
 * **別のキー** `vellis.workspace` に置く(要件92「既存要件への波及」要件10 の行)。`$lib/reload-state` は無改変。
 *
 * ## 確定契約(公開 API・implementer はこれに従う=test-writer 決定 2026-12-01)
 *
 * ```ts
 * // --- 新規 src/lib/layout/workspace-persist.ts ---
 * import type { TabId, Workspace } from './tabs';
 * import type { TabViews } from './tab-view';
 * export const WORKSPACE_STORAGE_KEY = 'vellis.workspace';   // sessionStorage(reload をまたぎ、窓を閉じる・再起動で消える)
 * export interface WorkspaceSnapshot { version: 1; workspace: Workspace; scroll: Record<TabId, number> }
 * export function serializeWorkspaceSnapshot(ws: Workspace, views: TabViews): string;   // JSON。scroll は scrollPositions(views)
 * /** 読めなければ null(=既定で始める)。読めたら形を正す(下の規則)。 *\/
 * export function parseWorkspaceSnapshot(raw: string | null): WorkspaceSnapshot | null;
 * export function saveWorkspaceSnapshot(ws: Workspace, views: TabViews): void;     // sessionStorage へ。失敗は黙る
 * export function loadWorkspaceSnapshot(): WorkspaceSnapshot | null;               // sessionStorage から parse
 * export function clearWorkspaceSnapshot(): void;
 * ```
 *
 * parse の規則(契約19 の 3「黙って既定」):
 * - null・JSON でない・オブジェクトでない・`version` が 1 でない・`workspace` / `scroll` が無い → null
 * - workspace: `tree` / `groups` / `tabs` / `focused` / `nextId` のどれかが欠ける・型が違う → null。`nextId` は 1 以上の整数
 * - tabs: 中身が `isTabContent` でない(知らない kind・uri の無い document)タブは捨て、グループの並びからも外す
 * - groups: 存在しないタブの id は並びから外す。`active` が並びに無ければ先頭。並びが空になったグループがあれば null
 *   (第2段はグループ 1 つ。空のグループは既定で始める)
 * - tree: 参照するグループが groups に無い・groups にあるグループが木に無い → null。`focused` が groups に無ければ木の最初のグループ
 * - scroll: 存在しないタブの鍵・数でない値(NaN・文字列・負)は捨てる(負は 0 にせず捨てる)
 * - 未知の追加の欄は無視する(前方互換)
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { rememberView } from './tab-view';
import { activeTab, emptyWorkspace, newEmptyTab, openDocument, tabsOf, type Workspace } from './tabs';
import {
	WORKSPACE_STORAGE_KEY,
	clearWorkspaceSnapshot,
	loadWorkspaceSnapshot,
	parseWorkspaceSnapshot,
	saveWorkspaceSnapshot,
	serializeWorkspaceSnapshot,
} from './workspace-persist';

const clean = { isDirty: () => false };
const A = 'file:///Users/a/notes/a.md';
const B = 'file:///Users/a/notes/b.md';

function sample(): Workspace {
	let ws = emptyWorkspace();
	ws = openDocument(ws, A, 'replace', clean).workspace;
	ws = openDocument(ws, B, 'new-tab', clean).workspace;
	ws = newEmptyTab(ws).workspace;
	return ws;
}

beforeEach(() => sessionStorage.clear());
afterEach(() => sessionStorage.clear());

describe('契約19 の 1: 保存値は sessionStorage の vellis.workspace で、往復で一致する', () => {
	test('キーは vellis.workspace(要件10 の vellis.reload-state とは別)', () => {
		expect(WORKSPACE_STORAGE_KEY).toBe('vellis.workspace');
		expect(WORKSPACE_STORAGE_KEY).not.toBe('vellis.reload-state');
	});

	test('serialize → parse で Workspace とスクロール位置が戻る', () => {
		const ws = sample();
		const [a, b] = tabsOf(ws).map((t) => t.id);
		let views = rememberView({}, a, { scrollTop: 120, findQuery: 'x', playing: true });
		views = rememberView(views, b, { scrollTop: 30 });
		const parsed = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(ws, views));
		expect(parsed).not.toBeNull();
		expect(parsed!.version).toBe(1);
		expect(parsed!.workspace).toEqual(ws);
		expect(parsed!.scroll).toEqual({ [a]: 120, [b]: 30, [activeTab(ws).id]: 0 });
	});

	test('save → load で同じ値。clear で消える', () => {
		const ws = sample();
		saveWorkspaceSnapshot(ws, {});
		expect(sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).not.toBeNull();
		expect(loadWorkspaceSnapshot()?.workspace).toEqual(ws);
		clearWorkspaceSnapshot();
		expect(sessionStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull();
		expect(loadWorkspaceSnapshot()).toBeNull();
	});

	test('localStorage には書かない(再起動で戻さない=契約19 の 2)', () => {
		saveWorkspaceSnapshot(sample(), {});
		expect(localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBeNull();
	});

	test('保存値には木・グループ・タブ・フォーカス・スクロール位置が入っている(読み手が別でも読める形)', () => {
		const ws = sample();
		const raw = JSON.parse(serializeWorkspaceSnapshot(ws, {})) as Record<string, unknown>;
		expect(raw.version).toBe(1);
		const inner = raw.workspace as Record<string, unknown>;
		for (const key of ['tree', 'groups', 'tabs', 'focused', 'nextId']) expect(inner, key).toHaveProperty(key);
		expect(raw).toHaveProperty('scroll');
	});
});

describe('契約19 の 3: 壊れた・知らない形は null(既定で始める)', () => {
	test.each([
		['null', null],
		['JSON でない', '{not json'],
		['配列', '[]'],
		['数', '42'],
		['version が無い', JSON.stringify({ workspace: sample(), scroll: {} })],
		['version が 2', JSON.stringify({ version: 2, workspace: sample(), scroll: {} })],
		['workspace が無い', JSON.stringify({ version: 1, scroll: {} })],
		['scroll が無い', JSON.stringify({ version: 1, workspace: sample() })],
		['workspace が文字列', JSON.stringify({ version: 1, workspace: 'x', scroll: {} })],
	])('%s → null', (_name, raw) => {
		expect(parseWorkspaceSnapshot(raw)).toBeNull();
	});

	test.each(['tree', 'groups', 'tabs', 'focused', 'nextId'] as const)('workspace.%s が欠ける → null', (key) => {
		const ws = sample() as unknown as Record<string, unknown>;
		delete ws[key];
		expect(parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: ws, scroll: {} }))).toBeNull();
	});

	test('nextId が整数でない・0 以下 → null', () => {
		for (const nextId of [0, -1, 1.5, 'x', null]) {
			const ws = { ...sample(), nextId };
			expect(parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: ws, scroll: {} })), String(nextId)).toBeNull();
		}
	});

	test('木が知らないグループを指す → null。groups にあるグループが木に無い → null', () => {
		const ws = sample();
		const dangling = { ...ws, tree: { type: 'group', group: 'no-such-group' } };
		expect(parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: dangling, scroll: {} }))).toBeNull();
		const extra = { ...ws, groups: { ...ws.groups, ghost: { id: 'ghost', tabs: [activeTab(ws).id], active: activeTab(ws).id } } };
		expect(parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: extra, scroll: {} }))).toBeNull();
	});

	test('並びが空になるグループ → null(第2段はグループ 1 つ)', () => {
		const ws = sample();
		const group = ws.groups[ws.focused];
		const emptied = { ...ws, groups: { [group.id]: { ...group, tabs: [] } }, tabs: {} };
		expect(parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: emptied, scroll: {} }))).toBeNull();
	});

	test('sessionStorage の値が壊れていても load は null で落ちない', () => {
		sessionStorage.setItem(WORKSPACE_STORAGE_KEY, '{broken');
		expect(loadWorkspaceSnapshot()).toBeNull();
	});
});

describe('契約19 の 3: 部分的に壊れた保存値は正して受け入れる', () => {
	test('知らない kind のタブ・uri の無い document は捨て、並びからも外す', () => {
		const ws = sample();
		const [a, b, e] = tabsOf(ws).map((t) => t.id);
		const group = ws.groups[ws.focused];
		const broken = {
			...ws,
			tabs: {
				...ws.tabs,
				// 要件76 段階1 で改めた(2026-12-01 由谷承認・要件92 契約16): terminal は受け入れる種類(空のタブに戻す=terminal-tab.acceptance.test.ts)に
				// なったので、知らない kind の例を agent(要件77・未登録)にする。
				[b]: { id: b, content: { kind: 'agent', sessionId: 'x' } },
				[e]: { id: e, content: { kind: 'document' } },
			},
			groups: { [group.id]: { ...group, tabs: [a, b, e], active: a } },
		};
		const parsed = parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: broken, scroll: {} }));
		expect(parsed).not.toBeNull();
		expect(Object.keys(parsed!.workspace.tabs)).toEqual([a]);
		expect(parsed!.workspace.groups[group.id].tabs).toEqual([a]);
		expect(parsed!.workspace.groups[group.id].active).toBe(a);
	});

	test('並びにある存在しないタブの id は外す。active が並びに無ければ先頭', () => {
		const ws = sample();
		const [a, b, e] = tabsOf(ws).map((t) => t.id);
		const group = ws.groups[ws.focused];
		const broken = { ...ws, groups: { [group.id]: { ...group, tabs: [a, 'ghost', b, e], active: 'ghost' } } };
		const parsed = parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: broken, scroll: {} }));
		expect(parsed!.workspace.groups[group.id].tabs).toEqual([a, b, e]);
		expect(parsed!.workspace.groups[group.id].active).toBe(a);
	});

	test('focused が groups に無ければ木の最初のグループ', () => {
		const ws = sample();
		const broken = { ...ws, focused: 'no-such-group' };
		const parsed = parseWorkspaceSnapshot(JSON.stringify({ version: 1, workspace: broken, scroll: {} }));
		expect(parsed!.workspace.focused).toBe(ws.focused);
	});

	test('scroll の知らない鍵・数でない値・負の値は捨てる', () => {
		const ws = sample();
		const [a, b] = tabsOf(ws).map((t) => t.id);
		const raw = JSON.stringify({ version: 1, workspace: ws, scroll: { [a]: 120, [b]: 'x', ghost: 5, [activeTab(ws).id]: -3 } });
		expect(parseWorkspaceSnapshot(raw)!.scroll).toEqual({ [a]: 120 });
	});

	test('未知の追加の欄は無視する(前方互換)', () => {
		const ws = sample();
		const raw = JSON.stringify({ version: 1, workspace: { ...ws, future: true }, scroll: {}, extra: 1 });
		expect(parseWorkspaceSnapshot(raw)!.workspace).toEqual(ws);
	});
});
