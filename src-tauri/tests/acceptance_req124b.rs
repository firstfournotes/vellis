//! 要件124(Agents の窓に、エージェントの動いていない Vellis の窓の root も出す)の受け入れテスト — Rust の側・command の形・権限・配線・走査・依存
//! (docs/requirements/req-124.md 契約1 の 7・3 の 3〜5・4)。
//! 対象= AC-124-3(窓を開く・閉じる・root を切り替えると、取り直しを待たずに配り直す=配線の走査)・AC-124-5 の Rust の部分(マシンの名前と
//! root のパスで呼ぶ新しい command)・AC-124-6 の command と権限の部分(Agents の窓のラベルだけ・文書の窓からは断る・`bring_to_front` で前に出す)・
//! AC-124-7 の走査の部分(足したコードに要件94 AC-94-12 の禁止の文字列が無い・各窓の Agents のパネルのコードは窓の組を見ない・依存の集合が変わらない)。
//! 値で確かめる部分は src-tauri/tests/acceptance_req124.rs(純関数と型の約束も、そのファイルの冒頭)。
//!
//! ここのテストはソースを読むだけ・mock の窓(`tauri::test`)を作るだけ。利用者のファイル・ssh・tmux には触れない。プロセスを起こさない。外部につながない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `src-tauri/src/commands/agent_windows.rs`(新しいファイル。`commands/mod.rs` に `pub mod agent_windows;`)— `#[tauri::command]` はこの 1 つだけ
//! - `pub async fn agents_show_root_window(machine: String, root: String, window: Window, …) -> Result<bool, String>`
//!   (Web から来る引数は `machine` と `root` だけ。窓のラベルを受けない=契約3 の 4。前に出したら true・窓が無ければ何もせず false)
//!   1. 最初の文は `agents_caller(&window)?;`(Agents の窓だけ。このファイルの `fn agents_caller(window: &Window) -> Result<(), String>`
//!      = `is_agents_window(` で見てほかは `Err(`、または `commands/agent_root.rs` の `agents_caller` を `pub(crate)` にして `use` する)
//!   2. その時の窓の一覧(`WindowManager::window_roots()`)と最後に使った順(`focus_order()`)を読み、`agent_windows::window_groups(` で組を決め直し、
//!      `agent_windows::window_to_show(` で窓を選ぶ(フロントが窓を決めない)。`window_manager` のロックを持ったまま前に出さない
//!   3. 選んだ窓を `bring_to_front(`(要件103 の `commands/agent_root.rs` のもの=`.unminimize(`・`.show(`・`.set_focus(`)で前に出す。
//!      `agent_root.rs` の `bring_to_front` を `pub(crate)` にして使うか、このファイルに同じ 3 つを呼ぶ関数を置く
//!   - 新しい窓を作らない(`create_window(` を呼ばない)・セッションに触れない(`emit_to(`・`agents_focus_session(`・`agents_open_root(` を呼ばない)
//! - `commands/agent_root.rs` の `#[tauri::command]` は 3 つのまま(要件103・106 のテストが数えている)
//! ### `src-tauri/src/commands/gate.rs`
//! - `AGENTS_WINDOW_COMMANDS` の `"agents_root_windows"` の直後に `"agents_show_root_window"`(14 個になる)
//! ### `src-tauri/src/lib.rs`
//! - `pub mod agent_windows;`(純関数のモジュール)
//! - 両方の `generate_handler!` に `commands::agent_windows::agents_show_root_window` を `commands::agent_end::agents_end_session` の直後に 1 つ
//!   (webdriver 版は `__test_list_windows` の前。102 / 101)
//! - `WindowEvent::Destroyed` の処理で、窓を `unregister_window(` した後に `windows_changed(` を呼ぶ(今ある行は残す)
//! ### 配り直し(契約1 の 7)
//! - `src-tauri/src/agents/state.rs` に `pub fn windows_changed`(引数は AppHandle など): その時の `window_roots()` を読み、窓の組を決めて
//!   `AgentsState` に覚えさせ、すぐに `publish(` する(ssh の窓の git の本体を読むときは、読み終えてからもう一度配る)。この関数の本体か、
//!   そこから呼ぶ同じファイルの関数(1 段)が `window_roots` と `publish(` を含む
//! - `AgentsState::snapshot` は `all_machines_of(` の後に `attach_windows(` で覚えた窓の組をマシンに付ける
//! - 窓の組を決める所(`window_groups(` を呼ぶファイル)は手元の `.git` を `read_git_entry` で読む。ssh の窓の結果は `SshRootCache` に
//!   ためて `.resolve(` で読む(どちらも `agent_windows.rs` の外の配線)
//! - 呼ぶ所(今ある行は消さない・書き換えない・今の行の間に挟まない):
//!   - `commands/app.rs` の `init_window`: root を書いた後(`clear_root_failed()` より後)に `windows_changed(`
//!   - `commands/root.rs` の `set_root`・`ipc/handler.rs` の `handle_switch_root`: `mark_root_selected()` より後に `windows_changed(`
//!   - lib.rs の `WindowEvent::Destroyed`: `unregister_window(` より後
//!
//! ## 既存のテストの変更(仕様の変更に合わせる変更。根拠= req-124.md 契約3 の 5(新しい command を Agents の窓に足す)。報告に前後の期待を書いた)
//! - `AGENTS_WINDOW_COMMANDS` の全体の並びを固定する 3 つ(acceptance_req94_window.rs・acceptance_req104_window.rs・acceptance_req94_remote_wiring.rs)と
//!   数(acceptance_req103b.rs: 13 → 14)
//! - `generate_handler!` の数(101 / 100 → 102 / 101)と既定の一覧の終わり(acceptance_req103b.rs・acceptance_req107.rs・acceptance_req104_window.rs)
//!
//! ## 赤の源
//! `src/commands/agent_windows.rs`・`src/agent_windows.rs` が無い・gate と `generate_handler!` に名前が無い・`windows_changed` が無いので赤。
//! 依存の集合の判定は最初から緑(変えないことの見張り)。
//!
//! ## 判断の記録(test-writer 2026-12-21)
//! - command は新しいファイルに置いた(`commands/agent_root.rs` は「command は 3 つ」と要件103・106 のテストが数えているため)
//! - `generate_handler!` の置き場所は、既存の並びの固定(要件94・102・103・104・107・110 の「直後」の判定)をいちばん崩さない末尾にした
//! - 文書の窓からの呼び出しは、gate(文書の窓はどの command も通る=要件94 契約1)でなく、command の最初の文(`agents_caller`)で断る(要件103 と同じ形)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

