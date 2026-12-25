//! Issue #1145: ssh の root の窓の Sessions のパネルで、エージェントは自分のペインの tmux のセッションの行に出る。
//!
//! 決まり: 行の中のエージェントの表示(`Origin` の `session`)にだけ `clean_name`(sanitize と 120 文字の切り詰め)を通す。セッションの行との
//! 突き合わせは、tmux が答えた生の名前どうしで行う(#1143 と同じ決まり)。
//!
//! 契約(このファイルが固定するもの)
//! - `RemotePanelRead::rows_with_raw_sessions(&self) -> Vec<AgentRow>`(公開・純関数): `rows` の写し。`Origin::Tmux`・`Origin::TmuxBackground`
//!   の `session` を、その行のペインの `tmux_panes` の名前に差し替える(ペインは `Tmux`= `agent_pane_pid`・`TmuxBackground`= 自分の
//!   `pane_pid`。整えると空になるため `session` が `None` の `Tmux` の行も)。表に無いペイン・ほかの行はそのまま
//! - `attach_session_agents_by_name(rows, agents)`: `agents` の `session` を生の名前として突き合わせ、行に足す写しの `session` は整える
//! - `add_remote_agent_session_rows`: `agents` の生の名前のセッションの行を足す(署名はそのまま)
//! - `list_ssh_root` は `rows_with_raw_sessions(` の行を `attach_session_agents_by_name(` に渡す
//!
//! 行の End Session… は、その行の `name` で `tmux_kill_session` を呼び(SessionsPanel.svelte の `endTmuxSession`)、Rust は一覧から同じ名前の
//! セッションの id を引いて終わらせる(`remote_session_id`)。そのため「エージェントの出た行の id と name が、本当のセッションのもの」を見る。

use std::collections::HashMap;
use std::path::Path;

use vellis_lib::agent_panel::remote::{remote_panel_read, RemotePanelRead};
use vellis_lib::agents::attached::AGENT_VIEW_NAME;
use vellis_lib::agents::remote::{
    REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_ROOTS_END, REMOTE_MARK_TMUX_BEGIN, REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ,
};
use vellis_lib::agents::table::{AgentRow, Origin};
use vellis_lib::sessions::{add_remote_agent_session_rows, attach_session_agents_by_name};
use vellis_lib::tmux::remote::{
    build_remote_rows, parse_remote_tmux_output, RemoteTmuxRead, REMOTE_TMUX_MARK_BEGIN, REMOTE_TMUX_MARK_END, REMOTE_TMUX_MARK_HOME,
    REMOTE_TMUX_MARK_PANES_BEGIN, REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_PATH, REMOTE_TMUX_MARK_SESSIONS_BEGIN,
    REMOTE_TMUX_MARK_SESSIONS_END,
};
use vellis_lib::tmux::TmuxSessionRow;

const HOST: &str = "mini";
const HOME: &str = "/home/someone";
const ROOT: &str = "/home/someone/w/proj";
/// `ROOT` のリポジトリの、root の外の worktree。
const WORKTREE: &str = "/home/someone/w/proj-wt";
const NOW: i64 = 1_797_000_000;

const PLAIN: &str = "work";
const ZERO_WIDTH: &str = "wo\u{200b}rk";

/// ASCII の 120 文字と、それで始まる 200 文字の名前。
fn head() -> String {
    "nightly-build-".repeat(9)[..120].to_string()
}

fn long(tail: char) -> String {
    format!("{}{}", head(), tail.to_string().repeat(80))
}

/// `long` を整えた形(= そのままの名前のセッションも作れる)。
fn cut() -> String {
    format!("{}…", head())
}

/// (名前, 似た名前)。整えると同じになるか、片方がもう片方の先頭。
fn alike() -> Vec<(String, String)> {
    let pairs = vec![
        (ZERO_WIDTH.to_string(), PLAIN.to_string()),
        ("wo\u{200b}rk".to_string(), "work\u{feff}".to_string()),
        ("集計\u{202e}gnp".to_string(), "集計gnp".to_string()),
        (long('a'), head()),
        (long('a'), cut()),
        (long('a'), long('b')),
    ];
    for name in pairs.iter().flat_map(|(a, b)| [a, b]) {
        assert!(name.len() <= 256, "test setup: tmux's names are at most 256 bytes: {name}");
    }
    pairs
}

// ===========================================================================
// 使い捨てのマシン: 同じセッションたちを、2 つの読み(tmux の一覧・エージェントの読み)の出力にする
// ===========================================================================

