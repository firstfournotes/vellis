//! Issue #989(2026-12-10・severity::blocker)の受け入れテスト — Rust 側の command `terminal_set_clipboard` の形と登録(ソース走査)。
//!
//! 症状(由谷報告): Vellis のターミナル(tmux のタブを含む)で Claude Code(`tui: fullscreen`・マウスの報告 `?1003h ?1006h`)を
//! 動かすと、コピーができない。Claude Code は選んだ文字を OSC 52(`ESC ] 52 ; c ; <base64> BEL`)でクリップボードへ書こうとするが、
//! Vellis は OSC 52 を受けていないので捨てられる。
//!
//! ## 決めたこと(オーケストレーター 2026-12-10)
//! - ページ(`src/components/TerminalView.svelte`)が OSC 52 の書き込みの指示を UTF-8 の文字に戻し、Rust の新しい command
//!   `terminal_set_clipboard`(引数 `{ text }`)で一般のクリップボード(NSPasteboard の general)へ書く。ページの
//!   `navigator.clipboard` は利用者の操作の外では拒まれうるので使わない
//! - 読み出しの問い合わせ(`?`)には答えない → この command はクリップボードを読まない(読む API を使わない)
//! - 実際の一般のクリップボードへ書くテストは利用者のクリップボードを壊すので書かない。名前付きの専用ペーストボードへ書く内部の関数で
//!   往復を確かめる(`acceptance_issue989_pasteboard.rs`)
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-10)
//!
//! ```text
//! src-tauri/src/commands/terminal_clipboard.rs(新規。commands/mod.rs に `pub mod terminal_clipboard;`)
//!   #[tauri::command]
//!   pub fn terminal_set_clipboard(text: String) -> …   // 戻り値の型は縛らない(`()` でも `Result<(), String>` でもよい)
//!     // ページから受ける引数は `text: String` だけ(Tauri が差し込む Window / WebviewWindow は足してよい)
//!     // 同期(`async` にしない=メインスレッドで動く。NSPasteboard はメインで触る)
//!     // どの OS でも定義する(関数そのものに `#[cfg(target_os = "macos")]` を付けない)。macOS 以外は何もしない
//!     // 本体は `write_pasteboard_text(None, &text)` を呼ぶ(None = 一般のクリップボード)
//!   pub fn write_pasteboard_text(pasteboard: Option<&str>, text: &str) -> Result<(), String>
//!     // macOS だけ(`#[cfg(target_os = "macos")]` を付けてよい)
//!     // None → `NSPasteboard generalPasteboard`、Some(name) → `NSPasteboard pasteboardWithName:name`
//!     // `clearContents` の後に `setString:forType:` で `public.utf8-plain-text`(NSPasteboardTypeString)を書く
//!     // 書き方は `msg_send!`(terminal_drop.rs と同じ型なしの流儀)でも、objc2-app-kit の feature `NSPasteboard` を足した
//!     // 型付きの API でもよい。crate は足さない(acceptance_req76d.rs の issue908_adds_no_crate が固定)
//!   読む API(stringForType / dataForType / propertyListForType / readObjectsForClasses / pasteboardItems /
//!   availableTypeFromArray)は使わない。ファイルを読み書きしない・外のプログラム(pbcopy・osascript)を動かさない
//!   この command は commands/terminal.rs(AC-76-13 の 6 つの不変)にも commands/terminal_drop.rs(書き込みの API を使わない=#908)にも置かない
//! src-tauri/src/lib.rs
//!   両方の `generate_handler![…]`(webdriver あり / なし)に `terminal_set_clipboard` を 1 回ずつ、`tmux_pane_path` の直後に足す
//!   (webdriver 版の最後は `__test_list_windows` のまま)。本数は 88 / 87
//! ```
//!
//! ## 実装前の見立て(赤の理由)
//! - command の形・本体・登録の 4 件: `src/commands/terminal_clipboard.rs` が無く、lib.rs に登録も無い(未実装)→ 赤
//! - Agents の窓から呼べないこと: 今も緑(守り。`commands::gate::AGENTS_WINDOW_COMMANDS` に足さないこと)
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! 1. 置き場所は新しい `commands/terminal_clipboard.rs`。`commands/terminal_drop.rs` は「書き込みの API を使わない・generalPasteboard を
//!    読まない」(acceptance_req76d.rs)、`commands/terminal.rs` は「command は 6 つ・全部が caller(&window) と TerminalManager を通る」
//!    (acceptance_req76.rs AC-76-13)を固定しているので、どちらに置いても既存のテストの書き換えが要る
//! 2. 登録の位置は、最近の足し方(要件76 ステージ2 の tmux_pane_path)にならって一覧の末尾(`tmux_pane_path` の直後)
//! 3. **既存のテストの書き換えが要る**: lib.rs の一覧の本数を 87 / 86 に固定しているテストが 12 本ある(報告に一覧)。この command を
//!    足すと 88 / 87 になり、どれも赤になる。テスト作成の規律でそれらは書き換えていない
//! 4. 窓の確認(`caller(&window)`)は求めない。ペーストボードへ書くだけで、Agents の窓は gate で止まる(下の守り)。読み出しは無い
//! 5. 大きさの上限は縛らない

