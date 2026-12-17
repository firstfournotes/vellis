//! 要件104 ステージ1 見直し 5 回目(2026-12-14 loop-item が直すと決めた指摘 1・important)の受け入れテスト(Rust の側)—
//! **Usage の窓が前のとき、メニューのイベントが後ろの文書の窓に届く**。
//!
//! 起きていたこと: 87b78f85 で `menu.rs` の `focused_or_first_window` が Usage の窓を外したので、Usage の窓が前のとき、
//! ほとんどのメニュー(`handle_menu_open_click`・lib.rs の `emit_to_focused` の約 45 項目・`listen_*_state` の
//! `raw_check_applies(front, …)`)の宛先が `app.windows()` の順の最初の文書の窓になる。Usage の窓を前にして Command + B
//! (Format ▸ Bold)や Command + S を押すと、後ろの見えない窓の文書が気づかれずに変わる。印刷の窓の同じ種類のバグ
//! (backlog 253)は、前が印刷の窓なら何もしない形で直してある(`print_click_target`)。
//!
//! ## 決めた直し方(2026-12-14 loop-item。implementer はこれに従う)
//! (a) `focused_or_first_window` は、前の窓が Usage の窓なら `None` を返す(`print_click_target` と同じ形)。
//! (b) View ▸ Appearance ▸ Light / Dark / System と View ▸ Toggle Full Width の 4 項目だけは、Usage の窓を外した宛先
//!     (前の文書の窓か、無ければ最初の文書の窓か Agents の窓)へ送る。Usage の窓はそこが localStorage に書いた値を
//!     `storage` のイベントで追う(見直し 4 回目の C1。フロントの側は UsageWindowPage.req104-appearance.wiring.test.ts)。
//!
//! ## 実装への約束(このテストが固定する公開の形)
//! ```ignore
//! // src-tauri/src/menu.rs
//! /// メニューのイベントの宛先(純関数)。`windows` は全部の窓の (ラベル, フォーカスがあるか)(`app.windows()` の順)。
//! /// - フォーカスのある窓に Usage の窓(`crate::agents::is_usage_window`)が 1 つでもあれば None(何もしない)
//! /// - そうでなければ、フォーカスのある窓のうち印刷の窓でも Usage の窓でもない先頭
//! /// - それも無ければ、印刷の窓でも Usage の窓でもない先頭(印刷の窓が前のときもここ=今までどおり。要件38 追補i 契約3)
//! /// - それも無ければ None
//! pub fn menu_event_target<'a>(windows: &[(&'a str, bool)]) -> Option<&'a str>;
//!
//! /// Appearance の 3 項目と Toggle Full Width の宛先(純関数)。Usage の窓が前でも None にせず、Usage の窓と印刷の窓を外して
//! /// 選ぶ: フォーカスのある先頭 → 無ければ先頭 → 無ければ None(87b78f85 の focused_or_first_window と同じ選び方)。
//! pub fn view_choice_target<'a>(windows: &[(&'a str, bool)]) -> Option<&'a str>;
//!
//! /// `event` が view_choice_target で宛先を選ぶ 4 つ(MENU_APPEARANCE_LIGHT_EVENT・MENU_APPEARANCE_DARK_EVENT・
//! /// MENU_APPEARANCE_SYSTEM_EVENT・MENU_TOGGLE_FULL_WIDTH_EVENT)のどれかか。
//! pub fn is_view_choice_event(event: &str) -> bool;
//! ```
//! 配線(ソース走査で見る):
//! - `focused_or_first_window` は窓の一覧を (label, is_focused) にして `menu_event_target(` で選ぶ(本文か、本文から呼ぶ menu.rs の
//!   関数に `menu_event_target(` がある)
//! - `handle_menu_open_click` は `is_view_choice_event(event)` で分け、4 つは `view_choice_target(` を通る宛先へ、ほかは
//!   今までどおり `focused_or_first_window(` へ
//! - `emit_to_focused`・`listen_*_state`・`handle_toggle_devtools_click` は `focused_or_first_window(` のまま(`view_choice_target(` を通らない)
//! - lib.rs の 4 項目の分岐は今のまま `menu::handle_menu_open_click(app_handle, menu::MENU_…_EVENT)`(main の
//!   acceptance_req56.rs の 8 `lib_rs_routes_mode_and_full_width_items_to_the_focused_window` がこれを固定している)
//!
//! ## 赤の源
//! `menu_event_target`・`view_choice_target`・`is_view_choice_event` が無いので、このバイナリはコンパイルで赤(未実装)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 指示の (b) は「lib.rs のその 4 項目をこの関数に向ける」だったが、main の既存のテスト acceptance_req56.rs の 8 が、その 4 項目の
//!   分岐が `handle_menu_open_click(` を呼ぶことを固定している(main のテストの期待は変えられない)。そこで推奨の案として、
//!   lib.rs の分岐は変えず、`handle_menu_open_click` の中で `is_view_choice_event(event)` によって宛先の選び方を分ける形にした。
//!   ふるまい(4 項目だけ Usage の窓を外した宛先・ほかは Usage が前なら何もしない)は指示どおり
//! - 純関数に切り出し、宛先の選び方は振る舞いで見る(`print_click_target` の acceptance_req38i.rs に倣う)。名前は指示の例
//!   (`view_choice_target_window`)から、AppHandle を取る包みの名前を空けて、純関数を `view_choice_target` とした。包みの名前は任意
//! - 印刷の窓が前のときの `menu_event_target` は、今までどおり後ろの文書の窓へ(要件38 追補i 契約3「focused_or_first_window とそれを
//!   使うほかのメニュー項目は不変」)。この件で変えるのは Usage の窓が前のときだけ
//! - `is_usage_window` の窓と文書の窓が同時に「フォーカスあり」と答えたとき(窓マネージャの揺れ)は、`print_click_target` と
//!   同じく Usage の窓が勝って None とした(後ろの窓の文書を変えない側に倒す)
//! - `is_view_choice_event` が真になるのは 4 つだけ: menu.rs の `pub const MENU_…_EVENT` を全部集めて、ほかの全部が偽であることを見る

