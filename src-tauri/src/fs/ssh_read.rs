//! Reading parts of a remote file over sftp (requirements.md #133 契約1〜5・10).
//!
//! - Only what is asked for is transferred, not the whole file.
//! - Requests are sent without waiting for the answers ([`read_each`]): up to
//!   [`MAX_REQUESTS`] and [`MAX_BYTES_IN_FLIGHT`] at a time. More would not be
//!   faster (the channel's window is the limit, `scripts/req133/README.md`)
//!   and would make everything else on the connection wait. The reads of one
//!   connection share that limit and take turns ([`Turns`]). The reads for a
//!   waveform (`SshProvider::after_other_reads`) wait while any other read is
//!   under way, unless that read waits for a block of theirs.
//! - They go over a channel of their own on the host's one connection
//!   (`Session::range_channel`), so a listing or a small document does not
//!   queue behind a large read. A host that allows only one channel is read
//!   over the one the listings use ([`FirstChannelFile`]).
//! - What arrives is kept in the [`ReadCache`] block by block, and in the read
//!   itself: when the connection is lost, the one retry of the pool asks only
//!   for what had not arrived.
//! - A block that one read is transferring is not transferred by another one
//!   ([`BlocksUnderWay`]): it waits for it.
//! - Dropping the future stops the read: nothing more is asked for, and the
//!   file is closed on the remote. What was already sent is still waited for in
//!   the background ([`detached`]), up to [`REQUEST_TIMEOUT`] (30 seconds). So
//!   an open that is answered within that time is closed too, and those bytes
//!   count against the limit until they are here or the time is up. A file
//!   whose open is answered later stays open on the remote until the channel
//!   closes.
//!
//! Read only: the file is opened for reading, nothing is written and no
//! command runs on the remote. Neither paths nor contents are logged.

use std::collections::{HashMap, HashSet};
use std::future::{poll_fn, Future};
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::Poll;
use std::time::Duration;

use async_trait::async_trait;
use russh_sftp::client::error::Error as SftpError;
use russh_sftp::client::fs::File;
use russh_sftp::client::RawSftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags, StatusCode};
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use tokio::sync::{watch, OwnedSemaphorePermit, Semaphore};

use crate::errors::FsError;

use super::read_cache::{FileVersion, ReadCache};
use super::ssh::{
    classify_io_error, classify_sftp_error, folder_read_error, modified_millis, FolderBehind, Session, SshProvider,
};
use super::ssh_pool::OpError;
use super::uri::Uri;

/// The most one request asks for (128 KiB; OpenSSH answers up to 255 KiB).
const REQUEST_LEN: u64 = 128 * 1024;

/// The most requests one read has under way, and all the reads of a connection
/// together.
const MAX_REQUESTS: usize = 64;

/// The most bytes one read has asked for and not received (1 MiB), and all the
/// reads of a connection together.
const MAX_BYTES_IN_FLIGHT: u64 = 1024 * 1024;

/// The unit a file is read and cached in (256 KiB). Reading whole blocks is
/// the only reading beyond what was asked for: less than two blocks a range,
/// within the 1 MiB the requirement allows.
const BLOCK_LEN: u64 = 256 * 1024;

/// How long one request may take, from when it is sent ([`Turns`]). The
/// requests sent before it count too, so this is longer than russh-sftp's own
/// 10 seconds: 1 MiB over a slow line.
pub(super) const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

// ---------------------------------------------------------------------------
// Sending requests together
// ---------------------------------------------------------------------------

/// One open remote file, as the requests see it.
#[async_trait]
pub trait OpenFile: Send + Sync {
    /// One request. The answer may be shorter than `len`; an empty one is the
    /// end of the file.
    async fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, OpError>;
}

/// Read `[start, start + len)`. What lies past the end of the file is left
/// out. `on_bytes(n)` is called with the size of every answer.
///
/// Dropping the future sends nothing more. The first request that fails ends
/// the read with its failure.
pub async fn read_span(
    file: &dyn OpenFile,
    start: u64,
    len: u64,
    on_bytes: &(dyn Fn(u64) + Send + Sync),
) -> Result<Vec<u8>, OpError> {
    let mut out = Vec::new();
    read_each(file, &[(start, len)], &mut |_| true, on_bytes, &mut |_, bytes| out = bytes).await?;
    Ok(out)
}

