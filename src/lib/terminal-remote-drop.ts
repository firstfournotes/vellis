/**
 * 要件120: files dropped on a terminal that runs on a remote host are sent to that host
 * (`~/.cache/vellis/drops/<stamp>/<name>` over Vellis's own ssh connection) and the remote
 * paths go in, escaped as for a local drop (Issue #908). The pure rules live here; the
 * wiring is in `TerminalView.svelte` and the sending in Rust (`terminal_send_drop`,
 * `terminal_send_local_drop`).
 *
 * - Which terminal is remote (契約1): ② a tmux tab with a host, ① a plain terminal tab of an
 *   `ssh://` root, ③ a tab whose foreground program (要件111 契約11: a tmux tab of this Mac, its
 *   selected pane's) is ssh to a known destination. Anything else is local and keeps today's
 *   behaviour (契約10).
 * - What is sent (契約2): files only, read from `DataTransfer.files` (any OS); folders are not.
 * - At most 100 MB in one drop (契約7); one short line of progress / notice (契約6).
 */
import type { SshHost } from '$lib/layout/ssh-title';
import { droppedPathsText } from '$lib/terminal';

/** Sends the contents the page read (the raw body made by {@link encodeDropRequest}). */
export const DROP_SEND_COMMAND = 'terminal_send_drop';
/** Sends tree rows of a local root: `{ host, paths }`, Rust reads the files. */
export const DROP_SEND_LOCAL_COMMAND = 'terminal_send_local_drop';
/** The same as Rust's `DROP_MAX_TOTAL_BYTES` (契約7). */
export const DROP_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
/** How long a notice stays (契約6 「数秒」). */
export const DROP_NOTICE_MS = 4000;

export const FOLDERS_MESSAGE = 'Folders cannot be sent.';
export const TOO_LARGE_MESSAGE = 'Files over 100 MB in total cannot be sent.';
export const ANOTHER_HOST_MESSAGE = 'Files from another host cannot be sent.';
/** Rust's answer when the foreground ssh's options change where it connects (契約1 ③; Rust's `UNCLEAR_HOST_MESSAGE`). */
export const UNCLEAR_HOST_MESSAGE = 'Cannot tell which host to send to.';

export function unreadableMessage(name: string): string {
	return `${name} could not be read.`;
}

export function notSentMessage(name: string): string {
	return `${name} could not be sent.`;
}

export function uploadingMessage(count: number, label: string): string {
	return `Uploading ${count} ${count === 1 ? 'file' : 'files'} to ${label}…`;
}

/** The first line of a rejection's reason (an Error's message, a string, anything else as text). */
function firstLine(reason: unknown): string {
	const text = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : String(reason);
	return text.split(/\r?\n|\r/)[0].trim();
}

export function sendFailedMessage(label: string, reason: unknown): string {
	const line = firstLine(reason);
	if (line === TOO_LARGE_MESSAGE || line === UNCLEAR_HOST_MESSAGE) return line;
	return `Could not send to ${label}: ${line}`;
}

// ---------------------------------------------------------------------------
// The host (契約1)
// ---------------------------------------------------------------------------

/** Where to send: `target` goes to Rust, `label` is shown, user / host / port compare hosts (契約9). */
export interface RemoteDropHost {
	target: string;
	label: string;
	user: string | null;
	host: string;
	port: number | null;
}

/** The longest target accepted (Rust's `MAX_REMOTE_HOST_LEN`). */
const MAX_TARGET_LENGTH = 255;

/**
 * `[user@]host[:port]` split, with the same rules as Rust's `is_valid_host_target` (ASCII, no
 * white space, control characters, `/` or wildcards, at most one `@` and one `:`, a port of
 * 1–65535) and no leading `-` (it would read as an ssh option). Anything else is null.
 */
export function hostOfTarget(target: string): RemoteDropHost | null {
	if (!target || target.length > MAX_TARGET_LENGTH || target.startsWith('-')) return null;
	if (/[^\x21-\x7e]/.test(target) || /[*?!/]/.test(target)) return null;
	const at = target.indexOf('@');
	const user = at >= 0 ? target.slice(0, at) : null;
	const rest = at >= 0 ? target.slice(at + 1) : target;
	if (user !== null && (user === '' || user.includes(':') || rest.includes('@'))) return null;
	const colon = rest.indexOf(':');
	const host = colon >= 0 ? rest.slice(0, colon) : rest;
	const portText = colon >= 0 ? rest.slice(colon + 1) : null;
	if (!host || host.startsWith('-')) return null;
	let port: number | null = null;
	if (portText !== null) {
		if (!/^\d+$/.test(portText)) return null;
		port = Number(portText);
		if (port < 1 || port > 65535) return null;
	}
	return { target, label: host, user, host, port };
}

/** The `[user@]host[:port]` of an `ssh://` root as written, or null for any other root. */
export function sshRootTarget(rootUri: string | null | undefined): string | null {
	if (!rootUri || !rootUri.startsWith('ssh://')) return null;
	const rest = rootUri.slice('ssh://'.length);
	const slash = rest.indexOf('/');
	return slash >= 0 ? rest.slice(0, slash) : rest;
}

