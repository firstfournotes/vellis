//! 要件111(Sessions のパネル)ステージ1 仕上げの見直し(コミット a6c6fa41 への /code-review・/security-review・/verify の指摘)の
//! 受け入れテスト — Rust の側(docs/requirements/req-111.md 契約2・14・16・17)。画面の側は
//! src/components/SessionsPanel.req111-review.wiring.test.ts・src/lib/layout/sessions-panel.page-wiring.req111-review.acceptance.test.ts。
//!
//! - P1(ssh の root の窓で、子の行を押しても開かない): `list_ssh_root`(commands/tmux.rs)は tmux の行に、そのマシンの読みの
//!   **すべての**行(`remote_reads.last(host).rows`)を結ぶが、押したときの `remote_row_of`(commands/agent_panel.rs)は root の範囲
//!   (`remote_panel_rows_and_worktrees`)からしか引かない。root の外の cwd で動く子の行を押すと `AgentPanelOpen::Nothing`。
//!   仕様: 手元の `agent_panel_open` が `local_rows(` で引くのと同じく、ssh の root の押す操作は、そのマシンの読みのすべての行から
//!   key で引く。窓の root のホストで読むこと・caller の確かめは保つ。End Session… は ssh の root では今のまま何もしない
//!   (ステージ1 の暫定。要件111 ステージ2 で、要件110 ステージ2 の道=同じく key で引く `remote_row_of` で終わらせるに改めた)
//! - P3(起動直後に同じエージェントが 2 行に出る): `tmux_list` は `last_published()` が None のとき結ぶエージェントを空にする。
//!   仕様: `agent_panel_list` と同じく `agents.snapshot(&terminals)` で作り直した一覧で結ぶ(同じ範囲・同じ元)
//! - P4(Dashboard の SSH のマシンの行の古い状態): 要件129 で外した(2026-12-23・仕様の変更に合わせる=機能を削った。根拠= req-129.md
//!   契約3 の 1・3)。前= `machine_rows` は失敗の状態(CantConnect・CantRead)のマシンの行を返さない(試験 3 つ)・後= Dashboard の
//!   tmux の区画と、それだけが使っていた `machine_rows` が無いので、試験も無い
//! - P8(セキュリティ・低): tmux の行の `path`(Copy Folder Path)に制御文字があっても、そのまま渡る。仕様: `path` に制御文字
//!   (0x00–0x1f・0x7f)があれば空にする(画面は `FOLDER_PATH_UNKNOWN` の灰色。session-rows.ts の sessionRowMenuItems が今のまま決める)
//!
//! ## implementer への契約(test-writer 2026-12-19)
//! ```rust
//! // src-tauri/src/agent_panel/remote.rs
//! /// 要件111(P1): `read`(`host` の読み)の行のうち key が `key` のもの(範囲で絞らない=そのマシンのすべての行。tmux の
//! /// セッションの子の行は root の外で動いていてもよい)。key が `remote:<host>:` で始まらない(ほかのマシン・この Mac・パス)→ None。
//! /// 行は変えずに返す。
//! pub fn remote_panel_row(read: &RemotePanelRead, host: &str, key: &str) -> Option<AgentRow>;
//! ```
//! - `commands/agent_panel.rs`: `remote_row_of` は控え(`.fresh(`)でも読み直し(`read_ssh_root(`)でも `remote_panel_row(` で引く
//!   (`remote_panel_rows(`・`remote_panel_rows_and_worktrees(` を呼ばない。`root_path` の引数は消してよい)。`open_ssh_root_row` は
//!   今のまま窓の root から `ssh_root_target(` でホストを取り、そのホストで `remote_row_of(&host, …)` を呼ぶ。引けなければ `Nothing`
//! - `commands/agent_end.rs`: 変えない(ssh の root の窓は `AgentEndAnswer::Nothing`。ステージ1 の間。ステージ2 では要件110 の
//!   `end_ssh_root_row` が `remote_row_of` で引き、その答えを `ssh_root_end_plan` で計画にして終わらせる)
//! - `commands/tmux.rs` `tmux_list`: 結ぶエージェントは `agents.last_published()`、無ければ `agents.snapshot(&terminals)` で作った一覧
//!   (`agent_panel_list` と同じ形。関数に分けてもよい)の `local_rows(`。`last_published().map(…).unwrap_or_default()` で空にしない
//! - `src/tmux/mod.rs`(`session_row` か `front_folder` の後): 行の `path` に制御文字(`char::is_control`。0x00–0x1f・0x7f と
//!   C1 の 0x80–0x9f。#1047 の `copy_paths` と同じ決まり)があれば空文字。`folder`(表示)は変えない
//!
//! ## 赤の源
//! - `vellis_lib::agent_panel::remote::remote_panel_row` が無い(このファイルと acceptance_req108b.rs はコンパイルできない)
//! - 実装の後も: `remote_row_of` が範囲で引く(p1_scan)・`tmux_list` が None で空にする(p3)・`path` に制御文字が残る(p8)
//! 最初から緑の見張り(コンパイルが通れば): `p1_end_session_of_an_ssh_root_ends_the_row_found_by_key`(要件111 ステージ2 で
//! `p1_end_session_of_an_ssh_root_still_does_nothing` を改めた。要件110 ステージ2 の取り込みで緑)・
//! `p8_an_ordinary_path_is_kept_as_tmux_gave_it`
//!
//! ## 判断の記録(test-writer 2026-12-19)
//! - P1 の key の確かめ: 読みはホストごとに持つので、ほかのマシンの key はもともと引けない。それでも純関数でホストの接頭辞
//!   (`remote:<host>:`)も見る(ホストに `:` を含むときの接頭辞の重なりは、読みがホストごとなので起きない。ここでは試さない)
//! - P8 の制御文字: 指示は 0x00–0x1f・0x7f。#1047 の `copy_paths` は `char::is_control`(C1 の 0x80–0x9f も含む)なので、同じ決まりに
//!   そろえる案を推奨とし、C1 の分は別のテスト(`p8_a_c1_control_in_the_path_empties_it_too`)にした(外すならそのテストだけ消す)

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use vellis_lib::agent_panel::end::{ssh_root_end_plan, RemoteEndPlan};
use vellis_lib::agent_panel::remote::{remote_agent_pane_pid, remote_open_plan, remote_panel_row, RemotePanelOpenPlan, RemotePanelRead};
use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::tmux::remote::{build_remote_rows, RemoteTmuxRead};
use vellis_lib::tmux::{build_rows,TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow};