/// Read every `(start, len)` of `spans`; the answers are in the same order.
pub async fn read_spans(file: &dyn OpenFile, spans: &[(u64, u64)]) -> Result<Vec<Vec<u8>>, OpError> {
    let mut out = vec![Vec::new(); spans.len()];
    read_each(file, spans, &mut |_| true, &|_| {}, &mut |i, bytes| out[i] = bytes).await?;
    Ok(out)
}

/// An answered request: which span it belongs to, where in it, how much was
/// asked for, and the bytes (fewer than asked for at the end of the file).
struct Answer {
    span: usize,
    at: u64,
    asked: u64,
    bytes: Vec<u8>,
}

type Request<'a> = Pin<Box<dyn Future<Output = Result<Answer, OpError>> + Send + 'a>>;

/// A span some of whose requests are under way.
#[derive(Default)]
struct SpanSoFar {
    bytes: Vec<u8>,
    waiting_for: usize,
    all_asked: bool,
}

/// Read `spans`, handing each to `on_span(index, bytes)` as soon as all of it
/// is there — in any order, so what arrived before a failure is not lost.
///
/// `begin(index)` is called once for each span, right before its first
/// request; a span it answers `false` for is left out.
async fn read_each(
    file: &dyn OpenFile,
    spans: &[(u64, u64)],
    begin: &mut (dyn FnMut(usize) -> bool + Send),
    on_bytes: &(dyn Fn(u64) + Send + Sync),
    on_span: &mut (dyn FnMut(usize, Vec<u8>) + Send),
) -> Result<(), OpError> {
    let mut requests: Vec<Request<'_>> = Vec::new();
    let mut in_flight = 0u64;
    let mut parts: HashMap<usize, SpanSoFar> = HashMap::new();
    // Where the file ends, once an answer has shown it.
    let mut end_of_file = u64::MAX;
    // The next byte to ask for: `next` bytes into `spans[span]`.
    let (mut span, mut next) = (0usize, 0u64);
    let mut begun = false;

    loop {
        while let Some(&(start, len)) = spans.get(span) {
            let offset = start.saturating_add(next);
            let ask = (len - next)
                .min(end_of_file.saturating_sub(offset))
                .min(REQUEST_LEN);
            if ask > 0 && (requests.len() >= MAX_REQUESTS || in_flight + ask > MAX_BYTES_IN_FLIGHT) {
                break;
            }
            if !begun && !begin(span) {
                span += 1;
                continue;
            }
            begun = true;
            if ask == 0 {
                let part = parts.entry(span).or_default();
                part.all_asked = true;
                if part.waiting_for == 0 {
                    finish_span(&mut parts, span, start, end_of_file, on_span);
                }
                span += 1;
                next = 0;
                begun = false;
                continue;
            }
            let (of, at) = (span, next);
            requests.push(Box::pin(async move {
                let bytes = read_whole_request(file, offset, ask, on_bytes).await?;
                Ok(Answer { span: of, at, asked: ask, bytes })
            }));
            parts.entry(span).or_default().waiting_for += 1;
            in_flight += ask;
            next += ask;
        }
        if requests.is_empty() {
            return Ok(());
        }

        for answer in answered(&mut requests).await? {
            in_flight -= answer.asked;
            let start = spans[answer.span].0;
            let got = answer.bytes.len() as u64;
            if got < answer.asked {
                end_of_file = end_of_file.min(start + answer.at + got);
            }
            let part = parts.entry(answer.span).or_default();
            put_at(&mut part.bytes, answer.at as usize, answer.bytes);
            part.waiting_for -= 1;
            if part.all_asked && part.waiting_for == 0 {
                finish_span(&mut parts, answer.span, start, end_of_file, on_span);
            }
        }
    }
}

fn finish_span(
    parts: &mut HashMap<usize, SpanSoFar>,
    span: usize,
    start: u64,
    end_of_file: u64,
    on_span: &mut (dyn FnMut(usize, Vec<u8>) + Send),
) {
    let mut bytes = parts.remove(&span).unwrap_or_default().bytes;
    let there = end_of_file.saturating_sub(start);
    if (bytes.len() as u64) > there {
        bytes.truncate(there as usize);
    }
    on_span(span, bytes);
}

/// `len` bytes at `offset`, asking on after a short answer until the end of
/// the file.
async fn read_whole_request(
    file: &dyn OpenFile,
    offset: u64,
    len: u64,
    on_bytes: &(dyn Fn(u64) + Send + Sync),
) -> Result<Vec<u8>, OpError> {
    let mut out = Vec::new();
    loop {
        let have = out.len() as u64;
        let mut bytes = file.read_at(offset + have, (len - have) as u32).await?;
        bytes.truncate((len - have) as usize);
        let ended = bytes.is_empty();
        on_bytes(bytes.len() as u64);
        put_at(&mut out, have as usize, bytes);
        if ended || out.len() as u64 == len {
            return Ok(out);
        }
    }
}

