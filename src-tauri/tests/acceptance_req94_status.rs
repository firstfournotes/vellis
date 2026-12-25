//! 要件94 段階1(Agents の窓)の受け入れテスト — 状態の取り方・見分け方・一覧の並び・定期の実行・失敗の文言(Rust の純関数と実プロセス)。
//! docs/requirements/req-94.md 契約3〜6・10・11。公開の形は docs/requirements/req-94-interfaces.md §1.1〜1.5(implementer はこれに従う)。
//!
//! 判定するもの:
//! - AC-94-3: `parse_agents_json` が実機の形の JSON(fixtures/req94/agents-*.json)から決まった項目を取り出し、知らない項目を無視し、知らない値を Unknown にする
//! - AC-94-3a(Rust 側): 子の記録の数(契約6)・シェルに戻ったときの寿命(`prune_transient_records`)
//! - AC-94-4: 状態の対応(契約6 の表)・並び(契約5)・完了の既読は「タブが表で窓が前面」のときだけ
//! - AC-94-5(2026-12-06 改め): pid の親たどり `place_of` が契約4 の順で**最初に当たった場所**を返す(親の表を差し替えた純関数+実際のプロセスで 1 本):
//!   Vellis のシェル(セッション番号とラベル付き)・tmux・`.app` の名前(入れ子はいちばん外・`Claude.app` → "Claude app")・常駐のホストの下は Background・
//!   どれにも当たらなければ Other・循環でも止まる。Vellis の行**だけ**が 7501 の記録と 1 行にまとまる。死んだ pid は出ない・pid の無い行は Background・
//!   Claude のアプリの中の agents に無い `claude` は `? Unknown` で足す(agents に同じ pid があれば足さない・親が claude なら足さない・ほかの場所では足さない)・
//!   前面のプロセスがシェルに戻ると working / blocked が消える
//! - AC-94-14(2026-12-06): 組を作る純関数 `group_by_place` / `machines_of`: This Mac はいつも 1 つ・Vellis 先頭・Background 最後・残りは名前の順・
//!   0 件の組は無い・見出しの数(rows.len())と待ちの数・JSON の形(TS の写しと同じ綴り)
//! - AC-94-6: 定期の実行の判断(2 秒 / 5 秒 / 止める / 前が終わる前に始めない)・上限を超えた実行は終わらせて失敗にする(実プロセス)
//! - AC-94-11: `claude` が無い・終了コードが 0 でない・JSON が読めない、の 3 つの文言。一覧は作り上げない(直前のものを古いとして残す)
//!
//! ## 赤の源
//! 2026-12-06 の改めの前の実装には `process::Place` / `place_of` / `ProcessFacts`・`table::PlaceKind` / `group_by_place` / `machines_of`・
//! `Origin::Vellis / Tmux / App / Background / Other`・`AgentsSnapshot.machines` が無く、`merge_rows` は組の 2 つ組を返すので、コンパイルで赤。
//! ほかの統合テストのバイナリは巻き込まない(ファイルを分けている)。
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - 実プロセスの 1 本は `sh -c 'sleep 30 & echo $!; wait'` で、sh の pid を「シェル」に、`$!` の sleep を「その中で動く claude」に見立てる。
//!   このテストのプロセス自身は sh の子孫でないので Vellis にならない(陽性・陰性の両方を同じ木で見る)
//! - 上限超えの判定は、`timeout` を引数に取る `run_agents_json` に 300 ms を渡し、5 秒寝る偽の `claude`(シェルスクリプト)で見る。
//!   5 秒の既定値そのものは定数 `AGENTS_COMMAND_TIMEOUT` で固定する(テストを 5 秒待たせない)
//! - `completed_unread` の判断(busy → idle)は `merge_rows` の外に置いて関数で渡す(前回の状態の記憶は呼ぶ側の持ち物。純関数のまま試せる)
//!
//! ## 判断の記録(test-writer 2026-12-06・定義の改め。正本=req-94-interfaces.md §6)
//! - 親たどりの材料は `ProcessFacts`(親・名前・argv・実行ファイルのパス)を返す 1 本の関数。常駐のホストは argv[1..] の `bg-pty-host` / `bg-spare` で、
//!   `.app` は実行ファイルのパスで見分けるため。実機の木(2026-12-06 に見た tmux・iTerm・常駐の 3 本)を `machine()` の表に写した
//! - 組の名前の順は大文字小文字を区別しない(推奨。"iTerm" が "Other" より前)。契約5 は「名前の順」とだけ書く
//! - このテストのプロセス自身の場所は実行する端末で変わる(iTerm → App・tmux → Tmux・Vellis のターミナル → App{"Vellis"}=見立てのシェルの表に無いので)。
//!   実プロセスの 1 本では「Vellis でないこと」だけを固定する

