<script lang="ts">
	/**
	 * The Sessions panel (req 111 contracts 1〜6・7・10・14): the tmux sessions and the agents' sessions outside tmux of the
	 * window's root, in one list. It replaces the tmux panel (req 95) and the Agents panel (req 102); the heading, folding
	 * and height belong to the panel's slot (Sidebar).
	 *
	 * - One read = `agent_panel_list` (Show All: `{ showAll: true }`), then, once it answered, `tmux_list({ showAll })`. The
	 *   rows are `buildSessionRows` of the two answers: one row per tmux session (its kind is decided from what runs in its
	 *   panes on every read, never kept), a child row per agent when a session runs two or more, and one row per agent no
	 *   tmux session holds. A failure of one list keeps the other read.
	 * - Read once when the panel comes and when the root changes; while the panel is in front and the window focused,
	 *   every TMUX_REFRESH_INTERVAL_MS (an ssh root: TMUX_REMOTE_REFRESH_INTERVAL_MS, never two reads at once, req 108);
	 *   at once when it comes back to the front; once for each TMUX_SESSION_RENAMED_EVENT・TMUX_PANES_RETITLED_EVENT, and
	 *   for each AGENTS_SNAPSHOT_EVENT while the panel is in front and the window focused (req 95 contract 4 no 5) — none
	 *   of them in an ssh root's window: those lists are this Mac's.
	 * - "+" and `openLaunchMenu()` (File ▸ New Session…) open the Claude Code / Codex / Terminal menu; a choice is handed to
	 *   `onCreate(launch)` (the page makes the session with its default name and opens it). No name is asked ((f)).
	 * - A tmux session's row: a press opens it (`onOpenTmux`); its menu = Open・Open and Detach Others・Copy Folder Path・
	 *   Rename Session…・End Session… (kill-session, req 95 contract 9). An agent's row (a child row, or one outside tmux):
	 *   a press and its menu are req 102・103・109・110・116's (`openAgentRow`・`agentRowMenuItems`・`endAgentRow`).
	 * - An ssh root's window (req 108): the machine's sessions, Show All has no effect, an agent's Rename Session… is greyed. Each
	 *   list that cannot be read loses its rows for one line: the machine's tmux → no row at all, its line only, "+"
	 *   greyed; only the agents' list → the agents' rows go, the tmux rows stay, the line is agents-notice's.
	 * - Issue #1080: what tmux gave (names, titles, folders, failures) is sanitized for display only; opening, ending,
	 *   renaming and `heldLines` use the raw `tmux.name`.
	 * - The words are English (req 51).
	 */
	import { onMount, untrack } from 'svelte';
	import BackgroundMark, { placeText } from './BackgroundMark.svelte';
	import { message } from '@tauri-apps/plugin-dialog';
	import { listen as listenTauri } from '@tauri-apps/api/event';
	import { invoke } from '$lib/ipc';
	import { listen } from '$lib/events';
	import {
		END_SESSION_BUTTON,
		END_SESSION_CANCEL,
		END_SESSION_TITLE,
		TMUX_INSTALL_HINT,
		TMUX_LAUNCH_LABELS,
		TMUX_NOT_INSTALLED_MESSAGE,
		TMUX_PANEL_STORAGE_KEY,
		TMUX_PANES_RETITLED_EVENT,
		TMUX_REFRESH_INTERVAL_MS,
		TMUX_REMOTE_REFRESH_INTERVAL_MS,
		TMUX_SESSION_RENAMED_EVENT,
		endSessionMessage,
		openedBadge,
		parseTmuxPanelState,
		serializeTmuxPanelState,
		type TmuxLaunch,
		type TmuxListing,
		type TmuxSessionRow
	} from '$lib/tmux-panel';
	import { sshRootTarget } from '$lib/terminal-remote-drop';
	import {
		AGENTS_PANEL_NOTICE_MS,
		agentPanelFolderPath,
		agentPanelLaunchState,
		agentPanelRowView,
		type AgentPanelListing
	} from '$lib/agents/agent-panel';
	import { openAgentRow } from '$lib/agents/agent-panel-open';
	import { endAgentRow } from '$lib/agents/agent-end';
	import { agentRowMenuItems, placeRowMenu, type AgentRowMenuItem } from '$lib/agents/agent-row-menu';
	import { agentRowTmuxSession } from '$lib/agents/agent-rename';
	import { AgentRowRenameInput, selectOnMount } from '$lib/agents/agent-rename-input.svelte';
	import { statusColorToken } from '$lib/agents/status-color';
	import { ClaudeRenameHeldLines } from '$lib/claude-rename';
	import { isImeKey } from '$lib/ime-key';
	import { sanitizeUntrustedMessage, sanitizeUntrustedText } from '$lib/untrusted-text';
	import {
		AGENTS_SNAPSHOT_EVENT,
		OUTSIDE_TMUX_HINT,
		OUTSIDE_TMUX_MARK,
		isBackgroundSession,
		phaseReason,
		type AgentRow
	} from '$lib/agents/snapshot';
	import {
		AGENT_VIEW_MARK,
		SESSION_KIND_LABELS,
		SESSION_KIND_MARKS,
		SESSIONS_EMPTY_MESSAGE,
		buildSessionRows,
		sessionRowMenuItems,
		type SessionKind,
		type SessionRow
	} from '$lib/sessions/session-rows';

	let {
		rootUri,
		active = true,
		windowFocused = true,
		onOpenTmux,
		onOpenAttach,
		onCreate
	}: {
		/** The window's root (an ssh:// root reads that machine). The lists are read again when it changes. */
		rootUri: string | null;
		/** The panel is in front: Rust is told (req 102 contract 3 no 2), and the lists are read again periodically. */
		active?: boolean;
		/** The window is in front: the periodic reads run only then (req 95 contract 4 no 5・req 108). */
		windowFocused?: boolean;
		/** Open a tmux session (req 95 contract 6). `host`: the session is on that SSH machine (req 108); only then. */
		onOpenTmux?: (session: string, detachOthers: boolean, host?: string) => void;
		/** Open (or bring to the front) the claude-attach tab of a background session (req 102 contract 7 no 3). */
		onOpenAttach?: (sessionId: string, name: string) => void;
		/** A kind was chosen in the "+" menu (contract 7): the page makes the session and opens it. */
		onCreate?: (launch: TmuxLaunch) => void;
	} = $props();

	/** Contract 7: the kinds of the "+" menu, in this order. */
	const LAUNCHES: readonly TmuxLaunch[] = ['claude', 'codex', 'shell'];

	function readShowAll(): boolean {
		try {
			return parseTmuxPanelState(localStorage.getItem(TMUX_PANEL_STORAGE_KEY)).showAll;
		} catch {
			return false;
		}
	}

	let tmuxListing = $state<TmuxListing | null>(null);
	let agentListing = $state<AgentPanelListing | null>(null);
	/** A local `tmux_list` that failed: its one line (the rows read last stay). */
	let tmuxError = $state<string | null>(null);
	/**
	 * Issue #1127: why the last End Session… of a tmux session's row failed. No read and no time takes it away: only
	 * Dismiss, the next End Session… (of any row), or another root.
	 */
	let endError = $state<string | null>(null);
	/** Contract 6 (h): Show All, kept under the tmux panel's key (req 95 contract 4 no 2). */
	let showAll = $state(readShowAll());
	let panelEl: HTMLDivElement | undefined = $state();

	/** A row's menu: a tmux session's row, or an agent's (a child row, or one outside tmux: req 110's items). */
	type RowMenuTarget = { kind: 'tmux'; row: SessionRow; tmux: TmuxSessionRow } | { kind: 'agent'; agent: AgentRow };
	type Menu = { kind: 'launch' } | (RowMenuTarget & { x: number; y: number });
	let menu = $state<Menu | null>(null);
	/** A row's menu is `position: fixed` (the side area does not cut it) and moved inside the window once measured. */
	let rowMenuEl: HTMLDivElement | undefined = $state();
	let rowMenuPlace = $state<{ left: number; top: number } | null>(null);

	$effect(() => {
		const open = menu;
		const el = rowMenuEl;
		if (!open || open.kind === 'launch' || !el) return;
		const box = el.getBoundingClientRect();
		rowMenuPlace = placeRowMenu({ x: open.x, y: open.y }, { width: box.width, height: box.height }, window);
	});

	/**
	 * Req 95 contract 14: the tmux session's row being renamed (its id stays across reads; `from` is sent to Rust).
	 * Issue #1080: `shown` is the input's first value (`from` sanitized).
	 */
	let renaming = $state<{ id: string; from: string; shown: string } | null>(null);
	let renameValue = $state('');
	let renameError = $state<string | null>(null);
	let renameInput: HTMLInputElement | undefined = $state();
	/** Req 116 contract 6: the lines of this panel's renames that left a Claude Code with its old name. */
	const heldLines = new ClaudeRenameHeldLines();
	/** Req 116 contracts 1・2: Rename Session… of an agent's row (a child row, or one outside tmux). */
	const rename = new AgentRowRenameInput(heldLines, () => void refresh());

	/** The one line of a press that opened nothing, an end's notice, or the page's (req 103). */
	let clickNotice = $state<string | null>(null);
	let clickNoticeTimer: ReturnType<typeof setTimeout> | null = null;

	/** Req 108: an ssh root's window, decided from the root (before Rust's first answer too). */
	const sshRoot = $derived(rootUri?.startsWith('ssh://') ?? false);
	/** Req 108: the machine Rust read for an ssh root's window (where to open, end). */
	const remoteHost = $derived(tmuxListing?.host ?? null);
	/** The rows are another machine's (req 108): an agent's Rename Session… is greyed, ends say so to Rust. */
	const remote = $derived(sshRoot || (tmuxListing?.remote ?? false) || (agentListing?.remote ?? false));
	/** Req 108 contract 8: the machine's tmux could not be read (Rust's one line). */
	const tmuxRemoteFailure = $derived(phaseReason(tmuxListing?.remoteFailure));
	/**
	 * Req 108 contract 14: the machine's agents could not be read. Only the agents' rows go (their line is agents-notice);
	 * the machine's tmux rows read this time stay and "+" works (contracts 2・6: a failure of one list keeps the other).
	 */
	const agentRemoteFailed = $derived((agentListing?.remote ?? false) && !!agentListing?.failure);
	/** Contract 10: tmux is not there (this Mac or the ssh root's machine). */
	const tmuxMissing = $derived(tmuxListing !== null && !tmuxListing.available);
	/**
	 * "+" and New Session…: nothing to make before tmux answered, without tmux, or when the ssh root's machine's tmux
	 * cannot be read (no old row is left to press then).
	 */
	const blocked = $derived(tmuxListing === null || tmuxMissing || tmuxRemoteFailure !== null);
	/** #1004: the Show All in effect. Never in an ssh root's window (the local value and its memo are kept). */
	const listShowAll = $derived(sshRoot ? false : showAll);
	const launch = $derived(
		agentListing === null ? { claude: true, codex: true, notice: null } : agentPanelLaunchState(agentListing)
	);
	/**
	 * The agents' line (claude not found, the machine's failure); tmux's own lines are tmux-notice's. When the machine's
	 * tmux cannot be read, its line is the only one.
	 */
	const agentNotice = $derived(
		launch.notice !== null && launch.notice !== TMUX_NOT_INSTALLED_MESSAGE && tmuxRemoteFailure === null
			? launch.notice
			: null
	);
	const rootDisplay = $derived(agentListing?.rootDisplay ?? '');
	const rows = $derived(
		tmuxRemoteFailure !== null
			? []
			: buildSessionRows({
					tmuxRows: tmuxListing?.rows ?? [],
					agentRows: agentRemoteFailed ? [] : (agentListing?.rows ?? []),
					rootDisplay,
					worktrees: agentListing?.worktrees
				})
	);
	/** Contract 6: no row, while tmux answered and both lists were read (an unread list cannot say "none"). */
	const showEmpty = $derived(!blocked && !agentRemoteFailed && rows.length === 0);

	// A renamed row that left the list: stop renaming (nothing is sent; req 116 decision 13 ③).
	$effect(() => {
		const tmuxIds = new Set<string>();
		const agentKeys = new Set<string>();
		for (const row of rows) {
			if (row.tmux) tmuxIds.add(row.tmux.id);
			if (row.type === 'agent') agentKeys.add(row.key);
			for (const child of row.children) agentKeys.add(child.key);
		}
		untrack(() => {
			if (renaming && !tmuxIds.has(renaming.id)) closeRename();
			rename.closeUnlessShown(agentKeys);
		});
	});

	/** A failure as one line to show (Issue #1080: its words may hold a tmux session's name). */
	function messageOf(err: unknown): string {
		return sanitizeUntrustedMessage(err instanceof Error ? err.message : String(err));
	}

	/** Issue #1080: a tmux session's name as shown; one with no visible character is told by its session id (`$3`). */
	function shownName(tmux: TmuxSessionRow): string {
		return sanitizeUntrustedText(tmux.name) || tmux.id;
	}

	/** Req 108 contract 14: what an ssh root's panel shows when `agent_panel_list` itself failed (no row is kept). */
	function remoteFailureListing(failure: string): AgentPanelListing {
		return {
			rows: [],
			rootDisplay: agentListing?.rootDisplay ?? '',
			home: agentListing?.home ?? '',
			remote: true,
			tmuxAvailable: false,
			claudeFound: false,
			codexFound: false,
			failure,
			defaultName: agentListing?.defaultName ?? '',
			worktrees: {}
		};
	}

	let generation = 0;
	/**
	 * Req 108 contract 7: an ssh root's window never reads its machine twice at once. The reads on their way are kept
	 * until their last answer (or until they are dropped), with the machine of the root each started for (null: not an
	 * ssh root). A read of an ssh root waits while one of the same machine, or of a root that is not an ssh one, is on
	 * its way — Rust reads the window's root as it is now, so that one reads this machine too (req 111 P9: the first
	 * read of `''`, or of a local root, just before the ssh root came). A read of another machine's root does not hold
	 * it. A local root's reads may overlap (an old answer is dropped).
	 */
	const running = new Set<{ machine: string | null }>();
	/** A periodic tick meanwhile is dropped; a read asked for by an action runs once right after (if still in front, #1021). */
	let readAgain = false;
	/** The root changed while a read was on its way: the new root is read once right after it (in front or not). */
	let readForRoot = false;
	let destroyed = false;

	function mustWait(machine: string | null): boolean {
		if (machine === null) return false;
		for (const read of running) if (read.machine === null || read.machine === machine) return true;
		return false;
	}

	/** A read ended: the read that waited for it, if nothing else of this machine is still on its way. */
	function readWaiting() {
		if (destroyed || !sshRoot || mustWait(sshRootTarget(rootUri))) return;
		if (readForRoot) {
			readForRoot = false;
			readAgain = false;
			void refresh();
		} else if (readAgain) {
			readAgain = false;
			if (active && windowFocused) void refresh();
		}
	}

	async function refresh(queue = true, forRoot = false): Promise<void> {
		const ssh = sshRoot;
		const machine = ssh ? sshRootTarget(rootUri) : null;
		if (mustWait(machine)) {
			if (forRoot) readForRoot = true;
			else if (queue) readAgain = true;
			return;
		}
		const mine = ++generation;
		const read = { machine };
		running.add(read);
		try {
			const all = listShowAll;
			// Req 111 Q1: the two answers of one read are shown together, once tmux_list has answered (or failed) — an
			// agent answer shown alone would sit beside the tmux rows read before and show a new agent outside its session.
			let agents: { next: AgentPanelListing | null } | { failure: string };
			try {
				const next = await (all
					? invoke<AgentPanelListing | undefined>('agent_panel_list', { showAll: true })
					: invoke<AgentPanelListing | undefined>('agent_panel_list'));
				if (mine !== generation) return;
				// No answer: no agent row (the tmux rows are still read).
				agents = { next: next ?? null };
			} catch (err) {
				if (mine !== generation) return;
				agents = { failure: messageOf(err) };
			}
			let tmux: { next: TmuxListing } | { failure: string };
			try {
				tmux = { next: await invoke<TmuxListing>('tmux_list', { showAll: all }) };
			} catch (err) {
				tmux = { failure: messageOf(err) };
			}
			if (mine !== generation) return;
			// tmux_list failed with tmux rows read before: those rows stay, and so do the agent rows they were bound with.
			const keepAgents = 'failure' in tmux && tmuxListing !== null && 'next' in agents;
			if (!keepAgents) {
				if ('next' in agents) agentListing = agents.next;
				else if (ssh) agentListing = remoteFailureListing(agents.failure);
				else if (agentListing) agentListing = { ...agentListing, failure: agents.failure };
			}
			if ('next' in tmux) {
				tmuxListing = tmux.next;
				tmuxError = null;
			} else {
				tmuxError = tmux.failure;
			}
			settleLaunchWanted();
		} finally {
			running.delete(read);
			readWaiting();
		}
	}

	/**
	 * Req 108: the root changed to or from an ssh root — drop the old rows, menus and inputs (the old root's answers are
	 * dropped), and read the new root. The reads on their way are still counted (req 111 P9).
	 */
	function forgetRoot() {
		generation++;
		readAgain = false;
		readForRoot = false;
		tmuxListing = null;
		agentListing = null;
		tmuxError = null;
		menu = null;
		closeRename();
		rename.close();
	}

	// Req 102 contract 3 no 2: tell Rust whether the panel is in front, each time that changes.
	let shownSent = false;
	$effect(() => {
		const shown = active;
		shownSent = shown;
		void invoke('agent_panel_set_shown', { shown }).catch(() => {});
	});

	// Read once when the panel comes (in front or not), and again each time the root changes. A change to or from an
	// ssh root never shows the old root's rows meanwhile (req 108); between local roots the rows stay until the answer.
	let lastRoot: string | null | undefined = undefined;
	$effect(() => {
		const root = rootUri;
		// The effect may run again with the same root (the props are set again): only a new root is read.
		if (lastRoot !== undefined && lastRoot === root) return;
		untrack(() => {
			const wasSsh = lastRoot?.startsWith('ssh://') ?? false;
			if (lastRoot !== undefined && (wasSsh || sshRoot)) forgetRoot();
			// Contract 7: New Session… asked for the old root opens nothing for the new one (between local roots too).
			launchWanted = false;
			// Issue #1127: the old root's failed end (between local roots too).
			endError = null;
			lastRoot = root;
			void refresh(true, true);
		});
	});

	// Contract 3 no 2・req 108 contract 7: while the panel is in front and the window focused, read every
	// TMUX_REFRESH_INTERVAL_MS (an ssh root: TMUX_REMOTE_REFRESH_INTERVAL_MS), and at once when that starts again.
	let wasPolling: boolean | null = null;
	$effect(() => {
		const polling = active && windowFocused;
		const interval = sshRoot ? TMUX_REMOTE_REFRESH_INTERVAL_MS : TMUX_REFRESH_INTERVAL_MS;
		untrack(() => {
			if (polling && wasPolling === false) void refresh();
			wasPolling = polling;
		});
		if (!polling) return;
		const timer = setInterval(() => void refresh(false), interval);
		return () => clearInterval(timer);
	});

	/** Contract 1: read both lists again at once (the page made a session, …). */
	export function refreshSessions(): void {
		void refresh();
	}

	/** Req 108: a tab attached to this ssh root's machine — its "here" need not wait for the next periodic read. */
	export function tabAttached(): void {
		if (active && sshRoot) void refresh();
	}

	/**
	 * Contract 7: File ▸ New Session… asked before tmux's first answer (the panel was hidden and has just come out):
	 * the menu opens once that read is done, unless it greys "+" (no tmux, a machine that cannot be read, a failed read).
	 */
	let launchWanted = false;

	function settleLaunchWanted() {
		if (!launchWanted) return;
		launchWanted = false;
		if (!blocked) menu = { kind: 'launch' };
	}

	/**
	 * Contract 7 (File ▸ New Session…): the same menu as "+". Before tmux's first answer, it opens when that answer comes
	 * (`settleLaunchWanted`); nothing without tmux, or with an ssh root's machine that cannot be read (its line says why,
	 * "+" is greyed), or when the read failed, or in a window without a root.
	 */
	export function openLaunchMenu(): void {
		if (rootUri === null) return;
		if (tmuxListing === null && tmuxError === null) {
			launchWanted = true;
			return;
		}
		if (blocked) return;
		menu = { kind: 'launch' };
	}

	/** Req 103 contract 4: the one line, shown from outside (a row the page could not open). */
	export function showNotice(text: string): void {
		showClickNotice(text);
	}

	function showClickNotice(text: string) {
		clickNotice = sanitizeUntrustedMessage(text);
		if (clickNoticeTimer !== null) clearTimeout(clickNoticeTimer);
		clickNoticeTimer = setTimeout(() => {
			clickNotice = null;
			clickNoticeTimer = null;
		}, AGENTS_PANEL_NOTICE_MS);
	}

	function toggleLaunchMenu() {
		if (blocked || rootUri === null) return;
		menu = menu?.kind === 'launch' ? null : { kind: 'launch' };
	}

	/** Contract 7 (f): a kind is handed to the page, which makes the session with its default name. Greyed: nothing. */
	function choose(what: TmuxLaunch) {
		if (!launchEnabled(what)) return;
		menu = null;
		onCreate?.(what);
	}

	function launchEnabled(what: TmuxLaunch): boolean {
		return what === 'shell' || launch[what];
	}

	function setShowAll(value: boolean) {
		showAll = value;
		try {
			localStorage.setItem(TMUX_PANEL_STORAGE_KEY, serializeTmuxPanelState({ showAll: value }));
		} catch {
			// Not kept: it still works in this window.
		}
		void refresh();
	}

	/** A tmux session's row (a press, Open, Open and Detach Others). An ssh root's: its machine, read again at once. */
	function openTmux(session: string, detachOthers: boolean) {
		menu = null;
		if (remoteHost === null) {
			onOpenTmux?.(session, detachOthers);
			return;
		}
		onOpenTmux?.(session, detachOthers, remoteHost);
		void refresh();
	}

	/**
	 * An agent's row: Rust looks the row up again by its key and answers what to open (req 102 contract 7・req 103).
	 * An answer for an ssh root that changed while it was awaited opens nothing (req 108).
	 */
	async function open(key: string, detachOthers: boolean) {
		menu = null;
		const ssh = sshRoot;
		const root = rootUri;
		const stale = () => ssh && rootUri !== root;
		await openAgentRow(key, detachOthers, {
			onOpenTmux: (...args) => {
				if (!stale()) onOpenTmux?.(...args);
			},
			onOpenAttach: (sessionId, name) => {
				if (!stale()) onOpenAttach?.(sessionId, name);
			},
			onNotice: (text) => {
				if (!stale()) showClickNotice(text);
			}
		});
		if (ssh && ssh === sshRoot) void refresh();
	}

	function openRowMenu(event: MouseEvent, target: RowMenuTarget) {
		event.preventDefault();
		rowMenuPlace = null;
		menu = { ...target, x: event.clientX, y: event.clientY };
	}

	/** Contract 14: a tmux session's row starts renaming (an ssh root's window too: Rust knows the machine, req 113). */
	function startRename(tmux: TmuxSessionRow) {
		menu = null;
		// Issue #1080: a name with no visible character starts as an empty input (its id is not a name).
		const shown = sanitizeUntrustedText(tmux.name);
		renaming = { id: tmux.id, from: tmux.name, shown };
		renameValue = shown;
		renameError = null;
	}

	function closeRename() {
		renaming = null;
		renameError = null;
	}

	let renamingBusy = false;
	/** Req 95 contract 14 no 3・4: Rust decides the name's rules; the input is sent as written, a refusal is one line. */
	async function submitRename() {
		if (!renaming || renamingBusy) return;
		renamingBusy = true;
		const target = renaming;
		// Issue #1080: an input still at its first value sends the raw name, so the characters sanitizing dropped are kept.
		const name = renameValue === target.shown ? target.from : renameValue;
		// Req 116 contract 6: only this panel's renames show their line, and only this Mac's (req 113 stage 2): the held
		// event carries no host, so after a remote rename it could only be that of this Mac's session of the same name.
		if (!remote) heldLines.remember(target.from);
		try {
			await invoke<string>('tmux_rename_session', { session: target.from, name });
			if (renaming === target) closeRename();
			void refresh();
		} catch (err) {
			heldLines.forget(target.from);
			if (renaming === target) renameError = messageOf(err);
		} finally {
			renamingBusy = false;
		}
	}

	/** Enter sends, Escape stops — but not while composing (an Escape that cancels a conversion keeps the input). */
	function onRenameKey(event: KeyboardEvent) {
		if (isImeKey(event)) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			void submitRename();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			closeRename();
		}
	}

	/** Req 95 contract 9・addendum a 3: End Session… of a tmux session's row ends the whole session, after the sheet. */
	async function endTmuxSession(tmux: TmuxSessionRow) {
		menu = null;
		endError = null;
		// Req 108: a root that changed during the sheet ends nothing of the old one (and the place stays the sheet's).
		const root = rootUri;
		const onMachine = remoteHost !== null;
		let confirmed = false;
		try {
			const answer = await message(endSessionMessage(shownName(tmux)), {
				title: END_SESSION_TITLE,
				kind: 'warning',
				buttons: { ok: END_SESSION_BUTTON, cancel: END_SESSION_CANCEL }
			});
			confirmed = answer === END_SESSION_BUTTON;
		} catch (err) {
			if (root === rootUri) endError = messageOf(err);
		}
		if (!confirmed || root !== rootUri) return;
		try {
			await invoke('tmux_kill_session', onMachine ? { session: tmux.name, remote: true } : { session: tmux.name });
		} catch (err) {
			if (root === rootUri) endError = messageOf(err);
		}
		void refresh();
	}

	/** Req 110: End Session… of an agent's row — the one function of both windows; the panel reads both lists again. */
	function endAgent(agent: AgentRow) {
		menu = null;
		endError = null;
		void endAgentRow(agent, { onNotice: showClickNotice, onRefresh: () => void refresh() }, { remote });
	}

	function copyAgentFolder(agent: AgentRow) {
		menu = null;
		// Issue #1047: the raw cwd (`paths`) when the shown one was sanitized. A child row's agent may be out of the
		// range of `agent_panel_list`: its raw cwd comes with `tmux_list`.
		const raw = agentListing?.paths?.[agent.key] ?? tmuxListing?.paths?.[agent.key];
		const path = agentPanelFolderPath(raw ?? agent.cwd, agentListing?.home ?? '');
		if (path === null) return;
		void navigator.clipboard?.writeText(path).catch(() => {});
	}

	function copyTmuxFolder(tmux: TmuxSessionRow) {
		menu = null;
		if (!tmux.path) return;
		void navigator.clipboard?.writeText(tmux.path).catch(() => {});
	}

	/** An item of a tmux session's row menu. A greyed item does nothing. */
	function chooseTmuxItem(item: AgentRowMenuItem, tmux: TmuxSessionRow) {
		if (!item.enabled) return;
		switch (item.action) {
			case 'open':
				openTmux(tmux.name, false);
				break;
			case 'open-detach':
				openTmux(tmux.name, true);
				break;
			case 'copy-folder':
				copyTmuxFolder(tmux);
				break;
			case 'rename':
				startRename(tmux);
				break;
			case 'end':
				void endTmuxSession(tmux);
				break;
		}
	}

	/** Req 110 contract 1: an item of an agent's row menu. A greyed item does nothing. */
	function chooseAgentItem(item: AgentRowMenuItem, agent: AgentRow) {
		if (!item.enabled) return;
		switch (item.action) {
			case 'open':
				void open(agent.key, false);
				break;
			case 'open-detach':
				void open(agent.key, true);
				break;
			case 'copy-folder':
				copyAgentFolder(agent);
				break;
			case 'rename':
				menu = null;
				rename.start(agent);
				break;
			case 'end':
				endAgent(agent);
				break;
		}
	}

	const rowMenuItems = $derived.by((): Array<{ item: AgentRowMenuItem; choose: () => void }> => {
		const open = menu;
		if (!open || open.kind === 'launch') return [];
		if (open.kind === 'agent') {
			const agent = open.agent;
			return agentRowMenuItems(agent, { remote }).map((item) => ({ item, choose: () => chooseAgentItem(item, agent) }));
		}
		const tmux = open.tmux;
		return sessionRowMenuItems(open.row, { remote }).map((item) => ({ item, choose: () => chooseTmuxItem(item, tmux) }));
	});

	// A press outside the menu, or Escape, closes it; a press outside a name input stops renaming. An Escape that cancels a
	// conversion (IME) closes nothing.
	function onWindowPointerDown(event: PointerEvent) {
		const target = event.target as Node | null;
		if (renaming && !(target && renameInput?.contains(target))) closeRename();
		rename.closeIfOutside(target);
		if (!menu) return;
		if (target && panelEl?.querySelector('[role="menu"]')?.contains(target)) return;
		if (target instanceof Element && target.closest('[data-sessions-menu-trigger]')) return;
		menu = null;
	}

	function onWindowKey(event: KeyboardEvent) {
		if (!menu || event.key !== 'Escape') return;
		if (isImeKey(event)) return;
		menu = null;
	}

	/**
	 * #1073: the renamed and retitled events (to every window) read the lists once (whether in front or not); `when`
	 * narrows that. Not in an ssh root's window: those are this Mac's. The returned function stops listening (even
	 * before `listen` answered).
	 */
	function listenToReread(subscribe: (handler: () => void) => Promise<() => void>, when: () => boolean = () => true): () => void {
		let stopped = false;
		let unlisten: (() => void) | null = null;
		subscribe(() => {
			if (!stopped && !sshRoot && when()) void refresh();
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
		const unlistenRenamed = listenToReread((handler) => listen(TMUX_SESSION_RENAMED_EVENT, handler));
		const unlistenRetitled = listenToReread((handler) => listen(TMUX_PANES_RETITLED_EVENT, handler));
		// The Agents window's list changed (sent to every window at once). An ssh root's agents are read on its own. Only
		// while the panel is in front and the window focused (req 95 contract 4 no 5); coming back to the front reads anyway.
		const unlistenSnapshot = listenToReread(
			(handler) => listenTauri(AGENTS_SNAPSHOT_EVENT, handler),
			() => active && windowFocused
		);
		return () => {
			generation++;
			destroyed = true;
			readAgain = false;
			readForRoot = false;
			unlistenHeld();
			unlistenRenamed();
			unlistenRetitled();
			unlistenSnapshot();
			if (clickNoticeTimer !== null) clearTimeout(clickNoticeTimer);
			// The panel goes while in front (closed window, moved away): Rust no longer counts it.
			if (shownSent) void invoke('agent_panel_set_shown', { shown: false }).catch(() => {});
		};
	});
</script>

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKey} />

