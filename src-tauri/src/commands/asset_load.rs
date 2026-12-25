//! `vellis-asset://…?load=<id>`: a read of a remote file that the page watches
//! and can stop (requirements.md #133 契約5・7・9).
//!
//! A PDF is shown by WebKit's own viewer in an `<iframe>`, which asks for the
//! whole file in one request and tells the page neither how far it is nor why
//! it failed, and its giving up does not reach this process
//! (`scripts/req133/README.md`). So the page puts an id of its own in the URL:
//!
//! - [`ASSET_LOAD_PROGRESS_EVENT`] tells the calling window how much of that
//!   load has arrived, and the reason when it fails. A `Range` request is not
//!   reported.
//! - [`ASSET_LOAD_STOP_EVENT`], sent by the page, ends the load. A window that
//!   closes or reloads ends its loads too.
//! - A failure's reason, in one line, is also the body of the response.
//!
//! A movie or a sound (`Range` requests, [`is_media_load`]) is read by a
//! `<video>` / `<audio>`, which waits about 10 seconds for an answer, never
//! says that it waits, and plays on past what it could not get (契約12). So
//! [`handle_media_load`] tells the page ([`ASSET_LOAD_STATE_EVENT`]) when an
//! answer is late and when it is there, always answers with the whole range
//! asked for, and reads ahead of it.
//!
//! A waveform reads the same files with an id of its own (`?waveform=<id>` for
//! a whole file, [`handle_waveform_load`]; the `load` of the two commands,
//! [`stoppable`]): it can be stopped the same way, tells the page nothing on
//! the way, and lets every other read go first (契約14).
//!
//! Neither paths nor contents are logged.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Listener, Manager};
use tokio::sync::{Notify, OnceCell};

use super::asset::{error_response, parse_asset_uri, refusal_for_window, serve_asset, FileStat, ReadAs};
use super::AppState;
use crate::errors::FsError;

/// To the window that asked: an [`AssetLoadProgress`]. Same spelling as in
/// `src/lib/asset-load.ts`.
pub const ASSET_LOAD_PROGRESS_EVENT: &str = "asset_load_progress";

/// From the page: `{ label, load }`, the load to end. Same spelling as in
/// `src/lib/asset-load.ts`.
pub const ASSET_LOAD_STOP_EVENT: &str = "asset_load_stop";

/// The amount is reported each time another hundredth of the file is there…
const REPORT_STEPS: u64 = 100;

/// …and, when that takes longer than this, as it arrives.
const REPORT_INTERVAL: Duration = Duration::from_millis(200);

/// How far one load is. `total` is `None` until the size is known; `error` is
/// set on the last report of a load that failed.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct AssetLoadProgress {
    pub load: String,
    pub read: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
}

/// To the window that asked: an [`AssetLoadState`]. Same spelling as in
/// `src/lib/asset-load.ts`.
pub const ASSET_LOAD_STATE_EVENT: &str = "asset_load_state";

/// What the page is told of a movie or a sound it plays.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AssetLoadPhase {
    /// An answer has not come for [`LATE_AFTER`].
    Waiting,
    /// It has come now.
    Ready,
    /// The file could not be read.
    Failed,
}

/// `reason` is one line, set only for [`AssetLoadPhase::Failed`].
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct AssetLoadState {
    pub load: String,
    pub state: AssetLoadPhase,
    pub reason: Option<String>,
}

/// An answer that takes longer than this is told as a wait. WebKit gives up at
/// about 10 seconds, and the sound runs dry well before (`scripts/req133`).
const LATE_AFTER: Duration = Duration::from_secs(1);

/// How much is read ahead of the range a player asked for last (4 MiB).
///
/// About 5 seconds of a 6 Mbit/s movie — the movies measured for the
/// requirement run at 0.7 to 1 MB a second — so the player's next requests, 64
/// KiB or less each, find their bytes here. The bit rate is not known before
/// the file is read, so the amount is fixed. Every movie that is only opened
/// costs this much too, which is why it is not the 8 MiB the heaviest ones
/// would want.
pub const MEDIA_READ_AHEAD: u64 = 4 * 1024 * 1024;

