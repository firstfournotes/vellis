<script lang="ts">
	/**
	 * Recent Files の区画(要件#64 契約6〜10)。要件92 第1段から RECENT FILES パネルの中身になった(要件92 契約3・5)。
	 *
	 * - 見出し行・開閉・高さ・つかみ所はパネルの持ち場(`src/components/layout/Sidebar.svelte`)で、開閉と高さの保存は
	 *   配置の保存(`$lib/layout/persist`)。ここは一覧と行のクリックと読み直しだけを持ち、保存値に触れない
	 * - Clear はパネルの見出しの操作としてページが置き、ここの `clear()` を呼ぶ
	 * - 一覧は Rust の `list_recent_files`(今の root 配下・新しい順・最大 10 件)。読むのは描かれたとき・root / 今の
	 *   文書が変わったとき・開くのに失敗したとき・`clear()` の後・ページの `refresh()` / `reveal()`。畳んだパネルでは
	 *   部品が描かれないので読まない(契約10)
	 * - 行のクリック=この窓の今のタブで開く(`openForDisplay` → `workspace.openDocument(…, 'replace')` → `onOpened`)。
	 *   Command + クリック=新しいタブ(同じ列を 'new-tab' で)・Option + クリック=右隣のグループ('side')・Shift + クリック=
	 *   新しい窓(ツリーと同じ線引き。Shift > Option > Command)。
	 *   要件92 契約8: 今のタブの未保存の編集は失われない(未保存なら置き換えず新しいタブ)ので、未保存確認は聞かない
	 * - 要件#63: 区画は Explorer の領域(`data-zoom-region="explorer"`)に属し、一覧にツリーと同じ倍率を当てる
	 * - 文言は英語(要件#51)
	 */
	import { tick, untrack } from 'svelte';
	import { invoke } from '$lib/ipc';
	import { openInNewWindowFailedMessage } from '$lib/open-in-new-window';
	import { openForDisplay } from '$lib/open-document';
	import { DEFAULT_ZOOM } from '$lib/zoom';
	import {
		RECENT_FILES_EMPTY_MESSAGE,
		RECENT_FILES_TITLE,
		clearRecentFiles,
		loadRecentFiles,
		recentFileLabel,
		recentFileOpenFailedMessage
	} from '$lib/recent-files';
	import type { DocumentPayload } from '../stores/window-state.svelte';
	import { workspace } from '../stores/workspace.svelte';
	import { contextMenu } from '../stores/context-menu.svelte';

	let {
		rootUri,
		currentUri,
		explorerZoom = DEFAULT_ZOOM,
		onOpened
	}: {
		/** 今の窓の root(末尾 `/` 無し)。一覧はこの配下だけ。 */
		rootUri: string;
		/** 今開いている文書の URI(選択色と、読み直しの合図)。 */
		currentUri: string | null;
		/** ツリーの倍率(%・要件#63)。一覧にだけ CSS `zoom` で当てる。 */
		explorerZoom?: number;
		/** この窓で文書を開いた**後**に呼ぶ(ページがツリーのその行を見せる)。 */
		onOpened: (uri: string) => void;
	} = $props();

	/** Rust から読んだ一覧(新しい順・最大 10 件)。 */
	let items = $state.raw<string[]>([]);
	/** 一度でも読み終えたか。読み終える前に「No recent files」をちらつかせない。 */
	let loaded = $state(false);

	/** 読み直しの合図(clear() の後・開くのに失敗した後・refresh() / reveal())。 */
	let reloadNonce = $state(0);

	/**
	 * 読み直しの合図に使う値。派生にしておくと、同じ文書の中身の差し替え(外部変更の
	 * 反映)のように URI が変わらない更新では読み直さない。
	 */
	let watchedRoot = $derived(rootUri);
	let watchedCurrent = $derived(currentUri);

	/** 最後に出した読み込みの札。古い応答(root の切り替え中など)は捨てる。 */
	let loadToken = 0;
	/** 最後に出した読み込み(Go メニューが読み終わりを待ってからフォーカスするため)。 */
	let pendingLoad: Promise<void> = Promise.resolve();

	/** `items` がどの root の一覧か。root が変わったら、読み終えるまで前の root の行を出さない。 */
	let itemsRoot: string | null = null;

	function reload(): Promise<void> {
		const token = ++loadToken;
		const root = rootUri;
		if (itemsRoot !== root) {
			items = [];
			loaded = false;
		}
		pendingLoad = loadRecentFiles(root).then((uris) => {
			if (token !== loadToken) return;
			items = uris;
			itemsRoot = root;
			loaded = true;
		});
		return pendingLoad;
	}

	// 描かれている間は、root・今の文書・読み直しの合図のたびに読む(契約10)。
	$effect(() => {
		void watchedRoot;
		void watchedCurrent;
		void reloadNonce;
		untrack(() => void reload());
	});

	let sectionEl: HTMLElement | undefined = $state();

	/**
	 * Go メニュー「Recent Files」(Command + Shift + R)の受け口(契約5)。一覧を読み直し、先頭の行へフォーカスを移す。
	 * パネルを出して畳みを解くのはページ(要件92 契約5)。0 件ならフォーカスは移さない。
	 */
	export async function reveal(): Promise<void> {
		reloadNonce += 1;
		// 読み直しは上の effect が出す。出たのを待ってから、読み終わりを待つ。
		await tick();
		await pendingLoad;
		await tick();
		sectionEl?.querySelector<HTMLButtonElement>('.recent-files-row')?.focus();
	}

	/**
	 * 一覧を読み直す合図(追補f 契約5)。画像・PDF・動画・音声・3D は、ビューアが表示できた
	 * あとに記録されるので、今の文書が変わった時点の読み直しではまだ載っていない。ページが
	 * 記録の後にこれを呼ぶ。
	 */
	export function refresh(): void {
		reloadNonce += 1;
	}

	/** 消去(契約9)。パネルの見出しの Clear が呼ぶ。失敗しても外へ投げず、一覧を読み直す。 */
	export async function clear(): Promise<void> {
		try {
			await clearRecentFiles(rootUri);
		} catch (err) {
			console.warn('clear_recent_files failed:', err);
		}
		items = [];
		reloadNonce += 1;
	}

	// --- 行のクリック(契約7・8) --------------------------------------------------------

	async function openRow(event: MouseEvent, uri: string) {
		// Shift + クリック=新しい窓(ツリーと同じ `new_window { path, root }`)。Command が一緒でも Shift が勝つ。
		if (event.shiftKey) {
			try {
				await invoke('new_window', { path: uri, root: rootUri });
			} catch (err) {
				alert(openInNewWindowFailedMessage(err));
			}
			return;
		}
		let opened: DocumentPayload;
		try {
			opened = await openForDisplay(uri);
		} catch (err) {
			// 「見つからない」なら Rust が記録から除いている(契約8)。読み直して消えた行を落とす。
			alert(recentFileOpenFailedMessage(err));
			reloadNonce += 1;
			return;
		}
		// 要件92 契約8 の 1・2・3: クリックは今のタブを置き換える(未保存なら新しいタブ)・Command + クリックは新しいタブ・
		// Option + クリックは右隣のグループ(無ければ右へ分割。Command より Option が勝つ)。
		workspace.openDocument(opened, event.altKey ? 'side' : event.metaKey ? 'new-tab' : 'replace');
		onOpened(uri);
	}

	/**
	 * 行の右クリック(要件92 追補b 契約 1・#897)= Open in New Tab・Open in New Window。メニューは窓に 1 つでページ側が描く
	 * (#888)。Open in New Window の root は今の窓の root(Shift + クリックと同じ)。
	 */
	function handleRowContextMenu(event: MouseEvent, uri: string) {
		event.preventDefault();
		contextMenu.openRecentFileAt(uri, rootUri, event.clientX, event.clientY);
	}
