//! What is remembered of the Agents window across launches (requirements.md
//! #94 契約1 (a-3)), and bringing an off-screen position back.
//!
//! The position and size belong to the window-state plugin
//! (`window::placement::tracks_window_state` lets `agents` through). Whether
//! the window was shown and whether it stays on top live in a small file next
//! to `settings.json`: `agents-window.json`, holding these two fields only.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// The file's name, in the folder of `settings.json`.
pub const AGENTS_WINDOW_STATE_FILENAME: &str = "agents-window.json";
/// The folder under the configuration home (the same as `settings.json`).
const CONFIG_DIR: &str = "vellis";

/// The two remembered fields. The default is hidden and not on top.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentsWindowState {
    pub shown: bool,
    pub always_on_top: bool,
}

/// Broken, not JSON or not an object → the default. Unknown keys are
/// ignored; a field that is not a bool is left at its default.
pub fn parse_agents_window_state(text: &str) -> AgentsWindowState {
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(text) else {
        return AgentsWindowState::default();
    };
    let flag = |key: &str| map.get(key).and_then(Value::as_bool).unwrap_or(false);
    AgentsWindowState { shown: flag("shown"), always_on_top: flag("always_on_top") }
}

/// `<xdg_config_home>/vellis/agents-window.json` when `xdg_config_home` is set
/// and not empty, else `<home>/.config/vellis/agents-window.json`; `None`
/// without a home.
pub fn agents_window_state_path(xdg_config_home: Option<&str>, home: Option<&Path>) -> Option<PathBuf> {
    if let Some(xdg) = xdg_config_home.filter(|x| !x.is_empty()) {
        return Some(PathBuf::from(xdg).join(CONFIG_DIR).join(AGENTS_WINDOW_STATE_FILENAME));
    }
    home.map(|h| h.join(".config").join(CONFIG_DIR).join(AGENTS_WINDOW_STATE_FILENAME))
}

/// [`agents_window_state_path`] fed from `$XDG_CONFIG_HOME` and the home
/// directory.
pub fn default_agents_window_state_path() -> Option<PathBuf> {
    let xdg = std::env::var_os("XDG_CONFIG_HOME");
    agents_window_state_path(xdg.as_deref().and_then(|x| x.to_str()), dirs::home_dir().as_deref())
}

/// The remembered state; a missing or unreadable file is the default.
pub fn read_agents_window_state(path: &Path) -> AgentsWindowState {
    std::fs::read_to_string(path)
        .map(|text| parse_agents_window_state(&text))
        .unwrap_or_default()
}

/// Write the two fields, creating the folder first.
pub fn write_agents_window_state(path: &Path, state: &AgentsWindowState) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut json = serde_json::to_string_pretty(state).map_err(std::io::Error::other)?;
    json.push('\n');
    std::fs::write(path, json)
}

/// A rectangle in logical pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// How much of a window must lie on a screen, both ways, to count as visible.
pub const MIN_VISIBLE_PX: f64 = 64.0;

fn overlap(a_start: f64, a_len: f64, b_start: f64, b_len: f64) -> f64 {
    (a_start + a_len).min(b_start + b_len) - a_start.max(b_start)
}

fn distance_to(screen: &Rect, x: f64, y: f64) -> f64 {
    let dx = if x < screen.x {
        screen.x - x
    } else if x > screen.x + screen.width {
        x - (screen.x + screen.width)
    } else {
        0.0
    };
    let dy = if y < screen.y {
        screen.y - y
    } else if y > screen.y + screen.height {
        y - (screen.y + screen.height)
    } else {
        0.0
    };
    (dx * dx + dy * dy).sqrt()
}

/// Bring an off-screen window back. A window that overlaps some screen by at
/// least [`MIN_VISIBLE_PX`] both ways stays where it is. Otherwise it goes to
/// the screen nearest its centre (the first one on a tie): shrunk to fit,
/// then moved inside. No screens → unchanged.
pub fn clamp_to_visible(window: Rect, screens: &[Rect]) -> Rect {
    if screens.is_empty() {
        return window;
    }
    let visible = screens.iter().any(|s| {
        overlap(window.x, window.width, s.x, s.width) >= MIN_VISIBLE_PX
            && overlap(window.y, window.height, s.y, s.height) >= MIN_VISIBLE_PX
    });
    if visible {
        return window;
    }
    let cx = window.x + window.width / 2.0;
    let cy = window.y + window.height / 2.0;
    let mut target = &screens[0];
    let mut best = distance_to(target, cx, cy);
    for screen in &screens[1..] {
        let d = distance_to(screen, cx, cy);
        if d < best {
            best = d;
            target = screen;
        }
    }
    let width = window.width.min(target.width);
    let height = window.height.min(target.height);
    let x = window.x.clamp(target.x, target.x + target.width - width);
    let y = window.y.clamp(target.y, target.y + target.height - height);
    Rect { x, y, width, height }
}
