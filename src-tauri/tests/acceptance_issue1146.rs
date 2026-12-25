//! Issue #1146(不具合): SSH マシンの tmux に 256 バイトを超える名前のセッションが 1 つあると、そのマシンの一覧と接続がすべてできなくなる。
//! 受け入れテスト。正本= Issue #1146 の本文と判断の記録。出力の形と読み方のほかの決まりは要件98 のまま(`acceptance_req98b.rs` の ac98_8)。
//!
//! 判定するもの:
//! - 名前の長さだけが上限を超え、ほかは正しいセッションの行は、そのセッションとそのペインだけが読みから外れ、ほかは読める(`skips_`)
//! - 読めるセッションが 1 つも残らないときは `Unreadable`(`still_`)
//! - 上限(256 バイト)は変えない。長い名前でも、ほかに誤りのある行・外すセッションの壊れたペインの行は、全体が `Unreadable`(`still_`)
//! - 外した行も、セッションの数・ペインの数・出力の大きさの上限に数える(上限ちょうど= `skips_`、1 つ超え= `still_`)
//!
//! 赤の源(実装の前): `parse_remote_tmux_output` が、長い名前の行 1 つで全体を `Unreadable` にする(`skips_` で始まるテストが赤)。
//! `still_` で始まるテストは、直す前から緑で、直したあとも緑のままであることを見る。

use std::collections::HashMap;
use std::path::PathBuf;

use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::tmux::remote::{
    build_remote_rows, parse_remote_tmux_output, RemoteTmuxRead, REMOTE_TMUX_MARK_BEGIN, REMOTE_TMUX_MARK_END,
    REMOTE_TMUX_MARK_HOME, REMOTE_TMUX_MARK_PANES_BEGIN, REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_PATH,
    REMOTE_TMUX_MARK_SESSIONS_BEGIN, REMOTE_TMUX_MARK_SESSIONS_END, REMOTE_TMUX_MAX_PANES, REMOTE_TMUX_MAX_SESSIONS,
    REMOTE_TMUX_OUTPUT_MAX_BYTES,
};
use vellis_lib::tmux::{TmuxPaneInfo, TmuxSessionInfo};

/// 名前の上限(バイト)。Issue #1146 で変えない。
const NAME_MAX: usize = 256;

// ---------------------------------------------------------------------------
// 出力の作り方(acceptance_req98b.rs と同じ形)
// ---------------------------------------------------------------------------

fn session_line(id: &str, name: &str, path: &str, attached: u32, activity: i64) -> String {
    format!("{id}\t{name}\t{path}\t{attached}\t{activity}")
}

fn pane_line(id: &str, path: &str, window_active: bool, pane_active: bool, title: &str) -> String {
    format!("{id}\t{path}\t{}\t{}\t{title}", u8::from(window_active), u8::from(pane_active))
}

fn output(sessions: &[String], panes: &[String]) -> String {
    let section = |lines: &[String]| lines.iter().map(|l| format!("{l}\n")).collect::<String>();
    format!(
        "Welcome to the remote host\n{REMOTE_TMUX_MARK_BEGIN}\n{REMOTE_TMUX_MARK_PATH} /usr/bin/tmux\n{REMOTE_TMUX_MARK_HOME} /home/alice\n\
         {REMOTE_TMUX_MARK_SESSIONS_BEGIN}\n{}{REMOTE_TMUX_MARK_SESSIONS_END}\n\
         {REMOTE_TMUX_MARK_PANES_BEGIN}\n{}{REMOTE_TMUX_MARK_PANES_END}\n{REMOTE_TMUX_MARK_END}\nlogout\n",
        section(sessions),
        section(panes),
    )
}

/// 上限を 1 バイトだけ超える、ほかは正しい名前。
fn long_name() -> String {
    "x".repeat(NAME_MAX + 1)
}

fn read_ok(text: &str, what: &str) -> RemoteTmuxRead {
    parse_remote_tmux_output(text).unwrap_or_else(|e| panic!("{what}: must be read, got {e:?}"))
}

fn unreadable(text: &str, what: &str) {
    match parse_remote_tmux_output(text) {
        Err(RemoteFailure::Unreadable(_)) => {}
        other => panic!("{what}: must be Unreadable, got {other:?}"),
    }
}

