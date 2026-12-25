//! 要件110 ステージ2(リモートの行の End Session…)の見直し(コミット 41fb0bbd)で直すと決めた 4 つの受け入れテスト
//! (docs/requirements/req-110.md 契約9・ステージ1 の判断 11。土台のテスト= acceptance_req110e.rs。偽のマシンの作りも同じ)。
//!
//! 本物の ssh・sshd・claude は動かさない。リモートで動かす決まった形のコマンドは `/bin/sh -c` で、一時の HOME に置いた偽の tmux・
//! 偽の claude に当てる。ペインの閉じ方の成功の経路だけは、試験用の一時のサーバー(TMUX_TMPDIR=一時の HOME)で本物の tmux に当てる。
//!
//! ## 実装への契約(test-writer 2026-12-20。implementer はこれに従う)
//!
//! ### 1. リモートの `claude rm` の上限を手元と同じ 120 秒に(ステージ1 の判断 11 をリモートにも)
//! 今は `RemoteMachine::run` が `REMOTE_RUN_TIMEOUT`(15 秒)で切るため、リモートの `claude rm` だけ手元(`CLAUDE_RM_TIMEOUT`=120 秒)より短い。
//! ```ignore
//! // src-tauri/src/agent_panel/remote.rs の `pub trait RemoteMachine` に足す(既定の実装つき)
//! /// 決まった形のコマンドを、上限 `timeout` で 1 回動かす。既定は `run`(上限を変えられないマシン=テストの偽のマシン)。
//! fn run_within(&self, command: &str, timeout: std::time::Duration) -> impl Future<Output = Result<String, RemoteFailure>> + Send {
//!     let _ = timeout;
//!     self.run(command)
//! }
//! ```
//! - `SshRootMachine`(src-tauri/src/commands/agent_panel.rs)は `run_within` を上書きし、`run_remote(`(15 秒)ではなく
//!   `crate::agents::remote::run_fixed_command_within(<pool>, host, command, timeout)` に届く道で動かす
//!   (`commands/tmux.rs` に `run_remote_within(host, command, timeout)` を足して `run_remote` もそれを使う形を勧める)
//! - `agent_panel/end.rs` の `remote_claude_rm` は `machine.run_within(&command, CLAUDE_RM_TIMEOUT)`(`agents::claude_cli::CLAUDE_RM_TIMEOUT`
//!   =120 秒)で動かす。`remote_close_pane`(kill-pane)は今までどおり `machine.run(`(15 秒)
//! - rm が時間切れ(`Err(RemoteFailure::TimedOut)`)の答えは 1 行
//!   「`` `claude rm <id>` did not finish in time on <host>; the session may be partly removed. ``」(手元の判断 11 の文にホストを足した形。
//!   制御文字なし・1 行)。tmux · Background(RemoveBackgroundThenClosePane)で rm が時間切れなら、ペインは閉じない(kill-pane を動かさない)。
//!   答えたあと的(`EndingTargets`)は外れる
//!
//! ### 2. `kill-pane` の終了コードを読む(src-tauri/src/agent_panel/remote.rs の `REMOTE_KILL_PANE_BODY`)
//! - 今は `tmux_watchdog!("vl_out", "kill-pane -t \"$vl_pane\"")` が `| cat` を通すため tmux の終了コードが失われ、kill-pane が失敗しても
//!   `__VELLIS_TMUX_PANE__ %N` が出て `parse_remote_pane_kill` が `Closed` になる
//! - kill-pane の終了コードを読み(`tmux_watchdog!(@run …)` で要件109 ステージ2 の list-panes と同じく終了コードを取る形を勧める)、
//!   非 0 なら成功とは扱わない: `parse_remote_pane_kill` が `RemotePaneKill::NotRead` になる出力にする(印の形は実装に任せる。
//!   `NoPane`・`Closed` にはしない)。答えは今の `NotRead` と同じ `remote_pane_not_closed_message(host)`
//!   (「Could not close the tmux pane on <host>. Try again.」)
//! - 成功の経路(その pid のペインだけ閉じる → `Closed`・その pid のペインが無い → `NoPane`)は変えない
//!
//! ### 3. 使われていない `pub fn remote_pane_selected` を消す(src-tauri/src/agent_panel/remote.rs)
//! - 関数と、それを指す doc のリンク(`remote_select_pane_command` の doc の `[`remote_pane_selected`]`)を消す。読みは
//!   `parse_remote_pane_selection` だけ(打ち切りの印で Selected にならないことは acceptance_req109b.rs の
//!   `ac109_6_a_pane_selection_tells_no_pane_from_a_failed_run` が既に確かめている。ここでは足さない)
//!
//! ### 4. Agents の窓のリモートの行で、マシンの読みが失敗したときの 1 行を整える
//! ```ignore
//! // src-tauri/src/agent_panel/end.rs
//! /// マシン `host` に届かない・読めないときの 1 行: `remote_failure_message(host, failure)` を、改行・制御文字を落として 300 字ほど
//! /// (今の `remote_line` と同じ `clean(&one_line(..), 300)`)に切ったもの。空なら "Could not end this session."。
//! pub fn remote_failure_line(host: &str, failure: &RemoteFailure) -> String;
//! ```
//! - `remote_notice` はこれを使ってよい(勧め)
//! - `commands/agent_end.rs` の `end_agents_window_remote_row` は、読みの失敗の `RemoteEndPlan::Refuse { text }` の text を
//!   `remote_failure_line(host, &failure)` にする(`remote_failure_message(` を直に書かない)。`ClaudeNotFound` の `Searched: <PATH>`
//!   (最大 2000 字)がそのまま出ないように
//!
//! ## 赤の源(実装の前)
//! - `RemoteMachine::run_within`・`remote_failure_line` が無いので、このファイルはコンパイルで赤(未実装)
//! - コンパイルが通ったあとも、rm の上限(15 秒の `run` のまま)・時間切れの 1 行・kill-pane の終了コード・`remote_pane_selected` の残り・
//!   `end_agents_window_remote_row` の配線は、実装するまで赤
//!
//! ## 判断の記録(test-writer 2026-12-20。推奨の案で書いた。オーケストレーターが req-110.md のステージ2 の判断の記録に書く)
//! 1. **時間切れの 1 行にホストを入れる**: 手元の判断 11 の文(`claude rm <id>` did not finish in time; the session may be partly removed.)に
//!    「on <host>」を足す。どのマシンで途中まで消えたかもしれないかが分かるように。テストは文の全体を比べる
//! 2. **kill-pane の失敗は NotRead**: 失敗の理由(ペインが直前に消えた・サーバーが答えない)をマシンの側で分けず、「閉じられなかった。もう一度」
//!    の 1 行にする。NoPane にすると「ペインが見つからない」と言い切ってしまうため
//! 3. **整えた 1 行の関数を end.rs に置く**: commands 側の文字の置き換えではなく、テストから呼べる `pub fn remote_failure_line` にして、
//!    長さと制御文字を振る舞いで確かめる。配線は走査で見る
//! 4. **偽の tmux の見張りは 8 秒**: kill-pane の失敗を見るテストで、重いマシンの見張りの打ち切り(NotRead)が偶然の緑にならないように

