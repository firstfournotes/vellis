<!--
	タイトルバーの帯(要件92 追補a)。窓は Overlay(信号機ボタンは macOS のまま左上)で、その右から窓の右端までをここが描く。
	中央に窓のタイトル(薄い色)、右端に Agents(要件127)・Left / Right Sidebar の切り替えボタン。配置(SideLayout)は知らない: 開いているかを
	受け取って描き、押されたことを返すだけ(判断はページが `toggleSideCollapsed` で行う=View ▸ Show … Sidebar と同じ)。

	空いたところは窓のドラッグとダブルクリックの最大化(`data-tauri-drag-region`)。Tauri の drag.js は mousedown の target 自身の
	属性だけを見るので、文字とボタン以外の要素には全部付ける。

	Agents のボタン(要件127)は Dashboard のあいだも出す。押すと StatusBar の待ちの数(WaitingCount.svelte)と同じ
	`agents_show_window` で Agents の窓を出して前面にし(隠さない)、待ちの数も同じ購読(`subscribeAgentsSnapshot`)から読む。
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import Icon from '../Icon.svelte';
	import { invoke } from '$lib/ipc';
	import { subscribeAgentsSnapshot } from '$lib/agents/snapshot';
	import { TITLE_BAR_HEIGHT, titleBarInset } from '$lib/layout/title-bar';

	let {
		title,
		fullscreen = false,
		showSidebarToggles = true,
		leftSidebarShown = false,
		rightSidebarShown = false,
		onToggleLeftSidebar,
		onToggleRightSidebar
	}: {
		title: string;
		fullscreen?: boolean;
		showSidebarToggles?: boolean;
		leftSidebarShown?: boolean;
		rightSidebarShown?: boolean;
		onToggleLeftSidebar?: () => void;
		onToggleRightSidebar?: () => void;
	} = $props();

	let bar = $state<HTMLElement | null>(null);

	/* Agents の窓の待ちの数(要件127 契約2。StatusBar の待ちの数と同じ値)。 */
	let waitingCount = $state(0);
	const agentsLabel = $derived(waitingCount > 0 ? `Show Agents (${waitingCount} waiting)` : 'Show Agents');
	const agentsBadge = $derived(waitingCount > 9 ? '9+' : String(waitingCount));

	onMount(() => {
		let off: (() => void) | null = null;
		let disposed = false;
		subscribeAgentsSnapshot((snapshot) => {
			waitingCount = snapshot.waiting_count;
		})
			.then((unsubscribe) => {
				if (disposed) unsubscribe();
				else off = unsubscribe;
			})
			.catch(() => {
				// Tauri の外(テスト): 聞くものが無い。
			});
		return () => {
			disposed = true;
			off?.();
		};
	});

	function showAgentsWindow() {
		void invoke('agents_show_window').catch(() => {});
	}

	/*
	 * タイトルの文字の上から押してドラッグしても、本文の文字が選ばれないようにする(帯の空いたところは drag.js が
	 * preventDefault する)。ボタンの上は除く(押した手応えとフォーカスを保つ)。
	 */
	$effect(() => {
		const el = bar;
		if (!el) return;
		const keepSelection = (event: MouseEvent) => {
			if (!(event.target instanceof Element) || !event.target.closest('button')) event.preventDefault();
		};
		el.addEventListener('mousedown', keepSelection);
		return () => el.removeEventListener('mousedown', keepSelection);
	});
</script>

<header
	bind:this={bar}
	class="title-bar"
	data-testid="title-bar"
	data-tauri-drag-region
	style="height: {TITLE_BAR_HEIGHT}px; padding-left: {titleBarInset(fullscreen)}px"
