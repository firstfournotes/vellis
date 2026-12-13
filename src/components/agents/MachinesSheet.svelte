<!--
	The Machines sheet (req 94, contract 15 (s1)): the Host names of ~/.ssh/config to check, and other
	hosts added as user@host:port. One list for the whole app (`agents.remoteHosts`, req 98 contract 10):
	the Agents window's Machines… and the document windows' File > SSH Machines… and the Dashboard's
	Add SSH Machine… draw this same sheet (req 98 contract 11). The user of the sheet opens and closes it
	(Done calls `onDone`) and saves the list it hands to `onSetRemoteHosts`. Escape (taken on the window, so it
	works wherever the focus is) calls `onDone` too; on opening, the focus moves into the sheet.
-->
<script lang="ts">
	import { filterEntries, parseAddedHost, sheetEntries, toggleHost, type SshHostList } from '$lib/agents/snapshot';

	interface Props {
		/** The hosts to show (null until they come: Loading). */
		sshHosts: SshHostList | null;
		/** A check changed or a host was added: the new list to save. */
		onSetRemoteHosts: (hosts: string[]) => void;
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

	function handleWindowKeyDown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing) return;
		onDone();
	}

	const entries = $derived(sshHosts ? filterEntries(sheetEntries(sshHosts), filterText) : []);
	const addedHost = $derived(parseAddedHost(addText));

	function setCheck(host: string, on: boolean) {
		if (!sshHosts) return;
		onSetRemoteHosts(toggleHost(sshHosts.selected, host, on));
	}

	function addHost() {
		if (!sshHosts || addedHost === null) return;
		onSetRemoteHosts(toggleHost(sshHosts.selected, addedHost, true));
		addText = '';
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
				bind:value={addText}
				onkeydown={(event) => {
					if (event.key === 'Enter') addHost();
				}}
			/>
			<button type="button" class="machines-button" data-testid="machines-add" disabled={addedHost === null} onclick={addHost}
				>Add</button
			>
		</div>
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

	.machines-warning {
		color: var(--color-danger);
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