const NOW_MS: u64 = 1_796_900_000_000;
const PANEL_FILE: &str = "src/commands/agent_panel.rs";
const TMUX_FILE: &str = "src/commands/tmux.rs";
const END_FILE: &str = "src/commands/agent_end.rs";

// ---------------------------------------------------------------------------
// ソースを読む道具(acceptance_req111.rs と同じ形)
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

/// `body` が呼ぶ関数(`name(`。`.name(` のメソッドは除く)のうち、`files` に定義のあるものの本文を足していく(深さ `depth`)。
/// `skip` の名前はたどらない。
fn reach(body: &str, files: &[&str], skip: &[&str], depth: usize) -> String {
    let code: String = files.iter().map(|f| code_of(f)).collect::<Vec<_>>().join("\n");
    let mut all = body.to_string();
    let mut frontier = body.to_string();
    let mut seen: Vec<String> = Vec::new();
    for _ in 0..depth {
        let mut next = String::new();
        let bytes = frontier.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
                let start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                    i += 1;
                }
                let name = &frontier[start..i];
                let is_call = frontier[i..].starts_with('(');
                let is_method = start > 0 && bytes[start - 1] == b'.';
                // `Arc::new(`・`T::default(` などの作るだけの関数はたどらない(どこかの `fn new(` を拾わない)。
                let common = ["new", "default", "from", "clone", "into", "Ok", "Err", "Some"].contains(&name);
                if is_call && !is_method && !common && !skip.contains(&name) && !seen.iter().any(|s| s == name) {
                    seen.push(name.to_string());
                    if let Some(found) = fn_body_opt(&code, name) {
                        next.push('\n');
                        next.push_str(&found);
                    }
                }
            } else {
                i += 1;
            }
        }
        if next.is_empty() {
            break;
        }
        all.push_str(&next);
        frontier = next;
    }
    all
}

