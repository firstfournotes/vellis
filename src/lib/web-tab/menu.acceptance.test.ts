/**
 * 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — メニューの事象と灰色の判定
 * (docs/requirements/req-93.md・2026-12-03。unit プロジェクト)
 *
 * 見る AC: **AC-93-10** の TS の側(契約2 の 1・2・契約7 の 3)。Rust の menu.rs の項目の並び・const・灰色の適用は
 * src-tauri/tests/acceptance_req93b.rs。ここは「窓が Rust へ報告する値」(tab-state.ts と同じ流儀)を純関数で固定する。
 *
 * ## 実装が満たす口(test-writer 決定 2026-12-03)
 *
 * ```ts
 * // --- 新規 src/lib/web-tab/menu.ts(純関数 + 報告)---
 * /** Rust → 前面の窓。menu.rs の同名の const と同じ綴り。 *\/
 * export const MENU_OPEN_REPOSITORY_ON_WEB_EVENT = 'menu_open_repository_on_web';
 * export const MENU_OPEN_FILE_ON_WEB_EVENT = 'menu_open_file_on_web';
 * export const MENU_OPEN_URL_EVENT = 'menu_open_url';
 * /** 窓 → Rust。menu.rs の WEB_MENU_STATE_EVENT と同じ綴り。 *\/
 * export const WEB_MENU_STATE_EVENT = 'web_menu_state';
 * export type WebHost = 'github' | 'gitlab' | 'unknown';
 * /** root のリポジトリ(Rust の web_tab_repository の答え)。webUrl=remote の Web の URL(最上位のページ)・top=作業木の最上位(アプリの URI。file://…)。 *\/
 * export interface WebRepository { webUrl: string; host: WebHost; top: string }
 * /** Rust の menu.rs の struct WebMenuState と同じ欄(snake_case)。 *\/
 * export interface WebMenuState { label: string; open_repository_on_web: boolean; open_file_on_web: boolean; find_replace: boolean; find_in_folder: boolean }
 * /** 契約2 の 2: 表のタブが文書で、その URI が repo.top の中(file://)で、ホストがファイル単位の URL を作れる(unknown でない)。 *\/
 * export function canOpenFileOnWeb(ws: Workspace, repo: WebRepository | null): boolean;
 * /** 契約2 の 1・2・契約7 の 3。open_repository_on_web = repo !== null(unknown のホストでも最上位のページは開ける)。
 *  *  find_replace / find_in_folder = 表のタブが web でない。 *\/
 * export function webMenuState(ws: Workspace, repo: WebRepository | null, label: string): WebMenuState;
 * /** 今の窓から Rust へ(getCurrentWindow().emit(WEB_MENU_STATE_EVENT, state))。 *\/
 * export async function announceWebMenuState(state: WebMenuState): Promise<void>;
 * ```
 *
 * ## 判断の記録(test-writer 2026-12-03)
 * - 報告は tab_state と**別の事象** `web_menu_state` にした(tab_state の形を固定する既存テストを書き換えずに済む)
 * - Print は既存の `set_print_available`(Web のタブが表なら文書が無い=`isPrintAvailable(null, …)` が false)で灰色になるので、
 *   この報告には入れない(src/lib/web-tab/page-wiring.acceptance.test.ts で固定)
 * - ssh の root(repo の top が ssh://)は段階1 では repo そのものが null(契約12=段階2)。ここでは「top が file:// でない → 開けない」も固定する
 * - top の中の判定は URI の区切り単位(`file:///Users/x/repo2/a.md` は `file:///Users/x/repo` の中ではない)
 */
import { describe, expect, test } from 'vitest';
import { emptyWorkspace, newTerminalTab, newWebTab, openDocument, type Workspace } from '$lib/layout/tabs';
import {
	MENU_OPEN_FILE_ON_WEB_EVENT,
	MENU_OPEN_REPOSITORY_ON_WEB_EVENT,
	MENU_OPEN_URL_EVENT,
	WEB_MENU_STATE_EVENT,
	canOpenFileOnWeb,
	webMenuState,
	type WebRepository
} from './menu';

const github: WebRepository = { webUrl: 'https://github.com/o/r', host: 'github', top: 'file:///Users/x/repo' };
const gitlab: WebRepository = { webUrl: 'https://gitlab.example.co.jp/g/sub/r', host: 'gitlab', top: 'file:///Users/x/repo' };
const gitea: WebRepository = { webUrl: 'https://gitea.example.com/o/r', host: 'unknown', top: 'file:///Users/x/repo' };
const sshRepo: WebRepository = { webUrl: 'https://github.com/o/r', host: 'github', top: 'ssh://alice@host:22/srv/repo' };

const ctx = { isDirty: () => false };

function withDocument(uri: string): Workspace {
	return openDocument(emptyWorkspace(), uri, 'replace', ctx).workspace;
}

