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

/// How opaque the page is drawn (Issue #1091): the view's alpha, 0〜1.
///
/// # Safety
/// `wk` is a live WKWebView and we are on the main thread.
pub unsafe fn set_alpha(wk: *mut AnyObject, alpha: f64) {
    let _: () = msg_send![wk, setAlphaValue: alpha];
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

/// Issue #926: a mouse press inside a Web tab's page. The child WKWebView takes
/// the click itself, so the page's HTML never sees it and the group of the tab
/// does not get the focus. This wraps `mouseDown:` of the webview class (wry's
/// WKWebView subclass, the same class as the app's own webview): the pressed
/// view is handed to the callback, then the original implementation runs with
/// the same arguments, so the page gets the click as before.
pub mod pointer_probe {
    use std::sync::OnceLock;

    use objc2::ffi;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{msg_send, sel};

    type MouseDownFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject);
    type OnPress = Box<dyn Fn(usize) + Send + Sync>;

    /// The implementation that was there before (wrapped once per run; `None` = could not be wrapped).
    static ORIGINAL: OnceLock<Option<usize>> = OnceLock::new();
    static ON_PRESS: OnceLock<OnPress> = OnceLock::new();

    unsafe extern "C-unwind" fn mouse_down(this: *mut AnyObject, cmd: Sel, event: *mut AnyObject) {
        if let Some(on_press) = ON_PRESS.get() {
            // Never let a panic of ours stop the click.
            let view = this as usize;
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| on_press(view)));
        }
        if let Some(Some(original)) = ORIGINAL.get() {
            let original: MouseDownFn = std::mem::transmute::<usize, MouseDownFn>(*original);
            original(this, cmd, event);
        }
    }

    /// Wrap `mouseDown:` of the class of `wk` once (main thread). `on_press`
    /// gets the address of the view the mouse went down in, for every press in
    /// every webview of that class; it decides whether the view is a Web tab.
    /// `false` when it could not be wrapped.
    ///
    /// # Safety
    /// `wk` is a live WKWebView and we are on the main thread.
    pub unsafe fn install_from(wk: *mut AnyObject, on_press: impl Fn(usize) + Send + Sync + 'static) -> bool {
        let original = ORIGINAL.get_or_init(|| {
            if wk.is_null() {
                return None;
            }
            let _ = ON_PRESS.set(Box::new(on_press));
            // `-class`, not the isa: WebKit and wry observe the webview with KVO, which
            // swaps the isa for a per-observation subclass; `-class` answers wry's class.
            let cls: *const AnyClass = msg_send![wk, class];
            if cls.is_null() {
                return None;
            }
            let name = (*cls).name().to_string_lossy().into_owned();
            let selector = sel!(mouseDown:);
            let method = ffi::class_getInstanceMethod(cls, selector);
            if method.is_null() {
                tracing::warn!("web_tab: pointer probe: {} has no mouseDown:", name);
                return None;
            }
            let Some(inherited) = ffi::method_getImplementation(method) else {
                return None;
            };
            let imp: Imp = std::mem::transmute::<MouseDownFn, Imp>(mouse_down);
            // wry's class does not define mouseDown: itself (WKWebView does): add it
            // to that class only, calling the inherited one. Should the class define
            // it, replace its own implementation instead.
            let original = if ffi::class_addMethod(cls as *mut AnyClass, selector, imp, ffi::method_getTypeEncoding(method)).as_bool() {
                Some(inherited as usize)
            } else {
                ffi::method_setImplementation(method, imp).map(|f| f as usize)
            };
            tracing::debug!("web_tab: pointer probe installed on {}", name);
            original
        });
        original.is_some()
    }
}

/// Issue #958: Command + key in the app's own webview. Since 要件93 every
/// webview is a child one, and wry's `performKeyEquivalent:` answers NO for a
/// child webview (tauri #9426), so Command + Z goes to the menu (Edit ▸ Undo,
/// WebKit's own undo) before the page can see the keydown — and stopped
/// working once WebKit's undo record ran out, though CodeMirror's history had
/// more. This wraps `performKeyEquivalent:` of the webview class once. For the
/// receiving view it reads the key of the event (its kind from
/// [`crate::web_tab::key_equivalent_kind`]) and asks the callback for the
/// route, with a lazy question whether the view's own Edit ▸ Undo / Redo can
/// run (its `undoManager`'s `canUndo` / `canRedo`): `PageFirst` calls
/// WKWebView's own implementation (the parent class's: the page gets the
/// keydown first), `MenuFirst` calls wry's (the menu first) — with the same
/// arguments, and its answer is returned. Without a callback, or when it
/// panics, the key keeps wry's route.
pub mod key_equivalent {
    use std::sync::OnceLock;

    use objc2::ffi;
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{msg_send, sel};

    use crate::web_tab::{key_equivalent_kind, KeyEquivalentKind, KeyEquivalentRoute};

    type KeyEquivalentFn = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> Bool;
    type Route = Box<dyn Fn(usize, KeyEquivalentKind, &dyn Fn() -> bool) -> KeyEquivalentRoute + Send + Sync>;

    /// The implementations behind the wrap (wrapped once per run; `None` = could not be wrapped).
    struct Wrapped {
        /// wry's (the one that was there before): the menu first.
        original: usize,
        /// WKWebView's own (the parent class's): the page first.
        parent: usize,
    }

    static WRAPPED: OnceLock<Option<Wrapped>> = OnceLock::new();
    static ROUTE: OnceLock<Route> = OnceLock::new();

