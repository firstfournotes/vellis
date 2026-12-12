<script lang="ts">
	/**
	 * 要件102 契約8: a claude-attach tab (a Claude Code background session).
	 * A thin wrapper that renders one TerminalView with the claude-attach props
	 * as they are (TerminalView is used unchanged, 契約8 の 1). The page binds
	 * this component like a TerminalView, so the methods it calls on
	 * `terminalViews[…]` (focus, insertDroppedPaths) are relayed to the inner one.
	 */
	import TerminalView from './TerminalView.svelte';
	import type { TerminalLinkPlan } from '$lib/terminal-links';

	interface Props {
		/** The body zoom in percent (passed to TerminalView). */
		zoom?: number;
		/** The background session to attach to (`claude_attach_open`). */
		claudeAttach: { sessionId: string; name: string };
		/** Whether the tab is in front: it attaches the first time it is (契約8 の 5). */
		front?: boolean;
		/** The window's root (`file://` or `ssh://`): where path links open. */
		rootUri?: string;
		/** A path link was Command + clicked: where it opens, for the parent. */
		onOpenLink?: (plan: TerminalLinkPlan) => void;
		/** The session ended with 0: the parent closes the tab. */
		onClose?: () => void;
		/** The terminal rang its bell: the parent marks its title. */
		onBell?: () => void;
		/** The session started; its id is what `terminal_busy` takes. */
		onStarted?: (sessionId: number) => void;
		/** `claude_attach_open` failed: the one line, for the parent. */
		onClaudeAttachFailed?: (message: string) => void;
		/** The title of the tab, sent with the OSC 7501 records. */
		tabTitle?: string;
		/** The name of the window's root, sent with the OSC 7501 records. */
		rootName?: string;
	}

	let {
		zoom,
		claudeAttach,
		front,
		rootUri,
		onOpenLink,
		onClose,
		onBell,
		onStarted,
		onClaudeAttachFailed,
		tabTitle,
		rootName
	}: Props = $props();

	/** The inner TerminalView (bind:this): the methods the page calls on this tab. */
	let view = $state<{ focus(): void; insertDroppedPaths(paths: readonly string[]): void } | null>(null);

	/** Relayed to the inner TerminalView: the page focuses the tab when it comes to the front. */
	export function focus(): void {
		view?.focus();
	}

	/** Relayed to the inner TerminalView: tree rows dropped onto the tab. */
	export function insertDroppedPaths(paths: readonly string[]): void {
		view?.insertDroppedPaths(paths);
	}
</script>

<TerminalView
	bind:this={view}
	{zoom}
	{claudeAttach}
	{front}
	{rootUri}
	{onOpenLink}
	{onClose}
	{onBell}
	{onStarted}
	{onClaudeAttachFailed}
	{tabTitle}
	{rootName}
/>
