//! The numbers of the session records on the remote machines (requirements.md
//! #104 追補a の A7・AC-104-14): one fixed command, run on each host of
//! `agents.remoteHosts` over the connection the Agents window already shares
//! (要件5・94), sums the same numbers [`super::usage_log`] reads on this Mac,
//! by hour or day and by provider and model, and prints them on lines of an
//! agreed form. Only the numbers and the session ids come back.
//!
//! - [`usage_remote_command`]: the four numbers of the period, then
//!   [`USAGE_REMOTE_BODY`] (the same text for every host; no host name, no
//!   setting, no path of this Mac in it)
//! - [`parse_usage_remote_output`]: the agreed lines, or nothing at all (one
//!   line of another form throws the whole output away)
//! - [`read_remotes`]: which hosts to read and when (kept in memory by host,
//!   period and the start of the period), several hosts at once, one run per
//!   host at a time
//!
//! What the body may use on the remote: sh, find, sort, grep, awk, head,
//! pgrep and tr (nothing is installed there). It reads the `*.jsonl` files of
//! the remote's own record folders and writes no file; a watchdog ends it
//! (and every process it started) after [`REMOTE_USAGE_WATCHDOG_SECS`].
//!
//! Known limits of the body (round 0, 2026-12-14): the JSON lines are read
//! as Claude Code and Codex write them (one line, no blanks after `:`) by
//! searching for keys, not by a JSON reader; model names and session ids
//! outside the agreed characters come back as `unknown` and `-`; only BSD awk
//! has been tried (the program keeps to POSIX awk).

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::remote::RemoteFailure;
use super::usage_log::{Provider, TokenCounts};
use super::usage_report::{buckets, period_start_ms, EnvironmentFilter, UsagePeriod, DAY_MS};
use super::REMOTE_OUTPUT_MAX_BYTES;

/// The first line of the body's own output (lines before it, such as a
/// greeting of the remote's shell, are dropped).
pub const REMOTE_USAGE_MARK_BEGIN: &str = "__VELLIS_USAGE_BEGIN__";
/// The last line of the body's own output.
pub const REMOTE_USAGE_MARK_END: &str = "__VELLIS_USAGE_END__";
/// `__VELLIS_USAGE_NO_TOOL__ <name>`: a tool the body needs is not on the
/// remote's PATH.
pub const REMOTE_USAGE_MARK_NO_TOOL: &str = "__VELLIS_USAGE_NO_TOOL__";
/// `__VELLIS_USAGE_TIMED_OUT__ <seconds>`: the watchdog ended the run.
pub const REMOTE_USAGE_MARK_TIMED_OUT: &str = "__VELLIS_USAGE_TIMED_OUT__";
/// The last line before [`REMOTE_USAGE_MARK_END`] when the body finished
/// (printed at the end of awk's END, or by sh when there is no HOME): without
/// it, a run whose awk failed would read as no records at all.
pub const REMOTE_USAGE_MARK_DONE: &str = "z";
/// The row and session lines between the marks are at most this many (the
/// done mark is not counted; the body cuts its output one line past it, so a
/// longer output is seen and thrown away).
pub const REMOTE_USAGE_MAX_LINES: usize = 16384;
/// One run on a host, opening the connection included, is cut off after this
/// long. Longer than the Agents window's runs (`REMOTE_RUN_TIMEOUT`): a month
/// of records can take half a minute to read on a busy machine.
pub const REMOTE_USAGE_RUN_TIMEOUT: Duration = Duration::from_secs(90);
/// The watchdog inside the body (the body writes the same digits:
/// `${VELLIS_USAGE_WATCHDOG_SECS:-80}`). Shorter than
/// [`REMOTE_USAGE_RUN_TIMEOUT`], so the run ends on the remote first.
pub const REMOTE_USAGE_WATCHDOG_SECS: u64 = 80;
/// The variable that shortens the watchdog (tests only: sshd does not pass
/// it, so a real run always takes the default).
pub const REMOTE_USAGE_WATCHDOG_ENV: &str = "VELLIS_USAGE_WATCHDOG_SECS";
/// A host's numbers younger than this are not read again by `fetch`.
pub const REMOTE_USAGE_FRESH_SECS: u64 = 300;
/// A host's failure younger than this is not tried again by `fetch`.
pub const REMOTE_USAGE_FAILED_FRESH_SECS: u64 = 60;

