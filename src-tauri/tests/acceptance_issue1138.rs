//! Issue #1138(フラグが前に入る `claude <フラグ> agents` のペインを agent view と見分ける)の受け入れテスト。
//!
//! 公開の `attach_background_clients` / `tmux_pane_attached_to` を、偽のプロセスの表とペインで動かして確かめる
//! (本物の claude・tmux・`~/.claude` には触れない)。
//!
//! ## 実装への契約(`src-tauri/src/agents/attached.rs` の `clients_in_panes`)
//! - argv[0] のあとの、分かるフラグ(とその値)を飛ばした次の語が `agents` なら `claude agents` のクライアント(`PaneClient::AgentView`)。
//!   `--json` がどこかにある・親が claude・ペインの下でない、で除くのは今までどおり
//! - フラグの種類は下の 4 つの表(Claude Code 2.1.357 の `claude --help` と実測)。表に無いフラグ・`--`・ほかの語に当たったら agent view と見ない
//! - `claude attach <id>` は今までどおり argv[0] の次の語が `attach` のときだけ(フラグが前に入る形は見ない= #1113 の決定)

use std::collections::HashMap;

use vellis_lib::agents::attached::{attach_background_clients, tmux_pane_attached_to, AttachedPane, BackgroundClientsInput, AGENT_VIEW_NAME};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::process::ProcessFacts;
use vellis_lib::agents::table::{display, AgentRow, Origin, PaneClient, RowStatus};
use vellis_lib::tmux::TmuxPaneTitle;

const NOW: u64 = 1_797_900_000_000;
const HOME: &str = "/Users/someone";
const CWD: &str = "/Users/someone/work/proj";
/// `p_comm` は版の番号。Claude Code かどうかは argv[0] で決まる。
const CLAUDE_COMM: &str = "2.1.357";

const TMUX_SERVER: i32 = 100;
const PANE: i32 = 4201;
const CLIENT: i32 = 5401;
const BG_PID: i32 = 311;
const BG_ID: &str = "029608b3";
const BG_NAME: &str = "fix-tests";

/// Background のセッションを名指すペインの題名と、一覧の画面の題名。
const NAMING_TITLE: &str = "✳ fix-tests";
const LIST_TITLE: &str = "1 awaiting input · claude agents";

// ---------------------------------------------------------------------------
// フラグの表(受け入れ基準 2)
// ---------------------------------------------------------------------------

/// 値を取らない。
const NO_VALUE: [&str; 15] = [
    "--allow-dangerously-skip-permissions",
    "--ax-screen-reader",
    "--bare",
    "--brief",
    "--chrome",
    "--no-chrome",
    "-c",
    "--continue",
    "--dangerously-skip-permissions",
    "--disable-slash-commands",
    "--ide",
    "--restricted",
    "--safe-mode",
    "--strict-mcp-config",
    "--verbose",
];

/// 値を1つ取る。
const ONE_VALUE: [&str; 18] = [
    "--agent",
    "--agents",
    "--append-system-prompt",
    "--autocompact",
    "--debug-file",
    "--effort",
    "--fallback-model",
    "--model",
    "-n",
    "--name",
    "--permission-mode",
    "--plugin-dir",
    "--plugin-url",
    "--session-id",
    "--setting-sources",
    "--settings",
    "--system-prompt",
    "--system-prompt-snapshot",
];

/// 値を省ける。`-w`・`--worktree` もこの種類だが、表に入れず「分からないフラグ」の側に倒す(acceptance_req106.rs が agents/ の
/// コードにその語を入れないと決めているため。前に付くペインは今までどおり agent view と見ない)。
const OPTIONAL_VALUE: [&str; 9] = [
    "--cloud",
    "-d",
    "--debug",
    "--from-pr",
    "--prompt-suggestions",
    "--remote-control",
    "-r",
    "--resume",
    "--teleport",
];

/// 可変長。
const VARIADIC: [&str; 9] = [
    "--add-dir",
    "--allowedTools",
    "--allowed-tools",
    "--betas",
    "--disallowedTools",
    "--disallowed-tools",
    "--file",
    "--mcp-config",
    "--tools",
];

fn is_long(flag: &str) -> bool {
    flag.starts_with("--")
}

// ---------------------------------------------------------------------------
// helpers(偽のプロセスの表・ペイン)
// ---------------------------------------------------------------------------

fn facts(parent: i32, name: &str, args: &[&str]) -> ProcessFacts {
    ProcessFacts { parent, name: name.to_string(), args: args.iter().map(|a| a.to_string()).collect(), exe_path: None }
}

