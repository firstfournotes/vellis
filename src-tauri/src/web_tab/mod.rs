//! Web tabs (requirements.md #93): a GitHub / GitLab page in a Main Area tab,
//! as a child WKWebView laid over the tab's rectangle (契約1).
//!
//! This module is the only place that calls `Window::add_child` (契約13 の 3).
//! Child webviews are labelled `web-<n>` (契約11 の 1): [`admit`] refuses every
//! call from them before any command runs. Each has a data store of its own
//! that writes nothing to disk; [`share`] keeps one login across them and
//! [`vault`] keeps it in the keychain (契約10・段階1b). Where a page may go is
//! [`policy`]'s table (契約4); the repository behind a root is [`repo`]
//! (契約3・6).

#[cfg(target_os = "macos")]
pub mod native;
pub mod policy;
pub mod repo;
pub mod share;
pub mod vault;

use std::collections::{BTreeSet, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Position, Rect, Runtime, Size, Url, WebviewUrl, Window};
use tauri_plugin_opener::OpenerExt;

use crate::fs::uri::{file_uri, Uri};
use policy::{classify, loggable, normalize_input, Decision};

/// Labels of child webviews (契約11 の 1). Never `main` / `vellis-*`.
pub const LABEL_PREFIX: &str = "web-";

pub fn is_web_tab_label(label: &str) -> bool {
    label.starts_with(LABEL_PREFIX)
}

/// The page a Web tab is made on before its login goes in (契約10 の 7・Issue
/// #922): "about:blank", with or without a `?…` / `#…` after it. It is not a
/// page of the tab — its state is not sent, and loading it is not judged.
pub fn is_placeholder_url(url: &str) -> bool {
    url.strip_prefix("about:blank").is_some_and(|rest| rest.is_empty() || rest.starts_with(['#', '?']))
}

/// 契約11 の 4(AC-93-16): the gate of every custom protocol Vellis registers
/// (`vellis-asset:`・the print scheme …). Tauri attaches a registered protocol
/// to child webviews too, so a page in a Web tab could otherwise read local
/// files through `vellis-asset://`. A request from a Web tab gets a bare 403 —
/// no body, no `Access-Control-Allow-Origin` (the outside origin cannot read
/// even the refusal). `None` for `main` / `vellis-*` / the print windows: they
/// are served as before.
pub fn protocol_gate(webview_label: &str) -> Option<tauri::http::Response<Vec<u8>>> {
    if !is_web_tab_label(webview_label) {
        return None;
    }
    let mut denied = tauri::http::Response::new(Vec::new());
    *denied.status_mut() = tauri::http::StatusCode::FORBIDDEN;
    Some(denied)
}

/// Why a Web tab does not open when wry's navigation decision could not be
/// wrapped (契約4 の 4): without it every frame inside a page would be judged
/// as the page itself and sent to the browser.
pub const FRAME_PROBE_UNAVAILABLE: &str =
    "Web tabs are not available in this build: Vellis cannot tell a page from the frames inside it.";

/// 契約4 の 4・AC-93-15: a Web tab opens only when the delegate was wrapped.
pub fn require_frame_probe(installed: bool) -> Result<(), String> {
    if installed {
        Ok(())
    } else {
        Err(FRAME_PROBE_UNAVAILABLE.to_string())
    }
}

/// Events to the owning window's page.
pub const STATE_EVENT: &str = "web_tab_state";
pub const OPEN_NEW_EVENT: &str = "web_tab_open_new";
pub const NOTICE_EVENT: &str = "web_tab_notice";
/// Issue #926: a mouse press inside a Web tab's page (the child webview takes
/// the click, so the page's HTML never sees it). Sent to the owning window's
/// page only; the payload is `{ "label": "web-<n>" }`.
pub const POINTER_DOWN_EVENT: &str = "web_tab_pointer_down";

/// AC-93-17(契約5 の 3・契約9 の 1・4): how often a tab in front reads its
/// WKWebView's URL / title / back / forward. A page that moves itself without
/// a load (history API pushState / replaceState, a fragment) fires no
/// page-load event, so the state is followed by reading it. Only a changed
/// state is sent; tabs behind are not read.
pub const STATE_POLL_MS: u64 = 500;

/// Issue #926: the Web tab a pressed child webview stands for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PressedTab {
    pub label: String,
    pub window: String,
}

/// Issue #926: the child webviews whose mouse presses are told to their page —
/// a view's address (as a number, never followed) → its Web tab. Only `web-*`
/// labels are kept, so a press in the app's own webview (`main` / `vellis-*`,
/// the same WKWebView class) finds nothing. The lock is held for the lookup
/// only, never while sending or while another lock is taken.
#[derive(Default)]
pub struct PointerWatch {
    views: Mutex<HashMap<usize, PressedTab>>,
}

