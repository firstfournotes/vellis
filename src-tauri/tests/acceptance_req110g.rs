//! 要件110 ステージ2(リモートの行の End Session…)の見直し 1 回目(コミット 0ce16103)で直すと決めた 3 つの受け入れテスト
//! (docs/requirements/req-110.md 契約3・7・9・AC-110-7・判断の記録ステージ2 の 7・20。土台のテスト= acceptance_req110e.rs・
//! acceptance_req110f.rs。前からあるテストの期待は変えていない)。
//!
//! 本物の ssh・sshd・claude・tmux は動かさない。マシンの読みは手で書いた `REMOTE_COMMAND` の出力。`claude rm` の決まった形のコマンドは
//! `/bin/sh -c` で、一時の HOME に置いた偽の claude と偽の rc(`.zshrc`)に当てる。
//!
//! ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
//!
//! ### 1. ssh の root の窓: 押した時にマシンが読めなければ、その 1 行(code-review 1)
//! 今は `commands/agent_panel.rs` の `remote_row_of` が読みの失敗を `.ok()?` で捨て、「行が無い」と同じ `None` になる。
//! ```ignore
//! // src-tauri/src/agent_panel/end.rs
//! /// 契約7・9: ssh の root の窓の行を引いた答え(`remote_row_of` の値)から計画を作る。
//! /// - Ok(Some((read, row))) → `remote_end_plan(&row, &read)`
//! /// - Ok(None)(読めたが、その key の行はもう無い)→ None(今までどおり `Nothing`)
//! /// - Err(failure) → `Some(RemoteEndPlan::Refuse { text: remote_failure_line(host, &failure) })`(Agents の窓と同じ)
//! pub fn ssh_root_end_plan(
//!     host: &str,
//!     looked_up: Result<Option<(Arc<RemotePanelRead>, AgentRow)>, RemoteFailure>,
//! ) -> Option<RemoteEndPlan>;
//! // src-tauri/src/commands/agent_panel.rs(読みの失敗を捨てない)
//! pub(super) async fn remote_row_of(..) -> Result<Option<(Arc<RemotePanelRead>, AgentRow)>, RemoteFailure>;
//! ```
//! - `commands/agent_end.rs` の `end_ssh_root_row` は `ssh_root_end_plan(&host, remote_row_of(..).await)` を `end_remote_row(` に渡す
//! - 押して開く側(`open_ssh_root_row`)の答えは変えない: 読めない・行が無いは今までどおり `AgentPanelOpen::Nothing`
//!   (acceptance_req108b.rs の `ac108_9_l1_…` が `remote_row_of(` のすぐ後の `AgentPanelOpen::Nothing` を見る)
//!
//! ### 2. tmux の行は、押した時の読みに同じ key の tmux の行があるときだけペインを閉じる(code-review 2)
//! `remote_end_plan` の `Origin::Tmux` の枝: `read.rows` に `key` が同じで `Origin::Tmux` の行が無ければ
//! `Refuse { AGENT_PANE_NOT_FOUND_MESSAGE }`。あれば今までどおり(pid の親をたどったペイン)。引数と型は変えない。
//!
//! ### 3. `claude rm` のコマンドの `exec 3>&1` は `login_path_prelude!` の後ろ(code-review 4)
//! `REMOTE_CLAUDE_RM_BODY`(src-tauri/src/agent_panel/remote.rs)。rc が起こした常駐プロセスが fd 3(ssh の標準出力)を受け継がないように。
//!
//! ## 赤の源(実装の前)
//! - `ssh_root_end_plan` が無いので、このファイルはコンパイルで赤(未実装)
//! - コンパイルが通ったあとも、2 は `ClosePane` の計画ができて kill-pane が動く・3 は出力が閉じない・1 の配線の走査は `.ok()?` が残る、で赤
//!
//! ## 判断の記録(test-writer 2026-12-23。推奨の案で書いた)
//! 1. **読みに行が無い tmux の行の答えは「ペインが見つからない」の 1 行**(`Nothing` でなく `AGENT_PANE_NOT_FOUND_MESSAGE`): Agents の窓には
//!    まだその行が見えていて押せたので、何も起きない理由を出す(契約7「ペインが無くなっていたときは 1 行で知らせて取り直す」。手元の
//!    「行の pid がもうその端末にいない」と同じ扱い)。前からの acceptance_req110e.rs の `ac110_7_a_tmux_row_without_a_pane_…`
//!    (読みに無い pid 9999 の tmux の行 → この 1 行)とも合う。手元の「行が消えていた → Nothing」は、窓の一覧からも消えた key のとき
//!    (リモートでは `remote_row_host` が None)のまま
//! 2. **1 の失敗の扱いを純粋な関数に分ける**: command は AppHandle が要りテストから呼べないので、引いた答え → 計画を `pub fn` にして
//!    振る舞いで確かめ、command がそれを通ることは走査で見る
//! 3. **3 は実際に動かして確かめる**: 偽の `.zshrc` が fd 0〜2 だけを切り離した `sleep` を残す。コマンドが終わったあと、その `sleep` が
//!    生きているうちに出力が閉じる(EOF)ことを見る。sshd がチャネルを閉じる条件と同じ。並びの走査も 1 本置く
//! 4. **3 のログインシェルは zsh**(macOS の既定): macOS の `/bin/sh`・`/bin/bash`(3.2)は対話のログインシェル(`-ilc`)として始まるとき
//!    fd 3〜19 を閉じるので、直す前でも緑になり確かめにならない。zsh・dash・ksh は fd 3 を受け継ぐ(2026-12-23 に手元で実測)

