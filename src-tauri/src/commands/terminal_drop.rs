//! Files dropped onto the terminal (requirements.md #76 段階1 の追補・Issue #908).
//!
//! WKWebView hands the page only the names of dropped files, never their
//! paths. The terminal's `drop` listener (`src/components/TerminalView.svelte`)
//! therefore asks for them here: the drag pasteboard still holds the drag
//! that is being dropped, and its file URLs give the paths. The page checks
//! the names against its own `dataTransfer.files` before it pastes them,
//! because the drag pasteboard keeps the last drag's contents after it ends.
//!
//! This command lives apart from `commands/terminal.rs`: it needs neither the
//! window nor a terminal session (AC-76-13 keeps that module's six commands
//! as they are).

/// The paths of the files on the drag pasteboard, in its order (Finder's
/// order for a Finder drag). Items without a file URL, or whose URL does not
/// resolve to a path, are skipped. Empty on systems other than macOS.
///
/// Synchronous on purpose: Tauri runs a non-`async` command on the main
/// thread, where AppKit's pasteboard belongs. It only reads.
#[tauri::command]
pub fn terminal_dropped_paths() -> Vec<String> {
    #[cfg(target_os = "macos")]
    {
        drag_pasteboard_paths()
    }
    #[cfg(not(target_os = "macos"))]
    {
        Vec::new()
    }
}

/// Reads `public.file-url` from every item of the drag pasteboard. Finder
/// writes file reference URLs (`file:///.file/id=…`); `filePathURL` turns
/// them into ordinary file URLs, whose `path` is the real path.
#[cfg(target_os = "macos")]
fn drag_pasteboard_paths() -> Vec<String> {
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {
        static NSPasteboardNameDrag: &'static NSString;
    }

    let file_url_type = NSString::from_str("public.file-url");
    let mut paths = Vec::new();
    // SAFETY: `NSPasteboardNameDrag` is an immutable NSString constant of
    // AppKit. `+[NSPasteboard pasteboardWithName:]` returns the shared,
    // non-nil pasteboard of that name; `-pasteboardItems` returns an NSArray
    // of NSPasteboardItem or nil; `-stringForType:`, `+[NSURL
    // URLWithString:]`, `-filePathURL` and `-path` return an object or nil,
    // which the `Option`s take. Nothing here writes the pasteboard.
    unsafe {
        let name: &NSString = NSPasteboardNameDrag;
        let pasteboard: Retained<AnyObject> = msg_send![class!(NSPasteboard), pasteboardWithName: name];
        let items: Option<Retained<AnyObject>> = msg_send![&*pasteboard, pasteboardItems];
        let Some(items) = items else {
            return paths;
        };
        let count: usize = msg_send![&*items, count];
        for index in 0..count {
            let item: Retained<AnyObject> = msg_send![&*items, objectAtIndex: index];
            let url_string: Option<Retained<NSString>> = msg_send![&*item, stringForType: &*file_url_type];
            let Some(url_string) = url_string else { continue };
            let url: Option<Retained<AnyObject>> = msg_send![class!(NSURL), URLWithString: &*url_string];
            let Some(url) = url else { continue };
            let file_path_url: Option<Retained<AnyObject>> = msg_send![&*url, filePathURL];
            let Some(file_path_url) = file_path_url else { continue };
            let path: Option<Retained<NSString>> = msg_send![&*file_path_url, path];
            if let Some(path) = path {
                paths.push(path.to_string());
            }
        }
    }
    paths
}
