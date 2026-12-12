//! 要件102(Agents のパネル)仕上げの直し 1 — 4 つのレビュー(/code-review・/security-review・/verify・reviewer)の指摘のうち、
//! オーケストレーターが「直す」と決めたものの受け入れテスト(Rust の側。docs/requirements/req-102.md の契約4・5・3 の 4・8 の 5・11 の 4・
//! 周回0 の 2・5)。Web の側は src/components/AgentSessionsPanel.req102.wiring.test.ts の末尾(reviewer 3)。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req102c-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。由谷の既定の
//! tmux サーバー・本物の claude / codex・`~/.claude`・`~/.codex` には触れない(Codex の 7501 は `printf` で出す)。
//!
//! ## 実装への契約(test-writer 2026-12-10 直し 1。implementer はこれに従う)
//! ### code 1: Codex のセッションの規則= `agent_panel::codex::is_codex_session_process`(形は変えない)
//! - 名前が codex・tty あり・親が codex でない、は今のまま。そのうえで **argv[1..] のオプションを読み飛ばした後の最初の位置引数**で決める:
//!   無い・`resume`・`fork`・それ以外の語(=プロンプト)→ セッション。次の一覧に入る → セッションでない:
//!   `exec` `e` `review` `login` `logout` `mcp` `plugin` `app-server` `remote-control` `app` `completion` `update` `doctor` `sandbox`
//!   `debug` `queue` `archive` `delete` `unarchive` `migrate-rollouts` `migrate-nfs-db` `exec-server` `features` `help` `agents`
//! - 読み飛ばし方(codex-cli 0.175 の `codex --help` に合わせる): `-` で始まる語(`-` だけの語も)はオプション。値を取るオプション
//!   `-c`/`--config`・`--enable`・`--disable`・`--remote`・`--remote-auth-token-env`・`--env`・`-i`/`--image`・`-m`/`--model`・
//!   `--local-provider`・`-p`/`--profile`・`-s`/`--sandbox`・`-C`/`--cd`・`--add-dir`・`-a`/`--ask-for-approval` は、`--name=value` の形でなければ
//!   **次の 1 語を値として**読み飛ばす。ほかのオプション(`--search`・`--oss`・`--no-alt-screen` など)は値を取らない
//! ### code 2: `pub fn merge_codex_rows(claude: Vec<AgentRow>, codex: Vec<AgentRow>) -> Vec<AgentRow>`(`agent_panel::codex`)
//! - Claude の行は来た順のまま。Codex の行の鍵が Claude の行と同じとき: Claude の行が**記録だけの行(`pid` が `None`)**で Codex の行に
//!   **生きているプロセス(`pid` が `Some`)**があれば、Claude の行をその場で Codex の行に置き換える。それ以外(Claude の行に pid がある・
//!   Codex の行も記録だけ)は Claude の行を残し、その Codex の行は出さない。鍵の重ならない Codex の行は、Claude の行の後に来た順で足す
//! - `agents/state.rs` の `snapshot` はこれで Codex の行を足す(`attach_tmux_sessions(` より前)
//! ### code 3: `pub fn relayed_since_start(record: ProgramStatusRecord, process_started_ms: Option<u64>) -> Option<ProgramStatusRecord>`
//! - `record.changed_at_ms`(=中継のファイルの更新時刻。`read_relayed` が入れる)がプロセスの開始時刻より前 → `None`(`? Unknown`)。
//!   同じか後 → `Some(record)`。開始時刻が引けない(`None`)→ `None`(古い状態を出さない側に倒す)
//! - `snapshot` の `relayed_of` はこれを通す(開始時刻の引き方は実装に任せる。例 `proc_pidinfo` の `pbi_start_tvsec`/`pbi_start_tvusec`)
//! - 中継(`run_tmux_relay`)は、同じ本文が続けて来ても**そのたびにファイルを書き直す**(更新時刻が最後の報告の時刻になる。新しい Codex が
//!   前の Codex と同じ本文を最初に送っても読まれる)
//! ### code 4: `agents/state.rs` の `publish` は `last_published` を入れてから `.emit(` する
//! ### code 5: `pub fn background_row_key(rows: &[AgentRow], sessions: &[ClaudeSession], id: &str) -> Option<String>`(`agent_panel`)
//! - `rows` のうち `Origin::Background` の行で、その行の background のセッション(`open_plan` と同じ引き方=行の `pid`、無ければ
//!   `session_id`)の `id` が `id` のものの鍵。無ければ `None`
//! - `commands/agents.rs` の `agents_terminal_shown` は、窓が前面で表のターミナルが claude-attach のタブ(`ClaudeAttachState` の
//!   `session_of(label, id)` が引ける)なら、`background_row_key(` で引いた鍵を `mark_read(` する(その後の `publish(` は今のまま)
//! ### code 6: 中継の本文の読み方を TS の `parseProgramStatus` と同じ寛さに
//! - `parse_relayed_status`: `:` で切った項目のうち `=` の無いもの・鍵が空のもの・鍵が英小文字だけでないものは飛ばす。項目の順は問わない。
//!   同じ鍵は後のものが勝つ。鍵が 16 バイトを超える項目があれば本文ごと捨てる(TS と同じ)。`id` があれば子の記録なので `None`
//! - 中継(`RelayScanner::push`・`run_tmux_relay`)は **root の本文だけ**を残す: `state` の項目があり `id` の項目が無い本文(順は問わない)。
//!   子の本文(`id=` あり)・`state` の無い本文・`?` は読み流す(ファイルを上書きしない)
//! ### code 9 / reviewer 2: `pub fn with_real_paths(rows: Vec<AgentRow>, root: &Path, home: &str) -> (Vec<AgentRow>, String)`(`agent_panel`)
//! - 各行の cwd(`~` で書かれていれば home で戻す)を実際のパスにそろえて `~` で縮めたものに書き直し、root も実際のパスにそろえて `~` で
//!   縮めたものを 2 つ目に返す(=`AgentPanelListing.root_display`)。解決できない cwd・root はそのまま(書き方だけ `~` で縮める)。
//!   これで Web の `agentPanelFolder(cwd, rootDisplay)` がシンボリックリンクの root・`/tmp` の root でも `.`・`src` を出す
//! - `commands/agent_panel.rs` の `agent_panel_list` は `panel_rows(` の後に `with_real_paths(` を通す
//! ### security 1: `relay::relay_command` は、シェルのクォートを済ませた文字列の `#` を `##` に、`%` を `%%` に替える
//!   (tmux の `pipe-pane` は命令を `sh -c` に渡す前に strftime と書式を展開する)
//! ### reviewer 1 / security 2: `pub fn sessions_after_first_read(&self, timeout: Duration) -> Option<Vec<ClaudeSession>>`(`AgentsState`)
//! - 一覧をもう読んでいればすぐその一覧。まだなら取り直しを起こし(`wake`)、最初の読み取りが終わるか `timeout` まで待つ。読めた → その一覧、
//!   読めない(失敗・時間切れ)→ `None`。待つのは呼んだスレッドだけ(async の command からは `blocking` などで呼ぶ)
//! - `claude_attach_open` は `.sessions()` が `None` のとき `sessions_after_first_read(AGENTS_COMMAND_TIMEOUT)` で待ち、その一覧を
//!   `claude_attach_check(` に渡す(`None` のまま=待っても読めない → attach に任せる)。`.spawn(` より前
//!
//! ## 赤の源
//! `merge_codex_rows`・`relayed_since_start`・`background_row_key`・`with_real_paths`・`AgentsState::sessions_after_first_read` が無いので、
//! このファイルはコンパイルで赤(全テストが巻き込まれる)。
//!
//! ## 判断の記録(test-writer 2026-12-10 直し 1)
//! - code 1 の値を取るオプションの一覧は codex-cli 0.175 の `codex --help` から取った(`-` の次の語を一律に値とみなす案は `--search review` を
//!   セッションと誤るので採らない)。`-i/--image <FILE>...` は 1 語の値として扱う(後ろの語を全部画像とみなすと `codex -i a.png "fix"` の
//!   プロンプトを失うので、1 語に倒す)
//! - code 3 で開始時刻が引けないときは読まない側(`? Unknown`)に倒した(古い Done を未読で出すより正直)。同じ本文を書き直さない中継では、
//!   起こし直した Codex が前と同じ本文(例 `state=idle:app=codex`)を最初に送ると `? Unknown` のままになるので、書き直しも契約に入れた
//! - code 5 は claude-attach の PTY の id → background の id → 行の鍵 → 既存の `mark_read` の道にした(`AgentsState` に一覧を外から入れる口が
//!   無いので、引き方を純関数 `background_row_key` で固定し、command の配線は走査で固定する)
//! - code 9 は `AgentRow`・`AgentPanelListing` に欄を足さず(既存のテストがリテラルで作っている)、一覧の行の cwd と root_display を実際の
//!   パスにそろえる形にした(Web の `agentPanelFolder` はそのまま)
//! - reviewer 1 の待ちは `AgentsState` の外から一覧を入れられないので、「まだ読んでいなければ待つ・待っても読めなければ None」を
//!   既定の状態(取り直しが走らない)で時間の上限まで待つことで確かめ、command の配線は走査で固定する

