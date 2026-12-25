/**
 * 要件121: files and folders dropped from the OS onto the Explorer of an `ssh://` root window are sent to that
 * folder on the remote machine (docs/requirements/req-121.md).
 *
 * The pure part (where to send, reading the dropped tree, the shape handed to Rust, the texts) and the later half
 * of a drop (`uploadDroppedToRemote`: check → the same-name dialog → send in chunks → progress → reveal). The
 * component (Explorer.svelte) owns the screen: the drop events, the dialog, the progress line and the queue.
 * The Rust side (src-tauri/src/commands/explorer_upload.rs) checks the destination and the limits again.
 */
import { invoke } from '$lib/ipc';
import { parentUri } from '$lib/uri';

/** The most bytes sent in one drop (契約7. Rust's upload_begin refuses more too). */
export const OVER_LIMIT = 1024 ** 3;
export const OVER_LIMIT_MESSAGE = 'Items over 1 GB in total cannot be sent.';
/** How long a notice (done / failed / over the limit) stays on the progress line (契約6「数秒」). */
export const UPLOAD_NOTICE_MS = 4000;
/** The gate run's page hook (AC-121-9). Only while the existing dev-build flag `devtools_menu` is on. */
export const GATE_EXPLORER_DROP_HOOK = '__vellisGateExplorerDrop';
/** The HTTP header that carries the uploadId with a chunk (the chunk itself is the raw body). */
export const UPLOAD_ID_HEADER = 'vellis-upload-id';
/** One chunk (1 MiB). A file is read slice by slice, never whole. */
export const CHUNK_BYTES = 1024 * 1024;

export type DroppedNode =
	| { kind: 'file'; name: string; size: number; file: Blob }
	| { kind: 'dir'; name: string; children: DroppedNode[] };
export interface DroppedTree {
	nodes: DroppedNode[];
	skipped: number;
}

/** What Rust's explorer_upload_conflicts takes (serde: tag = "kind", camelCase). */
export type UploadItem = { relPath: string; kind: 'dir' } | { relPath: string; kind: 'file'; size: number };
export type Resolution = 'replace' | 'keepBoth';
export interface UploadConflict {
	relPath: string;
	existing: string;
}
export type ConflictAnswer = Resolution | 'stop';

// ---------------------------------------------------------------------------
// Where to send (契約1・2)
// ---------------------------------------------------------------------------

/** A URI's path has an empty, `.` or `..` segment (it may point outside the root). */
function hasUnsafeSegment(uri: string): boolean {
	const at = uri.indexOf('://');
	const slash = uri.indexOf('/', at + 3);
	if (slash < 0) return false;
	const segments = uri.slice(slash + 1).split('/');
	if (segments.length && segments[segments.length - 1] === '') segments.pop();
	return segments.some((s) => s === '' || s === '.' || s === '..');
}

/** `uri` is the root or under it (same scheme, user, host and port). */
function isWithinRoot(root: string, uri: string): boolean {
	const base = root.replace(/\/+$/, '');
	return uri === root || uri === base || uri.startsWith(`${base}/`);
}

/**
 * The folder a drop goes to: the folder row itself, a file row's folder, or the root for the empty space.
 * Null on a local root (nothing is done) and for anything outside the root.
 */
export function resolveDropTarget(a: { root: string; rowUri: string | null; rowKind: 'dir' | 'file' | null }): string | null {
	const { root, rowUri, rowKind } = a;
	if (!root.startsWith('ssh://')) return null;
	if (rowUri === null) return root;
	if (rowKind === null) return null;
	if (hasUnsafeSegment(rowUri) || !isWithinRoot(root, rowUri)) return null;
	if (rowKind === 'dir') return rowUri;
	const parent = parentUri(rowUri);
	if (parent === null || parent.length <= root.replace(/\/+$/, '').length) return root;
	return isWithinRoot(root, parent) ? parent : null;
}

// ---------------------------------------------------------------------------
// Reading the dropped tree (契約3・6)
// ---------------------------------------------------------------------------

