//! SFTP writes, kept inside one allowed folder (要件120 契約4 — shared with 要件121).
//!
//! Vellis's ssh connection reads; this module is where it may write, and only
//! under an `allowed_root` the caller names (要件120: `~/.cache/vellis/drops`).
//! The check is done on the strings before anything is sent
//! ([`check_within_allowed_root`]), and again on the server for the folders
//! below the allowed root: none of them may be a symbolic link, so a link
//! planted inside the allowed root cannot carry a write outside it.
//!
//! - Missing folders (the allowed root's own parents included) are made with
//!   0700.
//! - A file is written to a temporary name in the same folder and then renamed
//!   to its name, so a half-written file never sits under the final name; a
//!   failed write removes the temporary file. A plain file already under the
//!   name is replaced ([`replace_file`]: moved aside first, put back when the
//!   rename fails — 要件121); a folder or a symbolic link there is refused.
//! - SFTP only: no command is run on the host. Nothing here logs the contents,
//!   the names or the paths (要件120 契約11).

// The path helpers serve the SFTP side only.
#![cfg_attr(not(feature = "provider-ssh"), allow(dead_code))]

use crate::errors::FsError;

/// Whether `target` lies strictly under `allowed_root` (not the root itself),
/// judged on the strings alone. Both must be absolute POSIX paths (start with
/// `/`), carry no NUL, and have no `..` component — even one that would
/// resolve back inside. A trailing `/` on `allowed_root` makes no difference.
/// Anything else is `Err(FsError::PermissionDenied(_))`. The error text never
/// carries the paths.
pub fn check_within_allowed_root(allowed_root: &str, target: &str) -> Result<(), FsError> {
    let refused = || Err(FsError::PermissionDenied("the path is outside the folder Vellis may write to".to_string()));
    let sound = |p: &str| p.starts_with('/') && !p.contains('\0') && !p.split('/').any(|c| c == "..");
    if !sound(allowed_root) || !sound(target) {
        return refused();
    }
    let root = allowed_root.trim_end_matches('/');
    let Some(rest) = target.strip_prefix(root).and_then(|r| r.strip_prefix('/')) else {
        return refused();
    };
    if rest.trim_matches('/').is_empty() {
        return refused();
    }
    Ok(())
}

/// `path` without its trailing `/`s, `/` for the top.
pub(super) fn trim_dir(path: &str) -> &str {
    match path.trim_end_matches('/') {
        "" => "/",
        p => p,
    }
}

/// The folder `path` is in (`/` for a path right under the top).
pub(super) fn parent_of(path: &str) -> &str {
    match trim_dir(path).rsplit_once('/') {
        Some(("", _)) | None => "/",
        Some((parent, _)) => parent,
    }
}

/// The folders strictly below `root` down to `dir`, from the top down
/// (empty when `dir` is `root` or not under it).
pub(super) fn folders_below(root: &str, dir: &str) -> Vec<String> {
    let root = root.trim_end_matches('/');
    let Some(rest) = dir.strip_prefix(root).and_then(|r| r.strip_prefix('/')) else {
        return Vec::new();
    };
    let mut at = root.to_string();
    rest.split('/')
        .filter(|c| !c.is_empty())
        .map(|c| {
            at.push('/');
            at.push_str(c);
            at.clone()
        })
        .collect()
}

/// `dir/name` without doubling the `/` under the top.
pub(super) fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// What already sits under a name. Links are not followed (`Other`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ExistingKind {
    File,
    Dir,
    Other,
}

/// The SFTP operations [`replace_file`] uses (the real one is the
/// `SftpSession`; tests use a fake).
#[cfg(feature = "provider-ssh")]
#[async_trait::async_trait]
pub trait SftpOps: Send + Sync {
    /// What is at `path`, links not followed (a link is `Other`); `None`
    /// when nothing is there.
    async fn kind_of(&self, path: &str) -> Result<Option<ExistingKind>, crate::fs::ssh_pool::OpError>;
    /// SFTP v3's rename: fails when something is at `to`.
    async fn rename(&self, from: &str, to: &str) -> Result<(), crate::fs::ssh_pool::OpError>;
    async fn remove_file(&self, path: &str) -> Result<(), crate::fs::ssh_pool::OpError>;
}

