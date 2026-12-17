//! 要件113 ステージ1 の受け入れテスト — 仕上げ 1 回目の判断 17(Rename Session… の答えを追従で待たせない・追従はその場で
//! `claude agents --json` を読み直してから判定する)。追従の条件そのもの(契約3 の ①〜④・判断 16・19 の ⑤⑥)は acceptance_req113b.rs。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req113c-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! ペインの中の `claude` は偽の台本(打たれた行をファイルに書く)。`claude agents --json` も偽の台本で、呼ばれたその時に、偽の claude が
//! 受けた最後の `/rename <名前>`(無ければ起動の名前)を `name` に、状態のファイルの中身を `status` にして出す(本物の Claude Code が
//! `/rename` で名前を変え、一覧に出るのと同じ流れ)。本物の claude・由谷の tmux・`~/.claude` には触れない。
//!
//! ## 実装への契約(test-writer 2026-12-15。implementer はこれに従う)
//! `vellis_lib::tmux::claude_rename` に足す:
//! ```ignore
//! pub fn spawn_follow_claude_rename<F>(
//!     client: TmuxClient,
//!     from: String,
//!     to: String,
//!     read_sessions: F,                       // その場で `claude agents --json` を読む。None = 読めない(何も送らない)
//!     parent_of: fn(i32) -> Option<i32>,       // 実物= agents::process::ppid_of
//! ) -> std::thread::JoinHandle<Vec<String>>
//! where F: FnOnce() -> Option<Vec<ClaudeSession>> + Send + 'static;
//! ```
//! - 別のスレッド(blocking の仕事)を立ててすぐ返す。呼んだ側のスレッドでは `read_sessions` も tmux も呼ばない
//! - そのスレッドで `read_sessions` を**1 回**呼び(=追従を判定するその時の一覧)、`Some(list)` なら
//!   `follow_claude_rename(&client, &from, &to, &ClaudeRenameInput { sessions: &list, parent_of: &parent_of })` を 1 回。
//!   `None` なら何もしない。答え(`JoinHandle` の値)は `follow_claude_rename` の答え(送ったペインの id)。`None` のときは空
//! - `commands::tmux::tmux_rename_session` は、改名(`rename_session_by_name(`)のあと、名前が変わったときに
//!   `spawn_follow_claude_rename(` を 1 回呼び、`JoinHandle` を待たずに(`.join(` しない)答えと `TMUX_SESSION_RENAMED_EVENT` を返す。
//!   改名の答えは追従の結果で変えない(判断 8)。`follow_claude_rename(` を直には呼ばない。`read_sessions` は
//!   `spawn_follow_claude_rename(…)` の引数の中で `read_claude_sessions_now(` を呼ぶ closure にする(呼ぶのは追従のスレッドの上)
//! - `crate::agents::read_claude_sessions_now(app: &AppHandle) -> Option<Vec<ClaudeSession>>`(新しい。`agents::state` に置いて
//!   `agents` から `pub use`): その場で `claude agents --json` を走らせて読む(`run_agents_json…` を呼ぶ。`claude` の場所と PATH は
//!   AgentsState の見つけ方のまま)。前に読んだ一覧(`sessions()`・`sessions_after_first_read(`・`last_published`)は使わない。
//!   走らない・読めないときは `None`。`commands::tmux` は `listed_claude_sessions` を使わなくなる(acceptance_req102.rs の
//!   `ac102_15_the_tmux_panel_of_req95_keeps_its_launch_menu_and_its_row` を同じ日に改めた)
//! - commands/tmux.rs の本文に `spawn(` を書かない(要件95 の ac95c が「改名は attach しない」を `spawn(` の不在で見ている)。
//!   スレッドを立てるのは `spawn_follow_claude_rename` の中(src/tmux/claude_rename.rs)
//!
//! ## 赤の源
//! `spawn_follow_claude_rename` が無いので、このファイルはコンパイルで赤。コンパイルが通った後の赤の理由: tmux_rename_session が
//! 前に読んだ一覧(`listed_claude_sessions`)を使い、改名と同じ blocking の中で追従を終えてから答える(ソースの走査)。
//!
//! ## 判断の記録(test-writer 2026-12-15)
//! - 「別の blocking のタスク」は `std::thread` のスレッドにした(`JoinHandle` で試験が終わりを待てる。tauri の spawn_blocking は
//!   Tauri の実行環境が要り、試験から待ちにくい)。tauri::async_runtime::spawn_blocking にしたい場合も、この関数の中で立てて、
//!   試験に返す値は `std::thread::JoinHandle` のままにする(中で待ち合わせる)
//! - 「改名の答えが追従を待たない」は、関数の側を「すぐ返る(読み手がゆっくりでも 0.5 秒未満)」で、command の側を「`.join(` が無い・
//!   追従は `spawn_follow_claude_rename` ごし」のソースの走査で見る(command は Tauri の窓が要り、試験から呼べない)
//! - A→B→C の続けた改名:
//!   ・1 つずつ(B の追従が終わり、Claude Code が B を受けてから C に改名)→ C の追従はその場の一覧で `name` = B を見て、C を送る
//!     (前に読んだ一覧の `name` = A では ④ に当たらず C が送られない、が判断 17 の M3)
//!   ・続けて(B の追従が動く前に C に改名)→ B の追従は `B` のセッションが無いので何も送らない(セッションは今 C)。C の追従は、
//!     その場の一覧の `name` が A(B を受けていない)で ④(`name` = 改名の前の tmux の名前 B)に当たらず、送らない。
//!     「C だけが判定される」= 途中の B を打たないこと、を固定し、送らない結果は契約3 の ④(1 回きり・追いかけない)どおりとして固定した
//! - 「古い一覧の idle で送らない」は、改名の前は idle(前に読んだ一覧なら送ってしまう)・追従のその時は busy、で見る

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::{parse_agents_json, run_agents_json, ClaudeSession};
use vellis_lib::tmux::claude_rename::spawn_follow_claude_rename;
// Issue #1073 の残り(2026-12-17・期待を変えない整理。根拠= #1073 の判断の記録 6): spawn_follow_claude_rename に 7 番目の引数(ペインのタイトルが
// 変わったときの知らせ)ができたので、ここでの呼び出しには何もしない `|_| {}` を足した。期待は変えない(acceptance_issue1073.rs が見る)。
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TmuxLaunch, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
const QUIET: Duration = Duration::from_millis(1500);
const PROMPT: char = '\u{276f}';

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

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

