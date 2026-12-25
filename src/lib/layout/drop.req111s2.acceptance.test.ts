/**
 * 要件111(Sessions のパネル)ステージ2 の受け入れテスト — ツリーの行をターミナルの面に落とす(`terminalTargetOf`)を、ssh の root の窓にも
 * 当てる(docs/requirements/req-111.md 契約9・19 / AC-111-15。判断の記録 ステージ1 の 17 の (b)・21 の申し送り。unit プロジェクト)
 *
 * ステージ1 の R1(session-tabs.req111.acceptance.test.ts「R1」)は「手元のツリーの手元のパスを、host を持つ tmux のタブ(別のマシンの
 * セッション)に入れない」。ステージ2 はその ssh の root の窓の側: ssh の root の窓のツリーの行(`ssh://<ホスト>/<パス>`)を落とすと、
 * パスはそのマシンのパス(`treeDropPaths`)なので、入れてよいのは同じマシンのセッションのタブ(kind `tmux` で host がそのホスト)だけ。
 * 窓の root を替える前から持ち越した、この Mac のセッションのタブ(kind `tmux` で host が無い)や kind `terminal`(この Mac のシェル)には
 * 入れない。逆に、ステージ2 で ssh の root の窓のターミナルは接続先の tmux のセッションのタブになる(Open in Terminal・New Session… の
 * Terminal)ので、そのタブにはリモートのパスを入れる(今の `ssh -t` のターミナルのタブへのドロップ=要件92 (ak) を引き継ぐ)。
 *
 * ## 実装への契約(test-writer 決定 2026-12-20)
 * ```ts
 * // src/lib/layout/drop.ts
 * // 第 3 引数 `uri`(落としたツリーの行の URI)を足す。渡さない呼び方(2 つの引数)は今のまま(この Mac のパスとして扱う=R1 のテスト)。
 * export function terminalTargetOf(ws: Workspace, target: GroupDropTarget, uri?: string): TabId | null;
 * //   center でなければ null(今のまま)。表のタブ(group.active)の中身で決める:
 * //   - uri が `ssh://<ホスト>/…` → kind 'tmux' で host === <ホスト>(書いたままの文字で比べる。`ssh://` の後ろから最初の `/` の前まで=
 * //     +page の sshRootMachine・Rust の ssh_root_target と同じ切り方)なら、そのタブの id。ほか(host の無い tmux・別の host の tmux・
 * //     kind 'terminal'・ほかの種類)は null
 * //   - uri が無い・`file://`(ほかの scheme でない)→ 今のまま(kind 'terminal' か host の無い tmux → id。host を持つ tmux → null)
 * // src/routes/+page.svelte の handleDrop: terminalTargetOf(workspace.state, target, payload.uri)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-20)
 * - 「同じマシン」はホストの書いたままの文字(`alice@nas:2222` と `nas` は別)で比べる。ssh の root の窓のセッションのタブの host は
 *   ページが窓の root から切り出したもの(createSession の `sshRootMachine(root)`)なので、同じ窓のツリーの行とは必ず同じ書き方になる
 * - kind 'terminal' のタブは、ステージ2 で作る道が無くなる(契約9・19。起動し直しで空のタブ)。残るとしてもこの Mac のシェルなので、
 *   リモートのパスは入れない
 * - 落とし先でないときのページの扱い(ファイルは dropDocument で開く)は今のまま(R1 の見張りと同じ)
 *
 * ## 赤の源
 * 今の terminalTargetOf は uri を受け取らず、host の無い tmux のタブにも ssh のパスを入れ(17 の (b))、host を持つ tmux のタブには
 * どの uri でも入れない(ssh の root の窓のセッションのタブが落とし先にならない)。ページは uri を渡していない。
 */
import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as dropMod from './drop';
import { activeTab, emptyWorkspace, openDocument, type Tab, type TabId, type Workspace } from './tabs';
import { newTmuxTab } from './tmux-tabs';

