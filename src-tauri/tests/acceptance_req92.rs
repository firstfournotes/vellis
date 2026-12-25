//! 要件92 第1段(docs/requirements/req-92.md)— Rust の層(ネイティブメニュー): AC-92-18 の第1段分(契約21・契約4 の 2・6・契約6 の 1)。
//! View ▸ Show Left Sidebar(チェック・`Option + Command + [`)/ Show Right Sidebar(チェック・`Option + Command + ]`)/
//! View ▸ Panels ▸ Explorer / Recent Files / Search / Marks(開発用だけ)(チェック)・─・Reset Panel Layout。
//! 既存のショートカットと重ならない。メニューの英語(要件51)。
//!
//! muda のメニューはメインスレッドと `AppHandle` を要るので、acceptance_req91.rs / req90.rs / req80.rs と同じく
//! ソース(menu.rs / lib.rs)を走査し、`vellis_lib::menu` の `pub` な定数と純関数を直接呼ぶ。
//! フロント側は `src/lib/layout/side-layout-menu.acceptance.test.ts`(同じ綴りを両側から見る)。
//!
//! ## 固定する契約(implementer はこれに従う=test-writer 決定 2026-11-30)
//!
//! ```text
//! // --- src-tauri/src/menu.rs
//! pub const SHOW_LEFT_SIDEBAR_ITEM_ID: &str = "show-left-sidebar";      // View ▸ Show Left Sidebar(CheckMenuItem)
//! pub const SHOW_RIGHT_SIDEBAR_ITEM_ID: &str = "show-right-sidebar";    // View ▸ Show Right Sidebar(CheckMenuItem)
//! pub const SHOW_LEFT_SIDEBAR_ACCELERATOR: &str = "CmdOrCtrl+Alt+[";    // Option + Command + [
//! pub const SHOW_RIGHT_SIDEBAR_ACCELERATOR: &str = "CmdOrCtrl+Alt+]";   // Option + Command + ]
//! pub const MENU_SHOW_LEFT_SIDEBAR_EVENT: &str = "menu_show_left_sidebar";    // Rust → 前面の窓(payload 無し)
//! pub const MENU_SHOW_RIGHT_SIDEBAR_EVENT: &str = "menu_show_right_sidebar";
//! pub const PANELS_MENU_ID: &str = "panels";                            // View ▸ Panels ▸(Submenu::with_id_and_items)
//! pub const PANEL_ITEM_ID_PREFIX: &str = "panel:";                      // 各パネルのチェック項目の id の頭(alerts-kind: と同じ形)
//! pub const RESET_PANEL_LAYOUT_ITEM_ID: &str = "reset-panel-layout";
//! pub const MENU_TOGGLE_PANEL_EVENT: &str = "menu_toggle_panel";        // Rust → 前面の窓(payload = パネルの識別子)
//! pub const MENU_RESET_PANEL_LAYOUT_EVENT: &str = "menu_reset_panel_layout";
//! pub const SIDE_LAYOUT_STATE_EVENT: &str = "side_layout_state";        // 窓 → Rust { left_shown, right_shown, panels }
//! pub const PANEL_IDS: [&str; 4] = ["explorer", "recent-files", "find-in-folder", "marks"];   // 契約3 の表の順
//! pub fn panel_item_id(panel: &str) -> String;              // "panel:" + panel
//! pub fn panel_of_item_id(id: &str) -> Option<&str>;        // 逆。頭が違う・空・PANEL_IDS に無い → None
//! pub fn panel_menu_label(panel: &str) -> Option<&'static str>;  // Explorer / Recent Files / Search / Marks(契約21)。他は None
//! pub fn panel_default_shown(panel: &str) -> bool;          // explorer・recent-files は真、他は偽(契約3 の既定の表示=build 時のチェック)
//! fn panel_item<R: Runtime>(app: &AppHandle<R>, panel: &str) -> tauri::Result<CheckMenuItem<R>>;
//!   // CheckMenuItem::with_id(app, panel_item_id(panel), panel_menu_label(panel)…, true, panel_default_shown(panel), None::<&str>)
//! // build():
//!   let show_left_sidebar_item = CheckMenuItem::with_id(app, SHOW_LEFT_SIDEBAR_ITEM_ID, "Show Left Sidebar", true, true, Some(SHOW_LEFT_SIDEBAR_ACCELERATOR))?;
//!   let show_right_sidebar_item = CheckMenuItem::with_id(app, SHOW_RIGHT_SIDEBAR_ITEM_ID, "Show Right Sidebar", true, false, Some(SHOW_RIGHT_SIDEBAR_ACCELERATOR))?;
//!   let panel_explorer_item = panel_item(app, "explorer")?;  let panel_recent_files_item = panel_item(app, "recent-files")?;
//!   let panel_search_item = panel_item(app, "find-in-folder")?;  let panels_sep = PredefinedMenuItem::separator(app)?;
//!   let reset_panel_layout_item = MenuItem::with_id(app, RESET_PANEL_LAYOUT_ITEM_ID, "Reset Panel Layout", true, None::<&str>)?;
//!   let panels_menu = Submenu::with_id_and_items(app, PANELS_MENU_ID, "Panels", true,
//!       &[&panel_explorer_item, &panel_recent_files_item, &panel_search_item, &panels_sep, &reset_panel_layout_item])?;
//!   if crate::features::is_enabled(crate::features::AI_MARKS) { panels_menu.insert(&panel_item(app, "marks")?, 3)?; }   // 開発用だけ
//!   let view_sidebar_sep = PredefinedMenuItem::separator(app)?;
//!   // View は 21 項目: …, reload_file_item, view_reload_sep, show_left_sidebar_item, show_right_sidebar_item, panels_menu, view_sidebar_sep, appearance_menu, …
//! #[derive(serde::Deserialize)] struct SideLayoutState { left_shown: bool, right_shown: bool, panels: HashMap<String, bool> }
//! pub fn listen_side_layout_state(app: &AppHandle<Wry>);
//!   // app.listen(SIDE_LAYOUT_STATE_EVENT, …): 配置はアプリ全体で 1 つなので送り手の窓は見ない(alerts_state と同じ)。
//!   // Show Left / Right Sidebar の set_checked(left_shown / right_shown)・Panels の各項目の set_checked(panels[id])
//! // --- src-tauri/src/lib.rs
//!   setup: menu::listen_side_layout_state(app.handle()) を 1 回
//!   on_menu_event:
//!     id if id == menu::SHOW_LEFT_SIDEBAR_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_SHOW_LEFT_SIDEBAR_EVENT)
//!     id if id == menu::SHOW_RIGHT_SIDEBAR_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_SHOW_RIGHT_SIDEBAR_EVENT)
//!     id if id == menu::RESET_PANEL_LAYOUT_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_RESET_PANEL_LAYOUT_EVENT)
//!     id if let Some(panel) = menu::panel_of_item_id(id) => menu::emit_to_focused(app_handle, menu::MENU_TOGGLE_PANEL_EVENT, panel.to_string())
//!     (どれも revert_check_toggle は呼ばない: 窓が side_layout_state で知らせる値でチェックを合わせる=要件90 / 91 と同じ。数は 2 のまま)
//! ```
//!
//! ## 判断の記録(test-writer 2026-11-30)
//! - 置き場は Reload File の区切りの直後(タブの項目・Reload の次に「画面の部品の表示」が並び、その下に Appearance 以降の
//!   見た目の項目)。View は 17 → 21(show_left_sidebar_item・show_right_sidebar_item・panels_menu・view_sidebar_sep)。
//!   既存の View の並びを固定するテスト(req56 / 62a / 63 / 74_menu / 80 / 90 / 91)は要件92 の承認(2026-11-30)で改めた
//! - Show Left Sidebar は build 時にチェック(左は既定で開く)・Show Right Sidebar は印なし(右は既定で畳む)。以後は窓の報告で合わせる
//! - Panels の各項目は helper `panel_item` 1 か所で作る(alert_kind_item と同じ)。menu.rs の `CheckMenuItem::with_id(` は
//!   4 → 7(Show Left / Right Sidebar・panel_item)
//! - Marks の項目は開発用ビルド(`features::is_enabled(features::AI_MARKS)`)のときだけ足す(契約3「開発用ビルドだけ」)
//! - `[` / `]` は muda が `BracketLeft` / `BracketRight` に読む綴り(PREVIOUS_TAB_ACCELERATOR と同じ書き方)
//!
//! ## 実装前に赤になる理由
//! - `vellis_lib::menu` に SHOW_LEFT_SIDEBAR_ITEM_ID ほかが無い → このバイナリがコンパイルできない

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::str::FromStr;

