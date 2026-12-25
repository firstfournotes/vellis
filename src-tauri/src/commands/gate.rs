//! Which window may call which of the app's own commands (requirements.md #94
//! 契約1).
//!
//! The app's commands (the ones in `generate_handler!`) are not checked by the
//! capabilities: without an ACL manifest for the app, Tauri lets every window
//! call every one of them. So the handler passed to `invoke_handler` is
//! wrapped ([`gated`]) and asks [`app_command_allowed`] by the calling
//! webview's label first. The Agents window gets the commands of its own and
//! `get_theme` (the page's layout needs it to draw); the Usage window
//! (requirements.md #104) its usage commands and `get_theme`; the document
//! windows get everything, as before. Print windows are left as they are here
//! (requirement 38 追補j adds them to the same function).

use tauri::ipc::Invoke;
use tauri::Runtime;

use crate::agents::{is_agents_window, is_usage_window};

/// What the Agents window may call.
pub const AGENTS_WINDOW_COMMANDS: &[&str] = &[
    "agents_snapshot",
    "agents_focus_session",
    "agents_set_always_on_top",
    "agents_mark_read",
    "get_theme",
    "agents_ssh_hosts",
    "agents_set_remote_hosts",
    "agents_end_session",
    "agents_open_root",
    "agents_root_windows",
    // requirements.md #124 契約3 の 5: Show Window of a root's heading.
    "agents_show_root_window",
    // requirements.md #125 契約3 の 1: New Window of a machine's heading.
    "agents_new_window",
    "agents_open_usage",
    "usage_limits",
    // requirements.md #116 契約1・2: Rename Session… of the Agents window's rows.
    "tmux_rename_session",
];

/// What only the Agents window may call (requirements.md #125 契約3 の 1:
/// the document windows and the print windows are refused).
pub const AGENTS_WINDOW_ONLY_COMMANDS: &[&str] = &["agents_new_window"];

/// What the Usage window may call (requirements.md #104): its two usage
/// commands and `get_theme` (the page's layout needs it to draw).
pub const USAGE_WINDOW_COMMANDS: &[&str] = &["usage_limits", "usage_report", "get_theme"];

/// The start of the refusal (followed by the command's name).
pub const COMMAND_NOT_ALLOWED_PREFIX: &str = "Command not available in this window: ";

/// Whether the window `label` may call the app's command `command`. The
/// Agents window: only [`AGENTS_WINDOW_COMMANDS`]. The Usage window: only
/// [`USAGE_WINDOW_COMMANDS`]. Every other label: all but
/// [`AGENTS_WINDOW_ONLY_COMMANDS`].
pub fn app_command_allowed(label: &str, command: &str) -> bool {
    if is_agents_window(label) {
        return AGENTS_WINDOW_COMMANDS.contains(&command);
    }
    if is_usage_window(label) {
        return USAGE_WINDOW_COMMANDS.contains(&command);
    }
    !AGENTS_WINDOW_ONLY_COMMANDS.contains(&command)
}

/// Wrap the generated handler: a command the calling webview may not call is
/// rejected with [`COMMAND_NOT_ALLOWED_PREFIX`] and its body never runs; the
/// others go to `inner` as they are.
pub fn gated<R, F>(inner: F) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static
where
    R: Runtime,
    F: Fn(Invoke<R>) -> bool + Send + Sync + 'static,
{
    move |invoke: Invoke<R>| {
        let allowed = app_command_allowed(invoke.message.webview_ref().label(), invoke.message.command());
        if !allowed {
            let command = invoke.message.command().to_string();
            invoke
                .resolver
                .reject(format!("{COMMAND_NOT_ALLOWED_PREFIX}{command}"));
            return true;
        }
        inner(invoke)
    }
}
