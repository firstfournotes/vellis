//! Tauri commands of the tmux panel (requirements.md #95).
//!
//! Every command checks the calling window first (`terminal_allowed`, the
//! same rule as the terminal, 契約11 の 4). The page sends only a session
//! name, one of three launch words, booleans and numbers (契約11 の 1): the
//! root comes from the window's own state in Rust, tmux's arguments are built
//! by [`crate::tmux`], and tmux runs only through [`TmuxClient`] and the
//! terminal's [`TerminalManager`].

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{Emitter, Manager, State, Window};

use super::terminal::TerminalStarted;
use super::AppState;
use crate::terminal::session::{SpawnSpec, TerminalManager};
use crate::terminal::{
    account_shell, apple_locale, available_locales, default_lang, local_host_name, resolve_login_shell,
    terminal_allowed, terminal_env, validate_terminal_cwd, TerminalEnvContext,
};
use crate::agents::process::ppid_of;
use crate::agents::remote::RemoteFailure;
use crate::agents::read_claude_sessions_now;
use crate::agents::wake_agents_poller;
use crate::agents::is_agents_window;
use crate::tmux::claude_rename::spawn_follow_claude_rename;
use crate::agents::table::RemotePhase;
use crate::settings::{default_settings_path, read_remote_hosts};
use crate::tmux::remote::{
    build_remote_dashboard_groups, build_remote_rows, parse_remote_tmux_output, parse_remote_tmux_run, remote_attach_args,
    remote_kill_session_command, remote_known_roots, remote_new_session_command, remote_root_path,
    remote_tmux_failure_message, remote_tmux_host_allowed, remote_tmux_host_check, remote_tmux_phase_of, ssh_root_target,
    RemoteTmuxRead, RemoteTmuxRun, TmuxRemoteSessionRenamed, REMOTE_TMUX_COMMAND, REMOTE_TMUX_NOT_INSTALLED_MESSAGE,
    TMUX_REMOTE_SESSION_RENAMED_EVENT,
};
use crate::tmux::{
    attach_args_with_features, build_dashboard_groups, build_rows, dashboard_known_roots, default_tmux_session_name, sanitize_tmux_session_name, session_exists_message,
    session_gone_message, tmux_takes_client_features, ScrollDirection, TmuxClient, TmuxLaunch, TmuxPanesRetitled, TmuxRevealTab, TmuxRootGroup, TmuxSessionRenamed, TmuxSessionRow,
    TmuxState, TMUX_CLIENT_FEATURES, TMUX_EMPTY_NAME_MESSAGE, TMUX_NOT_INSTALLED_MESSAGE, TMUX_REMOTE_ROOT_MESSAGE, TMUX_REVEAL_TAB_EVENT,
    TMUX_CLAUDE_RENAME_HELD_EVENT, TMUX_PANES_RETITLED_EVENT, TMUX_SESSION_RENAMED_EVENT,
};

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use tmux"))
    }
}

/// requirements.md #116 契約1: who may call `tmux_rename_session` — the
/// document windows (as every tmux command) and the Agents window (Rename
/// Session… of its rows). No other tmux command is open to the Agents window.
pub fn rename_session_allowed(label: &str) -> bool {
    terminal_allowed(label) || is_agents_window(label)
}

fn rename_caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if rename_session_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot rename a tmux session"))
    }
}

pub(crate) fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("/"))
}

pub(crate) fn login_shell() -> String {
    resolve_login_shell(account_shell().as_deref(), std::env::var("SHELL").ok().as_deref())
}

/// The window's root as Rust knows it.
pub(crate) enum Root {
    /// No root (the history picker).
    None,
    /// An ssh root (its URI as the window holds it: 要件108 reads its host
    /// and path with `ssh_root_target`).
    Remote(String),
    /// A local folder.
    Local(PathBuf),
}

