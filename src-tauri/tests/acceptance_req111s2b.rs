//! 要件111 ステージ2(ssh の root の窓)の受け入れテスト — root の外の worktree のエージェントがいる、接続先の tmux のセッション。
//! 正本= docs/requirements/req-111.md 契約2(tmux のセッション 1 つが 1 行・2 つ以上のエージェントは子の行)・契約3・契約6(範囲は
//! 2 つのパネルの和=要件95 契約4 の 1 と、要件102 契約4・要件106)・契約19 / AC-111-5・15・判断の記録 23 の ③(手元はステージ1 で直した=
//! acceptance_req111f.rs)。
//!
//! 場面: 接続先のリポジトリの窓で、root の外の worktree の tmux のセッションに claude がいる。`agent_panel_list` は Issue #1022 の範囲
//! (`remote_panel_rows_and_worktrees`)でそのエージェントの行を返すのに、`tmux_list` の ssh の道(`list_ssh_root`)の行は root の下だけ
//! (`build_remote_rows` に `false`)なので、結ぶ相手のセッションの行が無く、エージェントの行がセッションの行に入らずに別々に並ぶ。
//!
//! ## implementer への契約(test-writer 2026-12-23)
//! ```rust
//! // src-tauri/src/sessions.rs
//! /// 契約2・6・19: ssh の root の窓のパネルが出すエージェントの行(`remote_panel_rows_and_worktrees(&agents.rows, root_path,
//! /// agents.home.as_deref())`= `agent_panel_list` の ssh の道と同じ範囲)のうち、tmux のセッションの名前を持つもの(`Origin::Tmux` の
//! /// `session`・`Origin::TmuxBackground` の `session`。空の名前は持たないものとする= `attach_session_agents_by_name` と同じ)の
//! /// セッションを、フォルダが root の外でも `rows`(`build_remote_rows` の答え)に足す。`read` に無い名前は足さない。もうある行は足さない・
//! /// 変えない。足す行の中身は `build_remote_rows` が作るその行と同じ・並びも同じ(最後の動きの新しい順、同じなら名前)。
//! /// 2 つの読みの値だけで決める(接続先で新しいコマンドを動かさない= 要件108 契約16。この Mac の `.git` も読まない)。
//! pub fn add_remote_agent_session_rows(
//!     rows: &mut Vec<TmuxSessionRow>,
//!     read: &RemoteTmuxRead,
//!     agents: &RemotePanelRead,
//!     root_path: &str,
//!     now: i64,
//!     vellis_clients_by_name: &HashMap<String, u32>,
//! );
//! ```
//! - `commands/tmux.rs` の `list_ssh_root`: `build_remote_rows(` のあと、`attach_session_agents_by_name(` の前に、
//!   `remote_reads.last(&host)` に読みがあるときだけ呼ぶ。接続先を読むのは今の `read_remote_tmux(` の 1 回だけのまま
//! - `commands/tmux.rs` の `build_remote_rows(` の 3 つ目の引数は字面の `false` のまま(acceptance_issue1004.rs)。`build_remote_rows` の
//!   引数・答えは変えない(要件108 のテストが固定)
//!
//! ## 赤の源
//! `vellis_lib::sessions::add_remote_agent_session_rows` が無いので、このバイナリはコンパイルで赤(E0432 の 1 件だけ)。
//!
//! ## 判断の記録(test-writer 2026-12-23)
//! - エージェントのいない外の worktree のセッション(シェルだけ)は出さない。手元は `.git` を読んで出す(acceptance_req111f.rs)が、接続先では
//!   git を読む新しいコマンドが要り、足せない(要件108 契約16)。そのため、外の worktree のセッションの中でエージェントが終わると、手元と違って
//!   行が消える(契約3 の 2 の「Terminal に戻る」にならない)
//! - 範囲は「外の worktree か」でなく「パネルがそのエージェントの行を出すか」で決める。cwd は root の下だが、セッションとペインのフォルダは
//!   root の外、というエージェントのセッションも行になる(契約6 の「2 つのパネルの和」。でなければ同じく別々に並ぶ)
//! - 引数は行だけでなく読みごと(`&RemotePanelRead`)にした。範囲を決めるホーム(`agents.home`)を `agent_panel_list` と同じにし、読みが無いまま
//!   呼べない形にするため

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use vellis_lib::agent_panel::remote::{remote_panel_rows_and_worktrees, RemotePanelRead};
use vellis_lib::agents::table::{display, AgentRow, Origin, PaneClient, RowRoot, RowStatus};
use vellis_lib::sessions::{add_remote_agent_session_rows, attach_session_agents_by_name};
use vellis_lib::tmux::remote::{build_remote_rows, RemoteTmuxRead};
use vellis_lib::tmux::{OpenedWhere, TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow};

