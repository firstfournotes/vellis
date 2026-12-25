//! Native macOS menu bar for the Vellis app.

use std::sync::atomic::{AtomicBool, Ordering};

use crate::cli_install::InstallCliResult;
use crate::print::{PrintAvailability, PrintItemState};
use crate::settings::{known_terminal_theme, TERMINAL_THEMES};
use crate::update_check::ManualCheckOutcome;
use tauri::menu::{AboutMetadataBuilder, CheckMenuItem, IsMenuItem, Menu, MenuItem, Submenu};
use tauri::{AppHandle, Emitter, Listener, Manager, Runtime, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

/// Stable identifier for the "Install 'vellis' Command in PATH" menu item.
pub const INSTALL_CLI_ITEM_ID: &str = "install-cli";

/// Stable identifier for the "Toggle Developer Tools" menu item.
pub const TOGGLE_DEVTOOLS_ITEM_ID: &str = "toggle-devtools";

/// Stable identifier for the App menu's "Settings…" item (requirements.md #65
/// 契約6).
pub const SETTINGS_ITEM_ID: &str = "settings";

/// Stable identifier for the App menu's "Check for Updates…" item
/// (requirements.md #67 契約6). No accelerator, as is usual on macOS.
pub const CHECK_FOR_UPDATES_ITEM_ID: &str = "check-for-updates";

/// Accelerator for the Settings… item (requirements.md #65 契約6): Command + ,
/// — the key every macOS app uses for its settings.
///
/// A constant for the same reason as `FIND_ACCELERATOR`: tauri drops an
/// unparseable accelerator silently, so the test and the menu read the same
/// literal.
pub const SETTINGS_ACCELERATOR: &str = "CmdOrCtrl+,";

/// Stable identifier for the "Print…" menu item (issue #24).
pub const PRINT_ITEM_ID: &str = "print";

/// Stable identifier for the "Save" menu item (requirements.md #48).
pub const SAVE_ITEM_ID: &str = "save";

/// Event emitted to the focused window when "Save" is clicked
/// (requirements.md #48 契約⑤).
///
/// Same shape and same reason as the Open / Print / zoom events: the menu can
/// only say "the user asked to save". Whether anything is being edited, what
/// the edit buffer holds and which document it belongs to are known only to
/// the window, so it decides and calls `save_document` itself
/// (`src/lib/save-document.ts`). Name must stay in sync with `MENU_SAVE_EVENT`
/// there. Nothing is saved automatically — this event is the only trigger.
pub const MENU_SAVE_EVENT: &str = "menu_save";

/// Stable identifier for the "Save As…" menu item (requirements.md #89 契約1).
pub const SAVE_AS_ITEM_ID: &str = "save-as";

/// Event emitted to the focused window when "Save As…" is clicked
/// (requirements.md #89 契約1・2).
///
/// Same division of labour as Save: whether the window holds an editable
/// document, what it holds and where it came from are known only to the
/// window, so it asks for the path (the save dialog) and calls
/// `save_document_as` itself (`src/lib/save-as.ts`). Name must stay in sync
/// with `MENU_SAVE_AS_EVENT` there.
pub const MENU_SAVE_AS_EVENT: &str = "menu_save_as";

/// Stable identifier for the Edit menu's "Find…" item (requirements.md #54 契約①).
pub const FIND_ITEM_ID: &str = "find";

/// Event emitted to the focused window when "Find…" is clicked
/// (requirements.md #54 契約①).
///
/// Same shape and same division of labour as Edit and Save: the menu can only
/// say "the user asked to search". What is on screen, which of its texts is
/// searchable and where the matches are all live in the frontend
/// (`src/lib/find-in-document.ts` and the viewer's find bar), so the window
/// decides. Name must stay in sync with `MENU_FIND_EVENT` there. Documents
/// with no displayed text (PDF, images, audio, video, 3D) simply ignore it.
pub const MENU_FIND_EVENT: &str = "menu_find";

/// Accelerator for the Find… item (requirements.md #54 契約①).
///
/// Spelled out as a constant for the same reason the zoom and Save ones are:
/// tauri drops an unparseable accelerator silently, so the test and the menu
/// read the same literal.
pub const FIND_ACCELERATOR: &str = "CmdOrCtrl+F";

/// Stable identifier for the Edit menu's "Find and Replace…" item
/// (requirements.md #74 第3段 3-3・3-12): right after Find…. Like Find…, the
/// window decides: the code, plain-text and raw surfaces open the find bar
/// with its replace row, the others just the find bar.
pub const FIND_REPLACE_ITEM_ID: &str = "find-replace";

/// Event emitted to the focused window when Find and Replace… is clicked.
/// Same spelling as `MENU_FIND_REPLACE_EVENT` in `src/editor/cm-replace.ts`.
pub const MENU_FIND_REPLACE_EVENT: &str = "menu_find_replace";

/// Accelerator for Find and Replace…: Option + Command + F.
pub const FIND_REPLACE_ACCELERATOR: &str = "CmdOrCtrl+Alt+F";

/// Stable identifier for the Edit menu's "Find in Folder…" item
/// (requirements.md #55 契約①).
pub const FIND_IN_FOLDER_ITEM_ID: &str = "find-in-folder";

/// Event emitted to the focused window when "Find in Folder…" is clicked
/// (requirements.md #55 契約①).
///
/// Same division of labour as Find…: the menu only reports the gesture. Which
/// root is open (or whether any is — the history picker ignores it) and the
/// search panel itself live in the frontend (`src/lib/find-in-folder.ts`).
/// Name must stay in sync with `MENU_FIND_IN_FOLDER_EVENT` there.
pub const MENU_FIND_IN_FOLDER_EVENT: &str = "menu_find_in_folder";

/// Accelerator for the Find in Folder… item (requirements.md #55 契約①).
///
/// A constant for the same reason as `FIND_ACCELERATOR`: tauri drops an
/// unparseable accelerator silently, so the test and the menu read the same
/// literal.
pub const FIND_IN_FOLDER_ACCELERATOR: &str = "CmdOrCtrl+Shift+F";

/// Accelerator for the Save item (requirements.md #48 契約⑤).
///
/// Spelled out as a constant for the same reason the zoom ones are: tauri
/// drops an unparseable accelerator silently, so the test and the menu read
/// the same literal.
pub const SAVE_ACCELERATOR: &str = "CmdOrCtrl+S";

/// Accelerator for the Save As… item (requirements.md #89 契約1): Shift +
/// Command + S, as macOS apps have it. A constant for the same reason as
/// `SAVE_ACCELERATOR`.
pub const SAVE_AS_ACCELERATOR: &str = "CmdOrCtrl+Shift+S";

/// Stable identifier for the "New Window" menu item (requirements.md #12).
pub const NEW_WINDOW_ITEM_ID: &str = "new-window";

/// Stable identifier for the "New Tab" menu item (requirements.md #62 契約3).
pub const NEW_TAB_ITEM_ID: &str = "new-tab";

/// Event emitted to the focused window when "New Tab" is clicked
/// (requirements.md #62 契約3・#92 契約17 の 2).
///
/// The tabs live inside the window, so the window makes the new (empty) tab
/// in its focused group and opens Go to Path (`src/lib/new-tab.ts`). Name must
/// stay in sync with `MENU_NEW_TAB_EVENT` there.
pub const MENU_NEW_TAB_EVENT: &str = "menu_new_tab";

/// Accelerator for the New Tab item (requirements.md #62 契約3). Spelled out as
/// a constant for the same reason the zoom ones are: tauri drops an
/// unparseable accelerator silently, so the test and the menu read the same
/// literal.
pub const NEW_TAB_ACCELERATOR: &str = "CmdOrCtrl+T";

/// Stable identifier for Vellis ▸ Quit Vellis (requirements.md #76 契約7). Vellis
/// builds its own item instead of the predefined `terminate:` one, so Command +
/// Q can ask first while a terminal runs something ([`handle_quit_click`]).
pub const QUIT_ITEM_ID: &str = "quit";

/// Accelerator for Quit Vellis: Command + Q, as every macOS app has it.
pub const QUIT_ACCELERATOR: &str = "CmdOrCtrl+Q";

/// Event a window sends with `{ label, move_tab_to_new_window }` (see
/// [`listen_tab_state`]). Same spelling as `TAB_STATE_EVENT` in
/// `src/lib/layout/tab-state.ts`.
pub const TAB_STATE_EVENT: &str = "tab_state";

/// Stable identifier for File ▸ New Session… (requirements.md #111 契約7): the
/// one way to make a session (Claude Code / Codex / Terminal, always in tmux).
pub const NEW_SESSION_ITEM_ID: &str = "new-session";
/// Event emitted to the focused window when "New Session…" is clicked: the
/// window shows its Sessions panel and opens the kind menu (Claude Code /
/// Codex / Terminal). Same spelling as `MENU_NEW_SESSION_EVENT` in
/// `src/lib/layout/tab-menu.ts`.
pub const MENU_NEW_SESSION_EVENT: &str = "menu_new_session";
/// Accelerator for New Session…: Control + Shift + T (requirements.md #111 (e);
/// Shift + Command + A stays Window ▸ Agents).
pub const NEW_SESSION_ACCELERATOR: &str = "Ctrl+Shift+T";

/// Stable identifier for File ▸ SSH Machines… (requirements.md #98 契約11):
/// right after New Session… (requirements.md #111), no shortcut.
pub const SSH_MACHINES_ITEM_ID: &str = "ssh-machines";
/// Event emitted to the focused window when "SSH Machines…" is clicked: the
/// window opens the Machines sheet (the one of the Agents window, 要件94).
/// Same spelling as `MENU_SSH_MACHINES_EVENT` in `src/lib/dashboard-tmux.ts`.
pub const MENU_SSH_MACHINES_EVENT: &str = "menu_ssh_machines";

/// File ▸ Open Repository on Web (requirements.md #93 契約2 の 1): the root's
/// remote's top page in a new Web tab. No shortcut (契約2 の 4).
pub const OPEN_REPOSITORY_ON_WEB_ITEM_ID: &str = "open-repository-on-web";
/// File ▸ Open Repository in Browser (requirements.md #131 契約1 の 1): the same
/// page in the default browser. Enabled together with the on Web item.
pub const OPEN_REPOSITORY_IN_BROWSER_ITEM_ID: &str = "open-repository-in-browser";
/// File ▸ Open File on Web (requirements.md #93 契約2 の 2): the current
/// document's page in a new Web tab.
pub const OPEN_FILE_ON_WEB_ITEM_ID: &str = "open-file-on-web";
/// File ▸ Open File in Browser (requirements.md #131 契約1 の 2): the same page
/// in the default browser. Enabled together with the on Web item.
pub const OPEN_FILE_IN_BROWSER_ITEM_ID: &str = "open-file-in-browser";
/// File ▸ Open URL… (requirements.md #93 契約2 の 3): an empty Web tab with the
/// focus in its URL field.
pub const OPEN_URL_ITEM_ID: &str = "open-url";
/// Events to the focused window for the five items (same spelling as
/// `src/lib/web-tab/menu.ts`).
pub const MENU_OPEN_REPOSITORY_ON_WEB_EVENT: &str = "menu_open_repository_on_web";
pub const MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT: &str = "menu_open_repository_in_browser";
pub const MENU_OPEN_FILE_ON_WEB_EVENT: &str = "menu_open_file_on_web";
pub const MENU_OPEN_FILE_IN_BROWSER_EVENT: &str = "menu_open_file_in_browser";
pub const MENU_OPEN_URL_EVENT: &str = "menu_open_url";
/// Window → Rust: what the Web items and Find and Replace / Find in Folder
/// may do for the window's front tab (see [`listen_web_menu_state`]). Same
/// spelling as `WEB_MENU_STATE_EVENT` in `src/lib/web-tab/menu.ts`.
pub const WEB_MENU_STATE_EVENT: &str = "web_menu_state";

/// Stable identifiers for the Window menu's "Show Previous Tab" / "Show Next
/// Tab" items (requirements.md #62 契約7・#92 契約7 の 4).
pub const PREVIOUS_TAB_ITEM_ID: &str = "previous-tab";
pub const NEXT_TAB_ITEM_ID: &str = "next-tab";

/// Events emitted to the focused window when Show Previous / Next Tab is
/// clicked (requirements.md #92 契約7 の 4): which tab is next to the current
/// one is the window's knowledge (its focused group), so the menu only asks.
/// No payload. Same spelling as `MENU_PREVIOUS_TAB_EVENT` /
/// `MENU_NEXT_TAB_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_PREVIOUS_TAB_EVENT: &str = "menu_previous_tab";
pub const MENU_NEXT_TAB_EVENT: &str = "menu_next_tab";

/// Accelerators for Show Previous / Next Tab: Shift+Command+[ and
/// Shift+Command+], the keys Safari, Terminal and Xcode use (requirements.md
/// #62 起案時判断 (g)). Control + Tab / Control + Shift + Tab do the same
/// inside the window (requirements.md #92 契約7 の 4).
pub const PREVIOUS_TAB_ACCELERATOR: &str = "CmdOrCtrl+Shift+[";
pub const NEXT_TAB_ACCELERATOR: &str = "CmdOrCtrl+Shift+]";

/// Stable identifier for Window ▸ Move Tab to New Window (requirements.md #92
/// 契約17 の 3).
pub const MOVE_TAB_TO_NEW_WINDOW_ITEM_ID: &str = "move-tab-to-new-window";

/// Stable identifier for Window ▸ Agents (requirements.md #94 契約1): show or
/// hide the one Agents window. A check item: checked while the window is shown.
pub const AGENTS_ITEM_ID: &str = "agents";

/// Accelerator for Window ▸ Agents: Shift + Command + A (requirements.md #94
/// 契約1 (a-2)). Only while Vellis is in front; no global shortcut.
pub const AGENTS_ACCELERATOR: &str = "CmdOrCtrl+Shift+A";

/// Event emitted to the focused window when Move Tab to New Window is clicked
/// (requirements.md #92 契約17 の 3). The window opens its current tab's
/// document in a new window on the same root (`new_window`) and closes the tab
/// itself — nothing new on the Rust side. No payload. Same spelling as
/// `MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT: &str = "menu_move_tab_to_new_window";

/// Stable identifier for View ▸ Split Right (requirements.md #92 契約11 の 1・
/// 契約21 段 3): split the front window's focused group to the right.
pub const SPLIT_RIGHT_ITEM_ID: &str = "split-right";
/// Command + \, VS Code's key for the same command.
pub const SPLIT_RIGHT_ACCELERATOR: &str = "CmdOrCtrl+Backslash";
/// Event emitted to the focused window when Split Right is clicked (no payload).
/// Same spelling as `MENU_SPLIT_RIGHT_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_SPLIT_RIGHT_EVENT: &str = "menu_split_right";
/// Stable identifier for View ▸ Split Down (requirements.md #92 契約11 の 1).
pub const SPLIT_DOWN_ITEM_ID: &str = "split-down";
/// Shift + Command + \ (freed when Show All Tabs went away with the OS tabs).
pub const SPLIT_DOWN_ACCELERATOR: &str = "CmdOrCtrl+Shift+Backslash";
/// Event emitted to the focused window when Split Down is clicked (no payload).
pub const MENU_SPLIT_DOWN_EVENT: &str = "menu_split_down";
/// Stable identifier for View ▸ Maximize Group (requirements.md #92 第4段・
/// 起案時判断 (af)(ag)): show only the front window's focused group, or bring
/// the others back. One label for both ways (not a check item).
pub const MAXIMIZE_GROUP_ITEM_ID: &str = "maximize-group";
/// Shift + Command + Return. muda spells Return as `Enter`.
pub const MAXIMIZE_GROUP_ACCELERATOR: &str = "CmdOrCtrl+Shift+Enter";
/// Event emitted to the focused window when Maximize Group is clicked (no payload).
/// Same spelling as `MENU_MAXIMIZE_GROUP_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_MAXIMIZE_GROUP_EVENT: &str = "menu_maximize_group";
/// View ▸ Branches: opens the branch tree tab in the front window (要件96 契約1).
pub const BRANCHES_ITEM_ID: &str = "branches";
/// Same spelling as `MENU_BRANCHES_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_BRANCHES_EVENT: &str = "menu_branches";

/// Head of the id of Window ▸ Focus Group N (requirements.md #92 契約11 の 6):
/// `focus-group:1` … `focus-group:9`, the way View ▸ Panels builds `panel:…`.
pub const FOCUS_GROUP_ITEM_ID_PREFIX: &str = "focus-group:";
/// Event emitted to the focused window with N (counted from the top left) as
/// payload. Same spelling as `MENU_FOCUS_GROUP_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_FOCUS_GROUP_EVENT: &str = "menu_focus_group";
/// Window ▸ Focus Group Left / Right / Above / Below (契約11 の 6): the
/// neighbour of the focused group in that direction.
pub const FOCUS_GROUP_LEFT_ITEM_ID: &str = "focus-group-left";
pub const FOCUS_GROUP_RIGHT_ITEM_ID: &str = "focus-group-right";
pub const FOCUS_GROUP_ABOVE_ITEM_ID: &str = "focus-group-above";
pub const FOCUS_GROUP_BELOW_ITEM_ID: &str = "focus-group-below";
/// Option + Command + arrow.
pub const FOCUS_GROUP_LEFT_ACCELERATOR: &str = "CmdOrCtrl+Alt+Left";
pub const FOCUS_GROUP_RIGHT_ACCELERATOR: &str = "CmdOrCtrl+Alt+Right";
pub const FOCUS_GROUP_ABOVE_ACCELERATOR: &str = "CmdOrCtrl+Alt+Up";
pub const FOCUS_GROUP_BELOW_ACCELERATOR: &str = "CmdOrCtrl+Alt+Down";
/// The payloads of [`MENU_FOCUS_GROUP_DIRECTION_EVENT`] (the TS
/// `NeighborDirection`).
pub const FOCUS_GROUP_DIRECTIONS: [&str; 4] = ["left", "right", "above", "below"];
/// Event emitted to the focused window with the direction as payload.
pub const MENU_FOCUS_GROUP_DIRECTION_EVENT: &str = "menu_focus_group_direction";

/// The id of Window ▸ Focus Group `n`.
pub fn focus_group_item_id(n: u8) -> String {
    format!("{FOCUS_GROUP_ITEM_ID_PREFIX}{n}")
}

/// N of a Window ▸ Focus Group N item id (1 to 9); `None` for any other id.
pub fn focus_group_of_item_id(id: &str) -> Option<u8> {
    let rest = id.strip_prefix(FOCUS_GROUP_ITEM_ID_PREFIX)?;
    if rest.len() != 1 {
        return None;
    }
    let n: u8 = rest.parse().ok()?;
    (1..=9).contains(&n).then_some(n)
}

/// Command + N for Focus Group N.
pub fn focus_group_accelerator(n: u8) -> String {
    format!("CmdOrCtrl+{n}")
}

/// The direction of a Window ▸ Focus Group Left / Right / Above / Below item id;
/// `None` for any other id.
pub fn focus_group_direction_of_item_id(id: &str) -> Option<&'static str> {
    match id {
        FOCUS_GROUP_LEFT_ITEM_ID => Some(FOCUS_GROUP_DIRECTIONS[0]),
        FOCUS_GROUP_RIGHT_ITEM_ID => Some(FOCUS_GROUP_DIRECTIONS[1]),
        FOCUS_GROUP_ABOVE_ITEM_ID => Some(FOCUS_GROUP_DIRECTIONS[2]),
        FOCUS_GROUP_BELOW_ITEM_ID => Some(FOCUS_GROUP_DIRECTIONS[3]),
        _ => None,
    }
}

