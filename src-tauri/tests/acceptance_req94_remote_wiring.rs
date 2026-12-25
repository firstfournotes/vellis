//! 要件94 段階2(ssh のリモートのマシン)の受け入れテスト — command 2 つと権限・配線・安全(契約1・12・13・15。AC-94-20・AC-94-21 の Rust 側)。
//! docs/requirements/req-94.md 契約15・「段階2 の追加の承認」。公開の形は docs/requirements/req-94-interfaces.md §7.0・§7.4・§7.5・§7.8(implementer はこれに従う)。
//!
//! 判定するもの:
//! - AC-94-20: 足した command `agents_ssh_hosts`・`agents_set_remote_hosts` は `agents` の窓から呼べる(`AGENTS_WINDOW_COMMANDS`・`app_command_allowed`・mock の gate で実際に通る)。
//!   両方の `generate_handler!` に 1 回ずつ、`agents_terminal_shown` の直後にこの順(58 / 57 → 60 / 59)。command の形(ssh の config と選んだ一覧を返す・検査して保存して調べ始める)。
//!   ポーラーの起動(`start_remote_pollers`)と settings.json の変化の反映(`announce_changed` → `remote_hosts_changed`)の配線。capability と tauri.conf.json は変えない
//! - AC-94-21: 段階2 で足した / 触ったコード(`agents/remote.rs`・`fs/ssh_config.rs`・`settings.rs`・`fs/ssh.rs`・`commands/agents.rs`)に AC-94-12 の禁止の文字列が無い。
//!   `remote.rs` は子プロセスを起こさず(`ssh` のコマンドを使わない)・ファイルを読まず・ネットワークに直接出ない(russh の exec だけ)。パスワードやパスフレーズを尋ねない。
//!   依存の集合は変わらない(新しい ssh / glob のクレートが無い・package.json の数が同じ。集合そのものは acceptance_req94_safety.rs の AC-94-13 が固定)
//!
//! ## 赤の源
//! `vellis_lib::agents::remote` が無いのでコンパイルで赤(`use` が解決しない)。`AGENTS_WINDOW_COMMANDS` に 2 つが無いので純関数の判定も赤。
//!
//! ## 判断の記録(test-writer 2026-12-07)
//! - 権限の mock は段階1 の `ac94_2_the_gate_rejects_…` と同じ手本で、こちらは「許す側」を見る: command の名前を `AGENTS_WINDOW_COMMANDS` に載せた probe を `agents` の webview から呼んで通る
//!   (本物の command は Tauri の State が要るので mock では呼べない。名前の判定が gate の仕事なので名前で見る)
//! - 依存の集合の完全な固定は段階1 の AC-94-13 に任せ、ここでは「ssh / glob のクレートを足していない」と package.json の数だけ見る(同じ表を 2 か所に持たない)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

use vellis_lib::agents::remote::{normalize_remote_hosts, SshHostList};
use vellis_lib::agents::AGENTS_WINDOW_LABEL;
use vellis_lib::commands::gate::{app_command_allowed, gated, AGENTS_WINDOW_COMMANDS, COMMAND_NOT_ALLOWED_PREFIX};

const CARGO_TOML: &str = include_str!("../Cargo.toml");
const PACKAGE_JSON: &str = include_str!("../../package.json");

const NEW_COMMANDS: [&str; 2] = ["agents_ssh_hosts", "agents_set_remote_hosts"];
const STAGE1_COMMANDS: [&str; 7] = [
    "agents_snapshot",
    "agents_focus_session",
    "agents_set_always_on_top",
    "agents_mark_read",
    "agents_show_window",
    "agents_report_records",
    "agents_terminal_shown",
];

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
        .map(|line| match line.find("//") {
            Some(i) if i == 0 || !line[..i].ends_with(':') => &line[..i],
            _ => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
}

fn lib_rs_code() -> String {
    code_of("src/lib.rs")
}

/// `generate_handler![ … ]` の 2 つの一覧(`::` の最後の名前だけ)。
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

/// `fn name` の本体(最初の `{` から釣り合う `}` まで)。無ければ空。
fn fn_body(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let Some(start) = code.find(&needle) else { return String::new() };
    let Some(open) = code[start..].find('{').map(|i| i + start) else { return String::new() };
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return code[open..=open + i].to_string();
                }
            }
            _ => {}
        }
    }
    String::new()
}