use muda::accelerator::Accelerator;
use vellis_lib::menu::{
    panel_default_shown, panel_item_id, panel_menu_label, panel_of_item_id, MENU_RESET_PANEL_LAYOUT_EVENT,
    MENU_SHOW_LEFT_SIDEBAR_EVENT, MENU_SHOW_RIGHT_SIDEBAR_EVENT, MENU_TOGGLE_PANEL_EVENT, NEXT_TAB_ACCELERATOR,
    PANELS_MENU_ID, PANEL_IDS, PANEL_ITEM_ID_PREFIX, PREVIOUS_TAB_ACCELERATOR, RESET_PANEL_LAYOUT_ITEM_ID,
    SHOW_LEFT_SIDEBAR_ACCELERATOR, SHOW_LEFT_SIDEBAR_ITEM_ID, SHOW_RIGHT_SIDEBAR_ACCELERATOR,
    SHOW_RIGHT_SIDEBAR_ITEM_ID, SIDE_LAYOUT_STATE_EVENT,
};

// ---------------------------------------------------------------------------
// helpers — acceptance_req91.rs と同じ(コメントを落とし、括弧の対応で切り出す)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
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

fn menu_rs_code() -> String {
    strip_line_comments(include_str!("../src/menu.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
}

fn side_layout_menu_ts() -> String {
    read_source_or_empty("../src/lib/layout/side-layout-menu.ts")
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

fn balanced_call(code: &str, start: usize) -> &str {
    let open = code[start..].find('(').expect("call must have '('") + start;
    let close = matching_close(code, open);
    &code[start..=close]
}

fn first_string_literal(s: &str) -> Option<&str> {
    let a = s.find('"')? + 1;
    let b = s[a..].find('"')? + a;
    Some(&s[a..b])
}

fn arguments(call: &str) -> Vec<&str> {
    let open = call.find('(').expect("call must have '('");
    let inner = &call[open + 1..call.len() - 1];
    inner.split(',').map(str::trim).filter(|s| !s.is_empty()).collect()
}

fn last_argument(call: &str) -> String {
    arguments(call).last().map(|s| s.to_string()).unwrap_or_default()
}

fn submenu_call_with_label<'a>(code: &'a str, label: &str) -> Option<&'a str> {
    let mut search = 0;
    while let Some(rel) = code[search..].find("Submenu::with_") {
        let start = search + rel;
        let call = balanced_call(code, start);
        search = start + "Submenu::with_".len();
        if first_string_literal(call) == Some(label) {
            return Some(call);
        }
    }
    None
}

fn submenu_item_idents(call: &str) -> Vec<&str> {
    let slice_open = call.find("&[").expect("submenu must take an item slice");
    let slice_end = matching_close(call, slice_open + 1);
    call[slice_open + 2..slice_end]
        .split(',')
        .map(|s| s.trim().trim_start_matches('&'))
        .filter(|s| !s.is_empty())
        .collect()
}

/// The `<Kind>::with_id(` call that names `const_name` (`CheckMenuItem` or `MenuItem`). `MenuItem::with_id(` is matched
/// as a whole word, so a `CheckMenuItem::with_id(` call is not mistaken for a plain `MenuItem` one.
fn item_call_using<'a>(code: &'a str, kind: &str, const_name: &str) -> Option<&'a str> {
    let needle = format!("{kind}::with_id(");
    let mut search = 0;
    while let Some(rel) = code[search..].find(&needle) {
        let start = search + rel;
        search = start + needle.len();
        let preceded_by_ident = code[..start].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_');
        if preceded_by_ident {
            continue;
        }
        let call = balanced_call(code, start);
        if call.contains(const_name) {
            return Some(call);
        }
    }
    None
}

