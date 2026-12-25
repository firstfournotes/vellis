//! Issue #1139(不具合): ログインシェルの rc が残した常駐プロセスが標準出力を握ったままだと、`login_path_prelude!`
//! (src-tauri/src/agents/remote.rs)の `$( )` が閉じず、それを使うコマンドがすべて見張りの時間まで待つ。
//! 受け入れテスト。正本= Issue #1139 の本文。読みの作りは決めない(振る舞いだけを見る)。
//!
//! 判定するもの(外側のシェルは /bin/sh と、あれば /bin/dash・/bin/bash・/bin/zsh):
//! - 常駐プロセスが標準出力を握って生きているうちに、prelude を使う 5 つのコマンド(`REMOTE_COMMAND`・`REMOTE_TMUX_COMMAND`・
//!   セッションを作る・終える・ペインを選ぶ)が終わり、出力も閉じる。ログインシェルの PATH にしかない claude・tmux が見つかる
//! - `-ilc` が PATH を出さずに終わるときも同じ(`-lc` の PATH、それもなければコマンド自身の PATH を使う)
//! - 接続先の `sed` が 1 行先を読んでから処理する作り(BusyBox・toybox)でも同じ
//! - 常駐プロセスのないマシンで読める PATH は今までと同じ(rc が印の前後に何か出力していても)
//! - 一時ファイルを作らない
//!
//! 赤の源(実装の前): 上の 3 つは `$( )` が閉じず、`LIMIT` で止める。下の 2 つは今の振る舞いの固定で、実装の前から緑。
//!
//! 本物の ssh・claude・tmux・HOME には触れない。HOME は一時フォルダ、ログインシェル・claude・tmux は偽物。PATH が読めなかったときに
//! 本物の tmux に届かないよう、コマンド自身の PATH の先頭にも別の偽物(おとり)を置き、`TMUX_TMPDIR` も一時フォルダにする。
#![cfg(unix)]

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::remote::{parse_remote_pane_selection, remote_select_pane_command, RemotePaneSelection};
use vellis_lib::agents::remote::{parse_remote_output, REMOTE_COMMAND, REMOTE_MARK_END};
use vellis_lib::tmux::remote::{
    parse_remote_tmux_output, parse_remote_tmux_run, remote_kill_session_command, remote_new_session_command,
    RemoteTmuxRun, REMOTE_TMUX_COMMAND,
};
use vellis_lib::tmux::TmuxLaunch;

/// コマンドが終わるまで待つ時間。ふつうは 1 秒もかからない。常駐プロセス(120 秒)よりずっと短い。
const LIMIT: Duration = Duration::from_secs(20);

/// ログインシェルの PATH にだけあるフォルダ(空白と ASCII でない文字も、そのまま読めること)。
const LOGIN_BIN: &str = "ログイン only/bin";
/// コマンド自身の PATH にだけあるフォルダ(おとりの claude・tmux)。
const OUTER_BIN: &str = "outer/bin";

/// 標準出力だけを握った常駐プロセスを残す(標準入力と標準エラーは切り離す)。pid を控える。
const LEAVE_A_DAEMON: &str = "/bin/sleep 120 </dev/null 2>/dev/null &\necho \"$!\" >> \"$HOME/daemons\"\n";

/// 偽の claude: 空の一覧。
const FAKE_CLAUDE: &str = "#!/bin/sh\n[ \"$1 $2\" = 'agents --json' ] || exit 1\necho '[]'\n";

/// 偽の tmux(`-u <サブコマンド> …` で呼ばれる): 呼ばれ方を控え、見本を返す。
const FAKE_TMUX: &str = r##"#!/bin/sh
shift
echo "$*" >> "$HOME/tmux-calls"
case "$1" in
  list-sessions) printf '$1\twork\t/w\t0\t1700000000\n' ;;
  list-panes)
    case "$*" in
      *session_name*) printf '4242\twork\t/w\ttitle\n' ;;
      *pane_current_path*) printf '$1\t/w\t1\t1\ttitle\n' ;;
      *pane_id*) echo '4242 %7' ;;
    esac ;;
  new-session) echo '$9' ;;
