//! Issue #1022(ssh の root の窓の Agents のパネルにも、リポジトリの外の worktree で動くセッションを出す。要件106 のリモート版)の
//! 受け入れテスト — Rust 側(周回1)。
//! 正本= GitHub Issue #1022・docs/requirements/req-108.md 契約11・12・12b・15(AC-108-8・9・12)・docs/requirements/req-106.md 契約1・2・6
//! (手元で決めた範囲と印)。ページの側= `src/lib/agents/agent-panel.issue1022.acceptance.test.ts`、実機のゲート= `tests/e2e/specs/
//! req108-stage2-gate.e2e.ts`(panel の G1・G8、agents-window の S0・G6 f)と `scripts/gate-device/req108s2-fixtures.sh`。
//!
//! 起きていること: リモートのマシンで、リポジトリの外の worktree(cwd `/srv/proj-wt`。行の root は要件94 契約16 の読みで `/srv/proj`)で
//! 動く行は、Agents の窓で押すと `ssh://host/srv/proj` の窓が出るが、その窓の Agents のパネルの範囲(`remote_panel_rows`=cwd が root の下)に
//! 入らないので、`remote_row_of` が引けず、タブができない。手元は要件106 が `rows_in_root_and_worktrees` で広げてある。
//!
//! - 純関数(範囲): `remote_panel_rows_and_worktrees`(`remote_panel_rows` の行+行の root が窓の root と同じ所の行)
//! - 読み: `remote_panel_read` が各行に root を付け(Agents の窓と同じ `attach_roots` + `RemoteRead::root_of`)、`worktrees`(行の key →
//!   worktree のフォルダ)を付ける。git の事実はその読みのもの(REMOTE_COMMAND の roots の節)だけ。手書きの出力と、本物の
//!   `REMOTE_COMMAND` を `/bin/sh` で動かした出力の両方で見る
//! - つながり: Agents の窓が渡す key(要件103 の `root_open_plan`)が、開く窓のパネルの範囲で引け、押せば claude-attach の計画になる
//! - 配線(走査): `list_ssh_root`・`remote_row_of` が広げた関数で引く・一覧の答えに `worktrees` を入れる・`remote_panel_read` は
//!   この Mac の `.git` を読まない
//!
//! **実装の前に赤になる理由**: `vellis_lib::agent_panel::remote::remote_panel_rows_and_worktrees` と `RemotePanelRead::worktrees` が
//! まだ無い(このファイルはコンパイルで止まる。acceptance_req108b.rs の `panel_read` も `worktrees` の欄を書くので同じく止まる)。
//! 実装の後も、`remote_panel_read` が root を付けない・`list_ssh_root` が `worktrees: Default::default()`・`remote_row_of` が
//! `remote_panel_rows(` で引く、のどれかが残れば赤。
//!
//! ## implementer への契約(test-writer 2026-12-13。オーケストレーターの作りの方針 1〜5 に合わせた)
//! ```rust
//! // src-tauri/src/agent_panel/remote.rs
//! pub struct RemotePanelRead {
//!     … 今の欄(rows・sessions・parents・tmux_panes・home・claude・path)…,
//!     /// 行の key → その行の cwd がある worktree のフォルダ(行の cwd と同じ書き方: cwd が `~` で始まれば `~/…`、でなければ絶対)。
//!     /// その読みの行のうち worktree の中の行だけ(リポジトリの中の worktree も入る=要件106 質問10)。
//!     pub worktrees: BTreeMap<String, String>,
//! }
//! /// `remote_panel_rows(rows, root_path, home)` の行に加えて、行の root(`RowRoot.path`。絶対パス)が窓の root(`remote_root_path` で
//! /// `~`・`/~` を直したもの)と同じ所の行を、来た順に 1 回ずつ、変えずに返す。
//! pub fn remote_panel_rows_and_worktrees(rows: &[AgentRow], root_path: &str, home: Option<&str>) -> Vec<AgentRow>;
//! ```
//! - 「同じ所」は成分ごとの字面の一致(`remote_path_within` を両向きに当てる形でよい。末尾の `/` は無いものとして比べる)。`..` を
//!   含む root(行のも窓のも)・絶対でない行の root・空の行の root は合わない。root の無い行は cwd だけで決まる(`remote_panel_rows` と同じ)。
//!   窓の root がリポジトリの中のフォルダ(`/srv/proj/src`)や worktree のフォルダ(`/srv/proj-wt`)なら、行の root(`/srv/proj`)と同じ所で
//!   ないので、広がらない(要件106 契約1 の 2)。行の値だけで決める(`.git` もファイルも見ない)
//! - `remote_panel_read`: 行を作った後(`attach_tmux_sessions` の後でよい)、`attach_roots(&mut rows, home, &mut |cwd| read.root_of(Some(cwd)))`
//!   (agents/state.rs の Agents の窓と同じ)。`worktrees` は各行の cwd(`~` を home で直した絶対パス)を `git_root::resolve_worktree` に、
//!   その読みの git の事実(`RemoteRead::git_facts`。`RemoteRead::root_of` と同じ `git_at`)で渡して決める。この Mac の `.git`
//!   (`read_git_entry`)は読まない。REMOTE_COMMAND は変えない(cwd が `~/.claude` の下の行は、REMOTE_COMMAND が事実を出さないので
//!   worktree にならない)。`RemoteRead` に `worktree_of` のような関数を足して使ってもよい
//! - `commands/agent_panel.rs`: `list_ssh_root` は `remote_panel_rows_and_worktrees(` で行を出し(`remote_panel_rows(` は呼ばない)、
//!   答えの `worktrees` に、出した行のうち `read.worktrees` にある行の項目を入れる(読めなかったときは空)。`remote_row_of` も
//!   `remote_panel_rows_and_worktrees(` で引く(一覧と押下の範囲を同じにする)。Tauri command の数・引数・答えの型は変えない
//! - 変えないもの: `remote_panel_rows`(acceptance_req108b.rs の AC-108-8 が固定)・手元のパネル・Agents の窓の一覧と説明・REMOTE_COMMAND
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - 行の root が窓の root の「下」(入れ子のリポジトリ)や「上」の行は入れない。手元の `rows_in_root_and_worktrees` と同じ「同じ所」だけ
//! - 行の root の末尾の `/` は無いものとして比べる(`resolve_root` は末尾の `/` を付けないが、字面の成分の比べでは同じ所)
//! - 読めた行のうち root の節に事実の無い cwd(REMOTE_COMMAND が `~/.claude` の下を飛ばす・128 件を超えた)は、root が cwd そのもの
//!   (`RemoteRead::root_of` のまま)で、worktree にもしない。名前が worktree らしくても、この Mac のファイルを見て決めない
//! - `worktrees` は `RemotePanelRead` には機械の全部の行の分を持ち、一覧の答えには出した行の分だけを入れる(答えの絞りは走査では
//!   見きれないので、実機のゲート G1 で答えの `worktrees` の key が出した行の key だけであることを見る)
//! - acceptance_req108b.rs の `panel_read`(RemotePanelRead を作る手伝いの関数)に `worktrees: Default::default()` を足した(欄を足すと
//!   構造体のリテラルがコンパイルできないため。確かめていることは変えていない)。`ac108_9_l1_the_press_looks_the_key_up_in_the_range_only`
//!   は「`remote_row_of` が `remote_panel_rows(` で範囲に絞る」を固定していたので、広げた範囲の関数でもよい形に書き換えた(由谷
//!   2026-12-13 の指示=変わると決まった振る舞いを固定したテストは書き換えて記録する)
//! - 要件111 で改めた(2026-12-19): 押したときの引き方(`remote_row_of`)は一覧の範囲ではなく、そのマシンの読みのすべての行
//!   (`remote_panel_row(`)。`i1022_4_remote_row_of_looks_the_key_up_in_the_widened_range` を
//!   `i1022_4_remote_row_of_looks_the_key_up_in_every_row_of_the_machine` に書き換えた(区分・根拠・前後はそのテストの頭)

