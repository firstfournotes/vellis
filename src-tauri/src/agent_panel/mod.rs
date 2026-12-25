//! The Agents panel (requirements.md #102): the agents running under the
//! window's root, out of the one list of the Agents window (要件94), and the
//! Codex rows that list now holds.
//!
//! - [`rows_in_root`] / [`panel_rows`]: the panel's range (契約4), widened by
//!   [`rows_in_root_and_worktrees`] to the rows whose root is the window's
//!   (要件106 契約1), and [`with_real_paths`]: its cwd and root written as
//!   real paths
//! - [`worktree_folders`] / [`AgentPanelListAnswer`]: the folder of the
//!   worktree each listed row runs in (要件106 契約2)
//! - [`codex`]: the Codex rows (契約5)
//! - [`relay`]: `vellis --agents-tmux-relay <file>`, the relay of a tmux
//!   pane's OSC 7501, and where it writes
//! - [`attach_codex_relays`] / [`read_relayed`]: attaching the relay to the
//!   panes of Codex in tmux (only a pane with no pipe, 契約11 の 6) and
//!   reading what it wrote
//! - [`open_plan`] / [`plan_for_key`]: what a press on a row opens (契約7)
//! - [`claude_attach_args`] / [`claude_attach_check`] / [`ClaudeAttachState`]:
//!   the `claude-attach` tabs (契約8)
//! - [`create_agent_session`]: a new tmux session running an agent (契約9)
//! - [`end`]: ending a row's session from its context menu (requirements.md
//!   #110)
//! - [`remote`]: the panel of an ssh root's window (requirements.md #108
//!   ステージ2)

pub mod codex;
pub mod end;
pub mod relay;
pub mod remote;

use std::collections::{BTreeMap, HashMap};
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::agents::attached::AttachedPane;
use crate::agents::claude_cli::ClaudeSession;
use crate::agents::process::{ProcessFacts, MAX_WALK_DEPTH};
use crate::agents::program_status::ProgramStatusRecord;
use crate::agents::table::{
    background_session_of, copy_paths, expand_home, sanitize_untrusted_text, serialize_shown, shorten_home, AgentRow,
    AgentsSnapshot, Origin, RowStatus,
};
use crate::agents::AgentsState;
use crate::git_root::{worktree_of_cwd_skipping_claude_home, GitEntry};
use crate::terminal::shell_quote;
use crate::tmux::{
    default_tmux_session_name, pane_for_tty, path_within_root, sanitize_tmux_session_name, session_exists_message, AttachedTerminals, TmuxClient,
    TmuxLaunch, TMUX_EMPTY_NAME_MESSAGE,
};

use codex::parse_relayed_status;
use relay::{relay_command_watching, relay_file_for, RELAY_MAX_BODY_BYTES};

/// A row's cwd (written with `~` for `home`) as an absolute path; `None`
/// when it is empty or not absolute.
fn absolute_cwd(cwd: &str, home: &str) -> Option<PathBuf> {
    let expanded = expand_home(cwd, Some(home));
    expanded.starts_with('/').then(|| PathBuf::from(expanded))
}

/// 契約4: the rows whose cwd is the root or under it, in the order they
/// came. Both are compared as real paths, folder by folder (要件95 契約4 の
/// 1's [`path_within_root`]); a row without a cwd is not shown; the place
/// does not matter.
pub fn rows_in_root(rows: &[AgentRow], root: &Path, home: &str) -> Vec<AgentRow> {
    rows.iter().filter(|row| cwd_in_root(row, root, home)).cloned().collect()
}

/// 契約4 の 1: whether `row`'s cwd is `root` or under it, both as real paths.
fn cwd_in_root(row: &AgentRow, root: &Path, home: &str) -> bool {
    row.cwd
        .as_deref()
        .and_then(|cwd| absolute_cwd(cwd, home))
        .is_some_and(|cwd| path_within_root(root, &cwd))
}

/// This Mac's rows of `snapshot` (never a remote machine's).
pub fn local_rows(snapshot: &AgentsSnapshot) -> Vec<AgentRow> {
    snapshot
        .machines
        .iter()
        .filter(|m| m.remote.is_none())
        .flat_map(|m| m.places.iter().flat_map(|p| p.rows.iter().cloned()))
        .collect()
}

