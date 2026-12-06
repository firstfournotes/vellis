<!--
	サイド領域 1 つ(要件92 契約4・5・6。設計記録 docs/layout-architecture.md §2)。

	- 配置(`layout`)と登録簿(`panels`)から、その側の表示パネルを上から縦に積んで描く。中身は親(+page.svelte)の
	  `panel` snippet、見出しの右端の操作は `actions` snippet
	- 見出しのクリック(3px 未満の移動)・Enter / Space で畳む / 開く。見出しの右クリックに Move to … Sidebar・
	  Move Up・Move Down・Hide。パネルの境目のつかみ所(ドラッグ専用)と見出しの上下ドラッグ(3px 以上)で高さを変える
	- 配置は持たない: 操作の結果を `onLayoutChange` で返すだけ(保存とメニューへの報告はページ=`$lib/layout/persist`)
	- その側が畳んであれば何も描かない(幅 0)。開いていて表示パネルが無ければ空の札
	- 領域は要件63 の目印 `data-zoom-region="explorer"` を持つ(ポインタがサイド領域の上ならパネル側)
	- 印刷では描かない(<style> の @media print。print.css は触らない)
	- 要件92 第4段(契約4 の 3): 見出しを**横に** 3px 動かすとパネルのドラッグ(`dragSession`。縦は上の境目のドラッグのまま)。
	  セッションの間は自分の側の見出しの矩形から差し込みの位置(`$lib/layout/drop-target` の panelDropTarget)を求めて線の印を描き、
	  離したら `movePanelTo` の結果を `onLayoutChange` で返す。畳んである側はセッションの間だけ、端に落とす先の帯を出す
