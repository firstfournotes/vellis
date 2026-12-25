//! 要件104 ステージ1 周回1 の受け入れテスト(Rust の側)— Usage の窓を開く command(AC-104-10 の Rust の側)と、gate・安全・不変
//! (AC-104-8 の改め=追補a の A8・契約5・6)。docs/requirements/req-104.md。
//! `/cost` と棒の元は `acceptance_req104.rs`、記録の読み・集計・価格表は `acceptance_req104_usage.rs`。
//!
//! ## 作りの形(テストが求める名前と形。test-writer 2026-12-13。loop-item の決めたこと 1 に従う)
//!
//! ```text
//! src-tauri/src/agents/mod.rs(既存に足す)
//!   pub mod cost; pub mod pricing; pub mod usage_log; pub mod usage_report; pub mod usage_window;
//!   pub const USAGE_WINDOW_LABEL: &str = "usage";
//!   pub const USAGE_WINDOW_ROUTE: &str = "usage";     // src/routes/usage/+page.svelte(周回2)
//!   pub const USAGE_WINDOW_TITLE: &str = "Usage";
//!   pub fn is_usage_window(label: &str) -> bool        // 完全一致
//! src-tauri/src/agents/usage_window.rs(新しいファイル)
//!   pub fn show_usage_window(app: &AppHandle) -> tauri::Result<()>
//!     // あれば unminimize → show → set_focus、無ければ WebviewWindowBuilder::new(app, USAGE_WINDOW_LABEL, WebviewUrl::App(USAGE_WINDOW_ROUTE.into()))
//! src-tauri/src/commands/usage.rs(新しいファイル。commands/mod.rs に `pub mod usage;`)
//!   #[tauri::command] pub fn agents_open_usage(window: Window, app: AppHandle) -> Result<(), String>   // Agents の窓からだけ
//!   #[tauri::command] pub async fn usage_limits(trigger: Option<CostTrigger>, window: Window, app: AppHandle, …) -> Result<UsageLimits, String>
//!     // Agents の窓と Usage の窓から。trigger があり呼んだ窓が出ていれば CostState::begin → 呼ぶなら run_cost_json(COST_COMMAND_TIMEOUT・ホーム)
//!     // → check_cost_json → finish を待ってから limits_snapshot を返す。trigger が null なら今の控えを返すだけ
//!   #[tauri::command] pub async fn usage_report(period: UsagePeriod, provider: ProviderFilter, environment: EnvironmentFilter, window: Window, …)
//!     -> Result<UsageReport, String>                                                                      // Usage の窓からだけ
//! src-tauri/src/commands/gate.rs
//!   AGENTS_WINDOW_COMMANDS の末尾に "agents_open_usage", "usage_limits"(この順)
//!   pub const USAGE_WINDOW_COMMANDS: &[&str] = &["usage_limits", "usage_report", "get_theme"];
//!   app_command_allowed: is_usage_window(label) なら USAGE_WINDOW_COMMANDS だけ
//! src-tauri/src/lib.rs
//!   両方の generate_handler! に commands::usage::agents_open_usage・commands::usage::usage_limits・commands::usage::usage_report を 1 回ずつ、
//!   commands::agent_root::agent_root_pending の直後にこの順(webdriver 版の最後は __test_list_windows のまま)。100 / 99
//! src-tauri/src/menu.rs
//!   close_target: 前面の窓が Usage の窓なら、Close Tab でも Close Window でも Window(label)(タブが無い窓。Agents の窓と同じ扱い)
//! ```
//!
//! TS(周回2)からの呼び方: `invoke('agents_open_usage')`・`invoke('usage_limits', { trigger: 'agents_shown' | 'limits_shown' | 'refresh' | null })`・
//! `invoke('usage_report', { period: '24h' | '7d' | '30d' | '90d', provider: 'all' | 'claude' | 'codex', environment: 'all' | 'local' })`。
//!
//! ## 赤の源
//! `vellis_lib::agents::{USAGE_WINDOW_LABEL, …, is_usage_window}`・`commands::gate::USAGE_WINDOW_COMMANDS` が無いので、このバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - 新しい command は `agent_root_pending` の直後(要件94・102・103 の Agents まわりの command の並びの続き)。既定の一覧の最後が
//!   `agent_root_pending` だという固定(acceptance_req103b.rs・acceptance_req107.rs)は、「その直後に要件104 の 3 つが続いて一覧が終わる」へ改めた
//! - `AGENTS_WINDOW_COMMANDS` は末尾に足す(要件94 段階2・要件103 と同じ足し方)。要件103 の「末尾の 2 つ」の固定は「agents_set_remote_hosts の直後の 2 つ」へ改めた
//! - Usage の窓は詳しい集計(`usage_report`)と棒(`usage_limits`)と `get_theme` だけ。Agents の窓には `usage_report` を開かない(詳しい画面は Usage の窓)
//! - Usage の窓の閉じ方(壊すか隠すか)は固定しない。Command + W が文書の窓のタブ閉じに行かないこと(close_target)だけ見る
//! - `~/.claude` の走査は「`.claude` の道(`".claude"`・`/.claude`・`.claude/`)を書くのは agents/usage_log.rs だけ」と「新しいファイルに書く API が無い」で見る。
//!   既存の git_root.rs のような `concat!` での組み立ても新しいファイルでは禁じる

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

