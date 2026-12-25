//! 要件95(tmux のパネル)契約14 の受け入れテスト — セッションの名前を変える(docs/requirements/req-95.md AC-95-15・Issue #934)。
//!
//! 純関数・ソース走査・実際の tmux の 3 つをこのファイルに置く(段階1 の acceptance_req95.rs / acceptance_req95b.rs は変えない)。
//! 実際の tmux はすべて**試験用のソケット**(`tmux -L req95c-<pid>-<名前> -f /dev/null`)で動かし、終わりに `kill-server` する。
//! 由谷の既定の tmux サーバー(`-L` なし)と `~/.tmux.conf` には触れない。
//!
//! ## implementer への契約
//! `docs/requirements/req-95-interfaces.md`「契約14 セッションの名前を変える」(test-writer 決定 2026-12-06)。
//!
//! ## 判断の記録(test-writer 2026-12-06)
//! - 名前の決まり(整える・空・重なり・同じ・一覧に無い)は `TmuxClient::rename_session_by_name(現在, 希望)` に集める。command は
//!   caller の確認・remote の拒否・イベントの送出だけ。こうすると契約の分岐が全部、Tauri の窓なしに実際の tmux で確かめられる
//! - 「整えた後の名前が今の名前と同じなら tmux に何も送らない」は、**一覧の問い合わせもしない**(tmux のプロセスを 1 つも起こさない)
//!   と読む。サーバーの無いソケットで同じ名前を頼んで `Ok(名前)` が返ることで「何も送らなかった」を機械で確かめる(先に一覧を
//!   引く作りなら `Err(no longer exists)` になって区別が付く)
//! - ID だけを受ける低い口 `rename_session(id, name)` と、名前で受ける高い口 `rename_session_by_name` の 2 段にする(`kill_session` /
//!   `end_session` と同じ対)。引数の配列の純関数は `rename_session_args(id, name)`
//! - 開いているタブの合わせ方: Rust が成功のときだけ全窓へ `tmux_session_renamed`(`{ from, to }`)を emit し、**変えた窓も含めて**
//!   ページがそのイベントで `renameTmuxTabs` を当てる(1 本の経路。パネルからページへの別の口を作らない)
//! - command の返りは変えた後の名前(`String`)。ページは入力欄を閉じるだけで、タブの付け替えはイベントで受ける

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};
use vellis_lib::tmux::{
    attach_args, is_tmux_session_id, rename_session_args, session_exists_message, session_gone_message, TmuxClient,
    TmuxLaunch, TmuxSessionRenamed, TMUX_EMPTY_NAME_MESSAGE, TMUX_FALLBACK_PATHS, TMUX_SESSION_RENAMED_EVENT,
};

const WAIT: Duration = Duration::from_secs(10);

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    manifest_dir().parent().expect("src-tauri has a parent").to_path_buf()
}

fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn read_repo_or_empty(rel: &str) -> String {
    std::fs::read_to_string(repo_root().join(rel)).unwrap_or_default()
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
    strip_line_comments(&read_source_or_empty("src/lib.rs"))
}

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
}

fn matching_close(code: &str, open: usize) -> usize {
    let bytes = code.as_bytes();
    let (o, c) = match bytes[open] {
        b'(' => (b'(', b')'),
        b'[' => (b'[', b']'),
        b'{' => (b'{', b'}'),
        other => panic!("not a bracket: {}", other as char),
    };
    let mut depth = 0usize;
    let mut i = open;
    while i < bytes.len() {
        if bytes[i] == o {
            depth += 1;
        } else if bytes[i] == c {
            depth -= 1;
            if depth == 0 {
                return i;
            }
        }
        i += 1;
    }
    panic!("unbalanced bracket at {open}");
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

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/tmux.rs must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let start = code.find(&paren).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open..=close].to_string()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------------------
// helpers(実際の tmux)— acceptance_req95b.rs と同じ作法
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(由谷の既定のサーバー・既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
}