/// The read-ahead takes this much at a time (two of the cache's blocks)…
const AHEAD_STEP: u64 = 512 * 1024;

/// …in this many reads at once: 1 MiB, the most one connection has under way.
/// Going somewhere else in the file leaves no more than that to finish.
const AHEAD_READERS: usize = 2;

/// The payload of [`ASSET_LOAD_STOP_EVENT`].
#[derive(serde::Deserialize)]
struct StopRequest {
    label: String,
    load: String,
}

/// The id in the query of a `vellis-asset://` URL (`load=<id>`).
pub fn asset_load_id(url: &str) -> Option<String> {
    query_value(url, "load=")
}

/// The id in the query of a `vellis-asset://` URL (`waveform=<id>`): the whole
/// file is read for a waveform, not for a player.
pub fn waveform_load_id(url: &str) -> Option<String> {
    query_value(url, "waveform=")
}

/// What follows `name` (with its `=`) in the query of `url`, unless empty.
fn query_value(url: &str, name: &str) -> Option<String> {
    let url = url.split('#').next().unwrap_or("");
    let (_, query) = url.split_once('?')?;
    query
        .split('&')
        .find_map(|pair| pair.strip_prefix(name))
        .filter(|id| !id.is_empty())
        .map(str::to_string)
}

/// The loads under way, by window. A clone is the same loads.
#[derive(Clone, Default)]
pub struct AssetLoads {
    inner: Arc<Mutex<Inner>>,
    next: Arc<AtomicU64>,
}

#[derive(Default)]
struct Inner {
    running: Vec<RunningLoad>,
    /// The movies and sounds the pages play, the one asked for last at the
    /// end. Kept between requests, until the page or its window ends it.
    media: Vec<Arc<MediaLoad>>,
}

/// Most entries of `Inner::media`. The page ends each of its loads, so this
/// only bounds what a request that comes after the end leaves behind.
const MAX_MEDIA_LOADS: usize = 64;

struct RunningLoad {
    /// Tells apart two requests that carry the same id.
    number: u64,
    label: String,
    load: String,
    stop: Arc<Notify>,
}

impl AssetLoads {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        lock(&self.inner)
    }

    fn start(&self, label: &str, load: &str) -> StartedLoad {
        self.start_in(&mut self.lock(), label, load)
    }

    fn start_in(&self, inner: &mut Inner, label: &str, load: &str) -> StartedLoad {
        let number = self.next.fetch_add(1, Ordering::Relaxed);
        let stop = Arc::new(Notify::new());
        inner.running.push(RunningLoad {
            number,
            label: label.to_string(),
            load: load.to_string(),
            stop: stop.clone(),
        });
        StartedLoad { loads: self.clone(), number, stop }
    }

    /// A request of the movie or sound `load`, and what is kept of that load.
    fn start_media(&self, label: &str, load: &str) -> (StartedLoad, Arc<MediaLoad>) {
        let mut inner = self.lock();
        let at = inner.media.iter().position(|media| media.is(label, load));
        let media = match at {
            Some(at) => inner.media.remove(at),
            None => Arc::new(MediaLoad::new(label, load)),
        };
        inner.media.push(media.clone());
        if inner.media.len() > MAX_MEDIA_LOADS {
            inner.media.remove(0);
        }
        (self.start_in(&mut inner, label, load), media)
    }

    /// One more read of `media` that goes on after its request was answered.
    /// `None` when the load has ended meanwhile.
    fn start_ahead(&self, media: &Arc<MediaLoad>) -> Option<StartedLoad> {
        let mut inner = self.lock();
        let goes_on = inner.media.iter().any(|kept| Arc::ptr_eq(kept, media));
        goes_on.then(|| self.start_in(&mut inner, &media.label, &media.load))
    }

    fn stop_where(&self, matches: impl Fn(&str, &str) -> bool) -> bool {
        let mut inner = self.lock();
        inner.media.retain(|media| !matches(&media.label, &media.load));
        let mut any = false;
        for running in inner.running.iter().filter(|running| matches(&running.label, &running.load)) {
            running.stop.notify_one();
            any = true;
        }
        any
    }

    /// End the load `load` of the window `label`. `false` when nothing of it
    /// is being read.
    pub fn stop(&self, label: &str, load: &str) -> bool {
        self.stop_where(|of_label, of_load| of_label == label && of_load == load)
    }

    /// End every load of the window `label` (it closed or reloaded).
    pub fn stop_window(&self, label: &str) {
        self.stop_where(|of_label, _| of_label == label);
    }

    /// How many reads are under way.
    pub fn running(&self) -> usize {
        self.lock().running.len()
    }
}

