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
//! - ステージ2 (契約9): the rows of a machine — [`remote_end_plan`] from the
//!   machine's read, [`remote_row_host`] (the Agents window's machine of a
//!   row), and [`run_remote_end_plan_once`] through a [`RemoteMachine`] with
//!   the fixed commands of [`super::remote`] only

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;

use super::remote::{
    parse_remote_claude_rm, parse_remote_pane_kill, remote_claude_rm_command, remote_kill_pane_command,
    remote_pane_not_closed_message, remote_panes_not_read_message, RemoteMachine, RemotePaneKill, RemotePanelRead,
};
use super::{claude_attach_check, is_claude_attach_id, AGENT_PANE_NOT_FOUND_MESSAGE};
use crate::agents::claude_cli::{claude_rm_timed_out_message, first_nonempty_line, run_claude_rm, ClaudeSession, CLAUDE_RM_TIMEOUT};
use crate::agents::process::{self, ProcessFacts};
use crate::agents::remote::{clean, remote_failure_message, row_session_id, RemoteFailure};
use crate::agents::table::{background_session_of, pane_up_the_parents, AgentRow, AgentsSnapshot, Origin, PaneClient};
use crate::agents::{is_agents_window, CLAUDE_NOT_FOUND_MESSAGE};
use crate::terminal::terminal_allowed;
use crate::tmux::remote::REMOTE_TMUX_NOT_INSTALLED_MESSAGE;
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

// ---------------------------------------------------------------------------
// ステージ2: the rows of a machine (契約9)
// ---------------------------------------------------------------------------

/// What ending a row of a machine (an ssh root's panel, or a remote machine
/// of the Agents window) does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemoteEndPlan {
    /// A tmux row (an `agent view` too): close the pane whose pid is
    /// `pane_pid`, once the row's process `pid` still runs under it.
    ClosePane { pid: i32, pane_pid: i32 },
    /// A Background row, or a tmux · Background row tied by a `claude agents`
    /// pane: `claude rm <id>`.
    RemoveBackground { id: String },
    /// A tmux · Background row tied by the pane of its `claude attach`:
    /// remove the background session, and only then close that pane.
    RemoveBackgroundThenClosePane { id: String, pane_pid: i32 },
    /// Nothing is ended (契約6); one line says why.
    Refuse { text: String },
}

/// 契約3〜6 on a machine: `row` is the row the window shows (the panel's read
/// in an ssh root's window, the Agents window's list there), `read` what was
/// read of the machine at the press (the ids, the parents and the panes come
/// from it). A tmux row → the pane its pid runs under, only while the read
/// still lists it as a tmux row (the window's list may be older, and its pid
/// may be another process by now); none → the fixed line. A tmux · Background
/// row → its id (a background session of the list) and the pane of its
/// `claude attach` (a `claude agents` pane stays); a Background row → the
/// `claude rm` of the listed id (as it is shown: no pane is closed for it).
/// Both only while the read still lists the same row ([`lists_same_row`]) and
/// only with the id of the row's own session: `claude rm` cannot be undone,
/// and the pid of an older row may be another background session's by now.
/// Any other place → one line. `None`: nothing starts (the same row is no
/// longer listed, no such background session, or an id of another shape).
pub fn remote_end_plan(row: &AgentRow, read: &RemotePanelRead) -> Option<RemoteEndPlan> {
    if matches!(row.origin, Origin::Tmux { .. }) {
        let listed = read.rows.iter().any(|r| r.key == row.key && matches!(r.origin, Origin::Tmux { .. }));
        let pane = row.pid.filter(|_| listed).and_then(|pid| Some((pid, read.agent_pane_pid(pid)?)));
        return Some(match pane {
            Some((pid, pane_pid)) => RemoteEndPlan::ClosePane { pid, pane_pid },
            None => RemoteEndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
        });
    }
    // Every other place is planned as This Mac's rows are ([`end_plan`]),
    // with the ids of the machine's list (of the row's own session when it
    // tells one: another session may be listed with the same pid).
    let own: Vec<ClaudeSession> = read
        .sessions
        .iter()
        .filter(|s| row.session_id.is_none() || row_session_id(s) == row.session_id)
        .cloned()
        .collect();
    Some(match end_plan(row, &own)? {
        EndPlan::RemoveBackground { .. } | EndPlan::RemoveBackgroundThenClosePane { .. } if !lists_same_row(read, row) => return None,
        EndPlan::RemoveBackground { id } => RemoteEndPlan::RemoveBackground { id },
        EndPlan::RemoveBackgroundThenClosePane { id, pane_pid } => RemoteEndPlan::RemoveBackgroundThenClosePane { id, pane_pid },
        EndPlan::Refuse { text } => RemoteEndPlan::Refuse { text },
        // Only a tmux row (planned above) closes a pane by its terminal.
        EndPlan::ClosePane { .. } => RemoteEndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
    })
}

