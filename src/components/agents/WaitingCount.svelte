<!--
	The waiting count in the StatusBar of a document window (req 94, contract 10): how many
	Claude Code sessions wait for the user, from the list Rust sends to every window. Nothing
	is drawn at 0. Pressing it shows the Agents window and brings it to the front (never hides it).
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '$lib/ipc';
	import { subscribeAgentsSnapshot, waitingLabel } from '$lib/agents/snapshot';

	let waitingCount = $state(0);
	const label = $derived(waitingLabel(waitingCount));

	onMount(() => {
		let off: (() => void) | null = null;
		let disposed = false;
		subscribeAgentsSnapshot((snapshot) => {
			waitingCount = snapshot.waiting_count;
		})
			.then((unsubscribe) => {
				if (disposed) unsubscribe();
				else off = unsubscribe;
			})
			.catch(() => {
				// Outside Tauri (tests): nothing to listen to.
			});
		return () => {
			disposed = true;
			off?.();
		};
	});

	function showAgentsWindow() {
		void invoke('agents_show_window').catch(() => {});
	}
</script>

{#if label}
	<button type="button" class="status-waiting" data-testid="status-waiting" onclick={showAgentsWindow}>{label}</button>
{/if}

<style>
	.status-waiting {
		flex-shrink: 0;
		font: inherit;
		font-weight: 500;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-warning);
		border-radius: var(--radius-sm);
		background: var(--color-warning-soft);
		color: var(--color-text-primary);
		cursor: pointer;
	}

	.status-waiting:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}
</style>