/// Wait until at least one of `requests` is answered, and take out all that
/// are. The first failure is the result.
async fn answered(requests: &mut Vec<Request<'_>>) -> Result<Vec<Answer>, OpError> {
    poll_fn(|cx| {
        let mut done = Vec::new();
        let mut i = 0;
        while i < requests.len() {
            match requests[i].as_mut().poll(cx) {
                Poll::Pending => i += 1,
                Poll::Ready(answer) => {
                    drop(requests.swap_remove(i));
                    done.push(answer?);
                }
            }
        }
        if done.is_empty() {
            Poll::Pending
        } else {
            Poll::Ready(Ok(done))
        }
    })
    .await
}

/// Put `bytes` at `at` in `out`, making it longer when needed.
fn put_at(out: &mut Vec<u8>, at: usize, bytes: Vec<u8>) {
    if out.is_empty() && at == 0 && out.capacity() < bytes.len() {
        *out = bytes;
        return;
    }
    copy_at(out, at, &bytes);
}

fn copy_at(out: &mut Vec<u8>, at: usize, bytes: &[u8]) {
    let end = at + bytes.len();
    if out.len() < end {
        out.resize(end, 0);
    }
    out[at..end].copy_from_slice(bytes);
}

// ---------------------------------------------------------------------------
// The file on the remote
// ---------------------------------------------------------------------------

/// Wait for one answer of the sftp channel, no longer than
/// [`REQUEST_TIMEOUT`]. An answer that comes after that is thrown away.
/// russh-sftp 2.1.1 then logs a warning that says only that the channel is
/// closed (after a limit of its own: only the number of the request), never
/// the contents.
pub(super) async fn in_time<T>(answer: impl Future<Output = Result<T, SftpError>>) -> Result<T, SftpError> {
    tokio::time::timeout(REQUEST_TIMEOUT, answer)
        .await
        .unwrap_or(Err(SftpError::Timeout))
}

/// Run `request` to its end even when the caller is dropped, and drop its
/// result then. An answer nobody waits for would leave a file that was just
/// opened open on the remote. `request` keeps its own limit ([`in_time`]): an
/// open answered after it is not closed.
async fn detached<T: Send + 'static>(
    request: impl Future<Output = Result<T, OpError>> + Send + 'static,
) -> Result<T, OpError> {
    tokio::spawn(request)
        .await
        .unwrap_or_else(|_| Err(OpError::Failed(FsError::Io(std::io::Error::other("the read was ended")))))
}

/// Whether the reads of a provider go before others on the same connection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ReadOrder {
    First,
    /// Wait while a [`ReadOrder::First`] read is under way (要件133 契約14).
    AfterOthers,
}

/// How many wait for something; it can be waited on itself.
type Count = Arc<watch::Sender<usize>>;

/// One of a [`Count`] for as long as this is held.
struct Counted(Count);

impl Counted {
    fn new(count: Count) -> Counted {
        count.send_modify(|n| *n += 1);
        Counted(count)
    }
}

impl Drop for Counted {
    fn drop(&mut self) {
        self.0.send_modify(|n| *n -= 1);
    }
}

/// Wait until `count` is what `reached` asks for.
async fn until(count: &Count, reached: impl Fn(usize) -> bool) {
    // `Err` only when the sender is gone, and `count` holds it.
    let _ = count.subscribe().wait_for(|n| reached(*n)).await;
}

/// What the reads of one connection share. `Session` keeps one.
pub(super) struct InFlight {
    /// What they may have asked for and not received, together:
    /// [`MAX_BYTES_IN_FLIGHT`].
    limit: Arc<Semaphore>,
    /// The [`ReadOrder::First`] reads that are transferring something.
    first: Count,
}

impl InFlight {
    pub(super) fn new() -> InFlight {
        InFlight { limit: Arc::new(Semaphore::new(MAX_BYTES_IN_FLIGHT as usize)), first: Count::default() }
    }
}

/// The requests of one open file, waiting to be sent within the limit of the
/// connection. Only one request of a file waits for the limit at a time (it is
/// first come, first served), so a small read waits for one request of each
/// large read and not for all of theirs.
struct Turns {
    next: tokio::sync::Mutex<()>,
    shared: Arc<InFlight>,
    /// Set for a [`ReadOrder::AfterOthers`] read: how many reads that go first
    /// wait for a block it is transferring. It goes with them meanwhile.
    wanted: Option<Count>,
}

