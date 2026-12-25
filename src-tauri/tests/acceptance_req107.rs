//! 要件107 の受け入れテスト(docs/requirements/req-107.md)— ターミナルのタブで ssh しているとき、つないでいるホストの名前を
//! タブの名前と窓のタイトルに出す。この file は Rust 側(AC-107-1・2・4 の Rust の半分・6)。ページ側は
//! `src/lib/layout/ssh-title.req107.acceptance.test.ts`・`tab-label.req107.acceptance.test.ts`・
//! `ssh-title.page-wiring.req107.acceptance.test.ts`。AC-107-7(実機のゲート)は周回2 で別に書く。
//!
//! ## 作りの形(テストが求める名前と形。オーケストレーターの確定 2026-12-12・test-writer が足したところは「判断の記録」)
//!
//! ```text
//! src-tauri/src/terminal/ssh_host.rs(新しいファイル。terminal/mod.rs に `pub mod ssh_host;`)
//!   #[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
//!   pub struct SshHost { pub host: String, pub user: Option<String> }      // JSON は {"host": "...", "user": "..." | null}
//!   pub const SSH_HOST_MAX_CHARS: usize = 64;
//!   pub fn ssh_destination(argv: &[String]) -> Option<SshHost>            // argv[0] を含む(見ない)。生のまま
//!   pub fn clean_host_label(text: &str) -> String                          // 制御文字を捨て、64 文字を超えたら 64 文字 + `…`
//!   pub fn ssh_host_from_process(name: &str, argv: &[String]) -> Option<SshHost>   // ssh のときだけ。整えて返す
//!   pub fn window_title_with_ssh(base: &str, host: Option<&SshHost>) -> String     // `<base> — ssh: <host>`
//! src-tauri/src/terminal/session.rs
//!   impl TerminalManager { pub fn ssh_hosts_of(&self, owner: &str) -> HashMap<u32, SshHost> }
//!     // その窓(owner)のセッションのうち、端末の前面のプロセスグループの leader(pid == pgid)が ssh で、
//!     // この Mac の利用者自身のプロセス(uid == getuid)のものだけ: セッションの番号 → ホスト
//! src-tauri/src/commands/terminal_ssh.rs(新しいファイル。commands/mod.rs に `pub mod terminal_ssh;`)
//!   #[tauri::command] terminal_ssh_status(focused: Option<u32>, window: Window, <State だけ>) -> Result<HashMap<u32, SshHost>, String>
//!     // 先に terminal_allowed で窓を確かめる。窓のタイトルは window_title_with_ssh(derive_window_title(その窓の root),
//!     // focused のホスト) にする(set_title)
//! src-tauri/src/lib.rs
//!   両方の generate_handler! に `commands::terminal_ssh::terminal_ssh_status` を 1 回ずつ、retain_documents の直後
//!   (webdriver 版の最後は __test_list_windows・既定の版の最後は agent_root_pending のまま)。97 / 96
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-12)
//! - **登録の位置は retain_documents の直後**(ブリーフの「agent_root_pending の直後」から変えた)。既定の一覧の最後が
//!   agent_root_pending であることを acceptance_req103b.rs の `ac103_6_…`(`lists[1].last() == agent_root_pending`)が固定しており、
//!   その直後に置くとこの「並び」の assert の書き換えが要る(R1 は「並びや名前の assert は変えない」)。print_pdf から一覧の
//!   最後までは、各要件のテストが「直後」の連なりを固定しているので空きが無い。retain_documents の後ろ(search_in_folder の前)は
//!   どのテストも隣を固定していない。窓まわりの command(new_window・retain_documents)のそば
//! - ssh_destination は **生のまま** 返す(整えるのは ssh_host_from_process)。`ssh://[::1]:2222` のホストは角括弧ごと `[::1]`
//!   (契約1 の 3「打ったとおり」・既存の `ssh_uri_parts` と同じく角括弧を残す)。`-l user` の値は利用者にしない(契約4 の 1)
//! - 利用者が空(`@mini`・整えて空)のときは利用者なし(None)。説明が `ssh: @mini` にならないように
//! - 前面のプロセスを本当に確かめる統合テストは、テストが一時フォルダに置く `ssh` という名の **シンボリックリンク**(先は
//!   `/bin/bash`)で動かす。`/bin/bash` の複製は macOS が SIGKILL するため。argv は `<tmp>/ssh -o posix -c 'sleep 30; :' alice@mini`
//!   (bash には `-o posix` と `-c` の旗、ssh の読み方では `-o` と `-c` が値を取るので接続先は `alice@mini`)。ネットワークには出ない
//! - 依存(Cargo.toml・Cargo.lock・package.json)・capability・CSP の不変は `acceptance_req102.rs` の `ac102_15_*`(値の固定)と
//!   `src/lib/go-to-path.acceptance.test.ts`(CSP の値の固定)が守る。ここでは窓のタイトルを変える capability が無いことだけ見る

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agents::table::{sanitize_untrusted_text, shorten_msg};
use vellis_lib::commands::gate::{app_command_allowed, AGENTS_WINDOW_COMMANDS};
use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::ssh_host::title_after_root_change;
use vellis_lib::terminal::ssh_host::{
    clean_host_label, ssh_destination, ssh_host_from_process, window_title_with_ssh, SshHost, SSH_HOST_MAX_CHARS,
};
use vellis_lib::terminal::{terminal_env, TerminalEnvContext, FALLBACK_LANG};
use vellis_lib::window::title::derive_window_title;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn argv(words: &[&str]) -> Vec<String> {
    words.iter().map(|w| w.to_string()).collect()
}

fn host(name: &str, user: Option<&str>) -> SshHost {
    SshHost { host: name.to_string(), user: user.map(str::to_string) }
}

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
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

/// `fn name(` の引数の中身(かっこの内側)。
fn fn_params(code: &str, name: &str) -> Option<String> {
    let needle = format!("fn {name}(");
    let at = code.find(&needle)?;
    let open = at + needle.len() - 1;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

/// `fn name(…) -> T {` の `-> T`(かっこの閉じから本体の `{` まで)。
fn fn_return(code: &str, name: &str) -> Option<String> {
    let needle = format!("fn {name}(");
    let at = code.find(&needle)?;
    let close = matching_close(code, at + needle.len() - 1);
    let brace = code[close..].find('{')? + close;
    Some(code[close + 1..brace].to_string())
}

/// `fn name(…) … {` の本体(波かっこの内側)。
fn fn_body(code: &str, name: &str) -> Option<String> {
    let needle = format!("fn {name}(");
    let at = code.find(&needle)?;
    let close_params = matching_close(code, at + needle.len() - 1);
    let brace = code[close_params..].find('{')? + close_params;
    let close = matching_close(code, brace);
    Some(code[brace + 1..close].to_string())
}

/// 引数の並び(トップレベルの `,` で分けた `name: Type`。型は空白を詰める)。
fn split_params(params: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();
    for c in params.chars() {
        match c {
            '<' | '(' | '[' => depth += 1,
            '>' | ')' | ']' => depth -= 1,
            _ => {}
        }
        if c == ',' && depth == 0 {
            out.push(std::mem::take(&mut current));
        } else {
            current.push(c);
        }
    }
    out.push(current);
    out.into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (name, ty) = p.split_once(':').unwrap_or((&p, ""));
            (name.trim().trim_start_matches("mut ").trim().to_string(), squash(ty))
        })
        .collect()
}

