//! 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — Rust のソース走査・構成
//! (docs/requirements/req-93.md・2026-12-03)。
//!
//! 見る AC: **AC-93-10**(メニュー=契約2 の 4・5、契約7 の 3 の灰色)・**AC-93-11**(安全と構成=契約11・13)・**AC-93-13**(門=契約11 の 1)・
//! **AC-93-14**(窓の検索=契約13 の 4)・**AC-93-15**(iframe の判定=契約4 の 4 の配線)、および command の登録(要件側更新の承認(案) 2)。
//! 純関数は acceptance_req93.rs。流儀は acceptance_req92b.rs / acceptance_req76b.rs(コメントを落とし、括弧の対応で切り出す)。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-03)
//!
//! ```text
//! src-tauri/src/lib.rs
//!   pub mod web_tab;
//!   .manage(web_tab::WebTabs::default())
//!   generate_handler![ … terminal_kill, terminal_dropped_paths, <WEB_TAB_COMMANDS の 13 個をこの順で> (, __test_list_windows) ]   両方の一覧(51/50 → 64/63 → main の取り込み(2026-12-04)で #908 の terminal_dropped_paths が入り 65/64)
//!   両方の `invoke_handler(` は `web_tab::admit(invoke)` を通し、`None => true`(断ったら処理済み)。試作の `typed_handler` の形で可
//!   on_menu_event: `id if id == menu::OPEN_REPOSITORY_ON_WEB_ITEM_ID => { menu::handle_menu_open_click(app_handle, menu::MENU_OPEN_REPOSITORY_ON_WEB_EVENT); }`
//!                  同じ形で OPEN_FILE_ON_WEB_ITEM_ID / OPEN_URL_ITEM_ID
//!   setup: `menu::listen_web_menu_state(app.handle());` を 1 回
//!   試作専用(`web_tab_spike_config`・`dev_ipc_probe`・`spike_start`・`VELLIS_SPIKE_*`・`typed_handler` 以外の spike の名)は無い
//!
//! src-tauri/src/menu.rs
//!   pub const OPEN_REPOSITORY_ON_WEB_ITEM_ID: &str = "open-repository-on-web";
//!   pub const OPEN_FILE_ON_WEB_ITEM_ID: &str = "open-file-on-web";
//!   pub const OPEN_URL_ITEM_ID: &str = "open-url";
//!   pub const MENU_OPEN_REPOSITORY_ON_WEB_EVENT: &str = "menu_open_repository_on_web";   // src/lib/web-tab/menu.ts の同名の const と同じ綴り
//!   pub const MENU_OPEN_FILE_ON_WEB_EVENT: &str = "menu_open_file_on_web";
//!   pub const MENU_OPEN_URL_EVENT: &str = "menu_open_url";
//!   pub const WEB_MENU_STATE_EVENT: &str = "web_menu_state";                             // 窓 → Rust(tab_state と同じ流儀)
//!   let web_sep = PredefinedMenuItem::separator(app)?;
//!   let open_repository_on_web_item = MenuItem::with_id(app, OPEN_REPOSITORY_ON_WEB_ITEM_ID, "Open Repository on Web", true, None::<&str>)?;
//!   let open_file_on_web_item = MenuItem::with_id(app, OPEN_FILE_ON_WEB_ITEM_ID, "Open File on Web", true, None::<&str>)?;
//!   let open_url_item = MenuItem::with_id(app, OPEN_URL_ITEM_ID, "Open URL…", true, None::<&str>)?;
//!   File: … new_terminal_tab_item, web_sep, open_repository_on_web_item, open_file_on_web_item, open_url_item, new_window_sep, …(15 → 19)
//!   struct WebMenuState { label, open_repository_on_web: bool, open_file_on_web: bool, find_replace: bool, find_in_folder: bool }
//!   pub fn listen_web_menu_state(app: &AppHandle<Wry>)   // 前面の窓(focused_or_first_window / raw_check_applies)の報告だけで、
//!       OPEN_REPOSITORY_ON_WEB_ITEM_ID / OPEN_FILE_ON_WEB_ITEM_ID / FIND_REPLACE_ITEM_ID / FIND_IN_FOLDER_ITEM_ID を set_enabled。
//!       Find…(FIND_ITEM_ID)・Zoom の 3 項目・Print(PRINT_ITEM_ID=set_print_available の経路)には触らない
//!   `webview_windows()` / `get_webview_window(` を使わない(focused_or_first_window は Window を返す)
//!
//! src-tauri/src/web_tab/mod.rs(試作を土台に。契約13 の 3: add_child を呼ぶのはここだけ)
//!   ~~pub const DATA_STORE_ID: [u8; 16]~~        契約10 の 1 → 2026-12-04 決定 (m) で改まった: 保存先はディスクに書かない(.incognito(true))。
//!                                                識別子 vellis-web-tab-1 は vault::LEGACY_STORE_ID として消去にだけ残る(契約13 の 7・acceptance_req93d.rs)
//!   pub struct WebTabs(managed state)   pub fn admit(invoke) -> Option<Invoke>   pub fn require_frame_probe(installed: bool) -> Result<(), String>
//!   #[tauri::command] web_tab_create: require_frame_probe(native::frame_probe::installed() …) を add_child の前に。builder は
//!       .incognito(true)(決定 (m)。data_store_identifier は使わない)と .disable_drag_drop_handler() を付け、on_navigation / on_new_window は policy::classify で判定、
//!       on_new_window は NewWindowResponse::Deny、on_download は DownloadEvent::Requested で false(ブラウザへ)。既定のブラウザは opener の open_url
//!   ログは tracing(eprintln! / println! / dbg! は無い)。URL は `loggable(` を通してだけ出す(契約11 の 5)
//!   環境変数の分岐(std::env::var)・git のコマンド(std::process)・ネットワーク(reqwest など)は無い
//!
//! src-tauri/src/web_tab/native.rs(macOS)   pub mod frame_probe { pub unsafe fn install_from(..) -> bool; pub fn installed() -> bool; pub fn in_subframe() -> bool }
//!
//! src-tauri/Cargo.toml   tauri = { version = "2", features = ["devtools", "unstable"] }(契約13 の 1)。objc2-web-kit / block2 は直接の依存にしない(契約13 の 2・契約7 の 2)
//! src-tauri/capabilities/*.json   `remote` を書かない・windows は ["main", "vellis-*"] のまま(web-* は入らない)
//! src-tauri/tauri.conf.json の CSP・src-tauri/Entitlements.plist は変えない(契約11 の 4)
//! src-tauri/src/**/*.rs   `webview_windows(` / `get_webview_window(` は src/print.rs だけ。`#[tauri::command]` の引数に `WebviewWindow` は無い(契約13 の 4)
//! src/lib/web-tab/menu.ts   export const MENU_OPEN_REPOSITORY_ON_WEB_EVENT / MENU_OPEN_FILE_ON_WEB_EVENT / MENU_OPEN_URL_EVENT / WEB_MENU_STATE_EVENT(同じ綴り)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-03)
//! - 段階1 の command は試作の 10 個(create / set_bounds / set_visible / navigate / go / zoom / find / focus / close / reset_window)+
//!   **3 個**(`web_tab_repository`=root のリポジトリ(remote の Web の URL・ホストの種類・最上位)・`web_tab_page_url`=文書 / フォルダのページの
//!   URL と知らせ(契約6 の 1)・`web_tab_local_file`=Web の URL → root の中のパス(契約6 の 2))= **13 個**。`.git` を読むのは Rust(契約3 の 1)
//!   なので、その答えを使う 3 つの口が要る。試作専用の 2 個(`web_tab_spike_config`・`dev_ipc_probe`)は入れない
//! - メニューの灰色(契約7 の 3・契約2 の 1〜2)は、tab_state と同じ流儀の**別のイベント** `web_menu_state` にした(tab_state の形を固定する
//!   既存テストを書き換えずに済む。承認(案)の範囲外のテストに触らない)。Print は既存の `set_print_available`(Web のタブが表なら文書が無い=
//!   `isPrintAvailable` が false)で灰色になるので、ここでは触らない。Find…・Zoom は今までどおり常に有効(set_enabled しない)
//! - 窓の検索(契約13 の 4)の例外は `src/print.rs` だけ(契約の「印刷の窓の処理」を文字どおりに)。self_check の `get_webview_window` も `get_window` へ
//! - `#[tauri::command]` の引数の `WebviewWindow` も禁じた(子の Web ビューを持つ窓からの command で取り出せなくなる=試作の print_current_window の直し)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use vellis_lib::menu::{
    FIND_IN_FOLDER_ITEM_ID, FIND_REPLACE_ITEM_ID, MENU_OPEN_FILE_ON_WEB_EVENT, MENU_OPEN_REPOSITORY_ON_WEB_EVENT, MENU_OPEN_URL_EVENT,
    OPEN_FILE_ON_WEB_ITEM_ID, OPEN_REPOSITORY_ON_WEB_ITEM_ID, OPEN_URL_ITEM_ID, WEB_MENU_STATE_EVENT,
};
use vellis_lib::web_tab::LABEL_PREFIX;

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

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source(rel))
}

