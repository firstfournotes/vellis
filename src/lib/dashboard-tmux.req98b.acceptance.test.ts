/**
 * 要件98 ステージ2 の受け入れテスト — Dashboard の SSH のマシンの定数と純関数(docs/requirements/req-98.md 契約11〜15 /
 * AC-98-7・AC-98-8・AC-98-9。unit プロジェクト)。
 *
 * 部品の配線は `src/components/Dashboard.req98-remote.wiring.test.ts`、シートは `src/components/agents/MachinesSheet.req98.wiring.test.ts`、
 * ページの配線は `src/lib/dashboard-tmux-remote.page-wiring.acceptance.test.ts`、Rust は `src-tauri/tests/acceptance_req98b.rs`。
 *
 * **実装の前に赤になる理由**: `$lib/dashboard-tmux` に下の定数と関数が無い(import した値が undefined)。
 *
 * ## implementer への契約(test-writer 決定 2026-12-10)
 * ```ts
 * // src/lib/dashboard-tmux.ts
 * export const REMOTE_TMUX_REFRESH_INTERVAL_MS = 10_000;       // マシンごとの取り直しの間隔(契約13。要件94 の REMOTE_POLL_INTERVAL_SHOWN と同じ 10 秒)
 * export const REMOTE_TMUX_NOT_INSTALLED_MESSAGE = 'tmux is not installed on this machine.';   // Rust の同名の定数と同じ綴り
 * export const ADD_SSH_MACHINE_LABEL = 'Add SSH Machine…';     // 区画の見出しのボタン(契約11)
 * export const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';  // File ▸ SSH Machines… の知らせ(Rust の menu.rs と同じ綴り)
 * export function dashboardRemoteTmuxRoots(
 *   bookmarks: readonly { uri: string; kind: 'folder' | 'file' }[], history: readonly string[], host: string
 * ): string[];                                                 // そのマシンの「知っているルート」= tmux_list の roots(契約12)
 * export function sshMachineHomeUri(host: string, home: string | null): string;   // マシンの見出しで開く URI(契約15)
 * ```
 * - `dashboardRemoteTmuxRoots`: ステージ1 の `dashboardTmuxRoots` と同じ並び(Bookmarks のフォルダ → 履歴の全部)・同じ重複の消し方
 *   (`normalizeBookmarkUri` で同じものは先の書き方)で、`ssh://<host>/` で始まるものだけ(authority が host と字面で等しい)
 * - `sshMachineHomeUri`: リモートの home を知っていれば `ssh://<host><home>`、知らなければ `ssh://<host>/~`(契約15 の字面)
 * - 見出しの 1 行は要件94 の `machineNote`(`$lib/agents/snapshot`)をそのまま使う(`Can't connect · as of HH:MM`)。マシンの見出しの
 *   小さな `ssh` も要件94 の `SSH_BADGE`。ここでは新しく定義しない(重ねて定義しないことはページ配線の走査で見る)
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - マシンの見出しで開くのは、`tmux_list` の答えの `home`(リモートの $HOME)を知っていれば `ssh://<host><home>`。ssh の root を開く
 *   道(`set_root` → ssh のファイルシステム)は `/~` を展開しないので、契約15 の `ssh://<host>/~` をそのまま開くと開けない。知らない
 *   (まだ一度も読めていない)ときだけ契約15 の字面 `ssh://<host>/~` を渡す
 * - 知っているルートの authority は字面で比べる(`alice@work` と `work`・`work:2222` と `work` は別のマシンとして扱う。登録の一覧も字面)
 */
import { describe, expect, test } from 'vitest';
import * as dashboardTmux from './dashboard-tmux';
import { CANT_CONNECT_NOTE, SSH_BADGE, machineNote } from './agents/snapshot';

type RootsFn = (bookmarks: readonly { uri: string; kind: 'folder' | 'file' }[], history: readonly string[], host: string) => string[];
type HomeFn = (host: string, home: string | null) => string;

const mod = dashboardTmux as unknown as Record<string, unknown>;
const roots = (...args: Parameters<RootsFn>) => {
	expect(typeof mod.dashboardRemoteTmuxRoots, 'dashboard-tmux.ts exports dashboardRemoteTmuxRoots').toBe('function');
	return (mod.dashboardRemoteTmuxRoots as RootsFn)(...args);
};
const homeUri = (...args: Parameters<HomeFn>) => {
	expect(typeof mod.sshMachineHomeUri, 'dashboard-tmux.ts exports sshMachineHomeUri').toBe('function');
	return (mod.sshMachineHomeUri as HomeFn)(...args);
};

