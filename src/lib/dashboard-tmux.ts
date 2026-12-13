/**
 * The Dashboard's tmux section (requirements.md #98 stage 1): this Mac's tmux sessions, grouped by root.
 *
 * The groups are Rust's (`tmux_list` with `roots` → `groups`, `build_dashboard_groups`): which known root a
 * session belongs to, the order, and each row (the same row as the tmux panel, 要件95). This module holds
 * the wording and which roots the Dashboard knows. The section is drawn by `src/components/Dashboard.svelte`;
 * its one-line notices and refresh interval are `$lib/tmux-panel`'s.
 */
import { normalizeBookmarkUri, type BookmarkKind } from './bookmarks';
import type { TmuxListing, TmuxSessionRow } from './tmux-panel';

/** The section's heading. Shown as `TMUX` by `.section-header`'s upper case, like the other headings. */
export const DASHBOARD_TMUX_HEADING = 'tmux';
/** The heading of this Mac's sessions (stage 2 adds the SSH machines after it). */
export const THIS_MAC_LABEL = 'This Mac';
/** 要件98 契約13: each SSH machine is listed again every 10 s (要件94's interval for a remote). */
export const REMOTE_TMUX_REFRESH_INTERVAL_MS = 10_000;
/** 契約13: the line of a machine without tmux (Rust's `REMOTE_TMUX_NOT_INSTALLED_MESSAGE`). */
export const REMOTE_TMUX_NOT_INSTALLED_MESSAGE = 'tmux is not installed on this machine.';
/** 契約11: the button of the section's heading; it opens the Machines sheet. */
export const ADD_SSH_MACHINE_LABEL = 'Add SSH Machine…';
/** 契約11: File ▸ SSH Machines… tells the window in front to open the sheet (Rust's `MENU_SSH_MACHINES_EVENT`). */
export const MENU_SSH_MACHINES_EVENT = 'menu_ssh_machines';

/** One group (Rust's `TmuxRootGroup`): a root and the sessions under it. */
export interface TmuxRootGroup {
	/** The root's URI: the known root as given, or the working folder's own `file://` URI. */
	root: string;
	/** The root folder's name. */
	name: string;
	/** The root's path from home (`~/…`), absolute outside home. */
	path: string;
	rows: TmuxSessionRow[];
}

/** `tmux_list`'s answer when the Dashboard sends `roots` (with `host`: the machine's `home` and `remoteFailure`, 要件98 ステージ2). */
export interface DashboardTmuxListing extends TmuxListing {
	groups?: TmuxRootGroup[];
}

/**
 * The roots a session can belong to (契約3), sent as `tmux_list`'s `roots`: Bookmarks' folders, then every
 * Recent Folder (the folded ones too). Only `file://` (ssh roots are not matched in stage 1); of the URIs
 * `normalizeBookmarkUri` makes the same, the first is kept as written. The order matters: Rust takes the
 * first of two roots naming the same folder.
 */
export function dashboardTmuxRoots(
	bookmarks: readonly { uri: string; kind: BookmarkKind }[],
	history: readonly string[]
): string[] {
	return knownRoots(bookmarks, history, (uri) => uri.startsWith('file://'));
}

/**
 * 要件98 契約12: the roots an SSH machine's session can belong to, sent as `tmux_list`'s `roots` with that
 * `host`: the same order and the same dropping of repeats as `dashboardTmuxRoots`, of the `ssh://` URIs whose
 * authority is `host` as written (`alice@work`, `work:2222` and `work` are three machines, as the list of
 * machines has them).
 */
export function dashboardRemoteTmuxRoots(
	bookmarks: readonly { uri: string; kind: BookmarkKind }[],
	history: readonly string[],
	host: string
): string[] {
	const prefix = `ssh://${host}/`;
	return knownRoots(bookmarks, history, (uri) => uri.startsWith(prefix));
}

/** Bookmarks' folders, then the whole history, of the URIs `accept` takes; the first of the same folder. */
function knownRoots(
	bookmarks: readonly { uri: string; kind: BookmarkKind }[],
	history: readonly string[],
	accept: (uri: string) => boolean
): string[] {
	const seen = new Set<string>();
	const roots: string[] = [];
	const candidates = [...bookmarks.filter((b) => b.kind === 'folder').map((b) => b.uri), ...history];
	for (const uri of candidates) {
		if (!accept(uri)) continue;
		const key = normalizeBookmarkUri(uri);
		if (seen.has(key)) continue;
		seen.add(key);
		roots.push(uri);
	}
	return roots;
}

/**
 * 契約15: the URI a machine's heading opens — its home when a listing told it (`ssh://<host><home>`; the ssh
 * root does not expand `~`), else `ssh://<host>/~`.
 */
export function sshMachineHomeUri(host: string, home: string | null): string {
	return home ? `ssh://${host}${home}` : `ssh://${host}/~`;
}

/** The Dashboard's note when End Session… could not end the session. tmux's error text is passed through (#51). */
export function endTmuxSessionFailedMessage(err: unknown): string {
	return `Could not end the tmux session: ${err instanceof Error ? err.message : String(err)}`;
}
