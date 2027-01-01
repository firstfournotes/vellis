//! tmux sessions under the window's root (requirements.md #95).
//!
//! Vellis lists the sessions of the user's tmux server, makes new ones and
//! attaches a terminal tab to one. tmux is a system command: it is found once
//! through the login shell (契約3 の 1) and always started with an argument
//! array built here, never through a shell — except the attach, which runs in
//! the login shell of a terminal tab (契約6 の 3) with every word quoted.
//!
//! Sessions are always addressed by their id (`$4`), looked up by the exact
//! name each time (契約6 の 5): tmux reads `:` and `.` in a target as the
//! window and pane separators and matches names by prefix.
//!
//! Nothing here changes the user's tmux configuration (契約12 の 4).

use std::collections::{BTreeSet, HashMap};
use std::os::unix::fs::PermissionsExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::agents::table::{sanitize_untrusted_text, AgentRow};
use crate::sessions::{parse_active_pane_pids, parse_pane_session_ids, ACTIVE_PANE_PIDS_FORMAT, CLIENT_SESSION_IDS_FORMAT, PANE_SESSION_IDS_FORMAT};

pub mod claude_rename;
pub mod remote;
use crate::terminal::{
    apple_locale, available_locales, default_lang, ensure_lang, shell_quote, STRIPPED_ENV, STRIPPED_ENV_PREFIXES,
};

/// Where tmux is looked for when the login shell does not know it (契約3 の 1).
pub const TMUX_FALLBACK_PATHS: [&str; 2] = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux"];
/// The panel's notice when tmux is missing (契約3 の 3・契約8 の 3).
pub const TMUX_NOT_INSTALLED_MESSAGE: &str = "tmux is not installed.";
/// The second line of that notice.
pub const TMUX_INSTALL_HINT: &str = "Install it with: brew install tmux";
/// The panel's notice for an ssh root (契約10).
pub const TMUX_REMOTE_ROOT_MESSAGE: &str = "tmux sessions are not available for remote folders.";
/// No session under the root (契約3 の 4).
pub const TMUX_EMPTY_IN_FOLDER_MESSAGE: &str = "No tmux sessions in this folder.";
/// No session at all (Show All).
pub const TMUX_EMPTY_MESSAGE: &str = "No tmux sessions.";
/// The name became empty (契約5 の 2).
pub const TMUX_EMPTY_NAME_MESSAGE: &str = "Enter a session name.";
/// The most lines one wheel event scrolls (契約6 の 6; `TMUX_WHEEL_MAX_LINES` in TS).
pub const TMUX_SCROLL_MAX_LINES: u32 = 50;
/// A pane title longer than this is cut, ending with `…` (契約4 の 3).
pub const TITLE_MAX_CHARS: usize = 60;
/// 契約6 の 1: tells the window holding a session's tab to bring that tab to
/// the front (`TMUX_REVEAL_TAB_EVENT` in TS). Payload [`TmuxRevealTab`].
pub const TMUX_REVEAL_TAB_EVENT: &str = "tmux_reveal_tab";

/// The payload of [`TMUX_REVEAL_TAB_EVENT`]: the terminal session whose tab to show.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TmuxRevealTab {
    pub terminal_id: u32,
}
/// 契約14 の 5: tells every window that a session was renamed, so that its
/// tabs follow (`TMUX_SESSION_RENAMED_EVENT` in TS). Payload [`TmuxSessionRenamed`].
pub const TMUX_SESSION_RENAMED_EVENT: &str = "tmux_session_renamed";

/// requirements.md #116 契約6: tells every window that Rename Session… left
/// the Claude Code of some pane with its old name, and why
/// (`TMUX_CLAUDE_RENAME_HELD_EVENT` in TS). Payload
/// [`claude_rename::ClaudeRenameReport`]; sent only when a pane was held.
/// The page that renamed tells its own rename by `from`.
pub const TMUX_CLAUDE_RENAME_HELD_EVENT: &str = "tmux_claude_rename_held";

/// The payload of [`TMUX_SESSION_RENAMED_EVENT`]: the old and the new name.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TmuxSessionRenamed {
    pub from: String,
    pub to: String,
}

/// Issue #1073 判断 6: tells every window that the panes Rename Session…
/// typed `/rename` into have new titles (or that the watch gave up after
/// [`claude_rename::CLAUDE_RETITLE_WAIT_LIMIT`]), so that the Sessions panels
/// read their lists again (`TMUX_PANES_RETITLED_EVENT` in TS). Payload
/// [`TmuxPanesRetitled`].
pub const TMUX_PANES_RETITLED_EVENT: &str = "tmux_panes_retitled";

/// The payload of [`TMUX_PANES_RETITLED_EVENT`]: the panes watched.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TmuxPanesRetitled {
    pub panes: Vec<String>,
}
/// How long a new session's shell may take to draw its prompt before the
/// launch is typed anyway.
pub const SHELL_READY_TIMEOUT: Duration = Duration::from_secs(3);
/// How often a new session's pane is looked at while waiting for its prompt.
const SHELL_POLL_INTERVAL: Duration = Duration::from_millis(50);
/// The prompt counts as drawn once the pane stayed the same this many looks in a row.
const SHELL_QUIET_POLLS: u32 = 3;
/// `list-sessions -F`.
pub const LIST_SESSIONS_FORMAT: &str =
    "#{session_id}\t#{session_name}\t#{session_path}\t#{session_attached}\t#{session_activity}";
/// `list-panes -a -F`. The title comes last: it may hold tabs.
pub const LIST_PANES_FORMAT: &str =
    "#{session_id}\t#{pane_current_path}\t#{window_active}\t#{pane_active}\t#{pane_title}";
/// `list-panes -a -F` for the Agents window (Issue #963): the pane's process
/// and the name of its session. The name comes last: it may hold spaces.
pub const PANE_SESSIONS_FORMAT: &str = "#{pane_pid} #{session_name}";
/// `list-panes -a -F` for the Agents window (requirements.md #109 契約2): the
/// pane's process, the name of its session and its title, by tabs. The title
/// comes last: it may hold tabs.
pub const PANE_TITLES_FORMAT: &str = "#{pane_pid}\t#{session_name}\t#{pane_title}";
/// `list-panes -a -F` for the tabs (requirements.md #134 契約1): whether the
/// pane is the selected one (the active pane of the active window), its
/// process and the name of its session, by tabs.
pub const SELECTED_PANES_FORMAT: &str = "#{window_active}\t#{pane_active}\t#{pane_pid}\t#{session_name}";
/// `list-panes -a -F` for the Agents panel (requirements.md #102 契約7 の 2):
/// a pane's terminal and the ids of its session, window and pane.
pub const PANE_TTYS_FORMAT: &str = "#{pane_tty} #{session_id} #{window_id} #{pane_id}";
/// The format of `list-panes -a` that gives each pane's process and id
/// (requirements.md #110 契約5: the pane of a `claude attach` client).
pub const PANE_PIDS_FORMAT: &str = "#{pane_pid} #{pane_id}";

/// `A session named <name> already exists.` (契約5 の 2).
pub fn session_exists_message(name: &str) -> String {
    format!("A session named {name} already exists.")
}

/// `tmux session <name> no longer exists.` (契約8 の 2).
pub fn session_gone_message(name: &str) -> String {
    format!("tmux session {name} no longer exists.")
}

// ---------------------------------------------------------------------------
// Names and ids
// ---------------------------------------------------------------------------