/// `fn name` の宣言(属性の行から本体の `{` まで)。
fn fn_decl(code: &str, name: &str) -> String {
    let needle = format!("fn {name}(");
    let Some(start) = code.find(&needle) else { return String::new() };
    let decl_start = code[..start].rfind("#[tauri::command]").unwrap_or(start);
    let open = code[start..].find('{').map(|i| i + start).unwrap_or(code.len());
    code[decl_start..open].to_string()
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

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
}

fn cargo_section_body(header: &str) -> &'static str {
    let marker = format!("\n{header}\n");
    let start = CARGO_TOML.find(&marker).unwrap_or_else(|| panic!("Cargo.toml must have section {header}")) + marker.len();
    let body = &CARGO_TOML[start..];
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
    &body[..end]
}

fn cargo_section_keys(header: &str) -> BTreeSet<String> {
    cargo_section_body(header)
        .lines()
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

// ---------------------------------------------------------------------------
// AC-94-20 — command 2 つと権限(契約1・契約15 (s1))
// ---------------------------------------------------------------------------

/// 1. 純関数: `AGENTS_WINDOW_COMMANDS` は段階1 の 5 つ + 段階2 の 2 つ(末尾にこの順)。`agents` から新しい 2 つが通り、ターミナルと文書の command は通らない。文書の窓は全部通る。
#[test]
fn ac94_20_the_two_commands_pass_the_gate_from_the_agents_window() {
    // 要件103 で改めた(2026-12-10 由谷承認 3): 行から root の窓を開く command 2 つ(agents_open_root / agents_root_windows)を末尾に足す(要件103 契約4 の 3)。段階2 の 2 つの位置(5 つの直後にこの順)は変えない。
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
            // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): 行を終わらせる command(Agents の窓の右クリックの End Session…)を agents_set_remote_hosts の直後に足す。
            "agents_end_session",
            "agents_open_root",
            "agents_root_windows",
            // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command を agents_root_windows の直後に足す。
            "agents_show_root_window",
            // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command を agents_show_root_window の直後に足す。
            "agents_new_window",
            // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): 帯の棒から Usage の窓を開く command と、棒の元を返す command を末尾に足す。
            "agents_open_usage",
            "usage_limits",
            // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1・2): Agents の窓の行の Rename Session… は tmux のパネルと同じ tmux_rename_session を呼ぶので、末尾に 1 つ足す(ほかの tmux の command は足さない)。
            "tmux_rename_session",
        ],
        "段階2 で更新(2026-12-07 由谷承認): the two remote-host commands join the Agents window's own"
    );
    for cmd in NEW_COMMANDS {
        assert!(app_command_allowed("agents", cmd), "{cmd} is callable from the Agents window (s1)");
        for label in ["main", "vellis-1", "vellis-42"] {
            assert!(app_command_allowed(label, cmd), "{label}: {cmd} is allowed like every app command");
        }
    }
    for cmd in [
        "terminal_spawn", "terminal_write", "terminal_kill", "open_document", "save_document", "set_root", "new_window", "list_dir", "search_in_folder",
        "agents_report_records", "agents_terminal_shown", "agents_show_window", "get_build_info", "init_window", "agents_ssh_host", "agents_set_remote_host", "",
    ] {
        assert!(!app_command_allowed("agents", cmd), "{cmd} must not be callable from the Agents window");
    }
}

#[tauri::command]
fn agents_ssh_hosts() -> &'static str {
    "hosts"
}

#[tauri::command]
fn agents_set_remote_hosts(hosts: Vec<String>) -> Vec<String> {
    hosts
}

#[tauri::command]
fn probe_not_allowed() -> &'static str {
    "never"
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

/// 2. mock で実際に: `gated` に包んだ handler は、ラベル `agents` の webview から `agents_ssh_hosts` / `agents_set_remote_hosts`(同じ名前の probe)を通し、載っていない名前は拒否する。
#[test]
fn ac94_20_the_gate_lets_the_two_names_through_from_the_agents_window() {
    let app = mock_builder()
        .invoke_handler(gated(tauri::generate_handler![agents_ssh_hosts, agents_set_remote_hosts, probe_not_allowed]))
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let agents = WebviewWindowBuilder::new(&app, AGENTS_WINDOW_LABEL, WebviewUrl::default()).build().expect("agents webview");

    let hosts = get_ipc_response(&agents, invoke_request("agents_ssh_hosts", serde_json::json!({})));
    assert_eq!(hosts.map(|b| b.deserialize::<String>().unwrap()), Ok("hosts".to_string()), "agents_ssh_hosts passes the gate from `agents`");

    let set = get_ipc_response(&agents, invoke_request("agents_set_remote_hosts", serde_json::json!({ "hosts": ["mac-mini", "nas"] })));
    assert_eq!(set.map(|b| b.deserialize::<Vec<String>>().unwrap()), Ok(vec!["mac-mini".to_string(), "nas".to_string()]), "agents_set_remote_hosts passes too, with its `hosts` argument");

    let refused = get_ipc_response(&agents, invoke_request("probe_not_allowed", serde_json::json!({})));
    let error = refused.expect_err("a name outside AGENTS_WINDOW_COMMANDS is still refused");
    assert!(error.as_str().unwrap_or_default().starts_with(COMMAND_NOT_ALLOWED_PREFIX), "{error}");
}

