//! 要件92 第2段(docs/requirements/req-92.md)— Rust の層: AC-92-13(契約17 の 1・2・3・契約10 の 1・2)・AC-92-15(契約18)・
//! AC-92-18 の第2段分(契約21)・AC-92-19(窓の文書セッション=URI の集合)。
//!
//! - macOS 標準のウィンドウタブ(要件62)をやめる: 窓は `tabbingMode` を禁止で作り、`tabbingIdentifier` は使わない。
//!   View ▸ Show Tab Bar / Show All Tabs・Window ▸ Merge All Windows を外す。`new_tab` / `set_tab_title` の command を撤去する
//! - File ▸ Close Tab(Command + W)・File ▸ Close Window(Shift + Command + W)。Window ▸ Show Previous / Next Tab と
//!   Move Tab to New Window は前面の窓へイベントを送る(タブはアプリの中の部品=窓が切り替える・閉じる)
//! - 窓の文書セッションは「その窓のタブが開いている URI の集合」。同じ URI は 1 本。タブを閉じて集合から外れた URI の監視が外れる
//!
//! muda のメニューはメインスレッドと `AppHandle` を要るので、acceptance_req92.rs と同じくソース(menu.rs / lib.rs ほか)を走査し、
//! `vellis_lib::menu` の `pub` な定数を直接読む。セッションの集合は acceptance_req71.rs と同じく `MockRuntime` の
//! `WindowManager` と `DocumentCoordinator::refcount` で確かめる。フロント側の綴りは `src/lib/layout/tab-menu.ts`・`src/lib/new-tab.ts`。
//!
//! ## 固定する契約(implementer はこれに従う=test-writer 決定 2026-12-01)
//!
//! ```text
//! // --- src-tauri/src/menu.rs
//! pub const CLOSE_TAB_ITEM_ID: &str = "close-tab";                       // File ▸ Close Tab
//! pub const CLOSE_TAB_ACCELERATOR: &str = "CmdOrCtrl+W";
//! pub const MENU_CLOSE_TAB_EVENT: &str = "menu_close_tab";               // Rust → 前面の窓(payload 無し)
//! pub const CLOSE_WINDOW_ITEM_ID: &str = "close-window";                 // File ▸ Close Window(PredefinedMenuItem::close_window は使わない)
//! pub const CLOSE_WINDOW_ACCELERATOR: &str = "CmdOrCtrl+Shift+W";
//! pub const MENU_PREVIOUS_TAB_EVENT: &str = "menu_previous_tab";         // Window ▸ Show Previous Tab → 前面の窓
//! pub const MENU_NEXT_TAB_EVENT: &str = "menu_next_tab";
//! pub const MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT: &str = "menu_move_tab_to_new_window";   // Window ▸ Move Tab to New Window → 前面の窓
//! // そのまま: NEW_TAB_ITEM_ID / MENU_NEW_TAB_EVENT / NEW_TAB_ACCELERATOR("CmdOrCtrl+T")・PREVIOUS_TAB_ITEM_ID / NEXT_TAB_ITEM_ID・
//! //          PREVIOUS_TAB_ACCELERATOR / NEXT_TAB_ACCELERATOR(Shift + Command + [ / ])・MOVE_TAB_TO_NEW_WINDOW_ITEM_ID
//! // 撤去: SHOW_TAB_BAR_ITEM_ID / SHOW_ALL_TABS_ITEM_ID / MERGE_ALL_WINDOWS_ITEM_ID / SHOW_TAB_BAR_ACCELERATOR / SHOW_ALL_TABS_ACCELERATOR・
//! //       adopt_appkit_tab_actions / handle_select_tab_click / handle_tab_menu_click
//! // build():
//! //   let close_tab_item = MenuItem::with_id(app, CLOSE_TAB_ITEM_ID, "Close Tab", true, Some(CLOSE_TAB_ACCELERATOR))?;
//! //   let close_window_item = MenuItem::with_id(app, CLOSE_WINDOW_ITEM_ID, "Close Window", true, Some(CLOSE_WINDOW_ACCELERATOR))?;
//! //   let close_sep = PredefinedMenuItem::separator(app)?;
//! //   File = [new_window_item, new_tab_item, duplicate_window_item, new_window_sep, open_file_item, open_folder_item, file_sep,
//! //           close_tab_item, close_window_item, close_sep, save_item, save_as_item, save_sep, print_item]   (11 → 14)
//! //   Window = [minimize, tab_sep, previous_tab_item, next_tab_item, move_tab_to_new_window_item]   (close と merge_all_windows_item を外す)
//! //   View = [reload_file_item, view_reload_sep, show_left_sidebar_item, show_right_sidebar_item, panels_menu, view_sidebar_sep,
//! //           appearance_menu, toggle_full_width_item, raw_source_item, show_format_toolbar_item, alerts_menu, show_spectrum_item,
//! //           view_chrome_sep, zoom_in_item, zoom_out_item, actual_size_item, view_sep, toggle_devtools]   (21 → 18・区切り線 5 → 4)
//! // 周回 2(2026-12-01・reviewer P2-2)で改めた: Close Tab / Close Window の宛先は「フォーカス中の窓」だけ(最初の窓への後退をしない)。
//! #[derive(Clone, Debug, PartialEq, Eq)]
//! pub enum CloseTarget {
//!     Tab(String),             // フォーカス中の文書の窓へ MENU_CLOSE_TAB_EVENT(Command + W)
//!     Window(String),          // その窓に .close()(Shift + Command + W の文書の窓。フォーカス中の webview 窓が印刷窓ならどちらの鍵でも)
//!     KeyWindowPerformClose,   // どの webview 窓もフォーカスしていない(About パネルなど)→ NSApp の keyWindow に performClose:(以前の PredefinedMenuItem::close_window と同じ結果)
//! }
//! /// windows = (label, focused) 全 webview 窓(印刷窓を含む・app.webview_windows() の順)。close_window = Shift + Command + W か。
//! pub fn close_target(windows: &[(&str, bool)], close_window: bool) -> CloseTarget;
//! pub fn handle_close_tab_click(app: &AppHandle<Wry>);     // close_target(…, false) に従う。Tab → emit_to(label, MENU_CLOSE_TAB_EVENT)
//! pub fn handle_close_window_click(app: &AppHandle<Wry>);  // close_target(…, true) に従う。Window → .close()(CloseRequested → 窓の未保存の確認=契約20)
//! //   KeyWindowPerformClose → crate::window::tab::perform_close_key_window(app)(NSApp.keyWindow に performClose:。他 OS は no-op)
//! //   どちらも focused_or_first_window は使わない(後退しない)・destroy() は使わない
//! // --- src-tauri/src/window/tab.rs: pub fn perform_close_key_window<R: Runtime>(app: &AppHandle<R>)   // keyWindow() → performClose(None)
//! // --- src-tauri/src/lib.rs on_menu_event:
//! //   id if id == menu::CLOSE_TAB_ITEM_ID => menu::handle_close_tab_click(app_handle)
//! //   id if id == menu::CLOSE_WINDOW_ITEM_ID => menu::handle_close_window_click(app_handle)
//! //   id if id == menu::PREVIOUS_TAB_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_PREVIOUS_TAB_EVENT)
//! //   id if id == menu::NEXT_TAB_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_NEXT_TAB_EVENT)
//! //   id if id == menu::MOVE_TAB_TO_NEW_WINDOW_ITEM_ID => menu::handle_menu_open_click(app_handle, menu::MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT)
//! //   (NEW_TAB_ITEM_ID の分岐は今のまま。SHOW_TAB_BAR / SHOW_ALL_TABS / MERGE_ALL_WINDOWS の分岐・adopt_appkit_tab_actions・TabWindowLabels は無い)
//! // --- src-tauri/src/window/tab.rs
//! pub fn disallow_window_tabbing<R: Runtime>(app: &AppHandle<R>, label: &str);   // NSWindow の setTabbingMode(NSWindowTabbingMode::Disallowed)。他 OS は no-op
//! //   撤去: tab_group_key / derive_tab_title / WindowKind / KeySource / Placement / window_placement / TabWindowLabels / TabDirection /
//! //         set_tabbing_identifier / add_tabbed_window / set_tab_title / select_adjacent_tab / TabMenuAction / perform_tab_menu_action / adopt_appkit_tab_actions
//! // --- src-tauri/src/commands/app.rs init_window: crate::window::tab::disallow_window_tabbing(window.app_handle(), &label) を呼ぶ(set_tabbing_identifier は無い)
//! // --- src-tauri/src/commands/window.rs: create_window(app, path, root, expanded_dirs)(kind は無い)。new_tab / set_tab_title は無い。
//! //     builder 連鎖に .tabbing_identifier( と .visible( は無い。置き場は placement::cascade_from(front) を直接使う(new_window_position は無い)
//! // --- src-tauri/src/print.rs: builder 連鎖に .tabbing_identifier( は無い
//! // --- src-tauri/tauri.conf.json: app.windows[0] = { "title", "width", "height" }(tabbingIdentifier は無い)
//! // --- src-tauri/src/window/manager.rs
//! pub struct WindowState<R> { pub sessions: HashMap<String, DocumentSession<R>>, … }   // 鍵 = uri.raw。`session: Option<…>` は無い
//! impl WindowManager<R> {
//!     /// 開けた session を窓の集合へ。同じ URI の前の session を返す(呼び手が drop → 監視が 1 本に戻る)。知らない label → Some(session)
//!     pub fn insert_session(&mut self, label: &str, session: DocumentSession<R>) -> Option<DocumentSession<R>>;
//!     /// `uris` に無い URI の session を外して返す(呼び手が drop → 監視が外れる)。知らない label → 空
//!     pub fn retain_documents(&mut self, label: &str, uris: &[String]) -> Vec<DocumentSession<R>>;
//!     pub fn document_uris(&self, label: &str) -> Vec<String>;   // 昇順。知らない label → 空
//!     pub fn has_document(&self, label: &str, uri: &str) -> bool;
//! }
//! // --- src-tauri/src/commands/document.rs
//! //   open_in_window: 開けたら wm.insert_session(&label, session)(replace_session / session.take() / .session = Some( は無い)。record_file は成功後
//! #[tauri::command] pub async fn retain_documents(uris: Vec<String>, window: Window, state: tauri::State<'_, AppState>) -> Result<(), String>;
//! //   本体で wm.retain_documents(&label, &uris) を呼び、外した session はロックを離してから drop
//! // --- src-tauri/src/lib.rs generate_handler!(両方): …, new_window, retain_documents, search_in_folder, …(new_tab / set_tab_title は無い。46/45 → 45/44)
//! // --- src-tauri/src/commands/root.rs set_root・src-tauri/src/ipc/handler.rs handle_switch_root(契約18・AC-92-15):
//! //   sessions には触らない(session.take( / sessions.clear( / sessions.retain( / sessions.remove( / retain_documents( が本体に無い)
//! // --- src-tauri/src/commands/asset.rs allowed_ssh_authorities・src-tauri/src/commands/recent_files.rs record_displayed_file: `sessions` を読む
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-01)
//! - Close Tab / Close Window は File に置く(契約21 の表)。Window メニューの `PredefinedMenuItem::close_window`(Command + W)は、
//!   Command + W をタブに回すので外す。Close Window は自前の MenuItem(Shift + Command + W)で、クリックは Rust が前面の窓に
//!   `close()` を送る(CloseRequested を経るので、窓の未保存の確認=契約20 がそのまま効く)
//! - File の並び: Open の組の後・Save の組の前に Close Tab / Close Window / 区切り線(Safari / Finder の File と同じ「開く → 閉じる → 保存」)
//! - `tabbingMode` の禁止は `init_window`(全部の文書の窓が 1 回通る)で `setTabbingMode(Disallowed)`。`.tabbing_identifier(` を全部外すと
//!   tao が `allowsAutomaticWindowTabbing = false` をアプリ全体に当てるので、OS が View に Show Tab Bar を差し込むこともなくなる
//!   (#797 の adopt_appkit_tab_actions は要らない)
//! - 印刷窓(print.rs)は文書の窓と合流しない目的で鍵を持っていた。タブ自体を禁止するので鍵は不要
//! - Move Tab to New Window は Rust に新しい命令を足さない(窓は今の `new_window`、元のタブを閉じるのは窓の側=設計記録 §7)
//! - `WindowKind` は Tab が無くなるので外し、置き場は `cascade_from(front)` を直接呼ぶ(acceptance_req12b.rs を同じ承認の範囲で改めた)
//! - 契約12 の 4 の「同じ URI は 1 本」は `insert_session` が同じ URI の前の session を返して drop させる形(open の subscribe-first と両立)
//! - 契約18 で root が変わっても文書は残すので、`set_root` / `handle_switch_root` は sessions に触らない。`RootPayload.document_retained`
//!   の欄は残してよい(常に真=窓の文書は全部残る)
//!
//! ## 実装前に赤になる理由
//! - `vellis_lib::menu` に CLOSE_TAB_ITEM_ID ほかが無い・`WindowManager::insert_session` が無い → このバイナリがコンパイルできない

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
    close_target, CloseTarget, CLOSE_TAB_ACCELERATOR, CLOSE_TAB_ITEM_ID, CLOSE_WINDOW_ACCELERATOR, CLOSE_WINDOW_ITEM_ID,
    MENU_CLOSE_TAB_EVENT, MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT, MENU_NEW_TAB_EVENT, MENU_NEXT_TAB_EVENT,
    MENU_PREVIOUS_TAB_EVENT, MOVE_TAB_TO_NEW_WINDOW_ITEM_ID, NEW_TAB_ACCELERATOR, NEW_TAB_ITEM_ID,
    NEXT_TAB_ACCELERATOR, NEXT_TAB_ITEM_ID, PREVIOUS_TAB_ACCELERATOR, PREVIOUS_TAB_ITEM_ID,
};
use vellis_lib::session::document::DocumentSession;
use vellis_lib::watch::hub::{DocumentCoordinator, WindowId};
use vellis_lib::window::manager::{WindowArgs, WindowManager};