<div class="sessions-panel" bind:this={panelEl}>
	<div class="sessions-bar">
		<button
			type="button"
			class="sessions-bar-button"
			data-testid="sessions-new"
			data-sessions-menu-trigger
			title="New Session"
			aria-label="New Session"
			aria-haspopup="menu"
			aria-expanded={menu?.kind === 'launch'}
			disabled={blocked}
			onclick={toggleLaunchMenu}>+</button
		>
		{#if !sshRoot}
			<label class="sessions-show-all">
				<input
					type="checkbox"
					data-testid="tmux-show-all"
					checked={showAll}
					onchange={(event) => setShowAll((event.currentTarget as HTMLInputElement).checked)}
				/>
				Show All
			</label>
		{/if}
	</div>

	{#if menu?.kind === 'launch'}
		<div class="sessions-menu sessions-menu-launch" role="menu">
			{#each LAUNCHES as what (what)}
				<button
					type="button"
					class="sessions-menu-item"
					role="menuitem"
					disabled={!launchEnabled(what)}
					onclick={() => choose(what)}>{TMUX_LAUNCH_LABELS[what]}</button
				>
			{/each}
		</div>
	{/if}

	{#if tmuxError}
		<p class="sessions-line sessions-error" data-testid="tmux-error" role="status">{tmuxError}</p>
	{/if}
	{#if endError}
		<!-- Issue #1127: it stays until it is dismissed (or the next End Session…, or another root). -->
		<div class="sessions-line sessions-error sessions-end-error" data-testid="tmux-end-error" role="status">
			<span class="sessions-end-error-text">{endError}</span>
			<button type="button" class="sessions-dismiss" onclick={() => (endError = null)}>Dismiss</button>
		</div>
	{/if}

	{#if tmuxRemoteFailure !== null}
		<!-- Req 108 contract 8: the rows read last are not shown (no stale row to press). -->
		<div class="sessions-notice" data-testid="tmux-notice">
			<p>{sanitizeUntrustedMessage(tmuxRemoteFailure)}</p>
		</div>
	{:else if tmuxMissing}
		<!-- Contract 10: tmux is not there; the agents outside tmux are still listed. -->
		<div class="sessions-notice" data-testid="tmux-notice">
			<!-- Req 111 contract 19: an ssh root's machine without tmux shows the same two lines. -->
			<p>{TMUX_NOT_INSTALLED_MESSAGE}</p>
			<p>{TMUX_INSTALL_HINT}</p>
		</div>
	{/if}

	{#if agentNotice}
		<p class="sessions-line" data-testid="agents-notice" role="status">{agentNotice}</p>
	{/if}
	{#if agentListing?.failure && agentListing.failure !== launch.notice && !agentListing.remote}
		<p class="sessions-line sessions-error" data-testid="agents-failure" role="status">{agentListing.failure}</p>
	{/if}
	{#if clickNotice}
		<p class="sessions-line" data-testid="agents-click-notice" role="status">{clickNotice}</p>
	{/if}

	{#if rows.length > 0}
		<div class="sessions-list">
			{#each rows as row (row.key)}
				{#if row.type === 'tmux' && row.tmux}
					{@const tmux = row.tmux}
					{#if renaming?.id === tmux.id}
						<!-- Req 95 contract 14 no 2: while its name is an input the row does not open (no input inside a button). -->
						<div class="session-row session-row-renaming" data-testid="tmux-row-{tmux.id}">
							{@render tmuxRowBody(row, tmux, true)}
							{#if renameError}
								<p class="session-rename-error" data-testid="tmux-rename-error" role="alert">{renameError}</p>
							{/if}
						</div>
					{:else}
						<button
							type="button"
							class="session-row"
							data-testid="tmux-row-{tmux.id}"
							onclick={() => openTmux(tmux.name, false)}
							oncontextmenu={(event) => openRowMenu(event, { kind: 'tmux', row, tmux })}
						>
							{@render tmuxRowBody(row, tmux, false)}
						</button>
					{/if}
					{@const held = heldLines.lineFor(tmux.name)}
					{#if held}
						<p class="session-rename-held" data-testid="tmux-rename-held-{tmux.id}" role="status">{held}</p>
					{/if}
					{#each row.children as child (child.key)}
						{@render agentRow(child.agent, child.kind, null)}
					{/each}
				{:else if row.agent}
					{@render agentRow(row.agent, row.kind, row)}
				{/if}
			{/each}
		</div>
	{:else if showEmpty}
		<p class="sessions-line sessions-empty" data-testid="sessions-empty">{SESSIONS_EMPTY_MESSAGE}</p>
	{/if}

	{#if menu && menu.kind !== 'launch'}
		<div
			class="sessions-menu sessions-menu-row"
			role="menu"
			bind:this={rowMenuEl}
			style:left="{rowMenuPlace?.left ?? menu.x}px"
			style:top="{rowMenuPlace?.top ?? menu.y}px"
		>
			{#each rowMenuItems as entry (entry.item.action)}
				<!-- Req 110: a greyed item stays hoverable (aria-disabled) so its reason shows on hover. -->
				<button
					type="button"
					class="sessions-menu-item"
					role="menuitem"
					aria-disabled={entry.item.enabled ? undefined : 'true'}
					title={entry.item.reason ?? undefined}
					onclick={entry.choose}>{entry.item.label}</button
				>
			{/each}
		</div>
	{/if}
</div>

{#snippet kindCell(key: string, kind: SessionKind)}
	<span class="session-kind" data-testid="session-kind-{key}"
		><span class="session-kind-mark" aria-hidden="true">{SESSION_KIND_MARKS[kind]}</span> {SESSION_KIND_LABELS[kind]}</span
	>
{/snippet}

<!-- Req 134: a tmux session's row and a child row show no place: the mark alone. -->
{#snippet backgroundMark(key: string, agent: AgentRow | null)}
	{#if agent && isBackgroundSession(agent.origin)}
		<BackgroundMark size={12} testid="background-mark-{key}" />
	{/if}
{/snippet}

{#snippet tmuxRowBody(row: SessionRow, tmux: TmuxSessionRow, editing: boolean)}
	{@const badge = openedBadge(tmux.opened)}
	{@const title = sanitizeUntrustedText(row.title ?? '')}
	<span class="session-row-line session-row-wrap">
		<span class="session-row-head">
			{@render kindCell(row.key, row.kind)}
			{@render backgroundMark(row.key, row.agent)}
			{#if editing}
				<input
					bind:this={renameInput}
					use:selectOnMount
					class="session-rename-input"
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
				<span class="tmux-row-name">{shownName(tmux)}</span>
			{/if}
		</span>
		{#if row.agentName}
			<span class="session-agent-name">{row.agentName}</span>
		{/if}
		{#if row.status && row.display}
			<span class="session-status" data-testid="session-status-{row.key}" style:color="var({statusColorToken(row.status)})"
				><span aria-hidden="true">{row.display.symbol}</span> {row.display.label}{#if row.display.detail}&nbsp;{row.display.detail}{/if}</span
			>
		{/if}
		{#if badge}
			<span class="tmux-row-opened"><span aria-hidden="true">{badge.symbol}</span> {badge.text}</span>
		{/if}
		<span class="tmux-row-age">{tmux.age}</span>
	</span>
	<span class="session-row-line session-row-details">
		{#if title}
			<span class="tmux-row-title">{title}</span>
		{/if}
		<span class="tmux-row-folder">{sanitizeUntrustedText(tmux.folder)}</span>
		{#if row.agentView}
			<span class="session-agent-view" data-testid="session-agent-view-{row.key}">{AGENT_VIEW_MARK}</span>
		{/if}
		{#if row.subagents && row.children.length === 0}
			<span class="agents-row-subagents">{row.subagents}</span>
		{/if}
	</span>
{/snippet}

<!-- An agent's row: one outside tmux (`sessionRow`), or a child row of a tmux session's row (`sessionRow` null). -->
{#snippet agentRow(agent: AgentRow, kind: SessionKind, sessionRow: SessionRow | null)}
	{@const view = agentPanelRowView(agent, rootDisplay)}
	{@const child = sessionRow === null}
	{#if rename.renaming?.key === agent.key}
		<!-- Req 116 contract 1: while its name is an input the row does not open (no input inside a button). -->
		<div class="session-row session-row-renaming" class:session-child={child} data-testid="agents-row-{agent.key}">
			{@render agentRowBody(agent, kind, view, sessionRow, true)}
			{#if rename.error}
				<p class="session-rename-error" data-testid="agents-rename-error-{agent.key}" role="alert">{rename.error}</p>
			{/if}
		</div>
	{:else}
		<button
			type="button"
			class="session-row"
			class:session-child={child}
			data-testid="agents-row-{agent.key}"
			onclick={() => void open(agent.key, false)}
			oncontextmenu={(event) => openRowMenu(event, { kind: 'agent', agent })}
		>
			{@render agentRowBody(agent, kind, view, sessionRow, false)}
		</button>
	{/if}
	{@const held = heldLines.lineFor(agentRowTmuxSession(agent), agent.key)}
	{#if held}
		<p class="session-rename-held" data-testid="agents-rename-held-{agent.key}" role="status">{held}</p>
	{/if}
{/snippet}

{#snippet agentRowBody(
	agent: AgentRow,
	kind: SessionKind,
	view: ReturnType<typeof agentPanelRowView>,
	sessionRow: SessionRow | null,
	editing: boolean
)}
	<span class="session-row-line session-row-wrap">
		<span class="agents-row-status" data-testid="agents-status-{agent.key}" style:color="var({view.colorToken})"
			><span aria-hidden="true">{view.symbol}</span> {view.label}{#if view.detail}&nbsp;{view.detail}{/if}</span
		>
		<span class="session-row-head">
			{#if !sessionRow}{@render backgroundMark(agent.key, agent)}{/if}
			{#if editing}
				<input
					bind:this={rename.input}
					use:selectOnMount
					class="session-rename-input"
					data-testid="agents-rename-input-{agent.key}"
					type="text"
					aria-label="Session Name"
					spellcheck="false"
					autocomplete="off"
					autocapitalize="off"
					autocorrect="off"
					value={rename.value}
					oninput={rename.onInput}
					onkeydown={rename.onKey}
				/>
			{:else}
				<span class="agents-row-name">{view.name}</span>
			{/if}
			{@render kindCell(agent.key, kind)}
		</span>
	</span>
	<span class="session-row-line session-row-wrap session-row-details">
		{#if sessionRow && sessionRow.folder !== ''}
			{#if sessionRow.worktree}
				<span
					class="agents-row-worktree"
					data-testid="agents-worktree-{agent.key}"
					title="Worktree"
					role="img"
					aria-label="Worktree"
				>
					<svg viewBox="0 0 12 12" aria-hidden="true">
						<circle cx="3" cy="2.5" r="1.25" />
						<circle cx="3" cy="9.5" r="1.25" />
						<circle cx="9" cy="4" r="1.25" />
						<path d="M3 3.75v4.5M9 5.25c0 2-3 2-5.2 3.4" />
					</svg>
				</span>
			{/if}
			<span class="agents-row-folder">{sessionRow.folder}</span>
		{/if}
		{#if sessionRow}
			<span class="agents-row-place">{@render placeText(agent.key, view.place, agent.origin)}</span>
		{/if}
		<!-- 要件109 (g): a background session no tmux pane is attached to. A plain mark (clicking it opens the row). -->
		{#if sessionRow?.outsideTmux}
			<span class="agents-row-outside-tmux" data-testid="agents-outside-tmux-{agent.key}" title={OUTSIDE_TMUX_HINT}
				>{OUTSIDE_TMUX_MARK}</span
			>
		{/if}
		{#if view.subagents}
			<span class="agents-row-subagents">{view.subagents}</span>
		{/if}
	</span>
{/snippet}

<style>
	.sessions-panel {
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

	.sessions-bar {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
	}

	.sessions-bar-button {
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

	.sessions-bar-button:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.sessions-bar-button:disabled {
		color: var(--color-text-muted);
		cursor: default;
	}

	.sessions-show-all {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-left: auto;
		font-size: var(--text-sm);
	}

	.sessions-line,
	.sessions-notice {
		margin: 0;
		padding: var(--space-1) var(--space-2);
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.sessions-notice p {
		margin: 0;
	}

	.sessions-error {
		color: var(--color-danger);
	}

	/* Issue #1127: the reason, and Dismiss at its right. */
	.sessions-end-error {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
	}

	.sessions-end-error-text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.sessions-dismiss {
		flex: none;
		padding: 2px 6px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--color-text-muted);
		font: inherit;
		cursor: pointer;
	}

	.sessions-dismiss:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.sessions-dismiss:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.sessions-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 6px;
	}

	.session-row {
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

	.session-row:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.session-row:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	/* Contract 2 no 3: an agent of a session that runs two or more, under its session's row. */
	.session-child {
		padding-left: calc(8px + var(--space-4));
	}

	/* A row whose name is an input does not open on a press. */
	.session-row-renaming {
		cursor: default;
	}

	.session-row-line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	/* Contract 4: what does not fit beside the name (the state, here / elsewhere, the last activity) goes to the next
	   line, and so does what does not fit beside an agent's folder: nothing is squeezed out or sticks out sideways. */
	.session-row-wrap {
		flex-wrap: wrap;
		row-gap: 2px;
	}

	/* The kind and the name stay together; only the name gets shorter. */
	.session-row-head {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}

	.session-row-renaming .session-row-head {
		flex: 1 1 auto;
	}

	.session-row-details {
		font-size: var(--text-sm);
	}

	/* Contract 4: the kind's mark and words (never colour alone). */
	.session-kind {
		flex: none;
		font-size: var(--text-xs);
		color: var(--color-text-muted);
		white-space: nowrap;
	}

	.tmux-row-name,
	.agents-row-name {
		min-width: 4em;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-primary);
	}

	.session-agent-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-secondary);
	}

	.session-status,
	.agents-row-status {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--text-sm);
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

	.tmux-row-title {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tmux-row-folder,
	.agents-row-folder {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-muted);
		font-family: var(--font-mono);
	}

	/* Req 106: the worktree mark, drawn with the folder cell's colour and size. */
	.agents-row-worktree {
		display: inline-flex;
		flex: none;
		align-self: center;
		/* Closer to its folder name than the cells are to each other (the line's gap is --space-2). */
		margin-right: calc(var(--space-1) - var(--space-2));
		color: var(--color-text-muted);
	}

	.agents-row-worktree svg {
		width: 1em;
		height: 1em;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.agents-row-place,
	.agents-row-subagents {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-text-muted);
	}

	/* 要件109 (g) and addendum a 2: a plain mark, drawn as the Agents window's ssh badge is. */
	.agents-row-outside-tmux,
	.session-agent-view {
		flex: none;
		padding: 0 var(--space-1);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		font-size: var(--text-xs);
		white-space: nowrap;
		color: var(--color-text-muted);
	}

	/* The negative margin keeps the row's height. */
	.session-rename-input {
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

	.session-rename-error {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-danger);
	}

	/* Req 116 contract 6: the line under the renamed row (the row's side padding). */
	.session-rename-held {
		margin: 0;
		padding: 0 8px 4px;
		font-size: var(--text-sm);
		color: var(--color-text-muted);
	}

	.sessions-menu {
		position: absolute;
		z-index: 100;
		min-width: 180px;
		padding: 5px;
		border-radius: var(--radius-md);
		background-color: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
	}

	.sessions-menu-launch {
		left: var(--space-2);
		top: 30px;
	}

	/* Req 110: a row's menu is placed in the window at the pointer, so the side area's overflow does not cut it. */
	.sessions-menu.sessions-menu-row {
		position: fixed;
	}

	.sessions-menu-item {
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

	.sessions-menu-item:hover:not(:disabled):not([aria-disabled='true']) {
		background-color: var(--color-accent);
		color: var(--color-on-accent);
	}

	.sessions-menu-item:disabled,
	.sessions-menu-item[aria-disabled='true'] {
		color: var(--color-text-muted);
		cursor: default;
	}

	.sessions-menu-item:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}
</style>
