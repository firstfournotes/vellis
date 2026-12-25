//! 要件111(Sessions のパネル)ステージ2 の受け入れテスト(3)— ssh の root の窓で、接続先に無いフォルダにはセッションを作らない
//! (docs/requirements/req-111.md 契約8・19 / AC-111-7・15。code-review 1 回目の指摘 2。要件108 契約16)。
//!
//! 起きていること: ツリーの `docs` を接続先で消してから Open in Terminal を押すと、フォルダの有無を確かめないので、tmux の `-c` が
//! ホームに落ち、`docs` という名前のセッションがホームで開く。契約8 は「そのフォルダを作業のフォルダにしたセッション」。手元の窓は
//! `Folder not found: <パス>.` の 1 行で断る(`commands/tmux.rs` の `tmux_new_session`)。契約19 は手元と同じ扱いを求める。
//!
//! ## implementer への契約(test-writer 2026-12-23)
//! ```rust
//! // src-tauri/src/tmux/remote.rs
//! /// 決まった形のコマンドが、作業のフォルダが接続先にディレクトリとして無いときに出す行(値なし)。tmux の印の後・DONE の印の前。
//! pub const REMOTE_TMUX_MARK_NO_FOLDER: &str = "__VELLIS_TMUX_NO_FOLDER__";
//! pub enum RemoteTmuxRun { …, /* 足す */ NoFolder }
//! /// 新しいセッションの 1 回の答え(標準出力か、動かせなかった失敗)を読む: 作ったセッションの id・作れなければ None。フォルダが
//! /// 無ければ Err("Folder not found: <folder>.")(手元と同じ文)。ほかは今の `remote_tmux_run_session` と同じ。
//! /// `folder`= Rust が決めた作業のフォルダ(`##` にする前。接続先の出力からは取らない)。
//! pub fn remote_new_session_answer(host: &str, folder: &str, stdout: Result<String, RemoteFailure>) -> Result<Option<String>, String>;
//! ```
//! - `new_session_command_typing`(`remote_new_session_command` と `remote_background_attach_command` の共通の形): 頭に、パスを
//!   そのまま(`#` を `##` にする前)単引用符で包んだ 1 行(例 `vl_folder='…'`)を足す。1 行目 `vl_name=`・2 行目 `vl_cwd=`(`##` の
//!   形)は今のまま(acceptance_issue1045.rs)。足す行は 3 行目より後
//! - `REMOTE_TMUX_NEW_SESSION_BODY`: tmux が見つかったとき、`new-session` の前に `[ -d "$vl_folder" ]` で確かめる。無ければ tmux を
//!   1 度も呼ばず、NO_FOLDER の印と DONE の印を出して終わる。tmux が無いときは今のまま(印を出さない)
//! - `parse_remote_tmux_run`: tmux の印の後の NO_FOLDER の印 → `NoFolder`(tmux の印の前= rc ファイルの出力は数えない)。tmux が
//!   無ければ `NoTmux` が先。NO_FOLDER があっても DONE が無ければ今のまま Unreadable
//! - `commands/tmux.rs` `new_remote_session`: 作るコマンドの答えを `remote_new_session_answer(` に作業のフォルダ `cwd` を渡して読む。
//!   `run_remote_tmux(` の呼び出しは残す(acceptance_req111s2.rs の走査)。例: `run_remote_tmux(host, &cwd, &command)` を新しい
//!   セッションの専用にして中で `remote_new_session_answer(` を呼び、`kill_remote_session` は `remote_tmux_run_session(` を直に使う
//! - `agent_panel/remote.rs` `remote_attach_press`: `NoFolder` → `Notice { text: "Folder not found: <path>." }`(控えない・消す
//!   コマンドも動かさない)。`<path>`= 作るコマンドに渡したパス
//!
//! ## 赤の源
//! `REMOTE_TMUX_MARK_NO_FOLDER`・`RemoteTmuxRun::NoFolder`・`remote_new_session_answer` が無い(このファイルはコンパイルできない)。
//! それらができても、決まった形のコマンドがフォルダを確かめず、`new_remote_session`・`remote_attach_press` が答えを読まないなら赤。
//! コンパイルが通れば最初から緑の見張り: `s2c_a_folder_that_is_there_gets_its_session_as_before`。
//!
//! ## 判断の記録(test-writer 2026-12-23)
//! 1. フォルダを指定しない作成(root)も同じ確かめ。手元の `tmux_new_session` は root も `Folder not found` で断るため
//! 2. 決まった形のコマンドは Background の行を押して作るセッション(要件109 ステージ2)と共通なので、そちらも同じく断る。手元の
//!    `agent_panel_open` も root が無ければ `Folder not found: <root>.` を出す(手元と同じ)
//! 3. 確かめは作るコマンドの中でする(別の 1 回にしない)。往復を増やさず、確かめてから作るまでの間も短い
//! 4. tmux もフォルダも無いときは「tmux が無い」が先(契約19・10。今の順のまま)
//! 5. 文に接続先の名前は足さない(手元の文に合わせる)

