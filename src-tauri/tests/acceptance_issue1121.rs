//! Issue #1121(不具合): ログインシェルの rc が常駐プロセスを残すマシンで、一覧の読み(`REMOTE_COMMAND`)の出力が閉じず、打ち切られる。
//! 受け入れテスト。正本= Issue #1121 の本文。出力の形(要件94・Issue #963)は変えない。
//!
//! 原因: `REMOTE_COMMAND`(src-tauri/src/agents/remote.rs)の `exec 3>&1` が `login_path_prelude!()` より前にあり、ログインシェルが
//! 起こしたプロセスが fd 3(= ssh の標準出力の写し)を受け継ぐ。sshd はそれが閉じるまでチャネルを閉じない。
//!
//! 判定するもの(直し= `exec 3>&1` を `login_path_prelude!()` の後ろへ移す):
//! - 実機(sshd 無し・`/bin/sh -c`): 常駐プロセスが生きているうちに、コマンドの標準出力が EOF になる。中身は今までどおり読める
//! - 並び: 標準出力の写しを作るのは、ログインシェルを動かし終えたあと
//!
//! 赤の源(実装の前): 1 本目は出力が閉じない・2 本目は `exec 3>&1` がコマンドの先頭にある。
//!
//! 本物の ssh・claude・tmux・HOME には触れない。HOME は一時フォルダ、ログインシェル・claude・tmux は偽物で、偽の tmux を PATH の先頭に置く
//! (`TMUX_TMPDIR` も一時フォルダにして、既定のサーバーに届かないようにする)。
//!
//! 偽のログインシェルは `#!/bin/sh` のスクリプト。macOS の `/bin/sh`・`/bin/bash`(3.2)は対話のログインシェル(`-ilc`)として始まると
//! fd 3 を閉じるので、`SHELL=/bin/sh` と rc では直す前でも緑になる。スクリプトとして動く sh は、zsh・dash・ksh と同じく fd 3 を受け継ぐ。
#![cfg(unix)]

use std::collections::HashMap;
use std::io::Read;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::parse_agents_json;
use vellis_lib::agents::remote::{parse_remote_output, split_remote_output, REMOTE_COMMAND, REMOTE_MARK_END};

/// 偽のログインシェル(`$SHELL -ilc <script>` で呼ばれる): 標準の 3 つだけを切り離した常駐プロセスを残し(pid を控える)、
/// PATH を決めてから `<script>` を動かす。
const LOGIN_SHELL_WITH_A_DAEMON: &str = r#"#!/bin/sh
/bin/sleep 120 </dev/null >/dev/null 2>&1 &
echo "$!" >> "$HOME/daemons"
PATH="$HOME/.local/bin:/usr/bin:/bin"
export PATH
shift
eval "$1"
"#;

/// 偽の claude: `agents --json` に見本の一覧を返し、標準エラーにも 1 行書く。
const FAKE_CLAUDE: &str = r#"#!/bin/sh
if [ "$1" = agents ] && [ "$2" = --json ]; then
  echo 'a word on stderr' >&2
  cat "$HOME/agents.json"
  exit 0
fi
exit 1
"#;

/// 偽の tmux: ペイン 1 つの表を返す(要件109 ステージ2 契約8: `REMOTE_PANES_FORMAT` の形=TAB 区切りの 4 欄)。
const FAKE_TMUX: &str = "#!/bin/sh\nprintf '4242\\twork\\t/w\\tt\\n'\n";

fn write_script(path: &Path, text: &str) {
    std::fs::write(path, text).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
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

/// コマンドが終わったら、ログインシェルの残したプロセスが生きていても出力はすぐ閉じる。中身は今までどおり。
#[test]
fn issue1121_a_daemon_left_by_the_login_shell_does_not_hold_the_output() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/req94/remote-agents-linux.json");
    let agents_json = std::fs::read_to_string(fixture).unwrap();
    std::fs::write(home.join("agents.json"), &agents_json).unwrap();
    write_script(&bin.join("claude"), FAKE_CLAUDE);
    write_script(&bin.join("tmux"), FAKE_TMUX);
    let login_shell = home.join("login-shell");
    write_script(&login_shell, LOGIN_SHELL_WITH_A_DAEMON);
    // `dir` より後に作る(先に drop されるので、控えのファイルがまだある)。
    let daemons = Daemons(home.join("daemons"));

    let mut child = Command::new("/bin/sh")
        .arg("-c")
        .arg(REMOTE_COMMAND)
        .env_clear()
        .env("HOME", &home)
        .env("SHELL", &login_shell)
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &home)
        .current_dir(&home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out);
        let _ = tx.send(String::from_utf8_lossy(&out).into_owned());
    });
    let started = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if started.elapsed() > Duration::from_secs(60) {
            let _ = child.kill();
            let _ = child.wait();
            panic!("the remote command must finish on its own within 60 s");
        }
        std::thread::sleep(Duration::from_millis(20));
    }

    // コマンドが終わってから数える(重いマシンでコマンド自体が遅くても、判定は変わらない)。
    let closed = rx.recv_timeout(Duration::from_secs(5));
    assert!(!daemons.pids().is_empty(), "test setup: the login shell left a process");
    assert!(daemons.all_alive(), "test setup: that process still lives: {:?}", daemons.pids());
    let out = closed.expect("the output closes once the command ended, though a process of the login shell still lives");

    let read = parse_remote_output(&out).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{out}"));
    assert_eq!(read.sessions, parse_agents_json(&agents_json).unwrap(), "the list of claude comes through");
    assert_eq!(read.tmux_panes, HashMap::from([(4242, "work".to_string())]), "the panes of tmux come through\n{out}");
    assert!(read.ps.iter().any(|entry| entry.pid == std::process::id() as i32), "the ps table comes through");
    let split = split_remote_output(&out).unwrap();
    assert_eq!(split.claude.as_deref(), bin.join("claude").to_str(), "found on the login shell's PATH");
    assert_eq!(split.exit_code, Some(0));
    assert_eq!(split.stderr_first_line, "a word on stderr", "claude's standard error stays apart from its list");
    assert_eq!(out.lines().last(), Some(REMOTE_MARK_END), "the end mark is the last line");
}

/// 並び: ログインシェルを動かし終えるまで、標準出力の写しを作らない。
#[test]
fn issue1121_the_copy_of_the_output_is_made_after_the_login_shell_ran() {
    let shell_runs = REMOTE_COMMAND.find(r#""$SHELL""#).expect("the command runs the login shell");
    let shell_ends = REMOTE_COMMAND.rfind("__VELLIS_PATH_END__").expect("the command reads the login shell's PATH");
    assert!(shell_runs < shell_ends);
    let before = &REMOTE_COMMAND[..shell_ends];
    assert!(!before.contains("exec "), "no `exec 3>&1` before the login shell ran:\n{before}");
    assert!(!before.contains(">&1"), "no copy of the output before the login shell ran:\n{before}");
}
