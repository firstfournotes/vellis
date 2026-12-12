//! Tauri commands of the Agents panel (requirements.md #102 契約3・7・8・9).
//!
//! Every command checks the calling window first (`terminal_allowed`: the
//! document windows only, the same as the terminal and tmux, 契約11 の 5; the
//! Agents window's gate does not list them). The page sends only a row's key,
//! one of two launch words, a session name, a flag and the size of a terminal
//! (契約11 の 1): the row is looked up again in the latest list, its pid, tty
//! and pane are Rust's own, the id given to `claude attach` comes from the last
//! agents list, and tmux runs only through [`TmuxClient`].

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State, Window};

use super::agents::agents_focus_session;
use super::terminal::TerminalStarted;
use super::tmux::{blocking, client, home_dir, login_shell, window_root, Root, TmuxCreated};
use super::AppState;
use crate::agent_panel::codex::find_codex;
use crate::agent_panel::{
    claude_attach_args, claude_attach_check, create_agent_session, mark_pressed_read, panel_rows, plan_for_key,
    with_real_paths, worktree_folders, AgentLaunchKind, AgentPanelListAnswer, AgentPanelListing, AgentPanelOpen, ClaudeAttachState,
    PanelOpenPlan, AGENT_PANE_NOT_FOUND_MESSAGE,
};
use crate::agents::{publish, AgentsState, AGENTS_COMMAND_TIMEOUT, CLAUDE_NOT_FOUND_MESSAGE};
use crate::git_root::read_git_entry;
use crate::terminal::session::{SpawnSpec, TerminalManager};
use crate::terminal::{
    apple_locale, available_locales, default_lang, local_host_name, terminal_allowed, terminal_env, TerminalEnvContext,
};
use crate::tmux::{default_tmux_session_name, TmuxState, TMUX_NOT_INSTALLED_MESSAGE, TMUX_REMOTE_ROOT_MESSAGE};

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' has no Agents panel"))
    }
}

fn home_string() -> String {
    home_dir().to_string_lossy().into_owned()
}

/// Where `claude` is and the `PATH` it was looked for in (要件94's way). The
/// first lookup runs the login shell, so it happens on a blocking thread.
async fn claude_lookup(app: &AppHandle) -> Result<(Option<PathBuf>, String), String> {
    let app = app.clone();
    blocking(move || Ok(app.state::<AgentsState>().claude_lookup())).await
}