/// tmux のサーバー → ペインのシェル(4201)→ クライアント(5401・ttys014)。Background のセッションが 1 つ。
struct World {
    sessions: Vec<ClaudeSession>,
    facts: HashMap<i32, ProcessFacts>,
    panes: HashMap<i32, TmuxPaneTitle>,
}

impl World {
    /// `args` = argv[0] のあと。
    fn new(args: &[&str], title: &str) -> Self {
        let argv: Vec<&str> = std::iter::once("claude").chain(args.iter().copied()).collect();
        Self {
            sessions: vec![ClaudeSession {
                id: Some(BG_ID.to_string()),
                session_id: Some(format!("{BG_ID}-0000-4000-8000-000000000000")),
                pid: Some(BG_PID),
                cwd: Some(CWD.to_string()),
                kind: Some(SessionKind::Background),
                name: Some(BG_NAME.to_string()),
                ..Default::default()
            }],
            facts: HashMap::from([
                (TMUX_SERVER, facts(1, "tmux", &["tmux", "new-session"])),
                (PANE, facts(TMUX_SERVER, "zsh", &["-zsh"])),
                (CLIENT, facts(PANE, CLAUDE_COMM, &argv)),
            ]),
            panes: HashMap::from([(PANE, TmuxPaneTitle { session_name: "vellis-1".to_string(), title: title.to_string() })]),
        }
    }