/// A read in [`AssetLoads`] for as long as this is held.
struct StartedLoad {
    loads: AssetLoads,
    number: u64,
    stop: Arc<Notify>,
}

impl Drop for StartedLoad {
    fn drop(&mut self) {
        self.loads.lock().running.retain(|running| running.number != self.number);
    }
}

fn lock<T>(state: &Mutex<T>) -> MutexGuard<'_, T> {
    state.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One movie or sound a page plays: what its requests share.
struct MediaLoad {
    label: String,
    load: String,
    /// Asked for once in a load. A changed file is a new load (the page's
    /// version query), which asks again.
    stat: OnceCell<FileStat>,
    waits: Mutex<Waits>,
    ahead: Mutex<Ahead>,
}

/// The requests of a load whose answer is late, and whether the page knows.
#[derive(Default)]
struct Waits {
    late: Vec<u64>,
    told: bool,
}

/// What is read ahead: `[next, until)` is still to be read, `[from, next)` has
/// been read or is being read.
#[derive(Default)]
struct Ahead {
    from: u64,
    next: u64,
    until: u64,
    readers: usize,
}

impl MediaLoad {
    fn new(label: &str, load: &str) -> MediaLoad {
        MediaLoad {
            label: label.to_string(),
            load: load.to_string(),
            stat: OnceCell::new(),
            waits: Mutex::default(),
            ahead: Mutex::default(),
        }
    }

    fn is(&self, label: &str, load: &str) -> bool {
        self.label == label && self.load == load
    }

    /// Request `number` is late. Whether to tell the page: once a wait.
    fn is_late(&self, number: u64) -> bool {
        let mut waits = lock(&self.waits);
        waits.late.push(number);
        !std::mem::replace(&mut waits.told, true)
    }

    /// Request `number` was answered. Whether to tell the page that its wait
    /// is over: when a late one is answered and no later one is still late. An
    /// earlier one may be for a place the player has left by a seek; if it is
    /// needed after all, the player asks again.
    fn is_answered(&self, number: u64) -> bool {
        let mut waits = lock(&self.waits);
        let Some(at) = waits.late.iter().position(|late| *late == number) else {
            return false;
        };
        waits.late.remove(at);
        let over = waits.told && !waits.late.iter().any(|late| *late > number);
        if over {
            waits.told = false;
        }
        over
    }

    /// Request `number` failed, which ends the wait too.
    fn is_failed(&self, number: u64) {
        let mut waits = lock(&self.waits);
        waits.late.retain(|late| *late != number);
        waits.told = false;
    }

    /// The player asks for the file from `start` on. When that is not where it
    /// was reading, nothing more is read ahead there, so that this read goes
    /// first.
    fn asked_from(&self, start: u64) {
        let mut ahead = lock(&self.ahead);
        if !(ahead.from..=ahead.until).contains(&start) {
            ahead.until = ahead.next;
        }
    }

    /// `[start, end)` of a file of `total` bytes was answered: read on from
    /// there. How many more readers that takes.
    fn read_on(&self, start: u64, end: u64, total: u64) -> usize {
        let mut ahead = lock(&self.ahead);
        if !(ahead.from..=ahead.next).contains(&end) {
            ahead.from = start;
            ahead.next = end;
        }
        ahead.until = end.saturating_add(MEDIA_READ_AHEAD).min(total);
        if ahead.next >= ahead.until {
            return 0;
        }
        let more = AHEAD_READERS - ahead.readers;
        ahead.readers = AHEAD_READERS;
        more
    }

