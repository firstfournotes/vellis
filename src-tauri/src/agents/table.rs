//! The rows of the Agents window: their state, how it is shown, the order and
//! the machine → place groups (requirements.md #94 契約4・5・6・10・11,
//! 2026-12-06).
//!
//! Everything here is a pure function of what was read (the agents list, the
//! terminals' OSC 7501 records) and of the process lookups passed in, so the
//! rules are tested without real sessions.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use super::claude_cli::{
    failure_message, AgentsFailure, BackgroundState, ClaudeSession, SessionStatus, WaitingFor,
};
use super::process::{place_of, Place, ProcessFacts, TerminalShell, MAX_WALK_DEPTH};
use super::program_status::{
    active_child_count, root_record, BlockedKind, ProgramStatusRecord, RecordState,
};

/// The only `app=` whose records become rows in 段階1.
const CLAUDE_CODE_APP: &str = "claude-code";
/// A row's `msg` is cut to this many characters.
const MSG_MAX_CHARS: usize = 120;
/// A name or title from the terminal is cut to this many characters.
pub(crate) const NAME_MAX_CHARS: usize = 120;

/// Where a row's session runs. Only a Vellis row has a window and a tab (契約7
/// can bring it to the front); the other rows carry the tty as a hint.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "place", rename_all = "snake_case")]
pub enum Origin {
    Vellis { session_id: u32, label: String, root_name: String, tab_title: String },
    /// `session`: the name of the tmux session whose pane the row's process
    /// runs under (Issue #963); `None` when it is not known (then the JSON
    /// has no `session` key).
    Tmux {
        tty: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        session: Option<String>,
    },
    /// `name` is the bundle's name without `.app` ("Claude", "iTerm", "Terminal"…).
    App { name: String, tty: Option<String> },
    Background { tty: Option<String> },
    Other { tty: Option<String> },
}

impl Origin {
    /// The group this row belongs to.
    pub fn place_kind(&self) -> PlaceKind {
        match self {
            Origin::Vellis { .. } => PlaceKind::Vellis,
            Origin::Tmux { .. } => PlaceKind::Tmux,
            Origin::App { name, .. } => PlaceKind::App { name: name.clone() },
            Origin::Background { .. } => PlaceKind::Background,
            Origin::Other { .. } => PlaceKind::Other,
        }
    }

    /// The tty hint (a Vellis row has none).
    pub fn tty(&self) -> Option<&str> {
        match self {
            Origin::Vellis { .. } => None,
            Origin::Tmux { tty, .. }
            | Origin::App { tty, .. }
            | Origin::Background { tty }
            | Origin::Other { tty } => tty.as_deref(),
        }
    }

    /// The origin of a row at `place` that does not take a terminal's records.
    pub(crate) fn of_place(place: Place, tty: Option<String>) -> Origin {
        match place {
            Place::Tmux => Origin::Tmux { tty, session: None },
            Place::App { name } => Origin::App { name, tty },
            Place::Background => Origin::Background { tty },
            Place::Vellis { .. } | Place::Other => Origin::Other { tty },
        }
    }
}

/// The key of a place group (no session numbers, no tty).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlaceKind {
    Vellis,
    Tmux,
    App { name: String },
    Background,
    Other,
}

/// The bundle written as "Claude app" (契約4).
const CLAUDE_APP_NAME: &str = "Claude";

impl PlaceKind {
    /// The group's heading: "Vellis", "tmux", "Claude app", the app's own
    /// name ("iTerm", "Terminal"), "Background", "Other".
    pub fn title(&self) -> String {
        match self {
            PlaceKind::Vellis => "Vellis".to_string(),
            PlaceKind::Tmux => "tmux".to_string(),
            PlaceKind::App { name } if name == CLAUDE_APP_NAME => "Claude app".to_string(),
            PlaceKind::App { name } => name.clone(),
            PlaceKind::Background => "Background".to_string(),
            PlaceKind::Other => "Other".to_string(),
        }
    }

    /// The groups' order: Vellis first, Background last, the rest by title
    /// ignoring case (契約5).
    pub fn order_key(&self) -> (u8, String) {
        match self {
            PlaceKind::Vellis => (0, String::new()),
            PlaceKind::Background => (2, String::new()),
            other => (1, other.title().to_lowercase()),
        }
    }
}

/// One place group (契約5). `waiting` = the rows of rank 0; the count is
/// `rows.len()`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct PlaceGroup {
    pub kind: PlaceKind,
    pub title: String,
    pub waiting: usize,
    pub rows: Vec<AgentRow>,
}