fn web_tab_mod_code() -> String {
    strip_line_comments(&read_source_or_empty("src/web_tab/mod.rs"))
}

/// `src-tauri/src/**/*.rs`(相対パス・ソート済み・原文)。
fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .unwrap_or_else(|e| panic!("cannot read {}: {}", dir.display(), e))
            .map(|e| e.expect("dir entry").path())
            .collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let rel = path.strip_prefix(base).expect("under src").to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&path).expect("read source")));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

/// `src-tauri/src/web_tab/*.rs`(相対パス・コメントを落としたもの)。無ければ空(=未実装で赤)。
fn web_tab_sources() -> Vec<(String, String)> {
    all_rust_sources()
        .into_iter()
        .filter(|(rel, _)| rel.starts_with("web_tab/"))
        .map(|(rel, src)| (rel, strip_line_comments(&src)))
        .collect()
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

/// 文字列リテラルの中身を空白に置き換える(識別子の走査が文の中の単語に引っかからないように)。
fn mask_strings(code: &str) -> String {
    let mut out = String::with_capacity(code.len());
    let mut in_str = false;
    let mut chars = code.chars().peekable();
    while let Some(c) = chars.next() {
        if in_str {
            if c == '\\' {
                out.push(' ');
                if chars.next().is_some() {
                    out.push(' ');
                }
                continue;
            }
            if c == '"' {
                in_str = false;
                out.push('"');
            } else {
                out.push(if c == '\n' { '\n' } else { ' ' });
            }
        } else {
            out.push(c);
            if c == '"' {
                in_str = true;
            }
        }
    }
    out
}

/// `generate_handler![ … ]` の一覧(`::` の最後の名前だけ)=acceptance_req84.rs と同じ読み方。
fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        let names = code[start + 1..end]
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = end;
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

fn tokens(s: &str) -> Vec<&str> {
    s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|t| !t.is_empty()).collect()
}

/// 単語として含む(`foo_bar` の中の `bar` には当たらない)。
fn has_word(code: &str, word: &str) -> bool {
    tokens(code).contains(&word)
}

// ---------------------------------------------------------------------------
// 要件側更新の承認(案)2 — command の登録(契約13・AC-93-11 の一部)
// ---------------------------------------------------------------------------