esac
"##;

/// `sed` の代役: BusyBox・toybox のように、次の行か入力の終わりが来るまで、読んだ行を処理しない(`$` のために最後の行かを先に知る)。
/// 1 行遅らせて本物の `sed` に渡すだけなので、どの呼び方でも結果は本物と同じ。遅らせる側は背景に置き、本物が `q` で終われば代役も
/// すぐ終わる(入力がまだ開いていても待たない)。詰まるのは、先読みが次の行を待つときだけ。
const LOOKAHEAD_SED: &str = r#"#!/bin/sh
one_line_late() {
  IFS= read -r held || { printf '%s' "$held"; return; }
  while IFS= read -r next; do
    printf '%s\n' "$held" || return
    held=$next
  done
  printf '%s\n%s' "$held" "$next"
}
exec 3<&0
{ one_line_late <&3 3<&- & } | /usr/bin/sed "$@" 3<&-
"#;

fn write_script(path: &Path, text: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, text).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 偽のログインシェル(`$SHELL -ilc <script>` で呼ばれる): `rc` のあとで PATH を決めて `<script>` を動かし、`logout` で終わる。
fn login_shell(rc: &str, logout: &str) -> String {
    format!("#!/bin/sh\n{rc}\nPATH=\"$HOME/{LOGIN_BIN}:/usr/bin:/bin\"\nexport PATH\nshift\neval \"$1\"\n{logout}\n")
}

/// 偽のログインシェルが残したプロセス(控えた pid だけ)。テストの終わりに、失敗したときも止める。
struct Daemons(PathBuf);

impl Daemons {
    fn pids(&self) -> Vec<i32> {
        std::fs::read_to_string(&self.0).unwrap_or_default().lines().filter_map(|line| line.trim().parse().ok()).filter(|pid| *pid > 1).collect()
    }

    fn all_alive(&self) -> bool {
        self.pids().iter().all(|pid| unsafe { libc::kill(*pid, 0) == 0 })
    }
}

impl Drop for Daemons {
    fn drop(&mut self) {
        for pid in self.pids() {
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
    }
}

/// 接続先に見立てた一時の HOME。`daemons` は `_dir` より先に drop される(控えのファイルがまだある)。
struct Machine {
    daemons: Daemons,
    home: PathBuf,
    _dir: tempfile::TempDir,
}

impl Machine {
    fn new(login_shell: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        write_script(&home.join(LOGIN_BIN).join("claude"), FAKE_CLAUDE);
        write_script(&home.join(LOGIN_BIN).join("tmux"), FAKE_TMUX);
        write_script(&home.join(OUTER_BIN).join("claude"), "#!/bin/sh\nexit 1\n");
        write_script(&home.join(OUTER_BIN).join("tmux"), "#!/bin/sh\nexit 1\n");
        write_script(&home.join("login-shell"), login_shell);
        std::fs::create_dir(home.join("tmp")).unwrap();
        Machine { daemons: Daemons(home.join("daemons")), home, _dir: dir }
    }

