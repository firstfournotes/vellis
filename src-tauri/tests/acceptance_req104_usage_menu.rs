//! 要件104 ステージ1 見直し 4 回目(2026-12-14 loop-item が直すと決めた指摘 C1)の受け入れテスト(Rust の側)—
//! **Usage の窓が View ▸ Appearance の Light / Dark の固定に従わない**。
//!
//! 起きていたこと: メニューのイベント(View ▸ Appearance ▸ Light / Dark / System・Zoom など)は `menu.rs` の
//! `focused_or_first_window` が選んだ窓へ `emit_to` する。Usage の窓はどの capability にも入らない(契約6・AC-104-8)ので
//! `listen` できず、Usage の窓を前にして Appearance を選ぶと、イベントが Usage の窓に行って誰も受けずに消える。
//!
//! ## 決めた直し方(2026-12-14 loop-item。implementer はこれに従う)
//! `focused_or_first_window` が印刷の窓(`is_print_window`)を外しているのと同じ所で、Usage の窓(`crate::agents::is_usage_window`)も外す。
//! すると前の窓が Usage のときは、文書の窓(か Agents の窓)にイベントが行き、そこが localStorage に書いて、Usage の窓は `storage` の
//! イベントで追う(フロントの側= src/components/usage/UsageWindowPage.req104-appearance.wiring.test.ts)。
//!
//! ## 見直し 5 回目の改め(2026-12-14)
//! 上の「文書の窓にイベントが行く」は、ほかのメニュー(Format・Save など)まで後ろの見えない窓に届く不具合になった。
//! 5 回目の直しで、前が Usage の窓なら `focused_or_first_window` は None を返し(何もしない)、Appearance の 3 項目と
//! Toggle Full Width だけが Usage の窓を外した宛先へ行く。その振る舞いと配線は acceptance_req104_usage_menu_target.rs で見る。
//! このファイルの assert(宛先を選ぶ所に `is_print_window(` と `is_usage_window(` がある)は 5 回目の作りでもそのまま成り立つ。
//!
//! ## テストの形
//! `focused_or_first_window` は private で、`AppHandle<Wry>` を要るので、acceptance_req74_menu.rs・acceptance_req104_window.rs と同じ
//! ソース走査で見る。
//!
//! ## 赤の源
//! 今の `focused_or_first_window` の本文に `is_usage_window` が無いので赤(未実装)。印刷の窓を外すことは守り(今も緑)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 指示の「Agents の窓を外しているのと同じ所」は、今の `focused_or_first_window` では Agents の窓を外していない
//!   (Agents の窓は capability があり、メニューのイベントを listen できる)。外しているのは印刷の窓なので、その filter に並べる形で見る。
//!   Agents の窓を外すかは固定しない
//! - 窓を外す式は `.filter(…)` の中でも、別の述語の関数(本文から呼ぶ)でもよい。本文か、本文から呼ぶ menu.rs の関数のどちらかに
//!   `is_usage_window(` があることを見る(同じ述語の中かどうかまでは固定しない。形の違う正しい作りを落とさないため)

use std::path::PathBuf;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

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

fn menu_code() -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join("src/menu.rs")).expect("src/menu.rs"))
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("menu.rs must define `fn {name}`"));
    let params_open = code[at..].find('(').unwrap() + at;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 本文と、本文から呼ぶ menu.rs の関数(1 段)の本文をつなげたもの。
fn body_with_callees(code: &str, name: &str) -> String {
    let body = fn_body(code, name);
    let mut all = body.clone();
    let mut i = 0;
    let bytes = body.as_bytes();
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let ident = &body[start..i];
            if body[i..].starts_with('(') && ident != name {
                let defined = [format!("fn {ident}("), format!("fn {ident}<")].iter().any(|n| code.contains(n.as_str()));
                if defined {
                    all.push('\n');
                    all.push_str(&fn_body(code, ident));
                }
            }
        } else {
            i += 1;
        }
    }
    all
}

/// C1: メニューのイベントの宛先(前の窓か最初の窓)から Usage の窓を外す(印刷の窓と同じ所で)。
/// 5 回目の作りでは「外す」は、前が Usage の窓なら None・どれにもフォーカスが無いときの落ちる先に Usage の窓を選ばない、の 2 つ。
#[test]
fn ac104_c1_menu_events_never_go_to_the_usage_window() {
    let code = menu_code();
    let body = body_with_callees(&code, "focused_or_first_window");
    assert!(
        body.contains("is_print_window("),
        "print windows are still left out of the menu's target: {body}"
    );
    assert!(
        body.contains("is_usage_window("),
        "the Usage window (no capability: it cannot listen to the menu's events) is left out of the menu's target, \
         like the print windows: {body}"
    );
}
