<!--
	要件93: Web のタブの中身。上端に操作の帯(戻る・進む・再読み込み / 中止・URL の欄・Open Local File・Open in Browser=契約5)、
	その下に知らせの 1 行と検索の欄(契約3 の 5・契約4 の 7・契約7 の 2。ログインの画面ではパスキーの知らせ=要件131 契約3)、その下に子の Web ビューの下敷き(.web-surface)。
	下敷きの矩形を測って Rust(web_tab_set_bounds)へ渡し、子の Web ビューをそこに重ねる(契約1 の 2〜4)。見せる・隠すは
	ページが `$lib/web-tab/visibility` で決めて `visible` で渡す(契約8)。フォーカスしていないグループにあるとき(`dimmed`)は、
	ページも本文と同じ濃さ(トークン --opacity-pane-dimmed)で薄くする(Issue #1091 の 6。ツールバーは MainArea の枠の濃さで薄くなる)。
	子の Web ビューを作る・動かす・壊すのは Rust の web_tab モジュールだけ(契約13 の 3)。
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { invoke } from '$lib/ipc';
	import { listen } from '$lib/events';
	import { isImeKey } from '$lib/ime-key';
	import { isShortcut } from '$lib/shortcuts';
	import { observeAppearance } from '$lib/theme';
	import { resetWebTabsOnce } from '$lib/web-tab/overlay.svelte';
	import type { WebLocalFile as LocalTarget } from '$lib/web-tab/menu';
	import { isLoginPage } from '$lib/web-tab/login-notice';
	import Icon from './Icon.svelte';

	interface Props {
		/** 開く URL(空=Open URL… の空のタブ。欄にフォーカスを置く)。 */
		url: string;
		/** タブが表(グループの前面)。 */
		active: boolean;
		/** 子の Web ビューを見せる(表で、アプリの HTML の部品が上に出ていない=契約8)。 */
		visible: boolean;
		/** このタブの倍率(パーセント)。文書のタブと同じくタブごとの控え(要件92 契約14 の TabView.zoom)。 */
		zoom: number;
		/** 窓の root(remote のホストを許す=契約4 の 1・Open Local File の行き先=契約6 の 2)。 */
		root: string;
		/** 帯の下の 1 行(push していないブランチを既定のブランチで開いた=契約3 の 5)。null=無し。 */
		notice?: string | null;
		/** 知らせの 1 行を閉じた。 */
		onDismissNotice?: () => void;
		/** URL・タイトルが変わった(タブの見出しと復元の値)。 */
		onState?: (url: string, title: string | undefined) => void;
		/** 許すホストへの新しいタブの要求(契約4 の 5)。 */
		onOpenNew?: (url: string) => void;
		/** Open Local File(契約6 の 2)。 */
		onOpenLocal?: (target: LocalTarget) => void;
		/** このタブのページの中(子の Web ビュー)でマウスが押された(Issue #926: そのグループへフォーカスを移す)。 */
		onPagePointerDown?: () => void;
		/** このタブのグループが薄くされている(グループが 2 つ以上でフォーカスしていない。Issue #1091 の 6)。 */
		dimmed?: boolean;
	}

	let {
		url,
		active,
		visible,
		zoom,
		root,
		notice = null,
		onDismissNotice,
		onState,
		onOpenNew,
		onOpenLocal,
		onPagePointerDown,
		dimmed = false
	}: Props = $props();

	let surface: HTMLDivElement | undefined = $state();
	let urlInput: HTMLInputElement | undefined = $state();
	let findInput: HTMLInputElement | undefined = $state();
	let label = $state<string | null>(null);
	let urlField = $state('');
	let editing = $state(false);
	let loading = $state(false);
	let progress = $state(0);
	let canGoBack = $state(false);
	let canGoForward = $state(false);
	let currentUrl = $state('');
	let message = $state<string | null>(null);
	/** ログインの画面の知らせ(要件131 契約3)を、このタブで閉じた。 */
	let loginNoticeDismissed = $state(false);
	/** 今の URL の手元のファイル(無ければ Open Local File は灰色)。 */
	let localTarget = $state<LocalTarget | null>(null);
	let findOpen = $state(false);
	let findQuery = $state('');
	let lastRect = '';
	let appliedZoom: number | null = null;
	let zoomQueued = false;
	/** 最後に見た url の prop(タブの中身が外から差し替わったら移る)。null=まだ見ていない。 */
	let seenUrl: string | null = null;
	let shownState: boolean | null = null;
	/** 子の Web ビューに最後に当てた濃さ(作ったときは 1)。 */
	let appliedOpacity = 1;
	let disposed = false;
	let messageTimer: ReturnType<typeof setTimeout> | null = null;

	type StatePayload = {
		label: string;
		url: string | null;
		title: string | null;
		loading: boolean;
		canGoBack: boolean;
		canGoForward: boolean;
		progress: number;
	};

	function rectOf(): { x: number; y: number; width: number; height: number } | null {
		if (!surface) return null;
		// MainArea がグループの中身の場所をまだ測っていない枠(visibility: hidden・中央領域いっぱい)には重ねない(タブのリストにかぶる)。
		if (surface.closest<HTMLElement>('[data-tab-id]')?.style.visibility === 'hidden') return null;
		const r = surface.getBoundingClientRect();
		if (r.width <= 0 || r.height <= 0) return null;
		return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
	}

	let measureQueued = false;
	function queueMeasure() {
		if (measureQueued) return;
		measureQueued = true;
		requestAnimationFrame(() => {
			measureQueued = false;
			sendBounds();
		});
	}

	function sendBounds() {
		if (!label) return;
		const rect = rectOf();
		if (!rect) return;
		const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
		if (key === lastRect) return;
		lastRect = key;
		void invoke('web_tab_set_bounds', { label, rect }).catch(() => {});
	}

	function flash(text: string) {
		message = text;
		if (messageTimer) clearTimeout(messageTimer);
		messageTimer = setTimeout(() => (message = null), 4000);
	}

	/** 子の Web ビューを作る。作れたら true(作れなければ理由を帯の下に出す=契約4 の 3・4)。 */
	async function create(target: string): Promise<boolean> {
		await resetWebTabsOnce(() => invoke<number>('web_tab_reset_window'));
		await tick();
		const rect = rectOf() ?? { x: 0, y: 0, width: 1, height: 1 };
		try {
			// 表でないタブ(復元の裏のタブ)はキーボードのフォーカスを取らない。
			const focus = visible;
			const created = await invoke<{ label: string; url: string }>('web_tab_create', {
				url: target,
				rect,
				focus,
				root: root.length > 0 ? root : null
			});
			if (disposed) {
				void invoke('web_tab_close', { label: created.label }).catch(() => {});
				return false;
			}
			label = created.label;
			currentUrl = created.url;
			urlField = created.url;
			lastRect = '';
			shownState = null;
			appliedOpacity = 1;
			sendBounds();
			applyView();
			appliedZoom = null;
			queueZoom();
			message = null;
			return true;
		} catch (e) {
			message = String(e);
			return false;
		}
	}

	async function go() {
		const input = urlField;
		editing = false;
		if (!label) {
			await create(input);
			return;
		}
		try {
			const normalized = await invoke<string>('web_tab_navigate', { label, input });
			urlField = normalized;
			message = null;
		} catch (e) {
			message = String(e);
		}
	}

	function onUrlKey(event: KeyboardEvent) {
		// Issue #1034, #1084: the Escape that cancels a conversion and the Enter that confirms it are left to the IME.
		if (isImeKey(event)) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			void go();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			urlField = currentUrl;
			editing = false;
			urlInput?.blur();
		}
	}

	function act(action: 'back' | 'forward' | 'reload' | 'stop') {
		if (!label) return;
		void invoke('web_tab_go', { label, action }).catch(() => {});
	}

	function openInBrowser() {
		if (currentUrl.startsWith('https://')) void openUrl(currentUrl).catch(() => {});
	}

	function openLocal() {
		if (localTarget) onOpenLocal?.(localTarget);
	}

	// 契約6 の 2: 今の URL が root のリポジトリの blob / tree のページで、手元にあるときだけ Open Local File を押せる。
	let localQuery = 0;
	$effect(() => {
		const page = currentUrl;
		const base = root;
		const query = ++localQuery;
		if (!page.startsWith('https://') || base.length === 0) {
			localTarget = null;
			return;
		}
		void invoke<LocalTarget | null>('web_tab_local_file', { root: base, url: page })
			.then((found) => {
				if (query === localQuery) localTarget = found ?? null;
			})
			.catch(() => {
				if (query === localQuery) localTarget = null;
			});
	});

	/** Edit ▸ Find(契約7 の 2): 帯の下に検索の欄。 */
	export async function openFind() {
		findOpen = true;
		await tick();
		findInput?.focus();
		findInput?.select();
	}

	export function focusUrl() {
		urlInput?.focus();
		urlInput?.select();
	}

	function onFindKey(event: KeyboardEvent) {
		// Issue #1034, #1084: the Escape that cancels a conversion and the Enter that confirms it are left to the IME.
		if (isImeKey(event)) return;
		// Enter / Shift + Enter と Command + G で次・前へ(契約7 の 2)。Shift + Command + G はメニューの Go to Path が受ける。
		const { key, metaKey } = event;
		if (isShortcut({ key }, 'find.next') || isShortcut({ key, metaKey }, 'find.next-web')) {
			event.preventDefault();
			if (label && findQuery.length > 0) void invoke('web_tab_find', { label, query: findQuery, backwards: event.shiftKey });
		} else if (isShortcut({ key }, 'find.close')) {
			event.preventDefault();
			findOpen = false;
		}
	}

	/** ページの濃さ: 薄くされているときは本文と同じトークンの値(0〜1。範囲は Rust が収める)。読めなければ薄くしない。 */
	function pageOpacity(): number {
		if (!dimmed) return 1;
		const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--opacity-pane-dimmed'));
		return Number.isFinite(value) ? value : 1;
	}

	/**
	 * 見せる・隠すとページの濃さを、変わったときだけ 1 回の invoke で Rust へ渡す。濃さはネイティブのビューに当てる
	 * (ページへスクリプトは入れない)ので、変わったときだけ `opacity` を付ける。
	 */
	function applyView() {
		if (!label) return;
		const show = visible;
		const opacity = pageOpacity();
		const opacityChanged = opacity !== appliedOpacity;
		if (show === shownState && !opacityChanged) return;
		if (show && show !== shownState) {
			lastRect = '';
			sendBounds();
		}
		shownState = show;
		appliedOpacity = opacity;
		void invoke('web_tab_set_visible', { label, visible: show, ...(opacityChanged && { opacity }) }).catch(() => {});
	}

	$effect(() => {
		void dimmed;
		applyView();
	});

	$effect(() => {
		void visible;
		void label;
		applyView();
		if (active) queueMeasure();
	});

	/** 倍率は次のフレームで最後の値だけを当てる(タブの切り替えの途中の値を当てない)。 */
	function queueZoom() {
		if (zoomQueued) return;
		zoomQueued = true;
		requestAnimationFrame(() => {
			zoomQueued = false;
			const factor = zoom / 100;
			if (!label || factor === appliedZoom) return;
			appliedZoom = factor;
			void invoke('web_tab_zoom', { label, factor }).catch(() => {});
		});
	}

	$effect(() => {
		void zoom;
		void label;
		queueZoom();
	});

	// タブの中身の URL が外から差し替わった(タブの集合の読み直しなど)ときは、その URL へ移る。
	// ページの移動で出した値(onState)は今の URL と同じなので移らない。
	$effect(() => {
		const next = url;
		const first = seenUrl === null;
		if (next === seenUrl) return;
		seenUrl = next;
		if (first || !label || next.length === 0 || next === currentUrl) return;
		void invoke<string>('web_tab_navigate', { label, input: next }).catch((e) => (message = String(e)));
	});

	onMount(() => {
		const offs: Array<() => void> = [];
		let alive = true;
		void listen<StatePayload>('web_tab_state', (e) => {
			if (!label || e.payload.label !== label) return;
			loading = e.payload.loading;
			progress = e.payload.progress;
			canGoBack = e.payload.canGoBack;
			canGoForward = e.payload.canGoForward;
			if (e.payload.url) {
				currentUrl = e.payload.url;
				if (!editing) urlField = e.payload.url;
				if (e.payload.url.startsWith('https://')) onState?.(e.payload.url, e.payload.title ?? undefined);
			}
		}).then((off) => (alive ? offs.push(off) : off()));
		void listen<{ label: string; url: string }>('web_tab_open_new', (e) => {
			if (label && e.payload.label === label) onOpenNew?.(e.payload.url);
		}).then((off) => (alive ? offs.push(off) : off()));
		void listen<{ label: string; kind: string; host: string }>('web_tab_notice', (e) => {
			if (!label || e.payload.label !== label) return;
			flash(e.payload.kind === 'download' ? `Downloading in the browser: ${e.payload.host}` : `Opened in the browser: ${e.payload.host}`);
		}).then((off) => (alive ? offs.push(off) : off()));
		// Issue #926: 子の Web ビューの中の押下は HTML の pointer に届かないので、Rust がネイティブで拾って知らせる。
		void listen<{ label: string }>('web_tab_pointer_down', (e) => {
			if (label && e.payload.label === label) onPagePointerDown?.();
		}).then((off) => (alive ? offs.push(off) : off()));

		const observer = new ResizeObserver(() => queueMeasure());
		if (surface) observer.observe(surface);
		observer.observe(document.documentElement);
		window.addEventListener('resize', queueMeasure);
		// 契約1 の 3(分割の中): MainArea はこのタブの枠をグループの中身の場所へ style で重ねる。グループの位置だけが変わる
		// (同じ大きさの隣のグループへ移す・並びの組み替え)と大きさは変わらず ResizeObserver が鳴らないので、枠の style も見る。
		const panel = surface?.closest<HTMLElement>('[data-tab-id]') ?? null;
		const moved = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => queueMeasure());
		if (panel && moved) moved.observe(panel, { attributes: true, attributeFilter: ['style', 'hidden'] });
		// Issue #1091 の 6: 見え方が変わったら濃さのトークンを読み直す(新しい値が当たってから=次のフレーム)。
		let stopAppearance: (() => void) | null = null;
		void observeAppearance(() => requestAnimationFrame(() => !disposed && applyView())).then((off) =>
			alive ? (stopAppearance = off) : off()
		);

		if (url.length > 0) void create(url);
		else void tick().then(() => focusUrl());

		return () => {
			alive = false;
			disposed = true;
			for (const off of offs) off();
			observer.disconnect();
			moved?.disconnect();
			stopAppearance?.();
			window.removeEventListener('resize', queueMeasure);
			if (messageTimer) clearTimeout(messageTimer);
			if (label) void invoke('web_tab_close', { label }).catch(() => {});
		};
	});
