//! The plan's limits as Claude Code's `/cost` prints them (requirements.md
//! #104 契約1 の 1a・契約3・契約4・追補a の A9).
//!
//! `claude -p /cost …` is run by the `usage_limits` command only
//! (`commands/usage.rs`, through [`super::claude_cli::run_cost_json`]); this
//! file reads its output ([`check_cost_json`], [`parse_cost_limits`]) and
//! decides when to run it again ([`CostState`]). It keeps no clock and no
//! timer of its own: the time is passed in. The result lives in memory only.

use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::claude_cli::{failure_message, AgentsFailure, CLAUDE_EXECUTABLE, COST_ARGS};
use super::usage::UsageState;

/// One run of `/cost` is ended after this long (契約3 の 2).
pub const COST_COMMAND_TIMEOUT: Duration = Duration::from_secs(20);
/// The Agents window was shown: run again only if the last run ended this
/// long ago (契約3 の 2 (1)).
pub const COST_MIN_AGE_ON_AGENTS_SHOWN: Duration = Duration::from_secs(5 * 60);
/// `Limits` was shown in the Usage window: run again only if the last run
/// ended this long ago (契約3 の 2 (2), as changed by 追補a (h)).
pub const COST_MIN_AGE_ON_LIMITS_SHOWN: Duration = Duration::from_secs(60);
/// A call that comes while a run is going waits for its end at most this
/// long. The running side may first look for `claude` (up to two
/// [`super::AGENTS_COMMAND_TIMEOUT`]s) and then run `/cost` (up to
/// [`COST_COMMAND_TIMEOUT`]), each followed by at most
/// [`super::claude_cli::PIPE_DRAIN_GRACE`] for its pipes, so the wait is the
/// limits of that whole run plus 5 seconds (more than the three graces): a
/// waiting call outlasts the run it waits for, and still ends.
pub const COST_WAIT_LIMIT: Duration = Duration::from_secs(
    COST_COMMAND_TIMEOUT.as_secs() + 2 * super::AGENTS_COMMAND_TIMEOUT.as_secs() + 5,
);
/// The start of every failure line but `claude` not found (契約3 の 6).
pub const LIMITS_UNREADABLE_MESSAGE: &str = "Could not read the plan limits.";

/// One limit line of `/cost`: `<name>: <NN>% used · resets <when>`.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CostLimit {
    /// As printed before `: ` (`Current week (all models)`).
    pub name: String,
    pub used_percentage: f64,
    /// As printed after `resets ` (`Dec 11 at 12am (Asia/Tokyo)`).
    pub resets: String,
}

/// One line as `<name>: <NN>% used · resets <when>`, the name starting with
/// `Current ` (no other wording is a limit). Zero or more other separators
/// may come between `used` and `resets` (`<NN>% used · day 5 of 7 · resets
/// <when>`, Issue #1051): they are skipped and not read, and `<when>` is the
/// text after the separator that starts with `resets `.
fn limit_of_line(line: &str) -> Option<CostLimit> {
    let line = line.trim();
    if !line.starts_with("Current ") {
        return None;
    }
    let (name, rest) = line.split_once(": ")?;
    let (number, rest) = rest.split_once("% used")?;
    let digits = number.strip_prefix('-').unwrap_or(number);
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, "0"));
    let all_digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !all_digits(whole) || !all_digits(fraction) {
        return None;
    }
    let resets = resets_of(rest)?;
    let used: f64 = number.parse().ok()?;
    if resets.is_empty() || !(used.is_finite() && (0.0..=100.0).contains(&used)) {
        return None;
    }
    Some(CostLimit { name: name.trim().to_string(), used_percentage: used, resets: resets.to_string() })
}

/// The words after `· resets ` in what follows `<NN>% used`, which must
/// start with a separator `·`; separators before the one that starts with
/// `resets ` are skipped (Issue #1051).
fn resets_of(mut rest: &str) -> Option<&str> {
    const SEPARATOR: char = '\u{00B7}';
    loop {
        let separator = rest.trim_start().strip_prefix(SEPARATOR)?.trim_start();
        if let Some(when) = separator.strip_prefix("resets").filter(|w| w.starts_with(char::is_whitespace)) {
            return Some(when.trim());
        }
        rest = &separator[separator.find(SEPARATOR)?..];
    }
}

/// The limit lines of `/cost`'s text, in the order printed (契約3 の 4).
/// Lines of another form (the breakdown, a changed wording) are not limits;
/// a percentage outside 0–100 is dropped.
pub fn parse_cost_limits(text: &str) -> Vec<CostLimit> {
    text.lines().filter_map(limit_of_line).collect()
}

