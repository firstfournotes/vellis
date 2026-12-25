//! Issue #1050(type::bug)— tmux のセッション名の最後の `;` や `\` で、作る・改名する・引くが食い違う。
//!
//! 起きていること(tmux 3.8a・専用のソケットで確かめた):
//! - tmux のクライアントは、引数の最後が `;` だとそれをコマンドの区切りとして落とす(`\;` で終わる引数は `;` になる)。
//!   `new-session … -s 'foo;' -c <dir>` は `unknown command: -c` で失敗し、`rename-session -t $1 'foo;'` は名前を `foo` にする。
//!   `-c <cwd>`(cwd が `;` で終わる)と `new-session -e VELLIS_CLAUDE_NAME=<name>`(要件113)の値にも同じことが起きる。
//! - tmux は名前の `\` を `\\` にして持つ(`#{session_name}` の答えが `a\\b`)。`sanitize_tmux_session_name` は `\` を許すので、
//!   改名の戻り値(`a\b`)と tmux の答え(`a\\b`)が食い違い、`session_id_by_name("a\b")` が引けない。
//! - リモート(`remote_new_session_command`)も名前を `-s "$vl_name"` で渡すので、最後が `;` の名前は同じく壊れる。
//!
//! 決めた直し方(オーケストレーター。`sanitize_tmux_session_name` は変えない):
//! 1. tmux に渡す引数の「最後の `;` だけ」を `\;` にする(`new_session_args` の `-s` の名前と `-c` の cwd〔`escape_tmux_format` の後〕・
//!    `new_session_args_for` の `-e VELLIS_CLAUDE_NAME=<name>`・`rename_session_args` の名前・`remote_new_session_command` の
//!    `vl_name` と `vl_cwd`)
//! 2. tmux の答え(`list-sessions`・pane の一覧の `#{session_name}`・リモートの一覧)の名前を読むときに `\\` を `\` に戻す
//!    (ほかの `\` は触らない)。アプリの中の名前は利用者が打ったとおり(`a\b`)になり、引く・重なりの検査・改名の戻り値が揃う
//!
//! 受け入れ基準(このファイルのテストとの対応):
//! - AC1 引数のエスケープ: 最後の `;` だけが `\;` になり、中の `;` は変わらない
//!   → `i1050_1_new_session_args_escape_only_the_trailing_semicolon_of_the_name`・
//!     `i1050_1_new_session_args_escape_the_trailing_semicolon_of_the_start_folder`・
//!     `i1050_1_rename_session_args_escape_only_the_trailing_semicolon`・
//!     `i1050_1_new_session_args_for_claude_escape_the_name_in_dash_e_and_dash_s`・
//!     `i1050_1_new_session_launch_carries_the_escaped_arguments`
//!   (新しい純関数 `tmux_literal_arg` の直のテストは acceptance_issue1050_fns.rs)
//! - AC2 作る→引く(実際の tmux): `new_session(name, cwd)` のあと `list_sessions` の名前が name と等しく、`session_id_by_name(name)`・
//!   `end_session(name)` が引ける。cwd が `;` で終わるフォルダでも作れる。`-e VELLIS_CLAUDE_NAME=<name>` も名前のまま
//!   → `i1050_2_real_tmux_new_session_lists_and_finds_the_name_as_given`・`i1050_2_real_tmux_create_session_lists_the_name_as_given`・
//!     `i1050_2_real_tmux_starts_in_a_folder_ending_in_a_semicolon`・`i1050_2_real_tmux_claude_environment_holds_the_name_as_given`・
//!     `i1050_2_real_tmux_end_session_finds_the_name`・`i1050_2_real_tmux_default_name_counts_the_listed_names_as_given`
//! - AC3 改名→引く(実際の tmux): `rename_session_by_name(current, requested)` の戻り値が `list_sessions` の名前と等しく、
//!   `session_id_by_name` で引ける。その名前からさらに改名できる。重なれば `session_exists_message`
//!   → `i1050_3_real_tmux_rename_gives_back_the_name_tmux_lists`・`i1050_3_real_tmux_rename_from_an_odd_name_finds_it`・
//!     `i1050_3_real_tmux_rename_onto_a_taken_odd_name_is_refused_with_the_app_message`
//! - AC4 `\` の読み戻し: tmux の答えの `\\` を `\` に戻す(list-sessions・pane の一覧の名前)
//!   → `i1050_4_parse_list_sessions_reads_doubled_backslashes_back`・`i1050_4_parse_pane_sessions_reads_doubled_backslashes_back`・
//!     `i1050_4_parse_pane_titles_reads_doubled_backslashes_back_in_the_name`・
//!     `i1050_4_real_tmux_pane_listings_give_the_names_as_given`
//!   (新しい純関数 `unescape_tmux_name` の直のテストは acceptance_issue1050_fns.rs)
//! - AC5 リモート: `vl_name`・`vl_cwd` の最後の `;` が `\;`・偽の tmux が受ける `-s`・`-c` の語・リモートの一覧の名前の `\\` → `\`・
//!   実際の tmux で作って一覧で同じ名前
//!   → `i1050_5_remote_new_session_command_escapes_the_trailing_semicolon_of_the_name`・
//!     `i1050_5_remote_new_session_command_escapes_the_trailing_semicolon_of_the_folder`・
//!     `i1050_5_remote_new_session_command_run_by_sh_gives_tmux_the_escaped_words`・
//!     `i1050_5_parse_remote_tmux_output_reads_doubled_backslashes_back`・
//!     `i1050_5_remote_real_tmux_makes_and_lists_the_names_as_given`
//! - AC6 既存の入力は変わらない(最後が `;` でない名前・cwd・中の `;`・`\` の引数、`\\` の無い答え、`send_line_args`、空の名前の拒否)
//!   → `i1050_6_names_and_folders_not_ending_in_a_semicolon_are_passed_as_before`・
//!     `i1050_6_answers_without_doubled_backslashes_are_read_as_before`・
//!     `i1050_6_remote_names_and_folders_not_ending_in_a_semicolon_are_as_before`・
//!     `i1050_6_send_line_args_and_the_empty_name_are_unchanged`
//!
//! **実装の前に赤になる理由**: AC1・AC5 の引数・コマンドの文字は、今は最後の `;` をそのまま渡すので期待(`\;`)と食い違う。AC2 は
//! 最後が `;` の名前で `new-session` が `unknown command: -c`(`;` だけは `-s expects an argument`)で失敗し、`\` を含む名前は
//! `list_sessions` の名前が `a\\b` で食い違い・`session_id_by_name` が None。AC3 は改名の戻り値 `foo;` と tmux の名前 `foo` が
//! 食い違い、`\` の名前は引けない・重なりの検査が tmux の拒否の文になる。AC4 は今のパースが `\\` を残す。AC6 は今の振る舞いの
//! 守り(実装の前から緑。直しで壊れないことを見る)。
//!
//! 実際の tmux は試験用のソケット(`tmux -L issue1050-<pid>-<名前> -f /dev/null`)だけで動かし、終わりに `kill-server` する。
//! 由谷の既定の tmux サーバー(`-L` なし)には触れない。リモートの実機の試験は `TMUX_TMPDIR` を一時フォルダにした本物の tmux
//! (acceptance_issue1045.rs の FakeRemote と同じ)。tmux が無いときは標準エラーに `SKIP` と理由を書いて緑で終える。
//!
//! ## 判断の記録(test-writer 2026-12-18)
//! 1. 新しい純関数(`tmux_literal_arg`・`unescape_tmux_name`)を呼ぶテストは別のファイル(acceptance_issue1050_fns.rs)に分けた。
//!    同じファイルにすると、関数が無い間はこのファイル全体がコンパイルできず、赤の理由が「振る舞いの食い違い」でなく
//!    「コンパイルの失敗」になるため。このファイルは今ある関数だけを呼ぶ
//! 2. pane の一覧の pane_title も tmux は `\` を `\\` にして答える(実機で確かめた)が、決めた直し方は名前だけなので、タイトルの
//!    期待はこのファイルでは決めない(報告の範囲外に書いた)
//! 3. `#` を含む名前は、作る道がいつも `sanitize_tmux_session_name` を通る(`#` → `-`)ので、実機の試験では sanitize の後の名前で
//!    作る(`a#b;` → `a-b;`・`\#;` → `\-;`)。`#` が名前に残ったまま tmux に渡る組み合わせは作らない
//! 4. `create_session` は Shell で確かめる(Claude・Codex は本物の `claude`・`codex` を打ち込むため)。Claude の `-e` は
//!    `new_session_args_for` の引数を試験用のサーバーで直に動かし、`show-environment` で値を見る
//! 5. 名前の長さの上限(リモートの 256 バイト)を `\\` を戻す前と後のどちらで数えるかは決めない(確かめない)

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use vellis_lib::terminal::shell_quote;
use vellis_lib::tmux::remote::{
    parse_remote_tmux_output, parse_remote_tmux_run, remote_new_session_command, RemoteTmuxRun, REMOTE_TMUX_COMMAND,
    REMOTE_TMUX_MARK_BEGIN, REMOTE_TMUX_MARK_END, REMOTE_TMUX_MARK_HOME, REMOTE_TMUX_MARK_PANES_BEGIN,
    REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_PATH, REMOTE_TMUX_MARK_SESSIONS_BEGIN, REMOTE_TMUX_MARK_SESSIONS_END,
};
use vellis_lib::tmux::{
    default_tmux_session_name, new_session_args, new_session_args_for, new_session_launch, parse_list_sessions,
    parse_pane_sessions, parse_pane_titles, rename_session_args, sanitize_tmux_session_name, send_line_args,
    session_exists_message, session_gone_message, tmux_clean_env, TmuxClient, TmuxLaunch, TMUX_EMPTY_NAME_MESSAGE,
    TMUX_FALLBACK_PATHS,
};

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|x| x.to_string()).collect()
}