use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::end::{remote_end_target, remote_failure_line, run_remote_end_plan_once, AgentEndAnswer, EndingTargets, RemoteEndPlan};
use vellis_lib::agent_panel::remote::{
    parse_remote_pane_kill, remote_claude_rm_command, remote_kill_pane_command, remote_panel_read_with_panes, RemoteMachine, RemotePaneKill,
    RemotePanelRead, RemoteTmuxFacts,
};
use vellis_lib::agents::claude_cli::CLAUDE_RM_TIMEOUT;
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::agents::table::{Origin, PaneClient};
use vellis_lib::tmux::TMUX_FALLBACK_PATHS;

const HOST: &str = "mini";
const ROOT: &str = "/home/someone/w/proj";
const NOW: u64 = 1_797_100_000_000;

/// `claude attach` のペイン(vellis-1)から結ばれている Background。
const NIGHTLY_ID: &str = "029608b3";
/// どのペインからも結ばれていない Background。
const MONTHLY_ID: &str = "7a7b7c7d";

const TMUX_SERVER: i32 = 2340;
const PANE_VELLIS: i32 = 2360; // vellis-1: `claude attach 029608b3`(2370)
const PANE_DEV: i32 = 2362; // dev: tmux の中で直接動く Claude Code(2380)
const ATTACH_CLIENT: i32 = 2370;
const DIRECT_CLAUDE: i32 = 2380;

const PANE_IDS: [(i32, &str); 2] = [(PANE_VELLIS, "%3"), (PANE_DEV, "%5")];

const NOT_CLOSED_LINE: &str = "Could not close the tmux pane on mini. Try again.";

// ===========================================================================
// helpers: 手で書いた REMOTE_COMMAND の出力(acceptance_req110e.rs と同じ形)
// ===========================================================================

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

fn bg(id: &str, name: &str) -> String {
    format!(
        "{{\"id\": {}, \"cwd\": {}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": {}, \"name\": {}, \"state\": \"idle\"}}",
        json_str(id),
        json_str(ROOT),
        json_str(&format!("sid-{id}")),
        json_str(name)
    )
}

fn interactive(id: &str, pid: i32, name: &str) -> String {
    format!(
        "{{\"id\": {}, \"pid\": {pid}, \"cwd\": {}, \"kind\": \"interactive\", \"startedAt\": 1796328100000, \"sessionId\": {}, \"name\": {}, \"status\": \"busy\"}}",
        json_str(id),
        json_str(ROOT),
        json_str(&format!("sid-{id}")),
        json_str(name)
    )
}

fn ps(pid: i32, ppid: i32, comm: &str, args: &str) -> String {
    format!("{pid:>5} {ppid:>5} {comm:<15} {args}")
}

fn pane(pid: i32, session: &str) -> String {
    format!("{pid}\t{session}\t{ROOT}\tAlis4.local")
}

