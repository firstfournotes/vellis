<script lang="ts">
	/**
	 * ブランチのツリーのタブの中身(要件96 契約2〜6)。窓のルートのリポジトリの幹と、そこから分かれたブランチを木で出す。
	 *
	 * - 作られたとき: `branches_list`(手元)で描く → `branches_fetch` → `branches_list` で描き直す。fetch はこのときと Refresh だけ
	 *   (決まった間隔では取らない=契約4 の 1)。表に戻ったら(active 偽 → 真)`branches_list` だけ
	 * - git が無い・リポジトリでない・ssh の root は Rust の知らせを 1 行出し、fetch しない
	 * - マージ済みは既定で隠す(Show Merged で出す。記憶は localStorage)
	 * - 右クリック: buildBranchMenu / buildReleaseMenu の項目。Install は確認してから kind と tag だけを Rust に渡す(契約8 の 1)
	 * - 文言は英語(要件51)
	 * - 段階2(契約11〜13): 行の並び・列・色は純関数 layoutBranchGraph のまま。行ごとに SVG を 1 つ(同じ viewBox の幅)置き、
	 *   線と点の色は var(--color-graph-<n>) だけ。マージ済みの枝の線は stroke-dasharray。札は .branches-badge[data-badge]
	 * - ステージ3(契約15): main を取り込んだ所の幹の点の行に、その行の merges ごとに合流の線(点から上の枝の列へ入る曲線。
	 *   data-merge-from=その点の短い SHA・data-merge-to=枝の名前・色は枝の色・マージ済みの枝なら点線)
	 */
	import { onMount, untrack } from 'svelte';
	import { listen } from '@tauri-apps/api/event';
	import { invoke } from '$lib/ipc';
	import {
		formatCommitTime,
		loadShowMerged,
		saveShowMerged,
		type BranchRow,
		type BranchesListing,
		type FetchReport,
		type ReleaseMark
	} from '$lib/branches/model';
	import { gapLabel, layoutBranchGraph, type GraphRow } from '$lib/branches/graph';
	import { branchWebUrl, buildBranchMenu, buildReleaseMenu, releaseWebUrl, type BranchMenuItem } from '$lib/branches/menu';
	import {
		BRANCHES_INSTALL_PROGRESS_EVENT,
		confirmAndInstall,
		type InstallProgress,
		type InstallTarget
	} from '$lib/branches/install';

	let {
		rootUri,
		active,
		onOpenWeb
	}: {
		/** 窓のルート(ssh:// なら Rust が remote と答える)。変わったら手元の情報を読み直す。 */
		rootUri: string | null;
		/** タブが表で窓が前面。偽 → 真で手元の情報を読み直す。 */
		active: boolean;
		/** Open Pull Request / Open Branch / Open Release(Vellis の Web のタブで開く)。 */
		onOpenWeb: (url: string) => void;
	} = $props();

	function readShowMerged(): boolean {
		try {
			return loadShowMerged(localStorage);
		} catch {
			return false;
		}
	}

	// 線の列(契約11 の 4・5・契約13 の 4)。viewBox の高さは行の高さに伸ばす(preserveAspectRatio="none")。線の太さと点は
	// vector-effect="non-scaling-stroke" で画面の px のまま。点は長さほぼ 0 の線の丸い端(伸ばしても丸のまま)。
	const LANE_WIDTH = 14;
	const VIEW_HEIGHT = 100;
	const DOT_Y = 50;
	const DASH = '3 3';

	let listing = $state<BranchesListing | null>(null);
	let fetchNotice = $state<string | null>(null);
	let errorNotice = $state<string | null>(null);
	let progress = $state<string | null>(null);
	let busy = $state(false);
	let showMerged = $state(readShowMerged());

	type MenuState = { x: number; y: number; items: BranchMenuItem[]; row: BranchRow | null; mark: ReleaseMark | null };
	let menu = $state<MenuState | null>(null);
	let olderOpen = $state(false);
	let menuEl = $state<HTMLElement | null>(null);

	const graph = $derived(listing ? layoutBranchGraph(listing, showMerged) : { rows: [] as GraphRow[], laneCount: 1 });
	/** 線の列の幅(viewBox の単位=px)。全部の行で同じ。 */
	const graphWidth = $derived(Math.max(1, graph.laneCount) * LANE_WIDTH);
	const notices = $derived(
		[...(listing?.notices ?? []), fetchNotice, errorNotice].filter((n): n is string => typeof n === 'string' && n.length > 0)
	);

	function errorText(e: unknown): string {
		if (typeof e === 'string') return e;
		if (e instanceof Error) return e.message;
		return String(e);
	}

	/** 手元の情報(ネットワークは使わない)。 */
	async function list(): Promise<BranchesListing | null> {
		try {
			const next = await invoke<BranchesListing>('branches_list');
			listing = next;
			return next;
		} catch (e) {
			errorNotice = errorText(e);
			return null;
		}
	}

	function fetchable(l: BranchesListing | null): boolean {
		return l !== null && l.available && l.repository && !l.remote;
	}

	/** origin と gh から取り直してから描き直す(開いたときと Refresh だけ)。 */
	async function fetchAndList(): Promise<void> {
		busy = true;
		try {
			const report = await invoke<FetchReport>('branches_fetch');
			fetchNotice = report?.notice ?? null;
		} catch (e) {
			fetchNotice = errorText(e);
		}
		await list();
		busy = false;
	}

	async function refresh(): Promise<void> {
		if (busy) return;
		errorNotice = null;
		if (fetchable(listing)) await fetchAndList();
		else await list();
	}

	onMount(() => {
		let unlisten: (() => void) | null = null;
		let gone = false;
		listen<InstallProgress>(BRANCHES_INSTALL_PROGRESS_EVENT, (event) => {
			const text = event.payload?.message;
			if (typeof text === 'string') progress = text;
		})
			.then((off) => {
				if (gone) off();
				else unlisten = off;
			})
			.catch(() => {});
		void (async () => {
			const first = await list();
			if (fetchable(first)) await fetchAndList();
		})();
		return () => {
			gone = true;
			unlisten?.();
		};
	});

	// 表に戻ったら手元の情報だけ読み直す(fetch しない)。ルートが変わったときも同じ。
	let wasActive = untrack(() => active);
	let lastRoot = untrack(() => rootUri);
	$effect(() => {
		const nowActive = active;
		const nowRoot = rootUri;
		const back = nowActive && !wasActive;
		const moved = nowRoot !== lastRoot;
		wasActive = nowActive;
		lastRoot = nowRoot;
		if (back || moved) void list();
	});

	function toggleShowMerged(event: Event): void {
		showMerged = (event.currentTarget as HTMLInputElement).checked;
		try {
			saveShowMerged(localStorage, showMerged);
		} catch {
			// 記憶できないだけ
		}
	}

	function openRowMenu(event: MouseEvent, row: BranchRow): void {
		event.preventDefault();
		olderOpen = false;
		menu = { x: event.clientX, y: event.clientY, items: buildBranchMenu(row, listing?.gh ?? false), row, mark: null };
	}

	function openReleaseMenu(event: MouseEvent, mark: ReleaseMark): void {
		event.preventDefault();
		olderOpen = false;
		menu = { x: event.clientX, y: event.clientY, items: buildReleaseMenu(mark), row: null, mark };
	}

	function closeMenu(): void {
		menu = null;
		olderOpen = false;
	}

	function onWindowPointerDown(event: PointerEvent): void {
		if (menu && menuEl && !menuEl.contains(event.target as Node)) closeMenu();
	}

	function onWindowKeyDown(event: KeyboardEvent): void {
		if (menu && event.key === 'Escape') closeMenu();
	}

	async function install(name: string, target: InstallTarget): Promise<void> {
		errorNotice = null;
		try {
			await confirmAndInstall(name, target, (t) => invoke<string>('branches_install', { target: t }));
		} catch (e) {
			errorNotice = errorText(e);
		}
	}

	function choose(item: BranchMenuItem): void {
		if (item.id === 'install-older') {
			olderOpen = true;
			return;
		}
		const current = menu;
		closeMenu();
		if (!current) return;
		const { row, mark } = current;
		if (row) {
			if (item.id === 'install' && row.build) {
				void install(row.build.name, { kind: 'dev', tag: row.build.tag });
			} else if (item.id.startsWith('install-older:')) {
				const tag = item.id.slice('install-older:'.length);
				const build = row.olderBuilds.find((b) => b.tag === tag);
				if (build) void install(build.name, { kind: 'dev', tag: build.tag });
			} else if (item.id === 'open-pr' && row.pr) {
				onOpenWeb(row.pr.url);
			} else if (item.id === 'open-branch') {
				const url = row.webUrl ?? (listing?.repoWebUrl ? branchWebUrl(listing.repoWebUrl, row.name) : null);
				if (url) onOpenWeb(url);
			} else if (item.id === 'copy-name') {
				void navigator.clipboard?.writeText(row.name).catch(() => {});
			}
		} else if (mark) {
			if (item.id === 'install-release') {
				void install(`Vellis ${mark.tag}`, { kind: 'release', tag: mark.tag });
			} else if (item.id === 'open-release') {
				onOpenWeb(mark.webUrl ?? releaseWebUrl(mark.tag));
			}
		}
	}

	function shortSha(sha: string): string {
		return sha.slice(0, 7);
	}

	function laneX(lane: number): number {
		return lane * LANE_WIDTH + LANE_WIDTH / 2;
	}

	/** 色は var(--color-graph-<n>) だけ(色のリテラルを書かない=AC-56-3)。 */
	function graphColor(n: number): string {
		return `var(--color-graph-${n})`;
	}

	/** 上の行から fromLane で来て、この行の点(lane)で終わる線。列が違えば曲線。 */
	function endPath(fromLane: number, lane: number): string {
		const from = laneX(fromLane);
		const to = laneX(lane);
		if (from === to) return `M ${from} 0 L ${to} ${DOT_Y}`;
		const mid = DOT_Y / 2;
		return `M ${from} 0 C ${from} ${mid} ${to} ${mid} ${to} ${DOT_Y}`;
	}

	/** 合流の線: この行の幹の点(列 0)から、上の行へ続く toLane の枝の線へ入る曲線(契約15 の 3)。 */
	function mergePath(toLane: number): string {
		const from = laneX(0);
		const to = laneX(toLane);
		const mid = DOT_Y / 2;
		return `M ${from} ${DOT_Y} C ${from} ${mid} ${to} ${mid} ${to} 0`;
	}

	/** 合流の線の data-merge-from(幹の点の行の短い SHA)。 */
	function mergeFrom(g: GraphRow): string {
		return g.kind === 'trunk-tip' || g.kind === 'trunk-point' ? shortSha(g.sha) : '';
	}
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeyDown} />

