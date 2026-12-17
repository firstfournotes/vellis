//! A press on a row of the Agents window opens the row's root in Vellis
//! (requirements.md #103 契約1). This file decides from values only; the
//! commands that act on it are `commands/agent_root.rs`.
//!
//! - [`root_open_plan`]: what a press on the row `key` does — the row's tab
//!   (a Vellis row), the window of its root to the front, or a new window of
//!   its root. The window then shows the row's session itself, through the
//!   same function as a press in its Agents panel (要件102), when it is handed
//!   the row's key ([`AgentsOpenRow`] for a window already open,
//!   [`AgentRootPending`] for a new one). A remote row hands its key to the
//!   window of its ssh root too (要件108 契約12b).
//! - [`keys_with_root_window`]: the rows whose press brings a window that is
//!   already open to the front (契約3 の 2).
//! - [`RowWorktrees`] (requirements.md #106 契約3・4): the same two answers
//!   for rows that run in a git worktree. A row of This Mac whose cwd is in a
//!   worktree goes to the window of the worktree's folder when one is open,
//!   and the Agents window is told the name of the window a press brings
//!   forward. The `.git` entries are known through the reader it is handed
//!   only; this file reads nothing itself and knows no thread.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;

use crate::agents::table::{expand_home, root_name, sanitize_untrusted_text, AgentRow, AgentsSnapshot, MachineGroup, Origin};
use crate::git_root::{worktree_of_cwd_skipping_claude_home, GitEntry, Worktree};
use crate::window::for_root::{WindowPlaces, WindowRoot};

/// A press on a row of the Agents window.
pub const AGENTS_OPEN_ROOT_COMMAND: &str = "agents_open_root";
/// The rows whose root has a window open (the Agents window's tooltips).
pub const AGENTS_ROOT_WINDOWS_COMMAND: &str = "agents_root_windows";
/// A new document window takes the row it was opened for, once.
pub const AGENT_ROOT_PENDING_COMMAND: &str = "agent_root_pending";
/// Sent to a document window that is already open: show this row.
pub const AGENTS_OPEN_ROW_EVENT: &str = "agents_open_row";

/// The payload of [`AGENTS_OPEN_ROW_EVENT`] (and what a new window takes
/// once): the row's key, and `detachOthers: true` only for the row menu's
/// Open and Detach Others (requirements.md #110 契約1 (h)). A plain press
/// sends `{ key }` as before.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AgentsOpenRow {
    pub key: String,
    #[serde(rename = "detachOthers", skip_serializing_if = "std::ops::Not::not")]
    pub detach_others: bool,
}

/// What a press on a row does (契約1).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RootOpenPlan {
    /// A Vellis row: its window and tab (要件94 契約7).
    Terminal { session_id: u32 },
    /// The window `label` has the row's root: bring it to the front and, with
    /// a key, have it show that row.
    Focus { label: String, session_key: Option<String> },
    /// No window has the row's root: open one on `root` and, with a key, have
    /// it show that row once it starts.
    Open { root: String, session_key: Option<String> },
}

/// What `agents_open_root` answers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AgentRootOpen {
    Terminal,
    Focused,
    Opened,
    Nothing,
}

/// The root a row opens: `file://<path>` on This Mac, `ssh://<host><path>`
/// on a remote machine. `None` without a root, or with one that is not an
/// absolute path (glued behind `ssh://<host>` it would name another host).
fn row_root(machine: &MachineGroup, row: &AgentRow) -> Option<String> {
    let path = row.root.as_ref().map(|root| root.path.as_str()).filter(|path| path.starts_with('/'))?;
    match &machine.remote {
        None => Some(format!("file://{path}")),
        Some(_) => {
            let host = machine.name.as_str();
            if host.is_empty() || host.contains('/') || host.chars().any(char::is_whitespace) {
                return None;
            }
            Some(format!("ssh://{host}{path}"))
        }
    }
}

