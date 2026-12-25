//! The remote machines of the Agents window (requirements.md #94 契約15,
//! 段階2): the ssh hosts of `agents.remoteHosts`, each asked for its Claude
//! Code sessions over Vellis' own ssh connection (要件5).
//!
//! On each host one fixed command ([`REMOTE_COMMAND`]) runs over an exec
//! channel: it finds `claude` the way #932 does on this Mac, prints
//! `claude agents --json` and `ps` between marks, and nothing else. The host
//! name and the settings never go into the command. Its output is untrusted:
//! too long, too many sessions, a missing mark or unreadable JSON throws the
//! whole run away as "Can't read sessions".
//!
//! The pure part (reading the output, the places, the rows, the words of a
//! failure, the host check) is tested on its own; the pollers at the end run
//! one task per host, apart from This Mac's poller, so a slow host never
//! delays the 2 s / 5 s list of this Mac. Nothing here starts a process or
//! reads a file: the settings are read by `settings.rs`, the connection is
//! `fs::ssh::ExecPool`.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use super::claude_cli::{parse_agents_json, ClaudeSession, SessionKind};
use super::poll::{remote_poll_decision, PollDecision, RemotePollContext};
use super::process::{place_of, Place, ProcessFacts};
use super::subagents::SubagentFile;
#[cfg(feature = "provider-ssh")]
use super::subagents_remote::{remote_subagent_session_ids, remote_subagents_command, remote_subagents_of_run};
use super::table::{
    display, display_name, sanitize_untrusted_text, shorten_home, shorten_msg, sort_rows, status_from_session,
    AgentRow, Origin, RemotePhase,
};
use super::{
    AgentsState, AGENTS_WINDOW_LABEL, REMOTE_MAX_SESSIONS, REMOTE_OUTPUT_MAX_BYTES, REMOTE_POLL_INTERVAL_HIDDEN,
    REMOTE_RUN_TIMEOUT,
};
use crate::errors::FsError;
use crate::git_root::{resolve_root, GitEntry, GIT_FILE_MAX_BYTES};
use crate::fs::ssh_config::is_valid_host_target;
use crate::fs::uri::Authority;
use crate::settings::MAX_REMOTE_HOSTS;
use crate::tmux::unescape_tmux_name;

// ---------------------------------------------------------------------------
// The one command (契約15 (s2))
// ---------------------------------------------------------------------------

/// The start of the commands run on a remote (this one and 要件98's
/// `REMOTE_TMUX_COMMAND`): `vl_home` = `$HOME`, `vl_path` = the `PATH` of an
/// interactive login shell (`$SHELL -ilc`, then `-lc`; else the command's
/// own), with `$HOME/.local/bin` added. A macro so that both constants stay
/// one `concat!` of literals.
///
/// Issue #1139: a process the rc files leave behind may keep the login shell's
/// standard output, so the capture does not wait for it to close. What such a
/// process holds is the pipe to `sed`, and `sed` quits at the line
/// `__VELLIS_SHELL_DONE__`, which this command (not the login shell) prints
/// once the login shell has ended, with or without a `PATH`. The empty line
/// after it is for the `sed` of BusyBox and toybox, which handles a line only
/// once it has read the next one. `LC_ALL=C`: in a UTF-8 locale, `sed` may stop
/// at bytes of the rc files that are not UTF-8.
macro_rules! login_path_prelude {
    () => {
        r#"vl_home="${HOME:-}"
vl_path=""
for vl_flags in -ilc -lc; do
  if [ -z "$vl_path" ] && [ -n "${SHELL:-}" ]; then
    vl_out=$({ "$SHELL" "$vl_flags" 'printf "__VELLIS_PATH_BEGIN__%s__VELLIS_PATH_END__" "$PATH"' </dev/null 2>/dev/null; printf '\n__VELLIS_SHELL_DONE__\n\n'; } | LC_ALL=C sed '/^__VELLIS_SHELL_DONE__$/q')
    case "$vl_out" in
      *__VELLIS_PATH_BEGIN__*__VELLIS_PATH_END__*)
        vl_path=${vl_out##*__VELLIS_PATH_BEGIN__}
        vl_path=${vl_path%%__VELLIS_PATH_END__*}
        ;;
    esac
  fi
done
[ -n "$vl_path" ] || vl_path="${PATH:-}"
if [ -n "$vl_home" ]; then
  case ":$vl_path:" in
    *":$vl_home/.local/bin:"*) ;;
    *) vl_path="$vl_path:$vl_home/.local/bin" ;;
  esac
fi
"#
    };
}
pub(crate) use login_path_prelude;

