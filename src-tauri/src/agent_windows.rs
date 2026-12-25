//! The roots of Vellis's own windows in the Agents window (requirements.md
//! #124): a root with a document window is a group of the list even with no
//! agent in it, and its window can be brought to the front from there.
//!
//! - [`window_groups`]: each document window (`main`, `vellis-<n>`) with a
//!   root, and the group it goes in: the git repository of its root, by the
//!   rule of the rows (要件94 契約16). A local root is walked on this Mac; an
//!   ssh root takes what [`SshRootCache`] read over Vellis's own connection.
//! - [`attach_windows`]: those groups put on their machines (This Mac, a
//!   machine of Machines…, or a heading of its own for another ssh host).
//! - [`window_to_show`]: the window of a group that Show Window brings to the
//!   front (the one used last).
//! - [`ssh_git_root`]: the walk of [`resolve_root`] over sftp: only
//!   `<dir>/.git` is looked at, and a `.git` file is read up to
//!   [`GIT_FILE_MAX_BYTES`]. Nothing is listed or written.

use std::collections::HashMap;

use crate::agents::table::{sanitize_untrusted_text, shorten_home, MachineGroup, RemoteInfo, RemotePhase, RowRoot, THIS_MAC};
use crate::errors::FsError;
use crate::fs::entry::FileKind;
use crate::fs::provider::FileProvider;
use crate::fs::uri::Uri;
use crate::git_root::{
    git_file_first_line, parent_of, resolve_root, root_of_cwd_skipping_claude_home, trim_trailing_slashes, GitEntry,
    RootCache, CLAUDE_HOME_FOLDER, GIT_FILE_MAX_BYTES, MAX_ROOT_DEPTH,
};
use crate::terminal::terminal_allowed;
use crate::window::for_root::{newness, WindowRoot};
use crate::window::manager::DashboardMachine;

/// The command that brings the window of a group to the front (契約3).
pub const AGENTS_SHOW_ROOT_WINDOW_COMMAND: &str = "agents_show_root_window";

/// The command that opens a new window from a machine's heading
/// (requirements.md #125 契約3).
pub const AGENTS_NEW_WINDOW_COMMAND: &str = "agents_new_window";

/// The machine the new window of a machine's heading is bound to
/// (requirements.md #129 契約1 の 1・2, which replaced the home's window of
/// requirements.md #125): [`THIS_MAC`] → `None` (the window of Command + N,
/// no root and no machine); a remote machine of `known` (name, home) → a
/// Dashboard bound to it, with its home when that is absolute, has no
/// control character and is at most 4096 bytes (else `None`: the folder
/// sheet starts from the home read over the connection); any other name →
/// `Err`. Nothing is read or written.
pub fn new_window_machine(machine: &str, known: &[(String, Option<String>)]) -> Result<Option<DashboardMachine>, String> {
    if machine == THIS_MAC {
        return Ok(None);
    }
    let (name, home) = known
        .iter()
        .find(|(name, _)| name == machine)
        .ok_or_else(|| "This machine is not in the Agents list.".to_string())?;
    Ok(Some(DashboardMachine { host: name.clone(), home: home.clone().filter(|h| usable_home(h)) }))
}

/// The remote machines of the list and their homes (requirements.md #125
/// 契約3 の 2): `registered` (the hosts of Machines and their homes) as they
/// are, then the ssh hosts that are headings of their own for their windows
/// (requirements.md #124) with `None`, in the order of `groups`. This Mac is
/// left out. Nothing is read or written.
pub fn known_machines(registered: &[(String, Option<String>)], groups: &[WindowGroup]) -> Vec<(String, Option<String>)> {
    let mut known = registered.to_vec();
    for group in groups {
        if group.machine != THIS_MAC && !known.iter().any(|(name, _)| *name == group.machine) {
            known.push((group.machine.clone(), None));
        }
    }
    known
}

/// The longest home a Dashboard is bound with (bytes).
const NEW_WINDOW_HOME_MAX_BYTES: usize = 4096;

/// A home read from the remote that a Dashboard may be bound with: absolute, no control
/// characters, at most `NEW_WINDOW_HOME_MAX_BYTES` bytes.
fn usable_home(home: &str) -> bool {
    home.starts_with('/') && home.len() <= NEW_WINDOW_HOME_MAX_BYTES && !home.chars().any(char::is_control)
}

/// Where a window's root is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WindowRootPlace {
    Local { path: String },
    /// `authority` as written (`[user@]host[:port]`).
    Ssh { authority: String, path: String },
}