/// One machine: This Mac, then the ssh hosts of `agents.remoteHosts`
/// (段階2). `remote` is `None` for This Mac. Its JSON also carries `roots`
/// ([`MachineGroup::roots`], 契約16); `places` stay in the data.
#[derive(Clone, Debug, PartialEq)]
pub struct MachineGroup {
    pub name: String,
    pub places: Vec<PlaceGroup>,
    pub remote: Option<RemoteInfo>,
}

impl MachineGroup {
    /// 契約16: every row of the machine in root groups ([`group_by_root`]).
    pub fn roots(&self) -> Vec<RootGroup> {
        group_by_root(self.places.iter().flat_map(|p| p.rows.iter().cloned()).collect())
    }
}

impl Serialize for MachineGroup {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut out = serializer.serialize_struct("MachineGroup", 4)?;
        out.serialize_field("name", &self.name)?;
        out.serialize_field("places", &self.places)?;
        out.serialize_field("remote", &self.remote)?;
        out.serialize_field("roots", &self.roots())?;
        out.end()
    }
}

/// Where a remote machine stands (契約15 (s4)).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RemotePhase {
    /// Added, and not read yet.
    Connecting,
    /// The last run read the sessions.
    Ok,
    /// The machine could not be reached (or the run was cut off).
    CantConnect { reason: String },
    /// The machine was reached but its sessions could not be read.
    CantRead { reason: String },
}

/// What a remote machine's heading shows (the words are the frontend's).
/// `stale`: failing, with the rows of the last good read kept (shown
/// faded); `as_of_ms`: when the sessions were last read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RemoteInfo {
    pub phase: RemotePhase,
    pub stale: bool,
    pub as_of_ms: Option<u64>,
}

/// One remote machine as the Agents window keeps it (data only).
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteMachine {
    pub host: String,
    pub phase: RemotePhase,
    pub rows: Vec<AgentRow>,
    pub updated_at_ms: Option<u64>,
}

impl RemoteMachine {
    /// Just added: Connecting, no rows, never read.
    pub fn new(host: &str) -> Self {
        Self { host: host.to_string(), phase: RemotePhase::Connecting, rows: Vec::new(), updated_at_ms: None }
    }

    /// A good read: Ok, these rows, read at `now_ms`.
    pub fn apply_rows(&mut self, rows: Vec<AgentRow>, now_ms: u64) {
        self.phase = RemotePhase::Ok;
        self.rows = rows;
        self.updated_at_ms = Some(now_ms);
    }

    /// A failed run: the phase changes; the last good rows and their time
    /// stay (shown faded).
    pub fn apply_failure(&mut self, phase: RemotePhase) {
        self.phase = phase;
    }

    fn failing(&self) -> bool {
        matches!(self.phase, RemotePhase::CantConnect { .. } | RemotePhase::CantRead { .. })
    }
}

/// The machine group of a remote machine: its host as the name, its rows in
/// place groups, and its phase.
pub fn remote_machine_group(machine: &RemoteMachine) -> MachineGroup {
    MachineGroup {
        name: machine.host.clone(),
        places: group_by_place(machine.rows.clone()),
        remote: Some(RemoteInfo {
            phase: machine.phase.clone(),
            stale: machine.failing() && !machine.rows.is_empty(),
            as_of_ms: machine.updated_at_ms,
        }),
    }
}

/// Every machine (契約15 (s4)): This Mac first (see [`machines_of`]), then
/// `remotes` in their order (the setting's).
pub fn all_machines_of(local_rows: Vec<AgentRow>, remotes: &[RemoteMachine]) -> Vec<MachineGroup> {
    let mut machines = machines_of(local_rows);
    machines.extend(remotes.iter().map(remote_machine_group));
    machines
}

/// 契約15 (s8): the rows waiting on every machine; the faded rows of a
/// machine that is failing are not counted.
pub fn waiting_count_of_machines(machines: &[MachineGroup]) -> usize {
    machines
        .iter()
        .filter(|m| !m.remote.as_ref().is_some_and(|r| r.stale))
        .flat_map(|m| m.places.iter())
        .map(|p| waiting_count(p.rows.iter()))
        .sum()
}

/// The heading of this machine.
pub const THIS_MAC: &str = "This Mac";

/// The rows in place groups: no empty group, the groups in
/// [`PlaceKind::order_key`] order, each group's rows in [`sort_rows`] order.
pub fn group_by_place(rows: Vec<AgentRow>) -> Vec<PlaceGroup> {
    let mut groups: Vec<PlaceGroup> = Vec::new();
    for row in rows {
        let kind = row.origin.place_kind();
        match groups.iter_mut().find(|g| g.kind == kind) {
            Some(group) => group.rows.push(row),
            None => groups.push(PlaceGroup { title: kind.title(), kind, waiting: 0, rows: vec![row] }),
        }
    }
    for group in &mut groups {
        sort_rows(&mut group.rows);
        group.waiting = waiting_count(group.rows.iter());
    }
    groups.sort_by_key(|g| g.kind.order_key());
    groups
}