/// The name of the last folder of `path` (empty for `/`).
fn last_folder_name(path: &std::path::Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// The name of the last folder of an ssh root's path on its machine (`~`
/// read with `home`): what the "+" of its panels names a session after.
pub(crate) fn remote_root_folder_name(root_path: &str, home: Option<&str>) -> String {
    last_folder_name(std::path::Path::new(&remote_root_path(root_path, home).unwrap_or_else(|| root_path.to_string())))
}

impl Root {
    pub(crate) fn folder_name(&self) -> String {
        match self {
            Root::Local(path) => last_folder_name(path),
            _ => String::new(),
        }
    }
}

pub(crate) async fn window_root(state: &AppState, label: &str) -> Root {
    let raw = {
        let wm = state.window_manager.lock().await;
        wm.get(label).and_then(|w| {
            w.root_uri
                .as_ref()
                .map(|u| u.raw.clone())
                .or_else(|| w.initial_args.root.clone())
        })
    };
    match raw.as_deref() {
        None => Root::None,
        Some(root) if root.starts_with("file://") => match validate_terminal_cwd(root, root) {
            Ok(dir) => Root::Local(dir),
            Err(_) => Root::None,
        },
        Some(root) if root.starts_with('/') => Root::Local(PathBuf::from(root)),
        Some(root) => Root::Remote(root.to_string()),
    }
}

/// The tmux client, or None without tmux. The first lookup runs the login
/// shell, so it happens on a blocking thread (never on the async runtime's).
pub(crate) async fn client(window: &Window, tmux: &TmuxState) -> Option<TmuxClient> {
    let path = match tmux.cached_tmux_path() {
        Some(path) => path,
        None => {
            let app = window.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || app.state::<TmuxState>().tmux_path(login_shell))
                .await
                .ok()
                .flatten()
        }
    };
    path.map(|path| TmuxClient::new(path, None))
}

/// Run blocking tmux work off the async runtime's threads.
pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| format!("tmux did not answer: {e}"))?
}

fn now_seconds() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// The listing part of what `tmux_list` answers (`TmuxListing` in `src/lib/tmux-panel.ts`).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TmuxListing {
    /// tmux was found (要件108: on the window's SSH machine, for an ssh root).
    pub available: bool,
    /// The root is an ssh folder (要件108: the rows are that machine's).
    pub remote: bool,
    /// The name the new-session field starts with (契約5 の 1).
    pub default_name: String,
    pub rows: Vec<TmuxSessionRow>,
    /// 要件98: every session of this Mac grouped by root, for the Dashboard
    /// (only when it sent `roots`; left out of the panel's answer).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<Vec<TmuxRootGroup>>,
    /// 要件98 契約12: the `$HOME` of the SSH machine listed (`host`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<String>,
    /// 要件98 契約13: why the SSH machine could not be listed (the page keeps
    /// the last groups, shown faded).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_failure: Option<RemotePhase>,
}

/// What `tmux_list` answers: a [`TmuxListing`], flat, and for the panel of
/// an ssh root's window that window's SSH machine (要件108 契約1:
/// `[user@]host[:port]` of its root, decided here), where the panel opens,
/// makes and ends. A local root's answer is the listing's JSON unchanged.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TmuxPanelListing {
    #[serde(flatten)]
    pub listing: TmuxListing,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

impl From<TmuxListing> for TmuxPanelListing {
    fn from(listing: TmuxListing) -> Self {
        TmuxPanelListing { listing, host: None }
    }
}

/// 要件98 契約17: `host` is one of `agents.remoteHosts` (and one `ssh` may be
/// given).
fn check_registered_host(host: &str) -> Result<(), String> {
    remote_tmux_host_check(host, &registered_hosts())
}

/// `agents.remoteHosts` as the settings hold them (none when unreadable).
fn registered_hosts() -> Vec<String> {
    default_settings_path().map(|path| read_remote_hosts(&path).hosts).unwrap_or_default()
}

/// One run of a fixed `command` of `crate::tmux::remote` on `host` over
/// 要件5's connection (shared with the Agents window's pollers), within
/// `REMOTE_RUN_TIMEOUT`: its standard output.
pub(crate) async fn run_remote(host: &str, command: &str) -> Result<String, RemoteFailure> {
    #[cfg(feature = "provider-ssh")]
    {
        let pool = crate::agents::remote::shared_exec_pool();
        crate::agents::remote::run_fixed_command(&pool, host, command).await
    }
    #[cfg(not(feature = "provider-ssh"))]
    {
        let _ = (host, command);
        Err(RemoteFailure::Unreachable("this build has no ssh".to_string()))
    }
}

/// 要件98 契約12: one run of [`REMOTE_TMUX_COMMAND`] on `host`, read.
async fn read_remote_tmux(host: &str) -> Result<RemoteTmuxRead, RemoteFailure> {
    parse_remote_tmux_output(&run_remote(host, REMOTE_TMUX_COMMAND).await?)
}

