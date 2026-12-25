//! The Sessions panel's parts on the Rust side (requirements.md #111).
//!
//! A tmux session is one row; the agents that run in its panes are attached
//! to that row (`TmuxSessionRow::agents`), so the page decides the session's
//! kind (Terminal / Claude Code / Codex) from what runs in it now. This Mac's
//! agents are attached by the session's id (an agent's process up its parents
//! to a pane, the walk of Issue #963); an SSH machine's by the name of the
//! session its row was read in, in the same round (C-1).
//!
//! Also here: the name and the working folder of a session made by New
//! Session… / Open in Terminal (契約7・8・(f)), and the ssh host in front of
//! the selected pane of a tmux tab (契約11 (m)). No command lives here: the
//! commands of `commands/tmux.rs`, `commands/agent_panel.rs` and
//! `commands/terminal_ssh.rs` use these.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use crate::agent_panel::remote::{remote_panel_rows_and_worktrees, RemotePanelRead};
use crate::agents::table::{clean_name, copy_paths, pane_up_the_parents, AgentRow, Origin};
use crate::git_root::{worktree_of_cwd_skipping_claude_home, GitEntry};
use crate::terminal::file_cwd_within_root;
use crate::terminal::ssh_host::SshHost;
use crate::tmux::remote::{build_remote_rows, RemoteTmuxRead};
use crate::tmux::{
    build_rows, default_tmux_session_name, has_parent_dir, is_tmux_session_id, newest_first, path_within_root, sanitize_tmux_session_name,
    TmuxClient, TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow, TmuxState, TMUX_EMPTY_NAME_MESSAGE,
};

/// `list-panes -a -F`: a pane's process and the id of its session (契約2・3:
/// an agent's row goes to the row of that session).
pub const PANE_SESSION_IDS_FORMAT: &str = "#{pane_pid} #{session_id}";

/// `list-clients -F` (契約11 (m)): a client's process and the id of the
/// session it is in now (the shape of [`PANE_SESSION_IDS_FORMAT`]).
pub const CLIENT_SESSION_IDS_FORMAT: &str = "#{client_pid} #{session_id}";

/// `list-panes -a -F` (契約11 (m)): the session's id, whether the window is
/// active, whether the pane is active, and the pane's process.
pub const ACTIVE_PANE_PIDS_FORMAT: &str = "#{session_id} #{window_active} #{pane_active} #{pane_pid}";

/// The output of `list-panes -a -F PANE_SESSION_IDS_FORMAT`: pane pid → its
/// session's id. A line whose pid is not a number, whose id is not `$` and
/// digits, or that does not have exactly two words is skipped.
pub fn parse_pane_session_ids(out: &str) -> HashMap<i32, String> {
    out.lines()
        .filter_map(|line| {
            let mut words = line.split_whitespace();
            let (Some(pid), Some(id), None) = (words.next(), words.next(), words.next()) else {
                return None;
            };
            let pid = pid.parse::<i32>().ok()?;
            is_tmux_session_id(id).then(|| (pid, id.to_string()))
        })
        .collect()
}

/// 契約2・6: when the window's root `root` is a repository, add to `rows`
/// ([`build_rows`]'s) the sessions of its worktrees outside it (the range of
/// requirements.md #106 契約1, so an agent `agent_panel_list` shows has its
/// session's row): the session's folder or any of its panes' folders is in a
/// worktree added to `root`. A session already in `rows` is not added again;
/// the rows and their order are [`build_rows`]'. No `root` → nothing. The
/// `.git` files are known through `git_at` only.
#[allow(clippy::too_many_arguments)]
pub fn add_worktree_session_rows(
    rows: &mut Vec<TmuxSessionRow>,
    sessions: &[TmuxSessionInfo],
    panes: &[TmuxPaneInfo],
    root: Option<&Path>,
    home: &Path,
    now: i64,
    vellis_clients: &HashMap<String, u32>,
    git_at: &dyn Fn(&str) -> GitEntry,
) {
    let Some(root) = root else { return };
    let home_text = home.to_string_lossy();
    // Many panes share a folder: each is looked at once.
    let mut seen: HashMap<&Path, bool> = HashMap::new();
    let in_worktree = |folder: &Path| {
        if !folder.is_absolute() || has_parent_dir(folder) {
            return false;
        }
        worktree_of_cwd_skipping_claude_home(&folder.to_string_lossy(), Some(&home_text), git_at).is_some_and(|worktree| {
            let repository = Path::new(&worktree.repository);
            path_within_root(root, repository) && path_within_root(repository, root)
        })
    };
    let added: Vec<TmuxSessionInfo> = sessions
        .iter()
        .filter(|s| !rows.iter().any(|row| row.id == s.id))
        .filter(|s| {
            std::iter::once(s.path.as_path())
                .chain(panes.iter().filter(|p| p.session_id == s.id).map(|p| p.current_path.as_path()))
                .any(|folder| *seen.entry(folder).or_insert_with(|| in_worktree(folder)))
        })
        .cloned()
        .collect();
    if added.is_empty() {
        return;
    }
    rows.extend(build_rows(&added, panes, Some(root), home, now, true, vellis_clients));
    rows.sort_by(newest_first);
}