// ---------------------------------------------------------------------------
// helpers — acceptance_req92.rs と同じ(コメントを落とし、括弧の対応で切り出す)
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

/// `src-tauri/src/**/*.rs`(相対パス・ソート済み)。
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

// 要件76 段階1 で改めた(2026-12-01 由谷承認・契約2): File ▸ New Terminal Tab(`new_terminal_tab_item`)を Duplicate Window の直後に足す。14 → 15。
// 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md 契約2 の 4・「要件側更新の承認(案)」1):
// New Terminal Tab の直後に区切り(`web_sep`)と Open Repository on Web・Open File on Web・Open URL…。15 → 19。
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

// main の取り込み(2026-12-07・由谷「メニューの一番下」): 要件94 の agents_sep・agents_item は slice でなく、Focus Group の項目の後に append する(Window メニューの末尾)。slice は main の 6 のまま。
// 要件92 第3段a で改めた(2026-11-30 由谷承認・契約21): Move Tab to New Window の後に区切り線(`group_sep`)。Focus Group 1〜9 と向きの 4 項目は
// その後に append する(slice には無い=acceptance_req92d.rs が見る)。5 → 6。
const EXPECTED_WINDOW: [&str; 6] = ["minimize", "tab_sep", "previous_tab_item", "next_tab_item", "move_tab_to_new_window_item", "group_sep"];