/// セッションのペイン(1 つ)の中で動くもの。
#[derive(Clone, Copy, Debug, PartialEq)]
enum Runs {
    /// シェルだけ。
    Nothing,
    /// Claude Code。
    Claude,
    /// `claude attach <id>`(その id の Background のセッションが付いている)。
    Attach,
    /// `claude agents`(どの Background を見せているかは分からない)。
    View,
}

const AGENTS: [Runs; 3] = [Runs::Claude, Runs::Attach, Runs::View];

struct Session {
    name: String,
    /// セッションとペインのフォルダ(エージェントの cwd も同じ)。
    folder: &'static str,
    runs: Runs,
}

fn session(name: &str, folder: &'static str, runs: Runs) -> Session {
    Session { name: name.to_string(), folder, runs }
}

fn id_of(at: usize) -> String {
    format!("${}", at + 1)
}

fn pane_pid(at: usize) -> i32 {
    2400 + at as i32
}

fn client_pid(at: usize) -> i32 {
    2500 + at as i32
}

fn background_id(at: usize) -> String {
    format!("0296{at:04}")
}

/// `at` 番目のセッションのエージェントの行の key。
fn agent_key(at: usize, runs: Runs) -> String {
    match runs {
        Runs::Attach => format!("remote:{HOST}:bg:{}", background_id(at)),
        _ => format!("remote:{HOST}:pid:{}", client_pid(at)),
    }
}

/// tmux の一覧(`REMOTE_TMUX_COMMAND` の出力の形)。前のものほど最後の動きが新しい(= 行の並びで前)。
fn tmux_read(sessions: &[Session]) -> RemoteTmuxRead {
    let mut lines = vec![
        REMOTE_TMUX_MARK_BEGIN.to_string(),
        format!("{REMOTE_TMUX_MARK_PATH} /usr/bin/tmux"),
        format!("{REMOTE_TMUX_MARK_HOME} {HOME}"),
        REMOTE_TMUX_MARK_SESSIONS_BEGIN.to_string(),
    ];
    lines.extend(sessions.iter().enumerate().map(|(at, s)| format!("{}\t{}\t{}\t0\t{}", id_of(at), s.name, s.folder, NOW - 10 * at as i64)));
    lines.extend([REMOTE_TMUX_MARK_SESSIONS_END, REMOTE_TMUX_MARK_PANES_BEGIN].map(str::to_string));
    lines.extend(sessions.iter().enumerate().map(|(at, s)| format!("{}\t{}\t1\t1\tAlis4.local", id_of(at), s.folder)));
    lines.extend([REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_END].map(str::to_string));
    let read = parse_remote_tmux_output(&(lines.join("\n") + "\n")).unwrap_or_else(|e| panic!("the listing must read: {e:?}"));
    let names: Vec<&str> = read.sessions.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, sessions.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), "test setup: the names as tmux gave them");
    read
}

