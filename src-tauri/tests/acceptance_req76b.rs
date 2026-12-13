//! 要件76(ターミナル)段階1 の受け入れテスト — Rust 側(docs/requirements/req-76.md)。
//!
//! 段階1 の範囲=Main Area のタブへの組み込みのうち Rust が持つもの: File ▸ New Terminal Tab(AC-76-15・契約2・読み替え 3)、
//! Command + Q の確認(契約7・AC-76-25)、フラグの表に足さないこと(AC-76-26 は読み替え 7 で無効)。段階1a の Rust(PTY・command・
//! 登録・不変・依存)は acceptance_req76.rs。
//!
//! ## implementer への契約(test-writer 決定 2026-12-02)
//!
//! ```text
//! src-tauri/src/menu.rs
//!   pub const NEW_TERMINAL_TAB_ITEM_ID: &str = "new-terminal-tab";
//!   pub const MENU_NEW_TERMINAL_TAB_EVENT: &str = "menu_new_terminal_tab";     // src/lib/layout/tab-menu.ts の同名の const と同じ綴り
//!   pub const NEW_TERMINAL_TAB_ACCELERATOR: &str = "Ctrl+Shift+Backquote";     // (f) 確定。muda で parse できる
//!   let new_terminal_tab_item = MenuItem::with_id(app, NEW_TERMINAL_TAB_ITEM_ID, "New Terminal Tab", true, Some(NEW_TERMINAL_TAB_ACCELERATOR))?;
//!   File の並び: new_window_item, new_tab_item, duplicate_window_item, **new_terminal_tab_item**, new_window_sep, open_file_item, …(14 → 15)
//!   最上位の Terminal メニューは足さない・View / Window にも足さない
//! src-tauri/src/lib.rs
//!   on_menu_event: `id if id == menu::NEW_TERMINAL_TAB_ITEM_ID => { menu::handle_menu_open_click(app_handle, menu::MENU_NEW_TERMINAL_TAB_EVENT); }`
//!
//! Command + Q の確認(契約7。2026-12-02 reviewer P1-1 を受けたオーケストレーターの決定で経路を改めた):
//!   macOS の Command + Q(`PredefinedMenuItem::quit` = `terminate:`)は `RunEvent::ExitRequested` を通らず `RunEvent::Exit` に直行する
//!   ので、Vellis メニューの Quit を自前の項目にして on_menu_event で聞く。Dock の Quit・ログアウトは対象外(今までどおり黙って終わる)。
//! src-tauri/src/menu.rs
//!   pub const QUIT_ITEM_ID: &str = "quit";
//!   pub const QUIT_ACCELERATOR: &str = "CmdOrCtrl+Q";
//!   let quit = MenuItem::with_id(app, QUIT_ITEM_ID, "Quit Vellis", true, Some(QUIT_ACCELERATOR))?;   // 束縛名 `quit` のまま(req65/67 が &quit を見る)
//!   `PredefinedMenuItem::quit(` は使わない。Vellis メニューの最後は今までどおり &quit
//!   pub fn handle_quit_click(app: &AppHandle<Wry>)   // busy_count() == 0 → app.exit(0)。1 以上 → confirm_quit_with_running_terminals(app, busy)
//!   pub fn confirm_quit_with_running_terminals(app, busy)   // 題 QUIT_CONFIRMATION_TITLE・本文 quit_confirmation_message(n)・QUIT_BUTTON / CANCEL_BUTTON。Quit なら exit(0)。出している間は 2 枚目を出さない
//! src-tauri/src/lib.rs
//!   on_menu_event: `id if id == menu::QUIT_ITEM_ID => { menu::handle_quit_click(app_handle); }`
//!   `RunEvent::Exit` の `close_all(true)` はそのまま。`RunEvent::ExitRequested` の扱いは Quit の経路としては働かないので要らない(残しても見ない)
//!
//! Window ▸ Move Tab to New Window の灰色(読み替え 4・2026-12-02 reviewer P3-1 を受けた決定): 表のタブが terminal の窓が前面なら灰色。
//!   窓の報告は spectrum_state / raw_source_state と同じ流儀(Tauri command は足さない):
//! src-tauri/src/menu.rs
//!   pub const TAB_STATE_EVENT: &str = "tab_state";                // src/lib/layout/tab-state.ts の同名の const と同じ綴り
//!   struct TabState { label: String, move_tab_to_new_window: bool }   // 窓 → Rust
//!   pub fn listen_tab_state(app: &AppHandle<Wry>)   // 前面の窓(focused_or_first_window / raw_check_applies)の報告だけで MOVE_TAB_TO_NEW_WINDOW_ITEM_ID を set_enabled
//! src-tauri/src/lib.rs setup: `menu::listen_tab_state(app.handle());` を 1 回
//! src-tauri/src/terminal/mod.rs
//!   pub const QUIT_CONFIRMATION_TITLE: &str = "Quit Vellis?";
//!   pub const QUIT_BUTTON: &str = "Quit";       pub const CANCEL_BUTTON: &str = "Cancel";
//!   pub fn quit_confirmation_message(busy: usize) -> String   // 1 → "Processes are still running in 1 terminal."・n → "… in n terminals."
//! src-tauri/src/terminal/session.rs
//!   impl TerminalManager { pub fn busy_count(&self) -> usize }   // 全ての窓のセッションのうち busy のもの(契約7 の Command + Q)
//! Tauri command は足さない(読み替え 3: New Terminal Tab は前面の窓へのイベント。本文の `new_terminal_tab(root, expandedDirs)` は無効)
//! features/mod.rs のフラグの表には何も足さない(読み替え 7)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-02)
//! - New Terminal Tab の位置は Duplicate Window の直後(`new_window_sep` の前)。本文の契約2 の指定で、AC-62-5(New Tab は New Window と
//!   Duplicate Window の間)を無改変で緑のまま保てる唯一の「New の組」の位置。代案=New Tab の直後(AC-62-5 の書き換えが要る)
//! - Command + Q の本文は `Processes are still running in 1 terminal.` / `… in N terminals.`(本文の `<N> terminal(s)` を複数形で分けた)
//! - (取り消し 2026-12-02)「1 回だけ」を ExitRequested の `code` で見る案は、macOS の Command + Q が ExitRequested を通らない
//!   (reviewer P1-1)ので外した。今は自前の Quit 項目の on_menu_event で聞き、「1 回だけ」はダイアログを出している間の 2 枚目を
//!   出さないこと(confirm_quit_with_running_terminals の in-flight の守り)で担う
//! - Quit の項目の束縛名は `quit` のまま(acceptance_req65 の 52・acceptance_req67 が Vellis メニューの `&quit` を見る。書き換え不要)
//! - Move Tab to New Window の有効は `planMoveTabToNewWindow(ws, 表のタブ, root) !== null`(terminal・root 無しで灰色)。空のタブは今どおり
//!   有効(right-click は documentUriOf で無効=要件92 の既存の食い違い。ここでは触れない)
//! - 実際の PTY のテスト(busy_count)は /dev/ptmx を開く。sandbox の下で開けないときは test-runner が sandbox を外す(req-76.md「前提」)