use vellis_lib::agents::{is_agents_window, AGENTS_WINDOW_LABEL};
use vellis_lib::commands::gate::{app_command_allowed, gated, AGENTS_WINDOW_COMMANDS, COMMAND_NOT_ALLOWED_PREFIX, USAGE_WINDOW_COMMANDS};

const COMMAND: &str = "agents_show_root_window";
const COMMANDS_FILE: &str = "src/commands/agent_windows.rs";
const PURE_FILE: &str = "src/agent_windows.rs";
const CARGO_TOML: &str = include_str!("../Cargo.toml");
const PACKAGE_JSON: &str = include_str!("../../package.json");

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req103b.rs と同じ流儀)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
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

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
}

fn must_exist(rel: &str) -> String {
    let code = code_of(rel);
    assert!(!code.trim().is_empty(), "{rel} must exist (要件124)");
    code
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

/// `fn <name>(`(型引数があれば `fn <name><…>(`)の `(` の位置。
fn fn_params_open(code: &str, name: &str) -> usize {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"));
    code[at..].find('(').expect("fn must take parameters") + at
}

fn has_fn(code: &str, name: &str) -> bool {
    code.contains(&format!("fn {name}(")) || code.contains(&format!("fn {name}<"))
}

fn fn_params(code: &str, name: &str) -> String {
    let open = fn_params_open(code, name);
    code[open + 1..matching_close(code, open)].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `fn <name>(…) -> <ここ> {` の戻り値の型(空白を詰めたもの)。
fn fn_return(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    squash(code[params_close + 1..open].trim().trim_start_matches("->"))
}

/// かっこの外のカンマで分ける(`<…>` の中のカンマでも切らない)。
fn split_top_level(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    for c in text.chars() {
        match c {
            '<' | '(' | '[' | '{' => {
                depth += 1;
                cur.push(c);
            }
            '>' | ')' | ']' | '}' => {
                depth -= 1;
                cur.push(c);
            }
            ',' if depth == 0 => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(c),
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数の (名前, 型)。
fn page_params(params: &str) -> Vec<(String, String)> {
    split_top_level(params)
        .into_iter()
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (name, ty) = p.split_once(':').unwrap_or((p.as_str(), ""));
            (name.trim().trim_start_matches("mut ").to_string(), squash(ty))
        })
        .filter(|(_, ty)| !(ty.starts_with("Window") || ty.starts_with("State<") || ty.starts_with("AppHandle") || ty.starts_with("tauri::")))
        .collect()
}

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

/// 語として `name(` を呼んでいるか(`agents_caller(` は `caller(` の呼び出しに数えない)。
fn calls(text: &str, name: &str) -> bool {
    text.match_indices(&format!("{name}("))
        .any(|(i, _)| !text[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_'))
}

/// このファイルで定義している関数の名前。
fn local_fn_names(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    for (at, _) in code.match_indices("fn ") {
        if code[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let name: String = code[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        if !name.is_empty() {
            out.push(name);
        }
    }
    out
}

/// `region` がじかに `needle` を含むか、`region` から呼ぶこのファイルの関数(1 段)の本体が含む。
fn reaches(code: &str, region: &str, needle: &str) -> bool {
    region.contains(needle)
        || local_fn_names(code)
            .iter()
            .any(|name| calls(region, name) && fn_body(code, name).contains(needle))
}

/// `marker` の後ろの最初の `{ … }`(`marker` が出るたびに 1 つ)。
fn blocks_after(code: &str, marker: &str) -> Vec<String> {
    code.match_indices(marker)
        .filter_map(|(at, _)| {
            let open = code[at..].find('{')? + at;
            Some(code[open..=matching_close(code, open)].to_string())
        })
        .collect()
}

/// `src-tauri/src/<dir>` の下の .rs(コメントの外)。(相対の名前, 中身)。
fn sources_under(dir: &str) -> Vec<(String, String)> {
    fn walk(base: &Path, at: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(at) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(base, &path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_default())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base.join(dir), &mut out);
    out.sort();
    out
}

fn invoke_request(cmd: &str, body: serde_json::Value) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "http://tauri.localhost".parse().unwrap(),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    }
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = code.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' && (i == 0 || bytes[i - 1] != b'\\') {
            let mut j = i + 1;
            while j < bytes.len() && !(bytes[j] == b'"' && bytes[j - 1] != b'\\') {
                j += 1;
            }
            if j < bytes.len() {
                out.push(code[i + 1..j].to_string());
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

fn commands_code() -> String {
    must_exist(COMMANDS_FILE)
}

fn show_body() -> String {
    fn_body(&commands_code(), COMMAND)
}

// ---------------------------------------------------------------------------
// AC-124-6 — command は Agents の窓だけ(契約3 の 5)
// ---------------------------------------------------------------------------

/// 1. gate: `agents_show_root_window` は Agents の窓の一覧に 1 回(`agents_root_windows` の直後)。Agents の窓から通る。Usage の窓からは通らない。
///    文書の窓は gate を通る(要件94 契約1: gate が絞るのは Agents の窓と Usage の窓だけ)ので、断るのは command の最初の文(下の 3)。
#[test]
fn ac124_6_the_agents_window_may_call_the_new_command() {
    assert_eq!(AGENTS_WINDOW_COMMANDS.iter().filter(|c| **c == COMMAND).count(), 1, "{COMMAND} is listed once");
    let at = AGENTS_WINDOW_COMMANDS.iter().position(|c| *c == COMMAND).unwrap();
    assert_eq!(AGENTS_WINDOW_COMMANDS.get(at.wrapping_sub(1)), Some(&"agents_root_windows"), "it follows 要件103's agents_root_windows");
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): New Window の agents_new_window を agents_show_root_window の直後に足して 14 → 15。
    assert_eq!(AGENTS_WINDOW_COMMANDS.len(), 15, "13 (要件94・103・104・110・116) + 1 (要件124) + 1 (要件125) — nothing else is opened to the Agents window");
    assert!(app_command_allowed(AGENTS_WINDOW_LABEL, COMMAND), "the Agents window may call {COMMAND}");
    assert!(!USAGE_WINDOW_COMMANDS.contains(&COMMAND));
    assert!(!app_command_allowed("usage", COMMAND), "the Usage window may not");
    for similar in ["agents_show_root_windows", "agents_show_root", "agents_show_window", "agent_show_root_window", "agents_show_root_window ", ""] {
        assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, similar), "{similar:?} is not opened to the Agents window");
    }
    let gate = code_of("src/commands/gate.rs");
    assert_eq!(gate.matches(&format!("\"{COMMAND}\"")).count(), 1, "gate.rs lists \"{COMMAND}\" once");
}

// mock の gate で通る・通らないを見るための、同じ名前の probe(本物の command は AppState が要るので mock では呼べない)。
#[tauri::command]
fn agents_show_root_window(machine: String, root: String) -> String {
    format!("{machine} {root}")
}

#[tauri::command]
fn probe_not_allowed() -> &'static str {
    "never"
}

/// 2. mock の gate: Agents の窓からマシンの名前と root のパスで通る。Usage の窓からは断られる。
#[test]
fn ac124_6_the_gate_lets_the_command_through_from_the_agents_window() {
    let app = mock_builder()
        .invoke_handler(gated(tauri::generate_handler![agents_show_root_window, probe_not_allowed]))
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let agents = WebviewWindowBuilder::new(&app, AGENTS_WINDOW_LABEL, WebviewUrl::default()).build().expect("agents webview");
    let answer = get_ipc_response(&agents, invoke_request(COMMAND, serde_json::json!({ "machine": "This Mac", "root": "/Users/me/w/product-ai-cad" })));
    assert_eq!(
        answer.map(|b| b.deserialize::<String>().unwrap()),
        Ok("This Mac /Users/me/w/product-ai-cad".to_string()),
        "{COMMAND} passes the gate from `agents`, with `machine` and `root`"
    );
    let refused = get_ipc_response(&agents, invoke_request("probe_not_allowed", serde_json::json!({})));
    assert_eq!(refused.expect_err("refused").as_str().unwrap_or_default(), format!("{COMMAND_NOT_ALLOWED_PREFIX}probe_not_allowed"));

    let usage = WebviewWindowBuilder::new(&app, "usage", WebviewUrl::default()).build().expect("usage webview");
    let refused = get_ipc_response(&usage, invoke_request(COMMAND, serde_json::json!({ "machine": "This Mac", "root": "/x" })));
    assert_eq!(refused.expect_err("refused from the Usage window").as_str().unwrap_or_default(), format!("{COMMAND_NOT_ALLOWED_PREFIX}{COMMAND}"));
}

/// 3. 契約3 の 4・5: command はこのファイルに 1 つだけ。Web から受けるのは `machine` と `root` だけ(窓のラベルを受けない)。最初の文で
///    呼び出し元を確かめ、Agents の窓のほか(文書の窓を含む)は Err。答えは `Result<bool, String>`。
#[test]
fn ac124_6_the_command_takes_machine_and_root_and_checks_the_caller_first() {
    let code = commands_code();
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): 同じファイルに New Window の agents_new_window が入って 1 → 2(ほかの command は入れない)。
    assert_eq!(code.matches("#[tauri::command]").count(), 2, "{COMMANDS_FILE} holds {COMMAND} and agents_new_window (要件125) only");
    assert!(code.contains("pub async fn agents_new_window("), "the other command of {COMMANDS_FILE} is 要件125's agents_new_window");
    let at = code.find(&format!("fn {COMMAND}(")).unwrap_or_else(|| panic!("{COMMANDS_FILE} must define `fn {COMMAND}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("#[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{COMMAND} is the fn right after #[tauri::command]");
    assert!(code.contains(&format!("pub async fn {COMMAND}(")), "{COMMAND} is pub async");
    let params = fn_params(&code, COMMAND);
    assert!(squash(&params).contains("window:Window"), "{COMMAND} takes the calling Window: {params}");
    assert_eq!(
        page_params(&params),
        vec![("machine".to_string(), "String".to_string()), ("root".to_string(), "String".to_string())],
        "only the machine's name and the root's path come from the page (契約3 の 4): {params}"
    );
    assert!(squash(&show_body()).starts_with("agents_caller(&window)?;"), "{COMMAND} checks the caller before anything else");
    assert_eq!(fn_return(&code, COMMAND), "Result<bool,String>");

    // agents_caller: this file's, or 要件103's (commands/agent_root.rs) used here
    if has_fn(&code, "agents_caller") {
        let body = fn_body(&code, "agents_caller");
        assert!(calls(&body, "is_agents_window"), "agents_caller() lets the Agents window only: {body}");
        assert!(body.contains("Err("), "… and refuses every other window");
    } else {
        assert!(
            code.contains("agent_root::agents_caller") || (code.contains("agent_root::{") && code.contains("agents_caller")),
            "{COMMANDS_FILE} uses commands/agent_root.rs's agents_caller"
        );
        let agent_root = code_of("src/commands/agent_root.rs");
        assert!(agent_root.contains("pub(crate) fn agents_caller(") || agent_root.contains("pub fn agents_caller("));
    }
    // the labels it tells apart
    assert!(is_agents_window("agents"));
    for label in ["main", "vellis-1", "vellis-42", "print-1", "usage", "web-1", "Agents", ""] {
        assert!(!is_agents_window(label), "{label:?} is refused by {COMMAND}");
    }
}

/// 4. 契約3 の 3・4: その時の窓の一覧と最後に使った順から決め直し(`window_roots`・`focus_order`・`window_groups`・`window_to_show`)、
///    要件103 の `bring_to_front`(最小化なら戻す・前に出す・フォーカス)で前に出す。新しい窓は作らない・セッションに触れない。
#[test]
fn ac124_6_the_command_decides_the_window_again_and_brings_it_to_the_front() {
    let code = commands_code();
    let body = show_body();
    for needle in ["window_roots()", "focus_order()", "window_groups(", "window_to_show("] {
        assert!(reaches(&code, &body, needle), "{COMMAND} decides the window from the windows as they are now: `{needle}`");
    }
    assert!(reaches(&code, &body, "bring_to_front("), "{COMMAND} brings the window to the front with bring_to_front");
    if has_fn(&code, "bring_to_front") {
        let bring = fn_body(&code, "bring_to_front");
        for needle in [".unminimize(", ".show(", ".set_focus("] {
            assert!(bring.contains(needle), "bring_to_front: {needle} (a minimised window comes back, as 要件103 契約1)");
        }
    } else {
        assert!(code.contains("agent_root::") && code.contains("bring_to_front"), "{COMMANDS_FILE} uses commands/agent_root.rs's bring_to_front");
        let agent_root = code_of("src/commands/agent_root.rs");
        assert!(agent_root.contains("pub(crate) fn bring_to_front(") || agent_root.contains("pub fn bring_to_front("));
        let bring = fn_body(&agent_root, "bring_to_front");
        for needle in [".unminimize(", ".show(", ".set_focus("] {
            assert!(bring.contains(needle), "agent_root.rs bring_to_front still does {needle}");
        }
    }
    for never in ["create_window(", "emit_to(", "agents_focus_session(", "agents_open_root(", "root_open_plan(", ".set_row(", "AGENTS_OPEN_ROW_EVENT"] {
        assert!(!reaches(&code, &body, never), "{COMMAND} opens no window and touches no session: {never}");
    }
    assert!(!code.contains("Command::new(") && !code.contains("write_text("), "{COMMANDS_FILE} starts no process and writes nothing");
    // 要件103 の command の数は変わらない
    assert_eq!(code_of("src/commands/agent_root.rs").matches("#[tauri::command]").count(), 3, "commands/agent_root.rs keeps its 3 commands");
}

/// 5. 登録: 両方の `generate_handler!` に 1 回、`agents_end_session` の直後(webdriver 版は `__test_list_windows` の前)。102 / 101。
#[test]
fn ac124_6_the_command_is_registered_once_in_both_lists_after_agents_end_session() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered once: {list:?}");
        let anchor = list.iter().position(|n| n == "agents_end_session").expect("agents_end_session");
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows agents_end_session");
    }
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-120.md 契約1・req-121.md 契約3): main の 2 本(要件120)と 8 本(要件121)を合わせて 112 / 111。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): {COMMAND} の直後に agents_new_window が続き、既定の一覧はそれで終わる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    assert_eq!(&lists[1][lists[1].len() - 2..], &[COMMAND, "agents_new_window"].map(String::from), "the default list ends with {COMMAND}, then 要件125's agents_new_window");
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "one command is added (要件124) to the 2 (要件120) and 8 (要件121) on main + keyboard_shortcuts (要件130)");
    assert_eq!(squash(&lib).matches(&format!("commands::agent_windows::{COMMAND},")).count(), 2, "both lists register commands::agent_windows::{COMMAND}");
    assert!(lib.contains("pub mod agent_windows;"), "lib.rs declares `pub mod agent_windows;`");
    assert!(code_of("src/commands/mod.rs").contains("pub mod agent_windows;"), "commands/mod.rs declares `pub mod agent_windows;`");
}

