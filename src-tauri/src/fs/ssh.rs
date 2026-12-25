//! SSH / SFTP file provider (Phase 2 P2.1 — minimal read-only).
//!
//! Scope of this module
//! ====================
//! - Connect to `ssh://user@host:port/...` URIs. The URI authority is
//!   resolved through `ssh -G <host>` so that `~/.ssh/config` Host /
//!   Match / Include directives apply (anything `ssh <host>` understands
//!   works for `ssh://<host>/...` URIs). URI explicit fields take
//!   precedence over the resolved values.
//! - Authenticate via **ssh-agent only** (SSH_AUTH_SOCK). The
//!   `IdentityAgent` ssh_config directive is intentionally *not*
//!   honoured in this milestone — its handling is deferred until we
//!   have a robust fallback path between configured agents.
//! - Verify the server key against `~/.ssh/known_hosts`:
//!     * Known host + matching key → accept silently.
//!     * Known host + different key → reject hard (possible MITM).
//!     * Unknown host → trust-on-first-use (TOFU): accept, learn the key,
//!       and emit a warn-level log entry. This matches OpenSSH's default
//!       `StrictHostKeyChecking=accept-new` behaviour.
//! - SFTP-backed `list` / `stat` / `read_bytes`; reading parts of a file is
//!   in `super::ssh_read` (要件133).
//! - Keep one SSH + SFTP connection per `user@host:port` in a
//!   `ConnectionPool` (`super::ssh_pool`). Before a kept connection is handed
//!   out its SSH transport is checked, and a closed one (sleep, network
//!   switch, server-side idle cut) is dropped and opened again. An SFTP
//!   operation that fails with a disconnection error drops the connection it
//!   used, opens a fresh one and runs once more — only once, so an
//!   unreachable host fails fast (要件#5 追補a / backlog 261).
//! - Give up opening a connection — TCP connect, key exchange,
//!   authentication and the SFTP start, all together — once it takes longer
//!   than `SSH_CONNECT_TIMEOUT` (要件#27 追補b 契約3). A host that accepts the
//!   TCP connection and then says nothing used to hold the caller forever.
//!
//! Authentication tries every identity ssh-agent offers; if none of those
//! succeeds, falls back to **unencrypted** `IdentityFile` keys read directly
//! from disk (the same files `ssh -G` reports for the host). Encrypted keys
//! are skipped — to use one, load it into the agent (`ssh-add`).
//!
//! `watch()` polls the remote path every two seconds and emits Modify /
//! Remove events when size or mtime changes — the closest equivalent to
//! notify's local FS events given that SFTP has no push notification. Each
//! round takes its connection from the pool afresh rather than holding one,
//! so a dropped connection is opened again by the next round. A round that
//! hits a disconnection emits nothing and keeps the last size / mtime; only
//! an error the server answered (the file is gone) emits Remove.
//!
//! Out of scope (tracked in follow-ups)
//! -----------------------------------
//! - Idle timeout for pooled connections.
//! - Passphrase prompt for encrypted IdentityFile keys.
//! - `IdentityAgent` ssh_config directive.
//! - `StrictHostKeyChecking=yes|ask` honouring (we default to TOFU).

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use std::future::Future;

use async_trait::async_trait;
use russh::client::{Config as ClientConfig, Handle, Handler};
use russh::keys::agent::client::AgentClient;
use russh::keys::{HashAlg, PrivateKey, PrivateKeyWithHashAlg, PublicKey};
use russh_sftp::client::{RawSftpSession, SftpSession};
use russh_sftp::protocol::{FileAttributes, FileType, OpenFlags};
use tokio::io::AsyncReadExt;
use tokio::sync::{mpsc, OnceCell};
use tracing::warn;

use crate::errors::FsError;

use super::entry::{Entry, FileKind, LinkInfo};
use super::provider::{FileProvider, WatchEvent, WatchEventKind, WatchHandle};
use super::read_cache::ReadCache;
use super::ssh_pool::{ConnectionPool, OpError, PooledConnection};
use super::ssh_read::{in_time, BlocksUnderWay, InFlight, ReadOrder, REQUEST_TIMEOUT};
use super::uri::{Authority, Uri};

/// Monotonic id assigned to every SshProvider watch handle for diagnostics.
static SSH_WATCH_ID: AtomicU64 = AtomicU64::new(1);

/// How often the poll-based watcher re-stats a remote file. SFTP has no
/// inotify-equivalent; the trade-off is latency vs. server load. Two
/// seconds matches the responsiveness expectation for a Markdown viewer
/// while staying well under the per-second SFTP request rate of any
/// reasonable server. This is the wait while the host answers; a
/// disconnection stretches it (see `next_poll_delay`).
pub const POLL_INTERVAL: Duration = Duration::from_secs(2);

/// The longest the poll-based watcher waits between rounds while the host
/// stays unreachable (要件#5 追補c 契約1).
pub const POLL_INTERVAL_MAX: Duration = Duration::from_secs(60);

/// The longest opening a connection may take — TCP connect, key exchange,
/// authentication and the SFTP start, together (要件#27 追補b 契約3). Past
/// this the open fails like any other failed open: the pool keeps nothing
/// and the next request opens afresh.
///
/// OpenSSH's own `ConnectTimeout` has no default; 20 seconds is long enough
/// for a slow link and short enough not to leave a root, a document or an
/// image waiting on a host that will never answer.
pub const SSH_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);

/// How often a read under way looks whether its connection has closed
/// (`Session::closed`).
const CLOSED_CHECK_INTERVAL: Duration = Duration::from_millis(200);

/// Server-key handler that consults `~/.ssh/known_hosts`.
///
/// - Known host + matching key → accept.
/// - Known host + different key → reject (possible MITM).
/// - Unknown host → TOFU: accept, write the key, warn.
struct KnownHostsVerifier {
    host: String,
    port: u16,
}

impl Handler for KnownHostsVerifier {
    type Error = russh::Error;

    fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> impl Future<Output = Result<bool, Self::Error>> + Send {
        let host = self.host.clone();
        let port = self.port;
        let key = server_public_key.clone();
        let fingerprint = server_public_key.fingerprint(Default::default()).to_string();

        async move {
            // Look up every key recorded for this host:port. We use
            // `known_host_keys` (rather than the boolean `check_known_hosts`)
            // because it lets us distinguish "host not in the file at all"
            // from "host is in the file but the keys don't match" — those
            // need opposite handling.
            let recorded = tokio::task::spawn_blocking({
                let host = host.clone();
                move || russh::keys::known_hosts::known_host_keys(&host, port)
            })
            .await
            .map_err(|e| russh::Error::from(std::io::Error::other(e.to_string())))?;

            let recorded = recorded.unwrap_or_default();

            if recorded.is_empty() {
                // No entries yet for this host — Trust On First Use.
                let learn_host = host.clone();
                let learn_key = key.clone();
                let learn_result = tokio::task::spawn_blocking(move || {
                    russh::keys::known_hosts::learn_known_hosts(
                        &learn_host,
                        port,
                        &learn_key,
                    )
                })
                .await
                .map_err(|e| russh::Error::from(std::io::Error::other(e.to_string())))?;

                match learn_result {
                    Ok(()) => warn!(
                        %host, port, %fingerprint,
                        "added new server key to ~/.ssh/known_hosts (first-time connection)"
                    ),
                    Err(e) => warn!(
                        %host, port, %fingerprint,
                        error = %e,
                        "failed to record server key in ~/.ssh/known_hosts; continuing without persisting it"
                    ),
                }
                return Ok(true);
            }

            // The host is already recorded. Accept iff the presented key
            // matches one of those entries; otherwise refuse — this is the
            // MITM defence. The user can investigate via `ssh-keygen -R
            // <host>` if they intentionally rotated the server key.
            let matches = recorded.iter().any(|(_line, recorded_key)| {
                *recorded_key == key
            });

            if matches {
                Ok(true)
            } else {
                warn!(
                    %host, port, %fingerprint,
                    "server key does not match ~/.ssh/known_hosts — refusing connection (possible MITM)"
                );
                Ok(false)
            }
        }
    }
}

/// Minimal per-authority SSH session state kept alive inside the provider.
///
/// The `russh::client::Handle` is held so that the underlying TCP connection
/// does not get dropped while the `SftpSession` is in use.
pub(super) struct Session {
    /// The underlying SSH connection. Dropping ends the SFTP channel.
    handle: Handle<KnownHostsVerifier>,
    /// SFTP session reused for every operation on this authority.
    sftp: SftpSession,
    /// A second sftp channel on the same connection, for reading parts of
    /// files (要件133 契約4). Opened by the first such read; `None` inside
    /// when the host refused it.
    ranges: OnceCell<Option<Arc<RawSftpSession>>>,
    /// What the reads of parts of files may have under way together.
    in_flight: Arc<InFlight>,
}

/// The pool's liveness check: the SSH transport's background task has ended
/// (EOF, reset, disconnect), so nothing sent on this session can arrive.
impl PooledConnection for Session {
    fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }
}

impl Session {
    /// The SFTP session, for the write modules (`ssh_write` / `ssh_drop`,
    /// 要件120 契約4) that run their operations through
    /// [`SshProvider::run_sftp`].
    pub(super) fn sftp(&self) -> &SftpSession {
        &self.sftp
    }

    /// The channel for reading parts of files, opened on first use. `None`
    /// when the host allows no second channel (`MaxSessions 1`), which is asked
    /// once per connection.
    pub(super) async fn range_channel(&self) -> Result<Option<Arc<RawSftpSession>>, OpError> {
        self.ranges.get_or_try_init(|| self.open_range_channel()).await.cloned()
    }

    /// The limit and the order the reads of parts of files share (`ssh_read`).
    pub(super) fn in_flight(&self) -> Arc<InFlight> {
        self.in_flight.clone()
    }

    async fn open_range_channel(&self) -> Result<Option<Arc<RawSftpSession>>, OpError> {
        let lost = |e| OpError::Disconnected(ssh_to_fs(e));
        let channel = match self.handle.channel_open_session().await {
            Ok(channel) => channel,
            Err(russh::Error::ChannelOpenFailure(_)) => {
                // The files are then read on the first channel, and whatever
                // else uses it waits behind them. russh-sftp's own limit (10
                // seconds unless set) has to be past `REQUEST_TIMEOUT`, or it
                // would end those requests first.
                self.sftp.set_timeout(REQUEST_TIMEOUT.as_secs() + 1).await;
                return Ok(None);
            }
            Err(e) => return Err(lost(e)),
        };
        channel.request_subsystem(true, "sftp").await.map_err(lost)?;
        let sftp = RawSftpSession::new(channel.into_stream());
        // `in_time` is the limit of every request on this channel.
        sftp.set_timeout(u64::MAX).await;
        in_time(sftp.init()).await.map_err(classify_sftp_error)?;
        Ok(Some(Arc::new(sftp)))
    }

    /// Resolves once the connection has closed. russh-sftp leaves the requests
    /// already sent waiting when that happens, so a read watches this too.
    pub(super) async fn closed(&self) -> OpError {
        while !self.handle.is_closed() {
            tokio::time::sleep(CLOSED_CHECK_INTERVAL).await;
        }
        OpError::Disconnected(FsError::Io(std::io::Error::new(
            std::io::ErrorKind::ConnectionAborted,
            "ssh: the connection was lost while the file was read",
        )))
    }
}

/// SSH / SFTP `FileProvider`.
pub struct SshProvider {
    /// Sessions keyed by `user@host:port`. One session per authority.
    /// Shared with the poll watchers, which take a session every round.
    pool: Arc<ConnectionPool<Session>>,
    /// How long opening a connection may take before it is given up
    /// (要件#27 追補b 契約3). Handed to the poll watchers too.
    connect_timeout: Duration,
    /// What `ssh_read` has read lately (要件133 契約3).
    pub(super) read_cache: Arc<ReadCache>,
    /// What `ssh_read` is transferring now.
    pub(super) under_way: Arc<BlocksUnderWay>,
    /// Whether the reads of `ssh_read` through this provider go first (要件133 契約14).
    pub(super) order: ReadOrder,
}

