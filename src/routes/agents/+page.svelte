<!--
	The Agents window (req 94, contract 1): one per app, label `agents`. It only draws the list
	and the usage band (AgentsWindowView), and its Machines sheet asks Rust for the ssh hosts and
	saves the chosen ones (stage 2, contract 15 (s1)). It hands the view the window's Web Storage for
	the folded roots (stage 2b, contract 16 (t7)). It may call the req 94 commands of its own
	label and `get_theme` (in +layout.ts); everything else is refused in Rust.
	Req 103: a press of a row with a root hands Rust the row key (`agents_open_root`); Rust opens
	or brings forward the Vellis window of that root. The view's hover words follow the keys whose
	root already has a window (`agents_root_windows`).
	Req 106: that answer names, per key, the window a press brings forward (the window of the row's
	worktree when one is open); the page hands the names to the view as they are.
	Req 104: the band's bars come from `usage_limits` — asked when the window is shown (`agents_shown`; Rust decides
	whether five minutes have passed), on the band's Refresh (`refresh`), and without a trigger when the relay's week
	changes (nothing runs then). A press of the bars asks Rust for the Usage window (`agents_open_usage`).
	Req 110: the view's row menu may ask Open and Detach Others (`detachOthers: true` goes along), and
	after an End Session… the list is read again at once.
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import AgentsWindowView from '../../components/agents/AgentsWindowView.svelte';
	import { invoke } from '$lib/ipc';
	import { listen } from '$lib/events';
	import {
		AGENTS_WINDOW_STATE_EVENT,
		subscribeAgentsSnapshot,
		type AgentsSnapshot,
		type AgentsWindowState,
		type SshHostList
	} from '$lib/agents/snapshot';
	import { MENU_SSH_MACHINES_EVENT } from '$lib/dashboard-tmux';
	import type { RootWindowName } from '$lib/agents/agent-root';
	import { isUsageLimits, type CostTrigger, type UsageLimits } from '$lib/agents/usage-bars';
	import { applyTheme, registerThemeChangedListener } from '$lib/theme';
	import { registerUiChromeListeners, restoreUiChrome } from '$lib/ui-chrome';
	import type { PageData } from './$types';
	import '../../styles/theme.css';
	import '../../styles/app.css';

	let { data }: { data: PageData } = $props();

	const initialTheme = untrack(() => data.theme);
	if (initialTheme) applyTheme(initialTheme);
	restoreUiChrome();

	let snapshot = $state.raw<AgentsSnapshot | null>(null);
	let alwaysOnTop = $state(false);
	let sshHosts = $state.raw<SshHostList | null>(null);
	/** Req 98 contract 11: File > SSH Machines… with this window in front opens its Machines sheet (one more each time). */
	let openMachinesSignal = $state(0);
	/** Req 103 contract 5: the rows whose root already has a Vellis window (Rust's answer). */
	let openRootKeys = $state.raw<string[]>([]);
	/** Req 106 contract 4: per key of openRootKeys, the name of the window a press brings forward (Rust's answer). */
	let rootWindowNames = $state.raw<RootWindowName[]>([]);
	/** Req 104: Rust's `usage_limits` answer (the bars). */
	let limits = $state.raw<UsageLimits | null>(null);
	/** Req 104: answers being waited for (Refresh is grey meanwhile). */
	let limitsWaiting = $state(0);
	/** Contract 16 (t7): the window's Web Storage, where the view keeps the folded roots (none outside a browser). */
	const storage = typeof localStorage === 'undefined' ? null : localStorage;

	function refresh() {
		void invoke<AgentsSnapshot>('agents_snapshot')
			.then((s) => {
				if (s) snapshot = s;
			})
			.catch(() => {});
	}

	function toggleAlwaysOnTop(on: boolean) {
		void invoke('agents_set_always_on_top', { on })
			.then(() => (alwaysOnTop = on))
			.catch(() => {});
	}

	function focusSession(sessionId: number) {
		void invoke('agents_focus_session', { sessionId }).catch(() => {});
	}

	function markRead(key: string) {
		void invoke('agents_mark_read', { key }).catch(() => {});
	}

	/** Req 103: ask Rust which rows' roots have a window. The last question asked wins. */
	let rootWindowsAsked = 0;
	function askRootWindows() {
		const mine = ++rootWindowsAsked;
		void invoke<RootWindowName[]>('agents_root_windows')
			.then((names) => {
				if (mine !== rootWindowsAsked || !Array.isArray(names)) return;
				rootWindowNames = names;
				openRootKeys = names.map((entry) => entry.key);
			})
			.catch(() => {});
	}

	/**
	 * Req 103 contract 1: open (or bring forward) the root's window of the row; only the key is sent.
	 * Req 110 (h): Open and Detach Others adds `detachOthers: true` (the window detaches the others there).
	 */
	function openRoot(key: string, detachOthers?: boolean) {
		void invoke('agents_open_root', detachOthers ? { key, detachOthers: true } : { key })
			.catch(() => {})
			.finally(askRootWindows);
	}

	/** Req 124 contract 3 no 4: Show Window — the machine's name and the root's path only; Rust picks the window. */
	function showRootWindow(machine: string, root: string) {
		void invoke('agents_show_root_window', { machine, root }).catch(() => {});
	}

	/** Req 125 contract 1・3: New Window of a machine's heading — the machine's name only; Rust decides the root. */
	function newWindow(machine: string) {
		void invoke('agents_new_window', { machine }).catch(() => {});
	}

	/**
	 * Req 104: the bars' sources; with a trigger Rust may run `/cost` first. The answer that comes last wins: Rust
	 * answers from its state when the question is done, so a later answer is never older (a `/cost` run answers last).
	 */
	function askLimits(trigger: CostTrigger | null) {
		limitsWaiting += 1;
		void invoke<UsageLimits>('usage_limits', { trigger })
			.then((answer) => {
				if (isUsageLimits(answer)) limits = answer;
			})
			.catch(() => {})
			.finally(() => {
				limitsWaiting -= 1;
			});
	}

	/** Req 104: the relay's week drew the all-models bar; read the kept answer again when it changes (no `/cost`). */
	let relayWeekSeen = '';
	function followRelayWeek(s: AgentsSnapshot) {
		const week = s.usage?.seven_day ?? null;
		const key = week ? `${week.used_percentage}|${week.resets_at}` : '';
		if (key === relayWeekSeen) return;
		relayWeekSeen = key;
		if (key) askLimits(null);
	}

	/** Req 104 (A3): the Usage window, one for the app; Rust brings it forward when it is there. */
	function openUsage() {
		void invoke('agents_open_usage').catch(() => {});
	}

	function loadSshHosts() {
		void invoke<SshHostList>('agents_ssh_hosts')
			.then((list) => {
				if (list) sshHosts = list;
			})
			.catch(() => {});
	}

	/** #1040: the Promise of the save goes back to the sheet (it rejects with the command's error); the list is read again either way. */
	function setRemoteHosts(hosts: string[]): Promise<unknown> {
		return invoke('agents_set_remote_hosts', { hosts }).finally(loadSshHosts);
	}

	onMount(() => {
		const offs: Array<() => void> = [];
		let disposed = false;
		const keep = (off: () => void) => {
			if (disposed) off();
			else offs.push(off);
		};

		refresh();
		askRootWindows();
		askLimits('agents_shown');
		subscribeAgentsSnapshot((s) => {
			snapshot = s;
			askRootWindows();
			followRelayWeek(s);
		})
			.then(keep)
			.catch(() => {});
		listen<AgentsWindowState>(AGENTS_WINDOW_STATE_EVENT, (e) => (alwaysOnTop = e.payload.always_on_top))
			.then(keep)
			.catch(() => {});
		listen(MENU_SSH_MACHINES_EVENT, () => {
			openMachinesSignal += 1;
		})
			.then(keep)
			.catch(() => {});
		registerThemeChangedListener((theme) => applyTheme(theme))
			.then(keep)
			.catch(() => {});
		registerUiChromeListeners()
			.then(keep)
			.catch(() => {});
		try {
			const win = getCurrentWindow();
			win.isAlwaysOnTop()
				.then((on) => (alwaysOnTop = on))
				.catch(() => {});
			// Shown again after being hidden: take the list again at once.
			win.onFocusChanged((e) => {
				if (!e.payload) return;
				refresh();
				askRootWindows();
				askLimits('agents_shown');
			})
				.then(keep)
				.catch(() => {});
		} catch {
			// Outside Tauri: no window to ask.
		}

		return () => {
			disposed = true;
			for (const off of offs) off();
		};
	});