use std::collections::{BTreeMap, BTreeSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::remote::{
    remote_open_plan, remote_panel_read, remote_panel_rows, remote_panel_rows_and_worktrees, RemotePanelOpenPlan, RemotePanelRead,
};
use vellis_lib::agent_root::{root_open_plan, RootOpenPlan};
use vellis_lib::agents::claude_cli::ClaudeSession;
use vellis_lib::agents::remote::{facts_from_ps, parse_remote_output, remote_rows_with_facts, RemoteRowsInput, REMOTE_COMMAND};
use vellis_lib::agents::table::{
    all_machines_of, attach_roots, attach_tmux_sessions, display, AgentRow, AgentsSnapshot, Origin, RemoteMachine, RowRoot, RowStatus,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::tmux::remote::ssh_root_target;

const NOW: u64 = 1_796_800_000_000;
const ALICE: &str = "/home/alice";

// ===========================================================================
// helpers(ソース走査)— acceptance_req108b.rs と同じ形
// ===========================================================================

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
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

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn fn_body_opt(code: &str, name: &str) -> Option<String> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic))?;
    let params_open = code[start..].find('(')? + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{')? + params_close;
    let close = matching_close(code, open);
    Some(code[open + 1..close].to_string())
}

fn fn_body(code: &str, name: &str) -> String {
    fn_body_opt(code, name).unwrap_or_else(|| panic!("source must define `fn {name}`"))
}

fn idents(text: &str) -> Vec<String> {
    text.split(|c: char| !(c.is_alphanumeric() || c == '_'))
        .filter(|w| !w.is_empty() && !w.chars().next().unwrap().is_ascii_digit())
        .map(str::to_string)
        .collect()
}

/// `start_name` の本体と、そこから呼ぶ(`files` のどれかにある)関数の本体を `depth` 段まで足したもの。
fn reach_in(files: &[&str], start_name: &str, depth: usize) -> String {
    let codes: Vec<String> = files.iter().map(|rel| code_of(rel)).collect();
    let start = codes
        .iter()
        .find_map(|c| fn_body_opt(c, start_name))
        .unwrap_or_else(|| panic!("`fn {start_name}` in {files:?}"));
    let mut out = start.clone();
    let mut frontier = start;
    let mut seen: BTreeSet<String> = BTreeSet::new();
    seen.insert(start_name.to_string());
    for _ in 0..depth {
        let mut next = String::new();
        for ident in idents(&frontier) {
            if !seen.insert(ident.clone()) {
                continue;
            }
            if let Some(body) = codes.iter().find_map(|c| fn_body_opt(c, &ident)) {
                next.push('\n');
                next.push_str(&body);
            }
        }
        if next.is_empty() {
            break;
        }
        out.push_str(&next);
        frontier = next;
    }
    out
}

// ===========================================================================
// helpers(行)
// ===========================================================================

/// 行の root は `attach_roots` と同じ形(絶対パスと、`home` で縮めた表示)。
fn row(key: &str, cwd: Option<&str>, root: Option<&str>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin: Origin::Background { tty: None },
        display: display(&status),
        status,
        name: key.rsplit(':').next().unwrap_or(key).to_string(),
        cwd: cwd.map(str::to_string),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: root.map(|p| RowRoot { path: p.to_string(), display_path: p.to_string() }),
    }
}