/// 契約5 の 2: `:` `.`, white space and control characters become `-`; so
/// does `#` (Issue #1045: it starts a tmux format, and tmux expands the name
/// given to `new-session -s` and `rename-session`). The `-` at both ends go.
/// `None` when nothing is left.
pub fn sanitize_tmux_session_name(raw: &str) -> Option<String> {
    let replaced: String = raw
        .chars()
        .map(|c| {
            if matches!(c, ':' | '.' | '#') || c.is_whitespace() || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let trimmed = replaced.trim_matches('-');
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

/// 契約5 の 1: the folder's name (sanitized; `tmux` when that is empty), or
/// the first free `-2`, `-3`, ….
///
/// Issue #1048: the name is shown (the panel's default name), so the
/// characters [`sanitize_untrusted_text`] drops (direction and invisible
/// characters, joiners outside emoji and joining scripts) are dropped too.
/// [`sanitize_tmux_session_name`] runs first so control characters and
/// whitespace still become `-` (`tab\there` → `tab-here`); its `-` at the ends
/// are trimmed again after dropping, and the `-2` check uses the dropped name.
pub fn default_tmux_session_name(folder_name: &str, existing: &[&str]) -> String {
    let base = sanitize_tmux_session_name(folder_name)
        .map(|name| sanitize_untrusted_text(&name).trim_matches('-').to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "tmux".to_string());
    if !existing.contains(&base.as_str()) {
        return base;
    }
    (2u32..)
        .map(|n| format!("{base}-{n}"))
        .find(|candidate| !existing.contains(&candidate.as_str()))
        .expect("some suffix is free")
}

/// `sigil` and one or more digits, nothing else (the shape of tmux's ids).
fn sigil_digits(s: &str, sigil: char) -> bool {
    s.strip_prefix(sigil)
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
}

/// 契約11 の 3: `$` and one or more digits, nothing else.
pub fn is_tmux_session_id(s: &str) -> bool {
    sigil_digits(s, '$')
}

/// 要件102 契約11 の 3: `@` and one or more digits, nothing else.
pub fn is_tmux_window_id(s: &str) -> bool {
    sigil_digits(s, '@')
}

/// 要件102 契約11 の 3: `%` and one or more digits, nothing else.
pub fn is_tmux_pane_id(s: &str) -> bool {
    sigil_digits(s, '%')
}

// ---------------------------------------------------------------------------
// Scope (契約4 の 1)
// ---------------------------------------------------------------------------

pub(crate) fn has_parent_dir(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

/// The real path: the path itself canonicalized, or — when it is gone — its
/// nearest existing ancestor canonicalized with the rest joined back.
fn resolve(path: &Path) -> PathBuf {
    if let Ok(real) = path.canonicalize() {
        return real;
    }
    let mut rest: Vec<&std::ffi::OsStr> = Vec::new();
    let mut current = path;
    while let Some(parent) = current.parent() {
        if let Some(name) = current.file_name() {
            rest.push(name);
        }
        if let Ok(real) = parent.canonicalize() {
            let mut out = real;
            for name in rest.iter().rev() {
                out.push(name);
            }
            return out;
        }
        current = parent;
    }
    path.to_path_buf()
}

/// Whether `path` is the root or under it (契約4 の 1): both resolved to real
/// paths first, compared component by component; any `..` is refused.
pub fn path_within_root(root: &Path, path: &Path) -> bool {
    if has_parent_dir(path) || has_parent_dir(root) {
        return false;
    }
    resolve(path).starts_with(resolve(root))
}

/// The session's own folder or any of its panes' folders is under the root.
pub fn session_in_scope(root: &Path, session_path: &Path, pane_paths: &[PathBuf]) -> bool {
    path_within_root(root, session_path) || pane_paths.iter().any(|p| path_within_root(root, p))
}

// ---------------------------------------------------------------------------
// Listing (契約4 の 3・4)
// ---------------------------------------------------------------------------

/// One line of [`LIST_SESSIONS_FORMAT`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TmuxSessionInfo {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    pub attached: u32,
    pub activity: i64,
}

/// One line of [`LIST_PANES_FORMAT`]. `active` = the active pane of the
/// active window.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TmuxPaneInfo {
    pub session_id: String,
    pub current_path: PathBuf,
    pub title: String,
    pub active: bool,
}

/// The output of `list-sessions -F LIST_SESSIONS_FORMAT`; lines of another
/// shape are skipped.
pub fn parse_list_sessions(out: &str) -> Vec<TmuxSessionInfo> {
    out.lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split('\t').collect();
            let [id, name, path, attached, activity] = fields.as_slice() else {
                return None;
            };
            if !is_tmux_session_id(id) {
                return None;
            }
            Some(TmuxSessionInfo {
                id: id.to_string(),
                name: unescape_tmux_name(name),
                path: PathBuf::from(path),
                attached: attached.trim().parse().ok()?,
                activity: activity.trim().parse().ok()?,
            })
        })
        .collect()
}

fn flag(s: &str) -> Option<bool> {
    match s.trim() {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    }
}

/// The output of `list-panes -a -F LIST_PANES_FORMAT`. The title is all that
/// follows the fourth tab (it may hold tabs itself, or be missing).
pub fn parse_list_panes(out: &str) -> Vec<TmuxPaneInfo> {
    out.lines()
        .filter_map(|line| {
            let mut fields = line.splitn(5, '\t');
            let id = fields.next()?;
            let path = fields.next()?;
            let window_active = flag(fields.next()?)?;
            let pane_active = flag(fields.next()?)?;
            let title = fields.next().unwrap_or("");
            if !is_tmux_session_id(id) {
                return None;
            }
            Some(TmuxPaneInfo {
                session_id: id.to_string(),
                current_path: PathBuf::from(path),
                title: unescape_tmux_name(title),
                active: window_active && pane_active,
            })
        })
        .collect()
}

/// The output of `list-panes -a -F PANE_SESSIONS_FORMAT` (Issue #963): pane
/// pid → session name. Each line is cut at its first space (the name may
/// hold spaces); a line whose pid is not a number, or with no name, is
/// skipped.
pub fn parse_pane_sessions(out: &str) -> HashMap<i32, String> {
    out.lines()
        .filter_map(|line| {
            let (pid, name) = line.split_once(' ')?;
            let pid = pid.parse::<i32>().ok()?;
            let name = name.trim_end_matches('\r');
            (!name.trim().is_empty()).then(|| (pid, unescape_tmux_name(name)))
        })
        .collect()
}

/// A pane's tmux session and title (requirements.md #109 契約2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TmuxPaneTitle {
    pub session_name: String,
    pub title: String,
}

/// The output of `list-panes -a -F PANE_TITLES_FORMAT`: pane pid → its
/// session's name and its title, whole. A line whose pid is not a number, or
/// with no name, is skipped.
pub fn parse_pane_titles(out: &str) -> HashMap<i32, TmuxPaneTitle> {
    out.lines()
        .filter_map(|line| {
            let mut fields = line.trim_end_matches('\r').splitn(3, '\t');
            let pid = fields.next()?.parse::<i32>().ok()?;
            let session_name = fields.next()?;
            let title = fields.next().unwrap_or_default();
            (!session_name.trim().is_empty())
                .then(|| (pid, TmuxPaneTitle { session_name: unescape_tmux_name(session_name), title: unescape_tmux_name(title) }))
        })
        .collect()
}

/// One line of [`SELECTED_PANES_FORMAT`]: whether the pane is selected, its
/// process and its session's name. `None` for another shape.
pub(crate) fn selected_pane_line(line: &str) -> Option<(bool, i32, String)> {
    let fields: Vec<&str> = line.split('\t').collect();
    let [window_active, pane_active, pid, name] = fields.as_slice() else {
        return None;
    };
    let pid = pid.parse::<i32>().ok()?;
    (!name.is_empty()).then(|| (*window_active == "1" && *pane_active == "1", pid, unescape_tmux_name(name)))
}

/// The output of `list-panes -a -F SELECTED_PANES_FORMAT`: each session's name
/// → the process of its selected pane. A line of another shape is skipped.
fn parse_selected_panes(out: &str) -> HashMap<String, i32> {
    out.lines().filter_map(selected_pane_line).filter(|(selected, ..)| *selected).map(|(_, pid, name)| (name, pid)).collect()
}

/// The pane of an agent, selected in its window (requirements.md #102 契約7
/// の 2): the session to open, and where in it the agent runs.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TmuxAgentPane {
    pub session_id: String,
    pub session_name: String,
    pub window_id: String,
    pub pane_id: String,
}

/// One line of [`PANE_TTYS_FORMAT`] (requirements.md #102 契約7 の 2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TmuxPaneTty {
    /// `/dev/ttysNNN`.
    pub tty: String,
    pub session_id: String,
    pub window_id: String,
    pub pane_id: String,
}

