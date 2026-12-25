//! 要件111 ステージ1 の見直し(/code-review 1 回目の指摘 2)の受け入れテスト — root の外の worktree の tmux のセッション。
//! 正本= docs/requirements/req-111.md 契約2(tmux のセッション 1 つが 1 行・2 つ以上のエージェントは子の行)・契約3 の 2・契約6
//! (範囲は 2 つのパネルの和=要件95 契約4 の 1 と、要件102 契約4・要件106)/ AC-111-2・5。
//!
//! 場面: リポジトリの窓で、root の外の worktree の 1 つの tmux のセッションに claude が 2 つ。`agent_panel_list` は worktree の行を出す
//! (要件106)のに、`tmux_list` の行は root の下だけなので、結ぶ相手のセッションの行が無く、エージェントの行が 2 つ別々に並ぶ。
//!
//! ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
//! - `src/sessions.rs`:
//!   ```rust
//!   /// 契約2・6: 窓の root `root` がリポジトリなら、その外の worktree(要件106 契約1 と同じ範囲)のセッションの行を `rows`(`build_rows` の答え)に
//!   /// 足す。セッションのフォルダかどれかのペインの今のフォルダが、もとのリポジトリが `root` の worktree の中にあれば範囲(要件95 契約4 の 1 と
//!   /// 同じ見方)。もうある行(id)は足さない。行の中身・並び(最後の動きの新しい順、同じなら名前)は `build_rows` と同じ。
//!   /// root が None なら何も足さない。`.git` は `git_at` だけで知る(`worktree_of_cwd_skipping_claude_home`= 要件106 と同じ読み方)。
//!   #[allow(clippy::too_many_arguments)]
//!   pub fn add_worktree_session_rows(rows: &mut Vec<TmuxSessionRow>, sessions: &[TmuxSessionInfo], panes: &[TmuxPaneInfo], root: Option<&Path>,
//!                                    home: &Path, now: i64, vellis_clients: &HashMap<String, u32>, git_at: &dyn Fn(&str) -> GitEntry);
//!   ```
//! - `tmux_list` の手元の道: `build_rows(` のあと、`attach_session_agents(` の前に `add_worktree_session_rows(`(`&read_git_entry` を渡す)を、
//!   今と同じ `blocking(` の中で呼ぶ。`build_rows` の引数・答えは変えない(要件95・#1004 のテストが固定)。ssh の root の道(`list_ssh_root`)は
//!   今のまま
//!
//! ## 赤の源
//! `add_worktree_session_rows` が無いので、このバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-23)
//! - 範囲はエージェントの有無で決めず、フォルダで決めた(worktree のシェルだけのセッションも出る)。オーケストレーターの決定「tmux の行の範囲にも同じ
//!   worktree を含める」のとおりで、エージェントが終わったら Terminal に戻る(契約3 の 2。行が消えない)ため
//! - フォルダの欄は root の外なので、今の `folder_label` のまま `~/…`(要件95 契約4)。worktree の印を tmux の行に足すことは、どの契約にも無いので
//!   求めない

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::git_root::read_git_entry;
use vellis_lib::sessions::{add_worktree_session_rows, attach_session_agents};
use vellis_lib::tmux::{build_rows, TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow};

const NOW: i64 = 1_796_900_000;
const TMUX_FILE: &str = "src/commands/tmux.rs";

// ---------------------------------------------------------------------------
// 道具
// ---------------------------------------------------------------------------

fn p(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn git_dir(dir: &Path) {
    std::fs::create_dir_all(dir.join(".git")).unwrap();
}

/// `<dir>/.git` を、もとのリポジトリ `repository` の worktree のファイルにする(git は動かさない)。
fn worktree_file(dir: &Path, repository: &Path, name: &str) {
    std::fs::create_dir_all(dir).unwrap();
    std::fs::write(dir.join(".git"), format!("gitdir: {}/.git/worktrees/{name}\n", p(repository))).unwrap();
}

struct Tree {
    _dir: tempfile::TempDir,
    /// 実際のパスにした tempdir(home の代わり)。
    home: PathBuf,
}

/// home/proj(リポジトリ)・home/proj/.claude/worktrees/inner(中の worktree)・home/proj-feature(外の worktree)・
/// home/other(ほかのリポジトリ)・home/other-wt(その外の worktree)・home/plain(git でないフォルダ)
fn tree() -> Tree {
    let dir = tempfile::tempdir().expect("tempdir");
    let home = dir.path().canonicalize().expect("canonicalize tempdir");
    git_dir(&home.join("proj"));
    git_dir(&home.join("other"));
    for d in ["proj/src", "proj-feature/src", "plain"] {
        std::fs::create_dir_all(home.join(d)).unwrap();
    }
    worktree_file(&home.join("proj/.claude/worktrees/inner"), &home.join("proj"), "inner");
    worktree_file(&home.join("proj-feature"), &home.join("proj"), "feature");
    worktree_file(&home.join("other-wt"), &home.join("other"), "wt");
    Tree { _dir: dir, home }
}

fn session(id: &str, name: &str, path: &Path, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: path.to_path_buf(), attached: 0, activity }
}