/// このマシンのいまの読み: vellis-1 のペインから NIGHTLY が `claude attach` で結ばれ、dev のペインで Claude Code が直接動く。
fn machine_read() -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let sessions = [bg(NIGHTLY_ID, "nightly"), bg(MONTHLY_ID, "monthly"), interactive("i1", DIRECT_CLAUDE, "fix-tests")];
    let ps_lines = [
        ps(1, 0, "launchd", "/sbin/launchd"),
        ps(TMUX_SERVER, 1, "tmux", "tmux new-session -d -s vellis-1"),
        ps(PANE_VELLIS, TMUX_SERVER, "zsh", "-zsh"),
        ps(PANE_DEV, TMUX_SERVER, "zsh", "-zsh"),
        ps(ATTACH_CLIENT, PANE_VELLIS, "claude", &format!("claude attach {NIGHTLY_ID}")),
        ps(DIRECT_CLAUDE, PANE_DEV, "claude", "claude"),
    ];
    let panes = [pane(PANE_VELLIS, "vellis-1"), pane(PANE_DEV, "dev")];
    let mut out = String::new();
    out.push_str("__VELLIS_REMOTE_BEGIN__\n__VELLIS_CLAUDE__ /home/someone/.local/bin/claude\n");
    out.push_str("__VELLIS_SEARCHED__ /usr/local/bin:/usr/bin:/bin:/home/someone/.local/bin\n");
    out.push_str("__VELLIS_HOME__ /home/someone\n__VELLIS_VERSION__ \n__VELLIS_AGENTS_BEGIN__\n[\n");
    out.push_str(&sessions.join(",\n"));
    out.push_str("\n]\n__VELLIS_AGENTS_END__ 0\n__VELLIS_STDERR_BEGIN__\n__VELLIS_STDERR_END__\n__VELLIS_PS_BEGIN__\n");
    for line in ps_lines {
        out.push_str(&line);
        out.push('\n');
    }
    out.push_str("__VELLIS_PS_END__\n__VELLIS_TMUX_BEGIN__\n");
    for line in panes {
        out.push_str(&line);
        out.push('\n');
    }
    out.push_str("__VELLIS_TMUX_END__\n__VELLIS_TMUX_READ__\n__VELLIS_ROOTS_BEGIN__\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n");
    let (read, tmux) = remote_panel_read_with_panes(HOST, &out, NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{out}"));
    // 前提: NIGHTLY は vellis-1 のペインから attach で結ばれている(RemoveBackgroundThenClosePane の読み直しが通る)。
    assert!(
        read.rows.iter().any(|row| matches!(&row.origin,
            Origin::TmuxBackground { background_id, pane_pid, client: PaneClient::Attach, .. }
                if background_id == NIGHTLY_ID && *pane_pid == PANE_VELLIS)),
        "test setup: the attach pane ties NIGHTLY: {:?}",
        read.rows.iter().map(|r| (&r.key, &r.origin)).collect::<Vec<_>>()
    );
    (Arc::new(read), tmux)
}

fn one_line(text: &str) -> bool {
    !text.trim().is_empty() && !text.chars().any(char::is_control)
}

fn words(items: &[&str]) -> Vec<String> {
    items.iter().map(|w| w.to_string()).collect()
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(future)
}

fn remove(id: &str) -> RemoteEndPlan {
    RemoteEndPlan::RemoveBackground { id: id.to_string() }
}

fn remove_then_close(id: &str, pane_pid: i32) -> RemoteEndPlan {
    RemoteEndPlan::RemoveBackgroundThenClosePane { id: id.to_string(), pane_pid }
}

fn close_pane(pid: i32, pane_pid: i32) -> RemoteEndPlan {
    RemoteEndPlan::ClosePane { pid, pane_pid }
}

// ===========================================================================
// helpers: 偽のマシン(一時の HOME。決まった形のコマンドを /bin/sh -c で動かす)
// ===========================================================================

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 偽の tmux: 呼ばれた引数を `$HOME/log` に 1 行(US で区切る)。list-panes は `$HOME/panes`(1 行= `<pid> <id>`)で `-F` の書式を埋める。
/// kill-pane は `$HOME/kill-exit` があれば、ペインを残したまま stderr に 1 行書いてその終了コードで終わる(閉じられなかった)。
/// 無ければそのペインを `$HOME/panes` から除いて 0(無いペイン → 「can't find pane」で 1)。
const FAKE_TMUX: &str = r#"#!/bin/sh
{ printf 'tmux'; for vl_a in "$@"; do printf '\037%s' "$vl_a"; done; printf '\n'; } >> "$HOME/log"
[ "$1" = "-u" ] && shift
case "$1" in
  __vl_warm__) exit 0 ;;
  list-panes)
    vl_fmt='#{pane_pid} #{pane_id}'
    vl_prev=''
    for vl_a in "$@"; do
      [ "$vl_prev" = "-F" ] && vl_fmt=$vl_a
      vl_prev=$vl_a
    done
    [ -f "$HOME/panes" ] || exit 0
    while read -r vl_pid vl_id; do
      [ -n "$vl_pid" ] || continue
      printf '%s\n' "$vl_fmt" | sed -e "s/#{pane_pid}/$vl_pid/g" -e "s/#{pane_id}/$vl_id/g"
    done < "$HOME/panes"
    exit 0 ;;
  kill-pane)
    vl_target=''
    vl_prev=''
    for vl_a in "$@"; do
      [ "$vl_prev" = "-t" ] && vl_target=$vl_a
      vl_prev=$vl_a
    done
    if [ -f "$HOME/kill-exit" ]; then
      echo "server exited unexpectedly" >&2
      exit "$(cat "$HOME/kill-exit")"
    fi
    if [ -f "$HOME/panes" ] && grep -q " $vl_target\$" "$HOME/panes"; then
      grep -v " $vl_target\$" "$HOME/panes" > "$HOME/panes.new"
      mv "$HOME/panes.new" "$HOME/panes"
      exit 0
    fi
    echo "can't find pane: $vl_target" >&2
    exit 1 ;;