    /// `<shell> -c <command>` を sshd のように(端末なしで)動かし、標準出力を返す。`LIMIT` までに終わらなければ、
    /// 起こしたプロセスのグループごと止めて Err。
    fn run(&self, shell: &str, command: &str) -> Result<String, String> {
        let mut child = Command::new(shell)
            .arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("SHELL", self.home.join("login-shell"))
            .env("PATH", format!("{}/{OUTER_BIN}:/usr/bin:/bin", self.home.display()))
            .env("TERM", "dumb")
            // UTF-8 の環境でも、文字として読めないバイトで止まらないこと。
            .env("LC_ALL", "en_US.UTF-8")
            .env("TMPDIR", self.home.join("tmp"))
            .env("TMUX_TMPDIR", &self.home)
            // 重いマシンで見張りが偽の claude・tmux を止めないように延ばす。
            .env("VELLIS_WATCHDOG_SECS", "60")
            .env("VELLIS_TMUX_WATCHDOG_SECS", "60")
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .map_err(|e| format!("spawn {shell}: {e}"))?;
        let mut stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut out = Vec::new();
            let _ = stdout.read_to_end(&mut out);
            let _ = tx.send(String::from_utf8_lossy(&out).into_owned());
        });
        let started = Instant::now();
        while child.try_wait().unwrap().is_none() {
            if started.elapsed() > LIMIT {
                // まだ wait していないので、この番号は自分の子のグループのまま。
                unsafe { libc::killpg(child.id() as i32, libc::SIGKILL) };
                let _ = child.wait();
                return Err(format!("the command did not finish within {} s", LIMIT.as_secs()));
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        rx.recv_timeout(Duration::from_secs(5)).map_err(|_| "the command ended but its output did not close within 5 s".to_string())
    }

    /// [`Machine::run`] に加えて、残ったプロセスが終わりまで生きていたこと。
    fn run_beside_a_daemon(&self, shell: &str, command: &str) -> Result<String, String> {
        let out = self.run(shell, command)?;
        check(!self.daemons.pids().is_empty(), || "test setup: the login shell left no process".to_string())?;
        check(self.daemons.all_alive(), || "the process the login shell left must still live when the output closes".to_string())?;
        Ok(out)
    }

    fn login_path(&self) -> String {
        format!("{0}/{LOGIN_BIN}:/usr/bin:/bin:{0}/.local/bin", self.home.display())
    }

    fn login_tmux(&self) -> String {
        format!("{}/{LOGIN_BIN}/tmux", self.home.display())
    }

    fn tmux_calls(&self) -> String {
        std::fs::read_to_string(self.home.join("tmux-calls")).unwrap_or_default()
    }

    /// HOME(`TMPDIR` を含む)の中のファイルとフォルダ。
    fn files(&self) -> BTreeSet<PathBuf> {
        fn walk(dir: &Path, into: &mut BTreeSet<PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, into);
                }
                into.insert(path);
            }
        }
        let mut files = BTreeSet::new();
        walk(&self.home, &mut files);
        files
    }
}

fn check(ok: bool, message: impl FnOnce() -> String) -> Result<(), String> {
    if ok { Ok(()) } else { Err(message()) }
}

/// `REMOTE_COMMAND` の出力: 一覧が最後まで読め、探した PATH が `path`、claude が `claude`。
fn check_agents_list(out: &str, path: &str, claude: &str) -> Result<(), String> {
    let read = parse_remote_output(out).map_err(|e| format!("{e:?}\n--- stdout ---\n{out}"))?;
    check(read.searched == path, || format!("the PATH read:\n  {}\nexpected:\n  {path}", read.searched))?;
    check(read.claude == claude, || format!("claude found at {}, expected {claude}", read.claude))?;
    check(read.tmux_panes == HashMap::from([(4242, "work".to_string())]), || format!("the panes of tmux: {:?}", read.tmux_panes))?;
    check(out.lines().last() == Some(REMOTE_MARK_END), || format!("the end mark is the last line:\n{out}"))
}

/// 外側のシェルごとに `case` を並べて動かし(赤のときも `LIMIT` の 1 回分ほどで終わる)、失敗をまとめて出す。
fn in_every_shell(case: impl Fn(&str) -> Result<(), String> + Sync) {
    let shells: Vec<&str> = ["/bin/sh", "/bin/dash", "/bin/bash", "/bin/zsh"].into_iter().filter(|shell| Path::new(shell).exists()).collect();
    let failures: Vec<String> = std::thread::scope(|scope| {
        let runs: Vec<_> = shells.iter().map(|shell| (shell, scope.spawn(|| case(shell)))).collect();
        runs.into_iter().filter_map(|(shell, run)| run.join().unwrap().err().map(|e| format!("{shell}: {e}"))).collect()
    });
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
}

/// 一覧の読み(`REMOTE_COMMAND`)。rc は印と同じ行に改行なしの出力も残す。
#[test]
fn issue1139_the_agents_list_ends_while_a_daemon_of_the_rc_holds_the_login_shells_output() {
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(&format!("{LEAVE_A_DAEMON}printf 'welcome '"), ""));
        let out = machine.run_beside_a_daemon(shell, REMOTE_COMMAND)?;
        check_agents_list(&out, &machine.login_path(), &format!("{}/{LOGIN_BIN}/claude", machine.home.display()))
    });
}

