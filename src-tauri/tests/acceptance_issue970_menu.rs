//! Issue #970 の受け入れテスト — ターミナルだけの配色の Rust 層のソース走査(AC-970-4 メニュー・AC-970-3 の配線)
//!
//! `acceptance_req56.rs` / `acceptance_req56_stage2.rs` と同じく**ソースをテキストとして読んで**判定する。関数は呼ばない
//! (呼ぶ側は `acceptance_issue970.rs`)ので、実装前でもこのファイル自体はコンパイルでき、落ちるのはアサートの側=赤の理由が読める。
//! muda のメニューは main thread と `AppHandle` が要り、`CheckMenuItem` をテストで作れないので、組み立て・振り分け・チェックの
//! 付け直しの配線は走査で固定する(acceptance_req74_menu_check_revert.rs の判断と同じ)。
//!
//! 判定範囲:
//! - AC-970-4(並び) View ▸ Appearance = Light, Dark, System, Terminal ▸, ─, Default, (themes/ のテーマ), ─,
//!   Export Default Theme…。Terminal ▸ = Same as App, Light, Dark の 3 つの `CheckMenuItem`(helper `terminal_theme_item`
//!   1 か所で作る・ショートカットなし・起動時のチェックは設定の値=リテラルの true / false でない)。`THEME_LIST_START` は
//!   Default の直後の位置
//! - AC-970-4(クリック) `lib.rs` の `on_menu_event` が `menu::terminal_theme_of_item_id(id)` で見分けて
//!   `menu::handle_terminal_theme_click(app_handle, mode)` を呼ぶ。ハンドラは settings.json に書き(`theme::set_terminal_theme`)→
//!   3 項目のチェックを付け直し(`sync_terminal_theme_checks`=muda の自動反転に頼らない)→ `poke_watcher`。書けないときは
//!   ダイアログ。自分では emit しない(配るのは watcher=経路は 1 本)
//! - AC-970-4(追従) settings.json をほかのアプリで書き換えたときも、theme.rs の watcher の経路(reconcile)が
//!   `sync_terminal_theme_checks` を解決済みテーマの terminal で呼ぶ
//! - AC-970-3(経路は 1 本) `resolve_theme` が `settings::terminal_theme_of` で読む。新しい command を足さない
//!   (`generate_handler!` に terminal の配色の command が無い。起動時は `get_theme`・変化は `theme_changed`)
//!
//! 判定しないもの: 実クリック・ダイアログの見た目・チェックの実際の付き方(AC-970-7 の実機)。
//!
//! ## 確定契約(implementer はこれに従う。値と純関数は acceptance_issue970.rs の確定契約)
//!
//! ```ignore
//! // --- src-tauri/src/menu.rs
//! /// View ▸ Appearance ▸ Terminal の 1 項目(CheckMenuItem)。これが Terminal の項目を作る唯一の場所。
//! fn terminal_theme_item<R: Runtime>(app: &AppHandle<R>, mode: &str, <起動時のチェックを決める引数>) -> tauri::Result<CheckMenuItem<R>> {
//!     CheckMenuItem::with_id(app, terminal_theme_item_id(mode), terminal_theme_label(mode).unwrap_or(mode), true, <checked: リテラルでない式>, None::<&str>)
//! }
//! // build() の中(appearance_menu より前):
//! let appearance_terminal_app_item = terminal_theme_item(app, "app", …)?;
//! let appearance_terminal_light_item = terminal_theme_item(app, "light", …)?;
//! let appearance_terminal_dark_item = terminal_theme_item(app, "dark", …)?;
//! let appearance_terminal_menu = Submenu::with_id_and_items(app, APPEARANCE_TERMINAL_MENU_ID, "Terminal", true,
//!     &[&appearance_terminal_app_item, &appearance_terminal_light_item, &appearance_terminal_dark_item])?;
//! // 起動時のチェック= 設定の値(ThemeState の current().terminal などから terminal_theme_checks で決める)。
//! let appearance_menu = Submenu::with_id_and_items(app, APPEARANCE_MENU_ID, "Appearance", true, &[
//!     &appearance_light_item, &appearance_dark_item, &appearance_system_item, &appearance_terminal_menu,
//!     &appearance_theme_sep, &appearance_default_item, &appearance_export_sep, &export_default_theme_item])?;
//! const THEME_LIST_START: usize = 6;   // Light, Dark, System, Terminal, ─, Default の次
//!
//! /// 3 項目のチェックを `mode` の 1 つだけに付け直す(terminal_theme_checks の組で set_checked)。
//! pub fn sync_terminal_theme_checks<R: Runtime>(app: &AppHandle<R>, mode: &str);
//! /// Terminal の項目を押した: settings.json の appearance.terminalTheme だけを書き(theme::set_terminal_theme・
//! /// 置き場は settings::default_settings_path)、チェックを付け直し、poke_watcher。書けなければダイアログ 1 つで、
//! /// チェックは今の値に戻す。emit しない。
//! pub fn handle_terminal_theme_click(app: &AppHandle<Wry>, mode: &str);
//!
//! // --- src-tauri/src/lib.rs の on_menu_event(`_ =>` より前)
//! id if let Some(mode) = menu::terminal_theme_of_item_id(id) => {
//!     menu::handle_terminal_theme_click(app_handle, mode);
//! }
//!
//! // --- src-tauri/src/theme.rs
//! // resolve_theme は settings::terminal_theme_of で読む。reconcile(watcher の経路)は解決済みテーマの terminal で
//! // crate::menu::sync_terminal_theme_checks(app, &theme.terminal) を呼ぶ(ほかのアプリで書き換えたときもチェックが追う)。
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 項目は helper 1 か所で作る形に決めた(View ▸ Alerts の `alert_kind_item`・Panels の `panel_item` と同じ家風)。
//!   menu.rs の `CheckMenuItem::with_id(` は 8 → 9(既存のテストの数の固定を 9 に改めた=由谷承認 2026-12-10 11:56 の範囲)
//! - 項目の束縛名は `appearance_terminal_<mode>_item`、サブメニューは `appearance_terminal_menu` に固定した(走査で並びを見るため)
//! - 「起動時に設定の値にチェック」は、helper の checked の引数と build の呼び出しの 3 つ目の引数がリテラルの true / false で
//!   ないことで見る(値の決め方=どこから今の値を取るかは縛らない。組の正しさは純関数 terminal_theme_checks で見る)
//! - 「書けないときチェックを今の値に戻す」は、ハンドラが sync_terminal_theme_checks とダイアログの両方を持つことまでを走査で見る。
//!   戻す値が「今の値」であることは走査では確かめきれない(reviewer と AC-970-7 で見る)
//! - チェックの付け直しは `revert_check_toggle` ではなく 3 項目すべての set_checked にした(ラジオの形は 1 つを反転し戻すだけでは
//!   作れない。押した項目以外の 2 つも外す必要がある)
//!
//! ## 実装前の見立て(赤の理由)
//! - menu.rs に "Terminal" のサブメニュー・`terminal_theme_item`・`sync_terminal_theme_checks`・`handle_terminal_theme_click` が無い
//! - lib.rs に `terminal_theme_of_item_id` の腕が無い・theme.rs に `terminal_theme_of(` / `sync_terminal_theme_checks(` が無い
//! - `THEME_LIST_START` が 5 のまま(Default の位置 5 + 1 = 6 にならない)
//! - (見張り=今も緑)`generate_handler!` に terminal の配色の command が無い