fn let_binding_before<'a>(code: &'a str, use_pos: usize, what: &str) -> &'a str {
    let let_pos = code[..use_pos]
        .rfind("let ")
        .unwrap_or_else(|| panic!("{what} must be used inside a let binding"));
    code[let_pos + 4..use_pos]
        .split(|c: char| c == '=' || c.is_whitespace())
        .find(|s| !s.is_empty())
        .expect("binding name after `let`")
}

fn item_binding(code: &str, kind: &str, const_name: &str) -> String {
    let call = item_call_using(code, kind, const_name).unwrap_or_else(|| panic!("menu.rs must build {kind}::with_id(… {const_name} …)"));
    let use_pos = call.as_ptr() as usize - code.as_ptr() as usize;
    let_binding_before(code, use_pos, const_name).to_string()
}

fn separator_bindings(code: &str) -> BTreeSet<&str> {
    code.match_indices("PredefinedMenuItem::separator(")
        .map(|(pos, _)| let_binding_before(code, pos, "PredefinedMenuItem::separator"))
        .collect()
}

fn str_const<'a>(code: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("pub const {name}: &str = \"");
    let start = code.find(&needle)? + needle.len();
    let end = code[start..].find('"')? + start;
    Some(&code[start..end])
}

fn fn_decl_start(code: &str, name: &str) -> Option<usize> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    code.find(&paren).or_else(|| code.find(&generic))
}

fn fn_body(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name).unwrap_or_else(|| panic!("source must define `fn {name}(` (or `fn {name}<`)"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn on_menu_event_block(code: &str) -> &str {
    let start = code.find("on_menu_event(").expect("lib.rs must call on_menu_event");
    balanced_call(code, start)
}

/// The body of the match arm whose guard names `needle` (e.g. `menu::SHOW_LEFT_SIDEBAR_ITEM_ID` or `menu::panel_of_item_id`).
fn menu_arm_body<'a>(block: &'a str, needle: &str) -> &'a str {
    let pos = block
        .find(needle)
        .unwrap_or_else(|| panic!("on_menu_event must dispatch {needle}"));
    let arrow = block[pos..].find("=>").expect("match arm must have =>") + pos;
    let open = block[arrow..].find('{').expect("arm body must be a block") + arrow;
    let close = matching_close(block, open);
    &block[open..=close]
}

fn menu_rs_string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_str = false;
    let mut chars = code.chars();
    while let Some(c) = chars.next() {
        if in_str {
            match c {
                '\\' => {
                    cur.push(c);
                    if let Some(next) = chars.next() {
                        cur.push(next);
                    }
                }
                '"' => {
                    out.push(std::mem::take(&mut cur));
                    in_str = false;
                }
                _ => cur.push(c),
            }
        } else if c == '"' {
            in_str = true;
        }
    }
    out
}