/// Whether `read` lists the row `row`: the same key and the same session (a
/// row without a session id is told by its key alone). The place is not
/// compared: the Agents window shows a tmux · Background row as Background.
fn lists_same_row(read: &RemotePanelRead, row: &AgentRow) -> bool {
    read.rows
        .iter()
        .any(|listed| listed.key == row.key && (row.session_id.is_none() || listed.session_id == row.session_id))
}

/// 契約7・9: the plan of a row of an ssh root's window, from what looking it
/// up on `host` gave: the row and its read → [`remote_end_plan`]; the machine
/// was read and the row is gone → `None`; the machine could not be read → its
/// one line, as in the Agents window.
pub fn ssh_root_end_plan(
    host: &str,
    looked_up: Result<Option<(Arc<RemotePanelRead>, AgentRow)>, RemoteFailure>,
) -> Option<RemoteEndPlan> {
    match looked_up {
        Ok(found) => found.and_then(|(read, row)| remote_end_plan(&row, &read)),
        Err(failure) => Some(RemoteEndPlan::Refuse { text: remote_failure_line(host, &failure) }),
    }
}

/// 契約9: the host of the Agents window's row `key` — the name of the remote
/// machine whose rows hold it (never read from the key's words). This Mac's
/// row, or a key no machine lists → `None`.
pub fn remote_row_host(snapshot: &AgentsSnapshot, key: &str) -> Option<String> {
    remote_row(snapshot, key).map(|(host, _)| host.to_string())
}

/// The Agents window's row `key` of a remote machine, with the machine's name.
pub fn remote_row<'a>(snapshot: &'a AgentsSnapshot, key: &str) -> Option<(&'a str, &'a AgentRow)> {
    snapshot.machines.iter().filter(|machine| machine.remote.is_some()).find_map(|machine| {
        let row = machine.places.iter().flat_map(|place| place.rows.iter()).find(|row| row.key == key)?;
        Some((machine.name.as_str(), row))
    })
}

/// What a plan of a machine ends ([`end_target`] on a machine): the host and
/// the background session's id when it runs `claude rm`, the host and the
/// pane's pid when it closes a pane (the row's pid is not part of it). Never
/// one of This Mac's targets. A refused plan ends nothing (`None`).
pub fn remote_end_target(host: &str, plan: &RemoteEndPlan) -> Option<String> {
    match plan {
        RemoteEndPlan::RemoveBackground { id } | RemoteEndPlan::RemoveBackgroundThenClosePane { id, .. } => {
            Some(format!("remote {host} background {id}"))
        }
        RemoteEndPlan::ClosePane { pane_pid, .. } => Some(format!("remote {host} pane {pane_pid}")),
        RemoteEndPlan::Refuse { .. } => None,
    }
}

/// requirements.md #110 ステージ2 (見直しの指摘4): the one line when `host`
/// cannot be reached or read — [`remote_failure_message`] without line
/// breaks or control characters, cut to about 300 characters (a
/// `ClaudeNotFound`'s long `Searched: <PATH>` included). Empty → "Could not
/// end this session.".
pub fn remote_failure_line(host: &str, failure: &RemoteFailure) -> String {
    clean_line(&remote_failure_message(host, failure))
}

/// One line of a failure to reach or read `host` (untrusted: cleaned).
fn remote_notice(host: &str, failure: &RemoteFailure) -> AgentEndAnswer {
    AgentEndAnswer::Notice { text: remote_failure_line(host, failure) }
}

/// One line of untrusted text: no line break, no control character.
fn clean_notice(text: &str) -> AgentEndAnswer {
    AgentEndAnswer::Notice { text: clean_line(text) }
}

/// `text` as one line of about 300 characters (empty → "Could not end this
/// session.").
fn clean_line(text: &str) -> String {
    let line = clean(&one_line(text), 300);
    if line.trim().is_empty() {
        "Could not end this session.".to_string()
    } else {
        line
    }
}

/// `claude rm <id>` on the machine: `None` when it removed it, else the answer.
async fn remote_claude_rm(machine: &impl RemoteMachine, host: &str, id: &str) -> Option<AgentEndAnswer> {
    let Ok(command) = remote_claude_rm_command(id) else {
        return Some(AgentEndAnswer::Nothing);
    };
    match machine.run_within(&command, CLAUDE_RM_TIMEOUT).await {
        Ok(stdout) => parse_remote_claude_rm(host, &stdout).err().map(|text| clean_notice(&text)),
        Err(RemoteFailure::TimedOut) => Some(clean_notice(&claude_rm_timed_out_message(id, Some(host)))),
        Err(failure) => Some(remote_notice(host, &failure)),
    }
}