</script>

<div class="web-tab" data-testid="web-tab">
	<div class="web-strip" role="toolbar" aria-label="Web page">
		<button type="button" class="web-btn" title="Back" aria-label="Back" disabled={!canGoBack} onclick={() => act('back')}
			><Icon name="arrow-l" /></button
		>
		<button type="button" class="web-btn" title="Forward" aria-label="Forward" disabled={!canGoForward} onclick={() => act('forward')}
			><Icon name="arrow-r" /></button
		>
		{#if loading}
			<button type="button" class="web-btn" title="Stop" aria-label="Stop" onclick={() => act('stop')}><Icon name="x" /></button>
		{:else}
			<button type="button" class="web-btn" title="Reload" aria-label="Reload" disabled={!label} onclick={() => act('reload')}
				><Icon name="restart" /></button
			>
		{/if}
		<div class="web-url-wrap">
			<input
				class="web-url"
				type="text"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				placeholder="Enter a URL (https://github.com/…)"
				bind:this={urlInput}
				bind:value={urlField}
				onfocus={() => (editing = true)}
				onblur={() => (editing = false)}
				onkeydown={onUrlKey}
			/>
			{#if loading}
				<div class="web-progress" style="width: {Math.max(5, Math.round(progress * 100))}%"></div>
			{/if}
		</div>
		<button type="button" class="web-btn web-text" title="Open Local File" disabled={!localTarget} onclick={openLocal}
			>Open Local File</button
		>
		<button type="button" class="web-btn web-text" title="Open in Browser" disabled={!currentUrl} onclick={openInBrowser}
			>Open in Browser</button
		>
	</div>
	{#if findOpen}
		<div class="web-find">
			<input
				class="web-url"
				type="text"
				placeholder="Find in page"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				bind:this={findInput}
				bind:value={findQuery}
				onkeydown={onFindKey}
			/>
			<button type="button" class="web-btn web-text" onclick={() => (findOpen = false)}>Done</button>
		</div>
	{/if}
	{#if message}
		<div class="web-message" role="status">{message}</div>
	{/if}
	{#if notice}
		<div class="web-message web-notice" role="status">
			<span class="web-notice-text">{notice}</span>
			<button type="button" class="web-btn" title="Dismiss" aria-label="Dismiss" onclick={() => onDismissNotice?.()}
				><Icon name="x" /></button
			>
		</div>
	{/if}
	{#if !loginNoticeDismissed && isLoginPage(currentUrl)}
		<div class="web-message web-notice web-login-notice" role="status">
			<span class="web-notice-text">Passkeys do not work in Vellis.</span>
			<button type="button" class="web-btn web-text" onclick={openInBrowser}>Open in Browser</button>
			<button type="button" class="web-btn" title="Dismiss" aria-label="Dismiss" onclick={() => (loginNoticeDismissed = true)}
				><Icon name="x" /></button
			>
		</div>
	{/if}
	<div class="web-surface" bind:this={surface} data-testid="web-surface"></div>
</div>

<style>
	.web-tab {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}

	.web-strip,
	.web-find {
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 4px 8px;
		border-bottom: 1px solid var(--color-border);
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
		font-size: var(--text-sm);
		flex-shrink: 0;
	}

	.web-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 26px;
		min-width: 26px;
		padding: 0 6px;
		border: 1px solid transparent;
		border-radius: 6px;
		background: transparent;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}

	.web-btn:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
	}

	.web-btn:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.web-url-wrap {
		position: relative;
		flex: 1 1 auto;
		min-width: 0;
	}

	.web-url {
		width: 100%;
		height: 26px;
		box-sizing: border-box;
		font: inherit;
		font-family: var(--font-mono);
		padding: 0 8px;
		border: 1px solid var(--color-border-strong);
		border-radius: 6px;
		background-color: var(--color-bg-raised);
		color: var(--color-text-primary);
	}

	.web-url:focus {
		border-color: var(--color-accent);
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -1px;
	}

	.web-progress {
		position: absolute;
		left: 0;
		bottom: 0;
		height: 2px;
		background-color: var(--color-accent);
	}

	.web-message {
		padding: 2px 12px;
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		background-color: var(--color-bg-raised);
		border-bottom: 1px solid var(--color-border);
		flex-shrink: 0;
	}

	.web-notice {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-right: 4px;
	}

	.web-notice-text {
		flex: 1 1 auto;
		min-width: 0;
	}

	.web-surface {
		flex: 1 1 auto;
		min-height: 0;
		background-color: var(--color-bg-primary);
	}
</style>
