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
	Selecting does not copy.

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
	(`onTmuxFailed`). The wheel goes to tmux's copy-mode (`tmux_scroll`) while
	the terminal does not ask for mouse reports (契約6 の 6): xterm.js would
	turn it into arrow keys inside tmux's alternate screen.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { openUrl } from '@tauri-apps/plugin-opener';
	import { invoke } from '$lib/ipc';
	import Icon from './Icon.svelte';
	import { tmuxWheelAction } from '$lib/tmux-panel';
	import {
		TERMINAL_FONT_FAMILY,
		TERMINAL_MINIMUM_CONTRAST_RATIO,
		TERMINAL_SCROLLBACK,
		TERMINAL_START_FAILURE_PREFIX,
		droppedPathsText,
		exitLine,
		findTerminalLinks,
		isCommandKeyAlone,
		loadXterm,
		matchesDroppedNames,
		pasteToTerminal,
		terminalFontSize,
		terminalTheme,
		type XtermModules
	} from '$lib/terminal';
	import type { Terminal } from '@xterm/xterm';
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
		tmux?: { session: string; detachOthers: boolean };
		/** Whether the tab is in front. A tmux tab attaches the first time it is (契約8 の 1). */
		front?: boolean;
		/** `tmux_open` failed (the session is gone, tmux is missing): the message, for the parent. */
		onTmuxFailed?: (message: string) => void;
	}

	let { zoom = 100, onClose, onBell, onStarted, tmux, front = true, onTmuxFailed }: Props = $props();

	let container: HTMLDivElement | undefined = $state();
	let searchInput: HTMLInputElement | undefined = $state();
	let term: Terminal | null = null;
	let fit: FitAddon | null = null;
	let search: SearchAddon | null = null;
	let sessionId: number | null = null;
	let exited = false;
	/** Starts the session once xterm.js is ready (set in onMount). */
	let startSession: (() => Promise<void>) | null = null;
	let ready = $state(false);
	let startRequested = false;
	let failure = $state<string | null>(null);

	let searchOpen = $state(false);
	let searchQuery = $state('');
	let caseSensitive = $state(false);
	let wholeWord = $state(false);
	let useRegex = $state(false);

	const encoder = new TextEncoder();

	function readVar(name: string): string {
		return getComputedStyle(document.documentElement).getPropertyValue(name);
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
		pasteToTerminal(term, droppedPathsText(paths));
		term.focus();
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
		if (event.isComposing) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			if (event.shiftKey) findPrevious();
			else findNext();
		} else if (event.key === 'Escape') {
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

	// A tmux tab attaches when it first comes to the front (契約8 の 1); a plain terminal starts at once.
	$effect(() => {
		const wanted = ready && (tmux === undefined || front);
		if (!wanted || startRequested || !startSession) return;
		startRequested = true;
		void startSession();
	});

	onMount(() => {
		let disposed = false;
		const cleanups: Array<() => void> = [];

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
				theme: terminalTheme(readVar)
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
				const plain = !event.shiftKey && !event.altKey && !event.ctrlKey;
				const key = event.key.toLowerCase();
				if (key === 'k' && plain) {
					event.preventDefault();
					t.clear();
					return false;
				}
				if (key === 'f' && plain) {
					event.preventDefault();
					void openSearch();
					return false;
				}
				// Every other Command key goes to the menu (Copy, Paste, zoom …).
				return true;
			});

			// URLs open in the browser on Command + click (契約13・段階1).
			const linkProvider = t.registerLinkProvider({
				provideLinks(y, callback) {
					const line = t.buffer.active.getLine(y - 1)?.translateToString(true) ?? '';
					const links = findTerminalLinks(line).map((link) => ({
						range: {
							start: { x: link.start + 1, y },
							end: { x: link.start + link.text.length, y }
						},
						text: link.text,
						activate(event: MouseEvent, text: string) {
							if (event.metaKey) void openUrl(text).catch(() => {});
						}
					}));
					callback(links.length ? links : undefined);
				}
			});
			cleanups.push(() => linkProvider.dispose());

			// Files dropped onto the terminal go in as their paths (Issue #908).
			// Only a real drop of files reads the drag pasteboard, and only paths
			// whose names match the dropped files go in: the pasteboard keeps the
			// previous drag after it ends.
			const host = container;
			const onDrop = (event: DragEvent) => {
				const transfer = event.dataTransfer;
				if (!event.isTrusted || !transfer || !Array.from(transfer.types).includes('Files')) return;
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

			// Re-read the colours when the appearance changes (契約10).
			const applyTheme = () => {
				t.options.theme = terminalTheme(readVar);
			};
			const media = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
			media?.addEventListener('change', applyTheme);
			cleanups.push(() => media?.removeEventListener('change', applyTheme));
			const themeObserver = new MutationObserver(() => requestAnimationFrame(applyTheme));
			themeObserver.observe(document.documentElement, {
				attributes: true,
				attributeFilter: ['data-theme']
			});
			themeObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
			cleanups.push(() => themeObserver.disconnect());

			// The wheel of a tmux tab scrolls tmux's copy-mode while nothing asks for mouse reports
			// (契約6 の 6). Caught before xterm.js sees it, so it never becomes arrow keys.
			if (tmux) {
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
				try {
					const started = attach
						? await invoke<{ id: number; notice: string | null }>('tmux_open', {
								session: attach.session,
								detachOthers: attach.detachOthers,
								cols: t.cols,
								rows: t.rows,
								onOutput,
								onExit
							})
						: await invoke<{ id: number; notice: string | null }>('terminal_spawn', {
								cols: t.cols,
								rows: t.rows,
								onOutput,
								onExit
							});
					if (disposed) {
						void invoke('terminal_kill', { id: started.id }).catch(() => {});
						return;
					}
					sessionId = started.id;
					if (started.notice) t.write(`${started.notice}\r\n`);
					if (pendingAck > 0) {
						const n = pendingAck;
						pendingAck = 0;
						ack(n);
					}
					onStarted?.(started.id);
				} catch (err) {
					const reason = err instanceof Error ? err.message : String(err);
					exited = true;
					if (attach) {
						// 契約8 の 2・3: the session is gone or tmux is missing. One line, and the parent empties the tab.
						t.write(`${reason}\r\n`);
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

<div class="terminal-view">
	{#if searchOpen}
		<div class="terminal-search" role="search">
			<input
				bind:this={searchInput}
				value={searchQuery}
				type="text"
				placeholder="Find"
				aria-label="Find in terminal"
				spellcheck="false"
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
</div>

<style>
	.terminal-view {
		flex: 1;
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
		background: var(--color-terminal-background);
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