use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::{
    failure_message, find_in_path, parse_agents_json, run_agents_json, AgentsFailure, BackgroundState,
    ClaudeSession, SessionKind, SessionStatus, WaitingFor, AGENTS_ARGS, CLAUDE_EXECUTABLE,
};
use vellis_lib::agents::poll::{poll_decision, should_search_again, PollContext, PollDecision};
use vellis_lib::agents::process::{
    all_pids, app_name_of_path, cwd_of, facts_of, pid_alive, place_of, ppid_of, Place, ProcessFacts, TerminalShell,
    BACKGROUND_HOST_ARGS, MAX_WALK_DEPTH,
};
use vellis_lib::agents::program_status::{
    active_child_count, prune_transient_records, root_record, BlockedKind, ProgramStatusRecord, RecordState,
};
use vellis_lib::agents::table::{
    apply_failure, becomes_read, completion_from_transition, display, display_name, effective_status,
    group_by_place, machines_of, merge_rows, rank, sanitize_untrusted_text, shorten_home, shorten_msg, sort_rows,
    status_from_record, status_from_session, waiting_count, AgentRow, AgentsSnapshot, MachineGroup, MergeInput,
    Origin, PlaceGroup, PlaceKind, RowStatus, StatusDisplay, TerminalRecords, THIS_MAC,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::agents::{
    AGENTS_COMMAND_TIMEOUT, CLAUDE_NOT_FOUND_MESSAGE, POLL_INTERVAL_HIDDEN, POLL_INTERVAL_SHOWN,
    SESSIONS_UNREADABLE_MESSAGE,
};
use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture(name: &str) -> String {
    let path = manifest_dir().join("tests/fixtures/req94").join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn record(id: Option<&str>, state: RecordState, kind: Option<BlockedKind>, changed_at_ms: u64) -> ProgramStatusRecord {
    ProgramStatusRecord {
        id: id.map(str::to_string),
        state,
        kind,
        progress: None,
        app: Some("claude-code".into()),
        title: None,
        msg: None,
        changed_at_ms,
    }
}

fn session(pid: Option<i32>, name: &str, status: Option<SessionStatus>) -> ClaudeSession {
    ClaudeSession {
        id: Some(format!("id-{name}")),
        session_id: Some(format!("sid-{name}")),
        pid,
        cwd: Some(format!("/Users/someone/work/{name}")),
        kind: Some(if pid.is_some() { SessionKind::Interactive } else { SessionKind::Background }),
        name: Some(name.to_string()),
        started_at_ms: Some(1_796_328_000_000),
        status,
        waiting_for: None,
        state: None,
    }
}

/// 親たどりの材料(親の表を差し替える)。`args` は argv[0] = name。
fn facts(parent: i32, name: &str) -> ProcessFacts {
    ProcessFacts { parent, name: name.to_string(), args: vec![name.to_string()], exe_path: None }
}
fn facts_exe(parent: i32, name: &str, exe: &str) -> ProcessFacts {
    ProcessFacts { exe_path: Some(exe.to_string()), ..facts(parent, name) }
}
fn facts_args(parent: i32, name: &str, args: &[&str]) -> ProcessFacts {
    ProcessFacts { args: args.iter().map(|s| s.to_string()).collect(), ..facts(parent, name) }
}
fn facts_table(rows: Vec<(i32, ProcessFacts)>) -> impl Fn(i32) -> Option<ProcessFacts> {
    let map: HashMap<i32, ProcessFacts> = rows.into_iter().collect();
    move |pid| map.get(&pid).cloned()
}

const VELLIS_APP: &str = "/Applications/Vellis.app/Contents/MacOS/vellis";
const ITERM_APP: &str = "/Applications/iTerm.app/Contents/MacOS/iTermServer";
const CLAUDE_APP: &str = "/Applications/Claude.app/Contents/MacOS/Claude";
const CLAUDE_HELPER: &str = "/Applications/Claude.app/Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper";
const CLAUDE_APP_CLI: &str = "/Users/someone/Library/Application Support/Claude/claude-code/2.1.335/claude";
const TERMINAL_APP: &str = "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal";

/// 2026-12-06 に実機で見た木(req-94.md「周回0 で確かめること」の改めの分)を 1 つの表に写したもの:
/// - Vellis: 100 vellis(Vellis.app)← 1000 zsh(main のシェル)← 1500 claude ← 1501 node; 100 ← 2000 zsh(vellis-1 のシェル)← 2500 claude
/// - tmux:   300 tmux(サーバー・親は launchd)← 400 zsh ← 500 claude
/// - iTerm:  600 iTermServer(iTerm.app)← 610 login ← 620 zsh ← 630 claude ← 631 claude(agents に無い子)
/// - Claude app: 700 Claude(Claude.app)← 710 Claude Helper(入れ子の Helper.app)← 720 claude(agents に無い)← 721 claude bg-pty-host ← 722 claude bg-spare;
///               710 ← 730 node(claude でない); 710 ← 740 claude(p_comm は版の番号 "2.1.337"・argv[0] "claude")← 741(argv[0] "claude bg-pty-host" の 1 文字列)← 742("claude bg-spare")
/// - iTerm にも 620 ← 640 claude(p_comm は版の番号)
/// - Terminal: 800 Terminal(Terminal.app)← 810 login ← 820 zsh ← 830 claude
/// - Other:  900 sshd(launchd の子)← 910 zsh ← 920 claude
fn machine() -> impl Fn(i32) -> Option<ProcessFacts> {
    facts_table(vec![
        (100, facts_exe(1, "vellis", VELLIS_APP)),
        (1000, facts_exe(100, "zsh", "/bin/zsh")),
        (1500, facts_exe(1000, "claude", "/Users/someone/.local/bin/claude")),
        (1501, facts_exe(1500, "node", "/opt/homebrew/bin/node")),
        (2000, facts_exe(100, "zsh", "/bin/zsh")),
        (2500, facts_exe(2000, "claude", "/Users/someone/.local/bin/claude")),
        (300, facts_exe(1, "tmux", "/opt/homebrew/bin/tmux")),
        (400, facts_exe(300, "zsh", "/bin/zsh")),
        (500, facts_exe(400, "claude", "/Users/someone/.local/bin/claude")),
        (600, facts_exe(1, "iTermServer", ITERM_APP)),
        (610, facts_exe(600, "login", "/usr/bin/login")),
        (620, facts_exe(610, "zsh", "/bin/zsh")),
        (630, facts_exe(620, "claude", "/Users/someone/.local/bin/claude")),
        (631, facts_exe(630, "claude", "/Users/someone/.local/bin/claude")),
        (700, facts_exe(1, "Claude", CLAUDE_APP)),
        (710, facts_exe(700, "Claude Helper", CLAUDE_HELPER)),
        (720, facts_exe(710, "claude", CLAUDE_APP_CLI)),
        (721, ProcessFacts { exe_path: Some(CLAUDE_APP_CLI.into()), ..facts_args(720, "claude", &["claude", "bg-pty-host"]) }),
        (722, ProcessFacts { exe_path: Some(CLAUDE_APP_CLI.into()), ..facts_args(721, "claude", &["claude", "bg-spare"]) }),
        (730, facts_exe(710, "node", "/opt/homebrew/bin/node")),
        // The real claude (2026-12-06, implementer's finding): p_comm is the version number, argv[0] is "claude";
        // the resident hosts have argv[0] as ONE string "claude bg-pty-host" / "claude bg-spare".
        (740, ProcessFacts { exe_path: Some(CLAUDE_APP_CLI.into()), ..facts_args(710, "2.1.337", &["claude"]) }),
        (741, ProcessFacts { exe_path: Some(CLAUDE_APP_CLI.into()), ..facts_args(740, "2.1.337", &["claude bg-pty-host"]) }),
        (742, ProcessFacts { exe_path: Some(CLAUDE_APP_CLI.into()), ..facts_args(741, "2.1.337", &["claude bg-spare"]) }),
        (640, ProcessFacts { exe_path: Some("/Users/someone/.local/bin/claude".into()), ..facts_args(620, "2.1.337", &["claude"]) }),
        (800, facts_exe(1, "Terminal", TERMINAL_APP)),
        (810, facts_exe(800, "login", "/usr/bin/login")),
        (820, facts_exe(810, "zsh", "/bin/zsh")),
        (830, facts_exe(820, "claude", "/Users/someone/.local/bin/claude")),
        (900, facts_exe(1, "sshd", "/usr/sbin/sshd")),
        (910, facts_exe(900, "zsh", "/bin/zsh")),
        (920, facts_exe(910, "claude", "/Users/someone/.local/bin/claude")),
    ])
}

fn shells() -> Vec<TerminalShell> {
    vec![
        TerminalShell { session_id: 1, label: "main".into(), shell_pid: 1000 },
        TerminalShell { session_id: 2, label: "vellis-1".into(), shell_pid: 2000 },
    ]
}

fn no_tty(_: i32) -> Option<String> {
    None
}
fn no_cwd(_: i32) -> Option<String> {
    None
}
fn all_alive(_: i32) -> bool {
    true
}
fn never_completed(_: &ClaudeSession) -> bool {
    false
}

/// `machine()` の木・tty 無し・プロセスの一覧は空(Claude のアプリの補いは入らない)。
fn merge<'a>(sessions: &'a [ClaudeSession], terminals: &'a [TerminalRecords], alive: &'a dyn Fn(i32) -> bool) -> Vec<AgentRow> {
    let shells = shells();
    let facts_of = machine();
    merge_rows(&MergeInput {
        sessions,
        terminals,
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive,
        tty_of: &no_tty,
        cwd_of: &no_cwd,
        pids: &[],
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    })
}

fn find_pid(rows: &[AgentRow], pid: i32) -> &AgentRow {
    rows.iter().find(|r| r.pid == Some(pid)).unwrap_or_else(|| panic!("no row for pid {pid}: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>()))
}

fn app(name: &str) -> Place {
    Place::App { name: name.to_string() }
}

/// 組分けのテストの行(状態と場所と時刻だけが要る)。
fn plain_row(key: &str, origin: Origin, status: RowStatus, changed_at_ms: u64) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: None,
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        // 要件94 段階2b(承認済みの書き換え 4): root の欄を足すだけ。
        root: None,
    }
}

fn vellis_origin(session_id: u32) -> Origin {
    Origin::Vellis { session_id, label: "main".into(), root_name: "work".into(), tab_title: format!("Terminal {session_id}") }
}

fn titles(groups: &[PlaceGroup]) -> Vec<&str> {
    groups.iter().map(|g| g.title.as_str()).collect()
}

fn sh_spec(cwd: &Path) -> SpawnSpec {
    SpawnSpec {
        program: PathBuf::from("/bin/sh"),
        args: vec![],
        cwd: cwd.to_path_buf(),
        env: vec![("PATH".into(), "/usr/bin:/bin".into()), ("TERM".into(), "dumb".into())],
        cols: 80,
        rows: 24,
    }
}

// ---------------------------------------------------------------------------
// AC-94-3 — parse_agents_json(契約3 外)
// ---------------------------------------------------------------------------

/// 1. 実機の形(周回0 の run1 の `after-start`)から決まった項目を取り出す。
#[test]
fn ac94_3_parses_an_idle_interactive_session_from_the_real_shape() {
    let rows = parse_agents_json(&fixture("agents-idle.json")).expect("a JSON array parses");
    assert_eq!(rows.len(), 1);
    let s = &rows[0];
    assert_eq!(s.pid, Some(60890));
    assert_eq!(s.cwd.as_deref(), Some("/Users/someone/work/project"));
    assert_eq!(s.kind, Some(SessionKind::Interactive));
    assert_eq!(s.started_at_ms, Some(1_796_328_191_627));
    assert_eq!(s.session_id.as_deref(), Some("6ee1d7c9-6034-4180-8db9-0701bff08131"));
    assert_eq!(s.name.as_deref(), Some("project-eb"));
    assert_eq!(s.status, Some(SessionStatus::Idle));
    assert_eq!(s.waiting_for, None);
    assert_eq!(s.state, None, "an interactive session carries no background state");
    assert_eq!(s.id, None, "run1 had no `id` field; absent stays None");
}

/// 2. 許可待ちと質問待ち(周回0 で実際に埋まった `waitingFor`)。
#[test]
fn ac94_3_parses_waiting_for_permission_and_input() {
    let perm = parse_agents_json(&fixture("agents-waiting-permission.json")).unwrap();
    assert_eq!(perm[0].status, Some(SessionStatus::Waiting));
    assert_eq!(perm[0].waiting_for, Some(WaitingFor::PermissionPrompt));
    let question = parse_agents_json(&fixture("agents-waiting-question.json")).unwrap();
    assert_eq!(question[0].status, Some(SessionStatus::Waiting));
    assert_eq!(question[0].waiting_for, Some(WaitingFor::InputNeeded));
}

/// 3. 知らない項目は無視、知らない値は Unknown(文字はそのまま)、型の合わない値は None、オブジェクトでない要素は飛ばす。
#[test]
fn ac94_3_unknown_fields_are_ignored_and_unknown_values_become_unknown() {
    let rows = parse_agents_json(&fixture("agents-mixed.json")).expect("the mixed fixture parses");
    assert_eq!(rows.len(), 6, "the two non-object entries (a string and a number) are skipped");
    assert_eq!(rows[0].status, Some(SessionStatus::Busy), "futureField is ignored");
    assert_eq!(rows[0].id.as_deref(), Some("s1"));
    assert_eq!(rows[1].waiting_for, Some(WaitingFor::PermissionPrompt));
    // background without pid
    assert_eq!(rows[2].pid, None);
    assert_eq!(rows[2].kind, Some(SessionKind::Background));
    assert_eq!(rows[2].state, Some(BackgroundState::Blocked));
    assert_eq!(rows[2].status, None);
    // background with pid and both fields
    assert_eq!(rows[3].pid, Some(4104));
    assert_eq!(rows[3].state, Some(BackgroundState::Working));
    assert_eq!(rows[3].status, Some(SessionStatus::Busy));
    // unknown status / waitingFor keep their spelling
    assert_eq!(rows[4].status, Some(SessionStatus::Unknown("daydreaming".into())));
    assert_eq!(rows[4].waiting_for, Some(WaitingFor::Unknown("coffee break".into())));
    assert_eq!(rows[4].name, None, "no name in the JSON → None (the display falls back to the cwd)");
    // wrong types → None; unknown kind / state keep their spelling
    assert_eq!(rows[5].pid, None, "a string pid is not a pid");
    assert_eq!(rows[5].started_at_ms, None, "a string startedAt is not a time");
    assert_eq!(rows[5].kind, Some(SessionKind::Unknown("mysterious".into())));
    assert_eq!(rows[5].state, Some(BackgroundState::Unknown("levitating".into())));
}

/// 4. 配列でない・JSON でない → Err。空の配列 → 空。
#[test]
fn ac94_3_non_array_or_non_json_is_an_error() {
    assert!(parse_agents_json("{\"sessions\": []}").is_err(), "an object is not the agents list");
    assert!(parse_agents_json("not json at all").is_err());
    assert!(parse_agents_json("").is_err());
    assert_eq!(parse_agents_json("[]").unwrap(), vec![]);
}

/// 5. 実行ファイルは `claude`、引数は `agents --json`(`--all` は付けない=契約2)。
#[test]
fn ac94_3_the_command_line_is_claude_agents_json_without_all() {
    assert_eq!(CLAUDE_EXECUTABLE, "claude");
    assert_eq!(AGENTS_ARGS, &["agents", "--json"]);
    assert!(!AGENTS_ARGS.contains(&"--all"));
}

/// 6. `find_in_path` は PATH を前から見て最初の実行できるものを返す(空の要素は飛ばす・無ければ None)。
#[test]
fn ac94_3_find_in_path_takes_the_first_executable_candidate() {
    let dir = tempfile::tempdir().unwrap();
    let a = dir.path().join("a");
    let b = dir.path().join("b");
    std::fs::create_dir_all(&a).unwrap();
    std::fs::create_dir_all(&b).unwrap();
    std::fs::write(a.join("claude"), "#!/bin/sh\n").unwrap();
    std::fs::write(b.join("claude"), "#!/bin/sh\n").unwrap();
    let only_b_executable = |p: &Path| p.starts_with(&b) && p.exists();
    let path_var = format!("{}::{}", a.display(), b.display());
    assert_eq!(find_in_path(&path_var, "claude", &only_b_executable), Some(b.join("claude")));
    let both = |p: &Path| p.exists();
    assert_eq!(find_in_path(&path_var, "claude", &both), Some(a.join("claude")), "the first directory wins");
    assert_eq!(find_in_path(&path_var, "codex", &both), None);
    assert_eq!(find_in_path("", "claude", &both), None);
}

// ---------------------------------------------------------------------------
// AC-94-3a(Rust 側)— 子の記録の数・寿命
// ---------------------------------------------------------------------------

/// 7. 子の記録は working / blocked のものだけ数える(契約6)。根は数えない。
#[test]
fn ac94_3a_active_children_counts_only_working_and_blocked_children() {
    let records = vec![
        record(None, RecordState::Working, None, 10),
        record(Some("a"), RecordState::Working, None, 11),
        record(Some("b"), RecordState::Blocked, Some(BlockedKind::Permission), 12),
        record(Some("c"), RecordState::Done, None, 13),
        record(Some("d"), RecordState::Idle, None, 14),
        record(Some("e"), RecordState::Error, None, 15),
        record(Some("a/child"), RecordState::Working, None, 16),
    ];
    assert_eq!(active_child_count(&records), 3, "a, b and a/child");
    assert_eq!(active_child_count(&[record(None, RecordState::Working, None, 1)]), 0, "the root is not a child");
    assert_eq!(active_child_count(&[]), 0);
    assert_eq!(root_record(&records).map(|r| r.state.clone()), Some(RecordState::Working));
    assert!(root_record(&records[1..]).is_none());
}

/// 8. シェルに戻った / シェルが終わった寿命: working と blocked が消え、done / error / idle は残る(根も子も)。
#[test]
fn ac94_3a_pruning_drops_working_and_blocked_but_keeps_done_error_idle() {
    let mut records = vec![
        record(None, RecordState::Blocked, Some(BlockedKind::Permission), 1),
        record(Some("a"), RecordState::Working, None, 2),
        record(Some("b"), RecordState::Done, None, 3),
        record(Some("c"), RecordState::Error, None, 4),
        record(Some("d"), RecordState::Idle, None, 5),
    ];
    prune_transient_records(&mut records);
    let ids: Vec<Option<&str>> = records.iter().map(|r| r.id.as_deref()).collect();
    assert_eq!(ids, vec![Some("b"), Some("c"), Some("d")]);

    let mut done_root = vec![record(None, RecordState::Done, None, 1)];
    prune_transient_records(&mut done_root);
    assert_eq!(done_root.len(), 1, "a done root survives the shell's return");

    let mut killed = vec![record(None, RecordState::Blocked, Some(BlockedKind::Permission), 1)];
    prune_transient_records(&mut killed);
    assert!(killed.is_empty(), "周回0: kill -9 leaves a blocked root; the shell's return removes it");
}

// ---------------------------------------------------------------------------
// AC-94-4 — 状態の対応(契約6)・並び(契約5)・既読
// ---------------------------------------------------------------------------

/// 9. 契約6 の表: 記号と文字(色だけに頼らない)。
#[test]
fn ac94_4_display_follows_the_table_of_contract_6() {
    let d = |s: RowStatus| {
        let v = display(&s);
        (v.symbol, v.label, v.detail)
    };
    assert_eq!(d(RowStatus::NeedsPermission), ("◆", "Needs permission", None));
    assert_eq!(d(RowStatus::NeedsAnswer), ("◆", "Needs an answer", None));
    assert_eq!(d(RowStatus::SignInRequired), ("◆", "Sign-in required", None));
    assert_eq!(d(RowStatus::NeedsYou(None)), ("◆", "Needs you", None));
    assert_eq!(d(RowStatus::NeedsYou(Some("worker request".into()))), ("◆", "Needs you", Some("worker request".into())));
    assert_eq!(d(RowStatus::Working(None)), ("●", "Working", None));
    assert_eq!(d(RowStatus::Working(Some(40))), ("●", "Working", Some("40%".into())));
    assert_eq!(d(RowStatus::Done), ("✓", "Done", None));
    assert_eq!(d(RowStatus::Error(None)), ("✕", "Error", None));
    assert_eq!(d(RowStatus::Error(Some("rsync failed".into()))), ("✕", "Error", Some("rsync failed".into())));
    assert_eq!(d(RowStatus::Idle), ("○", "Idle", None));
    assert_eq!(d(RowStatus::Unknown(None)), ("?", "Unknown", None));
    assert_eq!(d(RowStatus::Unknown(Some("daydreaming".into()))), ("?", "Unknown", Some("daydreaming".into())));
}

/// 10. 7501 の根の記録 → 状態(blocked の kind・working の progress・done の既読・error の msg)。
#[test]
fn ac94_4_status_from_a_program_status_record() {
    let blocked = |kind| record(None, RecordState::Blocked, kind, 1);
    assert_eq!(status_from_record(&blocked(Some(BlockedKind::Permission)), false), RowStatus::NeedsPermission);
    assert_eq!(status_from_record(&blocked(Some(BlockedKind::Question)), false), RowStatus::NeedsAnswer);
    assert_eq!(status_from_record(&blocked(Some(BlockedKind::Auth)), false), RowStatus::SignInRequired);
    assert_eq!(status_from_record(&blocked(None), false), RowStatus::NeedsYou(None));
    let mut working = record(None, RecordState::Working, None, 1);
    assert_eq!(status_from_record(&working, false), RowStatus::Working(None));
    working.progress = Some(40);
    assert_eq!(status_from_record(&working, false), RowStatus::Working(Some(40)));
    let done = record(None, RecordState::Done, None, 1);
    assert_eq!(status_from_record(&done, false), RowStatus::Done, "unread completion");
    assert_eq!(status_from_record(&done, true), RowStatus::Idle, "a read completion is idle (契約5 (c-3))");
    let mut error = record(None, RecordState::Error, None, 1);
    error.msg = Some("rsync failed".into());
    assert_eq!(status_from_record(&error, false), RowStatus::Error(Some("rsync failed".into())));
    assert_eq!(status_from_record(&error, true), RowStatus::Error(Some("rsync failed".into())), "an error stays visible until replaced");
    assert_eq!(status_from_record(&record(None, RecordState::Idle, None, 1), false), RowStatus::Idle);
}

/// 11. `claude agents --json` の 1 件 → 状態(waitingFor の対応・busy・idle・background の state・知らない値)。
#[test]
fn ac94_4_status_from_a_claude_session() {
    let mut s = session(Some(1), "x", Some(SessionStatus::Waiting));
    s.waiting_for = Some(WaitingFor::PermissionPrompt);
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsPermission);
    s.waiting_for = Some(WaitingFor::InputNeeded);
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsAnswer);
    s.waiting_for = Some(WaitingFor::DialogOpen);
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsAnswer);
    s.waiting_for = Some(WaitingFor::SandboxRequest);
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsYou(Some("sandbox request".into())));
    s.waiting_for = Some(WaitingFor::WorkerRequest);
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsYou(Some("worker request".into())));
    s.waiting_for = Some(WaitingFor::Unknown("coffee break".into()));
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsYou(Some("coffee break".into())), "an unknown waitingFor is shown as is");
    s.waiting_for = None;
    assert_eq!(status_from_session(&s, false), RowStatus::NeedsYou(None));

    assert_eq!(status_from_session(&session(Some(1), "x", Some(SessionStatus::Busy)), false), RowStatus::Working(None));
    assert_eq!(status_from_session(&session(Some(1), "x", Some(SessionStatus::Idle)), false), RowStatus::Idle);
    assert_eq!(status_from_session(&session(Some(1), "x", Some(SessionStatus::Idle)), true), RowStatus::Done, "busy → idle, not yet seen");
    assert_eq!(
        status_from_session(&session(Some(1), "x", Some(SessionStatus::Unknown("daydreaming".into()))), false),
        RowStatus::Unknown(Some("daydreaming".into()))
    );

    let bg = |state: BackgroundState| {
        let mut s = session(None, "bg", None);
        s.state = Some(state);
        s
    };
    assert_eq!(status_from_session(&bg(BackgroundState::Working), false), RowStatus::Working(None));
    assert_eq!(status_from_session(&bg(BackgroundState::Blocked), false), RowStatus::NeedsYou(None));
    assert_eq!(status_from_session(&bg(BackgroundState::Done), true), RowStatus::Done);
    assert_eq!(status_from_session(&bg(BackgroundState::Done), false), RowStatus::Idle);
    assert_eq!(status_from_session(&bg(BackgroundState::Failed), false), RowStatus::Error(None));
    assert_eq!(status_from_session(&bg(BackgroundState::Stopped), false), RowStatus::Idle);
    assert_eq!(status_from_session(&bg(BackgroundState::Unknown("levitating".into())), false), RowStatus::Unknown(Some("levitating".into())));
    assert_eq!(status_from_session(&session(None, "nothing", None), false), RowStatus::Unknown(None), "no status and no state is unknown, never made up");
}

