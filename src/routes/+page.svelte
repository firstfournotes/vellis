<script lang="ts">
	import { flushSync, onMount, tick, untrack } from 'svelte';
	import Explorer from '../components/Explorer.svelte';
	import ContextMenu from '../components/ContextMenu.svelte';
	import FindInFolder from '../components/FindInFolder.svelte';
	import RecentFiles from '../components/RecentFiles.svelte';
	import SessionsPanel from '../components/SessionsPanel.svelte';
	import BranchesView from '../components/BranchesView.svelte';
	import KeyboardShortcutsView from '../components/KeyboardShortcutsView.svelte';
	import GoToBar from '../components/GoToBar.svelte';
	import StatusBar from '../components/StatusBar.svelte';
	import InstructionDialog from '../components/InstructionDialog.svelte';
	import MarkList from '../components/MarkList.svelte';
	import Icon from '../components/Icon.svelte';
	import ProvenancePanel from '../components/ProvenancePanel.svelte';
	import DiffView from '../components/DiffView.svelte';
	import Dashboard from '../components/Dashboard.svelte';
	import MachinesSheet from '../components/agents/MachinesSheet.svelte';
	import UpdateBanner from '../components/UpdateBanner.svelte';
	import Sidebar from '../components/layout/Sidebar.svelte';
	import SideDivider from '../components/layout/SideDivider.svelte';
	import MainArea from '../components/layout/MainArea.svelte';
	import TabStrip from '../components/layout/TabStrip.svelte';
	import WebTabView from '../components/WebTabView.svelte';
	import { webOverlay, resetWebTabsOnce } from '$lib/web-tab/overlay.svelte';
	import {
		MENU_OPEN_FILE_IN_BROWSER_EVENT,
		MENU_OPEN_FILE_ON_WEB_EVENT,
		MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT,
		MENU_OPEN_REPOSITORY_ON_WEB_EVENT,
		MENU_OPEN_URL_EVENT,
		announceWebMenuState,
		currentWindowLabel,
		webMenuState,
		type WebLocalFile,
		type WebPageUrl,
		type WebRepository
	} from '$lib/web-tab/menu';
	import { webViewVisibility, type WebCover } from '$lib/web-tab/visibility';
	import { groupToFocusOnPointerDown } from '$lib/web-tab/pointer-focus';
	import TabContent from '../components/layout/TabContent.svelte';
	import TitleBar from '../components/layout/TitleBar.svelte';
	import { invoke } from '$lib/ipc';
	import { BRANCHES_INSTALL_GATE_EVENT, answerInstallGate, isRootlessForInstall } from '$lib/branches/install';
	import { stageInstallRestore } from '$lib/branches/restore';
	import { listen } from '$lib/events';
	import { installFileDropGuard } from '$lib/file-drop-guard';
	import { open } from '@tauri-apps/plugin-dialog';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	// `~` の展開(要件#60 契約②・追補c)。`core:default` に含まれる口なので
	// capability も Rust も無改変で、依存も増えない。
	import { homeDir } from '@tauri-apps/api/path';
	import { windowState, type DocumentPayload, type Entry } from '../stores/window-state.svelte';
	import { workspace } from '../stores/workspace.svelte';
	import {
		activeTab,
		documentUris,
		documentsNeedingConfirmation,
		planMoveTabToNewWindow,
		tabsToClose,
		terminalTabs,
		type CloseScope,
		type GroupId,
		type TabId
	} from '$lib/layout/tabs';
	import {
		MENU_CLOSE_TAB_EVENT,
		MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT,
		MENU_NEW_SESSION_EVENT,
		MENU_NEXT_TAB_EVENT,
		MENU_PREVIOUS_TAB_EVENT,
		MENU_SPLIT_RIGHT_EVENT,
		MENU_SPLIT_DOWN_EVENT,
		MENU_FOCUS_GROUP_EVENT,
		MENU_FOCUS_GROUP_DIRECTION_EVENT,
		MENU_MAXIMIZE_GROUP_EVENT,
		MENU_BRANCHES_EVENT,
		MENU_KEYBOARD_SHORTCUTS_EVENT,
		installFocusNeighborKey,
		type TabMenuItemId
	} from '$lib/layout/tab-menu';
	import { canSplit, leafOrder, type NeighborDirection } from '$lib/layout/group-tree';
	import {
		BACKGROUND_TABS_EVENT,
		NO_BACKGROUND_SESSIONS,
		backgroundTabIds,
		keepMachinesOf,
		withBackgroundSessions,
		type BackgroundSessions
	} from '$lib/layout/background-tabs';
	import { tmuxTabMachinesReporter } from '$lib/layout/tmux-tab-machines';
	import { clearBell, ringBell, type BellMarks } from '$lib/layout/terminal-tabs';
	import { sshUriHost, terminalTargetOf, treeDropPaths, type GroupDropTarget } from '$lib/layout/drop';
	import { restoreScrollTops } from '$lib/layout/scroll-restore';
	import type { DragPayload } from '../stores/drag.svelte';
	import {
		findTmuxTab,
		renameRemoteTmuxTabs,
		renameTmuxTabs,
		resetTmuxTab,
		tabOfTerminal,
		tmuxFailureEmptiesTab
	} from '$lib/layout/tmux-tabs';
	import { findClaudeAttachTab, resetClaudeAttachTab } from '$lib/layout/claude-attach-tabs';
	import {
		TMUX_REMOTE_SESSION_RENAMED_EVENT,
		TMUX_REVEAL_TAB_EVENT,
		TMUX_NOT_INSTALLED_MESSAGE,
		TMUX_SESSION_RENAMED_EVENT,
		type TmuxLaunch,
		type TmuxRemoteSessionRenamed,
		type TmuxSessionRenamed
	} from '$lib/tmux-panel';
	import { announceTabState, registerTabStateReporter } from '$lib/layout/tab-state';
	import { contentTitle, keepsMounted } from '$lib/layout/tab-content';
	import { AGENTS_SHOW_TERMINAL_EVENT, type SshHostList } from '$lib/agents/snapshot';
	import { MENU_SSH_MACHINES_EVENT, REMOTE_TMUX_NOT_INSTALLED_MESSAGE } from '$lib/dashboard-tmux';
	import type { DashboardMachine } from '$lib/remote-folders';
	import { AGENTS_OPEN_ROW_EVENT, NOT_UNDER_THIS_FOLDER_NOTICE, type AgentsOpenRow } from '$lib/agents/agent-root';
	import { openAgentRow } from '$lib/agents/agent-panel-open';
	import { confirmClosingTerminals, handleCloseRequestedWithTerminals } from '$lib/terminal-close';
	import { loadWorkspaceSnapshot, saveWorkspaceSnapshot } from '$lib/layout/workspace-persist';
	import { viewOf, viewsFromScrollPositions } from '$lib/layout/tab-view';
	import { openableLinkUri, pathForCopy, pathForReveal } from '$lib/context-menu';
	import { marksStore } from '../stores/marks.svelte';
	import { featureFlags } from '$lib/flags.svelte';
	import { legacyUi } from '$lib/legacy-features';
	import { saveFileEditor } from '../editor/file-editor';
	import { revealRequests } from '../editor/reveal-requests.svelte';
	import { openTerminalLink } from '$lib/terminal-open-link';
	import type { TerminalLinkPlan } from '$lib/terminal-links';
	import { MENU_FORMAT_EVENT, runFormatCommand, type FormatItemId } from '../editor/commands';
	import { detectFileType, renderForDisplay, type FileType } from '$lib/file-type';
	import {
		openCommandFor,
		openFileFailedMessage,
		openForDisplay,
		openInitialDocument
	} from '$lib/open-document';
	import {
		HTML_LINK_CLICKED_EVENT,
		createLinkToken,
		decideHtmlLink,
		toDocumentUri
	} from '$lib/html-link';
	import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';
	import { isGitHostLink, openLinkInWebTab, setExternalLinkTarget } from '$lib/external-link';
	import { imageSrcWithVersion } from '$lib/image-watch';
	import { panelRegistry, type PanelId, type Side } from '$lib/layout/panel-registry';
	import {
		dragSideWidth,
		fitSideWidths,
		hidePanel,
		isPanelShown,
		isSideShown,
		normalizeSideLayout,
		revealPanel as revealPanelIn,
		setSideCollapsed,
		setSideWidth,
		sideOf,
		toggleSideCollapsed,
		type SideLayout
	} from '$lib/layout/side-layout';
	import { loadSideLayout, saveSideLayout, watchSideLayout } from '$lib/layout/persist';
	import { windowTitleFor } from '$lib/layout/title-bar';
	import {
		SSH_STATUS_COMMAND,
		createSshStatusPoller,
		sshHostsByTab,
		windowSshHost,
		windowTitleWithSsh,
		type SshHost
	} from '$lib/layout/ssh-title';
	import {
		MENU_RESET_PANEL_LAYOUT_EVENT,
		MENU_SHOW_LEFT_SIDEBAR_EVENT,
		MENU_SHOW_RIGHT_SIDEBAR_EVENT,
		MENU_TOGGLE_PANEL_EVENT,
		announceSideLayoutState,
		applySideLayoutMenuEvent
	} from '$lib/layout/side-layout-menu';
	import {
		initWindowOrPicker,
		openFolderFailedMessage,
		pickFolderAndSetRoot,
		versionAfterFailedInit
	} from '$lib/root-picker';
	import { planDashboardOpen, registerDashboardListener, toggleDashboard } from '$lib/dashboard';
	import { bookmarks } from '../stores/bookmarks.svelte';
	import { getBuildInfo } from '$lib/buildInfo';
	import {
		clearSnapshot,
		loadSnapshot,
		restoreSnapshot,
		saveSnapshot,
		shouldShowRootPicker
	} from '$lib/reload-state';
	import {
		SELECT_FOLDER_DIALOG_TITLE,
		openFailedMessage,
		registerMenuOpenListeners,
		runMenuOpen
	} from '$lib/menu-open';
	import {
		duplicateWindow,
		duplicateWindowFailedMessage,
		registerDuplicateWindowListener,
		type DuplicateSnapshot
	} from '$lib/duplicate-window';
	import { openInNewWindow, openInNewWindowFailedMessage } from '$lib/open-in-new-window';
	import { registerNewTabListener } from '$lib/new-tab';
	import type { NewWindowAction } from '$lib/context-menu';
	import { MENU_FIND_EVENT } from '$lib/find-in-document';
	import { MENU_FIND_IN_FOLDER_EVENT, shouldShowFindInFolder } from '$lib/find-in-folder';
	import { isShortcut } from '$lib/shortcuts';
	import { parentUri } from '$lib/uri';
	import { sanitizeUntrustedMessage } from '$lib/untrusted-text';
	import { MENU_GO_TO_EVENT, revealPath } from '$lib/go-to-path';
	import {
		MENU_RECENT_FILES_EVENT,
		ancestorDirs,
		recordDisplayedFile,
		shouldRecordDisplayedOnce,
		shouldShowRecentFiles
	} from '$lib/recent-files';
	import { SETTINGS_CHANGED_EVENT, reloadTree } from '$lib/settings';
	import {
		createFileReloader,
		registerReloadFileListener,
		setReloadFileRequestHandler,
		viewerContextMenuMode
	} from '$lib/reload-file';
	import { contextMenu } from '../stores/context-menu.svelte';
	import { confirmDiscardDocumentEdits, confirmDiscardEdits } from '$lib/edit-guard';
	import { registerRootSwitchRequestListener, switchRootConfirmed } from '$lib/root-switch-request';
	import { handleCloseRequested } from '$lib/close-window';
	import { MENU_SAVE_EVENT } from '$lib/save-document';
	import { MENU_SAVE_AS_EVENT, saveAs, type SaveAsDeps } from '$lib/save-as';
	import { DEFAULT_ZOOM, isZoomTarget, loadZoom } from '$lib/zoom';
	import {
		loadExplorerZoom,
		nextPointerRegion,
		regionOf,
		registerRoutedZoomListeners,
		resolveZoomTarget,
		type ZoomRegion
	} from '$lib/zoom-target';
	import { isPrintAvailable, printFailedMessage, registerPrintListener } from '$lib/print-html';
	import { videoViewMode } from '$lib/video-viewing';
	import {
		DEFAULT_SIZE_MODE,
		DEFAULT_SVG_VIEW_MODE,
		type ImageSizeMode,
		type SvgViewMode
	} from '$lib/image-viewing';
	import type { CameraState } from '$lib/model-camera';
	import {
		loadProvenanceMap,
		type ProvenanceLoad,
		type ProvenanceSegment
	} from '$lib/video-provenance';
	import type { BuiltAnchor } from '../markdown/selection';
	import type { Mark } from '$lib/annotation';
	import {
		DEFAULT_CODE_THEMES,
		applyTheme,
		codeThemeFor,
		registerThemeChangedListener,
		type ResolvedTheme
	} from '$lib/theme';
	import { effectiveMode, registerUiChromeListeners, restoreUiChrome } from '$lib/ui-chrome';
	import { loadAlertVisibility, registerAlertVisibilityListeners } from '$lib/alert-visibility';
	import { loadSpectrumShown, registerSpectrumVisibilityListeners } from '$lib/spectrum-visibility';
	import { isImeKey } from '$lib/ime-key';
	import type { PageData } from './$types';
	import '../styles/theme.css';
	import '../styles/app.css';
	import '../styles/markdown.css';
	import '../styles/print.css';

	let { data }: { data: PageData } = $props();

	// --- Theme and mode (要件#56 契約 3・4) ----------------------------------
	// The mode (<html data-theme>) and the full-width switch (<html data-doc-measure>)
	// are put back from localStorage before anything is drawn, so the first paint
	// already has them. Choosing, saving and following other windows live in
	// `$lib/ui-chrome`; the theme itself (resolved in Rust) in `$lib/theme`.
	restoreUiChrome();
	// 要件#90 契約7: GitHub Alerts の表示の設定(アプリ全体で 1 値)も描く前に読む。メニューと他の窓の選択は下の onMount で受ける。
	loadAlertVisibility();
	// Requirement #91 contract 11: the app-wide "show the audio spectrum" setting, read before the viewers are drawn.
	loadSpectrumShown();

	// The resolved theme now in effect. `null` = the Default of theme.css
	// (`get_theme` was unavailable). Not drawn from, so not `$state`.
	let currentTheme: ResolvedTheme | null = untrack(() => data.theme);

	// The theme goes into a `vellis-theme` style element of its own, appended as
	// the last one of the head so it wins over theme.css (判断 (k)). Written here,
	// before the component is drawn, so the first paint carries it (判断 (j)).
	if (currentTheme) applyTheme(currentTheme);

	// While a main-frame print is being prepared and runs, code is coloured with the
	// Default light theme: the paper is light whatever the mode (判断 (p)).
	let printingCode = false;

	/** The Shiki theme for the current theme and effective mode (判断 (n)(o)). */
	function pickCodeTheme(): string {
		if (printingCode) return DEFAULT_CODE_THEMES.light;
		const mode = effectiveMode();
		return currentTheme ? codeThemeFor(currentTheme, mode) : DEFAULT_CODE_THEMES[mode];
	}

	// Read by the render effect below: a change re-renders the document's code
	// (fences and code files) in the new theme. An unchanged name re-renders nothing.
	let codeTheme = $state(pickCodeTheme());

	/** Redraw the code highlighting when the theme or the effective mode changed. */
	function redrawCodeHighlight() {
		codeTheme = pickCodeTheme();
	}

	/**
	 * Before File ▸ Print… of a Markdown or text document (判断 (p)): redraw the code
	 * in the light theme and wait until it is on screen, so the paper gets it; put
	 * the screen's colours back once printing ends. theme.css carries the light
	 * token values for print on its own.
	 */
	async function redrawCodeHighlightForPrint(): Promise<void> {
		// 要件#74 契約17: 新しい面は、刷る直前に今の文字列を今の描画(Shiki)にしたものを刷る。
		await windowState.fileEditor?.preparePrint().catch(() => {});
		printingCode = true;
		const before = codeTheme;
		redrawCodeHighlight();
		if (codeTheme === before) {
			printingCode = false;
			return;
		}
		flushSync();
		await pendingRender;
		flushSync();
		afterPrinting(() => {
			printingCode = false;
			redrawCodeHighlight();
		});
	}

	/**
	 * Call `onEnd` once printing is over: on `afterprint`, or when the `print`
	 * media query stops matching (the way WebKit reports the end of printing), or
	 * — should neither come — at the first key or click in the window, which the
	 * print sheet blocks while it is up.
	 */
	function afterPrinting(onEnd: () => void): void {
		const query = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
		let ended = false;
		const onQuery = (e: MediaQueryListEvent) => {
			if (!e.matches) end();
		};
		const end = () => {
			if (ended) return;
			ended = true;
			window.removeEventListener('afterprint', end);
			window.removeEventListener('pointerdown', end, true);
			window.removeEventListener('keydown', end, true);
			query?.removeEventListener('change', onQuery);
			onEnd();
		};
		window.addEventListener('afterprint', end);
		window.addEventListener('pointerdown', end, true);
		window.addEventListener('keydown', end, true);
		query?.addEventListener('change', onQuery);
	}

	// The theme is rewritten whenever Rust broadcasts `theme_changed`; the mode
	// switches and OS appearance changes only ask for the code to be redrawn. Kept
	// free of `await` so the cleanup is returned to Svelte.
	onMount(() => {
		const unlisteners: Array<() => void> = [];
		let disposed = false;
		const keep = (off: () => void) => {
			if (disposed) off();
			else unlisteners.push(off);
		};
		void registerThemeChangedListener((theme) => {
			currentTheme = theme;
			applyTheme(theme);
			redrawCodeHighlight();
		}).then(keep);
		void registerUiChromeListeners({
			onEffectiveModeChange: () => redrawCodeHighlight()
		}).then(keep);
		// 要件#90 契約1・7: View ▸ Alerts(面の無い窓でも受ける)と他の窓の選択(storage)
		void registerAlertVisibilityListeners().then(keep);
		// Requirement #91 contract 11: View ▸ Show Audio Spectrum (a receiver even without media), other windows, the focus
		void registerSpectrumVisibilityListeners().then(keep);
		// 要件76 読み替え 4: Window ▸ Move Tab to New Window は前面の窓の表のタブに従う(前面になるたびに報告し直す)
		void registerTabStateReporter(() => ({ ws: workspace.state, rootUri: windowState.root, area: workspace.area })).then(keep);
		return () => {
			disposed = true;
			for (const off of unlisteners) off();
		};
	});

	// 要件#74 第3段 3-5: drags reach the page now (Tauri's drag-drop handler is off), so a file
	// dropped anywhere in the window must not replace its content. The guard's remover is the cleanup.
	onMount(() => installFileDropGuard(window));

	// 要件#84 契約3: 今の AI 連携(ai)を出すか。判定はここの 1 回だけで、
	// 下のメニューのイベント・マークの付け直し・show_marks・Viewer の props・マーク一覧と
	// 差分表示と指示のダイアログの描画はすべてこれを見る。フラグが届く前は閉じた側((r))。
	const legacy = $derived(legacyUi((name) => featureFlags.isEnabled(name)));

	let markFilter = $state<MarkFilterMode>('all');
	// 要件#40: 素材パネル(出所)の開閉と、パネルが要る材料。開閉は reload-state に
	// 載せない=毎回閉じて始まる(契約⑪=Q26。マーク一覧と同じ扱い)。
	let showProvenance = $state(false);
	/** 再生位置(秒)。パネルが開いている間だけ VideoViewer から届く(契約⑪)。 */
	let videoPosition = $state(0);
	/** 動画の実尺(秒)。鮮度警告の突き合わせに使う(契約⑩)。 */
	let videoDurationSec = $state<number | null>(null);
	/** サイドカーの取得結果。null =まだ読んでいる途中。 */
	let provenanceLoad = $state<ProvenanceLoad | null>(null);
	// 区間クリックのシークは VideoViewer が持つ(吸着に使うフレーム索引があちらにある)。
	let videoViewer = $state<{ seekToSegmentStart: (segment: ProvenanceSegment) => void } | null>(
		null
	);
	let dialog = $state<{ open: boolean; anchor: BuiltAnchor | null }>({
		open: false,
		anchor: null,
	});
	let diffViewState = $state<{ open: boolean; mark: Mark | null }>({
		open: false,
		mark: null,
	});
	// The Dashboard (要件#83 — it replaced the history picker of 要件#4): shown instead of
	// the normal body when the app was launched without a path / root argument, and
	// whenever Go ▸ Dashboard swaps the window's view for it. `returnable` = there is a
	// root the user chose behind it to go back to (Go ▸ Dashboard / Escape, 契約4).
	// The launch's, a failed init's and New Window's Dashboard cannot go back (w).
	/** 要件129 契約1: この窓の Dashboard が結びついた ssh のマシン(init_window の答え)。root を開いたら null。 */
	let dashboardMachine = $state<DashboardMachine | null>(null);
	let rootPicker = $state<{
		open: boolean;
		returnable: boolean;
		error: string | null;
	}>({ open: false, returnable: false, error: null });
	// Issue #1001: tmux・claude-attach のタブを「表」とみなす条件。Dashboard の間はタブが隠れているので表にしない
	// (後ろで attach しない・閉じて表に出たときに付く/付け直す)。kept の snippet は rootPicker を直接見ない約束
	// (terminal-tabs.page-wiring: Dashboard の間に TerminalView を外さない)なので、名前を分けてここで読む。
	const tabsCovered = $derived(rootPicker.open);
	/** 要件130: 戻れない Dashboard の窓で、Help ▸ Keyboard Shortcuts を選んだ(閉じる・Go ▸ Dashboard で下ろす)。 */
	let shortcutsRequested = $state(false);
	/**
	 * 要件130 契約1 の 3: 戻れない Dashboard(root をまだ選んでいない窓)の代わりに、Keyboard Shortcuts のタブ 1 つだけを見せている間。
	 * `rootPicker.open` は真のままなので、選んでいない仮の root は題・サイドバー・控えに出ない。`workspace` には触らない: 後ろには
	 * reload の前のタブが文書を開かずに戻してあることがあり(`frontTabPending`)、root の無い窓で表にすると開けない文書を読みに行く。
	 */
	const shortcutsOverDashboard = $derived(rootPicker.open && !rootPicker.returnable && shortcutsRequested);
	/** 要件130: Help ▸ Keyboard Shortcuts を選んだ回数。変わるたびに一覧の絞り込みの欄へフォーカスが入る。 */
	let shortcutsFocusRequest = $state(0);
	// 要件#14: 新版の告知バナー。null = 出ていない。ウインドウごとの state
	// なので、閉じるのはこの窓のバナーだけ(他の窓は出たまま)。保存しない
	// ので、次回起動時のチェックでまた出る。
	let updateBanner = $state<UpdateAvailablePayload | null>(null);
	// 要件#22: 読まない経路で表示しているファイル(ラスタ画像・3D モデル=要件#23・
	// 動画=要件#28)の版数。`binary_file_changed` が届くたびに進み、`<img>` の src /
	// ModelViewer が fetch する URI / `<video src>` に乗ってキャッシュを破る。
	// どの URI の版数かを一緒に持つので、
	// 別のファイルへ移れば(uri が一致しなくなり)版数0=素の URI に戻る。
	let binaryVersion = $state<{ uri: string; version: number }>({ uri: '', version: 0 });
	// 要件#10: 起動処理(スナップショット復元 or 起動時引数)が片付いたか。
	// 片付くまでスナップショットを書かない — 復元前の中間状態で復元元を潰さないため。
	let startupSettled = $state(false);

	// --- サイド領域(要件92 第1段: 3 領域の枠・パネル・畳む・幅) ----------------------
	// 配置(どのパネルがどちらに・順・表示・畳み・高さ・左右の幅)はアプリ全体で 1 つ。規則は `$lib/layout/side-layout`
	// の純関数、保存と他の窓への追従は `$lib/layout/persist`、メニューとのつなぎは `$lib/layout/side-layout-menu`。
	// ここは「いつ読む・書く・知らせるか」と、パネルの中身(snippet)を持つ。

	/** 今のビルドの登録簿(marks は ai_marks の下=要件92 契約3)。フラグが届くと変わる。 */
	const panelDefs = $derived(panelRegistry((name) => featureFlags.isEnabled(name)));

	/** 配置。起動時に保存値を読む(無ければ今までの保存値を移し替えた既定)。 */
	let sideLayout = $state.raw<SideLayout>(
		loadSideLayout(panelRegistry((name) => featureFlags.isEnabled(name)))
	);

	/**
	 * 配置を変える 1 か所: 覚えて(localStorage=全部の窓に storage イベントで広がる)、メニューのチェック印の材料を
	 * Rust に知らせる。
	 */
	function applySideLayout(next: SideLayout) {
		sideLayout = next;
		saveSideLayout(next);
		void announceSideLayoutState(next, panelDefs);
	}

	/**
	 * パネルを確かに見せる(メニューの Find in Folder・Recent Files・--marks): 出して・見出しの畳みを解き・その側を開く。
	 * 登録簿が変わった直後(フラグが届いた直後)でも漏らさないよう、今の登録簿で正してから当てる。
	 */
	function revealPanel(id: PanelId) {
		applySideLayout(revealPanelIn(normalizeSideLayout(sideLayout, panelDefs), id));
	}

	// 登録簿が変わったら(フラグが届いた)、その登録簿で保存値を読み直す。起動時の 1 回もここでメニューに知らせる。
	$effect(() => {
		const registry = panelDefs;
		untrack(() => {
			sideLayout = loadSideLayout(registry);
			void announceSideLayoutState(sideLayout, registry);
		});
	});

	// 他の窓が配置を変えたら追う(契約4 の 5)。
	$effect(() => {
		const registry = panelDefs;
		return watchSideLayout(registry, (next) => {
			sideLayout = next;
		});
	});

	/** メニュー(View ▸ Show … Sidebar・Panels)のイベントを配置に写す(契約21)。 */
	function handleSideLayoutMenu(name: string, payload?: unknown) {
		applySideLayout(applySideLayoutMenuEvent(sideLayout, { name, payload }, panelDefs));
	}

	/** 窓の幅(中央 400 px と 40 % の材料)。リサイズのたびに更新するだけで、保存はしない(要件9 追補a)。 */
	let windowWidth = $state(typeof window === 'undefined' ? 0 : window.innerWidth);
	onMount(() => {
		const handleWindowResize = () => {
			windowWidth = window.innerWidth;
		};
		handleWindowResize();
		window.addEventListener('resize', handleWindowResize);
		return () => window.removeEventListener('resize', handleWindowResize);
	});

	/**
	 * 窓がフルスクリーンか(要件92 追補a 契約8: 帯の左の信号機ボタンの分の余白を詰める)。Tauri 2 にはフルスクリーンの専用の
	 * イベントが無いので、窓の大きさが変わるたびに読み直す(出入りでは必ず大きさが変わる)。
	 */
	let windowFullscreen = $state(false);
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		let appWindow: ReturnType<typeof getCurrentWindow>;
		try {
			appWindow = getCurrentWindow();
		} catch {
			return; // Tauri の外(テスト等)
		}
		const readFullscreen = () => {
			void appWindow
				.isFullscreen()
				.then((value) => {
					if (!disposed) windowFullscreen = value;
				})
				.catch(() => {});
		};
		readFullscreen();
		void appWindow
			.onResized(() => readFullscreen())
			.then((off) => {
				if (disposed) off();
				else unlisten = off;
			})
			.catch(() => {});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	/** あとから広げた側(中央が 400 を割るときに先に縮める側=契約1 の 3)。 */
	let lastResizedSide = $state<Side | null>(null);

	/** 表示する左右の幅(選んだ幅を今の窓で収めたもの)。畳んだ側は 0。 */
	const sideWidths = $derived(
		fitSideWidths({
			windowWidth,
			left: { width: sideLayout.sides.left.width, shown: !sideLayout.sides.left.collapsed },
			right: { width: sideLayout.sides.right.width, shown: !sideLayout.sides.right.collapsed },
			lastResized: lastResizedSide
		})
	);

	/** パネルの中身に渡す幅(Explorer の inline の幅)。 */
	function panelWidth(id: PanelId): number {
		return sideWidths[sideOf(sideLayout, id) ?? 'left'];
	}

	/**
	 * どちらかのサイド領域が描かれているか(ズームの対象の判別=契約15 の 4 の第1段分: ポインタがサイド領域の上なら
	 * パネル側。EXPLORER を隠して RECENT FILES だけのときも)。
	 */
	let sidebarShown = $derived(
		!rootPicker.open && (isSideShown(sideLayout, 'left') || isSideShown(sideLayout, 'right'))
	);

	/** MARKS パネルが画面に出ているか(Viewer のマーク一覧のトグルの印)。 */
	let marksShown = $derived(isPanelShown(sideLayout, 'marks'));

	function toggleMarks() {
		if (marksShown) applySideLayout(hidePanel(sideLayout, 'marks'));
		else revealPanel('marks');
	}

	// --- 仕切り(契約6 の 2・3) --------------------------------------------------
	/** 幅をドラッグしている最中か(窓全体のカーソルを固定する=要件9 と同じ)。 */
	let resizingPane = $state(false);
	/** パネルの高さをドラッグしている最中か(同じく窓全体を ns-resize に=要件64 追補g の読み替え)。 */
	let resizingPanel = $state(false);
	// 仕切りの位置は .app-body の左端・右端からの距離で決まる。
	let appBody = $state<HTMLDivElement | null>(null);

	function startSideResize(side: Side) {
		resizingPane = true;
		lastResizedSide = side;
	}

	function moveSideResize(side: Side, clientX: number) {
		if (!resizingPane) return;
		const rect = appBody?.getBoundingClientRect();
		const left = rect?.left ?? 0;
		const right = rect?.right ?? windowWidth;
		const proposed = side === 'left' ? clientX - left : right - clientX;
		const other: Side = side === 'left' ? 'right' : 'left';
		const width = dragSideWidth({ proposed, windowWidth, otherWidth: sideWidths[other] });
		// 移動中は表示だけ(保存は離した時点=要件9 と同じ)。
		sideLayout = setSideWidth(sideLayout, side, width);
	}

	function endSideResize() {
		if (!resizingPane) return;
		resizingPane = false;
		applySideLayout(sideLayout);
	}

	function collapseSide(side: Side) {
		applySideLayout(setSideCollapsed(sideLayout, side, true));
	}

	// --- Viewer zoom (要件#36) --------------------------------------------
	// 倍率の刻み・上下限・対象ビューアの別・保存と復元は `$lib/zoom` の持ち場。
	// ここは「いつ読むか」と「どこへ当てるか」だけを持つ(要件#9 の幅と同じ整理)。
	// 初期値は既定=等倍 — onMount で保存値(全窓共有のグローバル1値)に差し替わる。
	let zoomLevel = $state(DEFAULT_ZOOM);

	// いま表示しているのがズーム対象のビューアか(契約①⑧)。文書を開いていない
	// (履歴選択画面・EmptyState)ときも対象外で、⌘+ / ⌘− / ⌘0 は何もしない。
	// 要件#83 契約15: Dashboard の間は画面に文書が無いので、後ろの文書もズームしない。
	let zoomTarget = $derived(
		!rootPicker.open &&
			((windowState.currentDocument !== null && isZoomTarget(detectFileType(windowState.currentDocument.uri))) ||
				// 要件93 契約7 の 1: Web のタブもズームの対象(倍率はタブごとの控え)。
				activeTab(workspace.state).content.kind === 'web')
	);

	// --- Explorer zoom (要件#63) ------------------------------------------
	// ツリーの倍率は本文とは別に持つ。表示中の倍率は窓(=タブ)ごとにこのページの
	// メモリにあり、保存値(全窓共有)は onMount で1回だけ読む — 他の窓の書き込みは
	// 追いかけない(契約7)。判別・振り分け・保存は `$lib/zoom-target` の持ち場。
	let explorerZoomLevel = $state(DEFAULT_ZOOM);

	// 最後にポインタが入った領域(契約3)。押した時点で読むだけなので $state にしない。
	// 未確定(null)は本文側として扱われる。
	let pointerRegion: ZoomRegion | null = null;

	// サイド領域が出ている画面か(要件92 契約15 の 4 の第1段分)。履歴選択画面では
	// ツリーが無いので本文側に倒す(契約3)。宣言は上のサイド領域の節(sidebarShown)。

	// ポインタが領域に入るたびに「最後の領域」を更新する。pointerover は要素に入った
	// ときだけ発火するので pointermove より軽い。仕切り・ステータスバー・更新バナーは
	// 目印が無い(null)ので直前を保つ。窓の外へ出ても pointerover は来ないので保たれる。
	// 捕獲段階で聞くのは、途中の要素が伝播を止めても取りこぼさないため。
	onMount(() => {
		const trackPointer = (event: PointerEvent) => {
			const hit = regionOf(event.target instanceof Element ? event.target : null);
			pointerRegion = nextPointerRegion(pointerRegion, hit);
		};
		document.addEventListener('pointerover', trackPointer, true);
		return () => document.removeEventListener('pointerover', trackPointer, true);
	});

	// メニュー起点のズーム。Rust 側はフォーカス中の窓へイベントを投げるだけで、
	// 倍率を持つのも保存するのもこちら側(menu-open・duplicate-window と同じ分担)。
	// 要件#63: 押した時点のポインタの領域で本文とツリーのどちらを動かすかを決める。
	// 本文側の意味論は要件#36 のまま(非対象ビューアでは no-op・頭打ちなら書かない・
	// 保存キー vellis.viewer-zoom)。本文側が非対象でもツリーへは回さない(契約4)。
	// 購読の解除があるので await を挟まない専用の onMount に分けている。
	onMount(() => {
		zoomLevel = loadZoom();
		explorerZoomLevel = loadExplorerZoom();
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerRoutedZoomListeners({
			getTarget: () => resolveZoomTarget({ region: pointerRegion, explorerShown: sidebarShown }),
			isViewerZoomable: () => zoomTarget,
			getViewerLevel: () => zoomLevel,
			getExplorerLevel: () => explorerZoomLevel,
			onViewerChange: (level) => (zoomLevel = level),
			onExplorerChange: (level) => (explorerZoomLevel = level)
		}).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// --- 文書内検索(要件#54) ----------------------------------------------
	// 検索そのものは Viewer の中で完結する(バー・一致・ハイライト)。html の閲覧中(`HtmlViewer` の sandbox された
	// iframe)の ⌘F は、要件92 第3段a からその pane(TabContent)が自分で受けて複製面を持つ Viewer へ切り替える
	// (判断 23=検索の面は pane ごと。フォーカスが移っても面はその pane に残る)。ここが持つのは、⌘F 以外の経路で
	// フォーカス中の pane に「複製面で探して」と頼む口(`htmlFindOpen`)と、Viewer へ渡す `findRequest` と語・番目。
	// 閲覧の iframe・sandbox・CSP には触れない(要件#8・#53 契約①の継承)。

	/** フォーカス中の pane の html を複製面(Viewer)で探す頼み(フォルダ横断検索の結果・バーを開いたままの文書の切り替え)。 */
	let htmlFindOpen = $state(false);

	/** Viewer 側で検索バーが開いているか(閉じる操作は向こうにしかない)。 */
	let viewerFindOpen = $state(false);

	/**
	 * Viewer へ渡す「今の ⌘F」。0 =要求なしで、進んだときだけ検索バーが開く。
	 * 切り替えの結果として Viewer が**生まれる**ので、初回も 0 → 1 の前進で伝わる。
	 */
	let findRequest = $state(0);

	/**
	 * `findRequest` と一緒に Viewer へ渡す語(要件#55 契約⑦)。フォルダ横断検索の
	 * 結果から開いたときだけ入り、それ以外の前進(⌘F の回り道・文書の切り替え)では
	 * 空に戻す=従来どおり語に触らない。
	 */
	let findInitialQuery = $state('');

	/**
	 * `findInitialQuery` と一緒に Viewer へ渡す番目(0 始まり・要件#55 追補b)。
	 * 結果から開いたときだけクリックした一致の番目が入り、それ以外の前進では 0。
	 */
	let findInitialIndex = $state(0);

	function handleMenuFind() {
		// 要件#83 契約15: Dashboard の間は探す文書が画面に無い。
		if (rootPicker.open) return;
		const doc = windowState.currentDocument;
		if (!doc || detectFileType(doc.uri) !== 'html') return;
		// 複製面への切り替えと ⌘F はその pane(TabContent)が受ける。ここは語と番目を Command + F の意味(先頭・語に触らない)へ戻すだけ。
		findInitialQuery = '';
		findInitialIndex = 0;
	}

	/** 検索バーが閉じたら html は閲覧の iframe へ戻す。 */
	function handleFindOpenChange(open: boolean) {
		viewerFindOpen = open;
		if (open) return;
		htmlFindOpen = false;
		findRequest = 0;
	}

	// 要件#54 契約⑤: 別の文書を開いても検索バーは開いたまま。html へ移ったときは
	// 複製面の側で続ける(iframe には探せる文字が無い)ので、回り道を張り直す。
	// バーが閉じているなら回り道も畳んで、閲覧は素の iframe へ戻す。
	// 要件92 第3段a: フォーカスが別のグループへ移っただけ(文書の切り替えではない)なら、検索の状態は前の pane のもの
	// なので持ち越さない(面はその pane に残る)。
	let findFocusedGroup: string | null = null;
	$effect(() => {
		const uri = windowState.currentDocument?.uri;
		const group = workspace.state.focused;
		untrack(() => {
			const focusMoved = findFocusedGroup !== null && findFocusedGroup !== group;
			findFocusedGroup = group;
			if (focusMoved) {
				viewerFindOpen = false;
				htmlFindOpen = false;
				findRequest = 0;
				return;
			}
			if (uri && viewerFindOpen && detectFileType(uri) === 'html') {
				htmlFindOpen = true;
				findInitialQuery = '';
				findInitialIndex = 0;
				findRequest += 1;
				return;
			}
			htmlFindOpen = false;
			findRequest = 0;
		});
	});

	// --- フォルダ横断検索(要件#55) ------------------------------------------
	// 走査は Rust の `search_in_folder`、パネル(入力・結果・世代番号)は
	// `FindInFolder.svelte`。ここが持つのは「いつパネルを出すか」(⌘⇧F・root の有無)と、
	// 結果から文書を開いた後に**同じ語で要件#54 の検索を起動する**口だけ。
	// 要件92 第1段から SEARCH パネル(Explorer と入れ替わらず並んで出る=要件92 契約3)。出す・隠すは配置の操作。

	/**
	 * 結果から開いた文書で、レンダリングが済むのを待っている #54 の起動(契約⑦)。
	 * Viewer は表示テキスト(`html`)が届くまで検索バーを出せないので、その文書の
	 * レンダリング結果が揃ってから `findRequest` を進める。
	 */
	let pendingFolderFind = $state<{ uri: string; query: string; index: number } | null>(null);

	async function handleMenuFindInFolder() {
		if (!shouldShowFindInFolder(windowState.root, rootPicker.open)) return;
		revealPanel('find-in-folder');
		await tick();
		document.querySelector<HTMLInputElement>('[data-testid="find-in-folder-input"]')?.focus();
	}

	function handleFolderResultOpened(uri: string, query: string, index: number) {
		pendingFolderFind = { uri, query, index };
	}

	$effect(() => {
		const pending = pendingFolderFind;
		if (!pending) return;
		const current = windowState.currentDocument?.uri;
		const rendered = windowState.renderedUri;
		untrack(() => {
			// 待っている間に別の文書へ移った=この起動はもう要らない。
			if (current !== pending.uri) {
				pendingFolderFind = null;
				return;
			}
			if (rendered !== pending.uri) return;
			pendingFolderFind = null;
			// 1 拍おく: 同じ文書を開き直したときは、上の「別の文書を開いた」effect が
			// 同じ flush で `findRequest` を 0 へ戻す。同じ flush の中で進め直すと
			// Viewer からは前進に見えないので、0 が届いた後で進める。
			void tick().then(() => {
				if (windowState.currentDocument?.uri !== pending.uri) return;
				// html の閲覧中は Viewer が居ないので、⌘F と同じ回り道(複製面)へ切り替える。
				if (detectFileType(pending.uri) === 'html') {
					htmlFindOpen = true;
				}
				findInitialQuery = pending.query;
				findInitialIndex = pending.index;
				findRequest += 1;
			});
		});
	});

	// --- パスを名指しして跳ぶ(要件#60) ------------------------------------
	// 入力の解釈・root 配下判定・解決・跳躍は `$lib/go-to-path` の持ち場(純関数と、
	// 手段を注入して動く `revealPath`)。ここが持つのは「いつバーを出すか」と
	// 「どの手段を渡すか」だけで、バーそのものは `GoToBar.svelte`
	// (ズーム・印刷・複製と同じ分担)。今の窓の root は**どの場合も変えない**。

	/** Go to バーを出しているか。ウインドウ単位・揮発(閉じれば値も消える=契約①)。 */
	let goToOpen = $state(false);

	/** 直前の Go が「無い」で終わったか(契約⑥)。バーの表示欄がこれを映す。 */
	let goToNotFound = $state(false);

	/** 直前の Go がリンク切れに当たって止まったか(要件#70 追補b)。「無い」より優先して映す。 */
	let goToBrokenLink = $state(false);

	/** 入力欄の実体。⇧⌘G の再送でフォーカスを戻して全選択する(契約①)。 */
	let goToInputEl = $state<HTMLInputElement | undefined>(undefined);

	/** バーで IME 変換中か。変換中の Esc は IME に委ねる(契約⑦)。 */
	let goToComposing = $state(false);

	function focusGoToInput() {
		goToInputEl?.focus();
		goToInputEl?.select();
	}

	/**
	 * File メニュー「Go to Path…」(⇧⌘G)を受ける(契約①)。
	 *
	 * **root が決まっているときだけ出す** —— 履歴選択画面(要件#4)が出ている間は
	 * 跳ぶ先の root が無い。**文書が開いていなくても出す** —— Go to は文書ではなく
	 * ツリーに効く操作で、空の閲覧面のときこそ使い道がある。
	 */
	async function handleMenuGoTo() {
		if (!windowState.root || rootPicker.open) return;
		// 要件76 契約1(P2-1): ターミナルのタブ(グループの外に平らに置く種類)の枠には Go to バーが描かれないので、右隣に空のタブを
		// 作って表にし、そこでバーを開く(New Tab と同じ道。ターミナルは閉じない)。要件92 第3段b で文書も部品を持ち続ける
		// (keepsMounted)ようになったので、ターミナルかどうかで見分ける。要件111 契約9: セッションのタブ(tmux)も同じ。
		const front = activeTab(workspace.state).content;
		if (front.kind === 'terminal' || front.kind === 'tmux') {
			workspace.newEmptyTab();
			await tick();
		}
		if (goToOpen) {
			// 既に出ているときは入力欄へフォーカスを戻して現在の値を全選択する。
			focusGoToInput();
			return;
		}
		goToNotFound = false;
		goToBrokenLink = false;
		goToOpen = true;
		await tick();
		focusGoToInput();
	}

	/** Esc / Close(契約⑦)。閉じれば not-found の表示も入力した値も消える。 */
	function closeGoTo() {
		if (!goToOpen) return;
		// フォーカスは閲覧面へ戻す(入力欄はこの直後に消える)。
		goToInputEl?.blur();
		goToOpen = false;
		goToNotFound = false;
		goToBrokenLink = false;
		goToComposing = false;
	}

	/**
	 * 跳んだ先の行まで運ぶ(契約⑤)。展開が DOM に反映されてから呼ぶ。
	 * ツリーの行は `title` に自分の URI を持っている(`ExplorerItem`)ので、
	 * 行そのものはそこから引ける。要件#54 の現在一致と同じ呼び方で運ぶ。
	 */
	function scrollTreeItemIntoView(uri: string) {
		for (const row of document.querySelectorAll<HTMLElement>('.explorer-item')) {
			if (row.title !== uri) continue;
			row.scrollIntoView({ block: 'center', behavior: 'auto' });
			return;
		}
	}

	/**
	 * ⏎ / Go(契約④⑤⑤'⑥)。打たれた1行をそのまま `revealPath` へ渡し、手段だけを
	 * 与える —— 降りるのは既存の `list_dir`、開くのはツリーのクリックと同じ
	 * `openForDisplay`、新しい窓は要件#59 と同じ `openInNewWindow`。
	 *
	 * 跳べたらバーを閉じてその行まで運ぶ。「無い」ときは `notFound` が立つだけで、
	 * root も文書もツリーも動かず、バーは開いたまま(打ち直せる)。
	 */
	async function runGoTo(raw: string) {
		goToNotFound = false;
		goToBrokenLink = false;
		// 跳んだ先(ツリーの行へ運ぶ URI)と、新しい窓が開いたか。
		let revealedUri: string | null = null;
		let openedWindow = false;
		try {
			await revealPath(raw, {
				rootUri: windowState.root,
				listDir: (uri) => invoke<Entry[]>('list_dir', { uri }),
				open: async (uri) => {
					windowState.setDocument(await openForDisplay(uri));
					revealedUri = uri;
				},
				newWindow: async (args) => {
					// 要件#59 と同じ実行列(引数は `{ path, root, expandedDirs: [] }`)。
					const label = await openInNewWindow({
						command: 'new-window',
						path: args.path,
						root: args.root
					});
					openedWindow = true;
					return label;
				},
				setExpandedDirs: (uris) => windowState.setExpandedDirs(uris),
				getExpandedDirs: () => windowState.expandedDirs,
				setChildEntries: (uri, entries) => windowState.setChildEntries(uri, entries),
				selectTreeItem: (uri) => {
					windowState.selectTreeItem(uri);
					revealedUri = uri;
				},
				notFound: () => (goToNotFound = true),
				// リンク切れは open せずバーの表示欄で伝える(要件#70 追補b=生のエラー文の alert を出さない)。
				brokenLink: () => (goToBrokenLink = true),
				// 要件#48 契約④: この窓で別のファイルを開くと編集は消える(root 外の
				// 新しい窓では聞かない=契約⑤'。判断は revealPath の側にある)。
				confirmDiscard: confirmDiscardEdits,
				detectFileType,
				// 要件#59 と同じ失敗通知。窓が開かない失敗には OS 側の手応えが無い。
				onNewWindowFailed: (err) => alert(openInNewWindowFailedMessage(err)),
				// `~` の展開先(契約②・追補c)。`homeDir()` が返すのは絶対パスなので
				// `file://` を前置して URI にする —— 生文字列のまま繋ぐのは
				// `menu-open.ts` の `toUri` と同じ規約で、percent-encode すると root や
				// 履歴との比較が食い違う。ssh の root では `revealPath` がそもそも
				// 呼ばない(追補c (t))。
				homeDir: async () => `file://${await homeDir()}`
			});
		} catch (err) {
			// 開く側が落ちても今の窓は生きたまま。バーは開いたままにして打ち直させる。
			alert(`Could not go to the path: ${err}`);
			return;
		}
		const revealed = revealedUri as string | null;
		if (revealed === null && !openedWindow) return;
		closeGoTo();
		if (revealed === null) return;
		// 要件92 第1段: 検索パネルは Explorer と同時に出る(入れ替わらない)ので、検索パネルには触れない。EXPLORER
		// パネルが隠れている・畳んである・その側が畳んであると行が見えないので、出してから(追補e の症状=Issue #572)、
		// 展開とパネルが DOM に反映されてから運ぶ(行はまだ生えていない)。
		revealPanel('explorer');
		await tick();
		scrollTreeItemIntoView(revealed);
	}

	// --- 最近開いたファイル(要件#64) ----------------------------------------
	// 記録はテキストの文書なら Rust の `open_in_window`(開く経路はすべてそこを通る)、区画(一覧・クリック)は
	// `RecentFiles.svelte`。要件92 第1段から RECENT FILES パネルの中身で、開閉・高さはパネルの持ち場(Sidebar)、
	// その保存は配置の保存(`$lib/layout/persist`)。ここが持つのは Command + Shift + R の受け口と、区画から
	// 開いた後にツリーのその行を見せる口と、画像・PDF・動画・音声・3D をビューアが表示できた時点で記録を頼む口(追補f)。

	/** 区画の実体(Go メニューから「開いて先頭の行へフォーカス」を頼む相手)。 */
	let recentFilesSection = $state<ReturnType<typeof RecentFiles> | undefined>(undefined);

	/**
	 * EXPLORER パネルの実体(#888)。右クリックのメニュー(ContextMenu)はページに 1 つで、ツリーの行のメニューの
	 * Open in New Tab・Reload Folder は Explorer が持つ実行列を呼ぶ。EXPLORER を隠している間は undefined
	 * (そのときツリーの行のメニューは開かない。開いたまま隠されたら何もしない)。
	 */
	let explorer = $state<ReturnType<typeof Explorer> | undefined>(undefined);

	/**
	 * MARKS パネルの実体(要件92 #889 (ap))。Generate Inbox のボタンはパネルの見出し(actions)にあり、MarkList が持つ
	 * 実行列(`generateInbox()`)を呼ぶ。パネルを畳んでいる・隠している間は undefined(RECENT FILES の Clear と同じ扱い)。
	 */
	let markList = $state<ReturnType<typeof MarkList> | undefined>(undefined);

	/**
	 * 右クリックのメニューの Open in New Tab(ツリーの行=要件92 契約8 の 2・RECENT FILES の行=追補b 契約 1・本文のリンク=
	 * 追補b 契約 3)。ページが持ち、Explorer の bind を通らない(EXPLORER を隠していても RECENT FILES・本文から開ける=#897)。
	 * 開いてから今のタブの右隣の新しいタブへ。バイナリは開かない(ツリーのクリックと同じ)。失敗は 1 回知らせて今のタブはそのまま。
	 * 要件92 契約8 の 3: Open to the Side も同じ列を `'side'`(右隣のグループ・無ければ右へ分割)で通る。
	 */
	async function openInNewTabFromMenu(uri: string, how: 'new-tab' | 'side' = 'new-tab') {
		if (detectFileType(uri) === 'binary') return;
		let doc: DocumentPayload;
		try {
			doc = await openForDisplay(uri);
		} catch (err) {
			alert(openFileFailedMessage(err));
			return;
		}
		workspace.openDocument(doc, how);
	}

	/**
	 * Go メニュー「Recent Files」(Command + Shift + R・契約5)。root が無い・履歴選択画面なら何もしない。
	 * RECENT FILES パネルを出して畳みを解き(要件92 契約5。検索パネルは閉じない=同時に出る)、区画の一覧を
	 * 読み直して先頭の行へフォーカスを移す。
	 */
	async function handleMenuRecentFiles() {
		if (!shouldShowRecentFiles(windowState.root, rootPicker.open, false)) return;
		revealPanel('recent-files');
		await tick();
		await recentFilesSection?.reveal();
	}

	/**
	 * 追補f 契約4: この文書を開いてから、表示できた記録を既に頼んだ URI(無ければ null)。
	 * 今の文書の URI が変わったら null に戻す(開くたびに高々 1 回)。外部変更による
	 * 取り直し(版の更新)や再描画では URI が変わらないので、もう一度は頼まない。
	 * 描画には使わないので `$state` にしない。
	 */
	let displayedRecordedUri: string | null = null;
	/** 今の文書の URI。派生にして、同じ URI の文書の差し替えでは上の控えを戻さない。 */
	let displayedDocUri = $derived(windowState.currentDocument?.uri ?? null);
	$effect(() => {
		void displayedDocUri;
		displayedRecordedUri = null;
	});

	/**
	 * ビューアが文書を表示できた(追補f 契約1・3〜5)。今の文書のまま、まだ頼んでいなければ
	 * Rust に記録を頼み(呼んだ窓のセッションで Rust がもう一度確かめる)、終わったら区画に
	 * 読み直しを合図する(今の文書が変わった時点の読み直しでは、まだ載っていないため)。
	 */
	async function handleDisplayed(uri: string) {
		if (
			!shouldRecordDisplayedOnce(displayedRecordedUri, uri, windowState.currentDocument?.uri ?? null)
		) {
			return;
		}
		displayedRecordedUri = uri;
		await recordDisplayedFile(uri);
		recentFilesSection?.refresh();
	}

	/**
	 * ビューアに渡す `onDisplayed`(追補f 契約3)。表示する文書の URI をここで掴む(呼ばれた
	 * 時点の今の文書と比べるため)。テキストの経路で開く文書(SVG)は、開いた時点で Rust の
	 * `open_in_window` が記録しているので渡さない(契約1・7・起案時判断 (a))。
	 */
	function onDisplayedFor(uri: string): (() => void) | undefined {
		if (openCommandFor(uri) !== 'open_binary_document') return undefined;
		return () => void handleDisplayed(uri);
	}

	/**
	 * 区画からこの窓に開いた後(契約7): 祖先フォルダを展開に足し、描画を待ってツリーの
	 * その行へ運ぶ(要件#60 の Go to が跳んだ後と同じ)。展開直後のツリーには子の行が
	 * まだ無いので、まだ読んでいない祖先の子を先に読んでおく(`revealPath` と同じ)。
	 * 読めない祖先があれば、そこまでで止める(開いた文書はそのまま)。
	 */
	async function handleRecentFileOpened(uri: string) {
		const root = windowState.root;
		const ancestors = ancestorDirs(uri, root);
		for (const dir of ancestors) {
			if (windowState.childEntries[dir]) continue;
			try {
				windowState.setChildEntries(dir, await invoke<Entry[]>('list_dir', { uri: dir }));
			} catch {
				break;
			}
		}
		// 読んでいる間に root が変わった(↑ など)なら、もう運ぶ先が無い。
		if (windowState.root !== root) return;
		const expanded = [...windowState.expandedDirs];
		for (const dir of ancestors) if (!expanded.includes(dir)) expanded.push(dir);
		windowState.setExpandedDirs(expanded);
		await tick();
		scrollTreeItemIntoView(uri);
	}

	/**
	 * 契約⑦: Esc の宛先。Go to バーが開いていれば**バーが先に食う**(バーは編集より
	 * 手前の一時 UI)。編集の破棄より先に決着させるため `document` の capture 段で
	 * 受けて後段へ渡さない —— 要件#54 の検索バーとまったく同じ形。`Viewer` 側に Go to バーを
	 * 見る門は無い(2026-11-25 の /simplify で使われていなかった `escBelongsToBar` を外した)ので、
	 * 宛先はこの capture 段のハンドラだけが決める。
	 *
	 * IME の変換中の Esc は IME に委ねる(閉じない)。
	 */
	$effect(() => {
		if (!goToOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			// Issue #1034: also the Escape that cancels a conversion (keyCode 229 after compositionend).
			if (isImeKey(e) || goToComposing) return;
			e.preventDefault();
			e.stopImmediatePropagation();
			closeGoTo();
		};
		document.addEventListener('keydown', onKeyDown, true);
		return () => {
			document.removeEventListener('keydown', onKeyDown, true);
		};
	});

	// --- Print (要件#38) ----------------------------------------------------
	// ⌘P の経路(HTML は印刷専用ウィンドウ・PDF はファイルそのもの=追補g・他は
	// 従来のメインフレーム印刷)と印刷文書の組み立ては `$lib/print-html` の持ち場。
	// ここは「いま何を表示しているか」を答えるだけ(zoom・duplicate-window と同じ分担)。
	//
	// 文書を開いていない(履歴選択画面・EmptyState)ときは `text` を返す —
	// ここでの意味は「印刷窓にも PDF の経路にも回さない」の一言に尽きる。
	// `text` は file-type の未知拡張子のフォールバックでもある。
	let printFileType: FileType = $derived(
		windowState.currentDocument ? detectFileType(windowState.currentDocument.uri) : 'text'
	);

	// 印刷する HTML は画面と同じ材料(生テキストと文書 URI)から作る — 表示中の
	// srcdoc を流用しないのは、紙が倍率非依存(契約⑤)なのに srcdoc には
	// 表示中のズームが焼き込まれているため。ssh リモートでも同じ材料が渡る(契約⑥)。
	function currentHtmlSource(): { content: string; docUri: string } {
		const doc = windowState.currentDocument;
		return { content: doc?.content ?? '', docUri: doc?.uri ?? '' };
	}

	// 文書を開いていない窓(履歴選択画面・空の状態)では File > Print… を無効にし、
	// ⌘P でも印刷ダイアログを開かない(要件#38 追補f・backlog 251)。メニューは
	// アプリ全体で1つなので、この窓は自分の状態を本体へ知らせるだけで、前面の窓に
	// 合わせて項目を切り替えるのは本体(前面の窓が変わったときも本体が当て直す)。
	// 本体の既定は「開いていない」なので初期値も1回知らせる($effect の初回実行)。
	// 失敗は Print… の灰色が古いままになるだけ(購読側の canPrint が止める)なので黙る。
	const printAvailable = $derived(isPrintAvailable(windowState.currentDocument, rootPicker.open));
	$effect(() => {
		const available = printAvailable;
		invoke('set_print_available', { available }).catch(() => {});
	});

	// 購読の解除があるので await を挟まない専用の onMount に分けている。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerPrintListener({
			getFileType: () => printFileType,
			getHtmlSource: currentHtmlSource,
			// PDF はファイルそのものを印刷する(要件#38 追補g)。canPrint が先に
			// 「文書あり」を確かめるので、ここで空になるのは行き違いのときだけ。
			getDocumentUri: () => windowState.currentDocument?.uri ?? '',
			canPrint: () => isPrintAvailable(windowState.currentDocument, rootPicker.open),
			beforeMainFramePrint: redrawCodeHighlightForPrint,
			onError: (err) => alert(printFailedMessage(err))
		}).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// --- 明示保存(要件#48 → 要件#74 契約14) ------------------------------
	// ⌘S / File > Save。Rust 側はフォーカス中の窓へ「保存したい」と投げるだけで、
	// 何を保存するかを知っているのはこの窓の面(Open… / Print… / ズームと同じ分担)。
	// 自動保存は無い(契約⑤)。面が無い文書(画像・html・SSH など)では何もしない。
	// 面の保存は照合つきで、dirty か削除の印があるときだけ書く(`saveFileEditor`)。
	async function saveCurrentEdits() {
		if (windowState.fileEditor) await saveFileEditor(windowState.fileEditor);
	}

	/**
	 * 要件#89 契約4: Save As… で書けた新しいファイルを開く手段。未保存の確認は挟まない(中身は書けている)。
	 * 中=Explorer の行を押したのと同じ open(開いたら Recent Files の行と同じく祖先を展開して行へ運ぶ)。
	 * 外=Dashboard の開き方と同じ順(planDashboardOpen → set_root → 文書 → 画面へ移す)。
	 */
	const saveAsDeps: SaveAsDeps = {
		openInRoot: async (uri) => {
			try {
				windowState.setDocument(await openForDisplay(uri));
			} catch (err) {
				alert(openFileFailedMessage(err));
				return;
			}
			void handleRecentFileOpened(uri);
		},
		openOutsideRoot: async (uri) => {
			const plan = planDashboardOpen({ kind: 'file', uri }, windowState.root || null);
			let root: RootPayload | null = null;
			if (plan.root !== null) {
				try {
					root = await invoke<RootPayload>('set_root', { uri: plan.root });
				} catch (err) {
					alert(openFolderFailedMessage(err));
					return;
				}
			}
			let doc: DocumentPayload | null = null;
			try {
				doc = await openForDisplay(uri);
			} catch (err) {
				if (root) handleDashboardOpened(root, null);
				alert(openFileFailedMessage(err));
				return;
			}
			handleDashboardOpened(root, doc);
		}
	};

	// 購読の解除があるので await を挟まない専用の onMount に分けている。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void Promise.all([
			// 要件#74 契約21: 編集は通常の機能(フラグなし)。Save は面があれば効く。
			listen(MENU_SAVE_EVENT, () => {
				void saveCurrentEdits();
			}),
			// 要件#89 契約1〜7: File ▸ Save As…。編集できる文書でだけ効く(saveAs が見る)。Dashboard の間は後ろの面に当てない。
			listen(MENU_SAVE_AS_EVENT, () => {
				if (rootPicker.open) return;
				void saveAs(windowState.fileEditor, saveAsDeps);
			}),
			// 要件#74 契約8: Format ▸ の項目。前面の面が Markdown の編集面のときだけ当たる(raw・コード・読み取り専用・
			// HTML では runFormatCommand が何もしない)。Dashboard の間は後ろの面に当てない(要件#83 契約15)。
			listen(MENU_FORMAT_EVENT, (e) => {
				if (rootPicker.open) return;
				runFormatCommand(e.payload as FormatItemId, windowState.fileEditor);
			}),
			// 要件#54 契約①: html の閲覧中だけの回り道(上の handleMenuFind)。
			// markdown / text の ⌘F は Viewer が自分で受ける。
			listen(MENU_FIND_EVENT, () => {
				// 要件93 契約7 の 2: Web のタブが表なら帯の下の検索の欄。
				const front = workspace.activeTabId;
				if (!rootPicker.open && workspace.state.tabs[front]?.content.kind === 'web') {
					void webViews[front]?.openFind();
					return;
				}
				handleMenuFind();
			}),
			// 要件#60 契約①: ⇧⌘G で Go to バーを出す。root が決まっていない窓
			// (履歴選択画面)は何も起こさない — 跳ぶ先が無い。
			listen(MENU_GO_TO_EVENT, () => {
				void handleMenuGoTo();
			}),
			// 要件#55 契約①: ⌘⇧F で左ペインに検索パネル。root が無ければ何もしない。
			listen(MENU_FIND_IN_FOLDER_EVENT, () => {
				void handleMenuFindInFolder();
			}),
			// 要件#64 契約5: Command + Shift + R で Explorer の下の Recent Files の区画を開いて
			// 先頭の行へフォーカス。root が無い・履歴選択画面なら何もしない。
			listen(MENU_RECENT_FILES_EVENT, () => {
				void handleMenuRecentFiles();
			}),
			// 要件92 契約21: View ▸ Show Left / Right Sidebar・Panels ▸ の各項目・Reset Panel Layout。配置はアプリ全体で
			// 1 つなので Dashboard の間も当てる(変わったらメニューのチェック印へ知らせる)。
			listen(MENU_SHOW_LEFT_SIDEBAR_EVENT, () => {
				handleSideLayoutMenu(MENU_SHOW_LEFT_SIDEBAR_EVENT);
			}),
			listen(MENU_SHOW_RIGHT_SIDEBAR_EVENT, () => {
				handleSideLayoutMenu(MENU_SHOW_RIGHT_SIDEBAR_EVENT);
			}),
			listen<string>(MENU_TOGGLE_PANEL_EVENT, (e) => {
				handleSideLayoutMenu(MENU_TOGGLE_PANEL_EVENT, e.payload);
			}),
			listen(MENU_RESET_PANEL_LAYOUT_EVENT, () => {
				handleSideLayoutMenu(MENU_RESET_PANEL_LAYOUT_EVENT);
			}),
		]).then((offs) => {
			const off = () => offs.forEach((f) => f());
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// 要件#48 契約④: dirty のまま閉じようとしたら聞く。判断の実体は
	// `$lib/close-window` の `handleCloseRequested`(ここは購読の管理だけ)。
	// 要件76 契約7・AC-76-21: 実行中のターミナルがあれば、その前に 1 回聞く(ターミナル → 未保存の順)。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		const appWindow = getCurrentWindow();
		void appWindow
			.onCloseRequested((event) =>
				handleCloseRequestedWithTerminals(
					event,
					appWindow,
					{ tabIds: terminalTabs(workspace.state), isBusy: isTerminalBusy },
					handleCloseRequested
				)
			)
			.then((off) => {
				if (disposed) off();
				else unlisten = off;
			});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// 要件#65 契約7: Vellis で設定ファイル(除外リスト)を保存したら、Rust が全窓へ
	// `settings_changed` を送る。除外の判定は Rust の一覧に当たっているので、root と
	// 展開中のフォルダを `list_dir` で読み直して当て直すだけでツリーが変わる
	// (当て方は監視の `directory_changed` と同じ=展開状態は保つ)。警告は Rust が出す。
	// 購読の解除があるので await を挟まない専用の onMount に分けている。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void listen(SETTINGS_CHANGED_EVENT, () => {
			void reloadTree(windowState.root, windowState.expandedDirs, {
				listDir: (uri) => invoke<Entry[]>('list_dir', { uri }),
				apply: (uri, entries) => windowState.applyDirectoryEvent(uri, entries)
			});
		}).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// --- Reload File(要件#80) ------------------------------------------------
	// View ▸ Reload File(Command + R)・本文の右クリック・Explorer のファイルの行の右クリックの
	// 3 つの入口が、この窓に 1 つの実行列を呼ぶ。未保存の確認を通してから、開いたときと
	// 同じ command で開き直し(監視も張り直される)、あわせてツリーを要件#65 の
	// `reloadTree` で読み直す。手順そのものは `$lib/reload-file` の持ち場。

	/**
	 * 今の文書に外部変更が当たった回数(要件#80 契約 11)。`file_changed` の apply と
	 * `binary_file_changed` の購読が進め、実行列が読み始めと読み終わりで比べる(読んでいる間に
	 * 当たった変更のほうが新しいので、読み直しの結果を当てない)。描画には使わない。
	 */
	let documentChangeStamp = 0;

	/** 表示中のバイナリの版数を 1 つ進める(`binary_file_changed` と Reload File の共通部=要件#22・#80)。 */
	function bumpBinaryVersion(uri: string) {
		binaryVersion =
			binaryVersion.uri === uri
				? { uri, version: binaryVersion.version + 1 }
				: { uri, version: 1 };
	}

	const fileReloader = createFileReloader({
		// 履歴選択画面では文書が無いのと同じ(何もしない=契約 2)。
		current: () => (rootPicker.open ? null : (windowState.currentDocument?.uri ?? null)),
		confirm: confirmDiscardEdits,
		open: openForDisplay,
		applyText: (doc) => {
			windowState.applyReloadedText(doc);
			// 要件#74 (ak): 未保存の確認で Don't Save を選んだ後なので、残っている未保存の編集ごと面の文書モデルを
			// 読み直した中身で作り直す(履歴 0・dirty でない)。store の applyReloadedText は dirty の面を畳まない
			// (AC-80-19 (3))。
			const face = windowState.fileEditor;
			if (face && face.uri === doc.uri && face.dirty) face.reset(doc.content);
		},
		bumpBinary: bumpBinaryVersion,
		notify: (message) => alert(message),
		changeStamp: () => documentChangeStamp,
		refreshTree: () =>
			reloadTree(windowState.root, windowState.expandedDirs, {
				listDir: (uri) => invoke<Entry[]>('list_dir', { uri }),
				apply: (uri, entries) => windowState.applyDirectoryEvent(uri, entries)
			})
	});

	/** 3 つの入口の受け口。`target` は Explorer の行の URI(null=今の文書)。 */
	function reloadCurrentFile(target: string | null = null) {
		void fileReloader.reload(target);
	}

	// View ▸ Reload File。購読の解除があるので await を挟まない専用の onMount に分けている。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerReloadFileListener(() => fileReloader.reload()).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		// 要件#74 第2段 2-6: 編集面の右クリックの Reload File も同じ実行列に委ねる。
		setReloadFileRequestHandler((target) => void fileReloader.reload(target));
		return () => {
			disposed = true;
			unlisten?.();
			setReloadFileRequestHandler(null);
		};
	});

	/** 右クリックした場所が編集の面か(contenteditable の中・input・textarea=既定のメニューを残す)。 */
	function isEditableTarget(target: Element | null): boolean {
		if (!target) return false;
		if (target instanceof HTMLElement && target.isContentEditable) return true;
		return target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])') !== null;
	}

	/**
	 * ボタンを押した時点の選択(要件#80 契約 8 の「文字を選んでいない」)。macOS の WebKit は
	 * 文字の上の右クリックで、contextmenu を送る前にその語を選ぶので、contextmenu の時点の選択
	 * では「利用者が選んでいたか」が分からない。押した時点の選択で判定する(押さずに来た
	 * contextmenu=キーボードからは、今の選択)。
	 */
	let selectionAtPress: string | null = null;

	function rememberSelectionAtPress() {
		selectionAtPress = window.getSelection()?.toString() ?? '';
	}

	/**
	 * 本文(閲覧面)の右クリック(要件#80 契約 8)。条件が揃うときだけ既定のメニューを止めて
	 * 自前のメニュー(Reload File)を出す。揃わなければイベントに触らない(選択中の Copy・
	 * 編集の面の Paste などの既定のメニューのまま)。中の部品が先に受けて止めた右クリック
	 * (3D の描画面の右ドラッグ=パン)にも割り込まない。メニューを描く部品はページに 1 つ(#888)なので、
	 * EXPLORER パネルの有無・サイド領域の畳みによらず出す(履歴選択画面では本文が無いのでここに来ない)。
	 */
	function handleViewerContextMenu(e: MouseEvent) {
		const pressed = selectionAtPress;
		selectionAtPress = null;
		if (e.defaultPrevented) return;
		const target = e.target instanceof Element ? e.target : null;
		const mode = viewerContextMenuMode({
			hasDocument: windowState.currentDocument !== null,
			selectionText: pressed ?? window.getSelection()?.toString() ?? '',
			targetEditable: isEditableTarget(target),
			targetInModel: target?.closest('.model-stage') != null,
			menuAvailable: true
		});
		if (mode !== 'app') return;
		e.preventDefault();
		// 要件92 追補b 契約 3: リンクの上なら、Vellis の中で開ける行き先を先頭の Open in New Tab に渡す(外の URL・`#…` は null)。
		// 要件131 契約2 の 4: Git のホストの URL は原文のまま渡し、先頭が Open in Browser になる。
		const docUri = windowState.currentDocument?.uri ?? null;
		const anchor = target?.closest('a[href]') ?? null;
		const href = anchor?.getAttribute('href') ?? '';
		const linkUri = docUri === null ? null : (openableLinkUri(href, docUri) ?? (isGitHostLink(href) ? href : null));
		contextMenu.openViewerAt(e.clientX, e.clientY, docUri, linkUri);
	}

	function handleRequestAddMark(anchor: BuiltAnchor) {
		dialog = { open: true, anchor };
	}

	async function submitInstruction(instruction: string) {
		const anchor = dialog.anchor;
		const doc = windowState.currentDocument;
		if (!anchor || !doc || !windowState.root) {
			dialog = { open: false, anchor: null };
			return;
		}
		try {
			await marksStore.add({
				rootUri: windowState.root,
				uri: doc.uri,
				anchor,
				instruction,
			});
		} catch (err) {
			alert(`Could not add the mark: ${err}`);
		}
		dialog = { open: false, anchor: null };
	}

	function cancelInstruction() {
		dialog = { open: false, anchor: null };
	}

	function focusMark(mark: Mark) {
		// Phase 4.1 では URI 一致時に Viewer 内へスクロールするだけの単純実装。
		// MarkPin (gutter pin) 連携は Phase 4.2 以降で本格化。
		if (windowState.currentDocument?.uri.endsWith(mark.file)) {
			const sel = `[data-source-start-line="${mark.anchor.start_line}"]`;
			const el = document.querySelector(sel) as HTMLElement | null;
			el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		}
	}

	type InitWindowResponse = {
		window_id: string;
		root_uri: string;
		entries: Entry[];
		initial_path: string | null;
		version: string;
		needs_root_selection: boolean;
		show_marks: boolean;
		show_changed: boolean;
		/** 複製元の展開ディレクトリ(要件#34)。複製で生まれた窓以外は空。 */
		expanded_dirs: string[];
		/** Move Tab to New Window で運ばれた Web のタブの URL(要件93 契約9 の 3)。それ以外の窓は null。 */
		web_url: string | null;
		/** 要件129 契約1: この窓の Dashboard が結びついた ssh のマシン(Agents の窓のマシンの New Window)。それ以外は null。 */
		dashboard_machine: DashboardMachine | null;
	};

	type MarkFilterMode = 'all' | 'drift';

	type RootPayload = {
		root_uri: string;
		entries: Entry[];
		document_retained: boolean;
	};

	type FileChangedPayload = {
		uri: string;
		content: string;
		modified: number | null;
	};

	type FileRemovedPayload = {
		uri: string;
	};

	// 要件#22: ラスタ画像の変更通知。本文は載らない(監視は読まない)ので
	// URI だけが届き、再取得は `<img>` の src を変えて行う。
	type BinaryFileChangedPayload = {
		uri: string;
	};

	type DirectoryChangedPayload = {
		root_uri: string;
		entries: Entry[];
	};

	// 要件#14: version は先頭 v を落とした x.y.z(StatusBar と同じ綴りで
	// 出せるように)、url は Releases ページ。
	type UpdateAvailablePayload = {
		version: string;
		url: string;
	};

	// 要件#14 追補b: `update_available` の購読を登録し終えたことを Rust に知らせる event
	// (payload は窓の label)。綴りは Rust の `UPDATE_BANNER_READY_EVENT` と同じ。
	const UPDATE_BANNER_READY_EVENT = 'update_banner_ready';

	/**
	 * Adopt a `set_root` result as the current root and leave the picker.
	 * Shared by the OS folder dialog and the history list so both land in
	 * the same state.
	 */
	function applyRoot(res: RootPayload) {
		// 要件129 契約1 の 4: root を開いたら普通の窓(Rust の側も set_root が窓の結びつきを消す)。
		dashboardMachine = null;
		windowState.applyRoot(res.root_uri, res.entries, res.document_retained);
		rootPicker = { ...rootPicker, open: false, returnable: false, error: null };
	}

	/**
	 * Issue #1001: 起動の復元で、表のタブの文書を開かずにタブの集合を戻した(root を戻せず履歴の選択画面を出した窓)。
	 * 表の文書のタブは誰も開かない(TabContent が自分で開くのはフォーカス中でない pane だけ)ので、root を開いて
	 * Dashboard が閉じたときに `settleRestoredFrontTab` が 1 回だけ開く。
	 */
	let frontTabPending = false;

	/**
	 * root を開いて Dashboard が閉じたあとに呼ぶ(applyRoot に至る 4 つの道)。印が立っていれば下ろし、文書を渡されて
	 * 表のタブに入れたのでなければ、戻したタブの集合の表のタブの文書を開く。文書を渡されたときは開かない
	 * (呼ぶと前の文書の読み込みが後から届き、置き換えた表のタブに前の文書が入りうる)。
	 */
	function settleRestoredFrontTab(documentOpened: boolean) {
		if (!frontTabPending) return;
		frontTabPending = false;
		if (!documentOpened) void workspace.showActive();
	}

	/**
	 * 履歴選択画面の「Select Folder…」。手順(編集の始末 → ダイアログ → `set_root`)は
	 * `$lib/root-picker` の持ち場。開けなかったフォルダは履歴から開けなかったときと
	 * 同じ画面の中の注記にして、選択画面のまま選び直せるようにする(要件#71 契約3)。
	 */
	async function selectFolderFromPicker() {
		const outcome = await pickFolderAndSetRoot({
			// 要件92 (aa): root を変えてもタブと未保存の編集は持ち越す(聞かない)。
			pickFolder: async () => {
				const selected = await open({
					directory: true,
					multiple: false,
					title: SELECT_FOLDER_DIALOG_TITLE
				});
				return typeof selected === 'string' ? selected : null; // 非文字列=取消
			},
			setRoot: (uri) => invoke<RootPayload>('set_root', { uri })
		});
		if (outcome.kind === 'applied') {
			applyRoot(outcome.root);
			settleRestoredFrontTab(false);
		} else if (outcome.kind === 'failed') rootPicker = { ...rootPicker, error: outcome.message };
	}

	// --- Dashboard(要件#83) ----------------------------------------------------
	// 開く列(set_root → 文書。未保存の確認は出さない=要件92 (aa))は Dashboard が自分で回し、開けたものをここで画面へ移す。
	// 出す・戻るの判定は `$lib/dashboard` の `toggleDashboard`(契約4)。

	/**
	 * Dashboard から開けた(契約5)。root が替わったら applyRoot(Dashboard も閉じる)、替わら
	 * なければ閉じるだけ。文書を開いたら Recent Files の行と同じく祖先を展開して行へ運ぶ((z))。
	 */
	function handleDashboardOpened(root: RootPayload | null, doc: DocumentPayload | null) {
		if (root) applyRoot(root);
		else closeDashboard();
		if (doc) {
			// 要件92 (aa)(2026-12-04 由谷 案A): 確認を出さないので、今のタブへ置く(未保存なら新しいタブ)。File ▸ Open… と同じ。
			// windowState へ直接入れると adopt が今のタブを置き換え、持ち越した編集のタブが消える。
			workspace.openDocument(doc, 'replace');
			void handleRecentFileOpened(doc.uri);
		}
		if (root || doc) settleRestoredFrontTab(doc !== null);
	}

	/**
	 * root を表示している窓を Dashboard に入れ替える(契約4)。右クリックのメニューと Go to バーは
	 * 閉じる(Explorer が消えた後に古いメニューや Escape を先に食う購読を残さない)。Find in Folder の
	 * パネルと Recent Files の区画の開閉は保つ(戻ると元のまま)。
	 */
	function openDashboard() {
		contextMenu.close();
		closeGoTo();
		// 要件92 第3段b 照合 P2-2((aa)・契約20): Dashboard の間は面が全部外れるので、タブを離れるときと同じく表示の控えと
		// フォーカス中の面の未保存の編集を残す(戻ると takeDraft の effect が面へ戻す)。面が外れる前(DOM が読めるうち)に呼ぶ。
		rememberTabView(workspace.activeTabId);
		windowState.stashDraft();
		rootPicker = { ...rootPicker, open: true, returnable: true, error: null };
	}

	/** 戻れる Dashboard を閉じて後ろの画面に戻る(root も文書も読み直さない)。 */
	function closeDashboard() {
		contextMenu.close();
		rootPicker = { ...rootPicker, open: false, returnable: false, error: null };
	}

	/** Go ▸ Dashboard と Escape(契約4)。戻る先の無い Dashboard では何もしない((w))。その上の Keyboard Shortcuts は下げる(要件130)。 */
	function handleDashboardTrigger(trigger: 'menu' | 'escape') {
		shortcutsRequested = false;
		const next = toggleDashboard({ open: rootPicker.open, returnable: rootPicker.returnable }, trigger);
		if (next.open === rootPicker.open) return;
		if (next.open) openDashboard();
		else closeDashboard();
	}

	// Go ▸ Dashboard(Shift + Command + H)。購読の解除があるので await を挟まない専用の onMount。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerDashboardListener(() => handleDashboardTrigger('menu')).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	/**
	 * Dashboard の Open…(要件#83 契約2)= File ▸ Open… と同じ手順(関門 → ダイアログ → ファイルの
	 * 親を root に → 文書)。結果の移し方もメニューの購読(下の registerMenuOpenListeners)と同じ。
	 */
	function openFileFromDashboard() {
		void runMenuOpen<RootPayload, DocumentPayload>('file', {
			// 要件92 (aa): root だけ切り替え、開いた文書は今のタブへ(タブと未保存の編集は持ち越す)。
			onOpened: (opened) => {
				applyRoot(opened.root);
				if (opened.document) workspace.openDocument(opened.document, 'replace');
				settleRestoredFrontTab(opened.document !== null);
			},
			onError: (err) => alert(openFailedMessage(err))
		});
	}

	// 窓の Bookmark の一覧(要件#83 契約9)。起動時に 1 回読み、以後は `bookmarks_changed` で
	// 置き換わる。Dashboard のタイルと、Explorer の行・本文の右クリックの Pin / Unpin が見る。
	onMount(() => {
		void bookmarks.init();
	});

	// 要件#11: File メニューの Open… / Open Folder…。ダイアログ・root の導出
	// (ファイルなら親フォルダ)・コマンド列は `$lib/menu-open` の持ち場で、
	// ここは結果を画面へ移すだけ。履歴記録は set_root 経由で backend が行う
	// (要件#3)ので、ここでは何も記録しない。
	//
	// 購読の解除があるので、await を挟まない専用の onMount に分けている
	// (async な onMount が返す cleanup は Svelte に呼ばれない)。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerMenuOpenListeners<RootPayload, DocumentPayload>({
			// 要件92 (aa): Open… / Open Folder… は root だけ切り替え、タブと未保存の編集は持ち越す(聞かない)。
			onOpened: (opened) => {
				// applyRoot が Dashboard(要件#83・旧 履歴選択画面=要件#4)も閉じるので、
				// 出ている間にメニューから開いた場合もそのまま本体へ移る。文書は root 切替の
				// 後に入れる。今のタブへ置く(要件92 (aa)。windowState へ直接入れない)。
				// スナップショット(要件#10)は windowState を見ている $effect が拾う。
				applyRoot(opened.root);
				// ラスタ画像も文書コマンドを通る(要件#22)ので、ファイルを選んで
				// 開けたときは document が返る。root は切り替わったのに文書が開け
				// なかったときは null で届き、root だけを画面に移す(要件#71 追補b(2)。
				// 続けて onError が呼ばれる)。
				if (opened.document) workspace.openDocument(opened.document, 'replace');
				settleRestoredFrontTab(opened.document !== null);
			},
			onError: (err) => {
				alert(openFailedMessage(err));
			}
		}).then((off) => {
			// 登録が終わる前に破棄されていたら、届いた解除関数をその場で使う。
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// 要件#48 追補m: CLI の `vellis -r` からの root の切り替え。backend は判定だけ済ませて
	// 「切り替えの依頼」を送ってくるので、画面からの切り替えと同じく編集の始末を聞いてから
	// 切り替えを頼む(`$lib/root-switch-request`)。切り替えの結果は下の `root_changed` の
	// 購読が今までどおり画面へ移す。購読の解除があるので await を挟まない専用の onMount。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerRootSwitchRequestListener({
			// 要件92 (aa): タブと未保存の編集を持ち越して root だけ切り替える(聞かない)。
			switchRoot: switchRootConfirmed,
			// 要件#71 契約3: 開けなかったら知らせて、root はそのまま(Explorer の ↑ と同じ)。
			onError: (err) => alert(openFolderFailedMessage(err))
		}).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// 要件#34: ウィンドウの複製。複製する内容(root・開いている文書・ツリー展開)は
	// この窓にしかないので、ここで集めて `$lib/duplicate-window` の実行列へ渡す。
	//
	// 履歴選択画面が出ている間は root を null で渡す(契約④)。背後の root は
	// init_window の cwd フォールバックであってユーザーが選んだものではないので、
	// 複製しても意味を持たない — 引数なしの New Window 相当として、複製先でも
	// 履歴選択画面を出す。スナップショット($effect)が同じ理由で書かないのと同じ判断。
	function currentSnapshot(): DuplicateSnapshot {
		return {
			rootUri: rootPicker.open ? null : windowState.root,
			docUri: windowState.currentDocument?.uri ?? null,
			expandedDirs: windowState.expandedDirs
		};
	}

	function reportDuplicateFailure(err: unknown) {
		alert(duplicateWindowFailedMessage(err));
	}

	/**
	 * ツリーの右クリックからの複製(要件#34③)。メニュー起点(下の購読)と
	 * 同じ実行列を通る。新しい窓を作るだけなので、この窓の状態は何も動かない。
	 */
	async function duplicateCurrentWindow() {
		try {
			await duplicateWindow(currentSnapshot());
		} catch (err) {
			reportDuplicateFailure(err);
		}
	}

	/**
	 * ツリーの右クリックからの「Open in New Window」(要件#59)。計画は純関数が
	 * 決めてあるので、ここは実行して失敗を伝えるだけ。新しい窓を作るだけなので、
	 * この窓の状態(root・開いている文書・展開・未保存の編集)は何も動かない
	 * — 確認ダイアログも出さない(契約④)。
	 */
	async function openPlanInNewWindow(plan: NewWindowAction) {
		try {
			await openInNewWindow(plan);
		} catch (err) {
			alert(openInNewWindowFailedMessage(err));
		}
	}

	// メニュー起点の複製。Rust 側はフォーカス中の窓へイベントを投げるだけで、
	// 集める・呼ぶはこちら側(menu-open と同じ分担)。購読の解除があるので
	// await を挟まない専用の onMount に分けている。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerDuplicateWindowListener({
			getSnapshot: currentSnapshot,
			// 新しい窓が開くだけで、この窓には何も反映しない。
			onOpened: () => {},
			onError: reportDuplicateFailure
		}).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// --- 中央領域のタブ(要件92 第2段) ------------------------------------------------
	// 形(Workspace)と規則は `$lib/layout/tabs` の純関数、窓の Workspace は `workspace` の store。ここは「メニュー・右クリック・
	// ショートカットをどこへ当てるか」・未保存の確認・タブを離れる / 戻るときの表示の控え(契約14)・Rust の URI の集合
	// (AC-92-19)・reload の復元(契約19)を持つ。描く面は今のタブの 1 つ(`windowState.currentDocument`=今のタブの文書)。

	/**
	 * 閉じる(Command + W・× ・右クリックの Close 系=契約10)。閉じた後にその文書を表示するタブが残らない未保存の文書を、
	 * 文書ごとに確認してから閉じる(Cancel ならどれも閉じない)。
	 */
	async function closeTabsConfirmed(tabIds: TabId[]) {
		if (tabIds.length === 0) return;
		// 要件76 AC-76-21: 実行中のターミナルがあれば先に 1 回聞く(待っているだけのシェルは黙って閉じる)。
		if (!(await confirmClosingTerminals(terminalTabs(workspace.state, tabIds), isTerminalBusy))) return;
		const unsaved = documentsNeedingConfirmation(workspace.state, tabIds, (uri) => windowState.isDirty(uri));
		for (const uri of unsaved) {
			if (!(await confirmDiscardDocumentEdits(uri))) return;
		}
		await workspace.close(tabIds);
	}

	/** 右クリックの Close / Close Others / Close to the Right / Close All。 */
	function closeTabsInScope(scope: CloseScope, tabId: TabId) {
		void closeTabsConfirmed(tabsToClose(workspace.state, scope, tabId));
	}

	/**
	 * File ▸ Close Tab(Command + W)= 今のタブを閉じる(契約10 の 1)。Dashboard の間は閉じるタブが画面に無いので、以前の
	 * Command + W と同じく窓を閉じる(後ろのタブには当てない)。Dashboard の代わりに Keyboard Shortcuts を見せている間は、それを閉じて Dashboard に戻る。
	 */
	function closeTabFromMenu() {
		if (shortcutsOverDashboard) shortcutsRequested = false;
		else if (rootPicker.open) void closeWindowFromDashboard();
		else void closeTabsConfirmed([workspace.activeTabId]);
	}

	/**
	 * Dashboard の Command + W(P3-3)。窓の `close()` は capability に許可が無い(`allow-destroy` だけ)ので使わず、窓を閉じる
	 * 要求と同じ未保存の確認(`handleCloseRequested`=後ろのタブの未保存の文書を文書ごとに聞く)を通してから destroy する。
	 * 確認が要ったときは `handleCloseRequested` が自分で destroy する(止めなかった=未保存が無いときだけここで destroy)。
	 */
	async function closeWindowFromDashboard() {
		const appWindow = getCurrentWindow();
		let prevented = false;
		// 要件76: ターミナルは Dashboard の間も生きているので、窓を閉じる要求と同じく実行中なら先に聞く。
		await handleCloseRequestedWithTerminals(
			{ preventDefault: () => (prevented = true) },
			appWindow,
			{ tabIds: terminalTabs(workspace.state), isBusy: isTerminalBusy },
			(event, win) => handleCloseRequested(event, win)
		);
		if (!prevented) await appWindow.destroy();
	}

	/**
	 * File ▸ New Tab(Command + T)= 空のタブを作って Go to Path を開く(契約17 の 2・(s) 確定)。root の無い窓
	 * (Dashboard の間)では何もしない。
	 */
	function openNewEmptyTab() {
		if (rootPicker.open || !windowState.root) return;
		workspace.newEmptyTab();
		void handleMenuGoTo();
	}

	// --- ターミナルのタブ(要件76 段階1) -----------------------------------------------
	// 中身の部品(TerminalView)は MainArea の kept で描き、表でないあいだも隠したまま持つ((p) 確定)。部品は動的 import
	// (AC-76-23: xterm.js は最初のターミナルを開くまで読まない)。セッションはタブが Workspace から消えると部品の unmount で
	// 終わる(terminal_kill)。

	/** タブの id → セッション ID(TerminalView の onStarted)。terminal_busy に渡す。 */
	const terminalSessions = new Map<TabId, number>();
	/** terminalSessions の変わった回数(Map は反応しないので、表のターミナルの知らせ=要件94 契約5 の $effect がこれを読む)。 */
	let terminalSessionsVersion = $state(0);

	/** onStarted: セッション ID を控える。 */
	function rememberTerminalSession(tabId: TabId, sessionId: number) {
		terminalSessions.set(tabId, sessionId);
		terminalSessionsVersion += 1;
	}

	/** 契約10: ベルの印のあるタブ(表でないターミナルが BEL を受けた)。 */
	let terminalBells = $state.raw<BellMarks>(new Set());

	// 表になったタブの印を消す。
	$effect(() => {
		terminalBells = clearBell(terminalBells, workspace.activeTabId);
	});

	/** 要件134: Rust が知らせた、マシンごとの Background のセッションの名前(読むたびに決まる。保存しない)。 */
	let backgroundSessions = $state.raw<BackgroundSessions>(NO_BACKGROUND_SESSIONS);
	const backgroundTabs = $derived(backgroundTabIds(workspace.state.tabs, backgroundSessions));

	$effect(() => {
		backgroundSessions = keepMachinesOf(backgroundSessions, workspace.state.tabs);
	});

	// 要件134 契約8: Rust が読むマシンは、この窓の tmux のタブで決まる(まだ表にしていないタブも)。
	const reportTmuxTabMachines = tmuxTabMachinesReporter();
	$effect(() => {
		reportTmuxTabMachines(workspace.state.tabs);
	});

	/** タブの id → TerminalView の実体(bind:this。フォーカスの口)。 */
	let terminalViews = $state<
		Record<TabId, { focus: () => void; insertDroppedPaths: (paths: readonly string[]) => void } | null | undefined>
	>({});

	// Workspace から消えたタブのセッション ID と実体を忘れる(部品は unmount で自分のセッションを終わらせる)。
	$effect(() => {
		const tabs = workspace.state.tabs;
		for (const id of [...terminalSessions.keys()]) if (!tabs[id]) terminalSessions.delete(id);
		untrack(() => {
			for (const id of Object.keys(terminalViews)) if (!tabs[id]) delete terminalViews[id];
		});
	});

	// 2026-12-02 の基準: ターミナルのタブが表になったら(新しく開いた・切り替えた・Dashboard から戻った)そこへフォーカス。
	// 新しく開いたときは実体が bind されたところでもう一度走る。
	$effect(() => {
		const id = workspace.activeTabId;
		if (rootPicker.open) return;
		terminalViews[id]?.focus();
	});

	// 要件94 契約5: この窓の表のタブのターミナル(表がターミナルでない・Dashboard の間は null)を Rust に知らせる。
	// 完了の既読は「そのタブが表で、窓が前面」のとき(前面の判定は Rust)。前面になったときも知らせ直す(下の onMount)。
	$effect(() => {
		void terminalSessionsVersion;
		announceShownTerminal(workspace.activeTabId, rootPicker.open);
	});

	function announceShownTerminal(tabId: TabId, dashboardOpen: boolean) {
		const sessionId = dashboardOpen ? null : (terminalSessions.get(tabId) ?? null);
		void invoke('agents_terminal_shown', { sessionId }).catch(() => {});
	}

	// 要件107: ssh が前面のターミナルのタブは、タブの名前を `ssh: <ホスト>`、フォーカスのタブなら窓のタイトルにも
	// `— ssh: <ホスト>` を足す。ホストを見つけるのと窓の名前を変えるのは Rust(terminal_ssh_status)。渡すのはフォーカスの
	// タブのセッションの番号だけ(契約4 の 2)。見るのは窓が見えている間の 2 秒ごとと、フォーカスのタブ・root が替わったとき。
	type SshHostsAnswer = Record<number, SshHost>;
	/** セッションの番号 → ホスト(最後の答え)。 */
	let sshHostsBySession = $state.raw<SshHostsAnswer>({});
	/** タブの id → ホスト(MainArea の見出し)。 */
	const sshHostsOfTabs = $derived.by(() => {
		void terminalSessionsVersion;
		return sshHostsByTab(terminalSessions, sshHostsBySession);
	});
	/**
	 * 表のタブがターミナル(kind `terminal`)か、要件111 契約9 のこの Mac のセッションのタブ(kind `tmux`・host なし)か。
	 * claude-attach などのタブと、ssh の root の窓のリモートの tmux のタブ(host あり。見出しの `tabLabels` と同じく外す)は
	 * ssh の判定に入れない(要件107 契約3 の 1・要件111 P2)。真偽だけを $derived にし、タブの中身が変わっても種類が変わらなければ
	 * 知らせ直さない。
	 */
	const frontTabContent = $derived(workspace.state.tabs[workspace.activeTabId]?.content);
	const frontTabIsTerminal = $derived(
		frontTabContent?.kind === 'terminal' || (frontTabContent?.kind === 'tmux' && frontTabContent.host === undefined)
	);
	/** フォーカスのタブのホスト(Dashboard の間・ターミナルのタブでない・ssh でなければ null)。帯の文字に足す。 */
	const focusedSshHost = $derived(
		(rootPicker.open || !frontTabIsTerminal ? null : sshHostsOfTabs[workspace.activeTabId]) ?? null
	);
	const sshPoller = createSshStatusPoller({
		query: (focused) => invoke<SshHostsAnswer>(SSH_STATUS_COMMAND, { focused }),
		onHosts: (hosts) => (sshHostsBySession = hosts),
		isVisible: () => document.visibilityState === 'visible'
	});

	// フォーカスのタブのセッション(Dashboard の間・ターミナルのタブでなければ null)を知らせる。セッションが後から決まったとき・
	// root が替わったとき(窓のタイトルの今の名前が変わる=契約3 の 3)も知らせ直し、すぐ見る。
	$effect(() => {
		void terminalSessionsVersion;
		void windowState.root;
		announceSshFocus(workspace.activeTabId, rootPicker.open, frontTabIsTerminal);
	});

	function announceSshFocus(tabId: TabId, dashboardOpen: boolean, isTerminal: boolean) {
		const sessionId = dashboardOpen || !isTerminal ? null : (terminalSessions.get(tabId) ?? null);
		untrack(() => sshPoller.focusChanged(sessionId));
	}

	onMount(() => {
		const onVisibility = () => sshPoller.visibilityChanged();
		document.addEventListener('visibilitychange', onVisibility);
		sshPoller.start();
		return () => {
			document.removeEventListener('visibilitychange', onVisibility);
			sshPoller.stop();
		};
	});

	// 要件94 契約7: Agents の窓で選んだ行のターミナルのタブを表にする(窓を前面にするのは Rust)。フォーカスは表になった
	// タブへ当てる(既存の $effect は表が変わったときだけ当てるので、もう表のタブにも当てる)。前面になったときの知らせ(契約5)も。
	onMount(() => {
		const offs: Array<() => void> = [];
		let disposed = false;
		const keep = (off: () => void) => {
			if (disposed) off();
			else offs.push(off);
		};
		listen(AGENTS_SHOW_TERMINAL_EVENT, (e: { payload: { session_id: number } }) => {
			const sessionId = e.payload.session_id;
			for (const [tabId, id] of terminalSessions) {
				if (id !== sessionId) continue;
				if (rootPicker.open && rootPicker.returnable) closeDashboard();
				activateTab(tabId);
				void tick().then(() => terminalViews[tabId]?.focus());
				break;
			}
		})
			.then(keep)
			.catch(() => {});
		// 要件103 契約4: Agents の窓で押された行を、この窓で出す(Rust がこの窓宛てに送る)。
		// 要件110 (h): Agents の窓の右クリックの Open and Detach Others は detachOthers: true を運ぶ。
		listen<AgentsOpenRow>(AGENTS_OPEN_ROW_EVENT, (e) => openRowFromAgentsWindow(e.payload.key, e.payload.detachOthers === true))
			.then(keep)
			.catch(() => {});
		// 前面になったときの知らせ(契約5)は、窓の onFocusChanged の受け手(要件93 / 95 の onMount)が一緒に出す。
		return () => {
			disposed = true;
			for (const off of offs) off();
		};
	});

	/**
	 * 要件92 第3段a: View ▸ Split Right / Down の有効(中央領域の大きさで変わる)。窓の大きさを変えている間に毎回は知らせない
	 * よう、有効が変わったときだけ下の effect を動かす。
	 */
	const splitAvailability = $derived(
		`${canSplit(workspace.state, workspace.state.focused, 'right', workspace.area)}|${canSplit(workspace.state, workspace.state.focused, 'down', workspace.area)}`
	);

	// 要件76 読み替え 4・要件92 第3段a: 表のタブ・root・分割の可否が変わったら、Window ▸ Move Tab to New Window・View ▸ Split
	// Right / Down の有効を Rust に知らせる。
	$effect(() => {
		void splitAvailability;
		void announceTabState(workspace.state, windowState.root, untrack(() => workspace.area));
	});

	/** そのターミナルで実行中のプロセスがあるか(契約7)。セッションが無い・聞けなければ実行中でない。 */
	function isTerminalBusy(tabId: TabId): Promise<boolean> {
		const id = terminalSessions.get(tabId);
		if (id === undefined) return Promise.resolve(false);
		return invoke<boolean>('terminal_busy', { id }).catch(() => false);
	}

	/**
	 * 要件76 ステージ2(AC-76-33): ツリーのフォルダの右クリック Open in Terminal。root の無い窓(Dashboard の間)では何もしない。
	 * 要件111 契約9・19: どの root でも、そのフォルダで始まる Terminal のセッション(tmux)を作って開く(createSession)。ssh の root の
	 * 窓では接続先の tmux に作る。root の配下かは Rust が確かめる(手元= new_session_cwd・ssh の root= new_remote_session_cwd)。
	 */
	function openFolderInTerminal(folder: string) {
		if (rootPicker.open || !windowState.root) return;
		void createSession('shell', folder);
	}

	/**
	 * 要件76 ステージ2(AC-76-32・35): ターミナル(と tmux)のタブのリンクを開く(Command + クリック)。開き方の規則は
	 * `openTerminalLink`。ファイルは要件92 の開き方(既に開いていればそのタブを表に・無ければ今のタブの右)で、コードと plain text は
	 * 行の頼みを積む。見つからない・開けないは alert で 1 回。Go to バーは出さない・ターミナルには書かない。
	 */
	function openLinkFromTerminal(plan: TerminalLinkPlan) {
		const rootUri = windowState.root;
		if (rootPicker.open || !rootUri) return;
		void openTerminalLink(plan, {
			rootUri,
			listDir: (uri) => invoke<Entry[]>('list_dir', { uri }),
			setChildEntries: (uri, entries) => windowState.setChildEntries(uri, entries),
			getExpandedDirs: () => windowState.expandedDirs,
			setExpandedDirs: (uris) => windowState.setExpandedDirs(uris),
			selectTreeItem: (uri) => windowState.selectTreeItem(uri),
			revealInTree: async (uri) => {
				revealPanel('explorer');
				await tick();
				scrollTreeItemIntoView(uri);
			},
			openFile: async (uri, position) => {
				const doc = await openForDisplay(uri);
				if (position) revealRequests.request(doc.uri, position);
				workspace.openDocument(doc, 'new-tab');
			},
			newWindow: (args) => openInNewWindow({ command: 'new-window', path: args.path, root: args.root }),
			detectFileType,
			notify: (message) => alert(message)
		});
	}

	// --- ブランチのツリーのタブ(要件96) ---------------------------------------------

	/** View ▸ Branches(契約1 の 1): この窓のブランチのツリーのタブを表にする(無ければ作る)。root の無い窓では何もしない。 */
	function openBranchesTab() {
		if (rootPicker.open || !windowState.root) return;
		workspace.openBranchesTab();
	}

	/**
	 * Help ▸ Keyboard Shortcuts(要件130 契約1・2): 一覧のタブを表にする。Dashboard が出ていても見せる: 戻れる Dashboard は閉じ、
	 * 戻れない Dashboard は閉じずに、窓のタブとは別に一覧だけを代わりに見せる(`shortcutsOverDashboard`)。
	 */
	function openKeyboardShortcuts() {
		shortcutsFocusRequest += 1;
		shortcutsRequested = rootPicker.open && !rootPicker.returnable;
		if (shortcutsRequested) return;
		// 閉じる前にタブを替える: 離れる文書の表示の控えは openDashboard が取ってあり、Dashboard の間は取り直さない(rememberTabView)。
		workspace.openShortcutsTab();
		if (rootPicker.open && rootPicker.returnable) closeDashboard();
	}

	/**
	 * Install の終了の関門(契約6 の 3・5): 窓を閉じるときと同じく、この窓の保存していない文書を 1 つずつ聞く。全部進んでよければ、
	 * 今のタブの集合と reload の控えを sessionStorage に書き直してから、その生の文字列を添えて Rust に答える。
	 * 終了するのは Rust(ここでは窓を閉じない)。
	 */
	async function answerInstallGateOfWindow(attempt: string) {
		const ws = workspace.state;
		const all = Object.values(ws.groups).flatMap((group) => group.tabs);
		const dirtyUris = documentsNeedingConfirmation(ws, all, (uri) => windowState.isDirty(uri));
		const face = windowState.fileEditor;
		if (face?.dirty && !dirtyUris.includes(face.uri)) dirtyUris.unshift(face.uri);
		// 控えは今の形で書き直しておく(今のタブのスクロール位置は離れたときにしか控えないので、ここでも控える)。
		if (startupSettled && !rootPicker.open) {
			rememberTabView(workspace.activeTabId);
			saveWorkspaceSnapshot(workspace.state, workspace.views);
			saveSnapshot({
				rootUri: windowState.root,
				docUri: windowState.currentDocument?.uri ?? null,
				expandedDirs: windowState.expandedDirs
			});
		}
		let answer = { proceed: false, workspace: null as string | null, reloadState: null as string | null };
		try {
			answer = await answerInstallGate({
				dirtyUris,
				// edit-guard の確認は Save なら保存が済んでから true・Don't Save で true・Cancel で false。
				askUnsaved: async (uri) => ((await confirmDiscardDocumentEdits(uri)) ? 'discard' : 'cancel'),
				save: async () => {},
				storage: sessionStorage,
				// 要件96 契約6 の 5(照合 P3-8・判断 28): 戻れない Dashboard(起動時の窓を選ぶ画面)の窓だけ前の root の控えを添えない。
				// Go ▸ Dashboard で開いた戻れる Dashboard の窓は root とタブの集合を持つので控えを添える。
				rootless: isRootlessForInstall({ open: rootPicker.open, returnable: rootPicker.returnable })
			});
		} catch {
			answer = { proceed: false, workspace: null, reloadState: null };
		}
		const { proceed, workspace: snapshot, reloadState } = answer;
		await invoke('branches_install_answer', { attempt, proceed, workspace: snapshot, reloadState }).catch(() => {});
	}

	// --- tmux のタブとパネル(要件95) -------------------------------------------------
	// 中身の部品は terminal と同じ TerminalView(tmux の口で attach する)。閉じるときの確認と Command + Q の「実行中」は
	// terminal だけ(terminalTabs は tmux を含まない=契約7 の 3)。

	/** Sessions のパネルの実体(要件111。File ▸ New Session… の種類のメニュー・作った後の読み直し・1 行の口)。 */
	let sessionsPanel = $state<ReturnType<typeof SessionsPanel> | undefined>(undefined);

	/** 窓が前面か(契約4 の 5: 前面でないあいだは一覧を取り直さない)。onFocusChanged が更新する。 */
	let windowFocused = $state(true);

	/** タブの id → Open and Detach Others で開いたか(attach-session -d)。 */
	let tmuxDetach = $state<Record<TabId, boolean>>({});

	/** タブの id → 付け直せなかった知らせ(空のタブに戻したタブの上に 1 行=契約8 の 2・3)。 */
	let tmuxNotices = $state<Record<TabId, string>>({});

	// Workspace から消えたタブ・中身の変わったタブの控えを忘れる。
	$effect(() => {
		const tabs = workspace.state.tabs;
		untrack(() => {
			for (const id of Object.keys(tmuxDetach)) if (tabs[id]?.content.kind !== 'tmux') delete tmuxDetach[id];
			for (const id of Object.keys(tmuxNotices)) if (tabs[id]?.content.kind !== 'empty') delete tmuxNotices[id];
		});
	});

	/**
	 * 契約6 の 1: そのセッションをこの窓のタブで開いていればそのタブを表にし(新しい PTY を作らない)、ほかの窓のタブで開いて
	 * いれば Rust がその窓を前に出してそのタブを表にする(`tmux_reveal`)。どこでも開いていなければ今のタブの右隣に tmux の
	 * タブを作る。
	 */
	async function openTmuxTab(session: string, detachOthers: boolean) {
		if (rootPicker.open || !windowState.root) return;
		const existing = findTmuxTab(workspace.state, session);
		if (existing !== null) {
			void workspace.activate(existing);
			return;
		}
		// 同じセッションの開き方を問い合わせている間の 2 回目のクリックは弾く(同じセッションのタブを 2 つ作らない)。
		if (pendingTmuxOpen.has(session)) return;
		pendingTmuxOpen.add(session);
		try {
			let revealed = false;
			try {
				revealed = await invoke<boolean>('tmux_reveal', { session });
			} catch (err) {
				console.warn('tmux_reveal failed; opening a new tab', err);
			}
			if (revealed) return;
			// 待つ間にこの窓でタブができていれば(File ▸ New Session… など)そちらを表にする。
			const opened = findTmuxTab(workspace.state, session);
			if (opened !== null) {
				void workspace.activate(opened);
				return;
			}
			const tabId = workspace.newTmuxTab(session);
			tmuxDetach[tabId] = detachOthers;
		} finally {
			pendingTmuxOpen.delete(session);
		}
	}

	/**
	 * 要件98 契約14: openTmuxTab の SSH のマシンの版。そのマシンのセッションのタブ(この Mac の同じ名前とは別)がこの窓にあれば
	 * 表にし、ほかの窓にあれば Rust がその窓を前に出す(`tmux_reveal` に host)。どこにも無ければ ssh で attach するタブを作る。
	 */
	async function openRemoteTmuxTab(host: string, session: string, detachOthers: boolean) {
		if (rootPicker.open || !windowState.root) return;
		const existing = findTmuxTab(workspace.state, session, host);
		if (existing !== null) {
			void workspace.activate(existing);
			return;
		}
		// 鍵は host と名前(この Mac の同じ名前のセッションの問い合わせとは別に数える)。
		const pendingKey = `${host}\n${session}`;
		if (pendingTmuxOpen.has(pendingKey)) return;
		pendingTmuxOpen.add(pendingKey);
		try {
			let revealed = false;
			try {
				revealed = await invoke<boolean>('tmux_reveal', { session, host });
			} catch (err) {
				console.warn('tmux_reveal failed; opening a new tab', err);
			}
			if (revealed) return;
			const opened = findTmuxTab(workspace.state, session, host);
			if (opened !== null) {
				void workspace.activate(opened);
				return;
			}
			const tabId = workspace.newRemoteTmuxTab(session, host);
			tmuxDetach[tabId] = detachOthers;
		} finally {
			pendingTmuxOpen.delete(pendingKey);
		}
	}

	/**
	 * 要件108: tmux のセッションを開く。host があればその SSH のマシンのリモートの tmux のタブ(openRemoteTmuxTab)、無ければ
	 * この Mac の openTmuxTab(Sessions のパネルの onOpenTmux)。
	 */
	function openTmuxTabOn(session: string, detachOthers: boolean, host?: string) {
		if (host) void openRemoteTmuxTab(host, session, detachOthers);
		else void openTmuxTab(session, detachOthers);
	}

	/** openTmuxTab / openRemoteTmuxTab が tmux_reveal の答えを待っているセッション名(SSH のマシンのものは host と名前)。 */
	const pendingTmuxOpen = new Set<string>();

	// --- SSH のマシンの一覧(要件98 契約10・11。要件94 の agents.remoteHosts を共有) --------------------------

	/** `agents_ssh_hosts` の答え(~/.ssh/config のホストと選んだマシン)。読めるまで null。 */
	let sshHosts = $state<SshHostList | null>(null);
	/** File ▸ SSH Machines… で開く Machines のシート。 */
	let machinesSheetOpen = $state(false);

	function loadSshHosts() {
		void invoke<SshHostList>('agents_ssh_hosts')
			.then((list) => {
				if (list) sshHosts = list;
			})
			.catch((err) => console.warn('agents_ssh_hosts failed:', err));
	}

	/** File ▸ SSH Machines…: シートを開き、一覧を読み直す。 */
	function openMachinesSheet() {
		machinesSheetOpen = true;
		loadSshHosts();
	}

	/**
	 * シートで変えた一覧を settings.json に書き(Agents の窓と同じ command)、読み直す。#1040: 保存の Promise を返し、失敗なら
	 * command のエラーで reject する(シートが欄の文字列を残して失敗の 1 行を出す)。読み直しは成功・失敗どちらでも 1 回。
	 */
	function setRemoteHosts(hosts: string[]): Promise<unknown> {
		return invoke('agents_set_remote_hosts', { hosts })
			.catch((err) => {
				console.warn('agents_set_remote_hosts failed:', err);
				throw err;
			})
			.finally(loadSshHosts);
	}

	/**
	 * 契約8 の 2・3: 付け直せなかった(セッションが無い・tmux が無い)tmux のタブを空のタブに戻し、1 行で知らせる。
	 * 要件98: リモートのタブは、つながらない・読めない・登録から外れただけなら残す(TerminalView が 1 行を書き、次に表に
	 * したとき付け直す)。
	 */
	function tmuxAttachFailed(tabId: TabId, message: string) {
		const content = workspace.state.tabs[tabId]?.content;
		if (content?.kind !== 'tmux' || !tmuxFailureEmptiesTab(message, content.session, content.host)) return;
		workspace.state = resetTmuxTab(workspace.state, tabId);
		tmuxNotices[tabId] = message;
	}

	/**
	 * 要件111 契約7: File ▸ New Session…(Control + Shift + T): Sessions のパネルを出し(隠していれば出す・畳んでいれば開く)、
	 * 種類のメニュー(Claude Code / Codex / Terminal)を開く。root の無い窓(Dashboard の間)では何もしない。
	 */
	async function openNewSessionMenu() {
		if (rootPicker.open || !windowState.root) return;
		revealPanel('sessions');
		await tick();
		sessionsPanel?.openLaunchMenu();
	}

	/** 要件108: ssh の root(`ssh://<マシン>/<パス>`)のマシン(Rust の ssh_root_target と同じ切り方)。手元の root は null。 */
	function sshRootMachine(root: string): string | null {
		return sshUriHost(root);
	}

	/**
	 * 要件111 契約7・9: 種類(Claude Code / Codex / Terminal)を選んだセッションを、名前を聞かずに既定の名前で作り(名前は Rust が
	 * 決める=空で送る)、フォーカス中のグループの今のタブの右に開く。`folder`: Open in Terminal のフォルダ(そこで始める)。ssh の
	 * root の窓では接続先の tmux に作り、そのマシンのタブで開く(要件108)。作れなかった(tmux が無い・root の外…)ときは Sessions の
	 * パネルに 1 行を出し、タブは作らない(契約10)。root の無い窓では何もしない。
	 */
	async function createSession(launch: TmuxLaunch, folder?: string) {
		if (rootPicker.open || !windowState.root) return;
		// 要件108: 作り始めの root。ssh の root で作っている間に root が替わったら、答えが来てもタブも 1 行も出さない(手元の窓は対象外)。
		const root = windowState.root;
		const machine = sshRootMachine(windowState.root);
		try {
			const created = await invoke<{ id: string; name: string }>('tmux_new_session', { name: '', launch, folder });
			sessionsPanel?.refreshSessions();
			if (machine !== null && windowState.root !== root) return;
			if (machine === null) await openTmuxTab(created.name, false);
			else await openRemoteTmuxTab(machine, created.name, false);
		} catch (err) {
			if (machine !== null && windowState.root !== root) return;
			// 契約10: 作れなかった 1 行は Sessions のパネルに出す(隠していれば出す)。tmux が無いときは、パネルが読み直して
			// 自分の 2 行(tmux-notice)を出すので、同じ文を重ねない(要件111 P6)。
			revealPanel('sessions');
			await tick();
			const msg = err instanceof Error ? err.message : String(err);
			// 要件111 契約19: 接続先に tmux が無い(Rust の答えは REMOTE_TMUX_NOT_INSTALLED_MESSAGE)ときも同じく、パネルの 2 行に任せる。
			if (msg === TMUX_NOT_INSTALLED_MESSAGE || msg === REMOTE_TMUX_NOT_INSTALLED_MESSAGE) {
				sessionsPanel?.refreshSessions();
			} else {
				sessionsPanel?.showNotice(msg);
			}
		}
	}

	// --- Agents の行(要件102・103) -----------------------------------------------------

	/**
	 * 契約7 の 3: Background の行を押した(Rust が `claude agents --json` の id を返した)。この窓で既につないでいればそのタブを表にし、
	 * 無ければ claude-attach のタブを作る(つなぐのはタブが表になったとき=TerminalView)。ほかの窓のタブは Rust が表にした。
	 */
	function openClaudeAttachTab(sessionId: string, name: string) {
		if (rootPicker.open || !windowState.root) return;
		const existing = findClaudeAttachTab(workspace.state, sessionId);
		if (existing !== null) {
			void workspace.activate(existing);
			return;
		}
		workspace.newClaudeAttachTab(sessionId, name);
	}

	/**
	 * 要件103 契約4: Agents の窓で押された行を、この窓で出す(入口はここ 1 つ。イベントで来た行も、新しい窓の起動のときの
	 * 引き渡しもここを通る)。パネルの行を押したときと同じ関数(openAgentRow)で開く。戻れる Dashboard は閉じてから進み
	 * (要件94 契約7 の agents_show_terminal の受け手と同じ)、root の無い窓・履歴の選択画面では何もしない。
	 */
	function openRowFromAgentsWindow(key: string, detachOthers: boolean) {
		if (rootPicker.open && rootPicker.returnable) closeDashboard();
		if (rootPicker.open || !windowState.root) return;
		// 要件110 (h): 押下・Open は detach しない(false)。Agents の窓の Open and Detach Others だけ true。
		void openAgentRow(key, detachOthers, {
			// 要件108 契約12b: ssh の root の窓では Rust が答えたマシンのリモートの tmux のタブで開く。
			onOpenTmux: (session, detachOthers, host) =>
				host ? void openRemoteTmuxTab(host, session, detachOthers) : void openTmuxTab(session, detachOthers),
			onOpenAttach: openClaudeAttachTab,
			onNotice: (text) => void showAgentsNotice(text),
			// 周回4: 行き先の窓が行を持っていない(リポジトリのフォルダの外の worktree など)ときも、黙らずに 1 行を出す
			onNothing: () => void showAgentsNotice(NOT_UNDER_THIS_FOLDER_NOTICE)
		});
	}

	/**
	 * 要件103 契約4 の 3: 開けなかった行の 1 行は Sessions のパネル(要件111)に出す(隠していれば出す)。パネルを出すのはこのときと
	 * 作れなかったときだけ。
	 */
	async function showAgentsNotice(text: string) {
		revealPanel('sessions');
		await tick();
		sessionsPanel?.showNotice(text);
	}

	/**
	 * 要件103 契約4 の 2: Agents の窓の行のために開かれた新しい窓は、起動のときに Rust が預かった行の key を受け取る。
	 * 要件110 (h): 預かった行は `{ key, detachOthers? }`(Open and Detach Others のときだけ detachOthers: true)。
	 */
	async function openPendingAgentRow() {
		const row = await invoke<AgentsOpenRow | null>('agent_root_pending').catch(() => null);
		if (row?.key) openRowFromAgentsWindow(row.key, row.detachOthers === true);
	}

	/** 契約8 の 5: つなげなかった(background のセッションが無くなっていた)claude-attach のタブを空のタブに戻し、1 行で知らせる。 */
	function claudeAttachFailed(tabId: TabId, message: string) {
		workspace.state = resetClaudeAttachTab(workspace.state, tabId);
		tmuxNotices[tabId] = message;
	}

	// --- Web のタブ(要件93) ---------------------------------------------------------
	/** タブの id → WebTabView の実体(検索・URL の欄へのフォーカスの口)。 */
	let webViews = $state<Record<TabId, { openFind: () => Promise<void>; focusUrl: () => void } | null | undefined>>({});

	/** 窓の root のリポジトリ(契約2・3。Rust の web_tab_repository)。null=リポジトリでない・remote が無い・ssh の root。 */
	let webRepository = $state<WebRepository | null>(null);

	/** タブの id → 帯の下の知らせ(push していないブランチを既定のブランチで開いた=契約3 の 5)。 */
	let webNotices = $state<Record<TabId, string>>({});

	/** Web のタブから手元で開いた文書の上の 1 行(契約6 の 3)。その文書が表の間だけ出す。 */
	let localVersionNotice = $state<{ uri: string; text: string } | null>(null);

	/** 窓が最小化されている(契約8 の 1)。 */
	let windowMinimized = $state(false);

	// root が変わったら、そのリポジトリを読み直す(`.git` を Rust が読む=契約3 の 1。git は起こさない)。
	$effect(() => {
		const root = windowState.root;
		let stale = false;
		if (!root) {
			webRepository = null;
		} else {
			void invoke<WebRepository | null>('web_tab_repository', { root })
				.then((repo) => {
					if (!stale) webRepository = repo ?? null;
				})
				.catch(() => {
					if (!stale) webRepository = null;
				});
		}
		return () => {
			stale = true;
		};
	});

	// ツリーの行の Open on Web が押せるか(契約2 の 5)は、右クリックの store が開いた時点の root のリポジトリで決める。
	$effect(() => {
		contextMenu.webRepository = webRepository;
	});

	// Workspace から消えたタブの知らせと実体を忘れる。
	$effect(() => {
		const tabs = workspace.state.tabs;
		untrack(() => {
			for (const id of Object.keys(webNotices)) if (!tabs[id]) delete webNotices[id];
			for (const id of Object.keys(webViews)) if (!tabs[id]) delete webViews[id];
		});
	});

	/**
	 * 子の Web ビューの上に出ているもの(契約8 の 1・2)。kept の snippet の外で決めて渡す(snippet の中では rootPicker を
	 * 見ない=terminal-tabs.page-wiring)。Go to Path の欄は文書の面にだけ出る(Web のタブの面には重ならない)ので、表が
	 * 持ち続けない種類のときだけ数える。トーストは右下の更新の知らせ(UpdateBanner)。
	 */
	const webCover = $derived<WebCover>({
		dashboard: rootPicker.open,
		minimized: windowMinimized,
		contextMenu: contextMenu.open,
		tabMenu: webOverlay.tabMenu,
		goToPath: goToOpen && !keepsMounted(activeTab(workspace.state).content),
		dialog: legacy.ai && (dialog.open || diffViewState.open),
		toast: updateBanner !== null,
		dragging: false
	});

	/** 各 Web のタブの見せる / 隠す(契約8)。 */
	const webVisibility = $derived(webViewVisibility(workspace.state, webCover));

	/**
	 * 新しい Web のタブを今のタブの右隣に開いて表にする(契約2 の 6)。url='' は Open URL…(URL の欄にフォーカス)。
	 * root の無い窓(Dashboard の間)では何もしない。`notice` は帯の下に出す 1 行。
	 */
	function openNewWebTab(url: string, notice: string | null = null): TabId | null {
		if (rootPicker.open) return null;
		const tabId = workspace.newWebTab(url);
		if (notice) webNotices[tabId] = notice;
		return tabId;
	}

	// 要件99 契約1・3: 文書・ターミナル・HTML の表示で押した Git のホストのリンクは、この窓の Web のタブで開く。
	// remote は押したときの root のリポジトリ・開くのは openNewWebTab(root を選ぶ画面の間は開かない)。
	onMount(() => {
		setExternalLinkTarget({
			remoteWebUrl: () => webRepository?.webUrl ?? null,
			openWebTab: (url) => openNewWebTab(url)
		});
		return () => setExternalLinkTarget(null);
	});

	/** File ▸ Open Repository on Web(契約2 の 1): root の remote の最上位のページ。 */
	function openRepositoryOnWeb() {
		if (rootPicker.open || webRepository === null) return;
		openNewWebTab(webRepository.webUrl);
	}

	/** File ▸ Open Repository in Browser(要件131 契約1 の 1): 同じページを既定のブラウザで開く。 */
	function openRepositoryInBrowser() {
		if (rootPicker.open || webRepository === null) return;
		openPageInBrowser(webRepository.webUrl);
	}

	function openPageInBrowser(url: string) {
		openUrl(url).catch((err) => console.warn(`Failed to open ${url} in the browser:`, err));
	}

	/** その文書 / フォルダのページの URL。作れない・root を選ぶ画面の間は null。 */
	async function webPageOf(uri: string, dir: boolean): Promise<WebPageUrl | null> {
		if (rootPicker.open) return null;
		try {
			return await invoke<WebPageUrl | null>('web_tab_page_url', { uri, dir });
		} catch {
			return null;
		}
	}

	/** File ▸ Open File on Web・ツリーの Open on Web(契約2 の 2・5・契約6 の 1): その文書 / フォルダのページ。 */
	async function openOnWeb(uri: string, dir: boolean) {
		const page = await webPageOf(uri, dir);
		if (page !== null) openNewWebTab(page.url, page.notice);
	}

	/**
	 * File ▸ Open File in Browser・ツリーの Open in Browser(要件131 契約1 の 2・3)。既定のブランチに替わった知らせは、出す帯が
	 * 無いので出さない(契約1 の 5)。
	 */
	async function openInBrowser(uri: string, dir: boolean) {
		const page = await webPageOf(uri, dir);
		if (page !== null) openPageInBrowser(page.url);
	}

	/** File の 2 項目: 表のタブの文書のページを `open`(openOnWeb か openInBrowser)で開く。文書でなければ何もしない。 */
	function openFrontFile(open: typeof openOnWeb) {
		const content = activeTab(workspace.state).content;
		if (content.kind === 'document') void open(content.uri, false);
	}

	/**
	 * 操作の帯の Open Local File(契約6 の 2・3): ファイルは新しいタブで手元の今の中身を開き、版が今のブランチと違えば
	 * 文書の上に 1 行出す。フォルダはツリーでそこを表示して選ぶ(Go to Path と同じ実行列)。
	 */
	async function openLocalFromWeb(target: WebLocalFile) {
		if (rootPicker.open) return;
		if (target.isDir) {
			if (target.uri.startsWith('file://')) await runGoTo(target.uri.slice('file://'.length));
			return;
		}
		await openInNewTabFromMenu(target.uri);
		localVersionNotice = target.notice ? { uri: target.uri, text: target.notice } : null;
	}

	// 契約2・7 の 3: File の Web の項目と Find and Replace / Find in Folder の灰色を Rust に知らせる(前面の窓の報告だけが効く)。
	const windowLabel = currentWindowLabel();
	function reportWebMenuState() {
		void announceWebMenuState(webMenuState(workspace.state, rootPicker.open ? null : webRepository, windowLabel));
	}
	$effect(() => {
		reportWebMenuState();
	});

	// 契約9 の 4: ページの始まりに前の子の Web ビューを壊す(本体の reload でも子は残るので、作り直しで数が増えないように)。
	// 窓が前面になったらメニューの報告を出し直し、最小化を追う(契約8 の 1)。
	onMount(() => {
		void resetWebTabsOnce(() => invoke<number>('web_tab_reset_window'));
		const offs: Array<() => void> = [];
		let disposed = false;
		const keep = (off: () => void) => (disposed ? off() : offs.push(off));
		try {
			const win = getCurrentWindow();
			void win
				.onFocusChanged((event) => {
					windowFocused = event.payload;
					if (event.payload) untrack(() => reportWebMenuState());
					// 要件94 契約5: 前面になったら、表のタブのターミナルを Rust に知らせ直す(完了の既読)。
					if (event.payload) untrack(() => announceShownTerminal(workspace.activeTabId, rootPicker.open));
				})
				.then(keep)
				.catch(() => {});
			void win
				.onResized(() => {
					void win
						.isMinimized()
						.then((minimized) => (windowMinimized = minimized))
						.catch(() => {});
				})
				.then(keep)
				.catch(() => {});
		} catch {
			// Outside Tauri: no window events.
		}
		return () => {
			disposed = true;
			for (const off of offs) off();
		};
	});

	/**
	 * Move Tab to New Window(契約17 の 3): 新しい窓を同じ root・その文書で作り(`new_window`)、作れたら元のタブを閉じる。
	 * 新しい窓はディスクから読むので、未保存の編集があれば先に確認する(Cancel なら何もしない)。
	 * Web のタブ(要件93 契約9 の 3)は URL を `webUrl` で渡し、新しい窓がその URL の Web のタブを開く(履歴は運ばない)。
	 */
	async function moveTabToNewWindow(tabId: TabId) {
		if (rootPicker.open) return;
		const plan = planMoveTabToNewWindow(workspace.state, tabId, windowState.root);
		if (plan === null) return;
		// 要件92 第3段b 照合 P3-1(契約12 の 4): 同じ文書の共有のタブがこの窓に残るなら、編集は捨てないので確認しない。
		for (const uri of documentsNeedingConfirmation(workspace.state, [tabId], (u) => windowState.isDirty(u))) {
			if (!(await confirmDiscardDocumentEdits(uri))) return;
		}
		try {
			await invoke('new_window', { path: plan.path, root: plan.root, webUrl: plan.url ?? null, branches: plan.branches ?? false });
		} catch (err) {
			alert(openInNewWindowFailedMessage(err));
			return;
		}
		await workspace.close([tabId]);
	}

	/** タブの右クリックの項目(契約10 の 3・契約7 の 5・契約17 の 3・契約21)。 */
	async function handleTabMenu(item: TabMenuItemId, tabId: TabId) {
		const content = workspace.state.tabs[tabId]?.content;
		const uri = content?.kind === 'document' ? content.uri : null;
		switch (item) {
			case 'close':
				return closeTabsInScope('this', tabId);
			case 'close-others':
				return closeTabsInScope('others', tabId);
			case 'close-to-the-right':
				return closeTabsInScope('to-the-right', tabId);
			case 'close-all':
				return closeTabsInScope('all', tabId);
			case 'move-left':
				return workspace.moveTab(tabId, -1);
			case 'move-right':
				return workspace.moveTab(tabId, 1);
			case 'move-tab-to-new-window':
				return moveTabToNewWindow(tabId);
			// 要件92 第3段a 契約11 の 1・5: そのタブのグループを割る(先にそのタブを表にしてフォーカスする)・別のグループへ移す。
			case 'split-right':
			case 'split-down':
				await workspace.activate(tabId);
				workspace.splitGroup(item === 'split-right' ? 'right' : 'down');
				return;
			case 'move-to-right-group':
				return workspace.moveTabTo(tabId, 'right');
			case 'move-to-below-group':
				return workspace.moveTabTo(tabId, 'below');
			// 要件92 第4段 (ag): そのタブのグループを最大化 ⇄ 戻す(先にそのタブを表にしてフォーカスする)。
			case 'maximize-group':
				await workspace.activate(tabId);
				workspace.toggleMaximize();
				return;
			case 'copy-path':
				if (uri) await navigator.clipboard.writeText(pathForCopy(uri)).catch(() => {});
				return;
			case 'reveal-in-finder':
				if (uri?.startsWith('file://')) await revealItemInDir(pathForReveal(uri)).catch(() => {});
				return;
			default:
				// Move to Group N(左上から数えた N 番目=Command + N と同じ数え方)。
				if (item.startsWith('move-to-group:')) {
					const target = leafOrder(workspace.state.tree)[Number(item.slice('move-to-group:'.length)) - 1];
					if (target !== undefined) await workspace.moveTabToGroup(tabId, target);
				}
				return;
		}
	}

	/** タブのクリック(契約7 の 4)。 */
	function activateTab(tabId: TabId) {
		void workspace.activate(tabId);
	}

	/**
	 * 要件92 第4段: 中央領域に落とした(MainArea の onDrop)。
	 * - タブ → `workspace.dropTab`(別のグループ・端・並べ替え。copy = (ai) Option で複製)
	 * - ツリーの行をターミナルの面に → (ak) そのターミナルにパスを入れる(ファイルもフォルダも。#908 と同じ形)
	 * - ツリーのファイルを文書のグループに → (ah) 開いて `workspace.dropDocument`(端なら割って・リストならその位置・中央なら新しいタブ)。
	 *   フォルダは文書として開かない(何もしない)。開けないものはツリーのクリックと同じに扱う(バイナリは開かない・失敗は知らせる)
	 */
	async function handleDrop(payload: DragPayload, target: GroupDropTarget, copy: boolean) {
		if (rootPicker.open) return;
		if (payload.kind === 'tab') {
			await workspace.dropTab(payload.tabId, target, copy);
			return;
		}
		if (payload.kind !== 'tree') return;
		const terminalId = terminalTargetOf(workspace.state, target, payload.uri);
		if (terminalId !== null) {
			await workspace.focusGroup(target.groupId);
			terminalViews[terminalId]?.insertDroppedPaths(treeDropPaths([payload.uri]));
			return;
		}
		if (payload.entryKind !== 'file' || detectFileType(payload.uri) === 'binary') return;
		let doc;
		try {
			doc = await openForDisplay(payload.uri);
		} catch (err) {
			// 要件#71 契約2: 知らせて、表示中の文書は前のまま。
			alert(openFileFailedMessage(err));
			return;
		}
		workspace.dropDocument(doc, target);
	}

	/**
	 * Issue #926: Web のタブのページの中(子の Web ビュー)が押された。HTML の枠の focusFrom と同じく、そのタブのある
	 * グループへフォーカスを移す(フォーカス中のグループなら何もしない)。
	 */
	function focusFromWebPage(tabId: TabId) {
		const groupId = groupToFocusOnPointerDown(workspace.state, tabId);
		if (groupId !== null) void workspace.focusGroup(groupId);
	}

	/** 要件92 第4段 (ag): リストの空いたところのダブルクリック。そのグループへフォーカスしてから最大化 ⇄ 戻す。 */
	async function toggleMaximizeGroup(groupId: GroupId) {
		if (rootPicker.open) return;
		if (groupId !== workspace.state.focused) await workspace.focusGroup(groupId);
		workspace.toggleMaximize();
	}

	// File ▸ New Tab の購読。購読の解除があるので await を挟まない専用の onMount に分けている。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void registerNewTabListener({ onNewTab: () => openNewEmptyTab() }).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// File ▸ Close Tab・Window ▸ Show Previous / Next Tab・Move Tab to New Window(契約21)。Rust は前面の窓へ送るだけ。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void Promise.all([
			listen(MENU_CLOSE_TAB_EVENT, () => closeTabFromMenu()),
			listen(MENU_PREVIOUS_TAB_EVENT, () => {
				if (!rootPicker.open) void workspace.previousTab();
			}),
			listen(MENU_NEXT_TAB_EVENT, () => {
				if (!rootPicker.open) void workspace.nextTab();
			}),
			listen(MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT, () => void moveTabToNewWindow(workspace.activeTabId)),
			// 要件111 契約7: File ▸ New Session… は Sessions のパネルの種類のメニューを開く。
			listen(MENU_NEW_SESSION_EVENT, () => void openNewSessionMenu()),
			// 要件98 契約11: File ▸ SSH Machines… は前面の窓に Machines のシートを開く(Dashboard の Add SSH Machine… と同じ)。
			listen(MENU_SSH_MACHINES_EVENT, () => openMachinesSheet()),
			// 契約6 の 1: ほかの窓のクリックで、この窓のそのタブを表にする(Rust が窓を前に出した後に届く)。
			// 要件98 契約7: Dashboard の下のタブは見えないので、Dashboard が開いていれば閉じてからタブを表にする(Dashboard の tmux の行から来たときも)。
			listen<{ terminalId: number }>(TMUX_REVEAL_TAB_EVENT, (event) => {
				const tab = tabOfTerminal(terminalSessions, event.payload.terminalId);
				if (!tab) return;
				if (rootPicker.open) closeDashboard();
				void workspace.activate(tab);
			}),
			// 契約14 の 5: セッションの名前が変わった(どの窓で変えても・この窓も Rust が知らせる)。タブの session だけを付け替え、
			// PTY はそのまま(TerminalView は初めて表になったときの 1 回だけ attach する)。
			listen<TmuxSessionRenamed>(TMUX_SESSION_RENAMED_EVENT, (event) => {
				workspace.state = renameTmuxTabs(workspace.state, event.payload.from, event.payload.to);
			}),
			// 要件98: SSH のマシンのセッションの名前が変わった(Rust が一覧の ID で気づく)。そのマシンのタブだけを付け替える。
			listen<TmuxRemoteSessionRenamed>(TMUX_REMOTE_SESSION_RENAMED_EVENT, (event) => {
				workspace.state = renameRemoteTmuxTabs(
					workspace.state,
					event.payload.host,
					event.payload.from,
					event.payload.to
				);
			}),
			// 要件134 契約7: 1 つのマシンの、選んでいるペインが Background のセッション(読めたときだけ届く)。
			listen<unknown>(BACKGROUND_TABS_EVENT, (event) => {
				backgroundSessions = withBackgroundSessions(backgroundSessions, event.payload);
			}),
			listen(MENU_OPEN_URL_EVENT, () => openNewWebTab('')),
			listen(MENU_OPEN_REPOSITORY_ON_WEB_EVENT, () => openRepositoryOnWeb()),
			listen(MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT, () => openRepositoryInBrowser()),
			listen(MENU_OPEN_FILE_ON_WEB_EVENT, () => openFrontFile(openOnWeb)),
			listen(MENU_OPEN_FILE_IN_BROWSER_EVENT, () => openFrontFile(openInBrowser)),
			// 要件92 第3段a 契約11・21: View ▸ Split Right / Split Down(Dashboard の間は何もしない)。
			listen(MENU_SPLIT_RIGHT_EVENT, () => {
				if (!rootPicker.open) workspace.splitGroup('right');
			}),
			listen(MENU_SPLIT_DOWN_EVENT, () => {
				if (!rootPicker.open) workspace.splitGroup('down');
			}),
			// Window ▸ Focus Group N(Command + 1〜9)と、隣のグループへ(Option + Command + 矢印)。
			listen<number>(MENU_FOCUS_GROUP_EVENT, (e) => {
				if (!rootPicker.open) void workspace.focusGroupAt(e.payload);
			}),
			listen<NeighborDirection>(MENU_FOCUS_GROUP_DIRECTION_EVENT, (e) => {
				if (!rootPicker.open) void workspace.focusNeighbor(e.payload);
			}),
			// 要件92 第4段 (af)(ag): View ▸ Maximize Group(Shift + Command + Return)。Dashboard の間は何もしない。
			listen(MENU_MAXIMIZE_GROUP_EVENT, () => {
				if (!rootPicker.open) workspace.toggleMaximize();
			}),
			// 要件96 契約1 の 1: View ▸ Branches。
			listen(MENU_BRANCHES_EVENT, () => openBranchesTab()),
			listen(MENU_KEYBOARD_SHORTCUTS_EVENT, () => openKeyboardShortcuts()),
			// 要件96 契約6 の 3: Install の終了の関門。この窓の保存していない文書を聞き、答えと控えを Rust へ返す。
			listen<{ attempt: string }>(BRANCHES_INSTALL_GATE_EVENT, (e) => void answerInstallGateOfWindow(e.payload.attempt))
		]).then((offs) => {
			const off = () => offs.forEach((f) => f());
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// 契約7 の 4: Control + Tab / Control + Shift + Tab(同じグループの次 / 前)。メニューの鍵は Shift + Command + [ / ]。
	onMount(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			const previous = isShortcut(event, 'tabs.previous');
			if (!previous && !isShortcut(event, 'tabs.next')) return;
			if (rootPicker.open) return;
			event.preventDefault();
			if (previous) void workspace.previousTab();
			else void workspace.nextTab();
		};
		document.addEventListener('keydown', onKeyDown, true);
		return () => document.removeEventListener('keydown', onKeyDown, true);
	});

	// Issue #911・契約21 段 3: Option + Command + 矢印(隣のグループ)を webview の keydown でも受ける。本物のキーでは
	// メニューの accelerator に届かないことがあった。ここで preventDefault するのでメニューとは二重に動かない。
	onMount(() => {
		return installFocusNeighborKey({
			focusNeighbor: (dir) => void workspace.focusNeighbor(dir),
			blocked: () => rootPicker.open
		});
	});

	// --- タブごとの表示の状態(契約14) ----------------------------------------------
	// 描く面は今のタブの 1 つなので、離れる直前に DOM から控え(スクロール・検索の語・Raw Source・再生位置・倍率)、
	// 戻って中身が描けたら当て直す。表でないあいだの動画・音声は面ごと外れるので止まり、戻っても自動では再生しない
	// (契約14 の 2)。未保存の編集は store が下書きに残し、面が置き直されたらここで面へ戻す。

	/** 画像の Fit / Actual Size と SVG の表示(ImageViewer と bind)・3D のカメラ(ModelViewer と bind)。今のタブの分。 */
	let imageSizeMode = $state<ImageSizeMode>(DEFAULT_SIZE_MODE);
	let imageSvgViewMode = $state<SvgViewMode>(DEFAULT_SVG_VIEW_MODE);
	// three.js のカメラは動かすたびに差し替わる値なので、深い追跡はしない(参照で外からの値を見分ける=ModelViewer)。
	let modelCamera = $state.raw<CameraState | null>(null);

	// 別の文書へ移ったら 3D のカメラの控えは初期に戻す(前の文書のカメラを次のモデルへ持ち越さない)。タブへ戻ったときの
	// 当て直し(restoreTabView)は、描けた後にこれより後で入れる。
	$effect(() => {
		void displayedDocUri;
		untrack(() => {
			modelCamera = null;
		});
	});

	/** そのタブの中身の枠(MainArea のタブの枠。要件92 第3段a=グループごとに表のタブの枠がある)。 */
	function panelOf(tabId: TabId): HTMLElement | null {
		return document.querySelector<HTMLElement>(`.main-area .tab-panel[data-tab-id="${tabId}"]`);
	}

	/** 離れる直前の控え(store が呼ぶ)。Dashboard の間は文書の面が DOM に無いので、openDashboard が取った控えを残す(要件130)。 */
	function rememberTabView(tabId: TabId) {
		if (rootPicker.open) return;
		const panel = panelOf(tabId);
		const scroller = panel?.querySelector<HTMLElement>('article.viewer') ?? null;
		const media = panel?.querySelector<HTMLMediaElement>('video, audio') ?? null;
		const findInput = panel?.querySelector<HTMLInputElement>('[data-testid="find-input"]') ?? null;
		const face = windowState.fileEditor;
		const paneView = {
			scrollTop: scroller?.scrollTop ?? 0,
			findOpen: findInput !== null,
			findQuery: findInput?.value ?? '',
			playbackPosition: media?.currentTime ?? 0,
			playing: media !== null && !media.paused
		};
		// 要件92 第4段 照合 P2-1: 最大化に入る直前はフォーカス中でないタブも控える。倍率・Fit・SVG・カメラ・Raw Source はページが
		// 持つフォーカス中のタブの値なので、今のタブのときだけ控える(他のタブの控えを上書きしない)。
		if (tabId !== workspace.activeTabId) {
			workspace.rememberView(tabId, paneView);
			return;
		}
		workspace.rememberView(tabId, {
			...paneView,
			rawSource: face !== null && 'raw' in face ? Boolean((face as { raw?: boolean }).raw) : false,
			zoom: zoomLevel,
			imageFit: imageSizeMode,
			svgSource: imageSvgViewMode === 'source',
			camera: modelCamera
		});
	}

	onMount(() => {
		workspace.setLeaveHandler(rememberTabView);
		return () => workspace.setLeaveHandler(null);
	});

	/**
	 * 要件92 第4段 照合 P2-1(契約14 の 1): 最大化が解けたら、隠れていた(display: none でスクロール位置を捨てられた)グループの表の
	 * 文書に、入る直前の控えの scrollTop だけを当て直す(倍率・Raw Source・検索・再生位置は面に残っている)。再表示の後に当てる。
	 */
	async function restoreHiddenTabViews(tabIds: TabId[]) {
		await tick();
		restoreScrollTops(tabIds, workspace.views);
	}

	onMount(() => {
		workspace.setRestoreHandler(restoreHiddenTabViews);
		return () => workspace.setRestoreHandler(null);
	});

	/**
	 * 当て直しを待っている今のタブ(切り替えた直後だけ)。`shown`=そのタブは別のグループで表のまま描かれていた(フォーカスが
	 * グループを移っただけ=要件92 第3段a)。そのときは中身(スクロール・検索・Raw Source・再生位置)はその pane に残っているので、
	 * ページが持つ値(倍率・画像の Fit・SVG・3D のカメラ)だけ当て直す。
	 */
	let pendingTabRestore = $state<{ id: TabId; shown: boolean } | null>(null);
	let previousActiveTab: TabId | null = null;
	/** 前に見た今のタブの所属グループ(=フォーカス中のグループ)。 */
	let previousActiveGroup: GroupId | null = null;
	/** 前の Workspace で表だったタブと、その所属グループ(全部のグループ)。 */
	let previousShownTabs = new Map<TabId, GroupId>();
	/** 前の Workspace の全部のタブの所属グループ(要件92 第3段b: 持ち続ける中身は同じグループにいる限り DOM が残る)。 */
	let previousTabGroups = new Map<TabId, GroupId>();

	// 今のタブが変わったら(クリック・Previous / Next・閉じた後・新しいタブ・グループのフォーカス)、または今のタブが別のグループへ
	// 移ったら(Move to …=枠が作り直される・照合 P3-5)、倍率を戻し、中身が描けたら残りを当て直す。
	$effect(() => {
		const id = workspace.activeTabId;
		const group = workspace.state.focused;
		const groups = workspace.state.groups;
		untrack(() => {
			const shownBefore = previousShownTabs;
			const groupsBefore = previousTabGroups;
			previousShownTabs = new Map(Object.values(groups).map((g) => [g.active, g.id]));
			previousTabGroups = new Map(Object.values(groups).flatMap((g) => g.tabs.map((t) => [t, g.id] as [TabId, GroupId])));
			if (previousActiveTab === id && previousActiveGroup === group) return;
			const first = previousActiveTab === null;
			previousActiveTab = id;
			previousActiveGroup = group;
			if (first) return;
			const view = workspace.views[id];
			zoomLevel = view ? view.zoom : loadZoom();
			// 同じグループで表のまま描かれていたタブと、同じグループで表でないまま描いたまま残っていたタブ(第3段b=文書は
			// keepsMounted)は、中身(スクロール・検索・Raw Source・再生位置)がその pane に残っている。別のグループへ移ったタブの
			// 枠は作り直しなので全部当て直す。
			const content = workspace.state.tabs[id]?.content;
			const kept = content !== undefined && keepsMounted(content) && groupsBefore.get(id) === group;
			pendingTabRestore = view ? { id, shown: shownBefore.get(id) === group || kept } : null;
		});
	});

	$effect(() => {
		const pending = pendingTabRestore;
		if (pending === null) return;
		const id = pending.id;
		const doc = windowState.currentDocument;
		const rendered = windowState.renderedUri;
		untrack(() => {
			if (workspace.activeTabId !== id) {
				pendingTabRestore = null;
				return;
			}
			if (!doc || rendered !== doc.uri) return;
			pendingTabRestore = null;
			const view = viewOf(workspace.views, id);
			void tick().then(() => restoreTabView(id, doc.uri, view, pending.shown));
		});
	});

	/** 控えた表示を当て直す(中身が描けた後)。 */
	async function restoreTabView(tabId: TabId, uri: string, view: ReturnType<typeof viewOf>, shown = false) {
		if (workspace.activeTabId !== tabId || windowState.currentDocument?.uri !== uri) return;
		if (shown) {
			imageSizeMode = view.imageFit;
			imageSvgViewMode = view.svgSource ? 'source' : 'image';
			if (view.camera) modelCamera = view.camera;
			// 要件92 第3段b 照合 P2-1: 描いたまま残していたタブでも、hidden(display: none)の間に WebKit がスクロールの位置を
			// 0 に戻すので、スクロールだけは当て直す(Raw Source・検索・再生位置は面に残っているので当てない)。
			await tick();
			const scroller = panelOf(tabId)?.querySelector<HTMLElement>('article.viewer');
			if (scroller && view.scrollTop > 0) scroller.scrollTop = view.scrollTop;
			return;
		}
		const face = windowState.fileEditor as (typeof windowState.fileEditor & { raw?: boolean; toggleRaw?: () => void }) | null;
		if (view.rawSource && face && face.uri === uri && face.raw === false) face.toggleRaw?.();
		if (view.findOpen) pendingFolderFind = { uri, query: view.findQuery, index: 0 };
		// 画像と 3D は bind で入れる(描かれた後なので、ビューアの「別のファイルで既定へ戻す」より後に当たる)。
		imageSizeMode = view.imageFit;
		imageSvgViewMode = view.svgSource ? 'source' : 'image';
		if (view.camera) modelCamera = view.camera;
		await tick();
		const panel = panelOf(tabId);
		const scroller = panel?.querySelector<HTMLElement>('article.viewer');
		if (scroller && view.scrollTop > 0) scroller.scrollTop = view.scrollTop;
		const media = panel?.querySelector<HTMLMediaElement>('video, audio');
		if (media && view.playbackPosition > 0) {
			const seek = () => {
				media.currentTime = view.playbackPosition;
			};
			if (media.readyState >= 1) seek();
			else media.addEventListener('loadedmetadata', seek, { once: true });
		}
	}

	// 表のタブへ戻って面が置き直されたら、残した未保存の編集を面へ戻す(基準の版は残したときのまま=保存の照合が効く)。
	$effect(() => {
		const face = windowState.fileEditor;
		if (!face) return;
		untrack(() => {
			// 戻せない面(読み取り専用・取引の口が無い)では下書きを取らずに残す(黙って捨てない)。
			if (!Object.hasOwn(windowState.drafts, face.uri) || !face.applyMerge || face.readOnly) return;
			const draft = windowState.takeDraft(face.uri);
			if (!draft) return;
			// 面が dirty なら、面は作り直されずに生きていて、下書きと同じか下書きより新しい編集を持つ(グループのフォーカスを移した後の
			// pane など=照合 P1-2 (b))。古い下書きで上書きせず、取って捨てる(消えた印だけ戻す)。
			if (!face.dirty && (face.text() !== draft.text || face.baseText?.() !== draft.base)) {
				face.applyMerge(draft.text, draft.base);
			}
			if (draft.externalRemoved) windowState.externalRemoved = true;
		});
	});

	// 窓の状態に直接入った文書(File ▸ Open…・Go to Path・Dashboard・Save As…・HTML のリンク・起動時・外の変更の反映)を
	// 今のタブに合わせる。タブの操作(workspace.openDocument・切り替え)から来たものは、今のタブと同じなので何もしない。
	$effect(() => {
		const doc = windowState.currentDocument;
		if (!doc) return;
		untrack(() => workspace.adopt(doc));
	});

	// AC-92-19: タブの URI の集合が変わるたびに Rust へ(窓の文書セッション=監視をその集合に合わせる)。
	let retainedUris = '';
	$effect(() => {
		// 起動の復元が片付くまでは送らない(reload の直後に、まだ開き直していない集合で監視を外さない)。
		if (!startupSettled) return;
		const uris = documentUris(workspace.state);
		const key = JSON.stringify(uris);
		if (key === retainedUris) return;
		retainedUris = key;
		invoke('retain_documents', { uris }).catch((err) => console.warn('[tabs] retain_documents failed:', err));
	});

	onMount(async () => {
		// Populate the feature-flag store from the shared get_build_info()
		// cache (single IPC). Fire-and-forget — fail-safe defaults hold
		// until it resolves (feature-flags.md §3.5). Only `--marks` /
		// `--changed` below wait for it (要件#84).
		const flagsReady = featureFlags.init();

		// Single round-trip: get root_uri + entries + initial document URI.
		// 要件#71 追補b(1)(backlog 278): root そのものを開けない(消えた・ssh に届かない)と
		// init_window は失敗する。そのまま投げると onMount が止まって真っ白な窓になるので、
		// 失敗は履歴選択画面の注記(`Could not open the folder: <理由>`)にして、下の購読の
		// 登録と起動の完了まで進める。
		const windowInit = await initWindowOrPicker({
			initWindow: () => invoke<InitWindowResponse>('init_window')
		});
		// 要件#71 追補a(1): 最初の文書が開けなかったときの文言(alert は購読の登録のあとに出す)。
		// reload の復元で文書を開き直せなかったときもここに控える(要件#10 追補a)。
		// コールバックの中で代入するので、型を null に絞らせない。
		let startupOpenFailure = null as string | null;
		// 要件96 契約6 の 5: 入れた版の名前(か、入れられなかったこと)を起動の完了のあとに 1 回知らせる。
		let startupInstallNotice = null as string | null;

		if (windowInit.kind === 'failed') {
			// 履歴から開けなかったときと同じ注記で履歴選択画面を出す。選べば set_root で
			// 本体へ移る(applyRoot が画面を閉じる)。
			rootPicker = {
				open: true,
				returnable: false,
				error: windowInit.message
			};
			// 要件#71 追補c(1)(backlog 290): init_window の version が無いので、選び直したあとの
			// 空の状態の画面の版番号は get_build_info から入れる(失敗しても '' =従来どおり)。
			windowState.version = await versionAfterFailedInit(getBuildInfo);
			// Issue #1001(要件98 試用 7): 起動時引数の root を開けなくても(オフラインの ssh の root など)、reload の前の
			// タブの集合(要件92 契約19)は戻す。この窓は履歴の選択画面を出す。スナップショット(要件10)は今までどおり触らない。
			// 表のタブの文書はここでは開かない(showActive を呼ばない=root の無い窓で開けない文書の知らせを出さない。要件10 追補a)。
			// root を開いて Dashboard が閉じたときに開く(frontTabPending → settleRestoredFrontTab)。
			if (loadSnapshot()) frontTabPending = restoreWorkspace();
		} else {
			// 起動時の初期値なので root 切替(windowState.applyRoot)ではない —
			// 展開状態はまだ空で、捨てるものが無い。
			const init = windowInit.init;
			// 要件129 契約1 の 3: マシンに結びついた窓の Dashboard は `on <host>` とリモートの Select Folder…。
			dashboardMachine = init.dashboard_machine ?? null;
			windowState.root = init.root_uri;
			windowState.entries = init.entries;
			windowState.version = init.version;
			// 要件#84 契約5: マーク一覧は今の AI 連携(配布版では CLI が --marks / --changed を
			// 断るので来ないが、ここでも閉じる)。起動時の 1 回きりの指示なので、頼まれたときだけ
			// フラグが届くのを待ってから見る(開発版で取りこぼさない)。
			if (!legacy.ai && (init.show_marks || init.show_changed)) await flagsReady.catch(() => {});
			if (legacy.ai && init.show_marks) revealPanel('marks');
			if (legacy.ai && init.show_changed) {
				revealPanel('marks');
				markFilter = 'drift';
			}

			// 要件#10: reload 前のスナップショットがあれば、起動時引数より優先して復元する
			// (`$lib/reload-state`)。init_window は version などのために常に呼ぶので、
			// 復元時は root の list が1回重複するだけ(docs/reload-state.md §4)。
			// 追補a(Issue #382): 文書を開き直せなかったら、起動時の最初の文書と同じく文言を
			// 控えるだけにし、購読をすべて登録したあと(onMount の末尾)で知らせる。復元の経路では
			// openInitialDocument を呼ばないので、同じ変数を使っても知らせは 1 回きり。
			// 要件96 契約6 の 5: 入れ替えの後の起動なら、Rust の控えを sessionStorage に入れてから今までの復元に流す。
			// Move Tab to New Window で運ばれたブランチのツリーのタブ(契約1 の 2)もここで開く。
			const startup = await invoke<{
				restore: unknown;
				installedBuild: string | null;
				openTab: boolean;
				notice: string | null;
			}>('branches_startup').catch(() => null);
			if (startup) {
				stageInstallRestore(sessionStorage, startup.restore);
				if (startup.installedBuild) startupInstallNotice = `Installed ${startup.installedBuild}.`;
				if (startup.notice) startupInstallNotice = startup.notice;
				if (startup.openTab) workspace.openBranchesTab();
			}

			const snapshot = loadSnapshot();
			const restored = snapshot
				? await restoreSnapshot<RootPayload, DocumentPayload>(snapshot, {
						onOpenFailed: (message) => {
							startupOpenFailure = message;
						}
					})
				: null;

			if (snapshot && restored?.ok) {
				// root と文書は restoreSnapshot が backend に反映済み。ここでは画面へ移すだけ。
				windowState.applyRoot(restored.root.root_uri, restored.root.entries, false);
				// 要件92 契約19: タブの集合(別のキー vellis.workspace)を先に戻し、今のタブの文書(=要件10 の docUri)を入れる。
				// 壊れた・無い保存値は既定(空のタブ 1 つ)のまま。表でないタブの文書は表にしたときに開き直す。
				restoreWorkspace();
				// 文書なしで保存された窓(docUri が null)だけ、戻したタブの集合の表のタブの文書を開く。
				// docUri があって開き直せなかったとき(restored.document が null)は showActive を呼ばない:
				// 呼ぶと同じ URI をもう一度 open_document して失敗し、2 回目の知らせになる
				// (要件#10 追補a 契約1「知らせは 1 回」。知らせは onOpenFailed 経由の 1 回だけ)。
				if (restored.document) windowState.setDocument(restored.document);
				else if (snapshot.docUri === null) void workspace.showActive();
				// 展開は applyRoot の後に渡す(applyRoot は root 切替として展開を捨てるため)。
				// 各ディレクトリの子は ExplorerItem が list_dir で読み直す。
				windowState.setExpandedDirs(snapshot.expandedDirs);
			} else {
				// スナップショットが無い・復元できなかった → 従来どおり起動時引数に従う。
				// Issue #1001(要件98 試用 7): root を戻せなくても(オフラインの ssh の root など)、履歴の選択画面(Dashboard)を
				// 出す窓では、タブの集合(要件92 契約19)を戻す。root と文書は上のとおり起動時引数へ(要件10)。
				// 出さない窓(起動時引数の root や文書がある窓)では戻さない — 戻すと、下の起動時の文書が戻したタブを置き換え、
				// 表の文書のタブが空になる。表のタブの文書はここでは開かない(showActive を呼ばない=開けない文書の知らせを
				// 重ねない。要件10 追補a)。root を開いて Dashboard が閉じたときに開く(frontTabPending → settleRestoredFrontTab)。
				const tabsRestored =
					snapshot && shouldShowRootPicker(init.needs_root_selection, snapshot, false) ? restoreWorkspace() : false;
				frontTabPending = tabsRestored;
				// 復元に失敗したスナップショットは、タブの集合を戻さなかったときだけ捨てる(持ち回っても次の reload でまた同じ
				// 失敗をするだけ)。戻したとき(Issue #1001 の 2 回目のレビュー A)は残す: Dashboard の間は保存しないので、消すと
				// オフラインのまま 2 回目の reload で loadSnapshot() が null になり、タブの集合を戻せず空のタブ 1 つで始まる
				// (root を選び直すと保存の effect がその空の集合で vellis.workspace を上書きする)。残せば次の reload で
				// root の復元をもう一度試す(マシンが戻っていれば元の root で開く)。
				if (snapshot && !tabsRestored) clearSnapshot();

				// If there is an initial document, open it (Main starts watch implicitly).
				// ラスタ画像(要件#16 ⑦)だけは読まずに開く — CLI の `vellis photo.png` と
				// ツリーの Shift+クリック(新しいウインドウ)もこの経路を通る。
				// 要件#71 契約5: 開けなくても先へ進む(下の購読の登録と起動の完了まで行く=
				// 窓はツリーを見せたまま生きている)。追補a(1): alert は閉じるまで JS を止めるので
				// ここでは文言を控えるだけにし、購読をすべて登録したあと(onMount の末尾)で出す
				// — 先に出すと、その間に届いたフォルダの変更を購読が無くて取りこぼす。
				await openInitialDocument(init.initial_path, {
					open: openForDisplay,
					setDocument: (doc) => windowState.setDocument(doc),
					onOpenFailed: (message) => {
						startupOpenFailure = message;
					}
				});

				// 要件#34: 複製で生まれた窓は、複製元の展開ディレクトリを引き継いで開く。
				// root と初期文書の後に渡すのは reload の復元と同じ順序 — 各ディレクトリの
				// 子は ExplorerItem が list_dir で読み直す。複製以外の経路では空。
				if (init.expanded_dirs.length > 0) windowState.setExpandedDirs(init.expanded_dirs);

				// 要件93 契約9 の 3: Move Tab to New Window で運ばれた URL の Web のタブを開く(空のタブを置き換える)。
				// reload の復元のときはタブの集合から戻るので、タブの集合を戻さなかったときだけ開く。
				if (init.web_url && !tabsRestored) workspace.newWebTab(init.web_url);
			}

			// No CLI path or root was provided — show the history picker (要件#4).
			// Until something is chosen the cwd fallback root from init_window stays
			// behind the screen. 復元できたときは出さない(要件#10)。
			if (shouldShowRootPicker(init.needs_root_selection, snapshot, restored?.ok === true)) {
				rootPicker = {
					open: true,
					returnable: false,
					error: null
				};
			}
		}

		// ここから先の状態変更をスナップショットに残す。
		startupSettled = true;
		// 要件103 契約4 の 2: root とタブの復元が済んだ後に、Agents の窓から預かった行を出す(新しい窓だけ。1 回)。
		void openPendingAgentRow();

		// Root change event -- only fired from external IPC (vellis -r), once this
		// window has confirmed the switch (要件#48 追補m — `registerRootSwitchRequestListener`).
		// Explorer's set_root uses command return value instead (no event).
		await listen<RootPayload>('root_changed', (e) => {
			windowState.applyRoot(e.payload.root_uri, e.payload.entries, e.payload.document_retained);
		});

		// File content change event (DocumentCoordinator sends content).
		// Rebind is driven by the `currentDocument` $effect above —
		// setDocument updates it and the effect handles the rest.
		// 要件#48 契約⑥: 差し替えるかどうかは `applyFileChanged` が決める。
		// 自分の保存が返ってきただけのエコーは捨て(編集中の DOM を再レンダーで
		// 壊さない)、編集中の変更と食い違う外部変更は文書を動かさずに脇へ置く
		// (Viewer が衝突表示を出す)。それ以外は従来どおり差し替わる。
		await listen<FileChangedPayload>('file_changed', (e) => {
			if (e.payload.uri === windowState.currentDocument?.uri) {
				// 要件#80 契約 11: 当たった外部変更を数える(読み直しの最中なら、その結果は当てない)。
				if (windowState.applyFileChanged(e.payload) === 'apply') documentChangeStamp += 1;
			} else {
				// 要件92 AC-92-19: Rust は窓のタブの URI の集合を監視する。表でないタブの文書は覚えた中身と下書きへ。
				workspace.applyBackgroundFileChanged(e.payload);
			}
		});

		// 要件#22: 表示中のラスタ画像・3D モデル(要件#23)がディスク上で変わった。
		// 中身は届かないので表示版数を進め、asset URI を版数付きに変えて取り直させる
		// (画像は `<img src>`・モデルは ModelViewer の fetch)。版数は URI とセットで
		// 持つ — 別のファイルへ移れば版数0の素の URI に戻る。
		await listen<BinaryFileChangedPayload>('binary_file_changed', (e) => {
			if (e.payload.uri !== windowState.currentDocument?.uri) return;
			// 要件#80 契約 11: 読み直しの最中なら、その結果で版数を重ねて進めない。
			documentChangeStamp += 1;
			bumpBinaryVersion(e.payload.uri);
		});

		// File removed event(ラスタ画像も同じ経路で表示が閉じる=要件#22 ②)。
		// 要件#48 追補g: 閉じるかどうかは `applyFileRemoved` が決める。表示中の文書で
		// dirty なら閉じずに帯で知らせ、そうでなければ従来どおり閉じる。
		await listen<FileRemovedPayload>('file_removed', (e) => {
			if (windowState.applyFileRemoved(e.payload.uri) === 'ignore') workspace.applyBackgroundFileRemoved(e.payload.uri);
		});

		// Directory listing change event (for Explorer refresh, issue #18).
		// root 直下と展開中サブディレクトリ(要件#18)の両方がここに届く —
		// どちらの一覧かの判定とツリーへの当て方は `$lib/tree-refresh`。
		// 消えたディレクトリの監視解除は ExplorerItem の後始末が担う
		// (ノードが消える=展開の effect が畳まれる)。
		await listen<DirectoryChangedPayload>('directory_changed', (e) => {
			windowState.applyDirectoryEvent(e.payload.root_uri, e.payload.entries);
		});

		// `vellis --marks` / `vellis --changed` from a second invocation
		// while an instance is already running.  The IPC handler emits
		// this to the active window with `{ filter_drift }` set
		// (`docs/ai-collab.md` §9.1).
		await listen<{ filter_drift: boolean } | undefined>('show_marks', (e) => {
			// 要件#84 契約5: Rust の handle_show_marks も送らないが、ここでも閉じる(二重)。
			if (!legacy.ai) return;
			revealPanel('marks');
			markFilter = e.payload?.filter_drift ? 'drift' : 'all';
		});

		// 要件#14: 新版の告知。Rust 側のポーラーが全ウインドウへ emit するので、
		// この窓は届いたものをそのまま出すだけ(判定は Rust の update_check)。
		// 検知できなかった場合(オフライン・失敗)は何も届かない=何も出ない。
		await listen<UpdateAvailablePayload>('update_available', (e) => {
			updateBanner = e.payload;
		});

		// 要件#14 追補b: event は貯まらないので、確かめた後に開いた窓には上の全窓への emit が
		// 届いていない。購読を登録し終えたここで Rust に知らせ、覚えている新版があればこの窓
		// だけへ送り直してもらう(listen より前に知らせると、答えが届いても受け手が無い)。
		// 全窓への emit と両方受けても、バナーは payload を入れ直すだけで 1 枚のまま。
		const bannerWindow = getCurrentWindow();
		await bannerWindow.emit(UPDATE_BANNER_READY_EVENT, bannerWindow.label);

		// 要件#71 追補a(1)(backlog 276): 起動時に開けなかったことは、購読をすべて登録して
		// 起動の完了を立てたあとに知らせる(文言は契約5 の `Could not open the file: …`)。
		// reload の復元で文書を開き直せなかったときも同じ 1 か所で知らせる(要件#10 追補a)。
		if (startupOpenFailure !== null) alert(startupOpenFailure);
		if (startupInstallNotice !== null) alert(startupInstallNotice);
	});

	// The render the effect below started last (awaited before printing, 判断 (p)).
	let pendingRender: Promise<void> = Promise.resolve();

	// 要件#88: この窓の HTML の表示のリンクを使えるようにするトークン。ページの読み込みごとに
	// 1 回だけ作り、この窓の srcdoc はすべてこれで作る(ズームで作り直しても通知と照合が合う)。
	// 文書はスクリプトを動かせず自分の srcdoc を読めないので、トークンを知り得ない。
	const htmlLinks = { token: createLinkToken() };

	// Build the viewer body whenever the active document changes.
	// `renderForDisplay` dispatches on file type (要件#2): Markdown goes
	// through the unified pipeline, text files are shown verbatim as plain
	// text (index = null), HTML files come back as an iframe body instead
	// (srcdoc, 要件#8). The Viewer is a passive presenter; the rendered
	// html and SourceIndex live in window state so that copy / annotation
	// features can read them without re-rendering. Stale results are dropped
	// inside `setRenderResult` (rendering-engine.md §3.1).
	$effect(() => {
		const doc = windowState.currentDocument;
		if (!doc) return;
		const uri = doc.uri;
		const content = doc.content;
		// 要件#36 ⑥: HTML のズームは srcdoc に焼き込むしかない(sandbox の
		// 不透明オリジンには外から style を差せない)ので、倍率が変われば作り直す。
		// 他の型はここで倍率を読まない = 拡大縮小しても再レンダーは走らない。
		const type = detectFileType(uri);
		const zoom = type === 'html' ? zoomLevel : undefined;
		// 要件#56 契約 3: only Markdown fences and code files are coloured by Shiki, so
		// only they re-render when the code theme changes (an HTML preview would
		// otherwise rebuild its srcdoc for nothing).
		const code = type === 'markdown' || type === 'text' ? codeTheme : undefined;
		pendingRender = renderForDisplay(uri, content, zoom, code, htmlLinks).then((result) => {
			windowState.setRenderResult(uri, result);
		});
	});

	// --- HTML の表示の中のリンク(要件#88) ------------------------------------
	// クリックすると iframe は専用の URL へ行こうとし、Rust が断って(プレビューはそのまま)
	// この窓だけに `html_link_clicked` を送る。することは `decideHtmlLink` が決める:
	// 外部の URL は確かめずに OS へ(決定③)・ローカルのファイルは Explorer のファイルの行の
	// クリックと同じ経路で今のタブに開く(決定①②)。開けなければ要件#71 と同じ alert で、
	// 表示中の文書は前のまま。
	async function handleHtmlLinkClicked(url: string) {
		const doc = windowState.currentDocument;
		// HTML の表示を出していない(今の文書が HTML でない)ときに届いた通知は捨てる。
		if (!doc || detectFileType(doc.uri) !== 'html') return;
		const action = decideHtmlLink({ url, token: htmlLinks.token, docUri: doc.uri });
		if (action.kind === 'external') {
			// 要件99 契約2 の 4: Git のホストのページは Web のタブで、ほかは今までどおり OS へ。
			if (!openLinkInWebTab(action.url)) {
				openUrl(action.url).catch((err) => {
					console.warn('[html-link] could not hand the URL to the OS:', err);
				});
			}
			return;
		}
		if (action.kind !== 'open') return;
		// Explorer の URI と同じ形(パスを符号化しない)にしてから開く。
		const uri = toDocumentUri(action.uri);
		// 要件#2: バイナリは開かない(Explorer のクリックと同じに、開く前に止まる)。
		if (detectFileType(uri) === 'binary') return;
		try {
			// 要件92 契約8 の 1・確定 (i): 今のタブを置き換える(未保存なら置き換えず新しいタブ=編集は失われないので確認は聞かない)。
			workspace.openDocument(await openForDisplay(uri), 'replace');
		} catch (err) {
			// 要件#71 契約2: 知らせて、表示中の文書は前のまま。
			alert(openFileFailedMessage(err));
		}
	}

	// 購読の解除があるので await を挟まない専用の onMount に分けている。
	// `$lib/events` の listen は今の窓だけの購読(要件#33)= 別の窓のクリックは届かない(契約 12)。
	onMount(() => {
		let unlisten: (() => void) | null = null;
		let disposed = false;
		void listen<{ url?: unknown }>(HTML_LINK_CLICKED_EVENT, (e) => {
			const url = e.payload?.url;
			if (typeof url === 'string') void handleHtmlLinkClicked(url);
		}).then((off) => {
			if (disposed) off();
			else unlisten = off;
		});
		return () => {
			disposed = true;
			unlisten?.();
		};
	});

	// Re-anchor marks for the active document on every content change
	// (open / switch / file_changed).  Listening on currentDocument
	// covers all three because file_changed updates it via setDocument.
	// Backend short-circuits on hash match so opening an untouched file
	// is a cheap no-op (`docs/ai-collab.md` §7).
	//
	// 要件#84 契約5: 今の AI 連携が隠れているビルドでは呼ばない — 付け直しは local の root に
	// `.vellis/` を作る(開いたフォルダに何も書かない)。
	$effect(() => {
		if (!legacy.ai) return;
		const doc = windowState.currentDocument;
		if (!doc || !windowState.root) return;
		marksStore.rebindForFile({
			rootUri: windowState.root,
			uri: doc.uri,
			content: doc.content,
		});
	});

	// --- 素材パネル(要件#40) ------------------------------------------
	// 動画を表示しているか、しているならどの URI と版数付き src か。src は
	// `binary_file_changed` で進む版数を含むので、動画本体が差し替わるたびに別値になる。
	let videoDisplay = $derived.by(() => {
		const doc = windowState.currentDocument;
		if (!doc || windowState.renderedUri !== doc.uri || windowState.renderedVideoSrc === null) {
			return null;
		}
		const version = binaryVersion.uri === doc.uri ? binaryVersion.version : 0;
		return { uri: doc.uri, src: imageSrcWithVersion(windowState.renderedVideoSrc, version) };
	});

	// 素材パネルの対象はインライン再生する動画だけ(契約①。要件133 からは ssh も同じ)。
	// mkv/avi のプレースホルダにはボタンもパネルも出さない。
	let provenanceTarget = $derived(
		videoDisplay && videoViewMode(videoDisplay.uri) === 'inline' ? videoDisplay : null
	);

	// 要件#40 契約④⑧: サイドカー(`<動画>.map.json`)を asset 経由で読む。版数付きの
	// src に反応させることで、動画本体の変更検知(要件#22)に連動してマップも読み直す
	// — map.json 単独の監視は持たない(開き直しで拾う=Q16)。
	// `open_document` 系は使わない(窓の DocumentSession を差し替えると、表示中の動画の
	// 監視が外れる=契約④)。
	$effect(() => {
		const target = provenanceTarget;
		if (!target) {
			provenanceLoad = null;
			return;
		}
		void target.src;

		let cancelled = false;
		provenanceLoad = null;
		void loadProvenanceMap(target.uri).then((result) => {
			if (!cancelled) provenanceLoad = result;
		});
		return () => {
			cancelled = true;
		};
	});

	/** 再生位置の受け口。パネルが開いているときだけ VideoViewer へ渡す(契約⑪)。 */
	function handleVideoPosition(sec: number) {
		videoPosition = sec;
	}

	function handleVideoDuration(sec: number | null) {
		videoDurationSec = sec;
	}

	/** 区間クリック。吸着は VideoViewer 側(フレーム索引を持っているのはあちら)。 */
	function seekToSegment(segment: ProvenanceSegment) {
		videoViewer?.seekToSegmentStart(segment);
	}

	/** reload の前のタブの集合を戻す(契約19)。倍率は保存しないので、どのタブも今の窓の倍率で始める。戻したら true。 */
	function restoreWorkspace(): boolean {
		const saved = loadWorkspaceSnapshot();
		if (!saved) return false;
		const zoom = loadZoom();
		const views = viewsFromScrollPositions(saved.scroll);
		for (const id of Object.keys(views)) views[id] = { ...views[id], zoom };
		workspace.load(saved.workspace, views);
		// 今のタブのスクロール位置は、中身が描けたら当て直す(切り替えの当て直しと同じ口)。
		previousActiveTab = workspace.activeTabId;
		pendingTabRestore = { id: workspace.activeTabId, shown: false };
		return true;
	}

	// 要件92 契約19: タブの集合・表のタブ・スクロール位置を sessionStorage(vellis.workspace)へ。要件10 のスナップショットと
	// 同じく、起動処理が終わるまでと Dashboard の間は書かない。今のタブのスクロール位置は離れたときにしか控えないので、
	// 読み直しの直前(beforeunload)にも控えて書く。
	$effect(() => {
		if (!startupSettled || rootPicker.open) return;
		saveWorkspaceSnapshot(workspace.state, workspace.views);
	});
	onMount(() => {
		const onBeforeUnload = () => {
			if (!startupSettled || rootPicker.open) return;
			rememberTabView(workspace.activeTabId);
			saveWorkspaceSnapshot(workspace.state, workspace.views);
		};
		window.addEventListener('beforeunload', onBeforeUnload);
		return () => window.removeEventListener('beforeunload', onBeforeUnload);
	});

	// 要件#10: root・開いている文書・ツリー展開のいずれかが変わるたび、
	// reload をまたぐスナップショットを sessionStorage へ残す。3つとも
	// ウインドウ状態にあるので、個々の操作に手を入れず一箇所で拾える。
	// スクロール位置とマーク一覧の開閉(MARKS パネル / markFilter)は対象外
	// — 読まないので、変わっても保存は走らない。
	//
	// 書かない場合が2つある:
	// - 起動処理が終わるまで(復元前の起動時引数の状態で復元元を上書きしてしまう)
	// - 履歴選択画面が出ている間。背後の root は init_window の cwd フォールバックで
	//   あってユーザーが選んだものではない。保存すると次の reload でそれが復元され、
	//   選択画面が出なくなる
	$effect(() => {
		if (!startupSettled || rootPicker.open) return;
		saveSnapshot({
			rootUri: windowState.root,
			docUri: windowState.currentDocument?.uri ?? null,
			expandedDirs: windowState.expandedDirs,
		});
	});
