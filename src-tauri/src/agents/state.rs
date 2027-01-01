//! The app-wide table behind the Agents window (requirements.md #94 契約3〜11)
//! and the one thread that runs `claude agents --json`.
//!
//! [`AgentsState`] keeps, in memory only: what each document window reported
//! about its terminals (OSC 7501), the last agents list, what has been seen,
//! and the usage the relay sent. Every change is sent to every window as one
//! [`AgentsSnapshot`] (`AGENTS_SNAPSHOT_EVENT`): the windows never ask
//! `claude` themselves.

use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::fs::uri::Uri;

use super::attached::{attach_background_clients, background_pane_pids, read_pane_titles, BackgroundClientsInput};
use super::claude_cli::{
    find_in_path, is_executable_file, login_shell_path, parse_agents_json,
    run_agents_json_with_path, with_install_dirs, AgentsFailure, BackgroundState, ClaudeSession,
    SessionStatus, CLAUDE_EXECUTABLE,
};
use super::poll::{poll_decision, should_search_again, shown_for_polling, PollContext, PollDecision};
use super::process::{all_pids, cwd_of, facts_of, pid_alive, tty_of, ProcessFacts, TerminalShell};
use super::program_status::{prune_transient_records, root_record, ProgramStatusRecord, RecordState};
use super::subagents::{attach_subagents, claude_projects_dir, RealFs, SubagentReader};
use super::subagents_remote::attach_remote_subagents;
use super::remote::{facts_from_ps, remote_phase_of, remote_rows_with_facts, RemoteFailure, RemoteRead, RemoteRowsInput};
use super::table::{
    all_machines_of, apply_failure, attach_roots, attach_tmux_sessions, display, merge_rows, sort_rows,
    waiting_count_of_machines, AgentRow, AgentsSnapshot, MergeInput, RemoteMachine, RowStatus, TerminalRecords,
};
use super::usage::{sanitize, AgentStatusReport, UsageState};
use super::{
    now_ms, AGENTS_COMMAND_TIMEOUT, AGENTS_SNAPSHOT_EVENT, AGENTS_WINDOW_LABEL, POLL_INTERVAL_HIDDEN,
};
use crate::agent_panel::codex::{codex_rows, merge_codex_rows, relayed_since_start, CodexRowsInput};
use crate::agent_panel::{
    attach_codex_relays, local_rows, process_started_ms, read_relayed, seen_background_keys, tmux_server_of,
    ClaudeAttachState, RelayTarget,
};
use crate::agent_windows::{attach_windows, window_root_place, SshRootCache, WindowGroup, WindowRootPlace};
use crate::commands::agent_windows::window_groups_now;
use crate::commands::AppState;
use crate::git_root::{read_git_entry, root_of_cwd_skipping_claude_home, RootCache};
use crate::window::for_root::WindowRoot;
use crate::terminal::session::TerminalManager;
use crate::terminal::{account_shell, resolve_login_shell};
use crate::tmux::{TmuxClient, TmuxPaneTitle, TmuxState};

/// The most records one terminal may report (the protocol's own limit).
const MAX_RECORDS: usize = 256;
/// The first run waits this long after the app starts.
const FIRST_RUN_DELAY: Duration = Duration::from_secs(1);
/// After `claude agents --json`, how long the poller still waits for the
/// tmux panes read alongside it (Issue #963). Past it the list goes out with
/// the names it has; the read stores its answer when it ends.
const TMUX_READ_WAIT: Duration = Duration::from_millis(200);
/// The folder (in the app's cache) where the relays of the tmux panes write
/// (requirements.md #102 周回0 の 2).
const TMUX_RELAY_DIR_NAME: &str = "agents-tmux-relay";

/// Where `claude` is.
#[derive(Default)]
enum ClaudeLookup {
    #[default]
    Unsearched,
    Found { program: PathBuf, path_env: String },
    NotFound,
}

/// What is remembered about one remote host's sessions between runs (the
/// same as This Mac's, per host).
#[derive(Default)]
struct RemoteTracking {
    /// The host's `$HOME` as its last good read said (requirements.md #125
    /// 契約2 の 2: the root of New Window on that machine).
    home: Option<String>,
    previous: HashMap<String, (Option<SessionStatus>, Option<BackgroundState>)>,
    unread: HashSet<String>,
    changed: HashMap<String, (RowStatus, u64)>,
    /// The rows of the last read: key → the session they stand for.
    last_rows: HashMap<String, String>,
}

