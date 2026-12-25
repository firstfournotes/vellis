//! Issue #1081(type::bug)— ペインの題に `\` があると 2 つに見え、名前との照合も外れる。
//!
//! 起きていること(Issue のコメントの実測。tmux 3.8a・専用のソケット): tmux は `#{pane_title}` の `\` 1 つを必ず `\\` と書く
//! (`select-pane -T` で付けた題も、OSC 2 で付けた題も)。Vellis はそれをそのまま題として使っている。
//!
//! 正しい振る舞い: tmux の答えの題を読む所で `\\` を `\` に**1 回だけ**読み戻す(#1050 の `unescape_tmux_name` と同じ読み戻し)。
//! 読んだあとの題(表示の行・Background の名前との照合・改名のあとの見張り)は、付けた題そのもの。
//!
//! 受け入れ基準とテストの対応:
//! - AC1 手元の一覧の題(TMUX のパネル・Dashboard の行)
//!   → `i1081_1_parse_list_panes_reads_doubled_backslashes_back_in_the_title`・`i1081_1_the_row_shows_the_title_as_given`・
//!     `i1081_1_the_title_is_read_back_before_it_is_cut`・`i1081_1_real_tmux_the_panel_row_has_the_title_as_given`
//! - AC2 リモートの一覧の題(読み取りは `remote.rs` の `pane_line`。`parse_list_panes` は通らない)
//!   → `i1081_2_the_remote_listing_reads_doubled_backslashes_back_in_the_title`・
//!     `i1081_2_the_remote_title_is_read_back_before_it_is_cut`・`i1081_2_real_tmux_the_remote_listing_has_the_title_as_given`
//! - AC3 `claude agents` の画面の題と Background の名前の照合
//!   → `i1081_3_parse_pane_titles_reads_doubled_backslashes_back_in_the_title`・
//!     `i1081_3_a_background_name_with_a_backslash_is_tied_by_the_pane_title`・
//!     `i1081_3_real_tmux_a_background_name_with_a_backslash_is_tied_to_its_pane`
//! - AC4 改名のあとの題の見張り(#1073)
//!   → `i1081_4_real_tmux_the_word_comes_when_a_name_with_a_backslash_shows`・
//!     `i1081_4_real_tmux_renamed_to_a_part_of_the_old_name_with_a_backslash_waits_for_the_new_name`・
//!     `i1081_4_real_tmux_the_title_before_is_read_the_same_way_as_the_title_after`
//! - AC5 守り(実装の前から緑): `\\` の無い題は今のまま・読んだあとの所でもう一度は戻さない
//!   → `i1081_5_titles_without_doubled_backslashes_are_read_as_before`・`i1081_5_nothing_after_the_read_takes_a_backslash_away_again`
//!
//! **実装の前に赤になる理由**: AC1〜AC3 は、読んだ題に `\\` が残る(期待は `\`)。AC4 は、見張りが `日本\\語` の中に `日本\語` を
//! 見つけられず、5 秒の上限まで待ってから知らせる。
//!
//! 実際の tmux は試験用のソケット(`tmux -L i1081-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。リモートの分は
//! `TMUX_TMPDIR` を一時フォルダにした本物の tmux(sshd なし。acceptance_issue1050.rs の FakeRemote と同じ)。利用者の既定のサーバー・
//! 本物の Claude Code・`~/.claude` には触れない。道具は acceptance_issue1050.rs・acceptance_issue1073.rs・acceptance_req109a.rs の形。
//!
//! ## 判断の記録(test-writer 2026-12-23)
//! 1. 読み戻す関数の名前は決めない(今ある公開の関数だけを呼ぶ。このファイルは実装の前もコンパイルでき、赤は振る舞いの食い違いになる)
//! 2. `claude_rename.rs` の `pane_titles`・`pane_title` は非公開なので、`spawn_follow_claude_rename` を本物の tmux で動かして確かめる
//! 3. `title_shows_name`・`title_shows_new_name`・`clean_pane_title`・Background の照合は、読み戻したあとの題を受け取る(中でもう一度
//!    戻さない)。中で戻すと、`\` が 2 つ続く本当の題・名前が別の名前に化けるため
//! 4. 対になっていない `\`(`\` 1 つのまま書く版の tmux)は変えない(#1050 と同じ)

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::json;