/// Stable identifier for File ▸ Close Tab (requirements.md #92 契約10 の 1・
/// 契約21).
pub const CLOSE_TAB_ITEM_ID: &str = "close-tab";

/// Accelerator for Close Tab: Command + W, which closed the window before the
/// tabs moved inside it (requirements.md #92 契約10 の 1). A constant for the
/// same reason as the others: tauri drops an unparseable accelerator silently.
pub const CLOSE_TAB_ACCELERATOR: &str = "CmdOrCtrl+W";

/// Event emitted to the focused window when Close Tab is clicked
/// (requirements.md #92 契約10 の 1): the window closes the current tab of its
/// focused group (and asks about unsaved edits first, 契約10 の 5). No
/// payload. Same spelling as `MENU_CLOSE_TAB_EVENT` in
/// `src/lib/layout/tab-menu.ts`.
pub const MENU_CLOSE_TAB_EVENT: &str = "menu_close_tab";

/// Stable identifier for File ▸ Close Window (requirements.md #92 契約10 の 2・
/// 契約21). An item of our own, not `PredefinedMenuItem::close_window`, whose
/// Command + W now belongs to Close Tab.
pub const CLOSE_WINDOW_ITEM_ID: &str = "close-window";

/// Accelerator for Close Window: Shift + Command + W (requirements.md #92
/// 契約10 の 2).
pub const CLOSE_WINDOW_ACCELERATOR: &str = "CmdOrCtrl+Shift+W";

/// Stable identifier for the "Duplicate Window" menu item (requirements.md #34).
pub const DUPLICATE_WINDOW_ITEM_ID: &str = "duplicate-window";

/// Stable identifier for the "Open…" menu item (requirements.md #11).
pub const OPEN_FILE_ITEM_ID: &str = "open-file";

/// Stable identifier for the "Open Folder…" menu item (requirements.md #11).
pub const OPEN_FOLDER_ITEM_ID: &str = "open-folder";

/// Stable identifier for the Go menu's "Go to Path…" item (requirements.md #60
/// 契約①・追補c — it used to sit in the File menu, next to the Open items).
pub const GO_TO_ITEM_ID: &str = "go-to-path";

/// Event emitted to the focused window when "Go to Path…" is clicked
/// (requirements.md #60 契約①).
///
/// Same shape and same division of labour as the Open items: the menu can only
/// say "the user asked to go somewhere". What the current root is, how the typed
/// path folds, which directories have to be expanded and whether the target even
/// exists all live in the frontend (`src/lib/go-to-path.ts` and the window's go
/// to bar), so the window decides. Name must stay in sync with
/// `MENU_GO_TO_EVENT` there. A window with no root (the history picker) simply
/// ignores it — there is nowhere to jump.
pub const MENU_GO_TO_EVENT: &str = "menu_go_to";

/// Accelerator for the Go to Path… item (requirements.md #60 契約①).
///
/// ⇧⌘G, the same key Finder gives "Go to Folder". Spelled out as a constant for
/// the same reason Find and the zoom ones are: tauri drops an unparseable
/// accelerator silently, so the test and the menu read the same literal.
pub const GO_TO_ACCELERATOR: &str = "CmdOrCtrl+Shift+G";

/// Stable identifier for the Go menu's "Recent Files" item (requirements.md #64
/// 契約5).
pub const RECENT_FILES_ITEM_ID: &str = "recent-files";

/// Event emitted to the focused window when "Recent Files" is clicked
/// (requirements.md #64 契約5).
///
/// Same division of labour as Go to Path…: the menu only reports the gesture.
/// The Recent Files section lives at the bottom of the window's Explorer, and
/// whether there is one (a root, no history picker), whether the search panel
/// has to make way for it and which row gets the focus are all the window's to
/// decide (`src/lib/recent-files.ts`). Name must stay in sync with
/// `MENU_RECENT_FILES_EVENT` there. No payload.
pub const MENU_RECENT_FILES_EVENT: &str = "menu_recent_files";

/// Accelerator for the Recent Files item (requirements.md #64 契約5): Command +
/// Shift + R — R for "Recent". A constant for the same reason as
/// `GO_TO_ACCELERATOR`: tauri drops an unparseable accelerator silently, so the
/// test and the menu read the same literal.
pub const RECENT_FILES_ACCELERATOR: &str = "CmdOrCtrl+Shift+R";

/// Stable identifier for the Go menu's "Dashboard" item (requirements.md #83
/// 契約3).
pub const DASHBOARD_ITEM_ID: &str = "dashboard";

/// Event emitted to the focused window when "Dashboard" is clicked
/// (requirements.md #83 契約3).
///
/// Same division of labour as Go to Path… and Recent Files: the menu only
/// reports the gesture. Whether the window swaps its root view for the
/// Dashboard, goes back to the root behind it, or does nothing (a Dashboard with
/// nowhere to go back to) is the window's to decide (`src/lib/dashboard.ts`).
/// Name must stay in sync with `MENU_DASHBOARD_EVENT` there. No payload.
pub const MENU_DASHBOARD_EVENT: &str = "menu_dashboard";

/// Accelerator for the Dashboard item (requirements.md #83 契約3・(a)): Shift +
/// Command + H — unused (Hide is Command + H, Hide Others Option + Command + H)
/// and the key Finder gives Go ▸ Home. A constant for the same reason as
/// `GO_TO_ACCELERATOR`: tauri drops an unparseable accelerator silently, so the
/// test and the menu read the same literal.
pub const DASHBOARD_ACCELERATOR: &str = "CmdOrCtrl+Shift+H";

/// Events emitted to the focused window when the Open items are clicked.
///
/// The dialog, the root derivation and the command sequence all live in the
/// frontend (`src/lib/menu-open.ts`) — the menu only says "the user asked to
/// open something". Names must stay in sync with `MENU_OPEN_FILE_EVENT` /
/// `MENU_OPEN_FOLDER_EVENT` there.
pub const MENU_OPEN_FILE_EVENT: &str = "menu_open_file";
pub const MENU_OPEN_FOLDER_EVENT: &str = "menu_open_folder";

/// Event emitted to the focused window when "Duplicate Window" is clicked
/// (requirements.md #34).
///
/// Same shape as the Open events, and for the same reason: only the window
/// itself knows what it is currently showing — root, document and expanded
/// directories — so it is the one that collects that triple and asks for the
/// new window (`src/lib/duplicate-window.ts`).  Name must stay in sync with
/// `MENU_DUPLICATE_WINDOW_EVENT` there.
pub const MENU_DUPLICATE_WINDOW_EVENT: &str = "menu_duplicate_window";

/// Event emitted to the focused window when "Print…" is clicked
/// (requirements.md #38).
///
/// Same shape as the Open events, and for the same reason: the paper's contents
/// depend on which viewer is on screen — Markdown and text print the window's
/// main frame the way they always have, while the HTML viewer needs a print
/// window of its own (its sandboxed iframe never reaches the main frame's print
/// output, which is what made ⌘P over an HTML file produce a blank sheet —
/// backlog #82). The choice lives in `src/lib/print-html.ts`; name must stay in
/// sync with `MENU_PRINT_EVENT` there.
pub const MENU_PRINT_EVENT: &str = "menu_print";

/// Stable identifiers for the View menu's zoom items (requirements.md #36).
pub const ZOOM_IN_ITEM_ID: &str = "zoom-in";
pub const ZOOM_OUT_ITEM_ID: &str = "zoom-out";
pub const ACTUAL_SIZE_ITEM_ID: &str = "actual-size";

/// Events emitted to the focused window when the zoom items are clicked
/// (requirements.md #36).
///
/// Same shape as the Open events: the menu only says "the user asked to zoom",
/// and the whole notion of a zoom level — its steps, its bounds, which viewers
/// it applies to and where it is persisted — lives in the frontend
/// (`src/lib/zoom.ts`). Names must stay in sync with the same-named constants
/// there. Actual Size emits `menu_zoom_reset` because it resets the *zoom
/// level*; it is not the ImageViewer's "actual size" toggle (contract ⑧).
pub const MENU_ZOOM_IN_EVENT: &str = "menu_zoom_in";
pub const MENU_ZOOM_OUT_EVENT: &str = "menu_zoom_out";
pub const MENU_ZOOM_RESET_EVENT: &str = "menu_zoom_reset";

/// Accelerators for the zoom items (requirements.md #36 ②).
///
/// Zoom In is spelled `=`, not `Plus`: tauri parses an accelerator with
/// `s.parse::<muda::accelerator::Accelerator>().ok()` and **drops a failure
/// silently** (`tauri::menu::normal`), and muda 0.17 has no `PLUS` key — so
/// "CmdOrCtrl+Plus" would leave the item with no shortcut at all and no error
/// anywhere. `acceptance_req36.rs` pins both the spelling and the fact that it
/// parses. The constants are passed to `MenuItem::with_id` rather than inline
/// literals so that what the test checks is what the menu registers.
pub const ZOOM_IN_ACCELERATOR: &str = "CmdOrCtrl+=";
pub const ZOOM_OUT_ACCELERATOR: &str = "CmdOrCtrl+-";
pub const ACTUAL_SIZE_ACCELERATOR: &str = "CmdOrCtrl+0";

/// Stable identifier for View ▸ Reload File (requirements.md #80 契約 1・2).
pub const RELOAD_FILE_ITEM_ID: &str = "reload-file";

/// Event emitted to the focused window when View ▸ Reload File is clicked
/// (requirements.md #80 契約 2).
///
/// Same division of labour as the zoom and Open items: the menu only reports
/// the gesture. Which document the window shows, whether it has unsaved edits
/// to settle first, which command opened it and how its tree is reloaded all
/// live in the frontend (`src/lib/reload-file.ts`). Name must stay in sync
/// with `MENU_RELOAD_FILE_EVENT` there. A window with no document ignores it.
pub const MENU_RELOAD_FILE_EVENT: &str = "menu_reload_file";

/// Accelerator for View ▸ Reload File (requirements.md #80 契約 2): Command +
/// R, as Safari's Reload Page. A constant for the same reason as the zoom
/// ones: tauri drops an unparseable accelerator silently, so the test and the
/// menu read the same literal. Command + Shift + R stays Recent Files.
pub const RELOAD_FILE_ACCELERATOR: &str = "CmdOrCtrl+R";

/// Stable identifiers for View ▸ Appearance ▸ Light / Dark / System
/// (requirements.md #56 契約 3・判断 (a)). Plain items with no check mark:
/// which mode a window shows is the window's to know.
pub const APPEARANCE_LIGHT_ITEM_ID: &str = "appearance-light";
pub const APPEARANCE_DARK_ITEM_ID: &str = "appearance-dark";
pub const APPEARANCE_SYSTEM_ITEM_ID: &str = "appearance-system";

/// Events emitted to the focused window for Light / Dark / System
/// (requirements.md #56 契約 3).
///
/// Same shape as the zoom events: the mode is a preference of the window's
/// look, kept in its localStorage and put on `<html data-theme>`
/// (`src/lib/ui-chrome.ts`), so the menu only reports the choice. Names must
/// stay in sync with the same-named constants there.
pub const MENU_APPEARANCE_LIGHT_EVENT: &str = "menu_appearance_light";
pub const MENU_APPEARANCE_DARK_EVENT: &str = "menu_appearance_dark";
pub const MENU_APPEARANCE_SYSTEM_EVENT: &str = "menu_appearance_system";

/// Identifier of the Appearance submenu, so its theme list can be rebuilt
/// when `themes/` changes ([`rebuild_theme_items`]).
pub const APPEARANCE_MENU_ID: &str = "appearance-menu";

/// Prefix of the theme items of View ▸ Appearance (requirements.md #56 契約 3・
/// 由谷決定 8): `appearance-theme:<name>`, built from the file stems of
/// `~/.config/vellis/themes/`. The built-in Default is
/// [`APPEARANCE_DEFAULT_THEME_ITEM_ID`].
pub const APPEARANCE_THEME_ITEM_PREFIX: &str = "appearance-theme:";
pub const APPEARANCE_DEFAULT_THEME_ITEM_ID: &str = "appearance-theme:default";

/// View ▸ Appearance ▸ Terminal ▸ (Issue #970): the colours of the terminal
/// alone — Same as App, Light, Dark — as check items that work like radio
/// buttons. Choosing one rewrites `appearance.terminalTheme` in settings.json.
pub const APPEARANCE_TERMINAL_MENU_ID: &str = "appearance-terminal-menu";
/// Head of the id of a Terminal item: `appearance-terminal-app` and so on
/// (apart from [`APPEARANCE_THEME_ITEM_PREFIX`]).
pub const APPEARANCE_TERMINAL_ITEM_ID_PREFIX: &str = "appearance-terminal-";

/// Stable identifier for View ▸ Appearance ▸ Export Default Theme…
/// (requirements.md #56 AC-56-23・theme-architecture (e)): the last item of
/// Appearance, behind a separator. No check mark, no shortcut.
pub const EXPORT_DEFAULT_THEME_ITEM_ID: &str = "export-default-theme";

/// Stable identifier for View ▸ Toggle Full Width (requirements.md #56 契約 4・
/// 判断 (g)): no check mark, no shortcut.
pub const TOGGLE_FULL_WIDTH_ITEM_ID: &str = "toggle-full-width";

/// Event emitted to the focused window for Toggle Full Width (requirements.md
/// #56 契約 4). The window flips `<html data-doc-measure="full">` and keeps the
/// choice in localStorage (`src/lib/ui-chrome.ts`, same-named constant).
pub const MENU_TOGGLE_FULL_WIDTH_EVENT: &str = "menu_toggle_full_width";

// --- Format (requirements.md #74 契約8・第2段の作り(案)の項目 10) ------------
// Every Format item id starts with `format-`; on_menu_event forwards all of
// them through one arm to the focused window as `menu_format` (payload = id),
// where `src/editor/commands.ts` (same ids) applies the command to the
// Markdown editing surface. The items are always enabled: a window without a
// Markdown surface simply does nothing (like Save and the zoom items).

/// Prefix shared by every Format item id.
pub const FORMAT_ITEM_ID_PREFIX: &str = "format-";

/// Event emitted to the focused window for a Format item (payload = the id).
/// Same spelling as `MENU_FORMAT_EVENT` in `src/editor/commands.ts`.
pub const MENU_FORMAT_EVENT: &str = "menu_format";

/// The Format ▸ Alert submenu.
pub const FORMAT_ALERT_MENU_ID: &str = "format-alert-menu";
/// The Format ▸ Insert submenu.
pub const FORMAT_INSERT_MENU_ID: &str = "format-insert-menu";
/// The Format ▸ Table submenu (requirements.md #74 第3段 3-2・3-6・3-8): rows and
/// columns of the table under the cursor, right after Insert ▸.
pub const FORMAT_TABLE_MENU_ID: &str = "format-table-menu";
/// Format ▸ Table ▸ Insert Row Above (in the header row: a body row right below it=3-7).
pub const FORMAT_TABLE_ROW_ABOVE_ITEM_ID: &str = "format-table-row-above";
/// Format ▸ Table ▸ Insert Row Below.
pub const FORMAT_TABLE_ROW_BELOW_ITEM_ID: &str = "format-table-row-below";
/// Format ▸ Table ▸ Insert Column Left.
pub const FORMAT_TABLE_COLUMN_LEFT_ITEM_ID: &str = "format-table-column-left";
/// Format ▸ Table ▸ Insert Column Right.
pub const FORMAT_TABLE_COLUMN_RIGHT_ITEM_ID: &str = "format-table-column-right";
/// Format ▸ Table ▸ Delete Row (in the header row: the body row right below it=3-7).
pub const FORMAT_TABLE_DELETE_ROW_ITEM_ID: &str = "format-table-delete-row";
/// Format ▸ Table ▸ Delete Column (the last column takes the table with it).
pub const FORMAT_TABLE_DELETE_COLUMN_ITEM_ID: &str = "format-table-delete-column";
/// Format ▸ Table ▸ Delete Table.
pub const FORMAT_TABLE_DELETE_ITEM_ID: &str = "format-table-delete";
/// Format ▸ Bold.
pub const FORMAT_BOLD_ITEM_ID: &str = "format-bold";
pub const FORMAT_BOLD_ACCELERATOR: &str = "CmdOrCtrl+B";
/// Format ▸ Italic.
pub const FORMAT_ITALIC_ITEM_ID: &str = "format-italic";
pub const FORMAT_ITALIC_ACCELERATOR: &str = "CmdOrCtrl+I";
/// Format ▸ Strikethrough.
pub const FORMAT_STRIKETHROUGH_ITEM_ID: &str = "format-strikethrough";
pub const FORMAT_STRIKETHROUGH_ACCELERATOR: &str = "CmdOrCtrl+Shift+X";
/// Format ▸ Inline Code.
pub const FORMAT_INLINE_CODE_ITEM_ID: &str = "format-inline-code";
pub const FORMAT_INLINE_CODE_ACCELERATOR: &str = "CmdOrCtrl+Shift+C";
/// Format ▸ Link….
pub const FORMAT_LINK_ITEM_ID: &str = "format-link";
pub const FORMAT_LINK_ACCELERATOR: &str = "CmdOrCtrl+K";
/// Format ▸ Body Text.
pub const FORMAT_BODY_TEXT_ITEM_ID: &str = "format-body-text";
pub const FORMAT_BODY_TEXT_ACCELERATOR: &str = "CmdOrCtrl+Alt+0";
/// Format ▸ Heading 1.
pub const FORMAT_HEADING_1_ITEM_ID: &str = "format-heading-1";
pub const FORMAT_HEADING_1_ACCELERATOR: &str = "CmdOrCtrl+Alt+1";
/// Format ▸ Heading 2.
pub const FORMAT_HEADING_2_ITEM_ID: &str = "format-heading-2";
pub const FORMAT_HEADING_2_ACCELERATOR: &str = "CmdOrCtrl+Alt+2";
/// Format ▸ Heading 3.
pub const FORMAT_HEADING_3_ITEM_ID: &str = "format-heading-3";
pub const FORMAT_HEADING_3_ACCELERATOR: &str = "CmdOrCtrl+Alt+3";
/// Format ▸ Heading 4.
pub const FORMAT_HEADING_4_ITEM_ID: &str = "format-heading-4";
pub const FORMAT_HEADING_4_ACCELERATOR: &str = "CmdOrCtrl+Alt+4";
/// Format ▸ Heading 5.
pub const FORMAT_HEADING_5_ITEM_ID: &str = "format-heading-5";
pub const FORMAT_HEADING_5_ACCELERATOR: &str = "CmdOrCtrl+Alt+5";
/// Format ▸ Heading 6.
pub const FORMAT_HEADING_6_ITEM_ID: &str = "format-heading-6";
pub const FORMAT_HEADING_6_ACCELERATOR: &str = "CmdOrCtrl+Alt+6";
/// Format ▸ Bulleted List.
pub const FORMAT_BULLETED_LIST_ITEM_ID: &str = "format-bulleted-list";
pub const FORMAT_BULLETED_LIST_ACCELERATOR: &str = "CmdOrCtrl+Shift+8";
/// Format ▸ Numbered List.
pub const FORMAT_NUMBERED_LIST_ITEM_ID: &str = "format-numbered-list";
pub const FORMAT_NUMBERED_LIST_ACCELERATOR: &str = "CmdOrCtrl+Shift+7";
/// Format ▸ Task List.
pub const FORMAT_TASK_LIST_ITEM_ID: &str = "format-task-list";
pub const FORMAT_TASK_LIST_ACCELERATOR: &str = "CmdOrCtrl+Shift+L";
/// Format ▸ Quote.
pub const FORMAT_QUOTE_ITEM_ID: &str = "format-quote";
pub const FORMAT_QUOTE_ACCELERATOR: &str = "CmdOrCtrl+Shift+Period";
/// Format ▸ Code Block.
pub const FORMAT_CODE_BLOCK_ITEM_ID: &str = "format-code-block";
pub const FORMAT_CODE_BLOCK_ACCELERATOR: &str = "CmdOrCtrl+Alt+C";
/// Format ▸ Note.
pub const FORMAT_ALERT_NOTE_ITEM_ID: &str = "format-alert-note";
/// Format ▸ Tip.
pub const FORMAT_ALERT_TIP_ITEM_ID: &str = "format-alert-tip";
/// Format ▸ Important.
pub const FORMAT_ALERT_IMPORTANT_ITEM_ID: &str = "format-alert-important";
/// Format ▸ Warning.
pub const FORMAT_ALERT_WARNING_ITEM_ID: &str = "format-alert-warning";
/// Format ▸ Caution.
pub const FORMAT_ALERT_CAUTION_ITEM_ID: &str = "format-alert-caution";
/// Format ▸ Increase Indent.
pub const FORMAT_INDENT_ITEM_ID: &str = "format-indent";
pub const FORMAT_INDENT_ACCELERATOR: &str = "CmdOrCtrl+]";
/// Format ▸ Decrease Indent.
pub const FORMAT_OUTDENT_ITEM_ID: &str = "format-outdent";
pub const FORMAT_OUTDENT_ACCELERATOR: &str = "CmdOrCtrl+[";
/// Format ▸ Table.
pub const FORMAT_INSERT_TABLE_ITEM_ID: &str = "format-insert-table";
/// Format ▸ Horizontal Rule.
pub const FORMAT_INSERT_RULE_ITEM_ID: &str = "format-insert-rule";
/// Format ▸ Footnote.
pub const FORMAT_INSERT_FOOTNOTE_ITEM_ID: &str = "format-insert-footnote";
/// Format ▸ Image….
pub const FORMAT_INSERT_IMAGE_ITEM_ID: &str = "format-insert-image";
/// Format ▸ Clear Formatting.
pub const FORMAT_CLEAR_ITEM_ID: &str = "format-clear";

