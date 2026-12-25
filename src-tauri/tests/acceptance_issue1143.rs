//! Issue #1143: 押した行の tmux のセッションは、生の名前で開く。
//!
//! 決まり: 行の表示(`Origin` の `session`)にだけ `clean_name`(sanitize と 120 文字の切り詰め)を通す。押したときに開く相手の
//! tmux のセッション名は、tmux が答えた名前のまま(名前の完全一致でセッションを探すため)。
//!
//! 契約(このファイルが固定するもの)
//! - `RemotePanelRead::with_raw_session(&self, plan: RemotePanelOpenPlan) -> RemotePanelOpenPlan`(公開・純関数): `TmuxPane` の `session` を
//!   `tmux_panes` の `pane_pid` の名前に差し替える。表に無い pid・ほかの計画はそのまま。`remote_open_plan` は変えない
//! - `open_ssh_root_row` は `remote_open_plan` の結果にこれを通してから、ペインを選んでページに返す
//! - `remote_attach_press` の「`claude attach <id>` のペインがすでにある」道は、選んだペインの生の名前を返す
//! - `tmux_pane_attached_to` の `AttachedPane.session` は生の名前。tty が取れないとき `BackgroundTmuxAttaches::attach` は
//!   その名前のセッションを開く
//! - 行の `Origin::Tmux`・`Origin::TmuxBackground` の `session` は整えた名前のまま
//!
//! tmux は専用のソケット(`-L issue1143-…`)だけで動かす。利用者のサーバーには触れない。

use std::collections::{BTreeSet, HashMap};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::{pin, Pin};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll, Waker};
use std::time::Instant;

use vellis_lib::agent_panel::remote::{
    remote_agent_pane_pid, remote_attach_press, remote_open_plan, remote_panel_read_with_panes, RemoteBackgroundAttaches, RemoteMachine,
    RemotePanelOpenPlan, RemotePanelRead, RemoteTmuxFacts,
};
use vellis_lib::agent_panel::{AgentPanelOpen, BackgroundTmuxAttaches};
use vellis_lib::agents::attached::{
    attach_background_clients, read_pane_titles, tmux_pane_attached_to, AttachedPane, BackgroundClientsInput, AGENT_VIEW_NAME,
};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::process::ProcessFacts;
use vellis_lib::agents::remote::{
    RemoteFailure, REMOTE_MARK_ROOTS_BEGIN, REMOTE_MARK_TMUX_BEGIN, REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ,
};
use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TmuxPaneTitle, TMUX_FALLBACK_PATHS};

const HOST: &str = "mini";
const ROOT: &str = "/home/someone/w/proj";
const NOW: u64 = 1_797_000_000_000;

const NIGHTLY_ID: &str = "029608b3";
const WEEKLY_ID: &str = "5f1c2d3e";

/// 整えると同じ `work` になる 2 つのセッション。
const PLAIN: &str = "work";
const ZERO_WIDTH: &str = "wo\u{200b}rk";

/// (生の名前, 行に見せる整えた名前)。
fn names() -> Vec<(String, String)> {
    // 8 文字 × 16 + 5 文字 = 133 文字(120 文字を超える)。
    let long = format!("{}-tail", "夜間ビルドと集計".repeat(16));
    let cut = format!("{}…", long.chars().take(120).collect::<String>());
    assert_eq!(long.chars().count(), 133, "test setup");
    vec![
        (ZERO_WIDTH.to_string(), PLAIN.to_string()),
        ("集計\u{202e}gnp".to_string(), "集計gnp".to_string()),
        (long, cut),
    ]
}

/// 行の origin の、見せるセッション名。
fn shown_session(row: &AgentRow) -> Option<&str> {
    match &row.origin {
        Origin::Tmux { session, .. } => session.as_deref(),
        Origin::TmuxBackground { session, .. } => Some(session),
        other => panic!("{}: not a row of a tmux pane: {other:?}", row.key),
    }
}

// ===========================================================================
// helpers: リモートの 1 回の読み(手で書いた REMOTE_COMMAND の出力。acceptance_req109b.rs と同じ形)
// ===========================================================================

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