use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use muda::accelerator::Accelerator;
use vellis_lib::menu::{
    MENU_NEW_TERMINAL_TAB_EVENT, MOVE_TAB_TO_NEW_WINDOW_ITEM_ID, NEW_TAB_ACCELERATOR, NEW_TERMINAL_TAB_ACCELERATOR,
    NEW_TERMINAL_TAB_ITEM_ID, QUIT_ACCELERATOR, QUIT_ITEM_ID, TAB_STATE_EVENT,
};
use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::{
    quit_confirmation_message, terminal_env, TerminalEnvContext, CANCEL_BUTTON, FALLBACK_LANG, QUIT_BUTTON,
    QUIT_CONFIRMATION_TITLE,
};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req92b.rs と同じ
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

/// `src-tauri/src/**/*.rs`(相対パス・ソート済み・コメントを落としたもの)。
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
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).expect("read source"))));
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
    let head = &code[..use_pos];
    let let_pos = head.rfind("let ").unwrap_or_else(|| panic!("no `let` before the use of {what}"));
    let rest = &code[let_pos + 4..];
    let end = rest.find(|c: char| !(c.is_alphanumeric() || c == '_')).unwrap_or(rest.len());
    &rest[..end]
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
                    in_str = false;
                    out.push(std::mem::take(&mut cur));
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

