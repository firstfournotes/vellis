//! 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 1)の受け入れテスト — Rust の側。
//! 正本= docs/requirements/req-120.md 契約1 の ③・判断の記録「行き先の分からない ssh」、docs/requirements/req-111.md 契約9・11(m)。
//! ページの側は src/lib/terminal-remote-drop.req111.acceptance.test.ts・src/components/TerminalView.remote-drop-req111.wiring.test.ts・
//! src/lib/layout/terminal-remote-drop.req111.page-wiring.acceptance.test.ts。
//!
//! 場面: 手元の窓のセッションのタブ(tmux・host なし)で、選んでいるペインの前面が `ssh mini`。タブの前面のプロセスは tmux の
//! クライアントなので、`ssh_hosts_of`・`ssh_unclear_hosts_of`(ターミナルの前面を見る)では見つからず、送りの確かめが
//! `This window does not show that host.` で断る。見出し(`<名前> · ssh: mini`)は `tmux_tab_ssh_hosts` + `pane_ssh_host` で見つけている。
//!
//! ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
//! - `src/terminal/session.rs`:
//!   ```rust
//!   /// `pane_ssh_host` と同じ見方(ペインの端末の前面・同じ uid の確かめ)で、引数が接続先を変える ssh(`ssh_destination_unclear`)のときだけ
//!   /// その行き先。ほか(ssh でない・行き先の分かる ssh・無い pid)は None。
//!   pub fn pane_ssh_unclear_host(pane_pid: i32) -> Option<SshHost>;
//!   ```
//!   `pane_ssh_host` の答えは変えない(見出しは `ssh -p 2222 dev` でも `ssh: dev`)
//! - 送りの行き先の確かめ(`commands/terminal_remote_drop.rs`。2 つの command が通る `checked_host_blocking` の道)は、その窓のこの Mac の
//!   tmux のタブ(`TmuxState::local_tabs_of(label)`。別のマシンの tmux のタブは入らない)について、選んでいるペイン
//!   (`list_active_pane_pids()`)の前面の ssh を `tmux_tab_ssh_hosts(` に通して 2 通りに読む:
//!   `pane_ssh_host` の答え → `drop_host_allowed` の `foreground` に、`pane_ssh_unclear_host` の答え → `drop_host_unclear` の `unclear` に足す
//!   (どちらも今の `ssh_hosts_of`・`ssh_unclear_hosts_of` の答えに加える。順番〔分からない ssh を先に断る〕と経路の印の扱いは今のまま)
//! - ページの印は ③ と同じ `ssh`(`DropRoute::Foreground`)。新しい印・command・ページからの引数は足さない(足すのは `State<TmuxState>` だけ)
//! - tmux のタブがあるのに tmux を読めなかったら、「分からない ssh は無い」と見なさない(印が ③ のときは断る。文は `UNCLEAR_HOST_MESSAGE`
//!   でよい)。印が ①② のときは tmux を読めなくても今のまま送れる(読むのは印が ③ のときだけでよい)
//! - tmux とプロセスを読むのは async のスレッドの外(今の `checked_host_blocking` と同じ)
//!
//! ## 赤の源
//! `pane_ssh_unclear_host` が無いので、このバイナリはコンパイルで赤。足したあとも 4・5 は、送りの道が tmux のタブを見ない間は赤。
//!
//! ## 判断の記録(test-writer 2026-12-23)
//! - 要件120 の仕様は変えない: 契約1 ③「前面のプロセスが ssh で行き先の分かるタブ」を、前面の見方を要件111 契約11(m)と同じ「選んでいるペインの
//!   前面」にして当てるだけ。要件120 の既存のテストは 1 つも変えていない。新しい command も要らない
//! - 読めなかったときに断るのは、要件120 の判断の記録(登録済みの `dev` へ、`ssh -p 2222 dev` のつもりのファイルを誤って送る害を避ける)から。
//!   空と見なすと、登録済みのホストは `drop_host_allowed` を通ってしまう
//! - 使い捨ての tmux は立てない。ペインの pid= そのペインの端末のセッションの先頭なので、PTY の上のシェルの pid で同じことが確かめられる

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::sessions::tmux_tab_ssh_hosts;
use vellis_lib::terminal::remote_drop::{drop_host_allowed, drop_host_of_root_or_registered, drop_host_unclear, drop_route_of, drop_route_scope, DropRoute};
use vellis_lib::terminal::session::{pane_ssh_host, pane_ssh_unclear_host, SpawnSpec, TerminalManager};
use vellis_lib::terminal::ssh_host::SshHost;
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};

