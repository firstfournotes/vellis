//! 要件111(tmux のパネルと Agents のパネルを 1 つの Sessions のパネルにまとめ、セッションを Claude Code・Codex・Terminal の種類で扱う)
//! ステージ1(手元の窓)周回1 の受け入れテスト — Rust の側。
//! 正本= docs/requirements/req-111.md 契約2〜8・11・14・17 / AC-111-2・3・5・7・11・12・16・17 の Rust の部分。
//! 画面の側の純関数(種類・行・並び・右クリックの項目)は src/lib/sessions/session-rows.req111.acceptance.test.ts。
//! パネルの表・File メニュー・見出し・部品は周回2。
//!
//! 要件129 で改めた(2026-12-23・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3): Dashboard の tmux の区画が無くなり、
//! `build_dashboard_groups`・`TmuxRootGroup`・`list_remote` が無い。前= Dashboard の組の行にも `path`(ac111_14_…_carry_the_path_too)・
//! `list_remote` も名前で結ぶ(ac111_3_the_listings_…)・後= 手元の一覧と ssh の root の一覧だけ(残る期待は同じ)。
//!
//! ## 実装への契約(test-writer 2026-12-18 周回1。implementer はこれに従う)
//!
//! 1. `TmuxSessionRow`(`src/tmux/mod.rs`)に 2 つ足す:
//!    ```rust
//!    pub path: String,             // 前面のペイン(active の窓の active のペイン、無ければ最初のペイン)の今のフォルダ(tmux が答えたまま。
//!                                  // ペインが無い・空ならセッションのフォルダ)。Copy Folder Path(契約14)に使う
//!    #[serde(skip_serializing_if = "Vec::is_empty")]
//!    pub agents: Vec<AgentRow>,    // このセッションのペインで動くエージェントの行(下の 2・3 で結ぶ。作った直後は空)
//!    ```
//!    `build_rows`・`build_remote_rows` の行のどちらにも `path` を入れる(手元・ssh の root)。
//!    `AgentRow` は `Eq` でないので、`TmuxSessionRow` の `Eq` の derive は外してよい(`PartialEq` は残す)。
//!
//! 2. 新しいモジュール `src/sessions.rs`(lib.rs に `pub mod sessions;`)。command は置かない:
//!    ```rust
//!    /// `list-panes -a -F`: ペインの pid とそのセッションの id(契約2・3 で、エージェントの行をセッションの行に結ぶ)。
//!    pub const PANE_SESSION_IDS_FORMAT: &str = "#{pane_pid} #{session_id}";
//!    /// その出力: ペインの pid → セッションの id。pid が数でない・id が `$` と数字でない・語の数が 2 でない行は飛ばす。
//!    pub fn parse_pane_session_ids(out: &str) -> HashMap<i32, String>;
//!    /// 手元(契約2・3): `agents` の行を、そのペインのセッション(id)の行の `agents` に、来た順で 1 回ずつ足す。
//!    /// - `Origin::TmuxBackground`(要件109 のペインから付いている Background。`claude agents` のペインも)→ その `pane_pid` のセッション
//!    /// - ほかの行で pid があるもの → pid から親をたどって(#963 の `pane_up_the_parents` と同じたどり方)最初に当たるペインのセッション
//!    /// - 当たらない行(tmux の外・ペインが無い・pid が無い・一覧に無いセッション)は足さない。状態の無い agent view の行も足す
//!    ///   (種類に数えないのは画面の側)
//!    pub fn attach_session_agents(rows: &mut [TmuxSessionRow], agents: &[AgentRow], parent_of: &dyn Fn(i32) -> Option<i32>,
//!                                 pane_sessions: &HashMap<i32, String>);
//!    /// SSH のマシン・ssh の root(C-1 の決定): 同じ回に読んだ行を、行の tmux のセッションの名前(`Origin::Tmux { session: Some(..) }`・
//!    /// `Origin::TmuxBackground { session, .. }`)で同じ名前の行に足す。名前の無い行・名前の合わない行は足さない。来た順で 1 回ずつ
//!    pub fn attach_session_agents_by_name(rows: &mut [TmuxSessionRow], agents: &[AgentRow]);
//!    /// 契約7・8・(f): 作るセッションの名前。`requested` が空か空白だけなら既定の名前(`default_tmux_session_name(folder_name, existing)`=
//!    /// そのフォルダの名前・あれば -2・-3…)。ほかは `sanitize_tmux_session_name` で直した名前(残らなければ Err(TMUX_EMPTY_NAME_MESSAGE))。
//!    /// 同じ名前があるかは今のまま作る直前に見る(ここでは見ない)
//!    pub fn new_session_name(requested: &str, folder_name: &str, existing: &[&str]) -> Result<String, String>;
//!    /// 契約8(Open in Terminal): 作るセッションの作業のフォルダ。`folder` が無ければ `root`。あれば `file://` の URI で、root かその下
//!    /// (要件76 契約5 の `validate_terminal_cwd` と同じ決まり: `..` は断る・`/a/notes-other` は `/a/notes` の下でない・% を解く)。
//!    /// 外・`ssh://`・URI でないものは Err
//!    pub fn new_session_cwd(root: &Path, folder: Option<&str>) -> Result<PathBuf, String>;
//!    /// 契約11(m): `list-panes -a -F`: セッションの id・窓が active か・ペインが active か・ペインの pid(空白区切り)。
//!    pub const ACTIVE_PANE_PIDS_FORMAT: &str = "#{session_id} #{window_active} #{pane_active} #{pane_pid}";
//!    /// その出力: セッションの id → 選んでいるペイン(active の窓の active のペイン)の pid。形の違う行は飛ばす。
//!    pub fn parse_active_pane_pids(out: &str) -> HashMap<String, i32>;
//!    /// 契約11(m): tmux のタブ(ターミナルの番号 → 付けているセッションの id)のうち、選んでいるペインの前面が ssh のもの → そのホスト。
//!    /// ペインの前面の ssh は `host_of_pane(ペインの pid)` が答える(要件107 の見分け方を、ペインの端末に当てたもの)
//!    pub fn tmux_tab_ssh_hosts(tabs: &HashMap<u32, String>, active_panes: &HashMap<String, i32>,
//!                              host_of_pane: &dyn Fn(i32) -> Option<SshHost>) -> HashMap<u32, SshHost>;
//!    ```
//!
//! 3. command(数・名前は変えない。`generate_handler!` の 101 / 100 のまま):
//!    - `tmux_list`: 手元の行(`build_rows`)に `attach_session_agents(` で結ぶ(エージェントの行は
//!      Agents の窓の最後の一覧の手元の行。ペインの pid → セッションの id は `PANE_SESSION_IDS_FORMAT`)。
//!      ssh の root(`list_ssh_root`)は `attach_session_agents_by_name(`
//!    - `tmux_new_session(name: String, launch: TmuxLaunch, folder: Option<String>, …)`: `new_session_cwd(` で作業のフォルダを決め、
//!      `new_session_name(` で名前を決める(既定の名前はそのフォルダの名前から)。ssh の root(`new_remote_session`)も空の名前を
//!      `new_session_name(` で既定の名前にする。launch が Shell でなければ作ったあとに `wake_agents_poller(`(一覧をすぐ読み直す)
//!    - `agent_panel_list(show_all: Option<bool>, …)`: 真ならこの Mac の全部(`local_rows(`)、ほかは今のまま `panel_rows(`(契約6・(h))
//!    - `agent_panel_open`・`agents_end_session`(文書の窓): 行は `local_rows(` で引く(Show All で出た行も開けて終われる。Agents の窓と同じ)。
//!      ssh の root の窓は今のまま
//!    - `terminal_ssh_status`: 引数は `focused` だけのまま。答えに `tmux_tab_ssh_hosts(` の分(その窓の tmux のタブ)を足す
//!
//! ## 赤の源
//! - `vellis_lib::sessions` が無く、`TmuxSessionRow` に `path`・`agents` が無いので、このファイルはコンパイルできない(全部が赤)
//! 最初から緑の見張り(コンパイルが通れば緑): `ac111_16_*`(要件109 契約4 で作るセッションは名前を聞かずに既定の名前=AC-111-16。
//! 要件113 で済み。acceptance_req113a.rs の ac113_2_* が値を固定している)
//!
//! ## 判断の記録(test-writer 2026-12-18 周回1)
//! - `path` は表示用に直さない(tmux が答えたまま)。Copy で使う値なので、要件95 の `folder` の欄(相対の表示)とは別にした
//! - `agents` は空なら JSON にキーを出さない(今のパネル・Dashboard の読み方を変えない。要件95 の `ac95_4_row_serializes…` は `path` だけ足す)
//! - 種類(Terminal / Claude Code / Codex)は Rust では決めない(画面の側の純関数 `sessionKindOf`=決め方を 1 か所に)
//! - 手元は名前でなく id で結ぶ(取り直しの間の改名で取り違えない)。SSH のマシンは id を 2 つの読みで共有しないので、同じ回の名前で結ぶ

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use vellis_lib::agents::table::{display, AgentRow, Origin, PaneClient, RowStatus};
use vellis_lib::sessions::{
    attach_session_agents, attach_session_agents_by_name, new_session_cwd, new_session_name, parse_active_pane_pids, parse_pane_session_ids,
    tmux_tab_ssh_hosts, ACTIVE_PANE_PIDS_FORMAT, PANE_SESSION_IDS_FORMAT,
};
use vellis_lib::terminal::ssh_host::SshHost;
use vellis_lib::tmux::remote::{build_remote_rows, RemoteTmuxRead};
use vellis_lib::tmux::{
    build_rows, default_tmux_session_name, TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow, TMUX_EMPTY_NAME_MESSAGE,
};