/// 3. 両方の `generate_handler!` に 1 回ずつ、`agents_terminal_shown` の直後にこの順。段階1 の 7 つは `branches_startup` の直後(main の取り込み 2026-12-07 で `terminal_kill` の直後から移した)。本数は 86 / 85。
#[test]
fn ac94_20_the_two_commands_are_registered_after_agents_terminal_shown_in_both_lists() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in NEW_COMMANDS.iter().chain(STAGE1_COMMANDS.iter()) {
            assert_eq!(list.iter().filter(|n| n == cmd).count(), 1, "{which}: {cmd} registered once: {list:?}");
        }
        let shown = list.iter().position(|n| n == "agents_terminal_shown").expect("agents_terminal_shown");
        assert_eq!(&list[shown + 1..shown + 3], &NEW_COMMANDS.map(String::from), "{which}: the two follow agents_terminal_shown in this order");
        let anchor = list.iter().position(|n| n == "branches_startup").expect("branches_startup");
        assert_eq!(&list[anchor + 1..anchor + 8], &STAGE1_COMMANDS.map(String::from), "{which}: 段階1's seven follow branches_startup");
    }
    // 段階2 で更新(2026-12-07 由谷承認): 58 / 57 + 2 → 60 / 59.
    // main の取り込み(2026-12-07・由谷「最新のmainを取り込んでください」「末尾に並べる」): main の 77 / 76 の末尾(branches_startup の直後)に 9 つ → 86 / 85。
    // 要件76 ステージ2 の main への取り込み(2026-12-10・由谷 OK のあと): tmux_pane_path を 9 つの後(一覧の末尾)に足して 87 / 86。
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
    assert_eq!(lists[0].len(), 115, "webdriver list: 77 (main: 要件92・76・93・95・96・#908) + 7 (要件94 段階1) + 2 remote-host commands + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list: 76 (main: 要件92・76・93・95・96・#908) + 7 (要件94 段階1) + 2 remote-host commands + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
}

/// 4. command の形(走査): `agents_ssh_hosts` は `SshHostList` を返し、ssh の config の名前と設定の一覧を読む。`agents_set_remote_hosts(hosts: Vec<String>, …)` は検査 → 保存 → 調べ始める。
#[test]
fn ac94_20_command_signatures_and_what_they_do() {
    let commands = code_of("src/commands/agents.rs");
    let decl = fn_decl(&commands, "agents_ssh_hosts");
    assert!(decl.contains("#[tauri::command]"), "agents_ssh_hosts is a tauri command: {decl}");
    assert!(decl.contains("pub fn agents_ssh_hosts("), "{decl}");
    assert!(decl.contains("SshHostList"), "returns SshHostList: {decl}");
    let body = fn_body(&commands, "agents_ssh_hosts");
    assert!(body.contains("read_ssh_config_host_names("), "lists the Host names of ~/.ssh/config: {body}");
    assert!(body.contains("read_remote_hosts("), "…and the chosen ones from settings.json: {body}");

    let decl = fn_decl(&commands, "agents_set_remote_hosts");
    assert!(decl.contains("#[tauri::command]"), "{decl}");
    assert!(decl.contains("pub fn agents_set_remote_hosts("), "{decl}");
    assert!(decl.contains("hosts: Vec<String>"), "takes the chosen list: {decl}");
    assert!(decl.contains("Result<Vec<String>, String>"), "answers the saved list or an English error: {decl}");
    let body = fn_body(&commands, "agents_set_remote_hosts");
    assert!(body.contains("normalize_remote_hosts("), "契約12: the IPC value is checked first: {body}");
    assert!(body.contains("set_remote_hosts("), "then written to settings.json (preserve_order): {body}");
    assert!(body.contains("remote_hosts_changed("), "then the pollers follow the new list at once (s1): {body}");
    let normalize = body.find("normalize_remote_hosts(").unwrap();
    let write = body.find("set_remote_hosts(").unwrap();
    assert!(normalize < write, "checked before written");

    // The check itself refuses what must never reach settings.json.
    assert!(normalize_remote_hosts(&["ok-host".into(), "bad host".into()]).is_err());
    let list = SshHostList { config_hosts: vec![], selected: vec![], warnings: vec![] };
    assert_eq!(serde_json::to_value(&list).unwrap()["selected"], serde_json::json!([]));
}