/// `new-session -d -P -F '#{session_id}' -s <name> -c <cwd>` の期待の並び(要件95・Issue #1045 の形)。
fn expected_new_session(name_arg: &str, cwd_arg: &str) -> Vec<String> {
    s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-s", name_arg, "-c", cwd_arg])
}

/// 同じ、Claude Code の `-e VELLIS_CLAUDE_NAME=<name>`(`-s` の前。要件113 判断 15 の形)。
fn expected_new_session_for_claude(env_value: &str, name_arg: &str, cwd_arg: &str) -> Vec<String> {
    let env = format!("VELLIS_CLAUDE_NAME={env_value}");
    s(&["new-session", "-d", "-P", "-F", "#{session_id}", "-e", &env, "-s", name_arg, "-c", cwd_arg])
}

/// (名前, tmux に渡す引数)。最後の `;` だけが `\;` になる。
const TRAILING_SEMICOLON_NAMES: [(&str, &str); 7] = [
    ("foo;", "foo\\;"),
    ("foo;;", "foo;\\;"),
    (";", "\\;"),
    ("a;b;", "a;b\\;"),
    ("a\\;", "a\\\\;"),
    ("日本;", "日本\\;"),
    ("x-;", "x-\\;"),
];

/// 最後が `;` でない名前: 引数はそのまま。
const PLAIN_NAMES: [&str; 12] =
    ["work", "a;b", ";a", "a\\b", "a\\\\b", "e\\", "日本\\語", "my work; echo x", "it's", "-x", "a;b;c", ""];

// ===========================================================================
// AC1 引数のエスケープ(純関数)
// ===========================================================================

#[test]
fn i1050_1_new_session_args_escape_only_the_trailing_semicolon_of_the_name() {
    let cwd = Path::new("/Users/me/work/proj");
    for (name, arg) in TRAILING_SEMICOLON_NAMES {
        assert_eq!(
            new_session_args(name, cwd),
            expected_new_session(arg, "/Users/me/work/proj"),
            "{name:?}: tmux gets {arg:?} after -s (a trailing `;` would end the command)"
        );
    }
}

#[test]
fn i1050_1_new_session_args_escape_the_trailing_semicolon_of_the_start_folder() {
    // (cwd, `-c` の値)。`#` → `##`(Issue #1045)の後で、最後の `;` だけを `\;`。
    let cases = [
        ("/tmp/x;", "/tmp/x\\;"),
        ("/r/a;b;", "/r/a;b\\;"),
        ("/r/semi;;", "/r/semi;\\;"),
        ("/r/a#;", "/r/a##\\;"),
        ("/r/日本;", "/r/日本\\;"),
        ("/r/back\\;", "/r/back\\\\;"),
    ];
    for (cwd, arg) in cases {
        assert_eq!(new_session_args("work", Path::new(cwd)), expected_new_session("work", arg), "{cwd:?}");
    }
    // 名前と cwd の両方が `;` で終わる
    assert_eq!(new_session_args("foo;", Path::new("/tmp/x;")), expected_new_session("foo\\;", "/tmp/x\\;"));
}