const NOW_MS: u64 = 1_796_700_000_000;
const TMUX_FILE: &str = "src/commands/tmux.rs";
const PANEL_FILE: &str = "src/commands/agent_panel.rs";
const END_FILE: &str = "src/commands/agent_end.rs";
const SSH_FILE: &str = "src/commands/terminal_ssh.rs";
const SESSIONS_FILE: &str = "src/sessions.rs";

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req110a.rs と同じ形)
// ---------------------------------------------------------------------------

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

fn fn_body(code: &str, name: &str) -> String {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    let start = code.find(&paren).or_else(|| code.find(&generic)).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// `#[tauri::command]` の直後の `fn <name>(…)` の引数の文字面。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("source must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

/// 引数を (名前, 型) に分ける(`<…>` の中のカンマでは切らない)。
fn param_list(params: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    let push = |cur: &mut String, out: &mut Vec<(String, String)>| {
        let p = cur.trim();
        if !p.is_empty() {
            let (name, ty) = p.split_once(':').unwrap_or((p, ""));
            out.push((name.trim().trim_start_matches("mut ").to_string(), squash(ty)));
        }
        cur.clear();
    };
    for c in params.chars() {
        match c {
            '<' | '(' | '[' => {
                depth += 1;
                cur.push(c);
            }
            '>' | ')' | ']' => {
                depth -= 1;
                cur.push(c);
            }
            ',' if depth == 0 => push(&mut cur, &mut out),
            _ => cur.push(c),
        }
    }
    push(&mut cur, &mut out);
    out
}

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数(名前, 型)。
fn page_params(params: &str) -> BTreeSet<(String, String)> {
    param_list(params)
        .into_iter()
        .filter(|(_, ty)| !(ty.starts_with("Window") || ty.starts_with("State<") || ty.starts_with("AppHandle") || ty.starts_with("tauri::")))
        .collect()
}

fn pair(name: &str, ty: &str) -> (String, String) {
    (name.to_string(), ty.to_string())
}

fn calls(body: &str, name: &str) -> usize {
    let needle = format!("{name}(");
    body.match_indices(&needle)
        .filter(|(at, _)| {
            let before = body[..*at].chars().next_back();
            !before.is_some_and(|c| c.is_alphanumeric() || c == '_')
        })
        .count()
}

// ---------------------------------------------------------------------------
// 値を作る
// ---------------------------------------------------------------------------

fn agent(key: &str, origin: Origin, pid: Option<i32>) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: Some("~/work/vellis".to_string()),
        session_id: None,
        pid,
        started_at_ms: None,
        changed_at_ms: NOW_MS,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn in_tmux(key: &str, session: Option<&str>, pid: Option<i32>) -> AgentRow {
    agent(key, Origin::Tmux { tty: Some("ttys010".to_string()), session: session.map(str::to_string) }, pid)
}

fn attached_background(key: &str, session: &str, pane_pid: i32, client: PaneClient) -> AgentRow {
    agent(
        key,
        Origin::TmuxBackground {
            tty: Some("ttys040".to_string()),
            session: session.to_string(),
            background_id: "425a3d69".to_string(),
            pane_pid,
            client,
        },
        Some(45898),
    )
}

/// 要件109 契約2 の agent view の行(付いている先が分からない `claude agents` のペイン)。
fn agent_view(key: &str, session: &str, pid: i32) -> AgentRow {
    let mut row = in_tmux(key, Some(session), Some(pid));
    row.status = RowStatus::NoState;
    row.display = display(&RowStatus::NoState);
    row.name = "agent view".to_string();
    row
}

fn session(id: &str, name: &str, path: &str, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: PathBuf::from(path), attached: 0, activity }
}

