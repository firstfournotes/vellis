//! `new_window` command — create a new application window.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use super::AppState;
use crate::window::manager::DashboardMachine;
use crate::window::placement::{cascade_from, front_window_position, NewWindowPosition};
use crate::terminal::ssh_host::window_title_for_root;

/// Register and open a new application window, returning its label.
///
/// The shared implementation behind every "open another window" trigger:
/// the [`new_window`] command (Explorer / Viewer links pass a path and root)
/// and the File ▸ New Window menu item, which passes neither
/// (requirements.md #12).  `path` / `root` travel verbatim into
/// `WindowManager::register_new_window`, so the window's later
/// `init_window` sees exactly what was asked for — and two `None`s leave it
/// in the same state as an argument-less launch, i.e. the history picker
/// screen (requirements.md #4).
///
/// `expanded_dirs` carries the third part of "the same contents" for the
/// duplicate route (requirements.md #34); every other caller passes an empty
/// `Vec` and gets exactly the window it got before.
///
/// Every window is a window of its own: the tabs live inside a window
/// (requirements.md #92 契約17), so Move Tab to New Window comes through here
/// too, as an ordinary `new_window`.
///
/// `web_url` is Move Tab to New Window on a Web tab (requirements.md #93
/// 契約9 の 3): the window registers through
/// `WindowManager::register_new_window_for_web` (root and the URL only — no
/// document, no expansion) and its page opens that URL as a Web tab.
/// `None` — every other caller — registers exactly as before.
///
/// Callable from the menu (which has only an `AppHandle`) as well as from
/// the command, so `AppState` is looked up here rather than taken as an
/// argument.
pub async fn create_window(
    app: &AppHandle,
    path: Option<String>,
    root: Option<String>,
    expanded_dirs: Vec<String>,
    web_url: Option<String>,
) -> Result<String, String> {
    let state = app.state::<AppState>();
    // The title names the root folder (requirements.md #17); `root` itself is
    // handed to the manager below. When it is `None` the window opens on the
    // history picker, which keeps the app name.
    let root_for_title = root.clone();
    // The front window is read before the new one is registered, which makes
    // the new one the active window (requirements.md #12 追補b 契約2).
    let (label, front) = {
        let mut wm = state.window_manager.lock().await;
        let front = front_window_position(app, &wm);
        let label = match (web_url, BIND_TO_MACHINE.try_with(DashboardMachine::clone).ok()) {
            (Some(url), _) => wm.register_new_window_for_web(root, url),
            (None, Some(machine)) => wm.register_new_window_on_machine(machine),
            (None, None) => wm.register_new_window_with_dirs(path, root, expanded_dirs),
        };
        (label, front)
    };
    // Build the new window at the default size (1280 × 800). It carries no
    // tab group key: AppKit's window tabs are off (requirements.md #92 契約17;
    // `init_window` sets `tabbingMode` to Disallowed).
    //
    // It opens 24px down and to the right of the front window, or centred
    // when there is none (requirements.md #12 追補b 契約2). The window-state
    // plugin does not move it: its filter lets through only the first window of the launch
    // (`main`, `lib.rs`), because a label minted here says nothing about
    // where a window with that label sat in an earlier launch (#569).
    //
    // Never call the plugin's `restore_state` here either: there is nothing
    // these labels should be restored from, and the call is what once hung
    // New Window — the plugin's `restore_state` holds an internal `Mutex`
    // while asking the event loop for `available_monitors()`, so this thread
    // ended up waiting on the main thread while the main thread — inside
    // `attach_window` → `PluginStore::window_created` → the plugin's own
    // `restore_state` — waited for that same `Mutex`. The new window then
    // never finished initialising and just spun (requirements.md #12, 目視 NG
    // 2026-08-10; confirmed by a `sample` of the hung process).
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::default())
        .title(window_title_for_root(root_for_title.as_deref(), None))
        .inner_size(1280.0, 800.0)
        // Let drags reach WKWebView (requirements.md #74 第3段 3-5, as in lib.rs).
        .disable_drag_drop_handler()
        // The Web inspector only where devtools_menu is on (Issue #810).
        .devtools(crate::features::is_enabled(crate::features::DEVTOOLS_MENU));
    // 要件92 追補a 契約1: the title bar is an overlay — the traffic lights stay, the
    // page draws the band (TitleBar.svelte) from their right to the window's edge.
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    let builder = match cascade_from(front) {
        NewWindowPosition::At { x, y } => builder.position(x, y),
        NewWindowPosition::Center => builder.center(),
    };
    match builder.build() {
        Ok(_) => Ok(label),
        Err(e) => {
            // No window came of it, so the label registered above goes too —
            // the same rollback as the IPC route (要件#12 追補a 契約3).
            state.window_manager.lock().await.unregister_window(&label);
            Err(format!("failed to create window: {}", e))
        }
    }
}

