//! Issue #797 の受け入れテスト — View メニューに Show Tab Bar / Show All Tabs が 2 組出る(Rust 層・ソース走査)
//!
//! **要件92 第2段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」)**: #797 の直し(View の 2 項目に
//! AppKit 自身の action `toggleTabBar:` / `toggleTabOverview:` を渡して、macOS 27 の AppKit が自分の組を差し込まないようにする=
//! `adopt_appkit_tab_actions`)は、要件92 契約17 で OS のタブそのものをやめたことで要らなくなった。窓は `tabbingMode` を禁止で作り
//! (`acceptance_req92b.rs`)、View の 2 項目も外す。AppKit が View に Show Tab Bar を差し込むのは自動のタブが許されている間だけなので、
//! 禁止すれば「2 組出る」も起きない。
//!
//! 残す判定=「#797 の症状が戻らないこと」を要件92 の形で見る:
//! 1. `menu.rs` / `lib.rs` に `adopt_appkit_tab_actions(` も `Show Tab Bar` / `Show All Tabs` のラベルも無い(自前の組を持たない)
//! 2. `window/tab.rs` に `sel!(toggleTabBar:)` / `sel!(toggleTabOverview:)` が無く、`setTabbingMode(` がある(禁止で代える)

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn menu_rs_code() -> String {
    strip_line_comments(include_str!("../src/menu.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
}

fn window_tab_rs_code() -> String {
    strip_line_comments(include_str!("../src/window/tab.rs"))
}

/// 1. Vellis は View に自前の Show Tab Bar / Show All Tabs を持たず、AppKit への引き渡し(`adopt_appkit_tab_actions`)も無い。
#[test]
fn vellis_no_longer_builds_or_adopts_the_view_tab_items() {
    for (name, code) in [("menu.rs", menu_rs_code()), ("lib.rs", lib_rs_code())] {
        assert!(!code.contains("adopt_appkit_tab_actions("), "{name}: adopt_appkit_tab_actions is gone with the OS tabs (要件92 契約17)");
        assert!(!code.contains("\"Show Tab Bar\""), "{name}: no Show Tab Bar item of our own");
        assert!(!code.contains("\"Show All Tabs\""), "{name}: no Show All Tabs item of our own");
    }
}

/// 2. `window/tab.rs` は AppKit のタブの action を使わず、`setTabbingMode(` で窓のタブを禁止する。
#[test]
fn tab_rs_disallows_tabbing_instead_of_retargeting_the_view_items() {
    let code = window_tab_rs_code();
    assert!(!code.contains("sel!(toggleTabBar:)"), "no toggleTabBar: selector any more");
    assert!(!code.contains("sel!(toggleTabOverview:)"), "no toggleTabOverview: selector any more");
    assert!(code.contains("setTabbingMode("), "the window's tabbingMode is set (Disallowed) instead — acceptance_req92b.rs fixes the value");
}
