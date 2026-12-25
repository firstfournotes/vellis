/**
 * 要件93 契約2・7 の 3: File の Web の項目(Open Repository on Web・Open File on Web・Open URL…)の事象と、メニューの灰色の
 * 判定。やり方は Window ▸ Move Tab to New Window(`$lib/layout/tab-state`)と同じ: 窓が今の状態をイベントで Rust に知らせ、
 * Rust(menu.rs の `listen_web_menu_state`)が前面の窓の報告だけで `set_enabled` する。
 *
 * Open Repository in Browser・Open File in Browser(要件131 契約1)は、同じ URL を既定のブラウザで開く。灰色は on Web と同じ欄で決まる。
 *
 * Print は既存の `set_print_available`(Web のタブが表なら文書が無い=灰色)で足りるので、この報告には入れない。
 */
import { getCurrentWindow } from '@tauri-apps/api/window';
import { activeTab, type Workspace } from '$lib/layout/tabs';

/** Rust → 前面の窓。menu.rs の同名の const と同じ綴り。 */
export const MENU_OPEN_REPOSITORY_ON_WEB_EVENT = 'menu_open_repository_on_web';
export const MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT = 'menu_open_repository_in_browser';
export const MENU_OPEN_FILE_ON_WEB_EVENT = 'menu_open_file_on_web';
export const MENU_OPEN_FILE_IN_BROWSER_EVENT = 'menu_open_file_in_browser';
export const MENU_OPEN_URL_EVENT = 'menu_open_url';
/** 窓 → Rust。menu.rs の WEB_MENU_STATE_EVENT と同じ綴り。 */
export const WEB_MENU_STATE_EVENT = 'web_menu_state';

export type WebHost = 'github' | 'gitlab' | 'unknown';

/** root のリポジトリ(Rust の web_tab_repository の答え)。webUrl=remote の Web の URL(最上位のページ)・top=作業木の最上位(生の app URI= file:// + パスそのまま・符号化しない。Issue #917)。 */
export interface WebRepository {
	webUrl: string;
	host: WebHost;
	top: string;
}

/** 手元のファイル(Rust の web_tab_local_file の答え=契約6 の 2・3)。uri=生の app URI(file:// + パスそのまま・符号化しない。Issue #917)・notice=開いた文書の上の 1 行(版が違うとき)。 */
export interface WebLocalFile {
	uri: string;
	isDir: boolean;
	version: string;
	notice: string | null;
}

/** ページの URL と知らせ(Rust の web_tab_page_url の答え=契約6 の 1・契約3 の 5)。 */
export interface WebPageUrl {
	url: string;
	notice: string | null;
}

/** Rust の menu.rs の struct WebMenuState と同じ欄(snake_case)。 */
export interface WebMenuState {
	label: string;
	open_repository_on_web: boolean;
	open_file_on_web: boolean;
	find_replace: boolean;
	find_in_folder: boolean;
}

/** `uri` が `top` の中(top そのものは含まない)。区切り単位で見る(`…/repo2` は `…/repo` の中ではない)。 */
export function isInsideTop(uri: string, top: string): boolean {
	if (!top.startsWith('file://') || !uri.startsWith('file://')) return false;
	const base = top.endsWith('/') ? top : `${top}/`;
	return uri.startsWith(base) && uri.length > base.length;
}

/** その行(ファイル・フォルダ)のページの URL を作れる: GitHub / GitLab のリポジトリで、行がその中か最上位そのもの(契約2 の 5)。 */
export function canOpenOnWeb(uri: string, repo: WebRepository | null): boolean {
	if (repo === null || repo.host === 'unknown') return false;
	const top = repo.top.replace(/\/+$/, '');
	return uri === top || isInsideTop(uri, top);
}

/** 契約2 の 2: 表のタブが文書で、その URI が repo.top の中(file://)で、ホストがファイル単位の URL を作れる(unknown でない)。 */
export function canOpenFileOnWeb(ws: Workspace, repo: WebRepository | null): boolean {
	if (repo === null || repo.host === 'unknown') return false;
	const content = activeTab(ws).content;
	if (content.kind !== 'document') return false;
	return isInsideTop(content.uri, repo.top);
}

/**
 * 契約2 の 1・2・契約7 の 3。open_repository_on_web = repo !== null(unknown のホストでも最上位のページは開ける)。
 * find_replace / find_in_folder = 表のタブが web でない。
 */
export function webMenuState(ws: Workspace, repo: WebRepository | null, label: string): WebMenuState {
	const webInFront = activeTab(ws).content.kind === 'web';
	return {
		label,
		open_repository_on_web: repo !== null,
		open_file_on_web: canOpenFileOnWeb(ws, repo),
		find_replace: !webInFront,
		find_in_folder: !webInFront
	};
}

/** 今の窓から Rust へ。Tauri の外では黙る。 */
export async function announceWebMenuState(state: WebMenuState): Promise<void> {
	try {
		await getCurrentWindow().emit(WEB_MENU_STATE_EVENT, state);
	} catch {
		// Outside Tauri: no menu.
	}
}

/** 今の窓のラベル。Tauri の外では空。 */
export function currentWindowLabel(): string {
	try {
		return getCurrentWindow().label;
	} catch {
		return '';
	}
}