/// Where the root `root` of a window is: `file://<absolute path>` or
/// `<absolute path>` → Local; `ssh://<authority><absolute path>` → Ssh.
/// Anything else → `None`.
pub fn window_root_place(root: &str) -> Option<WindowRootPlace> {
    if let Some(rest) = root.strip_prefix("ssh://") {
        let at = rest.find('/')?;
        if at == 0 {
            return None;
        }
        return Some(WindowRootPlace::Ssh { authority: rest[..at].to_string(), path: trim_trailing_slashes(&rest[at..]).to_string() });
    }
    if root.contains("://") && !root.starts_with("file://") {
        return None;
    }
    let path = root.strip_prefix("file://").unwrap_or(root);
    path.starts_with('/').then(|| WindowRootPlace::Local { path: trim_trailing_slashes(path).to_string() })
}

/// One document window and the group it goes in: `machine` is [`THIS_MAC`]
/// or the ssh authority; `root` is the git repository on that machine.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowGroup {
    pub label: String,
    pub machine: String,
    pub root: String,
}

/// The groups of the document windows with a root (契約1 の 1・2・4). A local
/// root goes by `local_git_at` (要件94 契約16; nothing under the home's
/// Claude Code folder is looked at); an ssh root by `ssh_root_of` (what was
/// read), else the root itself.
pub fn window_groups(
    windows: &[WindowRoot],
    home: Option<&str>,
    local_git_at: &dyn Fn(&str) -> GitEntry,
    ssh_root_of: &dyn Fn(&str, &str) -> Option<String>,
) -> Vec<WindowGroup> {
    let mut cache = RootCache::new();
    windows
        .iter()
        .filter(|w| terminal_allowed(&w.label))
        .filter_map(|w| {
            let (machine, root) = match window_root_place(w.root.as_deref()?)? {
                WindowRootPlace::Local { path } => {
                    let root = root_of_cwd_skipping_claude_home(&path, home, &mut cache, local_git_at).unwrap_or(path);
                    (THIS_MAC.to_string(), root)
                }
                WindowRootPlace::Ssh { authority, path } => {
                    let root = ssh_root_of(&authority, &path).unwrap_or(path);
                    (authority, root)
                }
            };
            Some(WindowGroup { label: w.label.clone(), machine, root })
        })
        .collect()
}

fn add_root(roots: &mut Vec<RowRoot>, root: RowRoot) {
    if !roots.iter().any(|r| r.path == root.path) {
        roots.push(root);
    }
}

/// Put the window groups on their machines (契約1 の 2・3): This Mac's on
/// This Mac (written with `~`); an ssh window's on the remote machine of that
/// name, else on a machine of its own after the others (windows only, by
/// name ignoring case). Rows, places and counts are left as they are.
pub fn attach_windows(machines: &mut Vec<MachineGroup>, windows: &[WindowGroup], home: Option<&str>) {
    let mut added: Vec<MachineGroup> = Vec::new();
    for window in windows {
        if window.machine == THIS_MAC {
            let display_path = match home.filter(|h| !h.is_empty()) {
                Some(home) => shorten_home(&window.root, home),
                None => window.root.clone(),
            };
            if let Some(mac) = machines.iter_mut().find(|m| m.remote.is_none() && m.name == THIS_MAC) {
                add_root(&mut mac.window_roots, RowRoot { path: window.root.clone(), display_path });
            }
            continue;
        }
        let root = RowRoot { path: window.root.clone(), display_path: window.root.clone() };
        let found = machines.iter_mut().chain(added.iter_mut()).find(|m| m.remote.is_some() && m.name == window.machine);
        match found {
            Some(machine) => add_root(&mut machine.window_roots, root),
            None => added.push(MachineGroup {
                name: window.machine.clone(),
                places: Vec::new(),
                remote: Some(RemoteInfo { phase: RemotePhase::WindowsOnly, stale: false, as_of_ms: None }),
                window_roots: vec![root],
            }),
        }
    }
    added.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.name.cmp(&b.name)));
    machines.extend(added);
}