const NOW: i64 = 1_796_900_000;
const HOME: &str = "/home/alice";
const TMUX_FILE: &str = "src/commands/tmux.rs";

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req111s2.rs と同じ形)
// ---------------------------------------------------------------------------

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

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel)).unwrap_or_default())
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
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').unwrap() + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').unwrap() + params_close;
    code[open + 1..matching_close(code, open)].to_string()
}

/// `name(` の呼び出し(`foo_name(` のような長い名前の一部は数えない)。
fn call_positions(body: &str, name: &str) -> Vec<usize> {
    let needle = format!("{name}(");
    body.match_indices(&needle)
        .filter(|(at, _)| !body[..*at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_'))
        .map(|(at, _)| at)
        .collect()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

// ---------------------------------------------------------------------------
// 接続先の 2 つの読み
// ---------------------------------------------------------------------------

fn session(id: &str, name: &str, path: &str, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: path.into(), attached: 0, activity }
}

fn pane(session_id: &str, path: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: path.into(), title: "zsh".into(), active }
}

/// エージェントの行。`root` は読みが付けた root(worktree なら、もとのリポジトリ)。
fn agent(key: &str, origin: Origin, cwd: &str, root: &str) -> AgentRow {
    let status = RowStatus::Working(None);
    AgentRow {
        key: format!("remote:mini:{key}"),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: format!("agent-{key}"),
        cwd: Some(cwd.to_string()),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW as u64 * 1000,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: Some(RowRoot { path: root.to_string(), display_path: root.to_string() }),
    }
}

fn in_session(name: &str) -> Origin {
    Origin::Tmux { tty: Some("pts/1".to_string()), session: Some(name.to_string()) }
}

/// ペインから付いている Background(要件109)。
fn attached_background(session: &str) -> Origin {
    Origin::TmuxBackground {
        tty: Some("pts/2".to_string()),
        session: session.to_string(),
        background_id: "bg1".to_string(),
        pane_pid: 2000,
        client: PaneClient::Attach,
    }
}

fn agents_read(rows: Vec<AgentRow>) -> RemotePanelRead {
    RemotePanelRead {
        rows,
        sessions: Vec::new(),
        parents: HashMap::new(),
        tmux_panes: HashMap::new(),
        home: Some(HOME.to_string()),
        claude: "claude".to_string(),
        path: None,
        worktrees: BTreeMap::new(),
    }
}

/// 接続先のリポジトリ /srv/proj・その外の worktree /srv/proj-wt・ほかのリポジトリ /srv/other とその worktree /srv/other-wt。
fn tmux_read() -> RemoteTmuxRead {
    RemoteTmuxRead {
        tmux_path: Some("/usr/bin/tmux".to_string()),
        home: Some(HOME.to_string()),
        sessions: vec![
            session("$1", "in-root", "/srv/proj", 100),
            session("$2", "in-worktree", "/srv/proj-wt", 300),
            session("$3", "shell-in-worktree", "/srv/proj-wt", 350),
            session("$4", "in-other", "/srv/other", 500),
            session("$5", "in-other-worktree", "/srv/other-wt", 600),
            session("$6", "background", HOME, 200),
            session("$7", "elsewhere", "/opt", 50),
            session("$8", "plain", HOME, 700),
        ],
        panes: vec![
            pane("$1", "/srv/proj", true),
            pane("$2", "/srv/proj-wt/lib", true),
            pane("$2", "/srv/proj-wt", false),
            pane("$3", "/srv/proj-wt", true),
            pane("$4", "/srv/other", true),
            pane("$5", "/srv/other-wt", true),
            pane("$6", HOME, true),
            pane("$7", "/opt", true),
            pane("$8", HOME, true),
        ],
    }
}

fn agents() -> RemotePanelRead {
    agents_read(vec![
        agent("in-root", in_session("in-root"), "/srv/proj", "/srv/proj"),
        agent("wt-1", in_session("in-worktree"), "/srv/proj-wt/lib", "/srv/proj"),
        agent("other", in_session("in-other"), "/srv/other", "/srv/other"),
        agent("other-wt", in_session("in-other-worktree"), "/srv/other-wt", "/srv/other"),
        agent("wt-2", in_session("in-worktree"), "/srv/proj-wt", "/srv/proj"),
        // セッションとペインはホームにいて、付いている Background が worktree で動く
        agent("bg", attached_background("background"), "/srv/proj-wt/lib", "/srv/proj"),
        // エージェントの cwd は root の下・セッションとペインのフォルダは外
        agent("cd", in_session("elsewhere"), "/srv/proj/src", "/srv/proj"),
    ])
}

fn build(read: &RemoteTmuxRead, root: &str, show_all: bool) -> Vec<TmuxSessionRow> {
    build_remote_rows(read, root, show_all, NOW, &HashMap::new())
}

/// `list_ssh_root` の行(エージェントの読みがあるとき): `build_remote_rows` → `add_remote_agent_session_rows`。
fn listed(read: &RemoteTmuxRead, agents: &RemotePanelRead, root: &str) -> Vec<TmuxSessionRow> {
    let mut rows = build(read, root, false);
    add_remote_agent_session_rows(&mut rows, read, agents, root, NOW, &HashMap::new());
    rows
}

fn names(rows: &[TmuxSessionRow]) -> Vec<&str> {
    rows.iter().map(|r| r.name.as_str()).collect()
}

fn agent_keys<'a>(rows: &'a [TmuxSessionRow], name: &str) -> Vec<&'a str> {
    let row = rows.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("{name} is a row: {:?}", names(rows)));
    row.agents.iter().map(|a| a.key.as_str()).collect()
}

