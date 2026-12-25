//! 要件121 の受け入れテスト — Tauri の command 8 つ(ページから Explorer の送りを動かす口)の形・登録・呼べる窓(ソースの走査)。
//! 下の書き込みは acceptance_req121_sshd.rs、行き先の確かめの純関数(upload_destination)は acceptance_req121.rs。
//!
//! 持ち場: 契約1(ssh の root の窓だけ。手元の root は断る)・契約2 の Rust の側(行き先は窓の root の下だけ)・契約3・5・6 の口(送る・同じ名前の
//! 確かめ・Stop)・契約10(共有の SshProvider を使い、プログラムを動かさない)・契約11(ログを書かない= acceptance_req121.rs の 15)。
//!
//! ## 実装への契約(test-writer 2026-12-20 要件121 周回1。共通の設計どおり。implementer はこれに従う)
//! 新しいファイル `src-tauri/src/commands/explorer_upload.rs`(`commands/mod.rs` に `pub mod explorer_upload;`)= command 8 つ(どれも `pub async fn`・
//! 呼んだ窓 `Window` を受ける。引数はページから camelCase で届く= Rust の名前は snake_case):
//! ```ignore
//! #[tauri::command] pub async fn explorer_upload_conflicts(root: String, dest_dir: String, items: Vec<UploadItem>, window: Window, …) -> Result<Vec<Conflict>, String>;
//! #[tauri::command] pub async fn explorer_upload_begin(root: String, dest_dir: String, resolution: Resolution, total_bytes: u64, window: Window, …) -> Result<_ /* uploadId */, String>;
//! #[tauri::command] pub async fn explorer_upload_make_dir(upload_id: _, rel_path: String, window: Window, …) -> Result<String, String>;
//! #[tauri::command] pub async fn explorer_upload_file_start(upload_id: _, rel_path: String, window: Window, …) -> Result<(), String>;
//! #[tauri::command] pub async fn explorer_upload_chunk(request: tauri::ipc::Request<'_>, window: Window, …) -> Result<(), String>;   // 中身は生の本文
//! #[tauri::command] pub async fn explorer_upload_file_end(upload_id: _, window: Window, …) -> Result<String, String>;
//! #[tauri::command] pub async fn explorer_upload_abort(upload_id: _, window: Window, …) -> Result<(), String>;
//! #[tauri::command] pub async fn explorer_upload_finish(upload_id: _, window: Window, …) -> Result<(), String>;
//! ```
//! - conflicts・begin は、窓の今の root(window_manager の root_uri。terminal_remote_drop.rs の window_root_uri と同じ読み方)と
//!   `upload_destination(root, window_root, dest_dir)` で確かめてから、共有の SshProvider(`state.fs_registry.ssh()`。この command で
//!   `SshProvider::new` しない)の `upload_conflicts`・`upload_begin` を呼ぶ
//! - lib.rs の両方の generate_handler![…] に、`commands::terminal_remote_drop::terminal_send_local_drop` の直後へ、上の 8 つをこの順で 1 回ずつ
//!   (111 / 110)。Agents の窓・Usage の窓からは呼べない(gate の一覧に足さない)。capability は変えない
//! - プログラムを動かさない(std::process::Command・exec を使わない)
//!
//! ## 赤の源
//! `src/commands/explorer_upload.rs` が無く、登録も無いので赤(ソースの走査)。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 並びは terminal_send_local_drop の直後(要件120 の 2 つの後ろ。末尾は既存のテストが固定しているので避けた。要件120 と同じ置き方)
//! - uploadId の型(数か文字列か)と、chunk が uploadId をどこで受けるか(ヘッダーなど)は固定しない。固定するのは、中身が JSON の数の配列で
//!   なく生の本文(Request)で来ること
//! - 窓ごとに 1 つの送り(契約6 の「続けて送る」は JS の待ち行列)は、Rust の側の形を決めていないのでここでは固定しない

use std::path::{Path, PathBuf};

use vellis_lib::commands::gate::app_command_allowed;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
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

fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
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
    panic!("unbalanced brackets from {open}");
}