/// `generate_handler![…]` の一覧(名前だけ・`path::name` は name)。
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

/// `src-tauri/src/**/*.rs`(相対パス・ソート済み・コメントを落としたもの)。
fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .unwrap_or_else(|e| panic!("cannot read {}: {}", dir.display(), e))
            .map(|e| e.expect("dir entry").path())
            .collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let rel = path.strip_prefix(base).expect("under src").to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).expect("read source"))));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

const COMMAND: &str = "terminal_ssh_status";
const COMMAND_FILE: &str = "src/commands/terminal_ssh.rs";
const SSH_HOST_FILE: &str = "src/terminal/ssh_host.rs";
/// 登録の位置(判断の記録: retain_documents の直後)。
const REGISTERED_AFTER: &str = "retain_documents";

// ---------------------------------------------------------------------------
// AC-107-1 ssh の接続先(契約1 の 2・3・6。純関数)
// ---------------------------------------------------------------------------

/// 1. 受け入れ基準に書いた例。`ssh -V` のように接続先の無いものは None。
#[test]
fn ac107_1_the_examples_of_the_requirement() {
    let cases: &[(&[&str], Option<SshHost>)] = &[
        (&["ssh", "mini"], Some(host("mini", None))),
        (&["ssh", "user@mini"], Some(host("mini", Some("user")))),
        (&["ssh", "-p", "2222", "-i", "key", "mini"], Some(host("mini", None))),
        (&["ssh", "-o", "Foo=bar", "-J", "jump", "mini", "ls"], Some(host("mini", None))),
        (&["ssh", "ssh://user@mini:2222"], Some(host("mini", Some("user")))),
        (&["ssh", "--", "mini"], Some(host("mini", None))),
        (&["ssh", "-V"], None),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_destination(&argv(words)), *want, "ssh_destination({words:?})");
    }
}

/// 2. 値を取るオプション(`-B -b -c -D -E -e -F -I -i -J -L -l -m -O -o -P -p -Q -R -S -W -w`)は値ごと飛ばす。値が別の語でも
///    くっついていても(`-p2222`)。値の語は接続先にしない。値が無ければ接続先も無い。
#[test]
fn ac107_1_the_value_of_an_option_is_never_the_destination() {
    const WITH_VALUE: [&str; 22] =
        ["B", "b", "c", "D", "E", "e", "F", "I", "i", "J", "L", "l", "m", "O", "o", "P", "p", "Q", "R", "S", "W", "w"];
    for opt in WITH_VALUE {
        let flag = format!("-{opt}");
        assert_eq!(
            ssh_destination(&argv(&["ssh", &flag, "value-host", "target"])),
            Some(host("target", None)),
            "`ssh {flag} value-host target`: the value of {flag} is skipped"
        );
        let glued = format!("-{opt}value-host");
        assert_eq!(
            ssh_destination(&argv(&["ssh", &glued, "target"])),
            Some(host("target", None)),
            "`ssh {glued} target`: a value glued to {flag} is skipped with it"
        );
        assert_eq!(ssh_destination(&argv(&["ssh", &flag, "target"])), None, "`ssh {flag} target`: `target` is the value of {flag}");
        assert_eq!(ssh_destination(&argv(&["ssh", &flag])), None, "`ssh {flag}`: no value and no destination");
    }
    // ホストに見える値をいくつも並べても、接続先は値でない最初の語。
    let cases: &[(&[&str], &str)] = &[
        (&["ssh", "-i", "mini", "other"], "other"),
        (&["ssh", "-J", "jump", "-F", "cfg", "target"], "target"),
        (&["ssh", "-L", "8080:localhost:80", "-R", "9090:localhost:90", "target"], "target"),
        (&["ssh", "-W", "inner:22", "jump"], "jump"),
        (&["ssh", "-o", "User=bob", "-o", "Port=2222", "target"], "target"),
        (&["ssh", "-b", "10.0.0.1", "-D", "1080", "-E", "log.txt", "-S", "ctl", "target"], "target"),
        (&["ssh", "-p2222", "mini"], "mini"),
        (&["ssh", "-oProxyJump=jump", "mini"], "mini"),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_destination(&argv(words)), Some(host(want, None)), "ssh_destination({words:?})");
    }
}

/// 3. 値を取らない旗は飛ばす。getopt と同じく、旗はまとめて書ける(`-4A`・`-vvv`)。まとめた最後が値を取るオプションなら、
///    残りの文字(無ければ次の語)が値(`-vp 2222`・`-vp2222`)。
#[test]
fn ac107_1_flags_are_skipped_and_may_be_grouped() {
    const FLAGS: [&str; 24] =
        ["1", "2", "4", "6", "A", "a", "C", "f", "G", "g", "K", "k", "M", "N", "n", "q", "s", "T", "t", "v", "X", "x", "Y", "y"];
    for flag in FLAGS {
        let word = format!("-{flag}");
        assert_eq!(ssh_destination(&argv(&["ssh", &word, "mini"])), Some(host("mini", None)), "`ssh {word} mini`");
    }
    let cases: &[(&[&str], Option<SshHost>)] = &[
        (&["ssh", "-4", "-A", "mini"], Some(host("mini", None))),
        (&["ssh", "-4A", "mini"], Some(host("mini", None))),
        (&["ssh", "-vvv", "mini"], Some(host("mini", None))),
        (&["ssh", "-tt", "-X", "alice@mini"], Some(host("mini", Some("alice")))),
        (&["ssh", "-vp", "2222", "mini"], Some(host("mini", None))),
        (&["ssh", "-vp2222", "mini"], Some(host("mini", None))),
        (&["ssh", "-4Ap", "22", "mini"], Some(host("mini", None))),
        (&["ssh", "-qi", "key", "mini"], Some(host("mini", None))),
        (&["ssh", "-Nf", "-L", "8080:localhost:80", "mini"], Some(host("mini", None))),
        (&["ssh", "-vvv", "-o", "User=bob", "mini"], Some(host("mini", None))),
        (&["ssh", "-vp"], None),
        (&["ssh", "-vp", "mini"], None),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_destination(&argv(words)), *want, "ssh_destination({words:?})");
    }
}

/// 4. `-l user` は利用者として使わない(契約4 の 1=オプションは表示しない)。利用者は接続先の `user@` だけから取る。
#[test]
fn ac107_1_the_user_comes_from_the_destination_only() {
    let cases: &[(&[&str], Option<SshHost>)] = &[
        (&["ssh", "-l", "alice", "mini"], Some(host("mini", None))),
        (&["ssh", "-lalice", "mini"], Some(host("mini", None))),
        (&["ssh", "-vl", "alice", "mini"], Some(host("mini", None))),
        (&["ssh", "-l", "alice", "bob@mini"], Some(host("mini", Some("bob")))),
        (&["ssh", "-o", "User=carol", "mini"], Some(host("mini", None))),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_destination(&argv(words)), *want, "ssh_destination({words:?})");
    }
}