#[derive(Default)]
struct Inner {
    terminals: BTreeMap<u32, TerminalRecords>,
    usage: UsageState,
    sessions: Vec<ClaudeSession>,
    failure: Option<AgentsFailure>,
    /// The `PATH` searched for `claude` (契約11's message names it).
    searched: String,
    updated_at_ms: Option<u64>,
    lookup: ClaudeLookup,
    /// The last `status` / `state` of each session (by [`session_ident`]).
    previous: HashMap<String, (Option<SessionStatus>, Option<BackgroundState>)>,
    /// Sessions whose finished work has not been seen.
    unread: HashSet<String>,
    /// Each row's state and since when.
    changed: HashMap<String, (RowStatus, u64)>,
    /// The terminal session each document window shows (None = not a terminal).
    shown_terminal: HashMap<String, Option<u32>>,
    /// The rows of the last snapshot: key → the session they stand for.
    last_rows: HashMap<String, String>,
    just_shown: bool,
    wake_pending: bool,
    in_flight: bool,
    /// The remote machines, in the order of `agents.remoteHosts` (契約15).
    remotes: Vec<RemoteMachine>,
    remote_tracking: HashMap<String, RemoteTracking>,
    /// Issue #963: this Mac's tmux panes (pane pid → session name) of the
    /// last read of the default server; empty without tmux or a server.
    tmux_panes: HashMap<i32, String>,
    /// requirements.md #109 契約2: the same panes' session names and titles
    /// (pane pid → both), of the same read; `None` while unknown (before the
    /// first read, without tmux, after a failed read: code-review 指摘1).
    tmux_pane_titles: Option<HashMap<i32, TmuxPaneTitle>>,
    /// A read of the tmux panes is running (never two at once).
    tmux_in_flight: bool,
    /// 契約16: this Mac's roots by cwd (the same cwd is not walked again
    /// while a row has it).
    root_cache: RootCache,
    /// requirements.md #124 契約1: the document windows and the groups they
    /// go in (set by [`windows_changed`]).
    window_groups: Vec<WindowGroup>,
    /// Which read of the windows `window_groups` was decided from: a slower
    /// read that began earlier does not overwrite a newer one.
    window_groups_read: u64,
    /// requirements.md #122 契約2: the reader of the sessions' subagents,
    /// kept so an unchanged `meta.json` is not read again (made at the first
    /// snapshot).
    subagents: Option<SubagentReader<RealFs>>,
    /// requirements.md #102 契約3 の 2: the document windows that show the
    /// Agents panel.
    panel_windows: HashSet<String>,
    /// requirements.md #134 契約8: the window in front has tabs of this Mac's
    /// tmux ([`crate::background_tabs`]).
    tabs_shown: bool,
    /// requirements.md #134 契約1: this Mac's panes attached to a background
    /// session, as of the last list; `None` while unknown (the panes or the
    /// agents list were not read, or their last read failed).
    background_panes: Option<HashSet<i32>>,
    /// requirements.md #102 周回0 の 2: the Codex in tmux of the last list,
    /// whose panes the next read of tmux attaches the relay to.
    relay_targets: Vec<RelayTarget>,
    /// ...and, from that read, tty → the file its pane's relay writes.
    relay_files: HashMap<String, PathBuf>,
    /// A relayed `done` seen in the Agents window: row key (`pid:<pid>`) →
    /// when that state began (the state stays seen until the relay writes
    /// again).
    relayed_done_seen: HashMap<String, u64>,
    /// The list last sent to the windows (requirements.md #102: the panels
    /// take their range of it instead of making a list of their own).
    last_published: Option<Arc<AgentsSnapshot>>,
    /// How many reads of the agents list have ended (read or failed), and
    /// whether `claude` was not found: what
    /// [`AgentsState::sessions_after_first_read`] waits for.
    reads_ended: u64,
}

/// Remember busy → idle (and a background session's working → done) as
/// finished and not yet seen; working again clears it (契約5). Shared by
/// This Mac and the remotes.
fn track_completions(
    previous: &mut HashMap<String, (Option<SessionStatus>, Option<BackgroundState>)>,
    unread: &mut HashSet<String>,
    sessions: &[ClaudeSession],
) {
    let mut next = HashMap::new();
    for session in sessions {
        let ident = session_ident(session);
        let (old_status, old_state) = previous.get(&ident).cloned().unwrap_or((None, None));
        let finished = super::table::completion_from_transition(old_status.as_ref(), session.status.as_ref())
            || (old_state == Some(BackgroundState::Working) && session.state == Some(BackgroundState::Done));
        let working_again = matches!(session.status, Some(SessionStatus::Busy) | Some(SessionStatus::Waiting))
            || matches!(session.state, Some(BackgroundState::Working) | Some(BackgroundState::Blocked));
        if finished {
            unread.insert(ident.clone());
        } else if working_again {
            unread.remove(&ident);
        }
        next.insert(ident, (session.status.clone(), session.state.clone()));
    }
    unread.retain(|ident| next.contains_key(ident));
    *previous = next;
}

/// The managed state of the Agents window (`.manage(AgentsState::default())`).
#[derive(Default)]
pub struct AgentsState {
    inner: Mutex<Inner>,
    /// requirements.md #124 契約1 の 4: the git repositories of the ssh
    /// windows' roots, read once per root over Vellis's own connection.
    /// Held only to look up or take in a result: the reads over ssh are
    /// done outside it.
    ssh_roots: tokio::sync::Mutex<SshRootCache>,
    /// Counts the reads of the windows (see `Inner::window_groups_read`).
    window_reads: AtomicU64,
    wake: Condvar,
    /// Told when a read of the agents list ends (or `claude` is not found).
    read_ended: Condvar,
}

/// The identity of a session across runs of `claude agents --json`.
fn session_ident(session: &ClaudeSession) -> String {
    if let Some(sid) = &session.session_id {
        return sid.clone();
    }
    if let Some(pid) = session.pid {
        return format!("pid:{pid}");
    }
    session.id.as_ref().map(|id| format!("bg:{id}")).unwrap_or_default()
}

/// The same identity read back from a row.
fn row_ident(row: &AgentRow) -> String {
    if let Some(sid) = &row.session_id {
        return sid.clone();
    }
    if let Some(pid) = row.pid {
        return format!("pid:{pid}");
    }
    row.key.clone()
}

/// The home the rows' `~` stands for (the one [`AgentsState::snapshot`] uses).
pub(crate) fn home_string() -> String {
    std::env::var("HOME")
        .ok()
        .filter(|h| !h.is_empty())
        .or_else(|| dirs::home_dir().map(|h| h.to_string_lossy().into_owned()))
        .unwrap_or_default()
}

/// requirements.md #122 契約1: the reader of the subagents, in the folder
/// [`claude_projects_dir`] names (`CLAUDE_CONFIG_DIR` is followed).
fn new_subagent_reader(home: &str) -> SubagentReader<RealFs> {
    let config_dir = std::env::var_os("CLAUDE_CONFIG_DIR");
    SubagentReader::new(RealFs, claude_projects_dir(Path::new(home), config_dir.as_deref()))
}

fn clip(text: &str) -> String {
    super::table::shorten_msg(&super::table::sanitize_untrusted_text(text), 200)
}