-->
<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import { dragSession } from '../../stores/drag.svelte';
	import { panelDropTarget, type PanelDropTarget, type Point } from '$lib/layout/drop-target';
	import Icon from '../Icon.svelte';
	import type { PanelDefinition, PanelId, Side } from '$lib/layout/panel-registry';
	import {
		SIDEBAR_EMPTY_MESSAGE,
		hidePanel,
		movePanel,
		movePanelDown,
		movePanelTo,
		movePanelUp,
		resizePanelBoundary,
		stackPanelHeights,
		togglePanelFolded,
		visiblePanels,
		type SideLayout
	} from '$lib/layout/side-layout';

	let {
		side,
		layout,
		panels,
		width,
		onLayoutChange,
		panel,
		actions,
		onDragChange
	}: {
		side: Side;
		layout: SideLayout;
		/** 登録簿(見出しの文字の出どころ)。 */
		panels: PanelDefinition[];
		/** 表示する幅(px)。ページが fitSideWidths で決めた値。 */
		width: number;
		onLayoutChange: (next: SideLayout) => void;
		/** パネルの中身。 */
		panel: Snippet<[PanelId]>;
		/** 見出しの右端の操作(そのクリックは畳む / 開くに使わない)。 */
		actions?: Snippet<[PanelId]>;
		/** 境目のドラッグの始まり(true)と終わり(false)。ページが窓全体のカーソルを固定する。 */
		onDragChange?: (dragging: boolean) => void;
	} = $props();

	/** 押してから動いたとみなす距離(px)。要件64 追補c・g の 3px の見分けと同じ。 */
	const DRAG_THRESHOLD = 3;

	const label = $derived(side === 'left' ? 'Left Sidebar' : 'Right Sidebar');
	const collapsed = $derived(layout.sides[side].collapsed);
	const visible = $derived(visiblePanels(layout, side));

	function titleOf(id: PanelId): string {
		return panels.find((row) => row.id === id)?.title ?? id;
	}

	function isFolded(id: PanelId): boolean {
		return layout.folded.includes(id);
	}

	// --- 高さ(契約5) ------------------------------------------------------------

	/** 積む器の高さ(px)。測れる前(0)は CSS の flex に任せる。 */
	let areaHeight = $state(0);
	let stackEl = $state<HTMLDivElement | undefined>(undefined);

	// 器の高さを測る(窓の高さ・パネルの数が変わるたび)。ResizeObserver の無い所(テストの jsdom)では測らず、
	// CSS の等分に任せる。
	$effect(() => {
		const el = stackEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => {
			areaHeight = el.clientHeight;
		});
		observer.observe(el);
		areaHeight = el.clientHeight;
		return () => observer.disconnect();
	});
	/** つかみ所のドラッグ中の高さ(visible の順)。null = ドラッグしていない。 */
	let liveHeights = $state<number[] | null>(null);

	const heights = $derived(
		liveHeights ??
			stackPanelHeights({
				areaHeight,
				panels: visible.map((id) => ({ id, folded: isFolded(id), height: layout.heights[id] }))
			})
	);

	function sectionFlex(index: number): string | null {
		if (areaHeight <= 0 && liveHeights === null) return null;
		const h = heights[index];
		return h === undefined ? null : `0 0 ${h}px`;
	}

	// --- 見出し: 畳む / 開く(契約5 の 1) -------------------------------------------

	/**
	 * 見出しで押した位置。null = 見出しで押していない(操作の上で押した・押していない)。mode = 動きの見分け(3px 未満=pending・
	 * 縦=boundary(境目のドラッグ)・横=panel(パネルのドラッグ=第4段))。
	 */
	let headerPress: { id: PanelId; x: number; y: number; pointerId: number; mode: 'pending' | 'boundary' | 'panel' } | null = null;

	function isInActions(target: EventTarget | null): boolean {
		return target instanceof Element && target.closest('.panel-actions') !== null;
	}

	/**
	 * 見出しの押し始め。3px 未満で離せばクリック(畳む / 開く)、3px 以上動けばその見出しの上の境目を動かす(要件64 契約6 の
	 * 見出し行のドラッグをパネル一般に広げたもの)。境目を動かせるのは、上に表示パネルがあり、それが開いているときだけ。
	 */
	function handleHeaderPointerDown(event: PointerEvent, id: PanelId, index: number) {
		headerPress = null;
		if (event.button !== 0 || isInActions(event.target)) return;
		headerPress = { id, x: event.clientX, y: event.clientY, pointerId: event.pointerId, mode: 'pending' };
		const above = visible[index - 1];
		if (above !== undefined && !isFolded(above)) beginBoundaryPress(event, index, false);
	}

	function handleHeaderClick(event: MouseEvent, id: PanelId) {
		const press = headerPress;
		headerPress = null;
		if (isInActions(event.target)) return;
		// パネルのドラッグをした押しは畳む / 開くにしない。
		if (press && press.id === id && press.mode === 'panel') return;
		if (press && press.id === id) {
			const moved = Math.max(Math.abs(event.clientX - press.x), Math.abs(event.clientY - press.y));
			if (moved >= DRAG_THRESHOLD) return;
		}
		onLayoutChange(togglePanelFolded(layout, id));
	}

	/**
	 * 見出しの上の動き: 3px に達したところで向きを見分ける。横(|dx| ≥ |dy|)= パネルのドラッグを始める(契約4 の 3)・縦 = 上の
	 * 境目のドラッグ(要件64 契約6)のまま。
	 */
	function handleHeaderPointerMove(event: PointerEvent) {
		const press = headerPress;
		if (press && press.mode === 'pending') {
			const dx = event.clientX - press.x;
			const dy = event.clientY - press.y;
			if (Math.max(Math.abs(dx), Math.abs(dy)) < DRAG_THRESHOLD) return;
			if (Math.abs(dx) >= Math.abs(dy)) {
				startPanelDrag(event, press);
				return;
			}
			press.mode = 'boundary';
		}
		if (press?.mode === 'panel') return;
		handleSashPointerMove(event);
	}

	function startPanelDrag(event: PointerEvent, press: NonNullable<typeof headerPress>) {
		press.mode = 'panel';
		// 境目のドラッグにはしない。
		sashPress = null;
		const el = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
		try {
			el?.setPointerCapture?.(press.pointerId);
		} catch {
			// 捕まえられなくても、窓の中で離せば届く。
		}
		dragSession.start({ kind: 'panel', panelId: press.id, side });
	}

	function handleHeaderKeyDown(event: KeyboardEvent, id: PanelId) {
		// 操作(Clear など)の上のキーはその操作のもの。
		if (event.target !== event.currentTarget) return;
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		onLayoutChange(togglePanelFolded(layout, id));
	}

	// --- 見出しの右クリック(契約4 の 2) -------------------------------------------

	let menu = $state<{ id: PanelId; x: number; y: number } | null>(null);
	let menuEl = $state<HTMLDivElement | undefined>(undefined);

	type MenuEntry = { label: string; disabled: boolean; run: () => SideLayout };

	const menuEntries = $derived.by((): MenuEntry[] => {
		if (!menu) return [];
		const id = menu.id;
		const at = visible.indexOf(id);
		const other: Side = side === 'left' ? 'right' : 'left';
		return [
			{
				label: other === 'right' ? 'Move to Right Sidebar' : 'Move to Left Sidebar',
				disabled: false,
				run: () => movePanel(layout, id, other)
			},
			{ label: 'Move Up', disabled: at <= 0, run: () => movePanelUp(layout, id) },
			{ label: 'Move Down', disabled: at < 0 || at >= visible.length - 1, run: () => movePanelDown(layout, id) },
			{ label: 'Hide', disabled: false, run: () => hidePanel(layout, id) }
		];
	});

	function handleHeaderContextMenu(event: MouseEvent, id: PanelId) {
		event.preventDefault();
		menu = { id, x: event.clientX, y: event.clientY };
	}

	function closeMenu() {
		menu = null;
	}

	function runMenuEntry(entry: MenuEntry) {
		if (entry.disabled) return;
		const next = entry.run();
		closeMenu();
		onLayoutChange(next);
	}

	// メニューが開いている間だけ、Escape と外側の押しで閉じる。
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

	// 配置が変わってメニューのパネルがこの側に無くなったら閉じる。
	$effect(() => {
		if (menu && !visible.includes(menu.id)) closeMenu();
	});

	// --- 境目のつかみ所: ドラッグで高さ(契約5 の 2) -----------------------------------

	/** 押している間の記録。上下の開いているパネル(visible の位置)と、押した時点の高さ。 */
	let sashPress: {
		pointerId: number;
		startY: number;
		above: number;
		below: number;
		start: number[];
		moved: boolean;
	} | null = null;
	let dragging = false;

	/** visible の index の境目(その上)に当たる、上下の開いているパネルの位置。無ければ null。 */
	function openNeighbours(index: number): { above: number; below: number } | null {
		let above = -1;
		for (let i = index - 1; i >= 0; i--) {
			if (!isFolded(visible[i]!)) {
				above = i;
				break;
			}
		}
		let below = -1;
		for (let i = index; i < visible.length; i++) {
			if (!isFolded(visible[i]!)) {
				below = i;
				break;
			}
		}
		return above >= 0 && below >= 0 ? { above, below } : null;
	}

	/**
	 * 境目のドラッグの押し始め(つかみ所と見出しで共有)。`index` = その上の境目を動かす表示パネルの位置。
	 * つかみ所はすぐポインタを捕まえる(ドラッグ専用)。見出しは動き始めてから捕まえる(クリックを邪魔しない)。
	 */
	function beginBoundaryPress(event: PointerEvent, index: number, captureNow: boolean) {
		const pair = openNeighbours(index);
		if (!pair) return;
		sashPress = {
			pointerId: event.pointerId,
			startY: event.clientY,
			above: pair.above,
			below: pair.below,
			start: [...heights],
			moved: false
		};
		if (captureNow) {
			(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
			event.preventDefault(); // ドラッグ中のテキスト選択を抑止
		}
	}

	function handleSashPointerDown(event: PointerEvent, index: number) {
		if (event.button !== 0) return;
		beginBoundaryPress(event, index, true);
	}

	function handleSashPointerMove(event: PointerEvent) {
		const press = sashPress;
		if (!press) return;
		const delta = event.clientY - press.startY;
		if (!press.moved && Math.abs(delta) < DRAG_THRESHOLD) return;
		if (!press.moved) {
			// 見出しから始めたドラッグも、動き始めたらポインタを捕まえる(速く振っても続くように)。
			const el = event.currentTarget as HTMLElement;
			if (!el.hasPointerCapture?.(press.pointerId)) el.setPointerCapture?.(press.pointerId);
		}
		press.moved = true;
		if (!dragging) {
			dragging = true;
			onDragChange?.(true);
		}
		const pair = resizePanelBoundary([press.start[press.above]!, press.start[press.below]!], 0, delta);
		const next = [...press.start];
		next[press.above] = pair[0]!;
		next[press.below] = pair[1]!;
		liveHeights = next;
	}

	function endSashPress(event: PointerEvent, commit: boolean) {
		const press = sashPress;
		if (!press) return;
		sashPress = null;
		const el = event.currentTarget as HTMLElement;
		if (el.hasPointerCapture?.(press.pointerId)) el.releasePointerCapture(press.pointerId);
		const live = liveHeights;
		liveHeights = null;
		if (!dragging) return;
		dragging = false;
		if (commit && live) {
			// 開いているパネルの今の高さを全部覚える(表示と同じ比のまま次も描く)。
			const nextHeights = { ...layout.heights };
			visible.forEach((id, i) => {
				if (!isFolded(id) && live[i] !== undefined) nextHeights[id] = live[i];
			});
			onLayoutChange({ ...layout, heights: nextHeights });
		}
		onDragChange?.(false);
	}

	// --- パネルのドラッグを受ける(契約4 の 3・第4段) ------------------------------------------

	let asideEl = $state<HTMLElement | undefined>(undefined);
	let zoneEl = $state<HTMLElement | undefined>(undefined);
	/** 差し込みの線の印(差し込みの位置と、aside の上端からの y)。null = 印なし。 */
	let dropLine = $state<{ index: number; top: number } | null>(null);
	/** パネルのドラッグの最中か(畳んだ側はこの間だけ端に落とす先の帯を出す)。 */
	const panelDragging = $derived(dragSession.current?.kind === 'panel');

	/** 当たりの器(開いている側 = aside・畳んである側 = 端の帯)。 */
	function hitElement(): HTMLElement | undefined {
		return collapsed ? zoneEl : asideEl;
	}

	/** この側の落とす先(自分の側の矩形の中だけ)。 */
	function panelTargetAt(point: Point): PanelDropTarget | null {
		const area = hitElement();
		if (!area) return null;
		const r = area.getBoundingClientRect();
		const headers = collapsed
			? []
			: [...area.querySelectorAll<HTMLElement>('.panel-header')].map((el) => {
					const h = el.getBoundingClientRect();
					return { x: h.left, y: h.top, width: h.width, height: h.height };
				});
		return panelDropTarget([{ side, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, headers }], point);
	}

	/** 線の y(器の上端から): 差し込む位置のパネルの上端・末尾なら最後のパネルの下端。 */
	function lineTop(index: number): number {
		const area = hitElement();
		if (!area) return 0;
		const top = area.getBoundingClientRect().top;
		const sections = [...area.querySelectorAll<HTMLElement>('section.panel-section')];
		const at = sections[index];
		if (at) return at.getBoundingClientRect().top - top;
		const last = sections.at(-1);
		return last ? last.getBoundingClientRect().bottom - top : 0;
	}

	$effect(() =>
		dragSession.addReceiver({
			move(payload, point) {
				if (payload.kind !== 'panel') return;
				const target = panelTargetAt(point);
				dropLine = target ? { index: target.index, top: lineTop(target.index) } : null;
			},
			drop(payload, point) {
				if (payload.kind !== 'panel') return false;
				const target = panelTargetAt(point);
				dropLine = null;
				if (!target) return false;
				const next = movePanelTo(layout, payload.panelId, side, target.index);
				// 自分の位置(前後)に落とした → 変わらない。
				if (next !== layout) onLayoutChange(next);
				return true;
			},
			leave() {
				dropLine = null;
			}
		})
	);

	// ドラッグの最中に部品ごと消えたら、終わりを知らせる(ページの窓全体のカーソルが残らないように)。
	onDestroy(() => {
		if (dragging) {
			dragging = false;
			onDragChange?.(false);
		}
	});
</script>

{#if !collapsed}
	<aside
		class="sidebar"
		data-side={side}
		data-testid="sidebar-{side}"
		data-zoom-region="explorer"
		aria-label={label}
		style="width: {width}px"
		bind:this={asideEl}
	>
		{#if visible.length === 0}
			<p class="sidebar-empty" data-testid="sidebar-empty">{SIDEBAR_EMPTY_MESSAGE}</p>
		{:else}
			<div class="panel-stack" bind:this={stackEl}>
				{#each visible as id, index (id)}
					{@const folded = isFolded(id)}
					{@const title = titleOf(id)}
					<section
						class="panel-section"
						class:folded
						data-panel={id}
						data-testid="panel-{id}"
						aria-label={title}
						style:flex={sectionFlex(index)}
					>
						{#if index > 0}
							<div
								class="panel-sash"
								data-testid="panel-sash-{id}"
								role="separator"
								aria-orientation="horizontal"
								aria-label="Resize {title}"
								onpointerdown={(event) => handleSashPointerDown(event, index)}
								onpointermove={handleSashPointerMove}
								onpointerup={(event) => endSashPress(event, true)}
								onpointercancel={(event) => endSashPress(event, false)}
							></div>
						{/if}
						<div
							class="panel-header"
							data-testid="panel-header-{id}"
							role="button"
							tabindex="0"
							aria-expanded={!folded}
							onpointerdown={(event) => handleHeaderPointerDown(event, id, index)}
							onpointermove={handleHeaderPointerMove}
							onpointerup={(event) => endSashPress(event, true)}
							onpointercancel={(event) => endSashPress(event, false)}
							onclick={(event) => handleHeaderClick(event, id)}
							onkeydown={(event) => handleHeaderKeyDown(event, id)}
							oncontextmenu={(event) => handleHeaderContextMenu(event, id)}
						>
							<span class="panel-marker" aria-hidden="true"
								><Icon name={folded ? 'chev-r' : 'chev-d'} size={14} /></span
							>
							<span class="panel-title">{title}</span>
							<span class="panel-actions">{@render actions?.(id)}</span>
						</div>
						{#if !folded}
							<div class="panel-body" data-testid="panel-body-{id}">{@render panel(id)}</div>
						{/if}
					</section>
				{/each}
			</div>
		{/if}
		{#if dropLine}
			<div
				class="drop-indicator"
				data-testid="drop-indicator"
				data-kind="line"
				data-index={dropLine.index}
				style="top: {dropLine.top}px"
				aria-hidden="true"
			></div>
		{/if}
		{#if menu}
			<div
				class="panel-menu context-menu"
				role="menu"
				data-testid="panel-menu"
				tabindex="-1"
				style="left: {menu.x}px; top: {menu.y}px"
				bind:this={menuEl}
			>
				{#each menuEntries as entry (entry.label)}
					<button
						type="button"
						class="panel-menu-item"
						role="menuitem"
						disabled={entry.disabled}
						onclick={() => runMenuEntry(entry)}>{entry.label}</button
					>
				{/each}
			</div>
		{/if}
	</aside>
{:else if panelDragging}
	<!-- 畳んである側: パネルのドラッグの間だけ、窓の端に落とす先の帯を重ねる(落とすとその側が開く=movePanelTo)。 -->
	<aside class="sidebar drop-host" data-side={side} data-testid="sidebar-{side}" aria-label={label}>
		<div class="drop-zone" style="width: {width}px" bind:this={zoneEl}>
			{#if dropLine}
				<div
					class="drop-indicator"
					data-testid="drop-indicator"
					data-kind="line"
					data-index={dropLine.index}
					style="top: 0px"
					aria-hidden="true"
				></div>
			{/if}
		</div>
	</aside>
{/if}

<style>
	/* サイド領域の外形。見た目は今の Explorer の `aside.explorer` に揃える。 */
	.sidebar {
		flex: 0 0 auto;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow: hidden;
		background-color: var(--color-bg-base);
	}

	.sidebar[data-side='left'] {
		border-right: 1px solid var(--color-border);
	}

	.sidebar[data-side='right'] {
		border-left: 1px solid var(--color-border);
	}

	/* 線の印・端の帯の基準。 */
	.sidebar {
		position: relative;
	}

	/* 畳んである側の落とす先: 幅 0 の器から、窓の端に帯を重ねる(中央は動かさない)。 */
	.sidebar.drop-host {
		width: 0;
		overflow: visible;
		border: none;
		background: none;
		z-index: 3;
	}

	.drop-zone {
		position: absolute;
		top: 0;
		bottom: 0;
		box-sizing: border-box;
		pointer-events: none;
		background-color: color-mix(in srgb, var(--color-accent) 10%, transparent);
		border: 1px dashed var(--color-accent);
	}

	.sidebar.drop-host[data-side='left'] .drop-zone {
		left: 0;
	}

	.sidebar.drop-host[data-side='right'] .drop-zone {
		right: 0;
	}

	/* (al) 差し込みの線(アクセント色)。ポインタは取らない。 */
	.drop-indicator {
		position: absolute;
		left: 0;
		right: 0;
		height: 2px;
		margin-top: -1px;
		z-index: 2;
		pointer-events: none;
		background-color: var(--color-accent);
	}

	.sidebar-empty {
		margin: 0;
		padding: var(--space-4) var(--space-3);
		font-size: var(--text-sm);
		font-style: italic;
		color: var(--color-text-muted);
	}

	/* パネルを上から縦に積む器(契約5 の 1)。高さは各 section の inline の flex(測れる前は等分)。 */
	.panel-stack {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.panel-section {
		position: relative; /* つかみ所の基準 */
		flex: 1 1 0;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
	}

	.panel-section.folded {
		flex: 0 0 auto;
	}

	.panel-section + .panel-section {
		border-top: 1px solid var(--color-border);
	}

	/*
	 * 見出しの行(要件64 の Recent Files の見出し行と同じ形・高さ 28px= PANEL_HEADER_HEIGHT)。文字は Explorer の見出しと
	 * 同じトークン(--pane-header-*)の大文字。
	 */
	.panel-header {
		flex: 0 0 auto;
		box-sizing: border-box;
		height: 28px;
		padding: 0 6px;
		display: flex;
		align-items: center;
		gap: 4px;
		font-size: var(--pane-header-font-size);
		font-weight: var(--pane-header-font-weight);
		text-transform: uppercase;
		letter-spacing: var(--pane-header-letter-spacing);
		color: var(--color-text-muted);
		cursor: pointer;
		user-select: none;
		touch-action: none; /* 見出しの上下ドラッグがスクロールに取られないように */
	}

	.panel-header:hover {
		color: var(--color-text-secondary);
	}

	.panel-header:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.panel-marker {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		flex-shrink: 0;
		color: var(--color-text-muted);
	}

	.panel-title {
		margin-right: auto;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.panel-actions {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		text-transform: none;
		letter-spacing: normal;
	}

	/*
	 * 中身は見出しの下の残りを全部使う(はみ出しは中身の一覧がスクロールで受ける)。grid の 1 マスにするのは、
	 * 中身の部品(Explorer の `aside.explorer` は `flex: 0 0 auto`)に手を入れずに縦横いっぱいへ伸ばすため。
	 */
	.panel-body {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-rows: minmax(0, 1fr);
		grid-template-columns: minmax(0, 1fr);
		overflow: hidden;
	}

	/* 中身の部品が自分で持つ幅(Explorer の inline の幅・MarkList の 320px)はサイド領域の幅で頭打ちにする。 */
	.panel-body > :global(*) {
		min-width: 0;
		max-width: 100%;
		min-height: 0;
	}

	/*
	 * 上のパネルとの境目のつかみ所(ドラッグ専用)。枠線をまたぐ帯で、載せただけでリサイズのカーソルになる。
	 */
	.panel-sash {
		position: absolute;
		top: -4px;
		left: 0;
		right: 0;
		height: 7px;
		z-index: 1;
		cursor: ns-resize;
		touch-action: none; /* ドラッグがスクロールに取られないように */
	}

	/* 見出しの右クリックのメニュー(ContextMenu と同じ 1 段のオーバーレイ)。 */
	.panel-menu {
		position: fixed;
		z-index: 1000;
		min-width: 180px;
		padding: var(--space-1);
		display: flex;
		flex-direction: column;
		background-color: var(--color-bg-raised);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-2);
	}

	.panel-menu-item {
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

	.panel-menu-item:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
	}

	.panel-menu-item:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.panel-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	@media print {
		.sidebar {
			display: none;
		}
	}
</style>
