//! 要件95(tmux のパネル)段階1 の受け入れテスト — 実際の tmux と PTY(docs/requirements/req-95.md AC-95-7・8・9・11・14)。
//!
//! すべて**試験用のソケット**(`tmux -L req95-<pid>-<名前> -f /dev/null`)で動かし、終わりに `kill-server` する。由谷の既定の
//! tmux サーバー(`-L` なし)には触れない・一覧も取らない。tmux は `/opt/homebrew/bin/tmux`(この Mac と CI の self-hosted runner)。
//! PTY は `/dev/ptmx` を開くので、sandbox の下で開けないときは test-runner が sandbox を外して走らせる(要件76 と同じ)。
//!
//! ## implementer への契約
//! `docs/requirements/req-95-interfaces.md`(`TmuxClient`・`TmuxState`・`TerminalManager::exempt_from_busy`・`attach_args`)。
//!
//! ## 判断の記録(test-writer 2026-12-05)
//! - Claude Code / Codex の起動は実際には行わない(テストの Mac で `claude` が立ち上がってしまう)。送るキーの列は
//!   acceptance_req95.rs の `launch_argv_after_create` で値として固定し、ここでは同じ経路(`send_line`)で `echo` を送って
//!   シェルが受け取り・シェルが残ることを確かめる
//! - attach のクライアントは要件76 の `TerminalManager` で起動する(`/bin/sh -l -c "exec tmux … attach-session …"`)。
//!   ほかから切り離されたとき(`attach -d`・`kill-session`)の終了コード 0 は周回0 の 8 の実測どおり固定する

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};
use vellis_lib::tmux::{
    attach_args, is_tmux_session_id, resolve_tmux_path, ScrollDirection, TmuxClient, TmuxLaunch, TmuxState,
    TMUX_FALLBACK_PATHS,
};

const WAIT: Duration = Duration::from_secs(10);

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers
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
        let socket = format!("req95-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        assert_eq!(client.socket(), Some(socket.as_str()));
        assert_eq!(client.path(), tmux_path().as_path());
        Self { client, socket }
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        // 自分の `-L` の名前のファイルだけ消す(tmux の置き場: $TMUX_TMPDIR か /tmp の tmux-<uid>/)。`default` は名前が違うので触れない。
        assert!(self.socket.starts_with("req95-") && self.socket != "default");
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

fn display(server: &TestServer, id: &str, format: &str) -> String {
    server.client.display(id, format).expect("display-message").trim().to_string()
}

fn is_shell(command: &str) -> bool {
    matches!(command.trim_start_matches('-'), "sh" | "zsh" | "bash" | "fish" | "dash")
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

fn spawn(mgr: &TerminalManager, owner: &str, cwd: &Path, args: Vec<String>) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            owner,
            SpawnSpec { program: PathBuf::from("/bin/sh"), args, cwd: cwd.to_path_buf(), env: sh_env(cwd), cols: 100, rows: 30 },
            Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn /bin/sh on a PTY");
    (id, Capture { out, exit: rx })
}

/// 試験用のサーバーに attach するクライアントを要件76 の PTY で起動する(契約6 の 3 の形)。
fn attach(mgr: &TerminalManager, server: &TestServer, cwd: &Path, session_id: &str, detach_others: bool) -> (u32, Capture) {
    spawn(mgr, "main", cwd, attach_args(&tmux_path(), Some(server.socket.as_str()), session_id, detach_others))
}

fn attached_count(server: &TestServer, id: &str) -> u32 {
    display(server, id, "#{session_attached}").parse().unwrap_or(0)
}

// ---------------------------------------------------------------------------
// 契約3 の 1 tmux の見つけ方
// ---------------------------------------------------------------------------

#[test]
fn ac95_12_resolve_tmux_path_finds_an_executable_tmux_through_the_login_shell_or_the_fallbacks() {
    let path = resolve_tmux_path("/bin/zsh").expect("tmux is found");
    assert!(path.is_absolute() && path.is_file(), "{}", path.display());
    let out = std::process::Command::new(&path).arg("-V").output().expect("tmux -V");
    assert!(String::from_utf8_lossy(&out.stdout).starts_with("tmux "), "{}", path.display());
    // 引けないシェルでも後ろの候補で見つかる
    let fallback = resolve_tmux_path("/nonexistent/shell").expect("falls back to the fixed paths");
    assert!(TMUX_FALLBACK_PATHS.iter().any(|p| Path::new(p) == fallback), "{}", fallback.display());
}

// ---------------------------------------------------------------------------
// AC-95-7 作る(契約5 の 4・5)
// ---------------------------------------------------------------------------

#[test]
fn ac95_7_no_server_lists_as_empty_not_as_an_error() {
    let server = TestServer::new("empty");
    assert_eq!(server.client.list_sessions().expect("no server is not an error"), vec![]);
    assert_eq!(server.client.list_panes().expect("no server is not an error"), vec![]);
    assert_eq!(server.client.session_id_by_name("vellis").expect("lookup"), None);
}

#[test]
fn ac95_7_create_session_makes_a_detached_session_in_the_root_and_returns_its_id() {
    let server = TestServer::new("create");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("product-vellis", root.path(), TmuxLaunch::Shell).expect("new-session");
    assert!(is_tmux_session_id(&id), "the id has the $N form: {id}");
    let sessions = server.client.list_sessions().unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].id, id);
    assert_eq!(sessions[0].name, "product-vellis");
    assert_eq!(sessions[0].path.canonicalize().unwrap(), root.path().canonicalize().unwrap(), "-c <root>");
    assert_eq!(sessions[0].attached, 0, "created detached");
    assert!(server.client.has_session(&id).unwrap());
    assert!(wait_until(WAIT, || is_shell(&display(&server, &id, "#{pane_current_command}"))), "the default shell runs in it");
    // 同じ名前はもう作れない(契約5 の 2 は command 側だが、client の new_session も tmux のエラーを返す)
    assert!(server.client.new_session("product-vellis", root.path()).is_err(), "tmux refuses a duplicate name");
}