// ---------------------------------------------------------------------------
// 値を作る
// ---------------------------------------------------------------------------

fn agent(key: &str, origin: Origin, pid: Option<i32>, cwd: &str) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: format!("agent-{key}"),
        cwd: Some(cwd.to_string()),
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

fn in_tmux(key: &str, session: &str, pid: i32, cwd: &str) -> AgentRow {
    agent(key, Origin::Tmux { tty: Some("ttys010".to_string()), session: Some(session.to_string()) }, Some(pid), cwd)
}

// ===========================================================================
// P1: ssh の root の押す操作は、そのマシンの読みのすべての行から引く
// ===========================================================================

/// ssh の root `ssh://mini/home/alice/notes` の窓。tmux のセッション `notes`(root の下)のペイン 7000 で、cwd が root の外の
/// Claude Code(7001・`~/elsewhere`)と、root の下の Claude Code(7101・`~/notes/sub`。ペイン 7100)が動く。Background
/// (`/srv/elsewhere`)も 1 つ。`list_ssh_root` は `notes` の行に 7001 と 7101 を子の行として結ぶ(名前で)。
fn mini_read() -> RemotePanelRead {
    RemotePanelRead {
        rows: vec![
            in_tmux("remote:mini:pid:7001", "notes", 7001, "~/elsewhere"),
            in_tmux("remote:mini:pid:7101", "notes", 7101, "~/notes/sub"),
            agent("remote:mini:bg:e0e0e0e0", Origin::Background { tty: None }, None, "/srv/elsewhere"),
        ],
        sessions: Vec::new(),
        parents: [(7001, 7000), (7000, 1), (7101, 7100), (7100, 1)].into_iter().collect(),
        tmux_panes: [(7000, "notes".to_string()), (7100, "notes".to_string())].into_iter().collect(),
        home: Some("/home/alice".to_string()),
        claude: "/usr/local/bin/claude".to_string(),
        path: None,
        worktrees: Default::default(),
    }
}

#[test]
fn p1_a_child_row_running_outside_the_root_is_found_and_opens_its_pane() {
    let read = mini_read();
    let row = remote_panel_row(&read, "mini", "remote:mini:pid:7001").expect("the child row whose cwd is outside the root is found");
    assert_eq!(row, read.rows[0], "the row comes back unchanged");
    let parent_of = |pid: i32| read.parents.get(&pid).copied();
    let pane = row.pid.and_then(|pid| remote_agent_pane_pid(pid, &parent_of, &read.tmux_panes));
    assert_eq!(pane, Some(7000), "its pane in the session notes");
    assert_eq!(
        remote_open_plan(&row, &read.sessions, pane),
        Some(RemotePanelOpenPlan::TmuxPane { session: "notes".to_string(), pane_pid: 7000 }),
        "a press opens the session notes at that pane (not nothing)"
    );
}

#[test]
fn p1_every_row_of_the_machines_read_is_found_unchanged() {
    let read = mini_read();
    for row in &read.rows {
        assert_eq!(remote_panel_row(&read, "mini", &row.key).as_ref(), Some(row), "{}: found (under the root or not)", row.key);
    }
}

#[test]
fn p1_a_key_of_another_machine_of_this_mac_or_not_a_key_is_not_found() {
    let read = mini_read();
    for key in ["remote:build:pid:7001", "remote:minix:pid:7001", "pid:7001", "terminal:3", "", "/home/alice/notes", "remote:mini:pid:9999"] {
        assert_eq!(remote_panel_row(&read, "mini", key), None, "{key:?}: another machine's key, a key of this Mac, a path or a key not read");
    }
    for row in &read.rows {
        assert_eq!(remote_panel_row(&read, "build", &row.key), None, "{}: asked for another host, nothing is found", row.key);
    }
}