tokio::task_local! {
    /// The machine the window [`create_window`] registers is bound to
    /// (requirements.md #129 契約1): set only by [`create_window_on_machine`]
    /// around its one call, so every other caller registers as before.
    static BIND_TO_MACHINE: DashboardMachine;
}

/// New Window on a remote machine of the Agents window (requirements.md #129
/// 契約1 の 1・2): a Dashboard window with no root, bound to `machine`
/// (`WindowManager::register_new_window_on_machine`), so that its Select
/// Folder… picks a folder on that machine. Built, placed and brought forward
/// by [`create_window`] like every new window.
pub async fn create_window_on_machine(app: &AppHandle, machine: DashboardMachine) -> Result<String, String> {
    BIND_TO_MACHINE.scope(machine, create_window(app, None, None, Vec::new(), None)).await
}

/// Create a new window with the given initial path and root.
///
/// The window is registered in `WindowManager` with its `WindowArgs` so that
/// when the window's frontend calls `init_window`, it can discover the root
/// URI and initial document path.
///
/// All three arguments are optional: omitting them opens a window with no
/// target at all — the same state as launching `vellis` with no arguments,
/// which shows the history picker (requirements.md #12).  Existing callers
/// that pass `{ path, root }` are unaffected.
///
/// `expandedDirs` (requirements.md #34) is what the duplicate route adds: the
/// directories the source window had open in its tree, so the new window can
/// come up showing the same thing.  Absent — every caller but the duplicate —
/// means an empty expansion, i.e. exactly the previous behaviour.
///
/// `webUrl` (requirements.md #93 契約9 の 3) is Move Tab to New Window on a
/// Web tab: the new window opens that URL as a Web tab (`path` and
/// `expandedDirs` are not used then).  Absent — every other caller — keeps
/// the previous behaviour.
///
/// Returns the new window label.
#[tauri::command]
pub async fn new_window(
    path: Option<String>,
    root: Option<String>,
    expanded_dirs: Option<Vec<String>>,
    web_url: Option<String>,
    branches: Option<bool>,
    app: AppHandle,
) -> Result<String, String> {
    // Move Tab to New Window of the branch tree (要件96 判断 13): the new
    // window opens the tab itself once its page asks `branches_startup`.
    if branches == Some(true) {
        return super::branches::create_window_with_branches_tab(&app, root).await;
    }
    create_window(&app, path, root, expanded_dirs.unwrap_or_default(), web_url).await
}

#[cfg(test)]
mod tests {
    use crate::window::manager::{WindowArgs, WindowManager};
    use tauri::test::MockRuntime;

    #[test]
    fn window_args_are_stored() {
        let mut wm: WindowManager<MockRuntime> = WindowManager::new();
        let label = wm.next_label();
        wm.register_window(
            label.clone(),
            WindowArgs {
                initial_path: Some("/tmp/doc.md".into()),
                root: Some("/tmp".into()),
                show_marks: false,
                show_changed: false,
                // requirements.md #34 のフィールド追加に伴うリテラル追記のみ
                // (アサーション不変=要件側判断 2026-08-29)。
                expanded_dirs: vec![],
                // requirements.md #93 契約9 の 3 の欄の追加に伴う追記のみ(アサーション不変)。
                web_url: None,
                // requirements.md #129 契約1 の欄の追加に伴う追記のみ(アサーション不変)。
                dashboard_machine: None,
            },
        );
        let state = wm.get(&label).unwrap();
        assert_eq!(
            state.initial_args.initial_path.as_deref(),
            Some("/tmp/doc.md")
        );
    }
}