use std::future::Future;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::remote::{
    remote_attach_press, remote_background_attach_command, remote_panel_read_with_panes, RemoteBackgroundAttaches, RemoteMachine,
    RemotePanelRead, RemoteTmuxFacts,
};
use vellis_lib::agent_panel::AgentPanelOpen;
use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::sessions::retry_default_name_on_duplicate_async;
use vellis_lib::terminal::shell_quote;
use vellis_lib::tmux::remote::{
    parse_remote_tmux_run, remote_new_session_answer, remote_new_session_command, remote_tmux_failure_message, RemoteTmuxRun,
    REMOTE_TMUX_MARK_NOT_TYPED, REMOTE_TMUX_MARK_NO_FOLDER, REMOTE_TMUX_NOT_INSTALLED_MESSAGE,
};
use vellis_lib::tmux::TmuxLaunch;

const HOST: &str = "alice@nas:2222";
const BACKGROUND_ID: &str = "7a7b7c7d";

// ===========================================================================
// 接続先の代わり: 一時の HOME と偽の tmux で、決まった形のコマンドを実際に動かす(sshd 無し。acceptance_req109b.rs と同じ形)
// ===========================================================================

/// 偽の tmux: 受けた引数を NUL で区切って `$HOME/calls` に足す(1 回の終わりに `\x1e`)。new-session には `$7`、capture-pane には
/// 変わらないプロンプトを答える(フォルダが無くても作る= 本物の tmux がホームに落ちるのと同じ)。
const FAKE_TMUX: &str = r#"#!/bin/sh
for vl_a in "$@"; do printf '%s\0' "$vl_a" >> "$HOME/calls"; done
printf '\036\0' >> "$HOME/calls"
[ "$1" = "-u" ] && shift
case "$1" in
  new-session) printf '$7\n' ;;
  capture-pane) printf 'g111$ \n' ;;
esac
exit 0
"#;

/// 接続先のログインシェルになりうるもの(この Mac にあるものだけ)。
fn shells() -> Vec<&'static str> {
    let found: Vec<&str> = ["/bin/sh", "/bin/zsh", "/bin/bash"].into_iter().filter(|s| Path::new(s).exists()).collect();
    assert!(!found.is_empty(), "test setup: a shell to run the fixed command with");
    found
}

struct Remote {
    _dir: tempfile::TempDir,
    home: PathBuf,
}

struct ShRun {
    stdout: String,
    /// 偽の tmux が受けた呼び出し(先頭の `-u` は外す)。
    calls: Vec<Vec<String>>,
}

impl Remote {
    fn new() -> Self {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let bin = home.join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("tmux"), FAKE_TMUX).unwrap();
        std::fs::set_permissions(bin.join("tmux"), std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        std::fs::create_dir_all(home.join("w")).unwrap();
        Remote { _dir: dir, home }
    }

    /// 接続先のフォルダ `w/<name>` のパス(作らない)。
    fn path(&self, name: &str) -> String {
        self.home.join("w").join(name).to_str().unwrap().to_string()
    }