/// The id of the tmux session whose pane `agent` runs in, on This Mac: an
/// attached background (`Origin::TmuxBackground`, requirements.md #109) by
/// its pane's process; any other row with a process by the first pane up its
/// parents. A background outside tmux has no pane.
fn local_session_of<'a>(
    agent: &AgentRow,
    parent_of: &dyn Fn(i32) -> Option<i32>,
    pane_sessions: &'a HashMap<i32, String>,
) -> Option<&'a String> {
    match &agent.origin {
        Origin::TmuxBackground { pane_pid, .. } => pane_sessions.get(pane_pid),
        Origin::BackgroundOutsideTmux { .. } => None,
        _ => agent.pid.and_then(|pid| pane_up_the_parents(pid, parent_of, pane_sessions)).map(|(_, id)| id),
    }
}

/// Add `agent` to `row` unless a row of the same key is there already.
fn attach_once(row: &mut TmuxSessionRow, agent: &AgentRow) {
    if !row.agents.iter().any(|a| a.key == agent.key) {
        row.agents.push(agent.clone());
    }
}

/// This Mac (契約2・3): each row of `agents` goes to the `agents` of the row
/// of the session (by id) whose pane it runs in, in the order they came, once
/// each. A row that reaches no pane, or the pane of a session not in `rows`,
/// goes nowhere. The `agent view` row with no state is attached too (the page
/// does not count it for the kind).
pub fn attach_session_agents(
    rows: &mut [TmuxSessionRow],
    agents: &[AgentRow],
    parent_of: &dyn Fn(i32) -> Option<i32>,
    pane_sessions: &HashMap<i32, String>,
) {
    for agent in agents {
        let Some(session_id) = local_session_of(agent, parent_of, pane_sessions) else {
            continue;
        };
        if let Some(row) = rows.iter_mut().find(|row| &row.id == session_id) {
            attach_once(row, agent);
        }
    }
}

/// 契約14・Issue #1047: agent's key → its folder as it is on the disk, for the
/// agents of `rows` whose folder is shown otherwise ([`copy_paths`]).
pub fn agent_copy_paths(rows: &[TmuxSessionRow]) -> BTreeMap<&str, &str> {
    copy_paths(rows.iter().flat_map(|row| &row.agents))
}

/// The tmux session's name a remote row was read in (an empty name is none),
/// as `agent` has it: compared with a session's name, it is to be the name
/// tmux gave ([`RemotePanelRead::rows_with_raw_sessions`], Issue #1145).
fn session_name_of(agent: &AgentRow) -> Option<&str> {
    let name = match &agent.origin {
        Origin::Tmux { session: Some(name), .. } => Some(name.as_str()),
        Origin::TmuxBackground { session, .. } => Some(session.as_str()),
        _ => None,
    };
    name.filter(|name| !name.is_empty())
}

/// 契約2・6・19: add to `rows` ([`build_remote_rows`]'s of an ssh root's
/// window) the sessions of the agents the window's panel shows
/// ([`remote_panel_rows_and_worktrees`], the range of `agent_panel_list`)
/// whose folders are outside the root, such as those in a worktree outside
/// it, so each of these agents has its session's row. A session already in
/// `rows` is not added again, and a name not in `read` adds nothing; the rows
/// and their order are [`build_remote_rows`]'. Decided from the two reads
/// only: nothing more runs on the machine (要件108 契約16).
pub fn add_remote_agent_session_rows(
    rows: &mut Vec<TmuxSessionRow>,
    read: &RemoteTmuxRead,
    agents: &RemotePanelRead,
    root_path: &str,
    now: i64,
    vellis_clients_by_name: &HashMap<String, u32>,
) {
    let shown = remote_panel_rows_and_worktrees(&agents.rows_with_raw_sessions(), root_path, agents.home.as_deref());
    let mut missing: HashSet<&str> = shown.iter().filter_map(session_name_of).collect();
    for row in rows.iter() {
        missing.remove(row.name.as_str());
    }
    // A name the machine's tmux no longer lists (the agents were read earlier) adds nothing.
    missing.retain(|name| read.sessions.iter().any(|s| s.name == *name));
    if missing.is_empty() {
        return;
    }
    let all = build_remote_rows(read, root_path, true, now, vellis_clients_by_name);
    rows.extend(all.into_iter().filter(|row| missing.contains(row.name.as_str())));
    rows.sort_by(newest_first);
}

