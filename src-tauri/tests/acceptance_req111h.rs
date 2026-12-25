//! 要件111 ステージ1 の見直し(/code-review 2 回目の指摘 1)の受け入れテスト — タブの中で tmux のセッションを切り替えたとき。
//! 正本= docs/requirements/req-120.md 契約1 の ③・判断の記録「行き先の分からない ssh」、docs/requirements/req-111.md 契約11(m)。
//! 切り替えないときの分は acceptance_req111e.rs(変えていない)。
//!
//! 場面: セッション A のタブで `ssh work` → 同じタブで Ctrl+b s から手元のセッション B へ → ファイルを落とす。送りの確かめも見出しも、
//! タブを開いたときのセッション(A)を見続けるので、画面に出ていない A の `work` へ送れてしまう(逆向きは手元のパスが接続先のシェルに入る)。
//!
//! ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
//! - `src/sessions.rs`(小さな読みを 1 つ。メソッドでなく関数。ソースの走査が追えるように):
//!   ```rust
//!   /// 窓 `owner` のこの Mac の tmux のタブ → そのタブの tmux のクライアントが今いるセッションの id。`list-clients` の
//!   /// `#{client_pid} #{session_id}` を端末の pid(`shell_pid`。ログインシェルが exec で tmux になるので同じ)に突き合わせる。
//!   /// 閉じたタブ(`shell_pid` が None)は入れない。クライアントが見つからないタブは None。tmux を読めなければ Err。
//!   /// タブが無ければ tmux を動かさず空。
//!   pub fn tmux_tabs_now(tmux: &TmuxState, owner: &str, shell_pid: &dyn Fn(u32) -> Option<i32>, client: &TmuxClient)
//!       -> Result<HashMap<u32, Option<String>>, String>;
//!   ```
//! - `src/commands/terminal_remote_drop.rs`: `pane_ssh_of(label, terminals, tmux)` を引数・答えはそのままで `pub` にし(`PaneSsh` と欄
//!   `hosts`・`unclear` も `pub`。`PaneSsh` に `Debug` を足す)、`local_tabs_of` の答えでなく `tmux_tabs_now` の答えを使う。
//!   読めないとき・今のセッションの分からない(None の)タブが 1 つでもあるときは `Err(UNCLEAR_HOST_MESSAGE)`
//! - `src/commands/terminal_ssh.rs` の `terminal_ssh_status`(見出し): 同じ `tmux_tabs_now` を `blocking(` の中で読み、分かったタブだけを
//!   `tmux_tab_ssh_hosts(` に渡す(分からないタブがあっても、ほかのタブの見出しは消さない)。窓に tmux のタブがあるかを先に
//!   `local_tabs_of` で見るのはよい(無い窓で tmux を探さないため)
//! - 新しい Tauri の command・ページからの引数は足さない
//!
//! ## 赤の源
//! `tmux_tabs_now` と pub の `pane_ssh_of` が無いので、このバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-23)
//! - 端末の pid と `#{client_pid}` は一致する(使い捨ての tmux 3.8a・ログインシェル zsh / bash / sh で確かめた。switch-client の後も pid は同じで
//!   session_id だけが変わる)。1 のテストがこの前提も見張る
//! - 分からないタブを Err でなく None にした: 新しいタブを開いた直後はクライアントがまだ付いていない。見出しの読みまで全部失敗にすると、
//!   タブを作るたびにほかのタブの見出しと行き先が消える。送りは断る(どのタブに落としたかを Rust は知らないので、窓の全部が分かるときだけ通す)
//!
//! 本物の tmux は、専用の `-S` のソケットを渡す包み(`Server`)だけを通して使う。利用者のサーバーには触れず、終わりに自分のサーバーだけを止める。
//! tmux が無い機械では、本物を使うケースは SKIP と書いて終わる。