    fn folder(&self, name: &str) -> String {
        let path = self.path(name);
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    /// `<shell> -c <command>` の 1 回。TMUX_TMPDIR も一時の HOME(万一本物の tmux が見つかっても既定のサーバーに届かない)。
    fn run(&self, shell: &str, command: &str) -> ShRun {
        let _ = std::fs::remove_file(self.home.join("calls"));
        let mut child = Command::new(shell)
            .arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", &self.home)
            // 書いたばかりの偽の tmux は初回が遅いことがある(acceptance_req109b.rs の R1): 見張りに切られないように。
            .env("VELLIS_TMUX_WATCHDOG_SECS", "10")
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn the shell");
        let mut out = child.stdout.take().unwrap();
        let (tx, rx) = mpsc::channel::<String>();
        std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = out.read_to_string(&mut buf);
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
        assert!(finished, "{shell}: the fixed command finishes on its own");
        let stdout = rx.recv_timeout(Duration::from_secs(3)).unwrap_or_default();

        let raw = std::fs::read(self.home.join("calls")).unwrap_or_default();
        let mut calls: Vec<Vec<String>> = Vec::new();
        let mut current: Vec<String> = Vec::new();
        for word in raw.split(|b| *b == 0) {
            let word = String::from_utf8(word.to_vec()).unwrap();
            if word == "\u{1e}" {
                if current.first().is_some_and(|w| w == "-u") {
                    current.remove(0);
                }
                calls.push(std::mem::take(&mut current));
            } else {
                current.push(word);
            }
        }
        ShRun { stdout, calls }
    }

    /// `pwned` を名前に持つファイルが、HOME か `w` のすぐ下にできていないか。
    fn pwned(&self) -> Vec<String> {
        [self.home.clone(), self.home.join("w")]
            .iter()
            .flat_map(|dir| std::fs::read_dir(dir).unwrap())
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("pwned"))
            .collect()
    }
}

fn arg_after<'a>(call: &'a [String], flag: &str) -> Option<&'a str> {
    call.iter().position(|w| w == flag).and_then(|at| call.get(at + 1)).map(String::as_str)
}

/// 同じ形の 3 つのコマンド: New Session… ▸ Terminal・Open in Terminal(Shell)/ Claude Code / Background の行を押したとき。
fn commands(folder: &str) -> Vec<(&'static str, String)> {
    let (read, _) = machine_read("/srv/notes");
    vec![
        ("shell", remote_new_session_command("docs", folder, TmuxLaunch::Shell).expect("a name and a folder")),
        ("claude", remote_new_session_command("docs", folder, TmuxLaunch::Claude).expect("a name and a folder")),
        ("attach", remote_background_attach_command("docs", folder, BACKGROUND_ID, &read.sessions).expect("a listed background id")),
    ]
}

// ===========================================================================
// 決まった形のコマンド: 無いフォルダには何も作らない
// ===========================================================================

/// 契約8・19: 作業のフォルダが接続先にディレクトリとして無ければ、tmux を呼ばずに `NoFolder` と答える。
#[test]
fn s2c_a_folder_that_is_not_there_makes_no_session() {
    let remote = Remote::new();
    std::fs::write(remote.path("a file"), "x").unwrap();
    std::os::unix::fs::symlink(remote.path("nowhere"), remote.path("dangling")).unwrap();
    // `#` を `##` にした形のフォルダだけがある: 確かめるのは書き換える前のパス。
    remote.folder("c##1");
    let cases = [
        ("deleted", remote.path("docs")),
        ("a file, not a folder", remote.path("a file")),
        ("a link to nothing", remote.path("dangling")),
        ("only the `##` form is there", remote.path("c#1")),
        ("a quote and a blank", remote.path("it's gone")),
        ("words a shell would run", remote.path("$(touch pwned1)`touch pwned2`;touch pwned3")),
    ];
    for (what, folder) in &cases {
        for (launch, command) in commands(folder) {
            for shell in shells() {
                let run = remote.run(shell, &command);
                let label = format!("{what} ({launch}, {shell})");
                assert_eq!(run.calls, Vec::<Vec<String>>::new(), "{label}: tmux is not called (nothing is made or typed)");
                assert_eq!(parse_remote_tmux_run(&run.stdout), Ok(RemoteTmuxRun::NoFolder), "{label}\n--- stdout ---\n{}", run.stdout);
                assert!(run.stdout.lines().any(|l| l.trim_end() == REMOTE_TMUX_MARK_NO_FOLDER), "{label}: the mark, no value: {}", run.stdout);
                assert_eq!(remote.pwned(), Vec::<String>::new(), "{label}: the folder's name runs nothing");
            }
        }
    }
}

