//! The ssh hosts of a window's terminal tabs, and the window title that names
//! the focused one (requirements.md #107). When the focused tab is not ssh, a
//! window whose root is ssh is titled with the root's host instead, and a
//! window with a local root gets no ssh part (契約3 の追補 4・5).
//!
//! The page asks every two seconds while the window is shown, and at once when
//! the focused tab changes. It passes only the focused tab's session number
//! (契約4 の 2); the window and its root are Rust's own. The window title is
//! changed here, so the page needs no capability to set it (契約3 の 2).

use std::collections::HashMap;

use tauri::{Manager, State, Window};

use super::tmux::{blocking, client};
use super::AppState;
use crate::sessions::{tmux_tab_ssh_hosts, tmux_tabs_now};
use crate::terminal::session::{pane_ssh_host, TerminalManager};
use crate::terminal::ssh_host::{
    title_after_root_change, window_ssh_host, window_title_with_ssh, SshHost, SSH_TITLE_SEPARATOR,
};
use crate::terminal::terminal_allowed;
use crate::tmux::TmuxState;
use crate::window::title::derive_window_title;

fn caller(window: &Window) -> Result<String, String> {
    let label = window.label();
    if terminal_allowed(label) {
        Ok(label.to_string())
    } else {
        Err(format!("the window '{label}' cannot use a terminal"))
    }
}

/// The calling window's terminals that run ssh in the foreground (session
/// number → host). The window is titled `<name> — ssh: <host>` while the
/// `focused` session is one of them, and otherwise as its root names it:
/// `<name> — ssh: <root's host>` for an ssh root, `<name>` for a local one
/// (契約3 の追補 4・5).
///
/// requirements.md #111 契約11 (m): a tmux tab of this Mac whose session's
/// selected pane runs ssh in front is one of them too (its host told the way
/// of #107, on the pane's terminal). The session is the one the tab shows now;
/// a tab whose session is not known has no host.
#[tauri::command]
pub async fn terminal_ssh_status(
    focused: Option<u32>,
    window: Window,
    state: State<'_, AppState>,
    terminals: State<'_, TerminalManager>,
    tmux: State<'_, TmuxState>,
) -> Result<HashMap<u32, SshHost>, String> {
    let label = caller(&window)?;
    let mut hosts = terminals.ssh_hosts_of(&label);
    if !tmux.local_tabs_of(&label).is_empty() {
        if let Some(tmux_client) = client(&window, &tmux).await {
            // The panes' processes are read off the async thread too (tmux and sysctl).
            let (app, owner) = (window.app_handle().clone(), label.clone());
            let tab_hosts = blocking(move || {
                let terminals = app.state::<TerminalManager>();
                let now = tmux_tabs_now(&app.state::<TmuxState>(), &owner, &|id| terminals.shell_pid(&owner, id).ok(), &tmux_client)?;
                let tabs: HashMap<u32, String> = now.into_iter().filter_map(|(id, session)| Some((id, session?))).collect();
                let active = tmux_client.list_active_pane_pids().unwrap_or_default();
                Ok(tmux_tab_ssh_hosts(&tabs, &active, &pane_ssh_host))
            })
            .await
            .unwrap_or_default();
            hosts.extend(tab_hosts);
        }
    }
    let host = focused.and_then(|id| hosts.get(&id));
    let now = window.title().ok();
    // A window this command never named stays as init_window / set_root left
    // it: the title is changed only to add the ssh part, or to take it away
    // (or, for an ssh root, to put the root's host back).
    let named_here = host.is_some() || now.as_deref().is_some_and(|t| t.contains(SSH_TITLE_SEPARATOR));
    if !named_here {
        return Ok(hosts);
    }
    // The window's root now, as the other windows see it (None while the
    // history picker is up): the name init_window and set_root give it.
    let root = {
        let wm = state.window_manager.lock().await;
        wm.window_roots().into_iter().find(|w| w.label == label).and_then(|w| w.root)
    };
    let title = window_title_with_ssh(&derive_window_title(root.as_deref()), window_ssh_host(root.as_deref(), host).as_ref());
    if now.as_deref() == Some(title.as_str()) {
        return Ok(hosts);
    }
    if let Err(e) = window.set_title(&title) {
        tracing::warn!("terminal_ssh_status: could not set the title of '{}': {}", label, e);
    }
    // set_root / a SwitchRoot may have changed the root (and set its title)
    // between the read above and set_title: this call's title would then name
    // the old root, and with the ssh part taken away nothing would put the new
    // name back. Read the root again and name the window after it if it moved
    // (with the new root's host when it is ssh). Only a call that set the
    // title can have overwritten the new name, so only it reads again.
    // The lock is not held across set_title (it waits for the main thread).
    let root_after = {
        let wm = state.window_manager.lock().await;
        wm.window_roots().into_iter().find(|w| w.label == label).and_then(|w| w.root)
    };
    if let Some(again) = title_after_root_change(
        root.as_deref(),
        root_after.as_deref(),
        window_ssh_host(root_after.as_deref(), host).as_ref(),
        Some(title.as_str()),
    ) {
        if let Err(e) = window.set_title(&again) {
            tracing::warn!("terminal_ssh_status: could not set the title of '{}': {}", label, e);
        }
    }
    Ok(hosts)
}