fn pane(session_id: &str, path: &str, title: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: PathBuf::from(path), title: title.into(), active }
}

/// show_all・root なしで作る(範囲の絞りでディスクを見ない)。
fn rows_of(sessions: &[TmuxSessionInfo], panes: &[TmuxPaneInfo]) -> Vec<TmuxSessionRow> {
    build_rows(sessions, panes, None, Path::new("/Users/someone"), 2_000, true, &HashMap::new())
}

fn row<'a>(rows: &'a [TmuxSessionRow], id: &str) -> &'a TmuxSessionRow {
    rows.iter().find(|r| r.id == id).unwrap_or_else(|| panic!("row {id}"))
}

fn agent_keys(row: &TmuxSessionRow) -> Vec<&str> {
    row.agents.iter().map(|a| a.key.as_str()).collect()
}

fn parents(pairs: &[(i32, i32)]) -> impl Fn(i32) -> Option<i32> + '_ {
    move |pid| pairs.iter().find(|(child, _)| *child == pid).map(|(_, parent)| *parent)
}

fn host(name: &str) -> SshHost {
    SshHost { host: name.to_string(), user: None }
}

// ===========================================================================
// 契約14: 行の `path`(Copy Folder Path)
// ===========================================================================

#[test]
fn ac111_12_a_session_row_carries_the_folder_of_its_front_pane_as_path() {
    let sessions = vec![
        session("$1", "two-panes", "/Users/someone/work/vellis", 300),
        session("$2", "no-pane", "/Users/someone/work/notes", 200),
        session("$3", "inactive-only", "/Users/someone/work/x", 100),
        session("$4", "empty-path", "/Users/someone/work/y", 50),
    ];
    let panes = vec![
        pane("$1", "/Users/someone/work/vellis/docs", "vim", false),
        pane("$1", "/Users/someone/work/vellis/src", "zsh", true),
        pane("$3", "/Users/someone/work/x/first", "zsh", false),
        pane("$3", "/Users/someone/work/x/second", "zsh", false),
        pane("$4", "", "zsh", true),
    ];
    let rows = rows_of(&sessions, &panes);
    assert_eq!(row(&rows, "$1").path, "/Users/someone/work/vellis/src", "the active pane's folder, as tmux gave it");
    assert_eq!(row(&rows, "$2").path, "/Users/someone/work/notes", "no pane: the session's own folder");
    assert_eq!(row(&rows, "$3").path, "/Users/someone/work/x/first", "no active pane: the first pane's folder");
    assert_eq!(row(&rows, "$4").path, "/Users/someone/work/y", "an empty pane folder: the session's own folder");
    for r in &rows {
        assert!(r.agents.is_empty(), "{}: a row is made without agents", r.name);
    }
}

