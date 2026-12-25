//! The subagents of the sessions on the remote machines (requirements.md
//! #122, contract 10, AC-122-11): one fixed command, run on each host of
//! `agents.remoteHosts` over the connection the Agents window already shares
//! (requirements #5 and #94), right after the host's list of sessions, gives the same facts
//! [`super::subagents::SubagentReader`] takes on this Mac: for each
//! `agent-<id>.meta.json` of a session's `subagents/` under the remote's
//! `$HOME/.claude/projects`, its size and times, the conversation's size and
//! times (never its content), and the `meta.json` itself on one line. The
//! fields kept and the tree are then made by the same functions as on this
//! Mac ([`parse_meta`], [`super::subagents::subagent_tree`]).
//!
//! - [`remote_subagents_command`]: the session ids on the first line, then
//!   [`REMOTE_SUBAGENTS_BODY`] (the same text for every host)
//! - [`parse_remote_subagents_output`]: the agreed lines, or nothing at all
//!   (one line of another form throws the whole output away)
//! - [`remote_subagents_of_run`] / [`attach_remote_subagents`]: what a run
//!   gives, put on the host's rows; a failed run leaves the rows as they were
//!
//! What the body may use on the remote: sh, head, pgrep, sleep, sort, stat
//! and tr. It writes no file and never passes a conversation to a tool that
//! reads content; a watchdog ends it (and every process it started) after
//! [`REMOTE_SUBAGENTS_WATCHDOG_SECS`].

use std::collections::{HashMap, HashSet};

use super::remote::{RemoteFailure, RemoteRead};
use super::subagents::{attach_subagents, is_plain_id, parse_meta, FileStat, SubagentFile, MAX_SUBAGENTS};
use super::table::AgentRow;
use super::{REMOTE_MAX_SESSIONS, REMOTE_OUTPUT_MAX_BYTES};

/// The first line of the body's own output (lines before it, such as a
/// greeting of the remote's shell, are dropped).
pub const REMOTE_SUBAGENTS_MARK_BEGIN: &str = "__VELLIS_SUBAGENTS_BEGIN__";
/// The last line of the body's own output.
pub const REMOTE_SUBAGENTS_MARK_END: &str = "__VELLIS_SUBAGENTS_END__";
/// `__VELLIS_SUBAGENTS_NO_TOOL__ <name>`: a tool the body needs is not on the
/// remote's PATH.
pub const REMOTE_SUBAGENTS_MARK_NO_TOOL: &str = "__VELLIS_SUBAGENTS_NO_TOOL__";
/// `__VELLIS_SUBAGENTS_TIMED_OUT__ <seconds>`: the watchdog ended the run.
pub const REMOTE_SUBAGENTS_MARK_TIMED_OUT: &str = "__VELLIS_SUBAGENTS_TIMED_OUT__";
/// The last line before [`REMOTE_SUBAGENTS_MARK_END`] when the body finished
/// (without it, a run cut short would read as no subagents at all).
pub const REMOTE_SUBAGENTS_MARK_DONE: &str = "z";
/// The watchdog inside the body (the body writes the same digits:
/// `${VELLIS_SUBAGENTS_WATCHDOG_SECS:-10}`). Shorter than
/// `REMOTE_RUN_TIMEOUT`, so the run ends on the remote first.
pub const REMOTE_SUBAGENTS_WATCHDOG_SECS: u64 = 10;
/// The variable that shortens the watchdog (tests only: sshd does not pass
/// it, so a real run always takes the default).
pub const REMOTE_SUBAGENTS_WATCHDOG_ENV: &str = "VELLIS_SUBAGENTS_WATCHDOG_SECS";

/// A session id or a subagent id is at most this long.
const MAX_ID_CHARS: usize = 120;
/// A `meta.json` larger than this is not sent (the body writes the digits).
const META_MAX_BYTES: u64 = 65536;
/// The tools the body checks first (the names a `NO_TOOL` line may carry).
const TOOLS: [&str; 6] = ["head", "pgrep", "sleep", "sort", "stat", "tr"];

