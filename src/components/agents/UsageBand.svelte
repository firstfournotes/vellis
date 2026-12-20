<!--
	The Agents window's usage band (req 117, replacing req 104's A1, A2 and contract 1.2/1.5 for this band): one line.
	From the left, one pair per weekly limit in `/cost`'s order (the short name, a 6px bar with the used part and the
	now mark, the % only), then the short age of `/cost` (`now`, `3m`, `2h`, `1d`) and ↻. The full name, `Resets …`
	and `Now: day N of 7` are the pair's title; the pace sentence is the title of a ⚠ beside the all-models %. Pairs share
	a line equally, with the same name, % and ⚠ columns so every bar is as wide (contract 1), and wrap pair by pair when
	a bar would get narrower than 88px (Issue #1090). Everything but ↻ is one button that
	opens the Usage window (req 104 A3), so only phrasing elements are used inside it. The bars come from `limitsView`
	(the computation is req 104's); the Usage window keeps UsageBarList. Colours are tokens only (AC-56-3).
-->
<script lang="ts">
	import { BAR_COLOR_TOKEN, type UsageBar } from '$lib/agents/usage-bars';

	let {
		bars,
		pace,
		message,
		updated,
		fetchedAtMs,
		failed,
		nowMs,
		busy,
		onOpenUsage,
		onRefresh
	}: {
		bars: readonly UsageBar[];
		/** The pace sentence (req 104 A2); a ⚠ on the all-models pair when there is one. */
		pace: string | null;
		/** The one line instead of the bars (contract 10). */
		message: string | null;
		/** `Updated 3 min ago` (`· failed`): the title of the short age. */
		updated: string | null;
		/** When `/cost` was last read; null before the first good run (then no age, ↻ alone). */
		fetchedAtMs: number | null;
		/** The last run failed: the age is red. */
		failed: boolean;
		nowMs: number;
		busy: boolean;
		onOpenUsage?: () => void;
		onRefresh?: () => void;
	} = $props();

	/** `All`; the bracket of a model limit (`Current week (Fable)` → `Fable`); a name without brackets as it is. */
	function shortName(bar: UsageBar): string {
		if (bar.allModels) return 'All';
		const inside = /\(([^)]+)\)/.exec(bar.name);
		return inside ? inside[1]!.trim() : bar.name;
	}

	function pairTitle(bar: UsageBar): string {
		return [bar.name, bar.resetsText, bar.nowText].filter((part) => !!part).join(' · ');
	}

	/** `now` under a minute, then `Nm`, `Nh`, `Nd` (rounded down, as formatAge). */
	function shortAge(sinceMs: number, now: number): string {
		const elapsed = Math.max(0, now - sinceMs);
		if (elapsed < 60_000) return 'now';
		if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m`;
		if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h`;
		return `${Math.floor(elapsed / 86_400_000)}d`;
	}

	const age = $derived(fetchedAtMs === null || updated === null ? null : shortAge(fetchedAtMs, nowMs));

	/*
	 * Contract 1 (every bar as wide, the now marks lined up): every pair is given the same name column and the same %
	 * column, so the bar, which takes what is left of an equal share, is as wide in every pair. The columns are kept
	 * tight so two pairs, the age and ↻ fit one line in a 480px window, also when the session list's 8px scrollbar
	 * leaves the band 472px (in the default 440px and at 400px the pairs wrap pair by pair, Issue #1090): the name
	 * column fits the longest short name (0.6ch more for bold and wide letters — bold `Opus` is about 4.1ch; a longer
	 * one is cut with …); the % column fits `100%` (4.5ch, about 34px at 12px); the ⚠ column (1.1em, the glyph is about
	 * 0.96em) follows the % column with no gap and is 0px when no pair shows the ⚠. Given inline, the same values on
	 * every pair.
	 */
	const nameColumn = $derived(`${(Math.max(1, ...bars.map((bar) => [...shortName(bar)].length)) + 0.6).toFixed(1)}ch`);
	const showsWarn = $derived(!!pace && bars.some((bar) => bar.allModels));
	const warnColumn = $derived(showsWarn ? '1.1em' : '0px');
</script>

<section class="usage-band" data-testid="usage-band" aria-label="Usage">
	{#if bars.length > 0 || message || age}
		<button type="button" class="usage-bars" data-testid="usage-bars" title="Open Usage" onclick={() => onOpenUsage?.()}>
			<span class="usage-pairs">
				{#if message}
					<span class="usage-limits-message" data-testid="usage-limits-message">{message}</span>
				{/if}
				{#each bars as bar, i (`${i}:${bar.name}`)}
					<span class="usage-pair" data-testid="usage-pair" data-bar-name={bar.name} title={pairTitle(bar)}
						style:--usage-name-col={nameColumn}
						style:--usage-percent-col="4.5ch"
						style:--usage-warn-col={warnColumn}
					>
						<span class="usage-pair-name" data-testid="usage-pair-name">{shortName(bar)}</span>
						<span class="usage-pair-track" data-testid="usage-pair-track">
							<span
								class="usage-pair-fill"
								data-testid="usage-pair-fill"
								style:width="{bar.usedPercentage}%"
								style:background-color="var({BAR_COLOR_TOKEN[bar.color]})"
							></span>
							{#if bar.nowFraction !== null}
								<span class="usage-pair-now" data-testid="usage-pair-now" style:left="{bar.nowFraction * 100}%"></span>
							{/if}
						</span>
						<span class="usage-pair-percent" data-testid="usage-pair-percent">{Math.round(bar.usedPercentage)}%</span>
						{#if pace && bar.allModels}
							<span class="usage-pair-warn" data-testid="usage-pair-warn" title={pace} style:color="var(--color-warning)">⚠</span>
						{/if}
					</span>
				{/each}
			</span>
			{#if age}
				<span
					class="usage-limits-updated"
					data-testid="usage-limits-updated"
					title={updated}
					style:color={failed ? 'var(--color-danger)' : null}>{age}</span
				>
			{/if}
		</button>
	{/if}
	<button
		type="button"
		class="usage-refresh"
		data-testid="usage-refresh"
		aria-label="Refresh"
		title="Refresh"
		disabled={busy}
		onclick={() => {
			if (!busy) onRefresh?.();
		}}>↻</button
	>
</section>

<style>
	.usage-band {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2) var(--space-1) var(--space-3);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
	}

	/* Everything but ↻ is one button: a press opens the Usage window. */
	.usage-bars {
		display: flex;
		flex: 1 1 auto;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		padding: 2px var(--space-1);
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

	.usage-bars:focus-visible,
	.usage-refresh:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: 1px;
	}

	/*
	 * The pairs share a line equally (basis 0, the same grow). A pair's least width is its name column, an 88px bar
	 * and its % and ⚠ columns (the pair's grid), so a pair that would leave its bar narrower than 88px goes to the next
	 * line, whole.
	 */
	.usage-pairs {
		display: flex;
		flex: 1 1 auto;
		flex-wrap: wrap;
		align-items: center;
		column-gap: var(--space-3);
		row-gap: var(--space-1);
		min-width: 0;
	}

	.usage-limits-message {
		min-width: 0;
		color: var(--color-text-secondary);
	}

	/*
	 * A pair is a grid: the name column, a gap, the bar (what is left, never under 88px), a gap, the % column and the ⚠
	 * column. The name, % and ⚠ columns are the same in every pair (the inline variables), so every bar is as wide. The
	 * gaps are columns of their own so the ⚠ column takes no gap: it sits in the % column's room to spare (`100%` is
	 * narrower than 4.5ch), and a 0px ⚠ column (no ⚠ in the band) takes no room at all (one line at 480px even with the
	 * list's scrollbar).
	 */
	.usage-pair {
		display: grid;
		flex: 1 1 0;
		grid-template-columns:
			var(--usage-name-col) var(--space-1) minmax(88px, 1fr) var(--space-1) var(--usage-percent-col)
			var(--usage-warn-col);
		align-items: center;
		white-space: nowrap;
	}

	.usage-pair-name {
		grid-column: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		font-weight: 600;
		color: var(--color-text-primary);
	}

	.usage-pair-track {
		grid-column: 3;
		position: relative;
		min-width: 88px;
		height: 6px;
		border-radius: var(--radius-sm);
		background-color: var(--color-border);
	}

	.usage-pair-fill {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		border-radius: var(--radius-sm);
	}

	/* The now mark: a thin upright line centred on the week's elapsed part. */
	.usage-pair-now {
		position: absolute;
		top: -2px;
		bottom: -2px;
		width: 2px;
		margin-left: -1px;
		border-radius: 1px;
		background-color: var(--color-text-primary);
	}

	.usage-pair-percent {
		grid-column: 5;
		color: var(--color-text-primary);
	}

	.usage-pair-warn {
		grid-column: 6;
		font-weight: 700;
	}

	.usage-limits-updated {
		flex: none;
		white-space: nowrap;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}

	.usage-refresh {
		flex: none;
		margin-left: auto;
		padding: 0 var(--space-1);
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-muted);
		font: inherit;
		line-height: 1.4;
		cursor: pointer;
	}

	.usage-refresh:hover:not(:disabled) {
		background: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.usage-refresh:disabled {
		cursor: default;
		opacity: 0.5;
	}
</style>
