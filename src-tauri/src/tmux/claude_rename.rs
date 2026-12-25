//! requirements.md #113 契約3・5 / #116 契約4〜6: after Rename Session…
//! renamed a tmux session, give the Claude Code in its panes the new name too
//! (`/rename <name>`, the only official way, 周回0) — once, and only where it
//! cannot get in the user's way.
//!
//! A pane gets the line only when all of these hold:
//! 1. a Claude Code of `claude agents --json` is tied to the pane by its pid
//!    (the pane's own process, or one of its descendants);
//! 2. it is idle and waits for nothing (`status` idle, no `waitingFor`);
//! 3. its input is empty on the screen (the box between the last two rules —
//!    lines that start with `─` at column 0 — starts with `❯` and holds
//!    nothing but white space and faint text — the example a fresh Claude
//!    Code shows, #1071): a draft would be sent along with the line as one
//!    prompt;
//! 5. the pane is not in copy-mode (判断 16): keys would be read as copy-mode
//!    commands, and the screen read is the one under it;
//! 6. Claude Code's process group is the foreground one of the pane's
//!    terminal (判断 19): after Control + Z the shell would run the line;
//! 7. the pane's window does not have synchronize-panes on (判断 30): tmux
//!    would type the line into the window's other panes too, which passed
//!    none of the above.
//!
//! (#113's condition 4 — the name is still the one Vellis gave — is gone with
//! #116 契約4: a Claude Code started by hand, or renamed by the user, takes
//! the new name as well.)
//!
//! When any is missing nothing is typed into that pane: the tmux name alone
//! changes, and the pane is reported as held with the reason
//! ([`ClaudeRenameHoldReason`]; #116 契約6). Nothing is tried again later,
//! and the input is never cleared. Codex is not in the list and is left alone
//! (契約4), neither typed into nor held.
//!
//! requirements.md #113 契約8: a session of an SSH machine is followed under
//! the same conditions ([`follow_remote_claude_rename`]), judged here from
//! what fixed commands read there; why a pane was held is not told.

use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::agents::claude_cli::{ClaudeSession, SessionStatus};
use crate::agents::process::holds_foreground_of;
use crate::agents::remote::{parse_remote_output, RemoteFailure, REMOTE_COMMAND};
use crate::agents::table::pane_up_the_parents;

use super::remote::{parse_remote_look, remote_line_typed, remote_look_command, remote_type_line_command};
use super::{parse_pane_pids, send_line_args, strings, tmux_literal_arg, unescape_tmux_name, TmuxClient, PANE_PIDS_FORMAT};

/// The input's mark at the start of Claude Code's prompt line.
const PROMPT_MARK: char = '\u{276f}';

/// The character Claude Code draws the rules around its input box with.
const RULE: char = '\u{2500}';

/// What [`follow_claude_rename`] looks at besides tmux.
pub struct ClaudeRenameInput<'a> {
    /// `claude agents --json`, read around the rename.
    pub sessions: &'a [ClaudeSession],
    /// A process's parent (`None` when it cannot be told).
    pub parent_of: &'a dyn Fn(i32) -> Option<i32>,
}

/// requirements.md #116 契約6: why a pane tied to a Claude Code got nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ClaudeRenameHoldReason {
    /// 条件2: it works, or waits for something (`busy`・`waiting`・`waitingFor`).
    Busy,
    /// 条件3: the input holds a draft.
    Draft,
    /// What could not be told: a status not known, copy-mode, not in the
    /// foreground, synchronize-panes, a pane or screen that could not be
    /// read, no input on the screen, or typing that failed.
    Unconfirmed,
}

/// One pane held, and why.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ClaudeRenameHeld {
    pub pane: String,
    pub reason: ClaudeRenameHoldReason,
}

/// What a follow did: the panes typed into and the panes held. A pane tied to
/// a Claude Code is in exactly one of the two; other panes in neither. The
/// payload of `TMUX_CLAUDE_RENAME_HELD_EVENT` (`TmuxClaudeRenameHeld` in TS).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct ClaudeRenameReport {
    pub from: String,
    pub to: String,
    pub typed: Vec<String>,
    pub held: Vec<ClaudeRenameHeld>,
}

