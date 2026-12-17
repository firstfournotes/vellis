<!--
	The Usage window's contents (requirements.md #104, addendum a: A4, A6, (o)): the environments, the providers, the
	period and Cost / Tokens / Limits; the total and the sessions, Claude Code and Codex apart, the graph by day (by
	hour for the past 24 hours, plain SVG), Totals, Tokens by type and the Breakdown by model or by day. Every cost is
	an estimate and says so; a model without a price costs `—` and is left out of the totals (with a note). The hosts of
	`agents.remoteHosts` are environments too (addendum a: A7); a host that failed or is being read gets one line under
	the total, in words (not by colour alone). Limits shows
	the bars of the Agents window and the whole `/cost` text, drawn as text. The page asks Rust; this view only draws.
-->
<script lang="ts">
	import { costTextForDisplay, limitsView, type UsageLimits } from '$lib/agents/usage-bars';
	import {
		UNPRICED_NOTE,
		USAGE_MODES,
		USAGE_PERIODS,
		USAGE_PROVIDERS,
		environmentOptions,
		formatEstimatedUsd,
		formatTokens,
		providerName,
		remoteNotes,
		sessionsText,
		shareText,
		type EnvironmentFilter,
		type ProviderFilter,
		type ProviderTotal,
		type SeriesPoint,
		type UsageMode,
		type UsagePeriod,
		type UsageReport
	} from '$lib/usage/usage-report';
	import UsageBarList from './UsageBarList.svelte';

	interface Props {
		report: UsageReport | null;
		reportLoading?: boolean;
		limits: UsageLimits | null;
		limitsFetching?: boolean;
		period: UsagePeriod;
		provider: ProviderFilter;
		environment: EnvironmentFilter;
		mode: UsageMode;
		onPeriod: (period: UsagePeriod) => void;
		onProvider: (provider: ProviderFilter) => void;
		onEnvironment: (environment: EnvironmentFilter) => void;
		onMode: (mode: UsageMode) => void;
		onRefresh: () => void;
		/** Defaults to the clock (the bars' now mark and `Updated … ago`). */
		nowMs?: number;
		/** The time zone the resets are read and written in. Defaults to this Mac's. */
		timeZone?: string;
	}

	let {
		report,
		reportLoading = false,
		limits,
		limitsFetching = false,
		period,
		provider,
		environment,
		mode,
		onPeriod,
		onProvider,
		onEnvironment,
		onMode,
		onRefresh,
		nowMs,
		timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
	}: Props = $props();

	let clock = $state(Date.now());
	$effect(() => {
		if (nowMs !== undefined) return;
		const timer = setInterval(() => (clock = Date.now()), 30_000);
		return () => clearInterval(timer);
	});
	const now = $derived(nowMs ?? clock);

	const BREAKDOWNS = [
		{ value: 'model', label: 'Model' },
		{ value: 'day', label: 'Day' }
	] as const;
	let breakdown = $state<(typeof BREAKDOWNS)[number]['value']>('model');

	/** The answer's hosts; the one chosen stays listed while an answer without it is drawn. */
	const environments = $derived(environmentOptions(report, environment));
	const notes = $derived(remoteNotes(report));

	const byCost = $derived(mode === 'cost');
	const total = $derived(report?.total ?? null);
	const wholeTokens = $derived(total?.processed ?? 0);
	const wholeCost = $derived(total?.cost_usd ?? 0);

	const { bars, pace, message: limitsLine, updated: limitsUpdated, busy: limitsBusy } = $derived(
		limitsView(limits, limitsFetching, now, timeZone)
	);
	const costText = $derived(limits?.cost?.full_text != null ? costTextForDisplay(limits.cost.full_text) : null);

	// --- the graph -------------------------------------------------------------------------------

	const CHART_WIDTH = 600;
	const CHART_HEIGHT = 180;
	const PLOT_LEFT = 8;
	const PLOT_RIGHT = CHART_WIDTH - 8;
	const PLOT_TOP = 22;
	const PLOT_BOTTOM = CHART_HEIGHT - 24;

	const series = $derived(report?.series ?? []);
	const values = $derived(series.map((p) => (byCost ? p.cost_usd : p.processed)));
	const maxValue = $derived(Math.max(0, ...values.filter((v) => Number.isFinite(v))));
	const points = $derived(
		values.map((value, i) => {
			const x = series.length <= 1 ? (PLOT_LEFT + PLOT_RIGHT) / 2 : PLOT_LEFT + (i * (PLOT_RIGHT - PLOT_LEFT)) / (series.length - 1);
			const y = maxValue > 0 ? PLOT_BOTTOM - (Math.max(0, value) / maxValue) * (PLOT_BOTTOM - PLOT_TOP) : PLOT_BOTTOM;
			return { x, y, value, point: series[i]! };
		})
	);
	const linePath = $derived(points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
	const areaPath = $derived(
		points.length > 1
			? `${linePath} L${points[points.length - 1]!.x.toFixed(1)},${PLOT_BOTTOM} L${points[0]!.x.toFixed(1)},${PLOT_BOTTOM} Z`
			: ''
	);
	const axisLabels = $derived(
		points.length === 0
			? []
			: [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])].map((i) => ({
					x: points[i]!.x,
					anchor: points.length === 1 ? 'middle' : i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle',
					text: pointLabel(points[i]!.point, false)
				}))
	);

	function valueText(value: number): string {
		return byCost ? formatEstimatedUsd(value) : formatTokens(value);
	}

	const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
	const hourFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric' });
	const dayHourFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric' });

	function pointLabel(point: SeriesPoint, full: boolean): string {
		if (report?.bucket === 'hour') return (full ? dayHourFormat : hourFormat).format(new Date(point.start_ms));
		return dayFormat.format(new Date(point.start_ms));
	}

	// --- the rows --------------------------------------------------------------------------------

	function providerCost(p: ProviderTotal): number | null {
		return p.unpriced && p.cost_usd === 0 ? null : p.cost_usd;
	}

	function share(tokens: number, cost: number | null): string {
		return byCost ? shareText(cost, wholeCost) : shareText(tokens, wholeTokens);
	}

	const modelRows = $derived(
		(report?.models ?? []).map((m) => ({ key: `${m.provider}:${m.model}`, name: m.model, tokens: m.processed, cost: m.cost_usd }))
	);
	const dayRows = $derived(
		series
			.filter((p) => p.processed !== 0)
			.map((p) => ({ key: String(p.start_ms), name: pointLabel(p, true), tokens: p.processed, cost: p.cost_usd as number | null }))
			.reverse()
	);
	const breakdownRows = $derived(breakdown === 'model' ? modelRows : dayRows);

	const totals = $derived(
		total
			? [
					{ id: 'processed', label: 'Processed tokens', value: formatTokens(total.processed) },
					{ id: 'cached-input', label: 'Cached input', value: formatTokens(total.cached_input) },
					{ id: 'uncached-input', label: 'Uncached input', value: formatTokens(total.uncached_input) },
					{ id: 'output', label: 'Output', value: formatTokens(total.output) },
					{ id: 'cache-savings', label: 'Cache savings', value: formatEstimatedUsd(total.cache_savings_usd) }
				]
			: []
	);
	const types = $derived(
		total
			? [
					{ id: 'input', label: 'Input', value: total.input },
					{ id: 'cache-read', label: 'Cache read', value: total.cache_read },
					{ id: 'cache-write', label: 'Cache write', value: total.cache_write },
					{ id: 'output', label: 'Output', value: total.output }
				]
			: []
	);
	const typesWhole = $derived(types.reduce((sum, t) => sum + t.value, 0));
