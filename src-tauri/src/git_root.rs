//! The root of a folder: the git repository it belongs to (requirements.md
//! #94 契約16, 段階2b).
//!
//! From the folder up, one folder at a time, the first `<dir>/.git` decides:
//!
//! - a `.git` folder → `<dir>`;
//! - a `.git` file `gitdir: <X>/.git/worktrees/<name>` (a worktree, the path
//!   absolute or relative to `<dir>`) → `<X>`, the repository it was added
//!   to, so a repository and its worktrees are one root;
//! - any other `.git` file (a submodule's `<X>/.git/modules/…`), a broken or
//!   unreadable one → `<dir>`;
//! - nothing up to `/`, or past [`MAX_ROOT_DEPTH`] folders → the folder
//!   itself; no folder → `None` (the "Other" group).
//!
//! No git command is run: only `<dir>/.git` is looked at, and a `.git` file
//! is read up to its first line ([`GIT_FILE_MAX_BYTES`] at most). No folder
//! is listed. The walk itself ([`resolve_root`]) is a pure function of what
//! `git_at` says, so the same rules serve This Mac (real files,
//! [`read_git_entry`]) and a remote machine (what its run reported).

use std::collections::HashMap;
use std::io::Read;

/// The most folders looked at, the folder itself included.
pub const MAX_ROOT_DEPTH: usize = 64;
/// A `.git` file is read up to this many bytes (its first line only).
pub const GIT_FILE_MAX_BYTES: usize = 4096;
/// The most folders a [`RootCache`] remembers (then it starts again).
const ROOT_CACHE_MAX_ENTRIES: usize = 4096;

/// How `<dir>/.git` looks.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GitEntry {
    /// No `.git` there.
    Missing,
    /// A `.git` folder.
    Dir,
    /// A `.git` file: its first line, without the line break, up to
    /// [`GIT_FILE_MAX_BYTES`].
    File(String),
    /// Something there that cannot be read (or is neither a file nor a
    /// folder).
    Unreadable,
}

/// `path` without the `/` at its end (`/` stays `/`).
fn trim_trailing_slashes(path: &str) -> &str {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() && path.starts_with('/') {
        "/"
    } else {
        trimmed
    }
}

/// The folder above `dir` (`None` at `/` or for a name without a `/`).
fn parent_of(dir: &str) -> Option<&str> {
    if dir == "/" {
        return None;
    }
    let at = dir.rfind('/')?;
    if at == 0 {
        return Some("/");
    }
    Some(trim_trailing_slashes(&dir[..at]))
}

/// `path` as the list of its folder names, `.` and `..` worked out (never
/// above `/`).
fn normalized_parts(path: &str) -> Vec<&str> {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts
}

/// The root a `.git` file in `dir` gives: the repository of a worktree, else
/// `dir`.
fn root_of_git_file(dir: &str, line: &str) -> String {
    let line = line.trim();
    let Some(target) = line.strip_prefix("gitdir:").map(str::trim) else {
        return dir.to_string();
    };
    if target.is_empty() {
        return dir.to_string();
    }
    let joined;
    let absolute = if target.starts_with('/') {
        target
    } else {
        joined = format!("{dir}/{target}");
        joined.as_str()
    };
    let parts = normalized_parts(absolute);
    let n = parts.len();
    if n >= 3 && parts[n - 3] == ".git" && parts[n - 2] == "worktrees" && !parts[n - 1].is_empty() {
        let repository = &parts[..n - 3];
        if repository.is_empty() {
            return "/".to_string();
        }
        return format!("/{}", repository.join("/"));
    }
    dir.to_string()
}

/// The root of `cwd` (see the module's rules). `git_at(dir)` tells how
/// `<dir>/.git` looks; it is asked from `cwd` up, one folder at a time, at
/// most [`MAX_ROOT_DEPTH`] times, and not past the first `.git`. No `cwd` or
/// an empty one → `None` (nothing is asked).
pub fn resolve_root(cwd: Option<&str>, git_at: &dyn Fn(&str) -> GitEntry) -> Option<String> {
    let cwd = cwd.filter(|c| !c.is_empty())?;
    let start = trim_trailing_slashes(cwd);
    let mut dir = start;
    for _ in 0..MAX_ROOT_DEPTH {
        match git_at(dir) {
            GitEntry::Dir | GitEntry::Unreadable => return Some(dir.to_string()),
            GitEntry::File(line) => return Some(root_of_git_file(dir, &line)),
            GitEntry::Missing => {}
        }
        match parent_of(dir) {
            Some(parent) => dir = parent,
            None => break,
        }
    }
    Some(start.to_string())
}

