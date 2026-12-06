<script lang="ts">
	import { untrack } from 'svelte';
	import { openPath } from '@tauri-apps/plugin-opener';
	import { planOpenPdfExternally, pdfViewMode } from '$lib/pdf-viewing';

	let {
		uri,
		src,
		onDisplayed,
		active = true,
	}: {
		/** 表示中のファイルの絶対 URI(file: / ssh:)。表示形態の判定と表示名に使う。 */
		uri: string;
		/**
		 * `<iframe>` に載せる `vellis-asset:` URI(`renderForDisplay` が組み立て、
		 * 変更のたび版数が付く=要件#22 の機構)。プレースホルダのときは使わない。
		 */
		src: string;
		/**
		 * 先頭の検査が通って表示に入れた(`load` が `ready`)ときと、ssh のプレースホルダを
		 * 出したときに呼ぶ(要件#64 追補f 契約3・改訂 f-2)。壊れた PDF・検査中では呼ばない。
		 * 1 回開くごとに 1 回へ絞るのはページの側。
		 */
		onDisplayed?: () => void;
		/**
		 * 要件92 第3段b 契約14 の 2: このタブが表か。偽の間は読み込まない(先頭の検査もしない・iframe を置かない)。
		 * 真に戻ったら読み込んで出す(検査は src ごとに 1 回)。
		 */
		active?: boolean;
	} = $props();

	/**
	 * 先頭を読んでみた結果。`checking` = 確認中・`ready` = iframe に渡してよい・
	 * `error` = 読めない(消えた・壊れている)のでプレースホルダ。
	 *
	 * `<iframe>` は中身の PDF を描けなくても `onerror` を上げない(空白のまま黙る)ので、
	 * 表示に入る前に先頭バイトを自分で確かめる — 契約⑥のフォールバックを出す手掛かりが
	 * 他に無いため。`<video>` の `onerror` に当たる役目をこの先読みが果たす。
	 */
	let load = $state<'checking' | 'ready' | 'error'>('checking');

	let fileName = $derived(uri.slice(uri.lastIndexOf('/') + 1));
	let mode = $derived(pdfViewMode(uri));
	/** 「既定アプリで開く」を出せるか。ssh は null =出さない(要件#19 の前例)。 */
	let externalPlan = $derived(planOpenPdfExternally(uri));

	/** 先頭の検査を終えた src(表でない間に止めて、表に戻ったとき同じ src を確かめ直さない)。 */
	let checkedSrc = $state<string | null>(null);

	// src が変わるたび(別ファイル・ディスク上の変更による版数更新)に確かめ直す。
	// 直ったファイルは新しい src で降ってくるので、そのときまた読めるようになる。
	// 表でない間(active が偽)は確かめない(読み込みを始めない=契約14 の 2)。
	$effect(() => {
		const target = src;
		if (!active) return;
		if (untrack(() => checkedSrc === target)) return;
		load = 'checking';
		if (mode !== 'inline') return;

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

	// 設計どおりのプレースホルダ(ssh)も、出した時点で「表示できた」に入れる(要件#64 追補f
	// 改訂 f-2)。追うのは uri だけ=その URI で作られた・URI が変わった時点で呼ぶ。`load` は
	// 読まないので、壊れた PDF(エラーの表示)や検査中の枝とは混ざらない。callback は追わない
	// ―― 呼んだ先(ページ)の状態まで、この effect の依存に入れないため。
	$effect(() => {
		void uri;
		if (mode === 'remote') untrack(() => onDisplayed?.());
	});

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
	 * 何百 MB の PDF でも全量は読まない — 続きは `<iframe>` の中の PDF ビューアが
	 * 必要なぶんだけ取りに行く。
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
		{#if mode === 'inline' && !active}
			<!-- 要件92 第3段b: 表でない間は読み込まない(iframe を置かない)。 -->
			<div class="pdf-placeholder"></div>
		{:else if mode === 'inline' && load === 'ready' && checkedSrc === src}
			<!--
				src が変われば(別ファイル・ディスク上の変更による版数更新)ビューアごと
				作り直す。前のファイルのページ位置やズームを持ち越さないため。
			-->
			{#key src}
				<iframe class="pdf-frame" {src} title="PDF view ({fileName})"></iframe>
			{/key}
		{:else if mode === 'inline' && (load === 'checking' || checkedSrc !== src)}
			<div class="pdf-placeholder">
				<p class="pdf-message">Loading… ({fileName})</p>
			</div>
		{:else}
			<div class="pdf-placeholder">
				<p class="pdf-message">
					{#if mode === 'remote'}
						Remote (ssh) PDFs cannot be displayed in the app ({fileName}).
					{:else}
						Could not display this PDF ({fileName}). The file may be corrupted or encrypted.
					{/if}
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
		display: flex;
		overflow: hidden;
		background-color: var(--color-bg-base);
	}

	.pdf-frame {
		flex: 1;
		min-width: 0;
		border: none;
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