    /// The next piece to read ahead, or `None` when there is none: the reader
    /// that is told so ends.
    fn next_piece(&self) -> Option<(u64, u64)> {
        let mut ahead = lock(&self.ahead);
        if ahead.next >= ahead.until {
            ahead.readers -= 1;
            return None;
        }
        let start = ahead.next;
        // Along the cache's blocks, so that two readers never want the same.
        let end = ((start / AHEAD_STEP + 1) * AHEAD_STEP).min(ahead.until);
        ahead.next = end;
        Some((start, end - start))
    }

    /// A piece could not be read. The player's own request will say why.
    fn stop_ahead(&self) {
        let mut ahead = lock(&self.ahead);
        ahead.until = ahead.next;
    }
}

/// What has been read of one load, and what the page was last told.
struct Amount {
    read: u64,
    total: Option<u64>,
    told: u64,
    told_at: Instant,
}

impl Amount {
    /// Count `more` bytes of a file of `total`; whether to tell the page now.
    fn add(&mut self, more: u64, total: u64) -> bool {
        self.total = Some(total);
        self.read = self.read.saturating_add(more).min(total);
        let due = self.read == total
            || self.read - self.told >= total / REPORT_STEPS
            || self.told_at.elapsed() >= REPORT_INTERVAL;
        if self.read == self.told || !due {
            return false;
        }
        self.told = self.read;
        self.told_at = Instant::now();
        true
    }
}

/// Answer a request that carries a load id, from the window `label`: the same
/// host check and the same response as `handle_asset_for_window`. In addition
/// the amount read of a whole file and the reason of a failure go to `notify`,
/// a failure's body is its reason, and `AssetLoads::stop` ends it.
pub async fn handle_asset_load(
    state: &AppState,
    loads: &AssetLoads,
    label: &str,
    req: http::Request<Vec<u8>>,
    notify: &(dyn Fn(AssetLoadProgress) + Send + Sync),
) -> http::Response<Vec<u8>> {
    let load = asset_load_id(&req.uri().to_string()).unwrap_or_default();
    // Before the first await, so that it can be stopped while the connection
    // is still being opened.
    let started = loads.start(label, &load);

    let whole = !req.headers().contains_key(http::header::RANGE);
    let amount = Mutex::new(Amount { read: 0, total: None, told: 0, told_at: Instant::now() });
    let report = |error: Option<String>| {
        let (read, total) = {
            let amount = lock(&amount);
            (amount.read, amount.total)
        };
        notify(AssetLoadProgress { load: load.clone(), read, total, error });
    };
    let on_bytes = |more: u64, total: u64| {
        let tell = lock(&amount).add(more, total);
        if tell {
            report(None);
        }
    };

    let response = tokio::select! {
        response = answer_or_reason(state, label, req, ReadAs::Watched(&on_bytes)) => response,
        () = started.stop.notified() => return error_response(499, "stopped"),
    };
    if whole && !response.status().is_success() {
        report(Some(String::from_utf8_lossy(response.body()).into_owned()));
    }
    response
}

/// The response of `handle_asset_for_window`, with the reason as the body when
/// the file could not be read.
async fn answer_or_reason(
    state: &AppState,
    label: &str,
    req: http::Request<Vec<u8>>,
    read_as: ReadAs<'_>,
) -> http::Response<Vec<u8>> {
    if let Some(refused) = refusal_for_window(state, label, &req).await {
        return refused;
    }
    match serve_asset(state, req, read_as).await {
        Ok(response) => response,
        Err(failure) => error_response(failure.status, &failure_reason(&failure.error)),
    }
}

/// Answer a request that carries a [`waveform_load_id`], from the window
/// `label`: the same host check, response and stop as [`handle_asset_load`],
/// after the other reads of the host, and without reports.
pub async fn handle_waveform_load(
    state: &AppState,
    loads: &AssetLoads,
    label: &str,
    req: http::Request<Vec<u8>>,
) -> http::Response<Vec<u8>> {
    let load = waveform_load_id(&req.uri().to_string()).unwrap_or_default();
    let started = loads.start(label, &load);
    tokio::select! {
        response = answer_or_reason(state, label, req, ReadAs::Analyzed) => response,
        () = started.stop.notified() => error_response(499, "stopped"),
    }
}