/// The line typed into Claude Code: `/rename <name>`, nothing else.
pub fn rename_line(name: &str) -> String {
    format!("/rename {name}")
}

/// 条件3: whether the input of the screen `screen` (`capture-pane -e -p`:
/// with its escape sequences) is empty (#1071 判断 5・6).
///
/// The input box is the lines between the last two rule lines of the screen
/// (a rule line: its character at column 0 is `─`, and so is its last
/// character other than white space; a name may stand between them. A line
/// indented by white space is not a rule: the lines of a draft are, 判断 8).
/// It is empty when its first line
/// starts with `❯` and holds after the mark nothing but white space and faint
/// text (SGR 2: the example a fresh Claude Code shows), and its other lines
/// hold white space only. No two rules, nothing between them, or a first line
/// that does not start with `❯` (bash mode `!`, a picker) is not an empty
/// input. `❯` lines outside the box are not looked at.
///
/// Escape sequences are not characters: CSI (`ESC [` up to a final byte
/// 0x40–0x7E) and OSC (`ESC ]` up to `ESC \` or BEL) are skipped, and only SGR
/// changes faint, which carries over from line to line as on the terminal.
pub fn prompt_input_is_empty(screen: &str) -> bool {
    input_box_is_empty(screen) == Some(true)
}

/// The input box of `screen` as [`prompt_input_is_empty`] reads it: `None`
/// when there is none (no two rules, nothing between them, or a first line
/// that does not start with `❯`), else whether it is empty.
fn input_box_is_empty(screen: &str) -> Option<bool> {
    let mut faint = false;
    let lines: Vec<Vec<(char, bool)>> = screen.lines().map(|line| read_cells(line, &mut faint)).collect();
    let mut rules = (0..lines.len()).rev().filter(|&i| is_rule(&lines[i]));
    let (Some(bottom), Some(top)) = (rules.next(), rules.next()) else { return None };
    let (first, rest) = lines[top + 1..bottom].split_first()?;
    let mark = first.iter().position(|(c, _)| !c.is_whitespace())?;
    if first[mark].0 != PROMPT_MARK {
        return None;
    }
    Some(
        first[mark + 1..].iter().all(|&(c, faint)| faint || c.is_whitespace())
            && rest.iter().flatten().all(|(c, _)| c.is_whitespace()),
    )
}

/// A rule line of Claude Code's input box: its character at column 0 is `─`,
/// and so is its last character other than white space (a name may stand
/// between them). The real rules start at column 0; an indented `─` line is
/// part of a draft and not a rule (#1071 判断 8).
fn is_rule(cells: &[(char, bool)]) -> bool {
    cells.first().map(|&(c, _)| c) == Some(RULE)
        && cells.iter().rev().map(|&(c, _)| c).find(|c| !c.is_whitespace()) == Some(RULE)
}

/// The characters of one line of `capture-pane -e` with whether each is
/// faint; `faint` is the state at the start of the line and is left as it is
/// at its end.
fn read_cells(line: &str, faint: &mut bool) -> Vec<(char, bool)> {
    const ESC: char = '\u{1b}';
    const BEL: char = '\u{7}';
    let mut cells = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c != ESC {
            cells.push((c, *faint));
            continue;
        }
        match chars.peek() {
            Some('[') => {
                chars.next();
                let mut params = String::new();
                let mut final_byte = None;
                for c in chars.by_ref() {
                    if ('\u{40}'..='\u{7e}').contains(&c) {
                        final_byte = Some(c);
                        break;
                    }
                    params.push(c);
                }
                if final_byte == Some('m') {
                    apply_sgr(&params, faint);
                }
            }
            Some(']') => {
                chars.next();
                while let Some(c) = chars.next() {
                    if c == BEL {
                        break;
                    }
                    if c == ESC && chars.peek() == Some(&'\\') {
                        chars.next();
                        break;
                    }
                }
            }
            // Not a sequence the screen is read with: a character like any
            // other, so the input is not taken for empty.
            _ => cells.push((c, *faint)),
        }
    }
    cells
}