/// tmux の一覧(`REMOTE_TMUX_COMMAND`)。
#[test]
fn issue1139_the_tmux_list_ends_while_a_daemon_of_the_rc_holds_the_login_shells_output() {
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(LEAVE_A_DAEMON, ""));
        let out = machine.run_beside_a_daemon(shell, REMOTE_TMUX_COMMAND)?;
        let read = parse_remote_tmux_output(&out).map_err(|e| format!("{e:?}\n--- stdout ---\n{out}"))?;
        check(read.tmux_path.as_deref() == Some(machine.login_tmux().as_str()), || format!("tmux found at {:?}", read.tmux_path))?;
        let names: Vec<&str> = read.sessions.iter().map(|s| s.name.as_str()).collect();
        check(names == ["work"] && read.panes.len() == 1, || format!("the listing comes through:\n{out}"))
    });
}

/// tmux のセッションを作る。
#[test]
fn issue1139_a_new_tmux_session_is_made_while_a_daemon_of_the_rc_holds_the_login_shells_output() {
    // 接続先にあるフォルダ(なければ、tmux を動かす前に断られる)。
    let command = remote_new_session_command("work", "/", TmuxLaunch::Shell).unwrap();
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(LEAVE_A_DAEMON, ""));
        let out = machine.run_beside_a_daemon(shell, &command)?;
        let run = parse_remote_tmux_run(&out).map_err(|e| format!("{e:?}\n--- stdout ---\n{out}"))?;
        check(run == RemoteTmuxRun::Done { session: Some("$9".to_string()) }, || format!("{run:?}\n{out}"))
    });
}

/// tmux のセッションを終える。
#[test]
fn issue1139_a_tmux_session_is_ended_while_a_daemon_of_the_rc_holds_the_login_shells_output() {
    let command = remote_kill_session_command("$3").unwrap();
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(LEAVE_A_DAEMON, ""));
        let out = machine.run_beside_a_daemon(shell, &command)?;
        let run = parse_remote_tmux_run(&out).map_err(|e| format!("{e:?}\n--- stdout ---\n{out}"))?;
        check(run == RemoteTmuxRun::Done { session: None }, || format!("{run:?}\n{out}"))?;
        let calls = machine.tmux_calls();
        check(calls == "kill-session -t $3\n", || format!("the login shell's tmux was called with:\n{calls}"))
    });
}

/// エージェントのペインを選ぶ。
#[test]
fn issue1139_a_tmux_pane_is_selected_while_a_daemon_of_the_rc_holds_the_login_shells_output() {
    let command = remote_select_pane_command(4242).unwrap();
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(LEAVE_A_DAEMON, ""));
        let out = machine.run_beside_a_daemon(shell, &command)?;
        check(parse_remote_pane_selection(&out) == RemotePaneSelection::Selected, || format!("a pane is selected:\n{out}"))?;
        let calls = machine.tmux_calls();
        check(calls.ends_with("select-window -t %7\nselect-pane -t %7\n"), || format!("the login shell's tmux was called with:\n{calls}"))
    });
}

/// `-ilc` のシェルが、常駐プロセスを残したまま PATH を出さずに終わる: `-lc` の PATH を使う。
#[test]
fn issue1139_a_login_shell_that_prints_no_path_beside_a_daemon_falls_back_to_lc() {
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(&format!("{LEAVE_A_DAEMON}[ \"$1\" != -ilc ] || exit 1"), ""));
        let out = machine.run_beside_a_daemon(shell, REMOTE_COMMAND)?;
        check_agents_list(&out, &machine.login_path(), &format!("{}/{LOGIN_BIN}/claude", machine.home.display()))
    });
}