esac
exit 0
"#;

/// 偽の claude: 呼ばれた引数を `$HOME/log` に 1 行。`rm` は 0 で終わる。
const FAKE_CLAUDE: &str = r#"#!/bin/sh
{ printf 'claude'; for vl_a in "$@"; do printf '\037%s' "$vl_a"; done; printf '\n'; } >> "$HOME/log"
case "$1" in
  __vl_warm__) exit 0 ;;
  rm) exit 0 ;;
esac
exit 1
"#;

struct FakeRemote {
    _dir: tempfile::TempDir,
    home: PathBuf,
}

impl FakeRemote {
    /// `tmux`・`claude`: 偽のものを置くか。ペインは PANE_IDS。
    fn new(tmux: bool, claude: bool) -> FakeRemote {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let bin = home.join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        if tmux {
            std::fs::write(bin.join("tmux"), FAKE_TMUX).unwrap();
            make_executable(&bin.join("tmux"));
        }
        if claude {
            std::fs::write(bin.join("claude"), FAKE_CLAUDE).unwrap();
            make_executable(&bin.join("claude"));
        }
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        let panes: String = PANE_IDS.iter().map(|(pid, id)| format!("{pid} {id}\n")).collect();
        std::fs::write(home.join("panes"), panes).unwrap();
        let remote = FakeRemote { _dir: dir, home };
        remote.warm();
        remote
    }

    /// 書いたばかりの台本は、この Mac では初回の実行だけが遅い(acceptance_req109b.rs の R1)。1 回空打ちする。
    fn warm(&self) {
        for name in ["tmux", "claude"] {
            let path = self.home.join(".local/bin").join(name);
            if !path.exists() {
                continue;
            }
            let mut child = Command::new(&path)
                .arg("__vl_warm__")
                .env_clear()
                .env("HOME", &self.home)
                .env("PATH", "/usr/bin:/bin")
                .current_dir(&self.home)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("run the fake once");
            let started = Instant::now();
            while child.try_wait().unwrap().is_none() {
                if started.elapsed() > Duration::from_secs(10) {
                    let _ = child.kill();
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            let _ = child.wait();
        }
        let _ = std::fs::remove_file(self.home.join("log"));
    }

    /// kill-pane が `code` で終わる(ペインは閉じない)。
    fn kill_fails_with(&self, code: i32) {
        std::fs::write(self.home.join("kill-exit"), code.to_string()).unwrap();
    }

    fn set_panes(&self, panes: &[(i32, &str)]) {
        let text: String = panes.iter().map(|(pid, id)| format!("{pid} {id}\n")).collect();
        std::fs::write(self.home.join("panes"), text).unwrap();
    }

    fn panes(&self) -> String {
        std::fs::read_to_string(self.home.join("panes")).unwrap_or_default()
    }

    fn log(&self) -> Vec<Vec<String>> {
        std::fs::read_to_string(self.home.join("log"))
            .unwrap_or_default()
            .lines()
            .map(|line| line.split('\u{1f}').map(str::to_string).collect())
            .collect()
    }

    fn kills(&self) -> Vec<Vec<String>> {
        self.log()
            .into_iter()
            .filter(|call| call.first().map(String::as_str) == Some("tmux"))
            .map(|call| call.into_iter().skip(1).filter(|w| w != "-u").collect::<Vec<_>>())
            .filter(|words| words.first().map(String::as_str) == Some("kill-pane"))
            .collect()
    }

    fn claude_calls(&self) -> Vec<Vec<String>> {
        self.log()
            .into_iter()
            .filter(|call| call.first().map(String::as_str) == Some("claude"))
            .map(|call| call.into_iter().skip(1).collect())
            .collect()
    }

    /// 決まった形のコマンドを `/bin/sh -c` で 1 回動かし、その標準出力を返す。tmux の見張りは 8 秒(判断 4)。
    fn run(&self, command: &str) -> String {
        let mut sh = Command::new("/bin/sh");
        sh.arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", &self.home)
            .env("VELLIS_TMUX_WATCHDOG_SECS", "8")
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child: Child = sh.spawn().expect("spawn /bin/sh");
        let mut stdout = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = stdout.read_to_string(&mut buf);
            let _ = tx.send(buf);
        });
        let started = Instant::now();
        let mut finished = false;
        while started.elapsed() < Duration::from_secs(30) {
            if child.try_wait().unwrap().is_some() {
                finished = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        if !finished {
            let _ = child.kill();
        }
        let _ = child.wait();
        assert!(finished, "the fixed command ended on its own within 30 s");
        rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default()
    }
}

/// 偽のマシンへの 1 回の呼び出し。
#[derive(Clone, PartialEq, Eq)]
enum Call {
    /// `run(command)`(上限= REMOTE_RUN_TIMEOUT の 15 秒)。
    Run(String),
    /// `run_within(command, timeout)`。
    Within(String, Duration),
}

/// 失敗の表示はコマンドの 1 行目(`vl_id='<id>'`・`vl_pid='<pid>'`)だけ(本文は長い)。
impl std::fmt::Debug for Call {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let head = |c: &str| c.lines().next().unwrap_or_default().to_string();
        match self {
            Call::Run(c) => write!(f, "Run({})", head(c)),
            Call::Within(c, t) => write!(f, "Within({}, {t:?})", head(c)),
        }
    }
}

/// 押したときに話すマシン: 読みは値で答え、コマンドは FakeRemote で動かす。`times_out` のコマンドは(`run` でも `run_within` でも)
/// 動かさず時間切れ(`RemoteFailure::TimedOut`)で答える。
struct Machine<'a> {
    remote: &'a FakeRemote,
    read: Option<(Arc<RemotePanelRead>, RemoteTmuxFacts)>,
    times_out: Option<String>,
    calls: Mutex<Vec<Call>>,
}

