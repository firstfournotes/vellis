//! 要件104 ステージ1 見直し 6 回目(2026-12-14 loop-item が直すと決めた指摘 1・important)の受け入れテスト —
//! **Usage の窓が前のとき、muda が反転したチェック印が元に戻らない**。
//!
//! 起きていたこと: 080b040f で、Usage の窓が前ならメニューのイベントを送らない(`menu_event_target` が None)形にした。
//! ところが View ▸ Show Left Sidebar・Show Right Sidebar・View ▸ Panels の各項目・View ▸ Alerts の種類の各項目・
//! View ▸ Show Audio Spectrum は CheckMenuItem で、`revert_check_toggle` を呼ばず、受け取った窓の報告
//! (side_layout_state・alerts_state・spectrum_state)で印を合わせ直す前提(要件92 契約21・要件90 判断 5・要件91 契約11)。
//! 宛先が None だと誰も報告しないので、muda が反転した印だけが残る(サイドバー・Panels・Alerts は文書の窓に戻っても誤ったまま)。
//! Raw Source・Show Formatting Toolbar・Window ▸ Agents は lib.rs の腕が先に revert_check_toggle を呼ぶので問題ない。
//!
//! ## 決めた直し方(2026-12-14 loop-item)
//! 宛先が None のとき(Usage の窓が前のときなど)、押された CheckMenuItem の `revert_check_toggle(app_handle, id)` を呼んで
//! muda の反転を戻す。宛先の選び方(`menu_event_target`・`view_choice_target`・`is_view_choice_event`)は変えない。
//!
//! ## 実装への約束(このテストが固定する公開の形)
//! ```ignore
//! // src-tauri/src/menu.rs
//! /// 押された項目 `item_id` の muda の反転を、宛先が無いので戻すか(純関数)。`windows` は `menu_event_target` と同じ
//! /// (label, focused) の一覧(`app.windows()` の順)。真になるのは、`item_id` が窓の報告で印を合わせ直す CheckMenuItem
//! /// (SHOW_LEFT_SIDEBAR_ITEM_ID・SHOW_RIGHT_SIDEBAR_ITEM_ID・panel_item_id(PANEL_IDS の各々)・alert_kind_item_id(ALERT_KINDS の
//! /// 各々)・SHOW_SPECTRUM_ITEM_ID)で、かつ `menu_event_target(windows)` が None のときだけ。
//! pub fn should_revert_unsent_check(item_id: &str, windows: &[(&str, bool)]) -> bool;
//! ```
//! 配線(ソース走査で見る):
//! - lib.rs の on_menu_event の 5 つの腕(Show Left Sidebar・Show Right Sidebar・Show Audio Spectrum・`panel_of_item_id(`・
//!   `alert_kind_of_item_id(`)のそれぞれから、腕が呼ぶ menu.rs の関数を 3 段までたどった中に、`should_revert_unsent_check(` と
//!   `revert_check_toggle(` を同じ本文に持ち、`should_revert_unsent_check(` が先に来る関数がある(押された項目を、宛先が無い
//!   ときだけ戻す)
//! - `revert_check_toggle(` は menu.rs の側に置き、腕の本文には書かない(main の acceptance_req92.rs の 13・acceptance_req91.rs の 6・
//!   acceptance_req90.rs の 11・acceptance_req74_menu_check_revert.rs の B4 が、この 5 つの腕に `revert_check_toggle(` が無いこと
//!   と、on_menu_event の中の `revert_check_toggle(` が 3 つであることを固定している)。例: 腕に
//!   `menu::revert_unsent_check(app_handle, id);` のような 1 行を足し、menu.rs のその関数が窓の一覧を作って
//!   `should_revert_unsent_check(id, &focus)` なら `revert_check_toggle(app, id)`。または `handle_menu_open_click`・
//!   `emit_to_focused` の中で宛先が None のとき項目の id を求めて戻す(どちらでもよい)
//!
//! ## 赤の源
//! `should_revert_unsent_check` が無いので、このバイナリはコンパイルで赤(未実装)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 指示の例(`should_revert_unsent_check(event_id) -> bool`)から、宛先が None かどうかも純関数の中で決めるよう、窓の一覧を
//!   引数に足した(`menu_event_target` と同じ一覧を渡す)。宛先の判定を振る舞いで固定でき、走査は「呼んでいるか」だけで済む
//! - 引数はイベントでなく項目の id にした(Panels と Alerts の種類はイベントが 1 つで、どの項目かは id にしか無い。
//!   revert_check_toggle も id を取る)
//! - Raw Source・Show Formatting Toolbar・Window ▸ Agents は偽に固定した(腕が先に戻しているので、もう一度戻すと反転が残る)。
//!   チェックでない項目(Save・Show All Alerts など)と Appearance・Toggle Full Width(view_choice_target で送る)も偽
//! - 宛先が None なら、Usage の窓が前でなくても(窓が 1 つも無い・印刷の窓しか無い)真にした(誰も報告しないのは同じで、
//!   戻すのが正しい)。宛先がある(Agents の窓が前を含む)ときは偽(今までどおり窓の報告で合わせる)
//! - main の既存のテストとは食い違わない(上の配線の 2 つ目)。このブランチの acceptance_req104_usage_menu_target.rs とも
//!   食い違わない(`ac104_r5_1_lib_rs_keeps_its_arms` は Appearance・Toggle Full Width・Save・Format の腕だけを見る。
//!   `ac104_r5_1_other_routes_keep_focused_or_first_window` は emit_to_focused などが view_choice_target を通らないことを見る。
//!   この直しは menu_event_target だけを使う)