/// The command run on every host after the first line of
/// [`remote_subagents_command`] (`vl_sids='<session ids>'`); the same for
/// every host and every set of sessions.
///
/// Each output line: `a <sid> <id> <meta size> <meta mtime> <meta birth>
/// <log size> <log mtime> <log birth> <the meta.json on one line>` (times in
/// seconds; a birth time not known is `-` or `0`; no conversation file is
/// `- - -`). A `meta.json` is put on one line by turning its line feeds into
/// carriage returns, which JSON reads as the same white space.
///
/// sshd hands the command to the remote's login shell (zsh by default on
/// macOS). Under zsh the body first switches to sh emulation, so an unquoted
/// `$vl_sids` is split into words and a glob that matches nothing stays as
/// written (as in sh and bash) instead of ending the run.
pub const REMOTE_SUBAGENTS_BODY: &str = r##"[ -z "${ZSH_VERSION-}" ] || emulate -R sh
vl_wd="${VELLIS_SUBAGENTS_WATCHDOG_SECS:-10}"
vl_home="${HOME:-}"
LC_ALL=C; export LC_ALL
echo __VELLIS_SUBAGENTS_BEGIN__
for vl_tool in head pgrep sleep sort stat tr; do
  command -v "$vl_tool" >/dev/null 2>&1 || { printf '__VELLIS_SUBAGENTS_NO_TOOL__ %s\n' "$vl_tool"; echo __VELLIS_SUBAGENTS_END__; exit 0; }
done
if [ -z "$vl_home" ]; then
  echo z
  echo __VELLIS_SUBAGENTS_END__
  exit 0
fi
(
  if stat -c %s / >/dev/null 2>&1; then
    vl_flag=-c; vl_fmt='%s %Y %W'
  else
    vl_flag=-f; vl_fmt='%z %m %B'
  fi
  for vl_sid in $vl_sids; do
    for vl_d in "$vl_home"/.claude/projects/*/"$vl_sid"/subagents; do
      [ -d "$vl_d" ] || continue
      for vl_m in "$vl_d"/agent-*.meta.json; do
        vl_id=${vl_m##*/}
        vl_id=${vl_id#agent-}
        vl_id=${vl_id%.meta.json}
        case $vl_id in ''|*[!A-Za-z0-9_-]*) continue ;; esac
        [ "${#vl_id}" -le 120 ] || continue
        printf '%s\n' "$vl_id"
      done | sort | head -n 500 | while IFS= read -r vl_id; do
        vl_m="$vl_d/agent-$vl_id.meta.json"
        [ -f "$vl_m" ] && [ ! -L "$vl_m" ] || continue
        vl_ms=$(stat "$vl_flag" "$vl_fmt" "$vl_m" 2>/dev/null) || continue
        [ "${vl_ms%% *}" -le 65536 ] 2>/dev/null || continue
        vl_l="$vl_d/agent-$vl_id.jsonl"
        vl_ls='- - -'
        if [ -f "$vl_l" ] && [ ! -L "$vl_l" ]; then
          vl_ls=$(stat "$vl_flag" "$vl_fmt" "$vl_l" 2>/dev/null) || vl_ls='- - -'
        fi
        printf 'a %s %s %s %s ' "$vl_sid" "$vl_id" "$vl_ms" "$vl_ls"
        head -c 65536 "$vl_m" 2>/dev/null | tr '\n' '\r'
        printf '\n'
      done
      break
    done
  done
  echo z
) </dev/null 3>&- &
vl_pid=$!
(
  trap 'kill "$vl_nap" 2>/dev/null; exit 1' TERM
  sleep "$vl_wd" &
  vl_nap=$!
  wait "$vl_nap" || exit 1
  trap '' TERM
  vl_all=$vl_pid
  vl_ring=$vl_pid
  while [ -n "$vl_ring" ]; do
    vl_ring=$(pgrep -P "$vl_ring" 2>/dev/null | tr '\n' ',')
    vl_ring=${vl_ring%,}
    [ -z "$vl_ring" ] || vl_all="$vl_all,$vl_ring"
  done
  kill -TERM $(printf '%s\n' "$vl_all" | tr ',' ' ') 2>/dev/null
  exit 0
) </dev/null >/dev/null 2>&1 3>&- &
vl_dog=$!
wait "$vl_pid"
kill -TERM "$vl_dog" 2>/dev/null
wait "$vl_dog"
[ "$?" != 0 ] || printf '__VELLIS_SUBAGENTS_TIMED_OUT__ %s\n' "$vl_wd"
echo __VELLIS_SUBAGENTS_END__
"##;

/// Letters, digits, `-` and `_` only, 1 to [`MAX_ID_CHARS`] characters.
fn fits_id(id: &str) -> bool {
    is_plain_id(id) && id.len() <= MAX_ID_CHARS
}

/// The session ids of the agreed form, each once, in order, at most
/// `REMOTE_MAX_SESSIONS`.
fn asked_ids<'a>(session_ids: &[&'a str]) -> Vec<&'a str> {
    let mut ids: Vec<&str> = Vec::new();
    for id in session_ids.iter().copied().filter(|id| fits_id(id)) {
        if ids.len() == REMOTE_MAX_SESSIONS {
            break;
        }
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    ids
}