/// エージェントの読み(`REMOTE_COMMAND` の出力の形。acceptance_issue1143.rs の `read_machine` と同じ作り)。
fn agents_read(sessions: &[Session]) -> RemotePanelRead {
    let json = |s: &str| serde_json::to_string(s).unwrap();
    let ps = |pid: i32, ppid: i32, comm: &str, args: &str| format!("{pid:>5} {ppid:>5} {comm:<15} {args}");
    let mut listed: Vec<String> = Vec::new();
    let mut processes = vec![ps(1, 0, "launchd", "/sbin/launchd"), ps(2340, 1, "tmux", "tmux new-session -d")];
    for (at, s) in sessions.iter().enumerate() {
        let (client, id, cwd) = (client_pid(at), background_id(at), json(s.folder));
        processes.push(ps(pane_pid(at), 2340, "zsh", "-zsh"));
        match s.runs {
            Runs::Nothing => {}
            Runs::Claude => {
                listed.push(format!(
                    "{{\"id\": \"{id}\", \"pid\": {client}, \"cwd\": {cwd}, \"kind\": \"interactive\", \"startedAt\": 1796328100000, \"sessionId\": \"sid-{id}\", \"name\": \"agent {at}\", \"status\": \"busy\"}}"
                ));
                processes.push(ps(client, pane_pid(at), "claude", "claude"));
            }
            Runs::Attach => {
                listed.push(format!(
                    "{{\"id\": \"{id}\", \"cwd\": {cwd}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": \"sid-{id}\", \"name\": \"agent {at}\", \"state\": \"idle\"}}"
                ));
                processes.push(ps(client, pane_pid(at), "claude", &format!("claude attach {id}")));
            }
            Runs::View => processes.push(ps(client, pane_pid(at), "claude", "claude agents")),
        }
    }
    let mut lines: Vec<String> = [
        "__VELLIS_REMOTE_BEGIN__",
        "__VELLIS_CLAUDE__ /home/someone/.local/bin/claude",
        "__VELLIS_SEARCHED__ /usr/bin:/bin:/home/someone/.local/bin",
        "__VELLIS_HOME__ /home/someone",
        "__VELLIS_VERSION__ ",
        "__VELLIS_AGENTS_BEGIN__",
        "[",
    ]
    .map(str::to_string)
    .to_vec();
    lines.push(listed.join(",\n"));
    lines.extend(["]", "__VELLIS_AGENTS_END__ 0", "__VELLIS_STDERR_BEGIN__", "__VELLIS_STDERR_END__", "__VELLIS_PS_BEGIN__"].map(str::to_string));
    lines.extend(processes);
    lines.extend(["__VELLIS_PS_END__", REMOTE_MARK_TMUX_BEGIN].map(str::to_string));
    lines.extend(sessions.iter().enumerate().map(|(at, s)| format!("{}\t{}\t{}\tAlis4.local", pane_pid(at), s.name, s.folder)));
    lines.extend([REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ, REMOTE_MARK_ROOTS_BEGIN].map(str::to_string));
    lines.extend([format!("c {ROOT}"), format!("d {ROOT}")]);
    lines.extend([format!("c {WORKTREE}"), format!("f {WORKTREE}"), format!("l gitdir: {ROOT}/.git/worktrees/proj-wt")]);
    lines.extend([REMOTE_MARK_ROOTS_END, "__VELLIS_REMOTE_END__"].map(str::to_string));

    let read = remote_panel_read(HOST, &(lines.join("\n") + "\n"), NOW as u64 * 1000).unwrap_or_else(|e| panic!("the run must read: {e:?}"));
    for (at, s) in sessions.iter().enumerate() {
        assert_eq!(read.tmux_panes.get(&pane_pid(at)), Some(&s.name), "test setup: the read keeps the pane's name as tmux gave it");
        if s.runs != Runs::Nothing {
            let row = original(&read, &agent_key(at, s.runs));
            let tied = matches!(&row.origin, Origin::TmuxBackground { pane_pid: p, .. } if *p == pane_pid(at));
            match s.runs {
                Runs::Attach => assert!(tied, "test setup: {row:?}"),
                _ => assert!(matches!(row.origin, Origin::Tmux { .. }), "test setup: {row:?}"),
            }
            assert_eq!(row.name == AGENT_VIEW_NAME, s.runs == Runs::View, "test setup: {row:?}");
        }
    }
    read
}

fn original<'a>(read: &'a RemotePanelRead, key: &str) -> &'a AgentRow {
    read.rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("no row {key}: {:?}", read.rows))
}

/// `list_ssh_root` と同じ組み立て(窓の root は `ROOT`)。
fn panel(read: &RemoteTmuxRead, agents: &RemotePanelRead) -> Vec<TmuxSessionRow> {
    let clients = HashMap::new();
    let mut rows = build_remote_rows(read, ROOT, false, NOW, &clients);
    add_remote_agent_session_rows(&mut rows, read, agents, ROOT, NOW, &clients);
    attach_session_agents_by_name(&mut rows, &agents.rows_with_raw_sessions());
    rows
}

/// 行の並びのまま、(セッションの id, 生の名前, 行の中のエージェントの key)。
fn told(rows: &[TmuxSessionRow]) -> Vec<(String, String, Vec<String>)> {
    rows.iter().map(|r| (r.id.clone(), r.name.clone(), r.agents.iter().map(|a| a.key.clone()).collect())).collect()
}

