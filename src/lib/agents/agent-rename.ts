/**
 * Req 116 contracts 1 and 3: Rename Session… on a row of the Agents panel and of the Agents window (the one function
 * both use). Which rows can be renamed and why the others cannot, and the tmux session name the input starts with.
 * The rename itself is the tmux panel's `tmux_rename_session` (contract 2).
 */
import type { AgentRow } from './snapshot';

/** Why Rename Session… is greyed on a row that does not run in tmux (Background, another app, Vellis, Other). */
export const RENAME_SESSION_OUTSIDE_TMUX = 'Running outside tmux — there is no tmux session to rename.';

/** Why Rename Session… is greyed on a row of another machine (stage 2 renames those). */
export const RENAME_SESSION_REMOTE_UNAVAILABLE = 'Renaming a session on another machine is not available yet.';

/** Why Rename Session… is greyed on a tmux row whose session name is not known. */
export const RENAME_SESSION_UNKNOWN = 'The tmux session of this row is not known.';

/** The tmux session name of a tmux row (what the input starts with), or null when there is none. */
export function agentRowTmuxSession(row: AgentRow): string | null {
	const origin = row.origin;
	if (origin.place !== 'tmux') return null;
	return typeof origin.session === 'string' && origin.session !== '' ? origin.session : null;
}

/** Whether Rename Session… can be chosen on a row, and why not. */
export interface AgentRenameState {
	enabled: boolean;
	reason: string | null;
}

/** Contract 3: a tmux row of this Mac with a known session name can be renamed; any other row is greyed, with the reason. */
export function agentRenameState(row: AgentRow, options: { remote?: boolean } = {}): AgentRenameState {
	if (options.remote) return { enabled: false, reason: RENAME_SESSION_REMOTE_UNAVAILABLE };
	if (row.origin.place !== 'tmux') return { enabled: false, reason: RENAME_SESSION_OUTSIDE_TMUX };
	if (agentRowTmuxSession(row) === null) return { enabled: false, reason: RENAME_SESSION_UNKNOWN };
	return { enabled: true, reason: null };
}