/// 5. `user@host` は最後の `@` で分ける。`ssh://[user@]host[:port]` はポートを捨て、IPv6 の角括弧の中の `:` はポートと読まない
///    (ホストは角括弧ごと=打ったとおり)。
#[test]
fn ac107_1_user_and_host_are_split() {
    let cases: &[(&str, SshHost)] = &[
        ("alice@mini", host("mini", Some("alice"))),
        ("alice@mini.example.com", host("mini.example.com", Some("alice"))),
        ("a@b@mini", host("mini", Some("a@b"))),
        ("192.168.1.20", host("192.168.1.20", None)),
        ("ssh://mini", host("mini", None)),
        ("ssh://mini:2222", host("mini", None)),
        ("ssh://alice@mini", host("mini", Some("alice"))),
        ("ssh://alice@mini:2222", host("mini", Some("alice"))),
        ("ssh://[::1]:2222", host("[::1]", None)),
        ("ssh://[::1]", host("[::1]", None)),
        ("ssh://alice@[fe80::1]", host("[fe80::1]", Some("alice"))),
        ("ssh://alice@[fe80::1]:22", host("[fe80::1]", Some("alice"))),
    ];
    for (dest, want) in cases {
        assert_eq!(ssh_destination(&argv(&["ssh", dest])), Some(want.clone()), "ssh {dest}");
    }
}

/// 6. `--` の後ろはオプションとみなさない。接続先の後ろ(コマンド)は読まない。argv[0] は見ない(`-l` という名でも値を取らない)。
#[test]
fn ac107_1_double_dash_the_command_and_argv0() {
    let cases: &[(&[&str], Option<SshHost>)] = &[
        (&["ssh", "--", "mini"], Some(host("mini", None))),
        (&["ssh", "-p", "22", "--", "alice@mini", "ls", "-l"], Some(host("mini", Some("alice")))),
        (&["ssh", "--"], None),
        (&["ssh", "mini", "-p", "2222", "-l", "root"], Some(host("mini", None))),
        (&["ssh", "mini", "other@host"], Some(host("mini", None))),
        (&["-l", "mini"], Some(host("mini", None))),
        (&["/usr/bin/ssh", "-p", "2222", "mini"], Some(host("mini", None))),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_destination(&argv(words)), *want, "ssh_destination({words:?})");
    }
}

/// 7. 接続先が無ければ None(「ssh でない」と同じ扱い=契約1 の 2)。
#[test]
fn ac107_1_no_destination_is_none() {
    for words in [&["ssh"][..], &["ssh", "-V"], &["ssh", "-p", "2222"], &["ssh", "-i"], &["ssh", "-Q", "cipher"], &[]] {
        assert_eq!(ssh_destination(&argv(words)), None, "ssh_destination({words:?})");
    }
}

/// 8. ssh_destination は整えない(生のまま)。整えるのは ssh_host_from_process(ブリーフの形)。
#[test]
fn ac107_1_ssh_destination_returns_the_words_as_they_are() {
    assert_eq!(ssh_destination(&argv(&["ssh", "al\u{7}ice@mi\u{7}ni"])), Some(host("mi\u{7}ni", Some("al\u{7}ice"))));
    let long = "h".repeat(100);
    assert_eq!(ssh_destination(&argv(&["ssh", &long])), Some(host(&long, None)));
}

/// 9. ssh のプロセスだけを見る: `p_comm` が `ssh`、または argv[0] の最後のパスの部分が `ssh`。`sshd`・`ssh-agent`・`autossh`・
///    `mosh` など(契約1 の 6)・シェルの中の文字の `ssh` は対象外。
#[test]
fn ac107_1_only_an_ssh_process_has_a_host() {
    let yes: &[(&str, &[&str], SshHost)] = &[
        ("ssh", &["ssh", "mini"], host("mini", None)),
        ("ssh", &["/usr/bin/ssh", "-p", "2222", "alice@work"], host("work", Some("alice"))),
        ("bash", &["/tmp/fixture/ssh", "-o", "posix", "-c", "sleep 30; :", "alice@mini"], host("mini", Some("alice"))),
        ("ssh", &["ssh", "-tt", "ssh://bob@mini:2222"], host("mini", Some("bob"))),
    ];
    for (name, words, want) in yes {
        assert_eq!(ssh_host_from_process(name, &argv(words)), Some(want.clone()), "{name} {words:?}");
    }
    let no: &[(&str, &[&str])] = &[
        ("sshd", &["sshd: alice [priv]"]),
        ("sshd", &["/usr/sbin/sshd", "-i"]),
        ("ssh-agent", &["/usr/bin/ssh-agent", "-l"]),
        ("autossh", &["autossh", "-M", "0", "mini"]),
        ("mosh-client", &["mosh-client", "mini"]),
        ("mosh", &["mosh", "mini"]),
        ("bash", &["bash", "-c", "ssh mini"]),
        ("sh", &["/bin/sh", "/tmp/ssh", "mini"]),
        ("zsh", &["-zsh"]),
        ("sleep", &["sleep", "30"]),
        ("ssh", &["ssh", "-V"]),
        ("ssh", &[]),
    ];
    for (name, words) in no {
        assert_eq!(ssh_host_from_process(name, &argv(words)), None, "{name} {words:?}");
    }
}

/// 10. SshHost の JSON は `{"host": "...", "user": "..." | null}`(ページの `SshHost` と同じ形)。
#[test]
fn ac107_1_ssh_host_serializes_as_host_and_user() {
    assert_eq!(serde_json::to_value(host("mini", Some("alice"))).unwrap(), serde_json::json!({"host": "mini", "user": "alice"}));
    assert_eq!(serde_json::to_value(host("mini", None)).unwrap(), serde_json::json!({"host": "mini", "user": null}));
}

// ---------------------------------------------------------------------------
// AC-107-1 前面のプロセス(契約1 の 1・契約4 の 1。PTY の上で本当に動かす)
// ---------------------------------------------------------------------------

const PROMPT_TIMEOUT: Duration = Duration::from_secs(10);
const WAIT: Duration = Duration::from_secs(8);

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    _exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }
}

fn wait_until(timeout: Duration, mut f: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    f()
}

fn sh_env(cwd: &Path) -> Vec<(String, String)> {
    let cwd = cwd.to_string_lossy().into_owned();
    let base = std::env::vars().filter(|(k, _)| k != "PS1").chain(std::iter::once(("PS1".to_string(), "$ ".to_string())));
    terminal_env(base, &TerminalEnvContext { cwd: &cwd, app_version: "test" }, || FALLBACK_LANG.to_string())
}

fn spawn(mgr: &TerminalManager, owner: &str, program: &Path, args: &[&str], cwd: &Path) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    let id = mgr
        .spawn(
            owner,
            SpawnSpec {
                program: program.to_path_buf(),
                args: argv(args),
                cwd: cwd.to_path_buf(),
                env: sh_env(cwd),
                cols: 80,
                rows: 24,
            },
            Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn on a PTY");
    (id, Capture { out, _exit: rx })
}

fn spawn_sh(mgr: &TerminalManager, owner: &str, cwd: &Path) -> (u32, Capture) {
    let (id, cap) = spawn(mgr, owner, Path::new("/bin/sh"), &[], cwd);
    assert!(wait_until(PROMPT_TIMEOUT, || cap.text().contains("$ ")), "the prompt appears: {:?}", cap.text());
    (id, cap)
}

/// 一時フォルダに `ssh` という名のシンボリックリンク(先は /bin/bash)を置く。ネットワークにはつながない。
fn fake_ssh(dir: &Path) -> PathBuf {
    let link = dir.join("ssh");
    std::os::unix::fs::symlink("/bin/bash", &link).expect("symlink ssh -> /bin/bash");
    link
}

fn temp_dir(prefix: &str) -> tempfile::TempDir {
    tempfile::Builder::new().prefix(prefix).tempdir().expect("tempdir")
}

