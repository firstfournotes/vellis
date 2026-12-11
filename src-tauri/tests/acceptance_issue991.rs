//! Issue #991(要件95 契約12 の 4・由谷の判断 2026-12-11)— tmux のタブのステータスバーの色: 端末の明暗の問い合わせへの答え方で決まる。
//!
//! tmux 3.8 は attach のとき、クライアントの端末に明暗を問い合わせる(`CSI ? 996 n` と OSC 11 `ESC ] 11 ; ?`)。ステータスバーの
//! 既定の背景(`status-style bg=themegreen`)は、暗いクライアントには `dark-theme-green`(yellowgreen)、明るいクライアントには
//! `light-theme-green`(seagreen)になる。Vellis の内蔵ターミナル(xterm.js 6)は `CSI ? 996 n` に答えず、OSC 11 にはテーマの背景
//! (ライトなら白)で答えるので、ライトの Vellis では tmux のステータスバーが seagreen になっていた(症状)。
//!
//! 決めたこと: Vellis は `CSI ? 996 n` に、テーマにかかわらず「暗い」(`CSI ? 997 ; 1 n`。iTerm2 と同じ)と答える(答えるのは
//! TerminalView.svelte。TerminalView.issue991.wiring.test.ts が確かめる)。tmux のサーバーの設定(`set-option`)は送らない。
//!
//! ここでは、**Vellis のコードに依らず**、本物の tmux がその答え方でステータスバーを yellowgreen にすることを確かめる(前提の確かめ)。
//! PTY は要件76 の `TerminalManager`、attach の行は `tmux_open` と同じ `attach_args_with_features(…, TMUX_CLIENT_FEATURES)`、環境は
//! 要件76 のターミナルのもの(`TERM=xterm-256color`・`COLORTERM=truecolor`)。テストが xterm.js の代わりに問い合わせへ答える:
//! - 新しい答え方(Vellis のライト): `CSI ? 996 n` → `CSI ? 997 ; 1 n`・OSC 11 → 白(`rgb:ffff/ffff/ffff`)
//!   → `#{client_theme}` が dark・ステータスバーの背景は yellowgreen(`48;2;154;205;50`)で、seagreen(`48;2;46;139;87`)は一度も出ない
//! - 今の答え方(守り=症状の再現): `CSI ? 996 n` に答えない・OSC 11 → 白 → ステータスバーの背景は最後に seagreen
//! - どちらも、サーバーの `light-theme-green`(と `show-options -s`・`-g` のすべて)は始めの値のまま(誰も set-option を送っていない)
//!
//! 試験用のソケット(`tmux -L issue991-<pid>-<名前> -f /dev/null`)だけで動かし、終わりに `kill-server` する。由谷の既定の tmux
//! サーバー(`-L` なし)には触れない。tmux が無い・版が読めない・テーマの設定(`light-theme-green`)を知らない tmux では、標準エラーに
//! `SKIP` と理由を書いて緑で終える(cargo には実行時のスキップが無い)。`/dev/ptmx` を sandbox の下で開けないときは test-runner が
//! sandbox を外して走らせる(acceptance_issue978.rs と同じ)。
//!
//! ## 判断の記録(test-writer 2026-12-11)
//! 1. 色は truecolor の形(`48;2;r;g;b`)だけで見る。Vellis のクライアントは `COLORTERM=truecolor` で `RGB` の機能が付く(前提として
//!    `#{client_termfeatures}` に `RGB` があることを確かめる)。256 色のクライアントでは tmux は明暗どちらも素の green(`42`)にする
//!    (test-writer が 2026-12-11 に tmux 3.8a で確かめた)ので、明暗の違いを見られない
//! 2. 何も答えない間の最初の描画は yellowgreen(tmux の既定は暗い側)。今の答え方では、OSC 11 の白を受けた後に seagreen で描き直す。
//!    そのため守りは「最後の背景が seagreen」で見る。新しい答え方は「seagreen が一度も出ない」まで見る(試用で一瞬でも seagreen に
//!    ならない)
//! 3. 答えは、tmux の問い合わせが届いた順に 1 つずつ返す(xterm.js と同じ)。tmux は `?997` を受けると OSC 11 を問い合わせ直すので、
//!    問い合わせのたびに答える(OSC 11 は何回でも白・`?996n` は 1 回につき 1 回)
//! 4. ステータスバーの描き直しは tmux に任せ、届くまで待つ(`refresh-client` などのコマンドはサーバーに送らない。送るのは読み取り
//!    だけ= `list-clients`・`show-options`・`display-message`)

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};
use vellis_lib::tmux::{attach_args_with_features, tmux_clean_env, TmuxClient, TmuxLaunch, TMUX_CLIENT_FEATURES, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
const OWNER: &str = "main";

/// tmux の明暗の問い合わせ(DSR 996)と、その答え。
const Q_996: &[u8] = b"\x1b[?996n";
const A_DARK: &[u8] = b"\x1b[?997;1n";
/// OSC 11(背景の色)の問い合わせと、Vellis のライトの答え(白)。
const Q_OSC11: &[u8] = b"\x1b]11;?";
const A_WHITE: &[u8] = b"\x1b]11;rgb:ffff/ffff/ffff\x1b\\";

/// ステータスバーの背景(truecolor)。
const BG_YELLOWGREEN: &[u8] = b"\x1b[48;2;154;205;50m";
const BG_SEAGREEN: &[u8] = b"\x1b[48;2;46;139;87m";

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers(実際の tmux と PTY)— acceptance_issue978.rs と同じ形
// ---------------------------------------------------------------------------

fn tmux_path() -> Option<PathBuf> {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file())
}

