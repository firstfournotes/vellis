//! Issue #1156 の 2: ssh の root の窓で、見えない文字だけの名前の tmux のセッションも、中のエージェントの行を押すと開く。
//!
//! 決まり: 突き合わせと操作の対象は tmux が答えた生の名前(#1143・#1145 と同じ)。整えて空になるのは表示だけのこと。
//!
//! 契約(このファイルが固定するもの。新しい公開の関数は要らない)
//! - `open_ssh_root_row` は、`remote_open_plan` に、引いた行のセッションを生の名前にした行を渡す
//!   (= `RemotePanelRead::rows_with_raw_sessions()` の同じ key の行。1 行だけの `row_with_raw_session` に切り出してもよい)。
//!   計画を作ってからでは、空の名前がもう知らせになっていて `with_raw_session` では戻せない
//! - `remote_open_plan`・`with_raw_session` と、行(`RemotePanelRead::rows`)の `session` は変えない
//!
//! `open_ssh_root_row` は Tauri の状態と ssh が要るので、ここでは直に呼べない。`press` が同じ順に本物の関数を呼び、
//! 計画にどちらの行を渡すかだけを `open_ssh_root_row` のソースから読む(`plans_the_raw_row`)。
//!
//! 空白だけの名前(Issue #1156 の 1)は対象にしない。

use std::future::Future;
use std::path::Path;
use std::pin::pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Waker};

use vellis_lib::agent_panel::remote::{
    remote_agent_pane_pid, remote_open_plan, remote_panel_read, remote_panel_row, remote_select_pane, RemoteMachine, RemotePaneSelection,
    RemotePanelOpenPlan, RemotePanelRead, RemoteTmuxFacts,
};
use vellis_lib::agent_panel::{AgentPanelOpen, AGENT_PANE_NOT_FOUND_MESSAGE};
use vellis_lib::agents::attached::AGENT_VIEW_NAME;
use vellis_lib::agents::remote::{
    RemoteFailure, REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_ROOTS_END, REMOTE_MARK_TMUX_BEGIN, REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ,
};
use vellis_lib::agents::table::{AgentRow, Origin};

const HOST: &str = "mini";
const ROOT: &str = "/home/someone/w/proj";
const NOW: u64 = 1_797_000_000_000;

/// 見えない文字だけの名前(整えると空)。
const INVISIBLE: [&str; 3] = ["\u{200b}\u{2060}", "\u{200b}", "\u{feff}"];

// ===========================================================================
// リモートの 1 回の読み(手で書いた REMOTE_COMMAND の出力。acceptance_issue1145.rs と同じ形)
// ===========================================================================

/// ペインの中で動くもの: Claude Code・`claude attach <id>`(Background が付いている)・`claude agents`。
#[derive(Clone, Copy, Debug, PartialEq)]
enum Runs {
    Claude,
    Attach,
    View,
}

const AGENTS: [Runs; 3] = [Runs::Claude, Runs::Attach, Runs::View];

fn pane_pid(at: usize) -> i32 {
    2400 + at as i32
}

fn client_pid(at: usize) -> i32 {
    2500 + at as i32
}

fn background_id(at: usize) -> String {
    format!("0296{at:04}")
}

/// `at` 番目のペインのエージェントの行の key。
fn key(at: usize, runs: Runs) -> String {
    match runs {
        Runs::Attach => format!("remote:{HOST}:bg:{}", background_id(at)),
        _ => format!("remote:{HOST}:pid:{}", client_pid(at)),
    }
}

