//! 要件102(Agents のパネル)ステージ1 周回2 の受け入れテスト — Rust 側(docs/requirements/req-102.md 契約3・7・8・9・11)。
//! 対象= AC-102-6・7・8・9・10・11・14 の Rust の側と、パネルが表に出ていることを知らせる command(AC-102-5 の残り)。
//! Web の側は src/components/AgentSessionsPanel.req102.wiring.test.ts・src/components/TerminalView.req102-attach.wiring.test.ts・
//! src/lib/layout/claude-attach-tab.req102.acceptance.test.ts・src/lib/layout/agents-panel-open.page-wiring.req102.acceptance.test.ts。
//!
//! 実際の tmux は**試験用のソケット**(`tmux -L req102b-<pid>-<名前> -f /dev/null`)だけで動かし、Drop で `kill-server` する。
//! そのサーバーの `default-shell` は、PATH を偽の bin(偽の `claude`・`codex`=印のファイルを書いて眠るだけ)と `/usr/bin:/bin` に絞り、
//! HOME を一時のフォルダにする偽のシェルにする(試験の用意として、試験用のサーバーにだけ `set-option` を送る)。由谷の既定の tmux・本物の
//! claude / codex・`~/.claude`・`~/.codex` には触れない。Codex に見立てたプロセスは `/bin/cat` を `codex` の名前で写したもの。
//!
//! ## 実装への契約(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::agent_panel`(`src-tauri/src/agent_panel/mod.rs`。周回1 の `rows_in_root`・`panel_rows` の隣)
//! - `pub const AGENT_PANE_NOT_FOUND_MESSAGE: &str = "Could not find the tmux pane of this agent.";`(契約7 の 2 の 4)
//! - `pub fn cannot_show_message(place: &str) -> String` = `Running in <place> — it can't be shown here.`(— は U+2014。契約7 の 4)。
//!   `<place>` は `Origin::place_kind().title()`(`iTerm`・`Claude app`・`Terminal`・`Other` …)
//! - `pub const CLAUDE_ATTACH_GONE_ERROR: &str = "claude-attach: the background session is gone";`(TS の
//!   `src/lib/layout/claude-attach-tabs.ts` の `CLAUDE_ATTACH_GONE_ERROR` と同じ綴り。Web が `Background session <名前> is no longer running.` にする)
//! - `pub fn is_claude_attach_id(s: &str) -> bool`(英数字と `-` `_` だけ・1〜64 文字・先頭は英数字。契約11 の 4)
//! - `pub fn claude_attach_args(claude: &Path, id: &str) -> Option<Vec<String>>`
//!   = `Some(["-l", "-c", "exec '<claude のパス>' attach '<id>'"])`(パスも id もシングルクォートで包む・`'` は `'\''`)。形の悪い id は `None`(契約8 の 2)
//! - `pub fn claude_attach_check(id: &str, sessions: Option<&[ClaudeSession]>) -> Result<(), String>`
//!   形の悪い id → `Err(英語の 1 行)`。`sessions` が `Some` で、`id` が同じで `kind` が `Background` のセッションが無い → `Err(CLAUDE_ATTACH_GONE_ERROR)`。
//!   `None`(一覧をまだ一度も読んでいない)→ `Ok(())`(attach 自身に任せる)。ある → `Ok(())`
//!   (2026-12-10 直し 1: command は `None` なら最初の読み取りを上限つきで待ってから渡す。`None` は「待っても読めない」=acceptance_req102c.rs の reviewer 1)
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub enum PanelOpenPlan { Terminal { session_id: u32 }, TmuxPane { tty: String },
//!   Attach { id: String, name: String }, Notice { text: String } }`
//! - `pub fn open_plan(row: &AgentRow, sessions: &[ClaudeSession]) -> Option<PanelOpenPlan>`(契約7):
//!   Vellis → `Terminal`。tmux で tty がある → `TmuxPane { tty }`・tty が無い → `Notice(AGENT_PANE_NOT_FOUND_MESSAGE)`。
//!   Background → 行の `pid`(あれば)か `session_id` で `sessions` から引いたセッションの `id` が `is_claude_attach_id` なら
//!   `Attach { id, name: row.name }`、引けない・形が悪い → `None`(何もしない)。App・Other → `Notice(cannot_show_message(title))`
//! - `pub fn plan_for_key(rows: &[AgentRow], key: &str, sessions: &[ClaudeSession]) -> Option<PanelOpenPlan>`
//!   = `rows` の中の `key` の行の `open_plan`。無い行 → `None`(契約11 の 2)
//! - `pub fn mark_pressed_read(state: &AgentsState, row: &AgentRow)`: 行が `Done` なら `state.mark_read(&row.key)`(契約3 の 4・契約7 の前文)
//! - `#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)] #[serde(tag = "action", rename_all = "snake_case")]
//!   pub enum AgentPanelOpen { Shown, Tmux { session: String }, Attach { id: String, name: String }, Notice { text: String }, Nothing }`
//!   (JSON= `{"action":"shown"}`・`{"action":"tmux","session":…}`・`{"action":"attach","id":…,"name":…}`・`{"action":"notice","text":…}`・`{"action":"nothing"}`)
//! - `#[derive(Clone, Debug, serde::Serialize)] #[serde(rename_all = "camelCase")] pub struct AgentPanelListing { pub rows: Vec<AgentRow>,
//!   pub root_display: String, pub home: String, pub remote: bool, pub tmux_available: bool, pub claude_found: bool, pub codex_found: bool,
//!   pub failure: Option<String>, pub default_name: String }`
//! - `#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)] #[serde(rename_all = "lowercase")]
//!   pub enum AgentLaunchKind { Claude, Codex }` と `pub fn tmux_launch(self) -> TmuxLaunch`(契約11 の 1 の 2 値)
//! - `pub fn create_agent_session(client: &TmuxClient, name: &str, root: &Path, kind: AgentLaunchKind) -> Result<(String, String), String>`
//!   = 要件95 契約5 と同じ道: `sanitize_tmux_session_name`(空 → `Err(TMUX_EMPTY_NAME_MESSAGE)`)→ 同じ名前があれば
//!   `Err(session_exists_message(<名前>))` → `TmuxClient::create_session(<名前>, root, kind.tmux_launch())`。答え=(セッション ID, 名前)
//! - `#[derive(Default)] pub struct ClaudeAttachState` と `register(&self, owner: &str, terminal_id: u32, id: &str)`・
//!   `locate(&self, id: &str) -> Option<(String, u32)>`((ラベル, ID) の小さい順で最初)・`forget_terminal(&self, owner: &str, terminal_id: u32)`・
//!   `forget_owner(&self, owner: &str)`・`retain_terminals(&self, alive: impl FnMut(&str, u32) -> bool)`(要件95 の `TmuxState` と同じ形)
//! ### `vellis_lib::tmux`
//! - `pub fn is_tmux_window_id(s: &str) -> bool`(周回1 の非公開の関数を `pub` に)
//! - `pub fn select_window_args(window_id: &str) -> Option<Vec<String>>` = `select-window -t @N`・`pub fn select_pane_args(pane_id: &str) -> Option<Vec<String>>`
//!   = `select-pane -t %N`(形の悪い対象は `None`)
//! - `#[derive(Clone, Debug, PartialEq, Eq)] pub struct TmuxAgentPane { pub session_id: String, pub session_name: String, pub window_id: String, pub pane_id: String }`
//! - `TmuxClient::select_agent_pane(&self, tty: &str) -> Result<Option<TmuxAgentPane>, String>`: `list_pane_ttys` → `pane_for_tty`
//!   (`ttys031` と `/dev/ttys031` の両方)。無ければ `Ok(None)`(tmux に select を送らない)。あれば `select-window` と `select-pane` を送り、
//!   セッション名を引いて返す。サーバーが無い → `Ok(None)`
//! ### `vellis_lib::agents::AgentsState`
//! - `pub fn sessions(&self) -> Option<Vec<ClaudeSession>>`(最後に読めた `claude agents --json`。一度も読めていなければ `None`)
//! ### Tauri command = 新しいファイル `src-tauri/src/commands/agent_panel.rs`(`commands/mod.rs` に `pub mod agent_panel;`)
//! 5 つ。どれも `window: Window` を取り、本体の最初で呼び出し元を確かめる(`let label = caller(&window)?;` か `caller(&window)?;`。
//! `caller` はこのファイルの中の `fn caller(window: &Window) -> Result<String, String>`=`terminal_allowed` の窓だけを通す。
//! commands/tmux.rs・terminal.rs と同じ形)。Web から受けるのは下の引数だけ:
//! - `agent_panel_list() -> Result<AgentPanelListing, String>`: スナップショット(`AgentsState::snapshot`)の `panel_rows`。
//!   `default_name` は `default_tmux_session_name`(要件95 契約5 の 1 と同じ関数)
//! - `agent_panel_set_shown(shown: bool)`: `AgentsState::set_panel_shown(label, shown)` と、表に出たら `wake(`(2 秒の間隔をすぐ効かせる)
//! - `agent_panel_open(key: String) -> Result<AgentPanelOpen, String>`: 最新のスナップショットの `panel_rows` から `plan_for_key`
//!   (無ければ `Nothing`)→ `mark_pressed_read` → `publish(`。`Terminal` は `agents_focus_session(`(要件94 契約7 の関数)で `Shown`。
//!   `TmuxPane` は `select_agent_pane(`(引けなければ `Notice(AGENT_PANE_NOT_FOUND_MESSAGE)`)で `Tmux { session }`(Web が要件95 契約6 の形で開く)。
//!   `Attach` は `ClaudeAttachState::locate(` で既にあれば `agents_focus_session(` で `Shown`、無ければ `Attach { id, name }`。PTY は作らない
//! - `agent_panel_new_session(kind: AgentLaunchKind, name: String) -> Result<_, String>`: 窓の root で `create_agent_session(`、
//!   作ったら `wake(`(すぐ取り直す)。答えは `{ id, name }`
//! - `claude_attach_open(session_id: String, cols: u16, rows: u16, on_output: Channel<InvokeResponseBody>, on_exit: Channel<i32>) -> Result<TerminalStarted, String>`:
//!   `claude_attach_check(`(`AgentsState::sessions()`)→ `claude_attach_args(`(claude のパスは要件94 の探し方。Web から受けない)で
//!   `TerminalManager::spawn(` → `exempt_from_busy(`(Command + Q で数えない)→ `ClaudeAttachState::register(`。終わったら `forget_terminal(`
//! - lib.rs: `.manage(agent_panel::ClaudeAttachState::default())`・窓が消えたら `forget_owner(`。両方の `generate_handler!` に
//!   `commands::agent_panel::{agent_panel_list, agent_panel_set_shown, agent_panel_open, agent_panel_new_session, claude_attach_open}` を
//!   この順で `tmux_pane_path` の直後に 1 回ずつ(webdriver 版は `__test_list_windows` の前。87 / 86 → 92 / 91)。`app_command_allowed`
//!   (Agents の窓)には足さない
//!
//! ## 赤の源
//! `agent_panel::{open_plan, …}`・`tmux::{select_window_args, select_pane_args, TmuxAgentPane, is_tmux_window_id}`・`AgentsState::sessions`・
//! `TmuxClient::select_agent_pane` が無いので、このファイルはコンパイルで赤(全テストが巻き込まれる)。
//!
//! ## 判断の記録(test-writer 2026-12-10 周回2)
//! - command の中身は Tauri の窓が要るので、判断の部分を純関数・状態の型・TmuxClient のメソッドに切り出して実物で確かめ、command は
//!   呼ぶ名前と引数の形を走査で固定する(要件95 と同じ分担)
//! - tmux の行のクリックは Rust が先に `select-window`・`select-pane` を送り(クライアントが無くても効く=周回0 の 4)、セッション名を返して
//!   Web が要件95 契約6 の形(`openTmuxTab`=既にあるタブを表にするか `tmux_reveal`・無ければ新しい tmux のタブ)で開く。
//!   Open and Detach Others の真偽は Web が `openTmuxTab` に渡す(Rust の `agent_panel_open` は行の識別子だけを受ける)
//! - Background の `claude attach` の id は、行の `session_id`(sessionId)ではなく `claude agents --json` の `id`(周回0 の 3 の形 `d14cba8b`)。
//!   `AgentRow` に欄を足さない決まりなので、Rust が最後の一覧(`AgentsState::sessions`)から pid か sessionId で引く
//! - 復元で「無くなっていれば」の判定は最後の一覧で行い、まだ一度も読めていなければ attach に任せる(起動の直後に、動いているセッションを
//!   誤って空のタブにしないため)。文言の名前は Web が持つので、Rust は決まった誤りの文字だけを返す
//!   → 2026-12-10 直し 1(reviewer 1): まだ読めていなければ最初の読み取りを上限つきで待ち、その一覧で決める。待っても読めないときだけ attach に任せる
//! - Codex に見立てたプロセス(`/bin/cat` の写し・`codex -`)は周回0 の 5 の規則に当たる(名前 codex・tty あり・最初の引数が `-`)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use vellis_lib::agent_panel::{
    cannot_show_message, claude_attach_args, claude_attach_check, create_agent_session, is_claude_attach_id, mark_pressed_read, open_plan,
    panel_rows, plan_for_key, AgentLaunchKind, AgentPanelListing, AgentPanelOpen, ClaudeAttachState, PanelOpenPlan, AGENT_PANE_NOT_FOUND_MESSAGE,
    CLAUDE_ATTACH_GONE_ERROR,
};
use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind};
use vellis_lib::agents::program_status::{ProgramStatusRecord, RecordState};
use vellis_lib::agents::table::{all_machines_of, display, AgentRow, AgentsSnapshot, Origin, RemoteMachine, RowStatus};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::agents::AgentsState;
use vellis_lib::commands::gate::app_command_allowed;
use vellis_lib::terminal::session::{SpawnSpec, TerminalManager};
use vellis_lib::terminal::terminal_allowed;
use vellis_lib::tmux::{
    is_tmux_window_id, sanitize_tmux_session_name, select_pane_args, select_window_args, session_exists_message, tmux_clean_env, TmuxAgentPane,
    TmuxClient, TmuxLaunch, TMUX_EMPTY_NAME_MESSAGE, TMUX_FALLBACK_PATHS,
};

