//! The document window that shows a root (requirements.md #103 契約2).
//!
//! A press on a row of the Agents window brings the window of the row's root
//! to the front, or opens one. [`window_for_root`] finds that window among
//! the document windows (`main`, `vellis-<n>`), from the windows' roots as
//! they are now and the order they were used in.
//!
//! - A local root is `file://<absolute path>` or `<absolute path>` (written
//!   without percent-encoding, as `fs/uri.rs`). Two local roots are the same
//!   when their real paths are (symbolic links, `/tmp` and `/private/tmp`, a
//!   trailing `/`); a root whose folder cannot be resolved is compared as it
//!   is written, without its trailing `/`.
//! - An ssh root is `ssh://[user@]host[:port]<absolute path>`. Two ssh roots
//!   are the same when the authority is written the same and the paths are
//!   the same once runs of `/` and a trailing `/` are tidied (the rule of the
//!   history, `history::normalize_uri`). A path on the host is never resolved
//!   on this Mac. A local root is never an ssh root.
//! - Anything else (empty, relative, `~/…`, another scheme) matches nothing.

use std::path::Path;

use crate::history::normalize_uri;
use crate::terminal::terminal_allowed;

/// A window's label and its root now (`None`: the history picker, or a
/// window opened on a file whose root is not settled yet).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WindowRoot {
    pub label: String,
    pub root: Option<String>,
}

/// Where a root points, in the form two roots are compared in.
#[derive(Debug, PartialEq, Eq)]
enum RootPlace {
    Local(String),
    /// The whole URI as the history spells it: the authority as written, the
    /// path with runs of `/` and a trailing `/` tidied.
    Ssh(String),
}

/// The real path of a local folder, or the path as written without its
/// trailing `/` when it cannot be resolved (契約2 の 1).
fn local_key(path: &str) -> String {
    match std::fs::canonicalize(Path::new(path)) {
        Ok(real) => real.to_string_lossy().into_owned(),
        Err(_) => {
            let trimmed = path.trim_end_matches('/');
            if trimmed.is_empty() {
                "/".to_string()
            } else {
                trimmed.to_string()
            }
        }
    }
}

fn place_of(root: &str) -> Option<RootPlace> {
    if let Some(rest) = root.strip_prefix("ssh://") {
        // An ssh root names a host and an absolute path on it.
        let has_host_and_path = rest.find('/').is_some_and(|at| at > 0);
        return has_host_and_path.then(|| RootPlace::Ssh(normalize_uri(root)));
    }
    let path = root.strip_prefix("file://").unwrap_or(root);
    if !path.starts_with('/') {
        return None;
    }
    Some(RootPlace::Local(local_key(path)))
}

/// How new a document window is: `main` is the oldest, then `vellis-<n>` by
/// `n` as a number (labels are handed out in increasing order).
pub(crate) fn newness(label: &str) -> (usize, &str) {
    match label.strip_prefix("vellis-") {
        Some(digits) => {
            let digits = digits.trim_start_matches('0');
            (1 + digits.len(), digits)
        }
        None => (0, ""),
    }
}

/// The document windows with a root, each root resolved once. Resolving a
/// local root touches the disk, and the Agents window asks for every row
/// against the same windows (`agent_root::keys_with_root_window`).
pub(crate) struct WindowPlaces<'a> {
    places: Vec<(&'a str, RootPlace)>,
}

impl<'a> WindowPlaces<'a> {
    pub(crate) fn new(windows: &'a [WindowRoot]) -> Self {
        let places = windows
            .iter()
            .filter(|w| terminal_allowed(&w.label))
            .filter_map(|w| Some((w.label.as_str(), place_of(w.root.as_deref()?)?)))
            .collect();
        Self { places }
    }

    /// [`window_for_root`] against these windows.
    pub(crate) fn window_for(&self, focus_order: &[String], root: &str) -> Option<String> {
        let wanted = place_of(root)?;
        let matched: Vec<&str> = self.places.iter().filter(|(_, place)| *place == wanted).map(|(label, _)| *label).collect();
        if let Some(label) = focus_order.iter().find(|label| matched.contains(&label.as_str())) {
            return Some(label.clone());
        }
        matched
            .into_iter()
            .max_by(|a, b| newness(a).cmp(&newness(b)).then_with(|| a.cmp(b)))
            .map(str::to_string)
    }
}

/// The document window whose root is `root` (契約2). Several: the one first
/// in `focus_order` (the window used last comes first); none of them there:
/// the newest. `None` when no document window has that root, or `root` is no
/// root to look for. The order of `windows` does not matter.
pub fn window_for_root(windows: &[WindowRoot], focus_order: &[String], root: &str) -> Option<String> {
    WindowPlaces::new(windows).window_for(focus_order, root)
}
