//! Sending dropped files to a remote host (要件120).
//!
//! A file dropped on a terminal that runs on a remote host is written over
//! SFTP to `~/.cache/vellis/drops/<YYYYMMDD-HHMMSS>-<4 characters>/<name>` on
//! that host (契約3), and only there (契約4: through
//! [`SshProvider::write_file_within`](crate::fs::ssh::SshProvider) with the
//! drops folder as the allowed root). Each send first removes the folders of
//! that shape older than seven days (契約8). The total of one drop is capped
//! at 100 MB (契約7). SFTP only; nothing here logs the contents, the names or
//! the paths (契約11).

use chrono::{NaiveDate, NaiveDateTime};

use crate::errors::FsError;

/// The drops folder, relative to the remote home (契約3).
pub const DROPS_DIR: &str = ".cache/vellis/drops";
/// How long a drop folder is kept (契約8).
pub const DROP_KEEP_DAYS: i64 = 7;
/// The most one drop may send in total (契約7).
pub const DROP_MAX_TOTAL_BYTES: u64 = 100 * 1024 * 1024;

/// `<home>/.cache/vellis/drops` (a trailing `/` on `home` makes no difference).
pub fn drops_root(home: &str) -> String {
    format!("{}/{DROPS_DIR}", home.trim_end_matches('/'))
}

const SUFFIX_DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
const SUFFIX_LEN: usize = 4;
const STAMP_FORMAT: &str = "%Y%m%d-%H%M%S";

/// The drop folder's name: `YYYYMMDD-HHMMSS-xxxx`, where `xxxx` is four of
/// `[0-9a-z]` made from `random`. The same arguments make the same name.
pub fn drop_folder_name(now: NaiveDateTime, random: u32) -> String {
    let mut n = random % 36u32.pow(SUFFIX_LEN as u32);
    let mut suffix = [b'0'; SUFFIX_LEN];
    for slot in suffix.iter_mut().rev() {
        *slot = SUFFIX_DIGITS[(n % 36) as usize];
        n /= 36;
    }
    format!("{}-{}", now.format(STAMP_FORMAT), std::str::from_utf8(&suffix).unwrap_or("0000"))
}

/// The date and time in a name of the [`drop_folder_name`] shape, or `None`
/// for any other name (including a date or time that does not exist).
fn drop_folder_time(name: &str) -> Option<NaiveDateTime> {
    let b = name.as_bytes();
    if b.len() != 20 || b[8] != b'-' || b[15] != b'-' {
        return None;
    }
    let digits = |r: std::ops::Range<usize>| -> Option<u32> {
        b[r.clone()].iter().all(u8::is_ascii_digit).then(|| name[r].parse().ok())?
    };
    if !b[16..].iter().all(|c| c.is_ascii_digit() || c.is_ascii_lowercase()) {
        return None;
    }
    let date = NaiveDate::from_ymd_opt(digits(0..4)? as i32, digits(4..6)?, digits(6..8)?)?;
    date.and_hms_opt(digits(9..11)?, digits(11..13)?, digits(13..15)?)
}

/// Whether `name` has the shape [`drop_folder_name`] makes (with a real date
/// and time).
pub fn is_drop_folder_name(name: &str) -> bool {
    drop_folder_time(name).is_some()
}

/// Whether `name` has the drop folder shape and its date and time is more than
/// `DROP_KEEP_DAYS` days before `now`. Any other name never expires.
pub fn drop_folder_expired(name: &str, now: NaiveDateTime) -> bool {
    drop_folder_time(name).is_some_and(|t| now - t > chrono::Duration::days(DROP_KEEP_DAYS))
}

/// The most bytes one path component may have (Linux's `NAME_MAX`).
const NAME_MAX_BYTES: usize = 255;
/// What [`safe_file_name`] cuts a longer name down to, leaving room for the
/// ` (n)` that [`unique_file_names`] may add.
const SAFE_NAME_MAX_BYTES: usize = 240;
/// An "extension" longer than this is not kept apart when a name is cut.
const KEPT_EXTENSION_MAX_BYTES: usize = 20;

