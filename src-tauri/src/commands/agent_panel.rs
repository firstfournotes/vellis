//! Tauri commands of the Agents panel (requirements.md #102 契約3・7・8・9).
//!
//! Every command checks the calling window first (`terminal_allowed`: the
//! document windows only, the same as the terminal and tmux, 契約11 の 5; the
//! Agents window's gate does not list them). The page sends only a row's key,
//! one of two launch words, a session name, a flag and the size of a terminal
//! (契約11 の 1): the row is looked up again in the latest list, its pid, tty
//! and pane are Rust's own, the id given to `claude attach` comes from the last
//! agents list, and tmux runs only through [`TmuxClient`].
//!
//! 要件108 ステージ2: in an ssh root's window the panel reads the root's SSH
//! machine itself (要件94's fixed command, the host taken from the window's
//! root, registered or not) and keeps that read apart from the Agents
//! window's list ([`RemotePanelReads`]); a press, the "+" and a
//! `claude-attach` tab go to that machine. Issue #1022: its range takes the
//! rows of the repository's worktrees outside it too, and the answer names
//! their worktree folders, both from that read (the machine's own report of
//! `.git`, never this Mac's files), the way of 要件106 on This Mac.
//! requirements.md #109 ステージ2: a background session of that machine not
//! attached from any of its panes is attached inside a new session of the
//! machine's tmux (its fixed command), never in a `claude-attach` tab first.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State, Window};

use super::agents::agents_focus_session;
use super::terminal::TerminalStarted;
use super::tmux::{
    blocking, client, home_dir, login_shell, new_remote_session, run_remote, window_root, Root, TmuxCreated,
};
use super::AppState;
use crate::agent_panel::codex::find_codex;
use crate::agent_panel::remote::{
    remote_agent_pane_pid, remote_attach_key, remote_attach_press, remote_background_panes, remote_claude_attach_args, remote_open_plan,
    remote_pane_not_read_message, remote_panel_read_with_panes, remote_panel_row, remote_panel_rows_and_worktrees,
    remote_root_display, remote_select_pane, RemoteBackgroundAttaches, RemoteMachine, RemotePaneSelection,
    RemotePanelOpenPlan, RemotePanelRead, RemotePanelReads, RemoteTmuxFacts,
};
use crate::agent_panel::{
    claude_attach_args, claude_attach_check, create_agent_session, local_rows, mark_pressed_read, panel_rows, plan_for_key,
    with_real_paths, worktree_folders, AgentLaunchKind, AgentPanelListAnswer, AgentPanelListing, AgentPanelOpen,
    AgentPanelOpenAnswer, BackgroundTmuxAttaches, ClaudeAttachState, PanelOpenPlan, AGENT_PANE_NOT_FOUND_MESSAGE,
};
use crate::agents::attached::{read_pane_titles, tmux_pane_attached_to, BackgroundClientsInput};
use crate::agents::process::{all_pids, cwd_of, facts_of, tty_of};
use crate::agents::remote::{remote_failure_message, RemoteFailure, REMOTE_COMMAND};
use crate::agents::table::AgentRow;
use crate::agents::{now_ms, publish, AgentsState, AGENTS_COMMAND_TIMEOUT, CLAUDE_NOT_FOUND_MESSAGE};
use crate::git_root::read_git_entry;
use crate::terminal::session::{SpawnSpec, TerminalManager};
use crate::terminal::{
    apple_locale, available_locales, default_lang, local_host_name, terminal_allowed, terminal_env, TerminalEnvContext,
};
use crate::tmux::remote::{remote_root_folder_name, ssh_root_target};
use crate::tmux::{
    default_tmux_session_name, sanitize_tmux_session_name, TmuxState, TMUX_EMPTY_NAME_MESSAGE, TMUX_NOT_INSTALLED_MESSAGE,
};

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
pub(super) async fn claude_lookup(app: &AppHandle) -> Result<(Option<PathBuf>, String), String> {
    let app = app.clone();
    blocking(move || Ok(app.state::<AgentsState>().claude_lookup())).await
}

