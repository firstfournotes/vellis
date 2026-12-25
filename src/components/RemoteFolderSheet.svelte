<!--
	The remote folder sheet (requirements.md #129 契約2): Select Folder… of a Dashboard bound to an ssh machine. It
	starts at the machine's home (`~`, which Rust reads as the home it knows, or the home read over the connection) and
	lists the folders only, as Rust picked and ordered them (`list_remote_folders`: the host is the window's binding,
	never sent from here). Double-click or Return on a row goes into it, the up button or Command + Up goes up, and a
	path written in the field (Return) goes there. Open hands `ssh://<host><folder>` to `onOpen` (the selected row's
	folder, else the field's path once read when it differs from the folder shown, else the folder shown); Cancel and Escape call `onCancel`. A folder that cannot be read leaves the sheet
	open with one line saying why. The sheet only lists: it writes nothing anywhere.
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { invoke } from '$lib/ipc';
	import { isImeKey } from '$lib/ime-key';
	import { listMove } from '$lib/dashboard';
	import { isShortcut } from '$lib/shortcuts';
	import {
		LIST_REMOTE_FOLDERS_COMMAND,
		REMOTE_FOLDER_START_PATH,
		remoteFolderChild,
		remoteFolderFailedMessage,
		remoteFolderParent,
		remoteFolderRootUri,
		remoteFolderSheetTitle,
		type RemoteFolders
	} from '$lib/remote-folders';
	import Icon from './Icon.svelte';

	interface Props {
		/** The machine the Dashboard is bound to (as written in the Agents list). */
		host: string;
		/** Open was pressed: the root to open (`ssh://<host><folder>`). */
		onOpen: (uri: string) => void;
		/** Cancel or Escape. */
		onCancel: () => void;
	}

	let { host, onOpen, onCancel }: Props = $props();

	const uid = $props.id();
	const titleId = `${uid}-title`;

	/** The folder shown (as Rust answered it); null until one has been read. */
	let current = $state<string | null>(null);
	let folders = $state<string[]>([]);
	/** The path field (the folder shown, or what the user is writing). */
	let field = $state('');
	let loading = $state(false);
	let error = $state<string | null>(null);
	/** The selected row (-1 = none). */
	let selected = $state(-1);
	/** Only the newest read is taken in (a slow answer must not replace a newer one). */
	let request = 0;
	/** The sheet was cancelled or closed (unmounted): a read still under way must not open anything. */
	let destroyed = false;

	let sheetEl = $state<HTMLElement | null>(null);
	let listEl = $state<HTMLElement | null>(null);

	let parent = $derived(current === null ? null : remoteFolderParent(current));

	/** Reads `path` and shows it; the folder Rust answered, or null when it could not be read (or a newer read won). */
	async function read(path: string): Promise<string | null> {
		const mine = ++request;
		loading = true;
		try {
			const answer = await invoke<RemoteFolders>(LIST_REMOTE_FOLDERS_COMMAND, { path });
			if (mine !== request) return null;
			current = answer.path;
			field = answer.path;
			folders = answer.folders;
			selected = -1;
			error = null;
			return answer.path;
		} catch (err) {
			if (mine !== request) return null;
			error = remoteFolderFailedMessage(err);
			return null;
		} finally {
			if (mine === request) loading = false;
		}
	}

	function goInto(name: string | undefined) {
		if (current === null || name === undefined) return;
		void read(remoteFolderChild(current, name));
	}

	function goUp() {
		if (parent === null) return;
		void read(parent);
	}

	/**
	 * Open: the selected row's folder; else, when the field differs from the folder shown, the field's path once it
	 * has been read (a path that cannot be read leaves the sheet open with its one line); else the folder shown.
	 */
	async function open() {
		if (current === null) return;
		const name = folders[selected];
		if (name !== undefined) {
			onOpen(remoteFolderRootUri(host, remoteFolderChild(current, name)));
			return;
		}
		if (field === current) {
			onOpen(remoteFolderRootUri(host, current));
			return;
		}
		const path = await read(field);
		if (path !== null && !destroyed) onOpen(remoteFolderRootUri(host, path));
	}

	function handleListKeyDown(e: KeyboardEvent) {
		if (isImeKey(e)) return;
		if (isShortcut({ key: e.key, metaKey: e.metaKey }, 'remote-folders.parent')) {
			e.preventDefault();
			goUp();
			return;
		}
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const pressed = { key: e.key };
		const next = isShortcut(pressed, 'remote-folders.next');
		if (next || isShortcut(pressed, 'remote-folders.previous')) {
			e.preventDefault();
			if (folders.length === 0) return;
			selected = selected === -1 ? (next ? 0 : folders.length - 1) : listMove(selected, e.key, folders.length);
			listEl?.querySelectorAll<HTMLElement>('[data-testid="remote-folder-row"]')[selected]?.scrollIntoView?.({ block: 'nearest' });
		} else if (isShortcut(pressed, 'remote-folders.enter')) {
			e.preventDefault();
			goInto(folders[selected]);
		}
	}

	function handleFieldKeyDown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || e.repeat || isImeKey(e)) return;
		e.preventDefault();
		void read(field);
	}

	function handleWindowKeyDown(e: KeyboardEvent) {
		if (e.key !== 'Escape' || e.repeat || isImeKey(e)) return;
		e.preventDefault();
		onCancel();
	}

	// The sheet starts at the home every time it opens, with the focus on the list (its keys are the sheet's).
	onMount(() => {
		(listEl ?? sheetEl)?.focus();
		void read(REMOTE_FOLDER_START_PATH);
	});

	// Cancel, Escape and the backdrop all close the sheet (the Dashboard unmounts it), so this catches every way out.
	onDestroy(() => {
		destroyed = true;
	});
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div
	class="remote-folder-backdrop"
	role="presentation"
	onclick={(e) => {
		if (e.target === e.currentTarget) onCancel();
	}}