impl AgentsState {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A document window reported the records of its terminal `session_id`
    /// (契約3). `seen_now`: that terminal's tab is shown in a window in front.
    pub fn report_records(
        &self,
        session_id: u32,
        label: &str,
        tab_title: &str,
        root_name: &str,
        mut records: Vec<ProgramStatusRecord>,
        seen_now: bool,
    ) {
        records.truncate(MAX_RECORDS);
        let mut inner = self.lock();
        let root_of = |records: &[ProgramStatusRecord]| {
            root_record(records).map(|r| (r.state.clone(), r.changed_at_ms))
        };
        let new_root = root_of(&records);
        let read = match inner.terminals.get(&session_id) {
            Some(previous) if previous.read && root_of(&previous.records) == new_root => true,
            _ => seen_now,
        };
        inner.terminals.insert(
            session_id,
            TerminalRecords {
                session_id,
                label: label.to_string(),
                tab_title: clip(tab_title),
                root_name: clip(root_name),
                records,
                read,
            },
        );
    }

    /// Whether the window `label` shows the tab of terminal `session_id`.
    pub fn shows_terminal(&self, label: &str, session_id: u32) -> bool {
        self.lock().shown_terminal.get(label).copied().flatten() == Some(session_id)
    }

    /// The window `label` shows the terminal `session_id` (or no terminal);
    /// when the window is in front, what that terminal finished is seen
    /// (契約5).
    pub fn terminal_shown(&self, label: &str, session_id: Option<u32>, focused: bool) {
        let mut inner = self.lock();
        inner.shown_terminal.insert(label.to_string(), session_id);
        if let (Some(id), true) = (session_id, focused) {
            Self::mark_terminal_read(&mut inner, id);
        }
    }

    /// code-review 2 の 1: (window label, terminal id) of each window whose
    /// shown tab is a terminal (the last `terminal_shown` it told), by label.
    pub fn shown_terminals(&self) -> Vec<(String, u32)> {
        let inner = self.lock();
        let mut shown: Vec<(String, u32)> = inner
            .shown_terminal
            .iter()
            .filter_map(|(label, id)| id.map(|id| (label.clone(), id)))
            .collect();
        shown.sort();
        shown
    }

    fn mark_terminal_read(inner: &mut Inner, session_id: u32) {
        if let Some(terminal) = inner.terminals.get_mut(&session_id) {
            terminal.read = true;
        }
        if let Some(ident) = inner.last_rows.get(&format!("terminal:{session_id}")).cloned() {
            inner.unread.remove(&ident);
        }
    }

    /// The row `key` was selected in the Agents window: what it finished is
    /// seen (契約5, the rows outside Vellis' own terminals).
    pub fn mark_read(&self, key: &str) {
        let mut inner = self.lock();
        if key.starts_with("remote:") {
            Self::mark_remote_read(&mut inner, key);
            return;
        }
        if let Some(id) = key.strip_prefix("terminal:").and_then(|n| n.parse::<u32>().ok()) {
            Self::mark_terminal_read(&mut inner, id);
            return;
        }
        if let Some(ident) = inner.last_rows.get(key).cloned() {
            inner.unread.remove(&ident);
        }
        // A Codex row in tmux (`pid:<pid>`): its relayed `done` is seen
        // (requirements.md #102 契約5 の 1).
        if !key.starts_with("pid:") {
            return;
        }
        if let Some((RowStatus::Done, since)) = inner.changed.get(key).cloned() {
            inner.relayed_done_seen.insert(key.to_string(), since);
        }
    }

    /// requirements.md #102 契約3 の 2: whether the document window `label`
    /// shows its Agents panel. Other windows are not counted.
    pub fn set_panel_shown(&self, label: &str, shown: bool) {
        if !crate::terminal::terminal_allowed(label) {
            return;
        }
        let mut inner = self.lock();
        if shown {
            inner.panel_windows.insert(label.to_string());
        } else {
            inner.panel_windows.remove(label);
        }
    }

    /// Whether any document window shows its Agents panel.
    pub fn panel_shown(&self) -> bool {
        !self.lock().panel_windows.is_empty()
    }

    /// requirements.md #134: whether the window `label` shows its panel.
    pub fn panel_shown_in(&self, label: &str) -> bool {
        self.lock().panel_windows.contains(label)
    }

    /// requirements.md #134 契約8: whether the window in front has tabs of
    /// this Mac's tmux: the list is then read as often as for a shown panel.
    pub fn set_tabs_shown(&self, shown: bool) {
        self.lock().tabs_shown = shown;
    }

    pub fn tabs_shown(&self) -> bool {
        self.lock().tabs_shown
    }

    /// requirements.md #134 契約1: this Mac's panes attached to a background
    /// session, as of the last list; `None` while unknown.
    pub fn background_panes(&self) -> Option<HashSet<i32>> {
        self.lock().background_panes.clone()
    }

    /// Forget the panels of the windows that are gone.
    fn retain_panel_windows(&self, alive: impl Fn(&str) -> bool) {
        self.lock().panel_windows.retain(|label| alive(label));
    }

    /// A remote row was selected (契約15: the same as the rows outside
    /// Vellis): what it finished is seen, at once in the list too.
    fn mark_remote_read(inner: &mut Inner, key: &str) {
        let inner = &mut *inner;
        for tracking in inner.remote_tracking.values_mut() {
            if let Some(ident) = tracking.last_rows.get(key) {
                tracking.unread.remove(ident);
            }
        }
        for machine in &mut inner.remotes {
            if let Some(row) = machine.rows.iter_mut().find(|row| row.key == key) {
                if row.status == RowStatus::Done {
                    row.status = RowStatus::Idle;
                    row.display = display(&row.status);
                }
            }
        }
    }

    /// The hosts of `agents.remoteHosts` (契約15 (s1)(s4)): the list follows
    /// their order; a new host starts as Connecting, a host kept keeps what
    /// it showed, a host taken away is forgotten.
    pub fn set_remote_hosts(&self, hosts: &[String]) {
        let mut inner = self.lock();
        let inner = &mut *inner;
        let mut kept: Vec<RemoteMachine> = Vec::with_capacity(hosts.len());
        for host in hosts {
            match inner.remotes.iter().position(|m| &m.host == host) {
                Some(at) => kept.push(inner.remotes[at].clone()),
                None => kept.push(RemoteMachine::new(host)),
            }
        }
        inner.remotes = kept;
        inner.remote_tracking.retain(|host, _| hosts.contains(host));
    }