use std::collections::BTreeSet;
use std::path::PathBuf;

// ---------------------------------------------------------------------------
// 共通ヘルパ — acceptance_req56_stage2.rs と同じ流儀(コメント落とし・括弧の対応)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{} must be readable: {e}", path.display()))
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
    strip_line_comments(&read_source("src/menu.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(&read_source("src/lib.rs"))
}

fn theme_rs_code() -> String {
    strip_line_comments(&read_source("src/theme.rs"))
}

/// `open` の位置の開き括弧に対応する閉じ括弧の位置(文字列・文字リテラル・コメントの中の括弧は数えない)。
fn matching_close(code: &str, open: usize) -> usize {
    let bytes = code.as_bytes();
    let n = bytes.len();
    let mut depth = 0usize;
    let mut i = open;
    while i < n {
        let b = bytes[i];
        match b {
            b'/' if i + 1 < n && bytes[i + 1] == b'/' => {
                i = code[i..].find('\n').map_or(n, |p| i + p);
                continue;
            }
            b'/' if i + 1 < n && bytes[i + 1] == b'*' => {
                i = code[i + 2..].find("*/").map_or(n, |p| i + 2 + p + 2);
                continue;
            }
            b'"' => {
                let mut hashes = 0;
                let mut j = i;
                while j > 0 && bytes[j - 1] == b'#' {
                    hashes += 1;
                    j -= 1;
                }
                let raw = j > 0 && bytes[j - 1] == b'r';
                if raw {
                    let close = "\"".to_string() + &"#".repeat(hashes);
                    i = code[i + 1..].find(&close).map_or(n, |p| i + 1 + p + close.len());
                } else {
                    i += 1;
                    while i < n && bytes[i] != b'"' {
                        if bytes[i] == b'\\' {
                            i += 1;
                        }
                        i += 1;
                    }
                    i += 1;
                }
                continue;
            }
            b'\'' => {
                if i + 1 < n && bytes[i + 1] == b'\\' {
                    i = code[i + 2..].find('\'').map_or(n, |p| i + 2 + p + 1);
                    continue;
                }
                let next_char_len = code[i + 1..].chars().next().map_or(1, char::len_utf8);
                if i + 1 + next_char_len < n && bytes[i + 1 + next_char_len] == b'\'' {
                    i += 2 + next_char_len;
                    continue;
                }
                i += 1;
                continue;
            }
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth -= 1;
                if depth == 0 {
                    return i;
                }
            }
            _ => {}
        }
        i += 1;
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

/// 呼び出し `f(a, b(c, d), …)` の引数(最上位のカンマで分ける・前後の空白を落とす)。
fn top_level_args(call: &str) -> Vec<&str> {
    let open = call.find('(').expect("call must have '('");
    let inner = &call[open + 1..call.len() - 1];
    let mut args = Vec::new();
    let mut depth = 0i32;
    let mut start = 0;
    let mut in_str = false;
    let bytes = inner.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let c = bytes[i];
        if in_str {
            if c == b'\\' {
                i += 2;
                continue;
            }
            if c == b'"' {
                in_str = false;
            }
        } else {
            match c {
                b'"' => in_str = true,
                b'(' | b'[' | b'{' | b'<' => depth += 1,
                b')' | b']' | b'}' | b'>' => depth -= 1,
                b',' if depth == 0 => {
                    args.push(inner[start..i].trim());
                    start = i + 1;
                }
                _ => {}
            }
        }
        i += 1;
    }
    let last = inner[start..].trim();
    if !last.is_empty() {
        args.push(last);
    }
    args
}

fn submenu_calls_with_label<'a>(code: &'a str, label: &str) -> Vec<&'a str> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("Submenu::with_") {
        let start = search + rel;
        let call = balanced_call(code, start);
        search = start + "Submenu::with_".len();
        if first_string_literal(call) == Some(label) {
            out.push(call);
        }
    }
    out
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