fn plan_for_row(machine: &MachineGroup, row: &AgentRow, windows: &WindowPlaces, focus_order: &[String]) -> Option<RootOpenPlan> {
    let local = machine.remote.is_none();
    if local {
        if let Origin::Vellis { session_id, .. } = row.origin {
            return Some(RootOpenPlan::Terminal { session_id });
        }
    }
    let root = row_root(machine, row)?;
    // 要件108 契約12b: a remote row hands its key to the ssh root's window too
    // (its Agents panel shows the session the same way); 要件103 契約1 の 3
    // handed none.
    let session_key = Some(row.key.clone());
    Some(match windows.window_for(focus_order, &root) {
        Some(label) => RootOpenPlan::Focus { label, session_key },
        None => RootOpenPlan::Open { root, session_key },
    })
}

fn rows_of(snapshot: &AgentsSnapshot) -> impl Iterator<Item = (&MachineGroup, &AgentRow)> {
    snapshot
        .machines
        .iter()
        .flat_map(|machine| machine.places.iter().flat_map(move |place| place.rows.iter().map(move |row| (machine, row))))
}

/// What a press on the row `key` does (契約1). `None` when the key is not a
/// row of `snapshot` (it is never read as a path), or the row has no root.
pub fn root_open_plan(snapshot: &AgentsSnapshot, key: &str, windows: &[WindowRoot], focus_order: &[String]) -> Option<RootOpenPlan> {
    let (machine, row) = rows_of(snapshot).find(|(_, row)| row.key == key)?;
    plan_for_row(machine, row, &WindowPlaces::new(windows), focus_order)
}

/// The keys of the rows whose press brings a window that is already open to
/// the front ([`RootOpenPlan::Focus`]), each once.
pub fn keys_with_root_window(snapshot: &AgentsSnapshot, windows: &[WindowRoot]) -> Vec<String> {
    let windows = WindowPlaces::new(windows);
    let mut keys: Vec<String> = Vec::new();
    for (machine, row) in rows_of(snapshot) {
        if keys.contains(&row.key) {
            continue;
        }
        if matches!(plan_for_row(machine, row, &windows, &[]), Some(RootOpenPlan::Focus { .. })) {
            keys.push(row.key.clone());
        }
    }
    keys
}

/// One entry of what `agents_root_windows` answers (requirements.md #106
/// 契約4 の 3): a row whose press brings a window that is already open to the
/// front, and that window's name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RootWindowName {
    pub key: String,
    /// The worktree's folder name for the window of a worktree, else the name
    /// of the row's root (the heading of its card).
    pub name: String,
}

/// The worktrees the rows of This Mac run in (requirements.md #106 契約3・4).
/// `home` is the folder a row's `~` stands for (empty: `~` is not expanded);
/// `git_at(dir)` tells how `<dir>/.git` looks (`git_root::read_git_entry` in
/// the app). Nothing is read but through `git_at`.
pub struct RowWorktrees<'a> {
    home: &'a str,
    git_at: &'a dyn Fn(&str) -> GitEntry,
}

impl<'a> RowWorktrees<'a> {
    pub fn new(home: &'a str, git_at: &'a dyn Fn(&str) -> GitEntry) -> Self {
        Self { home, git_at }
    }

    /// The worktree `row` runs in: a row of This Mac outside the Vellis group,
    /// with a root, whose cwd (made absolute with the home) is in a worktree.
    /// Nothing is asked for any other row, nor for a cwd that stays relative.
    fn worktree_of(&self, machine: &MachineGroup, row: &AgentRow) -> Option<Worktree> {
        if machine.remote.is_some() || matches!(row.origin, Origin::Vellis { .. }) {
            return None;
        }
        row_root(machine, row)?;
        // An empty home leaves `~` as it is and skips no folder (both functions
        // treat it as none); an empty or relative cwd is not asked about.
        let cwd = expand_home(row.cwd.as_deref()?, Some(self.home));
        if !cwd.starts_with('/') {
            return None;
        }
        worktree_of_cwd_skipping_claude_home(&cwd, Some(self.home), self.git_at)
    }