use std::collections::BTreeSet;
use std::path::PathBuf;

use vellis_lib::agents::{AGENTS_WINDOW_LABEL, USAGE_WINDOW_LABEL};
use vellis_lib::menu::{
    alert_kind_item_id, menu_event_target, panel_item_id, should_revert_unsent_check, AGENTS_ITEM_ID, ALERT_KINDS,
    APPEARANCE_DARK_ITEM_ID, APPEARANCE_LIGHT_ITEM_ID, APPEARANCE_SYSTEM_ITEM_ID, FORMAT_ITEM_ID_PREFIX,
    HIDE_ALL_ALERTS_ITEM_ID, PANEL_IDS, PANEL_ITEM_ID_PREFIX, ALERT_KIND_ITEM_ID_PREFIX, RAW_SOURCE_ITEM_ID,
    RESET_PANEL_LAYOUT_ITEM_ID, SAVE_ITEM_ID, SHOW_ALL_ALERTS_ITEM_ID, SHOW_FORMAT_TOOLBAR_ITEM_ID,
    SHOW_LEFT_SIDEBAR_ITEM_ID, SHOW_RIGHT_SIDEBAR_ITEM_ID, SHOW_SPECTRUM_ITEM_ID, TOGGLE_FULL_WIDTH_ITEM_ID,
    ZOOM_IN_ITEM_ID,
};

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------

const USAGE: &str = USAGE_WINDOW_LABEL;
const AGENTS: &str = AGENTS_WINDOW_LABEL;
const PRINT: &str = "print-01J9Q3XK0F8V2T6H4N1M5A7B9C";

/// 窓の報告で印を合わせ直す CheckMenuItem の全部(5 種)。
fn report_checked_items() -> Vec<String> {
    let mut ids = vec![
        SHOW_LEFT_SIDEBAR_ITEM_ID.to_string(),
        SHOW_RIGHT_SIDEBAR_ITEM_ID.to_string(),
        SHOW_SPECTRUM_ITEM_ID.to_string(),
    ];
    ids.extend(PANEL_IDS.iter().map(|panel| panel_item_id(panel)));
    ids.extend(ALERT_KINDS.iter().map(|kind| alert_kind_item_id(kind)));
    ids
}

/// 宛先が無い窓の並び(menu_event_target が None)。
fn no_target_layouts() -> Vec<Vec<(&'static str, bool)>> {
    vec![
        vec![("main", false), (USAGE, true)],
        vec![(USAGE, true), ("main", false), ("doc-2", false)],
        vec![("main", true), (USAGE, true)],
        vec![(AGENTS, false), (USAGE, true)],
        vec![(USAGE, true)],
        vec![(PRINT, true)],
        vec![],
    ]
}

/// 宛先がある窓の並び(menu_event_target が Some)。
fn target_layouts() -> Vec<Vec<(&'static str, bool)>> {
    vec![
        vec![("main", true), (USAGE, false)],
        vec![(USAGE, false), ("main", false), ("doc-2", true)],
        vec![("main", false), ("doc-2", false)],
        vec![(PRINT, true), ("main", false)],
        vec![(AGENTS, true), (USAGE, false)],
        vec![("main", true)],
    ]
}

#[test]
fn fixtures_are_what_they_claim() {
    for windows in no_target_layouts() {
        assert_eq!(menu_event_target(&windows), None, "{windows:?} has no target");
    }
    for windows in target_layouts() {
        assert!(menu_event_target(&windows).is_some(), "{windows:?} has a target");
    }
    assert_eq!(report_checked_items().len(), 3 + PANEL_IDS.len() + ALERT_KINDS.len());
}

