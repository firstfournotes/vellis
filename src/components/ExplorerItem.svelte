<script lang="ts">
	import { untrack } from 'svelte';
	import { invoke } from '$lib/ipc';
	import { windowState, type Entry } from '../stores/window-state.svelte';
	import { contextMenu } from '../stores/context-menu.svelte';
	import { afterRelease, dragSession, trackPress } from '../stores/drag.svelte';
	import ExplorerItem from './ExplorerItem.svelte';
	import Icon from './Icon.svelte';

	let {
		entry,
		depth = 0,
		selectedUri,
		onFileClick,
		dropTargetUri = null
	}: {
		entry: Entry;
		depth?: number;
		selectedUri: string | undefined;
		onFileClick: (e: MouseEvent, entry: Entry) => void;
		/** 要件121 契約2: the folder an OS drag over the Explorer would send to (this row is marked when it is the one). */
		dropTargetUri?: string | null;
	} = $props();

	let loading = $state(false);
	let loadError = $state<string | null>(null);

	/**
	 * 子はウインドウ状態が持つ(要件#18)。`directory_changed` が届いたときに
	 * ツリーの外から差し替えられる必要があるため。ここは映すだけ。
	 */
	const children = $derived(windowState.childEntries[entry.uri] ?? null);

	const isDir = $derived(entry.kind === 'dir');
	/**
	 * 開閉の状態はウインドウ状態が持つ(要件#10)。ここは映すだけなので、
	 * reload スナップショットからの復元も「集合に URI が入る」だけで届く。
	 */
	const expanded = $derived(isDir && windowState.isExpanded(entry.uri));
	const active = $derived(entry.uri === selectedUri);
	/** 開閉の目印(要件#56 契約 5= SVG の chev-d / chev-r)。ファイルの行は空けておく。 */
	const caret = $derived(isDir ? (expanded ? 'chev-d' : 'chev-r') : null);
	const icon = $derived(isDir ? '\u{1F4C1}' : '\u{1F4C4}');
	/**
	 * シンボリックリンクの行だけに付けるツールチップ(要件#70 契約5)。行の
	 * `<button>` の `title` は URI のまま(Go to の行送りが URI で行を引く)なので、
	 * アイコンと名前の span に付けて、その上ではこちらが勝つようにする。
	 */
	const linkTitle = $derived.by(() => {
		const link = entry.link;
		if (!link) return undefined;
		const label = link.broken ? 'Broken symbolic link' : 'Symbolic link';
		return `${entry.uri}\n${link.target === undefined ? label : `${label} \u2192 ${link.target}`}`;
	});

	/**
	 * 子の読み込みと監視は「開いている」ことに紐付ける。クリックで開いたときも、
	 * 復元で最初から開いた状態で現れたときも同じ経路を通る。
	 *
	 * 開いている間だけ backend にディレクトリ監視を持たせる(要件#18)。折りたたみ・
	 * 親の折りたたみ・ノードの消滅はどれもこの effect の後始末に集まるので、
	 * 解除の呼び忘れが起きる場所が1つしかない。開くたびに読み直すのは、閉じている
	 * 間の変更は届かない(監視が無い)ため — 開いている間の更新は
	 * `directory_changed` の担当。
	 */
	$effect(() => {
		if (!expanded) return;
		const uri = entry.uri;
		void subscribeDir(uri);
		// 読むのは expanded だけにする。childEntries / loading を追跡すると
		// 自分の書き込みで再実行され続ける。
		untrack(() => {
			if (!loading) void loadChildren();
		});
		return () => {
			void invoke('unsubscribe_dir', { uri });
		};
	});

	/**
	 * 監視の登録は失敗しても展開自体は成立させる(自動反映が付かないだけ)。
	 * ssh リモートは対象外で、backend 側が no-op で受ける(要件#18 ⑤)。
	 */
	async function subscribeDir(uri: string) {
		try {
			await invoke('subscribe_dir', { uri });
		} catch (err) {
			console.warn(`subscribe_dir failed for ${uri}:`, err);
		}
	}

	async function loadChildren() {
		loading = true;
		loadError = null;
		try {
			windowState.setChildEntries(entry.uri, await invoke<Entry[]>('list_dir', { uri: entry.uri }));
		} catch (err) {
			loadError = String(err);
			windowState.setChildEntries(entry.uri, []);
		} finally {
			loading = false;
		}
	}

	/**
	 * 要件92 第4段 (ah)(ak)(am): 行を左ボタンで押して 3px 動かすと、その行(ファイル・フォルダ)を掴んだドラッグのセッションを
	 * 始める(落とす先=中央領域。受けるのは MainArea)。3px 未満で離せばクリックのまま(開く・開閉)。リンク切れは開けないので掴まない。
	 */
	let stopPress: (() => void) | null = null;
	/** ドラッグにした押しの後のクリックは開かない。 */
	let dragged = false;

	function handlePointerDown(e: PointerEvent) {
		dragged = false;
		stopPress?.();
		stopPress = null;
		if (e.button !== 0 || entry.link?.broken) return;
		const el = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
		const pointerId = e.pointerId;
		stopPress = trackPress(e, () => {
			stopPress = null;
			dragged = true;
			// click が来なかったときも印を残さない(次のキーの Enter を飲まない=照合 P3-4 と同じ)。
			afterRelease(() => (dragged = false));
			try {
				el?.setPointerCapture?.(pointerId);
			} catch {
				// 捕まえられなくても、窓の中で離せば届く。
			}
			dragSession.start({ kind: 'tree', uri: entry.uri, entryKind: isDir ? 'dir' : 'file' });
		});
	}

	$effect(() => () => stopPress?.());

	function handleClick(e: MouseEvent) {
		if (dragged) {
			dragged = false;
			return;
		}
		if (isDir) {
			windowState.toggleExpanded(entry.uri);
		} else {
			onFileClick(e, entry);
		}
	}

	/**
	 * ツリーの行の上では webview 既定のメニューを自前のものに差し替える(要件#19)。
	 * 他の領域の既定挙動には触らない。開き直しがそのまま前のメニューを閉じる。
	 * 今の窓で開いている文書の URI を渡す — その行のときだけ Reload File が有効(要件#80 契約 9)。
	 */
	function handleContextMenu(e: MouseEvent) {
		e.preventDefault();
		contextMenu.openAt(entry, e.clientX, e.clientY, windowState.currentDocument?.uri);
	}