interface EntryLike {
	isFile?: boolean;
	isDirectory?: boolean;
	name?: string;
	file?: (ok: (f: File) => void, err?: (e: unknown) => void) => void;
	createReader?: () => { readEntries: (ok: (entries: EntryLike[]) => void, err?: (e: unknown) => void) => void };
}

interface ItemLike {
	kind?: string;
	webkitGetAsEntry?: () => EntryLike | null;
}

/**
 * A name that must not be sent: empty, `.`, `..`, with `/`, or with a control character (the same set as Rust's
 * `char::is_control`: U+0000〜U+001F and U+007F〜U+009F, so Rust never refuses the whole send for one name).
 */
function isUnsafeName(name: unknown): boolean {
	if (typeof name !== 'string') return true;
	// eslint-disable-next-line no-control-regex
	return name === '' || name === '.' || name === '..' || name.includes('/') || /[\u0000-\u001f\u007f-\u009f]/.test(name);
}

function fileOf(entry: EntryLike): Promise<File> {
	return new Promise((resolve, reject) => {
		try {
			entry.file!(resolve, reject);
		} catch (err) {
			reject(err);
		}
	});
}

async function readAllEntries(entry: EntryLike): Promise<EntryLike[]> {
	const reader = entry.createReader!();
	const all: EntryLike[] = [];
	for (;;) {
		const part = await new Promise<EntryLike[]>((resolve, reject) => {
			try {
				reader.readEntries(resolve, reject);
			} catch (err) {
				reject(err);
			}
		});
		if (!part || part.length === 0) return all;
		all.push(...part);
	}
}

async function readEntry(entry: EntryLike | null): Promise<{ node: DroppedNode | null; skipped: number }> {
	if (!entry || isUnsafeName(entry.name)) return { node: null, skipped: 1 };
	const name = entry.name as string;
	if (entry.isFile === true && typeof entry.file === 'function') {
		try {
			const file = await fileOf(entry);
			return { node: { kind: 'file', name, size: file.size, file }, skipped: 0 };
		} catch {
			return { node: null, skipped: 1 };
		}
	}
	if (entry.isDirectory === true && typeof entry.createReader === 'function') {
		let children: EntryLike[];
		try {
			children = await readAllEntries(entry);
		} catch {
			return { node: null, skipped: 1 };
		}
		const read = await readEntries(children);
		return { node: { kind: 'dir', name, children: read.nodes }, skipped: read.skipped };
	}
	// Neither a file nor a folder (a symbolic link): not sent.
	return { node: null, skipped: 1 };
}

async function readEntries(entries: Array<EntryLike | null>): Promise<DroppedTree> {
	const nodes: DroppedNode[] = [];
	let skipped = 0;
	for (const entry of entries) {
		const r = await readEntry(entry);
		if (r.node) nodes.push(r.node);
		skipped += r.skipped;
	}
	return { nodes, skipped };
}

/**
 * The dropped files and folders as a tree. Every `webkitGetAsEntry()` is called here, before the first await
 * (the items cannot be read once the drop event is over). Items that are not files (text, URLs) are not counted;
 * what cannot be read, symbolic links and unsafe names are counted in `skipped` (a skipped folder counts as one).
 */
export function readDroppedTree(items: ArrayLike<unknown>): Promise<DroppedTree> {
	const entries: Array<EntryLike | null> = [];
	for (let i = 0; i < items.length; i++) {
		const item = items[i] as ItemLike | null | undefined;
		if (!item || item.kind !== 'file') continue;
		try {
			entries.push(item.webkitGetAsEntry?.() ?? null);
		} catch {
			entries.push(null);
		}
	}
	return readEntries(entries);
}

/** Each item of the tree in pre-order with `/`-joined paths, and a file's contents beside it. */
function walkTree(nodes: DroppedNode[], prefix = '', out: Array<{ item: UploadItem; file?: Blob }> = []) {
	for (const n of nodes) {
		const relPath = prefix ? `${prefix}/${n.name}` : n.name;
		if (n.kind === 'file') out.push({ item: { relPath, kind: 'file', size: n.size }, file: n.file });
		else {
			out.push({ item: { relPath, kind: 'dir' } });
			walkTree(n.children, relPath, out);
		}
	}
	return out;
}