impl SshProvider {
    /// A provider that gives up opening a connection after
    /// `SSH_CONNECT_TIMEOUT`.
    pub fn new() -> Self {
        Self::with_connect_timeout(SSH_CONNECT_TIMEOUT)
    }

    /// A provider that gives up opening a connection after `timeout`
    /// instead of `SSH_CONNECT_TIMEOUT` (要件#27 追補b 契約3 — for tests).
    pub fn with_connect_timeout(timeout: Duration) -> SshProvider {
        Self {
            pool: Arc::new(ConnectionPool::new()),
            connect_timeout: timeout,
            read_cache: Arc::new(ReadCache::new()),
            under_way: Arc::new(BlocksUnderWay::new()),
            order: ReadOrder::First,
        }
    }

    /// The folder sftp starts in on `uri`'s host — the login user's home
    /// (requirements.md #129 契約2 の 3: where the remote folder sheet starts
    /// when the machine's home is not known). Over the host's shared
    /// connection, as `list` reads; nothing else is read.
    pub async fn home(&self, uri: &Uri) -> Result<String, FsError> {
        let authority = uri
            .authority
            .as_ref()
            .ok_or_else(|| FsError::NotFound(uri.raw.clone()))?;
        let key = authority.to_string();
        let home = self
            .pool
            .run(&key, || Self::open(authority, self.connect_timeout), |session| async move {
                session.sftp.canonicalize(".").await.map_err(classify_sftp_error)
            })
            .await?;
        Ok(home)
    }

    /// The same provider (the same pool, so the same connections) for a
    /// write module that has to reach the host again later on its own — the
    /// clean-up of an upload after its connection was lost (要件121).
    pub(super) fn shared(&self) -> SshProvider {
        Self {
            pool: Arc::clone(&self.pool),
            connect_timeout: self.connect_timeout,
            read_cache: Arc::clone(&self.read_cache),
            under_way: Arc::clone(&self.under_way),
            order: self.order,
        }
    }

    /// Open a new SSH + SFTP session to `authority` (see `connect`), giving
    /// up once that takes longer than `connect_timeout` (要件#27 追補b
    /// 契約3). Giving up is an open failure like any other: the pool keeps
    /// nothing for the key, so the next request opens afresh.
    async fn open(authority: &Authority, connect_timeout: Duration) -> Result<Session, FsError> {
        match tokio::time::timeout(connect_timeout, Self::connect(authority)).await {
            Ok(opened) => opened,
            Err(_) => Err(FsError::Io(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("ssh: opening a connection to {authority} did not finish within {connect_timeout:?}"),
            ))),
        }
    }

    /// Open a new SSH + SFTP session to `authority`, authenticating via
    /// ssh-agent. Unbounded on its own; `open` puts the time limit on it.
    async fn connect(authority: &Authority) -> Result<Session, FsError> {
        let handle = Self::connect_handle(authority).await?;

        // Open an SFTP subsystem on a new channel.
        let channel = handle.channel_open_session().await.map_err(ssh_to_fs)?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(ssh_to_fs)?;
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(sftp_to_fs)?;

        Ok(Session { handle, sftp, ranges: OnceCell::new(), in_flight: Arc::new(InFlight::new()) })
    }

    /// Open an authenticated SSH connection to `authority` (no channel yet):
    /// `ssh -G` resolution, the known_hosts check, ssh-agent and then the
    /// unencrypted `IdentityFile` keys. Shared by the SFTP sessions and the
    /// exec channels of [`ExecPool`]. Unbounded on its own.
    async fn connect_handle(authority: &Authority) -> Result<Handle<KnownHostsVerifier>, FsError> {
        // Defer ssh_config resolution to OpenSSH itself via `ssh -G`. URI
        // explicit fields (port / user) win unconditionally; the alias is
        // only used to look up the underlying hostname when the URI host
        // is not directly resolvable.
        // `ssh -G` is a blocking child process, so it runs on the blocking
        // pool rather than on an async worker (要件#5 追補c 契約3). A task
        // that could not finish is treated like `ssh` failing: the URI host
        // is used as a literal hostname.
        let alias = authority.host.clone();
        let resolved = tokio::task::spawn_blocking(move || ssh_g(&alias))
            .await
            .unwrap_or_else(|e| {
                tracing::warn!(error = %e, "ssh -G task did not finish; using the URI host as is");
                None
            });

        let host = resolved
            .as_ref()
            .and_then(|c| c.hostname.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| authority.host.clone());
        let port = authority
            .port
            .or_else(|| resolved.as_ref().and_then(|c| c.port))
            .unwrap_or(22);
        let user = authority
            .user
            .clone()
            .or_else(|| resolved.as_ref().and_then(|c| c.user.clone()))
            .or_else(current_username)
            .ok_or_else(|| {
                FsError::PermissionDenied(format!("no user for ssh://{}", host))
            })?;

        let config = Arc::new(ClientConfig::default());
        let handler = KnownHostsVerifier {
            host: host.clone(),
            port,
        };
        let mut handle = russh::client::connect(config, (host.as_str(), port), handler)
            .await
            .map_err(ssh_to_fs)?;

        // Try ssh-agent first, then IdentityFile keys from ~/.ssh/config.
        let mut authenticated =
            try_agent_auth(&mut handle, &user).await?;

        let identity_files = resolved
            .as_ref()
            .map(|c| c.identity_files.clone())
            .unwrap_or_default();
        let mut encrypted_skipped = 0usize;
        if !authenticated {
            authenticated =
                try_identity_files(&mut handle, &user, &identity_files, &mut encrypted_skipped)
                    .await?;
        }

        if !authenticated {
            let mut hint = String::new();
            if encrypted_skipped > 0 {
                hint = format!(
                    " ({} encrypted IdentityFile{} skipped — load with `ssh-add`)",
                    encrypted_skipped,
                    if encrypted_skipped == 1 { "" } else { "s" }
                );
            }
            return Err(FsError::PermissionDenied(format!(
                "no key accepted by {}@{}{}",
                user, host, hint
            )));
        }

        Ok(handle)
    }

    /// Run `op` on the pooled SFTP session for `authority` — the same pool,
    /// known_hosts check and authentication as the reads, and the same
    /// once-only retry on a disconnection (see `ConnectionPool::run`). For the
    /// write modules (`ssh_write` / `ssh_drop`, 要件120 契約4); this module
    /// itself never writes over SFTP.
    pub(super) async fn run_sftp<T, Op, OpFut>(&self, authority: &Authority, op: Op) -> Result<T, FsError>
    where
        Op: Fn(Arc<Session>) -> OpFut,
        OpFut: Future<Output = Result<T, OpError>>,
    {
        self.run_sftp_op(authority, op).await.map_err(FsError::from)
    }

    /// [`Self::run_sftp`], keeping whether the failure was the connection
    /// (`OpError::Disconnected`: it could not be opened, or was lost again
    /// after one reopen) or the operation.
    pub(super) async fn run_sftp_op<T, Op, OpFut>(&self, authority: &Authority, op: Op) -> Result<T, OpError>
    where
        Op: Fn(Arc<Session>) -> OpFut,
        OpFut: Future<Output = Result<T, OpError>>,
    {
        let key = authority.to_string();
        self.pool.run(&key, || Self::open(authority, self.connect_timeout), op).await
    }

    /// Convert an SFTP `FileAttributes` + name into an `Entry`.
    fn attrs_to_entry(
        &self,
        parent_uri: &Uri,
        name: &str,
        attrs: &FileAttributes,
    ) -> Entry {
        let kind = match attrs.file_type() {
            FileType::Dir => FileKind::Dir,
            FileType::Symlink => FileKind::Symlink,
            _ => FileKind::File,
        };
        let entry_path = parent_uri.path.join(name);
        let entry_uri = parent_uri.with_path(&entry_path);
        let modified = modified_millis(attrs);
        let size = match kind {
            FileKind::File => attrs.size,
            _ => None,
        };
        Entry {
            uri: entry_uri.raw,
            name: name.to_string(),
            kind,
            size,
            modified,
            link: None,
        }
    }

    /// After a failed read, whether `path` is a folder or a link to one
    /// (要件#71 追補e 契約3, Issue #871). Best-effort: asks once on the
    /// connection the pool already keeps for `key`, and gives `None` when
    /// none is kept, a lookup fails, or `path` is not a folder — the caller
    /// then returns the original error. No connection is opened here, so a
    /// host that is unreachable does not wait out another connect timeout.
    pub(super) async fn folder_behind(&self, key: &str, path: &str) -> Option<FolderBehind> {
        let session = self.pool.cached(key).await?;
        let followed = session.sftp.metadata(path).await.ok()?;
        if !followed.is_dir() {
            return None;
        }
        let own = session.sftp.symlink_metadata(path).await.ok()?;
        if !own.is_symlink() {
            return Some(FolderBehind::Folder);
        }
        let target = session.sftp.read_link(path).await.ok();
        Some(FolderBehind::Link { target })
    }
}