/// The Vellis tabs attached to each session of `host`, by name, after the
/// tabs attached to a session renamed there took its new name (by id; every
/// window is told: [`TMUX_REMOTE_SESSION_RENAMED_EVENT`]). Tabs closed since
/// they attached no longer count.
fn remote_tab_counts(
    window: &Window,
    host: &str,
    read: &RemoteTmuxRead,
    terminals: &TerminalManager,
    tmux: &TmuxState,
) -> HashMap<String, u32> {
    tmux.retain_terminals(|owner, id| terminals.shell_pid(owner, id).is_ok());
    for (from, to) in tmux.refresh_remote_names(host, &read.sessions) {
        let renamed = TmuxRemoteSessionRenamed { host: host.to_string(), from, to };
        if let Err(e) = window.app_handle().emit(TMUX_REMOTE_SESSION_RENAMED_EVENT, renamed) {
            tracing::warn!("tmux: could not tell the windows about a remote rename: {}", e);
        }
    }
    tmux.remote_clients_by_name(host)
}

/// 要件98 契約12・13: the Dashboard's groups of the SSH machine `host`. A
/// failure to reach or read it is an answer too (`remote_failure`). The tabs
/// attached to a session renamed on the machine take its new name (by id)
/// before they are counted, and every window is told
/// ([`TMUX_REMOTE_SESSION_RENAMED_EVENT`]).
async fn list_remote(
    window: &Window,
    host: String,
    roots: Vec<String>,
    terminals: &TerminalManager,
    tmux: &TmuxState,
) -> Result<TmuxListing, String> {
    check_registered_host(&host)?;
    let read = match read_remote_tmux(&host).await {
        Ok(read) => read,
        Err(failure) => {
            let remote_failure = Some(remote_tmux_phase_of(&host, &failure));
            return Ok(TmuxListing { available: true, remote: true, remote_failure, ..Default::default() });
        }
    };
    if read.tmux_path.is_none() {
        return Ok(TmuxListing { remote: true, groups: Some(Vec::new()), home: read.home, ..Default::default() });
    }
    let clients = remote_tab_counts(window, &host, &read, terminals, tmux);
    let known = remote_known_roots(&host, &roots);
    let groups = build_remote_dashboard_groups(&host, &read, &known, now_seconds(), &clients);
    Ok(TmuxListing { available: true, remote: true, groups: Some(groups), home: read.home, ..Default::default() })
}

/// 要件108 契約1〜3・8: the panel's rows of a window whose root is
/// `root_uri` (`ssh://…`): one run of [`REMOTE_TMUX_COMMAND`] on the root's
/// host — registered in `agents.remoteHosts` or not (the root opened that
/// connection) —, the sessions under the root's path. A failure to reach or
/// read it is an answer too (`remote_failure`, no rows); no tmux there is
/// `available: false`.
///
/// #1004: only the sessions under the root — an ssh root's window has no Show all.
async fn list_ssh_root(
    window: &Window,
    root_uri: &str,
    terminals: &TerminalManager,
    tmux: &TmuxState,
) -> Result<TmuxPanelListing, String> {
    let (host, root_path) = ssh_root_target(root_uri)?;
    let read = read_remote_tmux(&host).await;
    let home = read.as_ref().ok().and_then(|read| read.home.as_deref());
    let folder = remote_root_folder_name(&root_path, home);
    let listing = match read {
        Err(failure) => TmuxListing {
            available: true,
            remote: true,
            default_name: default_tmux_session_name(&folder, &[]),
            remote_failure: Some(remote_tmux_phase_of(&host, &failure)),
            ..Default::default()
        },
        Ok(read) if read.tmux_path.is_none() => TmuxListing {
            available: false,
            remote: true,
            default_name: default_tmux_session_name(&folder, &[]),
            home: read.home,
            ..Default::default()
        },
        Ok(read) => {
            let clients = remote_tab_counts(window, &host, &read, terminals, tmux);
            let names: Vec<&str> = read.sessions.iter().map(|s| s.name.as_str()).collect();
            let default_name = default_tmux_session_name(&folder, &names);
            let rows = build_remote_rows(&read, &root_path, false, now_seconds(), &clients);
            TmuxListing { available: true, remote: true, default_name, rows, home: read.home, ..Default::default() }
        }
    };
    Ok(TmuxPanelListing { listing, host: Some(host) })
}