/** The tree in pre-order (a folder before its contents), with `/`-joined paths. */
export function flattenTree(nodes: DroppedNode[]): UploadItem[] {
	return walkTree(nodes).map((e) => e.item);
}

export function totalBytes(nodes: DroppedNode[]): number {
	return nodes.reduce((sum, n) => sum + (n.kind === 'file' ? n.size : totalBytes(n.children)), 0);
}

// ---------------------------------------------------------------------------
// Texts (契約6・7・8)
// ---------------------------------------------------------------------------

/** An amount of data, e.g. `12.3 MB`. */
export const mb = (bytes: number) => `${(bytes / 2 ** 20).toFixed(1)} MB`;

export function formatProgress(current: number, total: number, doneBytes: number, totalBytes: number): string {
	return `Uploading ${current} of ${total} · ${mb(doneBytes)} of ${mb(totalBytes)}`;
}

export function formatDone(count: number, folderName: string, skipped: number): string {
	const base = `Uploaded ${count} ${count === 1 ? 'item' : 'items'} to ${folderName}`;
	return skipped > 0 ? `${base} · ${skipped} skipped` : base;
}

export function formatFailure(host: string, reason: string): string {
	return `Could not upload to ${host}: ${reason}`;
}

/** The host of an `ssh://` URI without the user and the port (what the failure shows). */
export function hostOfRoot(root: string): string {
	const rest = root.replace(/^ssh:\/\//, '');
	const authority = rest.split('/')[0];
	const host = authority.slice(authority.lastIndexOf('@') + 1);
	return host.replace(/:\d*$/, '');
}

/** The name of a folder URI (its last path segment; the host when it is `/`). */
export function folderNameOf(uri: string): string {
	const trimmed = uri.replace(/\/+$/, '');
	const at = trimmed.indexOf('://');
	const slash = trimmed.indexOf('/', at + 3);
	if (slash < 0) return hostOfRoot(uri);
	return trimmed.slice(trimmed.lastIndexOf('/') + 1) || hostOfRoot(uri);
}

/** The first line of a rejection's reason. */
function reasonOf(err: unknown): string {
	const text =
		err instanceof Error
			? err.message
			: typeof err === 'string'
				? err
				: err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string'
					? (err as { message: string }).message
					: String(err);
	return text.split(/\r?\n|\r/)[0].trim();
}

// ---------------------------------------------------------------------------
// The later half of a drop (契約3〜9)
// ---------------------------------------------------------------------------

export type UploadStatus = { kind: 'progress'; text: string } | { kind: 'notice'; text: string };

/** What the screen does for one send. */
export interface UploadUi {
	/** The in-page dialog for the same names (once per drop). */
	ask(conflicts: UploadConflict[], destDir: string): Promise<ConflictAnswer>;
	/** The progress line: progress (with Stop), a notice for a few seconds, or nothing. */
	show(status: UploadStatus | null): void;
	/** Stop was pressed on the progress line during this send. */
	stopped(): boolean;
	/** After a send: read the folder again, open it and select the first item sent (its final name). */
	reveal(destDir: string, firstName: string | null): Promise<void> | void;
}

/** A file whose bytes on disk no longer match the size it had when dropped (it grew or shrank meanwhile). */
export const FILE_CHANGED_MESSAGE = 'A file changed while it was being sent.';

export type UploadOutcome = 'done' | 'stopped' | 'failed' | 'over-limit' | 'cancelled' | 'empty';

function readSlice(blob: Blob): Promise<Uint8Array> {
	if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((b) => new Uint8Array(b));
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
		reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
		reader.readAsArrayBuffer(blob);
	});
}

/**
 * Sends one dropped tree to `destDir` (a folder URI under `root`): the limit, the same names (the dialog once),
 * then one open send on the Rust side, folder by folder and file by file in pre-order, each file in 1 MiB chunks
 * (the next after the previous returns). Stop and failures abort the send on the Rust side (the current file's
 * temporary name is removed; what was finished stays).
 */