use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::end::{
    remote_end_plan, remote_failure_line, run_remote_end_plan_once, ssh_root_end_plan, AgentEndAnswer, EndingTargets, RemoteEndPlan,
};
use vellis_lib::agent_panel::remote::{
    parse_remote_claude_rm, remote_claude_rm_command, remote_panel_read_with_panes, RemoteMachine, RemotePanelRead, RemoteTmuxFacts,
};
use vellis_lib::agent_panel::AGENT_PANE_NOT_FOUND_MESSAGE;
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::agents::table::{AgentRow, Origin};

const HOST: &str = "mini";
const ROOT: &str = "/home/someone/w/proj";
const NOW: u64 = 1_797_100_000_000;

const MONTHLY_ID: &str = "7a7b7c7d";
const TMUX_SERVER: i32 = 2340;
const PANE_EDITOR: i32 = 2360; // editor: 利用者のペイン。エージェントはいない
const PANE_DEV: i32 = 2362; // dev: Claude Code(2380)のペイン
const CLAUDE_PID: i32 = 2380;

// ===========================================================================
// helpers: 手で書いた REMOTE_COMMAND の出力(acceptance_req110f.rs と同じ形)
// ===========================================================================

fn ps(pid: i32, ppid: i32, comm: &str, args: &str) -> String {
    format!("{pid:>5} {ppid:>5} {comm:<15} {args}\n")
}

/// マシンの読み。`agent`= Claude Code(CLAUDE_PID)が一覧にいるか。`process`= ps の CLAUDE_PID の行。
fn read_with(agent: bool, process: &str) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let mut sessions = vec![format!(
        r#"{{"id": "{MONTHLY_ID}", "cwd": "{ROOT}", "kind": "background", "startedAt": 1796328000000, "sessionId": "sid-{MONTHLY_ID}", "name": "monthly", "state": "idle"}}"#
    )];
    if agent {
        sessions.push(format!(
            r#"{{"id": "i1", "pid": {CLAUDE_PID}, "cwd": "{ROOT}", "kind": "interactive", "startedAt": 1796328100000, "sessionId": "sid-i1", "name": "fix-tests", "status": "busy"}}"#
        ));
    }
    let mut out = String::from("__VELLIS_REMOTE_BEGIN__\n__VELLIS_CLAUDE__ /home/someone/.local/bin/claude\n");
    out.push_str("__VELLIS_SEARCHED__ /usr/bin:/bin:/home/someone/.local/bin\n__VELLIS_HOME__ /home/someone\n__VELLIS_VERSION__ \n");
    out.push_str(&format!("__VELLIS_AGENTS_BEGIN__\n[\n{}\n]\n__VELLIS_AGENTS_END__ 0\n", sessions.join(",\n")));
    out.push_str("__VELLIS_STDERR_BEGIN__\n__VELLIS_STDERR_END__\n__VELLIS_PS_BEGIN__\n");
    out.push_str(&ps(1, 0, "launchd", "/sbin/launchd"));
    out.push_str(&ps(TMUX_SERVER, 1, "tmux", "tmux new-session -d -s editor"));
    out.push_str(&ps(PANE_EDITOR, TMUX_SERVER, "zsh", "-zsh"));
    out.push_str(&ps(PANE_DEV, TMUX_SERVER, "zsh", "-zsh"));
    out.push_str(process);
    out.push_str("__VELLIS_PS_END__\n__VELLIS_TMUX_BEGIN__\n");
    out.push_str(&format!("{PANE_EDITOR}\teditor\t{ROOT}\tAlis4.local\n{PANE_DEV}\tdev\t{ROOT}\tAlis4.local\n"));
    out.push_str("__VELLIS_TMUX_END__\n__VELLIS_TMUX_READ__\n__VELLIS_ROOTS_BEGIN__\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n");
    let (read, tmux) = remote_panel_read_with_panes(HOST, &out, NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{out}"));
    (Arc::new(read), tmux)
}