/// The sessions under the window's root (all of them with `show_all`).
///
/// 要件98: with `roots` (the Dashboard's known roots as URIs), every session
/// of this Mac also comes grouped by root in `groups` — whatever the window's
/// root is, an ssh one too (the Dashboard lists This Mac).
///
/// 要件98 ステージ2: with `host` (one of `agents.remoteHosts`), the groups of
/// that SSH machine instead (`list_remote`), whatever this Mac has.
///
/// 要件108: without `roots`, the panel of an ssh root's window lists the
/// sessions of the root's machine under the root (`list_ssh_root`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tmux_list(
    show_all: bool,
    roots: Option<Vec<String>>,
    host: Option<String>,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<TmuxPanelListing, String> {
    let label = caller(&window)?;
    if let Some(host) = host {
        return list_remote(&window, host, roots.unwrap_or_default(), &terminals, &tmux).await.map(Into::into);
    }
    let root = window_root(&state, &label).await;
    let default_folder = root.folder_name();
    let remote = matches!(root, Root::Remote(_));
    // 要件98: the Dashboard's known roots (ssh ones dropped). Decided before
    // the ssh root's read: the Dashboard lists This Mac either way.
    let known = roots.map(|uris| dashboard_known_roots(&uris));
    // 要件108: the panel of an ssh root's window lists that machine (even
    // when this Mac has no tmux).
    if let (None, Root::Remote(root_uri)) = (&known, &root) {
        return list_ssh_root(&window, root_uri, &terminals, &tmux).await;
    }
    let Some(client) = client(&window, &tmux).await else {
        return Ok(TmuxListing {
            available: false,
            remote,
            default_name: default_tmux_session_name(&default_folder, &[]),
            rows: Vec::new(),
            groups: known.map(|_| Vec::new()),
            ..Default::default()
        }
        .into());
    };
    // Terminals that have gone since they attached no longer count as "here".
    tmux.retain_terminals(|owner, id| terminals.shell_pid(owner, id).is_ok());
    let clients = tmux.clients_by_session();
    let root_path = match &root {
        Root::Local(path) => Some(path.clone()),
        _ => None,
    };
    blocking(move || {
        let sessions = client.list_sessions()?;
        let panes = client.list_panes()?;
        let names: Vec<&str> = sessions.iter().map(|s| s.name.as_str()).collect();
        let default_name = default_tmux_session_name(&default_folder, &names);
        let (home, now) = (home_dir(), now_seconds());
        // No root: nothing is under it, so only Show All lists (folders from home).
        // The Dashboard (`roots`) uses only the groups: no panel rows are built for it
        // (an ssh root's window here is the Dashboard's: its panel took list_ssh_root).
        let rows = if known.is_some() {
            Vec::new()
        } else {
            build_rows(&sessions, &panes, root_path.as_deref(), &home, now, show_all, &clients)
        };
        let groups = known.map(|known| build_dashboard_groups(&sessions, &panes, &known, &home, now, &clients));
        Ok(TmuxListing { available: true, remote, default_name, rows, groups, ..Default::default() }.into())
    })
    .await
}

/// What `tmux_new_session` answers.
#[derive(Serialize)]
pub struct TmuxCreated {
    pub id: String,
    /// The name as made (sanitized).
    pub name: String,
}

/// 要件108 契約5・6: one run of [`REMOTE_TMUX_COMMAND`] on `host` for making
/// or ending a session there; no tmux there, or a failure, as its one line.
async fn read_remote_with_tmux(host: &str) -> Result<RemoteTmuxRead, String> {
    let read = read_remote_tmux(host).await.map_err(|failure| remote_tmux_failure_message(host, &failure))?;
    if read.tmux_path.is_none() {
        return Err(REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string());
    }
    Ok(read)
}

/// 要件108 契約5・6: one run of a made or ended session's `command` on
/// `host`, read: the new session's id (a new session's run), if tmux made
/// one. No tmux there, or a failure, as its one line.
async fn run_remote_tmux(host: &str, command: &str) -> Result<Option<String>, String> {
    let fail = |failure: RemoteFailure| remote_tmux_failure_message(host, &failure);
    match parse_remote_tmux_run(&run_remote(host, command).await.map_err(fail)?).map_err(fail)? {
        RemoteTmuxRun::NoTmux => Err(REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string()),
        RemoteTmuxRun::Done { session } => Ok(session),
    }
}