// 要件92 第2段: OS のタブの 3 項目(show_tab_bar_item・show_all_tabs_item・view_tab_sep)を外す。21 → 18・区切り線 5 → 4。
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

// ---------------------------------------------------------------------------
// AC-92-13・AC-92-18 — 定数(契約17・21)
// ---------------------------------------------------------------------------

/// 1. 定数は値固定で、menu.rs に `pub const … &str` で宣言されている。残す定数も今の値のまま。
#[test]
fn ac92_13_constants_are_fixed() {
    assert_eq!(CLOSE_TAB_ITEM_ID, "close-tab");
    assert_eq!(CLOSE_TAB_ACCELERATOR, "CmdOrCtrl+W");
    assert_eq!(MENU_CLOSE_TAB_EVENT, "menu_close_tab");
    assert_eq!(CLOSE_WINDOW_ITEM_ID, "close-window");
    assert_eq!(CLOSE_WINDOW_ACCELERATOR, "CmdOrCtrl+Shift+W");
    assert_eq!(MENU_PREVIOUS_TAB_EVENT, "menu_previous_tab");
    assert_eq!(MENU_NEXT_TAB_EVENT, "menu_next_tab");
    assert_eq!(MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT, "menu_move_tab_to_new_window");
    assert_eq!(NEW_TAB_ITEM_ID, "new-tab");
    assert_eq!(MENU_NEW_TAB_EVENT, "menu_new_tab");
    assert_eq!(NEW_TAB_ACCELERATOR, "CmdOrCtrl+T");
    assert_eq!(PREVIOUS_TAB_ITEM_ID, "previous-tab");
    assert_eq!(NEXT_TAB_ITEM_ID, "next-tab");
    assert_eq!(MOVE_TAB_TO_NEW_WINDOW_ITEM_ID, "move-tab-to-new-window");

    let code = menu_rs_code();
    for (name, value) in [
        ("CLOSE_TAB_ITEM_ID", "close-tab"),
        ("CLOSE_TAB_ACCELERATOR", "CmdOrCtrl+W"),
        ("MENU_CLOSE_TAB_EVENT", "menu_close_tab"),
        ("CLOSE_WINDOW_ITEM_ID", "close-window"),
        ("CLOSE_WINDOW_ACCELERATOR", "CmdOrCtrl+Shift+W"),
        ("MENU_PREVIOUS_TAB_EVENT", "menu_previous_tab"),
        ("MENU_NEXT_TAB_EVENT", "menu_next_tab"),
        ("MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT", "menu_move_tab_to_new_window"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\";`");
    }
}

/// 2. OS のタブの定数・文言・関数は menu.rs から消えている(契約17 の 1)。
#[test]
fn ac92_13_os_tab_items_are_gone_from_menu_rs() {
    let code = menu_rs_code();
    for gone in [
        "SHOW_TAB_BAR_ITEM_ID",
        "SHOW_ALL_TABS_ITEM_ID",
        "MERGE_ALL_WINDOWS_ITEM_ID",
        "SHOW_TAB_BAR_ACCELERATOR",
        "SHOW_ALL_TABS_ACCELERATOR",
        "adopt_appkit_tab_actions",
        "handle_select_tab_click",
        "handle_tab_menu_click",
        "TabMenuAction",
        "TabDirection",
        "WindowKind",
    ] {
        assert!(!code.contains(gone), "menu.rs must no longer mention {gone} (契約17 の 1)");
    }
    let literals = string_literals(&code);
    for label in ["Show Tab Bar", "Show All Tabs", "Merge All Windows"] {
        assert!(!literals.iter().any(|s| s == label), "menu.rs must no longer carry the label {label:?}");
    }
    assert!(!code.contains("PredefinedMenuItem::close_window("), "Command + W is Close Tab now: the predefined Close Window item is gone");
}

// ---------------------------------------------------------------------------
// AC-92-13・AC-92-18 — ショートカット(契約10 の 1・2・契約21)
// ---------------------------------------------------------------------------

/// 3. Command + W / Shift + Command + W は muda が parse でき、互いに別で、New Tab(Command + T)とも別。
#[test]
fn ac92_13_close_accelerators_parse_and_differ() {
    let close_tab = Accelerator::from_str(CLOSE_TAB_ACCELERATOR).unwrap_or_else(|e| panic!("CLOSE_TAB_ACCELERATOR must parse: {e}"));
    let close_window = Accelerator::from_str(CLOSE_WINDOW_ACCELERATOR).unwrap_or_else(|e| panic!("CLOSE_WINDOW_ACCELERATOR must parse: {e}"));
    assert_eq!(close_tab, Accelerator::from_str("CmdOrCtrl+KeyW").expect("parses"), "Command + W");
    assert_eq!(close_window, Accelerator::from_str("CmdOrCtrl+Shift+KeyW").expect("parses"), "Shift + Command + W");
    assert_ne!(close_tab, close_window);
    assert_ne!(close_tab, Accelerator::from_str(NEW_TAB_ACCELERATOR).expect("parses"));
    assert!(Accelerator::from_str(PREVIOUS_TAB_ACCELERATOR).is_ok());
    assert!(Accelerator::from_str(NEXT_TAB_ACCELERATOR).is_ok());
}