fn keys(rows: &[AgentRow]) -> Vec<&str> {
    rows.iter().map(|r| r.key.as_str()).collect()
}

// ===========================================================================
// 1. 範囲(純関数): remote_panel_rows_and_worktrees
// ===========================================================================

/// Issue #1022 の形: リポジトリ `/srv/proj` の窓のパネルに、外の worktree(`/srv/proj-wt`。行の root は `/srv/proj`)の行が入る。
/// cwd が root の下の行は今までどおり。来た順に 1 回ずつ。今の `remote_panel_rows` は外の worktree の行を入れない(変えない)。
#[test]
fn i1022_1_the_rows_of_the_repositorys_worktrees_outside_it_join_its_panel() {
    let rows = vec![
        row("remote:mini:bg:a", Some("/srv/proj/src"), Some("/srv/proj")),
        row("remote:mini:bg:wt", Some("/srv/proj-wt"), Some("/srv/proj")),
        row("remote:mini:bg:other", Some("/srv/other"), Some("/srv/other")),
        row("remote:mini:bg:wtdeep", Some("/srv/proj-wt/deep/er"), Some("/srv/proj")),
        row("remote:mini:bg:root", Some("/srv/proj"), Some("/srv/proj")),
        row("remote:mini:bg:far", Some("/opt/wts/proj-feature"), Some("/srv/proj")),
    ];
    let want = ["remote:mini:bg:a", "remote:mini:bg:wt", "remote:mini:bg:wtdeep", "remote:mini:bg:root", "remote:mini:bg:far"];
    for root in ["/srv/proj", "/srv/proj/"] {
        assert_eq!(
            keys(&remote_panel_rows_and_worktrees(&rows, root, Some(ALICE))),
            want,
            "window root {root:?}: the rows under it and the rows whose root is it (its worktrees outside it), in the order they came, once"
        );
    }
    assert_eq!(
        keys(&remote_panel_rows(&rows, "/srv/proj", Some(ALICE))),
        ["remote:mini:bg:a", "remote:mini:bg:root"],
        "remote_panel_rows (契約11 の cwd の範囲) is left as it is"
    );
}

/// 「同じ所」は成分ごとの字面の一致: 名前の頭が同じだけ・`..`・入れ子(行の root が窓の root の下か上)・絶対でない root・空の root は外。
#[test]
fn i1022_1_only_a_root_that_is_the_same_place_widens_the_range() {
    let rows = vec![
        row("remote:mini:bg:prefix", Some("/srv/proj-other-wt"), Some("/srv/proj-other")),
        row("remote:mini:bg:x", Some("/srv/projx-wt"), Some("/srv/projx")),
        row("remote:mini:bg:slash", Some("/srv/wt-slash"), Some("/srv/proj/")),
        row("remote:mini:bg:dotdot", Some("/srv/wt-dotdot"), Some("/srv/x/../proj")),
        row("remote:mini:bg:nested", Some("/srv/wt-nested"), Some("/srv/proj/sub")),
        row("remote:mini:bg:parent", Some("/srv/wt-parent"), Some("/srv")),
        row("remote:mini:bg:relative", Some("/srv/wt-relative"), Some("srv/proj")),
        row("remote:mini:bg:empty", Some("/srv/wt-empty"), Some("")),
        row("remote:mini:bg:same", Some("/srv/wt-same"), Some("/srv/proj")),
    ];
    assert_eq!(
        keys(&remote_panel_rows_and_worktrees(&rows, "/srv/proj", Some(ALICE))),
        ["remote:mini:bg:slash", "remote:mini:bg:same"],
        "`/srv/proj-other`・`/srv/projx` are not `/srv/proj`; `..`, a nested or a parent root, a relative or an empty root are out"
    );
    assert!(
        remote_panel_rows_and_worktrees(&rows, "/srv/x/../proj", Some(ALICE)).is_empty(),
        "a window root with `..` holds nothing (as remote_panel_rows)"
    );
    assert!(remote_panel_rows_and_worktrees(&rows, "srv/proj", Some(ALICE)).is_empty(), "a window root that is not absolute holds nothing");
}

/// root の無い行は cwd だけで決まる(`remote_panel_rows` と同じ)。cwd の無い行・絶対にならない cwd は root が無ければ外。
#[test]
fn i1022_1_a_row_without_a_root_counts_by_its_cwd_alone() {
    let rows = vec![
        row("remote:mini:bg:wt-noroot", Some("/srv/proj-wt"), None),
        row("remote:mini:bg:in-noroot", Some("/srv/proj/a"), None),
        row("remote:mini:bg:nocwd", None, None),
        row("remote:mini:bg:relative", Some("proj/a"), None),
        row("remote:mini:bg:dotdot", Some("/srv/proj/../proj-wt"), None),
    ];
    assert_eq!(
        keys(&remote_panel_rows_and_worktrees(&rows, "/srv/proj", Some(ALICE))),
        ["remote:mini:bg:in-noroot"],
        "no root: under the window root by its cwd or not at all"
    );
}

