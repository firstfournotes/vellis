//! End Session… on a row of the Agents panel and the Agents window
//! (requirements.md #110 ステージ1: This Mac's rows).
//!
//! - [`end_plan`] / [`end_plan_for_key`]: what ending a row does, decided
//!   from the row (looked up again by its key in the latest list) and the
//!   last agents list only (契約3〜6)
//! - [`run_end_plan`]: doing it through an [`EndRunner`] — tmux closes one
//!   pane (`kill-pane`, never the whole session), `claude rm <id>` removes a
//!   background session and nothing forces it (契約4)
//! - [`run_end_plan_once`]: the same, one at a time per target across the
//!   windows ([`EndingTargets`], managed once by the app)
//! - [`LocalEndRunner`]: This Mac's tmux ([`TmuxClient`]) and `claude`
//!   ([`run_claude_rm`]); no process is started here

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;

use super::{claude_attach_check, is_claude_attach_id, AGENT_PANE_NOT_FOUND_MESSAGE};
use crate::agents::claude_cli::{first_nonempty_line, run_claude_rm, ClaudeSession};
use crate::agents::process::{self, ProcessFacts};
use crate::agents::table::{background_session_of, pane_up_the_parents, AgentRow, Origin, PaneClient};
use crate::agents::{is_agents_window, CLAUDE_NOT_FOUND_MESSAGE};
use crate::terminal::terminal_allowed;
use crate::tmux::{TmuxClient, TMUX_NOT_INSTALLED_MESSAGE};

/// What ending a row does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EndPlan {
    /// A tmux row (契約3): close the pane of its terminal `tty`, once the
    /// row's process `pid` is still there on that terminal.
    ClosePane { tty: String, pid: i32 },
    /// A Background row (契約4), or a tmux · Background row tied by a
    /// `claude agents` pane (the pane shows other sessions too, so it stays):
    /// `claude rm <id>`.
    RemoveBackground { id: String },
    /// A row of requirements.md #109's `tmux: <name> · Background` (契約5):
    /// remove the background session, and only then close the pane of the
    /// client attached to it.
    RemoveBackgroundThenClosePane { id: String, pane_pid: i32 },
    /// Nothing is ended (契約6); one line says why.
    Refuse { text: String },
}

/// 契約6: why an Other row (outside tmux, in a terminal of an app the list
/// does not name) is not ended.
pub const CANNOT_END_OTHER_MESSAGE: &str = "Running outside tmux in another app's terminal \u{2014} it can't be ended here.";

/// 契約6: a row running somewhere Vellis does not end (`place` is the place's
/// title: `iTerm`, `Claude app`, `Vellis` …).
pub fn cannot_end_message(place: &str) -> String {
    format!("Running in {place} \u{2014} it can't be ended here.")
}

/// 契約3〜6: tmux → its pane (no terminal or no pid → the fixed line);
/// Background → the `claude rm` of the id the agents list gave, found the way
/// of [`super::open_plan`]; requirements.md #109's tmux · Background → its id
/// (only when it is a background session of the list) and then the pane of
/// its `claude attach` (a `claude agents` pane stays); any other place
/// (another app's terminal, a Vellis tab) → one line. `None` when the list
/// has no such background session or its id has another shape: nothing
/// starts.
pub fn end_plan(row: &AgentRow, sessions: &[ClaudeSession]) -> Option<EndPlan> {
    match &row.origin {
        Origin::Tmux { tty, .. } => Some(match (tty.as_deref().filter(|t| !t.is_empty()), row.pid) {
            (Some(tty), Some(pid)) => EndPlan::ClosePane { tty: tty.to_string(), pid },
            _ => EndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
        }),
        Origin::TmuxBackground { background_id, pane_pid, client, .. } => {
            claude_attach_check(background_id, Some(sessions)).is_ok().then(|| match client {
                PaneClient::Attach => EndPlan::RemoveBackgroundThenClosePane { id: background_id.clone(), pane_pid: *pane_pid },
                PaneClient::AgentView => EndPlan::RemoveBackground { id: background_id.clone() },
            })
        }
        Origin::Background { .. } | Origin::BackgroundOutsideTmux { .. } => {
            let id = background_session_of(row, sessions)?.id.clone()?;
            is_claude_attach_id(&id).then_some(EndPlan::RemoveBackground { id })
        }
        Origin::Other { .. } => Some(EndPlan::Refuse { text: CANNOT_END_OTHER_MESSAGE.to_string() }),
        Origin::Vellis { .. } | Origin::App { .. } => Some(EndPlan::Refuse {
            text: cannot_end_message(&row.origin.place_kind().title()),
        }),
    }
}

/// 契約3: the plan of the row `key` among `rows` (looked up again in the
/// latest list); a key that is not there → `None`.
pub fn end_plan_for_key(rows: &[AgentRow], key: &str, sessions: &[ClaudeSession]) -> Option<EndPlan> {
    rows.iter().find(|row| row.key == key).and_then(|row| end_plan(row, sessions))
}