/// Applies the parameters of one SGR (`ESC [ <params> m`) to `faint`: `2` sets
/// it; `0`, `22` and an empty parameter clear it; the colour that follows
/// `38`・`48`・`58` (`5;n` or `2;r;g;b`) is skipped; the rest leave it alone.
fn apply_sgr(params: &str, faint: &mut bool) {
    let mut params = params.split(';');
    while let Some(param) = params.next() {
        // A parameter with sub-parameters (`38:5:n`) carries its colour in
        // itself; its first number is the one that counts.
        let mut parts = param.split(':');
        let head = parts.next().unwrap_or("");
        let has_sub = parts.next().is_some();
        let code = if head.is_empty() { Some(0) } else { head.parse::<u32>().ok() };
        match code {
            Some(0 | 22) => *faint = false,
            Some(2) => *faint = true,
            Some(38 | 48 | 58) if !has_sub => match params.next() {
                Some("5") => {
                    params.next();
                }
                Some("2") => {
                    params.nth(2);
                }
                _ => {}
            },
            _ => {}
        }
    }
}

/// 条件2 for the Claude Codes tied to one pane: `None` when they all wait
/// idle for nothing; else why not — working or waiting for something before a
/// status that cannot be told.
fn hold_by_status(sessions: &[&ClaudeSession]) -> Option<ClaudeRenameHoldReason> {
    let busy = |s: &ClaudeSession| matches!(s.status, Some(SessionStatus::Busy | SessionStatus::Waiting)) || s.waiting_for.is_some();
    if sessions.iter().any(|s| busy(s)) {
        Some(ClaudeRenameHoldReason::Busy)
    } else if sessions.iter().all(|s| matches!(s.status, Some(SessionStatus::Idle))) {
        None
    } else {
        Some(ClaudeRenameHoldReason::Unconfirmed)
    }
}

/// 条件3 on a screen read: `None` when the input is empty; a draft when the
/// input box holds text; unconfirmed when no input box is on the screen
/// (#1071 判断 6).
fn hold_by_input(screen: &str) -> Option<ClaudeRenameHoldReason> {
    match input_box_is_empty(screen) {
        None => Some(ClaudeRenameHoldReason::Unconfirmed),
        Some(true) => None,
        Some(false) => Some(ClaudeRenameHoldReason::Draft),
    }
}

/// `#{pane_in_mode} #{synchronize-panes} #{pane_tty}` of a pane, for 条件5・6・7.
const PANE_MODE_TTY_FORMAT: &str = "#{pane_in_mode} #{synchronize-panes} #{pane_tty}";

/// 条件5・6 by tmux's `#{pane_in_mode}` and `#{synchronize-panes}`.
pub(crate) fn pane_takes_keys(in_mode: &str, synchronized: &str) -> bool {
    in_mode == "0" && synchronized == "0"
}

/// 条件5・6・7 for the pane `pane_id` and the Claude Codes tied to it: the
/// pane is not in copy-mode, its window does not have synchronize-panes on,
/// and one of them holds its terminal's foreground. What cannot be read
/// counts as not holding.
fn pane_ready_for_keys(client: &TmuxClient, pane_id: &str, sessions: &[&ClaudeSession]) -> bool {
    let out = match client.run(&strings(&["display-message", "-p", "-t", pane_id, PANE_MODE_TTY_FORMAT])) {
        Ok(out) => out,
        Err(e) => {
            tracing::warn!("tmux: could not read the mode of pane {}: {}", pane_id, e);
            return false;
        }
    };
    let mut fields = out.trim().splitn(3, ' ');
    let (Some(in_mode), Some(synchronized), Some(tty)) = (fields.next(), fields.next(), fields.next()) else { return false };
    pane_takes_keys(in_mode, synchronized) && sessions.iter().filter_map(|s| s.pid).any(|pid| holds_foreground_of(pid, tty))
}

