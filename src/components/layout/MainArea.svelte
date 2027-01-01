<!--
	中央領域(要件92 契約7・9・10・11・14 の 3・15 の 2・設計記録 §2)。グループの木(`ws.tree`)を入れ子で描き、葉のグループごとに
	上端のタブのリスト(TabStrip)と、そのグループの表のタブの中身を描く(第3段a=全部のグループが同時に読める)。

	- 木: split=`data-testid="split"`(row=左右・column=上下)。子は `.split-child` に包んで比率を `flex-grow` に、子と子の間に
	  境目(`role="separator"`)。境目のドラッグは pointermove ごとに前回からの差分 px を、ダブルクリックは等分を外へ返す(契約11 の 4)
	- 葉: `group-{id}`。中のタブの枠は `{#each}` で置き、表でないものは `hidden`。中身(`content` の snippet=ページの TabContent)は
	  文書(`keepsMounted`)なら表でなくても描いたまま残し(第3段b 契約14 の 3・(ae)=数の上限なし)、空のタブは表のときだけ描く。
	  グループの中の押下でそのグループへフォーカス(契約11 の 6)
	- グループを越えて DOM を保つ種類(`floatsAcrossGroups`=要件76 のターミナル)の枠は、グループの中に入れ子にせず、この部品の直下の
	  平らな `{#each}` で持ち、位置だけそのグループの中身の場所に合わせる。タブを別のグループへ移しても DOM を作り直さない
	  ((x)=シェルを止めない)。文書の枠はグループの中に入れ子のまま(グループ間で移せば作り直す=状態は store と共有の文書が持つ)
	- フォーカスの印(契約15 の 2・要件119 契約4・5。グループが 1 つのときは出さない): フォーカス中のグループのタブのリストに `focused`、
	  ほかのグループのリストに `dimmed`(表のタブの上端の線と文字の色・帯の青みは TabStrip)。フォーカスしていないグループは、グループの
	  中の中身の枠を --opacity-pane-dimmed の濃さに(グループの外に重ねるターミナルの枠は薄くしない。Web のページは kept の 3 つ目の引数)
	- 上に別のグループがある帯は上端に線(要件119 契約2。`groupAbove`=木の形で決める。最大化の間は引かない)
	- 中央領域の大きさは ResizeObserver で測って外へ返す(`onArea`。分割の可否=契約11 の 3 の判定に使う)
	- タブの右クリック(契約10 の 3・契約7 の 5・契約11・契約17 の 3)のメニューの中身は `$lib/layout/tab-menu` の `buildTabMenu`。
	  押された項目はページへ返す
	- 見出しの区別(契約9 の 2)は `$lib/layout/tab-label` の `tabLabels`(窓の全部のタブで区別する)
	- 要件92 第4段: ドラッグ&ドロップ(ポインタの追跡=(p) 確定)。タブを 3 px 動かすと `dragSession` を始め、セッションの間は
	  各グループ・タブのリスト・タブの矩形から落とす先(`$lib/layout/drop-target`)を求めて印(差し込みの線 / 半透明の面)を描き、
	  離したら `onDrop`(タブのドラッグも、ツリーの行など他の部品が始めたドラッグも受ける)。適用はページと store
	- 要件92 第4段 (af): `ws.maximized` のグループだけを見せ、他のグループと境目は `hidden`(中身は描いたまま=作り直さない)。
	  リストの空いたところのダブルクリックで `onToggleMaximize`