use std::collections::BTreeSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use vellis_lib::agent_panel::codex::{is_codex_session_process, parse_relayed_status, CODEX_APP};
use vellis_lib::agent_panel::relay::{relay_command, run_tmux_relay, RelayScanner};
use vellis_lib::agent_panel::{claude_attach_check, ClaudeAttachState, CLAUDE_ATTACH_GONE_ERROR};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::process::ProcessFacts;
use vellis_lib::agents::program_status::{BlockedKind, ProgramStatusRecord, RecordState};
use vellis_lib::agents::table::{display, AgentRow, Origin, RowStatus};
use vellis_lib::agents::AgentsState;
use vellis_lib::tmux::{tmux_clean_env, TmuxClient, TMUX_FALLBACK_PATHS};

const WAIT: Duration = Duration::from_secs(10);
const NOW: u64 = 1_796_500_000_000;

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req102b.rs と同じ読み方
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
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

fn code_of(rel: &str) -> String {
    strip_line_comments(&read_source_or_empty(rel))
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

fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if cond() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    cond()
}

fn read_or_empty(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_default()
}

// ---------------------------------------------------------------------------
// 直し 1 の新しい口(形を固定する。中身は実装の関数をそのまま呼ぶ)
// ---------------------------------------------------------------------------

fn merge_codex_rows(claude: Vec<AgentRow>, codex: Vec<AgentRow>) -> Vec<AgentRow> {
    vellis_lib::agent_panel::codex::merge_codex_rows(claude, codex)
}

fn relayed_since_start(record: ProgramStatusRecord, process_started_ms: Option<u64>) -> Option<ProgramStatusRecord> {
    vellis_lib::agent_panel::codex::relayed_since_start(record, process_started_ms)
}

fn background_row_key(rows: &[AgentRow], sessions: &[ClaudeSession], id: &str) -> Option<String> {
    vellis_lib::agent_panel::background_row_key(rows, sessions, id)
}