/// 条件1: each listed Claude Code tied to the pane it runs in (its own pid or
/// the first parent that is one of `panes`), by what `panes` holds for it.
fn tie_to_panes<'a, K: Ord>(
    sessions: &'a [ClaudeSession],
    parent_of: &dyn Fn(i32) -> Option<i32>,
    panes: &'a HashMap<i32, K>,
) -> BTreeMap<&'a K, Vec<&'a ClaudeSession>> {
    let mut tied: BTreeMap<&K, Vec<&ClaudeSession>> = BTreeMap::new();
    for session in sessions {
        if let Some((_, pane)) = session.pid.and_then(|pid| pane_up_the_parents(pid, parent_of, panes)) {
            tied.entry(pane).or_default().push(session);
        }
    }
    tied
}

/// Call once, after the tmux session `from` was renamed to `to` (the name it
/// now has). Types [`rename_line`]`(to)` and Enter into each of its panes
/// where the conditions of the module hold, and reports each pane tied to a
/// Claude Code as typed into or held (with the first condition missing, in
/// the order 2 → 5・6・7 → 3 → typing). Never fails the rename: what goes
/// wrong is logged and nothing more is typed.
pub fn follow_claude_rename_report(client: &TmuxClient, from: &str, to: &str, input: &ClaudeRenameInput<'_>) -> ClaudeRenameReport {
    let mut report = ClaudeRenameReport { from: from.to_string(), to: to.to_string(), ..ClaudeRenameReport::default() };
    // Nothing can be typed or held without a listed Claude Code: skip tmux.
    if from == to || input.sessions.is_empty() {
        return report;
    }
    let session_id = match client.session_id_by_name(to) {
        Ok(Some(id)) => id,
        Ok(None) => return report,
        Err(e) => {
            tracing::warn!("tmux: could not find the renamed session {}: {}", to, e);
            return report;
        }
    };
    let panes = match client.list_or_empty(&["list-panes", "-s", "-t", &session_id, "-F", PANE_PIDS_FORMAT], parse_pane_pids) {
        Ok(panes) => panes,
        Err(e) => {
            tracing::warn!("tmux: could not list the panes of {}: {}", to, e);
            return report;
        }
    };
    for (pane_id, sessions) in tie_to_panes(input.sessions, input.parent_of, &panes) {
        match type_into_pane(client, pane_id, &sessions, from, to) {
            None => report.typed.push(pane_id.to_string()),
            Some(reason) => report.held.push(ClaudeRenameHeld { pane: pane_id.to_string(), reason }),
        }
    }
    report
}

/// The conditions 2・5・6・7・3 for one pane, then the line: `None` when it
/// was typed, else why not.
fn type_into_pane(client: &TmuxClient, pane_id: &str, sessions: &[&ClaudeSession], from: &str, to: &str) -> Option<ClaudeRenameHoldReason> {
    if let Some(reason) = hold_by_status(sessions) {
        return Some(reason);
    }
    if !pane_ready_for_keys(client, pane_id, sessions) {
        return Some(ClaudeRenameHoldReason::Unconfirmed);
    }
    let screen = match client.run(&strings(&["capture-pane", "-e", "-p", "-t", pane_id])) {
        Ok(screen) => screen,
        Err(e) => {
            tracing::warn!("tmux: could not read the pane {}: {}", pane_id, e);
            return Some(ClaudeRenameHoldReason::Unconfirmed);
        }
    };
    if let Some(reason) = hold_by_input(&screen) {
        return Some(reason);
    }
    match client.run_all(&send_line_args(pane_id, &tmux_literal_arg(&rename_line(to)))) {
        Ok(()) => {
            // Sent once; whether Claude Code took the name shows in the
            // next agents list. Nothing is sent again.
            tracing::info!("tmux: typed /rename into pane {} ({} -> {})", pane_id, from, to);
            None
        }
        Err(e) => {
            tracing::warn!("tmux: could not type /rename into pane {}: {}", pane_id, e);
            Some(ClaudeRenameHoldReason::Unconfirmed)
        }
    }
}

