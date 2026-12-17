//! The tmux sessions of the SSH machines on the Dashboard (requirements.md
//! #98 契約12〜17).
//!
//! The machines are the ones of `agents.remoteHosts` (要件94: one list, read
//! by `settings.rs`). On each, one fixed command ([`REMOTE_TMUX_COMMAND`])
//! runs over the exec channel of 要件5's connection (the pool the Agents
//! window's pollers use too): it finds tmux on the login shell's `PATH` and
//! prints `list-sessions` and `list-panes -a` (要件95's formats) between
//! marks. The host name and the settings never go into the command. Its
//! output is untrusted: too long, too many lines, a missing mark or one bad
//! line throws the whole run away as "unreadable" (契約17).
//!
//! The attach runs on this Mac: the login shell of a terminal tab runs
//! `ssh -t <host> <tmux> attach-session -t '<ID>'` ([`remote_attach_args`]),
//! so `~/.ssh/config` applies as it does in Terminal (契約14).
//!
//! Everything here is pure; the commands that run it are in
//! `commands/tmux.rs`.

use std::collections::HashMap;
use std::path::{Component, Path};

use super::{
    clean_pane_title, escape_tmux_format, folder_name_of, is_tmux_session_id, newest_first, path_from_home_as_written,
    push_grouped, sanitize_tmux_session_name, session_row, shell_quote, sort_groups, TmuxLaunch, TmuxPaneInfo,
    TmuxRootGroup, TmuxSessionInfo, TmuxSessionRow, TMUX_EMPTY_NAME_MESSAGE,
};
use crate::agents::remote::{clean, login_path_prelude, mark_value, tmux_watchdog, phase_with_reason, remote_failure_message, RemoteFailure};
use crate::agents::table::RemotePhase;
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
/// The longest session name read (tmux itself has no limit; a name this long is not a listing).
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
/// them as the window and pane separators), no control characters, at most
/// 256 bytes. White space and any other letters pass (tmux allows them; the
/// rule for Vellis' own new names, `sanitize_tmux_session_name`, is another).
pub fn is_tmux_session_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= SESSION_NAME_MAX_BYTES
        && !name.chars().any(|c| c == ':' || c == '.' || c.is_control())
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