/// 要件108 契約11・14: one run of 要件94's `REMOTE_COMMAND` on `host` (the
/// window's own SSH machine), read and kept for the presses and the attaches
/// of the panels. A failure forgets what was kept (no old row is pressed).
/// requirements.md #109 ステージ2: what the run tells of the machine's tmux
/// comes with it (not kept), for a press that decides by it. requirements.md
/// #134: the panes attached to a background session are kept too, for the tabs.
pub(crate) async fn read_ssh_root(host: &str, reads: &RemotePanelReads) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
    // Numbered before it runs: a read begun earlier that ends later does not
    // overwrite (or forget) what a later one kept (/code-review 指摘4).
    let seq = reads.begin(host);
    let stdout = run_remote(host, REMOTE_COMMAND).await;
    // Dated when the read ended: its age is measured from what it saw
    // (/code-review 2 回目 指摘3).
    let read_at = now_ms();
    let read = stdout.and_then(|stdout| {
        let (read, tmux) = remote_panel_read_with_panes(host, &stdout, read_at)?;
        Ok((Arc::new(read), tmux, remote_background_panes(&stdout)?))
    });
    match read {
        Ok((read, tmux, background)) => {
            reads.keep(host, seq, read.clone(), read_at);
            reads.keep_background_panes(host, seq, background);
            Ok((read, tmux))
        }
        Err(failure) => {
            reads.forget(host, seq);
            Err(failure)
        }
    }
}

/// 要件108 契約11・14: the panel of the window whose root is `root_uri`
/// (`ssh://…`): the agents of the root's machine under the root's path, and
/// (Issue #1022) those of the repository's worktrees outside it, with the
/// worktree folder of each listed row that runs in one. A failure to reach
/// or read the machine is an answer too: its one line, no rows (契約8).
async fn list_ssh_root(root_uri: &str, reads: &RemotePanelReads) -> Result<AgentPanelListAnswer, String> {
    let (host, root_path) = ssh_root_target(root_uri)?;
    let read = read_ssh_root(&host, reads).await.map(|(read, _)| read);
    let home = read.as_ref().ok().and_then(|read| read.home.as_deref());
    let folder = remote_root_folder_name(&root_path, home);
    let (rows, worktrees, taken, failure): (_, _, Vec<&str>, _) = match &read {
        Ok(read) => {
            // The names of the machine's tmux sessions that have panes.
            let taken = read.tmux_panes.values().map(String::as_str).collect();
            let rows = remote_panel_rows_and_worktrees(&read.rows, &root_path, home);
            // The worktree folders of the rows listed only.
            let worktrees = rows
                .iter()
                .filter_map(|row| Some((row.key.clone(), read.worktrees.get(&row.key)?.clone())))
                .collect();
            (rows, worktrees, taken, None)
        }
        Err(failure) => (Vec::new(), BTreeMap::new(), Vec::new(), Some(remote_failure_message(&host, failure))),
    };
    let readable = failure.is_none();
    Ok(AgentPanelListAnswer {
        listing: AgentPanelListing {
            rows,
            root_display: remote_root_display(&root_path, home),
            home: home.unwrap_or_default().to_string(),
            remote: true,
            // Whether the machine has tmux, claude or codex is told when a
            // session is made there (the page greys "+" on a failure only).
            tmux_available: readable,
            claude_found: readable,
            codex_found: readable,
            failure,
            default_name: default_tmux_session_name(&folder, &taken),
        },
        worktrees,
    })
}

