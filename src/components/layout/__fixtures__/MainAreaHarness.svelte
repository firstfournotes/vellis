<!--
	MainArea.keep-mounted.wiring.test.ts のフィクスチャ: MainArea に `content(tab, focused, shown)` と `kept(tab, active)` の snippet を
	渡す土台。snippet の中は ContentProbe(引数を DOM に写す印)。`ws` を差し替えて切り替えを再現する。
-->
<script lang="ts">
	import MainArea from '../MainArea.svelte';
	import ContentProbe from './ContentProbe.svelte';
	import type { Workspace } from '$lib/layout/tabs';

	let {
		ws,
		onMounted,
		onUnmounted,
		onKeptMounted
	}: {
		ws: Workspace;
		onMounted?: (id: string) => void;
		onUnmounted?: (id: string) => void;
		onKeptMounted?: (id: string) => void;
	} = $props();
</script>

<MainArea {ws} isDirty={() => false} onActivate={() => {}} onClose={() => {}} onMenu={() => {}}>
	{#snippet content(tab, focused, shown)}
		<ContentProbe {tab} {focused} {shown} {onMounted} {onUnmounted} />
	{/snippet}
	{#snippet kept(tab, active)}
		<ContentProbe {tab} shown={active} prefix="kept" onMounted={onKeptMounted} />
	{/snippet}
</MainArea>
