/**
 * Req 116 contract 6: after Rename Session… (the Sessions panel, the Agents window), Rust tells every
 * window when the Claude Code of some pane was left with its old name, and why. The surface that renamed shows one line
 * on its row for a few seconds. Rust decides the reasons; the words live here.
 */
import { SvelteMap } from 'svelte/reactivity';
import { listen } from '$lib/events';

/** Rust's `tmux::TMUX_CLAUDE_RENAME_HELD_EVENT`. */
export const TMUX_CLAUDE_RENAME_HELD_EVENT = 'tmux_claude_rename_held';

/** Rust's `ClaudeRenameHoldReason`. */
export type ClaudeRenameHoldReason = 'busy' | 'draft' | 'unconfirmed';

/** One pane left with its old name. */
export interface ClaudeRenameHeldPane {
	pane: string;
	reason: ClaudeRenameHoldReason;
}

/** The payload of the event (Rust's `ClaudeRenameReport`). */
export interface TmuxClaudeRenameHeld {
	from: string;
	to: string;
	typed: string[];
	held: ClaudeRenameHeldPane[];
}

/** Claude Code works or waits for something (busy, waitingFor). */
export const CLAUDE_RENAME_HELD_BUSY = 'Claude Code was not renamed: it is busy. Rename the session again when it is idle.';

/** Claude Code's input holds a draft. */
export const CLAUDE_RENAME_HELD_DRAFT =
	'Claude Code was not renamed: its input has a draft. Rename the session again when the input is empty.';

/** It could not be checked (copy-mode, not in the foreground, synchronize-panes, could not be read). */
export const CLAUDE_RENAME_HELD_UNCONFIRMED = 'Claude Code was not renamed: it could not be checked that typing into its pane is safe.';

/** How long the line stays (ms). */
export const CLAUDE_RENAME_HELD_MS = 5000;

/**
 * The one line for the panes held, or null when none was. With several reasons, the first of busy, draft,
 * unconfirmed (what to do next: wait, clear the draft, look again); a reason not known counts as unconfirmed.
 */
export function claudeRenameHeldMessage(held: readonly { reason: string }[] | null | undefined): string | null {
	if (!held || held.length === 0) return null;
	const reasons = new Set(held.map((h) => h.reason));
	if (reasons.has('busy')) return CLAUDE_RENAME_HELD_BUSY;
	if (reasons.has('draft')) return CLAUDE_RENAME_HELD_DRAFT;
	return CLAUDE_RENAME_HELD_UNCONFIRMED;
}

/** How long after sending a rename its held event is taken as this surface's (the follow answers within seconds). */
export const CLAUDE_RENAME_FOLLOW_WAIT_MS = 60_000;

/**
 * The lines of one surface (the Sessions panel, the Agents window). Before it sends
 * `tmux_rename_session`, the surface `remember`s the name it renames from (and the row it renamed, when rows are not
 * one per session), and `forget`s it when the rename failed; `receive` takes the held event (`subscribe` listens to it),
 * which every window gets, and keeps a line only for a rename this surface made and only when a pane was held.
 * `lineFor` is reactive. A rename that named a row (an agent's row, in the panel or the window: those rows come from a list read again
 * a little after the rename) finds its line by that row's key, which the rename does not change, so the line shows
 * while the row still has the old name. A rename without a row (a tmux session's row in the panel, one per session) finds it by the
 * new name, so an event that comes before the rename answers shows once the row has it. Each line goes
 * CLAUDE_RENAME_HELD_MS after its event.
 */
export class ClaudeRenameHeldLines {
	#sent = new Map<string, { at: number; key: string | undefined }>();
	/** By `row:<key>` (a rename that named a row) or `name:<to>` (one that did not). */
	#lines = new SvelteMap<string, string>();
	#timers = new Map<string, ReturnType<typeof setTimeout>>();

	/** This surface is about to rename the tmux session `from` (on the row `key`). */
	remember(from: string, key?: string): void {
		// An event comes only when a pane was held: drop the renames whose event can no longer be taken.
		const now = Date.now();
		for (const [name, sent] of this.#sent) if (now - sent.at > CLAUDE_RENAME_FOLLOW_WAIT_MS) this.#sent.delete(name);
		this.#sent.set(from, { at: now, key });
	}

	/** The rename of `from` failed: an event from `from` is no longer this surface's (another surface may rename it). */
	forget(from: string): void {
		this.#sent.delete(from);
	}

	/** Listen to the held event (told to every window); the returned function stops listening and disposes. */
	subscribe(): () => void {
		let stopped = false;
		let unlisten: (() => void) | null = null;
		listen<TmuxClaudeRenameHeld>(TMUX_CLAUDE_RENAME_HELD_EVENT, (event) => this.receive(event.payload))
			.then((stop) => {
				if (stopped) stop();
				else unlisten = stop;
			})
			.catch(() => {});
		return () => {
			stopped = true;
			unlisten?.();
			this.dispose();
		};
	}

	/** The held event's payload. */
	receive(payload: TmuxClaudeRenameHeld | null | undefined): void {
		if (!payload || typeof payload.from !== 'string' || typeof payload.to !== 'string') return;
		const sent = this.#sent.get(payload.from);
		if (!sent) return;
		this.#sent.delete(payload.from);
		if (Date.now() - sent.at > CLAUDE_RENAME_FOLLOW_WAIT_MS) return;
		const text = claudeRenameHeldMessage(payload.held);
		if (text === null) return;
		const id = sent.key !== undefined ? `row:${sent.key}` : `name:${payload.to}`;
		this.#lines.set(id, text);
		const old = this.#timers.get(id);
		if (old !== undefined) clearTimeout(old);
		this.#timers.set(
			id,
			setTimeout(() => {
				this.#timers.delete(id);
				this.#lines.delete(id);
			}, CLAUDE_RENAME_HELD_MS)
		);
	}

	/**
	 * The line of a row: by its key when given (the row that renamed, whatever its name now), else by its tmux session
	 * name (a rename that named no row).
	 */
	lineFor(session: string | null, key?: string): string | null {
		if (key !== undefined) return this.#lines.get(`row:${key}`) ?? null;
		if (session === null) return null;
		return this.#lines.get(`name:${session}`) ?? null;
	}

	/** The surface goes: no timer is left. */
	dispose(): void {
		for (const timer of this.#timers.values()) clearTimeout(timer);
		this.#timers.clear();
		this.#lines.clear();
		this.#sent.clear();
	}
}
