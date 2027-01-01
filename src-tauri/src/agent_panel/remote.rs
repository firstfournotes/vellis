//! The Agents panel of an ssh root's window (requirements.md #108 ステージ2,
//! 契約11〜16・12b): the agents of the root's SSH machine under the root.
//!
//! The machine is read the way of 要件94 段階2 (its one fixed command
//! `REMOTE_COMMAND`, over the connection the Agents window's pollers share),
//! but on its own: what the panel read is kept here per host
//! ([`RemotePanelReads`]), apart from the Agents window's list (契約15). A
//! press looks the row up in that read again while it is fresh (at most
//! [`REMOTE_PANEL_READ_FRESH_MS`] old); an old read or a key that is not there
//! is read once more (a window the Agents window opened has not read yet,
//! 契約12b).
//!
//! - [`remote_panel_read`]: one run's output → the host's rows (要件94's rows,
//!   their tmux sessions through ps' parents, their roots), its agents list,
//!   the parents, the tmux panes, the home, the `claude` found and the
//!   worktree of each row that runs in one (Issue #1022)
//! - [`remote_panel_rows_and_worktrees`] / [`remote_root_display`]: the
//!   panel's range (契約11 = [`remote_panel_rows`], widened by Issue #1022 to
//!   the repository's worktrees outside it, the way of 要件106 契約1) and the
//!   root written as the rows' cwd are
//! - [`remote_agent_pane_pid`] / [`remote_open_plan`]: what a press opens
//!   (契約12)
//! - [`remote_select_pane_command`] / [`parse_remote_pane_selection`]: the
//!   fixed command that selects the agent's window and pane on the machine,
//!   and its run read as selected, no such pane, or not known
//! - [`remote_claude_attach_args`] / [`remote_attach_key`]: the
//!   `claude-attach` tab of a background session there (契約12 (j))
//! - requirements.md #109 ステージ2 (契約8): the rows read are tied to the
//!   machine's tmux panes the way of ステージ1 (in [`remote_panel_read`]); a
//!   background session not attached from any pane is attached inside a new
//!   session of the machine's tmux ([`remote_background_attach_name`],
//!   [`remote_background_attach_command`], [`RemoteBackgroundAttaches`])
//!
//! Everything here decides from values; the commands that run it are in
//! `commands/agent_panel.rs`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::future::Future;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use super::{
    background_session_tmux_name, cannot_show_message, claude_attach_check, is_claude_attach_id, lock_ignoring_poison,
    AgentPanelOpen, AGENT_PANE_NOT_FOUND_MESSAGE, BACKGROUND_ATTACH_GRACE,
};
use crate::agents::attached::{attach_background_clients_keyed, background_pane_pids, BackgroundClientsInput};
use crate::agents::claude_cli::{first_nonempty_line, ClaudeSession};
use crate::agents::process::ProcessFacts;
use crate::agents::remote::{
    clean, facts_from_ps, login_path_prelude, mark_value, parse_remote_output, remote_pid_key, remote_rows_with_facts,
    tmux_watchdog, RemoteFailure, RemotePane, RemoteRead, RemoteRowsInput,
};
use crate::agents::table::{
    attach_roots, attach_tmux_sessions, background_session_of, expand_home, pane_up_the_parents, shorten_home, sort_rows, AgentRow,
    Origin,
};
use crate::git_root::resolve_worktree;
use crate::terminal::shell_quote;
use crate::tmux::remote::{
    find_remote_tmux, is_absolute_path, is_safe_host, new_session_command_typing, parse_remote_tmux_run,
    remote_folder_not_found_message, remote_kill_session_command, remote_path_within, remote_root_folder_name, remote_root_path,
    remote_tmux_failure_message, remote_tmux_run_session, ssh_args_to_safe_host, RemoteTmuxRun, REMOTE_TMUX_MARK_DONE, REMOTE_TMUX_MARK_PATH,
    REMOTE_TMUX_MARK_TIMED_OUT, REMOTE_TMUX_NOT_INSTALLED_MESSAGE,
};
use crate::tmux::{default_tmux_session_name, is_tmux_pane_id, TmuxPaneTitle};

// ---------------------------------------------------------------------------
// One read of the machine (契約11・15)
// ---------------------------------------------------------------------------

/// What one run of `REMOTE_COMMAND` gave the panel of an ssh root's window.
#[derive(Clone, Debug, PartialEq)]
pub struct RemotePanelRead {
    /// Every row of the machine (要件94's rows: cwd written with `~`, keys
    /// `remote:<host>:…`), with the tmux session of each tmux row.
    pub rows: Vec<AgentRow>,
    /// `claude agents --json` as listed (the ids `claude attach` is given).
    pub sessions: Vec<ClaudeSession>,
    /// pid → its parent, from `ps`.
    pub parents: HashMap<i32, i32>,
    /// The panes of the machine's tmux: pane pid → session name.
    pub tmux_panes: HashMap<i32, String>,
    /// The machine's `$HOME`.
    pub home: Option<String>,
    /// The `claude` found on the machine (an absolute path when found on an
    /// absolute folder of its `PATH`).
    pub claude: String,
    /// The `PATH` the run searched for `claude` and ran it with
    /// (`__VELLIS_SEARCHED__`), for the `claude-attach` tab (sshd runs a
    /// remote command with its default `PATH`, where an npm `claude`'s
    /// `node` may not be). `None` when it is not usable
    /// ([`usable_remote_path`]).
    pub path: Option<String>,
    /// Issue #1022 (要件106 契約2 の 1 on a remote): row key → the folder of
    /// the worktree that row runs in (written the way its cwd is: `~/…` when
    /// the cwd starts with `~`, else absolute), for every row of the machine
    /// that runs in one (one inside its repository too), from the run's own
    /// report of `.git` (契約16).
    pub worktrees: BTreeMap<String, String>,
}

/// The longest `PATH` (bytes) put before `claude` on a remote.
pub const REMOTE_ATTACH_PATH_MAX_BYTES: usize = 4096;

/// A remote's `PATH` that may be put before `claude`: not empty, no control
/// character (`char::is_control`), at most [`REMOTE_ATTACH_PATH_MAX_BYTES`].
fn usable_remote_path(path: &str) -> bool {
    !path.is_empty() && path.len() <= REMOTE_ATTACH_PATH_MAX_BYTES && !path.chars().any(char::is_control)
}

/// One run's output → what the panel keeps of it. The output is untrusted:
/// 要件94's reader throws the whole run away when anything is wrong.
pub fn remote_panel_read(host: &str, stdout: &str, now_ms: u64) -> Result<RemotePanelRead, RemoteFailure> {
    remote_panel_read_with_panes(host, stdout, now_ms).map(|(read, _)| read)
}

/// What one run tells of the machine's tmux, for a press that decides by it
/// (requirements.md #109 ステージ2): not kept with the read.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RemoteTmuxFacts {
    /// The panes ([`RemoteRead::panes`]); `None` when they are not known.
    pub panes: Option<HashMap<i32, RemotePane>>,
    /// The machine has no tmux ([`RemoteRead::tmux_missing`]).
    pub tmux_missing: bool,
}

