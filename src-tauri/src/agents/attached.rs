//! Which tmux pane a background session is attached from (requirements.md
//! #109 契約1〜3: this Mac's rows in ステージ1; the rows of an ssh root's
//! machine in ステージ2, 契約8, through [`attach_background_clients_keyed`]).
//!
//! A *client* is a `claude attach <id>` or a `claude agents` (the agent view)
//! running under a tmux pane. [`attach_background_clients`] gives the row of
//! a background session that a client is attached to the place of that pane
//! ([`Origin::TmuxBackground`]), adds one `agent view` row for a
//! `claude agents` pane whose session cannot be told, and marks the
//! background rows no pane is attached to ([`Origin::BackgroundOutsideTmux`]).
//! A pure function of what was read, so it is tested without real sessions.
//! While the panes are unknown (no read yet, no tmux, a failed read) nothing
//! is tied, added or marked (code-review 指摘1).

use std::collections::{HashMap, HashSet};

use super::claude_cli::ClaudeSession;
use crate::agent_panel::claude_attach_check;
use super::process::ProcessFacts;
use super::table::{
    background_session_of, clean_name, display, pane_up_the_parents, shorten_home, AgentRow, Origin,
    PaneClient, RowStatus,
};
use crate::tmux::{TmuxClient, TmuxPaneTitle};

/// The name of the row of a `claude agents` pane whose session cannot be told.
pub const AGENT_VIEW_NAME: &str = "agent view";

/// The end of the title of a `claude agents` pane that shows the list.
const AGENT_LIST_TITLE_END: &str = "claude agents";
/// The mark Claude Code puts at the end of a cut title.
const ELLIPSIS: char = '\u{2026}';
/// Claude Code's state mark at the head of a pane title: `✳` when idle.
const IDLE_MARK: char = '\u{2733}';
/// ... and a braille spinner while it works.
const SPINNER_MARKS: std::ops::RangeInclusive<char> = '\u{2800}'..='\u{28FF}';

/// What [`attach_background_clients`] reads.
pub struct BackgroundClientsInput<'a> {
    /// The current `claude agents --json`.
    pub sessions: &'a [ClaudeSession],
    /// Every process on this Mac (real: `process::all_pids`).
    pub pids: &'a [i32],
    /// Parent, name and argv (real: `process::facts_of`).
    pub facts_of: &'a dyn Fn(i32) -> Option<ProcessFacts>,
    pub tty_of: &'a dyn Fn(i32) -> Option<String>,
    pub cwd_of: &'a dyn Fn(i32) -> Option<String>,
    /// Pane pid → the tmux session's name and the pane's title; `None` while
    /// the panes are unknown (not read yet, no tmux, a failed read).
    pub panes: Option<&'a HashMap<i32, TmuxPaneTitle>>,
    pub home: &'a str,
    pub now_ms: u64,
}

/// A client under a tmux pane: `claude attach <id>` (tied by the id) or
/// `claude agents` (tied by the pane's title).
struct Client<'a> {
    pid: i32,
    kind: PaneClient,
    /// The argument of `claude attach`.
    argument: Option<String>,
    pane_pid: i32,
    pane: &'a TmuxPaneTitle,
}

impl Client<'_> {
    /// The id of the background session of `sessions` it is attached to;
    /// `None` when that cannot be told.
    fn background_id<'s>(&self, sessions: &'s [ClaudeSession]) -> Option<&'s str> {
        let tied = match self.kind {
            PaneClient::Attach => self.argument.as_deref().and_then(|id| session_by_id(sessions, id)),
            PaneClient::AgentView => session_by_title(sessions, &self.pane.title),
        };
        tied?.id.as_deref()
    }
}

/// Where a background session is attached from.
struct Attachment<'a> {
    client: PaneClient,
    /// The tmux session's name as the row shows it ([`clean_name`]).
    session_name: String,
    /// ... and as tmux gave it, to open the session by (Issue #1143).
    raw_session_name: &'a str,
    pane_pid: i32,
    tty: Option<String>,
}

impl Attachment<'_> {
    /// `claude attach <id>` first, then by the tmux session's name as shown.
    fn order(&self) -> (bool, &str, i32) {
        (self.client == PaneClient::AgentView, self.session_name.as_str(), self.pane_pid)
    }
}

