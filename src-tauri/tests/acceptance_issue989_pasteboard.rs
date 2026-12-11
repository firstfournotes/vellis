//! Issue #989(2026-12-10)の受け入れテスト — `write_pasteboard_text` で実際にペーストボードへ書いて読み戻す(macOS だけ)。
//!
//! command `terminal_set_clipboard(text)` は一般のクリップボードへ書く(`write_pasteboard_text(None, &text)`。形と登録は
//! `acceptance_issue989.rs`)。一般のクリップボードへ書くテストは利用者のクリップボードを壊すので書かない。代わりに、同じ内部の関数で
//! **このテストだけの名前付きのペーストボード**へ書き、テストの側で読み戻して往復を確かめる。終わったらそのペーストボードを
//! `releaseGlobally` で片付ける。
//!
//! ## 実装が満たす口
//! ```text
//! vellis_lib::commands::terminal_clipboard::write_pasteboard_text(pasteboard: Option<&str>, text: &str) -> Result<(), String>
//!   // Some(name) → `NSPasteboard pasteboardWithName:name` に、`clearContents` の後 `setString:forType:` で public.utf8-plain-text を書く
//!   // None → `NSPasteboard generalPasteboard` に同じく書く
//! ```
//!
//! ## 実装前の見立て(赤の理由)
//! `vellis_lib::commands::terminal_clipboard` が無い(未実装)ので、このファイルはコンパイルできずに赤(E0432 unresolved import)。
//! 形のテスト(acceptance_issue989.rs)を巻き込まないよう、ファイルを分けた。
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 読み戻しはテストの側で `stringForType:`(public.utf8-plain-text)を `msg_send!` で呼ぶ(実装に読む関数を求めない=command の
//!   ファイルに読む API を置かない、を acceptance_issue989.rs が固定している)
//! - 一般のクリップボードは読みも書きもしない。名前付きへ書いても一般のクリップボードが変わらないことは、一般のクリップボードの
//!   `changeCount`(中身を読まない数)が前後で同じことで見る。テストの間に利用者がコピーするとまれに赤になりうる(その時はもう一度流す)

#![cfg(target_os = "macos")]

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use objc2_foundation::NSString;
use vellis_lib::commands::terminal_clipboard::write_pasteboard_text;

#[link(name = "AppKit", kind = "framework")]
extern "C" {}

/// このテストだけの名前付きのペーストボード(並行に流れる別のテストとぶつからないよう、プロセスとテストの名前を入れる)。
fn private_pasteboard_name(test: &str) -> String {
    format!("com.firstfournotes.vellis.test.issue989.{}.{test}", std::process::id())
}

fn named_pasteboard(name: &str) -> Retained<AnyObject> {
    let name = NSString::from_str(name);
    // SAFETY: `+[NSPasteboard pasteboardWithName:]` returns the non-nil pasteboard of that name.
    unsafe { msg_send![class!(NSPasteboard), pasteboardWithName: &*name] }
}

/// 名前付きのペーストボードの public.utf8-plain-text(無ければ None)。
fn read_named(name: &str) -> Option<String> {
    let pasteboard = named_pasteboard(name);
    let kind = NSString::from_str("public.utf8-plain-text");
    // SAFETY: `-stringForType:` returns an NSString or nil.
    let value: Option<Retained<NSString>> = unsafe { msg_send![&*pasteboard, stringForType: &*kind] };
    value.map(|s| s.to_string())
}

/// 名前付きのペーストボードの片付け。
fn release_named(name: &str) {
    let pasteboard = named_pasteboard(name);
    // SAFETY: `-releaseGlobally` takes no argument and returns void.
    let () = unsafe { msg_send![&*pasteboard, releaseGlobally] };
}

/// 一般のクリップボードの changeCount(中身は読まない)。
fn general_change_count() -> isize {
    // SAFETY: `+[NSPasteboard generalPasteboard]` returns the non-nil general pasteboard; `-changeCount` returns NSInteger.
    unsafe {
        let general: Retained<AnyObject> = msg_send![class!(NSPasteboard), generalPasteboard];
        msg_send![&*general, changeCount]
    }
}

/// 片付けを必ず行う(テストが落ちても)。
struct Cleanup(String);
impl Drop for Cleanup {
    fn drop(&mut self) {
        release_named(&self.0);
    }
}

/// 1. 英数・日本語・絵文字・URL・改行入りの文字を書くと、そのまま読み戻せる。
#[test]
fn issue989_write_pasteboard_text_round_trips_through_a_private_named_pasteboard() {
    let name = private_pasteboard_name("round_trip");
    let _cleanup = Cleanup(name.clone());
    for text in [
        "hello",
        "日本語のテキスト 👍🏽",
        "https://example.com/path?q=1&lang=ja#section-2",
        "line 1\nline 2\r\nline 3\ttab\n",
    ] {
        let result: Result<(), String> = write_pasteboard_text(Some(&name), text);
        assert_eq!(result, Ok(()), "writing {text:?} succeeds");
        assert_eq!(read_named(&name).as_deref(), Some(text), "the private pasteboard holds exactly {text:?}");
    }
}

/// 2. 2 回目の書き込みは 1 回目を置き換える(`clearContents` の後に書く。前の中身が残らない)。
#[test]
fn issue989_a_second_write_replaces_the_first() {
    let name = private_pasteboard_name("replace");
    let _cleanup = Cleanup(name.clone());
    assert_eq!(write_pasteboard_text(Some(&name), "first, a longer text"), Ok(()));
    assert_eq!(write_pasteboard_text(Some(&name), "second"), Ok(()));
    assert_eq!(read_named(&name).as_deref(), Some("second"));
}

/// 3. 名前付きのペーストボードへの書き込みは、一般のクリップボードに触らない(changeCount が変わらない)。
#[test]
fn issue989_writing_a_named_pasteboard_leaves_the_general_one_alone() {
    let name = private_pasteboard_name("general_untouched");
    let _cleanup = Cleanup(name.clone());
    let before = general_change_count();
    assert_eq!(write_pasteboard_text(Some(&name), "only the private pasteboard"), Ok(()));
    assert_eq!(read_named(&name).as_deref(), Some("only the private pasteboard"));
    assert_eq!(general_change_count(), before, "the general pasteboard is not written when a name is given");
}
