<script lang="ts">
	/**
	 * The Agents panel (req 102 contract 1・2・6・7・9・10): the agents running under the window's root. The heading,
	 * folding and height belong to the panel's slot (Sidebar).
	 *
	 * The rows are the Agents window's one list (contract 3): Rust keeps it and answers the part under this window's
	 * root (`agent_panel_list`), read again each time the list changes (AGENTS_SNAPSHOT_EVENT). While the panel is in
	 * front, Rust reads the list every 2 seconds (`agent_panel_set_shown`).
	 *
	 * A press sends the row's key only (`openAgentRow`, contract 11 no 1): Rust looks the row up again, marks a Done
	 * row read and answers what to open. The "+" menu (Claude Code / Codex, also File ▸ New Agent Session… through
	 * `openLaunchMenu()`) opens the name field; Enter makes the tmux session (`agent_panel_new_session`) and the page
	 * opens it in a tmux tab.
	 *
	 * Req 106: the window of a repository also lists the rows of its worktrees outside it. A row in a worktree shows
	 * the worktree mark at its folder cell, and a row outside the root shows the worktree's folder name
	 * (`agentPanelFolderView` with the answer's `worktrees`).
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { listen } from '@tauri-apps/api/event';
	import { invoke } from '$lib/ipc';
	import { TMUX_LAUNCH_LABELS } from '$lib/tmux-panel';
	import {
		AGENTS_PANEL_EMPTY_MESSAGE,
		AGENTS_PANEL_NOTICE_MS,
		agentPanelFolderPath,
		agentPanelFolderView,
		agentPanelLaunchState,
		agentPanelRowView,
		sortAgentPanelRows,
		type AgentPanelListing
	} from '$lib/agents/agent-panel';
	import { openAgentRow } from '$lib/agents/agent-panel-open';
	import { AGENTS_SNAPSHOT_EVENT, type AgentRow } from '$lib/agents/snapshot';

	type LaunchKind = 'claude' | 'codex';

	let {
		rootUri = null,
		active = true,
		onOpenTmux,
		onOpenAttach,
		onLaunch
	}: {
		/** The window's root. The list is read again when it changes. */
		rootUri?: string | null;
		/** Whether the panel is in front (Rust reads the list every 2 seconds while it is, contract 3 no 2). */
		active?: boolean;
		/** Open a tmux session the way of req 95 contract 6 (a tmux row, a new session). */
		onOpenTmux?: (session: string, detachOthers: boolean) => void;
		/** Open (or bring to the front) the claude-attach tab of a background session (contract 7 no 3). */
		onOpenAttach?: (sessionId: string, name: string) => void;
		/** A kind was chosen in the "+" menu. */
		onLaunch?: (kind: LaunchKind) => void;
	} = $props();

	const LAUNCH_KINDS: readonly LaunchKind[] = ['claude', 'codex'];

	let listing = $state<AgentPanelListing | null>(null);
	let panelEl: HTMLDivElement | undefined = $state();

	type Menu = { kind: 'launch' } | { kind: 'row'; row: AgentRow; x: number; y: number };
	let menu = $state<Menu | null>(null);

	let nameOpen = $state(false);
	let nameInput: HTMLInputElement | undefined = $state();
	let nameValue = $state('');
	let nameError = $state<string | null>(null);
	let launchKind = $state<LaunchKind>('claude');

	/** The one line of a press that opened nothing (contract 7 no 2 の 4・no 4). It goes after AGENTS_PANEL_NOTICE_MS. */
	let clickNotice = $state<string | null>(null);
	let clickNoticeTimer: ReturnType<typeof setTimeout> | null = null;

	const launch = $derived(
		listing === null ? { claude: true, codex: true, notice: null } : agentPanelLaunchState(listing)
	);
	const remote = $derived(listing?.remote ?? false);
	const rows = $derived(listing === null ? [] : sortAgentPanelRows(listing.rows));

	function messageOf(err: unknown): string {
		return err instanceof Error ? err.message : String(err);
	}

	let generation = 0;
	async function refresh(): Promise<void> {
		const mine = ++generation;
		try {
			const next = await invoke<AgentPanelListing>('agent_panel_list');
			if (mine !== generation || !next) return;
			listing = next;
		} catch (err) {
			if (mine !== generation) return;
			// Keep the rows read last; say why they are not new.
			if (listing) listing = { ...listing, failure: messageOf(err) };
		}
	}

	// Contract 3 no 2: tell Rust whether the panel is in front, each time that changes.
	let shownSent = false;
	$effect(() => {
		const shown = active;
		shownSent = shown;
		void invoke('agent_panel_set_shown', { shown }).catch(() => {});
	});

	// Read once when the panel comes, and again each time the root changes.
	$effect(() => {
		void rootUri;
		untrack(() => void refresh());
	});

	onMount(() => {
		let disposed = false;
		let unlisten: (() => void) | null = null;
		// The list is sent to every window at once (Rust's `emit`), so the listener takes it from any target.
		listen(AGENTS_SNAPSHOT_EVENT, () => void refresh())
			.then((stop) => {
				if (disposed) stop();
				else unlisten = stop;
			})
			.catch(() => {});
		return () => {
			disposed = true;
			generation++;
			unlisten?.();
			if (clickNoticeTimer !== null) clearTimeout(clickNoticeTimer);
			// The panel goes while in front (closed window, moved away): Rust no longer counts it.
			if (shownSent) void invoke('agent_panel_set_shown', { shown: false }).catch(() => {});
		};
	});

	/**
	 * Contract 2 no 2: open the kind menu (File ▸ New Agent Session… after the panel is shown). An ssh root or no tmux
	 * (contract 10 no 1・4) only shows the panel, its line saying why — the same as the greyed "+".
	 */
	export function openLaunchMenu(): void {
		if (listing && (listing.remote || !listing.tmuxAvailable)) return;
		menu = { kind: 'launch' };
	}

	function toggleLaunchMenu() {
		menu = menu?.kind === 'launch' ? null : { kind: 'launch' };
	}

	/** Contract 9 no 2: the chosen kind opens the name field, starting with Rust's default name. Greyed kinds do nothing. */
	function choose(kind: LaunchKind) {
		if (!launch[kind]) return;
		menu = null;
		onLaunch?.(kind);
		launchKind = kind;
		nameValue = listing?.defaultName ?? '';
		nameError = null;
		nameOpen = true;
		// The field (drawn now or already there) takes the focus.
		void tick().then(() => {
			nameInput?.focus();
			nameInput?.select();
		});
	}

	function closeNameInput() {
		nameOpen = false;
		nameError = null;
	}

	let creating = false;
	/** Contract 9 no 3: Rust makes the session in the root and types the agent; the page opens it in a tmux tab. */
	async function createSession() {
		if (creating) return;
		creating = true;
		try {
			const created = await invoke<{ id: string; name: string }>('agent_panel_new_session', {
				kind: launchKind,
				name: nameValue
			});
			closeNameInput();
			onOpenTmux?.(created?.name ?? nameValue, false);
		} catch (err) {
			nameError = messageOf(err);
		} finally {
			creating = false;
		}
	}

	function onNameKey(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			void createSession();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			closeNameInput();
		}
	}

	function showClickNotice(text: string) {
		clickNotice = text;
		if (clickNoticeTimer !== null) clearTimeout(clickNoticeTimer);
		clickNoticeTimer = setTimeout(() => {
			clickNotice = null;
			clickNoticeTimer = null;
		}, AGENTS_PANEL_NOTICE_MS);
	}

	/**
	 * Req 103 contract 4: the same one line, shown from outside (a row handed over by the Agents window that opened
	 * nothing). It only draws; nothing is sent to Rust.
	 */
	export function showNotice(text: string): void {
		showClickNotice(text);
	}

	/** Contract 7: Rust looks the row up again by its key and answers what to open (the one function of req 103). */
	function open(key: string, detachOthers: boolean) {
		menu = null;
		return openAgentRow(key, detachOthers, {
			onOpenTmux: (session, detach) => onOpenTmux?.(session, detach),
			onOpenAttach: (sessionId, name) => onOpenAttach?.(sessionId, name),
			onNotice: showClickNotice
		});
	}

	function openRowMenu(event: MouseEvent, row: AgentRow) {
		event.preventDefault();
		const box = panelEl?.getBoundingClientRect();
		menu = { kind: 'row', row, x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
	}

	function copyFolderPath(row: AgentRow) {
		menu = null;
		const path = agentPanelFolderPath(row.cwd, listing?.home ?? '');
		if (path === null) return;
		void navigator.clipboard?.writeText(path).catch(() => {});
	}

	// A press outside the menu or Escape closes it.
	function onWindowPointerDown(event: PointerEvent) {
		if (!menu) return;
		const target = event.target as Node | null;
		if (target && panelEl?.querySelector('[role="menu"]')?.contains(target)) return;
		if (target instanceof Element && target.closest('[data-agents-menu-trigger]')) return;
		menu = null;
	}

	function onWindowKey(event: KeyboardEvent) {
		if (menu && event.key === 'Escape') menu = null;
	}
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKey} />

