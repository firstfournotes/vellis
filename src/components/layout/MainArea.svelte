<!--
	中央領域(要件92 契約7・9・10・11・14 の 3・15 の 2・設計記録 §2)。グループの木(`ws.tree`)を入れ子で描き、葉のグループごとに
	上端のタブのリスト(TabStrip)と、そのグループの表のタブの中身を描く(第3段a=全部のグループが同時に読める)。

	- 木: split=`data-testid="split"`(row=左右・column=上下)。子は `.split-child` に包んで比率を `flex-grow` に、子と子の間に
	  境目(`role="separator"`)。境目のドラッグは pointermove ごとに前回からの差分 px を、ダブルクリックは等分を外へ返す(契約11 の 4)
	- 葉: `group-{id}`。中のタブの枠は `{#each}` で置き、表でないものは `hidden`。中身(`content` の snippet=ページの TabContent)は
	  表のタブの枠にだけ描く(表でないタブを描いたまま残すのは第3段b)。グループの中の押下でそのグループへフォーカス(契約11 の 6)
	- 持ち続ける種類(`keepsMounted`=要件76 のターミナル)の枠は、グループの中に入れ子にせず、この部品の直下の平らな `{#each}` で
	  持ち、位置だけそのグループの中身の場所に合わせる。タブを別のグループへ移しても DOM を作り直さない((x)=シェルを止めない)
	- フォーカス中のグループのタブのリストに下線(契約15 の 2。グループが 1 つのときは出さない)
	- 中央領域の大きさは ResizeObserver で測って外へ返す(`onArea`。分割の可否=契約11 の 3 の判定に使う)
	- タブの右クリック(契約10 の 3・契約7 の 5・契約11・契約17 の 3)のメニューの中身は `$lib/layout/tab-menu` の `buildTabMenu`。
	  押された項目はページへ返す
	- 見出しの区別(契約9 の 2)は `$lib/layout/tab-label` の `tabLabels`(窓の全部のタブで区別する)
