//! 要件92 第3段a(docs/requirements/req-92.md)— Rust の層: AC-92-18 の第3段分(契約21 の「段 3」の行=View ▸ Split Right / Split Down・
//! Window ▸ Focus Group 1〜9 / Left / Right / Above / Below)・契約11 の 3 のメニューの灰色(tab_state)・AC-92-19 の複数のグループの URI の集合。
//!
//! muda のメニューはメインスレッドと `AppHandle` を要るので、acceptance_req92b.rs と同じくソース(menu.rs / lib.rs)を走査し、
//! `vellis_lib::menu` の `pub` な定数と関数を直接読む。フロント側の綴りは `src/lib/layout/tab-menu.ts`・`src/lib/layout/tab-state.ts`。
//!
//! ## 固定する契約(implementer はこれに従う=test-writer 決定 2026-12-03)
//!
//! ```text
//! // --- src-tauri/src/menu.rs
//! pub const SPLIT_RIGHT_ITEM_ID: &str = "split-right";                    // View ▸ Split Right
//! pub const SPLIT_RIGHT_ACCELERATOR: &str = "CmdOrCtrl+Backslash";        // Command + \
//! pub const MENU_SPLIT_RIGHT_EVENT: &str = "menu_split_right";            // Rust → 前面の窓(payload 無し)
//! pub const SPLIT_DOWN_ITEM_ID: &str = "split-down";                      // View ▸ Split Down
//! pub const SPLIT_DOWN_ACCELERATOR: &str = "CmdOrCtrl+Shift+Backslash";   // Shift + Command + \(要件62 の Show All Tabs から回す)
//! pub const MENU_SPLIT_DOWN_EVENT: &str = "menu_split_down";
//! pub const FOCUS_GROUP_ITEM_ID_PREFIX: &str = "focus-group:";            // Window ▸ Focus Group N の id = "focus-group:N"
//! pub fn focus_group_item_id(n: u8) -> String;                            // format!("{FOCUS_GROUP_ITEM_ID_PREFIX}{n}")
//! pub fn focus_group_of_item_id(id: &str) -> Option<u8>;                  // "focus-group:3" → Some(3)。1〜9 以外・別の id → None
//! pub fn focus_group_accelerator(n: u8) -> String;                        // format!("CmdOrCtrl+{n}")= Command + N
//! pub const MENU_FOCUS_GROUP_EVENT: &str = "menu_focus_group";            // payload = N(u8)
//! pub const FOCUS_GROUP_LEFT_ITEM_ID: &str = "focus-group-left";          // Window ▸ Focus Group Left
//! pub const FOCUS_GROUP_RIGHT_ITEM_ID: &str = "focus-group-right";
//! pub const FOCUS_GROUP_ABOVE_ITEM_ID: &str = "focus-group-above";
//! pub const FOCUS_GROUP_BELOW_ITEM_ID: &str = "focus-group-below";
//! pub const FOCUS_GROUP_LEFT_ACCELERATOR: &str = "CmdOrCtrl+Alt+Left";    // Option + Command + 矢印
//! pub const FOCUS_GROUP_RIGHT_ACCELERATOR: &str = "CmdOrCtrl+Alt+Right";
//! pub const FOCUS_GROUP_ABOVE_ACCELERATOR: &str = "CmdOrCtrl+Alt+Up";
//! pub const FOCUS_GROUP_BELOW_ACCELERATOR: &str = "CmdOrCtrl+Alt+Down";
//! pub const FOCUS_GROUP_DIRECTIONS: [&str; 4] = ["left", "right", "above", "below"];   // payload の綴り(TS の NeighborDirection と同じ)
//! pub fn focus_group_direction_of_item_id(id: &str) -> Option<&'static str>;   // FOCUS_GROUP_LEFT_ITEM_ID → Some("left") …。別の id → None
//! pub const MENU_FOCUS_GROUP_DIRECTION_EVENT: &str = "menu_focus_group_direction";   // payload = "left" | "right" | "above" | "below"
//! // build():
//! //   let split_right_item = MenuItem::with_id(app, SPLIT_RIGHT_ITEM_ID, "Split Right", true, Some(SPLIT_RIGHT_ACCELERATOR))?;
//! //   let split_down_item = MenuItem::with_id(app, SPLIT_DOWN_ITEM_ID, "Split Down", true, Some(SPLIT_DOWN_ACCELERATOR))?;
//! //   let view_split_sep = PredefinedMenuItem::separator(app)?;
//! //   View = [reload_file_item, view_reload_sep, show_left_sidebar_item, show_right_sidebar_item, panels_menu, view_sidebar_sep,
//! //           split_right_item, split_down_item, view_split_sep, appearance_menu, toggle_full_width_item, raw_source_item,
//! //           show_format_toolbar_item, alerts_menu, show_spectrum_item, view_chrome_sep, zoom_in_item, zoom_out_item, actual_size_item,
//! //           view_sep, toggle_devtools]   (18 → 21・区切り線 4 → 5)
//! //   fn focus_group_item(app: &AppHandle<Wry>, n: u8) -> tauri::Result<MenuItem<Wry>>
//! //       = MenuItem::with_id(app, focus_group_item_id(n), format!("Focus Group {n}"), true, Some(focus_group_accelerator(n)))
//! //   let focus_group_left_item = MenuItem::with_id(app, FOCUS_GROUP_LEFT_ITEM_ID, "Focus Group Left", true, Some(FOCUS_GROUP_LEFT_ACCELERATOR))?;   (Right / Above / Below も同じ形)
//! //   let group_sep = PredefinedMenuItem::separator(app)?;  let direction_sep = PredefinedMenuItem::separator(app)?;
//! //   let window_menu = Submenu::with_id_and_items(app, WINDOW_MENU_ID, "Window", true,
//! //       &[&minimize, &tab_sep, &previous_tab_item, &next_tab_item, &move_tab_to_new_window_item, &group_sep])?;   (5 → 6)
//! //   for n in 1..=9 { window_menu.append(&focus_group_item(app, n)?)?; }                                         (Focus Group 1〜9 を順に)
//! //   window_menu.append_items(&[&direction_sep, &focus_group_left_item, &focus_group_right_item, &focus_group_above_item, &focus_group_below_item])?;
//! // listen_tab_state(契約11 の 3): struct TabState { label, move_tab_to_new_window, split_right: bool, split_down: bool }。
//! //   前面の窓の報告で find_menu_item(&menu, SPLIT_RIGHT_ITEM_ID) / SPLIT_DOWN_ITEM_ID の set_enabled(state.split_right / split_down)
//! //   (Move Tab to New Window と同じ経路。新しい command は足さない)
//! // --- src-tauri/src/lib.rs on_menu_event:
//! //   id if id == menu::SPLIT_RIGHT_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_SPLIT_RIGHT_EVENT)
//! //   id if id == menu::SPLIT_DOWN_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_SPLIT_DOWN_EVENT)
//! //   id if let Some(n) = menu::focus_group_of_item_id(id) => menu::emit_to_focused(app_handle, menu::MENU_FOCUS_GROUP_EVENT, n)
//! //   id if let Some(direction) = menu::focus_group_direction_of_item_id(id) => menu::emit_to_focused(app_handle, menu::MENU_FOCUS_GROUP_DIRECTION_EVENT, direction)
//! // --- src/lib/layout/tab-menu.ts: MENU_SPLIT_RIGHT_EVENT / MENU_SPLIT_DOWN_EVENT / MENU_FOCUS_GROUP_EVENT / MENU_FOCUS_GROUP_DIRECTION_EVENT(同じ綴り)
//! // --- src/lib/layout/tab-state.ts: TabState に split_right / split_down(同じ綴り)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-03)
//! - Focus Group 1〜9 は Window に平らに 9 行(VS Code と同じ)。サブメニューにしない(Command + N の鍵がメニューに見える)
//! - Focus Group N は id の前置き `focus-group:` + N(View ▸ Panels の `panel:` と同じ作り)。クリックは N を payload に前面の窓へ
//!   (`emit_to_focused`。Panels・Format と同じ)。Split は payload 無し(`handle_menu_open_click`)
//! - View の Split Right / Split Down はサイドバーの組の直後・Appearance の前(「見え方の並び」の中で、領域の形 → 見た目の順)
//! - Option + Command + 矢印は muda では `CmdOrCtrl+Alt+Left` 等。macOS の Mission Control(Control + 矢印)とは重ならない
//! - 最小の大きさで分割できないときの灰色は tab_state の報告に `split_right` / `split_down` を足す(新しい command を増やさない)
//!
//! ## 実装前に赤になる理由
//! - `vellis_lib::menu` に SPLIT_RIGHT_ITEM_ID ほかの定数・`focus_group_item_id` ほかの関数が無い → このバイナリがコンパイルできない

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use muda::accelerator::Accelerator;
use tauri::test::MockRuntime;
use tempfile::TempDir;

