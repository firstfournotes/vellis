/**
 * Req 110 contract 1: the items of a row's right-click menu, the same in the Agents panel and the Agents window (h).
 */
import { agentEndState } from './agent-end';
import { agentPanelFolderPath } from './agent-panel';
import { agentRenameState } from './agent-rename';
import type { AgentRow } from './snapshot';

export type AgentRowMenuAction = 'open' | 'open-detach' | 'copy-folder' | 'rename' | 'end';

export interface AgentRowMenuItem {
	action: AgentRowMenuAction;
	label: string;
	enabled: boolean;
	reason: string | null;
}

/** Why Copy Folder Path is greyed on a row whose folder cannot be told as a full path (the Agents window). */
export const FOLDER_PATH_UNKNOWN = 'The folder of this session is not known.';

const always = (action: AgentRowMenuAction, label: string): AgentRowMenuItem => ({ action, label, enabled: true, reason: null });

/**
 * Open, Open and Detach Others (tmux rows only), Copy Folder Path, Rename Session… (req 116), End Session….
 * Rename Session… may be greyed (`agentRenameState`), End Session… too (`agentEndState`), and Copy Folder Path when `folderKnown` is false (the Agents window, for a row whose folder
 * cannot be told); the others do what a press of the row does, on another machine too (contract 8).
 */
export function agentRowMenuItems(row: AgentRow, options: { remote?: boolean; folderKnown?: boolean } = {}): AgentRowMenuItem[] {
	const items: AgentRowMenuItem[] = [always('open', 'Open')];
	if (row.origin.place === 'tmux') items.push(always('open-detach', 'Open and Detach Others'));
	items.push(
		options.folderKnown === false
			? { action: 'copy-folder', label: 'Copy Folder Path', enabled: false, reason: FOLDER_PATH_UNKNOWN }
			: always('copy-folder', 'Copy Folder Path')
	);
	items.push({ action: 'rename', label: 'Rename Session…', ...agentRenameState(row, { remote: options.remote }) });
	items.push({ action: 'end', label: 'End Session…', ...agentEndState(row, options) });
	return items;
}

/** One axis of `placeRowMenu`: at the pointer; past the far edge, before it; with no room either way, against the far edge. */
function placeOnAxis(at: number, size: number, view: number): number {
	if (at + size <= view) return at;
	if (at - size >= 0) return at - size;
	return Math.max(0, view - size);
}

/**
 * Where a row's right-click menu (`position: fixed`) goes so it stays inside the window: at the pointer where it fits;
 * past the bottom it opens upward and past the right edge to the left; with no room there either, against the bottom
 * or right edge (never above or left of the window).
 */
export function placeRowMenu(
	at: { x: number; y: number },
	size: { width: number; height: number },
	view: { innerWidth: number; innerHeight: number }
): { left: number; top: number } {
	return { left: placeOnAxis(at.x, size.width, view.innerWidth), top: placeOnAxis(at.y, size.height, view.innerHeight) };
}

/**
 * The home folder of the row's machine, found from its root: the root is written with `~` (`display_path`) and
 * in full (`path`). Null when that cannot be told.
 */
function homeOfRoot(row: AgentRow): string | null {
	const root = row.root;
	if (!root) return null;
	if (root.display_path === '~') return root.path;
	if (!root.display_path.startsWith('~/')) return null;
	const rest = root.display_path.slice(1);
	if (!root.path.endsWith(rest)) return null;
	return root.path.slice(0, root.path.length - rest.length);
}

/**
 * Copy Folder Path in the Agents window (which has no home of its own): the cwd as an absolute path, or null.
 * `rawCwd` (Issue #1047): the row's cwd as it is on the disk (the snapshot's `paths`), when the shown one was sanitized.
 */
export function agentRowFolderPath(row: AgentRow, rawCwd?: string | null): string | null {
	return agentPanelFolderPath(rawCwd ?? row.cwd, homeOfRoot(row) ?? '');
}
