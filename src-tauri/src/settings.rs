//! The user's settings file (requirements.md #65 契約4〜8).
//!
//! `~/.config/vellis/settings.json` (or `$XDG_CONFIG_HOME/vellis/settings.json`)
//! holds the two exclude lists, written the way VS Code / Cursor write them:
//!
//! - `files.exclude`  — hidden from the tree **and** the search
//! - `search.exclude` — left out of the search only (on top of `files.exclude`)
//!
//! and the theme in use (requirements.md #56 契約 3): `appearance.theme`, the
//! name of a file in `themes/` next to this one (`"default"` = built in). The
//! theme itself is read and watched by `theme.rs`.
//!
//! Each is a dictionary "glob pattern → true / false". A key that is present
//! replaces its default entirely; a missing key keeps the default. The defaults
//! reproduce the exclusions that used to be hard-coded (the dot-name skip in
//! `list` and `search::EXCLUDED_DIR_NAMES`), so an untouched setup looks the
//! same as before.
//!
//! The folder is the one `cli_fix::default_config_path` uses for `agents.toml`:
//! "settings a person edits" live under `~/.config/vellis/`, "state the app
//! manages" under the app config dir (`history.rs`).
//!
//! Reading never fails: a broken file (or a broken key, or a broken line) falls
//! back to the defaults for the broken part and reports English warnings. Only
//! a save from inside Vellis shows them to the user (契約8) — or, when the
//! current editing is hidden, a save from another app that the theme watcher
//! sees (requirements.md #84 契約8); every other read only logs them.

use std::collections::{BTreeMap, HashMap};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde_json::Value;

use crate::search::EXCLUDED_DIR_NAMES;

/// File name of the settings file (next to `agents.toml`).
pub const SETTINGS_FILENAME: &str = "settings.json";
/// Key of the list hidden from the tree and the search.
pub const FILES_EXCLUDE_KEY: &str = "files.exclude";
/// Key of the list left out of the search only.
pub const SEARCH_EXCLUDE_KEY: &str = "search.exclude";
/// Key of the theme in use (requirements.md #56 契約 3).
pub const APPEARANCE_THEME_KEY: &str = "appearance.theme";
/// Key of the colours of the terminal alone (Issue #970): `"app"` follows the
/// app's appearance, `"light"` / `"dark"` pin the terminal to that side.
pub const APPEARANCE_TERMINAL_THEME_KEY: &str = "appearance.terminalTheme";
/// The values of [`APPEARANCE_TERMINAL_THEME_KEY`], in the order of the menu
/// (View ▸ Appearance ▸ Terminal). Must match `TERMINAL_THEMES` in
/// `src/lib/terminal-theme.ts`.
pub const TERMINAL_THEMES: [&str; 3] = ["app", "light", "dark"];

/// `mode` as one of [`TERMINAL_THEMES`] (lowercase only), `None` otherwise.
pub(crate) fn known_terminal_theme(mode: &str) -> Option<&'static str> {
    TERMINAL_THEMES.iter().copied().find(|known| *known == mode)
}
/// Event sent to every window after Vellis saved `settings.json`
/// (契約7). Must match `SETTINGS_CHANGED_EVENT` in `src/lib/settings.ts`.
pub const SETTINGS_CHANGED_EVENT: &str = "settings_changed";
/// Key of the ssh hosts the Agents window watches (requirements.md #94
/// 契約15 (s1)): an array of `[user@]host[:port]`, in the order chosen.
pub const REMOTE_HOSTS_KEY: &str = "agents.remoteHosts";
/// The longest host the key may hold (characters).
pub const MAX_REMOTE_HOST_LEN: usize = 255;
/// The most hosts written at once (契約12: a list taken over IPC is bounded).
pub const MAX_REMOTE_HOSTS: usize = 32;

/// Folder under the config home (the same `vellis` folder as `cli_fix`).
const SETTINGS_DIR: &str = "vellis";

/// Default `files.exclude` (契約5): every dot name (the old rule of `list`),
/// plus `.git`, `.DS_Store` and `.vellis` (the snapshot folder of #48, 追補a),
/// which stay hidden when `**/.*` is turned off.
const DEFAULT_FILES_EXCLUDE: &[&str] = &["**/.*", "**/.git", "**/.DS_Store", "**/.vellis"];

