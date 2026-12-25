//! The Tauri command of End Session… on a row (requirements.md #110
//! ステージ1), called from the Agents panel of a document window and from the
//! Agents window.
//!
//! The page sends only the row's key (契約3): the row is looked up again in
//! the latest list — This Mac's rows, in the Agents window and in a document
//! window (requirements.md #111: a row shown by Show All too) — its pane is
//! Rust's own, and the id given to `claude rm` comes from the last agents list. tmux runs only through
//! [`crate::tmux::TmuxClient`] and `claude` only through
//! [`crate::agents::claude_cli::run_claude_rm`].
//!
//! ステージ2 (契約9): a row of an ssh root's window (the host from the
//! window's root) or of a remote machine of the Agents window (the host is
//! the machine that lists the row) is ended on that machine: looked up again
//! in a read of the machine, and ended there by the fixed commands only, over
//! 要件108's connection. The page still sends the key only.

use tauri::{AppHandle, Manager, State, Window};

use super::agent_panel::{claude_lookup, read_ssh_root, remote_row_of, SshRootMachine};
use super::tmux::{blocking, client, window_root, Root};
use super::AppState;
use crate::agent_panel::end::{
    end_plan_for_key, end_session_allowed, remote_end_plan, remote_failure_line, remote_row, remote_row_host, run_end_plan_once, run_remote_end_plan_once,
    ssh_root_end_plan, AgentEndAnswer, EndPlan, EndingTargets, LocalEndRunner, RemoteEndPlan,
};
use crate::agent_panel::local_rows;
use crate::agent_panel::remote::RemotePanelReads;
use crate::agents::claude_cli::CLAUDE_RM_TIMEOUT;
use crate::agents::remote::wake_remote_pollers;
use crate::agents::table::AgentsSnapshot;
use crate::agents::{is_agents_window, publish, AgentsState};
use crate::terminal::session::TerminalManager;
use crate::tmux::remote::ssh_root_target;
use crate::tmux::TmuxState;