impl Default for SshProvider {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Exec channels (requirements.md #94 契約15 (s2))
// ---------------------------------------------------------------------------

/// The most bytes of each stream an exec keeps; past it the rest is read and
/// dropped (the caller throws away an output this long anyway).
const EXEC_OUTPUT_MAX_BYTES: usize = 4 * 1024 * 1024;

/// The start of the error when the command itself outran the time limit (the
/// connection was open): `is_exec_timeout` tells it from a connection that
/// could not be opened in time.
const EXEC_TIMED_OUT_PREFIX: &str = "ssh: the command did not finish";

/// What one command on a remote host gave back.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ExecOutput {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    /// `None` when the command was ended by a signal (or said nothing).
    pub exit_status: Option<u32>,
}

/// One authenticated connection kept for exec channels.
struct ExecSession {
    handle: Handle<KnownHostsVerifier>,
}

impl PooledConnection for ExecSession {
    fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }
}

/// One SSH connection per `user@host:port`, reused for every command run on
/// that host (the same policy as the SFTP `ConnectionPool` of 要件#5 追補a:
/// a closed connection is opened again). The connection is opened the way
/// [`SshProvider`] opens one — `ssh -G`, ssh-agent and `IdentityFile` keys,
/// known_hosts — and never asks for a password or a passphrase: without a key
/// it fails as an authentication failure.
pub struct ExecPool {
    pool: ConnectionPool<ExecSession>,
}

impl Default for ExecPool {
    fn default() -> Self {
        Self::new()
    }
}

impl ExecPool {
    pub fn new() -> Self {
        Self { pool: ConnectionPool::new() }
    }

    /// Run `command` on `authority` over an exec channel
    /// (`channel_open_session` → `exec`) and collect its standard output,
    /// standard error and exit status. `timeout` bounds the whole: opening
    /// the connection and running the command. Past it the result is
    /// `Err(Io(TimedOut))` and the channel is dropped.
    pub async fn exec(
        &self,
        authority: &Authority,
        command: &str,
        timeout: Duration,
    ) -> Result<ExecOutput, FsError> {
        let key = authority.to_string();
        let started = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let run = self.pool.run(
            &key,
            || async { SshProvider::connect_handle(authority).await.map(|handle| ExecSession { handle }) },
            |session| {
                let started = started.clone();
                async move {
                    started.store(true, Ordering::SeqCst);
                    run_exec(&session.handle, command).await
                }
            },
        );
        match tokio::time::timeout(timeout, run).await {
            Ok(result) => result.map_err(FsError::from),
            Err(_) if started.load(Ordering::SeqCst) => Err(FsError::Io(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("{EXEC_TIMED_OUT_PREFIX} on {authority} within {timeout:?}"),
            ))),
            Err(_) => Err(FsError::Io(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                format!("ssh: opening a connection to {authority} did not finish within {timeout:?}"),
            ))),
        }
    }
}