/// 窓が前に見たときのマシン: Claude Code が dev のペインで動いている。
fn earlier_read() -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    read_with(true, &ps(CLAUDE_PID, PANE_DEV, "claude", "claude"))
}

/// 押した時のマシン(再起動のあとなど): Claude Code はもう一覧に無く、同じ pid を editor のペインの vim が使っている。
fn read_with_the_pid_reused() -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let (read, tmux) = read_with(false, &ps(CLAUDE_PID, PANE_EDITOR, "vim", "vim notes.md"));
    assert_eq!(read.agent_pane_pid(CLAUDE_PID), Some(PANE_EDITOR), "test setup: the pid now runs under another pane");
    assert!(read.rows.iter().all(|row| row.key != tmux_key()), "test setup: no agent row of that key");
    (read, tmux)
}

fn tmux_key() -> String {
    format!("remote:{HOST}:pid:{CLAUDE_PID}")
}

/// 窓の一覧に残っている tmux の行。
fn shown_tmux_row() -> AgentRow {
    let (read, _) = earlier_read();
    let row = read.rows.iter().find(|row| row.key == tmux_key()).expect("test setup: the tmux row").clone();
    assert!(matches!(row.origin, Origin::Tmux { .. }), "test setup: a tmux row: {:?}", row.origin);
    row
}

fn pane_not_found() -> RemoteEndPlan {
    RemoteEndPlan::Refuse { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(future)
}

/// 偽のマシン: いつも同じ読みを答え、動かされたコマンドを控えるだけ(何も動かさない)。
struct Machine {
    read: (Arc<RemotePanelRead>, RemoteTmuxFacts),
    commands: Mutex<Vec<String>>,
}

impl Machine {
    fn new(read: (Arc<RemotePanelRead>, RemoteTmuxFacts)) -> Machine {
        Machine { read, commands: Mutex::new(Vec::new()) }
    }

    fn end(&self, plan: &RemoteEndPlan) -> AgentEndAnswer {
        block_on(run_remote_end_plan_once(self, HOST, plan, &EndingTargets::default()))
    }

    /// 動かされたコマンドの 1 行目(`vl_pid='…'`・`vl_id='…'`)。
    fn ran(&self) -> Vec<String> {
        self.commands.lock().unwrap().iter().map(|c| c.lines().next().unwrap_or_default().to_string()).collect()
    }
}

impl RemoteMachine for Machine {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        Ok(self.read.clone())
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.commands.lock().unwrap().push(command.to_string());
        Ok(String::new())
    }
}

// ===========================================================================
// 1. ssh の root の窓: 読めなかったことは 1 行で伝える(契約7・判断の記録ステージ2 の 7)
// ===========================================================================

