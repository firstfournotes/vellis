/**
 * 要件111(Sessions のパネル)ステージ1 第2周a の受け入れテスト — セッションのタブ(kind `tmux`)の純関数
 * (docs/requirements/req-111.md (j)(m)・契約9・11 / AC-111-11。unit プロジェクト)
 *
 * - AC-111-11: セッションのタブの見出しは名前だけ(`tmuxTabTitle`・`contentTitle`)。種類が変わっても変わらない(見出しは中身の
 *   種類を持たない=`{ kind: 'tmux', session }` から決まる)。選んでいるペインの前面が ssh なら `<名前> · ssh: <ホスト>`(要件107 を当てる)
 * - 契約9: tmux を使わないターミナルが無くなるので、ツリーからターミナルへのドロップ(`terminalTargetOf`)はセッションのタブにも効く
 *
 * ページの配線(focusChanged・帯のホスト・Go to Path)は sessions-panel.page-wiring.req111.acceptance.test.ts と
 * ssh-title.page-wiring.req107.acceptance.test.ts。
 *
 * ## 実装への契約(test-writer 決定 2026-12-18)
 * ```ts
 * // src/lib/layout/tab-content.ts
 * export function tmuxTabTitle(session: string): string;   // = session(名前だけ。関数は残す=acceptance_req96.rs が名前を固定)
 * // tmux の説明(tooltip)は今のまま: host があれば `tmux: <名前> on <ホスト>`(Issue #1025)・無ければ null
 * // src/lib/layout/tab-label.ts の tabLabels(tabs, sshHosts)
 * //   kind 'tmux' で host の無いタブが sshHosts にあれば title = `${session} · ${sshTabTitle(h)}`(= `<名前> · ssh: <ホスト>`)・
 * //   tooltip = sshTabTooltip(h)・hint = null。host のあるタブ(リモートの tmux)は sshHosts にあっても今のまま(#1025: タブ名にホストを出さない)
 * // src/lib/layout/drop.ts
 * //   terminalTargetOf: 表のタブの kind が 'terminal' か、'tmux' で host が無い(この Mac のセッション)なら、そのタブの id。
 * //   host を持つ tmux のタブ(リモートのセッション)は null(R1 2026-12-19。手元のパスを別のマシンのシェルに入れない=+page の frontTabIsTerminal と同じ決まり)
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-18)
 * - `<名前> · ssh: <ホスト>` の区切りは契約11 の字面どおり(空白・U+00B7・空白)
 * - ssh のときの tooltip は要件107 の形(`ssh: <利用者>@<ホスト>`)にそろえる(契約11「窓のタイトルは要件107 と同じ形」に合わせ、
 *   タブの説明もターミナルのタブと同じにした。契約に定めが無いので推奨の案)
 * - リモートの tmux のタブ(host あり)は ssh の見出しにしない: Issue #1025(由谷「タブ名にホスト名はいらない」)を保つ。そのタブの PTY は
 *   `ssh -t` なので、ページがホストを渡しても名前だけにする
 *
 * ## 赤の源
 * 今の tmuxTabTitle は `tmux: <名前>`・tabLabels は kind 'terminal' にだけ sshHosts を当てる・terminalTargetOf は kind 'terminal' だけ。
 * R1(2026-12-19): 5ede7b41 の terminalTargetOf は kind 'tmux' の host を見ないので、host を持つ tmux のタブも id を返す(R1 の節が赤)。
 */
import { describe, expect, test } from 'vitest';
import * as dropMod from './drop';
import { contentTitle, contentTooltip, tmuxTabTitle } from './tab-content';
import { formatTabLabel, tabLabels } from './tab-label';
import { activeTab, emptyWorkspace, openDocument, type Tab, type TabId, type Workspace } from './tabs';
import { newTmuxTab } from './tmux-tabs';
import type { SshHost } from './ssh-title';

let n = 0;
const nextId = (): TabId => `s${++n}`;
const tmuxTab = (session: string, host?: string): Tab => ({
	id: nextId(),
	content: host === undefined ? { kind: 'tmux', session } : { kind: 'tmux', session, host }
});
const terminalTab = (): Tab => ({ id: nextId(), content: { kind: 'terminal' } });
const host = (name: string, user: string | null = null): SshHost => ({ host: name, user });