/// 要件106 契約1 の 1・2: the rows of [`rows_in_root`] and the rows whose root
/// (the one 要件94 契約16 gave in the snapshot: for a worktree, the
/// repository it was added to) is the window's root — the same place, both
/// compared as real paths — in the order they came, each once, unchanged. So
/// the window of a repository gets the rows of its worktrees outside it too;
/// any other window gets the rows of [`rows_in_root`] (only a row whose cwd is
/// inside has the window's root as its root). Decided from the rows' values
/// only: no `.git` is looked at here. A row without a root counts by its cwd
/// alone.
pub fn rows_in_root_and_worktrees(rows: &[AgentRow], root: &Path, home: &str) -> Vec<AgentRow> {
    rows.iter()
        .filter(|row| {
            cwd_in_root(row, root, home)
                || row
                    .root
                    .as_ref()
                    .and_then(|r| absolute_cwd(&r.path, home))
                    .is_some_and(|row_root| path_within_root(root, &row_root) && path_within_root(&row_root, root))
        })
        .cloned()
        .collect()
}

/// 契約4 の 2・要件106 契約1: [`rows_in_root_and_worktrees`] of This Mac's
/// rows only (never a remote machine's). The list and a press both go
/// through here, so their ranges are the same.
pub fn panel_rows(snapshot: &AgentsSnapshot, root: &Path, home: &str) -> Vec<AgentRow> {
    rows_in_root_and_worktrees(&local_rows(snapshot), root, home)
}

/// 要件106 契約2 の 1: row key → the folder of the worktree its cwd is in,
/// written the way that row's cwd is (`~/…` when the cwd is, else absolute).
/// Rows not in a worktree, without a cwd, with a cwd that is not absolute, or
/// in the home's Claude Code folder have no entry. The `.git` files are known
/// through `git_at` only (the command hands it 要件94's reader).
pub fn worktree_folders(rows: &[AgentRow], home: &str, git_at: &dyn Fn(&str) -> GitEntry) -> BTreeMap<String, String> {
    rows.iter()
        .filter_map(|row| {
            let cwd = row.cwd.as_deref()?;
            let absolute = absolute_cwd(cwd, home)?;
            let worktree = worktree_of_cwd_skipping_claude_home(&absolute.to_string_lossy(), Some(home), git_at)?;
            let folder = if cwd.starts_with('~') { shorten_home(&worktree.dir, home) } else { worktree.dir };
            Some((row.key.clone(), folder))
        })
        .collect()
}

/// code-review 9 / reviewer 2: the panel's rows with each cwd (written with
/// `~` for `home`, or absolute) as its real path, and the root as its real
/// path, both written with `~` again — so the page's folder (`agentPanelFolder`,
/// a comparison of the words) is `.` or `src` for a symlinked root or one
/// under `/tmp` too. The second value is the listing's `root_display`. A path
/// that cannot be resolved stays as it is (only written with `~`).
pub fn with_real_paths(mut rows: Vec<AgentRow>, root: &Path, home: &str) -> (Vec<AgentRow>, String) {
    let real_home = Path::new(home)
        .canonicalize()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| home.to_string());
    let tilde = |path: &str| {
        let short = shorten_home(path, &real_home);
        if short == path {
            shorten_home(path, home)
        } else {
            short
        }
    };
    let real = |path: &Path| path.canonicalize().ok().map(|p| p.to_string_lossy().into_owned());
    for row in rows.iter_mut() {
        let Some(cwd) = row.cwd.as_deref() else { continue };
        if let Some(resolved) = absolute_cwd(cwd, home).and_then(|p| real(&p)) {
            row.cwd = Some(tilde(&resolved));
        }
    }
    let root_display = real(root).unwrap_or_else(|| root.to_string_lossy().into_owned());
    (rows, tilde(&root_display))
}

/// code-review 3: when `pid` started (ms since the epoch), from
/// `proc_pidinfo(PROC_PIDTBSDINFO)`; `None` when there is no such process.
pub fn process_started_ms(pid: i32) -> Option<u64> {
    if pid <= 0 {
        return None;
    }
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as libc::c_int;
    // SAFETY: an all-zero proc_bsdinfo is a valid value of this plain C struct.
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    // SAFETY: the buffer is exactly one proc_bsdinfo, and its size is passed.
    let written = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            &mut info as *mut libc::proc_bsdinfo as *mut libc::c_void,
            size,
        )
    };
    (written == size).then(|| info.pbi_start_tvsec * 1000 + info.pbi_start_tvusec / 1000)
}

