/**
 * The Agents window (req 94): a copy of the Rust types sent to the windows, the event names, and
 * the formatting of the usage band, ages, group headings and the waiting count (pure functions).
 * The rows come grouped machine -> place, in the order Rust gave them.
 *
 * The status of a row (symbol + label) is decided in Rust (`display`); its colour is mapped from
 * `status.kind` in `status-color.ts` (Issue #986).
 */
import { listen } from '$lib/events';

/** Rust -> every window. payload = AgentsSnapshot */
export const AGENTS_SNAPSHOT_EVENT = 'agents_snapshot';
/** Rust -> one document window. payload = { session_id } (bring that terminal tab to the front) */
export const AGENTS_SHOW_TERMINAL_EVENT = 'agents_show_terminal';
/** Rust -> the Agents window. payload = AgentsWindowState */
export const AGENTS_WINDOW_STATE_EVENT = 'agents_window_state';

export const NO_SESSIONS_MESSAGE = 'No Claude Code sessions are running.';
/** Req 104 contract 4.2: the small note under the list while nothing has come from the relay. */
export const USAGE_NOT_CONNECTED_MESSAGE = 'Per-session cost and context need the status line relay.';
export const CONNECT_USAGE_LABEL = 'Connect…';
/** The setting to add (contract 9). The current command is a placeholder: the user's settings are never read. */
export const USAGE_RELAY_EXAMPLE = 'vellis --statusline-relay -- <your current command>';
/** The heading of this machine (the same spelling as Rust's THIS_MAC). */
export const THIS_MAC = 'This Mac';

export type StatusDisplay = { symbol: string; label: string; detail: string | null };
export type RowStatus = { kind: string; detail?: unknown };
/** Where a row runs. Only a Vellis row has a window and a tab; the others carry the tty. */
export type Origin =
	| { place: 'vellis'; session_id: number; label: string; root_name: string; tab_title: string }
	/**
	 * `session`: the tmux session's name (Issue #963); Rust leaves the key out when it is not known (None).
	 * `background_id` / `pane_pid` (req 109): a background session attached in this tmux pane (its id and the pane's pid).
	 * `client` (req 110): `'agent_view'` when that pane runs `claude agents` (its title names the session); Rust leaves the
	 * key out for a `claude attach <id>` pane.
	 */
	| { place: 'tmux'; tty: string | null; session?: string | null; background_id?: string; pane_pid?: number; client?: 'agent_view' }
	| { place: 'app'; name: string; tty: string | null }
	/**
	 * `outside_tmux` (req 109): a background session (of this Mac, or of an ssh root's machine) that no tmux pane of its
	 * machine is attached to.
	 */
	| { place: 'background'; tty: string | null; outside_tmux?: boolean }
	| { place: 'other'; tty: string | null };

/** Req 109 (g): the mark of a background session that no tmux pane is attached to. */
export const OUTSIDE_TMUX_MARK = 'Outside tmux';
/** Req 109 (g): what the mark says when the mouse is on it. */
export const OUTSIDE_TMUX_HINT =
	'Not attached in tmux. Claude Code stops this session after a while with nothing attached. Click to attach it in a new tmux session.';

/** Req 109 (g): a background row that no tmux pane is attached to (`outside_tmux` exactly true). */
export function isOutsideTmux(origin: Origin): boolean {
	return origin.place === 'background' && origin.outside_tmux === true;
}

/** Req 109 (e): a tmux row whose pane is attached to a background session. */
export function isAttachedBackground(origin: Origin): boolean {
	return origin.place === 'tmux' && !!origin.background_id;
}

/** Req 134 contract 6: the row of a background session, attached in a tmux pane or not. */
export function isBackgroundSession(origin: Origin): boolean {
	return origin.place === 'background' || isAttachedBackground(origin);
}

/**
 * Req 134 contract 6: a row's place as shown (`text`: rowPlaceText or agentPanelPlace of `origin`), cut around its word
 * `Background`: what comes before and after it. The last one: a tmux session may be named `Background` too. Null for
 * the row of any other session.
 */
export function aroundBackgroundWord(text: string, origin: Origin): { before: string; after: string } | null {
	const at = isBackgroundSession(origin) ? text.lastIndexOf(BACKGROUND_TITLE) : -1;
	return at < 0 ? null : { before: text.slice(0, at), after: text.slice(at + BACKGROUND_TITLE.length) };
}

