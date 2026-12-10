//! The Tauri commands of the Agents window (requirements.md #94 契約1・3・5・7・10).
//!
//! The Agents window calls `agents_snapshot`, `agents_focus_session`,
//! `agents_set_always_on_top`, `agents_mark_read`, and for its Machines sheet
//! `agents_ssh_hosts` and `agents_set_remote_hosts` (段階2; the gate lets it
//! call nothing else but `get_theme`, see [`super::gate`]). The document windows
//! call `agents_show_window` (the StatusBar's count), `agents_report_records`
//! (OSC 7501 of their terminals) and `agents_terminal_shown` (which terminal
//! tab is in front).

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Window};

use crate::agents::program_status::ProgramStatusRecord;
use crate::agents::publish;
use crate::agents::remote::{normalize_remote_hosts, remote_hosts_changed, SshHostList};
use crate::fs::ssh_config::{default_ssh_dir, read_ssh_config_host_names};
use crate::settings::{default_settings_path, read_remote_hosts, set_remote_hosts, RemoteHostsSetting};
use crate::agents::table::AgentsSnapshot;
use crate::agents::window::{emit_window_state, remember, show_agents_window};
use crate::agents::{AgentsState, AGENTS_SHOW_TERMINAL_EVENT, AGENTS_WINDOW_LABEL};
use crate::terminal::session::TerminalManager;
use crate::terminal::terminal_allowed;

/// The payload of `AGENTS_SHOW_TERMINAL_EVENT`.
#[derive(Clone, Serialize)]
struct ShowTerminal {
    session_id: u32,
}

/// The list as it stands (when the Agents window appears, or asks again).
#[tauri::command]
pub fn agents_snapshot(state: State<'_, AgentsState>, terminals: State<'_, TerminalManager>) -> AgentsSnapshot {
    state.snapshot(&terminals)
}

/// 契約7: bring the window of terminal `session_id` to the front and ask it
/// to show that terminal's tab. A session that is gone does nothing.
#[tauri::command]
pub fn agents_focus_session(
    session_id: u32,
    app: AppHandle,
    terminals: State<'_, TerminalManager>,
) -> Result<(), String> {
    let Some(shell) = terminals.shells().into_iter().find(|s| s.session_id == session_id) else {
        return Ok(());
    };
    let Some(window) = app.get_window(&shell.label) else {
        return Ok(());
    };
    for (what, result) in [
        ("unminimize", window.unminimize()),
        ("show", window.show()),
        ("set_focus", window.set_focus()),
    ] {
        if let Err(e) = result {
            tracing::warn!("agents: {} of '{}' failed: {}", what, shell.label, e);
        }
    }
    app.emit_to(shell.label.as_str(), AGENTS_SHOW_TERMINAL_EVENT, ShowTerminal { session_id })
        .map_err(|e| e.to_string())
}

/// The pin (契約1 (a-1)): keep the Agents window above the other apps' windows
/// or not, and remember it.
#[tauri::command]
pub fn agents_set_always_on_top(on: bool, app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_window(AGENTS_WINDOW_LABEL) {
        window.set_always_on_top(on).map_err(|e| e.to_string())?;
    }
    let state = remember(|state| state.always_on_top = on);
    emit_window_state(&app, &state);
    Ok(())
}

/// A row of a place other than Vellis was selected: what it finished is
/// seen (契約5).
#[tauri::command]
pub fn agents_mark_read(key: String, app: AppHandle, state: State<'_, AgentsState>) {
    state.mark_read(&key);
    publish(&app);
}

/// 契約10: show the Agents window in front (never hide it).
#[tauri::command]
pub fn agents_show_window(app: AppHandle) -> Result<(), String> {
    show_agents_window(&app).map_err(|e| e.to_string())
}

/// 契約3: a document window's terminal changed its OSC 7501 records. Only
/// the window that owns the terminal may report it.
#[tauri::command]
pub fn agents_report_records(
    session_id: u32,
    records: Vec<ProgramStatusRecord>,
    tab_title: String,
    root_name: String,
    window: Window,
    app: AppHandle,
    state: State<'_, AgentsState>,
    terminals: State<'_, TerminalManager>,
) -> Result<(), String> {
    let label = window.label();
    let owns = terminal_allowed(label)
        && terminals
            .shells()
            .iter()
            .any(|s| s.session_id == session_id && s.label == label);
    if !owns {
        return Err(format!("no terminal session {session_id} for this window"));
    }
    let seen_now = state.shows_terminal(label, session_id) && window.is_focused().unwrap_or(false);
    state.report_records(session_id, label, &tab_title, &root_name, records, seen_now);
    publish(&app);
    Ok(())
}

/// 契約5: the terminal whose tab the window shows (`None` = the shown tab is
/// not a terminal). When the window is in front, that terminal's finished
/// work is seen.
#[tauri::command]
pub fn agents_terminal_shown(
    session_id: Option<u32>,
    window: Window,
    app: AppHandle,
    state: State<'_, AgentsState>,
) -> Result<(), String> {
    let label = window.label();
    if !terminal_allowed(label) {
        return Err(format!("the window '{label}' has no terminals"));
    }
    state.terminal_shown(label, session_id, window.is_focused().unwrap_or(false));
    publish(&app);
    Ok(())
}

/// 契約15 (s1): what the Machines sheet lists — the `Host` names of
/// `~/.ssh/config` (and its `Include`s), the hosts chosen in `settings.json`,
/// and what was wrong with that key.
#[tauri::command]
pub fn agents_ssh_hosts() -> SshHostList {
    let config_hosts = default_ssh_dir()
        .map(|dir| read_ssh_config_host_names(&dir))
        .unwrap_or_default();
    let RemoteHostsSetting { hosts: selected, warnings } = default_settings_path()
        .map(|path| read_remote_hosts(&path))
        .unwrap_or_default();
    SshHostList { config_hosts, selected, warnings }
}

/// 契約15 (s1): save the chosen hosts — checked (契約12), written to
/// `agents.remoteHosts` keeping the rest of `settings.json` as it is, and
/// looked at at once. Answers the list saved.
#[tauri::command]
pub fn agents_set_remote_hosts(hosts: Vec<String>, app: AppHandle) -> Result<Vec<String>, String> {
    let hosts = normalize_remote_hosts(&hosts)?;
    let path = default_settings_path().ok_or_else(|| "There is no home folder for settings.json.".to_string())?;
    set_remote_hosts(&path, &hosts)?;
    remote_hosts_changed(&app);
    Ok(hosts)
}