impl<'a> Machine<'a> {
    fn new(remote: &'a FakeRemote) -> Self {
        Machine { remote, read: Some(machine_read()), times_out: None, calls: Mutex::new(Vec::new()) }
    }

    fn calls(&self) -> Vec<Call> {
        self.calls.lock().unwrap().clone()
    }

    fn answer(&self, command: &str) -> Result<String, RemoteFailure> {
        if self.times_out.as_deref() == Some(command) {
            return Err(RemoteFailure::TimedOut);
        }
        Ok(self.remote.run(command))
    }
}

impl RemoteMachine for Machine<'_> {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        self.read.clone().ok_or_else(|| RemoteFailure::Unreachable("ssh: connect to host mini port 22: Connection refused".into()))
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.calls.lock().unwrap().push(Call::Run(command.to_string()));
        self.answer(command)
    }

    async fn run_within(&self, command: &str, timeout: Duration) -> Result<String, RemoteFailure> {
        self.calls.lock().unwrap().push(Call::Within(command.to_string(), timeout));
        self.answer(command)
    }
}

fn end(machine: &Machine<'_>, plan: &RemoteEndPlan, targets: &EndingTargets) -> AgentEndAnswer {
    block_on(run_remote_end_plan_once(machine, HOST, plan, targets))
}

fn rm_timed_out_line(id: &str) -> String {
    format!("`claude rm {id}` did not finish in time on {HOST}; the session may be partly removed.")
}

// ===========================================================================
// 1. リモートの claude rm の上限(ステージ1 の判断 11 をリモートにも)
// ===========================================================================

/// 判断 11: 手元の上限は 120 秒。リモートもこの値を使う(この定数の値は acceptance_req110a.rs も固定している)。
#[test]
fn ac110_7r1_claude_rms_limit_is_120_seconds() {
    assert_eq!(CLAUDE_RM_TIMEOUT, Duration::from_secs(120));
}

/// 既定の `run_within` は `run` を呼ぶ(上限を変えられない偽のマシンは `run` だけ書けばよい= 既存の偽のマシンは変えずに済む)。
#[test]
fn ac110_7r1_the_default_run_within_is_run() {
    struct RunOnly {
        ran: Mutex<Vec<String>>,
    }
    impl RemoteMachine for RunOnly {
        async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
            Err(RemoteFailure::Unreachable("not read here".into()))
        }
        async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
            self.ran.lock().unwrap().push(command.to_string());
            Ok(format!("ran {command}"))
        }
    }
    let machine = RunOnly { ran: Mutex::new(Vec::new()) };
    assert_eq!(block_on(machine.run_within("echo hello", Duration::from_secs(120))), Ok("ran echo hello".to_string()));
    assert_eq!(*machine.ran.lock().unwrap(), vec!["echo hello".to_string()], "run was called with the same command, once");
}

/// AC-110-4 のリモート: Background の `claude rm` は `run_within(<rm のコマンド>, 120 秒)` で 1 回だけ(15 秒の `run` ではない)。
#[test]
fn ac110_7r1_claude_rm_on_a_machine_is_given_claude_rms_own_limit() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote);
    assert_eq!(end(&machine, &remove(MONTHLY_ID), &EndingTargets::default()), AgentEndAnswer::Ended);
    assert_eq!(
        machine.calls(),
        vec![Call::Within(remote_claude_rm_command(MONTHLY_ID).unwrap(), CLAUDE_RM_TIMEOUT)],
        "claude rm runs once, within 120 s"
    );
    assert_eq!(remote.claude_calls(), vec![words(&["rm", MONTHLY_ID])]);
}

