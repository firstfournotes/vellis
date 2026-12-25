//! Sending files dropped on a remote terminal to its host (要件120).
//!
//! - `terminal_send_drop`: the contents the page read from
//!   `DataTransfer.files`, as a raw body (`decode_drop_request`).
//! - `terminal_send_local_drop`: tree rows of a local root, read here from
//!   this Mac (`read_local_drop_files`, only under the window's root).
//!
//! Both check the calling window first (document windows only), then the
//! host the page names against what that window shows (`drop_host_allowed`:
//! its ssh root, the registered machines, the foreground ssh destinations of
//! its terminals and of the selected panes of its tmux tabs of this Mac —
//! 要件111 契約11), and send through the shared `SshProvider` (the same pool,
//! known_hosts check and keys as an ssh root) to
//! `~/.cache/vellis/drops/<stamp>/`. No program is run on the host, only this
//! Mac's tmux is asked for the selected panes, and nothing is logged
//! (契約4・11).

use std::collections::HashMap;
#[cfg(feature = "provider-ssh")]
use std::hash::{BuildHasher, Hasher};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State, Window};

use super::AppState;
use crate::errors::FsError;
use crate::fs::ssh_drop::DropFile;
use crate::fs::uri::Authority;
use crate::terminal::remote_drop::{
    decode_drop_request, drop_host_allowed, drop_host_of_root_or_registered, drop_host_unclear, drop_route_of, drop_route_scope, read_local_drop_files,
    DropReport, DropRoute, DROP_ROUTE_HEADER, UNCLEAR_HOST_MESSAGE,
};
use crate::sessions::{tmux_tab_ssh_hosts, tmux_tabs_now};
use crate::terminal::session::{pane_ssh_host, pane_ssh_unclear_host, TerminalManager};
use crate::terminal::ssh_host::SshHost;
use crate::terminal::terminal_allowed;
use crate::tmux::{TmuxClient, TmuxState};

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use a terminal"))
    }
}

/// The calling window's root as it holds it (`None` while the history picker is up).
async fn window_root_uri(state: &AppState, label: &str) -> Option<String> {
    let wm = state.window_manager.lock().await;
    wm.get(label)
        .and_then(|w| w.root_uri.as_ref().map(|u| u.raw.clone()).or_else(|| w.initial_args.root.clone()))
}

/// `agents.remoteHosts` (where a remote tmux tab's host comes from).
fn registered_hosts() -> Vec<String> {
    crate::settings::default_settings_path()
        .map(|path| crate::settings::read_remote_hosts(&path).hosts)
        .unwrap_or_default()
}

/// The ssh in front of the selected panes of a window's tmux tabs of this Mac
/// (要件111 契約11 (m)).
#[derive(Debug, Default)]
pub struct PaneSsh {
    /// Every destination.
    pub hosts: Vec<SshHost>,
    /// Those whose options change where it connects.
    pub unclear: Vec<SshHost>,
}

/// The [`PaneSsh`] of the window `label`. A tmux that cannot be read is an
/// error, never "no ssh": a registered `dev` would then be sent what was
/// dropped on `ssh -p 2222 dev`. So is a tab whose session now is not known:
/// which tab was dropped on is not told here.
pub fn pane_ssh_of(label: &str, terminals: &TerminalManager, tmux: &TmuxState) -> Result<PaneSsh, String> {
    let refused = || UNCLEAR_HOST_MESSAGE.to_string();
    // Opening a tmux tab looked the path up. Without one there is no tab, and
    // tmux is not run (the empty path would fail to run, an error).
    let client = TmuxClient::new(tmux.cached_tmux_path().flatten().unwrap_or_default(), None);
    let now = tmux_tabs_now(tmux, label, &|id| terminals.shell_pid(label, id).ok(), &client).map_err(|_| refused())?;
    if now.is_empty() {
        return Ok(PaneSsh::default());
    }
    let tabs = now.into_iter().map(|(id, session)| Some((id, session?))).collect::<Option<HashMap<_, _>>>().ok_or_else(refused)?;
    let active = client.list_active_pane_pids().map_err(|_| refused())?;
    Ok(PaneSsh {
        hosts: tmux_tab_ssh_hosts(&tabs, &active, &pane_ssh_host).into_values().collect(),
        unclear: tmux_tab_ssh_hosts(&tabs, &active, &pane_ssh_unclear_host).into_values().collect(),
    })
}

