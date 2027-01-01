//! The Agents window (requirements.md #94 段階1): one window for the whole app
//! that lists the Claude Code sessions running on the machine, grouped by
//! machine → place (2026-12-06), with their state and the plan's usage.
//!
//! Where the parts live (docs/requirements/req-94-interfaces.md §0・§1):
//! - [`program_status`]: the OSC 7501 records a document window reports for
//!   one terminal (the parsing itself is in the frontend) and their lifetime
//! - [`claude_cli`]: running `claude agents --json` and reading its output
//! - [`process`]: walking a pid's parents to the place it runs in
//! - [`table`]: building, ordering, labelling and grouping the rows
//! - [`poll`]: when to run `claude agents --json` again
//! - [`usage`]: what the status line relay sends, checked and kept in memory
//! - [`relay`]: `vellis --statusline-relay -- <command…>`
//! - [`window_state`] / [`window`]: the window itself and what is remembered
//! - requirements.md #104: [`cost`] (`/cost`'s limits), [`usage_log`] (the
//!   numbers of the session records), [`pricing`], [`usage_report`] and
//!   [`usage_window`] (the Usage window), [`usage_remote`] (the same numbers
//!   on the remote machines, 追補a の A7)
//!
//! Only the two official outlets of Claude Code are used — OSC 7501 in
//! Vellis' own terminals and the output of `claude agents --json` — plus the
//! JSON the user's own status line relays (契約12). Nothing learnt here is
//! written to disk; `agents-window.json` holds only `shown` and
//! `always_on_top`.

pub mod attached;
pub mod claude_cli;
pub mod cost;
pub mod poll;
pub mod pricing;
pub mod process;
pub mod program_status;
pub mod relay;
pub mod remote;
mod state;
pub mod subagents;
pub mod subagents_remote;
pub mod table;
pub mod usage;
pub mod usage_log;
pub mod usage_remote;
pub mod usage_report;
pub mod usage_window;
pub mod window;
pub mod window_state;

pub use state::{read_claude_sessions_now, start_poller, wake_agents_poller, windows_changed, AgentsState};
pub(crate) use state::{home_string, local_tmux_client, publish};

use std::time::Duration;

/// The label of the Agents window (one for the whole app).
pub const AGENTS_WINDOW_LABEL: &str = "agents";
/// Its title.
pub const AGENTS_WINDOW_TITLE: &str = "Agents";
/// `WebviewUrl::App("agents".into())`: the SvelteKit route
/// `src/routes/agents/+page.svelte`.
pub const AGENTS_WINDOW_ROUTE: &str = "agents";
/// Rust → every window (the Agents window and the document windows).
/// Payload = [`table::AgentsSnapshot`].
pub const AGENTS_SNAPSHOT_EVENT: &str = "agents_snapshot";
/// Rust → one document window. Payload = `{ "session_id": u32 }`: bring the
/// tab of this terminal session to the front (契約7).
pub const AGENTS_SHOW_TERMINAL_EVENT: &str = "agents_show_terminal";
/// Rust → the Agents window. Payload = [`window_state::AgentsWindowState`]
/// (the pin follows it).
pub const AGENTS_WINDOW_STATE_EVENT: &str = "agents_window_state";
/// `claude agents --json` while the Agents window is shown (契約3).
pub const POLL_INTERVAL_SHOWN: Duration = Duration::from_secs(2);
/// ...and while it is hidden, for the StatusBar's count (契約10).
pub const POLL_INTERVAL_HIDDEN: Duration = Duration::from_secs(5);
/// One run of `claude agents --json` is ended after this long (契約3).
pub const AGENTS_COMMAND_TIMEOUT: Duration = Duration::from_secs(5);
/// The machine has no row (契約5).
pub const NO_SESSIONS_MESSAGE: &str = "No Claude Code sessions are running.";
/// `claude` is not on the login shell's PATH (契約11).
pub const CLAUDE_NOT_FOUND_MESSAGE: &str = "Claude Code was not found.";
/// `claude agents --json` failed or printed something unreadable (契約11).
pub const SESSIONS_UNREADABLE_MESSAGE: &str = "Could not read Claude Code sessions.";
/// Nothing has come from the status line relay yet (契約9). Shown under the
/// list since requirements.md #104 契約4 の 2.
pub const USAGE_NOT_CONNECTED_MESSAGE: &str = "Per-session cost and context need the status line relay.";
/// The button that shows how to connect the relay (契約9・#104 契約4 の 2).
pub const CONNECT_USAGE_LABEL: &str = "Connect…";
/// Costs are Claude Code's own estimate, and say so (契約8).
pub const ESTIMATED_LABEL: &str = "Estimated";

