<!--
	Background のセッションの印=重なった層(要件134 契約2・6)。タブ・Sessions のパネル・Agents の窓が使う。
	Agents の窓には `+page.svelte` の sprite が無いので、字形はここに持つ(Icon は使えない)。
-->
<script lang="ts" module>
	import { BACKGROUND_TITLE, aroundBackgroundWord, type Origin } from '$lib/agents/snapshot';
	import { BACKGROUND_SESSION_LABEL } from '$lib/layout/background-tabs';
	import BackgroundMark from './BackgroundMark.svelte';

	export { placeText };
</script>

<script lang="ts">
	let {
		size,
		testid,
		inline = false
	}: {
		size: number;
		testid?: string;
		/** 文の中の語のすぐ前に置く(語との間をあけ、高さを文字に合わせる)。 */
		inline?: boolean;
	} = $props();
</script>

<!-- 契約6: 行の場所の文字。語 `Background` の前に印を置き、どちらも紫にする(Sessions のパネルと Agents の窓)。 -->
{#snippet placeText(key: string, text: string, origin: Origin)}
	{@const around = aroundBackgroundWord(text, origin)}
	{#if around}{around.before}<span data-testid="background-word-{key}" style:color="var(--color-background-session)"
			><BackgroundMark size={12} testid="background-mark-{key}" inline />{BACKGROUND_TITLE}</span
		>{around.after}{:else}{text}{/if}
{/snippet}

<span
	class="background-mark"
	class:inline
	role="img"
	aria-label={BACKGROUND_SESSION_LABEL}
	title={BACKGROUND_SESSION_LABEL}
	data-testid={testid}
	style:color="var(--color-background-session)"
	><svg
		viewBox="0 0 24 24"
		width={size}
		height={size}
		aria-hidden="true"
		fill="none"
		stroke="currentColor"
		stroke-width="1.9"
		stroke-linecap="round"
		stroke-linejoin="round"><path d="M12 4 3 9l9 5 9-5z" /><path d="m3 14.5 9 5 9-5" /></svg
	></span
>

<style>
	.background-mark {
		display: inline-flex;
		flex: none;
		align-self: center;
	}

	.background-mark.inline {
		margin-right: 3px;
		vertical-align: -2px;
	}
</style>