/// 契約3・4・6・10: the rows under the window's root out of the one list, and
/// what the "+" menu can start. 要件106: the window of a repository lists
/// the rows of its worktrees outside it too, and the answer names the
/// worktree folder of each row that runs in one.
#[tauri::command]
pub async fn agent_panel_list(
    window: Window,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<AgentPanelListAnswer, String> {
    let label = caller(&window)?;
    let root = window_root(&state, &label).await;
    let home = home_string();
    let folder = root.folder_name();
    let tmux_client = client(&window, &tmux).await;
    let tmux_available = tmux_client.is_some();
    let (claude, searched) = claude_lookup(window.app_handle()).await?;
    let codex_found = !searched.is_empty() && find_codex(&searched).is_some();
    // The list last sent to the windows (the panel reads again on each);
    // made here only before the first one.
    let snapshot = agents.last_published().unwrap_or_else(|| Arc::new(agents.snapshot(&terminals)));
    let (rows, root_display, remote, worktrees) = match &root {
        Root::Local(path) => {
            // The folder of each row is relative to the root as real paths
            // (a symlinked root, /tmp): code-review 9 / reviewer 2. Real paths
            // and `.git` files are looked at on a blocking thread (要件106
            // 契約6 の 2).
            let (snapshot, path, home) = (snapshot.clone(), path.clone(), home.clone());
            let (rows, root_display, worktrees) = blocking(move || {
                let rows = panel_rows(&snapshot, &path, &home);
                let (rows, root_display) = with_real_paths(rows, &path, &home);
                let worktrees = worktree_folders(&rows, &home, &read_git_entry);
                Ok((rows, root_display, worktrees))
            })
            .await?;
            (rows, root_display, false, worktrees)
        }
        Root::Remote => (Vec::new(), String::new(), true, Default::default()),
        Root::None => (Vec::new(), String::new(), false, Default::default()),
    };
    let names = match tmux_client {
        Some(client) => blocking(move || Ok(client.list_sessions().unwrap_or_default())).await?,
        None => Vec::new(),
    };
    let taken: Vec<&str> = names.iter().map(|s| s.name.as_str()).collect();
    let default_name = default_tmux_session_name(&folder, &taken);
    Ok(AgentPanelListAnswer {
        listing: AgentPanelListing {
            rows,
            root_display,
            home,
            remote,
            tmux_available,
            claude_found: claude.is_some(),
            codex_found,
            failure: snapshot.failure.clone(),
            default_name,
        },
        worktrees,
    })
}

/// 契約3 の 2: whether the calling window shows its Agents panel. Shown →
/// the list is read at once and then every 2 seconds.
#[tauri::command]
pub fn agent_panel_set_shown(shown: bool, window: Window, agents: State<'_, AgentsState>) -> Result<(), String> {
    let label = caller(&window)?;
    agents.set_panel_shown(&label, shown);
    if shown {
        agents.wake(false);
    }
    Ok(())
}

/// 契約7: a press on the row `key`. The row is looked up again in the latest
/// list (a key not there does nothing, 契約11 の 2); a `Done` row is seen in
/// every window (契約3 の 4). Never starts a terminal: a Vellis tab and an
/// attached background session are brought to the front, a tmux pane is
/// selected and its session handed to the page, a background session not yet
/// attached is handed to the page as an id from the last agents list.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agent_panel_open(
    key: String,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
    attached: State<'_, ClaudeAttachState>,
) -> Result<AgentPanelOpen, String> {
    let label = caller(&window)?;
    let Root::Local(root) = window_root(&state, &label).await else {
        return Ok(AgentPanelOpen::Nothing);
    };
    // The same range as the list (要件106 契約1 の 4), its real paths compared
    // on a blocking thread (契約6 の 2).
    let (snapshot, home) = (agents.snapshot(&terminals), home_string());
    let rows = blocking(move || Ok(panel_rows(&snapshot, &root, &home))).await?;
    let sessions = agents.sessions().unwrap_or_default();
    let Some(plan) = plan_for_key(&rows, &key, &sessions) else {
        return Ok(AgentPanelOpen::Nothing);
    };
    if let Some(row) = rows.iter().find(|row| row.key == key) {
        mark_pressed_read(&agents, row);
        publish(&app);
    }
    match plan {
        PanelOpenPlan::Terminal { session_id } => {
            agents_focus_session(session_id, app.clone(), terminals)?;
            Ok(AgentPanelOpen::Shown)
        }
        PanelOpenPlan::TmuxPane { tty } => {
            let Some(tmux_client) = client(&window, &tmux).await else {
                return Ok(AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
            };
            match blocking(move || tmux_client.select_agent_pane(&tty)).await {
                Ok(Some(pane)) => Ok(AgentPanelOpen::Tmux { session: pane.session_name }),
                Ok(None) | Err(_) => Ok(AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }),
            }
        }
        PanelOpenPlan::Attach { id, name } => {
            // A tab closed since it attached is not "already attached".
            attached.retain_terminals(|owner, terminal_id| terminals.shell_pid(owner, terminal_id).is_ok());
            match attached.locate(&id) {
                Some((_, terminal_id)) => {
                    agents_focus_session(terminal_id, app.clone(), terminals)?;
                    Ok(AgentPanelOpen::Shown)
                }
                None => Ok(AgentPanelOpen::Attach { id, name }),
            }
        }
        PanelOpenPlan::Notice { text } => Ok(AgentPanelOpen::Notice { text }),
    }
}

