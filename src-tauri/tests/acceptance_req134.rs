//! 要件134(Background のセッションのタブを、紫の地と「重なった層」の印で見分ける)の Rust 側の受け入れテスト(純関数と読み取り)。
//! 根拠= docs/requirements/req-134.md。配線のソース走査= acceptance_req134_wiring.rs。画面= src/ の *.req134*.test.ts。
//!
//! ## 作り(test-writer の推奨。報告の「前提の名前と形」)
//! 新しい Tauri command は足さない(command の総数は約 20 のテストが固定している)。Rust の見張りが読み、窓へイベントで知らせる。
//! 1. `agents::attached::background_pane_pids(&BackgroundClientsInput) -> Option<HashSet<i32>>`
//!    Background に付いているペインの全部。行の結び付け(`Origin::TmuxBackground`)は 1 つの Background に 1 ペインだけを選ぶ
//!    (`Attachment::order`)ので、2 つの tmux のセッションから同じ Background に付いていると、行からでは片方のタブが漏れる(AC-134-2)
//! 2. `background_tabs::{background_sessions, local_selected_panes, background_tabs_answer, BackgroundTabs, BACKGROUND_TABS_EVENT}`
//! 3. `background_tabs::{tabs_reads, TabsWindow, TabsRead, tabs_read_interval, remote_panes_source, RemoteSource}`
//! 4. `tmux::remote::{REMOTE_ACTIVE_PANES_COMMAND, parse_remote_active_panes}`
//! 5. `agent_panel::remote::remote_background_panes` と `RemotePanelReads::{keep_background_panes, background_panes}`
//! 6. `AgentsState::{set_tabs_shown, tabs_shown}`
//!
//! ## 実装の前に赤になる理由
//! 上の名前がどれも無い(このファイルはコンパイルできない)。
//!
//! 実際の tmux は、試験用のソケット(`-L req134-…`)か、`TMUX_TMPDIR` を一時フォルダにしたサーバーだけ。既定のサーバーには触れない。

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::remote::{
    remote_background_panes, remote_panel_read_with_panes, RemotePanelRead, RemotePanelReads, REMOTE_PANEL_READ_FRESH_MS,
};
use vellis_lib::agents::attached::{background_pane_pids, BackgroundClientsInput};
use vellis_lib::agents::claude_cli::{BackgroundState, ClaudeSession, SessionKind, SessionStatus};
use vellis_lib::agents::process::ProcessFacts;
use vellis_lib::agents::AgentsState;
use vellis_lib::background_tabs::{
    background_sessions, background_tabs_answer, local_selected_panes, remote_panes_source, tabs_read_interval, tabs_reads, BackgroundTabs,
    RemoteSource, TabsRead, TabsWindow, BACKGROUND_TABS_EVENT,
};
use vellis_lib::tmux::remote::{parse_remote_active_panes, REMOTE_ACTIVE_PANES_COMMAND};
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TmuxPaneTitle, TMUX_FALLBACK_PATHS};

const NOW: u64 = 1_797_000_000_000;
const HOME: &str = "/Users/someone";
const CLAUDE_COMM: &str = "2.1.346";
const TMUX_SERVER: i32 = 100;
const DAEMON: i32 = 300;
const X_ID: &str = "029608b3";
const Y_ID: &str = "7c1d22aa";

fn set(pids: &[i32]) -> HashSet<i32> {
    pids.iter().copied().collect()
}

fn selected(entries: &[(&str, i32)]) -> HashMap<String, i32> {
    entries.iter().map(|(name, pid)| (name.to_string(), *pid)).collect()
}

