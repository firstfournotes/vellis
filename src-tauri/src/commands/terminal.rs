//! Tauri commands of the built-in terminal (requirements.md #76).
//!
//! 段階1a: the PTY sessions behind the `TerminalView` component. Where the
//! component sits on screen (a Main Area tab, 要件92) comes in 段階1; these
//! commands do not depend on it.
//!
//! Every command checks the calling window's label first
//! ([`crate::terminal::terminal_allowed`], 契約16-1), and every session
//! command passes that label to the manager, which answers only to the
//! session's owner (契約16-2). No command takes a program, arguments or an
//! environment (契約16-3): the shell is the account's login shell and the
//! working directory is the window's root, both looked up here. The page may
//! name a folder (Open in Terminal); it is checked to be under that root
//! (契約5). An ssh root starts `ssh -t` from the login shell (契約6).

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{Manager, State, Window};

use super::AppState;
use crate::terminal::session::{SpawnSpec, TerminalManager};
use crate::terminal::{
    account_shell, apple_locale, available_locales, default_lang, local_host_name,
    resolve_login_shell, ssh_shell_args, terminal_allowed, terminal_env, terminal_launch,
    validate_terminal_cwd, TerminalEnvContext, TerminalLaunch,
};

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use a terminal"))
    }
}

/// What `terminal_spawn` (and `tmux_open`) answers. The page resolves the
/// path links of the terminal against these (要件76 ステージ2).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalStarted {
    /// The session id for the other commands.
    pub id: u32,
    /// A line to show before the shell's output (the folder was missing).
    pub notice: Option<String>,
    /// The folder the terminal started in, as a path on its side: where the
    /// local shell started, or the folder on the ssh host.
    pub base_dir: Option<String>,
    /// What `~` stands for: HOME for a local terminal, None over ssh (the
    /// host's home is not known here).
    pub home: Option<String>,
    /// This Mac's host name (a `file://` link naming it is local).
    pub host_name: String,
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// Start the login shell for the calling window, in its root or in the Open
/// in Terminal `folder` under it (契約3・5); over `ssh -t` for an ssh root
/// (契約6).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn terminal_spawn(
    cols: u16,
    rows: u16,
    folder: Option<String>,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<i32>,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
) -> Result<TerminalStarted, String> {
    let label = caller(&window)?;
    // The root comes from the window's own session in Rust, never from the
    // page (契約5・16-4). The page sends only the folder, checked against it.
    let root = {
        let wm = state.window_manager.lock().await;
        wm.get(&label).and_then(|w| {
            w.root_uri
                .as_ref()
                .map(|u| u.raw.clone())
                .or_else(|| w.initial_args.root.clone())
        })
    };
    let home = home_dir();
    let launch = root.as_deref().map(|root| terminal_launch(root, folder.as_deref()));
    // (working directory, ssh's arguments, notice, link base, `~`)
    let (cwd, ssh_args, notice, base_dir, link_home) = match (root.as_deref(), launch) {
        (Some(root), Some(Ok(TerminalLaunch::Local { cwd: dir }))) => {
            // 契約5: the folder; when it is gone, the root; when that is gone
            // too, HOME — with a line saying so.
            let (cwd, notice) = if dir.is_dir() {
                (dir, None)
            } else {
                let fallback = validate_terminal_cwd(root, root)
                    .ok()
                    .filter(|root_dir| root_dir.is_dir())
                    .unwrap_or_else(|| home.clone());
                let notice = format!("Folder not found: {}. Started in {}.", dir.display(), fallback.display());
                (fallback, Some(notice))
            };
            let base = cwd.to_string_lossy().into_owned();
            (cwd, None, notice, Some(base), Some(home.to_string_lossy().into_owned()))
        }
        (_, Some(Ok(TerminalLaunch::Ssh { launch, remote_dir }))) => {
            // The local end of `ssh -t` starts in HOME; the remote shell
            // `cd`s into the folder.
            (home.clone(), Some(ssh_shell_args(&launch)), None, Some(remote_dir), None)
        }
        // A folder that is not under the root (or a root a terminal cannot
        // start in): refused, never started in the root instead.
        (_, Some(Err(e))) if folder.is_some() => return Err(e),
        (None, _) if folder.is_some() => return Err("This window has no folder.".to_string()),
        // A root given as a plain path is used as is; any other root that
        // cannot be used starts in HOME, with a line saying so.
        (Some(root), _) if root.starts_with('/') && Path::new(root).is_dir() => {
            let dir = PathBuf::from(root);
            let base = root.to_string();
            (dir, None, None, Some(base), Some(home.to_string_lossy().into_owned()))
        }
        (Some(root), _) => (
            home.clone(),
            None,
            Some(format!("Folder not found: {root}. Started in {}.", home.display())),
            Some(home.to_string_lossy().into_owned()),
            Some(home.to_string_lossy().into_owned()),
        ),
        (None, _) => (
            home.clone(),
            None,
            None,
            Some(home.to_string_lossy().into_owned()),
            Some(home.to_string_lossy().into_owned()),
        ),
    };
    let shell = resolve_login_shell(
        account_shell().as_deref(),
        std::env::var("SHELL").ok().as_deref(),
    );
    let cwd_str = cwd.to_string_lossy().into_owned();
    let version = window.app_handle().package_info().version.to_string();
    let env = terminal_env(
        std::env::vars(),
        &TerminalEnvContext {
            cwd: &cwd_str,
            app_version: &version,
        },
        || default_lang(apple_locale().as_deref(), &available_locales()),
    );
    let mut spec = SpawnSpec {
        program: PathBuf::from(&shell),
        args: vec!["-l".to_string()],
        cwd,
        env,
        cols,
        rows,
    };
    if let Some(args) = ssh_args {
        // `-l -c 'exec ssh -t …'` (契約6).
        spec.args = args;
    }
    let id = terminals.spawn(
        &label,
        spec,
        Box::new(move |bytes| {
            // Only the size is logged, never the bytes (契約16-6).
            let n = bytes.len();
            if let Err(e) = on_output.send(InvokeResponseBody::Raw(bytes)) {
                tracing::warn!("terminal: could not deliver {} bytes: {}", n, e);
            }
        }),
        Box::new(move |code| {
            if let Err(e) = on_exit.send(code) {
                tracing::warn!("terminal: could not deliver the exit code: {}", e);
            }
        }),
    )?;
    Ok(TerminalStarted {
        id,
        notice,
        base_dir,
        home: link_home,
        host_name: local_host_name(),
    })
}