fn with_real_paths(rows: Vec<AgentRow>, root: &Path, home: &str) -> (Vec<AgentRow>, String) {
    vellis_lib::agent_panel::with_real_paths(rows, root, home)
}

fn sessions_after_first_read(state: &AgentsState, timeout: Duration) -> Option<Vec<ClaudeSession>> {
    state.sessions_after_first_read(timeout)
}

// ---------------------------------------------------------------------------
// helpers(行・記録・セッション)
// ---------------------------------------------------------------------------

fn facts(parent: i32, name: &str, args: &[&str]) -> ProcessFacts {
    ProcessFacts { parent, name: name.to_string(), args: args.iter().map(|a| a.to_string()).collect(), exe_path: None }
}

fn row(key: &str, kind: &'static str, origin: Origin, status: RowStatus, pid: Option<i32>) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind,
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: None,
        session_id: None,
        pid,
        started_at_ms: None,
        changed_at_ms: NOW,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn vellis(session_id: u32) -> Origin {
    Origin::Vellis { session_id, label: "main".into(), root_name: "vellis".into(), tab_title: "Terminal".into() }
}

fn keys_and_kinds(rows: &[AgentRow]) -> Vec<(String, &'static str)> {
    rows.iter().map(|r| (r.key.clone(), r.kind)).collect()
}

fn codex_record(state: RecordState, changed_at_ms: u64) -> ProgramStatusRecord {
    ProgramStatusRecord {
        id: None,
        state,
        kind: None,
        progress: None,
        app: Some(CODEX_APP.to_string()),
        title: None,
        msg: None,
        changed_at_ms,
    }
}

fn background_session(pid: Option<i32>, id: &str, session_id: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(session_id.to_string()),
        pid,
        cwd: Some("/Users/someone/work/vellis".to_string()),
        kind: Some(SessionKind::Background),
        name: Some("nightly".to_string()),
        ..Default::default()
    }
}

// ---------------------------------------------------------------------------
// code 1: Codex のセッションの規則(対話でないサブコマンドを除く形)
// ---------------------------------------------------------------------------

/// 除く一覧(codex-cli 0.175 の `codex --help` の Commands のうち、対話のセッションでないもの)。
const NOT_SESSIONS: [&str; 25] = [
    "exec", "e", "review", "login", "logout", "mcp", "plugin", "app-server", "remote-control", "app", "completion", "update", "doctor",
    "sandbox", "debug", "queue", "archive", "delete", "unarchive", "migrate-rollouts", "migrate-nfs-db", "exec-server", "features", "help",
    "agents",
];

fn take(args: &[&str]) -> bool {
    is_codex_session_process(&facts(90, "codex", args), Some(&facts(80, "zsh", &["-zsh"])), true)
}

#[test]
fn fix1_code1_a_prompt_makes_a_session() {
    for args in [
        &["codex", "fix the bug"][..],
        &["codex", "fix"],
        &["codex", "1800"],
        &["codex", "review the diff please"],
        &["codex", "--search", "explain this repo"],
        &["codex", "--oss", "hello"],
    ] {
        assert!(take(args), "{args:?}: `codex [OPTIONS] [PROMPT]` is an interactive session (code-review 1)");
    }
}

#[test]
fn fix1_code1_options_and_their_values_are_skipped_before_the_first_word() {
    for args in [
        &["codex", "-c", "model=o3"][..],
        &["codex", "-c", "k=v", "hello"],
        &["codex", "--config", "k=v", "resume"],
        &["codex", "--config=k=v", "fork"],
        &["codex", "-m", "o3", "fix it"],
        &["codex", "-m", "exec"],
        &["codex", "--model", "review", "go"],
        &["codex", "--model=o3"],
        &["codex", "-C", "/tmp/x", "go"],
        &["codex", "--cd", "/tmp/x"],
        &["codex", "-s", "workspace-write", "-a", "on-request"],
        &["codex", "--sandbox", "read-only", "--ask-for-approval", "never", "go"],
        &["codex", "-p", "work"],
        &["codex", "--profile", "work", "resume", "--last"],
        &["codex", "--enable", "foo", "--disable", "bar", "hi"],
        &["codex", "--add-dir", "/tmp/a", "hi"],
        &["codex", "--oss", "--local-provider", "ollama"],
        &["codex", "--remote", "ws://127.0.0.1:9", "--remote-auth-token-env", "TOKEN"],
        &["codex", "--cloud", "--env", "e1", "hi"],
        &["codex", "--search", "--no-alt-screen"],
        &["codex", "--no-alt-screen", "fork"],
        &["codex", "--dangerously-bypass-approvals-and-sandbox", "resume", "abc"],
        &["codex", "-"],
        &["codex", "-", "x"],
    ] {
        assert!(take(args), "{args:?}: a session — an option's value is not the first word (exec / review as a value too)");
    }
}

#[test]
fn fix1_code1_a_subcommand_that_is_not_a_session_is_left_out_even_after_options() {
    for sub in NOT_SESSIONS {
        assert!(!take(&["codex", sub]), "codex {sub} is not an interactive session");
        assert!(!take(&["codex", sub, "x"]), "codex {sub} x is not an interactive session");
        assert!(!take(&["codex", "-c", "k=v", sub, "x"]), "codex -c k=v {sub} … : the subcommand after an option and its value");
        assert!(!take(&["/opt/homebrew/bin/codex", "-m", "o3", sub]), "/…/codex -m o3 {sub}");
    }
    for args in [
        &["codex", "--search", "review"][..],
        &["codex", "--no-alt-screen", "login"],
        &["codex", "--cd=/tmp/x", "exec", "fix"],
        &["codex", "--model=o3", "doctor"],
        &["codex", "-C", "/tmp/x", "app-server", "--listen", "unix:///tmp/s"],
        &["codex", "--oss", "--local-provider", "ollama", "e", "fix"],
    ] {
        assert!(!take(args), "{args:?}: a flag without a value, or an option written with =, then a subcommand that is not a session");
    }
}