fn ts_string_const(src: &str, name: &str) -> String {
    let marker = format!("export const {name}");
    let at = src
        .find(&marker)
        .unwrap_or_else(|| panic!("src/lib/layout/side-layout-menu.ts must `{marker}` (AC-92-18)"));
    let rest = &src[at + marker.len()..];
    let eq = rest.find('=').expect("`=` after the const name");
    let after = rest[eq + 1..].trim_start();
    let quote = after.chars().next().expect("a quoted string");
    assert!(quote == '\'' || quote == '"' || quote == '`', "{name} must be a string literal, got {after:?}");
    let body = &after[quote.len_utf8()..];
    let end = body.find(quote).expect("closing quote");
    body[..end].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn is_ascii_english(s: &str) -> bool {
    s.chars().all(|c| c.is_ascii() || c == '…' || c == '▸')
}

// 要件92 第1段で改めた(2026-11-30 由谷承認): Reload File の区切りの直後に Show Left Sidebar・Show Right Sidebar・Panels ▸・区切り線。17 → 21。
// 要件92 第2段で改めた(2026-11-30 由谷承認): OS のタブをやめ、先頭の show_tab_bar_item・show_all_tabs_item・view_tab_sep を外した(契約17)。21 → 18。
// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約21): サイドバーの組の直後に Split Right / Split Down / 区切り線(`view_split_sep`)。18 → 21・区切り線 4 → 5。
// 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): Split Down の直後に `maximize_group_item`(View ▸ Maximize Group)。21 → 22・区切り線 5 のまま。
const EXPECTED_VIEW: [&str; 23] = [
    "reload_file_item",
    "view_reload_sep",
    "show_left_sidebar_item",
    "show_right_sidebar_item",
    "panels_menu",
    "view_sidebar_sep",
    "split_right_item",
    "split_down_item",
    "maximize_group_item",
    // 要件96 段階1 で改めた(2026-12-06 要件側更新の承認 1): View ▸ Branches は Maximize Group の直後。22 → 23。
    "branches_item",
    "view_split_sep",
    "appearance_menu",
    "toggle_full_width_item",
    "raw_source_item",
    "show_format_toolbar_item",
    "alerts_menu",
    "show_spectrum_item",
    "view_chrome_sep",
    "zoom_in_item",
    "zoom_out_item",
    "actual_size_item",
    "view_sep",
    "toggle_devtools",
];

// 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md 契約1 の 2): Search の後に tmux。5 → 6(Marks は今までどおり flag の下で insert)。
// 要件102 ステージ1 で改めた(2026-12-10 由谷承認 1・docs/requirements/req-102.md 契約1): Search の後・tmux の前に Agents。6 → 7。
// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): Agents と tmux を Sessions 1 つに。7 → 6。前= …panel_search_item, panel_agents_item, panel_tmux_item, panels_sep…
const EXPECTED_PANELS: [&str; 6] = [
    "panel_explorer_item",
    "panel_recent_files_item",
    "panel_search_item",
    "panel_sessions_item",
    "panels_sep",
    "reset_panel_layout_item",
];

// ---------------------------------------------------------------------------
// AC-92-18 — 定数(契約21)
// ---------------------------------------------------------------------------

/// 1. 定数は値固定で、menu.rs に `pub const … &str` で宣言されている。
#[test]
fn ac92_18_constants_are_fixed() {
    assert_eq!(SHOW_LEFT_SIDEBAR_ITEM_ID, "show-left-sidebar");
    assert_eq!(SHOW_RIGHT_SIDEBAR_ITEM_ID, "show-right-sidebar");
    assert_eq!(SHOW_LEFT_SIDEBAR_ACCELERATOR, "CmdOrCtrl+Alt+[");
    assert_eq!(SHOW_RIGHT_SIDEBAR_ACCELERATOR, "CmdOrCtrl+Alt+]");
    assert_eq!(MENU_SHOW_LEFT_SIDEBAR_EVENT, "menu_show_left_sidebar");
    assert_eq!(MENU_SHOW_RIGHT_SIDEBAR_EVENT, "menu_show_right_sidebar");
    assert_eq!(PANELS_MENU_ID, "panels");
    assert_eq!(PANEL_ITEM_ID_PREFIX, "panel:");
    assert_eq!(RESET_PANEL_LAYOUT_ITEM_ID, "reset-panel-layout");
    assert_eq!(MENU_TOGGLE_PANEL_EVENT, "menu_toggle_panel");
    assert_eq!(MENU_RESET_PANEL_LAYOUT_EVENT, "menu_reset_panel_layout");
    assert_eq!(SIDE_LAYOUT_STATE_EVENT, "side_layout_state");
    // 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md 契約1): 5 行目 tmux。
    // 要件102 ステージ1 で改めた(2026-12-10 由谷承認 1・docs/requirements/req-102.md 契約1): tmux の前に agents。
    // 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): agents・tmux を sessions 1 つに。前= …marks, agents, tmux。
    assert_eq!(PANEL_IDS, ["explorer", "recent-files", "find-in-folder", "marks", "sessions"]);

    let code = menu_rs_code();
    for (name, value) in [
        ("SHOW_LEFT_SIDEBAR_ITEM_ID", "show-left-sidebar"),
        ("SHOW_RIGHT_SIDEBAR_ITEM_ID", "show-right-sidebar"),
        ("SHOW_LEFT_SIDEBAR_ACCELERATOR", "CmdOrCtrl+Alt+["),
        ("SHOW_RIGHT_SIDEBAR_ACCELERATOR", "CmdOrCtrl+Alt+]"),
        ("MENU_SHOW_LEFT_SIDEBAR_EVENT", "menu_show_left_sidebar"),
        ("MENU_SHOW_RIGHT_SIDEBAR_EVENT", "menu_show_right_sidebar"),
        ("PANELS_MENU_ID", "panels"),
        ("PANEL_ITEM_ID_PREFIX", "panel:"),
        ("RESET_PANEL_LAYOUT_ITEM_ID", "reset-panel-layout"),
        ("MENU_TOGGLE_PANEL_EVENT", "menu_toggle_panel"),
        ("MENU_RESET_PANEL_LAYOUT_EVENT", "menu_reset_panel_layout"),
        ("SIDE_LAYOUT_STATE_EVENT", "side_layout_state"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\";`");
    }
}

/// 2. 識別子の往復: panel_item_id / panel_of_item_id。登録簿に無い・頭が違う・空は None。
#[test]
fn ac92_18_panel_item_ids_round_trip_for_the_registry_only() {
    for panel in PANEL_IDS {
        let id = panel_item_id(panel);
        assert_eq!(id, format!("panel:{panel}"));
        assert!(id.starts_with(PANEL_ITEM_ID_PREFIX));
        assert_eq!(panel_of_item_id(&id), Some(panel), "{id} must map back to {panel}");
    }
    for other in ["panel:", "panel:outline", "panels", "show-left-sidebar", "reset-panel-layout", "", "explorer", "alerts-kind:note"] {
        assert_eq!(panel_of_item_id(other), None, "{other:?} is not a panel item id");
    }
    let ids: BTreeSet<String> = PANEL_IDS.iter().map(|p| panel_item_id(p)).collect();
    // 要件102 ステージ1 で改めた(2026-12-10 由谷承認 1・docs/requirements/req-102.md 契約1): agents を足して 6。
    // 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): sessions 1 つで 5。前= 6。
    assert_eq!(ids.len(), 5, "the five ids are distinct");
    assert!(!ids.contains(RESET_PANEL_LAYOUT_ITEM_ID));
    assert!(!ids.contains(PANELS_MENU_ID));
}

/// 3. メニューの英語名(契約21): Explorer / Recent Files / Search / Marks。他は None。既定の表示(契約3): explorer・recent-files だけ真。
#[test]
fn ac92_18_panel_menu_labels_and_default_shown_follow_the_table() {
    assert_eq!(panel_menu_label("explorer"), Some("Explorer"));
    assert_eq!(panel_menu_label("recent-files"), Some("Recent Files"));
    assert_eq!(panel_menu_label("find-in-folder"), Some("Search"));
    assert_eq!(panel_menu_label("marks"), Some("Marks"));
    // 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): tmux・agents の項目は無く、Sessions 1 つ。前= panel_menu_label("tmux") == Some("tmux")。
    assert_eq!(panel_menu_label("sessions"), Some("Sessions"));
    assert_eq!(panel_menu_label("tmux"), None);
    assert_eq!(panel_menu_label("agents"), None);
    assert_eq!(panel_menu_label("outline"), None);
    assert_eq!(panel_menu_label(""), None);
    for panel in PANEL_IDS {
        assert!(is_ascii_english(panel_menu_label(panel).unwrap()), "English label (requirement #51)");
    }
    assert!(panel_default_shown("explorer"));
    assert!(panel_default_shown("recent-files"));
    assert!(!panel_default_shown("find-in-folder"));
    assert!(!panel_default_shown("marks"));
    // 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): 前= panel_default_shown("tmux") が真。後= sessions が既定で表示・tmux と agents は表に無い(偽)。
    assert!(panel_default_shown("sessions"));
    assert!(!panel_default_shown("tmux"));
    assert!(!panel_default_shown("agents"));
    assert!(!panel_default_shown("outline"));
}

// ---------------------------------------------------------------------------
// AC-92-18 — ショートカット(契約6 の 1・契約21)
// ---------------------------------------------------------------------------

/// 4. `Option + Command + [` / `]` は muda が parse でき、互いに別で、Show Previous / Next Tab(Shift + Command + [ / ])とも別。
#[test]
fn ac92_18_sidebar_accelerators_parse_and_differ_from_the_tab_keys() {
    let left = Accelerator::from_str(SHOW_LEFT_SIDEBAR_ACCELERATOR)
        .unwrap_or_else(|e| panic!("SHOW_LEFT_SIDEBAR_ACCELERATOR {SHOW_LEFT_SIDEBAR_ACCELERATOR:?} must parse: {e}"));
    let right = Accelerator::from_str(SHOW_RIGHT_SIDEBAR_ACCELERATOR)
        .unwrap_or_else(|e| panic!("SHOW_RIGHT_SIDEBAR_ACCELERATOR {SHOW_RIGHT_SIDEBAR_ACCELERATOR:?} must parse: {e}"));
    assert_eq!(left, Accelerator::from_str("CmdOrCtrl+Alt+BracketLeft").expect("parses"), "Option + Command + [");
    assert_eq!(right, Accelerator::from_str("CmdOrCtrl+Alt+BracketRight").expect("parses"), "Option + Command + ]");
    assert_ne!(left, right);
    assert_ne!(left, Accelerator::from_str(PREVIOUS_TAB_ACCELERATOR).expect("parses"), "not Shift + Command + [");
    assert_ne!(right, Accelerator::from_str(NEXT_TAB_ACCELERATOR).expect("parses"), "not Shift + Command + ]");
    assert_ne!(left, Accelerator::from_str("CmdOrCtrl+B").expect("parses"), "Command + B stays bold (要件74・判断 (g))");
}

/// 5. 既存のショートカットと重ならない(acceptance_req60 / req90 と同じ集め方): menu.rs の `+` を含む文字列リテラルを全部 parse し、
///    どの 2 つも別。左右の鍵はそれぞれちょうど 1 回登録される。
#[test]
fn ac92_18_accelerators_do_not_collide_and_each_is_registered_once() {
    let code = menu_rs_code();
    let all: Vec<(String, Accelerator)> = menu_rs_string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok().map(|a| (s, a)))
        .collect();
    let left = Accelerator::from_str(SHOW_LEFT_SIDEBAR_ACCELERATOR).expect("parses");
    let right = Accelerator::from_str(SHOW_RIGHT_SIDEBAR_ACCELERATOR).expect("parses");
    assert_eq!(all.iter().filter(|(_, a)| *a == left).count(), 1, "Option + Command + [ exactly once in menu.rs");
    assert_eq!(all.iter().filter(|(_, a)| *a == right).count(), 1, "Option + Command + ] exactly once in menu.rs");
    for (i, (raw_a, acc_a)) in all.iter().enumerate() {
        for (raw_b, acc_b) in all.iter().skip(i + 1) {
            assert!(acc_a != acc_b, "duplicate accelerator in menu.rs: '{raw_a}' collides with '{raw_b}'");
        }
    }
}

