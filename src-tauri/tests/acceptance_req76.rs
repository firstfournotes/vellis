//! 要件76(ターミナル)段階1a の受け入れテスト — Rust 側(docs/requirements/req-76.md)。
//!
//! 段階1a の範囲=Rust の PTY のセッション管理(契約3・4・5・7 の後始末・8・16)と Tauri command の登録(契約19)。
//! 画面への組み込み(Main Area のタブ・New Terminal Tab・閉じる確認・Command + Q)は段階1 で、ここには無い。
//!
//! 3 種類のテストがある:
//! - 純関数(AC-76-1・2・3・7・8・9・10・12): `vellis_lib::terminal` の関数と定数を値で固定する
//! - 実際の PTY(AC-76-4・5・6・7・8・9・11): `/bin/sh` を起動して入出力・大きさ・後始末・流量制御・持ち主を確かめる。
//!   `/dev/ptmx` を開くので、sandbox の下で PTY が開けないときは test-runner が sandbox を外して走らせる(req-76.md「前提」)
//! - ソース走査(AC-76-13・14・16・17・契約7 の配線・契約16-6): command の形・登録・不変・依存を固定する
//!
//! ## implementer への契約(名前と形は試作 `spike/req-76` に合わせた。試作だけの仕込みは入れない)
//!
//! ```text
//! src-tauri/src/terminal/mod.rs   (lib.rs に `pub mod terminal;`)
//!   pub const BATCH_INTERVAL: Duration = 4 ms       pub const BATCH_MAX_BYTES: usize = 64 KiB
//!   pub const FLOW_HIGH_WATER: usize = 1 MiB        pub const FLOW_LOW_WATER: usize = 256 KiB
//!   pub const KILL_GRACE: Duration = 2 s            pub const MAX_WRITE_BYTES: usize = 1 MiB
//!   pub const FALLBACK_SHELL: &str = "/bin/zsh"     pub const FALLBACK_LANG: &str = "en_US.UTF-8"
//!   pub const STRIPPED_ENV: &[&str]  (16 名・下の STRIPPED_ENV_EXPECTED)   pub const STRIPPED_ENV_PREFIXES: &[&str] = &["VSCODE_"]
//!   pub fn terminal_allowed(label: &str) -> bool
//!   pub fn resolve_login_shell(account: Option<&str>, env_shell: Option<&str>) -> String
//!   pub fn default_lang<S: AsRef<str>>(apple_locale: Option<&str>, available: &[S]) -> String
//!   pub struct TerminalEnvContext<'a> { pub cwd: &'a str, pub app_version: &'a str }
//!   pub fn terminal_env(base: impl IntoIterator<Item=(String,String)>, ctx: &TerminalEnvContext, lang: impl FnOnce() -> String) -> Vec<(String,String)>
//!   pub fn validate_terminal_cwd(root: &str, cwd: &str) -> Result<PathBuf, String>   (引数は file:// の URI)
//!   pub fn needs_close_confirmation(shell_pgid: i32, foreground_pgid: i32) -> bool
//!   pub fn should_close_on_exit(code: i32) -> bool
//!   pub enum FlowAction { None, Pause, Resume }
//!   pub struct FlowControl;  new() / on_sent(n) -> FlowAction / on_ack(n) -> FlowAction / is_paused() / unacked()
//! src-tauri/src/terminal/session.rs
//!   pub type OutputSink = Box<dyn FnMut(Vec<u8>) + Send>;   pub type ExitSink = Box<dyn FnOnce(i32) + Send>;
//!   pub struct SpawnSpec { pub program: PathBuf, pub args: Vec<String>, pub cwd: PathBuf, pub env: Vec<(String,String)>, pub cols: u16, pub rows: u16 }
//!   pub struct TerminalManager;  new() / Default
//!     spawn(&self, owner: &str, spec: SpawnSpec, output: OutputSink, exit: ExitSink) -> Result<u32, String>
//!     write(&self, owner, id, data: &[u8]) -> Result<(), String>      (MAX_WRITE_BYTES を超えると Err)
//!     resize(&self, owner, id, cols: u16, rows: u16) -> Result<(), String>
//!     ack(&self, owner, id, bytes: usize) -> Result<(), String>
//!     busy(&self, owner, id) -> Result<bool, String>
//!     shell_pid(&self, owner, id) -> Result<i32, String>
//!     kill(&self, owner, id) -> Result<(), String>
//!     forget(&self, owner)        close_all(&self, wait: bool)        len() / is_empty()
//!     impl Drop (close_all(true))
//! src-tauri/src/commands/terminal.rs   (commands/mod.rs に `pub mod terminal;`)
//!   #[tauri::command] terminal_spawn(cols: u16, rows: u16, on_output: Channel<InvokeResponseBody>, on_exit: Channel<i32>, window, state, terminals) -> Result<TerminalStarted { id: u32, notice: Option<String> }, String>
//!   #[tauri::command] terminal_write(id: u32, data: Vec<u8>, window, terminals)
//!   #[tauri::command] terminal_resize(id: u32, cols: u16, rows: u16, window, terminals)
//!   #[tauri::command] terminal_ack(id: u32, bytes: usize, window, terminals)
//!   #[tauri::command] terminal_busy(id: u32, window, terminals) -> Result<bool, String>
//!   #[tauri::command] terminal_kill(id: u32, window, terminals)
//!   どの command も本体の先頭で `caller(&window)?`(= `terminal_allowed(label)`)。root は `WindowState` から引く(フロントの値を使わない)
//!   `terminal_window_variant` / `TerminalWindows` / `TerminalVariant`(試作だけ)は入れない
//! src-tauri/src/lib.rs
//!   `.manage(terminal::session::TerminalManager::new())`・`on_page_load`(`PageLoadEvent::Started` で `forget(label)`)・
//!   `WindowEvent::Destroyed` で `forget(label)`・`RunEvent::Exit` で `close_all(true)`・両方の `generate_handler!` に 6 つ(print_pdf の直後)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-01)
//! - `terminal_env` は AC-76-2 の 2 引数ではなく試作の 3 引数(`lang` を閉包で渡す)で固定した。`LANG` を補う元(`defaults read -g AppleLocale`・
//!   `/usr/share/locale`)を関数の外に出すとテストが環境に依らない。要件の意図(無いときだけ補う)は同じ
//! - AC-76-6 の `sleep` の pid は `pgrep -P <シェルの pid>` で取る(マネージャに前面の pid を返す口を足さない)
//! - AC-76-7 の「前面で sleep 5」は `sleep 2` で測る(判定は同じ・テストの時間を縮める)
//! - AC-76-9 の「届くバイト数が高水位+まとめ送りの上限 1 回分を超えない」は FLOW_HIGH_WATER + BATCH_MAX_BYTES で固定(読み取り 1 回分の
//!   16 KiB は BATCH_MAX_BYTES に含まれる)。確認を返し始めると残りが届くこと(再開)も見る
//! - 「シェルが見つからない・PTY が開けない」の失敗の文言(`Could not start a terminal: …`)はフロントが出す(TS 側 AC-76-25)。Rust 側は
//!   `Folder not found: <path>. Started in <dir>.` の形だけを固定する
//! - 閉じる確認・終了の確認の文言(契約7)は段階1 の範囲なので、ここでは固定しない

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::{
    default_lang, needs_close_confirmation, resolve_login_shell, should_close_on_exit, terminal_allowed, terminal_env,
    validate_terminal_cwd, FlowAction, FlowControl, TerminalEnvContext, BATCH_INTERVAL, BATCH_MAX_BYTES, FALLBACK_LANG,
    FALLBACK_SHELL, FLOW_HIGH_WATER, FLOW_LOW_WATER, KILL_GRACE, MAX_WRITE_BYTES, STRIPPED_ENV, STRIPPED_ENV_PREFIXES,
};