use vellis_lib::agents::{
    is_agents_window, is_usage_window, AGENTS_WINDOW_LABEL, USAGE_WINDOW_LABEL, USAGE_WINDOW_ROUTE, USAGE_WINDOW_TITLE,
};
use vellis_lib::commands::gate::{
    app_command_allowed, gated, AGENTS_WINDOW_COMMANDS, COMMAND_NOT_ALLOWED_PREFIX, USAGE_WINDOW_COMMANDS,
};
use vellis_lib::menu::{close_target, CloseTarget};
use vellis_lib::print::is_print_window;
use vellis_lib::terminal::terminal_allowed;

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req94_window.rs と同じ流儀)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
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

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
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
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_at(code: &str, name: &str) -> usize {
    [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

fn fn_params(code: &str, name: &str) -> String {
    let at = fn_at(code, name);
    let open = code[at..].find('(').unwrap() + at;
    code[open + 1..matching_close(code, open)].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let at = fn_at(code, name);
    let params_open = code[at..].find('(').unwrap() + at;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `#[tauri::command]` の直後の `fn <name>(…)` であること。
fn assert_is_command(code: &str, name: &str) {
    let at = fn_at(code, name);
    let attr = code[..at].rfind("#[tauri::command]").unwrap_or_else(|| panic!("{name} must follow #[tauri::command]"));
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
}

fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut paths: Vec<_> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();
        for path in paths {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_default())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = code.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' && (i == 0 || bytes[i - 1] != b'\\') && !(i > 0 && bytes[i - 1] == b'\'') {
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

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
}

/// `generate_handler![ … ]` の 2 つの一覧(名前だけ・`path::name` は name)。
fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    code.match_indices("generate_handler![")
        .map(|(at, needle)| {
            let start = at + needle.len();
            let end = code[start..].find(']').expect("handler list must close") + start;
            code[start..end]
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.rsplit("::").next().unwrap().to_string())
                .collect()
        })
        .collect()
}

/// 本要件で足す Rust のファイル。
const NEW_FILES: [&str; 6] = [
    "src/agents/cost.rs",
    "src/agents/pricing.rs",
    "src/agents/usage_log.rs",
    "src/agents/usage_report.rs",
    "src/agents/usage_window.rs",
    "src/commands/usage.rs",
];

const NEW_COMMANDS: [&str; 3] = ["agents_open_usage", "usage_limits", "usage_report"];

#[tauri::command]
fn usage_report() -> &'static str {
    "report"
}

#[tauri::command]
fn usage_limits() -> &'static str {
    "limits"
}

#[tauri::command]
fn open_document() -> &'static str {
    "opened"
}

#[tauri::command]
fn agents_snapshot() -> &'static str {
    "snapshot"
}

fn invoke_request(cmd: &str) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "http://tauri.localhost".parse().unwrap(),
        body: InvokeBody::default(),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    }
}

// ---------------------------------------------------------------------------
// AC-104-10 — Usage の窓(Rust の側)
// ---------------------------------------------------------------------------

