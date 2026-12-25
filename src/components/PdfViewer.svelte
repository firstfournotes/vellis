<script lang="ts" module>
	/**
	 * 大きくても開くと答えた URI(要件133 契約8)。変更での出し直しやタブの表裏で聞き直さない。
	 * 部品の外に持つのは、pane の分割やタブの移動で部品が作り直されるため。アプリを閉じるまで残る。
	 */
	const openedUris = new Set<string>();
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { openPath } from '@tauri-apps/plugin-opener';
	import {
		ASSET_LOAD_PROGRESS_EVENT,
		assetSrcWithLoad,
		contentRangeTotal,
		newLoadId,
		stopAssetLoad,
		type AssetLoadProgress,
	} from '$lib/asset-load';
	import { listen } from '$lib/events';
	import { sanitizeUntrustedText } from '$lib/untrusted-text';
	import {
		isRemotePdf,
		largePdfMessage,
		needsOpenConfirm,
		pdfLoadingMessage,
		planOpenPdfExternally,
	} from '$lib/pdf-viewing';

	let {
		uri,
		src: requestedSrc,
		onDisplayed,
		active = true,
	}: {
		/** 表示中のファイルの絶対 URI(file: / ssh:)。リモートかの判定と表示名に使う。 */
		uri: string;
		/**
		 * PDF の `vellis-asset:` URI(`renderForDisplay` が組み立て、変更のたび版数が付く=
		 * 要件#22 の機構)。リモートでは、これに読み取りの id を足して `<iframe>` に載せる。
		 */
		src: string;
		/**
		 * 先頭の検査が通って表示に入れた(`load` が `ready`)ときに呼ぶ(要件#64 追補f 契約3)。
		 * 壊れた PDF・読めなかった・検査中・大きさを確かめている間は呼ばない。
		 * 1 回開くごとに 1 回へ絞るのはページの側。
		 */
		onDisplayed?: () => void;
		/**
		 * 要件92 第3段b 契約14 の 2: このタブが表か。偽の間は読み込まない(先頭の検査もしない・iframe を置かない)。
		 * 真に戻ったら読み込んで出す(手元の PDF の検査は src ごとに 1 回)。
		 */
		active?: boolean;
	} = $props();

	/**
	 * 先頭を読んでみた結果。`checking` = 確認中・`ready` = iframe に渡してよい・
	 * `error` = PDF として読めない(手元では消えたものも)・`confirm` = 大きいので開くか確かめる・
	 * `failed` = リモートから読めなかった(理由は `failure`)。後の 2 つはリモートだけ(要件133)。
	 *
	 * `<iframe>` は中身の PDF を描けなくても `onerror` を上げない(空白のまま黙る)ので、
	 * 表示に入る前に先頭バイトを自分で確かめる — 契約⑥のフォールバックを出す手掛かりが
	 * 他に無いため。`<video>` の `onerror` に当たる役目をこの先読みが果たす。
	 */
	let load = $state<'checking' | 'ready' | 'error' | 'confirm' | 'failed'>('checking');

	let fileName = $derived(uri.slice(uri.lastIndexOf('/') + 1));
	let remote = $derived(isRemotePdf(uri));
	/** 「既定アプリで開く」を出せるか。ssh は null =出さない(要件#19 の前例)。 */
	let externalPlan = $derived(planOpenPdfExternally(uri));

	/** 先頭の検査を終えた src(表でない間に止めて、表に戻ったとき同じ src を確かめ直さない)。 */
	let checkedSrc = $state<string | null>(null);

	// --- リモートの読み取り(要件133 契約5〜9) ---
	/** 今の読み取りの id を付けた src。 */
	let remoteSrc = $state('');
	/** 読めた量と全体の大きさ(分からなければ null)。 */
	let readBytes = $state(0);
	let totalBytes = $state<number | null>(null);
	/** `<iframe>` が読み終わったか。それまで量を重ねて出す。 */
	let frameLoaded = $state(false);
	/** 読めなかった理由の 1 行(分からなければ空)。相手のサーバーの文が入りうるので、出すときに sanitizeUntrustedText を通す。 */
	let failure = $state('');
	/** Try Again を押した回数(読み直しのきっかけ)。 */
	let tries = $state(0);
	/** 表示に入ったと知らせた src(表に戻って読み直しても、もう一度は知らせない)。 */
	let displayedSrc: string | null = null;

	// 下の effect はこの 2 つを読む。props のまま読むと、親が同じ URI の別のオブジェクトに差し替えただけ
	// (分割表示でフォーカスが移ったとき)でも読み直しになる。$derived は値が同じなら伝えない。
	let fileUri = $derived(uri);
	let fileSrc = $derived(requestedSrc);

	/** `<iframe>` に載せる URI。 */
	let src = $derived(remote ? remoteSrc : fileSrc);

	// src が変わるたび(別ファイル・ディスク上の変更による版数更新)に確かめ直す。
	// 直ったファイルは新しい src で降ってくるので、そのときまた読めるようになる。
	// 表でない間(active が偽)は確かめない(読み込みを始めない=契約14 の 2)。
	$effect(() => {
		const target = fileSrc;
		if (!active) return;
		if (remote) {
			void tries;
			const of = fileUri;
			return untrack(() => readRemote(of, target));
		}
		if (untrack(() => checkedSrc === target)) return;
		load = 'checking';

		let cancelled = false;
		void readableAsPdf(target).then((ok) => {
			if (cancelled) return;
			checkedSrc = target;
			load = ok ? 'ready' : 'error';
			if (ok) onDisplayed?.();
		});
		return () => {
			cancelled = true;
		};
	});

	/**
	 * リモートの PDF を読み始め、やめる関数を返す(タブを閉じた・裏に回した・別の src に替わった・読み直す)。
	 * 量と失敗の知らせを聞き始めてから先頭を確かめ、`<iframe>` を置く。
	 */
	function readRemote(of: string, target: string): () => void {
		const id = newLoadId();
		let ended = false;
		let unlisten: (() => void) | null = null;
		load = 'checking';
		const srcWithId = assetSrcWithLoad(target, id);
		remoteSrc = srcWithId;
		readBytes = 0;
		totalBytes = null;
		frameLoaded = false;
		failure = '';

		void (async () => {
			try {
				const off = await listen<AssetLoadProgress>(ASSET_LOAD_PROGRESS_EVENT, ({ payload }) => {
					if (ended || payload.load !== id) return;
					if (payload.error !== null) {
						failure = payload.error;
						load = 'failed';
						return;
					}
					readBytes = payload.read;
					totalBytes = payload.total ?? totalBytes;
				});
				if (ended) off();
				else unlisten = off;
			} catch {
				// Outside Tauri: the PDF is shown without the amount.
			}
			if (ended) return;
			const head = await readRemoteHead(srcWithId);
			if (ended) return;
			checkedSrc = target;
			totalBytes = head.total;
			if (head.failure !== null) {
				failure = head.failure;
				load = 'failed';
			} else if (!head.pdf) {
				load = 'error';
			} else if (!openedUris.has(of) && needsOpenConfirm(of, head.total)) {
				load = 'confirm';
			} else {
				showRemote(target);
			}
		})();

		return () => {
			ended = true;
			unlisten?.();
			// 表に戻ったとき、やめた読み取りの iframe を一瞬でも置かない。
			checkedSrc = null;
			void stopAssetLoad(id);
		};
	}

	function showRemote(target: string): void {
		load = 'ready';
		if (displayedSrc === target) return;
		displayedSrc = target;
		onDisplayed?.();
	}

	/** 大きな PDF の Open。 */
	function openLarge(): void {
		openedUris.add(uri);
		showRemote(requestedSrc);
	}

	/** `%PDF-`。壊れた PDF・消えたファイルをここで見分ける。 */
	const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d];

	/**
	 * 先頭 1KiB のどこかに `%PDF-` があるか。PDF リーダーは先頭に余分なバイトが
	 * 挟まっていても 1KiB 以内なら受け付けるので、同じ幅で探す。
	 */
	function hasPdfMagic(head: Uint8Array): boolean {
		for (let i = 0; i + PDF_MAGIC.length <= head.length; i++) {
			if (PDF_MAGIC.every((byte, k) => head[i + k] === byte)) return true;
		}
		return false;
	}

	/**
	 * PDF として開けそうか。先頭 1KiB だけを取りに行く(要件#27 の Range/206 配信)ので、
	 * 何百 MB の PDF でもここでは全量を読まない — 本体は `<iframe>` の中の PDF ビューアが
	 * 取りに行く。
	 */
	async function readableAsPdf(assetSrc: string): Promise<boolean> {
		try {
			const response = await fetch(assetSrc, { headers: { Range: 'bytes=0-1023' } });
			if (!response.ok) return false;
			return hasPdfMagic(new Uint8Array(await response.arrayBuffer()));
		} catch (err) {
			console.warn(`pdf head check failed for ${uri}:`, err);
			return false;
		}
	}

	/** リモートの先頭の確かめ。`failure` は読めなかった理由(読めたら null)・`total` は全体の大きさ。 */
	async function readRemoteHead(
		assetSrc: string,
	): Promise<{ failure: string | null; pdf: boolean; total: number | null }> {
		try {
			const response = await fetch(assetSrc, { headers: { Range: 'bytes=0-1023' } });
			// 416 = 空のファイル。読めたが PDF ではない。
			if (response.status === 416) return { failure: null, pdf: false, total: 0 };
			if (!response.ok) return { failure: (await response.text()).trim(), pdf: false, total: null };
			return {
				failure: null,
				pdf: hasPdfMagic(new Uint8Array(await response.arrayBuffer())),
				total: contentRangeTotal(response),
			};
		} catch {
			return { failure: '', pdf: false, total: null };
		}
	}

	/**
	 * OS の既定アプリへ渡す(要件#19 / #21 と同じ opener 経路)。計画は純関数側が
	 * 持ち、ここは呼ぶだけ。失敗しても警告に留める — 既定アプリが応えないことはある。
	 */
	async function openExternally(): Promise<void> {
		if (!externalPlan) return;
		try {
			await openPath(externalPlan.path);
		} catch (err) {
			console.warn(`open_path failed for ${uri}:`, err);
		}
	}