/// pid の無い Background のセッション。
fn background(id: &str, name: &str) -> String {
    format!(
        "{{\"id\": {}, \"cwd\": {}, \"kind\": \"background\", \"startedAt\": 1796328000000, \"sessionId\": {}, \"name\": {}, \"state\": \"idle\"}}",
        json_str(id),
        json_str(ROOT),
        json_str(&format!("sid-{id}")),
        json_str(name)
    )
}

/// tmux のペインの中で直接動く Claude Code。
fn interactive(id: &str, pid: i32) -> String {
    format!(
        "{{\"id\": {}, \"pid\": {pid}, \"cwd\": {}, \"kind\": \"interactive\", \"startedAt\": 1796328100000, \"sessionId\": {}, \"name\": {}, \"status\": \"busy\"}}",
        json_str(id),
        json_str(ROOT),
        json_str(&format!("sid-{id}")),
        json_str(id)
    )
}

fn ps(pid: i32, ppid: i32, comm: &str, args: &str) -> String {
    format!("{pid:>5} {ppid:>5} {comm:<15} {args}")
}

/// 1 回の読み。`panes`=(ペインの pid, 生のセッション名)。ペインのシェルは tmux のサーバー(2340)の下。`clients`= その下のプロセス。
fn read_machine(sessions: &[String], panes: &[(i32, &str)], clients: &[String]) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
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
    lines.push(sessions.join(",\n"));
    lines.extend(["]", "__VELLIS_AGENTS_END__ 0", "__VELLIS_STDERR_BEGIN__", "__VELLIS_STDERR_END__", "__VELLIS_PS_BEGIN__"].map(str::to_string));
    lines.push(ps(1, 0, "launchd", "/sbin/launchd"));
    lines.push(ps(2340, 1, "tmux", "tmux new-session -d"));
    lines.extend(panes.iter().map(|(pid, _)| ps(*pid, 2340, "zsh", "-zsh")));
    lines.extend(clients.iter().cloned());
    lines.push("__VELLIS_PS_END__".to_string());
    lines.push(REMOTE_MARK_TMUX_BEGIN.to_string());
    lines.extend(panes.iter().map(|(pid, session)| format!("{pid}\t{session}\t{ROOT}\tAlis4.local")));
    lines.extend([REMOTE_MARK_TMUX_END, REMOTE_MARK_TMUX_READ, REMOTE_MARK_ROOTS_BEGIN, "__VELLIS_ROOTS_END__", "__VELLIS_REMOTE_END__"].map(str::to_string));
    let stdout = lines.join("\n") + "\n";
    let (read, tmux) = remote_panel_read_with_panes(HOST, &stdout, NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{stdout}"));
    for (pid, session) in panes {
        assert_eq!(read.tmux_panes.get(pid).map(String::as_str), Some(*session), "test setup: the read keeps the pane's name as tmux gave it");
    }
    (Arc::new(read), tmux)
}

fn row_of_pid(read: &RemotePanelRead, pid: i32) -> &AgentRow {
    read.rows.iter().find(|r| r.pid == Some(pid)).unwrap_or_else(|| panic!("no row of pid {pid}: {:?}", read.rows))
}

fn row_of_background<'a>(read: &'a RemotePanelRead, id: &str) -> &'a AgentRow {
    let key = format!("remote:{HOST}:bg:{id}");
    read.rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("no row {key}: {:?}", read.rows))
}

/// `open_ssh_root_row` と同じ組み立て: 行を押したときの計画。
fn pressed(read: &RemotePanelRead, row: &AgentRow) -> Option<RemotePanelOpenPlan> {
    let parent_of = |pid: i32| read.parents.get(&pid).copied();
    let pane_pid = row.pid.and_then(|pid| remote_agent_pane_pid(pid, &parent_of, &read.tmux_panes));
    remote_open_plan(row, &read.sessions, pane_pid).map(|plan| read.with_raw_session(plan))
}