/// The largest number a line may carry (2^53 - 1: it reaches the window's
/// JavaScript unrounded).
const MAX_NUMBER: u64 = 9_007_199_254_740_991;
/// The tools the body checks first (the names a `NO_TOOL` line may carry).
const TOOLS: [&str; 7] = ["awk", "find", "grep", "sort", "head", "pgrep", "tr"];
/// Model names and session ids are at most this long.
const MAX_NAME_CHARS: usize = 100;
/// A failure line is at most this long.
const MAX_MESSAGE_CHARS: usize = 200;

/// The command run on every host. The first line of the command
/// ([`usage_remote_command`]) sets `vl_since` / `vl_bucket` / `vl_count` /
/// `vl_days`; this is the rest, the same for every host and every period.
/// Checked against this Mac's reader on 30 days of real records (round 0,
/// 2026-12-14): every line the same.
pub const USAGE_REMOTE_BODY: &str = r#"vl_wd="${VELLIS_USAGE_WATCHDOG_SECS:-80}"
vl_home="${HOME:-}"
LC_ALL=C; export LC_ALL
echo __VELLIS_USAGE_BEGIN__
for vl_tool in awk find grep sort head pgrep tr; do
  command -v "$vl_tool" >/dev/null 2>&1 || { printf '__VELLIS_USAGE_NO_TOOL__ %s\n' "$vl_tool"; echo __VELLIS_USAGE_END__; exit 0; }
done
if [ -z "$vl_home" ]; then
  echo z
  echo __VELLIS_USAGE_END__
  exit 0