// ---------------------------------------------------------------------------
// helpers(ソース走査)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    manifest_dir().parent().expect("src-tauri has a parent").to_path_buf()
}

/// 無いファイルは空文字(=その上のアサートが赤になる。`include_str!` と違ってコンパイルは止めない)。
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

fn lib_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/lib.rs"))
}

fn commands_terminal_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/terminal.rs"))
}

fn terminal_mod_code() -> String {
    strip_line_comments(&read_source_or_empty("src/terminal/mod.rs"))
}

fn terminal_session_code() -> String {
    strip_line_comments(&read_source_or_empty("src/terminal/session.rs"))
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

/// `#[tauri::command]` が付いた関数ごとに (名前, 引数名の列, 本体) を返す。
fn tauri_commands(code: &str) -> Vec<(String, Vec<String>, String)> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("#[tauri::command]") {
        let attr = search + rel;
        let fn_rel = code[attr..].find(" fn ").expect("a fn follows #[tauri::command]");
        let name_start = attr + fn_rel + " fn ".len();
        let paren = name_start + code[name_start..].find('(').expect("fn has parameters");
        let name = code[name_start..paren].trim().to_string();
        let paren_close = matching_close(code, paren);
        let params = &code[paren + 1..paren_close];
        // 型の `<…, …>` の中のカンマでは割らない。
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
                    let p = current.trim();
                    if let Some((n, _)) = p.split_once(':') {
                        names.push(n.trim().trim_start_matches("mut ").to_string());
                    }
                    current.clear();
                }
                _ => current.push(ch),
            }
        }
        let brace = paren_close + code[paren_close..].find('{').expect("fn has a body");
        let brace_close = matching_close(code, brace);
        out.push((name, names, code[brace + 1..brace_close].to_string()));
        search = brace_close;
    }
    out
}

fn cargo_toml() -> String {
    read_source_or_empty("Cargo.toml")
}

fn cargo_section_body(header: &str) -> String {
    let toml = cargo_toml();
    let start = toml.find(header).unwrap_or_else(|| panic!("Cargo.toml has {header}")) + header.len();
    let rest = &toml[start..];
    let end = rest
        .lines()
        .scan(0usize, |pos, l| {
            let here = *pos;
            *pos += l.len() + 1;
            Some((here, l))
        })
        .skip(1)
        .find(|(_, l)| l.starts_with('['))
        .map(|(p, _)| p)
        .unwrap_or(rest.len());
    rest[..end].to_string()
}

fn cargo_section_keys(header: &str) -> BTreeSet<String> {
    cargo_section_body(header)
        .lines()
        .filter_map(|l| {
            let l = l.trim_start();
            if l.starts_with('#') {
                return None;
            }
            let (key, _) = l.split_once('=')?;
            let key = key.trim().trim_matches('"');
            if key.is_empty() || key.contains(' ') {
                None
            } else {
                Some(key.to_string())
            }
        })
        .collect()
}

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------------------
// helpers(実際の PTY)
// ---------------------------------------------------------------------------

const EXIT_TIMEOUT: Duration = Duration::from_secs(15);
const OUTPUT_TIMEOUT: Duration = Duration::from_secs(10);

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn bytes(&self) -> Vec<u8> {
        self.out.lock().unwrap().clone()
    }

    fn text(&self) -> String {
        String::from_utf8_lossy(&self.bytes()).into_owned()
    }

    /// `needle` が出力に現れるまで待つ。
    fn wait_for_bytes(&self, needle: &[u8], timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            if find(&self.bytes(), needle).is_some() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        false
    }

    fn wait_for(&self, needle: &str, timeout: Duration) -> bool {
        self.wait_for_bytes(needle.as_bytes(), timeout)
    }

    fn wait_exit(&self) -> i32 {
        self.exit.recv_timeout(EXIT_TIMEOUT).expect("the shell exits in time")
    }
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    hay.windows(needle.len()).position(|w| w == needle)
}

fn find_after(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    find(&hay[from..], needle).map(|p| p + from)
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    // PS1 を固定して、プロンプトが判定の目印とぶつからないようにする。
    let base = std::env::vars().filter(|(k, _)| k != "PS1").chain(std::iter::once(("PS1".to_string(), "$ ".to_string())));
    terminal_env(base, &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

fn sh_spec(cwd: &Path, cols: u16, rows: u16) -> SpawnSpec {
    SpawnSpec {
        program: PathBuf::from("/bin/sh"),
        args: Vec::new(),
        cwd: cwd.to_path_buf(),
        env: sh_env(cwd),
        cols,
        rows,
    }
}

fn spawn_sh(mgr: &TerminalManager, owner: &str, cwd: &Path, cols: u16, rows: u16) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink_out = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            owner,
            sh_spec(cwd, cols, rows),
            Box::new(move |bytes| sink_out.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn /bin/sh on a PTY");
    let cap = Capture { out, exit: rx };
    assert!(cap.wait_for("$ ", OUTPUT_TIMEOUT), "the prompt appears: {:?}", cap.text());
    (id, cap)
}

fn temp_dir(name: &str) -> tempfile::TempDir {
    tempfile::Builder::new().prefix(name).tempdir().expect("tempdir")
}

fn canonical(p: &Path) -> PathBuf {
    p.canonicalize().expect("canonical path")
}

fn alive(pid: i32) -> bool {
    // SAFETY: signal 0 only checks for existence.
    unsafe { libc::kill(pid, 0) == 0 }
}

fn gone_within(pid: i32, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if !alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    !alive(pid)
}

fn children_of(pid: i32) -> Vec<i32> {
    let out = std::process::Command::new("/usr/bin/pgrep").args(["-P", &pid.to_string()]).output().expect("pgrep");
    String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| l.trim().parse().ok()).collect()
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

// ---------------------------------------------------------------------------
// AC-76-1 ログインシェルの決め方(契約3・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac76_1_account_shell_wins_when_it_is_an_absolute_executable() {
    assert_eq!(resolve_login_shell(Some("/bin/zsh"), Some("/bin/bash")), "/bin/zsh");
    assert_eq!(resolve_login_shell(Some("/bin/bash"), Some("/bin/zsh")), "/bin/bash");
}

#[test]
fn ac76_1_unusable_account_values_fall_through_to_shell_then_to_the_fallback() {
    for bad in [None, Some(""), Some("zsh"), Some("bin/zsh"), Some("/etc/passwd"), Some("/nonexistent/shell")] {
        assert_eq!(resolve_login_shell(bad, Some("/bin/bash")), "/bin/bash", "account {bad:?} is unusable → SHELL");
        assert_eq!(resolve_login_shell(bad, Some("/bin/sh")), "/bin/sh", "account {bad:?} is unusable → SHELL");
    }
    for bad_shell in [None, Some(""), Some("bash"), Some("/etc/passwd"), Some("/nonexistent/shell")] {
        assert_eq!(resolve_login_shell(Some("/etc/passwd"), bad_shell), "/bin/zsh", "both unusable → /bin/zsh");
        assert_eq!(resolve_login_shell(None, bad_shell), "/bin/zsh");
    }
    assert_eq!(FALLBACK_SHELL, "/bin/zsh");
}

// ---------------------------------------------------------------------------
// AC-76-2 環境変数(契約4・純関数)
// ---------------------------------------------------------------------------

/// 契約4 の「取り除く」集合(値で固定)。
const STRIPPED_ENV_EXPECTED: [&str; 16] = [
    "TERM_SESSION_ID",
    "ITERM_SESSION_ID",
    "ITERM_PROFILE",
    "LC_TERMINAL",
    "LC_TERMINAL_VERSION",
    "TMUX",
    "TMUX_PANE",
    "STY",
    "WINDOWID",
    "KITTY_WINDOW_ID",
    "WEZTERM_PANE",
    "SHLVL",
    "OLDPWD",
    "CLAUDECODE",
    "CLAUDE_CODE_ENTRYPOINT",
    "CLAUDE_CODE_SSE_PORT",
];

fn env_map(pairs: &[(String, String)]) -> HashMap<String, String> {
    let mut m = HashMap::new();
    for (k, v) in pairs {
        assert!(m.insert(k.clone(), v.clone()).is_none(), "{k} appears twice in the child's environment");
    }
    m
}

fn base_env(extra: &[(&str, &str)]) -> Vec<(String, String)> {
    let mut v: Vec<(String, String)> = [
        ("HOME", "/Users/alice"),
        ("USER", "alice"),
        ("LOGNAME", "alice"),
        ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin"),
        ("SSH_AUTH_SOCK", "/private/tmp/com.apple.launchd.x/Listeners"),
        ("TMPDIR", "/var/folders/x/T/"),
        ("CLAUDE_CODE_USE_BEDROCK", "1"),
        ("TERM", "dumb"),
        ("TERM_PROGRAM", "iTerm.app"),
        ("TERM_PROGRAM_VERSION", "3.5"),
        ("PWD", "/somewhere/else"),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_string(), v.to_string()))
    .collect();
    v.extend(extra.iter().map(|(k, val)| (k.to_string(), val.to_string())));
    v
}

