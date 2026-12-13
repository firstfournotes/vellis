/**
 * 要件98 ステージ2 周回3(仕上げのレビューの直し)の受け入れテスト — リモートの tmux のタブの純関数(unit プロジェクト)。
 * docs/requirements/req-98.md 契約14・要件95 契約8 の 2・3・契約14 の 5。
 *
 * - code-review 2: リモートのタブの付け直しで、つながらない・読めない・登録から外れたときはタブを空に戻さない。空に戻すのは
 *   要件95 契約8 の 2・3 と同じく、セッションが無い・tmux が無いときだけ(`tmuxFailureEmptiesTab`)
 * - code-review 追記 3: リモートのセッションの名前が変わったら、そのマシンのタブだけを付け替える(`renameRemoteTmuxTabs`)。
 *   この Mac のタブ・ほかのマシンのタブは巻き込まない
 *
 * **実装の前に赤になる理由**: `$lib/layout/tmux-tabs` に `tmuxFailureEmptiesTab`・`renameRemoteTmuxTabs` が無い・
 * `$lib/tmux-panel` に `TMUX_REMOTE_SESSION_RENAMED_EVENT` が無い。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * ```ts
 * // src/lib/layout/tmux-tabs.ts
 * export function tmuxFailureEmptiesTab(message: string, session: string, host?: string): boolean;
 *   // host なし(この Mac)→ いつも true(要件95 のまま)。host あり → message が tmuxSessionGoneMessage(session) か
 *   // REMOTE_TMUX_NOT_INSTALLED_MESSAGE に完全に等しいときだけ true(Rust の open_remote はこの 2 つをこの文のまま返す)
 * export function renameRemoteTmuxTabs(ws: Workspace, host: string, from: string, to: string): Workspace;
 *   // host が等しく session が from に完全に等しい tmux のタブの session を to に。id・並び・host は保つ。変わるタブが無い・
 *   // from === to・どれかが空 → 同じ参照(renameTmuxTabs のリモート版。renameTmuxTabs はこの Mac のタブだけのまま)
 * // src/lib/tmux-panel.ts
 * export const TMUX_REMOTE_SESSION_RENAMED_EVENT = 'tmux_remote_session_renamed';   // payload { host, from, to }
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - 失敗の種類は Rust が返す文で分ける(新しい command も構造も足さない)。セッションが無い・tmux が無いの 2 つの文は
 *   Rust と TS で同じ綴りの定数・関数が既にある(`session_gone_message` ↔ `tmuxSessionGoneMessage`・`REMOTE_TMUX_NOT_INSTALLED_MESSAGE`)。
 *   それ以外(つながらない・読めない・登録から外れた・ssh の起動の失敗)はタブを残す
 * - 判断の記録 13「renameTmuxTabs はこの Mac のタブだけ」は改める: renameTmuxTabs はこの Mac のタブだけのまま、リモートは
 *   host 付きの別の関数 `renameRemoteTmuxTabs` で付け替える(要件95 の rename の試験を変えないため)
 */
import { describe, expect, test } from 'vitest';
import * as tmuxTabs from './tmux-tabs';
import * as tmuxPanel from '$lib/tmux-panel';
import { tmuxSessionGoneMessage } from '$lib/tmux-panel';
import { REMOTE_TMUX_NOT_INSTALLED_MESSAGE } from '$lib/dashboard-tmux';
import { emptyWorkspace, openDocument, type Workspace } from './tabs';
import { newTmuxTab } from './tmux-tabs';

type EmptiesFn = (message: string, session: string, host?: string) => boolean;
type RenameFn = (ws: Workspace, host: string, from: string, to: string) => Workspace;
const mod = tmuxTabs as unknown as Record<string, unknown>;
const empties: EmptiesFn = (...args) => {
	expect(typeof mod.tmuxFailureEmptiesTab, 'tmux-tabs.ts exports tmuxFailureEmptiesTab').toBe('function');
	return (mod.tmuxFailureEmptiesTab as EmptiesFn)(...args);
};
const renameRemote: RenameFn = (...args) => {
	expect(typeof mod.renameRemoteTmuxTabs, 'tmux-tabs.ts exports renameRemoteTmuxTabs').toBe('function');
	return (mod.renameRemoteTmuxTabs as RenameFn)(...args);
};