#[test]
fn p1_scan_the_press_of_an_ssh_root_looks_the_key_up_in_every_row_of_the_windows_machine() {
    let code = code_of(PANEL_FILE);
    let body = fn_body(&code, "remote_row_of");
    assert!(body.contains("remote_panel_row("), "remote_row_of looks the key up with remote_panel_row: {body}");
    for range in ["remote_panel_rows(", "remote_panel_rows_and_worktrees("] {
        assert!(!body.contains(range), "remote_row_of no longer narrows to the panel's range (`{range}`): {body}");
    }
    assert!(body.contains(".fresh(") && body.contains("read_ssh_root("), "the kept read while fresh, else read again (as before): {body}");

    let open = squash(&fn_body(&code, "open_ssh_root_row"));
    let target = open.find("ssh_root_target(").expect("open_ssh_root_row takes the host from the window's root");
    let press = open.find("remote_row_of(&host").expect("… and looks the row up on that host: remote_row_of(&host, …)");
    assert!(target < press, "the host comes from the window's root before the row is looked up");
    let after: String = open[press..].chars().take(200).collect();
    assert!(after.contains("AgentPanelOpen::Nothing"), "a key not found still answers nothing: {after}");

    let command = squash(&fn_body(&code, "agent_panel_open"));
    assert!(command.starts_with("letlabel=caller(&window)?;"), "the caller is checked first, as before");
    assert!(command.contains("Root::Remote(root_uri)") && command.contains("open_ssh_root_row("), "an ssh root's window presses on its machine");
}