/// 11. ターミナルの前面で ssh が動いている間だけ、そのセッションのホストが取れる(その窓のセッションだけ)。終われば無くなる。
#[test]
fn ac107_1_the_foreground_ssh_of_a_terminal_is_found_and_forgotten_when_it_ends() {
    let dir = temp_dir("vellis-req107-fg");
    let ssh = fake_ssh(dir.path());
    let mgr = TerminalManager::new();
    let (id, cap) = spawn_sh(&mgr, "main", dir.path());
    let (other, _other_cap) = spawn_sh(&mgr, "main", dir.path());
    assert!(mgr.ssh_hosts_of("main").is_empty(), "a waiting shell is not ssh");

    let line = format!("'{}' -o posix -c 'sleep 30; :' alice@mini\n", ssh.display());
    mgr.write("main", id, line.as_bytes()).expect("type the command");
    let want: HashMap<u32, SshHost> = HashMap::from([(id, host("mini", Some("alice")))]);
    assert!(
        wait_until(WAIT, || mgr.ssh_hosts_of("main") == want),
        "the foreground ssh of session {id} is found (and not of {other}): {:?} / output {:?}",
        mgr.ssh_hosts_of("main"),
        cap.text()
    );
    assert!(mgr.ssh_hosts_of("vellis-2").is_empty(), "another window does not see this window's sessions");

    mgr.write("main", id, b"\x03").expect("Control + C");
    assert!(wait_until(WAIT, || mgr.ssh_hosts_of("main").is_empty()), "the host is gone once ssh ends: {:?}", mgr.ssh_hosts_of("main"));
}

/// 12. ssh でない前面のプロセス(sleep)は対象外。
#[test]
fn ac107_1_a_foreground_program_that_is_not_ssh_has_no_host() {
    let dir = temp_dir("vellis-req107-sleep");
    let mgr = TerminalManager::new();
    let (id, _cap) = spawn_sh(&mgr, "main", dir.path());
    mgr.write("main", id, b"sleep 30\n").expect("type sleep");
    assert!(wait_until(WAIT, || mgr.busy("main", id).unwrap_or(false)), "sleep holds the foreground");
    std::thread::sleep(Duration::from_millis(300));
    assert!(mgr.ssh_hosts_of("main").is_empty(), "sleep is not ssh: {:?}", mgr.ssh_hosts_of("main"));
    mgr.write("main", id, b"\x03").expect("Control + C");
}

/// 13. ssh の root の窓のターミナル(シェルが `exec ssh …` で ssh になる=要件76 契約6)は、シェル自身が ssh なのでホストが出る。
#[test]
fn ac107_1_a_terminal_whose_shell_became_ssh_shows_its_host() {
    let dir = temp_dir("vellis-req107-exec");
    let ssh = fake_ssh(dir.path());
    let mgr = TerminalManager::new();
    let (id, cap) = spawn(&mgr, "vellis-3", &ssh, &["-o", "posix", "-c", "sleep 30; :", "work"], dir.path());
    let want: HashMap<u32, SshHost> = HashMap::from([(id, host("work", None))]);
    assert!(
        wait_until(WAIT, || mgr.ssh_hosts_of("vellis-3") == want),
        "the session's own process is ssh: {:?} / output {:?}",
        mgr.ssh_hosts_of("vellis-3"),
        cap.text()
    );
    assert!(mgr.ssh_hosts_of("main").is_empty(), "only the owner sees it");
}

/// 14. 引数を読むのは、この Mac の利用者自身のプロセスだけ(契約4 の 1)。ssh_host_from_process を呼ぶところ(ssh_host.rs の外)で
///     uid を確かめる。
#[test]
fn ac107_1_the_arguments_are_read_only_for_the_users_own_processes() {
    let callers: Vec<(String, String)> = all_rust_sources()
        .into_iter()
        .filter(|(rel, code)| rel != "terminal/ssh_host.rs" && code.contains("ssh_host_from_process("))
        .collect();
    assert!(!callers.is_empty(), "ssh_host_from_process is called from the code that looks at the terminals");
    for (rel, code) in &callers {
        assert!(code.contains("uid"), "{rel}: reads the arguments only after checking the process's uid against getuid (契約4 の 1)");
    }
}

// ---------------------------------------------------------------------------
// AC-107-2 名前の整え(契約1 の 4)
// ---------------------------------------------------------------------------

/// 15. 制御文字を捨て、64 文字(char)を超えたら 64 文字で切って `…`。Agents の窓の文字(`shorten_msg`)と同じ扱い。
#[test]
fn ac107_2_the_label_drops_control_characters_and_is_cut_at_64() {
    assert_eq!(SSH_HOST_MAX_CHARS, 64);
    let a64 = "a".repeat(64);
    let cases: Vec<(String, String)> = vec![
        ("mini".into(), "mini".into()),
        ("mi\u{7}ni\r\n".into(), "mini".into()),
        ("\u{1b}[31mred\u{1b}[0m".into(), "[31mred[0m".into()),
        ("\u{0}\u{1f}\u{7f}\u{85}".into(), "".into()),
        ("".into(), "".into()),
        (a64.clone(), a64.clone()),
        ("a".repeat(65), format!("{a64}…")),
        ("あ".repeat(70), format!("{}…", "あ".repeat(64))),
        (format!("{}\u{7}", "b".repeat(64)), "b".repeat(64)),
    ];
    for (input, want) in &cases {
        assert_eq!(clean_host_label(input), *want, "clean_host_label({input:?})");
        assert_eq!(clean_host_label(input), shorten_msg(input, 64), "the same as the Agents window's text ({input:?})");
    }
}

/// 16. ssh_host_from_process はホストと利用者を整えて返す。整えて空のホストは None・空の利用者は None。
#[test]
fn ac107_2_the_host_and_user_of_a_process_are_cleaned() {
    let cases: &[(&[&str], Option<SshHost>)] = &[
        (&["ssh", "al\u{1b}ice@mi\u{7}ni"], Some(host("mini", Some("alice")))),
        (&["ssh", "\u{7}\u{8}"], None),
        (&["ssh", "\u{7}@mini"], Some(host("mini", None))),
        (&["ssh", "@mini"], Some(host("mini", None))),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_host_from_process("ssh", &argv(words)), *want, "ssh_host_from_process(ssh, {words:?})");
    }
    let long_host = "h".repeat(100);
    let got = ssh_host_from_process("ssh", &argv(&["ssh", &long_host])).expect("a long host is still a host");
    assert_eq!(got.host, format!("{}…", "h".repeat(64)));
    let long_user = format!("{}@mini", "u".repeat(80));
    let got = ssh_host_from_process("ssh", &argv(&["ssh", &long_user])).expect("host");
    assert_eq!(got.user.as_deref(), Some(format!("{}…", "u".repeat(64)).as_str()));
}

