//! The Codex rows (requirements.md #102 契約5): Codex has no list of its
//! sessions, so they are found among the processes (周回0 の 5), and their
//! state comes from OSC 7501 — reported by a Vellis terminal tab, or relayed
//! from a tmux pane (周回0 の 2). Elsewhere it is `? Unknown`. Nothing of
//! Codex' own files is read.

use std::collections::HashSet;
use std::path::PathBuf;

use crate::agents::claude_cli::{find_in_path, is_executable_file};
use crate::agents::process::{place_of, Place, ProcessFacts, TerminalShell};
use crate::agents::program_status::{root_record, BlockedKind, ProgramStatusRecord, RecordState};
use crate::agents::table::{
    display, effective_status, from_records, msg_for, sanitize_untrusted_text, shorten_home, shorten_msg,
    status_from_record, vellis_origin, AgentRow, Origin, RowStatus, TerminalRecords, NAME_MAX_CHARS,
};

/// The `app=` of Codex' OSC 7501.
pub const CODEX_APP: &str = "codex";
/// The name Codex runs under (and is looked for on the PATH).
pub const CODEX_EXECUTABLE: &str = "codex";
/// `kind` of a Codex row.
const CODEX_KIND: &str = "codex";
/// The subcommands of `codex` that are not an interactive session (codex-cli
/// 0.175's `codex --help`). Any other first word — none, `resume`, `fork`, a
/// prompt — is a session.
const NOT_SESSION_SUBCOMMANDS: &[&str] = &[
    "exec",
    "e",
    "review",
    "login",
    "logout",
    "mcp",
    "plugin",
    "app-server",
    "remote-control",
    "app",
    "completion",
    "update",
    "doctor",
    "sandbox",
    "debug",
    "queue",
    "archive",
    "delete",
    "unarchive",
    "migrate-rollouts",
    "migrate-nfs-db",
    "exec-server",
    "features",
    "help",
    "agents",
];
/// The options of `codex` that take a value (codex-cli 0.175's
/// `codex --help`): unless written `--name=value`, the next word is the
/// value, not the first word. Every other option takes none.
const OPTIONS_WITH_A_VALUE: &[&str] = &[
    "-c",
    "--config",
    "--enable",
    "--disable",
    "--remote",
    "--remote-auth-token-env",
    "--env",
    "-i",
    "--image",
    "-m",
    "--model",
    "--local-provider",
    "-p",
    "--profile",
    "-s",
    "--sandbox",
    "-C",
    "--cd",
    "--add-dir",
    "-a",
    "--ask-for-approval",
];
/// The longest key of a status field (the same limit as the terminal tabs'
/// `parseProgramStatus`).
const STATUS_KEY_MAX_BYTES: usize = 16;

/// The first word of argv[0], without its folders.
fn argv0_name(facts: &ProcessFacts) -> Option<&str> {
    facts
        .args
        .first()
        .and_then(|a| a.split_whitespace().next())
        .and_then(|word| word.rsplit('/').next())
}

/// `p_comm`, or argv[0]'s last path component, is `codex`.
fn is_codex(facts: &ProcessFacts) -> bool {
    facts.name == CODEX_EXECUTABLE || argv0_name(facts) == Some(CODEX_EXECUTABLE)
}

/// The first word of `codex`'s arguments after its options (and the values
/// of [`OPTIONS_WITH_A_VALUE`]); `None` when there is none.
fn first_word(args: &[String]) -> Option<&str> {
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if !arg.starts_with('-') {
            return Some(arg);
        }
        if OPTIONS_WITH_A_VALUE.contains(&arg.as_str()) {
            rest.next();
        }
    }
    None
}

/// 周回0 の 5: an interactive Codex session — named `codex`, with a
/// controlling terminal, not a child of a `codex`, and whose first word
/// after the options is not one of [`NOT_SESSION_SUBCOMMANDS`] (none,
/// `resume`, `fork` and a prompt are sessions; `exec`, `app-server`,
/// `agents` … are not).
pub fn is_codex_session_process(facts: &ProcessFacts, parent: Option<&ProcessFacts>, has_tty: bool) -> bool {
    if !has_tty || !is_codex(facts) {
        return false;
    }
    if parent.is_some_and(is_codex) {
        return false;
    }
    let args = facts.args.get(1..).unwrap_or_default();
    first_word(args).is_none_or(|word| !NOT_SESSION_SUBCOMMANDS.contains(&word))
}

/// The first executable `codex` on `path_env` (the same look-up as
/// `claude`'s, requirements.md #94).
pub fn find_codex(path_env: &str) -> Option<PathBuf> {
    find_in_path(path_env, CODEX_EXECUTABLE, &is_executable_file)
}