/// The watchdog of a remote's tmux call (Issue #963; 要件98 契約13 reuses it):
/// `<var>=$( … )` runs `"$vl_tmux" -u <args> 2>/dev/null </dev/null` through a
/// relay (`| cat`: a tmux client hands its stdout to the server, so killing
/// the client alone would not close the capture) and, beside it, a watchdog
/// that sleeps `$vl_twd` (the command sets it from
/// `${VELLIS_TMUX_WATCHDOG_SECS:-2}`), then sends TERM to the client, the
/// relay and their children (`pgrep -P`). When tmux ends first, the watchdog
/// and its `sleep` are stopped at once. After it, `<var>` holds what tmux
/// printed and `vl_ttail` is `0` when the watchdog cut the call (anything
/// else: it ended on its own). Indented for the inside of an `if`. A macro so
/// that both commands stay one `concat!` of literals.
///
/// `tmux_watchdog!(@run <var>, <line>)` runs `<line>` (one line that starts
/// the job in the background, its stdout through the relay) under the same
/// watchdog: requirements.md #109 ステージ2 (code-review 1 回目の指摘1) reads
/// `list-panes`' exit code and standard error that way.
macro_rules! tmux_watchdog {
    (@run $var:literal, $($run:tt)+) => {
        concat!(
            "  ",
            $var,
            "=$(\n    ",
            $($run)+,
            r#"
    vl_tp=$!
    (
      trap 'kill "$vl_tnap" 2>/dev/null; exit 1' TERM
      sleep "$vl_twd" &
      vl_tnap=$!
      wait "$vl_tnap" || exit 1
      trap '' TERM
      vl_tall=$vl_tp
      vl_tring=$vl_tp
      while [ -n "$vl_tring" ]; do
        vl_tring=$(pgrep -P "$vl_tring" 2>/dev/null | tr '\n' ',')
        vl_tring=${vl_tring%,}
        [ -z "$vl_tring" ] || vl_tall="$vl_tall,$vl_tring"
      done
      kill -TERM $(printf '%s\n' "$vl_tall" | tr ',' ' ') 2>/dev/null
      exit 0
    ) </dev/null >/dev/null 2>&1 3>&- &
    vl_tdog=$!
    wait "$vl_tp"
    kill -TERM "$vl_tdog" 2>/dev/null
    wait "$vl_tdog"
    printf '\n__VL_TRC__ %s' "$?"
  )
  vl_ttail=${"#,
            $var,
            r#"##*__VL_TRC__ }
  "#,
            $var,
            r#"=$(printf '%s' "${"#,
            $var,
            r#"%__VL_TRC__*}")
"#
        )
    };
    ($var:literal, $args:literal) => {
        $crate::agents::remote::tmux_watchdog!(
            @run $var,
            concat!(r#"( "$vl_tmux" -u "#, $args, r#" 2>/dev/null </dev/null | cat ) 3>&- &"#)
        )
    };
}
pub(crate) use tmux_watchdog;

/// The command run on every remote host, in the user's login shell (POSIX sh
/// syntax that zsh and bash read the same way; fish and csh are not served).
/// It takes the `PATH` of an interactive login shell (`$SHELL -ilc`, then
/// `-lc`), adds `$HOME/.local/bin`, looks for `claude` there (#932), runs
/// `claude agents --json` (and `claude --version` only when that fails), then
/// `ps -A -o pid=,ppid=,comm=,args=`, and prints it all once between the
/// marks below. What the rc files print around it is dropped by the reader.
/// The copy of the output (fd 3) is made after the login shell ran (Issue
/// #1121): a process its rc files leave behind would keep the copy, and so
/// the ssh channel, open.
///
/// `claude agents --json` runs under a watchdog (`REMOTE_WATCHDOG_SECS`, the
/// same digits written by hand in `${VELLIS_WATCHDOG_SECS:-12}`): past it,
/// claude and its children (found with `pgrep -P`) get TERM — there is no
/// pty, so sshd would leave them running — and [`REMOTE_MARK_TIMED_OUT`]
/// follows `__VELLIS_AGENTS_END__`. When claude ends first, the watchdog and
/// its `sleep` are stopped at once, so nothing holds the output open. Each
/// `ps` line is cut to `REMOTE_PS_LINE_MAX_BYTES` (512) bytes.
///
/// Issue #963: after `ps`, the panes of the default tmux server (`tmux -u
/// list-panes -a`, tmux looked for on the same PATH as claude) are printed
/// between [`REMOTE_MARK_TMUX_BEGIN`] and [`REMOTE_MARK_TMUX_END`]; no tmux
/// or no server prints an empty section. tmux runs under a watchdog of its
/// own ([`REMOTE_TMUX_WATCHDOG_SECS`], the same digits written by hand in
/// `${VELLIS_TMUX_WATCHDOG_SECS:-2}`). A tmux client hands its stdout to the
/// server, so its output goes through a relay (`| cat`): past the limit the
/// watchdog stops the client and the relay (found with `pgrep -P`, as for
/// claude), the capture's pipe closes even while the server still holds the
/// relay's, and the section is printed empty (what came before is dropped);
/// that is not a cut run. When claude was not found or its watchdog cut the
/// run, tmux is not asked. Its lines are
/// cut to [`REMOTE_TMUX_MAX_LINE_BYTES`] (512) bytes and the first
/// [`REMOTE_TMUX_MAX_LINES`] (1024) kept. requirements.md #109 ステージ2: each
/// line is [`REMOTE_PANES_FORMAT`] (the pane's pid, its session's name, its
/// folder and its title, by real tabs), and [`REMOTE_MARK_TMUX_READ`] follows
/// the section when tmux was found, `list-panes` was not cut and it either
/// succeeded or failed saying there is no server (`no server running`, or
/// `error connecting to … (No such file or directory)`: zero panes are known;
/// its lines are dropped). Any other failure is no mark (the panes are not
/// known). tmux's standard error is only held in a shell variable for that,
/// never printed. Only a line whose first field is a number (digits only)
/// is printed: with exactly three tabs and no other control character, as it
/// is; else, with a tab and a session name free of control characters, as
/// `<pid>\t<session>` only (a folder or a title with a tab, a line break, an
/// ESC or a CR loses its folder and its title, the pane stays); anything else
/// is dropped. So a pane's folder never prints a mark, a roots line, a folder
/// or a title of its own; a piece after a line break shaped `<digits>\t<word>`
/// may stay as such a pid and session (line by line it cannot be told from a
/// real line cut short).
///
/// 契約16 (段階2b): `claude agents --json`'s standard output is also kept
/// (claude writes it to the capture through fd 3 while its standard error
/// goes to the inner capture; the two are joined with `__VL_SPLIT__` and
/// split again, so nothing is written to a file), printed as before, and,
/// after the tmux section, between [`REMOTE_MARK_ROOTS_BEGIN`] and
/// [`REMOTE_MARK_ROOTS_END`], what the remote sees up the folders of each
/// `cwd` of it: `awk` (no code is built from the JSON) takes every absolute
/// `"cwd"` value without a backslash, at most 1024 bytes long, each once,
/// the first 128; a cwd that is the home's Claude Code folder or under it
/// is skipped (no line, nothing looked at there: 契約12; with no `$HOME`,
/// nothing is skipped) and so is its own root; for each other, `c <cwd>`,
/// then from the cwd up (at most
/// [`MAX_ROOT_DEPTH`](crate::git_root::MAX_ROOT_DEPTH) (64) folders, the digits written by hand) the first
/// `<dir>/.git`: a folder → `d <dir>`; a readable file → `f <dir>` and
/// `l <its first line>` (`dd` of [`GIT_FILE_MAX_BYTES`] (4096) bytes, the
/// digits written by hand, then `head -n 1`); anything else there →
/// `u <dir>`; none → no more lines. The cwd is only ever a quoted value
/// (`printf '%s'`, `[ -d "…" ]`), never run. Only after a good run of
/// claude; otherwise the section is empty. The root itself is decided here
/// by [`resolve_root`] ([`RemoteRead::root_of`]).
pub const REMOTE_COMMAND: &str = concat!(
    r#"vl_wd="${VELLIS_WATCHDOG_SECS:-12}"
vl_twd="${VELLIS_TMUX_WATCHDOG_SECS:-2}"
"#,
    login_path_prelude!(),
    "exec 3>&1\n",
    r###"vl_claude=""
vl_tmux=""
vl_rest="$vl_path:"
while [ -n "$vl_rest" ]; do
  vl_dir=${vl_rest%%:*}
  vl_rest=${vl_rest#*:}
  if [ -z "$vl_claude" ] && [ -n "$vl_dir" ] && [ -f "$vl_dir/claude" ] && [ -x "$vl_dir/claude" ]; then
    vl_claude="$vl_dir/claude"
  fi
  if [ -z "$vl_tmux" ] && [ -n "$vl_dir" ] && [ -f "$vl_dir/tmux" ] && [ -x "$vl_dir/tmux" ]; then
    vl_tmux="$vl_dir/tmux"
  fi
done
echo __VELLIS_REMOTE_BEGIN__
printf '__VELLIS_CLAUDE__ %s\n' "$vl_claude"
printf '__VELLIS_SEARCHED__ %s\n' "$vl_path"
printf '__VELLIS_HOME__ %s\n' "$vl_home"
echo __VELLIS_AGENTS_BEGIN__
vl_code=-
vl_err=""
vl_version=""
vl_cut=""
vl_json=""
if [ -n "$vl_claude" ]; then
  vl_cap=$(
  {
  vl_err=$(
    PATH="$vl_path" "$vl_claude" agents --json 2>&1 1>&3 3>&- </dev/null &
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
    vl_rc=$?
    kill -TERM "$vl_dog" 2>/dev/null
    wait "$vl_dog"
    printf '\n__VL_RC__ %s %s' "$vl_rc" "$?"
  )
  printf '__VL_SPLIT__%s' "$vl_err"
  } 3>&1
  )
  vl_json=${vl_cap%__VL_SPLIT__*}
  vl_err=${vl_cap##*__VL_SPLIT__}
  printf '%s' "$vl_json"
  vl_tail=${vl_err##*__VL_RC__ }
  vl_err=$(printf '%s' "${vl_err%__VL_RC__*}")
  vl_code=${vl_tail%% *}
  [ "${vl_tail#* }" != 0 ] || vl_cut=1
  echo
  if [ -z "$vl_cut" ] && [ "$vl_code" -ne 0 ]; then
    vl_version=$(PATH="$vl_path" "$vl_claude" --version 2>/dev/null </dev/null | head -n 1)
  fi
fi
printf '__VELLIS_AGENTS_END__ %s\n' "$vl_code"
[ -z "$vl_cut" ] || printf '__VELLIS_TIMED_OUT__ %s\n' "$vl_wd"
printf '__VELLIS_VERSION__ %s\n' "$vl_version"
echo __VELLIS_STDERR_BEGIN__
printf '%s\n' "$vl_err" | head -n 20
echo __VELLIS_STDERR_END__
echo __VELLIS_PS_BEGIN__
ps -A -o pid=,ppid=,comm=,args= 2>/dev/null | cut -b 1-512
echo __VELLIS_PS_END__
echo __VELLIS_TMUX_BEGIN__
vl_tread=""
if [ -n "$vl_tmux" ] && [ -n "$vl_claude" ] && [ -z "$vl_cut" ]; then
  vl_tverdict() {
    if [ "$1" = 0 ]; then
      vl_tv=0
    else
      case "$2" in
        *"no server running"*|*"error connecting to"*"(No such file or directory)"*) vl_tv=2 ;;
        *) vl_tv=1 ;;
      esac
    fi
    printf '\n__VL_TV__ %s' "$vl_tv"
  }
"###,
    tmux_watchdog!(
        @run "vl_panes",
        concat!(
            r#"( ( vl_terr=$( ( "$vl_tmux" -u list-panes -a -F "#,
            "'#{pane_pid}\t#{session_name}\t#{pane_current_path}\t#{pane_title}'",
            r#" 2>&1 1>&4 4>&- </dev/null ) 2>/dev/null ); vl_tverdict "$?" "$vl_terr" ) 4>&1 | cat ) 3>&- &"#
        )
    ),
    r###"  if [ "$vl_ttail" != 0 ]; then
    case "$vl_panes" in
      *__VL_TV__*)
        vl_tv=${vl_panes##*__VL_TV__ }
        vl_panes=$(printf '%s' "${vl_panes%__VL_TV__*}")
        ;;
      *) vl_tv=1 ;;
    esac
    case "$vl_tv" in
      0)
        vl_tread=1
        if [ -n "$vl_panes" ]; then
          printf '%s\n' "$vl_panes" | LC_ALL=C awk -F '\t' '$1 !~ /^[0-9]+$/ { next } NF == 4 && $0 !~ /[\001-\010\013-\037\177]/ { print; next } NF > 1 && $2 !~ /[\001-\037\177]/ { print $1 "\t" $2 }' | cut -b 1-512 | head -n 1024
        fi
        ;;
      2) vl_tread=1 ;;
    esac
  fi