/// 段階1: always one machine, This Mac (even with no rows).
pub fn machines_of(rows: Vec<AgentRow>) -> Vec<MachineGroup> {
    vec![MachineGroup { name: THIS_MAC.to_string(), places: group_by_place(rows), remote: None }]
}

/// A row's state (契約6).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", content = "detail", rename_all = "snake_case")]
pub enum RowStatus {
    NeedsPermission,
    NeedsAnswer,
    SignInRequired,
    /// The agents list's `waitingFor`, as written (an unknown value too).
    NeedsYou(Option<String>),
    /// `progress`.
    Working(Option<u8>),
    Done,
    Error(Option<String>),
    Idle,
    /// The unknown value, as written.
    Unknown(Option<String>),
}

/// How a state is shown: a symbol and words, never colour alone.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct StatusDisplay {
    pub symbol: &'static str,
    pub label: &'static str,
    pub detail: Option<String>,
}

/// The table of 契約6.
pub fn display(status: &RowStatus) -> StatusDisplay {
    let (symbol, label, detail) = match status {
        RowStatus::NeedsPermission => ("◆", "Needs permission", None),
        RowStatus::NeedsAnswer => ("◆", "Needs an answer", None),
        RowStatus::SignInRequired => ("◆", "Sign-in required", None),
        RowStatus::NeedsYou(what) => ("◆", "Needs you", what.clone()),
        RowStatus::Working(progress) => ("●", "Working", progress.map(|p| format!("{p}%"))),
        RowStatus::Done => ("✓", "Done", None),
        RowStatus::Error(msg) => ("✕", "Error", msg.clone()),
        RowStatus::Idle => ("○", "Idle", None),
        RowStatus::Unknown(value) => ("?", "Unknown", value.clone()),
    };
    StatusDisplay { symbol, label, detail }
}

/// The group a state sorts in: waiting 0, working 1, finished (Done / Error)
/// 2, idle 3, unknown 4 (契約5).
pub fn rank(status: &RowStatus) -> u8 {
    match status {
        RowStatus::NeedsPermission
        | RowStatus::NeedsAnswer
        | RowStatus::SignInRequired
        | RowStatus::NeedsYou(_) => 0,
        RowStatus::Working(_) => 1,
        RowStatus::Done | RowStatus::Error(_) => 2,
        RowStatus::Idle => 3,
        RowStatus::Unknown(_) => 4,
    }
}

/// The state of an OSC 7501 record. A `done` that has been seen (`read`) is
/// idle (契約5).
pub fn status_from_record(record: &ProgramStatusRecord, read: bool) -> RowStatus {
    match record.state {
        RecordState::Blocked => match record.kind {
            Some(BlockedKind::Permission) => RowStatus::NeedsPermission,
            Some(BlockedKind::Question) => RowStatus::NeedsAnswer,
            Some(BlockedKind::Auth) => RowStatus::SignInRequired,
            None => RowStatus::NeedsYou(None),
        },
        RecordState::Working => RowStatus::Working(record.progress.map(|p| p.min(100))),
        RecordState::Done if read => RowStatus::Idle,
        RecordState::Done => RowStatus::Done,
        RecordState::Error => RowStatus::Error(
            record
                .msg
                .as_deref()
                .map(|m| shorten_msg(&sanitize_untrusted_text(m), MSG_MAX_CHARS))
                .filter(|m| !m.is_empty()),
        ),
        RecordState::Idle => RowStatus::Idle,
    }
}

/// The state of one entry of `claude agents --json` (see the interface
/// document §1.4 for the table).
pub fn status_from_session(session: &ClaudeSession, completed_unread: bool) -> RowStatus {
    if let Some(status) = &session.status {
        return match status {
            SessionStatus::Waiting => match &session.waiting_for {
                Some(WaitingFor::PermissionPrompt) => RowStatus::NeedsPermission,
                Some(WaitingFor::InputNeeded) | Some(WaitingFor::DialogOpen) => RowStatus::NeedsAnswer,
                Some(other) => RowStatus::NeedsYou(Some(sanitize_untrusted_text(other.as_text()))),
                None => RowStatus::NeedsYou(None),
            },
            SessionStatus::Busy => RowStatus::Working(None),
            SessionStatus::Idle if completed_unread => RowStatus::Done,
            SessionStatus::Idle => RowStatus::Idle,
            SessionStatus::Unknown(s) => RowStatus::Unknown(Some(sanitize_untrusted_text(s))),
        };
    }
    match &session.state {
        Some(BackgroundState::Working) => RowStatus::Working(None),
        Some(BackgroundState::Blocked) => RowStatus::NeedsYou(None),
        Some(BackgroundState::Done) if completed_unread => RowStatus::Done,
        Some(BackgroundState::Done) => RowStatus::Idle,
        Some(BackgroundState::Failed) => RowStatus::Error(None),
        Some(BackgroundState::Stopped) => RowStatus::Idle,
        Some(BackgroundState::Unknown(s)) => RowStatus::Unknown(Some(sanitize_untrusted_text(s))),
        None => RowStatus::Unknown(None),
    }
}