/// A Codex in tmux whose pane the relay should watch: its terminal, the
/// tmux server it runs under and its own pid (the relay ends when it ends,
/// code-review 2 の 00).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RelayTarget {
    pub tty: String,
    pub server_pid: i32,
    pub codex_pid: i32,
}

/// The tmux server `pid` runs under: the first tmux up its parents.
pub fn tmux_server_of(pid: i32, facts_of: &dyn Fn(i32) -> Option<ProcessFacts>) -> Option<i32> {
    let mut current = pid;
    for _ in 0..MAX_WALK_DEPTH {
        if current <= 1 {
            return None;
        }
        let facts = facts_of(current)?;
        if facts.is_tmux() {
            return Some(current);
        }
        current = facts.parent;
    }
    None
}

/// The relay's files of one tmux server: a server's pane ids are never used
/// twice, so a file there belongs to that pane of that server.
fn server_dir(base: &Path, server_pid: i32) -> PathBuf {
    base.join(format!("tmux-{server_pid}"))
}

/// 周回0 の 2・契約11 の 6: attach the relay to the pane of each target —
/// only to a pane with no pipe (`pipe_relay_if_free`). Returns tty → the
/// file the pane's relay writes: a pane the relay was attached to now, or
/// one that already has a pipe and the relay's file (attached by an earlier
/// run of Vellis). A pane with someone else's pipe gets no file (the row
/// stays `? Unknown`). `exe` is this Vellis; the relay watches the target's
/// Codex (`relay_command_watching`), and a target without a usable pid gets
/// none.
pub fn attach_codex_relays(client: &TmuxClient, targets: &[RelayTarget], base: &Path, exe: &Path) -> HashMap<String, PathBuf> {
    let mut files = HashMap::new();
    if targets.is_empty() {
        return files;
    }
    let Ok(panes) = client.list_pane_ttys() else {
        return files;
    };
    for target in targets {
        let Some(pane) = pane_for_tty(&panes, &target.tty) else {
            continue;
        };
        let dir = server_dir(base, target.server_pid);
        let Some(file) = relay_file_for(&dir, &pane.pane_id) else {
            continue;
        };
        let Some(command) = relay_command_watching(exe, &file, target.codex_pid) else {
            continue;
        };
        if std::fs::create_dir_all(&dir).is_err() {
            continue;
        }
        match client.pipe_relay_if_free(&pane.pane_id, &command) {
            Ok(true) => {
                files.insert(target.tty.clone(), file);
            }
            Ok(false) if file.is_file() => {
                files.insert(target.tty.clone(), file);
            }
            Ok(false) | Err(_) => {}
        }
    }
    files
}

/// What the relay wrote to `file`, as a record changed when the file was
/// written. `None` when there is no such file, it is too long, or it holds
/// no Codex state.
pub fn read_relayed(file: &Path) -> Option<ProgramStatusRecord> {
    let meta = std::fs::metadata(file).ok()?;
    if !meta.is_file() || meta.len() > RELAY_MAX_BODY_BYTES as u64 {
        return None;
    }
    let changed_at_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let body = std::fs::read_to_string(file).ok()?;
    parse_relayed_status(&body, changed_at_ms)
}

// ---------------------------------------------------------------------------
// A press on a row (契約7)
// ---------------------------------------------------------------------------

/// 契約7 の 2 の 4: the pane of a tmux row could not be found.
pub const AGENT_PANE_NOT_FOUND_MESSAGE: &str = "Could not find the tmux pane of this agent.";

/// 契約7 の 4: a row running somewhere Vellis cannot show (`place` is the
/// place's title: `iTerm`, `Claude app`, `Other` …).
pub fn cannot_show_message(place: &str) -> String {
    format!("Running in {place} \u{2014} it can't be shown here.")
}

/// What a press on a row opens (契約7), decided from the row and the last
/// agents list only.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PanelOpenPlan {
    /// A Vellis terminal tab: bring its window and tab to the front.
    Terminal { session_id: u32 },
    /// A tmux pane: find it by its terminal and open its session.
    TmuxPane { tty: String },
    /// A background session: the `claude-attach` tab of `id`.
    Attach { id: String, name: String },
    /// Nothing opens; one line says why.
    Notice { text: String },
}