fn menu_item_call_using<'a>(code: &'a str, const_name: &str) -> Option<&'a str> {
    let mut search = 0;
    while let Some(rel) = code[search..].find("MenuItem::with_id(") {
        let start = search + rel;
        let call = balanced_call(code, start);
        search = start + "MenuItem::with_id(".len();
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

fn menu_item_binding<'a>(code: &'a str, const_name: &str) -> &'a str {
    let call = menu_item_call_using(code, const_name)
        .unwrap_or_else(|| panic!("menu.rs must build a MenuItem with {const_name}"));
    let use_pos = call.as_ptr() as usize - code.as_ptr() as usize;
    let_binding_before(code, use_pos, const_name)
}

fn binding_of_call<'a>(code: &'a str, call: &str, what: &str) -> &'a str {
    let use_pos = call.as_ptr() as usize - code.as_ptr() as usize;
    let_binding_before(code, use_pos, what)
}

fn separator_bindings(code: &str) -> BTreeSet<&str> {
    code.match_indices("PredefinedMenuItem::separator(")
        .map(|(pos, _)| let_binding_before(code, pos, "PredefinedMenuItem::separator"))
        .collect()
}

fn fn_decl_start(code: &str, name: &str) -> Option<usize> {
    let needle = format!("fn {name}");
    let mut search = 0;
    while let Some(rel) = code[search..].find(&needle) {
        let start = search + rel;
        let after = start + needle.len();
        match code.as_bytes().get(after) {
            Some(b'(') | Some(b'<') => return Some(start),
            _ => search = after,
        }
    }
    None
}