/// requirements.md #109 契約1〜3: `rows` (this Mac's, after `merge_rows`) with
/// the background sessions tied to the tmux panes they are attached from.
///
/// - The row of a background session that a client is attached to changes
///   its `origin` only, to [`Origin::TmuxBackground`] (the first pane: a
///   `claude attach <id>` before a `claude agents`, then by the tmux
///   session's name).
/// - A `claude agents` pane whose session cannot be told gets one `agent
///   view` row of its own (no state, the client's tty and cwd).
/// - A background row no pane is attached to becomes
///   [`Origin::BackgroundOutsideTmux`] when a press can attach it (a listed
///   background session whose id passes [`claude_attach_check`]); any other
///   row is left as it is.
/// - While the panes are unknown (`input.panes` is `None`) the rows come back
///   as they went in.
pub fn attach_background_clients(rows: Vec<AgentRow>, input: &BackgroundClientsInput<'_>) -> Vec<AgentRow> {
    attach_background_clients_keyed(rows, input, &|pid| format!("pid:{pid}"))
}

/// [`attach_background_clients`] with the key of an `agent view` row made by
/// `view_key` from the client's pid (requirements.md #109 ステージ2: a
/// remote machine's rows are keyed `remote:<host>:pid:<pid>`).
pub fn attach_background_clients_keyed(
    rows: Vec<AgentRow>,
    input: &BackgroundClientsInput<'_>,
    view_key: &dyn Fn(i32) -> String,
) -> Vec<AgentRow> {
    if input.panes.is_none() {
        return rows;
    }
    let clients = clients_in_panes(input);
    let (attached, agent_views) = attachments(&clients, input);

    let mut rows: Vec<AgentRow> = rows
        .into_iter()
        .map(|mut row| {
            let Origin::Background { tty } = &row.origin else {
                return row;
            };
            let Some(id) = background_session_of(&row, input.sessions).and_then(|session| session.id.as_deref()) else {
                return row;
            };
            if let Some((id, at)) = attached.get_key_value(id) {
                row.origin = Origin::TmuxBackground {
                    tty: at.tty.clone(),
                    session: at.session_name.clone(),
                    background_id: id.to_string(),
                    pane_pid: at.pane_pid,
                    client: at.client,
                };
            } else if claude_attach_check(id, Some(input.sessions)).is_ok() {
                // Only a row a press can attach promises tmux (code-review 指摘4).
                row.origin = Origin::BackgroundOutsideTmux { tty: tty.clone() };
            }
            row
        })
        .collect();

    if agent_views.is_empty() {
        return rows;
    }
    let mut keys: HashSet<String> = rows.iter().map(|row| row.key.clone()).collect();
    for client in agent_views {
        let row = agent_view_row(client, input, view_key(client.pid));
        if keys.insert(row.key.clone()) {
            rows.push(row);
        }
    }
    rows
}

/// The pane a `claude attach <id>` runs under, read again at a press
/// (仕上げの 2 回目 指摘7: the press selects it): the tmux session's name as
/// tmux gave it (Issue #1143: the session is opened by it; the row's
/// [`Origin::TmuxBackground`] has the name cleaned for show), the client's
/// terminal (`ttys012`) and the pane's pid, both the same as the row's.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AttachedPane {
    pub session: String,
    pub tty: Option<String>,
    pub pane_pid: i32,
}

/// code-review 指摘2・仕上げの 2 回目 指摘7: the pane a `claude attach <id>`
/// under a tmux pane is attached to `id` from (the first by the tmux
/// session's name as shown, the same pane as the row's
/// [`Origin::TmuxBackground`]), or `None`: no such pane, or the panes are
/// unknown.
pub fn tmux_pane_attached_to(id: &str, input: &BackgroundClientsInput<'_>) -> Option<AttachedPane> {
    input.panes?;
    let clients: Vec<Client<'_>> =
        clients_in_panes(input).into_iter().filter(|client| client.kind == PaneClient::Attach).collect();
    let (attached, _) = attachments(&clients, input);
    attached
        .get(id)
        .map(|at| AttachedPane { session: at.raw_session_name.to_string(), tty: at.tty.clone(), pane_pid: at.pane_pid })
}

/// code-review 指摘1: this Mac's tmux panes (pane pid → session name and
/// title), or `None` when they are unknown: no tmux (`client` is `None`) or a
/// failed read. A read without a server answers `Some` of none.
pub fn read_pane_titles(client: Option<&TmuxClient>) -> Option<HashMap<i32, TmuxPaneTitle>> {
    client?.list_pane_titles().ok()
}