impl PointerWatch {
    fn views(&self) -> std::sync::MutexGuard<'_, HashMap<usize, PressedTab>> {
        // Called from the native mouse hook: never panic on a poisoned lock.
        self.views.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// `view` is the Web tab `label` of `window`. Refused (`false`, nothing
    /// changes) unless `label` is a Web tab's. A reused address goes to the
    /// newest tab.
    pub fn watch(&self, view: usize, label: &str, window: &str) -> bool {
        if !is_web_tab_label(label) {
            return false;
        }
        self.views().insert(view, PressedTab { label: label.to_string(), window: window.to_string() });
        true
    }

    /// The tab `label` is closed.
    pub fn forget(&self, label: &str) {
        self.views().retain(|_, t| t.label != label);
    }

    /// The window is gone, or its page started again.
    pub fn forget_window(&self, window: &str) {
        self.views().retain(|_, t| t.window != window);
    }

    /// The Web tab `view` stands for; `None` when it is not watched.
    pub fn pressed(&self, view: usize) -> Option<PressedTab> {
        self.views().get(&view).cloned()
    }
}

#[derive(Clone, Serialize)]
struct PointerDownPayload {
    label: String,
}

/// Issue #926: the mouse went down inside `view`. When it is a watched Web
/// tab, tell the page of its window (only that one) and return `true`.
pub fn notify_pointer_down<R: Runtime>(app: &AppHandle<R>, watch: &PointerWatch, view: usize) -> bool {
    let Some(tab) = watch.pressed(view) else {
        return false;
    };
    let _ = app.emit_to(tab.window.as_str(), POINTER_DOWN_EVENT, PointerDownPayload { label: tab.label });
    true
}

/// Issue #958: the kind of a Command + key offered to a webview before the
/// menu (read from the key event's characters and modifier flags).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyEquivalentKind {
    /// Command + Z.
    Undo,
    /// Shift + Command + Z.
    Redo,
    /// Any other key (Command + S / C / V …): the menu first, as now.
    Other,
}

/// NSEventModifierFlags bits that make the shortcut (device-independent).
const MODIFIER_SHIFT: usize = 1 << 17;
const MODIFIER_CONTROL: usize = 1 << 18;
const MODIFIER_OPTION: usize = 1 << 19;
const MODIFIER_COMMAND: usize = 1 << 20;

/// Issue #958: the kind of a key from the event's characters ignoring
/// modifiers (UTF-8) and its modifier flags (the NSEventModifierFlags number).
/// Only Command / Shift / Option / Control count: Caps Lock, the numeric pad,
/// Help, Function and the device-dependent low 16 bits are ignored. Exactly
/// "z" / "Z" with Command and neither Option nor Control: Shift tells redo
/// from undo (not the case of the letter). Anything else is `Other`.
pub fn key_equivalent_kind(chars_ignoring_modifiers: &str, modifier_flags: usize) -> KeyEquivalentKind {
    let mut chars = chars_ignoring_modifiers.chars();
    let is_z = matches!((chars.next(), chars.next()), (Some('z' | 'Z'), None));
    let command = modifier_flags & MODIFIER_COMMAND != 0;
    let other_modifier = modifier_flags & (MODIFIER_OPTION | MODIFIER_CONTROL) != 0;
    if !is_z || !command || other_modifier {
        KeyEquivalentKind::Other
    } else if modifier_flags & MODIFIER_SHIFT != 0 {
        KeyEquivalentKind::Redo
    } else {
        KeyEquivalentKind::Undo
    }
}

/// Issue #958: which implementation a Command + key (offered to a webview
/// before the menu) goes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyEquivalentRoute {
    /// WKWebView's own (the parent of wry's class): the page gets the keydown
    /// first. Undo / redo of the app's own webview once the native Edit ▸
    /// Undo / Redo cannot run (the editor's own history takes over).
    PageFirst,
    /// wry's (NO for a child webview): the menu first. Every other case.
    MenuFirst,
}

/// Issue #958: the route of a Command + key of `kind` offered to `view` (a
/// WKWebView's address, a number never followed). A watched Web tab and any
/// key but undo / redo keep the menu first (without asking `native_can`). For
/// undo / redo of the app's own webview, `native_can` (whether the native
/// Edit ▸ Undo / Redo can run on that view) is asked once: yes → the menu
/// first (as now: the menu → WebKit → the page's history), no → the page first.
pub fn key_equivalent_route(
    watch: &PointerWatch,
    view: usize,
    kind: KeyEquivalentKind,
    native_can: impl FnOnce() -> bool,
) -> KeyEquivalentRoute {
    if watch.pressed(view).is_some() || kind == KeyEquivalentKind::Other || native_can() {
        KeyEquivalentRoute::MenuFirst
    } else {
        KeyEquivalentRoute::PageFirst
    }
}

