/**
 * Req 103: a row of the Agents window opens the Vellis window of its root (values and pure functions only).
 * The Rust side is `src-tauri/src/agent_root.rs`; the names here are the same letter for letter.
 */

/**
 * Sent by Rust to the document window that is to show a row pressed in the Agents window. Payload: `{ key }`, with
 * `detachOthers: true` for the row menu's Open and Detach Others (req 110 (h)).
 */
export const AGENTS_OPEN_ROW_EVENT = 'agents_open_row';

/** The payload of AGENTS_OPEN_ROW_EVENT, and what `agent_root_pending` answers to a window opened for a row. */
export interface AgentsOpenRow {
	key: string;
	/** Req 110 (h): Open and Detach Others (left out for a press and Open). */
	detachOthers?: boolean;
}

/**
 * One entry of Rust's answer to `agents_root_windows` (req 106 contract 4): a row whose press brings a window that is
 * already open to the front, and that window's name (its worktree's folder name, or the name of the row's root).
 */
export interface RootWindowName {
	key: string;
	name: string;
}

/**
 * The one line a document window shows when a row handed over by the Agents window cannot be shown there after all
 * (Rust answers `nothing`): the session ended between the press and the window's question, or a Background row has no
 * session to attach to (req 106 contract 5 no 2). A worktree outside its repository's folder no longer ends here.
 */
export const NOT_UNDER_THIS_FOLDER_NOTICE = "This session can't be shown here.";

/**
 * The words a row with a root shows on hover (contract 5): `Show <name>` when a Vellis window of the root is
 * already open, `Open <name> in Vellis` when a press opens a new one. The name is used as it is given.
 */
export function rootRowHint(rootName: string, windowOpen: boolean): string {
	return windowOpen ? `Show ${rootName}` : `Open ${rootName} in Vellis`;
}