#[test]
fn fix1_code1_tty_parent_and_name_are_checked_as_before() {
    let zsh = facts(80, "zsh", &["-zsh"]);
    let prompt = facts(90, "codex", &["codex", "fix the bug"]);
    assert!(!is_codex_session_process(&prompt, Some(&zsh), false), "no controlling terminal: not a session");
    assert!(!is_codex_session_process(&prompt, Some(&facts(70, "codex", &["codex"])), true), "a child of a codex: not a session");
    assert!(!is_codex_session_process(&facts(90, "node", &["node", "/opt/homebrew/bin/codex", "fix"]), Some(&zsh), true), "node is never taken");
    assert!(is_codex_session_process(&prompt, None, true), "an unknown parent is not a codex");
}

// ---------------------------------------------------------------------------
// code 2: 同じタブの記録だけの Claude の行より、生きている Codex の行
// ---------------------------------------------------------------------------

#[test]
fn fix1_code2_a_live_codex_replaces_a_claude_row_made_of_records_only() {
    let claude = vec![
        row("pid:10", "claude", Origin::Tmux { tty: Some("ttys010".into()), session: None }, RowStatus::Working(None), Some(10)),
        row("terminal:3", "claude", vellis(3), RowStatus::Done, None),
        row("pid:20", "claude", Origin::Other { tty: None }, RowStatus::Idle, Some(20)),
    ];
    let codex = vec![
        row("terminal:3", "codex", vellis(3), RowStatus::Working(None), Some(160)),
        row("pid:100", "codex", Origin::Tmux { tty: Some("ttys011".into()), session: None }, RowStatus::Unknown(None), Some(100)),
    ];
    let merged = merge_codex_rows(claude, codex);
    assert_eq!(
        keys_and_kinds(&merged),
        vec![
            ("pid:10".to_string(), "claude"),
            ("terminal:3".to_string(), "codex"),
            ("pid:20".to_string(), "claude"),
            ("pid:100".to_string(), "codex"),
        ],
        "the old Claude Code of tab 3 (records only) gives way to the Codex running there now, in its place; the other Codex rows follow"
    );
    let tab = merged.iter().find(|r| r.key == "terminal:3").unwrap();
    assert_eq!(tab.status, RowStatus::Working(None), "the Codex row as it is");
    assert_eq!(tab.pid, Some(160));
}

#[test]
fn fix1_code2_a_claude_row_with_a_process_stays_and_records_only_codex_does_not_replace() {
    let live_claude = vec![row("terminal:3", "claude", vellis(3), RowStatus::Working(None), Some(4101))];
    let live_codex = vec![row("terminal:3", "codex", vellis(3), RowStatus::Idle, Some(160))];
    assert_eq!(
        keys_and_kinds(&merge_codex_rows(live_claude, live_codex)),
        vec![("terminal:3".to_string(), "claude")],
        "a live Claude Code in the tab keeps its row (as before)"
    );
    let records_claude = vec![row("terminal:3", "claude", vellis(3), RowStatus::Idle, None)];
    let records_codex = vec![row("terminal:3", "codex", vellis(3), RowStatus::Working(None), None)];
    assert_eq!(
        keys_and_kinds(&merge_codex_rows(records_claude, records_codex)),
        vec![("terminal:3".to_string(), "claude")],
        "both made of records only: the Claude row stays (as before)"
    );
    assert!(merge_codex_rows(Vec::new(), Vec::new()).is_empty());
}

#[test]
fn fix1_code2_the_snapshot_merges_the_codex_rows_before_the_tmux_names() {
    let body = fn_body(&code_of("src/agents/state.rs"), "snapshot");
    let merge = body.find("merge_codex_rows(").expect("snapshot adds the Codex rows through merge_codex_rows (code-review 2)");
    let names = body.find("attach_tmux_sessions(").expect("snapshot calls attach_tmux_sessions");
    assert!(merge < names, "the merged rows get the tmux names, the roots and the machines");
}

// ---------------------------------------------------------------------------
// code 3: 中継のファイルがそのプロセスより古ければ読まない
// ---------------------------------------------------------------------------

#[test]
fn fix1_code3_a_relayed_record_older_than_the_process_is_not_read() {
    let started = NOW;
    let before = codex_record(RecordState::Done, started - 1);
    assert_eq!(relayed_since_start(before, Some(started)), None, "written for the Codex before this one in the pane: ? Unknown (code-review 3)");
    let long_before = codex_record(RecordState::Working, started - 3_600_000);
    assert_eq!(relayed_since_start(long_before, Some(started)), None);
    let same = codex_record(RecordState::Working, started);
    assert_eq!(relayed_since_start(same.clone(), Some(started)), Some(same), "written as it started: read");
    let after = codex_record(RecordState::Done, started + 1);
    assert_eq!(relayed_since_start(after.clone(), Some(started)), Some(after), "written by this Codex: read");
    let unknown = codex_record(RecordState::Working, started + 5_000);
    assert_eq!(relayed_since_start(unknown, None), None, "no start time: not read (never an old state)");
}