/// [`remote_panel_read`] and what the run tells of the machine's tmux
/// ([`RemoteTmuxFacts`]; code-review 1 回目の指摘6, 仕上げの 4 回目の見直し (1)).
pub fn remote_panel_read_with_panes(
    host: &str,
    stdout: &str,
    now_ms: u64,
) -> Result<(RemotePanelRead, RemoteTmuxFacts), RemoteFailure> {
    let mut read = parse_remote_output(stdout)?;
    let facts = facts_from_ps(&read.ps);
    // The panel keeps no "done, not yet seen" of its own (that is the Agents window's).
    let no_unread = |_: &ClaudeSession| false;
    let mut rows = remote_rows_with_facts(
        &RemoteRowsInput {
            host,
            sessions: &read.sessions,
            ps: &read.ps,
            completed_unread: &no_unread,
            home: read.home.as_deref(),
            now_ms,
        },
        &facts,
    );
    let parents: HashMap<i32, i32> = facts.iter().map(|(pid, f)| (*pid, f.parent)).collect();
    let parent_of = |pid: i32| parents.get(&pid).copied();
    attach_tmux_sessions(&mut rows, &parent_of, &read.tmux_panes);
    // requirements.md #109 ステージ2 (契約8): the background sessions tied to
    // the panes they are attached from, before the roots (an `agent view`
    // row gets one).
    let mut rows = tie_background_clients(host, rows, &read, &facts, now_ms);
    // Issue #1022: the roots and the worktrees of the run's own report (契約16;
    // never this Mac's files), the same roots the Agents window gives its rows.
    let home = read.home.as_deref();
    attach_roots(&mut rows, home, &mut |cwd: &str| read.root_of(Some(cwd)));
    let worktrees = rows
        .iter()
        .filter_map(|row| {
            let cwd = row.cwd.as_deref().filter(|c| !c.is_empty())?;
            let absolute = expand_home(cwd, home);
            let git_at = read.reported_git_at(&absolute)?;
            let dir = resolve_worktree(Some(&absolute), &git_at)?.dir;
            let dir = match home {
                Some(home) if cwd.starts_with('~') => shorten_home(&dir, home),
                _ => dir,
            };
            Some((row.key.clone(), dir))
        })
        .collect();
    let tmux = RemoteTmuxFacts { panes: read.panes.take(), tmux_missing: read.tmux_missing };
    let panel = RemotePanelRead {
        rows,
        sessions: read.sessions,
        parents,
        tmux_panes: read.tmux_panes,
        home: read.home,
        claude: read.claude,
        path: Some(read.searched).filter(|p| usable_remote_path(p)),
        worktrees,
    };
    Ok((panel, tmux))
}

/// requirements.md #109 ステージ2 (契約8): 契約1〜3 on the rows of a machine —
/// ステージ1's [`attach_background_clients_keyed`] over the run's own `ps`
/// and tmux panes (no tty on a remote; an `agent view` row's folder is its
/// pane's, keyed `remote:<host>:pid:<client's pid>`). While the panes are
/// unknown ([`RemoteRead::panes`] is `None`) the rows are left as they are.
fn tie_background_clients(
    host: &str,
    rows: Vec<AgentRow>,
    read: &RemoteRead,
    facts: &HashMap<i32, ProcessFacts>,
    now_ms: u64,
) -> Vec<AgentRow> {
    if read.panes.is_none() {
        return rows;
    }
    let mut rows =
        with_background_clients(read, facts, now_ms, |input| attach_background_clients_keyed(rows, input, &|pid| remote_pid_key(host, pid)));
    sort_rows(&mut rows);
    rows
}

/// requirements.md #134 契約1: the panes of a machine's tmux attached to a
/// background session, from one run's output (the same run as
/// [`remote_panel_read`]); `None` when the run does not know the panes.
pub fn remote_background_panes(stdout: &str) -> Result<Option<HashSet<i32>>, RemoteFailure> {
    let read = parse_remote_output(stdout)?;
    // The time is only for the rows.
    Ok(with_background_clients(&read, &facts_from_ps(&read.ps), 0, background_pane_pids))
}

/// `f` over the run's own `ps`, agents list and tmux panes, as
/// [`BackgroundClientsInput`].
fn with_background_clients<T>(
    read: &RemoteRead,
    facts: &HashMap<i32, ProcessFacts>,
    now_ms: u64,
    f: impl FnOnce(&BackgroundClientsInput<'_>) -> T,
) -> T {
    let titles: Option<HashMap<i32, TmuxPaneTitle>> = read.panes.as_ref().map(|panes| {
        let title = |pane: &RemotePane| TmuxPaneTitle { session_name: pane.session_name.clone(), title: pane.title.clone() };
        panes.iter().map(|(pid, pane)| (*pid, title(pane))).collect()
    });
    let pids: Vec<i32> = read.ps.iter().map(|entry| entry.pid).collect();
    let facts_of = |pid: i32| facts.get(&pid).cloned();
    let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
    let no_tty = |_: i32| None;
    let pane_folder = |pid: i32| {
        let panes = read.panes.as_ref()?;
        pane_up_the_parents(pid, &parent_of, panes).map(|(_, pane)| pane.current_path.clone()).filter(|path| !path.is_empty())
    };
    f(&BackgroundClientsInput {
        sessions: &read.sessions,
        pids: &pids,
        facts_of: &facts_of,
        tty_of: &no_tty,
        cwd_of: &pane_folder,
        panes: titles.as_ref(),
        // No home: the folder as it is (as the machine's other rows).
        home: read.home.as_deref().unwrap_or_default(),
        now_ms,
    })
}

/// How long a kept read is used for a press or an attach without reading
/// the machine again (= the page's `TMUX_REMOTE_REFRESH_INTERVAL_MS`, the
/// panel's refresh interval).
pub const REMOTE_PANEL_READ_FRESH_MS: u64 = 5_000;

/// Whether a read made at `read_at_ms` may still be used at `now_ms`: at most
/// [`REMOTE_PANEL_READ_FRESH_MS`] old. A read dated after now (the clock went
/// back) is not.
pub fn remote_read_fresh(read_at_ms: u64, now_ms: u64) -> bool {
    read_at_ms <= now_ms && now_ms - read_at_ms <= REMOTE_PANEL_READ_FRESH_MS
}

/// What is kept of one host.
#[derive(Default)]
struct HostReads {
    /// The number of the read begun last that has kept or forgotten (0: none).
    settled: u64,
    /// The last read kept and when it was made.
    kept: Option<(Arc<RemotePanelRead>, u64)>,
    /// requirements.md #134: the panes attached to a background session in
    /// that read; `None` when it does not know them.
    background_panes: Option<HashSet<i32>>,
}

/// The last read of each host by the Agents panels (契約15: apart from the
/// Agents window's list and its pollers). Reads are numbered in the order
/// they began: a read that began earlier and ends later neither overwrites
/// nor forgets what a later one kept.
#[derive(Default)]
pub struct RemotePanelReads {
    hosts: Mutex<HashMap<String, HostReads>>,
    next: AtomicU64,
}

impl RemotePanelReads {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, HostReads>> {
        self.hosts.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A read of `host` begins: its number (greater than any given before).
    pub fn begin(&self, _host: &str) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed) + 1
    }

    /// Settle the read `seq` of `host` with `kept`, unless a read of `host`
    /// begun later has already settled.
    fn settle(&self, host: &str, seq: u64, kept: Option<(Arc<RemotePanelRead>, u64)>) {
        let mut hosts = self.lock();
        let entry = hosts.entry(host.to_string()).or_default();
        if seq > entry.settled {
            entry.settled = seq;
            entry.kept = kept;
            entry.background_panes = None;
        }
    }

    /// Keep the read `seq` (made at `read_at_ms`) as the last read of `host`.
    pub fn keep(&self, host: &str, seq: u64, read: Arc<RemotePanelRead>, read_at_ms: u64) {
        self.settle(host, seq, Some((read, read_at_ms)));
    }

    /// requirements.md #134: the panes attached to a background session in the
    /// read `seq` of `host`, kept with it (after [`Self::keep`]); nothing when
    /// that read is not the one kept.
    pub fn keep_background_panes(&self, host: &str, seq: u64, panes: Option<HashSet<i32>>) {
        if let Some(entry) = self.lock().get_mut(host).filter(|entry| entry.settled == seq && entry.kept.is_some()) {
            entry.background_panes = panes;
        }
    }

    /// requirements.md #134: the panes attached to a background session in the
    /// kept read of `host`, and when it was made; `None` without a read or
    /// when it does not know them.
    pub fn background_panes(&self, host: &str) -> Option<(HashSet<i32>, u64)> {
        let hosts = self.lock();
        let entry = hosts.get(host)?;
        let (_, read_at_ms) = entry.kept.as_ref()?;
        Some((entry.background_panes.clone()?, *read_at_ms))
    }

    /// The read `seq` of `host` failed: no row of it may be pressed (契約8・14).
    pub fn forget(&self, host: &str, seq: u64) {
        self.settle(host, seq, None);
    }

    /// The kept read of `host` if it may still be used at `now_ms`
    /// ([`remote_read_fresh`]); none or too old → None (read again).
    pub fn fresh(&self, host: &str, now_ms: u64) -> Option<Arc<RemotePanelRead>> {
        match &self.lock().get(host)?.kept {
            Some((read, read_at_ms)) if remote_read_fresh(*read_at_ms, now_ms) => Some(read.clone()),
            _ => None,
        }
    }

    /// requirements.md #111 C-1: the kept read of `host`, however old (a
    /// failed read forgets it), for showing what runs in its tmux sessions.
    /// Never for a press (that takes [`Self::fresh`]).
    pub fn last(&self, host: &str) -> Option<Arc<RemotePanelRead>> {
        self.lock().get(host)?.kept.as_ref().map(|(read, _)| read.clone())
    }
}