/// 要件111 ステージ2 で改めた(2026-12-20・区分 A=仕様の変更に合わせる。根拠= req-110.md 契約9・AC-110-7、req-111.md 契約14・
/// AC-111-12・19、req-111.md 判断の記録のステージ1 の 4「End Session… は ssh の root では今のまま何もしない(ステージ2)」が
/// ステージ1 の間の暫定だったこと)。前の期待(`p1_end_session_of_an_ssh_root_still_does_nothing`)= `agents_end_session` に
/// `Root::Remote(_)|Root::None=>return Ok(AgentEndAnswer::Nothing)` があり、`remote_panel_row(`・`remote_row_of(`・`RemotePanelReads`
/// に届かない。後の期待= ssh の root の窓は要件110 の道で終わらせる(`Root::Remote(<root>)` を何もしない分岐に入れず
/// `end_ssh_root_row(` に回す)・`Root::None` は今のまま何もしない・行は窓の root のホストで、P1 と同じく key で引く
/// (`remote_row_of(&host, key, …)` → `remote_panel_row(`。root の範囲で絞らない=root の外で動く子の行も終わらせられる)・
/// 引けなければ `Nothing`。
///
/// 要件110 ステージ2 の取り込みで改めた(2026-12-23・区分 B=期待は同じ。作りの字面だけを合わせる整理。根拠= 守る振る舞い
/// 〔req-110.md 契約9・AC-110-7、req-111.md 契約14・AC-111-12〕は変わらず、「引けない → `Nothing`」の置き場が `end_ssh_root_row` の
/// `let … else` から `ssh_root_end_plan`〔`Ok(None)` → 計画なし〕と `end_remote_row`〔計画なし → `Nothing`〕に移っただけ)。
/// 前= `end_ssh_root_row` の本文で `remote_row_of(&host,` の後 200 字に `AgentEndAnswer::Nothing` があり、`remote_end_plan(&row,` を
/// 呼ぶ。後= 引いた答えを `ssh_root_end_plan(&host, …)` に渡し、その計画だけを `end_remote_row(` に渡す。key で引けない →
/// 計画なし → `end_remote_row` は何も動かさず `Nothing`、root の外で動く子の行 → そのペインを閉じる計画(どちらも関数を呼んで見る)。
/// マシンを読めなかったとき(1 行で知らせる。req-110.md 契約7・9)は前もここでは見ておらず、acceptance_req110g.rs の
/// `ac110_7g1_…` が見る。
#[test]
fn p1_end_session_of_an_ssh_root_ends_the_row_found_by_key() {
    let end = code_of(END_FILE);
    let body = fn_body(&end, "agents_end_session");
    let flat = squash(&body);
    assert!(!flat.contains("Root::Remote(_)"), "an ssh root's window is no longer dropped into nothing (契約9): {body}");
    let remote = flat.find("Root::Remote(").expect("agents_end_session tells an ssh root's window apart");
    let none = flat.find("Root::None").expect("agents_end_session tells a window without a root apart");
    assert!(remote < none, "the ssh root's arm comes before Root::None: {body}");
    let arm = &flat[remote..none];
    assert!(arm.contains("end_ssh_root_row("), "an ssh root's window is ended on its machine (end_ssh_root_row): {arm}");
    assert!(!arm.contains("AgentEndAnswer::Nothing"), "the ssh root's arm does not answer nothing by itself: {arm}");
    assert!(flat.contains("Root::None=>returnOk(AgentEndAnswer::Nothing)"), "a window without a root still ends nothing: {body}");

    let ssh = squash(&fn_body(&end, "end_ssh_root_row"));
    let target = ssh.find("ssh_root_target(").expect("end_ssh_root_row takes the host from the window's root");
    let lookup = ssh.find("remote_row_of(&host,").expect("… and looks the row up by key on that host: remote_row_of(&host, key, …)");
    assert!(target < lookup, "the host comes from the window's root before the row is looked up: {ssh}");
    assert!(
        ssh.contains("letplan=ssh_root_end_plan(&host,remote_row_of(&host,key,"),
        "what the look-up by key gave, and nothing else, is planned: {ssh}"
    );
    assert!(ssh.contains("end_remote_row(app,&host,plan,"), "that plan is the one carried out, on that host: {ssh}");
    for range in ["remote_panel_rows(", "remote_panel_rows_and_worktrees("] {
        assert!(!ssh.contains(range), "end_ssh_root_row does not narrow to the panel's range (`{range}`): {ssh}");
    }

    // 引けない key → 計画なし → 何も終わらせず Nothing。
    let read = Arc::new(mini_read());
    let planned = |key: &str| ssh_root_end_plan("mini", Ok(remote_panel_row(&read, "mini", key).map(|row| (read.clone(), row))));
    for key in ["remote:mini:pid:9999", "remote:build:pid:7001", "pid:7001", "/home/alice/notes", ""] {
        assert_eq!(planned(key), None, "{key:?}: a key not found plans nothing");
    }
    let carry = squash(&fn_body(&end, "end_remote_row"));
    assert!(carry.contains("None=>AgentEndAnswer::Nothing"), "no plan answers nothing: {carry}");
    let some = carry.find("Some(plan)=>{").expect("end_remote_row carries out a plan only when there is one") + "Some(plan)=>".len();
    let run = carry.find("run_remote_end_plan_once(").expect("end_remote_row runs the plan on the machine");
    assert!(some < run && run < matching_close(&carry, some), "the machine is reached only with a plan: {carry}");
    assert_eq!(carry.matches("run_remote_end_plan_once(").count(), 1, "… and nowhere else: {carry}");

    // 引けた行(root の外の ~/elsewhere で動く子の行も)→ その行のペインを閉じる計画。
    assert_eq!(planned("remote:mini:pid:7001"), Some(RemoteEndPlan::ClosePane { pid: 7001, pane_pid: 7000 }), "a child row outside the root");
    assert_eq!(planned("remote:mini:pid:7101"), Some(RemoteEndPlan::ClosePane { pid: 7101, pane_pid: 7100 }), "a child row under the root");

    // P1 の保証(ステージ1 から): 引き方は、そのマシンの読みのすべての行から key で引く(押す操作と同じ `remote_row_of`)。
    let row_of = fn_body(&code_of(PANEL_FILE), "remote_row_of");
    assert!(row_of.contains("remote_panel_row("), "remote_row_of looks the key up with remote_panel_row: {row_of}");
    for range in ["remote_panel_rows(", "remote_panel_rows_and_worktrees("] {
        assert!(!row_of.contains(range), "remote_row_of does not narrow to the panel's range (`{range}`): {row_of}");
    }
}