/// 12. 並び: 待ち → 作業中 → 完了(未読)→ 待機 → 不明。同じ組は状態が変わった時刻の新しい順。
#[test]
fn ac94_4_rank_and_sort_follow_contract_5() {
    assert_eq!(rank(&RowStatus::NeedsPermission), 0);
    assert_eq!(rank(&RowStatus::NeedsAnswer), 0);
    assert_eq!(rank(&RowStatus::SignInRequired), 0);
    assert_eq!(rank(&RowStatus::NeedsYou(None)), 0);
    assert_eq!(rank(&RowStatus::Working(None)), 1);
    assert_eq!(rank(&RowStatus::Done), 2);
    assert_eq!(rank(&RowStatus::Error(None)), 2, "an error is a finished piece of work the user has not seen");
    assert_eq!(rank(&RowStatus::Idle), 3);
    assert_eq!(rank(&RowStatus::Unknown(None)), 4);

    let sessions = vec![
        session(Some(11), "idle-new", Some(SessionStatus::Idle)),
        session(Some(12), "busy-old", Some(SessionStatus::Busy)),
        session(Some(13), "waiting", Some(SessionStatus::Waiting)),
        session(Some(14), "busy-new", Some(SessionStatus::Busy)),
        session(Some(15), "unknown", Some(SessionStatus::Unknown("zzz".into()))),
    ];
    let mut rows = merge(&sessions, &[], &all_alive);
    assert_eq!(rows.len(), 5);
    // changed_at is the merge's now for a first sighting; push distinct times to check the tie-break.
    for row in rows.iter_mut() {
        row.changed_at_ms = match row.name.as_str() {
            "busy-old" => 100,
            "busy-new" => 200,
            "idle-new" => 300,
            _ => 150,
        };
    }
    sort_rows(&mut rows);
    let names: Vec<&str> = rows.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, vec!["waiting", "busy-new", "busy-old", "idle-new", "unknown"]);
}

