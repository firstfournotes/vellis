//! 要件76(ターミナル)段階1 の追補「ファイルのドラッグ&ドロップ」(Issue #908)の受け入れテスト — Rust 側(docs/requirements/req-76.md
//! 「### 段階1 の追補: ファイルのドラッグ&ドロップ(2026-12-03・Issue #908)」)。
//!
//! 契約=ターミナルの drop を受けたら、Tauri の command `terminal_dropped_paths()` で Rust がドラッグのペーストボード
//! (`NSPasteboardNameDrag`)の file URL を読み、本物のパスにして返す(スパイク impl-908-spike.md: Finder が入れる `public.file-url` は
//! file reference URL `file:///.file/id=…` なので `filePathURL` で解く)。ターミナル以外の場所のドロップは今のまま(file-drop-guard・
//! `drag_drop_enabled = false`・navigation.rs は変えない)。新しい crate は足さない。
//!
//! 本物のドラッグは cargo test では作れない。ここで機械判定するのは「command の形(引数なし・同期・両方の一覧に登録)」「macOS の
//! 本体が正しいペーストボードと型を正しい API で読み、書き込み系の API を使わないこと(ソース走査)」「不変(capability・CSP・
//! drag_drop_enabled・navigation.rs・依存)」と、macOS では「実際に呼んでも落ちず、返るのは絶対パスだけ」。
//!
//! ## implementer への契約(test-writer 決定 2026-12-03)
//!
//! ```text
//! src-tauri/src/commands/terminal_drop.rs(新規。commands/mod.rs に `pub mod terminal_drop;`)
//!   #[tauri::command]
//!   pub fn terminal_dropped_paths() -> Vec<String>
//!     // 引数なし(Window も State も取らない)・同期(`async` にしない=メインスレッドで動く。NSPasteboard はメインで触る)
//!     // どの OS でも定義する(関数そのものに `#[cfg(target_os = "macos")]` を付けない)。macOS 以外は空の Vec
//!     // macOS: `NSPasteboard pasteboardWithName:NSPasteboardNameDrag` → `pasteboardItems` の各 `stringForType:"public.file-url"` →
//!     //   `NSURL URLWithString:` → `filePathURL` → `path`。解けなかった項目は飛ばす。順番はペーストボードの順(Finder の並び)
//!     //   書き方は `msg_send!`(terminal/mod.rs の disable_press_and_hold と同じ型なしの流儀。feature を足さない)でも、
//!     //   objc2-app-kit の feature `NSPasteboard`・objc2-foundation の feature `NSURL` を足した型付きの API でもよい。crate は足さない
//!     // 書き込み系(clearContents / writeObjects / setString / setData / setPropertyList / declareTypes / addTypes /
//!     //   prepareForNewContents / releaseGlobally)と generalPasteboard は使わない。ファイルを読み書きしない(パスを返すだけ)
//!     // この command は commands/terminal.rs には置かない(そこの 6 つは全部 caller(&window) と TerminalManager を通る=acceptance_req76 AC-76-13。
//!     //   この command は窓もセッションも要らないので別のモジュール)
//! src-tauri/src/lib.rs
//!   両方の `generate_handler![…]`(webdriver あり / なし)に `terminal_dropped_paths` を 1 回ずつ、`terminal_kill` の直後に足す(52 / 51)
//! 変えないもの: capabilities/default.json・tauri.conf.json の CSP と窓(dragDropEnabled を足さない)・lib.rs の `drag_drop_enabled = false`・
//!   self_check/mod.rs の `drag_drop_enabled = false`・`.disable_drag_drop_handler()`(ipc/handler.rs・commands/window.rs)・
//!   window/navigation.rs・Cargo.toml の依存の集合・Cargo.lock の package の集合
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-03)
//! - 置き場所は新しい `commands/terminal_drop.rs`。スパイクは `commands/terminal.rs` を挙げたが、そこには AC-76-13 の不変
//!   (「command は 6 つ」「全部が caller(&window) → TerminalManager の順」)があり、窓もセッションも取らないこの command を足すと
//!   その 2 件を書き換えて例外を掘ることになる。別のモジュールなら既存のテストは無改変で済む。代案=commands/terminal.rs に置いて
//!   AC-76-13 を「7 つ・例外 1 つ」に書き換える
//! - 「引数なし」は文字どおり(`Window` も取らない)。窓の確認(terminal_allowed)は、ペーストボードを読むだけで何も変えない
//!   command には要らないと判断した(返るのは利用者が自分で落としたファイルのパス)
//! - macOS の本体の走査はファイル全体(コメントを除く)で見る。command の本体から別の関数に逃がしてもよいが、同じファイルの中に置く
//! - navigation.rs と capabilities/default.json の無改変は SHA-256 で固定した(変えるときは要件側を直してこの値も直す)
//! - main の取り込み(2026-12-04): 要件93 段階1 の承認された変更を反映した — command は web_tab_* 13 個で 65 / 64・tauri の
//!   features に `unstable`(決定 (h))・navigation.rs は契約13 の 6(`web-*` を除く 1 行)の後のハッシュ。#908 の判定は変えていない
//! - 実際に呼ぶテストは、前のドラッグが残っていれば中身が返るし、無ければ空が返る。中身は環境しだいなので「落ちない・絶対パスだけ・
//!   file reference URL のまま返さない」だけを見る。テストは何も書かない(ペーストボードにも、ディスクにも)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req76c.rs と同じ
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