/// 16b. 方向を変える見えない文字(U+061C・U+200E・U+200F・U+202A〜U+202E・U+2066〜U+2069)も捨てる。Agents の窓の文字と同じ扱い
///      (`sanitize_untrusted_text` を通してから 64 文字で切る=`shorten_msg(&sanitize_untrusted_text(text), 64)` と同じ答え)。
///      捨てた文字は 64 文字に数えない。タブの名前・説明・窓の名前が逆向きに見える名前にならない
///      (仕上げの確かめ 19eabc28: /code-review の 2・/security-review の L-1)。
#[test]
fn ac107_2_direction_marks_are_dropped_like_the_agents_window() {
    let marks = [
        '\u{061C}', '\u{200E}', '\u{200F}', '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', '\u{2066}', '\u{2067}',
        '\u{2068}', '\u{2069}',
    ];
    for m in marks {
        let input = format!("ev{m}il");
        assert_eq!(clean_host_label(&input), "evil", "clean_host_label drops U+{:04X}", m as u32);
    }
    let a64 = "a".repeat(64);
    let cases: Vec<(String, String)> = vec![
        ("evil\u{202E}moc.knab".into(), "evilmoc.knab".into()),
        ("\u{2066}mini\u{2069}".into(), "mini".into()),
        ("mi\u{200F}ni\u{7}".into(), "mini".into()),
        ("\u{202E}\u{2066}\u{200E}".into(), "".into()),
        (format!("{a64}\u{202E}"), a64.clone()),
        (format!("\u{202E}{a64}"), a64.clone()),
        (format!("{}b", "\u{202E}".repeat(70)), "b".into()),
        (format!("\u{202D}{}", "a".repeat(65)), format!("{a64}…")),
    ];
    for (input, want) in &cases {
        assert_eq!(clean_host_label(input), *want, "clean_host_label({input:?})");
        assert_eq!(
            clean_host_label(input),
            shorten_msg(&sanitize_untrusted_text(input), SSH_HOST_MAX_CHARS),
            "the same as the Agents window's text: shorten_msg(&sanitize_untrusted_text(..), 64) ({input:?})"
        );
    }

    // ssh の引数から取ったホストと利用者も同じく整える(タブの名前・説明・窓の名前に出るもの)。
    let cases: &[(&[&str], Option<SshHost>)] = &[
        (&["ssh", "al\u{202E}ice@evil\u{202E}moc.knab"], Some(host("evilmoc.knab", Some("alice")))),
        (&["ssh", "-p", "22", "\u{2067}mini\u{2069}"], Some(host("mini", None))),
        (&["ssh", "\u{202E}\u{2066}"], None),
        (&["ssh", "\u{200F}@mini"], Some(host("mini", None))),
    ];
    for (words, want) in cases {
        assert_eq!(ssh_host_from_process("ssh", &argv(words)), *want, "ssh_host_from_process(ssh, {words:?})");
    }
    let h = ssh_host_from_process("ssh", &argv(&["ssh", "u\u{2066}@evil\u{202E}moc.knab"])).expect("a host");
    let title = window_title_with_ssh("proj", Some(&h));
    assert_eq!(title, "proj \u{2014} ssh: evilmoc.knab");
    assert!(!title.chars().any(|c| marks.contains(&c)), "the window title has no direction mark: {title:?}");
}

// ---------------------------------------------------------------------------
// AC-107-4 窓のタイトル(契約3 の 1・2。TS の windowTitleWithSsh と同じ表)
// ---------------------------------------------------------------------------

/// 17. `<今の名前> — ssh: <ホスト>`(U+2014 の前後に空白 1 つ)。ホストが無ければ今の名前のまま。利用者は出さない。
///     この表は `src/lib/layout/ssh-title.req107.acceptance.test.ts` の WINDOW_TITLE_CASES と同じ(帯と窓の名前が同じ文字)。
#[test]
fn ac107_4_window_title_with_ssh_matches_the_page() {
    let long = format!("{}…", "h".repeat(64));
    let cases: Vec<(&str, Option<SshHost>, String)> = vec![
        ("product-vellis", Some(host("mini", Some("alice"))), "product-vellis \u{2014} ssh: mini".into()),
        ("product-vellis", None, "product-vellis".into()),
        ("vellis", Some(host("example.com", None)), "vellis \u{2014} ssh: example.com".into()),
        ("ノート", Some(host("[::1]", None)), "ノート \u{2014} ssh: [::1]".into()),
        ("notes", Some(host(&long, None)), format!("notes \u{2014} ssh: {long}")),
    ];
    for (base, h, want) in &cases {
        let got = window_title_with_ssh(base, h.as_ref());
        assert_eq!(got, *want, "window_title_with_ssh({base:?}, {h:?})");
        assert!(!got.contains("alice"), "the user is not in the window title: {got:?}");
    }
    assert_eq!(
        window_title_with_ssh(&derive_window_title(Some("file:///Users/a/product-vellis")), Some(&host("mini", None))),
        "product-vellis — ssh: mini",
        "the base is derive_window_title of the root, unchanged"
    );
}

/// 18. 窓のタイトルは Rust が変える(ページに capability を足さない=契約3 の 2)。command はその窓の root から
///     derive_window_title を取り、focused のホストを window_title_with_ssh で足し、set_title する。
#[test]
fn ac107_4_the_command_sets_the_window_title_from_the_root_and_the_focused_host() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist");
    let body = fn_body(&code, COMMAND).unwrap_or_else(|| panic!("{COMMAND_FILE} defines fn {COMMAND}"));
    for needle in ["derive_window_title(", "window_title_with_ssh(", "set_title("] {
        assert!(code.contains(needle), "{COMMAND_FILE}: the window title is made with `{needle}`");
    }
    assert!(body.contains("focused"), "the focused session decides the host of the window title");
    for file in ["capabilities/default.json", "capabilities/agents.json"] {
        let caps = read_source_or_empty(file);
        assert!(!caps.contains("set-title"), "{file}: the page gets no capability to set the window title");
    }
}

/// `let <ident>` の初期化の式(`=` の後ろから、かっこの外の `;` まで)。`let mut` と型の注釈も受ける。
fn let_initializer(body: &str, ident: &str) -> Option<String> {
    let mut search = 0;
    while let Some(rel) = body[search..].find("let ") {
        let at = search + rel;
        search = at + 4;
        let rest = body[at + 4..].trim_start();
        let rest = rest.strip_prefix("mut ").map(str::trim_start).unwrap_or(rest);
        let Some(after) = rest.strip_prefix(ident) else { continue };
        if after.chars().next().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let rest_at = body.len() - after.len();
        let eq = rest_at + body[rest_at..].find('=')?;
        let mut depth = 0i32;
        for (i, c) in body[eq + 1..].char_indices() {
            match c {
                '(' | '[' | '{' => depth += 1,
                ')' | ']' | '}' => depth -= 1,
                ';' if depth == 0 => return Some(body[eq + 1..eq + 1 + i].to_string()),
                _ => {}
            }
        }
        return Some(body[eq + 1..].to_string());
    }
    None
}

/// 式の頭の識別子(`&` と空白を飛ばす)。`root.as_deref()` → `root`。
fn leading_ident(expr: &str) -> String {
    expr.trim_start_matches(|c: char| c == '&' || c.is_whitespace())
        .chars()
        .take_while(|c| c.is_alphanumeric() || *c == '_')
        .collect()
}