/// 窓の root がリポジトリの中のフォルダ・worktree のフォルダなら、広がらない(要件106 契約1 の 2 と同じ)。
#[test]
fn i1022_1_a_window_of_a_folder_inside_the_repository_or_of_a_worktree_does_not_widen() {
    let rows = vec![
        row("remote:mini:bg:src", Some("/srv/proj/src"), Some("/srv/proj")),
        row("remote:mini:bg:wt", Some("/srv/proj-wt"), Some("/srv/proj")),
        row("remote:mini:bg:wtsub", Some("/srv/proj-wt/lib"), Some("/srv/proj")),
        row("remote:mini:bg:root", Some("/srv/proj"), Some("/srv/proj")),
        row("remote:mini:bg:docs", Some("/srv/proj/docs"), Some("/srv/proj")),
    ];
    assert_eq!(
        keys(&remote_panel_rows_and_worktrees(&rows, "/srv/proj/src", Some(ALICE))),
        ["remote:mini:bg:src"],
        "the window of /srv/proj/src: only the rows under it (the worktree outside and the rest of the repository are not)"
    );
    assert_eq!(
        keys(&remote_panel_rows_and_worktrees(&rows, "/srv/proj-wt", Some(ALICE))),
        ["remote:mini:bg:wt", "remote:mini:bg:wtsub"],
        "the window of the worktree's folder: only the rows under it (not the repository's)"
    );
}

/// 窓の root は `~`・`~/…`・`/~/…` でも書ける(リモートのホームで直す)。行の cwd は `~` 付き(要件94 の行)・行の root は絶対。
#[test]
fn i1022_1_roots_and_rows_written_from_the_remotes_home() {
    let rows = vec![
        row("remote:mini:bg:wt", Some("~/w/proj-wt"), Some("/home/alice/w/proj")),
        row("remote:mini:bg:src", Some("~/w/proj/src"), Some("/home/alice/w/proj")),
        row("remote:mini:bg:other", Some("~/w/proj-other"), Some("/home/alice/w/proj-other")),
    ];
    let want = ["remote:mini:bg:wt", "remote:mini:bg:src"];
    for root in ["~/w/proj", "/~/w/proj", "/~/w/proj/", "/home/alice/w/proj"] {
        assert_eq!(keys(&remote_panel_rows_and_worktrees(&rows, root, Some(ALICE))), want, "window root {root:?} on the home /home/alice");
    }
    assert!(remote_panel_rows_and_worktrees(&rows, "~/w/proj", None).is_empty(), "a root from the home cannot be placed without the home");
    assert_eq!(
        keys(&remote_panel_rows_and_worktrees(&rows, "~", Some(ALICE))),
        ["remote:mini:bg:wt", "remote:mini:bg:src", "remote:mini:bg:other"],
        "the home's window: every row under it (by cwd)"
    );
}

/// 行は変えずに返す。同じ行は 1 回だけ。今の `remote_panel_rows` の行はみな入り、並びも保つ。
#[test]
fn i1022_1_rows_come_back_unchanged_once_in_order_and_include_the_cwd_range() {
    let mut rows = vec![
        row("remote:mini:bg:1", Some("/srv/proj-wt"), Some("/srv/proj")),
        row("remote:mini:bg:2", Some("/srv/proj"), Some("/srv/proj")),
        row("remote:mini:bg:3", Some("/srv/else"), Some("/srv/else")),
        row("remote:mini:bg:4", Some("/srv/proj/a/b"), Some("/srv/proj")),
        row("remote:mini:bg:5", Some("/srv/proj-wt2/x"), Some("/srv/proj")),
    ];
    rows[0].name = "the worktree's".to_string();
    rows[0].msg = Some("message".to_string());
    let wide = remote_panel_rows_and_worktrees(&rows, "/srv/proj", Some(ALICE));
    assert_eq!(keys(&wide), ["remote:mini:bg:1", "remote:mini:bg:2", "remote:mini:bg:4", "remote:mini:bg:5"]);
    for r in &wide {
        assert_eq!(Some(r), rows.iter().find(|x| x.key == r.key), "{}: unchanged", r.key);
    }
    let narrow = remote_panel_rows(&rows, "/srv/proj", Some(ALICE));
    let in_wide: Vec<&str> = keys(&wide).into_iter().filter(|k| narrow.iter().any(|n| n.key == *k)).collect();
    assert_eq!(in_wide, keys(&narrow), "every row of remote_panel_rows is there, in the same order");
}

// ===========================================================================
// 2. 読み: remote_panel_read が root と worktrees を付ける
// ===========================================================================

/// 手書きの REMOTE_COMMAND の出力(要件94 の linux の素材の頭と ps を使い、claude の一覧と roots の節だけ差し替える)。
/// ホームは `/home/someone`。セッションは pid の無い Background(ps と結びつかない)。
fn hand_output(sessions: &[(&str, Option<&str>)], roots: &[&str]) -> String {
    let base = std::fs::read_to_string(manifest_dir().join("tests/fixtures/req94/remote-output-linux.txt")).expect("the req94 fixture");
    let head = &base[..base.find("__VELLIS_AGENTS_BEGIN__").expect("agents begin")];
    let after_agents = &base[base.find("__VELLIS_AGENTS_END__").expect("agents end")..];
    let ps_end = after_agents.find("__VELLIS_PS_END__").expect("ps end") + "__VELLIS_PS_END__".len();
    let middle = &after_agents[..ps_end];
    let items: Vec<String> = sessions
        .iter()
        .map(|(name, cwd)| {
            let cwd = cwd.map(|c| format!("\"cwd\": {}, ", serde_json::to_string(c).unwrap())).unwrap_or_default();
            format!("{{\"id\": \"{name}\", {cwd}\"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": \"sid-{name}\", \"name\": \"{name}\", \"state\": \"idle\"}}")
        })
        .collect();
    format!(
        "{head}__VELLIS_AGENTS_BEGIN__\n[{}]\n{middle}\n__VELLIS_TMUX_BEGIN__\n__VELLIS_TMUX_END__\n__VELLIS_ROOTS_BEGIN__\n{}\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n",
        items.join(",\n"),
        roots.join("\n")
    )
}

const SOMEONE: &str = "/home/someone";