/// 契約3・4・6・10: the rows under the window's root out of the one list, and
/// what the "+" menu can start. 要件106: the window of a repository lists
/// the rows of its worktrees outside it too, and the answer names the
/// worktree folder of each row that runs in one.
///
/// 要件111 契約6・(h): with `show_all` (Show All of the Sessions panel),
/// every row of This Mac instead. An ssh root's window has no Show All.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn agent_panel_list(
    show_all: Option<bool>,
    window: Window,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
    remote_reads: State<'_, RemotePanelReads>,
) -> Result<AgentPanelListAnswer, String> {
    let label = caller(&window)?;
    let root = window_root(&state, &label).await;
    // 要件108 契約11: an ssh root's window lists the agents of its machine.
    if let Root::Remote(root_uri) = &root {
        return list_ssh_root(root_uri, &remote_reads).await;
    }
    let home = home_string();
    let folder = root.folder_name();
    let tmux_client = client(&window, &tmux).await;
    let tmux_available = tmux_client.is_some();
    let (claude, searched) = claude_lookup(window.app_handle()).await?;
    let codex_found = !searched.is_empty() && find_codex(&searched).is_some();
    // The list last sent to the windows (the panel reads again on each);
    // made here only before the first one.
    let snapshot = agents.last_published().unwrap_or_else(|| Arc::new(agents.snapshot(&terminals)));
    let (rows, root_display, worktrees) = match &root {
        Root::Local(path) => {
            // The folder of each row is relative to the root as real paths
            // (a symlinked root, /tmp): code-review 9 / reviewer 2. Real paths
            // and `.git` files are looked at on a blocking thread (要件106
            // 契約6 の 2).
            let (snapshot, path, home) = (snapshot.clone(), path.clone(), home.clone());
            let show_all = show_all == Some(true);
            let (rows, root_display, worktrees) = blocking(move || {
                let rows = if show_all { local_rows(&snapshot) } else { panel_rows(&snapshot, &path, &home) };
                let (rows, root_display) = with_real_paths(rows, &path, &home);
                let worktrees = worktree_folders(&rows, &home, &read_git_entry);
                Ok((rows, root_display, worktrees))
            })
            .await?;
            (rows, root_display, worktrees)
        }
        // An ssh root answered above.
        Root::Remote(_) | Root::None => (Vec::new(), String::new(), Default::default()),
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
            remote: false,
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

/// 要件108 契約12b・要件111 (P1): the row `key` among every row of the
/// machine `host` (a child row of a tmux session of the Sessions panel may run
/// outside the root), and the read it came from: the kept read first while it
/// is fresh; an old read or a key not there is read again once (a window the
/// Agents window has just opened has not read yet). Read, but the key is not
/// there → `Ok(None)`; the machine could not be read → its failure.
/// requirements.md #110 ステージ2: End Session… on a row of an ssh root's
/// window looks it up here too (`commands/agent_end.rs`).
pub(super) async fn remote_row_of(
    host: &str,
    key: &str,
    reads: &RemotePanelReads,
) -> Result<Option<(Arc<RemotePanelRead>, AgentRow)>, RemoteFailure> {
    let find = |read: &RemotePanelRead| remote_panel_row(read, host, key);
    if let Some(read) = reads.fresh(host, now_ms()) {
        if let Some(row) = find(&read) {
            return Ok(Some((read, row)));
        }
    }
    let (read, _) = read_ssh_root(host, reads).await?;
    let row = find(&read);
    Ok(row.map(|row| (read, row)))
}

/// requirements.md #109 ステージ2 (reviewer 差し戻し): the machine of an ssh
/// root's window that a press talks to ([`remote_select_pane`],
/// [`remote_attach_press`]; requirements.md #110 ステージ2: End Session… on
/// its rows and on the Agents window's rows of a machine): its reads are the
/// panel's ([`read_ssh_root`]), its commands the fixed ones over ssh
/// ([`run_remote`]; `claude rm` within its own limit: [`run_remote_within`]).
pub(super) struct SshRootMachine<'a> {
    pub(super) host: &'a str,
    pub(super) reads: &'a RemotePanelReads,
}

impl RemoteMachine for SshRootMachine<'_> {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        read_ssh_root(self.host, self.reads).await
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        run_remote(self.host, command).await
    }

    async fn run_within(&self, command: &str, timeout: std::time::Duration) -> Result<String, RemoteFailure> {
        run_remote_within(self.host, command, timeout).await
    }
}

/// [`run_remote`] cut off after `timeout` instead (requirements.md #110
/// ステージ2 見直しの指摘1: `claude rm` on the machine takes
/// [`crate::agents::claude_cli::CLAUDE_RM_TIMEOUT`]). Kept here, not in
/// `commands/tmux.rs`, whose names of the agents module 要件102 AC-15 fixes.
async fn run_remote_within(host: &str, command: &str, timeout: std::time::Duration) -> Result<String, RemoteFailure> {
    #[cfg(feature = "provider-ssh")]
    {
        let pool = crate::agents::remote::shared_exec_pool();
        crate::agents::remote::run_fixed_command_within(&pool, host, command, timeout).await
    }
    #[cfg(not(feature = "provider-ssh"))]
    {
        let _ = (host, command, timeout);
        Err(RemoteFailure::Unreachable("this build has no ssh".to_string()))
    }
}