/// Close the pane whose pid is `pane_pid` on the machine. `gone_is_ended`: a
/// pane no longer there counts as ended (after its background session was
/// removed, its `claude attach` ends with it).
async fn remote_close_pane(machine: &impl RemoteMachine, host: &str, pane_pid: i32, gone_is_ended: bool) -> AgentEndAnswer {
    let Ok(command) = remote_kill_pane_command(pane_pid) else {
        return notice(AGENT_PANE_NOT_FOUND_MESSAGE);
    };
    match machine.run(&command).await {
        Ok(stdout) => match parse_remote_pane_kill(&stdout) {
            RemotePaneKill::Closed => AgentEndAnswer::Ended,
            RemotePaneKill::NoPane if gone_is_ended => AgentEndAnswer::Ended,
            RemotePaneKill::NoPane => notice(AGENT_PANE_NOT_FOUND_MESSAGE),
            RemotePaneKill::NoTmux => notice(REMOTE_TMUX_NOT_INSTALLED_MESSAGE),
            RemotePaneKill::NotRead => clean_notice(&remote_pane_not_closed_message(host)),
        },
        Err(failure) => remote_notice(host, &failure),
    }
}

/// Read the machine again right before a pane is closed: `None` when tmux
/// there told its panes and `still_there` holds of the read; else the one
/// line (unreadable, no tmux, panes not known, or no longer there), and
/// nothing is to run.
async fn remote_recheck(
    machine: &impl RemoteMachine,
    host: &str,
    still_there: impl FnOnce(&RemotePanelRead) -> bool,
) -> Option<AgentEndAnswer> {
    let (read, tmux) = match machine.read().await {
        Ok(read) => read,
        Err(failure) => return Some(remote_notice(host, &failure)),
    };
    if tmux.tmux_missing {
        return Some(notice(REMOTE_TMUX_NOT_INSTALLED_MESSAGE));
    }
    if tmux.panes.is_none() {
        return Some(clean_notice(&remote_panes_not_read_message(host)));
    }
    (!still_there(&read)).then(|| notice(AGENT_PANE_NOT_FOUND_MESSAGE))
}

/// 契約3〜7 on a machine: carry `plan` out on `machine` (the host `host`),
/// one at a time per target across the windows ([`remote_end_target`] in
/// `targets`; while it is being ended, nothing is done and the answer is
/// [`END_SESSION_IN_PROGRESS`]; freed once it answered). A refusal answers its
/// line and an id of another shape `Nothing`, both touching nothing. Only the
/// fixed commands run there ([`remote_claude_rm_command`],
/// [`remote_kill_pane_command`]). A plan that closes a pane reads the machine
/// again right before (ステージ1 の判断 12 and the check of the row's process
/// on a machine): unreadable, no tmux, panes not known, or the row's process
/// (the `claude attach` of the id) no longer under that pane → one line and
/// nothing runs. A background session is removed before its pane is closed;
/// when `claude rm` refuses, the pane stays. Every line is one line.
pub async fn run_remote_end_plan_once(
    machine: &impl RemoteMachine,
    host: &str,
    plan: &RemoteEndPlan,
    targets: &EndingTargets,
) -> AgentEndAnswer {
    if let RemoteEndPlan::RemoveBackground { id } | RemoteEndPlan::RemoveBackgroundThenClosePane { id, .. } = plan {
        if !is_claude_attach_id(id) {
            return AgentEndAnswer::Nothing;
        }
    }
    let _guard = match remote_end_target(host, plan) {
        Some(target) => match targets.begin(&target) {
            Some(guard) => Some(guard),
            None => return notice(END_SESSION_IN_PROGRESS),
        },
        None => None,
    };
    match plan {
        RemoteEndPlan::ClosePane { pid, pane_pid } => {
            if let Some(answer) = remote_recheck(machine, host, |read| read.agent_pane_pid(*pid) == Some(*pane_pid)).await {
                return answer;
            }
            remote_close_pane(machine, host, *pane_pid, false).await
        }
        RemoteEndPlan::RemoveBackground { id } => remote_claude_rm(machine, host, id).await.unwrap_or(AgentEndAnswer::Ended),
        RemoteEndPlan::RemoveBackgroundThenClosePane { id, pane_pid } => {
            let attached = |read: &RemotePanelRead| {
                read.rows.iter().any(|row| {
                    matches!(&row.origin, Origin::TmuxBackground { background_id, pane_pid: p, client: PaneClient::Attach, .. }
                        if background_id == id && p == pane_pid)
                })
            };
            if let Some(answer) = remote_recheck(machine, host, attached).await {
                return answer;
            }
            match remote_claude_rm(machine, host, id).await {
                Some(answer) => answer,
                None => remote_close_pane(machine, host, *pane_pid, true).await,
            }
        }
        RemoteEndPlan::Refuse { text } => AgentEndAnswer::Notice { text: text.clone() },
    }
}

/// 契約1 (h): the windows that may end a row's session — the Agents window
/// and the document windows (their Agents panel).
pub fn end_session_allowed(label: &str) -> bool {
    is_agents_window(label) || terminal_allowed(label)
}
