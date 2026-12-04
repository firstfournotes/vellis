<!--
	中央領域のタブのリスト(要件92 契約7 の 1〜4・契約9 の 1〜3・契約20 の 1)。

	Workspace を知らない: 見出しの材料(`$lib/layout/tab-label` の tabLabels の結果と未保存の印)を受け取って描き、
	操作(表にする・閉じる・右クリック)を返すだけ(Sidebar と同じ分担。形を変える規則は純関数と store)。
	- タブが 1 つでも描く(契約7 の 2=(h) 確定)。入りきらなければ横にスクロールし、表のタブを見える位置へ運ぶ(契約7 の 3)
	- 見出し=ファイル名・区別の親フォルダ(薄い字)・未保存の印 ●・閉じるボタン ×(表のタブとポインタを載せたタブに出す。
	  印と同じ位置)。ポインタを載せるとフルパス(契約9)
	- ターミナルのベルの印(要件76 契約10): 表でないターミナルのタブが BEL を受けたら、見出しの前に小さな点を出す
	- 右クリックのメニューの中身は外(MainArea)が描く。ここは位置と id を返すだけ
	- 要件92 第3段a: フォーカス中のグループのリストは下線(アクセント色)で示す(`focused`。グループが 1 つのときは外が渡さない
	  =契約15 の 2)。タブはドラッグで同じリストの中を並べ替えられる(契約7 の 5。HTML5 のドラッグ・掴んだ id は自分で控える)
	- 印刷では描かない(<style> の印刷用の規則で隠す。print.css は触らない)
-->
<script lang="ts" module>
	import type { TabId } from '$lib/layout/tabs';

	/** タブ 1 つの描く材料(title / hint / tooltip は tabLabels の TabLabel と同じ欄)。 */
	export interface TabStripTab {
		id: TabId;
		title: string;
		hint: string | null;
		tooltip: string | null;
		dirty: boolean;
		/** 要件76 契約10: 表でないターミナルのタブが BEL を受けた(表になったら外が消す)。 */
		bell?: boolean;
	}
</script>