/// プロセスの親(本物の ps で)。
fn parent_of(pid: i32) -> Option<i32> {
    let out = Command::new("/bin/ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// 偽の claude: pid を `<dir>/pid` に書き、Claude Code に似た画面を出して、打たれた行を `<dir>/got` に足す。
fn fake_claude_script(dir: &Path) -> String {
    let pid_file = sh_quote(&dir.join("pid").to_string_lossy());
    let got = sh_quote(&dir.join("got").to_string_lossy());
    format!(
        "#!/bin/sh\nprintf '%s\\n' \"$$\" > {pid_file}.tmp && /bin/mv {pid_file}.tmp {pid_file}\n\
         printf '%s\\n' '\u{276f} earlier question' '  an earlier answer'\n\
         while :; do\n  printf '\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\u{276f} \\n\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\u{2500}\\n\\033[2A\\r\\033[2C'\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> {got}\ndone\n"
    )
}

/// 偽の `claude agents --json`: 呼ばれるたびに `<dir>/calls` に 1 行足し、その時の偽の claude の pid・名前(最後に受けた
/// `/rename <名前>`、無ければ `<dir>/start-name`)・状態(`<dir>/status`)で 1 要素の一覧を出す。
fn fake_agents_script(dir: &Path) -> String {
    let d = sh_quote(&dir.to_string_lossy());
    format!(
        "#!/bin/sh\nd={d}\nprintf 'x\\n' >> \"$d/calls\"\npid=$(/bin/cat \"$d/pid\")\nname=$(/bin/cat \"$d/start-name\")\n\
         if [ -f \"$d/got\" ]; then\n  last=$(/usr/bin/grep '^/rename ' \"$d/got\" | /usr/bin/tail -n 1)\n  \
         [ -n \"$last\" ] && name=${{last#/rename }}\nfi\nstatus=$(/bin/cat \"$d/status\")\n\
         printf '[{{\"kind\":\"interactive\",\"pid\":%s,\"sessionId\":\"%08d-1111-4111-8111-111111111111\",\"cwd\":\"/Users/someone/work/proj\",\
         \"startedAt\":1796600000000,\"name\":\"%s\",\"status\":\"%s\"}}]\\n' \"$pid\" \"$pid\" \"$name\" \"$status\"\n"
    )
}

struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

/// ペインで動く偽の claude 1 つと、その偽の `claude agents --json`。
struct Agent {
    dir: PathBuf,
    pid: i32,
    agents: PathBuf,
}

impl Agent {
    fn got(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.join("got")).map(|t| t.lines().map(str::to_string).collect()).unwrap_or_default()
    }

    fn calls(&self) -> usize {
        std::fs::read_to_string(self.dir.join("calls")).map(|t| t.lines().count()).unwrap_or(0)
    }

    fn set_status(&self, status: &str) {
        std::fs::write(self.dir.join("status"), status).unwrap();
    }

    /// その場で偽の `claude agents --json` を走らせて読む(実物の `read_claude_sessions_now` と同じ読み方)。
    fn reader(&self) -> impl FnOnce() -> Option<Vec<ClaudeSession>> + Send + 'static {
        let agents = self.agents.clone();
        move || run_agents_json(&agents, Duration::from_secs(5)).ok().and_then(|out| parse_agents_json(&out).ok())
    }
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, home, root) = (base.join("bin"), base.join("home"), base.join("proj"));
        for d in [&bin, &home, &root] {
            std::fs::create_dir_all(d).unwrap();
        }
        let path = sh_quote(&format!("{}:/usr/bin:/bin", bin.display()));
        let home_q = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("req113c-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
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

    fn last_prompt_line(&self, target: &str) -> Option<String> {
        let screen = self.raw(&["capture-pane", "-p", "-t", target]);
        screen.lines().map(str::trim).filter(|l| l.starts_with(PROMPT)).last().map(str::to_string)
    }

    fn session_of_pane(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{session_name}"])
    }

    /// 新しいセッション `name` を作り、そのシェルから偽の claude を `claude --name '<name>'` で起こす(Vellis が作ったセッションと同じ形)。
    /// 一覧の状態は `status`。(ペインの id, 偽の claude)。
    fn session_with_claude(&self, name: &str, status: &str) -> (String, Agent) {
        let dir = self.base().join(format!("agent-{name}"));
        std::fs::create_dir_all(&dir).unwrap();
        let bin = self.base().join("bin").join("claude");
        let agents = dir.join("claude-agents");
        write_script(&agents, &fake_agents_script(&dir));
        std::fs::write(dir.join("start-name"), name).unwrap();
        std::fs::write(dir.join("status"), status).unwrap();
        let program = dir.join("claude-in-pane");
        write_script(&program, &fake_claude_script(&dir));
        let id = self.client.create_session(name, &self.base().join("proj"), TmuxLaunch::Shell).expect("new-session");
        let pane = self.raw(&["display-message", "-p", "-t", &id, "#{pane_id}"]);
        // ペインのシェルの PATH にある `claude` は、このセッションの偽の claude を起こす。
        let _ = std::fs::remove_file(&bin);
        write_script(&bin, &format!("#!/bin/sh\nexec {} \"$@\"\n", sh_quote(&program.to_string_lossy())));
        self.raw(&["send-keys", "-t", &pane, "-l", &format!("claude --name '{name}'")]);
        self.raw(&["send-keys", "-t", &pane, "Enter"]);
        assert!(wait_until(WAIT, || dir.join("pid").is_file()), "test setup: claude started in {name}");
        let pid: i32 = std::fs::read_to_string(dir.join("pid")).unwrap().trim().parse().expect("a pid");
        assert!(wait_until(WAIT, || self.last_prompt_line(&pane).as_deref() == Some("\u{276f}")), "test setup: the input of {name} is drawn");
        assert_eq!(parent_of(pid), Some(self.raw(&["display-message", "-p", "-t", &pane, "#{pane_pid}"]).parse().unwrap()), "test setup");
        (pane, Agent { dir, pid, agents })
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req113c-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

// ---------------------------------------------------------------------------
// 判断 17 追従は別のスレッドで、その場の一覧で
// ---------------------------------------------------------------------------

#[test]
fn ac113_3_the_follow_returns_at_once_and_reads_the_list_on_its_own_thread() {
    let server = FakeTmux::start("async");
    let (pane, claude) = server.session_with_claude("s-async", "idle");
    let to = server.client.rename_session_by_name("s-async", "async-2").expect("rename-session");

    let caller = std::thread::current().id();
    let read_on: Arc<Mutex<Option<std::thread::ThreadId>>> = Arc::new(Mutex::new(None));
    let seen = read_on.clone();
    let read = claude.reader();
    let slow_reader = move || {
        *seen.lock().unwrap() = Some(std::thread::current().id());
        // `claude agents --json` は遅いことがある(数秒)。
        std::thread::sleep(Duration::from_millis(1500));
        read()
    };
    let t0 = Instant::now();
    let handle = spawn_follow_claude_rename(server.client.clone(), "s-async".into(), to.clone(), slow_reader, parent_of, |_| {}, |_| {});
    let took = t0.elapsed();
    assert!(took < Duration::from_millis(500), "it returns at once, not after the follow ({took:?})");
    assert_eq!(claude.calls(), 0, "the agents list is not read before it returns");
    assert_eq!(claude.got(), Vec::<String>::new(), "nothing is typed before it returns");

    let typed = handle.join().expect("the follow's thread ends");
    assert_eq!(typed, vec![pane.clone()], "the answer is the panes typed into");
    assert_ne!(*read_on.lock().unwrap(), Some(caller), "the list is read on the follow's own thread");
    assert!(read_on.lock().unwrap().is_some(), "the list is read");
    assert_eq!(claude.calls(), 1, "`claude agents --json` is read once, for this follow");
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "typed");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec![format!("/rename {to}")], "once");
}