const WAIT: Duration = Duration::from_secs(10);
const NOW: u64 = 1_796_500_000_000;
const HOME: &str = "/Users/someone";

/// 本要件の 5 つの command(この順で tmux_pane_path の直後)。
const PANEL_COMMANDS: [&str; 5] = ["agent_panel_list", "agent_panel_set_shown", "agent_panel_open", "agent_panel_new_session", "claude_attach_open"];

// ---------------------------------------------------------------------------
// helpers(ソース走査)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn repo_root() -> PathBuf {
    manifest_dir().parent().expect("src-tauri has a parent").to_path_buf()
}

/// 無いファイルは空文字(=その上のアサートが赤になる)。
fn read_source_or_empty(rel: &str) -> String {
    std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default()
}

fn read_repo_or_empty(rel: &str) -> String {
    std::fs::read_to_string(repo_root().join(rel)).unwrap_or_default()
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

fn commands_code() -> String {
    code_of("src/commands/agent_panel.rs")
}

/// `src-tauri/src/<dir>` の下の .rs(コメントの外)。(相対の名前, 中身)。
fn sources_under(dir: &str) -> Vec<(String, String)> {
    fn walk(base: &Path, at: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(at) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(base, &path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().into_owned();
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_default())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base.join(dir), &mut out);
    out.sort();
    out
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
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/agent_panel.rs must define `fn {name}(`"));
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
            out.push((name.trim().trim_start_matches("mut ").to_string(), ty.trim().to_string()));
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

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数の名前。
fn page_params(params: &str) -> Vec<String> {
    param_list(params)
        .into_iter()
        .filter(|(_, ty)| {
            let ty = squash(ty);
            !(ty.starts_with("Window") || ty.starts_with("State<") || ty.starts_with("AppHandle") || ty.starts_with("tauri::"))
        })
        .map(|(name, _)| name)
        .collect()
}

fn generate_handler_lists(code: &str) -> Vec<Vec<String>> {
    let mut out = Vec::new();
    let mut search = 0;
    while let Some(rel) = code[search..].find("generate_handler![") {
        let start = search + rel + "generate_handler!".len();
        let end = matching_close(code, start);
        let names = code[start + 1..end]
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.rsplit("::").next().unwrap_or(s).to_string())
            .collect();
        out.push(names);
        search = end;
    }
    out
}

fn ts_string_const(src: &str, name: &str) -> String {
    let marker = format!("export const {name}");
    let at = src.find(&marker).unwrap_or_else(|| panic!("the TS module must `{marker}`"));
    let rest = &src[at + marker.len()..];
    let eq = rest.find('=').expect("`=` after the const name");
    let after = rest[eq + 1..].trim_start();
    let quote = after.chars().next().expect("a quoted string");
    assert!(quote == '\'' || quote == '"' || quote == '`', "{name} must be a string literal, got {after:?}");
    let body = &after[quote.len_utf8()..];
    let end = body.find(quote).expect("closing quote");
    body[..end].to_string()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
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

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn write_script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, body).expect("write script");
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).expect("chmod 755");
}