/// What carries a plan out. `Err` is why it could not (one line or more; the
/// first one that is not empty is shown).
pub trait EndRunner {
    /// `claude rm <id>`.
    fn claude_rm(&self, id: &str) -> Result<(), String>;
    /// Close the pane of `tty`; `Ok(false)` when there is none.
    fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String>;
    /// Close the pane whose process is `pane_pid`; `Ok(false)` when there is
    /// none.
    fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String>;
    /// The terminal (`ttys012`) of the live process `pid`; `None` when it is
    /// gone or has no terminal.
    fn tty_of_pid(&self, pid: i32) -> Option<String>;
    /// Whether the pane whose process is `pane_pid` still runs the
    /// `claude attach <id>` of exactly this `id` (as `pane_pid` itself or
    /// below it).
    fn pane_runs_attach(&self, pane_pid: i32, id: &str) -> bool;
    /// Whether tmux can be used (panes can be closed); `true` unless the
    /// runner knows tmux is not installed.
    fn has_tmux(&self) -> bool {
        true
    }
}

/// What `agents_end_session` answers: what the page shows next.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AgentEndAnswer {
    /// The session was ended.
    Ended,
    /// Nothing (more) was ended; show this line (契約4・6・7).
    Notice { text: String },
    /// The row is no longer in the list, or nothing may start for it.
    Nothing,
}

/// The first line of `text` that is not empty, trimmed (契約7: one line).
fn one_line(text: &str) -> String {
    first_nonempty_line(text).unwrap_or_else(|| "Could not end this session.".to_string())
}

fn notice(text: &str) -> AgentEndAnswer {
    AgentEndAnswer::Notice { text: one_line(text) }
}

/// The same terminal, written with or without `/dev/`.
fn same_tty(a: &str, b: &str) -> bool {
    let bare = |tty: &str| tty.strip_prefix("/dev/").unwrap_or(tty).to_string();
    bare(a) == bare(b)
}

/// 契約3〜7: carry `plan` out through `runner`. A tmux row's pane is closed
/// only while the row's process is still on that terminal (once it ended,
/// the terminal may be another pane's). An id of another shape calls
/// nothing. A background session is removed before its pane is closed, and
/// when `claude rm` refuses the pane stays; a pane already gone after the
/// remove (its `claude attach` ended with the session) is still `Ended`.
/// Before the remove, that pane must still run the `claude attach` of the id
/// (since the last read, its user may have left it for something else in the
/// same shell); when it does not, nothing is removed and nothing is closed.
/// Without tmux (契約5・7), a plan that closes a pane removes nothing and
/// closes nothing, and answers [`TMUX_NOT_INSTALLED_MESSAGE`]; a background
/// session alone is still removed.
pub fn run_end_plan(plan: &EndPlan, runner: &dyn EndRunner) -> AgentEndAnswer {
    match plan {
        EndPlan::RemoveBackground { id } | EndPlan::RemoveBackgroundThenClosePane { id, .. } if !is_claude_attach_id(id) => {
            AgentEndAnswer::Nothing
        }
        EndPlan::ClosePane { .. } | EndPlan::RemoveBackgroundThenClosePane { .. } if !runner.has_tmux() => {
            AgentEndAnswer::Notice { text: TMUX_NOT_INSTALLED_MESSAGE.to_string() }
        }
        EndPlan::ClosePane { tty, pid } => {
            if !runner.tty_of_pid(*pid).is_some_and(|now| same_tty(&now, tty)) {
                return AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() };
            }
            match runner.kill_pane_of_tty(tty) {
                Ok(true) => AgentEndAnswer::Ended,
                Ok(false) => AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
                Err(e) => notice(&e),
            }
        }
        EndPlan::RemoveBackground { id } => match runner.claude_rm(id) {
            Ok(()) => AgentEndAnswer::Ended,
            Err(e) => notice(&e),
        },
        EndPlan::RemoveBackgroundThenClosePane { id, pane_pid } => {
            if !runner.pane_runs_attach(*pane_pid, id) {
                return AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() };
            }
            if let Err(e) = runner.claude_rm(id) {
                return notice(&e);
            }
            match runner.kill_pane_of_pid(*pane_pid) {
                Ok(_) => AgentEndAnswer::Ended,
                Err(e) => notice(&e),
            }
        }
        EndPlan::Refuse { text } => AgentEndAnswer::Notice { text: text.clone() },
    }
}

/// 契約4・7: what a press answers while the same session is being ended
/// (from this window or another). The same sentence as the page's
/// `END_SESSION_IN_PROGRESS` (agent-end.ts).
pub const END_SESSION_IN_PROGRESS: &str = "Ending this session\u{2026}";

/// The targets being ended now, shared by every window (each window's page
/// keeps only its own). A clone is the same one set.
#[derive(Clone, Debug, Default)]
pub struct EndingTargets {
    held: Arc<Mutex<HashSet<String>>>,
}