-->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import TabStrip from './TabStrip.svelte';
	import type { TabStripTab } from './TabStrip.svelte';
	import { tabsOf, type GroupId, type GroupTree, type Tab, type TabId, type Workspace } from '$lib/layout/tabs';
	import { leafOrder, subtrees, type Size, type TreePath } from '$lib/layout/group-tree';
	import { keepsMounted } from '$lib/layout/tab-content';
	import { tabLabels } from '$lib/layout/tab-label';
	import { webOverlay } from '$lib/web-tab/overlay.svelte';
	import { buildTabMenu, type TabMenuEntry, type TabMenuItem, type TabMenuItemId } from '$lib/layout/tab-menu';

	let {
		ws,
		isDirty,
		onActivate,
		onClose,
		onMenu,
		content,
		kept,
		bells,
		onFocusGroup,
		onResizeSplit,
		onEqualizeSplit,
		onReorder,
		area = null,
		onArea
	}: {
		/** 窓の Workspace(store の state)。 */
		ws: Workspace;
		/** 文書に未保存の編集があるか(見出しの ●=契約9 の 1・契約20 の 1)。 */
		isDirty: (uri: string) => boolean;
		onActivate: (id: TabId) => void;
		onClose: (id: TabId) => void;
		/** タブの右クリックのメニューの項目が押された。 */
		onMenu: (item: TabMenuItemId, tabId: TabId) => void;
		/** 各グループの表のタブの中身(引数=タブ・そのグループがフォーカス中か)。持ち続けない種類のタブだけに使う。 */
		content?: Snippet<[Tab, boolean]>;
		/** 持ち続ける種類(keepsMounted)のタブの中身。表でなくても描く(引数=タブ・表か)。要件76 が渡す。 */
		kept?: Snippet<[Tab, boolean]>;
		/** 要件76 契約10: ベルの印のあるタブ(表でないターミナルが BEL を受けた)。 */
		bells?: ReadonlySet<TabId>;
		/** 契約11 の 6: フォーカス中でないグループの中が押された。 */
		onFocusGroup?: (groupId: GroupId) => void;
		/** 契約11 の 4: 境目のドラッグ(pointermove ごとに前回からの差分 px・その split のその向きの長さ px)。 */
		onResizeSplit?: (path: TreePath, index: number, deltaPx: number, nodePx: number) => void;
		/** 契約11 の 4: 境目のダブルクリック。 */
		onEqualizeSplit?: (path: TreePath, index: number) => void;
		/** 契約7 の 5: タブのドラッグ(同じグループの中)。 */
		onReorder?: (tabId: TabId, toIndex: number) => void;
		/** 中央領域の大きさ(右クリックの Split / Move to … の有効の判定)。 */
		area?: Size | null;
		/** 測った中央領域の大きさ(ResizeObserver)。 */
		onArea?: (size: Size) => void;
	} = $props();

	const groupIds = $derived(leafOrder(ws.tree));
	/** グループが 2 つ以上のときだけフォーカスの下線を出す(契約15 の 2)。 */
	const showFocus = $derived(groupIds.length > 1);

	const labels = $derived(tabLabels(Object.values(ws.tabs)));

	function stripTabsOf(groupId: GroupId): TabStripTab[] {
		return tabsOf(ws, groupId).map((tab) => ({
			id: tab.id,
			title: labels[tab.id].title,
			hint: labels[tab.id].hint,
			tooltip: labels[tab.id].tooltip,
			dirty: tab.content.kind === 'document' && isDirty(tab.content.uri),
			bell: bells?.has(tab.id) ?? false
		}));
	}

	/** 持ち続ける種類のタブ(全部のグループ・タブの id の順=並びが変わっても DOM を動かさない)。 */
	const keptTabs = $derived(
		Object.values(ws.tabs)
			.filter((tab) => keepsMounted(tab.content))
			.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)) || a.id.localeCompare(b.id))
	);

	function groupOf(tabId: TabId): GroupId | undefined {
		return Object.values(ws.groups).find((group) => group.tabs.includes(tabId))?.id;
	}

	/** split の子の each の鍵(葉はグループの id・split は先頭の葉の id)。 */
	function childKey(node: GroupTree): string {
		return node.type === 'group' ? node.group : `split:${leafOrder(node)[0]}`;
	}

	function focusFrom(groupId: GroupId) {
		if (groupId !== ws.focused) onFocusGroup?.(groupId);
	}

	// --- DOM のフォーカスをフォーカス中のグループへ(契約11 の 6・照合 P1-2 (a)) ----------------------------

	/** 編集の面(CodeMirror・contenteditable・ターミナルの入力)。無ければグループの中身の場所(tabindex=-1)へ。 */
	const EDIT_SURFACE = '.cm-content, [contenteditable="true"], textarea';

	/**
	 * 鍵・メニューでグループのフォーカスが移ったとき、DOM のフォーカスが元の pane の面に残ると、そこで打った文字が窓の操作
	 * (保存・●・閉じる確認)から外れる。新しいグループの表のタブの面へ移す。既にそのグループの中(ポインタで押した)なら触らない。
	 */
	function moveDomFocus(groupId: GroupId) {
		const root = rootEl;
		const group = ws.groups[groupId];
		if (!root || !group) return;
		const groupEl = root.querySelector<HTMLElement>(`.group[data-group-id="${groupId}"]`);
		const panels = [...root.querySelectorAll<HTMLElement>('.tab-panel')];
		const activePanel = panels.find((el) => el.dataset.tabId === group.active);
		const current = document.activeElement;
		// 中央領域の外(サイドバー・検索の欄など)にあるフォーカスは奪わない(再照合 P3-7)。何にも無い(body)なら移す。
		if (current && current !== document.body && !root.contains(current)) return;
		if (current && (groupEl?.contains(current) || activePanel?.contains(current))) return;
		const target = activePanel?.querySelector<HTMLElement>(EDIT_SURFACE) ?? bodyEls[groupId];
		target?.focus({ preventScroll: true });
	}

	/** 前に見たフォーカス中のグループ(最初の描画では DOM のフォーカスを動かさない)。 */
	let lastFocused: GroupId | null = null;
	$effect(() => {
		const focused = ws.focused;
		if (lastFocused === null || lastFocused === focused) {
			lastFocused = focused;
			return;
		}
		lastFocused = focused;
		void tick().then(() => {
			if (ws.focused === focused) moveDomFocus(focused);
		});
	});

	// --- 中央領域の大きさと、持ち続ける枠の位置 ----------------------------------------------

	let rootEl = $state<HTMLDivElement | undefined>(undefined);
	/** グループの中身の場所(持ち続ける枠を重ねる先)。 */
	const bodyEls: Record<GroupId, HTMLElement> = {};
	/** 持ち続ける枠の位置(グループの中身の場所。中央領域の左上から)。 */
	let bodyRects = $state.raw<Record<GroupId, { left: number; top: number; width: number; height: number }>>({});

	function bindBody(node: HTMLElement, groupId: GroupId) {
		bodyEls[groupId] = node;
		scheduleMeasure();
		return {
			destroy() {
				if (bodyEls[groupId] === node) delete bodyEls[groupId];
			}
		};
	}

	let measureQueued = false;
	function scheduleMeasure() {
		if (measureQueued) return;
		measureQueued = true;
		void tick().then(() => {
			measureQueued = false;
			measure();
		});
	}

	function measure() {
		if (!rootEl) return;
		const root = rootEl.getBoundingClientRect();
		const next: typeof bodyRects = {};
		for (const [groupId, el] of Object.entries(bodyEls)) {
			const r = el.getBoundingClientRect();
			next[groupId] = { left: r.left - root.left, top: r.top - root.top, width: r.width, height: r.height };
		}
		bodyRects = next;
	}

	// 木・比率・タブが変わったら測り直す(境目のドラッグ・分割・閉じる)。
	$effect(() => {
		void ws.tree;
		void ws.groups;
		scheduleMeasure();
	});

	// 中央領域の大きさ(と、それに連れて変わる枠の位置)。JSDOM には ResizeObserver が無い=大きさは知らないまま(断らない)。
	$effect(() => {
		const el = rootEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => {
			const r = el.getBoundingClientRect();
			onArea?.({ width: r.width, height: r.height });
			measure();
		});
		observer.observe(el);
		return () => observer.disconnect();
	});

	// --- 境目のドラッグ(契約11 の 4) ------------------------------------------------------

	/** 掴んでいる境目(描画には使わない)と、掴んでいるか(購読の出し入れ・ドラッグ中の見た目)。 */
	let drag: { path: TreePath; index: number; row: boolean; last: number; node: HTMLElement | null } | null = null;
	let dragging = $state(false);

	function startResize(event: PointerEvent, path: TreePath, index: number, row: boolean) {
		if (event.button !== 0) return;
		event.preventDefault();
		const node = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-testid="split"]');
		drag = { path, index, row, last: row ? event.clientX : event.clientY, node };
		dragging = true;
	}

	$effect(() => {
		if (!dragging) return;
		const onMove = (event: PointerEvent) => {
			if (!drag) return;
			const at = drag.row ? event.clientX : event.clientY;
			const delta = at - drag.last;
			if (delta === 0) return;
			drag.last = at;
			const rect = drag.node?.getBoundingClientRect();
			const nodePx = rect ? (drag.row ? rect.width : rect.height) : 0;
			onResizeSplit?.(drag.path, drag.index, delta, nodePx);
		};
		const onUp = () => {
			drag = null;
			dragging = false;
		};
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onUp);
		return () => {
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onUp);
		};
	});

	// --- タブの右クリック ------------------------------------------------------------

	let menu = $state<{ tabId: TabId; x: number; y: number } | null>(null);
	let menuEl = $state<HTMLDivElement | undefined>(undefined);
	const menuEntries = $derived<TabMenuEntry[]>(menu ? buildTabMenu(ws, menu.tabId, area) : []);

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

	// 要件93 契約8 の 2: メニューが出ている間は Web のタブの子の Web ビューを隠す。
	$effect(() => {
		webOverlay.tabMenu = menu !== null;
	});