#[test]
fn ac111_12_the_rows_of_an_ssh_machine_carry_the_path_on_that_machine() {
    let read = RemoteTmuxRead {
        tmux_path: Some("/usr/bin/tmux".to_string()),
        home: Some("/home/alice".to_string()),
        sessions: vec![session("$1", "srv", "/home/alice/proj", 100), session("$2", "bare", "/home/alice/notes", 50)],
        panes: vec![pane("$1", "/home/alice/proj/src", "zsh", true)],
    };
    let rows = build_remote_rows(&read, "/home/alice", true, 200, &HashMap::new());
    assert_eq!(row(&rows, "$1").path, "/home/alice/proj/src");
    assert_eq!(row(&rows, "$2").path, "/home/alice/notes");
}

#[test]
fn ac111_4_the_row_json_has_path_and_agents_only_when_some_are_attached() {
    let mut rows = rows_of(&[session("$4", "vellis", "/Users/someone/work/vellis", 10)], &[]);
    let json = serde_json::to_value(&rows[0]).unwrap();
    let keys: BTreeSet<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["id", "name", "title", "folder", "opened", "activity", "age", "path"].into_iter().collect(), "no `agents` key while none is attached");
    assert_eq!(json["path"], "/Users/someone/work/vellis");

    let panes: HashMap<i32, String> = [(4100, "$4".to_string())].into_iter().collect();
    attach_session_agents(&mut rows, &[in_tmux("pid:4101", Some("vellis"), Some(4101))], &parents(&[(4101, 4100)]), &panes);
    let json = serde_json::to_value(&rows[0]).unwrap();
    let agents = json["agents"].as_array().expect("`agents` is an array once an agent is attached");
    assert_eq!(agents.len(), 1);
    assert_eq!(agents[0]["key"], "pid:4101", "each agent is the Agents panel's row JSON");
    assert_eq!(agents[0]["status"]["kind"], "idle");
}

// ===========================================================================
// AC-111-2・3: エージェントの行を tmux のセッションの行に結ぶ(手元=id)
// ===========================================================================

#[test]
fn ac111_2_the_pane_session_ids_format_and_its_parse() {
    assert_eq!(PANE_SESSION_IDS_FORMAT, "#{pane_pid} #{session_id}");
    let parsed = parse_pane_session_ids("4100 $3\n5200 $12\r\nnot-a-pid $4\n6000 vellis\n7000\n8000 $5 extra\n\n9000 $\n");
    let want: HashMap<i32, String> = [(4100, "$3".to_string()), (5200, "$12".to_string())].into_iter().collect();
    assert_eq!(parsed, want, "only `<pid> $<digits>` lines");
}

