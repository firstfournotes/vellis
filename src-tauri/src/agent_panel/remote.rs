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
//! - [`remote_select_pane_command`] / [`remote_pane_selected`]: the fixed
//!   command that selects the agent's window and pane on the machine
//! - [`remote_claude_attach_args`] / [`remote_attach_key`]: the
//!   `claude-attach` tab of a background session there (契約12 (j))
//!
//! Everything here decides from values; the commands that run it are in
//! `commands/agent_panel.rs`.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use super::{cannot_show_message, is_claude_attach_id, AGENT_PANE_NOT_FOUND_MESSAGE};
use crate::agents::claude_cli::ClaudeSession;
use crate::agents::remote::{
    facts_from_ps, login_path_prelude, mark_value, parse_remote_output, remote_rows_with_facts, tmux_watchdog,
    RemoteFailure, RemoteRowsInput,
};
use crate::agents::table::{
    attach_roots, attach_tmux_sessions, background_session_of, expand_home, pane_up_the_parents, shorten_home, AgentRow, Origin,
};
use crate::git_root::resolve_worktree;
use crate::terminal::shell_quote;
use crate::tmux::is_tmux_pane_id;
use crate::tmux::remote::{
    find_remote_tmux, is_absolute_path, is_safe_host, remote_path_within, remote_root_path, ssh_args_to_safe_host,
};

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
    let read = parse_remote_output(stdout)?;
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
    Ok(RemotePanelRead {
        rows,
        sessions: read.sessions,
        parents,
        tmux_panes: read.tmux_panes,
        home: read.home,
        claude: read.claude,
        path: Some(read.searched).filter(|p| usable_remote_path(p)),
        worktrees,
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
        }
    }

    /// Keep the read `seq` (made at `read_at_ms`) as the last read of `host`.
    pub fn keep(&self, host: &str, seq: u64, read: Arc<RemotePanelRead>, read_at_ms: u64) {
        self.settle(host, seq, Some((read, read_at_ms)));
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

/// What a press on a row of an ssh root's panel opens (契約12).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemotePanelOpenPlan {
    /// The machine's tmux session `session`, at the pane whose pid is `pane_pid`.
    TmuxPane { session: String, pane_pid: i32 },
    /// The `claude-attach` tab of the background session `id` on the machine.
    Attach { id: String, name: String },
    /// Nothing opens; one line says why.
    Notice { text: String },
}

/// 契約12: a tmux row with its session and pane → that pane; without either
/// → the fixed line. A Background row → the attach of the id the agents list
/// gave (found by pid, else by session id, as on this Mac), `None` when the
/// list has no such background session or the id has another shape. Any
/// other place → the line of the place.
pub fn remote_open_plan(row: &AgentRow, sessions: &[ClaudeSession], pane_pid: Option<i32>) -> Option<RemotePanelOpenPlan> {
    match &row.origin {
        // requirements.md #109: a remote machine's rows take the two forms of
        // ステージ1 only in ステージ2; they would open as their places do.
        Origin::Tmux { session, .. } => Some(remote_pane_plan(session.as_deref(), pane_pid)),
        Origin::TmuxBackground { session, .. } => Some(remote_pane_plan(Some(session), pane_pid)),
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

/// The fixed part of [`remote_select_pane_command`], after the line that sets
/// `vl_pid`: tmux is found as 要件98's listing finds it; under the tmux
/// watchdog, `list-panes -a` gives each pane's pid and id, and the pane whose
/// pid is exactly `vl_pid` (compared as words) gets `select-window` and
/// `select-pane`. The pane selected (`%N`, or nothing) is printed.
const REMOTE_SELECT_PANE_BODY: &str = concat!(
    r#"vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
    login_path_prelude!(),
    find_remote_tmux!(),
    r#"printf '__VELLIS_TMUX_PATH__ %s\n' "$vl_tmux"
vl_pane=""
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
  fi
  case "$vl_pane" in
    %*[!0-9]*|%) vl_pane="" ;;
    %*) ;;
    *) vl_pane="" ;;
  esac
  if [ -n "$vl_pane" ]; then
"#,
    tmux_watchdog!("vl_out", "select-window -t \"$vl_pane\""),
    tmux_watchdog!("vl_out", "select-pane -t \"$vl_pane\""),
    r#"  fi
fi
printf '__VELLIS_TMUX_PANE__ %s\n' "$vl_pane"
echo __VELLIS_TMUX_DONE__
"#
);

/// 契約12・16: the command that selects, on the window's machine, the window
/// and the pane of the tmux pane whose pid is `pane_pid` (nothing when no pane
/// has it). Only the number goes into it. A pid ≤ 1 → Err. Its output:
/// [`remote_pane_selected`].
pub fn remote_select_pane_command(pane_pid: i32) -> Result<String, String> {
    if pane_pid <= 1 {
        return Err("Not the pid of a tmux pane.".to_string());
    }
    Ok(format!("vl_pid={}\n{REMOTE_SELECT_PANE_BODY}", shell_quote(&pane_pid.to_string())))
}

/// Whether a run of [`remote_select_pane_command`] selected a pane (its mark
/// names a `%N`).
pub fn remote_pane_selected(stdout: &str) -> bool {
    stdout.lines().filter_map(|line| mark_value(line.trim_end(), REMOTE_TMUX_MARK_PANE)).any(is_tmux_pane_id)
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
