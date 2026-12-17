<script lang="ts">
	/**
	 * TMUX パネルの中身(要件95 契約1・3・4・5・6・9・10)。見出し・畳み・高さはパネルの持ち場(Sidebar)。
	 *
	 * - 一覧は Rust の `tmux_list`(root の下のセッション。「全部を出す」なら全部)。読むのは mount のとき・`active` の間
	 *   TMUX_REFRESH_INTERVAL_MS ごと・作る / 終わらせる / 全部を出すの直後。失敗したら前の一覧を残して 1 行で知らせる
	 * - #1073: ほかの窓(Agents の窓など)での改名の知らせ `TMUX_SESSION_RENAMED_EVENT`(全窓へ出る)を mount の間聞き、
	 *   知らせ 1 回につき一覧を 1 回読む(`active` を問わない。定期の読みは始めない)。知らせを受けたときの root が ssh なら
	 *   読まない(手元の改名はそのマシンの一覧に関わらない)。読みの途中の知らせも捨てない(遅い前の答えは generation で捨てる)
	 * - #1073(残り): 行の下の段(Claude Code の名前=ペインのタイトル)は `/rename` のあと少し遅れて変わるので、Rust がタイトルの
	 *   変わるのを見張って出す知らせ `TMUX_PANES_RETITLED_EVENT`(全窓へ出る)も聞き、改名の知らせと同じ決まりで一覧を 1 回読む
	 * - 帯: 「+」(シェル)・「▾」(Claude Code / Codex)・「全部を出す」。tmux が無い・ssh の root のときは灰色
	 * - 行のクリック=開く(`onOpen(名前, false)`)。右クリック=Open / Open and Detach Others / Rename Session… / End Session…
	 * - Rename Session…(契約14): その行の名前のところが入力欄になる。Enter で `tmux_rename_session`(今の名前と入力の値)・
	 *   Escape と入力欄の外の pointerdown でやめる。開いているタブの付け替えは Rust の全窓イベントでページがする(ここは一覧を取り直すだけ)
	 * - 名前の入力欄(既定値= Rust が決めた defaultName)。Enter で `tmux_new_session`、Escape でやめる
	 * - Web 側から送るのは名前・起動の種類(3 値)・真偽だけ(契約11 の 1)。tmux の設定には触れない(契約12 の 4)
	 * - 文言は英語(要件51)
	 * - 要件108: ssh の root の窓では、Rust がそのマシン(`listing.host`)の root の下のセッションを返す。行・作る・終わらせるは
	 *   手元と同じ部品で、開くは `onOpen(名前, detachOthers, host)`・終わらせるは `{ session, remote: true }`・Rename Session… は灰色。
	 *   取り直しは TMUX_REMOTE_REFRESH_INTERVAL_MS ごと・前の読みが終わる前に次を始めない・作る / 終わらせる / 開くの直後にすぐ。
	 *   読みの途中に来た刻みは捨てて次の刻みで読む。操作の直後の取り直しは、読みの途中なら終わった直後に 1 回(active の間だけ。#1021)。
	 *   読めない(`remoteFailure`)・tmux が無いときは行の代わりに 1 行を出し、「+」と ▾ を灰色にする
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { message } from '@tauri-apps/plugin-dialog';
	import { invoke } from '$lib/ipc';
	import { listen } from '$lib/events';
	import {
		END_SESSION_BUTTON,
		END_SESSION_CANCEL,
		END_SESSION_TITLE,
		TMUX_EMPTY_IN_FOLDER_MESSAGE,
		TMUX_EMPTY_MESSAGE,
		TMUX_INSTALL_HINT,
		TMUX_LAUNCH_LABELS,
		TMUX_NOT_INSTALLED_MESSAGE,
		TMUX_PANEL_STORAGE_KEY,
		TMUX_REFRESH_INTERVAL_MS,
		TMUX_REMOTE_REFRESH_INTERVAL_MS,
		TMUX_PANES_RETITLED_EVENT,
		TMUX_SESSION_RENAMED_EVENT,
		endSessionMessage,
		openedBadge,
		parseTmuxPanelState,
		serializeTmuxPanelState,
		type TmuxLaunch,
		type TmuxListing,
		type TmuxSessionRow
	} from '$lib/tmux-panel';
	import { REMOTE_TMUX_NOT_INSTALLED_MESSAGE } from '$lib/dashboard-tmux';
	import { phaseReason } from '$lib/agents/snapshot';
	import { ClaudeRenameHeldLines } from '$lib/claude-rename';

	let {
		rootUri,
		active,
		onOpen
	}: {
		/** 窓の root(ssh:// なら Rust が remote と答える)。変わったら読み直す。 */
		rootUri: string | null;
		/** 真の間だけ定期的に読み直す(パネルが表に出ていて窓が前面=契約4 の 5)。 */
		active: boolean;
		/** 行のクリック・Open・Open and Detach Others・作った直後。ssh の root の窓では 3 つ目にそのマシン(要件108)。 */
		onOpen: (session: string, detachOthers: boolean, host?: string) => void;
	} = $props();

	function readShowAll(): boolean {
		try {
			return parseTmuxPanelState(localStorage.getItem(TMUX_PANEL_STORAGE_KEY)).showAll;
		} catch {
			return false;
		}
	}

	let listing = $state<TmuxListing | null>(null);
	let error = $state<string | null>(null);
	let showAll = $state(readShowAll());

	let nameOpen = $state(false);
	let nameValue = $state('');
	let nameError = $state<string | null>(null);
	let launch = $state<TmuxLaunch>('shell');
	let nameInput: HTMLInputElement | undefined = $state();
	/** openNameInput が一覧の届く前に呼ばれた(File ▸ New tmux Session でパネルを出した直後)。 */
	let pendingLaunch: TmuxLaunch | null = null;

	type Menu = { kind: 'agent' } | { kind: 'row'; row: TmuxSessionRow; x: number; y: number };
	let menu = $state<Menu | null>(null);

	/** 契約14: 名前を変えている行(id は一覧の取り直しをまたいで変わらない)。from は選んだときの名前=Rust に送る今の名前。 */
	let renaming = $state<{ id: string; from: string } | null>(null);
	let renameValue = $state('');
	let renameError = $state<string | null>(null);
	let renameInput: HTMLInputElement | undefined = $state();
	/** 要件116 契約6: このパネルの改名で Claude Code に `/rename` を送らなかったときの 1 行(行の名前ごと)。 */
	const heldLines = new ClaudeRenameHeldLines();
	let panelEl: HTMLDivElement | undefined = $state();

	/** 要件108 契約7: ssh の root の窓か(取り直しの間隔・重ねないの判定)。Rust の答えを待たずに窓の root で決める。 */
	const sshRoot = $derived(rootUri?.startsWith('ssh://') ?? false);
	/** 要件108: ssh の root の窓で、Rust がそのマシンを読んだ答え(行き先は `listing.host`)。 */
	const remoteHost = $derived(listing?.host ?? null);
	/** 要件108 契約8: そのマシンにつながらない・読めないときの 1 行(Rust の remote_tmux_failure_message の文)。 */
	const remoteFailure = $derived(phaseReason(listing?.remoteFailure));
	const blocked = $derived(listing === null || !listing.available || remoteFailure !== null);
	const showAllDisabled = $derived(listing !== null && !listing.available);
	/** #1004: 効いている Show all。ssh の root の窓では常に false(手元の値 showAll と控えは保つ)。 */
	const listShowAll = $derived(sshRoot ? false : showAll);

	function messageOf(err: unknown): string {
		return err instanceof Error ? err.message : String(err);
	}

	let generation = 0;
	/**
	 * 要件108 契約7: ssh の root の窓では読みを重ねない。読みの途中に来た取り直しは、`queue` が真(操作の直後)なら終わった
	 * 直後に 1 回読み(ssh の root で active の間だけ)、偽(定期の刻み)なら捨てて次の刻みで読む(#1021)。手元の root は重ねてよい。
	 */
	let reading = false;
	let readAgain = false;
	async function refresh(queue = true): Promise<void> {
		if (reading && sshRoot) {
			if (queue) readAgain = true;
			return;
		}
		const mine = ++generation;
		reading = true;
		try {
			const next = await invoke<TmuxListing>('tmux_list', { showAll: listShowAll });
			if (mine !== generation) return;
			listing = next;
			error = null;
			// The row being renamed went away (ended elsewhere): nothing is left to rename.
			if (renaming && !next.rows.some((r) => r.id === renaming?.id)) closeRename();
			if (pendingLaunch !== null) {
				const wanted = pendingLaunch;
				pendingLaunch = null;
				openNameInput(wanted);
			}
		} catch (err) {
			if (mine !== generation) return;
			error = messageOf(err);
		} finally {
			if (mine === generation) {
				reading = false;
				const again = readAgain && sshRoot && active;
				readAgain = false;
				if (again) void refresh();
			}
		}
	}

	// 契約4 の 5: active の間だけ取り直す(真になったらすぐ 1 回)。active でない mount でも一覧を 1 回は読む。
	let loadedOnce = false;
	$effect(() => {
		if (!active) {
			if (!loadedOnce) {
				loadedOnce = true;
				untrack(() => void refresh());
			}
			return;
		}
		loadedOnce = true;
		untrack(() => void refresh());
	});

	// 間隔は手元 TMUX_REFRESH_INTERVAL_MS・ssh の root TMUX_REMOTE_REFRESH_INTERVAL_MS(要件108 契約7)。root が変わったら刻み直す。
	$effect(() => {
		if (!active) return;
		const interval = sshRoot ? TMUX_REMOTE_REFRESH_INTERVAL_MS : TMUX_REFRESH_INTERVAL_MS;
		const timer = setInterval(() => void refresh(false), interval);
		return () => clearInterval(timer);
	});

	/** 開く(行・Open・Open and Detach Others・作った直後)。ssh の root ならそのマシンを付け、すぐ取り直す(要件108 契約4・7)。 */
	function open(session: string, detachOthers: boolean) {
		if (remoteHost === null) {
			onOpen(session, detachOthers);
			return;
		}
		onOpen(session, detachOthers, remoteHost);
		void refresh();
	}

	/**
	 * 要件108: タブがこの窓の ssh の root のマシンに attach した後(Rust がタブを数えた後)に呼ぶ。開いた印(here)を次の
	 * 定期の読みまで待たせない(開いた直後の取り直しは attach より先に終わることがある)。読みの途中なら終わった直後に 1 回。
	 */
	export function tabAttached(): void {
		if (active && sshRoot) void refresh();
	}

	/**
	 * 要件110 契約3: Agents のパネルで行を終わらせた後に、一覧をすぐ読み直す(読むだけ。ssh の root では今の読み方=重ねない)。
	 */
	export function refreshSessions(): void {
		void refresh();
	}

	/**
	 * 要件108: root を替えたとき(ssh の root が関わる切り替え)、前の root の一覧・メニュー・入力欄を捨て(答えが来るまで行は無く
	 * 「+」・▾ は灰色)、読みの途中の印を戻して新しい root ですぐ読む(前の読みの遅い答えは generation で捨てる)。
	 */
	function forgetRoot() {
		generation++;
		reading = false;
		readAgain = false;
		listing = null;
		error = null;
		menu = null;
		pendingLaunch = null;
		closeNameInput();
		closeRename();
	}

	// root が変わったら読み直す(最初の 1 回は上の effect が読む)。手元どうしの切り替えは一覧を残したまま読み直す(要件95)。
	let lastRoot: string | null | undefined = undefined;
	$effect(() => {
		const root = rootUri;
		if (lastRoot !== undefined && lastRoot !== root) {
			const wasSsh = lastRoot?.startsWith('ssh://') ?? false;
			untrack(() => {
				if (wasSsh || sshRoot) forgetRoot();
				void refresh();
			});
		}
		lastRoot = root;
	});

	function setShowAll(value: boolean) {
		showAll = value;
		try {
			localStorage.setItem(TMUX_PANEL_STORAGE_KEY, serializeTmuxPanelState({ showAll: value }));
		} catch {
			// 控えられなくても今の窓では効く。
		}
		void refresh();
	}

	/** File ▸ New tmux Session と「+」「▾」: 名前の入力欄を開く。tmux が無い・ssh の root では開かない(パネルを出すだけ)。 */
	export function openNameInput(what: TmuxLaunch = 'shell'): void {
		menu = null;
		if (listing === null) {
			pendingLaunch = what;
			return;
		}
		if (blocked) return;
		launch = what;
		nameValue = listing.defaultName;
		nameError = null;
		if (nameOpen) {
			// Already open (+ pressed again): keep the field, take the focus back.
			void tick().then(() => {
				nameInput?.focus();
				nameInput?.select();
			});
		}
		nameOpen = true;
	}

	/** The field takes the focus as soon as it is drawn (File ▸ New tmux Session・+・▾). */
	function focusOnMount(node: HTMLInputElement) {
		node.focus();
		node.select();
	}

	function closeNameInput() {
		nameOpen = false;
		nameError = null;
	}

	let creating = false;
	async function createSession() {
		if (creating) return;
		creating = true;
		try {
			const created = await invoke<{ id: string; name: string }>('tmux_new_session', { name: nameValue, launch });
			closeNameInput();
			// An ssh root's open() reads the listing again itself.
			open(created?.name ?? nameValue, false);
			if (remoteHost === null) void refresh();
		} catch (err) {
			nameError = messageOf(err);
		} finally {
			creating = false;
		}
	}

	function onNameKey(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			void createSession();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			closeNameInput();
		}
	}

	function toggleAgentMenu() {
		menu = menu?.kind === 'agent' ? null : { kind: 'agent' };
	}

	function openRowMenu(event: MouseEvent, row: TmuxSessionRow) {
		event.preventDefault();
		const box = panelEl?.getBoundingClientRect();
		menu = { kind: 'row', row, x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
	}

	function openFromMenu(row: TmuxSessionRow, detachOthers: boolean) {
		menu = null;
		open(row.name, detachOthers);
	}

	/** 契約14 の 2: その行の名前のところを、今の名前の入った入力欄にする(フォーカス・全選択は focusOnMount)。 */
	function startRename(row: TmuxSessionRow) {
		menu = null;
		// 要件108 (d): ssh の root の窓では名前を変えない。
		if (remoteHost !== null) return;
		renaming = { id: row.id, from: row.name };
		renameValue = row.name;
		renameError = null;
	}

	function closeRename() {
		renaming = null;
		renameError = null;
	}

	let renamingBusy = false;
	/** 契約14 の 3・4: 名前の決まり(空・重なり・同じ・一覧に無い)は Rust が決める。ここは書いたまま送り、Err を 1 行で出す。 */
	async function submitRename() {
		if (!renaming || renamingBusy) return;
		renamingBusy = true;
		const target = renaming;
		// 要件116 契約6: 知らせ(全部の窓に届く)のうち、このパネルの改名のものだけを出すため、送る前に覚える。
		heldLines.remember(target.from);
		try {
			await invoke<string>('tmux_rename_session', { session: target.from, name: renameValue });
			if (renaming === target) closeRename();
			void refresh();
		} catch (err) {
			// 要件116 判断の記録 13 ②: 改名しなかったので、この名前の知らせはこのパネルのものでない。
			heldLines.forget(target.from);
			if (renaming === target) renameError = messageOf(err);
		} finally {
			renamingBusy = false;
		}
	}

	function onRenameKey(event: KeyboardEvent) {
		if (event.isComposing) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			void submitRename();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			closeRename();
		}
	}

	/** 契約9: 確認の後だけ終わらせる。 */
	async function endSession(row: TmuxSessionRow) {
		menu = null;
		// 要件108: 確認の間に root が替わったら、前の root の行は終わらせない(行き先も確認を出したときのまま)。
		const root = rootUri;
		const remote = remoteHost !== null;
		// One `message` sheet (AC-769-1): only the End Session answer ends it; Cancel, Esc, anything else does not.
		let confirmed = false;
		try {
			const answer = await message(endSessionMessage(row.name), {
				title: END_SESSION_TITLE,
				kind: 'warning',
				buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL }
			});
			confirmed = answer === END_SESSION_BUTTON;
		} catch (err) {
			// No dialog, no ending.
			error = messageOf(err);
		}
		if (!confirmed || root !== rootUri) return;
		try {
			await invoke('tmux_kill_session', remote ? { session: row.name, remote: true } : { session: row.name });
		} catch (err) {
			error = messageOf(err);
		}
		void refresh();
	}

	// メニューの外を押す・Escape で閉じる。名前の変更は入力欄の外を押すとやめる(契約14 の 2)。
	function onWindowPointerDown(event: PointerEvent) {
		const target = event.target as Node | null;
		if (renaming && !(target && renameInput?.contains(target))) closeRename();
		if (!menu) return;
		if (target && panelEl?.querySelector('[role="menu"]')?.contains(target)) return;
		if (target instanceof Element && target.closest('[data-tmux-menu-trigger]')) return;
		menu = null;
	}

	function onWindowKey(event: KeyboardEvent) {
		if (menu && event.key === 'Escape') menu = null;
	}

	/**
	 * #1073: 改名の知らせ・ペインのタイトルが変わった知らせ(`event`)で一覧を 1 回読む(`active` を問わない)。ssh の root かは
	 * 受けたときの root で決める。返す関数で聞くのをやめる(`listen` の答えの前でも、答えが来たらすぐやめる)。`listen` が失敗しても投げない。
	 */
	function listenToReread(event: string): () => void {
		let stopped = false;
		let unlisten: (() => void) | null = null;
		listen(event, () => {
			if (!stopped && !sshRoot) void refresh();
		})
			.then((stop) => {
				if (stopped) stop();
				else unlisten = stop;
			})
			.catch(() => {});
		return () => {
			stopped = true;
			unlisten?.();
		};
	}

	onMount(() => {
		const unlistenHeld = heldLines.subscribe();
		const unlistenRenamed = listenToReread(TMUX_SESSION_RENAMED_EVENT);
		const unlistenRetitled = listenToReread(TMUX_PANES_RETITLED_EVENT);
		return () => {
			generation++;
			unlistenHeld();
			unlistenRenamed();
			unlistenRetitled();
		};
	});
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKey} />