#[test]
fn i1050_1_rename_session_args_escape_only_the_trailing_semicolon() {
    for (name, arg) in TRAILING_SEMICOLON_NAMES {
        assert_eq!(rename_session_args("$1", name), s(&["rename-session", "-t", "$1", arg]), "{name:?}");
    }
}

#[test]
fn i1050_1_new_session_args_for_claude_escape_the_name_in_dash_e_and_dash_s() {
    let cwd = Path::new("/Users/me/work/proj");
    for (name, arg) in TRAILING_SEMICOLON_NAMES {
        assert_eq!(
            new_session_args_for(name, cwd, TmuxLaunch::Claude),
            expected_new_session_for_claude(arg, arg, "/Users/me/work/proj"),
            "{name:?}: both `-e VELLIS_CLAUDE_NAME=…` and `-s` end in `\\;`"
        );
    }
    assert_eq!(
        new_session_args_for("foo;", Path::new("/tmp/x;"), TmuxLaunch::Claude),
        expected_new_session_for_claude("foo\\;", "foo\\;", "/tmp/x\\;")
    );
    // Shell・Codex は new_session_args と同じ(-e なし)
    for launch in [TmuxLaunch::Shell, TmuxLaunch::Codex] {
        assert_eq!(new_session_args_for("foo;", cwd, launch), expected_new_session("foo\\;", "/Users/me/work/proj"), "{launch:?}");
    }
}

#[test]
fn i1050_1_new_session_launch_carries_the_escaped_arguments() {
    let cwd = Path::new("/tmp/x;");
    let (args, _) = new_session_launch("foo;", cwd, TmuxLaunch::Claude, "tmux 3.8a");
    assert_eq!(args, expected_new_session_for_claude("foo\\;", "foo\\;", "/tmp/x\\;"), "tmux 3.2 and later: with -e");
    let (args, _) = new_session_launch("foo;", cwd, TmuxLaunch::Claude, "tmux 3.1c");
    assert_eq!(args, expected_new_session("foo\\;", "/tmp/x\\;"), "before 3.2: without -e");
    let (args, _) = new_session_launch("foo;", cwd, TmuxLaunch::Shell, "tmux 3.8a");
    assert_eq!(args, expected_new_session("foo\\;", "/tmp/x\\;"), "the shell");
}

// ===========================================================================
// AC4 `\` の読み戻し(純関数)
// ===========================================================================

#[test]
fn i1050_4_parse_list_sessions_reads_doubled_backslashes_back() {
    // tmux の答えそのもの(`\` は `\\` で書かれる)→ アプリの中の名前(利用者が打ったとおり)
    let cases = [
        ("a\\\\b", "a\\b"),
        ("a\\\\\\\\b", "a\\\\b"),
        ("e\\\\", "e\\"),
        ("a\\\\;", "a\\;"),
        ("日本\\\\語", "日本\\語"),
        ("\\\\-;", "\\-;"),
    ];
    for (listed, name) in cases {
        let out = format!("$3\t{listed}\t/tmp\t0\t1764900000\n");
        let sessions = parse_list_sessions(&out);
        assert_eq!(sessions.len(), 1, "{listed:?}: the line is read");
        assert_eq!(sessions[0].name, name, "{listed:?}: tmux's `\\\\` is the user's `\\`");
        assert_eq!(sessions[0].id, "$3");
        assert_eq!(sessions[0].path, PathBuf::from("/tmp"));
    }
}

#[test]
fn i1050_4_parse_pane_sessions_reads_doubled_backslashes_back() {
    let out = "4242 a\\\\b\n4243 my \\\\ name\n4244 e\\\\\n4245 foo;\n";
    let panes = parse_pane_sessions(out);
    let expected: HashMap<i32, String> =
        [(4242, "a\\b"), (4243, "my \\ name"), (4244, "e\\"), (4245, "foo;")].into_iter().map(|(p, n)| (p, n.to_string())).collect();
    assert_eq!(panes, expected);
}

#[test]
fn i1050_4_parse_pane_titles_reads_doubled_backslashes_back_in_the_name() {
    // 名前だけを見る(タイトルの読み方は判断の記録 2 のとおり決めない)
    let out = "4242\ta\\\\b\tsome title\n4243\t日本\\\\語\t\n";
    let panes = parse_pane_titles(out);
    assert_eq!(panes.get(&4242).map(|p| p.session_name.as_str()), Some("a\\b"));
    assert_eq!(panes.get(&4243).map(|p| p.session_name.as_str()), Some("日本\\語"));
    assert_eq!(panes.get(&4242).map(|p| p.title.as_str()), Some("some title"), "a title without `\\` is as it was");
}

// ===========================================================================
// AC5 リモート(純関数と /bin/sh)
// ===========================================================================

/// コマンドの 1 行目(`vl_name=<クォートした名前>`)。
fn name_line(command: &str) -> &str {
    let line = command.lines().next().expect("the command has lines");
    assert!(line.starts_with("vl_name="), "the first line sets vl_name: {line:?}");
    line
}

/// コマンドの 2 行目(`vl_cwd=<クォートしたフォルダ>`)。
fn cwd_line(command: &str) -> &str {
    let line = command.lines().nth(1).expect("the command has a second line");
    assert!(line.starts_with("vl_cwd="), "the second line sets vl_cwd: {line:?}");
    line
}

#[test]
fn i1050_5_remote_new_session_command_escapes_the_trailing_semicolon_of_the_name() {
    for (name, arg) in TRAILING_SEMICOLON_NAMES {
        for launch in [TmuxLaunch::Shell, TmuxLaunch::Claude, TmuxLaunch::Codex] {
            let command = remote_new_session_command(name, "/srv/proj", launch).expect("a name and a folder");
            assert_eq!(name_line(&command), format!("vl_name={}", shell_quote(arg)), "{name:?} ({launch:?})");
        }
    }
    // `#` は sanitize で `-` になった後で(`a#b;` → `a-b;` → `a-b\;`)
    let command = remote_new_session_command("a#b;", "/srv/proj", TmuxLaunch::Shell).unwrap();
    assert_eq!(name_line(&command), format!("vl_name={}", shell_quote("a-b\\;")));
}