#[test]
fn ac95_7_send_line_types_literally_then_enter_and_the_shell_stays() {
    let server = TestServer::new("sendline");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("typing", root.path(), TmuxLaunch::Shell).unwrap();
    assert!(wait_until(WAIT, || is_shell(&display(&server, &id, "#{pane_current_command}"))));
    // `-l` で文字どおりに送る(`$((40+2))` は tmux のキー名に読まれず、シェルが計算する)
    server.client.send_line(&id, "echo marker-$((40+2))").expect("send-keys");
    assert!(
        wait_until(WAIT, || server.client.capture_pane(&id).unwrap_or_default().contains("marker-42")),
        "the shell ran the line: {:?}",
        server.client.capture_pane(&id)
    );
    // 終えてもシェルが残る(契約5 の 4): 前面はシェルのまま・セッションも残る
    assert!(is_shell(&display(&server, &id, "#{pane_current_command}")));
    assert!(server.client.has_session(&id).unwrap());
    // 制御文字を含めても送るのは文字どおり(送ったものが何かを変えない)
    server.client.send_line(&id, "echo 'second line'").unwrap();
    assert!(wait_until(WAIT, || server.client.capture_pane(&id).unwrap_or_default().contains("second line")));
}

// ---------------------------------------------------------------------------
// AC-95-8 開く(契約6 の 1・2・5)
// ---------------------------------------------------------------------------