/// The output of `list-panes -a -F PANE_TTYS_FORMAT`: the lines of four
/// words whose terminal is under `/dev/` and whose ids have their shapes;
/// any other line is skipped.
pub fn parse_pane_ttys(out: &str) -> Vec<TmuxPaneTty> {
    out.lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let [tty, session_id, window_id, pane_id] = fields.as_slice() else {
                return None;
            };
            let well_formed = tty.starts_with("/dev/")
                && tty.len() > "/dev/".len()
                && is_tmux_session_id(session_id)
                && is_tmux_window_id(window_id)
                && is_tmux_pane_id(pane_id);
            well_formed.then(|| TmuxPaneTty {
                tty: tty.to_string(),
                session_id: session_id.to_string(),
                window_id: window_id.to_string(),
                pane_id: pane_id.to_string(),
            })
        })
        .collect()
}

/// The output of `list-panes -a -F PANE_PIDS_FORMAT`: the pane id of each
/// pane process, from the lines of two words whose pid is a number and whose
/// pane id has its shape; any other line is skipped.
pub fn parse_pane_pids(out: &str) -> HashMap<i32, String> {
    out.lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let (Some(pid), Some(pane_id), None) = (fields.next(), fields.next(), fields.next()) else {
                return None;
            };
            let pid = pid.parse::<i32>().ok()?;
            is_tmux_pane_id(pane_id).then(|| (pid, pane_id.to_string()))
        })
        .collect()
}

/// The pane whose terminal is `tty`, written as `ps` does (`ttys031`) or as
/// tmux does (`/dev/ttys031`).
pub fn pane_for_tty<'a>(panes: &'a [TmuxPaneTty], tty: &str) -> Option<&'a TmuxPaneTty> {
    if tty.is_empty() {
        return None;
    }
    let full = if tty.starts_with("/dev/") { tty.to_string() } else { format!("/dev/{tty}") };
    panes.iter().find(|p| p.tty == full)
}

/// Where a session is open (契約4 の 3).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OpenedWhere {
    /// In a tab of this Vellis.
    Here,
    /// By some other client only.
    Elsewhere,
    /// Nowhere.
    None,
}

/// A Vellis tab wins over the other clients.
pub fn opened_where(attached: u32, vellis_clients: u32) -> OpenedWhere {
    if vellis_clients > 0 {
        OpenedWhere::Here
    } else if attached > 0 {
        OpenedWhere::Elsewhere
    } else {
        OpenedWhere::None
    }
}

/// The pane title as shown: control characters dropped, trimmed, cut to
/// [`TITLE_MAX_CHARS`] with `…`. `None` when empty.
pub fn clean_pane_title(title: &str) -> Option<String> {
    let kept: String = title.chars().filter(|c| !c.is_control()).collect();
    let trimmed = kept.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.chars().count() <= TITLE_MAX_CHARS {
        return Some(trimmed.to_string());
    }
    let head: String = trimmed.chars().take(TITLE_MAX_CHARS - 1).collect();
    Some(format!("{}…", head.trim_end()))
}

/// The folder as shown: relative to the root (`.` for the root itself);
/// outside it, from home (`~`), else the absolute path. Without a root (a
/// window with no folder), from home or absolute only.
pub fn folder_label(root: Option<&Path>, path: &Path, home: &Path) -> String {
    let real = resolve(path);
    if !has_parent_dir(path) {
        // A window without a root (the history picker) labels from home only.
        if let Some(Ok(rel)) = root.map(|root| real.strip_prefix(resolve(root))) {
            return if rel.as_os_str().is_empty() { ".".to_string() } else { rel.display().to_string() };
        }
        if let Ok(rel) = real.strip_prefix(resolve(home)) {
            return if rel.as_os_str().is_empty() { "~".to_string() } else { format!("~/{}", rel.display()) };
        }
    }
    path.display().to_string()
}

/// `just now` / `N min ago` / `N h ago` / `N d ago`.
pub fn format_age(now: i64, activity: i64) -> String {
    let seconds = now.saturating_sub(activity);
    if seconds < 60 {
        "just now".to_string()
    } else if seconds < 3600 {
        format!("{} min ago", seconds / 60)
    } else if seconds < 86_400 {
        format!("{} h ago", seconds / 3600)
    } else {
        format!("{} d ago", seconds / 86_400)
    }
}

/// One row of the panel (`TmuxSessionRow` in `src/lib/tmux-panel.ts`).
///
/// requirements.md #111: `path` is the folder of the front pane (the active
/// pane of the active window, else the first pane) as tmux gave it, or the
/// session's own folder when there is no pane or its folder is empty (Copy
/// Folder Path, 契約14). `agents` are the agents running in the session's
/// panes ([`crate::sessions::attach_session_agents`]); none when the row is
/// made, and the JSON has no `agents` key while there are none.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct TmuxSessionRow {
    pub id: String,
    pub name: String,
    pub title: Option<String>,
    pub folder: String,
    pub opened: OpenedWhere,
    pub activity: i64,
    pub age: String,
    pub path: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub agents: Vec<AgentRow>,
}

/// requirements.md #111 契約14: the folder of the front pane `front` (as tmux
/// gave it), or the session's own folder when there is no pane or its folder
/// is empty.
pub(crate) fn front_folder<'a>(s: &'a TmuxSessionInfo, front: Option<&'a TmuxPaneInfo>) -> &'a Path {
    match front {
        Some(p) if !p.current_path.as_os_str().is_empty() => &p.current_path,
        _ => &s.path,
    }
}

/// 契約4: the rows in scope (all of them with `show_all`), with the active
/// pane's title and folder, newest activity first (then by name).
pub fn build_rows(
    sessions: &[TmuxSessionInfo],
    panes: &[TmuxPaneInfo],
    root: Option<&Path>,
    home: &Path,
    now: i64,
    show_all: bool,
    vellis_clients: &HashMap<String, u32>,
) -> Vec<TmuxSessionRow> {
    let mut rows: Vec<TmuxSessionRow> = sessions
        .iter()
        .filter_map(|s| {
            let own: Vec<&TmuxPaneInfo> = panes.iter().filter(|p| p.session_id == s.id).collect();
            if !show_all {
                // Nothing is under a missing root.
                let root = root?;
                let pane_paths: Vec<PathBuf> = own.iter().map(|p| p.current_path.clone()).collect();
                if !session_in_scope(root, &s.path, &pane_paths) {
                    return None;
                }
            }
            let front = own.iter().find(|p| p.active).or_else(|| own.first()).copied();
            let folder_path = front.map(|p| p.current_path.as_path()).unwrap_or(&s.path);
            Some(session_row(s, front, folder_label(root, folder_path, home), now, vellis_clients))
        })
        .collect();
    rows.sort_by(newest_first);
    rows
}

/// A session's row (this Mac's and an ssh root's): the parts that differ
/// (the front pane `front` and the folder label) are the caller's. The title is
/// the front pane's; `path` is its folder (契約14: [`front_folder`]).
pub(crate) fn session_row(
    s: &TmuxSessionInfo,
    front: Option<&TmuxPaneInfo>,
    folder: String,
    now: i64,
    vellis_clients: &HashMap<String, u32>,
) -> TmuxSessionRow {
    TmuxSessionRow {
        id: s.id.clone(),
        name: s.name.clone(),
        title: front.and_then(|p| clean_pane_title(&p.title)),
        folder,
        opened: opened_where(s.attached, vellis_clients.get(&s.id).copied().unwrap_or(0)),
        activity: s.activity,
        age: format_age(now, s.activity),
        path: copyable_path(front_folder(s, front)),
        agents: Vec::new(),
    }
}

/// 要件111 (P8)・Issue #1222: the folder handed to Copy Folder Path — empty
/// when it has a character [`sanitize_untrusted_text`] drops (control,
/// direction and invisible characters, joiners outside emoji and joining
/// scripts), so none reaches the clipboard (the menu shows the folder as
/// unknown). Never the path without the character: that folder may not exist.
fn copyable_path(path: &Path) -> String {
    let path = path.to_string_lossy();
    if sanitize_untrusted_text(&path) != path {
        String::new()
    } else {
        path.into_owned()
    }
}

/// The rows' order: newest activity first, then by name.
pub(crate) fn newest_first(a: &TmuxSessionRow, b: &TmuxSessionRow) -> std::cmp::Ordering {
    b.activity.cmp(&a.activity).then_with(|| a.name.cmp(&b.name))
}

// ---------------------------------------------------------------------------
// Arguments (契約5 の 4・契約6 の 3・6・契約9 の 2)
// ---------------------------------------------------------------------------