fn fn_body<'a>(code: &'a str, name: &str) -> &'a str {
    let start = fn_decl_start(code, name).unwrap_or_else(|| panic!("source must define `fn {name}(...`"));
    let open = code[start..].find('{').expect("fn must have a body") + start;
    let close = matching_close(code, open);
    &code[open..=close]
}

fn has_fn(code: &str, name: &str) -> bool {
    fn_decl_start(code, name).is_some()
}

/// `pub fn <name>(` / `pub fn <name><…>(` が宣言されているか。
fn has_pub_fn(code: &str, name: &str) -> bool {
    match fn_decl_start(code, name) {
        Some(at) => code[..at].trim_end().ends_with("pub"),
        None => false,
    }
}

fn fn_names(code: &str) -> Vec<&str> {
    code.match_indices("fn ")
        .filter_map(|(pos, _)| {
            let rest = &code[pos + 3..];
            let end = rest.find(|c: char| !(c.is_alphanumeric() || c == '_'))?;
            let name = &rest[..end];
            let next = rest.as_bytes().get(end)?;
            (!name.is_empty() && matches!(next, b'(' | b'<')).then_some(name)
        })
        .collect()
}

fn on_menu_event_block(code: &str) -> &str {
    let start = code.find("on_menu_event(").expect("lib.rs must call on_menu_event");
    balanced_call(code, start)
}

/// `on_menu_event` の中で `needle` を条件に持つ分岐の (ガードの先頭の位置, 本体 `{ … }`)。
fn arm_with<'a>(block: &'a str, needle: &str) -> (usize, &'a str) {
    let pos = block.find(needle).unwrap_or_else(|| panic!("on_menu_event must have an arm using {needle}"));
    let guard_at = block[..pos].rfind("id if ").unwrap_or_else(|| panic!("the arm using {needle} must be a guard `id if …`"));
    let arrow = block[pos..].find("=>").expect("match arm must have =>") + pos;
    let open = block[arrow..].find('{').expect("arm body must be a block") + arrow;
    let close = matching_close(block, open);
    (guard_at, &block[open..=close])
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn usize_const(code: &str, name: &str) -> Option<usize> {
    let needle = format!("const {name}: usize = ");
    let start = code.find(&needle)? + needle.len();
    let end = code[start..].find(';')? + start;
    code[start..end].trim().parse().ok()
}

/// 本体のどこかで `name(` を呼んでいる関数の名前(定義そのものは除く)。
fn callers_of<'a>(code: &'a str, name: &str) -> Vec<&'a str> {
    fn_names(code)
        .into_iter()
        .filter(|f| *f != name && fn_body(code, f).contains(&format!("{name}(")))
        .collect()
}

const MODES: [&str; 3] = ["app", "light", "dark"];

// ---------------------------------------------------------------------------
// AC-970-4 — View ▸ Appearance の並びと Terminal ▸ の 3 項目
// ---------------------------------------------------------------------------

