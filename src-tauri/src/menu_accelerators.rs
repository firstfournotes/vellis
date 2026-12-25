//! The accelerators of the menu items, kept as the items are made
//! (requirements.md #130 契約3 の 1).
//!
//! Neither Tauri nor muda can say which accelerator an item carries: there is
//! only a setter. The types here stand in for the ones of `tauri::menu` where
//! `menu.rs` makes its items: each function makes the very same Tauri item and
//! writes the accelerator down under the item's id. Help ▸ Keyboard Shortcuts
//! walks the menu of the moment and asks [`accelerator_of`] for each item, so
//! what is written down here never decides *which* items are listed.
//!
//! The keys of the standard items (Hide, Undo, Copy, Minimize …) are the ones
//! muda gives them; tests/acceptance_req130_menu.rs compares every key with
//! the real NSMenu.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, MutexGuard};

use tauri::menu::{self, AboutMetadata, MenuId};
use tauri::{Manager, Runtime};

/// Item id → accelerator, in the spelling Tauri parses.
static ACCELERATORS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(Mutex::default);

fn accelerators() -> MutexGuard<'static, HashMap<String, String>> {
    ACCELERATORS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn remember(id: &MenuId, accelerator: Option<&str>) {
    let mut kept = accelerators();
    match accelerator {
        Some(accelerator) => kept.insert(id.as_ref().to_string(), accelerator.to_string()),
        None => kept.remove(id.as_ref()),
    };
}

/// The accelerator the item `id` was made with, `None` when it has none.
pub fn accelerator_of(id: &MenuId) -> Option<String> {
    accelerators().get(id.as_ref()).cloned()
}

/// Stands in for `tauri::menu::MenuItem`.
pub struct MenuItem;

impl MenuItem {
    pub fn with_id<R: Runtime, M: Manager<R>>(
        manager: &M,
        id: impl Into<MenuId>,
        text: impl AsRef<str>,
        enabled: bool,
        accelerator: Option<impl AsRef<str>>,
    ) -> tauri::Result<menu::MenuItem<R>> {
        let accelerator = accelerator.as_ref().map(|a| a.as_ref());
        let item = menu::MenuItem::with_id(manager, id, text, enabled, accelerator)?;
        remember(item.id(), accelerator);
        Ok(item)
    }
}

/// Stands in for `tauri::menu::CheckMenuItem`.
pub struct CheckMenuItem;

impl CheckMenuItem {
    pub fn with_id<R: Runtime, M: Manager<R>>(
        manager: &M,
        id: impl Into<MenuId>,
        text: impl AsRef<str>,
        enabled: bool,
        checked: bool,
        accelerator: Option<impl AsRef<str>>,
    ) -> tauri::Result<menu::CheckMenuItem<R>> {
        let accelerator = accelerator.as_ref().map(|a| a.as_ref());
        let item = menu::CheckMenuItem::with_id(manager, id, text, enabled, checked, accelerator)?;
        remember(item.id(), accelerator);
        Ok(item)
    }
}

/// Stands in for `tauri::menu::PredefinedMenuItem`.
pub struct PredefinedMenuItem;

/// Redo is the one standard item whose key depends on the OS (as in muda).
const REDO_ACCELERATOR: &str = if cfg!(target_os = "macos") { "CmdOrCtrl+Shift+Z" } else { "CmdOrCtrl+Y" };

macro_rules! standard_items {
    ($($name:ident => $accelerator:expr),* $(,)?) => {
        $(pub fn $name<R: Runtime, M: Manager<R>>(manager: &M, text: Option<&str>) -> tauri::Result<menu::PredefinedMenuItem<R>> {
            let item = menu::PredefinedMenuItem::$name(manager, text)?;
            remember(item.id(), $accelerator);
            Ok(item)
        })*
    };
}

impl PredefinedMenuItem {
    standard_items! {
        hide => Some("CmdOrCtrl+H"),
        hide_others => Some("CmdOrCtrl+Alt+H"),
        show_all => None,
        undo => Some("CmdOrCtrl+Z"),
        redo => Some(REDO_ACCELERATOR),
        cut => Some("CmdOrCtrl+X"),
        copy => Some("CmdOrCtrl+C"),
        paste => Some("CmdOrCtrl+V"),
        select_all => Some("CmdOrCtrl+A"),
        minimize => Some("CmdOrCtrl+M"),
    }

    pub fn about<R: Runtime, M: Manager<R>>(
        manager: &M,
        text: Option<&str>,
        metadata: Option<AboutMetadata<'_>>,
    ) -> tauri::Result<menu::PredefinedMenuItem<R>> {
        menu::PredefinedMenuItem::about(manager, text, metadata)
    }

    pub fn separator<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<menu::PredefinedMenuItem<R>> {
        menu::PredefinedMenuItem::separator(manager)
    }
}
