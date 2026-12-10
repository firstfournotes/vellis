//! Issue #978(要件76 の試用)2 周目 — tmux のタブに OSC 8(ハイパーリンク)を通す: attach のクライアントの端末の機能。
//!
//! tmux は、クライアントの端末に `hyperlinks` の機能があるときだけ、ペインの OSC 8 をそのクライアントへ出す。`TERM=xterm-256color`
//! だけではその機能が付かないので、Vellis の tmux のタブには OSC 8 のリンク(Claude Code の出すリンクなど)が届かなかった。
//! 直し= attach に `-T hyperlinks` を付ける。`-T` はそのクライアントだけの設定で、サーバーの設定・利用者の設定は変えない
//! (要件95 契約12 の 4)。`-T` は tmux 3.2 から(3.2・3.3 は知らない名前の `hyperlinks` を無視する)。3.2 より前は使い方の誤りに
//! なるので付けない(`tmux -V` の答えで決める)。
//!
//! - 純関数: `attach_args_with_features`・`TMUX_CLIENT_FEATURES`・`tmux_takes_client_features`
//! - ソース走査: `tmux_open` がその 3 つと `TmuxClient::version` を使う・サーバーの設定では機能を足さない
//! - 実際の tmux と PTY: 試験用のソケット(`tmux -L issue978-<pid>-<名前> -f /dev/null`)だけで動かし、終わりに `kill-server` する。
//!   由谷の既定の tmux サーバー(`-L` なし)には触れない・一覧も取らない。PTY は要件76 の `TerminalManager`(依存を足さない。
//!   acceptance_req95b.rs と同じ)。`/dev/ptmx` を sandbox の下で開けないときは test-runner が sandbox を外して走らせる。
//!
//! `attach_args` の出力(`-T` なし)は acceptance_req95.rs の `ac95_8_attach_runs_through_the_login_shell_with_the_id_single_quoted`
//! が固定している。ここでは書き換えず、「機能の一覧が空なら `attach_args` と同じ」を足す。
//!
//! ## 判断の記録(test-writer 2026-12-09)
//! - 実際の tmux を使うケースは、tmux が無い Mac・版が読めない tmux・版が足りない tmux では飛ばす(標準エラーに `SKIP` と理由を書いて
//!   そのまま終える。cargo には実行時のスキップが無い)。この Mac と CI の self-hosted runner は tmux 3.8 なので全部走る。
//!   `-T` を受けるのは 3.2 から、OSC 8 を通すのは 3.4 から(3.2・3.3 では attach できることだけを確かめる)
//! - 版の読み取りは、テストの側でも別に書く(`real_version`)。試す対象の `tmux_takes_client_features` で自分を確かめない
//! - ペインに OSC 8 を出す行は BEL 終端(`\007`)にした。ST 終端(`\033\\`)は、シェルによって単一引用符の中の `\\` の読み方が
//!   違う(fish)。tmux がクライアントへ出し直すときの終端は tmux が決める(ST)ので、読む側は両方を受ける
//! - 印字する文字(`OSC8-LABEL`)は、打った行には続けて現れない形にした(`printf` の 2 つの引数に分ける)。打った行のエコーを
//!   「ペインの出力が届いた」と取り違えないため
//! - `-T` を付けたクライアントと付けないクライアントを、同じセッションに同時に付ける(同じペインの同じ出力を、端末の機能だけが違う
//!   2 つのクライアントで比べる)
//! - `tmux_open` が「3.2 以上のときだけ」渡すことは、ソースの文字では「版を聞いてから attach の行を作る」「受けない tmux 向けに
//!   空の一覧(`&[]`)か `attach_args` の枝がある」までしか確かめられない。3.2 より前の本物の tmux はこの Mac に無い

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};
use vellis_lib::tmux::{
    attach_args, attach_args_with_features, tmux_clean_env, tmux_takes_client_features, TmuxClient, TmuxLaunch,
    TMUX_CLIENT_FEATURES, TMUX_FALLBACK_PATHS,
};

