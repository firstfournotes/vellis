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
 * ## 要件129 で改めた(2026-12-22・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1〜3)
 * Dashboard の区画 TMUX を外したので、区画だけが使う `REMOTE_TMUX_REFRESH_INTERVAL_MS`・`ADD_SSH_MACHINE_LABEL`・
 * `dashboardRemoteTmuxRoots`・`sshMachineHomeUri` と、見出しの文言(要件94 の `SSH_BADGE`・`machineNote`)の試験を外した。
 * 前= 取り直しは 10 秒・見出しのボタンは Add SSH Machine…・知っているルートの並び・見出しで開く URI・後= どれも無い
 * (`$lib/dashboard-tmux` から外れたことは `req129.page-wiring.acceptance.test.ts` が固定する)。tmux のパネル(`TmuxPanel.svelte`)と
 * リモートのタブ(`layout/tmux-tabs.ts`)が使う `REMOTE_TMUX_NOT_INSTALLED_MESSAGE` と、File ▸ SSH Machines… の
 * `MENU_SSH_MACHINES_EVENT` は残すので、その 2 つの綴りの試験は残す。
 *
 * ## 判断の記録(test-writer 2026-12-10)
 * - マシンの見出しで開くのは、`tmux_list` の答えの `home`(リモートの $HOME)を知っていれば `ssh://<host><home>`。ssh の root を開く
 *   道(`set_root` → ssh のファイルシステム)は `/~` を展開しないので、契約15 の `ssh://<host>/~` をそのまま開くと開けない。知らない
 *   (まだ一度も読めていない)ときだけ契約15 の字面 `ssh://<host>/~` を渡す
 * - 知っているルートの authority は字面で比べる(`alice@work` と `work`・`work:2222` と `work` は別のマシンとして扱う。登録の一覧も字面)
 */
import { describe, expect, test } from 'vitest';
import * as dashboardTmux from './dashboard-tmux';

const mod = dashboardTmux as unknown as Record<string, unknown>;

describe('契約11・13: 定数(要件129 の後も残すもの)', () => {
	test('tmux が無いマシンの 1 行・File の知らせ', () => {
		expect(mod.REMOTE_TMUX_NOT_INSTALLED_MESSAGE).toBe('tmux is not installed on this machine.');
		expect(mod.MENU_SSH_MACHINES_EVENT).toBe('menu_ssh_machines');
	});
});