#[test]
fn fix1_code3_the_snapshot_reads_the_relay_through_the_start_time_check() {
    let body = fn_body(&code_of("src/agents/state.rs"), "snapshot");
    assert!(body.contains("read_relayed("), "the relay's file is read as before");
    assert!(body.contains("relayed_since_start("), "…and kept only when it is not older than the process (code-review 3)");
}

/// 2 つ目の塊を返す前に待ち、その時刻を控える読み手。
struct Paced {
    chunks: Vec<Vec<u8>>,
    pause: Duration,
    second_at: Arc<Mutex<Option<SystemTime>>>,
    served: usize,
}

impl Read for Paced {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.chunks.is_empty() {
            return Ok(0);
        }
        if self.served == 1 {
            std::thread::sleep(self.pause);
            *self.second_at.lock().unwrap() = Some(SystemTime::now());
        }
        let chunk = self.chunks.remove(0);
        let n = chunk.len().min(buf.len());
        buf[..n].copy_from_slice(&chunk[..n]);
        self.served += 1;
        Ok(n)
    }
}

#[test]
fn fix1_code3_the_relay_rewrites_the_same_body_so_the_file_time_is_the_latest_report() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-5");
    let second_at = Arc::new(Mutex::new(None));
    let body = b"\x1b]7501;state=idle:app=codex\x07".to_vec();
    let input = Paced { chunks: vec![body.clone(), body], pause: Duration::from_millis(400), second_at: second_at.clone(), served: 0 };
    run_tmux_relay(input, &file).expect("the relay ends at the end of its input");
    assert_eq!(read_or_empty(&file), "state=idle:app=codex");
    let second = second_at.lock().unwrap().expect("the second report was read");
    let modified = std::fs::metadata(&file).unwrap().modified().unwrap();
    assert!(
        modified + Duration::from_millis(5) >= second,
        "the same body again is written again: the file's time is the last report's ({:?} < {:?}), so a Codex started again in the pane that sends the same state first is read",
        modified.duration_since(UNIX_EPOCH).unwrap(),
        second.duration_since(UNIX_EPOCH).unwrap()
    );
}

// ---------------------------------------------------------------------------
// code 4: publish は last_published を入れてから知らせる
// ---------------------------------------------------------------------------

#[test]
fn fix1_code4_publish_stores_the_list_before_it_tells_the_windows() {
    let body = fn_body(&code_of("src/agents/state.rs"), "publish");
    let stored = body.find("last_published").expect("publish stores the list it sends (requirements.md #102)");
    let emitted = body.find(".emit(").expect("publish sends the list to the windows");
    assert!(
        stored < emitted,
        "last_published is set before the event goes out: a panel that reads agent_panel_list on the event gets this list, not the one before (code-review 4)"
    );
}

// ---------------------------------------------------------------------------
// code 5: claude-attach のタブを表にして見たら、その id の Background の行の Done も既読
// ---------------------------------------------------------------------------

#[test]
fn fix1_code5_the_background_row_of_an_attach_id_is_found_by_its_pid_or_session_id() {
    let sessions = vec![
        background_session(Some(45898), "d14cba8b", "d14cba8b-6336-40e6-806c-16130d274549"),
        background_session(None, "a1b2c3d4", "a1b2c3d4-0000-0000-0000-000000000000"),
    ];
    let mut by_pid = row("pid:45898", "claude", Origin::Background { tty: None }, RowStatus::Done, Some(45898));
    by_pid.session_id = Some("d14cba8b-6336-40e6-806c-16130d274549".into());
    let mut by_session = row("session:a1b2c3d4", "claude", Origin::Background { tty: None }, RowStatus::Done, None);
    by_session.session_id = Some("a1b2c3d4-0000-0000-0000-000000000000".into());
    let mut not_background = row("pid:777", "claude", Origin::Other { tty: None }, RowStatus::Done, Some(777));
    not_background.session_id = Some("zzz".into());
    let rows = vec![not_background, by_pid, by_session];
    assert_eq!(background_row_key(&rows, &sessions, "d14cba8b").as_deref(), Some("pid:45898"), "by the row's pid (as open_plan)");
    assert_eq!(background_row_key(&rows, &sessions, "a1b2c3d4").as_deref(), Some("session:a1b2c3d4"), "by the row's session id");
    assert_eq!(background_row_key(&rows, &sessions, "ffff0000"), None, "an id not in the list");
    assert_eq!(background_row_key(&[], &sessions, "d14cba8b"), None, "no row");
    let other = vec![ClaudeSession { kind: Some(SessionKind::Interactive), ..background_session(Some(777), "e5f6a7b8", "zzz") }];
    let only_other = vec![row("pid:777", "claude", Origin::Other { tty: None }, RowStatus::Done, Some(777))];
    assert_eq!(background_row_key(&only_other, &other, "e5f6a7b8"), None, "only a Background row");
}

#[test]
fn fix1_code5_the_attach_table_answers_the_id_of_a_tab() {
    let table = ClaudeAttachState::default();
    table.register("main", 12, "d14cba8b");
    assert_eq!(table.session_of("main", 12).as_deref(), Some("d14cba8b"));
    assert_eq!(table.session_of("main", 13), None);
    assert_eq!(table.session_of("vellis-2", 12), None, "another window's terminal 12 is another tab");
}