#[test]
fn ac113_3_an_idle_read_before_the_rename_does_not_count() {
    // 改名の前に読めば idle(前に読んだ一覧なら送ってしまう)。追従のその時には作業中 → 送らない。
    let server = FakeTmux::start("stale");
    let (pane, claude) = server.session_with_claude("s-stale", "idle");
    let before = claude.reader()().expect("the list read before the rename");
    assert!(before.iter().any(|s| s.pid == Some(claude.pid)), "test setup: listed");
    claude.set_status("busy");
    let to = server.client.rename_session_by_name("s-stale", "stale-2").expect("rename-session");
    let typed = spawn_follow_claude_rename(server.client.clone(), "s-stale".into(), to.clone(), claude.reader(), parent_of, |_| {}, |_| {})
        .join()
        .expect("the follow's thread ends");
    assert_eq!(typed, Vec::<String>::new(), "busy when the follow runs: nothing");
    assert_eq!(claude.calls(), 2, "the follow read the list itself (once), after the one read before");
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), Vec::<String>::new());
    assert_eq!(server.session_of_pane(&pane), "stale-2", "the tmux name changes all the same");
}

#[test]
fn ac113_3_no_list_means_nothing_is_typed() {
    let server = FakeTmux::start("nolist");
    let (pane, claude) = server.session_with_claude("s-nolist", "idle");
    let to = server.client.rename_session_by_name("s-nolist", "nolist-2").expect("rename-session");
    let typed = spawn_follow_claude_rename(server.client.clone(), "s-nolist".into(), to, || None, parent_of, |_| {}, |_| {}).join().expect("ends");
    assert_eq!(typed, Vec::<String>::new());
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), Vec::<String>::new(), "no list (claude not found / the read failed): nothing");
    assert_eq!(server.session_of_pane(&pane), "nolist-2");
}