const COMMAND_FILE: &str = "src/commands/terminal_remote_drop.rs";
const NEW_COMMANDS: [&str; 2] = ["terminal_send_drop", "terminal_send_local_drop"];
const LOCAL_ROOT: Option<&str> = Some("file:///Users/a/proj");

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req111c.rs と同じ形)
// ---------------------------------------------------------------------------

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

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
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

fn fn_body_opt(code: &str, name: &str) -> Option<String> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic))?;
    let params_open = code[start..].find('(')? + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{')? + params_close;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

fn fn_body(code: &str, name: &str) -> String {
    fn_body_opt(code, name).unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

/// `body` が呼ぶ関数(`name(`。`.name(` のメソッドは除く)のうち、`files` に定義のあるものの本文を足していく(深さ `depth`)。
/// `skip` の名前はたどらない。
fn reach(body: &str, files: &[&str], skip: &[&str], depth: usize) -> String {
    let code: String = files.iter().map(|f| code_of(f)).collect::<Vec<_>>().join("\n");
    let mut all = body.to_string();
    let mut frontier = body.to_string();
    let mut seen: Vec<String> = Vec::new();
    for _ in 0..depth {
        let mut next = String::new();
        let bytes = frontier.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
                let start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                let name = &frontier[start..i];
                let is_call = frontier[i..].starts_with('(');
                let is_method = start > 0 && bytes[start - 1] == b'.';
                // `Arc::new(`・`T::default(` などの作るだけの関数はたどらない(どこかの `fn new(` を拾わない)。
                let common = ["new", "default", "from", "clone", "into", "Ok", "Err", "Some"].contains(&name);
                if is_call && !is_method && !common && !skip.contains(&name) && !seen.iter().any(|s| s == name) {
                    seen.push(name.to_string());
                    if let Some(found) = fn_body_opt(&code, name) {
                        next.push('\n');
                        next.push_str(&found);
                    }
                }
            } else {
                i += 1;
            }
        }
        if next.is_empty() {
            break;
        }
        all.push_str(&next);
        frontier = next;
    }
    all
}

// ---------------------------------------------------------------------------
// PTY の上で本当に動かす道具(acceptance_req120_review.rs と同じ作り)
// ---------------------------------------------------------------------------

const PROMPT_TIMEOUT: Duration = Duration::from_secs(10);
const WAIT: Duration = Duration::from_secs(8);

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    _exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }
}

