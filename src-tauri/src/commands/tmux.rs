//! Tauri commands of the tmux panel (requirements.md #95).
//!
//! Every command checks the calling window first (`terminal_allowed`, the
//! same rule as the terminal, 契約11 の 4). The page sends only a session
//! name, one of three launch words, booleans and numbers (契約11 の 1): the
//! root comes from the window's own state in Rust, tmux's arguments are built
//! by [`crate::tmux`], and tmux runs only through [`TmuxClient`] and the
//! terminal's [`TerminalManager`].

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
use crate::tmux::{
    attach_args_with_features, build_rows, default_tmux_session_name, sanitize_tmux_session_name, session_exists_message,
    session_gone_message, tmux_takes_client_features, ScrollDirection, TmuxClient, TmuxLaunch, TmuxRevealTab, TmuxSessionRenamed, TmuxSessionRow,
    TmuxState, TMUX_CLIENT_FEATURES, TMUX_EMPTY_NAME_MESSAGE, TMUX_NOT_INSTALLED_MESSAGE, TMUX_REMOTE_ROOT_MESSAGE, TMUX_REVEAL_TAB_EVENT,
    TMUX_SESSION_RENAMED_EVENT,
};

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use tmux"))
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
    /// An ssh root (契約10).
    Remote,
    /// A local folder.
    Local(PathBuf),
}

impl Root {
    pub(crate) fn folder_name(&self) -> String {
        match self {
            Root::Local(path) => path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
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
        Some(_) => Root::Remote,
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

/// What `tmux_list` answers (`TmuxListing` in `src/lib/tmux-panel.ts`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TmuxListing {
    /// tmux was found.
    pub available: bool,
    /// The root is an ssh folder: nothing is listed (契約10).
    pub remote: bool,
    /// The name the new-session field starts with (契約5 の 1).
    pub default_name: String,
    pub rows: Vec<TmuxSessionRow>,
}

/// The sessions under the window's root (all of them with `show_all`).
#[tauri::command]
pub async fn tmux_list(
    show_all: bool,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<TmuxListing, String> {
    let label = caller(&window)?;
    let root = window_root(&state, &label).await;
    let default_folder = root.folder_name();
    let Some(client) = client(&window, &tmux).await else {
        return Ok(TmuxListing {
            available: false,
            remote: matches!(root, Root::Remote),
            default_name: default_tmux_session_name(&default_folder, &[]),
            rows: Vec::new(),
        });
    };
    if matches!(root, Root::Remote) {
        return Ok(TmuxListing {
            available: true,
            remote: true,
            default_name: default_tmux_session_name(&default_folder, &[]),
            rows: Vec::new(),
        });
    }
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
        // No root: nothing is under it, so only Show All lists (folders from home).
        let rows = build_rows(&sessions, &panes, root_path.as_deref(), &home_dir(), now_seconds(), show_all, &clients);
        Ok(TmuxListing { available: true, remote: false, default_name, rows })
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
        Root::Remote => return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string()),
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
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn tmux_open(
    session: String,
    detach_others: bool,
    cols: u16,
    rows: u16,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<i32>,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<TerminalStarted, String> {
    let label = caller(&window)?;
    let cwd = match window_root(&state, &label).await {
        Root::Local(dir) if dir.is_dir() => dir,
        Root::Remote => return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string()),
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

    // The same PTY and environment as a terminal tab (契約6 の 3).
    let cwd_str = cwd.to_string_lossy().into_owned();
    let version = window.app_handle().package_info().version.to_string();
    let env = terminal_env(
        std::env::vars(),
        &TerminalEnvContext { cwd: &cwd_str, app_version: &version },
        || default_lang(apple_locale().as_deref(), &available_locales()),
    );
    let spec = SpawnSpec {
        program: PathBuf::from(login_shell()),
        args: attach_args_with_features(&tmux_path, None, &session_id, detach_others, features),
        cwd,
        env,
        cols,
        rows,
    };
    // The client's end forgets the attach (the tab may stay open on a
    // non-zero exit code).
    let terminal_slot: Arc<OnceLock<u32>> = Arc::new(OnceLock::new());
    let exited = Arc::new(AtomicBool::new(false));
    let app = window.app_handle().clone();
    let owner = label.clone();
    let (exit_slot, exit_flag) = (terminal_slot.clone(), exited.clone());
    let id = terminals.spawn(
        &label,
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
    terminals.exempt_from_busy(&label, id)?;
    let _ = terminal_slot.set(id);
    tmux.register(&label, id, &session_id);
    if exited.load(Ordering::SeqCst) {
        tmux.forget_terminal(&label, id);
    }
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

/// End the listed session named exactly `session` (契約9・契約11 の 5).
#[tauri::command]
pub async fn tmux_kill_session(
    session: String,
    window: Window,
    state: State<'_, AppState>,
    tmux: State<'_, TmuxState>,
) -> Result<(), String> {
    let label = caller(&window)?;
    if matches!(window_root(&state, &label).await, Root::Remote) {
        return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string());
    }
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    blocking(move || client.end_session(&session)).await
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
#[tauri::command]
pub async fn tmux_reveal(
    session: String,
    window: Window,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<bool, String> {
    caller(&window)?;
    let Some(client) = client(&window, &tmux).await else {
        return Ok(false);
    };
    let Some(session_id) = blocking(move || client.session_id_by_name(&session)).await? else {
        return Ok(false);
    };
    // A tab closed since it attached must not be "revealed".
    tmux.retain_terminals(|owner, id| terminals.shell_pid(owner, id).is_ok());
    let Some((owner, terminal_id)) = tmux.locate(&session_id) else {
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
    if let Err(e) = app.emit_to(owner.as_str(), TMUX_REVEAL_TAB_EVENT, TmuxRevealTab { terminal_id }) {
        tracing::warn!("tmux: could not tell '{}' to show its tab: {}", owner, e);
    }
    Ok(true)
}

/// 契約14: rename the listed session named exactly `session` to `name`
/// (cleaned like a new session's name); the name it now has. Every window is
/// told, the calling one too, so that the tabs holding it follow. Renaming
/// never attaches or ends anything: the tabs' clients stay attached.
#[tauri::command]
pub async fn tmux_rename_session(
    session: String,
    name: String,
    window: Window,
    state: State<'_, AppState>,
    tmux: State<'_, TmuxState>,
) -> Result<String, String> {
    let label = caller(&window)?;
    if matches!(window_root(&state, &label).await, Root::Remote) {
        return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string());
    }
    let client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    let current = session.clone();
    let to = blocking(move || client.rename_session_by_name(&current, &name)).await?;
    if to != session {
        let renamed = TmuxSessionRenamed { from: session, to: to.clone() };
        if let Err(e) = window.app_handle().emit(TMUX_SESSION_RENAMED_EVENT, renamed) {
            tracing::warn!("tmux: could not tell the windows about the rename: {}", e);
        }
    }
    Ok(to)
}