/// 1. 窓の名前と道: label・route は `usage`・title は `Usage`。判定は完全一致。文書の窓・Agents の窓・印刷窓ではない。
#[test]
fn ac104_10_the_usage_window_label_route_and_title() {
    assert_eq!(USAGE_WINDOW_LABEL, "usage");
    assert_eq!(USAGE_WINDOW_ROUTE, "usage");
    assert_eq!(USAGE_WINDOW_TITLE, "Usage");
    assert!(is_usage_window("usage"));
    for other in ["", "usage-1", "Usage", "agents", "main", "vellis-1", "usage "] {
        assert!(!is_usage_window(other), "{other:?}");
    }
    assert!(!is_agents_window(USAGE_WINDOW_LABEL));
    assert!(!is_usage_window(AGENTS_WINDOW_LABEL));
    assert!(!terminal_allowed(USAGE_WINDOW_LABEL), "the Usage window has no terminals");
    assert!(!is_print_window(USAGE_WINDOW_LABEL));
}

/// 2. Command + W(Close Tab)が前面の Usage の窓に来たら、タブでなく窓に効く(Agents の窓と同じ。文書の窓のタブ閉じの合図を送らない)。
#[test]
fn ac104_10_close_tab_on_the_usage_window_acts_on_the_window() {
    for close_window in [false, true] {
        assert_eq!(
            close_target(&[("main", false), (USAGE_WINDOW_LABEL, true)], close_window),
            CloseTarget::Window(USAGE_WINDOW_LABEL.to_string()),
            "close_window = {close_window}"
        );
    }
    assert_eq!(close_target(&[("main", true), (USAGE_WINDOW_LABEL, false)], false), CloseTarget::Tab("main".to_string()), "a document window as before");
}

/// 3. `show_usage_window`: あれば前に出す(unminimize → show → set_focus)・無ければ作る。引いてから作る=アプリ全体で 1 つ。
#[test]
fn ac104_10_show_usage_window_brings_back_the_one_window_or_creates_it() {
    let code = code_of("src/agents/usage_window.rs");
    assert!(!code.trim().is_empty(), "src-tauri/src/agents/usage_window.rs must exist");
    assert!(squash(&code).contains("pubfnshow_usage_window(app:&AppHandle)->tauri::Result<()>"), "the signature");
    let body = fn_body(&code, "show_usage_window");
    let lookup = ["get_window(USAGE_WINDOW_LABEL)", "get_webview_window(USAGE_WINDOW_LABEL)"]
        .iter()
        .filter_map(|n| squash(&body).find(&squash(n)))
        .min()
        .expect("the window is looked up by its label first");
    let build = squash(&body).find("WebviewWindowBuilder::new(app,USAGE_WINDOW_LABEL,WebviewUrl::App(USAGE_WINDOW_ROUTE.into()))").expect("…and created with the label and the route");
    assert!(lookup < build, "looked up before it is created (never two Usage windows)");
    for needle in [".unminimize()", ".show()", ".set_focus()", ".title(USAGE_WINDOW_TITLE)"] {
        assert!(body.contains(needle), "{needle} in show_usage_window: {body}");
    }
    let creators: Vec<String> = all_rust_sources()
        .into_iter()
        .filter(|(_, c)| squash(c).contains("WebviewWindowBuilder::new(app,USAGE_WINDOW_LABEL") || squash(c).contains("USAGE_WINDOW_LABEL,WebviewUrl"))
        .map(|(rel, _)| rel)
        .collect();
    assert_eq!(creators, ["agents/usage_window.rs"], "the Usage window is created in one place only");
    let mod_rs = code_of("src/agents/mod.rs");
    for m in ["pub mod cost;", "pub mod pricing;", "pub mod usage_log;", "pub mod usage_report;", "pub mod usage_window;"] {
        assert!(mod_rs.contains(m), "agents/mod.rs declares `{m}`");
    }
}

/// 4. `agents_open_usage`: Agents の窓からだけ(本体でも呼び出し元を確かめる)。Usage の窓を出す。Web から引数を受けない。
#[test]
fn ac104_10_agents_open_usage_opens_the_usage_window_from_the_agents_window_only() {
    let code = code_of("src/commands/usage.rs");
    assert!(!code.trim().is_empty(), "src-tauri/src/commands/usage.rs must exist");
    assert!(code_of("src/commands/mod.rs").contains("pub mod usage;"), "commands/mod.rs declares `pub mod usage;`");
    assert_is_command(&code, "agents_open_usage");
    let params = squash(&fn_params(&code, "agents_open_usage"));
    let without_runtime: Vec<&str> = params
        .split(',')
        .filter(|p| !p.is_empty())
        .filter(|p| !(p.contains("Window") || p.contains("AppHandle") || p.contains("State<")))
        .collect();
    assert!(without_runtime.is_empty(), "nothing comes from the Web: {params}");
    let body = fn_body(&code, "agents_open_usage");
    let check = body.find("is_agents_window(").expect("the caller is checked in the body too");
    let show = body.find("show_usage_window(").expect("the Usage window is shown");
    assert!(check < show, "checked before anything is shown: {body}");
}

