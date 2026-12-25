/**
 * Req 116 contracts 1 and 2: the name input of Rename Session… on an agent's row of the Sessions panel and of the Agents window
 * (the one both use). One row at a time; the input stays across new reads of the list. Enter sends the tmux
 * `tmux_rename_session` (Rust cleans the name and refuses a taken one); the answer does not wait for Claude Code's
 * rename, which comes as TMUX_CLAUDE_RENAME_HELD_EVENT when one was left (contract 6, `ClaudeRenameHeldLines`).
 * Issue #1120: the input's first value and the error are sanitized for display; the session renamed and `heldLines` use the raw name.
 */
import { invoke } from '$lib/ipc';
import type { ClaudeRenameHeldLines } from '$lib/claude-rename';
import { isImeKey } from '$lib/ime-key';
import { sanitizeUntrustedMessage, sanitizeUntrustedText } from '$lib/untrusted-text';
import { agentRowTmuxSession } from './agent-rename';
import type { AgentRow } from './snapshot';

export class AgentRowRenameInput {
	/** The row whose name is an input. `from` is its tmux session name when the input opened: the name sent to Rust. */
	renaming = $state<{ key: string; from: string } | null>(null);
	value = $state('');
	error = $state<string | null>(null);
	/** The input element (`bind:this`): a press outside it stops renaming. */
	input: HTMLInputElement | undefined = $state();
	#busy = false;
	#heldLines: ClaudeRenameHeldLines;
	#onRenamed: () => void;

	/** `heldLines` remembers each rename before it is sent; `onRenamed` runs after a rename that succeeded. */
	constructor(heldLines: ClaudeRenameHeldLines, onRenamed: () => void = () => {}) {
		this.#heldLines = heldLines;
		this.#onRenamed = onRenamed;
	}

	/** The row's name becomes an input holding its tmux session name, sanitized (focus and selection: `selectOnMount`). */
	start(row: AgentRow): void {
		const from = agentRowTmuxSession(row);
		if (from === null) return;
		this.renaming = { key: row.key, from };
		this.value = sanitizeUntrustedText(from);
		this.error = null;
	}

	close(): void {
		this.renaming = null;
		this.error = null;
	}

	async submit(): Promise<void> {
		if (!this.renaming || this.#busy) return;
		this.#busy = true;
		const target = this.renaming;
		// Issue #1120: an input still at its first value sends the raw name, so the characters sanitizing dropped are kept.
		const name = this.value === sanitizeUntrustedText(target.from) ? target.from : this.value;
		this.#heldLines.remember(target.from, target.key);
		try {
			await invoke<string>('tmux_rename_session', { session: target.from, name });
			if (this.renaming === target) this.close();
			this.#onRenamed();
		} catch (err) {
			// Nothing was renamed: a held event from this name is not this surface's (req 116 decision 13 ②).
			this.#heldLines.forget(target.from);
			if (this.renaming === target) this.error = sanitizeUntrustedMessage(err instanceof Error ? err.message : String(err));
		} finally {
			this.#busy = false;
		}
	}

	/**
	 * The rows shown now: when the row being renamed is not among them (it left the list, or its root was folded),
	 * stop renaming without sending, so the input does not open again (nor take the focus) when the row comes back.
	 */
	closeUnlessShown(keys: ReadonlySet<string>): void {
		if (this.renaming && !keys.has(this.renaming.key)) this.close();
	}

	/** A press anywhere: one outside the input stops renaming. */
	closeIfOutside(target: Node | null): void {
		if (this.renaming && !(target && this.input?.contains(target))) this.close();
	}

	onInput = (event: Event): void => {
		this.value = (event.currentTarget as HTMLInputElement).value;
		this.error = null;
	};

	/** Enter sends; Escape closes without sending. */
	onKey = (event: KeyboardEvent): void => {
		// Issue #1034, #1084: the Escape that cancels a conversion and the Enter that confirms it are left to the IME.
		if (isImeKey(event)) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			// Issue #1144: holding down the Enter that confirms a conversion repeats as a plain Enter; a repeat does not send.
			if (!event.repeat) void this.submit();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			this.close();
		}
	};
}

/** `use:selectOnMount`: focus the input and select its whole value. */
export function selectOnMount(node: HTMLInputElement): void {
	node.focus();
	node.select();
}