/// Run the `work` of a command as the load `load` of `window`, which
/// `AssetLoads::stop` ends. Without an id it is only run.
pub(super) async fn stoppable<T>(
    window: &tauri::Window<impl tauri::Runtime>,
    load: Option<&str>,
    work: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    let started = load.and_then(|load| Some(window.try_state::<AssetLoads>()?.start(window.label(), load)));
    let Some(started) = started else {
        return work.await;
    };
    tokio::select! {
        result = work => result,
        () = started.stop.notified() => Err("stopped".to_string()),
    }
}

/// Whether `req` is a player's: a `Range` of a movie or a sound on an ssh
/// host, with a load id.
pub fn is_media_load(req: &http::Request<Vec<u8>>) -> bool {
    let url = req.uri().to_string();
    if !req.headers().contains_key(http::header::RANGE) || asset_load_id(&url).is_none() {
        return false;
    }
    let Ok(uri) = parse_asset_uri(&url) else {
        return false;
    };
    let extension = uri.path.extension().and_then(|ext| ext.to_str()).unwrap_or_default();
    uri.scheme == "ssh" && MEDIA_EXTENSIONS.iter().any(|media| extension.eq_ignore_ascii_case(media))
}

/// What the page plays (`src/lib/video-viewing.ts`, `src/lib/audio-viewing.ts`).
const MEDIA_EXTENSIONS: [&str; 6] = ["mp4", "mov", "webm", "wav", "mp3", "m4a"];

/// Answer a request of [`is_media_load`], from the window `label`: the same
/// host check, response and stop as [`handle_asset_load`]. The differences:
///
/// - The answer is always all of the range asked for, however long that takes:
///   WebKit leaves a gap in an mp4 where an answer was short, and stops
///   reading at a 5xx. A 5xx is only for a file that cannot be read.
/// - `notify` is told of an answer that is late and of when it is there, or
///   why it failed. An answer in time tells nothing.
/// - The size and the modification time are asked for once in a load.
/// - What follows the range is read into the cache after the answer
///   ([`MEDIA_READ_AHEAD`]). `AssetLoads::stop` ends that too.
pub async fn handle_media_load(
    state: &AppState,
    loads: &AssetLoads,
    label: &str,
    req: http::Request<Vec<u8>>,
    notify: &(dyn Fn(AssetLoadState) + Send + Sync),
) -> http::Response<Vec<u8>> {
    let url = req.uri().to_string();
    let load = asset_load_id(&url).unwrap_or_default();
    let (started, media) = loads.start_media(label, &load);
    let number = started.number;
    let tell = |state, reason| notify(AssetLoadState { load: load.clone(), state, reason });
    if let Some(start) = asked_start(&req) {
        media.asked_from(start);
    }

    let answer = answer_or_reason(state, label, req, ReadAs::Played(&media.stat));
    let answer = async {
        tokio::pin!(answer);
        tokio::select! {
            response = &mut answer => return response,
            () = tokio::time::sleep(LATE_AFTER) => {}
        }
        if media.is_late(number) {
            tell(AssetLoadPhase::Waiting, None);
        }
        answer.await
    };
    let response = tokio::select! {
        response = answer => response,
        () = started.stop.notified() => return error_response(499, "stopped"),
    };

    // 416 is an answer: the player asked past the end.
    let status = response.status();
    if !status.is_success() && status != http::StatusCode::RANGE_NOT_SATISFIABLE {
        media.is_failed(number);
        tell(AssetLoadPhase::Failed, Some(String::from_utf8_lossy(response.body()).into_owned()));
        return response;
    }
    if media.is_answered(number) {
        tell(AssetLoadPhase::Ready, None);
    }
    read_ahead(state, loads, &media, &url, &response);
    response
}

/// Where a `bytes=<start>-…` request starts.
fn asked_start(req: &http::Request<Vec<u8>>) -> Option<u64> {
    let range = req.headers().get(http::header::RANGE)?.to_str().ok()?;
    range.trim().strip_prefix("bytes=")?.split_once('-')?.0.trim().parse().ok()
}