/// `-ilc` も `-lc` も PATH を出さない: コマンド自身の PATH を使う(おとりの claude が見つかる)。
#[test]
fn issue1139_a_login_shell_that_never_prints_a_path_beside_a_daemon_leaves_the_commands_own_path() {
    in_every_shell(|shell| {
        let machine = Machine::new(&login_shell(&format!("{LEAVE_A_DAEMON}exit 1"), ""));
        let out = machine.run_beside_a_daemon(shell, REMOTE_COMMAND)?;
        let home = machine.home.display();
        for line in [format!("__VELLIS_SEARCHED__ {home}/{OUTER_BIN}:/usr/bin:/bin:{home}/.local/bin"), format!("__VELLIS_CLAUDE__ {home}/{OUTER_BIN}/claude")] {
            check(out.lines().any(|l| l == line), || format!("no line `{line}`:\n{out}"))?;
        }
        Ok(())
    });
}

/// 接続先の `sed` が 1 行先を読む(BusyBox・toybox)。`-ilc` が PATH を出すときと、出さずに `-lc` へ進むとき。
#[test]
fn issue1139_a_sed_that_reads_one_line_ahead_ends_beside_a_daemon_too() {
    in_every_shell(|shell| {
        for (what, rc) in [("-ilc prints the path", ""), ("only -lc prints the path", "[ \"$1\" != -ilc ] || exit 1")] {
            let machine = Machine::new(&login_shell(&format!("{LEAVE_A_DAEMON}{rc}"), ""));
            write_script(&machine.home.join(OUTER_BIN).join("sed"), LOOKAHEAD_SED);
            machine
                .run_beside_a_daemon(shell, REMOTE_COMMAND)
                .and_then(|out| check_agents_list(&out, &machine.login_path(), &format!("{}/{LOGIN_BIN}/claude", machine.home.display())))
                .map_err(|e| format!("{what}: {e}"))?;
        }
        Ok(())
    });
}

/// 常駐プロセスのないマシンで読める PATH は、rc とログアウトの出力があっても今までと同じ(実装の前から緑)。
#[test]
fn issue1139_the_path_read_from_a_login_shell_stays_the_same() {
    // (何の出力か, rc の出力, ログアウトの出力)
    let machines = [
        ("nothing else", "", ""),
        ("lines before the path", "echo welcome; echo 'to this machine'", ""),
        ("words on the line of the path", "printf 'welcome '", ""),
        ("an escape sequence on the line of the path", r"printf '\033]0;title\007'", ""),
        ("bytes that are not UTF-8 on the line of the path", r"printf 'caf\351 \377\376'", ""),
        ("bytes that are not UTF-8 on a line before", r"printf 'caf\351 \377\376\n'", ""),
        ("words right after the path", "", "printf 'bye'"),
        ("lines after the path", "", "echo; echo bye; echo bye"),
        ("words before and after", "printf 'welcome '", "echo ' bye'"),
    ];
    in_every_shell(|shell| {
        for (what, rc, logout) in machines {
            let machine = Machine::new(&login_shell(rc, logout));
            machine
                .run(shell, REMOTE_COMMAND)
                .and_then(|out| check_agents_list(&out, &machine.login_path(), &format!("{}/{LOGIN_BIN}/claude", machine.home.display())))
                .map_err(|e| format!("{what}: {e}"))?;
        }
        Ok(())
    });
}

/// 接続先に一時ファイルを作らない(実装の前から緑)。
#[test]
fn issue1139_no_temporary_file_is_made_on_the_machine() {
    for command in [REMOTE_COMMAND, REMOTE_TMUX_COMMAND] {
        // `<<` は、シェルによっては一時ファイルを作る。
        for word in ["mktemp", "mkfifo", "/tmp", "TMPDIR", "<<"] {
            assert!(!command.contains(word), "the command has `{word}`:\n{command}");
        }
    }
    in_every_shell(|shell| {
        for command in [REMOTE_COMMAND, REMOTE_TMUX_COMMAND] {
            let machine = Machine::new(&login_shell("", ""));
            let mut expected = machine.files();
            // 偽の tmux 自身の控え。
            expected.insert(machine.home.join("tmux-calls"));
            machine.run(shell, command)?;
            let left: Vec<PathBuf> = machine.files().difference(&expected).cloned().collect();
            check(left.is_empty(), || format!("files were left: {left:?}"))?;
        }
        Ok(())
    });
}