// ---------------------------------------------------------------------------
// The range (契約11)
// ---------------------------------------------------------------------------

/// 契約11: the rows whose cwd (written with `~` for `home`) is the root or
/// under it, in the order they came, unchanged. Both are compared component
/// by component as written (`/a/notes-other` is not under `/a/notes`); the
/// root may be written from the remote's home (`~`, `~/…`, `/~`, `/~/…`). A
/// row without a cwd, with a cwd that does not become absolute, or with `..`
/// in it is left out; a root with `..` holds nothing.
pub fn remote_panel_rows(rows: &[AgentRow], root_path: &str, home: Option<&str>) -> Vec<AgentRow> {
    let Some(root) = absolute_remote_root(root_path, home) else {
        return Vec::new();
    };
    let root = Path::new(&root);
    rows.iter().filter(|row| cwd_in_remote_root(row, root, home)).cloned().collect()
}

/// The window's root made absolute with `home` (`~`, `~/…`, `/~`, `/~/…`);
/// `None` when it does not become absolute.
fn absolute_remote_root(root_path: &str, home: Option<&str>) -> Option<String> {
    remote_root_path(root_path, home).filter(|root| root.starts_with('/'))
}

/// Whether the row's cwd (written with `~` for `home`) is `root` or under it:
/// the same "under the root" as the tmux panel of the window (`..` in
/// either: no).
fn cwd_in_remote_root(row: &AgentRow, root: &Path, home: Option<&str>) -> bool {
    row.cwd
        .as_deref()
        .map(|cwd| expand_home(cwd, home))
        .is_some_and(|cwd| cwd.starts_with('/') && remote_path_within(root, Path::new(&cwd)))
}

/// Issue #1022 (要件106 契約1 の 1・2 on a remote): the rows of
/// [`remote_panel_rows`] and the rows whose root (要件94 契約16's, given by
/// [`remote_panel_read`]: for a worktree, the repository it was added to) is
/// the window's root — the same place, compared component by component as
/// written (the `/` at the end does not count; `..` in either, or a root
/// that is not absolute, is never the same) — in the order they came, each
/// once, unchanged. So the window of a repository gets the rows of its
/// worktrees outside it too; any other window (a folder inside it, a
/// worktree's) gets the rows of [`remote_panel_rows`]. Decided from the rows'
/// values only. A row without a root counts by its cwd alone.
pub fn remote_panel_rows_and_worktrees(rows: &[AgentRow], root_path: &str, home: Option<&str>) -> Vec<AgentRow> {
    let Some(root) = absolute_remote_root(root_path, home) else {
        return Vec::new();
    };
    let root = Path::new(&root);
    rows.iter().filter(|row| cwd_in_remote_root(row, root, home) || row_root_is(row, root)).cloned().collect()
}

/// 要件111 (P1): the row `key` of `read` (the read of `host`), looked up in
/// every row of it — not narrowed to a root's range: a child row of a tmux
/// session may run outside the root. A key that is not of `host`
/// (`remote:<host>:…`; another machine's, This Mac's, a path) → `None`. The
/// row comes back unchanged.
pub fn remote_panel_row(read: &RemotePanelRead, host: &str, key: &str) -> Option<AgentRow> {
    let rest = key.strip_prefix("remote:")?.strip_prefix(host)?;
    if !rest.starts_with(':') {
        return None;
    }
    read.rows.iter().find(|row| row.key == key).cloned()
}

/// Whether the row's root is `root` (absolute), compared as written: each
/// within the other (`..` in either, or a root that is not absolute: no).
fn row_root_is(row: &AgentRow, root: &Path) -> bool {
    row.root.as_ref().is_some_and(|row_root| {
        let row_root = Path::new(&row_root.path);
        remote_path_within(root, row_root) && remote_path_within(row_root, root)
    })
}

/// 契約11: the root written the way the rows' cwd are — made absolute with
/// `home`, then `~` / `~/…` for the home and under it (the page compares the
/// words, `agentPanelFolder`); any other root as written. No home: as written.
pub fn remote_root_display(root_path: &str, home: Option<&str>) -> String {
    let absolute = remote_root_path(root_path, home).unwrap_or_else(|| root_path.to_string());
    let trimmed = match absolute.trim_end_matches('/') {
        "" if absolute.starts_with('/') => "/".to_string(),
        rest => rest.to_string(),
    };
    match home {
        Some(home) => shorten_home(&trimmed, home),
        None => trimmed,
    }
}

// ---------------------------------------------------------------------------
// A press (契約12)
// ---------------------------------------------------------------------------

/// 契約12: the pid of the tmux pane `pid` runs in — `pid` itself, else the
/// first of its parents (at most `MAX_WALK_DEPTH` steps; a pid ≤ 1, an unknown
/// parent or a cycle ends the walk) that is a pane of `panes` (pane pid →
/// session name). The same walk as 要件94's `attach_tmux_sessions`.
pub fn remote_agent_pane_pid(pid: i32, parent_of: &dyn Fn(i32) -> Option<i32>, panes: &HashMap<i32, String>) -> Option<i32> {
    pane_up_the_parents(pid, parent_of, panes).map(|(pane_pid, _)| pane_pid)
}

impl RemotePanelRead {
    /// [`remote_agent_pane_pid`] of `pid` in this read (its parents and its
    /// tmux panes).
    pub fn agent_pane_pid(&self, pid: i32) -> Option<i32> {
        remote_agent_pane_pid(pid, &|pid| self.parents.get(&pid).copied(), &self.tmux_panes)
    }

    /// Issue #1143: `plan` ([`remote_open_plan`], made from a row, whose
    /// session name is cleaned for show) with the session of a
    /// [`RemotePanelOpenPlan::TmuxPane`] named as tmux gave it, since the
    /// session is opened by its exact name. A pane not in this read, and any
    /// other plan, is left as it is.
    pub fn with_raw_session(&self, plan: RemotePanelOpenPlan) -> RemotePanelOpenPlan {
        match plan {
            RemotePanelOpenPlan::TmuxPane { session, pane_pid } => {
                RemotePanelOpenPlan::TmuxPane { session: self.raw_session(pane_pid, &session), pane_pid }
            }
            other => other,
        }
    }

