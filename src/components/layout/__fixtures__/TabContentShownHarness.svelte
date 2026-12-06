<!--
	要件92 第3段b・reviewer P2-1 のテストの土台: TabContent を `shown` だけ替えられる形で載せる。
	@testing-library/svelte の rerender は props 全体を 1 つの $state.raw で持ち替えるので、`shown` だけを替えても `tab`・`focused` の
	読みが一緒に無効になり、effect が `shown` を読まなくても再実行されてしまう(偽の緑)。ここでは `shown` を自前の $state にして、
	`tab`・`focused` は動かさない。
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import TabContent from '../TabContent.svelte';
	import type { Tab } from '$lib/layout/tabs';

	let {
		tab,
		focused = false,
		initialShown = false,
		register
	}: {
		tab: Tab;
		focused?: boolean;
		initialShown?: boolean;
		/** テストが `shown` を替えるための口。 */
		register: (setShown: (value: boolean) => void) => void;
	} = $props();

	// 初期値と口は最初の 1 回だけ読む(あとから変えない)
	let shown = $state(untrack(() => initialShown));
	untrack(() => register)((value: boolean) => {
		shown = value;
	});
</script>

<TabContent {tab} {focused} {shown} />
