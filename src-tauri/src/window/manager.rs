//! Window Manager — tracks window state including the open DocumentSessions,
//! root URI, and initial arguments for each window.

use std::collections::HashMap;

use crate::fs::uri::Uri;
use crate::session::document::DocumentSession;
use crate::window::for_root::WindowRoot;
use crate::watch::dir_watch::DirWatchSet;
use crate::watch::hub::WatchSubscription;
/// Per-window state held by the manager.
pub struct WindowState<R: tauri::Runtime = tauri::Wry> {
    /// The documents the window's tabs have open, keyed by `uri.raw`
    /// (requirements.md #92 AC-92-19): one session — one watch subscription,
    /// owned via RAII — per URI, however many tabs show it. The frontend
    /// hands over the set its tabs hold (`retain_documents`); a URI that
    /// leaves the set is dropped, and with it its watch.
    pub sessions: HashMap<String, DocumentSession<R>>,
    /// The root URI for the explorer.
    pub root_uri: Option<Uri>,
    /// RAII handle for the directory watch on `root_uri` (issue #18).
    /// `Drop` decrements the refcount in `DocumentCoordinator` so a window
    /// closing or switching root automatically tears down its directory
    /// watch. `None` while the window has not yet resolved a root.
    pub root_watch: Option<WatchSubscription<R>>,
    /// Directory watches for the subdirectories this window currently has
    /// expanded in its tree (requirements.md #18). Same RAII story as
    /// `root_watch`: dropping the `WindowState` (window closed) releases
    /// every one of them.
    pub dir_watches: DirWatchSet<R>,
    /// Initial arguments passed when the window was created.
    pub initial_args: WindowArgs,
    /// Req 103 contract 2 no 6: the user selected `root_uri` (`set_root`, a
    /// confirmed `vellis -r`). A window that shows the history picker has the
    /// launch folder in `root_uri` behind the picker; until this is set it is
    /// not the window of any root (`WindowManager::window_roots`).
    root_selected: bool,
    /// Req 103 contract 2 no 6: the window's page has not opened its root
    /// (`init_window` failed and the picker shows the note). Until it is
    /// cleared the window is not the window of any root.
    root_failed: bool,
}

impl<R: tauri::Runtime> WindowState<R> {
    /// The user selected the window's root: the current `root_uri` is it.
    ///
    /// requirements.md #129 契約1 の 4: a window bound to a machine is an
    /// ordinary window from now on; nothing brings the binding back.
    pub fn mark_root_selected(&mut self) {
        self.root_selected = true;
        self.initial_args.dashboard_machine = None;
    }

    /// The window's page started over: nothing is selected yet.
    pub fn clear_root_selected(&mut self) {
        self.root_selected = false;
    }

    /// The window's page has not opened its root (yet).
    pub fn mark_root_failed(&mut self) {
        self.root_failed = true;
    }

    /// The window opened its root, or the user selected one.
    pub fn clear_root_failed(&mut self) {
        self.root_failed = false;
    }
}

/// The machine a Dashboard window is bound to (requirements.md #129 契約1):
/// the window was opened by New Window on a remote machine of the Agents
/// window, and its Select Folder… picks a folder on that machine. JSON:
/// `{ "host": "...", "home": "..." | null }`.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct DashboardMachine {
    /// The machine as written in the Agents list (`[user@]host[:port]`).
    pub host: String,
    /// Its home when it is known (absolute, no control characters, at most
    /// 4096 bytes), else `None` (the home read over the connection is used).
    pub home: Option<String>,
}

/// Arguments used to initialise a window.
#[derive(Clone, Debug, Default)]
pub struct WindowArgs {
    /// Initial file path to open (if any).
    pub initial_path: Option<String>,
    /// Root directory URI string.
    pub root: Option<String>,
    /// Open the marks sidebar on startup (`vellis --marks`,
    /// `docs/ai-collab.md` §9.1).
    pub show_marks: bool,
    /// Open the marks sidebar with the drift filter active
    /// (`vellis --changed`, `docs/ai-collab.md` §9.1).  Implies
    /// `show_marks = true`.
    pub show_changed: bool,
    /// Directory URIs the source window had expanded when it was duplicated
    /// (requirements.md #34).  Empty for every other route — a window that
    /// was not duplicated starts with a collapsed tree, and `Default` never
    /// invents an expansion.  Travels verbatim: the dedupe and the
    /// first-seen ordering are the frontend's job (`planDuplicateWindow`).
    pub expanded_dirs: Vec<String>,
    /// The URL of the Web tab the window opens first (requirements.md #93
    /// 契約9 の 3 — Move Tab to New Window on a Web tab).  `None` for every
    /// other route; `Default` never invents one.  Travels verbatim.
    pub web_url: Option<String>,
    /// The machine the window's Dashboard is bound to (requirements.md #129
    /// 契約1).  Only New Window on a remote machine of the Agents window sets
    /// it; the window still shows the Dashboard (`needs_root_selection`).
    pub dashboard_machine: Option<DashboardMachine>,
}