type Target = { kind: 'edge'; groupId: string; side: 'top' | 'bottom' | 'left' | 'right' } | { kind: 'center'; groupId: string } | { kind: 'tabs'; groupId: string; index: number };
const terminalTargetOf = (dropMod as unknown as { terminalTargetOf: (ws: Workspace, target: Target, uri?: string) => string | null }).terminalTargetOf;
const clean = { isDirty: () => false };
const HOST = 'alice@nas:2222';
const SSH_ROOT = `ssh://${HOST}/srv/notes`;
const SSH_ROW = `${SSH_ROOT}/sub`;
const SSH_FILE = `${SSH_ROOT}/sub/a.md`;
const FILE_ROW = 'file:///Users/a/notes/sub';

/** ssh の root の窓(表は文書のタブ)。 */
const sshDocWs = () => openDocument(emptyWorkspace(), `${SSH_ROOT}/README.md`, 'replace', clean).workspace;
const center = (groupId: string): Target => ({ kind: 'center', groupId });
/** 表のタブの中身を content に差し替えた窓(グループは 1 つ)。 */
const withFront = (content: Tab['content']): { ws: Workspace; tabId: TabId } => {
	const ws = sshDocWs();
	const tabId = activeTab(ws).id;
	return { ws: { ...ws, tabs: { ...ws.tabs, [tabId]: { id: tabId, content } } }, tabId };
};

describe('契約19・17 の (b): ssh の root の窓のツリーの行(ssh://)は、同じマシンのセッションのタブにだけ落とす', () => {
	test('表が同じホストのセッションのタブ(kind tmux・host が同じ)→ そのタブの id(フォルダの行もファイルの行も)', () => {
		const made = newTmuxTab(sshDocWs(), 'notes', HOST);
		const g = made.workspace.focused;
		expect(activeTab(made.workspace).id).toBe(made.tabId);
		expect(terminalTargetOf(made.workspace, center(g), SSH_ROW)).toBe(made.tabId);
		expect(terminalTargetOf(made.workspace, center(g), SSH_FILE)).toBe(made.tabId);
		expect(terminalTargetOf(made.workspace, center(g), SSH_ROOT)).toBe(made.tabId);
	});

	test('表が持ち越したこの Mac のセッションのタブ(kind tmux・host なし)→ null(リモートのパスを手元のシェルに入れない)', () => {
		const made = newTmuxTab(sshDocWs(), 'vellis-2');
		expect(terminalTargetOf(made.workspace, center(made.workspace.focused), SSH_ROW)).toBeNull();
		expect(terminalTargetOf(made.workspace, center(made.workspace.focused), SSH_FILE)).toBeNull();
	});

	test('表が別のホストのセッションのタブ → null(ホストは書いたままの文字で比べる)', () => {
		for (const other of ['nas', 'alice@nas', 'bob@nas:2222', 'alice@nas:22', 'mini.local']) {
			const { ws } = withFront({ kind: 'tmux', session: 'notes', host: other });
			expect(terminalTargetOf(ws, center(ws.focused), SSH_ROW), `host ${other}`).toBeNull();
		}
	});

	test('表が kind terminal(この Mac のシェル。folder の有無によらない)→ null', () => {
		for (const content of [{ kind: 'terminal' }, { kind: 'terminal', folder: '/Users/a/notes' }] as Tab['content'][]) {
			const { ws } = withFront(content);
			expect(terminalTargetOf(ws, center(ws.focused), SSH_ROW), JSON.stringify(content)).toBeNull();
		}
	});

	test('edge・tabs の落とし先・ほかの種類が表 → null(今のまま)', () => {
		const made = newTmuxTab(sshDocWs(), 'notes', HOST);
		const g = made.workspace.focused;
		expect(terminalTargetOf(made.workspace, { kind: 'edge', groupId: g, side: 'right' }, SSH_ROW)).toBeNull();
		expect(terminalTargetOf(made.workspace, { kind: 'tabs', groupId: g, index: 0 }, SSH_ROW)).toBeNull();
		for (const content of [
			{ kind: 'document', uri: SSH_FILE },
			{ kind: 'empty' },
			{ kind: 'web', url: 'https://example.com/' },
			{ kind: 'branches' },
			{ kind: 'claude-attach', sessionId: 'abc', name: 'x' }
		] as Tab['content'][]) {
			const { ws } = withFront(content);
			expect(terminalTargetOf(ws, center(ws.focused), SSH_ROW), JSON.stringify(content)).toBeNull();
		}
	});

	test('同じ窓に両方: 表がそのマシンのセッションのグループ → id・表が持ち越したこの Mac のセッションのグループ → null', () => {
		const remote = newTmuxTab(sshDocWs(), 'notes', HOST);
		const leftGroup = remote.workspace.focused;
		const ws0 = remote.workspace;
		const rightGroup = 'gS2';
		const localId = 'tS2';
		const ws: Workspace = {
			...ws0,
			tree: { type: 'split', direction: 'row', children: [ws0.tree, { type: 'group', group: rightGroup }], sizes: [0.5, 0.5] },
			groups: { ...ws0.groups, [rightGroup]: { id: rightGroup, tabs: [localId], active: localId } },
			tabs: { ...ws0.tabs, [localId]: { id: localId, content: { kind: 'tmux', session: 'vellis-2' } } }
		};
		expect(terminalTargetOf(ws, center(leftGroup), SSH_ROW)).toBe(remote.tabId);
		expect(terminalTargetOf(ws, center(rightGroup), SSH_ROW)).toBeNull();
	});
});

