//! 要件92 第4段(docs/requirements/req-92.md)— Rust の層: 契約21 の「段 4」の行= View ▸ Maximize Group(Shift + Command + Return)・
//! 起案時判断 (af)(ag)・tab_state の maximize_group(グループが 1 つなら灰色)。
//!
//! muda のメニューはメインスレッドと `AppHandle` を要るので、acceptance_req92d.rs と同じくソース(menu.rs / lib.rs)を走査し、
//! `vellis_lib::menu` の `pub` な定数を直接読む。フロント側の綴りは `src/lib/layout/tab-menu.ts`・`src/lib/layout/tab-state.ts`。
//!
//! ## 固定する契約(implementer はこれに従う=test-writer 決定 2026-12-04)
//!
//! ```text
//! // --- src-tauri/src/menu.rs
//! pub const MAXIMIZE_GROUP_ITEM_ID: &str = "maximize-group";              // View ▸ Maximize Group(トグル)
//! pub const MAXIMIZE_GROUP_ACCELERATOR: &str = "CmdOrCtrl+Shift+Enter";    // Shift + Command + Return(muda の綴りは Enter)
//! pub const MENU_MAXIMIZE_GROUP_EVENT: &str = "menu_maximize_group";       // Rust → 前面の窓(payload 無し)
//! // build():
//! //   let maximize_group_item = MenuItem::with_id(app, MAXIMIZE_GROUP_ITEM_ID, "Maximize Group", true, Some(MAXIMIZE_GROUP_ACCELERATOR))?;
//! //   View = [reload_file_item, view_reload_sep, show_left_sidebar_item, show_right_sidebar_item, panels_menu, view_sidebar_sep,
//! //           split_right_item, split_down_item, maximize_group_item, view_split_sep, appearance_menu, …]   (21 → 22・区切り線 5 のまま)
//! // listen_tab_state: struct TabState { label, move_tab_to_new_window, split_right, split_down, maximize_group: bool }。
//! //   前面の窓の報告で find_menu_item(&menu, MAXIMIZE_GROUP_ITEM_ID) の set_enabled(state.maximize_group)
//! // --- src-tauri/src/lib.rs on_menu_event:
//! //   id if id == menu::MAXIMIZE_GROUP_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_MAXIMIZE_GROUP_EVENT)
//! // --- src/lib/layout/tab-menu.ts: MENU_MAXIMIZE_GROUP_EVENT(同じ綴り)
//! // --- src/lib/layout/tab-state.ts: TabState に maximize_group(同じ綴り)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-04・推奨で進めた)
//! - 置き場は View の Split Right / Split Down の直後(同じ組= グループの形の操作)。区切り線は増やさない
//! - 文言はトグルでも "Maximize Group" の 1 つ(CheckMenuItem にしない。VS Code の Toggle Maximize Editor Group と同じ考え)
//! - 鍵は Shift + Command + Return(起案時判断 (ag) 確定)。muda は "Return" を受けないので綴りは `Enter`。既存の鍵と重ならない
//!   (Return を使う鍵は無い。acceptance_req92d.rs の衝突の走査と同じ方法で確認する)
//! - グループが 1 つのときの灰色は tab_state に `maximize_group` を足す(Split と同じ経路。新しい command を足さない)
//!
//! ## 実装前に赤になる理由
//! - `vellis_lib::menu` に MAXIMIZE_GROUP_ITEM_ID ほかの定数が無い → このバイナリがコンパイルできない

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::str::FromStr;

use muda::accelerator::Accelerator;

use vellis_lib::menu::{
    MAXIMIZE_GROUP_ACCELERATOR, MAXIMIZE_GROUP_ITEM_ID, MENU_MAXIMIZE_GROUP_EVENT, SPLIT_DOWN_ACCELERATOR, SPLIT_DOWN_ITEM_ID,
    SPLIT_RIGHT_ACCELERATOR, SPLIT_RIGHT_ITEM_ID, TAB_STATE_EVENT,
};

// ---------------------------------------------------------------------------
// helpers — acceptance_req92d.rs と同じ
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

// 要件92 第4段: Split Down の直後に Maximize Group。21 → 22・区切り線 5 のまま。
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

// ---------------------------------------------------------------------------
// 契約21 段 4 — 定数
// ---------------------------------------------------------------------------