<script lang="ts">
	import Icon from '../Icon.svelte';

	let {
		tabs,
		activeId,
		onActivate,
		onClose,
		onContextMenu,
		onReorder,
		focused = false
	}: {
		/** 並びの順。 */
		tabs: TabStripTab[];
		/** 表のタブ。 */
		activeId: TabId;
		onActivate: (id: TabId) => void;
		onClose: (id: TabId) => void;
		onContextMenu?: (id: TabId, event: MouseEvent) => void;
		/** 契約7 の 5: タブのドラッグで並べ替えた(掴んだタブ・落とした先のタブの並びの番号)。 */
		onReorder?: (id: TabId, toIndex: number) => void;
		/** 契約15 の 2: フォーカス中のグループのリスト(下線)。 */
		focused?: boolean;
	} = $props();

	/** 掴んでいるタブ(dataTransfer は Web ビューの外へ出さないので自分で控える)。 */
	let draggingId: TabId | null = null;

	function handleDragStart(event: DragEvent, id: TabId) {
		draggingId = id;
		if (event.dataTransfer) {
			event.dataTransfer.effectAllowed = 'move';
			try {
				event.dataTransfer.setData('text/plain', id);
			} catch {
				// 控えた id で足りる。
			}
		}
	}

	function handleDragOver(event: DragEvent) {
		if (draggingId === null) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
	}

	function handleDrop(event: DragEvent, id: TabId) {
		const from = draggingId;
		draggingId = null;
		if (from === null) return;
		event.preventDefault();
		const toIndex = tabs.findIndex((tab) => tab.id === id);
		const fromIndex = tabs.findIndex((tab) => tab.id === from);
		if (toIndex < 0 || fromIndex < 0 || toIndex === fromIndex) return;
		onReorder?.(from, toIndex);
	}

	let stripEl = $state<HTMLDivElement | undefined>(undefined);

	// 表のタブが変わったら見える位置へ(契約7 の 3)。scrollIntoView の無い環境(JSDOM)では何もしない。
	$effect(() => {
		const id = activeId;
		const el = [...(stripEl?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])].find((tab) => tab.dataset.tabId === id);
		if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	});

	function handleKeyDown(event: KeyboardEvent, id: TabId) {
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		onActivate(id);
	}

	function handleClose(event: MouseEvent, id: TabId) {
		// クリックがタブ(表にする)へ伝わらないように。
		event.stopPropagation();
		onClose(id);
	}

	function handleContextMenu(event: MouseEvent, id: TabId) {
		event.preventDefault();
		onContextMenu?.(id, event);
	}

	/** 縦のホイール(Shift なし)も横のスクロールに回す(トラックパッドの横スワイプはそのまま効く)。 */
	function handleWheel(event: WheelEvent) {
		if (!stripEl || event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
		stripEl.scrollLeft += event.deltaY;
	}
</script>

<div
	class="tab-strip"
	class:focused
	role="tablist"
	aria-label="Tabs"
	data-testid="tab-strip"
	bind:this={stripEl}
	onwheel={handleWheel}
>
	{#each tabs as tab (tab.id)}
		<div
			class="tab"
			class:active={tab.id === activeId}
			class:dirty={tab.dirty}
			role="tab"
			data-testid="tab-{tab.id}"
			data-tab-id={tab.id}
			aria-selected={tab.id === activeId ? 'true' : 'false'}
			tabindex={tab.id === activeId ? 0 : -1}
			title={tab.tooltip ?? undefined}
			draggable="true"
			ondragstart={(event) => handleDragStart(event, tab.id)}
			ondragover={handleDragOver}
			ondrop={(event) => handleDrop(event, tab.id)}
			ondragend={() => (draggingId = null)}
			onclick={() => onActivate(tab.id)}
			onkeydown={(event) => handleKeyDown(event, tab.id)}
			oncontextmenu={(event) => handleContextMenu(event, tab.id)}
		>
			<span class="tab-label">
				{#if tab.bell}
					<span class="tab-bell" data-testid="tab-bell-{tab.id}" aria-label="Terminal bell"></span>
				{/if}
				<span class="tab-title">{tab.title}</span>
				{#if tab.hint !== null}
					<span class="tab-hint">{tab.hint}</span>
				{/if}
			</span>
			<span class="tab-end">
				{#if tab.dirty}
					<span class="tab-dirty" aria-label="Unsaved changes">●</span>
				{/if}
				<button
					type="button"
					class="tab-close"
					aria-label="Close {tab.title}"
					data-testid="tab-close-{tab.id}"
					tabindex="-1"
					onclick={(event) => handleClose(event, tab.id)}
				>
					<Icon name="x" size={12} />
				</button>
			</span>
		</div>
	{/each}
</div>

<style>
	.tab-strip {
		display: flex;
		flex: none;
		align-items: stretch;
		height: 32px;
		overflow-x: auto;
		overflow-y: hidden;
		scrollbar-width: none;
		background-color: var(--color-bg-surface);
		border-bottom: 1px solid var(--color-border);
	}

	/* 契約15 の 2: フォーカス中のグループ(グループが 2 つ以上のときだけ)。下端の線をアクセント色に。 */
	.tab-strip.focused {
		box-shadow: inset 0 -2px 0 var(--color-accent);
	}

	.tab-strip::-webkit-scrollbar {
		display: none;
	}

	.tab {
		display: flex;
		flex: none;
		align-items: center;
		gap: var(--space-2);
		max-width: 240px;
		padding: 0 var(--space-2) 0 var(--space-3);
		border-right: 1px solid var(--color-border);
		color: var(--color-text-secondary);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		cursor: default;
		user-select: none;
	}

	.tab:hover {
		background-color: var(--color-bg-hover);
	}

	.tab.active {
		background-color: var(--color-bg-base);
		color: var(--color-text-primary);
	}

	.tab:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.tab-label {
		display: flex;
		align-items: baseline;
		gap: var(--space-1);
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
	}

	/* ベルの印(要件76 契約10)。見出しの前の小さな点。 */
	.tab-bell {
		flex: none;
		align-self: center;
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background-color: var(--color-accent);
	}

	.tab-title {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* 区別の親フォルダは薄い字(契約9 の 2)。 */
	.tab-hint {
		color: var(--color-text-muted);
		font-size: var(--text-xs);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* 未保存の印と閉じるボタンは同じ置き場(契約9 の 1)。 */
	.tab-end {
		position: relative;
		display: grid;
		place-items: center;
		flex: none;
		width: 18px;
		height: 18px;
	}

	.tab-end > * {
		grid-area: 1 / 1;
	}

	.tab-dirty {
		font-size: var(--text-xs);
		line-height: 1;
		color: var(--color-text-secondary);
	}

	.tab-close {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-secondary);
		visibility: hidden;
		cursor: pointer;
	}

	.tab-close:hover {
		background-color: var(--color-bg-active);
		color: var(--color-text-primary);
	}

	/* × は表のタブとポインタを載せたタブに出す。未保存の印はその間だけ隠れる。 */
	.tab:hover .tab-close,
	.tab.active .tab-close {
		visibility: visible;
	}

	.tab.dirty:hover .tab-dirty,
	.tab.dirty.active .tab-dirty {
		visibility: hidden;
	}

	@media print {
		.tab-strip {
			display: none;
		}
	}
</style>