/// Issue #958: wrap the webview class's Command + key handling (once per run)
/// through `webview`, so the app's own webview gets Command + Z / Shift +
/// Command + Z as a keydown before the menu once the native Edit ▸ Undo / Redo
/// cannot run, while every other key and a Web tab keep the menu first. Every
/// webview of the app is of that one class, so one wrap serves every window
/// made later.
#[cfg(target_os = "macos")]
pub fn ensure_key_routing<R: Runtime>(webview: &tauri::Webview<R>) {
    if native::key_equivalent::tried() || is_web_tab_label(webview.label()) {
        return;
    }
    let Some(tabs) = webview.app_handle().try_state::<WebTabs>() else {
        return;
    };
    let watch = tabs.pointers.clone();
    let webview = webview.clone();
    // Off the caller's thread, as in `send_state` (a page-load callback may run
    // inside wry's own calls; `with_webview` then goes through the event loop).
    std::thread::spawn(move || {
        let label = webview.label().to_string();
        let _ = webview.with_webview(move |pw| {
            let wk: *mut objc2::runtime::AnyObject = pw.inner().cast();
            // SAFETY: `with_webview` runs this on the main thread with the live WKWebView.
            let installed = unsafe {
                native::key_equivalent::install_from(wk, move |view, kind, can| key_equivalent_route(&watch, view, kind, can))
            };
            if !installed {
                tracing::warn!(
                    "web_tab: Command + Z of {} stays with the menu even when Edit ▸ Undo cannot run (Issue #958)",
                    label
                );
            }
        });
    });
}

/// The first seconds after a tab is made, the state is sent even when it did
/// not change: one sent before the page learnt the tab's label was dropped
/// there (as the three early reads did before).
const STATE_EARLY_RESEND: std::time::Duration = std::time::Duration::from_secs(6);

type Hosts = Arc<Mutex<BTreeSet<String>>>;

struct TabEntry {
    window: String,
    /// The root's remote host and the hosts typed into the URL field (契約4 の 1).
    extra_hosts: Hosts,
    /// Not the front tab (hidden, or made behind): it must not keep the
    /// window's keyboard focus, and its state is not polled.
    background: Arc<AtomicBool>,
    /// The state last sent to the page (AC-93-17: an unchanged state is not sent again).
    last_state: Arc<Mutex<Option<NativeState>>>,
}

/// A new tab asked for by a page (契約4 の 5): the tab the page will make for
/// `url` in `window` takes over these allowed hosts.
struct PendingInherit {
    window: String,
    url: String,
    hosts: BTreeSet<String>,
}

#[derive(Default)]
pub struct WebTabs {
    next: AtomicU64,
    tabs: Mutex<HashMap<String, TabEntry>>,
    pending: Mutex<Vec<PendingInherit>>,
    /// The login shared by every Web tab and kept in the keychain (契約10 の 1・5〜7).
    share: share::CookieShare,
    /// Issue #926: the child webviews whose presses go to their page (shared with the native hook).
    pointers: Arc<PointerWatch>,
}

impl WebTabs {
    fn mint(&self) -> String {
        format!("{LABEL_PREFIX}{}", self.next.fetch_add(1, Ordering::Relaxed) + 1)
    }

    fn owned_by(&self, label: &str, window: &str) -> Option<Hosts> {
        let tabs = self.tabs.lock().unwrap();
        tabs.get(label).filter(|e| e.window == window).map(|e| e.extra_hosts.clone())
    }

    /// Every Web tab there is, in every window.
    fn labels(&self) -> Vec<String> {
        self.tabs.lock().unwrap().keys().cloned().collect()
    }

    /// The app quits (契約10 の 6): write the login that is waiting to be written.
    pub fn flush_login(&self) {
        self.share.flush();
    }

    /// `Some(behind)` while the tab exists; `None` once it is closed or its window is gone.
    fn background_of(&self, label: &str) -> Option<bool> {
        self.tabs.lock().unwrap().get(label).map(|e| e.background.load(Ordering::Relaxed))
    }

    fn last_state_of(&self, label: &str) -> Option<Arc<Mutex<Option<NativeState>>>> {
        self.tabs.lock().unwrap().get(label).map(|e| e.last_state.clone())
    }

    fn take_inherited(&self, window: &str, url: &str) -> BTreeSet<String> {
        let mut pending = self.pending.lock().unwrap();
        match pending.iter().position(|p| p.window == window && p.url == url) {
            Some(i) => pending.remove(i).hosts,
            None => BTreeSet::new(),
        }
    }

