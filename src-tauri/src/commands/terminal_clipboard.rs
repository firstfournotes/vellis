//! The terminal's OSC 52 clipboard writes (Issue #989).
//!
//! Programs in the terminal (Claude Code, tmux, a shell's `printf`) ask the
//! terminal to put text on the clipboard with OSC 52. The page
//! (`src/components/TerminalView.svelte`) receives the sequence, decodes the
//! base64 back to text (`decodeOsc52` in `src/lib/terminal.ts`) and hands the
//! text here. The page's own `navigator.clipboard` may refuse a write that no
//! user gesture started, so the write goes through AppKit instead.
//!
//! Only writes: OSC 52 queries (`?`) are never answered, so nothing here
//! reads a pasteboard. This command lives apart from `commands/terminal.rs`
//! (AC-76-13 keeps that module's six commands as they are) and from
//! `commands/terminal_drop.rs` (which only reads the drag pasteboard).

/// Puts `text` on the general clipboard as plain text. Does nothing on
/// systems other than macOS.
///
/// Synchronous on purpose: Tauri runs a non-`async` command on the main
/// thread, where AppKit's pasteboard belongs.
#[tauri::command]
pub fn terminal_set_clipboard(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        write_pasteboard_text(None, &text)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = text;
        Ok(())
    }
}

/// Replaces the contents of a pasteboard with `text` as plain text
/// (`public.utf8-plain-text`). `None` is the general pasteboard (the
/// clipboard); `Some(name)` is the pasteboard of that name.
#[cfg(target_os = "macos")]
pub fn write_pasteboard_text(pasteboard: Option<&str>, text: &str) -> Result<(), String> {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool};
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {
        static NSPasteboardTypeString: &'static NSString;
    }

    let value = NSString::from_str(text);
    // SAFETY: `+[NSPasteboard generalPasteboard]` and `+[NSPasteboard
    // pasteboardWithName:]` return a shared, non-nil pasteboard.
    // `-clearContents` returns the new change count (NSInteger).
    // `NSPasteboardTypeString` is an immutable NSString constant of AppKit;
    // `-setString:forType:` returns a BOOL.
    let written = unsafe {
        let board: Retained<AnyObject> = match pasteboard {
            None => msg_send![class!(NSPasteboard), generalPasteboard],
            Some(name) => {
                let name = NSString::from_str(name);
                msg_send![class!(NSPasteboard), pasteboardWithName: &*name]
            }
        };
        let _: isize = msg_send![&*board, clearContents];
        let kind: &NSString = NSPasteboardTypeString;
        let ok: Bool = msg_send![&*board, setString: &*value, forType: kind];
        ok.as_bool()
    };
    if written {
        Ok(())
    } else {
        Err("the pasteboard refused the text".to_string())
    }
}