/// 4. 既存のショートカットと重ならない: menu.rs の `+` を含む文字列リテラルを全部 parse し、どの 2 つも別。Close Tab / Close Window は
///    ちょうど 1 回。Shift + Command + T(Show Tab Bar)と Shift + Command + \(Show All Tabs。第3段の Split Down に回す)は登録されていない。
#[test]
fn ac92_18_accelerators_do_not_collide_and_the_freed_keys_are_unassigned() {
    let code = menu_rs_code();
    let all: Vec<(String, Accelerator)> = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok().map(|a| (s, a)))
        .collect();
    let count_of = |spelling: &str| {
        let acc = Accelerator::from_str(spelling).expect("parses");
        all.iter().filter(|(_, a)| *a == acc).count()
    };
    assert_eq!(count_of(CLOSE_TAB_ACCELERATOR), 1, "Command + W exactly once in menu.rs");
    assert_eq!(count_of(CLOSE_WINDOW_ACCELERATOR), 1, "Shift + Command + W exactly once in menu.rs");
    assert_eq!(count_of("CmdOrCtrl+Shift+T"), 0, "Shift + Command + T (Show Tab Bar) is unassigned");
    // 要件92 第3段a で改めた(2026-11-30 由谷承認・契約21): Shift + Command + \ は Split Down が使う(0 → 1。acceptance_req92d.rs が同じ鍵を見る)。
    assert_eq!(count_of("CmdOrCtrl+Shift+Backslash"), 1, "Shift + Command + \\ (once Show All Tabs) now belongs to Split Down (第3段a)");
    for (i, (raw_a, acc_a)) in all.iter().enumerate() {
        for (raw_b, acc_b) in all.iter().skip(i + 1) {
            assert!(acc_a != acc_b, "duplicate accelerator in menu.rs: '{raw_a}' collides with '{raw_b}'");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-92-13・AC-92-18 — File / Window / View の並びと項目の作り(契約21・ソース走査)
// ---------------------------------------------------------------------------

/// 5. File は 19 項目: Open の組の後に Close Tab・Close Window・区切り線、その後に Save の組。New Tab は New Window と Duplicate Window の間のまま。
///    (要件76 段階1 で改めた=2026-12-01 由谷承認・契約2: New Terminal Tab が Duplicate Window の直後に入り 14 → 15)
///    (要件93 段階1 で改めた=2026-12-03 由谷承認・req-93.md 契約2 の 4: New Terminal Tab の直後に `web_sep` と Web の 3 項目が入り 15 → 19。
///    `web_sep` も区切り線の束縛)
#[test]
fn ac92_18_file_menu_holds_close_tab_and_close_window_after_the_open_items() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    assert_eq!(idents, EXPECTED_FILE, "the File menu must hold exactly these 22 entries in this order: found {idents:?}");
    let separators = separator_bindings(&code);
    for sep in ["web_sep", "new_window_sep", "file_sep", "close_sep", "save_sep"] {
        assert!(separators.contains(sep), "`{sep}` must be a `PredefinedMenuItem::separator` binding (separators: {separators:?})");
    }
}

/// 6. Close Tab = `MenuItem::with_id(app, CLOSE_TAB_ITEM_ID, "Close Tab", true, Some(CLOSE_TAB_ACCELERATOR))`、
///    Close Window = `MenuItem::with_id(app, CLOSE_WINDOW_ITEM_ID, "Close Window", true, Some(CLOSE_WINDOW_ACCELERATOR))`。英語・リテラルは 1 つ。
#[test]
fn ac92_18_close_items_are_menu_items_with_their_accelerator_constants() {
    let code = menu_rs_code();
    for (const_name, label, accel, binding) in [
        ("CLOSE_TAB_ITEM_ID", "Close Tab", "CLOSE_TAB_ACCELERATOR", "close_tab_item"),
        ("CLOSE_WINDOW_ITEM_ID", "Close Window", "CLOSE_WINDOW_ACCELERATOR", "close_window_item"),
    ] {
        let call = item_call_using(&code, "MenuItem", const_name).unwrap_or_else(|| panic!("menu.rs must build MenuItem::with_id(… {const_name} …)"));
        assert!(call.starts_with("MenuItem::with_id("), "{label} is a plain MenuItem: {call}");
        assert_eq!(first_string_literal(call), Some(label));
        assert!(is_ascii_english(label));
        assert!(squash(call).contains(",true,"), "enabled: {call}");
        assert_eq!(last_argument(call), format!("Some({accel})"), "the accelerator is the constant, not an inline literal: {call}");
        assert_eq!(item_binding(&code, "MenuItem", const_name), binding);
        assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == label).count(), 1, "one label literal for {label:?}");
    }
}

/// 7. Window の slice は 6 項目: Minimize・区切り線・Show Previous Tab・Show Next Tab・Move Tab to New Window・区切り線(Close と Merge All Windows は無い)。
///    Move Tab to New Window はアクセラレータ無し(契約21 の表= —)。(要件92 第3段a で改めた=2026-11-30 由谷承認・契約21: `group_sep` が最後に付く)
#[test]
fn ac92_18_window_menu_holds_the_tab_items_without_close_and_merge() {
    let code = menu_rs_code();
    let window = submenu_call_with_label(&code, "Window").expect("menu.rs must build a \"Window\" submenu");
    let idents = submenu_item_idents(window);
    assert_eq!(idents, EXPECTED_WINDOW, "the Window slice must hold exactly these 6 entries in this order: found {idents:?}");
    assert!(separator_bindings(&code).contains("tab_sep"));
    assert_eq!(item_binding(&code, "MenuItem", "PREVIOUS_TAB_ITEM_ID"), "previous_tab_item");
    assert_eq!(item_binding(&code, "MenuItem", "NEXT_TAB_ITEM_ID"), "next_tab_item");
    assert_eq!(item_binding(&code, "MenuItem", "MOVE_TAB_TO_NEW_WINDOW_ITEM_ID"), "move_tab_to_new_window_item");
    let move_tab = item_call_using(&code, "MenuItem", "MOVE_TAB_TO_NEW_WINDOW_ITEM_ID").expect("Move Tab to New Window item");
    assert_eq!(first_string_literal(move_tab), Some("Move Tab to New Window"));
    assert!(last_argument(move_tab).starts_with("None"), "no accelerator on Move Tab to New Window: {move_tab}");
}

/// 8. View は 21 項目で Reload File から始まる(Show Tab Bar / Show All Tabs / その区切り線は無い)。区切り線は 5 つ。
///    (要件92 第3段a で改めた=2026-11-30 由谷承認・契約21: Split Right / Split Down / view_split_sep が入る。18 → 21・4 → 5)
#[test]
fn ac92_13_view_menu_starts_with_reload_file_and_has_no_os_tab_items() {
    let code = menu_rs_code();
    let view = submenu_call_with_label(&code, "View").expect("menu.rs must build a \"View\" submenu");
    let idents = submenu_item_idents(view);
    assert_eq!(idents, EXPECTED_VIEW, "the View menu must hold exactly these 23 entries in this order: found {idents:?}");
    let separators = separator_bindings(&code);
    for sep in ["view_reload_sep", "view_sidebar_sep", "view_split_sep", "view_chrome_sep", "view_sep"] {
        assert!(separators.contains(sep), "`{sep}` must be a `PredefinedMenuItem::separator` binding (separators: {separators:?})");
    }
    assert!(!separators.contains("view_tab_sep"), "the tab items' separator is gone");
    assert_eq!(idents.iter().filter(|i| separators.contains(**i)).count(), 5, "View has 5 separators");
}

// ---------------------------------------------------------------------------
// AC-92-13 — lib.rs の配線(契約17・21)
// ---------------------------------------------------------------------------

