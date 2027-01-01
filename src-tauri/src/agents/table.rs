//! The rows of the Agents window: their state, how it is shown, the order and
//! the machine → place groups (requirements.md #94 契約4・5・6・10・11,
//! 2026-12-06).
//!
//! Everything here is a pure function of what was read (the agents list, the
//! terminals' OSC 7501 records) and of the process lookups passed in, so the
//! rules are tested without real sessions.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Serialize;

use super::claude_cli::{
    failure_message, AgentsFailure, BackgroundState, ClaudeSession, SessionStatus, WaitingFor,
};
use super::process::{place_of, Place, ProcessFacts, TerminalShell, MAX_WALK_DEPTH};
use super::program_status::{root_record, BlockedKind, ProgramStatusRecord, RecordState};
use super::subagents::SubagentRow;

/// The only `app=` whose records become rows in 段階1.
const CLAUDE_CODE_APP: &str = "claude-code";
/// A row's `msg` is cut to this many characters.
const MSG_MAX_CHARS: usize = 120;
/// A name or title from the terminal is cut to this many characters.
pub(crate) const NAME_MAX_CHARS: usize = 120;

/// Where a row's session runs. Only a Vellis row has a window and a tab (契約7
/// can bring it to the front); the other rows carry the tty as a hint.
///
/// Its JSON is tagged by `place`: a [`Origin::TmuxBackground`] row is a
/// `tmux` row with `background_id` and `pane_pid`, and a
/// [`Origin::BackgroundOutsideTmux`] row a `background` row with
/// `outside_tmux: true` (requirements.md #109 契約1・3).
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
    /// requirements.md #109 契約1: a background session that a client in a
    /// tmux pane (`claude attach <id>` / `claude agents`) is attached to.
    /// `tty` is the client's (the pane's), `session` the tmux session's name,
    /// `background_id` the agents list's `id`, `pane_pid` the pane's process,
    /// `client` what runs in that pane (its JSON has a `client` key only for
    /// a `claude agents` pane: requirements.md #110 ends it differently).
    #[serde(rename = "tmux")]
    TmuxBackground {
        tty: Option<String>,
        session: String,
        background_id: String,
        pane_pid: i32,
        #[serde(skip_serializing_if = "PaneClient::is_attach")]
        client: PaneClient,
    },
    /// `name` is the bundle's name without `.app` ("Claude", "iTerm", "Terminal"…).
    App { name: String, tty: Option<String> },
    Background { tty: Option<String> },
    /// requirements.md #109 契約3: a background session (of this Mac, or
    /// of an ssh root's machine: ステージ2) that no tmux pane of its machine is
    /// attached to.
    #[serde(rename = "background", serialize_with = "outside_tmux_json")]
    BackgroundOutsideTmux { tty: Option<String> },
    Other { tty: Option<String> },
}

/// The client a [`Origin::TmuxBackground`] row is attached from
/// (requirements.md #109 契約1・2).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PaneClient {
    /// `claude attach <id>`: the pane shows this session only.
    Attach,
    /// `claude agents` whose pane title names the session: the pane is the
    /// agent view, which shows the other background sessions too.
    AgentView,
}

impl PaneClient {
    fn is_attach(&self) -> bool {
        *self == PaneClient::Attach
    }
}

/// The JSON of [`Origin::BackgroundOutsideTmux`] after its `place`.
fn outside_tmux_json<S: serde::Serializer>(tty: &Option<String>, serializer: S) -> Result<S::Ok, S::Error> {
    #[derive(Serialize)]
    struct OutsideTmux<'a> {
        tty: &'a Option<String>,
        outside_tmux: bool,
    }
    OutsideTmux { tty, outside_tmux: true }.serialize(serializer)
}

impl Origin {
    /// The group this row belongs to.
    pub fn place_kind(&self) -> PlaceKind {
        match self {
            Origin::Vellis { .. } => PlaceKind::Vellis,
            Origin::Tmux { .. } | Origin::TmuxBackground { .. } => PlaceKind::Tmux,
            Origin::App { name, .. } => PlaceKind::App { name: name.clone() },
            Origin::Background { .. } | Origin::BackgroundOutsideTmux { .. } => PlaceKind::Background,
            Origin::Other { .. } => PlaceKind::Other,
        }
    }