/// `needle` の後ろの最初のブロック `{ … }`。`RunEvent::ExitRequested { api, code, .. } = event { … }` のように、
/// 先にパターンの波括弧が来るときは、それを飛ばした次のブロックを返す。返すのは needle からブロックの終わりまで。
fn block_after<'a>(code: &'a str, needle: &str) -> &'a str {
    let pos = code.find(needle).unwrap_or_else(|| panic!("source must contain {needle}"));
    let first = code[pos..].find('{').expect("a block follows") + pos;
    let between = &code[pos + needle.len()..first];
    // needle の直後が `{` ならパターンの波括弧(`ExitRequested { api, code, .. }`)。`= event {`・`=> {` なら本体。
    let body_open = if between.trim().is_empty() {
        let pattern_close = matching_close(code, first);
        code[pattern_close..].find('{').expect("a body follows the pattern") + pattern_close
    } else {
        first
    };
    let close = matching_close(code, body_open);
    &code[pos..=close]
}

// ---------------------------------------------------------------------------
// helpers(実際の PTY)— acceptance_req76.rs と同じ
// ---------------------------------------------------------------------------

const OUTPUT_TIMEOUT: Duration = Duration::from_secs(10);

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    _exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }

    fn wait_for(&self, needle: &str, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if self.text().contains(needle) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }
}

fn sh_spec(cwd: &Path) -> SpawnSpec {
    let cwd_str = cwd.to_string_lossy().into_owned();
    let base = std::env::vars().filter(|(k, _)| k != "PS1").chain(std::iter::once(("PS1".to_string(), "$ ".to_string())));
    SpawnSpec {
        program: PathBuf::from("/bin/sh"),
        args: Vec::new(),
        cwd: cwd.to_path_buf(),
        env: terminal_env(base, &TerminalEnvContext { cwd: &cwd_str, app_version: "test" }, || FALLBACK_LANG.to_string()),
        cols: 80,
        rows: 24,
    }
}

fn spawn_sh(mgr: &TerminalManager, owner: &str, cwd: &Path) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink_out = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            owner,
            sh_spec(cwd),
            Box::new(move |bytes| sink_out.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn /bin/sh on a PTY");
    let cap = Capture { out, _exit: rx };
    assert!(cap.wait_for("$ ", OUTPUT_TIMEOUT), "the prompt appears: {:?}", cap.text());
    (id, cap)
}

fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    cond()
}

// ---------------------------------------------------------------------------
// AC-76-15 File ▸ New Terminal Tab(契約2・読み替え 3)
// ---------------------------------------------------------------------------

// 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md 契約2 の 4・「要件側更新の承認(案)」1):
// New Terminal Tab の直後に区切り(`web_sep`)と Open Repository on Web(`open_repository_on_web_item`)・
// Open File on Web(`open_file_on_web_item`)・Open URL…(`open_url_item`)。15 → 19(値は acceptance_req93b.rs が固定)。
// 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md 契約2 の 1): New Terminal Tab の直後に New tmux Session。19 → 20。
// 要件102 ステージ1 で改めた(2026-12-10 由谷承認 2・docs/requirements/req-102.md 契約2 の 1): New tmux Session の直後に New Agent Session…。20 → 21。
// 要件98 ステージ2 で改めた(2026-12-10 由谷承認・docs/requirements/req-98.md 契約11): New tmux Session の近く(要件102 の New Agent Session… の直後)に SSH Machines…。21 → 22。
const EXPECTED_FILE: [&str; 22] = [
    "new_window_item",
    "new_tab_item",
    "duplicate_window_item",
    "new_terminal_tab_item",
    "new_tmux_session_item",
    "new_agent_session_item",
    "ssh_machines_item",
    "web_sep",
    "open_repository_on_web_item",
    "open_file_on_web_item",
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

/// 1. 定数は値固定・`pub const … &str` で menu.rs に宣言。TS 側(`src/lib/layout/tab-menu.ts`)のイベント名と同じ綴り。
#[test]
fn ac76_15_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(NEW_TERMINAL_TAB_ITEM_ID, "new-terminal-tab");
    assert_eq!(MENU_NEW_TERMINAL_TAB_EVENT, "menu_new_terminal_tab");
    assert_eq!(NEW_TERMINAL_TAB_ACCELERATOR, "Ctrl+Shift+Backquote");
    let code = menu_rs_code();
    for (name, value) in [
        ("NEW_TERMINAL_TAB_ITEM_ID", "new-terminal-tab"),
        ("MENU_NEW_TERMINAL_TAB_EVENT", "menu_new_terminal_tab"),
        ("NEW_TERMINAL_TAB_ACCELERATOR", "Ctrl+Shift+Backquote"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\"`");
    }
    let ts = read_source("../src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&ts, "MENU_NEW_TERMINAL_TAB_EVENT"), MENU_NEW_TERMINAL_TAB_EVENT);
}

/// 2. Control + Shift + バッククォートが muda で parse でき(失敗は黙って消える=要件#36 の教訓)、New Tab(Command + T)と別。
#[test]
fn ac76_15_accelerator_parses_and_differs_from_new_tab() {
    let acc = Accelerator::from_str(NEW_TERMINAL_TAB_ACCELERATOR)
        .unwrap_or_else(|e| panic!("'{NEW_TERMINAL_TAB_ACCELERATOR}' must parse: {e:?}"));
    assert_ne!(acc, Accelerator::from_str(NEW_TAB_ACCELERATOR).expect("Command + T parses"));
    // menu.rs の `+` を含む文字列リテラルのうち、この鍵はちょうど 1 つ(重複なしは acceptance_req92b の 4 が全組で見る)。
    let code = menu_rs_code();
    let same = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok())
        .filter(|a| *a == acc)
        .count();
    assert_eq!(same, 1, "Control + Shift + Backquote is registered exactly once in menu.rs");
}