-->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import TabStrip from './TabStrip.svelte';
	import type { TabStripTab } from './TabStrip.svelte';
	import { tabsOf, type GroupId, type GroupTree, type Tab, type TabId, type Workspace } from '$lib/layout/tabs';
	import {
		canSplit,
		leafOrder,
		maximizedGroup,
		splitDirectionOfEdge,
		subtrees,
		type Size,
		type TreePath
	} from '$lib/layout/group-tree';
	import { dropTargetAt, type GroupDropTarget, type GroupHitArea, type Point } from '$lib/layout/drop-target';
	import { afterRelease, dragSession, trackPress, type DragPayload } from '../../stores/drag.svelte';
	import { keepsMounted } from '$lib/layout/tab-content';
	import { tabLabels } from '$lib/layout/tab-label';
	import type { SshHost } from '$lib/layout/ssh-title';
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
		backgrounds,
		onFocusGroup,
		onResizeSplit,
		onEqualizeSplit,
		onDrop,
		onToggleMaximize,
		area = null,
		onArea,
		sshHosts = {}
	}: {
		/** 窓の Workspace(store の state)。 */
		ws: Workspace;
		/** 文書に未保存の編集があるか(見出しの ●=契約9 の 1・契約20 の 1)。 */
		isDirty: (uri: string) => boolean;
		onActivate: (id: TabId) => void;
		onClose: (id: TabId) => void;
		/** タブの右クリックのメニューの項目が押された。 */
		onMenu: (item: TabMenuItemId, tabId: TabId) => void;
		/**
		 * 各グループのタブの中身(引数=タブ・focused・shown)。focused=そのグループがフォーカス中で、そのタブが表。
		 * shown=そのタブがそのグループの表か。グループの外に平らに置く種類(ターミナル)には使わない。
		 */
		content?: Snippet<[Tab, boolean, boolean]>;
		/**
		 * 持ち続ける種類(keepsMounted)のタブの中身。表でなくても描く(引数=タブ・表か・そのグループが薄くされているか
		 * =グループが 2 つ以上でフォーカスしていない。Issue #1091 の 6)。要件76 が渡す。
		 */
		kept?: Snippet<[Tab, boolean, boolean]>;
		/** 要件76 契約10: ベルの印のあるタブ(表でないターミナルが BEL を受けた)。 */
		bells?: ReadonlySet<TabId>;
		/** 要件134 契約1: Background のセッションのタブ。 */
		backgrounds?: ReadonlySet<TabId>;
		/** 契約11 の 6: フォーカス中でないグループの中が押された。 */
		onFocusGroup?: (groupId: GroupId) => void;
		/** 契約11 の 4: 境目のドラッグ(pointermove ごとに前回からの差分 px・その split のその向きの長さ px)。 */
		onResizeSplit?: (path: TreePath, index: number, deltaPx: number, nodePx: number) => void;
		/** 契約11 の 4: 境目のダブルクリック。 */
		onEqualizeSplit?: (path: TreePath, index: number) => void;
		/**
		 * 要件92 第4段: ドラッグを落とした(掴んだもの・落とす先・離したときに Option を押していたか=(ai) 複製)。同じグループの
		 * リストへのタブ(並べ替え=契約7 の 5)もここ。
		 */
		onDrop?: (payload: DragPayload, target: GroupDropTarget, copy: boolean) => void;
		/** 要件92 第4段 (ag): そのグループの最大化 ⇄ 戻す(リストの空いたところのダブルクリック)。 */
		onToggleMaximize?: (groupId: GroupId) => void;
		/** 中央領域の大きさ(右クリックの Split / Move to … の有効の判定)。 */
		area?: Size | null;
		/** 測った中央領域の大きさ(ResizeObserver)。 */
		onArea?: (size: Size) => void;
		/** 要件107: タブの id → ssh のホスト(ssh が前面のターミナルのタブだけ)。そのタブの見出しは `ssh: <ホスト>`。 */
		sshHosts?: Readonly<Record<TabId, SshHost>>;
	} = $props();

	const groupIds = $derived(leafOrder(ws.tree));
	/** グループが 2 つ以上のときだけフォーカスの印を出す(契約15 の 2・要件119 契約4・5)。 */
	const showFocus = $derived(groupIds.length > 1);

	const labels = $derived(tabLabels(Object.values(ws.tabs), sshHosts));

	/** (af) 最大化中のグループ(無ければ null)。他のグループ・境目・その枠は hidden。 */
	const maximized = $derived(maximizedGroup(ws));

	function hiddenByMaximize(groupId: GroupId | undefined): boolean {
		return maximized !== null && groupId !== maximized;
	}

	/** その子の木に最大化中のグループが無ければ、その split の子ごと隠す(最大化したグループが広がる)。 */
	function childHidden(node: GroupTree): boolean {
		return maximized !== null && !leafOrder(node).includes(maximized);
	}

	function stripTabsOf(groupId: GroupId): TabStripTab[] {
		return tabsOf(ws, groupId).map((tab) => ({
			id: tab.id,
			title: labels[tab.id].title,
			hint: labels[tab.id].hint,
			tooltip: labels[tab.id].tooltip,
			dirty: tab.content.kind === 'document' && isDirty(tab.content.uri),
			bell: bells?.has(tab.id) ?? false,
			background: backgrounds?.has(tab.id) ?? false
		}));
	}

	/**
	 * グループの外に平らに置く種類か(持ち続ける種類のうち文書でないもの=要件76 のターミナル)。グループ間で移しても DOM を
	 * 作り直さない((x))。文書は持ち続けるがグループの中に置く(第3段b)。
	 */
	function floatsAcrossGroups(tab: Tab): boolean {
		return keepsMounted(tab.content) && tab.content.kind !== 'document';
	}

	/** 平らに置く種類のタブ(全部のグループ・タブの id の順=並びが変わっても DOM を動かさない)。 */
	const keptTabs = $derived(
		Object.values(ws.tabs)
			.filter(floatsAcrossGroups)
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
		void maximized;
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

	// --- ドラッグ&ドロップ(要件92 第4段) ---------------------------------------------------

	/** 印(落とす先と、中央領域の左上からの位置)。null = 印なし。 */
	let dropHover = $state<{ target: GroupDropTarget; style: string } | null>(null);
	/** ドラッグを始めたタブ(離した直後のクリックで表にし直さない)。 */
	let suppressClickFor: TabId | null = null;
	/** 押した直後の 3 px の見分けの追跡を外す。 */
	let stopPress: (() => void) | null = null;

	/** タブの押し始め(左ボタン)。3 px 動いたら、そのタブを掴んだセッションを始める((am))。 */
	function pressTab(tabId: TabId, groupId: GroupId, event: PointerEvent) {
		suppressClickFor = null;
		stopPress?.();
		stopPress = null;
		if (event.button !== 0) return;
		const el = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
		const pointerId = event.pointerId;
		stopPress = trackPress(event, () => {
			stopPress = null;
			// 窓の外で離しても pointerup が届くように捕まえる。
			try {
				el?.setPointerCapture?.(pointerId);
			} catch {
				// 捕まえられなくても、窓の中で離せば届く。
			}
			suppressClickFor = tabId;
			// click が来なかったとき(捕まえられずに外で離した)も印を残さない(キーの Enter を飲まない=照合 P3-4)。
			afterRelease(() => {
				if (suppressClickFor === tabId) suppressClickFor = null;
			});
			dragSession.start({ kind: 'tab', tabId, groupId });
		});
	}

	function activateFromStrip(tabId: TabId) {
		if (suppressClickFor === tabId) {
			suppressClickFor = null;
			return;
		}
		onActivate(tabId);
	}

	const toRect = (r: DOMRect) => ({ x: r.left, y: r.top, width: r.width, height: r.height });

	/** 描いているグループ(隠れていないもの)の当たりの矩形。 */
	function hitAreas(): GroupHitArea[] {
		if (!rootEl) return [];
		const out: GroupHitArea[] = [];
		for (const el of rootEl.querySelectorAll<HTMLElement>('.group[data-group-id]')) {
			if (el.closest('[hidden]')) continue;
			const groupId = el.dataset.groupId;
			if (groupId === undefined || !ws.groups[groupId]) continue;
			const strip = el.querySelector<HTMLElement>('.tab-strip');
			const rect = toRect(el.getBoundingClientRect());
			out.push({
				groupId,
				rect,
				strip: strip ? toRect(strip.getBoundingClientRect()) : { ...rect, height: 0 },
				tabs: strip ? [...strip.querySelectorAll<HTMLElement>('.tab')].map((tab) => toRect(tab.getBoundingClientRect())) : []
			});
		}
		return out;
	}

	/** 中央領域が受ける種類(タブ・ツリーの行)。パネルはサイド領域が受ける。 */
	function accepts(payload: DragPayload): boolean {
		return payload.kind === 'tab' || payload.kind === 'tree';
	}

	function targetAt(point: Point): { target: GroupDropTarget; hit: GroupHitArea } | null {
		const areas = hitAreas();
		// 契約11 の 3: 最小の大きさを割る端は割らない(中央に入る)。
		const target = dropTargetAt(areas, point, (groupId, side) => canSplit(ws, groupId, splitDirectionOfEdge(side), area));
		const hit = target ? areas.find((a) => a.groupId === target.groupId) : undefined;
		return target && hit ? { target, hit } : null;
	}

	/** 印の位置(中央領域の左上から)。差し込み = リストの上の縦の線・端 = その側の半分の面・中央 = リストの下の面。 */
	function indicatorStyle(target: GroupDropTarget, hit: GroupHitArea): string {
		const root = rootEl?.getBoundingClientRect() ?? { left: 0, top: 0 };
		const box = (x: number, y: number, width: number, height: number) =>
			`left: ${x - root.left}px; top: ${y - root.top}px; width: ${width}px; height: ${height}px`;
		const { rect, strip, tabs } = hit;
		if (target.kind === 'tabs') {
			const before = tabs[target.index - 1];
			const x = before ? before.x + before.width : (tabs[0]?.x ?? strip.x);
			return box(x - 1, strip.y, 2, strip.height);
		}
		const bodyTop = strip.y + strip.height;
		const body = { x: rect.x, y: bodyTop, width: rect.width, height: Math.max(0, rect.y + rect.height - bodyTop) };
		if (target.kind === 'center') return box(body.x, body.y, body.width, body.height);
		switch (target.side) {
			case 'left':
				return box(body.x, body.y, body.width / 2, body.height);
			case 'right':
				return box(body.x + body.width / 2, body.y, body.width / 2, body.height);
			case 'top':
				return box(body.x, body.y, body.width, body.height / 2);
			case 'bottom':
				return box(body.x, body.y + body.height / 2, body.width, body.height / 2);
		}
	}

	// 受ける側として登録する(タブのドラッグも、ツリーの行など他の部品が始めたドラッグも)。
	$effect(() =>
		dragSession.addReceiver({
			move(payload, point) {
				if (!accepts(payload)) return;
				const found = targetAt(point);
				dropHover = found ? { target: found.target, style: indicatorStyle(found.target, found.hit) } : null;
			},
			drop(payload, point, event) {
				if (!accepts(payload)) return false;
				const found = targetAt(point);
				dropHover = null;
				// (aj)(am) 先の無いところ(窓の外・StatusBar・サイド領域)で離したら何もしない。
				if (!found) return false;
				onDrop?.(payload, found.target, event.altKey);
				return true;
			},
			leave() {
				dropHover = null;
			}
		})
	);

	// 部品が消えたら、掴みかけの追跡を外す。
	$effect(() => () => {
		stopPress?.();
		stopPress = null;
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

<div
	class="main-area"
	class:resizing={dragging}
	class:dragging={dragSession.current !== null}
	data-testid="main-area"
	bind:this={rootEl}
>
	{@render node(ws.tree, [], false)}
	<!--
		持ち続ける種類(ターミナル)の枠: グループの外に平らに置き、位置だけそのグループの中身の場所に合わせる((x))。位置を測る前は
		見せない(中央領域いっぱいに重なってタブのリストにかぶらないように。部品は描いたまま=シェルは動く)。
	-->
	{#each keptTabs as tab (tab.id)}
		{@const groupId = groupOf(tab.id)}
		{@const active = groupId !== undefined && ws.groups[groupId].active === tab.id}
		{@const rect = groupId !== undefined ? bodyRects[groupId] : undefined}
		{@const dimmed = showFocus && groupId !== ws.focused}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="tab-panel kept-panel"
			role="tabpanel"
			data-testid="tab-panel-{tab.id}"
			data-tab-id={tab.id}
			data-group-id={groupId}
			data-kind={tab.content.kind}
			data-focused={groupId === ws.focused ? 'true' : 'false'}
			class:dimmed
			hidden={!active || hiddenByMaximize(groupId)}
			style={rect ? `left: ${rect.left}px; top: ${rect.top}px; width: ${rect.width}px; height: ${rect.height}px` : 'visibility: hidden'}
			onpointerdowncapture={() => groupId !== undefined && focusFrom(groupId)}
		>
			{#if keepsMounted(tab.content)}
				{@render kept?.(tab, active, dimmed)}
			{/if}
		</div>
	{/each}
	{#if dropHover}
		{@const target = dropHover.target}
		<div
			class="drop-indicator"
			class:line={target.kind === 'tabs'}
			data-testid="drop-indicator"
			data-kind={target.kind === 'tabs' ? 'line' : 'overlay'}
			data-group={target.groupId}
			data-side={target.kind === 'edge' ? target.side : target.kind === 'center' ? 'center' : undefined}
			data-index={target.kind === 'tabs' ? target.index : undefined}
			style={dropHover.style}
			aria-hidden="true"
		></div>
	{/if}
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

<!--
	要件119 契約2: `above`=このノードの上に別のグループがあるか(上下の split の 2 つ目以降の子の中なら真。再帰で受け継ぐ)。
	最大化の間は見えているグループが中央領域のいちばん上に接するので線を引かない。
-->
{#snippet node(tree: GroupTree, path: TreePath, above: boolean)}
	{#if tree.type === 'group'}
		{@const groupId = tree.group}
		{@const group = ws.groups[groupId]}
		{@const isFocused = groupId === ws.focused}
		{@const dimmed = showFocus && !isFocused}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="group"
			class:dimmed
			data-testid="group-{groupId}"
			data-group-id={groupId}
			data-focused={isFocused ? 'true' : 'false'}
			hidden={hiddenByMaximize(groupId)}
			onpointerdowncapture={() => focusFrom(groupId)}
		>
			<TabStrip
				tabs={stripTabsOf(groupId)}
				activeId={group.active}
				focused={showFocus && isFocused}
				{dimmed}
				groupAbove={above && maximized === null}
				onActivate={activateFromStrip}
				{onClose}
				onContextMenu={openMenu}
				onTabPointerDown={(tabId, event) => pressTab(tabId, groupId, event)}
				onEmptyDoubleClick={() => onToggleMaximize?.(groupId)}
			/>
			<div class="group-body" tabindex="-1" use:bindBody={groupId}>
				{#each tabsOf(ws, groupId).filter((tab) => !floatsAcrossGroups(tab)) as tab (tab.id)}
					{@const shown = tab.id === group.active}
					<div
						class="tab-panel"
						role="tabpanel"
						data-testid="tab-panel-{tab.id}"
						data-tab-id={tab.id}
						data-group-id={groupId}
						hidden={!shown}
					>
						{#if shown || keepsMounted(tab.content)}
							{@render content?.(tab, isFocused && shown, shown)}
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
						hidden={maximized !== null}
						aria-orientation={row ? 'vertical' : 'horizontal'}
						title="Drag to resize. Double-click to make both sides the same size"
						onpointerdown={(event) => startResize(event, path, i - 1, row)}
						ondblclick={() => onEqualizeSplit?.(path, i - 1)}
					></div>
				{/if}
				<div class="split-child" hidden={childHidden(child)} style="flex-grow: {tree.sizes[i]}">
					{@render node(child, [...path, i], above || (!row && i > 0))}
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

	/* 要件92 第4段: ドラッグの間も同じ(文字を選ばない・iframe にポインタを取られない)。 */
	.main-area.dragging :global(*) {
		user-select: none;
	}

	.main-area.dragging :global(iframe) {
		pointer-events: none;
	}

	/* (af) 最大化の間、他のグループ・その split の子・境目はレイアウトから外す(中身は描いたまま)。 */
	.group[hidden],
	.split-child[hidden],
	.group-divider[hidden] {
		display: none;
	}

	/* (al) 落とす先の印: 割る / 入る先は半透明のアクセント色の面、リストへの差し込みはアクセント色の縦の線。ポインタは取らない。 */
	.drop-indicator {
		position: absolute;
		z-index: 2;
		pointer-events: none;
		box-sizing: border-box;
		background-color: color-mix(in srgb, var(--color-accent) 18%, transparent);
		border: 1px solid var(--color-accent);
		border-radius: var(--radius-sm);
	}

	.drop-indicator.line {
		background-color: var(--color-accent);
		border: none;
		border-radius: 0;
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

	/* 境目: 見た目は 1 px の線(要件119 契約3・Issue #1091 の 2 で --color-pane-border)。掴みやすいように前後へ 2 px ずつ広げる(SideDivider と同じ形)。 */
	.group-divider {
		flex: 0 0 auto;
		position: relative;
		z-index: 1;
		height: 5px;
		margin: -2px 0;
		cursor: row-resize;
		touch-action: none;
		background-color: transparent;
		background-image: linear-gradient(var(--color-pane-border), var(--color-pane-border));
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
		background-color: var(--color-pane-border);
	}

	.group {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	/*
	 * 要件119 契約5: グループが 2 つ以上のとき、フォーカスしていないグループの中身を薄くする(濃さ= --opacity-pane-dimmed。
	 * Issue #1091 の 4: 明るいテーマ 62%・暗いテーマ 75%)。押す・選ぶ・スクロールは今のまま。
	 * グループの外に重ねる枠は下の規則で種類ごとに決める。印刷ではフォーカスしていないグループを描かない。
	 */
	.group.dimmed > .group-body > .tab-panel {
		opacity: var(--opacity-pane-dimmed);
	}

	/*
	 * グループの外に重ねる枠のうち、ターミナルの画面でない種類(ブランチのツリー・Keyboard Shortcuts・Web の枠の DOM)も同じ濃さに。ターミナル
	 * (terminal・tmux・claude-attach)は下のペインの出力を見ながら作業できるように薄くしない(起案時判断 (b))。Web のページの
	 * 本体は子の Web ビュー(HTML の上に描く別の窓)なので CSS の濃さは効かない。kept の snippet の 3 つ目の引数で薄くされているかを
	 * 渡し、WebTabView が同じ濃さをネイティブのビューに当てる(Issue #1091 の 6)。
	 */
	.kept-panel.dimmed[data-kind='branches'],
	.kept-panel.dimmed[data-kind='shortcuts'],
	.kept-panel.dimmed[data-kind='web'] {
		opacity: var(--opacity-pane-dimmed);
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