impl WindowArgs {
    /// `true` when the window was created without a path or root argument —
    /// the frontend shows the history picker screen instead of a folder
    /// (requirements.md #4).  `false` means "open the given target as
    /// before" (`initial_path` and/or `root`).
    ///
    /// Sidebar flags (`--marks` / `--changed`) are not path arguments, so
    /// `vellis --marks` is still an argument-less launch.
    pub fn needs_root_selection(&self) -> bool {
        self.initial_path.is_none() && self.root.is_none()
    }

    /// Resolve `<uri>` (from `vellis <uri>` or the IPC `OpenPath` request)
    /// into the arguments for the window that will show it.
    ///
    /// - directory URI → `root = Some(uri)`, no initial document.
    /// - file URI      → `initial_path = Some(uri)`, `root = None`; the root
    ///   is derived from the parent directory by `init_window`, which is
    ///   also what records the folder in the history (requirements.md #3 —
    ///   a file URI never enters the history itself).
    ///
    /// This is the single seam both launch paths share, so the first
    /// invocation (`build_initial_args` in `main.rs`) and every later one
    /// (`ipc::handler::handle_open_path`) classify a target identically
    /// (issue #20).  Sidebar flags are left `false`; callers overlay them.
    pub fn for_open_target(uri: &str) -> WindowArgs {
        if uri_looks_like_dir(uri) {
            WindowArgs {
                root: Some(uri.to_string()),
                ..WindowArgs::default()
            }
        } else {
            WindowArgs {
                initial_path: Some(uri.to_string()),
                ..WindowArgs::default()
            }
        }
    }
}

/// True if `uri` points to (or appears to point to) a directory.
///
/// For `file://` URIs this stats the local filesystem with `Path::is_dir()`.
/// For non-local URIs (e.g. `ssh://`) — which would require opening a
/// connection to stat — fall back to a path-shape heuristic on the final
/// path segment (requirements.md #5):
///
/// - a trailing slash always means directory (`ssh://host/notes.md/`);
/// - otherwise an extension in the final segment means file — "extension"
///   in the sense of [`std::path::Path::extension`], i.e. a `.` that is
///   not the segment's first character (`notes.txt`, `.env.local` and
///   `release-2.0` are files; `repo` and `.bashrc` are directories);
/// - the scheme and authority are skipped, so a dotted host name
///   (`ssh://host.example.com/repo`) never reads as an extension.
///
/// This replaces the earlier `.md` / `.markdown` / `.mdx` whitelist, which
/// opened every other extension (`notes.txt`, `report.pdf`) as a root
/// directory.  The trade-off — a version-like final segment such as
/// `release-2.0` classifying as a file — was accepted on 2026-08-04.
///
/// Used to decide whether `<path>` in `vellis <path>` should be treated
/// as the new root or as an initial document. Both the first-launch path
/// (`build_initial_args` in `main.rs`) and the IPC `OpenPath` handler
/// (`ipc::handler::handle_open_path`) must use the same rule, otherwise
/// the second invocation against an already-running instance derives the
/// root one level higher than the first invocation does (issue #20).
/// They share it through [`WindowArgs::for_open_target`].
pub fn uri_looks_like_dir(uri: &str) -> bool {
    if let Some(local) = uri.strip_prefix("file://") {
        return std::path::Path::new(local).is_dir();
    }

    // Drop `scheme://` and the authority (`[user@]host[:port]`) so their
    // dots never count as an extension.
    let after_scheme = match uri.split_once("://") {
        Some((_, rest)) => rest,
        None => uri,
    };
    let path = match after_scheme.find('/') {
        Some(i) => &after_scheme[i..],
        // Authority only, no path at all — nothing file-shaped to point at.
        None => return true,
    };

    if path.ends_with('/') {
        return true;
    }

    let last_segment = path.rsplit('/').next().unwrap_or("");
    std::path::Path::new(last_segment).extension().is_none()
}