#[cfg(feature = "provider-ssh")]
/// After a timed-out `rename(temp, target)`: `Some(true)` when the move is
/// seen done (the name is there, the temporary name gone, the backup still
/// there), `Some(false)` when it is not, `None` when the host cannot be asked.
async fn moved_in(ops: &(impl SftpOps + ?Sized), temp: &str, target: &str, backup: &str) -> Option<bool> {
    let target_there = ops.kind_of(target).await.ok()?.is_some();
    let temp_there = ops.kind_of(temp).await.ok()?.is_some();
    let backup_there = ops.kind_of(backup).await.ok()?.is_some();
    Some(target_there && !temp_there && backup_there)
}

/// Give the finished temporary file `temp` the name `target` (要件121
/// 契約5). `backup` is an unused name in the same folder, chosen by the caller.
/// - Nothing at `target`: `temp` is renamed to it.
/// - A plain file at `target`: it is moved aside to `backup`, `temp` is
///   renamed to `target`, and then `backup` is removed. When the second rename
///   fails, `backup` is renamed back to `target` and the first failure is
///   returned — the old file is never gone before the new one is in place.
///   When that rename times out, the host is looked at first: if the move is
///   seen done, the backup is removed and the replace is told as done; if the
///   host cannot be asked, the backup is kept and the time-out returned.
/// - A folder, a link or anything else: refused (`PermissionDenied`), nothing
///   is changed.
///
/// Removing `temp` after a failure is the caller's.
#[cfg(feature = "provider-ssh")]
pub async fn replace_file(ops: &(impl SftpOps + ?Sized), temp: &str, target: &str, backup: &str) -> Result<(), crate::fs::ssh_pool::OpError> {
    use crate::fs::ssh_pool::OpError;
    match ops.kind_of(target).await? {
        None => ops.rename(temp, target).await,
        Some(ExistingKind::File) => {
            match ops.rename(target, backup).await {
                Ok(()) => {}
                // A timed-out move may still have happened on the host: put the old file back.
                Err(e @ OpError::Disconnected(_)) => {
                    let _ = ops.rename(backup, target).await;
                    return Err(e);
                }
                Err(e) => return Err(e),
            }
            match ops.rename(temp, target).await {
                Ok(()) => {}
                // A timed-out move may still have happened on the host: look before undoing it.
                Err(e @ OpError::Disconnected(_)) => match moved_in(ops, temp, target, backup).await {
                    Some(true) => {
                        let _ = ops.remove_file(backup).await;
                        return Ok(());
                    }
                    Some(false) => {
                        let _ = ops.rename(backup, target).await;
                        return Err(e);
                    }
                    // The state cannot be seen: keep the backup (the old contents) as it is.
                    None => return Err(e),
                },
                Err(e) => {
                    let _ = ops.rename(backup, target).await;
                    return Err(e);
                }
            }
            // The new file is in place; a backup that cannot be removed does not undo that.
            let _ = ops.remove_file(backup).await;
            Ok(())
        }
        Some(_) => Err(OpError::Failed(FsError::PermissionDenied("the path names a folder or a link, not a file".to_string()))),
    }
}

#[cfg(feature = "provider-ssh")]
mod remote {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    use russh_sftp::client::SftpSession;
    use russh_sftp::protocol::{FileAttributes, OpenFlags};
    use tokio::io::AsyncWriteExt;

    use super::{check_within_allowed_root, folders_below, join, parent_of, replace_file, trim_dir, ExistingKind, SftpOps};
    use crate::errors::FsError;
    use crate::fs::ssh::{classify_io_error, classify_sftp_error, SshProvider};
    use crate::fs::ssh_pool::OpError;
    use crate::fs::uri::Authority;

    #[async_trait::async_trait]
    impl SftpOps for SftpSession {
        async fn kind_of(&self, path: &str) -> Result<Option<ExistingKind>, OpError> {
            match self.symlink_metadata(path).await.map_err(classify_sftp_error) {
                Ok(meta) if meta.is_symlink() => Ok(Some(ExistingKind::Other)),
                Ok(meta) if meta.is_dir() => Ok(Some(ExistingKind::Dir)),
                Ok(meta) if meta.file_type().is_file() => Ok(Some(ExistingKind::File)),
                Ok(_) => Ok(Some(ExistingKind::Other)),
                Err(OpError::Failed(FsError::NotFound(_))) => Ok(None),
                Err(e) => Err(e),
            }
        }

        async fn rename(&self, from: &str, to: &str) -> Result<(), OpError> {
            SftpSession::rename(self, from, to).await.map_err(classify_sftp_error)
        }

        async fn remove_file(&self, path: &str) -> Result<(), OpError> {
            SftpSession::remove_file(self, path).await.map_err(classify_sftp_error)
        }
    }

