<!--
	The Agents window (req 94, contracts 1 and 5-11): the usage band (req 104: one bar per weekly limit of `/cost`
	and the relay; pressing them opens the Usage window), then the sessions grouped
	machine -> root -> rows (stage 2b, contract 16): This Mac, then the ssh hosts chosen in the
	Machines sheet (stage 2, contract 15; the sheet is MachinesSheet.svelte, shared with the document
	windows' File > SSH Machines…, req 98). Groups and rows come in the order Rust gave them; the
	status (symbol + label) is Rust's `display`; each row's place column starts with the place name.
	A root heading folds and opens its rows; the folded roots are kept in the `storage` the page
	hands in (machine name and root path only). msg / title / name / reason are untrusted and drawn
	as text. A remote row is read and copied, never jumped to (contract 15 (s7)). Req 104 contract 4.2: while nothing
	has come from the status line relay, a small note with Connect… sits under the list.
	Req 110 (h): a right-click on a row opens the row menu of the Agents panel (the same
	items and functions: Open, Open and Detach Others, Copy Folder Path, Rename Session…, End Session…).
	Req 116: Rename Session… turns the row's name into an input (the tmux panel's `tmux_rename_session`), and a
	rename of this window that left a Claude Code with its old name says why on the row for a few seconds.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import {
		CONNECT_USAGE_LABEL,
		MACHINES_LABEL,
		NO_SESSIONS_MESSAGE,
		OUTSIDE_TMUX_HINT,
		OUTSIDE_TMUX_MARK,
		SSH_BADGE,
		USAGE_NOT_CONNECTED_MESSAGE,
		USAGE_RELAY_EXAMPLE,
		formatAge,
		formatPercent,
		isOutsideTmux,
		lastUpdatedLabel,
		machineRoots,
		rootHeading,
		rootSummary,
		rowPlaceText,
		machineNote,
		remoteReason,
		type AgentRow,
		type AgentsSnapshot,
		type MachineGroup,
		type RootGroup,
		type RowStatus,
		type SessionUsage,
		type SshHostList,
		type StatusDisplay
	} from '$lib/agents/snapshot';
	import { statusColorToken } from '$lib/agents/status-color';
	import { AGENTS_PANEL_NOTICE_MS, agentKindLabel } from '$lib/agents/agent-panel';
	import { endAgentRow } from '$lib/agents/agent-end';
	import { agentRowFolderPath, agentRowMenuItems, placeRowMenu, type AgentRowMenuItem } from '$lib/agents/agent-row-menu';
	import { rootRowHint, type RootWindowName } from '$lib/agents/agent-root';
	import { agentRowTmuxSession } from '$lib/agents/agent-rename';
	import { AgentRowRenameInput, selectOnMount } from '$lib/agents/agent-rename-input.svelte';
	import { ClaudeRenameHeldLines } from '$lib/claude-rename';
	import {
		isRootCollapsed,
		loadCollapsedRoots,
		saveCollapsedRoots,
		toggleRootCollapsed,
		type CollapsedRoot
	} from '$lib/agents/collapsed-roots';
	import { limitsView, type UsageLimits } from '$lib/agents/usage-bars';
	import MachinesSheet from './MachinesSheet.svelte';
	import UsageBarList from '../usage/UsageBarList.svelte';

	interface Props {
		snapshot: AgentsSnapshot | null;
		alwaysOnTop: boolean;
		/** Defaults to the clock (ticking every second). */
		nowMs?: number;
		onToggleAlwaysOnTop: (on: boolean) => void;
		/** A row of the Vellis group: bring its window and tab to the front. */
		onFocusSession: (sessionId: number) => void;
		/** A row of another group was selected: its completion is read. */
		onMarkRead: (key: string) => void;
		/** The Machines sheet's material (null until it comes). */
		sshHosts?: SshHostList | null;
		/** Machines… was pressed: the page asks Rust for the hosts. */
		onLoadSshHosts?: () => void;
		/** A check changed or a host was added: the page saves the new list (and returns the Promise of the save, #1040). */
		onSetRemoteHosts?: (hosts: string[]) => void | PromiseLike<unknown>;
		/** Where the folded roots are kept (the window's Web Storage). Without one they are not remembered. */
		storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
		/**
		 * Req 98 contract 11: File > SSH Machines… with this window in front. Each time it grows, the sheet opens as
		 * Machines… opens it; the value the view is made with opens nothing.
		 */
		openMachinesSignal?: number;
		/**
		 * Req 103: a row with a root outside the Vellis group was pressed: open (or bring forward) its root's window.
		 * Req 110 (h): `detachOthers` is the row menu's Open and Detach Others (the window shows the row detaching the others).
		 */
		onOpenRoot?: (key: string, detachOthers?: boolean) => void;
		/** Req 103: the keys of the rows whose root already has a Vellis window (a press brings it forward). */
		openRootKeys?: readonly string[];
		/** Req 106: per key of openRootKeys, the name of the window a press brings forward (Rust's answer). Without one, the card's name. */
		rootWindowNames?: ReadonlyArray<RootWindowName>;
		/** Req 110: Rust answered an End Session… of a row: the page reads the list again. */
		onSessionEnded?: () => void;
		/** Req 104: Rust's `usage_limits` answer (the relay's week and `/cost`). Without one, no bar. */
		limits?: UsageLimits | null;
		/** Req 104 (A3): the bars (or their one line) were pressed: open the Usage window. */
		onOpenUsage?: () => void;
		/** Req 104 contract 1.5: the band's Refresh (`/cost` again). */
		onRefreshLimits?: () => void;
		/** The page is waiting for a `usage_limits` answer: Refresh is grey, as while Rust runs `/cost`. */
		limitsFetching?: boolean;
		/** The time zone the resets are read and written in. Defaults to this Mac's. */
		timeZone?: string;
	}

	let {
		snapshot,
		alwaysOnTop,
		nowMs,
		onToggleAlwaysOnTop,
		onFocusSession,
		onMarkRead,
		sshHosts = null,
		onLoadSshHosts,
		onSetRemoteHosts,
		storage = null,
		openMachinesSignal = 0,
		onOpenRoot,
		openRootKeys = [],
		rootWindowNames = [],
		onSessionEnded,
		limits = null,
		onOpenUsage,
		onRefreshLimits,
		limitsFetching = false,
		timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
	}: Props = $props();

	const windowNames = $derived(new Map(rootWindowNames.map((entry) => [entry.key, entry.name])));

	let clock = $state(Date.now());
	$effect(() => {
		if (nowMs !== undefined) return;
		const timer = setInterval(() => (clock = Date.now()), 1000);
		return () => clearInterval(timer);
	});
	const now = $derived(nowMs ?? clock);

	let showExample = $state(false);
	let sheetOpen = $state(false);
	let selectedKey = $state<string | null>(null);
	let openChildren = $state<Record<string, boolean>>({});
	/** Contract 16 (t7): the folded roots, read once when the view is made. */
	let collapsed = $state.raw<CollapsedRoot[]>(untrack(() => loadCollapsedRoots(storage)));

	const machines = $derived(snapshot?.machines ?? []);
	const usage = $derived(snapshot?.usage ?? null);
	const { bars, pace, message: limitsLine, updated: limitsUpdated, busy: refreshBusy } = $derived(
		limitsView(limits, limitsFetching, now, timeZone)
	);
	const staleLabel = $derived(snapshot?.stale ? lastUpdatedLabel(snapshot.updated_at_ms, now) : null);

	function openSheet() {
		sheetOpen = true;
		onLoadSshHosts?.();
	}

	let seenMachinesSignal = untrack(() => openMachinesSignal);
	$effect(() => {
		const signal = openMachinesSignal;
		if (signal === seenMachinesSignal) return;
		const grew = signal > seenMachinesSignal;
		seenMachinesSignal = signal;
		if (grew) untrack(openSheet);
	});

	/** This Mac: the empty message unless the list failed. A remote: only once read with no rows. */
	function showsEmpty(machine: MachineGroup, roots: readonly RootGroup[]): boolean {
		if (roots.length > 0) return false;
		if (machine.remote) return machine.remote.phase.kind === 'ok';
		return !snapshot?.failure;
	}

	/** A root group's identity within its machine (Other has no path). */
	function rootKey(group: RootGroup): string {
		return group.path === null ? 'other' : `root:${group.path}`;
	}

	/** A root heading was pressed: fold or open it, and keep the folded roots. */
	function toggleRoot(machineName: string, group: RootGroup) {
		collapsed = toggleRootCollapsed(collapsed, machineName, group.path);
		saveCollapsedRoots(storage, collapsed);
	}

	function rowUsage(row: AgentRow): SessionUsage | null {
		if (!usage || row.session_id === null) return null;
		return Object.hasOwn(usage.by_session, row.session_id) ? usage.by_session[row.session_id] : null;
	}

	function usageText(u: SessionUsage): string {
		const parts: string[] = [];
		if (u.model) parts.push(u.model);
		if (u.context_used_percentage !== null) parts.push(`${formatPercent(u.context_used_percentage)} context`);
		if (u.cost_usd !== null && Number.isFinite(u.cost_usd)) parts.push(`$${u.cost_usd.toFixed(2)}`);
		return parts.join(' · ');
	}

	/**
	 * Req 103 contract 1: a row with a root is marked read, then its root's window is asked for (the key only).
	 * Req 110 (h): Open and Detach Others goes the same way and asks the window to detach the others.
	 */
	function selectRow(row: AgentRow, group: RootGroup, detachOthers = false) {
		selectedKey = row.key;
		onMarkRead(row.key);
		if (group.path === null) return;
		if (detachOthers) onOpenRoot?.(row.key, true);
		else onOpenRoot?.(row.key);
	}

	/** Req 110 (h): the open row menu (a row, its root group, whether it is on another machine, where it was asked for). */
	type RowMenu = { row: AgentRow; group: RootGroup; remote: boolean; x: number; y: number };
	let rowMenu = $state<RowMenu | null>(null);
	let menuEl: HTMLDivElement | undefined = $state();
	/** Where the open menu is, once its size is known (until then, at the pointer). */
	let menuPlace = $state<{ left: number; top: number } | null>(null);

	// The menu is measured once it is drawn and moved so that it stays inside the window (up or left past an edge).
	$effect(() => {
		const menu = rowMenu;
		const el = menuEl;
		if (!menu || !el) return;
		const box = el.getBoundingClientRect();
		menuPlace = placeRowMenu({ x: menu.x, y: menu.y }, { width: box.width, height: box.height }, window);
	});

	/** The one line of an End Session… that Rust refused or that failed. It goes after AGENTS_PANEL_NOTICE_MS. */
	let endNotice = $state<string | null>(null);
	let endNoticeTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => () => {
		if (endNoticeTimer !== null) clearTimeout(endNoticeTimer);
	});

	function showEndNotice(text: string) {
		endNotice = text;
		if (endNoticeTimer !== null) clearTimeout(endNoticeTimer);
		endNoticeTimer = setTimeout(() => {
			endNotice = null;
			endNoticeTimer = null;
		}, AGENTS_PANEL_NOTICE_MS);
	}

	/** Req 116 contract 6: the lines of this window's renames that left a Claude Code with its old name. */
	const heldLines = new ClaudeRenameHeldLines();
	/** Req 116 contracts 1・2: the name input of Rename Session… (one row at a time; it stays across new snapshots). */
	const rename = new AgentRowRenameInput(heldLines);

	// Told to every window; heldLines keeps only this window's renames.
	onMount(() => heldLines.subscribe());

	// Req 116 decision 13 ③: the row being renamed left the snapshot or its root was folded — stop renaming (nothing is
	// sent; the input does not open again, nor take the focus, when the row shows again).
	$effect(() => {
		const shown = new Set<string>();
		for (const machine of machines) {
			for (const group of machineRoots(machine)) {
				if (isRootCollapsed(collapsed, machine.name, group.path)) continue;
				for (const row of group.rows) shown.add(row.key);
			}
		}
		untrack(() => rename.closeUnlessShown(shown));
	});

	/** A right-click is not a press: nothing is selected, read or opened; the menu opens. */
	function openRowMenu(event: MouseEvent, row: AgentRow, group: RootGroup, machine: MachineGroup) {
		event.preventDefault();
		event.stopPropagation();
		menuPlace = null;
		rowMenu = { row, group, remote: machine.remote != null, x: event.clientX, y: event.clientY };
	}

	/** Req 110 (h): the items do what the Agents panel's do; a greyed item does nothing. */
	function chooseRowItem(item: AgentRowMenuItem, menu: RowMenu) {
		if (!item.enabled) return;
		rowMenu = null;
		const { row, group, remote } = menu;
		switch (item.action) {
			case 'open':
				if (row.origin.place === 'vellis') onFocusSession(row.origin.session_id);
				else selectRow(row, group);
				break;
			case 'open-detach':
				selectRow(row, group, true);
				break;
			case 'copy-folder': {
				// Issue #1047: the raw cwd (`paths`) when the shown one was sanitized.
				const path = agentRowFolderPath(row, snapshot?.paths?.[row.key]);
				if (path !== null) copyText(path);
				break;
			}
			case 'rename':
				rename.start(row);
				break;
			case 'end':
				void endAgentRow(row, { onNotice: showEndNotice, onRefresh: () => onSessionEnded?.() }, { remote });
				break;
		}
	}

	// A press outside the menu or Escape closes it. A press outside the name input stops renaming (req 116 contract 1).
	function onWindowPointerDown(event: PointerEvent) {
		const target = event.target as Node | null;
		rename.closeIfOutside(target);
		if (!rowMenu) return;
		if (target && menuEl?.contains(target)) return;
		rowMenu = null;
	}

	function onWindowKey(event: KeyboardEvent) {
		if (rowMenu && event.key === 'Escape') rowMenu = null;
	}

	/**
	 * Req 103 contract 5: what a press does, on hover (rows with a root only). Req 106 contract 4: a window already
	 * open is named as Rust named it (a worktree's window by its folder); a new window is the root's (the card's name).
	 */
	function rowHint(row: AgentRow, group: RootGroup): string | undefined {
		if (group.path === null) return undefined;
		if (!openRootKeys.includes(row.key)) return rootRowHint(group.name, false);
		return rootRowHint(windowNames.get(row.key) ?? group.name, true);
	}

	function toggleChildren(key: string, event: MouseEvent) {
		event.stopPropagation();
		openChildren[key] = !openChildren[key];
	}

	function copyText(text: string) {
		void navigator.clipboard?.writeText(text).catch(() => {});
	}

	function copyHints(row: AgentRow, event: MouseEvent) {
		event.stopPropagation();
		// Issue #1047: the raw cwd (`paths`) when the shown one was sanitized.
		const cwd = snapshot?.paths?.[row.key] ?? row.cwd;
		copyText([cwd, rowPlaceText(row.origin)].filter((s) => s).join('\n'));
	}
