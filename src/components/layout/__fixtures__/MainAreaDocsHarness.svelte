<!--
	#914 原因 B のテストの土台(MainArea.regroup-dirty.wiring.test.ts): 本物の MainArea に、ページと同じく TabContent を content の snippet で
	渡す。`ws` は store(`workspace.state`)をそのまま読むので、`workspace.close` / `workspace.splitGroup` でグループの木の形が変わると、
	MainArea の再帰(`{#if tree.type === 'group'}`)がそのまま走り、残るグループの面の作り直しも製品と同じ順で起きる。
-->
<script lang="ts">
	import MainArea from '../MainArea.svelte';
	import TabContent from '../TabContent.svelte';
	import { workspace } from '../../../stores/workspace.svelte';
	import { windowState } from '../../../stores/window-state.svelte';
</script>

<MainArea
	ws={workspace.state}
	isDirty={(uri) => windowState.isDirty(uri)}
	onActivate={(id) => void workspace.activate(id)}
	onClose={(id) => void workspace.close([id])}
	onMenu={() => {}}
	onFocusGroup={(groupId) => void workspace.focusGroup(groupId)}
>
	{#snippet content(tab, focused, shown)}
		<TabContent {tab} {focused} {shown} />
	{/snippet}
</MainArea>