    /// What a press on `row` does (契約3), with the worktree when the window
    /// it brings forward is that worktree's: the window of the worktree's
    /// folder first, else what [`root_open_plan`] does.
    fn decide(&self, machine: &MachineGroup, row: &AgentRow, windows: &WindowPlaces, focus_order: &[String]) -> Option<(RootOpenPlan, Option<Worktree>)> {
        if let Some(worktree) = self.worktree_of(machine, row) {
            if let Some(label) = windows.window_for(focus_order, &worktree.dir) {
                let plan = RootOpenPlan::Focus { label, session_key: Some(row.key.clone()) };
                return Some((plan, Some(worktree)));
            }
        }
        plan_for_row(machine, row, windows, focus_order).map(|plan| (plan, None))
    }

    /// What a press on the row `key` does (requirements.md #106 契約3).
    /// `None` when the key is not a row of `snapshot`, or the row has no root.
    pub fn root_open_plan(&self, snapshot: &AgentsSnapshot, key: &str, windows: &[WindowRoot], focus_order: &[String]) -> Option<RootOpenPlan> {
        let (machine, row) = rows_of(snapshot).find(|(_, row)| row.key == key)?;
        self.decide(machine, row, &WindowPlaces::new(windows), focus_order).map(|(plan, _)| plan)
    }

    /// The rows whose press brings a window that is already open to the front,
    /// each once, with that window's name (契約4): decided as a press is.
    pub fn root_window_names(&self, snapshot: &AgentsSnapshot, windows: &[WindowRoot]) -> Vec<RootWindowName> {
        let windows = WindowPlaces::new(windows);
        let mut names: Vec<RootWindowName> = Vec::new();
        for (machine, row) in rows_of(snapshot) {
            if names.iter().any(|named| named.key == row.key) {
                continue;
            }
            let Some((RootOpenPlan::Focus { .. }, worktree)) = self.decide(machine, row, &windows, &[]) else {
                continue;
            };
            let name = match (worktree, &row.root) {
                (Some(worktree), _) => sanitize_untrusted_text(&root_name(&worktree.dir)),
                (None, Some(root)) => root_name(&sanitize_untrusted_text(&root.path)),
                (None, None) => continue,
            };
            names.push(RootWindowName { key: row.key.clone(), name });
        }
        names
    }
}

/// The row a new document window was opened for, per window label, until the
/// window takes it (once) or closes. Opening a window holds [`opening`] from
/// before the window is made until its key is left, and taking waits for it,
/// so a page that starts quickly does not ask before the key is there.
///
/// [`opening`]: AgentRootPending::opening
#[derive(Default)]
pub struct AgentRootPending {
    rows: Mutex<HashMap<String, AgentsOpenRow>>,
    opening: tokio::sync::Mutex<()>,
}

impl AgentRootPending {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, AgentsOpenRow>> {
        self.rows.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Leave `key` for the window `label` (a later one replaces it); it
    /// detaches nobody.
    pub fn set(&self, label: &str, key: &str) {
        self.set_row(label, AgentsOpenRow { key: key.to_string(), detach_others: false });
    }

    /// The key left for the window `label`, once.
    pub fn take(&self, label: &str) -> Option<String> {
        self.take_row(label).map(|row| row.key)
    }

    /// Leave `row` (its key and detach) for the window `label` (a later one
    /// replaces it).
    pub fn set_row(&self, label: &str, row: AgentsOpenRow) {
        self.lock().insert(label.to_string(), row);
    }

    /// The row left for the window `label`, once.
    pub fn take_row(&self, label: &str) -> Option<AgentsOpenRow> {
        self.lock().remove(label)
    }

    /// The window `label` closed before it took its key.
    pub fn forget(&self, label: &str) {
        self.lock().remove(label);
    }

    /// Held while a window is opened and its key left.
    pub async fn opening(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.opening.lock().await
    }
}
