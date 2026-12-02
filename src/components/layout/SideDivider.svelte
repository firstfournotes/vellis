<!--
	サイド領域と中央領域の仕切り(要件92 契約6 の 2・3)。今の Explorer の仕切り(要件9)を左右の両側に広げたもの。

	- ドラッグで幅を変える: 押す・動かす・離すを親に知らせ、動かすたびに clientX を渡す。幅の計算(dragSideWidth・
	  中央 400 px・反対側の幅)と保存はページの持ち場
	- ダブルクリックでそのサイド領域を畳む(VS Code・Finder のサイドバーと同じ)
	- 印刷では描かない(<style> の @media print。print.css は触らない)
-->
<script lang="ts">
	import type { Side } from '$lib/layout/panel-registry';

	let {
		side,
		onCollapse,
		onResizeStart,
		onResize,
		onResizeEnd
	}: {
		side: Side;
		onCollapse: () => void;
		onResizeStart?: () => void;
		onResize?: (clientX: number) => void;
		onResizeEnd?: () => void;
	} = $props();

	const label = $derived(side === 'left' ? 'Resize Left Sidebar' : 'Resize Right Sidebar');
	const title = $derived(
		side === 'left'
			? 'Drag to resize the Left Sidebar. Double-click to hide it'
			: 'Drag to resize the Right Sidebar. Double-click to hide it'
	);

	/** 押している指(null = 押していない)。 */
	let pointerId = $state<number | null>(null);
	const dragging = $derived(pointerId !== null);

	function handlePointerDown(event: PointerEvent) {
		if (event.button !== 0) return;
		// ポインタを捕まえて、仕切りの外へ速く振ってもドラッグが続くようにする(要件9 と同じ)。
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		pointerId = event.pointerId;
		event.preventDefault(); // ドラッグ中のテキスト選択を抑止
		onResizeStart?.();
	}

	function handlePointerMove(event: PointerEvent) {
		if (pointerId === null) return;
		onResize?.(event.clientX);
	}

	function handlePointerEnd(event: PointerEvent) {
		if (pointerId === null) return;
		const el = event.currentTarget as HTMLElement;
		if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
		pointerId = null;
		onResizeEnd?.();
	}
</script>

<div
	class="side-divider"
	class:dragging
	data-side={side}
	data-testid="side-divider-{side}"
	role="separator"
	aria-orientation="vertical"
	aria-label={label}
	{title}
	onpointerdown={handlePointerDown}
	onpointermove={handlePointerMove}
	onpointerup={handlePointerEnd}
	onpointercancel={handlePointerEnd}
	ondblclick={() => onCollapse()}
></div>

<style>
	/*
	 * 仕切りの当たり判定(要件9 の `.pane-divider` と同じ形)。見た目の線はサイド領域の境界線で、ここは掴みやすさの
	 * ための帯。掴んでいる間だけ色が付く。
	 */
	.side-divider {
		flex: 0 0 auto;
		width: 5px;
		cursor: col-resize;
		background-color: transparent;
		touch-action: none; /* ドラッグがスクロールに取られないように */
		position: relative;
		z-index: 1;
	}

	/* 境界線をまたいで置き、線の見た目を動かさない。 */
	.side-divider[data-side='left'] {
		margin-left: -2px;
		margin-right: -3px;
	}

	.side-divider[data-side='right'] {
		margin-left: -3px;
		margin-right: -2px;
	}

	.side-divider:hover,
	.side-divider.dragging {
		background-color: var(--color-border);
	}

	@media print {
		.side-divider {
			display: none;
		}
	}
</style>
