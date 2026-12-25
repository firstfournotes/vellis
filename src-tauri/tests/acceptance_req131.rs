//! 要件131(GitHub・GitLab のページを外部のブラウザで開く項目)の受け入れテスト — Rust の側
//! (docs/requirements/req-131.md 契約1 の 1・2・4・契約4 の 1)。
//! 対象= AC-131-1(File の並び・ショートカット無し・灰色が on Web の項目といつも同じ・クリックの振り分け)・AC-131-8 の足りない分。
//! 選んだ後の動き(AC-131-2)は `src/lib/req131.page-wiring.acceptance.test.ts`、ツリーと本文のメニューは
//! `src/lib/context-menu.req131.acceptance.test.ts`、リンクは `src/lib/external-link.req131.acceptance.test.ts` と各部品の `*.req131*.wiring.test.ts`。
//!
//! ここのテストはソースを読むだけ(新しい const を import しない=実装の前もコンパイルが通り、1 件ごとに「未実装」で赤になる)。
//!
//! ## 実装への約束(オーケストレーターの取り決め 1。implementer はこれに従う)
//! ### `src-tauri/src/menu.rs`
//! - `pub const OPEN_REPOSITORY_IN_BROWSER_ITEM_ID: &str = "open-repository-in-browser";`
//! - `pub const OPEN_FILE_IN_BROWSER_ITEM_ID: &str = "open-file-in-browser";`
//! - `pub const MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT: &str = "menu_open_repository_in_browser";`
//! - `pub const MENU_OPEN_FILE_IN_BROWSER_EVENT: &str = "menu_open_file_in_browser";`
//! - File: `Open Repository on Web` の直後に `Open Repository in Browser`、`Open File on Web` の直後に `Open File in Browser`。
//!   どちらも `MenuItem::with_id(app, <ID>, "<ラベル>", true, None::<&str>)`(on Web の項目と同じ形)
//! - 灰色: `listen_web_menu_state` の表に `(OPEN_REPOSITORY_IN_BROWSER_ITEM_ID, state.open_repository_on_web)` と
//!   `(OPEN_FILE_IN_BROWSER_ITEM_ID, state.open_file_on_web)` を足す。`WebMenuState` に欄は足さない(on Web と同じ欄=いつも同じ)
//! ### `src-tauri/src/lib.rs`(on_menu_event)
//! - 2 つの id を `menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_…_IN_BROWSER_EVENT)` へ
//! ### `src/lib/web-tab/menu.ts`
//! - 同じ名前・同じ綴りの `export const MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT` / `MENU_OPEN_FILE_IN_BROWSER_EVENT`
//!
//! ## AC-131-8 の受け持ち(既存の固定テストを使い、ここでは足りない分だけ)
//! - 依存= acceptance_req129.rs の `ac129_6_the_dependency_sets_do_not_change`(Cargo.toml と package.json)
//! - command の一覧= acceptance_req84.rs の `ac84_6_generate_handler_lists_are_unchanged`・acceptance_req93b.rs の AC-93-11
//! - capability= acceptance_req74.rs・src/html/edit.acceptance.test.ts の SHA(opener の許す URL も含む)
//! - 設定の項目= ここの `ac131_8_the_settings_keys_do_not_change`(実装の前から緑の守り)

use std::collections::BTreeSet;

const MENU_TS: &str = include_str!("../../src/lib/web-tab/menu.ts");

/// (id の const, id, イベントの const, イベント, ラベル, 対の on Web の id の const, on Web のラベル, WebMenuState の欄)
struct Pair {
    id_const: &'static str,
    id: &'static str,
    event_const: &'static str,
    event: &'static str,
    label: &'static str,
    web_id_const: &'static str,
    web_event_const: &'static str,
    web_label: &'static str,
    field: &'static str,
}

