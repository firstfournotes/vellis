/**
 * 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 1)の受け入れテスト — 手元の tmux のタブへの落とし込み(純関数・unit プロジェクト)。
 * 正本= docs/requirements/req-120.md 契約1(① ssh の root ② tmux.host ③ 前面の ssh)・契約10、docs/requirements/req-111.md 契約9・11(m)。
 * 部品の配線は src/components/TerminalView.remote-drop-req111.wiring.test.ts、Rust の確かめは src-tauri/tests/acceptance_req111e.rs。
 *
 * 要件111 契約9 で、手元の窓で作るターミナルはすべて host の無い tmux のタブになった。選んでいるペインの前面が ssh なら、見出しは
 * `<名前> · ssh: <ホスト>`(契約11)で、落としたファイルも要件120 契約1 の ③ と同じにそのホストへ送る。
 *
 * ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
 * - `remoteDropHost({ kind: 'tmux', tmuxHost: undefined, sshHost })` は sshHost の行き先(ふつうのタブの ③ と同じ作り)。`remoteDropRoute` は 'ssh'
 * - 窓の root が ssh:// でも、host の無い tmux はこの Mac で動くので root のホストにはしない
 * - host を持つ tmux のタブ(別のマシン)は sshHost があっても今のまま(行き先= host・印= 'tmux')
 * - 要件120 の既存のテストは変えない(sshHost の無い host なしの tmux は null のまま)
 *
 * ## 赤の源
 * 今の remoteDropHost は host の無い tmux をいつも null にする。1 つ目の describe が赤。2 つ目は最初から緑の見張り。
 */
import { describe, expect, test } from 'vitest';

import { remoteDropHost, remoteDropRoute, type DropTerminal } from './terminal-remote-drop';

const LOCAL_ROOT = 'file:///Users/a/proj';
const SSH_ROOT = 'ssh://alice@devbox:2222/home/alice/proj';

describe('要件120 契約1 ③ を手元の tmux のタブに: 選んでいるペインの前面の ssh', () => {
	test('host の無い tmux + sshHost → その行き先・印は ssh(ふつうのタブの ③ と同じ答え)', () => {
		for (const sshHost of [
			{ host: 'mini', user: null },
			{ host: 'work', user: 'carol' }
		]) {
			const tab: DropTerminal = { kind: 'tmux', rootUri: LOCAL_ROOT, sshHost };
			expect(remoteDropHost(tab), JSON.stringify(sshHost)).toEqual(remoteDropHost({ kind: 'terminal', rootUri: LOCAL_ROOT, sshHost }));
			expect(remoteDropHost(tab)?.target).toBe(sshHost.user ? `${sshHost.user}@${sshHost.host}` : sshHost.host);
			expect(remoteDropRoute(tab)).toBe('ssh');
		}
	});

	test('窓の root が ssh:// でも、host の無い tmux はこの Mac のもの: root でなく前面の ssh へ・印は ssh', () => {
		const tab: DropTerminal = { kind: 'tmux', rootUri: SSH_ROOT, sshHost: { host: 'mini', user: null } };
		expect(remoteDropHost(tab)?.target).toBe('mini');
		expect(remoteDropRoute(tab)).toBe('ssh');
	});
});

describe('変えないこと', () => {
	test('前面が ssh でない host の無い tmux → 手元(null)', () => {
		for (const sshHost of [null, undefined]) {
			for (const rootUri of [LOCAL_ROOT, SSH_ROOT]) {
				expect(remoteDropHost({ kind: 'tmux', rootUri, sshHost })).toBeNull();
				expect(remoteDropRoute({ kind: 'tmux', rootUri, sshHost })).toBeNull();
			}
		}
	});

	test('行き先にならない名前(ssh のオプションに読めるもの)→ null', () => {
		const tab: DropTerminal = { kind: 'tmux', rootUri: LOCAL_ROOT, sshHost: { host: '-oProxyCommand=x', user: null } };
		expect(remoteDropHost(tab)).toBeNull();
		expect(remoteDropRoute(tab)).toBeNull();
	});

	test('host を持つ tmux(別のマシン)は sshHost があっても host へ・印は tmux。host が行き先にならなければ sshHost へは移らない', () => {
		const sshHost = { host: 'other', user: null };
		expect(remoteDropHost({ kind: 'tmux', tmuxHost: 'bob@ci:22', rootUri: LOCAL_ROOT, sshHost })?.target).toBe('bob@ci:22');
		expect(remoteDropRoute({ kind: 'tmux', tmuxHost: 'bob@ci:22', rootUri: LOCAL_ROOT, sshHost })).toBe('tmux');
		expect(remoteDropHost({ kind: 'tmux', tmuxHost: '-oProxyCommand=x', rootUri: LOCAL_ROOT, sshHost })).toBeNull();
	});
});