/// 13. 完了の既読: タブが表で窓が前面のときだけ。busy → idle の変化だけが「完了(未読)」。
#[test]
fn ac94_4_completion_is_read_only_when_the_tab_is_shown_in_the_front_window() {
    assert!(becomes_read(true, true));
    assert!(!becomes_read(true, false), "the tab is shown but the window is behind");
    assert!(!becomes_read(false, true), "the window is in front but another tab is shown");
    assert!(!becomes_read(false, false));

    assert!(completion_from_transition(Some(&SessionStatus::Busy), Some(&SessionStatus::Idle)));
    assert!(!completion_from_transition(Some(&SessionStatus::Idle), Some(&SessionStatus::Idle)));
    assert!(!completion_from_transition(Some(&SessionStatus::Waiting), Some(&SessionStatus::Idle)), "waiting → idle is a cancel, not a completion");
    assert!(!completion_from_transition(None, Some(&SessionStatus::Idle)), "first sighting as idle is not a completion");
    assert!(!completion_from_transition(Some(&SessionStatus::Busy), Some(&SessionStatus::Busy)));
    assert!(!completion_from_transition(Some(&SessionStatus::Busy), None));
}

/// 14. 親が待機でも子が作業中なら行は作業中(契約6)。ほかの状態は子に左右されない。
#[test]
fn ac94_4_an_idle_parent_with_active_children_is_working() {
    assert_eq!(effective_status(RowStatus::Idle, 2), RowStatus::Working(None));
    assert_eq!(effective_status(RowStatus::Idle, 0), RowStatus::Idle);
    assert_eq!(effective_status(RowStatus::NeedsPermission, 3), RowStatus::NeedsPermission, "waiting wins over working children");
    assert_eq!(effective_status(RowStatus::Working(Some(10)), 3), RowStatus::Working(Some(10)));
    assert_eq!(effective_status(RowStatus::Done, 1), RowStatus::Done);
}

/// 15. 表示の小物: 名前(無ければ cwd の最後のフォルダ)・ホームの `~`・msg の 1 行化・信頼しない文字の掃除。
#[test]
fn ac94_4_display_helpers() {
    assert_eq!(display_name(Some("alpha-busy"), Some("/Users/someone/work/alpha")), "alpha-busy");
    assert_eq!(display_name(None, Some("/Users/someone/work/alpha")), "alpha");
    assert_eq!(display_name(None, Some("/Users/someone/work/alpha/")), "alpha");
    assert_eq!(display_name(Some(""), Some("/x/y")), "y", "an empty name counts as absent");
    assert_eq!(display_name(None, None), "—");

    assert_eq!(shorten_home("/Users/someone/work/alpha", "/Users/someone"), "~/work/alpha");
    assert_eq!(shorten_home("/Users/someone", "/Users/someone"), "~");
    assert_eq!(shorten_home("/Users/someoneelse/x", "/Users/someone"), "/Users/someoneelse/x", "a prefix of another user's folder is not home");
    assert_eq!(shorten_home("/tmp/x", "/Users/someone"), "/tmp/x");

    assert_eq!(shorten_msg("approve Bash: touch probe-perm.txt", 80), "approve Bash: touch probe-perm.txt");
    assert_eq!(shorten_msg("abcdefghij", 5), "abcde…");
    assert_eq!(shorten_msg("赤と青、どちらが好みですか？", 5), "赤と青、ど…", "counts characters, not bytes");
    assert_eq!(shorten_msg("two\nlines\ttab", 80), "twolinestab", "control characters never reach the list");

    assert_eq!(sanitize_untrusted_text("plain text"), "plain text");
    assert_eq!(sanitize_untrusted_text("a\u{202E}b\u{2066}c\u{200F}d\u{061C}e"), "abcde", "direction overrides and isolates are removed");
    assert_eq!(sanitize_untrusted_text("x\u{0007}y\u{009B}z"), "xyz");
    assert_eq!(sanitize_untrusted_text("<b>bold</b>"), "<b>bold</b>", "markup stays text; it is never interpreted (the UI renders it as text)");
}

// ---------------------------------------------------------------------------
// AC-94-5 — 場所の見分け方(契約4・2026-12-06 改め)
// ---------------------------------------------------------------------------

/// 16. 親の表を差し替えた純関数: pid 自身から親へたどり、契約4 の順で**最初に当たった場所**を返す。
#[test]
fn ac94_5_place_of_stops_at_the_first_place_it_meets() {
    let facts_of = machine();
    let shells = shells();
    let vellis = |session_id: u32, label: &str| Place::Vellis { session_id, label: label.to_string() };

    // Vellis: the terminal's shell (or any process under it); the shell itself (an exec'd claude) too
    assert_eq!(place_of(1500, &shells, &facts_of), vellis(1, "main"));
    assert_eq!(place_of(1501, &shells, &facts_of), vellis(1, "main"), "a grandchild still belongs to the shell");
    assert_eq!(place_of(2500, &shells, &facts_of), vellis(2, "vellis-1"));
    assert_eq!(place_of(1000, &shells, &facts_of), vellis(1, "main"), "the shell itself (exec'd claude) is in Vellis");
    assert_eq!(place_of(1500, &[], &facts_of), app("Vellis"), "without the terminals' shells, the walk reaches Vellis.app like any other app");

    // tmux: the server is met before anything else (it is launchd's child, so no .app above it)
    assert_eq!(place_of(500, &shells, &facts_of), Place::Tmux);
    assert_eq!(place_of(400, &shells, &facts_of), Place::Tmux);

    // .app: the name without ".app"; nested bundles give the outermost one
    assert_eq!(place_of(630, &shells, &facts_of), app("iTerm"));
    assert_eq!(place_of(631, &shells, &facts_of), app("iTerm"), "a claude under a claude under iTerm is still iTerm");
    assert_eq!(place_of(830, &shells, &facts_of), app("Terminal"));
    assert_eq!(place_of(720, &shells, &facts_of), app("Claude"));
    assert_eq!(place_of(710, &shells, &facts_of), app("Claude"), "Claude Helper.app inside Claude.app is Claude.app (the outermost)");

    // Background: under the resident host (`claude bg-pty-host` / `claude bg-spare`), met before Claude.app
    assert_eq!(place_of(722, &shells, &facts_of), Place::Background, "bg-spare under bg-pty-host");
    assert_eq!(place_of(721, &shells, &facts_of), Place::Background, "the host itself");
    // the real shape: p_comm = version number, argv[0] = "claude" / "claude bg-pty-host" as one string
    assert_eq!(place_of(740, &shells, &facts_of), app("Claude"), "a claude whose p_comm is the version number is still an ordinary process under Claude.app");
    assert_eq!(place_of(741, &shells, &facts_of), Place::Background, "host with argv[0] = \"claude bg-pty-host\" (one string)");
    assert_eq!(place_of(742, &shells, &facts_of), Place::Background, "argv[0] = \"claude bg-spare\" under that host");
    assert_eq!(place_of(640, &shells, &facts_of), app("iTerm"), "p_comm = version number under iTerm");
    assert_eq!(BACKGROUND_HOST_ARGS, &["bg-pty-host", "bg-spare"]);

    // Other: nothing matched up to launchd; an unknown (gone) pid too
    assert_eq!(place_of(920, &shells, &facts_of), Place::Other, "sshd → zsh → claude: no shell, no tmux, no .app");
    assert_eq!(place_of(9999, &shells, &facts_of), Place::Other, "an unknown pid (gone) is Other");
}

/// 17. 親の表が循環していても止まる(MAX_WALK_DEPTH 段で打ち切り → Other)。
#[test]
fn ac94_5_place_of_survives_a_cycle_in_the_parent_table() {
    let facts_of = facts_table(vec![(10, facts(11, "a")), (11, facts(12, "b")), (12, facts(10, "c"))]);
    assert_eq!(place_of(10, &shells(), &facts_of), Place::Other);
    assert_eq!(MAX_WALK_DEPTH, 64);
    // a chain longer than the guard is cut off too (no shell, no .app anywhere in it)
    let long: Vec<(i32, ProcessFacts)> = (1..=200).map(|pid| (pid + 10_000, facts(pid + 10_001, "x"))).collect();
    let facts_of = facts_table(long);
    assert_eq!(place_of(10_001, &shells(), &facts_of), Place::Other);
}