/// 3. `MenuItem::with_id(app, NEW_TERMINAL_TAB_ITEM_ID, "New Terminal Tab", true, Some(NEW_TERMINAL_TAB_ACCELERATOR))`。
///    ラベルは英語・リテラルは 1 つ・束縛は `new_terminal_tab_item`。
#[test]
fn ac76_15_menu_item_carries_the_english_label_and_the_constants() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "NEW_TERMINAL_TAB_ITEM_ID")
        .expect("menu.rs must build MenuItem::with_id(… NEW_TERMINAL_TAB_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
    assert_eq!(first_string_literal(call), Some("New Terminal Tab"));
    assert!(is_ascii_english("New Terminal Tab"));
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(last_argument(call), "Some(NEW_TERMINAL_TAB_ACCELERATOR)", "the accelerator is the constant: {call}");
    assert_eq!(item_binding(&code, "MenuItem", "NEW_TERMINAL_TAB_ITEM_ID"), "new_terminal_tab_item");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "New Terminal Tab").count(), 1, "one label literal");
}

/// 4. File は 19 項目で、New Terminal Tab は Duplicate Window の直後(契約2)。
///    New Tab は New Window と Duplicate Window の間のまま(AC-62-5 は無改変で緑)。
///    要件93 段階1 で改めた(2026-12-03 由谷承認・req-93.md 契約2 の 4): New Terminal Tab と `new_window_sep` の間に
///    `web_sep` と Web の 3 項目が入る(15 → 19)。
#[test]
fn ac76_15_file_menu_places_new_terminal_tab_right_after_duplicate_window() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    assert_eq!(idents, EXPECTED_FILE, "the File menu must hold exactly these 22 entries in this order: found {idents:?}");
}

/// 5. 最上位の「Terminal」メニューは無い。View・Window・Edit・Go にも New Terminal Tab は無い(契約2)。
///
/// Issue #970 で改めた(2026-12-10 11:56 由谷承認=View ▸ Appearance に Terminal の項目を足すことで項目を固定している既存テストを
/// 新しい並びに合わせる): View ▸ Appearance ▸ Terminal ▸(ターミナルだけの配色)が「Terminal」のラベルのサブメニューとして入るので、
/// 「menu.rs のどこにも Terminal のサブメニューが無い」を「メニューバー(`Menu::with_items` の項目)に Terminal のサブメニューが無い」
/// に改める。最上位に Terminal メニューを作らない(契約2)という判定の中身は同じ。
#[test]
fn ac76_15_no_terminal_menu_and_no_other_placement() {
    let code = menu_rs_code();
    let bar_at = code.find("Menu::with_items(").expect("menu.rs builds the menu bar with Menu::with_items");
    let bar = balanced_call(&code, bar_at);
    let top_level = submenu_item_idents(bar);
    let mut search = 0;
    while let Some(rel) = code[search..].find("Submenu::with_") {
        let start = search + rel;
        let call = balanced_call(&code, start);
        search = start + "Submenu::with_".len();
        if first_string_literal(call) == Some("Terminal") {
            let binding = let_binding_before(&code, start, "Terminal");
            assert!(!top_level.contains(&binding), "no top-level Terminal menu (契約2): {binding} is in the menu bar {top_level:?}");
        }
    }
    for label in ["View", "Window", "Edit", "Go"] {
        let call = submenu_call_with_label(&code, label).unwrap_or_else(|| panic!("menu.rs builds a {label} submenu"));
        assert!(
            !submenu_item_idents(call).contains(&"new_terminal_tab_item"),
            "{label} must not hold new_terminal_tab_item"
        );
    }
    assert_eq!(
        code.matches("new_terminal_tab_item").count(),
        2,
        "new_terminal_tab_item is bound once and placed once (in File)"
    );
}

