//! The `Host` names of `~/.ssh/config`, for the Agents window's Machines
//! sheet (requirements.md #94 契約15 (s1)), and the check of one host to
//! connect to (`[user@]host[:port]`, the way an ssh root is written).
//!
//! Only the names on `Host` lines are read: patterns (`*`, `?`) and negations
//! (`!`) are left out, and nothing else of the file is used here — how a name
//! is reached (`HostName`, `User`, `Port`, keys) stays `ssh -G`'s job in
//! `fs::ssh`. Compiled whatever the features: the settings check uses it too.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use crate::settings::MAX_REMOTE_HOST_LEN;

/// The file in the ssh folder.
pub const SSH_CONFIG_FILENAME: &str = "config";

/// How deep `Include` is followed (a guard against a file that includes
/// itself).
const MAX_INCLUDE_DEPTH: usize = 8;

/// A `Host` name that can be offered: not empty, ASCII only, no `*` / `?` /
/// `!`, at most [`MAX_REMOTE_HOST_LEN`] characters. A name with a character
/// that is not ASCII (Japanese, full-width forms, an IDN, an invisible
/// U+200B…) is left out (Issue #1038): OpenSSH refuses such a name under a
/// UTF-8 locale and takes it without one, so it is not offered or saved.
pub fn is_selectable_host_name(name: &str) -> bool {
    !name.is_empty()
        && name.is_ascii()
        && !name.contains(['*', '?', '!'])
        && name.chars().count() <= MAX_REMOTE_HOST_LEN
}

/// One host to connect to, as the setting holds it: a selectable name with no
/// white space or control characters, shaped `[user@]host[:port]` (user and
/// host not empty, at most one `@` and one `:`, the port a number 1–65535).
/// No `/`, so no `ssh://` either.
pub fn is_valid_host_target(target: &str) -> bool {
    if !is_selectable_host_name(target) {
        return false;
    }
    if target.chars().any(|c| c.is_whitespace() || c.is_control() || c == '/') {
        return false;
    }
    let (user, rest) = match target.split_once('@') {
        Some((user, rest)) => (Some(user), rest),
        None => (None, target),
    };
    if let Some(user) = user {
        if user.is_empty() || user.contains(':') || rest.contains('@') {
            return false;
        }
    }
    let (host, port) = match rest.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    if host.is_empty() {
        return false;
    }
    match port {
        None => true,
        Some(port) => {
            !port.is_empty()
                && port.chars().all(|c| c.is_ascii_digit())
                && port.parse::<u32>().is_ok_and(|n| (1..=65535).contains(&n))
        }
    }
}

/// A config line split into its keyword and the rest (`Key value`,
/// `Key=value`, `Key = value`). `None` for an empty line or a comment.
fn keyword_and_rest(line: &str) -> Option<(&str, &str)> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let end = line.find(|c: char| c.is_whitespace() || c == '=').unwrap_or(line.len());
    let keyword = &line[..end];
    let mut rest = line[end..].trim_start();
    if let Some(after) = rest.strip_prefix('=') {
        rest = after.trim_start();
    }
    Some((keyword, rest))
}

/// The arguments of a line, quotes around one taken off.
fn arguments(rest: &str) -> impl Iterator<Item = &str> {
    rest.split_whitespace().map(|word| word.trim_matches('"')).filter(|word| !word.is_empty())
}

fn collect_names(
    text: &str,
    resolve_include: &dyn Fn(&str) -> Vec<String>,
    depth: usize,
    seen: &mut HashSet<String>,
    out: &mut Vec<String>,
) {
    for line in text.lines() {
        let Some((keyword, rest)) = keyword_and_rest(line) else {
            continue;
        };
        if keyword.eq_ignore_ascii_case("host") {
            for name in arguments(rest) {
                if is_selectable_host_name(name) && seen.insert(name.to_string()) {
                    out.push(name.to_string());
                }
            }
        } else if keyword.eq_ignore_ascii_case("include") && depth < MAX_INCLUDE_DEPTH {
            // Every token of the line is resolved first, then the bodies are
            // read in that order, where the line stands.
            let bodies: Vec<String> = arguments(rest).flat_map(resolve_include).collect();
            for body in bodies {
                collect_names(&body, resolve_include, depth + 1, seen, out);
            }
        }
    }
}

/// The `Host` names of `config_text` in the order they appear, each once, the
/// patterns and negations left out. `Match` lines and comments give no name;
/// `Include` is not followed (see [`ssh_config_host_names_with_includes`]).
pub fn ssh_config_host_names(config_text: &str) -> Vec<String> {
    ssh_config_host_names_with_includes(config_text, &|_| Vec::new())
}

/// [`ssh_config_host_names`] with each `Include <token…>` replaced, where it
/// stands, by the names of the texts `resolve_include(token)` gives (nested
/// up to 8 levels). A name is kept once over all the files.
pub fn ssh_config_host_names_with_includes(
    config_text: &str,
    resolve_include: &dyn Fn(&str) -> Vec<String>,
) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    collect_names(config_text, resolve_include, 0, &mut seen, &mut out);
    out
}

/// Whether `name` matches `pattern`, where `*` stands for any run of
/// characters (the only wildcard read here).
fn star_match(pattern: &str, name: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == name;
    }
    let (first, last) = (parts[0], parts[parts.len() - 1]);
    if !name.starts_with(first) || name.len() < first.len() + last.len() || !name.ends_with(last) {
        return false;
    }
    let mut rest = &name[first.len()..name.len() - last.len()];
    for middle in &parts[1..parts.len() - 1] {
        match rest.find(middle) {
            Some(at) => rest = &rest[at + middle.len()..],
            None => return false,
        }
    }
    true
}

/// The files an `Include` token names: `~/` from the home folder, an absolute
/// path as it is, a relative one under `ssh_dir`. A `*` in the last element
/// matches the folder's files, in name order.
fn include_files(token: &str, ssh_dir: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let path = if let Some(rest) = token.strip_prefix("~/") {
        match home {
            Some(home) => home.join(rest),
            None => return Vec::new(),
        }
    } else if Path::new(token).is_absolute() {
        PathBuf::from(token)
    } else {
        ssh_dir.join(token)
    };
    let Some(last) = path.file_name().and_then(|n| n.to_str()) else {
        return vec![path];
    };
    if !last.contains('*') {
        return vec![path];
    }
    let Some(dir) = path.parent() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_name().to_str().is_some_and(|name| star_match(last, name)))
        .map(|e| e.path())
        .filter(|p| p.is_file())
        .collect();
    files.sort();
    files
}

/// The `Host` names of `<ssh_dir>/config` and the files it includes. A file
/// that is missing or cannot be read is skipped; no `config`, no names.
pub fn read_ssh_config_host_names(ssh_dir: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(ssh_dir.join(SSH_CONFIG_FILENAME)) else {
        return Vec::new();
    };
    let home = dirs::home_dir();
    let resolve = |token: &str| -> Vec<String> {
        include_files(token, ssh_dir, home.as_deref())
            .into_iter()
            .filter_map(|file| std::fs::read_to_string(file).ok())
            .collect()
    };
    ssh_config_host_names_with_includes(&text, &resolve)
}

/// `~/.ssh` (`None` without a home folder).
pub fn default_ssh_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".ssh"))
}