#[test]
fn ac95_8_session_id_by_name_matches_the_whole_name_and_never_a_prefix_or_a_window_target() {
    let server = TestServer::new("names");
    let root = temp_dir("req95-root");
    let coo = server.client.create_session("coo", root.path(), TmuxLaunch::Shell).unwrap();
    let coo2 = server.client.create_session("coo:2", root.path(), TmuxLaunch::Shell).unwrap();
    let vellis = server.client.create_session("vellis", root.path(), TmuxLaunch::Shell).unwrap();
    assert_ne!(coo, coo2);
    assert_eq!(server.client.session_id_by_name("coo").unwrap().as_deref(), Some(coo.as_str()));
    assert_eq!(display(&server, &coo, "#{session_name}"), "coo");
    assert_eq!(server.client.session_id_by_name("coo:2").unwrap().as_deref(), Some(coo2.as_str()), "`coo:2` is a session name here, not window 2 of coo");
    assert_eq!(display(&server, &coo2, "#{session_name}"), "coo:2");
    assert_eq!(server.client.session_id_by_name("vellis").unwrap().as_deref(), Some(vellis.as_str()));
    assert_eq!(server.client.session_id_by_name("vel").unwrap(), None, "no prefix match");
    assert_eq!(server.client.session_id_by_name("coo:").unwrap(), None);
    assert_eq!(server.client.session_id_by_name("").unwrap(), None);
}

#[test]
fn ac95_8_attach_through_the_login_shell_joins_without_detaching_others_and_is_not_counted_busy() {
    let server = TestServer::new("attach");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("vellis", root.path(), TmuxLaunch::Shell).unwrap();
    let mgr = TerminalManager::new();
    let (first, _cap1) = attach(&mgr, &server, root.path(), &id, false);
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1), "the client attached: {}", attached_count(&server, &id));
    let (second, _cap2) = attach(&mgr, &server, root.path(), &id, false);
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 2), "a plain attach joins (契約6 の 1)");
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(attached_count(&server, &id), 2, "nobody was detached");

    // 契約7 の 3: tmux のタブは「実行中」に数えない
    mgr.exempt_from_busy("main", first).unwrap();
    mgr.exempt_from_busy("main", second).unwrap();
    assert_eq!(mgr.busy("main", first).unwrap(), false);
    assert_eq!(mgr.busy_count(), 0, "Command + Q does not count tmux tabs");
    assert!(mgr.exempt_from_busy("main", 999).is_err(), "unknown session");
    assert!(mgr.exempt_from_busy("vellis-2", first).is_err(), "another window's session");
    mgr.close_all(true);
}

#[test]
fn ac95_8_open_and_detach_others_detaches_the_other_client_which_exits_with_0() {
    let server = TestServer::new("detach");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("vellis", root.path(), TmuxLaunch::Shell).unwrap();
    let mgr = TerminalManager::new();
    let (_first, cap1) = attach(&mgr, &server, root.path(), &id, false);
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1));
    let (_second, _cap2) = attach(&mgr, &server, root.path(), &id, true);
    // ほかのクライアント(1 つ目)が切り離されて終了コード 0(契約7 の 4・周回0 の 8)
    assert_eq!(cap1.wait_exit(WAIT), Some(0), "the detached client ends with 0: {:?}", cap1.text());
    assert!(cap1.text().contains("detached"), "tmux says so: {:?}", cap1.text());
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1), "only the new client remains");
    assert!(server.client.has_session(&id).unwrap(), "the session itself stays");
    mgr.close_all(true);
}

// ---------------------------------------------------------------------------
// AC-95-9 閉じてもセッションが残る(契約7 の 3・4)
// ---------------------------------------------------------------------------

#[test]
fn ac95_9_closing_the_tab_ends_the_client_only_and_has_session_still_succeeds() {
    let server = TestServer::new("close");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("vellis", root.path(), TmuxLaunch::Shell).unwrap();
    let mgr = TerminalManager::new();
    let (terminal, cap) = attach(&mgr, &server, root.path(), &id, false);
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1));
    mgr.exempt_from_busy("main", terminal).unwrap();
    // タブを閉じる=要件76 の後始末(PTY を閉じて SIGHUP)
    mgr.kill("main", terminal).unwrap();
    assert!(cap.wait_exit(WAIT).is_some(), "the client ended");
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 0), "detached");
    assert!(server.client.has_session(&id).unwrap(), "has-session still succeeds (契約7 の 3)");
    assert!(is_shell(&display(&server, &id, "#{pane_current_command}")), "the shell inside is untouched");
    assert_eq!(mgr.len(), 0);
}