/// requirements.md #134 契約1: the pids of every tmux pane attached to a
/// background session of the list (`claude attach <id>`, or a `claude agents`
/// whose title names the session). All of them: the rows tie a session to its
/// first pane only ([`attachments`]). `None` while the panes are unknown.
pub fn background_pane_pids(input: &BackgroundClientsInput<'_>) -> Option<HashSet<i32>> {
    input.panes?;
    let clients = clients_in_panes(input);
    Some(clients.iter().filter(|client| client.background_id(input.sessions).is_some()).map(|client| client.pane_pid).collect())
}

/// Background id → where it is attached from (the first pane of each, see
/// [`Attachment::order`]), and the `claude agents` clients whose session
/// cannot be told.
fn attachments<'c, 'a>(
    clients: &'c [Client<'a>],
    input: &BackgroundClientsInput<'a>,
) -> (HashMap<&'a str, Attachment<'a>>, Vec<&'c Client<'a>>) {
    let mut attached: HashMap<&'a str, Attachment<'a>> = HashMap::new();
    let mut agent_views: Vec<&'c Client<'a>> = Vec::new();
    for client in clients {
        let Some(id) = client.background_id(input.sessions) else {
            if client.kind == PaneClient::AgentView {
                agent_views.push(client);
            }
            continue;
        };
        let candidate = Attachment {
            client: client.kind,
            session_name: clean_name(&client.pane.session_name),
            raw_session_name: &client.pane.session_name,
            pane_pid: client.pane_pid,
            tty: (input.tty_of)(client.pid),
        };
        if attached.get(id).is_none_or(|current| candidate.order() < current.order()) {
            attached.insert(id, candidate);
        }
    }
    (attached, agent_views)
}

/// The `agent view` row of a `claude agents` pane (契約2).
fn agent_view_row(client: &Client<'_>, input: &BackgroundClientsInput<'_>, key: String) -> AgentRow {
    let status = RowStatus::NoState;
    AgentRow {
        key,
        kind: "claude",
        origin: Origin::Tmux { tty: (input.tty_of)(client.pid), session: Some(clean_name(&client.pane.session_name)) },
        display: display(&status),
        status,
        name: AGENT_VIEW_NAME.to_string(),
        // Issue #1047: as it is on the disk (roots and worktrees are matched with it); its JSON is the shown value.
        cwd: (input.cwd_of)(client.pid).map(|cwd| shorten_home(&cwd, input.home)),
        session_id: None,
        pid: Some(client.pid),
        started_at_ms: None,
        changed_at_ms: input.now_ms,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

/// The clients of `input.pids`: a `claude` whose word after argv[0] is
/// `attach`, or whose subcommand is `agents` ([`runs_agents`]; not
/// `claude agents --json`, a read of the list),
/// whose parent is not a `claude` (a claude's child is not a client,
/// code-review 指摘3, as `claude_app_supplements`), with a pane up its
/// parents. In the order of `pids`, each once.
fn clients_in_panes<'a>(input: &BackgroundClientsInput<'a>) -> Vec<Client<'a>> {
    let mut clients = Vec::new();
    // No pane, no client (the guard of `attach_tmux_sessions`).
    let Some(panes) = input.panes.filter(|panes| !panes.is_empty()) else {
        return clients;
    };
    let mut seen: HashSet<i32> = HashSet::new();
    for &pid in input.pids {
        let Some(facts) = (input.facts_of)(pid) else {
            continue;
        };
        if !facts.is_claude() || !seen.insert(pid) {
            continue;
        }
        let words: Vec<&str> = facts.arg_words().skip(1).collect();
        let (kind, argument) = match words.first() {
            Some(&"attach") => (PaneClient::Attach, words.get(1).map(|w| w.to_string())),
            _ if runs_agents(&words) && !words.contains(&"--json") => (PaneClient::AgentView, None),
            _ => continue,
        };
        if (input.facts_of)(facts.parent).is_some_and(|parent| parent.is_claude()) {
            continue;
        }
        let Some((pane_pid, pane)) = pane_of(pid, panes, input) else {
            continue;
        };
        clients.push(Client { pid, kind, argument, pane_pid, pane });
    }
    clients
}

