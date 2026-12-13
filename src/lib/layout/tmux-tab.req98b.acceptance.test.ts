/**
 * 要件98 ステージ2 の受け入れテスト — リモートの tmux のタブ(docs/requirements/req-98.md 契約14 / AC-98-9。unit プロジェクト)。
 *
 * リモートのセッションのタブは、中身に `host`(登録したマシンの名前)を持つ。ステージ1 の申し送り「findTmuxTab はセッション名だけで
 * 当てるので、リモートの tmux のタブができたらマシンも見る」をここで確かめる(この Mac の `main` と `work` の `main` を取り違えない)。
 *
 * **実装の前に赤になる理由**: `TmuxContent` に `host` が無い(`isTabContent` が host を検めない・`sameContent` が host を見ない)・
 * `findTmuxTab`・`newTmuxTab` が 3 つ目の引数 `host` を受けない・復元で host が落ちる。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * ```ts
 * // src/lib/layout/tab-content.ts
 * export type TmuxContent = { kind: 'tmux'; session: string; host?: string };   // host なし=この Mac のセッション
 * isTabContent({ kind: 'tmux', session, host })  // host があるときは、空でない・空白も制御文字も `/` も含まない・`-` で始まらない文字列だけ
 * sameContent(a, b)                               // tmux どうしは session と host(無い=この Mac)が両方等しいとき
 * // src/lib/layout/tmux-tabs.ts
 * export function newTmuxTab(ws, session, host?): { workspace; tabId };   // host を渡したときだけ中身に `host` の鍵を作る
 * export function findTmuxTab(ws, session, host?): TabId | null;           // host も等しいタブだけ(host を渡さない=この Mac のタブだけ)
 * renameTmuxTabs(ws, from, to)                                             // この Mac のタブだけ(名前の変更はこの Mac の tmux の話)
 * // src/lib/layout/workspace-persist.ts: tmux の host を保つ。host が不正なものは { kind: 'empty' }(session が不正なときと同じ)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - `host` は省略できる鍵にする(要件95 の `{ kind: 'tmux', session }` の形・既存のテストと保存の形をそのまま保つ)
 * - 復元で host が不正なタブは、session が不正なときと同じく空のタブにする(捨てるとグループが空になり得る=要件95 契約8 の 4 と同じ考え)。
 *   この Mac のタブに読み替えない(別のマシンのセッションに取り違えて付けないため)
 * - `renameTmuxTabs` はこの Mac のタブだけを付け替える(Rename はこの Mac の tmux のパネルと File の操作。リモートの同じ名前を巻き込まない)
 * - リモートのタブの見出し(`tmux: <名前>` のままか、マシンの名前を足すか)はここでは縛らない(試用での確認項目)
 */
