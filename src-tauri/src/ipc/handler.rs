//! IPC command handler — routes `IpcCommand` messages to application logic.
//!
//! This module provides a testable dispatch function that maps incoming IPC
//! requests to the same operations as the Tauri commands (`new_window`,
//! `set_root`), but driven by the IPC channel rather than by the invoke handler.

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::mpsc;
use tracing;

use crate::commands::root::RootPayload;
use crate::commands::AppState;
use crate::exclude::filter_tree_entries;
use crate::fs::uri::Uri;
use crate::ipc::protocol::{Request, Response};
use crate::ipc::server::IpcCommand;
use crate::watch::hub::WindowId;
use crate::window::manager::WindowArgs;
use crate::window::placement::{cascade_from, front_window_position, NewWindowPosition};

/// Spawn a tokio task that receives `IpcCommand` messages and dispatches them.
///
/// The task runs until the `cmd_rx` channel is closed (i.e., the `IpcServer` is
/// dropped).
pub fn spawn_command_handler(
    app: AppHandle,
    mut cmd_rx: mpsc::Receiver<IpcCommand>,
) {
    tokio::spawn(async move {
        while let Some(cmd) = cmd_rx.recv().await {
            let response = dispatch_command(&app, cmd.request).await;
            let _ = cmd.responder.send(response);
        }
        tracing::debug!("IPC command handler loop terminated");
    });
}

/// Dispatch a single IPC request, returning the appropriate response.
///
/// This function is the core routing logic and is kept `pub` for testing.
pub async fn dispatch_command(
    app: &AppHandle,
    request: Request,
) -> Response {
    match request {
        Request::OpenPath { uri, new_window } => handle_open_path(app, &uri, new_window).await,
        Request::SwitchRoot { uri } => handle_switch_root_request(app, &uri).await,
        Request::ShowMarks => handle_show_marks(app, false).await,
        Request::ShowChanged => handle_show_marks(app, true).await,
        Request::Ping => {
            // Ping is handled at the server level; should not reach here.
            Response::Ok
        }
        Request::Shutdown => {
            tracing::info!("IPC Shutdown request received — exiting");
            app.exit(0);
            Response::Ok
        }
        Request::AgentStatus { report } => handle_agent_status(app, report),
    }
}

/// Handle `AgentStatus` (requirements.md #94 契約8・12): check the values,
/// keep them in memory and send the list to every window. Nothing is written.
fn handle_agent_status(app: &AppHandle, report: crate::agents::usage::AgentStatusReport) -> Response {
    if let Some(state) = app.try_state::<crate::agents::AgentsState>() {
        state.receive_usage(report);
        crate::agents::publish(app);
    }
    Response::Ok
}

/// Handle `ShowMarks` / `ShowChanged` — emit `show_marks` event to the
/// active window so the Webview can open its mark sidebar
/// (`docs/ai-collab.md` §9.1).  The payload `{ filter_drift }`
/// distinguishes the two flags.
#[derive(serde::Serialize)]
struct ShowMarksPayload {
    filter_drift: bool,
}

async fn handle_show_marks(
    app: &AppHandle,
    filter_drift: bool,
) -> Response {
    // The marks sidebar is part of the current AI integration, hidden in the
    // release build (requirements.md #84 契約5). The CLI of the same build
    // already refuses `--marks` / `--changed`; a request that still arrives
    // (another build's CLI) is answered without telling any window.
    let enabled = crate::features::is_enabled(crate::features::AI_MARKS);
    if let Err(message) = crate::features::require_with(enabled, "Marks") {
        return Response::Error {
            code: "NOT_AVAILABLE".into(),
            message,
        };
    }
    let state = app.state::<AppState>();
    let label = {
        let wm = state.window_manager.lock().await;
        wm.active_label().map(|s| s.to_string())
    };
    let Some(label) = label else {
        return Response::Error {
            code: "NO_ACTIVE_WINDOW".into(),
            message: "no active window to show marks on".into(),
        };
    };
    let payload = ShowMarksPayload { filter_drift };
    if let Err(e) = app.emit_to(&label, "show_marks", &payload) {
        tracing::warn!("Failed to emit show_marks to '{}': {}", label, e);
        return Response::Error {
            code: "EMIT_FAILED".into(),
            message: e.to_string(),
        };
    }
    tracing::info!(
        "IPC: emitted show_marks (filter_drift={}) to window '{}'",
        filter_drift,
        label
    );
    Response::Ok
}