/// 段階1 の Web のタブの command(この順・両方の一覧に 1 回ずつ)。main の取り込み(2026-12-04): 要件76 追補 #908 の
/// `terminal_dropped_paths` が terminal_kill の直後に入った(acceptance_req76d.rs)ので、13 個はその直後に並ぶ。
const WEB_TAB_COMMANDS: [&str; 13] = [
    "web_tab_create",
    "web_tab_set_bounds",
    "web_tab_set_visible",
    "web_tab_navigate",
    "web_tab_go",
    "web_tab_zoom",
    "web_tab_find",
    "web_tab_focus",
    "web_tab_close",
    "web_tab_reset_window",
    "web_tab_repository",
    "web_tab_page_url",
    "web_tab_local_file",
];

const SPIKE_ONLY: [&str; 6] = ["web_tab_spike_config", "dev_ipc_probe", "spike_start", "spike_run", "spike_flag", "VELLIS_SPIKE"];

#[test]
fn commands_the_thirteen_web_tab_commands_follow_terminal_dropped_paths_in_both_handler_lists() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in WEB_TAB_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once");
        }
        let kill = list.iter().position(|n| n == "terminal_kill").expect("terminal_kill");
        // main の取り込み(2026-12-04): terminal_kill の直後は #908 の terminal_dropped_paths(acceptance_req76d.rs)。13 個はその後ろ。
        assert_eq!(list.get(kill + 1).map(String::as_str), Some("terminal_dropped_paths"), "{which}: terminal_dropped_paths follows terminal_kill (#908)");
        let after = kill + 2;
        assert_eq!(&list[after..after + WEB_TAB_COMMANDS.len()], &WEB_TAB_COMMANDS.map(String::from), "{which}: the 13 follow terminal_dropped_paths in this order");
        for spike in SPIKE_ONLY {
            assert!(!list.iter().any(|n| n == spike), "{which}: no spike command {spike}");
        }
    }
    // main の取り込み(2026-12-04): + terminal_dropped_paths(#908)で 65 / 64。
    // 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md「要件側更新の承認」3): tmux の command 5 個(web_tab_local_file の直後)で 70 / 69。
    // reviewer P2(2026-12-05・承認 3 の範囲): `tmux_reveal` を足して 6 個 → 71 / 70。
    // 要件95 契約14(#934・2026-12-06): `tmux_rename_session` を足して 7 個 → 72 / 71。
    // 要件96 段階1(2026-12-06 要件側更新の承認 2): branches_* の 5 command を tmux_rename_session の直後に足して 77 / 76(中身の固定は acceptance_req96.rs)。
    // main の取り込み(2026-12-07・由谷承認): 要件94 の agents の 9 command(段階1 の 7 + 段階2 の 2)を一覧の末尾(branches_startup の直後。webdriver 版は __test_list_windows の前)に足して 86 / 85(位置の検査は変えない)。
    // 要件76 ステージ2 の main への取り込み(2026-12-10・由谷 OK のあと。main に合わせる): tmux_pane_path を要件94 の 9 command の後(一覧の末尾。webdriver 版は __test_list_windows の前)に足して 87 / 86。
    // 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 3): agent_panel_list・agent_panel_set_shown・agent_panel_open・agent_panel_new_session・claude_attach_open の 5 command を tmux_pane_path の直後(webdriver 版は __test_list_windows の前)に足して 92 / 91。
    // 要件103 で改めた(2026-12-10 由谷承認 2): agents_open_root・agents_root_windows・agent_root_pending の 3 command を claude_attach_open の直後(webdriver 版は __test_list_windows の前)に足して 95 / 94。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command `agents_show_root_window` を両方の一覧の agents_end_session の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 102 / 101(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!(lists[0].len(), 115, "webdriver list: 51 + terminal_dropped_paths (#908) + 13 + 7 tmux commands (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list: 50 + terminal_dropped_paths (#908) + 13 + 7 tmux commands (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
}

#[test]
fn commands_each_is_a_tauri_command_in_the_web_tab_module_and_the_module_is_declared() {
    let lib = lib_rs_code();
    assert!(lib.contains("pub mod web_tab;"), "lib.rs declares `pub mod web_tab;`");
    assert!(squash(&lib).contains(".manage(web_tab::WebTabs::default())"), "lib.rs manages web_tab::WebTabs");
    let sources = web_tab_sources();
    assert!(!sources.is_empty(), "src-tauri/src/web_tab/ must exist (契約13 の 3)");
    let module = web_tab_mod_code();
    assert!(module.contains("pub mod policy;"), "web_tab/mod.rs declares `pub mod policy;`");
    assert!(module.contains("pub mod repo;"), "web_tab/mod.rs declares `pub mod repo;`");
    let all: String = sources.iter().map(|(_, s)| s.as_str()).collect::<Vec<_>>().join("\n");
    for cmd in WEB_TAB_COMMANDS {
        let decl = fn_decl_start(&all, cmd).unwrap_or_else(|| panic!("web_tab/ must define `fn {cmd}`"));
        let before = &all[..decl];
        let attr = before.rfind("#[tauri::command]").expect("a #[tauri::command] before the fn");
        assert!(
            !before[attr..].contains("fn "),
            "{cmd}: the #[tauri::command] attribute sits right before it (found another fn in between)"
        );
    }
}

#[test]
fn commands_no_spike_only_code_remains() {
    let lib = lib_rs_code();
    for spike in SPIKE_ONLY {
        assert!(!lib.contains(spike), "lib.rs must not contain the spike's `{spike}`");
    }
    for (rel, code) in web_tab_sources() {
        for spike in SPIKE_ONLY {
            assert!(!code.contains(spike), "{rel} must not contain the spike's `{spike}`");
        }
        assert!(!code.contains("env::var"), "{rel}: no environment switches (the spike's VELLIS_SPIKE_* are gone)");
        assert!(!code.contains("IPC_PROBE"), "{rel}: no probe script");
    }
}