fn sample_sessions() -> Vec<(&'static str, Option<&'static str>)> {
    vec![
        ("repo", Some("/home/someone/w/proj")),
        ("src", Some("/home/someone/w/proj/src")),
        ("wt", Some("/home/someone/w/proj-wt")),
        ("wtsub", Some("/home/someone/w/proj-wt/lib")),
        ("inner", Some("/home/someone/w/proj/.claude/worktrees/x/src")),
        ("rel", Some("/home/someone/w/proj-rel")),
        ("srv", Some("/srv/app-wt")),
        ("sub", Some("/home/someone/w/proj/mods/sub")),
        ("plain", Some("/home/someone/plain")),
        ("unreported", Some("/home/someone/w/proj-wt2")),
        ("broken", Some("/home/someone/w/broken")),
        ("nocwd", None),
    ]
}

fn sample_roots() -> Vec<&'static str> {
    vec![
        "c /home/someone/w/proj",
        "d /home/someone/w/proj",
        "c /home/someone/w/proj/src",
        "d /home/someone/w/proj",
        "c /home/someone/w/proj-wt",
        "f /home/someone/w/proj-wt",
        "l gitdir: /home/someone/w/proj/.git/worktrees/proj-wt",
        "c /home/someone/w/proj-wt/lib",
        "f /home/someone/w/proj-wt",
        "l gitdir: /home/someone/w/proj/.git/worktrees/proj-wt",
        "c /home/someone/w/proj/.claude/worktrees/x/src",
        "f /home/someone/w/proj/.claude/worktrees/x",
        "l gitdir: /home/someone/w/proj/.git/worktrees/x",
        "c /home/someone/w/proj-rel",
        "f /home/someone/w/proj-rel",
        "l gitdir: ../proj/.git/worktrees/proj-rel",
        "c /srv/app-wt",
        "f /srv/app-wt",
        "l gitdir: /srv/app/.git/worktrees/app-wt",
        "c /home/someone/w/proj/mods/sub",
        "f /home/someone/w/proj/mods/sub",
        "l gitdir: ../../.git/modules/sub",
        "c /home/someone/plain",
        "c /home/someone/w/broken",
        "u /home/someone/w/broken",
    ]
}

fn by_name<'a>(rows: &'a [AgentRow], name: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.name == name).unwrap_or_else(|| panic!("a row named {name} in {:?}", keys(rows)))
}

/// 2: 読みの行は、Agents の窓と同じ root(`attach_roots` + `RemoteRead::root_of`。その読みの git の事実だけ)を持つ。
/// `worktrees` は worktree の中の行だけ(外・中・相対の gitdir・ホームの外)。値は行の cwd と同じ書き方。サブモジュール・
/// `.git` フォルダ・読めない `.git`・事実の無い cwd・cwd の無い行は入らない。
#[test]
fn i1022_2_the_read_gives_each_row_its_root_and_the_worktree_it_runs_in() {
    let output = hand_output(&sample_sessions(), &sample_roots());
    let read: RemotePanelRead = remote_panel_read("mini", &output, NOW).unwrap_or_else(|e| panic!("the output reads: {e:?}\n{output}"));
    assert_eq!(read.home.as_deref(), Some(SOMEONE), "fixture: the home");
    assert_eq!(read.rows.len(), sample_sessions().len(), "fixture: one row per session: {:?}", keys(&read.rows));
    assert_eq!(by_name(&read.rows, "wt").cwd.as_deref(), Some("~/w/proj-wt"), "fixture: the rows' cwd is written with ~ (要件94)");

    let proj = Some(RowRoot { path: "/home/someone/w/proj".into(), display_path: "~/w/proj".into() });
    for name in ["repo", "src", "wt", "wtsub", "inner", "rel"] {
        assert_eq!(by_name(&read.rows, name).root, proj, "{name}: the repository (its worktrees inside and outside it too)");
    }
    assert_eq!(by_name(&read.rows, "srv").root, Some(RowRoot { path: "/srv/app".into(), display_path: "/srv/app".into() }));
    assert_eq!(
        by_name(&read.rows, "sub").root,
        Some(RowRoot { path: "/home/someone/w/proj/mods/sub".into(), display_path: "~/w/proj/mods/sub".into() }),
        "a submodule's .git file: its own folder"
    );
    assert_eq!(by_name(&read.rows, "plain").root, Some(RowRoot { path: "/home/someone/plain".into(), display_path: "~/plain".into() }));
    assert_eq!(
        by_name(&read.rows, "unreported").root,
        Some(RowRoot { path: "/home/someone/w/proj-wt2".into(), display_path: "~/w/proj-wt2".into() }),
        "a cwd the read reported nothing of: the cwd itself"
    );
    assert_eq!(by_name(&read.rows, "broken").root, Some(RowRoot { path: "/home/someone/w/broken".into(), display_path: "~/w/broken".into() }));
    assert_eq!(by_name(&read.rows, "nocwd").root, None, "no cwd: no root (Other)");

    // The same roots as the Agents window gives the same run (agents/state.rs: attach_roots with RemoteRead::root_of).
    let parsed = parse_remote_output(&output).expect("parses");
    let facts = facts_from_ps(&parsed.ps);
    let no_unread = |_: &ClaudeSession| false;
    let mut expected = remote_rows_with_facts(
        &RemoteRowsInput { host: "mini", sessions: &parsed.sessions, ps: &parsed.ps, completed_unread: &no_unread, home: parsed.home.as_deref(), now_ms: NOW },
        &facts,
    );
    let parent_of = |pid: i32| facts.get(&pid).map(|f| f.parent);
    attach_tmux_sessions(&mut expected, &parent_of, &parsed.tmux_panes);
    attach_roots(&mut expected, parsed.home.as_deref(), &mut |cwd: &str| parsed.root_of(Some(cwd)));
    assert_eq!(read.rows, expected, "the panel's rows are the machine's rows with the Agents window's roots, otherwise as before");

    let key = |name: &str| by_name(&read.rows, name).key.clone();
    let want: BTreeMap<String, String> = [
        (key("wt"), "~/w/proj-wt"),
        (key("wtsub"), "~/w/proj-wt"),
        (key("inner"), "~/w/proj/.claude/worktrees/x"),
        (key("rel"), "~/w/proj-rel"),
        (key("srv"), "/srv/app-wt"),
    ]
    .into_iter()
    .map(|(k, v)| (k, v.to_string()))
    .collect();
    assert_eq!(
        read.worktrees, want,
        "row key → the worktree folder, written as the row's cwd is (`~/…` under the home, else absolute); only the rows in a worktree"
    );
}

