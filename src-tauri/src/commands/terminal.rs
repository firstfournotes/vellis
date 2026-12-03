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
//! working directory is the window's root, both looked up here.

use std::path::PathBuf;

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{Manager, State, Window};

use super::AppState;
use crate::terminal::session::{SpawnSpec, TerminalManager};
use crate::terminal::{
    account_shell, apple_locale, available_locales, default_lang, resolve_login_shell,
    terminal_allowed, terminal_env, validate_terminal_cwd, TerminalEnvContext,
};

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use a terminal"))
    }
}

/// What `terminal_spawn` answers.
#[derive(Serialize)]
pub struct TerminalStarted {
    /// The session id for the other commands.
    pub id: u32,
    /// A line to show before the shell's output (the folder was missing).
    pub notice: Option<String>,
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// Start the login shell for the calling window, in its root (契約3・5).
#[tauri::command]
pub async fn terminal_spawn(
    cols: u16,
    rows: u16,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<i32>,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
) -> Result<TerminalStarted, String> {
    let label = caller(&window)?;
    // The root comes from the window's own session in Rust, never from the
    // page (契約5・16-4).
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
    let (cwd, notice) = match root.as_deref() {
        // 段階1a: the working directory is the root itself (契約5). A root that
        // is gone starts in HOME, with a line saying so.
        Some(root) if root.starts_with("file://") => match validate_terminal_cwd(root, root) {
            Ok(dir) if dir.is_dir() => (dir, None),
            Ok(dir) => (
                home.clone(),
                Some(format!("Folder not found: {}. Started in {}.", dir.display(), home.display())),
            ),
            Err(_) => (
                home.clone(),
                Some(format!("Folder not found: {root}. Started in {}.", home.display())),
            ),
        },
        Some(root) if root.starts_with('/') => {
            let dir = PathBuf::from(root);
            if dir.is_dir() {
                (dir, None)
            } else {
                (
                    home.clone(),
                    Some(format!("Folder not found: {root}. Started in {}.", home.display())),
                )
            }
        }
        Some(root) => (
            home.clone(),
            Some(format!(
                "Terminals open on local folders only for now: {root}. Started in {}.",
                home.display()
            )),
        ),
        None => (home.clone(), None),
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
    let spec = SpawnSpec {
        program: PathBuf::from(&shell),
        args: vec!["-l".to_string()],
        cwd,
        env,
        cols,
        rows,
    };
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
    Ok(TerminalStarted { id, notice })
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
