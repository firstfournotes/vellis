//! 要件111(Sessions のパネル)ステージ1 第2周a の受け入れテスト — Rust 側のソース走査(docs/requirements/req-111.md)。
//!
//! - AC-111-1: PANEL_IDS・View ▸ Panels は `sessions`(Sessions)1 つで、`tmux`・`agents` は無い(契約1)
//! - AC-111-6: File ▸ New Session…(Control + Shift + T)。New Terminal Tab・New tmux Session・New Agent Session… は無い(契約7・9)
//!
//! ## 実装への契約(test-writer 決定 2026-12-18)
//! ```rust
//! // src-tauri/src/menu.rs
//! pub const NEW_SESSION_ITEM_ID: &str = "new-session";
//! pub const MENU_NEW_SESSION_EVENT: &str = "menu_new_session";   // src/lib/layout/tab-menu.ts の同名の const と同じ綴り
//! pub const NEW_SESSION_ACCELERATOR: &str = "Ctrl+Shift+T";       // 前の New tmux Session のキー(起案時判断 (e) に合わせて機械が決めたこと)
//! let new_session_item = MenuItem::with_id(app, NEW_SESSION_ITEM_ID, "New Session…", true, Some(NEW_SESSION_ACCELERATOR))?;
//! File: …duplicate_window_item, new_session_item, ssh_machines_item, web_sep, …(20 項目)
//! pub const PANEL_IDS: [&str; 5] = ["explorer", "recent-files", "find-in-folder", "marks", "sessions"];
//! panel_menu_label("sessions") == Some("Sessions")・panel_default_shown("sessions") == true
//! let panel_sessions_item = panel_item(app, "sessions")?;   // Panels: explorer, recent-files, search, sessions, ─, Reset(Marks は今までどおり 3 に insert)
//! // src-tauri/src/lib.rs の on_menu_event
//! id if id == menu::NEW_SESSION_ITEM_ID => { menu::handle_menu_open_click(app_handle, menu::MENU_NEW_SESSION_EVENT); }
//! ```
//! 消えるもの: NEW_TERMINAL_TAB_*・MENU_NEW_TERMINAL_TAB_EVENT・NEW_TMUX_SESSION_*・MENU_NEW_TMUX_SESSION_EVENT・NEW_AGENT_SESSION_*・
//! MENU_NEW_AGENT_SESSION_EVENT と、その項目・ラベル・ショートカット(Control + Shift + ` と、File の Control + Shift + A)。
//! Window ▸ Agents の Shift + Command + A(CmdOrCtrl+Shift+A)は変えない(契約15)。
//!
//! ## 判断の記録(test-writer 2026-12-18)
//! - New Session… の置き場は前の New Terminal Tab の位置(Duplicate Window の直後)、SSH Machines… はその直後(要件98 の「New tmux
//!   Session の近く」を、それを引き継いだ New Session… の近くとして読む)。契約に位置の定めが無いので推奨の案(洗い出し §4 の 3)
//! - ラベルは `New Session…`(契約7・18。三点リーダは 1 文字)
//!
//! ## 赤の源
//! menu.rs に NEW_SESSION_* が無い(この crate がコンパイルできない)。PANEL_IDS は agents・tmux の 6 つ。

use std::str::FromStr;

use muda::accelerator::Accelerator;
use std::path::PathBuf;
use vellis_lib::menu::{
    panel_default_shown, panel_item_id, panel_menu_label, panel_of_item_id, MENU_NEW_SESSION_EVENT, NEW_SESSION_ACCELERATOR,
    NEW_SESSION_ITEM_ID, NEW_TAB_ACCELERATOR, PANEL_IDS,
};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    manifest_dir().parent().expect("src-tauri has a parent").to_path_buf()
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn read_repo_or_empty(rel: &str) -> String {
    std::fs::read_to_string(repo_root().join(rel)).unwrap_or_default()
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

fn str_const<'a>(code: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("pub const {name}: &str = \"");
    let start = code.find(&needle)? + needle.len();
    let end = code[start..].find('"')? + start;
    Some(&code[start..end])
}

fn on_menu_event_block(code: &str) -> &str {
    let start = code.find("on_menu_event(").expect("lib.rs must call on_menu_event");
    balanced_call(code, start)
}

fn menu_arm_body<'a>(block: &'a str, needle: &str) -> &'a str {
    let pos = block
        .find(needle)
        .unwrap_or_else(|| panic!("on_menu_event must dispatch {needle}"));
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
    s.chars().all(|c| c.is_ascii() || c == '…' || c == '▸' || c == '“' || c == '”')
}


// ---------------------------------------------------------------------------
// AC-111-1 パネルの表(Rust 側=PANEL_IDS と View ▸ Panels)
// ---------------------------------------------------------------------------