/// 契約3〜7: end the session of the row `key` — close its tmux pane, remove
/// its background session (`claude rm`), or both in that order — and read the
/// list again, whether it ended or not. A row that is no longer listed, or
/// with nothing that may start → `Nothing`. 契約9: a row of an ssh root's
/// window or of a remote machine of the Agents window is ended on its
/// machine ([`end_ssh_root_row`], [`end_agents_window_remote_row`]).
#[tauri::command]
pub async fn agents_end_session(
    key: String,
    window: Window,
    app: AppHandle,
    state: State<'_, AppState>,
    agents: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<AgentEndAnswer, String> {
    let label = window.label().to_string();
    if !end_session_allowed(&label) {
        return Err(format!("the window '{label}' cannot end an agent's session"));
    }
    let rows = if is_agents_window(&label) {
        let snapshot = agents.snapshot(&terminals);
        // 契約9: the host is the remote machine that lists the row.
        if let Some(host) = remote_row_host(&snapshot, &key) {
            return Ok(end_agents_window_remote_row(&app, &host, &key, &snapshot).await);
        }
        local_rows(&snapshot)
    } else {
        match window_root(&state, &label).await {
            // 要件111 契約6・14: This Mac's rows, so a row the Sessions panel
            // showed with Show All can be ended too (the root's range is in it).
            Root::Local(_) => local_rows(&agents.snapshot(&terminals)),
            // 契約9: the host comes from the window's root.
            Root::Remote(root_uri) => return end_ssh_root_row(&app, &root_uri, &key).await,
            Root::None => return Ok(AgentEndAnswer::Nothing),
        }
    };
    let sessions = agents.sessions().unwrap_or_default();
    let Some(plan) = end_plan_for_key(&rows, &key, &sessions) else {
        return Ok(AgentEndAnswer::Nothing);
    };
    if let EndPlan::Refuse { text } = plan {
        return Ok(AgentEndAnswer::Notice { text });
    }

    let needs_tmux = matches!(plan, EndPlan::ClosePane { .. } | EndPlan::RemoveBackgroundThenClosePane { .. });
    let needs_claude = matches!(plan, EndPlan::RemoveBackground { .. } | EndPlan::RemoveBackgroundThenClosePane { .. });
    let tmux_client = if needs_tmux { client(&window, &tmux).await } else { None };
    let (claude, path_env) = if needs_claude {
        claude_lookup(&app).await?
    } else {
        (None, String::new())
    };
    // 契約4・7: one end at a time per target across the windows (taken and
    // freed on the blocking thread, so a panic there frees it too).
    let targets = app.state::<EndingTargets>().inner().clone();
    let answer = blocking(move || {
        let runner = LocalEndRunner {
            tmux: tmux_client.as_ref(),
            claude: claude.as_deref(),
            path_env: Some(path_env.as_str()).filter(|p| !p.is_empty()),
            timeout: CLAUDE_RM_TIMEOUT,
        };
        Ok(run_end_plan_once(&plan, &targets, &runner))
    })
    .await?;
    // 契約3・7: the list is read again (and sent) after it ended or failed.
    agents.wake(false);
    publish(&app);
    Ok(answer)
}

/// 契約9: the row `key` of the panel of an ssh root's window (`root_uri`):
/// the host from the window's root, the row looked up again in the panel's
/// read of that machine, among every row of it (要件111 契約14・判断の記録
/// ステージ1 の 4: a child row of a tmux session may run outside the root). A
/// key no longer there, or not of that host → `Nothing`; a machine that
/// cannot be read → its one line.
async fn end_ssh_root_row(app: &AppHandle, root_uri: &str, key: &str) -> Result<AgentEndAnswer, String> {
    let (host, _) = ssh_root_target(root_uri)?;
    let reads = app.state::<RemotePanelReads>();
    let plan = ssh_root_end_plan(&host, remote_row_of(&host, key, &reads).await);
    Ok(end_remote_row(app, &host, plan, &reads).await)
}

/// 契約9: the row `key` of the remote machine `host` in the Agents window
/// (`snapshot`): the row as the window shows it, the ids, parents and panes
/// from a read of that machine at the press (the window's list has none of
/// them). A key no longer listed there → `Nothing`; a machine that cannot be
/// read → its one line.
async fn end_agents_window_remote_row(app: &AppHandle, host: &str, key: &str, snapshot: &AgentsSnapshot) -> AgentEndAnswer {
    let Some((_, row)) = remote_row(snapshot, key) else {
        return AgentEndAnswer::Nothing;
    };
    let reads = app.state::<RemotePanelReads>();
    let plan = match read_ssh_root(host, &reads).await {
        Ok((read, _)) => remote_end_plan(row, &read),
        Err(failure) => Some(RemoteEndPlan::Refuse { text: remote_failure_line(host, &failure) }),
    };
    end_remote_row(app, host, plan, &reads).await
}

/// 契約3〜7・9: carry `plan` out on `host` over 要件108's connection
/// ([`SshRootMachine`]: the panel's reads, the fixed commands), one at a time
/// per target across the windows, then read the lists again — This Mac's,
/// the panels' and the Agents window's remote machines — whatever it
/// answered. No plan → `Nothing` (the row the window shows is out of date,
/// so the lists are read again then too).
async fn end_remote_row(app: &AppHandle, host: &str, plan: Option<RemoteEndPlan>, reads: &RemotePanelReads) -> AgentEndAnswer {
    let answer = match plan {
        Some(plan) => {
            let machine = SshRootMachine { host, reads };
            let targets = app.state::<EndingTargets>().inner().clone();
            run_remote_end_plan_once(&machine, host, &plan, &targets).await
        }
        None => AgentEndAnswer::Nothing,
    };
    app.state::<AgentsState>().wake(false);
    publish(app);
    wake_remote_pollers(app);
    answer
}
