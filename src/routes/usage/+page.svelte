<!--
	The Usage window (requirements.md #104, addendum a: A3, A4), label `usage`: one for the app, opened by the bars of
	the Agents window. It is in no capability, so it leans on no plugin API: it only invokes the app's own commands that
	Rust lets this window call (`usage_report`, `usage_limits`; `get_theme` in +layout.ts), and every listener it tries
	to add may fail without stopping it.
	- `usage_report` when shown, when the period, the providers or the environments change, and on Refresh (never as
	  time passes; Cost / Tokens only change what is drawn). Each asks with `remote: 'cached'` first (what Rust keeps of
	  the remote machines, at once); when shown, brought to the front again or given another period it then asks with
	  `fetch` (the hosts whose numbers are old are read again, up to 90 s), on Refresh with `refresh` (all are read
	  again); the providers and the environments ask `cached` only, and `fetch` once after it when its answer lists a
	  host being read (`pending`) (addendum a: A7). The `fetch` / `refresh` answer
	  replaces the `cached` one and a `cached` answer that comes after it is dropped; answers to an earlier choice are
	  dropped
	- `usage_limits` when Limits is shown (`limits_shown`: Rust decides whether a minute has passed) and on Refresh in
	  Limits (`refresh`)
	- when the open window comes to the front again (the DOM's `focus` and `visibilitychange` to visible; the plugin's
	  focus events are not allowed here): what is shown is read again as when it was shown, and the theme is read again
	  (`get_theme`) and applied, since `theme_changed` cannot be listened to
	- the mode and the width chosen with View ▸ Appearance (requirements.md #56) are applied when shown
	  (`restoreUiChrome`) and followed by the `storage` event when another window chooses again; the menu's events
	  cannot be listened to here (Rust sends them to another window)
-->
<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import UsageWindowView from '../../components/usage/UsageWindowView.svelte';
	import { invoke } from '$lib/ipc';
	import { applyTheme, fetchTheme, registerThemeChangedListener } from '$lib/theme';
	import { registerUiChromeListeners, restoreUiChrome } from '$lib/ui-chrome';
	import { isUsageLimits, type CostTrigger, type UsageLimits } from '$lib/agents/usage-bars';
	import {
		isUsageReport,
		type EnvironmentFilter,
		type ProviderFilter,
		type RemoteMode,
		type UsageMode,
		type UsagePeriod,
		type UsageReport
	} from '$lib/usage/usage-report';
	import type { PageData } from './$types';
	import '../../styles/theme.css';
	import '../../styles/app.css';

	let { data }: { data: PageData } = $props();

	const initialTheme = untrack(() => data.theme);
	if (initialTheme) applyTheme(initialTheme);
	restoreUiChrome();

	let period = $state<UsagePeriod>('7d');
	let provider = $state<ProviderFilter>('all');
	let environment = $state<EnvironmentFilter>('all');
	let mode = $state<UsageMode>('tokens');
	let report = $state.raw<UsageReport | null>(null);
	let reportLoading = $state(false);
	let limits = $state.raw<UsageLimits | null>(null);
	let limitsWaiting = $state(0);

	/**
	 * Each choice asks a new set of questions and only the last set's answers are drawn (an older answer that comes
	 * late is dropped). Within a set the hosts' read (`fetch` / `refresh`) wins over what was kept (`cached`).
	 */
	let reportAsked = 0;
	/** The current set's read of the hosts has been drawn: a `cached` answer after it would take newer numbers back. */
	let readDrawn = false;
	/** The current set's questions not answered yet (all of them, and the reads of the hosts). */
	let reportWaiting = 0;
	let readWaiting = 0;
	/** The current set reads the hosts (`fetch` / `refresh`), asked with it or after a `cached` answer with a host being read. */
	let setReads = false;

	function ask(remote: RemoteMode) {
		const mine = reportAsked;
		const asked = { period, provider, environment, remote };
		const read = remote !== 'cached';
		reportWaiting += 1;
		if (read) readWaiting += 1;
		reportLoading = true;
		void invoke<UsageReport>('usage_report', asked)
			.then((answer) => {
				if (!isUsageReport(answer)) return;
				if (mine !== reportAsked) {
					// A read of an earlier set ended: Rust now keeps newer numbers for this period. Ask for them (`cached`,
					// nothing is read again) unless a read of this set is still coming.
					if (read && asked.period === period && readWaiting === 0) ask('cached');
					return;
				}
				if (read) readDrawn = true;
				else if (readDrawn) return;
				report = answer;
				// A host not read for this period yet (the period started anew, or it was not chosen when the period
				// was): read it once. A set that reads the hosts already asks nothing more.
				if (!read && !setReads && (answer.remotes ?? []).some((remote) => remote.state === 'pending')) {
					setReads = true;
					ask('fetch');
				}
			})
			.catch(() => {})
			.finally(() => {
				if (mine !== reportAsked) return;
				reportWaiting -= 1;
				if (read) readWaiting -= 1;
				reportLoading = reportWaiting > 0;
			});
	}

	/** A new set: `cached` at once, then the hosts' read when `read` is given. */
	function loadReport(read: 'fetch' | 'refresh' | null) {
		reportAsked += 1;
		readDrawn = false;
		reportWaiting = 0;
		readWaiting = 0;
		setReads = read !== null;
		ask('cached');
		if (read) ask(read);
	}

	/** The answer that comes last wins (Rust answers from its state when the question is done). */
	function loadLimits(trigger: CostTrigger) {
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

	function choosePeriod(next: UsagePeriod) {
		period = next;
		loadReport('fetch');
	}

	function chooseProvider(next: ProviderFilter) {
		provider = next;
		loadReport(null);
	}

	function chooseEnvironment(next: EnvironmentFilter) {
		environment = next;
		loadReport(null);
	}

	function chooseMode(next: UsageMode) {
		if (next === mode) return;
		mode = next;
		if (next === 'limits') loadLimits('limits_shown');
	}

	function refresh() {
		if (mode === 'limits') loadLimits('refresh');
		else loadReport('refresh');
	}

	onMount(() => {
		const offs: Array<() => void> = [];
		let disposed = false;
		loadReport('fetch');
		// Brought to the front again (the bars of the Agents window only show and focus the open window).
		const readAgain = () => {
			if (disposed || document.visibilityState === 'hidden') return;
			if (mode === 'limits') loadLimits('limits_shown');
			else loadReport('fetch');
			void fetchTheme().then((theme) => {
				if (theme && !disposed) applyTheme(theme);
			});
		};
		const onVisibility = () => {
			if (document.visibilityState === 'visible') readAgain();
		};
		window.addEventListener('focus', readAgain);
		document.addEventListener('visibilitychange', onVisibility);
		offs.push(() => {
			window.removeEventListener('focus', readAgain);
			document.removeEventListener('visibilitychange', onVisibility);
		});
		const keep = (off: () => void) => {
			if (disposed) off();
			else offs.push(off);
		};
		// No capability: the theme's listener may be refused. The window goes on with the theme it was drawn with.
		try {
			registerThemeChangedListener((theme) => applyTheme(theme))
				.then(keep)
				.catch(() => {});
		} catch {
			// Refused at once: nothing to undo.
		}
		// The menu's events are refused here; the `storage` event (another window's choice) is still followed.
		registerUiChromeListeners()
			.then(keep)
			.catch(() => {});
		return () => {
			disposed = true;
			for (const off of offs) off();
		};
	});
</script>

<svelte:head>
	<title>Usage</title>
</svelte:head>

<main class="usage-window">
	<UsageWindowView
		{report}
		{reportLoading}
		{limits}
		limitsFetching={limitsWaiting > 0}
		{period}
		{provider}
		{environment}
		{mode}
		onPeriod={choosePeriod}
		onProvider={chooseProvider}
		onEnvironment={chooseEnvironment}
		onMode={chooseMode}
		onRefresh={refresh}
	/>
</main>

<style>
	:global(html:has(main.usage-window)),
	:global(body:has(main.usage-window)) {
		background-color: var(--color-bg-base);
	}

	.usage-window {
		height: 100vh;
		display: flex;
		flex-direction: column;
	}

	.usage-window > :global(*) {
		flex: 1;
		min-height: 0;
	}
</style>