describe('契約11・13: 定数', () => {
	test('取り直しは 10 秒ごと(この Mac の 2 秒とは別)', () => {
		expect(mod.REMOTE_TMUX_REFRESH_INTERVAL_MS).toBe(10_000);
	});

	test('tmux が無いマシンの 1 行・見出しのボタン・File の知らせ', () => {
		expect(mod.REMOTE_TMUX_NOT_INSTALLED_MESSAGE).toBe('tmux is not installed on this machine.');
		expect(mod.ADD_SSH_MACHINE_LABEL).toBe('Add SSH Machine…');
		expect(mod.MENU_SSH_MACHINES_EVENT).toBe('menu_ssh_machines');
	});

	test('見出しの ssh と失敗の 1 行は要件94 のものを使う(文言をそろえる)', () => {
		expect(SSH_BADGE).toBe('ssh');
		const asOf = new Date(2026, 11, 10, 9, 5).getTime();
		expect(machineNote({ phase: { kind: 'cant_connect', reason: 'Connection timed out.' }, stale: true, as_of_ms: asOf })).toBe(
			`${CANT_CONNECT_NOTE} · as of 09:05`
		);
	});
});

const WORK_APP = 'ssh://work/srv/app';
const WORK_HOME = 'ssh://work/home/me';
const NAS = 'ssh://alice@nas:2222/home/alice/notes';
const LOCAL = 'file:///Users/x/aurora';

describe('契約12: そのマシンの知っているルート(ssh:// の Bookmarks のフォルダ → Recent Folders)', () => {
	test('そのマシンの ssh:// だけ。Bookmarks のフォルダが先・履歴が後・ファイルの Bookmark は入らない', () => {
		const got = roots(
			[
				{ uri: WORK_HOME, kind: 'folder' },
				{ uri: 'ssh://work/home/me/plan.md', kind: 'file' },
				{ uri: LOCAL, kind: 'folder' },
				{ uri: NAS, kind: 'folder' },
			],
			[WORK_APP, LOCAL, 'ssh://other/srv/app', WORK_HOME],
			'work'
		);
		expect(got).toEqual([WORK_HOME, WORK_APP]);
	});

	test('authority は字面で比べる(alice@work・work:2222・workshop は work ではない)', () => {
		const history = ['ssh://alice@work/a', 'ssh://work:2222/b', 'ssh://workshop/c', 'ssh://work/d', 'ssh://work'];
		expect(roots([], history, 'work')).toEqual(['ssh://work/d']);
		expect(roots([], history, 'alice@work')).toEqual(['ssh://alice@work/a']);
		expect(roots([{ uri: NAS, kind: 'folder' }], [], 'alice@nas:2222')).toEqual([NAS]);
	});

	test('normalizeBookmarkUri で同じものは先の書き方だけ・履歴は全部', () => {
		expect(roots([{ uri: `${WORK_APP}/`, kind: 'folder' }], [WORK_APP, WORK_HOME, WORK_HOME], 'work')).toEqual([`${WORK_APP}/`, WORK_HOME]);
		const history = Array.from({ length: 14 }, (_, i) => `ssh://work/srv/f${i}`);
		expect(roots([], history, 'work')).toEqual(history);
	});

	test('何も無ければ空・入力を書き換えない', () => {
		expect(roots([], [], 'work')).toEqual([]);
		const bookmarks = Object.freeze([Object.freeze({ uri: WORK_HOME, kind: 'folder' as const })]);
		const history = Object.freeze([WORK_APP]);
		expect(roots(bookmarks, history, 'work')).toEqual([WORK_HOME, WORK_APP]);
	});
});

describe('契約15: マシンの見出しで開く URI', () => {
	test('home を知っていれば ssh://<host><home>', () => {
		expect(homeUri('work', '/home/me')).toBe('ssh://work/home/me');
		expect(homeUri('alice@nas:2222', '/Users/alice')).toBe('ssh://alice@nas:2222/Users/alice');
	});

	test('知らなければ ssh://<host>/~', () => {
		expect(homeUri('work', null)).toBe('ssh://work/~');
		expect(homeUri('alice@nas:2222', null)).toBe('ssh://alice@nas:2222/~');
	});
});