/// What a new session starts (契約5 の 3). The page sends one of the three
/// words; the command line is Rust's own fixed string.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TmuxLaunch {
    Shell,
    Claude,
    Codex,
}

impl TmuxLaunch {
    /// The line typed into the new session's shell (none for the shell).
    pub fn command_line(self) -> Option<&'static str> {
        match self {
            TmuxLaunch::Shell => None,
            TmuxLaunch::Claude => Some("claude"),
            TmuxLaunch::Codex => Some("codex"),
        }
    }

    /// requirements.md #113 契約1・4 (判断 15): the fixed line typed into the
    /// shell of a new local session (none for the shell). Claude Code takes
    /// the session's name from [`CLAUDE_NAME_ENV`], which `new-session -e`
    /// put in the session's environment ([`new_session_args_for`]): the name
    /// itself never goes through the shell's parsing. Codex has no way to be
    /// named at start and stays `codex`.
    pub fn launch_line(self) -> Option<&'static str> {
        match self {
            TmuxLaunch::Claude => Some(CLAUDE_LAUNCH_LINE),
            other => other.command_line(),
        }
    }
}

/// [`CLAUDE_NAME_ENV`] as a literal, for the fixed commands (`concat!`).
macro_rules! claude_name_env {
    () => {
        "VELLIS_CLAUDE_NAME"
    };
}
pub(crate) use claude_name_env;

/// [`CLAUDE_LAUNCH_LINE`] as a literal, for the fixed commands (`concat!`).
macro_rules! claude_launch_line {
    () => {
        concat!("claude --name \"$", claude_name_env!(), "\"")
    };
}
pub(crate) use claude_launch_line;

/// requirements.md #113 判断 15: the variable that carries the tmux session's
/// name to Claude Code's `--name` (set by `new-session -e`).
pub const CLAUDE_NAME_ENV: &str = claude_name_env!();

/// `claude --name "$VELLIS_CLAUDE_NAME"`: one word in sh, bash, zsh and fish,
/// and its value is not parsed again.
const CLAUDE_LAUNCH_LINE: &str = claude_launch_line!();

/// The wheel's direction (契約6 の 6).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ScrollDirection {
    Up,
    Down,
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// `s` with each `#` as `##`, so tmux reads it as the text it is (Issue
/// #1045: tmux expands the start folder given to `new-session -c` as a
/// format — `#{pid}` becomes a value, `#(…)` runs and goes). `%` is left as
/// it is; tmux does not expand it there.
pub fn escape_tmux_format(s: &str) -> String {
    s.replace('#', "##")
}

/// `text` with a last `;` as `\;` (Issue #1050): tmux reads an argument that
/// ends in `;` as the end of a command and drops the `;`; `\;` keeps it.
/// Any other `;` is left as it is.
pub fn tmux_literal_arg(text: &str) -> String {
    match text.strip_suffix(';') {
        Some(head) => format!("{head}\\;"),
        None => text.to_string(),
    }
}

/// A session name or a pane title as tmux answers it, read back (Issues
/// #1050, #1081): tmux writes each `\` of either as `\\`, so each `\\` (from
/// the left, two at a time) becomes `\`. Any other `\` is left as it is.
/// Call it once, where the answer is read: a second time would take a `\`
/// of the name or title itself.
pub fn unescape_tmux_name(listed: &str) -> String {
    let mut name = String::with_capacity(listed.len());
    let mut chars = listed.chars().peekable();
    while let Some(c) = chars.next() {
        name.push(c);
        if c == '\\' && chars.peek() == Some(&'\\') {
            chars.next();
        }
    }
    name
}

/// `name` as tmux answers it (each `\` as `\\`); [`unescape_tmux_name`] reads
/// it back.
pub(crate) fn escape_tmux_name(name: &str) -> String {
    name.replace('\\', "\\\\")
}

/// `new-session -d -P -F '#{session_id}' -s <name> -c <cwd>`; the start
/// folder goes through [`escape_tmux_format`] (the `-F` value is a format
/// meant to be expanded and stays as it is).
pub fn new_session_args(name: &str, cwd: &Path) -> Vec<String> {
    let cwd = tmux_literal_arg(&escape_tmux_format(&cwd.to_string_lossy()));
    strings(&["new-session", "-d", "-P", "-F", "#{session_id}", "-s", &tmux_literal_arg(name), "-c", &cwd])
}

/// requirements.md #113 判断 15: [`new_session_args`] for a session that
/// starts `launch`. Claude Code's gets its name in the session's environment
/// (`-e VELLIS_CLAUDE_NAME=<name>`, one argument, before `-s`); the shell's
/// and Codex's are [`new_session_args`] as they are.
pub fn new_session_args_for(name: &str, cwd: &Path, launch: TmuxLaunch) -> Vec<String> {
    let mut args = new_session_args(name, cwd);
    if launch == TmuxLaunch::Claude {
        let at = args.iter().position(|a| a == "-s").unwrap_or(args.len());
        args.splice(at..at, ["-e".to_string(), tmux_literal_arg(&format!("{CLAUDE_NAME_ENV}={name}"))]);
    }
    args
}

/// requirements.md #113 判断 29: the `new-session` arguments and the line
/// typed after it for a session that starts `launch`, on the tmux whose
/// `tmux -V` answered `version_output`. `new-session -e` is from tmux 3.2
/// (the same reading as [`tmux_takes_client_features`]): there Claude Code
/// gets its name ([`new_session_args_for`] and [`TmuxLaunch::launch_line`]);
/// before 3.2, or when the version cannot be read, the session is made as
/// before 要件113 ([`new_session_args`] and [`TmuxLaunch::command_line`]: the
/// bare `claude`, no name). The two go together, so `-e` never comes without
/// the named line or the other way round.
pub fn new_session_launch(name: &str, cwd: &Path, launch: TmuxLaunch, version_output: &str) -> (Vec<String>, Option<&'static str>) {
    if launch == TmuxLaunch::Claude && tmux_takes_client_features(version_output) {
        (new_session_args_for(name, cwd, launch), launch.launch_line())
    } else {
        (new_session_args(name, cwd), launch.command_line())
    }
}

/// Type `text` literally, then Enter.
pub fn send_line_args(id: &str, text: &str) -> Vec<Vec<String>> {
    vec![strings(&["send-keys", "-t", id, "-l", text]), strings(&["send-keys", "-t", id, "Enter"])]
}

/// What follows `new-session` for `launch` (requirements.md #113 契約1:
/// Claude Code takes its name from the session's environment).
pub fn launch_argv_after_create(id: &str, launch: TmuxLaunch) -> Vec<Vec<String>> {
    match launch.launch_line() {
        Some(line) => send_line_args(id, line),
        None => Vec::new(),
    }
}

/// `kill-session -t <id>`.
pub fn kill_session_args(id: &str) -> Vec<String> {
    strings(&["kill-session", "-t", id])
}

/// requirements.md #110 契約3: `kill-pane -t %N` — one pane only (tmux ends
/// its session when it was the last pane). A target of another shape → None.
pub fn kill_pane_args(pane_id: &str) -> Option<Vec<String>> {
    is_tmux_pane_id(pane_id).then(|| strings(&["kill-pane", "-t", pane_id]))
}

/// 契約14 の 4: `rename-session -t <id> <name>` (the name stays one argument).
pub fn rename_session_args(id: &str, name: &str) -> Vec<String> {
    strings(&["rename-session", "-t", id, &tmux_literal_arg(name)])
}

/// 要件76 (s2-b): `display-message -p -t <id> '#{pane_current_path}'` — the
/// current folder of the session's active pane (the base of a relative path
/// link in a tmux tab).
pub fn pane_current_path_args(id: &str) -> Vec<String> {
    strings(&["display-message", "-p", "-t", id, "#{pane_current_path}"])
}

/// The answer of [`pane_current_path_args`]: one absolute path (the trailing
/// newline dropped). Empty or not absolute → None.
pub fn parse_pane_current_path(out: &str) -> Option<PathBuf> {
    let line = out.strip_suffix('\n').unwrap_or(out);
    let line = line.strip_suffix('\r').unwrap_or(line);
    (line.starts_with('/')).then(|| PathBuf::from(line))
}