/// `panes`=(ペインのセッションの生の名前, 中で動くもの)。
fn read_machine(panes: &[(&str, Runs)]) -> RemotePanelRead {
    let ps = |pid: i32, ppid: i32, comm: &str, args: &str| format!("{pid:>5} {ppid:>5} {comm:<15} {args}");
    let mut listed: Vec<String> = Vec::new();
    let mut processes = vec![ps(1, 0, "launchd", "/sbin/launchd"), ps(2340, 1, "tmux", "tmux new-session -d")];
    for (at, (_, runs)) in panes.iter().enumerate() {
        let (client, id) = (client_pid(at), background_id(at));
        processes.push(ps(pane_pid(at), 2340, "zsh", "-zsh"));
        let args = match runs {
            Runs::Claude => {
                listed.push(format!(
                    "{{\"id\": \"{id}\", \"pid\": {client}, \"cwd\": \"{ROOT}\", \"kind\": \"interactive\", \"startedAt\": 1796328100000, \"sessionId\": \"sid-{id}\", \"name\": \"agent {at}\", \"status\": \"busy\"}}"
                ));
                "claude".to_string()
            }
            Runs::Attach => {
                listed.push(format!(
                    "{{\"id\": \"{id}\", \"cwd\": \"{ROOT}\", \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": \"sid-{id}\", \"name\": \"agent {at}\", \"state\": \"idle\"}}"
                ));
                format!("claude attach {id}")
            }
            Runs::View => "claude agents".to_string(),
        };
        processes.push(ps(client, pane_pid(at), "claude", &args));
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
    lines.extend(panes.iter().enumerate().map(|(at, (name, _))| format!("{}\t{name}\t{ROOT}\tAlis4.local", pane_pid(at))));
    lines.extend([REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ, REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_ROOTS_END, "__VELLIS_REMOTE_END__"].map(str::to_string));

    let read = remote_panel_read(HOST, &(lines.join("\n") + "\n"), NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}"));
    for (at, (name, runs)) in panes.iter().enumerate() {
        assert_eq!(read.tmux_panes.get(&pane_pid(at)).map(String::as_str), Some(*name), "test setup: the pane's name as tmux gave it");
        let row = row_of(&read, &key(at, *runs));
        match runs {
            Runs::Attach => assert!(
                matches!(&row.origin, Origin::TmuxBackground { pane_pid: p, .. } if *p == pane_pid(at)),
                "test setup: {row:?}"
            ),
            _ => assert!(matches!(row.origin, Origin::Tmux { .. }), "test setup: {row:?}"),
        }
        assert_eq!(row.name == AGENT_VIEW_NAME, *runs == Runs::View, "test setup: {row:?}");
    }
    read
}

fn row_of(read: &RemotePanelRead, key: &str) -> AgentRow {
    remote_panel_row(read, HOST, key).unwrap_or_else(|| panic!("no row {key}: {:?}", read.rows))
}

/// 行に見せるセッションの名前(無ければ空)。
fn shown_session(row: &AgentRow) -> &str {
    match &row.origin {
        Origin::Tmux { session, .. } => session.as_deref().unwrap_or_default(),
        Origin::TmuxBackground { session, .. } => session,
        other => panic!("{}: not a row of a tmux pane: {other:?}", row.key),
    }
}

// ===========================================================================
// 押す(`open_ssh_root_row` と同じ順)
// ===========================================================================

/// ペインを選ぶコマンドにだけ答えるマシン。`pane`= 選んだペインの答え(空 = その pid のペインは無い)。
struct FakeMachine {
    pane: &'static str,
    commands: Mutex<Vec<String>>,
}

impl RemoteMachine for FakeMachine {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        panic!("a press on a tmux row does not read the machine again")
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.commands.lock().unwrap().push(command.lines().next().unwrap_or_default().to_string());
        Ok(format!("__VELLIS_TMUX_PATH__ /usr/bin/tmux\n__VELLIS_TMUX_PANE__ {}\n__VELLIS_TMUX_DONE__\n", self.pane))
    }
}

/// `open_ssh_root_row` の本体(行のコメントを除く)。
fn handler() -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/commands/agent_panel.rs");
    let source = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let code: String = source.lines().map(|line| line.split("//").next().unwrap_or_default()).collect::<Vec<_>>().join("\n");
    let start = code.find("fn open_ssh_root_row(").expect("source must define `fn open_ssh_root_row`");
    let end = code[start..].find("\n}").expect("`fn open_ssh_root_row` must end") + start;
    code[start..end].to_string()
}