    /// The kind of the Command + key `event` carries.
    ///
    /// # Safety
    /// `event` is null or a live NSEvent; main thread.
    unsafe fn kind_of(event: *mut AnyObject) -> KeyEquivalentKind {
        if event.is_null() {
            return KeyEquivalentKind::Other;
        }
        let chars: *mut AnyObject = msg_send![event, charactersIgnoringModifiers];
        let chars = super::nsstring(chars).unwrap_or_default();
        let flags: usize = msg_send![event, modifierFlags];
        key_equivalent_kind(&chars, flags)
    }

    /// Whether the native Edit ▸ Undo (`Undo`) / Redo (`Redo`) can run on
    /// `view` (its `undoManager`; none = no).
    ///
    /// # Safety
    /// `view` is a live WKWebView; main thread.
    unsafe fn native_can(view: *mut AnyObject, kind: KeyEquivalentKind) -> bool {
        let manager: *mut AnyObject = msg_send![view, undoManager];
        if manager.is_null() {
            return false;
        }
        match kind {
            KeyEquivalentKind::Undo => msg_send![manager, canUndo],
            KeyEquivalentKind::Redo => msg_send![manager, canRedo],
            KeyEquivalentKind::Other => false,
        }
    }

    unsafe extern "C-unwind" fn perform_key_equivalent(this: *mut AnyObject, cmd: Sel, event: *mut AnyObject) -> Bool {
        let Some(Some(wrapped)) = WRAPPED.get() else {
            return Bool::NO;
        };
        let view = this as usize;
        // Never let a panic of ours cross into Objective-C. Without an answer the
        // key keeps wry's route (the menu first), the one 要件93 made safe.
        let route = ROUTE
            .get()
            .and_then(|route| {
                std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    let kind = kind_of(event);
                    route(view, kind, &|| native_can(this, kind))
                }))
                .ok()
            })
            .unwrap_or(KeyEquivalentRoute::MenuFirst);
        match route {
            KeyEquivalentRoute::PageFirst => {
                let parent: KeyEquivalentFn = std::mem::transmute::<usize, KeyEquivalentFn>(wrapped.parent);
                parent(this, cmd, event)
            }
            KeyEquivalentRoute::MenuFirst => {
                let original: KeyEquivalentFn = std::mem::transmute::<usize, KeyEquivalentFn>(wrapped.original);
                original(this, cmd, event)
            }
        }
    }

    /// Wrap `performKeyEquivalent:` of the class of `wk` once (main thread).
    /// `route` gets the address of the view a Command + key is offered to, the
    /// kind of the key and a lazy question whether the view's Edit ▸ Undo /
    /// Redo can run, and says which implementation answers. `false` when it
    /// could not be wrapped (every webview then keeps wry's route: the menu
    /// first).
    ///
    /// # Safety
    /// `wk` is a live WKWebView and we are on the main thread.
    pub unsafe fn install_from(
        wk: *mut AnyObject,
        route: impl Fn(usize, KeyEquivalentKind, &dyn Fn() -> bool) -> KeyEquivalentRoute + Send + Sync + 'static,
    ) -> bool {
        let wrapped = WRAPPED.get_or_init(|| {
            if wk.is_null() {
                return None;
            }
            // `-class`, not the isa: KVO swaps the isa for a per-observation
            // subclass; `-class` answers wry's class (see pointer_probe).
            let cls: *const AnyClass = msg_send![wk, class];
            if cls.is_null() {
                return None;
            }
            let name = (*cls).name().to_string_lossy().into_owned();
            let selector = sel!(performKeyEquivalent:);
            let method = ffi::class_getInstanceMethod(cls, selector);
            if method.is_null() {
                tracing::warn!("web_tab: key equivalent: {} has no performKeyEquivalent:", name);
                return None;
            }
            // WKWebView's own implementation: the one the parent class answers with.
            let Some(superclass) = (*cls).superclass() else {
                tracing::warn!("web_tab: key equivalent: {} has no superclass", name);
                return None;
            };
            let parent_method = ffi::class_getInstanceMethod(superclass, selector);
            let parent = if parent_method.is_null() { None } else { ffi::method_getImplementation(parent_method) };
            let Some(parent) = parent else {
                tracing::warn!("web_tab: key equivalent: the parent of {} has no performKeyEquivalent:", name);
                return None;
            };
            let Some(inherited) = ffi::method_getImplementation(method) else {
                tracing::warn!("web_tab: key equivalent: no implementation of performKeyEquivalent: on {}", name);
                return None;
            };
            let _ = ROUTE.set(Box::new(route));
            let imp: Imp = std::mem::transmute::<KeyEquivalentFn, Imp>(perform_key_equivalent);
            // wry's class defines performKeyEquivalent: itself: replace its own
            // implementation (the parent's stays as it is). Should it not, add it to
            // that class only, calling the inherited one.
            let original = if ffi::class_addMethod(cls as *mut AnyClass, selector, imp, ffi::method_getTypeEncoding(method)).as_bool() {
                Some(inherited as usize)
            } else {
                ffi::method_setImplementation(method, imp).map(|f| f as usize)
            };
            let Some(original) = original else {
                tracing::warn!("web_tab: key equivalent: performKeyEquivalent: of {} cannot be wrapped", name);
                return None;
            };
            tracing::debug!("web_tab: key equivalent installed on {}", name);
            Some(Wrapped { original, parent: parent as usize })
        });
        wrapped.is_some()
    }

    /// The wrap was tried already (whether or not it could be done).
    pub fn tried() -> bool {
        WRAPPED.get().is_some()
    }
}