/// Handle `OpenPath` — create a new window (equivalent to `new_window` command).
async fn handle_open_path(
    app: &AppHandle,
    uri: &str,
    _new_window: bool,
) -> Response {
    let state = app.state::<AppState>();

    // Same seam as `build_initial_args` in `main.rs`: a directory URI
    // becomes the new root with no initial document; a file URI becomes
    // the initial document and `init_window` derives root from its parent.
    // Treating a directory URI as a file (the previous behaviour) made
    // `init_window` strip one segment and root resolved to the parent
    // of the path the user actually typed (issue #20).
    let args = WindowArgs::for_open_target(uri);

    // A directory URI *is* the root — record it now (requirements.md #3).
    // File URIs are never recorded here: `init_window` records the parent
    // directory it derives from them.
    if args.root.is_some() {
        crate::history::record_root(app, uri);
    }

    // A file URI has no root yet — `init_window` derives it from the parent
    // and retitles the window then (requirements.md #17).
    // An ssh root also names its host (requirements.md #107 契約3 の追補 4).
    let title = crate::terminal::ssh_host::window_title_for_root(args.root.as_deref(), None);

    // The front window is read before the new one is registered, which makes
    // the new one the active window (requirements.md #12 追補b 契約2).
    let (label, front) = {
        let mut wm = state.window_manager.lock().await;
        let front = front_window_position(app, &wm);
        let label = wm.next_label();
        wm.register_window(label.clone(), args);
        (label, front)
    };
    // No tab group key, as in `create_window`: AppKit's window tabs are off
    // (requirements.md #92 契約17; `init_window` sets `tabbingMode` to
    // Disallowed).
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::default())
        .title(title)
        // Match the default from `tauri.conf.json` (issue #16) so
        // IPC-spawned windows aren't smaller than first-launch ones.
        .inner_size(1280.0, 800.0)
        // Let drags reach WKWebView (requirements.md #74 第3段 3-5, as in lib.rs).
        .disable_drag_drop_handler()
        // The Web inspector only where devtools_menu is on (Issue #810).
        .devtools(crate::features::is_enabled(crate::features::DEVTOOLS_MENU));
    // 要件92 追補a 契約1: the title bar is an overlay — the traffic lights stay, the
    // page draws the band (TitleBar.svelte) from their right to the window's edge.
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    // Placed like File ▸ New Window: 24px down and to the right of the front
    // window, or centred when there is none (requirements.md #12 追補b 契約2).
    // The window-state plugin leaves it alone — it restores only `main`.
    let builder = match cascade_from(front) {
        NewWindowPosition::At { x, y } => builder.position(x, y),
        NewWindowPosition::Center => builder.center(),
    };
    match builder.build() {
        Ok(_) => {
            tracing::info!("IPC: created window '{}' for '{}'", label, uri);
            Response::Ok
        }
        Err(e) => {
            tracing::error!("IPC: failed to create window: {}", e);
            // Rollback registration on failure.
            let mut wm = state.window_manager.lock().await;
            wm.unregister_window(&label);
            Response::Error {
                code: "WINDOW_CREATE_FAILED".into(),
                message: format!("failed to create window: {}", e),
            }
        }
    }
}

/// The event `handle_switch_root_request` sends to the front window: "the CLI
/// asked to switch the root to `root_uri`" (requirements.md #48 追補m). Same
/// spelling as the front's `ROOT_SWITCH_REQUESTED_EVENT`.
pub const ROOT_SWITCH_REQUESTED_EVENT: &str = "root_switch_requested";