/// `body` の `remote_open_plan(` に渡す行が、`…raw_session…(` で作ったものか(引数の中で作るか、それを束ねた最後の `let` で作る)。
fn plans_the_raw_row(body: &str) -> bool {
    let (before, after) = body.split_once("remote_open_plan(").expect("open_ssh_root_row makes its plan with `remote_open_plan(`");
    let argument = after.split(',').next().unwrap_or_default();
    if argument.contains("raw_session") {
        return true;
    }
    let is_word = |c: char| c.is_alphanumeric() || c == '_';
    let row = argument.trim().trim_start_matches('&').split(|c| !is_word(c)).next().unwrap_or_default();
    let bound = before.split(';').rev().find_map(|statement| {
        let (pattern, value) = statement.split_once("let ")?.1.split_once('=')?;
        pattern.split(|c| !is_word(c)).any(|word| word == row).then_some(value)
    });
    bound.is_some_and(|value| value.contains("raw_session"))
}

/// `key` の行を押す。答えと、ペインを選ぶコマンドの 1 行目。
fn press(read: &RemotePanelRead, key: &str, pane: &'static str) -> (AgentPanelOpen, Vec<String>) {
    let row = row_of(read, key);
    let parent_of = |pid: i32| read.parents.get(&pid).copied();
    let pane_pid = row.pid.and_then(|pid| remote_agent_pane_pid(pid, &parent_of, &read.tmux_panes));
    let planned = match plans_the_raw_row(&handler()) {
        true => read.rows_with_raw_sessions().into_iter().find(|raw| raw.key == key).expect("the same rows"),
        false => row,
    };
    let plan = remote_open_plan(&planned, &read.sessions, pane_pid).map(|plan| read.with_raw_session(plan));

    let machine = FakeMachine { pane, commands: Mutex::new(Vec::new()) };
    let open = match plan {
        Some(RemotePanelOpenPlan::TmuxPane { session, pane_pid }) => {
            let selection = match pin!(remote_select_pane(&machine, pane_pid)).poll(&mut Context::from_waker(Waker::noop())) {
                Poll::Ready(selection) => selection,
                Poll::Pending => panic!("the fake machine answers at once"),
            };
            match selection {
                RemotePaneSelection::Selected => AgentPanelOpen::Tmux { session },
                RemotePaneSelection::NoPane => not_found(),
                RemotePaneSelection::NotRead => panic!("the fake machine's answer is whole"),
            }
        }
        Some(RemotePanelOpenPlan::Notice { text }) => AgentPanelOpen::Notice { text },
        other => panic!("{key}: a row of a tmux pane is not planned as {other:?}"),
    };
    (open, machine.commands.into_inner().unwrap())
}

fn not_found() -> AgentPanelOpen {
    AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() }
}

/// `at` 番目のペインを選んで、セッション `name` を開く。
fn opened(name: &str, at: usize) -> (AgentPanelOpen, Vec<String>) {
    (AgentPanelOpen::Tmux { session: name.to_string() }, vec![format!("vl_pid='{}'", pane_pid(at))])
}

// ===========================================================================
// 見えない文字だけの名前
// ===========================================================================