/// ディレクトリとして在れば(リンクの先がディレクトリでも)今までどおり 1 つ作る。tmux に渡すのは `#` を `##` にした形(Issue #1045)。
#[test]
fn s2c_a_folder_that_is_there_gets_its_session_as_before() {
    let remote = Remote::new();
    std::os::unix::fs::symlink(remote.folder("real"), remote.path("link")).unwrap();
    let folders = [
        remote.folder("docs"),
        remote.path("link"),
        remote.folder("c#1"),
        remote.folder("d#{pid}x"),
        remote.folder("it's here"),
        remote.folder("$(touch pwned1)`touch pwned2`;touch pwned3"),
        remote.folder("メモ"),
    ];
    for folder in &folders {
        for (launch, command) in commands(folder) {
            // 語を打つ 2 つは打つ前に少し待つ: シェルごとの違いは語の無い 1 つで見る。
            for shell in if launch == "shell" { shells() } else { vec!["/bin/sh"] } {
                let run = remote.run(shell, &command);
                let label = format!("{folder:?} ({launch}, {shell})");
                let made: Vec<&Vec<String>> = run.calls.iter().filter(|c| c.first().is_some_and(|w| w == "new-session")).collect();
                assert_eq!(made.len(), 1, "{label}: one session: {:?}", run.calls);
                assert_eq!(arg_after(made[0], "-c"), Some(folder.replace('#', "##").as_str()), "{label}: {:?}", made[0]);
                let done = RemoteTmuxRun::Done { session: Some("$7".to_string()) };
                assert_eq!(parse_remote_tmux_run(&run.stdout), Ok(done), "{label}\n--- stdout ---\n{}", run.stdout);
                assert_eq!(remote.pwned(), Vec::<String>::new(), "{label}: the folder's name runs nothing");
            }
        }
    }
}

/// 要件108 契約16: 接続先で動かすのは決まった形のコマンドだけ。フォルダで変わるのは、フォルダを単引用符で包んで入れた頭の行だけ
/// (書いたままの形と、tmux に渡す `##` の形)。1・2 行目は今のまま(acceptance_issue1045.rs)。
#[test]
fn s2c_only_the_quoted_lines_of_the_folder_differ_between_commands() {
    let (one, two) = ("/srv/notes/it's #1", "/srv/other/$(x) #2");
    for ((launch, first), (_, second)) in commands(one).into_iter().zip(commands(two)) {
        assert_eq!(first.lines().count(), second.lines().count(), "{launch}: the same shape");
        let values = |folder: &str| [shell_quote(folder), shell_quote(&folder.replace('#', "##"))];
        let mut raw_lines = 0;
        for (n, (a, b)) in first.lines().zip(second.lines()).enumerate().filter(|(_, (a, b))| a != b) {
            for (line, [raw, escaped]) in [(a, values(one)), (b, values(two))] {
                let (var, value) = line.split_once('=').unwrap_or_else(|| panic!("{launch}: line {n} only sets a variable: {line}"));
                assert!(var.starts_with("vl_") && var.chars().all(|c| c.is_ascii_lowercase() || c == '_'), "{launch}: {line}");
                assert!(value == raw || value == escaped, "{launch}: line {n} is the folder, single-quoted: {line}");
                raw_lines += usize::from(value == raw);
            }
        }
        assert_eq!(raw_lines, 2, "{launch}: the folder as written (what is checked) goes in once per command");
        assert_eq!(first.lines().next(), Some("vl_name='docs'"), "{launch}");
        assert_eq!(first.lines().nth(1), Some(format!("vl_cwd={}", shell_quote("/srv/notes/it's ##1")).as_str()), "{launch}");
    }
}

// ===========================================================================
// 答えの読み
// ===========================================================================

const TMUX_LINE: &str = "__VELLIS_TMUX_PATH__ /usr/bin/tmux\n";
const DONE_LINE: &str = "__VELLIS_TMUX_DONE__\n";

fn no_folder_stdout() -> String {
    format!("{TMUX_LINE}{REMOTE_TMUX_MARK_NO_FOLDER}\n{DONE_LINE}")
}