/// 18b. root を切り替えると直る(契約3 の 3・AC-107-4。仕上げの確かめ 19eabc28: reviewer の ④ 指摘1 (a))。command は呼ばれるたびに、
///      **呼んだ窓(label)の今の root** を window_manager から引いて derive_window_title に渡す。None や定数を渡さない・ほかの窓や
///      前の root を使わない。root を読むのは set_title の前。label は呼んだ窓のもの(caller / window.label())。
#[test]
fn ac107_4_the_command_takes_the_calling_windows_current_root_from_the_window_manager() {
    let code = code_of(COMMAND_FILE);
    let body = fn_body(&code, COMMAND).unwrap_or_else(|| panic!("{COMMAND_FILE} defines fn {COMMAND}"));

    let call = body.find("derive_window_title(").unwrap_or_else(|| panic!("{COMMAND} itself calls derive_window_title(…): {body}"));
    let open = call + "derive_window_title".len();
    let arg = body[open + 1..matching_close(&body, open)].trim().to_string();
    assert!(!arg.is_empty(), "derive_window_title gets the root, not nothing");
    assert_ne!(squash(&arg), "None", "derive_window_title gets the window's root, not None (that is the app's name `vellis`)");
    assert!(!arg.starts_with('"') && !arg.starts_with("Some(\""), "derive_window_title gets the window's root, not a constant: {arg}");

    // 引数の式と、その頭の識別子の `let`(さらにその頭の識別子の `let` まで)をたどって、root の出どころを集める。
    let mut source = arg.clone();
    let mut ident = leading_ident(&arg);
    for _ in 0..3 {
        if ident.is_empty() {
            break;
        }
        let Some(init) = let_initializer(&body, &ident) else { break };
        source.push('\n');
        source.push_str(&init);
        ident = leading_ident(&init);
    }
    assert!(
        source.contains("window_root"),
        "the root comes from the window manager's window_roots() / window_root(..), read in this call: {source}"
    );
    assert!(source.contains("label"), "the root is the calling window's own (looked up by its label): {source}");
    let wm_at = body.find("window_manager").unwrap_or_else(|| panic!("{COMMAND} reads state.window_manager: {body}"));

    let label_is_callers = source.contains("window.label()")
        || let_initializer(&body, "label").is_some_and(|init| init.contains("caller(") || init.contains("window.label()"));
    assert!(label_is_callers, "the label is the calling window's (caller(&window) / window.label()), not one the page passed");

    let set_at = body.rfind("set_title(").unwrap_or_else(|| panic!("{COMMAND} sets the window title: {body}"));
    assert!(wm_at < set_at, "the root is read before the title is set (the title follows the root of now)");
}

// ---------------------------------------------------------------------------
// AC-107-4 root を切り替えるのと同じときの問い合わせ(契約3 の 2・3。仕上げの確かめ dc5cfa05: /code-review の 1)
// ---------------------------------------------------------------------------
//
// terminal_ssh_status は window_manager のロックの中で root を読み、ロックを外してから set_title する。その間に set_root /
// handle_switch_root が新しい root を書いて set_title(<新しい名前>) すると、この回の set_title が前の root の名前で上書きする。
// ssh の部分を外す回(host=None)では窓の名前に「 — ssh: 」が残らないので、次の回は何もせずに戻り(named_here=false)、
// 前の root の名前がずっと残る(帯は新しい名前=契約3 の 2・3 に反する)。
// 直し(オーケストレーターの決定): set_title のあとで、その窓の root を window_manager からもう一度読み、最初に読んだ root と
// 違えば、新しい root で名前を作り直し、今の名前と違うときだけもう一度 set_title する。window_manager のロックを持ったまま
// set_title を呼ぶ形は取らない(set_title は main スレッドに渡るので、ロックを持ったまま待つとデッドロックの恐れ)。
// 行き違いそのものは機械で再現しにくいので、判断を純関数 title_after_root_change に出させて値で確かめ(18c)、command が
// その形で使っていること(18d)と、ロックの中で set_title しないこと(18e)をソースの走査で確かめる。
//
// 作りの形(test-writer が決めた。src-tauri/src/terminal/ssh_host.rs に置く):
//   pub fn title_after_root_change(
//       root_before: Option<&str>,      // この回が最初に読んだ root(その名前で set_title した)
//       root_after: Option<&str>,       // set_title のあとで、もう一度読んだ root
//       host: Option<&SshHost>,         // この回の focused のホスト
//       title_now: Option<&str>,        // 窓の今の名前(この回が書いた名前か、読み直した window.title()。分からなければ None)
//   ) -> Option<String>
//   // root_before == root_after なら None(何もしない)。違えば window_title_with_ssh(&derive_window_title(root_after), host)
//   // を作り、title_now と同じなら None、違えば(title_now が None でも)Some(その名前)= もう一度 set_title する名前。

/// 18c. 判断の純関数: root が変わっていなければ何もしない。変わっていれば新しい root で名前を作り直し、今の名前と違うときだけ返す。
#[test]
fn ac107_4_a_root_switched_while_the_title_was_set_is_named_again() {
    let old = Some("file:///Users/a/old");
    let new = Some("file:///Users/a/new");
    let h = host("mini", Some("alice"));

    // root が変わっていない: 何もしない(host があってもなくても・今の名前が何でも)。
    assert_eq!(title_after_root_change(old, old, None, Some("old")), None, "same root, ssh part taken away");
    assert_eq!(title_after_root_change(old, old, Some(&h), Some("old \u{2014} ssh: mini")), None, "same root, ssh part added");
    assert_eq!(title_after_root_change(old, old, None, Some("something else")), None, "same root: this call already named it");
    assert_eq!(title_after_root_change(None, None, None, Some("vellis")), None, "the history picker both times");

    // 指摘の場合: ssh の部分を外す回が「old」を書いたあとで、root が new になっていた → 「new」に直す。
    assert_eq!(
        title_after_root_change(old, new, None, Some("old")),
        Some("new".to_string()),
        "the ssh part was taken away with the old root's name: the new root's name is set again"
    );
    // ssh の部分を足す回でも、新しい root の名前で足し直す(利用者は出さない)。
    assert_eq!(
        title_after_root_change(old, new, Some(&h), Some("old \u{2014} ssh: mini")),
        Some("new \u{2014} ssh: mini".to_string()),
        "the ssh part is added to the new root's name"
    );
    // root が無くなった(履歴の選択の画面)・root が付いた。
    assert_eq!(title_after_root_change(old, None, None, Some("old")), Some("vellis".to_string()), "no root: the app's name");
    assert_eq!(
        title_after_root_change(None, new, Some(&h), Some("vellis \u{2014} ssh: mini")),
        Some("new \u{2014} ssh: mini".to_string()),
        "a root was chosen"
    );
    // ssh の root(要件5): authority は名前に入らない(derive_window_title のまま)。
    assert_eq!(
        title_after_root_change(old, Some("ssh://alice@mini:2222/home/alice/notes"), Some(&h), Some("old \u{2014} ssh: mini")),
        Some("notes \u{2014} ssh: mini".to_string()),
        "an ssh root is named by derive_window_title"
    );

    // root は変わったが、窓の名前はもう新しい名前: もう一度は書かない(今の名前と違うときだけ)。
    assert_eq!(title_after_root_change(old, new, None, Some("new")), None, "the title is already the new root's");
    assert_eq!(
        title_after_root_change(old, new, Some(&h), Some("new \u{2014} ssh: mini")),
        None,
        "the title is already the new root's with the ssh part"
    );
    assert_eq!(
        title_after_root_change(Some("file:///x/proj"), Some("file:///y/proj"), None, Some("proj")),
        None,
        "another root with the same folder name gives the same title"
    );
    // 今の名前が分からない(window.title() が失敗した)なら書く。
    assert_eq!(title_after_root_change(old, new, None, None), Some("new".to_string()), "an unknown title is set");

    // 作る名前は、帯と同じ規則(window_title_with_ssh(derive_window_title(root_after), host))。
    let roots: [Option<&str>; 5] = [
        None,
        Some("file:///Users/a/product-vellis"),
        Some("file:///Users/a/product-vellis/"),
        Some("ssh://mini/"),
        Some("/Users/a/docs"),
    ];
    for after in roots {
        for hh in [None, Some(&h)] {
            let want = window_title_with_ssh(&derive_window_title(after), hh);
            let before = Some("file:///Users/a/some-other-root");
            assert_eq!(
                title_after_root_change(before, after, hh, Some("some-other-root")),
                Some(want.clone()),
                "root {before:?} → {after:?}, host {hh:?}"
            );
            assert_eq!(title_after_root_change(before, after, hh, Some(&want)), None, "already {want:?}");
        }
    }
}