fi
(
  {
    echo @@CLAUDE
    find -H "$vl_home/.claude/projects" -maxdepth 7 -type f -name '*.jsonl' -mtime -"$vl_days" 2>/dev/null | sort | while IFS= read -r vl_f; do
      grep -a -h -F '"usage"' "$vl_f" 2>/dev/null
    done
    echo @@CODEX
    find -H "$vl_home/.codex/sessions" -maxdepth 7 -type f -name '*.jsonl' -mtime -"$vl_days" 2>/dev/null | sort | while IFS= read -r vl_f; do
      echo @@FILE
      grep -a -h -E 'token_count|session_meta|turn_context' "$vl_f" 2>/dev/null
    done
  } | awk -v since="$vl_since" -v bucket="$vl_bucket" -v count="$vl_count" '# Aggregates the numbers of Claude Code / Codex session records. Input: marker lines
# (@@CLAUDE, @@CODEX, @@FILE) and the lines of the records that may carry numbers.
function strat(s, key,    i, rest, j) {
  i = index(s, key)
  if (i == 0) return ""
  rest = substr(s, i + length(key))
  j = index(rest, "\"")
  if (j == 0) return ""
  return substr(rest, 1, j - 1)
}
function laststrat(s, key,    i, rest, v) {
  v = ""
  while ((i = index(s, key)) > 0) {
    rest = substr(s, i + length(key))
    j = index(rest, "\"")
    if (j == 0) break
    v = substr(rest, 1, j - 1)
    s = rest
  }
  return v
}
# the number after key: 0 when not found or null; -2 when not a plain number
function numat(s, key,    i, rest, d) {
  i = index(s, key)
  if (i == 0) return 0
  rest = substr(s, i + length(key))
  if (substr(rest, 1, 4) == "null") return 0
  if (match(rest, /^[0-9]+/) == 0) return -2
  d = substr(rest, 1, RLENGTH)
  c = substr(rest, RLENGTH + 1, 1)
  if (c != "," && c != "}") return -2
  if (RLENGTH > 15) return -2
  return d + 0
}
function epoch_ms(t,    y, mo, d, h, mi, s, ms, days, era, yoe, doy, doe, rest, off, sign, oh, om) {
  if (length(t) < 20) return -1
  if (substr(t, 5, 1) != "-" || substr(t, 8, 1) != "-" || substr(t, 11, 1) != "T" || substr(t, 14, 1) != ":" || substr(t, 17, 1) != ":") return -1
  y = substr(t, 1, 4) + 0; mo = substr(t, 6, 2) + 0; d = substr(t, 9, 2) + 0
  h = substr(t, 12, 2) + 0; mi = substr(t, 15, 2) + 0; s = substr(t, 18, 2) + 0
  rest = substr(t, 20)
  ms = 0
  if (substr(rest, 1, 1) == ".") {
    match(substr(rest, 2), /^[0-9]+/)
    if (RLENGTH < 1) return -1
    ms = substr(substr(rest, 2), 1, 3)
    while (length(ms) < 3) ms = ms "0"
    ms = ms + 0
    rest = substr(rest, 2 + RLENGTH)
  }
  off = 0
  if (rest == "Z") off = 0
  else if (length(rest) == 6 && (substr(rest, 1, 1) == "+" || substr(rest, 1, 1) == "-") && substr(rest, 4, 1) == ":") {
    sign = substr(rest, 1, 1) == "-" ? -1 : 1
    off = sign * (substr(rest, 2, 2) * 3600 + substr(rest, 5, 2) * 60)
  } else return -1
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 60) return -1
  y -= (mo <= 2)
  era = int(y / 400)
  yoe = y - era * 400
  doy = int((153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5) + d - 1
  doe = yoe * 365 + int(yoe / 4) - int(yoe / 100) + doy
  days = era * 146097 + doe - 719468
  return ((days * 86400 + h * 3600 + mi * 60 + s - off) * 1000) + ms
}
function cleanmodel(m,    t) {
  if (m == "" || length(m) > 100) return "unknown"
  t = m
  gsub(/[-A-Za-z0-9._:\/@+<>]/, "", t)
  gsub(/[][]/, "", t)
  if (t != "") return "unknown"
  return m
}
function cleansession(m,    t) {
  if (m == "") return "-"
  if (length(m) > 100) return "-"
  t = m
  gsub(/[-A-Za-z0-9_.:]/, "", t)
  if (t != "") return "-"
  return m
}
function emit(prov, sess, model, ms, inp, cw5, cw1, cr, out,    b, k) {
  if (ms < since || ms >= since + count * bucket) return
  b = int((ms - since) / bucket)
  k = b " " prov " " cleanmodel(model)
  if (!(k in seen_k)) { seen_k[k] = 1; keys[++nk] = k }
  A_in[k] += inp; A_cw5[k] += cw5; A_cw1[k] += cw1; A_cr[k] += cr; A_out[k] += out
  sk = prov " " cleansession(sess)
  if (!(sk in seen_s)) { seen_s[sk] = 1; sess_keys[++ns] = sk }
}
BEGIN { mode = "" }
$0 == "@@CLAUDE" { mode = "c"; next }
$0 == "@@CODEX" { mode = "x"; next }
$0 == "@@FILE" { cx_session = ""; cx_model = ""; cx_last = ""; next }
mode == "c" {
  line = $0
  if (index(line, "\"toolUseResult\":") > 0) next
  # the last usage object
  pos = 0; rest = line
  while ((i = index(rest, "\"usage\":{")) > 0) { pos += i + 8; rest = substr(rest, i + 9) }
  if (pos == 0) next
  u = substr(line, pos + 1)
  m = index(line, "\"message\":{")
  if (m == 0 || m > pos) next
  # a message nested in data (a progress line) is not counted: data comes before it
  dpos = index(line, "\"data\":{")
  if (dpos > 0 && dpos < m) next
  msg = substr(line, m + 11)
  model = strat(msg, "\"model\":\"")
  if (model == "") model = "unknown"
  mid = strat(msg, "\"id\":\"")
  rid = laststrat(line, "\"requestId\":\"")
  inp = numat(u, "\"input_tokens\":"); cwt = numat(u, "\"cache_creation_input_tokens\":")
  cr = numat(u, "\"cache_read_input_tokens\":"); out = numat(u, "\"output_tokens\":")
  if (inp < 0 || cwt < 0 || cr < 0 || out < 0) next
  c5 = -1; c1 = -1
  if (index(u, "\"cache_creation\":{") > 0) {
    cc = substr(u, index(u, "\"cache_creation\":{") + 18)
    c5 = numat(cc, "\"ephemeral_5m_input_tokens\":"); c1 = numat(cc, "\"ephemeral_1h_input_tokens\":")
    if (c5 < 0 || c1 < 0) next
  }
  if (c5 < 0) { cw5 = cwt; cw1 = 0 }
  else if (c5 + c1 >= cwt) { cw5 = c5; cw1 = c1 }
  else { cw5 = cwt - c1; cw1 = c1 }
  if (model == "<synthetic>" || inp + cw5 + cw1 + cr + out == 0) next
  ts = laststrat(line, "\"timestamp\":\"")
  ms = epoch_ms(ts)
  if (ms < 0) next
  if (mid != "") {
    dk = mid SUBSEP rid
    if (dk in dup) next
    dup[dk] = 1
  }
  emit("claude", laststrat(line, "\"sessionId\":\""), model, ms, inp, cw5, cw1, cr, out)
  next
}
mode == "x" {
  line = $0
  t = strat(line, "\"type\":\"")
  p = index(line, "\"payload\":{")
  if (p == 0) next
  pay = substr(line, p + 11)
  if (t == "session_meta") { v = strat(pay, "\"id\":\""); if (v != "") cx_session = v; next }
  if (t == "turn_context") { v = strat(pay, "\"model\":\""); if (v != "") cx_model = v; next }
  if (t != "event_msg" || index(line, "token_count") == 0) next
  if (strat(pay, "\"type\":\"") != "token_count") next
  ii = index(pay, "\"info\":{")
  if (ii == 0) next
  info = substr(pay, ii + 8)
  ti = index(info, "\"total_token_usage\":{")
  if (ti > 0) {
    tt = substr(info, ti + 21); tt = substr(tt, 1, index(tt, "}") - 1)
    sig = numat(tt ",", "\"input_tokens\":") "," numat(tt ",", "\"cached_input_tokens\":") "," numat(tt ",", "\"cache_write_input_tokens\":") "," numat(tt ",", "\"output_tokens\":")
    if (sig == cx_last) next
    cx_last = sig
  }
  li = index(info, "\"last_token_usage\":{")
  if (li == 0) next
  ll = substr(info, li + 20); ll = substr(ll, 1, index(ll, "}") - 1) ","
  inp = numat(ll, "\"input_tokens\":"); cch = numat(ll, "\"cached_input_tokens\":")
  wr = numat(ll, "\"cache_write_input_tokens\":"); out = numat(ll, "\"output_tokens\":")
  if (inp < 0 || cch < 0 || wr < 0 || out < 0) next
  inp = inp - cch - wr; if (inp < 0) inp = 0
  if (inp + wr + cch + out == 0) next
  ms = epoch_ms(strat(line, "\"timestamp\":\""))
  if (ms < 0) next
  emit("codex", cx_session, cx_model, ms, inp, wr, 0, cch, out)
  next
}
END {
  for (i = 1; i <= nk; i++) { k = keys[i]; printf "b %s %.0f %.0f %.0f %.0f %.0f\n", k, A_in[k], A_cw5[k], A_cw1[k], A_cr[k], A_out[k] }
  for (i = 1; i <= ns; i++) printf "s %s\n", sess_keys[i]
  print "z"
}
' | head -n 16385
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
[ "$?" != 0 ] || printf '__VELLIS_USAGE_TIMED_OUT__ %s\n' "$vl_wd"
echo __VELLIS_USAGE_END__
"#;

/// What one run asks for: the windows `[since_ms + i × bucket_ms, …)` for
/// `i < count`, and the records changed in the last `days` days.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RemoteUsageSpec {
    pub since_ms: u64,
    pub bucket_ms: u64,
    pub count: u64,
    pub days: u64,
}