#[test]
fn s2c_the_no_folder_mark_is_read_after_the_tmux_mark_only() {
    assert_eq!(REMOTE_TMUX_MARK_NO_FOLDER, "__VELLIS_TMUX_NO_FOLDER__");
    assert_eq!(parse_remote_tmux_run(&format!("motd\n{}", no_folder_stdout())), Ok(RemoteTmuxRun::NoFolder));
    assert_eq!(
        parse_remote_tmux_run(&format!("{REMOTE_TMUX_MARK_NO_FOLDER}\n{TMUX_LINE}__VELLIS_TMUX_SESSION__ $7\n{DONE_LINE}")),
        Ok(RemoteTmuxRun::Done { session: Some("$7".to_string()) }),
        "before the tmux mark it is the rc files' output"
    );
    assert_eq!(
        parse_remote_tmux_run(&format!("__VELLIS_TMUX_PATH__ \n{REMOTE_TMUX_MARK_NO_FOLDER}\n{DONE_LINE}")),
        Ok(RemoteTmuxRun::NoTmux),
        "no tmux there is told first (契約10・19)"
    );
    assert!(
        matches!(parse_remote_tmux_run(&format!("{TMUX_LINE}{REMOTE_TMUX_MARK_NO_FOLDER}\n")), Err(RemoteFailure::Unreadable(_))),
        "a run cut before its end is not read"
    );
}

/// 断る文は手元と同じ `Folder not found: <パス>.` の 1 行。ほかの答えは今のまま。
#[test]
fn s2c_the_answer_of_a_missing_folder_is_the_line_of_this_mac() {
    let answer = |stdout: Result<String, RemoteFailure>| remote_new_session_answer(HOST, "/srv/notes/my docs#1", stdout);
    assert_eq!(answer(Ok(no_folder_stdout())), Err("Folder not found: /srv/notes/my docs#1.".to_string()));

    let made = |more: &str| Ok(format!("{TMUX_LINE}__VELLIS_TMUX_SESSION__ {more}\n{DONE_LINE}"));
    assert_eq!(answer(made("$7")), Ok(Some("$7".to_string())));
    assert_eq!(answer(made(&format!("$7\n{REMOTE_TMUX_MARK_NOT_TYPED}"))), Ok(Some("$7".to_string())), "made: opened (要件108 as before)");
    assert_eq!(answer(made("")), Ok(None), "tmux made none (another window took the name)");
    assert_eq!(answer(Ok(format!("__VELLIS_TMUX_PATH__ \n{DONE_LINE}"))), Err(REMOTE_TMUX_NOT_INSTALLED_MESSAGE.to_string()));
    let failure = RemoteFailure::Unreachable("Connection refused".to_string());
    assert_eq!(answer(Err(failure.clone())), Err(remote_tmux_failure_message(HOST, &failure)));
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(future)
}

/// 無いフォルダは「名前を先に取られた」ではない: 既定の名前のやり直しに入らず、1 回で断る。
#[test]
fn s2c_a_missing_folder_is_not_tried_again_with_another_name() {
    let attempts = Mutex::new(0);
    let got: Result<Option<String>, String> = block_on(retry_default_name_on_duplicate_async("", || {
        *attempts.lock().unwrap() += 1;
        async { remote_new_session_answer(HOST, "/srv/notes/docs", Ok(no_folder_stdout())) }
    }));
    assert_eq!(got, Err("Folder not found: /srv/notes/docs.".to_string()));
    assert_eq!(*attempts.lock().unwrap(), 1);
}

// ===========================================================================
// Background の行を押したとき(要件109 ステージ2 の道。同じ決まった形のコマンド)
// ===========================================================================

/// `root` のリポジトリに、どのペインからも付いていない Background が 1 つあるマシンの読み。
fn machine_read(root: &str) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let out = format!(
        "__VELLIS_REMOTE_BEGIN__\n__VELLIS_CLAUDE__ /home/alice/.local/bin/claude\n__VELLIS_SEARCHED__ /usr/bin:/bin\n\
         __VELLIS_HOME__ /home/alice\n__VELLIS_VERSION__ \n__VELLIS_AGENTS_BEGIN__\n\
         [{{\"id\": \"{BACKGROUND_ID}\", \"cwd\": \"{root}\", \"kind\": \"background\", \"startedAt\": 1796328000000, \
         \"sessionId\": \"sid-{BACKGROUND_ID}\", \"name\": \"monthly\", \"state\": \"idle\"}}]\n\
         __VELLIS_AGENTS_END__ 0\n__VELLIS_STDERR_BEGIN__\n__VELLIS_STDERR_END__\n__VELLIS_PS_BEGIN__\n\
         \u{20}   1     0 launchd         /sbin/launchd\n 2340     1 tmux            tmux new-session -d -s notes\n\
         \u{20}2360  2340 zsh             -zsh\n__VELLIS_PS_END__\n__VELLIS_TMUX_BEGIN__\n\
         2360\tnotes\t{root}\tnas\n__VELLIS_TMUX_END__\n__VELLIS_TMUX_READ__\n__VELLIS_ROOTS_BEGIN__\n__VELLIS_ROOTS_END__\n\
         __VELLIS_REMOTE_END__\n"
    );
    let (read, tmux) = remote_panel_read_with_panes(HOST, &out, 1_797_100_000_000).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{out}"));
    (Arc::new(read), tmux)
}