#[test]
fn ac76_2_stripped_set_is_fixed() {
    assert_eq!(STRIPPED_ENV.iter().copied().collect::<BTreeSet<_>>(), STRIPPED_ENV_EXPECTED.iter().copied().collect::<BTreeSet<_>>());
    assert_eq!(STRIPPED_ENV.len(), 16, "no duplicates");
    assert_eq!(STRIPPED_ENV_PREFIXES, &["VSCODE_"]);
}

#[test]
fn ac76_2_terminal_env_sets_term_colorterm_program_version_and_pwd() {
    let version = env!("CARGO_PKG_VERSION");
    let env = env_map(&terminal_env(
        base_env(&[("LANG", "ja_JP.UTF-8")]),
        &TerminalEnvContext { cwd: "/Users/alice/notes", app_version: version },
        || panic!("LANG is present, so it is not computed"),
    ));
    assert_eq!(env.get("TERM").map(String::as_str), Some("xterm-256color"));
    assert_eq!(env.get("COLORTERM").map(String::as_str), Some("truecolor"));
    assert_eq!(env.get("TERM_PROGRAM").map(String::as_str), Some("Vellis"));
    assert_eq!(env.get("TERM_PROGRAM_VERSION").map(String::as_str), Some(version));
    assert_eq!(env.get("PWD").map(String::as_str), Some("/Users/alice/notes"));
}

#[test]
fn ac76_2_terminal_env_keeps_the_inherited_values_and_the_users_own_settings() {
    let env = env_map(&terminal_env(
        base_env(&[("LANG", "ja_JP.UTF-8")]),
        &TerminalEnvContext { cwd: "/x", app_version: "0.0.0" },
        || unreachable!(),
    ));
    assert_eq!(env.get("HOME").map(String::as_str), Some("/Users/alice"));
    assert_eq!(env.get("USER").map(String::as_str), Some("alice"));
    assert_eq!(env.get("LOGNAME").map(String::as_str), Some("alice"));
    assert_eq!(env.get("PATH").map(String::as_str), Some("/usr/bin:/bin:/usr/sbin:/sbin"));
    assert_eq!(env.get("SSH_AUTH_SOCK").map(String::as_str), Some("/private/tmp/com.apple.launchd.x/Listeners"));
    assert_eq!(env.get("TMPDIR").map(String::as_str), Some("/var/folders/x/T/"));
    assert_eq!(env.get("CLAUDE_CODE_USE_BEDROCK").map(String::as_str), Some("1"), "the user's own setting stays (契約4)");
    assert_eq!(env.get("LANG").map(String::as_str), Some("ja_JP.UTF-8"), "an existing LANG is left alone");
}

#[test]
fn ac76_2_terminal_env_strips_the_marks_of_the_starting_terminal() {
    let leaked: Vec<(&str, &str)> = STRIPPED_ENV_EXPECTED
        .iter()
        .map(|k| (*k, "leaked"))
        .chain([("VSCODE_PID", "1"), ("VSCODE_INJECTION", "1"), ("VSCODE_GIT_ASKPASS_NODE", "/x"), ("LANG", "en_US.UTF-8")])
        .collect();
    let env = env_map(&terminal_env(base_env(&leaked), &TerminalEnvContext { cwd: "/x", app_version: "0.0.0" }, || unreachable!()));
    for k in STRIPPED_ENV_EXPECTED {
        assert!(!env.contains_key(k), "{k} must not reach the shell");
    }
    assert!(env.keys().all(|k| !k.starts_with("VSCODE_")), "VSCODE_* must not reach the shell: {:?}", env.keys());
    assert!(!env.contains_key("CLAUDECODE"), "CLAUDECODE would make `claude` refuse to start");
}

#[test]
fn ac76_2_lang_is_added_only_when_no_locale_variable_is_present() {
    let ctx = TerminalEnvContext { cwd: "/x", app_version: "0.0.0" };
    // どれも無い → lang() の値が LANG に入る
    let env = env_map(&terminal_env(base_env(&[]), &ctx, || "ja_JP.UTF-8".to_string()));
    assert_eq!(env.get("LANG").map(String::as_str), Some("ja_JP.UTF-8"));
    // LC_ALL だけ → LANG は足されない
    let env = env_map(&terminal_env(base_env(&[("LC_ALL", "C")]), &ctx, || panic!("LC_ALL is present")));
    assert!(!env.contains_key("LANG"));
    assert_eq!(env.get("LC_ALL").map(String::as_str), Some("C"));
    // LC_CTYPE だけ → LANG は足されない
    let env = env_map(&terminal_env(base_env(&[("LC_CTYPE", "UTF-8")]), &ctx, || panic!("LC_CTYPE is present")));
    assert!(!env.contains_key("LANG"));
    // LANG だけ → そのまま
    let env = env_map(&terminal_env(base_env(&[("LANG", "fr_FR.UTF-8")]), &ctx, || panic!("LANG is present")));
    assert_eq!(env.get("LANG").map(String::as_str), Some("fr_FR.UTF-8"));
}

// ---------------------------------------------------------------------------
// AC-76-3 LANG の作り方(契約4・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac76_3_default_lang_uses_the_apple_locale_when_the_system_has_it() {
    let available = ["C", "en_US.UTF-8", "ja_JP.UTF-8", "ja_JP.SJIS", "ja_JP.eucJP"];
    assert_eq!(default_lang(Some("ja_JP"), &available), "ja_JP.UTF-8");
    assert_eq!(default_lang(Some("en_US"), &available), "en_US.UTF-8");
    assert_eq!(default_lang(Some("ja_JP@calendar=japanese"), &available), "ja_JP.UTF-8", "the @modifier is dropped");
}

#[test]
fn ac76_3_default_lang_falls_back_to_en_us_utf8() {
    let available = ["C", "en_US.UTF-8", "ja_JP.UTF-8"];
    assert_eq!(default_lang(Some("tlh_KL"), &available), "en_US.UTF-8", "unknown locale");
    assert_eq!(default_lang(None, &available), "en_US.UTF-8", "no locale");
    assert_eq!(default_lang(Some(""), &available), "en_US.UTF-8", "empty locale");
    assert_eq!(default_lang(Some("ja_JP"), &[] as &[&str]), "en_US.UTF-8", "no locales at all");
    assert_eq!(FALLBACK_LANG, "en_US.UTF-8");
}

// ---------------------------------------------------------------------------
// AC-76-7・8・9 純関数の部分(契約7・8)
// ---------------------------------------------------------------------------

