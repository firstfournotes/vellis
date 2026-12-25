//! Files dropped on a terminal that runs on a remote host (要件120): the pure
//! rules under the two commands of `commands::terminal_remote_drop`.
//!
//! - [`decode_drop_request`]: the page's raw body (契約2). The contents come as
//!   bytes, not as a JSON array of numbers (100 MB would make a string of
//!   hundreds of MB); the names and the host are in a JSON header first.
//! - [`drop_host_allowed`]: the host the page names, checked against what the
//!   window shows (契約1・11): its ssh root, a registered machine, or a
//!   foreground ssh destination of its terminals. Aliases are not resolved
//!   here (the `SshProvider` connection resolves them with `ssh -G`).
//! - [`read_local_drop_files`]: tree rows of a local root, read from this Mac
//!   (契約9), only under the window's root, and nothing at all over 100 MB
//!   (契約7).
//!
//! Nothing here logs the contents, the names or the paths (契約11).

use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::agents::remote::authority_of_target;
use crate::errors::FsError;
use crate::fs::ssh_drop::{check_drop_total, DropFailure, DropFile, DropOutcome};
use crate::fs::uri::Authority;
use crate::terminal::ssh_host::SshHost;
use crate::tmux::remote::{is_safe_host, ssh_root_target};

/// Sends the contents the page read from `DataTransfer.files`.
pub const DROP_SEND_COMMAND: &str = "terminal_send_drop";
/// Sends tree rows of a local root (paths; Rust reads the files).
pub const DROP_SEND_LOCAL_COMMAND: &str = "terminal_send_local_drop";

/// What the page sends: the host as it names it and the files in order.
#[derive(Debug)]
pub struct DropRequest {
    pub host: String,
    pub files: Vec<DropFile>,
}

/// Read the raw body of `terminal_send_drop`:
/// `[u32 BE header length H][H bytes of UTF-8 JSON {"host","files":[{"name","size"}]}][the contents in order]`.
/// Anything of another shape (short, H past the end, not UTF-8 / JSON, a
/// field of the wrong type, no file at all, sizes that do not add up to the rest exactly) is
/// `Err`; sizes over `DROP_MAX_TOTAL_BYTES` in total are `Err` with the
/// limit's own words (契約7), whatever follows the header.
pub fn decode_drop_request(body: &[u8]) -> Result<DropRequest, String> {
    let bad = |why: &str| format!("Not a drop request: {why}.");
    let len_bytes: [u8; 4] = body.get(..4).and_then(|b| b.try_into().ok()).ok_or_else(|| bad("too short"))?;
    let header_len = u32::from_be_bytes(len_bytes) as usize;
    let header_end = 4usize.checked_add(header_len).filter(|&end| end <= body.len()).ok_or_else(|| bad("the header is cut"))?;
    let header = std::str::from_utf8(&body[4..header_end]).map_err(|_| bad("the header is not UTF-8"))?;
    let header: Value = serde_json::from_str(header).map_err(|_| bad("the header is not JSON"))?;
    let host = header.get("host").and_then(Value::as_str).ok_or_else(|| bad("no host"))?.to_string();
    let entries = header.get("files").and_then(Value::as_array).ok_or_else(|| bad("no files"))?;
    if entries.is_empty() {
        return Err(bad("no files"));
    }
    let mut sized = Vec::with_capacity(entries.len());
    for entry in entries {
        let name = entry.get("name").and_then(Value::as_str).ok_or_else(|| bad("a file without a name"))?;
        let size = entry.get("size").and_then(Value::as_u64).ok_or_else(|| bad("a file without a size"))?;
        sized.push((name.to_string(), size));
    }
    let rest = &body[header_end..];
    // The limit first (契約7), before the contents are looked at or copied.
    let sizes: Vec<u64> = sized.iter().map(|(_, n)| *n).collect();
    check_drop_total(&sizes).map_err(|e| match e {
        FsError::FileTooLarge(message) => message,
        other => other.to_string(),
    })?;
    let total: u64 = sizes.iter().sum();
    if total != rest.len() as u64 {
        return Err(bad("the sizes do not match the contents"));
    }
    let mut at = 0usize;
    let files = sized
        .into_iter()
        .map(|(name, size)| {
            let end = at + size as usize;
            let bytes = rest[at..end].to_vec();
            at = end;
            DropFile { name, bytes }
        })
        .collect();
    Ok(DropRequest { host, files })
}