    fn with_input<T>(&self, read: impl FnOnce(&BackgroundClientsInput<'_>) -> T) -> T {
        let mut pids: Vec<i32> = self.facts.keys().copied().collect();
        pids.sort_unstable();
        read(&BackgroundClientsInput {
            sessions: &self.sessions,
            pids: &pids,
            facts_of: &|pid| self.facts.get(&pid).cloned(),
            tty_of: &|pid| (pid == CLIENT).then(|| "ttys014".to_string()),
            cwd_of: &|pid| (pid == CLIENT).then(|| CWD.to_string()),
            panes: Some(&self.panes),
            home: HOME,
            now_ms: NOW,
        })
    }

    fn rows(&self) -> Vec<AgentRow> {
        self.with_input(|input| attach_background_clients(vec![background_row(Origin::Background { tty: None })], input))
    }

    fn attached_to(&self, id: &str) -> Option<AttachedPane> {
        self.with_input(|input| tmux_pane_attached_to(id, input))
    }
}

fn background_row(origin: Origin) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: format!("pid:{BG_PID}"),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: BG_NAME.to_string(),
        cwd: Some("~/work/proj".to_string()),
        session_id: Some(format!("{BG_ID}-0000-4000-8000-000000000000")),
        pid: Some(BG_PID),
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

/// 要件109 契約2 の `agent view` の行。
fn agent_view_row() -> AgentRow {
    let status = RowStatus::NoState;
    AgentRow {
        key: format!("pid:{CLIENT}"),
        kind: "claude",
        origin: Origin::Tmux { tty: Some("ttys014".to_string()), session: Some("vellis-1".to_string()) },
        display: display(&status),
        status,
        name: AGENT_VIEW_NAME.to_string(),
        cwd: Some("~/work/proj".to_string()),
        session_id: None,
        pid: Some(CLIENT),
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn tied(client: PaneClient) -> AgentRow {
    background_row(Origin::TmuxBackground {
        tty: Some("ttys014".to_string()),
        session: "vellis-1".to_string(),
        background_id: BG_ID.to_string(),
        pane_pid: PANE,
        client,
    })
}

fn untied() -> AgentRow {
    background_row(Origin::BackgroundOutsideTmux { tty: None })
}

/// agent view のペイン: 題名でセッションが分かれば行が結ばれ、分からなければ `agent view` の行が 1 つ出る。
fn is_agent_view(args: &[&str]) -> bool {
    World::new(args, NAMING_TITLE).rows() == vec![tied(PaneClient::AgentView)] && World::new(args, LIST_TITLE).rows() == vec![untied(), agent_view_row()]
}

/// クライアントでないペイン: どちらの題名でも、結ばず、行も足さない。
fn is_no_client(args: &[&str]) -> bool {
    [NAMING_TITLE, LIST_TITLE].iter().all(|title| World::new(args, title).rows() == vec![untied()])
}

/// 当てはまらない並びを全部集めてから落とす(どのフラグが違うかが 1 回で分かる)。
fn assert_all(cases: &[Vec<&str>], holds: fn(&[&str]) -> bool, what: &str) {
    assert!(!cases.is_empty());
    let wrong: Vec<String> = cases.iter().filter(|args| !holds(args)).map(|args| format!("claude {}", args.join(" "))).collect();
    assert!(wrong.is_empty(), "{what}: {} of {} differ:\n{}", wrong.len(), cases.len(), wrong.join("\n"));
}

fn assert_agent_views(cases: &[Vec<&str>]) {
    assert_all(cases, is_agent_view, "must be an agent view");
}

fn assert_no_clients(cases: &[Vec<&str>]) {
    assert_all(cases, is_no_client, "must not be an agent view (nor any client)");
}

// ===========================================================================
// 基準 1・5: フラグが前に入る agent view
// ===========================================================================

#[test]
fn issue1138_a_flag_before_agents_ties_the_session_the_title_names() {
    let world = World::new(&["--model", "haiku", "agents"], NAMING_TITLE);
    assert_eq!(world.rows(), vec![tied(PaneClient::AgentView)], "the row of the session, in the pane's tmux session; no row is added");
}

#[test]
fn issue1138_a_flag_before_agents_adds_one_agent_view_row_when_the_title_names_no_session() {
    for title in [LIST_TITLE, "", "something else"] {
        let world = World::new(&["--model", "haiku", "agents"], title);
        assert_eq!(world.rows(), vec![untied(), agent_view_row()], "{title:?}");
    }
}

#[test]
fn issue1138_several_flags_and_words_after_agents_are_an_agent_view() {
    assert_agent_views(&[
        vec!["--verbose", "--model", "haiku", "agents"],
        vec!["--model", "haiku", "--dangerously-skip-permissions", "--effort", "high", "agents"],
        vec!["--add-dir", "/tmp", "/var", "--debug", "api", "--model=haiku", "-c", "agents"],
        vec!["--model", "haiku", "agents", "--all"],
        vec!["--name", "run agents", "agents"],
    ]);
}

#[test]
fn issue1138_agents_without_a_flag_before_it_is_an_agent_view_as_before() {
    assert_agent_views(&[vec!["agents"], vec!["agents", "--all"], vec!["agents", "--model", "haiku"]]);
}

// ===========================================================================
// 基準 1: ほかの条件は変わらない
// ===========================================================================

#[test]
fn issue1138_a_read_of_the_list_with_json_is_no_client_wherever_json_is() {
    assert_no_clients(&[
        vec!["agents", "--json"],
        vec!["--model", "haiku", "agents", "--json"],
        vec!["--verbose", "agents", "--all", "--json"],
        vec!["--add-dir=/tmp", "agents", "--json", "--all"],
        vec!["--json", "agents"],
        vec!["--verbose", "--json", "agents"],
    ]);
}

#[test]
fn issue1138_an_agent_view_with_flags_under_a_claude_or_outside_a_pane_is_no_client() {
    for title in [NAMING_TITLE, LIST_TITLE] {
        // ペインのシェル → claude → `claude --model haiku agents`
        let mut child = World::new(&["--model", "haiku", "agents"], title);
        child.facts.insert(5400, facts(PANE, CLAUDE_COMM, &["claude"]));
        child.facts.get_mut(&CLIENT).unwrap().parent = 5400;
        assert_eq!(child.rows(), vec![untied()], "{title:?}: a claude's child is not a client");

        // tmux の外のシェルの下
        let mut outside = World::new(&["--model", "haiku", "agents"], title);
        outside.facts.insert(800, facts(1, "zsh", &["-zsh"]));
        outside.facts.get_mut(&CLIENT).unwrap().parent = 800;
        assert_eq!(outside.rows(), vec![untied()], "{title:?}: not under a pane");

        // claude でないプログラム
        let mut other = World::new(&[], title);
        other.facts.insert(CLIENT, facts(PANE, "node", &["node", "--verbose", "agents"]));
        assert_eq!(other.rows(), vec![untied()], "{title:?}: not a claude");
    }
}

// ===========================================================================
// 基準 2: フラグの扱い
// ===========================================================================

#[test]
fn issue1138_a_flag_without_a_value_is_skipped() {
    let cases: Vec<Vec<&str>> = NO_VALUE.iter().map(|flag| vec![*flag, "agents"]).collect();
    assert_agent_views(&cases);
}

#[test]
fn issue1138_a_flag_with_one_value_is_skipped_with_its_value() {
    let mut cases: Vec<Vec<&str>> = Vec::new();
    for flag in ONE_VALUE {
        cases.push(vec![flag, "x", "agents"]);
        // 値が `agents` でも、その次の `agents` がサブコマンド
        cases.push(vec![flag, "agents", "agents"]);
    }
    // 次の語は、`-` で始まっても値(値を省ける・可変長のフラグとの違い)
    cases.push(vec!["--append-system-prompt", "- be brief", "agents"]);
    assert_agent_views(&cases);
}

#[test]
fn issue1138_agents_as_the_one_value_of_a_flag_is_not_the_subcommand() {
    let mut cases: Vec<Vec<&str>> = Vec::new();
    for flag in ONE_VALUE {
        cases.push(vec![flag, "agents"]);
        cases.push(vec!["--verbose", flag, "agents"]);
        cases.push(vec![flag]);
    }
    assert_no_clients(&cases);
}

#[test]
fn issue1138_a_flag_with_an_optional_value_is_skipped_with_or_without_it() {
    let mut cases: Vec<Vec<&str>> = Vec::new();
    for flag in OPTIONAL_VALUE {
        cases.push(vec![flag, "x", "agents"]);
        cases.push(vec![flag, "--verbose", "agents"]);
        cases.push(vec![flag, "agents", "agents"]);
    }
    assert_agent_views(&cases);
}

#[test]
fn issue1138_agents_as_the_optional_value_of_a_flag_is_not_the_subcommand() {
    let mut cases: Vec<Vec<&str>> = Vec::new();
    for flag in OPTIONAL_VALUE {
        cases.push(vec![flag, "agents"]);
        cases.push(vec!["--model", "haiku", flag, "agents"]);
    }
    assert_no_clients(&cases);
}

#[test]
fn issue1138_a_variadic_flag_is_skipped_with_its_values_up_to_the_next_flag() {
    let mut cases: Vec<Vec<&str>> = Vec::new();
    for flag in VARIADIC {
        cases.push(vec![flag, "/tmp", "--verbose", "agents"]);
        cases.push(vec![flag, "/tmp", "agents", "/var", "--model", "haiku", "agents"]);
    }
    assert_agent_views(&cases);
}

#[test]
fn issue1138_agents_among_the_values_of_a_variadic_flag_is_not_the_subcommand() {
    let mut cases: Vec<Vec<&str>> = Vec::new();
    for flag in VARIADIC {
        cases.push(vec![flag, "agents"]);
        cases.push(vec![flag, "/tmp", "agents"]);
        cases.push(vec![flag, "/tmp", "/var", "agents"]);
        cases.push(vec!["--verbose", flag, "/tmp", "agents"]);
    }
    assert_no_clients(&cases);
}

// 可変長のフラグのすぐ次の語は、`-` で始まっても最初の値(実測: `claude --add-dir --verbose agents --json` はサブコマンドに行かず
// unknown option '--json')。だから続く `agents` も値で、サブコマンドではない。
#[test]
fn issue1138_the_word_right_after_a_variadic_flag_is_a_value_even_with_a_dash() {
    let cases: Vec<Vec<&str>> = VARIADIC.iter().map(|flag| vec![*flag, "--verbose", "agents"]).collect();
    assert_no_clients(&cases);
    // 最初の値のあとのフラグで、値の並びは終わる
    let cases: Vec<Vec<&str>> = VARIADIC.iter().map(|flag| vec![*flag, "--verbose", "--model", "haiku", "agents"]).collect();
    assert_agent_views(&cases);
}

#[test]
fn issue1138_a_flag_with_its_value_after_an_equals_sign_is_one_word() {
    let words: Vec<String> = ONE_VALUE
        .iter()
        .chain(&OPTIONAL_VALUE)
        .chain(&VARIADIC)
        .filter(|flag| is_long(flag))
        .flat_map(|flag| [format!("{flag}=x"), format!("{flag}=agents")])
        .collect();
    let cases: Vec<Vec<&str>> = words.iter().map(|word| vec![word.as_str(), "agents"]).collect();
    assert_agent_views(&cases);
}

#[test]
fn issue1138_a_value_after_an_equals_sign_is_not_the_subcommand() {
    assert_no_clients(&[vec!["--model=agents"], vec!["--resume=agents"], vec!["--add-dir=agents"], vec!["--model=haiku", "fix", "agents"]]);
}

// ===========================================================================
// 基準 3: 分からないもの・サブコマンドでないもの
// ===========================================================================

#[test]
fn issue1138_an_unknown_flag_before_agents_is_no_client() {
    assert_no_clients(&[
        vec!["--nosuchflag", "agents"],
        vec!["--nosuch=x", "agents"],
        vec!["-p", "agents"],
        vec!["--print", "agents"],
        vec!["--bg", "agents"],
        vec!["-dapi", "agents"],
        // 分かるフラグのあと・前にあっても同じ
        vec!["--model", "haiku", "--nosuchflag", "agents"],
        vec!["--nosuchflag", "--model", "haiku", "agents"],
        vec!["-p", "--verbose", "agents"],
        // フラグの名前の途中まで
        vec!["--mod", "haiku", "agents"],
    ]);
}

// `-w`・`--worktree` は分からないフラグとして扱う(OPTIONAL_VALUE の説明)。値の有無・`=値` を問わない。
#[test]
fn issue1138_a_worktree_flag_before_agents_is_no_client() {
    let mut cases: Vec<Vec<&str>> = vec![vec!["--worktree=x", "agents"]];
    for flag in ["-w", "--worktree"] {
        cases.push(vec![flag, "agents"]);
        cases.push(vec![flag, "x", "agents"]);
        cases.push(vec![flag, "--verbose", "agents"]);
        cases.push(vec!["--model", "haiku", flag, "x", "agents"]);
    }
    assert_no_clients(&cases);
}

#[test]
fn issue1138_a_value_given_to_a_flag_that_takes_none_is_no_client() {
    let words: Vec<String> = NO_VALUE.iter().filter(|flag| is_long(flag)).map(|flag| format!("{flag}=1")).collect();
    let cases: Vec<Vec<&str>> = words.iter().map(|word| vec![word.as_str(), "agents"]).collect();
    assert_no_clients(&cases);
}

#[test]
fn issue1138_agents_after_a_double_dash_is_no_client() {
    assert_no_clients(&[
        vec!["--", "agents"],
        vec!["--verbose", "--", "agents"],
        vec!["--model", "haiku", "--", "agents"],
        vec!["--debug", "--", "agents"],
        vec!["--add-dir", "/tmp", "--", "agents"],
    ]);
}

#[test]
fn issue1138_agents_in_a_prompt_or_after_another_subcommand_is_no_client() {
    assert_no_clients(&[
        vec!["fix", "agents"],
        vec!["--model", "haiku", "fix", "agents"],
        vec!["--verbose", "fix", "agents"],
        vec!["mcp", "agents"],
        // 空白を含む 1 語の引数は、語に分けない
        vec!["run agents"],
        vec!["agents run"],
        vec!["--model", "haiku", "run agents"],
        vec!["--verbose", "agents run"],
        // `agents` が無い
        vec![],
        vec!["--verbose"],
        vec!["--model", "haiku"],
    ]);
}

// ===========================================================================
// 基準 4: `claude attach` は変えない(#1113 の決定)
// ===========================================================================

#[test]
fn issue1138_attach_with_a_flag_before_it_is_still_no_client() {
    let cases = [
        vec!["--model", "haiku", "attach", BG_ID],
        vec!["--verbose", "attach", BG_ID],
        vec!["--model=haiku", "attach", BG_ID],
        vec!["--debug", "--verbose", "attach", BG_ID],
        vec!["--add-dir", "/tmp", "--verbose", "attach", BG_ID],
    ];
    assert_no_clients(&cases);
    for args in &cases {
        assert_eq!(World::new(args, NAMING_TITLE).attached_to(BG_ID), None, "claude {}", args.join(" "));
    }
}

#[test]
fn issue1138_attach_ties_only_the_exact_id() {
    for argument in ["fix", BG_NAME, "029608b", "029608b3x", "agents"] {
        let args = ["attach", argument];
        assert!(is_no_client(&args), "claude attach {argument}");
        assert_eq!(World::new(&args, NAMING_TITLE).attached_to(BG_ID), None, "claude attach {argument}");
    }
}

#[test]
fn issue1138_attach_with_the_id_ties_its_session_as_before() {
    for title in [NAMING_TITLE, LIST_TITLE] {
        let world = World::new(&["attach", BG_ID], title);
        assert_eq!(world.rows(), vec![tied(PaneClient::Attach)], "{title:?}");
        assert_eq!(
            world.attached_to(BG_ID),
            Some(AttachedPane { session: "vellis-1".to_string(), tty: Some("ttys014".to_string()), pane_pid: PANE }),
            "{title:?}"
        );
    }
}

#[test]
fn issue1138_an_agent_view_with_flags_is_not_an_attached_pane_of_a_press() {
    let world = World::new(&["--model", "haiku", "agents"], NAMING_TITLE);
    assert_eq!(world.attached_to(BG_ID), None, "a press selects the pane of a `claude attach <id>` only");
}