    /// One run on a remote host ended (契約15): its rows, or its failure
    /// (the last good rows stay, faded). A host no longer in the list is
    /// ignored.
    pub fn apply_remote_result(&self, host: &str, result: Result<RemoteRead, RemoteFailure>) {
        let mut inner = self.lock();
        let inner = &mut *inner;
        let Some(machine) = inner.remotes.iter_mut().find(|m| m.host == host) else {
            return;
        };
        let read = match result {
            Ok(read) => read,
            Err(failure) => {
                machine.apply_failure(remote_phase_of(host, &failure));
                return;
            }
        };
        let now = now_ms();
        let tracking = inner.remote_tracking.entry(host.to_string()).or_default();
        tracking.home = read.home.clone();
        track_completions(&mut tracking.previous, &mut tracking.unread, &read.sessions);
        let unread = &tracking.unread;
        let completed_unread = |s: &ClaudeSession| unread.contains(&session_ident(s));
        let facts = facts_from_ps(&read.ps);
        let mut rows = remote_rows_with_facts(
            &RemoteRowsInput {
                host,
                sessions: &read.sessions,
                ps: &read.ps,
                completed_unread: &completed_unread,
                home: read.home.as_deref(),
                now_ms: now,
            },
            &facts,
        );
        // requirements.md #122 contract 10: the subagents of the run's own
        // report (never this Mac's files), before the state's time is
        // matched (contract 7 may make an idle row working).
        attach_remote_subagents(&mut rows, &read.subagents, now);
        // A row keeps the time its state began.
        for row in rows.iter_mut() {
            if let Some((status, since)) = tracking.changed.get(&row.key) {
                if *status == row.status {
                    row.changed_at_ms = *since;
                }
            }
        }
        sort_rows(&mut rows);
        // Issue #963: the names of the host's tmux sessions, through ps' parents.
        let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
        attach_tmux_sessions(&mut rows, &parent_of, &read.tmux_panes);
        // 契約16: the roots of the run's own report (never this Mac's files),
        // kept with the rows so the faded rows keep them.
        attach_roots(&mut rows, read.home.as_deref(), &mut |cwd: &str| read.root_of(Some(cwd)));
        tracking.changed = rows.iter().map(|r| (r.key.clone(), (r.status.clone(), r.changed_at_ms))).collect();
        tracking.last_rows = rows.iter().map(|r| (r.key.clone(), row_ident(r))).collect();
        machine.apply_rows(rows, now);
    }

    /// The relay sent a status line report (契約8): checked, then kept in
    /// memory.
    pub fn receive_usage(&self, report: AgentStatusReport) {
        self.lock().usage.receive(sanitize(report), now_ms());
    }

    /// `f` over what the relay has told so far, under the lock (requirements.md
    /// #104: the source of the all-models bar; nothing is copied).
    pub fn with_usage<R>(&self, f: impl FnOnce(&UsageState) -> R) -> R {
        f(&self.lock().usage)
    }

    /// requirements.md #102 契約7 の 3・契約8 の 5: the sessions of the last
    /// agents list read; `None` when no list has been read yet.
    pub fn sessions(&self) -> Option<Vec<ClaudeSession>> {
        let inner = self.lock();
        inner.updated_at_ms.map(|_| inner.sessions.clone())
    }