/// 2: roots の節の無い出力(古い形)・節の壊れた出力でも読める。root は cwd そのもの・worktree は無い。
#[test]
fn i1022_2_an_output_without_the_roots_section_reads_with_no_worktree() {
    let output = hand_output(&sample_sessions(), &sample_roots());
    let at = output.find("__VELLIS_ROOTS_BEGIN__").unwrap();
    let end = output.find("__VELLIS_ROOTS_END__").unwrap() + "__VELLIS_ROOTS_END__\n".len();
    let without = format!("{}{}", &output[..at], &output[end..]);
    assert!(!without.contains("__VELLIS_ROOTS_BEGIN__"));
    let read = remote_panel_read("mini", &without, NOW).unwrap_or_else(|e| panic!("reads without the roots section: {e:?}"));
    assert!(read.worktrees.is_empty(), "no facts: no worktree: {:?}", read.worktrees);
    assert_eq!(
        by_name(&read.rows, "wt").root,
        Some(RowRoot { path: "/home/someone/w/proj-wt".into(), display_path: "~/w/proj-wt".into() }),
        "no facts: the root is the cwd itself (as the Agents window)"
    );
    assert_eq!(
        keys(&remote_panel_rows_and_worktrees(&read.rows, "/home/someone/w/proj", Some(SOMEONE))),
        keys(&remote_panel_rows(&read.rows, "/home/someone/w/proj", Some(SOMEONE))),
        "without the facts the panel's range is the cwd's"
    );
}

/// 2→1: 読んだ行で、リポジトリの窓のパネルに外の worktree の行が入る(Issue #1022 の形)。今の範囲(`remote_panel_rows`)では入らない。
#[test]
fn i1022_2_the_read_rows_of_an_outside_worktree_are_in_the_repositorys_panel() {
    let read = remote_panel_read("mini", &hand_output(&sample_sessions(), &sample_roots()), NOW).expect("reads");
    let names = |rows: Vec<AgentRow>| rows.into_iter().map(|r| r.name).collect::<Vec<_>>();
    // The rows of `set` in the order the read gave them.
    let in_order = |set: &[&str]| read.rows.iter().filter(|r| set.contains(&r.name.as_str())).map(|r| r.name.clone()).collect::<Vec<_>>();
    assert_eq!(
        names(remote_panel_rows(&read.rows, "/home/someone/w/proj", read.home.as_deref())),
        in_order(&["repo", "src", "inner", "sub"]),
        "fixture: the cwd range has the repository's own folders only (the bug of #1022)"
    );
    for root in ["/home/someone/w/proj", "~/w/proj"] {
        assert_eq!(
            names(remote_panel_rows_and_worktrees(&read.rows, root, read.home.as_deref())),
            in_order(&["repo", "src", "wt", "wtsub", "inner", "rel", "sub"]),
            "{root:?}: the repository's rows and its worktrees' outside it, in the order they came"
        );
    }
    assert_eq!(names(remote_panel_rows_and_worktrees(&read.rows, "/srv/app", read.home.as_deref())), ["srv"], "a repository outside the home");
    assert_eq!(
        names(remote_panel_rows_and_worktrees(&read.rows, "/home/someone/w/proj-wt", read.home.as_deref())),
        in_order(&["wt", "wtsub"]),
        "the worktree's own window: its rows only"
    );
}