/// kill-pane は今までどおり `run`(15 秒)。tmux · Background は rm(120 秒)→ kill-pane(`run`)の順。
#[test]
fn ac110_7r1_kill_pane_stays_on_the_runs_limit() {
    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote);
    assert_eq!(end(&machine, &close_pane(DIRECT_CLAUDE, PANE_DEV), &EndingTargets::default()), AgentEndAnswer::Ended);
    assert_eq!(machine.calls(), vec![Call::Run(remote_kill_pane_command(PANE_DEV).unwrap())], "a tmux row: kill-pane by run only");

    let remote = FakeRemote::new(true, true);
    let machine = Machine::new(&remote);
    assert_eq!(end(&machine, &remove_then_close(NIGHTLY_ID, PANE_VELLIS), &EndingTargets::default()), AgentEndAnswer::Ended);
    assert_eq!(
        machine.calls(),
        vec![
            Call::Within(remote_claude_rm_command(NIGHTLY_ID).unwrap(), CLAUDE_RM_TIMEOUT),
            Call::Run(remote_kill_pane_command(PANE_VELLIS).unwrap()),
        ],
        "a tied background: claude rm within 120 s, then kill-pane by run"
    );
    assert_eq!(remote.kills(), vec![words(&["kill-pane", "-t", "%3"])]);
}

/// 判断 11 のリモート: rm が時間切れ → 途中まで消えたかもしれないと分かる 1 行(ホストと id が入る)。答えたあと的は外れる。
#[test]
fn ac110_7r1_a_claude_rm_cut_off_by_its_limit_is_the_partly_removed_line() {
    let remote = FakeRemote::new(true, true);
    let mut machine = Machine::new(&remote);
    machine.times_out = Some(remote_claude_rm_command(MONTHLY_ID).unwrap());
    let targets = EndingTargets::default();
    let plan = remove(MONTHLY_ID);
    let answer = end(&machine, &plan, &targets);
    assert_eq!(answer, AgentEndAnswer::Notice { text: rm_timed_out_line(MONTHLY_ID) });
    if let AgentEndAnswer::Notice { text } = &answer {
        assert!(one_line(text), "one line: {text:?}");
    }
    assert!(!targets.is_ending(&remote_end_target(HOST, &plan).unwrap()), "freed after it answered");
}

/// AC-110-5 のリモート: tmux · Background で rm が時間切れ → 同じ 1 行で、ペインは閉じない(kill-pane を動かさない)。的は外れる。
#[test]
fn ac110_7r1_a_tied_background_whose_claude_rm_timed_out_keeps_its_pane() {
    let remote = FakeRemote::new(true, true);
    let mut machine = Machine::new(&remote);
    machine.times_out = Some(remote_claude_rm_command(NIGHTLY_ID).unwrap());
    let targets = EndingTargets::default();
    let plan = remove_then_close(NIGHTLY_ID, PANE_VELLIS);
    assert_eq!(end(&machine, &plan, &targets), AgentEndAnswer::Notice { text: rm_timed_out_line(NIGHTLY_ID) });
    let kill = remote_kill_pane_command(PANE_VELLIS).unwrap();
    assert!(
        !machine.calls().iter().any(|call| matches!(call, Call::Run(c) | Call::Within(c, _) if *c == kill)),
        "no kill-pane after a claude rm that did not finish: {:?}",
        machine.calls()
    );
    assert!(remote.kills().is_empty() && remote.panes().contains("%3"), "the pane stays");
    assert!(!targets.is_ending(&remote_end_target(HOST, &plan).unwrap()), "freed after it answered");
}

// ===========================================================================
// 2. kill-pane の終了コード
// ===========================================================================

/// 契約7 のリモート: kill-pane が非 0 で終わったら(ペインは残る)、成功とは読まない(NotRead。Closed にも NoPane にもしない)。
#[test]
fn ac110_7r2_a_kill_pane_that_fails_is_not_read_as_closed() {
    for code in [1, 2] {
        let remote = FakeRemote::new(true, false);
        remote.kill_fails_with(code);
        let stdout = remote.run(&remote_kill_pane_command(PANE_DEV).unwrap());
        assert_eq!(remote.kills(), vec![words(&["kill-pane", "-t", "%5"])], "exit {code}: kill-pane was tried on that pane: {:?}", remote.log());
        assert!(remote.panes().contains("%5"), "exit {code}: the pane is still there");
        assert_eq!(parse_remote_pane_kill(&stdout), RemotePaneKill::NotRead, "exit {code}: a failed kill-pane is not known to have closed it\n--- stdout ---\n{stdout}");
    }
}