#[test]
fn fix1_code5_the_shown_terminal_marks_its_background_row_read() {
    let body = fn_body(&code_of("src/commands/agents.rs"), "agents_terminal_shown");
    let shown = body.find("terminal_shown(").expect("the shown terminal is told to AgentsState as before (要件94 契約5)");
    assert!(body.contains("session_of("), "the claude-attach tab of the shown terminal (ClaudeAttachState::session_of) (code-review 5)");
    assert!(body.contains("background_row_key("), "…its Background row");
    let mark = body.find("mark_read(").expect("…is marked read like a pressed row (契約3 の 4)");
    let publish = body.rfind("publish(").expect("the list goes out again");
    assert!(shown < publish && mark < publish, "marked before the list goes out");
}

// ---------------------------------------------------------------------------
// code 6: 中継の本文の読み方(TS の parseProgramStatus と同じ寛さ・root だけ)
// ---------------------------------------------------------------------------

#[test]
fn fix1_code6_parse_relayed_status_is_as_lenient_as_the_terminal_tabs() {
    let state = |body: &str| parse_relayed_status(body, 7).map(|r| (r.state, r.kind));
    let working = Some((RecordState::Working, None));
    assert_eq!(state("app=codex:state=working"), working, "the order of the fields does not matter");
    assert_eq!(state("state=working:junk:app=codex"), working, "a field without = is skipped");
    assert_eq!(state("state=working:app=codex:"), working, "a trailing :");
    assert_eq!(state(":state=working::app=codex"), working, "empty fields");
    assert_eq!(state("state=working:=x:app=codex"), working, "an empty key is skipped");
    assert_eq!(state("state=working:Weird=1:app=codex"), working, "a key that is not lower-case letters is skipped");
    assert_eq!(state("state=working:progress=40:app=codex:title=Zml4"), working, "other fields are ignored");
    assert_eq!(state("state=idle:app=codex:state=working"), working, "the last value of a key wins");
    assert_eq!(state("kind=question:app=codex:state=blocked"), Some((RecordState::Blocked, Some(BlockedKind::Question))));
    let r = parse_relayed_status("app=codex:state=done", 42).expect("a codex record");
    assert_eq!((r.id, r.app.as_deref(), r.changed_at_ms), (None, Some("codex"), 42), "the root record of the pane");
    for bad in [
        "state=working:app=codex:id=a1",
        "id=a1:state=working:app=codex",
        "app=codex",
        "app=codex:state=sleeping",
        "app=codex:state=clear",
        "state=working:app=claude-code",
        "state=working:app=codex:averyveryverylongkey=1",
    ] {
        assert_eq!(parse_relayed_status(bad, 1), None, "{bad:?}: a child, no / unknown / clear state, another app, or a key over 16 bytes (as TS)");
    }
}

#[test]
fn fix1_code6_the_relay_keeps_the_root_body_only() {
    let mut sc = RelayScanner::default();
    assert_eq!(
        sc.push(b"\x1b]7501;app=codex:state=working\x07"),
        Some("app=codex:state=working".to_string()),
        "a root body whose state is not first"
    );
    assert_eq!(
        sc.push(b"\x1b]7501;state=working:app=codex\x07\x1b]7501;state=done:app=codex:id=sub1\x07"),
        Some("state=working:app=codex".to_string()),
        "a child's body after it does not replace the root's"
    );
    assert_eq!(sc.push(b"\x1b]7501;id=sub2:state=working:app=codex\x1b\\"), None, "a child's body alone: nothing to write");
    assert_eq!(sc.push(b"\x1b]7501;app=codex\x07"), None, "no state: not a status");
    assert_eq!(sc.push(b"\x1b]7501;?\x07"), None, "a query");
    assert_eq!(sc.push(b"\x1b]7501;state=idle:app=codex\x07"), Some("state=idle:app=codex".to_string()));
}

#[test]
fn fix1_code6_the_relay_file_is_not_overwritten_by_a_child() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-6");
    let input: &[u8] = b"\x1b]7501;state=working:app=codex\x07text\x1b]7501;state=done:app=codex:id=sub1\x07\x1b]7501;id=sub2:state=working:app=codex\x1b\\";
    run_tmux_relay(input, &file).expect("the relay ends at the end of its input");
    assert_eq!(read_or_empty(&file), "state=working:app=codex", "the pane's (root) state, not a child's (code-review 6)");
    let only_children = dir.path().join("tmux-pane-7");
    run_tmux_relay(&b"\x1b]7501;state=done:app=codex:id=sub1\x07"[..], &only_children).unwrap();
    assert!(!only_children.exists(), "children only: no file");
}

// ---------------------------------------------------------------------------
// code 9 / reviewer 2: フォルダは実際のパスでそろえた root からの相対
// ---------------------------------------------------------------------------

/// Web の `agentPanelFolder`(src/lib/agents/agent-panel.ts)と同じ文字の比べ方。
fn web_folder(cwd: &str, root_display: &str) -> String {
    let trim = |p: &str| {
        let t = p.trim_end_matches('/');
        if t.is_empty() && p.starts_with('/') {
            "/".to_string()
        } else {
            t.to_string()
        }
    };
    let (path, root) = (trim(cwd), trim(root_display));
    if path == root {
        return ".".to_string();
    }
    let prefix = if root == "/" { "/".to_string() } else { format!("{root}/") };
    if !root.is_empty() && path.starts_with(&prefix) {
        return path[prefix.len()..].to_string();
    }
    cwd.to_string()
}

fn with_cwd(key: &str, cwd: &str) -> AgentRow {
    AgentRow { cwd: Some(cwd.to_string()), ..row(key, "claude", Origin::Other { tty: None }, RowStatus::Idle, None) }
}

fn cwd_of<'a>(rows: &'a [AgentRow], key: &str) -> &'a str {
    rows.iter().find(|r| r.key == key).and_then(|r| r.cwd.as_deref()).unwrap_or_else(|| panic!("row {key} with a cwd"))
}