fn names(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

// ===========================================================================
// AC-134-1・2・3 この Mac: Background に付いているペイン
// ===========================================================================

#[derive(Default)]
struct World {
    sessions: Vec<ClaudeSession>,
    facts: HashMap<i32, ProcessFacts>,
    panes: HashMap<i32, TmuxPaneTitle>,
}

impl World {
    /// tmux のサーバー・Claude Code のデーモンと、Background のセッション X(nightly)・Y(weekly digest)。
    fn new() -> Self {
        let mut w = World::default();
        w.process(TMUX_SERVER, 1, "tmux", &["tmux", "new-session"]);
        w.process(DAEMON, 1, CLAUDE_COMM, &["claude", "daemon", "run"]);
        w.background(311, X_ID, "nightly");
        w.background(321, Y_ID, "weekly digest");
        w
    }

    fn process(&mut self, pid: i32, parent: i32, name: &str, args: &[&str]) {
        let args = args.iter().map(|a| a.to_string()).collect();
        self.facts.insert(pid, ProcessFacts { parent, name: name.to_string(), args, exe_path: None });
    }

    fn background(&mut self, pid: i32, id: &str, name: &str) {
        self.process(pid - 1, DAEMON, CLAUDE_COMM, &["claude", "bg-pty-host"]);
        self.process(pid, pid - 1, CLAUDE_COMM, &["claude", "bg-spare"]);
        self.sessions.push(ClaudeSession {
            id: Some(id.to_string()),
            session_id: Some(format!("{id}-0000-4000-8000-000000000000")),
            pid: Some(pid),
            cwd: Some("/Users/someone/work".to_string()),
            kind: Some(SessionKind::Background),
            name: Some(name.to_string()),
            started_at_ms: Some(NOW - 60_000),
            state: Some(BackgroundState::Working),
            ..Default::default()
        });
    }

    /// ペインのシェル `pane_pid` と、その下のコマンド(`pane_pid + 1000`)。
    fn pane(&mut self, pane_pid: i32, session: &str, title: &str, command: &[&str]) {
        self.process(pane_pid, TMUX_SERVER, "zsh", &["-zsh"]);
        self.panes.insert(pane_pid, TmuxPaneTitle { session_name: session.to_string(), title: title.to_string() });
        if !command.is_empty() {
            let name = if command[0] == "claude" { CLAUDE_COMM } else { command[0] };
            self.process(pane_pid + 1000, pane_pid, name, command);
        }
    }

    fn read(&self, panes: Option<&HashMap<i32, TmuxPaneTitle>>) -> Option<HashSet<i32>> {
        let facts_of = |pid: i32| self.facts.get(&pid).cloned();
        let nothing = |_: i32| None;
        let mut pids: Vec<i32> = self.facts.keys().copied().collect();
        pids.sort_unstable();
        background_pane_pids(&BackgroundClientsInput {
            sessions: &self.sessions,
            pids: &pids,
            facts_of: &facts_of,
            tty_of: &nothing,
            cwd_of: &nothing,
            panes,
            home: HOME,
            now_ms: NOW,
        })
    }

    fn known(&self) -> HashSet<i32> {
        self.read(Some(&self.panes)).expect("the panes are known")
    }
}

#[test]
fn ac134_1_3_a_pane_attached_with_claude_attach_or_a_named_claude_agents_is_a_background_pane() {
    let mut w = World::new();
    w.pane(4201, "attached", "", &["claude", "attach", X_ID]);
    w.pane(4202, "agents", "✳ weekly digest", &["claude", "agents"]);
    assert_eq!(w.known(), set(&[4201, 4202]));
}

#[test]
fn ac134_1_3_panes_that_are_not_in_a_known_background_session_are_not_background_panes() {
    let mut w = World::new();
    w.pane(4301, "shell", "", &[]);
    // `claude agents` の一覧だけの画面(どのセッションか分からない)・知らない id・`claude agents --json`
    w.pane(4302, "list", "claude agents", &["claude", "agents"]);
    w.pane(4303, "unknown-id", "", &["claude", "attach", "ffffffff"]);
    w.pane(4304, "json", "✳ nightly", &["claude", "agents", "--json"]);
    // ペインのタイトルが Background の名前でも、動いているのが claude agents でなければ違う
    w.pane(4305, "vim", "nightly", &["vim", "attach", X_ID]);
    // 直接動く対話の Claude Code
    w.pane(4306, "interactive", "✳ direct", &["claude"]);
    w.sessions.push(ClaudeSession {
        session_id: Some("00005306-1111-4111-8111-111111111111".to_string()),
        pid: Some(5306),
        kind: Some(SessionKind::Interactive),
        name: Some("direct".to_string()),
        status: Some(SessionStatus::Idle),
        ..Default::default()
    });
    // ペインの外の claude attach
    w.process(7001, 1, "zsh", &["-zsh"]);
    w.process(7002, 7001, CLAUDE_COMM, &["claude", "attach", X_ID]);
    assert_eq!(w.known(), HashSet::new());
}

#[test]
fn ac134_2_every_pane_attached_to_the_same_background_session_is_found_not_only_the_first() {
    let mut w = World::new();
    w.pane(4201, "a", "", &["claude", "attach", X_ID]);
    w.pane(4202, "b", "", &["claude", "attach", X_ID]);
    w.pane(4203, "c", "✳ nightly", &["claude", "agents"]);
    assert_eq!(w.known(), set(&[4201, 4202, 4203]), "the tab of each of a, b and c shows a background session");
}

#[test]
fn ac134_7_the_answer_follows_background_and_detach_at_the_next_read() {
    let mut w = World::new();
    w.pane(4201, "a", "", &["claude"]);
    assert_eq!(w.known(), HashSet::new());
    w.pane(4201, "a", "", &["claude", "attach", X_ID]);
    assert_eq!(w.known(), set(&[4201]), "after /background");
    w.facts.remove(&5201);
    assert_eq!(w.known(), HashSet::new(), "after leaving it");
}

#[test]
fn ac134_8_unknown_panes_are_unknown_and_read_panes_without_a_background_are_empty() {
    let mut w = World::new();
    w.process(4201, TMUX_SERVER, "zsh", &["-zsh"]);
    w.process(5201, 4201, CLAUDE_COMM, &["claude", "attach", X_ID]);
    assert_eq!(w.read(None), None, "not read yet / a failed read: not `no background`");
    assert_eq!(w.read(Some(&HashMap::new())), Some(HashSet::new()));
}

// ===========================================================================
// AC-134-2 選んでいるペインだけで決まる
// ===========================================================================

#[test]
fn ac134_2_only_the_selected_pane_of_a_session_decides() {
    // a: 選んでいるペイン(1)が Background。b: Background のペイン(4)はあるが、選んでいるのは 3。c: 選んでいる(5)。
    let background = set(&[1, 4, 5]);
    let now = selected(&[("c", 5), ("b", 3), ("a", 1)]);
    assert_eq!(background_sessions(&now, &background), names(&["a", "c"]), "by name, in order");
    // b のペインを 4 に、a を 2 に選び替えた
    let later = selected(&[("a", 2), ("b", 4), ("c", 5)]);
    assert_eq!(background_sessions(&later, &background), names(&["b", "c"]));
    assert_eq!(background_sessions(&HashMap::new(), &background), Vec::<String>::new());
    assert_eq!(background_sessions(&now, &HashSet::new()), Vec::<String>::new());
}

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file()).expect("tmux is installed on this Mac and the CI runner")
}