/// `sessions` の `shown` 番目だけが行になり、どのエージェントも自分のペインのセッションの行だけに出る。
fn assert_each_in_its_own(sessions: &[Session], shown: &[usize]) -> (RemotePanelRead, Vec<TmuxSessionRow>) {
    let (read, agents) = (tmux_read(sessions), agents_read(sessions));
    let rows = panel(&read, &agents);
    let want: Vec<(String, String, Vec<String>)> = shown
        .iter()
        .map(|&at| {
            let s = &sessions[at];
            let own = if s.runs == Runs::Nothing { Vec::new() } else { vec![agent_key(at, s.runs)] };
            (id_of(at), s.name.clone(), own)
        })
        .collect();
    let runs: Vec<Runs> = sessions.iter().map(|s| s.runs).collect();
    assert_eq!(told(&rows), want, "(session id, its name, the agents in its row); what runs in each: {runs:?}");

    // End Session… はその行の名前で終わらせる: 一覧でその名前のセッションは、エージェントのペインのあるセッション。
    for (at, s) in sessions.iter().enumerate().filter(|(_, s)| s.runs != Runs::Nothing) {
        let key = agent_key(at, s.runs);
        for row in rows.iter().filter(|r| r.agents.iter().any(|a| a.key == key)) {
            let ended: Vec<&str> = read.sessions.iter().filter(|listed| listed.name == row.name).map(|listed| listed.id.as_str()).collect();
            assert_eq!(ended, [id_of(at)], "End Session… of the row {key} is in ends that agent's session");
        }
    }
    (agents, rows)
}

fn shown_session(row: &AgentRow) -> &str {
    match &row.origin {
        Origin::Tmux { session, .. } => session.as_deref().unwrap_or_default(),
        Origin::TmuxBackground { session, .. } => session,
        other => panic!("{}: not a row of a tmux pane: {other:?}", row.key),
    }
}

// ===========================================================================
// 1・2・6・7: 似た名前の 2 つのセッション
// ===========================================================================

/// 両方にエージェントがいる: それぞれ自分の行に出る(行の並びがどちらでも・何が動いていても)。
#[test]
fn issue1145_of_two_sessions_named_alike_each_agent_is_in_the_row_of_its_own() {
    for (a, b) in alike() {
        for runs in AGENTS {
            for (first, second) in [(&a, &b), (&b, &a)] {
                assert_each_in_its_own(&[session(first, ROOT, runs), session(second, ROOT, runs)], &[0, 1]);
            }
        }
    }
}

/// 片方だけにエージェントがいる: もう片方の行には出ない(Terminal のまま)。
#[test]
fn issue1145_an_agent_is_not_in_the_row_of_another_session_named_alike() {
    for (a, b) in alike() {
        for (with, without) in [(&a, &b), (&b, &a)] {
            for runs in AGENTS {
                assert_each_in_its_own(&[session(with, ROOT, runs), session(without, ROOT, Runs::Nothing)], &[0, 1]);
                assert_each_in_its_own(&[session(without, ROOT, Runs::Nothing), session(with, ROOT, runs)], &[0, 1]);
            }
        }
    }
}

// ===========================================================================
// 3・5: 似た名前の相手がいない・表示
// ===========================================================================

/// (生の名前, 行に見せる名前)。見えない文字だけの名前は、見せる名前が無い。
fn lone() -> Vec<(String, String)> {
    vec![
        (ZERO_WIDTH.to_string(), PLAIN.to_string()),
        ("集計\u{202e}gnp".to_string(), "集計gnp".to_string()),
        (long('a'), cut()),
        ("\u{200b}\u{2060}".to_string(), String::new()),
        (PLAIN.to_string(), PLAIN.to_string()),
        (head(), head()),
    ]
}

/// 3: 似た名前の相手がいなくても、自分の行に出る。
/// 5: 行の中のエージェントは元の行と同じもので、見せるセッションの名前は整えたまま(生の名前は画面に渡さない)。
#[test]
fn issue1145_an_agent_is_in_its_own_row_and_shows_the_cleaned_name() {
    for (raw, clean) in lone() {
        for runs in AGENTS {
            let (agents, rows) = assert_each_in_its_own(&[session("notes", ROOT, Runs::Nothing), session(&raw, ROOT, runs)], &[0, 1]);
            let inside = &rows[1].agents[0];
            assert_eq!(shown_session(inside), clean, "{runs:?}: the name the row of {raw:?} shows");
            if !clean.is_empty() {
                assert_eq!(inside, original(&agents, &inside.key), "{runs:?}: the agent's row as it was read");
            }
            if raw != clean {
                let json = serde_json::to_string(inside).unwrap();
                assert!(!json.contains(&raw), "{runs:?}: the page is not given the raw name in the agent's row: {json}");
            }
        }
    }
}

// ===========================================================================
// 4: root の外の worktree のセッション
// ===========================================================================