#[test]
fn ac111_2_an_agent_goes_to_the_session_of_the_first_pane_up_its_parents() {
    let mut rows = rows_of(
        &[session("$3", "vellis", "/w/vellis", 300), session("$4", "notes", "/w/notes", 200), session("$5", "idle", "/w/idle", 100)],
        &[],
    );
    let panes: HashMap<i32, String> = [(4100, "$3".to_string()), (5200, "$4".to_string()), (6300, "$5".to_string())].into_iter().collect();
    // 4101 → 4100(ペイン)/ 5202 → 5201 → 5200(ペイン)
    let tree = [(4101, 4100), (4100, 1), (5202, 5201), (5201, 5200), (5200, 1)];
    let agents = vec![
        in_tmux("pid:4101", Some("vellis"), Some(4101)),
        in_tmux("pid:5202", Some("notes"), Some(5202)),
        // 同じセッションの 2 つ目(子の行になる。順は来た順のまま)
        {
            let mut codex = in_tmux("pid:4102", Some("vellis"), Some(4100));
            codex.kind = "codex";
            codex
        },
    ];
    attach_session_agents(&mut rows, &agents, &parents(&tree), &panes);
    assert_eq!(agent_keys(row(&rows, "$3")), ["pid:4101", "pid:4102"], "both agents of the session's panes, in the order they came (a pid that is the pane itself counts)");
    assert_eq!(agent_keys(row(&rows, "$4")), ["pid:5202"], "two steps up the parents");
    assert!(row(&rows, "$5").agents.is_empty(), "a session without an agent stays empty (Terminal)");
    assert_eq!(row(&rows, "$4").agents[0], agents[1], "the row is added as it is");
}

#[test]
fn ac111_3_an_attached_background_goes_to_the_session_of_its_pane() {
    let mut rows = rows_of(&[session("$9", "vellis-1", "/w/vellis", 100), session("$8", "other", "/w/other", 50)], &[]);
    let panes: HashMap<i32, String> = [(5101, "$9".to_string()), (5300, "$8".to_string())].into_iter().collect();
    // 付いている Background の pid(45898)はデーモンで、ペインの下にいない: ペインは pane_pid で決まる。
    let agents = vec![
        attached_background("pid:45898", "vellis-1", 5101, PaneClient::Attach),
        attached_background("pid:45899", "other", 5300, PaneClient::AgentView),
    ];
    attach_session_agents(&mut rows, &agents, &|_| None, &panes);
    assert_eq!(agent_keys(row(&rows, "$9")), ["pid:45898"], "`claude attach <id>` in a pane: that pane's session");
    assert_eq!(agent_keys(row(&rows, "$8")), ["pid:45899"], "`claude agents` whose title names the session: that pane's session");
}

#[test]
fn ac111_17_an_agent_view_row_is_attached_to_its_session_too() {
    let mut rows = rows_of(&[session("$5", "agents", "/w/agents", 100)], &[]);
    let panes: HashMap<i32, String> = [(7000, "$5".to_string())].into_iter().collect();
    attach_session_agents(&mut rows, &[agent_view("pid:7001", "agents", 7001)], &parents(&[(7001, 7000)]), &panes);
    let attached = &row(&rows, "$5").agents;
    assert_eq!(attached.len(), 1, "the page decides the kind (Terminal with `agent view`): Rust still attaches the row");
    assert_eq!(attached[0].status, RowStatus::NoState);
}

#[test]
fn ac111_3_rows_outside_tmux_and_rows_with_no_pane_are_not_attached() {
    let mut rows = rows_of(&[session("$3", "vellis", "/w/vellis", 100)], &[]);
    let panes: HashMap<i32, String> = [(4100, "$3".to_string()), (9100, "$99".to_string())].into_iter().collect();
    let tree = [(8001, 8000), (8000, 1), (4101, 4100), (9101, 9100)];
    let agents = vec![
        agent("bg:1", Origin::BackgroundOutsideTmux { tty: None }, Some(45000)),
        agent("pid:8001", Origin::App { name: "iTerm".to_string(), tty: Some("ttys004".to_string()) }, Some(8001)),
        in_tmux("pid:none", Some("vellis"), None),
        in_tmux("pid:9101", Some("gone"), Some(9101)),
    ];
    attach_session_agents(&mut rows, &agents, &parents(&tree), &panes);
    assert!(
        row(&rows, "$3").agents.is_empty(),
        "a background outside tmux, another app's terminal, a row without a pid and a pane of a session not listed attach nowhere: {:?}",
        agent_keys(row(&rows, "$3"))
    );
}