/// 6. on_menu_event: `menu::NEW_TERMINAL_TAB_ITEM_ID` の arm が `menu::handle_menu_open_click(app_handle, menu::MENU_NEW_TERMINAL_TAB_EVENT)`
///    (前面の窓へ emit=New Tab と同じ分担)。定数は宣言と dispatch で 2 回以上現れる。
#[test]
fn ac76_15_lib_rs_dispatches_new_terminal_tab_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let arm = menu_arm_body(block, "menu::NEW_TERMINAL_TAB_ITEM_ID");
    let expected = "menu::handle_menu_open_click(app_handle, menu::MENU_NEW_TERMINAL_TAB_EVENT)";
    assert!(squash(arm).contains(&squash(expected)), "the NEW_TERMINAL_TAB_ITEM_ID arm must call {expected}: {arm}");
    assert_eq!(block.matches("menu::NEW_TERMINAL_TAB_ITEM_ID").count(), 1, "dispatched exactly once");
    let menu = menu_rs_code();
    let uses = menu.matches("MENU_NEW_TERMINAL_TAB_EVENT").count() + lib.matches("MENU_NEW_TERMINAL_TAB_EVENT").count();
    assert!(uses >= 2, "MENU_NEW_TERMINAL_TAB_EVENT must be declared and dispatched (found {uses} uses)");
}

/// 7. 読み替え 3: New Terminal Tab は窓へのイベントで足し、Tauri command は足さない(本文の `new_terminal_tab(root, expandedDirs)` は無効)。
#[test]
fn ac76_15_no_new_terminal_tab_command() {
    let lib = lib_rs_code();
    let mut search = 0;
    let mut lists = 0;
    while let Some(rel) = lib[search..].find("generate_handler!") {
        let start = search + rel;
        let open = lib[start..].find('[').expect("generate_handler![") + start;
        let close = matching_close(&lib, open);
        let list = &lib[open..=close];
        assert!(!list.contains("new_terminal_tab"), "no new_terminal_tab command in generate_handler! (読み替え 3)");
        lists += 1;
        search = close;
    }
    assert_eq!(lists, 2, "both generate_handler! lists were inspected");
    let commands = strip_line_comments(&read_source("src/commands/terminal.rs"));
    assert!(!commands.contains("fn new_terminal_tab"), "commands/terminal.rs has no new_terminal_tab");
}

// ---------------------------------------------------------------------------
// 契約7 Command + Q の確認(AC-76-25 の文言・実際の PTY・配線)
// ---------------------------------------------------------------------------

/// 8. 文言は英語・値で固定(契約7・AC-76-25)。
#[test]
fn ac76_25_quit_confirmation_wording_is_fixed() {
    assert_eq!(QUIT_CONFIRMATION_TITLE, "Quit Vellis?");
    assert_eq!(QUIT_BUTTON, "Quit");
    assert_eq!(CANCEL_BUTTON, "Cancel");
    assert_eq!(quit_confirmation_message(1), "Processes are still running in 1 terminal.");
    assert_eq!(quit_confirmation_message(2), "Processes are still running in 2 terminals.");
    assert_eq!(quit_confirmation_message(12), "Processes are still running in 12 terminals.");
    for s in [QUIT_CONFIRMATION_TITLE, QUIT_BUTTON, CANCEL_BUTTON, &quit_confirmation_message(1), &quit_confirmation_message(3)] {
        assert!(is_ascii_english(s), "English only: {s:?}");
    }
}