/// 6. Panels の項目と Reset Panel Layout にショートカットは無い(契約21 の表= —)。
#[test]
fn ac92_18_panels_items_have_no_shortcut() {
    let code = menu_rs_code();
    let reset = item_call_using(&code, "MenuItem", "RESET_PANEL_LAYOUT_ITEM_ID").expect("menu.rs must build Reset Panel Layout");
    assert!(last_argument(reset).starts_with("None"), "no accelerator on Reset Panel Layout: {reset}");
    let body = fn_body(&code, "panel_item");
    let call_start = body.find("CheckMenuItem::with_id(").expect("panel_item builds a CheckMenuItem");
    let call = balanced_call(&body, call_start);
    assert!(last_argument(call).starts_with("None"), "no accelerator on a panel item: {call}");
    for line in code.lines().filter(|l| l.contains("panel_item(") || l.contains("RESET_PANEL_LAYOUT_ITEM_ID")) {
        assert!(!line.contains("ACCELERATOR"), "no accelerator constant near the Panels items: {line}");
    }
}

// ---------------------------------------------------------------------------
// AC-92-18 — View の並びと項目の作り(契約21・ソース走査)
// ---------------------------------------------------------------------------

/// 7. View は 22 項目で、Reload File の区切りの直後に Show Left Sidebar / Show Right Sidebar / Panels ▸ / 区切り線。
///    (要件92 第2段で改めた: 先頭の OS のタブの 3 項目は無い。21 → 18・区切り線 5 → 4)
///    (要件92 第3段a で改めた=2026-11-30 由谷承認・契約21: サイドバーの組の直後に Split Right / Split Down / 区切り線。18 → 21・区切り線 4 → 5。Appearance は +9)
#[test]
fn ac92_18_view_menu_holds_the_sidebar_items_right_after_reload_file() {
    let code = menu_rs_code();
    let view = submenu_call_with_label(&code, "View").expect("menu.rs must build a \"View\" submenu");
    let idents = submenu_item_idents(view);
    assert_eq!(idents, EXPECTED_VIEW, "the View menu must hold exactly these 23 entries in this order: found {idents:?}");
    let separators = separator_bindings(&code);
    for sep in ["view_reload_sep", "view_sidebar_sep", "view_split_sep", "view_chrome_sep", "view_sep"] {
        assert!(separators.contains(sep), "`{sep}` must be a `PredefinedMenuItem::separator` binding (separators: {separators:?})");
    }
    assert_eq!(idents.iter().filter(|i| separators.contains(**i)).count(), 5, "View has 5 separators");
    let reload_at = idents.iter().position(|i| *i == "reload_file_item").expect("Reload File in View");
    assert_eq!(idents.get(reload_at + 2), Some(&"show_left_sidebar_item"), "right after Reload File's separator");
    assert_eq!(idents.get(reload_at + 3), Some(&"show_right_sidebar_item"));
    assert_eq!(idents.get(reload_at + 4), Some(&"panels_menu"));
    assert!(separators.contains(idents[reload_at + 5]), "a separator closes the sidebar group");
    // 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): Maximize Group が Split Down の直後に入り、Appearance は +10。
    // 要件96 で改めた(2026-12-06 由谷承認 1): Branches が Maximize Group の直後に入り、Appearance は +11。
    assert_eq!(idents.get(reload_at + 11), Some(&"appearance_menu"), "Appearance follows the split group (the look items stay together)");
}

