//! Showing and hiding the Agents window (requirements.md #94 契約1).
//!
//! There is one Agents window for the whole app, labelled
//! [`AGENTS_WINDOW_LABEL`]. It is created the first time it is shown and only
//! hidden afterwards (the close button and Command + W hide it too, see
//! `lib.rs`), so it is never registered as a document window and never counts
//! toward "the last window" (契約1 (a-4)).

use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder, Window};

use super::window_state::{
    clamp_to_visible, default_agents_window_state_path, read_agents_window_state,
    write_agents_window_state, AgentsWindowState, Rect,
};
use super::{AGENTS_WINDOW_LABEL, AGENTS_WINDOW_ROUTE, AGENTS_WINDOW_STATE_EVENT, AGENTS_WINDOW_TITLE};

/// The size of a newly created Agents window (logical px), before the
/// window-state plugin restores the remembered one.
const DEFAULT_WIDTH: f64 = 440.0;
const DEFAULT_HEIGHT: f64 = 600.0;
const MIN_WIDTH: f64 = 320.0;
const MIN_HEIGHT: f64 = 240.0;

/// The remembered state (the default when there is no home or no file).
pub fn remembered_state() -> AgentsWindowState {
    default_agents_window_state_path()
        .map(|path| read_agents_window_state(&path))
        .unwrap_or_default()
}

/// Change the remembered state with `change` and write it back.
pub fn remember(change: impl FnOnce(&mut AgentsWindowState)) -> AgentsWindowState {
    let mut state = remembered_state();
    change(&mut state);
    if let Some(path) = default_agents_window_state_path() {
        if let Err(e) = write_agents_window_state(&path, &state) {
            tracing::warn!("agents: cannot write {}: {}", path.display(), e);
        }
    }
    state
}

/// Tell the Agents window its state (the pin follows it).
pub fn emit_window_state(app: &AppHandle, state: &AgentsWindowState) {
    if app.get_window(AGENTS_WINDOW_LABEL).is_none() {
        return;
    }
    if let Err(e) = app.emit_to(AGENTS_WINDOW_LABEL, AGENTS_WINDOW_STATE_EVENT, state) {
        tracing::warn!("agents: failed to send the window state: {}", e);
    }
}

/// Create the window when there is none (`WebviewWindowBuilder::new(app,
/// AGENTS_WINDOW_LABEL, …)`), else bring it back (`unminimize` → `show` →
/// `set_focus`). The remembered always-on-top is applied, `shown` is written
/// and the menu's check set.
pub fn show_agents_window(app: &AppHandle) -> tauri::Result<()> {
    let remembered = remembered_state();
    let window = match app.get_window(AGENTS_WINDOW_LABEL) {
        Some(window) => {
            window.unminimize()?;
            window.show()?;
            window.set_focus()?;
            window
        }
        None => {
            let window = WebviewWindowBuilder::new(app, AGENTS_WINDOW_LABEL, WebviewUrl::App(AGENTS_WINDOW_ROUTE.into()))
                .title(AGENTS_WINDOW_TITLE)
                .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
                .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
                .disable_drag_drop_handler()
                // The Web inspector only where devtools_menu is on (Issue #810).
                .devtools(crate::features::is_enabled(crate::features::DEVTOOLS_MENU))
                .build()?;
            window.set_focus()?;
            window.as_ref().window()
        }
    };
    window.set_always_on_top(remembered.always_on_top)?;
    let state = remember(|state| state.shown = true);
    crate::menu::sync_agents_item(app, true);
    emit_window_state(app, &state);
    if let Some(agents) = app.try_state::<super::AgentsState>() {
        agents.wake(true);
    }
    super::remote::wake_remote_pollers(app);
    super::state::publish(app);
    Ok(())
}

/// Hide the window (never close or destroy it), write `shown = false` and
/// clear the menu's check.
pub fn hide_agents_window(app: &AppHandle) {
    if let Some(window) = app.get_window(AGENTS_WINDOW_LABEL) {
        if let Err(e) = window.hide() {
            tracing::warn!("agents: failed to hide the window: {}", e);
        }
    }
    remember(|state| state.shown = false);
    crate::menu::sync_agents_item(app, false);
}

/// Window ▸ Agents: hide the window when it is shown, else show it in front.
pub fn toggle_agents_window(app: &AppHandle) {
    let shown = app
        .get_window(AGENTS_WINDOW_LABEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false));
    if shown {
        hide_agents_window(app);
    } else if let Err(e) = show_agents_window(app) {
        tracing::warn!("agents: failed to show the window: {}", e);
    }
}

/// At launch: show the window when it was shown last time. The window-state
/// plugin puts it back where it was; a place no screen shows any more is then
/// moved back with [`clamp_to_visible`].
pub fn restore_agents_window_at_launch(app: &AppHandle) {
    let remembered = remembered_state();
    if !remembered.shown {
        crate::menu::sync_agents_item(app, false);
        return;
    }
    if let Err(e) = show_agents_window(app) {
        tracing::warn!("agents: failed to restore the window: {}", e);
        return;
    }
    let Some(window) = app.get_window(AGENTS_WINDOW_LABEL) else {
        return;
    };
    let Some((current, screens)) = window_and_screens(&window) else {
        return;
    };
    let target = clamp_to_visible(current, &screens);
    if target != current {
        if (target.width, target.height) != (current.width, current.height) {
            if let Err(e) = window.set_size(LogicalSize::new(target.width, target.height)) {
                tracing::warn!("agents: failed to fit the window on screen: {}", e);
            }
        }
        if let Err(e) = window.set_position(LogicalPosition::new(target.x, target.y)) {
            tracing::warn!("agents: failed to move the window on screen: {}", e);
        }
    }
}

/// The window's frame and every screen's, in logical px.
fn window_and_screens(window: &Window) -> Option<(Rect, Vec<Rect>)> {
    let scale = window.scale_factor().ok()?;
    let position = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.outer_size().ok()?.to_logical::<f64>(scale);
    let current = Rect { x: position.x, y: position.y, width: size.width, height: size.height };
    let screens = window
        .available_monitors()
        .ok()?
        .iter()
        .map(|m| {
            let s = m.scale_factor();
            let p = m.position().to_logical::<f64>(s);
            let z = m.size().to_logical::<f64>(s);
            Rect { x: p.x, y: p.y, width: z.width, height: z.height }
        })
        .collect();
    Some((current, screens))
}