export async function uploadDroppedToRemote(root: string, destDir: string, tree: DroppedTree, ui: UploadUi): Promise<UploadOutcome> {
	const total = totalBytes(tree.nodes);
	if (total > OVER_LIMIT) {
		ui.show({ kind: 'notice', text: OVER_LIMIT_MESSAGE });
		return 'over-limit';
	}
	const entries = walkTree(tree.nodes);
	const items = entries.map((e) => e.item);
	const folderName = folderNameOf(destDir);
	if (items.length === 0) {
		if (tree.skipped > 0) ui.show({ kind: 'notice', text: formatDone(0, folderName, tree.skipped) });
		return 'empty';
	}
	const host = hostOfRoot(root);
	const fail = (err: unknown): UploadOutcome => {
		ui.show({ kind: 'notice', text: formatFailure(host, reasonOf(err)) });
		return 'failed';
	};

	let resolution: Resolution = 'replace';
	try {
		const conflicts = await invoke<UploadConflict[]>('explorer_upload_conflicts', { root, destDir, items });
		if (Array.isArray(conflicts) && conflicts.length > 0) {
			const answer = await ui.ask(conflicts, destDir);
			if (answer === 'stop') return 'cancelled';
			resolution = answer;
		}
	} catch (err) {
		return fail(err);
	}

	let uploadId: unknown;
	try {
		uploadId = await invoke('explorer_upload_begin', { root, destDir, resolution, totalBytes: total });
	} catch (err) {
		return fail(err);
	}

	const abort = async () => {
		try {
			await invoke('explorer_upload_abort', { uploadId });
		} catch {
			// The send is over either way (a cut connection is not a second failure).
		}
	};
	const stopNow = async (): Promise<UploadOutcome> => {
		await abort();
		ui.show(null);
		return 'stopped';
	};

	const headers = { [UPLOAD_ID_HEADER]: String(uploadId) };
	let doneBytes = 0;
	let firstName: string | null = null;
	try {
		for (let i = 0; i < items.length; i++) {
			if (ui.stopped()) return await stopNow();
			const item = items[i];
			ui.show({ kind: 'progress', text: formatProgress(i + 1, items.length, doneBytes, total) });
			let finalPath: string;
			if (item.kind === 'dir') {
				finalPath = String(await invoke<string>('explorer_upload_make_dir', { uploadId, relPath: item.relPath }));
			} else {
				await invoke('explorer_upload_file_start', { uploadId, relPath: item.relPath });
				const blob = entries[i].file!;
				for (let at = 0; at < item.size; at += CHUNK_BYTES) {
					if (ui.stopped()) return await stopNow();
					const end = Math.min(at + CHUNK_BYTES, item.size);
					const body = await readSlice(blob.slice(at, end));
					// A file that shrank or grew after the drop is not reported as sent (no name, no finish).
					if (body.length !== end - at) throw new Error(FILE_CHANGED_MESSAGE);
					await invoke('explorer_upload_chunk', body, { headers });
					if (ui.stopped()) return await stopNow();
					doneBytes += body.length;
					ui.show({ kind: 'progress', text: formatProgress(i + 1, items.length, doneBytes, total) });
				}
				finalPath = String(await invoke<string>('explorer_upload_file_end', { uploadId }));
			}
			if (i === 0) firstName = finalPath.split('/')[0];
		}
		await invoke('explorer_upload_finish', { uploadId });
	} catch (err) {
		await abort();
		return fail(err);
	}

	try {
		await ui.reveal(destDir, firstName);
	} catch {
		// Sent; the list catches up with the next reload.
	}
	ui.show({ kind: 'notice', text: formatDone(items.length, folderName, tree.skipped) });
	return 'done';
}

/** Runs tasks one at a time in the order given (drops in a row on the same window, 契約6). */
export function createUploadQueue(): { run(task: () => Promise<unknown>): Promise<void> } {
	let tail: Promise<void> = Promise.resolve();
	return {
		run(task) {
			const next = tail.then(task).then(
				() => undefined,
				() => undefined
			);
			tail = next;
			return next;
		}
	};
}

/**
 * The window's one queue of sends (a module lives once per window). It outlives the Explorer component: hiding the
 * EXPLORER (the component is destroyed) does not stop a send or drop the ones waiting, and an Explorer made again
 * waits for them (one open send per window on the Rust side).
 */
export const windowUploadQueue = createUploadQueue();