impl RemoteUsageSpec {
    /// The period's windows (hours for `24h`, days else, cut as the Usage
    /// window cuts them) and the days to look back for changed records (the
    /// period's days and two more).
    pub fn for_period(period: UsagePeriod, now_ms: u64, utc_offset_secs: i32) -> RemoteUsageSpec {
        let (_, len, count) = buckets(period);
        // Every period is whole days (`24h` is one).
        let days = (len * count / DAY_MS) as u64;
        RemoteUsageSpec {
            since_ms: period_start_ms(period, now_ms, utc_offset_secs),
            bucket_ms: len as u64,
            count: count as u64,
            days: days + 2,
        }
    }
}

/// The command for `spec`: its four numbers on the first line, then
/// [`USAGE_REMOTE_BODY`]. Nothing else changes from one host or period to
/// another.
pub fn usage_remote_command(spec: &RemoteUsageSpec) -> String {
    format!(
        "vl_since={}; vl_bucket={}; vl_count={}; vl_days={}\n{}",
        spec.since_ms, spec.bucket_ms, spec.count, spec.days, USAGE_REMOTE_BODY
    )
}

/// One window's tokens of one model.
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteUsageRow {
    /// The window: `spec.since_ms + index × spec.bucket_ms`.
    pub index: u64,
    pub provider: Provider,
    pub model: String,
    pub tokens: TokenCounts,
}