<div class="agents-panel" bind:this={panelEl}>
	<div class="agents-bar">
		<button
			type="button"
			class="agents-bar-button"
			data-testid="agents-new"
			data-agents-menu-trigger
			title="New Agent Session"
			aria-label="New Agent Session"
			aria-haspopup="menu"
			aria-expanded={menu?.kind === 'launch'}
			disabled={remote}
			onclick={toggleLaunchMenu}>+</button
		>
	</div>

	{#if menu?.kind === 'launch'}
		<div class="agents-menu agents-menu-launch" role="menu">
			{#each LAUNCH_KINDS as kind (kind)}
				<button
					type="button"
					class="agents-menu-item"
					role="menuitem"
					disabled={!launch[kind]}
					onclick={() => choose(kind)}>{TMUX_LAUNCH_LABELS[kind]}</button
				>
			{/each}
		</div>
	{/if}

	{#if nameOpen}
		<div class="agents-name">
			<input
				bind:this={nameInput}
				class="agents-name-input"
				data-testid="agents-name-input"
				type="text"
				aria-label="Session Name"
				placeholder="Session Name"
				spellcheck="false"
				value={nameValue}
				oninput={(event) => {
					nameValue = (event.currentTarget as HTMLInputElement).value;
					nameError = null;
				}}
				onkeydown={onNameKey}
			/>
			<span class="agents-name-launch">{TMUX_LAUNCH_LABELS[launchKind]}</span>
			{#if nameError}
				<p class="agents-name-error" data-testid="agents-name-error" role="alert">{nameError}</p>
			{/if}
		</div>
	{/if}

	{#if launch.notice}
		<p class="agents-line" data-testid="agents-notice" role="status">{launch.notice}</p>
	{/if}
	{#if listing?.failure && listing.failure !== launch.notice && !remote}
		<p class="agents-line agents-failure" data-testid="agents-failure" role="status">{listing.failure}</p>
	{/if}
	{#if clickNotice}
		<p class="agents-line" data-testid="agents-click-notice" role="status">{clickNotice}</p>
	{/if}

	{#if listing && !remote}
		{#if rows.length === 0}
			<p class="agents-empty" data-testid="agents-empty">{AGENTS_PANEL_EMPTY_MESSAGE}</p>
		{:else}
			<div class="agents-list">
				{#each rows as row (row.key)}
					{@const view = agentPanelRowView(row, listing.rootDisplay)}
					{@const folder = agentPanelFolderView(row.cwd, listing.rootDisplay, listing.worktrees?.[row.key])}
					<button
						type="button"
						class="agents-row"
						data-testid="agents-row-{row.key}"
						onclick={() => void open(row.key, false)}
						oncontextmenu={(event) => openRowMenu(event, row)}
					>
						<span class="agents-row-line">
							<span class="agents-row-status" data-testid="agents-status-{row.key}" style:color="var({view.colorToken})"
								><span aria-hidden="true">{view.symbol}</span> {view.label}{#if view.detail}&nbsp;{view.detail}{/if}</span
							>
							<span class="agents-row-name">{view.name}</span>
							<span class="agents-row-kind">{view.kind}</span>
						</span>
						<span class="agents-row-line agents-row-details">
							{#if folder.text !== ''}
								{#if folder.worktree}
									<span
										class="agents-row-worktree"
										data-testid="agents-worktree-{row.key}"
										title="Worktree"
										role="img"
										aria-label="Worktree"
									>
										<svg viewBox="0 0 12 12" aria-hidden="true">
											<circle cx="3" cy="2.5" r="1.25" />
											<circle cx="3" cy="9.5" r="1.25" />
											<circle cx="9" cy="4" r="1.25" />
											<path d="M3 3.75v4.5M9 5.25c0 2-3 2-5.2 3.4" />
										</svg>
									</span>
								{/if}
								<span class="agents-row-folder">{folder.text}</span>
							{/if}
							<span class="agents-row-place">{view.place}</span>
							{#if view.subagents}
								<span class="agents-row-subagents">{view.subagents}</span>
							{/if}
						</span>
					</button>
				{/each}
			</div>
		{/if}
	{/if}

	{#if menu?.kind === 'row'}
		{@const row = menu.row}
		<div class="agents-menu" role="menu" style="left: {menu.x}px; top: {menu.y}px">
			<button type="button" class="agents-menu-item" role="menuitem" onclick={() => void open(row.key, false)}
				>Open</button
			>
			{#if row.origin.place === 'tmux'}
				<button type="button" class="agents-menu-item" role="menuitem" onclick={() => void open(row.key, true)}
					>Open and Detach Others</button
				>
			{/if}
			<button type="button" class="agents-menu-item" role="menuitem" onclick={() => copyFolderPath(row)}
				>Copy Folder Path</button
			>
		</div>
	{/if}
</div>

<style>
	.agents-panel {
		position: relative;
		flex: 1;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background-color: var(--color-bg-base);
		font-size: var(--text-md);
		color: var(--color-text-secondary);
	}

	.agents-bar {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
	}

	.agents-bar-button {
		min-width: 24px;
		height: 22px;
		padding: 0 var(--space-1);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		cursor: pointer;
	}

	.agents-bar-button:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.agents-bar-button:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.agents-name {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		padding: 0 var(--space-2) var(--space-1);
	}

	.agents-name-input {
		flex: 1;
		min-width: 0;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: inherit;
	}

	.agents-name-launch {
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.agents-name-error {
		flex-basis: 100%;
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-danger);
	}

	.agents-line,
	.agents-empty {
		margin: 0;
		padding: var(--space-1) var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.agents-failure {
		color: var(--color-danger);
	}

	.agents-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 6px;
	}

	.agents-row {
		display: flex;
		flex-direction: column;
		gap: 2px;
		box-sizing: border-box;
		width: 100%;
		padding: 4px 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--duration-fast) var(--ease-out);
	}

	.agents-row:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.agents-row:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.agents-row-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	.agents-row-status {
		white-space: nowrap;
		font-size: var(--text-sm);
	}

	.agents-row-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-primary);
	}

	.agents-row-kind {
		margin-left: auto;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
		white-space: nowrap;
	}

	.agents-row-details {
		font-size: var(--text-sm);
	}

	.agents-row-folder {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-muted);
		font-family: var(--font-mono);
	}

	/* Req 106: the worktree mark, drawn with the folder cell's colour and size. */
	.agents-row-worktree {
		display: inline-flex;
		flex: none;
		align-self: center;
		/* Closer to its folder name than the cells are to each other (the line's gap is --space-2). */
		margin-right: calc(var(--space-1) - var(--space-2));
		color: var(--color-text-muted);
	}

	.agents-row-worktree svg {
		width: 1em;
		height: 1em;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.agents-row-place,
	.agents-row-subagents {
		white-space: nowrap;
		color: var(--color-text-muted);
	}

	.agents-menu {
		position: absolute;
		z-index: 100;
		min-width: 180px;
		padding: 5px;
		border-radius: var(--radius-md);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
	}

	.agents-menu-launch {
		left: var(--space-2);
		top: 30px;
	}

	.agents-menu-item {
		display: flex;
		align-items: center;
		box-sizing: border-box;
		width: 100%;
		height: 26px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-primary);
		font: inherit;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}

	.agents-menu-item:hover:not(:disabled) {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.agents-menu-item:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.agents-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}
</style>