/// 型: `fn(&str, &[(&str, bool)]) -> bool`(コンパイル時の判定)。
#[test]
fn should_revert_unsent_check_has_the_contracted_signature() {
    let f: fn(&str, &[(&str, bool)]) -> bool = should_revert_unsent_check;
    let _ = f;
}

// ---------------------------------------------------------------------------
// 振る舞い — 宛先が無いときだけ、窓の報告で合わせる 5 種の印を戻す(赤=未実装)
// ---------------------------------------------------------------------------

/// Usage の窓が前(宛先が無い)→ 5 種のどの項目も戻す。
#[test]
fn ac104_r6_1_with_the_usage_window_in_front_the_flipped_check_is_reverted() {
    let usage_in_front = [("main", false), (USAGE, true)];
    for id in report_checked_items() {
        assert!(
            should_revert_unsent_check(&id, &usage_in_front),
            "{id}: with the Usage window in front no window answers with its state, so muda's flip is undone"
        );
    }
}

/// 宛先が無いどの並びでも(Usage の窓が前・印刷の窓しか無い・窓が無い)戻す。
#[test]
fn ac104_r6_1_any_click_that_goes_nowhere_reverts_the_check() {
    for windows in no_target_layouts() {
        for id in report_checked_items() {
            assert!(should_revert_unsent_check(&id, &windows), "{id} with {windows:?}: nothing was sent, so the flip is undone");
        }
    }
}

/// 宛先がある(文書の窓・Agents の窓が前・アプリが後ろでも最初の文書の窓)→ 戻さない(窓の報告で合わせる=要件92 契約21 など)。
#[test]
fn ac104_r6_1_a_click_that_reaches_a_window_leaves_the_check_to_its_report() {
    for windows in target_layouts() {
        for id in report_checked_items() {
            assert!(
                !should_revert_unsent_check(&id, &windows),
                "{id} with {windows:?}: the window answers with its state, which sets the check (no revert)"
            );
        }
    }
}

/// 宛先の判定は menu_event_target と同じ(view_choice_target ではない)。
#[test]
fn ac104_r6_1_the_target_is_the_one_menu_event_target_picks() {
    let mut layouts = no_target_layouts();
    layouts.extend(target_layouts());
    for windows in layouts {
        for id in report_checked_items() {
            assert_eq!(
                should_revert_unsent_check(&id, &windows),
                menu_event_target(&windows).is_none(),
                "{id} with {windows:?}"
            );
        }
    }
}

/// ほかの項目は、宛先が無くても戻さない。Raw Source・Show Formatting Toolbar・Window ▸ Agents は腕が先に戻すので、
/// もう一度戻すと反転が残る。チェックでない項目と、view_choice_target で送る Appearance・Toggle Full Width も対象外。
#[test]
fn ac104_r6_1_no_other_item_is_reverted() {
    let format_bold = format!("{FORMAT_ITEM_ID_PREFIX}bold");
    let others = [
        RAW_SOURCE_ITEM_ID,
        SHOW_FORMAT_TOOLBAR_ITEM_ID,
        AGENTS_ITEM_ID,
        SAVE_ITEM_ID,
        ZOOM_IN_ITEM_ID,
        SHOW_ALL_ALERTS_ITEM_ID,
        HIDE_ALL_ALERTS_ITEM_ID,
        RESET_PANEL_LAYOUT_ITEM_ID,
        APPEARANCE_LIGHT_ITEM_ID,
        APPEARANCE_DARK_ITEM_ID,
        APPEARANCE_SYSTEM_ITEM_ID,
        TOGGLE_FULL_WIDTH_ITEM_ID,
        format_bold.as_str(),
        "",
    ];
    let bogus_panel = format!("{PANEL_ITEM_ID_PREFIX}bogus");
    let bogus_kind = format!("{ALERT_KIND_ITEM_ID_PREFIX}bogus");
    let mut layouts = no_target_layouts();
    layouts.extend(target_layouts());
    for windows in layouts {
        for id in others.iter().copied().chain([bogus_panel.as_str(), bogus_kind.as_str(), PANEL_ITEM_ID_PREFIX]) {
            assert!(!should_revert_unsent_check(id, &windows), "{id:?} with {windows:?} is not reverted here");
        }
    }
}

// ---------------------------------------------------------------------------
// 配線(ソース走査。AppHandle が要るので振る舞いでは見られない)(赤=未実装)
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