#[test]
fn ac95_9_when_the_session_is_ended_the_client_exits_with_0_so_the_tab_closes() {
    let server = TestServer::new("ended");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("vellis", root.path(), TmuxLaunch::Shell).unwrap();
    let mgr = TerminalManager::new();
    let (_terminal, cap) = attach(&mgr, &server, root.path(), &id, false);
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1));
    server.client.kill_session(&id).unwrap();
    assert_eq!(cap.wait_exit(WAIT), Some(0), "契約7 の 4: 0 → the tab closes: {:?}", cap.text());
    assert_eq!(server.client.has_session(&id).unwrap(), false);
    mgr.close_all(true);
}

#[test]
fn ac95_9_exempt_from_busy_makes_a_running_foreground_program_not_count() {
    let root = temp_dir("req95-root");
    let mgr = TerminalManager::new();
    let (id, cap) = spawn(&mgr, "main", root.path(), Vec::new());
    assert!(wait_until(WAIT, || cap.text().contains("$ ")), "prompt");
    mgr.write("main", id, b"sleep 5\n").unwrap();
    assert!(wait_until(WAIT, || mgr.busy("main", id).unwrap()), "sleep holds the foreground → busy");
    assert_eq!(mgr.busy_count(), 1);
    mgr.exempt_from_busy("main", id).unwrap();
    assert_eq!(mgr.busy("main", id).unwrap(), false, "exempt: never busy");
    assert_eq!(mgr.busy_count(), 0);
    mgr.close_all(true);
}

// ---------------------------------------------------------------------------
// AC-95-11 終わらせる(契約9・契約11 の 5)
// ---------------------------------------------------------------------------

#[test]
fn ac95_11_end_session_kills_only_the_exactly_named_session_and_refuses_unknown_names() {
    let server = TestServer::new("end");
    let root = temp_dir("req95-root");
    let a = server.client.create_session("a", root.path(), TmuxLaunch::Shell).unwrap();
    let a2 = server.client.create_session("a-2", root.path(), TmuxLaunch::Shell).unwrap();
    let a_colon = server.client.create_session("a:2", root.path(), TmuxLaunch::Shell).unwrap();
    assert!(server.client.end_session("nope").is_err(), "not listed → refused (契約11 の 5)");
    assert!(server.client.end_session("").is_err());
    assert_eq!(server.client.list_sessions().unwrap().len(), 3, "nothing was ended");
    server.client.end_session("a").expect("a is listed");
    assert!(wait_until(WAIT, || !server.client.has_session(&a).unwrap()));
    assert!(server.client.has_session(&a2).unwrap(), "a-2 stays");
    assert!(server.client.has_session(&a_colon).unwrap(), "a:2 stays (not window 2 of a)");
    assert!(server.client.end_session("a").is_err(), "already gone → refused");
    // kill_session は ID だけを受ける(契約11 の 3)
    assert!(server.client.kill_session("a-2").is_err(), "a name is not an id");
    assert!(server.client.has_session(&a2).unwrap());
    server.client.kill_session(&a_colon).unwrap();
    assert!(wait_until(WAIT, || !server.client.has_session(&a_colon).unwrap()));
}

// ---------------------------------------------------------------------------
// AC-95-14 ホイール → copy-mode(契約6 の 6)
// ---------------------------------------------------------------------------