const WAIT: Duration = Duration::from_secs(10);
/// ペインに出す OSC 8 の宛先と、その印字(打った行には `OSC8-` と `LABEL` が別の引数として現れるだけ)。
const LINK_URL: &str = "https://example.com/issue978-osc8";
const LINK_LABEL: &str = "OSC8-LABEL";

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ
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

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
}

fn tmux_mod_code() -> String {
    strip_line_comments(&read_source_or_empty("src/tmux/mod.rs"))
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
    let start = code.find(&paren).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------------------
// 純関数: attach の引数(`-T <機能>`)
// ---------------------------------------------------------------------------

#[test]
fn issue978_the_client_features_are_hyperlinks_and_nothing_else() {
    assert_eq!(TMUX_CLIENT_FEATURES, ["hyperlinks"], "the attach's client gets the `hyperlinks` feature only (OSC 8)");
}

#[test]
fn issue978_attach_with_features_puts_dash_t_single_quoted_right_before_attach_session() {
    let tmux = Path::new("/opt/homebrew/bin/tmux");
    assert_eq!(
        attach_args_with_features(tmux, None, "$4", false, &["hyperlinks"]),
        s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' -T 'hyperlinks' attach-session -t '$4'"]),
        "`-T` is tmux's own option: before the command, the features single-quoted like every variable word (契約6 の 3)"
    );
    assert_eq!(
        attach_args_with_features(tmux, None, "$4", true, &["hyperlinks"]),
        s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' -T 'hyperlinks' attach-session -d -t '$4'"]),
        "Open and Detach Others keeps its `-d`"
    );
    assert_eq!(
        attach_args_with_features(tmux, Some("req95x"), "$12", false, &["hyperlinks"]),
        s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' -L 'req95x' -f /dev/null -T 'hyperlinks' attach-session -t '$12'"]),
        "with a test socket: after `-L <socket> -f /dev/null`"
    );
    assert_eq!(
        attach_args_with_features(Path::new("/usr/local/bin/tmux"), Some("sock"), "$0", true, &["hyperlinks"]),
        s(&["-l", "-c", "exec '/usr/local/bin/tmux' -L 'sock' -f /dev/null -T 'hyperlinks' attach-session -d -t '$0'"])
    );
}

#[test]
fn issue978_attach_with_the_apps_client_features_asks_for_hyperlinks() {
    let tmux = Path::new("/opt/homebrew/bin/tmux");
    assert_eq!(
        attach_args_with_features(tmux, None, "$4", false, TMUX_CLIENT_FEATURES),
        s(&["-l", "-c", "exec '/opt/homebrew/bin/tmux' -T 'hyperlinks' attach-session -t '$4'"]),
        "what tmux_open builds for a tmux that takes `-T`"
    );
}

#[test]
fn issue978_attach_without_features_is_attach_args_unchanged() {
    for (path, socket, id, detach) in [
        ("/opt/homebrew/bin/tmux", None, "$4", false),
        ("/opt/homebrew/bin/tmux", None, "$4", true),
        ("/opt/homebrew/bin/tmux", Some("req95x"), "$12", false),
        ("/usr/local/bin/tmux", Some("sock"), "$0", true),
    ] {
        let plain = attach_args(Path::new(path), socket, id, detach);
        assert_eq!(
            attach_args_with_features(Path::new(path), socket, id, detach, &[]),
            plain,
            "an empty list of features adds nothing ({path} {socket:?} {id} {detach})"
        );
        assert_eq!(plain.len(), 3, "{plain:?}");
        assert!(!plain[2].contains("-T"), "attach_args itself never carries `-T` (a tmux before 3.2 takes it as a usage error): {}", plain[2]);
    }
}

// ---------------------------------------------------------------------------
// 純関数: `-T` を受ける tmux か(`tmux -V` の答え。3.2 以上)
// ---------------------------------------------------------------------------

#[test]
fn issue978_tmux_3_2_and_later_take_client_features() {
    for answer in ["tmux 3.8", "tmux 3.2", "tmux 3.3a", "tmux next-3.6", "tmux 3.2a", "tmux 3.4", "tmux 4.0", "tmux 3.8\n"] {
        assert!(tmux_takes_client_features(answer), "{answer:?} takes `-T`");
    }
}

#[test]
fn issue978_tmux_before_3_2_and_unreadable_versions_do_not_take_client_features() {
    for answer in ["tmux 3.1c", "tmux master", "", "tmux openbsd-7.4", "tmux 3.1", "tmux 3.0a", "tmux 2.9a", "tmux next-3.1", "tmux", "   "] {
        assert!(!tmux_takes_client_features(answer), "{answer:?} does not take `-T`: the attach stays as it was");
    }
}

// ---------------------------------------------------------------------------
// ソース走査: tmux_open の配線・サーバーの設定を変えない
// ---------------------------------------------------------------------------

#[test]
fn issue978_tmux_open_asks_the_version_and_gives_the_attach_the_client_features() {
    let code = commands_tmux_code();
    assert!(!code.is_empty(), "src/commands/tmux.rs exists");
    let body = fn_body(&code, "tmux_open");
    assert!(body.contains("TMUX_CLIENT_FEATURES"), "tmux_open passes the fixed list of client features (`hyperlinks`)");
    assert!(body.contains("tmux_takes_client_features("), "… only to a tmux that takes `-T` (3.2 and later)");
    assert!(body.contains(".version()"), "the version is that tmux's own answer (`tmux -V` through TmuxClient)");
    assert!(body.contains("attach_args_with_features("), "the attach line is built with the features");
    let asked = body.find("tmux_takes_client_features(").expect("checked above");
    let built = body.find("attach_args_with_features(").expect("checked above");
    assert!(asked < built, "the version is asked before the attach line is built");
    assert!(
        body.contains("&[]") || body.contains("attach_args("),
        "a tmux that does not take `-T` gets the attach without it (an empty list of features, or attach_args)"
    );
}

#[test]
fn issue978_the_feature_is_given_to_the_client_only_never_through_the_servers_options() {
    for (label, code) in [("tmux/mod.rs", tmux_mod_code()), ("commands/tmux.rs", commands_tmux_code())] {
        assert!(!code.is_empty(), "{label} exists");
        for forbidden in ["terminal-features", "terminal-overrides", "set-option", "\"set\""] {
            assert!(!code.contains(forbidden), "{label} does not carry `{forbidden}`: `-T` is this client's only (要件95 契約12 の 4)");
        }
    }
}

// ---------------------------------------------------------------------------
// helpers(実際の tmux と PTY)— acceptance_req95b.rs と同じ形
// ---------------------------------------------------------------------------

fn tmux_path() -> Option<PathBuf> {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file())
}

