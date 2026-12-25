/**
 * The Sessions panel (req 111): the rows it shows, made from the tmux sessions (`tmux_list`, each with the agents Rust
 * attached to it) and the agents' sessions (`agent_panel_list`). Pure functions.
 *
 * - One tmux session is one row; an agent running outside tmux is one row of its own (contract 2).
 * - A tmux session's kind is decided from what runs in its panes now, on every read (contract 3): never kept anywhere,
 *   so a Terminal session turns Claude Code when `claude` starts in it and back when it ends.
 * - The state's symbol and words are the Agents panel's (req 102 contract 6); the order of a session's agents is its
 *   rank (`agentPanelRank`, then the newest start).
 */
import type { TmuxOpened, TmuxSessionRow } from '$lib/tmux-panel';
import { isOutsideTmux, type AgentRow, type RowStatus, type StatusDisplay } from '$lib/agents/snapshot';
import {
	agentPanelFolderView,
	agentPanelName,
	agentPanelPlace,
	agentPanelRank,
	sortAgentPanelRows,
	subagentLabel
} from '$lib/agents/agent-panel';
import { sanitizeUntrustedText } from '$lib/untrusted-text';
import { agentRowMenuItems, FOLDER_PATH_UNKNOWN, type AgentRowMenuAction, type AgentRowMenuItem } from '$lib/agents/agent-row-menu';

export type SessionKind = 'claude' | 'codex' | 'terminal';

/** Contract 4・18: the kind's words. */
export const SESSION_KIND_LABELS: Record<SessionKind, string> = { claude: 'Claude Code', codex: 'Codex', terminal: 'Terminal' };
/** Contract 4: the kind's mark, shown with its words (never colour alone). */
export const SESSION_KIND_MARKS: Record<SessionKind, string> = { claude: '✳', codex: '◇', terminal: '❯' };
/** Addendum a 2: a session whose pane shows only `claude agents` (not known to be attached to anything). */
export const AGENT_VIEW_MARK = 'agent view';
/** Contract 6: no row. */
export const SESSIONS_EMPTY_MESSAGE = 'No sessions in this folder.';

/** The state of the `agent view` row that is not known to be attached (req 109 contract 2): not counted for a kind. */
const NO_STATE = 'no_state';

/** The agent kind of a row: 'codex' → Codex, anything else → Claude Code (the Agents panel's rule). */
function agentKind(row: AgentRow): 'claude' | 'codex' {
	return row.kind === 'codex' ? 'codex' : 'claude';
}

/** The agents that count for a session's kind and state, in their rank order. */
function countedAgents(agents: readonly AgentRow[]): AgentRow[] {
	return sortAgentPanelRows(agents.filter((row) => row.status.kind !== NO_STATE));
}

/**
 * Contract 3 no 1: a tmux session's kind from the agents in its panes. The `agent view` rows with no state do not
 * count; with none counted, 'terminal'; otherwise the kind of the one that comes first by rank (then the newest start).
 */
export function sessionKindOf(agents: readonly AgentRow[]): SessionKind {
	return kindOfLead(countedAgents(agents)[0] ?? null);
}

function kindOfLead(lead: AgentRow | null): SessionKind {
	return lead ? agentKind(lead) : 'terminal';
}

/** A child row (contract 2 no 3): one agent of a tmux session that runs two or more. */
export interface SessionChild {
	key: string;
	agent: AgentRow;
	kind: 'claude' | 'codex';
	name: string;
	status: RowStatus;
	display: StatusDisplay;
	subagents: string | null;
}

export interface SessionRow {
	/** A tmux session's row / an agent's session outside tmux. */
	type: 'tmux' | 'agent';
	/** tmux: `tmux:<session id>`; agent: the agent row's key. */
	key: string;
	kind: SessionKind;
	kindLabel: string;
	/** tmux: the session's name; agent: the agent's name. */
	name: string;
	/** A tmux row's leading agent's name, when it is not the session's name (req 113 contract 5: shown once). */
	agentName: string | null;
	/** The agent rows and the tmux rows with an agent (the leading one's); none for Terminal. */
	status: RowStatus | null;
	display: StatusDisplay | null;
	/** The state waits for the user (rank 0). */
	waiting: boolean;
	/** A Terminal tmux row's pane title. */
	title: string | null;
	folder: string;
	worktree: boolean;
	opened: TmuxOpened | null;
	/** Where an agent outside tmux runs (`Background`, `iTerm`…); none for a tmux row. */
	place: string | null;
	outsideTmux: boolean;
	/** A tmux row whose only agents are `agent view` rows with no state (addendum a 2). */
	agentView: boolean;
	subagents: string | null;
	/** A tmux row with two or more counted agents: all of them in rank order. */
	children: SessionChild[];
	/** Contract 5: tmux: its last activity; agent: when it started (0 when unknown). In ms. */
	lastActivityMs: number;
	tmux: TmuxSessionRow | null;
	/** agent: its row; tmux: the leading agent's row, if any. */
	agent: AgentRow | null;
}

export interface SessionRowsInput {
	/** `tmux_list`'s rows (with the agents Rust attached). */
	tmuxRows: readonly TmuxSessionRow[];
	/** `agent_panel_list`'s rows. */
	agentRows: readonly AgentRow[];
	/** `agent_panel_list`'s rootDisplay. */
	rootDisplay: string;
	/** `agent_panel_list`'s worktrees. */
	worktrees?: Record<string, string>;
}