use std::collections::BTreeSet;
use std::path::PathBuf;

use vellis_lib::agents::{is_agents_window, is_usage_window, AGENTS_WINDOW_LABEL, USAGE_WINDOW_LABEL};
use vellis_lib::menu::{
    is_view_choice_event, menu_event_target, view_choice_target, MENU_APPEARANCE_DARK_EVENT,
    MENU_APPEARANCE_LIGHT_EVENT, MENU_APPEARANCE_SYSTEM_EVENT, MENU_FORMAT_EVENT, MENU_RAW_SOURCE_EVENT,
    MENU_SAVE_EVENT, MENU_TOGGLE_FULL_WIDTH_EVENT, MENU_ZOOM_IN_EVENT,
};
use vellis_lib::print::is_print_window;

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const USAGE: &str = USAGE_WINDOW_LABEL;
const AGENTS: &str = AGENTS_WINDOW_LABEL;
const PRINT: &str = "print-01J9Q3XK0F8V2T6H4N1M5A7B9C";

#[test]
fn fixtures_are_what_they_claim() {
    assert!(is_usage_window(USAGE));
    assert!(is_agents_window(AGENTS) && !is_usage_window(AGENTS));
    assert!(is_print_window(PRINT) && !is_usage_window(PRINT));
    for label in ["main", "doc-2", "doc-3"] {
        assert!(!is_usage_window(label) && !is_print_window(label) && !is_agents_window(label), "{label} is a document window");
    }
}

/// 型: どちらも `print_click_target` と同じ `for<'a> fn(&[(&'a str, bool)]) -> Option<&'a str>`(コンパイル時の判定)。
#[test]
fn both_targets_have_the_contracted_signature() {
    let a: for<'a> fn(&[(&'a str, bool)]) -> Option<&'a str> = menu_event_target;
    let b: for<'a> fn(&[(&'a str, bool)]) -> Option<&'a str> = view_choice_target;
    let labels = ["main", "doc-2"];
    let (ta, tb) = {
        let windows = vec![(labels[0], false), (labels[1], true)];
        (a(&windows), b(&windows))
    };
    assert_eq!(ta, Some("doc-2"));
    assert_eq!(tb, Some("doc-2"));
    let c: fn(&str) -> bool = is_view_choice_event;
    let _ = c;
}

// ---------------------------------------------------------------------------
// (a) menu_event_target — Usage の窓が前なら何もしない(赤=未実装)
// ---------------------------------------------------------------------------