/// 9. on_menu_event: Previous / Next / Move Tab to New Window は前面の窓へイベント(handle_menu_open_click)。
///    Close Tab は `menu::handle_close_tab_click(app_handle)`・Close Window は `menu::handle_close_window_click(app_handle)`
///    (周回 2・P2-2 で改めた: どちらも宛先の規則 `close_target` に従い、最初の窓へ後退しない)。New Tab は今のまま。OS のタブの分岐は無い。
#[test]
fn ac92_13_lib_rs_dispatches_the_tab_items_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    for (item, event) in [
        ("PREVIOUS_TAB_ITEM_ID", "MENU_PREVIOUS_TAB_EVENT"),
        ("NEXT_TAB_ITEM_ID", "MENU_NEXT_TAB_EVENT"),
        ("MOVE_TAB_TO_NEW_WINDOW_ITEM_ID", "MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT"),
        ("NEW_TAB_ITEM_ID", "MENU_NEW_TAB_EVENT"),
    ] {
        let arm = menu_arm_body(block, &format!("menu::{item}"));
        let expected = format!("menu::handle_menu_open_click(app_handle, menu::{event})");
        assert!(squash(arm).contains(&squash(&expected)), "the {item} arm must call {expected}: {arm}");
        assert_eq!(block.matches(&format!("menu::{item}")).count(), 1, "on_menu_event dispatches {item} exactly once");
    }
    let close_tab = menu_arm_body(block, "menu::CLOSE_TAB_ITEM_ID");
    assert!(
        squash(close_tab).contains("menu::handle_close_tab_click(app_handle)"),
        "the CLOSE_TAB_ITEM_ID arm must call menu::handle_close_tab_click(app_handle) (周回 2・P2-2): {close_tab}"
    );
    assert!(!close_tab.contains("handle_menu_open_click("), "Close Tab must not fall back to the first window through handle_menu_open_click: {close_tab}");
    assert_eq!(block.matches("menu::CLOSE_TAB_ITEM_ID").count(), 1);
    let close_window = menu_arm_body(block, "menu::CLOSE_WINDOW_ITEM_ID");
    assert!(
        squash(close_window).contains("menu::handle_close_window_click(app_handle)"),
        "the CLOSE_WINDOW_ITEM_ID arm must call menu::handle_close_window_click(app_handle): {close_window}"
    );
    for gone in [
        "SHOW_TAB_BAR_ITEM_ID",
        "SHOW_ALL_TABS_ITEM_ID",
        "MERGE_ALL_WINDOWS_ITEM_ID",
        "adopt_appkit_tab_actions(",
        "handle_select_tab_click(",
        "handle_tab_menu_click(",
        "TabWindowLabels",
        "TabDirection",
        "TabMenuAction",
    ] {
        assert!(!lib.contains(gone), "lib.rs must no longer mention {gone} (契約17 の 1)");
    }
}

/// 10. (周回 2・P2-2)`handle_close_tab_click` / `handle_close_window_click` は宛先を `close_target(…)` で決め、最初の窓へ後退しない
///     (`focused_or_first_window` を使わない)。Window は `.close()`(CloseRequested → 窓の未保存の確認=契約20。destroy() は使わない)。
///     KeyWindowPerformClose は `perform_close_key_window(`(window/tab.rs: NSApp の keyWindow に performClose:)。
#[test]
fn ac92_13_close_clicks_follow_close_target_without_falling_back_to_the_first_window() {
    let code = menu_rs_code();
    let mut combined = String::new();
    for name in ["handle_close_tab_click", "handle_close_window_click"] {
        let body = fn_body(&code, name);
        assert!(body.contains("close_target("), "{name} decides the target with close_target(…): {body}");
        assert!(!body.contains("focused_or_first_window("), "{name} must not fall back to the first window (P2-2): {body}");
        assert!(!body.contains(".destroy()"), "{name}: never destroy() — that would skip the unsaved check (契約20): {body}");
        combined.push_str(&body);
    }
    // 2 つの handler が宛先を当てる部分を 1 つの helper(`apply_close_target`)に出していてもよい。
    if fn_decl_start(&code, "apply_close_target").is_some() {
        let helper = fn_body(&code, "apply_close_target");
        assert!(!helper.contains(".destroy()"), "apply_close_target: never destroy(): {helper}");
        assert!(!helper.contains("focused_or_first_window("), "apply_close_target must not fall back: {helper}");
        combined.push_str(&helper);
    }
    assert!(combined.contains("CloseTarget::"), "the handlers match on CloseTarget: {combined}");
    assert!(combined.contains("MENU_CLOSE_TAB_EVENT"), "Tab → emit MENU_CLOSE_TAB_EVENT to the focused document window: {combined}");
    assert!(combined.contains(".close()"), "Window → close() so CloseRequested (and the unsaved check) runs: {combined}");
    assert!(combined.contains("perform_close_key_window("), "KeyWindowPerformClose → window::tab::perform_close_key_window: {combined}");

    let tab_rs = code_of("src/window/tab.rs");
    let body = fn_body(&tab_rs, "perform_close_key_window");
    assert!(body.contains("keyWindow("), "perform_close_key_window asks NSApp for the keyWindow: {body}");
    assert!(body.contains("performClose("), "… and sends performClose: to it: {body}");
}

/// 10b. (周回 2・P2-2)宛先の規則 `close_target(windows, close_window)` の値固定。
#[test]
fn ac92_13_close_target_is_the_focused_window_only() {
    const PRINT: &str = "print-01ARZ3NDEKTSV4RRFFQ69G5FAV";
    assert!(vellis_lib::print::is_print_window(PRINT), "precondition: a print window label");
    // フォーカス中の文書の窓: Command + W はそのタブ・Shift + Command + W はその窓。
    assert_eq!(close_target(&[("main", true)], false), CloseTarget::Tab("main".into()));
    assert_eq!(close_target(&[("main", true)], true), CloseTarget::Window("main".into()));
    assert_eq!(close_target(&[("main", false), ("vellis-2", true)], false), CloseTarget::Tab("vellis-2".into()));
    assert_eq!(close_target(&[("main", false), ("vellis-2", true)], true), CloseTarget::Window("vellis-2".into()));
    // フォーカス中の webview 窓が印刷窓: どちらの鍵でもその窓を閉じる(タブは無い)。
    assert_eq!(close_target(&[("main", false), (PRINT, true)], false), CloseTarget::Window(PRINT.into()));
    assert_eq!(close_target(&[("main", false), (PRINT, true)], true), CloseTarget::Window(PRINT.into()));
    // どの webview 窓もフォーカスしていない(About パネルなど): 最初の窓へ後退せず、keyWindow に performClose:。
    assert_eq!(close_target(&[("main", false), ("vellis-2", false)], false), CloseTarget::KeyWindowPerformClose);
    assert_eq!(close_target(&[("main", false), ("vellis-2", false)], true), CloseTarget::KeyWindowPerformClose);
    assert_eq!(close_target(&[], false), CloseTarget::KeyWindowPerformClose);
    assert_eq!(close_target(&[], true), CloseTarget::KeyWindowPerformClose);
    // 順に依らない: フォーカス中の窓が後ろにあっても選ぶ。
    assert_eq!(close_target(&[("vellis-2", false), ("main", false), ("vellis-3", true)], false), CloseTarget::Tab("vellis-3".into()));
}

// ---------------------------------------------------------------------------
// AC-92-13 — tabbingMode の禁止(契約17 の 1・ソース走査)
// ---------------------------------------------------------------------------

/// 11. `window/tab.rs` は `disallow_window_tabbing` を持ち、NSWindow の `setTabbingMode(NSWindowTabbingMode::Disallowed)` を送る。
///     OS のタブの関数・型は無い。
#[test]
fn ac92_13_tab_rs_disallows_tabbing_and_drops_the_os_tab_code() {
    let code = code_of("src/window/tab.rs");
    assert!(fn_decl_start(&code, "disallow_window_tabbing").is_some(), "window/tab.rs must define `pub fn disallow_window_tabbing`");
    let decl = fn_decl_start(&code, "disallow_window_tabbing").unwrap();
    assert!(code[..decl].trim_end().ends_with("pub"), "disallow_window_tabbing is `pub fn`");
    assert!(code.contains("setTabbingMode("), "tab.rs must call NSWindow's setTabbingMode(…)");
    assert!(code.contains("NSWindowTabbingMode::Disallowed"), "… with NSWindowTabbingMode::Disallowed");
    for gone in [
        "tab_group_key",
        "derive_tab_title",
        "WindowKind",
        "KeySource",
        "window_placement",
        "TabWindowLabels",
        "TabDirection",
        "TabMenuAction",
        "set_tabbing_identifier",
        "add_tabbed_window",
        "set_tab_title",
        "select_adjacent_tab",
        "perform_tab_menu_action",
        "adopt_appkit_tab_actions",
        "tabbingIdentifier(",
        "setTabbingIdentifier(",
        "addTabbedWindow",
        "selectNextTab(",
        "selectPreviousTab(",
        "moveTabToNewWindow(",
        "mergeAllWindows(",
        "toggleTabBar(",
        "toggleTabOverview(",
    ] {
        assert!(!code.contains(gone), "window/tab.rs must no longer mention {gone} (契約17 の 1)");
    }
}

