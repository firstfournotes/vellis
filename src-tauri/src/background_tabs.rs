//! Which tmux tabs show a background session (requirements.md #134): a tab
//! does when the selected pane of its tmux session is attached to one.
//!
//! One watch ([`start_watch`]) reads this for the window in front, while that
//! window has tmux tabs, and sends it [`BACKGROUND_TABS_EVENT`]: one machine
//! at a time, the names of its sessions whose selected pane is attached to a
//! background session. The page matches them with its tabs by machine and
//! name; nothing is kept with a tab (契約9). A read that failed or does not
//! know tells nothing, so the tabs stay as they were.
//!
//! The page of each window tells the machines of its tmux tabs
//! ([`TMUX_TAB_MACHINES_EVENT`]). The attached terminals do not tell them: a
//! tab attaches when it is first in front, and stays when its ssh ends.
//!
//! - This Mac: the attached panes are those of the Agents window's list
//!   ([`AgentsState::background_panes`]). The watch never runs `claude`: it
//!   asks the poll loop to read as often as for a shown panel
//!   ([`AgentsState::set_tabs_shown`]), and lists only the selected panes.
//! - An SSH machine: the attached panes are those of the Sessions panel's read
//!   ([`RemotePanelReads`]). While the panel of the window in front reads that
//!   machine, its reads are used and none is made here (契約8); otherwise the
//!   watch makes them, through the panel's own function. The selected panes
//!   come from one more fixed command.
//!
//! Each machine is read in a task of its own, never two at once, so a slow
//! machine holds up no other, and its answers arrive in the order read.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Listener, Manager, Runtime};

use crate::agent_panel::remote::{remote_read_fresh, RemotePanelReads, REMOTE_PANEL_READ_FRESH_MS};
use crate::agents::{local_tmux_client, now_ms, AgentsState, POLL_INTERVAL_SHOWN};
use crate::commands::agent_panel::read_ssh_root;
use crate::commands::tmux::{blocking, check_remote_host, run_remote, window_root, Root};
use crate::commands::AppState;
use crate::terminal::terminal_allowed;
use crate::tmux::remote::{parse_remote_active_panes, remote_tmux_failure_message, ssh_root_target, REMOTE_ACTIVE_PANES_COMMAND};
use crate::tmux::{TmuxClient, TmuxState};

/// Rust → the window in front: [`BackgroundTabs`]
/// (`BACKGROUND_TABS_EVENT` in `src/lib/layout/background-tabs.ts`).
pub const BACKGROUND_TABS_EVENT: &str = "background_tabs";

/// A document window → Rust: [`TmuxTabMachines`]. Same spelling as in
/// `src/lib/layout/tmux-tab-machines.ts`.
pub const TMUX_TAB_MACHINES_EVENT: &str = "tmux_tab_machines";

/// How often the watch looks at the windows (nothing is read then).
const LOOK_INTERVAL: Duration = Duration::from_millis(500);

/// The sessions of one machine whose selected pane is attached to a background
/// session.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BackgroundTabs {
    /// The machine as its tabs name it; `None` = this Mac.
    pub host: Option<String>,
    pub sessions: Vec<String>,
}

// ---------------------------------------------------------------------------
// What the tabs show (契約1)
// ---------------------------------------------------------------------------

/// The sessions (name → its selected pane) whose selected pane is one of
/// `background` (the panes attached to a background session), by name.
pub fn background_sessions(selected: &HashMap<String, i32>, background: &HashSet<i32>) -> Vec<String> {
    let mut names: Vec<String> =
        selected.iter().filter(|(_, pane)| background.contains(pane)).map(|(name, _)| name.clone()).collect();
    names.sort();
    names
}

/// Each session of this Mac's tmux → the process of its selected pane.
pub fn local_selected_panes(client: &TmuxClient) -> Result<HashMap<String, i32>, String> {
    client.list_selected_panes()
}

/// What to tell the windows of `host`; `None` (nothing is told) when the
/// selected panes could not be read or the attached ones are not known.
pub fn background_tabs_answer(
    host: Option<&str>,
    selected: Result<HashMap<String, i32>, String>,
    background: Option<HashSet<i32>>,
) -> Option<BackgroundTabs> {
    let sessions = background_sessions(&selected.ok()?, &background?);
    Some(BackgroundTabs { host: host.map(str::to_string), sessions })
}

