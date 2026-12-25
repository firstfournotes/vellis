/**
 * The Agents panel (req 102): what one row shows, the order of the rows, the empty and remote lines, and
 * which items of the "+" menu can be pressed (pure functions).
 *
 * The rows are the Agents window's own (one list for the whole app, read in Rust); the panel shows those under
 * the window's root (Rust decides the range with real paths). A state's symbol and words are Rust's `display`;
 * its colour is the one mapping of `status-color.ts` (the Agents window uses the same).
 */
import { TMUX_NOT_INSTALLED_MESSAGE } from '$lib/tmux-panel';
import { CONTENT_KINDS, type ContentKind } from '$lib/layout/tab-content';
import { statusColorToken } from './status-color';
import { placeTitle, tmuxSessionIsAgentName, tmuxSessionText, type AgentRow, type Origin, type RowStatus } from './snapshot';

/** No row under the root (contract 6 no 3). */
export const AGENTS_PANEL_EMPTY_MESSAGE = 'No agents in this folder.';
/** An ssh root (contract 10 no 4). */
export const AGENTS_PANEL_REMOTE_MESSAGE = 'Agents are not available for remote folders.';
/** `claude` was not found (the same words as Rust's CLAUDE_NOT_FOUND_MESSAGE, req 94 contract 11). */
const CLAUDE_NOT_FOUND_MESSAGE = 'Claude Code was not found.';
/** A name longer than this is cut, ending with '…' (the same length as the tmux panel's titles). */
export const AGENT_PANEL_NAME_MAX_CHARS = 60;

export type AgentKindLabel = 'Claude Code' | 'Codex';

/** The row's kind as shown: 'codex' → Codex, anything else → Claude Code. */
export function agentKindLabel(kind: string): AgentKindLabel {
	return kind === 'codex' ? 'Codex' : 'Claude Code';
}

/** C0, DEL and C1 control characters. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;
/** What Rust names a row that has no name. */
const RUST_NO_NAME = '—';

/**
 * The name: control characters dropped, trimmed, cut past AGENT_PANEL_NAME_MAX_CHARS characters with '…'.
 * Empty (or Rust's '—') → the kind's own name (`claude` / `codex`).
 */
export function agentPanelName(row: AgentRow): string {
	const clean = row.name.replace(CONTROL_CHARACTERS, '').trim();
	if (clean === '' || clean === RUST_NO_NAME) return row.kind === 'codex' ? 'codex' : 'claude';
	const chars = [...clean];
	if (chars.length <= AGENT_PANEL_NAME_MAX_CHARS) return clean;
	return chars.slice(0, AGENT_PANEL_NAME_MAX_CHARS).join('') + '…';
}

/** A path without its trailing '/' (the root '/' stays). */
function withoutTrailingSlash(path: string): string {
	const trimmed = path.replace(/\/+$/, '');
	return trimmed === '' && path.startsWith('/') ? '/' : trimmed;
}

/**
 * The folder: `cwd` relative to the root ('.' for the root itself), compared folder by folder (`/a/notes-other`
 * is not under `/a/notes`). Outside the root, `cwd` as it is. No cwd → ''.
 * `rootDisplay` is the window's root written as the rows' cwd are (with `~`).
 */
export function agentPanelFolder(cwd: string | null, rootDisplay: string): string {
	if (cwd === null) return '';
	return relativeInRoot(cwd, rootDisplay) ?? cwd;
}

/** `path` relative to `root` ('.' for the root itself), compared folder by folder; outside the root (or no root) → null. */
function relativeInRoot(path: string, rootDisplay: string): string | null {
	const at = withoutTrailingSlash(path);
	const root = withoutTrailingSlash(rootDisplay);
	if (at === root) return '.';
	const prefix = root === '/' ? '/' : `${root}/`;
	if (root !== '' && at.startsWith(prefix)) return at.slice(prefix.length);
	return null;
}

/** The folder cell of a row (req 106 contract 2): its words, and whether it shows the worktree mark. */
export interface AgentPanelFolderView {
	text: string;
	worktree: boolean;
}

