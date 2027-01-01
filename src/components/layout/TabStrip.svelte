<!--
	中央領域のタブのリスト(要件92 契約7 の 1〜4・契約9 の 1〜3・契約20 の 1)。

	Workspace を知らない: 見出しの材料(`$lib/layout/tab-label` の tabLabels の結果と未保存の印)を受け取って描き、
	操作(表にする・閉じる・右クリック)を返すだけ(Sidebar と同じ分担。形を変える規則は純関数と store)。
	- タブが 1 つでも描く(契約7 の 2=(h) 確定)。入りきらなければ横にスクロールし、表のタブを見える位置へ運ぶ(契約7 の 3)
	- 見出し=ファイル名・区別の親フォルダ(薄い字)・未保存の印 ●・閉じるボタン ×(表のタブとポインタを載せたタブに出す。
	  印と同じ位置)。ポインタを載せるとフルパス(契約9)
	- ターミナルのベルの印(要件76 契約10): 表でないターミナルのタブが BEL を受けたら、見出しの前に小さな点を出す
	- 右クリックのメニューの中身は外(MainArea)が描く。ここは位置と id を返すだけ
	- フォーカスの印(要件119 契約4。要件92 第3段a の帯の下線を置き換えた。Issue #1091 で改めた): グループが 2 つ以上のとき、表のタブの
	  上端に線(フォーカス中=`focused`=3px のアクセント色・ほか=`dimmed`=2px の薄い字の色)。`focused` の帯は地に青み
	  (--color-tab-strip-focus)を重ねる。`dimmed` のリストは表のタブの文字も --color-text-secondary(契約5)。
	  グループが 1 つのときは外がどちらも渡さない(契約15 の 2)
	- 上に別のグループがある帯は上端に 1px の線(`groupAbove`。要件119 契約2。外が木の形で決める)
	- 要件92 第4段: タブのドラッグはアプリの中のポインタ追跡((p) 確定。HTML5 の DnD は使わない)。ここは押し始め(`onTabPointerDown`)を
	  外(MainArea)へ渡すだけで、3 px の見分け・落とす先・印は MainArea と `stores/drag.svelte`。リストの空いたところのダブルクリックは
	  `onEmptyDoubleClick`(グループの最大化=(ag))
	- 色(Issue #969・要件119 契約1・2): 選んでいるタブ=本文の地の色(--color-bg-surface)・選んでいないタブ=リストの地の一段濃い色
	  (--color-tab-strip)。帯の下端とタブの右の線は --color-pane-border(Issue #1091)。ライト・ダーク・左右に分けたグループのリストとも同じ
	- Background のセッションのタブ(要件134): 名前の前に印(BackgroundMark。ベルの点の後)、地に紫を重ねる(選んだタブは薄く)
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
		/** 要件134 契約1: Background のセッションのタブ。 */
		background?: boolean;
	}
</script>

<script lang="ts">
	import BackgroundMark from '../BackgroundMark.svelte';
	import Icon from '../Icon.svelte';

	let {
		tabs,
		activeId,
		onActivate,
		onClose,
		onContextMenu,
		onTabPointerDown,
		onEmptyDoubleClick,
		focused = false,
		dimmed = false,
		groupAbove = false
	}: {
		/** 並びの順。 */
		tabs: TabStripTab[];
		/** 表のタブ。 */
		activeId: TabId;
		onActivate: (id: TabId) => void;
		onClose: (id: TabId) => void;
		onContextMenu?: (id: TabId, event: MouseEvent) => void;
		/** 要件92 第4段: タブの押し始め(ドラッグの見分けは外)。閉じるボタンの上の押しは渡さない。 */
		onTabPointerDown?: (id: TabId, event: PointerEvent) => void;
		/** 要件92 第4段 (ag): リストの空いたところ(タブの上でない)のダブルクリック。 */
		onEmptyDoubleClick?: () => void;
		/** 契約15 の 2・要件119 契約4: フォーカス中のグループのリスト(表のタブの上端にアクセント色の線)。 */
		focused?: boolean;
		/** 要件119 契約4・5: グループが 2 つ以上のときのフォーカスしていないグループのリスト(上端の線と文字を薄い字の色に)。 */
		dimmed?: boolean;
		/** 要件119 契約2: 上に別のグループがある帯(上端に 1px の線)。 */
		groupAbove?: boolean;
	} = $props();

	function handleTabPointerDown(event: PointerEvent, id: TabId) {
		if (event.target instanceof Element && event.target.closest('.tab-close')) return;
		onTabPointerDown?.(id, event);
	}

	function handleDoubleClick(event: MouseEvent) {
		// タブの上のダブルクリックは最大化にしない(リストの空いたところだけ)。
		if (event.target !== event.currentTarget) return;
		onEmptyDoubleClick?.();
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

<!-- 空いたところのダブルクリックはマウスの近道(キーは View ▸ Maximize Group の Shift + Command + Return)。リスト自体はフォーカスを取らない。 -->
<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
	class="tab-strip"
	class:focused
	class:dimmed
	class:group-above={groupAbove}
	role="tablist"
	aria-label="Tabs"
	data-testid="tab-strip"
	bind:this={stripEl}
	onwheel={handleWheel}
	ondblclick={handleDoubleClick}
>
	{#each tabs as tab (tab.id)}
		<div
			class="tab"
			class:active={tab.id === activeId}
			class:dirty={tab.dirty}
			class:background={tab.background}
			role="tab"
			data-testid="tab-{tab.id}"
			data-tab-id={tab.id}
			aria-selected={tab.id === activeId ? 'true' : 'false'}
			tabindex={tab.id === activeId ? 0 : -1}
			title={tab.tooltip ?? undefined}
			onpointerdown={(event) => handleTabPointerDown(event, tab.id)}
			onclick={() => onActivate(tab.id)}
			onkeydown={(event) => handleKeyDown(event, tab.id)}
			oncontextmenu={(event) => handleContextMenu(event, tab.id)}
		>
			<span class="tab-label">
				{#if tab.bell}
					<span class="tab-bell" data-testid="tab-bell-{tab.id}" aria-label="Terminal bell"></span>
				{/if}
				{#if tab.background}
					<BackgroundMark size={14} testid="tab-background-{tab.id}" />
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
		background-color: var(--color-tab-strip);
		border-bottom: 1px solid var(--color-pane-border);
	}

	/* Issue #1091 の 3: グループが 2 つ以上のとき、フォーカス中のグループの帯に青みを重ねる(地の色の上に。表のタブは自分の地で隠す)。 */
	.tab-strip.focused {
		background-image: linear-gradient(var(--color-tab-strip-focus), var(--color-tab-strip-focus));
	}

	/* 要件119 契約2: 上に別のグループがある帯だけ上端にも線(Main Area のいちばん上の帯には引かない)。 */
	.tab-strip.group-above {
		border-top: 1px solid var(--color-pane-border);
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
		border-right: 1px solid var(--color-pane-border);
		color: var(--color-text-secondary);
		font-family: var(--font-ui);
		font-size: var(--text-sm);
		cursor: default;
		user-select: none;
	}

	.tab:hover {
		background-color: var(--color-bg-hover);
	}

	/*
	 * 要件134 契約3: Background のタブは、今の地(帯・ポインタの重ね色・選んだタブの地)の上に紫を重ねる。選んだタブは薄く、文字は
	 * ほかの選んだタブと同じ(下の .tab.active が勝つ)。
	 */
	.tab.background {
		background-image: linear-gradient(var(--color-background-tab), var(--color-background-tab));
		color: var(--color-background-tab-text);
	}

	.tab.background.active {
		background-image: linear-gradient(var(--color-background-tab-active), var(--color-background-tab-active));
	}

	.tab.active {
		background-color: var(--color-bg-surface);
		color: var(--color-text-primary);
	}

	/*
	 * 要件119 契約4・5(Issue #1091 の 3・5 で改めた): グループが 2 つ以上のときのフォーカスの印=表のタブの上端の線(フォーカス中=
	 * 3px のアクセント色・ほか=2px の薄い字の色)。フォーカスしていないグループは表のタブの文字も表でないタブと同じ
	 * --color-text-secondary(閉じるボタンと未保存の印は自分の色のまま)。
	 */
	.tab-strip.dimmed .tab.active {
		color: var(--color-text-secondary);
		box-shadow: inset 0 2px 0 var(--color-text-muted);
	}

	.tab-strip.focused .tab.active {
		box-shadow: inset 0 3px 0 var(--color-accent);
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

	/* 要件134 契約5: 紫の地では薄い字が読めないので、見出しと同じ色にする。 */
	.tab.background .tab-hint {
		color: inherit;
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

	/*
	 * × は表のタブとポインタを載せたタブに出す。ただし未保存のタブは表でも ● を出し、ポインタを載せたときだけ × に替わる
	 * (契約9 の 1・Issue #914・VS Code と同じ)。● と × は同じ位置。
	 */
	.tab:hover .tab-close,
	.tab.active:not(.dirty) .tab-close {
		visibility: visible;
	}

	.tab.dirty:hover .tab-dirty {
		visibility: hidden;
	}

	@media print {
		.tab-strip {
			display: none;
		}
	}
</style>