    /// Issue #1145: `rows`, in their order, each [`Self::row_with_raw_session`],
    /// to be compared with the names of the machine's sessions. Not for the page.
    pub fn rows_with_raw_sessions(&self) -> Vec<AgentRow> {
        self.rows.iter().map(|row| self.row_with_raw_session(row)).collect()
    }

    /// `row` with the session of its tmux pane named as tmux gave it (a row
    /// has it cleaned for show, or none when nothing is left to show). A row
    /// whose pane is not in this read is left as it is. Not for the page.
    pub fn row_with_raw_session(&self, row: &AgentRow) -> AgentRow {
        let mut row = row.clone();
        match &mut row.origin {
            Origin::Tmux { session, .. } => {
                let parent_of = |pid: i32| self.parents.get(&pid).copied();
                let pane = row.pid.and_then(|pid| pane_up_the_parents(pid, &parent_of, &self.tmux_panes));
                if let Some((_, name)) = pane {
                    *session = Some(name.clone());
                }
            }
            Origin::TmuxBackground { session, pane_pid, .. } => *session = self.raw_session(*pane_pid, session),
            _ => {}
        }
        row
    }

    /// The name tmux gave the session of the pane `pane_pid`; `shown` when
    /// the pane is not in this read.
    fn raw_session(&self, pane_pid: i32, shown: &str) -> String {
        self.tmux_panes.get(&pane_pid).map_or(shown, String::as_str).to_string()
    }
}

/// What a press on a row of an ssh root's panel opens (契約12).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemotePanelOpenPlan {
    /// The machine's tmux session `session`, at the pane whose pid is `pane_pid`.
    TmuxPane { session: String, pane_pid: i32 },
    /// The background session `id` on the machine, not attached from any of
    /// its panes (requirements.md #109 ステージ2: attached inside a new
    /// session of the machine's tmux, unless a `claude-attach` tab has it).
    Attach { id: String, name: String },
    /// Nothing opens; one line says why.
    Notice { text: String },
}

/// 契約12: a tmux row with its session and pane → that pane; without either
/// → the fixed line. requirements.md #109 ステージ2: a background session
/// attached from a pane ([`Origin::TmuxBackground`]) → that pane (its own
/// `pane_pid`: the walk up a background session's parents never reaches a
/// pane). A Background row → the attach of the id the agents list
/// gave (found by pid, else by session id, as on this Mac), `None` when the
/// list has no such background session or the id has another shape. Any
/// other place → the line of the place.
pub fn remote_open_plan(row: &AgentRow, sessions: &[ClaudeSession], pane_pid: Option<i32>) -> Option<RemotePanelOpenPlan> {
    match &row.origin {
        Origin::Tmux { session, .. } => Some(remote_pane_plan(session.as_deref(), pane_pid)),
        Origin::TmuxBackground { session, pane_pid, .. } => Some(remote_pane_plan(Some(session), Some(*pane_pid))),
        Origin::Background { .. } | Origin::BackgroundOutsideTmux { .. } => {
            let id = background_session_of(row, sessions)?.id.clone()?;
            is_claude_attach_id(&id).then(|| RemotePanelOpenPlan::Attach { id, name: row.name.clone() })
        }
        Origin::Vellis { .. } | Origin::App { .. } | Origin::Other { .. } => {
            Some(RemotePanelOpenPlan::Notice { text: cannot_show_message(&row.origin.place_kind().title()) })
        }
    }
}

/// The tmux session `session` at the pane `pane_pid`; either unknown (or an
/// empty name) → the fixed line.
fn remote_pane_plan(session: Option<&str>, pane_pid: Option<i32>) -> RemotePanelOpenPlan {
    match (session.filter(|s| !s.is_empty()), pane_pid) {
        (Some(session), Some(pane_pid)) => RemotePanelOpenPlan::TmuxPane { session: session.to_string(), pane_pid },
        _ => RemotePanelOpenPlan::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
    }
}

/// `<mark> <the pane selected>` (empty: none had that pid).
pub const REMOTE_TMUX_MARK_PANE: &str = "__VELLIS_TMUX_PANE__";

/// The head shared by [`remote_select_pane_command`] and
/// [`remote_kill_pane_command`], after the line that sets `vl_pid`: the login
/// shell's `PATH`, tmux found as 要件98's listing finds it (its mark printed),
/// and under the tmux watchdog `list-panes -a`, whose pane with the pid
/// exactly `vl_pid` (compared as words), once its id is `%` and digits, is
/// left in `vl_pane` (a cut call sets `vl_tcut`). It ends inside
/// `if [ -n "$vl_pane" ]; then`, where each command acts on that pane.
macro_rules! remote_pane_of_pid_head {
    () => {
        concat!(
            r#"vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
            login_path_prelude!(),
            find_remote_tmux!(),
            r#"printf '__VELLIS_TMUX_PATH__ %s\n' "$vl_tmux"
vl_pane=""
vl_tcut=""
if [ -n "$vl_tmux" ]; then
"#,
            tmux_watchdog!("vl_out", "list-panes -a -F '#{pane_pid} #{pane_id}'"),
            r#"  if [ "$vl_ttail" != 0 ]; then
    vl_pane=$(printf '%s\n' "$vl_out" | while read -r vl_a vl_b vl_c; do
      if [ "$vl_a" = "$vl_pid" ]; then
        printf '%s' "$vl_b"
        break
      fi
    done)
  else
    vl_tcut=1
  fi
  case "$vl_pane" in
    %*[!0-9]*|%) vl_pane="" ;;
    %*) ;;
    *) vl_pane="" ;;
  esac
  if [ -n "$vl_pane" ]; then
"#
        )
    };
}

/// The fixed part of [`remote_select_pane_command`], after the line that sets
/// `vl_pid`: tmux is found as 要件98's listing finds it; under the tmux
/// watchdog, `list-panes -a` gives each pane's pid and id, and the pane whose
/// pid is exactly `vl_pid` (compared as words) gets `select-window` and
/// `select-pane`. The pane selected (`%N`, or nothing) is printed.
/// requirements.md #109 ステージ2 (code-review 1 回目の指摘5): when the
/// watchdog cut any of the three, `__VELLIS_TMUX_TIMED_OUT__ <seconds>` is
/// printed too (the pane is then not known: [`parse_remote_pane_selection`]).
const REMOTE_SELECT_PANE_BODY: &str = concat!(
    remote_pane_of_pid_head!(),
    tmux_watchdog!("vl_out", "select-window -t \"$vl_pane\""),
    r#"    if [ "$vl_ttail" = 0 ]; then
      vl_tcut=1
    else
"#,
    tmux_watchdog!("vl_out", "select-pane -t \"$vl_pane\""),
    r#"      [ "$vl_ttail" != 0 ] || vl_tcut=1
    fi
  fi
fi
printf '__VELLIS_TMUX_PANE__ %s\n' "$vl_pane"
[ -z "$vl_tcut" ] || printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
echo __VELLIS_TMUX_DONE__
"#
);

/// 契約12・16: the command that selects, on the window's machine, the window
/// and the pane of the tmux pane whose pid is `pane_pid` (nothing when no pane
/// has it). Only the number goes into it. A pid ≤ 1 → Err. Its output:
/// [`parse_remote_pane_selection`].
pub fn remote_select_pane_command(pane_pid: i32) -> Result<String, String> {
    if pane_pid <= 1 {
        return Err("Not the pid of a tmux pane.".to_string());
    }
    Ok(format!("vl_pid={}\n{REMOTE_SELECT_PANE_BODY}", shell_quote(&pane_pid.to_string())))
}