// ---------------------------------------------------------------------------
// AC-124-3 — 窓を開く・閉じる・root を切り替えると、すぐに配り直す(契約1 の 7)
// ---------------------------------------------------------------------------

/// 6. `windows_changed` は窓の一覧を読み、すぐに配る。窓の root を書く 3 か所と、窓を閉じた所が呼ぶ(書いた後・登録を消した後)。
#[test]
fn ac124_3_opening_closing_and_switching_a_window_send_the_list_again() {
    let state = must_exist("src/agents/state.rs");
    assert!(state.contains("pub fn windows_changed"), "src/agents/state.rs defines `pub fn windows_changed`");
    let body = fn_body(&state, "windows_changed");
    assert!(reaches(&state, &body, "window_roots"), "windows_changed reads the windows' roots: {body}");
    assert!(reaches(&state, &body, "publish("), "windows_changed sends the list at once (not at the next read): {body}");

    for (rel, func, after) in [
        ("src/commands/app.rs", "init_window", "clear_root_failed()"),
        ("src/commands/root.rs", "set_root", "mark_root_selected()"),
        ("src/ipc/handler.rs", "handle_switch_root", "mark_root_selected()"),
    ] {
        let code = code_of(rel);
        let body = fn_body(&code, func);
        let written = body.find(after).unwrap_or_else(|| panic!("{rel} {func}: `{after}` is still there"));
        let told = body.rfind("windows_changed(").unwrap_or_else(|| panic!("{rel} {func}: calls windows_changed( (契約1 の 7)"));
        assert!(told > written, "{rel} {func}: windows_changed( comes after the root is written ({after})");
    }

    let lib = code_of("src/lib.rs");
    let destroyed = blocks_after(&lib, "WindowEvent::Destroyed");
    assert!(
        destroyed.iter().any(|block| {
            let gone = block.find("unregister_window(");
            let told = block.rfind("windows_changed(");
            matches!((gone, told), (Some(g), Some(t)) if t > g)
        }),
        "lib.rs: a closed window is unregistered, then windows_changed( sends the list again"
    );
}