</script>

<!-- data-zoom-region=要件#63 契約3の領域の目印(区画はツリーと同じ Explorer の領域)。 -->
<section
	class="recent-files"
	data-testid="recent-files"
	data-zoom-region="explorer"
	aria-label={RECENT_FILES_TITLE}
	bind:this={sectionEl}
>
	<!-- 等倍では宣言を出さない(Explorer の nav.explorer-list と同じ流儀)。 -->
	<div
		class="recent-files-list"
		data-testid="recent-files-list"
		style:zoom={explorerZoom === DEFAULT_ZOOM ? null : `${explorerZoom}%`}
	>
		{#each items as uri (uri)}
			{@const label = recentFileLabel(uri, rootUri)}
			<button
				class="recent-files-row"
				class:active={uri === currentUri}
				data-testid="recent-files-row"
				data-uri={uri}
				title={uri}
				aria-current={uri === currentUri ? 'true' : undefined}
				onclick={(event) => void openRow(event, uri)}
				oncontextmenu={(event) => handleRowContextMenu(event, uri)}
			>
				<span class="recent-files-row-name" data-testid="recent-files-row-name">{label.name}</span>
				<span class="recent-files-row-folder" data-testid="recent-files-row-folder"
					>{label.folder}</span
				>
			</button>
		{:else}
			{#if loaded}
				<div class="recent-files-empty" data-testid="recent-files-empty">
					{RECENT_FILES_EMPTY_MESSAGE}
				</div>
			{/if}
		{/each}
	</div>
</section>

<style>
	/*
	 * 区画の外形。高さはパネル(Sidebar)の中身の残り全部(要件92 契約5)。見た目は Explorer の `aside.explorer` に揃える。
	 */
	.recent-files {
		flex: 1;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background-color: var(--color-bg-base);
	}

	/*
	 * 上下 4px の余白。左右の 6px は行の角丸の選択色を区画の縁から離すため。
	 */
	.recent-files-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 6px;
	}

	/*
	 * 1 行の高さは `SECTION_ROW_HEIGHT`(24px)。ツリーの行と同じ見た目の選択色とホバー
	 * (要件#56 契約 4= ホバー `--color-bg-hover`・選択 `--color-accent-soft`・角丸)。
	 */
	.recent-files-row {
		display: flex;
		align-items: baseline;
		gap: 6px;
		box-sizing: border-box;
		width: 100%;
		height: 24px;
		padding: 4px 8px 4px 18px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		font-size: var(--text-md);
		line-height: 16px;
		text-align: left;
		cursor: pointer;
		white-space: nowrap;
		overflow: hidden;
		transition: background-color var(--duration-fast) var(--ease-out);
	}

	.recent-files-row:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.recent-files-row.active {
		background-color: var(--color-accent-soft);
		color: var(--color-text-primary);
	}

	/* 一覧はスクロールで切れるので、リングは行の内側に描く。 */
	.recent-files-row:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.recent-files-row-name {
		flex-shrink: 0;
		max-width: 100%;
		font-weight: 500;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.recent-files-row-folder {
		min-width: 0;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.recent-files-empty {
		padding: 4px 8px 4px 18px;
		font-size: var(--text-sm);
		font-style: italic;
		color: var(--color-text-muted);
	}
</style>