fi
echo __VELLIS_TMUX_END__
[ -z "$vl_tread" ] || echo __VELLIS_TMUX_READ__
[ -n "$vl_tmux" ] || echo __VELLIS_TMUX_NONE__
echo __VELLIS_ROOTS_BEGIN__
if [ -n "$vl_claude" ] && [ -z "$vl_cut" ] && [ "$vl_code" = 0 ]; then
  vl_skip=""
  if [ -n "$vl_home" ]; then
    vl_skip="$(printf '%s' "$vl_home" | sed 's,/*$,,')/."claude
  fi
  printf '%s\n' "$vl_json" | LC_ALL=C awk '
    {
      s = $0
      while ((i = index(s, "\"cwd\"")) > 0) {
        s = substr(s, i + 5)
        sub(/^[ \t]*/, "", s)
        if (substr(s, 1, 1) != ":") continue
        s = substr(s, 2)
        sub(/^[ \t]*/, "", s)
        if (substr(s, 1, 1) != "\"") continue
        s = substr(s, 2)
        j = index(s, "\"")
        if (j == 0) break
        v = substr(s, 1, j - 1)
        s = substr(s, j + 1)
        if (substr(v, 1, 1) != "/" || index(v, "\\") > 0 || length(v) > 1024 || (v in seen)) continue
        seen[v] = 1
        if (++n > 128) exit
        print v
      }
    }' | while IFS= read -r vl_c; do
    if [ -n "$vl_skip" ]; then
      case "$vl_c" in "$vl_skip" | "$vl_skip"/*) continue ;; esac
    fi
    printf 'c %s\n' "$vl_c"
    vl_d=$vl_c
    vl_n=0
    while [ "$vl_n" -lt 64 ]; do
      vl_n=$((vl_n + 1))
      while :; do case "$vl_d" in ?*/) vl_d=${vl_d%/} ;; *) break ;; esac; done
      if [ "$vl_d" = / ]; then vl_g=/.git; else vl_g="$vl_d/.git"; fi
      if [ -d "$vl_g" ]; then
        printf 'd %s\n' "$vl_d"
        break
      fi
      if [ -f "$vl_g" ] && [ -r "$vl_g" ]; then
        printf 'f %s\n' "$vl_d"
        printf 'l %s\n' "$(dd if="$vl_g" bs=4096 count=1 2>/dev/null | head -n 1)"
        break
      fi
      if [ -e "$vl_g" ]; then
        printf 'u %s\n' "$vl_d"
        break
      fi
      [ "$vl_d" != / ] || break
      case "$vl_d" in */*) ;; *) break ;; esac
      vl_d=${vl_d%/*}
      [ -n "$vl_d" ] || vl_d=/
    done
  done
fi
echo __VELLIS_ROOTS_END__
echo __VELLIS_REMOTE_END__
"###
);

/// Everything before this line is dropped (the rc files' greetings).
pub const REMOTE_MARK_BEGIN: &str = "__VELLIS_REMOTE_BEGIN__";
/// Everything after this line is dropped.
pub const REMOTE_MARK_END: &str = "__VELLIS_REMOTE_END__";
/// `__VELLIS_CLAUDE__ <the claude found>` (empty when none).
pub const REMOTE_MARK_CLAUDE: &str = "__VELLIS_CLAUDE__";
/// `__VELLIS_SEARCHED__ <the PATH searched>`.
pub const REMOTE_MARK_SEARCHED: &str = "__VELLIS_SEARCHED__";
/// `__VELLIS_HOME__ <$HOME>` (to write the cwd with `~`).
pub const REMOTE_MARK_HOME: &str = "__VELLIS_HOME__";
/// `__VELLIS_VERSION__ <the first line of claude --version>` (empty when not
/// asked).
pub const REMOTE_MARK_VERSION: &str = "__VELLIS_VERSION__";
/// The lines after it are the standard output of `claude agents --json`.
pub const REMOTE_MARK_AGENTS_BEGIN: &str = "__VELLIS_AGENTS_BEGIN__";
/// `__VELLIS_AGENTS_END__ <exit code>` (`-` when it did not run).
pub const REMOTE_MARK_AGENTS_END: &str = "__VELLIS_AGENTS_END__";
/// `__VELLIS_TIMED_OUT__ <seconds>`, right after `__VELLIS_AGENTS_END__`,
/// only when the watchdog stopped `claude agents --json`: the run reads as
/// [`RemoteFailure::TimedOut`].
pub const REMOTE_MARK_TIMED_OUT: &str = "__VELLIS_TIMED_OUT__";
/// The lines after it are the start of its standard error.
pub const REMOTE_MARK_STDERR_BEGIN: &str = "__VELLIS_STDERR_BEGIN__";
pub const REMOTE_MARK_STDERR_END: &str = "__VELLIS_STDERR_END__";
/// The lines after it are the output of `ps`.
pub const REMOTE_MARK_PS_BEGIN: &str = "__VELLIS_PS_BEGIN__";
pub const REMOTE_MARK_PS_END: &str = "__VELLIS_PS_END__";
/// Issue #963: after `__VELLIS_PS_END__`, the lines between these two marks
/// are `tmux list-panes -a -F '<REMOTE_PANES_FORMAT>'` (none when the host
/// has no tmux or no server). The section is optional: an output without it,
/// or with a broken one, reads as no names.
pub const REMOTE_MARK_TMUX_BEGIN: &str = "__VELLIS_TMUX_BEGIN__";
pub const REMOTE_MARK_TMUX_END: &str = "__VELLIS_TMUX_END__";
/// requirements.md #109 ステージ2: the `list-panes -a -F` format of
/// [`REMOTE_COMMAND`] (real tabs; the command writes the same literal by
/// hand). The title comes last: a line `cut` short loses its title's end only.
pub const REMOTE_PANES_FORMAT: &str = "#{pane_pid}\t#{session_name}\t#{pane_current_path}\t#{pane_title}";
/// requirements.md #109 ステージ2: after `__VELLIS_TMUX_END__` (and before
/// `__VELLIS_ROOTS_BEGIN__`), printed only when tmux was found,
/// `list-panes` ended without its watchdog and it succeeded or told there is
/// no server (code-review 1 回目の指摘1): the panes are known, zero of them
/// included. Another failure of tmux prints no mark (not known).
pub const REMOTE_MARK_TMUX_READ: &str = "__VELLIS_TMUX_READ__";
/// requirements.md #109 ステージ2 (仕上げの 4 回目の見直し (1)): after
/// `__VELLIS_TMUX_END__` (and before `__VELLIS_ROOTS_BEGIN__`), printed only
/// when no executable tmux was found on the searched `PATH`. Never with
/// [`REMOTE_MARK_TMUX_READ`]; a tmux that is there but fails, has no server
/// or is cut by its watchdog prints neither this.
pub const REMOTE_MARK_TMUX_NONE: &str = "__VELLIS_TMUX_NONE__";
/// The seconds the remote's `tmux list-panes` may take (Issue #963). The
/// command writes the same digits by hand.
pub const REMOTE_TMUX_WATCHDOG_SECS: u64 = 2;
/// The variable a test sets to shorten or lengthen tmux's watchdog (sshd does
/// not pass it, so a real run always takes the default).
pub const REMOTE_TMUX_WATCHDOG_ENV: &str = "VELLIS_TMUX_WATCHDOG_SECS";
/// 契約16 (段階2b): after `__VELLIS_TMUX_END__`, the lines between these two
/// marks are what the remote saw up the folders of each cwd (see
/// [`REMOTE_COMMAND`]). The section is optional: an output without it, or
/// with a broken one, gives every cwd itself as its root.
pub const REMOTE_MARK_ROOTS_BEGIN: &str = "__VELLIS_ROOTS_BEGIN__";
pub const REMOTE_MARK_ROOTS_END: &str = "__VELLIS_ROOTS_END__";
/// A line of the tmux section is cut to this many bytes (the command writes
/// the same digits by hand).
pub const REMOTE_TMUX_MAX_LINE_BYTES: usize = 512;
/// The tmux section keeps this many lines at most (written by hand too).
pub const REMOTE_TMUX_MAX_LINES: usize = 1024;

// ---------------------------------------------------------------------------
// Reading the output (pure)
// ---------------------------------------------------------------------------

/// One run's output, read between the marks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemoteOutput {
    pub claude: Option<String>,
    pub searched: String,
    pub home: Option<String>,
    /// The first word of `claude --version`'s first line ("2.1.100").
    pub version: Option<String>,
    pub agents_stdout: String,
    /// `None` when `claude agents --json` did not run or gave no number.
    pub exit_code: Option<i32>,
    /// The first line of its standard error that is not empty.
    pub stderr_first_line: String,
    pub ps: String,
}

/// Why a run gave no list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RemoteFailure {
    /// The connection could not be opened in time.
    ConnectTimedOut,
    /// No key was accepted.
    AuthFailed,
    /// The host's key does not match known_hosts.
    HostKeyFailed,
    /// Any other failure to connect (its words).
    Unreachable(String),
    /// The run was cut off after `REMOTE_RUN_TIMEOUT`, or the command's
    /// watchdog stopped `claude agents --json` (`REMOTE_WATCHDOG_SECS`).
    TimedOut,
    /// No `claude` on the remote's PATH (契約15 (s2)).
    ClaudeNotFound { searched: String },
    /// A `claude` too old to know `agents`.
    NoAgentsCommand { version: Option<String> },
    Failed { exit_code: Option<i32>, stderr_first_line: String },
    /// A mark is missing, the output is too long, too many sessions, or the
    /// JSON cannot be read.
    Unreadable(String),
}

/// The value of a one-line mark: `None` when `line` is not that mark, else
/// what follows it, trimmed.
pub(crate) fn mark_value<'a>(line: &'a str, mark: &str) -> Option<&'a str> {
    let rest = line.strip_prefix(mark)?;
    if rest.is_empty() || rest.starts_with(char::is_whitespace) {
        Some(rest.trim())
    } else {
        None
    }
}

fn non_empty(value: &str) -> Option<String> {
    (!value.is_empty()).then(|| value.to_string())
}

/// Read a one-line value mark into `out`; whether `line` was one.
fn read_value_line(line: &str, out: &mut RemoteOutput) -> bool {
    // Destructured: the scan of 契約12 reads the field's name after a dot as
    // a path into Claude Code's own folder.
    let RemoteOutput { claude, searched, home, version, .. } = out;
    if let Some(v) = mark_value(line, REMOTE_MARK_CLAUDE) {
        *claude = non_empty(v);
    } else if let Some(v) = mark_value(line, REMOTE_MARK_SEARCHED) {
        *searched = v.to_string();
    } else if let Some(v) = mark_value(line, REMOTE_MARK_HOME) {
        *home = non_empty(v);
    } else if let Some(v) = mark_value(line, REMOTE_MARK_VERSION) {
        *version = v.split_whitespace().next().map(str::to_string);
    } else {
        return false;
    }
    true
}

/// The marks that frame the sections, in their order.
const FRAME_MARKS: [&str; 7] = [
    REMOTE_MARK_AGENTS_BEGIN,
    REMOTE_MARK_AGENTS_END,
    REMOTE_MARK_STDERR_BEGIN,
    REMOTE_MARK_STDERR_END,
    REMOTE_MARK_PS_BEGIN,
    REMOTE_MARK_PS_END,
    REMOTE_MARK_END,
];

fn unreadable(reason: &str) -> RemoteFailure {
    RemoteFailure::Unreadable(reason.to_string())
}

/// Split one run's standard output into its parts. Over
/// `REMOTE_OUTPUT_MAX_BYTES`, or a frame mark (BEGIN / AGENTS / STDERR / PS /
/// END) missing or out of order → `Unreadable`. The lines before BEGIN and
/// after END are dropped. A [`REMOTE_MARK_TIMED_OUT`] line between the
/// sections → `TimedOut` (the watchdog cut the run).
pub fn split_remote_output(stdout: &str) -> Result<RemoteOutput, RemoteFailure> {
    if stdout.len() > REMOTE_OUTPUT_MAX_BYTES {
        return Err(RemoteFailure::Unreadable(format!(
            "The output is larger than {REMOTE_OUTPUT_MAX_BYTES} bytes."
        )));
    }
    let begin = stdout.find(REMOTE_MARK_BEGIN).ok_or_else(|| unreadable("The output has no start mark."))?;
    let after = &stdout[begin + REMOTE_MARK_BEGIN.len()..];
    let after = after.find('\n').map(|i| &after[i + 1..]).unwrap_or("");

    let mut out = RemoteOutput {
        claude: None,
        searched: String::new(),
        home: None,
        version: None,
        agents_stdout: String::new(),
        exit_code: None,
        stderr_first_line: String::new(),
        ps: String::new(),
    };
    let mut agents: Vec<&str> = Vec::new();
    let mut stderr: Vec<&str> = Vec::new();
    let mut ps: Vec<&str> = Vec::new();
    // The index in FRAME_MARKS of the next frame mark expected.
    let mut next = 0usize;
    let mut timed_out = false;
    for line in after.lines() {
        let trimmed = line.trim_end();
        match next {
            // Inside a section: only its closing mark ends it.
            1 => match mark_value(trimmed, REMOTE_MARK_AGENTS_END) {
                Some(code) => {
                    out.exit_code = code.parse::<i32>().ok();
                    next = 2;
                }
                None => agents.push(line),
            },
            3 => {
                if trimmed == REMOTE_MARK_STDERR_END {
                    next = 4;
                } else {
                    stderr.push(line);
                }
            }
            5 => {
                if trimmed == REMOTE_MARK_PS_END {
                    next = 6;
                } else {
                    ps.push(line);
                }
            }
            // Between sections: the expected frame mark, a value mark, or
            // anything else that is skipped. A frame mark out of turn is an
            // error.
            _ => {
                if trimmed == FRAME_MARKS[next] {
                    next += 1;
                    if next == FRAME_MARKS.len() {
                        break;
                    }
                    continue;
                }
                if read_value_line(trimmed, &mut out) {
                    continue;
                }
                if mark_value(trimmed, REMOTE_MARK_TIMED_OUT).is_some() {
                    timed_out = true;
                    continue;
                }
                if FRAME_MARKS.iter().any(|mark| mark_value(trimmed, mark).is_some()) {
                    return Err(unreadable("The marks of the output are out of order."));
                }
            }
        }
    }
    // A cut run is a cut run, whatever else its output says.
    if timed_out {
        return Err(RemoteFailure::TimedOut);
    }
    if next != FRAME_MARKS.len() {
        return Err(RemoteFailure::Unreadable(format!(
            "The output has no {} mark.",
            FRAME_MARKS[next].trim_matches('_')
        )));
    }
    out.agents_stdout = agents.join("\n");
    out.stderr_first_line = stderr
        .iter()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string();
    out.ps = ps.join("\n");
    Ok(out)
}

/// One line of `ps -A -o pid=,ppid=,comm=,args=`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PsEntry {
    pub pid: i32,
    pub ppid: i32,
    pub comm: String,
    pub args: String,
}

/// The first word of `text` and what follows it (white space dropped).
fn split_word(text: &str) -> (&str, &str) {
    let text = text.trim_start();
    match text.find(char::is_whitespace) {
        Some(at) => (&text[..at], text[at..].trim_start()),
        None => (text, ""),
    }
}

/// `comm` and `args` of the rest of a ps line. `comm` is argv[0] cut short
/// (16 characters on macOS, 15 on Linux) and may hold spaces, so the first
/// split at white space where the part before starts the part after is
/// taken; with none, the first word is `comm`.
fn split_comm_args(rest: &str) -> (String, String) {
    let bytes: Vec<(usize, char)> = rest.char_indices().collect();
    let mut i = 0;
    while i < bytes.len() {
        let (at, c) = bytes[i];
        if c.is_whitespace() {
            let mut j = i;
            while j < bytes.len() && bytes[j].1.is_whitespace() {
                j += 1;
            }
            let comm = &rest[..at];
            let args = bytes.get(j).map(|(start, _)| &rest[*start..]).unwrap_or("");
            if !comm.is_empty() && args.starts_with(comm) {
                return (comm.to_string(), args.to_string());
            }
            i = j;
        } else {
            i += 1;
        }
    }
    let (comm, args) = split_word(rest);
    (comm.to_string(), args.to_string())
}

/// Every line whose first two words are numbers (the pid and the parent);
/// headers and anything else are skipped.
pub fn parse_ps(text: &str) -> Vec<PsEntry> {
    let mut entries = Vec::new();
    for line in text.lines() {
        let (pid, rest) = split_word(line);
        let Ok(pid) = pid.parse::<i32>() else {
            continue;
        };
        let (ppid, rest) = split_word(rest);
        let Ok(ppid) = ppid.parse::<i32>() else {
            continue;
        };
        let (comm, args) = split_comm_args(rest.trim());
        entries.push(PsEntry { pid, ppid, comm, args });
    }
    entries
}

/// The material of the walk up the parents (契約4's `ProcessFacts`): the
/// parent, `args` as words, the executable when argv[0] is an absolute path,
/// and the name — `comm`, or argv[0]'s last path element when `comm` holds a
/// `/` (it is then a cut path, or tmux's socket).
pub fn facts_of_ps_entry(entry: &PsEntry) -> ProcessFacts {
    let args: Vec<String> = entry.args.split_whitespace().map(str::to_string).collect();
    let first = args.first();
    let exe_path = first.filter(|word| word.starts_with('/')).cloned();
    let name = match first {
        Some(word) if entry.comm.contains('/') => word.rsplit('/').next().unwrap_or(word).to_string(),
        _ => entry.comm.clone(),
    };
    ProcessFacts { parent: entry.ppid, name, args, exe_path }
}

/// The facts of every ps line, by pid.
pub fn facts_from_ps(entries: &[PsEntry]) -> HashMap<i32, ProcessFacts> {
    entries.iter().map(|entry| (entry.pid, facts_of_ps_entry(entry))).collect()
}

/// 契約15 (s5): the place of `pid` on a remote — 契約4's walk with no Vellis
/// shells: tmux, Claude Code's resident host (Background), an `.app`, else
/// Other.
pub fn remote_place_of(pid: i32, facts: &HashMap<i32, ProcessFacts>) -> Place {
    place_of(pid, &[], &|p| facts.get(&p).cloned())
}

/// What one good run gave.
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteRead {
    /// The `claude` found on the host (an absolute path when found on an
    /// absolute folder of its `PATH`).
    pub claude: String,
    /// The `PATH` the run searched for `claude` and ran it with
    /// (`__VELLIS_SEARCHED__`). Untrusted: the remote's output.
    pub searched: String,
    pub sessions: Vec<ClaudeSession>,
    pub ps: Vec<PsEntry>,
    pub home: Option<String>,
    /// Issue #963: the panes of the host's tmux (pane pid → session name);
    /// empty when the output has no (or a broken) tmux section.
    pub tmux_panes: HashMap<i32, String>,
    /// requirements.md #109 ステージ2: the panes of the host's tmux (pane pid →
    /// its session, folder and title) when they are known — the read mark
    /// [`REMOTE_MARK_TMUX_READ`] and a whole tmux section (`Some` of none: no
    /// pane); `None` when they are not (no tmux, a cut `list-panes`, a broken
    /// section).
    pub panes: Option<HashMap<i32, RemotePane>>,
    /// requirements.md #109 ステージ2 (仕上げの 4 回目の見直し (1)): the
    /// machine has no tmux — [`REMOTE_MARK_TMUX_NONE`] follows a whole tmux
    /// section (the whole line, a CR at its end aside).
    pub tmux_missing: bool,
    /// 契約16: by cwd, the first `.git` the remote found up its folders (the
    /// folder holding it and how it looked), `None` when there was none;
    /// empty when the output has no (or a broken) roots section.
    pub git_facts: HashMap<String, Option<(String, GitEntry)>>,
    /// requirements.md #122 contract 10: by session id, the subagents a second
    /// run of the host gave (empty from [`parse_remote_output`], and when that
    /// run failed).
    pub subagents: HashMap<String, Vec<SubagentFile>>,
}

impl RemoteRead {
    /// 契約16: the root of `cwd` on this remote — [`resolve_root`] over what
    /// the run reported. No cwd → `None` (Other); a cwd the run did not
    /// report → the cwd itself.
    pub fn root_of(&self, cwd: Option<&str>) -> Option<String> {
        let cwd = cwd.filter(|c| !c.is_empty())?;
        let Some(git_at) = self.reported_git_at(cwd) else {
            return Some(cwd.to_string());
        };
        resolve_root(Some(cwd), &git_at)
    }

    /// 契約16: the `.git` of each folder up from `cwd` as the run reported
    /// it (the folder the run found one in looks as reported, any other has
    /// none), for a walk of [`crate::git_root`] that never looks at this
    /// Mac's files. A cwd the run did not report → `None`.
    pub fn reported_git_at(&self, cwd: &str) -> Option<impl Fn(&str) -> GitEntry + '_> {
        let fact = self.git_facts.get(cwd)?;
        Some(move |dir: &str| match fact {
            Some((at, entry)) if at == dir => entry.clone(),
            _ => GitEntry::Missing,
        })
    }
}

/// 契約16: the lines of a roots section (see [`REMOTE_COMMAND`]) → by cwd,
/// the first `.git` found. A line that is none of `c`, `d`, `f`, `l`, `u`
/// is skipped; a `d` / `f` / `u` / `l` before any `c` is skipped too.
fn git_facts_of_lines(lines: &[&str]) -> HashMap<String, Option<(String, GitEntry)>> {
    let mut facts: HashMap<String, Option<(String, GitEntry)>> = HashMap::new();
    let mut current: Option<String> = None;
    for line in lines {
        let (kind, value) = match line.split_once(' ') {
            Some((kind, value)) => (kind, value),
            None => (*line, ""),
        };
        if kind == "c" {
            if value.is_empty() || facts.len() >= REMOTE_MAX_SESSIONS {
                current = None;
                continue;
            }
            facts.insert(value.to_string(), None);
            current = Some(value.to_string());
            continue;
        }
        let Some(cwd) = current.as_ref() else {
            continue;
        };
        let Some(fact) = facts.get_mut(cwd) else {
            continue;
        };
        match kind {
            "d" if fact.is_none() => *fact = Some((value.to_string(), GitEntry::Dir)),
            "u" if fact.is_none() => *fact = Some((value.to_string(), GitEntry::Unreadable)),
            "f" if fact.is_none() => *fact = Some((value.to_string(), GitEntry::File(String::new()))),
            "l" => {
                if let Some((_, GitEntry::File(first_line))) = fact.as_mut() {
                    if first_line.is_empty() {
                        let mut cut = value.len().min(GIT_FILE_MAX_BYTES);
                        while !value.is_char_boundary(cut) {
                            cut -= 1;
                        }
                        *first_line = value[..cut].to_string();
                    }
                }
            }
            _ => {}
        }
    }
    facts
}

/// 契約16: the roots section of one run's output: only after
/// `__VELLIS_TMUX_END__` (or `__VELLIS_PS_END__`) and before
/// `__VELLIS_REMOTE_END__`. A section without its end mark gives nothing.
fn git_facts_of_output(stdout: &str) -> HashMap<String, Option<(String, GitEntry)>> {
    let Some(begin) = stdout.find(REMOTE_MARK_BEGIN) else {
        return HashMap::new();
    };
    let mut after_ps = false;
    let mut section: Option<Vec<&str>> = None;
    for line in stdout[begin..].lines() {
        let trimmed = line.trim_end();
        if let Some(lines) = section.as_mut() {
            if trimmed == REMOTE_MARK_ROOTS_END {
                return git_facts_of_lines(lines);
            }
            if trimmed == REMOTE_MARK_END {
                return HashMap::new();
            }
            lines.push(line);
            continue;
        }
        if trimmed == REMOTE_MARK_END {
            break;
        }
        if trimmed == REMOTE_MARK_PS_END {
            after_ps = true;
        } else if after_ps && trimmed == REMOTE_MARK_ROOTS_BEGIN {
            section = Some(Vec::new());
        }
    }
    HashMap::new()
}

/// A pane of a remote's tmux (requirements.md #109 ステージ2): one line of
/// [`REMOTE_PANES_FORMAT`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RemotePane {
    pub session_name: String,
    pub current_path: String,
    pub title: String,
}

/// requirements.md #109 ステージ2: the lines of a tmux section
/// ([`REMOTE_PANES_FORMAT`], split with `lines()`) → pane pid → pane. Each
/// line is split at its first three tabs (a tab in the folder pushes the
/// rest into the title). A line without a tab, whose pid is not a number, or
/// whose session's name is empty (or blank) is dropped; a line cut short
/// keeps an empty folder and title. The name and the title are read back with
/// [`unescape_tmux_name`] (Issues #1050, #1081), so the name is the one the
/// tmux list has (`crate::sessions::attach_session_agents_by_name`).
pub fn parse_remote_panes(lines: &str) -> HashMap<i32, RemotePane> {
    lines
        .lines()
        .filter_map(|line| {
            let mut fields = line.trim_end_matches('\r').splitn(4, '\t');
            let pid = fields.next()?.parse::<i32>().ok()?;
            let session_name = fields.next()?;
            if session_name.trim().is_empty() {
                return None;
            }
            let pane = RemotePane {
                session_name: unescape_tmux_name(session_name),
                current_path: fields.next().unwrap_or_default().to_string(),
                title: unescape_tmux_name(fields.next().unwrap_or_default()),
            };
            Some((pid, pane))
        })
        .collect()
}

/// Issue #963: the tmux section of one run's output (see
/// [`REMOTE_MARK_TMUX_BEGIN`]): only after `__VELLIS_PS_END__` and before
/// `__VELLIS_REMOTE_END__`. A section without its end mark, or an end mark
/// without its start, gives no panes (`None`). With it, whether
/// [`REMOTE_MARK_TMUX_READ`] and whether [`REMOTE_MARK_TMUX_NONE`] follow it
/// before `__VELLIS_REMOTE_END__` (requirements.md #109 ステージ2).
fn tmux_section_of_output(stdout: &str) -> Option<TmuxSection> {
    let begin = stdout.find(REMOTE_MARK_BEGIN)?;
    let mut after_ps = false;
    let mut section: Option<Vec<&str>> = None;
    let mut panes: Option<HashMap<i32, RemotePane>> = None;
    let (mut read, mut none) = (false, false);
    for line in stdout[begin..].lines() {
        // 仕上げの 3 回目の見直し (A): a mark is the whole line (a CR at its
        // end aside): `__VELLIS_TMUX_END__<TAB>` is a line of the section.
        let trimmed = line.strip_suffix('\r').unwrap_or(line);
        if panes.is_some() {
            // After the section: only the read and the none marks are looked for.
            if trimmed == REMOTE_MARK_TMUX_READ {
                read = true;
            } else if trimmed == REMOTE_MARK_TMUX_NONE {
                none = true;
            } else if trimmed == REMOTE_MARK_END {
                break;
            }
            continue;
        }
        if let Some(lines) = section.as_mut() {
            if trimmed == REMOTE_MARK_TMUX_END {
                panes = Some(parse_remote_panes(&lines.join("\n")));
                continue;
            }
            if trimmed == REMOTE_MARK_END {
                return None;
            }
            lines.push(line);
            continue;
        }
        if trimmed == REMOTE_MARK_END {
            break;
        }
        if line.trim_end() == REMOTE_MARK_PS_END {
            after_ps = true;
        } else if after_ps && trimmed == REMOTE_MARK_TMUX_BEGIN {
            section = Some(Vec::new());
        }
    }
    panes.map(|panes| TmuxSection { panes, read, none })
}

/// What [`tmux_section_of_output`] found: the section's panes, and whether
/// the read mark and the none mark followed it.
struct TmuxSection {
    panes: HashMap<i32, RemotePane>,
    read: bool,
    none: bool,
}

/// The remote's `$HOME` from one run's output whenever its frame can be read,
/// whether or not its list can (no `claude`, a failed or unreadable
/// `claude agents --json`): `None` when the frame cannot be read or the home
/// line is empty (要件125 契約2 の 2).
pub fn remote_output_home(stdout: &str) -> Option<String> {
    split_remote_output(stdout).ok().and_then(|out| out.home)
}

/// One run's output → its sessions and processes, or why there are none:
/// no `claude` → `ClaudeNotFound`; a failed `claude agents --json` whose
/// error says "unknown command" → `NoAgentsCommand`; any other failure →
/// `Failed`; JSON that cannot be read, or more than `REMOTE_MAX_SESSIONS`
/// sessions → `Unreadable`.
pub fn parse_remote_output(stdout: &str) -> Result<RemoteRead, RemoteFailure> {
    let RemoteOutput { claude, searched, home, version, agents_stdout, exit_code, stderr_first_line, ps } =
        split_remote_output(stdout)?;
    let Some(claude) = claude else {
        return Err(RemoteFailure::ClaudeNotFound { searched });
    };
    if exit_code != Some(0) {
        if stderr_first_line.to_lowercase().contains("unknown command") {
            return Err(RemoteFailure::NoAgentsCommand { version });
        }
        return Err(RemoteFailure::Failed { exit_code, stderr_first_line });
    }
    let sessions = parse_agents_json(&agents_stdout).map_err(RemoteFailure::Unreadable)?;
    if sessions.len() > REMOTE_MAX_SESSIONS {
        return Err(RemoteFailure::Unreadable(format!(
            "More than {REMOTE_MAX_SESSIONS} sessions were listed."
        )));
    }
    let section = tmux_section_of_output(stdout);
    let tmux_panes = section
        .as_ref()
        .map(|section| section.panes.iter().map(|(pid, pane)| (*pid, pane.session_name.clone())).collect())
        .unwrap_or_default();
    let tmux_missing = section.as_ref().is_some_and(|section| section.none);
    Ok(RemoteRead {
        claude,
        searched,
        sessions,
        ps: parse_ps(&ps),
        home,
        tmux_panes,
        panes: section.and_then(|section| section.read.then_some(section.panes)),
        tmux_missing,
        git_facts: git_facts_of_output(stdout),
        subagents: HashMap::new(),
    })
}

/// A failure of 要件5's connection, read as a remote failure. The ssh layer
/// folds russh's errors into `PermissionDenied("ssh: …")`, so the words tell
/// a refused key (`no key accepted by …`) from a known_hosts mismatch
/// (russh's "Unknown server key").
pub fn remote_failure_of_fs_error(e: &FsError) -> RemoteFailure {
    match e {
        FsError::Io(io) if io.kind() == std::io::ErrorKind::TimedOut => RemoteFailure::ConnectTimedOut,
        FsError::PermissionDenied(message) if message.starts_with("no key accepted") => RemoteFailure::AuthFailed,
        FsError::PermissionDenied(message) => {
            let lower = message.to_lowercase();
            if lower.contains("unknown key") || lower.contains("unknown server key") {
                RemoteFailure::HostKeyFailed
            } else {
                RemoteFailure::Unreachable(e.to_string())
            }
        }
        other => RemoteFailure::Unreachable(other.to_string()),
    }
}

/// 契約15 (s4): the connection failures and the cut-off are "Can't connect",
/// the rest "Can't read sessions"; the reason is
/// [`remote_failure_message`].
pub fn remote_phase_of(host: &str, failure: &RemoteFailure) -> RemotePhase {
    phase_with_reason(failure, remote_failure_message(host, failure))
}

/// The phase of `failure` with the line `reason`: the connection failures
/// and the cut-off are "Can't connect", the rest "Can't read" (shared with
/// 要件98's `remote_tmux_phase_of`).
pub(crate) fn phase_with_reason(failure: &RemoteFailure, reason: String) -> RemotePhase {
    match failure {
        RemoteFailure::ConnectTimedOut
        | RemoteFailure::AuthFailed
        | RemoteFailure::HostKeyFailed
        | RemoteFailure::Unreachable(_)
        | RemoteFailure::TimedOut => RemotePhase::CantConnect { reason },
        _ => RemotePhase::CantRead { reason },
    }
}

/// Untrusted text from a remote, made safe to show on one line.
pub(crate) fn clean(text: &str, max: usize) -> String {
    shorten_msg(&sanitize_untrusted_text(text), max)
}

/// The session id as a machine's row holds it (untrusted: cleaned).
pub(crate) fn row_session_id(session: &ClaudeSession) -> Option<String> {
    session.session_id.as_deref().map(|sid| clean(sid, 120))
}

/// The one line under a failing machine's heading (English).
pub fn remote_failure_message(host: &str, failure: &RemoteFailure) -> String {
    match failure {
        RemoteFailure::ConnectTimedOut => "Connection timed out.".to_string(),
        RemoteFailure::AuthFailed => "Authentication failed. Add your key to ssh-agent.".to_string(),
        RemoteFailure::HostKeyFailed => "Host key verification failed.".to_string(),
        RemoteFailure::Unreachable(detail) => format!("Could not connect. {}", clean(detail, 200)).trim_end().to_string(),
        RemoteFailure::TimedOut => format!("Timed out after {} s.", REMOTE_RUN_TIMEOUT.as_secs()),
        RemoteFailure::ClaudeNotFound { searched } => {
            let searched = clean(searched, 2000);
            let searched = if searched.is_empty() { "(no PATH)".to_string() } else { searched };
            format!("Claude Code was not found on {host}. Searched: {searched}")
        }
        RemoteFailure::NoAgentsCommand { version } => match version.as_deref().map(|v| clean(v, 40)) {
            Some(v) if !v.is_empty() => {
                format!("Claude Code {v} on {host} has no `claude agents`. Update Claude Code on that host.")
            }
            _ => format!("Claude Code on {host} has no `claude agents`. Update Claude Code on that host."),
        },
        RemoteFailure::Failed { exit_code, stderr_first_line } => {
            let how = match exit_code {
                Some(code) => format!("exit code {code}"),
                None => "ended by a signal".to_string(),
            };
            let stderr = clean(stderr_first_line, 200);
            if stderr.is_empty() {
                format!("Could not read Claude Code sessions on {host} ({how})")
            } else {
                format!("Could not read Claude Code sessions on {host} ({how}) {stderr}")
            }
        }
        RemoteFailure::Unreadable(reason) => {
            format!("Could not read Claude Code sessions on {host}. {}", clean(reason, 200)).trim_end().to_string()
        }
    }
}

// ---------------------------------------------------------------------------
// Rows (契約15 (s5))
// ---------------------------------------------------------------------------

/// What [`remote_rows`] reads.
pub struct RemoteRowsInput<'a> {
    pub host: &'a str,
    pub sessions: &'a [ClaudeSession],
    pub ps: &'a [PsEntry],
    /// "busy → idle, not yet seen" of a session (remembered by the caller).
    pub completed_unread: &'a dyn Fn(&ClaudeSession) -> bool,
    /// The remote's `$HOME`, to write the cwd with `~` (`None`: as it is).
    pub home: Option<&'a str>,
    pub now_ms: u64,
}

/// The key of a remote's row that has a pid: `remote:<host>:pid:<pid>`.
pub(crate) fn remote_pid_key(host: &str, pid: i32) -> String {
    format!("remote:{host}:pid:{pid}")
}

/// A row's key on a remote: [`remote_pid_key`]; without a pid, a
/// background session by its `id` (`remote:<host>:bg:<id>`), any other by
/// its `sessionId` (`remote:<host>:session:<sessionId>`), then by its `id`,
/// then by its place in the list (`remote:<host>:bg:#<index>`).
pub fn remote_row_key(host: &str, session: &ClaudeSession, index: usize) -> String {
    if let Some(pid) = session.pid {
        return remote_pid_key(host, pid);
    }
    let background = matches!(session.kind, Some(SessionKind::Background));
    match (&session.id, &session.session_id) {
        (Some(id), _) if background => format!("remote:{host}:bg:{id}"),
        (_, Some(sid)) => format!("remote:{host}:session:{sid}"),
        (Some(id), None) => format!("remote:{host}:bg:{id}"),
        (None, None) => format!("remote:{host}:bg:#{index}"),
    }
}

/// The rows of one remote (契約15 (s5)): a session whose pid is not in `ps`
/// has ended and is left out; its place is [`remote_place_of`] (no pid →
/// Background); no tty, no OSC 7501 (no message, no children); the state is
/// the agents list's alone. Sorted with `sort_rows`.
pub fn remote_rows(input: &RemoteRowsInput<'_>) -> Vec<AgentRow> {
    remote_rows_with_facts(input, &facts_from_ps(input.ps))
}

/// [`remote_rows`] with the facts of `input.ps` already made (the caller
/// walks the same parents again for the tmux names).
pub fn remote_rows_with_facts(input: &RemoteRowsInput<'_>, facts: &HashMap<i32, ProcessFacts>) -> Vec<AgentRow> {
    let alive: HashSet<i32> = input.ps.iter().map(|entry| entry.pid).collect();
    let mut rows = Vec::new();
    for (index, session) in input.sessions.iter().enumerate() {
        let place = match session.pid {
            Some(pid) if !alive.contains(&pid) => continue,
            Some(pid) => remote_place_of(pid, facts),
            None => Place::Background,
        };
        let origin = match place {
            Place::Tmux => Origin::Tmux { tty: None, session: None },
            Place::App { name } => Origin::App { name, tty: None },
            Place::Background => Origin::Background { tty: None },
            Place::Vellis { .. } | Place::Other => Origin::Other { tty: None },
        };
        let status = status_from_session(session, (input.completed_unread)(session));
        // Issue #1047: as it is on the disk (the JSON shows it sanitized).
        let cwd = session.cwd.as_deref().map(|cwd| match input.home {
            Some(home) => shorten_home(cwd, home),
            None => cwd.to_string(),
        });
        rows.push(AgentRow {
            key: remote_row_key(input.host, session, index),
            kind: "claude",
            origin,
            display: display(&status),
            status,
            name: display_name(session.name.as_deref(), session.cwd.as_deref()),
            cwd,
            session_id: row_session_id(session),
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
    sort_rows(&mut rows);
    rows
}

// ---------------------------------------------------------------------------
// The hosts (契約12: the IPC value is checked)
// ---------------------------------------------------------------------------

/// The list `agents_set_remote_hosts` takes, checked: each trimmed and a
/// host to connect to (`[user@]host[:port]`), else `Err` naming it; a repeat
/// is dropped (the first kept); more than `MAX_REMOTE_HOSTS` is an `Err`. The
/// order is kept.
pub fn normalize_remote_hosts(hosts: &[String]) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    for host in hosts {
        let host = host.trim();
        if !is_valid_host_target(host) {
            return Err(format!(
                "Not a host to connect to: \"{}\" (write [user@]host[:port], without spaces or wildcards)",
                crate::settings::clip_for_warning(&sanitize_untrusted_text(host))
            ));
        }
        if !out.iter().any(|h| h == host) {
            out.push(host.to_string());
        }
        if out.len() > MAX_REMOTE_HOSTS {
            return Err(format!("At most {MAX_REMOTE_HOSTS} machines can be added."));
        }
    }
    Ok(out)
}

/// What `agents_ssh_hosts` answers: the `Host` names of `~/.ssh/config`, the
/// hosts chosen in `settings.json`, and what was wrong with that key.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SshHostList {
    pub config_hosts: Vec<String>,
    pub selected: Vec<String>,
    pub warnings: Vec<String>,
}

/// `[user@]host[:port]` as the ssh layer's authority (`None` when it is not
/// a valid host).
pub(crate) fn authority_of_target(target: &str) -> Option<Authority> {
    if !is_valid_host_target(target) {
        return None;
    }
    let (user, rest) = match target.split_once('@') {
        Some((user, rest)) => (Some(user.to_string()), rest),
        None => (None, target),
    };
    let (host, port) = match rest.split_once(':') {
        Some((host, port)) => (host, Some(port.parse::<u16>().ok()?)),
        None => (rest, None),
    };
    Some(Authority { user, host: host.to_string(), port })
}

// ---------------------------------------------------------------------------
// The pollers (impure: one task per host, apart from This Mac's poller)
// ---------------------------------------------------------------------------

/// One host's task: told to stop, or woken to look again now.
struct HostPoller {
    stop: Arc<AtomicBool>,
    wake: Arc<tokio::sync::Notify>,
}

/// The tasks of the hosts in the setting, and the connections they share.
struct RemotePollers {
    hosts: Mutex<HashMap<String, HostPoller>>,
    #[cfg(feature = "provider-ssh")]
    pool: Arc<crate::fs::ssh::ExecPool>,
}

impl Default for RemotePollers {
    fn default() -> Self {
        Self {
            hosts: Mutex::default(),
            #[cfg(feature = "provider-ssh")]
            pool: shared_exec_pool(),
        }
    }
}

/// The one connection per host that the Agents window's pollers and the
/// Dashboard's remote tmux (要件98 契約12) share.
#[cfg(feature = "provider-ssh")]
pub fn shared_exec_pool() -> Arc<crate::fs::ssh::ExecPool> {
    static POOL: std::sync::OnceLock<Arc<crate::fs::ssh::ExecPool>> = std::sync::OnceLock::new();
    POOL.get_or_init(|| Arc::new(crate::fs::ssh::ExecPool::new())).clone()
}

impl RemotePollers {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, HostPoller>> {
        self.hosts.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// The hosts of `agents.remoteHosts` (read by `settings.rs`). Also the
/// hosts of the Usage window (requirements.md #104 追補a の A7).
pub(crate) fn configured_hosts() -> Vec<String> {
    let setting = match crate::settings::default_settings_path() {
        Some(path) => crate::settings::read_remote_hosts(&path),
        None => crate::settings::RemoteHostsSetting::default(),
    };
    for warning in &setting.warnings {
        tracing::warn!("{warning}");
    }
    setting.hosts
}

/// Start a task for each host of the setting (契約15 (s3)): each asks
/// `remote_poll_decision`, runs [`REMOTE_COMMAND`] over `ExecPool` within
/// `REMOTE_RUN_TIMEOUT`, and publishes what it read. Apart from This Mac's
/// poller, so no host ever delays it.
pub fn start_remote_pollers(app: tauri::AppHandle) {
    app.manage(RemotePollers::default());
    remote_hosts_changed(&app);
}

/// `settings.json` changed (saved inside Vellis, seen by the watcher, or
/// written by `agents_set_remote_hosts`): read the hosts again, start the new
/// ones as Connecting, stop and drop the ones taken away.
pub fn remote_hosts_changed(app: &tauri::AppHandle) {
    let Some(pollers) = app.try_state::<RemotePollers>() else {
        return;
    };
    let hosts = configured_hosts();
    if let Some(state) = app.try_state::<AgentsState>() {
        state.set_remote_hosts(&hosts);
    }
    {
        let mut tasks = pollers.lock();
        tasks.retain(|host, task| {
            let keep = hosts.contains(host);
            if !keep {
                task.stop.store(true, Ordering::SeqCst);
                task.wake.notify_one();
            }
            keep
        });
        for host in &hosts {
            if tasks.contains_key(host) {
                continue;
            }
            let task = HostPoller { stop: Arc::new(AtomicBool::new(false)), wake: Arc::new(tokio::sync::Notify::new()) };
            let (stop, wake) = (task.stop.clone(), task.wake.clone());
            #[cfg(feature = "provider-ssh")]
            let pool = pollers.pool.clone();
            let app = app.clone();
            let host_name = host.clone();
            tauri::async_runtime::spawn(async move {
                #[cfg(feature = "provider-ssh")]
                host_loop(app, host_name, stop, wake, pool).await;
                #[cfg(not(feature = "provider-ssh"))]
                host_loop(app, host_name, stop, wake).await;
            });
            tasks.insert(host.clone(), task);
        }
    }
    super::publish(app);
}

/// The Agents window was shown: every host looks again now (the interval
/// becomes 10 s).
pub fn wake_remote_pollers(app: &tauri::AppHandle) {
    if let Some(pollers) = app.try_state::<RemotePollers>() {
        for task in pollers.lock().values() {
            task.wake.notify_one();
        }
    }
}

fn agents_window_shown(app: &AppHandle) -> bool {
    app.get_window(AGENTS_WINDOW_LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false))
}

fn document_windows(app: &AppHandle) -> usize {
    app.windows()
        .keys()
        .filter(|label| crate::terminal::terminal_allowed(label))
        .count()
}

/// One host, until it is taken out of the setting. Each run is awaited before
/// the next is decided, so two never overlap on a host.
async fn host_loop(
    app: AppHandle,
    host: String,
    stop: Arc<AtomicBool>,
    wake: Arc<tokio::sync::Notify>,
    #[cfg(feature = "provider-ssh")] pool: Arc<crate::fs::ssh::ExecPool>,
) {
    loop {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let ctx = RemotePollContext {
            agents_window_shown: agents_window_shown(&app),
            document_windows: document_windows(&app),
            // The previous run of this host has been awaited above.
            in_flight: false,
        };
        let interval = match remote_poll_decision(&ctx) {
            PollDecision::Run { interval } => {
                #[cfg(feature = "provider-ssh")]
                let (result, home) = run_once(&pool, &host).await;
                #[cfg(not(feature = "provider-ssh"))]
                let (result, home): (Result<RemoteRead, RemoteFailure>, Option<String>) =
                    (Err(RemoteFailure::Unreachable("this build has no ssh".to_string())), None);
                if stop.load(Ordering::SeqCst) {
                    return;
                }
                if let Some(state) = app.try_state::<AgentsState>() {
                    state.apply_remote_result(&host, result);
                    // 要件125: the home of a run whose list could not be read.
                    state.apply_remote_home(&host, home);
                }
                super::publish(&app);
                interval
            }
            PollDecision::Wait { interval } => interval,
            PollDecision::Stop => REMOTE_POLL_INTERVAL_HIDDEN,
        };
        tokio::select! {
            _ = tokio::time::sleep(interval) => {}
            _ = wake.notified() => {}
        }
    }
}

/// One run of [`REMOTE_COMMAND`] on `host`, cut off after
/// `REMOTE_RUN_TIMEOUT` (opening the connection included) → `TimedOut`; and
/// the remote's home whenever the output's frame could be read.
/// After a good one, the subagents of its rows' sessions are asked for with
/// a second fixed command (requirements.md #122 contract 10); when that run
/// fails, the read stays good, without subagents.
#[cfg(feature = "provider-ssh")]
async fn run_once(
    pool: &crate::fs::ssh::ExecPool,
    host: &str,
) -> (Result<RemoteRead, RemoteFailure>, Option<String>) {
    let stdout = match run_fixed_command(pool, host, REMOTE_COMMAND).await {
        Ok(stdout) => stdout,
        Err(failure) => return (Err(failure), None),
    };
    let home = remote_output_home(&stdout);
    let mut read = parse_remote_output(&stdout);
    if let Ok(read) = &mut read {
        let session_ids = remote_subagent_session_ids(read);
        let session_ids: Vec<&str> = session_ids.iter().map(String::as_str).collect();
        if let Some(command) = remote_subagents_command(&session_ids) {
            let run = run_fixed_command(pool, host, &command).await;
            read.subagents = remote_subagents_of_run(run, &session_ids);
        }
    }
    (read, home)
}

/// One run of a fixed `command` on `host` over the shared connection, cut off
/// after `REMOTE_RUN_TIMEOUT` (opening the connection included) → `TimedOut`;
/// its standard output (over `REMOTE_OUTPUT_MAX_BYTES` → `Unreadable`). Also
/// runs 要件98's `REMOTE_TMUX_COMMAND`.
#[cfg(feature = "provider-ssh")]
pub async fn run_fixed_command(
    pool: &crate::fs::ssh::ExecPool,
    host: &str,
    command: &str,
) -> Result<String, RemoteFailure> {
    run_fixed_command_within(pool, host, command, REMOTE_RUN_TIMEOUT).await
}

/// [`run_fixed_command`] cut off after `limit` instead (the Usage window's
/// command of requirements.md #104 追補a の A7 takes longer).
#[cfg(feature = "provider-ssh")]
pub async fn run_fixed_command_within(
    pool: &crate::fs::ssh::ExecPool,
    host: &str,
    command: &str,
    limit: std::time::Duration,
) -> Result<String, RemoteFailure> {
    let Some(authority) = authority_of_target(host) else {
        return Err(RemoteFailure::Unreachable(format!("\"{host}\" is not a host to connect to.")));
    };
    // The pool's own limit ends the run; this one only backs it up.
    let backstop = limit + std::time::Duration::from_secs(1);
    let ran = tokio::time::timeout(backstop, pool.exec(&authority, command, limit)).await;
    let output = match ran {
        Err(_) => return Err(RemoteFailure::TimedOut),
        Ok(Err(e)) if crate::fs::ssh::is_exec_timeout(&e) => return Err(RemoteFailure::TimedOut),
        Ok(Err(e)) => return Err(remote_failure_of_fs_error(&e)),
        Ok(Ok(output)) => output,
    };
    if output.stdout.len() > REMOTE_OUTPUT_MAX_BYTES {
        return Err(RemoteFailure::Unreadable(format!(
            "The output is larger than {REMOTE_OUTPUT_MAX_BYTES} bytes."
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}