/// The start of `s`, at most `max` bytes, cut at a character boundary.
fn cut_to(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// `name` made into one path component: `/` and control characters become
/// `_`; an empty name, `.` and `..` get a name of their own. Ordinary names
/// (spaces, Japanese, brackets, a leading dot) stay as they are. A name over
/// `SAFE_NAME_MAX_BYTES` bytes is cut to that, keeping a short extension and
/// cutting the stem at a character boundary.
pub fn safe_file_name(name: &str) -> String {
    let out: String = name.chars().map(|c| if c == '/' || c.is_control() { '_' } else { c }).collect();
    let out = match out.as_str() {
        "" => "unnamed".to_string(),
        "." => "_".to_string(),
        ".." => "__".to_string(),
        _ => out,
    };
    if out.len() <= SAFE_NAME_MAX_BYTES {
        return out;
    }
    let (stem, ext) = match split_extension(&out) {
        (stem, ext) if ext.len() <= KEPT_EXTENSION_MAX_BYTES => (stem, ext),
        _ => (out.as_str(), ""),
    };
    format!("{}{ext}", cut_to(stem, SAFE_NAME_MAX_BYTES - ext.len()))
}

/// `name` split before its extension (`report` + `.pdf`). A name without one,
/// or with only a leading dot (`.env`), is all stem.
pub(crate) fn split_extension(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    }
}

/// The names in order, the second and later of a name given ` (2)`, ` (3)` …
/// before the extension, so that all are different. Names that differ only in
/// case count as the same (a host whose file system ignores case would
/// otherwise overwrite one with the other). The first of each stays as it is.
/// A numbered name is kept within `NAME_MAX_BYTES` by cutting its stem.
pub fn unique_file_names(names: &[String]) -> Vec<String> {
    let mut taken = std::collections::HashSet::new();
    names
        .iter()
        .map(|name| {
            if taken.insert(name.to_lowercase()) {
                return name.clone();
            }
            let (stem, ext) = split_extension(name);
            (2u64..)
                .map(|n| {
                    let mark = format!(" ({n}){ext}");
                    format!("{}{mark}", cut_to(stem, NAME_MAX_BYTES.saturating_sub(mark.len())))
                })
                .find(|candidate| taken.insert(candidate.to_lowercase()))
                .expect("an unused number")
        })
        .collect()
}

/// `Err(FsError::FileTooLarge(_))` when the sizes add up to more than
/// `DROP_MAX_TOTAL_BYTES` (or overflow).
pub fn check_drop_total(sizes: &[u64]) -> Result<(), FsError> {
    let total = sizes.iter().try_fold(0u64, |sum, &n| sum.checked_add(n));
    match total {
        Some(t) if t <= DROP_MAX_TOTAL_BYTES => Ok(()),
        _ => Err(FsError::FileTooLarge("Files over 100 MB in total cannot be sent.".to_string())),
    }
}

/// One dropped file: its original name and its contents.
#[derive(Clone)]
pub struct DropFile {
    pub name: String,
    pub bytes: Vec<u8>,
}

impl std::fmt::Debug for DropFile {
    // The contents stay out of debug output (契約11).
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DropFile").field("bytes", &self.bytes.len()).finish_non_exhaustive()
    }
}

/// A dropped file that could not be written, with why.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct DropFailure {
    pub name: String,
    pub reason: String,
}

/// What a send did: the drop folder, the remote absolute paths written (in
/// the order dropped) and the files that failed.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct DropOutcome {
    pub folder: String,
    pub written: Vec<String>,
    pub failed: Vec<DropFailure>,
}

#[cfg(feature = "provider-ssh")]
mod remote {
    use std::future::Future;
    use std::pin::Pin;

    use chrono::NaiveDateTime;
    use russh_sftp::client::SftpSession;
    use russh_sftp::protocol::FileType;

    use super::{
        check_drop_total, drop_folder_expired, drop_folder_name, drops_root, safe_file_name, unique_file_names, DropFailure,
        DropFile, DropOutcome,
    };
    use crate::errors::FsError;
    use crate::fs::ssh::SshProvider;
    use crate::fs::ssh_pool::OpError;
    use crate::fs::ssh_write::{check_within_allowed_root, join};
    use crate::fs::uri::Authority;