// ---------------------------------------------------------------------------
// helpers(行・セッション)
// ---------------------------------------------------------------------------

fn row(key: &str, origin: Origin, status: RowStatus) -> AgentRow {
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: "fix-tests".to_string(),
        cwd: Some("~/work/vellis".to_string()),
        session_id: None,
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

fn vellis(session_id: u32) -> Origin {
    Origin::Vellis { session_id, label: "main".into(), root_name: "vellis".into(), tab_title: "Terminal".into() }
}

fn background_session(pid: Option<i32>, id: &str, session_id: &str) -> ClaudeSession {
    ClaudeSession {
        id: Some(id.to_string()),
        session_id: Some(session_id.to_string()),
        pid,
        cwd: Some("/Users/someone/work/vellis".to_string()),
        kind: Some(SessionKind::Background),
        name: Some("fix-tests".to_string()),
        ..Default::default()
    }
}

fn record(app: &str, state: RecordState, changed_at_ms: u64) -> ProgramStatusRecord {
    ProgramStatusRecord {
        id: None,
        state,
        kind: None,
        progress: None,
        app: Some(app.to_string()),
        title: None,
        msg: None,
        changed_at_ms,
    }
}

fn snapshot_of(local: Vec<AgentRow>, remotes: &[RemoteMachine]) -> AgentsSnapshot {
    AgentsSnapshot {
        machines: all_machines_of(local, remotes),
        waiting_count: 0,
        usage: UsageState::default(),
        failure: None,
        stale: false,
        updated_at_ms: None,
        generated_at_ms: 0,
    }
}

fn all_rows(snapshot: &AgentsSnapshot) -> Vec<AgentRow> {
    snapshot.machines.iter().flat_map(|m| m.places.iter().flat_map(|p| p.rows.iter().cloned())).collect()
}

// ---------------------------------------------------------------------------
// helpers(実際の PTY)
// ---------------------------------------------------------------------------

struct Capture {
    out: Arc<Mutex<Vec<u8>>>,
    exit: mpsc::Receiver<i32>,
}

impl Capture {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }

    fn wait_for(&self, needle: &str) -> bool {
        wait_until(WAIT, || self.text().contains(needle))
    }

    fn wait_exit(&self) -> i32 {
        self.exit.recv_timeout(WAIT).expect("the program exits in time")
    }
}

fn spawn_on_pty(mgr: &TerminalManager, owner: &str, program: &str, args: Vec<String>, cwd: &Path, home: &Path) -> (u32, Capture) {
    let out = Arc::new(Mutex::new(Vec::new()));
    let sink = out.clone();
    let (tx, rx) = mpsc::channel();
    let spec = SpawnSpec {
        program: PathBuf::from(program),
        args,
        cwd: cwd.to_path_buf(),
        env: vec![
            ("PATH".to_string(), "/usr/bin:/bin".to_string()),
            ("HOME".to_string(), home.to_string_lossy().into_owned()),
            ("TERM".to_string(), "xterm-256color".to_string()),
        ],
        cols: 80,
        rows: 24,
    };
    let id = mgr
        .spawn(
            owner,
            spec,
            Box::new(move |bytes| sink.lock().unwrap().extend_from_slice(&bytes)),
            Box::new(move |code| {
                let _ = tx.send(code);
            }),
        )
        .expect("spawn on a PTY");
    (id, Capture { out, exit: rx })
}

/// `/bin/cat` を `codex` の名前で写したもの(周回0 の 5 の規則に当たる Codex に見立てる)。
/// 2026-12-10 直し: この Mac(macOS 27)では Apple の署名のまま写した /bin/cat が起動で SIGKILL されるため、写した後にアドホックに署名し直す。
fn fake_codex(dir: &Path) -> PathBuf {
    let codex = dir.join("codex");
    std::fs::copy("/bin/cat", &codex).expect("copy /bin/cat as codex");
    let signed = std::process::Command::new("/usr/bin/codesign")
        .args(["-f", "-s", "-"])
        .arg(&codex)
        .output()
        .expect("run /usr/bin/codesign to re-sign the copied /bin/cat");
    assert!(
        signed.status.success(),
        "re-signing the copied /bin/cat ad hoc failed (an unsigned or Apple-signed copy is SIGKILLed on launch): {:?} {}",
        signed.status,
        String::from_utf8_lossy(&signed.stderr)
    );
    codex
}

fn real_home() -> String {
    std::env::var("HOME").unwrap_or_default()
}

// ---------------------------------------------------------------------------
// AC-102-6 既読の共有(実際の AgentsState・実際の PTY の中の Codex)
// ---------------------------------------------------------------------------

#[test]
fn ac102_6_pressing_a_done_row_marks_it_read_in_the_one_snapshot_and_leaves_the_others() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("work")).unwrap();
    let root = dir.path().join("work").canonicalize().unwrap();
    let codex = fake_codex(dir.path());
    let mgr = TerminalManager::new();
    let line = format!("{} -; :", sh_quote(&codex.to_string_lossy()));
    let (a, _cap_a) = spawn_on_pty(&mgr, "main", "/bin/sh", s(&["-c", &line]), &root, dir.path());
    let (b, _cap_b) = spawn_on_pty(&mgr, "main", "/bin/sh", s(&["-c", &line]), &root, dir.path());
    let state = AgentsState::default();
    state.report_records(a, "main", "Terminal", "work", vec![record("codex", RecordState::Done, NOW)], false);
    state.report_records(b, "main", "Terminal", "work", vec![record("codex", RecordState::Done, NOW)], false);
    let (key_a, key_b) = (format!("terminal:{a}"), format!("terminal:{b}"));
    let home = real_home();
    let rows_now = || panel_rows(&state.snapshot(&mgr), &root, &home);
    assert!(
        wait_until(WAIT, || {
            let rows = rows_now();
            [&key_a, &key_b].iter().all(|k| rows.iter().any(|r| &r.key == *k && r.kind == "codex"))
        }),
        "both Codex rows of the Vellis tabs are in the panel: {:?}",
        rows_now().iter().map(|r| (&r.key, r.kind)).collect::<Vec<_>>()
    );
    let rows = rows_now();
    let pressed = rows.iter().find(|r| r.key == key_a).unwrap();
    assert_eq!(pressed.status, RowStatus::Done, "the row is Done before it is pressed");

    mark_pressed_read(&state, pressed);

    let snapshot = state.snapshot(&mgr);
    let everywhere = all_rows(&snapshot);
    let a_row = everywhere.iter().find(|r| r.key == key_a).expect("row a in the snapshot");
    let b_row = everywhere.iter().find(|r| r.key == key_b).expect("row b in the snapshot");
    assert_eq!(a_row.status, RowStatus::Idle, "the Agents window's list (the same snapshot) moves the pressed row to Idle");
    assert_eq!(a_row.display, display(&RowStatus::Idle));
    assert_eq!(b_row.status, RowStatus::Done, "a row that was not pressed stays Done");
    let panel = panel_rows(&snapshot, &root, &home);
    assert_eq!(panel.iter().find(|r| r.key == key_a).map(|r| &r.status), Some(&RowStatus::Idle), "the panel shows the same");

    // 既読は同じ記録のあいだだけ: 新しい Done はまた未読
    state.report_records(a, "main", "Terminal", "work", vec![record("codex", RecordState::Done, NOW + 5_000)], false);
    let again = all_rows(&state.snapshot(&mgr));
    assert_eq!(again.iter().find(|r| r.key == key_a).map(|r| &r.status), Some(&RowStatus::Done), "a later Done is unread again");

    // AC-102-7: Vellis の行を押す=そのタブを表にする計画。PTY は増えない
    assert_eq!(open_plan(pressed, &[]), Some(PanelOpenPlan::Terminal { session_id: a }));
    assert_eq!(mgr.len(), 2, "no new PTY");
    mgr.kill("main", a).unwrap();
    mgr.kill("main", b).unwrap();
}