/// [`follow_claude_rename_report`], giving the panes typed into.
pub fn follow_claude_rename(client: &TmuxClient, from: &str, to: &str, input: &ClaudeRenameInput<'_>) -> Vec<String> {
    follow_claude_rename_report(client, from, to, input).typed
}

/// requirements.md #113 契約8: [`follow_claude_rename`] on the SSH machine
/// `host`, for its session `session_id` (`$N`) just renamed from `from` to
/// `to`. `run` runs one fixed command there and gives its standard output.
///
/// The Agents window's command tells the Claude Codes, the processes and the
/// panes (条件1・2); one more looks at the panes of the session left (条件3・
/// 5〜7); then one per pane looks again right before it types (the time
/// between is a connection's). What cannot be read types nothing; nothing is
/// tried again. Gives the panes typed into.
pub async fn follow_remote_claude_rename<F, Fut>(host: &str, session_id: &str, from: &str, to: &str, run: F) -> Vec<String>
where
    F: Fn(String) -> Fut,
    Fut: Future<Output = Result<String, RemoteFailure>>,
{
    let mut typed = Vec::new();
    if from == to {
        return typed;
    }
    let read = match run(REMOTE_COMMAND.to_string()).await.and_then(|stdout| parse_remote_output(&stdout)) {
        Ok(read) => read,
        Err(e) => {
            tracing::warn!("tmux: could not list the Claude Code on {} after a rename: {:?}", host, e);
            return typed;
        }
    };
    let parents: HashMap<i32, i32> = read.ps.iter().map(|entry| (entry.pid, entry.ppid)).collect();
    let pane_pids: HashMap<i32, i32> = read.tmux_panes.keys().map(|&pid| (pid, pid)).collect();
    let mut tied = tie_to_panes(&read.sessions, &|pid| parents.get(&pid).copied(), &pane_pids);
    tied.retain(|_, sessions| hold_by_status(sessions).is_none());
    if tied.is_empty() {
        return typed;
    }
    let panes: Vec<i32> = tied.keys().map(|&&pid| pid).collect();
    let agents: Vec<i32> = tied.values().flatten().filter_map(|s| s.pid).collect();
    let Ok(command) = remote_look_command(session_id, &panes, &agents) else { return typed };
    let look = match run(command).await {
        Ok(stdout) => match parse_remote_look(&stdout) {
            Some(look) => look,
            None => {
                tracing::warn!("tmux: could not read the look at the panes of {} on {}: it is not whole", to, host);
                return typed;
            }
        },
        Err(e) => {
            tracing::warn!("tmux: could not look at the panes of {} on {}: {:?}", to, host, e);
            return typed;
        }
    };
    for pane in &look.panes {
        let Some(sessions) = tied.get(&pane.pid) else { continue };
        let Some((sum, screen)) = &pane.screen else { continue };
        let in_front = sessions.iter().filter_map(|s| s.pid).any(|pid| look.holds_foreground_of(pid, &pane.tty));
        if !pane.takes_keys || !in_front || hold_by_input(screen).is_some() {
            continue;
        }
        let Ok(command) = remote_type_line_command(&pane.id, sum, to, &tmux_literal_arg(&rename_line(to))) else { continue };
        match run(command).await {
            Ok(stdout) if remote_line_typed(&stdout) => {
                tracing::info!("tmux: typed /rename into pane {} on {} ({} -> {})", pane.id, host, from, to);
                typed.push(pane.id.clone());
            }
            Ok(_) => tracing::info!("tmux: pane {} on {} changed before /rename was typed", pane.id, host),
            Err(e) => tracing::warn!("tmux: could not type /rename into pane {} on {}: {:?}", pane.id, host, e),
        }
    }
    typed
}