/// code-review 5: the key of the Background row of `rows` whose background
/// session (found the way of [`open_plan`]: by the row's pid, else its
/// session id) has the id `id`; `None` when there is none. A background
/// session's row in any of its forms counts (requirements.md #109: attached
/// from a tmux pane or outside tmux).
pub fn background_row_key(rows: &[AgentRow], sessions: &[ClaudeSession], id: &str) -> Option<String> {
    rows.iter()
        .filter(|row| row.origin.is_background_session())
        .find(|row| background_session_of(row, sessions).and_then(|s| s.id.as_deref()) == Some(id))
        .map(|row| row.key.clone())
}

/// code-review 2 の 1: the keys of the Background rows whose `claude-attach`
/// tab is shown in a window in front — of `shown` (window label, the
/// terminal its shown tab holds), those whose window is `focused` and whose
/// terminal `attach_of` names a background session id, by
/// [`background_row_key`], in the order of `shown` (one not found is left
/// out).
pub fn seen_background_keys(
    shown: &[(String, u32)],
    focused: &dyn Fn(&str) -> bool,
    attach_of: &dyn Fn(&str, u32) -> Option<String>,
    rows: &[AgentRow],
    sessions: &[ClaudeSession],
) -> Vec<String> {
    shown
        .iter()
        .filter(|(label, _)| focused(label))
        .filter_map(|(label, id)| attach_of(label, *id))
        .filter_map(|attach_id| background_row_key(rows, sessions, &attach_id))
        .collect()
}

/// 契約7: Vellis → its terminal; tmux → its pane (by tty; none → the fixed
/// line); Background → the attach of the id `claude agents --json` gave
/// (周回0 の 3), `None` when the list has no such session or the id has
/// another shape; any other place → one line. requirements.md #109 契約1・4:
/// a background session attached from a tmux pane is a tmux row (its
/// client's pane); one attached from no pane is a Background row.
pub fn open_plan(row: &AgentRow, sessions: &[ClaudeSession]) -> Option<PanelOpenPlan> {
    match &row.origin {
        Origin::Vellis { session_id, .. } => Some(PanelOpenPlan::Terminal { session_id: *session_id }),
        Origin::Tmux { tty, .. } | Origin::TmuxBackground { tty, .. } => Some(match tty.as_deref().filter(|t| !t.is_empty()) {
            Some(tty) => PanelOpenPlan::TmuxPane { tty: tty.to_string() },
            None => PanelOpenPlan::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() },
        }),
        Origin::Background { .. } | Origin::BackgroundOutsideTmux { .. } => {
            let id = background_session_of(row, sessions)?.id.clone()?;
            is_claude_attach_id(&id).then(|| PanelOpenPlan::Attach { id, name: row.name.clone() })
        }
        Origin::App { .. } | Origin::Other { .. } => Some(PanelOpenPlan::Notice {
            text: cannot_show_message(&row.origin.place_kind().title()),
        }),
    }
}

/// 契約11 の 2: the plan of the row `key` among the panel's rows (looked up
/// again in the latest list); a key that is not there → `None`.
pub fn plan_for_key(rows: &[AgentRow], key: &str, sessions: &[ClaudeSession]) -> Option<PanelOpenPlan> {
    rows.iter().find(|row| row.key == key).and_then(|row| open_plan(row, sessions))
}

/// 契約3 の 4: a pressed `Done` row is seen, the same as in the Agents window.
pub fn mark_pressed_read(state: &AgentsState, row: &AgentRow) {
    if matches!(row.status, RowStatus::Done) {
        state.mark_read(&row.key);
    }
}

/// What `agent_panel_open` answers: what the page does next.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum AgentPanelOpen {
    /// Rust brought the tab to the front (its window too).
    Shown,
    /// Open this tmux session the way of 要件95 契約6 (its pane is selected).
    Tmux { session: String },
    /// Open the `claude-attach` tab of `id`.
    Attach { id: String, name: String },
    /// Open nothing; show this line.
    Notice { text: String },
    /// The row is no longer in the list.
    Nothing,
}

/// What `agent_panel_open` answers (要件108 契約12): an [`AgentPanelOpen`],
/// flat, and for the panel of an ssh root's window that window's SSH machine
/// (`[user@]host[:port]` of its root, decided in Rust), where the page opens
/// the tmux session. A local root's answer is the [`AgentPanelOpen`]'s JSON
/// unchanged.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPanelOpenAnswer {
    #[serde(flatten)]
    pub open: AgentPanelOpen,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