/// 似た名前の 2 つがどちらも root の外: エージェント(root のリポジトリの worktree にいる)のセッションの行だけを足す。
#[test]
fn issue1145_the_session_added_for_an_agent_in_a_worktree_is_its_own() {
    for (a, b) in alike() {
        for (with, without) in [(&a, &b), (&b, &a)] {
            for runs in AGENTS {
                assert_each_in_its_own(&[session(without, "/opt", Runs::Nothing), session(with, WORKTREE, runs)], &[1]);
                assert_each_in_its_own(&[session(with, WORKTREE, runs), session(without, "/opt", Runs::Nothing)], &[0]);
            }
        }
    }
}

/// 似た名前の片方がもう行になっている(root の下): 外の worktree のエージェントのセッションは、別の行として足す。
#[test]
fn issue1145_a_listed_session_named_alike_does_not_stand_in_for_the_one_to_add() {
    for (a, b) in alike() {
        for (with, listed) in [(&a, &b), (&b, &a)] {
            for runs in AGENTS {
                assert_each_in_its_own(&[session(listed, ROOT, Runs::Nothing), session(with, WORKTREE, runs)], &[0, 1]);
                assert_each_in_its_own(&[session(with, WORKTREE, runs), session(listed, ROOT, runs)], &[0, 1]);
            }
        }
    }
}

/// 似た名前の相手がいなくても足す(見えない文字だけの名前も)。
#[test]
fn issue1145_a_session_whose_name_is_shown_otherwise_is_added() {
    for (raw, _) in lone() {
        for runs in AGENTS {
            assert_each_in_its_own(&[session("notes", "/opt", Runs::Nothing), session(&raw, WORKTREE, runs)], &[1]);
        }
    }
}

// ===========================================================================
// 公開の関数・配線
// ===========================================================================

/// 差し替えるのは、表にあるペインの行の `session` だけ。元の `rows` は整えた名前のまま。
#[test]
fn issue1145_rows_with_raw_sessions_changes_only_the_session_of_a_pane_it_knows() {
    let sessions = [
        session(ZERO_WIDTH, ROOT, Runs::Claude),
        session(&long('a'), ROOT, Runs::Attach),
        session("集計\u{202e}gnp", ROOT, Runs::View),
        session("\u{200b}", ROOT, Runs::Claude),
        session(PLAIN, ROOT, Runs::Claude),
    ];
    let mut read = agents_read(&sessions);
    // tmux のペインの行でないもの(session の欄が無い)。
    let mut outside = original(&read, &agent_key(4, Runs::Claude)).clone();
    outside.key = format!("remote:{HOST}:bg:outside");
    outside.origin = Origin::BackgroundOutsideTmux { tty: None };
    read.rows.push(outside);

    let mut want = read.rows.clone();
    for (at, s) in sessions.iter().enumerate() {
        let row = want.iter_mut().find(|r| r.key == agent_key(at, s.runs)).unwrap();
        match &mut row.origin {
            Origin::Tmux { session, .. } => *session = Some(s.name.clone()),
            Origin::TmuxBackground { session, .. } => *session = s.name.clone(),
            other => panic!("test setup: {other:?}"),
        }
    }
    assert_eq!(read.rows_with_raw_sessions(), want, "the same rows in the same order, their sessions as tmux named them");

    read.tmux_panes.clear();
    assert_eq!(read.rows_with_raw_sessions(), read.rows, "panes not in the read: left as they are");
}

/// 配線(走査): `list_ssh_root` は、生の名前にした行を結ぶ関数に渡す(整えた名前の `rows` は渡さない)。
#[test]
fn issue1145_list_ssh_root_attaches_the_rows_with_their_raw_sessions() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/commands/tmux.rs");
    let source = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let code: String = source.lines().map(|line| line.split("//").next().unwrap_or_default()).collect::<Vec<_>>().join("\n");
    let start = code.find("fn list_ssh_root(").expect("source must define `fn list_ssh_root`");
    let end = code[start..].find("\n}").expect("`fn list_ssh_root` must end") + start;
    let body: String = code[start..end].chars().filter(|c| !c.is_whitespace()).collect();

    let attach = body.find("attach_session_agents_by_name(").unwrap_or_else(|| panic!("the agents are attached by name: {body}"));
    let attach_end = body[attach..].find(';').map_or(body.len(), |at| attach + at);
    let raw = body.find(".rows_with_raw_sessions()").unwrap_or_else(|| panic!("list_ssh_root holds `.rows_with_raw_sessions()`: {body}"));
    assert!(raw < attach_end, "the rows are made raw before (or as) they are attached: {body}");
    assert!(!body[attach..attach_end].contains(".rows)"), "the rows with their shown names are not the ones attached: {body}");
}