/// 偽のマシン: いつも同じ読みを答え、作るコマンドには NO_FOLDER と答える。動かされたコマンドを控える。
struct Machine {
    read: (Arc<RemotePanelRead>, RemoteTmuxFacts),
    ran: Mutex<Vec<String>>,
}

impl RemoteMachine for Machine {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        Ok(self.read.clone())
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.ran.lock().unwrap().push(command.to_string());
        Ok(no_folder_stdout())
    }
}

#[test]
fn s2c_a_press_on_a_background_session_of_a_missing_root_says_so_and_makes_nothing() {
    // 書いたままの root と、マシンのホームから書いた root(文に出すのは、作るコマンドに渡した絶対のパス)。
    for (root, path) in [("/srv/notes", "/srv/notes"), ("~/notes", "/home/alice/notes")] {
        let machine = Machine { read: machine_read(path), ran: Mutex::new(Vec::new()) };
        let made = RemoteBackgroundAttaches::default();
        let read = machine.read.0.clone();
        let answer = block_on(remote_attach_press(&machine, HOST, root, BACKGROUND_ID, read, &made, Instant::now()));
        assert_eq!(answer, AgentPanelOpen::Notice { text: format!("Folder not found: {path}.") }, "{root}");
        let ran = machine.ran.into_inner().unwrap();
        assert_eq!(ran.len(), 1, "{root}: the one command that would make it; nothing was made, so nothing is ended: {ran:?}");
        assert!(ran[0].starts_with("vl_name='monthly'\n"), "{root}: {}", ran[0]);
        assert_eq!(made.recent(HOST, BACKGROUND_ID, Instant::now()), None, "{root}: nothing is kept to open again");
    }
}

// ===========================================================================
// 配線(走査): New Session…・Open in Terminal の道
// ===========================================================================

fn code_of(rel: &str) -> String {
    let src = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join(rel)).unwrap_or_default();
    src.lines().filter(|line| !line.trim_start().starts_with("//")).collect::<Vec<_>>().join("\n")
}

/// `fn <name>` の中身(行の頭の `}` まで)。
fn fn_body<'a>(code: &'a str, name: &str) -> &'a str {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("the source defines fn {name}"));
    let end = code[start..].find("\n}").map_or(code.len(), |at| start + at);
    &code[start..end]
}

/// `body` の中の `name(` の呼び出しの引数(かっこの中身)。
fn args_of<'a>(body: &'a str, name: &str) -> Option<&'a str> {
    let open = body.find(&format!("{name}("))? + name.len();
    let mut depth = 0usize;
    for (at, c) in body[open..].char_indices() {
        match c {
            '(' => depth += 1,
            ')' => {
                depth -= 1;
                if depth == 0 {
                    return Some(&body[open + 1..open + at]);
                }
            }
            _ => {}
        }
    }
    None
}

/// `new_remote_session` は、作るコマンドの答えを、確かめる作業のフォルダ(`new_remote_session_cwd` の答え)と一緒に読む。
#[test]
fn s2c_scan_new_remote_session_reads_the_answer_with_its_working_folder() {
    let code = code_of("src/commands/tmux.rs");
    let session = fn_body(&code, "new_remote_session");
    let reader = if session.contains("remote_new_session_answer(") { "remote_new_session_answer" } else { "run_remote_tmux" };
    if reader == "run_remote_tmux" {
        assert!(
            fn_body(&code, "run_remote_tmux").contains("remote_new_session_answer("),
            "the new session's run is read by remote_new_session_answer (a missing folder is one line)"
        );
    }
    let args = args_of(session, reader).unwrap_or_else(|| panic!("new_remote_session calls {reader}: {session}"));
    assert!(args.contains("cwd"), "the working folder decided in Rust is the one named in the line: {reader}({args})");
}