/// 7. 一覧に窓の組を付ける配線: `snapshot` は `all_machines_of(` の後に `attach_windows(`。窓の組は手元の `.git`(`read_git_entry`)と、ssh の
///    `SshRootCache`(`.resolve(`)から決める。
#[test]
fn ac124_3_the_snapshot_carries_the_window_groups() {
    let state = must_exist("src/agents/state.rs");
    let snapshot = fn_body(&state, "snapshot");
    let machines = snapshot.find("all_machines_of(").expect("snapshot groups the machines");
    let windows = snapshot.find("attach_windows(").expect("snapshot attaches the window groups (契約1 の 1)");
    assert!(windows > machines, "the windows join the machines after they are grouped");

    let pure = must_exist(PURE_FILE);
    let wiring: Vec<(String, String)> = ["agents", "commands"]
        .iter()
        .flat_map(|dir| sources_under(dir))
        .chain([("lib.rs".to_string(), code_of("src/lib.rs"))])
        .collect();
    let groups_callers: Vec<&(String, String)> = wiring.iter().filter(|(_, code)| calls(code, "window_groups")).collect();
    assert!(!groups_callers.is_empty(), "some wiring calls window_groups(");
    for (rel, code) in &groups_callers {
        assert!(code.contains("read_git_entry"), "{rel}: a local window's root is read from the real .git (read_git_entry)");
    }
    assert!(
        wiring.iter().any(|(_, code)| code.contains("SshRootCache") && code.contains(".resolve(")),
        "an ssh window's root is read once per root through SshRootCache::resolve"
    );
    assert!(pure.contains("pub struct SshRootCache"));
}