impl Turns {
    fn new(shared: Arc<InFlight>, wanted: Option<Count>) -> Turns {
        Turns { next: tokio::sync::Mutex::new(()), shared, wanted }
    }

    /// Wait until a request for `len` bytes may be sent. It counts until the
    /// permit is dropped. A small request counts as its share of
    /// [`MAX_REQUESTS`], which bounds their number as well.
    async fn take(&self, len: u32) -> Option<OwnedSemaphorePermit> {
        let counts = u64::from(len).clamp(MAX_BYTES_IN_FLIGHT / MAX_REQUESTS as u64, MAX_BYTES_IN_FLIGHT);
        let _next = self.next.lock().await;
        if let Some(wanted) = &self.wanted {
            tokio::select! {
                () = until(&self.shared.first, |reads| reads == 0) => {}
                () = until(wanted, |reads| reads > 0) => {}
            }
        }
        // `None` only when the semaphore is closed, which it never is.
        self.shared.limit.clone().acquire_many_owned(counts as u32).await.ok()
    }
}

/// A file opened for reading on the range channel. Dropping it closes it on
/// the remote, without waiting for the answer.
struct SftpFile {
    sftp: Arc<RawSftpSession>,
    handle: String,
    turns: Turns,
}

impl SftpFile {
    async fn open(sftp: Arc<RawSftpSession>, path: &str, turns: Turns) -> Result<SftpFile, OpError> {
        let opened = in_time(sftp.open(path, OpenFlags::READ, FileAttributes::empty()))
            .await
            .map_err(classify_sftp_error)?;
        Ok(SftpFile { sftp, handle: opened.handle, turns })
    }
}

impl Drop for SftpFile {
    fn drop(&mut self) {
        let (sftp, handle) = (self.sftp.clone(), std::mem::take(&mut self.handle));
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                let _ = in_time(sftp.close(handle)).await;
            });
        }
    }
}

#[async_trait]
impl OpenFile for SftpFile {
    async fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, OpError> {
        let turn = self.turns.take(len).await;
        let (sftp, handle) = (self.sftp.clone(), self.handle.clone());
        detached(async move {
            let _turn = turn;
            match in_time(sftp.read(handle, offset, len)).await {
                Ok(data) => Ok(data.data),
                Err(SftpError::Status(status)) if status.status_code == StatusCode::Eof => Ok(Vec::new()),
                Err(e) => Err(classify_sftp_error(e)),
            }
        })
        .await
    }
}

/// A file read over the channel the listings use, on a host that refuses the
/// range channel. A `File` of russh-sftp takes one request at a time, so
/// requests sent together each use one of their own, opened as needed and used
/// again. Dropping a `File` closes it on the remote.
struct FirstChannelFile {
    session: Arc<Session>,
    path: String,
    idle: Mutex<Vec<File>>,
    turns: Turns,
}

impl FirstChannelFile {
    async fn open(session: Arc<Session>, path: String, turns: Turns) -> Result<FirstChannelFile, OpError> {
        let first = Self::open_one(&session, &path).await?;
        Ok(FirstChannelFile { session, path, idle: Mutex::new(vec![first]), turns })
    }

    async fn open_one(session: &Session, path: &str) -> Result<File, OpError> {
        in_time(session.sftp().open_with_flags(path, OpenFlags::READ))
            .await
            .map_err(classify_sftp_error)
    }
}

#[async_trait]
impl OpenFile for FirstChannelFile {
    async fn read_at(&self, offset: u64, len: u32) -> Result<Vec<u8>, OpError> {
        let turn = self.turns.take(len).await;
        let idle = lock(&self.idle).pop();
        let (session, path) = (self.session.clone(), self.path.clone());
        let (file, bytes) = detached(async move {
            let _turn = turn;
            let mut file = match idle {
                Some(file) => file,
                None => Self::open_one(&session, &path).await?,
            };
            let mut bytes = vec![0; len as usize];
            let answer = async {
                file.seek(SeekFrom::Start(offset)).await?;
                file.read(&mut bytes).await
            };
            let got = tokio::time::timeout(REQUEST_TIMEOUT, answer)
                .await
                .unwrap_or_else(|_| Err(std::io::ErrorKind::TimedOut.into()))
                .map_err(classify_io_error)?;
            bytes.truncate(got);
            Ok((file, bytes))
        })
        .await?;
        lock(&self.idle).push(file);
        Ok(bytes)
    }
}