import { describe, expect, test } from 'vitest';
import { isTabContent, sameContent, type TabContent } from './tab-content';
import { emptyWorkspace, openDocument, type Workspace } from './tabs';
import { findTmuxTab, newTmuxTab, renameTmuxTabs, resetTmuxTab } from './tmux-tabs';
import { parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from './workspace-persist';

const clean = { isDirty: () => false };
const DOC = 'file:///r/a.md';

/** host 付きの tmux の中身(型に host が無いうちも、値はこの形で渡す)。 */
const REMOTE = (session: string, host: string): TabContent => ({ kind: 'tmux', session, host }) as unknown as TabContent;
const LOCAL = (session: string): TabContent => ({ kind: 'tmux', session });

type NewTmuxTab3 = (ws: Workspace, session: string, host?: string) => { workspace: Workspace; tabId: string };
type FindTmuxTab3 = (ws: Workspace, session: string, host?: string) => string | null;
const newTab = newTmuxTab as unknown as NewTmuxTab3;
const findTab = findTmuxTab as unknown as FindTmuxTab3;

function withDoc(): Workspace {
	return openDocument(emptyWorkspace(), DOC, 'new-tab', clean).workspace;
}

describe('契約14: タブの中身に host(どのマシンのセッションか)', () => {
	test('host 付きの中身を受け入れる(user@host:port も)', () => {
		for (const host of ['work', 'alice@nas:2222', 'mac-mini.local', '192.168.1.5']) {
			expect(isTabContent(REMOTE('main', host)), host).toBe(true);
		}
	});

	test('host が不正なら受け入れない(空・空白・制御文字・/・- で始まる・文字列でない)', () => {
		for (const host of ['', ' ', 'a b', 'a\nb', 'x\u0007', 'work/x', '-oProxyCommand=x', '-p']) {
			expect(isTabContent(REMOTE('main', host)), JSON.stringify(host)).toBe(false);
		}
		for (const host of [1, null, {}, []]) {
			expect(isTabContent({ kind: 'tmux', session: 'main', host }), JSON.stringify(host)).toBe(false);
		}
	});

	test('この Mac の中身(host なし)は今までどおり', () => {
		expect(isTabContent(LOCAL('main'))).toBe(true);
		expect(isTabContent({ kind: 'tmux', session: '' })).toBe(false);
	});

	test('sameContent は host も見る(この Mac の main と work の main は別)', () => {
		expect(sameContent(REMOTE('main', 'work'), REMOTE('main', 'work'))).toBe(true);
		expect(sameContent(REMOTE('main', 'work'), REMOTE('main', 'nas'))).toBe(false);
		expect(sameContent(REMOTE('main', 'work'), LOCAL('main'))).toBe(false);
		expect(sameContent(LOCAL('main'), REMOTE('main', 'work'))).toBe(false);
		expect(sameContent(LOCAL('main'), LOCAL('main'))).toBe(true);
		expect(sameContent(REMOTE('main', 'work'), REMOTE('other', 'work'))).toBe(false);
	});
});

describe('契約14: 開いていればそのタブ(マシンも見る)・無ければ作る', () => {
	test('newTmuxTab(ws, 名前, host) は host 付きのタブを作る。host を渡さなければ鍵も作らない', () => {
		const { workspace, tabId } = newTab(withDoc(), 'main', 'work');
		expect(workspace.tabs[tabId].content).toEqual({ kind: 'tmux', session: 'main', host: 'work' });
		const local = newTab(withDoc(), 'main');
		expect(local.workspace.tabs[local.tabId].content).toEqual({ kind: 'tmux', session: 'main' });
		expect(Object.keys(local.workspace.tabs[local.tabId].content).sort()).toEqual(['kind', 'session']);
	});

	test('findTmuxTab はマシンも等しいタブだけ。host を渡さなければこの Mac のタブだけ', () => {
		let ws = withDoc();
		const remote = newTab(ws, 'main', 'work');
		ws = remote.workspace;
		expect(findTab(ws, 'main', 'work')).toBe(remote.tabId);
		expect(findTab(ws, 'main'), 'the local main is not the remote one').toBeNull();
		expect(findTab(ws, 'main', 'nas'), 'another machine').toBeNull();
		const local = newTab(ws, 'main');
		ws = local.workspace;
		expect(findTab(ws, 'main')).toBe(local.tabId);
		expect(findTab(ws, 'main', 'work')).toBe(remote.tabId);
		expect(findTab(ws, 'main', '')).toBeNull();
	});

	test('renameTmuxTabs はこの Mac のタブだけを付け替える', () => {
		let ws = withDoc();
		const remote = newTab(ws, 'main', 'work');
		ws = remote.workspace;
		const local = newTab(ws, 'main');
		ws = local.workspace;
		const renamed = renameTmuxTabs(ws, 'main', 'next');
		expect(renamed.tabs[local.tabId].content).toEqual({ kind: 'tmux', session: 'next' });
		expect(renamed.tabs[remote.tabId].content).toEqual({ kind: 'tmux', session: 'main', host: 'work' });
		const onlyRemote = newTab(withDoc(), 'main', 'work').workspace;
		expect(renameTmuxTabs(onlyRemote, 'main', 'next'), 'nothing local to rename → the same reference').toBe(onlyRemote);
	});

	test('resetTmuxTab はリモートのタブも空に戻す(付け直せなかったとき)', () => {
		const { workspace, tabId } = newTab(withDoc(), 'main', 'work');
		expect(resetTmuxTab(workspace, tabId).tabs[tabId].content).toEqual({ kind: 'empty' });
	});
});

describe('契約14: 保存と復元で host を保つ', () => {
	test('serialize → parse の往復でリモートのタブが残り、同じマシンのタブとして見つかる', () => {
		let ws = withDoc();
		ws = newTab(ws, 'main', 'alice@nas:2222').workspace;
		ws = newTab(ws, 'main').workspace;
		const back = parseWorkspaceSnapshot(serializeWorkspaceSnapshot(ws, {}));
		expect(back).not.toBeNull();
		const contents = Object.values(back!.workspace.tabs)
			.map((t) => t.content)
			.filter((c) => c.kind === 'tmux');
		expect(contents).toEqual(
			expect.arrayContaining([{ kind: 'tmux', session: 'main', host: 'alice@nas:2222' }, { kind: 'tmux', session: 'main' }])
		);
		expect(contents).toHaveLength(2);
		expect(findTab(back!.workspace, 'main', 'alice@nas:2222')).not.toBeNull();
		expect(findTab(back!.workspace, 'main')).not.toBeNull();
		expect(findTab(back!.workspace, 'main', 'alice@nas:2222')).not.toBe(findTab(back!.workspace, 'main'));
	});

	test('host が不正なタブは空のタブ(id と並びは保つ)。この Mac のタブに読み替えない', () => {
		const raw = JSON.stringify({
			version: 1,
			workspace: {
				version: 1,
				tree: { type: 'group', group: 'g1' },
				groups: { g1: { id: 'g1', tabs: ['t1', 't2', 't3', 't4'], active: 't1' } },
				tabs: {
					t1: { id: 't1', content: { kind: 'tmux', session: 'main', host: 'work' } },
					t2: { id: 't2', content: { kind: 'tmux', session: 'main', host: '-oProxyCommand=touch' } },
					t3: { id: 't3', content: { kind: 'tmux', session: 'main', host: 'a b' } },
					t4: { id: 't4', content: { kind: 'tmux', session: 'main', host: 7 } },
				},
				focused: 'g1',
				nextId: 5,
			},
			scroll: {},
		});
		const snap = parseWorkspaceSnapshot(raw);
		expect(snap).not.toBeNull();
		const ws = snap!.workspace;
		expect(ws.groups.g1.tabs).toEqual(['t1', 't2', 't3', 't4']);
		expect(ws.tabs.t1.content).toEqual({ kind: 'tmux', session: 'main', host: 'work' });
		expect(ws.tabs.t2.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t3.content).toEqual({ kind: 'empty' });
		expect(ws.tabs.t4.content).toEqual({ kind: 'empty' });
	});
});