/// 8. Show Left Sidebar = `CheckMenuItem::with_id(app, SHOW_LEFT_SIDEBAR_ITEM_ID, "Show Left Sidebar", true, true, Some(SHOW_LEFT_SIDEBAR_ACCELERATOR))`
///    (既定=左は開いているので印あり)。Show Right Sidebar は同じ形で印なし(既定=右は畳む)。
#[test]
fn ac92_18_show_sidebar_items_are_check_items_with_the_accelerators() {
    let code = menu_rs_code();
    let left = item_call_using(&code, "CheckMenuItem", "SHOW_LEFT_SIDEBAR_ITEM_ID").expect("menu.rs must build a CheckMenuItem with SHOW_LEFT_SIDEBAR_ITEM_ID");
    assert_eq!(first_string_literal(left), Some("Show Left Sidebar"));
    assert!(squash(left).contains(",true,true,"), "enabled and checked at build (the left side is open by default): {left}");
    assert_eq!(last_argument(left), "Some(SHOW_LEFT_SIDEBAR_ACCELERATOR)");
    assert_eq!(item_binding(&code, "CheckMenuItem", "SHOW_LEFT_SIDEBAR_ITEM_ID"), "show_left_sidebar_item");

    let right = item_call_using(&code, "CheckMenuItem", "SHOW_RIGHT_SIDEBAR_ITEM_ID").expect("menu.rs must build a CheckMenuItem with SHOW_RIGHT_SIDEBAR_ITEM_ID");
    assert_eq!(first_string_literal(right), Some("Show Right Sidebar"));
    assert!(squash(right).contains(",true,false,"), "enabled and unchecked at build (the right side is collapsed by default): {right}");
    assert_eq!(last_argument(right), "Some(SHOW_RIGHT_SIDEBAR_ACCELERATOR)");
    assert_eq!(item_binding(&code, "CheckMenuItem", "SHOW_RIGHT_SIDEBAR_ITEM_ID"), "show_right_sidebar_item");

    assert!(item_call_using(&code, "MenuItem", "SHOW_LEFT_SIDEBAR_ITEM_ID").is_none(), "not also a plain MenuItem");
    assert!(item_call_using(&code, "MenuItem", "SHOW_RIGHT_SIDEBAR_ITEM_ID").is_none(), "not also a plain MenuItem");
}