    fn remember_inherit(&self, window: &str, url: &str, hosts: BTreeSet<String>) {
        let mut pending = self.pending.lock().unwrap();
        // A handful at most: a page that asks again and again does not grow it.
        if pending.len() >= 16 {
            pending.remove(0);
        }
        pending.push(PendingInherit { window: window.to_string(), url: url.to_string(), hosts });
    }

    /// The window `window` is gone: its Web tabs went with it (契約9 の 2).
    pub fn forget_window(&self, window: &str) {
        self.tabs.lock().unwrap().retain(|_, e| e.window != window);
        self.pending.lock().unwrap().retain(|p| p.window != window);
        self.pointers.forget_window(window);
    }
}

#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct TabRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl TabRect {
    fn bounds(self) -> Rect {
        Rect {
            position: Position::Logical(LogicalPosition::new(self.x, self.y)),
            size: Size::Logical(LogicalSize::new(self.width.max(1.0), self.height.max(1.0))),
        }
    }
}

/// What the strip shows (契約5).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeState {
    pub url: Option<String>,
    pub title: Option<String>,
    pub loading: bool,
    pub can_go_back: bool,
    pub can_go_forward: bool,
    pub progress: f64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatePayload {
    label: String,
    #[serde(flatten)]
    state: NativeState,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenNewPayload {
    label: String,
    url: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NoticePayload {
    label: String,
    kind: &'static str,
    host: String,
}

/// Hand `url` to the default browser (要件88 と同じ経路=opener).
fn open_in_browser<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        tracing::warn!("web_tab: open in browser failed for {}: {}", loggable(url), e);
    }
}

/// 契約4 の 7: tell the strip that a page went to the browser.
fn notice<R: Runtime>(app: &AppHandle<R>, window: &str, label: &str, kind: &'static str, url: &Url) {
    let payload = NoticePayload { label: label.to_string(), kind, host: url.host_str().unwrap_or("").to_string() };
    let _ = app.emit_to(window, NOTICE_EVENT, payload);
}

/// How [`send_state`] decides to send.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Resend {
    /// A load event / a button: always (the page may have missed the last one).
    Always,
    /// The poll (AC-93-17): only when the state changed since the last send.
    IfChanged,
}

/// Read the WKWebView's state and send it to the page. Off the main thread
/// (callbacks may run inside wry's own calls; `with_webview` then goes
/// through the event loop).
fn send_state<R: Runtime>(webview: tauri::Webview<R>, send: Resend) {
    std::thread::spawn(move || {
        let app = webview.app_handle().clone();
        let window = webview.window().label().to_string();
        let label = webview.label().to_string();
        let last = app.state::<WebTabs>().last_state_of(&label);
        let _ = webview.with_webview(move |pw| {
            #[cfg(target_os = "macos")]
            // SAFETY: `with_webview` runs this on the main thread with the live WKWebView.
            let state = unsafe { native::read_state(pw.inner().cast()) };
            #[cfg(not(target_os = "macos"))]
            let state = {
                let _ = pw;
                NativeState::default()
            };
            // Issue #922: the blank page the tab is made on is not the tab's URL
            // (it would reach the URL field and the restore record).
            if is_placeholder_url(state.url.as_deref().unwrap_or("")) {
                return;
            }
            if let Some(last) = last {
                let mut last = last.lock().unwrap();
                if send == Resend::IfChanged && last.as_ref() == Some(&state) {
                    return;
                }
                *last = Some(state.clone());
            }
            let _ = app.emit_to(window.as_str(), STATE_EVENT, StatePayload { label, state });
        });
    });
}

/// AC-93-17: follow the tab's state every [`STATE_POLL_MS`] while it is in
/// front, until the tab is closed or its window is gone. Tabs behind are
/// skipped (no reads while hidden), except in the first seconds.
fn follow_state<R: Runtime>(app: AppHandle<R>, label: String) {
    let started = std::time::Instant::now();
    loop {
        std::thread::sleep(std::time::Duration::from_millis(STATE_POLL_MS));
        let Some(behind) = app.state::<WebTabs>().background_of(&label) else {
            break;
        };
        let early = started.elapsed() < STATE_EARLY_RESEND;
        if behind && !early {
            continue;
        }
        let Some(webview) = app.get_webview(&label) else {
            break;
        };
        send_state(webview, if early { Resend::Always } else { Resend::IfChanged });
    }
}