/// A remote host while the Agents window is shown (契約15 (s3)).
pub const REMOTE_POLL_INTERVAL_SHOWN: Duration = Duration::from_secs(10);
/// ...and while it is hidden.
pub const REMOTE_POLL_INTERVAL_HIDDEN: Duration = Duration::from_secs(60);
/// One run on a remote host, opening the connection included, is cut off
/// after this long (契約15 (s3)).
pub const REMOTE_RUN_TIMEOUT: Duration = Duration::from_secs(15);
/// A remote's output past this many bytes is thrown away whole (契約15).
pub const REMOTE_OUTPUT_MAX_BYTES: usize = 1024 * 1024;
/// A remote's agents list past this many sessions is thrown away whole (the
/// same limit as the records of 契約3).
pub const REMOTE_MAX_SESSIONS: usize = 256;
/// The watchdog inside the remote command: after this many seconds it sends
/// TERM to `claude agents --json` and its children, so a cut-off run leaves
/// nothing behind on the remote (契約15 (s3)). Shorter than
/// `REMOTE_RUN_TIMEOUT`, leaving time for `ps` and the trip back. The command
/// writes the same digits by hand (`${VELLIS_WATCHDOG_SECS:-12}`).
pub const REMOTE_WATCHDOG_SECS: u64 = 12;
/// The variable that shortens the watchdog (tests only: sshd does not pass
/// it, so a real run always takes the default).
pub const REMOTE_WATCHDOG_ENV: &str = "VELLIS_WATCHDOG_SECS";
/// Each `ps` line is cut to this many bytes on the remote before it is sent
/// (2048 processes of the longest line still fit `REMOTE_OUTPUT_MAX_BYTES`;
/// pid, ppid, comm and argv[0] stay).
pub const REMOTE_PS_LINE_MAX_BYTES: usize = 512;
/// The mark next to a remote machine's name (契約15 (s4)).
pub const SSH_BADGE: &str = "ssh";
/// A remote machine just added, not read yet.
pub const CONNECTING_NOTE: &str = "Connecting…";
/// A remote machine that cannot be reached.
pub const CANT_CONNECT_NOTE: &str = "Can't connect";
/// A remote machine whose sessions cannot be read.
pub const CANT_READ_NOTE: &str = "Can't read sessions";
/// The button that opens the Machines sheet (契約15 (s1)).
pub const MACHINES_LABEL: &str = "Machines…";

/// Whether `label` is the Agents window (exact match).
pub fn is_agents_window(label: &str) -> bool {
    label == AGENTS_WINDOW_LABEL
}

/// The label of the Usage window (one for the whole app; requirements.md
/// #104 追補a の A3).
pub const USAGE_WINDOW_LABEL: &str = "usage";
/// `WebviewUrl::App("usage".into())`: the SvelteKit route
/// `src/routes/usage/+page.svelte`.
pub const USAGE_WINDOW_ROUTE: &str = "usage";
/// Its title.
pub const USAGE_WINDOW_TITLE: &str = "Usage";

/// Whether `label` is the Usage window (exact match).
pub fn is_usage_window(label: &str) -> bool {
    label == USAGE_WINDOW_LABEL
}

/// Milliseconds since the Unix epoch (0 if the clock is before it).
pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
