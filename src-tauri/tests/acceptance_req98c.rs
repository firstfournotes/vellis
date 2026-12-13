//! 要件98 ステージ2 周回3(仕上げのレビューの直し A)の受け入れテスト — リモートの tmux の一覧の見張り
//! (docs/requirements/req-98.md 契約13「1 回の上限 15 秒・前の実行が終わる前に次を始めない」をリモートの側でも・契約17)。
//!
//! reviewer の A: 要件94 の `REMOTE_COMMAND` は tmux の呼び出しを `vl_twd`(既定 2 秒)の見張りで包み、止まった tmux とその子に
//! TERM を送る。要件98 の `REMOTE_TMUX_COMMAND` にはそれが無く、答えない tmux がリモートに残る(exec のチャネルは 15 秒で
//! 打ち切られても、ssh の pty の無い子は sshd が止めない)。ここでは要件94 の AC-94-22 と同じ作りで、sshd を使わず `/bin/sh -c` で
//! 決まったコマンドを、眠り続ける偽の tmux に対して動かす。
//!
//! **実装の前に赤になる理由**: `REMOTE_TMUX_COMMAND` に見張りが無い(偽の tmux が 40 秒眠る間コマンドが終わらない・
//! `__VELLIS_TMUX_TIMED_OUT__` の印が無い)。`parse_remote_tmux_output` が印を「tmux が答えなかった」と読まない。
//! このファイルは今の実装でコンパイルが通る(新しい定数は字面とソースの走査で見る)。
//!
//! ## implementer への契約(test-writer 決定 2026-12-10)
//! ```rust
//! // src-tauri/src/tmux/remote.rs
//! pub const REMOTE_TMUX_MARK_TIMED_OUT: &str = "__VELLIS_TMUX_TIMED_OUT__";   // `<印> <秒>`
//! ```
//! - `REMOTE_TMUX_COMMAND` は 2 つの tmux の呼び出し(`list-sessions`・`list-panes -a`)を、要件94 の `vl_twd` と同じ形の見張りで包む。
//!   秒数は要件94 の `REMOTE_TMUX_WATCHDOG_SECS`(2)と `REMOTE_TMUX_WATCHDOG_ENV`(`VELLIS_TMUX_WATCHDOG_SECS`)をそのまま使い、
//!   コマンドの中では `${VELLIS_TMUX_WATCHDOG_SECS:-2}` と書く(環境変数は短くする口だけ。ホスト名も設定の値も入らないのは今までどおり)
//! - 打ち切ったら、その tmux とその子(子孫)に TERM を送り、標準出力のパイプを握ったまま残さない(コマンドが自分で終わる)。
//!   一度打ち切ったら、残りの tmux の呼び出しはしない。節(SESSIONS・PANES)は空で出し、`__VELLIS_TMUX_PANES_END__` の後・
//!   `__VELLIS_TMUX_LIST_END__` の前に `__VELLIS_TMUX_TIMED_OUT__ <秒>` の 1 行を出す
//! - `parse_remote_tmux_output` はその印があれば(値が 1 以上の数のとき)`Err(RemoteFailure::Unreadable("tmux did not answer within <秒> s."))`。
//!   値が数でない・印が別の場所にあるときは、ほかの壊れた出力と同じく Unreadable(文は問わない)
//! - 失敗の 1 行は `remote_tmux_failure_message` のまま → `Could not read tmux sessions on <host>. tmux did not answer within 2 s.`。
//!   `remote_tmux_phase_of` は CantRead(つながってはいる)
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 打ち切りは TimedOut ではなく Unreadable にする。TimedOut の文は要件94 の `Timed out after 15 s.`(接続ごとの上限)で、
//!   Can't connect に読まれる。tmux が答えないのはつながった後のことで、15 秒でもないので、Can't read sessions と理由の 1 行で知らせる
//! - 見張りの秒数と環境変数の名前は要件94 の tmux の見張り(issue #963 で足したもの)を使い回す(同じ考えの数を 2 つ持たない)
//! - 答えない tmux の試験は環境変数を渡さず既定の 2 秒で動かす(本番と同じ条件。issue #963 の試験と同じ)

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::remote::{RemoteFailure, REMOTE_TMUX_WATCHDOG_ENV, REMOTE_TMUX_WATCHDOG_SECS};
use vellis_lib::agents::table::RemotePhase;
use vellis_lib::agents::REMOTE_RUN_TIMEOUT;
use vellis_lib::tmux::remote::{
    parse_remote_tmux_output, remote_tmux_failure_message, remote_tmux_phase_of, REMOTE_TMUX_COMMAND, REMOTE_TMUX_MARK_BEGIN,
    REMOTE_TMUX_MARK_END, REMOTE_TMUX_MARK_HOME, REMOTE_TMUX_MARK_PANES_BEGIN, REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_PATH,
    REMOTE_TMUX_MARK_SESSIONS_BEGIN, REMOTE_TMUX_MARK_SESSIONS_END,
};
use vellis_lib::tmux::{LIST_PANES_FORMAT, LIST_SESSIONS_FORMAT};