impl From<AgentPanelOpen> for AgentPanelOpenAnswer {
    fn from(open: AgentPanelOpen) -> Self {
        AgentPanelOpenAnswer { open, host: None }
    }
}

/// What `agent_panel_list` answers (`AgentPanelListing` in
/// `src/lib/agents/agent-panel.ts`).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentPanelListing {
    /// The rows under the window's root (契約4).
    pub rows: Vec<AgentRow>,
    /// The root written as the rows' cwd are (with `~`); its JSON is the
    /// shown value, as the rows' cwd are (Issue #1047).
    #[serde(serialize_with = "serialize_shown")]
    pub root_display: String,
    pub home: String,
    /// An ssh root (要件108 契約11: the rows are that machine's).
    pub remote: bool,
    pub tmux_available: bool,
    pub claude_found: bool,
    pub codex_found: bool,
    /// Reading the agents failed (要件94 契約11's line).
    pub failure: Option<String>,
    /// The name the new-session field starts with (要件95 契約5 の 1).
    pub default_name: String,
}

/// What `agent_panel_list` answers (要件106 契約6 の 3): the listing as
/// before, and row key → the folder of the worktree that row runs in
/// ([`worktree_folders`]; `{}` when none). The listing's keys stay at the top
/// level. Issue #1047: the folders are shown sanitized, and `paths`
/// ([`copy_paths`] of the rows) is there when there is one.
#[derive(Clone, Debug)]
pub struct AgentPanelListAnswer {
    pub listing: AgentPanelListing,
    pub worktrees: BTreeMap<String, String>,
}

impl Serialize for AgentPanelListAnswer {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Wire<'a> {
            #[serde(flatten)]
            listing: &'a AgentPanelListing,
            worktrees: BTreeMap<&'a str, String>,
            #[serde(skip_serializing_if = "BTreeMap::is_empty")]
            paths: BTreeMap<&'a str, &'a str>,
        }
        Wire {
            listing: &self.listing,
            worktrees: self.worktrees.iter().map(|(key, folder)| (key.as_str(), sanitize_untrusted_text(folder))).collect(),
            paths: copy_paths(&self.listing.rows),
        }
        .serialize(serializer)
    }
}

// ---------------------------------------------------------------------------
// claude-attach (契約8)
// ---------------------------------------------------------------------------

/// The error of `claude_attach_open` when the background session is gone (the
/// page writes `Background session <name> is no longer running.`). The same
/// spelling as `src/lib/layout/claude-attach-tabs.ts`.
pub const CLAUDE_ATTACH_GONE_ERROR: &str = "claude-attach: the background session is gone";

/// The longest id `claude attach` is given (契約11 の 4).
const CLAUDE_ATTACH_ID_MAX_CHARS: usize = 64;

/// 契約11 の 4: letters, digits, `-` and `_` only, 1 to 64 of them, starting
/// with a letter or a digit (an id starting with `-` could be read as an
/// option of `claude attach`).
pub fn is_claude_attach_id(s: &str) -> bool {
    let mut bytes = s.bytes();
    let Some(first) = bytes.next() else { return false };
    s.len() <= CLAUDE_ATTACH_ID_MAX_CHARS
        && first.is_ascii_alphanumeric()
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// 契約8 の 2: the login shell's arguments that run `claude attach <id>`; the
/// path and the id are each one quoted word. An id of another shape → `None`.
pub fn claude_attach_args(claude: &Path, id: &str) -> Option<Vec<String>> {
    if !is_claude_attach_id(id) {
        return None;
    }
    let line = format!("exec {} attach {}", shell_quote(&claude.to_string_lossy()), shell_quote(id));
    Some(vec!["-l".to_string(), "-c".to_string(), line])
}

/// 契約8 の 5・契約11 の 4: whether `id` may be attached. An id of another
/// shape is refused; a list read (`Some`) without that background session →
/// [`CLAUDE_ATTACH_GONE_ERROR`]; no list (`None`: none could be read even
/// after waiting for the first read, `AgentsState::sessions_after_first_read`)
/// → the attach itself decides (a session is not lost because the list
/// cannot be read, e.g. without `claude`).
pub fn claude_attach_check(id: &str, sessions: Option<&[ClaudeSession]>) -> Result<(), String> {
    if !is_claude_attach_id(id) {
        return Err("Not a background session id.".to_string());
    }
    let Some(sessions) = sessions else { return Ok(()) };
    let listed = sessions
        .iter()
        .any(|s| s.is_background() && s.id.as_deref() == Some(id));
    if listed {
        Ok(())
    } else {
        Err(CLAUDE_ATTACH_GONE_ERROR.to_string())
    }
}

/// Which terminal sessions of which window are attached to which background
/// session (契約7 の 3: a press on its row shows that tab): the same table as
/// [`crate::tmux::TmuxState`]'s, with its `register`, `locate`,
/// `forget_terminal`, `forget_owner` and `retain_terminals`.
#[derive(Default)]
pub struct ClaudeAttachState(AttachedTerminals);

impl Deref for ClaudeAttachState {
    type Target = AttachedTerminals;

    fn deref(&self) -> &AttachedTerminals {
        &self.0
    }
}

// ---------------------------------------------------------------------------
// A new session (契約9)
// ---------------------------------------------------------------------------

/// 契約11 の 1: what the page may start — two words only.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentLaunchKind {
    Claude,
    Codex,
}