/// 要件108 契約12・12b: a press on the row `key` of the panel of an ssh root's
/// window (`root_uri`). A tmux row (requirements.md #109 ステージ2: a
/// background session attached from a pane, and an `agent view`, too): its
/// pane is selected on the machine and its session handed to the page with
/// the host; a background session: its `claude-attach` tab is brought to the
/// front, else it is attached inside the machine's tmux
/// ([`remote_attach_press`]); any other place: one line. Never starts a
/// terminal.
async fn open_ssh_root_row(
    root_uri: &str,
    key: &str,
    app: &AppHandle,
    terminals: State<'_, TerminalManager>,
    attached: &ClaudeAttachState,
    reads: &RemotePanelReads,
    made: &RemoteBackgroundAttaches,
) -> Result<AgentPanelOpenAnswer, String> {
    // 要件111 (P1): the row is looked up among every row of the machine; the
    // root's path is where a background session is attached (要件109 ステージ2).
    let (host, root_path) = ssh_root_target(root_uri)?;
    let Ok(Some((read, row))) = remote_row_of(&host, key, reads).await else {
        return Ok(AgentPanelOpen::Nothing.into());
    };
    let machine = SshRootMachine { host: &host, reads };
    let parent_of = |pid: i32| read.parents.get(&pid).copied();
    let pane_pid = row.pid.and_then(|pid| remote_agent_pane_pid(pid, &parent_of, &read.tmux_panes));
    // Issue #1143: the session is opened by the name tmux gave it, not by the row's (cleaned for show).
    // Issue #1156: the plan is made from that name too: one with nothing to show would be taken for no session.
    let plan = remote_open_plan(&read.row_with_raw_session(&row), &read.sessions, pane_pid).map(|plan| read.with_raw_session(plan));
    let open = match plan {
        None => AgentPanelOpen::Nothing,
        Some(RemotePanelOpenPlan::TmuxPane { session, pane_pid }) => match remote_select_pane(&machine, pane_pid).await {
            RemotePaneSelection::Selected => AgentPanelOpen::Tmux { session },
            RemotePaneSelection::NoPane => AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
            // 仕上げの 3 回目の見直し (C): tmux did not answer, or the connection failed.
            RemotePaneSelection::NotRead => AgentPanelOpen::Notice { text: remote_pane_not_read_message(&host) },
        },
        Some(RemotePanelOpenPlan::Attach { id, .. }) => {
            // A tab closed since it attached is not "already attached".
            attached.retain_terminals(|owner, terminal_id| terminals.shell_pid(owner, terminal_id).is_ok());
            match attached.locate(&remote_attach_key(&host, &id)) {
                Some((_, terminal_id)) => {
                    agents_focus_session(terminal_id, app.clone(), terminals)?;
                    AgentPanelOpen::Shown
                }
                // requirements.md #109 ステージ2 (契約8・4).
                None => remote_attach_press(&machine, &host, &root_path, &id, read, made, Instant::now()).await,
            }
        }
        Some(RemotePanelOpenPlan::Notice { text }) => AgentPanelOpen::Notice { text },
    };
    Ok(AgentPanelOpenAnswer { open, host: Some(host) })
}

