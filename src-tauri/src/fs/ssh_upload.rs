//! Sending files and folders dropped on the Explorer of an ssh root to that
//! folder on the host (要件121).
//!
//! The page walks what was dropped and hands it over one piece at a time: a
//! folder is made ([`UploadWriter::make_dir`]), a file is started, written in
//! chunks and finished. Nothing of a file is held in memory beyond one chunk.
//!
//! - Only under the window's ssh root (the root itself included): the
//!   destination is checked on the strings first ([`upload_destination`],
//!   [`check_destination`]), and on the server none of the folders below the
//!   root on the way may be a symbolic link.
//! - A file is written to `.<name>.vellis-upload-<4 characters>` in its folder
//!   and renamed to its name once finished, so a half-written file never sits
//!   under the name. Stop ([`UploadWriter::abort_file`]) removes it.
//! - Same names: `Replace` replaces a file (moved aside first —
//!   [`crate::fs::ssh_write::replace_file`]) and merges folders; `KeepBoth`
//!   gives the new one `name 2.png`, `name 3.png` … (the first free number;
//!   a folder gets the number after its whole name, `app.v1 2`). A file
//!   meeting a folder or a link (either way) is renamed as with `KeepBoth`
//!   under both. A name given to something of the same upload is never
//!   replaced, merged into or given again.
//! - The total of one upload is capped at [`UPLOAD_MAX_TOTAL_BYTES`],
//!   checked before anything is written and again on every chunk.
//! - Modes are the remote's defaults (its umask): none is sent.
//! - SFTP only: no command is run on the host. Nothing here logs, and no
//!   error text carries a name, contents or a path (契約11).

#![cfg_attr(not(feature = "provider-ssh"), allow(dead_code))]

use crate::errors::FsError;
use crate::fs::ssh_drop::split_extension;
use crate::fs::ssh_write::trim_dir;
use crate::fs::uri::{Authority, Uri};

pub use crate::fs::ssh_write::ExistingKind;

/// The most one upload may send in total (契約7). Exactly this much is allowed.
pub const UPLOAD_MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;

/// The most one chunk may carry (the page sends about 1 MiB at a time).
/// Exactly this much is allowed.
pub const UPLOAD_MAX_CHUNK_BYTES: usize = 4 * 1024 * 1024;

/// What the page reports for the total over the limit.
pub const OVER_LIMIT_MESSAGE: &str = "Items over 1 GB in total cannot be sent.";

/// One dropped thing, relative to the destination folder (`/`-separated).
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadItem {
    pub rel_path: String,
    #[serde(flatten)]
    pub kind: UploadKind,
}

#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UploadKind {
    Dir,
    File { size: u64 },
}

/// A dropped thing whose name is already taken in the destination.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub rel_path: String,
    pub existing: ExistingKind,
}

/// What to do with the same names (the page's dialog; Stop sends nothing).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Resolution {
    Replace,
    KeepBoth,
}

/// `name` with ` n` before its extension (after the last `.`), or at its end
/// when it has none (a leading `.` alone is not an extension).
pub fn keep_both_name(name: &str, n: u32) -> String {
    let (stem, ext) = split_extension(name);
    format!("{stem} {n}{ext}")
}

/// A folder's `name` with ` n` after its whole name (`app.v1` → `app.v1 2`):
/// a folder has no extension.
pub fn folder_kept_name(name: &str, n: u32) -> String {
    format!("{name} {n}")
}

/// The longest a name may be on the host (bytes, as `NAME_MAX` on Linux).
const NAME_MAX_BYTES: usize = 255;
const TEMP_MARK: &str = ".vellis-upload-";

/// `.<name>.vellis-upload-<suffix>` (契約5), the name cut (on a character)
/// so the whole stays within [`NAME_MAX_BYTES`] for a 4-character suffix.
pub fn temp_file_name(name: &str, suffix: &str) -> String {
    let room = NAME_MAX_BYTES - 1 - TEMP_MARK.len() - 4;
    let mut end = name.len().min(room);
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    format!(".{}{TEMP_MARK}{suffix}", &name[..end])
}

/// The checked destination of an upload: the host, the root's path and the
/// destination folder's path (both absolute).
#[derive(Clone, Debug, PartialEq)]
pub struct UploadDestination {
    pub authority: Authority,
    pub root_path: String,
    pub dest_path: String,
}

