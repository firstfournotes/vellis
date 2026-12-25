//! 要件110 ステージ2(リモートの行の End Session…)の見直し 2 回目(コミット 37d8a52c)の指摘 1 の受け入れテスト
//! (docs/requirements/req-110.md 契約4・5・9・AC-110-4・AC-110-7。土台のテスト= acceptance_req110e.rs〜g.rs。前からあるテストの
//! 期待は変えていない)。
//!
//! Agents の窓は前に読んだ一覧の行を渡すので、押した時には同じ pid が別の Background セッションのものになっていることがある。
//! `claude rm` は worktree も消し、戻せない。だから、押した時の読みに **同じ行** があるときだけ終わらせる。
//!
//! 本物の ssh・claude・tmux は動かさない。マシンの読みは手で書いた `REMOTE_COMMAND` の出力。コマンドは控えるだけ。
//!
//! ## 実装への契約(test-writer 2026-12-23。implementer はこれに従う)
//!
//! `src-tauri/src/agent_panel/end.rs` の `remote_end_plan`(引数と型は変えない)で、`claude rm` を含む計画
//! (`RemoveBackground`・`RemoveBackgroundThenClosePane`)は、`read.rows` に行と **同じ `key` で同じ `session_id`** の行があるときだけ作る。
//! - 行に `session_id` が無ければ `key` だけで見る。行に有って読みの行に無いのは「違う行」
//! - 無ければ `None`(= `AgentEndAnswer::Nothing`。何も動かさない)
//! - 種類(`origin`)は比べない: Agents の窓の Background の行は、読みでは tmux · Background のことがある(ステージ2 の判断 3)
//! - `claude rm` に渡す id は **その行のセッション** のもの。行に `session_id` があれば、同じ pid の別のセッションの id を選ばない
//!   (`background_session_of` は pid を先に引く。共有の関数なので変えず、渡す一覧を絞るなどで合わせる)
//! - 終わらせない行(`Refuse`)と tmux の行は今までどおり。手元の `end_plan` も変えない
//!
//! ## 判断の記録(test-writer 2026-12-23。推奨の案で書いた)
//! 1. **同じ行が無いときの答えは `None`(nothing)で、tmux の行のような 1 行にしない**: 前からの acceptance_req110e.rs の
//!    `ac110_7_a_background_not_listed_…`・`ac110_7_a_tied_row_whose_id_is_not_a_listed_background_…` が、一覧に無くなった Background の
//!    行を `None` に固定している。手元の「行が消えていたら nothing を返して取り直す」(ステージ1 の判断 16 の B)とも同じ。tmux の行の
//!    「Could not find the tmux pane of this agent.」は Background の行には当てはまらない
//! 2. **同じセッションが別の key(別の pid・pid なし)になっていても終わらせない**: 条件をそのまま当てた。取り直した行でもう一度押せば済む
//! 3. **同じ pid が 2 つのセッションに載る読み**(終わったセッションに古い pid が残り、別のセッションがその pid を使っている)でも、
//!    消すのは行のセッションだけ

use std::future::Future;
use std::sync::{Arc, Mutex};

use vellis_lib::agent_panel::end::{remote_end_plan, run_remote_end_plan_once, ssh_root_end_plan, AgentEndAnswer, EndingTargets, RemoteEndPlan};
use vellis_lib::agent_panel::remote::{remote_panel_read_with_panes, RemoteMachine, RemotePanelRead, RemoteTmuxFacts};
use vellis_lib::agents::remote::{parse_remote_output, remote_rows, RemoteFailure, RemoteRowsInput};
use vellis_lib::agents::table::{AgentRow, Origin, PaneClient};

const HOST: &str = "mini";
const ROOT: &str = "/home/someone/w/proj";
const NOW: u64 = 1_797_100_000_000;

/// `claude attach` のペイン(vellis-1)から付いている Background。
const NIGHTLY: Listed = Listed { id: "029608b3", name: "nightly", pid: Some(3101) };
/// `claude agents` のペイン(notes。題名で結ばれる)から付いている Background。
const WEEKLY: Listed = Listed { id: "5f1c2d3e", name: "weekly digest", pid: Some(3102) };
/// どのペインからも付いていない Background。
const MONTHLY: Listed = Listed { id: "7a7b7c7d", name: "monthly", pid: Some(3103) };
/// 窓の一覧にはまだ無い、別の Background(worktree を持つかもしれない)。
const OTHER: Listed = Listed { id: "b0b1b2b3", name: "release notes", pid: None };

const TMUX_SERVER: i32 = 2340;
const PANE_VELLIS: i32 = 2360;
const PANE_NOTES: i32 = 2361;
const BG_HOST: i32 = 3000;