/// 打ち切りの印(`REMOTE_TMUX_MARK_TIMED_OUT` の値。定数が無いうちもこのファイルがコンパイルできるよう字面で持ち、
/// 定数の宣言はソースの走査で見る)。
const TIMED_OUT_MARK: &str = "__VELLIS_TMUX_TIMED_OUT__";

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn remote_rs() -> String {
    std::fs::read_to_string(manifest_dir().join("src/tmux/remote.rs")).unwrap_or_default()
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

struct ShRun {
    stdout: Option<String>,
    elapsed: Duration,
    finished_on_its_own: bool,
}

/// `/bin/sh -c REMOTE_TMUX_COMMAND` の 1 回(sshd 無し)。偽の tmux は `$HOME/.local/bin`、`.profile` で PATH の先頭。
/// `TMUX_TMPDIR` も一時フォルダにし、万一本物の tmux が見つかっても既定のサーバーに届かないようにする。
/// `deadline` を過ぎたら sh を止めて帰る(残った子が stdout のパイプを握っていると EOF は来ない → None)。
fn run_listing(home: &Path, fake_tmux: &str, extra_env: &[(&str, &str)], deadline: Duration) -> ShRun {
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), fake_tmux).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    let sock = home.join("sock");
    std::fs::create_dir_all(&sock).unwrap();
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(REMOTE_TMUX_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &sock)
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in extra_env {
        command.env(k, v);
    }
    let started = Instant::now();
    let mut child: Child = command.spawn().expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    std::thread::spawn(move || {
        let mut sink = Vec::new();
        let _ = stderr.read_to_end(&mut sink);
    });
    let mut finished_on_its_own = false;
    while started.elapsed() < deadline {
        if child.try_wait().unwrap().is_some() {
            finished_on_its_own = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    if !finished_on_its_own {
        let _ = child.kill();
        let _ = child.wait();
    }
    let remaining = deadline.saturating_sub(started.elapsed()).max(Duration::from_secs(3));
    let stdout = rx.recv_timeout(remaining).ok();
    ShRun { stdout, elapsed: started.elapsed(), finished_on_its_own }
}

fn alive(pid: i32) -> bool {
    unsafe { libc::kill(pid, 0) == 0 }
}

fn gone_within(pid: i32, grace: Duration) -> bool {
    let until = Instant::now() + grace;
    while Instant::now() < until {
        if !alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    !alive(pid)
}

fn read_pid(path: &Path) -> i32 {
    let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("the fake tmux did not write {}: {e}", path.display()));
    text.trim().parse::<i32>().unwrap_or_else(|e| panic!("not a pid in {}: {text:?} ({e})", path.display()))
}

/// `which` の呼び出しで 40 秒眠る(その子も)偽の tmux。ほかの呼び出しは空で答える。
fn hanging_tmux(which: &str) -> String {
    format!(
        "#!/bin/sh\n\
         [ \"$1\" = \"-u\" ] && shift\n\
         echo \"$1\" >> \"$HOME/calls\"\n\
         if [ \"$1\" = \"{which}\" ]; then\n\
           echo $$ > \"$HOME/tmux.pid\"\n\
           sleep 40 &\n\
           echo $! > \"$HOME/child.pid\"\n\
           wait\n\
           exit 7\n\
         fi\n\
         exit 0\n"
    )
}

/// 答えない tmux の 1 回を確かめる(要件94 AC-94-22 の (a)(b)(c))。
fn assert_hanging_call_is_cut(which: &str) {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let run = run_listing(&home, &hanging_tmux(which), &[], Duration::from_secs(25));
    let mut problems: Vec<String> = Vec::new();
    if !run.finished_on_its_own {
        problems.push(format!("(a) the command did not finish on its own within 25 s (the fake tmux sleeps 40 s in {which}; the watchdog is {REMOTE_TMUX_WATCHDOG_SECS} s)"));
    }
    if run.elapsed > Duration::from_secs(12) {
        problems.push(format!("(a) stdout's EOF took {:?}: the run must end well within {REMOTE_RUN_TIMEOUT:?}", run.elapsed));
    }
    let tmux_pid = read_pid(&home.join("tmux.pid"));
    let child_pid = read_pid(&home.join("child.pid"));
    if !gone_within(tmux_pid, Duration::from_secs(3)) {
        problems.push(format!("(b) the fake tmux (pid {tmux_pid}) is still alive after the run"));
        unsafe {
            libc::kill(tmux_pid, libc::SIGKILL);
        }
    }
    if !gone_within(child_pid, Duration::from_secs(3)) {
        problems.push(format!("(b) the fake tmux's child `sleep 40` (pid {child_pid}) is still alive after the run: TERM must reach the children too"));
        unsafe {
            libc::kill(child_pid, libc::SIGKILL);
        }
    }
    if which == "list-sessions" {
        let calls = std::fs::read_to_string(home.join("calls")).unwrap_or_default();
        if calls.lines().any(|l| l == "list-panes") {
            problems.push(format!("once cut off, the rest of the listing is not run (calls: {calls:?})"));
        }
    }
    match &run.stdout {
        None => problems.push("(c) no stdout (EOF never came)".into()),
        Some(stdout) => {
            if !stdout.lines().any(|l| l.trim_end() == format!("{TIMED_OUT_MARK} {REMOTE_TMUX_WATCHDOG_SECS}")) {
                problems.push(format!("(c) the output has no `{TIMED_OUT_MARK} {REMOTE_TMUX_WATCHDOG_SECS}` line\n--- stdout ---\n{stdout}"));
            }
            match parse_remote_tmux_output(stdout) {
                Err(RemoteFailure::Unreadable(reason)) if reason == format!("tmux did not answer within {REMOTE_TMUX_WATCHDOG_SECS} s.") => {}
                other => problems.push(format!("(c) the cut-off run must read as Unreadable(tmux did not answer …), not {other:?}\n--- stdout ---\n{stdout}")),
            }
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// 決まった形の 1 回の出力(打ち切りの印を `extra_before_end` で足す)。
fn output_with(sessions: &[&str], panes: &[&str], extra_before_end: &str) -> String {
    let mut s = format!("{REMOTE_TMUX_MARK_BEGIN}\n{REMOTE_TMUX_MARK_PATH} /usr/bin/tmux\n{REMOTE_TMUX_MARK_HOME} /home/me\n{REMOTE_TMUX_MARK_SESSIONS_BEGIN}\n");
    for l in sessions {
        s.push_str(l);
        s.push('\n');
    }
    s.push_str(&format!("{REMOTE_TMUX_MARK_SESSIONS_END}\n{REMOTE_TMUX_MARK_PANES_BEGIN}\n"));
    for l in panes {
        s.push_str(l);
        s.push('\n');
    }
    s.push_str(&format!("{REMOTE_TMUX_MARK_PANES_END}\n{extra_before_end}{REMOTE_TMUX_MARK_END}\n"));
    s
}

// ---------------------------------------------------------------------------
// 1. 定数と走査
// ---------------------------------------------------------------------------

#[test]
fn ac98_13_the_listing_wraps_tmux_in_the_watchdog_of_req94() {
    assert!(Duration::from_secs(REMOTE_TMUX_WATCHDOG_SECS) < REMOTE_RUN_TIMEOUT, "the watchdog is shorter than the 15 s run limit");
    let command: &'static str = REMOTE_TMUX_COMMAND;
    let default = format!("${{{REMOTE_TMUX_WATCHDOG_ENV}:-{REMOTE_TMUX_WATCHDOG_SECS}}}");
    assert!(command.contains(&default), "the command reads its watchdog as `{default}` (the default written in, the env var only to shorten it)");
    assert!(command.contains(TIMED_OUT_MARK), "the command tells a cut-off with {TIMED_OUT_MARK}");
    assert!(command.contains("kill"), "the watchdog stops the tmux that did not answer");
    assert!(command.contains(LIST_SESSIONS_FORMAT) && command.contains(LIST_PANES_FORMAT), "still the same two listings");
    let code = remote_rs();
    assert!(
        code.contains(&format!("pub const REMOTE_TMUX_MARK_TIMED_OUT: &str = \"{TIMED_OUT_MARK}\";")),
        "src/tmux/remote.rs declares REMOTE_TMUX_MARK_TIMED_OUT"
    );
}

// ---------------------------------------------------------------------------
// 2. 読む側: 打ち切りの印は「tmux が答えなかった」(Can't read sessions)
// ---------------------------------------------------------------------------

#[test]
fn ac98_13_the_cut_off_mark_reads_as_tmux_did_not_answer() {
    let cut = output_with(&[], &[], &format!("{TIMED_OUT_MARK} 2\n"));
    match parse_remote_tmux_output(&cut) {
        Err(RemoteFailure::Unreadable(reason)) => assert_eq!(reason, "tmux did not answer within 2 s."),
        other => panic!("a cut-off listing is Unreadable(tmux did not answer within 2 s.), got {other:?}"),
    }
    let failure = RemoteFailure::Unreadable("tmux did not answer within 2 s.".to_string());
    let words = remote_tmux_failure_message("work", &failure);
    assert_eq!(words, "Could not read tmux sessions on work. tmux did not answer within 2 s.");
    assert_eq!(remote_tmux_phase_of("work", &failure), RemotePhase::CantRead { reason: words }, "connected, but tmux did not answer: Can't read sessions");

    // 読めた行があっても、打ち切られた一覧は使わない(途中までの一覧を本物として出さない)
    let partial = output_with(&["$1\tmain\t/home/me\t0\t100"], &[], &format!("{TIMED_OUT_MARK} 2\n"));
    match parse_remote_tmux_output(&partial) {
        Err(RemoteFailure::Unreadable(reason)) => assert_eq!(reason, "tmux did not answer within 2 s."),
        other => panic!("a partial listing that was cut off is not used, got {other:?}"),
    }
    // 値が数でない印は、ほかの壊れた出力と同じく読めない
    assert!(matches!(parse_remote_tmux_output(&output_with(&[], &[], &format!("{TIMED_OUT_MARK} soon\n"))), Err(RemoteFailure::Unreadable(_))));
    // 印の無い出力は今までどおり読める
    assert!(parse_remote_tmux_output(&output_with(&["$1\tmain\t/home/me\t0\t100"], &[], "")).is_ok());
}

// ---------------------------------------------------------------------------
// 3. 実際に動かす(sshd 無し): 答えない tmux を既定の見張りで止める
// ---------------------------------------------------------------------------

#[test]
fn ac98_13_a_hanging_list_sessions_is_killed_with_its_child_and_reads_as_unreadable() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    assert_hanging_call_is_cut("list-sessions");
}

#[test]
fn ac98_13_a_hanging_list_panes_is_killed_with_its_child_and_reads_as_unreadable() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    assert_hanging_call_is_cut("list-panes");
}

/// 見張りの眠りが標準出力を握らない: 8 秒の見張りでも、答える tmux の 1 回は 8 秒を待たずに終わり、印は出ない。
#[test]
fn ac98_13_a_normal_run_is_not_held_by_the_watchdog() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let fake = "#!/bin/sh\n\
                [ \"$1\" = \"-u\" ] && shift\n\
                case \"$1\" in\n\
                  list-sessions) printf '$1\\tmain\\t%s\\t0\\t100\\n' \"$HOME\" ;;\n\
                  list-panes) printf '$1\\t%s\\t1\\t1\\tzsh\\n' \"$HOME\" ;;\n\
                esac\n\
                exit 0\n";
    let run = run_listing(&home, fake, &[(REMOTE_TMUX_WATCHDOG_ENV, "8")], Duration::from_secs(25));
    assert!(run.finished_on_its_own, "a normal run finishes");
    assert!(run.elapsed < Duration::from_secs(6), "stdout's EOF came after {:?}: the watchdog's own sleep must not hold the pipe", run.elapsed);
    let stdout = run.stdout.expect("stdout");
    assert!(!stdout.contains(TIMED_OUT_MARK), "the watchdog did not fire: no mark\n--- stdout ---\n{stdout}");
    let read = parse_remote_tmux_output(&stdout).unwrap_or_else(|e| panic!("a normal run reads: {e:?}\n--- stdout ---\n{stdout}"));
    assert_eq!(read.sessions.len(), 1);
    assert_eq!(read.panes.len(), 1);
}