/// The authority and the path of an `ssh://` URI as written (the path keeps
/// its `.` and `..`).
fn ssh_parts(uri: &str) -> Option<(Authority, &str)> {
    let rest = uri.strip_prefix("ssh://")?;
    let path = &rest[rest.find('/')?..];
    let parsed = Uri::parse(uri).ok()?;
    if parsed.scheme != "ssh" || uri.trim() != uri {
        return None;
    }
    Some((parsed.authority?, path))
}

/// An absolute path with no NUL, no control character and no `.` or `..`
/// component.
fn sound_path(path: &str) -> bool {
    path.starts_with('/') && !path.chars().any(char::is_control) && !path.split('/').any(|c| c == "." || c == "..")
}

/// Whether `dest` is `root` itself or under it (on the strings).
fn at_or_under(root: &str, dest: &str) -> bool {
    let (root, dest) = (trim_dir(root), trim_dir(dest));
    dest == root || root == "/" || dest.strip_prefix(root).is_some_and(|r| r.starts_with('/'))
}

/// Check the page's `root` and destination folder against the calling
/// window's root (契約1・2): `root` is an `ssh://` URI written exactly as
/// `window_root`, `dest_dir` is on the same host (as written) and is the root
/// itself or under it, with no `.` or `..`. The error text carries no path.
pub fn upload_destination(root: &str, window_root: Option<&str>, dest_dir: &str) -> Result<UploadDestination, String> {
    let refused = |why: &str| Err(why.to_string());
    let Some((authority, root_path)) = ssh_parts(root) else {
        return refused("Only a folder on an ssh root can receive items.");
    };
    let dest_path = match ssh_parts(dest_dir) {
        Some((dest_authority, dest_path))
            if window_root == Some(root) && dest_authority == authority && check_destination(root_path, dest_path).is_ok() =>
        {
            dest_path
        }
        _ => return refused("The folder is not on this window's root."),
    };
    Ok(UploadDestination {
        authority,
        root_path: trim_dir(root_path).to_string(),
        dest_path: trim_dir(dest_path).to_string(),
    })
}

fn denied(why: &str) -> FsError {
    FsError::PermissionDenied(why.to_string())
}

/// The destination folder is `allowed_root` itself or under it, on the
/// strings (both absolute, no `.` / `..`, no control character).
pub fn check_destination(allowed_root: &str, dest_dir: &str) -> Result<(), FsError> {
    if sound_path(allowed_root) && sound_path(dest_dir) && at_or_under(allowed_root, dest_dir) {
        Ok(())
    } else {
        Err(denied("the folder is outside the root"))
    }
}

/// The components of a relative path from the page: none may be empty, `.`,
/// `..`, or carry a control character (NUL, a newline, DEL …). A leading or
/// trailing `/` makes an empty component.
pub fn rel_components(rel_path: &str) -> Result<Vec<&str>, FsError> {
    let parts: Vec<&str> = rel_path.split('/').collect();
    let bad = |c: &&str| c.is_empty() || *c == "." || *c == ".." || c.chars().any(char::is_control);
    if parts.iter().any(bad) {
        return Err(denied("a name cannot be written"));
    }
    Ok(parts)
}

/// `a/b` from `a` and `b` (`b` alone under the destination itself).
fn rel_join(parent: &str, name: &str) -> String {
    if parent.is_empty() {
        name.to_string()
    } else {
        format!("{parent}/{name}")
    }
}

#[cfg(feature = "provider-ssh")]
pub use remote::UploadWriter;

#[cfg(feature = "provider-ssh")]
mod remote {
    use std::collections::{HashMap, HashSet};
    use std::hash::{BuildHasher, Hasher};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use russh_sftp::client::fs::File;
    use russh_sftp::client::SftpSession;
    use russh_sftp::protocol::OpenFlags;
    use tokio::io::AsyncWriteExt;