fn pane_plan(session: &str, pane_pid: i32) -> Option<RemotePanelOpenPlan> {
    Some(RemotePanelOpenPlan::TmuxPane { session: session.to_string(), pane_pid })
}

// ===========================================================================
// 1. ssh の root の窓: tmux の行を押したときの計画
// ===========================================================================

/// 直接動く Claude Code の行・`claude attach` の付いた Background の行・agent view の行のどれも、生の名前のセッションを開く。
/// 行に見せる名前は整えたまま。
#[test]
fn issue1143_a_press_on_a_remote_tmux_row_opens_the_session_by_its_raw_name() {
    for (raw, clean) in names() {
        let (read, _) = read_machine(
            &[interactive("direct", 2371), background(NIGHTLY_ID, "nightly")],
            &[(2361, &raw), (2362, &raw), (2363, &raw), (2364, "notes")],
            &[
                ps(2371, 2361, "claude", "claude"),
                ps(2372, 2362, "claude", &format!("claude attach {NIGHTLY_ID}")),
                ps(2373, 2363, "claude", "claude agents"),
            ],
        );

        let direct = row_of_pid(&read, 2371);
        assert!(matches!(direct.origin, Origin::Tmux { .. }), "test setup: {direct:?}");
        let tied = row_of_background(&read, NIGHTLY_ID);
        assert!(matches!(tied.origin, Origin::TmuxBackground { .. }), "test setup: {tied:?}");
        let view = row_of_pid(&read, 2373);
        assert_eq!(view.name, AGENT_VIEW_NAME, "test setup");

        for (what, row, pane_pid) in [("a claude in the pane", direct, 2361), ("a tied background", tied, 2362), ("an agent view", view, 2363)] {
            assert_eq!(shown_session(row), Some(clean.as_str()), "{what}: the row shows the cleaned name of {raw:?}");
            assert_eq!(pressed(&read, row), pane_plan(&raw, pane_pid), "{what}: a press opens the session tmux calls {raw:?}");
        }
    }
}

/// 整えた名前が同じ 2 つのセッション: 押した行のペインのある方を開く。
#[test]
fn issue1143_of_two_remote_sessions_shown_alike_a_press_opens_the_one_of_the_row() {
    let (read, _) = read_machine(
        &[interactive("in-plain", 2371), interactive("in-other", 2381), background(NIGHTLY_ID, "nightly"), background(WEEKLY_ID, "weekly")],
        &[(2361, PLAIN), (2362, ZERO_WIDTH)],
        &[
            ps(2371, 2361, "claude", "claude"),
            ps(2372, 2361, "claude", &format!("claude attach {NIGHTLY_ID}")),
            ps(2373, 2361, "claude", "claude agents"),
            ps(2381, 2362, "claude", "claude"),
            ps(2382, 2362, "claude", &format!("claude attach {WEEKLY_ID}")),
            ps(2383, 2362, "claude", "claude agents"),
        ],
    );
    for (row, raw, pane_pid) in [
        (row_of_pid(&read, 2371), PLAIN, 2361),
        (row_of_background(&read, NIGHTLY_ID), PLAIN, 2361),
        (row_of_pid(&read, 2373), PLAIN, 2361),
        (row_of_pid(&read, 2381), ZERO_WIDTH, 2362),
        (row_of_background(&read, WEEKLY_ID), ZERO_WIDTH, 2362),
        (row_of_pid(&read, 2383), ZERO_WIDTH, 2362),
    ] {
        assert_eq!(shown_session(row), Some(PLAIN), "{}: both sessions are shown as `work`", row.key);
        assert_eq!(pressed(&read, row), pane_plan(raw, pane_pid), "{}: the session of the row's own pane", row.key);
    }
}