/// 1. Appearance = Light, Dark, System, Terminal ▸, ─, Default, ─, Export Default Theme…(静的なスライス。
///    themes/ のテーマは Default の後ろに insert / append で入る)。
#[test]
fn ac970_4_appearance_holds_terminal_right_after_the_modes() {
    let code = menu_rs_code();
    let appearance = submenu_calls_with_label(&code, "Appearance");
    assert_eq!(appearance.len(), 1, "exactly one \"Appearance\" submenu");
    let terminal = submenu_calls_with_label(&code, "Terminal");
    assert_eq!(terminal.len(), 1, "menu.rs must build exactly one submenu labelled \"Terminal\" (found {})", terminal.len());
    let terminal_binding = binding_of_call(&code, terminal[0], "Terminal");
    let idents = submenu_item_idents(appearance[0]);
    let separators = separator_bindings(&code);
    let light = menu_item_binding(&code, "APPEARANCE_LIGHT_ITEM_ID");
    let dark = menu_item_binding(&code, "APPEARANCE_DARK_ITEM_ID");
    let system = menu_item_binding(&code, "APPEARANCE_SYSTEM_ITEM_ID");
    let default = menu_item_binding(&code, "APPEARANCE_DEFAULT_THEME_ITEM_ID");
    let export = menu_item_binding(&code, "EXPORT_DEFAULT_THEME_ITEM_ID");
    assert_eq!(idents.len(), 8, "Appearance = Light, Dark, System, Terminal, ─, Default, ─, Export ({idents:?})");
    assert_eq!(idents[0], light, "{idents:?}");
    assert_eq!(idents[1], dark, "{idents:?}");
    assert_eq!(idents[2], system, "{idents:?}");
    assert_eq!(idents[3], terminal_binding, "Terminal ▸ follows System ({idents:?})");
    assert!(separators.contains(idents[4]), "a separator follows Terminal ({idents:?})");
    assert_eq!(idents[5], default, "{idents:?}");
    assert!(separators.contains(idents[6]), "{idents:?}");
    assert_eq!(idents[7], export, "{idents:?}");
}

/// 2. Terminal ▸ は ID 付きのサブメニュー(`APPEARANCE_TERMINAL_MENU_ID`・有効)で、項目は app / light / dark の順の 3 つ。
///    3 つとも helper `terminal_theme_item(app, "<mode>", …)` で作り、`appearance_terminal_<mode>_item` に束縛する。
#[test]
fn ac970_4_terminal_submenu_holds_same_as_app_light_dark() {
    let code = menu_rs_code();
    let terminal = submenu_calls_with_label(&code, "Terminal");
    assert_eq!(terminal.len(), 1, "one Terminal submenu");
    let call = terminal[0];
    assert!(call.starts_with("Submenu::with_id_and_items("), "Terminal ▸ carries an id: {call}");
    assert!(call.contains("APPEARANCE_TERMINAL_MENU_ID"), "its id is APPEARANCE_TERMINAL_MENU_ID: {call}");
    let args = top_level_args(call);
    assert_eq!(args.get(3).copied(), Some("true"), "Terminal ▸ is enabled: {call}");
    let idents = submenu_item_idents(call);
    let expected: Vec<String> = MODES.iter().map(|m| format!("appearance_terminal_{m}_item")).collect();
    assert_eq!(idents, expected, "Terminal ▸ = Same as App, Light, Dark");
    let squashed = squash(&code);
    for mode in MODES {
        let binding = format!("letappearance_terminal_{mode}_item=terminal_theme_item(app,\"{mode}\"");
        assert!(squashed.contains(&binding), "menu.rs must bind `let appearance_terminal_{mode}_item = terminal_theme_item(app, \"{mode}\", …)`");
    }
}

/// 3. helper `terminal_theme_item` が CheckMenuItem を 1 つ作る: id は `terminal_theme_item_id(mode)`・ラベルは
///    `terminal_theme_label(mode)`・有効・起動時のチェックは式(リテラルの true / false でない)・ショートカットなし。
#[test]
fn ac970_4_terminal_items_are_check_items_built_by_one_helper() {
    let code = menu_rs_code();
    assert!(has_fn(&code, "terminal_theme_item"), "menu.rs must define fn terminal_theme_item");
    let body = fn_body(&code, "terminal_theme_item");
    assert_eq!(body.matches("CheckMenuItem::with_id(").count(), 1, "terminal_theme_item builds exactly one CheckMenuItem: {body}");
    let at = body.find("CheckMenuItem::with_id(").unwrap();
    let call = balanced_call(body, at);
    let args = top_level_args(call);
    assert_eq!(args.len(), 6, "CheckMenuItem::with_id takes 6 arguments: {call}");
    assert!(args[1].contains("terminal_theme_item_id("), "the id comes from terminal_theme_item_id: {call}");
    assert!(args[2].contains("terminal_theme_label("), "the label comes from terminal_theme_label: {call}");
    assert_eq!(args[3], "true", "the item is enabled: {call}");
    assert!(
        args[4] != "true" && args[4] != "false",
        "the check at startup follows the setting (not a literal): {call}"
    );
    assert!(args[5].starts_with("None"), "no accelerator: {call}");
    assert_eq!(
        code.matches("terminal_theme_item(app,").count() + code.matches("terminal_theme_item(app ,").count(),
        3,
        "the three items are made by the helper, once each"
    );
}