/// The body the relay wrote (`state=<…>:app=codex[:kind=<…>]`) as the root
/// record of the pane, changed at `changed_at_ms` — read as leniently as the
/// terminal tabs' `parseProgramStatus`: the fields in any order, a field
/// without `=`, with an empty key, with a key that is not lower-case letters
/// or with a control character in its value is skipped, and the last value
/// of a key wins; a key past 16 bytes drops the body. `None` for `clear`,
/// for another `app`, for an unknown state and for a child record (`id`).
pub fn parse_relayed_status(body: &str, changed_at_ms: u64) -> Option<ProgramStatusRecord> {
    let mut state = None;
    let mut app = None;
    let mut kind = None;
    for field in body.trim().split(':') {
        let Some((key, value)) = field.split_once('=') else {
            continue;
        };
        if key.is_empty() {
            continue;
        }
        if key.len() > STATUS_KEY_MAX_BYTES {
            return None;
        }
        if !key.bytes().all(|b| b.is_ascii_lowercase()) || value.chars().any(char::is_control) {
            continue;
        }
        match key {
            "state" => state = Some(value),
            "app" => app = Some(value),
            "kind" => kind = Some(value),
            // A child record: not the pane's state.
            "id" => return None,
            _ => {}
        }
    }
    if app != Some(CODEX_APP) {
        return None;
    }
    let state = match state? {
        "idle" => RecordState::Idle,
        "working" => RecordState::Working,
        "done" => RecordState::Done,
        "blocked" => RecordState::Blocked,
        "error" => RecordState::Error,
        _ => return None,
    };
    let kind = match kind {
        Some("permission") => Some(BlockedKind::Permission),
        Some("question") => Some(BlockedKind::Question),
        Some("auth") => Some(BlockedKind::Auth),
        _ => None,
    };
    Some(ProgramStatusRecord {
        id: None,
        kind: if state == RecordState::Blocked { kind } else { None },
        state,
        progress: None,
        app: Some(CODEX_APP.to_string()),
        title: None,
        msg: None,
        changed_at_ms,
    })
}

/// code-review 3: the relayed `record` only when it was written since the
/// process started (`process_started_ms`): a file older than the process was
/// written for the Codex before it in the pane. No start time → `None` (an
/// old state is never shown).
pub fn relayed_since_start(record: ProgramStatusRecord, process_started_ms: Option<u64>) -> Option<ProgramStatusRecord> {
    let started = process_started_ms?;
    (record.changed_at_ms >= started).then_some(record)
}

/// code-review 2: the Codex rows added to the Claude rows. A Codex row whose
/// key a Claude row has too takes that row's place when the Claude row is
/// made of records only (no `pid`) and the Codex row has a live process (a
/// Claude Code that ran before in the same tab); otherwise the Claude row
/// stays and that Codex row is left out. The other Codex rows follow, in
/// their order.
pub fn merge_codex_rows(mut claude: Vec<AgentRow>, codex: Vec<AgentRow>) -> Vec<AgentRow> {
    let mut rest = Vec::new();
    for row in codex {
        match claude.iter_mut().find(|c| c.key == row.key) {
            Some(same) if same.pid.is_none() && row.pid.is_some() => *same = row,
            Some(_) => {}
            None => rest.push(row),
        }
    }
    claude.extend(rest);
    claude
}

/// What [`codex_rows`] reads (the same lookups as `merge_rows`).
pub struct CodexRowsInput<'a> {
    /// Every process on the machine.
    pub pids: &'a [i32],
    pub facts_of: &'a dyn Fn(i32) -> Option<ProcessFacts>,
    pub tty_of: &'a dyn Fn(i32) -> Option<String>,
    pub cwd_of: &'a dyn Fn(i32) -> Option<String>,
    pub alive: &'a dyn Fn(i32) -> bool,
    pub shells: &'a [TerminalShell],
    pub terminals: &'a [TerminalRecords],
    /// The record the relay of the pid's tmux pane wrote, if any.
    pub relayed_of: &'a dyn Fn(i32) -> Option<ProgramStatusRecord>,
    pub home: &'a str,
    pub now_ms: u64,
}

/// The records of `app=codex`.
fn codex_records(records: &[ProgramStatusRecord]) -> Vec<ProgramStatusRecord> {
    records.iter().filter(|r| r.app.as_deref() == Some(CODEX_APP)).cloned().collect()
}

/// The row's name: the root record's title, else `codex` (契約5 の 4).
fn name_of(root: Option<&ProgramStatusRecord>) -> String {
    root.and_then(|r| r.title.as_deref())
        .map(|t| shorten_msg(sanitize_untrusted_text(t).trim(), NAME_MAX_CHARS))
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| CODEX_KIND.to_string())
}