/// The command for `session_ids`: those of the agreed form on the first line,
/// then [`REMOTE_SUBAGENTS_BODY`]. `None` when there is none to ask for (the
/// command is not run).
pub fn remote_subagents_command(session_ids: &[&str]) -> Option<String> {
    let ids = asked_ids(session_ids);
    if ids.is_empty() {
        return None;
    }
    Some(format!("vl_sids='{}'\n{}", ids.join(" "), REMOTE_SUBAGENTS_BODY))
}

/// Why a host gave no subagents.
#[derive(Clone, Debug, PartialEq)]
pub enum RemoteSubagentsFailure {
    /// A tool the body needs is missing on the host.
    NoTool(String),
    /// The body's watchdog ended the run.
    TimedOut,
    /// The output is not of the agreed form (the reason never repeats it).
    Unreadable(String),
}

/// One line between the marks.
enum Line {
    /// A subagent line of a session; `file` is `None` when its `meta.json`
    /// is not a JSON object (left out, as on this Mac).
    File { sid: String, id: String, file: Option<SubagentFile> },
    NoTool(String),
    TimedOut,
    Done,
}

/// Decimal digits only, at most 16 of them.
fn number_of(word: &str) -> Option<u64> {
    if word.is_empty() || word.len() > 16 || !word.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    word.parse::<u64>().ok()
}

fn ms_of(seconds: u64) -> u64 {
    seconds.saturating_mul(1000)
}

/// A creation time: `-` or `0` is not known.
fn birth_of(word: &str) -> Option<Option<u64>> {
    if word == "-" {
        return Some(None);
    }
    let seconds = number_of(word)?;
    Some((seconds != 0).then(|| ms_of(seconds)))
}

/// One subagent line: `a <sid> <id> <6 fields> <meta.json>`.
fn read_file_line(line: &str, asked: &HashSet<&str>) -> Option<Line> {
    let rest = line.strip_prefix("a ")?;
    let mut parts = rest.splitn(9, ' ');
    let mut next = || parts.next();
    let (sid, id) = (next()?, next()?);
    let (meta_size, meta_mtime, meta_birth) = (next()?, next()?, next()?);
    let (log_size, log_mtime, log_birth) = (next()?, next()?, next()?);
    let body = next()?;
    if !asked.contains(sid) || !fits_id(id) {
        return None;
    }
    let meta_stat = FileStat {
        len: number_of(meta_size).filter(|n| *n <= META_MAX_BYTES)?,
        modified_ms: ms_of(number_of(meta_mtime)?),
        created_ms: birth_of(meta_birth)?,
    };
    let log_stat = if [log_size, log_mtime, log_birth] == ["-", "-", "-"] {
        None
    } else {
        Some(FileStat {
            len: number_of(log_size)?,
            modified_ms: ms_of(number_of(log_mtime)?),
            created_ms: birth_of(log_birth)?,
        })
    };
    if body.len() as u64 > META_MAX_BYTES {
        return None;
    }
    let file = parse_meta(body.as_bytes()).map(|meta| SubagentFile { id: id.to_string(), meta, meta_stat, log_stat });
    Some(Line::File { sid: sid.to_string(), id: id.to_string(), file })
}

fn read_line(line: &str, asked: &HashSet<&str>) -> Option<Line> {
    if line == REMOTE_SUBAGENTS_MARK_DONE {
        return Some(Line::Done);
    }
    if let Some(rest) = line.strip_prefix(REMOTE_SUBAGENTS_MARK_NO_TOOL) {
        let name = rest.strip_prefix(' ')?;
        return TOOLS.contains(&name).then(|| Line::NoTool(name.to_string()));
    }
    if let Some(rest) = line.strip_prefix(REMOTE_SUBAGENTS_MARK_TIMED_OUT) {
        return number_of(rest.strip_prefix(' ')?).map(|_| Line::TimedOut);
    }
    read_file_line(line, asked)
}

fn unreadable(reason: impl Into<String>) -> RemoteSubagentsFailure {
    RemoteSubagentsFailure::Unreadable(reason.into())
}