/// 直接動く Claude Code の行・付いている Background の行・agent view の行のどれを押しても、生の名前のセッションのそのペインが開く。
/// 行に見せる名前は今のまま(無い)。
#[test]
fn issue1156_a_press_opens_a_session_whose_name_has_nothing_to_show() {
    let mut wrong = Vec::new();
    for name in INVISIBLE {
        for runs in AGENTS {
            let read = read_machine(&[("notes", Runs::Claude), (name, runs)]);
            let key = key(1, runs);
            assert_eq!(shown_session(&row_of(&read, &key)), "", "{runs:?}: the row of {name:?} shows no name");
            let got = press(&read, &key, "%3");
            if got != opened(name, 1) {
                wrong.push(format!("{name:?}, {runs:?}: {got:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "a press opens the session by the name tmux gave it, at the agent's pane; instead:\n{}", wrong.join("\n"));
}

/// 見せる名前がどれも無いセッションが並んでいても、押した行のペインのある方を開く。
#[test]
fn issue1156_of_sessions_with_nothing_to_show_a_press_opens_the_one_of_the_row() {
    for runs in AGENTS {
        let read = read_machine(&INVISIBLE.map(|name| (name, runs)));
        for (at, name) in INVISIBLE.iter().enumerate() {
            assert_eq!(press(&read, &key(at, runs), "%3"), opened(name, at), "{runs:?}: the session {name:?} of the row's own pane");
        }
    }
}

/// 配線(走査): 計画に渡す行は、作る前に生の名前にしてある。
#[test]
fn issue1156_open_ssh_root_row_plans_the_row_with_its_raw_session() {
    let body = handler();
    assert!(plans_the_raw_row(&body), "the row given to `remote_open_plan` has the session tmux named (`rows_with_raw_sessions`): {body}");
}

// ===========================================================================
// 変わらないもの
// ===========================================================================

/// ふつうの名前と、見えない文字を含むが空にならない名前は、今までどおり生の名前で開く。
#[test]
fn issue1156_a_press_opens_the_other_sessions_as_before() {
    let long = "nightly-build-".repeat(12);
    assert!(long.len() > 120 && long.len() <= 256, "test setup");
    let names = [("work", "work"), ("集計 2", "集計 2"), ("wo\u{200b}rk", "work"), (long.as_str(), &format!("{}…", &long[..120]))];
    for (name, shown) in names {
        for runs in AGENTS {
            let read = read_machine(&[("\u{200b}", Runs::Claude), (name, runs)]);
            let key = key(1, runs);
            assert_eq!(shown_session(&row_of(&read, &key)), shown, "{runs:?}: the name the row shows");
            assert_eq!(press(&read, &key, "%3"), opened(name, 1), "{runs:?}: {name:?}");
        }
    }
}

/// ペインが読みに無い行は、今までどおり知らせになる(何も選ばない)。
#[test]
fn issue1156_a_row_whose_pane_is_not_in_the_read_is_still_one_line() {
    for name in INVISIBLE {
        for runs in AGENTS {
            let mut read = read_machine(&[(name, runs)]);
            read.tmux_panes.clear();
            assert_eq!(press(&read, &key(0, runs), "%3"), (not_found(), Vec::new()), "{runs:?}: {name:?}");
        }
    }
    let mut read = read_machine(&[("work", Runs::Claude)]);
    read.tmux_panes.clear();
    assert_eq!(press(&read, &key(0, Runs::Claude), "%3"), (not_found(), Vec::new()), "a name that shows");
}

/// 押したときにはもうペインが無い: 今までどおり知らせになる。
#[test]
fn issue1156_a_pane_gone_at_the_press_is_still_one_line() {
    for name in ["work", INVISIBLE[0]] {
        for runs in AGENTS {
            let read = read_machine(&[(name, runs)]);
            assert_eq!(press(&read, &key(0, runs), "").0, not_found(), "{runs:?}: {name:?}");
        }
    }
}

/// `plans_the_raw_row` の見分け: 引いた行のまま渡す形は通さず、生の名前にした行を渡す形はどう書いても通す。
#[test]
fn issue1156_the_scan_tells_the_raw_row_from_the_row_as_looked_up() {
    let look_up = "let Ok(Some((read, row))) = remote_row_of(&host, key, reads).await else { return Ok(x); };";
    let plan = |row: &str| format!("let plan = remote_open_plan({row}, &read.sessions, pane_pid).map(|plan| read.with_raw_session(plan));");
    let raw = "read.rows_with_raw_sessions().into_iter().find(|r| r.key == key)";
    for (body, want) in [
        (format!("{look_up} {}", plan("&row")), false),
        (format!("{look_up} let raw = {raw}; {}", plan("&row")), false),
        (format!("{look_up} let raw = {raw}; {}", plan("&raw")), true),
        (format!("{look_up} let Some(raw) = {raw} else {{ return Ok(x); }}; {}", plan("&raw")), true),
        (format!("{look_up} let row = read.row_with_raw_session(row); {}", plan("&row")), true),
        (format!("{look_up} {}", plan("&read.row_with_raw_session(&row)")), true),
    ] {
        assert_eq!(plans_the_raw_row(&body), want, "{body}");
    }
}
