//! `list_remote_folders` — the folders of the remote folder sheet of a
//! Dashboard bound to a machine (requirements.md #129 契約2 の 2・3・5・6).
//!
//! The page sends a path only. The machine comes from the calling window's
//! binding (`WindowManager::dashboard_machine`): a window that is not bound
//! (an ordinary window, or one that has opened a root) is refused. The folder
//! is read through the Explorer's provider (`fs_registry`, the host's shared
//! connection) and only listed: nothing is written.

use std::path::Path;

use tauri::{State, Window};

use super::AppState;
use crate::fs::uri::Uri;
use crate::remote_folders::{remote_folder_names, remote_folder_path, RemoteFolders};
use crate::window::manager::DashboardMachine;

/// The refusal for a window that is not bound to a machine.
const NOT_BOUND_MESSAGE: &str = "This window is not bound to a machine.";

/// List the folders of `path` on the machine the calling window is bound to.
/// `~` (and an empty path) is the machine's home: the one the binding knows,
/// else the home read over the connection. A failure to connect or to read
/// is the provider's own line.
#[tauri::command]
pub async fn list_remote_folders(path: String, window: Window, state: State<'_, AppState>) -> Result<RemoteFolders, String> {
    let machine = {
        let wm = state.window_manager.lock().await;
        wm.dashboard_machine(window.label())
    }
    .ok_or_else(|| NOT_BOUND_MESSAGE.to_string())?;
    let base = Uri::parse(&format!("ssh://{}/", machine.host)).map_err(|e| e.to_string())?;
    let provider = state.fs_registry.resolve(&base).map_err(|e| e.to_string())?;
    let home = home_for(&state, &machine, &path, &base).await?;
    let folder = remote_folder_path(&path, &home)?;
    let entries = provider.list(&base.with_path(Path::new(&folder))).await.map_err(|e| e.to_string())?;
    Ok(RemoteFolders { path: folder, folders: remote_folder_names(&entries) })
}

/// The home `path` is read with: the binding's, else (only when `path` uses
/// `~`) the one read over the connection. Any other path needs none.
async fn home_for(state: &AppState, machine: &DashboardMachine, path: &str, base: &Uri) -> Result<String, String> {
    if let Some(home) = &machine.home {
        return Ok(home.clone());
    }
    if !(path.is_empty() || path.starts_with('~')) {
        return Ok(String::new());
    }
    state.fs_registry.ssh_home(base).await.map_err(|e| e.to_string())
}