/// Open `path` for reading: on the range channel, or on the first channel when
/// the host refuses another. Dropped before the file is open, it is closed as
/// soon as it is, if the open is answered within [`REQUEST_TIMEOUT`].
/// `wanted`: see [`Turns`].
async fn open_file(session: &Arc<Session>, path: &str, wanted: Option<Count>) -> Result<Box<dyn OpenFile>, OpError> {
    let (session, path) = (session.clone(), path.to_string());
    detached(async move {
        let turns = Turns::new(session.in_flight(), wanted);
        // The limit here is for a host that never answers the channel: nothing
        // else would end this once the read is dropped.
        let channel = in_time(async { Ok(session.range_channel().await) })
            .await
            .map_err(classify_sftp_error)??;
        let file: Box<dyn OpenFile> = match channel {
            Some(sftp) => Box::new(SftpFile::open(sftp, &path, turns).await?),
            None => Box::new(FirstChannelFile::open(session, path, turns).await?),
        };
        Ok(file)
    })
    .await
}

// ---------------------------------------------------------------------------
// Ranges of a file, through the cache
// ---------------------------------------------------------------------------

/// The size and the modification time of the file at `path`, asked on the
/// channel the listings use. A folder is a failure.
async fn stat_file(session: &Session, uri: &Uri, path: &str) -> Result<(Option<u64>, Option<i64>), OpError> {
    let attrs = session.sftp().metadata(path).await.map_err(classify_sftp_error)?;
    if attrs.is_dir() {
        return Err(OpError::Failed(folder_read_error(&uri.raw, &FolderBehind::Folder)));
    }
    Ok((attrs.size, modified_millis(&attrs)))
}

/// Blocks `first..end` covering `[start, start + len)`, `len` not 0.
fn blocks_of(start: u64, len: u64) -> std::ops::Range<u64> {
    start / BLOCK_LEN..(start + len).div_ceil(BLOCK_LEN)
}

/// The blocks being transferred now, so that two reads that want the same one
/// — the movie's player and its frame index, a request WebKit gave up and its
/// repeat, a read ahead and the request it was for — transfer it once.
pub(super) struct BlocksUnderWay {
    /// Each with how many reads that go first wait for the read transferring it.
    blocks: Mutex<HashMap<FileVersion, HashMap<u64, Count>>>,
    /// Changes each time a block is no longer under way.
    ended: watch::Sender<u64>,
}

impl BlocksUnderWay {
    pub(super) fn new() -> BlocksUnderWay {
        BlocksUnderWay { blocks: Mutex::default(), ended: watch::Sender::new(0) }
    }
}

/// The blocks of one file that one read is transferring. Dropping it gives
/// them up, so a read that waited for them asks for them itself.
struct MyBlocks<'a> {
    all: &'a BlocksUnderWay,
    file: &'a FileVersion,
    mine: Mutex<HashSet<u64>>,
    /// How many reads that go first wait for a block of this read.
    wanted: Count,
}

impl<'a> MyBlocks<'a> {
    fn new(all: &'a BlocksUnderWay, file: &'a FileVersion) -> MyBlocks<'a> {
        MyBlocks { all, file, mine: Mutex::default(), wanted: Count::default() }
    }

    /// Make this read the one that transfers `block`. When another read is,
    /// the `wanted` of that one.
    fn take(&self, block: u64) -> Result<(), Count> {
        let mut blocks = lock(&self.all.blocks);
        if let Some(theirs) = blocks.get(self.file).and_then(|of_file| of_file.get(&block)) {
            return Err(theirs.clone());
        }
        blocks.entry(self.file.clone()).or_default().insert(block, self.wanted.clone());
        lock(&self.mine).insert(block);
        Ok(())
    }

    fn end(&self, block: u64) {
        if lock(&self.mine).remove(&block) {
            self.give_up([block]);
        }
    }

    fn give_up(&self, ended: impl IntoIterator<Item = u64>) {
        let mut blocks = lock(&self.all.blocks);
        if let Some(of_file) = blocks.get_mut(self.file) {
            for block in ended {
                of_file.remove(&block);
            }
            if of_file.is_empty() {
                blocks.remove(self.file);
            }
        }
        drop(blocks);
        self.all.ended.send_modify(|n| *n = n.wrapping_add(1));
    }
}

impl Drop for MyBlocks<'_> {
    fn drop(&mut self) {
        let left = std::mem::take(&mut *lock(&self.mine));
        if !left.is_empty() {
            self.give_up(left);
        }
    }
}