#[test]
fn ac76_7_needs_close_confirmation_only_when_the_foreground_group_differs() {
    assert!(!needs_close_confirmation(100, 100));
    assert!(needs_close_confirmation(100, 101));
    assert!(needs_close_confirmation(100, 99));
}

#[test]
fn ac76_8_should_close_on_exit_only_on_zero() {
    assert!(should_close_on_exit(0));
    for code in [1, 2, 3, 127, 130, 255, -1] {
        assert!(!should_close_on_exit(code), "code {code} keeps the terminal");
    }
}

#[test]
fn ac76_8_contract_constants_are_fixed() {
    assert_eq!(BATCH_INTERVAL, Duration::from_millis(4));
    assert_eq!(BATCH_MAX_BYTES, 64 * 1024);
    assert_eq!(FLOW_HIGH_WATER, 1024 * 1024);
    assert_eq!(FLOW_LOW_WATER, 256 * 1024);
    assert_eq!(MAX_WRITE_BYTES, 1024 * 1024);
    assert_eq!(KILL_GRACE, Duration::from_secs(2));
}

#[test]
fn ac76_9_flow_control_pauses_above_the_high_water_and_resumes_below_the_low_water() {
    let mut flow = FlowControl::new();
    assert!(!flow.is_paused());
    assert_eq!(flow.unacked(), 0);
    // ちょうど高水位では止めない(「超えたら」)
    assert_eq!(flow.on_sent(FLOW_HIGH_WATER), FlowAction::None);
    assert!(!flow.is_paused());
    assert_eq!(flow.on_sent(1), FlowAction::Pause);
    assert!(flow.is_paused());
    assert_eq!(flow.unacked(), FLOW_HIGH_WATER + 1);
    // 止まっている間にさらに読めても Pause を繰り返さない
    assert_eq!(flow.on_sent(10), FlowAction::None);
    // 低水位より上に戻るだけでは再開しない
    assert_eq!(flow.on_ack(FLOW_HIGH_WATER + 11 - FLOW_LOW_WATER), FlowAction::None);
    assert_eq!(flow.unacked(), FLOW_LOW_WATER);
    assert!(flow.is_paused(), "exactly the low water is not yet below it");
    assert_eq!(flow.on_ack(1), FlowAction::Resume);
    assert!(!flow.is_paused());
    assert_eq!(flow.unacked(), FLOW_LOW_WATER - 1);
    // 再開の後の ack は None・読んでいない分より多く ack されても負にならない
    assert_eq!(flow.on_ack(10 * FLOW_HIGH_WATER), FlowAction::None);
    assert_eq!(flow.unacked(), 0);
    // 止まっていないときの ack は何も返さない
    let mut fresh = FlowControl::default();
    assert_eq!(fresh.on_ack(100), FlowAction::None);
    assert_eq!(fresh.on_sent(100), FlowAction::None);
    assert_eq!(fresh.unacked(), 100);
}

// ---------------------------------------------------------------------------
// AC-76-10 呼べる窓(契約16-1・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac76_10_only_document_windows_may_use_the_terminal() {
    for ok in ["main", "vellis-1", "vellis-12", "vellis-0", "vellis-9999"] {
        assert!(terminal_allowed(ok), "{ok}");
    }
    let print_label = "print-abc";
    assert!(vellis_lib::print::is_print_window(print_label), "the sample is a print window label");
    for no in [print_label, "print-", "", "vellis-", "vellis-x", "vellis-1x", "vellis-1-2", "settings", "Main", "MAIN", " main", "main ", "vellis_1", "xvellis-1"] {
        assert!(!terminal_allowed(no), "{no:?} must be refused");
    }
}

// ---------------------------------------------------------------------------
// AC-76-12 作業ディレクトリ(契約5・16-4・純関数)
// ---------------------------------------------------------------------------

#[test]
fn ac76_12_cwd_is_the_root_or_under_it() {
    assert_eq!(validate_terminal_cwd("file:///a/notes", "file:///a/notes").unwrap(), PathBuf::from("/a/notes"));
    assert_eq!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/sub").unwrap(), PathBuf::from("/a/notes/sub"));
    assert_eq!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/sub/deeper").unwrap(), PathBuf::from("/a/notes/sub/deeper"));
}

#[test]
fn ac76_12_cwd_outside_dotdot_and_prefix_traps_are_refused() {
    assert!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/../x").is_err(), "..");
    assert!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/sub/../../x").is_err(), "nested ..");
    assert!(validate_terminal_cwd("file:///a/notes", "file:///etc").is_err(), "outside");
    assert!(validate_terminal_cwd("file:///a/notes", "file:///a").is_err(), "the parent of the root");
    assert!(validate_terminal_cwd("file:///a/notes", "file:///a/notes-other").is_err(), "prefix trap");
    assert!(validate_terminal_cwd("file:///a/notes", "file:///a/notes-other/sub").is_err(), "prefix trap, deeper");
    assert!(validate_terminal_cwd("file:///a/notes", "ssh://host/a/notes").is_err(), "not a local folder");
    assert!(validate_terminal_cwd("file:///a/notes", "/a/notes").is_err(), "not a URI");
}

#[test]
fn ac76_12_trailing_slash_and_percent_encoding_are_the_same_folder() {
    assert_eq!(validate_terminal_cwd("file:///a/notes/", "file:///a/notes").unwrap(), PathBuf::from("/a/notes"));
    assert_eq!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/").unwrap(), PathBuf::from("/a/notes"));
    assert_eq!(validate_terminal_cwd("file:///a/my%20notes", "file:///a/my%20notes/sub").unwrap(), PathBuf::from("/a/my notes/sub"));
    assert_eq!(validate_terminal_cwd("file:///a/my%20notes", "file:///a/my%20notes").unwrap(), PathBuf::from("/a/my notes"));
    assert_eq!(
        validate_terminal_cwd("file:///a/%E3%83%A1%E3%83%A2", "file:///a/%E3%83%A1%E3%83%A2/x").unwrap(),
        PathBuf::from("/a/メモ/x"),
        "Japanese folder names"
    );
    assert!(validate_terminal_cwd("file:///a/my%20notes", "file:///a/my%20notes-other").is_err(), "prefix trap after decoding");
    assert!(validate_terminal_cwd("file:///a/notes", "file:///a/notes/%2E%2E/x").is_err(), "encoded ..");
}

// ---------------------------------------------------------------------------
// AC-76-4 起動と入出力(契約3・8・実際の PTY)
// ---------------------------------------------------------------------------

#[test]
fn ac76_4_sh_on_a_pty_echoes_cwd_tty_term_and_utf8_in_order() {
    let dir = temp_dir("vellis-req76-io");
    let cwd = canonical(dir.path());
    let mgr = TerminalManager::new();
    let (id, cap) = spawn_sh(&mgr, "main", &cwd, 80, 24);
    // 日本語は printf の 8 進で書く: 入力のエコーに UTF-8 の列が現れないので、順番の判定が出力だけを見る。
    let script = "printf 'vellis-%s\\n' ok; pwd; tty; echo \"$TERM\"; printf '\\346\\227\\245\\346\\234\\254\\350\\252\\236\\n'; exit\n";
    mgr.write("main", id, script.as_bytes()).expect("write");
    assert_eq!(cap.wait_exit(), 0, "the shell exits cleanly");
    let out = cap.bytes();
    let cwd_s = cwd.to_string_lossy().into_owned();
    let p1 = find(&out, b"vellis-ok").unwrap_or_else(|| panic!("vellis-ok in {:?}", cap.text()));
    let p2 = find_after(&out, cwd_s.as_bytes(), p1).unwrap_or_else(|| panic!("{cwd_s} after vellis-ok in {:?}", cap.text()));
    let p3 = find_after(&out, b"/dev/ttys", p2).unwrap_or_else(|| panic!("/dev/ttys after pwd in {:?}", cap.text()));
    let p4 = find_after(&out, b"xterm-256color", p3).unwrap_or_else(|| panic!("TERM after tty in {:?}", cap.text()));
    let p5 = find_after(&out, "日本語".as_bytes(), p4).unwrap_or_else(|| panic!("UTF-8 after TERM in {:?}", cap.text()));
    assert!(p1 < p2 && p2 < p3 && p3 < p4 && p4 < p5);
    assert_eq!(mgr.len(), 1, "the session stays registered until kill / forget");
    mgr.kill("main", id).expect("kill the finished session");
    assert!(mgr.is_empty());
}

