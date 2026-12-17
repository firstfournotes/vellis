//! Showing the Usage window (requirements.md #104 追補a の A3・(j)).
//!
//! There is one Usage window for the whole app, labelled
//! [`USAGE_WINDOW_LABEL`], opened from the bars of the Agents window. It is
//! not a document window: it has no tabs and no terminals, is never
//! registered as a document window, never counts toward "the last window",
//! and is in no capability (it calls only the app's own commands that
//! `commands::gate` lets it call).

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use super::{USAGE_WINDOW_LABEL, USAGE_WINDOW_ROUTE, USAGE_WINDOW_TITLE};

/// The size of a newly created Usage window (logical px).
const DEFAULT_WIDTH: f64 = 760.0;
const DEFAULT_HEIGHT: f64 = 720.0;
const MIN_WIDTH: f64 = 480.0;
const MIN_HEIGHT: f64 = 360.0;

/// Bring the Usage window back when there is one (`unminimize` → `show` →
/// `set_focus`), else create it.
pub fn show_usage_window(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_window(USAGE_WINDOW_LABEL) {
        window.unminimize()?;
        window.show()?;
        window.set_focus()?;
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(app, USAGE_WINDOW_LABEL, WebviewUrl::App(USAGE_WINDOW_ROUTE.into()))
        .title(USAGE_WINDOW_TITLE)
        .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .disable_drag_drop_handler()
        // The Web inspector only where devtools_menu is on (Issue #810).
        .devtools(crate::features::is_enabled(crate::features::DEVTOOLS_MENU))
        .build()?;
    window.set_focus()?;
    Ok(())
}