<div class="tmux-panel" bind:this={panelEl}>
	<div class="tmux-bar">
		<button
			type="button"
			class="tmux-bar-button"
			data-testid="tmux-new"
			title="New tmux Session"
			aria-label="New tmux Session"
			disabled={blocked}
			onclick={() => openNameInput('shell')}>+</button
		>
		<button
			type="button"
			class="tmux-bar-button"
			data-testid="tmux-new-agent"
			data-tmux-menu-trigger
			title="New tmux Session with an Agent"
			aria-label="New tmux Session with an Agent"
			aria-haspopup="menu"
			aria-expanded={menu?.kind === 'agent'}
			disabled={blocked}
			onclick={toggleAgentMenu}>▾</button
		>
		{#if !sshRoot}
			<label class="tmux-show-all">
				<input
					type="checkbox"
					data-testid="tmux-show-all"
					checked={showAll}
					disabled={showAllDisabled}
					onchange={(event) => setShowAll((event.currentTarget as HTMLInputElement).checked)}
				/>
				Show All
			</label>
		{/if}
	</div>

	{#if menu?.kind === 'agent'}
		<div class="tmux-menu tmux-menu-agent" role="menu">
			{#each ['claude', 'codex'] as const as what (what)}
				<button type="button" class="tmux-menu-item" role="menuitem" onclick={() => openNameInput(what)}
					>{TMUX_LAUNCH_LABELS[what]}</button
				>
			{/each}
		</div>
	{/if}

	{#if nameOpen}
		<div class="tmux-name">
			<input
				bind:this={nameInput}
				use:focusOnMount
				class="tmux-name-input"
				data-testid="tmux-name-input"
				type="text"
				aria-label="Session Name"
				placeholder="Session Name"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				value={nameValue}
				oninput={(event) => {
					nameValue = (event.currentTarget as HTMLInputElement).value;
					nameError = null;
				}}
				onkeydown={onNameKey}
			/>
			{#if launch !== 'shell'}
				<span class="tmux-name-launch">{TMUX_LAUNCH_LABELS[launch]}</span>
			{/if}
			{#if nameError}
				<p class="tmux-name-error" data-testid="tmux-name-error" role="alert">{nameError}</p>
			{/if}
		</div>
	{/if}

	{#if error}
		<p class="tmux-error" data-testid="tmux-error" role="status">{error}</p>
	{/if}

	{#if remoteFailure !== null}
		<!-- 要件108 契約8: 最後に読めた行は出さない(古い行を押させない)。 -->
		<div class="tmux-notice" data-testid="tmux-notice">
			<p>{remoteFailure}</p>
		</div>
	{:else if listing && !listing.available}
		<div class="tmux-notice" data-testid="tmux-notice">
			{#if remoteHost !== null}
				<p>{REMOTE_TMUX_NOT_INSTALLED_MESSAGE}</p>
			{:else}
				<p>{TMUX_NOT_INSTALLED_MESSAGE}</p>
				<p>{TMUX_INSTALL_HINT}</p>
			{/if}
		</div>
	{:else if listing && listing.rows.length === 0}
		<p class="tmux-empty" data-testid="tmux-empty">{listShowAll ? TMUX_EMPTY_MESSAGE : TMUX_EMPTY_IN_FOLDER_MESSAGE}</p>
	{:else if listing}
		<div class="tmux-list">
			{#each listing.rows as row (row.id)}
				{#if renaming?.id === row.id}
					<!-- 契約14 の 2: 名前を変えている間は開かない行(input を button の中に置かない)。 -->
					<div class="tmux-row tmux-row-renaming" data-testid="tmux-row-{row.id}">
						{@render rowLine(row, true)}
						{#if renameError}
							<p class="tmux-rename-error" data-testid="tmux-rename-error" role="alert">{renameError}</p>
						{/if}
						{@render rowDetails(row)}
					</div>
				{:else}
					<button
						type="button"
						class="tmux-row"
						data-testid="tmux-row-{row.id}"
						onclick={() => open(row.name, false)}
						oncontextmenu={(event) => openRowMenu(event, row)}
					>
						{@render rowLine(row, false)}
						{@render rowDetails(row)}
					</button>
				{/if}
				{@const held = heldLines.lineFor(row.name)}
				{#if held}
					<p class="tmux-rename-held" data-testid="tmux-rename-held-{row.id}" role="status">{held}</p>
				{/if}
			{/each}
		</div>
	{/if}

	{#if menu?.kind === 'row'}
		{@const row = menu.row}
		<div class="tmux-menu" role="menu" style="left: {menu.x}px; top: {menu.y}px">
			<button type="button" class="tmux-menu-item" role="menuitem" onclick={() => openFromMenu(row, false)}>Open</button>
			<button type="button" class="tmux-menu-item" role="menuitem" onclick={() => openFromMenu(row, true)}
				>Open and Detach Others</button
			>
			<button
				type="button"
				class="tmux-menu-item"
				role="menuitem"
				disabled={remoteHost !== null}
				aria-disabled={remoteHost !== null}
				onclick={() => startRename(row)}>Rename Session…</button
			>
			<button type="button" class="tmux-menu-item" role="menuitem" onclick={() => void endSession(row)}
				>End Session…</button
			>
		</div>
	{/if}
</div>

{#snippet rowLine(row: TmuxSessionRow, editing: boolean)}
	{@const badge = openedBadge(row.opened)}
	<span class="tmux-row-line">
		{#if editing}
			<input
				bind:this={renameInput}
				use:focusOnMount
				class="tmux-rename-input"
				data-testid="tmux-rename-input"
				type="text"
				aria-label="Session Name"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				value={renameValue}
				oninput={(event) => {
					renameValue = (event.currentTarget as HTMLInputElement).value;
					renameError = null;
				}}
				onkeydown={onRenameKey}
			/>
		{:else}
			<span class="tmux-row-name">{row.name}</span>
		{/if}
		{#if badge}
			<span class="tmux-row-opened"><span aria-hidden="true">{badge.symbol}</span> {badge.text}</span>
		{/if}
		<span class="tmux-row-age">{row.age}</span>
	</span>
{/snippet}

{#snippet rowDetails(row: TmuxSessionRow)}
	{#if row.title}
		<span class="tmux-row-title">{row.title}</span>
	{/if}
	<span class="tmux-row-folder">{row.folder}</span>
{/snippet}

<style>
	.tmux-panel {
		position: relative;
		flex: 1;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background-color: var(--color-bg-base);
		font-size: var(--text-md);
		color: var(--color-text-secondary);
	}

	.tmux-bar {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
	}

	.tmux-bar-button {
		min-width: 24px;
		height: 22px;
		padding: 0 var(--space-1);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		cursor: pointer;
	}

	.tmux-bar-button:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.tmux-bar-button:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.tmux-show-all {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-left: auto;
		font-size: var(--text-sm);
	}

	.tmux-name {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
		padding: 0 var(--space-2) var(--space-1);
	}

	.tmux-name-input {
		flex: 1;
		min-width: 0;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: inherit;
	}

	.tmux-name-launch {
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.tmux-name-error,
	.tmux-rename-error,
	.tmux-error {
		flex-basis: 100%;
		margin: 0;
		padding: 0 var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-danger);
	}

	/* 行の中の 1 行は行の余白に揃える(帯の下の 1 行のような左右の余白を足さない)。 */
	.tmux-rename-error {
		padding: 0;
	}

	/* 要件116 契約6: 改名した行の下の 1 行(行の左右の余白に揃える)。 */
	.tmux-rename-held {
		margin: 0;
		padding: 0 8px 4px;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.tmux-notice,
	.tmux-empty {
		margin: 0;
		padding: var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.tmux-notice p {
		margin: 0;
	}

	.tmux-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 6px;
	}

	.tmux-row {
		display: flex;
		flex-direction: column;
		gap: 2px;
		box-sizing: border-box;
		width: 100%;
		padding: 4px 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-secondary);
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: background-color var(--duration-fast) var(--ease-out);
	}

	/* 名前を変えている行は押して開かない(契約14 の 2)。 */
	.tmux-row-renaming {
		cursor: default;
	}

	/* 新しいセッションの名前の入力欄(.tmux-name-input)と同じトークン。上下の負の余白で枠と余白の分を打ち消し、行の高さを変えない。 */
	.tmux-rename-input {
		flex: 1;
		min-width: 0;
		margin: -3px 0;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
		font: inherit;
	}

	.tmux-row:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.tmux-row:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.tmux-row-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	.tmux-row-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-primary);
	}

	.tmux-row-opened {
		font-size: var(--text-xs);
		color: var(--color-accent-text);
		white-space: nowrap;
	}

	.tmux-row-age {
		margin-left: auto;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
		white-space: nowrap;
	}

	.tmux-row-title,
	.tmux-row-folder {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-sm);
	}

	.tmux-row-folder {
		color: var(--color-text-muted);
		font-family: var(--font-mono);
	}

	.tmux-menu {
		position: absolute;
		z-index: 100;
		min-width: 180px;
		padding: 5px;
		border-radius: var(--radius-md);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
	}

	.tmux-menu-agent {
		left: var(--space-2);
		top: 30px;
	}

	.tmux-menu-item {
		display: flex;
		align-items: center;
		box-sizing: border-box;
		width: 100%;
		height: 26px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-primary);
		font: inherit;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}

	.tmux-menu-item:hover:not(:disabled) {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.tmux-menu-item:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.tmux-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}
</style>