// ---------------------------------------------------------------------------
// AC-124-7 — 触らないもの
// ---------------------------------------------------------------------------

/// 8. 要件94 AC-94-12 の禁止の文字列が、足したコード(`agent_windows.rs`・`commands/agent_windows.rs`)に無い。文言は英語。
///    `agent_windows.rs` はプロセスを起こさず・ネットワークに出ず・ファイルの一覧を読まず・ファイルを丸ごと読まず・書かない(ssh も同じ)。
#[test]
fn ac124_7_the_new_code_keeps_the_rules_of_ac94_12() {
    const FORBIDDEN: &[&str] = &[
        ".claude",
        ".codex",
        ".credentials",
        "oauth",
        "api.anthropic.com",
        "SecItemCopyMatching",
        "find-generic-password",
        "Security.framework",
        "keychain",
        "Keychain",
    ];
    for rel in [PURE_FILE, COMMANDS_FILE] {
        let code = must_exist(rel);
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (要件94 契約12)");
        }
        for needle in ["Command::new(", "std::process", "reqwest", "TcpStream", "http://", "https://", "write_text(", "read_dir("] {
            assert!(!code.contains(needle), "{rel}: no process, no network, no write, no listing: {needle:?}");
        }
        for literal in string_literals(&code) {
            assert!(!literal.chars().any(is_cjk), "{rel}: string literal contains CJK: {literal:?}");
        }
    }
    let pure = must_exist(PURE_FILE);
    for needle in ["read_to_string(", "fs::read(", "read_bytes(", "read_text(", ".list(", ".watch("] {
        assert!(!pure.contains(needle), "{PURE_FILE}: a .git is looked at by stat and its first bytes only: {needle:?}");
    }
    assert!(pure.contains("GIT_FILE_MAX_BYTES") && pure.contains("read_range("), "{PURE_FILE}: a .git file is read up to GIT_FILE_MAX_BYTES");
    assert!(pure.contains("MAX_ROOT_DEPTH") || pure.contains("resolve_root("), "{PURE_FILE}: the walk has the depth limit of 要件94 契約16");
}