/// The fixed find script (契約7 の 2・11 の 3). The query is passed as a JSON
/// string literal, never as code.
fn find_script(query: &str, backwards: bool) -> String {
    let q = serde_json::to_string(query).unwrap_or_else(|_| "\"\"".into());
    format!("(function(){{try{{window.find({q}, false, {backwards}, true, false, false, false);}}catch(e){{}}}})();")
}

/// The local folder behind a root URI (`file://` only: ssh roots are 段階2).
fn local_path_of(uri: &str) -> Option<PathBuf> {
    let uri = Uri::parse(uri).ok()?;
    (uri.scheme == "file").then_some(uri.path)
}

/// The host of the remote of the repository holding `root` (契約4 の 1).
fn remote_host_of(root: Option<&str>) -> Option<String> {
    let path = local_path_of(root?)?;
    let repo = repo::find_repository(&path)?;
    repo.remote?.url.host_str().map(str::to_ascii_lowercase)
}

/// Wrap wry's navigation decision (契約4 の 4) through the app's own webview of
/// `window`, once per run. `true` when it is wrapped.
#[cfg(target_os = "macos")]
fn ensure_frame_probe<R: Runtime>(app: &AppHandle<R>, window: &Window<R>) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    if let Some(main) = app.get_webview(window.label()) {
        let _ = main.with_webview(move |pw| {
            // SAFETY: on the main thread with the app's live WKWebView.
            let _ = tx.send(unsafe { native::frame_probe::install_from(pw.inner().cast()) });
        });
    }
    rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false)
}

/// Issue #926: put the new child webview on the watch, and wrap the webview
/// class's mouse press (once per run) so a press inside it is told to the page
/// of its window. On the main thread inside `with_webview`; the hook itself
/// only looks the view up and hands the sending to another thread.
#[cfg(target_os = "macos")]
fn watch_pointer<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, webview: &tauri::Webview<R>, label: &str, window: &str) {
    let app = app.clone();
    let watch = tabs.pointers.clone();
    let label = label.to_string();
    let window = window.to_string();
    let _ = webview.with_webview(move |pw| {
        let wk: *mut objc2::runtime::AnyObject = pw.inner().cast();
        let hook_watch = watch.clone();
        let on_press = move |view: usize| {
            if hook_watch.pressed(view).is_none() {
                return;
            }
            let app = app.clone();
            let watch = hook_watch.clone();
            std::thread::spawn(move || notify_pointer_down(&app, &watch, view));
        };
        // SAFETY: `with_webview` runs this on the main thread with the live WKWebView.
        if !unsafe { native::pointer_probe::install_from(wk, on_press) } {
            tracing::warn!("web_tab: the mouse press of {} cannot be followed (Issue #926)", label);
        }
        watch.watch(wk as usize, &label, &window);
    });
}