describe('AC-111-11: セッションのタブの見出しは名前だけ', () => {
	test('tmuxTabTitle・contentTitle は名前だけ(英語の飾り `tmux: ` を付けない)', () => {
		expect(tmuxTabTitle('vellis-2')).toBe('vellis-2');
		expect(contentTitle({ kind: 'tmux', session: 'vellis-2' })).toBe('vellis-2');
		expect(contentTitle({ kind: 'tmux', session: 'my work', host: 'alice@nas:2222' })).toBe('my work');
	});

	test('見出しは中身(セッションの名前)だけから決まる: 同じセッションのタブは種類が変わっても同じ見出し', () => {
		// 種類(Terminal / Claude Code / Codex)はタブの中身に入らない(控えにも書かない=契約3 の 2)。同じ中身なら同じ見出し。
		const a = tmuxTab('vellis-2');
		const b = tmuxTab('vellis-2');
		const labels = tabLabels([a, b]);
		expect(labels[a.id]).toEqual({ title: 'vellis-2', hint: null, tooltip: null });
		expect(labels[b.id]).toEqual(labels[a.id]);
		expect(Object.keys(a.content).sort()).toEqual(['kind', 'session']);
	});

	test('説明(tooltip)は今のまま: この Mac は null・リモートは `tmux: <名前> on <ホスト>`(Issue #1025)', () => {
		expect(contentTooltip({ kind: 'tmux', session: 'main' })).toBeNull();
		expect(contentTooltip({ kind: 'tmux', session: 'main', host: 'vellis-e2e' })).toBe('tmux: main on vellis-e2e');
	});
});

describe('AC-111-11 (m): 選んでいるペインの前面が ssh なら `<名前> · ssh: <ホスト>`(要件107 をセッションのタブに当てる)', () => {
	test('sshHosts にあるこの Mac のセッションのタブ: 題は `<名前> · ssh: <ホスト>`・hint は無い・説明は `ssh: <利用者>@<ホスト>`', () => {
		const t = tmuxTab('vellis-2');
		const labels = tabLabels([t], { [t.id]: host('mini', 'alice') });
		expect(labels[t.id]).toEqual({ title: 'vellis-2 · ssh: mini', hint: null, tooltip: 'ssh: alice@mini' });
		expect(formatTabLabel(labels[t.id])).toBe('vellis-2 · ssh: mini');
	});

	test('利用者を打っていなければ説明は `ssh: <ホスト>`', () => {
		const t = tmuxTab('work');
		expect(tabLabels([t], { [t.id]: host('mini') })[t.id]).toEqual({ title: 'work · ssh: mini', hint: null, tooltip: 'ssh: mini' });
	});

	test('ssh が終われば(ホストが無くなれば)名前だけに戻る', () => {
		const t = tmuxTab('work');
		expect(tabLabels([t], { [t.id]: host('mini') })[t.id].title).toBe('work · ssh: mini');
		expect(tabLabels([t], {})[t.id]).toEqual({ title: 'work', hint: null, tooltip: null });
	});

	test('リモートの tmux のタブ(host あり)は sshHosts にあっても名前だけ(Issue #1025: タブ名にホストを出さない)', () => {
		const remote = tmuxTab('main', 'vellis-e2e');
		const labels = tabLabels([remote], { [remote.id]: host('vellis-e2e') });
		expect(labels[remote.id]).toEqual({ title: 'main', hint: null, tooltip: 'tmux: main on vellis-e2e' });
	});

	test('ターミナルのタブ(ssh の root の窓に残る種類)は今のまま `ssh: <ホスト>`(要件107)', () => {
		const t = terminalTab();
		expect(tabLabels([t], { [t.id]: host('mini') })[t.id].title).toBe('ssh: mini');
		expect(tabLabels([t])[t.id].title).toBe('Terminal');
	});
});