// ---------------------------------------------------------------------------
// AC-93-13 門(契約11 の 1)— ソース走査(Invoke はテストから作れない)
// ---------------------------------------------------------------------------

#[test]
fn ac93_13_both_invoke_handlers_pass_every_call_through_web_tab_admit() {
    let lib = lib_rs_code();
    let mut search = 0;
    let mut handlers = 0;
    while let Some(rel) = lib[search..].find(".invoke_handler(") {
        let at = search + rel;
        let call = balanced_call(&lib, at + 1);
        search = at + ".invoke_handler(".len();
        handlers += 1;
        assert!(call.contains("web_tab::admit("), "every invoke_handler must go through web_tab::admit: {call}");
        assert!(squash(call).contains("None=>true"), "a refused call is answered (None => true): {call}");
    }
    assert_eq!(handlers, 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    assert_eq!(lib.matches("web_tab::admit(").count(), 2, "one admit per handler, nowhere else");
}

#[test]
fn ac93_13_admit_refuses_web_tab_labels_before_any_command_runs() {
    let module = web_tab_mod_code();
    assert!(fn_decl_start(&module, "admit").is_some(), "web_tab/mod.rs defines `pub fn admit`");
    let body = fn_body(&module, "admit");
    assert!(body.contains("is_web_tab_label("), "admit decides by is_web_tab_label(label): {body}");
    assert!(body.contains(".label()"), "admit reads the calling webview's label: {body}");
    assert!(body.contains(".reject("), "admit answers the refused call with reject(…): {body}");
    assert!(body.contains("None"), "admit returns None for a refused call: {body}");
    assert!(!body.contains("env::var"), "no environment bypass of the gate: {body}");
    // ラベルの接頭辞は定数 1 つ(main / vellis-* の形に当たらない)。
    assert_eq!(LABEL_PREFIX, "web-");
    assert!(!"main".starts_with(LABEL_PREFIX));
    assert!(!"vellis-".starts_with(LABEL_PREFIX));
    assert!(module.contains("pub fn is_web_tab_label("), "pub fn is_web_tab_label(label: &str) -> bool");
    assert!(fn_body(&module, "is_web_tab_label").contains("LABEL_PREFIX"), "is_web_tab_label uses LABEL_PREFIX");
}

#[test]
fn ac93_13_capabilities_do_not_reach_web_tab_labels() {
    let dir = manifest_dir().join("capabilities");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .expect("capabilities dir")
        .map(|e| e.expect("entry").path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    files.sort();
    assert!(!files.is_empty());
    for file in files {
        let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&file).expect("read")).expect("json");
        let windows = json.get("windows").and_then(|w| w.as_array()).unwrap_or_else(|| panic!("{}: windows", file.display()));
        let patterns: Vec<&str> = windows.iter().filter_map(|w| w.as_str()).collect();
        // main の取り込み(2026-12-07・由谷承認): 要件94 の capabilities/agents.json(Agents の窓)だけは ["agents"] を認める(ファイル名で分ける)。ほかのファイルは今までどおり ["main", "vellis-*"]。Web のタブのラベルに当たらない検査はすべてのファイルで残す。
        let expected: &[&str] = if file.file_name().is_some_and(|n| n == "agents.json") { &["agents"] } else { &["main", "vellis-*"] };
        assert_eq!(patterns, expected, "{}: the window list is unchanged", file.display());
        for label in ["web-1", "web-12"] {
            assert!(
                !patterns.iter().any(|p| glob_matches(p, label)),
                "{}: no capability pattern may match the Web tab label {label}",
                file.display()
            );
        }
    }
}

/// `*` だけの glob。
fn glob_matches(pattern: &str, s: &str) -> bool {
    match pattern.split_once('*') {
        None => pattern == s,
        Some((head, tail)) => s.starts_with(head) && s.ends_with(tail) && s.len() >= head.len() + tail.len(),
    }
}

// ---------------------------------------------------------------------------
// AC-93-11 安全と構成(契約11 の 4・契約13 の 1〜3・契約10 の 1)
// ---------------------------------------------------------------------------

#[test]
fn ac93_11_no_capability_mentions_remote() {
    let dir = manifest_dir().join("capabilities");
    for entry in std::fs::read_dir(&dir).expect("capabilities dir") {
        let path = entry.expect("entry").path();
        if !path.extension().is_some_and(|e| e == "json") {
            continue;
        }
        let text = std::fs::read_to_string(&path).expect("read");
        let json: serde_json::Value = serde_json::from_str(&text).expect("json");
        assert!(!json_has_key(&json, "remote"), "{}: no `remote` (契約11 の 1)", path.display());
        assert!(!text.contains("\"remote\""), "{}: no \"remote\" anywhere", path.display());
    }
}

fn json_has_key(value: &serde_json::Value, key: &str) -> bool {
    match value {
        serde_json::Value::Object(map) => map.contains_key(key) || map.values().any(|v| json_has_key(v, key)),
        serde_json::Value::Array(items) => items.iter().any(|v| json_has_key(v, key)),
        _ => false,
    }
}

const CSP: &str = "default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'";

#[test]
fn ac93_11_the_csp_and_the_entitlements_are_unchanged() {
    let conf: serde_json::Value = serde_json::from_str(&read_source("tauri.conf.json")).expect("tauri.conf.json");
    let csp = conf.pointer("/app/security/csp").and_then(|v| v.as_str()).expect("app.security.csp");
    assert_eq!(csp, CSP, "the main webview's CSP is not loosened (契約11 の 4); frame-src stays 'self' vellis-asset:");
    assert!(csp.contains("frame-src 'self' vellis-asset:;"));
    let entitlements = read_source("Entitlements.plist");
    assert!(entitlements.contains("<key>com.apple.security.cs.disable-library-validation</key>"));
    assert_eq!(entitlements.matches("<key>").count(), 1, "Entitlements.plist holds exactly the one key it had (契約11 の 4): {entitlements}");
}