/// Payload of `ROOT_SWITCH_REQUESTED_EVENT` — `{"root_uri": "<new root URI>"}`.
#[derive(Clone, Debug, serde::Serialize)]
pub struct RootSwitchRequestPayload {
    pub root_uri: String,
}

/// Handle `SwitchRoot` (`vellis -r`) — check the new root, then ask the front
/// window to switch to it (requirements.md #48 追補m).
///
/// A switch drops unsaved edits, so the window asks about them first, just
/// like a switch from the window itself (契約④), and only then calls
/// `switch_root_confirmed`, which performs the switch (`handle_switch_root`).
/// Nothing is switched here — root, watches, sessions, title and
/// `root_changed` stay untouched (契約3).
///
/// The URI and the listing are checked before the request is sent, so the CLI
/// still gets those failures (契約3). The CLI is answered as soon as the
/// request is sent; the window's answer is not awaited, and a Cancel never
/// reaches the CLI (契約4).
async fn handle_switch_root_request(
    app: &AppHandle,
    uri: &str,
) -> Response {
    let state = app.state::<AppState>();

    let new_root = match Uri::parse(uri) {
        Ok(u) => u,
        Err(e) => {
            return Response::Error {
                code: "INVALID_URI".into(),
                message: e.to_string(),
            }
        }
    };

    let provider = match state.fs_registry.resolve(&new_root) {
        Ok(p) => p,
        Err(e) => {
            return Response::Error {
                code: "PROVIDER_ERROR".into(),
                message: e.to_string(),
            }
        }
    };

    // Only a check: the switch lists the root again once the window confirmed.
    if let Err(e) = provider.list(&new_root).await {
        return Response::Error {
            code: "LIST_ERROR".into(),
            message: e.to_string(),
        };
    }

    let label = {
        let wm = state.window_manager.lock().await;
        wm.active_label().map(|s| s.to_string())
    };
    let Some(label) = label else {
        return Response::Error {
            code: "NO_ACTIVE_WINDOW".into(),
            message: "no active window to switch root on".into(),
        };
    };

    let payload = RootSwitchRequestPayload {
        root_uri: new_root.raw.clone(),
    };
    if let Err(e) = app.emit_to(&label, ROOT_SWITCH_REQUESTED_EVENT, &payload) {
        tracing::warn!(
            "Failed to emit {} to '{}': {}",
            ROOT_SWITCH_REQUESTED_EVENT,
            label,
            e
        );
        return Response::Error {
            code: "EMIT_FAILED".into(),
            message: e.to_string(),
        };
    }

    tracing::info!(
        "IPC: asked window '{}' to switch root to '{}'",
        label,
        new_root.raw
    );
    Response::Ok
}

