<!--
	The bars of the plan's weekly limits (requirements.md #104, addendum a: A1), shared by the Agents window's band
	(inside its pressable button, so only phrasing elements are used) and the Usage window's Limits. Each bar: the
	name (bold), the track with the used part (its colour a token of the pace) and the now mark, the % words (never
	hidden: the track gives way first), `Now: day N of 7` under the mark, then `Resets …`. Text only. The list is one
	grid, so every track of it has the same width.
-->
<script lang="ts">
	import { BAR_COLOR_TOKEN, type UsageBar } from '$lib/agents/usage-bars';

	let { bars }: { bars: readonly UsageBar[] } = $props();
</script>

<span class="usage-bar-list">
	{#each bars as bar, i (`${i}:${bar.name}`)}
		<span class="usage-bar" data-testid="usage-bar" data-bar-name={bar.name}>
			<span class="usage-bar-name" data-testid="usage-bar-name">{bar.name}</span>
			<span class="usage-bar-line" class:with-now={bar.nowFraction !== null}>
				<span class="usage-bar-track" data-testid="usage-bar-track">
					<span
						class="usage-bar-fill"
						data-testid="usage-bar-fill"
						style:width="{bar.usedPercentage}%"
						style:background-color="var({BAR_COLOR_TOKEN[bar.color]})"
					></span>
					{#if bar.nowFraction !== null}
						<span class="usage-bar-now" data-testid="usage-bar-now" style:left="{bar.nowFraction * 100}%"></span>
						<span
							class="usage-bar-now-text"
							data-testid="usage-bar-now-text"
							style:left="{bar.nowFraction * 100}%"
							style:transform="translateX(-{bar.nowFraction * 100}%)">{bar.nowText}</span
						>
					{/if}
				</span>
				<span class="usage-bar-used" data-testid="usage-bar-used">{bar.usedText}</span>
			</span>
			{#if bar.resetsText}
				<span class="usage-bar-resets" data-testid="usage-bar-resets">{bar.resetsText}</span>
			{/if}
		</span>
	{/each}
</span>

<style>
	/*
	 * One grid for the whole list: every bar's track sits in the same column, so the tracks have one width and the
	 * now marks of the same week line up whatever the % words say. The % words' column is as wide as the widest of
	 * them; the track's column gives way first (down to 24px) so the words stay whole in a narrow window.
	 */
	.usage-bar-list {
		display: grid;
		grid-template-columns: minmax(24px, 1fr) max-content;
		column-gap: var(--space-2);
		row-gap: 2px;
		align-items: center;
		min-width: 0;
	}

	/* A bar and its second line are no boxes of their own: their parts sit on the list's columns. */
	.usage-bar {
		display: contents;
	}

	.usage-bar-line {
		display: contents;
	}

	.usage-bar-name {
		grid-column: 1 / -1;
		min-width: 0;
		font-weight: 600;
		color: var(--color-text-primary);
	}

	/* The room between two bars (the list's gap was between bars before it became one grid). */
	.usage-bar + .usage-bar > .usage-bar-name {
		margin-top: calc(var(--space-3) - 2px);
	}

	.usage-bar-track {
		position: relative;
		height: 8px;
		min-width: 0;
		border-radius: var(--radius-sm);
		background-color: var(--color-border);
	}

	/*
	 * Room under the track for `Now: day N of 7`, taken by the track's row: the same margin under the track and the
	 * % words keeps them centred on each other.
	 */
	.usage-bar-line.with-now > .usage-bar-track,
	.usage-bar-line.with-now > .usage-bar-used {
		margin-bottom: 1.4em;
	}

	.usage-bar-fill {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 0;
		border-radius: var(--radius-sm);
	}

	/* The now mark: a thin upright line centred on the week's elapsed part. */
	.usage-bar-now {
		position: absolute;
		top: -3px;
		bottom: -3px;
		width: 2px;
		margin-left: -1px;
		border-radius: 1px;
		background-color: var(--color-text-primary);
	}

	.usage-bar-used {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
		color: var(--color-text-primary);
	}

	/* Under the mark; the words slide from left- to right-aligned so they stay over the track. */
	.usage-bar-now-text {
		position: absolute;
		top: calc(100% + 4px);
		white-space: nowrap;
		font-size: var(--text-xs);
		line-height: 1.2;
		color: var(--color-text-muted);
	}

	.usage-bar-resets {
		grid-column: 1 / -1;
		min-width: 0;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
	}
</style>