</script>

<!-- Issue #986: the symbol and label take the state's colour token; the detail stays the column's colour. -->
{#snippet statusBody(status: RowStatus, display: StatusDisplay)}<span
		style:color="var({statusColorToken(status)})">{display.symbol} {display.label}</span
	>{display.detail ? ` · ${display.detail}` : ''}{/snippet}

{#snippet rowBody(row: AgentRow, editing = false)}
	<span class="agent-line">
		<span class="agent-status" data-testid="agent-status-{row.key}">{@render statusBody(row.status, row.display)}</span>
		{#if editing}
			<input
				bind:this={rename.input}
				use:selectOnMount
				class="agent-rename-input"
				data-testid="agent-rename-input-{row.key}"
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
			<span class="agent-name" data-testid="agent-name-{row.key}">{row.name}</span>
		{/if}
		<!-- 要件102 契約5 の 5: the kind is marked on the Codex rows only (the Claude Code rows stay as they were). -->
		{#if row.kind === 'codex'}<span class="agent-kind" data-testid="agent-kind-{row.key}">{agentKindLabel(row.kind)}</span>{/if}
		<span class="agent-age" data-testid="agent-age-{row.key}">{formatAge(row.changed_at_ms, now)}</span>
	</span>
	<span class="agent-line agent-sub">
		{#if row.cwd}<span class="agent-cwd" data-testid="agent-cwd-{row.key}">{row.cwd}</span>{/if}
		<span class="agent-place" data-testid="agent-place-{row.key}">{rowPlaceText(row.origin, row.name)}</span>
		<!-- 要件109 (g): a background session no tmux pane is attached to. A plain mark (the row opens when it is clicked). -->
		{#if isOutsideTmux(row.origin)}
			<span class="agent-outside-tmux" data-testid="agent-outside-tmux-{row.key}" title={OUTSIDE_TMUX_HINT}
				>{OUTSIDE_TMUX_MARK}</span
			>
		{/if}
	</span>
	{#if row.msg}
		<span class="agent-msg" data-testid="agent-msg-{row.key}">{row.msg}</span>
	{/if}
	{@const u = rowUsage(row)}
	{#if u}
		<span class="agent-usage" data-testid="agent-usage-{row.key}">{usageText(u)}</span>
	{/if}
{/snippet}

{#snippet rowExtras(row: AgentRow)}
	{#if row.active_children > 0}
		<button
			type="button"
			class="agent-children-toggle"
			data-testid="agent-children-{row.key}"
			aria-expanded={!!openChildren[row.key]}
			onclick={(event) => toggleChildren(row.key, event)}>+{row.active_children}</button
		>
		{#if openChildren[row.key]}
			<ul class="agent-children" data-testid="agent-children-list-{row.key}">
				{#each row.children as child (child.id)}
					<li class="agent-child">
						<span class="agent-status">{@render statusBody(child.status, child.display)}</span>
						{#if child.title}<span class="agent-name">{child.title}</span>{/if}
						{#if child.msg}<span class="agent-msg">{child.msg}</span>{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
{/snippet}

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKey} />

<div class="agents-window-view" data-testid="agents-window-view">
	<header class="agents-header">
		<h1 class="agents-title">Agents</h1>
		<span class="agents-actions">
			<button
				type="button"
				class="agents-button"
				data-testid="agents-machines"
				aria-expanded={sheetOpen}
				onclick={openSheet}>{MACHINES_LABEL}</button
			>
			<button
				type="button"
				class="agents-pin"
				class:active={alwaysOnTop}
				data-testid="agents-pin"
				aria-label="Always on Top"
				aria-pressed={alwaysOnTop}
				title="Always on Top"
				onclick={() => onToggleAlwaysOnTop(!alwaysOnTop)}>Always on Top</button
			>
		</span>
	</header>

	{#if endNotice}
		<p class="agents-end-notice" data-testid="agents-end-notice" role="status">{endNotice}</p>
	{/if}

	{#if sheetOpen}
		<MachinesSheet {sshHosts} onSetRemoteHosts={(hosts) => onSetRemoteHosts?.(hosts)} onDone={() => (sheetOpen = false)} />
	{/if}

	{#if snapshot}
		<section class="usage-band" data-testid="usage-band" aria-label="Usage">
			{#if pace}
				<p class="usage-pace" data-testid="usage-pace">{pace}</p>
			{/if}
			{#if bars.length > 0 || limitsLine}
				<button type="button" class="usage-bars" data-testid="usage-bars" title="Open Usage" onclick={() => onOpenUsage?.()}>
					{#if limitsLine}
						<span class="usage-limits-message" data-testid="usage-limits-message">{limitsLine}</span>
					{/if}
					<UsageBarList {bars} />
				</button>
			{/if}
			<span class="usage-band-foot">
				{#if limitsUpdated}
					<span class="usage-limits-updated" data-testid="usage-limits-updated">{limitsUpdated}</span>
				{/if}
				<button
					type="button"
					class="agents-button"
					data-testid="usage-refresh"
					disabled={refreshBusy}
					onclick={() => onRefreshLimits?.()}>Refresh</button
				>
			</span>
		</section>

		{#if snapshot.failure}
			<p class="agents-failure" data-testid="agents-failure">{snapshot.failure}</p>
		{/if}
		{#if staleLabel}
			<span class="agents-stale" data-testid="agents-stale">{staleLabel}</span>
		{/if}

		{#each machines as machine (machine.name)}
			{@const note = machineNote(machine.remote)}
			{@const reason = remoteReason(machine.remote)}
			{@const stale = machine.remote?.stale ?? false}
			{@const roots = machineRoots(machine)}
			<section
				class="agents-machine"
				data-testid="agents-machine"
				data-machine={machine.name}
				data-remote={machine.remote ? 'true' : 'false'}
			>
				<div class="agents-machine-heading">
					<h2 class="agents-machine-name" data-testid="agents-machine-name">{machine.name}</h2>
					{#if machine.remote}
						<span class="agents-machine-ssh" data-testid="agents-machine-ssh">{SSH_BADGE}</span>
					{/if}
					{#if note}
						<span class="agents-machine-note" data-testid="agents-machine-note">({note})</span>
					{/if}
				</div>
				{#if reason}
					<p class="agents-machine-reason" data-testid="agents-machine-reason">{reason}</p>
				{/if}
				{#if showsEmpty(machine, roots)}
					<p class="agents-empty" data-testid="agents-empty">{NO_SESSIONS_MESSAGE}</p>
				{/if}
				{#each roots as group (rootKey(group))}
					{@const folded = isRootCollapsed(collapsed, machine.name, group.path)}
					{@const summary = folded ? rootSummary(group) : null}
					<section class="agents-root" data-testid="agents-root">
						<h3 class="agents-root-heading-wrap">
							<button
								type="button"
								class="agents-root-heading"
								data-testid="agents-root-heading"
								aria-expanded={!folded}
								title={group.display_path ?? undefined}
								onclick={() => toggleRoot(machine.name, group)}
							>
								<span class="agents-root-chevron" data-testid="agents-root-chevron" aria-hidden="true"></span>
								<span class="agents-root-title" data-testid="agents-root-title"
									><span class="agents-root-name">{group.name}</span>
									<span class="agents-root-count">{rootHeading(group).slice(group.name.length).trim()}</span></span
								>
								<!-- Req 114: a folded root shows, after its counts, the state of its rows (the symbol and words only). -->
								{#if summary}
									<span class="agents-root-status" data-testid="agents-root-status"
										><span style:color="var({statusColorToken(summary.status)})"
											>{summary.display.symbol} {summary.display.label}</span
										></span
									>
								{/if}
								{#if group.parent_hint}
									<span class="agents-root-hint" data-testid="agents-root-hint">{group.parent_hint}</span>
								{/if}
							</button>
						</h3>
						{#if !folded}
							<ul class="agents-rows">
								{#each group.rows as row (row.key)}
									{#if row.origin.place === 'vellis'}
										{@const sessionId = row.origin.session_id}
										<li
											class="agent-row"
											data-testid="agent-row-{row.key}"
											oncontextmenu={(event) => openRowMenu(event, row, group, machine)}
										>
											<button
												type="button"
												class="agent-main"
												data-testid="agent-open-{row.key}"
												onclick={() => onFocusSession(sessionId)}
											>
												{@render rowBody(row)}
											</button>
											{@render rowExtras(row)}
										</li>
									{:else}
										{@const editing = rename.renaming?.key === row.key}
										{@const held = machine.remote == null ? heldLines.lineFor(agentRowTmuxSession(row), row.key) : null}
										<!-- Selecting a row: the row's own button gives the keyboard a way in; its click bubbles up to the row. -->
										<!-- svelte-ignore a11y_click_events_have_key_events -->
										<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
										<li
											class="agent-row"
											class:selected={selectedKey === row.key}
											class:stale
											data-testid="agent-row-{row.key}"
											data-stale={stale ? 'true' : undefined}
											onclick={editing ? undefined : () => selectRow(row, group)}
											oncontextmenu={(event) => openRowMenu(event, row, group, machine)}
										>
											{#if editing}
												<!-- Req 116 contract 1: while its name is an input the row is not a button and does not open. -->
												<div class="agent-main agent-main-renaming">
													{@render rowBody(row, true)}
												</div>
											{:else}
												<button
													type="button"
													class="agent-main"
													aria-pressed={selectedKey === row.key}
													title={rowHint(row, group)}
												>
													{@render rowBody(row)}
												</button>
											{/if}
											{@render rowExtras(row)}
											{#if editing && rename.error}
												<p class="agent-rename-line agent-rename-error" data-testid="agent-rename-error-{row.key}" role="alert">
													{rename.error}
												</p>
											{/if}
											{#if held}
												<p class="agent-rename-line" data-testid="agent-rename-held-{row.key}" role="status">{held}</p>
											{/if}
											{#if selectedKey === row.key}
												<button
													type="button"
													class="agents-button agent-copy"
													data-testid="agent-copy-{row.key}"
													onclick={(event) => copyHints(row, event)}>Copy</button
												>
											{/if}
										</li>
									{/if}
								{/each}
							</ul>
						{/if}
					</section>
				{/each}
			</section>
		{/each}

		{#if !snapshot.usage.connected}
			<div class="usage-relay-note" data-testid="usage-relay-note">
				<span>{USAGE_NOT_CONNECTED_MESSAGE}</span>
				<button type="button" class="agents-button" data-testid="connect-usage" onclick={() => (showExample = true)}
					>{CONNECT_USAGE_LABEL}</button
				>
				{#if showExample}
					<span class="usage-example">
						<code data-testid="usage-relay-example">{USAGE_RELAY_EXAMPLE}</code>
						<button
							type="button"
							class="agents-button"
							data-testid="copy-usage-example"
							onclick={() => copyText(USAGE_RELAY_EXAMPLE)}>Copy</button
						>
					</span>
				{/if}
			</div>
		{/if}
	{/if}

	{#if rowMenu}
		{@const menu = rowMenu}
		<div
			class="agents-row-menu"
			role="menu"
			data-testid="agents-row-menu"
			bind:this={menuEl}
			style:left="{menuPlace?.left ?? menu.x}px"
			style:top="{menuPlace?.top ?? menu.y}px"
		>
			{#each agentRowMenuItems(menu.row, { remote: menu.remote, folderKnown: agentRowFolderPath(menu.row) !== null }) as item (item.action)}
				<!-- A greyed item stays hoverable (aria-disabled) so its reason shows on hover. -->
				<button
					type="button"
					class="agents-row-menu-item"
					role="menuitem"
					aria-disabled={item.enabled ? undefined : 'true'}
					title={item.reason ?? undefined}
					onclick={() => chooseRowItem(item, menu)}>{item.label}</button
				>
			{/each}
		</div>
	{/if}
</div>

<style>
	.agents-window-view {
		display: flex;
		flex-direction: column;
		height: 100%;
		overflow: auto;
		font: var(--text-sm) var(--font-ui);
		color: var(--color-text-primary);
		background: var(--color-bg-base);
	}

	.agents-header {
		position: sticky;
		top: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-height: 28px;
		padding: var(--space-1) var(--space-3);
		background: var(--color-bg-base);
		border-bottom: 1px solid var(--color-border);
	}

	.agents-title {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-text-secondary);
	}

	.agents-actions {
		position: absolute;
		right: var(--space-3);
		display: flex;
		gap: var(--space-2);
	}

	.agents-pin,
	.agents-button,
	.agent-children-toggle {
		font: inherit;
		font-size: var(--text-xs);
		padding: 1px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.agents-pin.active {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
		border-color: var(--color-accent);
	}

	.agents-pin:focus-visible,
	.agents-button:focus-visible,
	.agent-children-toggle:focus-visible,
	.agent-main:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	.usage-band {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}

	.usage-pace {
		margin: 0;
		color: var(--color-text-primary);
	}

	/* The bars are one button: a press opens the Usage window. */
	.usage-bars {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		padding: 0;
		margin: 0;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.usage-bars:hover {
		background: var(--color-bg-hover);
	}

	.usage-bars:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	.usage-limits-message {
		color: var(--color-text-secondary);
	}

	.usage-band-foot {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.usage-band-foot .agents-button:disabled {
		cursor: default;
		opacity: 0.5;
	}

	/* Req 104 contract 4.2: the relay note under the list, small. */
	.usage-relay-note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		margin: var(--space-2) var(--space-3) var(--space-3);
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.usage-example {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-basis: 100%;
	}

	.usage-example code {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		padding: 1px var(--space-1);
		border-radius: var(--radius-sm);
		background: var(--color-bg-raised);
		user-select: all;
	}

	.agents-failure {
		margin: var(--space-2) var(--space-3) 0;
		color: var(--color-danger);
	}

	.agents-end-notice {
		margin: var(--space-2) var(--space-3) 0;
		color: var(--color-text-muted);
	}

	.agents-row-menu {
		position: fixed;
		z-index: 100;
		min-width: 180px;
		padding: 5px;
		border-radius: var(--radius-md);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
	}

	.agents-row-menu-item {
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

	.agents-row-menu-item:hover:not([aria-disabled='true']) {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.agents-row-menu-item[aria-disabled='true'] {
		color: var(--color-text-muted);
		cursor: default;
	}

	.agents-row-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.agents-stale {
		display: block;
		margin: var(--space-1) var(--space-3) 0;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.agents-empty {
		margin: var(--space-4) var(--space-3);
		color: var(--color-text-muted);
	}

	.agents-machine {
		padding: var(--space-2) 0;
	}

	.agents-machine-heading {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		margin: 0 var(--space-3);
		padding: var(--space-1) 0;
	}

	.agents-machine-name {
		margin: 0;
		font-size: var(--text-lg);
		font-weight: 700;
		color: var(--color-text-primary);
	}

	.agents-machine-ssh {
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		padding: 0 var(--space-1);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		color: var(--color-text-muted);
	}

	.agents-machine-note {
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.agents-machine-reason {
		margin: var(--space-1) var(--space-3) 0;
		font-size: var(--text-xs);
		color: var(--color-text-secondary);
	}

	.agent-row.stale {
		opacity: 0.55;
	}

	/* Issue #979 (案B): each root is a card on the window ground, indented under its machine. */
	.agents-root {
		margin: var(--space-2) var(--space-3) var(--space-2) var(--space-5);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		overflow: hidden;
	}

	.agents-root-heading-wrap {
		margin: 0;
		font: inherit;
	}

	/* The band: the whole button folds / opens the card (its children do not stop the click). */
	.agents-root-heading {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		padding: var(--space-1) var(--space-3);
		border: 0;
		background: var(--color-accent-soft);
		font: inherit;
		font-size: var(--text-md);
		font-weight: 700;
		letter-spacing: normal;
		color: var(--color-text-primary);
		text-align: left;
		cursor: pointer;
	}

	/* A hover tint laid over the band's colour (the band keeps --color-accent-soft as its background-color). */
	.agents-root-heading:hover {
		background-image: linear-gradient(var(--color-bg-hover), var(--color-bg-hover));
	}

	/* The chevron: two sides of a small square, turned to point right (folded) or down (open). */
	.agents-root-chevron {
		display: inline-block;
		flex-shrink: 0;
		width: 6px;
		height: 6px;
		margin: 0 2px;
		border: 0 solid currentcolor;
		border-top-width: 1.5px;
		border-right-width: 1.5px;
		color: var(--color-text-secondary);
		transform: rotate(45deg);
		transition: transform var(--duration-fast) var(--ease-out);
	}

	.agents-root-heading[aria-expanded='true'] .agents-root-chevron {
		transform: rotate(135deg);
	}

	/*
	 * Req 114 contract 3: the name and the count shrink apart inside the title — the count gives way first (it is
	 * cut), the name does not shrink and is cut by the title only once the count is gone; the summary never shrinks.
	 */
	.agents-root-title {
		display: inline-flex;
		align-items: baseline;
		column-gap: 0.25em;
		flex-shrink: 1;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}

	.agents-root-name {
		flex-shrink: 0;
		font-weight: 700;
		color: var(--color-text-primary);
		white-space: nowrap;
	}

	.agents-root-count {
		flex-shrink: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: normal;
		color: var(--color-text-secondary);
	}

	.agents-root-status {
		flex-shrink: 0;
		white-space: nowrap;
		font-weight: 500;
	}

	.agents-root-heading:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.agents-root-hint {
		font-weight: normal;
		letter-spacing: normal;
		color: var(--color-text-muted);
		opacity: 0.75;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* The line under the band: the list's top edge, so a folded card (no list) has none. */
	.agents-rows {
		margin: 0;
		padding: 0;
		list-style: none;
		border-top: 1px solid var(--color-border-strong);
	}

	.agent-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: var(--space-1) var(--space-2);
		padding: var(--space-1) var(--space-3) var(--space-1) var(--space-5);
		border-bottom: 1px solid var(--color-border);
	}

	.agent-row:last-child {
		border-bottom: 0;
	}

	.agent-row:hover {
		background: var(--color-bg-hover);
	}

	.agent-row.selected {
		background: var(--color-bg-active);
	}

	.agent-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	/* Req 116: a row whose name is an input does not open on a press. */
	.agent-main-renaming {
		cursor: default;
	}

	/* The input takes the name's place; the negative margin keeps the row's height. */
	.agent-rename-input {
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

	/* Req 116: the error of a rename, or why Claude Code kept its old name, under the row's lines. */
	.agent-rename-line {
		flex-basis: 100%;
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.agent-rename-error {
		color: var(--color-danger);
	}

	.agent-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	.agent-sub {
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.agent-status {
		flex-shrink: 0;
		font-weight: 500;
		color: var(--color-text-secondary);
	}

	.agent-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.agent-kind {
		flex-shrink: 0;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.agent-age {
		margin-left: auto;
		flex-shrink: 0;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
		font-variant-numeric: tabular-nums;
	}

	.agent-cwd,
	.agent-place {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* 要件109 (g): the outside-tmux mark, drawn as the machine's ssh badge is. */
	.agent-outside-tmux {
		flex-shrink: 0;
		padding: 0 var(--space-1);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		white-space: nowrap;
	}

	.agent-msg {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-secondary);
	}

	.agent-usage {
		font-size: var(--text-xs);
		color: var(--color-text-muted);
		font-variant-numeric: tabular-nums;
	}

	.agent-children {
		flex-basis: 100%;
		margin: 0;
		padding: 0 0 0 var(--space-4);
		list-style: none;
	}

	.agent-child {
		display: flex;
		gap: var(--space-2);
		padding: 2px 0;
		font-size: var(--text-xs);
	}
</style>
