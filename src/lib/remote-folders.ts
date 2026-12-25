/**
 * The Dashboard bound to an ssh machine and its remote folder sheet (requirements.md #129 契約1 の 3・契約2): the words,
 * the paths up and down, and the root Open opens. Values only: the sheet (`src/components/RemoteFolderSheet.svelte`)
 * reads the folders through Rust's `list_remote_folders`, which takes the host from the window's binding and resolves
 * `~`, `.` and `..` (`remote_folders::remote_folder_path`).
 */
import { openFolderFailedMessage } from './root-picker';

/** The command that lists a folder of the bound machine (Rust's `remote_folders::LIST_REMOTE_FOLDERS_COMMAND`). */
export const LIST_REMOTE_FOLDERS_COMMAND = 'list_remote_folders';

/** Where the sheet starts: the machine's home (Rust reads it as the home it knows, else the connection's). */
export const REMOTE_FOLDER_START_PATH = '~';

/** The machine a Dashboard window is bound to (`init_window`'s `dashboard_machine`; Rust's `DashboardMachine`). */
export type DashboardMachine = { host: string; home: string | null };

/** What `list_remote_folders` answers: the folder read (absolute) and its folders, as Rust picked and ordered them. */
export type RemoteFolders = { path: string; folders: string[] };

/** The line near the wordmark of a bound Dashboard (契約1 の 3). */
export function dashboardMachineLabel(host: string): string {
	return `on ${host}`;
}

/** The sheet's title (契約2 の 2). */
export function remoteFolderSheetTitle(host: string): string {
	return `Select Folder on ${host}`;
}

/** The folder `name` in `path` (going down). */
export function remoteFolderChild(path: string, name: string): string {
	return path === '/' ? `/${name}` : `${path}/${name}`;
}

/** The folder above `path` (going up); null at `/`. */
export function remoteFolderParent(path: string): string | null {
	if (path === '/') return null;
	const at = path.lastIndexOf('/');
	return at <= 0 ? '/' : path.slice(0, at);
}

/** The root Open opens (契約2 の 4): `ssh://<host><path>`. */
export function remoteFolderRootUri(host: string, path: string): string {
	return `ssh://${host}${path}`;
}

/**
 * The sheet's one English line when a folder cannot be read (契約2 の 6): the Dashboard's words with the reason on one
 * line (runs of white space as one space, control characters and bidi direction controls taken out, trimmed). The
 * remote's answer is not trusted.
 */
export function remoteFolderFailedMessage(err: unknown): string {
	const reason = (err instanceof Error ? err.message : String(err))
		.replace(/\s+/g, ' ')
		.replace(/[\u0000-\u001f\u007f-\u009f\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g, '')
		.trim();
	return openFolderFailedMessage(reason);
}