#[test]
fn i1050_5_remote_new_session_command_escapes_the_trailing_semicolon_of_the_folder() {
    let cases = [("/home/me/x;", "/home/me/x\\;"), ("/home/me/a#;", "/home/me/a##\\;"), ("/home/me/it's;", "/home/me/it's\\;")];
    for (path, arg) in cases {
        let command = remote_new_session_command("work", path, TmuxLaunch::Shell).expect("a name and a folder");
        assert_eq!(cwd_line(&command), format!("vl_cwd={}", shell_quote(arg)), "{path:?}");
        assert_eq!(name_line(&command), format!("vl_name={}", shell_quote("work")), "the name line is unchanged");
    }
}

/// 偽の tmux(acceptance_req108.rs と同じ): 受けた引数を 1 語ずつ NUL で区切って `$HOME/calls` に足し、1 回の終わりに `\x1e` の
/// 1 語を足す。`new-session` には `$42` と答える。
const RECORDING_TMUX: &str = r#"#!/bin/sh
for vl_a in "$@"; do printf '%s\0' "$vl_a" >> "$HOME/calls"; done
printf '\036\0' >> "$HOME/calls"
[ "$1" = "-u" ] && shift
case "$1" in
  new-session) printf '%s\n' '$42' ;;
  has-session) exit 1 ;;
esac
exit 0
"#;

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// `/bin/sh -c <command>` を偽の tmux(`$HOME/.local/bin`。`.profile` でログインシェルの PATH の先頭)で 1 回。偽の tmux が受けた
/// 呼び出し(先頭の `-u` は外す)。`TMUX_TMPDIR` も一時フォルダ。
fn run_on_recording_remote(command: &str) -> Vec<Vec<String>> {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), RECORDING_TMUX).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    let sock = home.join("sock");
    std::fs::create_dir_all(&sock).unwrap();
    let mut child: Child = Command::new("/bin/sh")
        .arg("-c")
        .arg(command)
        .env_clear()
        .env("HOME", &home)
        .env("ZDOTDIR", &home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &sock)
        .current_dir(&home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        let _ = tx.send(buf);
    });
    let started = Instant::now();
    let mut finished = false;
    while started.elapsed() < Duration::from_secs(20) {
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
    let _ = rx.recv_timeout(Duration::from_secs(3));
    assert!(finished, "the command must finish on its own");
    let raw = std::fs::read(home.join("calls")).unwrap_or_default();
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
    calls
}

fn arg_after<'a>(call: &'a [String], flag: &str) -> Option<&'a str> {
    call.iter().position(|w| w == flag).and_then(|at| call.get(at + 1)).map(String::as_str)
}