/// Usage の窓が前 → None(後ろの文書の窓へ送らない)。並びの位置によらない。
#[test]
fn ac104_r5_1_usage_in_front_sends_menu_events_nowhere() {
    assert_eq!(menu_event_target(&[("main", false), (USAGE, true)]), None);
    assert_eq!(menu_event_target(&[(USAGE, true), ("main", false)]), None);
    assert_eq!(menu_event_target(&[("main", false), ("doc-2", false), (USAGE, true), ("doc-3", false)]), None);
    assert_eq!(menu_event_target(&[(AGENTS, false), (USAGE, true)]), None, "nor to the Agents window behind it");
}

/// Usage の窓と文書の窓が両方「フォーカスあり」と答えても、Usage の窓が勝って None(print_click_target と同じ形)。
#[test]
fn ac104_r5_1_a_focused_usage_window_wins_over_a_focused_document_window() {
    assert_eq!(menu_event_target(&[("main", true), (USAGE, true)]), None);
    assert_eq!(menu_event_target(&[(USAGE, true), ("main", true)]), None);
}

/// Usage の窓だけ・空 → None。
#[test]
fn ac104_r5_1_only_the_usage_window_or_none_at_all_targets_nothing() {
    assert_eq!(menu_event_target(&[(USAGE, true)]), None);
    assert_eq!(menu_event_target(&[(USAGE, false)]), None);
    assert_eq!(menu_event_target(&[]), None);
}

/// 文書の窓が前 → その窓(Usage の窓が後ろにあっても)。
#[test]
fn ac104_r5_1_a_focused_document_window_is_the_target() {
    assert_eq!(menu_event_target(&[("main", true), (USAGE, false)]), Some("main"));
    assert_eq!(menu_event_target(&[(USAGE, false), ("main", false), ("doc-2", true)]), Some("doc-2"));
    assert_eq!(menu_event_target(&[("main", false), (AGENTS, true), (USAGE, false)]), Some(AGENTS));
}

/// どれにもフォーカスが無い(アプリが後ろ・About など)→ 印刷の窓でも Usage の窓でもない先頭(Usage の窓は落ちる先にならない)。
#[test]
fn ac104_r5_1_with_no_focus_the_first_window_that_is_neither_usage_nor_print() {
    assert_eq!(menu_event_target(&[(USAGE, false), ("main", false), ("doc-2", false)]), Some("main"));
    assert_eq!(menu_event_target(&[(PRINT, false), (USAGE, false), ("doc-2", false)]), Some("doc-2"));
    assert_eq!(menu_event_target(&[(PRINT, false), (USAGE, false)]), None);
}

/// 印刷の窓が前 → 今までどおり後ろの文書の窓(要件38 追補i 契約3。この件では変えない)。
#[test]
fn ac104_r5_1_a_print_window_in_front_keeps_its_old_target() {
    assert_eq!(menu_event_target(&[("main", false), (PRINT, true)]), Some("main"));
    assert_eq!(menu_event_target(&[(PRINT, true), (USAGE, false), ("doc-2", false)]), Some("doc-2"));
}

// ---------------------------------------------------------------------------
// (b) view_choice_target — Appearance と Toggle Full Width は Usage の窓を外して選ぶ(赤=未実装)
// ---------------------------------------------------------------------------

/// Usage の窓が前でも、後ろの文書の窓(先頭)へ。そこが localStorage に書き、Usage の窓は storage のイベントで追う。
#[test]
fn ac104_r5_1_view_choices_skip_the_usage_window_in_front() {
    assert_eq!(view_choice_target(&[("main", false), (USAGE, true)]), Some("main"));
    assert_eq!(view_choice_target(&[(USAGE, true), ("doc-1", false), ("doc-2", false)]), Some("doc-1"));
    assert_eq!(view_choice_target(&[("main", true), (USAGE, true)]), Some("main"));
}

/// 文書の窓が無ければ Agents の窓へ。
#[test]
fn ac104_r5_1_view_choices_fall_back_to_the_agents_window() {
    assert_eq!(view_choice_target(&[(USAGE, true), (AGENTS, false)]), Some(AGENTS));
}

/// フォーカスのある文書の窓があればそこ。印刷の窓は外す。
#[test]
fn ac104_r5_1_view_choices_prefer_the_focused_window_and_skip_print_windows() {
    assert_eq!(view_choice_target(&[("main", false), ("doc-2", true), (USAGE, false)]), Some("doc-2"));
    assert_eq!(view_choice_target(&[(PRINT, true), ("main", false)]), Some("main"));
    assert_eq!(view_choice_target(&[(PRINT, false), (USAGE, false), ("doc-2", false)]), Some("doc-2"));
}