// ---------------------------------------------------------------------------
// The machines of the tabs (契約8)
// ---------------------------------------------------------------------------

/// The machines of the tmux tabs of the window `label`, attached or not.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TmuxTabMachines {
    pub label: String,
    /// It has tabs of this Mac's tmux.
    pub local: bool,
    /// The machines of its other tmux tabs.
    pub hosts: Vec<String>,
}

/// What a page told; `None` when it cannot be read or is not from a document
/// window. The hosts are checked when they are read ([`read_machine`]).
pub fn read_tab_machines(payload: &str) -> Option<TmuxTabMachines> {
    serde_json::from_str(payload).ok().filter(|told: &TmuxTabMachines| terminal_allowed(&told.label))
}

/// Keep what the pages tell in [`TmuxState`].
pub fn listen_tab_machines<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    app.listen(TMUX_TAB_MACHINES_EVENT, move |event| {
        let Some(TmuxTabMachines { label, local, hosts }) = read_tab_machines(event.payload()) else {
            tracing::warn!("{}: ignored a payload", TMUX_TAB_MACHINES_EVENT);
            return;
        };
        if let Some(tmux) = handle.try_state::<TmuxState>() {
            tmux.set_tab_machines(&label, local, hosts);
        }
    });
}

// ---------------------------------------------------------------------------
// What to read, and when (契約8)
// ---------------------------------------------------------------------------

/// A document window, as the watch sees it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TabsWindow {
    pub label: String,
    pub focused: bool,
    /// Its Sessions panel is shown.
    pub panel_shown: bool,
    /// The machine of its ssh root (what that panel reads).
    pub root_host: Option<String>,
    /// It has tabs of this Mac's tmux.
    pub local_tabs: bool,
    /// The machines of its other tmux tabs.
    pub remote_hosts: Vec<String>,
}

/// One machine to read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TabsRead {
    /// `None` = this Mac.
    pub host: Option<String>,
    /// The windows to tell.
    pub windows: Vec<String>,
    /// A shown panel reads the agents of this machine already.
    pub by_panel: bool,
}

/// The machines of the tmux tabs of the windows in front: this Mac first, then
/// by name, each once. A window without a tmux tab, or out of focus, asks for
/// nothing.
pub fn tabs_reads(windows: &[TabsWindow]) -> Vec<TabsRead> {
    let focused = || windows.iter().filter(|w| w.focused);
    let mut hosts: Vec<Option<&String>> = focused()
        .flat_map(|w| w.local_tabs.then_some(None).into_iter().chain(w.remote_hosts.iter().map(Some)))
        .collect();
    // `None` (this Mac) sorts first.
    hosts.sort();
    hosts.dedup();
    let has_tabs = |w: &TabsWindow, host: Option<&String>| host.map_or(w.local_tabs, |host| w.remote_hosts.contains(host));
    hosts
        .into_iter()
        .map(|host| TabsRead {
            host: host.cloned(),
            windows: focused().filter(|w| has_tabs(w, host)).map(|w| w.label.clone()).collect(),
            by_panel: host.is_some() && focused().any(|w| w.panel_shown && w.root_host.as_ref() == host),
        })
        .collect()
}

/// The time from the end of a machine's read to its next one: the Sessions
/// panel's (`TMUX_REFRESH_INTERVAL_MS`, `TMUX_REMOTE_REFRESH_INTERVAL_MS`).
pub fn tabs_read_interval(host: Option<&str>) -> Duration {
    match host {
        None => POLL_INTERVAL_SHOWN,
        Some(_) => Duration::from_millis(REMOTE_PANEL_READ_FRESH_MS),
    }
}

/// Where the attached panes of an SSH machine come from this time.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RemoteSource {
    /// The read kept last.
    Kept,
    /// A read of its own.
    Read,
    /// Nothing yet: the panel's read is on its way, or failed.
    Wait,
}

/// A machine the panel reads (`by_panel`) is never read here: the kept read,
/// however old, or wait for one. Otherwise a kept read (made at `kept_at_ms`;
/// `None`: none that knows the panes) is used once, while fresh — `used_at_ms`
/// is when the one used last was made —, and else the machine is read.
pub fn remote_panes_source(by_panel: bool, kept_at_ms: Option<u64>, used_at_ms: Option<u64>, now_ms: u64) -> RemoteSource {
    match kept_at_ms {
        Some(_) if by_panel => RemoteSource::Kept,
        None if by_panel => RemoteSource::Wait,
        Some(at) if remote_read_fresh(at, now_ms) && used_at_ms.is_none_or(|used| at > used) => RemoteSource::Kept,
        _ => RemoteSource::Read,
    }
}