// ===========================================================================
// P3: tmux_list は agent_panel_list と同じ元(最後の一覧、無ければ作り直した一覧)で結ぶ
// ===========================================================================

#[test]
fn p3_tmux_list_attaches_the_agents_of_a_snapshot_made_when_none_was_published() {
    let code = code_of(TMUX_FILE);
    let body = fn_body(&code, "tmux_list");
    // tmux_list の本文と、そこから呼ぶ手伝いの関数(commands の下・agents)。ssh の root の道は別の決まり(C-1)なのでたどらない。
    // 要件129 で改めた(2026-12-23): たどらない名前から、無くなった `list_remote`(Dashboard の SSH のマシン)を外した。
    let text = reach(
        &body,
        &[TMUX_FILE, PANEL_FILE, "src/commands/mod.rs", "src/agents/mod.rs", "src/agent_panel/mod.rs"],
        &["list_ssh_root", "blocking", "client", "window_root", "caller"],
        2,
    );
    let flat = squash(&text);
    assert!(flat.contains("last_published()"), "tmux_list takes the Agents window's last list first: {body}");
    assert!(
        flat.contains(".snapshot(&terminals)"),
        "with none published yet, it makes one (agents.snapshot(&terminals)), as agent_panel_list does: {body}"
    );
    for statement in squash(&body).split(';').filter(|s| s.contains("last_published()")) {
        assert!(
            !statement.contains("unwrap_or_default()"),
            "no published list must not leave the rows without agents (`…unwrap_or_default()`): {statement}"
        );
    }
    // agent_panel_list は今のまま同じ元(手伝いの関数に分けたなら、その中)。
    let panel = squash(&reach(
        &fn_body(&code_of(PANEL_FILE), "agent_panel_list"),
        &[TMUX_FILE, PANEL_FILE, "src/commands/mod.rs", "src/agents/mod.rs", "src/agent_panel/mod.rs"],
        &["list_ssh_root", "blocking", "client", "window_root", "caller"],
        2,
    ));
    assert!(panel.contains("last_published()") && panel.contains(".snapshot(&terminals)"), "agent_panel_list keeps the same source (as before)");
}

// P4(失敗の状態の SSH のマシンの行は Dashboard の tmux の行に結ばない)の 3 つの試験は、要件129 で外した(ファイルの頭の P4 を見る)。

// ===========================================================================
// P8: tmux の行の path(Copy Folder Path)に制御文字があれば空
// ===========================================================================

fn session(id: &str, name: &str, path: &str, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: PathBuf::from(path), attached: 0, activity }
}

fn pane(session_id: &str, path: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: PathBuf::from(path), title: "zsh".into(), active }
}

fn row<'a>(rows: &'a [TmuxSessionRow], id: &str) -> &'a TmuxSessionRow {
    rows.iter().find(|r| r.id == id).unwrap_or_else(|| panic!("row {id}"))
}

/// 制御文字の入ったフォルダ(ESC・括弧付き貼り付けの終わり・CR・LF・NUL・TAB・DEL・BEL)。
const CONTROLLED: [&str; 8] = [
    "/Users/someone/w/a\u{1b}[201~rm -rf ~\r",
    "/Users/someone/w/b\u{1b}]52;c;Zm9v\u{7}",
    "/Users/someone/w/c\rd",
    "/Users/someone/w/e\nf",
    "/Users/someone/w/g\u{0}h",
    "/Users/someone/w/i\tj",
    "/Users/someone/w/k\u{7f}l",
    "/Users/someone/w/m\u{1f}n",
];

#[test]
fn p8_a_control_character_in_the_front_panes_folder_empties_the_path() {
    for (i, bad) in CONTROLLED.iter().enumerate() {
        let sessions = vec![session("$1", "s", "/Users/someone/w", 100)];
        let panes = vec![pane("$1", bad, true)];
        let rows = build_rows(&sessions, &panes, None, Path::new("/Users/someone"), 200, true, &HashMap::new());
        assert_eq!(row(&rows, "$1").path, "", "case {i} {bad:?}: the path with a control character is not handed to Copy");
    }
}