impl TestServer {
    fn new(name: &str) -> Self {
        let socket = format!("req95c-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        assert_eq!(client.socket(), Some(socket.as_str()));
        Self { client, socket }
    }

    fn create(&self, name: &str, root: &Path) -> String {
        let id = self.client.create_session(name, root, TmuxLaunch::Shell).expect("new-session");
        assert!(is_tmux_session_id(&id), "{id}");
        id
    }

    fn name_of(&self, id: &str) -> String {
        self.client.display(id, "#{session_name}").expect("display-message").trim().to_string()
    }

    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = self.client.list_sessions().unwrap().into_iter().map(|s| s.name).collect();
        names.sort();
        names
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req95c-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let sock = base.join(format!("tmux-{uid}")).join(&self.socket);
        let _ = std::fs::remove_file(&sock);
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

fn temp_dir(name: &str) -> tempfile::TempDir {
    tempfile::Builder::new().prefix(name).tempdir().expect("tempdir")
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

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }
    fn wait_exit(&self, timeout: Duration) -> Option<i32> {
        self.exit.recv_timeout(timeout).ok()
    }
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    let base = std::env::vars().filter(|(k, _)| k != "PS1").chain(std::iter::once(("PS1".to_string(), "$ ".to_string())));
    terminal_env(base, &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

/// 試験用のサーバーに attach するクライアントを要件76 の PTY で起動する(契約6 の 3 の形)。
fn attach(mgr: &TerminalManager, server: &TestServer, cwd: &Path, session_id: &str) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            "main",
            SpawnSpec {
                program: PathBuf::from("/bin/sh"),
                args: attach_args(&tmux_path(), Some(server.socket.as_str()), session_id, false),
                cwd: cwd.to_path_buf(),
                env: sh_env(cwd),
                cols: 100,
                rows: 30,
            },
            Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn /bin/sh on a PTY");
    (id, Capture { out, exit: rx })
}

fn attached_count(server: &TestServer, id: &str) -> u32 {
    server.client.display(id, "#{session_attached}").unwrap_or_default().trim().parse().unwrap_or(0)
}

// ---------------------------------------------------------------------------
// AC-95-15 純関数(契約14 の 4・契約11 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac95_15_rename_session_args_target_the_id_and_carry_the_new_name_as_one_word() {
    assert_eq!(rename_session_args("$4", "work"), s(&["rename-session", "-t", "$4", "work"]));
    // 名前は 1 つの引数のまま(空白や記号を含んでも割らない・クォートしない=シェルを通さない)
    assert_eq!(rename_session_args("$12", "my work; echo x"), s(&["rename-session", "-t", "$12", "my work; echo x"]));
    assert_eq!(rename_session_args("$0", "日本語"), s(&["rename-session", "-t", "$0", "日本語"]));
}

#[test]
fn ac95_15_renamed_event_name_and_payload_are_fixed_on_both_sides() {
    assert_eq!(TMUX_SESSION_RENAMED_EVENT, "tmux_session_renamed");
    let ts = read_repo_or_empty("src/lib/tmux-panel.ts");
    assert!(!ts.is_empty(), "src/lib/tmux-panel.ts exists");
    assert_eq!(ts_string_const(&ts, "TMUX_SESSION_RENAMED_EVENT"), TMUX_SESSION_RENAMED_EVENT, "the TS side spells the event the same");
    let json = serde_json::to_value(TmuxSessionRenamed { from: "coo".to_string(), to: "coo-2".to_string() }).unwrap();
    assert_eq!(json, serde_json::json!({ "from": "coo", "to": "coo-2" }), "the payload the pages read");
}

// ---------------------------------------------------------------------------
// AC-95-15 command の形と登録(契約11 の 1・契約14 の 4・5)
// ---------------------------------------------------------------------------

const COMMAND: &str = "tmux_rename_session";

#[test]
fn ac95_15_the_command_is_registered_once_in_both_handler_lists_right_after_tmux_reveal() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered exactly once: {list:?}");
        let reveal = list.iter().position(|n| n == "tmux_reveal").expect("tmux_reveal is registered");
        assert_eq!(list.get(reveal + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows tmux_reveal");
    }
    // 段階1 の 6 個(71 / 70)に 1 つ足して 72 / 71(#934・2026-12-06)。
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
    assert_eq!(lists[0].len(), 115, "webdriver list: 71 + {COMMAND} + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[0]);
    assert_eq!(lists[1].len(), 114, "default list: 70 + {COMMAND} + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[1]);
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
}

#[test]
fn ac95_15_the_command_takes_only_the_two_names_checks_the_caller_and_tells_every_window() {
    let code = commands_tmux_code();
    assert!(!code.is_empty(), "src/commands/tmux.rs exists");
    let params = command_params(&code, COMMAND);
    assert!(params.contains("window: Window") || params.contains("window:Window"), "{COMMAND} takes the calling Window: {params}");
    assert!(params.contains("session: String"), "the current name: {params}");
    assert!(params.contains("name: String"), "the new name: {params}");
    let names: Vec<String> = params
        .split(',')
        .filter_map(|p| p.split(':').next())
        .map(|n| n.trim().trim_start_matches("mut ").to_string())
        .filter(|n| !n.is_empty())
        .collect();
    // 契約11 の 1・契約14 の 4: Web から渡すのは今の名前と新しい名前だけ。ID・tmux の引数・パスは受けない
    for forbidden in ["command", "program", "args", "argv", "path", "keys", "cmd", "shell", "env", "text", "id", "session_id", "target", "owner", "label"] {
        assert!(!names.iter().any(|n| n == forbidden), "{COMMAND} must not take `{forbidden}` from the page: {names:?}");
    }
    let body = fn_body(&code, COMMAND);
    let first = body.trim_start_matches('{').trim_start();
    // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1・2): Agents の窓からも呼べるように、
    // 呼び出し元の確かめを `caller(&window)`(文書の窓だけ)から `rename_caller(&window)`(文書の窓と Agents の窓)にする。最初に確かめることは変えない
    // (中身の固定は acceptance_req116a.rs の `ac116_1_the_agents_window_may_rename_a_tmux_session_and_nothing_more_of_tmux`)。
    assert!(first.starts_with("let label = rename_caller(&window)?"), "{COMMAND} checks the caller first: {first:.80}");
    assert!(body.contains("rename_session_by_name("), "the name rules live in TmuxClient::rename_session_by_name (契約14 の 3・4)");
    assert!(body.contains("TMUX_SESSION_RENAMED_EVENT"), "every window is told through the fixed event (契約14 の 5)");
    assert!(body.contains("TmuxSessionRenamed"), "… with the fixed payload");
    assert!(body.contains(".emit(") && !body.contains("emit_to("), "a broadcast to every window (the renaming one included), not emit_to");
    assert!(!body.contains("spawn(") && !body.contains("attach_args("), "renaming never attaches (the PTY stays)");
    assert!(!body.contains("kill_session") && !body.contains("end_session("), "renaming never ends a session");
    assert!(!code.contains("process::Command"), "commands/tmux.rs runs tmux only through TmuxClient / TerminalManager");
}

// ---------------------------------------------------------------------------
// AC-95-15 実際の tmux(契約14 の 3・4・契約6 の 5・契約11 の 5)
// ---------------------------------------------------------------------------

#[test]
fn ac95_15_rename_by_name_changes_exactly_that_session_and_returns_the_new_name() {
    let server = TestServer::new("rename");
    let root = temp_dir("req95c-root");
    let coo = server.create("coo", root.path());
    let coo_colon = server.create("coo:2", root.path());
    let vellis = server.create("vellis", root.path());
    assert_eq!(server.client.rename_session_by_name("coo", "coo-renamed").expect("rename-session"), "coo-renamed");
    assert_eq!(server.name_of(&coo), "coo-renamed", "the session named exactly `coo` was renamed");
    assert_eq!(server.name_of(&coo_colon), "coo:2", "`coo:2` is another session, not window 2 of coo");
    assert_eq!(server.name_of(&vellis), "vellis");
    assert_eq!(server.names(), s(&["coo-renamed", "coo:2", "vellis"]));
    // ID は変わらない(タブの attach はそのまま使える)
    assert_eq!(server.client.session_id_by_name("coo-renamed").unwrap().as_deref(), Some(coo.as_str()));
    assert_eq!(server.client.session_id_by_name("coo").unwrap(), None, "the old name is free");
    // 紛らわしい名前も完全一致で引く: `coo:2` を変える
    assert_eq!(server.client.rename_session_by_name("coo:2", "second").unwrap(), "second");
    assert_eq!(server.name_of(&coo_colon), "second");
    assert_eq!(server.name_of(&coo), "coo-renamed", "untouched");
}

#[test]
fn ac95_15_rename_by_name_sanitizes_like_a_new_session_and_returns_the_cleaned_name() {
    let server = TestServer::new("sanitize");
    let root = temp_dir("req95c-root");
    let id = server.create("vellis", root.path());
    assert_eq!(server.client.rename_session_by_name("vellis", "  my.work:x\t").unwrap(), "my-work-x");
    assert_eq!(server.name_of(&id), "my-work-x", "tmux holds the cleaned name");
    assert_eq!(server.client.rename_session_by_name("my-work-x", "-日本語-").unwrap(), "日本語");
    assert_eq!(server.name_of(&id), "日本語");
}

#[test]
fn ac95_15_rename_to_an_empty_name_changes_nothing_and_answers_the_fixed_line() {
    let server = TestServer::new("empty");
    let root = temp_dir("req95c-root");
    let id = server.create("vellis", root.path());
    for raw in ["", "   ", "...", ":.:", "\u{7}\u{1b}"] {
        assert_eq!(server.client.rename_session_by_name("vellis", raw), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()), "{raw:?}");
        assert_eq!(server.name_of(&id), "vellis", "unchanged after {raw:?}");
    }
    assert_eq!(TMUX_EMPTY_NAME_MESSAGE, "Enter a session name.");
}

#[test]
fn ac95_15_rename_to_a_name_another_session_holds_changes_nothing_and_names_the_cleaned_name() {
    let server = TestServer::new("exists");
    let root = temp_dir("req95c-root");
    let a = server.create("a", root.path());
    let a2 = server.create("a-2", root.path());
    let _vellis = server.create("vellis", root.path());
    assert_eq!(server.client.rename_session_by_name("a", "vellis"), Err(session_exists_message("vellis")));
    assert_eq!(server.client.rename_session_by_name("a", "vellis"), Err("A session named vellis already exists.".to_string()));
    // 重なりは整えた後の名前で見る(`a.2` → `a-2` が既にある)
    assert_eq!(server.client.rename_session_by_name("a", "a.2"), Err(session_exists_message("a-2")));
    assert_eq!(server.client.rename_session_by_name("a", " a-2 "), Err(session_exists_message("a-2")));
    assert_eq!(server.name_of(&a), "a", "unchanged");
    assert_eq!(server.name_of(&a2), "a-2", "unchanged");
    assert_eq!(server.names(), s(&["a", "a-2", "vellis"]));
}

#[test]
fn ac95_15_rename_to_the_same_name_sends_nothing_to_tmux_and_answers_the_name() {
    // サーバーの無いソケット: tmux に何か送れば失敗する(一覧を引いても「無い」になる)。Ok が返る=何も送っていない。
    let server = TestServer::new("same");
    assert_eq!(server.client.rename_session_by_name("ghost", "ghost"), Ok("ghost".to_string()));
    assert_eq!(server.client.rename_session_by_name("my-work", "  my work  "), Ok("my-work".to_string()), "same after cleaning: nothing sent");
    assert_eq!(server.client.rename_session_by_name("coo:2", "coo-2"), Err(session_gone_message("coo:2")), "`coo:2` cleans to `coo-2`, which is a different name: looked up, not listed");
    assert_eq!(server.client.list_sessions().unwrap(), vec![], "no server was started by the no-op");
    // 動いているサーバーでも同じ: 名前は変わらず Ok
    let root = temp_dir("req95c-root");
    let id = server.create("vellis", root.path());
    assert_eq!(server.client.rename_session_by_name("vellis", "vellis"), Ok("vellis".to_string()));
    assert_eq!(server.client.rename_session_by_name("vellis", "vellis."), Ok("vellis".to_string()));
    assert_eq!(server.name_of(&id), "vellis");
}

#[test]
fn ac95_15_rename_of_a_name_that_is_not_listed_sends_nothing_and_answers_the_gone_line() {
    let server = TestServer::new("unlisted");
    let root = temp_dir("req95c-root");
    let vellis = server.create("vellis", root.path());
    let _coo = server.create("coo:2", root.path());
    assert_eq!(server.client.rename_session_by_name("nope", "x"), Err(session_gone_message("nope")));
    assert_eq!(server.client.rename_session_by_name("", "x"), Err(session_gone_message("")));
    assert_eq!(server.client.rename_session_by_name("vel", "x"), Err(session_gone_message("vel")), "no prefix match (契約6 の 5)");
    assert_eq!(server.client.rename_session_by_name("coo", "x"), Err(session_gone_message("coo")), "`coo` is not `coo:2`");
    assert_eq!(server.client.rename_session_by_name("coo:", "x"), Err(session_gone_message("coo:")));
    assert_eq!(server.names(), s(&["coo:2", "vellis"]), "nothing was renamed");
    assert_eq!(server.name_of(&vellis), "vellis");
}

#[test]
fn ac95_15_rename_session_takes_an_id_only() {
    let server = TestServer::new("idonly");
    let root = temp_dir("req95c-root");
    let id = server.create("a", root.path());
    let _a2 = server.create("a-2", root.path());
    assert!(server.client.rename_session("a", "x").is_err(), "a name is not an id (契約11 の 3)");
    assert!(server.client.rename_session("a-2", "x").is_err());
    assert!(server.client.rename_session("", "x").is_err());
    assert_eq!(server.names(), s(&["a", "a-2"]), "nothing was renamed");
    server.client.rename_session(&id, "renamed").expect("rename-session -t <id>");
    assert_eq!(server.name_of(&id), "renamed");
    assert!(server.client.rename_session(&id, "a-2").is_err(), "tmux refuses a duplicate name and the error is passed on");
    assert_eq!(server.name_of(&id), "renamed", "unchanged after the refusal");
}

#[test]
fn ac95_15_an_attached_client_stays_attached_through_the_rename() {
    let server = TestServer::new("attached");
    let root = temp_dir("req95c-root");
    let id = server.create("vellis", root.path());
    let mgr = TerminalManager::new();
    let (terminal, cap) = attach(&mgr, &server, root.path(), &id);
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1), "the client attached: {}", attached_count(&server, &id));
    assert_eq!(server.client.rename_session_by_name("vellis", "renamed").unwrap(), "renamed");
    assert_eq!(server.name_of(&id), "renamed");
    // 契約14 の 5: tmux のクライアントはつないだまま(切り離されない・終わらない)
    assert_eq!(cap.wait_exit(Duration::from_millis(700)), None, "the client did not exit: {:?}", cap.text());
    assert_eq!(attached_count(&server, &id), 1, "still attached");
    assert!(!cap.text().contains("detached"), "tmux did not detach it: {:?}", cap.text());
    assert_eq!(mgr.len(), 1, "the same PTY");
    mgr.kill("main", terminal).unwrap();
    mgr.close_all(true);
}