describe('AC-93-10 事象の名前(menu.rs と同じ綴り)', () => {
	test('3 つの入口と報告', () => {
		expect(MENU_OPEN_REPOSITORY_ON_WEB_EVENT).toBe('menu_open_repository_on_web');
		expect(MENU_OPEN_FILE_ON_WEB_EVENT).toBe('menu_open_file_on_web');
		expect(MENU_OPEN_URL_EVENT).toBe('menu_open_url');
		expect(WEB_MENU_STATE_EVENT).toBe('web_menu_state');
	});
});

describe('AC-93-10 canOpenFileOnWeb(契約2 の 2・契約6 の 1)', () => {
	test('リポジトリの中の文書が表で、GitHub / GitLab なら開ける', () => {
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo/docs/a.md'), github)).toBe(true);
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo/README.md'), gitlab)).toBe(true);
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo/docs/%E8%A8%AD%E8%A8%88%20%E6%9B%B8.md'), github)).toBe(true);
	});

	test('今の文書が無い(空・terminal・web のタブ)なら灰色', () => {
		expect(canOpenFileOnWeb(emptyWorkspace(), github)).toBe(false);
		expect(canOpenFileOnWeb(newTerminalTab(emptyWorkspace()).workspace, github)).toBe(false);
		expect(canOpenFileOnWeb(newWebTab(emptyWorkspace(), 'https://github.com/o/r').workspace, github)).toBe(false);
		// Web のタブの後ろに文書があっても、表が web なら灰色。
		const behind = newWebTab(withDocument('file:///Users/x/repo/docs/a.md'), 'https://github.com/o/r').workspace;
		expect(canOpenFileOnWeb(behind, github)).toBe(false);
	});

	test('リポジトリの外・remote の無い root・ファイル単位の URL を作れないホストなら灰色', () => {
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/other/a.md'), github)).toBe(false);
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo2/a.md'), github)).toBe(false);
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo'), github)).toBe(false);
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo/docs/a.md'), null)).toBe(false);
		expect(canOpenFileOnWeb(withDocument('file:///Users/x/repo/docs/a.md'), gitea)).toBe(false);
	});

	test('ssh は段階1 では灰色(契約12=段階2)', () => {
		expect(canOpenFileOnWeb(withDocument('ssh://alice@host:22/srv/repo/docs/a.md'), sshRepo)).toBe(false);
		expect(canOpenFileOnWeb(withDocument('ssh://alice@host:22/srv/repo/docs/a.md'), github)).toBe(false);
	});
});

describe('AC-93-10 webMenuState(契約2 の 1・2・契約7 の 3)', () => {
	test('文書が表: Open Repository / Open File は repo で決まり、Find and Replace・Find in Folder は使える', () => {
		const ws = withDocument('file:///Users/x/repo/docs/a.md');
		expect(webMenuState(ws, github, 'main')).toEqual({
			label: 'main',
			open_repository_on_web: true,
			open_file_on_web: true,
			find_replace: true,
			find_in_folder: true
		});
		expect(webMenuState(ws, gitea, 'vellis-2')).toEqual({
			label: 'vellis-2',
			open_repository_on_web: true,
			open_file_on_web: false,
			find_replace: true,
			find_in_folder: true
		});
		expect(webMenuState(ws, null, 'main')).toEqual({
			label: 'main',
			open_repository_on_web: false,
			open_file_on_web: false,
			find_replace: true,
			find_in_folder: true
		});
	});

	test('Web のタブが表: Find and Replace・Find in Folder は灰色。Open Repository は root で決まる', () => {
		const ws = newWebTab(withDocument('file:///Users/x/repo/docs/a.md'), 'https://github.com/o/r').workspace;
		expect(webMenuState(ws, github, 'main')).toEqual({
			label: 'main',
			open_repository_on_web: true,
			open_file_on_web: false,
			find_replace: false,
			find_in_folder: false
		});
		expect(webMenuState(ws, null, 'main')).toMatchObject({ open_repository_on_web: false, find_replace: false, find_in_folder: false });
	});

	test('空・terminal のタブが表: Find and Replace・Find in Folder は今までどおり使える', () => {
		expect(webMenuState(emptyWorkspace(), github, 'main')).toMatchObject({ open_file_on_web: false, find_replace: true, find_in_folder: true });
		expect(webMenuState(newTerminalTab(emptyWorkspace()).workspace, github, 'main')).toMatchObject({
			open_file_on_web: false,
			find_replace: true,
			find_in_folder: true
		});
	});

	test('入力を変えない', () => {
		const ws = newWebTab(withDocument('file:///Users/x/repo/docs/a.md'), 'https://github.com/o/r').workspace;
		const before = JSON.stringify(ws);
		webMenuState(ws, github, 'main');
		canOpenFileOnWeb(ws, github);
		expect(JSON.stringify(ws)).toBe(before);
	});
});
