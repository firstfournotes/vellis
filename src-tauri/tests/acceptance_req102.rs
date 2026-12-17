//! 要件102(Agents のパネル)ステージ1 周回1 の受け入れテスト — Rust 側(docs/requirements/req-102.md)。
//! 対象= AC-102-1・2・3・5・12・13・15 の Rust の側(AC-102-4 と AC-102-2・12・13 の Web の側は src/lib/agents/agent-panel.req102.acceptance.test.ts・
//! src/lib/layout/panel-registry.req102.acceptance.test.ts・src/lib/layout/agents-panel.page-wiring.req102.acceptance.test.ts・
//! src/components/agents/AgentsWindowView.req102.wiring.test.ts)。
//!
//! 実際の tmux を使うテスト(AC-102-12 の中継・tty → ペイン)は**試験用のソケット**(`tmux -L req102-<pid>-<名前> -f /dev/null`)だけで動かし、
//! 終わりに `kill-server` する。由谷の既定の tmux サーバーには触れない・一覧も取らない。本物の claude / codex は起動しない(偽のプロセスの表と
//! `printf` で 7501 を出すシェルで代える)。`~/.claude`・`~/.codex` は読まない・書かない。
//!
//! ## 実装への契約(test-writer が決めた形。implementer はこれに従う)
//! ### メニュー(AC-102-1・2)= `src-tauri/src/menu.rs`
//! - `pub const PANEL_IDS: [&str; 6] = ["explorer", "recent-files", "find-in-folder", "marks", "agents", "tmux"];`
//! - `panel_menu_label("agents") == Some("Agents")`・`panel_default_shown("agents") == true`
//! - View ▸ Panels の固定の slice: `[&panel_explorer_item, &panel_recent_files_item, &panel_search_item, &panel_agents_item, &panel_tmux_item, &panels_sep, &reset_panel_layout_item]`
//!   (`let panel_agents_item = panel_item(app, "agents")?;`。Marks は今までどおり flag の下で `insert(…, 3)` → 開発版は Search・Marks・Agents・tmux)
//! - `pub const NEW_AGENT_SESSION_ITEM_ID: &str = "new-agent-session";`
//!   `pub const MENU_NEW_AGENT_SESSION_EVENT: &str = "menu_new_agent_session";`
//!   `pub const NEW_AGENT_SESSION_ACCELERATOR: &str = "Ctrl+Shift+A";`
//!   `let new_agent_session_item = MenuItem::with_id(app, NEW_AGENT_SESSION_ITEM_ID, "New Agent Session…", true, Some(NEW_AGENT_SESSION_ACCELERATOR))?;`
//!   File の slice で `new_tmux_session_item` の直後。lib.rs の `on_menu_event` に
//!   `id if id == menu::NEW_AGENT_SESSION_ITEM_ID => { menu::handle_menu_open_click(app_handle, menu::MENU_NEW_AGENT_SESSION_EVENT); }`
//!   (root の無い窓で何もしないのは Web の受け口=New tmux Session と同じ分担)。TS の `src/lib/layout/tab-menu.ts` に同じ綴りの
//!   `export const MENU_NEW_AGENT_SESSION_EVENT = 'menu_new_agent_session';`
//!
//! ### 範囲(AC-102-3)= 新しいモジュール `vellis_lib::agent_panel`(`src-tauri/src/agent_panel/mod.rs`。lib.rs に `pub mod agent_panel;`)
//! - `pub fn rows_in_root(rows: &[AgentRow], root: &Path, home: &str) -> Vec<AgentRow>`
//!   行の cwd(`~` で書かれていれば `home` で絶対に戻す)が root そのものか配下の行だけを、来た順のまま返す。比べるのは要件95 契約4 の 1 と
//!   同じ純関数 `crate::tmux::path_within_root`(実際のパスにそろえ・区切りの単位で比べる)。cwd の無い行・空の行は出さない。場所は問わない
//! - `pub fn panel_rows(snapshot: &AgentsSnapshot, root: &Path, home: &str) -> Vec<AgentRow>`
//!   スナップショットのうち **This Mac の機械(`remote` が `None`)の行だけ**を `rows_in_root` に通す(リモートの行は出さない=契約4 の 2)
//!
//! ### 取得の共有(AC-102-5)
//! - `vellis_lib::agents::poll::shown_for_polling(agents_window_shown: bool, panel_shown: bool) -> bool`(= OR)。`PollContext`・`poll_decision` は変えない
//! - `vellis_lib::agents::AgentsState::set_panel_shown(&self, label: &str, shown: bool)` と `AgentsState::panel_shown(&self) -> bool`
//!   (どれかの**文書の窓**=`terminal::terminal_allowed` の窓でパネルが表に出ているか。ほかのラベルは数えない)
//! - `agents/state.rs` の `poll_loop` は `PollContext { agents_window_shown: shown_for_polling(shown, state.panel_shown()), … }` の形で作る
//! - `claude agents --json` を走らせる所(`run_agents_json_with_path(` / `run_agents_json(` の呼び出し)は `agents/state.rs` の 1 か所のまま
//!
//! ### Codex(AC-102-12)= `vellis_lib::agent_panel::codex`(`src-tauri/src/agent_panel/codex.rs`)
//! - `pub const CODEX_APP: &str = "codex";`(7501 の `app=`)・`pub const CODEX_EXECUTABLE: &str = "codex";`
//! - `pub fn is_codex_session_process(facts: &ProcessFacts, parent: Option<&ProcessFacts>, has_tty: bool) -> bool`
//!   周回0 の 5 の規則: `p_comm` か argv[0] の basename が `codex`・制御端末がある・親が codex でない・**オプション(値を取るものはその値も)を
//!   読み飛ばした後の最初の位置引数が、対話でないサブコマンドの一覧に入らない**(無い・`resume`・`fork`・プロンプト → セッション。
//!   一覧と値を取るオプションは acceptance_req102c.rs の契約 code 1。2026-12-10 直し 1 で「最初の引数が `-` か resume/fork」から改めた)
//! - `pub fn find_codex(path_env: &str) -> Option<PathBuf>`(= `agents::claude_cli::find_in_path(path_env, CODEX_EXECUTABLE, &is_executable_file)`)
//! - `pub fn parse_relayed_status(body: &str, changed_at_ms: u64) -> Option<ProgramStatusRecord>`
//!   中継が書いた 7501 の本文(`state=<idle|working|done|blocked>:app=codex[:kind=<permission|question>]`)を root の記録(`id: None`)にする。
//!   `state=clear`・`app` が codex でない・知らない state・形の悪い本文 → `None`
//!   (2026-12-10 直し 1: 読み方は TS の parseProgramStatus と同じ寛さ=壊れた項目を飛ばし、項目の順を問わない。acceptance_req102c.rs の code 6)
//! - `pub struct CodexRowsInput<'a> { pub pids: &'a [i32], pub facts_of: &'a dyn Fn(i32) -> Option<ProcessFacts>, pub tty_of: &'a dyn Fn(i32) -> Option<String>,
//!   pub cwd_of: &'a dyn Fn(i32) -> Option<String>, pub alive: &'a dyn Fn(i32) -> bool, pub shells: &'a [TerminalShell], pub terminals: &'a [TerminalRecords],
//!   pub relayed_of: &'a dyn Fn(i32) -> Option<ProgramStatusRecord>, pub home: &'a str, pub now_ms: u64 }`
//! - `pub fn codex_rows(input: &CodexRowsInput<'_>) -> Vec<AgentRow>`。行は `kind: "codex"`・名前は記録の `title`(あれば)か `codex`:
//!   1. `pids` のうち生きていて `is_codex_session_process` に当たるもの 1 つにつき 1 行。場所は `agents::process::place_of`。
//!      Vellis のタブの中 → 鍵 `terminal:<id>`・状態はそのターミナルの root の記録が `app=codex` なら `status_from_record(root, terminal.read)`、
//!      無ければ `? Unknown`。tmux の中 → 鍵 `pid:<pid>`・`Origin::Tmux { tty, session: None }`・状態は `relayed_of(pid)` があればそれ、
//!      無ければ `? Unknown`。ほか(iTerm など)→ 鍵 `pid:<pid>`・`? Unknown`。cwd は `cwd_of` を `~` で縮めたもの・`pid` は `Some`
//!   2. root の記録が `app=codex` のターミナルで、1 の行が無いもの → そのターミナルの 7501 だけの行(鍵 `terminal:<id>`・cwd なし)
//!   `merge_rows` の結果(Claude の行)は変えない(app=codex の記録で Claude の行を作らない=今のまま)
//! - `agents/state.rs` の `snapshot` は `codex_rows(` の行を、`attach_tmux_sessions(`・`attach_roots(`・`all_machines_of(` より前に足す
//!   (Agents の窓にも同じ行が出る・tmux のセッション名と root も付く)
//!
//! ### tmux の中の Codex の中継(AC-102-12)
//! - `vellis_lib::tmux`: `pub fn is_tmux_pane_id(s: &str) -> bool`(`%` と数字だけ)・
//!   `pub const PANE_TTYS_FORMAT: &str = "#{pane_tty} #{session_id} #{window_id} #{pane_id}";`・
//!   `#[derive(Clone, Debug, PartialEq, Eq)] pub struct TmuxPaneTty { pub tty: String, pub session_id: String, pub window_id: String, pub pane_id: String }`・
//!   `pub fn parse_pane_ttys(out: &str) -> Vec<TmuxPaneTty>`(空白で 4 つ・tty は `/dev/` で始まる・各 ID の形が正しい行だけ)・
//!   `pub fn pane_for_tty<'a>(panes: &'a [TmuxPaneTty], tty: &str) -> Option<&'a TmuxPaneTty>`(ps の `ttys031` と `/dev/ttys031` の両方で引ける)・
//!   `pub fn pane_pipe_args(pane_id: &str) -> Vec<String>`(= `display-message -p -t <pane> #{pane_pipe}`)・
//!   `pub fn should_attach_relay(pane_pipe_output: &str) -> bool`(前後の空白を除いて `0` のときだけ真)・
//!   `pub fn pipe_pane_args(pane_id: &str, command: &str) -> Vec<String>`(= `pipe-pane -O -t <pane> <command>`。`-o` は使わない)・
//!   `TmuxClient::list_pane_ttys(&self) -> Result<Vec<TmuxPaneTty>, String>`(サーバーが無い → `Ok(空)`)・
//!   `TmuxClient::pipe_relay_if_free(&self, pane_id: &str, command: &str) -> Result<bool, String>`
//!   (ペインの ID の形が悪ければ `Err` で tmux を呼ばない。`#{pane_pipe}` が 0 のときだけ `pipe-pane -O` を掛けて `Ok(true)`、1 なら何もせず `Ok(false)`)
//! - `vellis_lib::agent_panel::relay`(`src-tauri/src/agent_panel/relay.rs`):
//!   `pub const RELAY_FLAG: &str = "--agents-tmux-relay";`・`pub const RELAY_MAX_BODY_BYTES: usize = 1024;`・
//!   `#[derive(Default)] pub struct RelayScanner` と `pub fn push(&mut self, chunk: &[u8]) -> Option<String>`
//!   (この塊で閉じた `ESC ] 7501 ; <本文> (BEL | ESC \)` のうち最後のもので、本文が `state=` で始まり UTF-8 で RELAY_MAX_BODY_BYTES 以下のもの。
//!   2026-12-10 直し 1: `state` の項目が先頭でなくてもよく、`id` の項目のある子の本文は読み流す=acceptance_req102c.rs の code 6。
//!   塊の境目をまたいでよい。長すぎる本文は捨てて次を読む)・
//!   `pub fn run_tmux_relay<R: std::io::Read>(input: R, file: &Path) -> std::io::Result<()>`(入力の終わりまで読み、本文が変わるたびに
//!   `file` をその本文だけ(改行なし)で書き直す。本文が来なければ `file` を作らない。ペインの中身は書かない)・
//!   `pub fn relay_command(exe: &Path, file: &Path) -> String`(`'<exe>' --agents-tmux-relay '<file>'`。`'` は `'\''` で包む。
//!   2026-12-10 直し 1: そのうえで `#` → `##`・`%` → `%%`=acceptance_req102c.rs の security 1)・
//!   `pub fn relay_file_for(dir: &Path, pane_id: &str) -> Option<PathBuf>`(`dir/tmux-pane-<数字>`。ペインの ID でなければ `None`)
//! - `vellis_lib::cli::Cli` に `#[arg(long = "agents-tmux-relay", value_name = "FILE")] pub agents_tmux_relay: Option<PathBuf>`。
//!   main.rs は `--print-build-info` と同じく IPC の probe より前で分岐し、標準入力を `run_tmux_relay` に渡して 0 で終わる
//!   (2026-12-10 直し 2: 終わりにファイルを `state=clear` で書き直す・`--agents-tmux-relay-pid` の Codex が終わっても終わる=acceptance_req102d.rs)
//! - 中継を掛ける所(ポーラーの側)は `pipe_relay_if_free(` と `relay_command(` を使う(`src-tauri/src/agents/state.rs` か `src-tauri/src/agent_panel/` の中)
//!
//! ### 見つからないとき(AC-102-13 の Rust の側)= `find_codex`(上)。文言と「+」の灰色は Web の純関数(agent-panel.req102.acceptance.test.ts)
//!
//! ## 赤の源
//! `vellis_lib::agent_panel`・`menu::NEW_AGENT_SESSION_*`・`tmux::{is_tmux_pane_id, PANE_TTYS_FORMAT, …}`・`agents::poll::shown_for_polling`・
//! `AgentsState::set_panel_shown`・`Cli::agents_tmux_relay` が無いので、このファイルはコンパイルで赤(全テストが巻き込まれる)。
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 範囲の関数は Rust に置く(要件95 契約4 の 1 の `path_within_root` が実際のパスにそろえるので、ファイルの道具が要る)。1 行の中身は Web(TS)
//! - パネルが表に出ていることを Rust へ知らせる command(と `generate_handler!` の本数のテストの書き換え=承認 3)は周回2(パネルの部品の配線・
//!   AC-102-14 の command の形)でまとめて足す。周回1 は `AgentsState` の口・OR の純関数・poll_loop の形までを固定する
//! - Codex の中継の本文の解析・Codex の行は `src-tauri/src/agents/` の外(`agent_panel/`)に置く: 要件94 の安全の走査が `agents/` で
//!   ファイルを読む(`read_to_string(`)・プロセスを起こすことを禁じている(承認の外の書き換えを避ける)
//! - Codex の 7501 の記録で Claude の行を作らない(今の `claude_records` のまま)。Codex の行は別の関数 `codex_rows` で足す(鍵の重なりを避ける)
//! - 中継の本文は app を問わず書き、`parse_relayed_status` が `app=codex` だけを行の状態にする(ペインで後から claude を動かしても Codex の行に混ざらない)
//! - Codex の `codex exec …`(最初の位置引数が `exec`)は対話のセッションでないので拾わない。`codex "<プロンプト>"` は拾う
//!   (2026-12-10 直し 1: /code-review 1 の指摘で、許すものを並べる形から、対話でないサブコマンドを除く形に改めた)