/// The id of the session named exactly `session` in a machine's listing.
fn remote_session_id(read: &RemoteTmuxRead, session: &str) -> Result<String, String> {
    read.sessions.iter().find(|s| s.name == session).map(|s| s.id.clone()).ok_or_else(|| session_gone_message(session))
}

/// 要件108 契約5: a new session named `name` (cleaned) on the machine of the
/// window's ssh root `root_uri`, in the root's folder, starting `launch`.
/// The listing tells whether the name is taken and the machine's home (a
/// root written from `~`).
pub(crate) async fn new_remote_session(root_uri: &str, name: String, launch: TmuxLaunch) -> Result<TmuxCreated, String> {
    let (host, root_path) = ssh_root_target(root_uri)?;
    let read = read_remote_with_tmux(&host).await?;
    if read.sessions.iter().any(|s| s.name == name) {
        return Err(session_exists_message(&name));
    }
    let cwd = remote_root_path(&root_path, read.home.as_deref())
        .ok_or_else(|| format!("The home folder on {host} is not known."))?;
    let command = remote_new_session_command(&name, &cwd, launch)?;
    match run_remote_tmux(&host, &command).await? {
        Some(id) => Ok(TmuxCreated { id, name }),
        None => Err(format!("Could not make the session {name} on {host}.")),
    }
}

/// A new session in the root, starting `launch` (契約5).
#[tauri::command]
pub async fn tmux_new_session(
    name: String,
    launch: TmuxLaunch,
    window: Window,
    state: State<'_, AppState>,
    tmux: State<'_, TmuxState>,
) -> Result<TmuxCreated, String> {
    let label = caller(&window)?;
    let clean = sanitize_tmux_session_name(&name).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    let cwd = match window_root(&state, &label).await {
        Root::Local(dir) if dir.is_dir() => dir,
        Root::Local(dir) => return Err(format!("Folder not found: {}.", dir.display())),
        Root::Remote(root_uri) => return new_remote_session(&root_uri, clean, launch).await,
        Root::None => return Err("This window has no folder.".to_string()),
    };
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    blocking(move || {
        if client.session_id_by_name(&clean)?.is_some() {
            return Err(session_exists_message(&clean));
        }
        let id = client.create_session(&clean, &cwd, launch)?;
        Ok(TmuxCreated { id, name: clean })
    })
    .await
}

/// Attach a terminal tab to the session named `session` (契約6・契約8).
///
/// 要件98 契約14: with `host`, the session of that SSH machine, through
/// `ssh -t` in the tab's login shell (`open_remote`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tmux_open(
    session: String,
    detach_others: bool,
    cols: u16,
    rows: u16,
    host: Option<String>,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<i32>,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<TerminalStarted, String> {
    let label = caller(&window)?;
    if let Some(host) = host {
        check_remote_host(&host, &state, &label).await?;
        let pty = PtyIo { cols, rows, on_output, on_exit };
        return open_remote(&window, &label, &host, &session, detach_others, pty, &terminals, &tmux).await;
    }
    let cwd = match window_root(&state, &label).await {
        Root::Local(dir) if dir.is_dir() => dir,
        Root::Remote(_) => return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string()),
        _ => home_dir(),
    };
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    let tmux_path = client.path().to_path_buf();
    let name = session.clone();
    let (session_id, takes_features) =
        blocking(move || Ok((client.session_id_by_name(&name)?, tmux_takes_client_features(&client.version()))))
            .await?;
    let session_id = session_id.ok_or_else(|| session_gone_message(&session))?;
    // OSC 8 hyperlinks reach the tab only when the client has the feature (Issue #978).
    let features: &[&str] = if takes_features { TMUX_CLIENT_FEATURES } else { &[] };

    let args = attach_args_with_features(&tmux_path, None, &session_id, detach_others, features);
    let pty = PtyIo { cols, rows, on_output, on_exit };
    let id = spawn_client(&window, &label, cwd, args, pty, &terminals, &tmux, |tmux, id| {
        tmux.register(&label, id, &session_id)
    })?;
    Ok(TerminalStarted {
        id,
        notice: None,
        // A tmux tab's link base is its pane's current folder, asked on each
        // click (`tmux_pane_path`); the page falls back to the root.
        base_dir: None,
        home: Some(home_dir().to_string_lossy().into_owned()),
        host_name: local_host_name(),
    })
}

