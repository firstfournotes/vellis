//! 要件102(Agents のパネル)仕上げの直し 2 — 2 回目の /code-review の指摘 0・00・1 の受け入れテスト(Rust の側。
//! docs/requirements/req-102.md の周回0 の 2・契約3 の 4・契約11 の 6)。指摘 2(nit)は直さない(team-lead の決定)。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req102d-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。由谷の既定の
//! tmux サーバー・本物の claude / codex・`~/.claude`・`~/.codex` には触れない(Codex は、pid を書いて 7501 を `printf` で出し、`exec sleep` で
//! 待つだけの偽のシェルの台本で代える)。中継はビルドした実行ファイル(`CARGO_BIN_EXE_vellis`)を使う。
//!
//! ## 実装への契約(test-writer 2026-12-10 直し 2。implementer はこれに従う)
//! ### 0: 中継は終わるときにファイルを `state=clear` で書き直す
//! - `vellis --agents-tmux-relay <FILE>`(実行ファイルの中継のモード)は、**入力の終わり**(利用者が同じペインに `pipe-pane` を掛け替えた・
//!   ペインが閉じた)で、`<FILE>` を本文 `state=clear` で書き直してから 0 で終わる(本文が来ていてもいなくても)。読む側
//!   (`read_relayed` → `parse_relayed_status`)では `None`=`? Unknown`。ファイルは消さない
//! - 純関数 `relay::run_tmux_relay(input, file)` の振る舞いは**変えない**(入力の終わりまで読み、最後の root の本文を書くだけ。本文が来な
//!   ければファイルを作らない。acceptance_req102.rs・acceptance_req102c.rs の単体のテストのまま)。`state=clear` を書くのは実行ファイルの
//!   中継のモード(main.rs の分かれ道か、そこから呼ぶ relay.rs の関数)。main.rs は今までどおり IPC の probe より前で分かれ、
//!   `run_tmux_relay(` を呼ぶ
//! ### 00: 中継は、掛けたときの Codex が終わったら自分で終わる
//! - `pub const RELAY_PID_FLAG: &str = "--agents-tmux-relay-pid";`(`agent_panel::relay`)
//! - `vellis_lib::cli::Cli` に `#[arg(long = "agents-tmux-relay-pid", hide = true, value_name = "PID", requires = "agents_tmux_relay")]
//!   pub agents_tmux_relay_pid: Option<i32>`(中継のモードのときだけ意味を持つ。これだけでは受け付けない)
//! - `pub const RELAY_PID_CHECK_INTERVAL: Duration`(`agent_panel::relay`。0 より長く **1 秒以下**)
//! - 実行ファイルの中継のモードは、`--agents-tmux-relay-pid <PID>` があれば、その pid が生きているかを `RELAY_PID_CHECK_INTERVAL` ごとに見て
//!   (`agents::process::pid_alive` を使ってよい)、**いなくなったら(掛けたときにもういなかったときも)**`<FILE>` を `state=clear` で書き直して
//!   0 で終わる(標準入力がまだ開いていても)。生きている間は終わらない。tmux は呼ばない
//!   (推奨: 入力を読む側の書き込みと `state=clear` の書き込みが重ならないよう、同じ錠で書くか、書き込みの途中で終わらない形にする)
//! - `pub fn relay_command_watching(exe: &Path, file: &Path, codex_pid: i32) -> Option<String>`(`agent_panel::relay`):
//!   `Some(format!("{} {RELAY_PID_FLAG} {codex_pid}", relay_command(exe, file)))`。pid は数字だけなので逃がさない(`#`→`##`・`%`→`%%` の
//!   逃がしは `relay_command` のまま)。`codex_pid <= 0` → `None`
//! - `agent_panel::RelayTarget` に `pub codex_pid: i32` を足す(`RelayTarget { tty, server_pid, codex_pid }`。`agents/state.rs` の
//!   `snapshot` は Codex の行の `pid` を入れる)。`attach_codex_relays` は `relay_command_watching(exe, &file, target.codex_pid)` の命令を
//!   `pipe_relay_if_free(` に渡す(`None` のペインには掛けない)。`#{pane_pipe}` が 1 でファイルがあるときの扱いは今のまま
//! - tmux 3.8a は、中継が終わっただけでは `#{pane_pipe}` を 0 に戻さない(ペインに次の出力が来て書き込みが失敗したときに外す。
//!   使い捨てのサーバーで確かめた)。だから実機のテストは、Codex が終わった後に「シェルを使い続ける」(ペインに出力がある)ことで
//!   `#{pane_pipe}` が 0 に戻り、利用者の `pipe-pane -o` のトグルがログを始めることを確かめる
//! ### 1: claude-attach のタブを表にして見ている間に終わった Done も既読にする(取り直しの側=Rust)
//! - `pub fn seen_background_keys(shown: &[(String, u32)], focused: &dyn Fn(&str) -> bool, attach_of: &dyn Fn(&str, u32) -> Option<String>,
//!   rows: &[AgentRow], sessions: &[ClaudeSession]) -> Vec<String>`(`agent_panel`): `shown`(窓のラベル, 表のターミナルの id)のうち、
//!   窓が前面(`focused(label)`)で、そのターミナルが claude-attach のタブ(`attach_of(label, id)` が background の id を返す)のものについて、
//!   `background_row_key(rows, sessions, id)` の鍵を `shown` の順に返す(引けないものは飛ばす)
//! - `AgentsState::shown_terminals(&self) -> Vec<(String, u32)>`: 表のタブがターミナルの窓(`terminal_shown` で `Some` を受けた最後のもの)の
//!   (ラベル, ターミナルの id)を、ラベルの順に返す。`None` を受けた窓は入れない
//! - `agents/state.rs` に `fn mark_shown_attach_rows_read`(引数は任せる)を置き、`poll_loop` は一覧を入れた後(`apply_sessions(` の後)、
//!   次の `publish(` の前にこれを呼ぶ。中身は `shown_terminals(`・窓の `is_focused(`・`ClaudeAttachState` の `session_of(`・
//!   `seen_background_keys(` で鍵を引き、`mark_read(` する(行は控えた一覧 `last_published` の This Mac の行、セッションは `sessions()`)
//! - Web の側は変えない(一覧の知らせのたびに `agents_terminal_shown` を送り直す案は、その command が `publish` してまた知らせが来るので
//!   採らない)
//!
//! ## 赤の源
//! `RELAY_PID_FLAG`・`RELAY_PID_CHECK_INTERVAL`・`relay_command_watching`・`Cli::agents_tmux_relay_pid`・`RelayTarget::codex_pid`・
//! `seen_background_keys`・`AgentsState::shown_terminals` が無いので、このファイルはコンパイルで赤(全テストが巻き込まれる)。
//! あわせて acceptance_req102.rs の `ac102_12_the_built_binary_relay_ends_with_its_input` の最後の確かめを `state=clear` に改めた
//! (指摘 0。今の中継は入力の終わりで何も書かないので赤)。
//!
//! ## 判断の記録(test-writer 2026-12-10 直し 2)
//! - 0 の `state=clear` は実行ファイルの中継のモードで書き、純関数 `run_tmux_relay` は変えない(単体のテスト 3 件が「入力の終わりの後に
//!   最後の本文が残る・本文が無ければファイルを作らない」を確かめているので、書き換えを避ける)。書き換えたのは、実行ファイルの入力の
//!   終わりを確かめる 1 件の最後の値だけ
//! - 00 の命令は `relay_command` の形を変えず、pid を足す関数 `relay_command_watching` を新しく置いた(`relay_command(exe, file)` を
//!   2 つの引数で呼ぶこの件のテストが 7 か所あり、書き換えを避ける)。pid が 0 以下は `kill(0, 0)` がプロセスの群れを指すので掛けない
//! - 00 で tmux は `#{pane_pipe}` をすぐには 0 に戻さない(上の契約)。残るのは「Codex が終わり、ペインに何も出ないうちに、利用者が
//!   ログの bind を押す」ときだけ(そのときは前と同じく 1 回目の bind が死んだ pipe を外すだけになる)。シェルのプロンプトで 1 文字でも
//!   打てば外れる。これを無くすには Vellis から `pipe-pane -t %N` で外す(tmux を呼び足す)ほかない。報告で知らせる
//! - 1 は取り直しの側(Rust)で既読にする案を採った(Web が一覧の知らせのたびに送り直すと、`agents_terminal_shown` が `publish` して
//!   知らせが来るので、表が claude-attach で前面の間、知らせと送り直しが止まらない)

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use clap::Parser;