/// `claude agents --json` の Background の 1 件。
#[derive(Clone, Copy, Debug, PartialEq)]
struct Listed {
    id: &'static str,
    name: &'static str,
    pid: Option<i32>,
}

impl Listed {
    fn at(self, pid: Option<i32>) -> Listed {
        Listed { pid, ..self }
    }

    fn sid(&self) -> String {
        format!("sid-{}", self.id)
    }

    fn json(&self) -> String {
        let pid = self.pid.map(|pid| format!(r#""pid": {pid}, "#)).unwrap_or_default();
        format!(
            r#"{{"id": "{}", {pid}"cwd": "{ROOT}", "kind": "background", "startedAt": 1796328000000, "sessionId": "{}", "name": "{}", "state": "idle"}}"#,
            self.id,
            self.sid(),
            self.name
        )
    }
}

// ===========================================================================
// helpers: 手で書いた REMOTE_COMMAND の出力(acceptance_req110e.rs と同じ形)
// ===========================================================================

fn ps(pid: i32, ppid: i32, comm: &str, args: &str) -> String {
    format!("{pid:>5} {ppid:>5} {comm:<15} {args}\n")
}

/// マシンの 1 回の出力。pid のあるセッションは Claude Code の常駐ホストの下で動いている。
fn output(sessions: &[Listed]) -> String {
    let listed: Vec<String> = sessions.iter().map(Listed::json).collect();
    let mut out = String::from("__VELLIS_REMOTE_BEGIN__\n__VELLIS_CLAUDE__ /home/someone/.local/bin/claude\n");
    out.push_str("__VELLIS_SEARCHED__ /usr/bin:/bin:/home/someone/.local/bin\n__VELLIS_HOME__ /home/someone\n__VELLIS_VERSION__ \n");
    out.push_str(&format!("__VELLIS_AGENTS_BEGIN__\n[\n{}\n]\n__VELLIS_AGENTS_END__ 0\n", listed.join(",\n")));
    out.push_str("__VELLIS_STDERR_BEGIN__\n__VELLIS_STDERR_END__\n__VELLIS_PS_BEGIN__\n");
    out.push_str(&ps(1, 0, "launchd", "/sbin/launchd"));
    out.push_str(&ps(TMUX_SERVER, 1, "tmux", "tmux new-session -d -s vellis-1"));
    out.push_str(&ps(PANE_VELLIS, TMUX_SERVER, "zsh", "-zsh"));
    out.push_str(&ps(PANE_NOTES, TMUX_SERVER, "zsh", "-zsh"));
    out.push_str(&ps(2370, PANE_VELLIS, "claude", &format!("claude attach {}", NIGHTLY.id)));
    out.push_str(&ps(2385, PANE_NOTES, "claude", "claude agents"));
    out.push_str(&ps(BG_HOST, 1, "claude bg-pty-h", "claude bg-pty-host --bg-pty-host /tmp/x.sock 200 50"));
    let mut pids: Vec<i32> = sessions.iter().filter_map(|s| s.pid).collect();
    pids.sort_unstable();
    pids.dedup();
    for pid in pids {
        out.push_str(&ps(pid, BG_HOST, "claude", "claude"));
    }
    out.push_str("__VELLIS_PS_END__\n__VELLIS_TMUX_BEGIN__\n");
    out.push_str(&format!("{PANE_VELLIS}\tvellis-1\t{ROOT}\tAlis4.local\n{PANE_NOTES}\tnotes\t{ROOT}\t✳ {}\n", WEEKLY.name));
    out.push_str("__VELLIS_TMUX_END__\n__VELLIS_TMUX_READ__\n__VELLIS_ROOTS_BEGIN__\n__VELLIS_ROOTS_END__\n__VELLIS_REMOTE_END__\n");
    out
}

/// 押した時の読み。
fn read_of(sessions: &[Listed]) -> (Arc<RemotePanelRead>, RemoteTmuxFacts) {
    let out = output(sessions);
    let (read, tmux) = remote_panel_read_with_panes(HOST, &out, NOW).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{out}"));
    (Arc::new(read), tmux)
}

/// Agents の窓の一覧の行(窓と同じ `remote_rows` で作る。tmux には結ばれない)。
fn window_rows(sessions: &[Listed]) -> Vec<AgentRow> {
    let out = output(sessions);
    let read = parse_remote_output(&out).unwrap_or_else(|e| panic!("the run must read: {e:?}\n{out}"));
    let seen = |_: &vellis_lib::agents::claude_cli::ClaudeSession| false;
    remote_rows(&RemoteRowsInput {
        host: HOST,
        sessions: &read.sessions,
        ps: &read.ps,
        completed_unread: &seen,
        home: read.home.as_deref(),
        now_ms: NOW,
    })
}

fn row_of(rows: &[AgentRow], session: Listed) -> AgentRow {
    rows.iter()
        .find(|row| row.session_id.as_deref() == Some(&session.sid()))
        .unwrap_or_else(|| panic!("no row of {session:?}: {:?}", rows.iter().map(|r| (&r.key, &r.session_id)).collect::<Vec<_>>()))
        .clone()
}

/// 窓が前に見た一覧の、そのセッションの行(Background・pid つき)。
fn shown_in_window(session: Listed) -> AgentRow {
    let row = row_of(&window_rows(&[NIGHTLY, WEEKLY, MONTHLY]), session);
    assert_eq!(row.origin, Origin::Background { tty: None }, "test setup: the window shows a Background row");
    assert_eq!(row.key, pid_key(session.pid.unwrap()), "test setup: keyed by its pid");
    assert_eq!(row.pid, session.pid, "test setup");
    row
}

fn pid_key(pid: i32) -> String {
    format!("remote:{HOST}:pid:{pid}")
}

fn remove(session: Listed) -> RemoteEndPlan {
    RemoteEndPlan::RemoveBackground { id: session.id.to_string() }
}

/// 偽のマシン: いつも同じ読みを答え、動かされたコマンドの 1 行目(`vl_id='…'`・`vl_pid='…'`)を控えるだけ。
struct Machine {
    read: (Arc<RemotePanelRead>, RemoteTmuxFacts),
    ran: Mutex<Vec<String>>,
}

impl RemoteMachine for Machine {
    async fn read(&self) -> Result<(Arc<RemotePanelRead>, RemoteTmuxFacts), RemoteFailure> {
        Ok(self.read.clone())
    }

    async fn run(&self, command: &str) -> Result<String, RemoteFailure> {
        self.ran.lock().unwrap().push(command.lines().next().unwrap_or_default().to_string());
        Ok(String::new())
    }
}

fn block_on<F: Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(future)
}

/// 押した時の読みが `now` のマシンで `row` を終わらせる: 計画も、動かすコマンドも無い(`Nothing`)。
fn assert_nothing_is_ended(row: &AgentRow, now: &[Listed], why: &str) {
    let machine = Machine { read: read_of(now), ran: Mutex::new(Vec::new()) };
    let plan = remote_end_plan(row, &machine.read.0);
    // command(`end_remote_row`)と同じ: 計画が無ければ Nothing。
    let answer = match &plan {
        Some(plan) => block_on(run_remote_end_plan_once(&machine, HOST, plan, &EndingTargets::default())),
        None => AgentEndAnswer::Nothing,
    };
    let ran = machine.ran.into_inner().unwrap();
    assert_eq!(ran, Vec::<String>::new(), "{why}: nothing runs on the machine (row {} of {:?}, plan {plan:?})", row.key, row.session_id);
    assert_eq!((plan, answer), (None, AgentEndAnswer::Nothing), "{why}");
}

// ===========================================================================
// Agents の窓の古い一覧の行
// ===========================================================================

/// 指摘 1: 窓に残った Background A の行の pid が、押した時には別の Background B のもの → B を `claude rm` しない。A が一覧から
/// 消えていても、pid なしで残っていても同じ。
#[test]
fn ac110_7h_a_pid_reused_by_another_background_session_removes_nothing() {
    for shown in [MONTHLY, NIGHTLY, WEEKLY] {
        let row = shown_in_window(shown);
        let reused = OTHER.at(shown.pid);
        assert_eq!(row_of(&read_of(&[reused]).0.rows, reused).key, row.key, "test setup: the other session has the row's key now");
        assert_nothing_is_ended(&row, &[reused], &format!("{} is gone, its pid is another session's", shown.name));
        assert_nothing_is_ended(&row, &[shown.at(None), reused], &format!("{} is listed without a pid, its pid is another session's", shown.name));
    }
}

/// 同じ key の行がもう無い(そのセッションは別の pid で動いている)→ 何も動かさない。取り直した行で押し直せる(判断 2)。
#[test]
fn ac110_7h_a_session_listed_under_another_key_is_not_ended_from_the_old_row() {
    for shown in [MONTHLY, NIGHTLY, WEEKLY] {
        let now = [shown.at(Some(3203))];
        assert_nothing_is_ended(&shown_in_window(shown), &now, &format!("{} runs as another pid", shown.name));
        let (read, _) = read_of(&now);
        assert!(remote_end_plan(&row_of(&window_rows(&now), shown), &read).is_some(), "{}: the row read again is ended", shown.name);
    }
}

/// 同じ key・同じ session_id の行があれば、今までどおり窓に見えている形(`claude rm` だけ)で終わらせる。読みでは tmux のペインから
/// 付いている行(種類が違う)でも同じ。
#[test]
fn ac110_7h_the_same_row_in_the_read_is_ended_as_the_window_shows_it() {
    let (read, _) = read_of(&[NIGHTLY, WEEKLY, MONTHLY, OTHER]);
    for shown in [MONTHLY, NIGHTLY, WEEKLY] {
        assert_eq!(remote_end_plan(&shown_in_window(shown), &read), Some(remove(shown)), "{}", shown.name);
    }
}

/// 押した時の一覧で、行のセッションと別のセッションが同じ pid に載っている → 消すのは行のセッション(並びによらない。判断 3)。
#[test]
fn ac110_7h_of_two_sessions_listed_with_the_same_pid_only_the_rows_own_is_removed() {
    let row = shown_in_window(MONTHLY);
    let twin = OTHER.at(MONTHLY.pid);
    for now in [[MONTHLY, twin], [twin, MONTHLY]] {
        assert_eq!(remote_end_plan(&row, &read_of(&now).0), Some(remove(MONTHLY)), "listed as {:?}", now.map(|s| s.name));
    }
}

/// `session_id` の無い行は key で見る。行に有って、読みの同じ key の行に無ければ、同じ行とは言えない。
#[test]
fn ac110_7h_a_row_without_a_session_id_is_looked_up_by_its_key() {
    let mut row = shown_in_window(MONTHLY);
    row.session_id = None;
    let (read, _) = read_of(&[MONTHLY, OTHER]);
    assert_eq!(remote_end_plan(&row, &read), Some(remove(MONTHLY)), "its key is listed");

    // 一覧(sessions)には同じ pid があるが、その key の行は無い(プロセスはもう居ない)。
    let mut gone = (*read).clone();
    gone.rows.retain(|listed| listed.key != row.key);
    assert_eq!(remote_end_plan(&row, &gone), None, "no row of its key");

    let mut unnamed = (*read).clone();
    for listed in unnamed.rows.iter_mut().filter(|listed| listed.key == row.key) {
        listed.session_id = None;
    }
    assert_eq!(remote_end_plan(&shown_in_window(MONTHLY), &unnamed), None, "the listed row does not tell its session");
}

// ===========================================================================
// tmux · Background の行(`claude attach` のペイン・`claude agents` のペイン)と、ssh の root の窓
// ===========================================================================

/// ペインから付いた Background の行(両方の種類)も同じ条件: 読みに同じ key・同じ session_id の行が無ければ、Background も消さず
/// ペインも閉じない。
#[test]
fn ac110_7h_a_background_row_tied_to_a_pane_follows_the_same_condition() {
    let (earlier, _) = read_of(&[NIGHTLY, WEEKLY, MONTHLY]);
    for (shown, client) in [(NIGHTLY, PaneClient::Attach), (WEEKLY, PaneClient::AgentView)] {
        let row = row_of(&earlier.rows, shown);
        assert!(matches!(&row.origin, Origin::TmuxBackground { client: c, .. } if *c == client), "test setup: {:?}", row.origin);
        let reused = OTHER.at(shown.pid);
        assert_nothing_is_ended(&row, &[reused], &format!("{} is gone", shown.name));
        assert_nothing_is_ended(&row, &[shown.at(None), reused], &format!("{}'s pid is another session's", shown.name));
        assert_nothing_is_ended(&row, &[shown.at(Some(3203))], &format!("{} runs as another pid", shown.name));
    }
}

/// ssh の root の窓は行と読みが同じなので、今までどおり(緑のまま守る)。pid のある行も無い行も。
#[test]
fn ac110_7h_the_rows_of_an_ssh_roots_window_are_planned_as_before() {
    for pids in [true, false] {
        let now = [NIGHTLY, WEEKLY, MONTHLY].map(|s| if pids { s } else { s.at(None) });
        let (read, _) = read_of(&now);
        let planned = |session: Listed| ssh_root_end_plan(HOST, Ok(Some((read.clone(), row_of(&read.rows, session)))));
        let then_close = RemoteEndPlan::RemoveBackgroundThenClosePane { id: NIGHTLY.id.to_string(), pane_pid: PANE_VELLIS };
        assert_eq!(planned(NIGHTLY), Some(then_close), "with pids: {pids}");
        assert_eq!(planned(WEEKLY), Some(remove(WEEKLY)), "with pids: {pids}");
        assert_eq!(planned(MONTHLY), Some(remove(MONTHLY)), "with pids: {pids}");
    }
}