#[test]
fn p8_a_control_character_in_the_sessions_own_folder_empties_the_path() {
    for bad in CONTROLLED {
        let rows = build_rows(&[session("$2", "bare", bad, 100)], &[], None, Path::new("/Users/someone"), 200, true, &HashMap::new());
        assert_eq!(row(&rows, "$2").path, "", "{bad:?}: no pane, the session's folder has a control character → empty");
    }
}

/// 要件129 で改めた(2026-12-23・仕様の変更に合わせる=機能を削った。根拠= req-129.md 契約3 の 1・3): 前= SSH のマシンの行と Dashboard の
/// 組(`build_dashboard_groups`)の行の両方・後= SSH のマシンの行だけ(期待は同じ)。
#[test]
fn p8_the_rows_of_an_ssh_machine_are_cleaned_too() {
    let bad = CONTROLLED[0];
    let read = RemoteTmuxRead {
        tmux_path: Some("/usr/bin/tmux".to_string()),
        home: Some("/home/alice".to_string()),
        sessions: vec![session("$1", "srv", "/home/alice/proj", 100), session("$2", "ok", "/home/alice/notes", 50)],
        panes: vec![pane("$1", &bad.replace("/Users/someone", "/home/alice"), true)],
    };
    let rows = build_remote_rows(&read, "/home/alice", true, 200, &HashMap::new());
    assert_eq!(row(&rows, "$1").path, "", "an ssh machine's row (the ssh root's panel)");
    assert_eq!(row(&rows, "$2").path, "/home/alice/notes", "a clean one is kept");
}

/// 判断の記録: #1047 の `copy_paths`(`char::is_control`)にそろえ、C1 の制御文字(U+0080–U+009F。U+009B は 8 ビットの CSI)も空にする。
#[test]
fn p8_a_c1_control_in_the_path_empties_it_too() {
    for bad in ["/Users/someone/w/a\u{9b}201~", "/Users/someone/w/b\u{85}c", "/Users/someone/w/d\u{80}"] {
        let rows = build_rows(&[session("$1", "s", "/Users/someone/w", 100)], &[pane("$1", bad, true)], None, Path::new("/Users/someone"), 200, true, &HashMap::new());
        assert_eq!(row(&rows, "$1").path, "", "{bad:?}: a C1 control character empties the path (#1047's rule)");
    }
}

/// 見張り: ふつうのフォルダ(空白・日本語・絵文字・記号)は tmux が答えたまま。
/// Issue #1222 で改めた(2026-12-25・仕様の変更に合わせる): 前= U+200B を含むパスもそのまま・後= `sanitize_untrusted_text` が落とす
/// 文字を含むパスは空(下の `p8_a_zero_width_character_in_the_path_empties_it`。詳しくは acceptance_issue1222.rs)。ほかの期待は同じ。
#[test]
fn p8_an_ordinary_path_is_kept_as_tmux_gave_it() {
    for good in ["/Users/someone/w/my folder", "/Users/someone/w/日本語のフォルダ", "/Users/someone/w/🙂-x", "/Users/someone/w/a'b\"c$(d)"] {
        let rows = build_rows(&[session("$1", "s", "/Users/someone/w", 100)], &[pane("$1", good, true)], None, Path::new("/Users/someone"), 200, true, &HashMap::new());
        assert_eq!(row(&rows, "$1").path, good, "{good:?} is kept");
    }
}

/// Issue #1222: U+200B を含むパスは空(前は `p8_an_ordinary_path_is_kept_as_tmux_gave_it` で「そのまま」と見ていた)。
#[test]
fn p8_a_zero_width_character_in_the_path_empties_it() {
    let bad = "/Users/someone/w/zero\u{200b}width";
    let rows = build_rows(&[session("$1", "s", "/Users/someone/w", 100)], &[pane("$1", bad, true)], None, Path::new("/Users/someone"), 200, true, &HashMap::new());
    assert_eq!(row(&rows, "$1").path, "", "{bad:?}: a zero width space empties the path (Issue #1222)");
}