/// `tmux -V` の (major, minor)。`-V` はサーバーに触れない。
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

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(由谷の既定のサーバー・既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    path: PathBuf,
    socket: String,
}

impl TestServer {
    fn new(path: &Path, name: &str) -> Self {
        let socket = format!("issue991-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(path.to_path_buf(), Some(socket.clone()));
        assert_eq!(client.socket(), Some(socket.as_str()));
        Self { client, path: path.to_path_buf(), socket }
    }

    /// 読み取り(list-clients・show-options)を、同じ試験用のソケットで。Vellis を起動した端末の印(`TMUX` など)は外す。
    fn read(&self, args: &[&str]) -> String {
        assert!(self.socket.starts_with("issue991-"));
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

    /// 付いているクライアントの `format`(1 行 1 クライアント)。
    fn clients(&self, format: &str) -> Vec<String> {
        self.read(&["list-clients", "-F", format]).lines().map(str::to_string).collect()
    }

    /// サーバーの `light-theme-green` と、サーバー・全体の設定のすべて(誰も set-option を送っていないことを見る)。
    fn options(&self) -> (String, String, String) {
        (
            self.read(&["show-options", "-s", "light-theme-green"]).trim().to_string(),
            self.read(&["show-options", "-s"]),
            self.read(&["show-options", "-g"]),
        )
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("issue991-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let sock = base.join(format!("tmux-{uid}")).join(&self.socket);
        let _ = std::fs::remove_file(&sock);
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

/// 実際の tmux で、テーマの設定(`light-theme-green`)を知っているときだけ、その場所と試験用のサーバー(セッション 1 つ)。
/// それ以外は標準エラーに SKIP と理由を書いて None。
fn real_tmux_with_themes(test: &str, name: &str, root: &Path) -> Option<(PathBuf, TestServer, String)> {
    let Some(path) = tmux_path() else {
        eprintln!("SKIP {test}: tmux is not installed ({TMUX_FALLBACK_PATHS:?})");
        return None;
    };
    let Some(version) = real_version(&path) else {
        eprintln!("SKIP {test}: the version of {} cannot be read from `tmux -V`", path.display());
        return None;
    };
    let server = TestServer::new(&path, name);
    let id = server.client.create_session("theme", root, TmuxLaunch::Shell).expect("new-session");
    let green = server.read(&["show-options", "-s", "light-theme-green"]);
    if !green.contains("light-theme-green") {
        eprintln!("SKIP {test}: tmux {}.{} has no theme options (`show-options -s light-theme-green` = {green:?})", version.0, version.1);
        return None;
    }
    Some((path, server, id))
}

fn temp_dir(name: &str) -> tempfile::TempDir {
    tempfile::Builder::new().prefix(name).tempdir().expect("tempdir")
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    terminal_env(std::env::vars(), &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

fn find_all(hay: &[u8], needle: &[u8]) -> Vec<usize> {
    if hay.len() < needle.len() {
        return Vec::new();
    }
    (0..=hay.len() - needle.len()).filter(|&i| &hay[i..i + needle.len()] == needle).collect()
}

/// 端末の答え方(テストが xterm.js の代わりに答える)。
#[derive(Clone, Copy, Debug)]
enum Answers {
    /// Issue #991 の後の Vellis のライト: `?996n` に「暗い」・OSC 11 に白。
    DarkTo996WhiteTo11,
    /// 今の Vellis のライト(xterm.js 6 のまま): `?996n` に答えない・OSC 11 に白。
    WhiteTo11Only,
}

/// tmux のクライアント(attach)を PTY で動かし、tmux の問い合わせに `answers` の形で答える。
struct Client {
    mgr: TerminalManager,
    id: u32,
    out: Arc<Mutex<Vec<u8>>>,
    _exit: mpsc::Receiver<i32>,
    answers: Answers,
    /// 答えた問い合わせの数(届いた順)。
    answered: usize,
    /// 最初の答えを書いた時点の出力の長さ。
    first_answer_at: Option<usize>,
    sent_996: usize,
}

impl Client {
    /// `tmux_open` と同じ形(契約6 の 3・Issue #978): ログインシェルの引数を要件76 の PTY で起動する。
    fn attach(path: &Path, server: &TestServer, id: &str, cwd: &Path, answers: Answers) -> Self {
        let mgr = TerminalManager::new();
        let out = Arc::new(Mutex::new(Vec::new()));
        let sink = out.clone();
        let (tx, rx) = mpsc::channel();
        let args = attach_args_with_features(path, Some(server.socket.as_str()), id, false, TMUX_CLIENT_FEATURES);
        let pty = mgr
            .spawn(
                OWNER,
                SpawnSpec { program: PathBuf::from("/bin/sh"), args, cwd: cwd.to_path_buf(), env: sh_env(cwd), cols: 100, rows: 30 },
                Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
                Box::new(move |code| {
                    let _ = tx.send(code);
                }),
            )
            .expect("spawn /bin/sh on a PTY");
        Self { mgr, id: pty, out, _exit: rx, answers, answered: 0, first_answer_at: None, sent_996: 0 }
    }

    fn bytes(&self) -> Vec<u8> {
        self.out.lock().unwrap().clone()
    }

    /// まだ答えていない問い合わせに、届いた順に答える。
    fn pump(&mut self) {
        let bytes = self.bytes();
        let mut queries: Vec<(usize, bool)> =
            find_all(&bytes, Q_996).into_iter().map(|at| (at, true)).chain(find_all(&bytes, Q_OSC11).into_iter().map(|at| (at, false))).collect();
        queries.sort();
        for &(_, is_996) in &queries[self.answered.min(queries.len())..] {
            let answer = match (self.answers, is_996) {
                (Answers::DarkTo996WhiteTo11, true) => Some(A_DARK),
                (Answers::WhiteTo11Only, true) => None,
                (_, false) => Some(A_WHITE),
            };
            if let Some(answer) = answer {
                self.first_answer_at.get_or_insert(bytes.len());
                self.mgr.write(OWNER, self.id, answer).expect("write the answer to the client's PTY");
                if is_996 {
                    self.sent_996 += 1;
                }
            }
            self.answered += 1;
        }
    }

    /// 答えながら `cond` を待つ。
    fn wait_answering(&mut self, timeout: Duration, mut cond: impl FnMut(&Self) -> bool) -> bool {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            self.pump();
            if cond(self) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        self.pump();
        cond(self)
    }
}

impl Drop for Client {
    fn drop(&mut self) {
        self.mgr.close_all(true);
    }
}

/// 出力の中の、ステータスバーの背景(yellowgreen か seagreen)の並び。
fn status_backgrounds(bytes: &[u8]) -> Vec<&'static str> {
    let mut seen: Vec<(usize, &'static str)> = find_all(bytes, BG_YELLOWGREEN)
        .into_iter()
        .map(|at| (at, "yellowgreen"))
        .chain(find_all(bytes, BG_SEAGREEN).into_iter().map(|at| (at, "seagreen")))
        .collect();
    seen.sort();
    seen.into_iter().map(|(_, c)| c).collect()
}

/// 最初の答えより後の出力の、最後のステータスバーの背景。
fn last_background_after_answer(c: &Client) -> Option<&'static str> {
    let at = c.first_answer_at?;
    status_backgrounds(&c.bytes()[at.min(c.bytes().len())..]).last().copied()
}

fn show(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).replace('\x1b', "ESC")
}

// ---------------------------------------------------------------------------
// テストの道具の確かめ(tmux は使わない)
// ---------------------------------------------------------------------------

#[test]
fn issue991_status_background_reader_reads_the_truecolor_backgrounds_in_order() {
    let bytes = b"a\x1b[48;2;154;205;50m x \x1b[48;2;46;139;87m y \x1b[42m z \x1b[48;2;154;205;50m";
    assert_eq!(status_backgrounds(bytes), vec!["yellowgreen", "seagreen", "yellowgreen"]);
    assert_eq!(status_backgrounds(b"\x1b[42m plain green \x1b[38;2;154;205;50m fg"), Vec::<&str>::new(), "the plain green and foregrounds are not the bar");
    assert_eq!(find_all(b"\x1b[?996n\x1b[?996n", Q_996), vec![0, 7]);
}

// ---------------------------------------------------------------------------
// 実際の tmux: 答え方とステータスバーの色
// ---------------------------------------------------------------------------

#[test]
fn issue991_answering_996_dark_and_osc11_white_makes_the_client_dark_and_the_status_bar_yellowgreen_never_seagreen() {
    let test = "issue991_answering_996_dark_and_osc11_white_makes_the_client_dark_and_the_status_bar_yellowgreen_never_seagreen";
    let root = temp_dir("issue991-root");
    let Some((path, server, id)) = real_tmux_with_themes(test, "dark", root.path()) else { return };
    let options_before = server.options();
    assert!(options_before.0.contains("seagreen"), "the server's light-theme-green starts as tmux's default: {:?}", options_before.0);

    let mut c = Client::attach(&path, &server, &id, root.path(), Answers::DarkTo996WhiteTo11);
    assert!(
        c.wait_answering(WAIT, |c| find_all(&c.bytes(), Q_996).len() >= 1 && c.sent_996 >= 1),
        "tmux asks the client `CSI ? 996 n` on attach, and the test answered `CSI ? 997 ; 1 n`: output = {}",
        show(&c.bytes())
    );
    assert!(
        c.wait_answering(WAIT, |_| server.clients("#{client_theme}") == vec!["dark".to_string()]),
        "with `CSI ? 997 ; 1 n`, tmux takes the client as dark (#{{client_theme}}), even though OSC 11 said white: {:?}",
        server.clients("#{client_theme}")
    );
    assert!(
        server.clients("#{client_termfeatures}").iter().any(|f| f.split(',').any(|x| x == "RGB")),
        "precondition: Vellis's client is truecolor (COLORTERM=truecolor → RGB): {:?}",
        server.clients("#{client_termfeatures}")
    );
    assert!(
        c.wait_answering(WAIT, |c| last_background_after_answer(c) == Some("yellowgreen")),
        "after the answers, tmux draws the status bar yellowgreen (48;2;154;205;50): backgrounds = {:?}, output = {}",
        status_backgrounds(&c.bytes()),
        show(&c.bytes())
    );
    // 少し置いて、描き直しが seagreen にならないこと
    c.wait_answering(Duration::from_millis(500), |_| false);
    let bytes = c.bytes();
    assert_eq!(last_background_after_answer(&c), Some("yellowgreen"), "the bar stays yellowgreen: {:?}", status_backgrounds(&bytes));
    assert!(
        find_all(&bytes, BG_SEAGREEN).is_empty(),
        "the status bar is never seagreen (48;2;46;139;87) for a client that answers dark: backgrounds = {:?}",
        status_backgrounds(&bytes)
    );
    assert_eq!(c.sent_996, find_all(&bytes, Q_996).len(), "one answer per `CSI ? 996 n`");
    assert_eq!(server.clients("#{client_theme}"), vec!["dark".to_string()]);

    let options_after = server.options();
    assert_eq!(options_after.0, options_before.0, "the server's light-theme-green is as it was (no set-option: 要件95 契約12 の 4)");
    assert_eq!(options_after, options_before, "the server's and the global options are as they were (no set-option)");
}

#[test]
fn issue991_guard_answering_only_osc11_white_makes_the_status_bar_seagreen_the_symptom() {
    let test = "issue991_guard_answering_only_osc11_white_makes_the_status_bar_seagreen_the_symptom";
    let root = temp_dir("issue991-root");
    let Some((path, server, id)) = real_tmux_with_themes(test, "light", root.path()) else { return };
    let options_before = server.options();
    assert!(options_before.0.contains("seagreen"), "the server's light-theme-green starts as tmux's default: {:?}", options_before.0);

    let mut c = Client::attach(&path, &server, &id, root.path(), Answers::WhiteTo11Only);
    assert!(
        c.wait_answering(WAIT, |c| c.first_answer_at.is_some()),
        "tmux asks the client OSC 11 on attach, and the test answered white: output = {}",
        show(&c.bytes())
    );
    assert!(
        server.clients("#{client_termfeatures}").iter().any(|f| f.split(',').any(|x| x == "RGB")),
        "precondition: Vellis's client is truecolor (COLORTERM=truecolor → RGB): {:?}",
        server.clients("#{client_termfeatures}")
    );
    assert!(
        c.wait_answering(WAIT, |c| last_background_after_answer(c) == Some("seagreen")),
        "with no answer to `CSI ? 996 n` and a white OSC 11 (today's Vellis in light), tmux draws the bar seagreen (48;2;46;139;87): backgrounds = {:?}, output = {}",
        status_backgrounds(&c.bytes()),
        show(&c.bytes())
    );
    c.wait_answering(Duration::from_millis(500), |_| false);
    assert_eq!(last_background_after_answer(&c), Some("seagreen"), "the bar stays seagreen: {:?}", status_backgrounds(&c.bytes()));
    assert_eq!(c.sent_996, 0, "the test never answered `CSI ? 996 n` here");
    assert_ne!(server.clients("#{client_theme}"), vec!["dark".to_string()], "the client is not dark");

    let options_after = server.options();
    assert_eq!(options_after, options_before, "the server's light-theme-green and other options are as they were (no set-option)");
}