describe('契約9: ツリーからターミナルへのドロップ(terminalTargetOf)はセッションのタブにも効く', () => {
	type Target = { kind: 'edge'; groupId: string; side: 'top' | 'bottom' | 'left' | 'right' } | { kind: 'center'; groupId: string } | { kind: 'tabs'; groupId: string; index: number };
	const terminalTargetOf = (dropMod as unknown as { terminalTargetOf: (ws: Workspace, target: Target) => string | null }).terminalTargetOf;
	const clean = { isDirty: () => false };

	// 区分 A(2026-12-19・3 回目の見直し R1): 前= リモートの tmux のタブ(host あり)の center もそのタブの id。
	// 後= null(手元のツリーの手元のパスを別のマシンのシェルに入れない。契約11 と同じく host の無い手元のタブだけ=P2 の frontTabIsTerminal と同じ決まり)。
	test('表がこの Mac のセッションのタブのグループの center → そのタブの id。edge・tabs → null。リモートの tmux のタブ(host あり)→ null', () => {
		const doc = openDocument(emptyWorkspace(), 'file:///Users/a/notes/a.md', 'replace', clean).workspace;
		const made = newTmuxTab(doc, 'vellis-2');
		const g = made.workspace.focused;
		expect(activeTab(made.workspace).id).toBe(made.tabId);
		expect(terminalTargetOf(made.workspace, { kind: 'center', groupId: g })).toBe(made.tabId);
		expect(terminalTargetOf(made.workspace, { kind: 'edge', groupId: g, side: 'right' })).toBeNull();
		expect(terminalTargetOf(made.workspace, { kind: 'tabs', groupId: g, index: 0 })).toBeNull();
		const remote = newTmuxTab(doc, 'main', 'vellis-e2e');
		expect(activeTab(remote.workspace).id).toBe(remote.tabId);
		expect(
			terminalTargetOf(remote.workspace, { kind: 'center', groupId: remote.workspace.focused }),
			'a remote tmux tab (host) is no target for local paths'
		).toBeNull();
		expect(terminalTargetOf(doc, { kind: 'center', groupId: doc.focused }), 'a document in front is no target').toBeNull();
	});
});

/**
 * R1(3 回目の見直し・2026-12-19): 手元のツリーから落とす手元のパスは、host を持つ tmux のタブ(別のマシンのセッション)に入れない。
 * host の無い tmux のタブと terminal のタブ(ssh の root の窓の `ssh -t` を含む)には今までどおり入れる。host を持つ tmux のタブに
 * 落としたときは origin/main と同じく落とし先にならず、ページの handleDrop はふつうの扱い(ファイルは dropDocument で開く)へ進む。
 * 呼び方は今の 2 つの引数(ページの handleDrop と同じ)。ssh の root の窓でそのマシンの tmux のタブへ入れる扱い(契約19=ステージ2)は縛らない。
 */