/// Whether `e` is [`ExecPool::exec`]'s time limit reached while the command
/// ran (the connection was open), as opposed to a connection that could not
/// be opened in time.
pub fn is_exec_timeout(e: &FsError) -> bool {
    matches!(e, FsError::Io(io) if io.kind() == std::io::ErrorKind::TimedOut
        && io.to_string().starts_with(EXEC_TIMED_OUT_PREFIX))
}

fn push_capped(buf: &mut Vec<u8>, data: &[u8]) {
    let room = EXEC_OUTPUT_MAX_BYTES.saturating_sub(buf.len());
    buf.extend_from_slice(&data[..data.len().min(room)]);
}

/// How an exec channel's reading ended: with an exit status, or with
/// `Close` / `ExitSignal` (`channel_closed`), the output stands. With
/// neither, `wait()` ran out while the command ran — the connection went —
/// so it is `Disconnected` (the pool opens the connection again and runs the
/// command once more), never a result read as cut short.
pub fn finish_exec(output: ExecOutput, channel_closed: bool) -> Result<ExecOutput, OpError> {
    if output.exit_status.is_some() || channel_closed {
        return Ok(output);
    }
    Err(OpError::Disconnected(FsError::Io(std::io::Error::new(
        std::io::ErrorKind::ConnectionAborted,
        "ssh: the connection was lost while the command ran",
    ))))
}

/// One command on an open connection. A channel that cannot be opened means
/// the connection is gone (the pool opens it again once).
async fn run_exec(handle: &Handle<KnownHostsVerifier>, command: &str) -> Result<ExecOutput, OpError> {
    let mut channel = handle
        .channel_open_session()
        .await
        .map_err(|e| OpError::Disconnected(ssh_to_fs(e)))?;
    channel
        .exec(true, command.as_bytes())
        .await
        .map_err(|e| OpError::Failed(ssh_to_fs(e)))?;
    let mut out = ExecOutput::default();
    let mut closed = false;
    while let Some(msg) = channel.wait().await {
        match msg {
            russh::ChannelMsg::Data { data } => push_capped(&mut out.stdout, &data),
            russh::ChannelMsg::ExtendedData { data, ext: 1 } => push_capped(&mut out.stderr, &data),
            russh::ChannelMsg::ExitStatus { exit_status } => out.exit_status = Some(exit_status),
            russh::ChannelMsg::ExitSignal { .. } => closed = true,
            russh::ChannelMsg::Close => {
                closed = true;
                break;
            }
            _ => {}
        }
    }
    finish_exec(out, closed)
}