/// 9. `TerminalManager::busy_count()` は全ての窓のセッションのうち実行中のものを数える(実際の PTY)。
#[test]
fn ac76_7_busy_count_counts_the_running_terminals_of_every_window() {
    let dir = tempfile::Builder::new().prefix("vellis-req76b-busy").tempdir().expect("tempdir");
    let mgr = TerminalManager::new();
    assert_eq!(mgr.busy_count(), 0, "no session, nothing busy");
    let (a, cap_a) = spawn_sh(&mgr, "main", dir.path());
    let (b, cap_b) = spawn_sh(&mgr, "vellis-1", dir.path());
    assert_eq!(mgr.busy_count(), 0, "two waiting shells are not busy");
    mgr.write("main", a, b"sleep 2; echo done-a\n").expect("write");
    assert!(wait_until(Duration::from_millis(1500), || mgr.busy_count() == 1), "one running: {}", mgr.busy_count());
    mgr.write("vellis-1", b, b"sleep 2; echo done-b\n").expect("write");
    assert!(wait_until(Duration::from_millis(1500), || mgr.busy_count() == 2), "two running (across windows): {}", mgr.busy_count());
    assert!(cap_a.wait_for("done-a", OUTPUT_TIMEOUT), "{:?}", cap_a.text());
    assert!(cap_b.wait_for("done-b", OUTPUT_TIMEOUT), "{:?}", cap_b.text());
    assert!(wait_until(Duration::from_secs(5), || mgr.busy_count() == 0), "none once both ended: {}", mgr.busy_count());
    mgr.kill("main", a).expect("kill a");
    mgr.kill("vellis-1", b).expect("kill b");
    assert_eq!(mgr.busy_count(), 0);
}

/// 10. 閉じたセッションは数に入らない(実行中のまま kill しても 0 に戻る)。
#[test]
fn ac76_7_busy_count_drops_when_a_running_session_is_killed() {
    let dir = tempfile::Builder::new().prefix("vellis-req76b-kill").tempdir().expect("tempdir");
    let mgr = TerminalManager::new();
    let (a, _cap) = spawn_sh(&mgr, "main", dir.path());
    mgr.write("main", a, b"sleep 100\n").expect("write");
    assert!(wait_until(Duration::from_millis(1500), || mgr.busy_count() == 1), "running: {}", mgr.busy_count());
    mgr.kill("main", a).expect("kill");
    assert_eq!(mgr.busy_count(), 0, "a killed session is not counted");
}

/// 本物の起動の `.run(…)` の呼び出し全体。`if is_self_check { … app.run(|_, _| {}) } else { … .run(|app_handle, event| { … }) }` の
/// else 側(要件72・ac68_7 が並びを固定)。最初の `.run(` は --self-check の空の閉包なので、else の中から探す。
fn normal_launch_run_call(lib: &str) -> &str {
    let self_check = lib.find("if is_self_check {").expect("lib.rs keeps the `if is_self_check {` split (要件72)");
    let self_check_open = lib[self_check..].find('{').expect("block") + self_check;
    let self_check_close = matching_close(lib, self_check_open);
    let else_rel = lib[self_check_close..].find("else").expect("`if is_self_check {…}` has an else");
    let else_open = lib[self_check_close + else_rel..].find('{').expect("else block") + self_check_close + else_rel;
    let else_close = matching_close(lib, else_open);
    let normal_launch = &lib[else_open..=else_close];
    let run = normal_launch.find(".run(").expect("the normal launch runs the app with .run( in the else branch");
    let run_body = balanced_call(normal_launch, run);
    assert!(!run_body.contains("|_, _| {}"), "the normal launch's run callback is not the inert `|_, _| {{}}`");
    run_body
}

/// `pub fn name(` / `fn name(` の本体(対応する閉じ波括弧まで)。
fn fn_body<'a>(code: &'a str, name: &str) -> &'a str {
    let needle = format!("fn {name}(");
    let at = code.find(&needle).unwrap_or_else(|| panic!("source must define fn {name}("));
    let open = code[at..].find('{').expect("fn body") + at;
    let close = matching_close(code, open);
    &code[open..=close]
}