impl AgentLaunchKind {
    /// What 要件95 types into the new session's shell.
    pub fn tmux_launch(self) -> TmuxLaunch {
        match self {
            AgentLaunchKind::Claude => TmuxLaunch::Claude,
            AgentLaunchKind::Codex => TmuxLaunch::Codex,
        }
    }
}

/// requirements.md #113 契約2: the tmux session name taken from the
/// background session `id`'s `name` in `sessions`, cleaned as a new
/// session's name (before numbering); `None` when it has no name, or none
/// that survives the cleaning. Shared by this Mac's
/// [`attach_background_in_tmux`] and an ssh root's machine
/// (`remote::remote_background_attach_name`, requirements.md #109 ステージ2).
pub(crate) fn background_session_tmux_name(id: &str, sessions: &[ClaudeSession]) -> Option<String> {
    sessions
        .iter()
        .find(|s| s.is_background() && s.id.as_deref() == Some(id))
        .and_then(|s| s.name.as_deref())
        // requirements.md #113 判断 18: tmux reads `;` and `\` in an
        // argument and `#` as a format; only for a name taken from a
        // background session, they become `-` first.
        .map(|name| name.replace([';', '\\', '#'], "-"))
        .and_then(|name| sanitize_tmux_session_name(&name))
}

/// requirements.md #109 契約4: attach the background session `id` inside a
/// new tmux session of `root`. The id must pass [`claude_attach_check`]
/// against `sessions` (its shape, and a background session of the list);
/// else nothing starts. The session is named after the background session
/// (requirements.md #113 契約2: its `name` in `claude agents --json`, cleaned
/// and numbered the way of 要件95 契約5 の 1); when it has no name, or none
/// that survives the cleaning, after the root's folder name as before. It is
/// made in `root`, and `claude attach <id>` is typed into its shell (要件95 契約5 の 4: the
/// fixed `claude`; the id has the checked shape, letters, digits, `-` and `_`
/// only). The answer is (the session's id, its name), as
/// [`create_agent_session`]'s.
pub fn attach_background_in_tmux(client: &TmuxClient, root: &Path, id: &str, sessions: &[ClaudeSession]) -> Result<(String, String), String> {
    claude_attach_check(id, Some(sessions))?;
    let base = background_session_tmux_name(id, sessions)
        .unwrap_or_else(|| root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let names = client.list_sessions()?;
    let taken: Vec<&str> = names.iter().map(|s| s.name.as_str()).collect();
    let name = default_tmux_session_name(&base, &taken);
    let session = client.create_session(&name, root, TmuxLaunch::Shell)?;
    if let Err(error) = client.send_line(&session, &format!("claude attach {id}")) {
        // 仕上げの 3 回目 指摘8: no empty shell session is left behind. Only
        // the session made here is ended, by its id (not by its name).
        return Err(match client.kill_session(&session) {
            Ok(()) => error,
            Err(kill_error) => format!("{error} (the session made for it could not be ended: {kill_error})"),
        });
    }
    Ok((session, name))
}

/// 仕上げの 2 回目 指摘5: how long after a press made a tmux session for a
/// background id a press with no pane attached to the id still opens that
/// session instead of making another — a double click, and the moment before
/// the new shell's `claude attach <id>` shows under the pane. After it, the
/// session made is taken as left (its `claude attach` ended): a new one is
/// made, and nothing is typed into the old shell.
pub const BACKGROUND_ATTACH_GRACE: Duration = Duration::from_secs(10);

/// A tmux session made by [`BackgroundTmuxAttaches::attach`] for one id.
struct MadeSession {
    /// tmux's id of the session (its name may change).
    session_id: String,
    /// The press that made it.
    at: Instant,
}

/// code-review 指摘2: the tmux sessions this Vellis made to attach background
/// sessions in ([`attach_background_in_tmux`]), so that pressing the same row
/// again — twice before the list is read again, or at the same time — opens
/// the session already made instead of making another. Kept by the app
/// (Tauri's `manage`).
#[derive(Default)]
pub struct BackgroundTmuxAttaches {
    /// Background id → the tmux session made for it. One lock per id: an
    /// id's press waits for the one before it.
    made: Mutex<HashMap<String, Arc<Mutex<Option<MadeSession>>>>>,
    /// 仕上げの 2 回目 指摘6: held from choosing a name to making the session,
    /// across ids, so two ids of one root never choose the same name. Taken
    /// only while an id's lock is held (never the other way round).
    making: Mutex<()>,
}

/// A lock whose holder panicked still guards a usable value.
fn lock_ignoring_poison<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl BackgroundTmuxAttaches {
    /// The tmux session to open for the background session `id`, pressed at
    /// `now`. The id must pass [`claude_attach_check`] against `sessions`
    /// first (else nothing is selected, opened or made).
    ///
    /// - `attached_in` (the pane a `claude attach <id>` runs under, read
    ///   again at the press): that pane is selected (its window, then the
    ///   pane, as a tmux row's press) and its session is the answer. Nothing
    ///   is made. A pane gone before it is selected is taken as no pane.
    /// - Else the session made before for `id` when it is still there and
    ///   was made less than [`BACKGROUND_ATTACH_GRACE`] before `now`.
    /// - Else a new one is made by [`attach_background_in_tmux`] (one name
    ///   chosen and made at a time, across ids), made at `now`.
    pub fn attach(
        &self,
        client: &TmuxClient,
        root: &Path,
        id: &str,
        sessions: &[ClaudeSession],
        attached_in: Option<&AttachedPane>,
        now: Instant,
    ) -> Result<String, String> {
        claude_attach_check(id, Some(sessions))?;
        if let Some(pane) = attached_in {
            if let Some(name) = select_attached_pane(client, pane)? {
                return Ok(name);
            }
        }
        let slot = Arc::clone(lock_ignoring_poison(&self.made).entry(id.to_string()).or_default());
        let mut made = lock_ignoring_poison(&slot);
        if let Some(before) = made.as_ref().filter(|m| now.saturating_duration_since(m.at) < BACKGROUND_ATTACH_GRACE) {
            if let Some(live) = client.list_sessions()?.into_iter().find(|s| s.id == before.session_id) {
                return Ok(live.name);
            }
        }
        let (session_id, name) = {
            let _making = lock_ignoring_poison(&self.making);
            attach_background_in_tmux(client, root, id, sessions)?
        };
        *made = Some(MadeSession { session_id, at: now });
        Ok(name)
    }
}

/// 仕上げの 2 回目 指摘7: select the pane a `claude attach <id>` runs under
/// (by its terminal, as [`TmuxClient::select_agent_pane`]); its session's
/// name now. `None` when the pane is gone. Without its terminal the pane
/// cannot be told apart: its session is opened as it is, when still there.
fn select_attached_pane(client: &TmuxClient, pane: &AttachedPane) -> Result<Option<String>, String> {
    match pane.tty.as_deref() {
        Some(tty) => Ok(client.select_agent_pane(tty)?.map(|selected| selected.session_name)),
        None => Ok(client.session_id_by_name(&pane.session)?.map(|_| pane.session.clone())),
    }
}

/// 契約9 の 2・3: a new session named `name` (cleaned by 要件95's rules) in
/// `root`, running the agent — the way of 要件95 契約5. The answer is
/// (the session's id, its name).
pub fn create_agent_session(client: &TmuxClient, name: &str, root: &Path, kind: AgentLaunchKind) -> Result<(String, String), String> {
    let clean = sanitize_tmux_session_name(name).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    if client.session_id_by_name(&clean)?.is_some() {
        return Err(session_exists_message(&clean));
    }
    let id = client.create_session(&clean, root, kind.tmux_launch())?;
    Ok((id, clean))
}