/// View ▸ Raw Source (requirements.md #74 契約23・(z)(ao)): a check item right
/// after Toggle Full Width that switches the Markdown editing surface between
/// the rendered view and the raw source (CodeMirror). The check follows the
/// front window (`raw_source_state` from the frontend, 判断 9).
pub const RAW_SOURCE_ITEM_ID: &str = "raw-source";
pub const RAW_SOURCE_ACCELERATOR: &str = "CmdOrCtrl+Alt+U";
/// Event emitted to the focused window for View ▸ Raw Source (no payload).
pub const MENU_RAW_SOURCE_EVENT: &str = "menu_raw_source";
/// Event the frontend sends with `{ label, raw }` whenever the raw state of a
/// window may have changed (its surface appeared or went away, it toggled, it
/// came to the front).
pub const RAW_SOURCE_STATE_EVENT: &str = "raw_source_state";

/// View ▸ Show Formatting Toolbar (requirements.md #74 第4段 4-2・4-5): a check
/// item right after Raw Source, unchecked at build (the toolbar is hidden by
/// default) and without an accelerator. The window decides whether it can show
/// the toolbar (the Markdown surface only); the check follows the front
/// window's report (`format_toolbar_state`), like Raw Source.
pub const SHOW_FORMAT_TOOLBAR_ITEM_ID: &str = "show-format-toolbar";
/// Event emitted to the focused window for View ▸ Show Formatting Toolbar (no payload).
/// Same spelling as `MENU_SHOW_FORMAT_TOOLBAR_EVENT` in `src/editor/format-toolbar.ts`.
pub const MENU_SHOW_FORMAT_TOOLBAR_EVENT: &str = "menu_show_format_toolbar";
/// Event the frontend sends with `{ label, shown }` whenever the toolbar state of
/// a window may have changed. Same spelling as `FORMAT_TOOLBAR_STATE_EVENT` there.
pub const FORMAT_TOOLBAR_STATE_EVENT: &str = "format_toolbar_state";

/// View ▸ Alerts (requirements.md #90 契約1): Show All / Hide All Alerts and a
/// check per GitHub Alert kind, right after Show Formatting Toolbar. Hiding and
/// collapsing happen on the screen only; the settings live in the window
/// (`localStorage`, `src/lib/alert-visibility.ts`) and are shared by all windows.
pub const ALERTS_MENU_ID: &str = "alerts-menu";
/// "Show All Alerts": enabled only while every kind is hidden.
pub const SHOW_ALL_ALERTS_ITEM_ID: &str = "show-all-alerts";
/// "Hide All Alerts": enabled while at least one kind is shown.
pub const HIDE_ALL_ALERTS_ITEM_ID: &str = "hide-all-alerts";
/// Option + Command + A toggles all alerts (決定⑨). Both Show All and Hide All
/// carry it; only the enabled one takes the key (AppKit's key equivalents), so
/// the key hides all while any kind is shown and shows all when all are hidden.
pub const TOGGLE_ALL_ALERTS_ACCELERATOR: &str = "CmdOrCtrl+Alt+A";
/// Head of the id of a kind's check item: `alerts-kind:note` and so on.
pub const ALERT_KIND_ITEM_ID_PREFIX: &str = "alerts-kind:";
/// The five kinds of requirement #15, in this order (same as `ALERT_KINDS` there).
pub const ALERT_KINDS: [&str; 5] = ["note", "tip", "important", "warning", "caution"];
/// Events emitted to the focused window (no payload / the kind as payload).
/// Same spelling as the constants of `src/lib/alert-visibility.ts`.
pub const MENU_ALERTS_SHOW_ALL_EVENT: &str = "menu_alerts_show_all";
pub const MENU_ALERTS_HIDE_ALL_EVENT: &str = "menu_alerts_hide_all";
pub const MENU_ALERTS_TOGGLE_KIND_EVENT: &str = "menu_alerts_toggle_kind";
/// Event a window sends with `{ label, visibility: { note: bool, … } }` whenever
/// the app-wide alert settings may have changed (see [`listen_alerts_state`]).
pub const ALERTS_STATE_EVENT: &str = "alerts_state";

/// View ▸ Show Audio Spectrum (requirements.md #91 contract 11): a check item right
/// after Alerts, without an accelerator. The setting is app-wide (`localStorage`,
/// `src/lib/spectrum-visibility.ts`); the item is grey unless the front window
/// shows a video or audio document.
pub const SHOW_SPECTRUM_ITEM_ID: &str = "show-audio-spectrum";
/// Event emitted to the focused window for View ▸ Show Audio Spectrum (no payload).
/// Same spelling as `MENU_SHOW_SPECTRUM_EVENT` in `src/lib/spectrum-visibility.ts`.
pub const MENU_SHOW_SPECTRUM_EVENT: &str = "menu_show_spectrum";
/// Event a window sends with `{ label, shown, available }` (see [`listen_spectrum_state`]).
pub const SPECTRUM_STATE_EVENT: &str = "spectrum_state";

/// The id of the check item of `kind` in View ▸ Alerts.
pub fn alert_kind_item_id(kind: &str) -> String {
    format!("{ALERT_KIND_ITEM_ID_PREFIX}{kind}")
}

/// The kind of a View ▸ Alerts check item id; `None` for any other id.
pub fn alert_kind_of_item_id(id: &str) -> Option<&str> {
    let rest = id.strip_prefix(ALERT_KIND_ITEM_ID_PREFIX)?;
    ALERT_KINDS.iter().copied().find(|kind| *kind == rest)
}

/// The label of the check item of `kind` (the English canonical form).
pub fn alert_kind_label(kind: &str) -> Option<&'static str> {
    match kind {
        "note" => Some("Note"),
        "tip" => Some("Tip"),
        "important" => Some("Important"),
        "warning" => Some("Warning"),
        "caution" => Some("Caution"),
        _ => None,
    }
}

/// The id of the View ▸ Appearance ▸ Terminal item of `mode` (Issue #970).
pub fn terminal_theme_item_id(mode: &str) -> String {
    format!("{APPEARANCE_TERMINAL_ITEM_ID_PREFIX}{mode}")
}

/// The mode of a View ▸ Appearance ▸ Terminal item id; `None` for any other id.
pub fn terminal_theme_of_item_id(id: &str) -> Option<&str> {
    id.strip_prefix(APPEARANCE_TERMINAL_ITEM_ID_PREFIX).and_then(known_terminal_theme)
}

/// The English label of the Terminal item of `mode`.
pub fn terminal_theme_label(mode: &str) -> Option<&'static str> {
    match mode {
        "app" => Some("Same as App"),
        "light" => Some("Light"),
        "dark" => Some("Dark"),
        _ => None,
    }
}

/// The checks of the three Terminal items (in [`TERMINAL_THEMES`]' order) for
/// `mode`: the one chosen only. A value that is not one of the three is shown
/// as Same as App, which is what the terminal then does.
pub fn terminal_theme_checks(mode: &str) -> [bool; 3] {
    let shown = terminal_theme_in_effect(mode);
    TERMINAL_THEMES.map(|item| item == shown)
}

/// `mode` when it is one of [`TERMINAL_THEMES`], else `"app"`.
fn terminal_theme_in_effect(mode: &str) -> &'static str {
    known_terminal_theme(mode).unwrap_or(TERMINAL_THEMES[0])
}

/// Show All Alerts is enabled only while every kind is hidden (契約1).
pub fn show_all_alerts_enabled(shown: &[bool]) -> bool {
    !shown.iter().any(|s| *s)
}

/// Hide All Alerts is enabled while at least one kind is shown (契約1).
pub fn hide_all_alerts_enabled(shown: &[bool]) -> bool {
    shown.iter().any(|s| *s)
}

/// View ▸ Show Left Sidebar / Show Right Sidebar (requirements.md #92 契約6 の 1・契約21): check items right
/// after Reload File's separator. The layout of the side areas is app-wide and lives in the window
/// (`localStorage`, `src/lib/layout/persist.ts`); the window reports it with [`SIDE_LAYOUT_STATE_EVENT`].
pub const SHOW_LEFT_SIDEBAR_ITEM_ID: &str = "show-left-sidebar";
pub const SHOW_RIGHT_SIDEBAR_ITEM_ID: &str = "show-right-sidebar";
/// Option + Command + [ / ] (判断 (g)). Command + B stays Bold (requirement #74).
pub const SHOW_LEFT_SIDEBAR_ACCELERATOR: &str = "CmdOrCtrl+Alt+[";
pub const SHOW_RIGHT_SIDEBAR_ACCELERATOR: &str = "CmdOrCtrl+Alt+]";
/// Events emitted to the focused window (no payload). Same spelling as `src/lib/layout/side-layout-menu.ts`.
pub const MENU_SHOW_LEFT_SIDEBAR_EVENT: &str = "menu_show_left_sidebar";
pub const MENU_SHOW_RIGHT_SIDEBAR_EVENT: &str = "menu_show_right_sidebar";
/// View ▸ Panels ▸ (requirements.md #92 契約4 の 2・契約21): a check per panel, a separator and Reset Panel Layout.
pub const PANELS_MENU_ID: &str = "panels";
/// Head of the id of a panel's check item: `panel:explorer` and so on.
pub const PANEL_ITEM_ID_PREFIX: &str = "panel:";
pub const RESET_PANEL_LAYOUT_ITEM_ID: &str = "reset-panel-layout";
/// Event emitted to the focused window with the panel's id as payload.
pub const MENU_TOGGLE_PANEL_EVENT: &str = "menu_toggle_panel";
/// Event emitted to the focused window (no payload).
pub const MENU_RESET_PANEL_LAYOUT_EVENT: &str = "menu_reset_panel_layout";
/// Event a window sends with `{ left_shown, right_shown, panels: { explorer: bool, … } }` whenever the
/// app-wide layout changed (see [`listen_side_layout_state`]).
pub const SIDE_LAYOUT_STATE_EVENT: &str = "side_layout_state";
/// The panels of the registry (requirements.md #92 契約3), in the table's order. Same as `PANEL_IDS` of
/// `src/lib/layout/panel-registry.ts`.
pub const PANEL_IDS: [&str; 5] = ["explorer", "recent-files", "find-in-folder", "marks", "sessions"];

/// The id of the check item of `panel` in View ▸ Panels.
pub fn panel_item_id(panel: &str) -> String {
    format!("{PANEL_ITEM_ID_PREFIX}{panel}")
}

/// The panel of a View ▸ Panels check item id; `None` for any other id.
pub fn panel_of_item_id(id: &str) -> Option<&str> {
    let rest = id.strip_prefix(PANEL_ITEM_ID_PREFIX)?;
    PANEL_IDS.iter().copied().find(|panel| *panel == rest)
}

/// The English label of the check item of `panel` (契約21).
pub fn panel_menu_label(panel: &str) -> Option<&'static str> {
    match panel {
        "explorer" => Some("Explorer"),
        "recent-files" => Some("Recent Files"),
        "find-in-folder" => Some("Search"),
        "marks" => Some("Marks"),
        "sessions" => Some("Sessions"),
        _ => None,
    }
}

/// Whether `panel` is shown by default (契約3), i.e. its check at build time.
pub fn panel_default_shown(panel: &str) -> bool {
    matches!(panel, "explorer" | "recent-files" | "sessions")
}

/// Stable identifier for the Window submenu, so it can be found again after
/// the menu is installed (see [`attach_windows_menu_to_nsapp`]).
pub const WINDOW_MENU_ID: &str = "window-menu";

/// Stable identifier for the Help submenu (requirements.md #130 契約1), looked
/// up after `set_menu` to hand it to NSApp as *the* Help menu.
pub const HELP_MENU_ID: &str = "help-menu";

/// Stable identifier for Help ▸ Keyboard Shortcuts (requirements.md #130 契約1).
pub const KEYBOARD_SHORTCUTS_ITEM_ID: &str = "keyboard-shortcuts";

/// Accelerator for Keyboard Shortcuts: Command + / (requirements.md #130
/// 契約1 の 2). A code editor with the focus takes the key first, for its line
/// comments (`src/editor/code-keymap.ts`).
pub const KEYBOARD_SHORTCUTS_ACCELERATOR: &str = "CmdOrCtrl+/";

/// Event sent to one document window when Keyboard Shortcuts is clicked: it
/// opens the tab with the list. No payload. Same spelling as
/// `MENU_KEYBOARD_SHORTCUTS_EVENT` in `src/lib/layout/tab-menu.ts`.
pub const MENU_KEYBOARD_SHORTCUTS_EVENT: &str = "menu_keyboard_shortcuts";

/// The payload of [`WEB_MENU_STATE_EVENT`] (`src/lib/web-tab/menu.ts` の
/// `WebMenuState`): whether the sending window can open its repository / its
/// document on the web, and whether Find and Replace / Find in Folder apply
/// (not while a Web tab is in front, requirements.md #93 契約7 の 3).
#[derive(serde::Deserialize)]
struct WebMenuState {
    label: String,
    open_repository_on_web: bool,
    open_file_on_web: bool,
    find_replace: bool,
    find_in_folder: bool,
}

/// Keep File ▸ Open Repository on Web / Open File on Web (and their in Browser
/// twins, requirements.md #131 契約1) and Edit ▸ Find and Replace / Find in
/// Folder on the front window's report (requirements.md #93 契約2 の 1・2・契約7 の 3). Only the front window's report applies, as with
/// [`listen_tab_state`]. Find…, the zoom items and Print keep their own paths.
pub fn listen_web_menu_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(WEB_MENU_STATE_EVENT, move |event| {
        let state: WebMenuState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", WEB_MENU_STATE_EVENT, e);
                return;
            }
        };
        let front = focused_or_first_window(&handle).map(|w| w.label().to_string());
        if !raw_check_applies(front.as_deref(), &state.label) {
            return;
        }
        let Some(menu) = handle.menu() else {
            return;
        };
        for (id, enabled) in [
            (OPEN_REPOSITORY_ON_WEB_ITEM_ID, state.open_repository_on_web),
            (OPEN_REPOSITORY_IN_BROWSER_ITEM_ID, state.open_repository_on_web),
            (OPEN_FILE_ON_WEB_ITEM_ID, state.open_file_on_web),
            (OPEN_FILE_IN_BROWSER_ITEM_ID, state.open_file_on_web),
            (FIND_REPLACE_ITEM_ID, state.find_replace),
            (FIND_IN_FOLDER_ITEM_ID, state.find_in_folder),
        ] {
            let Some(item) = find_menu_item(&menu, id) else {
                continue;
            };
            if let Err(e) = item.set_enabled(enabled) {
                tracing::warn!("failed to set {} enabled={}: {}", id, enabled, e);
            }
        }
    });
}