const COMMAND: &str = "terminal_dropped_paths";
const COMMAND_FILE: &str = "src/commands/terminal_drop.rs";

/// `src/commands/terminal_drop.rs`(コメントを落としたもの。無ければ空)。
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

/// `generate_handler![…]` の一覧(名前だけ・`path::name` は name)。acceptance_req84.rs と同じ読み方。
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

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Cargo.toml の `[header]` 節のキーの集合(acceptance_req76.rs と同じ読み方)。
fn cargo_section_keys(toml: &str, header: &str) -> BTreeSet<String> {
    let marker = format!("\n{header}\n");
    let start = toml.find(&marker).unwrap_or_else(|| panic!("Cargo.toml must have section {header}")) + marker.len();
    let body = &toml[start..];
    let end = body
        .lines()
        .scan(0usize, |acc, l| {
            let at = *acc;
            *acc += l.len() + 1;
            Some((at, l))
        })
        .find(|(_, l)| l.starts_with('['))
        .map(|(at, _)| at)
        .unwrap_or(body.len());
    body[..end]
        .lines()
        .filter_map(|l| {
            let l = l.trim_start();
            if l.starts_with('#') {
                return None;
            }
            let (key, _) = l.split_once('=')?;
            let key = key.trim().trim_matches('"');
            if key.is_empty() || key.contains(' ') {
                None
            } else {
                Some(key.to_string())
            }
        })
        .collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------------------
// 1. command の形
// ---------------------------------------------------------------------------

/// 1. `src/commands/terminal_drop.rs` に `#[tauri::command] pub fn terminal_dropped_paths() -> Vec<String>`(引数なし・同期)が
///    1 回だけ定義され、関数そのものに cfg が付かない。`commands/mod.rs` が `pub mod terminal_drop;` を宣言する。
///    `commands/terminal.rs` には置かない(AC-76-13 の 6 つの不変を保つ)。src/ の中で `fn terminal_dropped_paths(` はこの 1 か所だけ。
#[test]
fn issue908_command_is_defined_once_without_arguments_and_synchronous() {
    let code = command_file_code();
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist and define the command");
    let flat = squash(&code);
    assert!(
        flat.contains(&format!("#[tauri::command]pubfn{COMMAND}()->Vec<String>{{")),
        "{COMMAND_FILE} must define `#[tauri::command] pub fn {COMMAND}() -> Vec<String>` (no parameters, not async): {code}"
    );
    assert!(!flat.contains(&format!("asyncfn{COMMAND}(")), "the command is synchronous (runs on the main thread)");
    assert!(
        !flat.contains(&format!("#[cfg(target_os=\"macos\")]#[tauri::command]pubfn{COMMAND}("))
            && !flat.contains(&format!("#[cfg(target_os=\"macos\")]pubfn{COMMAND}(")),
        "the command is defined on every OS; the macOS part lives inside"
    );
    assert_eq!(code.matches(&format!("fn {COMMAND}(")).count(), 1, "defined exactly once in {COMMAND_FILE}");

    let everywhere: Vec<String> = all_rust_sources()
        .iter()
        .filter(|(_, c)| c.contains(&format!("fn {COMMAND}(")))
        .map(|(rel, _)| rel.clone())
        .collect();
    assert_eq!(everywhere, vec!["commands/terminal_drop.rs".to_string()], "fn {COMMAND}( is defined only in {COMMAND_FILE}");

    let commands_mod = strip_line_comments(&read_source("src/commands/mod.rs"));
    assert!(commands_mod.contains("pub mod terminal_drop;"), "commands/mod.rs declares `pub mod terminal_drop;`");
    let terminal_rs = strip_line_comments(&read_source("src/commands/terminal.rs"));
    assert!(!terminal_rs.contains(COMMAND), "commands/terminal.rs keeps its six commands (AC-76-13); the new one lives in {COMMAND_FILE}");
}

/// 2. lib.rs の両方の `generate_handler![…]`(webdriver あり / なし)に 1 回ずつ、`terminal_kill` の直後。本数は 52 / 51。
#[test]
fn issue908_command_is_registered_once_in_both_handler_lists_after_terminal_kill() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered exactly once: {list:?}");
        let kill = list.iter().position(|n| n == "terminal_kill").expect("terminal_kill is registered");
        assert_eq!(list.get(kill + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows terminal_kill");
    }
    // 要件76 段階1 の追補 #908 で改めた(2026-12-03): 51 / 50 + 1
    // main の取り込み(2026-12-04): 要件93 段階1 の web_tab_* 13 個(承認(案)2・terminal_dropped_paths の直後)で 65 / 64。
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
    assert_eq!(lists[0].len(), 115, "webdriver list: 51 + {COMMAND} + 13 web_tab commands + 7 tmux commands + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[0]);
    assert_eq!(lists[1].len(), 114, "default list: 50 + {COMMAND} + 13 web_tab commands + 7 tmux commands + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[1]);
}

// ---------------------------------------------------------------------------
// 2. macOS の本体(ソース走査)
// ---------------------------------------------------------------------------

/// 3. macOS の部分(`target_os = "macos"`)が、ドラッグのペーストボード(`NSPasteboardNameDrag` を `pasteboardWithName:` で)の
///    `public.file-url` を読み、`filePathURL` で本物のパスにする。`generalPasteboard` は読まない。
#[test]
fn issue908_macos_reads_the_drag_pasteboard_file_urls_through_file_path_url() {
    let code = command_file_code();
    assert!(code.contains("target_os = \"macos\""), "the macOS part is behind cfg(target_os = \"macos\"): {code}");
    for required in ["NSPasteboardNameDrag", "pasteboardWithName", "public.file-url", "filePathURL"] {
        assert!(code.contains(required), "{COMMAND_FILE} must use `{required}` (the drag pasteboard's file URLs, resolved to file paths): {code}");
    }
    assert!(!code.contains("generalPasteboard"), "the drag pasteboard, not the general one");
    assert!(!code.contains("NSFilenamesPboardType"), "read `public.file-url`, not the deprecated NSFilenamesPboardType");
}

/// 4. 書き込み系の API を使わない(ペーストボードにも、ファイルにも)。
#[test]
fn issue908_command_file_uses_no_writing_api() {
    let code = command_file_code();
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist");
    for forbidden in [
        "clearContents",
        "writeObjects",
        "setString",
        "setData",
        "setPropertyList",
        "declareTypes",
        "addTypes",
        "prepareForNewContents",
        "releaseGlobally",
        "setPasteboardItems",
    ] {
        assert!(!code.contains(forbidden), "{COMMAND_FILE} must not write the pasteboard (`{forbidden}`)");
    }
    for forbidden in ["fs::write", "File::create", "OpenOptions", "remove_file", "remove_dir", "fs::rename", "fs::copy", "Command::new", "process::Command"] {
        assert!(!code.contains(forbidden), "{COMMAND_FILE} must not touch files or run programs (`{forbidden}`); it only returns paths");
    }
    assert!(!code.contains("println!") && !code.contains("eprintln!") && !code.contains("dbg!"), "no stray prints");
}

// ---------------------------------------------------------------------------
// 3. 不変: ターミナル以外の場所のドロップは今のまま
// ---------------------------------------------------------------------------

/// 5. capability・CSP・窓の設定・`drag_drop_enabled = false`・`.disable_drag_drop_handler()`・navigation.rs は変わらない。
///    Tauri の drag-drop の受け口を戻さない(`on_drag_drop_event` / `DragDropEvent` を src/ に書かない)。
#[test]
fn issue908_capability_csp_drag_drop_and_navigation_are_unchanged() {
    let capability = read_source("capabilities/default.json");
    assert_eq!(
        sha256_hex(capability.as_bytes()),
        "96ff8778c74b7d256a9a7c11366a97c37b6b8eee68e8ae9842ada52a2ccf0342",
        "capabilities/default.json is unchanged (2026-12-03)"
    );
    let conf: serde_json::Value = serde_json::from_str(&read_source("tauri.conf.json")).expect("tauri.conf.json");
    assert_eq!(
        conf["app"]["security"]["csp"],
        "default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'",
        "the CSP is unchanged"
    );
    for window in conf["app"]["windows"].as_array().expect("app.windows") {
        assert!(window.get("dragDropEnabled").is_none(), "tauri.conf.json windows carry no dragDropEnabled (要件74 のまま)");
    }

    let lib = lib_rs_code();
    assert!(squash(&lib).contains(".drag_drop_enabled=false;"), "lib.rs keeps `drag_drop_enabled = false` on the config's windows (要件74 第3段 3-5)");
    assert!(!squash(&lib).contains("drag_drop_enabled=true"), "lib.rs does not turn Tauri's drag-drop back on");
    let self_check = strip_line_comments(&read_source("src/self_check/mod.rs"));
    assert!(squash(&self_check).contains(".drag_drop_enabled=false;"), "self_check keeps drag_drop_enabled = false");
    for (file, code) in [("ipc/handler.rs", strip_line_comments(&read_source("src/ipc/handler.rs"))), ("commands/window.rs", strip_line_comments(&read_source("src/commands/window.rs")))] {
        assert!(code.contains(".disable_drag_drop_handler()"), "{file} keeps .disable_drag_drop_handler()");
    }
    for (rel, code) in all_rust_sources() {
        for forbidden in ["on_drag_drop_event", "DragDropEvent"] {
            assert!(!code.contains(forbidden), "{rel}: Tauri's drag-drop receiver stays off (`{forbidden}`); the page keeps the drops");
        }
    }

    let navigation = read_source("src/window/navigation.rs");
    // main の取り込み(2026-12-04): 要件93 段階1(契約13 の 6)で `web-*` の Web ビューを網から除く 1 行(`is_web_tab_label(webview.label()) ||`)が
    // 入った後の値(2026-12-03 の fb635fd7… から改めた。acceptance_req74_navigation.rs が同じ行を判定する)。
    assert_eq!(
        sha256_hex(navigation.as_bytes()),
        "699c4174490e2307be79ea70b8ac632f90ec326de73f05901c817f0c6ca20ab6",
        "window/navigation.rs is as after 要件93 契約13 の 6 (2026-12-04)"
    );
}

/// 6. 新しい crate を足さない: Cargo.toml の依存の節のキーと Cargo.lock の package の集合は要件76 のまま(feature の追加は可)。
///    tauri-runtime-wry を patch しない。~~tauri の `unstable`(multiwebview)を使わない~~ → main の取り込み(2026-12-04): 要件93 の
///    決定 (h)(契約13 の 1)で `unstable` を足した。features は `devtools` と `unstable` の 2 つ。
#[test]
fn issue908_adds_no_crate() {
    let toml = read_source("Cargo.toml");
    assert_eq!(
        cargo_section_keys(&toml, "[target.'cfg(target_os = \"macos\")'.dependencies]"),
        set(&["objc2", "objc2-app-kit", "objc2-foundation"]),
        "the macOS dependencies are the three objc2 crates (features may be added, crates may not)"
    );
    assert!(!toml.contains("[patch"), "no [patch] section (tauri-runtime-wry is not patched)");
    assert!(!toml.contains("tauri-runtime-wry"), "tauri-runtime-wry is not a direct dependency");
    let tauri_line = toml.lines().find(|l| l.trim_start().starts_with("tauri = ")).expect("tauri dependency line");
    // main の取り込み(2026-12-04): 要件93 決定 (h)・契約13 の 1 で `unstable` を足した(acceptance_req93b.rs が同じ行を判定する)。
    assert!(tauri_line.contains("\"unstable\""), "tauri's `unstable` feature is used for the Web tabs (要件93 決定 (h)): {tauri_line}");
    assert!(tauri_line.contains("\"devtools\""), "devtools stays: {tauri_line}");
    let lock = read_source("Cargo.lock");
    let names: BTreeSet<&str> = lock.lines().filter_map(|l| l.strip_prefix("name = ")).map(|n| n.trim_matches('"')).collect();
    assert_eq!(names.len(), 609 + 6, "Cargo.lock has the same packages as after 要件76 (609 + portable-pty's six)");
}

// ---------------------------------------------------------------------------
// 4. macOS: 実際に呼ぶ
// ---------------------------------------------------------------------------

/// 7. macOS: `terminal_dropped_paths()` を 2 回呼んでも落ちず、返るのは絶対パスだけ(file reference URL `file:///.file/id=…` のまま
///    返さない・`file://` を含まない・改行を含まない)。中身は前のドラッグしだい(無ければ空)。
#[cfg(target_os = "macos")]
#[test]
fn issue908_calling_it_returns_only_absolute_file_paths() {
    use vellis_lib::commands::terminal_drop::terminal_dropped_paths;

    let first = terminal_dropped_paths();
    let second = terminal_dropped_paths();
    assert_eq!(first, second, "reading the drag pasteboard twice without a new drag gives the same paths");
    for path in &first {
        assert!(path.starts_with('/'), "every returned path is absolute: {path:?}");
        assert!(!path.contains("file://"), "URLs are resolved to paths: {path:?}");
        assert!(!path.starts_with("/.file/id="), "file reference URLs are resolved through filePathURL: {path:?}");
        assert!(!path.contains('\n') && !path.contains('\r'), "no line breaks: {path:?}");
    }
}
