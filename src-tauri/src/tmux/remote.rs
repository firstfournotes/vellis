//! The tmux sessions of the SSH machines (requirements.md #98 契約12〜17;
//! the Dashboard's section was taken out by #129 契約3: the panel of an ssh
//! root's window and the Agents window list them).
//!
//! The machines are the ones of `agents.remoteHosts` (要件94: one list, read
//! by `settings.rs`). On each, one fixed command ([`REMOTE_TMUX_COMMAND`])
//! runs over the exec channel of 要件5's connection (the pool the Agents
//! window's pollers use too): it finds tmux on the login shell's `PATH` and
//! prints `list-sessions` and `list-panes -a` (要件95's formats) between
//! marks. The host name and the settings never go into the command. Its
//! output is untrusted: too long, too many lines, a missing mark or one bad
//! line throws the whole run away as "unreadable" (契約17); only a session
//! whose name is too long is left out alone (#1146).
//!
//! The attach runs on this Mac: the login shell of a terminal tab runs
//! `ssh -t <host> <tmux> attach-session -t '<ID>'` ([`remote_attach_args`]),
//! so `~/.ssh/config` applies as it does in Terminal (契約14).
//!
//! Everything here is pure ([`rename_remote_session`] is given the connection
//! as a function); the commands that run it are in `commands/tmux.rs`.

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::{Component, Path};

use super::{
    claude_launch_line, claude_name_env, escape_tmux_format, escape_tmux_name, front_folder, is_tmux_pane_id, is_tmux_session_id, newest_first, sanitize_tmux_session_name, selected_pane_line,
    session_exists_message, session_gone_message, session_row, shell_quote, tmux_literal_arg, unescape_tmux_name, TmuxLaunch, TmuxPaneInfo,
    TmuxSessionInfo, TmuxSessionRow, TMUX_EMPTY_NAME_MESSAGE,
};
use crate::agents::remote::{clean, login_path_prelude, mark_value, tmux_watchdog, phase_with_reason, remote_failure_message, RemoteFailure};
use crate::agents::process::short_tty;
use crate::agents::table::RemotePhase;
use super::claude_rename::pane_takes_keys;
use crate::fs::ssh_config::is_valid_host_target;
use crate::terminal::{decoded_absolute_path, ssh_shell_args, SshTerminalLaunch};

// ---------------------------------------------------------------------------
// The one command (契約12・17)
// ---------------------------------------------------------------------------