/// Switch the root of window `label` and emit `root_changed` to it.
///
/// Called by `switch_root_confirmed` once that window confirmed a `vellis -r`
/// switch (requirements.md #48 追補m). The window is the one that confirmed,
/// not the front one — another window may have come to the front while the
/// dialog was open. Unlike `set_root`, nothing is recorded in the history.
pub(crate) async fn handle_switch_root(
    app: &AppHandle,
    label: &str,
    uri: &str,
) -> Response {
    let state = app.state::<AppState>();

    let new_root = match Uri::parse(uri) {
        Ok(u) => u,
        Err(e) => {
            return Response::Error {
                code: "INVALID_URI".into(),
                message: e.to_string(),
            }
        }
    };

    // List entries under the new root.
    let provider = match state.fs_registry.resolve(&new_root) {
        Ok(p) => p,
        Err(e) => {
            return Response::Error {
                code: "PROVIDER_ERROR".into(),
                message: e.to_string(),
            }
        }
    };

    let entries = match provider.list(&new_root).await {
        Ok(e) => e,
        Err(e) => {
            return Response::Error {
                code: "LIST_ERROR".into(),
                message: e.to_string(),
            }
        }
    };
    // Same as `set_root`: the tree never sees what the exclude settings hide
    // (requirements.md #65 契約9).
    let entries = filter_tree_entries(&new_root, &new_root, entries);

    let mut wm = state.window_manager.lock().await;
    let win_state = match wm.get_mut(label) {
        Some(s) => s,
        None => {
            return Response::Error {
                code: "WINDOW_NOT_FOUND".into(),
                message: format!("window '{}' not registered", label),
            }
        }
    };

    // Same as `set_root`: the documents stay (requirements.md #92 契約18) — a
    // root change closes no tab, so the window's sessions are left alone.
    let document_retained = true;

    // Tear down the previous directory watch first; the new one is
    // attached after the manager lock is released because
    // `subscribe_directory` awaits the coordinator mutex
    // (issue #18 — keep the same shape as the `set_root` command).
    win_state.root_watch = None;
    // 展開中サブディレクトリの監視も旧 root と一緒に手放す(要件#18 —
    // `set_root` コマンドと同じ扱い)。
    win_state.dir_watches.clear();
    win_state.root_uri = Some(new_root.clone());
    // Req 103 contract 2 no 6: the user selected this root (a history picker becomes its window).
    win_state.mark_root_selected();
    win_state.clear_root_failed();

    let payload = RootPayload {
        root_uri: new_root.raw.clone(),
        entries,
        document_retained,
    };

    // Drop the lock before emitting and before awaiting the coordinator.
    drop(wm);
    // requirements.md #124 契約1 の 7: the Agents window lists the new root now.
    crate::agents::windows_changed(app);

    let coordinator = state.coordinator.clone();
    let new_watch = match coordinator
        .subscribe_directory(
            new_root.clone(),
            WindowId(label.to_string()),
            app.clone(),
        )
        .await
    {
        Ok(sub) => Some(sub),
        Err(e) => {
            tracing::warn!(
                "SwitchRoot: failed to subscribe directory watch on {}: {}",
                new_root.raw,
                e
            );
            None
        }
    };

    let mut wm = state.window_manager.lock().await;
    if let Some(win_state) = wm.get_mut(label) {
        win_state.root_watch = new_watch;
    }
    drop(wm);

    // The window is named after its root folder, so an IPC root switch
    // retitles it just like the `set_root` command does (requirements.md #17).
    // Best-effort: the root switch itself has already succeeded.
    let title = crate::terminal::ssh_host::window_title_for_root(Some(&new_root.raw), None);
    if let Some(window) = app.get_window(label) {
        if let Err(e) = window.set_title(&title) {
            tracing::warn!(
                "SwitchRoot: failed to set the title of '{}' to '{}': {}",
                label,
                title,
                e
            );
        }
    }

    // Emit `root_changed` event to the window that confirmed.
    // For IPC-originated root switches, we use events (not command return values).
    if let Err(e) = app.emit_to(label, "root_changed", &payload) {
        tracing::warn!("Failed to emit root_changed to '{}': {}", label, e);
    }

    tracing::info!(
        "IPC: switched root to '{}' on window '{}'",
        new_root.raw,
        label
    );
    Response::Ok
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Test that dispatch routes OpenPath correctly (routing logic only).
    /// Full integration with WebviewWindow requires a running Tauri app.
    #[test]
    fn request_variants_are_exhaustive() {
        // Compile-time check: if a new Request variant is added,
        // this match must be updated.
        let requests = vec![
            Request::OpenPath {
                uri: "file:///tmp/test.md".into(),
                new_window: false,
            },
            Request::SwitchRoot {
                uri: "file:///tmp".into(),
            },
            Request::ShowMarks,
            Request::ShowChanged,
            Request::Ping,
            Request::Shutdown,
            // 要件94 で更新(2026-12-04 由谷承認): `vellis --statusline-relay` の AgentStatus(契約8)。
            Request::AgentStatus {
                report: crate::agents::usage::AgentStatusReport::default(),
            },
        ];
        for req in requests {
            // Just verify we can match all variants without panic.
            match req {
                Request::OpenPath { .. } => {}
                Request::SwitchRoot { .. } => {}
                Request::ShowMarks => {}
                Request::ShowChanged => {}
                Request::Ping => {}
                Request::Shutdown => {}
                Request::AgentStatus { .. } => {}
            }
        }
    }
}