/// `busy` → `idle` is a finished piece of work, not yet seen (契約5).
pub fn completion_from_transition(previous: Option<&SessionStatus>, now: Option<&SessionStatus>) -> bool {
    matches!((previous, now), (Some(SessionStatus::Busy), Some(SessionStatus::Idle)))
}

/// A completion is seen only when its tab is the shown one and its window is
/// in front (契約5).
pub fn becomes_read(tab_active: bool, window_focused: bool) -> bool {
    tab_active && window_focused
}

/// 契約6: an idle parent with working children is working.
pub fn effective_status(root: RowStatus, active_children: usize) -> RowStatus {
    match root {
        RowStatus::Idle if active_children > 0 => RowStatus::Working(None),
        other => other,
    }
}

/// The name: `name`, else the last folder of `cwd`, else "—".
pub fn display_name(name: Option<&str>, cwd: Option<&str>) -> String {
    if let Some(name) = name.map(sanitize_untrusted_text).filter(|n| !n.trim().is_empty()) {
        return shorten_msg(&name, NAME_MAX_CHARS);
    }
    cwd.and_then(|cwd| cwd.trim_end_matches('/').rsplit('/').next())
        .filter(|last| !last.is_empty())
        .map(|last| shorten_msg(&sanitize_untrusted_text(last), NAME_MAX_CHARS))
        .unwrap_or_else(|| "—".to_string())
}

/// `home` and what is under it written with `~`.
pub fn shorten_home(path: &str, home: &str) -> String {
    let home = home.trim_end_matches('/');
    if home.is_empty() {
        return path.to_string();
    }
    if path == home {
        return "~".to_string();
    }
    match path.strip_prefix(home) {
        Some(rest) if rest.starts_with('/') => format!("~{rest}"),
        _ => path.to_string(),
    }
}

/// One line: control characters dropped, cut with `…` past `max_chars`
/// characters.
pub fn shorten_msg(msg: &str, max_chars: usize) -> String {
    let clean: Vec<char> = msg.chars().filter(|c| !c.is_control()).collect();
    if clean.len() <= max_chars {
        return clean.into_iter().collect();
    }
    let mut out: String = clean.into_iter().take(max_chars).collect();
    out.push('…');
    out
}

fn is_direction_mark(c: char) -> bool {
    matches!(
        c,
        '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
    )
}

/// Untrusted text (msg, title, name) without control characters and the
/// invisible characters that change the direction of the text.
pub fn sanitize_untrusted_text(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() && !is_direction_mark(*c)).collect()
}

/// One child record (a subagent).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChildRow {
    pub id: String,
    pub status: RowStatus,
    pub display: StatusDisplay,
    pub title: Option<String>,
    pub msg: Option<String>,
}

/// One row of the list.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AgentRow {
    /// Vellis = `terminal:<session_id>`; the other places = `pid:<pid>` /
    /// `session:<sessionId>` / `bg:<id>` (a Claude app supplement = `pid:<pid>`).
    pub key: String,
    /// "claude" only in 段階1.
    pub kind: &'static str,
    pub origin: Origin,
    pub status: RowStatus,
    pub display: StatusDisplay,
    pub name: String,
    /// Shortened with `~`, for display.
    pub cwd: Option<String>,
    /// Claude Code's `sessionId` (ties the row to its usage).
    pub session_id: Option<String>,
    pub pid: Option<i32>,
    pub started_at_ms: Option<u64>,
    /// When the state last changed.
    pub changed_at_ms: u64,
    /// While working or waiting only (one shortened line).
    pub msg: Option<String>,
    pub children: Vec<ChildRow>,
    pub active_children: usize,
    pub usage: Option<super::usage::SessionUsage>,
    /// The root the row's cwd belongs to (契約16, 段階2b); `None` = Other
    /// (no cwd). Set by [`attach_roots`].
    pub root: Option<RowRoot>,
}

/// A row's root (契約16): the folder, absolute and written with `~` (the
/// home of the row's machine).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RowRoot {
    pub path: String,
    pub display_path: String,
}