    /// Remove the folder `dir` (under `root`) with everything in it, without
    /// following links: a link is removed, never what it points at. Best
    /// effort — whatever cannot be removed stays, and the rest goes on.
    fn remove_tree<'a>(sftp: &'a SftpSession, root: &'a str, dir: String) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>> {
        Box::pin(async move {
            if let Ok(entries) = sftp.read_dir(dir.as_str()).await {
                for entry in entries {
                    let name = entry.file_name();
                    if name.is_empty() || name == "." || name == ".." || name.contains('/') {
                        continue;
                    }
                    let path = join(&dir, &name);
                    if check_within_allowed_root(root, &path).is_err() {
                        continue;
                    }
                    let plain_dir = entry.file_type() == FileType::Dir
                        && sftp.symlink_metadata(path.as_str()).await.is_ok_and(|m| m.is_dir() && !m.is_symlink());
                    if plain_dir {
                        remove_tree(sftp, root, path).await;
                    } else {
                        let _ = sftp.remove_file(path.as_str()).await;
                    }
                }
            }
            let _ = sftp.remove_dir(dir.as_str()).await;
        })
    }

    /// Remove the drop folders under `root` older than `DROP_KEEP_DAYS` days
    /// (契約8). Names of another shape are never touched; a link of the shape
    /// is removed as a link. Best effort.
    async fn remove_expired(sftp: &SftpSession, root: &str, now: NaiveDateTime) {
        let Ok(entries) = sftp.read_dir(root).await else { return };
        for entry in entries {
            let name = entry.file_name();
            if !drop_folder_expired(&name, now) {
                continue;
            }
            let path = join(root, &name);
            match sftp.symlink_metadata(path.as_str()).await {
                Ok(m) if m.is_symlink() => {
                    let _ = sftp.remove_file(path.as_str()).await;
                }
                Ok(m) if m.is_dir() => remove_tree(sftp, root, path).await,
                _ => {}
            }
        }
    }

    impl SshProvider {
        /// Send `files` to `authority` (要件120 契約2〜8). The total is checked
        /// first: over `DROP_MAX_TOTAL_BYTES` is `Err(FileTooLarge)` with no
        /// connection made. Then the remote home is resolved, the drop folders
        /// older than seven days are removed (a failure there does not stop the
        /// send), `<drops_root>/<drop_folder_name(now, random)>` is made with
        /// 0700 (its parents too), and every file is written there under
        /// `safe_file_name` → `unique_file_names` with `write_file_within` (the
        /// folder is not looked at again for each file). Once the connection is
        /// lost for good, the remaining files are not tried and fail with that
        /// reason. `written` holds the remote absolute paths written, in the order
        /// dropped; `failed` the files that could not be written.
        pub async fn send_drop(
            &self,
            authority: &Authority,
            files: Vec<DropFile>,
            now: NaiveDateTime,
            random: u32,
        ) -> Result<DropOutcome, FsError> {
            let sizes: Vec<u64> = files.iter().map(|f| f.bytes.len() as u64).collect();
            check_drop_total(&sizes)?;
            // Nothing to send: no drop folder is made and the cleanup does not run.
            if files.is_empty() {
                return Ok(DropOutcome { folder: String::new(), written: Vec::new(), failed: Vec::new() });
            }

            let home = self.remote_home(authority).await?;
            let root = drops_root(&home);
            let root = root.as_str();
            // Cleanup is best effort (契約8): its outcome is not looked at.
            let _ = self
                .run_sftp(authority, |session| async move {
                    remove_expired(session.sftp(), root, now).await;
                    Ok::<(), OpError>(())
                })
                .await;

            let folder = join(root, &drop_folder_name(now, random));
            self.make_dir_within(authority, root, &folder).await?;

            let safe: Vec<String> = files.iter().map(|f| safe_file_name(&f.name)).collect();
            let names = unique_file_names(&safe);
            let mut written = Vec::new();
            let mut failed = Vec::new();
            // Once the connection cannot be made or kept, the rest are not
            // tried (each would wait for its own timeout): they fail with the
            // same reason.
            let mut lost: Option<String> = None;
            for (file, name) in files.iter().zip(names) {
                if let Some(reason) = &lost {
                    failed.push(DropFailure { name: file.name.clone(), reason: reason.clone() });
                    continue;
                }
                let path = join(&folder, &name);
                match self.write_file_in_made_dir_within(authority, root, &path, &file.bytes).await {
                    Ok(()) => written.push(path),
                    Err(e) => {
                        let disconnected = e.is_disconnected();
                        let reason = e.into_fs().to_string();
                        if disconnected {
                            lost = Some(reason.clone());
                        }
                        failed.push(DropFailure { name: file.name.clone(), reason });
                    }
                }
            }
            Ok(DropOutcome { folder, written, failed })
        }
    }
}