/// One line of `list-sessions -F LIST_SESSIONS_FORMAT`, strictly.
fn session_line(line: &str) -> Option<TmuxSessionInfo> {
    let fields: Vec<&str> = line.split('\t').collect();
    let [id, name, path, attached, activity] = fields.as_slice() else {
        return None;
    };
    if !is_tmux_session_id(id) || !is_tmux_session_name(name) || !is_listed_path(path) {
        return None;
    }
    Some(TmuxSessionInfo {
        id: id.to_string(),
        name: name.to_string(),
        path: path.into(),
        attached: attached.parse().ok()?,
        activity: activity.parse().ok()?,
    })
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
        title: title.to_string(),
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
pub fn parse_remote_tmux_output(stdout: &str) -> Result<RemoteTmuxRead, RemoteFailure> {
    if stdout.len() > REMOTE_TMUX_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_TMUX_OUTPUT_MAX_BYTES} bytes.")));
    }
    let mut lines = stdout.lines().skip_while(|line| line.trim_end() != REMOTE_TMUX_MARK_BEGIN);
    if lines.next().is_none() {
        return Err(unreadable("The output has no start mark."));
    }
    let mut read = RemoteTmuxRead { tmux_path: None, home: None, sessions: Vec::new(), panes: Vec::new() };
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
                let session = session_line(line).ok_or_else(|| unreadable("A session line cannot be read."))?;
                if read.sessions.len() == REMOTE_TMUX_MAX_SESSIONS {
                    return Err(unreadable(format!("There are more than {REMOTE_TMUX_MAX_SESSIONS} sessions.")));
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
// Groups (契約12: the rule of 契約3, on the remote's paths as written)
// ---------------------------------------------------------------------------

/// The known roots of `host` among the page's URIs: `ssh://<authority>/…`
/// whose authority is `host` as written, as (URI as given, path from its
/// `/`). No percent decoding; the order is kept; a URI without a path is
/// dropped.
pub fn remote_known_roots(host: &str, uris: &[String]) -> Vec<(String, String)> {
    uris.iter()
        .filter_map(|uri| {
            let rest = uri.strip_prefix("ssh://")?;
            let slash = rest.find('/')?;
            (&rest[..slash] == host).then(|| (uri.clone(), rest[slash..].to_string()))
        })
        .collect()
}

/// The Vellis tabs attached to each session of `read` by its id, from the
/// count kept by name (`session_row` counts by id; a remote's tabs are kept
/// by name, never by the remote's id).
fn clients_by_id(read: &RemoteTmuxRead, by_name: &HashMap<String, u32>) -> HashMap<String, u32> {
    read.sessions.iter().filter_map(|s| by_name.get(&s.name).map(|n| (s.id.clone(), *n))).collect()
}

fn has_parent_dir(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
}

/// The index of the deepest known root that is `work` or its ancestor,
/// compared component by component as written (a remote's links cannot be
/// followed from here); the first of the same depth. `..` on either side is
/// never matched.
fn remote_root_index(work: &Path, known: &[(String, String)]) -> Option<usize> {
    if has_parent_dir(work) {
        return None;
    }
    let mut best: Option<(usize, usize)> = None;
    for (index, (_, root)) in known.iter().enumerate() {
        let root = Path::new(root);
        if has_parent_dir(root) || !work.starts_with(root) {
            continue;
        }
        let depth = root.components().count();
        if best.is_none_or(|(_, deepest)| depth > deepest) {
            best = Some((index, depth));
        }
    }
    best.map(|(index, _)| index)
}

/// A remote path from the machine's home (`~`, `~/…`); absolute outside it
/// or without a home.
fn remote_heading_path(path: &Path, home: Option<&str>) -> String {
    match home {
        Some(home) => path_from_home_as_written(path, Path::new(home)),
        None => path.display().to_string(),
    }
}

/// 要件98 契約12: the sessions of `host` grouped by root, by the rule of
/// stage 1 (`build_dashboard_groups`) on the remote's paths as written. The
/// root is the deepest known root (`remote_known_roots`), else
/// `ssh://<host><working folder>`. `vellis_clients` counts the Vellis tabs
/// attached to each session by name.
pub fn build_remote_dashboard_groups(
    host: &str,
    read: &RemoteTmuxRead,
    known: &[(String, String)],
    now: i64,
    vellis_clients: &HashMap<String, u32>,
) -> Vec<TmuxRootGroup> {
    let by_id = clients_by_id(read, vellis_clients);
    let home = read.home.as_deref();
    let mut groups: Vec<TmuxRootGroup> = Vec::new();
    for s in &read.sessions {
        let own: Vec<&TmuxPaneInfo> = read.panes.iter().filter(|p| p.session_id == s.id).collect();
        let active = own.iter().find(|p| p.active);
        let work: &Path = match active {
            Some(p) if !p.current_path.as_os_str().is_empty() => &p.current_path,
            _ if s.path.as_os_str().is_empty() => Path::new("/"),
            _ => &s.path,
        };
        let (root_uri, root_path) = match remote_root_index(work, known) {
            Some(index) => (known[index].0.clone(), Path::new(&known[index].1)),
            None => (format!("ssh://{host}{}", work.display()), work),
        };
        let folder = match work.strip_prefix(root_path) {
            Ok(rel) if rel.as_os_str().is_empty() => ".".to_string(),
            Ok(rel) => rel.display().to_string(),
            Err(_) => remote_heading_path(work, home),
        };
        let title = active.or_else(|| own.first()).and_then(|p| clean_pane_title(&p.title));
        let row = session_row(s, title, folder, now, &by_id);
        push_grouped(&mut groups, root_uri, folder_name_of(root_path), remote_heading_path(root_path, home), row);
    }
    sort_groups(&mut groups);
    groups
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
            let front = own.iter().find(|p| p.active).or_else(|| own.first());
            let title = front.and_then(|p| clean_pane_title(&p.title));
            let folder_path: &Path = match front {
                Some(p) if !p.current_path.as_os_str().is_empty() => &p.current_path,
                _ => &s.path,
            };
            let folder = match root {
                Some(root) if remote_path_within(root, folder_path) => match folder_path.strip_prefix(root) {
                    Ok(rel) if rel.as_os_str().is_empty() => ".".to_string(),
                    Ok(rel) => rel.display().to_string(),
                    Err(_) => folder_path.display().to_string(),
                },
                _ if has_parent_dir(folder_path) => folder_path.display().to_string(),
                _ => remote_heading_path(folder_path, home),
            };
            Some(session_row(s, title, folder, now, &by_id))
        })
        .collect();
    rows.sort_by(newest_first);
    rows
}

