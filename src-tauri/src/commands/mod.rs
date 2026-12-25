pub mod agent_end;
pub mod agent_panel;
pub mod agent_root;
pub mod agent_windows;
pub mod agents;
pub mod annotation;
pub mod app;
pub mod asset;
pub mod asset_load;
pub mod bookmarks;
pub mod branches;
pub mod build_info;
pub mod dashboard;
pub mod dir_watch;
pub mod document;
pub mod explorer_upload;
pub mod gate;
pub mod history;
pub mod list;
pub mod print;
pub mod recent_files;
pub mod remote_folders;
pub mod root;
pub mod search;
pub mod shortcuts;
pub mod terminal;
pub mod terminal_clipboard;
pub mod terminal_drop;
pub mod terminal_remote_drop;
pub mod terminal_ssh;
#[cfg(feature = "webdriver")]
pub mod test_helpers;
pub mod theme;
pub mod tmux;
pub mod usage;
pub mod video;
pub mod wav_waveform;
pub mod waveform;
pub mod window;

use std::sync::{Arc, Mutex as StdMutex};

use tokio::sync::Mutex;

use crate::annotation::AnnotationStore;
use crate::fs::registry::FileProviderRegistry;
use crate::watch::hub::DocumentCoordinator;
use crate::window::manager::WindowManager;

/// Shared application state managed by Tauri.
#[derive(Clone)]
pub struct AppState {
    pub fs_registry: Arc<FileProviderRegistry>,
    pub coordinator: Arc<DocumentCoordinator<tauri::Wry>>,
    pub window_manager: Arc<Mutex<WindowManager<tauri::Wry>>>,
    /// Per-root `AnnotationStore` cache.  Lazily populated by
    /// annotation Tauri commands; canonical absolute root path is the
    /// key (`docs/ai-collab.md` Phase 4.1).
    pub annotation_stores:
        Arc<StdMutex<std::collections::HashMap<std::path::PathBuf, Arc<AnnotationStore>>>>,
}