/// 差し替えるのは、表にあるペインの `TmuxPane` だけ。
#[test]
fn issue1143_with_raw_session_leaves_an_unknown_pane_and_the_other_plans_as_they_are() {
    let (read, _) = read_machine(&[background(NIGHTLY_ID, "nightly")], &[(2361, ZERO_WIDTH)], &[]);
    let known = RemotePanelOpenPlan::TmuxPane { session: PLAIN.to_string(), pane_pid: 2361 };
    assert_eq!(Some(read.with_raw_session(known)), pane_plan(ZERO_WIDTH, 2361), "a pane of the read: the name tmux gave");
    for plan in [
        RemotePanelOpenPlan::TmuxPane { session: PLAIN.to_string(), pane_pid: 9999 },
        RemotePanelOpenPlan::Attach { id: NIGHTLY_ID.to_string(), name: PLAIN.to_string() },
        RemotePanelOpenPlan::Notice { text: PLAIN.to_string() },
    ] {
        assert_eq!(read.with_raw_session(plan.clone()), plan, "left as it is");
    }
}

/// 配線(走査): `open_ssh_root_row` は、計画を生の名前にしてから、ペインを選んでページに返す。
#[test]
fn issue1143_open_ssh_root_row_passes_its_plan_through_with_raw_session() {
    let body = fn_body(&code_of("src/commands/agent_panel.rs"), "open_ssh_root_row");
    let at = |needle: &str| body.find(needle).unwrap_or_else(|| panic!("open_ssh_root_row holds `{needle}`: {body}"));
    let raw = at(".with_raw_session(");
    assert!(at("remote_agent_pane_pid(") < at("remote_open_plan("), "the pane is found, then the plan is made");
    assert!(raw < at("RemotePanelOpenPlan::TmuxPane"), "the plan is made raw before it is taken apart");
    assert!(raw < at("remote_select_pane("), "… and before its pane is selected");
}

fn code_of(rel: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
    let src = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    src.lines().map(|line| line.split("//").next().unwrap_or_default()).collect::<Vec<_>>().join("\n")
}

fn fn_body(code: &str, name: &str) -> String {
    let start = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let end = code[start..].find("\n}").unwrap_or_else(|| panic!("`fn {name}` must end")) + start;
    code[start..end].to_string()
}

// ===========================================================================
// 1b. ssh の root の窓: 読み直したら `claude attach <id>` のペインがすでにあった
// ===========================================================================

/// 読みと、ペインを選ぶコマンドにだけ答える偽のマシン。
struct FakeMachine {
    read: (Arc<RemotePanelRead>, RemoteTmuxFacts),
    commands: Mutex<Vec<String>>,
}

impl RemoteMachine for FakeMachine {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        Ok(self.read.clone())
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.commands.lock().unwrap().push(command.to_string());
        assert!(command.starts_with("vl_pid="), "the press only selects the tied pane, it makes nothing: {command}");
        Ok("__VELLIS_TMUX_PATH__ /usr/bin/tmux\n__VELLIS_TMUX_PANE__ %3\n__VELLIS_TMUX_DONE__\n".to_string())
    }
}

fn poll_once<F: Future>(future: Pin<&mut F>) -> Poll<F::Output> {
    future.poll(&mut Context::from_waker(Waker::noop()))
}

/// `id` の行を押す(行の元の読みでは、まだどのペインからも付いていない)。答えと、選ぶコマンドの 1 行目。
fn press_background(id: &str, read: (Arc<RemotePanelRead>, RemoteTmuxFacts)) -> (AgentPanelOpen, Vec<String>) {
    let row_read = read_machine(&[background(id, "nightly")], &[(2364, "notes")], &[]).0;
    let machine = FakeMachine { read, commands: Mutex::new(Vec::new()) };
    let made = RemoteBackgroundAttaches::default();
    let answer = {
        let mut future = pin!(remote_attach_press(&machine, HOST, ROOT, id, row_read, &made, Instant::now()));
        match poll_once(future.as_mut()) {
            Poll::Ready(answer) => answer,
            Poll::Pending => panic!("the fake machine answers at once"),
        }
    };
    let selected = machine.commands.into_inner().unwrap().iter().map(|c| c.lines().next().unwrap_or_default().to_string()).collect();
    (answer, selected)
}