/// 11. Vellis メニューの Quit は自前の項目(2026-12-02 の決定・reviewer P1-1): `QUIT_ITEM_ID = "quit"`・`QUIT_ACCELERATOR = "CmdOrCtrl+Q"`、
///     `MenuItem::with_id(app, QUIT_ITEM_ID, "Quit Vellis", true, Some(QUIT_ACCELERATOR))`、束縛は `quit`、`PredefinedMenuItem::quit(` は使わない。
///     Vellis メニューの最後は今までどおり `&quit`(acceptance_req65 の 52・req67 は無改変で緑)。
#[test]
fn ac76_7_quit_is_vellis_own_menu_item_with_command_q() {
    assert_eq!(QUIT_ITEM_ID, "quit");
    assert_eq!(QUIT_ACCELERATOR, "CmdOrCtrl+Q");
    let code = menu_rs_code();
    assert_eq!(str_const(&code, "QUIT_ITEM_ID"), Some("quit"));
    assert_eq!(str_const(&code, "QUIT_ACCELERATOR"), Some("CmdOrCtrl+Q"));
    assert!(!code.contains("PredefinedMenuItem::quit("), "the predefined Quit (terminate:) skips ExitRequested on macOS; Vellis builds its own");

    let call = item_call_using(&code, "MenuItem", "QUIT_ITEM_ID").expect("menu.rs must build MenuItem::with_id(… QUIT_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
    assert_eq!(first_string_literal(call), Some("Quit Vellis"));
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(last_argument(call), "Some(QUIT_ACCELERATOR)", "the accelerator is the constant: {call}");
    assert_eq!(item_binding(&code, "MenuItem", "QUIT_ITEM_ID"), "quit", "the binding stays `quit` (req65/req67 look for &quit)");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "Quit Vellis").count(), 1, "one label literal");

    let app_menu = submenu_call_with_label(&code, "Vellis").expect("menu.rs builds the Vellis submenu");
    let idents = submenu_item_idents(app_menu);
    assert_eq!(idents.last(), Some(&"quit"), "Quit stays the last entry of the Vellis menu: {idents:?}");
    assert_eq!(idents.iter().filter(|s| **s == "quit").count(), 1, "Quit appears once in the Vellis menu");
}

/// 12. Command + Q が muda で parse でき、menu.rs の中でちょうど 1 つ(重複なしは acceptance_req60 / req92b が全組で見る)。
#[test]
fn ac76_7_quit_accelerator_parses_and_is_registered_once() {
    let acc = Accelerator::from_str(QUIT_ACCELERATOR).unwrap_or_else(|e| panic!("'{QUIT_ACCELERATOR}' must parse: {e:?}"));
    assert_eq!(acc, Accelerator::from_str("CmdOrCtrl+Q").expect("Command + Q parses"));
    assert_ne!(acc, Accelerator::from_str(NEW_TAB_ACCELERATOR).expect("Command + T parses"));
    let code = menu_rs_code();
    let same = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok())
        .filter(|a| *a == acc)
        .count();
    assert_eq!(same, 1, "Command + Q is registered exactly once in menu.rs");
}

/// 13. on_menu_event の `menu::QUIT_ITEM_ID` の arm は `menu::handle_quit_click(app_handle)` を呼ぶ(dispatch は 1 回)。
///     `handle_quit_click` は `busy_count()` を見て、0 なら `exit(0)`、1 以上なら `confirm_quit_with_running_terminals(` で 1 回聞く。
///     確認は Quit なら `exit(0)`。`RunEvent::Exit` の `close_all(true)` はそのまま(段階1a。Dock の Quit・ログアウトはここで黙って終わる)。
#[test]
fn ac76_7_quit_arm_asks_once_when_a_terminal_is_running_then_exits() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let arm = menu_arm_body(block, "menu::QUIT_ITEM_ID");
    assert!(squash(arm).contains(&squash("menu::handle_quit_click(app_handle)")), "the QUIT_ITEM_ID arm calls menu::handle_quit_click(app_handle): {arm}");
    assert_eq!(block.matches("menu::QUIT_ITEM_ID").count(), 1, "dispatched exactly once");

    let menu = menu_rs_code();
    let handler = fn_body(&menu, "handle_quit_click");
    assert!(handler.contains("busy_count("), "handle_quit_click asks the terminals how many are running: {handler}");
    assert!(handler.contains("exit(0)"), "handle_quit_click exits when nothing runs: {handler}");
    assert!(
        handler.contains("confirm_quit_with_running_terminals("),
        "handle_quit_click asks once when a terminal runs something: {handler}"
    );
    let confirm = fn_body(&menu, "confirm_quit_with_running_terminals");
    assert!(confirm.contains("exit(0)"), "Quit in the confirmation exits the app: {confirm}");
    assert!(confirm.contains("quit_confirmation_message("), "the confirmation carries the fixed wording: {confirm}");

    let run_body = normal_launch_run_call(&lib);
    let exit = block_after(run_body, "RunEvent::Exit =");
    assert!(exit.contains("close_all(true)"), "RunEvent::Exit still ends every session (段階1a): {exit}");
}

// ---------------------------------------------------------------------------
// 読み替え 4(reviewer P3-1・2026-12-02 の決定)— Window ▸ Move Tab to New Window の灰色
// ---------------------------------------------------------------------------

