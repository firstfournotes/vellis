<!--
	Built-in terminal (requirements.md #76) — one xterm.js terminal on one PTY
	session in Rust.

	The session is started by `terminal_spawn` (the login shell, in the window's
	root — both decided in Rust, 契約3・5・16) and talks over two Tauri
	channels: the output as raw bytes, batched in Rust, and the exit code.
	Every drawn batch is acknowledged (`terminal_ack`) so Rust can stop reading
	while the page is behind (契約8).

	Where the component sits (a Main Area tab, 要件92) is the parent's business:
	the parent closes it when the shell ends with 0 (`onClose`), marks its title
	on a bell (`onBell`) and asks `terminal_busy` with the id from `onStarted`.

	Keys (契約9): Command + K clears, Command + F opens the search bar; Copy and
	Paste come from the Edit menu (WKWebView turns them into copy / paste
	events, which xterm.js handles, bracketed paste included). Option is not
	Meta; Option + drag selects even over a program that takes the mouse.
	A selection made with the mouse is copied when the button is let go, as in
	iTerm2 (Issue #989 の試用).

	Files dropped onto the terminal (段階1 の追補・Issue #908) go in as their
	paths, escaped as Terminal.app does: the page sees only the names, so the
	paths come from the drag pasteboard (`terminal_dropped_paths`), checked
	against the dropped names first. The window-wide file-drop guard still
	cancels the drop's default; this listener only adds the paste.

	A tmux tab (requirements.md #95) is the same component with `tmux`: the
	session comes from `tmux_open` (the login shell attaching to the named
	tmux session, built in Rust) instead of `terminal_spawn`, and only once the
	tab has come to the front (`front`, 契約8 の 1). When the session is gone or
	tmux is missing, the message is written and the parent is told
	(`onTmuxFailed`); a remote machine's tab the parent keeps (it could not
	connect or read, 要件98) attaches again the next time it comes to the
	front. The wheel goes to tmux's copy-mode (`tmux_scroll`) while
	the terminal does not ask for mouse reports (契約6 の 6): xterm.js would
	turn it into arrow keys inside tmux's alternate screen.

	A claude-attach tab (requirements.md #102 契約8) is the same component with
	`claudeAttach`: the session comes from `claude_attach_open` (the login
	shell running `claude attach <id>`, built in Rust from the id of the last
	agents list) and, like a tmux tab, only once the tab has come to the front.
	When the background session is gone, one line is written and the parent
	is told (`onClaudeAttachFailed`). Its OSC 7501 records are not sent to
	Rust: the attach client reports for the background session, which is a row
	of its own (round 0 no 3).

	Links (契約13・要件76 ステージ2): URLs open in the browser (the Git hosts'
	pages in a Web tab, 要件99) and paths (and the `file://` of OSC 8
	hyperlinks) become a plan for the parent
	(`onOpenLink`), only on Command + click. A relative path starts from the
	folder the terminal started in (the start answer's `baseDir`), or in a
	tmux tab from its pane's current folder, asked on each click
	(`tmux_pane_path`); the root's path when neither is known. In a tab of a
	session on another machine than the root's it is not opened (要件111). Open in
	Terminal passes its folder (`folder`) to `terminal_spawn`; Rust checks it
	is under the root.

	Colours (Issue #970): View ▸ Appearance ▸ Terminal ▸ Light / Dark pins the
	terminal to the theme's light / dark values whatever the app's appearance.
	The choice comes with the resolved theme (`get_theme`, then
	`theme_changed`): its values go to xterm.js as they are and onto this
	component's root as the `--color-terminal-*` tokens, which the ground
	around xterm.js reads. Same as App puts nothing on the root and gives
	xterm.js the app's tokens. The colours are put again when the appearance
	changes, when the window is shown and when the tab comes to the front.
	The search bar keeps the app's colours.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { openLinkInWebTab, opensInBrowserByModifier } from '$lib/external-link';
	import { isShortcut } from '$lib/shortcuts';
	import { invoke } from '$lib/ipc';
	import Icon from './Icon.svelte';
	import { attachProgramStatus, ProgramStatusRecords } from '$lib/agents/program-status';
	import { reportsProgramStatus } from '$lib/agents/agent-panel';
	import { claudeAttachFailureMessage } from '$lib/layout/claude-attach-tabs';
	import { tmuxWheelAction } from '$lib/tmux-panel';
	import { sanitizeUntrustedMessage, sanitizeUntrustedText } from '$lib/untrusted-text';
	import {
		attachColorSchemeReport,
		COLOR_SCHEME_DARK_REPORT,
		TERMINAL_FONT_FAMILY,
		TERMINAL_MINIMUM_CONTRAST_RATIO,
		TERMINAL_SCROLLBACK,
		TERMINAL_START_FAILURE_PREFIX,
		decodeOsc52,
		droppedPathsText,
		exitLine,
		findTerminalLinks,
		isCommandKeyAlone,
		loadXterm,
		matchesDroppedNames,
		pasteToTerminal,
		terminalFontSize,
		terminalLinkRange,
		type TerminalLink,
		terminalTheme,
		TERMINAL_TOKEN_NAMES,
		type XtermModules
	} from '$lib/terminal';
	import { fetchTheme, registerThemeChangedListener, type ResolvedTheme } from '$lib/theme';
	import { terminalColorOverrides, terminalThemeMode } from '$lib/terminal-theme';
	import { classifyOsc8Link, resolveTerminalLink, type TerminalLinkPlan } from '$lib/terminal-links';
	import { parseUri, stripTrailingSlashes } from '$lib/go-to-path';
	import { sshUriHost } from '$lib/layout/drop';
	import { isImeKey } from '$lib/ime-key';
	import type { SshHost } from '$lib/layout/ssh-title';
	import {
		DROP_NOTICE_MS,
		DROP_SEND_COMMAND,
		DROP_SEND_LOCAL_COMMAND,
		dropRouteOptions,
		droppedItems,
		GATE_DROP_FLAG,
		GATE_DROP_HOOK,
		remoteDropHost,
		remoteDropRoute,
		sendDroppedFiles,
		sendLocalPaths,
		treeDropPlan,
		type DropReport,
		type DropTerminal,
		type DropUi,
		type RemoteDropHost
	} from '$lib/terminal-remote-drop';
	import { featureFlags } from '$lib/flags.svelte';
	import type { ITheme, Terminal } from '@xterm/xterm';
	import type { FitAddon } from '@xterm/addon-fit';
	import type { SearchAddon } from '@xterm/addon-search';

	interface Props {
		/** The body zoom in percent (要件#36, 100 = 1.0): the font is 14px × zoom (契約11). */
		zoom?: number;
		/** The shell ended with 0 (契約7): the parent closes the terminal. */
		onClose?: () => void;
		/** The terminal rang its bell (契約10): the parent marks its title. */
		onBell?: () => void;
		/** The session started; its id is what `terminal_busy` takes. */
		onStarted?: (sessionId: number) => void;
		/** A tmux tab (要件95): attach to this session (`tmux_open`) instead of starting a shell. */
		/** 要件98 契約14: `host` = a session of that SSH machine (attached through `ssh -t`). */
		tmux?: { session: string; detachOthers: boolean; host?: string };
		/** Whether the tab is in front. A tmux tab attaches the first time it is (契約8 の 1). */
		front?: boolean;
		/** `tmux_open` failed (the session is gone, tmux is missing): the message, for the parent. */
		onTmuxFailed?: (message: string) => void;
		/** A claude-attach tab (要件102): attach to this background session (`claude_attach_open`) instead of starting a shell. */
		claudeAttach?: { sessionId: string; name: string };
		/** `claude_attach_open` failed (the background session is gone, claude is missing): the one line, for the parent. */
		onClaudeAttachFailed?: (message: string) => void;
		/** The window's root (`file://` or `ssh://`): where path links open (要件76 ステージ2). */
		rootUri?: string;
		/** Open in Terminal: the folder (a URI under the root) to start in. Rust checks it (契約5). */
		folder?: string;
		/** A path link (or an OSC 8 `file://`) was Command + clicked: where it opens, for the parent. */
		onOpenLink?: (plan: TerminalLinkPlan) => void;
		/** The title of the tab, sent with the OSC 7501 records (req 94 contract 3). */
		tabTitle?: string;
		/** The name of the window's root, sent with the OSC 7501 records (req 94 contract 3). */
		rootName?: string;
		/** 要件120 契約1 の ③: the tab's foreground ssh destination (要件107), where dropped files go. */
		sshHost?: SshHost | null;
	}

	let {
		zoom = 100,
		onClose,
		onBell,
		onStarted,
		tmux,
		front = true,
		onTmuxFailed,
		claudeAttach,
		onClaudeAttachFailed,
		rootUri,
		folder,
		onOpenLink,
		tabTitle = 'Terminal',
		rootName = '',
		sshHost = null
	}: Props = $props();

	/** What `terminal_spawn`, `tmux_open` and `claude_attach_open` answer (older answers lack the link fields). */
	interface TerminalStarted {
		id: number;
		notice: string | null;
		baseDir?: string | null;
		home?: string | null;
		hostName?: string;
	}

	/** What path links are resolved against, from the start answer. */
	let linkBase: { baseDir: string | null; home: string | null; hostName: string } = {
		baseDir: null,
		home: null,
		hostName: ''
	};

	let root: HTMLDivElement | undefined = $state();
	let container: HTMLDivElement | undefined = $state();
	let searchInput: HTMLInputElement | undefined = $state();
	let term: Terminal | null = null;
	let fit: FitAddon | null = null;
	let search: SearchAddon | null = null;
	let sessionId: number | null = null;
	let exited = false;
	/**
	 * The link under the pointer, as xterm.js's hover / leave of the link provider and OSC 8 last told: `key` is
	 * its text and range (what xterm.js compares links by), `text` its text (a URL or a path), `open` opens it.
	 */
	let hoveredLink: { key: string; text: string; open: (event: MouseEvent) => void } | null = null;
	/** Starts the session once xterm.js is ready (set in onMount). */
	let startSession: (() => Promise<void>) | null = null;
	let ready = $state(false);
	let startRequested = false;
	/**
	 * 要件98: a remote tab's attach failed (the page kept the tab): try again the next time it comes to the front.
	 * Issue #1001: reactive, so a failure that comes back while the tab is behind still arms the retry.
	 */
	let retryWhenFront = $state(false);
	let failure = $state<string | null>(null);

	let searchOpen = $state(false);
	let searchQuery = $state('');
	let caseSensitive = $state(false);
	let wholeWord = $state(false);
	let useRegex = $state(false);

	const encoder = new TextEncoder();

	/** The resolved theme last handed over (`get_theme`, `theme_changed`); none = Same as App. */
	let resolvedTheme: ResolvedTheme | null = null;

	/**
	 * xterm.js's colours now (Issue #970): the chosen Light / Dark values themselves, else the app's
	 * tokens read from `<html>`. Never from this component's root or below: WebKit may keep a stale
	 * computed style there (inside a hidden tab) after the inline tokens changed.
	 */
	function currentXtermTheme(): ITheme {
		const overrides = terminalColorOverrides(terminalThemeMode(resolvedTheme), resolvedTheme);
		const app = getComputedStyle(document.documentElement);
		return terminalTheme((name) => overrides[name] ?? app.getPropertyValue(name));
	}

	/**
	 * Put the terminal's own colours on the root (none for Same as App) and the current colours into
	 * xterm.js. The one place both are set, so a call that runs late still writes what is in effect.
	 * xterm.js is only told when its colours differ (setting them redraws the whole terminal).
	 */
	function applyColours() {
		if (root) {
			const overrides = terminalColorOverrides(terminalThemeMode(resolvedTheme), resolvedTheme);
			for (const name of TERMINAL_TOKEN_NAMES) {
				const value = overrides[name];
				if (value === undefined) root.style.removeProperty(name);
				else root.style.setProperty(name, value);
			}
		}
		if (!term) return;
		const next = currentXtermTheme();
		const now = (term.options.theme ?? {}) as Record<string, unknown>;
		if (Object.entries(next).some(([key, value]) => now[key] !== value)) term.options.theme = next;
	}

	function send(bytes: Uint8Array) {
		if (sessionId === null || exited) return;
		void invoke('terminal_write', { id: sessionId, data: Array.from(bytes) }).catch(() => {});
	}

	let fitScheduled = false;
	function scheduleFit() {
		if (fitScheduled) return;
		fitScheduled = true;
		requestAnimationFrame(() => {
			fitScheduled = false;
			try {
				fit?.fit();
			} catch {
				// hidden or zero-sized: the next resize fits again
			}
		});
	}

	/** The root's path on the terminal's side (relative links start there when nothing better is known). */
	function rootPath(root: string): string {
		return parseUri(stripTrailingSlashes(root))?.path ?? '/';
	}

	/**
	 * Command + click on a path (契約13・AC-76-32): the plan goes to the parent.
	 * A tmux tab asks its pane's current folder at each click ((s2-b)); that
	 * folder means nothing on another machine, so a tab kept from a root of
	 * another machine says "not found" (要件111 契約9・19).
	 */
	async function openPathLink(target: { path: string; line?: number; column?: number }) {
		const root = rootUri;
		if (!root || !onOpenLink) return;
		let baseDir = (tmux ? null : linkBase.baseDir) ?? rootPath(root);
		const relative = !target.path.startsWith('/') && target.path !== '~' && !target.path.startsWith('~/');
		if (tmux && relative && (tmux.host ?? null) !== sshUriHost(root)) {
			onOpenLink({ kind: 'not-found' });
			return;
		}
		if (tmux && relative && sessionId !== null) {
			try {
				const pane = await invoke<string | null>('tmux_pane_path', { id: sessionId });
				if (pane) baseDir = pane;
			} catch {
				// tmux could not tell: the root's path
			}
		}
		onOpenLink?.(resolveTerminalLink(target, { rootUri: root, baseDir, home: linkBase.home }));
	}

	/** A Git host's page opens in a Web tab (要件99), or in the browser with Option held too (要件131 契約2 の 1). */
	function openWebLink(url: string, event: MouseEvent) {
		if (opensInBrowserByModifier(url, event) || !openLinkInWebTab(url)) {
			openUrl(url).catch((err) => console.warn(`Failed to open ${url} in the browser:`, err));
		}
	}

	function activateLink(link: TerminalLink, event: MouseEvent) {
		if (!event.metaKey) return;
		if (link.kind === 'path') {
			void openPathLink({ path: link.path, line: link.line, column: link.column });
		} else {
			openWebLink(link.text, event);
		}
	}

	/** A link's identity: its text and range, as xterm.js compares links. */
	function terminalLinkKey(text: string, range: { start: { x: number; y: number }; end: { x: number; y: number } }) {
		return `${range.start.x},${range.start.y}-${range.end.x},${range.end.y} ${text}`;
	}

	/**
	 * Makes xterm.js's link handling look again at the cell under `event`, so that `hoveredLink` is the link there
	 * (or null). xterm.js asks the link providers only when the pointer moves to another cell, and reuses what a row
	 * gave while the pointer stays on it: the pointer goes to the first row, then to the last, then to the cell, so
	 * the cell's row is asked afresh. The moves do not bubble to `.xterm`, so none is reported to the program.
	 */
	function lookForLinkAt(screen: HTMLElement, event: MouseEvent) {
		const rect = screen.getBoundingClientRect();
		const far = 100_000;
		for (const clientY of [rect.top - far, rect.bottom + far, event.clientY]) {
			screen.dispatchEvent(new MouseEvent('mousemove', { clientX: event.clientX, clientY, metaKey: event.metaKey }));
		}
	}

	/** An OSC 8 hyperlink (AC-76-34): opened only on Command + click; unknown schemes and hosts do nothing. */
	function activateOsc8(event: MouseEvent, uri: string) {
		if (!event.metaKey) return;
		const target = classifyOsc8Link(uri, { localHostName: linkBase.hostName });
		if (target.kind === 'browser') {
			openWebLink(target.url, event);
		} else if (target.kind === 'path') {
			void openPathLink({ path: target.path, line: target.line, column: target.column });
		}
	}

	function searchOptions() {
		return { caseSensitive, wholeWord, regex: useRegex };
	}

	function findNext() {
		if (searchQuery) search?.findNext(searchQuery, searchOptions());
	}

	function findPrevious() {
		if (searchQuery) search?.findPrevious(searchQuery, searchOptions());
	}

	async function openSearch() {
		searchOpen = true;
		await tick();
		searchInput?.focus();
		searchInput?.select();
	}

	/** The parent focuses the terminal when its tab comes to the front (要件76 段階1). Does nothing before xterm opens. */
	export function focus(): void {
		term?.focus();
	}

	/**
	 * 要件92 第4段 (ak): paths of tree rows dropped onto this terminal go in the
	 * same way as files dropped from Finder (Issue #908): escaped, separated by
	 * spaces, a trailing space and no newline. The paths are known inside the
	 * window, so the drag pasteboard is not read. Nothing happens for an empty list.
	 */
	export function insertDroppedPaths(paths: readonly string[]): void {
		if (!term || paths.length === 0) return;
		// 要件120 契約9・10: a remote terminal gets a local root's rows sent, an ssh root's rows of the
		// same host pasted as they are, and nothing from another host. A local terminal: as above.
		const plan = treeDropPlan(rootUri, dropHost(), paths);
		if (plan.kind === 'paste') {
			pasteToTerminal(term, droppedPathsText(plan.paths));
			term.focus();
		} else if (plan.kind === 'send-local') {
			// A send-local plan has a host, so it has a route; none would be the strict one (③).
			const route = remoteDropRoute(dropTerminal()) ?? 'ssh';
			void sendLocalPaths(
				plan.host,
				plan.paths,
				(target, list) => invoke<DropReport>(DROP_SEND_LOCAL_COMMAND, { host: target, paths: list }, dropRouteOptions(route)),
				dropUiForSend()
			);
		} else {
			showDropNotice(plan.message);
		}
	}

	/** 要件120 契約1: where files dropped on this terminal go (the props now), or null for a local terminal. */
	function dropHost(): RemoteDropHost | null {
		return remoteDropHost(dropTerminal());
	}

	function dropTerminal(): DropTerminal {
		return { kind: claudeAttach ? 'claude-attach' : tmux ? 'tmux' : 'terminal', rootUri, tmuxHost: tmux?.host, sshHost };
	}

	/**
	 * 要件120: the later half of a drop (after the trusted-drop check): on a remote terminal the files'
	 * contents (any OS) go to that host, with where the host came from, and the remote paths go in.
	 * The items are read here, during the drop. False on a local terminal (nothing is done).
	 */
	function sendDroppedToRemote(transfer: { files: ArrayLike<File>; items?: ArrayLike<DataTransferItem> }): boolean {
		const terminal = dropTerminal();
		const remote = remoteDropHost(terminal);
		const route = remoteDropRoute(terminal);
		if (!remote || !route) return false;
		const items = droppedItems(transfer);
		void sendDroppedFiles(remote, items, (body) => invoke<DropReport>(DROP_SEND_COMMAND, body, dropRouteOptions(route)), dropUiForSend());
		return true;
	}

	// 要件120 AC-120-9: the gate run's hook, only while the existing dev-build flag is on and the tab is in front.
	$effect(() => {
		if (!front || !featureFlags.isEnabled(GATE_DROP_FLAG)) return;
		const w = window as unknown as Record<string, unknown>;
		const hook = (files: File[]) => sendDroppedToRemote({ files });
		w[GATE_DROP_HOOK] = hook;
		return () => {
			if (w[GATE_DROP_HOOK] === hook) delete w[GATE_DROP_HOOK];
		};
	});

	/**
	 * 要件120 契約6: the small line at the top right — a notice for a few seconds, else the progress of the
	 * latest send still going (drops in a row each keep their own progress; the line clears when the last ends).
	 */
	let dropStatus = $state<string | null>(null);
	let dropStatusTimer: ReturnType<typeof setTimeout> | null = null;
	let dropNotice: string | null = null;
	const dropSends = new Map<number, string>();
	let nextDropSend = 0;
	function refreshDropStatus() {
		dropStatus = dropNotice ?? [...dropSends.values()].at(-1) ?? null;
	}
	function clearDropNotice() {
		if (dropStatusTimer !== null) clearTimeout(dropStatusTimer);
		dropStatusTimer = null;
		dropNotice = null;
	}
	function showDropNotice(line: string) {
		clearDropNotice();
		dropNotice = line;
		dropStatusTimer = setTimeout(() => {
			dropStatusTimer = null;
			dropNotice = null;
			refreshDropStatus();
		}, DROP_NOTICE_MS);
		refreshDropStatus();
	}
	function paste(text: string) {
		if (!term) return;
		pasteToTerminal(term, text);
		term.focus();
	}
	/** The UI of one send: its progress is its own; notices and pastes are shared. */
	function dropUiForSend(): DropUi {
		const id = nextDropSend++;
		return {
			progress: (text) => {
				if (text === null) {
					dropSends.delete(id);
				} else {
					dropSends.delete(id);
					dropSends.set(id, text);
					clearDropNotice();
				}
				refreshDropStatus();
			},
			notice: showDropNotice,
			paste
		};
	}

	function closeSearch() {
		searchOpen = false;
		search?.clearDecorations();
		term?.clearSelection();
		term?.focus();
	}

	function onSearchInput(event: Event) {
		searchQuery = (event.currentTarget as HTMLInputElement).value;
		findNext();
	}

	function onSearchKey(event: KeyboardEvent) {
		// Issue #1034, #1084: the Escape that cancels a conversion and the Enter that confirms it are left to the IME.
		if (isImeKey(event)) return;
		const pressed = { key: event.key, shiftKey: event.shiftKey };
		const previous = isShortcut(pressed, 'find.previous');
		if (previous || isShortcut(pressed, 'find.next')) {
			event.preventDefault();
			if (previous) findPrevious();
			else findNext();
		} else if (isShortcut({ key: event.key }, 'find.close')) {
			event.preventDefault();
			closeSearch();
		}
	}

	function toggleCaseSensitive() {
		caseSensitive = !caseSensitive;
		findNext();
	}

	function toggleWholeWord() {
		wholeWord = !wholeWord;
		findNext();
	}

	function toggleRegex() {
		useRegex = !useRegex;
		findNext();
	}

	// The body zoom follows into the terminal (契約11).
	$effect(() => {
		const size = terminalFontSize(zoom);
		if (term && term.options.fontSize !== size) {
			term.options.fontSize = size;
			scheduleFit();
		}
	});

	// Coming to the front, the colours are put again (Issue #970): a change made while the tab was
	// hidden may not have reached xterm.js.
	let wasFront = false;
	$effect(() => {
		const now = front;
		if (now && !wasFront) applyColours();
		wasFront = now;
	});

	// A tmux or claude-attach tab attaches when it first comes to the front (要件95 契約8 の 1・要件102 契約8 の 5);
	// a plain terminal starts at once.
	$effect(() => {
		const wanted = ready && ((tmux === undefined && claudeAttach === undefined) || front);
		if (!wanted || startRequested || !startSession) return;
		startRequested = true;
		void startSession();
	});

	// 要件98: once a failed remote tab has gone behind, the next time it comes to the front attaches again (never
	// again and again while it stays in front).
	$effect(() => {
		if (front || !retryWhenFront) return;
		retryWhenFront = false;
		startRequested = false;
	});

	onMount(() => {
		let disposed = false;
		const cleanups: Array<() => void> = [];

		// The terminal's colours (Issue #970): each change, then the theme in effect now. get_theme is
		// asked only once the subscription is in place, so a change sent in between is not lost; a change
		// that arrives first still wins over the answer of get_theme. Outside Tauri there is no event
		// route; get_theme is asked all the same.
		let themeChanged = false;
		const fetchCurrent = () => {
			if (disposed) return;
			void fetchTheme().then((theme) => {
				if (disposed || themeChanged) return;
				resolvedTheme = theme;
				applyColours();
			});
		};
		registerThemeChangedListener((theme) => {
			themeChanged = true;
			resolvedTheme = theme;
			applyColours();
		}).then(
			(unlisten) => {
				if (disposed) unlisten();
				else cleanups.push(unlisten);
				fetchCurrent();
			},
			fetchCurrent
		);

		void (async () => {
			let x: XtermModules;
			let Channel: typeof import('@tauri-apps/api/core').Channel;
			try {
				// The IPC channel class is read here, with xterm.js, rather than at
				// the top of the module.
				[x, { Channel }] = await Promise.all([loadXterm(), import('@tauri-apps/api/core')]);
			} catch (err) {
				failure = `${TERMINAL_START_FAILURE_PREFIX}${String(err)}`;
				return;
			}
			if (disposed || !container) return;
			const t = new x.Terminal({
				fontFamily: TERMINAL_FONT_FAMILY,
				fontSize: terminalFontSize(zoom),
				scrollback: TERMINAL_SCROLLBACK,
				cursorBlink: true,
				cursorStyle: 'block',
				macOptionIsMeta: false,
				macOptionClickForcesSelection: true,
				allowProposedApi: true,
				minimumContrastRatio: TERMINAL_MINIMUM_CONTRAST_RATIO,
				theme: currentXtermTheme(),
				// OSC 8 hyperlinks: every scheme reaches the handler, which keeps only
				// http(s) and this Mac's file:// (classifyOsc8Link).
				linkHandler: {
					activate: (event, uri) => activateOsc8(event, uri),
					hover: (_event, uri, range) => {
						hoveredLink = { key: terminalLinkKey(uri, range), text: uri, open: (event) => activateOsc8(event, uri) };
					},
					leave: () => (hoveredLink = null),
					allowNonHttpProtocols: true
				}
			});
			term = t;
			fit = new x.FitAddon();
			search = new x.SearchAddon();
			t.loadAddon(fit);
			t.loadAddon(search);
			// Emoji and other wide characters take two cells (Unicode 11 widths).
			t.loadAddon(new x.Unicode11Addon());
			t.unicode.activeVersion = '11';
			t.open(container);
			// WebGL when the context can be had; the DOM renderer otherwise or
			// once the context is lost (契約8).
			try {
				const webgl = new x.WebglAddon();
				webgl.onContextLoss(() => webgl.dispose());
				t.loadAddon(webgl);
			} catch {
				// no WebGL: xterm.js keeps drawing with the DOM
			}
			try {
				fit.fit();
			} catch {
				// not laid out yet
			}

			t.attachCustomKeyEventHandler((event) => {
				// The Command key on its own never reaches xterm.js: while the IME is
				// composing, xterm.js would send the marked text and the IME's commit
				// would send it again (isCommandKeyAlone).
				if (isCommandKeyAlone(event)) return false;
				if (event.type !== 'keydown' || !event.metaKey) return true;
				// Option + Command + 矢印は隣のグループへ(Issue #911)。window の keydown(capture)が受けるので、
				// xterm.js には渡さない(シェルへ送らない)。
				if (event.altKey && !event.shiftKey && !event.ctrlKey && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) return false;
				if (isShortcut(event, 'terminal.clear')) {
					event.preventDefault();
					t.clear();
					return false;
				}
				if (isShortcut(event, 'terminal.find')) {
					event.preventDefault();
					void openSearch();
					return false;
				}
				// Every other Command key goes to the menu (Copy, Paste, zoom …).
				return true;
			});

			// URLs open in the browser and paths go to the parent, on Command + click
			// (契約13). Nothing is asked of Rust until the click.
			// The range is in cells: a wide character before the link takes two (Issue #978).
			const linkProvider = t.registerLinkProvider({
				provideLinks(y, callback) {
					const bufferLine = t.buffer.active.getLine(y - 1);
					const line = bufferLine?.translateToString(true) ?? '';
					const links = findTerminalLinks(line).map((link) => {
						const cells = terminalLinkRange(line, link, bufferLine);
						const range = {
							start: { x: cells.start, y },
							end: { x: cells.end, y }
						};
						return {
							range,
							text: link.text,
							activate(event: MouseEvent) {
								activateLink(link, event);
							},
							hover: () => {
								hoveredLink = { key: terminalLinkKey(link.text, range), text: link.text, open: (event) => activateLink(link, event) };
							},
							leave: () => (hoveredLink = null)
						};
					});
					callback(links.length ? links : undefined);
				}
			});
			cleanups.push(() => linkProvider.dispose());

			// Command + click on a link opens it and does not reach the program, even
			// when the program asked for the mouse (Claude Code: ?1003h ?1006h), as in
			// iTerm2 (Issue #978 (A)). xterm.js reports the press from `.xterm`, so the
			// press and its release stop at the screen, after xterm.js's link handling
			// there has seen them. Other clicks go on as before.
			// The link is the one under the press itself, not only the one xterm.js last
			// hovered: xterm.js looks for a link only when the pointer moves to another
			// cell, so a press with no move to its cell first (the pointer came back
			// without moving over the terminal, or the link was drawn under a resting
			// pointer) found none and went to the program (Issue #978, the tmux tab).
			// Without mouse reporting xterm.js handles the click by itself, except Command + Option + click on a
			// Git host's link (要件131 契約2 の 1): it takes the same way, or xterm.js would also move the shell's
			// cursor there with arrow keys (altClickMovesCursor).
			const screen = t.element?.querySelector<HTMLElement>('.xterm-screen');
			if (screen) {
				let pressed: { key: string; openOnRelease: boolean } | null = null;
				const onPress = (event: MouseEvent) => {
					pressed = null;
					if (!event.metaKey) return;
					const reported = (t.modes?.mouseTrackingMode ?? 'none') !== 'none';
					if (!reported && !event.altKey) return;
					// What xterm.js's link handling took for this press (it opens that link on the release).
					const seen = hoveredLink?.key ?? null;
					lookForLinkAt(screen, event);
					const link = hoveredLink;
					if (!link || (!reported && !opensInBrowserByModifier(link.text, event))) return;
					// xterm.js opens it when it took the same link; otherwise the release here does.
					pressed = { key: link.key, openOnRelease: link.key !== seen };
					event.preventDefault();
					event.stopPropagation();
					t.focus();
				};
				const onRelease = (event: MouseEvent) => {
					const kept = pressed;
					if (!kept) return;
					pressed = null;
					event.stopPropagation();
					if (kept.openOnRelease && hoveredLink?.key === kept.key) hoveredLink.open(event);
				};
				screen.addEventListener('mousedown', onPress);
				screen.addEventListener('mouseup', onRelease);
				cleanups.push(() => {
					screen.removeEventListener('mousedown', onPress);
					screen.removeEventListener('mouseup', onRelease);
				});
			}

			// OSC 52 (Issue #989): a program's write to the clipboard (Claude Code, tmux passing it on,
			// printf) goes to the Mac's clipboard through Rust. Queries (`?`) are never answered, and
			// anything that does not decode is dropped (decodeOsc52).
			const setClipboard = (text: string) => void invoke('terminal_set_clipboard', { text }).catch(() => {});
			try {
				const clipboardHandler = t.parser.registerOscHandler(52, (data) => {
					const text = decodeOsc52(data);
					if (text !== null) setClipboard(text);
					return true;
				});
				cleanups.push(() => clipboardHandler.dispose());
			} catch {
				// no OSC parser to hook into: the terminal still works without OSC 52
			}

			// OSC 7501 (req 94 contract 3): answer the query and keep the table of records, even while
			// the tab is not in front. The table goes to Rust whenever it changes (once the session id
			// is known).
			const records = new ProgramStatusRecords();
			let recordsPending = false;
			// A claude-attach tab's records are not rows (round 0 no 3): they are kept to answer the query only.
			const reporting = reportsProgramStatus(claudeAttach ? 'claude-attach' : tmux ? 'tmux' : 'terminal');
			const reportRecords = () => {
				if (!reporting) return;
				if (sessionId === null) {
					recordsPending = true;
					return;
				}
				recordsPending = false;
				void invoke('agents_report_records', {
					sessionId,
					records: records.snapshot(),
					tabTitle,
					rootName
				}).catch(() => {});
			};
			try {
				const programStatus = attachProgramStatus(t, {
					send,
					onReport: (report) => {
						if (records.apply(report)) reportRecords();
					}
				});
				cleanups.push(() => programStatus.dispose());
			} catch {
				// no OSC parser to hook into: the terminal still works without the records
			}
			// The colour-scheme query `CSI ? 996 n` is answered "dark" (Issue #991). Queries that arrive
			// before the session id is known are counted and answered once it is (send() drops until then).
			let pendingColorSchemeAnswers = 0;
			const answerColorScheme = () => t.input(COLOR_SCHEME_DARK_REPORT, false);
			const flushColorSchemeAnswers = () => {
				const n = pendingColorSchemeAnswers;
				pendingColorSchemeAnswers = 0;
				for (let i = 0; i < n; i++) answerColorScheme();
			};
			try {
				const colorScheme = attachColorSchemeReport(t, () => {
					if (sessionId === null) pendingColorSchemeAnswers += 1;
					else answerColorScheme();
				});
				cleanups.push(() => {
					pendingColorSchemeAnswers = 0;
					colorScheme.dispose();
				});
			} catch {
				// no CSI parser to hook into: the terminal still works without the answer
			}

			// Files dropped onto the terminal go in as their paths (Issue #908).
			// Only a real drop of files reads the drag pasteboard, and only paths
			// whose names match the dropped files go in: the pasteboard keeps the
			// previous drag after it ends.
			const host = container;
			const onDrop = (event: DragEvent) => {
				const transfer = event.dataTransfer;
				if (!event.isTrusted || !transfer || !Array.from(transfer.types).includes('Files')) return;
				// 要件120: a remote terminal sends the files; the drag pasteboard is not read.
				if (sendDroppedToRemote(transfer)) return;
				const names = Array.from(transfer.files, (f) => f.name);
				void invoke<string[]>('terminal_dropped_paths')
					.then((paths) => {
						if (disposed || !matchesDroppedNames(names, paths)) return;
						pasteToTerminal(t, droppedPathsText(paths));
						t.focus();
					})
					.catch(() => {});
			};
			host.addEventListener('drop', onDrop);
			cleanups.push(() => host.removeEventListener('drop', onDrop));

			// A selection made with Option + drag stays while the pointer moves with no button held,
			// as in iTerm2 (Issue #989 (E)). xterm.js reports such moves from `.xterm` when the program
			// asked for every move (?1003h), and a report counts as user input, which clears the
			// selection. So while the selection lasts, such a move never reaches `.xterm`'s listener:
			// - on the screen it stops at the screen, after xterm.js's link hover and pointer shape there
			//   have seen it;
			// - anywhere else in `.xterm` (the scrollbar, the margin fit leaves, the scrollable element)
			//   it stops on the way down, at the host, since nothing there needs it.
			// A press, a move with a button held, and any move without a selection go on as before.
			const quietMove = (event: MouseEvent) =>
				event.buttons === 0 && t.hasSelection() && t.modes?.mouseTrackingMode === 'any';
			const onScreenMove = (event: MouseEvent) => {
				if (quietMove(event)) event.stopPropagation();
			};
			const onHostMove = (event: MouseEvent) => {
				const target = event.target;
				if (!(target instanceof Node) || !t.element?.contains(target) || screen?.contains(target)) return;
				if (quietMove(event)) event.stopPropagation();
			};
			screen?.addEventListener('mousemove', onScreenMove);
			host.addEventListener('mousemove', onHostMove, { capture: true });
			cleanups.push(() => {
				screen?.removeEventListener('mousemove', onScreenMove);
				host.removeEventListener('mousemove', onHostMove, { capture: true });
			});

			// A selection made with the mouse (a drag, Option + drag, a double-click's word, a triple-click's line)
			// goes to the clipboard when the button is let go, as iTerm2 does by default (Issue #989 の試用).
			// Only a press of the main button inside the terminal counts; the release may be anywhere, so it is
			// caught on the document, before anything can stop it. A selection the press did not make is not
			// copied again: the one there at the press is remembered, and forgotten once xterm.js's own press
			// handling (on `.xterm`, before the listener here) has started a new one. A press reported to the
			// program, or a Command + click on a link, leaves no new selection. Selections not made with the
			// mouse (a search's match) never reach here.
			// A press and its release are a pair: the remembered press is forgotten when its release cannot
			// come (a context menu took it, the window lost focus) or another press starts outside the terminal,
			// so a later, unrelated release copies nothing. A Control + press (the Mac's secondary click) does not
			// count, and neither does a press that never reached xterm.js's press handling (a Command + press on
			// a link, stopped at `.xterm-screen`): the selection was not made by it, even if output scrolled it.
			const selectionKey = () => {
				const range = t.hasSelection() ? t.getSelectionPosition() : undefined;
				return range ? `${range.start.x},${range.start.y}-${range.end.x},${range.end.y}` : null;
			};
			let selectPress: { before: string | null; seen: boolean } | null = null;
			const forgetSelectPress = () => {
				selectPress = null;
			};
			const onSelectPress = (event: MouseEvent) => {
				selectPress = event.button === 0 && !event.ctrlKey ? { before: selectionKey(), seen: false } : null;
			};
			const onSelectPressSeen = () => {
				if (!selectPress) return;
				selectPress.seen = true;
				if (!t.hasSelection()) selectPress.before = null;
			};
			const onSelectRelease = (event: MouseEvent) => {
				const press = selectPress;
				if (!press || event.button !== 0) return;
				selectPress = null;
				if (!press.seen) return;
				// xterm.js settles the selection in its own release listener, after this one.
				setTimeout(() => {
					if (disposed || selectionKey() === press.before) return;
					const text = t.getSelection();
					if (text) setClipboard(text);
				}, 0);
			};
			const xtermElement = t.element;
			// Any press forgets the last one. On the document, in capture, it runs before the host's listener,
			// so a press inside the terminal is remembered again there and a press anywhere else leaves nothing.
			document.addEventListener('mousedown', forgetSelectPress, { capture: true });
			host.addEventListener('mousedown', onSelectPress, { capture: true });
			xtermElement?.addEventListener('mousedown', onSelectPressSeen);
			document.addEventListener('mouseup', onSelectRelease, { capture: true });
			host.addEventListener('contextmenu', forgetSelectPress, { capture: true });
			window.addEventListener('blur', forgetSelectPress);
			cleanups.push(() => {
				document.removeEventListener('mousedown', forgetSelectPress, { capture: true });
				host.removeEventListener('mousedown', onSelectPress, { capture: true });
				xtermElement?.removeEventListener('mousedown', onSelectPressSeen);
				document.removeEventListener('mouseup', onSelectRelease, { capture: true });
				host.removeEventListener('contextmenu', forgetSelectPress, { capture: true });
				window.removeEventListener('blur', forgetSelectPress);
			});

			// Acknowledgements that arrive before the session id is known.
			let pendingAck = 0;
			const ack = (n: number) => {
				if (sessionId === null) {
					pendingAck += n;
					return;
				}
				void invoke('terminal_ack', { id: sessionId, bytes: n }).catch(() => {});
			};

			const onOutput = new Channel<ArrayBuffer | Uint8Array>();
			onOutput.onmessage = (message) => {
				const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
				t.write(bytes, () => ack(bytes.length));
			};
			const onExit = new Channel<number>();
			onExit.onmessage = (code) => {
				if (disposed || exited) return;
				exited = true;
				// The shell ended: working / blocked records go, done / error / idle stay (req 94 contract 3).
				if (records.onProcessExit()) reportRecords();
				if (code === 0) {
					onClose?.();
				} else {
					t.write(`\r\n${exitLine(code)}\r\n`);
					t.options.disableStdin = true;
				}
			};

			t.onData((data) => send(encoder.encode(data)));
			t.onBinary((data) => send(Uint8Array.from(data, (c) => c.charCodeAt(0) & 0xff)));
			t.onResize(({ cols, rows }) => {
				if (sessionId === null || exited) return;
				void invoke('terminal_resize', { id: sessionId, cols, rows }).catch(() => {});
			});
			t.onBell(() => onBell?.());

			// Both exist in the app's WebKit; a bare test DOM may lack them, and the terminal still starts.
			if (typeof ResizeObserver !== 'undefined') {
				const observer = new ResizeObserver(() => scheduleFit());
				observer.observe(container);
				cleanups.push(() => observer.disconnect());
			}

			// Re-read the colours when the appearance changes (契約10), right away rather than in an
			// animation frame, which a hidden window may hold back (Issue #970). And again when the
			// window is shown, for a change made while it was hidden.
			const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
			media?.addEventListener('change', applyColours);
			cleanups.push(() => media?.removeEventListener('change', applyColours));
			const onVisibility = () => {
				if (document.visibilityState === 'visible') applyColours();
			};
			document.addEventListener('visibilitychange', onVisibility);
			cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
			const themeObserver = new MutationObserver(applyColours);
			themeObserver.observe(document.documentElement, {
				attributes: true,
				attributeFilter: ['data-theme']
			});
			themeObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
			cleanups.push(() => themeObserver.disconnect());

			// The wheel of a tmux tab scrolls tmux's copy-mode while nothing asks for mouse reports
			// (契約6 の 6). Caught before xterm.js sees it, so it never becomes arrow keys.
			// 要件98: a remote machine's tab is not this Mac's tmux (`tmux_scroll` cannot reach it), so its
			// wheel goes to xterm.js as in a plain terminal.
			if (tmux && tmux.host === undefined) {
				const onWheel = (event: WheelEvent) => {
					if (sessionId === null || exited) return;
					const rowHeight = (t.element ?? host).clientHeight / Math.max(t.rows, 1);
					const action = tmuxWheelAction(event, rowHeight, t.modes.mouseTrackingMode);
					if (!action) return;
					event.preventDefault();
					event.stopPropagation();
					void invoke('tmux_scroll', { id: sessionId, direction: action.direction, lines: action.lines }).catch(
						() => {}
					);
				};
				host.addEventListener('wheel', onWheel, { capture: true, passive: false });
				cleanups.push(() => host.removeEventListener('wheel', onWheel, { capture: true }));
			}

			startSession = async () => {
				const attach = tmux;
				exited = false;
				const background = claudeAttach;
				try {
					const size = { cols: t.cols, rows: t.rows, onOutput, onExit };
					let started: TerminalStarted;
					if (background) {
						started = await invoke<TerminalStarted>('claude_attach_open', { sessionId: background.sessionId, ...size });
					} else if (attach) {
						started = await invoke<TerminalStarted>('tmux_open', {
							session: attach.session,
							detachOthers: attach.detachOthers,
							...size,
							...(attach.host !== undefined ? { host: attach.host } : {})
						});
					} else {
						started = await invoke<TerminalStarted>('terminal_spawn', {
							...size,
							// Open in Terminal only.
							...(folder ? { folder } : {})
						});
					}
					if (disposed) {
						void invoke('terminal_kill', { id: started.id }).catch(() => {});
						return;
					}
					sessionId = started.id;
					linkBase = {
						baseDir: started.baseDir ?? null,
						home: started.home ?? null,
						hostName: started.hostName ?? ''
					};
					if (started.notice) t.write(`${started.notice}\r\n`);
					if (pendingAck > 0) {
						const n = pendingAck;
						pendingAck = 0;
						ack(n);
					}
					flushColorSchemeAnswers();
					if (recordsPending) reportRecords();
					onStarted?.(started.id);
				} catch (err) {
					const reason = err instanceof Error ? err.message : String(err);
					exited = true;
					pendingColorSchemeAnswers = 0;
					if (background) {
						// 要件102 契約8 の 5: the background session is gone (or claude is missing). One line, and the parent
						// empties the tab.
						const line = claudeAttachFailureMessage(reason, background.name);
						// #1080: only what is shown is sanitized (after the first line was taken: it drops line breaks too).
						t.write(`${sanitizeUntrustedText(line)}\r\n`);
						onClaudeAttachFailed?.(line);
					} else if (attach) {
						// 契約8 の 2・3: the session is gone or tmux is missing. One line, and the parent empties the tab.
						// 要件98: a remote tab the parent keeps (it could not connect or read) attaches again later.
						// #1080: only what is shown is sanitized; the parent compares the raw message with the raw name.
						t.write(`${sanitizeUntrustedMessage(reason)}\r\n`);
						if (attach.host !== undefined) retryWhenFront = true;
						onTmuxFailed?.(reason);
					} else {
						t.write(`${TERMINAL_START_FAILURE_PREFIX}${reason}\r\n`);
					}
					return;
				}
				t.focus();
			};
			ready = true;
		})();

		return () => {
			disposed = true;
			clearDropNotice();
			dropSends.clear();
			for (const cleanup of cleanups) cleanup();
			if (sessionId !== null) {
				void invoke('terminal_kill', { id: sessionId }).catch(() => {});
				sessionId = null;
			}
			term?.dispose();
			term = null;
		};
	});
</script>

<div class="terminal-view" bind:this={root}>
	{#if searchOpen}
		<div class="terminal-search" role="search">
			<input
				bind:this={searchInput}
				value={searchQuery}
				type="text"
				placeholder="Find"
				aria-label="Find in terminal"
				spellcheck="false"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				onkeydown={onSearchKey}
				oninput={onSearchInput}
			/>
			<button
				type="button"
				class:active={caseSensitive}
				aria-pressed={caseSensitive}
				title="Match Case"
				onclick={toggleCaseSensitive}>Aa</button
			>
			<button
				type="button"
				class:active={wholeWord}
				aria-pressed={wholeWord}
				title="Match Whole Word"
				onclick={toggleWholeWord}>ab</button
			>
			<button
				type="button"
				class:active={useRegex}
				aria-pressed={useRegex}
				title="Use Regular Expression"
				onclick={toggleRegex}>.*</button
			>
			<button type="button" title="Previous Match" aria-label="Previous Match" onclick={findPrevious}
				><span class="flip"><Icon name="chev-d" size={14} /></span></button
			>
			<button type="button" title="Next Match" aria-label="Next Match" onclick={findNext}
				><Icon name="chev-d" size={14} /></button
			>
			<button type="button" title="Close" aria-label="Close" onclick={closeSearch}
				><Icon name="x" size={14} /></button
			>
		</div>
	{/if}
	{#if failure}
		<p class="terminal-failure">{failure}</p>
	{/if}
	<div class="terminal-host" bind:this={container}></div>
	{#if dropStatus}
		<div class="terminal-drop-status" role="status">{dropStatus}</div>
	{/if}
</div>

<style>
	.terminal-view {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--color-terminal-background);
	}

	.terminal-drop-status {
		position: absolute;
		top: var(--space-2);
		right: var(--space-3);
		z-index: 1;
		max-width: 60%;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-secondary);
		font: var(--text-sm) var(--font-ui);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		pointer-events: none;
	}

	.terminal-host {
		flex: 1;
		min-height: 0;
		padding: var(--space-1) 0 0 var(--space-2);
	}

	.terminal-search {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding: var(--space-1) var(--space-2);
		border-bottom: 1px solid var(--color-border);
		background: var(--color-bg-surface);
		font: var(--text-sm) var(--font-ui);
	}

	.terminal-search input {
		flex: 1;
		min-width: 0;
		font: inherit;
		padding: 2px var(--space-2);
		border: 1px solid var(--color-border-strong);
		border-radius: var(--radius-sm);
		background: var(--color-bg-surface);
		color: var(--color-text-primary);
	}

	.terminal-search button {
		font: inherit;
		padding: 2px var(--space-2);
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-secondary);
		cursor: pointer;
	}

	.terminal-search .flip {
		display: block;
		transform: rotate(180deg);
	}

	.terminal-search button.active {
		background: var(--color-accent-soft);
		color: var(--color-accent-text);
		border-color: var(--color-accent);
	}

	.terminal-failure {
		margin: var(--space-3);
		color: var(--color-danger);
		font: var(--text-md) var(--font-ui);
	}
</style>