impl EndingTargets {
    /// The set, locked only to add, remove or look (a poisoned lock is still
    /// used: the set itself stays whole).
    fn lock(&self) -> MutexGuard<'_, HashSet<String>> {
        self.held.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Take `target`: `None` when it is being ended already (nothing
    /// changes); otherwise a guard that frees it when dropped.
    pub fn begin(&self, target: &str) -> Option<EndingGuard> {
        self.lock().insert(target.to_string()).then(|| EndingGuard {
            held: Arc::clone(&self.held),
            target: target.to_string(),
        })
    }

    /// Whether `target` is being ended now.
    pub fn is_ending(&self, target: &str) -> bool {
        self.lock().contains(target)
    }
}

/// Frees its target when dropped — after the end answered, failed or
/// panicked (unwinding drops it too).
#[derive(Debug)]
pub struct EndingGuard {
    held: Arc<Mutex<HashSet<String>>>,
    target: String,
}

impl Drop for EndingGuard {
    fn drop(&mut self) {
        self.held.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.target);
    }
}

/// What `plan` ends: the background session's id when it runs `claude rm`,
/// the pane's terminal (without `/dev/`) when it closes a tmux pane; a
/// refused plan ends nothing (`None`).
pub fn end_target(plan: &EndPlan) -> Option<String> {
    match plan {
        EndPlan::RemoveBackground { id } | EndPlan::RemoveBackgroundThenClosePane { id, .. } => Some(format!("background {id}")),
        EndPlan::ClosePane { tty, .. } => Some(format!("tty {}", tty.strip_prefix("/dev/").unwrap_or(tty))),
        EndPlan::Refuse { .. } => None,
    }
}

/// 契約4・7: [`run_end_plan`], one at a time per target across the windows.
/// While the same target is being ended, nothing is called and the answer is
/// [`END_SESSION_IN_PROGRESS`]; the target is freed once it ends, whatever
/// it answers (or if it panics). The set is not locked while the plan runs,
/// so other targets end meanwhile.
pub fn run_end_plan_once(plan: &EndPlan, targets: &EndingTargets, runner: &dyn EndRunner) -> AgentEndAnswer {
    let _guard = match end_target(plan) {
        Some(target) => match targets.begin(&target) {
            Some(guard) => Some(guard),
            None => return AgentEndAnswer::Notice { text: END_SESSION_IN_PROGRESS.to_string() },
        },
        None => None,
    };
    run_end_plan(plan, runner)
}

/// This Mac's runner: tmux through [`TmuxClient`] (`None` = tmux is not
/// installed), `claude` at `claude` (`None` = not found) with `path_env` as
/// its `PATH`, stopped after `timeout`.
pub struct LocalEndRunner<'a> {
    pub tmux: Option<&'a TmuxClient>,
    pub claude: Option<&'a Path>,
    pub path_env: Option<&'a str>,
    pub timeout: Duration,
}

impl LocalEndRunner<'_> {
    fn tmux(&self) -> Result<&TmuxClient, String> {
        self.tmux.ok_or_else(|| TMUX_NOT_INSTALLED_MESSAGE.to_string())
    }
}

impl EndRunner for LocalEndRunner<'_> {
    fn claude_rm(&self, id: &str) -> Result<(), String> {
        let claude = self.claude.ok_or_else(|| CLAUDE_NOT_FOUND_MESSAGE.to_string())?;
        run_claude_rm(claude, id, self.path_env, self.timeout)
    }

    fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String> {
        self.tmux()?.kill_pane_of_tty(tty)
    }

    fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String> {
        self.tmux()?.kill_pane_of_pid(pane_pid)
    }

    fn tty_of_pid(&self, pid: i32) -> Option<String> {
        process::tty_of(pid)
    }

    fn pane_runs_attach(&self, pane_pid: i32, id: &str) -> bool {
        attach_runs_under(pane_pid, id, &process::all_pids(), &process::facts_of)
    }

    fn has_tmux(&self) -> bool {
        self.tmux.is_some()
    }
}

/// Whether one of `pids` is the `claude attach <id>` client of exactly `id`
/// (requirements.md #109's client: a `claude` whose words after argv[0] are
/// `attach` and then `id`, and whose parent is not a `claude`) running as
/// `pane_pid` or below it. Reads processes only.
fn attach_runs_under(pane_pid: i32, id: &str, pids: &[i32], facts_of: &dyn Fn(i32) -> Option<ProcessFacts>) -> bool {
    if pane_pid <= 1 {
        return false;
    }
    let pane: HashMap<i32, ()> = HashMap::from([(pane_pid, ())]);
    let parent_of = |pid: i32| facts_of(pid).map(|facts| facts.parent);
    pids.iter().any(|&pid| {
        let Some(facts) = facts_of(pid) else {
            return false;
        };
        let mut words = facts.arg_words().skip(1);
        facts.is_claude()
            && words.next() == Some("attach")
            && words.next() == Some(id)
            && !facts_of(facts.parent).is_some_and(|parent| parent.is_claude())
            && pane_up_the_parents(pid, &parent_of, &pane).is_some()
    })
}

/// 契約1 (h): the windows that may end a row's session — the Agents window
/// and the document windows (their Agents panel).
pub fn end_session_allowed(label: &str) -> bool {
    is_agents_window(label) || terminal_allowed(label)
}