/// The window Show Window brings to the front (契約3 の 3・4): of the windows
/// of the group `machine` / `root`, the one first in `focus_order` (a
/// minimised one too); none there → the newest. No window → `None`. The
/// page sends the root as shown ([`sanitize_untrusted_text`], Issue #1047),
/// so the groups' roots are compared as shown too.
pub fn window_to_show(groups: &[WindowGroup], focus_order: &[String], machine: &str, root: &str) -> Option<String> {
    if root.is_empty() {
        return None;
    }
    let shown = |root: &str| trim_trailing_slashes(&sanitize_untrusted_text(root)).to_string();
    let root = shown(root);
    let matched: Vec<&str> = groups
        .iter()
        .filter(|g| g.machine == machine && shown(&g.root) == root)
        .map(|g| g.label.as_str())
        .collect();
    if let Some(label) = focus_order.iter().find(|label| matched.contains(&label.as_str())) {
        return Some(label.clone());
    }
    matched.into_iter().max_by(|a, b| newness(a).cmp(&newness(b)).then_with(|| a.cmp(b))).map(str::to_string)
}

/// `<dir>/.git` on the host, over sftp. `Err(())`: the connection is not
/// there (stop reading).
async fn ssh_git_at(provider: &dyn FileProvider, authority: &str, dir: &str) -> Result<GitEntry, ()> {
    let git = if dir == "/" { "/.git".to_string() } else { format!("{dir}/.git") };
    let uri = Uri::parse(&format!("ssh://{authority}{git}")).map_err(|_| ())?;
    let entry = match provider.stat(&uri).await {
        Ok(entry) => entry,
        Err(FsError::NotFound(_) | FsError::PermissionDenied(_)) => return Ok(GitEntry::Missing),
        Err(_) => return Err(()),
    };
    match entry.kind {
        FileKind::Dir => Ok(GitEntry::Dir),
        FileKind::Symlink => Ok(GitEntry::Unreadable),
        FileKind::File => match provider.read_range(&uri, 0, GIT_FILE_MAX_BYTES as u64).await {
            Ok(head) => Ok(GitEntry::File(git_file_first_line(&head))),
            Err(FsError::Io(_)) => Err(()),
            Err(_) => Ok(GitEntry::Unreadable),
        },
    }
}

/// The git repository of an ssh window's root `path` (契約1 の 4): the walk
/// and the rules of [`resolve_root`] (at most [`MAX_ROOT_DEPTH`] folders),
/// over Vellis's connection to `authority`. A path in a Claude Code folder
/// is its own root and nothing is read. Not connected, or the connection
/// broke → `None` (the caller keeps the window's root).
pub async fn ssh_git_root(provider: &dyn FileProvider, authority: &str, path: &str) -> Option<String> {
    if path.is_empty() {
        return None;
    }
    let start = trim_trailing_slashes(path).to_string();
    if start.split('/').any(|part| part == CLAUDE_HOME_FOLDER) {
        return Some(start);
    }
    let mut seen: HashMap<String, GitEntry> = HashMap::new();
    let mut dir = start.clone();
    for _ in 0..MAX_ROOT_DEPTH {
        let entry = ssh_git_at(provider, authority, &dir).await.ok()?;
        let found = entry != GitEntry::Missing;
        seen.insert(dir.clone(), entry);
        if found {
            break;
        }
        dir = match parent_of(&dir) {
            Some(parent) => parent.to_string(),
            None => break,
        };
    }
    resolve_root(Some(&start), &|d: &str| seen.get(d).cloned().unwrap_or(GitEntry::Missing))
}

/// What [`ssh_git_root`] read, by host and root: the same root is not read
/// again (契約1 の 4).
#[derive(Clone, Debug, Default)]
pub struct SshRootCache {
    roots: HashMap<(String, String), String>,
}

impl SshRootCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// [`ssh_git_root`], once per host and root (what was read is kept).
    pub async fn resolve(&mut self, provider: &dyn FileProvider, authority: &str, path: &str) -> Option<String> {
        if let Some(known) = self.known(authority, path) {
            return Some(known);
        }
        let root = ssh_git_root(provider, authority, path).await?;
        self.roots.insert((authority.to_string(), path.to_string()), root.clone());
        Some(root)
    }

    /// What was read for this host and root.
    pub fn known(&self, authority: &str, path: &str) -> Option<String> {
        self.roots.get(&(authority.to_string(), path.to_string())).cloned()
    }

    /// Take in what `other` read (read outside the shared cache's lock).
    pub fn merge(&mut self, other: SshRootCache) {
        self.roots.extend(other.roots);
    }

    /// Forget the roots `keep` says no to (no window has them any more).
    pub fn retain(&mut self, keep: impl Fn(&str, &str) -> bool) {
        self.roots.retain(|(authority, path), _| keep(authority, path));
    }
}
