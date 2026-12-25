/**
 * tmux のパネル(要件95)の定数と純関数。部品は `src/components/SessionsPanel.svelte`(要件111)、一覧を作るのは Rust(`tmux_list`)。
 *
 * - 文言は英語(要件51)。Rust の `src-tauri/src/tmux/mod.rs` と同じ値(acceptance_req95.rs が両側を見る)
 * - 「全部を出す」は localStorage の 1 キーに控える(要件92 の配置の保存値とは別=契約4 の 2)
 * - ホイール(契約6 の 6): 端末がマウスの報告を求めていないとき、xterm.js に渡さずに tmux の copy-mode でスクロールする
 */

import type { AgentRow, RemotePhase } from './agents/snapshot';

/** 契約4 の 5: パネルが表に出ている間に一覧を取り直す間隔。 */
export const TMUX_REFRESH_INTERVAL_MS = 2000;
/** 要件108 契約7: ssh の root の窓で、そのマシンの一覧を取り直す間隔(前の読みが終わる前に次を始めない)。 */
export const TMUX_REMOTE_REFRESH_INTERVAL_MS = 5000;
/** 契約6 の 6: 1 回のホイールで送る行数の上限(Rust の TMUX_SCROLL_MAX_LINES と同じ)。 */
export const TMUX_WHEEL_MAX_LINES = 50;
/** 契約6 の 1: ほかの窓へ「このターミナルのタブを表に」の合図(Rust の TMUX_REVEAL_TAB_EVENT と同じ綴り)。payload `{ terminalId }`。 */
export const TMUX_REVEAL_TAB_EVENT = 'tmux_reveal_tab';
/** 契約14 の 5: 全窓へ「セッションの名前が変わった」の知らせ(Rust の TMUX_SESSION_RENAMED_EVENT と同じ綴り)。payload `TmuxSessionRenamed`。 */
export const TMUX_SESSION_RENAMED_EVENT = 'tmux_session_renamed';
export interface TmuxSessionRenamed {
	from: string;
	to: string;
}
/**
 * #1073: 全窓へ「Rename Session… で `/rename` を打ったペインのタイトルが変わった(長くても 5 秒で)」の知らせ
 * (Rust の TMUX_PANES_RETITLED_EVENT と同じ綴り)。payload `TmuxPanesRetitled`(見張ったペインの id)。
 */
export const TMUX_PANES_RETITLED_EVENT = 'tmux_panes_retitled';
export interface TmuxPanesRetitled {
	panes: string[];
}
/** 要件98: 全窓へ「SSH のマシンのセッションの名前が変わった」の知らせ(Rust の TMUX_REMOTE_SESSION_RENAMED_EVENT と同じ綴り)。 */
export const TMUX_REMOTE_SESSION_RENAMED_EVENT = 'tmux_remote_session_renamed';
export interface TmuxRemoteSessionRenamed {
	host: string;
	from: string;
	to: string;
}
/** 契約4 の 2: 「全部を出す」の控え(`{ showAll: boolean }`)。 */
export const TMUX_PANEL_STORAGE_KEY = 'vellis.tmux-panel';

export const TMUX_NOT_INSTALLED_MESSAGE = 'tmux is not installed.';
export const TMUX_INSTALL_HINT = 'Install it with: brew install tmux';
export const TMUX_REMOTE_ROOT_MESSAGE = 'tmux sessions are not available for remote folders.';
export const TMUX_EMPTY_IN_FOLDER_MESSAGE = 'No tmux sessions in this folder.';
export const TMUX_EMPTY_MESSAGE = 'No tmux sessions.';
export const TMUX_EMPTY_NAME_MESSAGE = 'Enter a session name.';

export function tmuxSessionExistsMessage(name: string): string {
	return `A session named ${name} already exists.`;
}

export function tmuxSessionGoneMessage(name: string): string {
	return `tmux session ${name} no longer exists.`;
}

/** 契約9 の 1: End Session… の確認。 */
export const END_SESSION_TITLE = 'End tmux Session?';
export function endSessionMessage(name: string): string {
	return `“${name}” and everything running in it will be ended.`;
}
export const END_SESSION_BUTTON = 'End Session';
export const END_SESSION_CANCEL = 'Cancel';

/** 契約5 の 3: 作るときに起動するもの(Rust の TmuxLaunch と同じ 3 値)。 */
export type TmuxLaunch = 'shell' | 'claude' | 'codex';
export const TMUX_LAUNCH_LABELS: Record<TmuxLaunch, string> = { shell: 'Terminal', claude: 'Claude Code', codex: 'Codex' };