/// `#[tauri::command]` の直後の `pub async fn <name>(…)` の引数の文字面。
fn command_params(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let at = code.find(&needle).unwrap_or_else(|| panic!("{COMMAND_FILE} must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").unwrap_or_else(|| panic!("{name} must follow #[tauri::command]"));
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command]");
    let decl = squash(&code[attr..at]);
    assert!(decl.ends_with("pubasync"), "{name} is `pub async fn`: {decl}");
    let open = at + needle.len() - 1;
    code[open + 1..matching_close(code, open)].to_string()
}

/// The body of `fn <name>(…) … { … }`.
fn fn_body(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name}("));
    let open = at + code[at..].find('{').expect("a body");
    code[open..=matching_close(code, open)].to_string()
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        out.push(
            code[start + 1..end]
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
                .collect(),
        );
        search = end;
    }
    out
}

fn rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

const COMMAND_FILE: &str = "src/commands/explorer_upload.rs";
const NEW_COMMANDS: [&str; 8] = [
    "explorer_upload_conflicts",
    "explorer_upload_begin",
    "explorer_upload_make_dir",
    "explorer_upload_file_start",
    "explorer_upload_chunk",
    "explorer_upload_file_end",
    "explorer_upload_abort",
    "explorer_upload_finish",
];

/// 1. 新しいファイルとモジュールの宣言。8 つの command はこのファイルにだけあり、ほかの command は置かない。
#[test]
fn ac121_3_the_command_file_holds_the_eight_commands() {
    assert!(code_of("src/commands/mod.rs").contains("pub mod explorer_upload;"), "commands/mod.rs declares `pub mod explorer_upload;`");
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} exists");
    assert_eq!(code.matches("#[tauri::command]").count(), 8, "{COMMAND_FILE} holds the eight commands only");
    for cmd in NEW_COMMANDS {
        let everywhere: Vec<String> = rust_sources().into_iter().filter(|(_, c)| c.contains(&format!("fn {cmd}("))).map(|(r, _)| r).collect();
        assert_eq!(everywhere, vec!["commands/explorer_upload.rs".to_string()], "fn {cmd}( is defined only in {COMMAND_FILE}");
    }
}

/// 2. 引数の形: conflicts は root・dest_dir・items、begin は root・dest_dir・resolution・total_bytes、make_dir・file_start は rel_path、
///    chunk は生の本文(Request。中身を JSON の数の配列で受けない)。どれも呼んだ窓を受ける。
#[test]
fn ac121_3_the_command_signatures() {
    let code = code_of(COMMAND_FILE);
    let conflicts = squash(&command_params(&code, "explorer_upload_conflicts"));
    for needle in ["root:String", "dest_dir:String", "items:Vec<UploadItem>"] {
        assert!(conflicts.contains(needle), "explorer_upload_conflicts takes {needle}: {conflicts}");
    }
    let begin = squash(&command_params(&code, "explorer_upload_begin"));
    for needle in ["root:String", "dest_dir:String", "resolution:Resolution", "total_bytes:u64"] {
        assert!(begin.contains(needle), "explorer_upload_begin takes {needle}: {begin}");
    }
    for cmd in ["explorer_upload_make_dir", "explorer_upload_file_start"] {
        let params = squash(&command_params(&code, cmd));
        assert!(params.contains("upload_id:"), "{cmd} takes upload_id: {params}");
        assert!(params.contains("rel_path:String"), "{cmd} takes rel_path: String: {params}");
    }
    for cmd in ["explorer_upload_file_end", "explorer_upload_abort", "explorer_upload_finish"] {
        let params = squash(&command_params(&code, cmd));
        assert!(params.contains("upload_id:"), "{cmd} takes upload_id: {params}");
    }
    let chunk = squash(&command_params(&code, "explorer_upload_chunk"));
    assert!(chunk.contains("Request<'_>"), "explorer_upload_chunk takes the raw body (tauri::ipc::Request<'_>): {chunk}");
    assert!(!chunk.contains("Vec<u8>") && !chunk.contains("bytes:"), "the contents come in the raw body, not as a JSON array: {chunk}");
    for cmd in NEW_COMMANDS {
        let params = squash(&command_params(&code, cmd));
        assert!(params.contains(":Window"), "{cmd} takes the calling window: {params}");
    }
    assert!(squash(&code).contains("Result<Vec<Conflict>,String>"), "explorer_upload_conflicts answers Result<Vec<Conflict>, String>");
}