/// One range being read in blocks. It outlives a lost connection: the retry
/// asks only for the blocks that are not here.
struct RangeSoFar {
    file: FileVersion,
    start: u64,
    len: u64,
    bytes: Vec<u8>,
    missing: Vec<u64>,
    /// Where the file turned out to end before its size said so.
    cut_at: u64,
}

impl RangeSoFar {
    /// `[start, start + max_len)` of `file`, up to its end.
    fn new(file: FileVersion, start: u64, max_len: u64) -> Result<RangeSoFar, OpError> {
        let len = max_len.min(file.size.saturating_sub(start));
        let mut bytes = Vec::new();
        bytes
            .try_reserve_exact(usize::try_from(len).unwrap_or(usize::MAX))
            .map_err(|_| OpError::Failed(FsError::FileTooLarge(format!("{len} bytes"))))?;
        let missing = if len == 0 { Vec::new() } else { blocks_of(start, len).collect() };
        Ok(RangeSoFar { file, start, len, bytes, missing, cut_at: u64::MAX })
    }

    /// Copy the part of a block that lies in the range; how much that was.
    fn put(&mut self, block: u64, block_bytes: &[u8]) -> u64 {
        let block_start = block * BLOCK_LEN;
        let block_end = block_start + block_bytes.len() as u64;
        if block_end < self.file.size.min(block_start + BLOCK_LEN) {
            self.cut_at = self.cut_at.min(block_end);
        }
        let from = self.start.max(block_start);
        let to = (self.start + self.len).min(block_end);
        if from >= to {
            return 0;
        }
        let part = &block_bytes[(from - block_start) as usize..(to - block_start) as usize];
        copy_at(&mut self.bytes, (from - self.start) as usize, part);
        to - from
    }

    fn into_bytes(mut self) -> Vec<u8> {
        self.bytes.truncate(self.cut_at.saturating_sub(self.start).min(self.len) as usize);
        self.bytes
    }
}

/// Several ranges being read, kept over a lost connection like [`RangeSoFar`].
struct RangesSoFar {
    file: (Option<u64>, Option<i64>),
    ranges: Vec<Option<Vec<u8>>>,
}

fn lock<T>(state: &Mutex<T>) -> MutexGuard<'_, T> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

impl SshProvider {
    /// The same provider, for reads that can wait (要件133 契約14): they send
    /// nothing while another read of a file is under way on the connection. A
    /// block another read waits for is still transferred at once.
    pub fn after_other_reads(&self) -> SshProvider {
        let mut later = self.shared();
        later.order = ReadOrder::AfterOthers;
        later
    }

    /// Held by a read that goes first while it transfers something.
    fn going_first(&self, session: &Session) -> Option<Counted> {
        (self.order == ReadOrder::First).then(|| Counted::new(session.in_flight().first.clone()))
    }

    /// [`Turns::wanted`] of a read with this `count`.
    fn wanted(&self, count: &Count) -> Option<Count> {
        (self.order == ReadOrder::AfterOthers).then(|| count.clone())
    }

    /// What has been read lately of the files of every host.
    pub fn read_cache(&self) -> &ReadCache {
        &self.read_cache
    }

    /// `FileProvider::read_range`, telling `on_bytes` how much more of the
    /// range is there each time some arrives (from the remote or the cache).
    pub async fn read_range_reporting(
        &self,
        uri: &Uri,
        start: u64,
        max_len: u64,
        on_bytes: &(dyn Fn(u64) + Send + Sync),
    ) -> Result<Vec<u8>, FsError> {
        self.read_range_of(uri, None, start, max_len, on_bytes).await
    }

    /// `FileProvider::read_range` of a file whose size and modification time
    /// were asked for already (`stat`). They are not asked again, so a range
    /// that is in the cache takes no round trip at all.
    pub async fn read_known_range(
        &self,
        uri: &Uri,
        known: (Option<u64>, Option<i64>),
        start: u64,
        max_len: u64,
    ) -> Result<Vec<u8>, FsError> {
        self.read_range_of(uri, Some(known), start, max_len, &|_| {}).await
    }

    async fn read_range_of(
        &self,
        uri: &Uri,
        known: Option<(Option<u64>, Option<i64>)>,
        start: u64,
        max_len: u64,
        on_bytes: &(dyn Fn(u64) + Send + Sync),
    ) -> Result<Vec<u8>, FsError> {
        let so_far = Mutex::new(None);
        self.read_file(uri, |session, path| {
            let so_far = &so_far;
            async move {
                let of = match known {
                    Some(known) => known,
                    None => stat_file(&session, uri, path).await?,
                };
                self.fill_range(&session, uri, path, of, (start, max_len), so_far, on_bytes).await
            }
        })
        .await
    }

