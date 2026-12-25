//! Sending what was dropped on the Explorer of an ssh root to that folder on
//! the host (要件121).
//!
//! The page asks first which names are taken (`explorer_upload_conflicts`),
//! then opens an upload (`explorer_upload_begin` → its id) and sends folder by
//! folder and file by file: `explorer_upload_make_dir`,
//! `explorer_upload_file_start`, `explorer_upload_chunk` (the raw body; the
//! id in the `vellis-upload-id` header), `explorer_upload_file_end`. Stop is
//! `explorer_upload_abort`; the end is `explorer_upload_finish`.
//!
//! - The page's root must be the calling window's root as it holds it, an
//!   ssh root, and the folder must be that root or under it
//!   (`upload_destination`, 契約1・2); the shared `SshProvider` (the root's
//!   pool, known_hosts check and keys) checks again on the host.
//! - One upload per window at a time (the page queues the next drop, 契約6).
//!   A window that closes or reloads stops its upload, and the file being
//!   written leaves no temporary name.
//! - No program is run here and nothing is logged (契約10・11).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use tauri::ipc::{InvokeBody, Request};
use tauri::{State, Window};

use super::AppState;
use crate::errors::FsError;
use crate::fs::ssh_upload::{upload_destination, Conflict, Resolution, UploadItem};

/// The header that carries the upload's id with a chunk.
pub const UPLOAD_ID_HEADER: &str = "vellis-upload-id";

#[cfg(feature = "provider-ssh")]
type Writer = crate::fs::ssh_upload::UploadWriter;

/// Without SSH no upload is ever opened: every step answers that none is.
#[cfg(not(feature = "provider-ssh"))]
struct Writer;

#[cfg(not(feature = "provider-ssh"))]
impl Writer {
    fn none<T>() -> Result<T, FsError> {
        Err(FsError::PermissionDenied(NO_UPLOAD.to_string()))
    }
    async fn make_dir(&mut self, _rel_path: &str) -> Result<String, FsError> {
        Self::none()
    }
    async fn start_file(&mut self, _rel_path: &str) -> Result<(), FsError> {
        Self::none()
    }
    async fn write_chunk(&mut self, _bytes: &[u8]) -> Result<(), FsError> {
        Self::none()
    }
    async fn finish_file(&mut self) -> Result<String, FsError> {
        Self::none()
    }
    async fn abort_file(&mut self) {}
    async fn finish(self) -> Result<(), FsError> {
        Ok(())
    }
}

struct Open {
    id: u64,
    writer: Arc<tokio::sync::Mutex<Writer>>,
}

/// The upload each window has open (one at a time), by window label.
#[derive(Default)]
pub struct ExplorerUploads {
    next_id: AtomicU64,
    open: StdMutex<HashMap<String, Open>>,
}

impl ExplorerUploads {
    fn open_map(&self) -> std::sync::MutexGuard<'_, HashMap<String, Open>> {
        self.open.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn writer(&self, label: &str, id: u64) -> Result<Arc<tokio::sync::Mutex<Writer>>, String> {
        match self.open_map().get(label) {
            Some(open) if open.id == id => Ok(Arc::clone(&open.writer)),
            _ => Err(NO_UPLOAD.to_string()),
        }
    }

    fn take(&self, label: &str, id: u64) -> Result<Arc<tokio::sync::Mutex<Writer>>, String> {
        let mut map = self.open_map();
        match map.get(label) {
            Some(open) if open.id == id => Ok(map.remove(label).map(|o| o.writer).expect("present")),
            _ => Err(NO_UPLOAD.to_string()),
        }
    }

    /// The window `label` closed or reloaded: its upload stops, and the file
    /// being written is removed in the background.
    pub fn forget(&self, label: &str) {
        let Some(open) = self.open_map().remove(label) else { return };
        tauri::async_runtime::spawn(async move {
            let _ = close(open.writer).await;
        });
    }
}

const NO_UPLOAD: &str = "The upload is no longer open.";

/// How long Stop waits for a command still holding the upload (a chunk on a
/// stalled connection) before leaving it to go on its own.
const CLOSE_LOCK_TIMEOUT: Duration = Duration::from_secs(5);

