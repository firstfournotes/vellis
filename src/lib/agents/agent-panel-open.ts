/**
 * Opening a row of the Agents list in this document window (req 102 contract 7, req 103 contract 4): a press in
 * the Agents panel and a row handed over by the Agents window take this one function.
 *
 * Only the row's key is sent: Rust looks the row up again in its latest list and answers what to open. Not to be
 * imported from the Agents window (`agent_panel_open` is a command of the document windows).
 */
import { invoke } from '$lib/ipc';
import type { AgentPanelOpenAnswer } from './agent-panel';

export interface AgentRowOpenHandlers {
	/**
	 * Open a tmux session the way of req 95 contract 6. `host`: the session is on that SSH machine (an ssh root's
	 * window, req 108 contract 12); it is passed only when Rust answered one.
	 */
	onOpenTmux?: (session: string, detachOthers: boolean, host?: string) => void;
	/** Open (or bring to the front) the claude-attach tab of a background session. */
	onOpenAttach?: (sessionId: string, name: string) => void;
	/** The one line of a row that could not be opened. */
	onNotice?: (text: string) => void;
	/** Rust answered `nothing`: this window does not hold the row. The caller decides whether to tell it. */
	onNothing?: () => void;
}

function messageOf(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/** Ask Rust what the row opens and open it. Never throws: a failure becomes the one line. */
export async function openAgentRow(key: string, detachOthers: boolean, handlers: AgentRowOpenHandlers): Promise<void> {
	let answer: AgentPanelOpenAnswer | null | undefined;
	try {
		answer = await invoke<AgentPanelOpenAnswer>('agent_panel_open', { key });
	} catch (err) {
		handlers.onNotice?.(messageOf(err));
		return;
	}
	switch (answer?.action) {
		case 'tmux':
			if (answer.host) handlers.onOpenTmux?.(answer.session, detachOthers, answer.host);
			else handlers.onOpenTmux?.(answer.session, detachOthers);
			break;
		case 'attach':
			handlers.onOpenAttach?.(answer.id, answer.name);
			break;
		case 'notice':
			handlers.onNotice?.(answer.text);
			break;
		case 'nothing':
			// The row is not one of this window's (gone from the list, or running outside the root's folder).
			handlers.onNothing?.();
			break;
		default:
			// shown: Rust brought the tab to the front.
			break;
	}
}