/// How `<dir>/.git` looks on this machine. Only that one entry is looked at;
/// a file is read up to its first line, [`GIT_FILE_MAX_BYTES`] at most.
pub fn read_git_entry(dir: &str) -> GitEntry {
    let path = if dir.ends_with('/') { format!("{dir}.git") } else { format!("{dir}/.git") };
    let Ok(meta) = std::fs::metadata(&path) else {
        return GitEntry::Missing;
    };
    if meta.is_dir() {
        return GitEntry::Dir;
    }
    if !meta.is_file() {
        return GitEntry::Unreadable;
    }
    let Ok(file) = std::fs::File::open(&path) else {
        return GitEntry::Unreadable;
    };
    let mut head: Vec<u8> = Vec::with_capacity(256);
    if file.take(GIT_FILE_MAX_BYTES as u64).read_to_end(&mut head).is_err() {
        return GitEntry::Unreadable;
    }
    let line = match head.iter().position(|b| *b == b'\n') {
        Some(at) => &head[..at],
        None => &head[..],
    };
    let line = line.strip_suffix(b"\r").unwrap_or(line);
    let text = match std::str::from_utf8(line) {
        Ok(text) => text,
        // Cut in the middle of a character (or not UTF-8): the part that reads.
        Err(e) => std::str::from_utf8(&line[..e.valid_up_to()]).unwrap_or_default(),
    };
    GitEntry::File(text.to_string())
}

/// The name of the folder of Claude Code in a home, built so that the name
/// itself is not written in this file (契約12).
const CLAUDE_HOME_FOLDER: &str = concat!(".", "claude");

/// The root of `cwd` on a machine whose home is `home`, never looking into
/// the home's Claude Code folder (契約16 safety, 契約12): a `cwd` that is
/// that folder or under it is its own root (as outside git, without the `/`
/// at its end) and no `.git` is looked at. Any other `cwd` is
/// [`RootCache::root_of`]. An empty `cwd` → `None` (nothing is asked); no
/// `home` (or an empty one) → nothing is skipped.
pub fn root_of_cwd_skipping_claude_home(
    cwd: &str,
    home: Option<&str>,
    cache: &mut RootCache,
    git_at: &dyn Fn(&str) -> GitEntry,
) -> Option<String> {
    if cwd.is_empty() {
        return None;
    }
    if let Some(home) = home.filter(|h| !h.is_empty()) {
        let home = trim_trailing_slashes(home);
        let folder = if home == "/" {
            format!("/{CLAUDE_HOME_FOLDER}")
        } else {
            format!("{home}/{CLAUDE_HOME_FOLDER}")
        };
        let dir = trim_trailing_slashes(cwd);
        let under = dir.strip_prefix(folder.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'));
        if under {
            return Some(dir.to_string());
        }
    }
    cache.root_of(Some(cwd), git_at)
}

/// The roots already found, by folder: the same folder is not walked again.
#[derive(Debug, Default)]
pub struct RootCache {
    roots: HashMap<String, Option<String>>,
}

impl RootCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// [`resolve_root`], remembered by `cwd` (no `cwd` → `None`, nothing
    /// read).
    pub fn root_of(&mut self, cwd: Option<&str>, git_at: &dyn Fn(&str) -> GitEntry) -> Option<String> {
        let cwd = cwd.filter(|c| !c.is_empty())?;
        if let Some(known) = self.roots.get(cwd) {
            return known.clone();
        }
        let root = resolve_root(Some(cwd), git_at);
        if self.roots.len() >= ROOT_CACHE_MAX_ENTRIES {
            self.roots.clear();
        }
        self.roots.insert(cwd.to_string(), root.clone());
        root
    }

    /// Forget the folders `keep` says no.
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        self.roots.retain(|cwd, _| keep(cwd));
    }
}