// ---------------------------------------------------------------------------
// AC-104-8 — gate(Agents の窓と Usage の窓に通す command)
// ---------------------------------------------------------------------------

/// 5. 純関数: Agents の窓は今までの 9 つ + `agents_open_usage`・`usage_limits`(要件110 の `agents_end_session` も入って 12)。Usage の窓は使用量の 2 つと `get_theme` だけ。文書の窓は全部。
#[test]
fn ac104_8_the_gate_lists_of_the_two_windows() {
    assert_eq!(
        AGENTS_WINDOW_COMMANDS,
        &[
            "agents_snapshot",
            "agents_focus_session",
            "agents_set_always_on_top",
            "agents_mark_read",
            "get_theme",
            "agents_ssh_hosts",
            "agents_set_remote_hosts",
            // 要件110 の main への取り込み(2026-12-15・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): Agents の窓の End Session…
            "agents_end_session",
            "agents_open_root",
            "agents_root_windows",
            // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command を agents_root_windows の直後に足す。
            "agents_show_root_window",
            // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command を agents_show_root_window の直後に足す。
            "agents_new_window",
            "agents_open_usage",
            "usage_limits",
            // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1・2): Agents の窓の行の Rename Session… は tmux のパネルと同じ tmux_rename_session を呼ぶので、末尾に 1 つ足す(ほかの tmux の command は足さない)。
            "tmux_rename_session",
        ]
    );
    assert_eq!(USAGE_WINDOW_COMMANDS, &["usage_limits", "usage_report", "get_theme"]);
    for cmd in USAGE_WINDOW_COMMANDS {
        assert!(app_command_allowed(USAGE_WINDOW_LABEL, cmd), "{cmd} from the Usage window");
    }
    for cmd in [
        "open_document", "save_document", "set_root", "new_window", "init_window", "list_dir", "terminal_spawn", "terminal_write",
        "print_html", "agents_snapshot", "agents_open_usage", "agents_focus_session", "agents_set_remote_hosts", "agents_open_root",
        "agents_show_window", "agents_report_records", "web_tab_create", "tmux_list", "branches_install", "get_build_info", "",
    ] {
        assert!(!app_command_allowed(USAGE_WINDOW_LABEL, cmd), "{cmd:?} must not be callable from the Usage window");
    }
    assert!(app_command_allowed(AGENTS_WINDOW_LABEL, "agents_open_usage"));
    assert!(app_command_allowed(AGENTS_WINDOW_LABEL, "usage_limits"));
    assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, "usage_report"), "the detailed report belongs to the Usage window");
    for label in ["main", "vellis-1", "vellis-42"] {
        for cmd in ["open_document", "terminal_spawn", "agents_show_window", "get_theme"] {
            assert!(app_command_allowed(label, cmd), "{label}: {cmd} as before");
        }
    }
    let gate = squash(&fn_body(&code_of("src/commands/gate.rs"), "app_command_allowed"));
    assert!(gate.contains("is_usage_window(label)") && gate.contains("USAGE_WINDOW_COMMANDS.contains("), "decided by the label: {gate}");
}

/// 6. mock で実際に: ラベル `usage` の webview からは `usage_report`・`usage_limits` が通り、文書の窓と Agents の窓の command は拒まれる。
#[test]
fn ac104_8_the_gate_refuses_document_commands_from_the_usage_window() {
    let app = mock_builder()
        .invoke_handler(gated(tauri::generate_handler![usage_report, usage_limits, open_document, agents_snapshot]))
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let usage = WebviewWindowBuilder::new(&app, USAGE_WINDOW_LABEL, WebviewUrl::default()).build().expect("usage webview");
    let main = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default()).build().expect("main webview");
    let call = |w: &tauri::WebviewWindow<tauri::test::MockRuntime>, cmd: &str| get_ipc_response(w, invoke_request(cmd)).map(|b| b.deserialize::<String>().unwrap());
    assert_eq!(call(&usage, "usage_report"), Ok("report".to_string()));
    assert_eq!(call(&usage, "usage_limits"), Ok("limits".to_string()));
    for refused in ["open_document", "agents_snapshot"] {
        let error = get_ipc_response(&usage, invoke_request(refused)).expect_err("refused from the Usage window");
        let text = error.as_str().unwrap_or_default().to_string();
        assert!(text.starts_with(COMMAND_NOT_ALLOWED_PREFIX) && text.contains(refused), "{error}");
    }
    assert_eq!(call(&main, "open_document"), Ok("opened".to_string()), "a document window calls everything as before");
}

