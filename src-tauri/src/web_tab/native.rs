//! The WKWebView behind a Web tab, reached with `objc2::msg_send!` on the
//! pointer `Webview::with_webview` hands out (requirements.md #93 契約13 の 2:
//! no direct `objc2-web-kit` dependency — `objc2` and `objc2-foundation` are
//! already direct dependencies).
//!
//! Also the one place that tells a main-frame navigation from a subframe one
//! (契約4 の 4): wry calls the navigation handler with the URL only, for every
//! frame. [`frame_probe`] wraps wry's
//! `webView:decidePolicyForNavigationAction:decisionHandler:` so the handler
//! can ask whether the decision in progress is for a subframe.

use objc2::runtime::AnyObject;
use objc2::msg_send;
use objc2_foundation::NSString;

use super::NativeState;

/// # Safety
/// `wk` is a live WKWebView and we are on the main thread.
unsafe fn nsstring(obj: *mut AnyObject) -> Option<String> {
    if obj.is_null() {
        return None;
    }
    let s = &*(obj as *const NSString);
    Some(s.to_string())
}

/// # Safety
/// `wk` is a live WKWebView and we are on the main thread.
pub unsafe fn read_state(wk: *mut AnyObject) -> NativeState {
    let url: *mut AnyObject = msg_send![wk, URL];
    let url = if url.is_null() {
        None
    } else {
        let s: *mut AnyObject = msg_send![url, absoluteString];
        nsstring(s)
    };
    let title: *mut AnyObject = msg_send![wk, title];
    NativeState {
        url,
        title: nsstring(title),
        loading: msg_send![wk, isLoading],
        can_go_back: msg_send![wk, canGoBack],
        can_go_forward: msg_send![wk, canGoForward],
        progress: msg_send![wk, estimatedProgress],
    }
}

/// # Safety
/// `wk` is a live WKWebView and we are on the main thread.
pub unsafe fn go(wk: *mut AnyObject, action: &str) {
    match action {
        "back" => {
            let _: *mut AnyObject = msg_send![wk, goBack];
        }
        "forward" => {
            let _: *mut AnyObject = msg_send![wk, goForward];
        }
        "reload" => {
            let _: *mut AnyObject = msg_send![wk, reload];
        }
        "stop" => {
            let _: () = msg_send![wk, stopLoading];
        }
        _ => {}
    }
}

/// G: when the window's first responder is `wk` (or a view inside it), make
/// the app's own webview first responder again. The app's webview is the first
/// subview of the content view; wry adds child webviews after it. `true` when
/// the focus was moved.
///
/// # Safety
/// `wk` is a live WKWebView and we are on the main thread.
pub unsafe fn give_back_focus(wk: *mut AnyObject) -> bool {
    let window: *mut AnyObject = msg_send![wk, window];
    if window.is_null() {
        return false;
    }
    let responder: *mut AnyObject = msg_send![window, firstResponder];
    if responder.is_null() {
        return false;
    }
    let is_view: bool = msg_send![responder, isKindOfClass: objc2::class!(NSView)];
    let inside = responder == wk || (is_view && msg_send![responder, isDescendantOf: wk]);
    if !inside {
        return false;
    }
    let parent: *mut AnyObject = msg_send![wk, superview];
    let first: *mut AnyObject = if parent.is_null() {
        std::ptr::null_mut()
    } else {
        let subviews: *mut AnyObject = msg_send![parent, subviews];
        msg_send![subviews, firstObject]
    };
    let target = if first == wk { std::ptr::null_mut() } else { first };
    let _: bool = msg_send![window, makeFirstResponder: target];
    true
}

pub mod frame_probe {
    use std::cell::Cell;
    use std::sync::OnceLock;

    use objc2::ffi;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{msg_send, sel};

    thread_local! {
        static SUBFRAME: Cell<bool> = const { Cell::new(false) };
    }

    static ORIGINAL: OnceLock<Option<usize>> = OnceLock::new();

    type DecideFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject, *mut AnyObject);

    unsafe extern "C-unwind" fn decide(
        this: *mut AnyObject,
        cmd: Sel,
        webview: *mut AnyObject,
        action: *mut AnyObject,
        handler: *mut AnyObject,
    ) {
        let frame: *mut AnyObject = msg_send![action, targetFrame];
        // No target frame = a new-window request; treat it as the main frame.
        let main_frame = if frame.is_null() { true } else { msg_send![frame, isMainFrame] };
        let previous = SUBFRAME.with(|f| f.replace(!main_frame));
        if let Some(Some(original)) = ORIGINAL.get() {
            let original: DecideFn = std::mem::transmute::<usize, DecideFn>(*original);
            original(this, cmd, webview, action, handler);
        }
        SUBFRAME.with(|f| f.set(previous));
    }

    /// Wrap wry's navigation decision once (main thread), on the class of the
    /// navigation delegate of `wk` (any wry WKWebView: the class is wry's
    /// `WryNavigationDelegate`, whose runtime name carries wry's version).
    /// `false` when it could not be wrapped: every navigation is then judged
    /// as a main-frame one.
    ///
    /// # Safety
    /// `wk` is a live WKWebView and we are on the main thread.
    pub unsafe fn install_from(wk: *mut AnyObject) -> bool {
        let original = ORIGINAL.get_or_init(|| {
            let delegate: *mut AnyObject = msg_send![wk, navigationDelegate];
            if delegate.is_null() {
                return None;
            }
            let cls: *const AnyClass = (*delegate).class();
            let name = (*cls).name().to_string_lossy().into_owned();
            let method = ffi::class_getInstanceMethod(cls, sel!(webView:decidePolicyForNavigationAction:decisionHandler:));
            if method.is_null() {
                tracing::warn!("web_tab: frame probe: {} has no decidePolicyForNavigationAction", name);
                return None;
            }
            let imp: Imp = std::mem::transmute::<DecideFn, Imp>(decide);
            let original = ffi::method_setImplementation(method, imp).map(|f| f as usize);
            tracing::debug!("web_tab: frame probe installed on {}", name);
            original
        });
        original.is_some()
    }

    pub fn installed() -> bool {
        matches!(ORIGINAL.get(), Some(Some(_)))
    }

    /// Inside a navigation decision: is it for a subframe?
    pub fn in_subframe() -> bool {
        SUBFRAME.with(|f| f.get())
    }
}