use vellis_lib::agents::attached::{attach_background_clients, read_pane_titles, BackgroundClientsInput, AGENT_VIEW_NAME};
use vellis_lib::agents::claude_cli::{parse_agents_json, BackgroundState, ClaudeSession, SessionKind};
use vellis_lib::agents::process::ProcessFacts;
use vellis_lib::agents::table::{merge_rows, MergeInput, Origin};
use vellis_lib::terminal::shell_quote;
use vellis_lib::tmux::claude_rename::{prompt_input_is_empty, spawn_follow_claude_rename, title_shows_name, title_shows_new_name};
use vellis_lib::tmux::remote::{
    build_remote_rows, parse_remote_tmux_output, REMOTE_TMUX_COMMAND, REMOTE_TMUX_MARK_BEGIN, REMOTE_TMUX_MARK_END,
    REMOTE_TMUX_MARK_HOME, REMOTE_TMUX_MARK_PANES_BEGIN, REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_PATH,
    REMOTE_TMUX_MARK_SESSIONS_BEGIN, REMOTE_TMUX_MARK_SESSIONS_END,
};
use vellis_lib::tmux::{
    build_rows, clean_pane_title, parse_list_panes, parse_list_sessions, parse_pane_titles, tmux_clean_env, TmuxClient, TmuxLaunch,
    TmuxPaneTitle, TITLE_MAX_CHARS, TMUX_FALLBACK_PATHS,
};

const WAIT: Duration = Duration::from_secs(10);
const NOW: u64 = 1_796_600_000_000;