#[test]
fn ac102_6_pressing_a_row_that_is_not_done_changes_nothing() {
    let state = AgentsState::default();
    for status in [RowStatus::Working(None), RowStatus::Idle, RowStatus::NeedsPermission, RowStatus::Unknown(None)] {
        // 呼んでも落ちない・Done でない行の既読を作らない(スナップショットは空のまま)
        mark_pressed_read(&state, &row("pid:4101", Origin::Other { tty: None }, status));
    }
    let snapshot = state.snapshot(&TerminalManager::new());
    assert!(all_rows(&snapshot).iter().all(|r| r.key != "pid:4101"));
}

#[test]
fn ac102_6_the_open_command_marks_the_pressed_row_and_publishes() {
    let body = fn_body(&commands_code(), "agent_panel_open");
    assert!(body.contains("mark_pressed_read("), "agent_panel_open marks a Done row read (契約3 の 4): {body}");
    assert!(body.contains("publish("), "… and sends the list to every window at once (the Agents window too)");
}

// ---------------------------------------------------------------------------
// AC-102-7 クリック(Vellis)
// ---------------------------------------------------------------------------

#[test]
fn ac102_7_a_vellis_row_is_the_terminal_of_its_tab() {
    for status in [RowStatus::Done, RowStatus::Working(Some(40)), RowStatus::Idle] {
        assert_eq!(open_plan(&row("terminal:7", vellis(7), status), &[]), Some(PanelOpenPlan::Terminal { session_id: 7 }));
    }
}

#[test]
fn ac102_7_the_open_command_reuses_the_focus_of_req94_and_never_spawns() {
    let code = commands_code();
    let body = fn_body(&code, "agent_panel_open");
    assert!(body.contains("agents_focus_session("), "a Vellis row goes through 要件94 契約7's function (the window comes to the front): {body}");
    assert!(body.contains("plan_for_key("), "the row is looked up by its key");
    for forbidden in ["spawn(", "terminal_spawn", "claude_attach_args(", "attach_args"] {
        assert!(!body.contains(forbidden), "agent_panel_open never starts a PTY ({forbidden})");
    }
}

// ---------------------------------------------------------------------------
// AC-102-8 クリック(tmux)
// ---------------------------------------------------------------------------

#[test]
fn ac102_8_a_tmux_row_is_its_tty_and_without_a_tty_the_fixed_line() {
    let tmux = Origin::Tmux { tty: Some("ttys031".into()), session: Some("coo".into()) };
    assert_eq!(
        open_plan(&row("pid:4101", tmux, RowStatus::Idle), &[]),
        Some(PanelOpenPlan::TmuxPane { tty: "ttys031".into() })
    );
    let no_tty = Origin::Tmux { tty: None, session: None };
    assert_eq!(
        open_plan(&row("pid:4102", no_tty, RowStatus::Idle), &[]),
        Some(PanelOpenPlan::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.to_string() })
    );
    assert_eq!(AGENT_PANE_NOT_FOUND_MESSAGE, "Could not find the tmux pane of this agent.");
}

#[test]
fn ac102_8_window_and_pane_targets_are_checked() {
    assert!(is_tmux_window_id("@0") && is_tmux_window_id("@12"));
    for bad in ["", "@", "@a", "@1 ", " @1", "$1", "%1", "1", "@@1", "@1;kill-server", "@-1"] {
        assert!(!is_tmux_window_id(bad), "{bad:?} is not a window id");
    }
    assert_eq!(select_window_args("@3"), Some(s(&["select-window", "-t", "@3"])));
    assert_eq!(select_pane_args("%7"), Some(s(&["select-pane", "-t", "%7"])));
    for bad in ["", "%7", "$1", "@x", "@3; kill-server", "coo"] {
        assert_eq!(select_window_args(bad), None, "{bad:?} never reaches select-window");
    }
    for bad in ["", "@3", "$1", "%x", "%7; kill-server", "coo"] {
        assert_eq!(select_pane_args(bad), None, "{bad:?} never reaches select-pane");
    }
}

#[test]
fn ac102_8_the_open_command_selects_the_pane_through_the_client_and_answers_the_session() {
    let body = fn_body(&commands_code(), "agent_panel_open");
    assert!(body.contains("select_agent_pane("), "the pane is found and selected by TmuxClient::select_agent_pane: {body}");
    assert!(body.contains("AGENT_PANE_NOT_FOUND_MESSAGE"), "no pane → the fixed line, nothing is opened");
    assert!(body.contains("AgentPanelOpen::Tmux"), "the session is opened by the page the way of 要件95 契約6");
}

fn tmux_path() -> PathBuf {
    TMUX_FALLBACK_PATHS
        .iter()
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .expect("tmux is installed at /opt/homebrew/bin/tmux or /usr/local/bin/tmux on this Mac and the CI runner")
}

/// 試験用のサーバー(`-L req102b-<pid>-<名前> -f /dev/null`)。シェルは偽のシェル(PATH=偽の bin:/usr/bin:/bin・HOME=一時のフォルダ)。
/// Drop で kill-server と自分のソケットのファイルの削除(既定のサーバーには触れない)。
struct FakeTmux {
    client: TmuxClient,
    socket: String,
    dir: tempfile::TempDir,
}

