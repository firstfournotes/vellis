//! Tauri commands of requirements.md #103: a press on a row of the Agents
//! window opens the row's root in Vellis.
//!
//! - `agents_open_root` and `agents_root_windows` are the Agents window's
//!   (the gate lists them; each checks the caller first as well). The page
//!   sends the row's key only; the row is looked up again in the latest list
//!   and its root is Rust's own. So is the worktree a row runs in
//!   (requirements.md #106): found from the row's cwd with 要件94's reader of
//!   `.git`, on a blocking thread.
//! - `agent_root_pending` is a document window's: a window opened for a row
//!   takes that row's key once, at startup, and shows the row through the
//!   function its Agents panel uses (要件102). Nothing here opens a session.

use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State, Window};

use super::agents::agents_focus_session;
use super::window::create_window;
use super::AppState;
use crate::agent_root::{
    AgentRootOpen, AgentRootPending, AgentsOpenRow, RootOpenPlan, RootWindowName, RowWorktrees, AGENTS_OPEN_ROW_EVENT,
};
use crate::agents::{home_string, is_agents_window, AgentsState};
use crate::git_root::read_git_entry;
use crate::terminal::session::TerminalManager;
use crate::terminal::terminal_allowed;

/// The Agents window only.
pub(crate) fn agents_caller(window: &Window) -> Result<(), String> {
    let label = window.label();
    if is_agents_window(label) {
        Ok(())
    } else {
        Err(format!("the window '{label}' is not the Agents window"))
    }
}

/// The document windows only (as the terminal, tmux and the Agents panel).
fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' is not a document window"))
    }
}

/// Bring the window `label` to the front (back from the Dock, onto the
/// current Space). `false` when it is gone.
pub(crate) fn bring_to_front(app: &AppHandle, label: &str) -> bool {
    let Some(window) = app.get_window(label) else {
        return false;
    };
    for (what, result) in [("unminimize", window.unminimize()), ("show", window.show()), ("set_focus", window.set_focus())] {
        if let Err(e) = result {
            tracing::warn!("agents: {} of '{}' failed: {}", what, label, e);
        }
    }
    true
}

/// Run `f` on a blocking thread (it resolves real paths and reads `.git`
/// entries), not on an async worker.
async fn off_the_workers<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("the windows of the root could not be looked up: {e}"))
}

/// A press on the row `key` of the Agents window (契約1). `detach_others`
/// is the row menu's Open and Detach Others (requirements.md #110 契約1 (h)):
/// it goes along to the window that shows the row.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agents_open_root(
    key: String,
    detach_others: Option<bool>,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
    pending: State<'_, AgentRootPending>,
) -> Result<AgentRootOpen, String> {
    agents_caller(&window)?;
    // One press at a time, from before the windows are read until it answers:
    // two presses of the same root would otherwise both find no window and
    // both open one (AC-103-3). The new page waits on this before it takes
    // its key.
    let _turn = pending.opening().await;
    let detach_others = detach_others.unwrap_or(false);
    // Read and let go of the manager before a window is made: create_window
    // takes the same lock.
    let (windows, order) = {
        let manager = state.window_manager.lock().await;
        (manager.window_roots(), manager.focus_order())
    };
    let snapshot = agents.snapshot(&terminals);
    let home = home_string();
    // Real paths are resolved and `.git` entries read off the async workers
    // (a dead network volume can hold canonicalize for a long time).
    let plan = off_the_workers(move || RowWorktrees::new(&home, &read_git_entry).root_open_plan(&snapshot, &key, &windows, &order)).await?;
    let Some(plan) = plan else {
        return Ok(AgentRootOpen::Nothing);
    };
    match plan {
        RootOpenPlan::Focus { label, session_key } => {
            if !bring_to_front(&app, &label) {
                return Ok(AgentRootOpen::Nothing);
            }
            if let Some(key) = session_key {
                app.emit_to(label.as_str(), AGENTS_OPEN_ROW_EVENT, AgentsOpenRow { key, detach_others }).map_err(|e| e.to_string())?;
            }
            Ok(AgentRootOpen::Focused)
        }
        RootOpenPlan::Open { root, session_key } => {
            let label = create_window(&app, None, Some(root), Vec::new(), None).await?;
            if let Some(key) = session_key {
                pending.set_row(&label, AgentsOpenRow { key, detach_others });
            }
            Ok(AgentRootOpen::Opened)
        }
        RootOpenPlan::Terminal { session_id } => {
            agents_focus_session(session_id, app, terminals)?;
            Ok(AgentRootOpen::Terminal)
        }
    }
}

/// The keys of the rows whose press brings a window that is already open to
/// the front (契約3 の 2), each with the name of that window (requirements.md
/// #106 契約4). Changes nothing.
#[tauri::command]
pub async fn agents_root_windows(
    window: Window,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
) -> Result<Vec<RootWindowName>, String> {
    agents_caller(&window)?;
    let windows = state.window_manager.lock().await.window_roots();
    let snapshot = agents.last_published().unwrap_or_else(|| Arc::new(agents.snapshot(&terminals)));
    let home = home_string();
    off_the_workers(move || RowWorktrees::new(&home, &read_git_entry).root_window_names(&snapshot, &windows)).await
}

/// The row the calling window was opened for (`{ key, detachOthers? }`), once (`None` for every other
/// window, and on a second ask).
#[tauri::command]
pub async fn agent_root_pending(window: Window, pending: State<'_, AgentRootPending>) -> Result<Option<AgentsOpenRow>, String> {
    let label = caller(&window)?;
    let _opened = pending.opening().await;
    Ok(pending.take_row(&label))
}