#[test]
fn ac93_11_cargo_enables_tauri_unstable_and_adds_no_webkit_dependency() {
    let cargo: toml::Value = toml::from_str(&read_source("Cargo.toml")).expect("Cargo.toml");
    let tauri = cargo.get("dependencies").and_then(|d| d.get("tauri")).expect("[dependencies] tauri");
    let features: Vec<&str> = tauri
        .get("features")
        .and_then(|f| f.as_array())
        .map(|a| a.iter().filter_map(|v| v.as_str()).collect())
        .unwrap_or_default();
    assert!(features.contains(&"unstable"), "tauri features must include \"unstable\" (契約13 の 1): {features:?}");
    assert!(features.contains(&"devtools"), "devtools stays: {features:?}");
    let text = read_source("Cargo.toml");
    for forbidden in ["objc2-web-kit", "block2", "git2", "gix", "webkit2gtk"] {
        let declared = text.lines().any(|l| {
            let t = l.trim_start();
            !t.starts_with('#') && (t.starts_with(&format!("{forbidden} ")) || t.starts_with(&format!("{forbidden}=")) || t.starts_with(&format!("\"{forbidden}\"")))
        });
        assert!(!declared, "Cargo.toml must not declare `{forbidden}` as a dependency (契約13 の 2・契約7 の 2・前提)");
    }
}

#[test]
fn ac93_11_child_webviews_are_built_only_inside_web_tab() {
    let mut inside = 0;
    for (rel, src) in all_rust_sources() {
        let code = strip_line_comments(&src);
        let builds = code.matches(".add_child(").count() + code.matches("WebviewBuilder::new(").count();
        if rel.starts_with("web_tab/") {
            inside += builds;
        } else {
            assert_eq!(builds, 0, "{rel}: child webviews are created only in src/web_tab/ (契約13 の 3)");
        }
    }
    assert!(inside >= 1, "web_tab/ builds the child webview with WebviewBuilder::new(…) and add_child(…)");
}

#[test]
fn ac93_11_web_tab_create_uses_a_non_persistent_store_and_hands_drags_to_the_page() {
    let module = web_tab_mod_code();
    let body = fn_body(&module, "web_tab_create");
    // 2026-12-04 決定 (m)(契約10 の 1・13 の 7): 段階1 の `.data_store_identifier(DATA_STORE_ID)` から、ディスクに書かない保存先へ。
    assert!(body.contains(".incognito(true)"), "契約10 の 1 (m): the Web tab's webview writes nothing to disk: {body}");
    assert!(!body.contains("data_store_identifier("), "契約13 の 7: the persistent data store of 段階1 is gone: {body}");
    assert!(body.contains(".disable_drag_drop_handler()"), "契約13 の 6: drags reach the WKWebView");
    assert!(body.contains(".on_navigation("), "契約4 の 2: the main-frame net");
    assert!(body.contains(".on_new_window("), "契約4 の 5: new tab / browser");
    assert!(body.contains(".on_download("), "契約4 の 6: downloads go to the browser");
}

#[test]
fn ac93_11_navigation_new_window_and_download_follow_the_policy_table() {
    let module = web_tab_mod_code();
    let body = fn_body(&module, "web_tab_create");
    let nav_at = body.find(".on_navigation(").expect("on_navigation");
    let nav = balanced_call(&body, nav_at + 1);
    assert!(nav.contains("classify("), "on_navigation decides with policy::classify: {nav}");
    assert!(nav.contains("in_subframe()"), "契約4 の 4: frames inside the page are not judged: {nav}");
    let new_at = body.find(".on_new_window(").expect("on_new_window");
    let new_window = balanced_call(&body, new_at + 1);
    assert!(new_window.contains("classify("), "on_new_window uses the same table: {new_window}");
    assert!(new_window.contains("NewWindowResponse::Deny"), "no popup window is ever created: {new_window}");
    let dl_at = body.find(".on_download(").expect("on_download");
    let download = balanced_call(&body, dl_at + 1);
    assert!(download.contains("DownloadEvent::Requested"), "{download}");
    assert!(has_word(download, "false"), "a requested download is refused by the webview (the browser takes it): {download}");
    assert!(module.contains(".open_url("), "the default browser is reached through opener's open_url (要件88 と同じ経路)");
}

#[test]
fn ac93_11_web_tab_logs_through_tracing_and_never_a_whole_url() {
    let sources = web_tab_sources();
    assert!(!sources.is_empty());
    for (rel, code) in &sources {
        for forbidden in ["eprintln!", "println!", "dbg!"] {
            assert!(!code.contains(forbidden), "{rel}: log with tracing, not {forbidden}");
        }
        let leaks = log_leaks(code);
        assert!(leaks.is_empty(), "{rel}: logs must show a URL only through loggable(…) (契約11 の 5): {leaks:#?}");
    }
}