/// 契約9: a new tmux session in the window's root running `kind`, the way of
/// 要件95 契約5; the list is read again at once (契約9 の 4).
#[tauri::command]
pub async fn agent_panel_new_session(
    kind: AgentLaunchKind,
    name: String,
    window: Window,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    tmux: State<'_, TmuxState>,
) -> Result<TmuxCreated, String> {
    let label = caller(&window)?;
    let root = match window_root(&state, &label).await {
        Root::Local(dir) if dir.is_dir() => dir,
        Root::Local(dir) => return Err(format!("Folder not found: {}.", dir.display())),
        Root::Remote => return Err(TMUX_REMOTE_ROOT_MESSAGE.to_string()),
        Root::None => return Err("This window has no folder.".to_string()),
    };
    let tmux_client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    let (id, name) = blocking(move || create_agent_session(&tmux_client, &name, &root, kind)).await?;
    agents.wake(false);
    Ok(TmuxCreated { id, name })
}

/// 契約8: a `claude-attach` tab — the login shell running
/// `claude attach <id>` on a PTY. The id must be a background session of the
/// last agents list (契約8 の 5・契約11 の 4); before the first list has been
/// read, its first read is waited for (at most `AGENTS_COMMAND_TIMEOUT`;
/// reviewer 1). `claude` is found the way of 要件94. Closing the tab only
/// detaches, so it never counts as running.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn claude_attach_open(
    session_id: String,
    cols: u16,
    rows: u16,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<i32>,
    window: Window,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
    attached: State<'_, ClaudeAttachState>,
) -> Result<TerminalStarted, String> {
    let label = caller(&window)?;
    let sessions = match agents.sessions() {
        Some(sessions) => Some(sessions),
        None => {
            let app = window.app_handle().clone();
            blocking(move || Ok(app.state::<AgentsState>().sessions_after_first_read(AGENTS_COMMAND_TIMEOUT))).await?
        }
    };
    claude_attach_check(&session_id, sessions.as_deref())?;
    let (claude, _) = claude_lookup(window.app_handle()).await?;
    let claude = claude.ok_or_else(|| CLAUDE_NOT_FOUND_MESSAGE.to_string())?;
    let args = claude_attach_args(&claude, &session_id).ok_or_else(|| "Not a background session id.".to_string())?;
    let cwd = match window_root(&state, &label).await {
        Root::Local(dir) if dir.is_dir() => dir,
        _ => home_dir(),
    };

    // The same PTY and environment as a terminal tab.
    let cwd_str = cwd.to_string_lossy().into_owned();
    let version = window.app_handle().package_info().version.to_string();
    let env = terminal_env(
        std::env::vars(),
        &TerminalEnvContext { cwd: &cwd_str, app_version: &version },
        || default_lang(apple_locale().as_deref(), &available_locales()),
    );
    let spec = SpawnSpec { program: PathBuf::from(login_shell()), args, cwd, env, cols, rows };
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
                tracing::warn!("claude-attach: could not deliver {} bytes: {}", n, e);
            }
        }),
        Box::new(move |code| {
            exit_flag.store(true, Ordering::SeqCst);
            if let (Some(id), Some(attached)) = (exit_slot.get(), app.try_state::<ClaudeAttachState>()) {
                attached.forget_terminal(&owner, *id);
            }
            if let Err(e) = on_exit.send(code) {
                tracing::warn!("claude-attach: could not deliver the exit code: {}", e);
            }
        }),
    )?;
    // 契約8 の 3: closing the tab only detaches; the background session goes on.
    terminals.exempt_from_busy(&label, id)?;
    let _ = terminal_slot.set(id);
    attached.register(&label, id, &session_id);
    if exited.load(Ordering::SeqCst) {
        attached.forget_terminal(&label, id);
    }
    Ok(TerminalStarted {
        id,
        notice: None,
        base_dir: Some(cwd_str),
        home: Some(home_string()),
        host_name: local_host_name(),
    })
}