/// 12. `init_window`(全部の文書の窓が 1 回通る)が `disallow_window_tabbing(` を呼ぶ。鍵の付け替えは無い。
#[test]
fn ac92_13_init_window_disallows_tabbing_for_every_document_window() {
    let code = code_of("src/commands/app.rs");
    let body = fn_body(&code, "init_window");
    assert!(body.contains("disallow_window_tabbing("), "init_window must call crate::window::tab::disallow_window_tabbing(…): {body}");
    assert!(!body.contains("tabbing_identifier("), "no tab group key is set any more: {body}");
    assert!(!body.contains("tab_group_key("), "no tab group key is derived any more: {body}");
}

/// 13. `src-tauri/src/**` のどこにも `.tabbing_identifier(` が無い(窓を作る連鎖=commands/window.rs・ipc/handler.rs・print.rs)。
///     `WindowKind` / `tab_group_key` / `TabWindowLabels` / `set_tab_title` / `derive_tab_title` / `new_tab` もどこにも無い。
#[test]
fn ac92_13_no_source_sets_a_tabbing_identifier_or_uses_the_os_tab_types() {
    let mut builders = 0;
    for (rel, src) in all_rust_sources() {
        let code = strip_line_comments(&src);
        builders += code.matches("WebviewWindowBuilder::new(").count();
        assert!(!code.contains(".tabbing_identifier("), "{rel}: .tabbing_identifier( must be gone (契約17 の 1)");
        for gone in ["WindowKind", "tab_group_key(", "TabWindowLabels", "set_tab_title", "derive_tab_title", "fn new_tab("] {
            assert!(!code.contains(gone), "{rel}: {gone} must be gone (契約17 の 1)");
        }
    }
    assert!(builders >= 3, "the scan still sees the window builders (commands/window.rs, ipc/handler.rs, print.rs): found {builders}");
}

/// 14. `tauri.conf.json` の最初の窓は title / width / height / titleBarStyle / hiddenTitle だけ(tabbingIdentifier は無い)。
///     要件92 追補a で改めた(2026-12-01 由谷承認): タイトルバーの Overlay(追補a 契約1)で titleBarStyle / hiddenTitle が加わった。
///     tabbingIdentifier が無いことの判定は変えない。
#[test]
fn ac92_13_tauri_conf_window_has_no_tabbing_identifier() {
    let conf: serde_json::Value = serde_json::from_str(&read_source("tauri.conf.json")).expect("tauri.conf.json must be valid JSON");
    let windows = conf["app"]["windows"].as_array().expect("app.windows must be an array");
    assert_eq!(windows.len(), 1, "one configured window");
    let window = windows[0].as_object().expect("app.windows[0] is an object");
    let mut keys: Vec<&str> = window.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        ["height", "hiddenTitle", "title", "titleBarStyle", "width"],
        "app.windows[0] holds exactly title / width / height / titleBarStyle / hiddenTitle (no tabbingIdentifier)"
    );
    assert!(window.get("tabbingIdentifier").is_none(), "tabbingIdentifier must be gone (契約17 の 1)");
    assert_eq!(window["title"], "vellis");
    assert_eq!(window["width"], 1280);
    assert_eq!(window["height"], 800);
}

/// 15. 窓の置き場(要件12 追補b)は残る: `create_window` と `handle_open_path` が `cascade_from(front)` で位置を決め、
///     `.position(` / `.center()` / `.inner_size(1280.0, 800.0)` を持つ。`new_window_position(` と `.visible(` は無い。
#[test]
fn ac92_13_window_creation_keeps_the_cascade_without_the_tab_kind() {
    for (rel, name) in [("src/commands/window.rs", "create_window"), ("src/ipc/handler.rs", "handle_open_path")] {
        let code = code_of(rel);
        let body = squash(&fn_body(&code, name));
        assert!(body.contains("cascade_from("), "{rel} {name}: the position comes from placement::cascade_from(front): {body}");
        assert!(!body.contains("new_window_position("), "{rel} {name}: new_window_position (the tab/standalone split) is gone");
        assert!(body.contains(".position("), "{rel} {name}: passes At {{ x, y }} with .position(");
        assert!(body.contains(".center()"), "{rel} {name}: passes Center with .center()");
        assert!(body.contains(".inner_size(1280.0,800.0)"), "{rel} {name}: the default size stays");
    }
    let window_rs = code_of("src/commands/window.rs");
    assert!(!window_rs.contains(".visible("), "no hidden-then-shown window any more (追補a of 要件62 is gone)");
    let placement = code_of("src/window/placement.rs");
    assert!(!placement.contains("new_window_position"), "placement.rs drops new_window_position");
    assert!(!placement.contains("WindowKind"), "placement.rs no longer imports WindowKind");
}

// ---------------------------------------------------------------------------
// AC-92-19 — command の追加と撤去・open_in_window・set_root(契約17・18)
// ---------------------------------------------------------------------------

/// 16. `generate_handler!` の 2 つの一覧: `new_window` の直後に `retain_documents`、`new_tab` / `set_tab_title` は無い。45 / 44。
#[test]
fn ac92_19_generate_handler_lists_register_retain_documents_instead_of_the_tab_commands() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        let new_window = list.iter().position(|n| n == "new_window").unwrap_or_else(|| panic!("{which}: new_window"));
        assert_eq!(list.get(new_window + 1).map(String::as_str), Some("retain_documents"), "{which}: retain_documents sits right after new_window: {list:?}");
        assert_eq!(list.iter().filter(|n| *n == "retain_documents").count(), 1, "{which}: registered once");
        assert!(!list.iter().any(|n| n == "new_tab"), "{which}: new_tab is gone");
        assert!(!list.iter().any(|n| n == "set_tab_title"), "{which}: set_tab_title is gone");
    }
    // 要件76 と要件92 のマージで改めた(2026-12-01): 要件76 がターミナルの command 6 つを足したので 45/44 → 51/50。
    // 要件76 段階1 の追補 #908 で改めた(2026-12-03): ターミナルへのファイルのドロップの command `terminal_dropped_paths` が 1 つ増えて 52/51。
    // 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md「要件側更新の承認(案)」2): Web のタブの command 13 個
    // (web_tab_*。一覧は acceptance_req93b.rs の WEB_TAB_COMMANDS)を足して 51/50 → 64/63。
    // main の取り込み(2026-12-04): 要件76 追補 #908 の `terminal_dropped_paths`(terminal_kill の直後)と要件93 段階1 の web_tab_* 13 個(その後ろ)の両方を足して 65 / 64。
    // 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md「要件側更新の承認」3): tmux の command 5 個(web_tab_local_file の直後)で 70 / 69。
    // reviewer P2(2026-12-05・承認 3 の範囲): `tmux_reveal` を足して 6 個 → 71 / 70。
    // 要件95 契約14(#934・2026-12-06): `tmux_rename_session` を足して 7 個 → 72 / 71。
    // 要件96 段階1(2026-12-06 要件側更新の承認 2): branches_* の 5 command を tmux_rename_session の直後に足して 77 / 76(中身の固定は acceptance_req96.rs)。
    // 要件94 で更新(2026-12-04 由谷承認): Agents の窓の command 7 つが増えて 58/57。
    // 要件94 段階2 で更新(2026-12-07 由谷承認): リモートのマシンの command 2 つが増えて 60/59。
    // main の取り込み(2026-12-07・由谷「最新のmainを取り込んでください」「末尾に並べる」): 要件94 の 9 command を branches_startup の直後に並べて 86 / 85。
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
    assert_eq!(lists[0].len(), 115, "webdriver list: 51 (要件92・要件76) + 13 web_tab commands (要件93 段階1) + terminal_dropped_paths (#908) + 7 tmux commands (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list: 50 (要件92・要件76) + 13 web_tab commands (要件93 段階1) + terminal_dropped_paths (#908) + 7 tmux commands (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
}