    /// requirements.md #102 契約8 の 5・契約11 の 4 (reviewer 1): the sessions
    /// of the last agents list; when none has been read yet, the poller is
    /// woken and this waits (on the calling thread) until its first read
    /// ends or `timeout` passes. `None` when no list could be read — the read
    /// failed, `claude` is not found, or the time ran out.
    pub fn sessions_after_first_read(&self, timeout: Duration) -> Option<Vec<ClaudeSession>> {
        if let Some(sessions) = self.sessions() {
            return Some(sessions);
        }
        self.wake(false);
        let deadline = Instant::now() + timeout;
        let mut inner = self.lock();
        let ended_before = inner.reads_ended;
        while inner.updated_at_ms.is_none()
            && inner.reads_ended == ended_before
            && !matches!(inner.lookup, ClaudeLookup::NotFound)
        {
            let Some(left) = deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()) else {
                break;
            };
            inner = self
                .read_ended
                .wait_timeout(inner, left)
                .map(|(guard, _)| guard)
                .unwrap_or_else(|poisoned| poisoned.into_inner().0);
        }
        inner.updated_at_ms.map(|_| inner.sessions.clone())
    }

    /// A read of the agents list ended (or `claude` is not found): wake
    /// whoever waits for the first one.
    fn note_read_ended(&self, inner: &mut Inner) {
        inner.reads_ended += 1;
        self.read_ended.notify_all();
    }

    /// requirements.md #102 契約8 の 2・契約10: where `claude` is (the way of
    /// 契約11: the login shell's `PATH`), looked for now if it never was, and
    /// that `PATH`. Runs the login shell the first time: call it off the async
    /// runtime's threads.
    pub fn claude_lookup(&self) -> (Option<PathBuf>, String) {
        self.ensure_claude(false);
        let inner = self.lock();
        let program = match &inner.lookup {
            ClaudeLookup::Found { program, .. } => Some(program.clone()),
            _ => None,
        };
        (program, inner.searched.clone())
    }

    /// requirements.md #102: the list last sent to the windows; `None` before
    /// the first one.
    pub fn last_published(&self) -> Option<Arc<AgentsSnapshot>> {
        self.lock().last_published.clone()
    }

    /// Wake the poller now; `just_shown` = the Agents window was shown.
    pub fn wake(&self, just_shown: bool) {
        let mut inner = self.lock();
        inner.wake_pending = true;
        inner.just_shown |= just_shown;
        self.wake.notify_all();
    }

    fn wait(&self, interval: Duration) {
        let inner = self.lock();
        let (mut inner, _) = self
            .wake
            .wait_timeout_while(inner, interval, |inner| !inner.wake_pending)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        inner.wake_pending = false;
    }

    /// A new agents list (契約3・5): remember busy → idle as finished.
    fn apply_sessions(&self, sessions: Vec<ClaudeSession>) {
        let mut inner = self.lock();
        let inner = &mut *inner;
        track_completions(&mut inner.previous, &mut inner.unread, &sessions);
        inner.sessions = sessions;
        inner.failure = None;
        inner.updated_at_ms = Some(now_ms());
        self.note_read_ended(inner);
    }

    fn apply_failure(&self, failure: AgentsFailure) {
        let mut inner = self.lock();
        if failure == AgentsFailure::NotFound {
            inner.lookup = ClaudeLookup::NotFound;
        }
        inner.failure = Some(failure);
        self.note_read_ended(&mut inner);
    }

    /// Look for `claude` when it has not been looked for, or when it was not
    /// found and the Agents window has just been shown (契約11).
    fn ensure_claude(&self, just_shown: bool) {
        let search = {
            let inner = self.lock();
            match inner.lookup {
                ClaudeLookup::Unsearched => true,
                ClaudeLookup::NotFound => should_search_again(true, just_shown),
                ClaudeLookup::Found { .. } => false,
            }
        };
        if !search {
            return;
        }
        let shell_path = login_shell_path()
            .or_else(|| std::env::var("PATH").ok())
            .unwrap_or_default();
        // The native installer's place too, for a `PATH` set up only where
        // the shell above does not read it (#932).
        let home = std::env::var_os("HOME").filter(|h| !h.is_empty()).map(PathBuf::from);
        let path_env = with_install_dirs(&shell_path, home.as_deref());
        let found = find_in_path(&path_env, CLAUDE_EXECUTABLE, &is_executable_file);
        let mut inner = self.lock();
        inner.searched = path_env.clone();
        match found {
            Some(program) => {
                inner.lookup = ClaudeLookup::Found { program, path_env };
                if inner.failure == Some(AgentsFailure::NotFound) {
                    inner.failure = None;
                }
            }
            None => {
                inner.lookup = ClaudeLookup::NotFound;
                inner.failure = Some(AgentsFailure::NotFound);
                // No list will be read: nobody waits for one.
                self.note_read_ended(&mut inner);
            }
        }
    }

    /// The list as it stands, for every window.
    pub fn snapshot(&self, terminals: &TerminalManager) -> AgentsSnapshot {
        let shells: Vec<TerminalShell> = terminals.shells();
        let now = now_ms();
        let home = home_string();
        let mut inner = self.lock();
        // The lifetime of 契約3: a closed terminal's records go; a terminal
        // whose shell is in front again loses its working / blocked records.
        let ids: Vec<u32> = inner.terminals.keys().copied().collect();
        for id in ids {
            match terminals.busy_of(id) {
                None => {
                    inner.terminals.remove(&id);
                }
                Some(false) => {
                    if let Some(t) = inner.terminals.get_mut(&id) {
                        prune_transient_records(&mut t.records);
                    }
                }
                Some(true) => {}
            }
        }
        let terminal_list: Vec<TerminalRecords> = inner.terminals.values().cloned().collect();
        let unread = inner.unread.clone();
        let completed_unread = |s: &ClaudeSession| unread.contains(&session_ident(s));
        // One look at each process per list: the walks up the parents share
        // their ancestors, and the Claude app supplement looks at every pid.
        let facts_cache: RefCell<HashMap<i32, Option<ProcessFacts>>> = RefCell::new(HashMap::new());
        let cached_facts = |pid: i32| -> Option<ProcessFacts> {
            if let Some(known) = facts_cache.borrow().get(&pid) {
                return known.clone();
            }
            let facts = facts_of(pid);
            facts_cache.borrow_mut().insert(pid, facts.clone());
            facts
        };
        let pids = all_pids();
        let rows = merge_rows(&MergeInput {
            sessions: &inner.sessions,
            terminals: &terminal_list,
            shells: &shells,
            completed_unread: &completed_unread,
            facts_of: &cached_facts,
            alive: &pid_alive,
            tty_of: &tty_of,
            cwd_of: &cwd_of,
            pids: &pids,
            home: &home,
            now_ms: now,
        });
        // requirements.md #102 契約5: the Codex rows (the Agents window shows
        // them too), before the names, the roots and the machines.
        let relay_files = inner.relay_files.clone();
        let done_seen = &inner.relayed_done_seen;
        // A relayed `done` seen in the Agents window (mark_read) is idle
        // until the relay writes again.
        // A file older than the process was written for the Codex before it
        // in the pane (code-review 3): not read.
        let relayed_of = |pid: i32| {
            let record = tty_of(pid).and_then(|tty| relay_files.get(&tty)).and_then(|file| read_relayed(file))?;
            let mut record = relayed_since_start(record, process_started_ms(pid))?;
            if record.state == RecordState::Done && done_seen.get(&format!("pid:{pid}")) == Some(&record.changed_at_ms) {
                record.state = RecordState::Idle;
            }
            Some(record)
        };
        let codex = codex_rows(&CodexRowsInput {
            pids: &pids,
            facts_of: &cached_facts,
            tty_of: &tty_of,
            cwd_of: &cwd_of,
            alive: &pid_alive,
            shells: &shells,
            terminals: &terminal_list,
            relayed_of: &relayed_of,
            home: &home,
            now_ms: now,
        });
        inner.relayed_done_seen.retain(|key, _| codex.iter().any(|c| &c.key == key));
        let mut relay_targets = Vec::new();
        for row in &codex {
            if let (super::table::Origin::Tmux { tty: Some(tty), .. }, Some(pid)) = (&row.origin, row.pid) {
                if let Some(server_pid) = tmux_server_of(pid, &cached_facts) {
                    relay_targets.push(RelayTarget { tty: tty.clone(), server_pid, codex_pid: pid });
                }
            }
        }
        inner.relay_targets = relay_targets;
        // A live Codex in a tab takes the place of a Claude row made of that
        // tab's records only (code-review 2).
        let mut rows = merge_codex_rows(rows, codex);
        // Issue #963: a tmux row gets the name of its session (the pane up
        // its parents), from the last read of this Mac's tmux.
        let parent_of = |pid: i32| cached_facts(pid).map(|f| f.parent);
        attach_tmux_sessions(&mut rows, &parent_of, &inner.tmux_panes);
        // requirements.md #109 契約1〜3: a background session attached from a
        // tmux pane is that pane's row; a `claude agents` pane whose session
        // cannot be told is an `agent view` row; the rest are outside tmux.
        // This Mac's rows only, before the roots (an `agent view` gets one).
        let clients = BackgroundClientsInput {
            sessions: &inner.sessions,
            pids: &pids,
            facts_of: &cached_facts,
            tty_of: &tty_of,
            cwd_of: &cwd_of,
            panes: inner.tmux_pane_titles.as_ref(),
            home: &home,
            now_ms: now,
        };
        // requirements.md #134: for the tabs. After a failed read the sessions
        // are the ones read before: which panes are attached is not known.
        let list_read = inner.failure.is_none() && inner.updated_at_ms.is_some();
        let background_panes = if list_read { background_pane_pids(&clients) } else { None };
        let mut rows = attach_background_clients(rows, &clients);
        inner.background_panes = background_panes;
        // requirements.md #122 契約1〜7: each Claude Code row's subagents
        // (from their `meta.json`; only the sessions of the rows are read),
        // and the parent working while one runs. Before the groups, which
        // sort and sum by that state.
        {
            let reader = inner.subagents.get_or_insert_with(|| new_subagent_reader(&home));
            attach_subagents(&mut rows, &mut |sid: &str| reader.scan_at(sid, now), now);
            let sessions: HashSet<&str> = rows.iter().filter_map(|r| r.session_id.as_deref()).collect();
            reader.retain_sessions(|sid| sessions.contains(sid));
        }
        // 契約16: each row's root, from the .git files up its cwd (only
        // `<dir>/.git` is looked at), remembered by cwd. A cwd in the home's
        // Claude Code folder is its own root: nothing there is read (契約12).
        {
            let cache = &mut inner.root_cache;
            let mut asked: HashSet<String> = HashSet::new();
            attach_roots(&mut rows, Some(home.as_str()), &mut |cwd: &str| {
                asked.insert(cwd.to_string());
                root_of_cwd_skipping_claude_home(cwd, Some(home.as_str()), cache, &read_git_entry)
            });
            // A cwd no row has any more is walked again when it comes back.
            cache.retain(|cwd| asked.contains(cwd));
        }
        // A row placed "now" by merge_rows keeps the time its state began.
        let mut changed = HashMap::new();
        let mut last_rows = HashMap::new();
        for row in rows.iter_mut() {
            if row.changed_at_ms == now {
                if let Some((status, since)) = inner.changed.get(&row.key) {
                    if *status == row.status {
                        row.changed_at_ms = *since;
                    }
                }
            }
            row.usage = row
                .session_id
                .as_ref()
                .and_then(|sid| inner.usage.by_session.get(sid).cloned());
            changed.insert(row.key.clone(), (row.status.clone(), row.changed_at_ms));
            last_rows.insert(row.key.clone(), row_ident(row));
        }
        inner.changed = changed;
        inner.last_rows = last_rows;
        // The groups sort their own rows, after the times above are set:
        // This Mac first, then the remote machines (契約15 (s4)).
        let mut machines = all_machines_of(rows, &inner.remotes);
        // requirements.md #124 契約1: the roots of the document windows.
        attach_windows(&mut machines, &inner.window_groups, Some(home.as_str()));
        // 契約10・契約15 (s8): every machine's waiting rows, not the faded ones.
        let waiting = waiting_count_of_machines(&machines);
        let mut snapshot = AgentsSnapshot {
            machines,
            waiting_count: waiting,
            usage: inner.usage.clone(),
            failure: None,
            stale: false,
            updated_at_ms: inner.updated_at_ms,
            generated_at_ms: now,
        };
        if let Some(failure) = &inner.failure {
            apply_failure(&mut snapshot, failure, &inner.searched);
        }
        snapshot
    }
}