/// A Web tab on `url` over `rect` of the calling window (契約1). `root` = the
/// window's root (its remote's host is allowed, 契約4 の 1). `focus = false`
/// makes the tab behind (a restored tab that is not in front).
#[tauri::command]
pub fn web_tab_create<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    url: String,
    rect: TabRect,
    focus: Option<bool>,
    root: Option<String>,
) -> Result<WebTabCreated, String> {
    if is_web_tab_label(window.label()) {
        return Err("not from a Web tab".into());
    }
    let url = normalize_input(&url)?;
    // 契約4 の 4: frames inside a page must be told from the page itself
    // before the first child exists, or the tab does not open.
    #[cfg(target_os = "macos")]
    let installed = native::frame_probe::installed() || ensure_frame_probe(&app, &window);
    #[cfg(not(target_os = "macos"))]
    let installed = false;
    require_frame_probe(installed)?;

    let label = tabs.mint();
    let window_label = window.label().to_string();
    let mut hosts = tabs.take_inherited(&window_label, url.as_str());
    if let Some(host) = url.host_str() {
        // 契約4 の 1: a URL the user entered adds its host.
        hosts.insert(host.to_ascii_lowercase());
    }
    if let Some(host) = remote_host_of(root.as_deref()) {
        hosts.insert(host);
    }
    let extra_hosts: Hosts = Arc::new(Mutex::new(hosts));

    let nav_app = app.clone();
    let nav_hosts = extra_hosts.clone();
    let nav_window = window_label.clone();
    let nav_label = label.clone();
    let new_app = app.clone();
    let new_hosts = extra_hosts.clone();
    let new_window = window_label.clone();
    let new_label = label.clone();
    let dl_app = app.clone();
    let dl_window = window_label.clone();
    // A tab made behind does not take the keyboard focus; a page that focuses
    // itself while behind gives it back.
    let focus = focus.unwrap_or(true);
    let background = Arc::new(AtomicBool::new(!focus));
    let load_background = background.clone();

    // 契約10 の 1・7: a store that writes nothing to disk, made on a blank page;
    // `share::seed_and_load` puts the shared login into it, then loads `url`.
    let blank = Url::parse("about:blank").map_err(|e| e.to_string())?;
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(blank))
        .incognito(true)
        // The Web inspector only where devtools_menu is on (Issue #810).
        .devtools(crate::features::is_enabled(crate::features::DEVTOOLS_MENU))
        .focused(focus)
        // Drags reach the page (契約13 の 6).
        .disable_drag_drop_handler()
        .on_navigation(move |target| {
            #[cfg(target_os = "macos")]
            if native::frame_probe::in_subframe() {
                // 契約4 の 4: frames inside the page load freely.
                return true;
            }
            if is_placeholder_url(target.as_str()) {
                // Issue #922: the blank page the tab is made on (契約10 の 7) — nothing to judge.
                return true;
            }
            let hosts = nav_hosts.lock().unwrap().clone();
            match classify(target, &hosts) {
                Decision::InTab => true,
                Decision::Browser => {
                    tracing::debug!("web_tab: {} main frame to the browser: {}", nav_label, loggable(target));
                    open_in_browser(&nav_app, target);
                    notice(&nav_app, &nav_window, &nav_label, "browser", target);
                    false
                }
                Decision::Drop => {
                    tracing::debug!("web_tab: {} main frame dropped, scheme={}", nav_label, target.scheme());
                    false
                }
            }
        })
        .on_new_window(move |target, _features| {
            let hosts = new_hosts.lock().unwrap().clone();
            match classify(&target, &hosts) {
                Decision::InTab => {
                    // 契約4 の 5: a new Web tab next to this one, with this tab's hosts.
                    let tabs = new_app.state::<WebTabs>();
                    tabs.remember_inherit(&new_window, target.as_str(), hosts);
                    let _ = new_app.emit_to(
                        new_window.as_str(),
                        OPEN_NEW_EVENT,
                        OpenNewPayload { label: new_label.clone(), url: target.to_string() },
                    );
                }
                Decision::Browser => {
                    open_in_browser(&new_app, &target);
                    notice(&new_app, &new_window, &new_label, "browser", &target);
                }
                Decision::Drop => {
                    tracing::debug!("web_tab: {} new window dropped, scheme={}", new_label, target.scheme());
                }
            }
            NewWindowResponse::Deny
        })
        .on_download(move |webview, event| match event {
            DownloadEvent::Requested { url, .. } => {
                // 契約4 の 6: Vellis writes no file; the browser downloads it.
                open_in_browser(&dl_app, &url);
                notice(&dl_app, &dl_window, webview.label(), "download", &url);
                false
            }
            _ => true,
        })
        .on_page_load(move |webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) && load_background.load(Ordering::Relaxed) {
                give_back_focus(&webview);
            }
            send_state(webview, Resend::Always);
        })
        .on_document_title_changed(|webview, _title| send_state(webview, Resend::Always));

    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(rect.x, rect.y),
            LogicalSize::new(rect.width.max(1.0), rect.height.max(1.0)),
        )
        .map_err(|e| e.to_string())?;
    if !focus {
        give_back_focus(&webview);
    }
    tracing::debug!("web_tab: created {} in {}: {}", label, window_label, loggable(&url));
    tabs.tabs.lock().unwrap().insert(
        label.clone(),
        TabEntry { window: window_label.clone(), extra_hosts, background, last_state: Arc::new(Mutex::new(None)) },
    );
    // Issue #926: a press inside the page moves the focus to the tab's group.
    #[cfg(target_os = "macos")]
    watch_pointer(&app, &tabs, &webview, &label, &window_label);
    // 契約10 の 1・7: the shared login goes in before the page is asked for.
    share::seed_and_load(app.clone(), label.clone(), url.clone());
    // The page-load events do not come for a page that moves itself with the
    // history API (AC-93-17): follow the state by reading it.
    {
        let app = app.clone();
        let label = label.clone();
        std::thread::spawn(move || follow_state(app, label));
    }
    Ok(WebTabCreated { label, url: url.to_string() })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebTabCreated {
    pub label: String,
    pub url: String,
}