use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req76d.rs と同じ読み方
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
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

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
}

const COMMAND: &str = "terminal_set_clipboard";
const COMMAND_FILE: &str = "src/commands/terminal_clipboard.rs";
const WRITER: &str = "write_pasteboard_text";

/// `src/commands/terminal_clipboard.rs`(コメントを落としたもの。無ければ空)。
fn command_file_code() -> String {
    strip_line_comments(&read_source_or_empty(COMMAND_FILE))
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `fn name(` の引数の中身(かっこの内側)。
fn fn_params(code: &str, name: &str) -> Option<String> {
    let needle = format!("fn {name}(");
    let at = code.find(&needle)?;
    let open = at + needle.len() - 1;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

/// `fn name(…) … {` の本体(波かっこの内側)。
fn fn_body(code: &str, name: &str) -> Option<String> {
    let needle = format!("fn {name}(");
    let at = code.find(&needle)?;
    let open_params = at + needle.len() - 1;
    let close_params = matching_close(code, open_params);
    let brace = code[close_params..].find('{')? + close_params;
    let close = matching_close(code, brace);
    Some(code[brace + 1..close].to_string())
}

/// 引数の並び(トップレベルの `,` で分けた `name: Type`)。
fn split_params(params: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for c in params.chars() {
        match c {
            '<' | '(' | '[' => depth += 1,
            '>' | ')' | ']' => depth -= 1,
            _ => {}
        }
        if c == ',' && depth == 0 {
            out.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    out.push(current);
    out.into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (name, ty) = p.split_once(':').unwrap_or((&p, ""));
            (name.trim().trim_start_matches("mut ").trim().to_string(), squash(ty))
        })
        .collect()
}

/// `generate_handler![…]` の一覧(名前だけ・`path::name` は name)。acceptance_req76d.rs と同じ読み方。
fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let close = matching_close(code, start);
        let names = code[start + 1..close]
            .split(',')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = close;
    }
    out
}

// ---------------------------------------------------------------------------
// 1. command の形
// ---------------------------------------------------------------------------

/// 1. `src/commands/terminal_clipboard.rs` に `#[tauri::command] pub fn terminal_set_clipboard(text: String)` が 1 回だけ定義される。
///    同期(`async` でない)・関数そのものに cfg が付かない・ページから受けるのは `text: String` だけ。`commands/mod.rs` が
///    `pub mod terminal_clipboard;` を宣言する。src/ の中で `fn terminal_set_clipboard(` はこの 1 か所だけ(terminal.rs・terminal_drop.rs に置かない)。
#[test]
fn issue989_command_is_defined_once_taking_only_text_and_synchronous() {
    let code = command_file_code();
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist and define the command `{COMMAND}`");
    let flat = squash(&code);
    assert!(
        flat.contains(&format!("#[tauri::command]pubfn{COMMAND}(")),
        "{COMMAND_FILE} must define `#[tauri::command] pub fn {COMMAND}(…)` (not async): {code}"
    );
    assert!(!flat.contains(&format!("asyncfn{COMMAND}(")), "the command is synchronous (runs on the main thread, where AppKit's pasteboard belongs)");
    assert!(
        !flat.contains(&format!("#[cfg(target_os=\"macos\")]#[tauri::command]pubfn{COMMAND}("))
            && !flat.contains(&format!("#[cfg(target_os=\"macos\")]pubfn{COMMAND}(")),
        "the command is defined on every OS; the macOS part lives inside"
    );
    assert_eq!(code.matches(&format!("fn {COMMAND}(")).count(), 1, "defined exactly once in {COMMAND_FILE}");

    let params = split_params(&fn_params(&code, COMMAND).expect("params"));
    let from_page: Vec<&(String, String)> = params.iter().filter(|(_, ty)| !ty.contains("Window")).collect();
    assert_eq!(
        from_page,
        vec![&("text".to_string(), "String".to_string())],
        "the page passes only `{{ text }}`; the command takes `text: String` (an injected Window is allowed): {params:?}"
    );

    let everywhere: Vec<String> = all_rust_sources()
        .iter()
        .filter(|(_, c)| c.contains(&format!("fn {COMMAND}(")))
        .map(|(rel, _)| rel.clone())
        .collect();
    assert_eq!(everywhere, vec!["commands/terminal_clipboard.rs".to_string()], "fn {COMMAND}( is defined only in {COMMAND_FILE}");

    let commands_mod = strip_line_comments(&read_source("src/commands/mod.rs"));
    assert!(commands_mod.contains("pub mod terminal_clipboard;"), "commands/mod.rs declares `pub mod terminal_clipboard;`");
}