</script>

<div class="usage-window-view" data-testid="usage-window-view">
	<header class="usage-header">
		<h1 class="usage-title">Usage</h1>
		<span class="usage-header-controls">
			<select
				class="usage-select"
				data-testid="usage-environment"
				aria-label="Environments"
				onchange={(event) => onEnvironment(event.currentTarget.value as EnvironmentFilter)}
			>
				{#each environments as option (option.value)}
					<option value={option.value} selected={option.value === environment}>{option.label}</option>
				{/each}
			</select>
			<select
				class="usage-select"
				data-testid="usage-provider"
				aria-label="Providers"
				onchange={(event) => onProvider(event.currentTarget.value as ProviderFilter)}
			>
				{#each USAGE_PROVIDERS as option (option.value)}
					<option value={option.value} selected={option.value === provider}>{option.label}</option>
				{/each}
			</select>
			<button
				type="button"
				class="usage-button"
				data-testid="usage-window-refresh"
				disabled={mode === 'limits' && limitsBusy}
				onclick={onRefresh}>Refresh</button
			>
		</span>
	</header>

	<div class="usage-controls">
		<span class="usage-segments" role="group" aria-label="Period">
			{#each USAGE_PERIODS as option (option.value)}
				<button
					type="button"
					class="usage-segment"
					data-testid="usage-period-{option.value}"
					aria-pressed={option.value === period}
					onclick={() => onPeriod(option.value)}>{option.label}</button
				>
			{/each}
		</span>
		<span class="usage-segments" role="group" aria-label="Show">
			{#each USAGE_MODES as option (option.value)}
				<button
					type="button"
					class="usage-segment"
					data-testid="usage-mode-{option.value}"
					aria-pressed={option.value === mode}
					onclick={() => onMode(option.value)}>{option.label}</button
				>
			{/each}
		</span>
	</div>

	{#if mode === 'limits'}
		<section class="usage-card usage-limits" data-testid="usage-limits" aria-label="Limits">
			{#if pace}
				<p class="usage-pace" data-testid="usage-pace">{pace}</p>
			{/if}
			{#if limitsLine}
				<p class="usage-limits-message" data-testid="usage-limits-message">{limitsLine}</p>
			{/if}
			<UsageBarList {bars} />
			<p class="usage-muted">
				{#if limitsUpdated}<span data-testid="usage-limits-updated">{limitsUpdated}</span>{/if}
				{#if limitsBusy}<span data-testid="usage-limits-fetching">Updating…</span>{/if}
				{#if !limits && !limitsBusy}<span>The plan limits have not been read yet.</span>{/if}
			</p>
			{#if costText !== null}
				<pre class="usage-cost-text" data-testid="usage-cost-text">{costText}</pre>
			{/if}
		</section>
	{:else if report && total}
		<section class="usage-summary">
			<div class="usage-total-block">
				<span class="usage-muted">{byCost ? 'Cost' : 'Processed tokens'}</span>
				<span class="usage-total" data-testid="usage-total">{byCost ? formatEstimatedUsd(total.cost_usd) : formatTokens(total.processed)}</span>
				<span class="usage-total-sessions" data-testid="usage-total-sessions">{sessionsText(total.sessions)}</span>
			</div>
			<ul class="usage-providers">
				{#each report.providers as p (p.provider)}
					<li class="usage-provider-row" data-testid="usage-provider-row" data-provider={p.provider}>
						<span class="usage-provider-name">{providerName(p.provider)}</span>
						<span class="usage-muted">{sessionsText(p.sessions)}</span>
						<span>{formatTokens(p.processed)}</span>
						<span>{formatEstimatedUsd(providerCost(p))}</span>
						<span class="usage-share">{share(p.processed, providerCost(p))}</span>
					</li>
				{/each}
			</ul>
		</section>
		{#if notes.length > 0}
			<ul class="usage-remote-notes" aria-label="Remote machines">
				{#each notes as note}
					<li class="usage-remote-note" data-testid="usage-remote-note" data-host={note.host} data-state={note.state}>{note.text}</li>
				{/each}
			</ul>
		{/if}

		<section class="usage-card" aria-label="Graph">
			<h2 class="usage-card-title">{report.bucket === 'hour' ? 'Hourly' : 'Daily'} {byCost ? 'cost (Estimated)' : 'processed tokens'}</h2>
			<svg class="usage-chart" data-testid="usage-chart" viewBox="0 0 {CHART_WIDTH} {CHART_HEIGHT}" role="img" aria-label="Usage by {report.bucket}">
				<line class="usage-chart-axis" x1={PLOT_LEFT} y1={PLOT_BOTTOM} x2={PLOT_RIGHT} y2={PLOT_BOTTOM} />
				<text class="usage-chart-label" x={PLOT_LEFT} y={PLOT_TOP - 8}>{valueText(maxValue)}</text>
				{#if areaPath}<path class="usage-chart-area" d={areaPath} />{/if}
				{#if points.length > 1}<path class="usage-chart-line" d={linePath} />{/if}
				{#each points as p, i (i)}
					<circle class="usage-chart-point" data-testid="usage-chart-point" data-value={p.value} cx={p.x} cy={p.y} r="3"
						><title>{pointLabel(p.point, true)}: {valueText(p.value)}</title></circle
					>
				{/each}
				{#each axisLabels as label (label.x)}
					<text class="usage-chart-label" x={label.x} y={CHART_HEIGHT - 6} text-anchor={label.anchor}>{label.text}</text>
				{/each}
			</svg>
		</section>

		<div class="usage-columns">
			<section class="usage-card" aria-label="Totals">
				<h2 class="usage-card-title">Totals</h2>
				<dl class="usage-list">
					{#each totals as item (item.id)}
						<div class="usage-list-row" data-testid="usage-totals-{item.id}">
							<dt>{item.label}</dt>
							<dd>{item.value}</dd>
						</div>
					{/each}
				</dl>
			</section>
			<section class="usage-card" aria-label="Tokens by type">
				<h2 class="usage-card-title">Tokens by type</h2>
				<dl class="usage-list">
					{#each types as item (item.id)}
						<div class="usage-list-row" data-testid="usage-type-{item.id}">
							<dt>{item.label}</dt>
							<dd>{formatTokens(item.value)} <span class="usage-muted">{shareText(item.value, typesWhole)}</span></dd>
						</div>
					{/each}
				</dl>
			</section>
		</div>

		<section class="usage-card" aria-label="Breakdown">
			<div class="usage-card-head">
				<h2 class="usage-card-title">Breakdown</h2>
				<span class="usage-segments" role="group" aria-label="Breakdown by">
					{#each BREAKDOWNS as option (option.value)}
						<button
							type="button"
							class="usage-segment"
							data-testid="usage-breakdown-{option.value}"
							aria-pressed={option.value === breakdown}
							onclick={() => (breakdown = option.value)}>{option.label}</button
						>
					{/each}
				</span>
			</div>
			<table class="usage-table">
				<thead>
					<tr>
						<th scope="col">{breakdown === 'model' ? 'Model' : 'Day'}</th>
						<th scope="col">Cost</th>
						<th scope="col">Share</th>
						<th scope="col">Tokens</th>
					</tr>
				</thead>
				<tbody>
					{#each breakdownRows as row (row.key)}
						<tr data-testid="usage-breakdown-row">
							<td data-testid="usage-breakdown-name">{row.name}</td>
							<td data-testid="usage-breakdown-cost">{formatEstimatedUsd(row.cost)}</td>
							<td data-testid="usage-breakdown-share">{share(row.tokens, row.cost)}</td>
							<td data-testid="usage-breakdown-tokens">{formatTokens(row.tokens)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</section>

		{#if report.unpriced_models}
			<p class="usage-muted usage-note" data-testid="usage-unpriced-note">{UNPRICED_NOTE}</p>
		{/if}
		<p class="usage-muted usage-note">Costs are estimated from the public API prices as of {report.prices_as_of}.</p>
	{:else}
		<p class="usage-muted usage-note">{reportLoading ? 'Reading the records…' : 'No usage to show.'}</p>
	{/if}
</div>

<style>
	.usage-window-view {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		height: 100%;
		overflow: auto;
		padding: 0 var(--space-4) var(--space-4);
		font: var(--text-sm) var(--font-ui);
		color: var(--color-text-primary);
		background: var(--color-bg-base);
		font-variant-numeric: tabular-nums;
	}

	.usage-header {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-2) 0;
		background: var(--color-bg-base);
		border-bottom: 1px solid var(--color-border);
	}

	.usage-title {
		margin: 0 auto 0 0;
		font-size: var(--text-md);
		font-weight: 600;
	}

	.usage-header-controls,
	.usage-controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}

	.usage-controls {
		justify-content: space-between;
	}

	.usage-select,
	.usage-button,
	.usage-segment {
		font: inherit;
		font-size: var(--text-xs);
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
	}

	.usage-button,
	.usage-segment {
		cursor: pointer;
	}

	.usage-button:disabled {
		cursor: default;
		opacity: 0.5;
	}

	.usage-segments {
		display: inline-flex;
	}

	.usage-segments .usage-segment {
		border-radius: 0;
		margin-left: -1px;
	}

	.usage-segments .usage-segment:first-child {
		margin-left: 0;
		border-radius: var(--radius-sm) 0 0 var(--radius-sm);
	}

	.usage-segments .usage-segment:last-child {
		border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
	}

	.usage-segment[aria-pressed='true'] {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
		border-color: var(--color-accent);
		position: relative;
	}

	.usage-select:focus-visible,
	.usage-button:focus-visible,
	.usage-segment:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	.usage-muted {
		color: var(--color-text-muted);
	}

	.usage-note {
		margin: 0;
		font-size: var(--text-xs);
	}

	.usage-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-bg-surface);
		min-width: 0;
	}

	.usage-card-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.usage-card-title {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-text-secondary);
	}

	.usage-summary {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: var(--space-3) var(--space-5);
	}

	.usage-total-block {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.usage-total {
		font-size: var(--text-xl);
		font-weight: 700;
	}

	.usage-total-sessions {
		color: var(--color-text-secondary);
	}

	.usage-providers {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
		flex: 1;
		min-width: 0;
	}

	.usage-provider-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-3);
	}

	.usage-provider-name {
		font-weight: 600;
		min-width: 6em;
	}

	.usage-share {
		margin-left: auto;
		color: var(--color-text-secondary);
	}

	.usage-remote-notes {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.usage-remote-note[data-state='failed'] {
		color: var(--color-danger);
	}

	.usage-chart {
		display: block;
		width: 100%;
		height: auto;
	}

	.usage-chart-axis {
		stroke: var(--color-border);
		stroke-width: 1;
	}

	.usage-chart-area {
		fill: var(--color-accent-soft);
		stroke: none;
	}

	.usage-chart-line {
		fill: none;
		stroke: var(--color-accent);
		stroke-width: 2;
	}

	.usage-chart-point {
		fill: var(--color-accent);
	}

	.usage-chart-label {
		fill: var(--color-text-muted);
		font-size: 11px;
	}

	.usage-columns {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
		gap: var(--space-3);
	}

	.usage-list {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 0;
	}

	.usage-list-row {
		display: flex;
		justify-content: space-between;
		gap: var(--space-2);
	}

	.usage-list-row dt {
		color: var(--color-text-secondary);
	}

	.usage-list-row dd {
		margin: 0;
		text-align: right;
	}

	.usage-table {
		width: 100%;
		border-collapse: collapse;
	}

	.usage-table th,
	.usage-table td {
		padding: 2px var(--space-2);
		text-align: right;
		border-bottom: 1px solid var(--color-border);
	}

	.usage-table th:first-child,
	.usage-table td:first-child {
		text-align: left;
		padding-left: 0;
		overflow-wrap: anywhere;
	}

	.usage-table th {
		font-weight: 600;
		color: var(--color-text-secondary);
	}

	.usage-pace {
		margin: 0;
	}

	.usage-limits-message {
		margin: 0;
		color: var(--color-text-secondary);
	}

	.usage-limits .usage-muted {
		display: flex;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-xs);
	}

	.usage-cost-text {
		margin: 0;
		padding: var(--space-2);
		max-height: 24em;
		overflow: auto;
		border-radius: var(--radius-sm);
		background: var(--color-bg-raised);
		font-family: var(--font-mono);
		font-size: var(--text-xs);
		white-space: pre-wrap;
		user-select: text;
	}
</style>