/// `cwd` as written in a row (`~` for the home) back to an absolute path.
pub(crate) fn expand_home(cwd: &str, home: Option<&str>) -> String {
    let Some(home) = home.map(|h| h.trim_end_matches('/')).filter(|h| !h.is_empty()) else {
        return cwd.to_string();
    };
    if cwd == "~" {
        return home.to_string();
    }
    match cwd.strip_prefix("~/") {
        Some(rest) => format!("{home}/{rest}"),
        None => cwd.to_string(),
    }
}

/// 契約16: each row gets the root of its cwd. The cwd (written with `~`) is
/// made absolute with `home` and handed to `root_of`; the root is kept
/// absolute and written with `~`. A row without a cwd stays Other (`root_of`
/// is not asked). Without `home` the cwd is taken as it is.
pub fn attach_roots(rows: &mut [AgentRow], home: Option<&str>, root_of: &mut dyn FnMut(&str) -> Option<String>) {
    for row in rows.iter_mut() {
        let Some(cwd) = row.cwd.as_deref().filter(|c| !c.is_empty()) else {
            continue;
        };
        let absolute = expand_home(cwd, home);
        row.root = root_of(&absolute).map(|path| {
            let display_path = match home {
                Some(home) => shorten_home(&path, home),
                None => path.clone(),
            };
            RowRoot { path, display_path }
        });
    }
}

/// The heading of the group of the rows without a root.
pub const OTHER_ROOT_NAME: &str = "Other";

/// One root group of a machine (契約16). `path` / `display_path` are `None`
/// for Other; `parent_hint` is the parent folder (written with `~`), only
/// when another root of the machine has the same `name`; `waiting` = the
/// rows of rank 0; the count is `rows.len()`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RootGroup {
    pub path: Option<String>,
    pub display_path: Option<String>,
    pub name: String,
    pub parent_hint: Option<String>,
    pub waiting: usize,
    pub rows: Vec<AgentRow>,
}

/// The last folder name of a root (`/` for `/`): the heading of its card.
pub(crate) fn root_name(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        return "/".to_string();
    }
    trimmed.rsplit('/').next().unwrap_or(trimmed).to_string()
}

/// The folder above a root, written as the root is (`~/old` for `~/old/x`).
fn parent_hint_of(root: &RowRoot) -> String {
    let parent = |text: &str| -> Option<String> {
        let text = text.trim_end_matches('/');
        match text.rfind('/') {
            Some(0) => Some("/".to_string()),
            Some(at) => Some(text[..at].to_string()),
            None => None,
        }
    };
    parent(&root.display_path).or_else(|| parent(&root.path)).unwrap_or_else(|| "/".to_string())
}

/// 契約16: the rows in root groups. The roots with a waiting row come first,
/// then the rest; within each, by name ignoring case (the same name: by
/// path). Other is last. No empty group. The rows of a group are in
/// [`sort_rows`] order (契約5). A name used by two roots or more gets the
/// parent folder as a hint.
pub fn group_by_root(rows: Vec<AgentRow>) -> Vec<RootGroup> {
    let mut named: Vec<(RowRoot, Vec<AgentRow>)> = Vec::new();
    let mut other: Vec<AgentRow> = Vec::new();
    for row in rows {
        match row.root.clone() {
            Some(root) => match named.iter_mut().find(|(r, _)| r.path == root.path) {
                Some((_, group)) => group.push(row),
                None => named.push((root, vec![row])),
            },
            None => other.push(row),
        }
    }
    let mut groups: Vec<RootGroup> = named
        .into_iter()
        .map(|(root, mut rows)| {
            sort_rows(&mut rows);
            RootGroup {
                name: root_name(&root.path),
                parent_hint: Some(parent_hint_of(&root)),
                waiting: waiting_count(rows.iter()),
                path: Some(root.path),
                display_path: Some(root.display_path),
                rows,
            }
        })
        .collect();
    for at in 0..groups.len() {
        let shared = groups.iter().filter(|g| g.name == groups[at].name).count() > 1;
        if !shared {
            groups[at].parent_hint = None;
        }
    }
    groups.sort_by(|a, b| {
        (a.waiting == 0)
            .cmp(&(b.waiting == 0))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.path.cmp(&b.path))
    });
    if !other.is_empty() {
        sort_rows(&mut other);
        groups.push(RootGroup {
            path: None,
            display_path: None,
            name: OTHER_ROOT_NAME.to_string(),
            parent_hint: None,
            waiting: waiting_count(other.iter()),
            rows: other,
        });
    }
    groups
}

/// (rank ascending, changed_at_ms descending).
pub fn sort_rows(rows: &mut Vec<AgentRow>) {
    rows.sort_by(|a, b| {
        rank(&a.status)
            .cmp(&rank(&b.status))
            .then(b.changed_at_ms.cmp(&a.changed_at_ms))
    });
}