/// `src` の中の fn の名前で、本体に `needle` を含むもの(`skip` は除く)。
fn fns_whose_body_contains(src: &str, needle: &str, skip: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = src[search..].find("fn ") {
        let at = search + rel;
        search = at + 3;
        if at > 0 && src[..at].chars().last().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let name: String = src[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        if name.is_empty() || name == skip || !src[at + 3 + name.len()..].starts_with('(') {
            continue;
        }
        if fn_body(&src[at..], &name).is_some_and(|b| b.contains(needle)) {
            out.push(name);
        }
    }
    out
}

/// 18d. command は set_title のあとで、呼んだ窓の root を window_manager からもう一度読み(直接でも、それを読むこのファイルの
///      関数を通してでもよい)、title_after_root_change で決め、その答えでもう一度 set_title する。
#[test]
fn ac107_4_the_command_reads_the_root_again_after_setting_the_title() {
    let code = code_of(COMMAND_FILE);
    let body = fn_body(&code, COMMAND).unwrap_or_else(|| panic!("{COMMAND_FILE} defines fn {COMMAND}"));
    let squashed_code = squash(&code);
    assert!(
        code.contains("title_after_root_change(") && squashed_code.contains("title_after_root_change"),
        "{COMMAND_FILE} decides with ssh_host::title_after_root_change"
    );

    let first_set = body.find("set_title(").unwrap_or_else(|| panic!("{COMMAND} sets the window title: {body}"));
    let after = &body[first_set + "set_title(".len()..];

    // root を読む所: window_manager そのもの、または window_manager を読むこのファイルの関数。
    let helpers = fns_whose_body_contains(&code, "window_manager", COMMAND);
    let mut readers: Vec<String> = vec!["window_manager".to_string()];
    readers.extend(helpers.iter().map(|h| format!("{h}(")));
    let reread = readers
        .iter()
        .filter_map(|r| after.find(r.as_str()))
        .min()
        .unwrap_or_else(|| panic!("after set_title, {COMMAND} reads the window's root again from the window manager: {after}"));
    let decide = after
        .find("title_after_root_change(")
        .unwrap_or_else(|| panic!("after set_title, {COMMAND} decides with title_after_root_change(..): {after}"));
    assert!(reread < decide, "the root is read again before deciding whether to set the title again");

    let reread_part = &after[reread..decide];
    assert!(reread_part.contains("label"), "the root read again is the calling window's (by its label): {reread_part}");
    let reads_window_root = reread_part.contains("window_root")
        || helpers.iter().any(|h| {
            reread_part.contains(&format!("{h}(")) && fn_body(&code, h).is_some_and(|b| b.contains("window_root"))
        });
    assert!(reads_window_root, "the root read again comes from window_roots() / window_root(..): {reread_part}");

    let call_open = decide + "title_after_root_change".len();
    let args = &after[call_open + 1..matching_close(after, call_open)];
    assert_eq!(split_params(args).len(), 4, "title_after_root_change gets (root before, root after, host, title now): {args}");
    assert!(args.contains("host"), "the decision keeps this call's focused host: {args}");

    assert!(
        after[decide..].contains("set_title("),
        "when the root changed, the title made from the new root is set again: {}",
        &after[decide..]
    );
}

/// `code` の中で window_manager のロックのガードが生きている区間(バイトの範囲)。`let g = ….lock().await;` なら、囲む
/// ブロックの終わりか `drop(g)` まで。式の中の一時の値なら、その文の終わりまで(match / if let の本体も含む)。
fn window_manager_lock_spans(code: &str) -> Vec<(usize, usize)> {
    let bytes = code.as_bytes();
    let mut spans = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("window_manager") {
        let at = search + rel;
        search = at + "window_manager".len();
        let rest = &code[search..];
        let Some(after_lock) = rest.trim_start().strip_prefix(".lock()") else { continue };
        let after_lock = after_lock.trim_start();
        let after_lock = after_lock.strip_prefix(".await").unwrap_or(after_lock);

        // 文の頭(かっこの外の `;` `{` `}` の後ろ)。
        let mut depth = 0i32;
        let mut start = 0;
        for i in (0..at).rev() {
            match bytes[i] {
                b')' | b']' => depth += 1,
                b'(' | b'[' => depth -= 1,
                b';' | b'{' | b'}' if depth <= 0 => {
                    start = i + 1;
                    break;
                }
                _ => {}
            }
        }
        // 囲むブロックの終わり。
        let mut depth = 0i32;
        let mut block_end = code.len();
        for (i, c) in code[at..].char_indices() {
            match c {
                '(' | '[' | '{' => depth += 1,
                ')' | ']' | '}' => {
                    depth -= 1;
                    if depth < 0 {
                        block_end = at + i;
                        break;
                    }
                }
                _ => {}
            }
        }
        let stmt = code[start..at].trim_start();
        let bound = stmt.strip_prefix("let ").filter(|_| after_lock.trim_start().starts_with(';'));
        let end = if let Some(binding) = bound {
            let binding = binding.trim_start();
            let binding = binding.strip_prefix("mut ").unwrap_or(binding);
            let name: String = binding.chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            let dropped = code[at..block_end].find(&format!("drop({name})")).map(|d| at + d);
            dropped.unwrap_or(block_end)
        } else {
            // 文の終わり(かっこの外の `;`)か、囲むブロックの終わり。
            let mut depth = 0i32;
            let mut end = block_end;
            for (i, c) in code[at..block_end].char_indices() {
                match c {
                    '(' | '[' | '{' => depth += 1,
                    ')' | ']' | '}' => depth -= 1,
                    ';' if depth == 0 => {
                        end = at + i;
                        break;
                    }
                    _ => {}
                }
            }
            end
        };
        spans.push((at, end));
    }
    spans
}

/// 18e. window_manager のロックを持ったまま set_title を呼ばない(set_title は main スレッドに渡る。ロックを持って待つと、
///      ロックを待つ main スレッドの仕事とデッドロックする恐れ)。terminal_ssh.rs のどの関数でも。
#[test]
fn ac107_4_the_title_is_never_set_while_the_window_manager_is_locked() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist");
    let spans = window_manager_lock_spans(&code);
    assert!(!spans.is_empty(), "{COMMAND_FILE} locks the window manager to read the root: {code}");
    for (from, to) in spans {
        let held = &code[from..to];
        assert!(
            !held.contains("set_title("),
            "set_title is called while the window manager's lock is held (deadlock risk): {held}"
        );
    }
}

// ---------------------------------------------------------------------------
// AC-107-6 安全と不変(契約4・5。ソース走査)
// ---------------------------------------------------------------------------