/// requirements.md #109 ステージ2 (code-review 1 回目の指摘5): what one run of
/// [`remote_select_pane_command`] tells.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RemotePaneSelection {
    /// The pane was selected.
    Selected,
    /// tmux answered, and no pane has that pid (or there is no tmux).
    NoPane,
    /// Not known: the watchdog cut a tmux call, or the output is not whole
    /// (the connection was cut, nothing came).
    NotRead,
}

/// Read one run of [`remote_select_pane_command`]: after the tmux mark
/// (`__VELLIS_TMUX_PATH__`; what comes before is the rc files' output), up to
/// the end mark: the cut-off mark → `NotRead`; the pane mark naming a `%N` →
/// `Selected`, empty → `NoPane`. No tmux mark, no end mark, no pane mark or a
/// pane mark of another shape → `NotRead`.
pub fn parse_remote_pane_selection(stdout: &str) -> RemotePaneSelection {
    match read_pane_run(stdout) {
        Some((_, PaneMark::Named)) => RemotePaneSelection::Selected,
        Some((_, PaneMark::Empty)) => RemotePaneSelection::NoPane,
        Some((_, PaneMark::Unknown)) | None => RemotePaneSelection::NotRead,
    }
}

/// The last pane mark of a run of a pane command (`remote_pane_of_pid_head!`).
#[derive(Clone, Copy)]
enum PaneMark {
    /// It names a `%N`.
    Named,
    /// It is empty: no pane had that pid.
    Empty,
    /// None came, or one of another shape.
    Unknown,
}

/// Read one run of a pane command ([`remote_select_pane_command`],
/// [`remote_kill_pane_command`]): after the tmux mark (what comes before is
/// the rc files' output), up to the end mark. `None` (not known): no tmux
/// mark, the cut-off mark, the mark of a `kill-pane` that failed, or no end
/// mark. Else whether the tmux mark was empty (no tmux), and the last pane
/// mark.
fn read_pane_run(stdout: &str) -> Option<(bool, PaneMark)> {
    let mut lines = stdout.lines().map(str::trim_end).skip_while(|line| mark_value(line, REMOTE_TMUX_MARK_PATH).is_none());
    let tmux = lines.next().and_then(|line| mark_value(line, REMOTE_TMUX_MARK_PATH))?;
    let mut pane = PaneMark::Unknown;
    for line in lines {
        if mark_value(line, REMOTE_TMUX_MARK_TIMED_OUT).is_some() || mark_value(line, REMOTE_TMUX_MARK_NOT_CLOSED).is_some() {
            return None;
        }
        if let Some(value) = mark_value(line, REMOTE_TMUX_MARK_PANE) {
            pane = match value {
                "" => PaneMark::Empty,
                id if is_tmux_pane_id(id) => PaneMark::Named,
                _ => PaneMark::Unknown,
            };
        } else if mark_value(line, REMOTE_TMUX_MARK_DONE).is_some() {
            return Some((tmux.is_empty(), pane));
        }
    }
    None
}

/// The one line when a pane of the machine could not be selected because
/// tmux there did not answer (or the connection failed): nothing is made.
pub fn remote_pane_not_read_message(host: &str) -> String {
    format!("Could not select the tmux pane on {}. Try again.", clean(host, 80))
}

/// 仕上げの 4 回目の見直し (4): the one line when a press on a background
/// session finds that the machine's read did not tell its tmux panes (so
/// whether the session is attached from one is not known): nothing is made.
pub fn remote_panes_not_read_message(host: &str) -> String {
    format!("Could not read the tmux panes on {}. Try again.", clean(host, 80))
}

/// 契約12 (j): the login shell's arguments of the `claude-attach` tab of the
/// background session `id` on `host`: 要件76's [`ssh_shell_args`]
/// (`-l -c "exec ssh -t [-p <port>] '<[user@]host>' '<remote command>'"`),
/// the remote command reading `'<claude>' attach '<id>'` (each word
/// single-quoted for the remote's shell), or `PATH='<path>' '<claude>' attach
/// '<id>'` when `path` (the read's `PATH`) is usable ([`usable_remote_path`];
/// one that is not is left out, not refused). A host that is not
/// `[user@]host[:port]` of plain words or starts with `-`, an id `claude attach` is not given
/// (`is_claude_attach_id`), or a `claude` that is not an absolute path → Err.
pub fn remote_claude_attach_args(
    host: &str,
    claude_path: &str,
    id: &str,
    path: Option<&str>,
) -> Result<Vec<String>, String> {
    // The words of a host name only (letters, digits, `.`, `-`, `_`, the `@`
    // of a user and the `:` of a port): nothing a shell or ssh reads otherwise.
    let plain = host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '@' | ':'));
    if !plain || !is_safe_host(host) {
        return Err("Not a host to connect to.".to_string());
    }
    if !is_claude_attach_id(id) {
        return Err("Not a background session id.".to_string());
    }
    if !is_absolute_path(claude_path) {
        return Err("The claude path on that machine is not an absolute path.".to_string());
    }
    let mut remote_command = format!("{} attach {}", shell_quote(claude_path), shell_quote(id));
    if let Some(path) = path.filter(|p| usable_remote_path(p)) {
        remote_command = format!("PATH={} {remote_command}", shell_quote(path));
    }
    Ok(ssh_args_to_safe_host(host, remote_command))
}

/// 契約12: the key a `claude-attach` tab of a machine's background session is
/// remembered by (`ClaudeAttachState`): the host and the id. Never the shape
/// of an id of this Mac (it holds a line break), so the two never mix.
pub fn remote_attach_key(host: &str, id: &str) -> String {
    format!("{host}\n{id}")
}

// ---------------------------------------------------------------------------
// A background session attached inside the machine's tmux (requirements.md
// #109 ステージ2, 契約8・4)
// ---------------------------------------------------------------------------

/// The name of the session made on the machine's tmux for the background
/// session `id` — as on this Mac (requirements.md #113 契約2・判断 18 and
/// 要件95 契約5 の 1): its `name` in `sessions` with `;` `\` `#` as `-`, cleaned
/// as a new session's name; no name, or none that survives the cleaning →
/// `folder` (the root's folder name). Then numbered past `taken` (`-2`, …).
pub fn remote_background_attach_name(id: &str, sessions: &[ClaudeSession], folder: &str, taken: &[&str]) -> String {
    let base = background_session_tmux_name(id, sessions).unwrap_or_else(|| folder.to_string());
    default_tmux_session_name(&base, taken)
}

/// The fixed command that makes, on the window's machine, the session `name`
/// in the folder `path` and types `claude attach <id>` into its shell: 要件108
/// 契約5's [`crate::tmux::remote::remote_new_session_command`] with that one
/// word typed (the fixed `claude`; the id checked first by
/// [`claude_attach_check`] against `sessions`: its shape, and a background
/// session of the list). An id that does not pass, an empty `path` or a name
/// with nothing left → Err (nothing is made). Its output:
/// [`crate::tmux::remote::parse_remote_tmux_run`].
pub fn remote_background_attach_command(name: &str, path: &str, id: &str, sessions: &[ClaudeSession]) -> Result<String, String> {
    claude_attach_check(id, Some(sessions))?;
    new_session_command_typing(name, path, &format!("claude attach {id}"))
}