#[test]
fn ac76_4_write_refuses_more_than_one_mebibyte_at_once() {
    let dir = temp_dir("vellis-req76-big");
    let mgr = TerminalManager::new();
    let (id, _cap) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    let too_much = vec![b' '; MAX_WRITE_BYTES + 1];
    assert!(mgr.write("main", id, &too_much).is_err(), "more than MAX_WRITE_BYTES is refused");
    assert!(mgr.write("main", id, &vec![b' '; MAX_WRITE_BYTES]).is_ok(), "exactly MAX_WRITE_BYTES is accepted");
    mgr.kill("main", id).expect("kill");
}

// ---------------------------------------------------------------------------
// AC-76-5 大きさ(契約8・実際の PTY)
// ---------------------------------------------------------------------------

#[test]
fn ac76_5_stty_size_follows_the_spawn_size_and_resize() {
    let dir = temp_dir("vellis-req76-size");
    let mgr = TerminalManager::new();
    let (id, cap) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    mgr.write("main", id, b"stty size\n").expect("write");
    assert!(cap.wait_for("24 80", OUTPUT_TIMEOUT), "80x24 at spawn: {:?}", cap.text());
    mgr.resize("main", id, 100, 40).expect("resize");
    mgr.write("main", id, b"stty size\n").expect("write");
    assert!(cap.wait_for("40 100", OUTPUT_TIMEOUT), "100x40 after resize: {:?}", cap.text());
    mgr.kill("main", id).expect("kill");
}

// ---------------------------------------------------------------------------
// AC-76-6 後始末(契約7・実際の PTY)
// ---------------------------------------------------------------------------

#[test]
fn ac76_6_kill_ends_the_shell_and_its_foreground_process_within_three_seconds() {
    let dir = temp_dir("vellis-req76-kill");
    let mgr = TerminalManager::new();
    let (id, _cap) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    let shell = mgr.shell_pid("main", id).expect("shell pid");
    assert!(shell > 0 && alive(shell));
    mgr.write("main", id, b"sleep 1000\n").expect("write");
    assert!(wait_until(Duration::from_secs(5), || mgr.busy("main", id).unwrap_or(false)), "sleep is in the foreground");
    let sleeps = children_of(shell);
    assert!(!sleeps.is_empty(), "pgrep finds the sleep under the shell");
    let started = Instant::now();
    mgr.kill("main", id).expect("kill");
    assert!(gone_within(shell, Duration::from_secs(3)), "the shell is gone");
    for pid in &sleeps {
        assert!(gone_within(*pid, Duration::from_secs(3) - started.elapsed().min(Duration::from_secs(3))), "sleep {pid} is gone");
    }
    assert!(started.elapsed() < Duration::from_secs(3), "within 3 seconds (SIGHUP → 2 s → SIGKILL)");
    assert!(mgr.is_empty());
    assert!(mgr.busy("main", id).is_err(), "the id is gone");
}

#[test]
fn ac76_6_forget_closes_only_that_windows_sessions() {
    let dir = temp_dir("vellis-req76-forget");
    let mgr = TerminalManager::new();
    let (a, _cap_a) = spawn_sh(&mgr, "vellis-1", dir.path(), 80, 24);
    let (a2, _cap_a2) = spawn_sh(&mgr, "vellis-1", dir.path(), 80, 24);
    let (b, cap_b) = spawn_sh(&mgr, "vellis-2", dir.path(), 80, 24);
    let pid_a = mgr.shell_pid("vellis-1", a).unwrap();
    let pid_a2 = mgr.shell_pid("vellis-1", a2).unwrap();
    let pid_b = mgr.shell_pid("vellis-2", b).unwrap();
    assert_eq!(mgr.len(), 3);
    mgr.forget("vellis-1");
    assert_eq!(mgr.len(), 1);
    assert!(gone_within(pid_a, Duration::from_secs(3)));
    assert!(gone_within(pid_a2, Duration::from_secs(3)));
    assert!(alive(pid_b), "B is untouched");
    mgr.write("vellis-2", b, b"echo still-${TERM_PROGRAM}\n").expect("B still answers");
    assert!(cap_b.wait_for("still-Vellis", OUTPUT_TIMEOUT), "{:?}", cap_b.text());
    mgr.forget("vellis-2");
    assert!(gone_within(pid_b, Duration::from_secs(3)));
    assert!(mgr.is_empty());
    // 無い窓の forget は何もしない
    mgr.forget("vellis-99");
}

#[test]
fn ac76_6_dropping_the_manager_ends_every_session() {
    let dir = temp_dir("vellis-req76-drop");
    let pids: Vec<i32> = {
        let mgr = TerminalManager::new();
        let (a, _ca) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
        let (b, _cb) = spawn_sh(&mgr, "vellis-3", dir.path(), 80, 24);
        mgr.write("main", a, b"sleep 1000\n").expect("write");
        assert!(wait_until(Duration::from_secs(5), || mgr.busy("main", a).unwrap_or(false)));
        let shell_a = mgr.shell_pid("main", a).unwrap();
        let mut pids = vec![shell_a, mgr.shell_pid("vellis-3", b).unwrap()];
        pids.extend(children_of(shell_a));
        pids
    };
    for pid in pids {
        assert!(gone_within(pid, Duration::from_secs(3)), "{pid} ended with the manager");
    }
}

// ---------------------------------------------------------------------------
// AC-76-7 実行中の判定(契約7・実際の PTY)
// ---------------------------------------------------------------------------

#[test]
fn ac76_7_busy_is_true_only_while_something_else_holds_the_foreground() {
    let dir = temp_dir("vellis-req76-busy");
    let mgr = TerminalManager::new();
    let (id, cap) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    assert_eq!(mgr.busy("main", id), Ok(false), "a waiting shell is not busy");
    mgr.write("main", id, b"sleep 2; echo slept-${TERM_PROGRAM}\n").expect("write");
    assert!(wait_until(Duration::from_millis(1500), || mgr.busy("main", id).unwrap_or(false)), "busy while sleep runs");
    assert!(cap.wait_for("slept-Vellis", OUTPUT_TIMEOUT), "{:?}", cap.text());
    assert!(wait_until(Duration::from_secs(5), || !mgr.busy("main", id).unwrap_or(true)), "not busy once sleep ended");
    mgr.kill("main", id).expect("kill");
}

// ---------------------------------------------------------------------------
// AC-76-8 終了コード(契約7・実際の PTY)
// ---------------------------------------------------------------------------

#[test]
fn ac76_8_exit_code_reaches_the_exit_sink() {
    let dir = temp_dir("vellis-req76-exit");
    let mgr = TerminalManager::new();
    let (three, cap3) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    mgr.write("main", three, b"exit 3\n").expect("write");
    assert_eq!(cap3.wait_exit(), 3);
    let (zero, cap0) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    mgr.write("main", zero, b"exit\n").expect("write");
    assert_eq!(cap0.wait_exit(), 0);
    let (seven, cap7) = spawn_sh(&mgr, "main", dir.path(), 80, 24);
    mgr.write("main", seven, b"exit 7\n").expect("write");
    assert_eq!(cap7.wait_exit(), 7);
    assert!(mgr.kill("main", three).is_ok(), "a finished session can still be removed");
    mgr.kill("main", zero).unwrap();
    mgr.kill("main", seven).unwrap();
}