/**
 * The folder cell of a row (req 106 contract 2). `worktreeDir` is the folder of the worktree the row runs in (Rust's
 * `worktrees[row.key]`, written as the row's cwd is); none for a row not in a worktree.
 * - No worktree: the words of `agentPanelFolder`, no mark. No cwd: nothing (no mark either).
 * - A worktree, the cwd the root or under it: the words of `agentPanelFolder` and the mark.
 * - A worktree outside the root: `<worktree folder name>` or `<name>/<the rest>` and the mark (the cwd as it is when it
 *   is not in that folder).
 */
export function agentPanelFolderView(cwd: string | null, rootDisplay: string, worktreeDir?: string | null): AgentPanelFolderView {
	if (cwd === null) return { text: '', worktree: false };
	const inRoot = relativeInRoot(cwd, rootDisplay);
	const before = inRoot ?? cwd;
	if (!worktreeDir) return { text: before, worktree: false };
	if (inRoot !== null) return { text: before, worktree: true };
	const dir = withoutTrailingSlash(worktreeDir);
	const rest = relativeInRoot(cwd, dir);
	if (rest === null) return { text: before, worktree: true };
	const name = dir.slice(dir.lastIndexOf('/') + 1);
	return { text: rest === '.' ? name : `${name}/${rest}`, worktree: true };
}

/**
 * The place as shown: the place's name (placeTitle), with the session's name for tmux (`tmux: <session>`), and
 * ` · Background` after it when the pane is attached to a background session (req 109: `tmux: <session> · Background`).
 * req 113 contract 7: a session named exactly as the row's agent (`agentName`) is left out: `tmux` (`tmux · Background`).
 */
export function agentPanelPlace(origin: Origin, agentName?: string | null): string {
	const session = tmuxSessionText(origin, agentName);
	if (!session) return placeTitle(origin);
	return tmuxSessionIsAgentName(origin, agentName) ? `${placeTitle(origin)} · ${session}` : `tmux: ${session}`;
}

/** The number of subagents: none for 0. */
export function subagentLabel(count: number): string | null {
	if (count <= 0) return null;
	return count === 1 ? '1 subagent' : `${count} subagents`;
}

const RANK_OF_KIND: ReadonlyMap<string, number> = new Map([
	['needs_permission', 0],
	['needs_answer', 0],
	['sign_in_required', 0],
	['needs_you', 0],
	['working', 1],
	['done', 2],
	['error', 2],
	['idle', 3],
	['unknown', 4],
	['no_state', 5],
]);

/**
 * Rust's rank(): waiting 0, working 1, finished (done / error) 2, idle 3, unknown (and any other kind) 4, no state
 * (an `agent view` pane not known to be attached, req 109) 5.
 */
export function agentPanelRank(status: RowStatus): number {
	return RANK_OF_KIND.get(status.kind) ?? 4;
}

/** By rank, then the newest start first (rows without one after), then as they came. A new array. */
export function sortAgentPanelRows(rows: readonly AgentRow[]): AgentRow[] {
	return rows
		.map((row, index) => ({ row, index }))
		.sort((a, b) => {
			const rank = agentPanelRank(a.row.status) - agentPanelRank(b.row.status);
			if (rank !== 0) return rank;
			const sa = a.row.started_at_ms;
			const sb = b.row.started_at_ms;
			if (sa !== sb) {
				if (sa === null) return 1;
				if (sb === null) return -1;
				return sb - sa;
			}
			return a.index - b.index;
		})
		.map(({ row }) => row);
}

/** One row of the panel as shown. */
export interface AgentPanelRowView {
	key: string;
	symbol: string;
	label: string;
	detail: string | null;
	/** The theme token of the state's colour (from statusColorToken). */
	colorToken: string;
	name: string;
	kind: AgentKindLabel;
	folder: string;
	place: string;
	subagents: string | null;
}

/** What one row shows (contract 6 no 1). The row is not changed. */
export function agentPanelRowView(row: AgentRow, rootDisplay: string): AgentPanelRowView {
	return {
		key: row.key,
		symbol: row.display.symbol,
		label: row.display.label,
		detail: row.display.detail,
		colorToken: statusColorToken(row.status),
		name: agentPanelName(row),
		kind: agentKindLabel(row.kind),
		folder: agentPanelFolder(row.cwd, rootDisplay),
		place: agentPanelPlace(row.origin, row.name),
		subagents: subagentLabel(row.active_children),
	};
}