/// Central registry of all open windows and their state.
pub struct WindowManager<R: tauri::Runtime = tauri::Wry> {
    windows: HashMap<String, WindowState<R>>,
    /// The label of the most recently focused window.
    active_label: Option<String>,
    /// Monotonic counter for generating unique window labels.
    next_id: u64,
    /// Print window label → the label of the window that asked for it
    /// (要件#27 追補b 契約1・2). A print window is not a document window and
    /// has no entry in `windows`; its `vellis-asset:` requests are judged by
    /// what its owner has open.
    print_owners: HashMap<String, String>,
    /// The registered windows' labels, the one used last first
    /// (requirements.md #103 契約2 の 2): registering a window or making it
    /// the active one moves it to the front; unregistering takes it out.
    focus_order: Vec<String>,
}

impl<R: tauri::Runtime> WindowManager<R> {
    pub fn new() -> Self {
        Self {
            windows: HashMap::new(),
            active_label: None,
            next_id: 1,
            print_owners: HashMap::new(),
            focus_order: Vec::new(),
        }
    }

    /// Put `label` at the front of [`focus_order`](Self::focus_order), once.
    fn move_to_front(&mut self, label: &str) {
        self.focus_order.retain(|other| other != label);
        self.focus_order.insert(0, label.to_string());
    }

    /// Generate a unique window label.
    pub fn next_label(&mut self) -> String {
        let label = format!("vellis-{}", self.next_id);
        self.next_id += 1;
        label
    }

    /// Register a new window with its initial arguments.
    pub fn register_window(&mut self, label: String, args: WindowArgs) {
        self.windows.insert(
            label.clone(),
            WindowState {
                sessions: HashMap::new(),
                root_uri: None,
                root_watch: None,
                dir_watches: DirWatchSet::new(),
                initial_args: args,
                root_selected: false,
                root_failed: false,
            },
        );
        self.move_to_front(&label);
        self.active_label = Some(label);
    }

    /// Register a window that is about to be created, returning its label.
    ///
    /// The single registration seam shared by every "open another window"
    /// trigger: the `new_window` command (Explorer / Viewer links, with a
    /// path and root) and the File ▸ New Window menu item (no arguments at
    /// all — requirements.md #12).  A label is minted with [`next_label`],
    /// then `WindowArgs { initial_path: path, root, .. }` is registered so
    /// the new window's `init_window` finds them.
    ///
    /// `path` and `root` are registered **verbatim** — nothing is derived,
    /// invented or collapsed here.  Two None's therefore register exactly
    /// what an argument-less launch registers, which is what makes
    /// [`WindowArgs::needs_root_selection`] true and sends the new window to
    /// the history picker (requirements.md #4); one Some still opens that
    /// target as before (`init_window` derives the root of a path-only
    /// window from its parent).  Sidebar flags stay off: `--marks` /
    /// `--changed` belong to the launch that asked for them, not to windows
    /// opened later.
    ///
    /// Creating the actual window (`WebviewWindowBuilder`) is the caller's
    /// job — see `commands::window::create_window`, which also places it:
    /// 24px down and to the right of the front window, or centred when there
    /// is none (requirements.md #12 追補b). Nothing restores its geometry from
    /// an earlier launch: the window-state plugin restores only the first
    /// window of a launch (`main`), since a label minted here says nothing
    /// about where a window with that label sat last time.
    ///
    /// [`next_label`]: Self::next_label
    pub fn register_new_window(&mut self, path: Option<String>, root: Option<String>) -> String {
        // No expansion to carry: only the duplicate route has one
        // (requirements.md #34), and every other trigger opens a fresh tree.
        self.register_new_window_with_dirs(path, root, Vec::new())
    }

