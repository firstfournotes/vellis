//! `keyboard_shortcuts` command — the menu half of Help ▸ Keyboard Shortcuts
//! (requirements.md #130 契約3 の 1).
//!
//! Read from the menu bar as it is now, so the list cannot fall behind the
//! menu. The page adds the keys handled inside the window
//! (`src/lib/shortcuts`).

use tauri::AppHandle;

use crate::menu::{menu_shortcuts, MenuShortcutGroup};

#[tauri::command]
pub fn keyboard_shortcuts(app: AppHandle) -> Vec<MenuShortcutGroup> {
    app.menu().map(|menu| menu_shortcuts(&menu)).unwrap_or_default()
}
