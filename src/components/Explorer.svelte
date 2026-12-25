<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { invoke } from '$lib/ipc';
	import { featureFlags } from '$lib/flags.svelte';
	import {
		GATE_EXPLORER_DROP_HOOK,
		folderNameOf,
		readDroppedTree,
		resolveDropTarget,
		uploadDroppedToRemote,
		windowUploadQueue,
		type ConflictAnswer,
		type DroppedTree,
		type UploadConflict,
		type UploadUi
	} from '$lib/explorer-drop';
	import { detectFileType } from '$lib/file-type';
	import { openFileFailedMessage, openForDisplay } from '$lib/open-document';
	import { openInNewWindowFailedMessage } from '$lib/open-in-new-window';
	import { openFolderFailedMessage } from '$lib/root-picker';
	import { DEFAULT_PANE_WIDTH } from '$lib/pane-resize';
	import { DEFAULT_ZOOM } from '$lib/zoom';
	import { parentUri } from '$lib/uri';
	import { createFolderReloader } from '$lib/reload-file';
	import type { NewWindowAction } from '$lib/context-menu';
	import { windowState, type DocumentPayload, type Entry } from '../stores/window-state.svelte';
	import { workspace } from '../stores/workspace.svelte';
	import type { OpenHow } from '$lib/layout/tabs';
	import { contextMenu } from '../stores/context-menu.svelte';
	import { windowUploadStatus } from '../stores/explorer-upload.svelte';
	import ExplorerItem from './ExplorerItem.svelte';
	import ExplorerUploadBar from './ExplorerUploadBar.svelte';
	import ExplorerUploadDialog from './ExplorerUploadDialog.svelte';

	type RootPayload = {
		root_uri: string;
		entries: Entry[];
		document_retained: boolean;
	};

	let {
		root,
		entries,
		selectedUri,
		width = DEFAULT_PANE_WIDTH,
		explorerZoom = DEFAULT_ZOOM
	}: {
		root: string;
		entries: Entry[];
		selectedUri: string | undefined;
		/**
		 * ペイン幅(px・要件#9)。値の妥当性(下限200・ウインドウ幅50%の上限)は
		 * `$lib/pane-resize` が持ち、ここは受け取った幅を反映するだけ。
		 */
		width?: number;
		/**
		 * ツリーの倍率(%・要件#63 契約1)。`nav.explorer-list` にだけ CSS `zoom` で当てる
		 * (ペイン幅は動かさない)。判別と保存は `$lib/zoom-target` の持ち場。
		 */
		explorerZoom?: number;
		/**
		 * 以下の 3 つ(onDuplicateWindow / onOpenInNewWindow / onReloadFile)は、右クリックのメニュー(ContextMenu)が
		 * Explorer の中にあった頃の受け口。#888 でメニューはページ側に 1 つになり、ページが ContextMenu へ直接渡す。
		 * 呼び手の形を変えないよう受け取りだけ残す(ここでは使わない)。
		 *
		 * 「ウィンドウを複製」(要件#34)。
		 */
		onDuplicateWindow: () => void;
		/** 「Open in New Window」(要件#59)。 */
		onOpenInNewWindow: (plan: NewWindowAction) => void;
		/**
		 * もとは見出し行の検索ボタン(要件#55 追補c)の受け口。要件92 #889 (an) でボタンはパネルの見出し(ページの actions)へ
		 * 移り、ページが直接 `handleMenuFindInFolder` を呼ぶ。呼び手の形を変えないよう受け取りだけ残す(ここでは使わない)。
		 */
		onFindInFolder?: () => void;
		/** 右クリックの Reload File(要件#80 契約 8・9)。省略可。 */
		onReloadFile?: (uri: string | null) => void;
	} = $props();

	// 親フォルダの導出は `$lib/uri` の共有実装(要件#59 起案時判断 (f))。
	// 「↑」ボタンとコンテキストメニューの Open in New Window が同じ規則を使う。
	let parent = $derived(parentUri(root));

	/**
	 * 「↑」Go to Parent Folder。ボタンはパネルの見出し「EXPLORER」の右端(ページの actions)にあり(要件92 #889 (an))、
	 * ページが `bind:this` で受けて呼ぶ(#888 の `openInNewTab` / `reloadFolder` と同じ形)。親が無ければ何もしない。
	 */
	export async function goUp() {
		if (!parent) return;
		// 要件92 契約18: root を上げてもタブは閉じず、未保存の編集もそのまま持ち越す(タブは URI で持つので、root の外でも
		// 表示・保存できる)。だから未保存の確認は聞かない。
		let res: RootPayload;
		try {
			res = await invoke<RootPayload>('set_root', { uri: parent });
		} catch (err) {
			// 要件#71 契約3: 開けなかったら知らせて、root はそのまま。
			alert(openFolderFailedMessage(err));
			return;
		}
		windowState.applyRoot(res.root_uri, res.entries, res.document_retained);
	}

	/**
	 * ファイルをこの窓の中央領域のタブで開く(要件92 契約8 の 1・2)。開いてから `workspace.openDocument` に渡す:
	 * 'replace'(クリック)は今のタブを置き換える(未保存なら置き換えず新しいタブ)・'new-tab'(Command + クリック・右クリックの
	 * Open in New Tab)は今のタブの右隣に新しいタブ。どちらも今のタブの未保存の編集は失われないので、確認は聞かない。
	 */
	async function openInTab(uri: string, how: OpenHow) {
		let doc: DocumentPayload;
		try {
			// ラスタ画像だけは `open_document` を通らない(要件#16 ⑦)。Rust は開けたら窓の文書の集合に足す(AC-92-19)。
			doc = await openForDisplay(uri);
		} catch (err) {
			// 要件#71 契約2: 知らせて、表示中の文書とツリーの選択は前のまま。
			alert(openFileFailedMessage(err));
			return;
		}
		workspace.openDocument(doc, how);
	}

	/**
	 * 右クリックの Open in New Tab(要件92 契約8 の 2)。右クリックのメニューはページ側にある(#888)ので、ページが
	 * `bind:this` で受けて呼べるよう export する。
	 */
	export async function openInNewTab(path: string) {
		await openInTab(path, 'new-tab');
	}

	async function handleFileClick(e: MouseEvent, entry: Entry) {
		// 要件#2: バイナリは表示対象外。エラーにはせず、開かないだけにする。
		// 画像(要件#16)・動画(要件#28)はここを通る — どちらも binary ではない。
		if (detectFileType(entry.uri) === 'binary') return;
		// 要件#70 契約6: リンク切れは開けないので、修飾キーによらず何もしない
		// (alert も出さず、表示中の文書と選択はそのまま)。
		if (entry.link?.broken) return;
		if (e.shiftKey) {
			// 要件92 契約8 の 4: Shift + クリックは今どおり新しい窓(Command が一緒でも Shift が勝つ)。この窓のタブは動かない。
			try {
				await invoke('new_window', { path: entry.uri, root });
			} catch (err) {
				// 要件#71 契約4
				alert(openInNewWindowFailedMessage(err));
			}
			return;
		}
		// 要件92 契約8 の 1・2・3: クリックは今のタブを置き換える・Command + クリックは新しいタブ・Option + クリックは右隣の
		// グループ(無ければ右へ分割)。Option と Command が一緒なら Option が勝つ。
		await openInTab(entry.uri, e.altKey ? 'side' : e.metaKey ? 'new-tab' : 'replace');
	}

	/**
	 * 右クリックの Reload Folder(要件#80 契約 14・15)。フォルダの行はそのフォルダとその下の
	 * 展開中のフォルダ、空白(null)は root と展開中のフォルダを `list_dir` で読み直し、
	 * 監視の `directory_changed` と同じ当て方で当てる(展開の状態は保つ)。畳んである行は
	 * 開くだけ(読むのは ExplorerItem の展開の effect)。失敗は 1 回だけ知らせる。
	 * 窓に 1 つ=最中の重ね押しは実行列が捨てる。
	 */
	const folderReloader = createFolderReloader({
		root: () => windowState.root,
		expandedDirs: () => windowState.expandedDirs,
		isExpanded: (uri) => windowState.isExpanded(uri),
		expand: (uri) => windowState.toggleExpanded(uri),
		listDir: (uri) => invoke<Entry[]>('list_dir', { uri }),
		apply: (uri, entries) => windowState.applyDirectoryEvent(uri, entries),
		notify: (message) => alert(message)
	});

	/**
	 * 右クリックの Reload Folder の受け口(#888)。メニューを描く部品はページ側にあり、ページが `bind:this` で受けて
	 * ContextMenu の `onReloadFolder` から呼ぶ。実行列(folderReloader)は窓に 1 つのまま、ここが持つ。
	 */
	export function reloadFolder(uri: string | null) {
		void folderReloader.reload(uri);
	}

	/**
	 * ツリーの空白部分の右クリック(要件#34③)。アイテムを指していないので、
	 * 出すのは窓に効く項目だけのメニュー。
	 *
	 * アイテムの上で押したときは ExplorerItem 側が先に受けて `preventDefault` する
	 * ので、バブリングでここまで来ても割り込まない(既存のアイテムメニューが優先)。
	 */
	function handlePaneContextMenu(e: MouseEvent) {
		if (e.defaultPrevented) return;
		e.preventDefault();
		contextMenu.openTreePaneAt(e.clientX, e.clientY);
	}

	// -----------------------------------------------------------------------
	// 要件121: OS から落としたファイル・フォルダを、ssh の root の窓だけ、リモートのそのフォルダへ送る
	// -----------------------------------------------------------------------

	/** 閉じたフォルダの行の上でこれだけ止まると開く(契約2)。 */
	const HOVER_OPEN_MS = 800;
	/** 行き先を持たない dragleave(relatedTarget が null)のあと、次の dragover を待つ時間。 */
	const LEAVE_GRACE_MS = 100;

	const isSshRoot = $derived(root.startsWith('ssh://'));
	let listEl = $state<HTMLElement | null>(null);
	/** ドラッグ中の行き先のフォルダ(root なら一覧全体に印)。 */
	let dropTarget = $state<string | null>(null);
	let hoverRow: string | null = null;
	let hoverTimer: ReturnType<typeof setTimeout> | null = null;
	let leaveTimer: ReturnType<typeof setTimeout> | null = null;

	function carriesFiles(e: DragEvent): boolean {
		const types = e.dataTransfer?.types;
		return types ? Array.from(types).includes('Files') : false;
	}

	/** 事象の下の行(ExplorerItem の button。title = URI)。空き場所なら null。 */
	function rowAt(target: EventTarget | null): { uri: string; kind: 'dir' | 'file' } | null {
		const el = target instanceof Element ? target.closest('button.explorer-item') : null;
		if (!(el instanceof HTMLElement) || !el.title) return null;
		return { uri: el.title, kind: el.classList.contains('is-dir') ? 'dir' : 'file' };
	}

	function cancelHoverOpen() {
		if (hoverTimer) clearTimeout(hoverTimer);
		hoverTimer = null;
		hoverRow = null;
	}

	function cancelLeave() {
		if (leaveTimer) clearTimeout(leaveTimer);
		leaveTimer = null;
	}

	function clearDrag() {
		dropTarget = null;
		cancelHoverOpen();
		cancelLeave();
	}

	/** 閉じたフォルダの行の上なら 0.8 秒の時計を回す(同じ行の上の dragover では数え直さない)。 */
	function armHoverOpen(row: { uri: string; kind: 'dir' | 'file' } | null) {
		if (!row || row.kind !== 'dir' || windowState.isExpanded(row.uri)) {
			cancelHoverOpen();
			return;
		}
		if (hoverRow === row.uri && hoverTimer) return;
		cancelHoverOpen();
		const uri = row.uri;
		hoverRow = uri;
		hoverTimer = setTimeout(() => {
			hoverTimer = null;
			if (!windowState.isExpanded(uri)) windowState.toggleExpanded(uri);
		}, HOVER_OPEN_MS);
	}

	function destinationOf(e: DragEvent): { dest: string | null; row: ReturnType<typeof rowAt> } {
		const row = rowAt(e.target);
		return { dest: resolveDropTarget({ root, rowUri: row?.uri ?? null, rowKind: row?.kind ?? null }), row };
	}

	/** dragenter・dragover: ssh の root で、OS から(Files)のドラッグだけ受ける。手元の root は今のまま。 */
	function handleDragOver(e: DragEvent) {
		if (!isSshRoot || !carriesFiles(e)) return;
		const { dest, row } = destinationOf(e);
		if (dest === null) {
			clearDrag();
			return;
		}
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
		cancelLeave();
		dropTarget = dest;
		armHoverOpen(row);
	}

	function handleDragLeave(e: DragEvent) {
		if (!isSshRoot || dropTarget === null) return;
		const related = e.relatedTarget;
		if (related instanceof Node && listEl?.contains(related)) return;
		if (related !== null) {
			clearDrag();
			return;
		}
		// WebKit は窓の中の移動でも relatedTarget を出さないことがある。次の dragover が来なければ消す。
		cancelLeave();
		leaveTimer = setTimeout(clearDrag, LEAVE_GRACE_MS);
	}

	function handleDrop(e: DragEvent) {
		if (!isSshRoot || !carriesFiles(e)) return;
		clearDrag();
		const { dest } = destinationOf(e);
		if (dest === null) return;
		e.preventDefault();
		// 本物の OS のドロップだけ(ページが組み立てた事象では送らない。ゲートは下の口から)。
		if (!e.isTrusted || !e.dataTransfer) return;
		// items は drop の事象の間しか読めないので、ここで読み始める(webkitGetAsEntry は今すぐ全部呼ぶ)。
		void enqueueUpload(dest, readDroppedTree(e.dataTransfer.items));
	}

	/**
	 * 進みの行(送っている間は Stop 付き・知らせは UPLOAD_NOTICE_MS だけ)と Stop は窓に 1 つ(windowUploadStatus。部品の寿命の外)。
	 * 作り直した Explorer にも、続いている送りの行・その間に来た知らせが出る。
	 */
	const uploadStatus = $derived(windowUploadStatus.status);
	/** 同じ名前のダイアログ(答えを待っている間だけ)。 */
	let pendingAsk = $state.raw<{ conflicts: UploadConflict[]; folderName: string; answer: (a: ConflictAnswer) => void } | null>(null);
	let destroyed = false;

	function stopUpload() {
		windowUploadStatus.stop();
	}

	function answerAsk(answer: ConflictAnswer) {
		const ask = pendingAsk;
		pendingAsk = null;
		ask?.answer(answer);
	}

	/** 送り終えたら: 行き先のフォルダを読み直し、閉じていれば開き、送った最初のもの(最終の名前)を選んで見せる(契約9)。 */
	async function revealUploaded(jobRoot: string, destDir: string, firstName: string | null) {
		const listed = await invoke<Entry[]>('list_dir', { uri: destDir });
		if (destroyed || windowState.root !== jobRoot) return;
		const isRootDir = destDir === windowState.root;
		if (!isRootDir && !Object.prototype.hasOwnProperty.call(windowState.childEntries, destDir)) windowState.setChildEntries(destDir, listed);
		else windowState.applyDirectoryEvent(destDir, listed);
		if (!isRootDir && !windowState.isExpanded(destDir)) windowState.toggleExpanded(destDir);
		if (!firstName) return;
		const hit = listed.find((entry) => entry.name === firstName);
		const uri = hit?.uri ?? `${destDir.replace(/\/+$/, '')}/${firstName}`;
		windowState.selectTreeItem(uri);
		for (let i = 0; i < 5; i++) {
			await tick();
			const row = Array.from(listEl?.querySelectorAll<HTMLElement>('button.explorer-item') ?? []).find((el) => el.title === uri);
			if (row) {
				row.scrollIntoView({ block: 'nearest' });
				return;
			}
		}
	}

	/** drop とゲート用の口の両方が通る入口: 待ち行列に積み、順に後段(uploadDroppedToRemote)を回す。 */
	function enqueueUpload(destDir: string, tree: DroppedTree | Promise<DroppedTree>): Promise<void> {
		const jobRoot = root;
		windowUploadStatus.queued();
		const ui: UploadUi = {
			ask: (conflicts, dest) =>
				destroyed
					? Promise.resolve('stop')
					: new Promise<ConflictAnswer>((answer) => {
							pendingAsk = { conflicts, folderName: folderNameOf(dest), answer };
						}),
			show: (status) => windowUploadStatus.show(status),
			// 部品が破棄されても(EXPLORER を隠す)送りは止めない。窓が閉じる・読み直すときの後始末は Rust の持ち場。
			stopped: () => windowUploadStatus.stopRequested,
			reveal: (dest, firstName) => revealUploaded(jobRoot, dest, firstName)
		};
		// 待ち行列は窓に 1 つ(部品の寿命の外)。破棄のあとも、待っていたものを順に送る(契約6)。
		return windowUploadQueue.run(async () => {
			// 送りの番が来たら、前の送りの知らせを消す(ダイアログの間に前の知らせを残さない)。
			windowUploadStatus.begin();
			const dropped = await tree;
			await uploadDroppedToRemote(jobRoot, destDir, dropped, ui);
		});
	}

	/**
	 * 一覧(windowState)から行の種類を引く(ゲート用の口)。一覧に無い行(読み直しで消えた・まだ読んでいない)は
	 * ファイルの行として扱う(行き先はその親のフォルダ。root の外なら resolveDropTarget が断る)。
	 */
	function kindOfRow(uri: string): 'dir' | 'file' {
		const lists = [windowState.entries, ...Object.values(windowState.childEntries)];
		for (const list of lists) {
			const hit = list.find((entry) => entry.uri === uri);
			if (hit) return hit.kind === 'dir' ? 'dir' : 'file';
		}
		return 'file';
	}

	// 要件121 AC-121-9: 実機の通しのための口。既存の旗 devtools_menu が真の間だけ置く(後段を呼ぶだけ。確かめは飛ばさない)。
	$effect(() => {
		if (!featureFlags.isEnabled('devtools_menu')) return;
		const w = window as unknown as Record<string, unknown>;
		const hook = (destRowUri: string | null, tree: DroppedTree): Promise<void> => {
			const dest = resolveDropTarget({ root, rowUri: destRowUri, rowKind: destRowUri === null ? null : kindOfRow(destRowUri) });
			return dest === null ? Promise.resolve() : enqueueUpload(dest, tree);
		};
		w[GATE_EXPLORER_DROP_HOOK] = hook;
		return () => {
			if (w[GATE_EXPLORER_DROP_HOOK] === hook) delete w[GATE_EXPLORER_DROP_HOOK];
		};
	});

	onDestroy(() => {
		destroyed = true;
		clearDrag();
		answerAsk('stop');
	});

	// #892: メニューはページ側にある(#888)ので、EXPLORER を隠して Explorer が破棄されてもストアの `open` は残り、
	// Open in New Tab / Reload Folder は受け手(`bind:this`)を失う。破棄時に閉じる(閉じていれば何もしない)。
	onDestroy(() => contextMenu.close());