/// 契約10: how many rows are waiting (rank 0).
pub fn waiting_count<'a>(rows: impl Iterator<Item = &'a AgentRow>) -> usize {
    rows.filter(|row| rank(&row.status) == 0).count()
}

/// What a document window reported about one terminal (契約3).
#[derive(Clone, Debug, PartialEq)]
pub struct TerminalRecords {
    pub session_id: u32,
    pub label: String,
    pub tab_title: String,
    pub root_name: String,
    pub records: Vec<ProgramStatusRecord>,
    /// The root record's `done` has been seen.
    pub read: bool,
}

/// What [`merge_rows`] reads.
pub struct MergeInput<'a> {
    pub sessions: &'a [ClaudeSession],
    pub terminals: &'a [TerminalRecords],
    pub shells: &'a [TerminalShell],
    /// "busy → idle, not yet seen" of a session (remembered by the caller).
    pub completed_unread: &'a dyn Fn(&ClaudeSession) -> bool,
    /// The material of the walk up the parents (real: `process::facts_of`).
    pub facts_of: &'a dyn Fn(i32) -> Option<ProcessFacts>,
    pub alive: &'a dyn Fn(i32) -> bool,
    pub tty_of: &'a dyn Fn(i32) -> Option<String>,
    /// The cwd of a Claude app supplement (real: `process::cwd_of`).
    pub cwd_of: &'a dyn Fn(i32) -> Option<String>,
    /// Every process on the machine (real: `process::all_pids`); read only
    /// for the Claude app supplement.
    pub pids: &'a [i32],
    pub home: &'a str,
    pub now_ms: u64,
}

/// The records of `app=claude-code` (other programs' rows are 段階2).
fn claude_records(records: &[ProgramStatusRecord]) -> Vec<ProgramStatusRecord> {
    records
        .iter()
        .filter(|r| r.app.as_deref() == Some(CLAUDE_CODE_APP))
        .cloned()
        .collect()
}

fn clean_optional(text: Option<&str>, max: usize) -> Option<String> {
    text.map(|t| shorten_msg(&sanitize_untrusted_text(t), max))
        .filter(|t| !t.is_empty())
}

fn child_rows(records: &[ProgramStatusRecord]) -> Vec<ChildRow> {
    records
        .iter()
        .filter_map(|r| {
            let id = r.id.as_deref()?;
            let status = status_from_record(r, false);
            Some(ChildRow {
                id: shorten_msg(&sanitize_untrusted_text(id), NAME_MAX_CHARS),
                display: display(&status),
                status,
                title: clean_optional(r.title.as_deref(), NAME_MAX_CHARS),
                msg: clean_optional(r.msg.as_deref(), MSG_MAX_CHARS),
            })
        })
        .collect()
}

/// The state, change time, message and children that the records give a row;
/// `None` when the records hold no root (the state then comes from the
/// agents list).
pub(crate) struct FromRecords {
    pub(crate) status: Option<RowStatus>,
    pub(crate) changed_at_ms: Option<u64>,
    pub(crate) msg: Option<String>,
    pub(crate) children: Vec<ChildRow>,
    pub(crate) active_children: usize,
}

pub(crate) fn from_records(records: &[ProgramStatusRecord], read: bool) -> FromRecords {
    let root = root_record(records);
    FromRecords {
        status: root.map(|r| status_from_record(r, read)),
        changed_at_ms: root.map(|r| r.changed_at_ms),
        msg: root.and_then(|r| clean_optional(r.msg.as_deref(), MSG_MAX_CHARS)),
        children: child_rows(records),
        active_children: active_child_count(records),
    }
}

/// The message is shown while working or waiting only.
pub(crate) fn msg_for(status: &RowStatus, msg: Option<String>) -> Option<String> {
    (rank(status) <= 1).then_some(msg).flatten()
}

fn session_key(session: &ClaudeSession, index: usize) -> String {
    if let Some(pid) = session.pid {
        return format!("pid:{pid}");
    }
    if let Some(sid) = &session.session_id {
        return format!("session:{sid}");
    }
    match &session.id {
        Some(id) => format!("bg:{id}"),
        None => format!("bg:#{index}"),
    }
}