use std::collections::{BTreeSet, HashMap};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::str::FromStr;
use std::time::{Duration, Instant};

use clap::Parser;
use muda::accelerator::Accelerator;

use vellis_lib::agent_panel::codex::{
    codex_rows, find_codex, is_codex_session_process, parse_relayed_status, CodexRowsInput, CODEX_APP, CODEX_EXECUTABLE,
};
use vellis_lib::agent_panel::relay::{
    relay_command, relay_file_for, run_tmux_relay, RelayScanner, RELAY_FLAG, RELAY_MAX_BODY_BYTES,
};
use vellis_lib::agent_panel::{panel_rows, rows_in_root};
use vellis_lib::agents::poll::{poll_decision, shown_for_polling, PollContext, PollDecision};
use vellis_lib::agents::process::{ProcessFacts, TerminalShell};
use vellis_lib::agents::program_status::{BlockedKind, ProgramStatusRecord, RecordState};
use vellis_lib::agents::table::{
    all_machines_of, display, merge_rows, AgentRow, AgentsSnapshot, MergeInput, Origin, RemoteMachine, RowStatus, TerminalRecords,
};
use vellis_lib::agents::usage::UsageState;
use vellis_lib::agents::{AgentsState, POLL_INTERVAL_HIDDEN, POLL_INTERVAL_SHOWN};
use vellis_lib::cli::Cli;
use vellis_lib::menu::{
    panel_default_shown, panel_item_id, panel_menu_label, panel_of_item_id, MENU_NEW_AGENT_SESSION_EVENT, NEW_AGENT_SESSION_ACCELERATOR,
    NEW_AGENT_SESSION_ITEM_ID, NEW_TERMINAL_TAB_ACCELERATOR, NEW_TMUX_SESSION_ACCELERATOR, PANEL_IDS,
};
use vellis_lib::tmux::{
    is_tmux_pane_id, pane_for_tty, pane_pipe_args, parse_pane_ttys, pipe_pane_args, should_attach_relay, tmux_clean_env, TmuxClient,
    TmuxPaneTty, PANE_TTYS_FORMAT, TMUX_FALLBACK_PATHS,
};

const WAIT: Duration = Duration::from_secs(10);

extern "C" {
    #[link_name = "getuid"]
    fn libc_getuid() -> u32;
}

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ読み方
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

fn menu_rs_code() -> String {
    code_of("src/menu.rs")
}

fn lib_rs_code() -> String {
    code_of("src/lib.rs")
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

fn balanced_call(code: &str, start: usize) -> &str {
    let open = code[start..].find('(').expect("call must have '('") + start;
    let close = matching_close(code, open);
    &code[start..=close]
}

fn first_string_literal(s: &str) -> Option<&str> {
    let a = s.find('"')? + 1;
    let b = s[a..].find('"')? + a;
    Some(&s[a..b])
}

fn arguments(call: &str) -> Vec<&str> {
    let open = call.find('(').expect("call must have '('");
    let inner = &call[open + 1..call.len() - 1];
    inner.split(',').map(str::trim).filter(|s| !s.is_empty()).collect()
}

fn last_argument(call: &str) -> String {
    arguments(call).last().map(|s| s.to_string()).unwrap_or_default()
}

fn submenu_call_with_label<'a>(code: &'a str, label: &str) -> Option<&'a str> {
    let mut search = 0;
    while let Some(rel) = code[search..].find("Submenu::with_") {
        let start = search + rel;
        let call = balanced_call(code, start);
        search = start + "Submenu::with_".len();
        if first_string_literal(call) == Some(label) {
            return Some(call);
        }
    }
    None
}

fn submenu_item_idents(call: &str) -> Vec<&str> {
    let slice_open = call.find("&[").expect("submenu must take an item slice");
    let slice_end = matching_close(call, slice_open + 1);
    call[slice_open + 2..slice_end]
        .split(',')
        .map(|s| s.trim().trim_start_matches('&'))
        .filter(|s| !s.is_empty())
        .collect()
}

fn item_call_using<'a>(code: &'a str, kind: &str, const_name: &str) -> Option<&'a str> {
    let needle = format!("{kind}::with_id(");
    let mut search = 0;
    while let Some(rel) = code[search..].find(&needle) {
        let start = search + rel;
        search = start + needle.len();
        let preceded_by_ident = code[..start].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_');
        if preceded_by_ident {
            continue;
        }
        let call = balanced_call(code, start);
        if call.contains(const_name) {
            return Some(call);
        }
    }
    None
}

fn let_binding_before<'a>(code: &'a str, use_pos: usize, what: &str) -> &'a str {
    let let_pos = code[..use_pos]
        .rfind("let ")
        .unwrap_or_else(|| panic!("{what} must be used inside a let binding"));
    code[let_pos + 4..use_pos]
        .split(|c: char| c == '=' || c.is_whitespace())
        .find(|s| !s.is_empty())
        .expect("binding name after `let`")
}

fn item_binding(code: &str, kind: &str, const_name: &str) -> String {
    let call = item_call_using(code, kind, const_name).unwrap_or_else(|| panic!("menu.rs must build {kind}::with_id(… {const_name} …)"));
    let use_pos = call.as_ptr() as usize - code.as_ptr() as usize;
    let_binding_before(code, use_pos, const_name).to_string()
}

fn str_const<'a>(code: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("pub const {name}: &str = \"");
    let start = code.find(&needle)? + needle.len();
    let end = code[start..].find('"')? + start;
    Some(&code[start..end])
}

fn on_menu_event_block(code: &str) -> &str {
    let start = code.find("on_menu_event(").expect("lib.rs must call on_menu_event");
    balanced_call(code, start)
}