#[async_trait]
impl FileProvider for SshProvider {
    fn scheme(&self) -> &'static str {
        "ssh"
    }

    /// SSH roots stay read-only in this first cut (要件#48 契約①).
    ///
    /// SFTP could write, but the guarantees the local path gives — an atomic
    /// tmp+rename on one filesystem, and a `SnapshotManager` copy taken under
    /// `<root>/.vellis/` before the write — have no equivalent here yet, and a
    /// save that can half-succeed over a dropped connection is worse than no
    /// save at all. Refused without touching the network, so no connection is
    /// attempted and no error is ambiguous.
    ///
    /// Stated explicitly rather than inherited from the trait default: whether
    /// a provider writes is part of its contract, not something to read by
    /// absence. The frontend refuses earlier still (`canEnterEdit` keeps `ssh://`
    /// documents out of edit mode), so this is the backstop.
    async fn write_text(&self, uri: &str, _content: &str) -> Result<(), FsError> {
        Err(FsError::Unsupported(format!(
            "writing to SSH roots is unsupported: {uri}"
        )))
    }

    async fn list(&self, uri: &Uri) -> Result<Vec<Entry>, FsError> {
        let authority = uri
            .authority
            .as_ref()
            .ok_or_else(|| FsError::NotFound(uri.raw.clone()))?;
        let dir = path_to_string(&uri.path)?;
        let dir = dir.as_str();
        let key = authority.to_string();

        let entries_iter = self
            .pool
            .run(&key, || Self::open(authority, self.connect_timeout), |session| async move {
                session.sftp.read_dir(dir).await.map_err(classify_sftp_error)
            })
            .await?;
        let mut out: Vec<Entry> = Vec::new();
        for entry in entries_iter {
            let name = entry.file_name();
            // Hidden names are listed; the exclude settings hide them (要件#65 契約2).
            if name == "." || name == ".." {
                continue;
            }
            let attrs = entry.metadata();
            let kind = match attrs.file_type() {
                FileType::Dir => FileKind::Dir,
                FileType::Symlink => FileKind::Symlink,
                // Every regular file is listed, regardless of extension.
                FileType::File => FileKind::File,
                _ => continue,
            };
            let entry_path = uri.path.join(&name);
            let entry_uri = uri.with_path(&entry_path);
            let modified = modified_millis(&attrs);
            let size = if kind == FileKind::File { attrs.size } else { None };
            // The listing's attributes are lstat-like, so a link shows up as
            // Symlink whatever it points at. Mark it without extra round trips:
            // target and reachability stay unknown over ssh (要件#70 判断 (f)).
            let link = (kind == FileKind::Symlink).then_some(LinkInfo {
                target: None,
                broken: false,
            });
            out.push(Entry {
                uri: entry_uri.raw,
                name,
                kind,
                size,
                modified,
                link,
            });
        }
        // Directories first, then alphabetical — matches LocalProvider order.
        out.sort_by(|a, b| {
            let dir_ord = |k: &FileKind| if *k == FileKind::Dir { 0 } else { 1 };
            dir_ord(&a.kind)
                .cmp(&dir_ord(&b.kind))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(out)
    }

    async fn stat(&self, uri: &Uri) -> Result<Entry, FsError> {
        let authority = uri
            .authority
            .as_ref()
            .ok_or_else(|| FsError::NotFound(uri.raw.clone()))?;
        let path = path_to_string(&uri.path)?;
        let path = path.as_str();
        let key = authority.to_string();

        let attrs = self
            .pool
            .run(&key, || Self::open(authority, self.connect_timeout), |session| async move {
                session.sftp.metadata(path).await.map_err(classify_sftp_error)
            })
            .await?;
        let parent = uri.parent().unwrap_or_else(|| uri.clone());
        let name = uri
            .path
            .file_name()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        Ok(self.attrs_to_entry(&parent, &name, &attrs))
    }

    async fn read_bytes(&self, uri: &Uri) -> Result<Vec<u8>, FsError> {
        let authority = uri
            .authority
            .as_ref()
            .ok_or_else(|| FsError::NotFound(uri.raw.clone()))?;
        let path = path_to_string(&uri.path)?;
        let path = path.as_str();
        let key = authority.to_string();

        // The whole open + read is one operation: a connection that drops
        // mid-read is retried from the open on a fresh connection.
        let read = self
            .pool
            .run(&key, || Self::open(authority, self.connect_timeout), |session| async move {
                let mut file = session
                    .sftp
                    .open_with_flags(path, OpenFlags::READ)
                    .await
                    .map_err(classify_sftp_error)?;
                let mut buf = Vec::new();
                file.read_to_end(&mut buf).await.map_err(classify_io_error)?;
                Ok(buf)
            })
            .await;
        let failed = match read {
            Ok(buf) => return Ok(buf),
            Err(e) => FsError::from(e),
        };
        // 要件#71 追補e (Issue #871): sftp-server lets a folder be opened and
        // only fails the read with a bare `Failure`, so look once more at what
        // is there and say so when it is a folder (or a link to one).
        Err(match self.folder_behind(&key, path).await {
            Some(behind) => folder_read_error(&uri.raw, &behind),
            None => failed,
        })
    }

    /// Only the range is transferred, and not even that when it was read
    /// before and the file is the same (要件133 契約1〜3; see `ssh_read`).
    async fn read_range(&self, uri: &Uri, start: u64, max_len: u64) -> Result<Vec<u8>, FsError> {
        self.read_range_reporting(uri, start, max_len, &|_| {}).await
    }

    /// Poll the remote path at once and then every `POLL_INTERVAL` (longer
    /// while the host is unreachable, see `next_poll_delay`), and
    /// emit `Modify` / `Remove` events when the size or mtime changes.
    /// Dropping the returned `WatchHandle` ends the polling task.
    ///
    /// No connection is taken here: the polling task takes one from the
    /// pool every round, so a host that is unreachable right now is picked
    /// up from the first round it answers.
    async fn watch(
        &self,
        uri: &Uri,
        tx: mpsc::Sender<WatchEvent>,
    ) -> Result<WatchHandle, FsError> {
        let authority = uri
            .authority
            .as_ref()
            .ok_or_else(|| FsError::NotFound(uri.raw.clone()))?;
        let path = path_to_string(&uri.path)?;
        let uri_raw = uri.raw.clone();

        // `oneshot::Sender` doubles as a "stop" signal: when the
        // WatchHandle is dropped, this Sender drops too, the receiver
        // gets a closed-channel error in the select!, and the task
        // terminates.
        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();

        tokio::spawn(poll_loop(
            self.pool.clone(),
            authority.clone(),
            self.connect_timeout,
            path,
            uri_raw,
            tx,
            stop_rx,
        ));

        let id = SSH_WATCH_ID.fetch_add(1, Ordering::Relaxed);
        tracing::debug!(id, host = %authority.host, "started ssh poll watch");
        Ok(WatchHandle::new(id, stop_tx))
    }
}

/// What sits at a path that could not be read as a file (要件#71 追補e
/// 契約2, Issue #871).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FolderBehind {
    /// A plain folder.
    Folder,
    /// A symbolic link to a folder; `target` is the link's text when the
    /// server returned it.
    Link { target: Option<String> },
}

/// The error for opening a folder (or a link to one) as a file over ssh
/// (要件#71 追補e 契約2, Issue #871). The text carries the ssh URI verbatim,
/// so the alert says where and over what the open failed.
pub fn folder_read_error(uri: &str, behind: &FolderBehind) -> FsError {
    const LINK_HINT: &str =
        "Folders behind a symbolic link cannot be opened over ssh; open the folder it points to instead.";
    FsError::NotAFile(match behind {
        FolderBehind::Folder => format!("{uri} is a folder, not a file."),
        FolderBehind::Link { target: Some(t) } => {
            format!("{uri} is a symbolic link to a folder ({t}), not a file. {LINK_HINT}")
        }
        FolderBehind::Link { target: None } => {
            format!("{uri} is a symbolic link to a folder, not a file. {LINK_HINT}")
        }
    })
}

/// Size and mtime of a watched remote file, as one poll round sees it.
pub type PollSnapshot = (Option<u64>, Option<SystemTime>);

/// Decide one poll round (要件#5 追補a 契約5): given the last snapshot and
/// this round's stat outcome, return the event to send (if any) and the
/// snapshot to remember.
///
/// - A snapshot that differs from the last one → `Modify`. The first one, or
///   an unchanged one, sends nothing.
/// - An error the server answered (`OpError::Failed` — the file is gone) →
///   `Remove`, once per disappearance: the snapshot is forgotten, so further
///   failures stay silent until the file reappears.
/// - A disconnection (including a connection that could not be reopened) →
///   nothing, and the last snapshot is kept so a change made while the
///   connection was down shows up as `Modify` once it is back.
pub fn poll_step(
    prev: Option<PollSnapshot>,
    outcome: Result<PollSnapshot, OpError>,
) -> (Option<WatchEventKind>, Option<PollSnapshot>) {
    match outcome {
        Ok(snapshot) => {
            let event = match prev {
                Some(prev) if prev != snapshot => Some(WatchEventKind::Modify),
                _ => None,
            };
            (event, Some(snapshot))
        }
        Err(e) if e.is_disconnected() => (None, prev),
        Err(_) => (prev.map(|_| WatchEventKind::Remove), None),
    }
}