#[test]
fn ac111_3_each_agent_is_attached_once_and_a_walk_that_loops_ends() {
    let mut rows = rows_of(&[session("$3", "vellis", "/w/vellis", 100)], &[]);
    let panes: HashMap<i32, String> = [(4100, "$3".to_string())].into_iter().collect();
    let tree = [(4101, 4100), (6001, 6002), (6002, 6001)];
    let agents = vec![in_tmux("pid:4101", Some("vellis"), Some(4101)), in_tmux("pid:6001", Some("vellis"), Some(6001))];
    attach_session_agents(&mut rows, &agents, &parents(&tree), &panes);
    assert_eq!(agent_keys(row(&rows, "$3")), ["pid:4101"], "a loop up the parents reaches no pane (the walk of #963)");
}

// ===========================================================================
// C-1: SSH のマシン・ssh の root は同じ回の読みの名前で結ぶ
// ===========================================================================

#[test]
fn ac111_3_remote_agents_are_attached_by_the_session_name() {
    let read = RemoteTmuxRead {
        tmux_path: Some("/usr/bin/tmux".to_string()),
        home: Some("/home/alice".to_string()),
        sessions: vec![session("$1", "srv", "/home/alice/proj", 100), session("$2", "bg-1", "/home/alice/proj", 50), session("$3", "plain", "/home/alice", 10)],
        panes: vec![],
    };
    let mut rows = build_remote_rows(&read, "/home/alice", true, 200, &HashMap::new());
    let agents = vec![
        in_tmux("remote:mini:pid:1", Some("srv"), Some(1001)),
        attached_background("remote:mini:pid:2", "bg-1", 2000, PaneClient::Attach),
        in_tmux("remote:mini:pid:3", None, Some(3001)),
        in_tmux("remote:mini:pid:4", Some("not-listed"), Some(4001)),
        agent("remote:mini:bg:5", Origin::Background { tty: None }, None),
    ];
    attach_session_agents_by_name(&mut rows, &agents);
    assert_eq!(agent_keys(row(&rows, "$1")), ["remote:mini:pid:1"]);
    assert_eq!(agent_keys(row(&rows, "$2")), ["remote:mini:pid:2"]);
    assert!(row(&rows, "$3").agents.is_empty(), "a row without a session name, one of a name not listed and a background attach nowhere");
}

#[test]
fn ac111_3_the_listings_attach_the_agents_on_every_way() {
    let code = code_of(TMUX_FILE);
    let list = fn_body(&code, "tmux_list");
    assert!(calls(&list, "attach_session_agents") >= 1, "tmux_list attaches This Mac's agents to its rows: {list}");
    // 要件129 で改めた(ファイルの頭を見る): 前= `list_ssh_root` と `list_remote`(Dashboard の SSH のマシン)・後= `list_ssh_root` だけ。
    let body = fn_body(&code, "list_ssh_root");
    assert!(
        calls(&body, "attach_session_agents_by_name") >= 1,
        "list_ssh_root attaches the agents of the same machine by the session name: {body}"
    );
    let everywhere: String = [code_of(TMUX_FILE), code_of("src/tmux/mod.rs"), code_of(SESSIONS_FILE)].concat();
    assert!(
        everywhere.matches("PANE_SESSION_IDS_FORMAT").count() >= 2,
        "the pane → session id format is defined and used to list the panes (not only defined)"
    );
    let sessions = code_of(SESSIONS_FILE);
    assert!(!sessions.is_empty(), "{SESSIONS_FILE} exists");
    assert!(!sessions.contains("#[tauri::command]"), "{SESSIONS_FILE} holds no command (契約17: no command is added)");
    assert!(code_of("src/lib.rs").contains("pub mod sessions;"), "lib.rs declares `pub mod sessions;`");
}

// ===========================================================================
// AC-111-6・7: 作るセッションの名前と作業のフォルダ(契約7・8・(f))
// ===========================================================================

#[test]
fn ac111_6_an_empty_name_is_the_default_name_of_the_folder() {
    assert_eq!(new_session_name("", "vellis", &[]), Ok("vellis".to_string()));
    assert_eq!(new_session_name("", "vellis", &["vellis"]), Ok("vellis-2".to_string()));
    assert_eq!(new_session_name("   ", "vellis", &["vellis", "vellis-2"]), Ok("vellis-3".to_string()), "only white space is empty too");
    assert_eq!(new_session_name("", "my folder", &[]), Ok("my-folder".to_string()));
    for (folder, existing) in [("vellis", vec!["vellis", "vellis-2"]), ("", vec![]), ("a:b", vec!["a-b"])] {
        assert_eq!(new_session_name("", folder, &existing), Ok(default_tmux_session_name(folder, &existing)), "the function of 要件95 契約5 の 1 ({folder:?})");
    }
}