impl FakeTmux {
    fn start(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let bin = base.join("bin");
        let marks = base.join("marks");
        let home = base.join("home");
        for d in [&bin, &marks, &home] {
            std::fs::create_dir_all(d).unwrap();
        }
        for agent in ["claude", "codex"] {
            let mark = sh_quote(&marks.join(agent).to_string_lossy());
            write_script(&bin.join(agent), &format!("#!/bin/sh\nprintf '%s' \"$PWD\" > {mark}\nexec /bin/sleep 600\n"));
        }
        let path = sh_quote(&format!("{}:/usr/bin:/bin", bin.display()));
        let home_q = sh_quote(&home.to_string_lossy());
        let shell = base.join("fake-shell");
        write_script(
            &shell,
            &format!(
                "#!/bin/sh\nif [ \"$1\" = \"-c\" ]; then exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" /bin/sh -c \"$2\"; fi\n\
                 exec /usr/bin/env -i PATH={path} HOME={home_q} TERM=\"${{TERM:-xterm-256color}}\" PS1='$ ' /bin/sh -i\n"
            ),
        );
        let socket = format!("req102b-{}-{}", std::process::id(), name);
        let client = TmuxClient::new(tmux_path(), Some(socket.clone()));
        let me = Self { client, socket, dir };
        let shell_s = shell.to_string_lossy().into_owned();
        me.raw(&["start-server", ";", "set-option", "-g", "default-shell", &shell_s, ";", "new-session", "-d", "-s", "boot"]);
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

    fn mark(&self, agent: &str) -> Option<String> {
        std::fs::read_to_string(self.base().join("marks").join(agent)).ok()
    }
}

impl Drop for FakeTmux {
    fn drop(&mut self) {
        let _ = self.client.kill_server();
        assert!(self.socket.starts_with("req102b-") && self.socket != "default");
        let uid = unsafe { libc::getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
}

fn ps_tty(pid: i32) -> String {
    let out = Command::new("/bin/ps").args(["-o", "tty=", "-p", &pid.to_string()]).output().expect("ps");
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[test]
fn ac102_8_the_tty_of_an_agent_selects_its_window_and_pane_on_a_real_server() {
    let server = FakeTmux::start("pane");
    let root = server.base().join("root");
    std::fs::create_dir_all(&root).unwrap();
    let session = server.client.new_session("agents", &root).expect("new-session");
    let first_window = server.raw(&["display-message", "-p", "-t", &session, "#{window_id}"]);

    // エージェントに見立てたプロセス: 自分の pid を書いて眠る(別のウィンドウ・そのウィンドウにはもう 1 つのペイン)
    let pidfile = server.base().join("agent.pid");
    let agent_cmd = format!("echo $$ > {}; exec /bin/sleep 600", sh_quote(&pidfile.to_string_lossy()));
    let made = server.raw(&["new-window", "-d", "-t", &session, "-P", "-F", "#{window_id} #{pane_id}", &agent_cmd]);
    let (agent_window, agent_pane) = made.split_once(' ').map(|(w, p)| (w.to_string(), p.to_string())).expect("window and pane ids");
    let other_pane = server.raw(&["split-window", "-d", "-t", &agent_pane, "-P", "-F", "#{pane_id}"]);
    server.raw(&["select-pane", "-t", &other_pane]);
    server.raw(&["select-window", "-t", &first_window]);
    assert!(wait_until(WAIT, || std::fs::read_to_string(&pidfile).is_ok_and(|s| !s.trim().is_empty())), "the agent wrote its pid");
    let pid: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
    let tty = ps_tty(pid);
    assert!(tty.starts_with("ttys"), "ps writes the tty without /dev/: {tty:?}");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &first_window, "#{window_active}"]), "1", "test setup: another window is active");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &agent_pane, "#{pane_active}"]), "0", "test setup: another pane is active");

    let found = server.client.select_agent_pane(&tty).expect("select_agent_pane");
    assert_eq!(
        found,
        Some(TmuxAgentPane { session_id: session.clone(), session_name: "agents".into(), window_id: agent_window.clone(), pane_id: agent_pane.clone() })
    );
    assert_eq!(server.raw(&["display-message", "-p", "-t", &agent_pane, "#{window_active} #{pane_active}"]), "1 1", "the agent's window and pane are active");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &other_pane, "#{pane_active}"]), "0");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &first_window, "#{window_active}"]), "0");

    // /dev/ 付きの tty でも引ける
    server.raw(&["select-window", "-t", &first_window]);
    let with_dev = server.client.select_agent_pane(&format!("/dev/{tty}")).expect("select_agent_pane /dev/");
    assert_eq!(with_dev.map(|p| p.pane_id), Some(agent_pane.clone()));

    // 引けない tty: 何も切り替えない
    server.raw(&["select-window", "-t", &first_window]);
    assert_eq!(server.client.select_agent_pane("ttys999999"), Ok(None));
    assert_eq!(server.raw(&["display-message", "-p", "-t", &first_window, "#{window_active}"]), "1", "nothing was selected");
    assert!(server.client.has_session(&session).unwrap(), "the server is still up");

    // サーバーの無いソケット → None(誤りにしない)
    let nobody = TmuxClient::new(tmux_path(), Some(format!("req102b-{}-nobody", std::process::id())));
    assert_eq!(nobody.select_agent_pane(&tty), Ok(None));
}

// ---------------------------------------------------------------------------
// AC-102-9 クリック(Background・ほかの場所)
// ---------------------------------------------------------------------------

#[test]
fn ac102_9_a_background_row_attaches_with_the_id_of_the_agents_list() {
    let sessions = vec![
        background_session(Some(45898), "d14cba8b", "d14cba8b-6336-40e6-806c-16130d274549"),
        background_session(None, "a1b2c3d4", "a1b2c3d4-0000-0000-0000-000000000000"),
    ];
    let mut by_pid = row("pid:45898", Origin::Background { tty: None }, RowStatus::Idle);
    by_pid.pid = Some(45898);
    by_pid.session_id = Some("d14cba8b-6336-40e6-806c-16130d274549".into());
    assert_eq!(open_plan(&by_pid, &sessions), Some(PanelOpenPlan::Attach { id: "d14cba8b".into(), name: "fix-tests".into() }));
    let mut by_session = row("session:a1b2c3d4-0000-0000-0000-000000000000", Origin::Background { tty: None }, RowStatus::Done);
    by_session.session_id = Some("a1b2c3d4-0000-0000-0000-000000000000".into());
    by_session.name = "nightly".into();
    assert_eq!(open_plan(&by_session, &sessions), Some(PanelOpenPlan::Attach { id: "a1b2c3d4".into(), name: "nightly".into() }));
    // 一覧に無い・id の形が悪い → 何もしない
    let mut unknown = row("pid:1", Origin::Background { tty: None }, RowStatus::Idle);
    unknown.pid = Some(1);
    assert_eq!(open_plan(&unknown, &sessions), None);
    let bad = vec![background_session(Some(45898), "d14c'; rm -rf ~", "x")];
    assert_eq!(open_plan(&by_pid, &bad), None, "an id of another shape never becomes an attach");
}

#[test]
fn ac102_9_other_places_are_not_opened_and_say_so_in_one_line() {
    let cases = [
        (Origin::App { name: "iTerm".into(), tty: Some("ttys004".into()) }, "Running in iTerm — it can't be shown here."),
        (Origin::App { name: "Terminal".into(), tty: None }, "Running in Terminal — it can't be shown here."),
        (Origin::App { name: "Claude".into(), tty: None }, "Running in Claude app — it can't be shown here."),
        (Origin::Other { tty: None }, "Running in Other — it can't be shown here."),
    ];
    for (origin, text) in cases {
        assert_eq!(open_plan(&row("pid:9", origin, RowStatus::Idle), &[]), Some(PanelOpenPlan::Notice { text: text.to_string() }));
    }
    assert_eq!(cannot_show_message("iTerm"), "Running in iTerm \u{2014} it can't be shown here.");
}

#[test]
fn ac102_9_attach_ids_are_letters_digits_hyphens_and_underscores_up_to_64() {
    let x64 = "x".repeat(64);
    let x65 = "x".repeat(65);
    for good in ["d14cba8b", "d14cba8b-6336-40e6-806c-16130d274549", "a_b-C9", x64.as_str()] {
        assert!(is_claude_attach_id(good), "{good:?}");
    }
    for bad in ["", " ", "a b", "a'b", "a;b", "a$b", "../x", "-", "-x", "_x", "--help", "日本", "a\nb", x65.as_str()] {
        // 先頭は英数字(`-` で始まる id は `claude attach` のオプションに読まれ得る=判断の記録)
        assert!(!is_claude_attach_id(bad), "{bad:?}");
    }
}

#[test]
fn ac102_9_the_attach_line_quotes_the_path_and_the_id() {
    assert_eq!(
        claude_attach_args(Path::new("/opt/homebrew/bin/claude"), "d14cba8b"),
        Some(s(&["-l", "-c", "exec '/opt/homebrew/bin/claude' attach 'd14cba8b'"]))
    );
    let odd = claude_attach_args(Path::new("/Users/someone/Application Support/it's/claude"), "a_b-1").unwrap();
    assert_eq!(odd[2], "exec '/Users/someone/Application Support/it'\\''s/claude' attach 'a_b-1'");
    for bad in ["", "a'b", "a b", "a;b", "$(x)"] {
        assert_eq!(claude_attach_args(Path::new("/opt/homebrew/bin/claude"), bad), None, "{bad:?} never reaches the shell");
    }
}

