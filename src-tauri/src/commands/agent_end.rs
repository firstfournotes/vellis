//! The Tauri command of End Session… on a row (requirements.md #110
//! ステージ1), called from the Agents panel of a document window and from the
//! Agents window.
//!
//! The page sends only the row's key (契約3): the row is looked up again in
//! the latest list — This Mac's rows in the Agents window, the panel's rows
//! (its root) in a document window — its pane is Rust's own, and the id given
//! to `claude rm` comes from the last agents list. tmux runs only through
//! [`crate::tmux::TmuxClient`] and `claude` only through
//! [`crate::agents::claude_cli::run_claude_rm`]. A row of an ssh root's
//! window or of a remote machine is ステージ2: nothing starts for it yet.

use tauri::{AppHandle, Manager, State, Window};

use super::agent_panel::{claude_lookup, home_string};
use super::tmux::{blocking, client, window_root, Root};
use super::AppState;
use crate::agent_panel::end::{
    end_plan_for_key, end_session_allowed, run_end_plan_once, AgentEndAnswer, EndPlan, EndingTargets, LocalEndRunner,
};
use crate::agent_panel::{local_rows, panel_rows};
use crate::agents::claude_cli::CLAUDE_RM_TIMEOUT;
use crate::agents::{is_agents_window, publish, AgentsState};
use crate::terminal::session::TerminalManager;
use crate::tmux::TmuxState;

/// 契約3〜7: end the session of the row `key` — close its tmux pane, remove
/// its background session (`claude rm`), or both in that order — and read the
/// list again, whether it ended or not. A row that is no longer listed, of
/// an ssh root's window, or with nothing that may start → `Nothing`.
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
        local_rows(&agents.snapshot(&terminals))
    } else {
        match window_root(&state, &label).await {
            // The same range as the panel's list, its real paths compared on
            // a blocking thread.
            Root::Local(root) => {
                let (snapshot, home) = (agents.snapshot(&terminals), home_string());
                blocking(move || Ok(panel_rows(&snapshot, &root, &home))).await?
            }
            // ステージ2: the rows of an ssh root's window are not ended yet.
            Root::Remote(_) | Root::None => return Ok(AgentEndAnswer::Nothing),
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