// ---------------------------------------------------------------------------
// AC-76-9 流量制御(契約8・実際の PTY)
// ---------------------------------------------------------------------------

const SEQ_END: u64 = 200_000;

/// 出力の「数字だけの行」の列。
fn digit_lines(bytes: &[u8]) -> Vec<u64> {
    String::from_utf8_lossy(bytes)
        .split(['\r', '\n'])
        .filter(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_digit()))
        .filter_map(|l| l.parse().ok())
        .collect()
}

#[test]
fn ac76_9_every_line_of_seq_arrives_in_order_when_the_frontend_acknowledges() {
    let dir = temp_dir("vellis-req76-flow-ack");
    let mgr = Arc::new(TerminalManager::new());
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    let (exit_tx, exit_rx) = mpsc::channel::<i32>();
    let id = mgr
        .spawn(
            "main",
            sh_spec(dir.path(), 200, 50),
            Box::new(move |bytes| {
                let _ = tx.send(bytes);
            }),
            Box::new(move |code| {
                let _ = exit_tx.send(code);
            }),
        )
        .expect("spawn");
    // 届いたら描いたことにして、そのたびに確認を返す(= フロントの write の完了コールバック)。
    let mut all = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(b) => {
                mgr.ack("main", id, b.len()).expect("ack");
                all.extend_from_slice(&b);
                if find(&all, b"$ ").is_some() {
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => panic!("output ended early"),
        }
    }
    assert!(find(&all, b"$ ").is_some(), "prompt: {:?}", String::from_utf8_lossy(&all));
    mgr.write("main", id, format!("seq 1 {SEQ_END}; exit\n").as_bytes()).expect("write");
    let exit_deadline = Instant::now() + Duration::from_secs(60);
    let mut code = None;
    while Instant::now() < exit_deadline {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(b) => {
                mgr.ack("main", id, b.len()).expect("ack");
                all.extend_from_slice(&b);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if let Ok(c) = exit_rx.try_recv() {
                    code = Some(c);
                    // 終了の後に残っていた出力を拾う
                    while let Ok(b) = rx.recv_timeout(Duration::from_millis(200)) {
                        all.extend_from_slice(&b);
                    }
                    break;
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                code = Some(exit_rx.recv_timeout(EXIT_TIMEOUT).expect("exit code"));
                break;
            }
        }
    }
    assert_eq!(code, Some(0), "seq and exit finished");
    let lines = digit_lines(&all);
    assert_eq!(lines.len() as u64, SEQ_END, "every line arrived (got {} lines)", lines.len());
    assert!(lines.iter().enumerate().all(|(i, n)| *n == i as u64 + 1), "in order, nothing missing");
    mgr.kill("main", id).unwrap();
}

#[test]
fn ac76_9_without_acknowledgements_the_reader_stops_at_the_high_water_and_resumes_on_ack() {
    let dir = temp_dir("vellis-req76-flow-stop");
    let mgr = Arc::new(TerminalManager::new());
    let received = Arc::new(Mutex::new(0usize));
    let counter = received.clone();
    let (tx, rx) = mpsc::channel::<usize>();
    let (exit_tx, _exit_rx) = mpsc::channel::<i32>();
    let id = mgr
        .spawn(
            "main",
            sh_spec(dir.path(), 200, 50),
            Box::new(move |bytes| {
                *counter.lock().unwrap() += bytes.len();
                let _ = tx.send(bytes.len());
            }),
            Box::new(move |code| {
                let _ = exit_tx.send(code);
            }),
        )
        .expect("spawn");
    // プロンプトまでは確認を返す
    let mut prompt_bytes = 0usize;
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline && prompt_bytes == 0 {
        if let Ok(n) = rx.recv_timeout(Duration::from_millis(50)) {
            mgr.ack("main", id, n).unwrap();
            prompt_bytes += n;
        }
    }
    assert!(prompt_bytes > 0, "the prompt arrived");
    let before = *received.lock().unwrap();
    mgr.write("main", id, format!("seq 1 {SEQ_END}\n").as_bytes()).expect("write");
    // 確認を返さずに 3 秒待つ: seq の出力(約 1.5 MB)は高水位で止まる
    std::thread::sleep(Duration::from_secs(3));
    let unacked = *received.lock().unwrap() - before;
    assert!(unacked > FLOW_LOW_WATER, "enough came through to be meaningful: {unacked} bytes");
    assert!(
        unacked <= FLOW_HIGH_WATER + BATCH_MAX_BYTES,
        "the reader stopped at the high water: {unacked} > {}",
        FLOW_HIGH_WATER + BATCH_MAX_BYTES
    );
    // 届いた分を確認すると再開して残りが届く(seq 1 200000 は改行込みで 1.2 MB を超える)
    while let Ok(n) = rx.try_recv() {
        let _ = n;
    }
    mgr.ack("main", id, unacked).expect("ack everything so far");
    let resumed = wait_until(Duration::from_secs(10), || {
        while let Ok(n) = rx.try_recv() {
            mgr.ack("main", id, n).unwrap();
        }
        *received.lock().unwrap() - before > FLOW_HIGH_WATER + BATCH_MAX_BYTES
    });
    assert!(resumed, "output resumes once the frontend acknowledges");
    mgr.kill("main", id).unwrap();
}

// ---------------------------------------------------------------------------
// AC-76-11 持ち主(契約16-2・実際の PTY)
// ---------------------------------------------------------------------------

#[test]
fn ac76_11_a_session_answers_only_to_the_window_that_made_it() {
    let dir = temp_dir("vellis-req76-owner");
    let mgr = TerminalManager::new();
    let (id, cap) = spawn_sh(&mgr, "vellis-1", dir.path(), 80, 24);
    let pid = mgr.shell_pid("vellis-1", id).unwrap();
    assert!(mgr.write("vellis-2", id, b"echo stolen\n").is_err());
    assert!(mgr.resize("vellis-2", id, 100, 40).is_err());
    assert!(mgr.ack("vellis-2", id, 1).is_err());
    assert!(mgr.busy("vellis-2", id).is_err());
    assert!(mgr.shell_pid("vellis-2", id).is_err());
    assert!(mgr.kill("vellis-2", id).is_err());
    assert!(mgr.write("main", id, b"echo stolen\n").is_err(), "main is not the owner either");
    assert!(alive(pid), "the session is untouched");
    assert_eq!(mgr.len(), 1);
    assert!(mgr.write("vellis-1", id, b"echo mine-${TERM_PROGRAM}\n").is_ok());
    assert!(cap.wait_for("mine-Vellis", OUTPUT_TIMEOUT), "{:?}", cap.text());
    assert!(!cap.text().contains("stolen"), "nothing from the other window reached the shell");
    assert!(mgr.resize("vellis-1", id, 100, 40).is_ok());
    assert!(mgr.ack("vellis-1", id, 1).is_ok());
    assert_eq!(mgr.busy("vellis-1", id), Ok(false));
    assert!(mgr.kill("vellis-1", id).is_ok());
    assert!(mgr.kill("vellis-1", id).is_err(), "gone after kill");
    assert!(mgr.write("vellis-1", 9999, b"x").is_err(), "unknown id");
}

// ---------------------------------------------------------------------------
// AC-76-13 command の形(契約3・16・ソース走査)
// ---------------------------------------------------------------------------

const TERMINAL_COMMANDS: [&str; 6] = ["terminal_spawn", "terminal_write", "terminal_resize", "terminal_ack", "terminal_busy", "terminal_kill"];