#[test]
fn issue1143_a_press_that_finds_the_id_attached_on_the_machine_opens_that_session_by_its_raw_name() {
    for (raw, clean) in names() {
        let read = read_machine(
            &[background(NIGHTLY_ID, "nightly")],
            &[(2361, &raw), (2364, "notes")],
            &[ps(2372, 2361, "claude", &format!("claude attach {NIGHTLY_ID}"))],
        );
        assert_eq!(shown_session(row_of_background(&read.0, NIGHTLY_ID)), Some(clean.as_str()), "the row shows the cleaned name");
        let (answer, selected) = press_background(NIGHTLY_ID, read);
        assert_eq!(answer, AgentPanelOpen::Tmux { session: raw.clone() }, "the session tmux calls {raw:?}");
        assert_eq!(selected, ["vl_pid='2361'"], "its pane is selected");
    }
}

/// 整えた名前が同じ 2 つのセッション: 選んだペインのある方の名前を返す(同じ id が両方に付いているときも)。
#[test]
fn issue1143_of_two_remote_sessions_shown_alike_the_tied_press_answers_the_one_it_selected() {
    let panes = [(2361, PLAIN), (2362, ZERO_WIDTH)];
    let attach = |pid: i32, pane: i32, id: &str| ps(pid, pane, "claude", &format!("claude attach {id}"));
    let sessions = [background(NIGHTLY_ID, "nightly"), background(WEEKLY_ID, "weekly")];

    let each = read_machine(&sessions, &panes, &[attach(2372, 2361, NIGHTLY_ID), attach(2382, 2362, WEEKLY_ID)]);
    for (id, raw, pane_pid) in [(NIGHTLY_ID, PLAIN, 2361), (WEEKLY_ID, ZERO_WIDTH, 2362)] {
        let (answer, selected) = press_background(id, each.clone());
        assert_eq!(answer, AgentPanelOpen::Tmux { session: raw.to_string() }, "{id}");
        assert_eq!(selected, [format!("vl_pid='{pane_pid}'")], "{id}");
    }

    let both = read_machine(&sessions, &panes, &[attach(2372, 2361, NIGHTLY_ID), attach(2382, 2362, NIGHTLY_ID)]);
    let (answer, selected) = press_background(NIGHTLY_ID, both);
    let raw = match selected.as_slice() {
        [one] if one == "vl_pid='2361'" => PLAIN,
        [one] if one == "vl_pid='2362'" => ZERO_WIDTH,
        other => panic!("one of the two panes is selected: {other:?}"),
    };
    assert_eq!(answer, AgentPanelOpen::Tmux { session: raw.to_string() }, "the session of the pane selected ({selected:?})");
}

// ===========================================================================
// 2. この Mac: 押したときに読み直した「付いているペイン」
// ===========================================================================

/// 一覧の Background のセッション。
fn listed(id: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(format!("{id}-0000-4000-8000-000000000000")),
        kind: Some(SessionKind::Background),
        name: Some("nightly".to_string()),
        ..Default::default()
    }
}