/// If the window's keyboard focus is in `webview` (a Web tab behind), hand it
/// back to the app's own webview.
fn give_back_focus<R: Runtime>(webview: &tauri::Webview<R>) {
    // Off the caller's thread, as in `send_state` (callbacks may run inside wry).
    #[cfg(target_os = "macos")]
    {
        let webview = webview.clone();
        std::thread::spawn(move || {
            let _ = webview.with_webview(move |pw| {
                // SAFETY: on the main thread with the live WKWebView.
                let _ = unsafe { native::give_back_focus(pw.inner().cast()) };
            });
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
}

fn child<R: Runtime>(app: &AppHandle<R>, tabs: &WebTabs, window: &Window<R>, label: &str) -> Result<tauri::Webview<R>, String> {
    tabs.owned_by(label, window.label()).ok_or_else(|| format!("no Web tab {label} in this window"))?;
    app.get_webview(label).ok_or_else(|| format!("Web tab {label} is gone"))
}

/// Follow the tab's rectangle (契約1 の 3).
#[tauri::command]
pub fn web_tab_set_bounds<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
    rect: TabRect,
) -> Result<(), String> {
    let webview = child(&app, &tabs, &window, &label)?;
    webview.set_bounds(rect.bounds()).map_err(|e| e.to_string())
}

/// Show or hide without reloading (契約8 の 1). `opacity` (0〜1, when given) is how opaque
/// the page is drawn: a tab in a group not focused is dimmed like the text of
/// the other tabs (Issue #1091). Set on the native view, so no script goes into
/// the page.
#[tauri::command]
pub fn web_tab_set_visible<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
    visible: bool,
    opacity: Option<f64>,
) -> Result<(), String> {
    let webview = child(&app, &tabs, &window, &label)?;
    if let Some(entry) = tabs.tabs.lock().unwrap().get(&label) {
        entry.background.store(!visible, Ordering::Relaxed);
    }
    #[cfg(target_os = "macos")]
    if let Some(opacity) = opacity {
        let alpha = if opacity.is_finite() { opacity.clamp(0.0, 1.0) } else { 1.0 };
        // A failure here only leaves the old dimming: showing or hiding still goes on.
        // SAFETY: on the main thread with the live WKWebView.
        let _ = webview
            .with_webview(move |pw| unsafe { native::set_alpha(pw.inner().cast(), alpha) });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = opacity;
    if visible {
        webview.show().map_err(|e| e.to_string())
    } else {
        webview.hide().map_err(|e| e.to_string())
    }
}

/// The URL field's Enter (契約4 の 3・5 の 3). Returns the normalised URL.
#[tauri::command]
pub fn web_tab_navigate<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
    input: String,
) -> Result<String, String> {
    let url = normalize_input(&input)?;
    let hosts = tabs.owned_by(&label, window.label()).ok_or_else(|| format!("no Web tab {label} in this window"))?;
    if let Some(host) = url.host_str() {
        hosts.lock().unwrap().insert(host.to_ascii_lowercase());
    }
    let webview = child(&app, &tabs, &window, &label)?;
    webview.navigate(url.clone()).map_err(|e| e.to_string())?;
    Ok(url.to_string())
}

/// back / forward / reload / stop (契約5 の 1・2).
#[tauri::command]
pub fn web_tab_go<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
    action: String,
) -> Result<(), String> {
    if !matches!(action.as_str(), "back" | "forward" | "reload" | "stop") {
        return Err(format!("unknown action {action}"));
    }
    let webview = child(&app, &tabs, &window, &label)?;
    #[cfg(target_os = "macos")]
    {
        let action = action.clone();
        webview
            // SAFETY: on the main thread with the live WKWebView.
            .with_webview(move |pw| unsafe { native::go(pw.inner().cast(), &action) })
            .map_err(|e| e.to_string())?;
    }
    send_state(webview, Resend::Always);
    Ok(())
}

/// Page zoom (契約7 の 1): the tab's own zoom (per tab, as document tabs), as a factor.
#[tauri::command]
pub fn web_tab_zoom<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
    factor: f64,
) -> Result<(), String> {
    let webview = child(&app, &tabs, &window, &label)?;
    webview.set_zoom(factor.clamp(0.25, 5.0)).map_err(|e| e.to_string())
}

/// Find in page (契約7 の 2): `window.find` (next / previous, wraps), no
/// match count.
#[tauri::command]
pub fn web_tab_find<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
    query: String,
    backwards: bool,
) -> Result<(), String> {
    let webview = child(&app, &tabs, &window, &label)?;
    webview.eval(find_script(&query, backwards)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn web_tab_focus<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
) -> Result<(), String> {
    child(&app, &tabs, &window, &label)?.set_focus().map_err(|e| e.to_string())
}

/// Close one Web tab (契約9 の 2): the webview is destroyed.
#[tauri::command]
pub fn web_tab_close<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
    label: String,
) -> Result<(), String> {
    let webview = child(&app, &tabs, &window, &label)?;
    tabs.tabs.lock().unwrap().remove(&label);
    tabs.pointers.forget(&label);
    // Out of sight at once; the webview is destroyed once its last cookie
    // changes are taken (契約10 の 6 — off the main thread, see `share`).
    webview.hide().map_err(|e| e.to_string())?;
    share::sync_and_close(app, webview);
    Ok(())
}