/// Keystrokes and pasted text (契約8・9).
#[tauri::command]
pub fn terminal_write(
    id: u32,
    data: Vec<u8>,
    window: Window,
    terminals: State<'_, TerminalManager>,
) -> Result<(), String> {
    let label = caller(&window)?;
    terminals.write(&label, id, &data)
}

/// The terminal's size changed (契約8).
#[tauri::command]
pub fn terminal_resize(
    id: u32,
    cols: u16,
    rows: u16,
    window: Window,
    terminals: State<'_, TerminalManager>,
) -> Result<(), String> {
    let label = caller(&window)?;
    terminals.resize(&label, id, cols, rows)
}

/// The page drew `bytes` more (契約8 流量制御).
#[tauri::command]
pub fn terminal_ack(
    id: u32,
    bytes: usize,
    window: Window,
    terminals: State<'_, TerminalManager>,
) -> Result<(), String> {
    let label = caller(&window)?;
    terminals.ack(&label, id, bytes)
}

/// Whether something other than the shell is running (契約7).
#[tauri::command]
pub fn terminal_busy(
    id: u32,
    window: Window,
    terminals: State<'_, TerminalManager>,
) -> Result<bool, String> {
    let label = caller(&window)?;
    terminals.busy(&label, id)
}

/// Close the session (契約7).
#[tauri::command]
pub fn terminal_kill(
    id: u32,
    window: Window,
    terminals: State<'_, TerminalManager>,
) -> Result<(), String> {
    let label = caller(&window)?;
    terminals.kill(&label, id)
}