#[test]
fn ac102_9_the_attach_line_runs_claude_attach_with_the_id_on_a_real_pty_and_hands_on_the_exit_code() {
    let dir = tempfile::tempdir().unwrap();
    let base = dir.path().canonicalize().unwrap();
    let bin = base.join("fake bin's");
    std::fs::create_dir_all(&bin).unwrap();
    let ok = bin.join("claude");
    write_script(&ok, "#!/bin/sh\nfor a in \"$@\"; do printf 'ARG[%s]\\n' \"$a\"; done\nexit 0\n");
    let failing = bin.join("claude-fails");
    write_script(&failing, "#!/bin/sh\nprintf 'ARGC[%s]\\n' \"$#\"\nexit 3\n");
    let mgr = TerminalManager::new();

    let (id, cap) = spawn_on_pty(&mgr, "main", "/bin/sh", claude_attach_args(&ok, "d14cba8b-x_1").unwrap(), &base, &base);
    assert_eq!(cap.wait_exit(), 0, "the attach client's exit code 0 reaches the tab (契約8 の 4: the tab closes)");
    assert!(cap.wait_for("ARG[attach]"), "{:?}", cap.text());
    assert!(cap.wait_for("ARG[d14cba8b-x_1]"), "the id is one argument: {:?}", cap.text());
    let _ = mgr.kill("main", id);

    let (id, cap) = spawn_on_pty(&mgr, "main", "/bin/sh", claude_attach_args(&failing, "d14cba8b").unwrap(), &base, &base);
    assert_eq!(cap.wait_exit(), 3, "a non-zero exit code reaches the tab (it stays, [Process exited with code 3])");
    assert!(cap.wait_for("ARGC[2]"), "attach and the id only: {:?}", cap.text());
    let _ = mgr.kill("main", id);
}

#[test]
fn ac102_9_claude_attach_state_locates_the_tab_of_an_id_in_any_window() {
    let state = ClaudeAttachState::default();
    assert_eq!(state.locate("d14cba8b"), None);
    state.register("vellis-2", 9, "d14cba8b");
    state.register("main", 3, "d14cba8b");
    state.register("main", 1, "a1b2c3d4");
    assert_eq!(state.locate("d14cba8b"), Some(("main".to_string(), 3)), "the smallest (owner, id) when several tabs hold it");
    assert_eq!(state.locate("a1b2c3d4"), Some(("main".to_string(), 1)));
    assert_eq!(state.locate("d14cba8"), None, "the whole id only");
    assert_eq!(state.locate(""), None);
    state.forget_terminal("main", 3);
    assert_eq!(state.locate("d14cba8b"), Some(("vellis-2".to_string(), 9)));
    state.retain_terminals(|owner, _| owner != "vellis-2");
    assert_eq!(state.locate("d14cba8b"), None, "a closed terminal is not revealed");
    state.forget_owner("main");
    assert_eq!(state.locate("a1b2c3d4"), None);
}

// 要件109(2026-12-13・区分=仕様の変更に合わせる・根拠=req-109.md 起案時判断 (c)・契約4): 前の名前
// `ac102_9_the_open_command_reveals_an_attached_tab_and_otherwise_answers_the_attach`。前の期待=「無ければ `AgentPanelOpen::Attach` を
// 答え、ページが tmux の外の claude-attach のタブを作る」。後の期待=「無ければ窓の root で新しい tmux のセッションを作り、その中で
// `claude attach <id>` に付く(`attach_background_in_tmux(`)。手元の root では `AgentPanelOpen::Attach` を答えない」。
// 既に claude-attach のタブでつないでいれば表に出す(`.locate(`)のと、ほかの期待は変えない。ssh の root の行(要件108)は
// `open_ssh_root_row` の側で今のまま(acceptance_req108b.rs)。
// 要件109 code-review 指摘2(2026-12-13・区分=仕様の変更に合わせる・根拠=オーケストレーターの直し方「同じ id で tmux のセッションを
// 2 つ作らない」): 前の期待=本体が `attach_background_in_tmux(` を直に呼ぶ。後の期待=`BackgroundTmuxAttaches`(引数の State か本体で取る)を通して
// 作る(中で `attach_background_in_tmux` を呼ぶ。振る舞いは acceptance_req109a.rs の `cr2_…`)。
#[test]
fn ac102_9_the_open_command_reveals_an_attached_tab_and_otherwise_attaches_in_a_new_tmux_session() {
    let code = commands_code();
    let params = command_params(&code, "agent_panel_open");
    assert!(squash(&params).contains("ClaudeAttachState"), "agent_panel_open reads the attached tabs: {params}");
    let body = fn_body(&code, "agent_panel_open");
    assert!(body.contains(".locate("), "an id already attached in some window is revealed (that window to the front)");
    assert!(
        (squash(&params).contains("BackgroundTmuxAttaches") || body.contains("BackgroundTmuxAttaches")) && body.contains(".attach("),
        "otherwise the session is attached inside a new tmux session of the window's root (要件109 契約4), once per id \
         (BackgroundTmuxAttaches): {params} {body}"
    );
    assert!(
        !body.contains("AgentPanelOpen::Attach"),
        "a local root's window never answers `attach` any more: no claude-attach tab outside tmux (要件109 起案時判断 (c)): {body}"
    );
    assert!(body.contains("AgentPanelOpen::Notice"), "other places answer one line");
    assert!(body.contains("AgentPanelOpen::Nothing"), "a key not in the latest list does nothing");
    assert!(body.contains(".sessions()"), "the id comes from the last agents list (AgentsState::sessions)");
}

#[test]
fn ac102_9_the_answers_of_the_open_command_are_fixed_json() {
    use serde_json::json;
    assert_eq!(serde_json::to_value(AgentPanelOpen::Shown).unwrap(), json!({ "action": "shown" }));
    assert_eq!(serde_json::to_value(AgentPanelOpen::Tmux { session: "agents".into() }).unwrap(), json!({ "action": "tmux", "session": "agents" }));
    assert_eq!(
        serde_json::to_value(AgentPanelOpen::Attach { id: "d14cba8b".into(), name: "fix-tests".into() }).unwrap(),
        json!({ "action": "attach", "id": "d14cba8b", "name": "fix-tests" })
    );
    assert_eq!(
        serde_json::to_value(AgentPanelOpen::Notice { text: AGENT_PANE_NOT_FOUND_MESSAGE.into() }).unwrap(),
        json!({ "action": "notice", "text": AGENT_PANE_NOT_FOUND_MESSAGE })
    );
    assert_eq!(serde_json::to_value(AgentPanelOpen::Nothing).unwrap(), json!({ "action": "nothing" }));
}

// ---------------------------------------------------------------------------
// AC-102-10 種類 claude-attach(Rust の側)
// ---------------------------------------------------------------------------

// 2026-12-10 直し 1(reviewer 1 / security 2): 一覧をまだ読んでいなければ最初の読み取りを待って決める形に改めた(None は「待っても読めない」)。
#[test]
fn ac102_10_a_background_session_that_is_gone_is_said_so_and_only_a_list_that_cannot_be_read_leaves_it_to_attach() {
    let sessions = vec![background_session(Some(45898), "d14cba8b", "d14cba8b-6336")];
    assert_eq!(claude_attach_check("d14cba8b", Some(sessions.as_slice())), Ok(()));
    assert_eq!(claude_attach_check("a1b2c3d4", Some(sessions.as_slice())), Err(CLAUDE_ATTACH_GONE_ERROR.to_string()), "not in the list → gone");
    assert_eq!(claude_attach_check("d14cba8b", Some(&[][..])), Err(CLAUDE_ATTACH_GONE_ERROR.to_string()));
    let mut interactive = background_session(Some(7), "e5f6a7b8", "e5f6");
    interactive.kind = Some(SessionKind::Interactive);
    assert_eq!(claude_attach_check("e5f6a7b8", Some(&[interactive][..])), Err(CLAUDE_ATTACH_GONE_ERROR.to_string()), "only a background session is attached");
    assert_eq!(claude_attach_check("d14cba8b", None), Ok(()), "no list even after waiting for the first read (AgentsState::sessions_after_first_read): the attach itself decides");
    let x65 = "x".repeat(65);
    for bad in ["", "a'b", "a b", x65.as_str()] {
        let err = claude_attach_check(bad, None).expect_err("a bad id is refused even before the first read");
        assert_ne!(err, CLAUDE_ATTACH_GONE_ERROR, "a bad id is not 'gone'");
        assert!(!err.is_empty() && err.is_ascii(), "one English line: {err:?}");
    }
    assert_eq!(AgentsState::default().sessions(), None, "no list read yet");
}