/// requirements.md #109 ステージ2 (code-review 1 回目の指摘2; ステージ1 の判断の記録
/// 11): the one line when `claude attach` could not be typed into the new
/// session `name` on `host`. When the session made could not be ended either,
/// `kill_error` follows on the same line (both errors). No line break.
pub fn remote_attach_not_typed_message(name: &str, host: &str, kill_error: Option<&str>) -> String {
    let first = format!("Could not type claude attach into the session {} on {}", clean(name, 120), clean(host, 80));
    match kill_error {
        // 仕上げの 4 回目の見直し (2): the session made was ended: nothing is
        // left running there.
        None => format!("{first}; the session was ended. Press the row again."),
        // 仕上げの 3 回目の見直し (E): it is still there, and the word may
        // have gone through before the cut.
        Some(kill_error) => format!(
            "{first}; it may have started anyway, and the session made for it could not be ended: {} Press the row again.",
            clean(kill_error, 200)
        ),
    }
}

/// requirements.md #109 ステージ2 (code-review 1 回目の指摘6): whether the
/// session `name` made for `id` within [`BACKGROUND_ATTACH_GRACE`] may be
/// opened again at a press: `id` still passes [`claude_attach_check`] against
/// the press's agents list `sessions` (an id gone from the list → no), and
/// the press's read does not know the panes (`panes` is `None`: the session
/// is taken as still there) or has a pane of the session `name`.
pub fn remote_recent_session_open(id: &str, name: &str, sessions: &[ClaudeSession], panes: Option<&HashMap<i32, RemotePane>>) -> bool {
    claude_attach_check(id, Some(sessions)).is_ok() && panes.is_none_or(|panes| panes.values().any(|pane| pane.session_name == name))
}

/// requirements.md #109 ステージ2 (仕上げの 3 回目の見直し (D)): the next step of
/// a press on a background session of a machine once no pane attached to it
/// was selected.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemoteAttachStep {
    /// Open the session made for the id within the grace.
    OpenRecent { session: String },
    /// The press's read does not know the panes: nothing is made (the id may
    /// be attached from a pane already).
    NotRead,
    /// The machine has no tmux (仕上げの 4 回目の見直し (1)).
    NoTmux,
    /// Make a new session for the id.
    Make,
}

/// The step after no tied pane was selected: the press's read finding no
/// tmux on the machine (`tmux_missing`) → `NoTmux`, before anything else;
/// `recent` (the session made for `id` within [`BACKGROUND_ATTACH_GRACE`])
/// that [`remote_recent_session_open`] lets open → `OpenRecent`; else, the
/// press's read not knowing the panes (`panes` is `None`) → `NotRead`; else
/// `Make`.
pub fn remote_attach_step(
    id: &str,
    recent: Option<&str>,
    sessions: &[ClaudeSession],
    panes: Option<&HashMap<i32, RemotePane>>,
    tmux_missing: bool,
) -> RemoteAttachStep {
    if tmux_missing {
        return RemoteAttachStep::NoTmux;
    }
    match recent {
        Some(name) if remote_recent_session_open(id, name, sessions, panes) => {
            RemoteAttachStep::OpenRecent { session: name.to_string() }
        }
        _ if panes.is_none() => RemoteAttachStep::NotRead,
        _ => RemoteAttachStep::Make,
    }
}

/// The session made for one background id on one machine.
struct RemoteMadeSession {
    name: String,
    at: Instant,
}