/// What a host's output says, in its order.
#[derive(Clone, Debug, PartialEq)]
pub struct RemoteUsage {
    /// The spec the command was run with.
    pub spec: RemoteUsageSpec,
    pub rows: Vec<RemoteUsageRow>,
    /// The sessions with a numbered line in the windows.
    pub sessions: Vec<(Provider, String)>,
}

/// Why a host gave no numbers.
#[derive(Clone, Debug, PartialEq)]
pub enum RemoteUsageFailure {
    /// The connection or the run failed (要件94's kinds; the cut-off after
    /// [`REMOTE_USAGE_RUN_TIMEOUT`] is `TimedOut`).
    Run(RemoteFailure),
    /// A tool the body needs is missing on the host.
    NoTool(String),
    /// The body's watchdog ended the run.
    TimedOut,
    /// The output is not of the agreed form (the reason never repeats it).
    Unreadable(String),
}

/// One line between the marks.
enum Line {
    Row(RemoteUsageRow),
    Session(Provider, String),
    NoTool(String),
    TimedOut,
    Done,
}

fn provider_of(word: &str) -> Option<Provider> {
    match word {
        "claude" => Some(Provider::Claude),
        "codex" => Some(Provider::Codex),
        _ => None,
    }
}

/// Decimal digits only, at most [`MAX_NUMBER`].
fn number_of(word: &str) -> Option<u64> {
    if word.is_empty() || word.len() > 16 || !word.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    word.parse::<u64>().ok().filter(|n| *n <= MAX_NUMBER)
}

fn name_of(word: &str, allowed: &[u8]) -> Option<String> {
    let fits = !word.is_empty()
        && word.len() <= MAX_NAME_CHARS
        && word.bytes().all(|b| b.is_ascii_alphanumeric() || allowed.contains(&b));
    fits.then(|| word.to_string())
}

/// A model name: `-A-Za-z0-9._:/@+<>[]`, 1 to 100 characters.
fn model_of(word: &str) -> Option<String> {
    name_of(word, b"-._:/@+<>[]")
}

/// A session id: `-A-Za-z0-9_.:`, 1 to 100 characters.
fn session_of(word: &str) -> Option<String> {
    name_of(word, b"-_.:")
}

/// One line read whole (no trimming: a blank or a tab more is another form).
fn read_line(line: &str, spec: &RemoteUsageSpec) -> Option<Line> {
    if line == REMOTE_USAGE_MARK_DONE {
        return Some(Line::Done);
    }
    if let Some(rest) = line.strip_prefix(REMOTE_USAGE_MARK_NO_TOOL) {
        let name = rest.strip_prefix(' ')?;
        return TOOLS.contains(&name).then(|| Line::NoTool(name.to_string()));
    }
    if let Some(rest) = line.strip_prefix(REMOTE_USAGE_MARK_TIMED_OUT) {
        return number_of(rest.strip_prefix(' ')?).map(|_| Line::TimedOut);
    }
    let fields: Vec<&str> = line.split(' ').collect();
    match fields.as_slice() {
        ["b", index, provider, model, input, write_5m, write_1h, read, output] => {
            let index = number_of(index).filter(|i| *i < spec.count)?;
            Some(Line::Row(RemoteUsageRow {
                index,
                provider: provider_of(provider)?,
                model: model_of(model)?,
                tokens: TokenCounts {
                    input: number_of(input)?,
                    cache_write_5m: number_of(write_5m)?,
                    cache_write_1h: number_of(write_1h)?,
                    cache_read: number_of(read)?,
                    output: number_of(output)?,
                },
            }))
        }
        ["s", provider, session] => Some(Line::Session(provider_of(provider)?, session_of(session)?)),
        _ => None,
    }
}

fn unreadable(reason: impl Into<String>) -> RemoteUsageFailure {
    RemoteUsageFailure::Unreadable(reason.into())
}