describe('見張り: 手元のツリーの行(file://)と、uri を渡さない呼び方は今のまま(R1)', () => {
	test('file:// → host の無い tmux・terminal は id、host を持つ tmux は null', () => {
		for (const content of [{ kind: 'tmux', session: 'vellis-2' }, { kind: 'terminal' }] as Tab['content'][]) {
			const { ws, tabId } = withFront(content);
			expect(terminalTargetOf(ws, center(ws.focused), FILE_ROW), JSON.stringify(content)).toBe(tabId);
			expect(terminalTargetOf(ws, center(ws.focused)), `${JSON.stringify(content)} (no uri)`).toBe(tabId);
		}
		const { ws } = withFront({ kind: 'tmux', session: 'notes', host: HOST });
		expect(terminalTargetOf(ws, center(ws.focused), FILE_ROW)).toBeNull();
		expect(terminalTargetOf(ws, center(ws.focused))).toBeNull();
	});

	test('treeDropPaths は今のまま: ssh の行はそのマシンのパス(パーセントを解く)', () => {
		expect(dropMod.treeDropPaths([SSH_ROW, `ssh://${HOST}/srv/my%20notes`])).toEqual(['/srv/notes/sub', '/srv/my notes']);
	});
});

// ---------------------------------------------------------------------------
// ページの配線: handleDrop は落とした行の URI を渡す
// ---------------------------------------------------------------------------

const SRC = resolve(__dirname, '../..');
const read = (rel: string) => (existsSync(resolve(SRC, rel)) ? readFileSync(resolve(SRC, rel), 'utf-8') : '');
/** コメント(`//`・`/* … *\/`・`<!-- … -->`)を落とす。URL の `://` は残す。 */
function withoutComments(src: string): string {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|[^:'"`])\/\/[^\n]*/gm, '$1');
}

describe('+page の handleDrop: terminalTargetOf に落としたツリーの行の URI を渡す', () => {
	test('terminalTargetOf(workspace.state, target, payload.uri)', () => {
		const page = withoutComments(read('routes/+page.svelte'));
		const calls = [...page.matchAll(/\bterminalTargetOf\(([^)]*)\)/g)].map((m) => (m[1] as string).replace(/\s+/g, ''));
		expect(calls.length, '+page calls terminalTargetOf').toBeGreaterThanOrEqual(1);
		for (const args of calls) expect(args).toBe('workspace.state,target,payload.uri');
	});
});