/// 4. 起動時のチェックは設定の値: build の 3 つの呼び出しの 3 つ目の引数もリテラルの true / false でない。
#[test]
fn ac970_4_the_startup_check_is_not_hard_coded() {
    let code = menu_rs_code();
    let body = fn_body(&code, "build");
    let calls: Vec<&str> = body.match_indices("terminal_theme_item(").map(|(at, _)| balanced_call(body, at)).collect();
    assert_eq!(calls.len(), 3, "build makes the three Terminal items: {calls:?}");
    for (call, mode) in calls.iter().zip(MODES) {
        let args = top_level_args(call);
        assert_eq!(args.len(), 3, "terminal_theme_item(app, mode, …): {call}");
        assert_eq!(args[1], format!("\"{mode}\""), "in the order app, light, dark: {call}");
        assert!(args[2] != "true" && args[2] != "false", "the startup check comes from the setting: {call}");
    }
}

/// 5. themes/ のテーマを差す位置 `THEME_LIST_START` は Default の直後(新しい並びで 6)。
#[test]
fn ac970_4_theme_list_start_follows_default() {
    let code = menu_rs_code();
    let appearance = submenu_calls_with_label(&code, "Appearance");
    assert_eq!(appearance.len(), 1);
    let idents = submenu_item_idents(appearance[0]);
    let default = menu_item_binding(&code, "APPEARANCE_DEFAULT_THEME_ITEM_ID");
    let default_at = idents.iter().position(|i| *i == default).expect("Default is in Appearance");
    assert_eq!(
        usize_const(&code, "THEME_LIST_START"),
        Some(default_at + 1),
        "THEME_LIST_START must be the position right after Default ({idents:?})"
    );
    assert_eq!(default_at + 1, 6, "Light, Dark, System, Terminal, ─, Default → the themes start at 6");
}

// ---------------------------------------------------------------------------
// AC-970-4 — チェックの付け直し・クリックの処理・振り分け
// ---------------------------------------------------------------------------

/// 6. `sync_terminal_theme_checks(app, mode)` が 3 項目すべてを set_checked で付け直す(組は terminal_theme_checks)。
#[test]
fn ac970_4_sync_sets_all_three_checks() {
    let code = menu_rs_code();
    assert!(has_pub_fn(&code, "sync_terminal_theme_checks"), "menu.rs must define `pub fn sync_terminal_theme_checks`");
    let body = fn_body(&code, "sync_terminal_theme_checks");
    assert!(body.contains("set_checked("), "it sets the checks: {body}");
    assert!(body.contains("terminal_theme_checks("), "which item is checked comes from terminal_theme_checks: {body}");
    assert!(
        body.contains("terminal_theme_item_id(") || body.contains("APPEARANCE_TERMINAL_ITEM_ID_PREFIX"),
        "it finds the three items by their ids: {body}"
    );
}

/// 7. `handle_terminal_theme_click`: settings.json に書き(theme::set_terminal_theme・default_settings_path)→
///    チェックを付け直し → poke_watcher。書けなければダイアログ。emit しない(配るのは watcher)。
#[test]
fn ac970_4_the_click_handler_writes_resyncs_and_pokes_without_emitting() {
    let code = menu_rs_code();
    assert!(has_pub_fn(&code, "handle_terminal_theme_click"), "menu.rs must define `pub fn handle_terminal_theme_click`");
    let body = fn_body(&code, "handle_terminal_theme_click");
    assert!(body.contains("default_settings_path("), "it writes the user's settings.json: {body}");
    let write_at = body.find("set_terminal_theme(").unwrap_or_else(|| panic!("it writes with theme::set_terminal_theme: {body}"));
    let poke_at = body.find("poke_watcher(").unwrap_or_else(|| panic!("it pokes the watcher: {body}"));
    assert!(write_at < poke_at, "write first, then poke the watcher: {body}");
    assert!(body.contains("sync_terminal_theme_checks("), "it sets the three checks itself (not muda's flip): {body}");
    assert!(body.contains(".dialog()"), "a file that cannot be written is told in a dialog: {body}");
    assert!(!body.contains("emit"), "the handler must not emit (the watcher broadcasts; one route): {body}");
}