/// Issue #1073 判断 6: how often the panes typed into are looked at while
/// waiting for Claude Code to take the new name as their title.
pub const CLAUDE_RETITLE_POLL_INTERVAL: Duration = Duration::from_millis(250);

/// Issue #1073 判断 6: how long that is waited for at most.
pub const CLAUDE_RETITLE_WAIT_LIMIT: Duration = Duration::from_secs(5);

/// Issue #1073 判断 6・7・9: waits for the panes of `before` (pane id, its
/// title before `/rename` was typed) to get another title, reading each with
/// `read_title` every [`CLAUDE_RETITLE_POLL_INTERVAL`] (`sleep`), until all
/// changed or `elapsed` reaches [`CLAUDE_RETITLE_WAIT_LIMIT`]; then
/// `retitled` gets every pane of `before` once. A title that cannot be read
/// (`None`) counts as not changed. With `before` empty nothing is read and
/// nobody is told. Gives the panes whose title changed, in `before`'s order.
pub fn watch_claude_retitle<T, S, C, N>(before: &[(String, String)], mut read_title: T, mut sleep: S, mut elapsed: C, retitled: N) -> Vec<String>
where
    T: FnMut(&str) -> Option<String>,
    S: FnMut(Duration),
    C: FnMut() -> Duration,
    N: FnOnce(&[String]),
{
    if before.is_empty() {
        return Vec::new();
    }
    let mut changed = vec![false; before.len()];
    loop {
        for ((pane, old), changed) in before.iter().zip(changed.iter_mut()) {
            if !*changed {
                *changed = read_title(pane).is_some_and(|title| title != *old);
            }
        }
        if changed.iter().all(|&c| c) {
            break;
        }
        let now = elapsed();
        if now >= CLAUDE_RETITLE_WAIT_LIMIT {
            break;
        }
        sleep(CLAUDE_RETITLE_POLL_INTERVAL.min(CLAUDE_RETITLE_WAIT_LIMIT - now));
    }
    let panes: Vec<String> = before.iter().map(|(pane, _)| pane.clone()).collect();
    retitled(&panes);
    before.iter().zip(changed).filter(|(_, changed)| *changed).map(|((pane, _), _)| pane.clone()).collect()
}

/// `#{pane_id}\t#{pane_title}` of every pane of the server.
const PANE_ID_TITLE_FORMAT: &str = "#{pane_id}\t#{pane_title}";

/// The title of every pane of the server, by pane id (empty when it cannot
/// be read).
fn pane_titles(client: &TmuxClient) -> HashMap<String, String> {
    let parse = |out: &str| -> HashMap<String, String> {
        out.lines().filter_map(|line| line.split_once('\t')).map(|(id, title)| (id.to_string(), unescape_tmux_name(title))).collect()
    };
    client.list_or_empty(&["list-panes", "-a", "-F", PANE_ID_TITLE_FORMAT], parse).unwrap_or_else(|e| {
        tracing::warn!("tmux: could not read the pane titles: {}", e);
        HashMap::new()
    })
}

/// Issue #1073 判断 10・12: whether the pane title `title` (as given: tmux's
/// answer already read back by [`unescape_tmux_name`]) holds the name `name`
/// anywhere: the title with its control characters taken out contains `name`
/// as a part (case counts, as in tmux's names; Claude Code's marks, white
/// space or symbols may stand around it). The whole title is looked at, not
/// the one cut for the panel, so a long name is not lost. An empty `name` is
/// never shown.
///
/// It is a match of a part, nothing more: a title that holds a longer name
/// of which `name` is a part (`✳ work-2` for `work`) holds `name` too, and a
/// short name or a common word may stand in a title for other reasons (判断
/// 13). The watch uses [`title_shows_new_name`], which leaves out the first
/// case.
pub fn title_shows_name(title: &str, name: &str) -> bool {
    !name.is_empty() && title.chars().filter(|c| !c.is_control()).collect::<String>().contains(name)
}