#[test]
fn ac76_13_commands_take_no_program_arguments_or_environment() {
    let code = commands_terminal_code();
    let cmds = tauri_commands(&code);
    let names: BTreeSet<&str> = cmds.iter().map(|(n, _, _)| n.as_str()).collect();
    assert_eq!(names, TERMINAL_COMMANDS.iter().copied().collect(), "exactly the six terminal commands (no terminal_window_variant)");
    for (name, params, _) in &cmds {
        for forbidden in ["program", "shell", "args", "argv", "command", "env", "cmd", "exe"] {
            assert!(!params.iter().any(|p| p == forbidden), "{name} must not take `{forbidden}`: {params:?}");
        }
    }
    let (_, spawn_params, _) = cmds.iter().find(|(n, _, _)| n == "terminal_spawn").expect("terminal_spawn");
    assert!(spawn_params.contains(&"cols".to_string()) && spawn_params.contains(&"rows".to_string()), "spawn takes the size: {spawn_params:?}");
    assert!(!spawn_params.iter().any(|p| p == "cwd" || p == "root" || p == "dir"), "spawn takes no cwd from the page (the root comes from WindowState): {spawn_params:?}");
}

#[test]
fn ac76_13_spawn_resolves_the_login_shell_in_rust_and_starts_it_with_dash_l() {
    let code = commands_terminal_code();
    let cmds = tauri_commands(&code);
    let (_, _, body) = cmds.iter().find(|(n, _, _)| n == "terminal_spawn").expect("terminal_spawn");
    assert!(body.contains("resolve_login_shell("), "terminal_spawn calls resolve_login_shell");
    assert!(body.contains("\"-l\""), "the shell is a login shell (契約3)");
    assert!(body.contains("validate_terminal_cwd("), "the working directory is checked in Rust (契約16-4)");
    assert!(body.contains("terminal_env("), "the environment is built by terminal_env (契約4)");
    assert!(body.contains("Folder not found: ") && body.contains(". Started in "), "the missing-folder notice (契約5)");
}

#[test]
fn ac76_13_every_command_checks_the_calling_window_before_touching_the_manager() {
    let code = commands_terminal_code();
    assert!(code.contains("fn caller("), "a shared `caller(&window)` gate");
    let caller_start = code.find("fn caller(").unwrap();
    let caller_brace = caller_start + code[caller_start..].find('{').unwrap();
    let caller_body = &code[caller_brace..matching_close(&code, caller_brace)];
    assert!(caller_body.contains("terminal_allowed("), "caller() applies terminal_allowed (契約16-1)");
    for (name, _, body) in tauri_commands(&code) {
        let gate = body.find("caller(").or_else(|| body.find("terminal_allowed(")).unwrap_or_else(|| panic!("{name} checks the window"));
        let manager = body.find("terminals.").unwrap_or_else(|| panic!("{name} uses the manager"));
        assert!(gate < manager, "{name}: the window check comes before the manager");
        assert!(body[gate..manager].contains('?'), "{name}: the check's error is returned (`?`)");
    }
}

#[test]
fn ac76_13_the_spike_only_pieces_are_not_in_production() {
    for (file, code) in [("commands/terminal.rs", commands_terminal_code()), ("lib.rs", lib_rs_code()), ("terminal/mod.rs", terminal_mod_code())] {
        for spike in ["terminal_window_variant", "TerminalWindows", "TerminalVariant", "xterm-beta", "open_terminal_window"] {
            assert!(!code.contains(spike), "{file} must not contain the spike's `{spike}`");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-76-14 登録(契約19・ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn ac76_14_the_six_commands_are_registered_once_in_both_handler_lists_after_print_pdf() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in TERMINAL_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once");
        }
        let print_pdf = list.iter().position(|n| n == "print_pdf").expect("print_pdf");
        assert_eq!(&list[print_pdf + 1..print_pdf + 7], &TERMINAL_COMMANDS.map(String::from), "{which}: the six follow print_pdf in this order");
        assert!(!list.iter().any(|n| n == "terminal_window_variant"), "{which}: no spike command");
    }
    // 要件76 と要件92 のマージで改めた(2026-12-01): 要件92 第2段が new_tab / set_tab_title を撤去し retain_documents を足したので 52/51 → 51/50。
    // 要件76 段階1 の追補 #908 で改めた(2026-12-03): ターミナルへのファイルのドロップの command `terminal_dropped_paths` が
    // terminal_kill の直後に 1 つ増えて 52/51(acceptance_req76d.rs)。
    // 要件93 段階1 で改めた(2026-12-03 由谷承認・docs/requirements/req-93.md「要件側更新の承認(案)」2): Web のタブの command 13 個
    // (web_tab_*。一覧は acceptance_req93b.rs の WEB_TAB_COMMANDS)が terminal_kill の後に増えて 51/50 → 64/63。
    // main の取り込み(2026-12-04): 要件76 追補 #908 の `terminal_dropped_paths`(terminal_kill の直後)と要件93 段階1 の web_tab_* 13 個(その後ろ)の両方を足して 65 / 64。
    // 要件95 段階1 で改めた(2026-12-05 由谷承認・docs/requirements/req-95.md「要件側更新の承認」3): tmux の command 5 個(web_tab_local_file の直後)で 70 / 69。
    // reviewer P2(2026-12-05・承認 3 の範囲): `tmux_reveal` を足して 6 個 → 71 / 70。
    // 要件95 契約14(#934・2026-12-06): `tmux_rename_session` を足して 7 個 → 72 / 71。
    // 要件96 段階1(2026-12-06 要件側更新の承認 2): branches_* の 5 command を tmux_rename_session の直後に足して 77 / 76(中身の固定は acceptance_req96.rs)。
    // 要件94 で更新(2026-12-04 由谷承認): Agents の窓の command 7 つが増えて 58/57。
    // 要件94 段階2 で更新(2026-12-07 由谷承認): リモートのマシンの command 2 つが増えて 60/59。
    // main の取り込み(2026-12-07・由谷「最新のmainを取り込んでください」「末尾に並べる」): 要件94 の agents の 9 command(段階1 の 7 + 段階2 の 2)を branches_startup の直後に並べて 77 / 76 + 9 → 86 / 85。
    // 要件76 ステージ2 の main への取り込み(2026-12-10・由谷 OK のあと。main に合わせる): tmux_pane_path を要件94 の 9 command の後(一覧の末尾。webdriver 版は __test_list_windows の前)に足して 87 / 86。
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
    assert_eq!(lists[0].len(), 115, "webdriver list: 45 (要件92) + 6 (要件76) + 13 (要件93 段階1) + terminal_dropped_paths (#908) + 7 (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list: 44 (要件92) + 6 (要件76) + 13 (要件93 段階1) + terminal_dropped_paths (#908) + 7 (要件95) + 9 agents commands (要件94) + tmux_pane_path (要件76 ステージ2) + 5 agent panel commands (要件102) + 3 agent root commands (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
}

#[test]
fn ac76_14_modules_are_declared() {
    let lib = lib_rs_code();
    assert!(lib.contains("pub mod terminal;"), "lib.rs declares `pub mod terminal;`");
    let commands_mod = strip_line_comments(&read_source_or_empty("src/commands/mod.rs"));
    assert!(commands_mod.contains("pub mod terminal;"), "commands/mod.rs declares `pub mod terminal;`");
    assert!(terminal_mod_code().contains("pub mod session;"), "terminal/mod.rs declares `pub mod session;`");
}

// ---------------------------------------------------------------------------
// 契約7 の後始末の配線(lib.rs・ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn contract7_lib_rs_manages_the_sessions_and_closes_them_on_destroy_reload_and_exit() {
    let lib = lib_rs_code();
    assert!(lib.contains(".manage(terminal::session::TerminalManager::new())") || lib.contains(".manage(TerminalManager::new())"), "the manager is managed state");
    // reload: on_page_load の Started でその窓のセッションを閉じる
    let page_load = lib.find("on_page_load(").expect("on_page_load hook (reload = 契約7)");
    let page_load_body = &lib[page_load..matching_close(&lib, page_load + "on_page_load".len())];
    assert!(page_load_body.contains("PageLoadEvent::Started"), "on Started");
    assert!(page_load_body.contains(".forget("), "forget(label) on reload");
    // destroyed: WindowEvent::Destroyed のブロックで forget
    let destroyed = lib.find("WindowEvent::Destroyed").expect("WindowEvent::Destroyed arm");
    let after = &lib[destroyed + "WindowEvent::Destroyed".len()..];
    let arm = &after[..after.find("WindowEvent::").unwrap_or(after.len())];
    assert!(arm.contains("TerminalManager") && arm.contains(".forget("), "the destroyed window's sessions are forgotten");
    // exit: RunEvent::Exit で close_all(true)
    let exit = lib.find("RunEvent::Exit").expect("RunEvent::Exit arm");
    assert!(lib[exit..].contains("close_all(true)"), "every session is closed on app exit");
    let close_all = lib[exit..].find("close_all(true)").unwrap();
    assert!(lib[exit..exit + close_all].contains("TerminalManager"), "the close_all is the terminal manager's");
}

// ---------------------------------------------------------------------------
// 契約16-6 ログに中身を残さない・契約16-7 OSC 52(ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn contract16_6_no_tracing_call_logs_the_terminal_bytes() {
    for (file, code) in [("commands/terminal.rs", commands_terminal_code()), ("terminal/session.rs", terminal_session_code()), ("terminal/mod.rs", terminal_mod_code())] {
        assert!(!code.is_empty(), "{file} exists");
        for (i, line) in code.lines().enumerate() {
            if !line.contains("tracing::") {
                continue;
            }
            // 書く・読んだバイト列そのものを書式に渡さない(長さは可)
            for leak in ["from_utf8", "data)", "&data", ", data", "bytes)", "&bytes", "String::from", "{:?}", "pending"] {
                assert!(!line.contains(leak), "{file}:{}: a tracing call mentions `{leak}`: {line}", i + 1);
            }
        }
        assert!(!code.contains("println!") && !code.contains("eprintln!") && !code.contains("dbg!"), "{file}: no stray prints");
    }
}