/// How long to wait before the next poll round (要件#5 追補c 契約1), given
/// the wait before this round (`prev`; `POLL_INTERVAL` for the first round)
/// and this round's outcome.
///
/// - A disconnection (including a connection that could not be reopened) →
///   twice `prev`, capped at `POLL_INTERVAL_MAX` (2 → 4 → 8 → 16 → 32 → 60 s),
///   so an unreachable host is not authenticated against every two seconds.
/// - A stat, or an error the server answered → back to `POLL_INTERVAL`.
pub fn next_poll_delay(prev: Duration, outcome: &Result<PollSnapshot, OpError>) -> Duration {
    match outcome {
        Err(e) if e.is_disconnected() => prev.saturating_mul(2).min(POLL_INTERVAL_MAX),
        _ => POLL_INTERVAL,
    }
}

/// Polling task body. Each round takes the session for `authority` from
/// `pool` (reopening a dropped one), re-stats `path`, forwards whatever
/// `poll_step` decides to `tx`, and then waits the delay `next_poll_delay`
/// decides before the next round (`POLL_INTERVAL` while the host answers,
/// stretched while it is unreachable — 要件#5 追補c). The first round runs at once, without waiting, so its stat
/// becomes the baseline as soon as the watch starts (要件#5 追補b). Exits
/// cleanly when `stop_rx` errors (paired Sender dropped) during the wait or
/// when the event channel is closed.
async fn poll_loop(
    pool: Arc<ConnectionPool<Session>>,
    authority: Authority,
    connect_timeout: Duration,
    path: String,
    uri_raw: String,
    tx: mpsc::Sender<WatchEvent>,
    mut stop_rx: tokio::sync::oneshot::Receiver<()>,
) {
    let key = authority.to_string();
    let path = path.as_str();
    let mut last: Option<PollSnapshot> = None;
    let mut delay = POLL_INTERVAL;
    loop {
        let outcome = pool
            .run(&key, || SshProvider::open(&authority, connect_timeout), |session| async move {
                let attrs = session.sftp.metadata(path).await.map_err(classify_sftp_error)?;
                Ok((attrs.size, attrs.modified().ok()))
            })
            .await;
        delay = next_poll_delay(delay, &outcome);
        let (event, next) = poll_step(last, outcome);
        last = next;
        if let Some(kind) = event {
            if tx
                .send(WatchEvent {
                    kind,
                    uri: uri_raw.clone(),
                })
                .await
                .is_err()
            {
                return;
            }
        }

        tokio::select! {
            _ = &mut stop_rx => {
                tracing::debug!("ssh poll watch stopped");
                return;
            }
            _ = tokio::time::sleep(delay) => {}
        }
    }
}

/// The modification time in milliseconds since the epoch, as `Entry` has it.
pub(super) fn modified_millis(attrs: &FileAttributes) -> Option<i64> {
    let modified = attrs.modified().ok()?;
    Some(modified.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64)
}

fn path_to_string(path: &PathBuf) -> Result<String, FsError> {
    path.to_str()
        .map(|s| s.to_string())
        .ok_or_else(|| FsError::NotFound(format!("non-UTF-8 path: {}", path.display())))
}

fn current_username() -> Option<String> {
    std::env::var("USER").ok().or_else(|| std::env::var("LOGNAME").ok())
}

/// Subset of `ssh -G <alias>` output that we currently consume.
struct SshConfigResolution {
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_files: Vec<PathBuf>,
}

/// The arguments `ssh_g` runs `ssh` with: `-G`, then `--`, then `alias`
/// (要件#27 追補b 契約4).
///
/// `alias` is the host of an `ssh://` URI, and that URI can come from a
/// document. The `--` ends the options, so a host that looks like one
/// (`-oProxyCommand=…`) reaches `ssh` as the host name it claims to be, never
/// as an option.
pub fn ssh_g_args(alias: &str) -> Vec<String> {
    vec![String::from("-G"), String::from("--"), alias.to_string()]
}

/// Invoke `ssh -G -- <alias>` and parse the keys we care about. Returns
/// `None` when `ssh` is not on PATH or the command fails — the caller
/// will then treat the URI host as a literal hostname.
///
/// The `IdentityAgent` directive is intentionally *not* parsed: when set,
/// it can redirect the agent connection to a socket that lives outside
/// `$SSH_AUTH_SOCK`, and that socket may have no identities loaded even
/// though the user's interactive shell agent does. We instead always use
/// `$SSH_AUTH_SOCK` for now and tackle `IdentityAgent` with a proper
/// fallback path in a separate milestone.
fn ssh_g(alias: &str) -> Option<SshConfigResolution> {
    let output = std::process::Command::new("ssh")
        .args(ssh_g_args(alias))
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = std::str::from_utf8(&output.stdout).ok()?;

    let mut hostname = None;
    let mut user = None;
    let mut port = None;
    let mut identity_files: Vec<PathBuf> = Vec::new();
    for line in text.lines() {
        let mut it = line.splitn(2, char::is_whitespace);
        let (Some(key), Some(val)) = (it.next(), it.next()) else {
            continue;
        };
        let val = val.trim().to_string();
        if val.is_empty() {
            continue;
        }
        match key {
            "hostname" => hostname = Some(val),
            "user" => user = Some(val),
            "port" => port = val.parse::<u16>().ok(),
            "identityfile" => {
                if let Some(p) = expand_home(&val) {
                    identity_files.push(p);
                }
            }
            _ => {}
        }
    }

    Some(SshConfigResolution {
        hostname,
        user,
        port,
        identity_files,
    })
}

/// Expand a leading `~` against `$HOME`. Returns `None` if `$HOME` is unset
/// and the path needs expansion. Bare `~` becomes `$HOME`.
fn expand_home(path: &str) -> Option<PathBuf> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return None;
    }
    let home_var = || std::env::var_os("HOME").or_else(|| dirs::home_dir().map(Into::into));
    if trimmed == "~" {
        return home_var().map(PathBuf::from);
    }
    if let Some(rest) = trimmed.strip_prefix("~/") {
        let home = home_var()?;
        return Some(PathBuf::from(home).join(rest));
    }
    Some(PathBuf::from(trimmed))
}