/// Build the application's native menu bar.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    // Same items as `tauri::menu` makes, with their accelerators written down
    // for Help ▸ Keyboard Shortcuts (requirements.md #130 契約3 の 1).
    use crate::menu_accelerators::{CheckMenuItem, MenuItem, PredefinedMenuItem};

    // macOS の muda About ダイアログは `<version> (<short_version>)` の順で
    // 連結して表示する (NSApp 標準の `Version X (Y)` 慣習と field の対応は逆)。
    // 主表示の semver を `version` に、build 識別子を `short_version` に入れる。
    // `comments` にはビルド日時のみ載せる (macOS の About には出ない)。
    // 開発版 (要件87 契約2) は版の名前 `dev-<開発名> #<n>(日時)` を、About の
    // 下の行 (`copyright` の欄) に出す。release / dev は名前が空なので出さない。
    let build_name = env!("VELLIS_BUILD_NAME");
    let about_metadata = AboutMetadataBuilder::new()
        .name(Some("Vellis"))
        .version(Some(env!("CARGO_PKG_VERSION").to_string()))
        .short_version(Some(env!("VELLIS_BUILD_NUMBER").to_string()))
        .copyright((!build_name.is_empty()).then(|| build_name.to_string()))
        .comments(Some(format!("Built: {}", env!("VELLIS_BUILD_TIME"))))
        // 公開リポジトリを指す。開発は private の product-vellis で行うが、
        // 公開ユーザーがここを開くと 404 になるため (backlog #41)。
        .website(Some("https://github.com/firstfournotes/vellis".to_string()))
        .website_label(Some("GitHub".to_string()))
        .build();
    let about = PredefinedMenuItem::about(app, Some("About Vellis"), Some(about_metadata))?;
    // Check for Updates… sits right under About, above the first separator —
    // the usual place in macOS apps (requirements.md #67 契約6).
    let check_for_updates_item = MenuItem::with_id(
        app,
        CHECK_FOR_UPDATES_ITEM_ID,
        "Check for Updates…",
        true,
        None::<&str>,
    )?;
    // Settings… sits right under About, after its separator — where macOS apps
    // put it (requirements.md #65 契約6).
    let settings_item = MenuItem::with_id(
        app,
        SETTINGS_ITEM_ID,
        "Settings…",
        true,
        Some(SETTINGS_ACCELERATOR),
    )?;
    let install_cli = MenuItem::with_id(
        app,
        INSTALL_CLI_ITEM_ID,
        "Install 'vellis' Command in PATH",
        true,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;
    let hide = PredefinedMenuItem::hide(app, None)?;
    let hide_others = PredefinedMenuItem::hide_others(app, None)?;
    let show_all = PredefinedMenuItem::show_all(app, None)?;
    // Our own item (not `PredefinedMenuItem::quit`): the predefined one sends
    // `terminate:`, which ends the app without any event we could hold
    // (requirements.md #76 契約7).
    let quit = MenuItem::with_id(app, QUIT_ITEM_ID, "Quit Vellis", true, Some(QUIT_ACCELERATOR))?;

    let app_menu = Submenu::with_items(
        app,
        "Vellis",
        true,
        &[
            &about,
            &check_for_updates_item,
            &sep1,
            &settings_item,
            &install_cli,
            &sep2,
            &hide,
            &hide_others,
            &show_all,
            &sep3,
            &quit,
        ],
    )?;

    // File menu — New Window (requirements.md #12)、Open… / Open Folder…
    // (requirements.md #11) と `Print…`。macOS の慣習で File に置く方が
    // Cmd+N / Cmd+O / Cmd+P を探したユーザーが見つけやすい (issue #24)。
    // plugin-dialog は1つのダイアログでファイルとフォルダを同時に選ばせられ
    // ないので、Open の項目を2つに割っている。
    let new_window_item = MenuItem::with_id(
        app,
        NEW_WINDOW_ITEM_ID,
        "New Window",
        true,
        Some("CmdOrCtrl+N"),
    )?;
    // New Tab sits between New Window and Duplicate Window (requirements.md #62
    // 契約3), the way Safari lines up its "new" items.
    let new_tab_item = MenuItem::with_id(
        app,
        NEW_TAB_ITEM_ID,
        "New Tab",
        true,
        Some(NEW_TAB_ACCELERATOR),
    )?;
    // Duplicate Window sits right after New Window (requirements.md #34): the
    // two are the same gesture, one starting empty and one starting from what
    // this window already shows.
    let duplicate_window_item = MenuItem::with_id(
        app,
        DUPLICATE_WINDOW_ITEM_ID,
        "Duplicate Window",
        true,
        Some("CmdOrCtrl+Shift+N"),
    )?;
    // New Session… closes the "new" group, right after Duplicate Window (requirements.md #111 契約7: the one
    // entry for Claude Code / Codex / Terminal sessions, always in tmux).
    let new_session_item = MenuItem::with_id(app, NEW_SESSION_ITEM_ID, "New Session…", true, Some(NEW_SESSION_ACCELERATOR))?;
    // SSH Machines… right after New Session… (requirements.md #98 契約11 / (g)). No shortcut.
    let ssh_machines_item = MenuItem::with_id(app, SSH_MACHINES_ITEM_ID, "SSH Machines…", true, None::<&str>)?;
    // 要件93 契約2 の 4: 作る項目の後に区切りを置いて Web の項目をまとめる(ショートカットなし)。
    // 灰色は前面の窓の報告で決める(listen_web_menu_state)。
    let web_sep = PredefinedMenuItem::separator(app)?;
    let open_repository_on_web_item =
        MenuItem::with_id(app, OPEN_REPOSITORY_ON_WEB_ITEM_ID, "Open Repository on Web", true, None::<&str>)?;
    let open_repository_in_browser_item =
        MenuItem::with_id(app, OPEN_REPOSITORY_IN_BROWSER_ITEM_ID, "Open Repository in Browser", true, None::<&str>)?;
    let open_file_on_web_item = MenuItem::with_id(app, OPEN_FILE_ON_WEB_ITEM_ID, "Open File on Web", true, None::<&str>)?;
    let open_file_in_browser_item =
        MenuItem::with_id(app, OPEN_FILE_IN_BROWSER_ITEM_ID, "Open File in Browser", true, None::<&str>)?;
    let open_url_item = MenuItem::with_id(app, OPEN_URL_ITEM_ID, "Open URL…", true, None::<&str>)?;
    let new_window_sep = PredefinedMenuItem::separator(app)?;
    let open_file_item = MenuItem::with_id(
        app,
        OPEN_FILE_ITEM_ID,
        "Open…",
        true,
        Some("CmdOrCtrl+O"),
    )?;
    let open_folder_item = MenuItem::with_id(
        app,
        OPEN_FOLDER_ITEM_ID,
        "Open Folder…",
        true,
        Some("CmdOrCtrl+Shift+O"),
    )?;
    let file_sep = PredefinedMenuItem::separator(app)?;
    // Close Tab (Command + W) and Close Window (Shift + Command + W) sit after
    // the Open items and before Save — open, close, save, as Safari's and
    // Finder's File menus have it (requirements.md #92 契約21). Both always
    // enabled: a window with a single empty tab keeps that tab (契約10 の 1).
    let close_tab_item = MenuItem::with_id(app, CLOSE_TAB_ITEM_ID, "Close Tab", true, Some(CLOSE_TAB_ACCELERATOR))?;
    let close_window_item = MenuItem::with_id(app, CLOSE_WINDOW_ITEM_ID, "Close Window", true, Some(CLOSE_WINDOW_ACCELERATOR))?;
    let close_sep = PredefinedMenuItem::separator(app)?;
    // Save sits between the Open items and Print, where macOS puts it
    // (requirements.md #48 契約⑤). Enabled unconditionally, like the zoom
    // items: the menu does not know whether anything is being edited, and a
    // window with nothing to save simply ignores the event.
    let save_item = MenuItem::with_id(app, SAVE_ITEM_ID, "Save", true, Some(SAVE_ACCELERATOR))?;
    // Save As… right after Save (requirements.md #89 契約1). Enabled like Save:
    // the window decides whether it does anything (an editable document) or
    // ignores the event.
    let save_as_item = MenuItem::with_id(app, SAVE_AS_ITEM_ID, "Save As…", true, Some(SAVE_AS_ACCELERATOR))?;
    let save_sep = PredefinedMenuItem::separator(app)?;
    let print_item = MenuItem::with_id(
        app,
        PRINT_ITEM_ID,
        "Print…",
        true,
        Some("CmdOrCtrl+P"),
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &new_window_item,
            &new_tab_item,
            &duplicate_window_item,
            &new_session_item,
            &ssh_machines_item,
            &web_sep,
            &open_repository_on_web_item,
            &open_repository_in_browser_item,
            &open_file_on_web_item,
            &open_file_in_browser_item,
            &open_url_item,
            &new_window_sep,
            &open_file_item,
            &open_folder_item,
            &file_sep,
            &close_tab_item,
            &close_window_item,
            &close_sep,
            &save_item,
            &save_as_item,
            &save_sep,
            &print_item,
        ],
    )?;

    // Standard macOS Edit menu. Cut/Copy/Paste/Undo/Redo must be present:
    // on WKWebView, Cmd+V and macOS dictation insert text through the
    // responder chain via these menu items' native selectors (`paste:`
    // etc.). Without Paste, raw keystrokes still reach the focused field
    // (typing works) but pasting and voice input silently no-op
    // (issue #45). `select_all` was already here; the rest restore the
    // full standard editing surface.
    let undo = PredefinedMenuItem::undo(app, None)?;
    let redo = PredefinedMenuItem::redo(app, None)?;
    let edit_sep = PredefinedMenuItem::separator(app)?;
    let cut = PredefinedMenuItem::cut(app, None)?;
    let copy = PredefinedMenuItem::copy(app, None)?;
    let paste = PredefinedMenuItem::paste(app, None)?;
    let select_all = PredefinedMenuItem::select_all(app, None)?;
    // The separator after the standard block, in front of Find…. (Edit ▸ Edit
    // went with the current editing: a document is editable as soon as it is
    // open — requirements.md #74 契約3・(ad).)
    let edit_mode_sep = PredefinedMenuItem::separator(app)?;
    // 文書内検索 (requirements.md #54 契約①). Sits next to Edit, after the
    // standard block, so the macOS ordering every app shares stays where users
    // expect it. Enabled unconditionally, like Edit and Save: only the window
    // knows whether what it displays has any text to search, so a PDF or an
    // image window simply ignores the event.
    let find_item = MenuItem::with_id(app, FIND_ITEM_ID, "Find…", true, Some(FIND_ACCELERATOR))?;
    // Find and Replace… (requirements.md #74 第3段 3-12): right after Find….
    let find_replace_item = MenuItem::with_id(app, FIND_REPLACE_ITEM_ID, "Find and Replace…", true, Some(FIND_REPLACE_ACCELERATOR))?;
    // フォルダ横断検索 (requirements.md #55 契約①). Directly after Find…, the
    // in-document search it builds on. Enabled unconditionally: a window with no
    // root open (the history picker) simply ignores the event.
    let find_in_folder_item = MenuItem::with_id(
        app,
        FIND_IN_FOLDER_ITEM_ID,
        "Find in Folder…",
        true,
        Some(FIND_IN_FOLDER_ACCELERATOR),
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &undo,
            &redo,
            &edit_sep,
            &cut,
            &copy,
            &paste,
            &select_all,
            &edit_mode_sep,
            &find_item,
            &find_replace_item,
            &find_in_folder_item,
        ],
    )?;
    // Format (requirements.md #74 契約8・判断 4): between Edit and View, the way
    // macOS text apps place it. Always built (契約21: the editor is a regular feature).
    let format_bold_item = MenuItem::with_id(app, FORMAT_BOLD_ITEM_ID, "Bold", true, Some(FORMAT_BOLD_ACCELERATOR))?;
    let format_italic_item = MenuItem::with_id(app, FORMAT_ITALIC_ITEM_ID, "Italic", true, Some(FORMAT_ITALIC_ACCELERATOR))?;
    let format_strikethrough_item = MenuItem::with_id(app, FORMAT_STRIKETHROUGH_ITEM_ID, "Strikethrough", true, Some(FORMAT_STRIKETHROUGH_ACCELERATOR))?;
    let format_inline_code_item = MenuItem::with_id(app, FORMAT_INLINE_CODE_ITEM_ID, "Inline Code", true, Some(FORMAT_INLINE_CODE_ACCELERATOR))?;
    let format_link_item = MenuItem::with_id(app, FORMAT_LINK_ITEM_ID, "Link…", true, Some(FORMAT_LINK_ACCELERATOR))?;
    let format_body_text_item = MenuItem::with_id(app, FORMAT_BODY_TEXT_ITEM_ID, "Body Text", true, Some(FORMAT_BODY_TEXT_ACCELERATOR))?;
    let format_heading_1_item = MenuItem::with_id(app, FORMAT_HEADING_1_ITEM_ID, "Heading 1", true, Some(FORMAT_HEADING_1_ACCELERATOR))?;
    let format_heading_2_item = MenuItem::with_id(app, FORMAT_HEADING_2_ITEM_ID, "Heading 2", true, Some(FORMAT_HEADING_2_ACCELERATOR))?;
    let format_heading_3_item = MenuItem::with_id(app, FORMAT_HEADING_3_ITEM_ID, "Heading 3", true, Some(FORMAT_HEADING_3_ACCELERATOR))?;
    let format_heading_4_item = MenuItem::with_id(app, FORMAT_HEADING_4_ITEM_ID, "Heading 4", true, Some(FORMAT_HEADING_4_ACCELERATOR))?;
    let format_heading_5_item = MenuItem::with_id(app, FORMAT_HEADING_5_ITEM_ID, "Heading 5", true, Some(FORMAT_HEADING_5_ACCELERATOR))?;
    let format_heading_6_item = MenuItem::with_id(app, FORMAT_HEADING_6_ITEM_ID, "Heading 6", true, Some(FORMAT_HEADING_6_ACCELERATOR))?;
    let format_bulleted_list_item = MenuItem::with_id(app, FORMAT_BULLETED_LIST_ITEM_ID, "Bulleted List", true, Some(FORMAT_BULLETED_LIST_ACCELERATOR))?;
    let format_numbered_list_item = MenuItem::with_id(app, FORMAT_NUMBERED_LIST_ITEM_ID, "Numbered List", true, Some(FORMAT_NUMBERED_LIST_ACCELERATOR))?;
    let format_task_list_item = MenuItem::with_id(app, FORMAT_TASK_LIST_ITEM_ID, "Task List", true, Some(FORMAT_TASK_LIST_ACCELERATOR))?;
    let format_quote_item = MenuItem::with_id(app, FORMAT_QUOTE_ITEM_ID, "Quote", true, Some(FORMAT_QUOTE_ACCELERATOR))?;
    let format_code_block_item = MenuItem::with_id(app, FORMAT_CODE_BLOCK_ITEM_ID, "Code Block", true, Some(FORMAT_CODE_BLOCK_ACCELERATOR))?;
    let format_alert_note_item = MenuItem::with_id(app, FORMAT_ALERT_NOTE_ITEM_ID, "Note", true, None::<&str>)?;
    let format_alert_tip_item = MenuItem::with_id(app, FORMAT_ALERT_TIP_ITEM_ID, "Tip", true, None::<&str>)?;
    let format_alert_important_item = MenuItem::with_id(app, FORMAT_ALERT_IMPORTANT_ITEM_ID, "Important", true, None::<&str>)?;
    let format_alert_warning_item = MenuItem::with_id(app, FORMAT_ALERT_WARNING_ITEM_ID, "Warning", true, None::<&str>)?;
    let format_alert_caution_item = MenuItem::with_id(app, FORMAT_ALERT_CAUTION_ITEM_ID, "Caution", true, None::<&str>)?;
    let format_indent_item = MenuItem::with_id(app, FORMAT_INDENT_ITEM_ID, "Increase Indent", true, Some(FORMAT_INDENT_ACCELERATOR))?;
    let format_outdent_item = MenuItem::with_id(app, FORMAT_OUTDENT_ITEM_ID, "Decrease Indent", true, Some(FORMAT_OUTDENT_ACCELERATOR))?;
    let format_insert_table_item = MenuItem::with_id(app, FORMAT_INSERT_TABLE_ITEM_ID, "Table", true, None::<&str>)?;
    let format_insert_rule_item = MenuItem::with_id(app, FORMAT_INSERT_RULE_ITEM_ID, "Horizontal Rule", true, None::<&str>)?;
    let format_insert_footnote_item = MenuItem::with_id(app, FORMAT_INSERT_FOOTNOTE_ITEM_ID, "Footnote", true, None::<&str>)?;
    let format_insert_image_item = MenuItem::with_id(app, FORMAT_INSERT_IMAGE_ITEM_ID, "Image…", true, None::<&str>)?;
    let format_clear_item = MenuItem::with_id(app, FORMAT_CLEAR_ITEM_ID, "Clear Formatting", true, None::<&str>)?;
    // Format ▸ Table ▸ (第3段 3-2): no accelerators (3-9).
    let format_table_row_above_item = MenuItem::with_id(app, FORMAT_TABLE_ROW_ABOVE_ITEM_ID, "Insert Row Above", true, None::<&str>)?;
    let format_table_row_below_item = MenuItem::with_id(app, FORMAT_TABLE_ROW_BELOW_ITEM_ID, "Insert Row Below", true, None::<&str>)?;
    let format_table_column_left_item = MenuItem::with_id(app, FORMAT_TABLE_COLUMN_LEFT_ITEM_ID, "Insert Column Left", true, None::<&str>)?;
    let format_table_column_right_item = MenuItem::with_id(app, FORMAT_TABLE_COLUMN_RIGHT_ITEM_ID, "Insert Column Right", true, None::<&str>)?;
    let format_table_delete_row_item = MenuItem::with_id(app, FORMAT_TABLE_DELETE_ROW_ITEM_ID, "Delete Row", true, None::<&str>)?;
    let format_table_delete_column_item = MenuItem::with_id(app, FORMAT_TABLE_DELETE_COLUMN_ITEM_ID, "Delete Column", true, None::<&str>)?;
    let format_table_delete_item = MenuItem::with_id(app, FORMAT_TABLE_DELETE_ITEM_ID, "Delete Table", true, None::<&str>)?;
    let format_table_sep = PredefinedMenuItem::separator(app)?;
    let format_sep1 = PredefinedMenuItem::separator(app)?;
    let format_sep2 = PredefinedMenuItem::separator(app)?;
    let format_sep3 = PredefinedMenuItem::separator(app)?;
    let format_sep4 = PredefinedMenuItem::separator(app)?;
    let format_sep5 = PredefinedMenuItem::separator(app)?;
    let format_alert_menu = Submenu::with_id_and_items(app, FORMAT_ALERT_MENU_ID, "Alert", true, &[&format_alert_note_item, &format_alert_tip_item, &format_alert_important_item, &format_alert_warning_item, &format_alert_caution_item])?;
    let format_insert_menu = Submenu::with_id_and_items(app, FORMAT_INSERT_MENU_ID, "Insert", true, &[&format_insert_table_item, &format_insert_rule_item, &format_insert_footnote_item, &format_insert_image_item])?;
    let format_table_menu = Submenu::with_id_and_items(app, FORMAT_TABLE_MENU_ID, "Table", true, &[&format_table_row_above_item, &format_table_row_below_item, &format_table_column_left_item, &format_table_column_right_item, &format_table_sep, &format_table_delete_row_item, &format_table_delete_column_item, &format_table_delete_item])?;
    let format_menu = Submenu::with_items(
        app,
        "Format",
        true,
        &[
            &format_bold_item,
            &format_italic_item,
            &format_strikethrough_item,
            &format_inline_code_item,
            &format_link_item,
            &format_sep1,
            &format_body_text_item,
            &format_heading_1_item,
            &format_heading_2_item,
            &format_heading_3_item,
            &format_heading_4_item,
            &format_heading_5_item,
            &format_heading_6_item,
            &format_sep2,
            &format_bulleted_list_item,
            &format_numbered_list_item,
            &format_task_list_item,
            &format_quote_item,
            &format_code_block_item,
            &format_alert_menu,
            &format_sep3,
            &format_indent_item,
            &format_outdent_item,
            &format_sep4,
            &format_insert_menu,
            &format_table_menu,
            &format_sep5,
            &format_clear_item,
        ],
    )?;

    let minimize = PredefinedMenuItem::minimize(app, None)?;
    // Tab switching (requirements.md #92 契約7 の 4): between the tabs of the
    // front window's focused group. Enabled unconditionally: a group with a
    // single tab simply has nowhere to move. Close Window moved to the File
    // menu (契約21).
    let tab_sep = PredefinedMenuItem::separator(app)?;
    let previous_tab_item = MenuItem::with_id(
        app,
        PREVIOUS_TAB_ITEM_ID,
        "Show Previous Tab",
        true,
        Some(PREVIOUS_TAB_ACCELERATOR),
    )?;
    let next_tab_item = MenuItem::with_id(
        app,
        NEXT_TAB_ITEM_ID,
        "Show Next Tab",
        true,
        Some(NEXT_TAB_ACCELERATOR),
    )?;
    // Moving the current tab out to a window of its own (requirements.md #92
    // 契約17 の 3), right after the tab switching. No accelerator (契約21).
    let move_tab_to_new_window_item = MenuItem::with_id(
        app,
        MOVE_TAB_TO_NEW_WINDOW_ITEM_ID,
        "Move Tab to New Window",
        true,
        None::<&str>,
    )?;
    // The groups of the Main Area (requirements.md #92 契約11 の 6・契約21 段 3):
    // Focus Group 1 to 9 (Command + N, counted from the top left) and the
    // neighbour in each direction (Option + Command + arrow). Always enabled: a
    // window with fewer groups simply ignores the event.
    let group_sep = PredefinedMenuItem::separator(app)?;
    let direction_sep = PredefinedMenuItem::separator(app)?;
    let focus_group_left_item = MenuItem::with_id(app, FOCUS_GROUP_LEFT_ITEM_ID, "Focus Group Left", true, Some(FOCUS_GROUP_LEFT_ACCELERATOR))?;
    let focus_group_right_item = MenuItem::with_id(app, FOCUS_GROUP_RIGHT_ITEM_ID, "Focus Group Right", true, Some(FOCUS_GROUP_RIGHT_ACCELERATOR))?;
    let focus_group_above_item = MenuItem::with_id(app, FOCUS_GROUP_ABOVE_ITEM_ID, "Focus Group Above", true, Some(FOCUS_GROUP_ABOVE_ACCELERATOR))?;
    let focus_group_below_item = MenuItem::with_id(app, FOCUS_GROUP_BELOW_ITEM_ID, "Focus Group Below", true, Some(FOCUS_GROUP_BELOW_ACCELERATOR))?;
    // The one Agents window (requirements.md #94 契約1), behind a separator,
    // at the very bottom of the Window menu (after the Focus Group items).
    // The check follows whether the window is shown (sync_agents_item); it
    // starts unchecked, and the launch puts it right.
    let agents_sep = PredefinedMenuItem::separator(app)?;
    let agents_item = CheckMenuItem::with_id(app, AGENTS_ITEM_ID, "Agents", true, false, Some(AGENTS_ACCELERATOR))?;
    let window_menu = Submenu::with_id_and_items(
        app,
        WINDOW_MENU_ID,
        "Window",
        true,
        &[
            &minimize,
            &tab_sep,
            &previous_tab_item,
            &next_tab_item,
            &move_tab_to_new_window_item,
            &group_sep,
        ],
    )?;
    for n in 1..=9 {
        window_menu.append(&focus_group_item(app, n)?)?;
    }
    window_menu.append_items(&[&direction_sep, &focus_group_left_item, &focus_group_right_item, &focus_group_above_item, &focus_group_below_item])?;
    window_menu.append_items(&[&agents_sep, &agents_item])?;

    // View menu — the zoom items (requirements.md #36) sit at the top, the way
    // macOS browsers arrange them, with Toggle Developer Tools kept at the
    // bottom behind a separator. All three are enabled unconditionally
    // (contract ⑧): the menu does not know which viewer is on screen, and a
    // non-text viewer simply ignores the event.
    //
    // Reload File sits at the top, behind its own separator
    // (requirements.md #80 契約 2), where Safari's View menu keeps Reload Page.
    // Always enabled: a window with no document simply ignores the event.
    let reload_file_item = MenuItem::with_id(
        app,
        RELOAD_FILE_ITEM_ID,
        "Reload File",
        true,
        Some(RELOAD_FILE_ACCELERATOR),
    )?;
    let view_reload_sep = PredefinedMenuItem::separator(app)?;
    // Requirement #92 stage 1: the side areas. Show Left Sidebar is checked at build (the left side is open by
    // default) and Show Right Sidebar is not (the right side is collapsed); the window's `side_layout_state`
    // brings them and the Panels checks in line afterwards.
    let show_left_sidebar_item = CheckMenuItem::with_id(app, SHOW_LEFT_SIDEBAR_ITEM_ID, "Show Left Sidebar", true, true, Some(SHOW_LEFT_SIDEBAR_ACCELERATOR))?;
    let show_right_sidebar_item = CheckMenuItem::with_id(app, SHOW_RIGHT_SIDEBAR_ITEM_ID, "Show Right Sidebar", true, false, Some(SHOW_RIGHT_SIDEBAR_ACCELERATOR))?;
    let panel_explorer_item = panel_item(app, "explorer")?;
    let panel_recent_files_item = panel_item(app, "recent-files")?;
    let panel_search_item = panel_item(app, "find-in-folder")?;
    // Sessions after Search (requirements.md #111 契約1: the tmux and Agents panels became one).
    let panel_sessions_item = panel_item(app, "sessions")?;
    let panels_sep = PredefinedMenuItem::separator(app)?;
    let reset_panel_layout_item = MenuItem::with_id(app, RESET_PANEL_LAYOUT_ITEM_ID, "Reset Panel Layout", true, None::<&str>)?;
    let panels_menu = Submenu::with_id_and_items(app, PANELS_MENU_ID, "Panels", true, &[&panel_explorer_item, &panel_recent_files_item, &panel_search_item, &panel_sessions_item, &panels_sep, &reset_panel_layout_item])?;
    insert_marks_panel_item(app, &panels_menu)?;
    let view_sidebar_sep = PredefinedMenuItem::separator(app)?;
    // Requirement #92 stage 3a: split the focused group of the Main Area (契約11 の 1). Greyed out by the window's
    // `tab_state` report while the group is too small to split (契約11 の 3).
    let split_right_item = MenuItem::with_id(app, SPLIT_RIGHT_ITEM_ID, "Split Right", true, Some(SPLIT_RIGHT_ACCELERATOR))?;
    let split_down_item = MenuItem::with_id(app, SPLIT_DOWN_ITEM_ID, "Split Down", true, Some(SPLIT_DOWN_ACCELERATOR))?;
    // Requirement #92 stage 4 (af)(ag): maximize the focused group ⇄ bring the others back. Greyed out by the
    // window's `tab_state` report while there is only one group.
    let maximize_group_item = MenuItem::with_id(app, MAXIMIZE_GROUP_ITEM_ID, "Maximize Group", true, Some(MAXIMIZE_GROUP_ACCELERATOR))?;
    let branches_item = MenuItem::with_id(app, BRANCHES_ITEM_ID, "Branches", true, None::<&str>)?;
    let view_split_sep = PredefinedMenuItem::separator(app)?;
    // Appearance and Toggle Full Width sit under the sidebar items, above the zoom
    // ones, so the items about the look stay together (requirements.md #56
    // 契約 3・4, 2026-11-02 由谷決定). Appearance holds the mode (Light / Dark /
    // System) and, behind a separator, the theme: the built-in Default and the
    // files of ~/.config/vellis/themes/ (由谷決定 8). None of them carries a check
    // mark; choosing a theme rewrites `appearance.theme` in settings.json.
    let appearance_light_item = MenuItem::with_id(
        app,
        APPEARANCE_LIGHT_ITEM_ID,
        "Light",
        true,
        None::<&str>,
    )?;
    let appearance_dark_item = MenuItem::with_id(
        app,
        APPEARANCE_DARK_ITEM_ID,
        "Dark",
        true,
        None::<&str>,
    )?;
    let appearance_system_item = MenuItem::with_id(
        app,
        APPEARANCE_SYSTEM_ITEM_ID,
        "System",
        true,
        None::<&str>,
    )?;
    // Terminal ▸ (Issue #970) follows the modes: the colours of the terminal
    // alone, checked on what settings.json holds when the menu is built.
    let terminal_in_effect = terminal_theme_now(app);
    let appearance_terminal_app_item = terminal_theme_item(app, "app", &terminal_in_effect)?;
    let appearance_terminal_light_item = terminal_theme_item(app, "light", &terminal_in_effect)?;
    let appearance_terminal_dark_item = terminal_theme_item(app, "dark", &terminal_in_effect)?;
    let appearance_terminal_menu = Submenu::with_id_and_items(
        app,
        APPEARANCE_TERMINAL_MENU_ID,
        "Terminal",
        true,
        &[&appearance_terminal_app_item, &appearance_terminal_light_item, &appearance_terminal_dark_item],
    )?;
    let appearance_theme_sep = PredefinedMenuItem::separator(app)?;
    let appearance_default_item = MenuItem::with_id(
        app,
        APPEARANCE_DEFAULT_THEME_ITEM_ID,
        "Default",
        true,
        None::<&str>,
    )?;
    // Export Default Theme… closes the submenu behind its own separator
    // (requirements.md #56 AC-56-23): it writes the Default theme into
    // themes/ and opens it, all in Rust like Settings….
    let appearance_export_sep = PredefinedMenuItem::separator(app)?;
    let export_default_theme_item = MenuItem::with_id(
        app,
        EXPORT_DEFAULT_THEME_ITEM_ID,
        "Export Default Theme…",
        true,
        None::<&str>,
    )?;
    let appearance_menu = Submenu::with_id_and_items(
        app,
        APPEARANCE_MENU_ID,
        "Appearance",
        true,
        &[
            &appearance_light_item,
            &appearance_dark_item,
            &appearance_system_item,
            &appearance_terminal_menu,
            &appearance_theme_sep,
            &appearance_default_item,
            &appearance_export_sep,
            &export_default_theme_item,
        ],
    )?;
    // The files of themes/ go right under Default, before the separator of
    // Export (the same items `rebuild_theme_items` makes when themes/ changes).
    for (offset, name) in crate::theme::installed_themes().names.iter().enumerate() {
        appearance_menu.insert(&theme_item(app, name)?, THEME_LIST_START + offset)?;
    }
    let toggle_full_width_item = MenuItem::with_id(
        app,
        TOGGLE_FULL_WIDTH_ITEM_ID,
        "Toggle Full Width",
        true,
        None::<&str>,
    )?;
    let raw_source_item = CheckMenuItem::with_id(app, RAW_SOURCE_ITEM_ID, "Raw Source", true, false, Some(RAW_SOURCE_ACCELERATOR))?;
    // 第4段 4-2(4-5): the formatting toolbar, hidden by default, no accelerator.
    let show_format_toolbar_item = CheckMenuItem::with_id(app, SHOW_FORMAT_TOOLBAR_ITEM_ID, "Show Formatting Toolbar", true, false, None::<&str>)?;
    // 要件#90 契約1: View ▸ Alerts. Built with everything shown (the default);
    // the window's `alerts_state` brings the checks and the enabled items in line.
    let show_all_alerts_item = MenuItem::with_id(app, SHOW_ALL_ALERTS_ITEM_ID, "Show All Alerts", false, Some(TOGGLE_ALL_ALERTS_ACCELERATOR))?;
    let hide_all_alerts_item = MenuItem::with_id(app, HIDE_ALL_ALERTS_ITEM_ID, "Hide All Alerts", true, Some(TOGGLE_ALL_ALERTS_ACCELERATOR))?;
    let alerts_kind_sep = PredefinedMenuItem::separator(app)?;
    let alerts_note_item = alert_kind_item(app, "note")?;
    let alerts_tip_item = alert_kind_item(app, "tip")?;
    let alerts_important_item = alert_kind_item(app, "important")?;
    let alerts_warning_item = alert_kind_item(app, "warning")?;
    let alerts_caution_item = alert_kind_item(app, "caution")?;
    let alerts_menu = Submenu::with_id_and_items(app, ALERTS_MENU_ID, "Alerts", true, &[&show_all_alerts_item, &hide_all_alerts_item, &alerts_kind_sep, &alerts_note_item, &alerts_tip_item, &alerts_important_item, &alerts_warning_item, &alerts_caution_item])?;
    // Requirement #91 contract 11: grey until a window reports a video / audio document, checked (shown by default).
    let show_spectrum_item = CheckMenuItem::with_id(app, SHOW_SPECTRUM_ITEM_ID, "Show Audio Spectrum", false, true, None::<&str>)?;
    let view_chrome_sep = PredefinedMenuItem::separator(app)?;
    let zoom_in_item = MenuItem::with_id(
        app,
        ZOOM_IN_ITEM_ID,
        "Zoom In",
        true,
        Some(ZOOM_IN_ACCELERATOR),
    )?;
    let zoom_out_item = MenuItem::with_id(
        app,
        ZOOM_OUT_ITEM_ID,
        "Zoom Out",
        true,
        Some(ZOOM_OUT_ACCELERATOR),
    )?;
    let actual_size_item = MenuItem::with_id(
        app,
        ACTUAL_SIZE_ITEM_ID,
        "Actual Size",
        true,
        Some(ACTUAL_SIZE_ACCELERATOR),
    )?;
    let view_sep = PredefinedMenuItem::separator(app)?;
    let toggle_devtools = MenuItem::with_id(
        app,
        TOGGLE_DEVTOOLS_ITEM_ID,
        "Toggle Developer Tools",
        true,
        Some("CmdOrCtrl+Alt+I"),
    )?;
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &reload_file_item,
            &view_reload_sep,
            &show_left_sidebar_item,
            &show_right_sidebar_item,
            &panels_menu,
            &view_sidebar_sep,
            &split_right_item,
            &split_down_item,
            &maximize_group_item,
            &branches_item,
            &view_split_sep,
            &appearance_menu,
            &toggle_full_width_item,
            &raw_source_item,
            &show_format_toolbar_item,
            &alerts_menu,
            &show_spectrum_item,
            &view_chrome_sep,
            &zoom_in_item,
            &zoom_out_item,
            &actual_size_item,
            &view_sep,
            &toggle_devtools,
        ],
    )?;
    hide_devtools_items_unless_enabled(&view_menu, &[&view_sep, &toggle_devtools])?;

    // Go menu (requirements.md #60 契約①・追補c = 2026-09-20 由谷「新たに "Go"
    // メニューを追加して、そこに入れてください」). One item for now, and the place
    // where Back / Forward / Enclosing Folder would go later. Finder puts its Go
    // menu between View and Window, so the bar reads App / File / Edit / View /
    // Go / Window. Enabled unconditionally, like Save and the zoom items: only
    // the window knows whether it has a root to jump inside, and a window showing
    // the history picker ignores the event.
    let go_to_item =
        MenuItem::with_id(app, GO_TO_ITEM_ID, "Go to Path…", true, Some(GO_TO_ACCELERATOR))?;
    // Recent Files sits right under Go to Path… (requirements.md #64 契約5). No
    // ellipsis: it opens the Explorer's Recent Files section, not a dialog.
    let recent_files_item = MenuItem::with_id(
        app,
        RECENT_FILES_ITEM_ID,
        "Recent Files",
        true,
        Some(RECENT_FILES_ACCELERATOR),
    )?;
    // Dashboard (requirements.md #83 契約3・(v)) comes last, behind a separator
    // of its own: it swaps the whole window view rather than moving inside the
    // root. No ellipsis — it is not a dialog. Always enabled, like the two above.
    let go_dashboard_sep = PredefinedMenuItem::separator(app)?;
    let dashboard_item =
        MenuItem::with_id(app, DASHBOARD_ITEM_ID, "Dashboard", true, Some(DASHBOARD_ACCELERATOR))?;
    let go_menu = Submenu::with_items(
        app,
        "Go",
        true,
        &[&go_to_item, &recent_files_item, &go_dashboard_sep, &dashboard_item],
    )?;

    // Help comes last, the usual place on macOS (requirements.md #130 契約1).
    let keyboard_shortcuts_item =
        MenuItem::with_id(app, KEYBOARD_SHORTCUTS_ITEM_ID, "Keyboard Shortcuts", true, Some(KEYBOARD_SHORTCUTS_ACCELERATOR))?;
    let help_menu = Submenu::with_id_and_items(app, HELP_MENU_ID, "Help", true, &[&keyboard_shortcuts_item])?;

    let menu = Menu::with_items(
        app,
        &[
            &app_menu,
            &file_menu,
            &edit_menu,
            &format_menu,
            &view_menu,
            &go_menu,
            &window_menu,
            &help_menu,
        ],
    )?;
    Ok(menu)
}