/** 契約4 の 3: 開いている所(この Vellis のタブ・ほか・どこでもない)。 */
export type TmuxOpened = 'here' | 'elsewhere' | 'none';

/** 一覧の 1 行(Rust の TmuxSessionRow)。 */
export interface TmuxSessionRow {
	id: string;
	name: string;
	title: string | null;
	folder: string;
	opened: TmuxOpened;
	activity: number;
	age: string;
	/** 要件111 契約14: 前面のペインの今のフォルダ(絶対パス。ペインが無ければセッションのフォルダ)。Copy Folder Path に使う。 */
	path?: string;
	/** 要件111 契約2・3: このセッションのペインで動くエージェントの行(Rust が結ぶ。無ければキーごと無い)。 */
	agents?: AgentRow[];
}

/** `tmux_list` の答え。 */
export interface TmuxListing {
	/** tmux が見つかった(要件108: ssh の root ならそのマシンに)。 */
	available: boolean;
	/** 窓の root が ssh のフォルダ。 */
	remote: boolean;
	defaultName: string;
	rows: TmuxSessionRow[];
	/** 要件108 契約1: ssh の root の窓のマシン(Rust が窓の root から決める)。開く・作る・終わらせるの行き先。 */
	host?: string;
	/** 要件98 ステージ2・要件108: そのマシンの `$HOME`。 */
	home?: string;
	/** 要件98 ステージ2・要件108 契約8: そのマシンを読めなかった理由(要件94 の `RemotePhase`)。 */
	remoteFailure?: RemotePhase;
	/** Issue #1047・要件111 契約14: 行のエージェントの key → 生の cwd(表示の値と違うものだけ)。Copy Folder Path が使う。 */
	paths?: Record<string, string>;
}

/** 開いている所の記号と語(色だけに頼らない)。どこでもなければ null。 */
export function openedBadge(opened: TmuxOpened): { symbol: string; text: string } | null {
	if (opened === 'here') return { symbol: '●', text: 'here' };
	if (opened === 'elsewhere') return { symbol: '○', text: 'elsewhere' };
	return null;
}

/** 契約4 の 5: 取り直すのは、パネルが表に出ていて窓が前面のときだけ。 */
export function shouldPollTmux(input: { shown: boolean; windowFocused: boolean }): boolean {
	return input.shown && input.windowFocused;
}

export interface TmuxPanelState {
	showAll: boolean;
}

/** 控えを読む。無い・壊れている・形が違う → `{ showAll: false }`。 */
export function parseTmuxPanelState(raw: string | null): TmuxPanelState {
	if (!raw) return { showAll: false };
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
			const showAll = (parsed as { showAll?: unknown }).showAll;
			if (typeof showAll === 'boolean') return { showAll };
		}
	} catch {
		// 壊れた値は既定に戻す。
	}
	return { showAll: false };
}

export function serializeTmuxPanelState(state: TmuxPanelState): string {
	return JSON.stringify({ showAll: state.showAll });
}

export interface TmuxWheelAction {
	direction: 'up' | 'down';
	lines: number;
}

/**
 * 契約6 の 6: ホイールを tmux の copy-mode に回すか。端末がマウスの報告を求めている(`mouseTracking` が 'none' でない=
 * mouse 入の tmux)なら null(xterm.js に渡す)。deltaY が 0 なら null。
 * 行数: deltaMode 1(行)= |deltaY|・0(px)= |deltaY| / 行の高さ を切り上げ・2(ページ)= 上限。1 以上・上限以下に丸める。
 */
export function tmuxWheelAction(
	event: { deltaY: number; deltaMode: number },
	rowHeightPx: number,
	mouseTracking: string
): TmuxWheelAction | null {
	if (mouseTracking !== 'none') return null;
	const { deltaY, deltaMode } = event;
	if (!Number.isFinite(deltaY) || deltaY === 0) return null;
	const magnitude = Math.abs(deltaY);
	let lines: number;
	if (deltaMode === 2) lines = TMUX_WHEEL_MAX_LINES;
	else if (deltaMode === 1) lines = Math.ceil(magnitude);
	else lines = Math.ceil(magnitude / (Number.isFinite(rowHeightPx) && rowHeightPx > 0 ? rowHeightPx : 16));
	lines = Math.min(Math.max(lines, 1), TMUX_WHEEL_MAX_LINES);
	return { direction: deltaY < 0 ? 'up' : 'down', lines };
}