/// Why a run of `/cost` gave nothing to show (契約3 の 3・6).
#[derive(Debug, PartialEq)]
pub enum CostFailure {
    /// `claude` was not found, timed out or exited with an error.
    Run(AgentsFailure),
    /// The output is not the JSON object agreed (the reason, in English).
    Unreadable(String),
    /// The JSON is not the result of `/cost`.
    NotCostResult,
    /// The run called a model (`num_turns` or `total_cost_usd` is not 0).
    ModelCalled,
}

/// Check the JSON `claude -p /cost --output-format json` printed and return
/// its `result` text (契約3 の 3): `type` = `result`, `local_command` =
/// `cost`, and `num_turns` and `total_cost_usd` both 0 (a field missing or
/// not a number cannot be confirmed as 0, so it is a failure too).
pub fn check_cost_json(stdout: &str) -> Result<String, CostFailure> {
    let value: Value = serde_json::from_str(stdout).map_err(|e| CostFailure::Unreadable(format!("not JSON: {e}")))?;
    let Value::Object(obj) = value else {
        return Err(CostFailure::Unreadable("expected a JSON object".to_string()));
    };
    if obj.get("type").and_then(Value::as_str) != Some("result")
        || obj.get("local_command").and_then(Value::as_str) != Some("cost")
    {
        return Err(CostFailure::NotCostResult);
    }
    let zero = |key: &str| -> Result<(), CostFailure> {
        match obj.get(key).and_then(Value::as_f64) {
            Some(n) if n == 0.0 => Ok(()),
            Some(_) => Err(CostFailure::ModelCalled),
            None => Err(CostFailure::Unreadable(format!("no number in `{key}`"))),
        }
    };
    zero("num_turns")?;
    zero("total_cost_usd")?;
    obj.get("result")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| CostFailure::Unreadable("no `result` text".to_string()))
}

/// Every control character taken out (tab and newline too): one line.
fn one_line(text: &str) -> String {
    text.chars().filter(|c| !c.is_control()).collect()
}

/// Control characters other than tab and newline taken out: the lines kept.
fn without_controls_but_layout(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() || *c == '\t' || *c == '\n').collect()
}

/// The English line shown for a failure (契約3 の 6・要件35). `claude` not
/// found says so as the agents list does (要件94 契約11, naming `searched`);
/// the others start with [`LIMITS_UNREADABLE_MESSAGE`].
pub fn cost_failure_message(failure: &CostFailure, searched: &str) -> String {
    let detail = match failure {
        CostFailure::Run(AgentsFailure::NotFound) => {
            return one_line(&failure_message(&AgentsFailure::NotFound, searched));
        }
        CostFailure::Run(AgentsFailure::TimedOut) => {
            format!("`{CLAUDE_EXECUTABLE} {}` timed out.", COST_ARGS.join(" "))
        }
        CostFailure::Run(AgentsFailure::Failed { exit_code, stderr_first_line }) => {
            let how = match exit_code {
                Some(code) => format!("(exit code {code})"),
                None => "(ended by a signal)".to_string(),
            };
            if stderr_first_line.is_empty() {
                how
            } else {
                format!("{how} {stderr_first_line}")
            }
        }
        CostFailure::Run(AgentsFailure::Unreadable(reason)) | CostFailure::Unreadable(reason) => reason.clone(),
        CostFailure::NotCostResult => "The output was not the result of /cost.".to_string(),
        CostFailure::ModelCalled => "The run called a model, so its output is not used.".to_string(),
    };
    one_line(&format!("{LIMITS_UNREADABLE_MESSAGE} {detail}"))
}

/// What asks for `/cost` (契約3 の 2, as changed by 追補a (h)). There is no
/// timer: time passing alone never runs it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CostTrigger {
    /// The Agents window was shown.
    AgentsShown,
    /// `Limits` was shown in the Usage window.
    LimitsShown,
    /// The person pressed Refresh.
    Refresh,
}

/// A failed run: its line and when it ended (Unix ms).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct CostFailureNote {
    pub message: String,
    pub at_ms: u64,
}

/// What `/cost` gave, as the windows see it.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct CostSnapshot {
    /// The limit lines of the last good run (kept when a later run fails).
    pub limits: Vec<CostLimit>,
    /// Its whole text, control characters other than tab and newline taken
    /// out.
    pub full_text: Option<String>,
    /// When the last good run ended (Unix ms).
    pub fetched_at_ms: Option<u64>,
    /// The last run failed (cleared by a good one).
    pub failure: Option<CostFailureNote>,
    /// A run is going.
    pub fetching: bool,
}

/// `/cost` for the whole app, in memory only (契約3 の 7): one result for
/// every window, never two runs at once.
#[derive(Debug, Default)]
pub struct CostState {
    shown: CostSnapshot,
    /// When the last run ended, good or failed: the age is counted from it,
    /// so failures in a row do not run again on every show.
    last_attempt_ms: Option<u64>,
}