/// The host the page named, checked against what the window `label` shows.
/// A host only a foreground ssh would allow (③), whose options change where
/// it connects, is refused before anything else (契約1 ③: `ssh -p 2222 dev`
/// is not `dev` as Vellis connects), unless the page took it from the
/// window's ssh root (①) or a registered machine's tmux tab (②) — `route`,
/// the tab the page names, decides which of those counts. The tmux tabs of
/// this Mac are looked at for ③ only, so ①② do not depend on tmux.
fn checked_host(
    host: &str,
    route: DropRoute,
    root: Option<&str>,
    label: &str,
    terminals: &TerminalManager,
    tmux: &TmuxState,
) -> Result<Authority, String> {
    let panes = if route == DropRoute::Foreground { pane_ssh_of(label, terminals, tmux)? } else { PaneSsh::default() };
    let mut unclear = terminals.ssh_unclear_hosts_of(label);
    unclear.extend(panes.unclear);
    let registered = registered_hosts();
    let (scope_root, scope_registered) = drop_route_scope(route, root, &registered);
    if drop_host_unclear(host, &unclear)
        && !drop_host_of_root_or_registered(host, scope_root, scope_registered)
    {
        return Err(UNCLEAR_HOST_MESSAGE.to_string());
    }
    let foreground: Vec<SshHost> = terminals.ssh_hosts_of(label).into_values().chain(panes.hosts).collect();
    drop_host_allowed(host, root, &registered, &foreground)
}

/// [`checked_host`] off the async runtime (it runs tmux, looks at processes
/// and reads the settings file).
async fn checked_host_blocking(
    app: &AppHandle,
    host: String,
    route: DropRoute,
    root: Option<String>,
    label: String,
) -> Result<Authority, String> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        checked_host(&host, route, root.as_deref(), &label, &app.state::<TerminalManager>(), &app.state::<TmuxState>())
    })
    .await
    .map_err(|_| "Could not check the host.".to_string())?
}

/// One line for the page: the limit's own words (契約7), else the first line.
fn drop_error(e: FsError) -> String {
    match e {
        FsError::FileTooLarge(message) => message,
        other => other.to_string().lines().next().unwrap_or_default().to_string(),
    }
}

/// A number for the drop folder's name (four characters of it are used).
#[cfg(feature = "provider-ssh")]
fn random_suffix() -> u32 {
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default());
    hasher.finish() as u32
}

/// Send `files` over the shared `SshProvider`.
#[cfg_attr(not(feature = "provider-ssh"), allow(unused_variables))]
async fn send(state: &AppState, authority: &Authority, files: Vec<DropFile>) -> Result<DropReport, String> {
    #[cfg(feature = "provider-ssh")]
    {
        let ssh = state.fs_registry.ssh().ok_or_else(|| "SSH is not available.".to_string())?;
        let now = chrono::Local::now().naive_local();
        let outcome = ssh.send_drop(authority, files, now, random_suffix()).await.map_err(drop_error)?;
        Ok(DropReport::from(outcome))
    }
    #[cfg(not(feature = "provider-ssh"))]
    {
        Err("SSH is not available in this build.".to_string())
    }
}

/// The contents of files dropped on a remote terminal (契約2〜8): the raw
/// body of the page's `encodeDropRequest`. Answers the remote paths written.
#[tauri::command]
pub async fn terminal_send_drop(
    request: Request<'_>,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DropReport, String> {
    let label = caller(&window)?;
    let InvokeBody::Raw(body) = request.body() else {
        return Err("Not a drop request.".to_string());
    };
    let drop = decode_drop_request(body)?;
    let route = drop_route_of(request.headers().get(DROP_ROUTE_HEADER).and_then(|v| v.to_str().ok()));
    let root = window_root_uri(&state, &label).await;
    let authority = checked_host_blocking(&app, drop.host, route, root, label).await?;
    send(&state, &authority, drop.files).await
}

/// Tree rows of a local root dropped on a remote terminal (契約9): the files
/// under the window's root are read here and sent; folders and what could not
/// be read are answered by name.
#[tauri::command]
pub async fn terminal_send_local_drop(
    host: String,
    paths: Vec<String>,
    request: Request<'_>,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DropReport, String> {
    let label = caller(&window)?;
    let route = drop_route_of(request.headers().get(DROP_ROUTE_HEADER).and_then(|v| v.to_str().ok()));
    let root = window_root_uri(&state, &label).await;
    let authority = checked_host_blocking(&app, host, route, root.clone(), label).await?;
    let read = tokio::task::spawn_blocking(move || read_local_drop_files(root.as_deref(), &paths))
        .await
        .map_err(|_| "Could not read the files.".to_string())?
        .map_err(drop_error)?;
    let mut report = if read.files.is_empty() { DropReport::default() } else { send(&state, &authority, read.files).await? };
    report.folders = read.folders;
    report.unreadable = read.unreadable;
    Ok(report)
}
