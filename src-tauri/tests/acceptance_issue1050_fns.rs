//! Issue #1050 — 新しい純関数の直のテスト(acceptance_issue1050.rs の判断の記録 1: 関数が無い間はこのファイルだけがコンパイルで赤)。
//!
//! 決めた形(オーケストレーター。`src-tauri/src/tmux/mod.rs` に pub で置く):
//! ```ignore
//! pub fn tmux_literal_arg(text: &str) -> String;   // 最後の `;` だけを `\;` に(claude_rename.rs の private な literal_arg と同じ働き)
//! pub fn unescape_tmux_name(listed: &str) -> String; // tmux の答えの名前の `\\` を `\` に(左から 2 つずつ。ほかの `\` は触らない)
//! ```
//!
//! 受け入れ基準との対応:
//! - AC1 引数のエスケープ → `i1050_1_tmux_literal_arg_escapes_only_a_trailing_semicolon`
//! - AC4 `\` の読み戻し → `i1050_4_unescape_tmux_name_turns_doubled_backslashes_into_one`
//! - AC6 既存の入力は変わらない → `i1050_6_tmux_literal_arg_leaves_other_text_alone`・`i1050_6_unescape_tmux_name_leaves_other_text_alone`
//! - 往復(AC2・AC3 の土台): tmux が `\` を `\\` にして持つ名前は、戻すと元の名前 → `i1050_4_unescape_undoes_tmux_doubling`
//!
//! **実装の前に赤になる理由**: `tmux_literal_arg`・`unescape_tmux_name` が無いので、このファイルはコンパイルで赤。

use vellis_lib::tmux::{tmux_literal_arg, unescape_tmux_name};

#[test]
fn i1050_1_tmux_literal_arg_escapes_only_a_trailing_semicolon() {
    let cases = [
        ("foo;", "foo\\;"),
        ("foo;;", "foo;\\;"),
        (";", "\\;"),
        (";;", ";\\;"),
        ("a;b;", "a;b\\;"),
        ("a\\;", "a\\\\;"),
        ("日本;", "日本\\;"),
        ("/tmp/x;", "/tmp/x\\;"),
        ("VELLIS_CLAUDE_NAME=foo;", "VELLIS_CLAUDE_NAME=foo\\;"),
    ];
    for (text, arg) in cases {
        assert_eq!(tmux_literal_arg(text), arg, "{text:?}");
    }
}

#[test]
fn i1050_6_tmux_literal_arg_leaves_other_text_alone() {
    for text in ["", "foo", "a;b", ";a", "a\\b", "a\\\\b", "e\\", "日本\\語", "my work; echo x", "#{session_id}", "a;b;c"] {
        assert_eq!(tmux_literal_arg(text), text, "{text:?}");
    }
}

#[test]
fn i1050_4_unescape_tmux_name_turns_doubled_backslashes_into_one() {
    let cases = [
        ("a\\\\b", "a\\b"),
        ("a\\\\\\\\b", "a\\\\b"),
        ("e\\\\", "e\\"),
        ("\\\\", "\\"),
        ("a\\\\;", "a\\;"),
        ("日本\\\\語", "日本\\語"),
        ("\\\\-;", "\\-;"),
        // 左から 2 つずつ: 3 つは 1 つ + 残りの 1 つ
        ("a\\\\\\b", "a\\\\b"),
    ];
    for (listed, name) in cases {
        assert_eq!(unescape_tmux_name(listed), name, "{listed:?}");
    }
}

#[test]
fn i1050_6_unescape_tmux_name_leaves_other_text_alone() {
    for text in ["", "plain", "foo;", "a;b", "a\\b", "e\\", "日本 語", "my session name", "{pid}"] {
        assert_eq!(unescape_tmux_name(text), text, "{text:?}");
    }
}

#[test]
fn i1050_4_unescape_undoes_tmux_doubling() {
    // tmux 3.8a は名前の `\` を `\\` にして持つ(`#{session_name}` の答え)。戻すと、頼んだ名前そのもの。
    for name in ["a\\b", "a\\\\b", "e\\", "\\", "a\\;", "日本\\語", "foo;", "plain"] {
        let listed = name.replace('\\', "\\\\");
        assert_eq!(unescape_tmux_name(&listed), name, "{name:?} → tmux {listed:?}");
    }
}