/// 5. 配線: `agents/mod.rs` に `pub mod remote;`・`fs/mod.rs` に `pub mod ssh_config;`・lib.rs がポーラーを起こす・`settings::announce_changed` が一覧の変化を知らせる(要件84 の監視と Vellis の中の保存の両方が通る 1 か所)。
#[test]
fn ac94_20_pollers_start_and_settings_changes_are_reflected() {
    assert!(code_of("src/agents/mod.rs").contains("pub mod remote;"), "agents/mod.rs declares `pub mod remote;`");
    assert!(code_of("src/fs/mod.rs").contains("pub mod ssh_config;"), "fs/mod.rs declares `pub mod ssh_config;`");
    assert!(!read_source_or_empty("src/agents/remote.rs").is_empty(), "src-tauri/src/agents/remote.rs exists");
    assert!(!read_source_or_empty("src/fs/ssh_config.rs").is_empty(), "src-tauri/src/fs/ssh_config.rs exists");

    let lib = lib_rs_code();
    assert!(lib.contains("start_remote_pollers("), "lib.rs starts the remote pollers");
    let settings = code_of("src/settings.rs");
    let announce = fn_body(&settings, "announce_changed");
    assert!(!announce.is_empty(), "settings::announce_changed is still there");
    assert!(announce.contains("remote_hosts_changed("), "a changed settings.json (saved inside Vellis or seen by the 要件84 watcher) reloads the remote hosts: {announce}");
    assert!(settings.contains("pub const REMOTE_HOSTS_KEY"), "settings.rs owns the key");
    assert!(settings.contains("pub fn replace_remote_hosts(") && settings.contains("pub fn set_remote_hosts("), "settings.rs writes the key (preserve_order lives here)");
}