/// 契約7 のリモート: kill-pane が失敗した計画は「Could not close the tmux pane on <host>. Try again.」(Ended ではない)。
#[test]
fn ac110_7r2_ending_a_row_whose_kill_pane_fails_is_the_not_closed_line() {
    for plan in [close_pane(DIRECT_CLAUDE, PANE_DEV), remove_then_close(NIGHTLY_ID, PANE_VELLIS)] {
        let remote = FakeRemote::new(true, true);
        remote.kill_fails_with(1);
        let machine = Machine::new(&remote);
        let targets = EndingTargets::default();
        assert_eq!(end(&machine, &plan, &targets), AgentEndAnswer::Notice { text: NOT_CLOSED_LINE.to_string() }, "{plan:?}");
        assert_eq!(remote.kills().len(), 1, "{plan:?}: kill-pane was tried once: {:?}", remote.log());
        assert!(!targets.is_ending(&remote_end_target(HOST, &plan).unwrap()), "{plan:?}: freed after it answered");
    }
}

/// 成功の経路は変えない(偽の tmux): その pid のペインだけ閉じて Closed。その pid のペインが無い → NoPane。
#[test]
fn ac110_7r2_a_kill_pane_that_succeeds_still_reads_closed_and_no_pane_still_reads_no_pane() {
    let remote = FakeRemote::new(true, false);
    let stdout = remote.run(&remote_kill_pane_command(PANE_DEV).unwrap());
    assert_eq!(parse_remote_pane_kill(&stdout), RemotePaneKill::Closed, "--- stdout ---\n{stdout}");
    assert_eq!(remote.kills(), vec![words(&["kill-pane", "-t", "%5"])]);
    assert!(!remote.panes().contains("%5") && remote.panes().contains("%3"), "only that pane closed");

    let remote = FakeRemote::new(true, false);
    remote.set_panes(&[(PANE_VELLIS, "%3")]);
    let stdout = remote.run(&remote_kill_pane_command(PANE_DEV).unwrap());
    assert_eq!(parse_remote_pane_kill(&stdout), RemotePaneKill::NoPane, "--- stdout ---\n{stdout}");
    assert!(remote.kills().is_empty());
}

fn real_tmux() -> Option<PathBuf> {
    let from_path = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).map(|dir| dir.join("tmux")).collect::<Vec<_>>())
        .unwrap_or_default();
    from_path.into_iter().chain(TMUX_FALLBACK_PATHS.iter().map(PathBuf::from)).find(|p| p.is_file())
}

struct TestServer<'a> {
    remote: &'a FakeRemote,
    tmux: PathBuf,
}

impl TestServer<'_> {
    fn tmux(&self, args: &[&str]) -> std::process::Output {
        Command::new(&self.tmux)
            .args(["-f", "/dev/null"])
            .args(args)
            .env_clear()
            .env("HOME", &self.remote.home)
            .env("TMUX_TMPDIR", &self.remote.home)
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "xterm-256color")
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    fn panes(&self) -> Vec<(i32, String)> {
        let out = self.tmux(&["list-panes", "-a", "-F", "#{pane_pid} #{session_name}"]);
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .filter_map(|line| {
                let (pid, name) = line.split_once(' ')?;
                Some((pid.parse().ok()?, name.to_string()))
            })
            .collect()
    }
}

impl Drop for TestServer<'_> {
    fn drop(&mut self) {
        let _ = self.tmux(&["kill-server"]);
    }
}

/// 成功の経路は変えない(本物の tmux の一時のサーバー): ペインが 1 つのセッションのペインも、2 つのセッションのペインも、閉じたら Closed。
#[test]
fn ac110_7r2_on_a_real_tmux_server_a_closed_pane_still_reads_closed() {
    let tmux = real_tmux().expect("tmux is installed on this Mac and the CI runner (acceptance_req110a.rs の判断 6)");
    let remote = FakeRemote::new(false, false);
    std::os::unix::fs::symlink(&tmux, remote.home.join(".local/bin/tmux")).unwrap();
    let server = TestServer { remote: &remote, tmux };
    assert!(server.tmux(&["new-session", "-d", "-s", "solo", "-x", "80", "-y", "24", "/bin/sh"]).status.success(), "make solo");
    assert!(server.tmux(&["new-session", "-d", "-s", "pair", "-x", "80", "-y", "24", "/bin/sh"]).status.success(), "make pair");
    assert!(server.tmux(&["split-window", "-t", "pair", "/bin/sh"]).status.success(), "split pair");
    let panes = server.panes();
    let solo: Vec<i32> = panes.iter().filter(|(_, s)| s == "solo").map(|(p, _)| *p).collect();
    let pair: Vec<i32> = panes.iter().filter(|(_, s)| s == "pair").map(|(p, _)| *p).collect();
    assert_eq!((solo.len(), pair.len()), (1, 2), "test setup: {panes:?}");

    let stdout = remote.run(&remote_kill_pane_command(solo[0]).unwrap());
    assert_eq!(parse_remote_pane_kill(&stdout), RemotePaneKill::Closed, "a lone pane\n--- stdout ---\n{stdout}");
    assert!(!server.tmux(&["has-session", "-t", "=solo"]).status.success(), "the session of its only pane ended");

    let stdout = remote.run(&remote_kill_pane_command(pair[0]).unwrap());
    assert_eq!(parse_remote_pane_kill(&stdout), RemotePaneKill::Closed, "a pane beside another\n--- stdout ---\n{stdout}");
    let left: Vec<i32> = server.panes().iter().filter(|(_, s)| s == "pair").map(|(p, _)| *p).collect();
    assert_eq!(left, vec![pair[1]], "only that pane closed");
}

