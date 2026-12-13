/**
 * 要件107 の受け入れテスト(docs/requirements/req-107.md)— AC-107-3 タブの名前(契約2 の 1・2・3。unit プロジェクト)
 *
 * ターミナルのタブで ssh が前面に動いている間、タブの名前を `ssh: <ホスト>`・マウスを乗せたときの説明を `ssh: <利用者>@<ホスト>`
 * (利用者を打っていなければ `ssh: <ホスト>`)にする。ssh が終われば `Terminal` に戻る。tmux のタブ・文書のタブ・ほかのタブは
 * 今のまま。
 *
 * ## 確定契約(implementer はこれに従う=オーケストレーターの確定 2026-12-12)
 *
 * ```ts
 * // --- src/lib/layout/tab-label.ts ---
 * import type { SshHost } from './ssh-title';
 * // 2 番目の引数(省略できる)=タブの id → ホスト(ページが ssh-title.ts の sshHostsByTab で作る)。
 * // kind が 'terminal' のタブで sshHosts にあれば title = sshTabTitle(h)・tooltip = sshTabTooltip(h)・hint = null。
 * // それ以外のタブ(tmux・文書・空・Web など)は sshHosts に入っていても今のまま。
 * export function tabLabels(tabs: readonly Tab[], sshHosts?: Readonly<Record<TabId, SshHost>>): Record<TabId, TabLabel>;
 * ```
 * `TERMINAL_TAB_TITLE` は `Terminal` のまま(terminal-tab.acceptance.test.ts は書き換えない)。
 */
import { describe, expect, test } from 'vitest';
import type { Tab, TabId } from './tabs';
import { tabLabels } from './tab-label';
import { TERMINAL_TAB_TITLE } from './tab-content';
import type { SshHost } from './ssh-title';

let n = 0;
const nextId = (): TabId => `t${++n}`;
const terminalTab = (): Tab => ({ id: nextId(), content: { kind: 'terminal' } });
const docTab = (uri: string): Tab => ({ id: nextId(), content: { kind: 'document', uri } });
const tmuxTab = (session: string): Tab => ({ id: nextId(), content: { kind: 'tmux', session } });
const emptyTab = (): Tab => ({ id: nextId(), content: { kind: 'empty' } });
const host = (name: string, user: string | null = null): SshHost => ({ host: name, user });

describe('AC-107-3 契約2 の 1・2: ssh が前面のターミナルのタブは `ssh: <ホスト>`・説明は `ssh: <利用者>@<ホスト>`', () => {
	test('利用者があれば説明は `ssh: alice@mini`。区別の hint は付けない', () => {
		const t = terminalTab();
		const labels = tabLabels([t], { [t.id]: host('mini', 'alice') });
		expect(labels[t.id]).toEqual({ title: 'ssh: mini', hint: null, tooltip: 'ssh: alice@mini' });
	});

	test('利用者を打っていなければ説明は `ssh: mini`', () => {
		const t = terminalTab();
		const labels = tabLabels([t], { [t.id]: host('mini') });
		expect(labels[t.id]).toEqual({ title: 'ssh: mini', hint: null, tooltip: 'ssh: mini' });
	});

	test('ssh でないターミナルのタブは `Terminal` のまま(2 番目の引数を省いても・空でも・ほかのタブだけ入っていても)', () => {
		const a = terminalTab();
		const b = terminalTab();
		const plain = { title: TERMINAL_TAB_TITLE, hint: null, tooltip: null };
		expect(TERMINAL_TAB_TITLE).toBe('Terminal');
		expect(tabLabels([a, b])[a.id]).toEqual(plain);
		expect(tabLabels([a, b], {})[a.id]).toEqual(plain);
		const labels = tabLabels([a, b], { [b.id]: host('mini') });
		expect(labels[a.id]).toEqual(plain);
		expect(labels[b.id].title).toBe('ssh: mini');
	});

	test('ssh が終われば(ホストが無くなれば)`Terminal` に戻る', () => {
		const t = terminalTab();
		expect(tabLabels([t], { [t.id]: host('mini', 'alice') })[t.id].title).toBe('ssh: mini');
		expect(tabLabels([t], {})[t.id]).toEqual({ title: 'Terminal', hint: null, tooltip: null });
	});

	test('同じホストの ssh のタブが 2 つあっても hint は付けない(区別の hint は文書だけ)', () => {
		const a = terminalTab();
		const b = terminalTab();
		const labels = tabLabels([a, b], { [a.id]: host('mini'), [b.id]: host('mini', 'bob') });
		expect(labels[a.id]).toEqual({ title: 'ssh: mini', hint: null, tooltip: 'ssh: mini' });
		expect(labels[b.id]).toEqual({ title: 'ssh: mini', hint: null, tooltip: 'ssh: bob@mini' });
	});
});

describe('AC-107-3 契約2 の 3・契約5 の 1: tmux のタブ・文書のタブ・ほかのタブは変わらない', () => {
	test('sshHosts に入っていても、ターミナルでないタブの見出しは今のまま', () => {
		const tmux = tmuxTab('work');
		const doc = docTab('file:///p/docs/index.md');
		const empty = emptyTab();
		const tabs = [tmux, doc, empty];
		const before = tabLabels(tabs);
		const after = tabLabels(tabs, { [tmux.id]: host('mini'), [doc.id]: host('mini'), [empty.id]: host('mini') });
		expect(after).toEqual(before);
		expect(after[tmux.id].title).toBe('tmux: work');
		expect(after[doc.id].title).toBe('index.md');
	});

	test('文書の区別の hint は sshHosts があっても今のまま', () => {
		const a = docTab('file:///p/docs/index.md');
		const b = docTab('file:///p/src/index.md');
		const t = terminalTab();
		const before = tabLabels([a, b, t]);
		const after = tabLabels([a, b, t], { [t.id]: host('mini') });
		expect(after[a.id]).toEqual(before[a.id]);
		expect(after[b.id]).toEqual(before[b.id]);
		expect(after[a.id].hint).toBe('docs');
		expect(after[b.id].hint).toBe('src');
		expect(after[t.id].title).toBe('ssh: mini');
	});
});