#[test]
fn ac111_6_a_given_name_is_cleaned_and_kept_as_before() {
    assert_eq!(new_session_name("work", "vellis", &["work"]), Ok("work".to_string()), "a taken name is told when the session is made, not here");
    assert_eq!(new_session_name("my work", "vellis", &[]), Ok("my-work".to_string()));
    assert_eq!(new_session_name("::", "vellis", &[]), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()), "a name with nothing left is refused as before");
}

/// tempdir(実のパス)の下の notes と notes-other。
fn folder_tree() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::Builder::new().prefix("req111-cwd").tempdir().expect("tempdir");
    let base = dir.path().canonicalize().expect("canonical tempdir");
    std::fs::create_dir_all(base.join("notes/sub")).unwrap();
    std::fs::create_dir_all(base.join("notes/my dir")).unwrap();
    std::fs::create_dir_all(base.join("notes-other")).unwrap();
    (dir, base)
}

#[test]
fn ac111_7_the_folder_of_open_in_terminal_is_the_root_or_under_it() {
    let (_dir, base) = folder_tree();
    let root = base.join("notes");
    let uri = |path: &str| format!("file://{}/{path}", base.display());
    assert_eq!(new_session_cwd(&root, None), Ok(root.clone()), "New Session… starts in the root");
    assert_eq!(new_session_cwd(&root, Some(uri("notes/sub").as_str())), Ok(root.join("sub")));
    assert_eq!(new_session_cwd(&root, Some(uri("notes/sub/").as_str())), Ok(root.join("sub")), "a trailing slash makes no difference");
    assert_eq!(new_session_cwd(&root, Some(uri("notes").as_str())), Ok(root.clone()), "the root itself");
    assert_eq!(new_session_cwd(&root, Some(uri("notes/my%20dir").as_str())), Ok(root.join("my dir")), "percent-encoding is decoded");
}

#[test]
fn ac111_7_a_folder_outside_the_root_is_refused() {
    let (_dir, base) = folder_tree();
    let root = base.join("notes");
    let uri = |path: &str| format!("file://{}/{path}", base.display());
    for refused in [
        uri("notes-other"),
        format!("file://{}", base.display()),
        uri("notes/../notes-other"),
        uri("notes/sub/../../notes-other"),
        "ssh://alice@host/srv/notes".to_string(),
        "sub".to_string(),
        String::new(),
    ] {
        assert!(new_session_cwd(&root, Some(refused.as_str())).is_err(), "{refused:?} is not the root or under it");
    }
}

#[test]
fn ac111_7_tmux_new_session_takes_the_folder_and_decides_the_name_and_the_cwd_in_rust() {
    let code = code_of(TMUX_FILE);
    let params = command_params(&code, "tmux_new_session");
    assert_eq!(
        page_params(&params),
        [pair("name", "String"), pair("launch", "TmuxLaunch"), pair("folder", "Option<String>")].into_iter().collect(),
        "the page sends the name (empty = the default), the launch and the tree's folder only (契約17): {params}"
    );
    let body = fn_body(&code, "tmux_new_session");
    assert!(squash(&body).starts_with("letlabel=caller(&window)?;"), "the caller is checked first, as before");
    assert!(calls(&body, "new_session_cwd") == 1, "the folder is checked against the window's root in Rust: {body}");
    assert!(calls(&body, "new_session_name") == 1, "an empty name becomes the default name of that folder: {body}");
    assert!(calls(&fn_body(&code, "new_remote_session"), "new_session_name") == 1, "an ssh root's window names an empty name the same way, from its machine's sessions");
}

#[test]
fn ac111_6_an_agent_session_reads_the_agents_again_at_once() {
    let body = fn_body(&code_of(TMUX_FILE), "tmux_new_session");
    let wake = body.find("wake_agents_poller(").unwrap_or_else(|| panic!("tmux_new_session wakes the agents list after making an agent's session: {body}"));
    assert!(body.contains("TmuxLaunch::Shell"), "a Terminal session (the shell) does not need it: {body}");
    let made = body.find("create_session(").unwrap_or_else(|| panic!("the session is made with create_session (要件113 の作り方): {body}"));
    assert!(made < wake, "the list is read again after the session is made");
}

// ===========================================================================
// AC-111-5: Show All と、押す・終わらせるの範囲(契約6・14・(h))
// ===========================================================================

