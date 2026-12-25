//! `init_window` command — called once when a window starts up.

use serde::Serialize;
use tauri::{Manager, Window};

use crate::exclude::filter_tree_entries;
use crate::fs::entry::Entry;
use crate::fs::uri::Uri;
use crate::window::manager::DashboardMachine;
use crate::watch::hub::WindowId;

use super::AppState;

/// Response returned by `init_window`.
#[derive(Clone, Debug, Serialize)]
pub struct InitWindowResponse {
    pub window_id: String,
    pub root_uri: String,
    pub entries: Vec<Entry>,
    pub initial_path: Option<String>,
    pub version: String,
    /// `true` when the window was opened without an explicit path or root
    /// argument — the frontend should prompt the user to pick a folder.
    pub needs_root_selection: bool,
    /// `true` when the window was started with `vellis --marks` so the
    /// Webview should open the MarkList sidebar immediately
    /// (`docs/ai-collab.md` §9.1).
    pub show_marks: bool,
    /// `true` when the window was started with `vellis --changed` —
    /// sidebar opens with the drift filter active.  Implies
    /// `show_marks`.
    pub show_changed: bool,
    /// Directories to open in the tree once the root is listed
    /// (requirements.md #34).  Non-empty only for a window created by
    /// duplicating another one; `[]` — never omitted — for every other
    /// route, so the frontend can always read the field.
    pub expanded_dirs: Vec<String>,
    /// The URL of the Web tab to open first (requirements.md #93 契約9 の 3 —
    /// Move Tab to New Window on a Web tab).  `null` for every other window.
    pub web_url: Option<String>,
    /// The machine the window's Dashboard is bound to (requirements.md #129
    /// 契約1): the page shows `on <host>` and its Select Folder… picks a
    /// folder on that machine. `null` for every other window, and once the
    /// window has opened a root.
    pub dashboard_machine: Option<DashboardMachine>,
}