/// 3. conflicts と begin は、窓の今の root と upload_destination で行き先を確かめてから、共有の SshProvider で動く(新しく作らない)。
///    make_dir・file_start・chunk・file_end・abort・finish は UploadWriter のメソッドを呼ぶ。
#[test]
fn ac121_2_the_commands_check_the_window_s_root_then_use_the_shared_provider() {
    let code = code_of(COMMAND_FILE);
    for cmd in ["explorer_upload_conflicts", "explorer_upload_begin"] {
        let body = fn_body(&code, cmd);
        assert!(body.contains("upload_destination("), "{cmd} checks the destination with upload_destination: {body}");
    }
    for needle in ["window_manager", ".upload_conflicts(", ".upload_begin(", ".make_dir(", ".start_file(", ".write_chunk(", ".finish_file(", ".abort_file(", ".finish("] {
        assert!(code.contains(needle), "{COMMAND_FILE} uses {needle}");
    }
    assert!(code.contains("fs_registry"), "{COMMAND_FILE} takes the shared SshProvider from the registry");
    assert!(!code.contains("SshProvider::new(") && !code.contains("with_connect_timeout("), "the shared SshProvider (the root's pool, known_hosts and keys) is used, not a new one");
}

/// 4. プログラムを動かさない(sftp だけ。契約10)。commands/terminal_remote_drop.rs には足さない。
#[test]
fn ac121_10_the_command_file_runs_no_programs() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} exists");
    for needle in ["Command::new", "process::Command", "ExecPool", "run_exec", ".exec("] {
        assert!(!code.contains(needle), "{COMMAND_FILE} must not run programs ({needle})");
    }
    let drop_rs = code_of("src/commands/terminal_remote_drop.rs");
    for cmd in NEW_COMMANDS {
        assert!(!drop_rs.contains(cmd), "commands/terminal_remote_drop.rs stays as it is; {cmd} lives in {COMMAND_FILE}");
    }
}

/// 5. 両方の generate_handler! に 1 回ずつ、terminal_send_local_drop の直後にこの順。111 / 110。末尾は今のまま。
#[test]
fn ac121_3_the_commands_are_registered_after_terminal_send_local_drop() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in NEW_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once: {list:?}");
        }
        let anchor = list.iter().position(|n| n == "terminal_send_local_drop").expect("terminal_send_local_drop");
        assert_eq!(
            list.get(anchor + 1..anchor + 9),
            Some(&NEW_COMMANDS.map(String::from)[..]),
            "{which}: the eight follow terminal_send_local_drop in this order"
        );
    }
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): 要件124 の agents_show_root_window が agents_end_session の直後(末尾)に入り 112 / 111。
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-125.md): 要件125 の agents_new_window が agents_show_root_window の直後(末尾)に入り 113 / 112。
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): 要件129 の list_remote_folders が list_dir の直後に入り 114 / 113(末尾は今のまま)。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "eight commands are added (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    assert_eq!(&lists[1][lists[1].len() - 3..], &["agents_end_session", "agents_show_root_window", "agents_new_window"].map(String::from), "the default list still ends with 要件110's command, then 要件124's, then 要件125's");
    for cmd in NEW_COMMANDS {
        assert_eq!(squash(&lib).matches(&format!("commands::explorer_upload::{cmd},")).count(), 2, "both lists register commands::explorer_upload::{cmd}");
    }
}

/// 6. Agents の窓・Usage の窓からは呼べない。文書の窓からは呼べる。
#[test]
fn ac121_1_only_document_windows_may_call_them() {
    for cmd in NEW_COMMANDS {
        assert!(!app_command_allowed(vellis_lib::agents::AGENTS_WINDOW_LABEL, cmd), "the Agents window may not call {cmd}");
        assert!(!app_command_allowed(vellis_lib::agents::USAGE_WINDOW_LABEL, cmd), "the Usage window may not call {cmd}");
        assert!(app_command_allowed("main", cmd) && app_command_allowed("vellis-3", cmd), "document windows may call {cmd}");
    }
}
