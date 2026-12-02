//! No macOS window tabs (requirements.md #92 契約17 の 1), and closing the
//! key window for the File menu's close items when no webview window has focus.
//!
//! The tabs live inside the window (the central area's tab strip), so AppKit's
//! own window tabs are turned off: every document window is made with
//! `tabbingMode` = Disallowed, and no window carries a tab group key. Without
//! any key tao also turns automatic window tabbing off for the whole app, so
//! AppKit adds no Show Tab Bar / Show All Tabs / Merge All Windows to the menus
//! either.
//!
//! The mode is set on the `NSWindow` behind `ns_window()`, because Tauri has
//! no builder option for it. Best-effort, as any native extra: a window whose
//! mode could not be set is still a working window, so a missing window, a
//! null pointer or a failed dispatch is logged and ignored, and on other
//! platforms it is a no-op.

use tauri::{AppHandle, Runtime};

/// Make the window `label` refuse AppKit's window tabbing
/// (`setTabbingMode(NSWindowTabbingMode::Disallowed)`), whatever the user's
/// "prefer tabs" setting says — `init_window` calls this for every document
/// window (requirements.md #92 契約17 の 1).
pub fn disallow_window_tabbing<R: Runtime>(app: &AppHandle<R>, label: &str) {
    #[cfg(target_os = "macos")]
    native::disallow(app, label);
    #[cfg(not(target_os = "macos"))]
    let _ = (app, label);
}

/// Send `performClose:` to AppKit's key window — the window in front that
/// takes the keys, whatever it is (requirements.md #92 契約10・reviewer P2-2).
///
/// File ▸ Close Tab / Close Window use this when no webview window has focus,
/// i.e. a native panel such as About is in front: it closes that panel, as the
/// predefined Close Window item (Command + W) did before the tabs moved inside
/// the window. Nothing in the background is touched. No key window, nothing
/// happens. Runs on the main thread; a no-op on other platforms.
///
/// `NSApplication` comes from objc2-app-kit's `NSApplication` feature, which
/// tao already turns on for the same crate version (Cargo unifies features), so
/// Vellis's own feature list stays as it is (AC-62-20).
pub fn perform_close_key_window<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    {
        use std::panic::{catch_unwind, AssertUnwindSafe};

        use objc2::MainThreadMarker;
        use objc2_app_kit::NSApplication;

        let dispatched = app.run_on_main_thread(|| {
            let closed = catch_unwind(AssertUnwindSafe(|| {
                let Some(mtm) = MainThreadMarker::new() else {
                    return;
                };
                if let Some(window) = NSApplication::sharedApplication(mtm).keyWindow() {
                    window.performClose(None);
                }
            }));
            if closed.is_err() {
                tracing::warn!("close: panicked while closing the key window");
            }
        });
        if let Err(e) = dispatched {
            tracing::warn!("close: could not close the key window: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[cfg(target_os = "macos")]
mod native {
    use std::panic::{catch_unwind, AssertUnwindSafe};

    use objc2::rc::Retained;
    use objc2_app_kit::{NSWindow, NSWindowTabbingMode};
    use tauri::{AppHandle, Manager, Runtime};

    /// Set the mode on the main thread — AppKit objects may only be touched
    /// there. Called from the main thread, Tauri runs the task in place; from
    /// any other thread (the async commands) it is queued on the event loop. A
    /// panic inside is caught: the closure runs inside the event loop's
    /// callback, where an unwinding panic would stop the app.
    pub(super) fn disallow<R: Runtime>(app: &AppHandle<R>, label: &str) {
        let handle = app.clone();
        let label = label.to_string();
        let dispatched = app.run_on_main_thread(move || {
            let set = catch_unwind(AssertUnwindSafe(|| {
                if let Some(window) = ns_window(&handle, &label) {
                    window.setTabbingMode(NSWindowTabbingMode::Disallowed);
                }
            }));
            if set.is_err() {
                tracing::warn!("window tabbing: panicked while disallowing tabs on '{label}'");
            }
        });
        if let Err(e) = dispatched {
            tracing::warn!("window tabbing: could not disallow tabs: {e}");
        }
    }

    /// The `NSWindow` behind a webview window, retained for the duration of
    /// the call. `None` when the window is gone, `ns_window()` fails or the
    /// pointer is null. Main thread only.
    fn ns_window<R: Runtime>(app: &AppHandle<R>, label: &str) -> Option<Retained<NSWindow>> {
        let window = app.get_webview_window(label)?;
        let ptr = window.ns_window().ok()?.cast::<NSWindow>();
        // SAFETY: `ns_window()` returns tao's own `NSWindow` for this window
        // (or null, which `retain` turns into `None`). We are on the main
        // thread, where the window is alive, and `retain` keeps it alive for
        // as long as the returned handle is held.
        unsafe { Retained::retain(ptr) }
    }
}