>
	<div class="title-bar-center" data-tauri-drag-region>
		<span class="title-bar-title" data-testid="title-bar-title">{title}</span>
	</div>
	<div class="title-bar-actions" data-tauri-drag-region>
		<button
			type="button"
			class="title-bar-toggle title-bar-agents"
			data-testid="title-bar-agents"
			aria-label={agentsLabel}
			title={agentsLabel}
			onclick={showAgentsWindow}
			><Icon name="agents" size={14} />{#if waitingCount > 0}<span
					class="title-bar-agents-badge"
					data-testid="title-bar-agents-badge"
					aria-hidden="true">{agentsBadge}</span
				>{/if}</button
		>
		{#if showSidebarToggles}
			<button
				type="button"
				class="title-bar-toggle title-bar-toggle-left"
				data-testid="title-bar-toggle-left"
				aria-label="Toggle Left Sidebar"
				title="Toggle Left Sidebar"
				aria-pressed={leftSidebarShown}
				onclick={() => onToggleLeftSidebar?.()}><Icon name="sidebar" size={14} /></button
			>
			<button
				type="button"
				class="title-bar-toggle title-bar-toggle-right"
				data-testid="title-bar-toggle-right"
				aria-label="Toggle Right Sidebar"
				title="Toggle Right Sidebar"
				aria-pressed={rightSidebarShown}
				onclick={() => onToggleRightSidebar?.()}><Icon name="panel-r" size={14} /></button
			>
		{/if}
	</div>
</header>

<style>
	/*
	 * 帯の地はサイドの面・StatusBar と同じ窓の地の色。本文の面(タブのリスト)との境目は下端の 1px の線。
	 * 文字は中央(窓の幅の中央=標準のタイトルバーと同じ)に置くため、中央の層は帯いっぱいに重ねる。
	 */
	.title-bar {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		box-sizing: border-box;
		flex-shrink: 0;
		padding-right: 8px;
		background-color: var(--color-bg-base);
		border-bottom: 1px solid var(--color-border);
		user-select: none;
		-webkit-user-select: none;
		cursor: default;
	}

	.title-bar-center {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: auto;
	}

	.title-bar-title {
		max-width: calc(100% - 2 * 96px);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-md);
		font-weight: 500;
		color: var(--color-text-muted);
	}

	.title-bar-actions {
		position: relative;
		display: flex;
		align-items: center;
		gap: 2px;
		height: 100%;
	}

	.title-bar-toggle {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 20px;
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-muted);
		cursor: default;
	}

	/*
	 * 開いている側はアイコンのその側の区画を塗る(今の状態はアイコンの塗りで分かる=契約4)。sprite の symbol は足さず、
	 * 14px のアイコン(viewBox 24: 枠 x 3〜21・y 4.5〜19.5、仕切り x 9 / 15)の区画に疑似要素を重ねる。
	 * ボタン 24×20 の中央に 14px なので、アイコンの左上はボタンの (5, 3)。
	 */
	.title-bar-toggle[aria-pressed='true'] {
		color: var(--color-text-primary);
	}

	.title-bar-toggle[aria-pressed='true']::before {
		content: '';
		position: absolute;
		top: 5.6px;
		height: 8.8px;
		width: 3.5px;
		background-color: currentColor;
		opacity: 0.45;
		pointer-events: none;
	}

	.title-bar-toggle-left[aria-pressed='true']::before {
		left: 6.75px;
		border-radius: 1.2px 0 0 1.2px;
	}

	.title-bar-toggle-right[aria-pressed='true']::before {
		right: 6.75px;
		border-radius: 0 1.2px 1.2px 0;
	}

	.title-bar-toggle:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	/*
	 * Agents の待ちの印(要件127 契約2): アイコンの右上に重ねる(ボタンの大きさを変えない)。色は待ちの色。
	 */
	.title-bar-agents-badge {
		position: absolute;
		top: 0;
		right: 1px;
		box-sizing: border-box;
		min-width: 11px;
		height: 11px;
		padding: 0 2px;
		border-radius: 5.5px;
		background-color: var(--color-warning-text);
		color: var(--color-bg-base);
		font-size: 8px;
		font-weight: 600;
		line-height: 11px;
		text-align: center;
		pointer-events: none;
	}

	.title-bar-toggle:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	@media print {
		.title-bar {
			display: none;
		}
	}
</style>