/// `tmux -V` の (major, minor) を、テストの側で読む(`tmux 3.8` → (3, 8)・`tmux 3.3a` → (3, 3)・`tmux next-3.6` → (3, 6))。
/// `-V` はサーバーに触れない。
fn real_version(path: &Path) -> Option<(u32, u32)> {
    let out = Command::new(path).arg("-V").stdin(Stdio::null()).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let word = text.split_whitespace().nth(1)?;
    let word = word.strip_prefix("next-").unwrap_or(word);
    let digits = |part: &str| part.chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().ok();
    let (major, rest) = word.split_once('.')?;
    if major.is_empty() || !major.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((major.parse().ok()?, digits(rest)?))
}

/// 実際の tmux で `at_least` 以上の版のときだけ、その場所と版。それ以外は標準エラーに SKIP と理由を書いて None。
fn real_tmux(test: &str, at_least: (u32, u32)) -> Option<(PathBuf, (u32, u32))> {
    let Some(path) = tmux_path() else {
        eprintln!("SKIP {test}: tmux is not installed ({TMUX_FALLBACK_PATHS:?})");
        return None;
    };
    let Some(version) = real_version(&path) else {
        eprintln!("SKIP {test}: the version of {} cannot be read from `tmux -V`", path.display());
        return None;
    };
    if version < at_least {
        eprintln!("SKIP {test}: tmux {}.{} is older than {}.{}", version.0, version.1, at_least.0, at_least.1);
        return None;
    }
    Some((path, version))
}

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(由谷の既定のサーバー・既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    path: PathBuf,
    socket: String,
}