/// Position of the first theme of `themes/` in View ▸ Appearance: after Light,
/// Dark, System, Terminal, the separator and Default.
const THEME_LIST_START: usize = 6;

/// The View ▸ Appearance item of the user's theme `name` (a file stem of
/// `themes/`, labelled as it is).
fn theme_item<R: Runtime>(app: &AppHandle<R>, name: &str) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(
        app,
        format!("{APPEARANCE_THEME_ITEM_PREFIX}{name}"),
        name,
        true,
        None::<&str>,
    )
}

/// The View ▸ Appearance ▸ Terminal check item of `mode` (Issue #970):
/// enabled, checked when `current` (the setting in effect) chooses it, no
/// accelerator. The single place the three Terminal items are made.
fn terminal_theme_item<R: Runtime>(app: &AppHandle<R>, mode: &str, current: &str) -> tauri::Result<CheckMenuItem<R>> {
    CheckMenuItem::with_id(app, terminal_theme_item_id(mode), terminal_theme_label(mode).unwrap_or(mode), true, mode == terminal_theme_in_effect(current), None::<&str>)
}

/// The View ▸ Alerts check item of `kind`: enabled, checked (shown by default),
/// no accelerator. The single place the five kind items are made.
fn alert_kind_item<R: Runtime>(app: &AppHandle<R>, kind: &str) -> tauri::Result<CheckMenuItem<R>> {
    CheckMenuItem::with_id(app, alert_kind_item_id(kind), alert_kind_label(kind).unwrap_or(kind), true, true, None::<&str>)
}

/// The View ▸ Panels check item of `panel`: enabled, checked when the panel is shown by default, no
/// accelerator. The single place the panel items are made.
/// Window ▸ Focus Group `n` (requirements.md #92 契約11 の 6): Command + N.
fn focus_group_item<R: Runtime>(app: &AppHandle<R>, n: u8) -> tauri::Result<MenuItem<R>> {
    crate::menu_accelerators::MenuItem::with_id(app, focus_group_item_id(n), format!("Focus Group {n}"), true, Some(focus_group_accelerator(n)))
}

fn panel_item<R: Runtime>(app: &AppHandle<R>, panel: &str) -> tauri::Result<CheckMenuItem<R>> {
    CheckMenuItem::with_id(app, panel_item_id(panel), panel_menu_label(panel).unwrap_or(panel), true, panel_default_shown(panel), None::<&str>)
}

/// Whether View ▸ Toggle Developer Tools (and the Web inspector itself) is there on `channel` (Issue #810): the
/// `devtools_menu` flag — true only for channel=dev with dev-features compiled (a kind=dev flag ignores
/// `VELLIS_FLAGS` and the ops kill).
pub fn devtools_item_shown(channel: crate::channel::Channel, dev_features_compiled: bool) -> bool {
    crate::features::resolve_by_name(crate::features::DEVTOOLS_MENU, channel, dev_features_compiled, &[], false)
}

/// The Marks panel exists in the development build only (requirements.md #92 契約3): its check goes right
/// after Search (before Agents and tmux, the table's order) when `ai_marks` is on. Kept out of [`build`], which reads no flag
/// (requirement #74 2-5).
fn insert_marks_panel_item<R: Runtime>(app: &AppHandle<R>, panels_menu: &Submenu<R>) -> tauri::Result<()> {
    if crate::features::is_enabled(crate::features::AI_MARKS) {
        panels_menu.insert(&panel_item(app, "marks")?, 3)?;
    }
    Ok(())
}

/// Toggle Developer Tools and the separator above it stay in a local dev build only (Issue #810): they are
/// taken off View when `devtools_menu` is off (anything but channel=dev with dev-features compiled), where the
/// webviews have no inspector either (they are built with `devtools` off). Kept out of [`build`], which reads
/// no flag (requirement #74 2-5).
fn hide_devtools_items_unless_enabled<R: Runtime>(
    view_menu: &Submenu<R>,
    items: &[&dyn IsMenuItem<R>],
) -> tauri::Result<()> {
    if !crate::features::is_enabled(crate::features::DEVTOOLS_MENU) {
        for item in items {
            view_menu.remove(*item)?;
        }
    }
    Ok(())
}