#[test]
fn ac102_10_the_gone_error_is_spelled_the_same_on_both_sides() {
    assert_eq!(CLAUDE_ATTACH_GONE_ERROR, "claude-attach: the background session is gone");
    let ts = read_repo_or_empty("src/lib/layout/claude-attach-tabs.ts");
    assert_eq!(ts_string_const(&ts, "CLAUDE_ATTACH_GONE_ERROR"), CLAUDE_ATTACH_GONE_ERROR);
}

#[test]
fn ac102_10_the_attach_command_checks_then_spawns_exempt_from_the_running_count_and_registers() {
    let code = commands_code();
    let params = command_params(&code, "claude_attach_open");
    let names = page_params(&params);
    assert_eq!(
        names.iter().map(String::as_str).collect::<BTreeSet<_>>(),
        ["cols", "on_exit", "on_output", "rows", "session_id"].into_iter().collect::<BTreeSet<_>>(),
        "claude_attach_open takes the id, the size and the channels only: {params}"
    );
    assert!(squash(&params).contains("session_id:String"));
    let body = fn_body(&code, "claude_attach_open");
    let check = body.find("claude_attach_check(").expect("the id is checked against the last list (契約8 の 5・契約11 の 4)");
    let spawn = body.find(".spawn(").expect("the attach runs on a PTY of the TerminalManager");
    assert!(check < spawn, "checked before anything runs");
    assert!(body.contains("claude_attach_args("), "the login shell's line is claude_attach_args (契約8 の 2)");
    assert!(body.contains(".sessions()"), "the check reads AgentsState::sessions");
    assert!(body.contains("exempt_from_busy("), "Command + Q does not count it as running (契約8 の 3)");
    assert!(body.contains(".register("), "the tab is remembered for 'already attached' (契約7 の 3)");
    assert!(body.contains("forget_terminal("), "… and forgotten when the client ends");
    assert!(!body.contains("process::Command") && !body.contains("Command::new("), "no other process");
}

#[test]
fn ac102_10_the_attached_tabs_are_managed_and_forgotten_with_their_window() {
    let lib = squash(&code_of("src/lib.rs"));
    assert!(lib.contains("ClaudeAttachState::default()"), "lib.rs manages ClaudeAttachState");
    let destroyed = lib.matches("forget_owner(").count();
    assert!(destroyed >= 3, "the window's attached tabs are forgotten with it (TmuxState's two + ClaudeAttachState's): {destroyed}");
    let mods = code_of("src/commands/mod.rs");
    assert!(mods.contains("pub mod agent_panel;"), "commands/mod.rs declares `pub mod agent_panel;`");
}

// ---------------------------------------------------------------------------
// AC-102-11 新しいセッション(実際の tmux)
// ---------------------------------------------------------------------------

#[test]
fn ac102_11_the_page_sends_one_of_two_kinds() {
    assert_eq!(serde_json::from_str::<AgentLaunchKind>("\"claude\"").unwrap(), AgentLaunchKind::Claude);
    assert_eq!(serde_json::from_str::<AgentLaunchKind>("\"codex\"").unwrap(), AgentLaunchKind::Codex);
    for bad in ["\"shell\"", "\"bash\"", "\"Claude\"", "\"claude --dangerously-skip-permissions\"", "\"\"", "1", "null"] {
        assert!(serde_json::from_str::<AgentLaunchKind>(bad).is_err(), "{bad} is refused");
    }
    assert_eq!(AgentLaunchKind::Claude.tmux_launch(), TmuxLaunch::Claude);
    assert_eq!(AgentLaunchKind::Codex.tmux_launch(), TmuxLaunch::Codex);
}

#[test]
fn ac102_11_a_new_session_starts_in_the_root_types_the_agent_and_enter_on_a_real_server() {
    let server = FakeTmux::start("new");
    let root = server.base().join("notes");
    std::fs::create_dir_all(&root).unwrap();

    let (id, name) = create_agent_session(&server.client, "notes", &root, AgentLaunchKind::Claude).expect("create");
    assert_eq!(name, "notes");
    assert!(id.starts_with('$'), "the session id: {id}");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &id, "#{session_name}|#{session_path}"]), format!("notes|{}", root.display()), "-c <root>");
    assert!(wait_until(WAIT, || server.mark("claude").is_some()), "`claude` and Enter were typed (the fake claude ran)");
    assert_eq!(server.mark("claude").unwrap(), root.to_string_lossy(), "it runs in the root");
    assert_eq!(server.mark("codex"), None);

    let (id2, name2) = create_agent_session(&server.client, "notes-2", &root, AgentLaunchKind::Codex).expect("create codex");
    assert_eq!(name2, "notes-2");
    assert_ne!(id2, id);
    assert!(wait_until(WAIT, || server.mark("codex").is_some()), "`codex` and Enter were typed");
    assert_eq!(server.mark("codex").unwrap(), root.to_string_lossy());

    // 名前の決まりと誤りの文言は要件95 と同じ
    assert_eq!(create_agent_session(&server.client, "notes", &root, AgentLaunchKind::Codex), Err(session_exists_message("notes")));
    assert_eq!(create_agent_session(&server.client, "   ", &root, AgentLaunchKind::Claude), Err(TMUX_EMPTY_NAME_MESSAGE.to_string()));
    let raw = "a.b:c";
    let clean = sanitize_tmux_session_name(raw).expect("a usable name");
    let (_, made) = create_agent_session(&server.client, raw, &root, AgentLaunchKind::Claude).expect("create with a cleaned name");
    assert_eq!(made, clean, "the name is cleaned by 要件95's sanitize_tmux_session_name");
}

#[test]
fn ac102_11_the_new_session_command_takes_the_kind_and_the_name_only_and_lists_again_at_once() {
    let code = commands_code();
    let params = command_params(&code, "agent_panel_new_session");
    assert_eq!(
        page_params(&params).iter().map(String::as_str).collect::<BTreeSet<_>>(),
        ["kind", "name"].into_iter().collect::<BTreeSet<_>>(),
        "agent_panel_new_session takes the kind and the name only: {params}"
    );
    assert!(squash(&params).contains("kind:AgentLaunchKind") && squash(&params).contains("name:String"), "{params}");
    let body = fn_body(&code, "agent_panel_new_session");
    assert!(body.contains("create_agent_session("), "the same way as 要件95 契約5 の 4");
    assert!(body.contains(".wake("), "the list is read again at once (契約9 の 4)");
    let list = fn_body(&code, "agent_panel_list");
    assert!(list.contains("default_tmux_session_name("), "the default name is 要件95's function (契約9 の 2)");
    assert!(list.contains("panel_rows("), "the rows are the panel's range of the one snapshot");
}

#[test]
fn ac102_11_the_listing_is_fixed_camel_case_json() {
    let listing = AgentPanelListing {
        rows: Vec::new(),
        root_display: "~/work/vellis".into(),
        home: HOME.into(),
        remote: false,
        tmux_available: true,
        claude_found: true,
        codex_found: false,
        failure: None,
        default_name: "vellis-2".into(),
    };
    let value = serde_json::to_value(&listing).unwrap();
    let keys: BTreeSet<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["claudeFound", "codexFound", "defaultName", "failure", "home", "remote", "rootDisplay", "rows", "tmuxAvailable"].into_iter().collect()
    );
    assert_eq!(value["defaultName"], "vellis-2");
    assert_eq!(value["codexFound"], false);
}

// ---------------------------------------------------------------------------
// AC-102-5 の残り: パネルが表に出ていることを Rust に知らせる
// ---------------------------------------------------------------------------

#[test]
fn ac102_5_the_shown_command_tells_agents_state_and_wakes_the_poller() {
    let code = commands_code();
    let params = command_params(&code, "agent_panel_set_shown");
    assert_eq!(page_params(&params), s(&["shown"]), "agent_panel_set_shown takes the flag only: {params}");
    assert!(squash(&params).contains("shown:bool"));
    let body = fn_body(&code, "agent_panel_set_shown");
    assert!(body.contains("set_panel_shown("), "AgentsState::set_panel_shown with the calling window's label");
    assert!(body.contains(".wake("), "the 2 s interval takes effect at once");
}