/// tracing のマクロの呼び出しの引数のうち、`loggable(…)` の外で URL を指す名前(url・target・page・input)を出しているもの。
fn log_leaks(code: &str) -> Vec<String> {
    let mut leaks = Vec::new();
    for name in ["warn!(", "error!(", "info!(", "debug!(", "trace!("] {
        let mut search = 0;
        while let Some(p) = code[search..].find(name) {
            let at = search + p;
            search = at + name.len();
            if code[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
                continue;
            }
            let open = at + name.len() - 1;
            let close = matching_close(code, open);
            let original = &code[open + 1..close];
            let mut outside = mask_strings(original);
            let mut s = 0;
            while let Some(q) = outside[s..].find("loggable(") {
                let a = s + q;
                let o = a + "loggable".len();
                let c = matching_close(&outside, o);
                outside.replace_range(a..=c, &" ".repeat(c + 1 - a));
                s = c + 1;
            }
            // scheme だけを出すのは URL を出すことではない(`target.scheme()`)。
            for w in ["url", "target", "page", "input"] {
                let scheme_only = format!("{w}.scheme()");
                while let Some(p) = outside.find(&scheme_only) {
                    outside.replace_range(p..p + scheme_only.len(), &" ".repeat(scheme_only.len()));
                }
            }
            let toks = tokens(&outside);
            let as_argument = ["url", "target", "page", "input"].iter().any(|w| toks.contains(w));
            let inline = ["{url", "{target", "{page", "{input"]
                .iter()
                .any(|w| original.match_indices(*w).any(|(i, m)| matches!(original[i + m.len()..].chars().next(), Some('}') | Some(':'))));
            if as_argument || inline {
                leaks.push(format!("{}{}", name.trim_end_matches('('), original.trim()));
            }
        }
    }
    leaks
}

#[test]
fn ac93_11_the_log_scan_reads_arguments_and_placeholders() {
    assert!(log_leaks("tracing::warn!(\"web_tab: open failed for {}: {}\", loggable(url), e);").is_empty());
    assert!(log_leaks("tracing::debug!(\"{label} url={}\", loggable(&target));").is_empty());
    assert!(log_leaks("tracing::info!(\"the url field was used\");").is_empty(), "words inside the message are not identifiers");
    assert!(log_leaks("tracing::debug!(\"dropped scheme={}\", target.scheme());").is_empty(), "the scheme alone is not the URL");
    assert_eq!(log_leaks("tracing::warn!(\"refused {}\", url);").len(), 1);
    assert_eq!(log_leaks("tracing::warn!(\"refused {url}\");").len(), 1);
    assert_eq!(log_leaks("tracing::debug!(\"{}\", target.as_str());").len(), 1);
    assert_eq!(log_leaks("tracing::debug!(\"{}\", input);").len(), 1);
}

#[test]
fn ac93_2_repo_reading_starts_no_process_and_opens_no_network() {
    let sources = web_tab_sources();
    let repo = sources.iter().find(|(rel, _)| rel == "web_tab/repo.rs").map(|(_, c)| c.clone()).unwrap_or_default();
    assert!(!repo.is_empty(), "src/web_tab/repo.rs must exist (契約3 の 1)");
    for (rel, code) in &sources {
        for forbidden in ["Command::new", "std::process", "process::Command", "libc::fork", "libc::exec"] {
            assert!(!code.contains(forbidden), "{rel}: git is never started as a process (契約3 の 1): {forbidden}");
        }
    }
    for forbidden in ["reqwest", "TcpStream", "UdpSocket", "tokio::net", "russh", "ssh"] {
        assert!(!has_word(&repo, forbidden) && !repo.contains(&format!("{forbidden}::")), "repo.rs reads local files only (契約3 の 6): {forbidden}");
    }
    assert!(repo.contains("packed-refs"), "repo.rs reads packed-refs");
    assert!(repo.contains("commondir"), "repo.rs follows commondir of a worktree");
    assert!(repo.contains("gitdir:"), "repo.rs follows a `gitdir:` file");
}

// ---------------------------------------------------------------------------
// AC-93-14 窓の検索(契約13 の 4)
// ---------------------------------------------------------------------------

#[test]
fn ac93_14_only_the_print_window_code_looks_windows_up_as_webview_windows() {
    let mut offenders = Vec::new();
    for (rel, src) in all_rust_sources() {
        if rel == "print.rs" {
            continue;
        }
        let code = strip_line_comments(&src);
        for needle in ["webview_windows(", "get_webview_window("] {
            for (pos, _) in code.match_indices(needle) {
                let line = code[..pos].matches('\n').count() + 1;
                offenders.push(format!("{rel}:{line} {needle}"));
            }
        }
    }
    assert!(
        offenders.is_empty(),
        "a window with a child webview is no WebviewWindow; look windows up with windows() / get_window() / get_webview() (契約13 の 4):\n{offenders:#?}"
    );
}

#[test]
fn ac93_14_no_tauri_command_takes_a_webview_window_parameter() {
    let mut offenders = Vec::new();
    for (rel, src) in all_rust_sources() {
        let code = strip_line_comments(&src);
        let mut search = 0;
        while let Some(p) = code[search..].find("#[tauri::command]") {
            let at = search + p;
            search = at + "#[tauri::command]".len();
            let Some(fn_rel) = code[search..].find("fn ") else { break };
            let fn_at = search + fn_rel;
            let Some(open_rel) = code[fn_at..].find('(') else { break };
            let open = fn_at + open_rel;
            let close = matching_close(&code, open);
            let params = &code[open..=close];
            if params.contains("WebviewWindow") {
                let name: String = code[fn_at + 3..open].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
                offenders.push(format!("{rel}: fn {name}"));
            }
        }
    }
    assert!(
        offenders.is_empty(),
        "a command of a window that holds a Web tab cannot extract WebviewWindow; take Window / Webview instead (契約13 の 4):\n{offenders:#?}"
    );
}

#[test]
fn ac93_14_the_navigation_net_exempts_web_tabs_only() {
    let nav = code_of("src/window/navigation.rs");
    assert!(nav.contains("is_web_tab_label("), "契約13 の 6: the 要件74 net lets web-* through (its own table decides); shape fixed by acceptance_req74_navigation.rs");
}