/// 14. `TAB_STATE_EVENT = "tab_state"` は menu.rs の `pub const` と TS(`src/lib/layout/tab-state.ts`)で同じ綴り。
#[test]
fn ac76_tab_state_event_is_fixed_and_matches_the_ts_side() {
    assert_eq!(TAB_STATE_EVENT, "tab_state");
    let code = menu_rs_code();
    assert_eq!(str_const(&code, "TAB_STATE_EVENT"), Some("tab_state"));
    let ts = read_source("../src/lib/layout/tab-state.ts");
    assert_eq!(ts_string_const(&ts, "TAB_STATE_EVENT"), TAB_STATE_EVENT);
}

/// 15. `listen_tab_state` は `{ label, move_tab_to_new_window }` を読み、前面の窓の報告だけで Window ▸ Move Tab to New Window を
///     `set_enabled`(spectrum_state と同じ流儀)。lib.rs の setup が 1 回購読する。Tauri command は足さない。
#[test]
fn ac76_listen_tab_state_greys_move_tab_to_new_window_by_the_front_window() {
    let code = menu_rs_code();
    assert!(code.contains("pub fn listen_tab_state("), "menu.rs defines pub fn listen_tab_state");
    let body = fn_body(&code, "listen_tab_state");
    assert!(body.contains("TAB_STATE_EVENT"), "subscribes TAB_STATE_EVENT ({body})");
    assert!(body.contains("set_enabled("), "enables / greys the item ({body})");
    assert!(body.contains("MOVE_TAB_TO_NEW_WINDOW_ITEM_ID"), "finds the item by MOVE_TAB_TO_NEW_WINDOW_ITEM_ID ({body})");
    assert!(
        body.contains("focused_or_first_window(") || body.contains("raw_check_applies("),
        "only the FRONT window's report moves the item ({body})"
    );
    assert_eq!(MOVE_TAB_TO_NEW_WINDOW_ITEM_ID, "move-tab-to-new-window");
    let state_struct = code.find("struct TabState").expect("menu.rs declares struct TabState for the payload");
    let struct_body = &code[state_struct..(state_struct + 400).min(code.len())];
    for field in ["label", "move_tab_to_new_window: bool"] {
        assert!(struct_body.contains(field), "TabState has `{field}` ({struct_body})");
    }
    let lib = lib_rs_code();
    assert_eq!(lib.matches("menu::listen_tab_state(app.handle())").count(), 1, "lib.rs setup subscribes the tab state once");
    let mut search = 0;
    while let Some(rel) = lib[search..].find("generate_handler!") {
        let start = search + rel;
        let open = lib[start..].find('[').expect("generate_handler![") + start;
        let close = matching_close(&lib, open);
        assert!(!lib[open..=close].contains("tab_state"), "no Tauri command for the tab state (the window emits an event)");
        search = close;
    }
}

/// 12. 確認のダイアログは定数の文言を使う: `QUIT_CONFIRMATION_TITLE`・`QUIT_BUTTON`・`CANCEL_BUTTON`・`quit_confirmation_message(` が、
///     宣言のある terminal/mod.rs 以外の製品のソースから参照されている。
#[test]
fn ac76_25_quit_dialog_uses_the_constants() {
    let sources = all_rust_sources();
    for name in ["QUIT_CONFIRMATION_TITLE", "QUIT_BUTTON", "CANCEL_BUTTON", "quit_confirmation_message("] {
        let users: Vec<&str> = sources
            .iter()
            .filter(|(rel, code)| rel != "terminal/mod.rs" && code.contains(name))
            .map(|(rel, _)| rel.as_str())
            .collect();
        assert!(!users.is_empty(), "{name} must be used by the quit confirmation outside terminal/mod.rs");
    }
    let mod_rs = strip_line_comments(&read_source("src/terminal/mod.rs"));
    for (name, value) in [("QUIT_CONFIRMATION_TITLE", "Quit Vellis?"), ("QUIT_BUTTON", "Quit"), ("CANCEL_BUTTON", "Cancel")] {
        assert_eq!(str_const(&mod_rs, name), Some(value), "terminal/mod.rs declares `pub const {name}: &str = \"{value}\"`");
    }
}

// ---------------------------------------------------------------------------
// AC-76-26(読み替え 7 で無効)— フラグの表には何も足さない
// ---------------------------------------------------------------------------

/// 13. 出荷はブランチ+開発版((l) 確定)。features/mod.rs のフラグの表に `terminal` は無い。
#[test]
fn ac76_26_no_terminal_feature_flag() {
    let features = strip_line_comments(&read_source("src/features/mod.rs"));
    assert!(!features.contains("\"terminal\""), "no `terminal` flag in the feature registry (読み替え 7)");
}