    /// The tty hint (a Vellis row has none).
    pub fn tty(&self) -> Option<&str> {
        match self {
            Origin::Vellis { .. } => None,
            Origin::Tmux { tty, .. }
            | Origin::TmuxBackground { tty, .. }
            | Origin::App { tty, .. }
            | Origin::Background { tty }
            | Origin::BackgroundOutsideTmux { tty }
            | Origin::Other { tty } => tty.as_deref(),
        }
    }

    /// Whether this is a background session's row, in any of its three forms
    /// (requirements.md #109: attached from a tmux pane, outside tmux, or as
    /// the agents list gave it).
    pub fn is_background_session(&self) -> bool {
        matches!(self, Origin::Background { .. } | Origin::BackgroundOutsideTmux { .. } | Origin::TmuxBackground { .. })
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
    /// 要件124 契約1: the roots (git's main folder) of the document windows
    /// on this machine. `display_path` is written with `~` on This Mac and
    /// as the path for an ssh host. Not sent itself: it shows in `roots`.
    pub window_roots: Vec<RowRoot>,
}

impl MachineGroup {
    /// 契約16: every row of the machine in root groups ([`group_by_root`]),
    /// with the window roots (要件124 契約1).
    pub fn roots(&self) -> Vec<RootGroup> {
        group_by_root(self.places.iter().flat_map(|p| p.rows.iter().cloned()).collect(), &self.window_roots)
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
    /// 要件124 契約1 の 3: an ssh host that is not in Machines, shown for its
    /// windows only (its sessions are never read).
    WindowsOnly,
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
        window_roots: Vec::new(),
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
    vec![MachineGroup { name: THIS_MAC.to_string(), places: group_by_place(rows), remote: None, window_roots: Vec::new() }]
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
    /// No state at all (requirements.md #109 契約2: the `agent view` row of
    /// a `claude agents` pane): shown with no symbol and no words.
    NoState,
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
        RowStatus::NoState => ("", "", None),
    };
    StatusDisplay { symbol, label, detail }
}

/// The group a state sorts in: waiting 0, working 1, finished (Done / Error)
/// 2, idle 3, unknown 4 (契約5); no state at all 5 (requirements.md #109
/// 契約2: never counted as waiting, never above a row with a state).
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
        RowStatus::NoState => 5,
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

/// Invisible characters dropped wherever they are: zero width space, zero
/// width no-break space (BOM), soft hyphen, line and paragraph separators,
/// word joiner and the invisible math operators after it (U+2061-U+2064),
/// Mongolian vowel separator, and all the tag characters (U+E0000-U+E007F; the
/// flag of a region such as England becomes the black flag, Issue #1222).
fn is_invisible_mark(c: char) -> bool {
    matches!(
        c,
        '\u{200B}'
            | '\u{FEFF}'
            | '\u{00AD}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{2060}'..='\u{2064}'
            | '\u{180E}'
            | '\u{E0000}'..='\u{E007F}'
    )
}

/// Zero width non-joiner (U+200C) and zero width joiner (U+200D).
fn is_joiner(c: char) -> bool {
    matches!(c, '\u{200C}' | '\u{200D}')
}

/// Emoji and emoji-like symbols that ZWJ sequences join (U+FE0F included).
fn is_emoji_for_joiner(c: char) -> bool {
    matches!(
        c,
        '\u{1F000}'..='\u{1FAFF}'
            | '\u{2600}'..='\u{27BF}'
            | '\u{2300}'..='\u{23FF}'
            | '\u{2B00}'..='\u{2BFF}'
            | '\u{FE0F}'
            | '\u{00A9}'
            | '\u{00AE}'
            | '\u{203C}'
            | '\u{2049}'
            | '\u{2122}'
            | '\u{2139}'
            | '\u{2194}'..='\u{2199}'
            | '\u{21A9}'..='\u{21AA}'
            | '\u{3030}'
            | '\u{303D}'
            | '\u{3297}'
            | '\u{3299}'
    )
}

/// Scripts whose shaping uses joiners: Arabic, Syriac, NKo, Mandaic, the
/// Indic scripts, Tibetan, Myanmar, Khmer and Mongolian.
fn is_joining_script(c: char) -> bool {
    matches!(
        c,
        '\u{0600}'..='\u{06FF}'
            | '\u{0750}'..='\u{077F}'
            | '\u{0870}'..='\u{08FF}'
            | '\u{FB50}'..='\u{FDFF}'
            | '\u{FE70}'..='\u{FEFE}'
            | '\u{0700}'..='\u{074F}'
            | '\u{07C0}'..='\u{07FF}'
            | '\u{0840}'..='\u{085F}'
            | '\u{0900}'..='\u{0DFF}'
            | '\u{0F00}'..='\u{0FFF}'
            | '\u{1000}'..='\u{109F}'
            | '\u{1780}'..='\u{17FF}'
            | '\u{1800}'..='\u{18AF}'
    )
}

/// A character a joiner may stand next to: an emoji ([`is_emoji_for_joiner`])
/// or a letter of a script that uses joiners ([`is_joining_script`]). Other
/// characters (CJK, Cyrillic, Hangul, Latin, combining marks, ...) are left
/// out because a joiner between them only serves to make one name look like
/// another.
fn may_be_joined(c: Option<char>) -> bool {
    c.is_some_and(|c| is_emoji_for_joiner(c) || is_joining_script(c))
}

/// Untrusted text (msg, title, name) without control characters, the
/// invisible characters that change the direction of the text, and the
/// characters of [`is_invisible_mark`]. A joiner (U+200C, U+200D) is kept
/// only when the characters just before and just after it, looked at after
/// the other characters are dropped, both satisfy [`may_be_joined`] (so emoji
/// ZWJ sequences and the joiners of scripts such as Persian or Devanagari
/// stay); a joiner at either end or next to another joiner is dropped.
/// Sanitizing twice gives the same text.
///
/// The page has a twin, `sanitizeUntrustedText` in `src/lib/untrusted-text.ts`
/// (Issue #1048), with the same ranges as [`is_direction_mark`],
/// [`is_invisible_mark`], [`is_joiner`], [`is_emoji_for_joiner`] and
/// [`is_joining_script`]: when changing one, change the other too (both are
/// checked against `tests/fixtures/issue1048/` and `issue1222/`).
pub fn sanitize_untrusted_text(text: &str) -> String {
    let kept: Vec<char> = text
        .chars()
        .filter(|&c| !c.is_control() && !is_direction_mark(c) && !is_invisible_mark(c))
        .collect();
    kept.iter()
        .enumerate()
        .filter(|&(i, &c)| {
            if !is_joiner(c) {
                return true;
            }
            let before = i.checked_sub(1).and_then(|j| kept.get(j)).copied();
            let after = kept.get(i + 1).copied();
            may_be_joined(before) && may_be_joined(after)
        })
        .map(|(_, &c)| c)
        .collect()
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
    /// Shortened with `~`, as it is on the disk (Issue #1047: roots and
    /// worktrees are matched with it); its JSON is the shown value
    /// ([`sanitize_untrusted_text`]), and [`copy_paths`] carries the raw one.
    #[serde(serialize_with = "serialize_shown_option")]
    pub cwd: Option<String>,
    /// Claude Code's `sessionId` (ties the row to its usage).
    pub session_id: Option<String>,
    pub pid: Option<i32>,
    pub started_at_ms: Option<u64>,
    /// When the state last changed.
    pub changed_at_ms: u64,
    /// While working or waiting only (one shortened line).
    pub msg: Option<String>,
    /// requirements.md #122: the subagents of the session (its `meta.json`
    /// files), set by [`super::subagents::attach_subagents`]; never the OSC
    /// 7501 child records.
    pub children: Vec<SubagentRow>,
    /// How many of them are running (契約7 of #122).
    pub active_children: usize,
    pub usage: Option<super::usage::SessionUsage>,
    /// The root the row's cwd belongs to (契約16, 段階2b); `None` = Other
    /// (no cwd). Set by [`attach_roots`].
    pub root: Option<RowRoot>,
}

/// A row's root (契約16): the folder, absolute and written with `~` (the
/// home of the row's machine), as it is on the disk (Issue #1047); its JSON
/// is the shown value ([`sanitize_untrusted_text`]).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RowRoot {
    #[serde(serialize_with = "serialize_shown")]
    pub path: String,
    #[serde(serialize_with = "serialize_shown")]
    pub display_path: String,
}

