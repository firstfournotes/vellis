<!--
	Keyboard Shortcuts のタブの中身(要件130 契約2・3)。上に絞り込みの欄、下に組ごとの表。

	- メニューの組は、今のメニューから Rust が集めた答え(`keyboard_shortcuts`)。そのあとに画面の中の組(`$lib/shortcuts` の表)
	- 見るだけ: 行はただの文字で、押しても何も起きない(選んでコピーできる)
	- Tab で欄から一覧へ移り、一覧は矢印でスクロールする(どちらも WebView の標準の動き。横取りしない)
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { invoke } from '$lib/ipc';
	import { isImeKey } from '$lib/ime-key';
	import { filterShortcutGroups, inAppShortcutGroups, menuShortcutGroups, type MenuShortcutGroup, type ShortcutGroup } from '$lib/shortcuts';

	let {
		active,
		focusRequest = 0
	}: {
		/** フォーカス中のグループの表のタブか。真になったら絞り込みの欄へフォーカスを置く(隠れている間は何も起きない)。 */
		active: boolean;
		/** Help ▸ Keyboard Shortcuts を選んだ回数。変わるたびに、すでに表でも絞り込みの欄へフォーカスを置く。 */
		focusRequest?: number;
	} = $props();

	/** 全部の組。null = メニューの組の答えを待っている(一瞬なので何も出さない)。 */
	let groups = $state.raw<ShortcutGroup[] | null>(null);
	let query = $state('');
	let filterEl = $state<HTMLInputElement>();

	const shown = $derived(groups === null ? [] : filterShortcutGroups(groups, query));

	onMount(() => {
		void invoke<MenuShortcutGroup[]>('keyboard_shortcuts')
			.then(menuShortcutGroups)
			.catch((err) => {
				// 取れなくても、画面の中の組は出す。
				console.warn('the shortcuts of the menu could not be read:', err);
				return [];
			})
			.then((menu) => (groups = [...menu, ...inAppShortcutGroups()]));
	});

	$effect(() => {
		void focusRequest;
		if (active) filterEl?.focus({ preventScroll: true });
	});

	/** Escape で絞り込みを空に(変換中の Escape は IME のもの)。 */
	function onFilterKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || isImeKey(event) || query === '') return;
		event.preventDefault();
		query = '';
	}
</script>

<div class="keyboard-shortcuts" data-testid="keyboard-shortcuts">
	<div class="keyboard-shortcuts-bar">
		<input
			type="text"
			class="keyboard-shortcuts-filter"
			data-testid="keyboard-shortcuts-filter"
			aria-label="Filter shortcuts"
			placeholder="Filter by name or key"
			spellcheck="false"
			autocomplete="off"
			autocapitalize="off"
			autocorrect="off"
			bind:value={query}
			bind:this={filterEl}
			onkeydown={onFilterKey}
		/>
	</div>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="keyboard-shortcuts-list" data-testid="keyboard-shortcuts-list" role="region" aria-label="Keyboard Shortcuts" tabindex="0">
		{#each shown as group (group.title)}
			<section class="shortcut-group" data-testid="shortcut-group">
				<h2 class="shortcut-group-title" data-testid="shortcut-group-title">{group.title}</h2>
				<table class="shortcut-table">
					<tbody>
						{#each group.rows as row, i (i)}
							<tr data-testid="shortcut-row">
								<td>
									<span data-testid="shortcut-name">{row.name}</span>
									{#if row.note}
										<span class="shortcut-note" data-testid="shortcut-note">{row.note}</span>
									{/if}
								</td>
								<td class="shortcut-keys" data-testid="shortcut-keys">{row.keys}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</section>
		{/each}
		{#if groups !== null && shown.length === 0}
			<p class="keyboard-shortcuts-empty" data-testid="keyboard-shortcuts-empty">No matching shortcuts.</p>
		{/if}
	</div>
</div>

<style>
	.keyboard-shortcuts {
		flex: 1;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
		background-color: var(--color-bg-base);
		font-size: var(--text-md);
		color: var(--color-text-primary);
	}

	.keyboard-shortcuts-bar {
		padding: var(--space-2);
		border-bottom: 1px solid var(--color-border);
	}

	.keyboard-shortcuts-filter {
		box-sizing: border-box;
		width: 100%;
		max-width: 640px;
		height: 28px;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
		font: inherit;
	}

	.keyboard-shortcuts-filter::placeholder {
		color: var(--color-text-muted);
	}

	.keyboard-shortcuts-filter:focus {
		border-color: var(--color-accent);
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -1px;
	}

	.keyboard-shortcuts-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: var(--space-2);
	}

	.keyboard-shortcuts-list:focus {
		outline: none;
	}

	.keyboard-shortcuts-list:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.shortcut-group {
		max-width: 640px;
		margin-bottom: var(--space-4);
	}

	.shortcut-group-title {
		margin: 0 0 var(--space-1);
		font-size: var(--text-md);
		font-weight: 600;
	}

	.shortcut-table {
		width: 100%;
		border-collapse: collapse;
	}

	.shortcut-table td {
		padding: var(--space-1) 0;
		border-top: 1px solid var(--color-border);
		vertical-align: baseline;
	}

	.shortcut-table .shortcut-keys {
		padding-left: var(--space-4);
		text-align: right;
		color: var(--color-text-secondary);
	}

	.shortcut-note {
		margin-left: var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.keyboard-shortcuts-empty {
		margin: 0;
		color: var(--color-text-muted);
	}
</style>