// ---------------------------------------------------------------------------
// AC-76-16 不変(契約16-5・16-8・ソース走査)
// ---------------------------------------------------------------------------

#[test]
fn ac76_16_capabilities_are_unchanged_and_grant_nothing_remote() {
    let json: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/default.json")).expect("capabilities/default.json");
    assert_eq!(json["identifier"], "default");
    assert_eq!(json["windows"], serde_json::json!(["main", "vellis-*"]));
    let perms: Vec<String> = json["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .map(|p| p.as_str().map(String::from).unwrap_or_else(|| p["identifier"].as_str().expect("identifier").to_string()))
        .collect();
    assert_eq!(
        perms,
        [
            "core:default",
            "opener:allow-open-url",
            "opener:allow-reveal-item-in-dir",
            "opener:allow-open-path",
            "dialog:default",
            "window-state:default",
            "core:window:allow-destroy",
            // 要件76 と要件92 のマージで改めた(2026-12-01): 要件92 追補a(2026-12-01 由谷承認・契約11 の例外)が帯のドラッグのために足した 1 行。
            "core:window:allow-start-dragging",
        ]
    );
    assert!(json.get("remote").is_none(), "no `remote` (契約16-5)");
    for entry in std::fs::read_dir(manifest_dir().join("capabilities")).expect("capabilities dir") {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "json") {
            let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            assert!(v.get("remote").is_none(), "{} has no `remote`", path.display());
        }
    }
}

#[test]
fn ac76_16_csp_entitlements_and_sandbox_attribute_are_unchanged() {
    let conf: serde_json::Value = serde_json::from_str(&read_source_or_empty("tauri.conf.json")).expect("tauri.conf.json");
    assert_eq!(
        conf["app"]["security"]["csp"].as_str().expect("csp"),
        "default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'"
    );
    let plist = read_source_or_empty("Entitlements.plist");
    let keys: Vec<&str> = plist.split("<key>").skip(1).filter_map(|s| s.split("</key>").next()).collect();
    assert_eq!(keys, ["com.apple.security.cs.disable-library-validation"], "the only entitlement");
    let html_viewer = std::fs::read_to_string(repo_root().join("src/lib/html-viewer.ts")).expect("src/lib/html-viewer.ts");
    assert!(html_viewer.contains("export const SANDBOX_ATTRIBUTE: string = '';"), "SANDBOX_ATTRIBUTE stays ''");
}

// ---------------------------------------------------------------------------
// AC-76-17 依存(契約17・ソース走査)
// ---------------------------------------------------------------------------

/// 段階1a の前(main 08f10f6・2026-12-01)の `[dependencies]` の 31 名。
const DEPENDENCIES_BEFORE_REQ76: [&str; 31] = [
    "async-trait",
    "bytes",
    "chrono",
    "clap",
    "dirs",
    "hidapi",
    "http",
    "libc",
    "mime_guess",
    "notify",
    "percent-encoding",
    "regex",
    "reqwest",
    "russh",
    "russh-sftp",
    "serde",
    "serde_json",
    "sha2",
    "similar",
    "strsim",
    "tauri",
    "tauri-plugin-dialog",
    "tauri-plugin-opener",
    "tauri-plugin-webdriver",
    "tauri-plugin-window-state",
    "thiserror",
    "tokio",
    "toml",
    "tracing",
    "tracing-subscriber",
    "ulid",
];

/// 要件93 で改めた(2026-12-04 由谷承認): キーチェーンの crate `security-framework` 3.x(契約13 の 1・起案時判断 (n))。テスト名は当時のまま残す。
#[test]
fn ac76_17_cargo_dependencies_gain_exactly_portable_pty_0_9() {
    let mut expected = set(&DEPENDENCIES_BEFORE_REQ76);
    expected.insert("portable-pty".to_string());
    expected.insert("security-framework".to_string());
    assert_eq!(cargo_section_keys("[dependencies]"), expected);
    let body = cargo_section_body("[dependencies]");
    let line = body.lines().find(|l| l.trim_start().starts_with("portable-pty")).expect("portable-pty line");
    assert!(line.contains("\"0.9"), "portable-pty 0.9: {line}");
}

#[test]
fn ac76_17_other_cargo_sections_are_unchanged() {
    assert_eq!(cargo_section_keys("[build-dependencies]"), set(&["tauri-build", "chrono"]));
    assert_eq!(
        cargo_section_keys("[target.'cfg(target_os = \"macos\")'.dependencies]"),
        set(&["objc2", "objc2-app-kit", "objc2-foundation"])
    );
    assert_eq!(cargo_section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    assert_eq!(cargo_section_keys("[features]"), set(&["default", "provider-ssh", "webdriver", "dev-features"]));
}

#[test]
fn ac76_17_cargo_lock_gains_exactly_the_six_packages_of_portable_pty() {
    let lock = read_source_or_empty("Cargo.lock");
    let names: BTreeSet<&str> = lock.lines().filter_map(|l| l.strip_prefix("name = ")).map(|n| n.trim_matches('"')).collect();
    for new in ["portable-pty", "filedescriptor", "serial2", "shell-words", "downcast-rs", "shared_library"] {
        assert!(names.contains(new), "{new} is in Cargo.lock (周回0 で記帳)");
    }
    assert_eq!(names.len(), 609 + 6, "609 names before 要件76 + the six of portable-pty");
    let pty_version = lock
        .split("[[package]]")
        .find(|p| p.contains("name = \"portable-pty\""))
        .and_then(|p| p.lines().find_map(|l| l.strip_prefix("version = ")))
        .map(|v| v.trim_matches('"').to_string())
        .expect("portable-pty version");
    assert!(pty_version.starts_with("0.9."), "portable-pty {pty_version}");
    for forbidden in ["tauri-plugin-pty", "alacritty_terminal"] {
        assert!(!names.contains(forbidden), "{forbidden} is not pulled in (契約17)");
    }
}