/// `agent` with its tmux session's name cleaned for show ([`clean_name`]).
fn with_shown_session(agent: &AgentRow) -> AgentRow {
    let mut agent = agent.clone();
    if let Origin::Tmux { session: Some(session), .. } | Origin::TmuxBackground { session, .. } = &mut agent.origin {
        *session = clean_name(session);
    }
    agent
}

/// An ssh root (C-1): each row of `agents` (read in the
/// same round as `rows`) goes to the row of the session of the same name, in
/// the order they came, once each. A row without a session's name, or with a
/// name not listed, goes nowhere. Issue #1145: `agents` have the names tmux
/// gave ([`RemotePanelRead::rows_with_raw_sessions`]), since two sessions can
/// be shown by one name; the agents put in `rows` have them cleaned for show.
pub fn attach_session_agents_by_name(rows: &mut [TmuxSessionRow], agents: &[AgentRow]) {
    for agent in agents {
        let Some(name) = session_name_of(agent) else {
            continue;
        };
        if let Some(row) = rows.iter_mut().find(|row| row.name == name) {
            attach_once(row, &with_shown_session(agent));
        }
    }
}

/// 契約7・8・(f): the name of a session to make. An empty `requested` (or
/// white space only) is the default name of the folder (requirements.md #95
/// 契約5 の 1: `folder_name`, else `-2`, `-3`… past `existing`); any other is
/// cleaned with [`sanitize_tmux_session_name`] (nothing left →
/// [`TMUX_EMPTY_NAME_MESSAGE`]). Whether a given name is taken is told when
/// the session is made, not here.
pub fn new_session_name(requested: &str, folder_name: &str, existing: &[&str]) -> Result<String, String> {
    if requested.trim().is_empty() {
        return Ok(default_tmux_session_name(folder_name, existing));
    }
    sanitize_tmux_session_name(requested).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())
}

/// 要件111 Q2: how many times a default-named session is made again after
/// another window made one of the same name in between.
const DEFAULT_NAME_RETRIES: usize = 2;

/// tmux's answer to `new-session -s <name>` when `<name>` is taken.
fn is_duplicate_session(failure: &str) -> bool {
    failure.contains("duplicate session")
}

/// 要件111 Q2: runs `attempt` (read the list → decide the name → make the
/// session). With the default name (`requested` empty or white space only,
/// as [`new_session_name`]) a tmux `duplicate session` failure — another
/// window made the same name after the list was read — runs `attempt` again
/// (the list read again, so the next default name), up to
/// [`DEFAULT_NAME_RETRIES`] times; the last failure is returned. A given
/// name, another failure, or a success is the answer of the one attempt.
pub fn retry_default_name_on_duplicate<T>(
    requested: &str,
    mut attempt: impl FnMut() -> Result<T, String>,
) -> Result<T, String> {
    let mut result = attempt();
    for _ in 0..DEFAULT_NAME_RETRIES {
        if !retries_default_name(requested, &result) {
            break;
        }
        result = attempt();
    }
    result
}

/// Whether `result` is tried again: a default name (`requested` empty or
/// white space only) whose attempt failed with `duplicate session`.
fn retries_default_name<T>(requested: &str, result: &Result<T, String>) -> bool {
    requested.trim().is_empty() && matches!(result, Err(failure) if is_duplicate_session(failure))
}

/// 要件111 ステージ2: [`retry_default_name_on_duplicate`] for an attempt that
/// runs on the async runtime (an ssh root's machine is read and written over
/// ssh). The same rules: only a default name (`requested` empty or white
/// space only) whose attempt failed with `duplicate session` is tried again,
/// up to [`DEFAULT_NAME_RETRIES`] times; the last failure is returned.
pub async fn retry_default_name_on_duplicate_async<T, F, Fut>(requested: &str, mut attempt: F) -> Result<T, String>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<T, String>>,
{
    let mut result = attempt().await;
    for _ in 0..DEFAULT_NAME_RETRIES {
        if !retries_default_name(requested, &result) {
            break;
        }
        result = attempt().await;
    }
    result
}

/// 要件111 ステージ2: the failure when an SSH machine's tmux made no session
/// named `name` (no id came back). When the list read again afterwards,
/// `listed`, has `name`, another window made it meanwhile: a `duplicate
/// session` failure (the sign [`retry_default_name_on_duplicate_async`]
/// tries again on); else the line as before.
pub fn remote_no_session_failure(name: &str, host: &str, listed: &[&str]) -> String {
    if listed.contains(&name) {
        format!("duplicate session: {name}")
    } else {
        format!("Could not make the session {name} on {host}.")
    }
}