// ---------------------------------------------------------------------------
// The watch
// ---------------------------------------------------------------------------

/// What the watch remembers of a machine whose tabs are in front.
struct Machine {
    /// The read on its way; its answer is when the panes it used were read
    /// (an SSH machine's: [`remote_panes_source`]) and when it ended.
    running: Option<JoinHandle<(Option<u64>, Instant)>>,
    /// Not read again before this.
    due: Instant,
    /// The windows the last read was for.
    windows: Vec<String>,
    used_at_ms: Option<u64>,
}

impl Machine {
    fn new() -> Self {
        Machine { running: None, due: Instant::now(), windows: Vec::new(), used_at_ms: None }
    }

    /// Take the answer of a read that has ended.
    fn settle(&mut self, host: Option<&str>) {
        let Some(ended) = self.running.take_if(|running| running.inner().is_finished()) else {
            return;
        };
        let (used_at_ms, at) = tauri::async_runtime::block_on(ended).unwrap_or_else(|e| {
            tracing::warn!("background tabs: a read did not end: {}", e);
            (None, Instant::now())
        });
        self.used_at_ms = used_at_ms.or(self.used_at_ms);
        self.due = at + tabs_read_interval(host);
    }
}

/// Start the watch, on a thread of its own (asking a window for its focus
/// waits for the main thread).
pub fn start_watch(app: AppHandle) {
    let spawned = std::thread::Builder::new().name("background-tabs".into()).spawn(move || {
        let mut machines = HashMap::new();
        loop {
            std::thread::sleep(LOOK_INTERVAL);
            look(&app, &mut machines);
        }
    });
    if let Err(e) = spawned {
        tracing::warn!("background tabs: cannot start the watch: {}", e);
    }
}

/// One look: start the reads that are due. A machine no window in front asks
/// for is forgotten once its read has ended, so it is read at once when a
/// window comes to the front.
fn look(app: &AppHandle, machines: &mut HashMap<Option<String>, Machine>) {
    let reads = tabs_reads(&windows_with_tabs(app));
    ask_local_list(app, reads.iter().any(|read| read.host.is_none()));
    for (host, machine) in machines.iter_mut() {
        machine.settle(host.as_deref());
    }
    machines.retain(|host, machine| machine.running.is_some() || reads.iter().any(|read| read.host == *host));
    for read in reads {
        let machine = machines.entry(read.host.clone()).or_insert_with(Machine::new);
        // A window the last read was not for is told at once.
        let due = Instant::now() >= machine.due || read.windows.iter().any(|label| !machine.windows.contains(label));
        if machine.running.is_some() || !due {
            continue;
        }
        let windows = read.windows.clone();
        if let Some(running) = start_read(app, read, machine.used_at_ms) {
            machine.running = Some(running);
            machine.windows = windows;
        }
    }
}

/// 契約8: while tabs of this Mac are in front, the poll loop reads as often as
/// for a shown panel, from now on.
fn ask_local_list(app: &AppHandle, shown: bool) {
    let Some(agents) = app.try_state::<AgentsState>() else {
        return;
    };
    let starts = shown && !agents.tabs_shown();
    agents.set_tabs_shown(shown);
    if starts {
        agents.wake(false);
    }
}

/// The document windows with tmux tabs. Only those are asked for their focus,
/// and only what decides is looked up.
fn windows_with_tabs(app: &AppHandle) -> Vec<TabsWindow> {
    let (Some(tmux), Some(agents)) = (app.try_state::<TmuxState>(), app.try_state::<AgentsState>()) else {
        return Vec::new();
    };
    app.windows()
        .into_iter()
        .filter(|(label, _)| terminal_allowed(label))
        .filter_map(|(label, window)| {
            let (local_tabs, remote_hosts) = tmux.tab_machines_of(&label);
            if !local_tabs && remote_hosts.is_empty() {
                return None;
            }
            let focused = window.is_focused().unwrap_or(false);
            let panel_shown = focused && agents.panel_shown_in(&label);
            let root_host = if panel_shown && !remote_hosts.is_empty() { root_host_of(app, &label) } else { None };
            Some(TabsWindow { label, focused, panel_shown, root_host, local_tabs, remote_hosts })
        })
        .collect()
}