function childOf(agent: AgentRow): SessionChild {
	return {
		key: agent.key,
		agent,
		kind: agentKind(agent),
		name: agentPanelName(agent),
		status: agent.status,
		display: agent.display,
		subagents: subagentLabel(agent.active_children)
	};
}

/**
 * One tmux session's row (contract 2・3): its kind, state and `agent view` mark from the agents Rust attached to it now.
 * Nothing given is changed.
 */
export function tmuxSessionRow(tmux: TmuxSessionRow): SessionRow {
	const agents = tmux.agents ?? [];
	const counted = countedAgents(agents);
	const lead = counted[0] ?? null;
	const kind = kindOfLead(lead);
	const leadName = lead ? agentPanelName(lead) : null;
	return {
		type: 'tmux',
		key: `tmux:${tmux.id}`,
		kind,
		kindLabel: SESSION_KIND_LABELS[kind],
		name: tmux.name,
		// Rust sanitizes the agent's name, not tmux's (Issue #1080): the same name as shown is not shown twice either.
		agentName: leadName !== null && leadName !== tmux.name && leadName !== sanitizeUntrustedText(tmux.name) ? leadName : null,
		status: lead ? lead.status : null,
		display: lead ? lead.display : null,
		waiting: lead ? agentPanelRank(lead.status) === 0 : false,
		title: lead ? null : tmux.title,
		folder: tmux.folder,
		worktree: false,
		opened: tmux.opened,
		place: null,
		outsideTmux: false,
		agentView: !lead && agents.some((row) => row.status.kind === NO_STATE),
		subagents: lead ? subagentLabel(lead.active_children) : null,
		children: counted.length >= 2 ? counted.map(childOf) : [],
		lastActivityMs: tmux.activity * 1000,
		tmux,
		agent: lead
	};
}

function agentSessionRow(agent: AgentRow, rootDisplay: string, worktrees: Record<string, string> | undefined): SessionRow {
	const kind = agentKind(agent);
	const folder = agentPanelFolderView(agent.cwd, rootDisplay, worktrees?.[agent.key]);
	return {
		type: 'agent',
		key: agent.key,
		kind,
		kindLabel: SESSION_KIND_LABELS[kind],
		name: agentPanelName(agent),
		agentName: null,
		status: agent.status,
		display: agent.display,
		waiting: agentPanelRank(agent.status) === 0,
		title: null,
		folder: folder.text,
		worktree: folder.worktree,
		opened: null,
		place: agentPanelPlace(agent.origin, agent.name),
		outsideTmux: isOutsideTmux(agent.origin),
		agentView: false,
		subagents: subagentLabel(agent.active_children),
		children: [],
		lastActivityMs: agent.started_at_ms ?? 0,
		tmux: null,
		agent
	};
}

/**
 * Contract 2・6: one row per tmux session, and one per agent row that no tmux row holds (the range is the union of the
 * two lists). In `sortSessionRows`'s order. Nothing given is changed.
 */
export function buildSessionRows(input: SessionRowsInput): SessionRow[] {
	const held = new Set<string>();
	for (const tmux of input.tmuxRows) for (const agent of tmux.agents ?? []) held.add(agent.key);
	const rows = [
		...input.tmuxRows.map(tmuxSessionRow),
		...input.agentRows.filter((agent) => !held.has(agent.key)).map((agent) => agentSessionRow(agent, input.rootDisplay, input.worktrees))
	];
	return sortSessionRows(rows);
}

/** Contract 5: the waiting rows first, then the newest last activity; the same as they came. A new array. */
export function sortSessionRows(rows: readonly SessionRow[]): SessionRow[] {
	return rows
		.map((row, index) => ({ row, index }))
		.sort((a, b) => {
			if (a.row.waiting !== b.row.waiting) return a.row.waiting ? -1 : 1;
			if (a.row.lastActivityMs !== b.row.lastActivityMs) return b.row.lastActivityMs - a.row.lastActivityMs;
			return a.index - b.index;
		})
		.map(({ row }) => row);
}

const item = (action: AgentRowMenuAction, label: string, reason: string | null = null): AgentRowMenuItem => ({
	action,
	label,
	enabled: reason === null,
	reason
});

/**
 * Contract 14: a tmux session's row — Open, Open and Detach Others, Copy Folder Path (greyed when its folder is not
 * known), Rename Session… (an ssh root's window too, req 113 contract 8), End Session… (the whole session). An agent's row
 * outside tmux — the items of req 110 (`agentRowMenuItems`).
 */
export function sessionRowMenuItems(row: SessionRow, options: { remote?: boolean } = {}): AgentRowMenuItem[] {
	if (row.type === 'agent' && row.agent) return agentRowMenuItems(row.agent, options);
	return [
		item('open', 'Open'),
		item('open-detach', 'Open and Detach Others'),
		item('copy-folder', 'Copy Folder Path', row.tmux?.path ? null : FOLDER_PATH_UNKNOWN),
		item('rename', 'Rename Session…'),
		item('end', 'End Session…')
	];
}