/// The page starts (first load or a reload of the app's webview, 契約9 の 4):
/// destroy the calling window's Web tabs left from before, so making them
/// again does not add more. Returns how many there were.
#[tauri::command]
pub fn web_tab_reset_window<R: Runtime>(
    window: Window<R>,
    app: AppHandle<R>,
    tabs: tauri::State<'_, WebTabs>,
) -> Result<usize, String> {
    let labels: Vec<String> = {
        let mut map = tabs.tabs.lock().unwrap();
        let labels: Vec<String> = map.iter().filter(|(_, e)| e.window == window.label()).map(|(l, _)| l.clone()).collect();
        for l in &labels {
            map.remove(l);
        }
        labels
    };
    tabs.pending.lock().unwrap().retain(|p| p.window != window.label());
    tabs.pointers.forget_window(window.label());
    let mut closed = 0;
    for label in &labels {
        if let Some(webview) = app.get_webview(label) {
            if webview.close().is_ok() {
                closed += 1;
            }
        }
    }
    Ok(closed)
}

/// The repository of a root, for the page (`src/lib/web-tab/menu.ts` の `WebRepository`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryInfo {
    /// The remote's Web page (the repository's top page).
    pub web_url: String,
    /// `github` / `gitlab` / `unknown`.
    pub host: &'static str,
    /// The working tree's top, as an app URI (`file://` + the path as it is;
    /// nothing escaped. See `file_uri`).
    pub top: String,
}

/// File ▸ Open Repository on Web and the greying of the Web items (契約2 の 1・2):
/// the repository holding `root`, or `None` (not a repository, no remote, an
/// ssh root=段階2).
#[tauri::command]
pub fn web_tab_repository(root: String) -> Option<RepositoryInfo> {
    let path = local_path_of(&root)?;
    let repo = repo::find_repository(&path)?;
    let remote = repo.remote?;
    Some(RepositoryInfo {
        web_url: remote.url.to_string(),
        host: remote.kind.as_str(),
        top: file_uri(&repo.top),
    })
}

/// A file's or folder's page (契約6 の 1) and the notice when it fell back
/// to the default branch (契約3 の 5).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PageUrlInfo {
    pub url: String,
    pub notice: Option<String>,
}

/// File ▸ Open File on Web and the tree's Open on Web (契約6 の 1): the page of
/// `uri` in the repository that holds it. `None` when there is none.
#[tauri::command]
pub fn web_tab_page_url(uri: String, dir: bool) -> Option<PageUrlInfo> {
    let path = local_path_of(&uri)?;
    let repo = repo::find_repository(&path)?;
    let page = repo.page_url(&path, dir)?;
    Some(PageUrlInfo { url: page.url.to_string(), notice: page.notice })
}

/// The local counterpart of a page (契約6 の 2・3).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalFileInfo {
    /// The app URI (`file://` + the path as it is; nothing escaped. See
    /// `file_uri`) of the file or folder.
    pub uri: String,
    pub is_dir: bool,
    /// The version the page showed.
    pub version: String,
    /// The line over the opened document when the page showed another version.
    pub notice: Option<String>,
}

/// The strip's Open Local File (契約6 の 2): the file or folder of `url` in the
/// repository of `root`, when it is inside the root and on disk.
#[tauri::command]
pub fn web_tab_local_file(root: String, url: String) -> Option<LocalFileInfo> {
    let root = local_path_of(&root)?;
    let page = Url::parse(&url).ok()?;
    let repo = repo::find_repository(&root)?;
    let local = repo.local_file_of(&page, &root)?;
    Some(LocalFileInfo {
        uri: file_uri(&local.path),
        is_dir: local.is_dir,
        notice: repo::local_version_notice(&local.version, &repo.head),
        version: local.version,
    })
}

/// The invoke handler's gate (契約11 の 1): a call from a `web-*` webview is
/// refused before any command runs. `None` = refused (answered here).
pub fn admit<R: Runtime>(invoke: tauri::ipc::Invoke<R>) -> Option<tauri::ipc::Invoke<R>> {
    if !is_web_tab_label(invoke.message.webview_ref().label()) {
        return Some(invoke);
    }
    tracing::warn!("web_tab: refused the command '{}' from a Web tab", invoke.message.command());
    invoke.resolver.reject("commands are not available to Web tabs");
    None
}

/// Fix the invoke handler's runtime so it can be wrapped by [`admit`].
pub fn typed_handler<F>(f: F) -> F
where
    F: Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    f
}