/// 1. 定数は値固定で、menu.rs に `pub const … &str` で宣言されている。
#[test]
fn ac92_18_stage4_constants_are_fixed() {
    assert_eq!(MAXIMIZE_GROUP_ITEM_ID, "maximize-group");
    assert_eq!(MAXIMIZE_GROUP_ACCELERATOR, "CmdOrCtrl+Shift+Enter");
    assert_eq!(MENU_MAXIMIZE_GROUP_EVENT, "menu_maximize_group");
    let code = menu_rs_code();
    for (name, value) in [
        ("MAXIMIZE_GROUP_ITEM_ID", "maximize-group"),
        ("MAXIMIZE_GROUP_ACCELERATOR", "CmdOrCtrl+Shift+Enter"),
        ("MENU_MAXIMIZE_GROUP_EVENT", "menu_maximize_group"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\";`");
    }
    assert_ne!(MAXIMIZE_GROUP_ITEM_ID, SPLIT_RIGHT_ITEM_ID);
    assert_ne!(MAXIMIZE_GROUP_ITEM_ID, SPLIT_DOWN_ITEM_ID);
}

// ---------------------------------------------------------------------------
// 契約21 段 4 — ショートカット
// ---------------------------------------------------------------------------

/// 2. 鍵は muda が parse でき、Shift + Command + Return(= Enter)。Split の鍵とは別。
#[test]
fn ac92_18_stage4_accelerator_parses_to_shift_command_return() {
    let parse = |s: &str| Accelerator::from_str(s).unwrap_or_else(|e| panic!("{s} must parse: {e}"));
    let acc = parse(MAXIMIZE_GROUP_ACCELERATOR);
    assert_eq!(acc, parse("CmdOrCtrl+Shift+Enter"), "Shift + Command + Return");
    assert_ne!(acc, parse(SPLIT_RIGHT_ACCELERATOR));
    assert_ne!(acc, parse(SPLIT_DOWN_ACCELERATOR));
    assert_ne!(acc, parse("CmdOrCtrl+Enter"), "Shift is part of the key");
    assert!(MAXIMIZE_GROUP_ACCELERATOR.contains("Shift"), "Shift is in the spelling");
}

/// 3. 既存のショートカットと重ならない: menu.rs の `+` を含む文字列リテラルの中で、この鍵はちょうど 1 回、どの 2 つも別。
#[test]
fn ac92_18_stage4_accelerator_does_not_collide_with_the_existing_ones() {
    let code = menu_rs_code();
    let all: Vec<(String, Accelerator)> = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok().map(|a| (s, a)))
        .collect();
    let target = Accelerator::from_str(MAXIMIZE_GROUP_ACCELERATOR).expect("parses");
    assert_eq!(all.iter().filter(|(_, a)| *a == target).count(), 1, "Shift + Command + Return exactly once in menu.rs");
    for (i, (raw_a, acc_a)) in all.iter().enumerate() {
        for (raw_b, acc_b) in all.iter().skip(i + 1) {
            assert!(acc_a != acc_b, "duplicate accelerator in menu.rs: '{raw_a}' collides with '{raw_b}'");
        }
    }
}

// ---------------------------------------------------------------------------
// 契約21 段 4 — View の並びと項目の作り(ソース走査)
// ---------------------------------------------------------------------------

/// 4. View は 22 項目: Split Down の直後に Maximize Group、その後に区切り線と Appearance。区切り線は 5 のまま。
#[test]
fn ac92_18_view_menu_holds_maximize_group_right_after_split_down() {
    let code = menu_rs_code();
    let view = submenu_call_with_label(&code, "View").expect("menu.rs must build a \"View\" submenu");
    let idents = submenu_item_idents(view);
    assert_eq!(idents, EXPECTED_VIEW, "the View menu must hold exactly these 23 entries in this order: found {idents:?}");
    let separators = separator_bindings(&code);
    for sep in ["view_reload_sep", "view_sidebar_sep", "view_split_sep", "view_chrome_sep", "view_sep"] {
        assert!(separators.contains(sep), "`{sep}` must be a `PredefinedMenuItem::separator` binding (separators: {separators:?})");
    }
    assert_eq!(idents.iter().filter(|i| separators.contains(**i)).count(), 5, "View keeps its 5 separators");
    let split_down = idents.iter().position(|i| *i == "split_down_item").expect("Split Down in View");
    assert_eq!(idents.get(split_down + 1), Some(&"maximize_group_item"), "right after Split Down");
    // 要件96 段階1 で改めた(2026-12-06 要件側更新の承認 1): Maximize Group の直後に Branches(acceptance_req96.rs が固定)。+2 → +3・+3 → +4。
    assert_eq!(idents.get(split_down + 2), Some(&"branches_item"), "Branches follows Maximize Group (要件96)");
    assert_eq!(idents.get(split_down + 3), Some(&"view_split_sep"), "the separator closes the group");
    assert_eq!(idents.get(split_down + 4), Some(&"appearance_menu"), "Appearance follows");
}