/// ステージ1's `BackgroundTmuxAttaches` for the machines (判断の記録 8): by
/// host and background id, the session a press made on that machine's tmux
/// and when, so that a second press within [`BACKGROUND_ATTACH_GRACE`] opens
/// it instead of making another. Kept by the app (Tauri's `manage`). Presses
/// on a machine are made one at a time ([`RemoteBackgroundAttaches::one_at_a_time`]).
#[derive(Default)]
pub struct RemoteBackgroundAttaches {
    made: Mutex<HashMap<(String, String), RemoteMadeSession>>,
    /// One lock per host (code-review 1 回目の指摘4).
    making: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl RemoteBackgroundAttaches {
    /// The name of the session made on `host` for `id` less than
    /// [`BACKGROUND_ATTACH_GRACE`] before `now`; none made, or made longer
    /// ago → `None`.
    pub fn recent(&self, host: &str, id: &str, now: Instant) -> Option<String> {
        lock_ignoring_poison(&self.made)
            .get(&(host.to_string(), id.to_string()))
            .filter(|made| now.saturating_duration_since(made.at) < BACKGROUND_ATTACH_GRACE)
            .map(|made| made.name.clone())
    }

    /// The session `name` was made on `host` for `id` at `at` (it replaces
    /// the one before). The sessions made [`BACKGROUND_ATTACH_GRACE`] or
    /// longer before `at` (on any host) are dropped first.
    pub fn made(&self, host: &str, id: &str, name: &str, at: Instant) {
        let mut kept = lock_ignoring_poison(&self.made);
        kept.retain(|_, before| at.saturating_duration_since(before.at) < BACKGROUND_ATTACH_GRACE);
        kept.insert((host.to_string(), id.to_string()), RemoteMadeSession { name: name.to_string(), at });
    }

    /// How many (host, id) are kept.
    pub fn kept(&self) -> usize {
        lock_ignoring_poison(&self.made).len()
    }

    /// Held from reading the machine `host` again to making the session, so
    /// that two presses at once on that machine never make two sessions (or
    /// choose one name twice). A press on another machine is not held.
    pub async fn one_at_a_time(&self, host: &str) -> tokio::sync::OwnedMutexGuard<()> {
        let lock = lock_ignoring_poison(&self.making).entry(host.to_string()).or_default().clone();
        lock.lock_owned().await
    }
}

// ---------------------------------------------------------------------------
// The press on an ssh root's row (requirements.md #109 ステージ2, reviewer 差し戻し)
// ---------------------------------------------------------------------------

/// The machine a press of an ssh root's window talks to: the root's host
/// over ssh in the app, a fake one in the tests. The press's decisions
/// ([`remote_select_pane`], [`remote_attach_press`]) are made here, on what
/// it answers.
pub trait RemoteMachine {
    /// One read of `REMOTE_COMMAND` (kept as the panel's read); a failure → Err.
    fn read(&self) -> impl Future<Output = Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure>> + Send;
    /// The stdout of one fixed command ([`remote_select_pane_command`],
    /// [`remote_background_attach_command`],
    /// [`crate::tmux::remote::remote_kill_session_command`], and
    /// requirements.md #110 ステージ2's [`remote_kill_pane_command`] and
    /// [`remote_claude_rm_command`]).
    fn run(&self, command: &str) -> impl Future<Output = Result<String, RemoteFailure>> + Send;
    /// requirements.md #110 ステージ2 (見直しの指摘1): one fixed command cut
    /// off after `timeout` instead (`claude rm` on the machine takes
    /// [`crate::agents::claude_cli::CLAUDE_RM_TIMEOUT`], as on This Mac). By
    /// default it is [`RemoteMachine::run`] (a machine whose limit cannot be
    /// changed: the tests' fake ones).
    fn run_within(&self, command: &str, timeout: Duration) -> impl Future<Output = Result<String, RemoteFailure>> + Send {
        let _ = timeout;
        self.run(command)
    }
}

/// 要件108 契約12: select, on the machine, the window and the pane whose pid
/// is `pane_pid`. requirements.md #109 ステージ2 (code-review 1 回目の指摘5): no
/// command for a pid that no pane has (≤ 1) → `NoPane`; a connection that
/// failed, or a tmux that did not answer, is `NotRead` (not "no such pane").
pub async fn remote_select_pane(machine: &impl RemoteMachine, pane_pid: i32) -> RemotePaneSelection {
    let Ok(command) = remote_select_pane_command(pane_pid) else {
        return RemotePaneSelection::NoPane;
    };
    match machine.run(&command).await {
        Ok(stdout) => parse_remote_pane_selection(&stdout),
        Err(_) => RemotePaneSelection::NotRead,
    }
}

/// requirements.md #109 ステージ2 (契約8・4, 判断の記録 8): a press on the
/// background session `id` of `host`, not attached from any tab, in the panel
/// of the ssh root `root_path` (`read`: the read the row came from). One press
/// on that machine at a time, from the read to the make. The machine is read
/// again first (a failure: the row's read, its panes not known): a pane
/// already running `claude attach <id>` there is selected and opened (a tmux
/// that does not answer then, or a connection that fails, is one line:
/// nothing is made, code-review 1 回目の指摘5); else [`remote_attach_step`]
/// decides (the session made for the id within [`BACKGROUND_ATTACH_GRACE`]
/// before `now`, the press's start; no tmux; panes not known); else a new
/// session is made in the root by the fixed command (named after the
/// background session, past the machine's session names) and remembered at
/// the time it was made (not `now`: a slow press keeps its whole grace,
/// code-review 5 回目). Its name goes to the page the way
/// of a tmux row's. When `claude attach` could not be typed into it, the
/// session made is ended by its id and one line says so (指摘2).
pub async fn remote_attach_press(
    machine: &impl RemoteMachine,
    host: &str,
    root_path: &str,
    id: &str,
    read: Arc<RemotePanelRead>,
    made: &RemoteBackgroundAttaches,
    now: Instant,
) -> AgentPanelOpen {
    let _one_at_a_time = made.one_at_a_time(host).await;
    // Read again at the press; a machine that cannot be read now is answered
    // from the read the row came from (its panes are then not known).
    let (read, tmux) = machine.read().await.unwrap_or((read, RemoteTmuxFacts::default()));
    let tied = read.rows.iter().find_map(|row| match &row.origin {
        Origin::TmuxBackground { background_id, session, pane_pid, .. } if background_id == id => {
            Some((read.raw_session(*pane_pid, session), *pane_pid))
        }
        _ => None,
    });
    if let Some((session, pane_pid)) = tied {
        match remote_select_pane(machine, pane_pid).await {
            RemotePaneSelection::Selected => return AgentPanelOpen::Tmux { session },
            // Whether the id is still attached there is not known: no second attach.
            RemotePaneSelection::NotRead => return AgentPanelOpen::Notice { text: remote_pane_not_read_message(host) },
            RemotePaneSelection::NoPane => {}
        }
    }
    let recent = made.recent(host, id, now);
    match remote_attach_step(id, recent.as_deref(), &read.sessions, tmux.panes.as_ref(), tmux.tmux_missing) {
        RemoteAttachStep::OpenRecent { session } => return AgentPanelOpen::Tmux { session },
        // 仕上げの 4 回目の見直し (1): no tmux there; nothing to try again.
        RemoteAttachStep::NoTmux => return AgentPanelOpen::Notice { text: REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string() },
        // 仕上げの 3 回目の見直し (D)・4 回目 (4): the panes are not known, so
        // whether the id is attached from one is not either: nothing is made.
        RemoteAttachStep::NotRead => return AgentPanelOpen::Notice { text: remote_panes_not_read_message(host) },
        RemoteAttachStep::Make => {}
    }
    let names: Vec<&str> = read.tmux_panes.values().map(String::as_str).collect();
    let home = read.home.as_deref();
    let Some(path) = remote_root_path(root_path, home) else {
        return AgentPanelOpen::Notice { text: format!("The home folder on {host} is not known.") };
    };
    let name = remote_background_attach_name(id, &read.sessions, &remote_root_folder_name(root_path, home), &names);
    let command = match remote_background_attach_command(&name, &path, id, &read.sessions) {
        Ok(command) => command,
        Err(text) => return AgentPanelOpen::Notice { text },
    };
    let run = match machine.run(&command).await.and_then(|stdout| parse_remote_tmux_run(&stdout)) {
        Ok(run) => run,
        Err(failure) => return AgentPanelOpen::Notice { text: remote_tmux_failure_message(host, &failure) },
    };
    match run {
        RemoteTmuxRun::Done { session: Some(_) } => {
            // Dated when it was made, not when the press began.
            made.made(host, id, &name, Instant::now());
            AgentPanelOpen::Tmux { session: name }
        }
        RemoteTmuxRun::NotTyped { session } => {
            // ステージ1 の判断の記録 11: no empty shell session is left behind;
            // only the session made here is ended, by its id.
            let ended = match remote_kill_session_command(&session) {
                Ok(kill) => remote_tmux_run_session(host, machine.run(&kill).await),
                Err(text) => Err(text),
            };
            AgentPanelOpen::Notice { text: remote_attach_not_typed_message(&name, host, ended.err().as_deref()) }
        }
        RemoteTmuxRun::Done { session: None } => AgentPanelOpen::Notice { text: format!("Could not make the session {name} on {host}.") },
        RemoteTmuxRun::NoTmux => AgentPanelOpen::Notice { text: REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string() },
        // 要件111 契約8・19: the root is not there; nothing was made (as on this Mac).
        RemoteTmuxRun::NoFolder => AgentPanelOpen::Notice { text: remote_folder_not_found_message(&path) },
    }
}

// ---------------------------------------------------------------------------
// End Session… on a row of a machine (requirements.md #110 ステージ2, 契約9)
// ---------------------------------------------------------------------------

/// The fixed part of [`remote_kill_pane_command`], after the line that sets
/// `vl_pid`: the box of [`remote_select_pane_command`] (要件108's: the login
/// shell's `PATH`, tmux found as 要件98's listing finds it, each tmux call
/// under the tmux watchdog). `list-panes -a` gives each pane's pid and id; the
/// pane whose pid is exactly `vl_pid` (compared as words), once its id is `%`
/// and digits, is closed with `kill-pane -t`. The pane closed (`%N`, or
/// nothing) is printed; a cut call prints `__VELLIS_TMUX_TIMED_OUT__`.
/// requirements.md #110 ステージ2 (見直しの指摘2): `kill-pane`'s exit code is
/// read (`tmux_watchdog!(@run …)`, as 要件109 ステージ2's `list-panes`); one
/// that is not 0 prints [`REMOTE_TMUX_MARK_NOT_CLOSED`] (the pane is then not
/// known to be closed: [`parse_remote_pane_kill`]).
const REMOTE_KILL_PANE_BODY: &str = concat!(
    "vl_kfail=\"\"\n",
    remote_pane_of_pid_head!(),
    tmux_watchdog!(
        @run "vl_out",
        r#"( ( "$vl_tmux" -u kill-pane -t "$vl_pane" 2>/dev/null </dev/null; printf '\n__VL_KC__ %s' "$?" ) | cat ) 3>&- &"#
    ),
    r#"    if [ "$vl_ttail" = 0 ]; then
      vl_tcut=1
    else
      case "$vl_out" in
        *"__VL_KC__ 0") ;;
        *) vl_kfail=1 ;;
      esac
    fi
  fi
fi
printf '__VELLIS_TMUX_PANE__ %s\n' "$vl_pane"
[ -z "$vl_tcut" ] || printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
[ -z "$vl_kfail" ] || echo __VELLIS_TMUX_NOT_CLOSED__
echo __VELLIS_TMUX_DONE__
"#
);

/// Printed by [`remote_kill_pane_command`] when `kill-pane` ended with an exit
/// code other than 0 (the pane may still be there).
const REMOTE_TMUX_MARK_NOT_CLOSED: &str = "__VELLIS_TMUX_NOT_CLOSED__";

