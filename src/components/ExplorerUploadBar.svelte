<script lang="ts">
	/**
	 * 要件121 契約6: the Explorer's one line for a send to the remote machine — the progress
	 * (`Uploading 3 of 12 · 24.1 MB of 80.0 MB`) with Stop, or a notice for a few seconds
	 * (done, failed, over the limit). Explorer.svelte shows it only while there is something to say.
	 */
	let {
		text,
		stoppable = false,
		onstop
	}: {
		text: string;
		stoppable?: boolean;
		onstop?: () => void;
	} = $props();
</script>

<div class="upload-bar" data-testid="explorer-upload-bar" role="status" aria-live="polite">
	<span class="upload-text">{text}</span>
	{#if stoppable}
		<button type="button" class="upload-stop" onclick={() => onstop?.()}>Stop</button>
	{/if}
</div>

<style>
	.upload-bar {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 12px;
		border-top: 1px solid var(--color-border);
		background-color: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		min-height: 24px;
	}

	.upload-text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.upload-stop {
		flex: 0 0 auto;
		padding: 1px 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
		font: inherit;
		cursor: pointer;
	}

	.upload-stop:hover {
		background-color: var(--color-bg-hover);
	}

	.upload-stop:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}
</style>