    /// Register a new window that also inherits an expanded tree — the
    /// duplicate route (File ▸ Duplicate Window and the tree's context menu,
    /// requirements.md #34).
    ///
    /// Same seam as [`register_new_window`], with the third of the
    /// "same contents" triple: `{root, path, expanded_dirs}`.  All three are
    /// registered **verbatim** — no dedupe, no trailing-slash normalisation,
    /// no "is it under the root" filter.  That shaping belongs to the window
    /// being duplicated, which is the only side that knows what its tree
    /// looked like, and it happens there (`planDuplicateWindow` in
    /// `src/lib/duplicate-window.ts`).
    ///
    /// An empty `expanded_dirs` with two `None`s registers exactly what an
    /// argument-less launch registers, so duplicating a window that never
    /// picked a root opens another history picker (requirements.md #4) —
    /// the "New Window 相当" contract for that case.
    ///
    /// [`register_new_window`]: Self::register_new_window
    pub fn register_new_window_with_dirs(
        &mut self,
        path: Option<String>,
        root: Option<String>,
        expanded_dirs: Vec<String>,
    ) -> String {
        let label = self.next_label();
        self.register_window(
            label.clone(),
            WindowArgs {
                initial_path: path,
                root,
                show_marks: false,
                show_changed: false,
                expanded_dirs,
                web_url: None,
                dashboard_machine: None,
            },
        );
        label
    }

    /// Move Tab to New Window(Web のタブ・requirements.md #93 契約9 の 3): root だけの窓に、
    /// `web_url` の Web のタブを 1 つ。path なし・展開なし。root と URL は**そのまま**登録する
    /// (クエリ・fragment も。https かどうかの検査はページの側の `web_tab_create` が行う)。
    pub fn register_new_window_for_web(&mut self, root: Option<String>, web_url: String) -> String {
        let label = self.next_label();
        self.register_window(
            label.clone(),
            WindowArgs {
                initial_path: None,
                root,
                show_marks: false,
                show_changed: false,
                expanded_dirs: Vec::new(),
                web_url: Some(web_url),
                dashboard_machine: None,
            },
        );
        label
    }

    /// New Window on a remote machine of the Agents window (requirements.md
    /// #129 契約1 の 1): a new label, no path, no root, bound to `machine`.
    /// Otherwise the same as `register_new_window(None, None)`.
    pub fn register_new_window_on_machine(&mut self, machine: DashboardMachine) -> String {
        let label = self.next_label();
        self.register_window(label.clone(), WindowArgs { dashboard_machine: Some(machine), ..WindowArgs::default() });
        label
    }

    /// The machine the window `label` is bound to now (requirements.md #129
    /// 契約1): `None` for a window that was not bound, has opened a root
    /// since, or is not registered.
    pub fn dashboard_machine(&self, label: &str) -> Option<DashboardMachine> {
        self.windows
            .get(label)
            .and_then(|state| state.initial_args.dashboard_machine.clone())
    }

    /// Unregister a window, dropping its DocumentSessions (which triggers RAII unsubscribe).
    pub fn unregister_window(&mut self, label: &str) {
        self.windows.remove(label);
        self.focus_order.retain(|other| other != label);
        if self.active_label.as_deref() == Some(label) {
            // Pick another window as active, or None.
            self.active_label = self.windows.keys().next().cloned();
        }
    }

    /// Get a reference to the state for a window.
    pub fn get(&self, label: &str) -> Option<&WindowState<R>> {
        self.windows.get(label)
    }

    /// Get a mutable reference to the state for a window.
    pub fn get_mut(&mut self, label: &str) -> Option<&mut WindowState<R>> {
        self.windows.get_mut(label)
    }

    /// Put the opened `session` into the document set of the window `label` and
    /// hand back the session it held for the same URI, if any
    /// (requirements.md #71 契約1・#92 AC-92-19).
    ///
    /// Callers open the new session first and call this only once it opened,
    /// so a failed open never touches the window's sessions — their watch
    /// subscriptions, and with them the change tracking, stay. The returned
    /// session is the caller's to drop (after releasing the manager lock):
    /// dropping it releases its watch (RAII). Opening the same document again
    /// therefore briefly holds two subscriptions and settles back to one.
    ///
    /// - `None` when the window held no session for that URI.
    /// - When `label` is not registered (the window closed while the document
    ///   was opening), `session` itself is handed back: nothing keeps it, and
    ///   the caller's drop releases its watch like any replaced session.
    pub fn insert_session(
        &mut self,
        label: &str,
        session: DocumentSession<R>,
    ) -> Option<DocumentSession<R>> {
        match self.windows.get_mut(label) {
            Some(state) => state.sessions.insert(session.uri.raw.clone(), session),
            None => Some(session),
        }
    }