#[test]
fn fix1_code9_a_symlinked_root_gives_dot_and_src() {
    let dir = tempfile::tempdir().unwrap();
    let real = dir.path().join("real");
    std::fs::create_dir_all(real.join("src")).unwrap();
    let link = dir.path().join("link");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let real_canon = real.canonicalize().unwrap();
    let home = "/Users/nobody-req102c";
    let rows = vec![
        with_cwd("root", &real_canon.to_string_lossy()),
        with_cwd("src", &real_canon.join("src").to_string_lossy()),
        with_cwd("via-link", &link.join("src").to_string_lossy()),
        with_cwd("gone", "/nonexistent-req102c/zzz"),
    ];
    let (out, root_display) = with_real_paths(rows, &link, home);
    assert_eq!(root_display, real_canon.to_string_lossy(), "the root as its real path (the root was a symlink)");
    assert_eq!(cwd_of(&out, "root"), real_canon.to_string_lossy());
    assert_eq!(cwd_of(&out, "via-link"), real_canon.join("src").to_string_lossy(), "a cwd written through the link is its real path too");
    assert_eq!(cwd_of(&out, "gone"), "/nonexistent-req102c/zzz", "a cwd that cannot be resolved stays as it is");
    assert_eq!(web_folder(cwd_of(&out, "root"), &root_display), ".", "the root itself is . (AC-102-4)");
    assert_eq!(web_folder(cwd_of(&out, "src"), &root_display), "src");
    assert_eq!(web_folder(cwd_of(&out, "via-link"), &root_display), "src");
    assert_eq!(keys_and_kinds(&out).len(), 4, "no row is added or dropped");
}

#[test]
fn fix1_code9_a_tmp_root_gives_dot_and_src() {
    let dir = tempfile::Builder::new().prefix("req102c-").tempdir_in("/tmp").unwrap();
    std::fs::create_dir_all(dir.path().join("src")).unwrap();
    let root = dir.path().to_path_buf();
    assert!(root.starts_with("/tmp"), "test setup: the root is written under /tmp: {root:?}");
    let private = Path::new("/private").join(root.strip_prefix("/").unwrap());
    let rows = vec![with_cwd("root", &private.to_string_lossy()), with_cwd("src", &private.join("src").to_string_lossy())];
    let (out, root_display) = with_real_paths(rows, &root, "/Users/nobody-req102c");
    assert_eq!(web_folder(cwd_of(&out, "root"), &root_display), ".", "/tmp/x and /private/tmp/x are the same folder");
    assert_eq!(web_folder(cwd_of(&out, "src"), &root_display), "src");
}

#[test]
fn fix1_code9_paths_under_home_are_written_with_a_tilde_the_same_way_on_both_sides() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let real = home.join("work").join("vellis");
    std::fs::create_dir_all(real.join("docs")).unwrap();
    let link = home.join("v");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let home_str = home.to_string_lossy().into_owned();
    let rows = vec![with_cwd("tilde", "~/work/vellis/docs"), with_cwd("abs", &real.to_string_lossy())];
    let (out, root_display) = with_real_paths(rows, &link, &home_str);
    assert_eq!(root_display, "~/work/vellis", "written with ~ like the rows' cwd");
    assert_eq!(cwd_of(&out, "tilde"), "~/work/vellis/docs");
    assert_eq!(cwd_of(&out, "abs"), "~/work/vellis");
    assert_eq!(web_folder(cwd_of(&out, "tilde"), &root_display), "docs");
    assert_eq!(web_folder(cwd_of(&out, "abs"), &root_display), ".");
    // home 自体がシンボリックリンクの書き方(/var/folders → /private/var/folders)でも、両方が同じ書き方になる
    let loose_home = dir.path().to_string_lossy().into_owned();
    let (out2, root2) = with_real_paths(vec![with_cwd("abs", &real.join("docs").to_string_lossy())], &link, &loose_home);
    assert_eq!(web_folder(cwd_of(&out2, "abs"), &root2), "docs", "home written loosely: still the same form on both sides");
}

#[test]
fn fix1_code9_the_listing_writes_the_real_paths() {
    let body = fn_body(&code_of("src/commands/agent_panel.rs"), "agent_panel_list");
    let rows = body.find("panel_rows(").expect("the panel's range of the one snapshot (as before)");
    let real = body.find("with_real_paths(").expect("the rows' cwd and root_display are written as real paths (code-review 9 / reviewer 2)");
    assert!(rows < real, "the range first, then the paths");
}

// ---------------------------------------------------------------------------
// security 1: 中継の命令は tmux の書式の展開を受ける(# → ##・% → %%)
// ---------------------------------------------------------------------------

/// `##` と `%%` を除いた後に、`#`・`%` が残らない。
fn no_bare(text: &str, c: char) -> bool {
    let pair: String = [c, c].iter().collect();
    !text.replace(&pair, "").contains(c)
}