/// Hash algorithms tried in order. Modern OpenSSH servers reject SHA-1
/// (`ssh-rsa`) by default, so we offer rsa-sha2-512 and rsa-sha2-256 first
/// for RSA keys; for ed25519/ECDSA the hash arg is ignored.
const HASH_ALGS: &[Option<HashAlg>] =
    &[Some(HashAlg::Sha512), Some(HashAlg::Sha256), None];

/// Try every identity advertised by ssh-agent. Returns `Ok(true)` on first
/// success. Missing or empty agent → `Ok(false)` (caller can still try
/// IdentityFile fallback).
async fn try_agent_auth(
    handle: &mut Handle<KnownHostsVerifier>,
    user: &str,
) -> Result<bool, FsError> {
    let mut agent = match AgentClient::connect_env().await {
        Ok(a) => a,
        Err(_) => return Ok(false),
    };
    let identities = match agent.request_identities().await {
        Ok(v) => v,
        Err(_) => return Ok(false),
    };
    for key in identities {
        for &hash_alg in HASH_ALGS {
            let auth = handle
                .authenticate_publickey_with(user, key.clone(), hash_alg, &mut agent)
                .await
                .map_err(|e| {
                    FsError::PermissionDenied(format!("ssh-agent auth: {}", e))
                })?;
            if auth.success() {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Try every IdentityFile (in order) read directly from disk. Encrypted
/// keys are skipped — the caller is told via `encrypted_skipped` so it can
/// nudge the user toward `ssh-add`.
async fn try_identity_files(
    handle: &mut Handle<KnownHostsVerifier>,
    user: &str,
    files: &[PathBuf],
    encrypted_skipped: &mut usize,
) -> Result<bool, FsError> {
    for path in files {
        let contents = match tokio::fs::read_to_string(path).await {
            Ok(s) => s,
            Err(_) => continue, // file missing or unreadable
        };
        let key = match PrivateKey::from_openssh(&contents) {
            Ok(k) => k,
            Err(_) => continue, // not an OpenSSH-format private key
        };
        if key.is_encrypted() {
            *encrypted_skipped += 1;
            warn!(
                path = %path.display(),
                "skipping encrypted IdentityFile — load it with `ssh-add` or use an unencrypted key"
            );
            continue;
        }
        let arc = Arc::new(key);
        for &hash_alg in HASH_ALGS {
            let pk = PrivateKeyWithHashAlg::new(arc.clone(), hash_alg);
            let auth = handle
                .authenticate_publickey(user, pk)
                .await
                .map_err(|e| {
                    FsError::PermissionDenied(format!(
                        "identity file {} auth: {}",
                        path.display(),
                        e
                    ))
                })?;
            if auth.success() {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn ssh_to_fs(e: russh::Error) -> FsError {
    match e {
        russh::Error::IO(io) => FsError::Io(io),
        other => FsError::PermissionDenied(format!("ssh: {}", other)),
    }
}

/// Sort an SFTP error into a disconnection (retried once on a fresh
/// connection) or a failure to return as is (要件#5 追補a 契約3). The
/// `FsError` inside is the `sftp_to_fs` mapping either way, so messages are
/// unchanged.
///
/// - Disconnection: `UnexpectedBehavior` (`session closed`, `recv none
///   message`, a failed send / receive on the channel), `Timeout`, `IO`.
/// - Not a disconnection: `Status` (the server answered — not found,
///   permission denied, failure), `Limited`, `UnexpectedPacket`.
pub fn classify_sftp_error(e: russh_sftp::client::error::Error) -> OpError {
    use russh_sftp::client::error::Error;
    match &e {
        Error::UnexpectedBehavior(_) | Error::Timeout | Error::IO(_) => {
            OpError::Disconnected(sftp_to_fs(e))
        }
        Error::Status(_) | Error::Limited(_) | Error::UnexpectedPacket => {
            OpError::Failed(sftp_to_fs(e))
        }
    }
}

/// An I/O error while reading an opened remote file (`read_to_end`) means the
/// channel broke mid-transfer: a disconnection.
pub fn classify_io_error(e: std::io::Error) -> OpError {
    OpError::Disconnected(FsError::Io(e))
}

fn sftp_to_fs(e: russh_sftp::client::error::Error) -> FsError {
    use russh_sftp::protocol::StatusCode;
    match &e {
        russh_sftp::client::error::Error::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => FsError::NotFound(status.error_message.clone()),
            // SFTP servers vary in what status they return for a missing
            // path: OpenSSH on Linux uses `NoSuchFile`, but several
            // implementations (notably macOS sftp-server in some
            // configurations) return the generic `Failure` code with the
            // human message "Failure". For a read-only viewer the safe
            // mapping is NotFound — the caller (asset handler, set_root,
            // open_document) all have a 404-like recovery path, while the
            // alternative `Io` mapping leaks an "I/O error: Failure:
            // Failure" message into the webview console.
            StatusCode::Failure => FsError::NotFound(status.error_message.clone()),
            StatusCode::PermissionDenied => FsError::PermissionDenied(status.error_message.clone()),
            _ => FsError::Io(std::io::Error::other(status.error_message.clone())),
        },
        russh_sftp::client::error::Error::Timeout => {
            FsError::Io(std::io::Error::new(std::io::ErrorKind::TimedOut, e.to_string()))
        }
        _ => FsError::Io(std::io::Error::other(e.to_string())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scheme_is_ssh() {
        let p = SshProvider::new();
        assert_eq!(p.scheme(), "ssh");
    }

    #[test]
    fn current_username_non_empty_when_logged_in() {
        // On the runner at least one of USER / LOGNAME is typically set.
        if std::env::var("USER").is_ok() || std::env::var("LOGNAME").is_ok() {
            let name = current_username();
            assert!(name.is_some());
            assert!(!name.unwrap().is_empty());
        }
    }
}