    /// Keep only the sessions of the window `label` whose URI is in `uris`
    /// and hand back the others (requirements.md #92 AC-92-19) — the tabs
    /// that showed them have closed. The caller drops them after releasing the
    /// manager lock, which releases their watches (RAII).
    ///
    /// Only removes: a URI in `uris` the window holds no session for opens
    /// nothing. An unknown `label` hands back nothing.
    pub fn retain_documents(&mut self, label: &str, uris: &[String]) -> Vec<DocumentSession<R>> {
        let Some(state) = self.windows.get_mut(label) else {
            return Vec::new();
        };
        let gone: Vec<String> = state
            .sessions
            .keys()
            .filter(|uri| !uris.contains(uri))
            .cloned()
            .collect();
        gone.iter()
            .filter_map(|uri| state.sessions.remove(uri))
            .collect()
    }

    /// The URIs (`uri.raw`) the window `label` holds a session for, sorted.
    /// Empty for an unknown `label`.
    pub fn document_uris(&self, label: &str) -> Vec<String> {
        let mut uris: Vec<String> = self
            .windows
            .get(label)
            .map(|state| state.sessions.keys().cloned().collect())
            .unwrap_or_default();
        uris.sort();
        uris
    }

    /// Whether the window `label` holds a session for `uri` (`uri.raw`).
    pub fn has_document(&self, label: &str, uri: &str) -> bool {
        self.windows
            .get(label)
            .is_some_and(|state| state.sessions.contains_key(uri))
    }

    /// Set the active (most recently focused) window.
    pub fn set_active(&mut self, label: &str) {
        if self.windows.contains_key(label) {
            self.active_label = Some(label.to_string());
            self.move_to_front(label);
        }
    }

    /// The registered windows' labels in the order they were used in, the one
    /// used last first (requirements.md #103 契約2 の 2). `set_active` is
    /// called when a window gains the focus (`WindowEvent::Focused` in
    /// `lib.rs`), and a window just registered counts as used.
    pub fn focus_order(&self) -> Vec<String> {
        self.focus_order.clone()
    }

    /// Every registered window's root now: `root_uri` once `init_window` or
    /// `set_root` settled one, else the root it was opened with, else `None`
    /// (requirements.md #103 契約2 の 3). A window that shows the history
    /// picker has `None` until the user selects a root, and so has a window
    /// whose page could not open its root (契約2 の 6). In no particular
    /// order.
    pub fn window_roots(&self) -> Vec<WindowRoot> {
        self.windows
            .iter()
            .map(|(label, state)| {
                let picking = state.initial_args.needs_root_selection() && !state.root_selected;
                let root = if picking || state.root_failed {
                    None
                } else {
                    state.root_uri.as_ref().map(|uri| uri.raw.clone()).or_else(|| state.initial_args.root.clone())
                };
                WindowRoot { label: label.clone(), root }
            })
            .collect()
    }

    /// Return the label of the currently active window.
    pub fn active_label(&self) -> Option<&str> {
        self.active_label.as_deref()
    }

    /// Return the number of tracked windows.
    pub fn window_count(&self) -> usize {
        self.windows.len()
    }

    /// Record `owner_label` as the window that asked for the print window
    /// `print_label` (要件#27 追補b 契約2). `print::open_print_window` calls
    /// this before the print window starts loading, so the images of the
    /// document it prints are served from the hosts its owner has open.
    ///
    /// The print window is **not** registered as a window: `window_count`,
    /// `get` and the active window are unchanged, so the exit decision after
    /// a destroy (要件#12 追補a) still counts print windows on their own.
    pub fn set_print_owner(&mut self, print_label: String, owner_label: String) {
        self.print_owners.insert(print_label, owner_label);
    }

    /// Forget the owner of the print window `print_label` — it has closed
    /// (`WindowEvent::Destroyed` in `lib.rs`, 要件#27 追補b 契約2).
    pub fn remove_print_owner(&mut self, print_label: &str) {
        self.print_owners.remove(print_label);
    }

    /// The label of the window that asked for the print window
    /// `print_label`, or `None` when none is recorded (要件#27 追補b).
    pub fn print_owner(&self, print_label: &str) -> Option<&str> {
        self.print_owners.get(print_label).map(String::as_str)
    }