fn info(id: &str, name: &str, path: &str, attached: u32, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: PathBuf::from(path), attached, activity }
}

fn pane(session_id: &str, path: &str, title: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: PathBuf::from(path), title: title.into(), active }
}

fn ids(read: &RemoteTmuxRead) -> Vec<&str> {
    read.sessions.iter().map(|s| s.id.as_str()).collect()
}

// ---------------------------------------------------------------------------
// 長い名前のセッションだけを外して、ほかは読む
// ---------------------------------------------------------------------------

/// Issue の再現: 正しいセッションの間に長い名前のものが 1 つ。ほかのセッション・ペイン・tmux のパス・ホームはそのまま読める。
#[test]
fn skips_only_the_session_with_a_too_long_name_and_its_panes() {
    let read = read_ok(
        &output(
            &[
                session_line("$1", "main", "/home/alice/app", 1, 1_000),
                session_line("$2", &long_name(), "/home/alice/long", 1, 950),
                session_line("$21", "日本語", "/srv/data", 0, 800),
            ],
            &[
                pane_line("$1", "/home/alice/app/src", true, true, "vim\tmain.rs"),
                pane_line("$2", "/home/alice/long", true, true, "claude"),
                pane_line("$1", "/home/alice/app", true, false, "zsh"),
                pane_line("$2", "/home/alice/long/sub", false, true, "zsh"),
                pane_line("$21", "", true, true, ""),
            ],
        ),
        "one long name among good sessions",
    );
    assert_eq!(
        read,
        RemoteTmuxRead {
            tmux_path: Some("/usr/bin/tmux".into()),
            home: Some("/home/alice".into()),
            sessions: vec![info("$1", "main", "/home/alice/app", 1, 1_000), info("$21", "日本語", "/srv/data", 0, 800)],
            panes: vec![
                pane("$1", "/home/alice/app/src", "vim\tmain.rs", true),
                pane("$1", "/home/alice/app", "zsh", false),
                pane("$21", "", "", true),
            ],
        }
    );
}

/// 長い名前の行がどこにあっても、いくつあっても、どれだけ長くても、残りは読める。
#[test]
fn skips_too_long_names_wherever_and_however_many_they_are() {
    let long = |id: &str| session_line(id, &long_name(), "/h", 0, 1);
    let good = |id: &str| session_line(id, "ok", "/h", 0, 1);
    for (what, sessions, expected) in [
        ("first", vec![long("$1"), good("$2"), good("$3")], vec!["$2", "$3"]),
        ("last", vec![good("$1"), good("$2"), long("$3")], vec!["$1", "$2"]),
        ("two of three", vec![long("$1"), good("$2"), long("$3")], vec!["$2"]),
        ("a name of 10,000 bytes", vec![good("$1"), session_line("$2", &"y".repeat(10_000), "/h", 0, 1)], vec!["$1"]),
        ("an empty session path is still a good line", vec![good("$1"), session_line("$2", &long_name(), "", 0, 1)], vec!["$1"]),
    ] {
        let panes: Vec<String> = ["$1", "$2", "$3"].iter().map(|id| pane_line(id, "/h", true, true, "")).collect();
        let read = read_ok(&output(&sessions, &panes[..sessions.len()]), what);
        assert_eq!(ids(&read), expected, "{what}: the sessions");
        let pane_ids: Vec<&str> = read.panes.iter().map(|p| p.session_id.as_str()).collect();
        assert_eq!(pane_ids, expected, "{what}: the panes");
    }
}

/// 上限は 256 バイトのまま。文字数ではなくバイト数で数える。
#[test]
fn skips_from_257_bytes_and_reads_256_bytes() {
    let at_limit = "x".repeat(NAME_MAX);
    let at_limit_wide = "é".repeat(NAME_MAX / 2);
    let over_wide = format!("{at_limit_wide}x");
    let over_japanese = "あ".repeat(86);
    assert_eq!((at_limit_wide.len(), over_wide.len(), over_japanese.len()), (256, 257, 258));
    let read = read_ok(
        &output(
            &[
                session_line("$1", &at_limit, "/h", 0, 1),
                session_line("$2", &long_name(), "/h", 0, 1),
                session_line("$3", &at_limit_wide, "/h", 0, 1),
                session_line("$4", &over_wide, "/h", 0, 1),
                session_line("$5", &over_japanese, "/h", 0, 1),
            ],
            &[],
        ),
        "names around the limit",
    );
    assert_eq!(read.sessions, vec![info("$1", &at_limit, "/h", 0, 1), info("$3", &at_limit_wide, "/h", 0, 1)]);
}