/// Issue #1047: a path as it is shown on the screen.
pub(crate) fn serialize_shown<S: serde::Serializer>(text: &str, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(&sanitize_untrusted_text(text))
}

fn serialize_shown_option<S: serde::Serializer>(text: &Option<String>, serializer: S) -> Result<S::Ok, S::Error> {
    text.as_deref().map(sanitize_untrusted_text).serialize(serializer)
}

/// Issue #1047: row key → the row's cwd as it is on the disk (written as the
/// cwd is), for Copy, only for the rows whose cwd is shown otherwise
/// ([`sanitize_untrusted_text`] changes it) and has no control character.
pub fn copy_paths<'a>(rows: impl IntoIterator<Item = &'a AgentRow>) -> BTreeMap<&'a str, &'a str> {
    rows.into_iter()
        .filter_map(|row| {
            let cwd = row.cwd.as_deref()?;
            (!cwd.chars().any(char::is_control) && sanitize_untrusted_text(cwd) != cwd).then_some((row.key.as_str(), cwd))
        })
        .collect()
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
    /// 要件124 契約3 の 1: a document window has this root (Show Window).
    /// Never for Other.
    pub has_window: bool,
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
/// path). Then the roots of `windows` without a row (要件124 契約1 の 5: by
/// name ignoring case, the same name by path). Other is last. A root is a
/// group only with a row or a window. The rows of a group are in
/// [`sort_rows`] order (契約5). A name used by two roots or more gets the
/// parent folder as a hint. The cards are shown only, so they are made of
/// the roots as shown (Issue #1047: [`sanitize_untrusted_text`]); two roots
/// that look the same are one card.
pub fn group_by_root(rows: Vec<AgentRow>, windows: &[RowRoot]) -> Vec<RootGroup> {
    let shown = |root: &RowRoot| RowRoot {
        path: sanitize_untrusted_text(&root.path),
        display_path: sanitize_untrusted_text(&root.display_path),
    };
    let mut named: Vec<(RowRoot, Vec<AgentRow>)> = Vec::new();
    let mut other: Vec<AgentRow> = Vec::new();
    for row in rows {
        let Some(root) = row.root.as_ref() else {
            other.push(row);
            continue;
        };
        let root = shown(root);
        match named.iter_mut().find(|(r, _)| r.path == root.path) {
            Some((_, group)) => group.push(row),
            None => named.push((root, vec![row])),
        }
    }
    let mut window_paths: Vec<String> = Vec::new();
    for window in windows {
        let root = shown(window);
        if window_paths.contains(&root.path) {
            continue;
        }
        window_paths.push(root.path.clone());
        if !named.iter().any(|(r, _)| r.path == root.path) {
            named.push((root, Vec::new()));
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
                has_window: window_paths.contains(&root.path),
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
    // waiting → the other agent groups → the window-only groups
    let tier = |g: &RootGroup| if g.waiting > 0 { 0 } else if !g.rows.is_empty() { 1 } else { 2 };
    groups.sort_by(|a, b| {
        tier(a)
            .cmp(&tier(b))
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
            has_window: false,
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

/// The state, change time and message that the records' root gives a row;
/// `None` when the records hold no root (the state then comes from the
/// agents list). The child records are not used (requirements.md #122
/// 契約1・7: the subagents come from their `meta.json`).
pub(crate) struct FromRecords {
    pub(crate) status: Option<RowStatus>,
    pub(crate) changed_at_ms: Option<u64>,
    pub(crate) msg: Option<String>,
}

pub(crate) fn from_records(records: &[ProgramStatusRecord], read: bool) -> FromRecords {
    let root = root_record(records);
    FromRecords {
        status: root.map(|r| status_from_record(r, read)),
        changed_at_ms: root.map(|r| r.changed_at_ms),
        msg: root.and_then(|r| clean_optional(r.msg.as_deref(), MSG_MAX_CHARS)),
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
///   session, the state and msg from OSC 7501 when there is a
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
        let cwd = session.cwd.as_deref().map(|c| shorten_home(c, input.home));
        let session_status = status_from_session(session, (input.completed_unread)(session));
        match place {
            Place::Vellis { session_id, label } if !used_terminals.contains(&session_id) => {
                used_terminals.insert(session_id);
                let terminal = input.terminals.iter().find(|t| t.session_id == session_id);
                let records = terminal.map(|t| claude_records(&t.records)).unwrap_or_default();
                let read = terminal.is_some_and(|t| t.read);
                let from = from_records(&records, read);
                let status = from.status.unwrap_or(session_status);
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
                    children: Vec::new(),
                    active_children: 0,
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
        let status = from.status.unwrap_or(RowStatus::Idle);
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
            children: Vec::new(),
            active_children: 0,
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
    let (_, name) = pane_up_the_parents(pid, parent_of, panes)?;
    let name = clean_name(name);
    (!name.is_empty()).then_some(name)
}

/// The walk of Issue #963: from `pid` itself up its parents (at most
/// [`MAX_WALK_DEPTH`] steps; a pid ≤ 1, an unknown parent or a cycle ends
/// it), the first pid that is a pane of `panes`, with what `panes` holds for
/// it.
pub(crate) fn pane_up_the_parents<'a, V>(
    pid: i32,
    parent_of: &dyn Fn(i32) -> Option<i32>,
    panes: &'a HashMap<i32, V>,
) -> Option<(i32, &'a V)> {
    let mut seen: HashSet<i32> = HashSet::new();
    let mut current = pid;
    for _ in 0..MAX_WALK_DEPTH {
        if current <= 1 || !seen.insert(current) {
            return None;
        }
        if let Some(pane) = panes.get(&current) {
            return Some((current, pane));
        }
        current = parent_of(current)?;
    }
    None
}

/// The background session a row stands for: by its process, else by its
/// session id.
pub(crate) fn background_session_of<'a>(row: &AgentRow, sessions: &'a [ClaudeSession]) -> Option<&'a ClaudeSession> {
    let background = || sessions.iter().filter(|s| s.is_background());
    let by_pid = row.pid.and_then(|pid| background().find(|s| s.pid == Some(pid)));
    by_pid.or_else(|| {
        let sid = row.session_id.as_deref()?;
        background().find(|s| s.session_id.as_deref() == Some(sid))
    })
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
            cwd: (input.cwd_of)(pid).map(|c| shorten_home(&c, input.home)),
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

/// What every window is sent. Its JSON also carries `paths` ([`copy_paths`]
/// of every row of every machine) when there is one (Issue #1047).
#[derive(Clone, Debug, PartialEq)]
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

impl Serialize for AgentsSnapshot {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        #[derive(Serialize)]
        struct Wire<'a> {
            machines: &'a [MachineGroup],
            waiting_count: usize,
            usage: &'a super::usage::UsageState,
            failure: &'a Option<String>,
            stale: bool,
            updated_at_ms: Option<u64>,
            generated_at_ms: u64,
            #[serde(skip_serializing_if = "BTreeMap::is_empty")]
            paths: BTreeMap<&'a str, &'a str>,
        }
        // Every field is named here, so one added later fails to compile until it is sent too.
        let Self { machines, waiting_count, usage, failure, stale, updated_at_ms, generated_at_ms } = self;
        Wire {
            machines,
            waiting_count: *waiting_count,
            usage,
            failure,
            stale: *stale,
            updated_at_ms: *updated_at_ms,
            generated_at_ms: *generated_at_ms,
            paths: copy_paths(machines.iter().flat_map(|m| m.places.iter().flat_map(|p| p.rows.iter()))),
        }
        .serialize(serializer)
    }
}

/// 契約11: a failure keeps the rows as they were, says what went wrong and
/// marks the list as old. Nothing is made up.
pub fn apply_failure(snapshot: &mut AgentsSnapshot, failure: &AgentsFailure, searched: &str) {
    snapshot.failure = Some(failure_message(failure, searched));
    snapshot.stale = true;
}