// ===========================================================================
// (1)〜(3) 範囲・1 回だけ・行の中身と並び
// ===========================================================================

/// (1)(2)(3): パネルが出すエージェントのセッションが、フォルダが root の外でも 1 回だけ行になる(外の worktree・ペインから付いている
/// Background・cwd だけが root の下のもの)。ほかのリポジトリとその worktree・エージェントのいないセッションは入らない。新しい順。
#[test]
fn s2b_the_sessions_of_the_agents_the_panel_shows_are_rows_once_newest_first() {
    let read = tmux_read();
    assert_eq!(names(&build(&read, "/srv/proj", false)), ["in-root"], "test setup: today only what is under the root");
    for root in ["/srv/proj", "/srv/proj/"] {
        assert_eq!(names(&listed(&read, &agents(), root)), ["in-worktree", "background", "in-root", "elsewhere"], "the window of {root}");
    }
}

/// (2) ほかのリポジトリのエージェントしかいなければ、何も足さない(名前の頭が同じだけのリポジトリ・`..` の root も)。
#[test]
fn s2b_agents_of_another_repository_add_no_session() {
    let read = tmux_read();
    let unrelated = agents_read(vec![
        agent("other", in_session("in-other"), "/srv/other", "/srv/other"),
        agent("other-wt", in_session("in-other-worktree"), "/srv/other-wt", "/srv/other"),
        agent("prefix", in_session("in-worktree"), "/srv/proj-wt", "/srv/proj-other"),
        agent("dotdot", in_session("plain"), "/srv/wt", "/srv/x/../proj"),
    ]);
    assert_eq!(listed(&read, &unrelated, "/srv/proj"), build(&read, "/srv/proj", false));
}

/// (3) もうある行は足さない・変えない(同じセッションに 2 つのエージェント・もう一度当てる・もう全部の行がある)。
#[test]
fn s2b_a_session_already_listed_is_neither_added_again_nor_changed() {
    let read = tmux_read();
    let mut rows = listed(&read, &agents(), "/srv/proj");
    let once = rows.clone();
    add_remote_agent_session_rows(&mut rows, &read, &agents(), "/srv/proj", NOW, &HashMap::new());
    assert_eq!(rows, once, "added once more: nothing changes");

    let all = build(&read, "/srv/proj", true);
    let mut rows = all.clone();
    add_remote_agent_session_rows(&mut rows, &read, &agents(), "/srv/proj", NOW, &HashMap::new());
    assert_eq!(rows, all, "every session is there already");
}