/// (tmux が書く題, 付けた題)。Issue のコメントの実測と、日本語・先頭・末尾・いくつもある形。
const LISTED_TITLES: [(&str, &str); 9] = [
    (r"a\\b", r"a\b"),
    (r"日本\\語", r"日本\語"),
    // `\` が 2 つ続く題は 4 つで書かれる。1 回だけ戻すので 2 つ
    (r"a\\\\b", r"a\\b"),
    (r"日本\\\\語", r"日本\\語"),
    (r"end\\", r"end\"),
    (r"終わり\\", r"終わり\"),
    (r"\\日本語", r"\日本語"),
    // 2 文字の `\t` はタブではない
    (r"x\\ty", r"x\ty"),
    (r"✳ C:\\作業\\メモ", r"✳ C:\作業\メモ"),
];

/// tmux がそのまま書く題(対になった `\` が無い)。
const PLAIN_TITLES: [&str; 8] = ["zsh", "日本 語", "✳ agent-manager", "p;q", "work;", "Alis4.local", r"a\b", r"日本\語"];

/// 末尾を切る長さ(`TITLE_MAX_CHARS`)の境の題。`\` 3 つを頭に置く: (付けた題, 表示)。
fn titles_at_the_limit() -> [(String, String); 2] {
    let slashes = r"\".repeat(3);
    let exact = format!("{slashes}{}", "あ".repeat(TITLE_MAX_CHARS - 3));
    let over = format!("{exact}あ");
    let cut = format!("{slashes}{}…", "あ".repeat(TITLE_MAX_CHARS - 4));
    [(exact.clone(), exact), (over, cut)]
}

/// tmux 3.8a の書き方(`\` 1 つを 2 つに)。
fn as_tmux_writes(title: &str) -> String {
    title.replace('\\', r"\\")
}

/// 手元のパネルの行の題(`tmux_list` と同じ `build_rows`。全部を出す)。セッション名 → 題。
fn local_row_titles(sessions_out: &str, panes_out: &str) -> HashMap<String, Option<String>> {
    let (sessions, panes) = (parse_list_sessions(sessions_out), parse_list_panes(panes_out));
    build_rows(&sessions, &panes, None, Path::new("/nonexistent-home"), 1_800_000_000, true, &HashMap::new())
        .into_iter()
        .map(|r| (r.name, r.title))
        .collect()
}

/// 題 `listed` のペイン 1 つを持つセッション `$1`(`work`)の、手元の行の題。
fn local_row_title(listed: &str) -> Option<String> {
    let rows = local_row_titles("$1\twork\t/tmp\t0\t1764900000\n", &format!("$1\t/tmp\t1\t1\t{listed}\n"));
    rows.get("work").cloned().expect("the session has a row")
}

/// 題 `listed` のペイン 1 つを持つリモートの一覧(`REMOTE_TMUX_COMMAND` の出力の形)。
fn remote_listing(listed: &str) -> String {
    [
        REMOTE_TMUX_MARK_BEGIN.to_string(),
        format!("{REMOTE_TMUX_MARK_PATH} /usr/bin/tmux"),
        format!("{REMOTE_TMUX_MARK_HOME} /home/me"),
        REMOTE_TMUX_MARK_SESSIONS_BEGIN.to_string(),
        "$1\twork\t/home/me\t0\t1".to_string(),
        REMOTE_TMUX_MARK_SESSIONS_END.to_string(),
        REMOTE_TMUX_MARK_PANES_BEGIN.to_string(),
        format!("$1\t/home/me\t1\t1\t{listed}"),
        REMOTE_TMUX_MARK_PANES_END.to_string(),
        REMOTE_TMUX_MARK_END.to_string(),
    ]
    .join("\n")
        + "\n"
}

/// リモートの読み取りの題と、その行の題。
fn remote_titles(listed: &str) -> (String, Option<String>) {
    let read = parse_remote_tmux_output(&remote_listing(listed)).unwrap_or_else(|e| panic!("{listed:?}: the listing is read: {e:?}"));
    let rows = build_remote_rows(&read, "/home/me", true, 1000, &HashMap::new());
    assert_eq!((read.panes.len(), rows.len()), (1, 1), "{listed:?}: one pane, one row");
    (read.panes[0].title.clone(), rows[0].title.clone())
}

fn assert_no_problems(problems: Vec<String>) {
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

// ===========================================================================
// AC1 手元の一覧の題(純関数)
// ===========================================================================

#[test]
fn i1081_1_parse_list_panes_reads_doubled_backslashes_back_in_the_title() {
    let mut problems = Vec::new();
    for (listed, title) in LISTED_TITLES {
        let panes = parse_list_panes(&format!("$1\t/tmp\t1\t1\t{listed}\n"));
        assert_eq!(panes.len(), 1, "{listed:?}: the line is read");
        if panes[0].title != title {
            problems.push(format!("tmux writes {listed:?}: the title is {title:?}, got {:?}", panes[0].title));
        }
    }
    // 題の中のタブはそのまま
    let panes = parse_list_panes("$1\t/tmp\t1\t1\t日本\\\\語\twith\ttabs\n");
    if panes[0].title != "日本\\語\twith\ttabs" {
        problems.push(format!("a title with tabs: got {:?}", panes[0].title));
    }
    assert_no_problems(problems);
}

#[test]
fn i1081_1_the_row_shows_the_title_as_given() {
    let mut problems = Vec::new();
    for (listed, title) in LISTED_TITLES {
        let shown = local_row_title(listed);
        if shown.as_deref() != Some(title) {
            problems.push(format!("tmux writes {listed:?}: the row shows {title:?}, got {shown:?}"));
        }
    }
    assert_no_problems(problems);
}

#[test]
fn i1081_1_the_title_is_read_back_before_it_is_cut() {
    for (title, shown) in titles_at_the_limit() {
        assert_eq!(
            local_row_title(&as_tmux_writes(&title)).as_deref(),
            Some(shown.as_str()),
            "a title of {} characters: the limit ({TITLE_MAX_CHARS}) counts the title as given, not tmux's doubled `\\`",
            title.chars().count()
        );
    }
}

// ===========================================================================
// AC2 リモートの一覧の題(純関数)
// ===========================================================================

#[test]
fn i1081_2_the_remote_listing_reads_doubled_backslashes_back_in_the_title() {
    let mut problems = Vec::new();
    for (listed, title) in LISTED_TITLES {
        let (read, shown) = remote_titles(listed);
        if read != title || shown.as_deref() != Some(title) {
            problems.push(format!("tmux writes {listed:?}: the title is {title:?}, got {read:?} (its row shows {shown:?})"));
        }
    }
    assert_no_problems(problems);
}

#[test]
fn i1081_2_the_remote_title_is_read_back_before_it_is_cut() {
    for (title, shown) in titles_at_the_limit() {
        assert_eq!(remote_titles(&as_tmux_writes(&title)).1.as_deref(), Some(shown.as_str()), "a title of {} characters", title.chars().count());
    }
}

// ===========================================================================
// AC3 `claude agents` の画面の題と Background の名前(純関数)
// ===========================================================================

#[test]
fn i1081_3_parse_pane_titles_reads_doubled_backslashes_back_in_the_title() {
    let mut problems = Vec::new();
    for (listed, title) in LISTED_TITLES {
        // セッションの名前(#1050 で直した)も同じ行で
        let panes = parse_pane_titles(&format!("4242\t作業\\\\1\t{listed}\n"));
        let expected = TmuxPaneTitle { session_name: r"作業\1".to_string(), title: title.to_string() };
        if panes.get(&4242) != Some(&expected) {
            problems.push(format!("tmux writes {listed:?}: {expected:?}, got {:?}", panes.get(&4242)));
        }
    }
    assert_no_problems(problems);
}

const VIEW_PID: i32 = 900_001;
const DAEMON: i32 = 900_100;

/// ペイン `pane_pid` の下で `claude agents` が動き、Background のセッション `names`(id は `bg-0`・`bg-1` …)がいるとき、
/// そのペインに結び付いたセッションの id と、`agent view` の行の数。
fn tied_to_the_agent_view(panes: &HashMap<i32, TmuxPaneTitle>, pane_pid: i32, names: &[&str]) -> (Vec<String>, usize) {
    let facts = |parent: i32, args: &[&str]| ProcessFacts {
        parent,
        name: "claude".to_string(),
        args: args.iter().map(|a| a.to_string()).collect(),
        exe_path: None,
    };
    let mut processes: HashMap<i32, ProcessFacts> = HashMap::new();
    processes.insert(VIEW_PID, facts(pane_pid, &["claude", "agents"]));
    processes.insert(DAEMON, facts(1, &["claude", "daemon", "run"]));
    let mut sessions: Vec<ClaudeSession> = Vec::new();
    for (n, name) in names.iter().enumerate() {
        let pid = DAEMON + 1 + n as i32;
        processes.insert(pid, facts(DAEMON, &["claude", "bg-spare"]));
        sessions.push(ClaudeSession {
            id: Some(format!("bg-{n}")),
            session_id: Some(format!("bg-{n}-0000-4000-8000-000000000000")),
            pid: Some(pid),
            cwd: Some("/Users/someone/work/proj".to_string()),
            kind: Some(SessionKind::Background),
            name: Some(name.to_string()),
            started_at_ms: Some(NOW - 60_000),
            state: Some(BackgroundState::Working),
            ..Default::default()
        });
    }
    let mut pids: Vec<i32> = processes.keys().copied().collect();
    pids.sort_unstable();
    let facts_of = |pid: i32| processes.get(&pid).cloned();
    let alive = |pid: i32| processes.contains_key(&pid);
    let tty_of = |_: i32| None;
    let cwd_of = |_: i32| Some("/Users/someone/work/proj".to_string());
    let completed = |_: &ClaudeSession| false;
    let rows = merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &[],
        shells: &[],
        completed_unread: &completed,
        facts_of: &facts_of,
        alive: &alive,
        tty_of: &tty_of,
        cwd_of: &cwd_of,
        pids: &pids,
        home: "/Users/someone",
        now_ms: NOW,
    });
    let rows = attach_background_clients(
        rows,
        &BackgroundClientsInput {
            sessions: &sessions,
            pids: &pids,
            facts_of: &facts_of,
            tty_of: &tty_of,
            cwd_of: &cwd_of,
            panes: Some(panes),
            home: "/Users/someone",
            now_ms: NOW,
        },
    );
    let tied = rows
        .iter()
        .filter_map(|r| match &r.origin {
            Origin::TmuxBackground { background_id, pane_pid: at, .. } if *at == pane_pid => Some(background_id.clone()),
            _ => None,
        })
        .collect();
    (tied, rows.iter().filter(|r| r.name == AGENT_VIEW_NAME).count())
}

/// Background の名前(`bg-0`・`bg-1`・`bg-2`): `\` が 1 つの名前と 2 つ続く名前は別のセッション。
const BACKGROUND_NAMES: [&str; 3] = [r"日本\語の整理", r"日本\\語の整理", r"C:\作業\メモをまとめる長い名前"];

/// (付けた題, 結び付くセッション)。印付き・`…` で切った題も。
const TIED_TITLES: [(&str, &str); 5] = [
    (r"日本\語の整理", "bg-0"),
    (r"✳ 日本\語の整理", "bg-0"),
    (r"日本\\語の整理", "bg-1"),
    (r"C:\作業\メモをまとめる長い名前", "bg-2"),
    (r"C:\作業\メモを…", "bg-2"),
];

#[test]
fn i1081_3_a_background_name_with_a_backslash_is_tied_by_the_pane_title() {
    let mut problems = Vec::new();
    for (title, id) in TIED_TITLES {
        let panes = parse_pane_titles(&format!("4201\tvellis-1\t{}\n", as_tmux_writes(title)));
        let got = tied_to_the_agent_view(&panes, 4201, &BACKGROUND_NAMES);
        if got != (vec![id.to_string()], 0) {
            problems.push(format!("{title:?}: tied to {id} and no `agent view` row, got {got:?}"));
        }
    }
    assert_no_problems(problems);
}

// ===========================================================================
// AC5 守り(実装の前から緑)
// ===========================================================================

#[test]
fn i1081_5_titles_without_doubled_backslashes_are_read_as_before() {
    for title in PLAIN_TITLES {
        assert_eq!(parse_list_panes(&format!("$1\t/tmp\t1\t1\t{title}\n"))[0].title, title);
        assert_eq!(local_row_title(title).as_deref(), Some(title));
        assert_eq!(remote_titles(title), (title.to_string(), Some(title.to_string())));
        assert_eq!(parse_pane_titles(&format!("4242\twork\t{title}\n"))[&4242].title, title);
    }
    assert_eq!(parse_list_panes("$1\t/tmp\t1\t1\t\n")[0].title, "", "an empty title");
    assert_eq!(local_row_title(""), None);
    // フォルダは戻さない: tmux 3.8a は `#{pane_current_path}` の `\` を 1 つのまま書く(専用のソケットで確かめた)ので、`\\` は本当に 2 つ
    assert_eq!(parse_list_panes("$1\t/tmp/a\\\\b\t1\t1\tzsh\n")[0].current_path, PathBuf::from(r"/tmp/a\\b"));
}

#[test]
fn i1081_5_nothing_after_the_read_takes_a_backslash_away_again() {
    // どれも読み戻したあとの題を受け取る。`\` が 2 つ続く題は、2 つのまま。
    assert_eq!(clean_pane_title(r"日本\\語").as_deref(), Some(r"日本\\語"));
    assert!(title_shows_name(r"✳ 日本\\語", r"日本\\語"));
    assert!(!title_shows_name(r"✳ 日本\\語", r"日本\語"), "another name");
    assert!(title_shows_new_name(r"✳ 日本\語", "work", r"日本\語"));
    assert!(!title_shows_new_name(r"✳ 日本\\語", "work", r"日本\語"), "another name");
    let panes: HashMap<i32, TmuxPaneTitle> =
        [(4201, TmuxPaneTitle { session_name: "vellis-1".to_string(), title: r"日本\\語の整理".to_string() })].into();
    assert_eq!(tied_to_the_agent_view(&panes, 4201, &[r"日本\語の整理"]), (vec![], 1), "the title names no session: an `agent view` row");
}

// ===========================================================================
// 実際の tmux(試験用のソケット)
// ===========================================================================

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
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

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

/// 偽の claude の題の出し方: 起きたとき `initial`、`/rename <name>` を受けたらまず `mark`、`delay` 秒あとに `<prefix><name>`(OSC 2)。
#[derive(Clone, Copy, Default)]
struct Titles<'a> {
    initial: Option<&'a str>,
    mark: Option<&'a str>,
    delay: &'a str,
    prefix: &'a str,
}

