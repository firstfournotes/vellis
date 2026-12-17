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
	 *
	 * Req 108 stage 2: an ssh root's window lists the agents of its machine under the root (Rust reads that machine
	 * on its own, apart from the Agents window's list), so the panel reads again every
	 * TMUX_REMOTE_REFRESH_INTERVAL_MS while it is in front and the window is focused — never two reads at once — and
	 * right after a press or a new session. A press or a new session there answers the machine (`host`), handed to
	 * `onOpenTmux`. When the machine cannot be read, its one line replaces the rows and "+" is greyed.
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { listen } from '@tauri-apps/api/event';
	import { invoke } from '$lib/ipc';
	import { TMUX_LAUNCH_LABELS, TMUX_REMOTE_REFRESH_INTERVAL_MS } from '$lib/tmux-panel';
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
	import { endAgentRow } from '$lib/agents/agent-end';
	import { agentRowMenuItems, placeRowMenu, type AgentRowMenuItem } from '$lib/agents/agent-row-menu';
	import { agentRowTmuxSession } from '$lib/agents/agent-rename';
	import { AgentRowRenameInput, selectOnMount } from '$lib/agents/agent-rename-input.svelte';
	import { ClaudeRenameHeldLines } from '$lib/claude-rename';
	import {
		AGENTS_SNAPSHOT_EVENT,
		OUTSIDE_TMUX_HINT,
		OUTSIDE_TMUX_MARK,
		isOutsideTmux,
		type AgentRow
	} from '$lib/agents/snapshot';

	type LaunchKind = 'claude' | 'codex';

	let {
		rootUri = null,
		active = true,
		windowFocused = true,
		onOpenTmux,
		onOpenAttach,
		onLaunch,
		onSessionEnded
	}: {
		/** The window's root. The list is read again when it changes. */
		rootUri?: string | null;
		/** Whether the panel is in front (Rust reads the list every 2 seconds while it is, contract 3 no 2). */
		active?: boolean;
		/** Whether the window is in front (req 108: an ssh root's panel reads its machine again only then). */
		windowFocused?: boolean;
		/**
		 * Open a tmux session the way of req 95 contract 6 (a tmux row, a new session). `host`: the session is on that SSH
		 * machine (an ssh root's window, req 108); it is passed only then.
		 */
		onOpenTmux?: (session: string, detachOthers: boolean, host?: string) => void;
		/** Open (or bring to the front) the claude-attach tab of a background session (contract 7 no 3). */
		onOpenAttach?: (sessionId: string, name: string) => void;
		/** A kind was chosen in the "+" menu. */
		onLaunch?: (kind: LaunchKind) => void;
		/** Req 110 contract 3: Rust answered an End Session… of a row (the page reads the tmux panel again). */
		onSessionEnded?: () => void;
	} = $props();

	const LAUNCH_KINDS: readonly LaunchKind[] = ['claude', 'codex'];

	let listing = $state<AgentPanelListing | null>(null);
	let panelEl: HTMLDivElement | undefined = $state();

	type Menu = { kind: 'launch' } | { kind: 'row'; row: AgentRow; x: number; y: number };
	let menu = $state<Menu | null>(null);
	/** Req 110: the row menu (`position: fixed`, so the side area does not cut it) and where it is once measured. */
	let rowMenuEl: HTMLDivElement | undefined = $state();
	let rowMenuPlace = $state<{ left: number; top: number } | null>(null);

	// The row menu is measured once it is drawn and moved so that it stays inside the window (up or left past an edge).
	$effect(() => {
		const open = menu;
		const el = rowMenuEl;
		if (open?.kind !== 'row' || !el) return;
		const box = el.getBoundingClientRect();
		rowMenuPlace = placeRowMenu({ x: open.x, y: open.y }, { width: box.width, height: box.height }, window);
	});

	let nameOpen = $state(false);
	let nameInput: HTMLInputElement | undefined = $state();
	let nameValue = $state('');
	let nameError = $state<string | null>(null);
	let launchKind = $state<LaunchKind>('claude');

	/** Req 116 contract 6: the lines of this panel's renames that left a Claude Code with its old name. */
	const heldLines = new ClaudeRenameHeldLines();
	/** Req 116 contracts 1・2: the name input of Rename Session… (one row at a time); a rename reads the list again. */
	const rename = new AgentRowRenameInput(heldLines, () => void refresh());

	/** The one line of a press that opened nothing (contract 7 no 2 の 4・no 4). It goes after AGENTS_PANEL_NOTICE_MS. */
	let clickNotice = $state<string | null>(null);
	let clickNoticeTimer: ReturnType<typeof setTimeout> | null = null;

	const launch = $derived(
		listing === null ? { claude: true, codex: true, notice: null } : agentPanelLaunchState(listing)
	);
	const remote = $derived(listing?.remote ?? false);
	/** Req 108: an ssh root's window, decided from the root (before Rust's first answer too). */
	const sshRoot = $derived(rootUri?.startsWith('ssh://') ?? false);
	/** Req 108 contract 14: the machine of an ssh root could not be read — its line replaces the rows, "+" is greyed. */
	const remoteFailed = $derived(remote && !!listing?.failure);
	const rows = $derived(listing === null || remoteFailed ? [] : sortAgentPanelRows(listing.rows));
	// Req 116 decision 13 ③: the row being renamed left the list — stop renaming (nothing is sent; the input does not
	// open again, nor take the focus, when the row comes back).
	$effect(() => {
		const keys = new Set(rows.map((row) => row.key));
		untrack(() => rename.closeUnlessShown(keys));
	});

	function messageOf(err: unknown): string {
		return err instanceof Error ? err.message : String(err);
	}

	/** Req 108 contract 14: what an ssh root's panel shows when `agent_panel_list` itself failed (no row is kept). */
	function remoteFailureListing(failure: string): AgentPanelListing {
		return {
			rows: [],
			rootDisplay: listing?.rootDisplay ?? '',
			home: listing?.home ?? '',
			remote: true,
			tmuxAvailable: false,
			claudeFound: false,
			codexFound: false,
			failure,
			defaultName: listing?.defaultName ?? '',
			worktrees: {}
		};
	}

	let generation = 0;
	/**
	 * Req 108 contract 14 (= contract 7): an ssh root's panel never reads twice at once. A 5 s tick that comes meanwhile
	 * is dropped (the next tick reads), so a slow machine is still read with the interval between; a read asked for by
	 * an action (a press, "+", the panel or the window coming back to the front) runs once right after — only if the
	 * panel is still in front and the window focused then.
	 */
	let reading = false;
	let readAgain = false;
	async function refresh(queue = true): Promise<void> {
		const ssh = sshRoot;
		if (ssh && reading) {
			if (queue) readAgain = true;
			return;
		}
		const mine = ++generation;
		reading = true;
		try {
			const next = await invoke<AgentPanelListing>('agent_panel_list');
			if (mine !== generation || !next) return;
			listing = next;
		} catch (err) {
			if (mine !== generation) return;
			if (ssh) {
				// The machine could not be read: no old row is left to press (contract 8).
				listing = remoteFailureListing(messageOf(err));
			} else if (listing) {
				// Keep the rows read last; say why they are not new.
				listing = { ...listing, failure: messageOf(err) };
			}
		} finally {
			if (mine === generation) {
				reading = false;
				const again = readAgain && sshRoot && active && windowFocused;
				readAgain = false;
				if (again) void refresh();
			}
		}
	}

	/** Req 108: the root changed to or from an ssh root — drop the old rows, menus and fields, and read the new root at once. */
	function forgetRoot() {
		generation++;
		reading = false;
		readAgain = false;
		listing = null;
		menu = null;
		closeNameInput();
		rename.close();
	}

	// Contract 3 no 2: tell Rust whether the panel is in front, each time that changes.
	let shownSent = false;
	$effect(() => {
		const shown = active;
		shownSent = shown;
		void invoke('agent_panel_set_shown', { shown }).catch(() => {});
	});

	// Read once when the panel comes, and again each time the root changes. A change to or from an ssh root never
	// shows the old root's rows meanwhile (req 108).
	let lastRoot: string | null | undefined = undefined;
	$effect(() => {
		const root = rootUri;
		untrack(() => {
			const wasSsh = lastRoot?.startsWith('ssh://') ?? false;
			if (lastRoot !== undefined && lastRoot !== root && (wasSsh || sshRoot)) forgetRoot();
			lastRoot = root;
			void refresh();
		});
	});

	// Req 108 contract 14 (= contract 7): an ssh root's panel reads its machine again every TMUX_REMOTE_REFRESH_INTERVAL_MS
	// while it is in front and the window is focused (at once when that starts again after a first read).
	$effect(() => {
		if (!sshRoot || !active || !windowFocused) return;
		untrack(() => {
			if (listing !== null) void refresh();
		});
		const timer = setInterval(() => void refresh(false), TMUX_REMOTE_REFRESH_INTERVAL_MS);
		return () => clearInterval(timer);
	});

	onMount(() => {
		let disposed = false;
		let unlisten: (() => void) | null = null;
		// The list is sent to every window at once (Rust's `emit`), so the listener takes it from any target.
		// An ssh root's rows are not the Agents window's list: it reads on its own interval (req 108 contract 15).
		listen(AGENTS_SNAPSHOT_EVENT, () => {
			if (!sshRoot) void refresh();
		})
			.then((stop) => {
				if (disposed) stop();
				else unlisten = stop;
			})
			.catch(() => {});
		// Req 116 contract 6: told to every window; heldLines keeps only this panel's renames.
		const unlistenHeld = heldLines.subscribe();
		return () => {
			disposed = true;
			generation++;
			unlisten?.();
			unlistenHeld();
			if (clickNoticeTimer !== null) clearTimeout(clickNoticeTimer);
			// The panel goes while in front (closed window, moved away): Rust no longer counts it.
			if (shownSent) void invoke('agent_panel_set_shown', { shown: false }).catch(() => {});
		};
	});

	/**
	 * Contract 2 no 2: open the kind menu (File ▸ New Agent Session… after the panel is shown). No tmux (contract 10
	 * no 4), or an ssh root whose machine cannot be read (req 108 contract 14), only shows the panel, its line saying
	 * why — the same as the greyed "+". An ssh root makes the session on its machine (req 108 contract 13).
	 */
	export function openLaunchMenu(): void {
		if (listing && (listing.remote ? remoteFailed : !listing.tmuxAvailable)) return;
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
		// Req 108: the root this session is made for — an answer that comes after an ssh root changed opens nothing.
		const root = rootUri;
		const ssh = sshRoot;
		try {
			const created = await invoke<{ id: string; name: string; host?: string }>('agent_panel_new_session', {
				kind: launchKind,
				name: nameValue
			});
			if (ssh && rootUri !== root) return;
			closeNameInput();
			const name = created?.name ?? nameValue;
			// Req 108 contract 13: made on the ssh root's machine — its tab attaches there, and the list is read at once.
			if (created?.host) {
				onOpenTmux?.(name, false, created.host);
				void refresh();
			} else {
				onOpenTmux?.(name, false);
			}
		} catch (err) {
			if (ssh && rootUri !== root) return;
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

	/**
	 * Contract 7: Rust looks the row up again by its key and answers what to open (the one function of req 103). Req 108
	 * contract 12: an ssh root's answer names its machine (`host`); that panel reads its machine again right after.
	 */
	async function open(key: string, detachOthers: boolean) {
		menu = null;
		const ssh = sshRoot;
		// Req 108: an answer for an ssh root that changed while it was awaited is not opened in the new root's window
		// (the root, not `generation`: that grows with every read).
		const root = rootUri;
		const stale = () => ssh && rootUri !== root;
		await openAgentRow(key, detachOthers, {
			// The host is passed on only when Rust answered one (openAgentRow decides the arguments).
			onOpenTmux: (...args) => {
				if (!stale()) onOpenTmux?.(...args);
			},
			onOpenAttach: (sessionId, name) => {
				if (!stale()) onOpenAttach?.(sessionId, name);
			},
			onNotice: (text) => {
				if (!stale()) showClickNotice(text);
			}
		});
		if (ssh && ssh === sshRoot) void refresh();
	}

	function openRowMenu(event: MouseEvent, row: AgentRow) {
		event.preventDefault();
		rowMenuPlace = null;
		menu = { kind: 'row', row, x: event.clientX, y: event.clientY };
	}

	function copyFolderPath(row: AgentRow) {
		menu = null;
		// Issue #1047: the raw cwd (`paths`) when the shown one was sanitized.
		const path = agentPanelFolderPath(listing?.paths?.[row.key] ?? row.cwd, listing?.home ?? '');
		if (path === null) return;
		void navigator.clipboard?.writeText(path).catch(() => {});
	}

	/**
	 * Req 110: End Session… — the sheet and the key to Rust go through the one function of both windows; after Rust
	 * answered, this list is read again at once and the page is told (the tmux panel reads its list again).
	 */
	function endSession(row: AgentRow) {
		menu = null;
		void endAgentRow(
			row,
			{
				onNotice: showClickNotice,
				onRefresh: () => {
					void refresh();
					onSessionEnded?.();
				}
			},
			{ remote: remote || sshRoot }
		);
	}

	/** Req 110 contract 1: an item of the row menu. A greyed item does nothing. */
	function chooseRowItem(item: AgentRowMenuItem, row: AgentRow) {
		if (!item.enabled) return;
		switch (item.action) {
			case 'open':
				void open(row.key, false);
				break;
			case 'open-detach':
				void open(row.key, true);
				break;
			case 'copy-folder':
				copyFolderPath(row);
				break;
			case 'rename':
				menu = null;
				rename.start(row);
				break;
			case 'end':
				endSession(row);
				break;
		}
	}

	// A press outside the menu or Escape closes it. A press outside the name input stops renaming (req 116 contract 1).
	function onWindowPointerDown(event: PointerEvent) {
		const target = event.target as Node | null;
		rename.closeIfOutside(target);
		if (!menu) return;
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
			disabled={remoteFailed}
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
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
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

	{#if listing && !remoteFailed}
		{#if rows.length === 0}
			<p class="agents-empty" data-testid="agents-empty">{AGENTS_PANEL_EMPTY_MESSAGE}</p>
		{:else}
			<div class="agents-list">
				{#each rows as row (row.key)}
					{@const view = agentPanelRowView(row, listing.rootDisplay)}
					{@const folder = agentPanelFolderView(row.cwd, listing.rootDisplay, listing.worktrees?.[row.key])}
					{#if rename.renaming?.key === row.key}
						<!-- Req 116 contract 1: while its name is an input the row does not open (no input inside a button). -->
						<div class="agents-row agents-row-renaming" data-testid="agents-row-{row.key}">
							{@render rowBody(row, view, folder, true)}
							{#if rename.error}
								<p class="agents-rename-error" data-testid="agents-rename-error-{row.key}" role="alert">{rename.error}</p>
							{/if}
						</div>
					{:else}
						<button
							type="button"
							class="agents-row"
							data-testid="agents-row-{row.key}"
							onclick={() => void open(row.key, false)}
							oncontextmenu={(event) => openRowMenu(event, row)}
						>
							{@render rowBody(row, view, folder, false)}
						</button>
					{/if}
					{@const held = heldLines.lineFor(agentRowTmuxSession(row), row.key)}
					{#if held}
						<p class="agents-rename-held" data-testid="agents-rename-held-{row.key}" role="status">{held}</p>
					{/if}
				{/each}
			</div>
		{/if}
	{/if}

	{#if menu?.kind === 'row'}
		{@const row = menu.row}
		<div
			class="agents-menu agents-menu-row"
			role="menu"
			bind:this={rowMenuEl}
			style:left="{rowMenuPlace?.left ?? menu.x}px"
			style:top="{rowMenuPlace?.top ?? menu.y}px"
		>
			{#each agentRowMenuItems(row, { remote: remote || sshRoot }) as item (item.action)}
				<!-- Req 110: a greyed item stays hoverable (aria-disabled) so its reason shows on hover. -->
				<button
					type="button"
					class="agents-menu-item"
					role="menuitem"
					aria-disabled={item.enabled ? undefined : 'true'}
					title={item.reason ?? undefined}
					onclick={() => chooseRowItem(item, row)}>{item.label}</button
				>
			{/each}
		</div>
	{/if}
</div>

{#snippet rowBody(
	row: AgentRow,
	view: ReturnType<typeof agentPanelRowView>,
	folder: ReturnType<typeof agentPanelFolderView>,
	editing: boolean
)}
	<span class="agents-row-line">
		<span class="agents-row-status" data-testid="agents-status-{row.key}" style:color="var({view.colorToken})"
			><span aria-hidden="true">{view.symbol}</span> {view.label}{#if view.detail}&nbsp;{view.detail}{/if}</span
		>
		{#if editing}
			<input
				bind:this={rename.input}
				use:selectOnMount
				class="agents-rename-input"
				data-testid="agents-rename-input-{row.key}"
				type="text"
				aria-label="Session Name"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				value={rename.value}
				oninput={rename.onInput}
				onkeydown={rename.onKey}
			/>
		{:else}
			<span class="agents-row-name">{view.name}</span>
		{/if}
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
		<!-- 要件109 (g): a background session no tmux pane is attached to. A plain mark (clicking it opens the row). -->
		{#if isOutsideTmux(row.origin)}
			<span class="agents-row-outside-tmux" data-testid="agents-outside-tmux-{row.key}" title={OUTSIDE_TMUX_HINT}
				>{OUTSIDE_TMUX_MARK}</span
			>
		{/if}
		{#if view.subagents}
			<span class="agents-row-subagents">{view.subagents}</span>
		{/if}
	</span>
{/snippet}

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

	/* Req 116: a row whose name is an input does not open on a press. */
	.agents-row-renaming {
		cursor: default;
	}

	/* The same tokens as the new session's name input; the negative margin keeps the row's height. */
	.agents-rename-input {
		flex: 1;
		min-width: 0;
		margin: -3px 0;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: inherit;
	}

	.agents-rename-error {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-danger);
	}

	/* Req 116 contract 6: the line under the renamed row (the row's side padding). */
	.agents-rename-held {
		margin: 0;
		padding: 0 8px 4px;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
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

	/* 要件109 (g): the outside-tmux mark, drawn as the Agents window's ssh badge is. */
	.agents-row-outside-tmux {
		flex: none;
		padding: 0 var(--space-1);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		font-size: var(--text-xs);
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

	/* Req 110: a row's menu is placed in the window at the pointer, so the side area's overflow does not cut it. */
	.agents-menu.agents-menu-row {
		position: fixed;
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

	.agents-menu-item:hover:not(:disabled):not([aria-disabled='true']) {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.agents-menu-item:disabled,
	.agents-menu-item[aria-disabled='true'] {
		color: var(--color-text-muted);
		cursor: default;
	}

	.agents-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}
</style>