/// After `login_path_prelude!`: `vl_tmux` = the first executable `tmux` in
/// an absolute folder of `vl_path` (empty: none). A macro so that every
/// command here stays one `concat!` of literals.
macro_rules! find_remote_tmux {
    () => {
        r#"vl_tmux=""
vl_rest="$vl_path:"
while [ -n "$vl_rest" ]; do
  vl_dir=${vl_rest%%:*}
  vl_rest=${vl_rest#*:}
  case "$vl_dir" in /*) ;; *) continue ;; esac
  if [ -z "$vl_tmux" ] && [ -f "$vl_dir/tmux" ] && [ -x "$vl_dir/tmux" ]; then
    vl_tmux="$vl_dir/tmux"
  fi
done
"#
    };
}
pub(crate) use find_remote_tmux;

/// How a fixed command of this module starts (the listing has more to set up
/// and writes its own): the watchdog's seconds, `vl_tmux`, and its mark.
macro_rules! remote_tmux_preamble {
    () => {
        concat!(
            r#"vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
            login_path_prelude!(),
            find_remote_tmux!(),
            r#"printf '__VELLIS_TMUX_PATH__ %s\n' "$vl_tmux"
"#
        )
    };
}

/// The command run on a machine to list its tmux sessions, in the user's
/// login shell (POSIX sh syntax that zsh and bash read the same way). It
/// takes the `PATH` of an interactive login shell (`$SHELL -ilc`, then
/// `-lc`) and `$HOME/.local/bin` with 要件94's `login_path_prelude!`, looks for tmux
/// there (a non-login `ssh host tmux` would often miss Homebrew's), and
/// prints, between the marks below: the tmux found (an absolute path, or
/// nothing), `$HOME`, `tmux -u list-sessions -F LIST_SESSIONS_FORMAT` and
/// `tmux -u list-panes -a -F LIST_PANES_FORMAT` (要件95's formats, written
/// out here: `concat!` takes literals only). No server, or no tmux, prints an
/// empty section. Nothing is changed on the machine.
///
/// 契約13: each tmux call runs under 要件94's tmux watchdog
/// (`tmux_watchdog!`, `REMOTE_TMUX_WATCHDOG_SECS`, the same digits written
/// by hand in `${VELLIS_TMUX_WATCHDOG_SECS:-2}`): a tmux that does not answer
/// is stopped with its children, so nothing is left running on the machine
/// and the run ends well within `REMOTE_RUN_TIMEOUT`. Once cut, the rest of
/// the listing is not run, the sections are printed empty and
/// [`REMOTE_TMUX_MARK_TIMED_OUT`] follows `__VELLIS_TMUX_PANES_END__`.
pub const REMOTE_TMUX_COMMAND: &str = concat!(
    r#"vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
    login_path_prelude!(),
    find_remote_tmux!(),
    r#"vl_tcut=""
echo __VELLIS_TMUX_LIST_BEGIN__
printf '__VELLIS_TMUX_PATH__ %s\n' "$vl_tmux"
printf '__VELLIS_TMUX_HOME__ %s\n' "$vl_home"
echo __VELLIS_TMUX_SESSIONS_BEGIN__
if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!(
        "vl_out",
        "list-sessions -F '#{session_id}\t#{session_name}\t#{session_path}\t#{session_attached}\t#{session_activity}'"
    ),
    r#"  if [ "$vl_ttail" = 0 ]; then
    vl_tcut=1
  elif [ -n "$vl_out" ]; then
    printf '%s\n' "$vl_out"
  fi
fi
echo __VELLIS_TMUX_SESSIONS_END__
echo __VELLIS_TMUX_PANES_BEGIN__
if [ -n "$vl_tmux" ] && [ -z "$vl_tcut" ]; then
"#,
    tmux_watchdog!(
        "vl_out",
        "list-panes -a -F '#{session_id}\t#{pane_current_path}\t#{window_active}\t#{pane_active}\t#{pane_title}'"
    ),
    r#"  if [ "$vl_ttail" = 0 ]; then
    vl_tcut=1
  elif [ -n "$vl_out" ]; then
    printf '%s\n' "$vl_out"
  fi
fi
echo __VELLIS_TMUX_PANES_END__
[ -z "$vl_tcut" ] || printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
echo __VELLIS_TMUX_LIST_END__
"#
);

/// requirements.md #134 契約1・10: the command that reads the selected pane of
/// each tmux session of a machine (`SELECTED_PANES_FORMAT`, written out here),
/// between the panes' marks, under the tmux watchdog. Nothing is changed on
/// the machine. No server, or no tmux, prints an empty section; a tmux that
/// does not answer prints [`REMOTE_TMUX_MARK_TIMED_OUT`] and any other failure
/// nothing in place of the end mark. Its output: [`parse_remote_active_panes`].
pub const REMOTE_ACTIVE_PANES_COMMAND: &str = concat!(
    remote_tmux_preamble!(),
    r#"vl_rc=0
vl_out=""
echo __VELLIS_TMUX_PANES_BEGIN__
if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!(
        @run "vl_out",
        concat!(
            r#"( ( "$vl_tmux" -u list-panes -a -F "#,
            "'#{window_active}\t#{pane_active}\t#{pane_pid}\t#{session_name}'",
            r#" 2>&1 </dev/null; printf '\n__VL_RC__ %s' "$?" ) | cat ) 3>&- &"#
        )
    ),
    r#"  if [ "$vl_ttail" = 0 ]; then
    vl_rc=cut
  else
    vl_rc=${vl_out##*__VL_RC__ }
    vl_out=$(printf '%s' "${vl_out%__VL_RC__*}")
    case "$vl_rc:$vl_out" in
      0:*) ;;
      *"no server running"*|*"error connecting to"*"(No such file or directory)"*)
        vl_rc=0
        vl_out=""
        ;;
    esac
  fi
fi
case "$vl_rc" in
  0)
    [ -z "$vl_out" ] || printf '%s\n' "$vl_out"
    echo __VELLIS_TMUX_PANES_END__
    ;;
  cut) printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd" ;;
esac
"#
);

/// 要件98: tells every window that a session of an SSH machine was renamed
/// there (seen by id in its listing), so that the tabs attached to it follow
/// (`TMUX_REMOTE_SESSION_RENAMED_EVENT` in TS). Payload
/// [`TmuxRemoteSessionRenamed`].
pub const TMUX_REMOTE_SESSION_RENAMED_EVENT: &str = "tmux_remote_session_renamed";

/// The payload of [`TMUX_REMOTE_SESSION_RENAMED_EVENT`]: the machine, the old
/// and the new name.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TmuxRemoteSessionRenamed {
    pub host: String,
    pub from: String,
    pub to: String,
}

/// Everything before this line is dropped (the rc files' greetings).
pub const REMOTE_TMUX_MARK_BEGIN: &str = "__VELLIS_TMUX_LIST_BEGIN__";
/// `<mark> <the tmux found>` (empty: no tmux on that machine).
pub const REMOTE_TMUX_MARK_PATH: &str = "__VELLIS_TMUX_PATH__";
/// `<mark> <$HOME>` (empty: none).
pub const REMOTE_TMUX_MARK_HOME: &str = "__VELLIS_TMUX_HOME__";
pub const REMOTE_TMUX_MARK_SESSIONS_BEGIN: &str = "__VELLIS_TMUX_SESSIONS_BEGIN__";
pub const REMOTE_TMUX_MARK_SESSIONS_END: &str = "__VELLIS_TMUX_SESSIONS_END__";
pub const REMOTE_TMUX_MARK_PANES_BEGIN: &str = "__VELLIS_TMUX_PANES_BEGIN__";
pub const REMOTE_TMUX_MARK_PANES_END: &str = "__VELLIS_TMUX_PANES_END__";
/// `<mark> <seconds>`, after `__VELLIS_TMUX_PANES_END__`, only when the
/// watchdog stopped a tmux call (契約13): the run reads as unreadable, "tmux
/// did not answer".
pub const REMOTE_TMUX_MARK_TIMED_OUT: &str = "__VELLIS_TMUX_TIMED_OUT__";
/// Everything after this line is dropped.
pub const REMOTE_TMUX_MARK_END: &str = "__VELLIS_TMUX_LIST_END__";

/// A run whose whole output is longer than this is unreadable (契約17).
pub const REMOTE_TMUX_OUTPUT_MAX_BYTES: usize = 256 * 1024;
/// More sessions than this is unreadable.
pub const REMOTE_TMUX_MAX_SESSIONS: usize = 256;
/// More panes than this is unreadable.
pub const REMOTE_TMUX_MAX_PANES: usize = 1024;
/// The machine's notice when it has no tmux (`REMOTE_TMUX_NOT_INSTALLED_MESSAGE` in TS).
pub const REMOTE_TMUX_NOT_INSTALLED_MESSAGE: &str = "tmux is not installed on this machine.";
/// The longest session name read (tmux itself has no limit; a session with a
/// longer one is left out of the listing, #1146).
const SESSION_NAME_MAX_BYTES: usize = 256;

// ---------------------------------------------------------------------------
// Reading the output (pure)
// ---------------------------------------------------------------------------

/// One run of [`REMOTE_TMUX_COMMAND`], read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTmuxRead {
    /// The tmux found on that machine (an absolute path); `None` = no tmux.
    pub tmux_path: Option<String>,
    /// The machine's `$HOME` (`None` = empty).
    pub home: Option<String>,
    pub sessions: Vec<TmuxSessionInfo>,
    pub panes: Vec<TmuxPaneInfo>,
}

/// A session name as tmux makes them: not empty, no `:` or `.` (tmux reads
/// them as the window and pane separators), no control characters. White
/// space and any other letters pass (tmux allows them; the rule for Vellis'
/// own new names, `sanitize_tmux_session_name`, is another).
fn is_tmux_name_of_any_length(name: &str) -> bool {
    !name.is_empty() && !name.chars().any(|c| c == ':' || c == '.' || c.is_control())
}

/// A session name Vellis lists: one as tmux makes them
/// ([`is_tmux_name_of_any_length`]), at most 256 bytes.
pub fn is_tmux_session_name(name: &str) -> bool {
    name.len() <= SESSION_NAME_MAX_BYTES && is_tmux_name_of_any_length(name)
}

/// Issue #1154: a new session's `name` (cleaned by `sanitize_tmux_session_name`,
/// so only its length can fail) is one the listing shows, counted as tmux
/// lists it.
pub(crate) fn check_new_session_name(name: &str) -> Result<(), String> {
    if is_tmux_session_name(&escape_tmux_name(name)) {
        Ok(())
    } else {
        Err(format!("Session name is too long (max {SESSION_NAME_MAX_BYTES} bytes)."))
    }
}

fn unreadable(reason: impl Into<String>) -> RemoteFailure {
    RemoteFailure::Unreadable(reason.into())
}

/// The cut-off mark's value (`<seconds>`, 契約13) as the run's failure.
fn timed_out(value: &str) -> RemoteFailure {
    match value.parse::<u64>() {
        Ok(secs) if secs >= 1 => unreadable(format!("tmux did not answer within {secs} s.")),
        _ => unreadable("The cut-off mark of the output has no seconds."),
    }
}

/// Absolute, with no control characters.
pub(crate) fn is_absolute_path(path: &str) -> bool {
    path.starts_with('/') && !path.chars().any(char::is_control)
}

/// Empty, or absolute with no control characters.
fn is_listed_path(path: &str) -> bool {
    path.is_empty() || is_absolute_path(path)
}

const MARKS: [&str; 8] = [
    REMOTE_TMUX_MARK_BEGIN,
    REMOTE_TMUX_MARK_PATH,
    REMOTE_TMUX_MARK_HOME,
    REMOTE_TMUX_MARK_SESSIONS_BEGIN,
    REMOTE_TMUX_MARK_SESSIONS_END,
    REMOTE_TMUX_MARK_PANES_BEGIN,
    REMOTE_TMUX_MARK_PANES_END,
    REMOTE_TMUX_MARK_END,
];

fn is_any_mark(line: &str) -> bool {
    MARKS.iter().chain([&REMOTE_TMUX_MARK_TIMED_OUT]).any(|mark| mark_value(line, mark).is_some())
}

/// One line of `list-sessions -F LIST_SESSIONS_FORMAT`, strictly, and whether
/// the session is listed (`false`: only its name is too long, #1146).
fn session_line(line: &str) -> Option<(TmuxSessionInfo, bool)> {
    let fields: Vec<&str> = line.split('\t').collect();
    let [id, name, path, attached, activity] = fields.as_slice() else {
        return None;
    };
    if !is_tmux_session_id(id) || !is_tmux_name_of_any_length(name) || !is_listed_path(path) {
        return None;
    }
    let session = TmuxSessionInfo {
        id: id.to_string(),
        name: unescape_tmux_name(name),
        path: path.into(),
        attached: attached.parse().ok()?,
        activity: activity.parse().ok()?,
    };
    Some((session, is_tmux_session_name(name)))
}

fn flag(s: &str) -> Option<bool> {
    match s {
        "1" => Some(true),
        "0" => Some(false),
        _ => None,
    }
}

/// One line of `list-panes -a -F LIST_PANES_FORMAT`, strictly (the title,
/// last, may hold tabs).
fn pane_line(line: &str) -> Option<TmuxPaneInfo> {
    let fields: Vec<&str> = line.splitn(5, '\t').collect();
    let [id, path, window_active, pane_active, title] = fields.as_slice() else {
        return None;
    };
    if !is_tmux_session_id(id) || !is_listed_path(path) {
        return None;
    }
    Some(TmuxPaneInfo {
        session_id: id.to_string(),
        current_path: path.into(),
        title: unescape_tmux_name(title),
        active: flag(window_active)? && flag(pane_active)?,
    })
}

/// 契約12・17: read one run's output. The lines before the start mark and
/// after the end mark are dropped (the rc files' greetings); between them,
/// the marks come in their order, blank lines aside. Over
/// [`REMOTE_TMUX_OUTPUT_MAX_BYTES`], a mark missing or out of order, more
/// than [`REMOTE_TMUX_MAX_SESSIONS`] sessions or [`REMOTE_TMUX_MAX_PANES`]
/// panes, one line of another shape, a name against tmux's rules, a path
/// that is not absolute → `Unreadable` (the whole run). The cut-off mark
/// ([`REMOTE_TMUX_MARK_TIMED_OUT`], 契約13) after the panes' section →
/// `Unreadable("tmux did not answer within <N> s.")`.
///
/// #1146: a session whose only fault is a name over 256 bytes is left out
/// with its panes, and the rest is read. Its lines are checked and counted
/// as the others are; when no other session is left → `Unreadable`.
pub fn parse_remote_tmux_output(stdout: &str) -> Result<RemoteTmuxRead, RemoteFailure> {
    if stdout.len() > REMOTE_TMUX_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_TMUX_OUTPUT_MAX_BYTES} bytes.")));
    }
    let mut lines = stdout.lines().skip_while(|line| line.trim_end() != REMOTE_TMUX_MARK_BEGIN);
    if lines.next().is_none() {
        return Err(unreadable("The output has no start mark."));
    }
    let mut read = RemoteTmuxRead { tmux_path: None, home: None, sessions: Vec::new(), panes: Vec::new() };
    // The ids of the sessions whose name is too long (#1146).
    let mut too_long: HashSet<String> = HashSet::new();
    // The index in MARKS of the next mark expected.
    let mut next = 1usize;
    for line in lines {
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(value) = mark_value(trimmed, MARKS[next]) {
            match MARKS[next] {
                REMOTE_TMUX_MARK_PATH if !value.is_empty() => {
                    if !is_absolute_path(value) {
                        return Err(unreadable("The tmux path is not an absolute path."));
                    }
                    read.tmux_path = Some(value.to_string());
                }
                REMOTE_TMUX_MARK_HOME if !value.is_empty() => {
                    if !is_absolute_path(value) {
                        return Err(unreadable("The home folder is not an absolute path."));
                    }
                    read.home = Some(value.to_string());
                }
                REMOTE_TMUX_MARK_PATH | REMOTE_TMUX_MARK_HOME => {}
                _ if !value.is_empty() => return Err(unreadable("A mark of the output has a value.")),
                _ => {}
            }
            next += 1;
            if next == MARKS.len() {
                // Taken out only here, so that they count toward the limits.
                read.sessions.retain(|s| !too_long.contains(&s.id));
                read.panes.retain(|p| !too_long.contains(&p.session_id));
                if read.sessions.is_empty() && !too_long.is_empty() {
                    return Err(unreadable("A session line cannot be read."));
                }
                return Ok(read);
            }
            continue;
        }
        // 契約13: the watchdog cut a tmux call; what was read before is not used.
        if MARKS[next] == REMOTE_TMUX_MARK_END {
            if let Some(value) = mark_value(trimmed, REMOTE_TMUX_MARK_TIMED_OUT) {
                return Err(timed_out(value));
            }
        }
        if is_any_mark(trimmed) {
            return Err(unreadable("The marks of the output are out of order."));
        }
        match MARKS[next] {
            // Inside the sessions' section.
            REMOTE_TMUX_MARK_SESSIONS_END => {
                let (session, listed) = session_line(line).ok_or_else(|| unreadable("A session line cannot be read."))?;
                if read.sessions.len() == REMOTE_TMUX_MAX_SESSIONS {
                    return Err(unreadable(format!("There are more than {REMOTE_TMUX_MAX_SESSIONS} sessions.")));
                }
                if !listed {
                    too_long.insert(session.id.clone());
                }
                read.sessions.push(session);
            }
            // Inside the panes' section.
            REMOTE_TMUX_MARK_PANES_END => {
                let pane = pane_line(line).ok_or_else(|| unreadable("A pane line cannot be read."))?;
                if read.panes.len() == REMOTE_TMUX_MAX_PANES {
                    return Err(unreadable(format!("There are more than {REMOTE_TMUX_MAX_PANES} panes.")));
                }
                read.panes.push(pane);
            }
            _ => return Err(unreadable("The output has a line out of its section.")),
        }
    }
    Err(unreadable(format!("The output has no {} mark.", MARKS[next].trim_matches('_'))))
}

/// requirements.md #134 契約1: read one run of [`REMOTE_ACTIVE_PANES_COMMAND`]:
/// each session's name → the process of its selected pane. Read as strictly as
/// [`parse_remote_tmux_output`]: too long, too many panes, a mark missing or
/// one line of another shape → `Unreadable`. A session whose only fault is a
/// name over 256 bytes is left out alone; its panes count toward the limit.
pub fn parse_remote_active_panes(stdout: &str) -> Result<HashMap<String, i32>, RemoteFailure> {
    if stdout.len() > REMOTE_TMUX_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_TMUX_OUTPUT_MAX_BYTES} bytes.")));
    }
    let mut lines = stdout.lines().skip_while(|line| line.trim_end() != REMOTE_TMUX_MARK_PANES_BEGIN);
    if lines.next().is_none() {
        return Err(unreadable("The output has no start mark."));
    }
    let mut selected = HashMap::new();
    let mut panes = 0usize;
    for line in lines {
        if line.trim_end() == REMOTE_TMUX_MARK_PANES_END {
            return Ok(selected);
        }
        if let Some(value) = mark_value(line.trim_end(), REMOTE_TMUX_MARK_TIMED_OUT) {
            return Err(timed_out(value));
        }
        let (is_selected, pid, name) = selected_pane_line(line)
            .filter(|(_, pid, name)| *pid > 0 && is_tmux_name_of_any_length(name))
            .ok_or_else(|| unreadable("A pane line cannot be read."))?;
        panes += 1;
        if panes > REMOTE_TMUX_MAX_PANES {
            return Err(unreadable(format!("There are more than {REMOTE_TMUX_MAX_PANES} panes.")));
        }
        if is_selected && is_tmux_session_name(&name) {
            selected.insert(name, pid);
        }
    }
    Err(unreadable("The output has no end mark."))
}

// ---------------------------------------------------------------------------
// A failure's words (契約13: 要件94's wording)
// ---------------------------------------------------------------------------

/// The one line under a failing machine's heading: a connection failure (or
/// the cut-off) in 要件94's words; an unreadable listing as
/// `Could not read tmux sessions on <host>. <reason>`.
pub fn remote_tmux_failure_message(host: &str, failure: &RemoteFailure) -> String {
    match failure {
        RemoteFailure::Unreadable(reason) => {
            format!("Could not read tmux sessions on {host}. {}", clean(reason, 200)).trim_end().to_string()
        }
        other => remote_failure_message(host, other),
    }
}

/// The connection failures and the cut-off are "Can't connect", the rest
/// "Can't read"; the reason is [`remote_tmux_failure_message`].
pub fn remote_tmux_phase_of(host: &str, failure: &RemoteFailure) -> RemotePhase {
    phase_with_reason(failure, remote_tmux_failure_message(host, failure))
}

// ---------------------------------------------------------------------------
// Paths of the rows (the panel's and the Agents window's)
// ---------------------------------------------------------------------------

/// The Vellis tabs attached to each session of `read` by its id, from the
/// count kept by name (`session_row` counts by id; a remote's tabs are kept
/// by name, never by the remote's id).
fn clients_by_id(read: &RemoteTmuxRead, by_name: &HashMap<String, u32>) -> HashMap<String, u32> {
    read.sessions.iter().filter_map(|s| by_name.get(&s.name).map(|n| (s.id.clone(), *n))).collect()
}

fn has_parent_dir(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

/// A path as written (links not followed): `~` / `~/…` when it is under
/// `home` as written, else absolute.
fn path_from_home_as_written(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rel) if rel.as_os_str().is_empty() => "~".to_string(),
        Ok(rel) => format!("~/{}", rel.display()),
        Err(_) => path.display().to_string(),
    }
}

/// A remote path from the machine's home (`~`, `~/…`); absolute outside it
/// or without a home.
fn remote_heading_path(path: &Path, home: Option<&str>) -> String {
    match home {
        Some(home) => path_from_home_as_written(path, Path::new(home)),
        None => path.display().to_string(),
    }
}

// ---------------------------------------------------------------------------
// The attach (契約14) and the host check (契約17)
// ---------------------------------------------------------------------------

/// A host Vellis may hand to `ssh`: `[user@]host[:port]` as the setting
/// holds one, and never a word `ssh` would read as an option.
pub(crate) fn is_safe_host(host: &str) -> bool {
    is_valid_host_target(host) && !host.starts_with('-') && !host.chars().any(char::is_control)
}

/// 契約14: the login shell's arguments for attaching a tab to the session
/// `session_id` of `host`: 要件76's [`ssh_shell_args`] (`-l -c "exec ssh -t
/// [-p <port>] '<[user@]host>' '<remote command>'"`), the remote command
/// reading, in the remote's shell, `<tmux_path> -u attach-session [-d] -t
/// <ID>` with every word single-quoted there too. A bad host (not `[user@]host[:port]`, starting
/// with `-`), a session id that is not `$N`, or a tmux path that is not
/// absolute is refused.
pub fn remote_attach_args(
    host: &str,
    tmux_path: &str,
    session_id: &str,
    detach_others: bool,
) -> Result<Vec<String>, String> {
    if !is_safe_host(host) {
        return Err(format!("Not a host to connect to: {}", clean(host, 80)));
    }
    if !is_tmux_session_id(session_id) {
        return Err("Not a tmux session id.".to_string());
    }
    if !is_absolute_path(tmux_path) {
        return Err("The tmux path on that machine is not an absolute path.".to_string());
    }
    let detach = if detach_others { " -d" } else { "" };
    let remote_command = format!("{} -u attach-session{detach} -t {}", shell_quote(tmux_path), shell_quote(session_id));
    Ok(ssh_args_to_safe_host(host, remote_command))
}

/// 要件76's [`ssh_shell_args`] running `remote_command` on `host`, a host
/// [`is_safe_host`] has passed (`[user@]host[:port]`, the port split off as
/// `-p`).
pub(crate) fn ssh_args_to_safe_host(host: &str, remote_command: String) -> Vec<String> {
    // `is_safe_host` checked the port is 1–65535.
    let (destination, port) = match host.rsplit_once(':') {
        Some((destination, port)) => (destination, port.parse().ok()),
        None => (host, None),
    };
    ssh_shell_args(&SshTerminalLaunch { destination: destination.to_string(), port, remote_command })
}

/// 契約17: `host` is one of `agents.remoteHosts` as written, and a host
/// Vellis may hand to `ssh` (a `-…` written in the settings never passes).
pub fn remote_tmux_host_check(host: &str, registered: &[String]) -> Result<(), String> {
    if registered.iter().any(|h| h == host) && is_safe_host(host) {
        Ok(())
    } else {
        Err(format!("{} is not one of the SSH machines.", clean(host, 80)))
    }
}

// ---------------------------------------------------------------------------
// The window of an ssh root (要件108 ステージ1)
// ---------------------------------------------------------------------------

/// 要件108 契約1: the host and the path of a window's `ssh://` root, as
/// (`[user@]host[:port]` as written — how SSH Machines writes a host —, the
/// percent-decoded absolute path, without a trailing `/` but `/` itself).
/// Not `ssh://`, no path, an empty host or user, a port that is not a number,
/// a host `ssh` would read as an option (`-…`) → Err.
pub fn ssh_root_target(root_uri: &str) -> Result<(String, String), String> {
    let rest = root_uri.strip_prefix("ssh://").ok_or_else(|| "This window's folder is not on an SSH machine.".to_string())?;
    let slash = rest.find('/').ok_or_else(|| format!("An ssh folder needs a path: {}", clean(root_uri, 120)))?;
    let (host, encoded) = rest.split_at(slash);
    if !is_safe_host(host) {
        return Err(format!("Not a host to connect to: {}", clean(host, 80)));
    }
    let path = decoded_absolute_path(encoded, root_uri).map_err(|_| format!("Not a valid path: {}", clean(root_uri, 120)))?;
    Ok((host.to_string(), path))
}

/// 要件108 契約3: a root written from the remote's home (`~`, `~/…`, and
/// `/~`, `/~/…` as an ssh URI's path reads) made absolute with `home`;
/// any other root as written. `None`: from home, with no home known.
pub fn remote_root_path(root_path: &str, home: Option<&str>) -> Option<String> {
    let from_home = root_path.strip_prefix('/').unwrap_or(root_path);
    let rest = match from_home.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => rest,
        _ => return Some(root_path.to_string()),
    };
    let home = home?.trim_end_matches('/');
    Some(format!("{home}{rest}"))
}

/// The name of the last folder of an ssh root's path on its machine (`~`
/// read with `home`): what the "+" of its panels names a session after, and
/// a session made for a background session with no name (requirements.md
/// #109 ステージ2).
pub fn remote_root_folder_name(root_path: &str, home: Option<&str>) -> String {
    let path = remote_root_path(root_path, home).unwrap_or_else(|| root_path.to_string());
    Path::new(&path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// 要件111 契約9・19: the current folder of the active pane (the active pane
/// of the active window) of the session `session_id` (`$N`) in a machine's
/// read — the base of a relative path link in a tab attached to it. `None`
/// when the session or its active pane is not listed.
pub fn remote_pane_path(read: &RemoteTmuxRead, session_id: &str) -> Option<String> {
    read.panes
        .iter()
        .find(|pane| pane.active && pane.session_id == session_id)
        .map(|pane| pane.current_path.to_string_lossy().into_owned())
}

/// `path` is `root` or under it, component by component as written (a
/// remote's links cannot be followed from here). `..` on either side is
/// never under.
pub(crate) fn remote_path_within(root: &Path, path: &Path) -> bool {
    !has_parent_dir(root) && !has_parent_dir(path) && path.starts_with(root)
}

/// 要件108 契約3: the panel's rows of an ssh root's window — the sessions of
/// the read whose own folder or any pane's current folder is the root or
/// under it (all of them with `show_all`), compared as written (`~` is the
/// remote's home: [`remote_root_path`]). The title and the folder are the
/// active pane's (else the first pane's, else the session's folder); the
/// folder reads relative to the root (`.` for the root), else from the
/// remote's home (`~/…`), else absolute. `vellis_clients_by_name` counts the
/// Vellis tabs attached to each session by name (never by the remote's id).
/// Newest activity first, then by name.
pub fn build_remote_rows(
    read: &RemoteTmuxRead,
    root_path: &str,
    show_all: bool,
    now: i64,
    vellis_clients_by_name: &HashMap<String, u32>,
) -> Vec<TmuxSessionRow> {
    let home = read.home.as_deref();
    let root = remote_root_path(root_path, home);
    let root = root.as_deref().map(Path::new);
    let by_id = clients_by_id(read, vellis_clients_by_name);
    let under = |path: &Path| root.is_some_and(|root| remote_path_within(root, path));
    let mut rows: Vec<TmuxSessionRow> = read
        .sessions
        .iter()
        .filter_map(|s| {
            let own: Vec<&TmuxPaneInfo> = read.panes.iter().filter(|p| p.session_id == s.id).collect();
            if !show_all && !under(&s.path) && !own.iter().any(|p| under(&p.current_path)) {
                return None;
            }
            let front = own.iter().find(|p| p.active).or_else(|| own.first()).copied();
            let folder_path = front_folder(s, front);
            let folder = match root {
                Some(root) if remote_path_within(root, folder_path) => match folder_path.strip_prefix(root) {
                    Ok(rel) if rel.as_os_str().is_empty() => ".".to_string(),
                    Ok(rel) => rel.display().to_string(),
                    Err(_) => folder_path.display().to_string(),
                },
                _ if has_parent_dir(folder_path) => folder_path.display().to_string(),
                _ => remote_heading_path(folder_path, home),
            };
            Some(session_row(s, front, folder, now, &by_id))
        })
        .collect();
    rows.sort_by(newest_first);
    rows
}

/// 要件108 契約1・4・16: a host the panel of a window may attach to — one of
/// `agents.remoteHosts` as written ([`remote_tmux_host_check`]),
/// or the host of the calling window's own ssh root as written (no
/// registration needed). A host `ssh` would read as an option never passes.
pub fn remote_tmux_host_allowed(host: &str, registered: &[String], window_root_host: Option<&str>) -> Result<(), String> {
    if window_root_host == Some(host) && is_safe_host(host) {
        return Ok(());
    }
    remote_tmux_host_check(host, registered)
}

// ---------------------------------------------------------------------------
// Making and ending a session (要件108 契約5・6・16)
// ---------------------------------------------------------------------------

/// `<mark> <the new session's id>` (empty: tmux made none).
pub const REMOTE_TMUX_MARK_SESSION: &str = "__VELLIS_TMUX_SESSION__";
/// The last line of a run of the commands below.
pub const REMOTE_TMUX_MARK_DONE: &str = "__VELLIS_TMUX_DONE__";
/// requirements.md #109 ステージ2 (code-review 1 回目の指摘2): after
/// `__VELLIS_TMUX_SESSION__ <id>` and before the end mark, only when a new
/// session with a word to type was made but the watchdog cut its `send-keys`
/// (the word, or Enter). No value.
pub const REMOTE_TMUX_MARK_NOT_TYPED: &str = "__VELLIS_TMUX_NOT_TYPED__";
/// requirements.md #111 契約8・19: after the tmux mark and before the end
/// mark, only when the new session's folder is not a folder on that machine
/// (nothing was made; tmux's `-c` would fall back to the home). No value.
pub const REMOTE_TMUX_MARK_NO_FOLDER: &str = "__VELLIS_TMUX_NO_FOLDER__";

/// The fixed part of [`remote_new_session_command`], after the lines that set
/// `vl_name`, `vl_cwd`, `vl_launch` and `vl_folder` (single-quoted by Rust;
/// `vl_folder` is the folder as written, `vl_cwd` the same with each `#` as
/// `##`, see [`remote_new_session_command`]). It finds tmux as
/// [`REMOTE_TMUX_COMMAND`] does; when `vl_folder` is not a folder there, it
/// prints [`REMOTE_TMUX_MARK_NO_FOLDER`] and never calls tmux. Else it runs `new-session -d -P -F
/// '#{session_id}' -s "$vl_name" -c "$vl_cwd"` under the tmux watchdog and
/// prints the id. requirements.md #113 契約8: when the word is exactly
/// `claude` and `tmux -V` (under the watchdog too) answers 3.2 or later (the
/// reading of `tmux_takes_client_features`), the session gets `-e
/// VELLIS_CLAUDE_NAME=<name>` and the word becomes the fixed line of
/// [`TmuxLaunch::launch_line`]; otherwise both stay as they are
/// (`new_session_launch` on this Mac). With a launch word it waits, a few seconds at most, for the
/// new pane to show something that stays the same (the shell's prompt — the
/// same idea as `TmuxClient::create_session`), then types the word literally
/// (`send-keys -l`) and Enter. When the watchdog cut either `send-keys`, the
/// word may not have been typed: [`REMOTE_TMUX_MARK_NOT_TYPED`] follows the
/// id (requirements.md #109 ステージ2, code-review 1 回目の指摘2).
const REMOTE_TMUX_NEW_SESSION_BODY: &str = concat!(
    remote_tmux_preamble!(),
    r#"if [ -n "$vl_tmux" ] && [ ! -d "$vl_folder" ]; then
  echo __VELLIS_TMUX_NO_FOLDER__
elif [ -n "$vl_tmux" ]; then
  set --
  if [ "$vl_launch" = claude ]; then
"#,
    tmux_watchdog!("vl_out", "-V"),
    r#"    [ "$vl_ttail" != 0 ] || vl_out=""
    vl_ver=${vl_out#* }
    vl_ver=${vl_ver%% *}
    vl_ver=${vl_ver#next-}
    vl_major=${vl_ver%%.*}
    vl_minor=${vl_ver#"$vl_major"}
    vl_minor=${vl_minor#.}
    vl_minor=${vl_minor%%.*}
    vl_minor=${vl_minor%[!0-9]}
    case "$vl_major:$vl_minor" in
      *[!0-9:]*|:*|*:) ;;
      *)
        if [ "$vl_major" -gt 3 ] || { [ "$vl_major" -eq 3 ] && [ "$vl_minor" -ge 2 ]; }; then
          set -- -e ""#,
    claude_name_env!(),
    r#"=$vl_name"
          vl_launch='"#,
    claude_launch_line!(),
    r#"'
        fi
        ;;
    esac
  fi
"#,
    tmux_watchdog!("vl_id", "new-session -d -P -F '#{session_id}' \"$@\" -s \"$vl_name\" -c \"$vl_cwd\""),
    r#"  case "$vl_id" in
    '$'*[!0-9]*|'$') vl_id="" ;;
    '$'[0-9]*) ;;
    *) vl_id="" ;;
  esac
  if [ "$vl_ttail" = 0 ]; then
    vl_id=""
    printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
  fi
  printf '__VELLIS_TMUX_SESSION__ %s\n' "$vl_id"
  if [ -n "$vl_id" ] && [ -n "$vl_launch" ]; then
    vl_last=""
    vl_quiet=0
    vl_n=0
    while [ "$vl_n" -lt 30 ]; do
      vl_n=$((vl_n + 1))
"#,
    tmux_watchdog!("vl_out", "capture-pane -p -t \"$vl_id\""),
    r#"      if [ "$vl_ttail" = 0 ]; then
        break
      fi
      vl_seen=$(printf '%s' "$vl_out" | tr -d ' \t\n')
      if [ -z "$vl_seen" ]; then
        vl_last=""
        vl_quiet=0
      elif [ "$vl_out" = "$vl_last" ]; then
        vl_quiet=$((vl_quiet + 1))
        if [ "$vl_quiet" -ge 3 ]; then
          break
        fi
      else
        vl_last=$vl_out
        vl_quiet=0
      fi
      sleep 0.1
    done
"#,
    tmux_watchdog!("vl_out", "send-keys -t \"$vl_id\" -l \"$vl_launch\""),
    r#"    vl_typed=""
    if [ "$vl_ttail" != 0 ]; then
"#,
    tmux_watchdog!("vl_out", "send-keys -t \"$vl_id\" Enter"),
    r#"      [ "$vl_ttail" = 0 ] || vl_typed=1
    fi
    [ -n "$vl_typed" ] || echo __VELLIS_TMUX_NOT_TYPED__
  fi
fi
echo __VELLIS_TMUX_DONE__
"#
);

/// The fixed part of [`remote_kill_session_command`], after the line that
/// sets `vl_target` (single-quoted by Rust): `kill-session -t "$vl_target"`
/// under the tmux watchdog.
const REMOTE_TMUX_KILL_SESSION_BODY: &str = concat!(
    remote_tmux_preamble!(),
    r#"if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!("vl_out", "kill-session -t \"$vl_target\""),
    r#"  if [ "$vl_ttail" = 0 ]; then
    printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
  fi
fi
echo __VELLIS_TMUX_DONE__
"#
);

/// Printed by [`remote_rename_session_command`] when `rename-session` ended
/// with exit code 0 (else tmux refused: the name was taken or the session
/// ended meanwhile).
const REMOTE_TMUX_MARK_RENAMED: &str = "__VELLIS_TMUX_RENAMED__";

/// The fixed part of [`remote_rename_session_command`], after the lines that
/// set `vl_target` and `vl_name` (single-quoted by Rust): `rename-session -t
/// "$vl_target" "$vl_name"` under the tmux watchdog, its exit code read.
const REMOTE_TMUX_RENAME_SESSION_BODY: &str = concat!(
    remote_tmux_preamble!(),
    r#"if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!(
        @run "vl_out",
        r#"( ( "$vl_tmux" -u rename-session -t "$vl_target" "$vl_name" 2>/dev/null </dev/null; printf '\n__VL_RN__ %s' "$?" ) | cat ) 3>&- &"#
    ),
    r#"  if [ "$vl_ttail" = 0 ]; then
    printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
  else
    case "$vl_out" in
      *"__VL_RN__ 0") echo __VELLIS_TMUX_RENAMED__ ;;
    esac
  fi
fi
echo __VELLIS_TMUX_DONE__
"#
);

/// 要件108 契約5・16: the command that makes a session on the window's
/// machine (no host: the host is where the connection goes, never in the
/// command). The name is cleaned as a new session's (`sanitize_tmux_session_name`;
/// nothing left → Err) and, like the path, single-quoted. The path's `#` go as
/// `##` first ([`escape_tmux_format`]; Issue #1045: tmux expands `-c` as a
/// format), and as written for the check that it is a folder there (要件111
/// 契約8・19); the only things started are [`TmuxLaunch`]'s words (`claude`, `codex`; nothing for the
/// shell). Where the machine's tmux can, the body names Claude Code after the
/// session (要件113 契約8). Its output: [`parse_remote_tmux_run`].
pub fn remote_new_session_command(name: &str, path: &str, launch: TmuxLaunch) -> Result<String, String> {
    new_session_command_typing(name, path, launch.command_line().unwrap_or(""))
}

/// [`remote_new_session_command`] typing `word` (checked by the caller; an
/// empty word types nothing) into the new session's shell. requirements.md
/// #109 ステージ2 types `claude attach <id>` this way.
pub(crate) fn new_session_command_typing(name: &str, path: &str, word: &str) -> Result<String, String> {
    let name = sanitize_tmux_session_name(name).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    if path.is_empty() {
        return Err("This window has no folder.".to_string());
    }
    Ok(format!(
        "vl_name={}\nvl_cwd={}\nvl_launch={}\nvl_folder={}\n{REMOTE_TMUX_NEW_SESSION_BODY}",
        shell_quote(&tmux_literal_arg(&name)),
        shell_quote(&tmux_literal_arg(&escape_tmux_format(path))),
        shell_quote(word),
        shell_quote(path)
    ))
}

/// 要件108 契約6・16: the command that ends the session `session_id` (`$N`
/// only; anything else → Err) on the window's machine. Its output:
/// [`parse_remote_tmux_run`].
pub fn remote_kill_session_command(session_id: &str) -> Result<String, String> {
    if !is_tmux_session_id(session_id) {
        return Err("Not a tmux session id.".to_string());
    }
    Ok(format!("vl_target={}\n{REMOTE_TMUX_KILL_SESSION_BODY}", shell_quote(session_id)))
}

/// Whether a line of `stdout` is `mark`.
fn has_mark_line(stdout: &str, mark: &str) -> bool {
    stdout.lines().any(|line| line.trim_end() == mark)
}

/// requirements.md #113 契約8: the command that renames the session
/// `session_id` (`$N` only; anything else → Err) to `name`, cleaned like a new
/// session's name (nothing left → Err), on the window's machine. A `;` at the
/// end goes as tmux takes it ([`tmux_literal_arg`]).
pub fn remote_rename_session_command(session_id: &str, name: &str) -> Result<String, String> {
    let name = sanitize_tmux_session_name(name).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    if !is_tmux_session_id(session_id) {
        return Err("Not a tmux session id.".to_string());
    }
    Ok(format!("vl_target={}\nvl_name={}\n{REMOTE_TMUX_RENAME_SESSION_BODY}", shell_quote(session_id), shell_quote(&tmux_literal_arg(&name))))
}

/// What [`rename_remote_session`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteRenamed {
    /// The name the session now has (cleaned).
    pub name: String,
    /// The session renamed (`$N`); `None` when the name cleans to the one it
    /// has: nothing was run on the machine.
    pub session_id: Option<String>,
}

/// requirements.md #113 契約8: `TmuxClient::rename_session_by_name` on `host`:
/// rename the listed session named exactly `session` to `requested` cleaned.
/// `run` runs one fixed command on the machine and gives its standard output:
/// the listing (the id, and whether the name is taken), then the rename. What
/// tmux refuses after the listing is an error too.
pub async fn rename_remote_session<F, Fut>(host: &str, session: &str, requested: &str, run: F) -> Result<RemoteRenamed, String>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<String, RemoteFailure>>,
{
    let name = sanitize_tmux_session_name(requested).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    if name == session {
        return Ok(RemoteRenamed { name, session_id: None });
    }
    let listed = run(REMOTE_TMUX_COMMAND.to_string()).await.and_then(|stdout| parse_remote_tmux_output(&stdout));
    let read = require_remote_tmux(host, listed)?;
    let id = remote_session_id(&read, session)?;
    if read.sessions.iter().any(|s| s.name == name) {
        return Err(session_exists_message(&name));
    }
    let answer = run(remote_rename_session_command(&id, &name)?).await;
    let renamed = answer.as_ref().is_ok_and(|out| has_mark_line(out, REMOTE_TMUX_MARK_RENAMED));
    remote_tmux_run_session(host, answer)?;
    if !renamed {
        return Err(format!(
            "Could not rename tmux session {session} on {}. It may have ended, or the name may have been taken.",
            clean(host, 80)
        ));
    }
    Ok(RemoteRenamed { name, session_id: Some(id) })
}

/// A machine's listing for making, ending or renaming a session there; no
/// tmux there, or a failure, as its one line.
pub(crate) fn require_remote_tmux(host: &str, read: Result<RemoteTmuxRead, RemoteFailure>) -> Result<RemoteTmuxRead, String> {
    let read = read.map_err(|failure| remote_tmux_failure_message(host, &failure))?;
    if read.tmux_path.is_none() {
        return Err(REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string());
    }
    Ok(read)
}

/// The id of the session named exactly `session` in a machine's listing.
pub(crate) fn remote_session_id(read: &RemoteTmuxRead, session: &str) -> Result<String, String> {
    read.sessions.iter().find(|s| s.name == session).map(|s| s.id.clone()).ok_or_else(|| session_gone_message(session))
}

/// One run of [`remote_new_session_command`] or [`remote_kill_session_command`], read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoteTmuxRun {
    /// No tmux on that machine.
    NoTmux,
    /// tmux ran; the new session's id (a new session's run), if tmux made one.
    Done { session: Option<String> },
    /// requirements.md #109 ステージ2: the session `session` (`$N`) was made,
    /// but its word could not be typed ([`REMOTE_TMUX_MARK_NOT_TYPED`]).
    NotTyped { session: String },
    /// requirements.md #111 契約8・19: the new session's folder is not a
    /// folder there; nothing was made ([`REMOTE_TMUX_MARK_NO_FOLDER`]).
    NoFolder,
}

/// The one line when a new session's `folder` (as Rust gave it to the
/// command) is not a folder on its machine: the words of this Mac's.
pub(crate) fn remote_folder_not_found_message(folder: &str) -> String {
    format!("Folder not found: {folder}.")
}

/// One run of [`remote_new_session_command`] in `folder` on `host`, read:
/// the new session's id, if tmux made one. A folder that is not there as its
/// one line (要件111 契約8・19); the rest as [`remote_tmux_run_session`].
pub fn remote_new_session_answer(host: &str, folder: &str, stdout: Result<String, RemoteFailure>) -> Result<Option<String>, String> {
    match &stdout {
        Ok(out) if parse_remote_tmux_run(out) == Ok(RemoteTmuxRun::NoFolder) => Err(remote_folder_not_found_message(folder)),
        _ => remote_tmux_run_session(host, stdout),
    }
}

/// One run on `host` of [`remote_kill_session_command`] or
/// [`remote_rename_session_command`], or of a new session's whose folder is there (its stdout, or the failure to run it),
/// read: the new session's id, if tmux made one. No tmux there, or a
/// failure, as its one line.
pub(crate) fn remote_tmux_run_session(host: &str, stdout: Result<String, RemoteFailure>) -> Result<Option<String>, String> {
    match stdout.and_then(|stdout| parse_remote_tmux_run(&stdout)) {
        Ok(RemoteTmuxRun::NoTmux) => Err(REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string()),
        Ok(RemoteTmuxRun::Done { session }) => Ok(session),
        // 要件108's "+" as before: the session was made, so it is opened (its
        // word may be typed by hand there).
        Ok(RemoteTmuxRun::NotTyped { session }) => Ok(Some(session)),
        // Only a new session's run says so: `remote_new_session_answer` reads it first.
        Ok(RemoteTmuxRun::NoFolder) => Err(remote_tmux_failure_message(host, &unreadable("The output has a mark of another command."))),
        Err(failure) => Err(remote_tmux_failure_message(host, &failure)),
    }
}

/// Read one run of [`remote_new_session_command`] or
/// [`remote_kill_session_command`]: the tmux mark (`__VELLIS_TMUX_PATH__`,
/// empty without tmux), then (a new session's) the
/// id, then the end mark. Over [`REMOTE_TMUX_OUTPUT_MAX_BYTES`] or without
/// its marks → `Unreadable`; the watchdog's cut-off mark → `Unreadable("tmux
/// did not answer within <N> s.")`. [`REMOTE_TMUX_MARK_NOT_TYPED`] after the
/// tmux mark, with a session made → `NotTyped` (before the tmux mark it is
/// the rc files' output and does not count); [`REMOTE_TMUX_MARK_NO_FOLDER`]
/// there → `NoFolder`.
pub fn parse_remote_tmux_run(stdout: &str) -> Result<RemoteTmuxRun, RemoteFailure> {
    if stdout.len() > REMOTE_TMUX_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_TMUX_OUTPUT_MAX_BYTES} bytes.")));
    }
    let mut tmux: Option<&str> = None;
    let mut session: Option<String> = None;
    let mut not_typed = false;
    let mut no_folder = false;
    for line in stdout.lines().map(str::trim_end) {
        if tmux.is_none() {
            tmux = mark_value(line, REMOTE_TMUX_MARK_PATH);
            continue;
        }
        if let Some(value) = mark_value(line, REMOTE_TMUX_MARK_TIMED_OUT) {
            return Err(timed_out(value));
        }
        if let Some(value) = mark_value(line, REMOTE_TMUX_MARK_SESSION) {
            session = is_tmux_session_id(value).then(|| value.to_string());
        } else if mark_value(line, REMOTE_TMUX_MARK_NOT_TYPED).is_some() {
            not_typed = true;
        } else if mark_value(line, REMOTE_TMUX_MARK_NO_FOLDER).is_some() {
            no_folder = true;
        } else if mark_value(line, REMOTE_TMUX_MARK_DONE).is_some() {
            return Ok(match (tmux, session) {
                (Some(""), _) => RemoteTmuxRun::NoTmux,
                _ if no_folder => RemoteTmuxRun::NoFolder,
                (_, Some(session)) if not_typed => RemoteTmuxRun::NotTyped { session },
                (_, session) => RemoteTmuxRun::Done { session },
            });
        }
    }
    Err(unreadable(if tmux.is_none() { "The output has no tmux mark." } else { "The output has no end mark." }))
}

// ---------------------------------------------------------------------------
// Typing /rename into the Claude Codes of a renamed session
// (requirements.md #113 契約8; the judgement is `claude_rename.rs`')
// ---------------------------------------------------------------------------

/// The fixed part of [`remote_look_command`], after the lines that set
/// `vl_target`, `vl_pids` and `vl_agents`. It prints, each line with a letter
/// in front so that nothing on a screen can stand for a mark: `f <pid> <pgid>
/// <tpgid> <tty>` of the agents (`ps` of the login shell's `PATH`: macOS and
/// Linux alike), then for each pane of the session whose pid is in `vl_pids`,
/// `p <pid> <pane> <in a mode> <synchronize-panes> <tty>` and, when its screen
/// could be read, `c <the cksum of the screen>` and the screen as `s <line>`s.
const REMOTE_TMUX_LOOK_BODY: &str = concat!(
    remote_tmux_preamble!(),
    r#"if [ -n "$vl_tmux" ]; then
  ( PATH="$vl_path"; export PATH; ps -o pid=,pgid=,tpgid=,tty= -p "$vl_agents" 2>/dev/null </dev/null ) | LC_ALL=C sed 's/^/f /'
"#,
    tmux_watchdog!(
        "vl_panes",
        "list-panes -s -t \"$vl_target\" -F '#{pane_pid} #{pane_id} #{pane_in_mode} #{synchronize-panes} #{pane_tty}'"
    ),
    r#"  [ "$vl_ttail" != 0 ] || vl_panes=""
  printf '%s\n' "$vl_panes" | while read -r vl_a vl_pane vl_c; do
    case " $vl_pids " in *" $vl_a "*) ;; *) continue ;; esac
    printf 'p %s %s %s\n' "$vl_a" "$vl_pane" "$vl_c"
"#,
    tmux_watchdog!("vl_out", "capture-pane -e -p -t \"$vl_pane\""),
    r#"    [ "$vl_ttail" != 0 ] || continue
    printf 'c %s\n' "$(printf '%s\n' "$vl_out" | cksum)"
    printf '%s\n' "$vl_out" | LC_ALL=C sed 's/^/s /'
  done
fi
echo __VELLIS_TMUX_DONE__
"#
);

/// The command that looks at the panes of the session `session_id` (`$N`
/// only) whose processes are `pane_pids`, and at the processes `agent_pids`
/// in them. Its output: [`parse_remote_look`].
pub(crate) fn remote_look_command(session_id: &str, pane_pids: &[i32], agent_pids: &[i32]) -> Result<String, String> {
    if !is_tmux_session_id(session_id) {
        return Err("Not a tmux session id.".to_string());
    }
    let joined = |pids: &[i32], sep: &str| shell_quote(&pids.iter().map(i32::to_string).collect::<Vec<_>>().join(sep));
    Ok(format!(
        "vl_target={}\nvl_pids={}\nvl_agents={}\n{REMOTE_TMUX_LOOK_BODY}",
        shell_quote(session_id),
        joined(pane_pids, " "),
        joined(agent_pids, ",")
    ))
}

/// A pane as one run of [`remote_look_command`] saw it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemotePaneLook {
    pub pid: i32,
    pub id: String,
    /// Neither in a mode (copy-mode) nor in a window with synchronize-panes on.
    pub takes_keys: bool,
    pub tty: String,
    /// The screen's cksum and the screen (`capture-pane -e`); `None` when it
    /// could not be read.
    pub screen: Option<(String, String)>,
}

/// One run of [`remote_look_command`], read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct RemoteLook {
    pub panes: Vec<RemotePaneLook>,
    /// The terminal each agent holds the foreground of, by pid (as `ps`
    /// writes it: `ttys003`, `pts/3`).
    foreground: HashMap<i32, String>,
}

impl RemoteLook {
    /// `process::holds_foreground_of` for a process of the machine.
    pub fn holds_foreground_of(&self, pid: i32, tty: &str) -> bool {
        self.foreground.get(&pid).is_some_and(|held| held == short_tty(tty))
    }
}

/// Read one run of [`remote_look_command`]; `None` when it is not whole. A
/// pane or process line of another shape is skipped.
pub(crate) fn parse_remote_look(stdout: &str) -> Option<RemoteLook> {
    let mut look = RemoteLook::default();
    let mut lines = stdout.lines().skip_while(|line| mark_value(line.trim_end(), REMOTE_TMUX_MARK_PATH).is_none());
    lines.next()?;
    // Whether the last pane line was read: the screen after it is its.
    let mut pane_read = false;
    for line in lines {
        if line.trim_end() == REMOTE_TMUX_MARK_DONE {
            return Some(look);
        }
        let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
        let words: Vec<&str> = rest.split_whitespace().collect();
        match (kind, words.as_slice()) {
            ("f", [pid, pgid, tpgid, tty]) if pgid == tpgid => {
                if let Ok(pid) = pid.parse() {
                    look.foreground.insert(pid, tty.to_string());
                }
            }
            ("p", words) => {
                let pane = match words {
                    [pid, id, in_mode, synchronized, tty] if is_tmux_pane_id(id) => pid.parse().ok().map(|pid| RemotePaneLook {
                        pid,
                        id: id.to_string(),
                        takes_keys: pane_takes_keys(in_mode, synchronized),
                        tty: tty.to_string(),
                        screen: None,
                    }),
                    _ => None,
                };
                pane_read = pane.is_some();
                look.panes.extend(pane);
            }
            ("c", _) if pane_read => {
                if let Some(pane) = look.panes.last_mut() {
                    pane.screen = Some((rest.trim().to_string(), String::new()));
                }
            }
            ("s", _) if pane_read => {
                if let Some((_, screen)) = look.panes.last_mut().and_then(|pane| pane.screen.as_mut()) {
                    screen.push_str(rest);
                    screen.push('\n');
                }
            }
            _ => {}
        }
    }
    None
}

/// Printed by [`remote_type_line_command`] when the line and Enter were typed.
const REMOTE_TMUX_MARK_TYPED: &str = "__VELLIS_TMUX_TYPED__";

/// The fixed part of [`remote_type_line_command`], after the lines that set
/// `vl_pane`, `vl_sum`, `vl_line`, `vl_name` and `vl_shown`. Just before
/// typing it looks again: only when the pane is there, in no mode, with
/// synchronize-panes off, its session still has the name typed (`vl_shown`: as
/// tmux writes one with a `\`; a later rename has a follow of its own), and its
/// screen is the one judged (its cksum), the line is typed literally, then
/// Enter.
const REMOTE_TMUX_TYPE_LINE_BODY: &str = concat!(
    remote_tmux_preamble!(),
    r#"if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!("vl_mode", "display-message -p -t \"$vl_pane\" '#{pane_in_mode} #{synchronize-panes} #{session_name}'"),
    r#"  [ "$vl_ttail" != 0 ] || vl_mode=""
  case "$vl_mode" in "0 0 $vl_name"|"0 0 $vl_shown") ;; *) vl_mode="" ;; esac
"#,
    tmux_watchdog!("vl_out", "capture-pane -e -p -t \"$vl_pane\""),
    r#"  if [ "$vl_ttail" != 0 ] && [ -n "$vl_mode" ] && [ "$(printf '%s\n' "$vl_out" | cksum)" = "$vl_sum" ]; then
"#,
    tmux_watchdog!("vl_out", "send-keys -t \"$vl_pane\" -l \"$vl_line\""),
    r#"    if [ "$vl_ttail" != 0 ]; then
"#,
    tmux_watchdog!("vl_out", "send-keys -t \"$vl_pane\" Enter"),
    r#"      [ "$vl_ttail" = 0 ] || echo __VELLIS_TMUX_TYPED__
    fi
  fi
fi
echo __VELLIS_TMUX_DONE__
"#
);

/// The command that types `line` (as tmux takes it: `tmux_literal_arg`) and Enter
/// into the pane `pane_id` (`%N` only), if its session is still named `name`
/// and its screen still has the cksum `sum` of the look. Its output: [`remote_line_typed`].
pub(crate) fn remote_type_line_command(pane_id: &str, sum: &str, name: &str, line: &str) -> Result<String, String> {
    if !is_tmux_pane_id(pane_id) {
        return Err("Not a tmux pane id.".to_string());
    }
    Ok(format!(
        "vl_pane={}\nvl_sum={}\nvl_line={}\nvl_name={}\nvl_shown={}\n{REMOTE_TMUX_TYPE_LINE_BODY}",
        shell_quote(pane_id),
        shell_quote(sum),
        shell_quote(line),
        shell_quote(name),
        shell_quote(&name.replace('\\', "\\\\"))
    ))
}

/// Whether one run of [`remote_type_line_command`] typed its line.
pub(crate) fn remote_line_typed(stdout: &str) -> bool {
    has_mark_line(stdout, REMOTE_TMUX_MARK_TYPED)
}