/// acceptance_issue1073.rs の `claude_script_with_titles` と同じ形: pid を `runs/claude.XXXXXX` に書き、空の入力の欄(罫線・`❯ `・罫線)を
/// 出して、打たれた行を `<そのファイル>.got` に足す。
fn claude_script(runs: &Path, titles: Titles<'_>) -> String {
    let template = shell_quote(&runs.join("claude.XXXXXX").to_string_lossy());
    let rule = "\u{2500}".repeat(6);
    let set_title = |t: &str| format!("printf '\\033]2;%s\\007' {}; ", shell_quote(t));
    let initial = titles.initial.map(|t| format!("{}\n", set_title(t))).unwrap_or_default();
    let mark = titles.mark.map(set_title).unwrap_or_default();
    let (delay, prefix) = (titles.delay, shell_quote(titles.prefix));
    format!(
        "#!/bin/sh\nf=$(/usr/bin/mktemp {template}) || exit 1\nprintf '%s\\n' \"$$\" ready > \"$f\"\n\
         {initial}\
         draw() {{ printf '{rule}\\n\u{276f} \\n{rule}\\n\\033[2A\\r\\033[2C'; }}\n\
         draw\n\
         while :; do\n  IFS= read -r line || exec /bin/sleep 600\n  printf '%s\\n' \"$line\" >> \"$f.got\"\n  draw\n\
         \x20 case \"$line\" in\n    '/rename '*) n=\"${{line#/rename }}\"; {mark}/bin/sleep {delay}; printf '\\033]2;%s%s\\007' {prefix} \"$n\" ;;\n  esac\ndone\n"
    )
}