/// Read a host's standard output. The lines before [`REMOTE_USAGE_MARK_BEGIN`]
/// and after [`REMOTE_USAGE_MARK_END`] are dropped; between them every line
/// must be a row (`b <idx> <provider> <model> <5 numbers>`), a session
/// (`s <provider> <id>`), a `NO_TOOL` / `TIMED_OUT` mark or the done mark
/// [`REMOTE_USAGE_MARK_DONE`]. A line of any other form, a key twice, a mark
/// missing, the done mark not once and last, more than
/// [`REMOTE_USAGE_MAX_LINES`] row and session lines or
/// [`REMOTE_OUTPUT_MAX_BYTES`] bytes → `Unreadable`, and nothing of the
/// output is used. A `TIMED_OUT` mark → `TimedOut` and a `NO_TOOL` mark →
/// `NoTool`, with or without the done mark (what came before them is not
/// used either).
pub fn parse_usage_remote_output(stdout: &str, spec: &RemoteUsageSpec) -> Result<RemoteUsage, RemoteUsageFailure> {
    if stdout.len() > REMOTE_OUTPUT_MAX_BYTES {
        return Err(unreadable(format!("The output is larger than {REMOTE_OUTPUT_MAX_BYTES} bytes.")));
    }
    let too_many = || unreadable(format!("The output has more than {REMOTE_USAGE_MAX_LINES} lines."));
    let mut lines = stdout.split('\n');
    if !lines.by_ref().any(|line| line == REMOTE_USAGE_MARK_BEGIN) {
        return Err(unreadable("The start mark is missing."));
    }
    let mut body: Vec<&str> = Vec::new();
    let mut ended = false;
    for line in lines {
        if line == REMOTE_USAGE_MARK_END {
            ended = true;
            break;
        }
        // One line more than the limit may be the done mark.
        if body.len() > REMOTE_USAGE_MAX_LINES {
            return Err(too_many());
        }
        body.push(line);
    }
    if !ended {
        return Err(unreadable("The end mark is missing."));
    }

    let mut usage = RemoteUsage { spec: *spec, rows: Vec::new(), sessions: Vec::new() };
    let mut row_keys: HashSet<(u64, Provider, String)> = HashSet::new();
    let mut session_keys: HashSet<(Provider, String)> = HashSet::new();
    let mut no_tool: Option<String> = None;
    let mut timed_out = false;
    let mut done_marks = 0usize;
    let mut counted = 0usize;
    let mut bad_line: Option<usize> = None;
    for (i, line) in body.iter().enumerate() {
        let fits = match read_line(line, spec) {
            Some(Line::Row(row)) => {
                let fresh = row_keys.insert((row.index, row.provider, row.model.clone()));
                usage.rows.push(row);
                counted += 1;
                fresh
            }
            Some(Line::Session(provider, id)) => {
                let fresh = session_keys.insert((provider, id.clone()));
                usage.sessions.push((provider, id));
                counted += 1;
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
        return Err(RemoteUsageFailure::TimedOut);
    }
    if let Some(n) = bad_line {
        return Err(unreadable(format!("Line {n} of the output is not of the agreed form.")));
    }
    if let Some(name) = no_tool {
        return Err(RemoteUsageFailure::NoTool(name));
    }
    // Told before the done mark: the body's `head -n 16385` cuts the done
    // mark off an output with too many lines.
    if counted > REMOTE_USAGE_MAX_LINES {
        return Err(too_many());
    }
    if done_marks != 1 || body.last() != Some(&REMOTE_USAGE_MARK_DONE) {
        return Err(unreadable("The run did not finish (the done mark is missing or out of place)."));
    }
    Ok(usage)
}

/// `text` as printable ASCII (anything else becomes `?`), at most `max`
/// characters.
fn ascii(text: &str, max: usize) -> String {
    text.chars().take(max).map(|c| if c.is_ascii_graphic() || c == ' ' { c } else { '?' }).collect()
}

/// The line under the total for a host that gave no numbers:
/// `Could not read <host>: …` (ASCII, one line, at most 200 characters).
pub fn usage_remote_failure_message(host: &str, failure: &RemoteUsageFailure) -> String {
    let why = match failure {
        RemoteUsageFailure::Run(RemoteFailure::ConnectTimedOut) => "Connection timed out.".to_string(),
        RemoteUsageFailure::Run(RemoteFailure::AuthFailed) => "Authentication failed. Add your key to ssh-agent.".to_string(),
        RemoteUsageFailure::Run(RemoteFailure::HostKeyFailed) => "Host key verification failed.".to_string(),
        RemoteUsageFailure::Run(RemoteFailure::Unreachable(detail)) => {
            format!("Could not connect. {}", ascii(detail.lines().next().unwrap_or(""), MAX_MESSAGE_CHARS)).trim_end().to_string()
        }
        RemoteUsageFailure::Run(RemoteFailure::TimedOut) => {
            format!("Timed out after {} s.", REMOTE_USAGE_RUN_TIMEOUT.as_secs())
        }
        RemoteUsageFailure::Run(RemoteFailure::Unreadable(_)) => "The output could not be read.".to_string(),
        RemoteUsageFailure::Run(_) => "The command failed.".to_string(),
        RemoteUsageFailure::NoTool(name) => format!("{} is not on its PATH.", ascii(name, 20)),
        RemoteUsageFailure::TimedOut => {
            format!("Timed out after {REMOTE_USAGE_WATCHDOG_SECS} s of reading the records.")
        }
        RemoteUsageFailure::Unreadable(reason) => {
            format!("The output could not be read. {}", ascii(reason, MAX_MESSAGE_CHARS)).trim_end().to_string()
        }
    };
    let line = format!("Could not read {}: {why}", ascii(host, 80));
    line.chars().take(MAX_MESSAGE_CHARS).collect()
}

/// The `remote` argument of `usage_report`: what to do about the hosts.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RemoteMode {
    /// Answer what is kept; run nothing.
    #[default]
    Cached,
    /// Run on the hosts with nothing kept or something old kept.
    Fetch,
    /// Run on every host chosen.
    Refresh,
}

/// A host's place in the report.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RemoteState {
    /// Its numbers are in the totals.
    Ok,
    /// Not read yet (nothing kept for this period).
    Pending,
    /// It gave no numbers (`message` says why).
    Failed,
    /// Not chosen (This Mac only, or another host).
    Skipped,
}