// ---------------------------------------------------------------------------
// 2: 本物の REMOTE_COMMAND(sshd 無し・/bin/sh)を、本物の worktree の木に当てる
// ---------------------------------------------------------------------------

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn p(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// 利用者の設定を読まない git(準備にだけ使う。実装は git のコマンドを使わない)。
fn git(dir: &Path, home: &Path, args: &[&str]) -> bool {
    Command::new("git")
        .current_dir(dir)
        .env("HOME", home)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(["-c", "user.name=Vellis Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"])
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

/// `REMOTE_COMMAND` を 1 回(acceptance_req94_roots.rs の `run_remote_command` と同じ環境の作り方。tmux は一時のソケットのフォルダ)。
fn run_remote_command(home: &Path, tmux_tmpdir: &Path) -> String {
    let mut child = Command::new("/bin/sh")
        .arg("-c")
        .arg(REMOTE_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", tmux_tmpdir)
        .current_dir(home)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn /bin/sh");
    let mut stdout = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        stdout.read_to_end(&mut buf).unwrap();
        String::from_utf8_lossy(&buf).into_owned()
    });
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            panic!("the remote command must finish on its own");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    reader.join().unwrap()
}

/// 2: 本物の REMOTE_COMMAND の出力(roots の節はリモートのシェルが `.git` を見て書く)を `remote_panel_read` に渡すと、外の worktree・
/// 中の worktree の行に worktree のフォルダが付き、root はリポジトリ。リポジトリの窓の範囲に外の worktree の行が入る。
/// git があれば本物の `git worktree add`、無ければ git と同じ形の `.git` のファイルを書く。
#[test]
fn i1022_2_the_real_remote_command_reports_the_worktrees() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let keep = tempfile::tempdir().unwrap();
    let t = keep.path().canonicalize().unwrap();
    let home = t.join("home");
    let w = home.join("w");
    let repo = w.join("proj");
    let wt = w.join("proj-wt");
    let inner = repo.join(".claude/worktrees/x");
    std::fs::create_dir_all(repo.join("src")).unwrap();
    let real_git = git(&w, &home, &["init", "-q", "proj"])
        && git(&repo, &home, &["commit", "-q", "--allow-empty", "-m", "init"])
        && git(&repo, &home, &["worktree", "add", "-q", "-b", "outside", "../proj-wt"])
        && git(&repo, &home, &["worktree", "add", "-q", "-b", "inside", ".claude/worktrees/x"]);
    if !real_git {
        eprintln!("no git to prepare the worktrees: writing the .git files git writes");
        std::fs::create_dir_all(repo.join(".git/worktrees/proj-wt")).unwrap();
        std::fs::create_dir_all(repo.join(".git/worktrees/x")).unwrap();
        std::fs::create_dir_all(&wt).unwrap();
        std::fs::create_dir_all(&inner).unwrap();
        std::fs::write(wt.join(".git"), format!("gitdir: {}\n", p(&repo.join(".git/worktrees/proj-wt")))).unwrap();
        std::fs::write(inner.join(".git"), format!("gitdir: {}\n", p(&repo.join(".git/worktrees/x")))).unwrap();
    }
    assert!(repo.join(".git").is_dir() && wt.join(".git").is_file() && inner.join(".git").is_file(), "fixture: a repository and two worktrees");
    std::fs::create_dir_all(wt.join("lib")).unwrap();
    std::fs::create_dir_all(inner.join("src")).unwrap();
    let tmux_dir = t.join("tmux");
    std::fs::create_dir_all(&tmux_dir).unwrap();

    let sessions: Vec<(&str, String)> = vec![
        ("src", p(&repo.join("src"))),
        ("wt", p(&wt)),
        ("wtlib", p(&wt.join("lib"))),
        ("inner", p(&inner.join("src"))),
    ];
    let items: Vec<String> = sessions
        .iter()
        .map(|(name, cwd)| {
            format!(
                "{{\"id\": \"{name}\", \"cwd\": {}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": \"sid-{name}\", \"name\": \"{name}\", \"state\": \"idle\"}}",
                serde_json::to_string(cwd).unwrap()
            )
        })
        .collect();
    let json_file = t.join("agents.json");
    std::fs::write(&json_file, format!("[{}]", items.join(", "))).unwrap();
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(
        bin.join("claude"),
        format!(
            "#!/bin/sh\nif [ \"$1\" = \"agents\" ] && [ \"$2\" = \"--json\" ]; then cat '{}'; exit 0; fi\necho 'error: unknown command' >&2\nexit 1\n",
            p(&json_file)
        ),
    )
    .unwrap();
    make_executable(&bin.join("claude"));

    let stdout = run_remote_command(&home, &tmux_dir);
    let read = remote_panel_read("mini", &stdout, NOW).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    assert_eq!(read.home.as_deref(), Some(p(&home).as_str()), "fixture: the remote's home");
    let proj = Some(RowRoot { path: p(&repo), display_path: "~/w/proj".into() });
    for name in ["src", "wt", "wtlib", "inner"] {
        assert_eq!(by_name(&read.rows, name).root, proj, "{name}: the root is the repository\n--- stdout ---\n{stdout}");
    }
    let key = |name: &str| by_name(&read.rows, name).key.clone();
    let want: BTreeMap<String, String> = [(key("wt"), "~/w/proj-wt"), (key("wtlib"), "~/w/proj-wt"), (key("inner"), "~/w/proj/.claude/worktrees/x")]
        .into_iter()
        .map(|(k, v)| (k, v.to_string()))
        .collect();
    assert_eq!(read.worktrees, want, "the worktree folders the run reported\n--- stdout ---\n{stdout}");
    let panel: BTreeSet<String> = remote_panel_rows_and_worktrees(&read.rows, &p(&repo), read.home.as_deref()).into_iter().map(|r| r.name).collect();
    let all: BTreeSet<String> = ["src", "wt", "wtlib", "inner"].into_iter().map(str::to_string).collect();
    assert_eq!(panel, all, "the repository's window lists its worktree outside it");
}

// ===========================================================================
// 4. つながり: Agents の窓が渡す key を、開いた窓のパネルが引ける(契約12b・AC-108-12)
// ===========================================================================

fn snapshot_of(remotes: &[RemoteMachine]) -> AgentsSnapshot {
    AgentsSnapshot {
        machines: all_machines_of(Vec::new(), remotes),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: 0,
    }
}