/// What "Settings…" writes when the file is missing (契約6). The example in
/// req-65.md plus the `**/.vellis` line of 追補a, with `appearance.theme`
/// first so the key can be found (requirements.md #56, theme-architecture
/// (s)); it reads back as `Settings::default()` with no warnings (checked by
/// the acceptance tests, so it cannot drift from the constants above).
const DEFAULT_SETTINGS_JSON: &str = r#"{
  "appearance.theme": "default",
  "files.exclude": {
    "**/.*": true,
    "**/.git": true,
    "**/.DS_Store": true,
    "**/.vellis": true
  },
  "search.exclude": {
    "**/node_modules": true,
    "**/target": true,
    "**/dist": true,
    "**/build": true,
    "**/.git": true,
    "**/.svelte-kit": true
  }
}
"#;

/// One exclude list: pattern → `true` (exclude) / `false` (line turned off).
pub type ExcludeMap = BTreeMap<String, bool>;

/// The settings the app uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Settings {
    pub files_exclude: ExcludeMap,
    pub search_exclude: ExcludeMap,
    /// `appearance.theme` as written (requirements.md #56 契約 3). Whether the
    /// theme exists and is usable is `theme.rs`'s to decide.
    pub appearance_theme: String,
}

impl Default for Settings {
    /// 契約5: `files.exclude` = [`DEFAULT_FILES_EXCLUDE`], `search.exclude` =
    /// `**/<name>` for each of [`EXCLUDED_DIR_NAMES`]. All lines are `true`.
    /// `appearance.theme` = the built-in theme.
    fn default() -> Self {
        Self {
            files_exclude: DEFAULT_FILES_EXCLUDE.iter().map(|p| (p.to_string(), true)).collect(),
            search_exclude: EXCLUDED_DIR_NAMES
                .iter()
                .map(|name| (format!("**/{name}"), true))
                .collect(),
            appearance_theme: crate::theme::DEFAULT_THEME_NAME.to_string(),
        }
    }
}

impl Settings {
    /// The `files.exclude` patterns in effect (value `true`).
    pub fn active_files_exclude(&self) -> Vec<&str> {
        active(&self.files_exclude)
    }

    /// The `search.exclude` patterns in effect (value `true`).
    pub fn active_search_exclude(&self) -> Vec<&str> {
        active(&self.search_exclude)
    }
}

fn active(map: &ExcludeMap) -> Vec<&str> {
    map.iter().filter(|(_, on)| **on).map(|(pattern, _)| pattern.as_str()).collect()
}

/// The settings read, and what was wrong with them (English, one entry per
/// problem; empty when nothing was wrong).
#[derive(Clone, Debug)]
pub struct LoadedSettings {
    pub settings: Settings,
    pub warnings: Vec<String>,
}

impl LoadedSettings {
    fn defaults_with(warnings: Vec<String>) -> Self {
        Self { settings: Settings::default(), warnings }
    }
}

/// Read settings from `text` (契約4・8). Never panics, never errors:
///
/// - not JSON / not an object → both lists default, with a warning
/// - a key whose value is not an object → that list defaults, with a warning
/// - a line whose value is not true/false → that line is dropped, with a warning
/// - a present key replaces its default entirely; a missing key keeps it
/// - `appearance.theme` that is not a string → `"default"`, with a warning
/// - unknown keys are ignored silently
pub fn parse_settings(text: &str) -> LoadedSettings {
    let both = format!("{FILES_EXCLUDE_KEY}, {SEARCH_EXCLUDE_KEY}");
    let value: Value = match serde_json::from_str(text) {
        Ok(value) => value,
        Err(e) => {
            return LoadedSettings::defaults_with(vec![format!(
                "Settings file is not valid JSON ({e}); using defaults for: {both}"
            )]);
        }
    };
    let Some(object) = value.as_object() else {
        return LoadedSettings::defaults_with(vec![format!(
            "Settings file must be a JSON object; using defaults for: {both}"
        )]);
    };

    let defaults = Settings::default();
    let mut warnings = Vec::new();
    let files_exclude =
        read_exclude_map(object, FILES_EXCLUDE_KEY, defaults.files_exclude, &mut warnings);
    let search_exclude =
        read_exclude_map(object, SEARCH_EXCLUDE_KEY, defaults.search_exclude, &mut warnings);
    let appearance_theme = appearance_theme_of(object).unwrap_or_else(|warning| {
        warnings.push(warning);
        defaults.appearance_theme
    });
    LoadedSettings {
        settings: Settings { files_exclude, search_exclude, appearance_theme },
        warnings,
    }
}

