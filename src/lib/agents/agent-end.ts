/**
 * Req 110: End Session… on a row of the Agents panel and of the Agents window (the one function both use, contract 1).
 * Which rows can be ended and why the others cannot (contracts 3-6), the sheet that asks first (contract 2), and the
 * press itself: the page sends the row's key only; Rust looks the row up again and decides what ends (`agents_end_session`).
 */
import { message } from '@tauri-apps/plugin-dialog';
import { SvelteSet } from 'svelte/reactivity';
import { invoke } from '$lib/ipc';
import { END_SESSION_BUTTON, END_SESSION_CANCEL } from '$lib/tmux-panel';
import { isAttachedBackground, placeTitle, type AgentRow } from './snapshot';

/** The title of the sheet that asks before a row is ended. */
export const END_AGENT_SESSION_TITLE = 'End Agent Session?';

/** Why End Session… is greyed on a row of another machine (stage 2 ends those). */
export const END_SESSION_REMOTE_UNAVAILABLE = 'Ending a session on another machine is not available yet.';

/** Why End Session… is greyed on a row that is being ended (from End Session on the sheet until Rust answers). */
export const END_SESSION_IN_PROGRESS = 'Ending this session…';

/** The keys of the rows this window is ending now (this window only; Rust guards across windows; reactive, so an open menu follows it). */
const endingKeys = new SvelteSet<string>();

/** Whether the row `key` is being ended now (End Session was chosen and Rust has not answered yet). */
export function isEndingAgentRow(key: string): boolean {
	return endingKeys.has(key);
}

/** Contract 6: why an Other row (outside tmux, in another app's terminal) is not ended. Rust's `CANNOT_END_OTHER_MESSAGE`. */
export const CANNOT_END_OTHER_MESSAGE = "Running outside tmux in another app's terminal — it can't be ended here.";

/** Contract 6: a row running where Vellis does not end it. The same sentence as Rust's `cannot_end_message`. */
export function cannotEndMessage(place: string): string {
	return `Running in ${place} — it can't be ended here.`;
}

/** Whether End Session… can be chosen on a row, and why not. */
export interface AgentEndState {
	enabled: boolean;
	reason: string | null;
}

/** Contracts 3-6: tmux and Background rows of this Mac can be ended; any other row is greyed, with the reason. */
export function agentEndState(row: AgentRow, options: { remote?: boolean } = {}): AgentEndState {
	if (options.remote) return { enabled: false, reason: END_SESSION_REMOTE_UNAVAILABLE };
	if (isEndingAgentRow(row.key)) return { enabled: false, reason: END_SESSION_IN_PROGRESS };
	switch (row.origin.place) {
		case 'tmux':
		case 'background':
			return { enabled: true, reason: null };
		case 'other':
			return { enabled: false, reason: CANNOT_END_OTHER_MESSAGE };
		default:
			return { enabled: false, reason: cannotEndMessage(placeTitle(row.origin)) };
	}
}

/** Contract 2: the words of the sheet: the row's name and what ends with it. */
export function endAgentSessionMessage(row: AgentRow): string {
	const name = `"${row.name}"`;
	const origin = row.origin;
	// A `claude agents` pane shows the other background sessions too: Rust removes the session only, the pane stays.
	if (origin.place === 'tmux' && isAttachedBackground(origin) && origin.client !== 'agent_view') {
		return (
			`${name} will be ended: its background session is removed (with its worktree, when it runs in one), ` +
			`then the tmux pane attached to it is closed. The conversation is kept.`
		);
	}
	if (origin.place === 'tmux' && !isAttachedBackground(origin)) {
		const session = origin.session ? `the tmux session "${origin.session}"` : 'its tmux session';
		return `${name} will be ended: its tmux pane is closed. When it is the only pane, ${session} ends too.`;
	}
	return `${name} will be ended: its background session is removed (with its worktree, when it runs in one). The conversation is kept.`;
}

/** What `agents_end_session` answers (Rust's AgentEndAnswer). */
export type AgentEndAnswer = { action: 'ended' } | { action: 'notice'; text: string } | { action: 'nothing' };

export interface AgentEndHandlers {
	/** One line to show (Rust refused, or the call failed). */
	onNotice?: (text: string) => void;
	/** The lists are to be read again (after every answer of Rust). */
	onRefresh?: () => void;
}

function messageOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/**
 * Contracts 2-7: ask with the sheet, and only on End Session send the row's key to Rust. A greyed row starts nothing.
 * While Rust has not answered, the row is held as being ended (its End Session… is greyed and a press does nothing).
 * After Rust answered (whatever it answered), the row is freed and the lists are read again. This never throws.
 */
export async function endAgentRow(row: AgentRow, handlers: AgentEndHandlers, options: { remote?: boolean } = {}): Promise<void> {
	if (!agentEndState(row, options).enabled) return;
	let answer: unknown;
	try {
		answer = await message(endAgentSessionMessage(row), {
			title: END_AGENT_SESSION_TITLE,
			kind: 'warning',
			buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL }
		});
	} catch {
		return;
	}
	// Another press of the same row may have been answered while this sheet was up: only one end at a time.
	if (answer !== END_SESSION_BUTTON || isEndingAgentRow(row.key)) return;
	endingKeys.add(row.key);
	try {
		const ended = await invoke<AgentEndAnswer | null>('agents_end_session', { key: row.key });
		if (ended?.action === 'notice') handlers.onNotice?.(ended.text);
	} catch (err) {
		handlers.onNotice?.(messageOf(err));
	} finally {
		endingKeys.delete(row.key);
	}
	handlers.onRefresh?.();
}