/** The key of a place group. */
export type PlaceKind =
	| { kind: 'vellis' }
	| { kind: 'tmux' }
	| { kind: 'app'; name: string }
	| { kind: 'background' }
	| { kind: 'other' };

/** One place group: the count is rows.length, `waiting` the rows that wait for the user. */
export interface PlaceGroup {
	kind: PlaceKind;
	title: string;
	waiting: number;
	rows: AgentRow[];
}

/** One machine: This Mac, then the ssh hosts chosen in the Machines sheet (stage 2). `remote` is null for This Mac. */
export interface MachineGroup {
	name: string;
	places: PlaceGroup[];
	remote?: RemoteInfo | null;
	/** Contract 16 (stage 2b): the machine's rows by root (Rust's `MachineGroup::roots`). */
	roots?: RootGroup[];
}

/** Contract 16: the root a row's cwd belongs to (absolute, and written with `~`). */
export interface RowRoot {
	path: string;
	display_path: string;
}

/**
 * Contract 16: one root group of a machine. `path` / `display_path` are null for Other; `parent_hint` is the parent
 * folder, only when another root of the machine has the same name. The count is rows.length.
 */
export interface RootGroup {
	path: string | null;
	display_path: string | null;
	name: string;
	parent_hint: string | null;
	waiting: number;
	rows: AgentRow[];
	/** Req 124 contract 3 no 1: a document window has this root (Show Window). Absent in older lists: no window. */
	has_window?: boolean;
}

/** The mark next to a remote machine's name (the same spelling as Rust's SSH_BADGE). */
export const SSH_BADGE = 'ssh';
export const CONNECTING_NOTE = 'Connecting…';
export const CANT_CONNECT_NOTE = "Can't connect";
export const CANT_READ_NOTE = "Can't read sessions";
/** The button that opens the Machines sheet. */
export const MACHINES_LABEL = 'Machines…';

/** Where a remote machine stands (contract 15 (s4)). */
export type RemotePhase =
	| { kind: 'connecting' }
	| { kind: 'ok' }
	| { kind: 'cant_connect'; reason: string }
	| { kind: 'cant_read'; reason: string }
	/** Req 124 contract 1 no 3: an ssh host not in Machines, shown for its windows only (no session is read). */
	| { kind: 'windows_only' };

/** What a remote machine's heading shows. `stale`: failing, with the last good rows kept (faded). */
export interface RemoteInfo {
	phase: RemotePhase;
	stale: boolean;
	as_of_ms: number | null;
}

/** What `agents_ssh_hosts` answers (the same names as Rust's SshHostList). */
export interface SshHostList {
	config_hosts: string[];
	selected: string[];
	warnings: string[];
}

/** One line of the Machines sheet. */
export interface SheetEntry {
	host: string;
	selected: boolean;
	inConfig: boolean;
}

/** requirements.md #122: running / stalled? (the parent's list) / finished (shown for 3 minutes). */
export type SubagentState = 'running' | 'stalled' | 'finished';

/** One subagent line (the same names as Rust's `subagents::SubagentRow`). */
export interface SubagentRow {
	id: string;
	state: SubagentState;
	status: RowStatus;
	display: StatusDisplay;
	/** The team member's name. */
	team: string | null;
	agent_type: string | null;
	/** One line. */
	description: string | null;
	/** The short name (`Opus 5.5`). */
	model: string | null;
	/** null when not known (a finished one on a remote without creation times): no elapsed time. */
	started_at_ms: number | null;
	finished_at_ms: number | null;
	children: SubagentRow[];
	/** On the 3rd level only: how many are below it, not shown. */
	more: number;
}

export interface SessionUsage {
	model: string | null;
	context_used_percentage: number | null;
	cost_usd: number | null;
	received_at_ms: number;
}

export interface AgentRow {
	key: string;
	kind: string;
	origin: Origin;
	status: RowStatus;
	display: StatusDisplay;
	name: string;
	cwd: string | null;
	session_id: string | null;
	pid: number | null;
	started_at_ms: number | null;
	changed_at_ms: number;
	msg: string | null;
	/** requirements.md #122: the session's subagents (a tree, in the order Rust made). */
	children: SubagentRow[];
	/** How many of them are running (not stalled, not finished). */
	active_children: number;
	usage: SessionUsage | null;
	/** Contract 16: null = Other (no cwd). */
	root?: RowRoot | null;
}