use std::collections::HashMap;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::commands::terminal_remote_drop::pane_ssh_of;
use vellis_lib::sessions::{tmux_tab_ssh_hosts, tmux_tabs_now};
use vellis_lib::terminal::remote_drop::UNCLEAR_HOST_MESSAGE;
use vellis_lib::terminal::session::{pane_ssh_host, SpawnSpec, TerminalManager};
use vellis_lib::terminal::ssh_host::SshHost;
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};
use vellis_lib::tmux::{attach_args, tmux_clean_env, TmuxClient, TmuxState, TMUX_FALLBACK_PATHS};

const COMMAND_FILE: &str = "src/commands/terminal_remote_drop.rs";
const SSH_FILE: &str = "src/commands/terminal_ssh.rs";
const OWNER: &str = "main";
const WAIT: Duration = Duration::from_secs(15);

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req111e.rs と同じ形)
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
// 使い捨ての tmux
// ---------------------------------------------------------------------------

fn wait_until(mut f: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + WAIT;
    while Instant::now() < deadline {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    f()
}

fn script(path: &Path, text: &str) {
    std::fs::write(path, text).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 使い捨てのサーバーと、それだけを見る `TmuxState`・端末。`<dir>/tmux` は本物の tmux に `-S <dir>/s -f /dev/null` を付けて渡す包みで、
/// `<dir>/broken` がある間は `list-clients` だけが失敗する。
struct Server {
    // 端末(クライアント)→ サーバー(Drop)→ フォルダの順に片付ける。
    terminals: TerminalManager,
    state: TmuxState,
    client: TmuxClient,
    dir: tempfile::TempDir,
}

impl Server {
    /// tmux が無ければ None(SKIP)。
    fn start(test: &str) -> Option<Self> {
        let Some(real) = TMUX_FALLBACK_PATHS.iter().map(Path::new).find(|p| p.exists()) else {
            eprintln!("SKIP {test}: tmux is not installed ({TMUX_FALLBACK_PATHS:?})");
            return None;
        };
        // 短い置き場: ソケットのパスには長さの限りがある。
        let dir = tempfile::Builder::new().prefix("v111h").tempdir_in("/private/tmp").expect("tempdir");
        let d = dir.path().display();
        let wrapper = dir.path().join("tmux");
        script(
            &wrapper,
            &format!(
                "#!/bin/sh\nif [ -e '{d}/broken' ]; then case \"$*\" in *list-clients*) echo 'cannot answer' >&2; exit 1;; esac; fi\nexec '{}' -S '{d}/s' -f /dev/null \"$@\"\n",
                real.display()
            ),
        );
        // `TmuxState` が tmux を探すログインシェルの代わり: 包みの場所を答える。
        let shell = dir.path().join("login-shell");
        script(&shell, &format!("#!/bin/sh\necho '{}'\n", wrapper.display()));
        std::os::unix::fs::symlink("/bin/bash", dir.path().join("ssh")).expect("symlink ssh -> /bin/bash");
        let state = TmuxState::default();
        let found = state.tmux_path(|| shell.display().to_string());
        assert_eq!(found.as_deref(), Some(wrapper.as_path()), "test setup: only the throwaway server is ever asked");
        Some(Server { terminals: TerminalManager::new(), state, client: TmuxClient::new(wrapper, None), dir })
    }

    fn tmux(&self, args: &[&str]) -> String {
        let out = Command::new(self.dir.path().join("tmux"))
            .arg("-u")
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run the wrapper");
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// 新しいセッション(シェルだけ)の id。
    fn session(&self, name: &str) -> String {
        self.tmux(&["new-session", "-d", "-P", "-F", "#{session_id}", "-s", name, "/bin/sh"])
    }

    /// セッションのペインで `ssh <args>` を打つ(`ssh` は /bin/bash へのリンク。ネットワークにはつながない)。前面に出るまで待つ。
    fn type_ssh(&self, session: &str, args: &str) {
        let line = format!("'{}/ssh' -c 'sleep 60; :' {args}", self.dir.path().display());
        self.tmux(&["send-keys", "-t", session, "-l", &line]);
        self.tmux(&["send-keys", "-t", session, "Enter"]);
        let pid: i32 = self.tmux(&["display-message", "-p", "-t", session, "#{pane_pid}"]).parse().expect("pane pid");
        assert!(wait_until(|| pane_ssh_host(pid).is_some()), "test setup: ssh is in front of {session}");
    }

    fn spawn(&self, args: Vec<String>) -> u32 {
        let cwd = self.dir.path();
        let env = terminal_env(std::env::vars(), &TerminalEnvContext { cwd: &cwd.to_string_lossy(), app_version: "test" }, || FALLBACK_LANG.to_string());
        self.terminals
            .spawn(OWNER, SpawnSpec { program: "/bin/sh".into(), args, cwd: cwd.into(), env, cols: 80, rows: 24 }, Box::new(|_| {}), Box::new(|_| {}))
            .expect("spawn on a PTY")
    }

    /// `tmux_open` と同じに、ログインシェルの exec でセッションに付けたタブを開く。クライアントが付くまで待つ。
    fn open_tab(&self, session: &str) -> u32 {
        let id = self.spawn(attach_args(self.client.path(), None, session, false));
        self.state.register(OWNER, id, session);
        let pid = self.pid(id).expect("the tab's process").to_string();
        assert!(
            wait_until(|| self.tmux(&["list-clients", "-F", "#{client_pid}"]).lines().any(|l| l == pid)),
            "the tab's process ({pid}) is the tmux client: {:?}",
            self.tmux(&["list-clients", "-F", "#{client_pid} #{session_id}"])
        );
        id
    }

    fn pid(&self, tab: u32) -> Option<i32> {
        self.terminals.shell_pid(OWNER, tab).ok()
    }

    /// タブの中で Ctrl+b s から別のセッションを選ぶのと同じ。
    fn switch(&self, tab: u32, session: &str) {
        let pid = self.pid(tab).expect("the tab's process").to_string();
        let clients = self.tmux(&["list-clients", "-F", "#{client_pid} #{client_name}"]);
        let name = clients.lines().find_map(|l| l.split_once(' ').filter(|(p, _)| *p == pid)).expect("the tab's client").1;
        self.tmux(&["switch-client", "-c", name, "-t", session]);
    }

    fn now(&self) -> Result<HashMap<u32, Option<String>>, String> {
        tmux_tabs_now(&self.state, OWNER, &|id| self.pid(id), &self.client)
    }

    /// 送りの確かめが見るもの: (示すホスト, 分からない ssh)。
    fn sends_to(&self) -> Result<(Vec<SshHost>, Vec<SshHost>), String> {
        pane_ssh_of(OWNER, &self.terminals, &self.state).map(|p| (p.hosts, p.unclear))
    }

    fn break_reading(&self) {
        std::fs::write(self.dir.path().join("broken"), "").unwrap();
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.terminals.forget(OWNER);
        // 包みは `-S <自分のソケット>` でしか tmux を呼ばない。
        let _ = Command::new(self.dir.path().join("tmux")).arg("kill-server").stdin(Stdio::null()).stderr(Stdio::null()).status();
    }
}

fn host(name: &str) -> SshHost {
    SshHost { host: name.to_string(), user: None }
}

// ===========================================================================
// 読み(tmux_tabs_now)
// ===========================================================================

/// 1. タブのセッションは、開いたときのものでなく、そのタブのクライアントが今いるもの。ほかのタブ・閉じたタブ・ほかの窓には響かない。
#[test]
fn ac111_11_a_tabs_session_is_the_one_its_client_is_in_now() {
    let Some(s) = Server::start("a_tabs_session_is_the_one_its_client_is_in_now") else { return };
    let (a, b) = (s.session("a"), s.session("b"));
    let (moved, stays) = (s.open_tab(&a), s.open_tab(&a));
    s.state.register(OWNER, 9_999, &a); // 端末がもう無いタブ
    s.state.register("other-window", 1, &b);
    assert_eq!(s.now(), Ok(HashMap::from([(moved, Some(a.clone())), (stays, Some(a.clone()))])), "as they were opened");
    s.switch(moved, &b);
    assert_eq!(s.now(), Ok(HashMap::from([(moved, Some(b)), (stays, Some(a))])), "only the switched tab moved");
}

/// 2. 読めなければ Err。クライアントの見つからないタブは None で、ほかのタブの答えは残る。tmux のタブの無い窓は tmux を見ない。
#[test]
fn ac111_11_what_cannot_be_read_is_told_apart() {
    let Some(s) = Server::start("what_cannot_be_read_is_told_apart") else { return };
    let a = s.session("a");
    let known = s.open_tab(&a);
    let unknown = s.spawn(Vec::new()); // tmux でないシェル= クライアントがまだ付いていないタブ
    s.state.register(OWNER, unknown, &a);
    assert_eq!(s.now(), Ok(HashMap::from([(known, Some(a)), (unknown, None)])));
    s.break_reading();
    assert!(s.now().is_err(), "a failed list-clients is an error: {:?}", s.now());
    assert_eq!(tmux_tabs_now(&s.state, "no-tabs", &|_| None, &s.client), Ok(HashMap::new()), "a window without a tmux tab does not depend on tmux");
}

// ===========================================================================
// 送りの確かめ(pane_ssh_of)
// ===========================================================================

/// 3. 指摘の場面: A(ssh work)のタブを手元の B に切り替えると、`work` はもう窓が示すホストではない。戻すとまた示す。
#[test]
fn ac120_1_a_session_switched_away_from_is_not_sent_to() {
    let Some(s) = Server::start("a_session_switched_away_from_is_not_sent_to") else { return };
    let (a, b) = (s.session("a"), s.session("b"));
    s.type_ssh(&a, "work");
    let tab = s.open_tab(&a);
    assert_eq!(s.sends_to(), Ok((vec![host("work")], vec![])), "the session on the screen runs `ssh work`");
    s.switch(tab, &b);
    assert_eq!(s.sends_to(), Ok((vec![], vec![])), "`work` is no longer on the screen");
    s.switch(tab, &a);
    assert_eq!(s.sends_to(), Ok((vec![host("work")], vec![])), "back again");
}

/// 4. 逆向き: 手元の A から ssh 中の B へ切り替えると B の行き先を示し、行き先の分からない ssh(`-p`)のセッションなら分からない側に出る。
#[test]
fn ac120_1_the_session_switched_to_is_the_one_looked_at() {
    let Some(s) = Server::start("the_session_switched_to_is_the_one_looked_at") else { return };
    let (a, b, c) = (s.session("a"), s.session("b"), s.session("c"));
    s.type_ssh(&b, "work");
    s.type_ssh(&c, "-p 2222 dev");
    let tab = s.open_tab(&a);
    assert_eq!(s.sends_to(), Ok((vec![], vec![])), "a shell of this Mac");
    s.switch(tab, &b);
    assert_eq!(s.sends_to(), Ok((vec![host("work")], vec![])));
    s.switch(tab, &c);
    assert_eq!(s.sends_to(), Ok((vec![host("dev")], vec![host("dev")])), "`ssh -p 2222 dev` is unclear (and refused first)");
}

/// 5. 今のセッションが分からなければ断る: list-clients の失敗・クライアントの見つからないタブ。tmux のタブの無い窓は断らない。
#[test]
fn ac120_1_not_knowing_the_session_refuses_the_drop() {
    let Some(s) = Server::start("not_knowing_the_session_refuses_the_drop") else { return };
    let a = s.session("a");
    s.type_ssh(&a, "work");
    s.open_tab(&a);
    let unknown = s.spawn(Vec::new());
    s.state.register(OWNER, unknown, &a);
    assert_eq!(s.sends_to(), Err(UNCLEAR_HOST_MESSAGE.to_string()), "one tab's session is not known");
    s.state.forget_terminal(OWNER, unknown);
    assert_eq!(s.sends_to(), Ok((vec![host("work")], vec![])), "every tab is known");
    s.break_reading();
    assert_eq!(s.sends_to(), Err(UNCLEAR_HOST_MESSAGE.to_string()), "tmux does not tell the clients");
    assert!(pane_ssh_of("no-tabs", &s.terminals, &s.state).is_ok(), "a window without a tmux tab does not depend on tmux");
}

// ===========================================================================
// 見出し(契約11)と 2 つの呼び手の配線
// ===========================================================================

/// 6. 見出しの材料(`tmux_tabs_now` の分かったタブ → `tmux_tab_ssh_hosts`): 切り替えに付いていき、分からないタブがあってもほかのタブは残る。
#[test]
fn ac111_11_the_title_follows_the_switch_and_keeps_the_known_tabs() {
    let Some(s) = Server::start("the_title_follows_the_switch_and_keeps_the_known_tabs") else { return };
    let (a, b) = (s.session("a"), s.session("b"));
    s.type_ssh(&a, "work");
    let (moved, stays) = (s.open_tab(&a), s.open_tab(&a));
    let unknown = s.spawn(Vec::new());
    s.state.register(OWNER, unknown, &a);
    let titles = || {
        let tabs: HashMap<u32, String> = s.now().expect("read").into_iter().filter_map(|(tab, session)| Some((tab, session?))).collect();
        tmux_tab_ssh_hosts(&tabs, &s.client.list_active_pane_pids().expect("panes"), &pane_ssh_host)
    };
    assert_eq!(titles(), HashMap::from([(moved, host("work")), (stays, host("work"))]));
    s.switch(moved, &b);
    assert_eq!(titles(), HashMap::from([(stays, host("work"))]), "the switched tab shows a shell of this Mac");
}

/// 7. 送りの 2 つの command は `tmux_tabs_now` を通り、開いたときのセッション(`local_tabs_of`)を自分では見ない。
#[test]
fn ac120_1_both_send_commands_read_the_sessions_now() {
    let code = code_of(COMMAND_FILE);
    for command in ["terminal_send_drop", "terminal_send_local_drop"] {
        let text = squash(&reach(&fn_body(&code, command), &[COMMAND_FILE], &["caller", "send"], 4));
        assert!(text.contains("tmux_tabs_now("), "{command}: the check of the host reads the sessions the tabs are in now");
    }
    assert_eq!(squash(&fn_body(&code, "pane_ssh_of")).matches("tmux_tabs_now(").count(), 1, "read once, for both answers");
    assert!(!code.contains("local_tabs_of("), "the session a tab was opened on is not looked at here");
}

/// 8. 見出しも同じ読みを通る: async のスレッドの外(`blocking(`)で読み、`tmux_tab_ssh_hosts(` に開いたときのセッションを渡さない。
#[test]
fn ac111_11_terminal_ssh_status_reads_the_sessions_now() {
    let body = squash(&fn_body(&code_of(SSH_FILE), "terminal_ssh_status"));
    let at = |needle: &str| body.find(needle).unwrap_or_else(|| panic!("terminal_ssh_status calls `{needle}`: {body}"));
    let (blocking, now, hosts) = (at("blocking("), at("tmux_tabs_now("), at("tmux_tab_ssh_hosts("));
    assert!(blocking < now && now < hosts, "blocking( → tmux_tabs_now( → tmux_tab_ssh_hosts(: {body}");
    let given: String = body[hosts + "tmux_tab_ssh_hosts(".len()..].chars().skip_while(|c| *c == '&').take_while(|c| c.is_alphanumeric() || *c == '_').collect();
    let bound = [format!("let{given}="), format!("letmut{given}="), format!("let{given}:"), format!("letmut{given}:")]
        .iter()
        .filter_map(|l| body[..hosts].rfind(l.as_str()))
        .max();
    if let Some(bound) = bound {
        let statement = body[bound..].split(';').next().unwrap_or("");
        assert!(!statement.contains("local_tabs_of("), "`{given}` is the session a tab was opened on: {statement}");
    }
}