/// 契約7: a press on the row `key`. The row is looked up again in the latest
/// list (a key not there does nothing, 契約11 の 2); a `Done` row is seen in
/// every window (契約3 の 4). Never starts a terminal: a Vellis tab and an
/// attached background session are brought to the front, a tmux pane is
/// selected and its session handed to the page. requirements.md #109 契約4: a
/// background session not yet attached is attached inside a new tmux session
/// of the window's root (`claude attach <id>`, the id from the last agents
/// list), whose name is handed to the page the way of a tmux row; a pane
/// already running `claude attach <id>` (read again at the press), or the
/// session made before for the id, is opened instead (code-review 指摘2).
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
    remote_reads: State<'_, RemotePanelReads>,
    remote_attaches: State<'_, RemoteBackgroundAttaches>,
) -> Result<AgentPanelOpenAnswer, String> {
    let label = caller(&window)?;
    let root = match window_root(&state, &label).await {
        Root::Local(root) => root,
        // 要件108 契約12: a row of the ssh root's machine.
        Root::Remote(root_uri) => {
            return open_ssh_root_row(&root_uri, &key, &app, terminals, &attached, &remote_reads, &remote_attaches).await;
        }
        Root::None => return Ok(AgentPanelOpen::Nothing.into()),
    };
    // 要件111 契約6・14: This Mac's rows (the Agents window's range), so a row
    // the list showed with Show All is found too; the root's range is in it.
    let rows = local_rows(&agents.snapshot(&terminals));
    let sessions = agents.sessions().unwrap_or_default();
    let Some(plan) = plan_for_key(&rows, &key, &sessions) else {
        return Ok(AgentPanelOpen::Nothing.into());
    };
    if let Some(row) = rows.iter().find(|row| row.key == key) {
        mark_pressed_read(&agents, row);
        publish(&app);
    }
    let open = match plan {
        PanelOpenPlan::Terminal { session_id } => {
            agents_focus_session(session_id, app.clone(), terminals)?;
            AgentPanelOpen::Shown
        }
        PanelOpenPlan::TmuxPane { tty } => {
            let Some(tmux_client) = client(&window, &tmux).await else {
                return Ok(AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }.into());
            };
            match blocking(move || tmux_client.select_agent_pane(&tty)).await {
                Ok(Some(pane)) => AgentPanelOpen::Tmux { session: pane.session_name },
                Ok(None) | Err(_) => AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
            }
        }
        PanelOpenPlan::Attach { id, .. } => {
            // A tab closed since it attached is not "already attached".
            attached.retain_terminals(|owner, terminal_id| terminals.shell_pid(owner, terminal_id).is_ok());
            match attached.locate(&id) {
                Some((_, terminal_id)) => {
                    agents_focus_session(terminal_id, app.clone(), terminals)?;
                    AgentPanelOpen::Shown
                }
                // requirements.md #109 契約4: attached inside a new tmux
                // session of the window's root (named by Rust, the way of
                // 要件95 契約5); its name goes to the page as a tmux row's.
                None if !root.is_dir() => AgentPanelOpen::Notice { text: format!("Folder not found: {}.", root.display()) },
                None => match client(&window, &tmux).await {
                    None => AgentPanelOpen::Notice { text: TMUX_NOT_INSTALLED_MESSAGE.to_string() },
                    Some(tmux_client) => {
                        let attach_app = app.clone();
                        let attach = move || {
                            let panes = read_pane_titles(Some(&tmux_client));
                            let (pids, home) = (all_pids(), home_string());
                            let attached_in = tmux_pane_attached_to(
                                &id,
                                &BackgroundClientsInput {
                                    sessions: &sessions,
                                    pids: &pids,
                                    facts_of: &facts_of,
                                    tty_of: &tty_of,
                                    cwd_of: &cwd_of,
                                    panes: panes.as_ref(),
                                    home: &home,
                                    now_ms: now_ms(),
                                },
                            );
                            let attaches = attach_app.state::<BackgroundTmuxAttaches>();
                            attaches.attach(&tmux_client, &root, &id, &sessions, attached_in.as_ref(), Instant::now())
                        };
                        match blocking(attach).await {
                            Ok(session) => {
                                agents.wake(false);
                                AgentPanelOpen::Tmux { session }
                            }
                            Err(text) => AgentPanelOpen::Notice { text },
                        }
                    }
                },
            }
        }
        PanelOpenPlan::Notice { text } => AgentPanelOpen::Notice { text },
    };
    Ok(open.into())
}

/// What `agent_panel_new_session` answers (要件108 契約13): the session made,
/// flat, and for an ssh root's window the SSH machine it was made on (where
/// the page attaches its tab). A local root's answer is as before.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPanelCreated {
    #[serde(flatten)]
    pub created: TmuxCreated,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