export interface RateWindow {
	used_percentage: number | null;
	resets_at: number | null;
}

export interface UsageState {
	connected: boolean;
	five_hour: RateWindow | null;
	seven_day: RateWindow | null;
	by_session: Record<string, SessionUsage>;
}

export interface AgentsSnapshot {
	machines: MachineGroup[];
	/** Every waiting row on every machine. */
	waiting_count: number;
	usage: UsageState;
	failure: string | null;
	stale: boolean;
	updated_at_ms: number | null;
	generated_at_ms: number;
	/**
	 * Issue #1047: row key → the row's cwd as it is on the disk (written as its cwd is), only for the rows whose
	 * shown cwd was sanitized and whose raw cwd has no control character; for Copy only. Absent when there is none.
	 */
	paths?: Record<string, string>;
}

export interface AgentsWindowState {
	shown: boolean;
	always_on_top: boolean;
}

/** Listens to AGENTS_SNAPSHOT_EVENT. Resolves to the function that stops listening. */
export function subscribeAgentsSnapshot(onSnapshot: (snapshot: AgentsSnapshot) => void): Promise<() => void> {
	return listen<AgentsSnapshot>(AGENTS_SNAPSHOT_EVENT, (event) => onSnapshot(event.payload));
}

/** Contract 5: "tmux (8 · 1 waiting)", or "tmux (8)" when nobody waits. The count is the rows. */
export function placeHeading(group: PlaceGroup): string {
	const count = group.rows.length;
	return group.waiting > 0 ? `${group.title} (${count} · ${group.waiting} waiting)` : `${group.title} (${count})`;
}

/** Contract 16: "product-vellis (5 · 2 waiting)", or "office-yutani (1)" when nobody waits (the rule of placeHeading). */
export function rootHeading(group: RootGroup): string {
	const count = group.rows.length;
	return group.waiting > 0 ? `${group.name} (${count} · ${group.waiting} waiting)` : `${group.name} (${count})`;
}

/**
 * Req 114 contract 2: the tiers of a folded root's summary, first to last (Rust's `rank()`, with error before done
 * inside rank 2). A kind in none of them (unknown, or one the window does not know) is not counted.
 */
const ROOT_SUMMARY_TIERS: readonly (readonly string[])[] = [
	['needs_permission', 'needs_answer', 'sign_in_required', 'needs_you'],
	['working'],
	['error'],
	['done'],
	['idle']
];

/**
 * Req 114 contract 2: the state a folded root heading shows — the first row of the group's order in the first tier
 * any row is in (waiting, then working, error, done, idle); null when every row is unknown or there is none. Only the
 * group's own rows are looked at (not their children). The row's own `status` and `display` are given back as sent.
 */
export function rootSummary(group: RootGroup): { status: RowStatus; display: StatusDisplay } | null {
	for (const kinds of ROOT_SUMMARY_TIERS) {
		const row = group.rows.find((r) => kinds.includes(r.status.kind));
		if (row) return { status: row.status, display: row.display };
	}
	return null;
}

/** The heading of the group of the rows without a root (the same spelling as Rust's OTHER_ROOT_NAME). */
export const OTHER_ROOT_NAME = 'Other';

/** The app name of the Claude desktop app, written "Claude app" (Rust's CLAUDE_APP_NAME). */
const CLAUDE_APP_NAME = 'Claude';

/** The name of the Background place (Rust's PlaceKind::title), also put after a tmux session attached to one (req 109). */
export const BACKGROUND_TITLE = 'Background';

/**
 * req 113 contract 7: whether a tmux row's session has exactly the agent's name (the name Vellis gave the Claude Code
 * it started there). The name then shows once, in the name column, and the place leaves it out.
 */
export function tmuxSessionIsAgentName(origin: Origin, agentName?: string | null): boolean {
	return origin.place === 'tmux' && !!agentName && origin.session === agentName;
}

/**
 * The tmux session part of a tmux row's place: the session's name, with " · Background" after it when the pane is
 * attached to a background session (req 109); null for another place or an unknown (or empty) name. req 113
 * contract 7: a session named exactly as the row's agent (`agentName`) is left out (" · Background" alone stays).
 */