/// Usage の窓と印刷の窓しか無い・空 → None(Usage の窓へは送らない。Usage の窓は listen できない)。
#[test]
fn ac104_r5_1_view_choices_never_go_to_the_usage_window() {
    assert_eq!(view_choice_target(&[(USAGE, true)]), None);
    assert_eq!(view_choice_target(&[(PRINT, false), (USAGE, true)]), None);
    assert_eq!(view_choice_target(&[]), None);
}

// ---------------------------------------------------------------------------
// (b) is_view_choice_event — 真は 4 つだけ(赤=未実装)
// ---------------------------------------------------------------------------

#[test]
fn ac104_r5_1_the_four_view_choice_events() {
    for event in [
        MENU_APPEARANCE_LIGHT_EVENT,
        MENU_APPEARANCE_DARK_EVENT,
        MENU_APPEARANCE_SYSTEM_EVENT,
        MENU_TOGGLE_FULL_WIDTH_EVENT,
    ] {
        assert!(is_view_choice_event(event), "{event} picks its window with view_choice_target");
    }
    for event in [MENU_SAVE_EVENT, MENU_FORMAT_EVENT, MENU_ZOOM_IN_EVENT, MENU_RAW_SOURCE_EVENT, "", "menu_appearance"] {
        assert!(!is_view_choice_event(event), "{event:?} is not a view choice: with the Usage window in front it goes nowhere");
    }
}

/// menu.rs の `pub const MENU_…_EVENT: &str = "…"` を全部集め、4 つのほかは全部偽(Save・Format・Zoom などの約 45 項目)。
#[test]
fn ac104_r5_1_no_other_menu_event_is_a_view_choice() {
    let code = menu_code();
    let mut values = BTreeSet::new();
    for line in code.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("pub const MENU_") {
            if let Some((name, value)) = rest.split_once(": &str = \"") {
                if name.ends_with("_EVENT") {
                    values.insert(value.trim_end_matches("\";").to_string());
                }
            }
        }
    }
    assert!(values.len() >= 40, "menu.rs's MENU_…_EVENT consts were collected: {values:?}");
    let four: BTreeSet<String> = [
        MENU_APPEARANCE_LIGHT_EVENT,
        MENU_APPEARANCE_DARK_EVENT,
        MENU_APPEARANCE_SYSTEM_EVENT,
        MENU_TOGGLE_FULL_WIDTH_EVENT,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    for value in &values {
        assert_eq!(
            is_view_choice_event(value),
            four.contains(value),
            "{value}: only the three Appearance modes and Toggle Full Width skip the Usage window; every other item does nothing \
             with the Usage window in front"
        );
    }
}

// ---------------------------------------------------------------------------
// 配線(ソース走査。AppHandle が要るので振る舞いでは見られない)
// ---------------------------------------------------------------------------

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

fn lib_code() -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join("src/lib.rs")).expect("src/lib.rs"))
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

fn fn_start(code: &str, name: &str) -> Option<usize> {
    [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
}

fn fn_body(code: &str, name: &str) -> String {
    let at = fn_start(code, name).unwrap_or_else(|| panic!("menu.rs must define `fn {name}`"));
    let params_open = code[at..].find('(').unwrap() + at;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 本文と、本文から呼ぶ menu.rs の関数を `depth` 段までたどってつなげたもの(同じ関数は 1 度だけ)。
fn body_with_callees(code: &str, name: &str, depth: usize) -> String {
    let mut seen = BTreeSet::new();
    seen.insert(name.to_string());
    let mut all = String::new();
    let mut frontier = vec![name.to_string()];
    for _ in 0..=depth {
        let mut next = Vec::new();
        for f in frontier {
            let body = fn_body(code, &f);
            let bytes = body.as_bytes();
            let mut i = 0;
            while i < bytes.len() {
                if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
                    let start = i;
                    while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                        i += 1;
                    }
                    let ident = &body[start..i];
                    if body[i..].starts_with('(') && fn_start(code, ident).is_some() && seen.insert(ident.to_string()) {
                        next.push(ident.to_string());
                    }
                } else {
                    i += 1;
                }
            }
            all.push('\n');
            all.push_str(&body);
        }
        frontier = next;
    }
    all
}

