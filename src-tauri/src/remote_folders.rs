//! The remote folder sheet of a Dashboard bound to a machine
//! (requirements.md #129 契約2): the path the sheet reads and the folders it
//! shows. Values only: nothing here reads or writes, the command
//! `commands::remote_folders::list_remote_folders` does the reading.
//!
//! - [`remote_folder_path`]: the path field, the start (`~`), up and down
//!   under one rule: `~` is the home, `//`, `.` and `..` are resolved as
//!   written, and what cannot be read is refused.
//! - [`remote_folder_names`]: of a listing, the folders to show (no hidden
//!   ones, no names with control characters or bidi direction controls), in
//!   name order ignoring case.

use serde::Serialize;

use crate::fs::entry::{Entry, FileKind};
use crate::git_root::normalized_parts;

/// The command that lists a folder of the bound machine.
pub const LIST_REMOTE_FOLDERS_COMMAND: &str = "list_remote_folders";

/// The longest path the sheet reads (bytes).
const REMOTE_FOLDER_PATH_MAX_BYTES: usize = 4096;

/// What `list_remote_folders` answers: the folder read (absolute) and the
/// names of the folders in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RemoteFolders {
    pub path: String,
    pub folders: Vec<String>,
}

/// The absolute path the sheet reads for `input` (requirements.md #129
/// 契約2 の 2・3): `""` and `"~"` → `home`; `"~/a"` → `a` under `home`; a
/// path from `/` as it is. `//` is one `/`, a trailing `/` is dropped, `.`
/// and `..` are resolved as written (never above `/`). A relative path,
/// `~user`, a control character, a result over 4096 bytes, or `~` with a
/// home that is not an absolute path → `Err`.
pub fn remote_folder_path(input: &str, home: &str) -> Result<String, String> {
    if input.chars().any(char::is_control) {
        return Err("The path has a control character.".to_string());
    }
    let joined = if input.is_empty() || input == "~" || input.starts_with("~/") {
        if !home.starts_with('/') || home.chars().any(char::is_control) {
            return Err("The home folder of this machine is not known.".to_string());
        }
        format!("{home}/{}", input.trim_start_matches('~'))
    } else if input.starts_with('/') {
        input.to_string()
    } else {
        return Err("Write a path from / or ~.".to_string());
    };
    let path = format!("/{}", normalized_parts(&joined).join("/"));
    if path.len() > REMOTE_FOLDER_PATH_MAX_BYTES {
        return Err("The path is too long.".to_string());
    }
    Ok(path)
}

/// The folders of `entries` the sheet shows (requirements.md #129 契約2 の
/// 2・契約4 の 1): folders only (no files, no links), no hidden ones (a name
/// from `.`), no name with a control character or a bidi direction control
/// (so a name cannot show in another order); in the order of the names in
/// lower case, then of the names as they are.
pub fn remote_folder_names(entries: &[Entry]) -> Vec<String> {
    let mut names: Vec<String> = entries
        .iter()
        .filter(|e| {
            e.kind == FileKind::Dir
                && !e.name.starts_with('.')
                && !e.name.chars().any(|c| c.is_control() || is_bidi_control(c))
        })
        .map(|e| e.name.clone())
        .collect();
    names.sort_by_cached_key(|name| (name.to_lowercase(), name.clone()));
    names
}

/// A character that changes the direction text shows in (LRE・RLE・PDF・LRO・
/// RLO, LRI・RLI・FSI・PDI, LRM・RLM, ALM). ZWNJ and ZWJ are not: they join
/// letters and emoji, and names need them.
fn is_bidi_control(c: char) -> bool {
    matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}' | '\u{061C}')
}