export function tmuxSessionText(origin: Origin, agentName?: string | null): string | null {
	if (origin.place !== 'tmux' || !origin.session) return null;
	const background = isAttachedBackground(origin);
	if (tmuxSessionIsAgentName(origin, agentName)) return background ? BACKGROUND_TITLE : null;
	return background ? `${origin.session} · ${BACKGROUND_TITLE}` : origin.session;
}

/** Contract 16 (t3): the name of a row's place (the rule of Rust's `PlaceKind::title`). */
export function placeTitle(origin: Origin): string {
	switch (origin.place) {
		case 'vellis':
			return 'Vellis';
		case 'tmux':
			return 'tmux';
		case 'app':
			return origin.name === CLAUDE_APP_NAME ? 'Claude app' : origin.name;
		case 'background':
			return BACKGROUND_TITLE;
		case 'other':
			return 'Other';
	}
}

/**
 * Contract 16 (t3): the place column of a row, the place name first: "Vellis · <root> › <tab>",
 * "tmux · <session> · <tty>" (each part only when known, Issue #963), "<place> · <tty>"; the place name
 * alone when nothing else is known. An empty string counts as none. A tmux pane attached to a background
 * session (req 109) has " · Background" after the session's name. req 113 contract 7: a session named exactly as the
 * row's agent (`agentName`) is left out (" · Background" stays).
 */
export function rowPlaceText(origin: Origin, agentName?: string | null): string {
	const parts = [placeTitle(origin)];
	if (origin.place === 'vellis') {
		parts.push(`${origin.root_name} › ${origin.tab_title}`);
	} else {
		const session = tmuxSessionText(origin, agentName);
		if (session) parts.push(session);
		if (origin.tty) parts.push(origin.tty);
	}
	return parts.join(' · ');
}