/// 要件102 契約11 の 6: `display-message -p -t <pane> '#{pane_pipe}'` — whether
/// the pane already has a pipe (1) or not (0).
pub fn pane_pipe_args(pane_id: &str) -> Vec<String> {
    strings(&["display-message", "-p", "-t", pane_id, "#{pane_pipe}"])
}

/// The answer of [`pane_pipe_args`]: a relay is attached only to a pane that
/// surely has no pipe (`0`). `1`, or anything unreadable, may be the user's
/// own pipe, which is never replaced.
pub fn should_attach_relay(pane_pipe_output: &str) -> bool {
    pane_pipe_output.trim() == "0"
}

/// 要件102 契約7 の 2 の 3: `select-window -t @N`. A target of another shape → None.
pub fn select_window_args(window_id: &str) -> Option<Vec<String>> {
    is_tmux_window_id(window_id).then(|| strings(&["select-window", "-t", window_id]))
}

/// 要件102 契約7 の 2 の 3: `select-pane -t %N`. A target of another shape → None.
pub fn select_pane_args(pane_id: &str) -> Option<Vec<String>> {
    is_tmux_pane_id(pane_id).then(|| strings(&["select-pane", "-t", pane_id]))
}

/// `pipe-pane -O -t <pane> <command>`: the pane's output goes to `command`.
/// Never `-o` (it would close a pipe that is there instead of opening one).
pub fn pipe_pane_args(pane_id: &str, command: &str) -> Vec<String> {
    strings(&["pipe-pane", "-O", "-t", pane_id, command])
}

/// 契約6 の 6: up enters copy-mode (`-e`: leaving it at the bottom) and
/// scrolls; down scrolls only inside copy-mode. `lines` is capped at
/// [`TMUX_SCROLL_MAX_LINES`]; 0 sends nothing.
pub fn scroll_args(id: &str, direction: ScrollDirection, lines: u32, in_mode: bool) -> Vec<Vec<String>> {
    let n = lines.min(TMUX_SCROLL_MAX_LINES);
    if n == 0 {
        return Vec::new();
    }
    let n = n.to_string();
    match (direction, in_mode) {
        (ScrollDirection::Up, false) => vec![
            strings(&["copy-mode", "-e", "-t", id]),
            strings(&["send-keys", "-t", id, "-X", "-N", &n, "scroll-up"]),
        ],
        (ScrollDirection::Up, true) => vec![strings(&["send-keys", "-t", id, "-X", "-N", &n, "scroll-up"])],
        (ScrollDirection::Down, false) => Vec::new(),
        (ScrollDirection::Down, true) => vec![strings(&["send-keys", "-t", id, "-X", "-N", &n, "scroll-down"])],
    }
}

/// 契約6 の 3: the login shell's arguments for the attach. Every variable
/// word is single-quoted (`$4` would otherwise be a positional parameter).
pub fn attach_args(tmux_path: &Path, socket: Option<&str>, session_id: &str, detach_others: bool) -> Vec<String> {
    attach_args_with_features(tmux_path, socket, session_id, detach_others, &[])
}

/// The terminal features the attach gives its client (Issue #978): xterm.js
/// shows OSC 8 hyperlinks, but tmux passes them on only to a client with the
/// `hyperlinks` feature, which `TERM=xterm-256color` alone does not give.
pub const TMUX_CLIENT_FEATURES: &[&str] = &["hyperlinks"];

/// [`attach_args`] with `-T <features>` (the client's terminal features, tmux
/// 3.2 and later) when `features` is not empty. Only this client gets them:
/// the server's options are not changed (契約12 の 4).
pub fn attach_args_with_features(
    tmux_path: &Path,
    socket: Option<&str>,
    session_id: &str,
    detach_others: bool,
    features: &[&str],
) -> Vec<String> {
    let mut line = format!("exec {}", shell_quote(&tmux_path.to_string_lossy()));
    if let Some(socket) = socket {
        line.push_str(&format!(" -L {} -f /dev/null", shell_quote(socket)));
    }
    if !features.is_empty() {
        line.push_str(&format!(" -T {}", shell_quote(&features.join(","))));
    }
    line.push_str(" attach-session");
    if detach_others {
        line.push_str(" -d");
    }
    line.push_str(&format!(" -t {}", shell_quote(session_id)));
    vec!["-l".to_string(), "-c".to_string(), line]
}

/// Whether the tmux of `tmux -V`'s answer (`tmux 3.8`, `tmux 3.3a`,
/// `tmux next-3.6`) takes `-T` (3.2 and later; a feature it does not know,
/// such as `hyperlinks` before 3.4, is ignored). An answer that cannot be
/// read (`tmux master`, empty) is false, so the attach stays as it was.
pub fn tmux_takes_client_features(version_output: &str) -> bool {
    let Some(word) = version_output.split_whitespace().nth(1) else {
        return false;
    };
    let number = word.strip_prefix("next-").unwrap_or(word);
    let mut parts = number.split('.');
    let major = parts.next().and_then(|p| p.parse::<u32>().ok());
    let minor = parts.next().map(|p| p.trim_end_matches(|c: char| !c.is_ascii_digit())).and_then(|p| p.parse::<u32>().ok());
    match (major, minor) {
        (Some(major), Some(minor)) => major > 3 || (major == 3 && minor >= 2),
        _ => false,
    }
}

// ---------------------------------------------------------------------------
// Finding tmux (契約3 の 1) and its environment
// ---------------------------------------------------------------------------

fn is_executable_file(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}

/// `<login_shell> -l -c 'command -v tmux'`; when that finds nothing, the
/// first executable of [`TMUX_FALLBACK_PATHS`].
pub fn resolve_tmux_path(login_shell: &str) -> Option<PathBuf> {
    let from_shell = Command::new(login_shell)
        .args(["-l", "-c", "command -v tmux"])
        .env_clear()
        .envs(tmux_clean_env())
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|out| out.status.success())
        .and_then(|out| {
            String::from_utf8_lossy(&out.stdout)
                .lines()
                .rev()
                .map(str::trim)
                .find(|line| line.starts_with('/'))
                .map(PathBuf::from)
        })
        .filter(|path| is_executable_file(path));
    from_shell.or_else(|| {
        TMUX_FALLBACK_PATHS
            .iter()
            .map(PathBuf::from)
            .find(|path| is_executable_file(path))
    })
}

/// The environment tmux is started with: the app's own minus the marks of
/// the terminal Vellis was started from (`TMUX`, `TMUX_PANE`, `CLAUDECODE`…),
/// plus `LANG` when the app has no locale (#933: an app started from Finder
/// has none; a server Vellis starts then gives its shells a locale too).
pub fn tmux_clean_env() -> Vec<(String, String)> {
    tmux_env(std::env::vars(), cached_default_lang)
}

/// [`tmux_clean_env`] over a given environment.
pub fn tmux_env(base: impl IntoIterator<Item = (String, String)>, lang: impl FnOnce() -> String) -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = base
        .into_iter()
        .filter(|(k, _)| !STRIPPED_ENV.contains(&k.as_str()) && !STRIPPED_ENV_PREFIXES.iter().any(|p| k.starts_with(p)))
        .collect();
    ensure_lang(&mut env, lang);
    env
}

/// The terminal's `LANG` (要件76 契約4), looked up once: the panel lists
/// every two seconds.
fn cached_default_lang() -> String {
    static LANG: OnceLock<String> = OnceLock::new();
    LANG.get_or_init(|| default_lang(apple_locale().as_deref(), &available_locales()))
        .clone()
}

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

/// Runs tmux with an argument array (契約11 の 2). `socket` is for tests only
/// (`-L <name> -f /dev/null`); the app uses the default server (契約3 の 2).
#[derive(Debug, Clone)]
pub struct TmuxClient {
    path: PathBuf,
    socket: Option<String>,
}

fn stderr_text(out: &Output) -> String {
    let text = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if text.is_empty() {
        format!("tmux exited with {}", out.status.code().unwrap_or(-1))
    } else {
        text
    }
}

/// tmux's answers when there is no server to talk to: not an error for the
/// listing (契約3 の 4).
fn is_no_server(out: &Output) -> bool {
    let text = String::from_utf8_lossy(&out.stderr);
    text.contains("no server running") || text.contains("error connecting to")
}

fn require_id(id: &str) -> Result<(), String> {
    if is_tmux_session_id(id) {
        Ok(())
    } else {
        Err(format!("not a tmux session id: {id}"))
    }
}