#[test]
fn ac111_1_panel_ids_are_the_four_of_req92_and_sessions_shown_by_default() {
    assert_eq!(PANEL_IDS, ["explorer", "recent-files", "find-in-folder", "marks", "sessions"]);
    assert_eq!(panel_menu_label("sessions"), Some("Sessions"));
    assert!(panel_default_shown("sessions"), "shown by default (契約1)");
    assert_eq!(panel_item_id("sessions"), "panel:sessions");
    assert_eq!(panel_of_item_id("panel:sessions"), Some("sessions"));
    for gone in ["tmux", "agents"] {
        assert_eq!(panel_menu_label(gone), None, "{gone} is no longer a panel");
        assert!(!panel_default_shown(gone));
        assert_eq!(panel_of_item_id(&format!("panel:{gone}")), None);
    }
    assert_eq!(panel_menu_label("Sessions"), None, "the id is lower case");
}

#[test]
fn ac111_1_view_panels_submenu_holds_sessions_after_search_and_before_the_separator() {
    let code = menu_rs_code();
    let panels = submenu_call_with_label(&code, "Panels").expect("menu.rs must build a \"Panels\" submenu");
    assert_eq!(
        submenu_item_idents(panels),
        ["panel_explorer_item", "panel_recent_files_item", "panel_search_item", "panel_sessions_item", "panels_sep", "reset_panel_layout_item"],
        "Panels: Sessions after Search (Marks is still inserted at 3 when the flag is on → Search, Marks, Sessions)"
    );
    assert!(
        squash(&code).contains(&squash("let panel_sessions_item = panel_item(app, \"sessions\")")),
        "menu.rs must bind `let panel_sessions_item = panel_item(app, \"sessions\")?;`"
    );
    assert!(code.contains("panels_menu.insert(&panel_item(app, \"marks\")?, 3)"), "the Marks insert index stays 3");
    for gone in ["panel_agents_item", "panel_tmux_item", "panel_item(app, \"agents\")", "panel_item(app, \"tmux\")"] {
        assert!(!code.contains(gone), "menu.rs no longer builds {gone}");
    }
}

#[test]
fn ac111_1_ts_panel_table_has_the_sessions_row_and_the_same_ids_as_rust() {
    let ts = read_repo_or_empty("src/lib/layout/panel-registry.ts");
    let squashed = squash(&ts);
    assert!(
        squashed.contains(&squash("{ id: 'sessions', title: 'SESSIONS', defaultSide: 'right', defaultVisible: true }")),
        "panel-registry.ts must carry the sessions row (SESSIONS / right / shown by default / no flag)"
    );
    assert!(!squashed.contains("id:'tmux'") && !squashed.contains("id:'agents'"), "no tmux / agents row");
    let marks = squashed.find("id:'marks'").expect("marks row");
    let sessions = squashed.find("id:'sessions'").expect("sessions row");
    assert!(marks < sessions, "table order: marks, sessions");
    for panel in PANEL_IDS {
        assert!(ts.contains(&format!("'{panel}'")), "panel-registry.ts must know '{panel}' (the same ids as Rust)");
    }
}

// ---------------------------------------------------------------------------
// AC-111-6 File ▸ New Session…(契約7)
// ---------------------------------------------------------------------------

#[test]
fn ac111_6_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(NEW_SESSION_ITEM_ID, "new-session");
    assert_eq!(MENU_NEW_SESSION_EVENT, "menu_new_session");
    assert_eq!(NEW_SESSION_ACCELERATOR, "Ctrl+Shift+T");
    let code = menu_rs_code();
    for (name, value) in [
        ("NEW_SESSION_ITEM_ID", "new-session"),
        ("MENU_NEW_SESSION_EVENT", "menu_new_session"),
        ("NEW_SESSION_ACCELERATOR", "Ctrl+Shift+T"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\"`");
    }
    let ts = read_repo_or_empty("src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&ts, "MENU_NEW_SESSION_EVENT"), MENU_NEW_SESSION_EVENT);
}

#[test]
fn ac111_6_accelerator_parses_is_unique_and_differs_from_new_tab_and_window_agents() {
    let acc = Accelerator::from_str(NEW_SESSION_ACCELERATOR).unwrap_or_else(|e| panic!("'{NEW_SESSION_ACCELERATOR}' must parse: {e:?}"));
    assert_ne!(acc, Accelerator::from_str(NEW_TAB_ACCELERATOR).unwrap(), "differs from New Tab (Command + T)");
    assert_ne!(acc, Accelerator::from_str("CmdOrCtrl+Shift+A").unwrap(), "differs from Window ▸ Agents");
    let code = menu_rs_code();
    let same = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok())
        .filter(|a| *a == acc)
        .count();
    assert_eq!(same, 1, "Control + Shift + T is registered exactly once in menu.rs");
}