    /// Several `(start, len)` of one file, opened once; the answers are in the
    /// order asked. A range that is in the cache is not transferred. Small
    /// ranges are read as they are, not in whole blocks, and are kept in the
    /// cache as they are: the same range is not transferred again, but a read
    /// of the blocks around it is.
    pub async fn read_ranges(&self, uri: &Uri, ranges: &[(u64, u64)]) -> Result<Vec<Vec<u8>>, FsError> {
        let so_far = Mutex::new(None);
        self.read_file(uri, |session, path| {
            let so_far = &so_far;
            async move { self.fill_ranges(&session, uri, path, ranges, so_far).await }
        })
        .await
    }

    /// Run `read` on the host's connection — opened again once when it is
    /// lost, which is noticed without waiting for a request to time out.
    async fn read_file<'a, T, Read, Reading>(&self, uri: &'a Uri, read: Read) -> Result<T, FsError>
    where
        Read: Fn(Arc<Session>, &'a str) -> Reading,
        Reading: Future<Output = Result<T, OpError>>,
    {
        let not_found = || FsError::NotFound(uri.raw.clone());
        let authority = uri.authority.as_ref().ok_or_else(not_found)?;
        let path = uri.path.to_str().ok_or_else(not_found)?;
        let result = self
            .run_sftp_op(authority, |session| {
                let reading = read(session.clone(), path);
                async move {
                    tokio::select! {
                        result = reading => result,
                        lost = session.closed() => Err(lost),
                    }
                }
            })
            .await;
        match result {
            // Say what is there, as `read_bytes` does (要件#71 追補e).
            Err(OpError::Failed(folder @ FsError::NotAFile(_))) => {
                Err(match self.folder_behind(&authority.to_string(), path).await {
                    Some(behind) => folder_read_error(&uri.raw, &behind),
                    None => folder,
                })
            }
            other => other.map_err(FsError::from),
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn fill_range(
        &self,
        session: &Arc<Session>,
        uri: &Uri,
        path: &str,
        (size, modified): (Option<u64>, Option<i64>),
        (start, max_len): (u64, u64),
        so_far: &Mutex<Option<RangeSoFar>>,
        on_bytes: &(dyn Fn(u64) + Send + Sync),
    ) -> Result<Vec<u8>, OpError> {
        let Some(size) = size else {
            // Without a size there is no version to cache under.
            let _first = self.going_first(session);
            let file = open_file(session, path, self.wanted(&Count::default())).await?;
            return read_span(&*file, start, max_len, on_bytes).await;
        };
        let version = FileVersion { uri: uri.raw.clone(), size, modified };
        // A file whose time is not known cannot be told from a changed one.
        let cache = modified.is_some().then_some(&*self.read_cache);
        {
            let mut guard = lock(so_far);
            if !guard.as_ref().is_some_and(|range| range.file == version) {
                *guard = Some(RangeSoFar::new(version.clone(), start, max_len)?);
            }
        }
        let mine = MyBlocks::new(&self.under_way, &version);
        // Put a block in the range; it is then no longer missing.
        let put = |block: u64, bytes: &[u8]| {
            if let Some(range) = lock(so_far).as_mut() {
                range.missing.retain(|b| *b != block);
                on_bytes(range.put(block, bytes));
            }
        };
        let missing = || lock(so_far).as_ref().map(|range| range.missing.clone()).unwrap_or_default();
        let finish = || Ok(lock(so_far).take().map(RangeSoFar::into_bytes).unwrap_or_default());

        let mut file = None;
        let mut _first = None;
        // The reads whose blocks this one waits for: they go with it until then.
        let mut _awaited: Vec<Counted>;
        loop {
            // From before the cache is looked at, so no block is missed.
            let mut ended = self.under_way.ended.subscribe();
            if let Some(cache) = cache {
                for block in missing() {
                    if let Some(bytes) = cache.get(&version, block) {
                        put(block, &bytes);
                    }
                }
            }
            let wanted = missing();
            // An empty range opens the file too: one that cannot be read says so.
            let empty = file.is_none() && lock(so_far).as_ref().is_some_and(|range| range.len == 0);
            if wanted.is_empty() && !empty {
                return finish();
            }
            if file.is_none() {
                _first = self.going_first(session);
                file = Some(open_file(session, path, self.wanted(&mine.wanted)).await?);
            }
            let Some(open) = &file else { continue };
            let spans: Vec<(u64, u64)> = wanted
                .iter()
                .map(|block| block * BLOCK_LEN)
                .map(|at| (at, BLOCK_LEN.min(size - at)))
                .collect();
            let mut awaited = Vec::new();
            // Another read may be transferring a block, or have just done so.
            let mut begin = |i: usize| {
                let Some(cache) = cache else { return true };
                let block = wanted[i];
                if let Err(theirs) = mine.take(block) {
                    if self.order == ReadOrder::First {
                        awaited.push(Counted::new(theirs));
                    }
                    return false;
                }
                match cache.get(&version, block) {
                    Some(bytes) => {
                        put(block, &bytes);
                        mine.end(block);
                        false
                    }
                    None => true,
                }
            };
            read_each(&**open, &spans, &mut begin, &|_| {}, &mut |i, bytes| {
                let block = wanted[i];
                put(block, &bytes);
                // A block cut short is of a file that is being changed.
                if let (Some(cache), true) = (cache, bytes.len() as u64 == spans[i].1) {
                    cache.put(&version, block, Arc::new(bytes));
                }
                mine.end(block);
            })
            .await?;
            if missing().is_empty() {
                return finish();
            }
            // The rest is under way in other reads. The ones waited for before
            // are let go only now, so that they do not stop in between.
            _awaited = awaited;
            let _ = ended.changed().await;
        }
    }

    async fn fill_ranges(
        &self,
        session: &Arc<Session>,
        uri: &Uri,
        path: &str,
        ranges: &[(u64, u64)],
        so_far: &Mutex<Option<RangesSoFar>>,
    ) -> Result<Vec<Vec<u8>>, OpError> {
        let file = stat_file(session, uri, path).await?;
        let size = file.0.unwrap_or(u64::MAX);
        let version = match file {
            (Some(size), Some(_)) => Some(FileVersion { uri: uri.raw.clone(), size, modified: file.1 }),
            _ => None,
        };
        let missing: Vec<usize> = {
            let mut guard = lock(so_far);
            let state = match guard.take() {
                Some(state) if state.file == file => guard.insert(state),
                _ => guard.insert(RangesSoFar { file, ranges: vec![None; ranges.len()] }),
            };
            for (range, &(start, len)) in state.ranges.iter_mut().zip(ranges) {
                if let (None, Some(version)) = (&range, &version) {
                    *range = self.cached_range(version, start, len);
                }
            }
            (0..ranges.len()).filter(|&i| state.ranges[i].is_none()).collect()
        };
        if !missing.is_empty() {
            let _first = self.going_first(session);
            let file = open_file(session, path, self.wanted(&Count::default())).await?;
            let spans: Vec<(u64, u64)> = missing
                .iter()
                .map(|&i| (ranges[i].0, ranges[i].1.min(size.saturating_sub(ranges[i].0))))
                .collect();
            read_each(&*file, &spans, &mut |_| true, &|_| {}, &mut |i, bytes| {
                // Cut short: of a file that is being changed.
                if let (Some(version), true) = (&version, !bytes.is_empty() && bytes.len() as u64 == spans[i].1) {
                    self.read_cache.put_range(version, spans[i].0, Arc::new(bytes.clone()));
                }
                if let Some(state) = lock(so_far).as_mut() {
                    state.ranges[missing[i]] = Some(bytes);
                }
            })
            .await?;
        }
        Ok(lock(so_far)
            .take()
            .map(|state| state.ranges.into_iter().map(Option::unwrap_or_default).collect())
            .unwrap_or_default())
    }

    /// `[start, start + len)` up to the end of the file, when all of it is in
    /// the cache.
    fn cached_range(&self, file: &FileVersion, start: u64, len: u64) -> Option<Vec<u8>> {
        let len = len.min(file.size.saturating_sub(start));
        if len == 0 {
            return Some(Vec::new());
        }
        if let Some(bytes) = self.read_cache.get_range(file, start, len) {
            return Some(bytes.to_vec());
        }
        let mut out = Vec::new();
        for block in blocks_of(start, len) {
            let bytes = self.read_cache.get(file, block)?;
            let block_start = block * BLOCK_LEN;
            let from = start.max(block_start) - block_start;
            let to = (start + len - block_start).min(bytes.len() as u64);
            out.extend_from_slice(bytes.get(from as usize..to as usize)?);
        }
        Some(out)
    }
}