/// 7. 登録: 両方の `generate_handler!` に 3 つを 1 回ずつ、`agent_root_pending` の直後にこの順。webdriver 版の最後は `__test_list_windows`。100 / 99。
#[test]
fn ac104_8_the_new_commands_are_registered_once_in_both_handler_lists() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2);
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in NEW_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once: {list:?}");
        }
        let anchor = list.iter().position(|n| n == "agent_root_pending").expect("agent_root_pending");
        assert_eq!(list.get(anchor + 1..anchor + 4), Some(&NEW_COMMANDS.map(String::from)[..]), "{which}: the three follow agent_root_pending in this order");
    }
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    // 要件110 の main への取り込み(2026-12-15・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): 既定の一覧は 3 つのあとに
    // 要件110 の agents_end_session で終わる。100 / 99 → 101 / 100(3 つが agent_root_pending の直後にこの順なのは変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): agents_end_session の直後に agents_show_root_window を 1 つ足して
    // 102 / 101(既定の一覧は agents_end_session、agents_show_root_window の順で終わる)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    let end = lists[1].iter().position(|n| n == "agents_end_session").expect("agents_end_session");
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): agents_show_root_window の後に agents_new_window が続く。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    assert_eq!(&lists[1][end..], &["agents_end_session", "agents_show_root_window", "agents_new_window"].map(String::from), "the default list ends with 要件110's command, then 要件124's, then 要件125's");
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "three commands are added (要件104), then one (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    for cmd in NEW_COMMANDS {
        assert_eq!(squash(&lib).matches(&format!("commands::usage::{cmd}")).count(), 2, "{cmd} is registered by its module path in both lists");
    }
}