fn login_shell() -> String {
    resolve_login_shell(account_shell().as_deref(), std::env::var("SHELL").ok().as_deref())
}

/// This Mac's tmux panes (Issue #963): the default server's, through the
/// tmux the tmux panel found (要件95): pane pid → session name, and
/// (requirements.md #109 契約2) pane pid → session name and title. No tmux,
/// no server or a failure → no names; the titles are unknown (`None`)
/// without tmux or on a failure, and none without a server.
fn read_tmux_panes<R: Runtime>(app: &AppHandle<R>) -> (HashMap<i32, String>, Option<HashMap<i32, TmuxPaneTitle>>) {
    let client = local_tmux_client(app);
    let sessions = client.as_ref().and_then(|client| client.list_pane_sessions().ok()).unwrap_or_default();
    (sessions, read_pane_titles(client.as_ref()))
}

/// The default server of this Mac, through the tmux the tmux panel found
/// (要件95); `None` without tmux.
pub(crate) fn local_tmux_client<R: Runtime>(app: &AppHandle<R>) -> Option<TmuxClient> {
    let path = app.try_state::<TmuxState>()?.tmux_path(login_shell)?;
    Some(TmuxClient::new(path, None))
}

/// requirements.md #102 周回0 の 2: attach the relay to the panes of the
/// Codex in tmux (`targets`), through the tmux the tmux panel found and
/// the default server; tty → the file each relay writes.
fn attach_relays<R: Runtime>(app: &AppHandle<R>, targets: &[RelayTarget]) -> HashMap<String, PathBuf> {
    if targets.is_empty() {
        return HashMap::new();
    }
    let Some(client) = local_tmux_client(app) else {
        return HashMap::new();
    };
    let (Ok(cache), Ok(exe)) = (app.path().app_cache_dir(), std::env::current_exe()) else {
        return HashMap::new();
    };
    attach_codex_relays(&client, targets, &cache.join(TMUX_RELAY_DIR_NAME), &exe)
}