/// 画面の一覧の行にも、ほかのセッションがそのまま出る(すべて表示・ルートの下だけ、のどちらでも)。
#[test]
fn skips_the_long_name_in_the_listed_rows() {
    let read = read_ok(
        &output(
            &[
                session_line("$1", "main", "/home/alice/app", 0, 1_000),
                session_line("$2", &long_name(), "/home/alice/app", 0, 950),
                session_line("$3", "other", "/srv/data", 0, 900),
            ],
            &[
                pane_line("$1", "/home/alice/app/src", true, true, "vim"),
                pane_line("$2", "/home/alice/app", true, true, "claude"),
                pane_line("$3", "/srv/data", true, true, "zsh"),
            ],
        ),
        "the listing",
    );
    let listed = |show_all: bool| -> Vec<(String, String)> {
        build_remote_rows(&read, "/home/alice/app", show_all, 2_000, &HashMap::new())
            .into_iter()
            .map(|row| (row.id, row.name))
            .collect()
    };
    let row = |id: &str, name: &str| (id.to_string(), name.to_string());
    assert_eq!(listed(true), vec![row("$1", "main"), row("$3", "other")]);
    assert_eq!(listed(false), vec![row("$1", "main")]);
}

// ---------------------------------------------------------------------------
// 全体が Unreadable のままのもの
// ---------------------------------------------------------------------------

#[test]
fn still_unreadable_when_no_session_is_left_to_read() {
    let long = |id: &str| session_line(id, &long_name(), "/h", 0, 1);
    unreadable(&output(&[long("$1")], &[]), "only one long name");
    unreadable(&output(&[long("$1")], &[pane_line("$1", "/h", true, true, "")]), "only one long name, with its pane");
    unreadable(&output(&[long("$1"), long("$2")], &[]), "only long names");
}

/// セッションが 1 つもない出力は、「読めるものが残らない」ではなく、今までどおり空の一覧。
#[test]
fn still_reads_an_output_without_sessions_as_empty() {
    let read = read_ok(&output(&[], &[]), "no sessions");
    assert!(read.sessions.is_empty() && read.panes.is_empty());
}

#[test]
fn still_unreadable_when_a_long_name_breaks_another_rule() {
    let long = long_name();
    for (what, name) in [
        ("a colon", format!("{long}:")),
        ("a dot", format!("{long}.")),
        ("a colon at the start", format!(":{long}")),
        ("a bell", format!("{long}\u{7}")),
        ("an escape", format!("\u{1b}[0m{long}")),
        ("a DEL", format!("{long}\u{7f}")),
    ] {
        let line = session_line("$2", &name, "/h", 0, 1);
        unreadable(&output(&[session_line("$1", "ok", "/h", 0, 1), line], &[]), &format!("a long name with {what}"));
    }
}

#[test]
fn still_unreadable_when_another_field_of_the_long_line_is_broken() {
    let long = long_name();
    for (what, line) in [
        ("four fields", format!("$2\t{long}\t/h\t0")),
        ("six fields", format!("$2\t{long}\t/h\t0\t1\textra")),
        ("an id without $", session_line("2", &long, "/h", 0, 1)),
        ("an id with letters", session_line("$2x", &long, "/h", 0, 1)),
        ("a bare $", session_line("$", &long, "/h", 0, 1)),
        ("a relative session path", session_line("$2", &long, "srv/x", 0, 1)),
        ("a control character in the path", session_line("$2", &long, "/h/\u{1b}[31m", 0, 1)),
        ("attached not a number", format!("$2\t{long}\t/h\tyes\t1")),
        ("activity not a number", format!("$2\t{long}\t/h\t0\tsoon")),
    ] {
        unreadable(&output(&[session_line("$1", "ok", "/h", 0, 1), line], &[]), &format!("a long name and {what}"));
    }
}