/// 18. 実際のプロセスで 1 本: `sh -c 'sleep 30 & echo $!; wait'` の sh を「シェル」に見立て、その中の sleep は Vellis、このテスト自身は Vellis でない。
///     `facts_of` は libc で引く(親・名前・argv・実行ファイルのパス)。`cwd_of` は spawn した cwd を返す。`all_pids` に両方が載る。
#[test]
fn ac94_5_a_real_child_of_a_real_shell_is_in_vellis() {
    let dir = tempfile::tempdir().unwrap();
    let mut sh = Command::new("/bin/sh")
        .args(["-c", "sleep 30 & echo $!; wait"])
        .current_dir(dir.path())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn sh");
    let sh_pid = sh.id() as i32;
    let mut line = String::new();
    BufReader::new(sh.stdout.take().unwrap()).read_line(&mut line).unwrap();
    let sleep_pid: i32 = line.trim().parse().expect("sh printed the sleep's pid");

    assert!(pid_alive(sh_pid));
    assert!(pid_alive(sleep_pid));
    assert_eq!(ppid_of(sleep_pid), Some(sh_pid), "proc_pidinfo reports sh as the sleep's parent");
    assert_eq!(ppid_of(sh_pid), Some(std::process::id() as i32));

    let sh_facts = facts_of(sh_pid).expect("facts of a live process");
    assert_eq!(sh_facts.parent, std::process::id() as i32);
    // macOS' /bin/sh execs the selected shell (bash by default): p_comm and the executable follow the exec, argv[0] stays "/bin/sh".
    let shells_known = ["sh", "bash", "dash", "zsh"];
    assert!(shells_known.contains(&sh_facts.name.as_str()), "p_comm of the shell: {:?}", sh_facts.name);
    assert_eq!(sh_facts.args, vec!["/bin/sh".to_string(), "-c".into(), "sleep 30 & echo $!; wait".into()], "argv as given");
    assert!(
        sh_facts.exe_path.as_deref().is_some_and(|p| shells_known.iter().any(|s| p.ends_with(&format!("/{s}")))),
        "the executable's path: {:?}",
        sh_facts.exe_path
    );
    assert_eq!(app_name_of_path(sh_facts.exe_path.as_deref().unwrap()), None, "/bin is not inside an .app");
    // Right after `$!` is printed the forked child may not have exec'd `sleep` yet (its p_comm is still the shell's):
    // wait, briefly, until it has. The facts are then asserted in full (nothing is weakened).
    let deadline = Instant::now() + Duration::from_secs(2);
    while facts_of(sleep_pid).is_some_and(|f| f.name != "sleep") && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(15));
    }
    let sleep_facts = facts_of(sleep_pid).expect("facts of the sleep");
    assert_eq!(sleep_facts.parent, sh_pid);
    assert_eq!(sleep_facts.name, "sleep", "the child has exec'd sleep (waited up to 2 s for the exec)");
    assert!(sleep_facts.exe_path.as_deref().is_some_and(|p| p.ends_with("/sleep")), "{:?}", sleep_facts.exe_path);
    assert_eq!(app_name_of_path(sleep_facts.exe_path.as_deref().unwrap()), None, "/bin/sleep is not inside an .app");

    let wanted = std::fs::canonicalize(dir.path()).unwrap();
    let cwd = cwd_of(sh_pid).expect("the cwd of a live process");
    assert_eq!(std::fs::canonicalize(&cwd).unwrap(), wanted, "cwd_of reports the folder the shell was started in");

    let pids = all_pids();
    assert!(pids.contains(&sh_pid) && pids.contains(&sleep_pid), "all_pids lists the live processes");
    assert!(pids.contains(&(std::process::id() as i32)));

    let terminals = vec![TerminalShell { session_id: 7, label: "vellis-1".into(), shell_pid: sh_pid }];
    assert_eq!(place_of(sleep_pid, &terminals, &facts_of), Place::Vellis { session_id: 7, label: "vellis-1".into() });
    assert!(
        !matches!(place_of(std::process::id() as i32, &terminals, &facts_of), Place::Vellis { .. }),
        "the test process is not under that shell"
    );

    // SAFETY: plain kill(2) on our own children.
    unsafe {
        libc::kill(sleep_pid, libc::SIGKILL);
        libc::kill(sh_pid, libc::SIGKILL);
    }
    let _ = sh.wait();
    let deadline = Instant::now() + Duration::from_secs(3);
    while pid_alive(sleep_pid) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!pid_alive(sh_pid), "a reaped process is dead");
    assert_eq!(ppid_of(sh_pid), None, "a gone pid has no parent");
    assert_eq!(facts_of(sh_pid), None, "a gone pid has no facts");
    assert_eq!(place_of(sh_pid, &terminals, &facts_of), Place::Other);
}

/// 19. `.app` の名前(純関数): いちばん左の `<名前>.app/Contents/`。`Contents` が続かない・`.app` でちょうど終わらないものは当てない。
#[test]
fn ac94_5_app_name_of_path_takes_the_outermost_bundle() {
    assert_eq!(app_name_of_path(ITERM_APP).as_deref(), Some("iTerm"));
    assert_eq!(app_name_of_path(CLAUDE_APP).as_deref(), Some("Claude"));
    assert_eq!(app_name_of_path(CLAUDE_HELPER).as_deref(), Some("Claude"), "nested: the outermost .app");
    assert_eq!(app_name_of_path(TERMINAL_APP).as_deref(), Some("Terminal"));
    assert_eq!(app_name_of_path(VELLIS_APP).as_deref(), Some("Vellis"));
    assert_eq!(app_name_of_path("/Users/someone/Downloads/My Tool.app/Contents/MacOS/tool").as_deref(), Some("My Tool"), "an unknown app gets its own name");
    assert_eq!(app_name_of_path("/usr/bin/login"), None);
    assert_eq!(app_name_of_path("/bin/zsh"), None);
    assert_eq!(app_name_of_path(CLAUDE_APP_CLI), None, "Claude app's own claude lives outside the bundle");
    assert_eq!(app_name_of_path("/Volumes/x/Fake.appx/Contents/MacOS/y"), None, "the component must end in .app exactly");
    assert_eq!(app_name_of_path("/opt/foo.app/bin/foo"), None, "no Contents/ after the .app: not a bundle's executable");
    assert_eq!(app_name_of_path("/opt/foo.app"), None);
    assert_eq!(app_name_of_path(""), None);
}

