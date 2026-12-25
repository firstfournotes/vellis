/**
 * 要件111 ステージ2 の後戻りの受け入れテスト — 行き先を ①②③ のどれから取ったか(純関数・unit プロジェクト)。
 * 正本= docs/requirements/req-120.md 契約1(① ssh の root の窓のターミナルへは root のホストに送る)・docs/requirements/req-111.md 契約19
 * (ssh の root の窓のターミナルは、接続先の tmux のタブになった)。
 * 部品の側は src/components/TerminalView.remote-drop-route.wiring.test.ts の「要件111 契約19」の describe。
 *
 * ## 場面
 * 契約19 で、ssh の root の窓のターミナルは host=root のホストの tmux のタブになった。経路が `tmux` になるので、Rust の
 * `drop_route_scope` は登録のマシンだけを数え、窓の root を数えない。root のホストが未登録で、窓の中に同じ名前への
 * オプション付きの ssh(`ssh -p … dev` など)があると、`Cannot tell which host to send to.` と断られる(契約19 の前は経路 `root` で通っていた)。
 *
 * ## 実装への契約(test-writer 2026-12-23)
 * - `remoteDropRoute`: host のある tmux のタブで、`tmuxHost` が窓の root のホスト(`sshRootTarget(rootUri)`)と同じ文字なら `root`。
 *   違えば(ユーザー・ポート・大文字と小文字の違いも)`tmux` のまま。Rust の `of_root_or_registered` も書いたままの文字で比べる
 * - `remoteDropHost` の答え・host の無い tmux のタブ・ふつうのタブ・claude-attach は変えない。Rust も変えない(経路 `root` で root のホストを
 *   通すことは src-tauri/tests/acceptance_req120_review3.rs が固定している)
 *
 * ## 赤の源
 * 今の remoteDropRoute は、host のある tmux のタブをいつも `tmux` にする。1 つ目の describe が赤。残りは最初から緑の見張り。
 */
import { describe, expect, test } from 'vitest';
import { remoteDropHost, remoteDropRoute, type DropTerminal } from './terminal-remote-drop';

const LOCAL_ROOT = 'file:///Users/a/proj';

describe('要件111 契約19: ssh の root と同じホストの tmux のタブは、① の root から取ったものとして送る', () => {
	test.each([
		['dev', 'ssh://dev/home/a/proj'],
		['alice@dev', 'ssh://alice@dev/home/a/proj'],
		['dev:2222', 'ssh://dev:2222/home/a/proj'],
		['alice@devbox:2222', 'ssh://alice@devbox:2222/home/a/proj'],
		['dev', 'ssh://dev/']
	])('tmuxHost=%s・root=%s → root', (tmuxHost, rootUri) => {
		expect(remoteDropRoute({ kind: 'tmux', tmuxHost, rootUri })).toBe('root');
	});

	test('前面の ssh の行き先が別にあっても root(行き先は tmux のタブの host のまま)', () => {
		const tab: DropTerminal = { kind: 'tmux', tmuxHost: 'dev', rootUri: 'ssh://dev/home/a/proj', sshHost: { host: 'other', user: null } };
		expect(remoteDropRoute(tab)).toBe('root');
		expect(remoteDropHost(tab)?.target).toBe('dev');
	});
});

describe('root と違うホストの tmux のタブは tmux のまま(登録のマシンとして数える)', () => {
	test.each([
		['別のホスト', 'build-1', 'ssh://dev/home/a/proj'],
		['root の名前で始まる別のホスト', 'dev2', 'ssh://dev/home/a/proj'],
		['root の名前の前半だけ', 'dev', 'ssh://dev2/home/a/proj'],
		['タブだけにユーザー', 'alice@dev', 'ssh://dev/home/a/proj'],
		['root だけにユーザー', 'dev', 'ssh://alice@dev/home/a/proj'],
		['別のユーザー', 'bob@dev', 'ssh://alice@dev/home/a/proj'],
		['タブだけにポート', 'dev:2222', 'ssh://dev/home/a/proj'],
		['root だけにポート', 'dev', 'ssh://dev:2222/home/a/proj'],
		['別のポート', 'dev:22', 'ssh://dev:2222/home/a/proj'],
		['大文字と小文字(同じ文字ではない)', 'Dev', 'ssh://dev/home/a/proj'],
		['root のパスの中にだけ同じ名前', 'proj', 'ssh://dev/proj']
	])('%s: tmuxHost=%s・root=%s → tmux', (_what, tmuxHost, rootUri) => {
		expect(remoteDropRoute({ kind: 'tmux', tmuxHost, rootUri })).toBe('tmux');
	});

	test('手元の root・root 無し → tmux', () => {
		for (const rootUri of [LOCAL_ROOT, 'file:///dev/proj', '', null, undefined]) {
			expect(remoteDropRoute({ kind: 'tmux', tmuxHost: 'dev', rootUri }), String(rootUri)).toBe('tmux');
		}
	});
});

describe('ほかは今のまま', () => {
	test('remoteDropHost の答えは root と同じホストでも違うホストでも tmux のタブの host', () => {
		const expected = { target: 'alice@devbox:2222', label: 'devbox', user: 'alice', host: 'devbox', port: 2222 };
		for (const rootUri of ['ssh://alice@devbox:2222/home/a/proj', 'ssh://devbox/home/a/proj', 'ssh://build-1/srv', LOCAL_ROOT, null]) {
			expect(remoteDropHost({ kind: 'tmux', tmuxHost: 'alice@devbox:2222', rootUri }), String(rootUri)).toEqual(expected);
		}
	});

	test('行き先にならない host は、root と同じ文字でも null', () => {
		const tab: DropTerminal = { kind: 'tmux', tmuxHost: '-oProxyCommand=x', rootUri: 'ssh://-oProxyCommand=x/srv' };
		expect(remoteDropHost(tab)).toBeNull();
		expect(remoteDropRoute(tab)).toBeNull();
	});

	test('手元の tmux のタブ(host 無し)で前面の ssh が root と同じホスト → ③ の ssh(root にしない)', () => {
		const tab: DropTerminal = { kind: 'tmux', rootUri: 'ssh://dev/home/a/proj', sshHost: { host: 'dev', user: null } };
		expect(remoteDropHost(tab)?.target).toBe('dev');
		expect(remoteDropRoute(tab)).toBe('ssh');
		expect(remoteDropRoute({ ...tab, sshHost: null })).toBeNull();
	});

	test('ふつうのタブと claude-attach', () => {
		expect(remoteDropRoute({ kind: 'terminal', rootUri: 'ssh://dev/home/a/proj' })).toBe('root');
		expect(remoteDropRoute({ kind: 'terminal', rootUri: LOCAL_ROOT, sshHost: { host: 'dev', user: null } })).toBe('ssh');
		expect(remoteDropRoute({ kind: 'claude-attach', rootUri: 'ssh://dev/home/a/proj' })).toBeNull();
	});
});