/// 要件108 契約13: a new session named `name` (cleaned) on the machine of the
/// window's ssh root `root_uri`, in the root's folder, running `kind` — the
/// way of the Sessions panel's "+" (要件108 契約5).
async fn new_ssh_root_session(root_uri: &str, kind: AgentLaunchKind, name: &str) -> Result<AgentPanelCreated, String> {
    let (host, _) = ssh_root_target(root_uri)?;
    let clean = sanitize_tmux_session_name(name).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    let created = new_remote_session(root_uri, clean, kind.tmux_launch(), None).await?;
    Ok(AgentPanelCreated { created, host: Some(host) })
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
) -> Result<AgentPanelCreated, String> {
    let label = caller(&window)?;
    let root = match window_root(&state, &label).await {
        Root::Local(dir) if dir.is_dir() => dir,
        Root::Local(dir) => return Err(format!("Folder not found: {}.", dir.display())),
        // 要件108 契約13: made on the ssh root's machine.
        Root::Remote(root_uri) => return new_ssh_root_session(&root_uri, kind, &name).await,
        Root::None => return Err("This window has no folder.".to_string()),
    };
    let tmux_client = client(&window, &tmux).await.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())?;
    let (id, name) = blocking(move || create_agent_session(&tmux_client, &name, &root, kind)).await?;
    agents.wake(false);
    Ok(AgentPanelCreated { created: TmuxCreated { id, name }, host: None })
}

/// 要件108 契約12 (j): how a `claude-attach` tab of an ssh root's window
/// (`root_uri`) runs: the background session `id` must be one of the
/// machine's agents list (the kept read, else read again once), and the tab's
/// login shell runs `ssh -t <host> '<claude>' attach '<id>'` with the `claude`
/// that read found. The host is the window's root's, never the page's.
struct RemoteAttach {
    args: Vec<String>,
    /// What the tab is remembered by ([`remote_attach_key`]).
    key: String,
    /// The machine's home (`~` in that tab).
    home: Option<String>,
}

async fn remote_attach(root_uri: &str, id: &str, reads: &RemotePanelReads) -> Result<RemoteAttach, String> {
    let (host, _) = ssh_root_target(root_uri)?;
    let listed = |read: &RemotePanelRead| claude_attach_check(id, Some(&read.sessions)).is_ok();
    let read = match reads.fresh(&host, now_ms()) {
        Some(read) if listed(&read) => Ok(read),
        _ => read_ssh_root(&host, reads).await.map(|(read, _)| read),
    };
    // A machine that cannot be read is not "gone": its own line.
    claude_attach_check(id, read.as_ref().ok().map(|read| read.sessions.as_slice()))?;
    let read = read.map_err(|failure| remote_failure_message(&host, &failure))?;
    Ok(RemoteAttach {
        args: remote_claude_attach_args(&host, &read.claude, id, read.path.as_deref())?,
        key: remote_attach_key(&host, id),
        home: read.home.clone(),
    })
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
    remote_reads: State<'_, RemotePanelReads>,
) -> Result<TerminalStarted, String> {
    let label = caller(&window)?;
    let root = window_root(&state, &label).await;
    let remote = matches!(root, Root::Remote(_));
    // 要件108 契約12 (j): an ssh root's window attaches on its machine.
    let (args, cwd, record, tab_home) = if let Root::Remote(root_uri) = &root {
        let attach = remote_attach(root_uri, &session_id, &remote_reads).await?;
        // The local PTY starts at home: the folder is the machine's business.
        (attach.args, home_dir(), attach.key, attach.home)
    } else {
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
        let cwd = match root {
            Root::Local(dir) if dir.is_dir() => dir,
            _ => home_dir(),
        };
        (args, cwd, session_id.clone(), Some(home_string()))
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
    attached.register(&label, id, &record);
    if exited.load(Ordering::SeqCst) {
        attached.forget_terminal(&label, id);
    }
    Ok(TerminalStarted {
        id,
        notice: None,
        // A remote tab's links are the machine's: no folder of this Mac.
        base_dir: (!remote).then_some(cwd_str),
        home: tab_home,
        host_name: local_host_name(),
    })
}
