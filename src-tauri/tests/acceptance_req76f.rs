//! 要件76(ターミナル)ステージ2 周回2 の受け入れテスト — Rust 側の配線の前半(docs/requirements/req-76.md
//! 「## ステージ2 の見直し(2026-12-08・由谷)」の 3・8〜10、本文の契約5・6・13・16、AC-76-30 の配線・AC-76-32 の tmux の基準)。
//!
//! 周回1(acceptance_req76e.rs)で固定した純関数(`ssh_terminal_launch`・`ssh_shell_args`・`shell_quote`・`validate_terminal_cwd` の
//! `ssh://`)を、起動の command に繋ぐ。PTY で実際の ssh を起動するのは周回の後の実機の確かめ(AC-76-36。手元の sshd)。
//!
//! 見るもの:
//! - **起動の決め方**(純関数 `terminal_launch`): root と Open in Terminal のフォルダから、手元のフォルダ(`-l` だけのログインシェル)か
//!   ssh(`ssh_shell_args` の引数)かを決める。フォルダは root の配下だけ(外は Err)
//! - **terminal_spawn の配線**(ソース走査): 任意の引数 `folder`・root は窓のセッションから・`terminal_launch(` と `ssh_shell_args(` を通る・
//!   「Terminals open on local folders only for now」の 1 行が無い
//! - **起動の応答** `TerminalStarted` の形(serde の JSON を値で): `id`・`notice`・`baseDir`・`home`・`hostName`
//! - **この Mac のホスト名** `local_host_name()`(OSC 8 の `file://` の見分け=見直し後の 7)
//! - **tmux の今のフォルダ**((s2-b)): `pane_current_path_args`・`parse_pane_current_path`・`TmuxClient::pane_current_path`(実際の tmux・
//!   試験用のソケット)・command `tmux_pane_path`(窓の確かめ・持ち主の確かめ・登録)
//!
//! ## implementer への契約(test-writer 決定 2026-12-09)
//!
//! ```text
//! src-tauri/src/terminal/mod.rs(既存のモジュールに足す)
//!   #[derive(Debug, Clone, PartialEq, Eq)]
//!   pub enum TerminalLaunch {
//!       /// file:// の root: ログインシェルを `-l` だけで、cwd(確かめ済み・あるかどうかは見ない)で起動する
//!       Local { cwd: PathBuf },
//!       /// ssh:// の root: 手元のログインシェルに ssh_shell_args(&launch) を渡す。remote_dir=接続先の起動したフォルダ(パーセント復号)
//!       Ssh { launch: SshTerminalLaunch, remote_dir: String },
//!   }
//!   pub fn terminal_launch(root: &str, folder: Option<&str>) -> Result<TerminalLaunch, String>
//!       // folder が None なら root そのもの。file:// の root → validate_terminal_cwd(root, folder) → Local。
//!       // ssh:// の root → ssh_terminal_launch(root, folder) と validate_terminal_cwd(root, folder) → Ssh。
//!       // root の外・別のホスト・scheme の食い違い・宛先が `-` で始まる → Err(root で起動し直さない)
//!   pub fn local_host_name() -> String      // gethostname(3)。この Mac の `hostname` と同じ値
//!
//! src-tauri/src/commands/terminal.rs
//!   #[derive(Serialize)] #[serde(rename_all = "camelCase")]
//!   pub struct TerminalStarted {
//!       pub id: u32,
//!       pub notice: Option<String>,
//!       pub base_dir: Option<String>,   // 起動したフォルダのターミナル側の絶対パス(手元=実際に起動した所・ssh=remote_dir)
//!       pub home: Option<String>,       // `~` の展開先。手元=HOME・ssh=None(接続先のホームは手元から分からない)
//!       pub host_name: String,          // local_host_name()
//!   }
//!   terminal_spawn(cols, rows, folder: Option<String>, on_output, on_exit, window, state, terminals)
//!       // 引数名に cwd・root・dir を使わない(acceptance_req76.rs の ac76_13 が無改変で固定)。program・args・env なども受けない(契約16-3)
//!       // root は今どおり window_manager から引き、terminal_launch(root, folder.as_deref()) で決める
//!       //   Local: 今の `SpawnSpec { …, args: vec!["-l".to_string()], … }`(acceptance_req95.rs の ac95_13 が無改変で字面を固定)。
//!       //          フォルダが消えていたら root、root も消えていたら HOME で起動し `Folder not found: <path>. Started in <dir>.`(契約5・ac76_13)
//!       //   Ssh:   args: ssh_shell_args(&launch)・手元の cwd は HOME・PWD も HOME
//!       //   Err:   folder があれば Err を返す(ページは `Could not start a terminal: …` を書く)。folder が無い(root そのもの)ときの
//!       //          Err は今どおり HOME で起動して notice
//!       //   「Terminals open on local folders only for now」の 1 行は消す
//!   tmux_open(commands/tmux.rs)の TerminalStarted も同じ 5 つ(base_dir=None 可・home=HOME・host_name=local_host_name())
//!
//! src-tauri/src/tmux/mod.rs
//!   pub fn pane_current_path_args(id: &str) -> Vec<String>
//!       // ["display-message", "-p", "-t", <id>, "#{pane_current_path}"]
//!   pub fn parse_pane_current_path(out: &str) -> Option<PathBuf>
//!       // 末尾の改行を 1 つ落とす。空・絶対パスでない → None
//!   impl TmuxClient { pub fn pane_current_path(&self, id: &str) -> Result<Option<PathBuf>, String> }
//!       // セッション id の作業中のペインの今のフォルダ(require_id で id の形を確かめる)
//!
//! src-tauri/src/commands/tmux.rs
//!   #[tauri::command] pub async fn tmux_pane_path(id: u32, window: Window, tmux: State<'_, TmuxState>) -> Result<Option<String>, String>
//!       // id=ターミナルのセッション ID(tmux_scroll と同じ)。最初に caller(&window)?(契約16-1)、tmux.session_of(&label, id) で
//!       // その窓が持つ attach だけを引く(契約16-2。無ければ Err)。tmux は TmuxClient だけで走らせる。取れなければ Ok(None)(root にするのはページ)
//!
//! src-tauri/src/lib.rs: 両方の generate_handler! で `commands::tmux::tmux_pane_path` を agents_set_remote_hosts の直後に 1 回(87 / 86。main への取り込み 2026-12-10 で branches_startup の直後から移した)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - Open in Terminal のフォルダの引数名は `folder`。acceptance_req76.rs の ac76_13 が「terminal_spawn の引数名に cwd・root・dir が無い」を
//!   固定しており、オーケストレーターの指示で AC-76-13 の既存テストは無改変で緑のままにするため。契約16-3 は起動の command が作業
//!   ディレクトリを受けることを許しており、守りの本体(root は Rust が窓のセッションから引く・フォルダは root の配下かを Rust で確かめる)は
//!   このファイルで固定する
//! - root の外のフォルダは Err にする(root で起動し直さない)。契約5「root の外は拒否」。ツリーの右クリックから来る値なので、外になるのは
//!   ページが壊れたか、スクリプトが動いたとき。黙って root で開くと誤りが見えない
//! - 起動の引数を組む関数は「どちらで起動するか」(`TerminalLaunch`)までにし、引数の列そのもの(`-l` だけ/`ssh_shell_args`)は
//!   command の中に置く。ac95_13 が commands/terminal.rs の `args: vec!["-l".to_string()]` の字面を固定しているため(無改変で緑のまま)。
//!   ssh の引数が `ssh_shell_args` の結果であることは、周回1 で値を固定した関数を command が呼ぶことで見る(ソース走査)
//! - 起動の応答に基準のフォルダ・ホーム・ホスト名を載せた(command を増やさない)。応答の形を固定した既存のテストは無い
//!   (acceptance_req76.rs の冒頭のコメントだけ)。JSON の鍵は camelCase(`id`・`notice` は今と同じ綴り)
//! - tmux の今のフォルダは新しい command `tmux_pane_path`(tmux_scroll と同じくターミナルのセッション ID を受ける)。既存の command を
//!   広げると tmux_list などの役目が混ざる。登録の位置は branches_startup の直後(要件95・96 の並びの固定を崩さない)。
//!   本数の固定は契約19 の承認(2026-12-01・足した command の分)の範囲で 77 / 76 → 78 / 77 に改めた
//! - 「取れなければ root」はページの役目(TerminalView.req76s2.wiring.test.ts)。command は取れなければ Ok(None)
//! - 実際の tmux は試験用のソケット(`-L req76f-<pid>-<名前>`)だけを使い、終わりに kill-server する(由谷の既定のサーバーに触れない)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use vellis_lib::commands::terminal::TerminalStarted;
use vellis_lib::terminal::{local_host_name, ssh_shell_args, ssh_terminal_launch, terminal_launch, TerminalLaunch};
use vellis_lib::tmux::{pane_current_path_args, parse_pane_current_path, TmuxClient, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

/// 行ごとに `//` 以降(コメント)を落とす。`://` は落とさない。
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn matching_close(code: &str, open: usize) -> usize {
    let bytes = code.as_bytes();
    let (o, c) = match bytes[open] {
        b'(' => (b'(', b')'),
        b'[' => (b'[', b']'),
        b'{' => (b'{', b'}'),
        other => panic!("not a bracket: {}", other as char),
    };
    let mut depth = 0usize;
    let mut i = open;
    while i < bytes.len() {
        if bytes[i] == o {
            depth += 1;
        } else if bytes[i] == c {
            depth -= 1;
            if depth == 0 {
                return i;
            }
        }
        i += 1;
    }
    panic!("unbalanced bracket at {open}");
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let close = matching_close(code, start);
        let names = code[start + 1..close]
            .split(',')
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = close;
    }
    out
}

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, file: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("{file} must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").unwrap_or_else(|| panic!("{name} must follow #[tauri::command]"));
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 引数の名前の列(型の `<…, …>` の中のカンマでは割らない)。
fn param_names(params: &str) -> Vec<String> {
    let mut names = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for ch in params.chars().chain(std::iter::once(',')) {
        match ch {
            '<' | '(' | '[' => {
                depth += 1;
                current.push(ch);
            }
            '>' | ')' | ']' => {
                depth -= 1;
                current.push(ch);
            }
            ',' if depth == 0 => {
                let name = current.split(':').next().unwrap_or("").trim().trim_start_matches("mut ").to_string();
                if !name.is_empty() {
                    names.push(name);
                }
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    names
}

/// `fn <name>(…) -> … { 本体 }` の本体。
fn fn_body(code: &str, file: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let start = code.find(&paren).unwrap_or_else(|| panic!("{file} must define `fn {name}`"));
    let params_open = code[start..].find('(').unwrap() + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `fn <name>(…) -> <戻り値の型> {` の戻り値の型。
fn fn_return_type(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let start = code.find(&paren).unwrap();
    let params_open = code[start..].find('(').unwrap() + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').unwrap() + params_close;
    code[params_close + 1..open].to_string()
}

fn lib_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/lib.rs"))
}

fn commands_terminal_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/terminal.rs"))
}

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
}

// ---------------------------------------------------------------------------
// helpers(tmux の試験用のサーバー)
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(既定のサーバー・既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
}

impl TestServer {
    fn new(name: &str) -> Self {
        let socket = format!("req76f-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        Self { client, socket }
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req76f-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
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

fn canonical(p: &Path) -> PathBuf {
    p.canonicalize().unwrap_or_else(|_| p.to_path_buf())
}

// ---------------------------------------------------------------------------
// 起動の決め方: terminal_launch(契約5・6・見直し後の 8・9)
// ---------------------------------------------------------------------------

fn local(cwd: &str) -> TerminalLaunch {
    TerminalLaunch::Local { cwd: PathBuf::from(cwd) }
}

#[test]
fn launch_file_root_without_a_folder_starts_in_the_root() {
    assert_eq!(terminal_launch("file:///a/notes", None), Ok(local("/a/notes")));
    assert_eq!(terminal_launch("file:///a/notes/", None), Ok(local("/a/notes")), "a trailing slash makes no difference");
    assert_eq!(terminal_launch("file:///a/my%20notes", None), Ok(local("/a/my notes")), "percent-decoded");
}

#[test]
fn launch_file_root_with_an_open_in_terminal_folder_starts_in_that_folder() {
    assert_eq!(terminal_launch("file:///a/notes", Some("file:///a/notes/sub")), Ok(local("/a/notes/sub")));
    assert_eq!(terminal_launch("file:///a/notes", Some("file:///a/notes")), Ok(local("/a/notes")), "the root itself");
    assert_eq!(terminal_launch("file:///a/notes", Some("file:///a/notes/sub/")), Ok(local("/a/notes/sub")));
    assert_eq!(
        terminal_launch("file:///a/my%20notes", Some("file:///a/my notes/日本語 フォルダ")),
        Ok(local("/a/my notes/日本語 フォルダ")),
        "percent-encoding and spaces are the same folder"
    );
}

#[test]
fn launch_file_root_refuses_a_folder_outside_the_root() {
    for folder in [
        "file:///a/notes-other",
        "file:///a/notes-other/x",
        "file:///etc",
        "file:///a",
        "file:///a/notes/../x",
        "file:///a/notes/%2E%2E/x",
        "ssh://alice@host/a/notes/sub",
        "",
        "/a/notes/sub",
    ] {
        assert!(terminal_launch("file:///a/notes", Some(folder)).is_err(), "file:///a/notes + {folder:?} must be Err (契約5: root の外は拒否)");
    }
}

#[test]
fn launch_ssh_root_without_a_folder_runs_ssh_into_the_root() {
    let root = "ssh://alice@host:2222/srv/my%20notes";
    let got = terminal_launch(root, None).expect("an ssh root starts (契約6・見直し後の 9)");
    let expected_launch = ssh_terminal_launch(root, root).expect("周回1 の ssh_terminal_launch");
    assert_eq!(got, TerminalLaunch::Ssh { launch: expected_launch.clone(), remote_dir: "/srv/my notes".to_string() });
    assert_eq!(expected_launch.destination, "alice@host");
    assert_eq!(expected_launch.port, Some(2222));
    assert_eq!(expected_launch.remote_command, "cd -- '/srv/my notes' && exec \"$SHELL\" -l");
}

#[test]
fn launch_ssh_root_with_an_open_in_terminal_folder_cds_into_that_folder_on_the_host() {
    let root = "ssh://alice@host:2222/srv/notes";
    let folder = "ssh://alice@host:2222/srv/notes/it's%20docs";
    let got = terminal_launch(root, Some(folder)).expect("a folder under an ssh root");
    let (launch, remote_dir) = match got {
        TerminalLaunch::Ssh { launch, remote_dir } => (launch, remote_dir),
        other => panic!("an ssh root launches ssh, got {other:?}"),
    };
    assert_eq!(remote_dir, "/srv/notes/it's docs");
    assert_eq!(launch, ssh_terminal_launch(root, folder).unwrap());
    assert_eq!(launch.remote_command, "cd -- '/srv/notes/it'\\''s docs' && exec \"$SHELL\" -l");
    // エイリアスの root(ポート無し)も同じ道
    let alias = terminal_launch("ssh://work/srv", Some("ssh://work/srv/a")).expect("an alias root");
    assert_eq!(alias, TerminalLaunch::Ssh { launch: ssh_terminal_launch("ssh://work/srv", "ssh://work/srv/a").unwrap(), remote_dir: "/srv/a".to_string() });
}

#[test]
fn launch_ssh_root_refuses_another_host_user_port_scheme_or_a_folder_outside() {
    let root = "ssh://alice@host:2222/srv/notes";
    for folder in [
        "ssh://alice@other:2222/srv/notes/a",
        "ssh://bob@host:2222/srv/notes/a",
        "ssh://alice@host:22/srv/notes/a",
        "ssh://alice@host/srv/notes/a",
        "ssh://alice@host:2222/srv/notes-other",
        "ssh://alice@host:2222/srv/notes/../x",
        "ssh://alice@host:2222/etc",
        "file:///srv/notes/a",
    ] {
        assert!(terminal_launch(root, Some(folder)).is_err(), "{root} + {folder:?} must be Err");
    }
}

#[test]
fn launch_ssh_root_whose_destination_looks_like_an_option_is_refused() {
    let root = "ssh://-oProxyCommand=touch%20pwned/srv";
    assert!(terminal_launch(root, None).is_err(), "ssh never reads the destination as an option (契約16)");
}

#[test]
fn launch_ssh_shell_args_are_the_round1_ssh_shell_args() {
    // 起動の command が手元のログインシェルに渡す引数は、周回1 で値を固定した ssh_shell_args(&launch) そのもの(契約6)。
    let TerminalLaunch::Ssh { launch, .. } = terminal_launch("ssh://alice@host:2222/srv/notes", None).unwrap() else {
        panic!("ssh");
    };
    let args = ssh_shell_args(&launch);
    assert_eq!(&args[..2], &["-l".to_string(), "-c".to_string()]);
    assert!(args[2].starts_with("exec ssh -t -p 2222 "), "{args:?}");
}

// ---------------------------------------------------------------------------
// terminal_spawn の配線(ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn spawn_takes_an_optional_folder_and_nothing_that_names_a_program() {
    let code = commands_terminal_code();
    let params = command_params(&code, "commands/terminal.rs", "terminal_spawn");
    let names = param_names(&params);
    assert!(names.iter().any(|n| n == "folder"), "terminal_spawn takes the Open in Terminal folder as `folder`: {names:?}");
    assert!(squash(&params).contains("folder:Option<String>"), "`folder` is optional (New Terminal Tab passes none): {params}");
    for forbidden in ["cwd", "root", "dir", "program", "shell", "args", "argv", "command", "env", "cmd", "exe"] {
        assert!(!names.iter().any(|n| n == forbidden), "terminal_spawn must not take `{forbidden}`: {names:?}");
    }
}

#[test]
fn spawn_takes_the_root_from_the_window_and_decides_through_terminal_launch() {
    let code = commands_terminal_code();
    let body = fn_body(&code, "commands/terminal.rs", "terminal_spawn");
    let gate = body.find("caller(").expect("terminal_spawn checks the window first");
    // root は窓のセッションから引く(本体で window_manager を引くか、それを引く共通の関数 window_root( を呼ぶ)
    let wm = body
        .find("window_manager")
        .or_else(|| body.find("window_root("))
        .expect("the root comes from the window's session (契約5・16-4)");
    let launch = body.find("terminal_launch(").expect("terminal_spawn decides how to start through terminal_launch");
    assert!(gate < wm && wm < launch, "caller → the root from WindowState → terminal_launch");
    assert!(body.contains("ssh_shell_args("), "an ssh root starts the login shell with ssh_shell_args(&launch) (契約6)");
    assert!(squash(&body).contains(&squash("args: vec![\"-l\".to_string()]")), "a local folder still starts `-l` only (契約3)");
    assert!(body.contains("resolve_login_shell("), "the program is still the login shell (契約16-3)");
    assert!(!body.contains("local folders only"), "the stage-1 line `Terminals open on local folders only for now` is gone");
    assert!(!code.contains("local folders only"), "… from the whole file");
}

#[test]
fn spawn_answers_with_the_link_base_home_and_host_name() {
    let code = commands_terminal_code();
    let body = fn_body(&code, "commands/terminal.rs", "terminal_spawn");
    assert!(body.contains("local_host_name("), "the answer carries this Mac's host name (OSC 8 の file://)");
    let answer = body.rfind("TerminalStarted").expect("terminal_spawn answers a TerminalStarted");
    let tail = squash(&body[answer..]);
    for field in ["base_dir", "home", "host_name"] {
        assert!(tail.contains(field), "TerminalStarted is built with `{field}`: {tail:.200}");
    }
}

#[test]
fn tmux_open_answers_the_same_five_fields() {
    let code = commands_tmux_code();
    let body = fn_body(&code, "commands/tmux.rs", "tmux_open");
    assert!(body.contains("local_host_name("), "tmux_open's answer carries this Mac's host name too");
    let answer = body.rfind("TerminalStarted").expect("tmux_open answers a TerminalStarted");
    let tail = squash(&body[answer..]);
    for field in ["base_dir", "home", "host_name"] {
        assert!(tail.contains(field), "tmux_open builds TerminalStarted with `{field}`: {tail:.200}");
    }
}

// ---------------------------------------------------------------------------
// 起動の応答 TerminalStarted の形
// ---------------------------------------------------------------------------

#[test]
fn terminal_started_serializes_in_camel_case_with_the_link_fields() {
    let local = TerminalStarted {
        id: 3,
        notice: None,
        base_dir: Some("/Users/a/notes/docs".to_string()),
        home: Some("/Users/a".to_string()),
        host_name: "mac.local".to_string(),
    };
    assert_eq!(
        serde_json::to_value(&local).unwrap(),
        serde_json::json!({ "id": 3, "notice": null, "baseDir": "/Users/a/notes/docs", "home": "/Users/a", "hostName": "mac.local" })
    );
    let ssh = TerminalStarted {
        id: 4,
        notice: Some("Folder not found: /x. Started in /Users/a.".to_string()),
        base_dir: Some("/srv/notes".to_string()),
        home: None,
        host_name: "mac.local".to_string(),
    };
    assert_eq!(
        serde_json::to_value(&ssh).unwrap(),
        serde_json::json!({ "id": 4, "notice": "Folder not found: /x. Started in /Users/a.", "baseDir": "/srv/notes", "home": null, "hostName": "mac.local" })
    );
}

#[test]
fn local_host_name_is_this_macs_hostname() {
    let out = Command::new("/bin/hostname").output().expect("/bin/hostname");
    let expected = String::from_utf8_lossy(&out.stdout).trim().to_string();
    assert!(!expected.is_empty());
    assert_eq!(local_host_name(), expected);
}

// ---------------------------------------------------------------------------
// tmux の今のフォルダ((s2-b)・見直し後の 3)
// ---------------------------------------------------------------------------

#[test]
fn pane_current_path_args_ask_the_active_pane_of_the_session() {
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    assert_eq!(pane_current_path_args("$3"), s(&["display-message", "-p", "-t", "$3", "#{pane_current_path}"]));
    assert_eq!(pane_current_path_args("$12"), s(&["display-message", "-p", "-t", "$12", "#{pane_current_path}"]));
}

#[test]
fn parse_pane_current_path_takes_one_absolute_path() {
    assert_eq!(parse_pane_current_path("/Users/a/notes\n"), Some(PathBuf::from("/Users/a/notes")));
    assert_eq!(parse_pane_current_path("/Users/a/my notes/メモ\n"), Some(PathBuf::from("/Users/a/my notes/メモ")));
    assert_eq!(parse_pane_current_path("/Users/a/notes"), Some(PathBuf::from("/Users/a/notes")));
    assert_eq!(parse_pane_current_path(""), None);
    assert_eq!(parse_pane_current_path("\n"), None);
    assert_eq!(parse_pane_current_path("notes\n"), None, "not absolute");
}

#[test]
fn pane_current_path_follows_cd_in_a_real_tmux_session() {
    let server = TestServer::new("pane");
    let dir = tempfile::Builder::new().prefix("req76f-pane").tempdir().expect("tempdir");
    let sub = dir.path().join("sub dir");
    std::fs::create_dir(&sub).unwrap();
    let id = server.client.new_session("notes", dir.path()).expect("new-session on the test socket");
    assert!(
        wait_until(WAIT, || server.client.pane_current_path(&id).ok().flatten().map(|p| canonical(&p)) == Some(canonical(dir.path()))),
        "the new session's pane is in the folder it was made in: {:?}",
        server.client.pane_current_path(&id)
    );
    server.client.send_line(&id, "cd 'sub dir'").expect("send-keys");
    assert!(
        wait_until(WAIT, || server.client.pane_current_path(&id).ok().flatten().map(|p| canonical(&p)) == Some(canonical(&sub))),
        "after cd, the pane's current folder is the sub folder: {:?}",
        server.client.pane_current_path(&id)
    );
}

#[test]
fn pane_current_path_of_a_missing_session_is_not_a_path() {
    let server = TestServer::new("missing");
    let dir = tempfile::Builder::new().prefix("req76f-missing").tempdir().expect("tempdir");
    let _id = server.client.new_session("other", dir.path()).expect("a server is running");
    let got = server.client.pane_current_path("$9999");
    assert!(!matches!(got, Ok(Some(_))), "no session $9999: Err or Ok(None), got {got:?}");
    let bad = server.client.pane_current_path("notes; rm -rf /");
    assert!(!matches!(bad, Ok(Some(_))), "an id that is not a tmux session id is refused: {bad:?}");
}

// ---------------------------------------------------------------------------
// command tmux_pane_path(契約16 と同じ守り・登録=契約19)
// ---------------------------------------------------------------------------

#[test]
fn tmux_pane_path_takes_only_the_terminal_id_and_checks_the_caller_and_the_owner() {
    let code = commands_tmux_code();
    let params = command_params(&code, "commands/tmux.rs", "tmux_pane_path");
    let names: BTreeSet<String> = param_names(&params).into_iter().collect();
    assert!(names.contains("id") && names.contains("window"), "tmux_pane_path takes the terminal id and the calling window: {names:?}");
    assert!(squash(&params).contains("id:u32"), "the id is the terminal session's id (as tmux_scroll): {params}");
    for forbidden in ["path", "cwd", "root", "session", "label", "owner", "command", "args", "program", "shell", "env", "text", "format"] {
        assert!(!names.contains(forbidden), "tmux_pane_path must not take `{forbidden}` from the page: {names:?}");
    }
    let ret = squash(&fn_return_type(&code, "tmux_pane_path"));
    assert!(ret.contains("Result<Option<String>,String>"), "answers Ok(None) when it cannot tell (the page then uses the root): {ret}");
    let body = fn_body(&code, "commands/tmux.rs", "tmux_pane_path");
    let first = body.trim_start();
    assert!(first.starts_with("let label = caller(&window)?"), "the window is checked first (契約16-1): {first:.80}");
    let owner = body.find("session_of(&label").expect("only the calling window's attach is looked up (契約16-2)");
    let ask = body.find("pane_current_path(").expect("asks tmux through TmuxClient::pane_current_path");
    assert!(owner < ask, "the owner check comes before tmux is asked");
}

#[test]
fn tmux_pane_path_is_registered_once_in_both_handler_lists_right_after_branches_startup() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == "tmux_pane_path").count(), 1, "{which}: tmux_pane_path registered once: {list:?}");
        // main への取り込み(2026-12-10・由谷 OK のあと。main に合わせる): 要件94 の 9 command が branches_startup の直後に入ったので、その後(agents_set_remote_hosts の直後)へ。
        let anchor = list.iter().position(|n| n == "agents_set_remote_hosts").expect("agents_set_remote_hosts");
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some("tmux_pane_path"), "{which}: tmux_pane_path follows agents_set_remote_hosts");
    }
    // 要件76 ステージ2 で改めた(2026-12-01 由谷承認・契約19): 要件96 段階1 の 77 / 76 に tmux_pane_path を足して 78 / 77。
    // main への取り込み(2026-12-10): main の 86 / 85(要件94 の 9 command)に tmux_pane_path を足して 87 / 86。
    // 要件102 ステージ1 周回2 で改めた(2026-12-10 由谷承認 3): agent_panel_list・agent_panel_set_shown・agent_panel_open・agent_panel_new_session・claude_attach_open の 5 command を tmux_pane_path の直後(webdriver 版は __test_list_windows の前)に足して 92 / 91。
    // 要件103 で改めた(2026-12-10 由谷承認 2): agents_open_root・agents_root_windows・agent_root_pending の 3 command を claude_attach_open の直後(webdriver 版は __test_list_windows の前)に足して 95 / 94。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command `agents_show_root_window` を両方の一覧の agents_end_session の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 102 / 101(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!(lists[0].len(), 115, "webdriver list: 86 + tmux_pane_path + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[0]);
    assert_eq!(lists[1].len(), 114, "default list: 85 + tmux_pane_path + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + terminal_set_clipboard (#989) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121): {:?} + keyboard_shortcuts (要件130)", lists[1]);
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    let terminal_rs = commands_terminal_code();
    assert!(!terminal_rs.contains("tmux_pane_path"), "commands/terminal.rs keeps its six commands (AC-76-13)");
}