</script>

<button
	class="explorer-item"
	class:active
	class:is-dir={isDir}
	class:is-link={entry.link !== undefined}
	class:is-broken-link={entry.link?.broken === true}
	class:drop-target={dropTargetUri === entry.uri}
	style="padding-left: {8 + depth * 14}px"
	onclick={handleClick}
	onpointerdown={handlePointerDown}
	oncontextmenu={handleContextMenu}
	title={entry.uri}
>
	<span class="caret">{#if caret}<Icon name={caret} size={14} />{/if}</span>
	<span class="icon" title={linkTitle}>{icon}{#if entry.link}<svg class="link-badge" viewBox="0 0 10 10" aria-hidden="true"><rect class="link-badge-bg" x="0.5" y="0.5" width="9" height="9" rx="2" /><path d="M3 8V6a2.5 2.5 0 0 1 2.5-2.5H8M6 1.5l2 2-2 2" /></svg>{/if}</span>
	<span class="name" title={linkTitle}>{entry.name}</span>
</button>

{#if isDir && expanded}
	{#if loading && !children}
		<div class="tree-note" style="padding-left: {8 + (depth + 1) * 14}px">Loading…</div>
	{:else if loadError}
		<div class="tree-note error" style="padding-left: {8 + (depth + 1) * 14}px">{loadError}</div>
	{:else if children && children.length === 0}
		<div class="tree-note empty" style="padding-left: {8 + (depth + 1) * 14}px">(empty)</div>
	{:else if children}
		{#each children as child (child.uri)}
			<ExplorerItem
				entry={child}
				depth={depth + 1}
				{selectedUri}
				{onFileClick}
				{dropTargetUri}
			/>
		{/each}
	{/if}
{/if}

<style>
	/*
	 * ツリーの行(モックの `.row`= 24px・角丸・地の文字は secondary)。ホバーは
	 * `--color-bg-hover`、選択は `--color-accent-soft`(要件#56 契約 4)。
	 */
	.explorer-item {
		display: flex;
		align-items: center;
		gap: 4px;
		box-sizing: border-box;
		width: 100%;
		height: 24px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		font-size: var(--text-md);
		text-align: left;
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		transition: background-color var(--duration-fast) var(--ease-out);
	}

	.explorer-item:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.explorer-item.active {
		background-color: var(--color-accent-soft);
		color: var(--color-text-primary);
		font-weight: 500;
	}

	/* 要件121 契約2: OS からのドラッグの行き先のフォルダの行(トークンだけ。枠は行の内側に描く)。 */
	.explorer-item.drop-target {
		background-color: var(--color-accent-soft);
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}

	/* ツリーはスクロールで切れるので、リングは行の内側に描く。 */
	.explorer-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.caret {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 14px;
		height: 14px;
		color: var(--color-text-muted);
		flex-shrink: 0;
	}

	.icon {
		flex-shrink: 0;
		font-size: 14px;
	}

	.name {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.is-dir .name {
		font-weight: 500;
	}

	/* 要件#70: アイコンの左下に重ねる曲がった矢印(Finder のエイリアスと同じ置き方)。
	   .icon の枠の中に置くので、行の overflow: hidden で切れない */
	.is-link .icon {
		position: relative;
	}

	.link-badge {
		position: absolute;
		left: 0;
		bottom: 0;
		width: 9px;
		height: 9px;
		color: var(--color-text-primary);
		fill: none;
		stroke: currentColor;
		stroke-width: 1.4;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.link-badge-bg {
		fill: var(--color-bg-primary);
		stroke-width: 0.8;
	}

	/* リンク切れは名前と矢印を薄くする(要件#70 契約6) */
	.is-broken-link .name {
		color: var(--color-text-muted);
	}

	/* 印は muted だと縁と行の背景の比が 3:1 を下回るので、一段濃い secondary で描く
	   (要件#70 追補a。普通のリンクの印=primary よりは薄いまま) */
	.is-broken-link .link-badge {
		color: var(--color-text-secondary);
	}

	.tree-note {
		font-size: 12px;
		color: var(--color-text-muted);
		padding-top: 2px;
		padding-bottom: 2px;
		font-style: italic;
	}

	.tree-note.error {
		color: var(--color-danger);
		font-style: normal;
	}
</style>