/// 8. command の形: `usage_limits` は Agents の窓と Usage の窓から・呼んだ窓が出ているかを見る・CostState で重ねない・固定の上限。
///    `usage_report` は Usage の窓からだけ・記録を読んで集計する。どちらも Web からパスや引数の文字列を受けない。
#[test]
fn ac104_8_the_usage_commands_take_only_their_agreed_arguments() {
    let code = code_of("src/commands/usage.rs");
    assert_is_command(&code, "usage_limits");
    assert_is_command(&code, "usage_report");

    let limits = squash(&fn_params(&code, "usage_limits"));
    assert!(limits.contains("trigger:Option<CostTrigger>"), "{limits}");
    let body = fn_body(&code, "usage_limits");
    for needle in ["is_agents_window(", "is_usage_window(", "is_visible(", ".begin(", "run_cost_json(", "COST_COMMAND_TIMEOUT", "check_cost_json(", ".finish(", "limits_snapshot("] {
        assert!(body.contains(needle), "usage_limits: {needle} — {body}");
    }

    // 要件104 ステージ2 で改めた(2026-12-14・追補a の A7=仕様の変更に合わせる変更): 引数に `remote`(cached / fetch / refresh)を足し、
    // 合算はリモートのマシンを含む `aggregate_with_remotes(`(ステージ1 の `aggregate` は残る)。前の期待=3 つの引数・`aggregate(`。
    let report = squash(&fn_params(&code, "usage_report"));
    for needle in ["period:UsagePeriod", "provider:ProviderFilter", "environment:EnvironmentFilter", "remote:Option<RemoteMode>"] {
        assert!(report.contains(needle), "usage_report takes {needle}: {report}");
    }
    let body = fn_body(&code, "usage_report");
    for needle in ["is_usage_window(", ".scan(", "aggregate_with_remotes(", "period_start_ms("] {
        assert!(body.contains(needle), "usage_report: {needle} — {body}");
    }

    for name in NEW_COMMANDS {
        let params = squash(&fn_params(&code, name));
        for p in params.split(',').filter(|p| !p.is_empty()) {
            let ty = p.split_once(':').map(|(_, t)| t).unwrap_or(p);
            assert!(!(ty == "String" || ty == "PathBuf" || ty.contains("Vec<String>") || ty == "Option<String>"), "{name}: no free text or path from the Web: {p}");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-104-8 — 安全(A8: `~/.claude` で読むのは projects/**/*.jsonl の数字だけ・書くコードは無い)
// ---------------------------------------------------------------------------

/// 9. 新しいファイルがあり、資格情報・設定・ネットワーク・キーチェーンに触れる文字列が無い。子プロセスを起こさない(`claude` は claude_cli.rs だけ)。
#[test]
fn ac104_8_the_new_code_touches_no_credentials_settings_or_network() {
    const FORBIDDEN: &[&str] = &[
        ".credentials",
        "credentials",
        "settings.json",
        "auth.json",
        "config.toml",
        "oauth",
        "api.anthropic.com",
        "SecItemCopyMatching",
        "find-generic-password",
        "Security.framework",
        "keychain",
        "Keychain",
        "reqwest",
        "TcpStream",
        "TcpListener",
        "UdpSocket",
        "http://",
        "https://",
        "Command::new(",
        "std::process",
        "concat!(",
    ];
    for rel in NEW_FILES {
        let code = code_of(rel);
        assert!(!code.trim().is_empty(), "src-tauri/{rel} must exist");
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?}");
        }
        for literal in string_literals(&code) {
            assert!(!literal.chars().any(is_cjk), "{rel}: English strings only (要件35): {literal:?}");
        }
    }
}

/// 10. 書くコードが無い: 新しいファイルにファイル・フォルダを書く・消す・名前を変える API が無い。
#[test]
fn ac104_8_the_new_code_writes_nothing() {
    for rel in NEW_FILES {
        let code = code_of(rel);
        for needle in [
            "fs::write(",
            "File::create(",
            "OpenOptions",
            "create_dir",
            "remove_file(",
            "remove_dir",
            "fs::rename(",
            "fs::copy(",
            "set_permissions(",
            "write_all(",
            "set_modified(",
            "set_len(",
        ] {
            assert!(!code.contains(needle), "{rel}: writes nothing: {needle:?}");
        }
    }
}

/// 11. `.claude` と `.codex` の道を書くのは agents/usage_log.rs と agents/usage_remote.rs だけ。usage_log.rs で使う道は `.claude`+`projects` と
///     `.codex`+`sessions` と `.jsonl` だけ。usage_remote.rs(リモートで動かす決まった形のコマンド)は `.claude/projects` と `.codex/sessions` だけ。
///     要件104 ステージ2 で改めた(2026-12-14・追補a の A7=仕様の変更に合わせる変更)。前の期待=usage_log.rs だけ。
#[test]
fn ac104_8_only_usage_log_names_the_claude_and_codex_folders() {
    const MAY_NAME: [&str; 2] = ["agents/usage_log.rs", "agents/usage_remote.rs"];
    // 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・起案時判断 (a)): サブエージェントの meta.json を読む
    // agents/subagents.rs も `~/.claude` を名指してよい(`~/.codex` は名指さない。中身の固定は acceptance_req122.rs)。前の期待= ~/.claude も
    // usage_log.rs・usage_remote.rs だけ。
    // 要件122 ステージ2 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約10・AC-122-11): ssh のリモートで同じ meta.json を
    // 読む決まった形のコマンドを持つ agents/subagents_remote.rs も `~/.claude` だけを名指してよい(`.claude/projects` だけ・`~/.codex` は不可。
    // 中身の固定は acceptance_req122_stage2.rs)。前の期待= subagents.rs だけ。
    const MAY_NAME_CLAUDE_ONLY: [&str; 2] = ["agents/subagents.rs", "agents/subagents_remote.rs"];
    let sources = all_rust_sources();
    for (rel, code) in &sources {
        let names_claude = code.contains("\".claude\"") || code.contains("/.claude") || code.contains(".claude/");
        let names_codex = code.contains("\".codex\"") || code.contains("/.codex") || code.contains(".codex/");
        if !MAY_NAME.contains(&rel.as_str()) {
            if !MAY_NAME_CLAUDE_ONLY.contains(&rel.as_str()) {
                assert!(!names_claude, "{rel}: only agents/usage_log.rs, agents/usage_remote.rs, agents/subagents.rs and agents/subagents_remote.rs name ~/.claude (A7・A8・要件122)");
            }
            assert!(!names_codex, "{rel}: only agents/usage_log.rs and agents/usage_remote.rs name ~/.codex (A7・A8)");
        }
    }
    if let Some((_, remote)) = sources.iter().find(|(rel, _)| rel == "agents/usage_remote.rs") {
        for (dot, folder) in [(".claude", ".claude/projects"), (".codex", ".codex/sessions")] {
            assert_eq!(remote.matches(dot).count(), remote.matches(folder).count(), "agents/usage_remote.rs: {dot} only as {folder}");
        }
        for other in ["settings", "credentials", "todos", "history", "statsig", "shell-snapshots", "plugins", "auth.json", "config.toml"] {
            assert!(!remote.contains(&format!(".claude/{other}")) && !remote.contains(&format!(".codex/{other}")), "agents/usage_remote.rs: {other}");
        }
    }
    let log = code_of("src/agents/usage_log.rs");
    let literals = string_literals(&log);
    for literal in &literals {
        if literal.contains(".claude") {
            assert!([".claude", ".claude/projects"].contains(&literal.as_str()), "agents/usage_log.rs: only the projects folder of ~/.claude: {literal:?}");
        }
        if literal.contains(".codex") {
            assert!([".codex", ".codex/sessions"].contains(&literal.as_str()), "agents/usage_log.rs: only the sessions folder of ~/.codex: {literal:?}");
        }
        for other in ["settings", "credentials", "todos", "history", "statsig", "shell-snapshots", "plugins", "auth", "config"] {
            assert!(!literal.contains(other), "agents/usage_log.rs names no other part of ~/.claude or ~/.codex: {literal:?}");
        }
    }
    for needle in ["projects", "sessions", "jsonl"] {
        assert!(literals.iter().any(|l| l.contains(needle)), "agents/usage_log.rs reads {needle}");
    }
    assert!(log.contains("\".claude\"") || log.contains("\".claude/projects\""), "the Claude Code records are under ~/.claude/projects");
    assert!(log.contains("\".codex\"") || log.contains("\".codex/sessions\""), "the Codex records are under ~/.codex/sessions");
    assert!(!log.contains("home_dir("), "the home is passed in (tests use a folder of their own)");
}

/// 12. 記録は数字の欄だけを取り出す形で読む: 会話の中身の欄の名前を書かない・JSON の木を丸ごと持たない・中身を出力しない。
#[test]
fn ac104_8_usage_log_reads_only_the_number_fields() {
    let log = code_of("src/agents/usage_log.rs");
    for needle in [
        "serde_json::Value",
        "Value::",
        "\"content\"",
        "\"text\"",
        "\"cwd\"",
        "\"gitBranch\"",
        "\"instructions\"",
        "\"input\"",
        "\"arguments\"",
        "println!",
        "eprintln!",
        "dbg!",
        "print!",
    ] {
        assert!(!log.contains(needle), "agents/usage_log.rs: {needle:?} — only the numbers, never the conversation");
    }
    let structs = squash(&log);
    for field in ["content:", "text:", "cwd:", "git_branch:", "instructions:"] {
        assert!(!structs.contains(&format!("pub{field}")) && !structs.contains(&format!("{{{field}")), "no struct keeps {field}");
    }
}

/// 13. 要件94 の安全の走査の対象(`agents/**`・`commands/agents.rs`・`commands/gate.rs`)に入る新しいファイルも、英語の文言だけ・ネットワークに出ない。
#[test]
fn ac104_8_the_agents_rules_still_hold_for_the_new_agents_files() {
    for rel in ["src/agents/cost.rs", "src/agents/pricing.rs", "src/agents/usage_log.rs", "src/agents/usage_report.rs", "src/agents/usage_window.rs"] {
        let code = code_of(rel);
        for needle in ["reqwest", "TcpStream", "http://", "https://"] {
            assert!(!code.contains(needle), "{rel}: {needle:?}");
        }
    }
    let cli = code_of("src/agents/claude_cli.rs");
    assert!(!cli.contains("home_dir("), "claude_cli.rs never looks into the home folder (the caller passes the folder to run in)");
    assert!(!cli.contains("--all"));
}

// ---------------------------------------------------------------------------
// AC-104-8 / 契約6 — 不変(capability・CSP・依存)
// ---------------------------------------------------------------------------

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// 14. capability のファイルは今のまま(2 つ・中身も同じ)。Usage の窓はどの capability にも入らない。CSP と窓の一覧も今のまま。
#[test]
fn ac104_8_capabilities_and_csp_are_unchanged() {
    let caps: BTreeSet<String> = std::fs::read_dir(manifest_dir().join("capabilities"))
        .expect("capabilities/")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(caps, set(&["agents.json", "default.json"]), "no new capability file");
    let agents: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/agents.json")).unwrap();
    // 要件110 の main への取り込み(2026-12-15・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・「テストの変更」3): Agents の窓の
    // End Session… のシートのため、agents.json は dialog の allow-message だけを足した形(要件104 はこのファイルを変えない)。
    assert_eq!(
        agents,
        serde_json::json!({
            "$schema": "../gen/schemas/desktop-schema.json",
            "identifier": "agents",
            "description": "Capability for the Agents window ('agents', requirements.md #94): events, the window's own core APIs, and the message sheet of End Session… (requirements.md #110) only. The app's own commands are narrowed by commands::gate.",
            "windows": ["agents"],
            "permissions": ["core:default", "dialog:allow-message"]
        })
    );
    let default: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/default.json")).unwrap();
    assert_eq!(
        default,
        serde_json::json!({
            "$schema": "../gen/schemas/desktop-schema.json",
            "identifier": "default",
            "description": "Capability for every Vellis window — the startup window ('main') and every window opened at runtime ('vellis-<n>', minted by WindowManager::next_label).",
            "windows": ["main", "vellis-*"],
            "permissions": [
                "core:default",
                { "identifier": "opener:allow-open-url", "allow": [ { "url": "https://*" }, { "url": "http://*" }, { "url": "mailto:*" }, { "url": "tel:*" } ] },
                "opener:allow-reveal-item-in-dir",
                { "identifier": "opener:allow-open-path", "allow": [ { "path": "**", "app": true } ] },
                "dialog:default",
                "window-state:default",
                "core:window:allow-destroy",
                "core:window:allow-start-dragging"
            ]
        })
    );
    let conf: serde_json::Value = serde_json::from_str(&read_source_or_empty("tauri.conf.json")).unwrap();
    assert_eq!(
        conf["app"]["security"],
        serde_json::json!({
            "csp": "default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'"
        })
    );
    let windows = conf["app"]["windows"].as_array().unwrap();
    assert_eq!(windows.len(), 1, "the Usage window is created at run time, not in tauri.conf.json");
}

/// 15. 依存は増えない: Cargo.toml の 4 つの節・Cargo.lock のパッケージ・package.json の集合が今のまま。
#[test]
fn ac104_8_dependencies_are_unchanged() {
    let cargo = read_source_or_empty("Cargo.toml");
    let section_keys = |header: &str| -> BTreeSet<String> {
        let marker = format!("\n{header}\n");
        let start = cargo.find(&marker).unwrap_or_else(|| panic!("Cargo.toml must have {header}")) + marker.len();
        cargo[start..]
            .lines()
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
    };
    assert_eq!(
        section_keys("[dependencies]"),
        set(&[
            "async-trait", "bytes", "chrono", "clap", "dirs", "hidapi", "http", "libc", "mime_guess", "notify", "percent-encoding",
            "portable-pty", "regex", "reqwest", "russh", "russh-sftp", "security-framework", "serde", "serde_json", "sha2", "similar",
            "strsim", "tauri", "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-webdriver", "tauri-plugin-window-state",
            "thiserror", "tokio", "toml", "tracing", "tracing-subscriber", "ulid",
        ])
    );
    assert_eq!(section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    assert_eq!(section_keys("[build-dependencies]"), set(&["tauri-build", "chrono"]));
    let lock = read_source_or_empty("Cargo.lock");
    let names: BTreeSet<&str> = lock.lines().filter_map(|l| l.strip_prefix("name = ")).map(|n| n.trim_matches('"')).collect();
    assert_eq!(names.len(), 615, "Cargo.lock has the same packages");
    let pkg: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(manifest_dir().join("../package.json")).unwrap()).unwrap();
    let keys = |field: &str| -> usize { pkg[field].as_object().expect(field).len() };
    assert_eq!((keys("dependencies"), keys("devDependencies")), (40, 26), "package.json has the same dependencies (the sets are fixed by acceptance_req102.rs)");
}