</script>

<!--
	要件#29: PDF はアプリ内で表示する。描画は WKWebView のネイティブ PDF ビューアに
	任せ(実機プローブで確認済み=docs/archives/pdf-viewing.md §7)、ライブラリは足さない。
	`sandbox` は付けない — 付けるとネイティブ PDF ビューアが立ち上がらないため。
	ページ送り・ズーム・テキスト選択は WebKit 側の UI がそのまま出る(独自の操作 UI は
	作らない=VideoViewer の `controls` と同じ整理)。マーク・部分選択コピーは置かない。
-->
<article class="pdf-viewer">
	<header class="pdf-toolbar">
		<span class="pdf-name" title={uri}>{fileName}</span>
	</header>

	<div class="pdf-stage">
		{#if !active}
			<!-- 要件92 第3段b: 表でない間は読み込まない(iframe を置かない)。 -->
			<div class="pdf-placeholder"></div>
		{:else if load === 'checking' || checkedSrc !== requestedSrc}
			<div class="pdf-placeholder">
				<p class="pdf-message">Loading… ({fileName})</p>
			</div>
		{:else if load === 'ready'}
			<!--
				src が変われば(別ファイル・ディスク上の変更による版数更新)ビューアごと
				作り直す。前のファイルのページ位置やズームを持ち越さないため。
			-->
			{#key src}
				<iframe class="pdf-frame" {src} title="PDF view ({fileName})" onload={() => (frameLoaded = true)}></iframe>
			{/key}
			{#if remote && !frameLoaded}
				<!-- 要件133 契約7: ビューアは全部読み終わるまで何も描かないので、その間は量を重ねる。 -->
				<p class="pdf-loading">{pdfLoadingMessage(fileName, readBytes, totalBytes)}</p>
			{/if}
		{:else if load === 'confirm'}
			<div class="pdf-placeholder">
				<p class="pdf-message">{largePdfMessage(uri, totalBytes ?? 0)}</p>
				<button type="button" class="toolbar-button" onclick={openLarge}>Open</button>
			</div>
		{:else if load === 'failed'}
			<div class="pdf-placeholder">
				<p class="pdf-message">Could not open this PDF ({fileName}). {sanitizeUntrustedText(failure)}</p>
				<button type="button" class="toolbar-button" onclick={() => (tries += 1)}>Try Again</button>
			</div>
		{:else}
			<div class="pdf-placeholder">
				<p class="pdf-message">
					Could not display this PDF ({fileName}). The file may be corrupted or encrypted.
				</p>
				{#if externalPlan}
					<button type="button" class="toolbar-button" onclick={openExternally}>
						Open with Default App
					</button>
				{/if}
			</div>
		{/if}
	</div>
</article>

<style>
	.pdf-viewer {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		overflow: hidden;
		background-color: var(--color-bg-surface);
	}

	.pdf-toolbar {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
		box-sizing: border-box;
		min-height: 34px;
		padding: 4px 8px 4px 12px;
		background-color: var(--color-bg-surface);
		border-bottom: 1px solid var(--color-border);
	}

	/*
	 * 見出し行のボタン(Viewer の `.toolbar-button` と同じ= 24px・角丸 6px・縁は
	 * border-strong・ホバーは地の上に `--color-bg-hover` を重ねる。要件#56 第2段)。
	 */
	.toolbar-button {
		height: 24px;
		box-sizing: border-box;
		padding: 0 10px;
		font: inherit;
		font-size: var(--text-sm);
		font-weight: 500;
		line-height: 1;
		border: 1px solid var(--color-border-strong);
		border-radius: 6px;
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
		cursor: pointer;
		white-space: nowrap;
	}

	.toolbar-button:hover {
		background-image: linear-gradient(var(--color-bg-hover), var(--color-bg-hover));
	}

	.pdf-name {
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/*
	 * 表示面。PDF ビューアは面いっぱいに広げる(動画と違い、余白を置くと
	 * ページ送りの操作面が狭くなるだけなので padding は入れない)。
	 */
	.pdf-stage {
		flex: 1;
		min-height: 0;
		position: relative;
		display: flex;
		overflow: hidden;
		background-color: var(--color-bg-base);
	}

	.pdf-frame {
		flex: 1;
		min-width: 0;
		border: none;
	}

	/* 読み終わるまで、まだ何も描いていない iframe(白い面)を覆う。 */
	.pdf-loading {
		position: absolute;
		inset: 0;
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background-color: var(--color-bg-base);
		font-size: var(--text-md);
		color: var(--color-text-secondary);
		font-variant-numeric: tabular-nums;
	}

	.pdf-placeholder {
		margin: auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		text-align: center;
	}

	.pdf-message {
		margin: 0;
		font-size: var(--text-md);
		color: var(--color-text-secondary);
	}
</style>