#[test]
fn i1050_5_remote_new_session_command_run_by_sh_gives_tmux_the_escaped_words() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("SKIP: no /bin/sh");
        return;
    }
    // (名前, フォルダ, tmux が受ける -s の語, -c の語)。フォルダは一時フォルダの下に本当に作る: 要件111 契約8・19 の後、
    // 作るコマンドは接続先に無いフォルダを断り、tmux を呼ばない(語の期待は変えていない)。
    let cases = [
        ("foo;", "x;", "foo\\;", "x\\;"),
        (";", "notes", "\\;", "notes"),
        ("a\\;", "a;b", "a\\\\;", "a;b"),
        ("a;b", "semi;;", "a;b", "semi;\\;"),
        ("日本;", "日本;", "日本\\;", "日本\\;"),
    ];
    let folders = tempfile::tempdir().unwrap();
    let base = folders.path().to_str().unwrap();
    let mut problems = Vec::new();
    for (name, folder, s_word, c_word) in cases {
        let path = format!("{base}/{folder}");
        let c_word = format!("{base}/{c_word}");
        std::fs::create_dir(&path).unwrap();
        let command = remote_new_session_command(name, &path, TmuxLaunch::Shell).expect("a command");
        let calls = run_on_recording_remote(&command);
        let news: Vec<&Vec<String>> = calls.iter().filter(|c| c.first().is_some_and(|w| w == "new-session")).collect();
        if news.len() != 1 {
            problems.push(format!("{name:?}: one new-session call, got {calls:?}"));
            continue;
        }
        if arg_after(news[0], "-s") != Some(s_word) {
            problems.push(format!("{name:?}: tmux gets {s_word:?} after -s (tmux reads it as {name:?}): {:?}", news[0]));
        }
        if arg_after(news[0], "-c") != Some(c_word.as_str()) {
            problems.push(format!("{path:?}: tmux gets {c_word:?} after -c: {:?}", news[0]));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// リモートの一覧(REMOTE_TMUX_COMMAND の出力)を組む。
fn remote_listing(sessions: &[String]) -> String {
    let mut out = vec![
        "greeting from rc".to_string(),
        REMOTE_TMUX_MARK_BEGIN.to_string(),
        format!("{REMOTE_TMUX_MARK_PATH} /usr/bin/tmux"),
        format!("{REMOTE_TMUX_MARK_HOME} /home/me"),
        REMOTE_TMUX_MARK_SESSIONS_BEGIN.to_string(),
    ];
    out.extend(sessions.iter().cloned());
    out.extend([
        REMOTE_TMUX_MARK_SESSIONS_END.to_string(),
        REMOTE_TMUX_MARK_PANES_BEGIN.to_string(),
        REMOTE_TMUX_MARK_PANES_END.to_string(),
        REMOTE_TMUX_MARK_END.to_string(),
    ]);
    out.join("\n") + "\n"
}

#[test]
fn i1050_5_parse_remote_tmux_output_reads_doubled_backslashes_back() {
    let lines = vec![
        "$1\ta\\\\b\t/home/me\t0\t1".to_string(),
        "$2\te\\\\\t/home/me\t0\t1".to_string(),
        "$3\ta\\\\;\t/home/me\t0\t1".to_string(),
        "$4\tfoo;\t/home/me/x;\t0\t1".to_string(),
        "$5\tplain\t/home/me\t1\t2".to_string(),
    ];
    let read = parse_remote_tmux_output(&remote_listing(&lines)).unwrap_or_else(|e| panic!("{e:?}"));
    let names: Vec<(&str, &str)> = read.sessions.iter().map(|s| (s.id.as_str(), s.name.as_str())).collect();
    assert_eq!(names, vec![("$1", "a\\b"), ("$2", "e\\"), ("$3", "a\\;"), ("$4", "foo;"), ("$5", "plain")]);
    assert_eq!(read.sessions[3].path, PathBuf::from("/home/me/x;"));
}

// ===========================================================================
// AC6 既存の入力は変わらない(純関数)
// ===========================================================================

#[test]
fn i1050_6_names_and_folders_not_ending_in_a_semicolon_are_passed_as_before() {
    let cwd = Path::new("/Users/me/work/proj");
    for name in PLAIN_NAMES {
        assert_eq!(new_session_args(name, cwd), expected_new_session(name, "/Users/me/work/proj"), "{name:?}");
        assert_eq!(rename_session_args("$4", name), s(&["rename-session", "-t", "$4", name]), "{name:?}");
        assert_eq!(
            new_session_args_for(name, cwd, TmuxLaunch::Claude),
            expected_new_session_for_claude(name, name, "/Users/me/work/proj"),
            "{name:?}"
        );
    }
    for cwd in ["/r/a;b", "/srv/proj", "/r/;x", "/r/back\\slash", "/r/e\\", "/Users/me/日本語 メモ"] {
        assert_eq!(new_session_args("work", Path::new(cwd)), expected_new_session("work", cwd), "{cwd:?}");
    }
    // Issue #1045 の `#` → `##` はそのまま
    assert_eq!(new_session_args("work", Path::new("/r/a#b")), expected_new_session("work", "/r/a##b"));
}

#[test]
fn i1050_6_answers_without_doubled_backslashes_are_read_as_before() {
    let out = "$4\tvellis\t/Users/t/p\t1\t1764900000\n$5\ta;b\t/x\t0\t1\n$6\tfoo;\t/y;\t0\t1\n$7\t日本 語\t/z\t0\t1\n";
    let names: Vec<String> = parse_list_sessions(out).into_iter().map(|s| s.name).collect();
    assert_eq!(names, s(&["vellis", "a;b", "foo;", "日本 語"]));
    assert_eq!(parse_list_sessions(out)[2].path, PathBuf::from("/y;"));
    let panes = parse_pane_sessions("4242 coo\n4243 my session name\n");
    assert_eq!(panes.get(&4243).map(String::as_str), Some("my session name"));
    assert!(parse_pane_sessions("4246 \n").is_empty(), "a line with no name is still skipped");
    let titles = parse_pane_titles("4242\tcoo\ta\ttitle\twith tabs\n");
    assert_eq!(titles.get(&4242).map(|p| (p.session_name.as_str(), p.title.as_str())), Some(("coo", "a\ttitle\twith tabs")));
}

#[test]
fn i1050_6_remote_names_and_folders_not_ending_in_a_semicolon_are_as_before() {
    for name in ["work", "a;b", "a\\b", "日本\\語", "it's"] {
        let command = remote_new_session_command(name, "/srv/proj", TmuxLaunch::Shell).unwrap();
        assert_eq!(name_line(&command), format!("vl_name={}", shell_quote(name)), "{name:?}");
    }
    for path in ["/srv/proj", "/home/me/a;b", "/home/me/back\\slash", "~"] {
        let command = remote_new_session_command("work", path, TmuxLaunch::Shell).unwrap();
        assert_eq!(cwd_line(&command), format!("vl_cwd={}", shell_quote(path)), "{path:?}");
    }
    for raw in ["", "#", "..."] {
        assert_eq!(remote_new_session_command(raw, "/srv/proj", TmuxLaunch::Shell), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()), "{raw:?}");
    }
}

#[test]
fn i1050_6_send_line_args_and_the_empty_name_are_unchanged() {
    // send_line_args(`-l`)は文字をそのまま(要件113 の /rename の道は claude_rename.rs が自分でエスケープする)
    assert_eq!(
        send_line_args("%3", "echo a;"),
        vec![s(&["send-keys", "-t", "%3", "-l", "echo a;"]), s(&["send-keys", "-t", "%3", "Enter"])]
    );
    // sanitize_tmux_session_name は変えない(`;`・`\` を残す)
    for name in [";", "foo;", "a\\b", "a\\;", "e\\", "日本;"] {
        assert_eq!(sanitize_tmux_session_name(name).as_deref(), Some(name), "{name:?}");
    }
    assert_eq!(sanitize_tmux_session_name("\\#;").as_deref(), Some("\\-;"));
    assert_eq!(sanitize_tmux_session_name("a#b;").as_deref(), Some("a-b;"));
    assert_eq!(sanitize_tmux_session_name(""), None);
    assert_eq!(default_tmux_session_name("a\\b", &[]), "a\\b");
    assert_eq!(default_tmux_session_name("foo;", &[]), "foo;");
}

// ===========================================================================
// 実際の tmux(使い捨てのサーバー)
// ===========================================================================

fn tmux_path() -> Option<PathBuf> {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file())
}

fn tmux_or_skip(test: &str) -> Option<PathBuf> {
    let Some(path) = tmux_path() else {
        eprintln!("SKIP {test}: tmux is not installed ({TMUX_FALLBACK_PATHS:?})");
        return None;
    };
    let ok = Command::new(&path).arg("-V").stdin(Stdio::null()).output().is_ok_and(|o| o.status.success());
    if !ok {
        eprintln!("SKIP {test}: tmux -V does not run");
        return None;
    }
    Some(path)
}

/// 存在すれば canonicalize したもの(/tmp と /private/tmp・/var と /private/var の違いを吸収する)。
fn place(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

/// 試験用のサーバーと一時フォルダ。Drop で kill-server・自分のソケットのファイルと一時フォルダの削除
/// (由谷の既定のサーバー・既定のソケット `default` には触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
    dir: PathBuf,
}