struct TestServer {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl TestServer {
    fn start(name: &str, titles: Titles<'_>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, runs, home) = (base.join("bin"), base.join("runs"), base.join("home"));
        for d in [&bin, &runs, &home, &base.join("proj")] {
            std::fs::create_dir_all(d).unwrap();
        }
        write_script(&bin.join("claude"), &claude_script(&runs, titles));
        // 利用者のシェルの設定(題を変えるものもある)を読まない素の sh
        let env = format!(
            "/usr/bin/env -i PATH={} HOME={} TERM=\"${{TERM:-xterm-256color}}\"",
            shell_quote(&format!("{}:/usr/bin:/bin", bin.display())),
            shell_quote(&home.to_string_lossy())
        );
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!("#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec {env} /bin/sh -c \"$2\"; fi\nexec {env} PS1='$ ' /bin/sh -i\n"),
        );
        let socket = format!("i1081-{}-{}", std::process::id(), name);
        let me = Self { client: TmuxClient::new(tmux_path(), Some(socket.clone())), socket, dir };
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell.to_string_lossy(), ";", "new-session", "-d", "-s", "boot"]);
        me
    }

    fn base(&self) -> PathBuf {
        self.dir.path().canonicalize().unwrap()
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

    /// 新しいセッション。そのペインの id。
    fn session(&self, name: &str) -> String {
        let id = self.client.create_session(name, &self.base().join("proj"), TmuxLaunch::Shell).expect("new-session");
        self.raw(&["display-message", "-p", "-t", &id, "#{pane_id}"])
    }

    fn pane_pid(&self, pane: &str) -> i32 {
        self.raw(&["display-message", "-p", "-t", pane, "#{pane_pid}"]).parse().expect("a pane pid")
    }

    /// パネルの一覧の、名前 `name` の行の題。
    fn panel_title_of(&self, name: &str) -> Option<String> {
        panel_title_of(&self.client, name)
    }

    /// `pane` で偽の claude を起こし、製品の条件3 でも空の入力の欄と読めるまで待つ。(pid, 打たれた行を控えるファイル)。
    fn start_claude(&self, pane: &str) -> (i32, PathBuf) {
        self.raw(&["send-keys", "-t", pane, "-l", "claude"]);
        self.raw(&["send-keys", "-t", pane, "Enter"]);
        let mut found = None;
        let started = wait_until(WAIT, || {
            found = std::fs::read_dir(self.base().join("runs")).unwrap().flatten().map(|e| e.path()).find_map(|file| {
                let text = std::fs::read_to_string(&file).ok()?;
                text.ends_with("ready\n").then(|| (text.lines().next().unwrap().parse::<i32>().expect("a pid"), file))
            });
            found.is_some()
        });
        assert!(started, "test setup: claude started");
        let (pid, file) = found.unwrap();
        assert!(
            wait_until(WAIT, || prompt_input_is_empty(&self.raw(&["capture-pane", "-e", "-p", "-t", pane]))),
            "test setup: the input is drawn"
        );
        let mut got = file.into_os_string();
        got.push(".got");
        (pid, PathBuf::from(got))
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("i1081-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        let _ = std::fs::remove_file(Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket));
    }
}

fn panel_title_of(client: &TmuxClient, name: &str) -> Option<String> {
    let (sessions, panes) = (client.list_sessions().expect("list_sessions"), client.list_panes().expect("list_panes"));
    let rows = build_rows(&sessions, &panes, None, Path::new("/nonexistent-home"), 1_800_000_000, true, &HashMap::new());
    rows.into_iter().find(|r| r.name == name).and_then(|r| r.title)
}

/// 実際の tmux に `select-pane -T` で付ける題。
const REAL_TITLES: [&str; 7] = [r"a\b", r"a\\b", r"end\", r"日本\語", r"日本\\語", r"x\ty", "日本 語;q"];

#[test]
fn i1081_1_real_tmux_the_panel_row_has_the_title_as_given() {
    let server = TestServer::start("rows", Titles::default());
    let pane = server.session("work");
    let pid = server.pane_pid(&pane);
    let mut problems = Vec::new();
    for title in REAL_TITLES {
        server.raw(&["select-pane", "-t", &pane, "-T", title]);
        let listed: Vec<String> = server.client.list_panes().expect("list_panes").into_iter().map(|p| p.title).collect();
        if !listed.iter().any(|t| t == title) {
            problems.push(format!("{title:?}: list_panes gives {listed:?}"));
        }
        let shown = server.panel_title_of("work");
        if shown.as_deref() != Some(title) {
            problems.push(format!("{title:?}: the panel's row shows {shown:?}"));
        }
        let titles = server.client.list_pane_titles().expect("list_pane_titles");
        if titles.get(&pid).map(|p| p.title.as_str()) != Some(title) {
            problems.push(format!("{title:?}: list_pane_titles gives {:?}", titles.get(&pid)));
        }
    }
    assert_no_problems(problems);
}

#[test]
fn i1081_3_real_tmux_a_background_name_with_a_backslash_is_tied_to_its_pane() {
    let server = TestServer::start("agents", Titles::default());
    let pane = server.session("vellis-1");
    let pid = server.pane_pid(&pane);
    let mut problems = Vec::new();
    for (title, id) in TIED_TITLES {
        server.raw(&["select-pane", "-t", &pane, "-T", title]);
        let panes = read_pane_titles(Some(&server.client)).expect("the panes are read");
        assert!(panes.contains_key(&pid), "test setup: the pane is listed");
        let got = tied_to_the_agent_view(&panes, pid, &BACKGROUND_NAMES);
        if got != (vec![id.to_string()], 0) {
            problems.push(format!("{title:?}: tied to {id} and no `agent view` row, got {got:?} (read as {:?})", panes[&pid].title));
        }
    }
    assert_no_problems(problems);
}

/// リモートの代わりの一時の HOME(acceptance_issue1050.rs の FakeRemote と同じ作り)。`TMUX_TMPDIR` は `$HOME/s` なので、利用者の
/// 既定のサーバーに届かない。
struct FakeRemote {
    home: PathBuf,
    _dir: tempfile::TempDir,
}

impl FakeRemote {
    fn new() -> Self {
        let dir = tempfile::Builder::new().prefix("v1081").tempdir().expect("make the remote's home");
        let home = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(home.join(".local/bin")).unwrap();
        std::fs::create_dir_all(home.join("s")).unwrap();
        let wrapper = format!("#!/bin/sh\nexec {} -f /dev/null \"$@\"\n", shell_quote(&tmux_path().to_string_lossy()));
        write_script(&home.join(".local/bin/tmux"), &wrapper);
        std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
        Self { home, _dir: dir }
    }

    fn command(&self, program: &Path) -> Command {
        let mut command = Command::new(program);
        command
            .env_clear()
            .env("HOME", &self.home)
            .env("ZDOTDIR", &self.home)
            .env("SHELL", "/bin/sh")
            .env("PATH", "/usr/bin:/bin")
            .env("TERM", "dumb")
            .env("TMUX_TMPDIR", self.home.join("s"))
            .env("VELLIS_TMUX_WATCHDOG_SECS", "10")
            .current_dir(&self.home)
            .stdin(Stdio::null());
        command
    }

    fn tmux(&self, args: &[&str]) -> Output {
        self.command(&tmux_path()).args(["-u", "-f", "/dev/null"]).args(args).output().expect("run tmux")
    }

    fn ok(&self, args: &[&str]) {
        let out = self.tmux(args);
        assert!(out.status.success(), "tmux {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    /// 一覧のコマンドの 1 回(sshd 無し)の標準出力。自分で終わらなければ落とす。
    fn listing(&self) -> String {
        let mut child = self
            .command(Path::new("/bin/sh"))
            .args(["-c", REMOTE_TMUX_COMMAND])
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
        let finished = wait_until(Duration::from_secs(30), || child.try_wait().unwrap().is_some());
        if !finished {
            let _ = child.kill();
        }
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
fn i1081_2_real_tmux_the_remote_listing_has_the_title_as_given() {
    let remote = FakeRemote::new();
    remote.ok(&["new-session", "-d", "-s", "work", "/bin/sleep 600"]);
    let mut problems = Vec::new();
    for title in REAL_TITLES {
        remote.ok(&["select-pane", "-t", "work", "-T", title]);
        let listing = remote.listing();
        let read = parse_remote_tmux_output(&listing).unwrap_or_else(|e| panic!("the listing is read: {e:?}\n{listing}"));
        let rows = build_remote_rows(&read, "~", true, 1_800_000_000, &HashMap::new());
        let (listed, shown) = (read.panes.first().map(|p| p.title.as_str()), rows.first().and_then(|r| r.title.as_deref()));
        if listed != Some(title) || shown != Some(title) {
            problems.push(format!("{title:?}: the remote listing gives {listed:?} (its row shows {shown:?})"));
        }
    }
    assert_no_problems(problems);
}

// ===========================================================================
// AC4 改名のあとの題の見張り(実際の tmux と偽の claude)
// ===========================================================================

fn parent_of(pid: i32) -> Option<i32> {
    let out = Command::new("/bin/ps").args(["-o", "ppid=", "-p", &pid.to_string()]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).trim().parse().ok()
}

/// 知らせ 1 回: 改名の追従を始めてからの時間と、そのときのパネルの行の題。
type Word = (Duration, Option<String>);

/// セッション `from`(偽の claude が動いている)を `to` に改名し、追従と見張りが終わるまで待つ。出た知らせの全部。
fn rename_and_watch(server: &TestServer, from: &str, to: &str, initial: Option<&str>) -> Vec<Word> {
    let pane = server.session(from);
    let (pid, got) = server.start_claude(&pane);
    if let Some(initial) = initial {
        // tmux が書くままで見る(製品の読み取りには頼らない)
        let raw = || server.raw(&["display-message", "-p", "-t", &pane, "#{pane_title}"]);
        assert!(wait_until(WAIT, || raw() == as_tmux_writes(initial)), "test setup: the title before is {initial:?}: {:?}", raw());
    }
    let sessions = parse_agents_json(
        &json!([{
            "kind": "interactive", "pid": pid, "sessionId": format!("{pid:08}-1111-4111-8111-111111111111"),
            "cwd": "/Users/someone/work/proj", "startedAt": NOW, "name": "auto title", "status": "idle",
        }])
        .to_string(),
    )
    .expect("the fake `claude agents --json` reads");
    assert_eq!(server.client.rename_session_by_name(from, to).expect("rename-session"), to, "test setup");

    let words: Arc<Mutex<Vec<Word>>> = Arc::default();
    let (sink, lister, name) = (words.clone(), server.client.clone(), to.to_string());
    let t0 = Instant::now();
    let typed = spawn_follow_claude_rename(
        server.client.clone(),
        from.to_string(),
        to.to_string(),
        move || Some(sessions),
        parent_of,
        |_| {},
        move |_: &[String]| {
            let after = t0.elapsed();
            sink.lock().unwrap().push((after, panel_title_of(&lister, &name)));
        },
    )
    .join()
    .expect("the follow's thread ends");
    assert_eq!(typed, vec![pane], "test setup: /rename was typed into the pane");
    assert_eq!(std::fs::read_to_string(got).unwrap_or_default(), format!("/rename {to}\n"), "test setup: once, with the name as given");
    let words = words.lock().unwrap().clone();
    words
}

/// 知らせは 1 回で、`title` が出たとき(`earliest` より前でなく、5 秒の上限を待たない)。
fn assert_told_when_the_title_shows(words: &[Word], title: &str, earliest: Duration) {
    let [(after, shown)] = words else { panic!("the word comes exactly once: {words:?}") };
    assert!(*after < Duration::from_millis(4000), "when {title:?} shows, without waiting for the 5 s limit: {words:?}");
    assert!(*after >= earliest, "not before Claude Code changed the title to {title:?}: {words:?}");
    assert_eq!(shown.as_deref(), Some(title), "the panel's row has the new title by then");
}

#[test]
fn i1081_4_real_tmux_the_word_comes_when_a_name_with_a_backslash_shows() {
    let server = TestServer::start("watch", Titles { initial: Some("✳ work"), delay: "0.8", prefix: "✳ ", ..Titles::default() });
    let words = rename_and_watch(&server, "work", r"日本\語", Some("✳ work"));
    assert_told_when_the_title_shows(&words, r"✳ 日本\語", Duration::from_millis(700));
}

#[test]
fn i1081_4_real_tmux_renamed_to_a_part_of_the_old_name_with_a_backslash_waits_for_the_new_name() {
    // #1073 判断 12 と同じ場面: 印だけ変わった古い名前の題(⠂ 日本\語-2)は新しい名前 日本\語 を含むが、まだ知らせない。
    let old = r"✳ 日本\語-2";
    let server =
        TestServer::start("part", Titles { initial: Some(old), mark: Some("\u{2802} 日本\\語-2"), delay: "1.2", prefix: "✳ " });
    let words = rename_and_watch(&server, r"日本\語-2", r"日本\語", Some(old));
    assert_told_when_the_title_shows(&words, r"✳ 日本\語", Duration::from_millis(1100));
}

#[test]
fn i1081_4_real_tmux_the_title_before_is_read_the_same_way_as_the_title_after() {
    // 打つ前から題に新しい名前が出ている。題が変わるまで(1.2 秒あと)は知らせない: 打つ前の題と今の題の片方だけを読み戻すと、
    // 変わっていない題が変わったと見えて、すぐ知らせてしまう。
    let old = r"✳ 日本\語";
    let server = TestServer::start("before", Titles { initial: Some(old), delay: "1.2", ..Titles::default() });
    let words = rename_and_watch(&server, "work", r"日本\語", Some(old));
    assert_told_when_the_title_shows(&words, r"日本\語", Duration::from_millis(1100));
}