<div class="branches-view">
	<div class="branches-bar">
		<span class="branches-trunk">{listing?.trunk?.name ?? ''}</span>
		<button type="button" class="branches-bar-button" data-testid="branches-refresh" disabled={busy} onclick={() => void refresh()}>
			Refresh
		</button>
		<label class="branches-show-merged">
			<input type="checkbox" data-testid="branches-show-merged" checked={showMerged} onchange={toggleShowMerged} />
			Show Merged
		</label>
	</div>

	{#if notices.length > 0}
		<div class="branches-notices">
			{#each notices as line, i (i)}
				<p class="branches-notice" data-testid="branches-notice">{line}</p>
			{/each}
		</div>
	{/if}

	{#if progress}
		<p class="branches-progress" data-testid="branches-progress">{progress}</p>
	{/if}

	{#snippet lanes(g: GraphRow)}
		<svg
			class="branches-graph"
			viewBox="0 0 {graphWidth} {VIEW_HEIGHT}"
			preserveAspectRatio="none"
			aria-hidden="true"
			style:width="{graphWidth}px"
		>
			{#each g.through as t (t.lane)}
				<line
					class="branches-graph-line"
					class:dashed={t.dashed}
					x1={laneX(t.lane)}
					y1="0"
					x2={laneX(t.lane)}
					y2={VIEW_HEIGHT}
					fill="none"
					style:stroke={graphColor(t.color)}
					stroke-dasharray={t.dashed ? DASH : undefined}
					vector-effect="non-scaling-stroke"
				/>
			{/each}
			{#each g.ends as e (e.fromLane)}
				<path
					class="branches-graph-line"
					class:dashed={e.dashed}
					d={endPath(e.fromLane, g.lane)}
					fill="none"
					style:stroke={graphColor(e.color)}
					stroke-dasharray={e.dashed ? DASH : undefined}
					vector-effect="non-scaling-stroke"
				/>
			{/each}
			{#each g.merges as m (m.branch)}
				<path
					class="branches-graph-line branches-graph-merge"
					class:dashed={m.dashed}
					d={mergePath(m.toLane)}
					fill="none"
					style:stroke={graphColor(m.color)}
					stroke-dasharray={m.dashed ? DASH : undefined}
					vector-effect="non-scaling-stroke"
					data-merge-from={mergeFrom(g)}
					data-merge-to={m.branch}
				/>
			{/each}
			{#if g.continues}
				<line
					class="branches-graph-line"
					class:dashed={g.dashed}
					x1={laneX(g.lane)}
					y1={DOT_Y}
					x2={laneX(g.lane)}
					y2={VIEW_HEIGHT}
					fill="none"
					style:stroke={graphColor(g.color)}
					stroke-dasharray={g.dashed ? DASH : undefined}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			{#if g.kind !== 'gap'}
				<line
					class="branches-graph-dot"
					class:dashed={g.dashed}
					x1={laneX(g.lane)}
					y1={DOT_Y}
					x2={laneX(g.lane)}
					y2={DOT_Y + 0.01}
					fill="none"
					style:stroke={graphColor(g.color)}
					vector-effect="non-scaling-stroke"
				/>
			{/if}
		</svg>
	{/snippet}

	{#snippet releaseBadges(tags: ReleaseMark[])}
		{#each tags as mark (mark.tag)}
			<button
				type="button"
				class="branches-badge"
				data-badge="release"
				data-testid="branches-release-{mark.tag}"
				oncontextmenu={(e) => openReleaseMenu(e, mark)}
			>{mark.tag}</button>
			{#if mark.installed}<span class="branches-badge" data-badge="installed">Installed</span>{/if}
		{/each}
	{/snippet}

	<ul class="branches-list" style:--branches-graph-width="{graphWidth}px">
		{#each graph.rows as g (g.key)}
			{#if g.kind === 'branch'}
				{@const row = g.row}
				{@const committed = formatCommitTime(row.committedAt)}
				<li
					class="branches-line branches-row"
					class:merged={row.merged}
					data-testid="branches-row-{row.name}"
					data-depth={g.depth}
					data-parent={row.parent ?? ''}
					data-lane={g.lane}
					data-color={g.color}
					oncontextmenu={(e) => openRowMenu(e, row)}
				>
					{@render lanes(g)}
					<div class="branches-row-head">
						<span class="branches-name">{row.name}</span>
						<span class="branches-ahead">+{row.ahead}</span>
						<span class="branches-behind">-{row.behind}</span>
						{#if row.pr}<span class="branches-badge" data-badge="pr">#{row.pr.number}</span>{/if}
						{#if row.build}<span class="branches-badge" data-badge="build">{row.build.name}</span>{/if}
						{#if row.build?.stale}<span class="branches-badge" data-badge="stale">older than branch</span>{/if}
						{#if row.installed}<span class="branches-badge" data-badge="installed">Installed</span>{/if}
						{#if row.merged}<span class="branches-badge" data-badge="merged">merged</span>{/if}
						{#if row.localOnly}<span class="branches-badge" data-badge="local-only">local only</span>{/if}
						{#if row.remoteOnly}<span class="branches-badge" data-badge="origin-only">origin only</span>{/if}
						{#if row.localAhead > 0 || row.localBehind > 0}
							<span class="branches-badge" data-badge="local-diff">local +{row.localAhead} -{row.localBehind}</span>
						{/if}
					</div>
					<div class="branches-row-detail">
						<span class="branches-sha">{shortSha(row.tip)}</span>
						<span class="branches-subject">{row.subject ?? ''}</span>
						{#if committed}<span class="branches-time">{committed}</span>{/if}
					</div>
				</li>
			{:else if g.kind === 'gap'}
				<li class="branches-line branches-gap" data-testid="branches-gap">
					{@render lanes(g)}
					<span class="branches-gap-label">{gapLabel(g.count)}</span>
				</li>
			{:else}
				{@const committed = formatCommitTime(g.committedAt)}
				<li
					class="branches-line branches-point"
					data-testid={g.kind === 'trunk-tip' ? 'branches-trunk-tip' : `branches-point-${g.sha}`}
					data-lane={g.lane}
					data-color={g.color}
				>
					{@render lanes(g)}
					<div class="branches-row-detail">
						{#if g.kind === 'trunk-tip'}<span class="branches-badge" data-badge="trunk">{g.trunkName}</span>{/if}
						{@render releaseBadges(g.tags)}
						<span class="branches-sha">{shortSha(g.sha)}</span>
						<span class="branches-subject">{g.subject}</span>
						{#if committed}<span class="branches-time">{committed}</span>{/if}
					</div>
				</li>
			{/if}
		{/each}
	</ul>

	{#if menu}
		<div
			class="branches-menu"
			role="menu"
			tabindex="-1"
			bind:this={menuEl}
			style:left="{menu.x}px"
			style:top="{menu.y}px"
		>
			{#each menu.items as item (item.id)}
				<div class="branches-menu-entry">
					<button
						type="button"
						class="branches-menu-item"
						role="menuitem"
						data-menu-id={item.id}
						onpointerenter={() => {
							if (item.children) olderOpen = true;
						}}
						onclick={() => choose(item)}
					>{item.label}</button>
					{#if item.children && olderOpen}
						<div class="branches-menu branches-submenu" role="menu">
							{#each item.children as child (child.id)}
								<button
									type="button"
									class="branches-menu-item"
									role="menuitem"
									data-menu-id={child.id}
									onclick={() => choose(child)}
								>{child.label}</button>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</div>
	{/if}
</div>

<style>
	.branches-view {
		position: relative;
		flex: 1;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
		background-color: var(--color-bg-base);
		font-size: var(--text-md);
		color: var(--color-text-secondary);
	}

	.branches-bar {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-1) var(--space-2);
		border-bottom: 1px solid var(--color-border);
	}

	.branches-trunk {
		font-weight: 600;
		color: var(--color-text-primary);
	}

	.branches-bar-button {
		height: 22px;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		cursor: pointer;
	}

	.branches-bar-button:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.branches-bar-button:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.branches-show-merged {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-left: auto;
		font-size: var(--text-sm);
	}

	.branches-notices {
		padding: var(--space-1) var(--space-2);
	}

	.branches-notice,
	.branches-progress {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.branches-progress {
		padding: 0 var(--space-2) var(--space-1);
	}

	.branches-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		margin: 0;
		padding: var(--space-1) 0;
		list-style: none;
	}

	/* 1 行=左に線の列(行ごとの SVG・行の高さに伸ばす)+中身 */
	.branches-line {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 2px;
		min-height: 22px;
		padding-block: var(--space-1);
		padding-inline-start: calc(var(--space-1) + var(--branches-graph-width) + var(--space-2));
		padding-inline-end: var(--space-2);
	}

	.branches-graph {
		position: absolute;
		top: 0;
		left: var(--space-1);
		height: 100%;
		overflow: visible;
		pointer-events: none;
	}

	.branches-graph-line {
		stroke-width: 2;
	}

	.branches-graph-dot {
		stroke-width: 8;
		stroke-linecap: round;
	}

	.branches-graph-line.dashed,
	.branches-graph-dot.dashed {
		opacity: 0.5;
	}

	.branches-row {
		border-radius: var(--radius-sm);
	}

	.branches-row:hover {
		background-color: var(--color-bg-hover);
	}

	.branches-row.merged,
	.branches-row.merged .branches-name {
		color: var(--color-text-muted);
	}

	.branches-gap {
		padding-block: 0;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.branches-row-head,
	.branches-row-detail {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-2);
	}

	.branches-row-detail {
		font-size: var(--text-sm);
	}

	.branches-name {
		color: var(--color-text-primary);
	}

	.branches-ahead {
		color: var(--color-success);
	}

	.branches-behind {
		color: var(--color-danger);
	}

	.branches-sha,
	.branches-time {
		color: var(--color-text-muted);
	}

	.branches-sha {
		font-family: var(--font-mono);
	}

	.branches-subject {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	/* 札(契約12 の 3): 今のトークンだけ。角丸の小さな札 */
	.branches-badge {
		display: inline-flex;
		align-items: center;
		padding: 0 var(--space-1);
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		font: inherit;
		font-size: var(--text-sm);
		line-height: 1.4;
		white-space: nowrap;
		cursor: default;
	}

	.branches-badge[data-badge='pr'] {
		background-color: var(--color-accent-soft);
		color: var(--color-accent-text);
	}

	.branches-badge[data-badge='installed'] {
		background-color: var(--color-success-soft);
		color: var(--color-success);
	}

	.branches-badge[data-badge='stale'] {
		background-color: var(--color-warning-soft);
		color: var(--color-warning);
	}

	.branches-badge[data-badge='build'],
	.branches-badge[data-badge='release'],
	.branches-badge[data-badge='trunk'] {
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
		border-color: var(--color-border);
	}

	.branches-badge[data-badge='merged'],
	.branches-badge[data-badge='local-only'],
	.branches-badge[data-badge='origin-only'],
	.branches-badge[data-badge='local-diff'] {
		background-color: var(--color-bg-raised);
		color: var(--color-text-secondary);
	}

	.branches-menu {
		position: fixed;
		z-index: 1000;
		display: flex;
		flex-direction: column;
		min-width: 200px;
		padding: var(--space-1);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-md);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
	}

	.branches-submenu {
		position: static;
		box-shadow: none;
		margin-inline-start: var(--space-2);
	}

	.branches-menu-entry {
		display: flex;
		flex-direction: column;
	}

	.branches-menu-item {
		padding: 2px var(--space-2);
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-primary);
		font: inherit;
		text-align: start;
		cursor: default;
	}

	.branches-menu-item:hover {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}
</style>