/// 足した行は `build_remote_rows` が作るその行と同じ(フォルダ・`path`・題・Vellis のタブの数え方)。最後の動きが同じなら名前の順。
#[test]
fn s2b_an_added_row_reads_as_build_remote_rows_makes_it() {
    let mut read = tmux_read();
    read.sessions[0].activity = 300; // in-root と in-worktree を同じ時刻に
    read.sessions[1].attached = 1;
    let clients = HashMap::from([("in-worktree".to_string(), 1)]);
    let mut rows = build_remote_rows(&read, "/srv/proj", false, NOW, &clients);
    add_remote_agent_session_rows(&mut rows, &read, &agents(), "/srv/proj", NOW, &clients);
    assert_eq!(names(&rows), ["in-root", "in-worktree", "background", "elsewhere"], "the same time: by name");

    let all = build_remote_rows(&read, "/srv/proj", true, NOW, &clients);
    for row in &rows {
        assert_eq!(Some(row), all.iter().find(|r| r.id == row.id), "{}", row.name);
    }
    let added = &rows[1];
    assert_eq!((added.id.as_str(), added.folder.as_str(), added.path.as_str()), ("$2", "/srv/proj-wt/lib", "/srv/proj-wt/lib"));
    assert_eq!(added.opened, OpenedWhere::Here, "a tab of this Vellis attached to it is counted");
    assert_eq!(rows[2].folder, "~", "a folder under the machine's home");
}

/// 窓ごとの範囲は `agent_panel_list` と同じ(Issue #1022・要件106 契約1 の 2): worktree の窓・リポジトリの中のフォルダの窓は、cwd が
/// その下のエージェントだけで広がる。`..` の root は何も出さない。
#[test]
fn s2b_any_other_window_gets_only_the_sessions_of_its_own_agents() {
    let read = tmux_read();
    for (root, want) in [
        ("/srv/proj-wt", vec!["shell-in-worktree", "in-worktree", "background"]),
        ("/srv/proj/src", vec!["elsewhere"]),
        ("/srv/other", vec!["in-other-worktree", "in-other"]),
        ("/srv/x/../proj", vec![]),
    ] {
        assert_eq!(names(&listed(&read, &agents(), root)), want, "the window of {root}");
    }
}

/// ホームから書いた root(`~/…`・`/~/…`)と、`~` で書かれたエージェントの cwd でも同じ。
#[test]
fn s2b_a_root_written_from_the_machines_home_finds_its_worktrees_too() {
    let read = RemoteTmuxRead {
        sessions: vec![session("$1", "feature", "/home/alice/w/proj-wt", 10), session("$2", "other", "/home/alice/w/other", 20)],
        panes: vec![pane("$1", "/home/alice/w/proj-wt", true), pane("$2", "/home/alice/w/other", true)],
        ..tmux_read()
    };
    let agents = agents_read(vec![
        agent("wt", in_session("feature"), "~/w/proj-wt", "/home/alice/w/proj"),
        agent("other", in_session("other"), "~/w/other", "/home/alice/w/other"),
    ]);
    for root in ["~/w/proj", "/~/w/proj", "/home/alice/w/proj"] {
        let rows = listed(&read, &agents, root);
        assert_eq!(names(&rows), ["feature"], "the window of {root}");
        assert_eq!((rows[0].folder.as_str(), rows[0].path.as_str()), ("~/w/proj-wt", "/home/alice/w/proj-wt"), "{root}");
    }
}