/// 19. command は 1 つだけ・新しいファイルに置く(commands/terminal.rs には置かない=AC-76-13)。ページから受けるのは
///     `focused: Option<u32>`(セッションの番号)だけ。ほかは Window と State。戻りは `Result<HashMap<u32, SshHost>, String>`。
#[test]
fn ac107_6_the_command_takes_the_focused_session_number_only() {
    let code = code_of(COMMAND_FILE);
    assert!(!code.is_empty(), "{COMMAND_FILE} must exist");
    assert_eq!(code.matches("#[tauri::command]").count(), 1, "{COMMAND_FILE} holds one command");
    assert_eq!(code.matches(&format!("fn {COMMAND}(")).count(), 1, "fn {COMMAND} is defined once");

    let params = split_params(&fn_params(&code, COMMAND).expect("params"));
    let from_page: Vec<(String, String)> = params
        .iter()
        .filter(|(_, ty)| !ty.contains("Window") && !ty.starts_with("State<") && !ty.starts_with("tauri::State<"))
        .cloned()
        .collect();
    assert_eq!(
        from_page,
        vec![("focused".to_string(), "Option<u32>".to_string())],
        "the page passes only `{{ focused }}` (a session number): {params:?}"
    );
    assert!(params.iter().any(|(_, ty)| ty.contains("Window")), "the calling window is injected (its label and root are Rust's)");

    let ret = squash(&fn_return(&code, COMMAND).expect("return type"));
    assert!(ret.starts_with("->Result<") && ret.ends_with(",String>"), "returns Result<…, String>: {ret}");
    assert!(ret.contains("HashMap<u32,") && ret.contains("SshHost>"), "returns the session number → host map: {ret}");

    let everywhere: Vec<String> =
        all_rust_sources().iter().filter(|(_, c)| c.contains(&format!("fn {COMMAND}("))).map(|(rel, _)| rel.clone()).collect();
    assert_eq!(everywhere, vec!["commands/terminal_ssh.rs".to_string()], "fn {COMMAND}( is defined only in {COMMAND_FILE}");
    let terminal_cmds = code_of("src/commands/terminal.rs");
    assert!(!terminal_cmds.contains("ssh_host") && !terminal_cmds.contains(COMMAND), "commands/terminal.rs keeps its six commands (AC-76-13)");
    assert!(code_of("src/commands/mod.rs").contains("pub mod terminal_ssh;"), "commands/mod.rs declares `pub mod terminal_ssh;`");
    assert!(code_of("src/terminal/mod.rs").contains("pub mod ssh_host;"), "terminal/mod.rs declares `pub mod ssh_host;`");
}

/// 20. command は先に呼んだ窓を確かめ(terminal_allowed。文書の窓だけ)、それから端末を見る。見るのはその窓のセッションだけ。
#[test]
fn ac107_6_the_command_checks_the_window_before_looking_at_the_terminals() {
    let code = code_of(COMMAND_FILE);
    let body = fn_body(&code, COMMAND).unwrap_or_else(|| panic!("{COMMAND_FILE} defines fn {COMMAND}"));
    let gate = body
        .find("caller(")
        .or_else(|| body.find("terminal_allowed("))
        .unwrap_or_else(|| panic!("{COMMAND} checks the calling window: {body}"));
    if body.contains("caller(") {
        assert!(code.contains("terminal_allowed("), "{COMMAND_FILE}: the window check is terminal_allowed (document windows only)");
    }
    let look = body.find("ssh_hosts_of(").unwrap_or_else(|| panic!("{COMMAND} asks the manager with ssh_hosts_of(<label>): {body}"));
    assert!(gate < look, "the window is checked before the terminals are looked at");
    assert!(body[gate..look].contains('?'), "a refused window gets the error (`?`)");
}

/// 21. 両方の generate_handler! に 1 回ずつ・retain_documents の直後(判断の記録)。Agents の窓からは呼べない。
#[test]
fn ac107_6_the_command_is_registered_once_in_both_lists_and_not_for_the_agents_window() {
    let lists = generate_handler_lists(&code_of("src/lib.rs"));
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered once: {list:?}");
        let anchor = list.iter().position(|n| n == REGISTERED_AFTER).expect(REGISTERED_AFTER);
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows {REGISTERED_AFTER}");
    }
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を
    // 両方の一覧の agent_root_pending の直後に足して 100 / 99。既定の一覧の最後は agent_root_pending でなく、その直後に続く要件104 の 3 つになる(要件103 の 3 つの並びは変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): agents_show_root_window を両方の一覧の agents_end_session の直後に 1 つ足して 102 / 101。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "one command is added (要件107), then three (要件104), then one (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(既定の一覧は要件104 の 3 つのあとに agents_end_session で終わる)。
    let pending = lists[1].iter().position(|n| n == "agent_root_pending").expect("agent_root_pending");
    assert_eq!(
        &lists[1][pending + 1..],
        // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): 要件110 の command の後に agents_show_root_window が続く。
        // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): その後に agents_new_window が続く。
        &["agents_open_usage", "usage_limits", "usage_report", "agents_end_session", "agents_show_root_window", "agents_new_window"].map(String::from),
        "the default list ends with 要件103's three, then 要件104's three, then 要件110's command, then 要件124's, then 要件125's"
    );
    assert!(
        squash(&code_of("src/lib.rs")).matches("commands::terminal_ssh::terminal_ssh_status,").count() == 2,
        "both lists register commands::terminal_ssh::terminal_ssh_status"
    );
    assert!(!AGENTS_WINDOW_COMMANDS.contains(&COMMAND), "the Agents window cannot call {COMMAND}");
    assert!(!app_command_allowed("agents", COMMAND), "the gate refuses {COMMAND} from the Agents window");
    assert!(app_command_allowed("main", COMMAND) && app_command_allowed("vellis-2", COMMAND), "document windows may call it");
}

/// 22. 接続先は打ったとおり: 設定のファイル(`~/.ssh/config`)を読まない・名前を解かない・ほかのプロセスを起こさない。
///     引数をログに残さない・保存しない(契約1 の 3・契約4 の 1・契約5 の 2)。
#[test]
fn ac107_6_nothing_is_read_resolved_logged_or_kept() {
    for file in [SSH_HOST_FILE, COMMAND_FILE] {
        let code = code_of(file);
        assert!(!code.is_empty(), "{file} must exist");
        for needle in [
            ".ssh/config", "ssh_config", "std::fs", "File::open", "File::create", "read_to_string(", "Command::new(", "process::Command",
            "TcpStream", "to_socket_addrs", "lookup_host", "getaddrinfo", "println!", "eprintln!", "dbg!",
        ] {
            assert!(!code.contains(needle), "{file} must not contain {needle:?}");
        }
        for (i, line) in code.lines().enumerate() {
            if line.contains("tracing::") {
                for leak in ["argv", "args", ".host", ".user", "{host", "{user"] {
                    assert!(!line.contains(leak), "{file}:{}: a tracing call mentions `{leak}`: {line}", i + 1);
                }
            }
        }
    }
}

/// 23. 窓の名前の決め方(derive_window_title)は変えない(契約5 の 1)。代表の値。
#[test]
fn ac107_6_derive_window_title_answers_as_before() {
    let cases: &[(Option<&str>, &str)] = &[
        (None, "vellis"),
        (Some("file:///Users/a/product-vellis"), "product-vellis"),
        (Some("file:///Users/a/product-vellis/"), "product-vellis"),
        (Some("ssh://alice@mini:2222/home/alice/notes"), "notes"),
        (Some("ssh://mini/"), "vellis"),
        (Some("/Users/a/docs"), "docs"),
        (Some("file:///"), "vellis"),
    ];
    for (root, want) in cases {
        assert_eq!(derive_window_title(*root), *want, "derive_window_title({root:?})");
    }
}