impl CostState {
    /// Whether to run `/cost` now for `trigger`; when so, the run is marked
    /// as going (call [`CostState::finish`] when it ends). Never while a run
    /// is going or while the window that asks is hidden. Refresh always runs;
    /// a show runs only when the last run ended long enough ago.
    pub fn begin(&mut self, trigger: CostTrigger, window_visible: bool, now_ms: u64) -> bool {
        if !window_visible || self.shown.fetching {
            return false;
        }
        let min_age = match trigger {
            CostTrigger::Refresh => Duration::ZERO,
            CostTrigger::AgentsShown => COST_MIN_AGE_ON_AGENTS_SHOWN,
            CostTrigger::LimitsShown => COST_MIN_AGE_ON_LIMITS_SHOWN,
        };
        let old_enough = match self.last_attempt_ms {
            None => true,
            Some(ended) => u128::from(now_ms.saturating_sub(ended)) >= min_age.as_millis(),
        };
        if old_enough {
            self.shown.fetching = true;
        }
        old_enough
    }

    /// The run begun by [`CostState::begin`] ended: `Ok` = the checked
    /// `result` text, `Err` = the failure line. A failure keeps the previous
    /// limits, text and time, and marks them.
    pub fn finish(&mut self, outcome: Result<String, String>, now_ms: u64) {
        let shown = &mut self.shown;
        shown.fetching = false;
        self.last_attempt_ms = Some(now_ms);
        match outcome {
            Ok(text) => {
                let text = without_controls_but_layout(&text);
                shown.limits = parse_cost_limits(&text);
                shown.full_text = Some(text);
                shown.fetched_at_ms = Some(now_ms);
                shown.failure = None;
            }
            Err(message) => {
                shown.failure = Some(CostFailureNote { message, at_ms: now_ms });
            }
        }
    }

    pub fn snapshot(&self) -> CostSnapshot {
        self.shown.clone()
    }
}

/// The one [`CostState`] of the whole app and the signal that a run ended,
/// shared by the windows' commands. A window that asks while another
/// window's run is going waits for its end ([`Self::wait_while_fetching`])
/// rather than answering `fetching: true` that nobody would update (the
/// Usage window cannot `listen`).
#[derive(Debug, Default)]
pub struct SharedCostState {
    state: Mutex<CostState>,
    ended: Condvar,
}

impl SharedCostState {
    fn lock(&self) -> MutexGuard<'_, CostState> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// [`CostState::begin`].
    pub fn begin(&self, trigger: CostTrigger, window_visible: bool, now_ms: u64) -> bool {
        self.lock().begin(trigger, window_visible, now_ms)
    }

    /// [`CostState::finish`], then every waiting call is woken.
    pub fn finish(&self, outcome: Result<String, String>, now_ms: u64) {
        self.lock().finish(outcome, now_ms);
        self.ended.notify_all();
    }

    pub fn snapshot(&self) -> CostSnapshot {
        self.lock().snapshot()
    }

    /// While a run is going, waits (the lock let go) until it ends or
    /// `limit` has passed; then answers the state, locked. At once when no
    /// run is going. Past the limit the state is answered as it stands
    /// (`fetching: true`): the window looks again on its next call.
    pub fn wait_while_fetching(&self, limit: Duration) -> MutexGuard<'_, CostState> {
        match self.ended.wait_timeout_while(self.lock(), limit, |state| state.shown.fetching) {
            Ok((state, _)) => state,
            Err(poisoned) => poisoned.into_inner().0,
        }
    }
}

/// The relay's `seven_day` and when it came.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct RelayWeek {
    pub used_percentage: Option<f64>,
    /// Unix seconds.
    pub resets_at: Option<u64>,
    pub received_at_ms: u64,
}

/// What `usage_limits` answers: the raw sources of the bars (the bars, their
/// colours and the pace are drawn by the frontend). The five-hour window is
/// not returned (契約1 の 6・#987).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct UsageLimits {
    pub seven_day: Option<RelayWeek>,
    pub cost: CostSnapshot,
}

/// The relay's week and `/cost` as they stand.
pub fn limits_snapshot(usage: &UsageState, cost: &CostState) -> UsageLimits {
    let seven_day = match (&usage.seven_day, usage.seven_day_received_at_ms) {
        (Some(window), Some(received_at_ms)) => Some(RelayWeek {
            used_percentage: window.used_percentage,
            resets_at: window.resets_at,
            received_at_ms,
        }),
        _ => None,
    };
    UsageLimits { seven_day, cost: cost.snapshot() }
}