#[test]
fn ac111_6_menu_item_carries_the_english_label_and_the_constants() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "NEW_SESSION_ITEM_ID").expect("menu.rs must build MenuItem::with_id(… NEW_SESSION_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
    assert_eq!(first_string_literal(call), Some("New Session…"));
    assert!(is_ascii_english("New Session…"));
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(last_argument(call), "Some(NEW_SESSION_ACCELERATOR)", "the accelerator is the constant: {call}");
    assert_eq!(item_binding(&code, "MenuItem", "NEW_SESSION_ITEM_ID"), "new_session_item");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "New Session…").count(), 1, "one label literal");
}

#[test]
fn ac111_6_file_menu_places_new_session_right_after_duplicate_window_and_ssh_machines_after_it() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    assert_eq!(
        idents,
        [
            "new_window_item",
            "new_tab_item",
            "duplicate_window_item",
            "new_session_item",
            "ssh_machines_item",
            "web_sep",
            // 要件131 で改めた(main の取り込み 2026-12-24・仕様の変更に合わせる。根拠= req-131.md 契約1 の 1・2): Open … on Web の直後に、それぞれ Open … in Browser。20 → 22。
            "open_repository_on_web_item",
            "open_repository_in_browser_item",
            "open_file_on_web_item",
            "open_file_in_browser_item",
            "open_url_item",
            "new_window_sep",
            "open_file_item",
            "open_folder_item",
            "file_sep",
            "close_tab_item",
            "close_window_item",
            "close_sep",
            "save_item",
            "save_as_item",
            "save_sep",
            "print_item",
        ],
        "File: 22 entries, New Session… right after Duplicate Window: {idents:?}"
    );
    assert_eq!(code.matches("new_session_item").count(), 2, "new_session_item is bound once and placed once (in File)");
    for label in ["View", "Window", "Edit", "Go", "Format"] {
        if let Some(call) = submenu_call_with_label(&code, label) {
            assert!(!submenu_item_idents(call).contains(&"new_session_item"), "{label} must not hold new_session_item");
        }
    }
}

#[test]
fn ac111_6_lib_rs_dispatches_new_session_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let body = menu_arm_body(block, "menu::NEW_SESSION_ITEM_ID");
    assert!(
        squash(body).contains(&squash("menu::handle_menu_open_click(app_handle, menu::MENU_NEW_SESSION_EVENT)")),
        "the arm emits MENU_NEW_SESSION_EVENT to the focused window (the window shows its Sessions panel and opens the kind menu): {body}"
    );
    assert_eq!(block.matches("menu::NEW_SESSION_ITEM_ID").count(), 1, "dispatched exactly once");
}

#[test]
fn ac111_6_new_terminal_tab_new_tmux_session_and_new_agent_session_are_gone() {
    let code = menu_rs_code();
    let lib = lib_rs_code();
    for name in [
        "NEW_TERMINAL_TAB_ITEM_ID",
        "MENU_NEW_TERMINAL_TAB_EVENT",
        "NEW_TERMINAL_TAB_ACCELERATOR",
        "NEW_TMUX_SESSION_ITEM_ID",
        "MENU_NEW_TMUX_SESSION_EVENT",
        "NEW_TMUX_SESSION_ACCELERATOR",
        "NEW_AGENT_SESSION_ITEM_ID",
        "MENU_NEW_AGENT_SESSION_EVENT",
        "NEW_AGENT_SESSION_ACCELERATOR",
    ] {
        assert!(!code.contains(name), "menu.rs no longer has {name}");
        assert!(!lib.contains(name), "lib.rs no longer dispatches {name}");
    }
    let literals = string_literals(&code);
    for label in ["New Terminal Tab", "New tmux Session", "New Agent Session…", "Ctrl+Shift+Backquote", "Ctrl+Shift+A"] {
        assert!(!literals.iter().any(|s| s == label), "menu.rs no longer carries {label:?}");
    }
    for binding in ["new_terminal_tab_item", "new_tmux_session_item", "new_agent_session_item"] {
        assert!(!code.contains(binding), "menu.rs no longer builds {binding}");
    }
    // Window ▸ Agents keeps Shift + Command + A (契約15)
    assert!(literals.iter().any(|s| s == "CmdOrCtrl+Shift+A"), "Window ▸ Agents keeps CmdOrCtrl+Shift+A");
    let ts = read_repo_or_empty("src/lib/layout/tab-menu.ts");
    for name in ["MENU_NEW_TERMINAL_TAB_EVENT", "MENU_NEW_TMUX_SESSION_EVENT", "MENU_NEW_AGENT_SESSION_EVENT"] {
        assert!(!ts.contains(name), "tab-menu.ts no longer exports {name}");
    }
}