describe('R1: terminalTargetOf は host を持つ tmux のタブ(リモートのセッション)を落とし先にしない', () => {
	type Target = { kind: 'edge'; groupId: string; side: 'top' | 'bottom' | 'left' | 'right' } | { kind: 'center'; groupId: string } | { kind: 'tabs'; groupId: string; index: number };
	const terminalTargetOf = (dropMod as unknown as { terminalTargetOf: (ws: Workspace, target: Target) => string | null }).terminalTargetOf;
	const clean = { isDirty: () => false };
	const docWs = () => openDocument(emptyWorkspace(), 'file:///Users/a/notes/a.md', 'replace', clean).workspace;
	const center = (groupId: string): Target => ({ kind: 'center', groupId });
	/** 表のタブの中身を content に差し替えた窓(グループは 1 つ)。 */
	const withFront = (content: Tab['content']): { ws: Workspace; tabId: TabId } => {
		const ws = docWs();
		const tabId = activeTab(ws).id;
		return { ws: { ...ws, tabs: { ...ws.tabs, [tabId]: { id: tabId, content } } }, tabId };
	};

	test('host を持つ tmux のタブが表 → null(ホストの書き方によらない)', () => {
		for (const h of ['vellis-e2e', 'alice@nas', 'alice@nas:2222', 'mini.local']) {
			const { ws } = withFront({ kind: 'tmux', session: 'main', host: h });
			expect(terminalTargetOf(ws, center(ws.focused)), `host ${h}`).toBeNull();
		}
		const made = newTmuxTab(docWs(), 'work', 'alice@nas');
		expect(terminalTargetOf(made.workspace, center(made.workspace.focused))).toBeNull();
	});

	test('見張り: host の無い tmux のタブ・terminal のタブ(folder の有無)が表 → そのタブの id', () => {
		for (const content of [
			{ kind: 'tmux', session: 'vellis-2' },
			{ kind: 'terminal' },
			{ kind: 'terminal', folder: '/Users/a/notes' }
		] as Tab['content'][]) {
			const { ws, tabId } = withFront(content);
			expect(terminalTargetOf(ws, center(ws.focused)), JSON.stringify(content)).toBe(tabId);
		}
	});

	test('見張り: ほかの種類(document・empty・web・branches・claude-attach)が表 → null', () => {
		for (const content of [
			{ kind: 'document', uri: 'file:///Users/a/notes/b.md' },
			{ kind: 'empty' },
			{ kind: 'web', url: 'https://example.com/' },
			{ kind: 'branches' },
			{ kind: 'claude-attach', sessionId: 'abc', name: 'x' }
		] as Tab['content'][]) {
			const { ws } = withFront(content);
			expect(terminalTargetOf(ws, center(ws.focused)), JSON.stringify(content)).toBeNull();
		}
	});

	test('同じ窓に両方: 表がこの Mac のセッションのグループ → id・表がリモートのセッションのグループ → null(落とした面ごとに決まる)', () => {
		const local = newTmuxTab(docWs(), 'vellis-2');
		const leftGroup = local.workspace.focused;
		// 右のグループを足して、そこにリモートの tmux のタブを置く(グループの形はほかの純関数に頼らず手で作る)
		const ws0 = local.workspace;
		const rightGroup = 'gR1';
		const remoteId = 'tR1';
		const ws: Workspace = {
			...ws0,
			tree: { type: 'split', direction: 'row', children: [ws0.tree, { type: 'group', group: rightGroup }], sizes: [0.5, 0.5] },
			groups: { ...ws0.groups, [rightGroup]: { id: rightGroup, tabs: [remoteId], active: remoteId } },
			tabs: { ...ws0.tabs, [remoteId]: { id: remoteId, content: { kind: 'tmux', session: 'main', host: 'vellis-e2e' } } }
		};
		expect(terminalTargetOf(ws, center(leftGroup))).toBe(local.tabId);
		expect(terminalTargetOf(ws, center(rightGroup))).toBeNull();
	});

	test('見張り: リモートの tmux のタブが裏にあっても、表が terminal なら terminal の id(表のタブだけを見る)', () => {
		const remote = newTmuxTab(docWs(), 'main', 'vellis-e2e');
		const g = remote.workspace.focused;
		const termId = 'tTerm';
		const ws: Workspace = {
			...remote.workspace,
			groups: { ...remote.workspace.groups, [g]: { ...remote.workspace.groups[g], tabs: [...remote.workspace.groups[g].tabs, termId], active: termId } },
			tabs: { ...remote.workspace.tabs, [termId]: { id: termId, content: { kind: 'terminal' } } }
		};
		expect(terminalTargetOf(ws, center(g))).toBe(termId);
	});

	test('見張り: 落とし先でないので、ページはふつうの扱いへ進む — dropDocument はリモートの tmux のタブの上でも文書を新しいタブで開き、tmux のタブは残る', () => {
		const remote = newTmuxTab(docWs(), 'main', 'vellis-e2e');
		const uri = 'file:///Users/a/notes/c.md';
		const result = dropMod.dropDocument(remote.workspace, uri, { kind: 'center', groupId: remote.workspace.focused }, clean);
		expect(activeTab(result.workspace).content).toEqual({ kind: 'document', uri });
		expect(result.workspace.tabs[remote.tabId]?.content).toEqual({ kind: 'tmux', session: 'main', host: 'vellis-e2e' });
	});
});