/// Called once when a window mounts. Returns root URI, directory entries, and
/// an optional initial document path — all in a single round-trip.
#[tauri::command]
pub async fn init_window(
    window: Window,
    state: tauri::State<'_, AppState>,
) -> Result<InitWindowResponse, String> {
    let label = window.label().to_string();
    let mut wm = state.window_manager.lock().await;

    let win_state = wm.get(&label).ok_or_else(|| {
        format!("window '{}' not registered in WindowManager", label)
    })?;

    let initial_path = win_state.initial_args.initial_path.clone();
    let root_arg = win_state.initial_args.root.clone();
    // Only a duplicated window (requirements.md #34) carries one; the
    // frontend expands these after the root and the initial document.
    let expanded_dirs = win_state.initial_args.expanded_dirs.clone();
    // Only a window made by Move Tab to New Window on a Web tab carries one
    // (requirements.md #93 契約9 の 3); the page opens it as a Web tab.
    let web_url = win_state.initial_args.web_url.clone();
    let show_changed = win_state.initial_args.show_changed;
    // `--changed` implies the sidebar is open.
    let show_marks = win_state.initial_args.show_marks || show_changed;
    let needs_root_selection = win_state.initial_args.needs_root_selection();
    let dashboard_machine = wm.dashboard_machine(&label);
    // Req 103 contract 2 no 6: not opened until the root is listed below; a failure on the
    // way leaves the note, and the window is not the window of that root.
    if let Some(win_state_mut) = wm.get_mut(&label) {
        win_state_mut.mark_root_failed();
    }

    // Determine root URI: explicit root arg, or parent of initial_path, or cwd.
    let root_uri_str = if let Some(ref root) = root_arg {
        root.clone()
    } else if let Some(ref path) = initial_path {
        // Use parent directory of the initial file as root.
        let uri = Uri::parse(path).map_err(|e| e.to_string())?;
        uri.parent()
            .map(|p| p.raw.clone())
            .unwrap_or_else(|| uri.raw.clone())
    } else {
        // Fall back to the directory from which the app was launched.
        // `INIT_CWD` is set by npm/pnpm to the user's original shell cwd;
        // `tauri dev` switches process cwd to `src-tauri/`, so this is the
        // only reliable way to recover the launch directory in dev mode.
        let launch_dir = std::env::var_os("INIT_CWD")
            .map(std::path::PathBuf::from)
            .map(Ok)
            .unwrap_or_else(std::env::current_dir)
            .map_err(|e| e.to_string())?;
        format!("file://{}", launch_dir.display())
    };

    let root_uri = Uri::parse(&root_uri_str).map_err(|e| e.to_string())?;

    // List entries in the root directory, minus what the exclude settings
    // hide from the tree (requirements.md #65 契約9).
    let provider = state.fs_registry.resolve(&root_uri).map_err(|e| e.to_string())?;
    let entries = provider.list(&root_uri).await.map_err(|e| e.to_string())?;
    let entries = filter_tree_entries(&root_uri, &root_uri, entries);

    // Store the resolved root URI before we await the coordinator, so
    // we don't hold the WindowManager mutex across an unrelated await
    // (the coordinator takes its own mutex internally — keeping the
    // wm lock here would serialize unrelated windows behind that work).
    {
        let win_state_mut = wm.get_mut(&label).unwrap();
        win_state_mut.root_uri = Some(root_uri.clone());
        // Req 103 contract 2 no 6: the page started over; the launch folder behind a history
        // picker is not a root the user selected.
        win_state_mut.clear_root_selected();
        win_state_mut.clear_root_failed();
    }
    drop(wm);
    // requirements.md #124 契約1 の 7: the Agents window lists this root now.
    crate::agents::windows_changed(window.app_handle());

    // Remember the folder this window opened with (requirements.md #3).
    // Skipped when no path/root was given: the fallback root is merely the
    // launch directory, not a folder the user chose to open.
    if !needs_root_selection {
        crate::history::record_root(window.app_handle(), &root_uri.raw);
    }

    // Name the window after the folder it settled on (requirements.md #17) —
    // the builder could only use the root it was given, which is absent when
    // the window was opened on a file (root derived above) and meaningless
    // while the history picker is up.
    // An ssh root also names its host (requirements.md #107 契約3 の追補 4).
    let title = crate::terminal::ssh_host::window_title_for_root(
        (!needs_root_selection).then_some(root_uri.raw.as_str()),
        None,
    );
    if let Err(e) = window.set_title(&title) {
        tracing::warn!(
            "init_window: failed to set window title to '{}': {}",
            title,
            e
        );
    }
    // No macOS window tabs (requirements.md #92 契約17 の 1): the tabs live
    // inside the window, so every document window — each one passes through
    // here once — refuses AppKit's tabbing, whatever "prefer tabs" says.
    crate::window::tab::disallow_window_tabbing(window.app_handle(), &label);

    // Subscribe to directory changes for the new root so the Explorer
    // auto-refreshes when files / folders are added, removed or
    // renamed inside it (issue #18). Failure is non-fatal: the rest
    // of the window still works, just without live refresh.
    let coordinator = state.coordinator.clone();
    let app_handle = window.app_handle().clone();
    let root_watch = match coordinator
        .subscribe_directory(
            root_uri.clone(),
            WindowId(label.clone()),
            app_handle,
        )
        .await
    {
        Ok(sub) => Some(sub),
        Err(e) => {
            tracing::warn!(
                "init_window: failed to subscribe directory watch on {}: {}",
                root_uri.raw,
                e
            );
            None
        }
    };

    // Re-acquire the WindowManager mutex briefly to attach the watch.
    {
        let mut wm = state.window_manager.lock().await;
        if let Some(win_state_mut) = wm.get_mut(&label) {
            win_state_mut.root_watch = root_watch;
        }
    }

    let version = env!("CARGO_PKG_VERSION").to_string();

    Ok(InitWindowResponse {
        window_id: label,
        root_uri: root_uri.raw,
        entries,
        initial_path,
        version,
        needs_root_selection,
        show_marks,
        show_changed,
        expanded_dirs,
        web_url,
        dashboard_machine,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn init_window_response_serializes() {
        let resp = InitWindowResponse {
            window_id: "win-1".into(),
            root_uri: "file:///tmp".into(),
            entries: vec![],
            initial_path: Some("file:///tmp/doc.md".into()),
            version: "0.1.0".into(),
            needs_root_selection: false,
            show_marks: false,
            show_changed: false,
            // requirements.md #34 のフィールド追加に伴うリテラル追記のみ
            // (アサーション不変=要件側判断 2026-08-29)。
            expanded_dirs: vec![],
            // requirements.md #93 契約9 の 3 の欄の追加に伴う追記のみ(アサーション不変)。
            web_url: None,
            // requirements.md #129 契約1 の欄の追加に伴う追記のみ(アサーション不変)。
            dashboard_machine: None,
        };
        let json = serde_json::to_string(&resp).unwrap();
        assert!(json.contains("win-1"));
        assert!(json.contains("root_uri"));
    }
}
