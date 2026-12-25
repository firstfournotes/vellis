//! The Tauri commands of the Agents window's headings: Show Window on a
//! root's heading (requirements.md #124 契約3) and New Window on a machine's
//! heading (requirements.md #125 契約3).
//!
//! Show Window: the page sends the machine's name and the group's root only.
//! Which window comes to the front is decided here again from the windows as
//! they are now (the one of the group used last); no window is opened and no
//! session is touched.
//!
//! New Window: the page sends the machine's name only. The machine the new
//! window is bound to is decided here again from the list as it is now
//! (requirements.md #129 契約1).

use tauri::{AppHandle, State, Window};

use super::agent_root::{agents_caller, bring_to_front};
use super::AppState;
use super::window::{create_window, create_window_on_machine};
use crate::agent_windows::{new_window_machine, window_groups, window_to_show, WindowGroup};
use crate::agents::{home_string, AgentsState};
use crate::git_root::read_git_entry;
use crate::window::for_root::WindowRoot;

/// The groups of `windows` now (契約1 の 2・4): a local root's `.git` read on
/// this Mac off the async workers, an ssh root as already read.
pub(crate) async fn window_groups_now(windows: Vec<WindowRoot>, agents: &AgentsState) -> Result<Vec<WindowGroup>, String> {
    let ssh = agents.ssh_roots_known().await;
    let home = home_string();
    tauri::async_runtime::spawn_blocking(move || {
        window_groups(&windows, Some(home.as_str()), &read_git_entry, &|authority: &str, path: &str| ssh.known(authority, path))
    })
    .await
    .map_err(|e| format!("the windows' roots could not be decided: {e}"))
}

/// Bring the window of the group `machine` / `root` to the front (契約3 の
/// 3・4): `true` when one came, `false` when the group has no window.
#[tauri::command]
pub async fn agents_show_root_window(
    machine: String,
    root: String,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
) -> Result<bool, String> {
    agents_caller(&window)?;
    // Read and let go of the manager before a window is brought forward.
    let (windows, order) = {
        let manager = state.window_manager.lock().await;
        (manager.window_roots(), manager.focus_order())
    };
    let groups = window_groups_now(windows, &agents).await?;
    Ok(match window_to_show(&groups, &order, &machine, &root) {
        Some(label) => bring_to_front(&app, &label),
        None => false,
    })
}

/// Open a new window on the machine `machine` (requirements.md #125 契約2・3,
/// #129 契約1): This Mac → the window of Command + N (no root); a remote
/// machine of the list → a Dashboard window with no root, bound to that
/// machine. A name the list does not have is refused. Returns the new
/// window's label.
#[tauri::command]
pub async fn agents_new_window(machine: String, window: Window, app: AppHandle, agents: State<'_, AgentsState>) -> Result<String, String> {
    agents_caller(&window)?;
    let known = agents.remote_machines_with_home();
    match new_window_machine(&machine, &known)? {
        None => create_window(&app, None, None, Vec::new(), None).await,
        Some(bound) => create_window_on_machine(&app, bound).await,
    }
}