</script>

<!--
	data-zoom-region=要件#63 契約3の領域の目印。見出し(EXPLORER・⌕・↑)はパネルの見出し(Sidebar の actions=ページ)の持ち場
	(要件92 #889 (an))で、ここは一覧だけを持つ。
-->
<aside
	class="explorer"
	data-zoom-region="explorer"
	style="width: {width}px"
	oncontextmenu={handlePaneContextMenu}
>
	<!-- 等倍では宣言を出さない(Viewer.svelte の .markdown-body と同じ流儀=導入前と同じ DOM)。 -->
	<nav
		class="explorer-list"
		class:drop-target={dropTarget === root}
		style:zoom={explorerZoom === DEFAULT_ZOOM ? null : `${explorerZoom}%`}
		bind:this={listEl}
		ondragenter={handleDragOver}
		ondragover={handleDragOver}
		ondragleave={handleDragLeave}
		ondrop={handleDrop}
	>
		{#each entries as entry (entry.uri)}
			<ExplorerItem
				{entry}
				depth={0}
				{selectedUri}
				onFileClick={handleFileClick}
				dropTargetUri={dropTarget}
			/>
		{/each}
	</nav>
	{#if uploadStatus}
		<ExplorerUploadBar text={uploadStatus.text} stoppable={uploadStatus.kind === 'progress'} onstop={stopUpload} />
	{/if}
	{#if pendingAsk}
		<ExplorerUploadDialog conflicts={pendingAsk.conflicts} folderName={pendingAsk.folderName} onanswer={answerAsk} />
	{/if}
</aside>

<style>
	/*
	 * 幅は `width` prop(既定 = DEFAULT_PANE_WIDTH)からインラインで与える(要件#9)。
	 * 以前ここにあった width / min-width / max-width の固定値は、判定を一箇所に
	 * まとめるため `$lib/pane-resize` の clamp に移した。ここでは伸縮だけ止める。
	 */
	.explorer {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		/* 要件92 #889 (aq): 区画の罫線は Sidebar の 1 本だけ(ここでは引かない)。 */
		background-color: var(--color-bg-base);
		overflow: hidden;
	}

	/* 行の角丸の選択色を区画の縁から離す(モックの `.tree`= 左右 6px)。 */
	.explorer-list {
		flex: 1;
		overflow-y: auto;
		padding: 4px 6px;
	}

	/* 要件121 契約2: OS からのドラッグの行き先が root のとき、一覧全体に印(トークンだけ)。 */
	.explorer-list.drop-target {
		background-color: var(--color-accent-soft);
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}
</style>
