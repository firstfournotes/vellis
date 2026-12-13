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

	/** Req 103 contract 1: open (or bring forward) the root's window of the row; only the key is sent. */
	function openRoot(key: string) {
		void invoke('agents_open_root', { key })
			.catch(() => {})
			.finally(askRootWindows);
	}

	function loadSshHosts() {
		void invoke<SshHostList>('agents_ssh_hosts')
			.then((list) => {
				if (list) sshHosts = list;
			})
			.catch(() => {});
	}

	function setRemoteHosts(hosts: string[]) {
		void invoke('agents_set_remote_hosts', { hosts })
			.catch(() => {})
			.finally(loadSshHosts);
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
		subscribeAgentsSnapshot((s) => {
			snapshot = s;
			askRootWindows();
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
		{openRootKeys}
		{rootWindowNames}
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