/// The tab's side of an attach: its size and the channels its output and its
/// exit code go to.
struct PtyIo {
    cols: u16,
    rows: u16,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<i32>,
}

/// Start the login shell with `args` (an attach) in a terminal tab of
/// `label`, in `cwd` with the same PTY and environment as a terminal tab
/// (契約6 の 3), and remember the attach with `register`. The client's end
/// forgets it (the tab may stay open on a non-zero exit code).
#[allow(clippy::too_many_arguments)]
fn spawn_client(
    window: &Window,
    label: &str,
    cwd: PathBuf,
    args: Vec<String>,
    pty: PtyIo,
    terminals: &TerminalManager,
    tmux: &TmuxState,
    register: impl FnOnce(&TmuxState, u32),
) -> Result<u32, String> {
    let PtyIo { cols, rows, on_output, on_exit } = pty;
    let cwd_str = cwd.to_string_lossy().into_owned();
    let version = window.app_handle().package_info().version.to_string();
    let env = terminal_env(
        std::env::vars(),
        &TerminalEnvContext { cwd: &cwd_str, app_version: &version },
        || default_lang(apple_locale().as_deref(), &available_locales()),
    );
    let spec = SpawnSpec { program: PathBuf::from(login_shell()), args, cwd, env, cols, rows };
    let terminal_slot: Arc<OnceLock<u32>> = Arc::new(OnceLock::new());
    let exited = Arc::new(AtomicBool::new(false));
    let app = window.app_handle().clone();
    let owner = label.to_string();
    let (exit_slot, exit_flag) = (terminal_slot.clone(), exited.clone());
    let id = terminals.spawn(
        label,
        spec,
        Box::new(move |bytes| {
            let n = bytes.len();
            if let Err(e) = on_output.send(InvokeResponseBody::Raw(bytes)) {
                tracing::warn!("tmux: could not deliver {} bytes: {}", n, e);
            }
        }),
        Box::new(move |code| {
            exit_flag.store(true, Ordering::SeqCst);
            if let (Some(id), Some(tmux)) = (exit_slot.get(), app.try_state::<TmuxState>()) {
                tmux.forget_terminal(&owner, *id);
            }
            if let Err(e) = on_exit.send(code) {
                tracing::warn!("tmux: could not deliver the exit code: {}", e);
            }
        }),
    )?;
    // 契約7 の 3: closing a tmux tab only detaches, so it never counts as running.
    terminals.exempt_from_busy(label, id)?;
    let _ = terminal_slot.set(id);
    register(tmux, id);
    if exited.load(Ordering::SeqCst) {
        tmux.forget_terminal(label, id);
    }
    Ok(id)
}

/// 要件108 契約1・4: `host` is one of `agents.remoteHosts` (the Dashboard's
/// machines) or the host of the calling window's own ssh root.
async fn check_remote_host(host: &str, state: &AppState, label: &str) -> Result<(), String> {
    let own = match window_root(state, label).await {
        Root::Remote(root_uri) => ssh_root_target(&root_uri).ok().map(|(host, _)| host),
        _ => None,
    };
    remote_tmux_host_allowed(host, &registered_hosts(), own.as_deref())
}