const PAIRS: [Pair; 2] = [
    Pair {
        id_const: "OPEN_REPOSITORY_IN_BROWSER_ITEM_ID",
        id: "open-repository-in-browser",
        event_const: "MENU_OPEN_REPOSITORY_IN_BROWSER_EVENT",
        event: "menu_open_repository_in_browser",
        label: "Open Repository in Browser",
        web_id_const: "OPEN_REPOSITORY_ON_WEB_ITEM_ID",
        web_event_const: "MENU_OPEN_REPOSITORY_ON_WEB_EVENT",
        web_label: "Open Repository on Web",
        field: "open_repository_on_web",
    },
    Pair {
        id_const: "OPEN_FILE_IN_BROWSER_ITEM_ID",
        id: "open-file-in-browser",
        event_const: "MENU_OPEN_FILE_IN_BROWSER_EVENT",
        event: "menu_open_file_in_browser",
        label: "Open File in Browser",
        web_id_const: "OPEN_FILE_ON_WEB_ITEM_ID",
        web_event_const: "MENU_OPEN_FILE_ON_WEB_EVENT",
        web_label: "Open File on Web",
        field: "open_file_on_web",
    },
];

// ---------------------------------------------------------------------------
// helpers — acceptance_req93b.rs と同じ
// ---------------------------------------------------------------------------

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

fn tokens(s: &str) -> Vec<&str> {
    s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|t| !t.is_empty()).collect()
}

/// 単語 `word` が出る回数(`foo_bar` の中の `bar` には当たらない)。
fn word_count(code: &str, word: &str) -> usize {
    tokens(code).into_iter().filter(|t| *t == word).count()
}

// ---------------------------------------------------------------------------
// AC-131-1 — File の並び・ショートカット無し・灰色
// ---------------------------------------------------------------------------

/// 1. id とイベントの綴り。イベントは TS 側(menu.ts)と同じ。
#[test]
fn ac131_1_ids_and_events_are_defined_and_mirrored_in_ts() {
    let code = menu_rs_code();
    for p in &PAIRS {
        assert_eq!(str_const(&code, p.id_const), Some(p.id), "menu.rs: pub const {}", p.id_const);
        assert_eq!(str_const(&code, p.event_const), Some(p.event), "menu.rs: pub const {}", p.event_const);
        assert_eq!(ts_string_const(MENU_TS, p.event_const), p.event, "src/lib/web-tab/menu.ts: {}", p.event_const);
    }
}

/// 2. 英語のラベルで、ショートカットが無く、作り方(始めの有効・無効も)が対の on Web の項目と同じ。on Web のラベルは変わらない(契約1 の 4)。
#[test]
fn ac131_1_the_items_have_no_shortcut_and_are_built_like_the_on_web_ones() {
    let code = menu_rs_code();
    for p in &PAIRS {
        let call = item_call_using(&code, "MenuItem", p.id_const).unwrap_or_else(|| panic!("menu.rs must build MenuItem::with_id(… {} …)", p.id_const));
        assert_eq!(first_string_literal(call), Some(p.label));
        assert_eq!(squash(&last_argument(call)), "None::<&str>", "{} has no shortcut: {call}", p.label);
        let web = item_call_using(&code, "MenuItem", p.web_id_const).expect("the on Web item stays");
        assert_eq!(first_string_literal(web), Some(p.web_label), "the on Web item keeps its name");
        assert_eq!(
            squash(call),
            squash(web).replace(p.web_id_const, p.id_const).replace(&squash(p.web_label), &squash(p.label)),
            "{} is built like {}",
            p.label,
            p.web_label
        );
    }
}

/// 3. File の並び: Open Repository on Web → Open Repository in Browser → Open File on Web → Open File in Browser → Open URL… が続けて並ぶ。
///    (File 全体の 24 項目の並びは acceptance_req93b.rs ほかの EXPECTED_FILE。)
#[test]
fn ac131_1_the_five_web_items_are_in_order_in_file() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs builds File");
    let items = submenu_item_idents(file);
    let expected: Vec<String> = [
        "OPEN_REPOSITORY_ON_WEB_ITEM_ID",
        "OPEN_REPOSITORY_IN_BROWSER_ITEM_ID",
        "OPEN_FILE_ON_WEB_ITEM_ID",
        "OPEN_FILE_IN_BROWSER_ITEM_ID",
        "OPEN_URL_ITEM_ID",
    ]
    .iter()
    .map(|id| item_binding(&code, "MenuItem", id))
    .collect();
    let first = items.iter().position(|i| *i == expected[0]).expect("Open Repository on Web is in File");
    assert_eq!(items[first..first + 5].to_vec(), expected, "File: {items:?}");
}