/// The host `target` names, when this window shows it (契約1・11): ① the
/// `[user@]host[:port]` of its `ssh://` root, ② a machine of `registered`
/// (`agents.remoteHosts`, where a remote tmux tab's host comes from), or ③ a
/// foreground ssh destination of its terminals (`user@host`, or `host` when
/// no user was typed) — each compared as written. A target that is not a host
/// to connect to (empty, white space, `/`, a leading `-`, a URI, two `@` …) is
/// refused wherever it is listed.
pub fn drop_host_allowed(
    target: &str,
    root_uri: Option<&str>,
    registered: &[String],
    foreground: &[SshHost],
) -> Result<Authority, String> {
    if !is_safe_host(target) {
        return Err("Not a host to send to.".to_string());
    }
    let of_foreground = foreground.iter().any(|h| names_foreground(target, h));
    if !(of_root_or_registered(target, root_uri, registered) || of_foreground) {
        return Err("This window does not show that host.".to_string());
    }
    // `is_safe_host` passed, so the target is `[user@]host[:port]`.
    authority_of_target(target).ok_or_else(|| "Not a host to send to.".to_string())
}

/// Whether `target` is ① the `[user@]host[:port]` of the `ssh://` root or ②
/// a machine of `registered` — the foreground ssh (③) is not looked at. The
/// same answer as `drop_host_allowed(target, root_uri, registered, &[]).is_ok()`
/// (a target that is not a host to connect to is `false`).
pub fn drop_host_of_root_or_registered(target: &str, root_uri: Option<&str>, registered: &[String]) -> bool {
    is_safe_host(target)
        && of_root_or_registered(target, root_uri, registered)
        && authority_of_target(target).is_some()
}

/// The IPC header the page writes which tab the target came from (the
/// page's `DROP_ROUTE_HEADER`).
pub const DROP_ROUTE_HEADER: &str = "vellis-drop-route";

/// Where the page took the target from (契約1): ① the window's ssh root,
/// ② a remote tmux tab's host, ③ a foreground ssh.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DropRoute {
    Root,
    Tmux,
    Foreground,
}

/// The header's value: `"root"` and `"tmux"` as written; anything else (no
/// header included) is the strict one, ③.
pub fn drop_route_of(value: Option<&str>) -> DropRoute {
    match value {
        Some("root") => DropRoute::Root,
        Some("tmux") => DropRoute::Tmux,
        _ => DropRoute::Foreground,
    }
}

/// What `route` may count as ①② (for [`drop_host_of_root_or_registered`]):
/// the root route only the window's root, the tmux route only the
/// registered machines, ③ neither.
pub fn drop_route_scope<'a>(route: DropRoute, root_uri: Option<&'a str>, registered: &'a [String]) -> (Option<&'a str>, &'a [String]) {
    match route {
        DropRoute::Root => (root_uri, &[]),
        DropRoute::Tmux => (None, registered),
        DropRoute::Foreground => (None, &[]),
    }
}

fn of_root_or_registered(target: &str, root_uri: Option<&str>, registered: &[String]) -> bool {
    root_uri.and_then(|root| ssh_root_target(root).ok()).is_some_and(|(host, _)| host == target)
        || registered.iter().any(|h| h == target)
}

/// What the page is told when a foreground ssh's destination does not say
/// where it connects (契約1 ③; the page's `UNCLEAR_HOST_MESSAGE`).
pub const UNCLEAR_HOST_MESSAGE: &str = "Cannot tell which host to send to.";

/// Whether `target` is what ③ makes of one of `unclear` (the foreground ssh
/// whose options change where it connects: `TerminalManager::ssh_unclear_hosts_of`)
/// — `user@host`, or `host` when no user was typed, compared as written.
pub fn drop_host_unclear(target: &str, unclear: &[SshHost]) -> bool {
    unclear.iter().any(|h| names_foreground(target, h))
}