#[test]
fn ac113_3_renames_one_after_another_each_follow_sees_the_name_claude_code_took() {
    // A→B のあと(Claude Code が B を受けてから)B→C: C の追従はその場の一覧で name = B を見て、C を送る。
    let server = FakeTmux::start("abc");
    let (pane, claude) = server.session_with_claude("abc-a", "idle");
    let b = server.client.rename_session_by_name("abc-a", "abc-b").expect("rename A→B");
    let typed = spawn_follow_claude_rename(server.client.clone(), "abc-a".into(), b.clone(), claude.reader(), parent_of, |_| {}, |_| {}).join().expect("ends");
    assert_eq!(typed, vec![pane.clone()]);
    assert!(wait_until(WAIT, || claude.got() == vec!["/rename abc-b".to_string()]), "test setup: Claude Code took B: {:?}", claude.got());
    assert!(wait_until(WAIT, || server.last_prompt_line(&pane).as_deref() == Some("\u{276f}")), "test setup: the input is empty again");

    let c = server.client.rename_session_by_name("abc-b", "abc-c").expect("rename B→C");
    let typed = spawn_follow_claude_rename(server.client.clone(), b.clone(), c.clone(), claude.reader(), parent_of, |_| {}, |_| {}).join().expect("ends");
    assert_eq!(typed, vec![pane.clone()], "C is typed too");
    assert!(wait_until(WAIT, || claude.got().len() == 2), "typed: {:?}", claude.got());
    std::thread::sleep(QUIET);
    assert_eq!(claude.got(), vec!["/rename abc-b".to_string(), "/rename abc-c".to_string()]);
}