/// 試験用のサーバー(`-L req134-<pid>-<名前> -f /dev/null`)。Drop で自分のサーバーとソケットだけを片付ける。
struct TestServer {
    client: TmuxClient,
    socket: String,
}

impl TestServer {
    fn new(name: &str) -> Self {
        let socket = format!("req134-{}-{}", std::process::id(), name);
        Self { client: TmuxClient::new(tmux_path(), Some(socket.clone())), socket }
    }

    fn raw(&self, args: &[&str]) -> String {
        let out = Command::new(tmux_path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run tmux");
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// セッションを作り、最初のペインの pid を返す。
    fn session(&self, name: &str) -> i32 {
        self.raw(&["new-session", "-d", "-s", name, "-P", "-F", "#{pane_pid}", "/bin/sleep 600"]).parse().unwrap()
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req134-"));
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
    }
}

#[test]
fn ac134_2_real_tmux_the_selected_pane_of_each_session_follows_panes_and_windows() {
    let server = TestServer::new("selected");
    let a1 = server.session("a");
    let b1 = server.session("日本 b\\c");
    let a2: i32 = server.raw(&["split-window", "-d", "-t", "=a:0", "-P", "-F", "#{pane_pid}", "/bin/sleep 600"]).parse().unwrap();
    let a3: i32 = server.raw(&["new-window", "-d", "-t", "=a:", "-P", "-F", "#{pane_pid}", "/bin/sleep 600"]).parse().unwrap();
    let read = || local_selected_panes(&server.client).expect("the panes are read");
    assert_eq!(read(), selected(&[("a", a1), ("日本 b\\c", b1)]));
    server.raw(&["select-pane", "-t", "=a:0.1"]);
    assert_eq!(read(), selected(&[("a", a2), ("日本 b\\c", b1)]), "after choosing the other pane");
    server.raw(&["select-window", "-t", "=a:1"]);
    assert_eq!(read(), selected(&[("a", a3), ("日本 b\\c", b1)]), "after choosing the other window");
    server.raw(&["select-window", "-t", "=a:0"]);
    assert_eq!(read(), selected(&[("a", a2), ("日本 b\\c", b1)]), "and back");
}

#[test]
fn ac134_8_a_tmux_that_cannot_run_is_a_failure_and_no_server_is_no_session() {
    let gone = TmuxClient::new(PathBuf::from("/nonexistent/tmux"), Some(format!("req134-{}-gone", std::process::id())));
    assert!(local_selected_panes(&gone).is_err());
    let no_server = TmuxClient::new(tmux_path(), Some(format!("req134-{}-none", std::process::id())));
    assert_eq!(local_selected_panes(&no_server), Ok(HashMap::new()));
}

// ===========================================================================
// AC-134-7・8 窓へ知らせる中身
// ===========================================================================

#[test]
fn ac134_8_the_answer_names_the_machine_and_its_background_sessions() {
    assert_eq!(BACKGROUND_TABS_EVENT, "background_tabs");
    let local = background_tabs_answer(None, Ok(selected(&[("a", 1), ("b", 2)])), Some(set(&[1])));
    assert_eq!(local, Some(BackgroundTabs { host: None, sessions: names(&["a"]) }));
    assert_eq!(serde_json::to_value(local.unwrap()).unwrap(), serde_json::json!({ "host": null, "sessions": ["a"] }));
    let remote = background_tabs_answer(Some("mini"), Ok(selected(&[("a", 2)])), Some(set(&[2])));
    assert_eq!(serde_json::to_value(remote.unwrap()).unwrap(), serde_json::json!({ "host": "mini", "sessions": ["a"] }));
}

#[test]
fn ac134_7_leaving_the_background_is_told_as_an_empty_list_not_as_silence() {
    let left = background_tabs_answer(None, Ok(selected(&[("a", 1)])), Some(HashSet::new()));
    assert_eq!(left, Some(BackgroundTabs { host: None, sessions: Vec::new() }), "the purple goes away");
}

#[test]
fn ac134_8_a_read_that_failed_or_is_unknown_tells_the_windows_nothing() {
    assert_eq!(background_tabs_answer(None, Err("tmux: timed out".to_string()), Some(set(&[1]))), None);
    assert_eq!(background_tabs_answer(None, Ok(selected(&[("a", 1)])), None), None);
    assert_eq!(background_tabs_answer(Some("mini"), Err("no route".to_string()), None), None);
}

// ===========================================================================
// AC-134-7 どの窓のために、どのマシンを読むか
// ===========================================================================

fn window(label: &str) -> TabsWindow {
    TabsWindow { label: label.to_string(), focused: true, panel_shown: false, root_host: None, local_tabs: false, remote_hosts: Vec::new() }
}

fn read(host: Option<&str>, windows: &[&str], by_panel: bool) -> TabsRead {
    TabsRead { host: host.map(str::to_string), windows: names(windows), by_panel }
}

#[test]
fn ac134_7_a_window_without_a_tmux_tab_reads_nothing_even_with_its_panel_shown() {
    assert_eq!(tabs_reads(&[]), vec![]);
    assert_eq!(tabs_reads(&[window("main")]), vec![]);
    assert_eq!(tabs_reads(&[TabsWindow { panel_shown: true, root_host: Some("mini".to_string()), ..window("main") }]), vec![]);
}

#[test]
fn ac134_7_a_window_out_of_focus_reads_nothing() {
    let tabs = TabsWindow { local_tabs: true, remote_hosts: names(&["mini"]), ..window("main") };
    assert_eq!(tabs_reads(&[TabsWindow { focused: false, ..tabs.clone() }]), vec![]);
    assert_eq!(tabs_reads(&[TabsWindow { focused: false, ..tabs.clone() }, window("vellis-1")]), vec![], "another window's focus does not start it");
    assert_eq!(tabs_reads(&[tabs]).len(), 2, "and it starts again with the focus");
}

#[test]
fn ac134_7_the_machines_of_the_tabs_are_read_once_each_with_the_panel_hidden() {
    let w = TabsWindow { local_tabs: true, remote_hosts: names(&["studio", "mini", "studio"]), ..window("main") };
    assert_eq!(
        tabs_reads(&[w]),
        vec![read(None, &["main"], false), read(Some("mini"), &["main"], false), read(Some("studio"), &["main"], false)],
        "this Mac first, then by name; only the machines of the tabs"
    );
}

#[test]
fn ac134_7_a_machine_the_shown_panel_reads_is_marked_so_and_other_machines_are_not() {
    let w = TabsWindow {
        panel_shown: true,
        root_host: Some("mini".to_string()),
        local_tabs: true,
        remote_hosts: names(&["mini", "studio"]),
        ..window("main")
    };
    assert_eq!(
        tabs_reads(&[w.clone()]),
        vec![read(None, &["main"], false), read(Some("mini"), &["main"], true), read(Some("studio"), &["main"], false)]
    );
    // パネルを隠した・パネルを出しているのがフォーカスの無い窓(その窓の読みは止まっている)
    let hidden = TabsWindow { panel_shown: false, ..w.clone() };
    assert!(tabs_reads(&[hidden.clone()]).iter().all(|r| !r.by_panel));
    let other = TabsWindow { label: "vellis-1".to_string(), focused: false, ..w };
    assert!(tabs_reads(&[hidden, other]).iter().all(|r| !r.by_panel), "the panel of a window out of focus reads nothing");
}

#[test]
fn ac134_7_the_periods_are_the_panels() {
    assert_eq!(tabs_read_interval(None), Duration::from_secs(2));
    assert_eq!(tabs_read_interval(Some("mini")), Duration::from_secs(5));
}

#[test]
fn ac134_7_a_machine_the_panel_reads_is_never_read_a_second_time() {
    let old = REMOTE_PANEL_READ_FRESH_MS * 10;
    for (kept, used, now) in [(Some(1_000), None, 1_500), (Some(1_000), Some(1_000), 3_000), (Some(1_000), Some(1_000), 1_000 + old)] {
        assert_eq!(remote_panes_source(true, kept, used, now), RemoteSource::Kept, "{kept:?} {used:?} {now}");
    }
    assert_eq!(remote_panes_source(true, None, None, 1_000), RemoteSource::Wait, "the panel's own read is on its way (or failed): wait for it");
    assert_eq!(remote_panes_source(true, None, Some(500), 1_000), RemoteSource::Wait);
}

#[test]
fn ac134_7_without_the_panel_a_fresh_read_of_others_is_used_once_and_then_the_machine_is_read() {
    let fresh = REMOTE_PANEL_READ_FRESH_MS;
    assert_eq!(remote_panes_source(false, None, None, 1_000), RemoteSource::Read);
    assert_eq!(remote_panes_source(false, Some(1_000), None, 2_000), RemoteSource::Kept, "the panel was hidden a moment ago");
    assert_eq!(remote_panes_source(false, Some(1_000), Some(1_000), 2_000), RemoteSource::Read, "already used: not the same answer again");
    assert_eq!(remote_panes_source(false, Some(3_000), Some(1_000), 3_500), RemoteSource::Kept, "a newer read");
    assert_eq!(remote_panes_source(false, Some(1_000), None, 1_000 + fresh + 1), RemoteSource::Read, "too old");
}

#[test]
fn ac134_7_the_agents_state_knows_whether_a_focused_window_has_local_tmux_tabs() {
    let state = AgentsState::default();
    assert!(!state.tabs_shown(), "nothing is read more often until a window asks");
    state.set_tabs_shown(true);
    assert!(state.tabs_shown());
    assert!(!state.panel_shown(), "the panel stays hidden");
    state.set_tabs_shown(false);
    assert!(!state.tabs_shown());
}

// ===========================================================================
// AC-134-1・3・8 SSH のマシン: REMOTE_COMMAND の出力から Background のペイン
// ===========================================================================

fn remote_bg(id: &str, name: &str) -> String {
    format!(
        "{{\"id\": \"{id}\", \"cwd\": \"/home/someone/w\", \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": \"sid-{id}\", \"name\": \"{name}\", \"state\": \"idle\"}}"
    )
}

/// 手で書いた REMOTE_COMMAND の 1 回の出力。ペインは 2360〜2363(どれもシェル)、その下の `clients`。`read`= tmux の読めた印。
fn remote_output(clients: &[(i32, i32, &str)], agents_title: &str, tmux_read: bool) -> String {
    let mut out = String::from(
        "__VELLIS_REMOTE_BEGIN__\n__VELLIS_CLAUDE__ /home/someone/.local/bin/claude\n__VELLIS_SEARCHED__ /usr/bin:/bin\n\
         __VELLIS_HOME__ /home/someone\n__VELLIS_VERSION__ \n__VELLIS_AGENTS_BEGIN__\n",
    );
    out.push_str(&format!("[{},{}]\n", remote_bg(X_ID, "nightly"), remote_bg(Y_ID, "weekly digest")));
    out.push_str("__VELLIS_AGENTS_END__ 0\n__VELLIS_STDERR_BEGIN__\n__VELLIS_STDERR_END__\n__VELLIS_PS_BEGIN__\n");
    out.push_str("    1     0 launchd         /sbin/launchd\n 2340     1 tmux            tmux new-session\n");
    for pid in 2360..=2363 {
        out.push_str(&format!("{pid:>5}  2340 zsh             -zsh\n"));
    }
    for (pid, parent, args) in clients {
        out.push_str(&format!("{pid:>5} {parent:>5} claude          {args}\n"));
    }
    out.push_str("__VELLIS_PS_END__\n");
    out.push_str(vellis_lib::agents::remote::REMOTE_MARK_TMUX_BEGIN);
    out.push('\n');
    if tmux_read {
        for (pid, session, title) in [(2360, "a", "host"), (2361, "b", "host"), (2362, "c", agents_title), (2363, "d", "host")] {
            out.push_str(&format!("{pid}\t{session}\t/home/someone/w\t{title}\n"));
        }
    }
    out.push_str(vellis_lib::agents::remote::REMOTE_MARK_TMUX_END);
    out.push('\n');
    if tmux_read {
        out.push_str(vellis_lib::agents::remote::REMOTE_MARK_TMUX_READ);
        out.push('\n');
    }
    out.push_str(vellis_lib::agents::remote::REMOTE_MARK_ROOTS_BEGIN);
    out.push_str("\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n");
    out
}

#[test]
fn ac134_1_3_every_background_pane_of_a_machine_is_found_in_one_read() {
    let clients = [
        (2501, 2360, "claude attach 029608b3"),
        (2502, 2361, "claude attach 029608b3"),
        (2503, 2362, "claude agents"),
        (2504, 2363, "claude attach ffffffff"),
    ];
    assert_eq!(remote_background_panes(&remote_output(&clients, "✳ weekly digest", true)), Ok(Some(set(&[2360, 2361, 2362]))));
    assert_eq!(remote_background_panes(&remote_output(&clients, "claude agents", true)), Ok(Some(set(&[2360, 2361]))), "only the list");
    assert_eq!(remote_background_panes(&remote_output(&[], "host", true)), Ok(Some(HashSet::new())));
}

#[test]
fn ac134_8_a_machine_whose_panes_or_output_cannot_be_read_is_not_a_machine_without_background() {
    let clients = [(2501, 2360, "claude attach 029608b3")];
    assert_eq!(remote_background_panes(&remote_output(&clients, "host", false)), Ok(None), "the panes are unknown");
    assert!(remote_background_panes("ssh: connect to host mini\n").is_err());
}

fn any_read() -> Arc<RemotePanelRead> {
    Arc::new(remote_panel_read_with_panes("mini", &remote_output(&[], "host", true), NOW).expect("the output reads").0)
}

#[test]
fn ac134_7_the_background_panes_are_kept_with_the_machines_read() {
    let reads = RemotePanelReads::default();
    assert_eq!(reads.background_panes("mini"), None);
    let seq = reads.begin("mini");
    reads.keep("mini", seq, any_read(), 1_000);
    assert_eq!(reads.background_panes("mini"), None, "not told yet");
    reads.keep_background_panes("mini", seq, Some(set(&[1])));
    assert_eq!(reads.background_panes("mini"), Some((set(&[1]), 1_000)), "with the time of that read");
    assert_eq!(reads.background_panes("studio"), None, "each machine its own");
    let unknown = reads.begin("mini");
    reads.keep("mini", unknown, any_read(), 2_000);
    reads.keep_background_panes("mini", unknown, None);
    assert_eq!(reads.background_panes("mini"), None, "a read that does not know the panes is not an empty one");
}

#[test]
fn ac134_8_a_late_answer_never_replaces_a_newer_one_and_a_failed_read_forgets() {
    let reads = RemotePanelReads::default();
    let old = reads.begin("mini");
    let new = reads.begin("mini");
    reads.keep("mini", new, any_read(), 2_000);
    reads.keep_background_panes("mini", new, Some(set(&[2])));
    reads.keep("mini", old, any_read(), 3_000);
    reads.keep_background_panes("mini", old, Some(set(&[1])));
    assert_eq!(reads.background_panes("mini"), Some((set(&[2]), 2_000)), "the read begun earlier ended later");
    let failed = reads.begin("mini");
    reads.forget("mini", failed);
    assert_eq!(reads.background_panes("mini"), None);
    reads.keep_background_panes("mini", new, Some(set(&[2])));
    assert_eq!(reads.background_panes("mini"), None, "nothing comes back after the failure");
}

// ===========================================================================
// AC-134-2・8・10 SSH のマシン: 選んでいるペイン(決まった形のコマンド)
// ===========================================================================

struct Remote {
    dir: tempfile::TempDir,
}

impl Remote {
    /// 一時のホーム。`tmux` は `$HOME/.local/bin/tmux`(`.profile` で PATH の先頭)。`TMUX_TMPDIR` も一時フォルダ。
    fn new(fake_tmux: Option<&str>) -> Self {
        let dir = tempfile::Builder::new().prefix("v134").tempdir_in("/tmp").unwrap();
        let me = Self { dir };
        std::fs::create_dir_all(me.home().join(".local/bin")).unwrap();
        std::fs::create_dir_all(me.home().join("s")).unwrap();
        std::fs::write(me.home().join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        let tmux = me.home().join(".local/bin/tmux");
        match fake_tmux {
            Some(script) => {
                use std::os::unix::fs::PermissionsExt;
                std::fs::write(&tmux, script).unwrap();
                std::fs::set_permissions(&tmux, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            None => std::os::unix::fs::symlink(tmux_path(), &tmux).unwrap(),
        }
        me
    }

    fn home(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
    }

    fn env(&self, command: &mut Command) {
        command
            .env_clear()
            .env("HOME", self.home())
            .env("ZDOTDIR", self.home())
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", self.home().join("s"))
            .current_dir(self.home())
            .stdin(Stdio::null());
    }

    /// このマシンの本物の tmux に直に送る(`TMUX_TMPDIR` の中のサーバーだけ)。
    fn tmux(&self, args: &[&str]) -> String {
        let mut command = Command::new(tmux_path());
        self.env(&mut command);
        let out = command.args(["-u", "-f", "/dev/null"]).args(args).output().unwrap();
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// `/bin/sh -c REMOTE_ACTIVE_PANES_COMMAND` の標準出力(15 秒まで)。
    fn run(&self) -> String {
        let mut command = Command::new("/bin/sh");
        self.env(&mut command);
        command.arg("-c").arg(REMOTE_ACTIVE_PANES_COMMAND).env("VELLIS_TMUX_WATCHDOG_SECS", "1");
        let mut child = command.stdout(Stdio::piped()).stderr(Stdio::null()).spawn().unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stdout.read_to_end(&mut bytes);
            let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
        });
        let started = Instant::now();
        while child.try_wait().unwrap().is_none() {
            if started.elapsed() > Duration::from_secs(15) {
                let _ = child.kill();
                let _ = child.wait();
                panic!("the command did not end by itself");
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        rx.recv_timeout(Duration::from_secs(5)).expect("the output ends with the command")
    }
}

/// 本物の tmux のサーバー(一時フォルダのソケット)を、テストの途中で落ちても止める。
struct KillServer<'a>(&'a Remote);

impl Drop for KillServer<'_> {
    fn drop(&mut self) {
        let mut command = Command::new(tmux_path());
        self.0.env(&mut command);
        let _ = command.arg("kill-server").output();
    }
}

#[test]
fn ac134_2_the_selected_panes_of_a_machine_are_read_by_the_fixed_command() {
    let remote = Remote::new(None);
    let _kill = KillServer(&remote);
    let sleep = "/bin/sleep 600";
    assert_eq!(parse_remote_active_panes(&remote.run()), Ok(HashMap::new()), "no tmux server there: no session, not a failure");
    let new = |args: &[&str]| -> i32 { remote.tmux(&[args, &["-P", "-F", "#{pane_pid}", sleep][..]].concat()).parse().unwrap() };
    let a1 = new(&["new-session", "-d", "-s", "a"]);
    let b1 = new(&["new-session", "-d", "-s", "日本 b\\c"]);
    let a2 = new(&["split-window", "-d", "-t", "=a:0"]);
    let a3 = new(&["new-window", "-d", "-t", "=a:"]);
    assert_eq!(parse_remote_active_panes(&remote.run()), Ok(selected(&[("a", a1), ("日本 b\\c", b1)])));
    remote.tmux(&["select-pane", "-t", "=a:0.1"]);
    assert_eq!(parse_remote_active_panes(&remote.run()), Ok(selected(&[("a", a2), ("日本 b\\c", b1)])));
    remote.tmux(&["select-window", "-t", "=a:1"]);
    assert_eq!(parse_remote_active_panes(&remote.run()), Ok(selected(&[("a", a3), ("日本 b\\c", b1)])));
}

#[test]
fn ac134_8_a_tmux_that_does_not_answer_on_a_machine_is_a_failure() {
    let remote = Remote::new(Some("#!/bin/sh\nexec /bin/sleep 5\n"));
    let out = remote.run();
    assert!(parse_remote_active_panes(&out).is_err(), "the watchdog cut it: not a machine without sessions: {out}");
}

#[test]
fn ac134_8_a_broken_answer_of_a_machine_is_a_failure() {
    let remote = Remote::new(Some("#!/bin/sh\nexit 0\n"));
    let whole = remote.run();
    assert!(parse_remote_active_panes(&whole).is_ok(), "no pane at all: {whole}");
    assert!(parse_remote_active_panes("").is_err());
    let lines: Vec<&str> = whole.lines().collect();
    assert!(lines.len() > 1, "begin and end marks: {whole}");
    assert!(parse_remote_active_panes(&lines[..lines.len() - 1].join("\n")).is_err(), "cut before its end mark");
}

/// レビュー 2 回目の指摘B: 名前が 256 バイトを超えるセッションは、その行だけを飛ばす(一覧の #1146 と同じ上限)。
#[test]
fn ac134_1_a_session_with_too_long_a_name_does_not_stop_the_others_of_the_machine() {
    let remote = Remote::new(None);
    let _kill = KillServer(&remote);
    let long = "n".repeat(300);
    let new = |name: &str| -> i32 {
        remote.tmux(&["new-session", "-d", "-s", name, "-P", "-F", "#{pane_pid}", "/bin/sleep 600"]).parse().unwrap()
    };
    let a = new("a");
    new(&long);
    let b = new("b");
    assert!(remote.run().contains(&long), "the machine lists it");
    assert_eq!(parse_remote_active_panes(&remote.run()), Ok(selected(&[("a", a), ("b", b)])));
}

/// `REMOTE_ACTIVE_PANES_COMMAND` の出力の形(印のあいだに `lines`)。
fn active_panes_output(lines: &[String]) -> String {
    format!("__VELLIS_TMUX_PANES_BEGIN__\n{}__VELLIS_TMUX_PANES_END__\n", lines.iter().map(|l| format!("{l}\n")).collect::<String>())
}

fn pane_row(selected: bool, pid: &str, name: &str) -> String {
    format!("1\t{}\t{pid}\t{name}", u8::from(selected))
}

#[test]
fn ac134_1_only_the_lines_over_256_bytes_are_left_out() {
    let fits = "n".repeat(256);
    let fits_wide = "日".repeat(85); // 255 バイト
    let long = "n".repeat(257);
    let long_wide = "日".repeat(86); // 258 バイト(86 文字)
    let out = active_panes_output(&[
        pane_row(true, "11", &long),
        pane_row(true, "12", &fits),
        pane_row(false, "13", &long),
        pane_row(true, "14", &long_wide),
        pane_row(true, "15", &fits_wide),
        pane_row(true, "16", "a"),
    ]);
    assert_eq!(parse_remote_active_panes(&out), Ok(selected(&[(fits.as_str(), 12), (fits_wide.as_str(), 15), ("a", 16)])));
    // 長い名前しか無い= ほかのセッションは無い(読めなかったのではない)。
    assert_eq!(parse_remote_active_panes(&active_panes_output(&[pane_row(true, "11", &long)])), Ok(HashMap::new()));
}

#[test]
fn ac134_8_a_line_broken_in_any_other_way_is_still_a_failure() {
    let long = "n".repeat(300);
    let good = pane_row(true, "16", "a");
    let bad = [
        pane_row(true, "11", ""),
        pane_row(true, "11", "a:b"),
        pane_row(true, "11", "a.b"),
        pane_row(true, "11", "a\u{1}b"),
        // 長いだけでなく、ほかも崩れている。
        pane_row(true, "11", &format!("{long}:b")),
        pane_row(true, "11", &format!("{long}.b")),
        pane_row(true, "11", &format!("{long}\u{1}")),
        pane_row(true, "11", &format!("{long}\tb")),
        pane_row(true, "0", &long),
        pane_row(true, "-4", &long),
        pane_row(true, "pid", &long),
        format!("1\t11\t{long}"),
        long.clone(),
    ];
    for line in bad {
        let out = active_panes_output(&[good.clone(), line.clone()]);
        assert!(parse_remote_active_panes(&out).is_err(), "{line:?}");
    }
    // 飛ばした行も、ペインの数の上限(1024)に数える。
    let name = "n".repeat(257);
    let short = |n: usize| (0..n).map(|i| pane_row(false, "11", &format!("s{i}"))).collect::<Vec<_>>();
    assert!(parse_remote_active_panes(&active_panes_output(&short(1024))).is_ok());
    let mut over = short(1024);
    over.push(pane_row(false, "11", &name));
    assert!(parse_remote_active_panes(&active_panes_output(&over)).is_err());
}

#[test]
fn ac134_10_the_command_on_a_machine_is_fixed_and_only_reads() {
    // 偽の tmux が受けた引数を控える: 読むだけの呼び出しが 1 つ
    let remote = Remote::new(Some("#!/bin/sh\nprintf '%s ' \"$@\" >> \"$HOME/calls\"\necho >> \"$HOME/calls\"\nexit 0\n"));
    remote.run();
    let calls = std::fs::read_to_string(remote.home().join("calls")).expect("tmux was called");
    let calls: Vec<&str> = calls.lines().filter(|l| !l.trim().is_empty()).collect();
    assert_eq!(calls.len(), 1, "{calls:?}");
    assert!(calls[0].contains("list-panes -a -F"), "{calls:?}");
    for word in ["send-keys", "new-session", "attach-session", "kill-", "set-option", "select-", "rename", "claude agents", "sudo"] {
        assert!(!REMOTE_ACTIVE_PANES_COMMAND.contains(word), "`{word}` in the command");
    }
}