/// 要件98 契約14: attach a tab of `label` to the session named `session` of
/// the SSH machine `host` (checked by the caller: `check_remote_host`): its id and the tmux
/// found there come from one run of the listing, and the tab's login shell
/// runs `ssh -t <host> <tmux> attach-session -t '<ID>'` on this Mac. Allowed
/// whatever the window's root is (an ssh root too).
#[allow(clippy::too_many_arguments)]
async fn open_remote(
    window: &Window,
    label: &str,
    host: &str,
    session: &str,
    detach_others: bool,
    pty: PtyIo,
    terminals: &TerminalManager,
    tmux: &TmuxState,
) -> Result<TerminalStarted, String> {
    let read = read_remote_tmux(host).await.map_err(|failure| remote_tmux_failure_message(host, &failure))?;
    let tmux_path = read.tmux_path.as_deref().ok_or_else(|| REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    let session_id = remote_session_id(&read, session)?;
    let args = remote_attach_args(host, tmux_path, &session_id, detach_others)?;
    // The local PTY starts at home: the folder is the remote's business.
    let id = spawn_client(window, label, home_dir(), args, pty, terminals, tmux, |tmux, id| {
        tmux.register_remote(label, id, host, &session_id, session)
    })?;
    Ok(TerminalStarted {
        id,
        notice: None,
        base_dir: None,
        // `~` in that tab is the remote's home.
        home: read.home,
        host_name: local_host_name(),
    })
}

/// End the listed session named exactly `session` (契約9・契約11 の 5).
///
/// 要件108 契約6: with `remote: Some(true)` (the panel of an ssh root's
/// window), the session of that name on the root's machine.
#[tauri::command]
pub async fn tmux_kill_session(
    session: String,
    remote: Option<bool>,
    window: Window,
    state: State<'_, AppState>,
    tmux: State<'_, TmuxState>,
) -> Result<(), String> {
    let label = caller(&window)?;
    if remote == Some(true) {
        return match window_root(&state, &label).await {
            Root::Remote(root_uri) => kill_remote_session(&root_uri, &session).await,
            _ => Err("This window's folder is not on an SSH machine.".to_string()),
        };
    }
    // 要件98 (o): the Dashboard lists This Mac whatever the window's root is,
    // so an ssh root's window may end a listed session of this Mac too.
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    blocking(move || client.end_session(&session)).await
}

/// 要件108 契約6: end the listed session named exactly `session` on the
/// machine of the window's ssh root `root_uri` (`kill-session -t '<ID>'`, the
/// id from one run of the listing).
async fn kill_remote_session(root_uri: &str, session: &str) -> Result<(), String> {
    let (host, _) = ssh_root_target(root_uri)?;
    let read = read_remote_with_tmux(&host).await?;
    let command = remote_kill_session_command(&remote_session_id(&read, session)?)?;
    run_remote_tmux(&host, &command).await.map(|_| ())
}

/// The wheel over a tmux tab (契約6 の 6): `id` is the terminal session's id.
#[tauri::command]
pub async fn tmux_scroll(
    id: u32,
    direction: ScrollDirection,
    lines: u32,
    window: Window,
    tmux: State<'_, TmuxState>,
) -> Result<(), String> {
    let label = caller(&window)?;
    let session_id = tmux
        .session_of(&label, id)
        .ok_or_else(|| format!("terminal session {id} is not attached to tmux"))?;
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    blocking(move || client.scroll(&session_id, direction, lines)).await
}

/// 要件76 (s2-b): the current folder of the active pane of the tmux session
/// the terminal session `id` of the calling window is attached to — the base
/// of a relative path link in a tmux tab. `Ok(None)` when tmux cannot tell
/// (the page then uses the root).
#[tauri::command]
pub async fn tmux_pane_path(id: u32, window: Window, tmux: State<'_, TmuxState>) -> Result<Option<String>, String> {
    let label = caller(&window)?;
    let session_id = tmux
        .session_of(&label, id)
        .ok_or_else(|| format!("terminal session {id} is not attached to tmux"))?;
    let Some(client) = client(&window, &tmux).await else {
        return Ok(None);
    };
    let path = blocking(move || Ok(client.pane_current_path(&session_id).ok().flatten())).await?;
    Ok(path.map(|p| p.to_string_lossy().into_owned()))
}

/// 契約6 の 1: a session already open in a tab of some Vellis window — bring
/// that window to the front and tell it which tab to show. `Ok(false)` when no
/// tab holds it (the page then opens a new tab). This never attaches.
///
/// 要件98 契約14: with `host`, a tab attached to the session named `session`
/// of that SSH machine (nothing runs there).
#[tauri::command]
pub async fn tmux_reveal(
    session: String,
    host: Option<String>,
    window: Window,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<bool, String> {
    caller(&window)?;
    let located = match host {
        // 要件98 契約14: a session of an SSH machine — only the tabs this
        // Vellis attached to it through ssh (nothing runs on the machine).
        Some(host) => {
            tmux.retain_terminals(|owner, id| terminals.shell_pid(owner, id).is_ok());
            tmux.locate_remote(&host, &session)
        }
        None => {
            let Some(client) = client(&window, &tmux).await else {
                return Ok(false);
            };
            let Some(session_id) = blocking(move || client.session_id_by_name(&session)).await? else {
                return Ok(false);
            };
            // A tab closed since it attached must not be "revealed".
            tmux.retain_terminals(|owner, id| terminals.shell_pid(owner, id).is_ok());
            tmux.locate(&session_id)
        }
    };
    let Some((owner, terminal_id)) = located else {
        return Ok(false);
    };
    let app = window.app_handle();
    // `get_window`, not `get_webview_window`: a window with a child web view
    // is no WebviewWindow (要件93 契約13 の 4).
    let Some(target) = app.get_window(&owner) else {
        return Ok(false);
    };
    if let Err(e) = target.unminimize() {
        tracing::warn!("tmux: could not unminimize '{}': {}", owner, e);
    }
    if let Err(e) = target.set_focus() {
        tracing::warn!("tmux: could not focus '{}': {}", owner, e);
    }
    if let Err(e) = app.emit_to(&owner, TMUX_REVEAL_TAB_EVENT, TmuxRevealTab { terminal_id }) {
        tracing::warn!("tmux: could not tell '{}' to show its tab: {}", owner, e);
    }
    Ok(true)
}

/// 契約14: rename the listed session named exactly `session` to `name`
/// (cleaned like a new session's name); the name it now has. Every window is
/// told, the calling one too, so that the tabs holding it follow. Renaming
/// never attaches or ends anything: the tabs' clients stay attached.
/// requirements.md #113 契約3: the Claude Code in its panes may take the new
/// name as well ([`spawn_follow_claude_rename`]); the answer does not wait
/// for that (判断 17). #116 契約1: the Agents window may call it too
/// ([`rename_session_allowed`]).
#[tauri::command]
pub async fn tmux_rename_session(
    session: String,
    name: String,
    window: Window,
    state: State<'_, AppState>,
    tmux: State<'_, TmuxState>,
) -> Result<String, String> {
    let label = rename_caller(&window)?;
    if matches!(window_root(&state, &label).await, Root::Remote(_)) {
        return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string());
    }
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    let current = session.clone();
    let app = window.app_handle().clone();
    let teller = app.clone();
    let to = blocking(move || {
        let to = client.rename_session_by_name(&current, &name)?;
        if to != current {
            // requirements.md #113 契約3・判断 17: the Claude Code inside takes
            // the new name too, once, where it waits idle with an empty input
            // (whatever its name: #116 契約4). That is decided on a
            // thread of its own, with the agents list read there and then;
            // the rename answers without waiting, and its answer stays.
            // requirements.md #116 契約6: the panes left with the old name
            // are told to every window once the follow is done; the page
            // that renamed knows its rename by `from`.
            // Issue #1073 判断 6・8: once the panes typed into show the new
            // title (5 s at most), every window is told, so that the TMUX
            // panels read their lists again even when not in front.
            let retitle_teller = app.clone();
            let _follow = spawn_follow_claude_rename(
                client,
                current,
                to.clone(),
                move || read_claude_sessions_now(&app),
                ppid_of,
                move |report| {
                    if !report.held.is_empty() {
                        if let Err(e) = teller.emit(TMUX_CLAUDE_RENAME_HELD_EVENT, report) {
                            tracing::warn!("tmux: could not tell the windows about the Claude Code left unrenamed: {}", e);
                        }
                    }
                },
                move |panes| {
                    if let Err(e) = retitle_teller.emit(TMUX_PANES_RETITLED_EVENT, TmuxPanesRetitled { panes: panes.to_vec() }) {
                        tracing::warn!("tmux: could not tell the windows about the new pane titles: {}", e);
                    }
                },
            );
        }
        Ok(to)
    })
    .await?;
    if to != session {
        // requirements.md #116 判断の記録 13: the Agents rows take their names
        // from the poller's list; read it again now (the follow is not waited for).
        wake_agents_poller(window.app_handle());
        let renamed = TmuxSessionRenamed { from: session, to: to.clone() };
        if let Err(e) = window.app_handle().emit(TMUX_SESSION_RENAMED_EVENT, renamed) {
            tracing::warn!("tmux: could not tell the windows about the rename: {}", e);
        }
    }
    Ok(to)
}
