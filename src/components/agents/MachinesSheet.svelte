<!--
	The Machines sheet (req 94, contract 15 (s1)): the Host names of ~/.ssh/config to check, and other
	hosts added as user@host:port. One list for the whole app (`agents.remoteHosts`, req 98 contract 10):
	the Agents window's Machines… and the document windows' File > SSH Machines… and the Dashboard's
	Add SSH Machine… draw this same sheet (req 98 contract 11). The user of the sheet opens and closes it
	(Done calls `onDone`) and saves the list it hands to `onSetRemoteHosts`. Escape (taken on the window, so it
	works wherever the focus is) calls `onDone` too, except an Escape the IME takes (#1026) or a key-repeat Escape
	(#1039); Enter in the Other host field adds the host, except an Enter the IME takes or a key-repeat Enter (#1033);
	a text that cannot be added (not ASCII, or a bad shape) is not added and its reason is shown under the field
	(#1038); on opening, the focus moves into the sheet. When `onSetRemoteHosts` returns a Promise, an added host's text
	stays in the field until it resolves, and if it rejects the text stays with the reason shown under the field; until
	that Promise settles, Enter and Add add nothing and Add is disabled (#1040).
-->
<script lang="ts">
	import { addedHostProblem, filterEntries, parseAddedHost, sheetEntries, toggleHost, type SshHostList } from '$lib/agents/snapshot';

	interface Props {
		/** The hosts to show (null until they come: Loading). */
		sshHosts: SshHostList | null;
		/**
		 * A check changed or a host was added: the new list to save. It may return the Promise of the save (#1040): an
		 * added host's text is then emptied when it resolves, and kept with the reason shown when it rejects; until it
		 * settles, no other host is added (a check still saves).
		 */
		onSetRemoteHosts: (hosts: string[]) => void | PromiseLike<unknown>;
		/** Done was pressed. */
		onDone: () => void;
	}

	let { sshHosts, onSetRemoteHosts, onDone }: Props = $props();

	let filterText = $state('');
	let addText = $state('');
	let sheetEl = $state<HTMLElement | null>(null);
	let filterEl = $state<HTMLInputElement | null>(null);

	const loaded = $derived(sshHosts !== null);

	// The focus goes into the sheet when it opens (the Filter once the hosts have come), so that the keys are the
	// sheet's. Only when it is outside the sheet or on the sheet itself: a reload of the list keeps the user's place.
	$effect(() => {
		if (!sheetEl) return;
		void loaded;
		const active = document.activeElement;
		if (active && active !== sheetEl && sheetEl.contains(active)) return;
		(filterEl ?? sheetEl).focus();
	});

	// A key the IME takes: one pressed while composing, or the one that ends the composition (the Escape that cancels
	// it, the Enter that confirms it), which WebKit sends after compositionend with isComposing false and keyCode 229.
	// Such a key is left to the IME (no preventDefault) and does nothing in the sheet. Only isComposing and keyCode
	// are looked at: no state or time window is kept for the keys right after compositionend (#1026, #1033).
	function isImeKey(event: KeyboardEvent): boolean {
		return event.isComposing || event.keyCode === 229;
	}

	function handleWindowKeyDown(event: KeyboardEvent) {
		// Issue #1026: only an Escape with no composition (keyCode 27) closes the sheet. Issue #1039: and not a key repeat;
		// the key-repeat Escapes that follow the Escape that cancels a conversion while it is held (keyCode 27, repeat
		// true) keep the sheet. Both are left alone (no preventDefault). Only this event's repeat is looked at, no state
		// is kept; a plain Escape held down closes on its first keydown.
		if (event.key !== 'Escape' || event.repeat || isImeKey(event)) return;
		onDone();
	}

	function handleAddKeyDown(event: KeyboardEvent) {
		// Issue #1033: only an Enter with no composition (keyCode 13) that is not a key repeat adds the host; the Enter
		// that confirms a conversion, and the key-repeat Enters that follow it while the Return is held (keyCode 13,
		// repeat true), keep the text in the field. Both are left alone (no preventDefault). Only this event's repeat is
		// looked at, no state is kept; a plain Enter held down adds once (only its first keydown is not a repeat).
		if (event.key !== 'Enter' || event.repeat || isImeKey(event)) return;
		addHost();
	}

	const entries = $derived(sshHosts ? filterEntries(sheetEntries(sshHosts), filterText) : []);
	const addedHost = $derived(parseAddedHost(addText));
	// Issue #1038: the reason the Other host text cannot be added, from the text alone (null when blank or addable).
	const addProblem = $derived(addedHostProblem(addText));
	const uid = $props.id();
	const addProblemId = `${uid}-add-problem`;
	const addErrorId = `${uid}-add-error`;

	// Issue #1040: the last failed save of an added host (the text that was added and the reason). Its line is shown only
	// while the field still holds that text; the next successful save clears it.
	let addFailure = $state<{ text: string; reason: string } | null>(null);
	// Issue #1040: an added host's save is pending (its Promise has not settled). Enter and Add add nothing meanwhile.
	let saving = $state(false);
	const addError = $derived(addFailure !== null && addFailure.text === addText ? addFailure.reason : null);
	const addDescribedBy = $derived([addProblem !== null ? addProblemId : null, addError !== null ? addErrorId : null].filter((id) => id !== null).join(' ') || undefined);

	function isThenable(value: unknown): value is PromiseLike<unknown> {
		return value !== null && (typeof value === 'object' || typeof value === 'function') && typeof (value as { then?: unknown }).then === 'function';
	}

	/** The words of a failed save: a string as it is (the command's error), an Error's message, or else String(reason). */
	function reasonText(reason: unknown): string {
		if (typeof reason === 'string') return reason;
		if (reason instanceof Error) return reason.message;
		return String(reason);
	}

	function setCheck(host: string, on: boolean) {
		if (!sshHosts) return;
		// Issue #1040: a failed save of a check shows nothing here (the page reads the list again); only taken in.
		Promise.resolve(onSetRemoteHosts(toggleHost(sshHosts.selected, host, on))).catch(() => {});
	}

	function addHost() {
		// Issue #1040: while an added host's save is pending, do not save the same list again (the text stays meanwhile).
		if (saving || !sshHosts || addedHost === null) return;
		const text = addText;
		const saved = onSetRemoteHosts(toggleHost(sshHosts.selected, addedHost, true));
		if (!isThenable(saved)) {
			addText = '';
			return;
		}
		// Issue #1040: empty the field only when the save is done, and only if it still holds the text that was added.
		// Until then nothing more is added; either way the sheet can add again once it has settled.
		saving = true;
		Promise.resolve(saved).then(
			() => {
				saving = false;
				addFailure = null;
				if (addText === text) addText = '';
			},
			(reason: unknown) => {
				saving = false;
				addFailure = { text, reason: reasonText(reason) };
			},
		);
	}
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<section class="machines-sheet" data-testid="machines-sheet" aria-label="Machines" tabindex="-1" bind:this={sheetEl}>
	<p class="machines-lead">Show Claude Code and tmux sessions on these ssh hosts.</p>
	{#if sshHosts === null}
		<p class="machines-loading" data-testid="machines-loading">Loading hosts…</p>
	{:else}
		{#each sshHosts.warnings as warning, i (i)}
			<p class="machines-warning" data-testid="machines-warning">{warning}</p>
		{/each}
		<input
			class="machines-input"
			type="search"
			data-testid="machines-filter"
			placeholder="Filter"
			aria-label="Filter"
			spellcheck="false"
			autocomplete="off"
			autocapitalize="off"
			autocorrect="off"
			bind:this={filterEl}
			bind:value={filterText}
		/>
		<ul class="machines-list" data-testid="machines-list">
			{#each entries as entry (entry.host)}
				<li class="machines-entry" data-testid="machine-entry-{entry.host}">
					<label>
						<input
							type="checkbox"
							data-testid="machine-check-{entry.host}"
							checked={entry.selected}
							onchange={(event) => setCheck(entry.host, event.currentTarget.checked)}
						/>
						<span class="machines-host">{entry.host}</span>
						{#if !entry.inConfig}<span class="machines-hint">not in ssh config</span>{/if}
					</label>
				</li>
			{/each}
		</ul>
		<div class="machines-add">
			<input
				class="machines-input"
				type="text"
				data-testid="machines-add-input"
				placeholder="user@host:port"
				aria-label="Other host"
				autocomplete="off"
				spellcheck="false"
				autocapitalize="off"
				autocorrect="off"
				aria-invalid={addProblem !== null ? 'true' : undefined}
				aria-describedby={addDescribedBy}
				bind:value={addText}
				onkeydown={handleAddKeyDown}
			/>
			<button type="button" class="machines-button" data-testid="machines-add" disabled={addedHost === null || saving} onclick={addHost}
				>Add</button
			>
		</div>
		{#if addProblem !== null}
			<p class="machines-problem" id={addProblemId} data-testid="machines-add-problem">{addProblem}</p>
		{/if}
		{#if addError !== null}
			<p class="machines-problem" id={addErrorId} data-testid="machines-add-error">{addError}</p>
		{/if}
	{/if}
	<div class="machines-footer">
		<button type="button" class="machines-button" data-testid="machines-done" onclick={onDone}>Done</button>
	</div>
</section>

<style>
	.machines-sheet {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: var(--space-2) var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-raised);
		font: var(--text-sm) var(--font-ui);
		color: var(--color-text-primary);
	}

	.machines-sheet:focus {
		outline: none;
	}

	.machines-lead,
	.machines-loading,
	.machines-warning {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-text-secondary);
	}

	.machines-warning,
	.machines-problem {
		color: var(--color-danger);
	}

	.machines-problem {
		margin: 0;
		font-size: var(--text-xs);
	}

	.machines-input {
		font: inherit;
		font-size: var(--text-xs);
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
	}

	.machines-list {
		margin: 0;
		padding: 0;
		list-style: none;
		max-height: 240px;
		overflow: auto;
	}

	.machines-entry label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 2px 0;
		cursor: pointer;
	}

	.machines-host {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
	}

	.machines-hint {
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.machines-add {
		display: flex;
		gap: var(--space-2);
	}

	.machines-add .machines-input {
		flex: 1;
		min-width: 0;
	}

	.machines-footer {
		display: flex;
		justify-content: flex-end;
	}

	.machines-button {
		font: inherit;
		font-size: var(--text-xs);
		padding: 1px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.machines-button:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	.machines-button:disabled {
		cursor: default;
		opacity: 0.5;
	}
</style>