/// 8. `lib.rs` の `on_menu_event` が `menu::terminal_theme_of_item_id(id)` の腕で `menu::handle_terminal_theme_click` を呼ぶ。
///    腕は `_ =>` より前で、窓へは emit しない。
#[test]
fn ac970_4_lib_rs_routes_the_terminal_items_to_the_handler() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let (guard_at, body) = arm_with(block, "menu::terminal_theme_of_item_id(");
    let guard = &block[guard_at..block[guard_at..].find("=>").unwrap() + guard_at];
    assert!(squash(guard).contains("ifletSome("), "the arm takes the mode out with `if let Some(mode)`: {guard}");
    assert!(body.contains("menu::handle_terminal_theme_click("), "the arm calls menu::handle_terminal_theme_click: {body}");
    assert!(!body.contains("emit"), "the arm does not emit to the windows: {body}");
    let catch_all = block.rfind("_ =>").unwrap_or(block.len());
    assert!(guard_at < catch_all, "the arm sits before the catch-all");
    assert_eq!(block.matches("handle_terminal_theme_click(").count(), 1, "one arm for the three items");
}

// ---------------------------------------------------------------------------
// AC-970-3・AC-970-4 — theme.rs の経路(1 本)と watcher での追従
// ---------------------------------------------------------------------------

/// 9. resolve_theme は settings::terminal_theme_of で読む(鍵の読み方は 1 か所)。
#[test]
fn ac970_3_resolve_theme_reads_the_key_through_settings() {
    let theme = theme_rs_code();
    assert!(
        squash(&theme).contains("pubterminal:String"),
        "ResolvedTheme carries `pub terminal: String` (sent as the JSON key terminal)"
    );
    let resolve = fn_body(&theme, "resolve_theme");
    let reads_directly = resolve.contains("terminal_theme_of(");
    let reads_through_helper = callers_of(&theme, "terminal_theme_of")
        .into_iter()
        .any(|helper| resolve.contains(&format!("{helper}(")));
    assert!(reads_directly || reads_through_helper, "resolve_theme must read appearance.terminalTheme with settings::terminal_theme_of");
}

/// 10. watcher の経路(spawn_watcher が呼ぶ関数= reconcile)が、解決済みテーマの terminal でチェックを付け直す
///     (settings.json をほかのアプリで書き換えたときもチェックが追う)。
#[test]
fn ac970_4_the_watcher_resyncs_the_checks_from_the_resolved_theme() {
    let theme = theme_rs_code();
    assert!(theme.contains("sync_terminal_theme_checks("), "theme.rs must call menu::sync_terminal_theme_checks");
    let watcher = fn_body(&theme, "spawn_watcher");
    let callers = callers_of(&theme, "sync_terminal_theme_checks");
    let reachable = watcher.contains("sync_terminal_theme_checks(") || callers.iter().any(|name| watcher.contains(&format!("{name}(")));
    assert!(reachable, "spawn_watcher must reach sync_terminal_theme_checks (callers: {callers:?})");
    let at = theme.find("sync_terminal_theme_checks(").unwrap();
    let call = balanced_call(&theme, at);
    assert!(call.contains(".terminal"), "the checks follow the resolved theme's terminal: {call}");
}

/// 11. 新しい command は足さない(見張り): 起動時は get_theme・変化は theme_changed の 1 本。
#[test]
fn ac970_3_no_new_command_for_the_terminal_colours() {
    let lib = lib_rs_code();
    let blocks: Vec<&str> = lib
        .match_indices("generate_handler![")
        .map(|(pos, _)| {
            let open = pos + "generate_handler!".len();
            &lib[open..=matching_close(&lib, open)]
        })
        .collect();
    assert_eq!(blocks.len(), 2, "lib.rs has two generate_handler! blocks");
    for block in blocks {
        assert!(!block.contains("terminal_theme"), "no command for the terminal colours: {block}");
        assert!(block.contains("get_theme"), "get_theme stays the startup route: {block}");
    }
}