/// Replace the theme list of View ▸ Appearance with `names` — called when the
/// files of `themes/` changed (requirements.md #56 契約 3). The items before
/// it (the modes, the separator, Default) stay. The separator and Export
/// Default Theme… after it are taken off and appended again behind the new
/// list, so Export stays the last item. Failures are logged: a stale list
/// still works, and a theme can be chosen in settings.json too.
pub fn rebuild_theme_items<R: Runtime>(app: &AppHandle<R>, names: &[String]) {
    let Some(appearance) = appearance_submenu(app) else {
        tracing::warn!("Appearance submenu '{}' not found in the app menu", APPEARANCE_MENU_ID);
        return;
    };
    let items = appearance.items().unwrap_or_default();
    // Export Default Theme… and the separator right above it.
    let tail: Vec<_> = match items
        .iter()
        .position(|item| item.id().as_ref() == EXPORT_DEFAULT_THEME_ITEM_ID)
    {
        Some(at) if at > 0 && items[at - 1].as_predefined_menuitem().is_some() => {
            items[at - 1..=at].to_vec()
        }
        Some(at) => vec![items[at].clone()],
        None => Vec::new(),
    };
    for item in &items {
        let id = item.id().as_ref();
        let theme = id.starts_with(APPEARANCE_THEME_ITEM_PREFIX) && id != APPEARANCE_DEFAULT_THEME_ITEM_ID;
        if theme || tail.iter().any(|kept| kept.id() == item.id()) {
            if let Err(e) = appearance.remove(item) {
                tracing::warn!("failed to remove the Appearance item '{}': {}", id, e);
            }
        }
    }
    for name in names {
        if let Err(e) = theme_item(app, name).and_then(|item| appearance.append(&item)) {
            tracing::warn!("failed to add the theme item '{}': {}", name, e);
        }
    }
    for item in &tail {
        if let Err(e) = appearance.append(item) {
            tracing::warn!("failed to put back the Appearance item '{}': {}", item.id().as_ref(), e);
        }
    }
}

/// View ▸ Appearance in the app menu (one level down from the bar).
fn appearance_submenu<R: Runtime>(app: &AppHandle<R>) -> Option<Submenu<R>> {
    app.menu().and_then(|menu| find_bar_submenu(&menu, APPEARANCE_MENU_ID))
}

/// The submenu `id` one level down from the menu bar (View ▸ Appearance,
/// View ▸ Alerts, View ▸ Panels …).
fn find_bar_submenu<R: Runtime>(menu: &Menu<R>, id: &str) -> Option<Submenu<R>> {
    menu.items().unwrap_or_default().into_iter().find_map(|kind| {
        kind.as_submenu()
            .and_then(|submenu| submenu.get(id))
            .and_then(|found| found.as_submenu().cloned())
    })
}

/// Put the checks of View ▸ Appearance ▸ Terminal on `mode` (Issue #970): the
/// one chosen checked, the other two not. All three are set every time, since
/// muda flips only the item clicked.
pub fn sync_terminal_theme_checks<R: Runtime>(app: &AppHandle<R>, mode: &str) {
    let terminal = appearance_submenu(app)
        .and_then(|appearance| appearance.get(APPEARANCE_TERMINAL_MENU_ID))
        .and_then(|found| found.as_submenu().cloned());
    let Some(terminal) = terminal else {
        tracing::warn!("Terminal submenu '{}' not found in the app menu", APPEARANCE_TERMINAL_MENU_ID);
        return;
    };
    for (item_mode, checked) in TERMINAL_THEMES.iter().zip(terminal_theme_checks(mode)) {
        let id = terminal_theme_item_id(item_mode);
        let Some(item) = terminal.get(&id).and_then(|found| found.as_check_menuitem().cloned()) else {
            continue;
        };
        if let Err(e) = item.set_checked(checked) {
            tracing::warn!("failed to set the check of {} to {}: {}", id, checked, e);
        }
    }
}

/// Handle View ▸ Appearance ▸ Terminal ▸ Same as App / Light / Dark (Issue
/// #970): write `mode` as `appearance.terminalTheme` into settings.json — that
/// key only, the others keep their order; a missing file is created like
/// Settings… does — and put the three checks on it. A broken file is left as
/// it is, with one dialog, and the checks go back to the setting in effect.
///
/// Nothing is sent to the windows from here: the theme watcher (`theme.rs`)
/// sees the write and broadcasts the resolved theme, so there is one route.
pub fn handle_terminal_theme_click(app: &AppHandle<Wry>, mode: &str) {
    let Some(path) = crate::settings::default_settings_path() else {
        tracing::warn!("Appearance: no home directory to keep the settings file in");
        sync_terminal_theme_checks(app, &terminal_theme_now(app));
        return;
    };
    if let Err(message) = crate::theme::set_terminal_theme(&path, mode) {
        tracing::warn!("Appearance: {}", message);
        sync_terminal_theme_checks(app, &terminal_theme_now(app));
        app.dialog()
            .message(message)
            .title("Vellis Theme")
            .kind(MessageDialogKind::Warning)
            .show(|_| {});
        return;
    }
    sync_terminal_theme_checks(app, mode);
    crate::theme::poke_watcher(app);
}

/// The terminal's colours in effect (the resolved theme's `terminal`).
fn terminal_theme_now<R: Runtime>(app: &AppHandle<R>) -> String {
    app.try_state::<crate::theme::ThemeState>()
        .map(|state| state.current().terminal)
        .unwrap_or_default()
}

/// Handle a theme of View ▸ Appearance (requirements.md #56 契約 3・由谷決定 8):
/// write `name` as `appearance.theme` into settings.json — that key only, the
/// others keep their order; a missing file is created like Settings… does. A
/// broken file is left as it is, with one dialog.
///
/// Nothing is sent to the windows from here: the theme watcher (`theme.rs`)
/// sees the write and broadcasts the resolved theme, so there is one route.
/// It is only asked to look now, in case the settings folder is new.
pub fn handle_appearance_theme_click(app: &AppHandle<Wry>, name: &str) {
    let Some(path) = crate::settings::default_settings_path() else {
        tracing::warn!("Appearance: no home directory to keep the settings file in");
        return;
    };
    if let Err(message) = crate::theme::set_appearance_theme(&path, name) {
        tracing::warn!("Appearance: {}", message);
        app.dialog()
            .message(message)
            .title("Vellis Theme")
            .kind(MessageDialogKind::Warning)
            .show(|_| {});
        return;
    }
    crate::theme::poke_watcher(app);
}

/// Handle View ▸ Appearance ▸ Export Default Theme… (requirements.md #56
/// AC-56-23・theme-architecture (e)). Everything stays in Rust, like Settings…:
/// the whole Default theme is written into `~/.config/vellis/themes/` as
/// `my-theme.json` (or the next free `my-theme-<n>.json` — an existing file is
/// never overwritten), then a new window opens with that folder as its root
/// and the written file as its document (requirements.md #74 (ah): always a
/// Vellis window, where the theme is edited).
///
/// Nothing is sent to the windows: the theme watcher sees the new file and
/// rebuilds the Appearance list (it is only asked to look now, in case the
/// folder is new). A failure to write is shown in one dialog.
pub fn handle_export_default_theme_click(app: &AppHandle<Wry>) {
    let Some(folder) = crate::theme::themes_dir() else {
        tracing::warn!("Export Default Theme…: no home directory to keep the themes in");
        return;
    };
    let written = match crate::theme::export_default_theme(&folder, env!("CARGO_PKG_VERSION")) {
        Ok(path) => path,
        Err(message) => {
            tracing::warn!("Export Default Theme…: {}", message);
            app.dialog()
                .message(message)
                .title("Vellis Theme")
                .kind(MessageDialogKind::Warning)
                .show(|_| {});
            return;
        }
    };
    crate::theme::poke_watcher(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let document = format!("file://{}", written.display());
        let root = format!("file://{}", folder.display());
        if let Err(e) = crate::commands::window::create_window(
            &app,
            Some(document),
            Some(root),
            Vec::new(),
            None,
        )
        .await
        {
            tracing::warn!("Export Default Theme…: failed to open the theme window: {}", e);
        }
    });
}

/// Hand the Window submenu to NSApp as *the* Window menu (requirements.md
/// #17). macOS then maintains the list of open windows inside it on its own —
/// the entries, the checkmark on the frontmost window and the switch on click
/// are all AppKit's, which is why nothing here manages menu items.
///
/// Must run **after** the menu is installed: `set_as_windows_menu_for_nsapp`
/// requires muda's `init_for_nsapp` to have run, and `App::set_menu` is what
/// does that. Failure is logged rather than propagated — a menu without the
/// window list is still a working menu.
#[cfg(target_os = "macos")]
pub fn attach_windows_menu_to_nsapp<R: Runtime>(menu: &Menu<R>) {
    let Some(window_menu) = menu
        .get(WINDOW_MENU_ID)
        .and_then(|kind| kind.as_submenu().cloned())
    else {
        tracing::warn!("Window submenu '{}' not found in the app menu", WINDOW_MENU_ID);
        return;
    };
    if let Err(e) = window_menu.set_as_windows_menu_for_nsapp() {
        tracing::warn!("failed to set the Window menu as NSApp's windows menu: {}", e);
    }
}

/// Hand the Help submenu to NSApp as *the* Help menu (requirements.md #130
/// 契約1 の 1): macOS then puts its search field for menu items in it. Runs
/// after `set_menu`, for the reason given at [`attach_windows_menu_to_nsapp`].
#[cfg(target_os = "macos")]
pub fn attach_help_menu_to_nsapp<R: Runtime>(menu: &Menu<R>) {
    let Some(help_menu) = menu.get(HELP_MENU_ID).and_then(|kind| kind.as_submenu().cloned()) else {
        tracing::warn!("Help submenu '{}' not found in the app menu", HELP_MENU_ID);
        return;
    };
    if let Err(e) = help_menu.set_as_help_menu_for_nsapp() {
        tracing::warn!("failed to set the Help menu as NSApp's help menu: {}", e);
    }
}

/// The items of one menu of the menu bar that have a shortcut (requirements.md
/// #130 契約3 の 1). Same shape as `MenuShortcutGroup` in `src/lib/shortcuts`.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct MenuShortcutGroup {
    /// The menu's name (`File`).
    pub title: String,
    pub items: Vec<MenuShortcut>,
}

/// One menu item and its shortcut.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct MenuShortcut {
    /// The item's text, after the names of the submenus it sits in
    /// (`Alerts ▸ Show All Alerts`).
    pub label: String,
    /// In Tauri's spelling (`CmdOrCtrl+Shift+N`). The page writes it out.
    pub accelerator: String,
}

/// The items of `menu` that have a shortcut, one group for each menu of the
/// menu bar, in the order of the menu (requirements.md #130 契約3 の 1). A menu
/// without such an item has no group.
pub fn menu_shortcuts<R: Runtime>(menu: &Menu<R>) -> Vec<MenuShortcutGroup> {
    let mut groups = Vec::new();
    for kind in menu.items().unwrap_or_default() {
        let Some(submenu) = kind.as_submenu() else { continue };
        let mut items = Vec::new();
        collect_shortcuts(submenu, "", &mut items);
        if !items.is_empty() {
            groups.push(MenuShortcutGroup { title: submenu.text().unwrap_or_default(), items });
        }
    }
    groups
}

/// The items of `submenu` that have a shortcut, those of its own submenus
/// included. `prefix` is what goes before their names.
fn collect_shortcuts<R: Runtime>(submenu: &Submenu<R>, prefix: &str, out: &mut Vec<MenuShortcut>) {
    for kind in submenu.items().unwrap_or_default() {
        if let Some(inner) = kind.as_submenu() {
            let name = plain_menu_text(&inner.text().unwrap_or_default());
            collect_shortcuts(inner, &format!("{prefix}{name} ▸ "), out);
            continue;
        }
        let Some(accelerator) = crate::menu_accelerators::accelerator_of(kind.id()) else { continue };
        let text = if let Some(item) = kind.as_menuitem() {
            item.text()
        } else if let Some(item) = kind.as_check_menuitem() {
            item.text()
        } else if let Some(item) = kind.as_predefined_menuitem() {
            item.text()
        } else {
            continue;
        };
        out.push(MenuShortcut { label: format!("{prefix}{}", plain_menu_text(&text.unwrap_or_default())), accelerator });
    }
}

/// A menu text without the `&` that marks its access key (muda's standard
/// items have one off macOS); `&&` is a plain `&`.
fn plain_menu_text(text: &str) -> String {
    text.split("&&").map(|part| part.replace('&', "")).collect::<Vec<_>>().join("&")
}

/// The window that opens the list of shortcuts (requirements.md #130 契約1 の
/// 3・契約2 の 1). `windows` is `(label, focused)` for every window,
/// `focus_order` the labels from the one used last.
///
/// The front window when it is a document window. Otherwise (the Agents, the
/// Usage or a print window is in front, or none is) the document window used
/// last, or else the first one. `None` without a document window: the click
/// does nothing.
pub fn keyboard_shortcuts_target(windows: &[(&str, bool)], focus_order: &[String]) -> Option<String> {
    let documents: Vec<(&str, bool)> = windows
        .iter()
        .copied()
        .filter(|&(label, _)| {
            !crate::print::is_print_window(label) && !crate::agents::is_agents_window(label) && !crate::agents::is_usage_window(label)
        })
        .collect();
    let front = documents.iter().find(|&&(_, focused)| focused).map(|&(label, _)| label);
    let last_used = || focus_order.iter().map(String::as_str).find(|used| documents.iter().any(|(label, _)| label == used));
    front.or_else(last_used).or_else(|| documents.first().map(|&(label, _)| label)).map(str::to_string)
}

/// Handle Help ▸ Keyboard Shortcuts (requirements.md #130 契約1): bring the
/// window of [`keyboard_shortcuts_target`] to the front when another one is
/// there, and tell that window alone to open the tab.
pub fn handle_keyboard_shortcuts_click(app: &AppHandle<Wry>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let focus_order = {
            let state = app.state::<crate::commands::AppState>();
            let manager = state.window_manager.lock().await;
            manager.focus_order()
        };
        let windows = app.windows();
        let focus: Vec<(&str, bool)> = windows.values().map(|w| (w.label(), w.is_focused().unwrap_or(false))).collect();
        let Some(label) = keyboard_shortcuts_target(&focus, &focus_order) else {
            return;
        };
        if !focus.contains(&(label.as_str(), true)) {
            crate::commands::agent_root::bring_to_front(&app, &label);
        }
        if let Err(e) = app.emit_to(label.as_str(), MENU_KEYBOARD_SHORTCUTS_EVENT, ()) {
            tracing::warn!("failed to send {} to '{}': {}", MENU_KEYBOARD_SHORTCUTS_EVENT, label, e);
        }
    });
}

/// The window a menu click applies to: the focused one, or — when no window
/// reports focus — whichever comes first. `is_focused()` can fail (the query
/// goes to the window manager), and a failure is treated as "not focused"
/// rather than aborting the click.
///
/// Print windows (requirements.md #38) are skipped in both passes. They are
/// webview windows, so they would otherwise be eligible, but they carry a
/// static document instead of the app — a menu event delivered to one is a
/// click that silently does nothing.
///
/// The Usage window (requirements.md #104 追補a A3) is in no capability, so it
/// cannot listen to the menu's events. With it in front this returns `None`
/// and the click does nothing, rather than reaching a hidden window behind it
/// (Format ▸ Bold or Save would change a document the user cannot see). The
/// choices the Usage window follows (Appearance and Toggle Full Width) go out
/// through [`view_choice_window`] instead ([`handle_menu_open_click`]).
///
/// The choice itself is [`menu_event_target`].
// 要件93 契約13 の 4: 子の Web ビューを足した窓は Tauri の WebviewWindow でなくなる(is_webview_window=全 webview のラベルが窓と同じ)。
// webview_windows() から消えるので、窓(Window)で探す。
fn focused_or_first_window<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::Window<R>> {
    let windows = app.windows();
    let focus: Vec<(&str, bool)> = windows
        .values()
        .map(|w| (w.label(), w.is_focused().unwrap_or(false)))
        .collect();
    let label = menu_event_target(&focus)?;
    windows.get(label).cloned()
}

/// The window View ▸ Appearance ▸ Light / Dark / System and View ▸ Toggle
/// Full Width go to (requirements.md #104 見直し 5 回目): like
/// [`focused_or_first_window`], but with the Usage window in front they still
/// reach a window behind it, which stores the choice in `localStorage`; the
/// Usage window follows it by the `storage` event. The choice itself is
/// [`view_choice_target`].
fn view_choice_window<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::Window<R>> {
    let windows = app.windows();
    let focus: Vec<(&str, bool)> = windows
        .values()
        .map(|w| (w.label(), w.is_focused().unwrap_or(false)))
        .collect();
    let label = view_choice_target(&focus)?;
    windows.get(label).cloned()
}

/// The window a menu event goes to (requirements.md #104 見直し 5 回目).
///
/// `windows` is `(label, focused)` for every window, in `app.windows()` order.
/// - If any focused window is the Usage window, `None`: the click does nothing
///   (the shape of [`print_click_target`]).
/// - Otherwise the first focused window that is neither a print window nor the
///   Usage window.
/// - Otherwise the first window that is neither (with a print window in front
///   that is a document window behind it, as before: requirements.md #38
///   追補i 契約3).
/// - Otherwise `None`.
pub fn menu_event_target<'a>(windows: &[(&'a str, bool)]) -> Option<&'a str> {
    if windows
        .iter()
        .any(|&(label, focused)| focused && crate::agents::is_usage_window(label))
    {
        return None;
    }
    focused_or_first_of(windows, |label| {
        !crate::print::is_print_window(label) && !crate::agents::is_usage_window(label)
    })
}

/// The window the three Appearance modes and Toggle Full Width go to
/// (requirements.md #104 見直し 5 回目): the Usage window and print windows are
/// left out, then the first focused window, or else the first window, or else
/// `None`. Unlike [`menu_event_target`], a Usage window in front does not stop
/// the event.
pub fn view_choice_target<'a>(windows: &[(&'a str, bool)]) -> Option<&'a str> {
    focused_or_first_of(windows, |label| {
        !crate::print::is_print_window(label) && !crate::agents::is_usage_window(label)
    })
}

/// Among the windows `keep` accepts, the first focused one, or else the first.
fn focused_or_first_of<'a>(windows: &[(&'a str, bool)], keep: impl Fn(&str) -> bool) -> Option<&'a str> {
    let mut kept = windows.iter().filter(|&&(label, _)| keep(label));
    let first = kept.clone().next().map(|&(label, _)| label);
    kept.find(|&&(_, focused)| focused).map(|&(label, _)| label).or(first)
}

/// Whether `event` picks its window with [`view_choice_target`]: the three
/// Appearance modes and Toggle Full Width, the choices the Usage window
/// follows (requirements.md #104 見直し 5 回目).
pub fn is_view_choice_event(event: &str) -> bool {
    matches!(
        event,
        MENU_APPEARANCE_LIGHT_EVENT
            | MENU_APPEARANCE_DARK_EVENT
            | MENU_APPEARANCE_SYSTEM_EVENT
            | MENU_TOGGLE_FULL_WIDTH_EVENT
    )
}