/// `listed(id)` の、まだどのペインにも結び付けていない行。
fn background_row(id: &str) -> AgentRow {
    let status = RowStatus::NoState;
    AgentRow {
        key: format!("bg:{id}"),
        kind: "claude",
        origin: Origin::Background { tty: None },
        display: display(&status),
        status,
        name: "nightly".to_string(),
        cwd: None,
        session_id: listed(id).session_id,
        pid: None,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

/// この Mac の 1 回の読み: `panes` と、ペイン `pane_pid` の下の `claude attach <id>`。
struct Mac {
    sessions: Vec<ClaudeSession>,
    panes: HashMap<i32, TmuxPaneTitle>,
    facts: HashMap<i32, ProcessFacts>,
    /// 取れなければ `None`(どのクライアントも同じ)。
    tty: Option<String>,
}

/// クライアントの pid はここから(macOS の pid の上限 99999 より大きく、本物のペインの pid とぶつからない)。
const FIRST_CLIENT: i32 = 900_001;

impl Mac {
    /// `clients`=(付いているペインの pid, Background の id)。
    fn new(panes: HashMap<i32, TmuxPaneTitle>, clients: &[(i32, &str)], tty: Option<&str>) -> Self {
        let process = |parent: i32, name: &str, args: &[&str]| ProcessFacts {
            parent,
            name: name.to_string(),
            args: args.iter().map(|a| a.to_string()).collect(),
            exe_path: None,
        };
        let mut facts: HashMap<i32, ProcessFacts> = panes.keys().map(|pid| (*pid, process(1, "zsh", &["-zsh"]))).collect();
        for (client, (pane_pid, id)) in (FIRST_CLIENT..).zip(clients) {
            facts.insert(client, process(*pane_pid, "2.1.346", &["claude", "attach", id]));
        }
        let ids: BTreeSet<&str> = clients.iter().map(|(_, id)| *id).collect();
        Mac { sessions: ids.into_iter().map(listed).collect(), panes, facts, tty: tty.map(str::to_string) }
    }

    fn with_input<T>(&self, read: impl FnOnce(&BackgroundClientsInput<'_>) -> T) -> T {
        let mut pids: Vec<i32> = self.facts.keys().copied().collect();
        pids.sort_unstable();
        read(&BackgroundClientsInput {
            sessions: &self.sessions,
            pids: &pids,
            facts_of: &|pid| self.facts.get(&pid).cloned(),
            tty_of: &|_| self.tty.clone(),
            cwd_of: &|_| None,
            panes: Some(&self.panes),
            home: "/Users/someone",
            now_ms: NOW,
        })
    }

    fn attached_to(&self, id: &str) -> Option<AttachedPane> {
        self.with_input(|input| tmux_pane_attached_to(id, input))
    }

    /// 結び付けた後の、`id` の行。
    fn row(&self, id: &str) -> AgentRow {
        let rows = self.with_input(|input| attach_background_clients(vec![background_row(id)], input));
        assert_eq!(rows.len(), 1, "test setup: {rows:?}");
        rows.into_iter().next().unwrap()
    }
}

fn titles(panes: &[(i32, &str)]) -> HashMap<i32, TmuxPaneTitle> {
    panes.iter().map(|(pid, session)| (*pid, TmuxPaneTitle { session_name: session.to_string(), title: "Alis4.local".to_string() })).collect()
}

#[test]
fn issue1143_the_pane_attached_to_an_id_carries_the_raw_session_name_and_the_row_the_cleaned_one() {
    for (raw, clean) in names() {
        for tty in [None, Some("ttys012")] {
            let mac = Mac::new(titles(&[(4201, &raw), (4202, "notes")]), &[(4201, NIGHTLY_ID)], tty);
            assert_eq!(
                mac.attached_to(NIGHTLY_ID),
                Some(AttachedPane { session: raw.clone(), tty: tty.map(str::to_string), pane_pid: 4201 }),
                "the name tmux gave (tty {tty:?})"
            );
            assert_eq!(shown_session(&mac.row(NIGHTLY_ID)), Some(clean.as_str()), "the row shows the cleaned name of {raw:?}");
        }
    }
}

/// 整えた名前が同じ 2 つのセッション: 答えの名前は、答えのペインのセッションの名前。両方に付いているときは、行と同じペイン。
#[test]
fn issue1143_of_two_sessions_shown_alike_the_attached_pane_names_its_own() {
    let panes = [(4201, PLAIN), (4202, ZERO_WIDTH)];
    let mac = Mac::new(titles(&panes), &[(4201, NIGHTLY_ID), (4202, WEEKLY_ID)], None);
    for (id, raw, pane_pid) in [(NIGHTLY_ID, PLAIN, 4201), (WEEKLY_ID, ZERO_WIDTH, 4202)] {
        assert_eq!(mac.attached_to(id), Some(AttachedPane { session: raw.to_string(), tty: None, pane_pid }), "{id}");
        assert_eq!(shown_session(&mac.row(id)), Some(PLAIN), "{id}: both rows show `work`");
    }

    // 同じ id が両方から付いている: 行と、押したときの読み直しが、同じペインを指す(どちらの pid が小さくても)。
    for panes in [[(4201, PLAIN), (4202, ZERO_WIDTH)], [(4201, ZERO_WIDTH), (4202, PLAIN)]] {
        let mac = Mac::new(titles(&panes), &[(4201, NIGHTLY_ID), (4202, NIGHTLY_ID)], None);
        let pane = mac.attached_to(NIGHTLY_ID).expect("attached from two panes");
        assert_eq!(pane.session, mac.panes[&pane.pane_pid].session_name, "the name of the pane answered");
        let row = mac.row(NIGHTLY_ID);
        assert!(
            matches!(&row.origin, Origin::TmuxBackground { pane_pid, session, .. } if *pane_pid == pane.pane_pid && session == PLAIN),
            "the row is at the same pane, with the cleaned name: {row:?} / {pane:?}"
        );
    }
}

/// tty が取れないとき: 押すと、付いているペインのセッション(生の名前)を開く。整えた名前の別のセッションに行かず、新しく作りもしない。
#[test]
fn issue1143_without_its_terminal_a_press_opens_the_attached_session_by_its_raw_name() {
    let server = FakeTmux::start("raw");
    let root = server.base().join("proj");
    std::fs::create_dir_all(&root).unwrap();
    let mut sessions: Vec<String> = vec![PLAIN.to_string()];
    sessions.extend(names().into_iter().map(|(raw, _)| raw));
    let pane_pids: Vec<i32> = sessions
        .iter()
        .map(|name| {
            let id = server.client.new_session(name, &root).expect("new-session");
            server.raw(&["display-message", "-p", "-t", &id, "#{pane_pid}"]).parse().expect("a pane pid")
        })
        .collect();
    let before = server.session_names();
    assert!(sessions.iter().all(|name| before.contains(name)), "test setup: tmux keeps the names as given: {before:?}");

    for (raw, pane_pid) in sessions.iter().zip(pane_pids) {
        let panes = read_pane_titles(Some(&server.client)).expect("the panes are read");
        let mac = Mac::new(panes, &[(pane_pid, NIGHTLY_ID)], None);
        let pane = mac.attached_to(NIGHTLY_ID).expect("the id is attached from that pane");
        assert_eq!((pane.pane_pid, pane.tty.as_deref()), (pane_pid, None), "test setup");
        let answer = BackgroundTmuxAttaches::default().attach(&server.client, &root, NIGHTLY_ID, &mac.sessions, Some(&pane), Instant::now());
        assert_eq!(answer.as_ref(), Ok(raw), "the session the id is attached in");
        assert_eq!(server.session_names(), before, "{raw:?}: no session was made");
    }
}

// ---------------------------------------------------------------------------
// 専用のソケットの tmux(acceptance_req109a.rs の FakeTmux と同じ作り)
// ---------------------------------------------------------------------------

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS.iter().map(PathBuf::from).find(|p| p.is_file()).expect("tmux is needed for this test (`brew install tmux`)")
}

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

/// 試験用のサーバー。シェルは PATH と HOME を一時のフォルダに替えた `/bin/sh` で、`claude` は眠るだけの台本(誤って新しいセッションが
/// 作られても、本物の claude には届かない)。Drop で kill-server と自分のソケットのファイルの削除。
struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (bin, home) = (base.join("bin"), base.join("home"));
        for d in [&bin, &home] {
            std::fs::create_dir_all(d).unwrap();
        }
        write_script(&bin.join("claude"), "#!/bin/sh\nexec /bin/sleep 600\n");
        let path = sh_quote(&format!("{}:/usr/bin:/bin", bin.display()));
        let home = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH={path} HOME={home} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH={path} HOME={home} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("issue1143-{}-{name}", std::process::id());
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell, ";", "new-session", "-d", "-s", "boot"]);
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

    fn session_names(&self) -> BTreeSet<String> {
        self.client.list_sessions().expect("list-sessions").into_iter().map(|s| s.name).collect()
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
    }
}