export interface DropTerminal {
	kind: 'terminal' | 'tmux' | 'claude-attach';
	rootUri?: string | null;
	tmuxHost?: string;
	sshHost?: SshHost | null;
}

/**
 * The host a drop on this terminal goes to, or null for a local terminal (契約1). ② a tmux tab's
 * host, ① a plain terminal tab of an `ssh://` root (before ③: its target carries the port), ③ the
 * foreground ssh destination as typed (a tmux tab of this Mac too, whatever the window's root is).
 * A claude-attach tab runs on this Mac.
 */
export function remoteDropHost(t: DropTerminal): RemoteDropHost | null {
	if (t.kind === 'claude-attach') return null;
	if (t.kind === 'tmux' && t.tmuxHost !== undefined) return hostOfTarget(t.tmuxHost);
	const root = t.kind === 'terminal' ? sshRootTarget(t.rootUri) : null;
	const fromRoot = root === null ? null : hostOfTarget(root);
	if (fromRoot) return fromRoot;
	if (t.sshHost) {
		const { host, user } = t.sshHost;
		return hostOfTarget(user ? `${user}@${host}` : host);
	}
	return null;
}

/** The IPC header naming where the target came from (Rust's `DROP_ROUTE_HEADER`). */
export const DROP_ROUTE_HEADER = 'vellis-drop-route';

/**
 * ① the window's `ssh://` root (also a tmux tab on that root's host, 要件111 契約19), ② a tmux
 * tab's host other than the root's, ③ the foreground ssh.
 */
export type DropRoute = 'root' | 'tmux' | 'ssh';

/**
 * Which of ①②③ the target of `remoteDropHost(t)` counts as, or null when it is null. A tmux tab
 * whose host is the root's is ①: the terminals of an `ssh://` root are tmux tabs there (要件111
 * 契約19), and that host may not be registered. Hosts are compared as written, like Rust's
 * `of_root_or_registered`. Rust uses the route to decide whether ①② may let a target through an
 * unclear foreground ssh.
 */
export function remoteDropRoute(t: DropTerminal): DropRoute | null {
	if (remoteDropHost(t) === null) return null;
	const root = sshRootTarget(t.rootUri);
	if (t.kind === 'tmux') {
		if (t.tmuxHost === undefined) return 'ssh';
		return t.tmuxHost === root ? 'root' : 'tmux';
	}
	return root !== null && hostOfTarget(root) ? 'root' : 'ssh';
}

/** The third argument of `invoke` carrying `route`. */
export function dropRouteOptions(route: DropRoute): { headers: Record<string, string> } {
	return { headers: { [DROP_ROUTE_HEADER]: route } };
}

/**
 * The page hook a gate run drops files through (AC-120-9): `window[GATE_DROP_HOOK](files)` sends
 * them as the front terminal's drop would. Only while the existing dev-build flag
 * `GATE_DROP_FLAG` is on.
 */
export const GATE_DROP_HOOK = '__vellisGateTerminalDrop';
export const GATE_DROP_FLAG = 'devtools_menu';

// ---------------------------------------------------------------------------
// The body of terminal_send_drop (契約2)
// ---------------------------------------------------------------------------

/**
 * The raw body Rust's `decode_drop_request` reads: the header's length (u32, big-endian), the
 * header (`{"host":…,"files":[{"name":…,"size":…}]}` as UTF-8 JSON) and the contents in order.
 */
export function encodeDropRequest(target: string, files: ReadonlyArray<{ name: string; bytes: Uint8Array }>): Uint8Array {
	const header = new TextEncoder().encode(
		JSON.stringify({ host: target, files: files.map((f) => ({ name: f.name, size: f.bytes.length })) })
	);
	const total = 4 + header.length + files.reduce((sum, f) => sum + f.bytes.length, 0);
	const body = new Uint8Array(total);
	new DataView(body.buffer).setUint32(0, header.length, false);
	body.set(header, 4);
	let at = 4 + header.length;
	for (const f of files) {
		body.set(f.bytes, at);
		at += f.bytes.length;
	}
	return body;
}

// ---------------------------------------------------------------------------
// What was dropped (契約2)
// ---------------------------------------------------------------------------

export interface DroppedItem {
	name: string;
	size: number;
	folder: boolean;
	read: () => Promise<Uint8Array>;
}

function readFile(file: File): Promise<Uint8Array> {
	if (typeof file.arrayBuffer === 'function') return file.arrayBuffer().then((b) => new Uint8Array(b));
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
		reader.onerror = () => reject(reader.error ?? new Error('could not be read'));
		reader.readAsArrayBuffer(file);
	});
}

function isFolderEntry(item: DataTransferItem | undefined): boolean {
	try {
		const entry = (item as { webkitGetAsEntry?: () => { isDirectory?: boolean } | null } | undefined)?.webkitGetAsEntry?.();
		return entry?.isDirectory === true;
	} catch {
		return false;
	}
}

/**
 * The dropped files in `DataTransfer.files` order. Whether each is a folder is read here, during
 * the drop (the items cannot be read after it), from the file items in the same order.
 */