impl TmuxClient {
    pub fn new(path: PathBuf, socket: Option<String>) -> Self {
        Self { path, socket }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn socket(&self) -> Option<&str> {
        self.socket.as_deref()
    }

    fn output(&self, args: &[String]) -> Result<Output, String> {
        let mut cmd = Command::new(&self.path);
        // `-u`: UTF-8 output whatever the locale. Without it tmux writes the
        // tabs of `-F` (and non-ASCII titles) as `_` (#933).
        cmd.arg("-u");
        if let Some(socket) = &self.socket {
            cmd.args(["-L", socket.as_str(), "-f", "/dev/null"]);
        }
        cmd.args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("cannot run tmux: {e}"))
    }

    /// Run and require success; the standard output.
    fn run(&self, args: &[String]) -> Result<String, String> {
        let out = self.output(args)?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).into_owned())
        } else {
            Err(stderr_text(&out))
        }
    }

    fn run_all(&self, argvs: &[Vec<String>]) -> Result<(), String> {
        for argv in argvs {
            self.run(argv)?;
        }
        Ok(())
    }

    /// `tmux -V`'s answer (`tmux 3.8`); empty when tmux could not tell.
    pub fn version(&self) -> String {
        match self.output(&strings(&["-V"])) {
            Ok(out) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
            _ => String::new(),
        }
    }

    /// Run a listing: its parsed output; no server → empty.
    fn list_or_empty<T: Default>(&self, args: &[&str], parse: impl FnOnce(&str) -> T) -> Result<T, String> {
        let out = self.output(&strings(args))?;
        if out.status.success() {
            Ok(parse(&String::from_utf8_lossy(&out.stdout)))
        } else if is_no_server(&out) {
            Ok(T::default())
        } else {
            Err(stderr_text(&out))
        }
    }

    /// Every session. No server → empty.
    pub fn list_sessions(&self) -> Result<Vec<TmuxSessionInfo>, String> {
        self.list_or_empty(&["list-sessions", "-F", LIST_SESSIONS_FORMAT], parse_list_sessions)
    }

    /// Every pane of every session. No server → empty.
    pub fn list_panes(&self) -> Result<Vec<TmuxPaneInfo>, String> {
        self.list_or_empty(&["list-panes", "-a", "-F", LIST_PANES_FORMAT], parse_list_panes)
    }

    /// Every pane's process → its session's name (Issue #963). No server →
    /// empty.
    pub fn list_pane_sessions(&self) -> Result<HashMap<i32, String>, String> {
        let out = self.output(&strings(&["list-panes", "-a", "-F", PANE_SESSIONS_FORMAT]))?;
        if out.status.success() {
            Ok(parse_pane_sessions(&String::from_utf8_lossy(&out.stdout)))
        } else if is_no_server(&out) {
            Ok(HashMap::new())
        } else {
            Err(stderr_text(&out))
        }
    }

    /// Every pane's process → its session's name and its title
    /// (requirements.md #109 契約2). No server → empty.
    pub fn list_pane_titles(&self) -> Result<HashMap<i32, TmuxPaneTitle>, String> {
        self.list_or_empty(&["list-panes", "-a", "-F", PANE_TITLES_FORMAT], parse_pane_titles)
    }

    /// requirements.md #134 契約1: each session's name → the process of its
    /// selected pane. No server → empty.
    pub fn list_selected_panes(&self) -> Result<HashMap<String, i32>, String> {
        self.list_or_empty(&["list-panes", "-a", "-F", SELECTED_PANES_FORMAT], parse_selected_panes)
    }

    /// requirements.md #111 契約2・3: every pane's process → its session's id
    /// ([`PANE_SESSION_IDS_FORMAT`]). No server → empty.
    pub fn list_pane_session_ids(&self) -> Result<HashMap<i32, String>, String> {
        self.list_or_empty(&["list-panes", "-a", "-F", PANE_SESSION_IDS_FORMAT], parse_pane_session_ids)
    }

    /// requirements.md #111 契約11 (m): each session's id → the process of its
    /// selected pane (the active pane of the active window,
    /// [`ACTIVE_PANE_PIDS_FORMAT`]). No server → empty.
    pub fn list_active_pane_pids(&self) -> Result<HashMap<String, i32>, String> {
        self.list_or_empty(&["list-panes", "-a", "-F", ACTIVE_PANE_PIDS_FORMAT], parse_active_pane_pids)
    }

    /// requirements.md #111 契約11 (m): every client's process → the id of the
    /// session it is in now ([`CLIENT_SESSION_IDS_FORMAT`]). No server → empty.
    pub fn list_client_session_ids(&self) -> Result<HashMap<i32, String>, String> {
        self.list_or_empty(&["list-clients", "-F", CLIENT_SESSION_IDS_FORMAT], parse_pane_session_ids)
    }

    /// Every pane's terminal and ids (requirements.md #102 契約7 の 2). No
    /// server → empty.
    pub fn list_pane_ttys(&self) -> Result<Vec<TmuxPaneTty>, String> {
        self.list_or_empty(&["list-panes", "-a", "-F", PANE_TTYS_FORMAT], parse_pane_ttys)
    }

    /// 要件102 契約11 の 6: attach `command` to the pane's output
    /// (`pipe-pane -O`) only when the pane has no pipe yet; `Ok(true)` when it
    /// was attached, `Ok(false)` when a pipe was there (left as it is). A pane
    /// id of another shape never reaches tmux.
    pub fn pipe_relay_if_free(&self, pane_id: &str, command: &str) -> Result<bool, String> {
        if !is_tmux_pane_id(pane_id) {
            return Err(format!("not a tmux pane id: {pane_id}"));
        }
        if !should_attach_relay(&self.run(&pane_pipe_args(pane_id))?) {
            return Ok(false);
        }
        self.run(&pipe_pane_args(pane_id, command))?;
        Ok(true)
    }

    /// 要件102 契約7 の 2: the pane whose terminal is `tty` (`ttys031` or
    /// `/dev/ttys031`), found in tmux's own listing, made the active window
    /// and pane of its session (this works with no client attached, 周回0 の
    /// 4). `Ok(None)` when no pane has that terminal or there is no server:
    /// nothing is selected then.
    pub fn select_agent_pane(&self, tty: &str) -> Result<Option<TmuxAgentPane>, String> {
        let panes = self.list_pane_ttys()?;
        let Some(pane) = pane_for_tty(&panes, tty).cloned() else {
            return Ok(None);
        };
        let (Some(window), Some(select)) = (select_window_args(&pane.window_id), select_pane_args(&pane.pane_id)) else {
            return Ok(None);
        };
        self.run(&window)?;
        self.run(&select)?;
        let Some(session_name) = self.list_sessions()?.into_iter().find(|s| s.id == pane.session_id).map(|s| s.name) else {
            return Ok(None);
        };
        Ok(Some(TmuxAgentPane {
            session_id: pane.session_id,
            session_name,
            window_id: pane.window_id,
            pane_id: pane.pane_id,
        }))
    }

    /// requirements.md #110 契約3: close the pane whose terminal is `tty`
    /// (`ttys031` or `/dev/ttys031`), found in tmux's own listing. `Ok(false)`
    /// when no pane has that terminal or there is no server: nothing is
    /// closed then.
    pub fn kill_pane_of_tty(&self, tty: &str) -> Result<bool, String> {
        let panes = self.list_pane_ttys()?;
        let Some(args) = pane_for_tty(&panes, tty).and_then(|pane| kill_pane_args(&pane.pane_id)) else {
            return Ok(false);
        };
        self.close_pane(&args)
    }

    /// requirements.md #110 契約5: close the pane whose process is
    /// `pane_pid`, found in tmux's own listing. `Ok(false)` when no pane has
    /// that process or there is no server.
    pub fn kill_pane_of_pid(&self, pane_pid: i32) -> Result<bool, String> {
        let panes = self.list_or_empty(&["list-panes", "-a", "-F", PANE_PIDS_FORMAT], parse_pane_pids)?;
        let Some(args) = panes.get(&pane_pid).and_then(|pane_id| kill_pane_args(pane_id)) else {
            return Ok(false);
        };
        self.close_pane(&args)
    }

    /// Run [`kill_pane_args`]: `Ok(true)` when the pane was closed,
    /// `Ok(false)` when it (or the server) was gone by then.
    fn close_pane(&self, args: &[String]) -> Result<bool, String> {
        let out = self.output(args)?;
        if out.status.success() {
            Ok(true)
        } else if is_no_server(&out) || String::from_utf8_lossy(&out.stderr).contains("can't find pane") {
            Ok(false)
        } else {
            Err(stderr_text(&out))
        }
    }

    /// The id of the session whose name is exactly `name` (契約6 の 5).
    pub fn session_id_by_name(&self, name: &str) -> Result<Option<String>, String> {
        if name.is_empty() {
            return Ok(None);
        }
        Ok(self.list_sessions()?.into_iter().find(|s| s.name == name).map(|s| s.id))
    }

    /// A detached session in `cwd`; its id.
    pub fn new_session(&self, name: &str, cwd: &Path) -> Result<String, String> {
        self.new_session_with(&new_session_args(name, cwd))
    }

    /// Run a `new-session -P -F '#{session_id}'`; its id.
    fn new_session_with(&self, args: &[String]) -> Result<String, String> {
        let out = self.run(args)?;
        let id = out.trim().to_string();
        if is_tmux_session_id(&id) {
            Ok(id)
        } else {
            Err(format!("tmux answered an unexpected session id: {id}"))
        }
    }

    /// [`Self::new_session`], then what `launch` types into its shell. Returns
    /// once the shell has drawn its prompt and gone quiet, at most
    /// [`SHELL_READY_TIMEOUT`] later, so that what is typed next reaches a
    /// running shell rather than the terminal's echo before it starts.
    ///
    /// Claude Code is named only on a tmux that takes `new-session -e`
    /// ([`new_session_launch`], 判断 29); the version is read from this
    /// client each time, since tmuxes of other versions may be used in the
    /// same process.
    pub fn create_session(&self, name: &str, cwd: &Path, launch: TmuxLaunch) -> Result<String, String> {
        let version = if launch == TmuxLaunch::Claude { self.version() } else { String::new() };
        let (args, line) = new_session_launch(name, cwd, launch, &version);
        let id = self.new_session_with(&args)?;
        self.wait_for_output(&id, SHELL_READY_TIMEOUT);
        if let Some(line) = line {
            self.run_all(&send_line_args(&id, line))?;
        }
        Ok(id)
    }

    /// Wait until the session's pane shows something that stays the same for a
    /// moment (the prompt), or `timeout`.
    fn wait_for_output(&self, id: &str, timeout: Duration) {
        let deadline = Instant::now() + timeout;
        let mut last: Option<String> = None;
        let mut quiet = 0;
        while Instant::now() < deadline {
            let Ok(text) = self.capture_pane(id) else { return };
            if text.trim().is_empty() {
                last = None;
                quiet = 0;
            } else if last.as_deref() == Some(text.as_str()) {
                // The prompt stayed the same for a while: the shell waits for input.
                quiet += 1;
                if quiet >= SHELL_QUIET_POLLS {
                    return;
                }
            } else {
                last = Some(text);
                quiet = 0;
            }
            std::thread::sleep(SHELL_POLL_INTERVAL);
        }
    }

    /// Type `text` literally into the session, then Enter.
    pub fn send_line(&self, id: &str, text: &str) -> Result<(), String> {
        require_id(id)?;
        self.run_all(&send_line_args(id, text))
    }

    /// Whether the session exists.
    pub fn has_session(&self, id: &str) -> Result<bool, String> {
        require_id(id)?;
        Ok(self.output(&strings(&["has-session", "-t", id]))?.status.success())
    }

    /// End the session `id`.
    pub fn kill_session(&self, id: &str) -> Result<(), String> {
        require_id(id)?;
        self.run(&kill_session_args(id)).map(|_| ())
    }

    /// 契約9・契約11 の 5: end the listed session named exactly `name`.
    pub fn end_session(&self, name: &str) -> Result<(), String> {
        match self.session_id_by_name(name)? {
            Some(id) => self.kill_session(&id),
            None => Err(session_gone_message(name)),
        }
    }

    /// Rename the session `id` (契約11 の 3: an id only). tmux's refusal (a
    /// name another session holds) is the error.
    pub fn rename_session(&self, id: &str, name: &str) -> Result<(), String> {
        require_id(id)?;
        self.run(&rename_session_args(id, name)).map(|_| ())
    }

    /// 契約14 の 3・4: rename the listed session named exactly `current` to
    /// `requested` cleaned like a new session's name; the name it now has.
    /// A name that cleans to `current` sends nothing to tmux at all.
    pub fn rename_session_by_name(&self, current: &str, requested: &str) -> Result<String, String> {
        let name = sanitize_tmux_session_name(requested).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
        if name == current {
            return Ok(name);
        }
        let Some(id) = self.session_id_by_name(current)? else {
            return Err(session_gone_message(current));
        };
        if self.session_id_by_name(&name)?.is_some() {
            return Err(session_exists_message(&name));
        }
        self.rename_session(&id, &name)?;
        Ok(name)
    }

    /// Whether the session's active pane is in a mode (copy-mode).
    pub fn pane_in_mode(&self, id: &str) -> Result<bool, String> {
        Ok(self.display(id, "#{pane_in_mode}")?.trim() == "1")
    }

    /// 契約6 の 6: scroll the session's active pane through copy-mode.
    pub fn scroll(&self, id: &str, direction: ScrollDirection, lines: u32) -> Result<(), String> {
        require_id(id)?;
        let in_mode = self.pane_in_mode(id)?;
        self.run_all(&scroll_args(id, direction, lines, in_mode))
    }

    /// The visible text of the session's active pane.
    pub fn capture_pane(&self, id: &str) -> Result<String, String> {
        require_id(id)?;
        self.run(&strings(&["capture-pane", "-p", "-t", id]))
    }

    /// `display-message -p -t <id> <format>`.
    pub fn display(&self, id: &str, format: &str) -> Result<String, String> {
        require_id(id)?;
        self.run(&strings(&["display-message", "-p", "-t", id, format]))
    }

    /// 要件76 (s2-b): the current folder of the session's active pane; None
    /// when tmux answers no absolute path.
    pub fn pane_current_path(&self, id: &str) -> Result<Option<PathBuf>, String> {
        require_id(id)?;
        Ok(parse_pane_current_path(&self.run(&pane_current_path_args(id))?))
    }

    /// End the server (tests clean up their own `-L` server with this).
    pub fn kill_server(&self) -> Result<(), String> {
        self.run(&strings(&["kill-server"])).map(|_| ())
    }
}