/// End an upload taken out of the table; the file being written, if any, is
/// removed (`finish` stops it first).
async fn close(writer: Arc<tokio::sync::Mutex<Writer>>) -> Result<(), String> {
    match Arc::try_unwrap(writer) {
        Ok(writer) => writer.into_inner().finish().await.map_err(upload_error),
        // A command still holds it: stop what it writes; it goes when the last one lets go.
        // If it does not let go in time (a stalled connection), Stop answers
        // now and a task in the background waits for it (with no limit: the
        // command's requests to the host have their own) and then removes
        // the temporary file — not left to `Drop`, which may never run.
        Err(shared) => {
            match tokio::time::timeout(CLOSE_LOCK_TIMEOUT, shared.lock()).await {
                Ok(mut writer) => writer.abort_file().await,
                Err(_) => {
                    let later = Arc::clone(&shared);
                    tauri::async_runtime::spawn(async move {
                        later.lock().await.abort_file().await;
                    });
                }
            }
            Ok(())
        }
    }
}

/// One line for the page, with no name or path in it (契約11): the
/// refusals' own words, else one fixed text for each kind of failure — what
/// the server or the transport said is never shown.
pub fn upload_error(e: FsError) -> String {
    use std::io::ErrorKind as K;
    const CONNECTION: &str = "The connection to the host was lost.";
    const SPACE: &str = "There is not enough space on the host.";
    const NOT_FOUND: &str = "A folder or file on the host is missing.";
    const OTHER: &str = "The host could not write the items.";
    match e {
        FsError::PermissionDenied(message) => message,
        FsError::FileTooLarge(_) => SPACE.to_string(),
        FsError::NotFound(_) => NOT_FOUND.to_string(),
        FsError::Io(io) => match io.kind() {
            K::TimedOut
            | K::ConnectionRefused
            | K::ConnectionReset
            | K::ConnectionAborted
            | K::NotConnected
            | K::BrokenPipe
            | K::UnexpectedEof
            | K::HostUnreachable
            | K::NetworkUnreachable
            | K::NetworkDown => CONNECTION.to_string(),
            K::StorageFull | K::QuotaExceeded | K::FileTooLarge => SPACE.to_string(),
            K::NotFound => NOT_FOUND.to_string(),
            _ => OTHER.to_string(),
        },
        FsError::InvalidUtf8 | FsError::UnsupportedScheme(_) | FsError::Unsupported(_) | FsError::NotAFile(_) => OTHER.to_string(),
    }
}

/// The calling window's root as it holds it (`None` while the history picker is up).
async fn window_root_uri(state: &AppState, label: &str) -> Option<String> {
    let wm = state.window_manager.lock().await;
    wm.get(label)
        .and_then(|w| w.root_uri.as_ref().map(|u| u.raw.clone()).or_else(|| w.initial_args.root.clone()))
}

#[cfg(feature = "provider-ssh")]
fn shared_ssh(state: &AppState) -> Result<Arc<crate::fs::ssh::SshProvider>, String> {
    state.fs_registry.ssh().ok_or_else(|| "SSH is not available.".to_string())
}

/// Which of `items` already have a name in `dest_dir` (nested ones too).
/// Nothing is written.
#[tauri::command]
pub async fn explorer_upload_conflicts(
    root: String,
    dest_dir: String,
    items: Vec<UploadItem>,
    window: Window,
    state: State<'_, AppState>,
) -> Result<Vec<Conflict>, String> {
    let window_root = window_root_uri(&state, window.label()).await;
    let dest = upload_destination(&root, window_root.as_deref(), &dest_dir)?;
    #[cfg(feature = "provider-ssh")]
    {
        let ssh = shared_ssh(&state)?;
        ssh.upload_conflicts(&dest.authority, &dest.root_path, &dest.dest_path, &items).await.map_err(upload_error)
    }
    #[cfg(not(feature = "provider-ssh"))]
    {
        let _ = (dest, items);
        Err("SSH is not available in this build.".to_string())
    }
}

