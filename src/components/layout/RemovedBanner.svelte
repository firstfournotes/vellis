<!--
	「file was removed」の帯(要件92 契約13 の 1・要件#48 追補g / h)。開いているファイルが外で消えても、タブは閉じずにこの帯で
	知らせる。Viewer を通らない種類(HTML の表示・画像・PDF・動画・音声・3D)の上にページが置く(Viewer は自分の帯を持つ)。
	testid・文言・title は Viewer の帯と同じ。Save は書き戻す中身があるときだけ(onSave を渡したとき)。
-->
<script lang="ts">
	let {
		dirty,
		onClose,
		onSave
	}: {
		/** 未保存の編集があるか(文言と title を合わせる=要件#48 追補h 契約2)。 */
		dirty: boolean;
		/** Close: そのタブを閉じる(ページが workspace.close に渡す)。 */
		onClose: () => void;
		/** Save: 同じパスに書き直す。省略=Save を出さない(バイナリは中身を持たないので書き直せない)。 */
		onSave?: () => void;
	} = $props();
</script>

<div class="external-change" data-testid="external-removed-banner" role="alert">
	<span class="external-change-text">
		{dirty ? 'This file was deleted outside the app. Your edits have not been saved.' : 'This file was deleted outside the app.'}
	</span>
	{#if onSave}
		<button
			type="button"
			class="toolbar-button"
			data-testid="external-removed-save"
			title={dirty ? 'Save your edits to the file again' : 'Save the file again'}
			onclick={() => onSave?.()}
		>
			Save
		</button>
	{/if}
	<button
		type="button"
		class="toolbar-button"
		data-testid="external-removed-close"
		title={dirty ? 'Close the file (your edits are discarded)' : 'Close the file'}
		onclick={() => onClose()}
	>
		Close
	</button>
</div>

<style>
	/* 見た目は Viewer の削除の帯(.external-change)と同じ。ビューアの上に 1 行で積む。 */
	.external-change {
		flex: none;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 12px;
		background-color: var(--color-bg-surface);
		background-image: linear-gradient(var(--color-warning-soft), var(--color-warning-soft));
		border-bottom: 1px solid var(--color-warning);
		font-size: var(--text-sm);
		color: var(--color-text-primary);
	}

	.external-change-text {
		flex: 1;
		min-width: 0;
	}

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
		transition:
			background-color var(--duration-fast) var(--ease-out),
			border-color var(--duration-fast) var(--ease-out);
	}

	.toolbar-button:hover {
		background-image: linear-gradient(var(--color-bg-hover), var(--color-bg-hover));
	}

	.toolbar-button:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}
</style>