fn row(key: String, origin: Origin, status: RowStatus, name: String, cwd: Option<String>, pid: Option<i32>, changed_at_ms: u64) -> AgentRow {
    AgentRow {
        key,
        kind: CODEX_KIND,
        origin,
        display: display(&status),
        status,
        name,
        cwd,
        session_id: None,
        pid,
        started_at_ms: None,
        changed_at_ms,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

/// The row of a Vellis terminal from its `app=codex` records (`? Unknown`
/// without a root record).
fn vellis_row(
    session_id: u32,
    label: String,
    terminal: Option<&TerminalRecords>,
    cwd: Option<String>,
    pid: Option<i32>,
    now_ms: u64,
) -> AgentRow {
    let records = terminal.map(|t| codex_records(&t.records)).unwrap_or_default();
    let read = terminal.is_some_and(|t| t.read);
    let from = from_records(&records, read);
    let status = from
        .status
        .map(|s| effective_status(s, from.active_children))
        .unwrap_or(RowStatus::Unknown(None));
    let mut out = row(
        format!("terminal:{session_id}"),
        vellis_origin(session_id, label, terminal),
        status,
        name_of(root_record(&records)),
        cwd,
        pid,
        from.changed_at_ms.unwrap_or(now_ms),
    );
    out.msg = msg_for(&out.status, from.msg);
    out.children = from.children;
    out.active_children = from.active_children;
    out
}

/// 契約5: the Codex rows (`kind` = `codex`).
///
/// 1. A live process of `pids` that [`is_codex_session_process`] takes is one
///    row, at its place ([`place_of`]). In a Vellis terminal: `terminal:<id>`,
///    the state of that terminal's `app=codex` root record (`? Unknown`
///    without one). In tmux: `pid:<pid>`, the relayed record's state
///    (`? Unknown` without one). Elsewhere: `pid:<pid>`, `? Unknown`.
/// 2. A terminal whose `app=codex` records hold a root, with no row from 1,
///    is a row of its own (no cwd, no pid).
pub fn codex_rows(input: &CodexRowsInput<'_>) -> Vec<AgentRow> {
    let mut rows: Vec<AgentRow> = Vec::new();
    let mut used_terminals: HashSet<u32> = HashSet::new();
    let mut seen: HashSet<i32> = HashSet::new();
    for &pid in input.pids {
        if !seen.insert(pid) {
            continue;
        }
        let Some(facts) = (input.facts_of)(pid) else {
            continue;
        };
        // The name first: most processes are not codex, and the rest are
        // syscalls (is_codex_session_process would refuse them anyway).
        if !is_codex(&facts) || !(input.alive)(pid) {
            continue;
        }
        let tty = (input.tty_of)(pid);
        let parent = (input.facts_of)(facts.parent);
        if !is_codex_session_process(&facts, parent.as_ref(), tty.is_some()) {
            continue;
        }
        let cwd = (input.cwd_of)(pid).map(|c| shorten_home(&sanitize_untrusted_text(&c), input.home));
        let key = format!("pid:{pid}");
        let name = name_of(None);
        match place_of(pid, input.shells, input.facts_of) {
            Place::Vellis { session_id, label } if !used_terminals.contains(&session_id) => {
                used_terminals.insert(session_id);
                let terminal = input.terminals.iter().find(|t| t.session_id == session_id);
                rows.push(vellis_row(session_id, label, terminal, cwd, Some(pid), input.now_ms));
            }
            Place::Vellis { session_id, label } => {
                // A second codex under the same shell (rare): its own row.
                let origin = vellis_origin(session_id, label, None);
                rows.push(row(key, origin, RowStatus::Unknown(None), name, cwd, Some(pid), input.now_ms));
            }
            place => {
                // In tmux, the relayed record's state; elsewhere `? Unknown`.
                let relayed = matches!(place, Place::Tmux).then(|| (input.relayed_of)(pid)).flatten();
                let status = relayed.as_ref().map_or(RowStatus::Unknown(None), |r| status_from_record(r, false));
                let changed = relayed.as_ref().map_or(input.now_ms, |r| r.changed_at_ms);
                rows.push(row(key, Origin::of_place(place, tty), status, name, cwd, Some(pid), changed));
            }
        }
    }
    for terminal in input.terminals {
        if used_terminals.contains(&terminal.session_id) {
            continue;
        }
        if root_record(&codex_records(&terminal.records)).is_none() {
            continue;
        }
        let label = terminal.label.clone();
        rows.push(vellis_row(terminal.session_id, label, Some(terminal), None, None, input.now_ms));
    }
    rows
}