/// 契約9・AC-110-3 on a machine: the fixed command that closes, on the
/// machine, the tmux pane whose pid is `pane_pid` (nothing when no pane has
/// it). Only the number goes into it, single-quoted. A pid ≤ 1 → Err. Its
/// output: [`parse_remote_pane_kill`].
pub fn remote_kill_pane_command(pane_pid: i32) -> Result<String, String> {
    if pane_pid <= 1 {
        return Err("Not the pid of a tmux pane.".to_string());
    }
    Ok(format!("vl_pid={}\n{REMOTE_KILL_PANE_BODY}", shell_quote(&pane_pid.to_string())))
}

/// What one run of [`remote_kill_pane_command`] tells.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RemotePaneKill {
    /// The pane was closed.
    Closed,
    /// tmux answered, and no pane has that pid.
    NoPane,
    /// No tmux on the machine.
    NoTmux,
    /// Not known: the watchdog cut a tmux call, `kill-pane` failed, or the
    /// output is not whole.
    NotRead,
}

/// Read one run of [`remote_kill_pane_command`] the way of
/// [`parse_remote_pane_selection`]: after the tmux mark (what comes before is
/// the rc files' output), up to the end mark. An empty tmux mark → `NoTmux`;
/// the cut-off mark, or the mark of a `kill-pane` that failed → `NotRead`; the pane mark naming a `%N` → `Closed`,
/// empty → `NoPane`. Anything missing or of another shape → `NotRead`.
pub fn parse_remote_pane_kill(stdout: &str) -> RemotePaneKill {
    match read_pane_run(stdout) {
        Some((true, _)) => RemotePaneKill::NoTmux,
        Some((false, PaneMark::Named)) => RemotePaneKill::Closed,
        Some((false, PaneMark::Empty)) => RemotePaneKill::NoPane,
        Some((false, PaneMark::Unknown)) | None => RemotePaneKill::NotRead,
    }
}

/// `<mark> <the claude found>` (empty: none); what comes before it is the rc
/// files' output.
const REMOTE_RM_MARK_CLAUDE: &str = "__VELLIS_RM_CLAUDE__";
/// `<mark> <one line of claude's standard output>`.
const REMOTE_RM_MARK_OUT: &str = "__VELLIS_RM_OUT__";
/// `<mark> <one line of claude's standard error>`.
const REMOTE_RM_MARK_ERR: &str = "__VELLIS_RM_ERR__";
/// `<mark> <claude's exit code>`.
const REMOTE_RM_MARK_EXIT: &str = "__VELLIS_RM_EXIT__";
/// The end of the run.
const REMOTE_RM_MARK_DONE: &str = "__VELLIS_RM_DONE__";

/// The fixed part of [`remote_claude_rm_command`], after the line that sets
/// `vl_id`: the login shell's `PATH` (`login_path_prelude!`), `claude` found
/// on it the way `REMOTE_COMMAND` finds it, run with that `PATH` (an npm
/// `claude` finds `node` there) and its stdin closed. Its standard output and
/// standard error are kept apart (no file is written) and printed one line
/// per mark, so nothing claude prints can stand for a mark; then its exit
/// code and the end mark. The copy of the output (fd 3) is made after the
/// login shell ran: a process its rc files leave behind would keep the copy,
/// and so the ssh channel, open.
const REMOTE_CLAUDE_RM_BODY: &str = concat!(
    login_path_prelude!(),
    "exec 3>&1\n",
    r#"vl_claude=""
vl_rest="$vl_path:"
while [ -n "$vl_rest" ]; do
  vl_dir=${vl_rest%%:*}
  vl_rest=${vl_rest#*:}
  if [ -z "$vl_claude" ] && [ -n "$vl_dir" ] && [ -f "$vl_dir/claude" ] && [ -x "$vl_dir/claude" ]; then
    vl_claude="$vl_dir/claude"
  fi
done
printf '__VELLIS_RM_CLAUDE__ %s\n' "$vl_claude"
if [ -n "$vl_claude" ]; then
  vl_err=$(
    {
      vl_o=$(PATH="$vl_path" "$vl_claude" rm "$vl_id" </dev/null 2>&4 4>&- 3>&-)
      vl_rc=$?
      printf '%s\n' "$vl_o" | while IFS= read -r vl_l; do printf '__VELLIS_RM_OUT__ %s\n' "$vl_l"; done >&3
      printf '__VELLIS_RM_EXIT__ %s\n' "$vl_rc" >&3
    } 4>&1
  )
  printf '%s\n' "$vl_err" | while IFS= read -r vl_l; do printf '__VELLIS_RM_ERR__ %s\n' "$vl_l"; done
fi
echo __VELLIS_RM_DONE__
"#
);

/// 契約9・AC-110-4 on a machine: the fixed command that runs `claude rm
/// '<id>'` there and nothing else. An id `claude attach` is not given
/// ([`is_claude_attach_id`]) → Err (nothing is made). Nothing that discards
/// or forces is ever passed. Its output: [`parse_remote_claude_rm`].
pub fn remote_claude_rm_command(id: &str) -> Result<String, String> {
    if !is_claude_attach_id(id) {
        return Err("Not a background session id.".to_string());
    }
    Ok(format!("vl_id={}\n{REMOTE_CLAUDE_RM_BODY}", shell_quote(id)))
}

/// Read one run of [`remote_claude_rm_command`] on `host` (only what follows
/// the claude mark counts): exit code 0 → Ok. Otherwise one line (契約4・7):
/// no `claude` there → "Claude Code was not found on <host>."; a refusal or
/// a failure → the first line of its standard error that is not empty, else
/// of its standard output, else its exit code; an output that is not whole →
/// that it is not known whether it finished. Untrusted: the line is cleaned.
pub fn parse_remote_claude_rm(host: &str, stdout: &str) -> Result<(), String> {
    let mut lines = stdout.lines().skip_while(|line| mark_value(line.trim_end(), REMOTE_RM_MARK_CLAUDE).is_none());
    let unknown = || format!("Could not tell whether claude rm finished on {}.", clean(host, 80));
    let Some(claude) = lines.next().and_then(|line| mark_value(line.trim_end(), REMOTE_RM_MARK_CLAUDE)) else {
        return Err(unknown());
    };
    let (mut out, mut err, mut exit, mut done) = (Vec::new(), Vec::new(), None, false);
    for line in lines {
        if let Some(value) = line.strip_prefix(REMOTE_RM_MARK_OUT) {
            out.push(value);
        } else if let Some(value) = line.strip_prefix(REMOTE_RM_MARK_ERR) {
            err.push(value);
        } else if let Some(value) = mark_value(line.trim_end(), REMOTE_RM_MARK_EXIT) {
            exit = Some(value.to_string());
        } else if mark_value(line.trim_end(), REMOTE_RM_MARK_DONE).is_some() {
            done = true;
            break;
        }
    }
    if claude.is_empty() && done {
        return Err(format!("Claude Code was not found on {}.", clean(host, 80)));
    }
    let Some(exit) = exit else {
        return Err(unknown());
    };
    if exit == "0" {
        return Ok(());
    }
    let first = |lines: &[&str]| lines.iter().find_map(|line| first_nonempty_line(&clean(line, 300)));
    Err(first(&err)
        .or_else(|| first(&out))
        .unwrap_or_else(|| format!("claude rm failed on {} (exit code {}).", clean(host, 80), clean(&exit, 12))))
}

/// The one line when a pane of the machine could not be closed because tmux
/// there did not answer.
pub fn remote_pane_not_closed_message(host: &str) -> String {
    format!("Could not close the tmux pane on {}. Try again.", clean(host, 80))
}