/// Start reading this Mac's tmux panes on a thread of its own, so a slow
/// tmux never holds up the list; the read stores its answer itself. `None`
/// when a read is still running. The receiver hears when it has ended.
fn start_tmux_read(app: &AppHandle, state: &AgentsState) -> Option<mpsc::Receiver<()>> {
    let targets = {
        let mut inner = state.lock();
        if inner.tmux_in_flight {
            return None;
        }
        inner.tmux_in_flight = true;
        inner.relay_targets.clone()
    };
    let (done, heard) = mpsc::channel();
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new().name("agents-tmux".into()).spawn(move || {
        let state = thread_app.try_state::<AgentsState>();
        // The names go in first: the list waits for this thread only so long
        // (TMUX_READ_WAIT), and the relays may take longer.
        let (panes, titles) = read_tmux_panes(&thread_app);
        if let Some(state) = &state {
            let mut inner = state.lock();
            inner.tmux_panes = panes;
            inner.tmux_pane_titles = titles;
        }
        let relay_files = attach_relays(&thread_app, &targets);
        if let Some(state) = &state {
            let mut inner = state.lock();
            inner.relay_files = relay_files;
            inner.tmux_in_flight = false;
        }
        let _ = done.send(());
    });
    match spawned {
        Ok(_) => Some(heard),
        Err(e) => {
            tracing::warn!("agents: cannot read tmux: {}", e);
            state.lock().tmux_in_flight = false;
            None
        }
    }
}

/// code-review 2 の 1: a background session that finished while its
/// `claude-attach` tab is shown in a window in front is seen — its
/// Background row (in the last list sent) is marked read before the new list
/// goes out. The tab's switch and the window's focus are handled by
/// `agents_terminal_shown`; this covers what ends while it is looked at.
fn mark_shown_attach_rows_read<R: Runtime>(app: &AppHandle<R>, state: &AgentsState) {
    let shown = state.shown_terminals();
    if shown.is_empty() {
        return;
    }
    let Some(attached) = app.try_state::<ClaudeAttachState>() else {
        return;
    };
    let Some(snapshot) = state.last_published() else {
        return;
    };
    let rows = local_rows(&snapshot);
    let sessions = state.sessions().unwrap_or_default();
    let focused = |label: &str| app.get_window(label).is_some_and(|w| w.is_focused().unwrap_or(false));
    let attach_of = |label: &str, id: u32| attached.session_of(label, id);
    for key in seen_background_keys(&shown, &focused, &attach_of, &rows, &sessions) {
        state.mark_read(&key);
    }
}

/// Send the list as it stands to every window.
pub fn publish<R: Runtime>(app: &AppHandle<R>) {
    let (Some(state), Some(terminals)) =
        (app.try_state::<AgentsState>(), app.try_state::<TerminalManager>())
    else {
        return;
    };
    let snapshot = Arc::new(state.snapshot(&terminals));
    // Stored first: a panel that reads agent_panel_list on the event gets
    // this list, not the one before (code-review 4).
    state.lock().last_published = Some(snapshot.clone());
    if let Err(e) = app.emit(AGENTS_SNAPSHOT_EVENT, snapshot.as_ref()) {
        tracing::warn!("agents: failed to send the list: {}", e);
    }
}

/// requirements.md #124 契約1 の 7: a document window opened, closed or
/// switched its root — the window groups are decided again and the list goes
/// out now, not at the next read. Without the states (tests, early start) it
/// does nothing.
pub fn windows_changed(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { refresh_window_groups(&app).await });
}

impl AgentsState {
    /// 要件125: keep `home` as the home of `host` (a host in Machines only).
    /// `None` keeps the home already known.
    pub fn apply_remote_home(&self, host: &str, home: Option<String>) {
        let Some(home) = home else {
            return;
        };
        let mut inner = self.lock();
        let inner = &mut *inner;
        if !inner.remotes.iter().any(|m| m.host == host) {
            return;
        }
        inner.remote_tracking.entry(host.to_string()).or_default().home = Some(home);
    }

    /// The remote machines of the list now and their homes (requirements.md
    /// #125 契約3 の 2): the hosts of Machines, then the ssh hosts that are
    /// headings of their own for their windows (requirements.md #124), by
    /// `known_machines`. A home not read yet is `None`.
    pub fn remote_machines_with_home(&self) -> Vec<(String, Option<String>)> {
        let inner = self.lock();
        let registered: Vec<(String, Option<String>)> = inner
            .remotes
            .iter()
            .map(|m| (m.host.clone(), inner.remote_tracking.get(&m.host).and_then(|t| t.home.clone())))
            .collect();
        crate::agent_windows::known_machines(&registered, &inner.window_groups)
    }

    /// What has been read of the ssh windows' roots.
    pub(crate) async fn ssh_roots_known(&self) -> SshRootCache {
        self.ssh_roots.lock().await.clone()
    }
}

/// The ssh windows' (host, root) among `windows`.
fn ssh_window_roots(windows: &[WindowRoot]) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for window in windows.iter().filter(|w| crate::terminal::terminal_allowed(&w.label)) {
        if let Some(WindowRootPlace::Ssh { authority, path }) = window.root.as_deref().and_then(window_root_place) {
            if !out.iter().any(|(a, p)| *a == authority && *p == path) {
                out.push((authority, path));
            }
        }
    }
    out
}

/// Read the windows as they are now, decide their groups and keep them
/// unless a read that began later was kept first. The windows read.
async fn keep_window_groups(app_state: &AppState, agents: &AgentsState) -> Vec<WindowRoot> {
    // Numbered under the manager's lock: the numbers follow the reads.
    let (windows, read) = {
        let manager = app_state.window_manager.lock().await;
        (manager.window_roots(), agents.window_reads.fetch_add(1, Ordering::SeqCst) + 1)
    };
    match window_groups_now(windows.clone(), agents).await {
        Ok(groups) => {
            let mut inner = agents.lock();
            if read > inner.window_groups_read {
                inner.window_groups = groups;
                inner.window_groups_read = read;
            }
        }
        Err(e) => tracing::warn!("agents: {}", e),
    }
    windows
}