#[test]
fn fix1_security1_the_relay_command_escapes_tmux_formats_and_strftime() {
    let cmd = relay_command(Path::new("/Users/someone/#Tools/Vellis.app/Contents/MacOS/vellis"), Path::new("/c/a#{pane_id}%Y#T%%/tmux-pane-3"));
    assert_eq!(
        cmd,
        "'/Users/someone/##Tools/Vellis.app/Contents/MacOS/vellis' --agents-tmux-relay '/c/a##{pane_id}%%Y##T%%%%/tmux-pane-3'",
        "quoted for the shell first, then # → ## and % → %% (tmux turns them back)"
    );
    for (exe, file) in [
        ("/a/#W/v", "/b/f"),
        ("/a/v", "/b/%H%M#S/f"),
        ("/a/it's #T/v", "/b/x'#{pane_title}'%/f"),
        ("/plain/v", "/plain/f"),
    ] {
        let cmd = relay_command(Path::new(exe), Path::new(file));
        assert!(no_bare(&cmd, '#'), "{cmd:?}: no # that tmux would expand");
        assert!(no_bare(&cmd, '%'), "{cmd:?}: no % that strftime would expand");
    }
    assert_eq!(
        relay_command(Path::new("/tmp/it's/vellis"), Path::new("/tmp/a'b")),
        "'/tmp/it'\\''s/vellis' --agents-tmux-relay '/tmp/a'\\''b'",
        "the single quote as before"
    );
}

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 試験用のサーバー。Drop で kill-server と自分のソケットのファイルの削除(既定のサーバーには触れない)。
struct TestServer {
    client: TmuxClient,
    socket: String,
}

impl TestServer {
    fn new(name: &str) -> Self {
        let socket = format!("req102c-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        Self { client, socket }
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

    fn pane_of(&self, session_id: &str) -> String {
        self.raw(&["list-panes", "-t", session_id, "-F", "#{pane_id}"]).lines().next().expect("a pane").to_string()
    }
}

impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req102c-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

#[test]
fn fix1_security1_a_relay_file_with_hash_and_percent_is_written_and_nothing_is_injected_on_a_real_server() {
    let server = TestServer::new("inject");
    let dir = tempfile::tempdir().unwrap();
    let odd_name = "d#Wz%Y";
    let odd = dir.path().join(odd_name);
    std::fs::create_dir_all(&odd).unwrap();
    let file = odd.join("tmux-pane-x");
    let pwned = dir.path().join("pwned");
    assert!(!pwned.to_string_lossy().contains('\''), "test setup: the marker's path has no quote");
    let id = server.client.new_session("codex", dir.path()).expect("new-session");
    let pane = server.pane_of(&id);
    // 窓の名前に、クォートを閉じて命令を足す文字を入れる(#W が展開されれば、tmux のサーバーの sh が touch を走らせる)。
    // rename-window は automatic-rename を切るので、名前は変わらない。
    let evil = format!("x'; touch {}; echo '", pwned.to_string_lossy());
    server.raw(&["rename-window", "-t", &id, &evil]);
    assert_eq!(server.raw(&["display-message", "-p", "-t", &pane, "#{window_name}"]), evil, "test setup: the window's name");
    let command = relay_command(Path::new(env!("CARGO_BIN_EXE_vellis")), &file);
    assert_eq!(server.client.pipe_relay_if_free(&pane, &command), Ok(true), "the relay is attached");
    server.client.send_line(&id, r"printf '\033]7501;state=working:app=codex\007'").expect("send-keys");
    assert!(
        wait_until(WAIT, || read_or_empty(&file) == "state=working:app=codex"),
        "the relay wrote to the file whose path holds # and % as they are: {:?} (entries: {:?})",
        read_or_empty(&file),
        std::fs::read_dir(dir.path()).map(|d| d.flatten().map(|e| e.file_name()).collect::<Vec<_>>()).unwrap_or_default()
    );
    std::thread::sleep(Duration::from_millis(300));
    assert!(!pwned.exists(), "nothing from the window's name ran (security 1)");
    let entries: BTreeSet<String> =
        std::fs::read_dir(dir.path()).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    assert_eq!(entries, [odd_name.to_string()].into_iter().collect(), "no other file was made next to it");
}

// ---------------------------------------------------------------------------
// reviewer 1 / security 2: 一覧をまだ読んでいなければ、最初の読み取りを待って決める
// ---------------------------------------------------------------------------

#[test]
fn fix1_reviewer1_before_the_first_read_the_attach_waits_for_it_with_a_bound() {
    let state = AgentsState::default();
    assert_eq!(state.sessions(), None, "no list read yet");
    let timeout = Duration::from_millis(400);
    let started = Instant::now();
    let read = sessions_after_first_read(&state, timeout);
    let waited = started.elapsed();
    assert_eq!(read, None, "nothing reads the list here (no poller): still nothing after the wait");
    assert!(waited >= Duration::from_millis(350), "it waited for the first read ({waited:?})");
    assert!(waited < Duration::from_secs(3), "…but not past its bound ({waited:?})");
    // 待っても読めない → None のまま claude_attach_check に渡す=attach に任せる。読めた一覧に無ければ gone
    assert_eq!(claude_attach_check("d14cba8b", read.as_deref()), Ok(()));
    let listed = vec![background_session(Some(45898), "d14cba8b", "d14cba8b-6336")];
    assert_eq!(claude_attach_check("a1b2c3d4", Some(listed.as_slice())), Err(CLAUDE_ATTACH_GONE_ERROR.to_string()));
}

#[test]
fn fix1_reviewer1_the_attach_command_waits_for_the_first_read_before_it_checks() {
    let body = fn_body(&code_of("src/commands/agent_panel.rs"), "claude_attach_open");
    let wait = body.find("sessions_after_first_read(").expect("claude_attach_open waits for the first read when none has been made (reviewer 1)");
    assert!(body[wait..].contains("AGENTS_COMMAND_TIMEOUT"), "…bounded by AGENTS_COMMAND_TIMEOUT");
    let check = body.find("claude_attach_check(").expect("the id is checked (as before)");
    let spawn = body.find(".spawn(").expect("the attach runs on a PTY");
    assert!(wait < check && check < spawn, "wait → check → spawn");
}