/// The machine of the window's ssh root.
fn root_host_of(app: &AppHandle, label: &str) -> Option<String> {
    let state = app.try_state::<AppState>()?;
    match tauri::async_runtime::block_on(window_root(&state, label)) {
        Root::Remote(root_uri) => ssh_root_target(&root_uri).ok().map(|(host, _)| host),
        Root::Local(_) | Root::None => None,
    }
}

/// Start reading the machine of `read` and telling its windows. `None`: there
/// is nothing to read yet.
fn start_read(app: &AppHandle, read: TabsRead, used_at_ms: Option<u64>) -> Option<JoinHandle<(Option<u64>, Instant)>> {
    let app = app.clone();
    let TabsRead { host, windows, by_panel } = read;
    let Some(host) = host else {
        return Some(tauri::async_runtime::spawn(async move {
            tell(&app, &windows, read_local(&app).await);
            (None, Instant::now())
        }));
    };
    let kept = app.try_state::<RemotePanelReads>()?.background_panes(&host);
    let kept = match remote_panes_source(by_panel, kept.as_ref().map(|(_, at)| *at), used_at_ms, now_ms()) {
        RemoteSource::Kept => kept,
        RemoteSource::Read => None,
        RemoteSource::Wait => return None,
    };
    Some(tauri::async_runtime::spawn(async move {
        let (answer, used_at_ms) = read_machine(&app, &host, &windows, kept).await;
        tell(&app, &windows, answer);
        (used_at_ms, Instant::now())
    }))
}

/// This Mac: its selected panes, and the attached panes of the last list.
async fn read_local(app: &AppHandle) -> Option<BackgroundTabs> {
    let app = app.clone();
    let read = move || {
        let selected = match local_tmux_client(&app) {
            Some(client) => local_selected_panes(&client),
            None => Err("tmux is not installed".to_string()),
        };
        let background = app.try_state::<AgentsState>().and_then(|agents| agents.background_panes());
        Ok(background_tabs_answer(None, selected, background))
    };
    blocking(read).await.ok().flatten()
}

/// An SSH machine: the attached panes — `kept` (and when they were read), or a
/// read through the panel's function — and its selected panes. With the answer,
/// when the attached panes used were read. The host comes from a page, so
/// nothing is read unless one of `windows` may use it, as for opening a tab, or
/// has a terminal attached there (opened before the window's root changed).
async fn read_machine(
    app: &AppHandle,
    host: &str,
    windows: &[String],
    kept: Option<(HashSet<i32>, u64)>,
) -> (Option<BackgroundTabs>, Option<u64>) {
    let state = app.state::<AppState>();
    let tmux = app.state::<TmuxState>();
    let mut allowed = false;
    for label in windows {
        allowed = allowed || tmux.has_terminal_on(label, host) || check_remote_host(host, &state, label).await.is_ok();
    }
    if !allowed {
        return (None, None);
    }
    let panes = match kept {
        Some(kept) => Some(kept),
        None => {
            let reads = app.state::<RemotePanelReads>();
            match read_ssh_root(host, &reads).await {
                Ok(_) => reads.background_panes(host),
                Err(_) => None,
            }
        }
    };
    let Some((background, read_at_ms)) = panes else {
        return (None, None);
    };
    let selected = run_remote(host, REMOTE_ACTIVE_PANES_COMMAND)
        .await
        .and_then(|stdout| parse_remote_active_panes(&stdout))
        .map_err(|failure| remote_tmux_failure_message(host, &failure));
    (background_tabs_answer(Some(host), selected, Some(background)), Some(read_at_ms))
}

/// Tell each of `windows` the answer; nothing without one.
fn tell(app: &AppHandle, windows: &[String], answer: Option<BackgroundTabs>) {
    let Some(answer) = answer else {
        return;
    };
    for label in windows {
        if let Err(e) = app.emit_to(label.as_str(), BACKGROUND_TABS_EVENT, &answer) {
            tracing::warn!("background tabs: could not tell {}: {}", label, e);
        }
    }
}