/// Go on reading, in the background, after the range that `response` carries.
/// In a movie served with a rewritten `moov` the places are those of the
/// served file, off by the few bytes the `moov` grew.
#[cfg(feature = "provider-ssh")]
fn read_ahead(
    state: &AppState,
    loads: &AssetLoads,
    media: &Arc<MediaLoad>,
    url: &str,
    response: &http::Response<Vec<u8>>,
) {
    let answered = response
        .headers()
        .get(http::header::CONTENT_RANGE)
        .and_then(|range| range.to_str().ok())
        .and_then(content_range);
    let (Some((start, end, total)), Ok(uri), Some(ssh), Some(stat)) =
        (answered, parse_asset_uri(url), state.fs_registry.ssh(), media.stat.get().copied())
    else {
        return;
    };
    for _ in 0..media.read_on(start, end + 1, total) {
        let Some(started) = loads.start_ahead(media) else {
            return;
        };
        let (media, uri, ssh) = (media.clone(), uri.clone(), ssh.clone());
        tokio::spawn(async move {
            let reading = async {
                while let Some((start, len)) = media.next_piece() {
                    if ssh.read_known_range(&uri, stat, start, len).await.is_err() {
                        media.stop_ahead();
                    }
                }
            };
            tokio::select! {
                () = reading => {}
                () = started.stop.notified() => {}
            }
        });
    }
}

#[cfg(not(feature = "provider-ssh"))]
fn read_ahead(_: &AppState, _: &AssetLoads, _: &Arc<MediaLoad>, _: &str, _: &http::Response<Vec<u8>>) {}

/// The numbers of `bytes <start>-<end>/<total>`.
#[cfg(feature = "provider-ssh")]
fn content_range(value: &str) -> Option<(u64, u64, u64)> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    Some((start.parse().ok()?, end.parse().ok()?, total.parse().ok()?))
}

/// Why a file could not be read, in one line for the page (契約9).
fn failure_reason(error: &FsError) -> String {
    let reason = match error {
        FsError::NotFound(_) => "The file was not found.".to_string(),
        FsError::PermissionDenied(what) if what.eq_ignore_ascii_case("permission denied") => {
            "Permission denied.".to_string()
        }
        // `ssh_to_fs` gives every failure of the connection this kind: lost
        // while it was opened, another host key.
        FsError::PermissionDenied(what) if what.starts_with("ssh:") => format!("Could not read the file ({what})."),
        // The host turned the login down.
        FsError::PermissionDenied(what) => format!("Permission denied: {what}."),
        FsError::NotAFile(what) => what.clone(),
        FsError::FileTooLarge(_) => "The file is too large.".to_string(),
        FsError::Io(e) if e.kind() == std::io::ErrorKind::ConnectionAborted => "The connection was lost.".to_string(),
        FsError::Io(e) if e.kind() == std::io::ErrorKind::TimedOut => {
            "The remote machine did not answer in time.".to_string()
        }
        other => format!("Could not read the file ({other})."),
    };
    reason.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// [`handle_asset_load`], [`handle_media_load`] or [`handle_waveform_load`] for
/// the running app: the reports go to the window that asked.
pub async fn answer_asset_load(app: &AppHandle, label: &str, req: http::Request<Vec<u8>>) -> http::Response<Vec<u8>> {
    let state = app.state::<AppState>();
    let loads = app.state::<AssetLoads>();
    let url = req.uri().to_string();
    if asset_load_id(&url).is_none() && waveform_load_id(&url).is_some() {
        return handle_waveform_load(&state, &loads, label, req).await;
    }
    if is_media_load(&req) {
        let notify = |state: AssetLoadState| {
            let _ = app.emit_to(label, ASSET_LOAD_STATE_EVENT, state);
        };
        return handle_media_load(&state, &loads, label, req, &notify).await;
    }
    let notify = |progress: AssetLoadProgress| {
        let _ = app.emit_to(label, ASSET_LOAD_PROGRESS_EVENT, progress);
    };
    handle_asset_load(&state, &loads, label, req, &notify).await
}

/// End a load when its page says so.
pub fn listen_asset_load_stop(app: &AppHandle) {
    let handle = app.clone();
    app.listen(ASSET_LOAD_STOP_EVENT, move |event| {
        if let Ok(request) = serde_json::from_str::<StopRequest>(event.payload()) {
            handle.state::<AssetLoads>().stop(&request.label, &request.load);
        }
    });
}