/// `text` の中で `name(` の形で呼ばれる識別子のうち、menu.rs に定義のあるもの(`menu::name(` も含む)。
fn menu_callees(text: &str, menu: &str) -> Vec<String> {
    let bytes = text.as_bytes();
    let mut found = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let ident = &text[start..i];
            if text[i..].starts_with('(') && fn_start(menu, ident).is_some() {
                found.push(ident.to_string());
            }
        } else {
            i += 1;
        }
    }
    found
}

/// 腕の本文と、そこから呼ぶ menu.rs の関数を `depth` 段までたどった本文の一覧(同じ関数は 1 度だけ)。
fn arm_and_callee_bodies(arm: &str, menu: &str, depth: usize) -> Vec<(String, String)> {
    let mut bodies = vec![("<the arm>".to_string(), arm.to_string())];
    let mut seen = BTreeSet::new();
    let mut frontier = menu_callees(arm, menu);
    for _ in 0..depth {
        let mut next = Vec::new();
        for name in frontier {
            if !seen.insert(name.clone()) {
                continue;
            }
            let body = fn_body(menu, &name);
            next.extend(menu_callees(&body, menu));
            bodies.push((name, body));
        }
        frontier = next;
    }
    bodies
}

/// on_menu_event の中で、`needle` を条件に持つ腕の本文(`{` から `}` まで)。
fn menu_arm(lib: &str, needle: &str) -> String {
    let start = lib.find("on_menu_event(").expect("lib.rs must call on_menu_event");
    let pos = lib[start..].find(needle).unwrap_or_else(|| panic!("lib.rs's on_menu_event must have an arm for `{needle}`")) + start;
    let arrow = lib[pos..].find("=>").expect("match arm must have =>") + pos;
    let open = lib[arrow..].find('{').expect("arm body must be a block") + arrow;
    lib[open..=matching_close(lib, open)].to_string()
}

/// 5 つの腕(窓の報告で印を合わせ直す CheckMenuItem)。
const REPORT_CHECKED_ARMS: [&str; 5] = [
    "menu::SHOW_LEFT_SIDEBAR_ITEM_ID",
    "menu::SHOW_RIGHT_SIDEBAR_ITEM_ID",
    "menu::SHOW_SPECTRUM_ITEM_ID",
    "menu::panel_of_item_id(",
    "menu::alert_kind_of_item_id(",
];

/// 5 つの腕のそれぞれから、`should_revert_unsent_check(` で確かめてから `revert_check_toggle(` で戻す menu.rs の関数に届く。
#[test]
fn ac104_r6_1_each_report_checked_arm_reverts_the_check_when_nothing_was_sent() {
    let lib = lib_code();
    let menu = menu_code();
    for needle in REPORT_CHECKED_ARMS {
        let arm = menu_arm(&lib, needle);
        let bodies = arm_and_callee_bodies(&arm, &menu, 3);
        let guarded = bodies.iter().find(|(_, body)| {
            match (body.find("should_revert_unsent_check("), body.find("revert_check_toggle(")) {
                (Some(check), Some(revert)) => check < revert,
                _ => false,
            }
        });
        let names: Vec<&str> = bodies.iter().map(|(name, _)| name.as_str()).collect();
        assert!(
            guarded.is_some(),
            "{needle}: the arm (or a menu.rs function it reaches within 3 calls) asks should_revert_unsent_check(…) and then \
             calls revert_check_toggle(…) for the clicked item, so a click that goes nowhere (the Usage window in front) does \
             not leave muda's flip on the check. Reached: {names:?}\narm: {arm}"
        );
    }
}

/// 戻す呼び出しは menu.rs の側に置く(腕の本文に `revert_check_toggle(` を書かない。main の acceptance_req92.rs の 13 などが
/// この 5 つの腕と on_menu_event の中の数=3 を固定している)。
#[test]
fn ac104_r6_1_the_arms_themselves_do_not_call_revert_check_toggle() {
    let lib = lib_code();
    for needle in REPORT_CHECKED_ARMS {
        let arm = menu_arm(&lib, needle);
        assert!(
            !arm.contains("revert_check_toggle("),
            "{needle}: the revert lives in menu.rs (behind should_revert_unsent_check), not in the arm: {arm}"
        );
    }
}

/// `should_revert_unsent_check` は宛先を `menu_event_target(` で決める(view_choice_target ではない)。
#[test]
fn ac104_r6_1_should_revert_unsent_check_uses_menu_event_target() {
    let menu = menu_code();
    let body = fn_body(&menu, "should_revert_unsent_check");
    assert!(body.contains("menu_event_target("), "the click goes nowhere exactly when menu_event_target is None: {body}");
    assert!(!body.contains("view_choice_target("), "not the Appearance / Toggle Full Width target: {body}");
}