/// Issue #1073 判断 12: whether the watch reads the pane title `title` as
/// showing the new name `to` after a rename from `from`: the title holds
/// `to` ([`title_shows_name`]), but not when `to` is a part of `from`
/// (`work-2` → `work`) and the title still holds `from` — such a title
/// (`✳ work-2`, only its mark changed, or the name of a rename before) is
/// the old name's and holds `to` only because `from` does. Nothing is
/// assumed about the shape of Claude Code's titles. When neither name holds
/// the other, or `to` holds `from` (`work` → `work-2`), this is
/// [`title_shows_name`]`(title, to)`.
pub fn title_shows_new_name(title: &str, from: &str, to: &str) -> bool {
    title_shows_name(title, to) && !(from.contains(to) && title_shows_name(title, from))
}

/// The title of the pane `pane_id` now; `None` when it cannot be read.
fn pane_title(client: &TmuxClient, pane_id: &str) -> Option<String> {
    let out = client.run(&strings(&["display-message", "-p", "-t", pane_id, "#{pane_title}"])).ok()?;
    Some(unescape_tmux_name(out.strip_suffix('\n').unwrap_or(&out)))
}

/// requirements.md #113 判断 17: [`follow_claude_rename_report`] on a
/// thread of its own, so that Rename Session… answers without waiting for it.
/// On that thread `read_sessions` runs once — `claude agents --json` read at
/// the moment the follow decides, not a list read before — and the follow
/// runs once with it; then `report` gets the result once, on the same thread
/// (#116 契約6; a result with nothing typed or held when `read_sessions`
/// gives `None`). Then (Issue #1073 判断 6・7・10・12) when a pane was typed
/// into, the titles of those panes are watched ([`watch_claude_retitle`]; the
/// titles before are read before the line is typed) until each shows the new
/// name ([`title_shows_new_name`]; any other title counts as not changed yet,
/// and so does one that still holds the old name when the new name is a part
/// of it — 判断 12) and `retitled` gets them once; with nothing typed there
/// is no watch and
/// `retitled` is not called.
/// Returns at once; the handle gives the panes typed into.
pub fn spawn_follow_claude_rename<F, R, W>(
    client: TmuxClient,
    from: String,
    to: String,
    read_sessions: F,
    parent_of: fn(i32) -> Option<i32>,
    report: R,
    retitled: W,
) -> std::thread::JoinHandle<Vec<String>>
where
    F: FnOnce() -> Option<Vec<ClaudeSession>> + Send + 'static,
    R: FnOnce(&ClaudeRenameReport) + Send + 'static,
    W: FnOnce(&[String]) + Send + 'static,
{
    std::thread::spawn(move || {
        let (result, titles) = match read_sessions() {
            Some(sessions) => {
                // Nothing is typed without a listed Claude Code: no titles to read.
                let titles = if sessions.is_empty() || from == to { HashMap::new() } else { pane_titles(&client) };
                let input = ClaudeRenameInput { sessions: &sessions, parent_of: &parent_of };
                (follow_claude_rename_report(&client, &from, &to, &input), titles)
            }
            None => (ClaudeRenameReport { from, to, ..ClaudeRenameReport::default() }, HashMap::new()),
        };
        report(&result);
        if !result.typed.is_empty() {
            // 判断 10・12: only a title that shows the new name is read as
            // one; a working mark alone, the name of a rename before, any
            // title of a pane whose title could not be read before (compared
            // with an empty one), or the old name's title when the new name
            // is a part of it (`✳ work-2` for `work-2` → `work`) is not, and
            // the watch goes on.
            let before: Vec<(String, String)> =
                result.typed.iter().map(|pane| (pane.clone(), titles.get(pane).cloned().unwrap_or_default())).collect();
            let started = Instant::now();
            let read_title = |pane: &str| pane_title(&client, pane).filter(|title| title_shows_new_name(title, &result.from, &result.to));
            watch_claude_retitle(&before, read_title, std::thread::sleep, || started.elapsed(), retitled);
        }
        result.typed
    })
}