use vellis_lib::fs::registry::FileProviderRegistry;
use vellis_lib::fs::uri::Uri;
use vellis_lib::menu::{
    focus_group_accelerator, focus_group_direction_of_item_id, focus_group_item_id, focus_group_of_item_id,
    FOCUS_GROUP_ABOVE_ACCELERATOR, FOCUS_GROUP_ABOVE_ITEM_ID, FOCUS_GROUP_BELOW_ACCELERATOR, FOCUS_GROUP_BELOW_ITEM_ID,
    FOCUS_GROUP_DIRECTIONS, FOCUS_GROUP_ITEM_ID_PREFIX, FOCUS_GROUP_LEFT_ACCELERATOR, FOCUS_GROUP_LEFT_ITEM_ID,
    FOCUS_GROUP_RIGHT_ACCELERATOR, FOCUS_GROUP_RIGHT_ITEM_ID, MENU_FOCUS_GROUP_DIRECTION_EVENT, MENU_FOCUS_GROUP_EVENT,
    MENU_SPLIT_DOWN_EVENT, MENU_SPLIT_RIGHT_EVENT, MOVE_TAB_TO_NEW_WINDOW_ITEM_ID, PANEL_ITEM_ID_PREFIX, SPLIT_DOWN_ACCELERATOR,
    SPLIT_DOWN_ITEM_ID, SPLIT_RIGHT_ACCELERATOR, SPLIT_RIGHT_ITEM_ID, TAB_STATE_EVENT,
};
use vellis_lib::session::document::DocumentSession;
use vellis_lib::watch::hub::{DocumentCoordinator, WindowId};
use vellis_lib::window::manager::{WindowArgs, WindowManager};

