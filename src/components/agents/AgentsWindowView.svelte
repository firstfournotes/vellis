<!--
	The Agents window (req 94, contracts 1 and 5-11): the usage band, then the sessions grouped
	machine -> root -> rows (stage 2b, contract 16): This Mac, then the ssh hosts chosen in the
	Machines sheet (stage 2, contract 15). Groups and rows come in the order Rust gave them; the
	status (symbol + label) is Rust's `display`; each row's place column starts with the place name.
	A root heading folds and opens its rows; the folded roots are kept in the `storage` the page
	hands in (machine name and root path only). msg / title / name / reason are untrusted and drawn
	as text. A remote row is read and copied, never jumped to (contract 15 (s7)).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import {
		CONNECT_USAGE_LABEL,
		MACHINES_LABEL,
		NO_SESSIONS_MESSAGE,
		SSH_BADGE,
		USAGE_NOT_CONNECTED_MESSAGE,
		USAGE_RELAY_EXAMPLE,
		estimatedCostTotal,
		formatAge,
		formatEstimatedCost,
		formatPercent,
		formatResetIn,
		lastUpdatedLabel,
		machineRoots,
		rootHeading,
		rowPlaceText,
		allRows,
		filterEntries,
		machineNote,
		parseAddedHost,
		remoteReason,
		sheetEntries,
		toggleHost,
		type AgentRow,
		type AgentsSnapshot,
		type MachineGroup,
		type RateWindow,
		type RootGroup,
		type RowStatus,
		type SessionUsage,
		type SshHostList,
		type StatusDisplay
	} from '$lib/agents/snapshot';
	import { statusColorToken } from '$lib/agents/status-color';
	import { agentKindLabel } from '$lib/agents/agent-panel';
	import { rootRowHint, type RootWindowName } from '$lib/agents/agent-root';
	import {
		isRootCollapsed,
		loadCollapsedRoots,
		saveCollapsedRoots,
		toggleRootCollapsed,
		type CollapsedRoot
	} from '$lib/agents/collapsed-roots';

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
		/** A check changed or a host was added: the page saves the new list. */
		onSetRemoteHosts?: (hosts: string[]) => void;
		/** Where the folded roots are kept (the window's Web Storage). Without one they are not remembered. */
		storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
		/** Req 103: a row with a root outside the Vellis group was pressed: open (or bring forward) its root's window. */
		onOpenRoot?: (key: string) => void;
		/** Req 103: the keys of the rows whose root already has a Vellis window (a press brings it forward). */
		openRootKeys?: readonly string[];
		/** Req 106: per key of openRootKeys, the name of the window a press brings forward (Rust's answer). Without one, the card's name. */
		rootWindowNames?: ReadonlyArray<RootWindowName>;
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
		onOpenRoot,
		openRootKeys = [],
		rootWindowNames = []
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
	let filterText = $state('');
	let addText = $state('');
	let selectedKey = $state<string | null>(null);
	let openChildren = $state<Record<string, boolean>>({});
	/** Contract 16 (t7): the folded roots, read once when the view is made. */
	let collapsed = $state.raw<CollapsedRoot[]>(untrack(() => loadCollapsedRoots(storage)));

	const machines = $derived(snapshot?.machines ?? []);
	const usage = $derived(snapshot?.usage ?? null);
	const costTotal = $derived(snapshot && usage ? estimatedCostTotal(usage, allRows(snapshot)) : null);
	const staleLabel = $derived(snapshot?.stale ? lastUpdatedLabel(snapshot.updated_at_ms, now) : null);

	const entries = $derived(sshHosts ? filterEntries(sheetEntries(sshHosts), filterText) : []);
	const addedHost = $derived(parseAddedHost(addText));

	function openSheet() {
		sheetOpen = true;
		onLoadSshHosts?.();
	}

	function setCheck(host: string, on: boolean) {
		if (!sshHosts) return;
		onSetRemoteHosts?.(toggleHost(sshHosts.selected, host, on));
	}

	function addHost() {
		if (!sshHosts || addedHost === null) return;
		onSetRemoteHosts?.(toggleHost(sshHosts.selected, addedHost, true));
		addText = '';
	}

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

	function windowText(w: RateWindow | null): string {
		if (!w) return '—';
		return `${formatPercent(w.used_percentage)} · ${formatResetIn(w.resets_at, now)}`;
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

	/** Req 103 contract 1: a row with a root is marked read, then its root's window is asked for (the key only). */
	function selectRow(row: AgentRow, group: RootGroup) {
		selectedKey = row.key;
		onMarkRead(row.key);
		if (group.path !== null) onOpenRoot?.(row.key);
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
		copyText([row.cwd, rowPlaceText(row.origin)].filter((s) => s).join('\n'));
	}
</script>

<!-- Issue #986: the symbol and label take the state's colour token; the detail stays the column's colour. -->
{#snippet statusBody(status: RowStatus, display: StatusDisplay)}<span
		style:color="var({statusColorToken(status)})">{display.symbol} {display.label}</span
	>{display.detail ? ` · ${display.detail}` : ''}{/snippet}

{#snippet rowBody(row: AgentRow)}
	<span class="agent-line">
		<span class="agent-status" data-testid="agent-status-{row.key}">{@render statusBody(row.status, row.display)}</span>
		<span class="agent-name" data-testid="agent-name-{row.key}">{row.name}</span>
		<!-- 要件102 契約5 の 5: the kind is marked on the Codex rows only (the Claude Code rows stay as they were). -->
		{#if row.kind === 'codex'}<span class="agent-kind" data-testid="agent-kind-{row.key}">{agentKindLabel(row.kind)}</span>{/if}
		<span class="agent-age" data-testid="agent-age-{row.key}">{formatAge(row.changed_at_ms, now)}</span>
	</span>
	<span class="agent-line agent-sub">
		{#if row.cwd}<span class="agent-cwd" data-testid="agent-cwd-{row.key}">{row.cwd}</span>{/if}
		<span class="agent-place" data-testid="agent-place-{row.key}">{rowPlaceText(row.origin)}</span>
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

	{#if sheetOpen}
		<section class="machines-sheet" data-testid="machines-sheet" aria-label="Machines">
			<p class="machines-lead">Show Claude Code sessions on these ssh hosts.</p>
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
						bind:value={addText}
						onkeydown={(event) => {
							if (event.key === 'Enter') addHost();
						}}
					/>
					<button
						type="button"
						class="agents-button"
						data-testid="machines-add"
						disabled={addedHost === null}
						onclick={addHost}>Add</button
					>
				</div>
			{/if}
			<div class="machines-footer">
				<button type="button" class="agents-button" data-testid="machines-done" onclick={() => (sheetOpen = false)}
					>Done</button
				>
			</div>
		</section>
	{/if}

	{#if snapshot}
		<section class="usage-band" data-testid="usage-band" aria-label="Usage">
			{#if snapshot.usage.connected}
				<span class="usage-item" data-testid="usage-five-hour"
					><span class="usage-label">5-hour limit</span> {windowText(snapshot.usage.five_hour)}</span
				>
				<span class="usage-item" data-testid="usage-seven-day"
					><span class="usage-label">Weekly limit</span> {windowText(snapshot.usage.seven_day)}</span
				>
				<span class="usage-item" data-testid="usage-cost">{formatEstimatedCost(costTotal)}</span>
			{:else}
				<span class="usage-item">{USAGE_NOT_CONNECTED_MESSAGE}</span>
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
			{/if}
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
										<li class="agent-row" data-testid="agent-row-{row.key}">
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
										<!-- Selecting a row: the row's own button gives the keyboard a way in; its click bubbles up to the row. -->
										<!-- svelte-ignore a11y_click_events_have_key_events -->
										<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
										<li
											class="agent-row"
											class:selected={selectedKey === row.key}
											class:stale
											data-testid="agent-row-{row.key}"
											data-stale={stale ? 'true' : undefined}
											onclick={() => selectRow(row, group)}
										>
											<button
												type="button"
												class="agent-main"
												aria-pressed={selectedKey === row.key}
												title={rowHint(row, group)}
											>
												{@render rowBody(row)}
											</button>
											{@render rowExtras(row)}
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
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		padding: var(--space-2) var(--space-3);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}

	.usage-label {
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

	.machines-sheet {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin: var(--space-2) var(--space-3);
		padding: var(--space-2) var(--space-3);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-raised);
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

	.agents-button:disabled {
		cursor: default;
		opacity: 0.5;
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

	.agents-root-name {
		font-weight: 700;
		color: var(--color-text-primary);
	}

	.agents-root-count {
		font-weight: normal;
		color: var(--color-text-secondary);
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