fn menu_arm_body<'a>(block: &'a str, needle: &str) -> &'a str {
    let pos = block
        .find(needle)
        .unwrap_or_else(|| panic!("on_menu_event must dispatch {needle}"));
    let arrow = block[pos..].find("=>").expect("match arm must have =>") + pos;
    let open = block[arrow..].find('{').expect("arm body must be a block") + arrow;
    let close = matching_close(block, open);
    &block[open..=close]
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_str = false;
    let mut chars = code.chars();
    while let Some(c) = chars.next() {
        if in_str {
            match c {
                '\\' => {
                    cur.push(c);
                    if let Some(next) = chars.next() {
                        cur.push(next);
                    }
                }
                '"' => {
                    out.push(std::mem::take(&mut cur));
                    in_str = false;
                }
                _ => cur.push(c),
            }
        } else if c == '"' {
            in_str = true;
        }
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

fn set(items: &[&str]) -> BTreeSet<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn s(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

fn cargo_section_body(header: &str) -> String {
    let toml = read_source_or_empty("Cargo.toml");
    let start = toml.find(header).unwrap_or_else(|| panic!("Cargo.toml has {header}")) + header.len();
    let rest = &toml[start..];
    let end = rest.find("\n[").unwrap_or(rest.len());
    rest[..end].to_string()
}

fn cargo_section_keys(header: &str) -> BTreeSet<String> {
    cargo_section_body(header)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(|l| l.split('=').next())
        .map(|k| k.trim().trim_matches('"').to_string())
        .collect()
}

// ---------------------------------------------------------------------------
// helpers(行・記録・プロセスの表)
// ---------------------------------------------------------------------------

fn row(key: &str, cwd: Option<&str>, origin: Origin) -> AgentRow {
    let status = RowStatus::Idle;
    AgentRow {
        key: key.to_string(),
        kind: "claude",
        origin,
        display: display(&status),
        status,
        name: key.to_string(),
        cwd: cwd.map(str::to_string),
        session_id: None,
        pid: None,
        started_at_ms: None,
        changed_at_ms: 0,
        msg: None,
        children: Vec::new(),
        active_children: 0,
        usage: None,
        root: None,
    }
}

fn tmux_origin() -> Origin {
    Origin::Tmux { tty: Some("ttys031".into()), session: None }
}

fn keys(rows: &[AgentRow]) -> Vec<String> {
    rows.iter().map(|r| r.key.clone()).collect()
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

fn record(app: &str, state: RecordState, kind: Option<BlockedKind>, changed_at_ms: u64) -> ProgramStatusRecord {
    ProgramStatusRecord {
        id: None,
        state,
        kind,
        progress: None,
        app: Some(app.to_string()),
        title: None,
        msg: None,
        changed_at_ms,
    }
}

fn terminal(session_id: u32, records: Vec<ProgramStatusRecord>, read: bool) -> TerminalRecords {
    TerminalRecords {
        session_id,
        label: "main".into(),
        tab_title: format!("Terminal {session_id}"),
        root_name: "work".into(),
        records,
        read,
    }
}

fn facts(parent: i32, name: &str, args: &[&str]) -> ProcessFacts {
    ProcessFacts { parent, name: name.to_string(), args: args.iter().map(|a| a.to_string()).collect(), exe_path: None }
}

fn facts_exe(parent: i32, name: &str, args: &[&str], exe: &str) -> ProcessFacts {
    ProcessFacts { exe_path: Some(exe.to_string()), ..facts(parent, name, args) }
}

const HOME: &str = "/Users/someone";
const NOW: u64 = 1_796_500_000_000;

/// 周回0 の 5 の規則を写したプロセスの表(pid → (facts, tty, cwd))。
///
/// - 80 tmux のサーバー ─ 90 zsh ─ 100 codex(対話・tty あり)→ 行 / 101 codex の子の codex(親が codex)→ 除く
/// - 80 ─ 110 zsh ─ 111 node(`node /opt/homebrew/bin/codex resume`)→ 除く ─ 112 本体の codex(`… resume abc`)→ 行
/// - 120 `codex app-server --listen`(tty なし・launchd の子)→ 除く
/// - 130 ChatGPT.app の中の `codex app-server`(tty なし)・131 `codex exec-server`(tty なし)→ 除く
/// - 140 `codex-code-mode-host`(名前が違う・tty あり)→ 除く
/// - 150 `codex agents`(tty あり)→ 除く・190 `codex exec "fix"`(tty あり)→ 除く
/// - 300 Vellis のターミナルのシェル ─ 160 `codex --model o3`(tty あり)→ 行(Vellis)
/// - 171 iTermServer ─ 172 zsh ─ 170 `codex fork`(tty あり)→ 行(iTerm)
/// - 180 死んだ codex → 除く
struct Machine {
    facts: HashMap<i32, ProcessFacts>,
    ttys: HashMap<i32, String>,
    cwds: HashMap<i32, String>,
    dead: Vec<i32>,
}

fn machine() -> Machine {
    let mut facts_map = HashMap::new();
    let mut ttys = HashMap::new();
    let mut cwds = HashMap::new();
    let mut add = |pid: i32, f: ProcessFacts, tty: Option<&str>, cwd: Option<&str>| {
        facts_map.insert(pid, f);
        if let Some(t) = tty {
            ttys.insert(pid, t.to_string());
        }
        if let Some(c) = cwd {
            cwds.insert(pid, c.to_string());
        }
    };
    add(80, facts(1, "tmux", &["tmux"]), None, None);
    add(90, facts(80, "zsh", &["-zsh"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    add(100, facts(90, "codex", &["codex"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    add(101, facts(100, "codex", &["codex", "--sandbox-helper"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    add(110, facts(80, "zsh", &["-zsh"]), Some("ttys011"), Some("/Users/someone/work/notes"));
    add(111, facts(110, "node", &["node", "/opt/homebrew/bin/codex", "resume"]), Some("ttys011"), Some("/Users/someone/work/notes"));
    add(
        112,
        facts(111, "codex", &["/opt/homebrew/lib/node_modules/@openai/codex/vendor/aarch64-apple-darwin/codex/codex", "resume", "abc"]),
        Some("ttys011"),
        Some("/Users/someone/work/notes"),
    );
    add(120, facts(1, "codex", &["codex", "app-server", "--listen", "unix:///tmp/x"]), None, Some("/"));
    add(
        130,
        facts_exe(1, "codex", &["codex", "app-server"], "/Applications/ChatGPT.app/Contents/Resources/codex"),
        None,
        Some("/"),
    );
    add(
        131,
        facts_exe(130, "codex", &["codex", "exec-server"], "/Applications/ChatGPT.app/Contents/Resources/codex"),
        None,
        Some("/"),
    );
    add(140, facts(90, "codex-code-mode", &["/opt/homebrew/bin/codex-code-mode-host"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    add(150, facts(90, "codex", &["codex", "agents"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    add(190, facts(90, "codex", &["codex", "exec", "fix"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    add(
        200,
        facts_exe(1, "vellis", &["/Applications/Vellis.app/Contents/MacOS/vellis"], "/Applications/Vellis.app/Contents/MacOS/vellis"),
        None,
        None,
    );
    add(300, facts(200, "zsh", &["-zsh"]), Some("ttys020"), Some("/Users/someone/work/vellis/src"));
    add(160, facts(300, "codex", &["codex", "--model", "o3"]), Some("ttys020"), Some("/Users/someone/work/vellis/src"));
    add(171, facts(1, "iTermServer-3.6.6", &["iTermServer-3.6.6"]), None, None);
    add(172, facts(171, "zsh", &["-zsh"]), Some("ttys030"), Some("/Users/someone/work/blog"));
    add(170, facts(172, "codex", &["codex", "fork"]), Some("ttys030"), Some("/Users/someone/work/blog"));
    add(180, facts(90, "codex", &["codex"]), Some("ttys010"), Some("/Users/someone/work/vellis"));
    Machine { facts: facts_map, ttys, cwds, dead: vec![180] }
}

impl Machine {
    fn pids(&self) -> Vec<i32> {
        let mut pids: Vec<i32> = self.facts.keys().copied().collect();
        pids.sort();
        pids
    }
}

fn shells() -> Vec<TerminalShell> {
    vec![TerminalShell { session_id: 3, label: "main".into(), shell_pid: 300 }]
}

/// `codex_rows` を表 `m` と、ターミナルの記録・中継の記録で呼ぶ。
fn codex_rows_of(
    m: &Machine,
    terminals: &[TerminalRecords],
    relayed: &HashMap<i32, ProgramStatusRecord>,
) -> Vec<AgentRow> {
    let pids = m.pids();
    let shells = shells();
    let facts_of = |pid: i32| m.facts.get(&pid).cloned();
    let tty_of = |pid: i32| m.ttys.get(&pid).cloned();
    let cwd_of = |pid: i32| m.cwds.get(&pid).cloned();
    let alive = |pid: i32| m.facts.contains_key(&pid) && !m.dead.contains(&pid);
    let relayed_of = |pid: i32| relayed.get(&pid).cloned();
    codex_rows(&CodexRowsInput {
        pids: &pids,
        facts_of: &facts_of,
        tty_of: &tty_of,
        cwd_of: &cwd_of,
        alive: &alive,
        shells: &shells,
        terminals,
        relayed_of: &relayed_of,
        home: HOME,
        now_ms: NOW,
    })
}

fn by_key<'a>(rows: &'a [AgentRow], key: &str) -> &'a AgentRow {
    rows.iter().find(|r| r.key == key).unwrap_or_else(|| panic!("no row {key}: {:?}", keys(rows)))
}

// ---------------------------------------------------------------------------
// AC-102-1 パネルの表(Rust 側=PANEL_IDS と View ▸ Panels)
// ---------------------------------------------------------------------------

#[test]
fn ac102_1_panel_ids_gain_agents_before_tmux_and_it_is_shown_by_default_as_agents() {
    assert_eq!(PANEL_IDS, ["explorer", "recent-files", "find-in-folder", "marks", "agents", "tmux"]);
    assert_eq!(panel_menu_label("agents"), Some("Agents"));
    assert!(panel_default_shown("agents"), "shown by default (契約1 の 1)");
    assert_eq!(panel_item_id("agents"), "panel:agents");
    assert_eq!(panel_of_item_id("panel:agents"), Some("agents"));
    // ほかの行は変わらない
    assert_eq!(panel_menu_label("tmux"), Some("tmux"));
    assert!(panel_default_shown("tmux"));
    assert_eq!(panel_menu_label("marks"), Some("Marks"));
    assert!(!panel_default_shown("marks"));
    assert_eq!(panel_menu_label("find-in-folder"), Some("Search"));
    assert_eq!(panel_of_item_id("panel:agent"), None);
    assert_eq!(panel_menu_label("Agents"), None, "the id is lower case");
}

#[test]
fn ac102_1_view_panels_submenu_holds_agents_after_search_and_before_tmux() {
    let code = menu_rs_code();
    let panels = submenu_call_with_label(&code, "Panels").expect("menu.rs must build a \"Panels\" submenu");
    assert_eq!(
        submenu_item_idents(panels),
        [
            "panel_explorer_item",
            "panel_recent_files_item",
            "panel_search_item",
            "panel_agents_item",
            "panel_tmux_item",
            "panels_sep",
            "reset_panel_layout_item"
        ],
        "Panels: Agents between Search and tmux (Marks is still inserted at 3 when the flag is on → Search, Marks, Agents, tmux)"
    );
    assert!(
        squash(&code).contains(&squash("let panel_agents_item = panel_item(app, \"agents\")")),
        "menu.rs must bind `let panel_agents_item = panel_item(app, \"agents\")?;` (the one helper that makes the panel checks)"
    );
    assert!(code.contains("panels_menu.insert(&panel_item(app, \"marks\")?, 3)"), "the Marks insert index stays 3 (table order: marks, agents, tmux)");
}

#[test]
fn ac102_1_ts_panel_table_has_the_agents_row_between_marks_and_tmux() {
    let ts = read_repo_or_empty("src/lib/layout/panel-registry.ts");
    let squashed = squash(&ts);
    assert!(
        squashed.contains(&squash("{ id: 'agents', title: 'AGENTS', defaultSide: 'right', defaultVisible: true }")),
        "panel-registry.ts must carry the agents row (AGENTS / right / shown by default / no flag)"
    );
    let marks = squashed.find("id:'marks'").expect("marks row");
    let agents = squashed.find("id:'agents'").expect("agents row");
    let tmux = squashed.find("id:'tmux'").expect("tmux row");
    assert!(marks < agents && agents < tmux, "table order: marks, agents, tmux");
    for panel in PANEL_IDS {
        assert!(ts.contains(&format!("'{panel}'")), "panel-registry.ts must know '{panel}' (the same ids as Rust)");
    }
}

// ---------------------------------------------------------------------------
// AC-102-2 File ▸ New Agent Session…(契約2)
// ---------------------------------------------------------------------------

#[test]
fn ac102_2_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(NEW_AGENT_SESSION_ITEM_ID, "new-agent-session");
    assert_eq!(MENU_NEW_AGENT_SESSION_EVENT, "menu_new_agent_session");
    assert_eq!(NEW_AGENT_SESSION_ACCELERATOR, "Ctrl+Shift+A");
    let code = menu_rs_code();
    for (name, value) in [
        ("NEW_AGENT_SESSION_ITEM_ID", "new-agent-session"),
        ("MENU_NEW_AGENT_SESSION_EVENT", "menu_new_agent_session"),
        ("NEW_AGENT_SESSION_ACCELERATOR", "Ctrl+Shift+A"),
    ] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\"`");
    }
    let ts = read_repo_or_empty("src/lib/layout/tab-menu.ts");
    assert_eq!(ts_string_const(&ts, "MENU_NEW_AGENT_SESSION_EVENT"), MENU_NEW_AGENT_SESSION_EVENT);
}

#[test]
fn ac102_2_accelerator_parses_is_unique_and_differs_from_the_neighbours_and_window_agents() {
    let acc = Accelerator::from_str(NEW_AGENT_SESSION_ACCELERATOR)
        .unwrap_or_else(|e| panic!("'{NEW_AGENT_SESSION_ACCELERATOR}' must parse: {e:?}"));
    assert_ne!(acc, Accelerator::from_str(NEW_TMUX_SESSION_ACCELERATOR).unwrap());
    assert_ne!(acc, Accelerator::from_str(NEW_TERMINAL_TAB_ACCELERATOR).unwrap());
    assert_ne!(acc, Accelerator::from_str("CmdOrCtrl+Shift+A").unwrap(), "Shift + Command + A stays Window ▸ Agents");
    let code = menu_rs_code();
    let same = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok())
        .filter(|a| *a == acc)
        .count();
    assert_eq!(same, 1, "Control + Shift + A is registered exactly once in menu.rs");
}

#[test]
fn ac102_2_menu_item_carries_the_english_label_and_the_constants() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "NEW_AGENT_SESSION_ITEM_ID")
        .expect("menu.rs must build MenuItem::with_id(… NEW_AGENT_SESSION_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
    assert_eq!(first_string_literal(call), Some("New Agent Session…"));
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(last_argument(call), "Some(NEW_AGENT_SESSION_ACCELERATOR)", "the accelerator is the constant: {call}");
    assert_eq!(item_binding(&code, "MenuItem", "NEW_AGENT_SESSION_ITEM_ID"), "new_agent_session_item");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "New Agent Session…").count(), 1, "one label literal");
}

#[test]
fn ac102_2_file_menu_places_new_agent_session_right_after_new_tmux_session() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    let tmux = idents.iter().position(|i| *i == "new_tmux_session_item").expect("File holds New tmux Session");
    assert_eq!(idents.get(tmux + 1), Some(&"new_agent_session_item"), "New Agent Session… right after New tmux Session: {idents:?}");
    assert_eq!(idents.iter().filter(|i| **i == "new_agent_session_item").count(), 1);
    assert_eq!(idents.len(), 22, "File: 20 entries + New Agent Session… + SSH Machines… (要件98 ステージ2): {idents:?}");
    for label in ["View", "Window", "Edit", "Go", "Format"] {
        if let Some(call) = submenu_call_with_label(&code, label) {
            assert!(!submenu_item_idents(call).contains(&"new_agent_session_item"), "{label} must not hold new_agent_session_item");
        }
    }
}

#[test]
fn ac102_2_lib_rs_dispatches_the_item_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let body = menu_arm_body(block, "menu::NEW_AGENT_SESSION_ITEM_ID");
    assert!(
        squash(body).contains(&squash("menu::handle_menu_open_click(app_handle, menu::MENU_NEW_AGENT_SESSION_EVENT)")),
        "the arm emits MENU_NEW_AGENT_SESSION_EVENT to the focused window (the window shows its Agents panel and opens the kind menu): {body}"
    );
}

// ---------------------------------------------------------------------------
// AC-102-3 範囲(契約4・純関数。tempdir とシンボリックリンクで確かめる)
// ---------------------------------------------------------------------------

struct Tree {
    _dir: tempfile::TempDir,
    /// 実際のパス(/private/var/…)。
    base: PathBuf,
    /// tempdir が返したままのパス(/var/… = macOS では /private/var へのリンク)。
    raw: PathBuf,
}

/// base/notes, base/notes/sub, base/notes-other, base/elsewhere,
/// base/alias → notes/sub(外から中へのリンク), base/notes/out-link → elsewhere(中から外へのリンク)
fn tree() -> Tree {
    let dir = tempfile::tempdir().expect("tempdir");
    let raw = dir.path().to_path_buf();
    let base = raw.canonicalize().expect("canonicalize tempdir");
    for d in ["notes/sub", "notes-other", "elsewhere"] {
        std::fs::create_dir_all(base.join(d)).unwrap();
    }
    std::os::unix::fs::symlink(base.join("notes/sub"), base.join("alias")).unwrap();
    std::os::unix::fs::symlink(base.join("elsewhere"), base.join("notes/out-link")).unwrap();
    Tree { _dir: dir, base, raw }
}

fn p(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[test]
fn ac102_3_rows_under_the_root_or_the_root_itself_are_kept_and_others_dropped() {
    let t = tree();
    let root = t.base.join("notes");
    let rows = vec![
        row("pid:1", Some(&p(&t.base.join("notes"))), tmux_origin()),
        row("pid:2", Some(&p(&t.base.join("notes/sub"))), tmux_origin()),
        row("pid:3", Some(&p(&t.base.join("notes-other"))), tmux_origin()),
        row("pid:4", Some(&p(&t.base.join("elsewhere"))), tmux_origin()),
        row("pid:5", None, tmux_origin()),
        row("pid:6", Some(""), tmux_origin()),
        row("pid:7", Some(&p(&t.base.join("notes/sub/gone"))), tmux_origin()),
    ];
    let kept = rows_in_root(&rows, &root, "/nonexistent-home");
    assert_eq!(keys(&kept), s(&["pid:1", "pid:2", "pid:7"]), "root itself and under it; not notes-other, not elsewhere, no cwd → out");
    assert_eq!(kept[1], rows[1], "rows come back as they were");
}

#[test]
fn ac102_3_symlinks_are_resolved_both_ways_and_private_tmp_aliases_match() {
    let t = tree();
    let rows = vec![
        // 外から中へのリンク: 実際は notes/sub → 出す
        row("pid:10", Some(&p(&t.base.join("alias"))), tmux_origin()),
        // 中から外へのリンク: 実際は elsewhere → 出さない
        row("pid:11", Some(&p(&t.base.join("notes/out-link"))), tmux_origin()),
        // /var/… と /private/var/… の取り違え: 同じ所 → 出す
        row("pid:12", Some(&p(&t.raw.join("notes/sub"))), tmux_origin()),
    ];
    let kept = rows_in_root(&rows, &t.raw.join("notes"), "/nonexistent-home");
    assert_eq!(keys(&kept), s(&["pid:10", "pid:12"]), "symlinks are compared as real paths");
    let kept_real = rows_in_root(&rows, &t.base.join("notes"), "/nonexistent-home");
    assert_eq!(keys(&kept_real), s(&["pid:10", "pid:12"]), "the same with the real root");
    // `..` を含む cwd は拾わない(要件95 契約4 の 1 の関数のまま)
    let dotted = vec![row("pid:13", Some(&p(&t.base.join("notes/../notes-other"))), tmux_origin())];
    assert!(rows_in_root(&dotted, &t.base.join("notes"), "/nonexistent-home").is_empty());
}

#[test]
fn ac102_3_tilde_cwds_are_expanded_with_home() {
    let t = tree();
    let home = p(&t.base);
    let rows = vec![
        row("pid:20", Some("~/notes/sub"), tmux_origin()),
        row("pid:21", Some("~/notes-other"), tmux_origin()),
        row("pid:22", Some("~"), tmux_origin()),
    ];
    let kept = rows_in_root(&rows, &t.base.join("notes"), &home);
    assert_eq!(keys(&kept), s(&["pid:20"]), "`~/notes/sub` is under the root; `~/notes-other` and `~` are not");
}

#[test]
fn ac102_3_the_place_does_not_matter() {
    let t = tree();
    let cwd = p(&t.base.join("notes/sub"));
    let rows = vec![
        row("terminal:1", Some(&cwd), Origin::Vellis { session_id: 1, label: "main".into(), root_name: "notes".into(), tab_title: "T".into() }),
        row("pid:2", Some(&cwd), tmux_origin()),
        row("pid:3", Some(&cwd), Origin::App { name: "iTerm".into(), tty: Some("ttys004".into()) }),
        row("pid:4", Some(&cwd), Origin::App { name: "Claude".into(), tty: None }),
        row("bg:5", Some(&cwd), Origin::Background { tty: None }),
        row("pid:6", Some(&cwd), Origin::Other { tty: None }),
    ];
    let kept = rows_in_root(&rows, &t.base.join("notes"), "/nonexistent-home");
    assert_eq!(keys(&kept), keys(&rows), "Vellis, tmux, apps, Background and Other alike");
}

#[test]
fn ac102_3_panel_rows_take_this_mac_only_and_never_a_remote_machine() {
    let t = tree();
    let cwd = p(&t.base.join("notes/sub"));
    let local = vec![
        row("pid:30", Some(&cwd), tmux_origin()),
        row("pid:31", Some(&p(&t.base.join("elsewhere"))), tmux_origin()),
    ];
    let mut remote = RemoteMachine::new("mac-mini");
    remote.apply_rows(vec![row("remote:mac-mini:pid:30", Some(&cwd), Origin::Tmux { tty: None, session: None })], NOW);
    let snap = snapshot_of(local, &[remote]);
    assert_eq!(snap.machines.len(), 2, "test setup: This Mac and one remote machine");
    let rows = panel_rows(&snap, &t.base.join("notes"), "/nonexistent-home");
    assert_eq!(keys(&rows), s(&["pid:30"]), "the remote row with the same path is not shown (契約4 の 2)");
}

#[test]
fn ac102_3_the_range_uses_the_same_pure_function_as_the_tmux_panel() {
    let code = sources_under("agent_panel").into_iter().map(|(_, c)| c).collect::<Vec<_>>().join("\n");
    assert!(!code.is_empty(), "src-tauri/src/agent_panel/ exists");
    assert!(code.contains("path_within_root("), "the range is 要件95 契約4 の 1's path_within_root (no second copy of the rule)");
    let lib = lib_rs_code();
    assert!(lib.contains("pub mod agent_panel;"), "lib.rs declares `pub mod agent_panel;`");
}

// ---------------------------------------------------------------------------
// AC-102-5 取得の共有と間隔(契約3)
// ---------------------------------------------------------------------------

fn ctx(agents_window_shown: bool) -> PollContext {
    PollContext { agents_window_shown, document_windows: 1, claude_found: true, in_flight: false }
}

#[test]
fn ac102_5_the_panel_shown_anywhere_polls_every_2_s_like_the_agents_window() {
    assert!(!shown_for_polling(false, false));
    assert!(shown_for_polling(true, false));
    assert!(shown_for_polling(false, true));
    assert!(shown_for_polling(true, true));
    assert_eq!(poll_decision(&ctx(shown_for_polling(false, true))), PollDecision::Run { interval: POLL_INTERVAL_SHOWN });
    assert_eq!(poll_decision(&ctx(shown_for_polling(true, false))), PollDecision::Run { interval: POLL_INTERVAL_SHOWN });
    assert_eq!(poll_decision(&ctx(shown_for_polling(false, false))), PollDecision::Run { interval: POLL_INTERVAL_HIDDEN });
    assert_eq!(POLL_INTERVAL_SHOWN, Duration::from_secs(2));
    assert_eq!(POLL_INTERVAL_HIDDEN, Duration::from_secs(5));
    // 「claude が無い → Stop」は変えない(Codex の行も取り直さない=判断の記録 2026-12-10)
    let no_claude = PollContext { agents_window_shown: shown_for_polling(false, true), document_windows: 1, claude_found: false, in_flight: false };
    assert_eq!(poll_decision(&no_claude), PollDecision::Stop);
}

#[test]
fn ac102_5_agents_state_counts_the_panel_of_document_windows_only() {
    let state = AgentsState::default();
    assert!(!state.panel_shown(), "nothing is shown at first");
    state.set_panel_shown("main", true);
    assert!(state.panel_shown());
    state.set_panel_shown("vellis-2", true);
    state.set_panel_shown("main", false);
    assert!(state.panel_shown(), "vellis-2 still shows it");
    state.set_panel_shown("vellis-2", false);
    assert!(!state.panel_shown(), "no window shows it");
    for label in ["agents", "web-tab-1", "vellis-", "vellis-x", ""] {
        state.set_panel_shown(label, true);
        assert!(!state.panel_shown(), "{label:?} is not a document window: not counted");
    }
}

#[test]
fn ac102_5_poll_loop_ors_the_panel_into_the_unchanged_poll_context() {
    let state = code_of("src/agents/state.rs");
    let body = fn_body(&state, "poll_loop");
    let at = body.find("PollContext {").expect("poll_loop builds a PollContext");
    let literal = &body[at..=matching_close(&body, at + "PollContext ".len())];
    assert!(
        squash(literal).contains("agents_window_shown:shown_for_polling("),
        "agents_window_shown is shown_for_polling(the window, the panel): {literal}"
    );
    assert!(squash(&body).contains(".panel_shown()"), "poll_loop asks AgentsState::panel_shown(): {body}");
    let poll = code_of("src/agents/poll.rs");
    let ctx_at = poll.find("pub struct PollContext").expect("PollContext");
    let ctx_body = &poll[ctx_at..=matching_close(&poll, poll[ctx_at..].find('{').unwrap() + ctx_at)];
    let fields: Vec<&str> = ctx_body
        .lines()
        .filter_map(|l| l.trim().strip_prefix("pub "))
        .filter(|l| !l.starts_with("struct "))
        .filter_map(|l| l.split(':').next())
        .collect();
    assert_eq!(fields, ["agents_window_shown", "document_windows", "claude_found", "in_flight"], "PollContext keeps its 4 fields (tests build it literally)");
}

#[test]
fn ac102_5_claude_agents_json_runs_from_one_place_only() {
    let mut calls: Vec<String> = Vec::new();
    for (rel, code) in sources_under("") {
        if rel == "agents/claude_cli.rs" {
            continue;
        }
        let n = code.matches("run_agents_json_with_path(").count() + code.matches("run_agents_json(").count();
        for _ in 0..n {
            calls.push(rel.clone());
        }
        assert!(!code.contains("AGENTS_ARGS"), "{rel}: `claude agents --json`'s arguments live in claude_cli.rs only");
    }
    assert_eq!(calls, s(&["agents/state.rs"]), "the one poller of 要件94 runs `claude agents --json`; the panel never runs it on its own");
    for (rel, code) in sources_under("agent_panel").into_iter().chain(sources_under("commands").into_iter().filter(|(r, _)| r.contains("agent_panel"))) {
        assert!(!code.contains("--json"), "{rel}: the panel never asks claude itself");
        assert!(!code.contains("Command::new("), "{rel}: the panel starts no process (tmux runs through TmuxClient)");
    }
}

// ---------------------------------------------------------------------------
// AC-102-12 Codex の行(契約5)
// ---------------------------------------------------------------------------

#[test]
fn ac102_12_codex_constants() {
    assert_eq!(CODEX_APP, "codex");
    assert_eq!(CODEX_EXECUTABLE, "codex");
}

#[test]
fn ac102_12_the_process_rule_of_round_0() {
    let zsh = facts(80, "zsh", &["-zsh"]);
    let codex_parent = facts(90, "codex", &["codex"]);
    let node = facts(90, "node", &["node", "/opt/homebrew/bin/codex"]);
    let take = |f: &ProcessFacts, parent: &ProcessFacts, tty: bool| is_codex_session_process(f, Some(parent), tty);
    // 拾う
    assert!(take(&facts(90, "codex", &["codex"]), &zsh, true), "codex with a terminal, under a shell");
    assert!(take(&facts(90, "codex", &["codex", "--model", "o3"]), &zsh, true), "an option first");
    assert!(take(&facts(90, "codex", &["codex", "resume", "abc"]), &zsh, true), "resume");
    assert!(take(&facts(90, "codex", &["codex", "fork"]), &zsh, true), "fork");
    assert!(take(&facts(90, "codex", &["/opt/homebrew/bin/codex"]), &zsh, true), "argv[0] as a path");
    assert!(take(&facts(90, "2.0.0", &["/x/y/codex"]), &zsh, true), "argv[0]'s basename is codex even when p_comm is not");
    assert!(take(&facts(91, "codex", &["/vendor/codex", "resume"]), &node, true), "the native codex under the npm shim's node");
    assert!(is_codex_session_process(&facts(90, "codex", &["codex"]), None, true), "an unknown parent is not a codex");
    // 除く
    assert!(!take(&facts(90, "codex", &["codex"]), &zsh, false), "no controlling terminal");
    assert!(!take(&facts(100, "codex", &["codex"]), &codex_parent, true), "a child of a codex");
    assert!(!take(&facts(1, "codex", &["codex", "app-server", "--listen"]), &zsh, true), "app-server");
    assert!(!take(&facts(1, "codex", &["codex", "exec-server"]), &zsh, true), "exec-server");
    assert!(!take(&facts(90, "codex", &["codex", "agents"]), &zsh, true), "codex agents");
    assert!(!take(&facts(90, "codex", &["codex", "exec", "fix it"]), &zsh, true), "codex exec");
    assert!(!take(&facts(90, "codex-code-mode", &["/opt/homebrew/bin/codex-code-mode-host"]), &zsh, true), "another name");
    assert!(!take(&node, &zsh, true), "node is never taken");
    assert!(!take(&facts(90, "codexx", &["codexx"]), &zsh, true), "the name must be codex exactly");
    // 2026-12-10 直し 1(/code-review 1): 規則を「対話でないサブコマンドを除く」形に改めたので、プロンプトとオプションの値の場合を足す
    assert!(take(&facts(90, "codex", &["codex", "fix the bug"]), &zsh, true), "a prompt: `codex [OPTIONS] [PROMPT]` is a session");
    assert!(take(&facts(90, "codex", &["codex", "-m", "o3", "fix"]), &zsh, true), "an option's value, then a prompt");
    assert!(!take(&facts(90, "codex", &["codex", "-c", "k=v", "exec", "fix"]), &zsh, true), "an option and its value, then exec");
    assert!(!take(&facts(90, "codex", &["codex", "--search", "review"]), &zsh, true), "a flag without a value, then review");
}

#[test]
fn ac102_12_the_fixture_of_round_0_gives_four_codex_rows() {
    let m = machine();
    let rows = codex_rows_of(&m, &[], &HashMap::new());
    let mut pids: Vec<i32> = rows.iter().filter_map(|r| r.pid).collect();
    pids.sort();
    assert_eq!(pids, vec![100, 112, 160, 170], "interactive codex in tmux (2), in Vellis, in iTerm; no children, servers, other names, dead ones");
    assert!(rows.iter().all(|r| r.kind == "codex"), "every row is a Codex row: {:?}", rows.iter().map(|r| r.kind).collect::<Vec<_>>());
    assert!(rows.iter().all(|r| r.name == "codex"), "no title: the name is codex");
}

#[test]
fn ac102_12_codex_rows_without_7501_are_unknown_and_carry_their_place_and_cwd() {
    let m = machine();
    let rows = codex_rows_of(&m, &[], &HashMap::new());
    let unknown = RowStatus::Unknown(None);
    let tmux = by_key(&rows, "pid:100");
    assert_eq!(tmux.status, unknown, "in tmux, before the first relayed record: ? Unknown");
    assert_eq!(tmux.display.symbol, "?");
    assert_eq!(tmux.display.label, "Unknown");
    assert_eq!(tmux.origin, Origin::Tmux { tty: Some("ttys010".into()), session: None });
    assert_eq!(tmux.cwd.as_deref(), Some("~/work/vellis"), "cwd from cwd_of, written with ~");
    assert_eq!(tmux.pid, Some(100));
    let iterm = by_key(&rows, "pid:170");
    assert_eq!(iterm.status, unknown, "outside Vellis and tmux: ? Unknown");
    assert_eq!(iterm.origin, Origin::App { name: "iTerm".into(), tty: Some("ttys030".into()) });
    let vellis = by_key(&rows, "terminal:3");
    assert_eq!(vellis.status, unknown, "a Vellis tab without a codex record yet");
    assert!(matches!(&vellis.origin, Origin::Vellis { session_id: 3, label, .. } if label == "main"), "{:?}", vellis.origin);
    assert_eq!(vellis.cwd.as_deref(), Some("~/work/vellis/src"));
    assert_eq!(vellis.pid, Some(160));
}

#[test]
fn ac102_12_codex_records_of_a_vellis_tab_give_the_state_and_done_is_read_like_claude() {
    let m = machine();
    let blocked = vec![terminal(3, vec![record(CODEX_APP, RecordState::Blocked, Some(BlockedKind::Permission), 500)], false)];
    let rows = codex_rows_of(&m, &blocked, &HashMap::new());
    let row = by_key(&rows, "terminal:3");
    assert_eq!(row.kind, "codex");
    assert_eq!(row.status, RowStatus::NeedsPermission);
    assert_eq!(row.display.label, "Needs permission");
    assert_eq!(row.changed_at_ms, 500, "when the record last changed");
    assert!(
        matches!(&row.origin, Origin::Vellis { session_id: 3, tab_title, root_name, .. } if tab_title == "Terminal 3" && root_name == "work"),
        "the tab's report names it: {:?}",
        row.origin
    );

    let question = vec![terminal(3, vec![record(CODEX_APP, RecordState::Blocked, Some(BlockedKind::Question), 510)], false)];
    assert_eq!(by_key(&codex_rows_of(&m, &question, &HashMap::new()), "terminal:3").status, RowStatus::NeedsAnswer);

    let done = vec![terminal(3, vec![record(CODEX_APP, RecordState::Done, None, 600)], false)];
    assert_eq!(by_key(&codex_rows_of(&m, &done, &HashMap::new()), "terminal:3").status, RowStatus::Done, "done stays until seen");
    let seen = vec![terminal(3, vec![record(CODEX_APP, RecordState::Done, None, 600)], true)];
    assert_eq!(by_key(&codex_rows_of(&m, &seen, &HashMap::new()), "terminal:3").status, RowStatus::Idle, "seen: idle (the read of 要件94)");

    let titled = vec![terminal(3, vec![ProgramStatusRecord { title: Some("fix\u{7}-tests".into()), ..record(CODEX_APP, RecordState::Working, None, 700) }], false)];
    let named = codex_rows_of(&m, &titled, &HashMap::new());
    assert_eq!(by_key(&named, "terminal:3").name, "fix-tests", "a title names the row, control characters dropped");
    assert_eq!(by_key(&named, "terminal:3").status, RowStatus::Working(None));
}

#[test]
fn ac102_12_a_tab_with_codex_records_and_no_process_is_a_row_and_claude_records_are_not_codex_rows() {
    let empty = Machine { facts: HashMap::new(), ttys: HashMap::new(), cwds: HashMap::new(), dead: vec![] };
    let terminals = vec![
        terminal(7, vec![record(CODEX_APP, RecordState::Working, None, 900)], false),
        terminal(8, vec![record("claude-code", RecordState::Working, None, 900)], false),
        terminal(9, vec![], false),
    ];
    let rows = codex_rows_of(&empty, &terminals, &HashMap::new());
    assert_eq!(keys(&rows), s(&["terminal:7"]), "only the tab whose root record is app=codex");
    let row = &rows[0];
    assert_eq!(row.kind, "codex");
    assert_eq!(row.name, "codex");
    assert_eq!(row.status, RowStatus::Working(None));
    assert_eq!(row.cwd, None);
    assert_eq!(row.pid, None);
    assert!(matches!(row.origin, Origin::Vellis { session_id: 7, .. }));
}

#[test]
fn ac102_12_relayed_records_give_the_state_of_codex_in_tmux() {
    let m = machine();
    let mut relayed = HashMap::new();
    relayed.insert(100, parse_relayed_status("state=blocked:app=codex:kind=question", 1234).expect("a codex record"));
    relayed.insert(112, parse_relayed_status("state=working:app=codex", 1300).expect("a codex record"));
    let rows = codex_rows_of(&m, &[], &relayed);
    assert_eq!(by_key(&rows, "pid:100").status, RowStatus::NeedsAnswer);
    assert_eq!(by_key(&rows, "pid:100").changed_at_ms, 1234);
    assert_eq!(by_key(&rows, "pid:112").status, RowStatus::Working(None));
    assert_eq!(by_key(&rows, "pid:170").status, RowStatus::Unknown(None), "iTerm has no relay");
}

#[test]
fn ac102_12_parse_relayed_status_reads_codex_bodies_only() {
    let r = parse_relayed_status("state=working:app=codex", 42).expect("working");
    assert_eq!(
        r,
        ProgramStatusRecord { id: None, state: RecordState::Working, kind: None, progress: None, app: Some("codex".into()), title: None, msg: None, changed_at_ms: 42 }
    );
    assert_eq!(parse_relayed_status("state=idle:app=codex", 1).map(|r| r.state), Some(RecordState::Idle));
    assert_eq!(parse_relayed_status("state=done:app=codex", 1).map(|r| r.state), Some(RecordState::Done));
    let b = parse_relayed_status("state=blocked:app=codex:kind=permission", 1).expect("blocked");
    assert_eq!((b.state, b.kind), (RecordState::Blocked, Some(BlockedKind::Permission)));
    let q = parse_relayed_status("state=blocked:app=codex:kind=question", 1).expect("blocked");
    assert_eq!(q.kind, Some(BlockedKind::Question));
    for bad in [
        "state=clear:app=codex",
        "state=working:app=claude-code",
        "state=working",
        "state=sleeping:app=codex",
        "app=codex",
        "",
        "garbage",
        "?",
    ] {
        assert_eq!(parse_relayed_status(bad, 1), None, "{bad:?} is not a codex state");
    }
}

#[test]
fn ac102_12_claude_rows_are_unchanged_by_codex_records() {
    let terminals = vec![terminal(7, vec![record(CODEX_APP, RecordState::Working, None, 900)], false)];
    let no_sessions: Vec<vellis_lib::agents::claude_cli::ClaudeSession> = Vec::new();
    let shells: Vec<TerminalShell> = Vec::new();
    let facts_of = |_pid: i32| None;
    let alive = |_pid: i32| true;
    let tty_of = |_pid: i32| None;
    let cwd_of = |_pid: i32| None;
    let completed = |_s: &vellis_lib::agents::claude_cli::ClaudeSession| false;
    let rows = merge_rows(&MergeInput {
        sessions: &no_sessions,
        terminals: &terminals,
        shells: &shells,
        completed_unread: &completed,
        facts_of: &facts_of,
        alive: &alive,
        tty_of: &tty_of,
        cwd_of: &cwd_of,
        pids: &[],
        home: HOME,
        now_ms: NOW,
    });
    assert!(rows.is_empty(), "merge_rows makes no Claude row out of codex records (the Codex row comes from codex_rows only): {:?}", keys(&rows));
}

#[test]
fn ac102_12_the_snapshot_adds_codex_rows_before_names_roots_and_machines() {
    let state = code_of("src/agents/state.rs");
    let body = fn_body(&state, "snapshot");
    let codex = body.find("codex_rows(").expect("snapshot adds the Codex rows (the Agents window shows them too)");
    for later in ["attach_tmux_sessions(", "attach_roots(", "all_machines_of("] {
        let at = body.find(later).unwrap_or_else(|| panic!("snapshot calls {later}"));
        assert!(codex < at, "codex_rows comes before {later} (the Codex rows get tmux names and roots and go into This Mac)");
    }
}

// --- tmux の中の中継(周回0 の 2) -------------------------------------------------

#[test]
fn ac102_12_pane_ids_and_the_pane_tty_listing() {
    for ok in ["%0", "%3", "%123"] {
        assert!(is_tmux_pane_id(ok), "{ok}");
    }
    for bad in ["", "%", "%a", "%1 ", " %1", "$1", "@1", "1", "%%1", "%1;kill-server", "%-1"] {
        assert!(!is_tmux_pane_id(bad), "{bad:?}");
    }
    assert_eq!(PANE_TTYS_FORMAT, "#{pane_tty} #{session_id} #{window_id} #{pane_id}");
    let out = "/dev/ttys031 $3 @7 %12\n/dev/ttys040 $10 @22 %41\nbroken line\n/dev/ttys050 3 @1 %2\n/dev/ttys051 $1 @x %2\n/dev/ttys052 $1 @1\nttys053 $1 @1 %3\n\n";
    let panes = parse_pane_ttys(out);
    assert_eq!(
        panes,
        vec![
            TmuxPaneTty { tty: "/dev/ttys031".into(), session_id: "$3".into(), window_id: "@7".into(), pane_id: "%12".into() },
            TmuxPaneTty { tty: "/dev/ttys040".into(), session_id: "$10".into(), window_id: "@22".into(), pane_id: "%41".into() },
        ],
        "only well-formed lines (a /dev/ tty and the three id shapes)"
    );
    assert_eq!(pane_for_tty(&panes, "ttys031").map(|p| p.pane_id.as_str()), Some("%12"), "ps writes the tty without /dev/");
    assert_eq!(pane_for_tty(&panes, "/dev/ttys040").map(|p| p.pane_id.as_str()), Some("%41"));
    assert_eq!(pane_for_tty(&panes, "ttys03"), None);
    assert_eq!(pane_for_tty(&panes, ""), None);
    assert_eq!(pane_for_tty(&panes, "??"), None);
}

#[test]
fn ac102_12_pipe_pane_arguments_check_first_and_never_toggle() {
    assert_eq!(pane_pipe_args("%3"), s(&["display-message", "-p", "-t", "%3", "#{pane_pipe}"]));
    let cmd = "'/Applications/Vellis.app/Contents/MacOS/vellis' --agents-tmux-relay '/tmp/x'";
    assert_eq!(pipe_pane_args("%3", cmd), s(&["pipe-pane", "-O", "-t", "%3", cmd]));
    assert!(!pipe_pane_args("%3", cmd).iter().any(|a| a == "-o"), "-o would close a pipe that is there (周回0 の 2)");
    assert!(should_attach_relay("0\n"));
    assert!(should_attach_relay(" 0 "));
    for no in ["1\n", "1", "", "\n", "garbage", "01"] {
        assert!(!should_attach_relay(no), "{no:?}: a pipe is (or may be) there: never replace it (契約11 の 6)");
    }
    // ソースにも `-o` と `set-option` が無い・pipe-pane の綴りは 1 か所
    let mut pipe_pane = 0;
    for (rel, code) in sources_under("") {
        let lits = string_literals(&code);
        pipe_pane += lits.iter().filter(|l| l.as_str() == "pipe-pane").count();
        if rel == "tmux/mod.rs" || rel.starts_with("agent_panel/") {
            assert!(!lits.iter().any(|l| l == "-o"), "{rel}: no `-o`");
            assert!(!lits.iter().any(|l| l.contains("set-option")), "{rel}: the user's tmux configuration is not touched");
        }
    }
    assert_eq!(pipe_pane, 1, "\"pipe-pane\" is written once (pipe_pane_args); nothing stops or toggles a pipe");
}

#[test]
fn ac102_12_relay_scanner_keeps_the_last_status_body_only() {
    let mut sc = RelayScanner::default();
    assert_eq!(sc.push(b"plain output\r\n"), None, "pane text is not a status");
    assert_eq!(sc.push(b"\x1b]7501;state=working:app=codex\x07"), Some("state=working:app=codex".to_string()), "BEL ends it");
    assert_eq!(
        sc.push(b"x\x1b]7501;state=idle:app=codex\x1b\\y\x1b]7501;state=blocked:app=codex:kind=permission\x1b\\z"),
        Some("state=blocked:app=codex:kind=permission".to_string()),
        "ST ends it; the last of the chunk wins"
    );
    assert_eq!(sc.push(b"\x1b]7501;?\x07"), None, "a query is not a status");
    assert_eq!(sc.push(b"\x1b]7502;state=working:app=codex\x07"), None, "another OSC");
    assert_eq!(sc.push(b"\x1b]0;title\x07"), None);
    // 塊の境目をまたぐ
    assert_eq!(sc.push(b"abc\x1b]75"), None);
    assert_eq!(sc.push(b"01;state=do"), None);
    assert_eq!(sc.push(b"ne:app=codex\x1b"), None);
    assert_eq!(sc.push(b"\\"), Some("state=done:app=codex".to_string()));
    // 長すぎる本文は捨て、次を読む
    let mut long = b"\x1b]7501;state=working:app=codex:msg=".to_vec();
    long.extend(std::iter::repeat(b'a').take(RELAY_MAX_BODY_BYTES * 4));
    long.extend_from_slice(b"\x07");
    assert_eq!(sc.push(&long), None, "a body past {RELAY_MAX_BODY_BYTES} bytes is dropped");
    assert_eq!(sc.push(b"\x1b]7501;state=idle:app=codex\x07"), Some("state=idle:app=codex".to_string()), "and the next one is read");
    assert_eq!(RELAY_MAX_BODY_BYTES, 1024);
}

/// 何度かに分けて返す読み手(パイプの塊を写す)。
struct Chunks(Vec<Vec<u8>>);

impl Read for Chunks {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        if self.0.is_empty() {
            return Ok(0);
        }
        let mut chunk = self.0.remove(0);
        let n = chunk.len().min(buf.len());
        buf[..n].copy_from_slice(&chunk[..n]);
        if n < chunk.len() {
            chunk.drain(..n);
            self.0.insert(0, chunk);
        }
        Ok(n)
    }
}

#[test]
fn ac102_12_run_tmux_relay_writes_only_the_last_body_and_ends_at_eof() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-3");
    let input = Chunks(vec![
        b"$ codex\r\nsecret pane text\r\n".to_vec(),
        b"\x1b]7501;state=working:app=codex\x07more text".to_vec(),
        b"\x1b]7501;state=blocked:app=co".to_vec(),
        b"dex:kind=permission\x1b\\ and the user's code: TOKEN=abc\r\n".to_vec(),
    ]);
    run_tmux_relay(input, &file).expect("the relay ends at the end of its input");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "state=blocked:app=codex:kind=permission", "the last body only, no newline, no pane text");

    let none = dir.path().join("tmux-pane-4");
    run_tmux_relay(Chunks(vec![b"no status here\r\n".to_vec()]), &none).unwrap();
    assert!(!none.exists(), "no body, no file");
}

#[test]
fn ac102_12_relay_command_and_file_names() {
    assert_eq!(RELAY_FLAG, "--agents-tmux-relay");
    assert_eq!(
        relay_command(Path::new("/Applications/Vellis.app/Contents/MacOS/vellis"), Path::new("/Users/someone/Library/Application Support/vellis/agents/tmux-pane-3")),
        "'/Applications/Vellis.app/Contents/MacOS/vellis' --agents-tmux-relay '/Users/someone/Library/Application Support/vellis/agents/tmux-pane-3'"
    );
    assert_eq!(
        relay_command(Path::new("/tmp/it's/vellis"), Path::new("/tmp/a'b")),
        "'/tmp/it'\\''s/vellis' --agents-tmux-relay '/tmp/a'\\''b'",
        "a single quote is closed, escaped and reopened"
    );
    let dir = Path::new("/var/agents");
    assert_eq!(relay_file_for(dir, "%12"), Some(PathBuf::from("/var/agents/tmux-pane-12")));
    for bad in ["12", "$1", "%", "%1/../x", "%a"] {
        assert_eq!(relay_file_for(dir, bad), None, "{bad:?}");
    }
}

#[test]
fn ac102_12_cli_parses_the_relay_flag_and_main_branches_before_the_ipc_probe() {
    let cli = Cli::parse_from(["vellis", "--agents-tmux-relay", "/tmp/tmux-pane-3"]);
    assert_eq!(cli.agents_tmux_relay, Some(PathBuf::from("/tmp/tmux-pane-3")));
    assert!(cli.path.is_none(), "the file is not the path to open");
    let plain = Cli::parse_from(["vellis", "README.md"]);
    assert_eq!(plain.agents_tmux_relay, None);
    main_branches_to_the_relay_first();
}

/// main.rs が IPC の probe より前で中継に分かれ、`run_tmux_relay` を呼ぶ(バイナリを走らせる前の守りにも使う=GUI を起こさない)。
fn main_branches_to_the_relay_first() {
    let main = code_of("src/main.rs");
    let branch = main.find("agents_tmux_relay").expect("main.rs handles cli.agents_tmux_relay");
    let probe = main.find("IpcClient::probe(").expect("main.rs probes the running instance");
    assert!(branch < probe, "the relay branch comes before the IPC probe (never starts or wakes the app)");
    assert!(main.contains("run_tmux_relay("), "main.rs hands the standard input to run_tmux_relay");
}

#[test]
fn ac102_12_the_poller_attaches_the_relay_through_the_checked_client() {
    let code: String = sources_under("agents")
        .into_iter()
        .chain(sources_under("agent_panel"))
        .map(|(_, c)| c)
        .collect::<Vec<_>>()
        .join("\n");
    assert!(code.contains("pipe_relay_if_free("), "the relay is attached only through pipe_relay_if_free (pane_pipe checked first)");
    assert!(code.contains("relay_command("), "the relay's command line is relay_command's");
    assert!(code.contains("parse_relayed_status("), "what the relay wrote becomes the row's state through parse_relayed_status");
}

// ---------------------------------------------------------------------------
// AC-102-12 実際の tmux(試験用の -L のサーバー)
// ---------------------------------------------------------------------------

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
        let socket = format!("req102-{}-{}", std::process::id(), name);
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
        assert!(self.socket.starts_with("req102-") && self.socket != "default");
        let uid = unsafe { libc_getuid() };
        let base = std::env::var_os("TMUX_TMPDIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
        let _ = std::fs::remove_file(base.join(format!("tmux-{uid}")).join(&self.socket));
        if let Ok(private) = Path::new("/private/tmp").join(format!("tmux-{uid}")).join(&self.socket).canonicalize() {
            let _ = std::fs::remove_file(private);
        }
    }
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

fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

#[test]
fn ac102_12_tty_of_an_agent_finds_its_pane_on_a_real_server() {
    let server = TestServer::new("tty");
    let dir = tempfile::tempdir().unwrap();
    let id = server.client.new_session("agents", dir.path()).expect("new-session");
    let pane = server.pane_of(&id);
    let window = server.raw(&["display-message", "-p", "-t", &pane, "#{window_id}"]);
    let tty = server.raw(&["display-message", "-p", "-t", &pane, "#{pane_tty}"]);
    assert!(tty.starts_with("/dev/"), "tmux answers /dev/ttysNNN: {tty}");
    let panes = server.client.list_pane_ttys().expect("list-panes");
    let ps_tty = tty.trim_start_matches("/dev/");
    let found = pane_for_tty(&panes, ps_tty).expect("the pane of the agent's tty (ps writes it without /dev/)");
    assert_eq!(found, &TmuxPaneTty { tty: tty.clone(), session_id: id.clone(), window_id: window, pane_id: pane });
    // サーバーの無いソケット → 空(誤りにしない)
    let nobody = TmuxClient::new(tmux_path(), Some(format!("req102-{}-nobody", std::process::id())));
    assert_eq!(nobody.list_pane_ttys(), Ok(Vec::new()));
}

#[test]
fn ac102_12_the_relay_is_attached_only_to_a_pane_without_a_pipe() {
    let server = TestServer::new("pipe");
    let dir = tempfile::tempdir().unwrap();
    let user_file = dir.path().join("user-pipe.log");
    let relay_file = dir.path().join("relay.log");
    let relay = format!("cat >> {}", sh_quote(&relay_file.to_string_lossy()));

    // 利用者の pipe が掛かっているペイン: 掛けない(置き換えない)
    let taken = server.client.new_session("taken", dir.path()).expect("new-session");
    let taken_pane = server.pane_of(&taken);
    server.raw(&["pipe-pane", "-O", "-t", &taken_pane, &format!("cat >> {}", sh_quote(&user_file.to_string_lossy()))]);
    assert_eq!(server.raw(&["display-message", "-p", "-t", &taken_pane, "#{pane_pipe}"]), "1", "test setup: the user's pipe");
    assert_eq!(server.client.pipe_relay_if_free(&taken_pane, &relay), Ok(false), "a pane with a pipe is left alone (契約11 の 6)");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &taken_pane, "#{pane_pipe}"]), "1", "the user's pipe is still there");
    server.client.send_line(&taken, "echo marker-user").expect("send-keys");
    assert!(wait_until(WAIT, || read_or_empty(&user_file).contains("marker-user")), "the user's pipe still gets the pane's output");
    std::thread::sleep(Duration::from_millis(300));
    assert!(!read_or_empty(&relay_file).contains("marker-user"), "the relay was not attached there");

    // pipe の無いペイン: 掛ける
    let free = server.client.new_session("free", dir.path()).expect("new-session");
    let free_pane = server.pane_of(&free);
    assert_eq!(server.raw(&["display-message", "-p", "-t", &free_pane, "#{pane_pipe}"]), "0");
    assert_eq!(server.client.pipe_relay_if_free(&free_pane, &relay), Ok(true));
    assert_eq!(server.raw(&["display-message", "-p", "-t", &free_pane, "#{pane_pipe}"]), "1", "the relay is attached");
    server.client.send_line(&free, "echo marker-free").expect("send-keys");
    assert!(wait_until(WAIT, || read_or_empty(&relay_file).contains("marker-free")), "the relay gets the pane's output (-O)");
    // 2 回目は掛け直さない(pane_pipe が 1)
    assert_eq!(server.client.pipe_relay_if_free(&free_pane, &relay), Ok(false), "attached once: not toggled off by a second call");
    assert_eq!(server.raw(&["display-message", "-p", "-t", &free_pane, "#{pane_pipe}"]), "1");

    // 形の悪い ID は tmux に渡さない
    for bad in ["", "$0", "@0", "%x", "%0; kill-server", "free"] {
        assert!(server.client.pipe_relay_if_free(bad, &relay).is_err(), "{bad:?} is refused");
    }
    assert!(server.client.has_session(&free).unwrap(), "the server is still up");
}

#[test]
fn ac102_12_the_built_binary_relays_the_last_codex_body_from_a_pane() {
    main_branches_to_the_relay_first();
    let server = TestServer::new("relay");
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-x");
    let id = server.client.new_session("codex", dir.path()).expect("new-session");
    let pane = server.pane_of(&id);
    let command = relay_command(Path::new(env!("CARGO_BIN_EXE_vellis")), &file);
    assert_eq!(server.client.pipe_relay_if_free(&pane, &command), Ok(true));
    // Codex が出す形(周回0 の 1)を printf で出す。打った行のこだま(`\033` の文字)は本文にならない
    server.client.send_line(&id, r"printf 'thinking\033]7501;state=working:app=codex\007done\n'").expect("send-keys");
    assert!(
        wait_until(WAIT, || read_or_empty(&file) == "state=working:app=codex"),
        "the relay wrote the body only: {:?}",
        read_or_empty(&file)
    );
    server.client.send_line(&id, r"printf '\033]7501;state=blocked:app=codex:kind=permission\033\\'").expect("send-keys");
    assert!(
        wait_until(WAIT, || read_or_empty(&file) == "state=blocked:app=codex:kind=permission"),
        "rewritten with the last body (ST): {:?}",
        read_or_empty(&file)
    );
    server.client.send_line(&id, "echo plain-text-after").expect("send-keys");
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(read_or_empty(&file), "state=blocked:app=codex:kind=permission", "pane text never reaches the file");
    assert_eq!(
        parse_relayed_status(&read_or_empty(&file), 1).map(|r| (r.state, r.kind)),
        Some((RecordState::Blocked, Some(BlockedKind::Permission))),
        "what the relay writes is what the poller reads"
    );
}

#[test]
fn ac102_12_the_built_binary_relay_ends_with_its_input() {
    main_branches_to_the_relay_first();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("tmux-pane-9");
    let started = Instant::now();
    let mut child = Command::new(env!("CARGO_BIN_EXE_vellis"))
        .arg(RELAY_FLAG)
        .arg(&file)
        .env("XDG_RUNTIME_DIR", dir.path())
        .env("HOME", dir.path())
        .current_dir(dir.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn the built vellis binary");
    {
        let mut pipe = child.stdin.take().expect("stdin");
        pipe.write_all(b"text\x1b]7501;state=working:app=codex\x07more\x1b]7501;state=done:app=codex\x1b\\tail").unwrap();
    }
    loop {
        match child.try_wait().expect("poll vellis") {
            Some(status) => {
                assert_eq!(status.code(), Some(0), "the relay exits 0 at the end of its input");
                break;
            }
            None => {
                if started.elapsed() > WAIT {
                    let _ = child.kill();
                    panic!("vellis --agents-tmux-relay did not end with its input");
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
    // 2026-12-10 直し 2(code-review 2 の 0): 中継は入力の終わりでファイルを state=clear で書き直すので、最後の値を "state=done:app=codex" から改めた。
    assert_eq!(read_or_empty(&file), "state=clear", "at the end of its input the relay rewrites the file with state=clear (acceptance_req102d.rs)");
}

// ---------------------------------------------------------------------------
// AC-102-13 見つからないとき(Rust の側= codex の探し方)
// ---------------------------------------------------------------------------

#[test]
fn ac102_13_codex_is_looked_up_on_the_path_like_claude() {
    let a = tempfile::tempdir().unwrap();
    let b = tempfile::tempdir().unwrap();
    let c = tempfile::tempdir().unwrap();
    // a: 実行できない codex・b: codex という名前のフォルダ・c: 実行できる codex
    std::fs::write(a.path().join("codex"), "#!/bin/sh\n").unwrap();
    std::fs::create_dir(b.path().join("codex")).unwrap();
    let exe = c.path().join("codex");
    std::fs::write(&exe, "#!/bin/sh\nexit 0\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = format!("{}:{}:{}", a.path().display(), b.path().display(), c.path().display());
    assert_eq!(find_codex(&path), Some(exe.clone()), "the first executable codex on the PATH");
    assert_eq!(find_codex(&format!("{}:{}", a.path().display(), b.path().display())), None, "not executable / a folder → not found");
    assert_eq!(find_codex(""), None);
}

// ---------------------------------------------------------------------------
// AC-102-15 不変(契約12)
// ---------------------------------------------------------------------------

#[test]
fn ac102_15_npm_dependencies_are_unchanged() {
    let pkg: serde_json::Value = serde_json::from_str(&read_repo_or_empty("package.json")).expect("package.json");
    let keys = |field: &str| -> BTreeSet<String> { pkg[field].as_object().expect(field).keys().cloned().collect() };
    assert_eq!(
        keys("dependencies"),
        set(&[
            "@codemirror/commands", "@codemirror/language", "@codemirror/language-data", "@codemirror/state", "@codemirror/view",
            "@lezer/highlight", "@shikijs/rehype", "@tauri-apps/api", "@tauri-apps/plugin-dialog", "@tauri-apps/plugin-opener",
            "@xterm/addon-fit", "@xterm/addon-search", "@xterm/addon-unicode11", "@xterm/addon-webgl", "@xterm/xterm",
            "mdast-util-to-markdown", "mdast-util-to-string", "mermaid", "prosemirror-commands", "prosemirror-dropcursor",
            "prosemirror-gapcursor", "prosemirror-history", "prosemirror-inputrules", "prosemirror-keymap", "prosemirror-model",
            "prosemirror-schema-list", "prosemirror-state", "prosemirror-tables", "prosemirror-transform", "prosemirror-view",
            "rehype-parse", "rehype-raw", "rehype-sanitize", "rehype-stringify", "remark-gfm", "remark-parse", "remark-rehype",
            "three", "unified", "unist-util-visit",
        ])
    );
    assert_eq!(
        keys("devDependencies"),
        set(&[
            "@sveltejs/adapter-static", "@sveltejs/kit", "@sveltejs/vite-plugin-svelte", "@tauri-apps/cli", "@testing-library/svelte",
            "@testing-library/user-event", "@types/hast", "@types/mdast", "@types/node", "@types/three", "@wdio/cli", "@wdio/globals",
            "@wdio/local-runner", "@wdio/mocha-framework", "@wdio/spec-reporter", "expect-webdriverio", "happy-dom", "jsdom", "shiki",
            "svelte", "svelte-check", "tsx", "typescript", "vite", "vitest", "webdriverio",
        ])
    );
}

#[test]
fn ac102_15_cargo_dependencies_and_lock_are_unchanged() {
    assert_eq!(
        cargo_section_keys("[dependencies]"),
        set(&[
            "async-trait", "bytes", "chrono", "clap", "dirs", "hidapi", "http", "libc", "mime_guess", "notify", "percent-encoding",
            "portable-pty", "regex", "reqwest", "russh", "russh-sftp", "security-framework", "serde", "serde_json", "sha2", "similar",
            "strsim", "tauri", "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-webdriver", "tauri-plugin-window-state",
            "thiserror", "tokio", "toml", "tracing", "tracing-subscriber", "ulid",
        ])
    );
    assert_eq!(cargo_section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    let lock = read_source_or_empty("Cargo.lock");
    let names: BTreeSet<&str> = lock.lines().filter_map(|l| l.strip_prefix("name = ")).map(|n| n.trim_matches('"')).collect();
    assert_eq!(names.len(), 615, "Cargo.lock has the same packages as before 要件102");
}

#[test]
fn ac102_15_capabilities_csp_and_entitlements_are_unchanged() {
    let json: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/default.json")).expect("capabilities/default.json");
    assert_eq!(json["windows"], serde_json::json!(["main", "vellis-*"]));
    let perms: Vec<String> = json["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .map(|p| p.as_str().map(String::from).unwrap_or_else(|| p["identifier"].as_str().expect("identifier").to_string()))
        .collect();
    assert_eq!(
        perms,
        [
            "core:default",
            "opener:allow-open-url",
            "opener:allow-reveal-item-in-dir",
            "opener:allow-open-path",
            "dialog:default",
            "window-state:default",
            "core:window:allow-destroy",
            "core:window:allow-start-dragging",
        ]
    );
    let agents: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/agents.json")).expect("capabilities/agents.json");
    assert_eq!(agents["windows"], serde_json::json!(["agents"]));
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約2: Agents の窓の End Session… の確かめのシート
    // = `@tauri-apps/plugin-dialog` の `message`): `dialog:allow-message` を 1 つ足す(前は core:default だけ)。ほかは足さない。
    assert_eq!(agents["permissions"], serde_json::json!(["core:default", "dialog:allow-message"]));
    let caps: BTreeSet<String> = std::fs::read_dir(manifest_dir().join("capabilities"))
        .expect("capabilities/")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(caps, set(&["agents.json", "default.json"]), "no new capability file");
    let conf: serde_json::Value = serde_json::from_str(&read_source_or_empty("tauri.conf.json")).expect("tauri.conf.json");
    assert_eq!(
        conf["app"]["security"]["csp"].as_str().expect("csp"),
        "default-src 'self' tauri: customprotocol: asset:; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: vellis-asset: asset: http://asset.localhost tauri: customprotocol:; font-src 'self' data:; media-src 'self' vellis-asset: asset: http://asset.localhost; frame-src 'self' vellis-asset:; connect-src 'self' ipc: http://ipc.localhost vellis-asset: asset: http://asset.localhost tauri: customprotocol:; object-src 'none'; base-uri 'self' vellis-asset:; frame-ancestors 'none'"
    );
    let plist = read_source_or_empty("Entitlements.plist");
    let keys: Vec<&str> = plist.split("<key>").skip(1).filter_map(|s| s.split("</key>").next()).collect();
    assert_eq!(keys, ["com.apple.security.cs.disable-library-validation"]);
}

#[test]
fn ac102_15_the_tmux_panel_of_req95_keeps_its_launch_menu_and_its_row() {
    let ts = read_repo_or_empty("src/lib/tmux-panel.ts");
    assert!(
        squash(&ts).contains(&squash("TMUX_LAUNCH_LABELS: Record<TmuxLaunch, string> = { shell: 'Shell', claude: 'Claude Code', codex: 'Codex' }")),
        "the ▾ of the tmux panel keeps Shell / Claude Code / Codex (判断 (n))"
    );
    let panel = read_repo_or_empty("src/components/TmuxPanel.svelte");
    assert!(panel.contains("TMUX_LAUNCH_LABELS"), "TmuxPanel.svelte still offers the launch menu");
    assert!(
        squash(&panel).contains(&squash("invoke<{ id: string; name: string }>('tmux_new_session', { name: nameValue, launch })")),
        "TmuxPanel.svelte still creates sessions with tmux_new_session(name, launch)"
    );
    let registry = read_repo_or_empty("src/lib/layout/panel-registry.ts");
    assert!(squash(&registry).contains(&squash("{ id: 'tmux', title: 'TMUX', defaultSide: 'right', defaultVisible: true }")), "the tmux row is unchanged");
    let tmux_cmds = code_of("src/commands/tmux.rs");
    assert!(!tmux_cmds.contains("agent_panel") && !tmux_cmds.contains("AgentsState"), "the tmux panel's commands know nothing of the Agents panel");
    // 要件113 で改めた期待(2026-12-14・仕様の変更に合わせる。根拠= req-113.md 契約3・判断の記録: Rename Session…〔tmux_rename_session〕は
    // 改名のあとに `claude agents --json` の一覧を読み、Claude Code の名前を追従させる)。
    //   前: commands/tmux.rs に `agent_panel` と `AgentsState` の文字が無いことだけを見ていた(agents:: のほかの名前は見ていなかった)。
    //   後: `agent_panel`・`AgentsState` の禁止はそのまま。そのうえで commands/tmux.rs が使う `crate::agents::…` の名前を、次の集合に
    //       名指しで固定する=今まで使っていたリモートの道具(要件98・108: remote::RemoteFailure・remote::shared_exec_pool・
    //       remote::run_fixed_command・table::RemotePhase)と、要件113 で足した 2 つ(Agents の側の一覧を読む口
    //       `listed_claude_sessions` と、プロセスの親を読む `process::ppid_of`)。Agents の側の状態に触れるのは
    //       `listed_claude_sessions(` を tmux_rename_session の中で呼ぶ 1 か所だけ(`agents::state`・まとめた use・`agents` の別名は不可)。
    // 要件113 の仕上げ 1 回目の判断 17 で改めた期待(2026-12-15・仕様の変更に合わせる。根拠= req-113.md「ステージ1 の周回の記録」17:
    // 追従は前に読んだ一覧でなく、その場で `claude agents --json` を読み直してから判定する)。
    //   前: Agents の側の一覧を読む口= `listed_claude_sessions`(前に読んだ一覧。無ければ最初の読みを待つ)
    //   後: その口を `read_claude_sessions_now`(その場で読み直す)に替える。集合のほかの名前・1 か所だけ・tmux_rename_session の中、は同じ。
    let mut agents_paths = BTreeSet::new();
    for (at, _) in tmux_cmds.match_indices("agents::") {
        let before = tmux_cmds[..at].chars().next_back();
        if before.is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let rest = &tmux_cmds[at + "agents::".len()..];
        let end = rest.find(|c: char| !(c.is_alphanumeric() || c == '_' || c == ':')).unwrap_or(rest.len());
        let path = rest[..end].trim_end_matches(':');
        agents_paths.insert(if path.is_empty() { rest.chars().next().map(String::from).unwrap_or_default() } else { path.to_string() });
    }
    assert_eq!(
        agents_paths,
        // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 契約1・2): tmux_rename_session を Agents の窓にも開くため、
        // `rename_session_allowed` が Agents の窓のラベルの見方 `is_agents_window` を使う。前=下の 6 つ・後= `is_agents_window` を足した 7 つ。
        // 要件116 判断の記録 13 で改めた(2026-12-16・仕様の変更に合わせる): 改名のあと Agents のポーリングを起こす `wake_agents_poller` を足した。前=7 つ・後=8 つ。
        set(&[
            "is_agents_window",
            "process::ppid_of",
            "read_claude_sessions_now",
            "remote::RemoteFailure",
            "remote::run_fixed_command",
            "remote::shared_exec_pool",
            "table::RemotePhase",
            "wake_agents_poller",
        ]),
        "the tmux panel's commands touch the agents module only through these names (要件113 契約3・判断 17: read_claude_sessions_now is the one way in)"
    );
    assert!(
        tmux_cmds.match_indices("crate::agents").all(|(at, _)| tmux_cmds[at + "crate::agents".len()..].starts_with("::")),
        "no `use crate::agents;` / alias that would hide other names"
    );
    assert_eq!(tmux_cmds.matches("read_claude_sessions_now(").count(), 1, "the agents list is read in one place");
    assert!(
        fn_body(&tmux_cmds, "tmux_rename_session").contains("read_claude_sessions_now("),
        "that one place is Rename Session… (要件113 契約3)"
    );
    assert!(!tmux_cmds.contains("pipe_relay_if_free"), "the tmux panel never attaches the relay");
}

#[test]
fn ac102_15_the_plain_terminal_of_req76_is_untouched() {
    let terminal_cmds = code_of("src/commands/terminal.rs");
    let lower = terminal_cmds.to_lowercase();
    for word in ["tmux", "codex", "agent_panel", "claude"] {
        assert!(!lower.contains(word), "commands/terminal.rs (New Terminal Tab) knows nothing about {word} (契約12 の 2)");
    }
    assert!(squash(&terminal_cmds).contains(&squash("args: vec![\"-l\".to_string()]")), "terminal_spawn still starts the login shell with -l only");
    let session = code_of("src/terminal/session.rs");
    let spec_start = session.find("pub struct SpawnSpec").expect("SpawnSpec");
    let open = session[spec_start..].find('{').unwrap() + spec_start;
    let spec = &session[spec_start..=matching_close(&session, open)];
    let fields: Vec<&str> = spec
        .lines()
        .skip(1)
        .filter_map(|l| l.trim().strip_prefix("pub "))
        .filter(|l| !l.starts_with("struct ") && !l.starts_with("fn "))
        .filter_map(|l| l.split(':').next())
        .collect();
    assert_eq!(fields, ["program", "args", "cwd", "env", "cols", "rows"], "SpawnSpec keeps its six fields (要件76 のテストが構造体リテラルで作る)");
    let tab_content = read_repo_or_empty("src/lib/layout/tab-content.ts");
    assert!(squash(&tab_content).contains(&squash("closeConfirm: () => 'terminal'")), "the terminal kind still asks when busy");
}