/// 17. `retain_documents` は `#[tauri::command] pub async fn retain_documents(uris: Vec<String>, window: Window, state …) -> Result<(), String>`
///     で、本体が `wm.retain_documents(&label, &uris)` を呼ぶ。`commands/window.rs` に `new_tab` / `set_tab_title` は無い。
#[test]
fn ac92_19_retain_documents_command_hands_the_uri_set_to_the_window_manager() {
    let code = code_of("src/commands/document.rs");
    let decl = fn_decl_start(&code, "retain_documents").expect("commands/document.rs must define `fn retain_documents(`");
    let before = &code[..decl];
    assert!(before.trim_end().ends_with("pub async"), "retain_documents is `pub async fn`");
    let attr_at = before.rfind("#[tauri::command]").expect("retain_documents has #[tauri::command]");
    assert!(!before[attr_at..].contains("fn "), "#[tauri::command] sits directly on retain_documents");
    let params_open = code[decl..].find('(').unwrap() + decl;
    let params = &code[params_open..=matching_close(&code, params_open)];
    assert!(squash(params).contains("uris:Vec<String>"), "takes uris: Vec<String>: {params}");
    assert!(params.contains("window: Window"), "takes the calling window: {params}");
    let body = fn_body(&code, "retain_documents");
    assert!(body.contains(".retain_documents("), "the body calls WindowManager::retain_documents(&label, &uris): {body}");
    assert!(body.contains("window_manager"), "… on state.window_manager: {body}");

    let window_rs = code_of("src/commands/window.rs");
    assert!(fn_decl_start(&window_rs, "new_tab").is_none(), "commands/window.rs: new_tab is gone");
    assert!(fn_decl_start(&window_rs, "set_tab_title").is_none(), "commands/window.rs: set_tab_title is gone");
    assert!(fn_decl_start(&window_rs, "create_window").is_some(), "create_window stays (New Window / Move Tab to New Window use it)");
}

/// 18. `open_in_window` は開けたあと `insert_session(` で集合へ入れる(`replace_session` / `session.take()` / `.session = Some(` は無い)。
///     `recent_files::record_file` は成功後(AC-64-9・AC-71 と同じ)。
#[test]
fn ac92_19_open_in_window_inserts_the_session_into_the_window_set() {
    let code = code_of("src/commands/document.rs");
    let body = fn_body(&code, "open_in_window");
    let last_open = body.rfind("DocumentSession::open").expect("open_in_window opens through DocumentSession::open / open_binary");
    let insert = body.find("insert_session(").expect("open_in_window must call WindowManager::insert_session(…)");
    assert!(insert > last_open, "insert_session comes after the session is opened");
    assert!(!body.contains("replace_session("), "replace_session is gone (one session per URI, not per window)");
    assert!(!body.contains("session.take()"), "the previous sessions are never taken before the open");
    assert!(!body.contains(".session = Some("), "no direct assignment");
    let record = body.find("recent_files::record_file(").expect("record_file stays inside open_in_window");
    assert!(record > last_open, "record_file stays after the open");
}

/// 19. `WindowState` は `sessions: HashMap<String, DocumentSession<R>>` を持ち、`session: Option<…>` は無い。`replace_session` も無い。
#[test]
fn ac92_19_window_state_holds_a_map_of_sessions() {
    let code = code_of("src/window/manager.rs");
    assert!(squash(&code).contains("pubsessions:HashMap<String,DocumentSession<R>>"), "WindowState.sessions: HashMap<String, DocumentSession<R>>");
    assert!(!squash(&code).contains("pubsession:Option<DocumentSession<R>>"), "the single `session` slot is gone");
    assert!(fn_decl_start(&code, "replace_session").is_none(), "replace_session is gone");
    for name in ["insert_session", "retain_documents", "document_uris", "has_document"] {
        assert!(fn_decl_start(&code, name).is_some(), "WindowManager must define `fn {name}(`");
    }
}

/// 20. 契約18・AC-92-15: root を変えても(set_root / handle_switch_root)文書のセッションには触らない。
#[test]
fn ac92_15_root_changes_leave_the_document_sessions_alone() {
    for (rel, name) in [("src/commands/root.rs", "set_root"), ("src/ipc/handler.rs", "handle_switch_root")] {
        let code = code_of(rel);
        let body = fn_body(&code, name);
        for forbidden in ["session.take(", "sessions.clear(", "sessions.retain(", "sessions.remove(", "retain_documents(", "sessions = "] {
            assert!(!body.contains(forbidden), "{rel} {name}: must not touch the document sessions (`{forbidden}`) — tabs stay open when the root changes (契約18)");
        }
        assert!(body.contains("root_watch = None"), "{rel} {name}: the directory watches still move with the root");
        assert!(body.contains("dir_watches.clear()"), "{rel} {name}: … and the expanded-dir watches too");
    }
}

/// 21. 窓の文書を見る 2 か所(ssh の authority・Recent Files の記録)は集合(`sessions`)を読む。
#[test]
fn ac92_19_asset_and_recent_files_read_the_session_set() {
    let asset = code_of("src/commands/asset.rs");
    let body = fn_body(&asset, "allowed_ssh_authorities");
    assert!(body.contains("sessions"), "allowed_ssh_authorities reads every document of the window: {body}");
    assert!(!body.contains(".session.as_ref()"), "… not a single session");
    let recent = code_of("src/commands/recent_files.rs");
    let body = fn_body(&recent, "record_displayed_file");
    assert!(body.contains("sessions"), "record_displayed_file asks whether the window has a session for the uri: {body}");
    assert!(body.contains("should_record_displayed("), "… and still decides through should_record_displayed (AC-64-追f)");
}

// ---------------------------------------------------------------------------
// AC-92-19 — URI の集合の振る舞い(MockRuntime・acceptance_req71.rs と同じ道具)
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

/// `WatchSubscription` の Drop は unsubscribe を非同期タスクに投げるので、少し待つ。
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