fn wait_until(timeout: Duration, mut f: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    f()
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    let base = std::env::vars().filter(|(k, _)| k != "PS1").chain(std::iter::once(("PS1".to_string(), "$ ".to_string())));
    terminal_env(base, &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

fn spawn_sh(mgr: &TerminalManager, owner: &str, cwd: &Path) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            owner,
            SpawnSpec { program: PathBuf::from("/bin/sh"), args: Vec::new(), cwd: cwd.to_path_buf(), env: sh_env(cwd), cols: 80, rows: 24 },
            Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn on a PTY");
    let cap = Capture { out, _exit: rx };
    assert!(wait_until(PROMPT_TIMEOUT, || cap.text().contains("$ ")), "the prompt appears: {:?}", cap.text());
    (id, cap)
}

/// `ssh` という名のシンボリックリンク(先は /bin/bash。ネットワークにはつながない)。bash には `-c` が旗(後ろはコマンドの文字と $0…)、
/// ssh の読み方では `-c` が値を取るので、`-c 'sleep 30; :' -p 2222 alice@mini` の接続先は alice@mini で `-p` が付く。
fn fake_ssh(dir: &Path) -> PathBuf {
    let link = dir.join("ssh");
    std::os::unix::fs::symlink("/bin/bash", &link).expect("symlink ssh -> /bin/bash");
    link
}

fn host(name: &str, user: Option<&str>) -> SshHost {
    SshHost { host: name.to_string(), user: user.map(str::to_string) }
}

/// 窓のセッションのタブ(番号 → 付けているセッションの id)と、選んでいるペイン(セッションの id → ペインの pid)。
struct Tabs {
    tabs: HashMap<u32, String>,
    active: HashMap<String, i32>,
}

impl Tabs {
    fn new(panes: &[(u32, &str, i32)]) -> Self {
        Tabs {
            tabs: panes.iter().map(|(tab, session, _)| (*tab, session.to_string())).collect(),
            active: panes.iter().map(|(_, session, pid)| (session.to_string(), *pid)).collect(),
        }
    }
    /// `drop_host_allowed` に足す分。
    fn foreground(&self) -> HashMap<u32, SshHost> {
        tmux_tab_ssh_hosts(&self.tabs, &self.active, &pane_ssh_host)
    }
    /// `drop_host_unclear` に足す分。
    fn unclear(&self) -> HashMap<u32, SshHost> {
        tmux_tab_ssh_hosts(&self.tabs, &self.active, &pane_ssh_unclear_host)
    }
    /// checked_host の決まり(要件120。変えない)を、この窓の tmux のタブの読みに当てたもの: Ok= 送る・Err= 断る。
    fn check(&self, target: &str, route: DropRoute, registered: &[String]) -> Result<(), String> {
        let unclear: Vec<SshHost> = self.unclear().into_values().collect();
        let (scope_root, scope_registered) = drop_route_scope(route, LOCAL_ROOT, registered);
        if drop_host_unclear(target, &unclear) && !drop_host_of_root_or_registered(target, scope_root, scope_registered) {
            return Err("unclear".to_string());
        }
        let foreground: Vec<SshHost> = self.foreground().into_values().collect();
        drop_host_allowed(target, LOCAL_ROOT, registered, &foreground).map(|_| ())
    }
}

fn temp() -> tempfile::TempDir {
    tempfile::Builder::new().prefix("vellis-req111e").tempdir().expect("tempdir")
}

// ===========================================================================
// 契約1 ③: 選んでいるペインの前面の ssh
// ===========================================================================

/// 1. 選んでいるペインの前面が `ssh work` → 窓が示すホストとして送れる。ssh が終わると手元のタブに戻る(示していないホスト)。
#[test]
fn ac120_1_the_ssh_in_front_of_a_tmux_tabs_pane_is_a_host_to_send_to() {
    let dir = temp();
    let ssh = fake_ssh(dir.path());
    let mgr = TerminalManager::new();
    let (id, cap) = spawn_sh(&mgr, "main", dir.path());
    let pane = mgr.shell_pid("main", id).expect("the pane's shell");
    let tabs = Tabs::new(&[(7, "$3", pane)]);
    assert_eq!(tabs.foreground(), HashMap::new(), "a waiting shell is not ssh: the tab is local");
    assert!(tabs.check("work", DropRoute::Foreground, &[]).is_err(), "nothing shows `work` yet");

    mgr.write("main", id, format!("'{}' -c 'sleep 30; :' work\n", ssh.display()).as_bytes()).expect("type");
    let want = HashMap::from([(7, host("work", None))]);
    assert!(wait_until(WAIT, || tabs.foreground() == want), "the pane's foreground ssh: {:?} / {:?}", tabs.foreground(), cap.text());
    assert_eq!(pane_ssh_unclear_host(pane), None, "its destination tells where it connects");
    assert_eq!(tabs.check("work", drop_route_of(Some("ssh")), &[]), Ok(()), "a drop on that tab goes to `work`");
    assert!(tabs.check("other", DropRoute::Foreground, &[]).is_err(), "no other host");

    mgr.write("main", id, b"\x03").expect("Control + C");
    assert!(wait_until(WAIT, || tabs.foreground().is_empty()), "local again once ssh ends: {:?}", tabs.foreground());
}

/// 2. `ssh -p 2222 alice@mini` は行き先が分からない: 見出しのホスト(pane_ssh_host)は出たまま、送りは断る。`mini` が登録済みでも、
///    印 `ssh`(③)なら断り、印 `tmux`(② 別のマシンの tmux のタブ)なら今のまま送れる。
#[test]
fn ac120_1_an_ssh_with_a_port_in_a_tmux_tabs_pane_is_refused_as_unclear() {
    let dir = temp();
    let ssh = fake_ssh(dir.path());
    let mgr = TerminalManager::new();
    let (with_port, cap) = spawn_sh(&mgr, "main", dir.path());
    let (plain, _cap2) = spawn_sh(&mgr, "main", dir.path());
    let pid = |id: u32| mgr.shell_pid("main", id).expect("the pane's shell");
    let tabs = Tabs::new(&[(1, "$1", pid(with_port)), (2, "$2", pid(plain))]);
    assert_eq!(tabs.unclear(), HashMap::new(), "waiting shells are not ssh");

    mgr.write("main", with_port, format!("'{}' -c 'sleep 30; :' -p 2222 alice@mini\n", ssh.display()).as_bytes()).expect("type");
    mgr.write("main", plain, format!("'{}' -c 'sleep 30; :' work\n", ssh.display()).as_bytes()).expect("type");
    let titles = HashMap::from([(1, host("mini", Some("alice"))), (2, host("work", None))]);
    assert!(wait_until(WAIT, || tabs.foreground() == titles), "both tabs keep their host for the title: {:?} / {:?}", tabs.foreground(), cap.text());
    assert_eq!(tabs.unclear(), HashMap::from([(1, host("mini", Some("alice")))]), "only the ssh with -p is unclear");

    let registered = vec!["alice@mini".to_string()];
    for reg in [&[][..], &registered[..]] {
        assert_eq!(tabs.check("alice@mini", DropRoute::Foreground, reg), Err("unclear".to_string()), "refused (registered: {reg:?})");
    }
    assert_eq!(tabs.check("alice@mini", DropRoute::Tmux, &registered), Ok(()), "a tab of the registered machine's tmux (②) is as before");
    assert_eq!(tabs.check("work", DropRoute::Foreground, &[]), Ok(()), "the other tab's plain ssh is still sent to");
}

/// 3. 前面が ssh でないペイン・無い pid・選んでいるペインの分からないセッションは、どちらの読みにも出ない(手元のまま)。
#[test]
fn ac120_1_a_tmux_tab_without_ssh_in_front_stays_local() {
    let dir = temp();
    let mgr = TerminalManager::new();
    let (id, _cap) = spawn_sh(&mgr, "main", dir.path());
    let pane = mgr.shell_pid("main", id).expect("the pane's shell");
    mgr.write("main", id, b"sleep 30\n").expect("type");
    assert!(wait_until(WAIT, || mgr.busy_of(id) == Some(true)), "sleep holds the foreground");
    assert_eq!((pane_ssh_host(pane), pane_ssh_unclear_host(pane)), (None, None), "sleep is not ssh");
    assert_eq!((pane_ssh_unclear_host(0), pane_ssh_unclear_host(-1), pane_ssh_unclear_host(i32::MAX)), (None, None, None), "no such process");
    let mut tabs = Tabs::new(&[(1, "$1", pane)]);
    tabs.tabs.insert(2, "$9".to_string());
    assert_eq!((tabs.foreground(), tabs.unclear()), (HashMap::new(), HashMap::new()));
    assert!(tabs.check("dev", DropRoute::Foreground, &[]).is_err(), "the window shows no such host");
}

// ===========================================================================
// 送りの command の配線(ソースの走査)
// ===========================================================================

/// `command` の本文と、そこから呼ぶ手伝いの関数の本文(空白なし)。
fn reached(command: &str) -> String {
    let body = fn_body(&code_of(COMMAND_FILE), command);
    squash(&reach(
        &body,
        &[COMMAND_FILE, "src/commands/terminal_ssh.rs", "src/commands/tmux.rs", "src/sessions.rs", "src/tmux/mod.rs"],
        &["caller", "send", "terminal_ssh_status", "tmux_tab_ssh_hosts"],
        5,
    ))
}

/// 4. 2 つの command の行き先の確かめは、窓のこの Mac の tmux のタブの選んでいるペインを、`pane_ssh_host`(示すホスト)と
///    `pane_ssh_unclear_host`(分からない ssh)の両方で見る。ふつうのターミナルの読み(要件107・120)は残る。
#[test]
fn ac120_1_both_commands_look_at_the_panes_of_the_windows_tmux_tabs() {
    for command in NEW_COMMANDS {
        let text = reached(command);
        for needle in [
            "local_tabs_of(",
            "list_active_pane_pids(",
            "tmux_tab_ssh_hosts(",
            "pane_ssh_host",
            "pane_ssh_unclear_host",
            "ssh_hosts_of(",
            "ssh_unclear_hosts_of(",
            "drop_host_unclear(",
            "drop_host_allowed(",
        ] {
            assert!(text.contains(needle), "{command}: the check of the host reaches `{needle}`");
        }
    }
}

/// 5. tmux を読めなかったことを「ssh は無い」と見なさない(登録済みの `dev` へ、`ssh -p 2222 dev` のタブのファイルを送ってしまう)。
#[test]
fn ac120_1_a_failed_read_of_tmux_is_not_taken_as_no_ssh() {
    for command in NEW_COMMANDS {
        let text = reached(command);
        assert!(text.contains("list_active_pane_pids("), "{command} reads the selected panes");
        for (at, _) in text.match_indices("list_active_pane_pids(") {
            let statement = text[at..].split(';').next().unwrap_or("");
            for swallow in ["unwrap_or_default()", ".unwrap_or(", ".unwrap_or_else(", ".ok()"] {
                assert!(!statement.contains(swallow), "{command}: a failure must reach the check, not be `{swallow}`: {statement}");
            }
        }
    }
}

/// 6. (見張り)ページから受けるものは増えない: 足してよいのは Rust の状態だけ。
#[test]
fn ac120_1_the_page_sends_nothing_more() {
    let code = squash(&code_of(COMMAND_FILE));
    for (command, own) in [("terminal_send_drop", &[][..]), ("terminal_send_local_drop", &["host:String", "paths:Vec<String>"][..])] {
        let open = code.find(&format!("fn{command}(")).expect("the command") + format!("fn{command}").len();
        let params = &code[open + 1..matching_close(&code, open)];
        // 状態の型の `<'_,X>` の中のカンマでは切らない。
        let mut depth = 0i32;
        let list: String = params
            .chars()
            .map(|c| {
                match c {
                    '<' | '(' => depth += 1,
                    '>' | ')' => depth -= 1,
                    ',' if depth == 0 => return '\n',
                    _ => {}
                }
                c
            })
            .collect();
        let from_page: Vec<&str> = list
            .lines()
            .filter(|p| !p.is_empty())
            .filter(|p| !["Window", "AppHandle", "State<", "Request<"].iter().any(|ty| p.split_once(':').is_some_and(|(_, t)| t.starts_with(ty))))
            .collect();
        assert_eq!(from_page, own, "{command}: what the page sends");
    }
}