async fn refresh_window_groups(app: &AppHandle) {
    let (Some(app_state), Some(agents)) = (app.try_state::<AppState>(), app.try_state::<AgentsState>()) else {
        return;
    };
    let windows = keep_window_groups(&app_state, &agents).await;
    publish(app);
    // The ssh roots not read yet: read over the window's connection, then
    // the list goes out again. The shared cache is locked only to look up
    // and to take the results in, not while reading over ssh.
    let wanted = ssh_window_roots(&windows);
    let missing: Vec<(String, String)> = {
        let mut cache = agents.ssh_roots.lock().await;
        cache.retain(|authority, path| wanted.iter().any(|(a, p)| a == authority && p == path));
        wanted.into_iter().filter(|(authority, path)| cache.known(authority, path).is_none()).collect()
    };
    let mut read = SshRootCache::new();
    let mut read_any = false;
    for (authority, path) in &missing {
        let Ok(uri) = Uri::parse(&format!("ssh://{authority}{path}")) else { continue };
        let Ok(provider) = app_state.fs_registry.resolve(&uri) else { continue };
        read_any |= read.resolve(provider.as_ref(), authority, path).await.is_some();
    }
    if read_any {
        agents.ssh_roots.lock().await.merge(read);
        keep_window_groups(&app_state, &agents).await;
        publish(app);
    }
}

/// requirements.md #116 判断の記録 13: Rename Session… changed a tmux
/// session's name — read the agents list again now (the rows' names come from
/// it), not at the next interval. Without the Agents state (tests, early
/// start) it does nothing.
pub fn wake_agents_poller(app: &AppHandle) {
    if let Some(state) = app.try_state::<AgentsState>() {
        state.wake(false);
    }
}

/// requirements.md #113 契約3・判断 17: `claude agents --json` run and read
/// now, for Rename Session…'s follow (not the list read before: its idle may
/// be stale, and its names may lag a rename just made). `claude` is found the
/// way the poller finds it. `None` when it is not found, does not run or
/// cannot be read. Blocks: call it off the async runtime's threads.
pub fn read_claude_sessions_now(app: &AppHandle) -> Option<Vec<ClaudeSession>> {
    let state = app.try_state::<AgentsState>()?;
    state.ensure_claude(false);
    let (program, path_env) = match &state.lock().lookup {
        ClaudeLookup::Found { program, path_env } => (program.clone(), path_env.clone()),
        _ => return None,
    };
    run_agents_json_list(&program, &path_env)
        .map_err(|e| tracing::warn!("agents: could not read the list for a rename: {:?}", e))
        .ok()
}

/// `claude agents --json` run once (`program` with `path_env` as its `PATH`)
/// and read: the one place it is run (the poller and
/// [`read_claude_sessions_now`]).
fn run_agents_json_list(program: &Path, path_env: &str) -> Result<Vec<ClaudeSession>, AgentsFailure> {
    run_agents_json_with_path(program, AGENTS_COMMAND_TIMEOUT, Some(path_env))
        .and_then(|out| parse_agents_json(&out).map_err(AgentsFailure::Unreadable))
}

/// Start the one thread that runs `claude agents --json` (契約3・10・11):
/// every 2 s while the Agents window (or a panel, or tabs of this Mac's tmux in
/// the window in front: requirements.md #134) is shown, every 5 s otherwise,
/// never two at once, not at all without a document window or a `claude`.
pub fn start_poller(app: AppHandle) {
    let spawned = std::thread::Builder::new()
        .name("agents-poller".into())
        .spawn(move || poll_loop(app));
    if let Err(e) = spawned {
        tracing::warn!("agents: cannot start the poller: {}", e);
    }
}

fn poll_loop(app: AppHandle) {
    let Some(state) = app.try_state::<AgentsState>() else {
        return;
    };
    state.wait(FIRST_RUN_DELAY);
    let mut stopped_published = false;
    loop {
        let just_shown = std::mem::take(&mut state.lock().just_shown);
        state.ensure_claude(just_shown);
        let shown = app
            .get_window(AGENTS_WINDOW_LABEL)
            .is_some_and(|w| w.is_visible().unwrap_or(false));
        let windows = app.windows();
        let document_windows = windows
            .keys()
            .filter(|label| crate::terminal::terminal_allowed(label))
            .count();
        state.retain_panel_windows(|label| windows.contains_key(label));
        let (claude, in_flight) = {
            let inner = state.lock();
            let claude = match &inner.lookup {
                ClaudeLookup::Found { program, path_env } => Some((program.clone(), path_env.clone())),
                _ => None,
            };
            (claude, inner.in_flight)
        };
        let ctx = PollContext {
            agents_window_shown: shown_for_polling(shown, state.panel_shown() || state.tabs_shown()),
            document_windows,
            claude_found: claude.is_some(),
            in_flight,
        };
        match poll_decision(&ctx) {
            PollDecision::Run { interval } => {
                let Some((program, path_env)) = claude else {
                    state.wait(interval);
                    continue;
                };
                state.lock().in_flight = true;
                let tmux_read = start_tmux_read(&app, &state);
                let result = run_agents_json_list(&program, &path_env);
                state.lock().in_flight = false;
                if let Some(heard) = tmux_read {
                    let _ = heard.recv_timeout(TMUX_READ_WAIT);
                }
                match result {
                    Ok(sessions) => state.apply_sessions(sessions),
                    Err(failure) => state.apply_failure(failure),
                }
                mark_shown_attach_rows_read(&app, &state);
                publish(&app);
                stopped_published = false;
                state.wait(interval);
            }
            PollDecision::Wait { interval } => state.wait(interval),
            PollDecision::Stop => {
                if !stopped_published {
                    publish(&app);
                    stopped_published = true;
                }
                state.wait(POLL_INTERVAL_HIDDEN);
            }
        }
    }
}