/// Whether the subcommand of `words` (after argv[0]) is `agents`: the first
/// word after the known root flags and their values, read as commander does
/// (Issue #1138). An unknown flag, `--` or any other word: no.
fn runs_agents(words: &[&str]) -> bool {
    let is_value = |word: &&str| !word.starts_with('-');
    let mut words = words.iter().copied().peekable();
    while let Some(word) = words.next() {
        if word == "agents" {
            return true;
        }
        let (flag, joined) = match word.split_once('=') {
            Some((flag, _)) if flag.starts_with("--") => (flag, true),
            _ => (word, false),
        };
        match (flag_value(flag), joined) {
            (None, _) | (Some(FlagValue::None), true) => return false,
            // No value, or `--flag=value` in one word.
            (Some(FlagValue::None), false) | (Some(_), true) => {}
            (Some(FlagValue::One), false) => {
                words.next();
            }
            (Some(FlagValue::Optional), false) => {
                words.next_if(is_value);
            }
            (Some(FlagValue::Variadic), false) => {
                // The first word is a value even when it starts with `-`.
                words.next();
                while words.next_if(is_value).is_some() {}
            }
        }
    }
    false
}

/// What a root flag of `claude` takes after it.
enum FlagValue {
    None,
    One,
    Optional,
    Variadic,
}

/// The root flags of `claude` that may stand before a subcommand (Claude Code
/// 2.1.357: `claude --help`, checked by running it). `None`: not a known flag.
fn flag_value(flag: &str) -> Option<FlagValue> {
    Some(match flag {
        "--allow-dangerously-skip-permissions" | "--ax-screen-reader" | "--bare" | "--brief" | "--chrome"
        | "--no-chrome" | "-c" | "--continue" | "--dangerously-skip-permissions" | "--disable-slash-commands"
        | "--ide" | "--restricted" | "--safe-mode" | "--strict-mcp-config" | "--verbose" => FlagValue::None,
        "--agent" | "--agents" | "--append-system-prompt" | "--autocompact" | "--debug-file" | "--effort"
        | "--fallback-model" | "--model" | "-n" | "--name" | "--permission-mode" | "--plugin-dir" | "--plugin-url"
        | "--session-id" | "--setting-sources" | "--settings" | "--system-prompt" | "--system-prompt-snapshot" => {
            FlagValue::One
        }
        "--cloud" | "-d" | "--debug" | "--from-pr" | "--prompt-suggestions" | "--remote-control" | "-r"
        | "--resume" | "--teleport" => FlagValue::Optional,
        "--add-dir" | "--allowedTools" | "--allowed-tools" | "--betas" | "--disallowedTools"
        | "--disallowed-tools" | "--file" | "--mcp-config" | "--tools" => FlagValue::Variadic,
        // `-w` / `--worktree` is left out on purpose: the code of agents/ does not name it (acceptance_req106).
        _ => return None,
    })
}

/// The first pane from `pid` itself up its parents (the walk of Issue #963).
fn pane_of<'a>(
    pid: i32,
    panes: &'a HashMap<i32, TmuxPaneTitle>,
    input: &BackgroundClientsInput<'a>,
) -> Option<(i32, &'a TmuxPaneTitle)> {
    pane_up_the_parents(pid, &|pid| (input.facts_of)(pid).map(|facts| facts.parent), panes)
}

/// The background session whose `id` is exactly `id`.
fn session_by_id<'a>(sessions: &'a [ClaudeSession], id: &str) -> Option<&'a ClaudeSession> {
    sessions.iter().find(|s| s.is_background() && s.id.as_deref() == Some(id))
}

/// The one background session a `claude agents` pane's title names (契約2):
/// the title (trimmed, without Claude Code's state mark at its head) ending
/// in `…` names the sessions whose name starts with what comes before it;
/// any other title, the sessions whose name is the title. Exactly one, or
/// none: an empty title, the list's title (`… claude agents`), no session or
/// two or more.
fn session_by_title<'a>(sessions: &'a [ClaudeSession], title: &str) -> Option<&'a ClaudeSession> {
    let title = without_state_mark(title.trim());
    if title.is_empty() || title.ends_with(AGENT_LIST_TITLE_END) {
        return None;
    }
    let matches = |name: &str| match title.strip_suffix(ELLIPSIS) {
        Some(head) => {
            let head = head.trim_end();
            !head.is_empty() && name.starts_with(head)
        }
        None => name == title,
    };
    let mut found = sessions.iter().filter(|s| s.is_background() && s.name.as_deref().is_some_and(matches));
    let first = found.next()?;
    found.next().is_none().then_some(first)
}

/// `title` without one state mark (`✳` or a braille spinner) and the white
/// space after it at its head; as it is when the mark has no space after it.
fn without_state_mark(title: &str) -> &str {
    let mut chars = title.chars();
    match chars.next() {
        Some(mark) if mark == IDLE_MARK || SPINNER_MARKS.contains(&mark) => {
            let rest = chars.as_str();
            if rest.starts_with(char::is_whitespace) {
                rest.trim_start()
            } else {
                title
            }
        }
        _ => title,
    }
}