// ---------------------------------------------------------------------------
// App state
// ---------------------------------------------------------------------------

/// A tab attached to a session of a remote machine: the host, the session's
/// id there (it stays when the session is renamed) and its name as last
/// listed.
#[derive(Debug, Clone)]
struct RemoteAttached {
    host: String,
    session_id: String,
    session_name: String,
}

/// Which terminal of which window is attached to which session (a tmux
/// session's id, or a background session's id for `claude-attach`).
#[derive(Default)]
pub struct AttachedTerminals(Mutex<HashMap<(String, u32), String>>);

impl AttachedTerminals {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<(String, u32), String>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The terminal `terminal_id` of window `owner` is attached to `session_id`.
    pub fn register(&self, owner: &str, terminal_id: u32, session_id: &str) {
        self.lock().insert((owner.to_string(), terminal_id), session_id.to_string());
    }

    /// The session a window's terminal is attached to.
    pub fn session_of(&self, owner: &str, terminal_id: u32) -> Option<String> {
        self.lock().get(&(owner.to_string(), terminal_id)).cloned()
    }

    pub fn forget_terminal(&self, owner: &str, terminal_id: u32) {
        self.lock().remove(&(owner.to_string(), terminal_id));
    }

    /// The window is gone (or reloaded).
    pub fn forget_owner(&self, owner: &str) {
        self.lock().retain(|(o, _), _| o != owner);
    }

    /// Keep only the terminals for which `alive(owner, id)` holds.
    pub fn retain_terminals(&self, mut alive: impl FnMut(&str, u32) -> bool) {
        self.lock().retain(|(o, id), _| alive(o, *id));
    }