/// 20. Vellis の行は 7501 の記録と 1 行にまとまる: 名前・sessionId・cwd・始めた時刻は agents から、状態・msg は 7501 から
///     (要件122 で改めた: 子=サブエージェントは 7501 から作らない)。
#[test]
fn ac94_5_a_vellis_session_merges_with_its_terminal_records() {
    let mut s = session(Some(1500), "alpha", Some(SessionStatus::Idle));
    s.cwd = Some("/Users/someone/work/alpha".into());
    let terminals = vec![TerminalRecords {
        session_id: 1,
        label: "main".into(),
        tab_title: "Terminal".into(),
        root_name: "work".into(),
        records: vec![
            {
                let mut r = record(None, RecordState::Blocked, Some(BlockedKind::Permission), 500);
                r.msg = Some("approve Bash: rm probe-perm.txt".into());
                r
            },
            record(Some("a9aeeda4f2c9349db"), RecordState::Working, None, 600),
        ],
        read: false,
    }];
    let rows = merge(&[s], &terminals, &all_alive);
    assert_eq!(rows.len(), 1, "one row, not one per source: {:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>());
    let row = &rows[0];
    assert_eq!(row.key, "terminal:1");
    assert_eq!(row.kind, "claude");
    assert_eq!(
        row.origin,
        Origin::Vellis { session_id: 1, label: "main".into(), root_name: "work".into(), tab_title: "Terminal".into() }
    );
    assert_eq!(row.origin.place_kind(), PlaceKind::Vellis);
    assert_eq!(row.origin.tty(), None, "a Vellis row names its window and tab, not a tty");
    assert_eq!(row.status, RowStatus::NeedsPermission, "the state comes from OSC 7501, not from agents' idle");
    assert_eq!(row.display.symbol, "◆");
    assert_eq!(row.name, "alpha");
    assert_eq!(row.session_id.as_deref(), Some("sid-alpha"));
    assert_eq!(row.pid, Some(1500));
    assert_eq!(row.cwd.as_deref(), Some("~/work/alpha"), "home is shortened");
    assert_eq!(row.started_at_ms, Some(1_796_328_000_000));
    assert_eq!(row.changed_at_ms, 500, "when the root record last changed");
    assert_eq!(row.msg.as_deref(), Some("approve Bash: rm probe-perm.txt"), "msg is shown while waiting");
    // 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・5・7・起案時判断 (j)): サブエージェントの一覧と数は
    // `meta.json` から作り(`subagents::attach_subagents`)、7501 の子の記録は使わない。前の期待= active_children 1・children に 7501 の子 1 つ
    // (id a9aeeda4f2c9349db)。後の期待= merge_rows は子を作らない(0・空)。状態・msg は今のまま 7501 の根の記録から。
    assert_eq!(row.active_children, 0, "OSC 7501 children are not counted (req 122 contract 7)");
    assert!(row.children.is_empty(), "OSC 7501 children are not listed (req 122 contract 1・(j))");
}

/// 21. 7501 の記録がまだ無い Vellis のセッションは agents の状態で出す。記録はあるが agents に無いターミナルは 7501 だけで出す。
#[test]
fn ac94_5_fallbacks_between_the_two_sources() {
    let s = session(Some(1500), "alpha", Some(SessionStatus::Busy));
    let terminals = vec![
        TerminalRecords { session_id: 1, label: "main".into(), tab_title: "Terminal".into(), root_name: "work".into(), records: vec![], read: false },
        TerminalRecords {
            session_id: 2,
            label: "vellis-1".into(),
            tab_title: "Terminal 2".into(),
            root_name: "notes".into(),
            records: vec![record(None, RecordState::Blocked, Some(BlockedKind::Permission), 700)],
            read: false,
        },
    ];
    let rows = merge(&[s], &terminals, &all_alive);
    assert_eq!(rows.len(), 2);
    let alpha = rows.iter().find(|r| r.key == "terminal:1").expect("the agents-only terminal row");
    assert_eq!(alpha.status, RowStatus::Working(None), "no 7501 record yet → agents' busy");
    let trust = rows.iter().find(|r| r.key == "terminal:2").expect("the 7501-only terminal row (e.g. the trust dialog)");
    assert_eq!(trust.status, RowStatus::NeedsPermission);
    assert_eq!(trust.name, "Terminal 2", "no agents row: the tab's title names it");
    assert_eq!(trust.session_id, None);
    assert_eq!(trust.pid, None);
    assert!(rows.iter().all(|r| matches!(r.origin, Origin::Vellis { .. })));
}

/// 22. 死んだ pid の行は出ない。pid の無い行は Background。Vellis 以外の行は tty の手がかりと場所を持つ。
#[test]
fn ac94_5_dead_pids_are_dropped_and_pidless_rows_are_background() {
    let alive = |pid: i32| pid != 630;
    let sessions = vec![
        session(Some(500), "alpha", Some(SessionStatus::Busy)),
        session(Some(630), "killed", Some(SessionStatus::Waiting)),
        session(Some(830), "term", Some(SessionStatus::Idle)),
        session(Some(920), "ssh", Some(SessionStatus::Idle)),
        {
            let mut bg = session(None, "gamma", None);
            bg.state = Some(BackgroundState::Blocked);
            bg
        },
    ];
    let shells = shells();
    let facts_of = machine();
    let ttys: HashMap<i32, &str> = [(500, "ttys003"), (830, "ttys004"), (920, "ttys005")].into_iter().collect();
    let tty_of = move |pid: i32| ttys.get(&pid).map(|s| s.to_string());
    let rows = merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &[],
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &alive,
        tty_of: &tty_of,
        cwd_of: &no_cwd,
        pids: &[],
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
    assert!(!keys.iter().any(|k| k.contains("630")), "the killed session's row is gone: {keys:?}");
    assert_eq!(rows.len(), 4, "{keys:?}");
    assert_eq!(find_pid(&rows, 500).origin, Origin::Tmux { tty: Some("ttys003".into()), session: None });
    assert_eq!(find_pid(&rows, 500).key, "pid:500");
    assert_eq!(find_pid(&rows, 830).origin, Origin::App { name: "Terminal".into(), tty: Some("ttys004".into()) });
    assert_eq!(find_pid(&rows, 920).origin, Origin::Other { tty: Some("ttys005".into()) });
    assert_eq!(find_pid(&rows, 920).origin.tty(), Some("ttys005"));
    let gamma = rows.iter().find(|r| r.pid.is_none()).unwrap();
    assert_eq!(gamma.origin, Origin::Background { tty: None }, "no pid: background");
    assert_eq!(gamma.origin.place_kind(), PlaceKind::Background);
    assert_eq!(gamma.status, RowStatus::NeedsYou(None), "background `blocked`");
    assert_eq!(rank(&gamma.status), 0);
    assert_eq!(waiting_count(rows.iter()), 1);
}

/// 22a. 7501 の記録と 1 行にまとまるのは Vellis の行だけ: tmux・iTerm の行は agents の状態のまま(msg 無し・子 0)で、
///      agents に無いターミナルの記録は Vellis の行として別に出る。
#[test]
fn ac94_5_only_vellis_rows_merge_with_terminal_records() {
    let sessions = vec![session(Some(500), "in-tmux", Some(SessionStatus::Busy)), session(Some(630), "in-iterm", Some(SessionStatus::Idle))];
    let terminals = vec![TerminalRecords {
        session_id: 1,
        label: "main".into(),
        tab_title: "Terminal".into(),
        root_name: "work".into(),
        records: vec![{
            let mut r = record(None, RecordState::Working, None, 700);
            r.msg = Some("Reading inbox.md".into());
            r
        }, record(Some("child"), RecordState::Working, None, 701)],
        read: false,
    }];
    let rows = merge(&sessions, &terminals, &all_alive);
    assert_eq!(rows.len(), 3, "{:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>());
    let tmux = find_pid(&rows, 500);
    assert_eq!(tmux.origin.place_kind(), PlaceKind::Tmux);
    assert_eq!(tmux.status, RowStatus::Working(None), "agents' busy, not the terminal's record");
    assert_eq!(tmux.msg, None, "no 7501 msg on a tmux row (req-94.md 判断の記録 2026-12-06: 7501 does not cross tmux)");
    assert_eq!(tmux.active_children, 0);
    assert!(tmux.children.is_empty());
    let iterm = find_pid(&rows, 630);
    assert_eq!(iterm.origin.place_kind(), PlaceKind::App { name: "iTerm".into() });
    assert_eq!(iterm.status, RowStatus::Idle);
    assert_eq!(iterm.msg, None);
    let vellis = rows.iter().find(|r| r.key == "terminal:1").expect("the terminal's own row");
    assert_eq!(vellis.msg.as_deref(), Some("Reading inbox.md"));
    // 要件122 で改めた(2026-12-21・区分=仕様の変更に合わせる。根拠=要件122 契約1・7・(j)): 前の期待= 7501 の子 1 つを数えて 1。
    // 後の期待= 7501 の子は数えない(0)。meta.json のサブエージェントは acceptance_req122.rs が見る。
    assert_eq!(vellis.active_children, 0);
    assert!(vellis.children.is_empty());
    assert_eq!(vellis.pid, None);
}

/// 22b. Claude のアプリの補い(契約4・2026-12-06): Claude app の下の `claude` で agents に無く、親が claude でないものだけを `? Unknown` で足す。
#[test]
fn ac94_5_claude_app_sessions_missing_from_agents_are_added_as_unknown() {
    let shells = shells();
    let facts_of = machine();
    // every claude-ish process on the machine; only 720 qualifies
    let pids = [100, 1000, 1500, 1501, 2000, 2500, 300, 400, 500, 600, 630, 631, 640, 700, 710, 720, 721, 722, 730, 740, 741, 742, 830, 920];
    let cwd_of = |pid: i32| (pid == 720).then(|| "/Users/someone/work/app".to_string());
    let tty_of = |pid: i32| (pid == 630).then(|| "ttys004".to_string());
    // agents lists the Vellis, iTerm and tmux sessions, not the one started from the Claude app
    let sessions = vec![
        session(Some(1500), "alpha", Some(SessionStatus::Busy)),
        session(Some(630), "iterm", Some(SessionStatus::Idle)),
        session(Some(500), "tmux", Some(SessionStatus::Idle)),
    ];
    let rows = merge_rows(&MergeInput {
        sessions: &sessions,
        terminals: &[],
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &all_alive,
        tty_of: &tty_of,
        cwd_of: &cwd_of,
        pids: &pids,
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    let keys: Vec<&str> = rows.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(rows.len(), 5, "three agents rows + two supplements (720: p_comm claude; 740: p_comm = version, argv[0] claude): {keys:?}");
    let by_version = find_pid(&rows, 740);
    assert_eq!(by_version.key, "pid:740");
    assert_eq!(by_version.name, "claude", "named claude even though p_comm is the version number");
    assert_eq!(by_version.status, RowStatus::Unknown(None));
    assert_eq!(by_version.origin, Origin::App { name: "Claude".into(), tty: None });
    let added = find_pid(&rows, 720);
    assert_eq!(added.key, "pid:720");
    assert_eq!(added.kind, "claude");
    assert_eq!(added.name, "claude");
    assert_eq!(added.status, RowStatus::Unknown(None), "the state is not made up");
    assert_eq!(added.display, StatusDisplay { symbol: "?", label: "Unknown", detail: None });
    assert_eq!(added.origin, Origin::App { name: "Claude".into(), tty: None });
    assert_eq!(added.cwd.as_deref(), Some("~/work/app"), "cwd from the process, shortened");
    assert_eq!(added.session_id, None);
    assert_eq!(added.started_at_ms, None);
    assert_eq!(added.changed_at_ms, 1_796_328_999_000);
    assert_eq!(added.msg, None);
    assert!(added.children.is_empty());
    for excluded in [721, 722, 741, 742] {
        assert!(!keys.contains(&format!("pid:{excluded}").as_str()), "{excluded}: its parent is a claude (a subprocess, not a session) and it is a resident host: {keys:?}");
    }
    assert!(!keys.contains(&"pid:640"), "640: a version-named claude missing from agents under iTerm is not supplemented: {keys:?}");
    assert!(!keys.contains(&"pid:730"), "730 is not named claude: {keys:?}");
    assert!(!keys.contains(&"pid:631"), "631: a claude missing from agents under iTerm is not supplemented: {keys:?}");
    assert!(!keys.contains(&"pid:920"), "920: a claude missing from agents in Other is not supplemented: {keys:?}");
    assert!(!keys.contains(&"pid:2500"), "2500: a claude missing from agents in a Vellis terminal is not supplemented (it is the terminal's own row when it reports 7501): {keys:?}");
    assert_eq!(rank(&added.status), 4, "unknown sorts last");
}

/// 22c. agents に同じ pid があれば補いは足さない(どちらでも正しい=周回0 の結果)。cwd が取れなければ None。
#[test]
fn ac94_5_claude_app_supplement_is_skipped_when_agents_lists_the_pid() {
    let shells = shells();
    let facts_of = machine();
    let pids = [700, 710, 720, 721, 722, 730, 740, 741, 742];
    let listed = vec![session(Some(720), "from-the-app", Some(SessionStatus::Busy)), session(Some(740), "by-version", Some(SessionStatus::Idle))];
    let rows = merge_rows(&MergeInput {
        sessions: &listed,
        terminals: &[],
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &all_alive,
        tty_of: &no_tty,
        cwd_of: &no_cwd,
        pids: &pids,
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    assert_eq!(rows.len(), 2, "{:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>());
    let listed_720 = find_pid(&rows, 720);
    assert_eq!(listed_720.key, "pid:720");
    assert_eq!(listed_720.name, "from-the-app", "the agents row, with its state");
    assert_eq!(listed_720.status, RowStatus::Working(None));
    assert_eq!(listed_720.origin, Origin::App { name: "Claude".into(), tty: None });
    assert_eq!(find_pid(&rows, 740).name, "by-version");
    assert_eq!(find_pid(&rows, 740).status, RowStatus::Idle, "no Unknown duplicate for the version-named claude either");

    // agents returns nothing and the cwd cannot be read: still Unknown rows (one per session process), cwd None
    let rows = merge_rows(&MergeInput {
        sessions: &[],
        terminals: &[],
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &all_alive,
        tty_of: &no_tty,
        cwd_of: &no_cwd,
        pids: &pids,
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    assert_eq!(rows.len(), 2, "{:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>());
    for pid in [720, 740] {
        let row = find_pid(&rows, pid);
        assert_eq!(row.key, format!("pid:{pid}"));
        assert_eq!(row.status, RowStatus::Unknown(None));
        assert_eq!(row.cwd, None);
        assert_eq!(row.name, "claude");
    }

    // a dead pid in the process list is not supplemented either
    let dead = |pid: i32| pid != 720 && pid != 740;
    let rows = merge_rows(&MergeInput {
        sessions: &[],
        terminals: &[],
        shells: &shells,
        completed_unread: &never_completed,
        facts_of: &facts_of,
        alive: &dead,
        tty_of: &no_tty,
        cwd_of: &no_cwd,
        pids: &pids,
        home: "/Users/someone",
        now_ms: 1_796_328_999_000,
    });
    assert!(rows.is_empty(), "{:?}", rows.iter().map(|r| &r.key).collect::<Vec<_>>());
}

// ---------------------------------------------------------------------------
// AC-94-14 — マシン → 場所の組(契約5・2026-12-06)
// ---------------------------------------------------------------------------

/// 23a. 場所の表示名と並びの鍵: Vellis / tmux / Claude app / <名前> / Background / Other。Vellis が先頭・Background が最後・残りは名前の順(大文字小文字を区別しない)。
#[test]
fn ac94_14_place_kind_titles_and_order() {
    let claude = PlaceKind::App { name: "Claude".into() };
    let iterm = PlaceKind::App { name: "iTerm".into() };
    let terminal = PlaceKind::App { name: "Terminal".into() };
    let my_tool = PlaceKind::App { name: "My Tool".into() };
    assert_eq!(PlaceKind::Vellis.title(), "Vellis");
    assert_eq!(PlaceKind::Tmux.title(), "tmux");
    assert_eq!(claude.title(), "Claude app", "Claude.app is written as 'Claude app' (契約4)");
    assert_eq!(iterm.title(), "iTerm");
    assert_eq!(terminal.title(), "Terminal");
    assert_eq!(my_tool.title(), "My Tool", "an unknown app: its name without .app");
    assert_eq!(PlaceKind::Background.title(), "Background");
    assert_eq!(PlaceKind::Other.title(), "Other");

    let mut kinds = vec![PlaceKind::Other, PlaceKind::Background, PlaceKind::Tmux, terminal.clone(), iterm.clone(), PlaceKind::Vellis, claude.clone()];
    kinds.sort_by_key(|k| k.order_key());
    assert_eq!(
        kinds,
        vec![PlaceKind::Vellis, claude, iterm, PlaceKind::Other, terminal, PlaceKind::Tmux, PlaceKind::Background],
        "Vellis first, Background last, the rest by name ignoring case (iTerm before Other, Terminal before tmux)"
    );
    assert!(PlaceKind::Vellis.order_key() < PlaceKind::Tmux.order_key());
    assert!(PlaceKind::Tmux.order_key() < PlaceKind::Background.order_key());
}

/// 23b. 組を作る純関数: 入力の順を問わず、組は Vellis → 名前の順 → Background、0 件の組は無い、組の中は sort_rows の順、見出しの数と待ちの数。
#[test]
fn ac94_14_group_by_place_orders_the_groups_and_drops_empty_ones() {
    let iterm = |tty: &str| Origin::App { name: "iTerm".into(), tty: Some(tty.into()) };
    let rows = vec![
        plain_row("pid:500", Origin::Tmux { tty: Some("ttys007".into()), session: None }, RowStatus::Idle, 100),
        plain_row("bg:1", Origin::Background { tty: None }, RowStatus::Working(None), 100),
        plain_row("terminal:2", vellis_origin(2), RowStatus::Working(None), 300),
        plain_row("pid:501", Origin::Tmux { tty: Some("ttys002".into()), session: None }, RowStatus::NeedsAnswer, 200),
        plain_row("pid:920", Origin::Other { tty: None }, RowStatus::Idle, 100),
        plain_row("pid:720", Origin::App { name: "Claude".into(), tty: None }, RowStatus::Unknown(None), 100),
        plain_row("terminal:1", vellis_origin(1), RowStatus::NeedsPermission, 100),
        plain_row("pid:502", Origin::Tmux { tty: Some("ttys009".into()), session: None }, RowStatus::NeedsPermission, 150),
        plain_row("pid:630", iterm("ttys004"), RowStatus::Idle, 100),
        plain_row("pid:503", Origin::Tmux { tty: Some("ttys001".into()), session: None }, RowStatus::Working(None), 400),
    ];
    let groups = group_by_place(rows);
    assert_eq!(titles(&groups), vec!["Vellis", "Claude app", "iTerm", "Other", "tmux", "Background"]);
    let kinds: Vec<&PlaceKind> = groups.iter().map(|g| &g.kind).collect();
    assert_eq!(kinds[0], &PlaceKind::Vellis);
    assert_eq!(kinds[1], &PlaceKind::App { name: "Claude".into() });
    assert_eq!(kinds[5], &PlaceKind::Background);
    for g in &groups {
        assert_eq!(g.title, g.kind.title(), "the title is the kind's title");
        assert!(!g.rows.is_empty(), "no empty group");
        assert_eq!(g.waiting, g.rows.iter().filter(|r| rank(&r.status) == 0).count());
        assert!(g.rows.iter().all(|r| r.origin.place_kind() == g.kind), "{}: every row belongs to its group", g.title);
    }
    let counts: Vec<(usize, usize)> = groups.iter().map(|g| (g.rows.len(), g.waiting)).collect();
    assert_eq!(counts, vec![(2, 1), (1, 0), (1, 0), (1, 0), (4, 2), (1, 0)], "(count, waiting) per group → `tmux (4 · 2 waiting)`");
    let tmux: Vec<&str> = groups[4].rows.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(tmux, vec!["pid:501", "pid:502", "pid:503", "pid:500"], "waiting (newest first) → working → idle");
    let vellis: Vec<&str> = groups[0].rows.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(vellis, vec!["terminal:1", "terminal:2"]);

    // fewer places: fewer groups, same order; nothing at all: no groups
    let groups = group_by_place(vec![
        plain_row("bg:1", Origin::Background { tty: None }, RowStatus::Idle, 1),
        plain_row("pid:830", Origin::App { name: "Terminal".into(), tty: None }, RowStatus::Idle, 1),
    ]);
    assert_eq!(titles(&groups), vec!["Terminal", "Background"]);
    assert!(group_by_place(vec![]).is_empty());
}

/// 23c. マシンの組: 段階1 は This Mac が 1 つ、行が 0 でも出す。state.rs はこの関数で snapshot を組む(走査)。
#[test]
fn ac94_14_this_mac_is_always_the_one_machine() {
    assert_eq!(THIS_MAC, "This Mac");
    let empty = machines_of(vec![]);
    assert_eq!(empty.len(), 1, "one machine even with no rows");
    assert_eq!(empty[0].name, THIS_MAC);
    assert!(empty[0].places.is_empty());

    let machines = machines_of(vec![
        plain_row("terminal:1", vellis_origin(1), RowStatus::Idle, 1),
        plain_row("pid:500", Origin::Tmux { tty: None, session: None }, RowStatus::NeedsPermission, 1),
    ]);
    assert_eq!(machines.len(), 1);
    // 要件94 段階2 で更新(2026-12-07): MachineGroup にリモートの状態 `remote`(This Mac は None)が増えた(契約15 (s4)。判定は変えていない)。
    // 要件124 で整理(2026-12-21・期待を変えない整理): 窓の組の root(`window_roots`)の欄が増えた。machines_of は空で作る。
    assert_eq!(machines[0], MachineGroup { name: THIS_MAC.into(), places: group_by_place(vec![
        plain_row("terminal:1", vellis_origin(1), RowStatus::Idle, 1),
        plain_row("pid:500", Origin::Tmux { tty: None, session: None }, RowStatus::NeedsPermission, 1),
    ]), remote: None, window_roots: vec![] });
    assert_eq!(titles(&machines[0].places), vec!["Vellis", "tmux"]);

    let state = std::fs::read_to_string(manifest_dir().join("src/agents/state.rs")).expect("src/agents/state.rs");
    assert!(state.contains("machines_of("), "the snapshot's machines come from machines_of");
    assert!(!state.contains("in_vellis"), "no In Vellis / Outside pair left in the state");
}

/// 23d. JSON の形(TS の写し `snapshot.ts` と同じ綴り): machines[].name / places[].kind.kind / title / waiting / rows[].origin.place。
#[test]
fn ac94_14_snapshot_json_shape_matches_the_frontend_copy() {
    let rows = vec![
        plain_row("terminal:1", vellis_origin(1), RowStatus::NeedsPermission, 1),
        plain_row("pid:720", Origin::App { name: "Claude".into(), tty: None }, RowStatus::Unknown(None), 1),
        plain_row("pid:500", Origin::Tmux { tty: Some("ttys007".into()), session: None }, RowStatus::Idle, 1),
        plain_row("bg:1", Origin::Background { tty: None }, RowStatus::Idle, 1),
        plain_row("pid:920", Origin::Other { tty: Some("ttys005".into()) }, RowStatus::Idle, 1),
    ];
    let snapshot = AgentsSnapshot {
        waiting_count: waiting_count(rows.iter()),
        machines: machines_of(rows),
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: Some(1),
        generated_at_ms: 2,
    };
    let json = serde_json::to_value(&snapshot).unwrap();
    assert!(json.get("in_vellis").is_none() && json.get("outside").is_none(), "the old two groups are gone");
    assert_eq!(json["waiting_count"], 1);
    let machines = json["machines"].as_array().unwrap();
    assert_eq!(machines.len(), 1);
    assert_eq!(machines[0]["name"], "This Mac");
    let places = machines[0]["places"].as_array().unwrap();
    let titles: Vec<&str> = places.iter().map(|p| p["title"].as_str().unwrap()).collect();
    assert_eq!(titles, vec!["Vellis", "Claude app", "Other", "tmux", "Background"]);
    assert_eq!(places[0]["kind"], serde_json::json!({ "kind": "vellis" }));
    assert_eq!(places[1]["kind"], serde_json::json!({ "kind": "app", "name": "Claude" }));
    assert_eq!(places[3]["kind"], serde_json::json!({ "kind": "tmux" }));
    assert_eq!(places[4]["kind"], serde_json::json!({ "kind": "background" }));
    assert_eq!(places[0]["waiting"], 1);
    assert_eq!(places[0]["rows"].as_array().unwrap().len(), 1);
    let origin = |i: usize| &places[i]["rows"][0]["origin"];
    assert_eq!(origin(0)["place"], "vellis");
    assert_eq!(origin(0)["session_id"], 1);
    assert_eq!(origin(0)["root_name"], "work");
    assert_eq!(origin(0)["tab_title"], "Terminal 1");
    assert_eq!(origin(1), &serde_json::json!({ "place": "app", "name": "Claude", "tty": null }));
    assert_eq!(origin(2), &serde_json::json!({ "place": "other", "tty": "ttys005" }));
    assert_eq!(origin(3), &serde_json::json!({ "place": "tmux", "tty": "ttys007" }));
    assert_eq!(origin(4), &serde_json::json!({ "place": "background", "tty": null }));
}

/// 23. 前面のプロセスがシェルに戻ると working / blocked が消える: 実際の TerminalManager で `shells()` と `busy_of` を引き、寿命を当てる。
#[test]
fn ac94_5_terminal_manager_lists_its_shells_and_tells_busy_without_an_owner() {
    let dir = tempfile::tempdir().unwrap();
    let mgr = TerminalManager::new();
    let id = mgr
        .spawn("vellis-3", sh_spec(dir.path()), Box::new(|_| {}), Box::new(|_| {}))
        .expect("spawn /bin/sh");
    let shells = mgr.shells();
    assert_eq!(shells.len(), 1);
    assert_eq!(shells[0].session_id, id);
    assert_eq!(shells[0].label, "vellis-3");
    assert_eq!(shells[0].shell_pid, mgr.shell_pid("vellis-3", id).unwrap());
    assert!(pid_alive(shells[0].shell_pid));
    // The shell has just started and runs nothing: the foreground is the shell itself.
    let deadline = Instant::now() + Duration::from_secs(3);
    while mgr.busy_of(id) != Some(false) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert_eq!(mgr.busy_of(id), Some(false), "no owner needed to read is_busy");
    assert_eq!(mgr.busy_of(id + 100), None, "an unknown id is None, not false");
    // The shell is back in the foreground → the transient records of that terminal go.
    let mut records = vec![record(None, RecordState::Blocked, Some(BlockedKind::Permission), 1), record(None, RecordState::Done, None, 2)];
    if mgr.busy_of(id) == Some(false) {
        prune_transient_records(&mut records);
    }
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].state, RecordState::Done);
    mgr.kill("vellis-3", id).unwrap();
    assert!(mgr.shells().is_empty());
}

// ---------------------------------------------------------------------------
// AC-94-6 — 定期の実行(契約3・10)
// ---------------------------------------------------------------------------

/// 24. 出ている間は 2 秒、隠れている間は 5 秒、文書の窓が無いか `claude` が無ければ止める、前が終わる前に始めない。
#[test]
fn ac94_6_poll_decision() {
    assert_eq!(POLL_INTERVAL_SHOWN, Duration::from_secs(2));
    assert_eq!(POLL_INTERVAL_HIDDEN, Duration::from_secs(5));
    assert_eq!(AGENTS_COMMAND_TIMEOUT, Duration::from_secs(5));
    let ctx = |shown, docs, found, in_flight| PollContext { agents_window_shown: shown, document_windows: docs, claude_found: found, in_flight };
    assert_eq!(poll_decision(&ctx(true, 1, true, false)), PollDecision::Run { interval: POLL_INTERVAL_SHOWN });
    assert_eq!(poll_decision(&ctx(false, 1, true, false)), PollDecision::Run { interval: POLL_INTERVAL_HIDDEN });
    assert_eq!(poll_decision(&ctx(false, 3, true, false)), PollDecision::Run { interval: POLL_INTERVAL_HIDDEN });
    assert_eq!(poll_decision(&ctx(true, 0, true, false)), PollDecision::Stop, "no document window: nothing to tell (契約10)");
    assert_eq!(poll_decision(&ctx(false, 0, true, false)), PollDecision::Stop);
    assert_eq!(poll_decision(&ctx(true, 1, false, false)), PollDecision::Stop, "claude not found: stop until the window is shown again (契約11)");
    assert_eq!(poll_decision(&ctx(true, 1, true, true)), PollDecision::Wait { interval: POLL_INTERVAL_SHOWN }, "the previous run has not finished");
    assert_eq!(poll_decision(&ctx(false, 1, true, true)), PollDecision::Wait { interval: POLL_INTERVAL_HIDDEN });
    assert_eq!(poll_decision(&ctx(true, 0, true, true)), PollDecision::Stop, "stopping wins over waiting");

    assert!(should_search_again(true, true));
    assert!(!should_search_again(true, false), "not found: do not keep searching every tick");
    assert!(!should_search_again(false, true), "it was found: nothing to search again");
    assert!(!should_search_again(false, false));
}

/// 25. 上限を超えた実行は終わらせる(実プロセス: 5 秒寝る偽の claude に 1 秒の上限)。子は殺される。
///
/// Issue #951(2026-12-09 直し): 上限を 300 ms → 1 秒に広げ、pid のファイルは「読めて数になる」まで待つ。
/// `run_agents_json` の上限は spawn の直後から数え(`deadline = Instant::now() + timeout`)、過ぎたら process group ごと SIGKILL する。
/// CI の負荷で /bin/sh の起動が 300 ms を超えると、偽の claude は `echo $$` の前に殺され、pid のファイルが無いまま(NotFound)で落ちていた。
/// 前提(偽の claude が pid を書き終える時間)の問題で、振る舞いの assert(TimedOut・5 秒待たずに返る・子が殺される)は変えない。
#[test]
fn ac94_6_a_run_over_the_timeout_is_killed_and_reported_as_timed_out() {
    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("claude");
    std::fs::write(&fake, "#!/bin/sh\necho $$ > \"$0.pid\"\nsleep 5\necho '[]'\n").unwrap();
    make_executable(&fake);
    let started = Instant::now();
    let result = run_agents_json(&fake, Duration::from_secs(1));
    let elapsed = started.elapsed();
    assert_eq!(result, Err(AgentsFailure::TimedOut));
    assert!(elapsed < Duration::from_secs(3), "the call returns soon after the timeout, not after 5 s: {elapsed:?}");
    let pid_file = dir.path().join("claude.pid");
    // The file is written by the fake before it sleeps; wait until it holds a whole number (not only until it exists).
    let read_pid = || std::fs::read_to_string(&pid_file).ok().and_then(|t| t.trim().parse::<i32>().ok());
    let deadline = Instant::now() + Duration::from_secs(2);
    while read_pid().is_none() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    let child_pid: i32 = read_pid().unwrap_or_else(|| {
        panic!("the fake claude wrote its pid within the 1 s limit: {:?}", std::fs::read_to_string(&pid_file))
    });
    let deadline = Instant::now() + Duration::from_secs(2);
    while pid_alive(child_pid) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
    }
    assert!(!pid_alive(child_pid), "the timed-out child is killed, not left running");
}

/// 26. 正常な実行: 標準出力の JSON が返り、シェルを介さない(引数はそのまま `agents --json`)。
#[test]
fn ac94_6_a_normal_run_returns_stdout_and_passes_agents_json_as_arguments() {
    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("claude");
    std::fs::write(&fake, "#!/bin/sh\nprintf '%s\\n' \"$*\" > \"$0.args\"\necho '[{\"pid\": 1, \"status\": \"idle\"}]'\n").unwrap();
    make_executable(&fake);
    let out = run_agents_json(&fake, Duration::from_secs(5)).expect("exit 0");
    assert_eq!(parse_agents_json(&out).unwrap()[0].pid, Some(1));
    assert_eq!(std::fs::read_to_string(dir.path().join("claude.args")).unwrap().trim(), "agents --json");
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

// ---------------------------------------------------------------------------
// AC-94-11 — 失敗のとき(契約11)
// ---------------------------------------------------------------------------

/// 27. `claude` が無い: `Claude Code was not found.` と探した場所。
#[test]
fn ac94_11_not_found_names_the_places_searched() {
    assert_eq!(CLAUDE_NOT_FOUND_MESSAGE, "Claude Code was not found.");
    let message = failure_message(&AgentsFailure::NotFound, "/opt/homebrew/bin:/usr/local/bin");
    assert!(message.starts_with(CLAUDE_NOT_FOUND_MESSAGE), "{message}");
    assert!(message.contains("/opt/homebrew/bin:/usr/local/bin"), "says where it looked: {message}");
}

/// 28. 終了コードが 0 でない(`agents` の無い古い版を含む): `Could not read Claude Code sessions.` と終了コード・標準エラーの先頭 1 行。
#[test]
fn ac94_11_a_failing_command_reports_the_exit_code_and_the_first_stderr_line() {
    assert_eq!(SESSIONS_UNREADABLE_MESSAGE, "Could not read Claude Code sessions.");
    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("claude");
    std::fs::write(&fake, "#!/bin/sh\necho 'error: unknown command agents' >&2\necho 'second line' >&2\nexit 1\n").unwrap();
    make_executable(&fake);
    let failure = run_agents_json(&fake, Duration::from_secs(5)).unwrap_err();
    assert_eq!(failure, AgentsFailure::Failed { exit_code: Some(1), stderr_first_line: "error: unknown command agents".into() });
    let message = failure_message(&failure, "/usr/bin");
    assert!(message.starts_with(SESSIONS_UNREADABLE_MESSAGE), "{message}");
    assert!(message.contains("exit code 1"), "{message}");
    assert!(message.contains("error: unknown command agents"), "{message}");
    assert!(!message.contains("second line"), "only the first stderr line: {message}");
}

/// 29. JSON が読めない: 同じ見出しと、読めなかった理由。TimedOut も同じ見出し。
#[test]
fn ac94_11_unreadable_json_and_timeout_share_the_heading() {
    let unreadable = AgentsFailure::Unreadable("expected an array".into());
    let message = failure_message(&unreadable, "/usr/bin");
    assert!(message.starts_with(SESSIONS_UNREADABLE_MESSAGE), "{message}");
    assert!(message.contains("expected an array"), "{message}");
    let timed_out = failure_message(&AgentsFailure::TimedOut, "/usr/bin");
    assert!(timed_out.starts_with(SESSIONS_UNREADABLE_MESSAGE), "{timed_out}");
    assert!(timed_out.to_lowercase().contains("timed out"), "{timed_out}");
    let signal = failure_message(&AgentsFailure::Failed { exit_code: None, stderr_first_line: String::new() }, "/usr/bin");
    assert!(signal.starts_with(SESSIONS_UNREADABLE_MESSAGE));
    assert!(signal.to_lowercase().contains("signal"), "no exit code means a signal: {signal}");
}

/// 30. 失敗しても一覧を作り上げない: 直前の行はそのまま残り、`stale` と `failure` が立つ。状態は変えない(Unknown にしない・消さない)。
#[test]
fn ac94_11_a_failure_keeps_the_previous_list_marked_stale() {
    let rows = merge(&[session(Some(500), "alpha", Some(SessionStatus::Busy))], &[], &all_alive);
    assert_eq!(rows.len(), 1);
    let mut snapshot = AgentsSnapshot {
        machines: machines_of(rows),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: Some(1_796_328_900_000),
        generated_at_ms: 1_796_328_900_000,
    };
    let before = snapshot.machines.clone();
    assert_eq!(titles(&before[0].places), vec!["tmux"]);
    apply_failure(&mut snapshot, &AgentsFailure::Failed { exit_code: Some(2), stderr_first_line: "boom".into() }, "/usr/bin");
    assert_eq!(snapshot.machines, before, "the rows are kept as they were");
    assert!(snapshot.stale);
    assert_eq!(snapshot.updated_at_ms, Some(1_796_328_900_000), "the last success time stays so the age can be shown");
    let failure = snapshot.failure.clone().expect("the failure is shown");
    assert!(failure.starts_with(SESSIONS_UNREADABLE_MESSAGE));
    assert!(failure.contains("exit code 2") && failure.contains("boom"), "{failure}");

    apply_failure(&mut snapshot, &AgentsFailure::NotFound, "/usr/bin");
    assert!(snapshot.failure.as_deref().unwrap().starts_with(CLAUDE_NOT_FOUND_MESSAGE));
    assert_eq!(snapshot.machines, before);
}
