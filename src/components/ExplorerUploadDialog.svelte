<script lang="ts">
	/**
	 * 要件121 契約5: the in-page dialog (not an OS dialog) asked once per drop when items with the same
	 * names are already in the destination folder: Replace, Keep Both or Stop.
	 */
	import type { ConflictAnswer, UploadConflict } from '$lib/explorer-drop';

	let {
		conflicts,
		folderName,
		onanswer
	}: {
		conflicts: UploadConflict[];
		folderName: string;
		onanswer: (answer: ConflictAnswer) => void;
	} = $props();

	/** At most this many names are listed; the rest are counted. */
	const SHOWN = 5;

	/**
	 * The top-level same names (not inside another conflict's folder): the ones Keep Both renames.
	 * The rest are inside those folders and only matter to Replace, so they are counted on one line.
	 */
	const split = $derived.by(() => {
		const paths = new Set(conflicts.map((c) => c.relPath));
		const top: UploadConflict[] = [];
		let inside = 0;
		for (const c of conflicts) {
			const parts = c.relPath.split('/');
			let nested = false;
			for (let i = 1; i < parts.length && !nested; i++) {
				nested = paths.has(parts.slice(0, i).join('/'));
			}
			if (nested) inside++;
			else top.push(c);
		}
		return { top, inside };
	});
	const top = $derived(split.top);
	const inside = $derived(split.inside);
	const shown = $derived(top.slice(0, SHOWN));
	const more = $derived(Math.max(0, top.length - SHOWN));

	let dialog = $state<HTMLElement | null>(null);
	$effect(() => {
		dialog?.querySelector<HTMLButtonElement>('button.primary')?.focus();
	});

	/**
	 * Listened on the window so Escape is Stop wherever the focus is, and Tab / Shift+Tab cycle through
	 * the dialog's buttons without reaching the page behind it.
	 */
	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onanswer('stop');
			return;
		}
		if (e.key !== 'Tab' || !dialog) return;
		const buttons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.actions button'));
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (at < 0 || buttons.length === 0) return;
		e.preventDefault();
		const next = (at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
		buttons[next].focus();
	}
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="upload-overlay"></div>
<div
	class="upload-dialog"
	role="dialog"
	aria-modal="true"
	aria-labelledby="explorer-upload-dialog-title"
	tabindex="-1"
	bind:this={dialog}
>
	<h2 id="explorer-upload-dialog-title">
		{top.length === 1 ? 'An item with the same name already exists' : `${top.length} items with the same names already exist`} in {folderName}
	</h2>
	<ul class="names">
		{#each shown as c (c.relPath)}
			<li>{c.relPath}</li>
		{/each}
		{#if more > 0}
			<li class="more">and {more} more</li>
		{/if}
	</ul>
	{#if inside > 0}
		<p class="inside">
			Replace also applies to {inside === 1 ? '1 item with the same name' : `${inside} items with the same names`} inside these folders.
		</p>
	{/if}
	<div class="actions">
		<button type="button" onclick={() => onanswer('stop')}>Stop</button>
		<button type="button" onclick={() => onanswer('keepBoth')}>Keep Both</button>
		<button type="button" class="primary" onclick={() => onanswer('replace')}>Replace</button>
	</div>
</div>

<style>
	.upload-overlay {
		position: fixed;
		inset: 0;
		background-color: var(--color-shadow);
		z-index: 200;
	}

	.upload-dialog {
		position: fixed;
		top: 20vh;
		left: 50%;
		transform: translateX(-50%);
		width: min(420px, calc(100vw - 32px));
		z-index: 201;
		box-sizing: border-box;
		padding: 16px;
		background-color: var(--color-bg-raised);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-2);
		color: var(--color-text-primary);
	}

	.upload-dialog:focus {
		outline: none;
	}

	h2 {
		margin: 0 0 8px;
		font-size: var(--text-md);
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.names {
		margin: 0 0 16px;
		padding-left: 18px;
		color: var(--color-text-secondary);
		font-size: var(--text-md);
		max-height: 140px;
		overflow-y: auto;
		overflow-wrap: anywhere;
	}

	.inside {
		margin: -8px 0 16px;
		color: var(--color-text-secondary);
		font-size: var(--text-md);
	}

	.more {
		color: var(--color-text-muted);
		list-style: none;
		margin-left: -18px;
	}

	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}

	.actions button {
		padding: 4px 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: inherit;
		cursor: pointer;
	}

	.actions button:hover {
		background-color: var(--color-bg-hover);
	}

	.actions button.primary {
		border-color: var(--color-accent);
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.actions button:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}
</style>