const clean = { isDirty: () => false };
const withDoc = (): Workspace => openDocument(emptyWorkspace(), 'file:///r/a.md', 'new-tab', clean).workspace;

describe('code-review 2: リモートのタブを空に戻すのは、セッションが無い・tmux が無いときだけ', () => {
	test('この Mac のタブは今までどおり、どの失敗でも空に戻す(要件95 契約8 の 2・3)', () => {
		for (const message of [tmuxSessionGoneMessage('main'), 'tmux is not installed.', 'anything else']) {
			expect(empties(message, 'main'), message).toBe(true);
		}
	});

	test('リモート: セッションが無い・tmux が無い → 空に戻す', () => {
		expect(empties(tmuxSessionGoneMessage('main'), 'main', 'work')).toBe(true);
		expect(empties(REMOTE_TMUX_NOT_INSTALLED_MESSAGE, 'main', 'work')).toBe(true);
	});

	test('リモート: つながらない・読めない・登録から外れた・ほかの名前の「無い」→ タブを残す', () => {
		for (const message of [
			'Connection timed out.',
			'Could not connect. Connection refused (os error 61)',
			'Authentication failed. Add your key to ssh-agent.',
			'Timed out after 15 s.',
			'Could not read tmux sessions on work. tmux did not answer within 2 s.',
			'work is not one of the SSH machines.',
			tmuxSessionGoneMessage('other'),
			'',
		]) {
			expect(empties(message, 'main', 'work'), JSON.stringify(message)).toBe(false);
		}
	});
});

describe('code-review 追記 3: リモートの名前の変更は、そのマシンのタブだけを付け替える', () => {
	test('知らせのイベント名(Rust の TMUX_REMOTE_SESSION_RENAMED_EVENT と同じ綴り)', () => {
		expect((tmuxPanel as unknown as Record<string, unknown>).TMUX_REMOTE_SESSION_RENAMED_EVENT).toBe('tmux_remote_session_renamed');
	});

	test('work の a だけが b に。この Mac の a・nas の a は残る。id と並びと host は保つ', () => {
		let ws = withDoc();
		const work = newTmuxTab(ws, 'a', 'work');
		ws = work.workspace;
		const local = newTmuxTab(ws, 'a');
		ws = local.workspace;
		const nas = newTmuxTab(ws, 'a', 'nas');
		ws = nas.workspace;
		const order = Object.values(ws.groups).map((g) => [...g.tabs]);
		const next = renameRemote(ws, 'work', 'a', 'b');
		expect(next.tabs[work.tabId].content).toEqual({ kind: 'tmux', session: 'b', host: 'work' });
		expect(next.tabs[local.tabId]).toBe(ws.tabs[local.tabId]);
		expect(next.tabs[nas.tabId]).toBe(ws.tabs[nas.tabId]);
		expect(Object.values(next.groups).map((g) => [...g.tabs])).toEqual(order);
		expect(next.focused).toBe(ws.focused);
	});

	test('変わるタブが無い・from === to・空 → 同じ参照', () => {
		const ws = newTmuxTab(withDoc(), 'a', 'work').workspace;
		expect(renameRemote(ws, 'nas', 'a', 'b')).toBe(ws);
		expect(renameRemote(ws, 'work', 'x', 'b')).toBe(ws);
		expect(renameRemote(ws, 'work', 'a', 'a')).toBe(ws);
		expect(renameRemote(ws, 'work', '', 'b')).toBe(ws);
		expect(renameRemote(ws, 'work', 'a', '')).toBe(ws);
	});

	test('renameTmuxTabs(この Mac)はリモートのタブを巻き込まないまま', () => {
		const ws = newTmuxTab(withDoc(), 'a', 'work').workspace;
		expect(tmuxTabs.renameTmuxTabs(ws, 'a', 'b')).toBe(ws);
	});
});