// ===========================================================================
// 3・4. 走査と、読みの失敗の 1 行
// ===========================================================================

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn strip_line_comments(src: &str) -> String {
    src.lines().map(|line| if line.trim_start().starts_with("//") { "" } else { line }).collect::<Vec<_>>().join("\n")
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_else(|e| panic!("read {rel}: {e}")))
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

/// `fn <name>(` の本体(`from` 以降で最初に見つかったもの)。
fn fn_body_after(code: &str, from: usize, name: &str) -> String {
    let at = from + code[from..].find(&format!("fn {name}(")).unwrap_or_else(|| panic!("fn {name} must exist"));
    let open = at + code[at..].find('{').unwrap();
    code[open..=matching_close(code, open)].to_string()
}

/// 1: トレイトに `run_within` があり、`SshRootMachine` は上限を受けて ExecPool の上限つきの実行(`run_fixed_command_within`)に届く。
#[test]
fn ac110_7r1_the_ssh_machine_runs_within_the_limit_it_is_given() {
    let trait_code = code_of("src/agent_panel/remote.rs");
    let at = trait_code.find("pub trait RemoteMachine").expect("the trait RemoteMachine");
    let trait_body = &trait_code[at..=matching_close(&trait_code, at + trait_code[at..].find('{').unwrap())];
    assert!(trait_body.contains("fn run_within("), "RemoteMachine has run_within: {trait_body}");
    assert!(fn_body_after(trait_body, 0, "run_within").contains("self.run("), "its default runs `run`");

    let panel = code_of("src/commands/agent_panel.rs");
    let at = panel.find("impl RemoteMachine for SshRootMachine").expect("impl RemoteMachine for SshRootMachine");
    let body = fn_body_after(&panel, at, "run_within");
    assert!(!body.contains("run_remote("), "SshRootMachine::run_within does not go through the 15 s run_remote: {body}");
    let way = format!("{panel}\n{}", code_of("src/commands/tmux.rs"));
    assert!(way.contains("run_fixed_command_within("), "the ssh run with a limit goes to run_fixed_command_within");
}

/// 3: 使われていない `remote_pane_selected` は src のどこにも無い(doc のリンクも)。
#[test]
fn ac110_7r3_the_unused_remote_pane_selected_is_gone() {
    fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                out.push(path);
            }
        }
    }
    let mut files = Vec::new();
    walk(&manifest_dir().join("src"), &mut files);
    assert!(!files.is_empty());
    for path in files {
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains("remote_pane_selected"), "{}: remote_pane_selected is removed (parse_remote_pane_selection reads a run)", path.display());
    }
    assert!(code_of("src/agent_panel/remote.rs").contains("fn parse_remote_pane_selection("), "the reader that stays");
}

/// 4: マシンに届かない・読めないときの 1 行は、改行・制御文字なしで 300 字ほど。`ClaudeNotFound` の長い PATH がそのまま出ない。
#[test]
fn ac110_7r4_a_failure_to_read_the_machine_is_one_short_line() {
    let long_path: String = (0..200).map(|i| format!("/opt/tool-{i:03}/bin:")).collect::<String>().chars().take(2000).collect();
    assert!(long_path.chars().count() >= 1900, "test setup: a long PATH");
    let line = remote_failure_line(HOST, &RemoteFailure::ClaudeNotFound { searched: long_path.clone() });
    assert!(line.starts_with("Claude Code was not found on mini."), "{line:?}");
    assert!(line.chars().count() <= 301, "about 300 characters (an ellipsis may follow): {} chars", line.chars().count());
    assert!(one_line(&line), "{line:?}");

    let cases = [
        RemoteFailure::Unreachable("ssh: connect to host mini\nport 22:\x1b[31m Connection refused\r".into()),
        RemoteFailure::Failed { exit_code: Some(1), stderr_first_line: format!("\x07bad\t{}", "x".repeat(1000)) },
        RemoteFailure::Unreadable(format!("{}\n{}", "y".repeat(500), "z".repeat(500))),
        RemoteFailure::TimedOut,
        RemoteFailure::AuthFailed,
    ];
    for failure in cases {
        let line = remote_failure_line(HOST, &failure);
        assert!(one_line(&line), "{failure:?}: one line without control characters: {line:?}");
        assert!(line.chars().count() <= 301, "{failure:?}: about 300 characters: {} chars", line.chars().count());
    }
}

/// 4: Agents の窓のリモートの行で、読みの失敗の 1 行は `remote_failure_line(` を通る(`remote_failure_message(` を直に使わない)。
#[test]
fn ac110_7r4_the_agents_window_row_uses_the_short_line() {
    let code = code_of("src/commands/agent_end.rs");
    let body = fn_body_after(&code, 0, "end_agents_window_remote_row");
    assert!(body.contains("remote_failure_line("), "end_agents_window_remote_row: the failure is the cleaned, short line: {body}");
    assert!(!body.contains("remote_failure_message("), "end_agents_window_remote_row: not the raw message: {body}");
}