/// Handle the "Print…" menu click (requirements.md #38) — notify the focused
/// window and let the frontend pick the route.
///
/// This used to call `window.print()` here. That prints the window's main
/// frame, which is right for Markdown and text but produced a blank sheet for
/// the HTML viewer, whose document lives in a sandboxed iframe that WebKit does
/// not expand into the print output (backlog #82). Only the window knows which
/// viewer is on screen, so the choice moved to `src/lib/print-html.ts`, exactly
/// like the Open items and the zoom items before it.
///
/// Neither route lost anything: `print_current_window` calls the same
/// `Webview::print()` on the same window for every non-HTML viewer, and HTML
/// goes to `print_html` and a print window of its own.
///
/// Since 追補f (backlog 251) the event goes out only when the frontmost window
/// has reported a printable document. The item is greyed out for any other
/// window ([`sync_print_item`]), so this is the second stop, for a click that
/// races a report — a window on the history picker or the empty state would
/// otherwise open the print dialog on a blank sheet.
///
/// Since 追補i (backlog 253) the target comes from [`print_click_target`]
/// over every window, print windows included, rather than from
/// [`focused_or_first_window`]. That helper skips print windows, so with a
/// print window in front it fell back to a document window behind it and
/// started printing there; now a click with a print window in front does
/// nothing (the intended no-op of backlog #91).
pub fn handle_print_click(app: &AppHandle<Wry>) {
    let windows: Vec<(String, bool)> = app
        .windows()
        .values()
        .map(|w| (w.label().to_string(), w.is_focused().unwrap_or(false)))
        .collect();
    let borrowed: Vec<(&str, bool)> = windows
        .iter()
        .map(|(label, focused)| (label.as_str(), *focused))
        .collect();
    let Some(label) = print_click_target(&borrowed) else {
        return;
    };
    let enabled = app
        .try_state::<PrintAvailability>()
        .is_some_and(|state| state.print_item_state(label) == PrintItemState::Enabled);
    if !enabled {
        return;
    }
    if let Err(e) = app.emit_to(label, MENU_PRINT_EVENT, ()) {
        tracing::warn!("failed to emit {} to '{}': {}", MENU_PRINT_EVENT, label, e);
    }
}

/// The window File > Print… applies to (requirements.md #38 追補i).
///
/// `windows` is `(label, focused)` for every webview window, print windows
/// included, in `app.webview_windows()` order.
/// - If any focused window is a print window, `None`: the click is a no-op
///   rather than printing a document window behind it (backlog 253).
/// - Otherwise the first focused document window.
/// - Otherwise the first document window.
/// - `None` when there are no document windows.
pub fn print_click_target<'a>(windows: &[(&'a str, bool)]) -> Option<&'a str> {
    let is_print = |label: &str| crate::print::is_print_window(label);
    if windows.iter().any(|&(label, focused)| focused && is_print(label)) {
        return None;
    }
    let mut documents = windows.iter().filter(|&&(label, _)| !is_print(label));
    let first = documents.clone().next().map(|&(label, _)| label);
    documents
        .find(|&&(_, focused)| focused)
        .map(|&(label, _)| label)
        .or(first)
}

/// Enable or disable File > Print… for the window `label` that is now
/// frontmost (requirements.md #38 追補f).
///
/// Called when a window gains focus and when the frontmost window reports
/// whether it has a printable document (`set_print_available`). A print
/// window answers [`PrintItemState::Unchanged`] and the item is left as it was.
///
/// The item sits inside the File submenu, and `Menu::get` only looks at the
/// top level, so the lookup walks the submenus ([`find_menu_item`]). Failures
/// are logged: a Print… item stuck in the wrong state is still guarded by
/// [`handle_print_click`] and by the frontend.
pub fn sync_print_item(app: &AppHandle<Wry>, label: &str) {
    let Some(state) = app.try_state::<PrintAvailability>() else {
        return;
    };
    let enabled = match state.print_item_state(label) {
        PrintItemState::Enabled => true,
        PrintItemState::Disabled => false,
        PrintItemState::Unchanged => return,
    };
    let Some(item) = app.menu().and_then(|menu| find_menu_item(&menu, PRINT_ITEM_ID)) else {
        tracing::warn!("Print… item '{}' not found in the app menu", PRINT_ITEM_ID);
        return;
    };
    if let Err(e) = item.set_enabled(enabled) {
        tracing::warn!("failed to set the Print… item enabled={}: {}", enabled, e);
    }
}

/// Emit `event` with `payload` to the focused window only (requirements.md #74
/// 契約8: a Format item carries its id). The payload-less sibling is
/// [`handle_menu_open_click`].
pub fn emit_to_focused<S: serde::Serialize + Clone>(app: &AppHandle<Wry>, event: &str, payload: S) {
    let Some(window) = focused_or_first_window(app) else {
        return;
    };
    if let Err(e) = app.emit_to(window.label(), event, payload) {
        tracing::warn!("failed to emit {} to '{}': {}", event, window.label(), e);
    }
}

/// The payload of [`RAW_SOURCE_STATE_EVENT`].
#[derive(serde::Deserialize)]
struct RawSourceState {
    label: String,
    raw: bool,
}

/// Keep the check of View ▸ Raw Source on the front window's value
/// (requirements.md #74 契約23・判断 9). The frontend sends `{ label, raw }`
/// when its surface appears or goes away, when it toggles and when its window
/// comes to the front; only the front window's report moves the check. No
/// Tauri command: the frontend emits an event.
pub fn listen_raw_source_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(RAW_SOURCE_STATE_EVENT, move |event| {
        let state: RawSourceState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", RAW_SOURCE_STATE_EVENT, e);
                return;
            }
        };
        let label = state.label;
        let raw = state.raw;
        let front = focused_or_first_window(&handle).map(|w| w.label().to_string());
        if !raw_check_applies(front.as_deref(), &label) {
            return;
        }
        let Some(item) = handle.menu().and_then(|menu| find_check_menu_item(&menu, RAW_SOURCE_ITEM_ID)) else {
            return;
        };
        if let Err(e) = item.set_checked(raw) {
            tracing::warn!("failed to set the Raw Source check to {}: {}", raw, e);
        }
    });
}

/// The payload of [`FORMAT_TOOLBAR_STATE_EVENT`].
#[derive(serde::Deserialize)]
struct FormatToolbarState {
    label: String,
    shown: bool,
}

/// Keep the check of View ▸ Show Formatting Toolbar on the front window's value
/// (requirements.md #74 第4段 4-2), the same way as Raw Source: only the front
/// window's report moves the check. No Tauri command: the frontend emits an event.
pub fn listen_format_toolbar_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(FORMAT_TOOLBAR_STATE_EVENT, move |event| {
        let state: FormatToolbarState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", FORMAT_TOOLBAR_STATE_EVENT, e);
                return;
            }
        };
        let front = focused_or_first_window(&handle).map(|w| w.label().to_string());
        if !raw_check_applies(front.as_deref(), &state.label) {
            return;
        }
        let Some(item) = handle.menu().and_then(|menu| find_check_menu_item(&menu, SHOW_FORMAT_TOOLBAR_ITEM_ID)) else {
            return;
        };
        if let Err(e) = item.set_checked(state.shown) {
            tracing::warn!("failed to set the Show Formatting Toolbar check to {}: {}", state.shown, e);
        }
    });
}

/// The payload of [`ALERTS_STATE_EVENT`]. The sender's `label` is not read: the
/// settings are app-wide, so any window's report applies.
#[derive(serde::Deserialize)]
struct AlertsState {
    visibility: std::collections::HashMap<String, bool>,
}

/// The View ▸ Alerts submenu (two levels down: menu bar ▸ View ▸ Alerts).
fn find_alerts_submenu<R: Runtime>(menu: &Menu<R>) -> Option<Submenu<R>> {
    find_bar_submenu(menu, ALERTS_MENU_ID)
}

/// Keep View ▸ Alerts on the app-wide settings (requirements.md #90 契約1・7):
/// each kind's check is its "shown", Show All is enabled only while all are
/// hidden and Hide All while any is shown — so Option + Command + A reaches the
/// right one. A kind item flipped by muda's own click is set again here from
/// the window's report (no `revert_check_toggle`). No Tauri command: the
/// frontend emits an event.
pub fn listen_alerts_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(ALERTS_STATE_EVENT, move |event| {
        let state: AlertsState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", ALERTS_STATE_EVENT, e);
                return;
            }
        };
        let shown: Vec<bool> = ALERT_KINDS
            .iter()
            .map(|kind| state.visibility.get(*kind).copied().unwrap_or(true))
            .collect();
        let Some(alerts) = handle.menu().and_then(|menu| find_alerts_submenu(&menu)) else {
            tracing::warn!("Alerts submenu '{}' not found in the app menu", ALERTS_MENU_ID);
            return;
        };
        for (kind, on) in ALERT_KINDS.iter().zip(shown.iter()) {
            let id = alert_kind_item_id(kind);
            let Some(item) = alerts.get(&id).and_then(|found| found.as_check_menuitem().cloned()) else {
                continue;
            };
            if let Err(e) = item.set_checked(*on) {
                tracing::warn!("failed to set the check of {} to {}: {}", id, on, e);
            }
        }
        for (id, enabled) in [
            (SHOW_ALL_ALERTS_ITEM_ID, show_all_alerts_enabled(&shown)),
            (HIDE_ALL_ALERTS_ITEM_ID, hide_all_alerts_enabled(&shown)),
        ] {
            let Some(item) = alerts.get(id).and_then(|found| found.as_menuitem().cloned()) else {
                continue;
            };
            if let Err(e) = item.set_enabled(enabled) {
                tracing::warn!("failed to set {} enabled={}: {}", id, enabled, e);
            }
        }
    });
}

/// The payload of [`SIDE_LAYOUT_STATE_EVENT`]. No sender label: the layout is app-wide, so any window's report
/// applies (like [`AlertsState`]).
#[derive(serde::Deserialize)]
struct SideLayoutState {
    left_shown: bool,
    right_shown: bool,
    panels: std::collections::HashMap<String, bool>,
}

/// The View ▸ Panels submenu (two levels down: menu bar ▸ View ▸ Panels).
fn find_panels_submenu<R: Runtime>(menu: &Menu<R>) -> Option<Submenu<R>> {
    find_bar_submenu(menu, PANELS_MENU_ID)
}

/// Keep View ▸ Show Left / Right Sidebar and the View ▸ Panels checks on the app-wide layout (requirements.md
/// #92 契約21). muda's own click flip is set again here from the window's report (no `revert_check_toggle`, as
/// requirements #90 / #91). No Tauri command: the frontend emits an event.
pub fn listen_side_layout_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(SIDE_LAYOUT_STATE_EVENT, move |event| {
        let state: SideLayoutState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", SIDE_LAYOUT_STATE_EVENT, e);
                return;
            }
        };
        let Some(menu) = handle.menu() else {
            return;
        };
        for (id, shown) in [(SHOW_LEFT_SIDEBAR_ITEM_ID, state.left_shown), (SHOW_RIGHT_SIDEBAR_ITEM_ID, state.right_shown)] {
            let Some(item) = find_check_menu_item(&menu, id) else {
                continue;
            };
            if let Err(e) = item.set_checked(shown) {
                tracing::warn!("failed to set the check of {} to {}: {}", id, shown, e);
            }
        }
        let Some(panels) = find_panels_submenu(&menu) else {
            tracing::warn!("Panels submenu '{}' not found in the app menu", PANELS_MENU_ID);
            return;
        };
        for (panel, shown) in &state.panels {
            let id = panel_item_id(panel);
            let Some(item) = panels.get(&id).and_then(|found| found.as_check_menuitem().cloned()) else {
                continue;
            };
            if let Err(e) = item.set_checked(*shown) {
                tracing::warn!("failed to set the check of {} to {}: {}", id, shown, e);
            }
        }
    });
}

/// The payload of [`SPECTRUM_STATE_EVENT`]: the app-wide setting and whether the
/// sending window shows a video or audio document.
#[derive(serde::Deserialize)]
struct SpectrumState {
    label: String,
    shown: bool,
    available: bool,
}

/// Keep View ▸ Show Audio Spectrum on the windows' reports (requirements.md #91
/// contract 11): the check is the app-wide `shown`, so any window's report sets
/// it; the item is enabled only by the front window's `available`, as Raw Source
/// follows the front window. muda's own click flip is set again here from the
/// window's answer (no `revert_check_toggle`).
pub fn listen_spectrum_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(SPECTRUM_STATE_EVENT, move |event| {
        let state: SpectrumState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", SPECTRUM_STATE_EVENT, e);
                return;
            }
        };
        let Some(item) = handle.menu().and_then(|menu| find_check_menu_item(&menu, SHOW_SPECTRUM_ITEM_ID)) else {
            return;
        };
        if let Err(e) = item.set_checked(state.shown) {
            tracing::warn!("failed to set the Show Audio Spectrum check to {}: {}", state.shown, e);
        }
        let front = focused_or_first_window(&handle).map(|w| w.label().to_string());
        if !raw_check_applies(front.as_deref(), &state.label) {
            return;
        }
        if let Err(e) = item.set_enabled(state.available) {
            tracing::warn!("failed to set Show Audio Spectrum enabled={}: {}", state.available, e);
        }
    });
}

/// The payload of [`TAB_STATE_EVENT`]: whether the sending window's front tab
/// can move to a new window (not a terminal, and the window has a root), and
/// whether its focused group can split right / down (requirements.md #92
/// 契約11 の 3: not below the minimum size), and whether it has more than one
/// group to maximize (第4段).
#[derive(serde::Deserialize)]
struct TabState {
    label: String,
    move_tab_to_new_window: bool,
    split_right: bool,
    split_down: bool,
    maximize_group: bool,
}

/// Keep Window ▸ Move Tab to New Window on the front window's report
/// (requirements.md #76 読み替え 4): grey while its front tab is a terminal.
/// Only the front window's report applies, as with Show Audio Spectrum.
pub fn listen_tab_state(app: &AppHandle<Wry>) {
    let handle = app.clone();
    app.listen(TAB_STATE_EVENT, move |event| {
        let state: TabState = match serde_json::from_str(event.payload()) {
            Ok(state) => state,
            Err(e) => {
                tracing::warn!("{}: unreadable payload: {}", TAB_STATE_EVENT, e);
                return;
            }
        };
        let front = focused_or_first_window(&handle).map(|w| w.label().to_string());
        if !raw_check_applies(front.as_deref(), &state.label) {
            return;
        }
        let Some(menu) = handle.menu() else {
            return;
        };
        if let Some(item) = find_menu_item(&menu, MOVE_TAB_TO_NEW_WINDOW_ITEM_ID) {
            if let Err(e) = item.set_enabled(state.move_tab_to_new_window) {
                tracing::warn!("failed to set Move Tab to New Window enabled={}: {}", state.move_tab_to_new_window, e);
            }
        }
        // Requirement #92 契約11 の 3: grey while the focused group is too small to split that way.
        if let Some(item) = find_menu_item(&menu, SPLIT_RIGHT_ITEM_ID) {
            if let Err(e) = item.set_enabled(state.split_right) {
                tracing::warn!("failed to set Split Right enabled={}: {}", state.split_right, e);
            }
        }
        if let Some(item) = find_menu_item(&menu, SPLIT_DOWN_ITEM_ID) {
            if let Err(e) = item.set_enabled(state.split_down) {
                tracing::warn!("failed to set Split Down enabled={}: {}", state.split_down, e);
            }
        }
        // Requirement #92 第4段: grey while the window has only one group (nothing to hide).
        if let Some(item) = find_menu_item(&menu, MAXIMIZE_GROUP_ITEM_ID) {
            if let Err(e) = item.set_enabled(state.maximize_group) {
                tracing::warn!("failed to set Maximize Group enabled={}: {}", state.maximize_group, e);
            }
        }
    });
}

/// muda flips a `CheckMenuItem`'s check on every click before the event arrives.
/// Undo that flip so the check of View ▸ Raw Source / Show Formatting Toolbar
/// follows only the window's report (`raw_source_state` / `format_toolbar_state`,
/// see [`listen_raw_source_state`] / [`listen_format_toolbar_state`]). A surface
/// with no listener (code, text, image, Dashboard …) then leaves the check as is.
pub fn revert_check_toggle(app: &AppHandle<Wry>, id: &str) {
    let Some(item) = app.menu().and_then(|menu| find_check_menu_item(&menu, id)) else {
        return;
    };
    match item.is_checked() {
        Ok(checked) => {
            if let Err(e) = item.set_checked(!checked) {
                tracing::warn!("failed to revert the check of {}: {}", id, e);
            }
        }
        Err(e) => tracing::warn!("failed to read the check of {}: {}", id, e),
    }
}

/// Whether muda's flip of the check of `item_id` is undone because the click
/// went to no window (requirements.md #104 見直し 6 回目). `windows` is
/// `(label, focused)` for every window, in `app.windows()` order, as for
/// [`menu_event_target`].
///
/// True only for the check items whose check a window sets again from its
/// report (View ▸ Show Left / Right Sidebar and Show Audio Spectrum, each
/// item of View ▸ Panels and of View ▸ Alerts), and only when
/// [`menu_event_target`] is `None` (the Usage window in front, or no document
/// window): then no window answers, and the flipped check would stay wrong.
/// Raw Source, Show Formatting Toolbar and Window ▸ Agents are undone by their
/// arms already.
pub fn should_revert_unsent_check(item_id: &str, windows: &[(&str, bool)]) -> bool {
    let report_checked = item_id == SHOW_LEFT_SIDEBAR_ITEM_ID
        || item_id == SHOW_RIGHT_SIDEBAR_ITEM_ID
        || item_id == SHOW_SPECTRUM_ITEM_ID
        || panel_of_item_id(item_id).is_some()
        || alert_kind_of_item_id(item_id).is_some();
    report_checked && menu_event_target(windows).is_none()
}

/// Undo muda's flip of the check of `id` when the click went to no window
/// ([`should_revert_unsent_check`]); otherwise leave the check to the window's
/// report.
pub fn revert_unsent_check(app: &AppHandle<Wry>, id: &str) {
    let windows = app.windows();
    let focus: Vec<(&str, bool)> = windows
        .values()
        .map(|w| (w.label(), w.is_focused().unwrap_or(false)))
        .collect();
    if should_revert_unsent_check(id, &focus) {
        revert_check_toggle(app, id);
    }
}

/// Put the check of Window ▸ Agents on whether the Agents window is shown
/// (requirements.md #94 契約1). muda's flip on a click is undone first
/// (`revert_check_toggle`), so only this function moves the check.
pub fn sync_agents_item(app: &AppHandle<Wry>, shown: bool) {
    let Some(item) = app.menu().and_then(|menu| find_check_menu_item(&menu, AGENTS_ITEM_ID)) else {
        return;
    };
    if let Err(e) = item.set_checked(shown) {
        tracing::warn!("failed to set the check of Agents to {}: {}", shown, e);
    }
}

/// Whether a `raw_source_state` report from the window `label` moves the check
/// of View ▸ Raw Source: only the front window's value does (判断 9).
pub fn raw_check_applies(front: Option<&str>, label: &str) -> bool {
    front == Some(label)
}

/// The check menu item `id`, anywhere in `menu`: at the top level or in a
/// submenu at any depth. View ▸ Panels ▸ and View ▸ Alerts ▸ sit three levels
/// down, and Tauri's `Menu::get` / `Submenu::get` look one level only
/// (要件104 見直し 7 回目).
fn find_check_menu_item<R: Runtime>(menu: &Menu<R>, id: &str) -> Option<CheckMenuItem<R>> {
    find_check_in_items(menu.items().unwrap_or_default(), id)
}