#[test]
fn still_unreadable_when_a_pane_line_of_the_skipped_session_is_broken() {
    let sessions = [session_line("$1", "ok", "/h", 0, 1), session_line("$2", &long_name(), "/h", 0, 1)];
    for (what, line) in [
        ("three fields", "$2\t/h\t1".to_string()),
        ("a window flag that is not 0/1", "$2\t/h\t2\t1\ttitle".to_string()),
        ("a pane flag that is not 0/1", "$2\t/h\t1\tyes\ttitle".to_string()),
        ("a relative pane path", pane_line("$2", "rel/x", true, true, "")),
        ("a control character in the pane path", pane_line("$2", "/h/\u{7}", true, true, "")),
    ] {
        let panes = [pane_line("$1", "/h", true, true, ""), line];
        unreadable(&output(&sessions, &panes), &format!("the skipped session's pane with {what}"));
    }
}

// ---------------------------------------------------------------------------
// 上限の数え方(外した行も数える)
// ---------------------------------------------------------------------------

/// `total` 行のセッション。先頭の `long` 行は長い名前(先に外しても数に残ることを見る)。
fn sessions_with_long(total: usize, long: usize) -> Vec<String> {
    (0..total)
        .map(|i| session_line(&format!("${i}"), &if i < long { long_name() } else { format!("s{i}") }, "/h", 0, 1))
        .collect()
}

/// `$0`(長い名前)のペインが `long` 行、続けて `$1` のペイン。合わせて `total` 行。
fn panes_with_long(total: usize, long: usize) -> Vec<String> {
    (0..total).map(|i| pane_line(if i < long { "$0" } else { "$1" }, "/h", true, true, "")).collect()
}

fn output_within_bytes(sessions: &[String], panes: &[String]) -> String {
    let text = output(sessions, panes);
    assert!(text.len() <= REMOTE_TMUX_OUTPUT_MAX_BYTES, "the fixture itself fits the byte limit ({} bytes)", text.len());
    text
}

#[test]
fn skips_long_names_when_the_counts_are_exactly_at_the_limits() {
    let read = read_ok(&output_within_bytes(&sessions_with_long(REMOTE_TMUX_MAX_SESSIONS, 3), &[]), "256 session lines");
    assert_eq!(read.sessions.len(), REMOTE_TMUX_MAX_SESSIONS - 3);
    let read = read_ok(&output_within_bytes(&sessions_with_long(2, 1), &panes_with_long(REMOTE_TMUX_MAX_PANES, 5)), "1024 pane lines");
    assert_eq!(read.panes.len(), REMOTE_TMUX_MAX_PANES - 5);
}

#[test]
fn still_unreadable_when_skipped_lines_take_the_counts_over_the_limits() {
    unreadable(&output_within_bytes(&sessions_with_long(REMOTE_TMUX_MAX_SESSIONS + 1, 3), &[]), "257 session lines, 3 of them long");
    unreadable(
        &output_within_bytes(&sessions_with_long(2, 1), &panes_with_long(REMOTE_TMUX_MAX_PANES + 1, 5)),
        "1025 pane lines, 5 of them of the skipped session",
    );
}

/// 256 KiB は届いた全部で数える。長い名前の分も入る。
fn output_of_bytes(bytes: usize) -> String {
    let with_name = |len: usize| output(&[session_line("$1", "ok", "/h", 0, 1), session_line("$2", &"x".repeat(len), "/h", 0, 1)], &[]);
    let text = with_name(bytes - with_name(0).len());
    assert_eq!(text.len(), bytes);
    text
}

#[test]
fn skips_a_long_name_when_the_output_is_exactly_at_the_byte_limit() {
    let read = read_ok(&output_of_bytes(REMOTE_TMUX_OUTPUT_MAX_BYTES), "exactly 256 KiB");
    assert_eq!(ids(&read), vec!["$1"]);
}

#[test]
fn still_unreadable_when_a_long_name_takes_the_output_over_the_byte_limit() {
    unreadable(&output_of_bytes(REMOTE_TMUX_OUTPUT_MAX_BYTES + 1), "one byte over 256 KiB");
}