/// 9. Panels = `Submenu::with_id_and_items(app, PANELS_MENU_ID, "Panels", true, &[explorer, recent-files, search, ─, Reset Panel Layout])`。
///    各項目は helper `panel_item(app, "<id>")` で作り、Reset は `MenuItem::with_id(app, RESET_PANEL_LAYOUT_ITEM_ID, "Reset Panel Layout", true, None::<&str>)`。
#[test]
fn ac92_18_panels_submenu_is_built_with_its_id_and_the_five_entries() {
    let code = menu_rs_code();
    let panels = submenu_call_with_label(&code, "Panels").expect("menu.rs must build a \"Panels\" submenu");
    assert!(panels.starts_with("Submenu::with_id_and_items("), "Panels has an id (found through it from listen_side_layout_state): {panels}");
    let args = arguments(panels);
    assert_eq!(args.get(1), Some(&"PANELS_MENU_ID"), "the id is the constant: {args:?}");
    let idents = submenu_item_idents(panels);
    assert_eq!(idents, EXPECTED_PANELS, "Panels must hold exactly these 6 entries in this order: found {idents:?}");
    assert!(separator_bindings(&code).contains("panels_sep"), "`panels_sep` must be a separator binding");
    let use_pos = panels.as_ptr() as usize - code.as_ptr() as usize;
    assert_eq!(let_binding_before(&code, use_pos, "Panels submenu"), "panels_menu");

    for (binding, panel) in [("panel_explorer_item", "explorer"), ("panel_recent_files_item", "recent-files"), ("panel_search_item", "find-in-folder"), ("panel_sessions_item", "sessions")] {
        // 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): 前= ("panel_agents_item", "agents")・("panel_tmux_item", "tmux")。
        let needle = format!("let {binding} = panel_item(app, \"{panel}\")");
        assert!(squash(&code).contains(&squash(&needle)), "menu.rs must bind `{needle}?;`");
    }

    let reset = item_call_using(&code, "MenuItem", "RESET_PANEL_LAYOUT_ITEM_ID").expect("menu.rs must build Reset Panel Layout");
    assert!(reset.starts_with("MenuItem::with_id("), "Reset Panel Layout is a plain MenuItem: {reset}");
    assert_eq!(first_string_literal(reset), Some("Reset Panel Layout"));
    assert!(squash(reset).contains(",true,"), "enabled: {reset}");
    assert_eq!(item_binding(&code, "MenuItem", "RESET_PANEL_LAYOUT_ITEM_ID"), "reset_panel_layout_item");
}

/// 10. `panel_item` は CheckMenuItem を 1 つ作る helper: id は `panel_item_id(panel)`・ラベルは `panel_menu_label(panel)`・
///     印は `panel_default_shown(panel)`。menu.rs の `CheckMenuItem::with_id(` は 7 つ(Raw Source・Show Formatting Toolbar・
///     alert_kind_item・Show Audio Spectrum・Show Left Sidebar・Show Right Sidebar・panel_item)。
#[test]
fn ac92_18_panel_item_helper_builds_the_check_items_from_the_pure_functions() {
    let code = menu_rs_code();
    let body = fn_body(&code, "panel_item");
    assert_eq!(body.matches("CheckMenuItem::with_id(").count(), 1, "panel_item builds exactly one CheckMenuItem");
    assert!(body.contains("panel_item_id("), "the id comes from panel_item_id: {body}");
    assert!(body.contains("panel_menu_label("), "the label comes from panel_menu_label: {body}");
    assert!(body.contains("panel_default_shown("), "the initial check comes from panel_default_shown: {body}");
    // 要件94 で更新(2026-12-04 由谷承認): Window ▸ Agents も CheckMenuItem。7 → 8。
    // Issue #970 で改めた(2026-12-10 11:56 由谷承認): View ▸ Appearance ▸ Terminal の 3 項目の helper `terminal_theme_item` も CheckMenuItem。8 → 9。
    assert_eq!(
        code.matches("CheckMenuItem::with_id(").count(),
        9,
        "Raw Source, Show Formatting Toolbar, alert_kind_item, Show Audio Spectrum, Show Left Sidebar, Show Right Sidebar, panel_item, Window ▸ Agents (要件94) and terminal_theme_item (Issue #970) are the only CheckMenuItems"
    );
}

/// 11. Marks の項目は開発用ビルドだけ(契約3): `panel_item(app, "marks")` は `features::is_enabled(features::AI_MARKS)` の下。
#[test]
fn ac92_18_marks_panel_item_is_added_only_when_ai_marks_is_enabled() {
    let code = menu_rs_code();
    let at = squash(&code).find(&squash("panel_item(app, \"marks\")"));
    assert!(at.is_some(), "menu.rs must build the Marks panel item with panel_item(app, \"marks\")");
    let squashed = squash(&code);
    let at = at.unwrap();
    let mut from = at.saturating_sub(300);
    while !squashed.is_char_boundary(from) {
        from += 1;
    }
    let before = &squashed[from..at];
    assert!(before.contains("is_enabled("), "the Marks item must be guarded by features::is_enabled: …{before}");
    assert!(before.contains("AI_MARKS"), "the guard asks for AI_MARKS: …{before}");
    assert!(!EXPECTED_PANELS.contains(&"panel_marks_item"), "Marks is not in the fixed slice (it is inserted when the flag is on)");
}