#[test]
fn ac95_14_scroll_up_enters_copy_mode_and_moves_scroll_position_down_leaves_at_the_bottom() {
    let server = TestServer::new("scroll");
    let root = temp_dir("req95-root");
    let id = server.client.create_session("scrolling", root.path(), TmuxLaunch::Shell).unwrap();
    assert!(wait_until(WAIT, || is_shell(&display(&server, &id, "#{pane_current_command}"))));
    server.client.send_line(&id, "seq 1 300").unwrap();
    // 打った文字のエコー("seq 1 300")でなく、履歴が実際に積まれたこと(#{history_size} ≥ 250)を待つ
    let history = || display(&server, &id, "#{history_size}").parse::<u32>().unwrap_or(0);
    assert!(wait_until(WAIT, || history() >= 250), "history exists: #{{history_size}} = {}", history());
    assert_eq!(display(&server, &id, "#{pane_in_mode}"), "0");
    assert_eq!(server.client.pane_in_mode(&id).unwrap(), false);

    // 下向きは copy-mode の外では何もしない
    server.client.scroll(&id, ScrollDirection::Down, 3).unwrap();
    assert_eq!(display(&server, &id, "#{pane_in_mode}"), "0");

    // 上向き: copy-mode に入って scroll_position が増える
    server.client.scroll(&id, ScrollDirection::Up, 10).unwrap();
    assert!(wait_until(WAIT, || display(&server, &id, "#{pane_in_mode}") == "1"), "#{{pane_in_mode}} is 1");
    assert!(server.client.pane_in_mode(&id).unwrap());
    assert!(wait_until(WAIT, || display(&server, &id, "#{scroll_position}") == "10"), "scrolled 10: {}", display(&server, &id, "#{scroll_position}"));
    server.client.scroll(&id, ScrollDirection::Up, 5).unwrap();
    assert!(wait_until(WAIT, || display(&server, &id, "#{scroll_position}") == "15"));

    // 上限まで(300 行の履歴に対して 10000 行 → 50 行分だけ送られる)
    server.client.scroll(&id, ScrollDirection::Up, 10_000).unwrap();
    assert!(wait_until(WAIT, || display(&server, &id, "#{scroll_position}") == "65"), "capped at TMUX_SCROLL_MAX_LINES per call: {}", display(&server, &id, "#{scroll_position}"));

    // 下向き: copy-mode の中なら scroll-down。`-e` で一番下まで戻れば copy-mode を抜ける
    server.client.scroll(&id, ScrollDirection::Down, 50).unwrap();
    assert!(wait_until(WAIT, || display(&server, &id, "#{scroll_position}") == "15"));
    assert_eq!(display(&server, &id, "#{pane_in_mode}"), "1", "still above the bottom");
    server.client.scroll(&id, ScrollDirection::Down, 50).unwrap();
    assert!(wait_until(WAIT, || display(&server, &id, "#{pane_in_mode}") == "0"), "back at the bottom → copy-mode exits (-e)");
    assert!(is_shell(&display(&server, &id, "#{pane_current_command}")), "the shell never saw arrow keys");
    assert!(!server.client.capture_pane(&id).unwrap().contains("[A"), "no escape sequence leaked into the pane");
}

// ---------------------------------------------------------------------------
// TmuxState(契約4 の 3 の「この Vellis で開いている」の控え)
// ---------------------------------------------------------------------------

#[test]
fn ac95_4_tmux_state_counts_vellis_clients_per_session_and_forgets_per_window() {
    let state = TmuxState::default();
    assert!(state.clients_by_session().is_empty());
    state.register("main", 1, "$4");
    state.register("main", 2, "$4");
    state.register("vellis-2", 7, "$9");
    assert_eq!(state.session_of("main", 1).as_deref(), Some("$4"));
    assert_eq!(state.session_of("main", 7), None, "owned by another window");
    assert_eq!(state.session_of("vellis-2", 7).as_deref(), Some("$9"));
    let counts = state.clients_by_session();
    assert_eq!(counts.get("$4"), Some(&2));
    assert_eq!(counts.get("$9"), Some(&1));
    state.forget_terminal("main", 1);
    assert_eq!(state.clients_by_session().get("$4"), Some(&1));
    assert_eq!(state.session_of("main", 1), None);
    state.forget_owner("main");
    assert_eq!(state.clients_by_session().get("$4"), None);
    assert_eq!(state.clients_by_session().get("$9"), Some(&1), "the other window keeps its tabs");
}