// ---------------------------------------------------------------------------
// AC-93-15 iframe の判定(契約4 の 4)— 包めたかを見てから開く
// ---------------------------------------------------------------------------

#[test]
fn ac93_15_web_tab_create_requires_the_frame_probe_before_adding_the_child() {
    let module = web_tab_mod_code();
    assert!(module.contains("pub fn require_frame_probe("), "pub fn require_frame_probe(installed: bool) -> Result<(), String>");
    assert!(module.contains("pub const FRAME_PROBE_UNAVAILABLE: &str"), "the reason is a fixed constant");
    let body = fn_body(&module, "web_tab_create");
    let gate = body.find("require_frame_probe(").expect("web_tab_create calls require_frame_probe(…)");
    let add = body.find(".add_child(").expect("web_tab_create calls add_child(…)");
    assert!(gate < add, "the probe is required before the child webview is built");
    assert!(body.contains("frame_probe::installed()") || body.contains("frame_probe::install_from("), "the value comes from native::frame_probe");
    let native = read_source_or_empty("src/web_tab/native.rs");
    assert!(native.contains("pub mod frame_probe"), "native.rs holds the frame probe");
    assert!(native.contains("pub fn installed()"), "frame_probe::installed() -> bool");
    assert!(native.contains("pub fn in_subframe()"), "frame_probe::in_subframe() -> bool");
    assert!(native.contains("decidePolicyForNavigationAction"), "the wrapped delegate method");
    assert!(native.contains("isMainFrame"), "the main frame is told from a subframe through targetFrame.isMainFrame");
}

// ---------------------------------------------------------------------------
// AC-93-10 メニュー(契約2 の 4・契約7 の 3)
// ---------------------------------------------------------------------------

// 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md 契約2 の 1): New Terminal Tab の直後に New tmux Session。19 → 20。
// 要件102 ステージ1 で改めた(2026-12-10 由谷承認 2・docs/requirements/req-102.md 契約2 の 1): New tmux Session の直後に New Agent Session…。20 → 21。
// 要件98 ステージ2 で改めた(2026-12-10 由谷承認・docs/requirements/req-98.md 契約11): New tmux Session の近く(要件102 の New Agent Session… の直後)に SSH Machines…。21 → 22。
// 要件111 ステージ1 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md (e)・契約7・9・AC-111-6): New Terminal Tab・New tmux Session・New Agent Session… を New Session… 1 つ(Duplicate Window の直後)にし、SSH Machines… はその直後。22 → 20。前= …duplicate_window_item, new_terminal_tab_item, new_tmux_session_item, new_agent_session_item, ssh_machines_item…
// 要件131 で改めた(2026-12-23・仕様の変更に合わせる。根拠= docs/requirements/req-131.md 契約1 の 1・2): Open Repository on Web・Open File on Web の直後に、それぞれ Open Repository in Browser・Open File in Browser。22 → 24(要件111 と合わせて 22)。
// main の取り込みで合わせた(2026-12-24・仕様の変更に合わせる): 要件111 の New Session…(22 → 20)に、要件131 の 2 項目が入り 20 → 22。
const EXPECTED_FILE: [&str; 22] = [
    "new_window_item",
    "new_tab_item",
    "duplicate_window_item",
    "new_session_item",
    "ssh_machines_item",
    "web_sep",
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
];

const WEB_ITEMS: [(&str, &str, &str, &str, &str); 3] = [
    ("OPEN_REPOSITORY_ON_WEB_ITEM_ID", "open-repository-on-web", "Open Repository on Web", "open_repository_on_web_item", "MENU_OPEN_REPOSITORY_ON_WEB_EVENT"),
    ("OPEN_FILE_ON_WEB_ITEM_ID", "open-file-on-web", "Open File on Web", "open_file_on_web_item", "MENU_OPEN_FILE_ON_WEB_EVENT"),
    ("OPEN_URL_ITEM_ID", "open-url", "Open URL…", "open_url_item", "MENU_OPEN_URL_EVENT"),
];

#[test]
fn ac93_10_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(OPEN_REPOSITORY_ON_WEB_ITEM_ID, "open-repository-on-web");
    assert_eq!(OPEN_FILE_ON_WEB_ITEM_ID, "open-file-on-web");
    assert_eq!(OPEN_URL_ITEM_ID, "open-url");
    assert_eq!(MENU_OPEN_REPOSITORY_ON_WEB_EVENT, "menu_open_repository_on_web");
    assert_eq!(MENU_OPEN_FILE_ON_WEB_EVENT, "menu_open_file_on_web");
    assert_eq!(MENU_OPEN_URL_EVENT, "menu_open_url");
    assert_eq!(WEB_MENU_STATE_EVENT, "web_menu_state");
    let code = menu_rs_code();
    for (name, value) in [
        ("OPEN_REPOSITORY_ON_WEB_ITEM_ID", "open-repository-on-web"),
        ("OPEN_FILE_ON_WEB_ITEM_ID", "open-file-on-web"),
        ("OPEN_URL_ITEM_ID", "open-url"),
        ("MENU_OPEN_REPOSITORY_ON_WEB_EVENT", "menu_open_repository_on_web"),
        ("MENU_OPEN_FILE_ON_WEB_EVENT", "menu_open_file_on_web"),
        ("MENU_OPEN_URL_EVENT", "menu_open_url"),
        ("WEB_MENU_STATE_EVENT", "web_menu_state"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\"`");
    }
    let ts = read_source("../src/lib/web-tab/menu.ts");
    assert_eq!(ts_string_const(&ts, "MENU_OPEN_REPOSITORY_ON_WEB_EVENT"), MENU_OPEN_REPOSITORY_ON_WEB_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_OPEN_FILE_ON_WEB_EVENT"), MENU_OPEN_FILE_ON_WEB_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_OPEN_URL_EVENT"), MENU_OPEN_URL_EVENT);
    assert_eq!(ts_string_const(&ts, "WEB_MENU_STATE_EVENT"), WEB_MENU_STATE_EVENT);
    // ほかの項目の id と重ならない。
    let ids: Vec<&str> = code.match_indices("_ITEM_ID: &str = \"").map(|(p, m)| {
        let start = p + m.len();
        &code[start..start + code[start..].find('"').expect("closing quote")]
    }).collect();
    for (_, id, _, _, _) in WEB_ITEMS {
        assert_eq!(ids.iter().filter(|i| **i == id).count(), 1, "item id {id} is declared exactly once");
    }
}