</script>

<svelte:head>
	<title>Agents</title>
</svelte:head>

<main class="agents-window">
	<AgentsWindowView
		{snapshot}
		{alwaysOnTop}
		onToggleAlwaysOnTop={toggleAlwaysOnTop}
		onFocusSession={focusSession}
		onMarkRead={markRead}
		{sshHosts}
		onLoadSshHosts={loadSshHosts}
		onSetRemoteHosts={setRemoteHosts}
		{openMachinesSignal}
		{storage}
		onOpenRoot={openRoot}
		onShowRootWindow={showRootWindow}
		onNewWindow={newWindow}
		{openRootKeys}
		{rootWindowNames}
		onSessionEnded={refresh}
		{limits}
		limitsFetching={limitsWaiting > 0}
		onOpenUsage={openUsage}
		onRefreshLimits={() => askLimits('refresh')}
	/>
</main>

<style>
	/* Issue #979: app.css paints html/body --color-bg-surface; under the view (its last rows of the
	   viewport) the Agents document shows the window's ground instead. Only this route's document
	   has main.agents-window, so the other windows keep app.css. */
	:global(html:has(main.agents-window)),
	:global(body:has(main.agents-window)) {
		background-color: var(--color-bg-base);
	}

	.agents-window {
		height: 100vh;
		display: flex;
		flex-direction: column;
	}

	.agents-window > :global(*) {
		flex: 1;
		min-height: 0;
	}
</style>