>
	<div
		class="remote-folder-sheet"
		role="dialog"
		aria-modal="true"
		aria-labelledby={titleId}
		data-testid="remote-folder-sheet"
		tabindex="-1"
		bind:this={sheetEl}
	>
		<h2 class="remote-folder-title" id={titleId}>{remoteFolderSheetTitle(host)}</h2>
		<div class="remote-folder-bar">
			<button
				type="button"
				class="remote-folder-up"
				data-testid="remote-folder-up"
				aria-label="Up"
				title="Up (Command + Up Arrow)"
				disabled={parent === null || loading}
				onclick={goUp}><Icon name="arrow-u" size={14} /></button
			>
			<input
				class="remote-folder-path"
				type="text"
				data-testid="remote-folder-path"
				aria-label="Folder path"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				bind:value={field}
				onkeydown={handleFieldKeyDown}
			/>
		</div>
		<div
			class="remote-folder-list"
			role="listbox"
			aria-label="Folders"
			aria-busy={loading ? 'true' : 'false'}
			data-testid="remote-folder-list"
			tabindex="0"
			bind:this={listEl}
			onkeydown={handleListKeyDown}
		>
			{#each folders as name, i (name)}
				<!-- svelte-ignore a11y_click_events_have_key_events (the keys are the listbox's: arrows, Return) -->
				<div
					class="remote-folder-row"
					role="option"
					tabindex="-1"
					aria-selected={i === selected ? 'true' : 'false'}
					data-testid="remote-folder-row"
					data-name={name}
					onclick={() => {
						selected = i;
						listEl?.focus();
					}}
					ondblclick={() => goInto(name)}
				>
					<span class="remote-folder-icon"><Icon name="folder" size={16} /></span>
					<span class="remote-folder-name">{name}</span>
				</div>
			{/each}
			{#if loading && folders.length === 0}
				<p class="remote-folder-empty">Loading…</p>
			{:else if !loading && current !== null && folders.length === 0}
				<p class="remote-folder-empty">No folders</p>
			{/if}
		</div>
		{#if error}
			<p class="remote-folder-error" role="alert">{error}</p>
		{/if}
		<div class="remote-folder-footer">
			<button type="button" class="remote-folder-button" onclick={onCancel}>Cancel</button>
			<button type="button" class="remote-folder-button primary" disabled={current === null || loading} onclick={open}
				>Open</button
			>
		</div>
	</div>
</div>

<style>
	/* 要件129 契約2: Dashboard の上に重ねるシート(File ▸ SSH Machines… のシートと同じ重ね方とトークン)。 */
	.remote-folder-backdrop {
		position: fixed;
		inset: 0;
		z-index: 1000;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding-top: 64px;
	}

	.remote-folder-sheet {
		box-sizing: border-box;
		width: min(480px, calc(100vw - 32px));
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
		font: var(--text-sm) var(--font-ui);
		color: var(--color-text-primary);
	}

	.remote-folder-sheet:focus {
		outline: none;
	}

	.remote-folder-title {
		margin: 0;
		font-size: var(--text-md);
		font-weight: 600;
	}

	.remote-folder-bar {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.remote-folder-up {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 24px;
		padding: 0;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.remote-folder-path {
		flex: 1;
		min-width: 0;
		height: 24px;
		box-sizing: border-box;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font-family: var(--font-mono);
		font-size: var(--text-sm);
	}

	.remote-folder-list {
		height: 280px;
		overflow: auto;
		padding: 4px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg-base);
	}

	.remote-folder-list:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	.remote-folder-list[aria-busy='true'] {
		opacity: 0.6;
	}

	.remote-folder-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: 4px var(--space-2);
		border-radius: var(--radius-sm);
		cursor: default;
		user-select: none;
		-webkit-user-select: none;
	}

	.remote-folder-row:hover {
		background-color: var(--color-bg-hover);
	}

	.remote-folder-row[aria-selected='true'] {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.remote-folder-icon {
		display: inline-flex;
		flex: none;
		color: var(--ft-folder);
	}

	.remote-folder-row[aria-selected='true'] .remote-folder-icon {
		color: inherit;
	}

	.remote-folder-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.remote-folder-empty {
		margin: var(--space-2);
		color: var(--color-text-muted);
	}

	.remote-folder-error {
		margin: 0;
		color: var(--color-danger);
		font-size: var(--text-sm);
		overflow-wrap: anywhere;
	}

	.remote-folder-footer {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}

	.remote-folder-button {
		height: 26px;
		padding: 0 12px;
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font: inherit;
		cursor: pointer;
	}

	.remote-folder-button.primary {
		border-color: transparent;
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.remote-folder-button:focus-visible,
	.remote-folder-up:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	.remote-folder-button:disabled,
	.remote-folder-up:disabled {
		cursor: default;
		opacity: 0.5;
	}
</style>