/// Whether `target` is ③'s destination for the foreground ssh host `h`.
fn names_foreground(target: &str, h: &SshHost) -> bool {
    match &h.user {
        Some(user) => target.split_once('@') == Some((user.as_str(), h.host.as_str())),
        None => h.host == target,
    }
}

/// Tree rows of a local root, read (契約9).
#[derive(Debug, Default)]
pub struct LocalDropRead {
    /// The files, in the order given.
    pub files: Vec<DropFile>,
    /// The names of the folders (not sent).
    pub folders: Vec<String>,
    /// The names of what could not be read (missing, outside the root, unreadable).
    pub unreadable: Vec<String>,
}

/// The last part of `path` as given (the whole of it when there is none).
fn shown_name(path: &str) -> String {
    Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string())
}

/// Read the files of `paths` that are under the window's local root
/// (`file://` or a raw absolute path), links resolved: folders go to `folders`, anything missing,
/// outside the root or unreadable to `unreadable`. A root that is not local
/// reads nothing (`Err`); files over `DROP_MAX_TOTAL_BYTES` in total are not
/// read at all (`Err(FsError::FileTooLarge(_))`, sizes looked at first), and
/// a file that grows past its size meanwhile is not read past it (unreadable).
pub fn read_local_drop_files(root_uri: Option<&str>, paths: &[String]) -> Result<LocalDropRead, FsError> {
    // `file://<absolute path>`, or the raw absolute path a window may still
    // hold as its first root (`initial_args.root`).
    let root = root_uri
        .map(|r| r.strip_prefix("file://").unwrap_or(r))
        .filter(|r| r.starts_with('/'))
        .ok_or_else(|| FsError::Unsupported("tree rows are sent only from a local folder".to_string()))?;
    let root = std::fs::canonicalize(root)?;
    let mut out = LocalDropRead::default();
    let mut found: Vec<(PathBuf, String, u64)> = Vec::new();
    for path in paths {
        let name = shown_name(path);
        let real = Path::new(path)
            .is_absolute()
            .then(|| std::fs::canonicalize(path).ok())
            .flatten()
            .filter(|real| real.starts_with(&root));
        let Some(real) = real else {
            out.unreadable.push(name);
            continue;
        };
        match std::fs::metadata(&real) {
            Ok(m) if m.is_dir() => out.folders.push(name),
            Ok(m) if m.is_file() => found.push((real, name, m.len())),
            _ => out.unreadable.push(name),
        }
    }
    let sizes: Vec<u64> = found.iter().map(|(_, _, n)| *n).collect();
    check_drop_total(&sizes)?;
    // Each file is read up to the size looked at: one that grew meanwhile is
    // unreadable rather than read past the limit.
    for (real, name, size) in found {
        match read_at_most(&real, size) {
            Some(bytes) => out.files.push(DropFile { name, bytes }),
            None => out.unreadable.push(name),
        }
    }
    Ok(out)
}

/// The contents of `path` when they are no longer than `size` bytes (`None`
/// when it cannot be read or has grown past `size`). Never reads more than
/// `size + 1` bytes.
fn read_at_most(path: &Path, size: u64) -> Option<Vec<u8>> {
    use std::io::Read;
    let file = std::fs::File::open(path).ok()?;
    let mut bytes = Vec::with_capacity(usize::try_from(size).ok()?);
    file.take(size.saturating_add(1)).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 <= size).then_some(bytes)
}

/// The answer of both commands (the page's `DropReport`).
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct DropReport {
    /// The remote absolute paths written, in the order dropped.
    pub written: Vec<String>,
    /// The files that could not be written, with why.
    pub failed: Vec<DropFailure>,
    /// Folders among tree rows (`terminal_send_local_drop` only).
    pub folders: Vec<String>,
    /// Tree rows that could not be read (`terminal_send_local_drop` only).
    pub unreadable: Vec<String>,
}

impl From<DropOutcome> for DropReport {
    fn from(outcome: DropOutcome) -> Self {
        DropReport { written: outcome.written, failed: outcome.failed, ..DropReport::default() }
    }
}