/// 22. 2 つのタブ=2 つの URI: 両方が監視され、集合は昇順の 2 つ。
#[tokio::test]
async fn ac92_19_two_open_documents_are_two_watched_sessions() {
    let mut f = fixture().await;
    assert!(f.uris().is_empty(), "a fresh window holds no document");
    let a = f.open(&f.a).await;
    assert!(f.wm.insert_session(MAIN, a).is_none(), "no previous session for A");
    let b = f.open(&f.b).await;
    assert!(f.wm.insert_session(MAIN, b).is_none(), "no previous session for B");
    assert_eq!(f.refcount(&f.a).await, Some(1));
    assert_eq!(f.refcount(&f.b).await, Some(1));
    let mut expected = vec![f.a.raw.clone(), f.b.raw.clone()];
    expected.sort();
    assert_eq!(f.uris(), expected, "document_uris is the sorted set");
    assert_eq!(f.wm.get(MAIN).unwrap().sessions.len(), 2);
    assert!(f.wm.has_document(MAIN, &f.a.raw));
    assert!(f.wm.has_document(MAIN, &f.b.raw));
    assert!(!f.wm.has_document(MAIN, &f.c.raw));
}

/// 23. 同じ URI は 1 本: A を開き直すと前の session が返り、drop すると購読は 1 のまま(0 にも 2 にもならない)。
#[tokio::test]
async fn ac92_19_the_same_uri_is_watched_once() {
    let mut f = fixture().await;
    let a1 = f.open(&f.a).await;
    f.wm.insert_session(MAIN, a1);
    let a2 = f.open(&f.a).await;
    assert_eq!(f.refcount(&f.a).await, Some(2), "subscribe-first: both sessions hold A for a moment");
    let previous = f.wm.insert_session(MAIN, a2).expect("the previous session for the same URI is handed back");
    assert_eq!(previous.uri.raw, f.a.raw);
    drop(previous);
    settle().await;
    assert_eq!(f.refcount(&f.a).await, Some(1), "A is watched exactly once");
    assert_eq!(f.wm.get(MAIN).unwrap().sessions.len(), 1);
    assert_eq!(f.uris(), vec![f.a.raw.clone()]);
}

/// 24. タブを閉じて集合から外れた URI の監視が外れる: retain_documents([B]) は A の session を返し、drop で A の購読が消える。
#[tokio::test]
async fn ac92_19_retain_documents_releases_the_uris_that_left_the_set() {
    let mut f = fixture().await;
    for uri in [f.a.clone(), f.b.clone(), f.c.clone()] {
        let session = f.open(&uri).await;
        f.wm.insert_session(MAIN, session);
    }
    assert_eq!(f.wm.get(MAIN).unwrap().sessions.len(), 3);

    let dropped = f.wm.retain_documents(MAIN, &[f.b.raw.clone()]);
    let mut dropped_uris: Vec<String> = dropped.iter().map(|s| s.uri.raw.clone()).collect();
    dropped_uris.sort();
    let mut expected = vec![f.a.raw.clone(), f.c.raw.clone()];
    expected.sort();
    assert_eq!(dropped_uris, expected, "the sessions that left the set are handed back");
    assert_eq!(f.uris(), vec![f.b.raw.clone()], "only B stays");
    assert_eq!(f.refcount(&f.a).await, Some(1), "nothing is released until the caller drops them (lock is released first)");
    drop(dropped);
    settle().await;
    assert_eq!(f.refcount(&f.a).await, None, "A's watch is released");
    assert_eq!(f.refcount(&f.c).await, None, "C's watch is released");
    assert_eq!(f.refcount(&f.b).await, Some(1), "B is still watched");

    let none = f.wm.retain_documents(MAIN, &[f.b.raw.clone()]);
    assert!(none.is_empty(), "retaining the same set drops nothing");
    let last = f.wm.retain_documents(MAIN, &[]);
    assert_eq!(last.len(), 1, "an empty set releases the last document");
    drop(last);
    settle().await;
    assert_eq!(f.refcount(&f.b).await, None);
    assert!(f.uris().is_empty());
}

/// 25. 集合に無い URI を足す指示は何も作らない(retain は外すだけ)。知らない label は何も持たない。
#[tokio::test]
async fn ac92_19_retain_only_removes_and_unknown_windows_hold_nothing() {
    let mut f = fixture().await;
    let a = f.open(&f.a).await;
    f.wm.insert_session(MAIN, a);
    let dropped = f.wm.retain_documents(MAIN, &[f.a.raw.clone(), f.c.raw.clone()]);
    assert!(dropped.is_empty());
    assert_eq!(f.uris(), vec![f.a.raw.clone()], "C was never opened, so it is not in the set");

    assert!(f.wm.document_uris("no-such-window").is_empty());
    assert!(!f.wm.has_document("no-such-window", &f.a.raw));
    assert!(f.wm.retain_documents("no-such-window", &[]).is_empty());
    let orphan = f.open(&f.b).await;
    let back = f.wm.insert_session("no-such-window", orphan).expect("an unknown window hands the session back (nothing keeps it)");
    assert_eq!(back.uri.raw, f.b.raw);
    drop(back);
    settle().await;
    assert_eq!(f.refcount(&f.b).await, None);
}

/// 26. 窓を閉じる(unregister)と、集合の全部の購読が外れる(RAII は今のまま)。他の窓が持つ A は残る。
#[tokio::test]
async fn ac92_19_unregistering_the_window_releases_every_session_but_other_windows_keep_theirs() {
    let mut f = fixture().await;
    for uri in [f.a.clone(), f.b.clone()] {
        let session = f.open(&uri).await;
        f.wm.insert_session(MAIN, session);
    }
    let (other, _) = DocumentSession::open(WindowId("other".into()), f.a.clone(), &f.providers, &f.coordinator, f.app.handle())
        .await
        .expect("A opens in another window");
    assert_eq!(f.refcount(&f.a).await, Some(2));

    f.wm.unregister_window(MAIN);
    settle().await;
    assert_eq!(f.refcount(&f.a).await, Some(1), "only main's hold on A is released");
    assert_eq!(f.refcount(&f.b).await, None, "B had no other holder");
    drop(other);
    settle().await;
    assert_eq!(f.refcount(&f.a).await, None);
}

// ---------------------------------------------------------------------------
// AC-92-18 — フロントとの綴りの一致
// ---------------------------------------------------------------------------

/// 27. `src/lib/layout/tab-menu.ts` の 4 つのイベント名と `src/lib/new-tab.ts` の MENU_NEW_TAB_EVENT は menu.rs と同じ綴り。
#[test]
fn ac92_18_frontend_event_names_match_menu_rs() {
    let ts = read_source_or_empty("../src/lib/layout/tab-menu.ts");
    assert!(!ts.is_empty(), "src/lib/layout/tab-menu.ts must exist (AC-92-18)");
    assert_eq!(ts_string_const(&ts, "MENU_CLOSE_TAB_EVENT"), MENU_CLOSE_TAB_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_PREVIOUS_TAB_EVENT"), MENU_PREVIOUS_TAB_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_NEXT_TAB_EVENT"), MENU_NEXT_TAB_EVENT);
    assert_eq!(ts_string_const(&ts, "MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT"), MENU_MOVE_TAB_TO_NEW_WINDOW_EVENT);
    let new_tab = read_source_or_empty("../src/lib/new-tab.ts");
    assert!(!new_tab.is_empty(), "src/lib/new-tab.ts must exist");
    assert_eq!(ts_string_const(&new_tab, "MENU_NEW_TAB_EVENT"), MENU_NEW_TAB_EVENT);
}