/// 契約4・5: every row in one list, sorted with [`sort_rows`] (the groups are
/// made by [`group_by_place`] / [`machines_of`]).
///
/// - A session with a pid is left out when `alive` says it is gone; its place
///   is [`place_of`]. Under a Vellis terminal's shell it becomes one row with
///   that terminal's records: name, `sessionId`, cwd and start time from the
///   session, the state, msg and children from OSC 7501 when there is a
///   record, else the state from the session. Any other place keeps the
///   session's state and carries the tty; it never takes a terminal's
///   records.
/// - A terminal with records but no session in the list is a Vellis row of
///   its own (named after its tab); no records, no row.
/// - A session without a pid is Background.
/// - The Claude app supplement: a live `claude` of `pids` whose place is the
///   Claude app, whose pid no session has and whose parent is not a `claude`
///   is a row of its own, `? Unknown`, named `claude`, with the cwd of
///   `cwd_of` (契約4, 2026-12-06).
pub fn merge_rows(input: &MergeInput<'_>) -> Vec<AgentRow> {
    let mut rows: Vec<AgentRow> = Vec::new();
    let mut used_terminals: HashSet<u32> = HashSet::new();

    for (index, session) in input.sessions.iter().enumerate() {
        if let Some(pid) = session.pid {
            if !(input.alive)(pid) {
                continue;
            }
        }
        let place = match session.pid {
            Some(pid) => place_of(pid, input.shells, input.facts_of),
            None => Place::Background,
        };
        let name = display_name(session.name.as_deref(), session.cwd.as_deref());
        let cwd = session.cwd.as_deref().map(|c| shorten_home(&sanitize_untrusted_text(c), input.home));
        let session_status = status_from_session(session, (input.completed_unread)(session));
        match place {
            Place::Vellis { session_id, label } if !used_terminals.contains(&session_id) => {
                used_terminals.insert(session_id);
                let terminal = input.terminals.iter().find(|t| t.session_id == session_id);
                let records = terminal.map(|t| claude_records(&t.records)).unwrap_or_default();
                let read = terminal.is_some_and(|t| t.read);
                let from = from_records(&records, read);
                let status = effective_status(from.status.unwrap_or(session_status), from.active_children);
                rows.push(AgentRow {
                    key: format!("terminal:{session_id}"),
                    kind: "claude",
                    origin: vellis_origin(session_id, label, terminal),
                    display: display(&status),
                    msg: msg_for(&status, from.msg),
                    status,
                    name,
                    cwd,
                    session_id: session.session_id.clone(),
                    pid: session.pid,
                    started_at_ms: session.started_at_ms,
                    changed_at_ms: from.changed_at_ms.unwrap_or(input.now_ms),
                    children: from.children,
                    active_children: from.active_children,
                    usage: None,
                    root: None,
                });
            }
            place => {
                let origin = match place {
                    // A second session under the same shell (rare): its own
                    // row, with the agents list's state.
                    Place::Vellis { session_id, label } => {
                        let terminal = input.terminals.iter().find(|t| t.session_id == session_id);
                        vellis_origin(session_id, label, terminal)
                    }
                    other => Origin::of_place(other, session.pid.and_then(|pid| (input.tty_of)(pid))),
                };
                rows.push(AgentRow {
                    key: session_key(session, index),
                    kind: "claude",
                    origin,
                    display: display(&session_status),
                    status: session_status,
                    name,
                    cwd,
                    session_id: session.session_id.clone(),
                    pid: session.pid,
                    started_at_ms: session.started_at_ms,
                    changed_at_ms: input.now_ms,
                    msg: None,
                    children: Vec::new(),
                    active_children: 0,
                    usage: None,
                    root: None,
                });
            }
        }
    }

    for terminal in input.terminals {
        if used_terminals.contains(&terminal.session_id) {
            continue;
        }
        let records = claude_records(&terminal.records);
        if records.is_empty() {
            continue;
        }
        let from = from_records(&records, terminal.read);
        let status = effective_status(from.status.unwrap_or(RowStatus::Idle), from.active_children);
        let changed_at_ms = from
            .changed_at_ms
            .or_else(|| records.iter().map(|r| r.changed_at_ms).max())
            .unwrap_or(input.now_ms);
        let tab_title = clean_name(&terminal.tab_title);
        rows.push(AgentRow {
            key: format!("terminal:{}", terminal.session_id),
            kind: "claude",
            origin: Origin::Vellis {
                session_id: terminal.session_id,
                label: terminal.label.clone(),
                root_name: clean_name(&terminal.root_name),
                tab_title: tab_title.clone(),
            },
            display: display(&status),
            msg: msg_for(&status, from.msg),
            status,
            name: if tab_title.is_empty() { "—".to_string() } else { tab_title },
            cwd: None,
            session_id: None,
            pid: None,
            started_at_ms: None,
            changed_at_ms,
            children: from.children,
            active_children: from.active_children,
            usage: None,
            root: None,
        });
    }

    rows.extend(claude_app_supplements(input));
    sort_rows(&mut rows);
    rows
}

