/**
 * @vitest-environment node
 *
 * 要件120 の受け入れテスト — 契約1 ③ の続き(2026-12-20 周回5。フロントの純関数の側)。Rust の側は
 * src-tauri/tests/acceptance_req120_review3.rs、部品の配線は src/components/TerminalView.remote-drop-route.wiring.test.ts。
 *
 * 手元の窓のふつうのターミナルのタブで前面が `ssh -p 2222 dev`、かつ `dev` が登録のホストでもあるとき、Rust には行き先 `dev` しか
 * 届かず、② の tmux のタブ(host=dev)と見分けられない。ページが行き先を ①②③ のどれから取ったか(remoteDropHost の決め方)を
 * IPC のヘッダーで渡し、Rust はそれで「分からない ssh の断りを外してよいか」を決める。
 *
 * ## 実装への契約(test-writer 2026-12-20 周回5。implementer はこれに従う)
 * ```ts
 * // src/lib/terminal-remote-drop.ts に足す
 * export const DROP_ROUTE_HEADER = 'vellis-drop-route';     // Rust の DROP_ROUTE_HEADER と同じ(小文字)
 * export type DropRoute = 'root' | 'tmux' | 'ssh';          // ① ssh の root の窓のふつうのタブ ② host のある tmux のタブ ③ 前面の ssh
 * /// remoteDropHost(t) が行き先を取ったところ。remoteDropHost(t) が null のときだけ null(決め方は remoteDropHost と同じ)。
 * export function remoteDropRoute(t: DropTerminal): DropRoute | null;
 * /// invoke の 3 つ目の引数: { headers: { [DROP_ROUTE_HEADER]: route } }(ほかの欄は無い)。
 * export function dropRouteOptions(route: DropRoute): { headers: Record<string, string> };
 * ```
 * - remoteDropHost・RemoteDropHost・encodeDropRequest・sendDroppedFiles・sendLocalPaths の形は今のまま(既存のテストが固定)
 *
 * ## 赤の源
 * DROP_ROUTE_HEADER・remoteDropRoute・dropRouteOptions が無い(undefined)ので、どのケースも赤。
 */
import { describe, expect, test } from 'vitest';

import * as drop from './terminal-remote-drop';
import { remoteDropHost, type DropTerminal } from './terminal-remote-drop';

type Route = 'root' | 'tmux' | 'ssh';
const api = drop as unknown as {
	DROP_ROUTE_HEADER: string;
	remoteDropRoute: (t: DropTerminal) => Route | null;
	dropRouteOptions: (route: Route) => { headers: Record<string, string> };
};

const SSH_ROOT = 'ssh://alice@devbox:2222/home/alice/proj';
const LOCAL_ROOT = 'file:///Users/a/proj';

describe('契約1 どのタブから行き先を取ったか(remoteDropRoute)', () => {
	test('DROP_ROUTE_HEADER = "vellis-drop-route"(Rust と同じ)', () => {
		expect(api.DROP_ROUTE_HEADER).toBe('vellis-drop-route');
	});

	test('依頼の場面: 手元の窓のふつうのタブで前面が ssh(dev)→ ssh。dev が登録にあっても tmux にはしない', () => {
		const plain: DropTerminal = { kind: 'terminal', rootUri: LOCAL_ROOT, sshHost: { host: 'dev', user: null } };
		expect(api.remoteDropRoute(plain)).toBe('ssh');
		expect(remoteDropHost(plain)?.target, 'the target is the same `dev` as a tmux tab of the registered dev').toBe('dev');
		const tmux: DropTerminal = { kind: 'tmux', rootUri: LOCAL_ROOT, tmuxHost: 'dev' };
		expect(api.remoteDropRoute(tmux)).toBe('tmux');
		expect(remoteDropHost(tmux)?.target).toBe('dev');
	});

	test('① ssh の root の窓のふつうのタブ → root(前面の ssh があっても)', () => {
		expect(api.remoteDropRoute({ kind: 'terminal', rootUri: SSH_ROOT })).toBe('root');
		expect(api.remoteDropRoute({ kind: 'terminal', rootUri: SSH_ROOT, sshHost: { host: 'other', user: null } })).toBe('root');
		expect(api.remoteDropRoute({ kind: 'terminal', rootUri: 'ssh://devbox/srv/notes' })).toBe('root');
	});

	test('② host のある tmux のタブ → tmux(ssh の root の窓でも)', () => {
		expect(api.remoteDropRoute({ kind: 'tmux', tmuxHost: 'bob@ci:22', rootUri: LOCAL_ROOT })).toBe('tmux');
		expect(api.remoteDropRoute({ kind: 'tmux', tmuxHost: 'build-1', rootUri: SSH_ROOT })).toBe('tmux');
	});

	test('③ 手元の窓のふつうのタブの前面の ssh → ssh(user 付きも)', () => {
		expect(api.remoteDropRoute({ kind: 'terminal', rootUri: LOCAL_ROOT, sshHost: { host: 'work', user: 'carol' } })).toBe('ssh');
		expect(api.remoteDropRoute({ kind: 'terminal', sshHost: { host: 'mybox', user: null } })).toBe('ssh');
	});

	test('root が行き先にならない ssh の形(危ない名前)で前面の ssh があれば、remoteDropHost と同じく ③ → ssh', () => {
		const t: DropTerminal = { kind: 'terminal', rootUri: 'ssh://-oProxyCommand=x/home', sshHost: { host: 'mybox', user: null } };
		expect(remoteDropHost(t)?.target).toBe('mybox');
		expect(api.remoteDropRoute(t)).toBe('ssh');
	});

	test('手元のターミナル・host の無い tmux・claude-attach・行き先にならない名前 → null(remoteDropHost が null のときだけ)', () => {
		const cases: DropTerminal[] = [
			{ kind: 'terminal', rootUri: LOCAL_ROOT },
			{ kind: 'terminal', rootUri: LOCAL_ROOT, sshHost: null },
			{ kind: 'tmux', rootUri: LOCAL_ROOT },
			{ kind: 'tmux', rootUri: SSH_ROOT, tmuxHost: '' },
			{ kind: 'tmux', rootUri: LOCAL_ROOT, tmuxHost: '-oProxyCommand=x' },
			{ kind: 'claude-attach', rootUri: SSH_ROOT, sshHost: { host: 'dev', user: null } },
			{ kind: 'terminal', rootUri: 'ssh://-x/home' },
			{ kind: 'terminal', rootUri: LOCAL_ROOT, sshHost: { host: '-oProxyCommand=x', user: null } }
		];
		for (const t of cases) {
			expect(remoteDropHost(t), JSON.stringify(t)).toBeNull();
			expect(api.remoteDropRoute(t), JSON.stringify(t)).toBeNull();
		}
	});

	test('dropRouteOptions(route) = { headers: { "vellis-drop-route": route } }(ほかの欄は無い)', () => {
		for (const route of ['root', 'tmux', 'ssh'] as const) {
			expect(api.dropRouteOptions(route)).toEqual({ headers: { 'vellis-drop-route': route } });
		}
	});
});