/// Depth-first search of `items` and their submenus for the check menu item `id`.
fn find_check_in_items<R: Runtime>(items: Vec<tauri::menu::MenuItemKind<R>>, id: &str) -> Option<CheckMenuItem<R>> {
    items.into_iter().find_map(|kind| {
        if let Some(item) = kind.as_check_menuitem().filter(|item| *item.id() == id) {
            return Some(item.clone());
        }
        kind.as_submenu().and_then(|submenu| find_check_in_items(submenu.items().unwrap_or_default(), id))
    })
}

/// The plain menu item `id`, looked up at the top level of `menu` and then one
/// level down in each submenu — where every item of this app's menu bar lives.
fn find_menu_item<R: Runtime>(menu: &Menu<R>, id: &str) -> Option<MenuItem<R>> {
    if let Some(item) = menu.get(id).and_then(|kind| kind.as_menuitem().cloned()) {
        return Some(item);
    }
    menu.items().unwrap_or_default().into_iter().find_map(|kind| {
        kind.as_submenu()
            .and_then(|submenu| submenu.get(id))
            .and_then(|found| found.as_menuitem().cloned())
    })
}

/// Handle a menu click whose work belongs to the window itself
/// (requirements.md #11 の Open… / Open Folder…、#34 の Duplicate Window) —
/// notify the focused window and let the frontend do the rest.
///
/// Nothing about the open happens here: `src/lib/menu-open.ts` shows the
/// dialog, derives the new root (a file's parent folder, a folder itself)
/// and calls `set_root` / `open_document`. Keeping the whole sequence on
/// one side means the "現在のウインドウで開き直す" contract — including the
/// history record that `set_root` writes (requirements.md #3) — has a single
/// implementation, shared with any other trigger we add later.
///
/// Duplicate Window rides the same seam for the mirror-image reason: the
/// contents to copy (root, document, expanded directories) live only in the
/// window, so it is the window that collects them and calls `new_window`
/// (`src/lib/duplicate-window.ts`).
///
/// The zoom items (requirements.md #36) ride it too: only the window knows
/// which viewer is showing and what the current level is, and the zoom itself
/// is applied by the frontend (`src/lib/zoom.ts`), never by the webview's own
/// zoom — that would scale the Explorer along with the text.
///
/// Emitted with `emit_to` so only the window the user is looking at reacts;
/// a plain `emit` would open a dialog in every window (`show_marks` in
/// `ipc::handler` targets a single window for the same reason). The payload
/// is empty — the event itself is the whole message.
pub fn handle_menu_open_click(app: &AppHandle<Wry>, event: &str) {
    // 要件104 見直し 5 回目: Appearance と Toggle Full Width は Usage の窓が前でも後ろの窓へ(Usage の窓は storage で追う)。
    // ほかは Usage の窓が前なら何もしない(focused_or_first_window が None)。
    let window = if is_view_choice_event(event) {
        view_choice_window(app)
    } else {
        focused_or_first_window(app)
    };
    let Some(window) = window else {
        return;
    };
    if let Err(e) = app.emit_to(window.label(), event, ()) {
        tracing::warn!("failed to emit {} to '{}': {}", event, window.label(), e);
    }
}

/// Vellis ▸ Quit Vellis (Command + Q, requirements.md #76 契約7): quit at once,
/// or — while a terminal of any window runs something — ask once first.
/// `exit(0)` ends through `RunEvent::Exit` as `terminate:` did, so the
/// terminals' and the SpaceMouse's cleanup there still runs.
pub fn handle_quit_click(app: &AppHandle<Wry>) {
    let busy = app
        .try_state::<crate::terminal::session::TerminalManager>()
        .map(|terminals| terminals.busy_count())
        .unwrap_or(0);
    if busy == 0 {
        app.exit(0);
    } else {
        confirm_quit_with_running_terminals(app, busy);
    }
}

/// Set while the quit confirmation is on screen, so a second Command + Q does
/// not stack another one (requirements.md #76 契約7).
static QUIT_CONFIRMATION_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

/// Ask once whether to quit while `busy` terminals run something
/// (requirements.md #76 契約7・AC-76-25). Quit exits with 0; Cancel keeps
/// Vellis running. Non-blocking, like the other dialogs here: the answer
/// arrives on the callback.
pub fn confirm_quit_with_running_terminals(app: &AppHandle<Wry>, busy: usize) {
    if QUIT_CONFIRMATION_IN_FLIGHT
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app_for_answer = app.clone();
    app.dialog()
        .message(crate::terminal::quit_confirmation_message(busy))
        .title(crate::terminal::QUIT_CONFIRMATION_TITLE)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            crate::terminal::QUIT_BUTTON.to_string(),
            crate::terminal::CANCEL_BUTTON.to_string(),
        ))
        .show(move |quit| {
            QUIT_CONFIRMATION_IN_FLIGHT.store(false, Ordering::Release);
            if quit {
                app_for_answer.exit(0);
            }
        });
}

/// Handle the "New Window" menu click (requirements.md #12) — open another
/// window with no target at all, i.e. the same state as launching `vellis`
/// with no arguments: `needs_root_selection()` is true, so the new window
/// shows the history picker screen (requirements.md #4).
///
/// Unlike the Open items this does **not** emit to the focused window. Those
/// re-open a folder *in* an existing window, so the frontend has to run the
/// dialog and root derivation; a new window has no frontend state to consult
/// — asking a window to create its own sibling would only add a hop. It goes
/// straight through `create_window`, the same seam the `new_window` command
/// uses, so both routes register identical `WindowArgs` and both place the
/// window the same way: 24px down and to the right of the front window, or
/// centred when there is none (requirements.md #12 追補b). The window-state
/// plugin restores only the first window of a launch (`main`), never a window
/// opened later.
///
/// Window creation is async (the manager is behind an async mutex) while the
/// menu callback is not, so the work is spawned; failures are logged rather
/// than surfaced — the menu has nowhere to return an error to.
pub fn handle_new_window_click(app: &AppHandle<Wry>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::commands::window::create_window(
            &app,
            None,
            None,
            Vec::new(),
            None,
        )
        .await
        {
            tracing::warn!("failed to open a new window from the menu: {}", e);
        }
    });
}

/// Handle the App menu's "Settings…" click (requirements.md #65 契約6).
///
/// Everything stays in Rust: when `settings.json` is missing it is written with
/// the defaults first (an existing file — even a broken one — is left as it
/// is), then a new window opens with the settings folder as its root and the
/// file as its document, built the same way as File ▸ New Window. The file is
/// JSON, i.e. text, so it is edited and saved in the code editor of
/// requirements.md #74 (契約5・(ah)). Failures are logged: the menu has
/// nowhere to return an error to.
pub fn handle_settings_click(app: &AppHandle<Wry>) {
    let Some(path) = crate::settings::default_settings_path() else {
        tracing::warn!("Settings…: no home directory to keep the settings file in");
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::settings::ensure_settings_file(&path) {
            tracing::warn!("Settings…: could not create {}: {}", path.display(), e);
            return;
        }
        let Some(folder) = path.parent() else {
            tracing::warn!("Settings…: {} has no parent folder", path.display());
            return;
        };
        let document = format!("file://{}", path.display());
        let root = format!("file://{}", folder.display());
        if let Err(e) = crate::commands::window::create_window(
            &app,
            Some(document),
            Some(root),
            Vec::new(),
            None,
        )
        .await
        {
            tracing::warn!("Settings…: failed to open the settings window: {}", e);
        }
    });
}

/// What File ▸ Close Tab / Close Window acts on (requirements.md #92 契約10 の
/// 1・2) — see [`close_target`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CloseTarget {
    /// Close the current tab of this document window (`MENU_CLOSE_TAB_EVENT`).
    Tab(String),
    /// Close this window (`close()`, so `CloseRequested` and the unsaved
    /// check run).
    Window(String),
    /// No webview window has focus — a native panel such as About is in
    /// front: send `performClose:` to AppKit's key window, which is what the
    /// predefined Close Window item used to do.
    KeyWindowPerformClose,
}

/// The target of Close Tab (`close_window == false`) or Close Window
/// (`close_window == true`), from every webview window as `(label, focused)`
/// (print windows included).
///
/// Only the focused window counts — there is no "else the first window"
/// fallback, which would close a tab or a window behind the About panel or a
/// print window (reviewer P2-2):
/// - a focused document window → `Tab` / `Window` of it;
/// - a focused print window → `Window` of it with either key (it has no tabs);
/// - the focused Agents window → `Window` of it with either key: its close is
///   a hide (requirements.md #94 契約1);
/// - the focused Usage window → `Window` of it with either key: it has no
///   tabs (requirements.md #104);
/// - nothing focused, or no window at all → `KeyWindowPerformClose`.
pub fn close_target(windows: &[(&str, bool)], close_window: bool) -> CloseTarget {
    match windows.iter().find(|(_, focused)| *focused) {
        Some((label, _))
            if close_window
                || crate::print::is_print_window(label)
                || crate::agents::is_agents_window(label)
                || crate::agents::is_usage_window(label) =>
        {
            CloseTarget::Window(label.to_string())
        }
        Some((label, _)) => CloseTarget::Tab(label.to_string()),
        None => CloseTarget::KeyWindowPerformClose,
    }
}

/// Handle File ▸ Close Tab (Command + W, requirements.md #92 契約10 の 1): the
/// focused document window closes its current tab; see [`close_target`].
pub fn handle_close_tab_click(app: &AppHandle<Wry>) {
    let windows = webview_window_focus(app);
    let windows: Vec<(&str, bool)> = windows.iter().map(|(label, focused)| (label.as_str(), *focused)).collect();
    apply_close_target(app, close_target(&windows, false));
}

/// Handle File ▸ Close Window (Shift + Command + W, requirements.md #92 契約10
/// の 2): close the focused window; see [`close_target`].
///
/// `close()`, not `destroy()`: the close goes through `CloseRequested`, so the
/// window still asks about its unsaved documents first (契約20), exactly as
/// the red button does.
pub fn handle_close_window_click(app: &AppHandle<Wry>) {
    let windows = webview_window_focus(app);
    let windows: Vec<(&str, bool)> = windows.iter().map(|(label, focused)| (label.as_str(), *focused)).collect();
    apply_close_target(app, close_target(&windows, true));
}

/// Every webview window as `(label, focused)`. A failed focus query counts as
/// "not focused".
fn webview_window_focus(app: &AppHandle<Wry>) -> Vec<(String, bool)> {
    app.windows()
        .values()
        .map(|w| (w.label().to_string(), w.is_focused().unwrap_or(false)))
        .collect()
}

fn apply_close_target(app: &AppHandle<Wry>, target: CloseTarget) {
    match target {
        CloseTarget::Tab(label) => {
            if let Err(e) = app.emit_to(label.as_str(), MENU_CLOSE_TAB_EVENT, ()) {
                tracing::warn!("Close Tab: failed to emit {} to '{}': {}", MENU_CLOSE_TAB_EVENT, label, e);
            }
        }
        CloseTarget::Window(label) => {
            let Some(window) = app.get_window(&label) else {
                return;
            };
            if let Err(e) = window.close() {
                tracing::warn!("Close Window: failed to close '{}': {}", label, e);
            }
        }
        CloseTarget::KeyWindowPerformClose => crate::window::tab::perform_close_key_window(app),
    }
}

/// Handle the "Toggle Developer Tools" menu click — opens or closes the
/// Webview inspector on the currently focused window. Requires the `devtools`
/// feature on the `tauri` crate, which is enabled in `Cargo.toml`. Does nothing
/// unless `devtools_menu` is on (channel=dev with dev-features compiled, Issue
/// #810), so neither a stray menu event nor the shortcut opens the inspector
/// anywhere else (a development release, a shipped release). There the
/// webviews are built with `devtools` off as well, so WebKit's own
/// Command + Option + I and Inspect Element have no inspector to open.
pub fn handle_toggle_devtools_click(app: &AppHandle<Wry>) {
    if !crate::features::is_enabled(crate::features::DEVTOOLS_MENU) {
        return;
    }
    let Some(window) = focused_or_first_window(app) else {
        return;
    };
    // The app's own webview carries the window's label (a Web tab's is web-<n>).
    let Some(webview) = app.get_webview(window.label()) else {
        return;
    };
    if webview.is_devtools_open() {
        webview.close_devtools();
    } else {
        webview.open_devtools();
    }
}

/// 成功ダイアログの本文(要件#35 ③=英語固定)。作られたリンクと指し先の2行に、
/// 断定しない案内と追記例を続ける。Finder から起動したアプリは PATH を正しく
/// 判定できないため `target_dir_on_path` は見ない(要件#35 追補b 契約3)。
/// どの行も字下げしない(要件#35 追補d 改訂 d-2: macOS 27 の NSAlert は行頭の
/// 空白を消すため)。
pub fn install_cli_success_body(result: &InstallCliResult) -> String {
    format!(
        "Installed:\n{}\n→ {}\n\nOpen a new terminal window and run `vellis`.\nIf the command is not found, add the following to your ~/.zshrc or similar:\n\nexport PATH=\"$HOME/.local/bin:$PATH\"",
        result.target_path.display(),
        result.source_path.display(),
    )
}

/// 失敗ダイアログの本文(要件#35 ③)。`install_cli()` の Err をそのまま挟む。
pub fn install_cli_failure_body(err: &str) -> String {
    format!("Failed to install the CLI:\n{}", err)
}

/// Set while a Check for Updates… is in flight, from the click until its
/// dialog is dismissed (requirements.md #67 契約10).
static CHECK_FOR_UPDATES_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

/// Clears [`CHECK_FOR_UPDATES_IN_FLIGHT`] when dropped, so every path out of
/// the check — including one that never reaches the dialog — releases it.
struct CheckForUpdatesInFlight;

impl Drop for CheckForUpdatesInFlight {
    fn drop(&mut self) {
        CHECK_FOR_UPDATES_IN_FLIGHT.store(false, Ordering::Release);
    }
}

/// Handle the App menu's "Check for Updates…" click (requirements.md #67
/// 契約7・8・10): check right away and always answer with a native dialog —
/// Download / Later when a newer release exists, otherwise a single OK.
/// On a preview build (requirements.md #87 契約4) nothing is fetched: the
/// dialog says it is a development build and names `scripts/install-dev.sh`.
///
/// A click while a check (or its dialog) is still up is ignored, so a
/// double press never sends a second request or stacks a second dialog.
/// `show` (not `blocking_show`) keeps an async-runtime worker from being
/// parked for as long as the dialog stays open; the in-flight guard rides
/// into its callback and is released there.
pub fn handle_check_for_updates_click(app: &AppHandle<Wry>) {
    if CHECK_FOR_UPDATES_IN_FLIGHT
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let guard = CheckForUpdatesInFlight;
    // A preview (開発版, requirements.md #87 契約4) does not ask GitHub: its
    // releases are in the private development repository. Say so, and how
    // newer ones are installed.
    if crate::features::current_channel() == crate::channel::Channel::Preview {
        let dialog = crate::update_check::preview_check_dialog(env!("VELLIS_BUILD_NAME"));
        app.dialog()
            .message(dialog.body)
            .title(dialog.title)
            .kind(MessageDialogKind::Info)
            .show(move |_| drop(guard));
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = crate::update_check::run_manual_check(&app).await;
        let dialog = crate::update_check::manual_check_dialog(&outcome, env!("CARGO_PKG_VERSION"));
        let kind = match outcome {
            ManualCheckOutcome::Failed => MessageDialogKind::Error,
            _ => MessageDialogKind::Info,
        };
        let mut builder = app
            .dialog()
            .message(dialog.body)
            .title(dialog.title)
            .kind(kind);
        if let [ok, cancel] = dialog.buttons.as_slice() {
            builder = builder.buttons(MessageDialogButtons::OkCancelCustom(
                ok.clone(),
                cancel.clone(),
            ));
        }
        let opener_app = app.clone();
        builder.show(move |pressed_default| {
            let _guard = guard;
            let ManualCheckOutcome::Available { url, .. } = outcome else {
                return;
            };
            if !pressed_default {
                return;
            }
            if let Err(e) = opener_app.opener().open_url(&url, None::<&str>) {
                tracing::warn!("Check for Updates…: cannot open {}: {}", url, e);
            }
        });
    });
}

/// Set while an Install 'vellis' Command in PATH result dialog is up, from the
/// click until the dialog is dismissed (requirements.md #35 追補d 契約3).
static INSTALL_CLI_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

/// Clears [`INSTALL_CLI_IN_FLIGHT`] when dropped, so every path out of the
/// install — including one that never reaches the dialog — releases it.
struct InstallCliInFlight;

impl Drop for InstallCliInFlight {
    fn drop(&mut self) {
        INSTALL_CLI_IN_FLIGHT.store(false, Ordering::Release);
    }
}

/// The window the Install CLI result dialog is attached to as a sheet
/// (requirements.md #35 追補d 契約2).
///
/// `windows` is `(label, focused, visible and not minimized)` for every
/// webview window, print windows included, in `app.webview_windows()` order.
/// - Print windows are never chosen: they close once printing is done.
/// - The focused document window, if any.
/// - Otherwise the first visible, non-minimized document window.
/// - Otherwise `None`, and the dialog is shown without a parent.
pub fn install_cli_dialog_parent<'a>(windows: &[(&'a str, bool, bool)]) -> Option<&'a str> {
    let mut documents = windows
        .iter()
        .filter(|&&(label, _, _)| !crate::print::is_print_window(label));
    documents
        .clone()
        .find(|&&(_, focused, _)| focused)
        .or_else(|| documents.find(|&&(_, _, visible)| visible))
        .map(|&(label, _, _)| label)
}

/// Handle the "Install 'vellis' Command in PATH" menu click — runs the shared
/// install logic and displays a native dialog with the result.
///
/// Since 追補d (Issue #720・#721) the dialog is a sheet on the frontmost
/// document window ([`install_cli_dialog_parent`]), shown with `show`:
/// - Without a parent, rfd hands the message to the system's
///   UserNotificationCenter. The success body used to be indented, and the
///   indentation never showed (#720); a sheet loses it too, since NSAlert on
///   macOS 27 strips each line's leading whitespace, so the body is no longer
///   indented (追補d 改訂 d-2).
/// - `blocking_show` waited on the main thread (this handler runs in the menu
///   event), freezing every window until the dialog closed (#721). With a
///   parent it would never return at all, since the sheet's completion has to
///   come back through the main thread.
///
/// When no document window is visible the dialog has no parent; it still
/// does not freeze. A click while the dialog is up is ignored; the in-flight
/// guard rides into its callback.
pub fn handle_install_cli_click(app: &AppHandle<Wry>) {
    if INSTALL_CLI_IN_FLIGHT
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let guard = InstallCliInFlight;
    let (body, kind) = match crate::cli_install::install_cli() {
        Ok(result) => (install_cli_success_body(&result), MessageDialogKind::Info),
        Err(e) => (install_cli_failure_body(&e), MessageDialogKind::Error),
    };
    let windows = app.windows();
    let table: Vec<(&str, bool, bool)> = windows
        .iter()
        .map(|(label, w)| {
            let focused = w.is_focused().unwrap_or(false);
            let visible = w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false);
            (label.as_str(), focused, visible)
        })
        .collect();
    let mut builder = app.dialog().message(body).title("Vellis CLI").kind(kind);
    if let Some(window) = install_cli_dialog_parent(&table).and_then(|label| windows.get(label)) {
        builder = builder.parent(window);
    }
    builder.show(move |_| {
        let _guard = guard;
    });
}