/// Agents の窓の行(同じ読みの行・同じ root)を押すと、行の root の ssh の窓が開いて key が渡る。その窓(`ssh_root_target` で
/// 窓の root を読む)のパネルの範囲で、外の worktree の行が引け、押せば claude-attach の計画になる(今の範囲では引けない=#1022)。
#[test]
fn i1022_4_the_key_handed_from_the_agents_window_is_found_in_the_opened_windows_panel() {
    let read = remote_panel_read("mini", &hand_output(&sample_sessions(), &sample_roots()), NOW).expect("reads");
    let mut machine = RemoteMachine::new("mini");
    machine.apply_rows(read.rows.clone(), NOW);
    let snapshot = snapshot_of(&[machine]);
    for name in ["wt", "wtsub", "rel"] {
        let row = by_name(&read.rows, name).clone();
        let plan = root_open_plan(&snapshot, &row.key, &[], &[]);
        let Some(RootOpenPlan::Open { root, session_key: Some(handed) }) = plan.clone() else {
            panic!("{name}: the Agents window opens the row's ssh root with its key: {plan:?}");
        };
        assert_eq!(root, "ssh://mini/home/someone/w/proj", "{name}: the window of the repository (the row's root)");
        assert_eq!(handed, row.key);
        let (host, root_path) = ssh_root_target(&root).expect("an ssh root");
        assert_eq!(host, "mini");
        assert!(
            remote_panel_rows(&read.rows, &root_path, read.home.as_deref()).iter().all(|r| r.key != handed),
            "{name}: fixture — the cwd range does not find it (the bug of #1022)"
        );
        let found = remote_panel_rows_and_worktrees(&read.rows, &root_path, read.home.as_deref()).into_iter().find(|r| r.key == handed);
        let found = found.unwrap_or_else(|| panic!("{name}: the opened window's panel finds the key {handed}"));
        assert_eq!(found, row, "{name}: the same row");
        let sessions = parse_remote_output(&hand_output(&sample_sessions(), &sample_roots())).expect("parses").sessions;
        assert_eq!(
            remote_open_plan(&found, &sessions, None),
            Some(RemotePanelOpenPlan::Attach { id: name.to_string(), name: name.to_string() }),
            "{name}: a press opens its claude-attach tab (契約12 (j))"
        );
    }
}

// ===========================================================================
// 3・4. 配線(走査)
// ===========================================================================

fn panel_commands_code() -> String {
    code_of("src/commands/agent_panel.rs")
}

/// 3: ssh の root の一覧は広げた範囲で行を出し、答えの `worktrees` に読みの worktree を入れる(今は `Default::default()`)。
#[test]
fn i1022_3_list_ssh_root_lists_the_widened_range_with_its_worktrees() {
    let body = fn_body(&panel_commands_code(), "list_ssh_root");
    assert!(body.contains("remote_panel_rows_and_worktrees("), "list_ssh_root lists the rows with remote_panel_rows_and_worktrees");
    assert!(!body.contains("remote_panel_rows("), "list_ssh_root no longer lists the cwd range only (remote_panel_rows)");
    let flat = squash(&body);
    assert!(!flat.contains("worktrees:Default::default()"), "the answer's worktrees are no longer always empty");
    assert!(flat.contains(".worktrees"), "the answer's worktrees come from the read's (`read.worktrees`)");
}

/// 4: 押したときの引き方。
///
/// 要件111 で改めた(2026-12-19・区分=仕様の変更に合わせる。根拠= req-111.md 契約2 の 3・14(Sessions のパネルの tmux のセッションの行は、
/// そのマシンの読みのすべてのエージェントを子の行に持ち、子の行は押して開ける)と、手元の `agent_panel_open` が `local_rows(` で引くこと
/// (acceptance_req111.rs `ac111_5_a_row_shown_by_show_all_can_be_opened_and_ended`)。オーケストレーターの指示 P1)。
/// 前の期待= 「`remote_row_of` は `remote_panel_rows_and_worktrees(`(一覧の範囲)で引き、マシンのすべての行からは引かない」。
/// 後の期待= 「`remote_row_of` はそのマシンの読みのすべての行から、そのマシンの key だけを `remote_panel_row(` で引く。範囲の関数
/// (`remote_panel_rows(`・`remote_panel_rows_and_worktrees(`)では絞らない」。振る舞いは acceptance_req111c.rs の `p1_*`。
/// 一覧(`list_ssh_root`)が広げた範囲で行を出すこと(i1022_3)と、Agents の窓が渡す key が引けること(上の i1022_4)は変えない。
#[test]
fn i1022_4_remote_row_of_looks_the_key_up_in_every_row_of_the_machine() {
    let code = panel_commands_code();
    let body = fn_body(&code, "remote_row_of");
    assert!(body.contains("remote_panel_row("), "remote_row_of looks the key up with remote_panel_row (every row of the machine's read)");
    for range in ["remote_panel_rows(", "remote_panel_rows_and_worktrees("] {
        assert!(!body.contains(range), "remote_row_of no longer narrows the rows to the panel's range (`{range}`)");
    }
}

/// 2: 読みの root と worktree は、その読みの git の事実から(`attach_roots`・`resolve_worktree`)。この Mac の `.git` は読まない。
/// 範囲の関数も行の値だけで決める。
#[test]
fn i1022_2_the_read_takes_roots_and_worktrees_from_the_runs_own_facts() {
    let files = ["src/agent_panel/remote.rs", "src/agents/remote.rs", "src/agents/table.rs", "src/git_root.rs"];
    let text = reach_in(&files, "remote_panel_read", 4);
    for needle in ["attach_roots(", "resolve_worktree("] {
        assert!(text.contains(needle), "remote_panel_read reaches `{needle}`");
    }
    for forbidden in ["read_git_entry", "canonicalize("] {
        assert!(!text.contains(forbidden), "remote_panel_read never looks at this Mac's files (`{forbidden}`)");
    }
    let range = reach_in(&files, "remote_panel_rows_and_worktrees", 3);
    for forbidden in ["read_git_entry", "canonicalize(", "std::fs", "git_facts"] {
        assert!(!range.contains(forbidden), "the range is decided from the rows' values only (`{forbidden}`)");
    }
    assert!(!code_of("src/agent_panel/remote.rs").contains("read_git_entry"), "agent_panel/remote.rs never reads this Mac's .git");
}