    /// Folders this module makes, and the temporary files it writes.
    const DIR_MODE: u32 = 0o700;
    const FILE_MODE: u32 = 0o600;

    static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

    fn mode(bits: u32) -> FileAttributes {
        FileAttributes { permissions: Some(bits), ..FileAttributes::empty() }
    }

    fn denied() -> OpError {
        OpError::Failed(FsError::PermissionDenied(
            "a folder on the way is not a plain folder (a file or a symbolic link)".to_string(),
        ))
    }

    /// What sits at `path`: `Some(is a plain folder)`, or `None` when nothing
    /// is there. `follow` follows a symbolic link (for the allowed root and
    /// above, which may be links on the host); without it a link is not a
    /// plain folder.
    async fn probe(sftp: &SftpSession, path: &str, follow: bool) -> Result<Option<bool>, OpError> {
        let got = if follow { sftp.metadata(path).await } else { sftp.symlink_metadata(path).await };
        match got.map_err(classify_sftp_error) {
            Ok(meta) => Ok(Some(meta.is_dir() && !meta.is_symlink())),
            Err(OpError::Failed(FsError::NotFound(_))) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Make the folder `path` with 0700 (the server applies its umask to
    /// `mkdir`, so the mode is set again right after).
    async fn make_dir(sftp: &SftpSession, path: &str) -> Result<(), OpError> {
        if let Err(e) = sftp.create_dir(path).await {
            // Made meanwhile by someone else is fine, as long as it is a plain folder.
            return match probe(sftp, path, false).await? {
                Some(true) => Ok(()),
                _ => Err(classify_sftp_error(e)),
            };
        }
        sftp.set_metadata(path, mode(DIR_MODE)).await.map_err(classify_sftp_error)
    }

    /// Make `dir` and every missing folder above it, with 0700. The folders
    /// strictly below `root` must be plain folders where they exist (not
    /// links, not files); `root` and the folders above it are followed.
    async fn ensure_dirs(sftp: &SftpSession, root: &str, dir: &str) -> Result<(), OpError> {
        let below = folders_below(root, dir);
        let mut missing_from = below.len();
        for (i, path) in below.iter().enumerate() {
            match probe(sftp, path, false).await? {
                Some(true) => continue,
                Some(false) => return Err(denied()),
                None => {
                    missing_from = i;
                    break;
                }
            }
        }
        if missing_from == 0 {
            ensure_root(sftp, trim_dir(root)).await?;
        }
        for path in &below[missing_from..] {
            make_dir(sftp, path).await?;
        }
        Ok(())
    }

    /// Make `root` and the folders above it that are missing (walking up to
    /// the first one that exists).
    async fn ensure_root(sftp: &SftpSession, root: &str) -> Result<(), OpError> {
        let mut missing = Vec::new();
        let mut at = root;
        loop {
            match probe(sftp, at, true).await? {
                Some(true) => break,
                Some(false) => return Err(denied()),
                None if at == "/" => break,
                None => {
                    missing.push(at);
                    at = parent_of(at);
                }
            }
        }
        for path in missing.iter().rev() {
            make_dir(sftp, path).await?;
        }
        Ok(())
    }

    /// A name in `dir` starting with `prefix` that no other write of this
    /// process uses (short whatever the file's own name is).
    fn scratch_path(dir: &str, prefix: &str) -> String {
        let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(0);
        join(dir, &format!("{prefix}{}-{n}-{nanos:08x}", std::process::id()))
    }

    /// A temporary name in `dir` for a file being written.
    fn temp_path(dir: &str) -> String {
        scratch_path(dir, ".vellis-tmp-")
    }

    /// Write `bytes` to a new temporary file in `target`'s folder and rename
    /// it to `target`. Whatever fails, the temporary file is removed (when the
    /// connection still answers).
    async fn put_file(sftp: &SftpSession, target: &str, bytes: &[u8]) -> Result<(), OpError> {
        let temp = temp_path(parent_of(target));
        let flags = OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE;
        let mut file = sftp
            .open_with_flags_and_attributes(temp.as_str(), flags, mode(FILE_MODE))
            .await
            .map_err(classify_sftp_error)?;
        let written = async {
            file.write_all(bytes).await.map_err(classify_io_error)?;
            file.shutdown().await.map_err(classify_io_error)
        }
        .await;
        drop(file);
        let result = match written {
            Ok(()) => replace_file(sftp, temp.as_str(), target, scratch_path(parent_of(target), ".vellis-bak-").as_str()).await,
            Err(e) => Err(e),
        };
        if result.is_err() {
            let _ = sftp.remove_file(temp.as_str()).await;
        }
        result
    }

    impl SshProvider {
        /// The remote home: the folder the SFTP session starts in, resolved
        /// with `realpath(".")` (`~` resolved, absolute).
        pub async fn remote_home(&self, authority: &Authority) -> Result<String, FsError> {
            let home = self
                .run_sftp(authority, |session| async move {
                    session.sftp().canonicalize(".").await.map_err(classify_sftp_error)
                })
                .await?;
            if !home.starts_with('/') {
                return Err(FsError::Io(std::io::Error::other("ssh: the remote home is not an absolute path")));
            }
            Ok(home)
        }

        /// Write `bytes` to `target`, only when
        /// `check_within_allowed_root(allowed_root, target)` passes — otherwise
        /// nothing is opened or written. Missing parent folders are made with
        /// 0700; the folders below `allowed_root` must not be links. The file
        /// goes to a temporary name in the same folder first and is then renamed
        /// to `target` (no temporary file is left behind).
        pub async fn write_file_within(
            &self,
            authority: &Authority,
            allowed_root: &str,
            target: &str,
            bytes: &[u8],
        ) -> Result<(), FsError> {
            self.write_within(authority, allowed_root, target, bytes, true).await
        }

        /// `write_file_within` for a file whose folder the caller has just
        /// made with `make_dir_within` (the drop folder of `send_drop`): the
        /// same check on the strings, the same temporary name and rename, but
        /// the folders are not looked at again (one fewer round trip per file).
        /// The failure tells a connection that could not be made or kept
        /// (`OpError::Disconnected`) from a file that could not be written.
        pub(crate) async fn write_file_in_made_dir_within(
            &self,
            authority: &Authority,
            allowed_root: &str,
            target: &str,
            bytes: &[u8],
        ) -> Result<(), OpError> {
            self.write_within_op(authority, allowed_root, target, bytes, false).await
        }

        async fn write_within(
            &self,
            authority: &Authority,
            allowed_root: &str,
            target: &str,
            bytes: &[u8],
            make_parents: bool,
        ) -> Result<(), FsError> {
            self.write_within_op(authority, allowed_root, target, bytes, make_parents).await.map_err(FsError::from)
        }

        async fn write_within_op(
            &self,
            authority: &Authority,
            allowed_root: &str,
            target: &str,
            bytes: &[u8],
            make_parents: bool,
        ) -> Result<(), OpError> {
            check_within_allowed_root(allowed_root, target).map_err(OpError::Failed)?;
            if target.ends_with('/') {
                return Err(OpError::Failed(FsError::PermissionDenied("the path names a folder, not a file".to_string())));
            }
            let parent = parent_of(target);
            self.run_sftp_op(authority, |session| async move {
                if make_parents {
                    ensure_dirs(session.sftp(), allowed_root, parent).await?;
                }
                put_file(session.sftp(), target, bytes).await
            })
            .await
        }

        /// Make the folder `target` (and the missing folders above it) with
        /// 0700, only when `check_within_allowed_root(allowed_root, target)`
        /// passes. A plain folder already there is fine.
        pub async fn make_dir_within(&self, authority: &Authority, allowed_root: &str, target: &str) -> Result<(), FsError> {
            check_within_allowed_root(allowed_root, target)?;
            self.run_sftp(authority, |session| async move { ensure_dirs(session.sftp(), allowed_root, target).await })
                .await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parent_and_join() {
        assert_eq!(parent_of("/a/b/c"), "/a/b");
        assert_eq!(parent_of("/a"), "/");
        assert_eq!(parent_of("/a/b/"), "/a");
        assert_eq!(join("/", "x"), "/x");
        assert_eq!(join("/a", "x"), "/a/x");
    }

    #[test]
    fn folders_below_the_root() {
        assert_eq!(folders_below("/h/drops", "/h/drops/a/b"), vec!["/h/drops/a", "/h/drops/a/b"]);
        assert_eq!(folders_below("/h/drops/", "/h/drops/a"), vec!["/h/drops/a"]);
        assert!(folders_below("/h/drops", "/h/drops").is_empty());
        assert!(folders_below("/h/drops", "/h/drops-evil/a").is_empty());
        assert_eq!(folders_below("/", "/a"), vec!["/a"]);
    }

    #[test]
    fn the_top_as_the_allowed_root() {
        assert!(check_within_allowed_root("/", "/x").is_ok());
        assert!(check_within_allowed_root("/", "/").is_err());
    }
}