/// 2. 本体は `write_pasteboard_text(None, …)`(一般のクリップボード)を呼ぶ。`write_pasteboard_text` は同じファイルに `pub fn` で
///    定義され、`pasteboard: Option<&str>` と `text: &str` を取り、`Result<(), String>` を返す(往復は acceptance_issue989_pasteboard.rs)。
#[test]
fn issue989_command_writes_the_general_pasteboard_through_write_pasteboard_text() {
    let code = command_file_code();
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist");
    let body = squash(&fn_body(&code, COMMAND).unwrap_or_else(|| panic!("{COMMAND_FILE} must define fn {COMMAND}")));
    assert!(body.contains(&format!("{WRITER}(None,")), "the command writes the general pasteboard via `{WRITER}(None, &text)`: {body}");
    assert!(squash(&code).contains(&format!("pubfn{WRITER}(")), "{COMMAND_FILE} defines `pub fn {WRITER}(…)`");
    let params = split_params(&fn_params(&code, WRITER).expect("writer params"));
    let types: Vec<&str> = params.iter().map(|(_, ty)| ty.as_str()).collect();
    assert_eq!(types, vec!["Option<&str>", "&str"], "`{WRITER}(pasteboard: Option<&str>, text: &str)`: {params:?}");
}

// ---------------------------------------------------------------------------
// 2. macOS の本体(ソース走査)
// ---------------------------------------------------------------------------

/// 3. macOS の部分が、一般のクリップボード(`generalPasteboard`)と名前付き(`pasteboardWithName`)を選び、`clearContents` の後に
///    `setString:forType:` で文字の型(`public.utf8-plain-text` / `NSPasteboardTypeString`)を書く。読む API は使わない
///    (読み出しの問い合わせに答えない)。ファイル・外のプログラムに触らない。
#[test]
fn issue989_macos_writes_plain_text_with_clear_contents_and_never_reads() {
    let code = command_file_code();
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist");
    assert!(code.contains("target_os = \"macos\""), "the macOS part is behind cfg(target_os = \"macos\"): {code}");
    for required in ["generalPasteboard", "pasteboardWithName", "clearContents", "setString"] {
        assert!(code.contains(required), "{COMMAND_FILE} must use `{required}`: {code}");
    }
    assert!(
        code.contains("public.utf8-plain-text") || code.contains("NSPasteboardTypeString"),
        "writes the plain-text type (`public.utf8-plain-text` / NSPasteboardTypeString)"
    );
    let clear = code.find("clearContents").unwrap();
    let set = code.find("setString").unwrap();
    assert!(clear < set, "clearContents comes before setString:forType:");
    for forbidden in ["stringForType", "dataForType", "propertyListForType", "readObjectsForClasses", "pasteboardItems", "availableTypeFromArray"] {
        assert!(!code.contains(forbidden), "{COMMAND_FILE} must not read the pasteboard (`{forbidden}`): OSC 52 queries are not answered");
    }
    for forbidden in ["fs::write", "fs::read", "File::create", "File::open", "OpenOptions", "Command::new", "process::Command", "pbcopy", "osascript"] {
        assert!(!code.contains(forbidden), "{COMMAND_FILE} must not touch files or run programs (`{forbidden}`)");
    }
    assert!(!code.contains("println!") && !code.contains("eprintln!") && !code.contains("dbg!"), "no stray prints (the text may be private)");
}

// ---------------------------------------------------------------------------
// 3. 登録
// ---------------------------------------------------------------------------

/// 4. lib.rs の両方の `generate_handler![…]` に 1 回ずつ、`tmux_pane_path` の直後。webdriver 版の最後は `__test_list_windows` のまま。本数は 88 / 87。
#[test]
fn issue989_command_is_registered_once_in_both_handler_lists_after_tmux_pane_path() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered exactly once: {list:?}");
        let anchor = list.iter().position(|n| n == "tmux_pane_path").expect("tmux_pane_path is registered");
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows tmux_pane_path");
    }
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    // 要件102・103 の main への取り込み(2026-12-12): Agents のパネルの 5 command と root の窓の 3 command が後に入って 96 / 95。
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
    assert_eq!(lists[0].len(), 115, "webdriver list: 87 + {COMMAND} + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[0]);
    assert_eq!(lists[1].len(), 114, "default list: 86 + {COMMAND} + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[1]);
}

/// 5. 守り: Agents の窓からは呼べない(gate の `AGENTS_WINDOW_COMMANDS` に足さない)。文書の窓からは呼べる。
#[test]
fn issue989_the_agents_window_cannot_call_the_command() {
    use vellis_lib::agents::AGENTS_WINDOW_LABEL;
    use vellis_lib::commands::gate::{app_command_allowed, AGENTS_WINDOW_COMMANDS};
    assert!(!AGENTS_WINDOW_COMMANDS.contains(&COMMAND), "the Agents window has no terminal");
    assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, COMMAND), "the Agents window may not write the clipboard");
    assert!(app_command_allowed("main", COMMAND), "a document window (the terminal tab's window) may");
}