// ---------------------------------------------------------------------------
// helpers — acceptance_req92b.rs と同じ
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {}", path.display(), e))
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

/// `<Kind>::with_id(` で `const_name` を使う呼び出し(`MenuItem::with_id(` は単語として一致させる)。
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
    let let_pos = code[..use_pos].rfind("let ").unwrap_or_else(|| panic!("{what} must be used inside a let binding"));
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

fn menu_arm_body<'a>(block: &'a str, needle: &str) -> &'a str {
    let pos = block.find(needle).unwrap_or_else(|| panic!("on_menu_event must dispatch {needle}"));
    let arrow = block[pos..].find("=>").expect("match arm must have =>") + pos;
    let open = block[arrow..].find('{').expect("arm body must be a block") + arrow;
    let close = matching_close(block, open);
    &block[open..=close]
}

fn string_literals(code: &str) -> Vec<String> {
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
    let at = src.find(&marker).unwrap_or_else(|| panic!("the TS module must `{marker}`"));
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

// 要件92 第3段a: サイドバーの組の直後に Split Right / Split Down / 区切り線。18 → 21・区切り線 4 → 5。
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

// 要件92 第3段a: Move Tab to New Window の後に区切り線(group_sep)。Focus Group 1〜9 と向きの 4 項目はその後に append する。
const EXPECTED_WINDOW: [&str; 6] = ["minimize", "tab_sep", "previous_tab_item", "next_tab_item", "move_tab_to_new_window_item", "group_sep"];

// ---------------------------------------------------------------------------
// AC-92-18 — 定数(契約21 段 3)
// ---------------------------------------------------------------------------

/// 1. 定数は値固定で、menu.rs に `pub const … &str` で宣言されている。
#[test]
fn ac92_18_stage3_constants_are_fixed() {
    assert_eq!(SPLIT_RIGHT_ITEM_ID, "split-right");
    assert_eq!(SPLIT_RIGHT_ACCELERATOR, "CmdOrCtrl+Backslash");
    assert_eq!(MENU_SPLIT_RIGHT_EVENT, "menu_split_right");
    assert_eq!(SPLIT_DOWN_ITEM_ID, "split-down");
    assert_eq!(SPLIT_DOWN_ACCELERATOR, "CmdOrCtrl+Shift+Backslash");
    assert_eq!(MENU_SPLIT_DOWN_EVENT, "menu_split_down");
    assert_eq!(FOCUS_GROUP_ITEM_ID_PREFIX, "focus-group:");
    assert_eq!(MENU_FOCUS_GROUP_EVENT, "menu_focus_group");
    assert_eq!(FOCUS_GROUP_LEFT_ITEM_ID, "focus-group-left");
    assert_eq!(FOCUS_GROUP_RIGHT_ITEM_ID, "focus-group-right");
    assert_eq!(FOCUS_GROUP_ABOVE_ITEM_ID, "focus-group-above");
    assert_eq!(FOCUS_GROUP_BELOW_ITEM_ID, "focus-group-below");
    assert_eq!(FOCUS_GROUP_LEFT_ACCELERATOR, "CmdOrCtrl+Alt+Left");
    assert_eq!(FOCUS_GROUP_RIGHT_ACCELERATOR, "CmdOrCtrl+Alt+Right");
    assert_eq!(FOCUS_GROUP_ABOVE_ACCELERATOR, "CmdOrCtrl+Alt+Up");
    assert_eq!(FOCUS_GROUP_BELOW_ACCELERATOR, "CmdOrCtrl+Alt+Down");
    assert_eq!(FOCUS_GROUP_DIRECTIONS, ["left", "right", "above", "below"]);
    assert_eq!(MENU_FOCUS_GROUP_DIRECTION_EVENT, "menu_focus_group_direction");

    let code = menu_rs_code();
    for (name, value) in [
        ("SPLIT_RIGHT_ITEM_ID", "split-right"),
        ("SPLIT_RIGHT_ACCELERATOR", "CmdOrCtrl+Backslash"),
        ("MENU_SPLIT_RIGHT_EVENT", "menu_split_right"),
        ("SPLIT_DOWN_ITEM_ID", "split-down"),
        ("SPLIT_DOWN_ACCELERATOR", "CmdOrCtrl+Shift+Backslash"),
        ("MENU_SPLIT_DOWN_EVENT", "menu_split_down"),
        ("FOCUS_GROUP_ITEM_ID_PREFIX", "focus-group:"),
        ("MENU_FOCUS_GROUP_EVENT", "menu_focus_group"),
        ("FOCUS_GROUP_LEFT_ITEM_ID", "focus-group-left"),
        ("FOCUS_GROUP_RIGHT_ITEM_ID", "focus-group-right"),
        ("FOCUS_GROUP_ABOVE_ITEM_ID", "focus-group-above"),
        ("FOCUS_GROUP_BELOW_ITEM_ID", "focus-group-below"),
        ("FOCUS_GROUP_LEFT_ACCELERATOR", "CmdOrCtrl+Alt+Left"),
        ("FOCUS_GROUP_RIGHT_ACCELERATOR", "CmdOrCtrl+Alt+Right"),
        ("FOCUS_GROUP_ABOVE_ACCELERATOR", "CmdOrCtrl+Alt+Up"),
        ("FOCUS_GROUP_BELOW_ACCELERATOR", "CmdOrCtrl+Alt+Down"),
        ("MENU_FOCUS_GROUP_DIRECTION_EVENT", "menu_focus_group_direction"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\";`");
    }
}

/// 2. Focus Group N の id と鍵の往復(1〜9)。0・10・別の前置き・Panels の id は None。
#[test]
fn ac92_18_focus_group_item_ids_round_trip() {
    for n in 1..=9u8 {
        let id = focus_group_item_id(n);
        assert_eq!(id, format!("focus-group:{n}"));
        assert_eq!(focus_group_of_item_id(&id), Some(n), "{id}");
        assert_eq!(focus_group_accelerator(n), format!("CmdOrCtrl+{n}"));
    }
    assert_eq!(focus_group_of_item_id("focus-group:0"), None);
    assert_eq!(focus_group_of_item_id("focus-group:10"), None);
    assert_eq!(focus_group_of_item_id("focus-group:"), None);
    assert_eq!(focus_group_of_item_id("focus-group:x"), None);
    assert_eq!(focus_group_of_item_id("focus-group-left"), None);
    assert_eq!(focus_group_of_item_id(&format!("{PANEL_ITEM_ID_PREFIX}explorer")), None);
    assert_eq!(focus_group_of_item_id(MOVE_TAB_TO_NEW_WINDOW_ITEM_ID), None);
}

/// 3. 向きの id → payload の綴り。別の id は None。
#[test]
fn ac92_18_focus_group_direction_ids_map_to_the_payload_spelling() {
    assert_eq!(focus_group_direction_of_item_id(FOCUS_GROUP_LEFT_ITEM_ID), Some("left"));
    assert_eq!(focus_group_direction_of_item_id(FOCUS_GROUP_RIGHT_ITEM_ID), Some("right"));
    assert_eq!(focus_group_direction_of_item_id(FOCUS_GROUP_ABOVE_ITEM_ID), Some("above"));
    assert_eq!(focus_group_direction_of_item_id(FOCUS_GROUP_BELOW_ITEM_ID), Some("below"));
    assert_eq!(focus_group_direction_of_item_id("focus-group:1"), None);
    assert_eq!(focus_group_direction_of_item_id(SPLIT_RIGHT_ITEM_ID), None);
    assert_eq!(focus_group_direction_of_item_id(""), None);
    for d in FOCUS_GROUP_DIRECTIONS {
        assert!(d.chars().all(|c| c.is_ascii_lowercase()), "payload spelling is lower-case ascii: {d}");
    }
}

// ---------------------------------------------------------------------------
// AC-92-18 — ショートカット(契約21 段 3)
// ---------------------------------------------------------------------------

/// 4. 鍵は muda が parse でき、契約21 の表どおり(Command + \・Shift + Command + \・Command + 1〜9・Option + Command + 矢印)。
#[test]
fn ac92_18_stage3_accelerators_parse_to_the_contracted_keys() {
    let parse = |s: &str| Accelerator::from_str(s).unwrap_or_else(|e| panic!("{s} must parse: {e}"));
    assert_eq!(parse(SPLIT_RIGHT_ACCELERATOR), parse("CmdOrCtrl+\\"), "Command + \\");
    assert_eq!(parse(SPLIT_DOWN_ACCELERATOR), parse("CmdOrCtrl+Shift+\\"), "Shift + Command + \\");
    assert_ne!(parse(SPLIT_RIGHT_ACCELERATOR), parse(SPLIT_DOWN_ACCELERATOR));
    for n in 1..=9u8 {
        assert_eq!(parse(&focus_group_accelerator(n)), parse(&format!("CmdOrCtrl+Digit{n}")), "Command + {n}");
    }
    assert_eq!(parse(FOCUS_GROUP_LEFT_ACCELERATOR), parse("CmdOrCtrl+Alt+ArrowLeft"));
    assert_eq!(parse(FOCUS_GROUP_RIGHT_ACCELERATOR), parse("CmdOrCtrl+Alt+ArrowRight"));
    assert_eq!(parse(FOCUS_GROUP_ABOVE_ACCELERATOR), parse("CmdOrCtrl+Alt+ArrowUp"));
    assert_eq!(parse(FOCUS_GROUP_BELOW_ACCELERATOR), parse("CmdOrCtrl+Alt+ArrowDown"));
}

/// 5. 既存のショートカットと重ならない: menu.rs の `+` を含む文字列リテラルと、関数で作る Command + 1〜9 を合わせて、どの 2 つも別。
///    Split Right / Split Down はちょうど 1 回。Option + Command + [ / ](サイドバー)・Command + [ / ](インデント)とは別の鍵。
#[test]
fn ac92_18_stage3_accelerators_do_not_collide_with_the_existing_ones() {
    let code = menu_rs_code();
    let mut all: Vec<(String, Accelerator)> = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok().map(|a| (s, a)))
        .collect();
    let count_of = |all: &[(String, Accelerator)], spelling: &str| {
        let acc = Accelerator::from_str(spelling).expect("parses");
        all.iter().filter(|(_, a)| *a == acc).count()
    };
    assert_eq!(count_of(&all, SPLIT_RIGHT_ACCELERATOR), 1, "Command + \\ exactly once in menu.rs");
    assert_eq!(count_of(&all, SPLIT_DOWN_ACCELERATOR), 1, "Shift + Command + \\ exactly once in menu.rs (Split Down took it over from Show All Tabs)");
    for name in ["FOCUS_GROUP_LEFT_ACCELERATOR", "FOCUS_GROUP_RIGHT_ACCELERATOR", "FOCUS_GROUP_ABOVE_ACCELERATOR", "FOCUS_GROUP_BELOW_ACCELERATOR"] {
        let value = str_const(&code, name).expect("declared");
        assert_eq!(count_of(&all, value), 1, "{name} exactly once in menu.rs");
    }
    for n in 1..=9u8 {
        let spelling = focus_group_accelerator(n);
        assert_eq!(count_of(&all, &spelling), 0, "Command + {n} is not a literal elsewhere in menu.rs");
        all.push((spelling.clone(), Accelerator::from_str(&spelling).expect("parses")));
    }
    for (i, (raw_a, acc_a)) in all.iter().enumerate() {
        for (raw_b, acc_b) in all.iter().skip(i + 1) {
            assert!(acc_a != acc_b, "duplicate accelerator in menu.rs: '{raw_a}' collides with '{raw_b}'");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-92-18 — View / Window の並びと項目の作り(ソース走査)
// ---------------------------------------------------------------------------

/// 6. View は 22 項目: サイドバーの組の直後に Split Right / Split Down / Maximize Group(第4段)/ 区切り線、その後に Appearance。区切り線 5。
#[test]
fn ac92_18_view_menu_holds_split_right_and_split_down_after_the_sidebar_items() {
    let code = menu_rs_code();
    let view = submenu_call_with_label(&code, "View").expect("menu.rs must build a \"View\" submenu");
    let idents = submenu_item_idents(view);
    assert_eq!(idents, EXPECTED_VIEW, "the View menu must hold exactly these 23 entries in this order: found {idents:?}");
    let separators = separator_bindings(&code);
    for sep in ["view_reload_sep", "view_sidebar_sep", "view_split_sep", "view_chrome_sep", "view_sep"] {
        assert!(separators.contains(sep), "`{sep}` must be a `PredefinedMenuItem::separator` binding (separators: {separators:?})");
    }
    assert_eq!(idents.iter().filter(|i| separators.contains(**i)).count(), 5, "View has 5 separators");
    let sidebar_sep = idents.iter().position(|i| *i == "view_sidebar_sep").expect("sidebar separator");
    assert_eq!(idents.get(sidebar_sep + 1), Some(&"split_right_item"));
    assert_eq!(idents.get(sidebar_sep + 2), Some(&"split_down_item"));
    // 要件92 第4段で改めた(2026-11-30 由谷承認・契約21): Split Down の直後に Maximize Group(acceptance_req92e.rs が固定)。+3 → +4・+4 → +5。
    assert_eq!(idents.get(sidebar_sep + 3), Some(&"maximize_group_item"));
    // 要件96 段階1 で改めた(2026-12-06 要件側更新の承認 1): Maximize Group の直後に Branches(acceptance_req96.rs が固定)。+4 → +5・+5 → +6。
    assert_eq!(idents.get(sidebar_sep + 4), Some(&"branches_item"));
    assert_eq!(idents.get(sidebar_sep + 5), Some(&"view_split_sep"));
    assert_eq!(idents.get(sidebar_sep + 6), Some(&"appearance_menu"), "Appearance follows the split items");
}

/// 7. Split Right / Split Down は `MenuItem::with_id` で、英語の文言と鍵の定数を持ち、束縛名は EXPECTED_VIEW のもの。
#[test]
fn ac92_18_split_items_are_plain_menu_items_with_english_labels_and_accelerators() {
    let code = menu_rs_code();
    for (const_name, label, accel, binding) in [
        ("SPLIT_RIGHT_ITEM_ID", "Split Right", "SPLIT_RIGHT_ACCELERATOR", "split_right_item"),
        ("SPLIT_DOWN_ITEM_ID", "Split Down", "SPLIT_DOWN_ACCELERATOR", "split_down_item"),
    ] {
        let call = item_call_using(&code, "MenuItem", const_name).unwrap_or_else(|| panic!("menu.rs must build MenuItem::with_id(… {const_name} …)"));
        assert_eq!(first_string_literal(call), Some(label), "{const_name} label");
        assert!(is_ascii_english(label));
        assert!(call.contains(accel), "{const_name} must take Some({accel}): {call}");
        assert!(!call.contains("CheckMenuItem"), "a plain item, not a check item");
        assert_eq!(item_binding(&code, "MenuItem", const_name), binding);
    }
}

/// 8. Window: slice は 6 項目(Move Tab to New Window の後に group_sep)。その後に Focus Group 1〜9 を `for n in 1..=9` で append し、
///    区切り線と Focus Group Left / Right / Above / Below を append_items する。
#[test]
fn ac92_18_window_menu_appends_focus_group_items_after_the_tab_items() {
    let code = menu_rs_code();
    let window = submenu_call_with_label(&code, "Window").expect("menu.rs must build a \"Window\" submenu");
    let idents = submenu_item_idents(window);
    assert_eq!(idents, EXPECTED_WINDOW, "the Window slice: found {idents:?}");
    let separators = separator_bindings(&code);
    for sep in ["tab_sep", "group_sep", "direction_sep"] {
        assert!(separators.contains(sep), "`{sep}` must be a `PredefinedMenuItem::separator` binding ({separators:?})");
    }
    let window_at = window.as_ptr() as usize - code.as_ptr() as usize;
    let after = &code[window_at + window.len()..];
    let appended = &after[..after.find("Submenu::with_").unwrap_or(after.len())];
    let flat = squash(appended);
    assert!(appended.contains("for n in 1..=9"), "Focus Group 1〜9 are appended in a loop right after the Window submenu: {appended}");
    assert!(flat.contains("focus_group_item(app,n)"), "the loop builds focus_group_item(app, n): {appended}");
    assert!(flat.contains(".append("), "… and appends each to the Window submenu");
    assert!(flat.contains("append_items(&[&direction_sep,&focus_group_left_item,&focus_group_right_item,&focus_group_above_item,&focus_group_below_item])"),
        "the direction items follow a separator, in Left / Right / Above / Below order: {appended}");
    // 束縛名は Window の slice に無い(append で足す)
    for binding in ["focus_group_left_item", "focus_group_right_item", "focus_group_above_item", "focus_group_below_item"] {
        assert!(!idents.contains(&binding), "{binding} is appended, not in the slice");
    }
}

/// 9. `fn focus_group_item(app, n)` は id・文言 "Focus Group {n}"・鍵を関数で組む。向きの 4 項目は `MenuItem::with_id` で英語の文言と鍵の定数。
#[test]
fn ac92_18_focus_group_items_carry_english_labels_and_accelerators() {
    let code = menu_rs_code();
    let body = fn_body(&code, "focus_group_item");
    assert!(body.contains("MenuItem::with_id("), "focus_group_item builds a MenuItem: {body}");
    assert!(body.contains("focus_group_item_id(n)"), "… with the id from focus_group_item_id(n)");
    assert!(body.contains("focus_group_accelerator(n)"), "… and the key from focus_group_accelerator(n)");
    assert!(squash(&body).contains("\"FocusGroup{n}\"") || squash(&body).contains("\"FocusGroup{}\""), "label is Focus Group N: {body}");
    for (const_name, label, accel) in [
        ("FOCUS_GROUP_LEFT_ITEM_ID", "Focus Group Left", "FOCUS_GROUP_LEFT_ACCELERATOR"),
        ("FOCUS_GROUP_RIGHT_ITEM_ID", "Focus Group Right", "FOCUS_GROUP_RIGHT_ACCELERATOR"),
        ("FOCUS_GROUP_ABOVE_ITEM_ID", "Focus Group Above", "FOCUS_GROUP_ABOVE_ACCELERATOR"),
        ("FOCUS_GROUP_BELOW_ITEM_ID", "Focus Group Below", "FOCUS_GROUP_BELOW_ACCELERATOR"),
    ] {
        let call = item_call_using(&code, "MenuItem", const_name).unwrap_or_else(|| panic!("menu.rs must build MenuItem::with_id(… {const_name} …)"));
        assert_eq!(first_string_literal(call), Some(label), "{const_name} label");
        assert!(is_ascii_english(label));
        assert!(call.contains(accel), "{const_name} must take Some({accel}): {call}");
    }
    assert_eq!(item_binding(&code, "MenuItem", "FOCUS_GROUP_LEFT_ITEM_ID"), "focus_group_left_item");
    assert_eq!(item_binding(&code, "MenuItem", "FOCUS_GROUP_RIGHT_ITEM_ID"), "focus_group_right_item");
    assert_eq!(item_binding(&code, "MenuItem", "FOCUS_GROUP_ABOVE_ITEM_ID"), "focus_group_above_item");
    assert_eq!(item_binding(&code, "MenuItem", "FOCUS_GROUP_BELOW_ITEM_ID"), "focus_group_below_item");
}

// ---------------------------------------------------------------------------
// AC-92-18 — クリックの行き先(lib.rs の on_menu_event)
// ---------------------------------------------------------------------------

/// 10. Split Right / Down は前面の窓へ payload 無しのイベント(handle_menu_open_click)。
#[test]
fn ac92_18_split_clicks_notify_the_focused_window() {
    let code = lib_rs_code();
    let block = on_menu_event_block(&code);
    let right = menu_arm_body(block, "menu::SPLIT_RIGHT_ITEM_ID");
    assert!(right.contains("menu::handle_menu_open_click(") && right.contains("menu::MENU_SPLIT_RIGHT_EVENT"), "Split Right → MENU_SPLIT_RIGHT_EVENT: {right}");
    let down = menu_arm_body(block, "menu::SPLIT_DOWN_ITEM_ID");
    assert!(down.contains("menu::handle_menu_open_click(") && down.contains("menu::MENU_SPLIT_DOWN_EVENT"), "Split Down → MENU_SPLIT_DOWN_EVENT: {down}");
}

/// 11. Focus Group N は N を payload に、Left / Right / Above / Below は向きの綴りを payload に、前面の窓へ(emit_to_focused)。
#[test]
fn ac92_18_focus_group_clicks_carry_the_number_or_direction_to_the_focused_window() {
    let code = lib_rs_code();
    let block = on_menu_event_block(&code);
    let by_number = menu_arm_body(block, "menu::focus_group_of_item_id(");
    assert!(by_number.contains("menu::emit_to_focused(") && by_number.contains("menu::MENU_FOCUS_GROUP_EVENT"), "Focus Group N → MENU_FOCUS_GROUP_EVENT: {by_number}");
    assert!(!by_number.contains("handle_menu_open_click("), "… with a payload (not the empty event)");
    let by_direction = menu_arm_body(block, "menu::focus_group_direction_of_item_id(");
    assert!(by_direction.contains("menu::emit_to_focused(") && by_direction.contains("menu::MENU_FOCUS_GROUP_DIRECTION_EVENT"), "Focus Group Left … → MENU_FOCUS_GROUP_DIRECTION_EVENT: {by_direction}");
    // 前置きの分岐は、個別の id の分岐より後(`_ => {}` より前)にあること。
    let number_at = block.find("menu::focus_group_of_item_id(").unwrap();
    let catch_all = block.rfind("_ =>").expect("catch-all arm");
    assert!(number_at < catch_all);
}

// ---------------------------------------------------------------------------
// 契約11 の 3 — 最小の大きさで分割できないときの灰色(tab_state)
// ---------------------------------------------------------------------------

/// 12. `TabState` に split_right / split_down が入り、listen_tab_state が Split Right / Split Down の set_enabled に当てる(前面の窓の報告だけ)。
#[test]
fn ac92_11_tab_state_greys_split_right_and_split_down() {
    let code = menu_rs_code();
    let at = code.find("struct TabState").expect("menu.rs defines struct TabState");
    let open = code[at..].find('{').expect("struct body") + at;
    let close = matching_close(&code, open);
    let fields = squash(&code[open..=close]);
    for field in ["label:String", "move_tab_to_new_window:bool", "split_right:bool", "split_down:bool"] {
        assert!(fields.contains(field), "TabState must have `{field}`: {fields}");
    }
    let body = fn_body(&code, "listen_tab_state");
    assert!(body.contains("TAB_STATE_EVENT"), "listens to {TAB_STATE_EVENT}");
    assert!(body.contains("raw_check_applies("), "only the front window's report applies");
    for (item, field) in [("MOVE_TAB_TO_NEW_WINDOW_ITEM_ID", "move_tab_to_new_window"), ("SPLIT_RIGHT_ITEM_ID", "split_right"), ("SPLIT_DOWN_ITEM_ID", "split_down")] {
        assert!(body.contains(item), "listen_tab_state looks up {item}: {body}");
        assert!(body.contains(&format!("state.{field}")), "… and applies state.{field}");
    }
    assert!(body.matches("set_enabled(").count() >= 3, "three items are enabled / disabled from one report");
    assert_eq!(TAB_STATE_EVENT, "tab_state");
}

// ---------------------------------------------------------------------------
// 両側の綴り(TS)
// ---------------------------------------------------------------------------

/// 13. フロントの綴りが Rust と一致する(イベント名・tab_state の欄)。
#[test]
fn ac92_18_frontend_spells_the_stage3_events_and_fields_the_same_way() {
    let tab_menu = read_source("../src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&tab_menu, "MENU_SPLIT_RIGHT_EVENT"), MENU_SPLIT_RIGHT_EVENT);
    assert_eq!(ts_string_const(&tab_menu, "MENU_SPLIT_DOWN_EVENT"), MENU_SPLIT_DOWN_EVENT);
    assert_eq!(ts_string_const(&tab_menu, "MENU_FOCUS_GROUP_EVENT"), MENU_FOCUS_GROUP_EVENT);
    assert_eq!(ts_string_const(&tab_menu, "MENU_FOCUS_GROUP_DIRECTION_EVENT"), MENU_FOCUS_GROUP_DIRECTION_EVENT);
    let tab_state = read_source("../src/lib/layout/tab-state.ts");
    assert_eq!(ts_string_const(&tab_state, "TAB_STATE_EVENT"), TAB_STATE_EVENT);
    let flat = squash(&tab_state);
    assert!(flat.contains("split_right:boolean"), "tab-state.ts TabState has split_right");
    assert!(flat.contains("split_down:boolean"), "tab-state.ts TabState has split_down");
    let group_tree = read_source("../src/lib/layout/group-tree.ts");
    let flat = squash(&group_tree);
    assert!(flat.contains("'left'|'right'|'above'|'below'"), "group-tree.ts NeighborDirection spells the four directions like FOCUS_GROUP_DIRECTIONS");
}

// ---------------------------------------------------------------------------
// AC-92-19 — 複数のグループの URI の集合(MockRuntime・acceptance_req92b.rs と同じ道具)
// ---------------------------------------------------------------------------

const MAIN: &str = "main";

fn make_uri(path: &Path) -> Uri {
    Uri {
        scheme: "file".into(),
        authority: None,
        path: path.to_path_buf(),
        raw: format!("file://{}", path.display()),
    }
}

async fn settle() {
    tokio::time::sleep(Duration::from_millis(100)).await;
}

struct Fixture {
    _tmp: TempDir,
    a: Uri,
    b: Uri,
    c: Uri,
    coordinator: Arc<DocumentCoordinator<MockRuntime>>,
    providers: Arc<FileProviderRegistry>,
    app: tauri::App<MockRuntime>,
    wm: WindowManager<MockRuntime>,
}

impl Fixture {
    async fn open(&self, uri: &Uri) -> DocumentSession<MockRuntime> {
        DocumentSession::open(WindowId(MAIN.into()), uri.clone(), &self.providers, &self.coordinator, self.app.handle())
            .await
            .map(|(s, _)| s)
            .unwrap_or_else(|e| panic!("{} opens: {e}", uri.raw))
    }

    async fn refcount(&self, uri: &Uri) -> Option<usize> {
        self.coordinator.refcount(&uri.canonical()).await
    }

    fn uris(&self) -> Vec<String> {
        self.wm.document_uris(MAIN)
    }
}

async fn fixture() -> Fixture {
    let tmp = TempDir::new().unwrap();
    let mut uris = Vec::new();
    for name in ["a.md", "b.md", "c.md"] {
        let path = tmp.path().join(name);
        std::fs::write(&path, format!("# {name}\n")).unwrap();
        uris.push(make_uri(&path));
    }
    let providers = Arc::new(FileProviderRegistry::new());
    let coordinator = Arc::new(DocumentCoordinator::new(Arc::clone(&providers)));
    let app = tauri::test::mock_app();
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window(MAIN.into(), WindowArgs::default());
    let c = uris.pop().unwrap();
    let b = uris.pop().unwrap();
    let a = uris.pop().unwrap();
    Fixture { _tmp: tmp, a, b, c, coordinator, providers, app, wm }
}

/// 14. 2 つのグループに A | B・C: 窓の集合は 3 つで、グループは関係ない(窓が 1 つの集合を持つ)。右のグループを閉じた(B・C が集合から外れた)
///     retain は B・C の session を返し、drop で監視が外れる。A は 1 本のまま。
#[tokio::test]
async fn ac92_19_the_window_set_spans_every_group_and_closing_a_group_releases_its_uris() {
    let mut f = fixture().await;
    for uri in [f.a.clone(), f.b.clone(), f.c.clone()] {
        let session = f.open(&uri).await;
        assert!(f.wm.insert_session(MAIN, session).is_none());
    }
    let mut expected = vec![f.a.raw.clone(), f.b.raw.clone(), f.c.raw.clone()];
    expected.sort();
    assert_eq!(f.uris(), expected, "one set for the window, whatever the groups");

    // 右のグループ(B・C)を閉じる → フロントは documentUris(ws) = [A] を渡す
    let dropped = f.wm.retain_documents(MAIN, &[f.a.raw.clone()]);
    let mut dropped_uris: Vec<String> = dropped.iter().map(|s| s.uri.raw.clone()).collect();
    dropped_uris.sort();
    let mut expected_dropped = vec![f.b.raw.clone(), f.c.raw.clone()];
    expected_dropped.sort();
    assert_eq!(dropped_uris, expected_dropped);
    drop(dropped);
    settle().await;
    assert_eq!(f.refcount(&f.a).await, Some(1));
    assert_eq!(f.refcount(&f.b).await, None);
    assert_eq!(f.refcount(&f.c).await, None);
    assert_eq!(f.uris(), vec![f.a.raw.clone()]);
}

/// 15. (v) 第3段a は同じ URI を 1 つのグループだけに持つが、Rust の集合は URI の重複に備えて 1 本に畳む(同じ URI の 2 回目の insert は前の session を返す)。
///     タブをグループ間で移しても集合は変わらない(retain に同じ集合 → 何も外れない)。
#[tokio::test]
async fn ac92_19_moving_a_tab_between_groups_keeps_the_set_and_the_watch() {
    let mut f = fixture().await;
    let a = f.open(&f.a).await;
    f.wm.insert_session(MAIN, a);
    let b = f.open(&f.b).await;
    f.wm.insert_session(MAIN, b);
    let before = f.uris();
    // Move to Right Group: タブの集合は変わらない → フロントは同じ集合を渡す(か渡さない)
    let none = f.wm.retain_documents(MAIN, &before);
    assert!(none.is_empty(), "moving a tab between groups drops nothing");
    assert_eq!(f.uris(), before);
    assert_eq!(f.refcount(&f.a).await, Some(1));
    assert_eq!(f.refcount(&f.b).await, Some(1));
    // 同じ URI をもう一度(将来の第3段b の共有に備える): 1 本に畳む
    let a2 = f.open(&f.a).await;
    let previous = f.wm.insert_session(MAIN, a2).expect("the previous session for A is handed back");
    drop(previous);
    settle().await;
    assert_eq!(f.refcount(&f.a).await, Some(1));
    assert_eq!(f.uris(), before);
}