</script>

<div class="main-area" class:resizing={dragging} data-testid="main-area" bind:this={rootEl}>
	{@render node(ws.tree, [])}
	<!--
		持ち続ける種類(ターミナル)の枠: グループの外に平らに置き、位置だけそのグループの中身の場所に合わせる((x))。位置を測る前は
		見せない(中央領域いっぱいに重なってタブのリストにかぶらないように。部品は描いたまま=シェルは動く)。
	-->
	{#each keptTabs as tab (tab.id)}
		{@const groupId = groupOf(tab.id)}
		{@const active = groupId !== undefined && ws.groups[groupId].active === tab.id}
		{@const rect = groupId !== undefined ? bodyRects[groupId] : undefined}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="tab-panel kept-panel"
			role="tabpanel"
			data-testid="tab-panel-{tab.id}"
			data-tab-id={tab.id}
			data-group-id={groupId}
			data-focused={groupId === ws.focused ? 'true' : 'false'}
			hidden={!active}
			style={rect ? `left: ${rect.left}px; top: ${rect.top}px; width: ${rect.width}px; height: ${rect.height}px` : 'visibility: hidden'}
			onpointerdowncapture={() => groupId !== undefined && focusFrom(groupId)}
		>
			{#if keepsMounted(tab.content)}
				{@render kept?.(tab, active)}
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

{#snippet node(tree: GroupTree, path: TreePath)}
	{#if tree.type === 'group'}
		{@const groupId = tree.group}
		{@const group = ws.groups[groupId]}
		{@const isFocused = groupId === ws.focused}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="group"
			data-testid="group-{groupId}"
			data-group-id={groupId}
			data-focused={isFocused ? 'true' : 'false'}
			onpointerdowncapture={() => focusFrom(groupId)}
		>
			<TabStrip
				tabs={stripTabsOf(groupId)}
				activeId={group.active}
				focused={showFocus && isFocused}
				{onActivate}
				{onClose}
				onContextMenu={openMenu}
				{onReorder}
			/>
			<div class="group-body" tabindex="-1" use:bindBody={groupId}>
				{#each tabsOf(ws, groupId).filter((tab) => !keepsMounted(tab.content)) as tab (tab.id)}
					<div
						class="tab-panel"
						role="tabpanel"
						data-testid="tab-panel-{tab.id}"
						data-tab-id={tab.id}
						data-group-id={groupId}
						hidden={tab.id !== group.active}
					>
						{#if tab.id === group.active}
							{@render content?.(tab, isFocused)}
						{/if}
					</div>
				{/each}
			</div>
		</div>
	{:else}
		{@const row = tree.direction === 'row'}
		<div class="split" class:row data-testid="split" data-direction={tree.direction}>
			{#each subtrees(tree) as child, i (childKey(child))}
				{#if i > 0}
					<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
					<div
						class="group-divider"
						class:row
						role="separator"
						data-testid="group-divider"
						aria-orientation={row ? 'vertical' : 'horizontal'}
						title="Drag to resize. Double-click to make both sides the same size"
						onpointerdown={(event) => startResize(event, path, i - 1, row)}
						ondblclick={() => onEqualizeSplit?.(path, i - 1)}
					></div>
				{/if}
				<div class="split-child" style="flex-grow: {tree.sizes[i]}">
					{@render node(child, [...path, i])}
				</div>
			{/each}
		</div>
	{/if}
{/snippet}

<style>
	.main-area {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	/* 境目のドラッグの間は、中身(iframe・編集面)にポインタを取られないように。 */
	.main-area.resizing :global(*) {
		user-select: none;
	}

	.main-area.resizing :global(iframe) {
		pointer-events: none;
	}

	.split {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.split.row {
		flex-direction: row;
	}

	/* 比率は flex-grow(style)。基準の長さは 0 にして、比率だけで配る((y)=窓が狭ければ比率のまま縮む)。 */
	.split-child {
		flex-basis: 0;
		flex-shrink: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}

	/* 境目: 見た目は 1 px の線。掴みやすいように前後へ 2 px ずつ広げる(SideDivider と同じ形)。 */
	.group-divider {
		flex: 0 0 auto;
		position: relative;
		z-index: 1;
		height: 5px;
		margin: -2px 0;
		cursor: row-resize;
		touch-action: none;
		background-color: transparent;
		background-image: linear-gradient(var(--color-border), var(--color-border));
		background-size: 100% 1px;
		background-position: center;
		background-repeat: no-repeat;
	}

	.group-divider.row {
		width: 5px;
		height: auto;
		margin: 0 -2px;
		cursor: col-resize;
		background-size: 1px 100%;
	}

	.group-divider:hover {
		background-color: var(--color-border);
	}

	.group {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	/* グループの中身の場所(表のタブの枠。持ち続ける枠はここに重ねる)。 */
	.group-body {
		position: relative;
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		outline: none;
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

	/* 持ち続ける枠はグループの中身の場所に重ねる(位置は style)。 */
	.kept-panel {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 100%;
		z-index: 0;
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

	/* 印刷はフォーカス中のグループの今のタブだけ(契約15 の 1・契約22「今のタブを印刷する」)。 */
	@media print {
		.tab-menu,
		.group-divider,
		.group[data-focused='false'],
		.split-child:not(:has(.group[data-focused='true'])) {
			display: none;
		}

		/* 持ち続ける枠(ターミナル)はグループの外に重ねてあるので、そのグループのフォーカスの印で別に隠す(照合 P3-1)。 */
		.kept-panel[data-focused='false'] {
			display: none;
		}
	}
</style>