// ---------------------------------------------------------------------------
// AC-102-14 安全
// ---------------------------------------------------------------------------

#[test]
fn ac102_14_the_five_commands_follow_tmux_pane_path_in_both_handler_lists() {
    let lists = generate_handler_lists(&code_of("src/lib.rs"));
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in PANEL_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once");
        }
        // main への取り込み(2026-12-12): main で #989 の terminal_set_clipboard が tmux_pane_path の直後に入ったので、5 つはその後に並べる。
        let anchor = list.iter().position(|n| n == "terminal_set_clipboard").expect("terminal_set_clipboard (#989)");
        assert_eq!(list.get(anchor - 1).map(String::as_str), Some("tmux_pane_path"), "{which}: #989 follows tmux_pane_path");
        assert_eq!(&list[anchor + 1..anchor + 1 + PANEL_COMMANDS.len()], &PANEL_COMMANDS.map(String::from), "{which}: the 5 follow tmux_pane_path and terminal_set_clipboard in this order");
    }
    // 要件103 で改めた(2026-12-10 由谷承認 2・docs/requirements/req-103.md の 2026-12-11 の判断=本数 2 つだけ): agents_open_root・agents_root_windows・agent_root_pending の 3 command を claude_attach_open の直後(webdriver 版は __test_list_windows の前)に足して 95 / 94。上の「5 つが tmux_pane_path の直後にこの順」と下の「__test_list_windows が最後」は変えない。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command `agents_show_root_window` を両方の一覧の agents_end_session の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 102 / 101(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!(lists[0].len(), 115, "webdriver list: 87 + 5 (要件102) + terminal_set_clipboard (#989) + 3 (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list: 86 + 5 (要件102) + terminal_set_clipboard (#989) + 3 (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
}

#[test]
fn ac102_14_commands_check_the_caller_first_and_take_no_pid_tty_target_or_command_string() {
    let code = commands_code();
    assert!(!code.is_empty(), "src/commands/agent_panel.rs exists");
    assert!(
        squash(&fn_body(&code, "caller")).contains("terminal_allowed("),
        "caller() lets the document windows only (terminal_allowed, the same as 要件76・95)"
    );
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約6・(h) の Show All): agent_panel_list は Show All の
    // 真偽だけを受ける。前の期待= 何も受けない。
    let allowed: [(&str, &[&str]); 5] = [
        ("agent_panel_list", &["show_all"]),
        ("agent_panel_set_shown", &["shown"]),
        ("agent_panel_open", &["key"]),
        ("agent_panel_new_session", &["kind", "name"]),
        ("claude_attach_open", &["session_id", "cols", "rows", "on_output", "on_exit"]),
    ];
    for (cmd, wanted) in allowed {
        let params = command_params(&code, cmd);
        assert!(squash(&params).contains("window:Window"), "{cmd} takes the calling Window: {params}");
        let names = page_params(&params);
        assert_eq!(
            names.iter().map(String::as_str).collect::<BTreeSet<_>>(),
            wanted.iter().copied().collect::<BTreeSet<_>>(),
            "{cmd} takes only {wanted:?} from the page: {params}"
        );
        for forbidden in ["command", "program", "args", "argv", "path", "keys", "cmd", "shell", "env", "text", "pid", "tty", "pane", "target", "label", "owner", "session"] {
            assert!(!names.iter().any(|n| n == forbidden), "{cmd} must not take `{forbidden}` from the page: {names:?}");
        }
        let body = fn_body(&code, cmd);
        let first = body.trim_start();
        assert!(first.starts_with("let label = caller(&window)?") || first.starts_with("caller(&window)?"), "{cmd} checks the caller first: {first:.80}");
    }
    assert!(squash(&command_params(&code, "agent_panel_open")).contains("key:String"));
}

#[test]
fn ac102_14_the_agents_window_cannot_call_them_and_only_document_windows_pass_the_caller() {
    for cmd in PANEL_COMMANDS {
        assert!(!app_command_allowed("agents", cmd), "the Agents window may not call {cmd} (契約11 の 5)");
        assert!(app_command_allowed("main", cmd), "a document window may call {cmd}");
    }
    assert!(!terminal_allowed("agents"));
    assert!(terminal_allowed("main"));
    let gate = code_of("src/commands/gate.rs");
    for cmd in PANEL_COMMANDS {
        assert!(!gate.contains(cmd), "gate.rs does not list {cmd}");
    }
}

#[test]
fn ac102_14_a_key_not_in_the_panels_rows_does_nothing() {
    let mut remote = RemoteMachine::new("mini");
    let mut far = row("remote:mini:pid:4101", Origin::Tmux { tty: Some("ttys031".into()), session: None }, RowStatus::Done);
    far.cwd = Some("/Users/someone/work/vellis".into());
    remote.apply_rows(vec![far], NOW);
    let mut here = row("terminal:7", vellis(7), RowStatus::Done);
    here.cwd = Some("/".into());
    let snapshot = snapshot_of(vec![here], &[remote]);
    let rows = panel_rows(&snapshot, Path::new("/"), HOME);
    assert_eq!(plan_for_key(&rows, "terminal:7", &[]), Some(PanelOpenPlan::Terminal { session_id: 7 }));
    assert_eq!(plan_for_key(&rows, "remote:mini:pid:4101", &[]), None, "a remote machine's row is not in the panel");
    assert_eq!(plan_for_key(&rows, "terminal:8", &[]), None, "a key that is not in the latest list");
    assert_eq!(plan_for_key(&rows, "", &[]), None);
    let body = fn_body(&commands_code(), "agent_panel_open");
    assert!(body.contains(".snapshot("), "the key is looked up again in the latest snapshot (契約11 の 2)");
}

#[test]
fn ac102_14_the_new_code_reads_no_agent_files_and_sends_no_tmux_configuration() {
    let mut sources = sources_under("agent_panel");
    sources.push(("commands/agent_panel.rs".to_string(), commands_code()));
    assert!(sources.iter().any(|(rel, code)| rel == "commands/agent_panel.rs" && !code.is_empty()), "commands/agent_panel.rs exists");
    const FORBIDDEN: &[&str] = &[
        "\".claude",
        "/.claude",
        ".claude/",
        "\".codex",
        "/.codex",
        ".codex/",
        "config.toml",
        ".credentials",
        "credentials.json",
        "auth.json",
        "oauth",
        "keychain",
        "Keychain",
    ];
    for (rel, code) in &sources {
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (契約11 の 6)");
        }
        for needle in ["set-option", "set-window-option", "source-file", "\"set\""] {
            assert!(!code.contains(needle), "{rel}: does not send `{needle}` to tmux (契約11 の 6)");
        }
    }
    let commands = commands_code();
    assert!(!commands.contains("process::Command") && !commands.contains("Command::new("), "tmux and claude run through TmuxClient / TerminalManager only");
    assert!(!commands.contains("pipe_pane_args(") && !commands.contains("pipe-pane"), "no pipe is attached from the commands (the poller's pipe_relay_if_free only)");
    // 要件111 で改めた(B・期待は同じ。2026-12-18): AgentSessionsPanel.svelte は SessionsPanel.svelte に替わった(契約1)。前= src/components/AgentSessionsPanel.svelte。
    for rel in ["src/components/SessionsPanel.svelte", "src/lib/agents/agent-panel.ts", "src/lib/layout/claude-attach-tabs.ts"] {
        let ts = read_repo_or_empty(rel);
        assert!(!ts.is_empty(), "{rel} exists");
        for needle in ["/.claude", ".claude/", "/.codex", ".codex/", "set-option"] {
            assert!(!ts.contains(needle), "{rel}: must not contain {needle:?}");
        }
    }
}

#[test]
fn ac102_14_select_agent_pane_sends_only_checked_targets() {
    let tmux = code_of("src/tmux/mod.rs");
    let body = fn_body(&tmux, "select_agent_pane");
    assert!(body.contains("list_pane_ttys(") && body.contains("pane_for_tty("), "the pane comes from tmux's own listing: {body}");
    assert!(body.contains("select_window_args(") && body.contains("select_pane_args("), "the targets go through the checked builders");
}