export interface AgentPanelLaunchInput {
	remote: boolean;
	tmuxAvailable: boolean;
	claudeFound: boolean;
	codexFound: boolean;
	/** Reading the agents failed (the listing's line). Looked at for an ssh root only (req 108 contract 14). */
	failure?: string | null;
}

/** Which items of the "+" menu can be pressed (false = greyed out) and the one line the panel shows. */
export interface AgentPanelLaunchState {
	claude: boolean;
	codex: boolean;
	notice: string | null;
}

/**
 * Contract 10: no tmux → both greyed, 'tmux is not installed.'; no claude → Claude Code greyed, req 94's line;
 * no codex → Codex greyed (no line).
 *
 * Req 108 contracts 13・14: an ssh root makes the session on its machine, so both can be pressed — whether that
 * machine has tmux, claude or codex is not known here (a session that cannot be made says why in the panel's one line).
 * Only when its agents could not be read (`failure`) are both greyed, with that line.
 */
export function agentPanelLaunchState(input: AgentPanelLaunchInput): AgentPanelLaunchState {
	const { remote, tmuxAvailable, claudeFound, codexFound } = input;
	if (remote) {
		return input.failure
			? { claude: false, codex: false, notice: input.failure }
			: { claude: true, codex: true, notice: null };
	}
	if (!tmuxAvailable) return { claude: false, codex: false, notice: TMUX_NOT_INSTALLED_MESSAGE };
	return { claude: claudeFound, codex: codexFound, notice: claudeFound ? null : CLAUDE_NOT_FOUND_MESSAGE };
}

/**
 * Whether a tab of this content kind reports its OSC 7501 records to Rust (the registry's `reportsProgramStatus`:
 * terminal and tmux; round 0 no 3: a `claude-attach` tab's are not rows). An unknown kind → false.
 */
export function reportsProgramStatus(contentKind: string): boolean {
	return Object.hasOwn(CONTENT_KINDS, contentKind) && CONTENT_KINDS[contentKind as ContentKind].reportsProgramStatus;
}

/** How long the one line of a click that opened nothing stays (contract 7 no 4: "it goes in a few seconds"). */
export const AGENTS_PANEL_NOTICE_MS = 4000;

/**
 * Copy Folder Path (contract 7 no 5): the row's cwd as an absolute path. Rust writes the home folder as `~`, which
 * goes back to `home`. No cwd, a relative one, or `~` without a home → null.
 */
export function agentPanelFolderPath(cwd: string | null, home: string): string | null {
	if (cwd === null || cwd === '') return null;
	if (cwd.startsWith('/')) return cwd;
	if (cwd !== '~' && !cwd.startsWith('~/')) return null;
	const base = home.replace(/\/+$/, '');
	if (home === '') return null;
	if (cwd === '~') return base === '' ? '/' : base;
	return `${base}${cwd.slice(1)}`;
}

/** What `agent_panel_list` answers (Rust's AgentPanelListing). */
export interface AgentPanelListing extends AgentPanelLaunchInput {
	rows: AgentRow[];
	/** The window's root written as the rows' cwd are (with `~`). */
	rootDisplay: string;
	/** The home folder, for Copy Folder Path. */
	home: string;
	/** Reading the agents failed (req 94 contract 11's line); the rows are the last ones read. */
	failure: string | null;
	/** The name the new-session field starts with (req 95 contract 5 no 1). */
	defaultName: string;
	/** Row key → the folder of the worktree the row runs in, written as its cwd is (req 106; Rust always sends it). */
	worktrees?: Record<string, string>;
	/**
	 * Issue 1047: row key → the row's cwd as it is on the disk (written as its cwd is), only for the rows whose
	 * shown cwd was sanitized and whose raw cwd has no control character; for Copy Folder Path only. Absent when there is none.
	 */
	paths?: Record<string, string>;
}

/** What `agent_panel_open` answers: what the page does after Rust has looked the row up again. */
export type AgentPanelOpenAnswer =
	| { action: 'shown' }
	/** `host`: the SSH machine of an ssh root's window (req 108 contract 12); none for a local root. */
	| { action: 'tmux'; session: string; host?: string }
	| { action: 'attach'; id: string; name: string; host?: string }
	| { action: 'notice'; text: string }
	| { action: 'nothing' };