/// One host of the setting, as the report lists it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RemoteStatus {
    pub host: String,
    pub state: RemoteState,
    pub message: Option<String>,
    /// When the numbers (or the failure) kept were asked for.
    pub fetched_at_ms: Option<u64>,
}

/// One host's status and, when `ok`, its numbers.
#[derive(Clone, Debug, PartialEq)]
pub struct HostUsage {
    pub status: RemoteStatus,
    pub usage: Option<RemoteUsage>,
}

/// What one host gave for one period.
struct Kept {
    result: Result<RemoteUsage, String>,
    fetched_at_ms: u64,
    /// Tells a result from the one it replaced (a run that waited for
    /// another run of its host uses that run's result).
    serial: u64,
}

/// Kept by host, period and the start of the period (`since_ms`): when the
/// period starts at another time (a new hour for `24h`, a new day else, or
/// another UTC offset), what was read for the other start is not used. A
/// host and period keep one start at a time: the last run to end.
type KeptKey = (String, UsagePeriod, u64);

/// The hosts' numbers in memory (never written), by host, period and the
/// start of the period.
#[derive(Default)]
pub struct RemoteUsageCache {
    kept: HashMap<KeptKey, Kept>,
    /// Held while a host runs, so one host never runs twice at once.
    running: HashMap<String, Arc<Mutex<()>>>,
    serial: u64,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Whether `fetch` runs again for a kept result: when it was fetched after
/// `now_ms` (the clock went back), or 5 minutes or more ago (60 seconds for
/// a failure).
fn stale(kept: &Kept, now_ms: u64) -> bool {
    if kept.fetched_at_ms > now_ms {
        return true;
    }
    let fresh_secs = if kept.result.is_ok() { REMOTE_USAGE_FRESH_SECS } else { REMOTE_USAGE_FAILED_FRESH_SECS };
    now_ms - kept.fetched_at_ms >= fresh_secs * 1000
}

/// One run on `host`, after any other run of it has ended. When another run
/// ended while this one waited (`seen` is no longer what is kept), its result
/// is used instead. Else the result goes in as it ends, fetched at `now_ms`,
/// without comparing it with what is kept: it replaces everything the same
/// host and period keep, whatever the start (the last run to end wins).
#[allow(clippy::too_many_arguments)]
fn run_host<R>(
    cache: &Mutex<RemoteUsageCache>,
    host: &str,
    period: UsagePeriod,
    seen: Option<u64>,
    spec: &RemoteUsageSpec,
    command: &str,
    now_ms: u64,
    run: &R,
) where
    R: Fn(&str, &str) -> Result<String, RemoteFailure> + Sync,
{
    let gate = lock(cache).running.entry(host.to_string()).or_default().clone();
    let _running = lock(&gate);
    let key = (host.to_string(), period, spec.since_ms);
    if lock(cache).kept.get(&key).map(|k| k.serial) != seen {
        return;
    }
    let result = run(host, command)
        .map_err(RemoteUsageFailure::Run)
        .and_then(|stdout| parse_usage_remote_output(&stdout, spec))
        .map_err(|failure| usage_remote_failure_message(host, &failure));
    let mut cache = lock(cache);
    cache.serial += 1;
    let serial = cache.serial;
    cache.kept.retain(|(h, p, _), _| !(h == host && *p == period));
    cache.kept.insert(key, Kept { result, fetched_at_ms: now_ms, serial });
}

/// The hosts of `configured` (in its order) for the Usage window:
/// `environment` chooses them (`local` → none, `ssh:<host>` → that one; a
/// host not in `configured` is refused and nothing runs), `mode` says
/// whether to run the command on them ([`RemoteMode`]). The runs go at once
/// on threads of their own (`run` may wait there), with the command of
/// `period` at `now_ms`; their results are kept by host and period, and
/// what is kept for hosts no longer configured is dropped.
#[allow(clippy::too_many_arguments)]
pub fn read_remotes<R>(
    cache: &Mutex<RemoteUsageCache>,
    configured: &[String],
    environment: &EnvironmentFilter,
    period: UsagePeriod,
    mode: RemoteMode,
    now_ms: u64,
    utc_offset_secs: i32,
    run: R,
) -> Result<Vec<HostUsage>, String>
where
    R: Fn(&str, &str) -> Result<String, RemoteFailure> + Sync,
{
    if let EnvironmentFilter::Ssh(host) = environment {
        if !configured.contains(host) {
            return Err(format!("{} is not one of the remote machines.", ascii(host, 80)));
        }
    }
    let chosen = |host: &str| environment.includes_host(host);
    let spec = RemoteUsageSpec::for_period(period, now_ms, utc_offset_secs);
    let key = |host: &str| (host.to_string(), period, spec.since_ms);

    let mut to_run: Vec<(&str, Option<u64>)> = Vec::new();
    {
        let mut cache = lock(cache);
        cache.kept.retain(|(host, _, _), _| configured.contains(host));
        cache.running.retain(|host, _| configured.contains(host));
        for host in configured {
            if !chosen(host) || to_run.iter().any(|(h, _)| h == host) {
                continue;
            }
            let kept = cache.kept.get(&key(host));
            let run_now = match mode {
                RemoteMode::Cached => false,
                RemoteMode::Fetch => kept.is_none_or(|k| stale(k, now_ms)),
                RemoteMode::Refresh => true,
            };
            if run_now {
                to_run.push((host.as_str(), kept.map(|k| k.serial)));
            }
        }
    }

    if !to_run.is_empty() {
        let command = usage_remote_command(&spec);
        let (spec, command, run) = (&spec, command.as_str(), &run);
        std::thread::scope(|scope| {
            for (host, seen) in &to_run {
                scope.spawn(move || run_host(cache, host, period, *seen, spec, command, now_ms, run));
            }
        });
    }

    let cache = lock(cache);
    Ok(configured
        .iter()
        .map(|host| {
            let status = |state, message, fetched_at_ms| RemoteStatus { host: host.clone(), state, message, fetched_at_ms };
            if !chosen(host) {
                return HostUsage { status: status(RemoteState::Skipped, None, None), usage: None };
            }
            match cache.kept.get(&key(host)) {
                None => HostUsage { status: status(RemoteState::Pending, None, None), usage: None },
                Some(Kept { result: Ok(usage), fetched_at_ms, .. }) => {
                    HostUsage { status: status(RemoteState::Ok, None, Some(*fetched_at_ms)), usage: Some(usage.clone()) }
                }
                Some(Kept { result: Err(message), fetched_at_ms, .. }) => HostUsage {
                    status: status(RemoteState::Failed, Some(message.clone()), Some(*fetched_at_ms)),
                    usage: None,
                },
            }
        })
        .collect())
}