/// 12. ラベルの英語(要件51)はそれぞれ 1 つのリテラル。
#[test]
fn ac92_18_labels_are_english_literals_spelled_once() {
    let code = menu_rs_code();
    let literals = menu_rs_string_literals(&code);
    for label in ["Show Left Sidebar", "Show Right Sidebar", "Panels", "Reset Panel Layout"] {
        assert_eq!(literals.iter().filter(|s| s.as_str() == label).count(), 1, "one label literal for {label:?}");
        assert!(is_ascii_english(label));
    }
    // 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (a)・契約1・AC-111-1): 前= …"Marks", "tmux"。後= …"Marks", "Sessions"。
    for label in ["Explorer", "Recent Files", "Search", "Marks", "Sessions"] {
        assert!(literals.iter().any(|s| s.as_str() == label), "panel_menu_label carries {label:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-92-18 — lib.rs の配線(契約21・契約4 の 2)
// ---------------------------------------------------------------------------

/// 13. on_menu_event: Show Left / Right Sidebar と Reset Panel Layout は前面の窓へ(handle_menu_open_click)。Panels の各項目は
///     `panel_of_item_id(id)` で受けて `emit_to_focused(app_handle, menu::MENU_TOGGLE_PANEL_EVENT, panel)`。revert_check_toggle は増えない。
#[test]
fn ac92_18_lib_rs_dispatches_the_items_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);

    for (item, event) in [
        ("SHOW_LEFT_SIDEBAR_ITEM_ID", "MENU_SHOW_LEFT_SIDEBAR_EVENT"),
        ("SHOW_RIGHT_SIDEBAR_ITEM_ID", "MENU_SHOW_RIGHT_SIDEBAR_EVENT"),
        ("RESET_PANEL_LAYOUT_ITEM_ID", "MENU_RESET_PANEL_LAYOUT_EVENT"),
    ] {
        let arm = menu_arm_body(block, &format!("menu::{item}"));
        let expected = format!("menu::handle_menu_open_click(app_handle, menu::{event})");
        assert!(squash(arm).contains(&squash(&expected)), "the {item} arm must call {expected}: {arm}");
        assert!(!arm.contains("revert_check_toggle("), "no revert: the window answers with side_layout_state ({item}): {arm}");
        assert_eq!(block.matches(&format!("menu::{item}")).count(), 1, "on_menu_event dispatches {item} exactly once");
    }

    let arm = menu_arm_body(block, "menu::panel_of_item_id(");
    assert!(arm.contains("menu::emit_to_focused("), "the Panels arm emits to the focused window: {arm}");
    assert!(arm.contains("menu::MENU_TOGGLE_PANEL_EVENT"), "… the toggle-panel event: {arm}");
    assert!(!arm.contains("revert_check_toggle("), "no revert on a panel item: {arm}");
    // 要件94 で更新(2026-12-04 由谷承認): Window ▸ Agents の腕も revert_check_toggle を呼ぶ。2 → 3。
    assert_eq!(block.matches("revert_check_toggle(").count(), 3, "Raw Source, Show Formatting Toolbar and Window ▸ Agents (要件94) are the only reverting arms");
}

/// 14. setup は `menu::listen_side_layout_state(app.handle())` を 1 回。menu.rs の `listen_side_layout_state` は SIDE_LAYOUT_STATE_EVENT を
///     listen し、Show Left / Right Sidebar と Panels の各項目の set_checked を窓の報告(left_shown / right_shown / panels)に合わせる。
#[test]
fn ac92_18_side_layout_state_sets_the_checks_app_wide() {
    let lib = lib_rs_code();
    assert_eq!(lib.matches("menu::listen_side_layout_state(app.handle())").count(), 1, "lib.rs setup subscribes the side layout state once");

    let code = menu_rs_code();
    let body = fn_body(&code, "listen_side_layout_state");
    assert!(body.contains("SIDE_LAYOUT_STATE_EVENT"), "listens to SIDE_LAYOUT_STATE_EVENT: {body}");
    assert!(body.contains("set_checked("), "moves the check marks: {body}");
    assert!(body.contains("SHOW_LEFT_SIDEBAR_ITEM_ID"), "… of Show Left Sidebar: {body}");
    assert!(body.contains("SHOW_RIGHT_SIDEBAR_ITEM_ID"), "… of Show Right Sidebar: {body}");
    assert!(body.contains("panel_item_id(") || body.contains("PANEL_ITEM_ID_PREFIX"), "… of the Panels items: {body}");
    assert!(!body.contains("raw_check_applies("), "the layout is app-wide: any window's report applies (no front-window filter): {body}");

    let state_struct_at = code.find("struct SideLayoutState").expect("menu.rs must declare struct SideLayoutState (serde::Deserialize)");
    let state_struct = balanced_call_braces(&code, state_struct_at);
    for field in ["left_shown", "right_shown", "panels"] {
        assert!(state_struct.contains(field), "SideLayoutState has `{field}`: {state_struct}");
    }
    let derive_at = code[..state_struct_at].rfind("#[derive(").expect("SideLayoutState has a derive");
    assert!(code[derive_at..state_struct_at].contains("Deserialize"), "SideLayoutState derives serde::Deserialize");
}

/// `struct Name { … }` の宣言(開き波括弧から対応する閉じ波括弧まで)。
fn balanced_call_braces(code: &str, start: usize) -> &str {
    let open = code[start..].find('{').expect("struct must have a body") + start;
    let close = matching_close(code, open);
    &code[start..=close]
}

// ---------------------------------------------------------------------------
// AC-92-18 — フロントとの綴りの一致
// ---------------------------------------------------------------------------

/// 15. `src/lib/layout/side-layout-menu.ts` の 5 つのイベント名は menu.rs と同じ綴り。
#[test]
fn ac92_18_frontend_event_names_match_menu_rs() {
    let ts = side_layout_menu_ts();
    assert!(!ts.is_empty(), "src/lib/layout/side-layout-menu.ts must exist (AC-92-18)");
    assert_eq!(ts_string_const(&ts, "MENU_SHOW_LEFT_SIDEBAR_EVENT"), MENU_SHOW_LEFT_SIDEBAR_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_SHOW_RIGHT_SIDEBAR_EVENT"), MENU_SHOW_RIGHT_SIDEBAR_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_TOGGLE_PANEL_EVENT"), MENU_TOGGLE_PANEL_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_RESET_PANEL_LAYOUT_EVENT"), MENU_RESET_PANEL_LAYOUT_EVENT);
    assert_eq!(ts_string_const(&ts, "SIDE_LAYOUT_STATE_EVENT"), SIDE_LAYOUT_STATE_EVENT);
}

/// 16. 登録簿の識別子は TS(`src/lib/layout/panel-registry.ts`)と同じ 4 つ(契約3)。
#[test]
fn ac92_18_panel_ids_match_the_frontend_registry() {
    let ts = read_source_or_empty("../src/lib/layout/panel-registry.ts");
    assert!(!ts.is_empty(), "src/lib/layout/panel-registry.ts must exist (AC-92-1)");
    for panel in PANEL_IDS {
        assert!(ts.contains(&format!("'{panel}'")), "panel-registry.ts must know '{panel}'");
    }
}