impl TestServer {
    fn new(path: &Path, name: &str) -> Self {
        let socket = format!("issue978-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(path.to_path_buf(), Some(socket.clone()));
        assert_eq!(client.socket(), Some(socket.as_str()));
        Self { client, path: path.to_path_buf(), socket }
    }

    /// TmuxClient に無い読み取り(list-clients・show-options)を、同じ試験用のソケットで。Vellis を起動した端末の印(`TMUX` など)は外す。
    fn read(&self, args: &[&str]) -> String {
        assert!(self.socket.starts_with("issue978-"));
        let out = Command::new(&self.path)
            .args(["-u", "-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .stdin(Stdio::null())
            .output()
            .expect("run tmux on the test socket");
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    /// 付いているクライアントごとの `#{client_termfeatures}`(1 行 1 クライアント)。
    fn client_features(&self) -> Vec<String> {
        self.read(&["list-clients", "-F", "#{client_termfeatures}"]).lines().map(str::to_string).collect()
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        // 自分の `-L` の名前のファイルだけ消す(tmux の置き場: $TMUX_TMPDIR か /tmp の tmux-<uid>/)。`default` は名前が違うので触れない。
        assert!(self.socket.starts_with("issue978-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let sock = base.join(format!("tmux-{uid}")).join(&self.socket);
        let _ = std::fs::remove_file(&sock);
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

fn temp_dir(name: &str) -> tempfile::TempDir {
    tempfile::Builder::new().prefix(name).tempdir().expect("tempdir")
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

fn display(server: &TestServer, id: &str, format: &str) -> String {
    server.client.display(id, format).expect("display-message").trim().to_string()
}

fn is_shell(command: &str) -> bool {
    matches!(command.trim_start_matches('-'), "sh" | "zsh" | "bash" | "fish" | "dash")
}

fn attached_count(server: &TestServer, id: &str) -> u32 {
    display(server, id, "#{session_attached}").parse().unwrap_or(0)
}

/// クライアントの PTY に届いたバイト(=Vellis のタブなら xterm.js に渡るもの)。
struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    _exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn bytes(&self) -> Vec<u8> {
        self.out.lock().unwrap().clone()
    }
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.bytes()).into_owned()
    }
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    terminal_env(std::env::vars(), &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

/// `tmux_open` と同じ形(契約6 の 3): ログインシェルの引数を要件76 の PTY で起動する。環境も要件76 のターミナルのもの(`TERM=xterm-256color`)。
fn spawn_attach(mgr: &TerminalManager, cwd: &Path, args: Vec<String>) -> Capture {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    mgr.spawn(
        "main",
        SpawnSpec { program: PathBuf::from("/bin/sh"), args, cwd: cwd.to_path_buf(), env: sh_env(cwd), cols: 100, rows: 30 },
        Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
        Box::new(move |code| {
            let _ = tx.send(code);
        }),
    )
    .expect("spawn /bin/sh on a PTY");
    Capture { out, _exit: rx }
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// `bytes` の中の OSC 8(`ESC ] 8 ; <params> ; <uri>` + ST か BEL)の URI。リンクを閉じる OSC 8 は空の URI。
fn osc8_uris(bytes: &[u8]) -> Vec<String> {
    const START: &[u8] = b"\x1b]8;";
    let mut uris = Vec::new();
    let mut at = 0;
    while let Some(rel) = find(&bytes[at..], START) {
        let body = at + rel + START.len();
        let end = bytes[body..].iter().position(|&b| b == 0x07 || b == 0x1b).map_or(bytes.len(), |n| body + n);
        let text = String::from_utf8_lossy(&bytes[body..end]).into_owned();
        uris.push(text.split_once(';').map_or_else(String::new, |(_params, uri)| uri.to_string()));
        at = end;
    }
    uris
}

#[test]
fn issue978_osc8_reader_reads_both_terminators_and_ids() {
    // テストの道具の確かめ(tmux は使わない): tmux が出し直す形(`id=…`・ST 終端)と、ペインに出す形(BEL 終端)。
    assert_eq!(osc8_uris(b"a\x1b]8;id=tmux1;https://example.com/x\x1b\\TEXT\x1b]8;;\x1b\\b"), vec!["https://example.com/x".to_string(), String::new()]);
    assert_eq!(osc8_uris(b"\x1b]8;;https://example.com/y\x07TEXT\x1b]8;;\x07"), vec!["https://example.com/y".to_string(), String::new()]);
    assert_eq!(osc8_uris(b"printf '\\033]8;;%s\\007' plain text \x1b[0m\x1b]0;title\x07"), Vec::<String>::new(), "the typed line and other OSCs are not OSC 8");
}

// ---------------------------------------------------------------------------
// 実際の tmux: 版・`-T` での attach・OSC 8 が届く/届かない
// ---------------------------------------------------------------------------

#[test]
fn issue978_version_is_the_answer_of_tmux_dash_v_and_tells_whether_this_tmux_takes_client_features() {
    let test = "issue978_version_is_the_answer_of_tmux_dash_v_and_tells_whether_this_tmux_takes_client_features";
    let Some((path, version)) = real_tmux(test, (0, 0)) else { return };
    // 試験用のソケットの TmuxClient(`-V` はサーバーに触れないが、既定のサーバーを指す TmuxClient はテストで作らない)。
    let server = TestServer::new(&path, "version");
    let answer = server.client.version();
    let direct = Command::new(&path).arg("-V").stdin(Stdio::null()).output().expect("tmux -V");
    assert_eq!(answer, String::from_utf8_lossy(&direct.stdout).trim(), "TmuxClient::version is `tmux -V`'s answer, trimmed");
    assert!(answer.starts_with("tmux "), "{answer:?}");
    assert_eq!(
        tmux_takes_client_features(&answer),
        version >= (3, 2),
        "{answer:?} is {}.{}: `-T` is taken from 3.2",
        version.0,
        version.1
    );
}

#[test]
fn issue978_attach_with_the_client_features_attaches_has_the_feature_and_leaves_the_servers_options_alone() {
    let test = "issue978_attach_with_the_client_features_attaches_has_the_feature_and_leaves_the_servers_options_alone";
    let Some((path, version)) = real_tmux(test, (3, 2)) else { return };
    let server = TestServer::new(&path, "attach");
    let root = temp_dir("issue978-root");
    let id = server.client.create_session("links", root.path(), TmuxLaunch::Shell).expect("new-session");
    let options_before = (server.read(&["show-options", "-s"]), server.read(&["show-options", "-g"]));
    assert!(!options_before.0.is_empty() || !options_before.1.is_empty(), "the options of the test server can be read");

    let mgr = TerminalManager::new();
    let cap = spawn_attach(&mgr, root.path(), attach_args_with_features(&path, Some(server.socket.as_str()), &id, false, TMUX_CLIENT_FEATURES));
    assert!(
        wait_until(WAIT, || attached_count(&server, &id) == 1),
        "tmux {}.{} takes `-T 'hyperlinks'` through the login shell and attaches: attached = {}, the client's output = {:?}",
        version.0,
        version.1,
        attached_count(&server, &id),
        cap.text()
    );
    if version >= (3, 4) {
        // tmux 3.4 から `hyperlinks` を知っている(3.2・3.3 は知らない名前を無視する)。
        assert!(
            wait_until(WAIT, || server.client_features().iter().any(|f| f.split(',').any(|x| x == "hyperlinks"))),
            "the attached client has the `hyperlinks` feature: {:?}",
            server.client_features()
        );
    }
    let options_after = (server.read(&["show-options", "-s"]), server.read(&["show-options", "-g"]));
    assert_eq!(options_after, options_before, "`-T` is the client's only: the server's and the global options are as they were (要件95 契約12 の 4)");
    mgr.close_all(true);
}

#[test]
fn issue978_osc8_from_the_pane_reaches_the_client_attached_with_hyperlinks_and_not_the_plain_one() {
    let test = "issue978_osc8_from_the_pane_reaches_the_client_attached_with_hyperlinks_and_not_the_plain_one";
    let Some((path, _version)) = real_tmux(test, (3, 4)) else { return };
    let server = TestServer::new(&path, "osc8");
    let root = temp_dir("issue978-root");
    let id = server.client.create_session("links", root.path(), TmuxLaunch::Shell).expect("new-session");
    assert!(wait_until(WAIT, || is_shell(&display(&server, &id, "#{pane_current_command}"))), "the default shell runs in the pane");

    // 同じセッションに 2 つ: `-T hyperlinks` 付き(直した tmux_open の形)と、付けない(直す前の形= attach_args)。
    let mgr = TerminalManager::new();
    let with = spawn_attach(&mgr, root.path(), attach_args_with_features(&path, Some(server.socket.as_str()), &id, false, TMUX_CLIENT_FEATURES));
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 1), "the client with `-T` attached: {:?}", with.text());
    let plain = spawn_attach(&mgr, root.path(), attach_args(&path, Some(server.socket.as_str()), &id, false));
    assert!(wait_until(WAIT, || attached_count(&server, &id) == 2), "the plain client attached too: {:?}", plain.text());
    let with_hyperlinks = |features: &[String]| features.iter().filter(|f| f.split(',').any(|x| x == "hyperlinks")).count();
    assert!(
        wait_until(WAIT, || {
            let features = server.client_features();
            features.len() == 2 && with_hyperlinks(&features) == 1
        }),
        "two clients, and only the one attached with `-T` has the `hyperlinks` feature (`TERM=xterm-256color` alone does not give it): {:?}",
        server.client_features()
    );
    let features = server.client_features();

    // ペインのシェルが OSC 8 のリンクを出す(BEL 終端。印字は `OSC8-LABEL`)。
    let line = format!("printf '\\033]8;;%s\\007%s%s\\033]8;;\\007\\n' '{LINK_URL}' 'OSC8-' 'LABEL'");
    assert!(!line.contains(LINK_LABEL), "the typed line never shows the label in one piece");
    server.client.send_line(&id, &line).expect("send-keys");
    assert!(wait_until(WAIT, || with.text().contains(LINK_LABEL)), "the pane's output reached the client with `-T`: {:?}", with.text());
    assert!(wait_until(WAIT, || plain.text().contains(LINK_LABEL)), "the pane's output reached the plain client: {:?}", plain.text());

    // 付けたクライアントには OSC 8 がその宛先で届く。
    assert!(
        wait_until(WAIT, || osc8_uris(&with.bytes()).iter().any(|u| u == LINK_URL)),
        "with `-T hyperlinks`, tmux passes the pane's OSC 8 on to the client (ESC ] 8 ; … ; {LINK_URL}): OSC 8 seen = {:?}, features = {features:?}, output = {:?}",
        osc8_uris(&with.bytes()),
        with.text()
    );
    // 付けないクライアントには届かない(印字は届いている=出力が来ていないのではない)。
    std::thread::sleep(Duration::from_millis(300));
    let plain_bytes = plain.bytes();
    assert!(find(&plain_bytes, LINK_LABEL.as_bytes()).is_some());
    assert!(
        find(&plain_bytes, b"\x1b]8;").is_none(),
        "without `-T`, no OSC 8 reaches the client (this is why the tmux tab had no hyperlinks): {:?}",
        String::from_utf8_lossy(&plain_bytes)
    );
    mgr.close_all(true);
}