/// `appearance.theme` of a settings object: the string written, `"default"`
/// when the key is missing, or the warning when it is not a string. Shared by
/// [`parse_settings`] and the theme resolution (`theme::resolve_theme`), so the
/// key is read one way only.
pub fn appearance_theme_of(object: &serde_json::Map<String, Value>) -> Result<String, String> {
    match object.get(APPEARANCE_THEME_KEY) {
        None => Ok(crate::theme::DEFAULT_THEME_NAME.to_string()),
        Some(Value::String(name)) => Ok(name.clone()),
        Some(_) => Err(format!(
            "Settings file has errors; using the default theme (the value of {APPEARANCE_THEME_KEY} must be a string)"
        )),
    }
}

/// `appearance.terminalTheme` of a settings object (Issue #970): one of
/// [`TERMINAL_THEMES`] as written (lowercase only), `"app"` when the key is
/// missing, or the warning when it is not a string or not one of the three.
/// The caller uses `"app"` on a warning, like [`appearance_theme_of`].
pub fn terminal_theme_of(object: &serde_json::Map<String, Value>) -> Result<String, String> {
    match object.get(APPEARANCE_TERMINAL_THEME_KEY) {
        None => Ok(TERMINAL_THEMES[0].to_string()),
        Some(Value::String(mode)) if known_terminal_theme(mode).is_some() => Ok(mode.clone()),
        Some(_) => Err(format!(
            "Settings file has errors; the terminal follows the app (the value of {APPEARANCE_TERMINAL_THEME_KEY} must be \"app\", \"light\" or \"dark\")"
        )),
    }
}

fn read_exclude_map(
    object: &serde_json::Map<String, Value>,
    key: &str,
    default: ExcludeMap,
    warnings: &mut Vec<String>,
) -> ExcludeMap {
    match object.get(key) {
        None => default,
        Some(Value::Object(dict)) => {
            let mut map = ExcludeMap::new();
            for (pattern, value) in dict {
                match value.as_bool() {
                    Some(on) => {
                        map.insert(pattern.clone(), on);
                    }
                    None => warnings.push(format!(
                        "Settings file has errors; ignoring \"{pattern}\" in {key} (the value must be true or false)"
                    )),
                }
            }
            map
        }
        Some(_) => {
            warnings.push(format!(
                "Settings file has errors; using defaults for: {key} (the value must be an object of \"pattern\": true/false)"
            ));
            default
        }
    }
}