impl TestServer {
    fn new(path: &Path, name: &str) -> Self {
        let socket = format!("issue1050-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(path.to_path_buf(), Some(socket.clone()));
        assert_eq!(client.socket(), Some(socket.as_str()));
        let dir = std::env::temp_dir().join(format!("vellis-issue1050-{}-{}", std::process::id(), name));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("make the test folder");
        let server = Self { client, socket, dir };
        // 名前の無い道でサーバーを始めておく(どの試験も、ほかのセッションがあるときの名前の引き方を見る)
        server.ok(&s(&["new-session", "-d", "-s", "boot"]));
        server
    }

    /// `TmuxClient` と同じ `-u -L <socket> -f /dev/null` で、試験用の一時フォルダを今のフォルダにして tmux を直に動かす。
    fn raw(&self, args: &[String]) -> Output {
        Command::new(self.client.path())
            .arg("-u")
            .args(["-L", self.socket.as_str(), "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .envs(tmux_clean_env())
            .current_dir(&self.dir)
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    /// 成功を求めて標準出力(最後の改行を除く)。
    fn ok(&self, args: &[String]) -> String {
        let out = self.raw(args);
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim_end_matches('\n').to_string()
    }

    fn show(&self, id: &str, format: &str) -> String {
        self.ok(&s(&["display-message", "-p", "-t", id, format]))
    }

    /// list_sessions の (id, 名前)。
    fn listed(&self) -> Vec<(String, String)> {
        self.client.list_sessions().expect("list sessions on the test socket").into_iter().map(|s| (s.id, s.name)).collect()
    }

    fn name_of(&self, id: &str) -> Option<String> {
        self.listed().into_iter().find(|(i, _)| i == id).map(|(_, n)| n)
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("issue1050-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// 作る・改名する道で使う名前(どれも sanitize を通っても変わらない)。`#` を含むものは sanitize の後の形で(判断の記録 3)。
const REAL_NAMES: [&str; 13] =
    ["foo;", "foo;;", "a;b", "a;b;", ";", "a\\b", "a\\\\b", "e\\", "a\\;", "日本;", "日本\\語", "a-b;", "\\-;"];

#[test]
fn i1050_2_real_tmux_new_session_lists_and_finds_the_name_as_given() {
    let Some(path) = tmux_or_skip("i1050_2_real_tmux_new_session_lists_and_finds_the_name_as_given") else { return };
    let server = TestServer::new(&path, "new");
    let mut problems = Vec::new();
    for name in REAL_NAMES {
        assert_eq!(sanitize_tmux_session_name(name).as_deref(), Some(name), "test setup: {name:?} is a name the panel keeps");
        let id = match server.client.new_session(name, &server.dir) {
            Ok(id) => id,
            Err(e) => {
                problems.push(format!("{name:?}: tmux does not make the session: {e}"));
                continue;
            }
        };
        let listed = server.name_of(&id);
        if listed.as_deref() != Some(name) {
            problems.push(format!("{name:?}: list_sessions names it {listed:?}"));
        }
        match server.client.session_id_by_name(name) {
            Ok(Some(found)) if found == id => {}
            other => problems.push(format!("{name:?}: session_id_by_name gives {other:?}, not {id}")),
        }
    }
    assert!(problems.is_empty(), "{}\n(all: {:?})", problems.join("\n"), server.listed());
}

#[test]
fn i1050_2_real_tmux_create_session_lists_the_name_as_given() {
    // 窓の + の道(create_session → new_session_launch)。Shell は何も打たない(判断の記録 4)。
    let Some(path) = tmux_or_skip("i1050_2_real_tmux_create_session_lists_the_name_as_given") else { return };
    let server = TestServer::new(&path, "create");
    let mut problems = Vec::new();
    for name in ["foo;", ";", "a\\b", "a\\;", "日本;"] {
        match server.client.create_session(name, &server.dir, TmuxLaunch::Shell) {
            Ok(id) => {
                let listed = server.name_of(&id);
                if listed.as_deref() != Some(name) {
                    problems.push(format!("{name:?}: list_sessions names it {listed:?}"));
                }
                if server.client.session_id_by_name(name).ok().flatten().as_deref() != Some(id.as_str()) {
                    problems.push(format!("{name:?}: session_id_by_name does not find {id}"));
                }
            }
            Err(e) => problems.push(format!("{name:?}: create_session fails: {e}")),
        }
    }
    assert!(problems.is_empty(), "{}\n(all: {:?})", problems.join("\n"), server.listed());
}

#[test]
fn i1050_2_real_tmux_starts_in_a_folder_ending_in_a_semicolon() {
    let Some(path) = tmux_or_skip("i1050_2_real_tmux_starts_in_a_folder_ending_in_a_semicolon") else { return };
    let server = TestServer::new(&path, "cwd");
    let folders = [server.dir.join("x;"), server.dir.join("semi;;"), server.dir.join("a#;")];
    for (n, folder) in folders.iter().enumerate() {
        std::fs::create_dir_all(folder).expect("make the folder");
        let name = format!("cwd-{n}");
        let id = server.client.new_session(&name, folder).unwrap_or_else(|e| panic!("{folder:?}: tmux makes the session: {e}"));
        assert_eq!(server.name_of(&id).as_deref(), Some(name.as_str()), "{folder:?}: the name is as given");
        let session_path = server.show(&id, "#{session_path}");
        assert_eq!(place(Path::new(&session_path)), place(folder), "{folder:?}: tmux keeps the start folder as written ({session_path:?})");
    }
    // 名前と開始のフォルダの両方が `;` で終わる
    let id = server.client.new_session("both;", &folders[0]).expect("tmux makes the session");
    assert_eq!(server.name_of(&id).as_deref(), Some("both;"));
    assert_eq!(place(Path::new(&server.show(&id, "#{session_path}"))), place(&folders[0]));
}

#[test]
fn i1050_2_real_tmux_claude_environment_holds_the_name_as_given() {
    // 要件113 判断 15 の `-e VELLIS_CLAUDE_NAME=<name>`。claude は動かさず、引数を直に動かして環境の値を見る(判断の記録 4)。
    let Some(path) = tmux_or_skip("i1050_2_real_tmux_claude_environment_holds_the_name_as_given") else { return };
    let server = TestServer::new(&path, "env");
    let folder = server.dir.join("x;");
    std::fs::create_dir_all(&folder).unwrap();
    let mut problems = Vec::new();
    for name in ["foo;", "foo;;", ";", "a\\;", "a;b", "a\\b"] {
        let out = server.raw(&new_session_args_for(name, &folder, TmuxLaunch::Claude));
        if !out.status.success() {
            problems.push(format!("{name:?}: new-session -e fails: {}", String::from_utf8_lossy(&out.stderr).trim()));
            continue;
        }
        let id = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let env = server.ok(&s(&["show-environment", "-t", &id, "VELLIS_CLAUDE_NAME"]));
        if env != format!("VELLIS_CLAUDE_NAME={name}") {
            problems.push(format!("{name:?}: the session's environment holds {env:?}"));
        }
        if server.name_of(&id).as_deref() != Some(name) {
            problems.push(format!("{name:?}: list_sessions names it {:?}", server.name_of(&id)));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

#[test]
fn i1050_2_real_tmux_end_session_finds_the_name() {
    let Some(path) = tmux_or_skip("i1050_2_real_tmux_end_session_finds_the_name") else { return };
    let server = TestServer::new(&path, "end");
    for name in ["a\\b", "foo;", "e\\"] {
        let id = server.client.new_session(name, &server.dir).unwrap_or_else(|e| panic!("{name:?}: {e}"));
        assert_eq!(server.client.end_session(name), Ok(()), "{name:?}: the session is found by its name and ended");
        assert!(!server.listed().iter().any(|(i, _)| *i == id), "{name:?}: {id} is gone");
    }
    assert_eq!(server.client.end_session("a\\b"), Err(session_gone_message("a\\b")), "gone: the app's message");
}

#[test]
fn i1050_2_real_tmux_default_name_counts_the_listed_names_as_given() {
    // パネルの既定の名前は、list_sessions の名前と重なれば -2(要件95 契約5 の 1)。重なりはアプリの中の名前で見る。
    let Some(path) = tmux_or_skip("i1050_2_real_tmux_default_name_counts_the_listed_names_as_given") else { return };
    let server = TestServer::new(&path, "default");
    for name in ["a\\b", "foo;"] {
        server.client.new_session(name, &server.dir).unwrap_or_else(|e| panic!("{name:?}: {e}"));
    }
    let names: Vec<String> = server.listed().into_iter().map(|(_, n)| n).collect();
    let existing: Vec<&str> = names.iter().map(String::as_str).collect();
    assert_eq!(default_tmux_session_name("a\\b", &existing), "a\\b-2", "listed: {existing:?}");
    assert_eq!(default_tmux_session_name("foo;", &existing), "foo;-2", "listed: {existing:?}");
}

#[test]
fn i1050_3_real_tmux_rename_gives_back_the_name_tmux_lists() {
    let Some(path) = tmux_or_skip("i1050_3_real_tmux_rename_gives_back_the_name_tmux_lists") else { return };
    let server = TestServer::new(&path, "rename");
    let mut problems = Vec::new();
    // (頼む名前, 期待の名前 = sanitize の後)
    let mut cases: Vec<(&str, &str)> = REAL_NAMES.iter().map(|n| (*n, *n)).collect();
    // `#`・空白は sanitize で `-` になってから(REAL_NAMES と重ならない名前で)
    cases.extend([("c#d;", "c-d;"), ("\\#x;", "\\-x;"), ("x y;", "x-y;")]);
    for (n, (requested, expected)) in cases.into_iter().enumerate() {
        let from = format!("r-{n}");
        let id = server.client.new_session(&from, &server.dir).expect("tmux makes the session");
        let to = match server.client.rename_session_by_name(&from, requested) {
            Ok(to) => to,
            Err(e) => {
                problems.push(format!("{requested:?}: rename fails: {e}"));
                continue;
            }
        };
        if to != expected {
            problems.push(format!("{requested:?}: the name given back is {to:?}, not {expected:?}"));
        }
        let listed = server.name_of(&id);
        if listed.as_deref() != Some(to.as_str()) {
            problems.push(format!("{requested:?}: given back {to:?} but tmux lists {listed:?}"));
        }
        if server.client.session_id_by_name(&to).ok().flatten().as_deref() != Some(id.as_str()) {
            problems.push(format!("{requested:?}: session_id_by_name({to:?}) does not find {id}"));
        }
    }
    assert!(problems.is_empty(), "{}\n(all: {:?})", problems.join("\n"), server.listed());
}

#[test]
fn i1050_3_real_tmux_rename_from_an_odd_name_finds_it() {
    // 改名した名前から、さらに改名する(今の名前を引けること)。最後は普通の名前に戻す。
    let Some(path) = tmux_or_skip("i1050_3_real_tmux_rename_from_an_odd_name_finds_it") else { return };
    let server = TestServer::new(&path, "chain");
    let id = server.client.new_session("start", &server.dir).expect("tmux makes the session");
    let mut current = "start".to_string();
    for next in ["a\\b", "foo;", "a\\;", ";", "日本\\語", "e\\", "plain"] {
        let to = server.client.rename_session_by_name(&current, next).unwrap_or_else(|e| panic!("{current:?} → {next:?}: {e}"));
        assert_eq!(to, next, "{current:?} → {next:?}");
        assert_eq!(server.name_of(&id).as_deref(), Some(next), "{current:?} → {next:?}: tmux lists it");
        current = to;
    }
    // 同じ名前への改名は tmux に何も送らない(今のまま)
    assert_eq!(server.client.rename_session_by_name("plain", "plain"), Ok("plain".to_string()));
}

#[test]
fn i1050_3_real_tmux_rename_onto_a_taken_odd_name_is_refused_with_the_app_message() {
    let Some(path) = tmux_or_skip("i1050_3_real_tmux_rename_onto_a_taken_odd_name_is_refused_with_the_app_message") else { return };
    let server = TestServer::new(&path, "taken");
    for (n, taken) in ["a\\b", "foo;", "a\\;"].into_iter().enumerate() {
        server.client.new_session(taken, &server.dir).unwrap_or_else(|e| panic!("{taken:?}: {e}"));
        let other = format!("other-{n}");
        server.client.new_session(&other, &server.dir).expect("tmux makes the session");
        assert_eq!(
            server.client.rename_session_by_name(&other, taken),
            Err(session_exists_message(taken)),
            "{taken:?}: the overlap is found before tmux is asked"
        );
        assert!(server.listed().iter().any(|(_, name)| *name == other), "{other} keeps its name");
    }
}

#[test]
fn i1050_4_real_tmux_pane_listings_give_the_names_as_given() {
    let Some(path) = tmux_or_skip("i1050_4_real_tmux_pane_listings_give_the_names_as_given") else { return };
    let server = TestServer::new(&path, "panes");
    let names = ["a\\b", "a\\\\b", "foo;", "a\\;", "日本\\語"];
    let mut by_pid: HashMap<i32, &str> = HashMap::new();
    for name in names {
        let id = server.client.new_session(name, &server.dir).unwrap_or_else(|e| panic!("{name:?}: {e}"));
        let pid: i32 = server.show(&id, "#{pane_pid}").parse().expect("a pane pid");
        by_pid.insert(pid, name);
    }
    let sessions = server.client.list_pane_sessions().expect("list_pane_sessions");
    let titles = server.client.list_pane_titles().expect("list_pane_titles");
    let mut problems = Vec::new();
    for (pid, name) in &by_pid {
        if sessions.get(pid).map(String::as_str) != Some(*name) {
            problems.push(format!("list_pane_sessions: pane {pid} of {name:?} gives {:?}", sessions.get(pid)));
        }
        if titles.get(pid).map(|t| t.session_name.as_str()) != Some(*name) {
            problems.push(format!("list_pane_titles: pane {pid} of {name:?} gives {:?}", titles.get(pid).map(|t| &t.session_name)));
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

// ===========================================================================
// AC5 リモート(本物の tmux を試験用の TMUX_TMPDIR で・acceptance_issue1045.rs の FakeRemote と同じ作り)
// ===========================================================================

/// リモートの代わりの一時の HOME。`$HOME/.local/bin/tmux` は本物の tmux を `-f /dev/null` で呼ぶ包み(PATH には入れない。
/// `.profile` でログインシェルの PATH の先頭)。`TMUX_TMPDIR` は `$HOME/s` なので、由谷の既定のサーバーに届かない。
struct FakeRemote {
    tmux: PathBuf,
    home: PathBuf,
    sock: PathBuf,
    _dir: tempfile::TempDir,
}

impl FakeRemote {
    fn new(tmux: &Path) -> Self {
        let dir = tempfile::Builder::new().prefix("v1050").tempdir().expect("make the remote's home");
        let home = dir.path().canonicalize().unwrap();
        let bin = home.join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        let wrapper = format!("#!/bin/sh\nexec {} -f /dev/null \"$@\"\n", shell_quote(&tmux.to_string_lossy()));
        std::fs::write(bin.join("tmux"), wrapper).unwrap();
        make_executable(&bin.join("tmux"));
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        let sock = home.join("s");
        std::fs::create_dir_all(&sock).unwrap();
        Self { tmux: tmux.to_path_buf(), home, sock, _dir: dir }
    }

    fn tmux(&self, args: &[&str]) -> Output {
        Command::new(&self.tmux)
            .args(["-u", "-f", "/dev/null"])
            .args(args)
            .env_clear()
            .env("HOME", &self.home)
            .env("PATH", "/usr/bin:/bin")
            .env("TMUX_TMPDIR", &self.sock)
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .output()
            .expect("run tmux")
    }

    /// `/bin/sh -c <command>` の 1 回(sshd 無し)の標準出力。自分で終わらなければ落とす。
    fn run(&self, command: &str) -> String {
        let mut child = Command::new("/bin/sh")
            .arg("-c")
            .arg(command)
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", &self.sock)
            .env("VELLIS_TMUX_WATCHDOG_SECS", "10")
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn /bin/sh");
        let mut stdout = child.stdout.take().unwrap();
        let reader = std::thread::spawn(move || {
            let mut buf = String::new();
            let _ = stdout.read_to_string(&mut buf);
            buf
        });
        let deadline = Instant::now() + Duration::from_secs(30);
        let finished = loop {
            if child.try_wait().unwrap().is_some() {
                break true;
            }
            if Instant::now() >= deadline {
                let _ = child.kill();
                break false;
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        let _ = child.wait();
        assert!(finished, "the command must finish on its own");
        reader.join().unwrap()
    }
}

impl Drop for FakeRemote {
    fn drop(&mut self) {
        let _ = self.tmux(&["kill-server"]);
    }
}

#[test]
fn i1050_5_remote_real_tmux_makes_and_lists_the_names_as_given() {
    let Some(path) = tmux_or_skip("i1050_5_remote_real_tmux_makes_and_lists_the_names_as_given") else { return };
    if !Path::new("/bin/sh").exists() {
        eprintln!("SKIP: no /bin/sh");
        return;
    }
    let remote = FakeRemote::new(&path);
    let semi_folder = remote.home.join("x;");
    std::fs::create_dir_all(&semi_folder).unwrap();
    let semi_written = semi_folder.to_str().expect("a UTF-8 path").to_string();
    let home_written = remote.home.to_str().expect("a UTF-8 path").to_string();
    // (頼む名前, 期待の名前, フォルダ)
    let cases = [
        ("foo;", "foo;", semi_written.as_str()),
        (";", ";", home_written.as_str()),
        ("a\\b", "a\\b", home_written.as_str()),
        ("a\\;", "a\\;", semi_written.as_str()),
        ("日本\\語", "日本\\語", home_written.as_str()),
        ("a#b;", "a-b;", home_written.as_str()),
    ];
    let mut made: Vec<(String, &str, &str)> = Vec::new();
    let mut problems = Vec::new();
    for (requested, expected, folder) in cases {
        let command = remote_new_session_command(requested, folder, TmuxLaunch::Shell).expect("a command");
        let stdout = remote.run(&command);
        match parse_remote_tmux_run(&stdout) {
            Ok(RemoteTmuxRun::Done { session: Some(id) }) => made.push((id, expected, folder)),
            other => problems.push(format!("{requested:?}: tmux makes the session ({other:?}; stdout {stdout:?})")),
        }
    }
    let listing = remote.run(REMOTE_TMUX_COMMAND);
    let read = parse_remote_tmux_output(&listing).unwrap_or_else(|e| panic!("the listing is read: {e:?}\n{listing}"));
    for (id, expected, folder) in &made {
        match read.sessions.iter().find(|s| s.id == *id) {
            Some(session) => {
                if session.name != *expected {
                    problems.push(format!("{id}: the remote listing names it {:?}, not {expected:?}", session.name));
                }
                if place(&session.path) != place(Path::new(folder)) {
                    problems.push(format!("{id}: started in {:?}, not {folder:?}", session.path));
                }
            }
            None => problems.push(format!("{id} ({expected:?}) is not in the remote listing: {:?}", read.sessions)),
        }
    }
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}