// 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (c)・契約4): 条件 ④ がなくなったので、続けた改名の
// 最後の名前 C は送られる。前= `second` が空・届いた行が無い(C の追従は name が A のままで ④ に当たり送らない)。
// 後= `second` が C のペイン・届いた行は `/rename q-c` の 1 回だけ。途中の B を打たないこと・A→B の追従が何も送らないことは変えない。
#[test]
fn ac113_3_two_quick_renames_never_type_the_name_in_between() {
    // A→B→C を続けて(B の追従が動く前に C)。途中の B は打たない(セッションは今 C)。C の追従は、その場の一覧の name が A のままでも
    // (要件116 で ④ をなくした)ほかの条件がそろうので C を 1 回送る。
    let server = FakeTmux::start("quick");
    let (pane, claude) = server.session_with_claude("q-a", "idle");
    let b = server.client.rename_session_by_name("q-a", "q-b").expect("rename A→B");
    let c = server.client.rename_session_by_name(&b, "q-c").expect("rename B→C");
    let first = spawn_follow_claude_rename(server.client.clone(), "q-a".into(), b.clone(), claude.reader(), parent_of, |_| {}, |_| {});
    let second = spawn_follow_claude_rename(server.client.clone(), b.clone(), c.clone(), claude.reader(), parent_of, |_| {}, |_| {});
    let (first, second) = (first.join().expect("ends"), second.join().expect("ends"));
    assert!(wait_until(WAIT, || !claude.got().is_empty()), "C is typed (要件116: ④ is gone)");
    std::thread::sleep(QUIET);
    let got = claude.got();
    assert!(!got.iter().any(|l| l == "/rename q-b"), "the name in between is never typed: {got:?}");
    assert_eq!(first, Vec::<String>::new(), "A→B: the session is no longer named B");
    assert_eq!(second, vec![pane.clone()], "B→C: the last name is typed, whatever name Claude Code has (要件116 契約4)");
    assert_eq!(got, vec!["/rename q-c".to_string()], "only the last name, once");
    assert_eq!(server.session_of_pane(&pane), "q-c");
}

// ---------------------------------------------------------------------------
// 判断 17 配線(ソース走査)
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

fn fn_body(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

#[test]
fn ac113_3_the_rename_command_answers_without_waiting_and_the_follow_reads_the_list_anew() {
    let code = code_of("src/commands/tmux.rs");
    let body = fn_body(&code, "tmux_rename_session");
    let rename = body.find("rename_session_by_name(").expect("the rename stays in rename_session_by_name");
    let spawn = body.find("spawn_follow_claude_rename(").unwrap_or_else(|| panic!("the follow runs on its own thread (判断 17): {body}"));
    assert!(rename < spawn, "after the rename: {body}");
    assert_eq!(body.matches("follow_claude_rename(").count(), 1, "only through spawn_follow_claude_rename, once: {body}");
    assert!(!body.contains(".join("), "the answer does not wait for the follow: {body}");
    let args_open = spawn + "spawn_follow_claude_rename".len();
    let args = &body[args_open..=matching_close(&body, args_open)];
    assert!(args.contains("read_claude_sessions_now("), "the list is read anew, on the follow's thread (inside its arguments): {args}");
    assert_eq!(body.matches("read_claude_sessions_now(").count(), 1, "{body}");
    for stale in ["listed_claude_sessions(", "sessions_after_first_read(", ".sessions()", "last_published"] {
        assert!(!body.contains(stale), "no list read before (`{stale}`): {body}");
    }
    assert!(body.contains("TMUX_SESSION_RENAMED_EVENT"), "every window is still told (要件95 契約14 の 5)");

    let state = code_of("src/agents/state.rs");
    let now = fn_body(&state, "read_claude_sessions_now");
    assert!(now.contains("run_agents_json"), "it runs `claude agents --json` now: {now}");
    for stale in ["sessions_after_first_read(", ".sessions()", "last_published", "listed_claude_sessions("] {
        assert!(!now.contains(stale), "not the list read before (`{stale}`): {now}");
    }
    let module = code_of("src/tmux/claude_rename.rs");
    assert!(module.contains("fn spawn_follow_claude_rename"), "src/tmux/claude_rename.rs defines it");
}