    /// The (window, terminal) attached to `session_id`; the smallest pair when
    /// several tabs hold it, so the answer does not depend on map order.
    pub fn locate(&self, session_id: &str) -> Option<(String, u32)> {
        self.lock()
            .iter()
            .filter(|(_, session)| session.as_str() == session_id)
            .map(|(key, _)| key.clone())
            .min()
    }

    /// requirements.md #111 契約11 (m): the terminals of window `owner` and
    /// the session each is attached to (terminal → session id).
    pub fn sessions_of_owner(&self, owner: &str) -> HashMap<u32, String> {
        self.lock()
            .iter()
            .filter(|((o, _), _)| o == owner)
            .map(|((_, id), session)| (*id, session.clone()))
            .collect()
    }

    /// How many terminals are attached to each session.
    pub fn clients_by_session(&self) -> HashMap<String, u32> {
        let mut counts = HashMap::new();
        for session in self.lock().values() {
            *counts.entry(session.clone()).or_insert(0) += 1;
        }
        counts
    }
}

/// The app's tmux state: where tmux is (looked up once) and which terminal
/// sessions of which window are attached to which tmux session.
#[derive(Default)]
pub struct TmuxState {
    /// Found once (a missing tmux too). `OnceLock` rather than a `Mutex`: the
    /// lookup runs a login shell, and other callers wait for that one lookup
    /// instead of starting their own.
    path: OnceLock<Option<PathBuf>>,
    attached: AttachedTerminals,
    /// 要件98 契約14: the tabs attached to a session of a remote machine —
    /// (window, terminal) → that session. Kept apart from `attached`: a
    /// remote id (`$4`) means nothing to this Mac's tmux server.
    remote: Mutex<HashMap<(String, u32), RemoteAttached>>,
    /// requirements.md #134: window → the machines of its tmux tabs, as its
    /// page told them last ([`TmuxState::tab_machines_of`]).
    tab_machines: Mutex<HashMap<String, (bool, Vec<String>)>>,
}

impl TmuxState {
    /// tmux's path, found through the login shell on first use (契約3 の 1).
    /// The first call blocks for that lookup: call it off the async runtime.
    pub fn tmux_path(&self, login_shell: impl FnOnce() -> String) -> Option<PathBuf> {
        self.path.get_or_init(|| resolve_tmux_path(&login_shell())).clone()
    }

    /// tmux's path if it has been looked up already (`None` = not yet).
    pub fn cached_tmux_path(&self) -> Option<Option<PathBuf>> {
        self.path.get().cloned()
    }

    /// The terminal `terminal_id` of window `owner` is attached to `session_id`.
    pub fn register(&self, owner: &str, terminal_id: u32, session_id: &str) {
        self.attached.register(owner, terminal_id, session_id);
    }

    /// The tmux session of a window's terminal.
    pub fn session_of(&self, owner: &str, terminal_id: u32) -> Option<String> {
        self.attached.session_of(owner, terminal_id)
    }

    pub fn forget_terminal(&self, owner: &str, terminal_id: u32) {
        self.attached.forget_terminal(owner, terminal_id);
        self.remote.lock().unwrap().remove(&(owner.to_string(), terminal_id));
    }

    /// The window is gone (or reloaded).
    pub fn forget_owner(&self, owner: &str) {
        self.attached.forget_owner(owner);
        self.remote.lock().unwrap().retain(|(o, _), _| o != owner);
        self.tab_machines.lock().unwrap().remove(owner);
    }

    /// Keep only the terminals for which `alive(owner, id)` holds.
    pub fn retain_terminals(&self, mut alive: impl FnMut(&str, u32) -> bool) {
        self.attached.retain_terminals(&mut alive);
        self.remote.lock().unwrap().retain(|(o, id), _| alive(o, *id));
    }

    /// 要件98 契約14: the terminal `terminal_id` of window `owner` is attached
    /// to the session `session_id`, named `session_name`, on `host`.
    pub fn register_remote(&self, owner: &str, terminal_id: u32, host: &str, session_id: &str, session_name: &str) {
        self.remote.lock().unwrap().insert(
            (owner.to_string(), terminal_id),
            RemoteAttached {
                host: host.to_string(),
                session_id: session_id.to_string(),
                session_name: session_name.to_string(),
            },
        );
    }

    /// 要件111 契約19: the machine and the session's id there of a window's
    /// terminal attached to a session of another machine, as (host, id).
    pub fn remote_of(&self, owner: &str, terminal_id: u32) -> Option<(String, String)> {
        self.remote
            .lock()
            .unwrap()
            .get(&(owner.to_string(), terminal_id))
            .map(|tab| (tab.host.clone(), tab.session_id.clone()))
    }

    /// requirements.md #134: a terminal of window `owner` is attached to a
    /// session of `host` (as it was opened: the host was checked then).
    pub fn has_terminal_on(&self, owner: &str, host: &str) -> bool {
        self.remote.lock().unwrap().iter().any(|((o, _), tab)| o == owner && tab.host == host)
    }

    /// 要件98: `sessions` is what `host` lists now. The tabs attached to one
    /// of them take its name again (found by id: a session renamed on the
    /// machine keeps its id); the renames, (old, new), once each. A tab whose
    /// id is not listed (the server started again) is left as it is.
    pub fn refresh_remote_names(&self, host: &str, sessions: &[TmuxSessionInfo]) -> Vec<(String, String)> {
        let mut renamed: Vec<(String, String)> = Vec::new();
        for tab in self.remote.lock().unwrap().values_mut() {
            if tab.host != host {
                continue;
            }
            let Some(listed) = sessions.iter().find(|s| s.id == tab.session_id) else {
                continue;
            };
            if listed.name != tab.session_name {
                let change = (std::mem::replace(&mut tab.session_name, listed.name.clone()), listed.name.clone());
                if !renamed.contains(&change) {
                    renamed.push(change);
                }
            }
        }
        renamed
    }

    /// The (window, terminal) attached to the session `session_name` of
    /// `host`; the smallest pair when several tabs hold it.
    pub fn locate_remote(&self, host: &str, session_name: &str) -> Option<(String, u32)> {
        self.remote
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, tab)| tab.host == host && tab.session_name == session_name)
            .map(|(key, _)| key.clone())
            .min()
    }

    /// How many Vellis terminals are attached to each session (by name) of `host`.
    pub fn remote_clients_by_name(&self, host: &str) -> HashMap<String, u32> {
        let mut counts = HashMap::new();
        for tab in self.remote.lock().unwrap().values() {
            if tab.host == host {
                *counts.entry(tab.session_name.clone()).or_insert(0) += 1;
            }
        }
        counts
    }

    /// The (window, terminal) attached to `session_id` (the smallest pair).
    pub fn locate(&self, session_id: &str) -> Option<(String, u32)> {
        self.attached.locate(session_id)
    }

    /// How many Vellis terminals are attached to each tmux session.
    pub fn clients_by_session(&self) -> HashMap<String, u32> {
        self.attached.clients_by_session()
    }

    /// requirements.md #111 契約11 (m): the tmux tabs of window `owner` —
    /// terminal → the id of this Mac's session it is attached to (the tabs
    /// attached to a session of another machine are not among them). The session
    /// is the one the tab was opened on; `sessions::tmux_tabs_now` tells the
    /// one it shows now.
    pub fn local_tabs_of(&self, owner: &str) -> HashMap<u32, String> {
        let mut tabs = self.attached.sessions_of_owner(owner);
        tabs.retain(|_, session| is_tmux_session_id(session));
        tabs
    }

    /// requirements.md #134 契約8: the machines of the tmux tabs of window
    /// `owner`: whether it has tabs of this Mac's tmux, and the hosts of its
    /// tabs of other machines (by name, each once). As its page told them: a
    /// tab not attached yet, or whose terminal has ended, counts too.
    pub fn tab_machines_of(&self, owner: &str) -> (bool, Vec<String>) {
        self.tab_machines.lock().unwrap().get(owner).cloned().unwrap_or_default()
    }

    /// requirements.md #134: the page of window `owner` tells the machines of
    /// its tmux tabs, in place of those it told before.
    pub fn set_tab_machines(&self, owner: &str, local: bool, hosts: Vec<String>) {
        let hosts: BTreeSet<String> = hosts.into_iter().collect();
        self.tab_machines.lock().unwrap().insert(owner.to_string(), (local, hosts.into_iter().collect()));
    }
}