    /// Iterate over `(label, &WindowState)` pairs for all registered windows.
    /// Used by the E2E test harness (issue #22) to verify backend state
    /// from the original window when WebDriver's `getWindowHandles` is
    /// brittle for runtime-created windows.
    pub fn iter(&self) -> impl Iterator<Item = (&String, &WindowState<R>)> {
        self.windows.iter()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::MockRuntime;

    #[test]
    fn register_and_unregister() {
        let mut wm: WindowManager<MockRuntime> = WindowManager::new();
        let label = wm.next_label();
        assert_eq!(label, "vellis-1");

        wm.register_window(label.clone(), WindowArgs::default());
        assert_eq!(wm.window_count(), 1);
        assert_eq!(wm.active_label(), Some("vellis-1"));

        wm.unregister_window(&label);
        assert_eq!(wm.window_count(), 0);
        assert_eq!(wm.active_label(), None);
    }

    #[test]
    fn next_label_increments() {
        let mut wm: WindowManager<MockRuntime> = WindowManager::new();
        assert_eq!(wm.next_label(), "vellis-1");
        assert_eq!(wm.next_label(), "vellis-2");
        assert_eq!(wm.next_label(), "vellis-3");
    }

    #[test]
    fn active_window_falls_back_on_unregister() {
        let mut wm: WindowManager<MockRuntime> = WindowManager::new();
        wm.register_window("win-a".into(), WindowArgs::default());
        wm.register_window("win-b".into(), WindowArgs::default());
        // active is "win-b" (last registered)
        assert_eq!(wm.active_label(), Some("win-b"));

        wm.unregister_window("win-b");
        // Should fall back to "win-a"
        assert!(wm.active_label().is_some());
        assert_eq!(wm.window_count(), 1);
    }

    #[test]
    fn set_active_only_works_for_known_windows() {
        let mut wm: WindowManager<MockRuntime> = WindowManager::new();
        wm.register_window("win-a".into(), WindowArgs::default());
        wm.register_window("win-b".into(), WindowArgs::default());

        wm.set_active("win-a");
        assert_eq!(wm.active_label(), Some("win-a"));

        // Unknown label is ignored
        wm.set_active("win-unknown");
        assert_eq!(wm.active_label(), Some("win-a"));
    }

    #[test]
    fn get_initial_args() {
        let mut wm: WindowManager<MockRuntime> = WindowManager::new();
        wm.register_window(
            "win-1".into(),
            WindowArgs {
                initial_path: Some("/tmp/doc.md".into()),
                root: Some("/tmp".into()),
                show_marks: false,
                show_changed: false,
                // requirements.md #34 のフィールド追加に伴うリテラル追記のみ
                // (アサーション不変=要件側判断 2026-08-29)。
                expanded_dirs: vec![],
                // requirements.md #93 契約9 の 3 の欄の追加に伴う追記のみ(アサーション不変)。
                web_url: None,
                // requirements.md #129 契約1 の欄の追加に伴う追記のみ(アサーション不変)。
                dashboard_machine: None,
            },
        );
        let state = wm.get("win-1").unwrap();
        assert_eq!(
            state.initial_args.initial_path.as_deref(),
            Some("/tmp/doc.md")
        );
        assert_eq!(state.initial_args.root.as_deref(), Some("/tmp"));
    }

    #[test]
    fn uri_looks_like_dir_for_existing_local_dir() {
        let tmp = tempfile::TempDir::new().unwrap();
        let uri = format!("file://{}", tmp.path().display());
        assert!(uri_looks_like_dir(&uri));
    }

    #[test]
    fn uri_looks_like_dir_for_existing_local_file() {
        let tmp = tempfile::TempDir::new().unwrap();
        let file = tmp.path().join("readme.md");
        std::fs::write(&file, "# hi").unwrap();
        let uri = format!("file://{}", file.display());
        assert!(!uri_looks_like_dir(&uri));
    }

    #[test]
    fn uri_looks_like_dir_for_remote_markdown_path_is_file() {
        // ssh:// can't be stat'd from this side; markdown extension wins.
        assert!(!uri_looks_like_dir("ssh://host/path/to/notes.md"));
        assert!(!uri_looks_like_dir("ssh://host/A.MARKDOWN"));
        assert!(!uri_looks_like_dir("ssh://host/a/b.mdx"));
    }

    #[test]
    fn uri_looks_like_dir_for_remote_non_markdown_path_is_dir() {
        assert!(uri_looks_like_dir("ssh://host/path/to/notes/"));
        assert!(uri_looks_like_dir("ssh://host/repo"));
    }
}