/// 読みの失敗は、Agents の窓と同じ 1 行の Notice(`Nothing` ではない)。マシンでは何も動かさない。
#[test]
fn ac110_7g1_an_unreadable_machine_is_told_in_one_line_in_an_ssh_roots_window() {
    let failures = [
        RemoteFailure::Unreachable("ssh: connect to host mini port 22:\nConnection refused".into()),
        RemoteFailure::AuthFailed,
        RemoteFailure::TimedOut,
        RemoteFailure::ClaudeNotFound { searched: "/usr/bin:/bin".into() },
        RemoteFailure::Unreadable("no end mark".into()),
    ];
    for failure in failures {
        let line = remote_failure_line(HOST, &failure);
        let plan = ssh_root_end_plan(HOST, Err(failure.clone()));
        assert_eq!(plan, Some(RemoteEndPlan::Refuse { text: line.clone() }), "{failure:?}");
        let machine = Machine::new(earlier_read());
        assert_eq!(machine.end(&plan.unwrap()), AgentEndAnswer::Notice { text: line }, "{failure:?}");
        assert_eq!(machine.ran(), Vec::<String>::new(), "{failure:?}: nothing runs on the machine");
    }
}

/// 読めたときは今までどおり: 行が無い → 計画なし(`Nothing`)。行がある → `remote_end_plan` の計画。
#[test]
fn ac110_7g1_a_row_no_longer_there_still_answers_nothing_and_a_listed_one_is_planned() {
    assert_eq!(ssh_root_end_plan(HOST, Ok(None)), None, "the machine was read and the row is gone");
    let (read, _) = earlier_read();
    for row in &read.rows {
        let planned = remote_end_plan(row, &read);
        assert!(planned.is_some(), "test setup: {} is planned", row.key);
        assert_eq!(ssh_root_end_plan(HOST, Ok(Some((read.clone(), row.clone())))), planned, "{}", row.key);
    }
}

/// 配線(走査): `remote_row_of` は読みの失敗を捨てず、`end_ssh_root_row` はその答えを `ssh_root_end_plan(` に渡す。
#[test]
fn ac110_7g1_the_command_does_not_drop_the_failure_to_read() {
    let look_up = fn_body(&code_of("src/commands/agent_panel.rs"), "remote_row_of");
    assert!(!look_up.contains(".ok()"), "remote_row_of tells a failure to read from a row that is gone: {look_up}");
    let end = fn_body(&code_of("src/commands/agent_end.rs"), "end_ssh_root_row");
    for needle in ["remote_row_of(", "ssh_root_end_plan("] {
        assert!(end.contains(needle), "end_ssh_root_row reaches `{needle}`: {end}");
    }
    assert!(!end.contains(".ok()"), "end_ssh_root_row does not drop the failure: {end}");
}

// ===========================================================================
// 2. tmux の行: 押した時の読みに同じ key の tmux の行があるときだけペインを閉じる
// ===========================================================================

/// Agents の窓の古い一覧の行の pid が、押した時には無関係のペインのプロセスに使い回されている → そのペインを閉じる計画を作らず、
/// マシンでは何も動かさない(「ペインが見つからない」の 1 行)。
#[test]
fn ac110_7g2_a_pid_reused_under_another_pane_closes_nothing() {
    let row = shown_tmux_row();
    let machine = Machine::new(read_with_the_pid_reused());
    let plan = remote_end_plan(&row, &machine.read.0).expect("a line for the row still shown");
    let answer = machine.end(&plan);
    assert_eq!(machine.ran(), Vec::<String>::new(), "no kill-pane of a pane that is not the agent's (plan {plan:?})");
    assert_eq!(plan, pane_not_found());
    assert_eq!(answer, AgentEndAnswer::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() });
}

/// 同じ key の行があっても tmux の行でなければ閉じない。同じ key の tmux の行があれば、今までどおりそのペインを閉じる計画。
#[test]
fn ac110_7g2_only_a_tmux_row_of_the_same_key_in_the_read_closes_its_pane() {
    let row = shown_tmux_row();
    let (read, _) = earlier_read();
    let close = RemoteEndPlan::ClosePane { pid: CLAUDE_PID, pane_pid: PANE_DEV };
    assert_eq!(remote_end_plan(&row, &read), Some(close), "the row is still there: its pane");

    let mut elsewhere = (*read).clone();
    for listed in elsewhere.rows.iter_mut().filter(|listed| listed.key == row.key) {
        listed.origin = Origin::Other { tty: None };
    }
    assert_eq!(remote_end_plan(&row, &elsewhere), Some(pane_not_found()), "the same key, no longer a tmux row");

    let mut gone = (*read).clone();
    gone.rows.retain(|listed| listed.key != row.key);
    assert_eq!(remote_end_plan(&row, &gone), Some(pane_not_found()), "no row of that key");
}