</script>

<!--
	アイコンの字形(要件#56 契約 5・判断 (i))。正本はモック docs/review/ui-mock.html の symbol で、
	使うものだけをそのまま写す(字形を変えるならモックと一緒に)。各コンポーネントは
	`Icon.svelte` から名前で参照する。画面には場所を取らず、読み上げにも出さない。
-->
<svg class="icon-sprite" aria-hidden="true" width="0" height="0" style="position:absolute">
	<symbol id="i-chev-d" viewBox="0 0 24 24"><path d="M6 9.5l6 6 6-6"/></symbol>
	<symbol id="i-chev-r" viewBox="0 0 24 24"><path d="M9.5 6l6 6-6 6"/></symbol>
	<symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></symbol>
	<symbol id="i-arrow-u" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></symbol>
	<symbol id="i-arrow-l" viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></symbol>
	<symbol id="i-arrow-r" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>
	<symbol id="i-x" viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></symbol>
	<symbol id="i-zoom-in" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M8.5 11h5M11 8.5v5"/></symbol>
	<symbol id="i-zoom-out" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5M8.5 11h5"/></symbol>
	<symbol id="i-download" viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/></symbol>
	<symbol id="i-folder" viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h3.6l2 2h7.4a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></symbol>
	<symbol id="i-folder-open" viewBox="0 0 24 24"><path d="M3.5 17V7.5a2 2 0 0 1 2-2h3.6l2 2h6.4a2 2 0 0 1 2 2v1"/><path d="M3.5 17l2.2-5.6a1.5 1.5 0 0 1 1.4-.9h13a1 1 0 0 1 .9 1.4l-2 4.9a2 2 0 0 1-1.8 1.2H5.5a2 2 0 0 1-2-2z"/></symbol>
	<!-- Dashboard(要件#83 契約2・6・12)が使う字形。 -->
	<symbol id="i-file" viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/></symbol>
	<symbol id="i-file-text" viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4"/></symbol>
	<symbol id="i-file-code" viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M10.5 11.5l-2 2 2 2M13.5 11.5l2 2-2 2"/></symbol>
	<symbol id="i-file-pdf" viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/><rect x="8" y="12" width="8" height="4.5" rx="1"/></symbol>
	<symbol id="i-image" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 15.5l-4.5-4.5-8.5 8.5"/></symbol>
	<symbol id="i-bold" viewBox="0 0 24 24"><path d="M7.5 5h5.25a3.5 3.5 0 0 1 0 7H7.5zM7.5 12h6.25a3.5 3.5 0 0 1 0 7H7.5z" stroke-width="2.2"/></symbol>
	<symbol id="i-italic" viewBox="0 0 24 24"><path d="M10.5 5H18M6 19h7.5M14.25 5l-4.5 14"/></symbol>
	<symbol id="i-strike" viewBox="0 0 24 24"><path d="M5 12h14M16.5 7.5c-.6-1.6-2.2-2.5-4.4-2.5-2.7 0-4.3 1.4-4.3 3.2 0 1.3.8 2.3 2.5 3M7.5 16.2C8 18 9.7 19 12.2 19c2.9 0 4.6-1.4 4.6-3.3 0-.6-.1-1.1-.4-1.5"/></symbol>
	<symbol id="i-code" viewBox="0 0 24 24"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></symbol>
	<symbol id="i-chain" viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></symbol>
	<symbol id="i-list-ul" viewBox="0 0 24 24"><circle cx="5" cy="7" r="1.2" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="5" cy="17" r="1.2" fill="currentColor" stroke="none"/><path d="M9.5 7H20M9.5 12H20M9.5 17H20"/></symbol>
	<symbol id="i-list-ol" viewBox="0 0 24 24"><path d="M10.5 7H20M10.5 12H20M10.5 17H20"/><path d="M4.2 5.2L5.5 4.5v4" stroke-width="1.5"/><path d="M4 11.2a1.3 1.3 0 0 1 2.5.4c0 .8-2.5 2-2.5 2h2.6" stroke-width="1.5"/><path d="M4.1 16h2.3l-1.3 1.3a1.2 1.2 0 1 1-1 2" stroke-width="1.5"/></symbol>
	<symbol id="i-task" viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="6" height="6" rx="1.5"/><path d="M5 7.6l1.2 1.2L8.2 6.6"/><rect x="3.5" y="13.5" width="6" height="6" rx="1.5"/><path d="M13 7.5h7.5M13 16.5h7.5"/></symbol>
	<symbol id="i-quote" viewBox="0 0 24 24"><path d="M4.5 5v14M9.5 7.5h10M9.5 12h10M9.5 16.5h6"/></symbol>
	<symbol id="i-table" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9.5h18M3 14.5h18M9.5 4.5v15"/></symbol>
	<symbol id="i-codeblock" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M10 9.5l-2.5 2.5 2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/></symbol>
	<symbol id="i-footnote" viewBox="0 0 24 24"><path d="M4.5 18.5h9M4.5 14h12"/><path d="M17.5 4.5l1.8-1v6" stroke-width="1.5"/></symbol>
	<symbol id="i-clear" viewBox="0 0 24 24"><path d="M6 5.5h12M12 5.5L9 18.5M14.5 14.5l5 5M19.5 14.5l-5 5"/></symbol>
	<symbol id="i-format" viewBox="0 0 24 24"><path d="M7 15.5l5-11 5 11M8.9 11.5h6.2"/><path d="M5 19.5h14"/></symbol>
	<symbol id="i-video" viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3"/></symbol>
	<symbol id="i-audio" viewBox="0 0 24 24"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3"/></symbol>
	<symbol id="i-cube" viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></symbol>
	<symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
	<symbol id="i-restart" viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4.5H15"/></symbol>
	<symbol id="i-pencil" viewBox="0 0 24 24"><path d="M4.5 19.5l1-4L16 5a2.1 2.1 0 0 1 3 3L8.5 18.5z"/><path d="M14 7l3 3"/></symbol>
	<symbol id="i-history" viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4.5v4h4M12 8v4.2l2.8 1.8"/></symbol>
	<symbol id="i-pin" viewBox="0 0 24 24"><path d="M9 4.5h6l-.6 6 3.1 3V15H6.5v-1.5l3.1-3z"/><path d="M12 15v5.5"/></symbol>
	<symbol id="i-server" viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="7" rx="2"/><rect x="3.5" y="13" width="17" height="7" rx="2"/><path d="M7.5 7.5h.1M7.5 16.5h.1"/></symbol>
	<symbol id="i-window" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.5 6.8h.1M9 6.8h.1"/></symbol>
	<!-- StatusBar の左右の端のサイド領域のボタン(要件92 契約6 の 1)。 -->
	<symbol id="i-sidebar" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M9 4.5v15"/></symbol>
	<symbol id="i-panel-r" viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M15 4.5v15"/></symbol>
	<symbol id="i-agents" viewBox="0 0 24 24"><circle cx="5.5" cy="12" r="2"/><path d="M11 7h9M11 12h9M11 17h9"/></symbol>
	<symbol id="i-grip" viewBox="0 0 24 24"><circle cx="9" cy="6.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="6.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="17.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="17.5" r="1.4" fill="currentColor" stroke="none"/></symbol>
	<!-- 動画と音声の操作部(要件101 契約1〜3)と、波形のズームの「全体を表示」。 -->
	<symbol id="i-play" viewBox="0 0 24 24"><path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l10.6-6.8a.8.8 0 0 0 0-1.4L9.2 4.5A.8.8 0 0 0 8 5.2z" fill="currentColor" stroke="none"/></symbol>
	<symbol id="i-pause" viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none"/></symbol>
	<symbol id="i-step-back" viewBox="0 0 24 24"><rect x="5" y="6" width="2.2" height="12" rx="1" fill="currentColor" stroke="none"/><polygon points="19,6 9,12 19,18" fill="currentColor" stroke="none"/></symbol>
	<symbol id="i-step-fwd" viewBox="0 0 24 24"><polygon points="5,6 15,12 5,18" fill="currentColor" stroke="none"/><rect x="16.8" y="6" width="2.2" height="12" rx="1" fill="currentColor" stroke="none"/></symbol>
	<symbol id="i-skip-back" viewBox="0 0 24 24"><polygon points="12,6 3,12 12,18" fill="currentColor" stroke="none"/><polygon points="21,6 12,12 21,18" fill="currentColor" stroke="none"/></symbol>
	<symbol id="i-skip-fwd" viewBox="0 0 24 24"><polygon points="3,6 12,12 3,18" fill="currentColor" stroke="none"/><polygon points="12,6 21,12 12,18" fill="currentColor" stroke="none"/></symbol>
	<symbol id="i-volume" viewBox="0 0 24 24"><path d="M4 9.5v5h3.5l5 4v-13l-5 4z"/><path d="M16 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7 7 0 0 1 0 10"/></symbol>
	<symbol id="i-volume-x" viewBox="0 0 24 24"><path d="M4 9.5v5h3.5l5 4v-13l-5 4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></symbol>
	<symbol id="i-fit" viewBox="0 0 24 24"><path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/></symbol>
</svg>

<!--
	サイド領域のパネルの中身(要件92 契約3)。root・一覧・ハンドラを持つのはこのページなので、中身は snippet で
	Sidebar に渡す。Sidebar は見出し・畳み・高さ・右クリックを持つ。
-->
{#snippet sidePanel(id: PanelId)}
	{#if id === 'explorer'}
		<Explorer
			bind:this={explorer}
			root={windowState.root}
			entries={windowState.entries}
			selectedUri={windowState.selectedUri}
			width={panelWidth('explorer')}
			explorerZoom={explorerZoomLevel}
			onDuplicateWindow={duplicateCurrentWindow}
			onOpenInNewWindow={openPlanInNewWindow}
			onFindInFolder={() => void handleMenuFindInFolder()}
			onReloadFile={reloadCurrentFile}
		/>
	{:else if id === 'recent-files'}
		<RecentFiles
			bind:this={recentFilesSection}
			rootUri={windowState.root}
			currentUri={windowState.currentDocument?.uri ?? null}
			explorerZoom={explorerZoomLevel}
			onOpened={(uri) => void handleRecentFileOpened(uri)}
		/>
	{:else if id === 'find-in-folder'}
		<!-- 要件#63 追補a: 結果の一覧にツリーと同じ倍率。領域の目印はサイド領域(Sidebar)が持つ。 -->
		<FindInFolder
			rootUri={windowState.root}
			resultsZoom={explorerZoomLevel}
			onOpen={handleFolderResultOpened}
			onClose={() => applySideLayout(hidePanel(sideLayout, 'find-in-folder'))}
		/>
	{:else if id === 'marks'}
		{#if legacy.ai && windowState.root}
			<MarkList
				bind:this={markList}
				rootUri={windowState.root}
				filter={markFilter}
				onFilterChange={(f) => (markFilter = f)}
				onSelect={focusMark}
				onShowDiff={(m) => (diffViewState = { open: true, mark: m })}
				onClose={() => applySideLayout(hidePanel(sideLayout, 'marks'))}
			/>
		{/if}
	{:else if id === 'sessions'}
		<!-- 要件111: root の下の tmux のセッションと tmux の外のエージェントのセッション。表に出ていて窓が前面の間は読み直す(手元 2 秒・ssh の root 5 秒=要件108)。「+」で選んだ種類は createSession が作る。ssh の root の窓では onOpenTmux の host でそのマシンの tmux のタブを開く。 -->
		<SessionsPanel
			bind:this={sessionsPanel}
			rootUri={windowState.root}
			active={isPanelShown(sideLayout, 'sessions')}
			windowFocused={windowFocused}
			onOpenTmux={openTmuxTabOn}
			onOpenAttach={openClaudeAttachTab}
			onCreate={(launch) => void createSession(launch)}
		/>
	{/if}
{/snippet}

<!--
	パネルの見出しの右端の操作。RECENT FILES の Clear(要件#64 契約9)は区画の clear() を呼ぶ。EXPLORER の ⌕ と ↑・SEARCH の Close・
	MARKS の drift の印と Generate Inbox と Close は、もとは部品の中の見出し行にあったもの(要件92 #889 (an)(ao)(ap)。動き・title・
	aria-label・灰色になる条件は今までどおり)。
-->
{#snippet sidePanelActions(id: PanelId)}
	{#if id === 'explorer'}
		<button
			type="button"
			class="panel-icon-button"
			onclick={() => void handleMenuFindInFolder()}
			title="Find in Folder"
			aria-label="Find in Folder"
		>
			<Icon name="search" size={20} />
		</button>
		<button
			type="button"
			class="panel-icon-button"
			onclick={() => void explorer?.goUp()}
			disabled={!parentUri(windowState.root)}
			title="Go to Parent Folder"
			aria-label="Go to Parent Folder"
		>
			<Icon name="arrow-u" size={18} />
		</button>
	{:else if id === 'recent-files'}
		<button
			type="button"
			class="panel-clear"
			data-testid="recent-files-clear"
			onclick={() => void recentFilesSection?.clear()}
		>Clear</button>
	{:else if id === 'find-in-folder'}
		<button
			type="button"
			class="panel-clear"
			data-testid="find-in-folder-close"
			title="Hide the Search panel"
			onclick={() => applySideLayout(hidePanel(sideLayout, 'find-in-folder'))}
		>Close</button>
	{:else if id === 'marks'}
		{#if legacy.ai && windowState.root}
			{#if marksStore.recentDrift.length > 0}
				<button
					type="button"
					class="drift-badge"
					title="Some marks moved or were lost during AI edits. Click to clear this notice."
					onclick={() => marksStore.acknowledgeDrift()}
				>
					! {marksStore.recentDrift.length}
				</button>
			{/if}
			<button
				type="button"
				class="panel-clear"
				disabled={marksStore.all.length === 0}
				onclick={() => void markList?.generateInbox()}
			>Generate Inbox</button>
			<button
				type="button"
				class="panel-icon-button"
				aria-label="Close"
				title="Close"
				onclick={() => applySideLayout(hidePanel(sideLayout, 'marks'))}
			>
				<Icon name="x" size={14} />
			</button>
		{/if}
	{/if}
{/snippet}

<div
	class="app"
	class:resizing-pane={resizingPane}
	class:resizing-panel={resizingPanel}
>
	<!--
		要件92 追補a: タイトルバーの帯(窓は Overlay)。信号機ボタンが左上に重なるので .app の最初の子。Dashboard の間も出す
		(窓を動かすため)が、サイドバーが無いので切り替えボタンは出さない(契約7)。切り替えは View ▸ Show … Sidebar と同じ純関数。
		文字は窓のタイトルと同じ(契約3): 起動時の履歴選択画面(戻る先の無い Dashboard)の間は Rust と同じくアプリ名。
		ssh の root ならターミナルが無くても root のホストを足す(要件107 契約3 の追補 4・5。フォーカスのタブの ssh が優先)。
	-->
	<TitleBar
		title={windowTitleWithSsh(
			windowTitleFor(rootPicker.open && !rootPicker.returnable ? null : windowState.root || null),
			windowSshHost(rootPicker.open && !rootPicker.returnable ? null : windowState.root || null, focusedSshHost)
		)}
		fullscreen={windowFullscreen}
		showSidebarToggles={!rootPicker.open}
		leftSidebarShown={!sideLayout.sides.left.collapsed}
		rightSidebarShown={!sideLayout.sides.right.collapsed}
		onToggleLeftSidebar={() => applySideLayout(toggleSideCollapsed(sideLayout, 'left'))}
		onToggleRightSidebar={() => applySideLayout(toggleSideCollapsed(sideLayout, 'right'))}
	/>
	{#if updateBanner}
		<!-- 要件#14: 本体の上に1行。履歴選択画面のときも同じ位置に出る。 -->
		<UpdateBanner
			version={updateBanner.version}
			url={updateBanner.url}
			onClose={() => (updateBanner = null)}
		/>
	{/if}
	<div class="app-body" bind:this={appBody}>
		{#if rootPicker.open}
			{#if shortcutsOverDashboard}
				<!-- 要件130: 戻れない Dashboard の代わりに見せる Keyboard Shortcuts。タブはこの 1 つだけ(窓のタブは下で隠れたまま)。 -->
				<div class="viewer-stack" data-zoom-region="viewer">
					<TabStrip
						tabs={[{ id: 'shortcuts', title: contentTitle({ kind: 'shortcuts' }), hint: null, tooltip: null, dirty: false }]}
						activeId="shortcuts"
						onActivate={() => {}}
						onClose={() => (shortcutsRequested = false)}
					/>
					<KeyboardShortcutsView active focusRequest={shortcutsFocusRequest} />
				</div>
			{:else}
				<Dashboard
					error={rootPicker.error}
					currentRoot={rootPicker.returnable ? windowState.root || null : null}
					onOpened={handleDashboardOpened}
					onClose={() => handleDashboardTrigger('escape')}
					onPickFolder={selectFolderFromPicker}
					onOpenFile={openFileFromDashboard}
					sheetOpen={machinesSheetOpen}
					machine={dashboardMachine}
				/>
			{/if}
		{:else}
			<!--
				要件92 第1段: 左・中央・右の 3 領域(契約1)。左右はサイド領域(Sidebar)、仕切りは SideDivider(幅のドラッグ・
				ダブルクリックで畳む)。中央は今の 1 文書のまま(.viewer-stack)。畳んだ側は Sidebar が描かず、仕切りも出さない。
			-->
			<Sidebar
				side="left"
				layout={sideLayout}
				panels={panelDefs}
				width={sideWidths.left}
				onLayoutChange={applySideLayout}
				onDragChange={(dragging) => (resizingPanel = dragging)}
				panel={sidePanel}
				actions={sidePanelActions}
			/>
			{#if !sideLayout.sides.left.collapsed}
				<SideDivider
					side="left"
					onCollapse={() => collapseSide('left')}
					onResizeStart={() => startSideResize('left')}
					onResize={(clientX) => moveSideResize('left', clientX)}
					onResizeEnd={endSideResize}
				/>
			{/if}
		{/if}
		<!--
			要件#60 契約①: Go to バーは**閲覧面の上**に敷く1行。Viewer の中ではなく
			ここに置くのは、文書が開いていなくても(EmptyState のときこそ)出るため。
			ビューアとバーを縦に積むので、行の中では今までのビューアと同じ場所を占める。
		-->
		<!-- data-zoom-region=要件#63 契約3の領域の目印(Go to バーの上も本文側とみなす)。 -->
		<!--
			要件76(2026-12-02): Main Area は Dashboard の間も DOM に残して隠す(ターミナルの部品とセッションを持ち続ける=(p))。
			文書の面(MainArea の content)は今までどおり Dashboard の間は描かない。
		-->
		<!--
			要件#40 追補1(Q31): 素材パネル本体(契約②)。動画ペインの**下**に敷く横帯。`provenanceTarget` は
			フォーカス中の pane の動画の絞り込みなので、真になり得るのはその pane の動画の枝の中だけ。
		-->
		{#snippet provenancePanel()}
			{#if showProvenance && provenanceTarget}
				<ProvenancePanel
					videoUri={provenanceTarget.uri}
					load={provenanceLoad}
					position={videoPosition}
					actualDurationSec={videoDurationSec}
					onSeekSegment={seekToSegment}
					onClose={() => (showProvenance = false)}
				/>
			{/if}
		{/snippet}
		<div class="viewer-stack" data-zoom-region="viewer" hidden={rootPicker.open}>
			<!--
				要件92 第2段・第3段a: 中央領域(契約7・11)。グループの木を描き、各グループの上端にタブのリスト、その下に表のタブの
				中身(TabContent)。全部のグループが同時に読める。`windowState.currentDocument` はフォーカス中のグループの表のタブの
				文書(契約15)で、保存・印刷・Reload File・ズーム・StatusBar の宛先。
			-->
			<MainArea
				ws={workspace.state}
				isDirty={(uri) => windowState.isDirty(uri)}
				onActivate={activateTab}
				onClose={(tabId) => closeTabsInScope('this', tabId)}
				onMenu={(item, tabId) => void handleTabMenu(item, tabId)}
				bells={terminalBells}
				backgrounds={backgroundTabs}
				onFocusGroup={(groupId) => void workspace.focusGroup(groupId)}
				onResizeSplit={(path, index, deltaPx, nodePx) => workspace.resizeSplit(path, index, deltaPx, nodePx)}
				onEqualizeSplit={(path, index) => workspace.equalizeSplit(path, index)}
				onDrop={(payload, target, copy) => void handleDrop(payload, target, copy)}
				onToggleMaximize={(groupId) => void toggleMaximizeGroup(groupId)}
				area={workspace.area}
				onArea={(size) => (workspace.area = size)}
				sshHosts={sshHostsOfTabs}
			>
				<!-- 要件76: ターミナルのタブの中身(表でなくても描いたまま隠す)。部品は動的 import(AC-76-23)。 -->
				{#snippet kept(tab, isFront, groupDimmed)}
					<!-- Issue #1001: Dashboard が開いている間(tabsCovered)はタブが隠れているので、tmux・claude-attach のタブを表にしない。 -->
					{@const isFrontUncovered = isFront && !tabsCovered}
					{#if tab.content.kind === 'web'}
						<WebTabView
							bind:this={webViews[tab.id]}
							url={tab.content.url}
							active={isFront}
							visible={webVisibility[tab.id] ?? false}
							zoom={tab.id === workspace.activeTabId ? zoomLevel : viewOf(workspace.views, tab.id).zoom}
							root={windowState.root ?? ''}
							notice={webNotices[tab.id] ?? null}
							onDismissNotice={() => delete webNotices[tab.id]}
							onState={(url, title) => workspace.updateWebTab(tab.id, url, title)}
							onOpenNew={(url) => openNewWebTab(url)}
							onOpenLocal={(target) => void openLocalFromWeb(target)}
							onPagePointerDown={() => focusFromWebPage(tab.id)}
							dimmed={groupDimmed}
						/>
					{:else if tab.content.kind === 'terminal'}
						{#await import('../components/TerminalView.svelte') then { default: TerminalView }}
							<TerminalView
								bind:this={terminalViews[tab.id]}
								zoom={zoomLevel}
								folder={tab.content.folder}
								front={isFront}
								rootUri={windowState.root ?? undefined}
								sshHost={sshHostsOfTabs[tab.id] ?? null}
								onOpenLink={openLinkFromTerminal}
								onClose={() => void workspace.close([tab.id])}
								onBell={() => (terminalBells = ringBell(terminalBells, tab.id, workspace.activeTabId))}
								onStarted={(id) => rememberTerminalSession(tab.id, id)}
								tabTitle={contentTitle(tab.content)}
								rootName={windowTitleFor(windowState.root || null)}
							/>
						{/await}
					{:else if tab.content.kind === 'tmux'}
						<!-- 要件95 契約7: tmux のタブ。同じ部品で tmux_open の attach。付け直しは表になったとき(契約8 の 1)。
							Issue #1001: Dashboard が開いている間はタブが隠れているので表にしない(後ろで attach せず、閉じて表に出たときに付く・付け直す)。 -->
						{#await import('../components/TerminalView.svelte') then { default: TerminalView }}
							<TerminalView
								bind:this={terminalViews[tab.id]}
								zoom={zoomLevel}
								tmux={{ session: tab.content.session, detachOthers: tmuxDetach[tab.id] ?? false, host: tab.content.host }}
								front={isFrontUncovered}
								rootUri={windowState.root ?? undefined}
								sshHost={sshHostsOfTabs[tab.id] ?? null}
								onOpenLink={openLinkFromTerminal}
								onClose={() => void workspace.close([tab.id])}
								onBell={() => (terminalBells = ringBell(terminalBells, tab.id, workspace.activeTabId))}
								onStarted={(id) => {
									rememberTerminalSession(tab.id, id);
									// 要件108: SSH のマシンのタブが attach したら Sessions のパネルを読み直す(開いた印 here をすぐ出す)。
									if (tab.content.kind === 'tmux' && tab.content.host !== undefined) sessionsPanel?.tabAttached();
								}}
								onTmuxFailed={(message) => tmuxAttachFailed(tab.id, message)}
								tabTitle={contentTitle(tab.content)}
								rootName={windowTitleFor(windowState.root || null)}
							/>
						{/await}
					{:else if tab.content.kind === 'claude-attach'}
						<!-- 要件102 契約8: Claude Code の background のセッションにつなぐタブ。つなぐのは表になったとき(契約8 の 5)。
							Issue #1001: tmux のタブと同じく、Dashboard が開いている間は表にしない。
							中身は TerminalView を 1 つ描く薄い部品(focus・insertDroppedPaths を中継する)。 -->
						{#await import('../components/ClaudeAttachView.svelte') then { default: ClaudeAttachView }}
							<ClaudeAttachView
								bind:this={terminalViews[tab.id]}
								zoom={zoomLevel}
								claudeAttach={{ sessionId: tab.content.sessionId, name: tab.content.name }}
								front={isFrontUncovered}
								rootUri={windowState.root ?? undefined}
								onOpenLink={openLinkFromTerminal}
								onClose={() => void workspace.close([tab.id])}
								onBell={() => (terminalBells = ringBell(terminalBells, tab.id, workspace.activeTabId))}
								onStarted={(id) => rememberTerminalSession(tab.id, id)}
								onClaudeAttachFailed={(message) => claudeAttachFailed(tab.id, message)}
								tabTitle={contentTitle(tab.content)}
								rootName={windowTitleFor(windowState.root || null)}
							/>
						{/await}
					{:else if tab.content.kind === 'branches'}
						<!-- 要件96 契約1 の 3: ブランチのツリーのタブ。表に戻ったら(isFront)手元の情報を読み直す。 -->
						<BranchesView rootUri={windowState.root} active={isFront} onOpenWeb={(url) => openNewWebTab(url)} />
					{:else if tab.content.kind === 'shortcuts'}
						<!-- 要件130 契約2: ショートカットキーの一覧。active=フォーカス中のグループの表のタブ。 -->
						<KeyboardShortcutsView active={tab.id === workspace.activeTabId} focusRequest={shortcutsFocusRequest} />
					{/if}
				{/snippet}
				<!--
					要件92 第3段a: 各グループのタブの中身。Go to バーはフォーカス中のグループの表のタブの上だけ(文書が無いときも出る)。
					ビューアを選ぶのは TabContent(この pane の文書)。第3段b: 表でない文書のタブも描いたまま(shown=偽の間、3D・動画・
					音声・PDF は負荷を止める=契約14 の 2・3)。
				-->
				{#snippet content(tab, focused, shown)}
					{#if !rootPicker.open}
						{#if goToOpen && focused}
							<GoToBar
								onGo={(input) => void runGoTo(input)}
								onClose={closeGoTo}
								notFound={goToNotFound}
								brokenLink={goToBrokenLink}
								bind:inputEl={goToInputEl}
								onComposingChange={(composing) => (goToComposing = composing)}
							/>
						{/if}
						<!-- 要件93 契約6 の 3: Web のタブの Open Local File で開いた文書が、Web で見ていた版と今のブランチで違う(閉じられる)。 -->
						{#if localVersionNotice && focused && tab.content.kind === 'document' && tab.content.uri === localVersionNotice.uri}
							<div class="local-version-notice" role="status">
								<span class="local-version-notice-text">{localVersionNotice.text}</span>
								<button type="button" class="local-version-notice-close" onclick={() => (localVersionNotice = null)}>Dismiss</button>
							</div>
						{/if}
						<!-- 要件95 契約8 の 2・3・要件102 契約8 の 5: tmux・claude-attach のタブをつなげず空のタブに戻したときの 1 行。 -->
						{#if tab.content.kind === 'empty' && tmuxNotices[tab.id]}
							<div class="local-version-notice" role="status">
								<span class="local-version-notice-text">{sanitizeUntrustedMessage(tmuxNotices[tab.id])}</span>
								<button type="button" class="local-version-notice-close" onclick={() => delete tmuxNotices[tab.id]}>Dismiss</button>
							</div>
						{/if}
						<TabContent
							{tab}
							{focused}
							{shown}
							zoom={zoomTarget ? zoomLevel : DEFAULT_ZOOM}
							{codeTheme}
							aiTools={legacy.ai}
							marksOpen={marksShown}
							onRequestAddMark={handleRequestAddMark}
							onToggleMarks={toggleMarks}
							{findRequest}
							{findInitialQuery}
							{findInitialIndex}
							onFindOpenChange={handleFindOpenChange}
							{htmlFindOpen}
							{htmlLinks}
							{binaryVersion}
							{onDisplayedFor}
							bind:imageSizeMode
							bind:imageSvgViewMode
							bind:modelCamera
							bind:videoViewer
							video={{
								provenanceOpen: showProvenance,
								onToggleProvenance: provenanceTarget ? () => (showProvenance = !showProvenance) : undefined,
								onPositionChange: showProvenance ? handleVideoPosition : undefined,
								onDurationChange: handleVideoDuration
							}}
							{provenancePanel}
							onViewerPointerDown={rememberSelectionAtPress}
							onViewerPointerUp={() => (selectionAtPress = null)}
							onViewerContextMenu={handleViewerContextMenu}
						/>
					{/if}
				{/snippet}
			</MainArea>
		</div>
		{#if !rootPicker.open}
			{#if !sideLayout.sides.right.collapsed}
				<SideDivider
					side="right"
					onCollapse={() => collapseSide('right')}
					onResizeStart={() => startSideResize('right')}
					onResize={(clientX) => moveSideResize('right', clientX)}
					onResizeEnd={endSideResize}
				/>
			{/if}
			<Sidebar
				side="right"
				layout={sideLayout}
				panels={panelDefs}
				width={sideWidths.right}
				onLayoutChange={applySideLayout}
				onDragChange={(dragging) => (resizingPanel = dragging)}
				panel={sidePanel}
				actions={sidePanelActions}
			/>
			<!--
				コンテキストメニューはウインドウにつき1つ(要件#19)。ツリーの行・空白部(要件#34)・本文(要件#80)のメニューを
				この 1 つが描く。EXPLORER パネル・サイド領域の外に置き、隠しても畳んでも本文のメニューが出るようにする(#888)。
				Dashboard は自前のメニューを持つので、こちらは履歴選択画面の間は描かない(この {:else} 側)。
				position: fixed なのでどこに置いても見た目は同じ。
			-->
			<ContextMenu
				onDuplicateWindow={duplicateCurrentWindow}
				onOpenInNewWindow={openPlanInNewWindow}
				onOpenInNewTab={(path) => void openInNewTabFromMenu(path)}
				onOpenToTheSide={(path) => void openInNewTabFromMenu(path, 'side')}
				onReloadFile={reloadCurrentFile}
				onReloadFolder={(uri) => void explorer?.reloadFolder(uri)}
				onOpenOnWeb={(uri, dir) => void openOnWeb(uri, dir)}
				onOpenInBrowser={(uri, dir) => void openInBrowser(uri, dir)}
				onOpenInTerminal={openFolderInTerminal}
			/>
		{/if}
	</div>
	<StatusBar />
</div>

{#if machinesSheetOpen}
	<!--
		要件98 契約11: File ▸ SSH Machines… と Dashboard の Add SSH Machine… が開く Machines のシート(Agents の窓と同じ部品)。
		Escape(シートが window で受けて onDone)と外側のクリックで閉じる。開いている間は Dashboard に sheetOpen を渡し、
		Dashboard が Escape で閉じないようにする。
	-->
	<div
		class="machines-sheet-backdrop"
		role="presentation"
		onclick={(event) => {
			if (event.target === event.currentTarget) machinesSheetOpen = false;
		}}
	>
		<div class="machines-sheet-frame" role="dialog" aria-modal="true" aria-label="SSH Machines">
			<MachinesSheet {sshHosts} onSetRemoteHosts={setRemoteHosts} onDone={() => (machinesSheetOpen = false)} />
		</div>
	</div>
{/if}

<!-- 要件#84 契約5: 指示のダイアログと差分表示は今の AI 連携(配布版では描かない)。 -->
{#if legacy.ai}
	<InstructionDialog
		open={dialog.open}
		preview={dialog.anchor?.selectedMarkdown ?? ''}
		onSubmit={submitInstruction}
		onCancel={cancelInstruction}
	/>

	<DiffView
		open={diffViewState.open}
		rootUri={windowState.root}
		mark={diffViewState.mark}
		onClose={() => (diffViewState = { open: false, mark: null })}
	/>
{/if}

<style>
	/*
	 * 中央領域(MainArea)の置き場。行の中では今までのビューアと同じ場所を占める(`flex: 1`)。Go to バーとビューアの
	 * 縦積みはグループのタブの枠(MainArea)と TabContent の持ち場(要件92 第3段a)。
	 */
	.viewer-stack {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	/* Dashboard の間は隠す(要件76: ターミナルを持ち続けるため DOM からは外さない)。 */
	.viewer-stack[hidden] {
		display: none;
	}

	/* 要件93 契約6 の 3: 手元で開いた文書の上の 1 行(色はテーマのトークン)。 */
	.local-version-notice {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 2px 8px 2px 12px;
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		background-color: var(--color-bg-raised);
		border-bottom: 1px solid var(--color-border);
		flex-shrink: 0;
	}

	.local-version-notice-text {
		flex: 1 1 auto;
		min-width: 0;
	}

	.local-version-notice-close {
		flex-shrink: 0;
		font: inherit;
		padding: 2px 6px;
		border: none;
		border-radius: 4px;
		background: transparent;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.local-version-notice-close:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	/* パネルの見出しの右端の小さな文字ボタン(RECENT FILES の Clear=要件#64 契約9。モックの区画の見出しのボタン)。 */
	.panel-clear {
		flex-shrink: 0;
		font: inherit;
		font-size: var(--text-xs);
		text-transform: none;
		letter-spacing: normal;
		font-weight: 500;
		padding: 2px 6px;
		border: none;
		border-radius: 4px;
		background: transparent;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.panel-clear:hover {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.panel-clear:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.panel-clear:disabled {
		cursor: default;
		opacity: 0.4;
	}

	.panel-clear:disabled:hover {
		background: transparent;
		color: var(--color-text-muted);
	}

	/*
	 * パネルの見出しの右端のアイコンのボタン(要件92 #889: EXPLORER の ⌕ と ↑・MARKS の Close)。見出しの行は 28px なので、
	 * 外形は 22px 角(⌕ の虫眼鏡は 20px 角=要件#55 追補c-3)。色と hover は Clear と同じ。
	 */
	.panel-icon-button {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: none;
		border-radius: 4px;
		background: transparent;
		color: var(--color-text-muted);
		cursor: pointer;
	}

	.panel-icon-button:hover:not(:disabled) {
		background-color: var(--color-bg-hover);
		color: var(--color-text-primary);
	}

	.panel-icon-button:focus-visible {
		outline: 2px solid var(--color-focus-ring);
		outline-offset: -2px;
	}

	.panel-icon-button:disabled {
		cursor: default;
		opacity: 0.3;
	}

	/* MARKS の見出しの drift の印(もとは MarkList の見出し行=要件92 #889 (ap))。 */
	.drift-badge {
		flex-shrink: 0;
		margin-right: 2px;
		font: inherit;
		font-size: 10px;
		font-weight: 700;
		padding: 1px 6px;
		border-radius: 8px;
		border: 1px solid var(--color-danger);
		background-color: var(--color-danger-soft);
		color: var(--color-danger);
		cursor: pointer;
	}

	/* ドラッグ中はポインタがどこにあってもカーソルと選択状態を固定する。 */
	.app.resizing-pane {
		cursor: col-resize;
		user-select: none;
	}

	/*
	 * 要件64 追補g の読み替え(要件92 第1段): パネルの高さのドラッグ中も同じく窓全体で固定する。ツリーの行などは
	 * 自分の `cursor: pointer` を持つ(継承より強い)ので、子孫(子コンポーネントの要素も)にも当てる。
	 */
	.app.resizing-panel,
	.app.resizing-panel :global(*) {
		cursor: ns-resize;
		user-select: none;
	}

	/* 要件98 契約11: Machines のシートを窓の上に重ねる(中身は MachinesSheet.svelte)。 */
	.machines-sheet-backdrop {
		position: fixed;
		inset: 0;
		z-index: 1000;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding-top: 64px;
	}

	.machines-sheet-frame {
		width: min(420px, calc(100vw - 32px));
		border-radius: var(--radius-sm);
		background: var(--color-bg-raised);
		box-shadow: var(--shadow-2);
	}

	/* Issue #1001(要件98 試用 6): 枠は 1 重に。シートの枠(border)を frame の縁(影)にぴったり重ねる(Agents の窓の margin はこの中では付けない)。 */
	.machines-sheet-frame :global(.machines-sheet) {
		margin: 0;
	}
</style>