/// Read a host's standard output. The lines before
/// [`REMOTE_SUBAGENTS_MARK_BEGIN`] and after [`REMOTE_SUBAGENTS_MARK_END`] are
/// dropped; between them every line must be a subagent line of a session
/// asked for, a `NO_TOOL` / `TIMED_OUT` mark or the done mark. A line of any
/// other form, a subagent twice, more than `MAX_SUBAGENTS` lines of a
/// session, a mark missing, the done mark not once and last, or more than
/// `REMOTE_OUTPUT_MAX_BYTES` bytes → `Unreadable`, and nothing is used. A
/// `TIMED_OUT` mark → `TimedOut` and a `NO_TOOL` mark → `NoTool`, with or
/// without the done mark. The map has a session only when it has a subagent.
pub fn parse_remote_subagents_output(
    stdout: &str,
    session_ids: &[&str],
) -> Result<HashMap<String, Vec<SubagentFile>>, RemoteSubagentsFailure> {
    if stdout.len() > REMOTE_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_OUTPUT_MAX_BYTES} bytes.")));
    }
    let mut lines = stdout.split('\n');
    if !lines.by_ref().any(|line| line == REMOTE_SUBAGENTS_MARK_BEGIN) {
        return Err(unreadable("The start mark is missing."));
    }
    let mut body: Vec<&str> = Vec::new();
    let mut ended = false;
    for line in lines {
        if line == REMOTE_SUBAGENTS_MARK_END {
            ended = true;
            break;
        }
        body.push(line);
    }
    if !ended {
        return Err(unreadable("The end mark is missing."));
    }

    let asked: HashSet<&str> = asked_ids(session_ids).into_iter().collect();
    let mut out: HashMap<String, Vec<SubagentFile>> = HashMap::new();
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut per_session: HashMap<String, usize> = HashMap::new();
    let mut no_tool: Option<String> = None;
    let mut timed_out = false;
    let mut done_marks = 0usize;
    let mut too_many = false;
    let mut bad_line: Option<usize> = None;
    for (i, line) in body.iter().enumerate() {
        let fits = match read_line(line, &asked) {
            Some(Line::File { sid, id, file }) => {
                let fresh = seen.insert((sid.clone(), id));
                let count = per_session.entry(sid.clone()).or_insert(0);
                *count += 1;
                too_many |= *count > MAX_SUBAGENTS;
                if let Some(file) = file {
                    out.entry(sid).or_default().push(file);
                }
                fresh
            }
            Some(Line::NoTool(name)) => {
                no_tool.get_or_insert(name);
                true
            }
            Some(Line::TimedOut) => {
                timed_out = true;
                true
            }
            Some(Line::Done) => {
                done_marks += 1;
                true
            }
            None => false,
        };
        if !fits && bad_line.is_none() {
            bad_line = Some(i + 1);
        }
    }
    if timed_out {
        return Err(RemoteSubagentsFailure::TimedOut);
    }
    if let Some(n) = bad_line {
        return Err(unreadable(format!("Line {n} of the output is not of the agreed form.")));
    }
    if let Some(name) = no_tool {
        return Err(RemoteSubagentsFailure::NoTool(name));
    }
    if too_many {
        return Err(unreadable(format!("A session has more than {MAX_SUBAGENTS} subagent lines.")));
    }
    if done_marks != 1 || body.last() != Some(&REMOTE_SUBAGENTS_MARK_DONE) {
        return Err(unreadable("The run did not finish (the done mark is missing or out of place)."));
    }
    Ok(out)
}

/// The subagents a run gave, by session id: a failed run or an output that
/// cannot be read gives none (the rows stay as they were; never an error).
pub fn remote_subagents_of_run(
    run: Result<String, RemoteFailure>,
    session_ids: &[&str],
) -> HashMap<String, Vec<SubagentFile>> {
    run.ok().and_then(|stdout| parse_remote_subagents_output(&stdout, session_ids).ok()).unwrap_or_default()
}

/// The session ids of the sessions that become rows (no pid, or a pid in the
/// run's `ps`), in order, each once.
pub fn remote_subagent_session_ids(read: &RemoteRead) -> Vec<String> {
    let alive: HashSet<i32> = read.ps.iter().map(|entry| entry.pid).collect();
    let mut ids: Vec<String> = Vec::new();
    for session in &read.sessions {
        if session.pid.is_some_and(|pid| !alive.contains(&pid)) {
            continue;
        }
        if let Some(sid) = session.session_id.as_deref() {
            if !ids.iter().any(|id| id == sid) {
                ids.push(sid.to_string());
            }
        }
    }
    ids
}

/// The host's rows get the subagents of its own run (the same as this Mac's
/// rows: the tree, the number running and the state of contract 7).
pub fn attach_remote_subagents(rows: &mut [AgentRow], subagents: &HashMap<String, Vec<SubagentFile>>, now_ms: u64) {
    attach_subagents(rows, &mut |sid| subagents.get(sid).cloned().unwrap_or_default(), now_ms);
}