fn pane(session_id: &str, path: &Path, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: path.to_path_buf(), title: "zsh".into(), active }
}

fn claude(key: &str, pid: i32, cwd: &Path) -> AgentRow {
    let status = RowStatus::Working(None);
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin: Origin::Tmux { tty: Some("ttys010".to_string()), session: Some("feature".to_string()) },
        display: display(&status),
        status,
        name: format!("agent-{key}"),
        cwd: Some(p(cwd)),
        session_id: None,
        pid: Some(pid),
        started_at_ms: None,
        changed_at_ms: NOW as u64 * 1000,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

/// `tmux_list` の手元の道の行: `build_rows` → `add_worktree_session_rows`。
fn listed(t: &Tree, sessions: &[TmuxSessionInfo], panes: &[TmuxPaneInfo], root: Option<&Path>, show_all: bool) -> Vec<TmuxSessionRow> {
    let clients = HashMap::new();
    let mut rows = build_rows(sessions, panes, root, &t.home, NOW, show_all, &clients);
    add_worktree_session_rows(&mut rows, sessions, panes, root, &t.home, NOW, &clients, &read_git_entry);
    rows
}

fn names(rows: &[TmuxSessionRow]) -> Vec<&str> {
    rows.iter().map(|r| r.name.as_str()).collect()
}

/// この木のセッション(名前= 居る所)。
fn everywhere(t: &Tree) -> (Vec<TmuxSessionInfo>, Vec<TmuxPaneInfo>) {
    let at = |rel: &str| t.home.join(rel);
    let sessions = vec![
        session("$1", "in-root", &at("proj"), 100),
        session("$2", "in-inner-worktree", &at("proj/.claude/worktrees/inner"), 200),
        session("$3", "in-worktree", &at("proj-feature"), 300),
        session("$4", "cd-to-worktree", &at("plain"), 400),
        session("$5", "in-other", &at("other"), 500),
        session("$6", "in-other-worktree", &at("other-wt"), 600),
        session("$7", "in-plain", &at("plain"), 700),
    ];
    let panes = vec![
        pane("$1", &at("proj/src"), true),
        pane("$2", &at("proj/.claude/worktrees/inner"), true),
        pane("$3", &at("proj-feature/src"), true),
        // 選んでいないペインだけが worktree の中(要件95 契約4 の 1:「どれかのペイン」)
        pane("$4", &at("plain"), true),
        pane("$4", &at("proj-feature/src"), false),
        pane("$5", &at("other"), true),
        pane("$6", &at("other-wt"), true),
        pane("$7", &at("plain"), true),
    ];
    (sessions, panes)
}

// ===========================================================================
// 契約2・6
// ===========================================================================

/// 指摘の場面: 外の worktree の 1 つのセッションに claude が 2 つ → そのセッションの 1 行に 2 つとも結ばれる(別々の行にならない)。
#[test]
fn ac111_5_two_agents_of_one_session_in_an_outside_worktree_are_in_that_sessions_row() {
    let t = tree();
    let wt = t.home.join("proj-feature");
    let sessions = vec![session("$8", "feature", &wt, 100)];
    let panes = vec![pane("$8", &wt, true), pane("$8", &wt.join("src"), false)];
    let mut rows = listed(&t, &sessions, &panes, Some(&t.home.join("proj")), false);
    assert_eq!(names(&rows), ["feature"], "the session of the repository's worktree outside the root is a row");

    let agents = [claude("pid:7001", 7001, &wt), claude("pid:7101", 7101, &wt.join("src"))];
    let parents = HashMap::from([(7001, 7000), (7101, 7100)]);
    let pane_sessions = HashMap::from([(7000, "$8".to_string()), (7100, "$8".to_string())]);
    attach_session_agents(&mut rows, &agents, &|pid| parents.get(&pid).copied(), &pane_sessions);
    let keys: Vec<&str> = rows[0].agents.iter().map(|a| a.key.as_str()).collect();
    assert_eq!(keys, ["pid:7001", "pid:7101"], "one session, one row, both agents in it");
}

/// 範囲: root の下と、そのリポジトリの外の worktree(シェルだけのセッションも。どれかのペインが中でも)。ほかのリポジトリ・その worktree・
/// git でないフォルダは出ない。並びは最後の動きの新しい順で、root の中の worktree は 1 回だけ。
#[test]
fn ac111_5_the_window_of_a_repository_lists_the_sessions_of_its_worktrees_once_newest_first() {
    let t = tree();
    let (sessions, panes) = everywhere(&t);
    let rows = listed(&t, &sessions, &panes, Some(&t.home.join("proj")), false);
    assert_eq!(names(&rows), ["cd-to-worktree", "in-worktree", "in-inner-worktree", "in-root"]);
}

/// 足した行の中身は `build_rows`(Show All)の同じセッションの行と同じ(フォルダは `~/…`・前面のペインの題・`path`)。
#[test]
fn ac111_5_an_added_row_reads_as_build_rows_makes_it() {
    let t = tree();
    let (sessions, panes) = everywhere(&t);
    let root = t.home.join("proj");
    let rows = listed(&t, &sessions, &panes, Some(&root), false);
    let all = build_rows(&sessions, &panes, Some(&root), &t.home, NOW, true, &HashMap::new());
    for row in &rows {
        assert_eq!(Some(row), all.iter().find(|r| r.id == row.id), "{}", row.name);
    }
    let added = rows.iter().find(|r| r.name == "in-worktree").expect("the worktree's session");
    assert_eq!((added.folder.as_str(), added.path.as_str()), ("~/proj-feature/src", p(&t.home.join("proj-feature/src")).as_str()));
}

/// 要件106 契約1 の 2: worktree のフォルダの窓・リポジトリの中のフォルダの窓・git でないフォルダの窓・root の無い窓は広がらない。
#[test]
fn ac111_5_any_other_window_lists_only_what_is_under_its_root() {
    let t = tree();
    let (sessions, panes) = everywhere(&t);
    for rel in ["proj-feature", "proj/src", "proj/.claude/worktrees/inner", "plain", "other-wt"] {
        let root = t.home.join(rel);
        let before = build_rows(&sessions, &panes, Some(&root), &t.home, NOW, false, &HashMap::new());
        assert_eq!(listed(&t, &sessions, &panes, Some(&root), false), before, "the window of {rel}");
    }
    assert_eq!(names(&listed(&t, &sessions, &panes, Some(&t.home.join("other")), false)), ["in-other-worktree", "in-other"], "another repository: its own");
    assert!(listed(&t, &sessions, &panes, None, false).is_empty(), "no root: nothing");
}

/// Show All は今のまま全部(1 回ずつ)。
#[test]
fn ac111_5_show_all_lists_every_session_once() {
    let t = tree();
    let (sessions, panes) = everywhere(&t);
    let root = t.home.join("proj");
    let all = build_rows(&sessions, &panes, Some(&root), &t.home, NOW, true, &HashMap::new());
    assert_eq!(all.len(), sessions.len(), "test setup");
    assert_eq!(listed(&t, &sessions, &panes, Some(&root), true), all);
}

// ===========================================================================
// tmux_list の配線(ソースの走査)
// ===========================================================================

#[test]
fn ac111_5_tmux_list_adds_the_worktrees_sessions_before_the_agents_are_attached() {
    let code = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join(TMUX_FILE)).unwrap();
    let start = code.find("pub async fn tmux_list(").expect("tmux_list");
    let body: String = code[start..]
        .split("\n}\n")
        .next()
        .unwrap()
        .lines()
        .filter(|l| !l.trim_start().starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n");
    let at = |needle: &str| body.find(needle).unwrap_or_else(|| panic!("tmux_list calls {needle}: {body}"));
    let (blocking, build, add, attach) = (at("blocking("), at("build_rows("), at("add_worktree_session_rows("), at("attach_session_agents("));
    assert!(blocking < build && build < add && add < attach, "in the blocking part: build_rows → add_worktree_session_rows → attach_session_agents: {body}");
    assert!(body.contains("read_git_entry"), "the `.git` files are read the way of 要件94・106 (read_git_entry): {body}");
}