use vellis_lib::agent_panel::codex::parse_relayed_status;
use vellis_lib::agent_panel::relay::{relay_command, RELAY_FLAG};
use vellis_lib::agent_panel::{attach_codex_relays, read_relayed, RelayTarget};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::agents::AgentsState;
use vellis_lib::cli::Cli;
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
const NOW: u64 = 1_796_500_000_000;
const CLEARED: &str = "state=clear";

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// 直し 2 の新しい口(形を固定する。中身は実装をそのまま呼ぶ)
// ---------------------------------------------------------------------------

fn relay_pid_flag() -> &'static str {
    vellis_lib::agent_panel::relay::RELAY_PID_FLAG
}

fn relay_pid_check_interval() -> Duration {
    vellis_lib::agent_panel::relay::RELAY_PID_CHECK_INTERVAL
}

fn relay_command_watching(exe: &Path, file: &Path, codex_pid: i32) -> Option<String> {
    vellis_lib::agent_panel::relay::relay_command_watching(exe, file, codex_pid)
}

fn relay_pid_of(cli: &Cli) -> Option<i32> {
    cli.agents_tmux_relay_pid
}

fn relay_target(tty: &str, server_pid: i32, codex_pid: i32) -> RelayTarget {
    RelayTarget { tty: tty.to_string(), server_pid, codex_pid }
}