/// 9. 契約4 の 3: 各窓の Agents のパネル(要件102)のコードは、窓の組を見ない(行の組み立ては今のまま。値は acceptance_req124.rs の 14)。
#[test]
fn ac124_7_the_agents_panel_code_does_not_look_at_the_windows() {
    let mut panel = sources_under("agent_panel");
    panel.push(("commands/agent_panel.rs".to_string(), code_of("src/commands/agent_panel.rs")));
    assert!(panel.len() > 1, "the panel's sources are read");
    for (rel, code) in &panel {
        for needle in ["window_roots", "attach_windows", "window_groups", "has_window", "WindowsOnly", "agent_windows"] {
            assert!(!code.contains(needle), "{rel}: the Agents panel is not changed by 要件124: {needle:?}");
        }
    }
}

/// 10. 契約4 の 2: 依存の集合が変わらない(要件124 の周回の開始時点=2026-12-21 の集合)。
#[test]
fn ac124_7_the_dependency_sets_do_not_change() {
    fn section_keys(header: &str) -> BTreeSet<String> {
        let marker = format!("\n{header}\n");
        let start = CARGO_TOML.find(&marker).unwrap_or_else(|| panic!("Cargo.toml must have section {header}")) + marker.len();
        let body = &CARGO_TOML[start..];
        body.lines()
            .take_while(|l| !l.starts_with('['))
            .filter_map(|l| {
                let l = l.trim_start();
                if l.starts_with('#') {
                    return None;
                }
                let (key, _) = l.split_once('=')?;
                let key = key.trim().trim_matches('"');
                (!key.is_empty() && !key.contains(' ')).then(|| key.to_string())
            })
            .collect()
    }
    let set = |items: &[&str]| -> BTreeSet<String> { items.iter().map(|s| s.to_string()).collect() };
    assert_eq!(
        section_keys("[dependencies]"),
        set(&[
            "async-trait", "bytes", "chrono", "clap", "dirs", "hidapi", "http", "libc", "mime_guess", "notify", "percent-encoding", "portable-pty",
            "regex", "reqwest", "russh", "russh-sftp", "security-framework", "serde", "serde_json", "sha2", "similar", "strsim", "tauri",
            "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-webdriver", "tauri-plugin-window-state", "thiserror", "tokio", "toml",
            "tracing", "tracing-subscriber", "ulid",
        ])
    );
    assert_eq!(section_keys("[target.'cfg(target_os = \"macos\")'.dependencies]"), set(&["objc2", "objc2-app-kit", "objc2-foundation"]));
    assert_eq!(section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    assert_eq!(section_keys("[build-dependencies]"), set(&["tauri-build", "chrono"]));

    let json: serde_json::Value = serde_json::from_str(PACKAGE_JSON).expect("package.json is JSON");
    let keys = |section: &str| -> BTreeSet<String> { json[section].as_object().unwrap_or_else(|| panic!("{section}")).keys().cloned().collect() };
    assert_eq!(
        keys("dependencies"),
        set(&[
            "@codemirror/commands", "@codemirror/language", "@codemirror/language-data", "@codemirror/state", "@codemirror/view", "@lezer/highlight",
            "@shikijs/rehype", "@tauri-apps/api", "@tauri-apps/plugin-dialog", "@tauri-apps/plugin-opener", "@xterm/addon-fit", "@xterm/addon-search",
            "@xterm/addon-unicode11", "@xterm/addon-webgl", "@xterm/xterm", "mdast-util-to-markdown", "mdast-util-to-string", "mermaid",
            "prosemirror-commands", "prosemirror-dropcursor", "prosemirror-gapcursor", "prosemirror-history", "prosemirror-inputrules",
            "prosemirror-keymap", "prosemirror-model", "prosemirror-schema-list", "prosemirror-state", "prosemirror-tables", "prosemirror-transform",
            "prosemirror-view", "rehype-parse", "rehype-raw", "rehype-sanitize", "rehype-stringify", "remark-gfm", "remark-parse", "remark-rehype",
            "three", "unified", "unist-util-visit",
        ])
    );
    assert_eq!(
        keys("devDependencies"),
        set(&[
            "@sveltejs/adapter-static", "@sveltejs/kit", "@sveltejs/vite-plugin-svelte", "@tauri-apps/cli", "@testing-library/svelte",
            "@testing-library/user-event", "@types/hast", "@types/mdast", "@types/node", "@types/three", "@wdio/cli", "@wdio/globals",
            "@wdio/local-runner", "@wdio/mocha-framework", "@wdio/spec-reporter", "expect-webdriverio", "happy-dom", "jsdom", "shiki", "svelte",
            "svelte-check", "tsx", "typescript", "vite", "vitest", "webdriverio",
        ])
    );
}