/// (a) `focused_or_first_window` は `menu_event_target(` で選ぶ(前が Usage の窓なら None)。`view_choice_target(` は通らない。
#[test]
fn ac104_r5_1_focused_or_first_window_goes_through_menu_event_target() {
    let code = menu_code();
    let body = body_with_callees(&code, "focused_or_first_window", 1);
    assert!(
        body.contains("menu_event_target("),
        "focused_or_first_window picks with menu_event_target (None with the Usage window in front): {body}"
    );
    assert!(!body.contains("view_choice_target("), "focused_or_first_window does not skip a Usage window in front: {body}");
}

/// (b) `handle_menu_open_click` は `is_view_choice_event(` で分け、4 つは `view_choice_target(` を通る宛先へ、ほかは
///     `focused_or_first_window(` へ。
#[test]
fn ac104_r5_1_handle_menu_open_click_splits_view_choices_from_the_rest() {
    let code = menu_code();
    let body = body_with_callees(&code, "handle_menu_open_click", 2);
    assert!(body.contains("is_view_choice_event("), "handle_menu_open_click tells the four view choices apart: {body}");
    assert!(body.contains("view_choice_target("), "the four view choices skip the Usage window (view_choice_target): {body}");
    assert!(
        body.contains("focused_or_first_window("),
        "every other item keeps focused_or_first_window (nothing with the Usage window in front): {body}"
    );
}

/// (b) ほかの宛先(Format・Panels などの `emit_to_focused`・メニューのチェックを合わせる `listen_*_state`・DevTools)は
///     `focused_or_first_window(` のままで、`view_choice_target(` を通らない。
#[test]
fn ac104_r5_1_other_routes_keep_focused_or_first_window() {
    let code = menu_code();
    for name in [
        "emit_to_focused",
        "listen_web_menu_state",
        "listen_raw_source_state",
        "listen_format_toolbar_state",
        "listen_spectrum_state",
        "listen_tab_state",
        "handle_toggle_devtools_click",
    ] {
        let body = body_with_callees(&code, name, 1);
        assert!(body.contains("focused_or_first_window("), "{name} keeps focused_or_first_window: {body}");
        assert!(
            !body.contains("view_choice_target(") && !body.contains("is_view_choice_event("),
            "{name} does not skip a Usage window in front (it would reach a hidden window behind it): {body}"
        );
    }
}

/// (b) lib.rs: 4 項目の分岐は `handle_menu_open_click` にそのイベントを渡す(acceptance_req56.rs の 8 と同じ形のまま)。
///     Save と Format ▸ は今までどおり `handle_menu_open_click` / `emit_to_focused`。
#[test]
fn ac104_r5_1_lib_rs_keeps_its_arms() {
    let lib = lib_code();
    let arm = |needle: &str| -> String {
        let pos = lib.find(needle).unwrap_or_else(|| panic!("lib.rs's on_menu_event must have `{needle}`"));
        let arrow = lib[pos..].find("=>").unwrap() + pos;
        let open = lib[arrow..].find('{').unwrap() + arrow;
        lib[open..=matching_close(&lib, open)].to_string()
    };
    for (id, event) in [
        ("menu::APPEARANCE_LIGHT_ITEM_ID", "menu::MENU_APPEARANCE_LIGHT_EVENT"),
        ("menu::APPEARANCE_DARK_ITEM_ID", "menu::MENU_APPEARANCE_DARK_EVENT"),
        ("menu::APPEARANCE_SYSTEM_ITEM_ID", "menu::MENU_APPEARANCE_SYSTEM_EVENT"),
        ("menu::TOGGLE_FULL_WIDTH_ITEM_ID", "menu::MENU_TOGGLE_FULL_WIDTH_EVENT"),
        ("menu::SAVE_ITEM_ID", "menu::MENU_SAVE_EVENT"),
    ] {
        let body = arm(&format!("id if id == {id} =>"));
        assert!(
            body.contains(&format!("menu::handle_menu_open_click(app_handle, {event})")),
            "{id}: menu::handle_menu_open_click(app_handle, {event}) ({body})"
        );
    }
    let format = arm("id if id.starts_with(menu::FORMAT_ITEM_ID_PREFIX) =>");
    assert!(format.contains("menu::emit_to_focused("), "Format ▸ keeps emit_to_focused ({format})");
}