/// 要件108 契約1・4・16: a host the panel of a window may attach to — one of
/// `agents.remoteHosts` as written (the Dashboard's, [`remote_tmux_host_check`]),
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

/// The fixed part of [`remote_new_session_command`], after the lines that set
/// `vl_name`, `vl_cwd` and `vl_launch` (single-quoted by Rust; `vl_cwd` is the
/// folder with each `#` as `##`, see [`remote_new_session_command`]). It finds tmux
/// as [`REMOTE_TMUX_COMMAND`] does, runs `new-session -d -P -F
/// '#{session_id}' -s "$vl_name" -c "$vl_cwd"` under the tmux watchdog and
/// prints the id. With a launch word it waits, a few seconds at most, for the
/// new pane to show something that stays the same (the shell's prompt — the
/// same idea as `TmuxClient::create_session`), then types the word literally
/// (`send-keys -l`) and Enter.
const REMOTE_TMUX_NEW_SESSION_BODY: &str = concat!(
    r#"vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
    login_path_prelude!(),
    find_remote_tmux!(),
    r#"printf '__VELLIS_TMUX_PATH__ %s\n' "$vl_tmux"
if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!("vl_id", "new-session -d -P -F '#{session_id}' -s \"$vl_name\" -c \"$vl_cwd\""),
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
    tmux_watchdog!("vl_out", "send-keys -t \"$vl_id\" Enter"),
    r#"  fi
fi
echo __VELLIS_TMUX_DONE__
"#
);

/// The fixed part of [`remote_kill_session_command`], after the line that
/// sets `vl_target` (single-quoted by Rust): `kill-session -t "$vl_target"`
/// under the tmux watchdog.
const REMOTE_TMUX_KILL_SESSION_BODY: &str = concat!(
    r#"vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
    login_path_prelude!(),
    find_remote_tmux!(),
    r#"printf '__VELLIS_TMUX_PATH__ %s\n' "$vl_tmux"
if [ -n "$vl_tmux" ]; then
"#,
    tmux_watchdog!("vl_out", "kill-session -t \"$vl_target\""),
    r#"  if [ "$vl_ttail" = 0 ]; then
    printf '__VELLIS_TMUX_TIMED_OUT__ %s\n' "$vl_twd"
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
/// format); the only things
/// started are [`TmuxLaunch`]'s words (`claude`, `codex`; nothing for the
/// shell). Its output: [`parse_remote_tmux_run`].
pub fn remote_new_session_command(name: &str, path: &str, launch: TmuxLaunch) -> Result<String, String> {
    let name = sanitize_tmux_session_name(name).ok_or_else(|| TMUX_EMPTY_NAME_MESSAGE.to_string())?;
    if path.is_empty() {
        return Err("This window has no folder.".to_string());
    }
    let word = launch.command_line().unwrap_or("");
    Ok(format!(
        "vl_name={}\nvl_cwd={}\nvl_launch={}\n{REMOTE_TMUX_NEW_SESSION_BODY}",
        shell_quote(&name),
        shell_quote(&escape_tmux_format(path)),
        shell_quote(word)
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

/// One run of [`remote_new_session_command`] or [`remote_kill_session_command`], read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RemoteTmuxRun {
    /// No tmux on that machine.
    NoTmux,
    /// tmux ran; the new session's id (a new session's run), if tmux made one.
    Done { session: Option<String> },
}

/// Read one run of [`remote_new_session_command`] or
/// [`remote_kill_session_command`]: the tmux mark (`__VELLIS_TMUX_PATH__`,
/// empty without tmux), then (a new session's) the
/// id, then the end mark. Over [`REMOTE_TMUX_OUTPUT_MAX_BYTES`] or without
/// its marks → `Unreadable`; the watchdog's cut-off mark → `Unreadable("tmux
/// did not answer within <N> s.")`.
pub fn parse_remote_tmux_run(stdout: &str) -> Result<RemoteTmuxRun, RemoteFailure> {
    if stdout.len() > REMOTE_TMUX_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_TMUX_OUTPUT_MAX_BYTES} bytes.")));
    }
    let mut tmux: Option<&str> = None;
    let mut session: Option<String> = None;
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
        } else if mark_value(line, REMOTE_TMUX_MARK_DONE).is_some() {
            return Ok(match tmux {
                Some("") => RemoteTmuxRun::NoTmux,
                _ => RemoteTmuxRun::Done { session },
            });
        }
    }
    Err(unreadable(if tmux.is_none() { "The output has no tmux mark." } else { "The output has no end mark." }))
}
