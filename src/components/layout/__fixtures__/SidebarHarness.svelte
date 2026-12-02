<!--
	要件92 第1段(AC-92-2・5、契約4・5)のテスト用ホスト。

	`src/routes/+page.svelte` が `Sidebar` を置く形を最小で写す:
	- `panel`   snippet = パネルの中身(ページでは Explorer / RecentFiles / FindInFolder / MarkList)。ここでは
	            `data-testid="stub-<id>"` の札だけを描く(部品の中身はそれぞれの wiring テストの持ち場)
	- `actions` snippet = 見出し行の右端の操作(ページでは Recent Files の Clear)。ここでは recent-files にだけ
	            ボタンを 1 つ描き、「操作のクリックは畳む / 開くに使わない」を判定する材料にする
	- 配置は親(ページ)が持つ。`Sidebar` は `onLayoutChange` で次の配置を返すだけで、ここがそれを `current` に
	  入れて描き直す(ページが `layout` を差し替えるのと同じ)。テストは `onLayoutChange` の記録と描き直しの両方を見る

	テスト専用。アプリのコードからは参照しない。
-->
<script lang="ts">
	import Sidebar from '../Sidebar.svelte';
	import type { PanelDefinition, Side } from '$lib/layout/panel-registry';
	import type { SideLayout } from '$lib/layout/side-layout';

	let {
		side,
		layout,
		panels,
		width = 250,
		onLayoutChange,
		onDragChange
	}: {
		side: Side;
		layout: SideLayout;
		panels: PanelDefinition[];
		width?: number;
		onLayoutChange?: (next: SideLayout) => void;
		onDragChange?: (dragging: boolean) => void;
	} = $props();

	/** ページの配置に当たる。初期値だけを prop から取る(以後は onLayoutChange と setLayout で差し替える)。 */
	// svelte-ignore state_referenced_locally
	let current = $state<SideLayout>(layout);

	function handleChange(next: SideLayout) {
		current = next;
		onLayoutChange?.(next);
	}

	/** 他の窓の変更(storage イベント)に当たる差し替え。 */
	export function setLayout(next: SideLayout): void {
		current = next;
	}

	export function getLayout(): SideLayout {
		return current;
	}
</script>

<Sidebar {side} layout={current} {panels} {width} onLayoutChange={handleChange} {onDragChange}>
	{#snippet panel(id)}
		<div class="stub-body" data-testid="stub-{id}">{id} body</div>
	{/snippet}
	{#snippet actions(id)}
		{#if id === 'recent-files'}
			<button type="button" data-testid="stub-action-{id}">Act</button>
		{/if}
	{/snippet}
</Sidebar>