fn seen_background_keys(
    shown: &[(String, u32)],
    focused: &dyn Fn(&str) -> bool,
    attach_of: &dyn Fn(&str, u32) -> Option<String>,
    rows: &[AgentRow],
    sessions: &[ClaudeSession],
) -> Vec<String> {
    vellis_lib::agent_panel::seen_background_keys(shown, focused, attach_of, rows, sessions)
}

fn shown_terminals(state: &AgentsState) -> Vec<(String, u32)> {
    state.shown_terminals()
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req102c.rs と同じ読み方
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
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
    strip_line_comments(&read_source_or_empty(rel))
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
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic)).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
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

fn read_or_empty(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// テストが起こしたプロセスを、テストが途中で落ちても残さない(kill して wait する=ゾンビも残さない)。
struct Reaped(Child);

impl Drop for Reaped {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// ビルドした実行ファイルの中継を、使い捨ての HOME で起こす(標準入力は開いたまま返す)。
fn spawn_relay(dir: &Path, file: &Path, codex_pid: Option<i32>) -> Reaped {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_vellis"));
    cmd.arg(RELAY_FLAG).arg(file);
    if let Some(pid) = codex_pid {
        cmd.arg(relay_pid_flag()).arg(pid.to_string());
    }
    let child = cmd
        .env("XDG_RUNTIME_DIR", dir)
        .env("HOME", dir)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn the built vellis binary");
    Reaped(child)
}

/// `bound` のうちに終われば終了コード、終わらなければ `None`。
fn exit_code_within(child: &mut Child, bound: Duration) -> Option<Option<i32>> {
    let deadline = Instant::now() + bound;
    loop {
        if let Some(status) = child.try_wait().expect("poll vellis") {
            return Some(status.code());
        }
        if Instant::now() >= deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

/// 偽の Codex(長く眠るだけのプロセス)。テストの子なので、止めたら wait で片づける(ゾンビは kill(pid, 0) で生きて見える)。
fn spawn_fake_codex() -> Reaped {
    Reaped(Command::new("/bin/sleep").arg("120").stdin(Stdio::null()).spawn().expect("spawn sleep"))
}

/// もういない pid(起こして終わらせ、片づけたもの)。
fn a_gone_pid() -> i32 {
    let mut gone = Command::new("/usr/bin/true").spawn().expect("spawn true");
    let pid = gone.id() as i32;
    gone.wait().expect("wait true");
    pid
}

// ---------------------------------------------------------------------------
// 0: 入力の終わりで state=clear
// ---------------------------------------------------------------------------

#[test]
fn fix2_code0_the_built_relay_clears_the_file_at_the_end_of_its_input() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-21");
    let mut relay = spawn_relay(dir.path(), &file, None);
    {
        let mut pipe = relay.0.stdin.take().expect("stdin");
        pipe.write_all(b"text\x1b]7501;state=working:app=codex\x07more").unwrap();
        pipe.flush().unwrap();
        assert!(
            wait_until(WAIT, || read_or_empty(&file) == "state=working:app=codex"),
            "while the input is open, the last body is in the file: {:?}",
            read_or_empty(&file)
        );
        // ここで pipe を落とす=入力の終わり(利用者が pipe-pane を掛け替えた・ペインが閉じた)
    }
    assert_eq!(exit_code_within(&mut relay.0, WAIT), Some(Some(0)), "the relay exits 0 at the end of its input");
    assert_eq!(read_or_empty(&file), CLEARED, "at its end the relay rewrites the file with state=clear (code-review 2 の 0)");
    assert_eq!(read_relayed(&file), None, "what the poller reads of it: nothing = ? Unknown");
    assert_eq!(parse_relayed_status(CLEARED, 1), None);
}

// ---------------------------------------------------------------------------
// 00: 掛けたときの Codex が終わったら、中継は自分で終わる
// ---------------------------------------------------------------------------

#[test]
fn fix2_code00_the_relay_flag_names_and_the_check_interval() {
    assert_eq!(relay_pid_flag(), "--agents-tmux-relay-pid");
    let interval = relay_pid_check_interval();
    assert!(interval > Duration::ZERO, "the relay looks at the pid now and then ({interval:?})");
    assert!(interval <= Duration::from_secs(1), "…at least once a second ({interval:?})");
}

#[test]
fn fix2_code00_the_cli_takes_the_codex_pid_only_with_the_relay() {
    let cli = Cli::parse_from(["vellis", "--agents-tmux-relay", "/tmp/tmux-pane-3", "--agents-tmux-relay-pid", "4242"]);
    assert_eq!(cli.agents_tmux_relay, Some(PathBuf::from("/tmp/tmux-pane-3")));
    assert_eq!(relay_pid_of(&cli), Some(4242));
    assert!(cli.path.is_none(), "neither is the path to open");
    let bare = Cli::parse_from(["vellis", "--agents-tmux-relay", "/tmp/tmux-pane-3"]);
    assert_eq!(relay_pid_of(&bare), None, "without the pid: the relay ends with its input only (as before)");
    assert_eq!(relay_pid_of(&Cli::parse_from(["vellis", "README.md"])), None);
    assert!(
        Cli::try_parse_from(["vellis", "--agents-tmux-relay-pid", "4242"]).is_err(),
        "the pid means nothing without --agents-tmux-relay"
    );
}

#[test]
fn fix2_code00_main_reads_the_pid_before_the_ipc_probe() {
    let main = code_of("src/main.rs");
    let pid = main.find("agents_tmux_relay_pid").expect("main.rs hands cli.agents_tmux_relay_pid to the relay");
    let probe = main.find("IpcClient::probe(").expect("main.rs probes the running instance");
    assert!(pid < probe, "inside the relay's branch, before the IPC probe (never starts or wakes the app)");
    assert!(main.contains("run_tmux_relay("), "the input is still read by run_tmux_relay");
}

#[test]
fn fix2_code00_relay_command_watching_adds_the_pid_to_the_escaped_command() {
    let exe = Path::new("/Applications/Vellis.app/Contents/MacOS/vellis");
    let file = Path::new("/Users/someone/Library/Caches/vellis/agents/tmux-123/tmux-pane-3");
    assert_eq!(
        relay_command_watching(exe, file, 4242),
        Some(
            "'/Applications/Vellis.app/Contents/MacOS/vellis' --agents-tmux-relay '/Users/someone/Library/Caches/vellis/agents/tmux-123/tmux-pane-3' --agents-tmux-relay-pid 4242"
                .to_string()
        )
    );
    // 書式の逃がし(security 1)は relay_command のまま。pid は数字だけ
    let odd_exe = Path::new("/Users/someone/#Tools/it's/vellis");
    let odd_file = Path::new("/c/a#{pane_id}%Y/tmux-pane-3");
    assert_eq!(
        relay_command_watching(odd_exe, odd_file, 77),
        Some(format!("{} --agents-tmux-relay-pid 77", relay_command(odd_exe, odd_file)))
    );
    for bad in [0, -1, -4242] {
        assert_eq!(relay_command_watching(exe, file, bad), None, "{bad}: kill(pid, 0) would not name one process");
    }
}

#[test]
fn fix2_code00_the_built_relay_ends_when_its_codex_ends_even_with_its_input_open() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-22");
    let mut codex = spawn_fake_codex();
    let codex_pid = codex.0.id() as i32;
    let mut relay = spawn_relay(dir.path(), &file, Some(codex_pid));
    let mut pipe = relay.0.stdin.take().expect("stdin");
    pipe.write_all(b"\x1b]7501;state=working:app=codex\x07").unwrap();
    pipe.flush().unwrap();
    assert!(
        wait_until(WAIT, || read_or_empty(&file) == "state=working:app=codex"),
        "the relay relays while its Codex lives: {:?}",
        read_or_empty(&file)
    );
    std::thread::sleep(relay_pid_check_interval() * 2 + Duration::from_millis(300));
    assert!(relay.0.try_wait().expect("poll vellis").is_none(), "while its Codex lives, the relay stays");
    assert_eq!(read_or_empty(&file), "state=working:app=codex");

    // Codex が終わる(テストの子なので wait で片づける)。入力(pipe)は開いたまま
    let _ = codex.0.kill();
    let _ = codex.0.wait();
    let bound = relay_pid_check_interval() + Duration::from_secs(3);
    assert_eq!(
        exit_code_within(&mut relay.0, bound),
        Some(Some(0)),
        "within {bound:?} of its Codex's end, the relay ends by itself and exits 0 (code-review 2 の 00)"
    );
    assert_eq!(read_or_empty(&file), CLEARED, "…after rewriting the file with state=clear");
    assert_eq!(read_relayed(&file), None);
    drop(pipe);
}

#[test]
fn fix2_code00_the_built_relay_ends_at_once_when_its_codex_is_already_gone() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-23");
    let gone = a_gone_pid();
    let mut relay = spawn_relay(dir.path(), &file, Some(gone));
    let pipe = relay.0.stdin.take().expect("stdin");
    let bound = relay_pid_check_interval() + Duration::from_secs(3);
    assert_eq!(
        exit_code_within(&mut relay.0, bound),
        Some(Some(0)),
        "a Codex that is gone when the relay starts: the relay ends within {bound:?}"
    );
    assert_eq!(read_or_empty(&file), CLEARED);
    drop(pipe);
}

// ---------------------------------------------------------------------------
// 0・00: 実際の tmux(試験用の -L のサーバー)
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(既定のサーバーには触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
}

impl TestServer {
    fn new(name: &str) -> Self {
        let socket = format!("req102d-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        Self { client, socket }
    }

    /// このサーバーにだけ tmux を直に送る(試験の用意と観察だけに使う)。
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

    fn pane_of(&self, session_id: &str) -> String {
        self.raw(&["list-panes", "-t", session_id, "-F", "#{pane_id}"]).lines().next().expect("a pane").to_string()
    }

    fn pane_pipe(&self, pane: &str) -> String {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_pipe}"])
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req102d-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// ペインの中の偽の Codex: 自分の pid を書き、合図のファイルを待って 7501 を出し、同じ pid のまま眠る。
const FAKE_CODEX: &str = "#!/bin/sh\n\
echo $$ > \"$1\"\n\
while [ ! -e \"$2\" ]; do sleep 0.1; done\n\
printf '\\033]7501;state=working:app=codex\\007'\n\
exec sleep 600\n";

/// 偽の Codex をペインで動かし、Vellis の取り直しと同じ道(`attach_codex_relays`)で、ビルドした実行ファイルの中継を掛ける。
/// 戻り値=(ペイン, 中継のファイル, 偽の Codex の pid)。中継のファイルに working が入るまで待つ。
fn codex_with_the_relay(server: &TestServer, dir: &Path, session: &str) -> (String, PathBuf, i32) {
    let script = dir.join("fake-codex.sh");
    std::fs::write(&script, FAKE_CODEX).unwrap();
    let pid_file = dir.join("codex.pid");
    let go = dir.join("codex.go");
    let pane = server.pane_of(session);
    assert_eq!(server.pane_pipe(&pane), "0", "test setup: no pipe yet");
    server
        .client
        .send_line(session, &format!("sh {} {} {}", sh_quote(&script.to_string_lossy()), sh_quote(&pid_file.to_string_lossy()), sh_quote(&go.to_string_lossy())))
        .expect("send-keys");
    assert!(wait_until(WAIT, || read_or_empty(&pid_file).trim().parse::<i32>().is_ok()), "test setup: the fake Codex wrote its pid");
    let codex_pid: i32 = read_or_empty(&pid_file).trim().parse().unwrap();
    let tty = server.raw(&["display-message", "-p", "-t", &pane, "#{pane_tty}"]);
    let ps_tty = tty.trim_start_matches("/dev/").to_string();
    let server_pid: i32 = server.raw(&["display-message", "-p", "#{pid}"]).parse().expect("the server's pid");
    let base = dir.join("relays");
    let files = attach_codex_relays(
        &server.client,
        &[relay_target(&ps_tty, server_pid, codex_pid)],
        &base,
        Path::new(env!("CARGO_BIN_EXE_vellis")),
    );
    let file = files.get(&ps_tty).cloned().expect("the relay was attached to the Codex's pane (pane_pipe was 0)");
    assert_eq!(server.pane_pipe(&pane), "1", "the relay is attached");
    std::fs::write(&go, "").unwrap();
    assert!(
        wait_until(WAIT, || read_or_empty(&file) == "state=working:app=codex"),
        "the relay relays the fake Codex's 7501: {:?}",
        read_or_empty(&file)
    );
    (pane, file, codex_pid)
}

#[test]
fn fix2_code0_a_pipe_the_user_puts_on_the_pane_ends_the_relay_and_the_row_is_unknown_on_a_real_server() {
    let server = TestServer::new("replace");
    let dir = tempfile::tempdir().unwrap();
    let session = server.client.new_session("codex", dir.path()).expect("new-session");
    let (pane, file, codex_pid) = codex_with_the_relay(&server, dir.path(), &session);

    // 利用者が同じペインに自分の pipe を掛ける(-o なし=置き換え)。Codex はまだ動いている
    let user_log = dir.path().join("user.log");
    server.raw(&["pipe-pane", "-O", "-t", &pane, &format!("cat >> {}", sh_quote(&user_log.to_string_lossy()))]);
    assert_eq!(server.pane_pipe(&pane), "1", "the user's pipe");
    assert!(
        wait_until(WAIT, || read_or_empty(&file) == CLEARED),
        "the replaced relay ends and rewrites its file with state=clear (code-review 2 の 0): {:?}",
        read_or_empty(&file)
    );
    assert_eq!(read_relayed(&file), None, "the Codex row is ? Unknown, not the last state before the user's pipe");

    // 次の取り直し: pane_pipe が 1 で中継のファイルがある → 掛け直さない(今のまま)。読んでも ? Unknown
    let tty = server.raw(&["display-message", "-p", "-t", &pane, "#{pane_tty}"]);
    let ps_tty = tty.trim_start_matches("/dev/").to_string();
    let server_pid: i32 = server.raw(&["display-message", "-p", "#{pid}"]).parse().unwrap();
    let again = attach_codex_relays(
        &server.client,
        &[relay_target(&ps_tty, server_pid, codex_pid)],
        &dir.path().join("relays"),
        Path::new(env!("CARGO_BIN_EXE_vellis")),
    );
    assert_eq!(again.get(&ps_tty), Some(&file), "a pane with a pipe and the relay's file: not attached again, the file is read (as before)");
    assert_eq!(read_relayed(&file), None, "…and it reads as nothing: ? Unknown until the pane is free again");
    // 利用者の pipe は外されず、ペインの出力を受け続ける(契約11 の 6)。偽の Codex を止めてシェルに戻し、1 行出す
    let _ = Command::new("/bin/kill").arg(codex_pid.to_string()).status();
    std::thread::sleep(Duration::from_millis(300));
    server.client.send_line(&session, "echo marker-user-pipe").expect("send-keys");
    assert!(wait_until(WAIT, || read_or_empty(&user_log).contains("marker-user-pipe")), "the user's pipe still gets the pane's output");
    assert_eq!(server.pane_pipe(&pane), "1", "the user's pipe is left on");
}

#[test]
fn fix2_code00_after_its_codex_ends_the_relay_leaves_the_pane_and_the_users_log_toggle_starts_a_log_on_a_real_server() {
    let server = TestServer::new("ends");
    let dir = tempfile::tempdir().unwrap();
    let session = server.client.new_session("codex", dir.path()).expect("new-session");
    let (pane, file, codex_pid) = codex_with_the_relay(&server, dir.path(), &session);

    // Codex が生きている間は、中継は残る(pipe は掛かったまま)
    std::thread::sleep(relay_pid_check_interval() * 2 + Duration::from_millis(300));
    assert_eq!(server.pane_pipe(&pane), "1", "the relay stays while its Codex lives");
    assert_eq!(read_or_empty(&file), "state=working:app=codex");

    // Codex が終わる(ペインのシェルが片づける)→ 中継は自分で終わり、ファイルは state=clear
    let killed = Command::new("/bin/kill").arg(codex_pid.to_string()).status().expect("kill the fake Codex");
    assert!(killed.success(), "test setup: the fake Codex was stopped");
    let bound = relay_pid_check_interval() + Duration::from_secs(5);
    assert!(
        wait_until(bound, || read_or_empty(&file) == CLEARED),
        "within {bound:?} of its Codex's end, the relay rewrites its file with state=clear (code-review 2 の 00): {:?}",
        read_or_empty(&file)
    );
    assert_eq!(read_relayed(&file), None);

    // シェルを使い続ける(ペインに出力がある)うちに、tmux は終わった中継の pipe を外す=#{pane_pipe} が 0 に戻る
    let mut ticks = 0;
    let freed = wait_until(WAIT, || {
        ticks += 1;
        let _ = server.client.send_line(&session, &format!("echo tick-{ticks}"));
        std::thread::sleep(Duration::from_millis(150));
        server.pane_pipe(&pane) == "0"
    });
    assert!(freed, "the pane's pipe is gone once the relay has ended and the shell is used again (#{{pane_pipe}} = 0)");

    // 利用者のログの bind(pipe-pane -o のトグル)は、1 回でログを始める(Vellis の中継を外すだけで終わらない)
    let user_log = dir.path().join("tmux.log");
    server.raw(&["pipe-pane", "-o", "-t", &pane, &format!("cat >> {}", sh_quote(&user_log.to_string_lossy()))]);
    assert_eq!(server.pane_pipe(&pane), "1", "the user's toggle turned a log on");
    server.client.send_line(&session, "echo marker-user-log").expect("send-keys");
    assert!(
        wait_until(WAIT, || read_or_empty(&user_log).contains("marker-user-log")),
        "the user's log gets the pane's output at the first press"
    );
    assert_eq!(read_or_empty(&file), CLEARED, "the ended relay wrote nothing more");
}

// ---------------------------------------------------------------------------
// 1: claude-attach のタブを表にして見ている間に終わった Done も既読
// ---------------------------------------------------------------------------

fn row(key: &str, origin: Origin, status: RowStatus, pid: Option<i32>, session_id: Option<&str>) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: None,
        session_id: session_id.map(str::to_string),
        pid,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn background_session(pid: Option<i32>, id: &str, session_id: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(session_id.to_string()),
        pid,
        cwd: Some("/Users/someone/work/vellis".to_string()),
        kind: Some(SessionKind::Background),
        name: Some("nightly".to_string()),
        ..Default::default()
    }
}

#[test]
fn fix2_code1_the_background_rows_of_the_attach_tabs_shown_in_front_are_seen() {
    let sessions = vec![
        background_session(Some(45898), "d14cba8b", "d14cba8b-6336-40e6-806c-16130d274549"),
        background_session(None, "a1b2c3d4", "a1b2c3d4-0000-0000-0000-000000000000"),
        background_session(Some(51000), "e5f6a7b8", "e5f6a7b8-1111-1111-1111-111111111111"),
    ];
    let rows = vec![
        row("pid:777", Origin::Other { tty: None }, RowStatus::Done, Some(777), Some("zzz")),
        row("pid:45898", Origin::Background { tty: None }, RowStatus::Done, Some(45898), Some("d14cba8b-6336-40e6-806c-16130d274549")),
        row("session:a1b2c3d4", Origin::Background { tty: None }, RowStatus::Done, None, Some("a1b2c3d4-0000-0000-0000-000000000000")),
        row("pid:51000", Origin::Background { tty: None }, RowStatus::Done, Some(51000), Some("e5f6a7b8-1111-1111-1111-111111111111")),
    ];
    // main: 前面・claude-attach(d14cba8b)/ vellis-2: 前面・ふつうのターミナル / vellis-3: 後ろ・claude-attach(a1b2c3d4)/
    // vellis-4: 前面・claude-attach(e5f6a7b8)/ vellis-5: 前面・一覧に無い id
    let shown = vec![
        ("main".to_string(), 12u32),
        ("vellis-2".to_string(), 5),
        ("vellis-3".to_string(), 7),
        ("vellis-4".to_string(), 9),
        ("vellis-5".to_string(), 3),
    ];
    let focused = |label: &str| label != "vellis-3";
    let attach_of = |label: &str, id: u32| match (label, id) {
        ("main", 12) => Some("d14cba8b".to_string()),
        ("vellis-3", 7) => Some("a1b2c3d4".to_string()),
        ("vellis-4", 9) => Some("e5f6a7b8".to_string()),
        ("vellis-5", 3) => Some("ffff0000".to_string()),
        _ => None,
    };
    assert_eq!(
        seen_background_keys(&shown, &focused, &attach_of, &rows, &sessions),
        vec!["pid:45898".to_string(), "pid:51000".to_string()],
        "only a claude-attach tab shown in a window in front marks its Background row (code-review 2 の 1)"
    );
    let nothing_in_front = |_: &str| false;
    assert!(seen_background_keys(&shown, &nothing_in_front, &attach_of, &rows, &sessions).is_empty(), "no window in front: nothing is seen");
    let no_attach = |_: &str, _: u32| None;
    assert!(seen_background_keys(&shown, &focused, &no_attach, &rows, &sessions).is_empty(), "no claude-attach tab shown: nothing");
    assert!(seen_background_keys(&[], &focused, &attach_of, &rows, &sessions).is_empty());
    assert!(seen_background_keys(&shown, &focused, &attach_of, &[], &sessions).is_empty(), "no rows yet: nothing");
}

#[test]
fn fix2_code1_agents_state_tells_which_terminal_each_window_shows() {
    let state = AgentsState::default();
    assert!(shown_terminals(&state).is_empty());
    state.terminal_shown("vellis-2", Some(5), false);
    state.terminal_shown("main", Some(12), false);
    state.terminal_shown("vellis-3", None, false);
    assert_eq!(shown_terminals(&state), vec![("main".to_string(), 12), ("vellis-2".to_string(), 5)], "by label; a window showing no terminal is left out");
    state.terminal_shown("main", None, false);
    state.terminal_shown("vellis-2", Some(6), true);
    assert_eq!(shown_terminals(&state), vec![("vellis-2".to_string(), 6)], "the last one each window told");
}

#[test]
fn fix2_code1_the_poller_marks_the_shown_attach_rows_read_before_it_publishes() {
    let code = code_of("src/agents/state.rs");
    let poll = fn_body(&code, "poll_loop");
    let applied = poll.find("apply_sessions(").expect("poll_loop puts the new list in (as before)");
    let publish = applied + poll[applied..].find("publish(").expect("…and sends it out (as before)");
    poll[applied..publish]
        .find("mark_shown_attach_rows_read(")
        .expect("between putting the new list in and sending it out, poll_loop marks the Background rows of the claude-attach tabs shown in front read (code-review 2 の 1)");
    let helper = fn_body(&code, "mark_shown_attach_rows_read");
    for needed in ["shown_terminals(", "is_focused(", "session_of(", "seen_background_keys(", "mark_read("] {
        assert!(helper.contains(needed), "mark_shown_attach_rows_read uses {needed}");
    }
}
