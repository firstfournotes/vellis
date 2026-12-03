<!--
	中央領域(要件92 契約7・9・10・14 の 3・設計記録 §2)。第2段はグループ 1 つ: 上端にタブのリスト(TabStrip)、その下に
	タブごとの中身の枠。

	- 枠はタブごとに `{#each}` で置き、表でないものは `hidden` で隠す(DOM から外さない)。中身の種類が表でないあいだも部品を
	  持ち続ける(`keepsMounted`=契約16。要件76 のターミナル)なら、表でない枠にも中身(`kept` の snippet)を描いたまま隠す。
	  第2段の文書と空のタブは持ち続けない(由谷の決定 2026-12-01)ので、ページの中身(`children`)は表のタブの枠にだけ描き、
	  表でないタブの状態(スクロール・検索・Raw Source・画像・3D のカメラ・再生位置・倍率・未保存の編集)は store とページが
	  控えて戻す(契約14 の 1・2)
	- タブの右クリック(契約10 の 3・契約7 の 5・契約17 の 3)のメニューの中身は `$lib/layout/tab-menu` の `buildTabMenu`。
	  押された項目はページへ返す(閉じる・移す・新しい窓・パスの写し・Finder はページの持ち場)
	- 見出しの区別(契約9 の 2)は `$lib/layout/tab-label` の `tabLabels`
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import TabStrip from './TabStrip.svelte';
	import type { TabStripTab } from './TabStrip.svelte';
	import { activeTab, tabsOf, type Tab, type TabId, type Workspace } from '$lib/layout/tabs';
	import { keepsMounted } from '$lib/layout/tab-content';
	import { tabLabels } from '$lib/layout/tab-label';
	import { buildTabMenu, type TabMenuEntry, type TabMenuItem, type TabMenuItemId } from '$lib/layout/tab-menu';

	let {
		ws,
		isDirty,
		onActivate,
		onClose,
		onMenu,
		children,
		kept,
		bells
	}: {
		/** 窓の Workspace(store の state)。 */
		ws: Workspace;
		/** 文書に未保存の編集があるか(見出しの ●=契約9 の 1・契約20 の 1)。 */
		isDirty: (uri: string) => boolean;
		onActivate: (id: TabId) => void;
		onClose: (id: TabId) => void;
		/** タブの右クリックのメニューの項目が押された。 */
		onMenu: (item: TabMenuItemId, tabId: TabId) => void;
		/** 表のタブの中身(ページが今の文書のビューアを描く)。持ち続けない種類のタブだけに使う。 */
		children?: Snippet;
		/** 持ち続ける種類(keepsMounted)のタブの中身。表でなくても描く(引数=タブ・表か)。要件76 が渡す。 */
		kept?: Snippet<[Tab, boolean]>;
		/** 要件76 契約10: ベルの印のあるタブ(表でないターミナルが BEL を受けた)。 */
		bells?: ReadonlySet<TabId>;
	} = $props();

	const tabs = $derived(tabsOf(ws));
	const activeId = $derived(activeTab(ws).id);

	const stripTabs = $derived.by((): TabStripTab[] => {
		const labels = tabLabels(Object.values(ws.tabs));
		return tabs.map((tab) => ({
			id: tab.id,
			title: labels[tab.id].title,
			hint: labels[tab.id].hint,
			tooltip: labels[tab.id].tooltip,
			dirty: tab.content.kind === 'document' && isDirty(tab.content.uri),
			bell: bells?.has(tab.id) ?? false
		}));
	});

	// --- タブの右クリック ------------------------------------------------------------

	let menu = $state<{ tabId: TabId; x: number; y: number } | null>(null);
	let menuEl = $state<HTMLDivElement | undefined>(undefined);
	const menuEntries = $derived<TabMenuEntry[]>(menu ? buildTabMenu(ws, menu.tabId) : []);

	const isItem = (entry: TabMenuEntry): entry is TabMenuItem => 'id' in entry;

	function openMenu(tabId: TabId, event: MouseEvent) {
		menu = { tabId, x: event.clientX, y: event.clientY };
	}

	function closeMenu() {
		menu = null;
	}

	function runItem(item: TabMenuItem) {
		if (!menu || !item.enabled) return;
		const tabId = menu.tabId;
		closeMenu();
		onMenu(item.id, tabId);
	}

	// メニューが開いている間だけ、Escape と外側の押しで閉じる。タブが閉じられたら閉じる。
	$effect(() => {
		if (!menu) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') closeMenu();
		};
		const onPointerDown = (event: PointerEvent) => {
			if (menuEl && event.target instanceof Node && menuEl.contains(event.target)) return;
			closeMenu();
		};
		document.addEventListener('keydown', onKeyDown);
		document.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			document.removeEventListener('keydown', onKeyDown);
			document.removeEventListener('pointerdown', onPointerDown, true);
		};
	});

	$effect(() => {
		if (menu && !ws.tabs[menu.tabId]) closeMenu();
	});
</script>

<div class="main-area" data-testid="main-area">
	<TabStrip tabs={stripTabs} {activeId} {onActivate} {onClose} onContextMenu={openMenu} />
	{#each tabs as tab (tab.id)}
		<div
			class="tab-panel"
			role="tabpanel"
			data-testid="tab-panel-{tab.id}"
			data-tab-id={tab.id}
			hidden={tab.id !== activeId}
		>
			{#if keepsMounted(tab.content)}
				{@render kept?.(tab, tab.id === activeId)}
			{:else if tab.id === activeId}
				{@render children?.()}
			{/if}
		</div>
	{/each}
	{#if menu}
		<div
			class="tab-menu"
			role="menu"
			data-testid="tab-menu"
			tabindex="-1"
			style="left: {menu.x}px; top: {menu.y}px"
			bind:this={menuEl}
		>
			{#each menuEntries as entry, i (isItem(entry) ? entry.id : `sep-${i}`)}
				{#if isItem(entry)}
					<button
						type="button"
						class="tab-menu-item"
						role="menuitem"
						data-testid="tab-menu-{entry.id}"
						disabled={!entry.enabled}
						onclick={() => runItem(entry)}>{entry.label}</button
					>
				{:else}
					<div class="tab-menu-separator" role="separator"></div>
				{/if}
			{/each}
		</div>
	{/if}
</div>

<style>
	.main-area {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	/* 表のタブの中身の枠。行の中では今までのビューアと同じ場所を占める。 */
	.tab-panel {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.tab-panel[hidden] {
		display: none;
	}

	/* タブの右クリックのメニュー(Sidebar の見出しのメニューと同じ 1 段のオーバーレイ)。 */
	.tab-menu {
		position: fixed;
		z-index: 1000;
		min-width: 200px;
		padding: var(--space-1);
		display: flex;
		flex-direction: column;
		background-color: var(--color-bg-raised);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-2);
	}

	.tab-menu-item {
		box-sizing: border-box;
		width: 100%;
		padding: 4px 10px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-primary);
		font: inherit;
		font-size: var(--text-md);
		text-align: left;
		cursor: pointer;
	}

	.tab-menu-item:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
	}

	.tab-menu-item:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.tab-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.tab-menu-separator {
		height: 1px;
		margin: var(--space-1) 0;
		background-color: var(--color-border);
	}

	@media print {
		.tab-menu {
			display: none;
		}
	}
</style>