/// 4. 足した 2 つは File に 1 回ずつだけ(ほかのメニューに無い)。
#[test]
fn ac131_1_the_items_are_only_in_file() {
    let code = menu_rs_code();
    for p in &PAIRS {
        let binding = item_binding(&code, "MenuItem", p.id_const);
        // 宣言(let)と File の一覧の 2 回だけ
        assert_eq!(word_count(&code, &binding), 2, "{binding} is declared once and listed once");
        let file = submenu_call_with_label(&code, "File").expect("menu.rs builds File");
        assert_eq!(submenu_item_idents(file).iter().filter(|i| **i == binding).count(), 1, "{binding} is in File");
    }
}

/// 5. 灰色は対の on Web の項目といつも同じ: `listen_web_menu_state` が同じ欄から両方を切り替え、ほかに片方だけを切り替える所が無い。
#[test]
fn ac131_1_gray_follows_the_same_field_as_the_on_web_item() {
    let code = menu_rs_code();
    let body = squash(&fn_body(&code, "listen_web_menu_state"));
    for p in &PAIRS {
        for id in [p.web_id_const, p.id_const] {
            let row = format!("({id},state.{})", p.field);
            assert_eq!(body.matches(&row).count(), 1, "listen_web_menu_state has the row {row}: {body}");
        }
        assert_eq!(word_count(&code, p.id_const), word_count(&code, p.web_id_const), "{} is used wherever {} is", p.id_const, p.web_id_const);
    }
}

/// 6. `WebMenuState` の欄は増えない(on Web の欄をそのまま使う=報告の形も TS の側も変わらない)。
#[test]
fn ac131_1_the_report_of_the_window_keeps_its_fields() {
    let code = menu_rs_code();
    let at = code.find("struct WebMenuState").expect("menu.rs declares struct WebMenuState");
    let open = code[at..].find('{').expect("struct body") + at;
    let fields: Vec<&str> = code[open + 1..matching_close(&code, open)]
        .split(',')
        .filter_map(|f| f.split(':').next())
        .map(str::trim)
        .filter(|f| !f.is_empty())
        .collect();
    assert_eq!(fields, ["label", "open_repository_on_web", "open_file_on_web", "find_replace", "find_in_folder"]);
}

/// 7. クリックは前面の窓へイベントで渡す(on Web と同じ道)。on Web の振り分けは変わらない(契約1 の 4)。
#[test]
fn ac131_1_clicks_go_to_the_focused_window_as_events() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    for p in &PAIRS {
        for (id, event) in [(p.web_id_const, p.web_event_const), (p.id_const, p.event_const)] {
            let arm = squash(menu_arm_body(block, &format!("menu::{id}")));
            assert_eq!(arm, format!("{{menu::handle_menu_open_click(app_handle,menu::{event});}}"), "the arm of {id}");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-131-8 — 設定の項目は変わらない(実装の前から緑の守り)
// ---------------------------------------------------------------------------

/// 8. settings.json のキーの一覧(settings.rs の `*_KEY`)が要件131 の開始時点(2026-12-23)のまま。いつも開く先を選ぶ設定は足さない((a))。
#[test]
fn ac131_8_the_settings_keys_do_not_change() {
    let code = strip_line_comments(include_str!("../src/settings.rs"));
    let keys: BTreeSet<&str> = code
        .match_indices("pub const ")
        .filter_map(|(at, m)| {
            let rest = &code[at + m.len()..];
            let name = &rest[..rest.find(':')?];
            name.ends_with("_KEY").then(|| str_const(&code, name)).flatten()
        })
        .collect();
    assert_eq!(keys, BTreeSet::from(["files.exclude", "search.exclude", "appearance.theme", "appearance.terminalTheme", "agents.remoteHosts"]));
}