/// Open an upload of `total_bytes` in all into `dest_dir`; answers its id.
/// A window has one open at a time.
#[tauri::command]
pub async fn explorer_upload_begin(
    root: String,
    dest_dir: String,
    resolution: Resolution,
    total_bytes: u64,
    window: Window,
    state: State<'_, AppState>,
    uploads: State<'_, ExplorerUploads>,
) -> Result<u64, String> {
    let label = window.label().to_string();
    let window_root = window_root_uri(&state, &label).await;
    let dest = upload_destination(&root, window_root.as_deref(), &dest_dir)?;
    if uploads.open_map().contains_key(&label) {
        return Err("An upload is already running in this window.".to_string());
    }
    #[cfg(feature = "provider-ssh")]
    {
        let ssh = shared_ssh(&state)?;
        let writer = ssh
            .upload_begin(&dest.authority, &dest.root_path, &dest.dest_path, resolution, total_bytes)
            .await
            .map_err(upload_error)?;
        let id = uploads.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let writer = Arc::new(tokio::sync::Mutex::new(writer));
        // Another begin of this window may have finished meanwhile: the first one keeps the window.
        if let std::collections::hash_map::Entry::Vacant(slot) = uploads.open_map().entry(label) {
            slot.insert(Open { id, writer });
            return Ok(id);
        }
        let _ = close(writer).await;
        Err("An upload is already running in this window.".to_string())
    }
    #[cfg(not(feature = "provider-ssh"))]
    {
        let _ = (dest, resolution, total_bytes, &uploads.next_id, Ordering::Relaxed);
        Err("SSH is not available in this build.".to_string())
    }
}

/// Make the folder `rel_path`; answers where it was made (`dir 2` when kept
/// apart from one already there).
#[tauri::command]
pub async fn explorer_upload_make_dir(
    upload_id: u64,
    rel_path: String,
    window: Window,
    uploads: State<'_, ExplorerUploads>,
) -> Result<String, String> {
    let writer = uploads.writer(window.label(), upload_id)?;
    let mut writer = writer.lock().await;
    writer.make_dir(&rel_path).await.map_err(upload_error)
}

/// Start writing the file `rel_path`.
#[tauri::command]
pub async fn explorer_upload_file_start(
    upload_id: u64,
    rel_path: String,
    window: Window,
    uploads: State<'_, ExplorerUploads>,
) -> Result<(), String> {
    let writer = uploads.writer(window.label(), upload_id)?;
    let mut writer = writer.lock().await;
    writer.start_file(&rel_path).await.map_err(upload_error)
}

/// The next part of the file being written: the raw body, the upload's id in
/// the `vellis-upload-id` header.
#[tauri::command]
pub async fn explorer_upload_chunk(
    request: Request<'_>,
    window: Window,
    uploads: State<'_, ExplorerUploads>,
) -> Result<(), String> {
    let id = request
        .headers()
        .get(UPLOAD_ID_HEADER)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<u64>().ok())
        .ok_or_else(|| NO_UPLOAD.to_string())?;
    let InvokeBody::Raw(body) = request.body() else {
        return Err("Not a chunk of a file.".to_string());
    };
    let writer = uploads.writer(window.label(), id)?;
    let mut writer = writer.lock().await;
    writer.write_chunk(body).await.map_err(upload_error)
}

/// Finish the file being written; answers where it went (`name 2.png` when
/// kept apart from one already there).
#[tauri::command]
pub async fn explorer_upload_file_end(
    upload_id: u64,
    window: Window,
    uploads: State<'_, ExplorerUploads>,
) -> Result<String, String> {
    let writer = uploads.writer(window.label(), upload_id)?;
    let mut writer = writer.lock().await;
    writer.finish_file().await.map_err(upload_error)
}

/// Stop: the file being written is removed (what was finished stays) and the
/// upload ends.
#[tauri::command]
pub async fn explorer_upload_abort(
    upload_id: u64,
    window: Window,
    uploads: State<'_, ExplorerUploads>,
) -> Result<(), String> {
    let writer = uploads.take(window.label(), upload_id)?;
    close(writer).await
}

/// The end of the upload.
#[tauri::command]
pub async fn explorer_upload_finish(
    upload_id: u64,
    window: Window,
    uploads: State<'_, ExplorerUploads>,
) -> Result<(), String> {
    let writer = uploads.take(window.label(), upload_id)?;
    close(writer).await
}