/// セッションの名前を持たない行(tmux の外の Background・名前の分からないもの・空の名前)と、tmux の読みに無い名前(終わった・
/// 名前が変わった)は、行を作らない。
#[test]
fn s2b_an_agent_without_a_listed_session_adds_no_row() {
    let read = tmux_read();
    let agents = agents_read(vec![
        agent("outside", Origin::BackgroundOutsideTmux { tty: None }, "/srv/proj-wt", "/srv/proj"),
        agent("unknown", Origin::Tmux { tty: None, session: None }, "/srv/proj-wt", "/srv/proj"),
        agent("empty", in_session(""), "/srv/proj-wt", "/srv/proj"),
        agent("gone", in_session("gone"), "/srv/proj-wt", "/srv/proj"),
    ]);
    assert_eq!(listed(&read, &agents, "/srv/proj"), build(&read, "/srv/proj", false));
}

// ===========================================================================
// (4) 結ぶ
// ===========================================================================

/// (4) 外の worktree の 1 つのセッションの 2 つのエージェントは、そのセッションの 1 行の子になる。パネルが出すエージェントで、一覧にある
/// セッションの名前を持つものは、どれも 1 つの行に入る(単独の行に分かれない)。
#[test]
fn s2b_the_agents_the_panel_shows_are_in_the_rows_of_their_sessions() {
    let (read, agents) = (tmux_read(), agents());
    let mut rows = listed(&read, &agents, "/srv/proj");
    attach_session_agents_by_name(&mut rows, &agents.rows);
    assert_eq!(agent_keys(&rows, "in-worktree"), ["remote:mini:wt-1", "remote:mini:wt-2"], "one session, one row, both agents in it");
    assert_eq!(agent_keys(&rows, "background"), ["remote:mini:bg"]);
    assert_eq!(agent_keys(&rows, "in-root"), ["remote:mini:in-root"]);
    assert_eq!(agent_keys(&rows, "elsewhere"), ["remote:mini:cd"]);

    let shown = remote_panel_rows_and_worktrees(&agents.rows, "/srv/proj", agents.home.as_deref());
    assert_eq!(shown.len(), 5, "test setup: the rows agent_panel_list answers");
    for row in &shown {
        let parents = rows.iter().filter(|r| r.agents.iter().any(|a| a.key == row.key)).count();
        assert_eq!(parents, 1, "{} is in one session's row", row.key);
    }
}

// ===========================================================================
// (5) 読みが無い・配線
// ===========================================================================

/// (5) エージェントのいない読み → 今のまま(root の下のセッションだけ)。
#[test]
fn s2b_a_read_without_agents_changes_nothing() {
    let read = tmux_read();
    assert_eq!(listed(&read, &agents_read(Vec::new()), "/srv/proj"), build(&read, "/srv/proj", false));
}

/// 配線: `list_ssh_root` は `build_remote_rows` → `add_remote_agent_session_rows` → `attach_session_agents_by_name`。エージェントは控えの読み
/// (`remote_reads.last(`)で、無ければ足さない(5)。接続先を読むのは今の 1 回だけで、新しいコマンドは動かさない(要件108 契約16)。
#[test]
fn s2b_scan_list_ssh_root_adds_the_sessions_between_building_and_attaching() {
    let body = fn_body(&code_of(TMUX_FILE), "list_ssh_root");
    let only = |name: &str| {
        let found = call_positions(&body, name);
        assert_eq!(found.len(), 1, "list_ssh_root calls `{name}(` once: {body}");
        found[0]
    };
    let (build, add, attach) = (only("build_remote_rows"), only("add_remote_agent_session_rows"), only("attach_session_agents_by_name"));
    assert!(build < add && add < attach, "build_remote_rows → add_remote_agent_session_rows → attach_session_agents_by_name: {body}");

    let last = body.find("remote_reads.last(").expect("the agents are the panel's last read of the machine (C-1)");
    assert!(last < add, "the kept read is taken before the sessions are added: {body}");
    // 引数は `&RemotePanelRead`(`Option` でない・`Default` が無い)なので、読みが無ければ呼べない。空の読みを作って渡すこともしない。
    assert!(!squash(&body).contains("RemotePanelRead{"), "no made-up read stands in for a missing one: {body}");

    only("read_remote_tmux");
    for forbidden in ["run_remote", "read_remote_with_tmux", "run_remote_tmux", "read_ssh_root"] {
        assert!(call_positions(&body, forbidden).is_empty(), "nothing more runs on the machine (`{forbidden}`): {body}");
    }
}