/// 要件111 契約8・19: the working folder, on its machine, of a session made
/// in the window of the ssh root `root_uri` — the root without `folder`;
/// with it, that `ssh://` folder when it is on the root's machine (the host
/// as written: user and port too) and is the root or under it (the rules of
/// [`validate_terminal_cwd`](crate::terminal::validate_terminal_cwd): no
/// `..`, a trailing slash and percent-encoding make no difference). A path
/// from the machine's home (`~`) is made absolute with `home` (none known →
/// refused). A path with a control character (after percent-decoding too)
/// is refused; other characters stay (the fixed command quotes the path).
pub fn new_remote_session_cwd(root_uri: &str, folder: Option<&str>, home: Option<&str>) -> Result<String, String> {
    let (host, root_path) = crate::tmux::remote::ssh_root_target(root_uri)?;
    let path = match folder {
        None => root_path,
        Some(uri) => {
            let (folder_host, _) = crate::tmux::remote::ssh_root_target(uri)
                .map_err(|_| format!("Not a folder of this window: {}", uri.escape_debug()))?;
            if folder_host != host {
                return Err(format!("{} is not on {host}.", uri.escape_debug()));
            }
            let path = crate::terminal::validate_terminal_cwd(root_uri, uri)?;
            path.to_str().ok_or_else(|| format!("Not a valid path: {}", uri.escape_debug()))?.to_string()
        }
    };
    if path.chars().any(char::is_control) {
        return Err("A folder whose name has a control character cannot be a session's folder.".to_string());
    }
    crate::tmux::remote::remote_root_path(&path, home).ok_or_else(|| format!("The home folder on {host} is not known."))
}

/// 契約8 (Open in Terminal): the working folder of a session to make — the
/// root without `folder`; with it, that `file://` folder when it is the root
/// or under it (the rules of requirements.md #76 契約5). Anything else is
/// refused.
pub fn new_session_cwd(root: &Path, folder: Option<&str>) -> Result<PathBuf, String> {
    match folder {
        None => Ok(root.to_path_buf()),
        Some(uri) => file_cwd_within_root(root, uri),
    }
}

/// The output of `list-panes -a -F ACTIVE_PANE_PIDS_FORMAT`: each session's
/// id → the process of its selected pane (the active pane of the active
/// window). A line of another shape is skipped.
pub fn parse_active_pane_pids(out: &str) -> HashMap<String, i32> {
    out.lines()
        .filter_map(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            let [id, window_active, pane_active, pid] = words.as_slice() else {
                return None;
            };
            let pid = pid.parse::<i32>().ok()?;
            let selected = *window_active == "1" && *pane_active == "1";
            (selected && is_tmux_session_id(id)).then(|| (id.to_string(), pid))
        })
        .collect()
}

/// 契約11 (m): the tmux tabs of this Mac in window `owner` → the id of the
/// session each shows now, which is not the one it was opened on after a
/// switch inside the tab (`Ctrl+b s`). A tab's process (`shell_pid`) is its
/// tmux client: the login shell execs tmux. A closed tab (no process) is left
/// out; a tab whose client is not found (not attached yet) is `None`. A tmux
/// that cannot be read is an error; without a tab it is not asked.
pub fn tmux_tabs_now(
    tmux: &TmuxState,
    owner: &str,
    shell_pid: &dyn Fn(u32) -> Option<i32>,
    client: &TmuxClient,
) -> Result<HashMap<u32, Option<String>>, String> {
    let tabs: Vec<(u32, i32)> = tmux.local_tabs_of(owner).into_keys().filter_map(|id| Some((id, shell_pid(id)?))).collect();
    if tabs.is_empty() {
        return Ok(HashMap::new());
    }
    let sessions = client.list_client_session_ids()?;
    Ok(tabs.into_iter().map(|(id, pid)| (id, sessions.get(&pid).cloned())).collect())
}

/// 契約11 (m): the tmux tabs (terminal → the id of the session it is attached
/// to) whose session's selected pane runs ssh in front → that host.
/// `host_of_pane` tells the ssh in front of a pane's terminal from the pane's
/// process (the way of requirements.md #107).
pub fn tmux_tab_ssh_hosts(
    tabs: &HashMap<u32, String>,
    active_panes: &HashMap<String, i32>,
    host_of_pane: &dyn Fn(i32) -> Option<SshHost>,
) -> HashMap<u32, SshHost> {
    tabs.iter()
        .filter_map(|(tab, session)| {
            let pane = active_panes.get(session)?;
            host_of_pane(*pane).map(|host| (*tab, host))
        })
        .collect()
}