    use super::{
        check_destination, denied, folder_kept_name, keep_both_name, rel_components, rel_join, temp_file_name, trim_dir, Conflict,
        ExistingKind, Resolution, UploadItem, UploadKind, OVER_LIMIT_MESSAGE, UPLOAD_MAX_CHUNK_BYTES, UPLOAD_MAX_TOTAL_BYTES,
    };
    use crate::errors::FsError;
    use crate::fs::ssh::{classify_io_error, classify_sftp_error, Session, SshProvider};
    use crate::fs::ssh_pool::OpError;
    use crate::fs::ssh_write::{folders_below, join, replace_file, SftpOps};
    use crate::fs::uri::Authority;

    /// How long the clean-up of a stopped file may wait on the host (a lost
    /// connection must not hold Stop).
    const CLEANUP_TIMEOUT: Duration = Duration::from_secs(5);
    /// How long one chunk may take to be written: a connection that stops
    /// answering (without closing) fails the chunk instead of holding the
    /// upload — and Stop — for ever.
    const CHUNK_TIMEOUT: Duration = Duration::from_secs(60);
    /// The highest number tried for a free `name N`.
    const MAX_KEEP_BOTH: u32 = 10_000;

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    /// Four of `[0-9a-z]`, different from call to call.
    fn suffix() -> String {
        const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
        let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
        hasher.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
        hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default());
        let mut n = hasher.finish();
        (0..4)
            .map(|_| {
                let c = DIGITS[(n % 36) as usize] as char;
                n /= 36;
                c
            })
            .collect()
    }

    /// `.<name>.vellis-upload-<4 characters>` in `dir` (契約5; a long name is
    /// cut, see [`temp_file_name`]).
    fn temp_name(dir: &str, name: &str) -> String {
        join(dir, &temp_file_name(name, &suffix()))
    }

    /// The error of a request to the host that did not answer in time (no
    /// name or path in it, 契約11).
    fn timed_out() -> FsError {
        FsError::Io(std::io::Error::from(std::io::ErrorKind::TimedOut))
    }

    /// `fut` (a request to the host), failed with [`timed_out`] past `limit`.
    async fn within<T>(limit: Duration, fut: impl std::future::Future<Output = Result<T, FsError>>) -> Result<T, FsError> {
        tokio::time::timeout(limit, fut).await.unwrap_or_else(|_| Err(timed_out()))
    }

    /// The upload's session, every request limited to one time each: a
    /// connection that stops answering fails the request instead of holding
    /// the upload (and Stop) for ever. Each request of [`replace_file`] is
    /// limited on its own, so the putting back of the old file still runs.
    struct Timed<'a> {
        sftp: &'a SftpSession,
        limit: Duration,
    }

    impl Timed<'_> {
        async fn run<T>(&self, fut: impl std::future::Future<Output = Result<T, OpError>> + Send) -> Result<T, OpError> {
            tokio::time::timeout(self.limit, fut).await.unwrap_or_else(|_| Err(OpError::Disconnected(timed_out())))
        }
    }

    #[async_trait::async_trait]
    impl SftpOps for Timed<'_> {
        async fn kind_of(&self, path: &str) -> Result<Option<ExistingKind>, OpError> {
            self.run(<SftpSession as SftpOps>::kind_of(self.sftp, path)).await
        }

        async fn rename(&self, from: &str, to: &str) -> Result<(), OpError> {
            self.run(<SftpSession as SftpOps>::rename(self.sftp, from, to)).await
        }

        async fn remove_file(&self, path: &str) -> Result<(), OpError> {
            self.run(<SftpSession as SftpOps>::remove_file(self.sftp, path)).await
        }
    }

    /// A plain folder at `path` (not a link), or why not: missing is
    /// `NotFound`, anything else `PermissionDenied`.
    async fn plain_dir(sftp: &(impl SftpOps + ?Sized), path: &str) -> Result<(), OpError> {
        match sftp.kind_of(path).await? {
            Some(ExistingKind::Dir) => Ok(()),
            None => Err(OpError::Failed(FsError::NotFound("a folder on the way is missing".to_string()))),
            Some(_) => Err(OpError::Failed(denied("a folder on the way is not a plain folder (a file or a symbolic link)"))),
        }
    }

    /// The destination folder is there: `root` (followed, it may be a link on
    /// the host) is a folder, and every folder below it down to `dest` is a
    /// plain folder.
    async fn check_dest_on_host(sftp: &SftpSession, root: &str, dest: &str) -> Result<(), OpError> {
        match sftp.metadata(root).await.map_err(classify_sftp_error) {
            Ok(meta) if meta.is_dir() => {}
            Ok(_) => return Err(OpError::Failed(denied("the root is not a folder"))),
            Err(e) => return Err(e),
        }
        for path in folders_below(root, dest) {
            plain_dir(sftp, &path).await?;
        }
        Ok(())
    }

    /// Remove the temporary file `temp` on the upload's session, or, when that
    /// fails (the connection may be lost), over a connection of the pool that
    /// is opened again. Each try waits [`CLEANUP_TIMEOUT`] at most; a failure
    /// is ignored (best-effort).
    async fn remove_quietly(session: &Session, reopen: &SshProvider, authority: &Authority, temp: &str) {
        if let Ok(Ok(())) = tokio::time::timeout(CLEANUP_TIMEOUT, session.sftp().remove_file(temp)).await {
            return;
        }
        let again = reopen.run_sftp(authority, |session| async move { session.sftp().remove_file(temp).await.map_err(classify_sftp_error) });
        let _ = tokio::time::timeout(CLEANUP_TIMEOUT, again).await;
    }

    /// The first `named(name, N)` (from 2) that is free in `dir` and not
    /// already given to something of this upload (`taken`, relative to the
    /// destination; `dir_rel` is `dir` relative to it).
    async fn free_name(
        sftp: &(impl SftpOps + ?Sized),
        dir: &str,
        dir_rel: &str,
        name: &str,
        named: fn(&str, u32) -> String,
        taken: &HashSet<String>,
    ) -> Result<String, OpError> {
        for n in 2..=MAX_KEEP_BOTH {
            let candidate = named(name, n);
            if !taken.contains(&rel_join(dir_rel, &candidate)) && sftp.kind_of(&join(dir, &candidate)).await?.is_none() {
                return Ok(candidate);
            }
        }
        Err(OpError::Failed(denied("no free name is left")))
    }

    impl SshProvider {
        /// The dropped things whose names are taken in `dest_dir`, in the
        /// order given, nested ones too (契約4). A thing whose parent is not a
        /// folder on the host (missing, or a file) is skipped. Nothing is
        /// written. `dest_dir` must be `allowed_root` or under it, and every
        /// `rel_path` sound — otherwise `PermissionDenied` with nothing asked.
        pub async fn upload_conflicts(
            &self,
            authority: &Authority,
            allowed_root: &str,
            dest_dir: &str,
            items: &[UploadItem],
        ) -> Result<Vec<Conflict>, FsError> {
            check_destination(allowed_root, dest_dir)?;
            for item in items {
                rel_components(&item.rel_path)?;
            }
            let (root, dest) = (trim_dir(allowed_root), trim_dir(dest_dir));
            self.run_sftp(authority, |session| async move {
                let sftp = session.sftp();
                check_dest_on_host(sftp, root, dest).await?;
                let mut folders: HashSet<String> = HashSet::from([String::new()]);
                let mut out = Vec::new();
                for item in items {
                    let parts = rel_components(&item.rel_path).map_err(OpError::Failed)?;
                    let parent = parts[..parts.len() - 1].join("/");
                    if !folders.contains(&parent) {
                        continue;
                    }
                    if let Some(existing) = sftp.kind_of(&join(dest, &item.rel_path)).await? {
                        if existing == ExistingKind::Dir && item.kind == UploadKind::Dir {
                            folders.insert(item.rel_path.clone());
                        }
                        out.push(Conflict { rel_path: item.rel_path.clone(), existing });
                    }
                }
                Ok(out)
            })
            .await
        }

        /// Start an upload of `total_bytes` in all into `dest_dir` (契約3〜7).
        /// Over [`UPLOAD_MAX_TOTAL_BYTES`], or a `dest_dir` that is not
        /// `allowed_root` or under it, is `PermissionDenied` before anything is
        /// sent. A `dest_dir` that is not there is an error (it is not made); a
        /// link on the way below the root is `PermissionDenied`.
        pub async fn upload_begin(
            &self,
            authority: &Authority,
            allowed_root: &str,
            dest_dir: &str,
            resolution: Resolution,
            total_bytes: u64,
        ) -> Result<UploadWriter, FsError> {
            if total_bytes > UPLOAD_MAX_TOTAL_BYTES {
                return Err(denied(OVER_LIMIT_MESSAGE));
            }
            check_destination(allowed_root, dest_dir)?;
            let (root, dest) = (trim_dir(allowed_root), trim_dir(dest_dir));
            let session = self
                .run_sftp(authority, |session| async move {
                    check_dest_on_host(session.sftp(), root, dest).await?;
                    Ok(session)
                })
                .await?;
            Ok(UploadWriter {
                session,
                reopen: self.shared(),
                authority: authority.clone(),
                dest: dest.to_string(),
                resolution,
                remaining: total_bytes,
                renamed: HashMap::new(),
                checked: HashSet::new(),
                placed: HashSet::new(),
                current: None,
                broken: false,
                chunk_timeout: CHUNK_TIMEOUT,
            })
        }
    }

    /// The file being written now.
    struct Current {
        file: Option<File>,
        temp: String,
        /// The folder it goes in: on the host, and relative to the destination.
        dir: String,
        dir_rel: String,
        name: String,
    }

    /// One upload in progress (see [`SshProvider::upload_begin`]). It keeps
    /// the SFTP session it started on: a connection lost on the way fails what
    /// follows, it is not opened again (契約8).
    pub struct UploadWriter {
        session: Arc<Session>,
        /// The same provider, to remove a temporary file over a new
        /// connection once this one is lost (契約8 — nothing else uses it).
        reopen: SshProvider,
        authority: Authority,
        dest: String,
        resolution: Resolution,
        /// What may still be written (the total declared at the start).
        remaining: u64,
        /// The folders made under another name (`dir` → `dir 2`), by the
        /// relative path the page sent.
        renamed: HashMap<String, String>,
        /// The folders (relative, as written on the host) known to be plain
        /// folders.
        checked: HashSet<String>,
        /// What this upload made or wrote (relative, as on the host): a name
        /// here is never replaced or merged into by another thing of the
        /// same upload, nor given to one.
        placed: HashSet<String>,
        current: Option<Current>,
        /// A write of the file being written failed on the host: what was
        /// sent of it is not known, so nothing more is written to it (nor is
        /// another started or it finished) until Stop
        /// ([`UploadWriter::abort_file`]) removes it.
        broken: bool,
        /// How long one chunk — and each other request to the host — may take ([`CHUNK_TIMEOUT`] unless set).
        chunk_timeout: Duration,
    }

    impl UploadWriter {
        fn sftp(&self) -> &SftpSession {
            self.session.sftp()
        }

        /// The session with every request limited to [`Self::chunk_timeout`].
        fn ops(&self) -> Timed<'_> {
            Timed { sftp: self.sftp(), limit: self.chunk_timeout }
        }

        /// Refused while the file being written is broken (see `broken`).
        fn check_not_broken(&self) -> Result<(), FsError> {
            if self.broken {
                return Err(FsError::Io(std::io::Error::from(std::io::ErrorKind::Other)));
            }
            Ok(())
        }

        /// Remove the temporary file `temp` in the background (best-effort).
        fn remove_in_background(&self, temp: String) {
            let Ok(runtime) = tokio::runtime::Handle::try_current() else { return };
            let (session, reopen, authority) = (Arc::clone(&self.session), self.reopen.shared(), self.authority.clone());
            runtime.spawn(async move {
                remove_quietly(&session, &reopen, &authority, &temp).await;
            });
        }

        /// How long one chunk may take to be written (the tests shorten it).
        pub fn set_chunk_timeout(&mut self, timeout: Duration) {
            self.chunk_timeout = timeout;
        }

        /// Where the page's parent folder `parts[..last]` is on the host,
        /// relative to the destination (after the renames of folders made
        /// under another name).
        fn parent_rel(&self, parts: &[&str]) -> String {
            let mut actual = String::new();
            for i in 0..parts.len() - 1 {
                let sent = parts[..=i].join("/");
                actual = match self.renamed.get(&sent) {
                    Some(made) => made.clone(),
                    None => rel_join(&actual, parts[i]),
                };
            }
            actual
        }

        /// Every folder from the destination down to `rel` is a plain folder.
        async fn check_folders(&mut self, rel: &str) -> Result<(), FsError> {
            let mut at = String::new();
            for part in rel.split('/').filter(|p| !p.is_empty()) {
                at = rel_join(&at, part);
                if self.checked.contains(&at) {
                    continue;
                }
                plain_dir(&self.ops(), &join(&self.dest, &at)).await?;
                self.checked.insert(at.clone());
            }
            Ok(())
        }

        /// Make the folder `rel_path` (sent as such), and answer where it is
        /// (relative to the destination). A folder there is used under
        /// `Replace` and given `name 2` under `KeepBoth`; a file or a link
        /// there gives the folder `name 2` under both. What is sent into it
        /// afterwards goes where it was made.
        pub async fn make_dir(&mut self, rel_path: &str) -> Result<String, FsError> {
            let parts = rel_components(rel_path)?;
            let parent_rel = self.parent_rel(&parts);
            self.check_folders(&parent_rel).await?;
            let parent = join(&self.dest, &parent_rel);
            let name = parts[parts.len() - 1];
            let existing = self.ops().kind_of(&join(&parent, name)).await?;
            let ours = self.placed.contains(&rel_join(&parent_rel, name));
            let made_name = match (existing, self.resolution) {
                (Some(ExistingKind::Dir), Resolution::Replace) if !ours => name.to_string(),
                (None, _) => {
                    self.create_dir(&join(&parent, name)).await?;
                    name.to_string()
                }
                _ => {
                    let free = free_name(&self.ops(), &parent, &parent_rel, name, folder_kept_name, &self.placed).await?;
                    self.create_dir(&join(&parent, &free)).await?;
                    free
                }
            };
            let made = rel_join(&parent_rel, &made_name);
            if made != rel_path {
                self.renamed.insert(rel_path.to_string(), made.clone());
            }
            self.checked.insert(made.clone());
            self.placed.insert(made.clone());
            Ok(made)
        }

        /// `mkdir` with the remote's default mode. A plain folder made there
        /// meanwhile is fine.
        async fn create_dir(&self, path: &str) -> Result<(), FsError> {
            let made = tokio::time::timeout(self.chunk_timeout, self.sftp().create_dir(path)).await.map_err(|_| timed_out())?;
            if let Err(e) = made {
                if self.ops().kind_of(path).await? != Some(ExistingKind::Dir) {
                    return Err(classify_sftp_error(e).into_fs());
                }
            }
            Ok(())
        }

        /// Start writing the file `rel_path` (under a temporary name in its
        /// folder). A file still open is stopped first.
        pub async fn start_file(&mut self, rel_path: &str) -> Result<(), FsError> {
            self.check_not_broken()?;
            self.abort_file().await;
            let parts = rel_components(rel_path)?;
            let dir_rel = self.parent_rel(&parts);
            self.check_folders(&dir_rel).await?;
            let dir = join(&self.dest, &dir_rel);
            let name = parts[parts.len() - 1].to_string();
            let temp = temp_name(&dir, &name);
            let flags = OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE;
            let open = async { self.sftp().open_with_flags(temp.as_str(), flags).await.map_err(|e| classify_sftp_error(e).into_fs()) };
            let file = match within(self.chunk_timeout, open).await {
                Ok(file) => file,
                Err(e) => {
                    // A timed-out open may still make the file on the host:
                    // nothing else knows its name, so remove it once it can be.
                    if matches!(&e, FsError::Io(io) if io.kind() == std::io::ErrorKind::TimedOut) {
                        self.remove_in_background(temp);
                    }
                    return Err(e);
                }
            };
            self.current = Some(Current { file: Some(file), temp, dir, dir_rel, name });
            Ok(())
        }

        /// Write the next part of the file being written. Past the total
        /// declared at the start, or more than [`UPLOAD_MAX_CHUNK_BYTES`] at
        /// once, is `PermissionDenied` (nothing is written). A failed write
        /// (or one past [`Self::chunk_timeout`]) breaks the file: it stays the
        /// one being written, so Stop still removes it, but nothing more is
        /// written to it.
        pub async fn write_chunk(&mut self, bytes: &[u8]) -> Result<(), FsError> {
            self.check_not_broken()?;
            if bytes.len() > UPLOAD_MAX_CHUNK_BYTES {
                return Err(denied("a chunk is too large"));
            }
            let len = bytes.len() as u64;
            if len > self.remaining {
                return Err(denied("more than the declared total"));
            }
            let Some(file) = self.current.as_mut().and_then(|c| c.file.as_mut()) else {
                return Err(denied("no file is being written"));
            };
            self.remaining -= len;
            let written = match tokio::time::timeout(self.chunk_timeout, file.write_all(bytes)).await {
                Ok(written) => written.map_err(|e| classify_io_error(e).into_fs()),
                Err(_) => Err(timed_out()),
            };
            if written.is_err() {
                // Part of it may have reached the host and the handle is half
                // way through a write: it is let go, never written to again.
                self.broken = true;
                if let Some(current) = self.current.as_mut() {
                    drop(current.file.take());
                }
            }
            written
        }

        /// Close the file being written and give it its name; answer where it
        /// is (relative to the destination). A file there is replaced under
        /// `Replace` (moved aside first, put back if the rename fails) and
        /// kept under `KeepBoth` (the new one is `name 2.png` …); a folder or
        /// a link there is kept under both. On a failure the temporary file is
        /// removed (in the background when the host did not answer in time).
        pub async fn finish_file(&mut self) -> Result<String, FsError> {
            self.check_not_broken()?;
            let Some(mut current) = self.current.take() else {
                return Err(denied("no file is being written"));
            };
            let result = self.place(&mut current).await;
            match result {
                Ok(name) => {
                    let rel = rel_join(&current.dir_rel, &name);
                    self.placed.insert(rel.clone());
                    Ok(rel)
                }
                Err(e) => {
                    drop(current.file.take());
                    if matches!(&e, FsError::Io(io) if io.kind() == std::io::ErrorKind::TimedOut) {
                        // A stalled host: not waited on again here.
                        self.remove_in_background(current.temp);
                    } else {
                        remove_quietly(&self.session, &self.reopen, &self.authority, &current.temp).await;
                    }
                    Err(e)
                }
            }
        }

        async fn place(&self, current: &mut Current) -> Result<String, FsError> {
            if let Some(mut file) = current.file.take() {
                within(self.chunk_timeout, async { file.shutdown().await.map_err(|e| classify_io_error(e).into_fs()) }).await?;
            }
            let sftp = &self.ops();
            let target = join(&current.dir, &current.name);
            let ours = self.placed.contains(&rel_join(&current.dir_rel, &current.name));
            let final_name = match (sftp.kind_of(&target).await?, self.resolution) {
                (None, _) => {
                    SftpOps::rename(sftp, &current.temp, &target).await?;
                    current.name.clone()
                }
                (Some(ExistingKind::File), Resolution::Replace) if !ours => {
                    let backup = temp_name(&current.dir, &current.name);
                    replace_file(sftp, &current.temp, &target, &backup).await?;
                    current.name.clone()
                }
                _ => {
                    let free = free_name(sftp, &current.dir, &current.dir_rel, &current.name, keep_both_name, &self.placed).await?;
                    SftpOps::rename(sftp, &current.temp, &join(&current.dir, &free)).await?;
                    free
                }
            };
            Ok(final_name)
        }

        /// Stop the file being written: its temporary file is removed and
        /// nothing goes under its name. What was finished stays. A lost
        /// connection is not waited on for long and is not an error: the
        /// temporary file is removed over a new connection when the host can
        /// be reached again (best-effort).
        pub async fn abort_file(&mut self) {
            self.broken = false;
            let Some(mut current) = self.current.take() else { return };
            if let Some(mut file) = current.file.take() {
                let _ = tokio::time::timeout(CLEANUP_TIMEOUT, file.shutdown()).await;
            }
            remove_quietly(&self.session, &self.reopen, &self.authority, &current.temp).await;
        }

        /// End the upload: a file still being written is stopped. The session
        /// stays with the provider's pool.
        pub async fn finish(mut self) -> Result<(), FsError> {
            self.abort_file().await;
            Ok(())
        }
    }

    impl Drop for UploadWriter {
        /// An upload dropped with a file open (a closed window) removes that
        /// file's temporary name in the background.
        fn drop(&mut self) {
            let Some(mut current) = self.current.take() else { return };
            drop(current.file.take());
            self.remove_in_background(current.temp);
        }
    }
}