/// Issue #963: the tmux rows get the name of their tmux session. From the
/// row's pid itself up the parents (at most [`MAX_WALK_DEPTH`] steps; a pid
/// ≤ 1, an unknown parent or a cycle ends the walk), the first pid that is a
/// pane of `panes` (pane pid → session name) gives the name, cleaned like any
/// untrusted text. Rows of other places, rows without a pid and rows with no
/// pane up their parents are left as they are.
pub fn attach_tmux_sessions(
    rows: &mut [AgentRow],
    parent_of: &dyn Fn(i32) -> Option<i32>,
    panes: &HashMap<i32, String>,
) {
    if panes.is_empty() {
        return;
    }
    for row in rows.iter_mut() {
        let Origin::Tmux { session, .. } = &mut row.origin else {
            continue;
        };
        let Some(pid) = row.pid else {
            continue;
        };
        if let Some(name) = pane_session_up_the_parents(pid, parent_of, panes) {
            *session = Some(name);
        }
    }
}

fn pane_session_up_the_parents(
    pid: i32,
    parent_of: &dyn Fn(i32) -> Option<i32>,
    panes: &HashMap<i32, String>,
) -> Option<String> {
    let mut seen: HashSet<i32> = HashSet::new();
    let mut current = pid;
    for _ in 0..MAX_WALK_DEPTH {
        if current <= 1 || !seen.insert(current) {
            return None;
        }
        if let Some(name) = panes.get(&current) {
            let name = clean_name(name);
            return (!name.is_empty()).then_some(name);
        }
        current = parent_of(current)?;
    }
    None
}

/// The origin of a Vellis row: the window and tab from the terminal's report
/// when there is one.
pub(crate) fn vellis_origin(session_id: u32, label: String, terminal: Option<&TerminalRecords>) -> Origin {
    Origin::Vellis {
        session_id,
        label: terminal.map(|t| t.label.clone()).unwrap_or(label),
        root_name: terminal.map(|t| clean_name(&t.root_name)).unwrap_or_default(),
        tab_title: terminal.map(|t| clean_name(&t.tab_title)).unwrap_or_default(),
    }
}

/// The Claude app's sessions that the agents list may not show (契約4,
/// 2026-12-06): a live `claude` whose first place up the parents is the
/// Claude app, whose pid no session has, and whose parent is not a `claude`
/// (a subprocess is not a session). Its state is not known, and not made up.
fn claude_app_supplements(input: &MergeInput<'_>) -> Vec<AgentRow> {
    let listed: HashSet<i32> = input.sessions.iter().filter_map(|s| s.pid).collect();
    let claude_app = Place::App { name: CLAUDE_APP_NAME.to_string() };
    let mut seen: HashSet<i32> = HashSet::new();
    let mut rows = Vec::new();
    for &pid in input.pids {
        if listed.contains(&pid) || !seen.insert(pid) {
            continue;
        }
        let Some(facts) = (input.facts_of)(pid) else {
            continue;
        };
        if !facts.is_claude() || !(input.alive)(pid) {
            continue;
        }
        if (input.facts_of)(facts.parent).is_some_and(|parent| parent.is_claude()) {
            continue;
        }
        if place_of(pid, input.shells, input.facts_of) != claude_app {
            continue;
        }
        let status = RowStatus::Unknown(None);
        rows.push(AgentRow {
            key: format!("pid:{pid}"),
            kind: "claude",
            origin: Origin::App { name: CLAUDE_APP_NAME.to_string(), tty: (input.tty_of)(pid) },
            display: display(&status),
            status,
            name: "claude".to_string(),
            cwd: (input.cwd_of)(pid).map(|c| shorten_home(&sanitize_untrusted_text(&c), input.home)),
            session_id: None,
            pid: Some(pid),
            started_at_ms: None,
            changed_at_ms: input.now_ms,
            msg: None,
            children: Vec::new(),
            active_children: 0,
            usage: None,
            root: None,
        });
    }
    rows
}

pub(crate) fn clean_name(text: &str) -> String {
    shorten_msg(&sanitize_untrusted_text(text), NAME_MAX_CHARS)
}

/// What every window is sent.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AgentsSnapshot {
    /// [`machines_of`] of the rows (段階1: This Mac only, even with no rows).
    pub machines: Vec<MachineGroup>,
    /// Every row of rank 0, on every machine.
    pub waiting_count: usize,
    pub usage: super::usage::UsageState,
    /// The words of 契約11, when the last run failed.
    pub failure: Option<String>,
    /// The rows are the last good list, kept after a failure.
    pub stale: bool,
    /// When the agents list was last read successfully.
    pub updated_at_ms: Option<u64>,
    pub generated_at_ms: u64,
}

/// 契約11: a failure keeps the rows as they were, says what went wrong and
/// marks the list as old. Nothing is made up.
pub fn apply_failure(snapshot: &mut AgentsSnapshot, failure: &AgentsFailure, searched: &str) {
    snapshot.failure = Some(failure_message(failure, searched));
    snapshot.stale = true;
}