export function droppedItems(transfer: { files: ArrayLike<File>; items?: ArrayLike<DataTransferItem> }): DroppedItem[] {
	const fileItems = transfer.items ? Array.from(transfer.items).filter((i) => i?.kind === 'file') : [];
	return Array.from(transfer.files, (file, i) => ({
		name: file.name,
		size: file.size,
		folder: isFolderEntry(fileItems[i]),
		read: () => readFile(file)
	}));
}

// ---------------------------------------------------------------------------
// Sending (契約2・5・6・7)
// ---------------------------------------------------------------------------

/** Rust's answer (`DropReport`). */
export interface DropReport {
	written: string[];
	failed: { name: string; reason: string }[];
	folders: string[];
	unreadable: string[];
}

export function reportNotices(report: DropReport): string[] {
	return [
		...(report.folders.length ? [FOLDERS_MESSAGE] : []),
		...report.unreadable.map(unreadableMessage),
		...report.failed.map((f) => notSentMessage(f.name))
	];
}

export interface DropUi {
	progress(text: string | null): void;
	notice(line: string): void;
	paste(text: string): void;
}

function flush(ui: DropUi, notices: readonly string[]): void {
	if (notices.length) ui.notice(notices.join(' '));
}

/** Sends with `send`, then pastes what was written and tells what was not (steps 4–7). */
async function sendAndPaste(host: RemoteDropHost, count: number, send: () => Promise<DropReport>, ui: DropUi, notices: string[]): Promise<void> {
	ui.progress(uploadingMessage(count, host.label));
	let report: DropReport;
	try {
		report = await send();
	} catch (reason) {
		ui.progress(null);
		notices.push(sendFailedMessage(host.label, reason));
		flush(ui, notices);
		return;
	}
	ui.progress(null);
	if (report.written.length) ui.paste(droppedPathsText(report.written));
	notices.push(...reportNotices(report));
	flush(ui, notices);
}

/** Files dropped from outside the window (Finder): read here, sent in one body. */
export async function sendDroppedFiles(
	host: RemoteDropHost,
	items: readonly DroppedItem[],
	send: (body: Uint8Array) => Promise<DropReport>,
	ui: DropUi
): Promise<void> {
	const notices: string[] = [];
	const files = items.filter((i) => !i.folder);
	if (files.length < items.length) notices.push(FOLDERS_MESSAGE);
	if (files.length === 0) return flush(ui, notices);
	const total = files.reduce((sum, f) => sum + f.size, 0);
	if (total > DROP_MAX_TOTAL_BYTES) {
		notices.push(TOO_LARGE_MESSAGE);
		return flush(ui, notices);
	}
	const read: { name: string; bytes: Uint8Array }[] = [];
	for (const f of files) {
		try {
			read.push({ name: f.name, bytes: await f.read() });
		} catch {
			notices.push(unreadableMessage(f.name));
		}
	}
	const count = read.length;
	if (count === 0) return flush(ui, notices);
	// Encode now and let go of the files read (the body holds their bytes); the send hands the
	// body on and keeps no reference to it, so it is held only once while uploading.
	let body: Uint8Array | null = encodeDropRequest(host.target, read);
	read.length = 0;
	const sendOnce = () => {
		const taken = body as Uint8Array;
		body = null;
		return send(taken);
	};
	await sendAndPaste(host, count, sendOnce, ui, notices);
}

/** Tree rows of a local root: Rust reads the files and sends them. */
export async function sendLocalPaths(
	host: RemoteDropHost,
	paths: readonly string[],
	send: (target: string, paths: string[]) => Promise<DropReport>,
	ui: DropUi
): Promise<void> {
	if (paths.length === 0) return;
	await sendAndPaste(host, paths.length, () => send(host.target, [...paths]), ui, []);
}

// ---------------------------------------------------------------------------
// Tree rows dropped on a terminal (契約9・10)
// ---------------------------------------------------------------------------

export type TreeDropPlan =
	| { kind: 'paste'; paths: string[] }
	| { kind: 'send-local'; host: RemoteDropHost; paths: string[] }
	| { kind: 'notice'; message: string };

function sameHost(a: RemoteDropHost, b: RemoteDropHost): boolean {
	return a.user === b.user && a.host === b.host && a.port === b.port;
}

/**
 * A local terminal pastes as today; a local root's rows go to a remote terminal through Rust; an
 * ssh root's rows paste their remote paths on a terminal of the same host (user, host and port as
 * written) and are not sent anywhere else.
 */
export function treeDropPlan(rootUri: string | null | undefined, host: RemoteDropHost | null, paths: readonly string[]): TreeDropPlan {
	if (!host) return { kind: 'paste', paths: [...paths] };
	const root = sshRootTarget(rootUri);
	if (root === null) return { kind: 'send-local', host, paths: [...paths] };
	const rootHost = hostOfTarget(root);
	if (rootHost && sameHost(rootHost, host)) return { kind: 'paste', paths: [...paths] };
	return { kind: 'notice', message: ANOTHER_HOST_MESSAGE };
}