/** The last folder name of a root ("/" for "/"), as Rust's `root_name`. */
function rootFolderName(path: string): string {
	const trimmed = path.replace(/\/+$/, '');
	if (trimmed === '') return '/';
	return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

/** The folder above a root, written as the root is ("~/old" for "~/old/x"), as Rust's `parent_hint_of`. */
function rootParentHint(root: RowRoot): string {
	const parent = (text: string): string | null => {
		const trimmed = text.replace(/\/+$/, '');
		const at = trimmed.lastIndexOf('/');
		if (at < 0) return null;
		return at === 0 ? '/' : trimmed.slice(0, at);
	};
	return parent(root.display_path) ?? parent(root.path) ?? '/';
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A waiting row: the symbol Rust gives the rows of rank 0. */
const isWaitingRow = (row: AgentRow): boolean => row.display.symbol === '◆';

/**
 * Contract 16: a machine's root groups. Rust's `roots` as they are; without them (the older shape), the rows of
 * the places grouped by their root with the rule of Rust's `group_by_root` (waiting roots first, then by name
 * ignoring case, the same name by path, Other last; a shared name gets the parent folder). The rows keep the
 * places' order.
 */
export function machineRoots(machine: MachineGroup): RootGroup[] {
	if (machine.roots) return machine.roots;
	const named: Array<{ root: RowRoot; rows: AgentRow[] }> = [];
	const other: AgentRow[] = [];
	for (const row of machine.places.flatMap((place) => place.rows)) {
		const root = row.root ?? null;
		if (root === null) {
			other.push(row);
			continue;
		}
		const found = named.find((entry) => entry.root.path === root.path);
		if (found) found.rows.push(row);
		else named.push({ root, rows: [row] });
	}
	const groups: RootGroup[] = named.map(({ root, rows }) => ({
		path: root.path,
		display_path: root.display_path,
		name: rootFolderName(root.path),
		parent_hint: rootParentHint(root),
		waiting: rows.filter(isWaitingRow).length,
		rows
	}));
	for (const g of groups) {
		if (groups.filter((h) => h.name === g.name).length < 2) g.parent_hint = null;
	}
	groups.sort(
		(a, b) =>
			Number(a.waiting === 0) - Number(b.waiting === 0) ||
			compareText(a.name.toLowerCase(), b.name.toLowerCase()) ||
			compareText(a.path ?? '', b.path ?? '')
	);
	if (other.length > 0) {
		groups.push({
			path: null,
			display_path: null,
			name: OTHER_ROOT_NAME,
			parent_hint: null,
			waiting: other.filter(isWaitingRow).length,
			rows: other
		});
	}
	return groups;
}

/** Every row: machines, then places, then rows, in order. */
export function allRows(snapshot: AgentsSnapshot): AgentRow[] {
	return snapshot.machines.flatMap((machine) => machine.places.flatMap((place) => place.rows));
}

/** Contract 10: 0 -> null, n -> "n waiting". */
export function waitingLabel(count: number): string | null {
	if (!Number.isFinite(count) || count <= 0) return null;
	return `${Math.floor(count)} waiting`;
}

const isNumber = (value: number | null | undefined): value is number =>
	typeof value === 'number' && Number.isFinite(value);

/** Contract 8: unknown -> "—", otherwise rounded and kept within 0-100. */
export function formatPercent(value: number | null | undefined): string {
	if (!isNumber(value)) return '—';
	return `${Math.round(Math.min(100, Math.max(0, value)))}%`;
}

/** Contract 8: resets_at (Unix seconds) -> "resets in 2 h 5 min" / "resets in 12 min" / "resets now"; unknown -> "—". */
export function formatResetIn(resetsAtSec: number | null | undefined, nowMs: number): string {
	if (!isNumber(resetsAtSec)) return '—';
	const remainingMs = resetsAtSec * 1000 - nowMs;
	if (remainingMs <= 0) return 'resets now';
	const totalMinutes = Math.ceil(remainingMs / 60_000);
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours === 0) return `resets in ${minutes} min`;
	if (minutes === 0) return `resets in ${hours} h`;
	return `resets in ${hours} h ${minutes} min`;
}

/** Contract 8: the total -> "Estimated $1.23"; unknown -> "—". */
export function formatEstimatedCost(totalUsd: number | null | undefined): string {
	if (!isNumber(totalUsd)) return '—';
	return `Estimated $${totalUsd.toFixed(2)}`;
}

/** Elapsed time: "12 s" / "3 min" / "2 h" / "1 d" (a future time is "0 s"). */
export function formatAge(sinceMs: number, nowMs: number): string {
	const elapsed = Math.max(0, nowMs - sinceMs);
	if (elapsed < 60_000) return `${Math.floor(elapsed / 1000)} s`;
	if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min`;
	if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} h`;
	return `${Math.floor(elapsed / 86_400_000)} d`;
}

/** Contract 6: how old the agents list is, "Last updated 12 s ago". null when never updated. */
export function lastUpdatedLabel(updatedAtMs: number | null, nowMs: number): string | null {
	if (updatedAtMs === null) return null;
	return `Last updated ${formatAge(updatedAtMs, nowMs)} ago`;
}

/** Contracts 8 and 9: the cost of the running sessions (those of `rows` found in usage.by_session). null when none. */
export function estimatedCostTotal(usage: UsageState, rows: readonly AgentRow[]): number | null {
	const seen = new Set<string>();
	let total: number | null = null;
	for (const row of rows) {
		const id = row.session_id;
		if (id === null || seen.has(id)) continue;
		seen.add(id);
		const cost = Object.hasOwn(usage.by_session, id) ? usage.by_session[id].cost_usd : null;
		if (!isNumber(cost)) continue;
		total = (total ?? 0) + cost;
	}
	return total;
}

/** Local time "HH:MM" (24 hours, zero padded). */
export function formatClock(ms: number): string {
	const d = new Date(ms);
	return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Contract 15 (s4): the words in the brackets after a remote machine's name. Connecting… while not read
 * yet; nothing when read; "Can't connect" / "Can't read sessions" when failing, with " · as of HH:MM"
 * once something was read. This Mac (no remote): null.
 */
export function machineNote(remote: RemoteInfo | null | undefined): string | null {
	if (!remote) return null;
	const { phase } = remote;
	if (phase.kind === 'connecting') return CONNECTING_NOTE;
	if (phase.kind === 'ok' || phase.kind === 'windows_only') return null;
	const words = phase.kind === 'cant_connect' ? CANT_CONNECT_NOTE : CANT_READ_NOTE;
	return remote.as_of_ms === null ? words : `${words} · as of ${formatClock(remote.as_of_ms)}`;
}

/** Contract 15 (s4): the one line under a failing machine's heading; null otherwise. */
export function remoteReason(remote: RemoteInfo | null | undefined): string | null {
	return phaseReason(remote?.phase);
}

/** The reason of a failing phase (can't connect / can't read); null otherwise. */
export function phaseReason(phase: RemotePhase | null | undefined): string | null {
	return phase?.kind === 'cant_connect' || phase?.kind === 'cant_read' ? phase.reason : null;
}

/** Contract 15 (s1): the chosen hosts first in their order (those not in the config too), then the rest of the config in file order; each once. */
export function sheetEntries(list: SshHostList): SheetEntry[] {
	const config = new Set(list.config_hosts);
	const seen = new Set<string>();
	const entries: SheetEntry[] = [];
	for (const host of list.selected) {
		if (seen.has(host)) continue;
		seen.add(host);
		entries.push({ host, selected: true, inConfig: config.has(host) });
	}
	for (const host of list.config_hosts) {
		if (seen.has(host)) continue;
		seen.add(host);
		entries.push({ host, selected: false, inConfig: true });
	}
	return entries;
}

/** The sheet's Filter: a case-insensitive substring; blank keeps every entry. */
export function filterEntries(entries: readonly SheetEntry[], filter: string): SheetEntry[] {
	const needle = filter.trim().toLowerCase();
	if (needle === '') return [...entries];
	return entries.filter((entry) => entry.host.toLowerCase().includes(needle));
}

/** The longest host (characters), as in Rust's MAX_REMOTE_HOST_LEN. */
const MAX_REMOTE_HOST_LEN = 255;

/** Issue #1038: a character that is not ASCII (U+0080 or above). */
// eslint-disable-next-line no-control-regex
const NON_ASCII = /[^\u0000-\u007f]/;

/** Issue #1038: why the Other host text cannot be added, when it has a character that is not ASCII. */
export const ADDED_HOST_PROBLEM_NON_ASCII = 'Use only ASCII characters (no Japanese or other non-ASCII text).';
/** Issue #1038: why the Other host text cannot be added, for any other bad shape. */
export const ADDED_HOST_PROBLEM_SHAPE = 'Write the host as [user@]host[:port], without spaces or wildcards.';

/**
 * Contract 15 (s1): a host typed under "Other host", trimmed, when it is one Rust will take
 * (`is_valid_host_target`): `[user@]host[:port]`, ASCII only (#1038), no white space, control characters, `/`,
 * `*`, `?` or `!`, at most 255 characters, a port 1-65535. null otherwise.
 */
export function parseAddedHost(text: string): string | null {
	const target = text.trim();
	if (target === '' || NON_ASCII.test(target) || target.length > MAX_REMOTE_HOST_LEN) return null;
	// eslint-disable-next-line no-control-regex
	if (/[\s\u0000-\u001f\u007f-\u009f\/*?!]/.test(target)) return null;
	const at = target.indexOf('@');
	let rest = target;
	if (at >= 0) {
		const user = target.slice(0, at);
		rest = target.slice(at + 1);
		if (user === '' || user.includes(':') || rest.includes('@')) return null;
	}
	const colon = rest.indexOf(':');
	const host = colon >= 0 ? rest.slice(0, colon) : rest;
	if (host === '') return null;
	if (colon >= 0) {
		const port = rest.slice(colon + 1);
		if (!/^\d+$/.test(port)) return null;
		const n = Number(port);
		if (n < 1 || n > 65535) return null;
	}
	return target;
}

/**
 * Issue #1038: why the Other host text cannot be added (shown under the field), or null when it is blank or can be
 * added. A character that is not ASCII wins over any other bad shape.
 */
export function addedHostProblem(text: string): string | null {
	const target = text.trim();
	if (target === '' || parseAddedHost(target) !== null) return null;
	return NON_ASCII.test(target) ? ADDED_HOST_PROBLEM_NON_ASCII : ADDED_HOST_PROBLEM_SHAPE;
}

/** A check changed: on appends the host once, off removes it; the others keep their order. */
export function toggleHost(selected: readonly string[], host: string, on: boolean): string[] {
	if (on) return selected.includes(host) ? [...selected] : [...selected, host];
	return selected.filter((h) => h !== host);
}