#[test]
fn ac93_10_the_three_items_are_plain_menu_items_with_english_labels_and_no_accelerator() {
    let code = menu_rs_code();
    for (const_name, _, label, binding, _) in WEB_ITEMS {
        let call = item_call_using(&code, "MenuItem", const_name).unwrap_or_else(|| panic!("menu.rs must build MenuItem::with_id(… {const_name} …)"));
        assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
        assert_eq!(first_string_literal(call), Some(label), "{const_name}");
        assert!(is_ascii_english(label), "{label}");
        assert!(squash(call).contains(",true,"), "built enabled (the window's report greys it): {call}");
        assert_eq!(last_argument(call), "None::<&str>", "契約2 の 4: no shortcut: {call}");
        assert_eq!(item_binding(&code, "MenuItem", const_name), binding);
        assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == label).count(), 1, "one label literal for {label}");
    }
}

#[test]
fn ac93_10_file_menu_groups_the_web_items_after_new_terminal_tab_behind_a_separator() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    assert_eq!(idents, EXPECTED_FILE, "the File menu must hold exactly these 22 entries in this order: found {idents:?}");
    let separators = separator_bindings(&code);
    assert!(separators.contains("web_sep"), "`web_sep` must be a `PredefinedMenuItem::separator` binding (separators: {separators:?})");
    for label in ["View", "Window", "Edit", "Go", "Format"] {
        if let Some(call) = submenu_call_with_label(&code, label) {
            for (_, _, _, binding, _) in WEB_ITEMS {
                assert!(!submenu_item_idents(call).contains(&binding), "{label} must not hold {binding}");
            }
        }
    }
    for (_, _, _, binding, _) in WEB_ITEMS {
        assert_eq!(code.matches(binding).count(), 2, "{binding} is bound once and placed once (in File)");
    }
}

#[test]
fn ac93_10_lib_rs_dispatches_the_three_items_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    for (const_name, _, _, _, event) in WEB_ITEMS {
        let needle = format!("menu::{const_name}");
        let arm = menu_arm_body(block, &needle);
        let expected = format!("menu::handle_menu_open_click(app_handle, menu::{event})");
        assert!(squash(arm).contains(&squash(&expected)), "the {const_name} arm must call {expected}: {arm}");
        assert_eq!(block.matches(needle.as_str()).count(), 1, "{const_name} dispatched exactly once");
        let menu = menu_rs_code();
        let uses = menu.matches(event).count() + lib.matches(event).count();
        assert!(uses >= 2, "{event} must be declared and dispatched (found {uses} uses)");
    }
}

#[test]
fn ac93_10_the_web_menu_state_report_greys_the_four_items_and_leaves_find_zoom_and_print_alone() {
    let code = menu_rs_code();
    assert!(fn_decl_start(&code, "listen_web_menu_state").is_some(), "menu.rs defines `pub fn listen_web_menu_state(app: &AppHandle<Wry>)`");
    let body = fn_body(&code, "listen_web_menu_state");
    assert!(body.contains("WEB_MENU_STATE_EVENT"), "listens to WEB_MENU_STATE_EVENT: {body}");
    assert!(body.contains("focused_or_first_window(") && body.contains("raw_check_applies("), "only the front window's report applies (tab_state と同じ): {body}");
    for id in ["OPEN_REPOSITORY_ON_WEB_ITEM_ID", "OPEN_FILE_ON_WEB_ITEM_ID", "FIND_REPLACE_ITEM_ID", "FIND_IN_FOLDER_ITEM_ID"] {
        assert!(has_word(&body, id), "listen_web_menu_state sets {id}: {body}");
    }
    assert!(body.contains(".set_enabled("), "{body}");
    for untouched in ["FIND_ITEM_ID", "ZOOM_IN_ITEM_ID", "ZOOM_OUT_ITEM_ID", "ACTUAL_SIZE_ITEM_ID", "PRINT_ITEM_ID", "MOVE_TAB_TO_NEW_WINDOW_ITEM_ID"] {
        assert!(!has_word(&body, untouched), "契約7 の 1・2: Find…, the zoom items and Print are not touched by the Web report: {untouched}");
    }
    assert_eq!(FIND_REPLACE_ITEM_ID, "find-replace");
    assert_eq!(FIND_IN_FOLDER_ITEM_ID, "find-in-folder");
    // struct の欄(窓の報告の形)。
    let strukt_at = code.find("struct WebMenuState").expect("menu.rs declares struct WebMenuState");
    let open = code[strukt_at..].find('{').expect("struct body") + strukt_at;
    let close = matching_close(&code, open);
    let fields = &code[open..=close];
    for field in ["label", "open_repository_on_web", "open_file_on_web", "find_replace", "find_in_folder"] {
        assert!(has_word(fields, field), "WebMenuState has the field `{field}`: {fields}");
    }
    let lib = lib_rs_code();
    assert_eq!(squash(&lib).matches("menu::listen_web_menu_state(app.handle())").count(), 1, "lib.rs registers the listener once in setup");
}