/// 5. Maximize Group は `MenuItem::with_id` で、英語の文言と鍵の定数を持ち、束縛名は `maximize_group_item`。CheckMenuItem ではない。
#[test]
fn ac92_18_maximize_group_is_a_plain_menu_item_with_english_label_and_accelerator() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "MAXIMIZE_GROUP_ITEM_ID").expect("menu.rs must build MenuItem::with_id(… MAXIMIZE_GROUP_ITEM_ID …)");
    assert_eq!(first_string_literal(call), Some("Maximize Group"), "label");
    assert!(is_ascii_english("Maximize Group"));
    assert!(call.contains("MAXIMIZE_GROUP_ACCELERATOR"), "takes Some(MAXIMIZE_GROUP_ACCELERATOR): {call}");
    assert!(!call.contains("CheckMenuItem"), "a plain item, not a check item");
    assert_eq!(item_binding(&code, "MenuItem", "MAXIMIZE_GROUP_ITEM_ID"), "maximize_group_item");
    assert!(item_call_using(&code, "CheckMenuItem", "MAXIMIZE_GROUP_ITEM_ID").is_none(), "not a CheckMenuItem");
    assert_eq!(code.matches("\"Maximize Group\"").count(), 1, "the label appears once");
}

// ---------------------------------------------------------------------------
// 契約21 段 4 — クリックの行き先(lib.rs の on_menu_event)
// ---------------------------------------------------------------------------

/// 6. Maximize Group は前面の窓へ payload 無しのイベント(handle_menu_open_click)。
#[test]
fn ac92_18_maximize_group_click_notifies_the_focused_window() {
    let code = lib_rs_code();
    let block = on_menu_event_block(&code);
    let arm = menu_arm_body(block, "menu::MAXIMIZE_GROUP_ITEM_ID");
    assert!(arm.contains("menu::handle_menu_open_click(") && arm.contains("menu::MENU_MAXIMIZE_GROUP_EVENT"), "Maximize Group → MENU_MAXIMIZE_GROUP_EVENT: {arm}");
    assert!(!arm.contains("emit_to_focused("), "no payload (the window toggles its focused group)");
}

// ---------------------------------------------------------------------------
// 灰色(tab_state)
// ---------------------------------------------------------------------------

/// 7. `TabState` に maximize_group が入り、listen_tab_state が Maximize Group の set_enabled に当てる(前面の窓の報告だけ)。
#[test]
fn ac92_tab_state_greys_maximize_group_when_there_is_one_group() {
    let code = menu_rs_code();
    let at = code.find("struct TabState").expect("menu.rs defines struct TabState");
    let open = code[at..].find('{').expect("struct body") + at;
    let close = matching_close(&code, open);
    let fields = squash(&code[open..=close]);
    for field in ["label:String", "move_tab_to_new_window:bool", "split_right:bool", "split_down:bool", "maximize_group:bool"] {
        assert!(fields.contains(field), "TabState must have `{field}`: {fields}");
    }
    let body = fn_body(&code, "listen_tab_state");
    assert!(body.contains("TAB_STATE_EVENT"), "listens to {TAB_STATE_EVENT}");
    assert!(body.contains("raw_check_applies("), "only the front window's report applies");
    assert!(body.contains("MAXIMIZE_GROUP_ITEM_ID"), "listen_tab_state looks up MAXIMIZE_GROUP_ITEM_ID: {body}");
    assert!(body.contains("state.maximize_group"), "… and applies state.maximize_group");
    assert!(body.matches("set_enabled(").count() >= 4, "four items are enabled / disabled from one report");
    assert_eq!(TAB_STATE_EVENT, "tab_state");
}

// ---------------------------------------------------------------------------
// 両側の綴り(TS)
// ---------------------------------------------------------------------------

/// 8. フロントの綴りが Rust と一致する(イベント名・tab_state の欄)。
#[test]
fn ac92_18_frontend_spells_the_stage4_event_and_field_the_same_way() {
    let tab_menu = read_source("../src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&tab_menu, "MENU_MAXIMIZE_GROUP_EVENT"), MENU_MAXIMIZE_GROUP_EVENT);
    assert!(tab_menu.contains("'maximize-group'"), "tab-menu.ts has the 'maximize-group' item id");
    let tab_state = read_source("../src/lib/layout/tab-state.ts");
    let flat = squash(&tab_state);
    assert!(flat.contains("maximize_group:boolean"), "tab-state.ts TabState has maximize_group");
}

// ---------------------------------------------------------------------------
// 不変
// ---------------------------------------------------------------------------

/// 9. ドラッグはアプリの中のポインタ追跡((p)): `drag_drop_enabled = false` は lib.rs に残る(詳しくは acceptance_req74_drag_drop.rs)。
#[test]
fn ac92_stage4_keeps_drag_drop_disabled_on_the_webview() {
    let code = lib_rs_code();
    assert!(squash(&code).contains(".drag_drop_enabled=false"), "lib.rs still sets drag_drop_enabled = false");
}
