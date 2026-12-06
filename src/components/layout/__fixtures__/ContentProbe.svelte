<!--
	MainArea.keep-mounted.wiring.test.ts のフィクスチャ: MainArea の `content` / `kept` の snippet の中に置く印。
	受けた引数(tab・focused・shown)を DOM の data 属性に写し、置かれた・外されたを呼び手に知らせる
	(createRawSnippet では引数の変化を追えない=.test.ts に $effect は無いので、部品にする)。
-->
<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { Tab } from '$lib/layout/tabs';

	let {
		tab,
		focused,
		shown,
		prefix = 'content',
		onMounted,
		onUnmounted
	}: {
		tab: Tab;
		focused?: boolean;
		shown?: boolean;
		prefix?: string;
		onMounted?: (id: string) => void;
		onUnmounted?: (id: string) => void;
	} = $props();

	onMount(() => onMounted?.(tab.id));
	onDestroy(() => onUnmounted?.(tab.id));
</script>

<div class="{prefix}-marker" data-testid="{prefix}-{tab.id}" data-focused={String(focused)} data-shown={String(shown)}></div>