/// Read settings from `path`. A missing file is the defaults with no warning;
/// a file that cannot be read is the defaults with a warning.
pub fn read_settings(path: &Path) -> LoadedSettings {
    match std::fs::read_to_string(path) {
        Ok(text) => parse_settings(&text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => LoadedSettings::defaults_with(Vec::new()),
        Err(e) => LoadedSettings::defaults_with(vec![format!(
            "Settings file could not be read ({e}); using defaults for: {FILES_EXCLUDE_KEY}, {SEARCH_EXCLUDE_KEY}"
        )]),
    }
}

/// Read the user's settings file (defaults when there is none). Read at the
/// point of use — each listing and each search (契約7) — so every window sees
/// the latest file. Warnings are only logged here (契約8).
pub fn load_settings() -> LoadedSettings {
    let loaded = match default_settings_path() {
        Some(path) => read_settings(&path),
        None => LoadedSettings::defaults_with(Vec::new()),
    };
    for warning in &loaded.warnings {
        tracing::warn!("{warning}");
    }
    loaded
}

/// Where the settings file lives (契約4): `<xdg_config_home>/vellis/settings.json`
/// when `xdg_config_home` is set and non-empty, else
/// `<home>/.config/vellis/settings.json`; `None` without a home either.
/// The same folder and the same decision as `cli_fix::default_config_path`.
pub fn settings_path(xdg_config_home: Option<&str>, home: Option<&Path>) -> Option<PathBuf> {
    if let Some(xdg) = xdg_config_home.filter(|x| !x.is_empty()) {
        return Some(PathBuf::from(xdg).join(SETTINGS_DIR).join(SETTINGS_FILENAME));
    }
    home.map(|h| h.join(".config").join(SETTINGS_DIR).join(SETTINGS_FILENAME))
}

/// [`settings_path`] fed from `$XDG_CONFIG_HOME` and the home directory.
pub fn default_settings_path() -> Option<PathBuf> {
    let xdg = std::env::var_os("XDG_CONFIG_HOME");
    settings_path(xdg.as_deref().and_then(|x| x.to_str()), dirs::home_dir().as_deref())
}

/// Whether `path` is the user's settings file (how `save_document` tells a
/// settings save apart). Compared through `canonicalize` when both exist, so a
/// symlinked `~/.config` still matches the canonical path a save resolves to.
pub fn is_settings_file(path: &Path) -> bool {
    let Some(settings) = default_settings_path() else {
        return false;
    };
    if path == settings {
        return true;
    }
    match (std::fs::canonicalize(path), std::fs::canonicalize(&settings)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// After `settings.json` changed (requirements.md #65 契約7・8): validate the
/// file, tell every window to re-list its tree, and show the warnings once —
/// from here, not from each window, so N windows do not mean N dialogs. A
/// broken file is never rewritten; the tree and the search run on the defaults
/// for the broken part until the user fixes it.
///
/// Called after a save inside Vellis (`save_document`) and — when the current
/// editing is hidden, so the file is edited in another app — by the theme
/// watcher when the file's text changed (requirements.md #84 契約8・(g)).
pub fn announce_changed(app: &tauri::AppHandle<tauri::Wry>, path: &Path) {
    use tauri::Emitter;
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

    let loaded = read_settings(path);
    if let Err(e) = app.emit(SETTINGS_CHANGED_EVENT, ()) {
        tracing::warn!("settings_changed emit failed: {e}");
    }
    // The Agents window's ssh hosts follow the file (requirements.md #94
    // 契約15 (s1)): added hosts start, removed ones stop.
    crate::agents::remote::remote_hosts_changed(app);
    if !loaded.warnings.is_empty() {
        for warning in &loaded.warnings {
            tracing::warn!("{warning}");
        }
        app.dialog()
            .message(loaded.warnings.join("\n\n"))
            .title("Vellis Settings")
            .kind(MessageDialogKind::Warning)
            .show(|_| {});
    }
}

/// The JSON "Settings…" writes when the file is missing: the three keys with
/// their defaults, and nothing else.
pub fn default_settings_json() -> String {
    DEFAULT_SETTINGS_JSON.to_string()
}

/// 契約6: when `path` does not exist, create its parent folders and write
/// [`default_settings_json`] (`Ok(true)`). When it exists — even broken, even
/// as a dangling symlink — leave it byte for byte as it is (`Ok(false)`).
pub fn ensure_settings_file(path: &Path) -> std::io::Result<bool> {
    if std::fs::symlink_metadata(path).is_ok() {
        return Ok(false);
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    // `create_new` so a file that appeared in the meantime is never overwritten.
    let mut file = match std::fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => return Ok(false),
        Err(e) => return Err(e),
    };
    file.write_all(default_settings_json().as_bytes())?;
    Ok(true)
}

// ---------------------------------------------------------------------------
// agents.remoteHosts (requirements.md #94 契約15 (s1))
// ---------------------------------------------------------------------------

/// The ssh hosts of `agents.remoteHosts`, and what was wrong with the key
/// (English, one entry per problem).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct RemoteHostsSetting {
    pub hosts: Vec<String>,
    pub warnings: Vec<String>,
}

/// Read `agents.remoteHosts` of a settings object the way the rest of the file
/// is read (only the broken part falls back): no key → no hosts, no warning;
/// not an array → no hosts and one warning; an element that is not a string,
/// not a host to connect to (`fs::ssh_config::is_valid_host_target`: empty,
/// over 255 characters, not ASCII (#1038), white space, a wildcard, a bad shape) or a repeat of
/// an earlier one is dropped with one warning each. The rest keep the array's
/// order. The settings file is not trusted: a dropped element or host is
/// quoted in its warning without control characters and the characters that
/// change the direction of the text, cut after 80 characters (#1042, the same
/// as the errors of `agents::remote::normalize_remote_hosts`).
pub fn remote_hosts_of(object: &serde_json::Map<String, Value>) -> RemoteHostsSetting {
    let mut setting = RemoteHostsSetting::default();
    let items = match object.get(REMOTE_HOSTS_KEY) {
        None => return setting,
        Some(Value::Array(items)) => items,
        Some(_) => {
            setting.warnings.push(format!(
                "Settings file has errors; ignoring {REMOTE_HOSTS_KEY} (the value must be an array of host names)"
            ));
            return setting;
        }
    };
    for item in items {
        let Some(host) = item.as_str() else {
            setting.warnings.push(format!(
                "Settings file has errors; ignoring {} in {REMOTE_HOSTS_KEY} (each host must be a string)",
                clip_for_warning(&item.to_string())
            ));
            continue;
        };
        if !crate::fs::ssh_config::is_valid_host_target(host) {
            setting.warnings.push(format!(
                "Settings file has errors; ignoring \"{}\" in {REMOTE_HOSTS_KEY} (a host is written [user@]host[:port] using only ASCII characters, at most {MAX_REMOTE_HOST_LEN} characters, without spaces or wildcards)",
                clip_for_warning(host)
            ));
            continue;
        }
        if setting.hosts.iter().any(|h| h == host) {
            setting.warnings.push(format!(
                "Settings file has errors; ignoring the second \"{host}\" in {REMOTE_HOSTS_KEY}"
            ));
            continue;
        }
        setting.hosts.push(host.to_string());
    }
    setting
}

/// Untrusted text (a host) quoted in a warning: control characters and the
/// characters that change the direction of the text dropped
/// (`agents::table::sanitize_untrusted_text`), cut after 80 characters
/// (counted after dropping) with `...` (the warnings stay plain ASCII when the
/// host is).
pub(crate) fn clip_for_warning(host: &str) -> String {
    let clean = crate::agents::table::sanitize_untrusted_text(host);
    if clean.chars().count() <= 80 {
        return clean;
    }
    let mut out: String = clean.chars().take(80).collect();
    out.push_str("...");
    out
}

/// [`remote_hosts_of`] of a settings text. Not JSON or not an object → no
/// hosts, one warning.
pub fn parse_remote_hosts(settings_text: &str) -> RemoteHostsSetting {
    let value: Value = match serde_json::from_str(settings_text) {
        Ok(value) => value,
        Err(e) => {
            return RemoteHostsSetting {
                hosts: Vec::new(),
                warnings: vec![format!(
                    "Settings file is not valid JSON ({e}); using no hosts for: {REMOTE_HOSTS_KEY}"
                )],
            };
        }
    };
    match value.as_object() {
        Some(object) => remote_hosts_of(object),
        None => RemoteHostsSetting {
            hosts: Vec::new(),
            warnings: vec![format!(
                "Settings file must be a JSON object; using no hosts for: {REMOTE_HOSTS_KEY}"
            )],
        },
    }
}

/// [`parse_remote_hosts`] of the file at `path`. A missing file is no hosts
/// with no warning; a file that cannot be read is no hosts with a warning.
pub fn read_remote_hosts(path: &Path) -> RemoteHostsSetting {
    match std::fs::read_to_string(path) {
        Ok(text) => parse_remote_hosts(&text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => RemoteHostsSetting::default(),
        Err(e) => RemoteHostsSetting {
            hosts: Vec::new(),
            warnings: vec![format!(
                "Settings file could not be read ({e}); using no hosts for: {REMOTE_HOSTS_KEY}"
            )],
        },
    }
}

/// `settings_text` with `agents.remoteHosts` set to `hosts` and nothing else
/// changed, the way View ▸ Appearance writes the theme: the other keys keep
/// their order (`preserve_order`), the key keeps its place when it is there
/// and is added last when it is not, the output is `to_string_pretty` with a
/// newline at the end. `hosts` is written as given (the caller checks it with
/// `agents::remote::normalize_remote_hosts`). A text that is not a JSON object
/// is an `Err` — it is never rewritten (要件#65 契約8).
pub fn replace_remote_hosts(settings_text: &str, hosts: &[String]) -> Result<String, String> {
    let value: Value = serde_json::from_str(settings_text).map_err(|e| {
        format!("Settings file is not valid JSON ({e}); fix it before choosing machines")
    })?;
    let Value::Object(mut object) = value else {
        return Err("Settings file must be a JSON object; fix it before choosing machines".to_string());
    };
    let list = Value::Array(hosts.iter().map(|h| Value::String(h.clone())).collect());
    match object.get_mut(REMOTE_HOSTS_KEY) {
        Some(slot) => *slot = list,
        None => {
            object.insert(REMOTE_HOSTS_KEY.to_string(), list);
        }
    }
    let mut text = serde_json::to_string_pretty(&Value::Object(object))
        .map_err(|e| format!("Settings file could not be written ({e})"))?;
    text.push('\n');
    Ok(text)
}

/// [`replace_remote_hosts`] on the file at `path`. A missing file is created
/// with its folders, holding the template of Settings… with the key added. A
/// broken file is an `Err` and stays byte for byte as it was.
pub fn set_remote_hosts(path: &Path, hosts: &[String]) -> Result<(), String> {
    if std::fs::symlink_metadata(path).is_err() {
        let text = replace_remote_hosts(&default_settings_json(), hosts)?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Settings folder could not be created ({e})"))?;
        }
        // `create_new` so a file that appeared in the meantime is never overwritten.
        match std::fs::OpenOptions::new().write(true).create_new(true).open(path) {
            Ok(mut file) => {
                return file
                    .write_all(text.as_bytes())
                    .map_err(|e| format!("Settings file could not be written ({e})"));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(format!("Settings file could not be written ({e})")),
        }
    }
    let current = std::fs::read_to_string(path)
        .map_err(|e| format!("Settings file could not be read ({e})"))?;
    let text = replace_remote_hosts(&current, hosts)?;
    std::fs::write(path, text).map_err(|e| format!("Settings file could not be written ({e})"))
}

/// What a window changed, applied to the latest list (Issue #1041): `hosts`
/// is the list the window saves, `base` the list it read when its sheet
/// opened, `latest` the list in the file now. The hosts removed (in `base`,
/// not in `hosts`) leave `latest`, which otherwise keeps its order; the hosts
/// added (in `hosts`, not in `base`) go after it in the order of `hosts`,
/// never twice. What another window added or removed meanwhile stays as it
/// is, and a reordering alone is not a change.
pub fn apply_remote_hosts_change(latest: &[String], base: &[String], hosts: &[String]) -> Vec<String> {
    let mut out: Vec<String> = latest
        .iter()
        .filter(|h| hosts.contains(h) || !base.contains(h))
        .cloned()
        .collect();
    for host in hosts {
        if !base.contains(host) && !out.contains(host) {
            out.push(host.clone());
        }
    }
    out
}

/// The list of `agents.remoteHosts` each window last read (Issue #1041), by
/// window label, so that a save writes only what that window changed. Only a
/// read (`agents_ssh_hosts`) moves a window's base; a save never does. One
/// lock covers the bases and every save (read, apply, write), so two windows
/// saving at once both keep what they added. In memory only.
#[derive(Default)]
pub struct RemoteHostsBases {
    bases: Mutex<HashMap<String, Vec<String>>>,
}

impl RemoteHostsBases {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Vec<String>>> {
        self.bases.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The window `label` read `selected`: its base from now on.
    pub fn remember(&self, label: &str, selected: &[String]) {
        self.lock().insert(label.to_string(), selected.to_vec());
    }

    /// The window `label` is gone: it has no base any more.
    pub fn forget(&self, label: &str) {
        self.lock().remove(label);
    }

    /// Save `hosts` for the window `label` to the file at `path`: the latest
    /// list is read, the window's change against its base applied to it (a
    /// window with no base saves `hosts` as the whole list, as before), the
    /// result checked with `agents::remote::normalize_remote_hosts` and handed
    /// to `write`. Answers the list written. On an `Err` nothing is written by
    /// this function and the base stays as it was.
    pub fn save(
        &self,
        path: &Path,
        label: &str,
        hosts: &[String],
        write: impl FnOnce(&Path, &[String]) -> Result<(), String>,
    ) -> Result<Vec<String>, String> {
        let bases = self.lock();
        let merged = match bases.get(label) {
            Some(base) => apply_remote_hosts_change(&read_remote_hosts(path).hosts, base, hosts),
            None => hosts.to_vec(),
        };
        let merged = crate::agents::remote::normalize_remote_hosts(&merged)?;
        write(path, &merged)?;
        Ok(merged)
    }
}
