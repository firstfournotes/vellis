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
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use super::claude_cli::{
    find_in_path, is_executable_file, login_shell_path, parse_agents_json,
    run_agents_json_with_path, with_install_dirs, AgentsFailure, BackgroundState, ClaudeSession,
    SessionStatus, CLAUDE_EXECUTABLE,
};
use super::poll::{poll_decision, should_search_again, PollContext, PollDecision};
use super::process::{all_pids, cwd_of, facts_of, pid_alive, tty_of, ProcessFacts, TerminalShell};
use super::program_status::{prune_transient_records, root_record, ProgramStatusRecord};
use super::remote::{facts_from_ps, remote_phase_of, remote_rows_with_facts, RemoteFailure, RemoteRead, RemoteRowsInput};
use super::table::{
    all_machines_of, apply_failure, attach_roots, attach_tmux_sessions, display, merge_rows, sort_rows,
    waiting_count_of_machines, AgentRow, AgentsSnapshot, MergeInput, RemoteMachine, RowStatus, TerminalRecords,
};
use super::usage::{sanitize, AgentStatusReport, UsageState};
use super::{
    now_ms, AGENTS_COMMAND_TIMEOUT, AGENTS_SNAPSHOT_EVENT, AGENTS_WINDOW_LABEL, POLL_INTERVAL_HIDDEN,
};
use crate::git_root::{read_git_entry, root_of_cwd_skipping_claude_home, RootCache};
use crate::terminal::session::TerminalManager;
use crate::terminal::{account_shell, resolve_login_shell};
use crate::tmux::{TmuxClient, TmuxState};

/// The most records one terminal may report (the protocol's own limit).
const MAX_RECORDS: usize = 256;
/// The first run waits this long after the app starts.
const FIRST_RUN_DELAY: Duration = Duration::from_secs(1);
/// After `claude agents --json`, how long the poller still waits for the
/// tmux panes read alongside it (Issue #963). Past it the list goes out with
/// the names it has; the read stores its answer when it ends.
const TMUX_READ_WAIT: Duration = Duration::from_millis(200);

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
    /// A read of the tmux panes is running (never two at once).
    tmux_in_flight: bool,
    /// 契約16: this Mac's roots by cwd (the same cwd is not walked again
    /// while a row has it).
    root_cache: RootCache,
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
    wake: Condvar,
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

fn home_string() -> String {
    std::env::var("HOME")
        .ok()
        .filter(|h| !h.is_empty())
        .or_else(|| dirs::home_dir().map(|h| h.to_string_lossy().into_owned()))
        .unwrap_or_default()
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
    }

    fn apply_failure(&self, failure: AgentsFailure) {
        let mut inner = self.lock();
        if failure == AgentsFailure::NotFound {
            inner.lookup = ClaudeLookup::NotFound;
        }
        inner.failure = Some(failure);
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
        let mut rows = merge_rows(&MergeInput {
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
        // Issue #963: a tmux row gets the name of its session (the pane up
        // its parents), from the last read of this Mac's tmux.
        let parent_of = |pid: i32| cached_facts(pid).map(|f| f.parent);
        attach_tmux_sessions(&mut rows, &parent_of, &inner.tmux_panes);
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
        let machines = all_machines_of(rows, &inner.remotes);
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
/// tmux the tmux panel found (要件95). No tmux, no server or a failure → no
/// names.
fn read_tmux_panes<R: Runtime>(app: &AppHandle<R>) -> HashMap<i32, String> {
    let Some(tmux) = app.try_state::<TmuxState>() else {
        return HashMap::new();
    };
    let Some(path) = tmux.tmux_path(login_shell) else {
        return HashMap::new();
    };
    TmuxClient::new(path, None).list_pane_sessions().unwrap_or_default()
}

/// Start reading this Mac's tmux panes on a thread of its own, so a slow
/// tmux never holds up the list; the read stores its answer itself. `None`
/// when a read is still running. The receiver hears when it has ended.
fn start_tmux_read(app: &AppHandle, state: &AgentsState) -> Option<mpsc::Receiver<()>> {
    {
        let mut inner = state.lock();
        if inner.tmux_in_flight {
            return None;
        }
        inner.tmux_in_flight = true;
    }
    let (done, heard) = mpsc::channel();
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new().name("agents-tmux".into()).spawn(move || {
        let panes = read_tmux_panes(&thread_app);
        if let Some(state) = thread_app.try_state::<AgentsState>() {
            let mut inner = state.lock();
            inner.tmux_panes = panes;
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

/// Send the list as it stands to every window.
pub fn publish<R: Runtime>(app: &AppHandle<R>) {
    let (Some(state), Some(terminals)) =
        (app.try_state::<AgentsState>(), app.try_state::<TerminalManager>())
    else {
        return;
    };
    let snapshot = state.snapshot(&terminals);
    if let Err(e) = app.emit(AGENTS_SNAPSHOT_EVENT, &snapshot) {
        tracing::warn!("agents: failed to send the list: {}", e);
    }
}

/// Start the one thread that runs `claude agents --json` (契約3・10・11):
/// every 2 s while the Agents window is shown, every 5 s while it is hidden,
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
        let document_windows = app
            .windows()
            .keys()
            .filter(|label| crate::terminal::terminal_allowed(label))
            .count();
        let (claude, in_flight) = {
            let inner = state.lock();
            let claude = match &inner.lookup {
                ClaudeLookup::Found { program, path_env } => Some((program.clone(), path_env.clone())),
                _ => None,
            };
            (claude, inner.in_flight)
        };
        let ctx = PollContext {
            agents_window_shown: shown,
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
                let result = run_agents_json_with_path(&program, AGENTS_COMMAND_TIMEOUT, Some(&path_env))
                    .and_then(|out| parse_agents_json(&out).map_err(AgentsFailure::Unreadable));
                state.lock().in_flight = false;
                if let Some(heard) = tmux_read {
                    let _ = heard.recv_timeout(TMUX_READ_WAIT);
                }
                match result {
                    Ok(sessions) => state.apply_sessions(sessions),
                    Err(failure) => state.apply_failure(failure),
                }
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