#[test]
fn ac111_5_agent_panel_list_takes_show_all_and_lists_this_macs_rows_with_it() {
    let code = code_of(PANEL_FILE);
    let params = command_params(&code, "agent_panel_list");
    assert_eq!(page_params(&params), [pair("show_all", "Option<bool>")].into_iter().collect(), "the page sends Show All only: {params}");
    let body = fn_body(&code, "agent_panel_list");
    assert!(squash(&body).starts_with("letlabel=caller(&window)?;"), "the caller is checked first, as before");
    assert_eq!(calls(&body, "panel_rows"), 1, "without Show All: the root's range, as before: {body}");
    assert_eq!(calls(&body, "local_rows"), 1, "with Show All: every row of This Mac: {body}");
}

#[test]
fn ac111_5_a_row_shown_by_show_all_can_be_opened_and_ended() {
    let open = fn_body(&code_of(PANEL_FILE), "agent_panel_open");
    assert_eq!(calls(&open, "local_rows"), 1, "agent_panel_open looks the key up in This Mac's rows (the Agents window's range): {open}");
    assert_eq!(calls(&open, "panel_rows"), 0, "… not only under the root: {open}");
    assert!(open.contains("plan_for_key(") && open.contains("AgentPanelOpen::Nothing"), "a key not there still answers `nothing` (要件102 契約11 の 2)");
    let end = fn_body(&code_of(END_FILE), "agents_end_session");
    assert!(calls(&end, "local_rows") >= 1, "agents_end_session ends This Mac's rows: {end}");
    assert_eq!(calls(&end, "panel_rows"), 0, "… in a document window too (a row shown by Show All): {end}");
    assert!(end.contains("Root::Remote"), "an ssh root's window is still told apart (ステージ2)");
}

// ===========================================================================
// AC-111-11: tmux のタブの前面の ssh(契約11・(m))
// ===========================================================================

#[test]
fn ac111_11_the_active_pane_format_and_its_parse() {
    assert_eq!(ACTIVE_PANE_PIDS_FORMAT, "#{session_id} #{window_active} #{pane_active} #{pane_pid}");
    let parsed = parse_active_pane_pids("$1 1 1 4100\n$1 1 0 4101\n$1 0 1 4102\n$2 0 1 5200\n$2 1 1 5201\nbad 1 1 6000\n$3 1 1 x\n$4 1 1\n");
    let want: HashMap<String, i32> = [("$1".to_string(), 4100), ("$2".to_string(), 5201)].into_iter().collect();
    assert_eq!(parsed, want, "the active pane of the active window of each session");
}

#[test]
fn ac111_11_a_tmux_tab_whose_active_pane_runs_ssh_has_that_host() {
    let tabs: HashMap<u32, String> = [(7, "$1".to_string()), (8, "$2".to_string()), (9, "$3".to_string())].into_iter().collect();
    let active: HashMap<String, i32> = [("$1".to_string(), 4100), ("$2".to_string(), 5200)].into_iter().collect();
    let host_of_pane = |pid: i32| (pid == 4100).then(|| host("mini"));
    let hosts = tmux_tab_ssh_hosts(&tabs, &active, &host_of_pane);
    let want: HashMap<u32, SshHost> = [(7, host("mini"))].into_iter().collect();
    assert_eq!(hosts, want, "tab 7 runs ssh in its active pane; tab 8's pane does not; tab 9's session has no active pane");
}

#[test]
fn ac111_11_terminal_ssh_status_adds_the_tmux_tabs_and_takes_nothing_more() {
    let code = code_of(SSH_FILE);
    let params = command_params(&code, "terminal_ssh_status");
    assert_eq!(page_params(&params), [pair("focused", "Option<u32>")].into_iter().collect(), "still the focused tab's number only: {params}");
    let body = fn_body(&code, "terminal_ssh_status");
    let gate = body.find("caller(").expect("the caller is checked");
    let tmux = body.find("tmux_tab_ssh_hosts(").unwrap_or_else(|| panic!("terminal_ssh_status answers the hosts of the window's tmux tabs too: {body}"));
    assert!(gate < tmux, "the window is checked before its tabs are looked at");
}

// ===========================================================================
// AC-111-16(見張り): 要件109 契約4 で作るセッションは名前を聞かない
// ===========================================================================

#[test]
fn ac111_16_a_background_is_attached_in_a_session_named_without_asking() {
    let attach = fn_body(&code_of("src/agent_panel/mod.rs"), "attach_background_in_tmux");
    assert!(attach.contains("default_tmux_session_name("), "the session is named by Rust (the default name of 要件95 契約5 の 1 / 要件113 契約2)");
    let params = command_params(&code_of(PANEL_FILE), "agent_panel_open");
    assert_eq!(page_params(&params), [pair("key", "String")].into_iter().collect(), "the press sends the row's key only: no name is asked: {params}");
}