/// 6. capability と tauri.conf.json は変えない(段階1 のまま): `agents.json` は `agents` だけ・opener / dialog / fs / shell は無い。`default.json` の windows も、`app.windows` の数も同じ。
#[test]
fn ac94_20_capabilities_and_tauri_conf_are_unchanged() {
    let cap: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/agents.json")).expect("agents.json is JSON");
    assert_eq!(cap["windows"], serde_json::json!(["agents"]));
    let permissions: Vec<String> = cap["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .map(|p| p.as_str().map(str::to_string).or_else(|| p["identifier"].as_str().map(str::to_string)).unwrap_or_default())
        .collect();
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約2: Agents の窓の End Session… の確かめのシート
    // = `message`): `dialog:` のうち `dialog:allow-message` だけを許す(前は `dialog:` を 1 つも許さなかった)。opener: / fs: / shell: は今までどおり禁じる。
    let dialog: Vec<&String> = permissions.iter().filter(|p| p.starts_with("dialog:")).collect();
    assert!(dialog.iter().all(|p| p.as_str() == "dialog:allow-message"), "only the message sheet of the dialog plugin for the Agents window: {permissions:?}");
    for forbidden_prefix in ["opener:", "fs:", "shell:"] {
        assert!(!permissions.iter().any(|p| p.starts_with(forbidden_prefix)), "no {forbidden_prefix} for the Agents window: {permissions:?}");
    }
    let default: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/default.json")).unwrap();
    assert_eq!(default["windows"], serde_json::json!(["main", "vellis-*"]));
    let conf: serde_json::Value = serde_json::from_str(&read_source_or_empty("tauri.conf.json")).unwrap();
    assert_eq!(conf["app"]["windows"].as_array().unwrap().len(), 1, "the Agents window is still created at run time");
}

// ---------------------------------------------------------------------------
// AC-94-21 — 安全と依存(契約12・13・15)
// ---------------------------------------------------------------------------

/// 段階2 で足した / 触った Rust のファイル(相対パスとコメントを剥がした中身)。
fn stage2_sources() -> Vec<(&'static str, String)> {
    ["agents/remote.rs", "fs/ssh_config.rs", "settings.rs", "fs/ssh.rs", "commands/agents.rs", "agents/table.rs", "agents/poll.rs", "agents/mod.rs"]
        .into_iter()
        .map(|rel| (rel, code_of(&format!("src/{rel}"))))
        .collect()
}

/// 7. 禁止の文字列(AC-94-12 の表)が無い。`remote.rs` は子プロセスを起こさず・ファイルを読まず・ネットワークに直接出ない。`ssh_config.rs` も子プロセスを起こさない。
#[test]
fn ac94_21_no_forbidden_strings_in_the_stage2_code() {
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
    let sources = stage2_sources();
    for (rel, src) in &sources {
        assert!(!src.is_empty(), "src-tauri/src/{rel} must exist");
        for needle in FORBIDDEN {
            assert!(!src.contains(needle), "{rel}: must not contain {needle:?} (契約12)");
        }
    }
    let remote = &sources.iter().find(|(rel, _)| *rel == "agents/remote.rs").unwrap().1;
    for needle in ["Command::new(", "read_to_string(", "fs::read(", "TcpStream", "TcpListener", "reqwest", "http://", "https://", "home_dir("] {
        assert!(!remote.contains(needle), "agents/remote.rs: {needle:?} — the remote is reached only through fs::ssh (s2) and reads nothing itself");
    }
    assert!(!remote.contains("--all"), "sessions of other users are not asked for on a remote either (契約2)");
    let ssh_config = &sources.iter().find(|(rel, _)| *rel == "fs/ssh_config.rs").unwrap().1;
    assert!(!ssh_config.contains("Command::new("), "fs/ssh_config.rs reads the file; it never runs ssh");
    assert!(!ssh_config.contains("known_hosts") && !ssh_config.contains("id_rsa") && !ssh_config.contains("id_ed25519"), "only Host names are read, never keys");
    let ssh = &sources.iter().find(|(rel, _)| *rel == "fs/ssh.rs").unwrap().1;
    for needle in ["password", "passphrase", "Password", "Passphrase"] {
        let asks = ssh.contains(&format!("{needle}_prompt")) || ssh.contains(&format!("ask_{needle}")) || ssh.contains(&format!("read_{needle}"));
        assert!(!asks, "fs/ssh.rs never asks for a {needle} (契約15: no prompt; a missing key is an authentication failure)");
    }
}

/// 8. 文言は英語(要件35): 段階2 のファイルの文字列に CJK が無い。
#[test]
fn ac94_21_stage2_strings_are_english() {
    for (rel, src) in stage2_sources() {
        for literal in string_literals(&src) {
            assert!(!literal.chars().any(is_cjk), "{rel}: string literal contains CJK: {literal:?}");
        }
    }
}

/// 9. 依存を足していない: ssh / glob / 時刻のクレートが無い(exec は russh・Include の `*` は手書き)。russh は `provider-ssh` の optional のまま。package.json の数は同じ。
#[test]
fn ac94_21_dependencies_are_unchanged() {
    let deps = cargo_section_keys("[dependencies]");
    for forbidden in ["ssh2", "openssh", "async-ssh2-tokio", "glob", "globset", "wax", "shell-words", "shlex", "sysinfo", "procfs"] {
        assert!(!deps.contains(forbidden), "no new crate for 段階2: {forbidden}");
    }
    assert!(deps.contains("russh"), "the exec channel rides on the russh already there");
    let russh = cargo_section_body("[dependencies]").lines().find(|l| l.trim_start().starts_with("russh ")).expect("russh line");
    assert!(russh.contains("optional = true"), "russh stays optional under provider-ssh: {russh}");
    assert!(cargo_section_body("[features]").contains("provider-ssh"), "the feature is still there");
    assert_eq!(cargo_section_keys("[dev-dependencies]"), ["tempfile", "tauri", "muda"].into_iter().map(String::from).collect::<BTreeSet<_>>());

    let json: serde_json::Value = serde_json::from_str(PACKAGE_JSON).expect("package.json is JSON");
    assert_eq!(json["dependencies"].as_object().map(|o| o.len()), Some(40), "package.json dependencies: as at the start of 段階2");
    assert_eq!(json["devDependencies"].as_object().map(|o| o.len()), Some(26), "package.json devDependencies: as at the start of 段階2");

    let _ = Path::new("");
}