// ===========================================================================
// 3. claude rm のコマンド: rc が残した常駐プロセスが出力を開いたままにしない
// ===========================================================================

/// 偽の claude: 引数を `$HOME/log` に 1 行。
const FAKE_CLAUDE: &str = "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$HOME/log\"\nexit 0\n";

/// 偽の rc: PATH を足し、標準の 3 つだけを切り離した常駐プロセスを残す(pid を控える)。
const RC_WITH_A_DAEMON: &str = r#"PATH="$HOME/.local/bin:$PATH"
export PATH
/bin/sleep 120 </dev/null >/dev/null 2>&1 &
echo "$!" >> "$HOME/daemons"
"#;

/// 偽の rc が残したプロセス(このテストが起こしたものだけ)を、終わりに必ず止める。
struct Daemons(PathBuf);

impl Daemons {
    fn pids(&self) -> Vec<String> {
        std::fs::read_to_string(&self.0).unwrap_or_default().lines().map(str::to_string).collect()
    }

    fn signal(signal: &str, pid: &str) -> bool {
        Command::new("/bin/kill").args([signal, pid]).stderr(Stdio::null()).status().is_ok_and(|s| s.success())
    }
}

impl Drop for Daemons {
    fn drop(&mut self) {
        for pid in self.pids() {
            Self::signal("-TERM", &pid);
        }
    }
}

/// コマンドが終わったら、rc の常駐プロセスが生きていても出力はすぐ閉じる(sshd はそれまでチャネルを閉じない)。
#[test]
fn ac110_7g3_a_daemon_left_by_the_rc_files_does_not_hold_the_output_of_claude_rm() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("claude"), FAKE_CLAUDE).unwrap();
    std::fs::set_permissions(bin.join("claude"), std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::write(home.join(".zshrc"), RC_WITH_A_DAEMON).unwrap();
    let daemons = Daemons(home.join("daemons"));

    let mut child = Command::new("/bin/sh")
        .arg("-c")
        .arg(remote_claude_rm_command(MONTHLY_ID).unwrap())
        .env_clear()
        .env("HOME", &home)
        .env("ZDOTDIR", &home)
        .env("SHELL", "/bin/zsh") // 判断 4
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .current_dir(&home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut out = String::new();
        let _ = stdout.read_to_string(&mut out);
        let _ = tx.send(out);
    });
    let started = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if started.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            let _ = child.wait();
            panic!("the fixed command ended on its own within 60 s");
        }
        std::thread::sleep(Duration::from_millis(20));
    }

    // 終わったあとから数える(重いマシンでコマンド自体が遅くても、判定は変わらない)。
    let closed = rx.recv_timeout(Duration::from_secs(5));
    let left = daemons.pids();
    assert!(!left.is_empty(), "test setup: the rc file left a process");
    assert!(left.iter().all(|pid| Daemons::signal("-0", pid)), "test setup: that process still lives: {left:?}");
    let out = closed.expect("the output closes once the command ended, though a process of the rc files still lives");
    assert_eq!(parse_remote_claude_rm(HOST, &out), Ok(()), "{out}");
    assert_eq!(std::fs::read_to_string(home.join("log")).unwrap_or_default(), format!("rm {MONTHLY_ID}\n"), "claude rm ran once");
}

/// 並び(走査): 標準出力の写し(`exec 3>`)を作るのは、ログインシェルを動かし終えたあと。
#[test]
fn ac110_7g3_the_copy_of_the_output_is_made_after_the_login_shell_ran() {
    let command = remote_claude_rm_command(MONTHLY_ID).unwrap();
    let shell_ends = command.rfind("__VELLIS_PATH_END__").expect("login_path_prelude! is in the command");
    if let Some(copy) = command.find("exec 3>") {
        assert!(copy > shell_ends, "`exec 3>` comes after login_path_prelude! (byte {copy} < {shell_ends})");
    }
}

// ===========================================================================
// helpers: 走査
// ===========================================================================

fn code_of(rel: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    let src = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {rel}: {e}"));
    src.lines().filter(|line| !line.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
}

/// `fn <name>(` の本体(波括弧の中)。
fn fn_body(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name} must exist"));
    let open = at + code[at..].find('{').unwrap();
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
    panic!("unbalanced braces in fn {name}");
}
