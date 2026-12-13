//! 要件98 ステージ2(SSH のマシンの登録とリモートの tmux)の受け入れテスト — Rust 側
//! (docs/requirements/req-98.md 契約10〜17 / AC-98-7・AC-98-8・AC-98-9。AC-98-10 の実機のゲートは別の周)。
//!
//! - AC-98-7(契約10・11): マシンの一覧は要件94 と同じ `agents.remoteHosts`(新しいキー・新しい command を作らない)。
//!   File ▸ SSH Machines…(New tmux Session の直後・ショートカットなし)が前面の窓に `menu_ssh_machines` を送る
//! - AC-98-8(契約12・13・17): リモートの 1 回の出力を読む純関数 `parse_remote_tmux_output`(上限・壊れた出力・印の欠け・
//!   tmux の名前の規則に合わない名前/ID → 読めない。tmux が無い・サーバーが動いていないを見分ける)、組を作る純関数
//!   `build_remote_dashboard_groups`、失敗の 1 行(要件94 の文言)。決まった 1 本のコマンド `REMOTE_TMUX_COMMAND` を
//!   `/bin/sh -c` で偽の tmux に対して動かし、その出力が読めること
//! - AC-98-9(契約14・17): 起動の引数を作る純関数 `remote_attach_args`(偽の ssh と偽の tmux で実際にシェルに通し、
//!   クォートを確かめる)・登録されたホストだけを通す `remote_tmux_host_check`・`TmuxState` のリモートの控え・command の配線(走査)
//!
//! **実装の前に赤になる理由**: `vellis_lib::tmux::remote` が無い・`menu::SSH_MACHINES_ITEM_ID`・`MENU_SSH_MACHINES_EVENT` が無い・
//! `TmuxState::register_remote` などが無い・`TmuxListing` に `home`・`remote_failure` が無い(このファイルがコンパイルで止まる)。
//! コンパイルが通った後も、menu.rs に SSH Machines… が無い・`tmux_list`/`tmux_open`/`tmux_reveal` に `host` が無い。
//!
//! 緑で始まる試験(意図して残す見張り): `ac98_7_the_machine_list_is_the_agents_remote_hosts_key`・
//! `ac98_7_document_windows_may_call_the_machine_list_commands`・`ac98_7_no_new_command_is_registered`
//! (契約10「新しいキー・新しい command を作らない」をこの先も守らせるため)。
//!
//! ## implementer への契約(test-writer 決定 2026-12-10)
//! ```rust
//! // src-tauri/src/tmux/remote.rs(`pub mod remote;` を tmux/mod.rs に。純関数は provider-ssh の有無にかかわらずコンパイルする)
//! pub const REMOTE_TMUX_COMMAND: &str;                       // 決まった 1 本(format! で作らない・ホスト名も設定も入れない)
//! pub const REMOTE_TMUX_MARK_BEGIN: &str = "__VELLIS_TMUX_LIST_BEGIN__";
//! pub const REMOTE_TMUX_MARK_PATH: &str = "__VELLIS_TMUX_PATH__";         // `<印> <見つけた tmux の絶対パス>`(無ければ空)
//! pub const REMOTE_TMUX_MARK_HOME: &str = "__VELLIS_TMUX_HOME__";         // `<印> <$HOME>`(無ければ空)
//! pub const REMOTE_TMUX_MARK_SESSIONS_BEGIN: &str = "__VELLIS_TMUX_SESSIONS_BEGIN__";
//! pub const REMOTE_TMUX_MARK_SESSIONS_END: &str = "__VELLIS_TMUX_SESSIONS_END__";
//! pub const REMOTE_TMUX_MARK_PANES_BEGIN: &str = "__VELLIS_TMUX_PANES_BEGIN__";
//! pub const REMOTE_TMUX_MARK_PANES_END: &str = "__VELLIS_TMUX_PANES_END__";
//! pub const REMOTE_TMUX_MARK_END: &str = "__VELLIS_TMUX_LIST_END__";
//! pub const REMOTE_TMUX_OUTPUT_MAX_BYTES: usize;  // 64 KiB 以上・要件94 の REMOTE_OUTPUT_MAX_BYTES(1 MiB)以下
//! pub const REMOTE_TMUX_MAX_SESSIONS: usize;      // 64 以上
//! pub const REMOTE_TMUX_MAX_PANES: usize;         // REMOTE_TMUX_MAX_SESSIONS 以上
//! pub const REMOTE_TMUX_NOT_INSTALLED_MESSAGE: &str = "tmux is not installed on this machine.";  // TS の同名の定数と同じ綴り
//!
//! #[derive(Debug, Clone, PartialEq, Eq)]
//! pub struct RemoteTmuxRead {
//!     pub tmux_path: Option<String>,   // None = そのマシンに tmux が無い
//!     pub home: Option<String>,        // リモートの $HOME(None = 空)
//!     pub sessions: Vec<TmuxSessionInfo>,
//!     pub panes: Vec<TmuxPaneInfo>,
//! }
//! pub fn is_tmux_session_name(name: &str) -> bool;
//! pub fn parse_remote_tmux_output(stdout: &str) -> Result<RemoteTmuxRead, RemoteFailure>;   // RemoteFailure は要件94 のもの
//! pub fn remote_tmux_failure_message(host: &str, failure: &RemoteFailure) -> String;
//! pub fn remote_tmux_phase_of(host: &str, failure: &RemoteFailure) -> RemotePhase;          // RemotePhase は要件94 の agents::table のもの
//! pub fn remote_known_roots(host: &str, uris: &[String]) -> Vec<(String, String)>;
//! pub fn build_remote_dashboard_groups(
//!     host: &str, read: &RemoteTmuxRead, known: &[(String, String)], now: i64, vellis_clients: &HashMap<String, u32>,
//! ) -> Vec<TmuxRootGroup>;                                    // vellis_clients のキーはリモートのセッションの名前
//! pub fn remote_attach_args(host: &str, tmux_path: &str, session_id: &str, detach_others: bool) -> Result<Vec<String>, String>;
//! pub fn remote_tmux_host_check(host: &str, registered: &[String]) -> Result<(), String>;
//!
//! // src-tauri/src/tmux/mod.rs の TmuxState(ローカルの控えと別に持つ。ローカルの session_of・locate・clients_by_session には出さない)
//! pub fn register_remote(&self, owner: &str, terminal_id: u32, host: &str, session_id: &str, session_name: &str);  // 周回3: ID も控える
//! pub fn refresh_remote_names(&self, host: &str, sessions: &[TmuxSessionInfo]) -> Vec<(String, String)>;           // 周回3(下の ac98_14)
//! pub fn locate_remote(&self, host: &str, session_name: &str) -> Option<(String, u32)>;   // 小さい (窓, ID) を 1 つ
//! pub fn remote_clients_by_name(&self, host: &str) -> HashMap<String, u32>;
//! // forget_terminal・forget_owner・retain_terminals はリモートの控えも消す
//!
//! // src-tauri/src/menu.rs
//! pub const SSH_MACHINES_ITEM_ID: &str = "ssh-machines";
//! pub const MENU_SSH_MACHINES_EVENT: &str = "menu_ssh_machines";   // src/lib/dashboard-tmux.ts の MENU_SSH_MACHINES_EVENT と同じ綴り
//! let ssh_machines_item = MenuItem::with_id(app, SSH_MACHINES_ITEM_ID, "SSH Machines…", true, None::<&str>)?;  // File の new_tmux_session_item の直後
//! // lib.rs の on_menu_event: id if id == menu::SSH_MACHINES_ITEM_ID => { menu::handle_menu_open_click(app_handle, menu::MENU_SSH_MACHINES_EVENT); }
//!
//! // src-tauri/src/commands/tmux.rs(command は足さない。省略できる引数 `host: Option<String>` を足す)
//! pub async fn tmux_list(show_all: bool, roots: Option<Vec<String>>, host: Option<String>, window: Window, …) -> Result<TmuxListing, String>;
//! pub async fn tmux_open(session: String, detach_others: bool, cols: u16, rows: u16, host: Option<String>, …) -> Result<TerminalStarted, String>;
//! pub async fn tmux_reveal(session: String, host: Option<String>, window: Window, …) -> Result<bool, String>;
//! pub struct TmuxListing {     // ちょうどこの 7 欄
//!     pub available: bool, pub remote: bool, pub default_name: String, pub rows: Vec<TmuxSessionRow>,
//!     #[serde(skip_serializing_if = "Option::is_none")] pub groups: Option<Vec<TmuxRootGroup>>,
//!     #[serde(skip_serializing_if = "Option::is_none")] pub home: Option<String>,
//!     #[serde(skip_serializing_if = "Option::is_none")] pub remote_failure: Option<RemotePhase>,
//! }
//! ```
//! - 出力の形(`parse_remote_tmux_output`): BEGIN の前と END の後の行は捨てる(rc ファイルのあいさつ)。BEGIN → PATH → HOME →
//!   SESSIONS_BEGIN → `list-sessions -F LIST_SESSIONS_FORMAT` の行 → SESSIONS_END → PANES_BEGIN → `list-panes -a -F LIST_PANES_FORMAT`
//!   の行 → PANES_END → END の順。値の印の値は前後の空白を落とす。節の中の空行は数えない
//! - 「読めない」(`RemoteFailure::Unreadable`): 全体が `REMOTE_TMUX_OUTPUT_MAX_BYTES` を超える・印の欠け・順の乱れ・セッションが
//!   `REMOTE_TMUX_MAX_SESSIONS` を超える・ペインが `REMOTE_TMUX_MAX_PANES` を超える・セッションの行の形が違う(5 欄・`$`+数字の ID・
//!   名前が `is_tmux_session_name`・数の欄)・ペインの行の形が違う(ID・0/1 の印)・パス(session_path・pane_current_path)が空でも絶対でも
//!   ない・パスに制御文字・PATH の値が絶対パスでない・HOME の値が空でも絶対でもない。1 行でも壊れていれば全体を捨てる(契約17)
//! - `is_tmux_session_name`: tmux 自身の規則(空でない・`:` と `.` を含まない・制御文字を含まない)と長さの上限(256 バイト以下)。
//!   空白・日本語は通す(tmux は空白を許す。Vellis の新しいセッションの名前の規則 `sanitize_tmux_session_name` とは別)
//! - tmux が無い → `Ok` で `tmux_path: None`(セッションは空)。サーバーが動いていない → `Ok` でセッションが空(コマンドは
//!   list-sessions の失敗を空の節として出す)
//! - 失敗の 1 行: 接続の失敗と打ち切り(ConnectTimedOut・AuthFailed・HostKeyFailed・Unreachable・TimedOut)は要件94 の
//!   `remote_failure_message` と同じ文。Unreadable は `Could not read tmux sessions on <host>. <理由>`(理由は制御文字を落とす)。
//!   `remote_tmux_phase_of`: 接続の失敗と打ち切り → `RemotePhase::CantConnect`、ほか → `CantRead`(reason は上の 1 行)
//! - `remote_known_roots`: `ssh://<host>/…` のうち、authority(`ssh://` と次の `/` の間)が host と字面で等しいものだけ。パスは
//!   `/` から(パーセントを解かない)・URI は渡されたまま・並びを保つ。パスの無いもの(`ssh://work`)は捨てる
//! - `build_remote_dashboard_groups`: ステージ1 の `build_dashboard_groups` と同じ規則を、リモートのパスの字面(部品ごと・リンクは
//!   辿れない)で行う。作業フォルダ=作業中のペイン(無い・空なら session_path)。一番深い known(同じ深さなら先)・`..` は当てない・
//!   末尾の `/` は同じフォルダ。組の root は当たった known の URI、当たらなければ `ssh://<host><作業フォルダ>`。name はルートの最後の
//!   部品(`/` は `/`)、path は read.home からの `~`(home の外・home が無いときは絶対)。行の folder は組のルートからの相対(`.`)。
//!   opened は vellis_clients(名前で引く)> 0 → Here、attached > 0 → Elsewhere、ほか None。並びはステージ1 と同じ
//! - `remote_attach_args`: ログインシェルの引数 `["-l", "-c", <行>]`。行は `exec ssh -t ` で始まり、ssh の引数は
//!   `-t <host>`(host に `:port` があれば `-t -p <port> <user@host>`)、続くリモートのコマンドは、ssh が空白でつないだ後に
//!   リモートのシェルが読むと `<tmux_path> [-u] attach-session [-d] -t <ID>` の語になる。ID はリモートのシェルの中でも
//!   シングルクォートで包む(`'$4'`)。断る(Err): host が `is_valid_host_target` でない・`-` で始まる・制御文字、
//!   session_id が `is_tmux_session_id` でない、tmux_path が絶対パスでない・制御文字
//! - `remote_tmux_host_check`: host が registered に字面で含まれ、かつ `is_valid_host_target` で、`-` で始まらないときだけ Ok
//!   (設定に `-oProxyCommand=…` が書かれていても通さない)
//! - command(走査): `tmux_list`・`tmux_open`・`tmux_reveal` は `host: Option<String>` を受ける。host があるときは
//!   `read_remote_hosts(` で読んだ一覧に `remote_tmux_host_check(` を当ててから。`tmux_list` はこの Mac の tmux を探す前に
//!   (`client(&window, …)` より前に)host の道を決め、`REMOTE_TMUX_COMMAND` を exec して `parse_remote_tmux_output(` →
//!   `remote_known_roots(` → `build_remote_dashboard_groups(`。tmux が無ければ `available: false`、失敗は `Ok` で
//!   `remote_failure: Some(remote_tmux_phase_of(…))`(groups は None)。`tmux_open` は host があれば同じコマンドで名前から ID と
//!   tmux のパスを引き(`parse_remote_tmux_output(`)、`remote_attach_args(` の引数をログインシェルの PTY で起動し、
//!   `register_remote(` で控える(`exempt_from_busy(` も)。窓の root が ssh でも断らない(`TMUX_REMOTE_ROOT_MESSAGE` で断るのは
//!   host が無いときだけ)。`tmux_reveal` は host があれば `locate_remote(` で探す(exec しない)
//! - (o) の申し送り: `tmux_kill_session` は窓の root が ssh でも断らない(Dashboard はこの Mac の一覧を出すので、ssh の root の窓の
//!   Dashboard からの End Session… もこの Mac のセッションを終わらせる。終わらせるのは一覧にある名前に完全に等しいものだけ=要件95 のまま)
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - リモートの tmux のパスは出力で受け取り(`__VELLIS_TMUX_PATH__`)、attach でもその絶対パスを使う。`ssh host tmux …` は
//!   ログインしないシェルで動くので、Homebrew の tmux(/opt/homebrew/bin)が PATH に無いことが多い(AC-98-10 の localhost の sshd が
//!   まさにそう)。契約14 の `ssh -t <ホスト> tmux attach-session -t '<ID>'` の `tmux` を「そのマシンで見つけた tmux」と読む
//! - `user@host:port` は ssh のコマンドでは `-p <port> user@host` に直す(ssh は `host:port` を読まない)
//! - リモートの tmux の失敗の 1 行は、接続の失敗は要件94 と同じ文、読めないは `Could not read tmux sessions on <host>. …`
//!   (要件94 の文は "Claude Code sessions" と言うので、そのままでは使えない)
//! - リモートの開いている所の印(Here)は、リモートのタブの控えを名前で引く(ID はリモートのサーバーの中でしか意味が無く、
//!   ローカルの `$4` と取り違えないよう、ローカルの控えと分けて持つ)
//! - ステージ1 の `ac98_3`(ソースの走査)は置き換えずに残す(迷ったら残す=オーケストレーターの方針 7)

use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use vellis_lib::agents::remote::{remote_failure_message, RemoteFailure};
use vellis_lib::agents::table::RemotePhase;
use vellis_lib::agents::REMOTE_OUTPUT_MAX_BYTES;
use vellis_lib::commands::gate::app_command_allowed;
use vellis_lib::commands::tmux::TmuxListing;
use vellis_lib::menu::{MENU_SSH_MACHINES_EVENT, SSH_MACHINES_ITEM_ID};
use vellis_lib::settings::{read_remote_hosts, set_remote_hosts, REMOTE_HOSTS_KEY};
use vellis_lib::tmux::remote::{
    build_remote_dashboard_groups, is_tmux_session_name, parse_remote_tmux_output, remote_attach_args, remote_known_roots,
    remote_tmux_failure_message, remote_tmux_host_check, remote_tmux_phase_of, RemoteTmuxRead, REMOTE_TMUX_COMMAND,
    REMOTE_TMUX_MARK_BEGIN, REMOTE_TMUX_MARK_END, REMOTE_TMUX_MARK_HOME, REMOTE_TMUX_MARK_PANES_BEGIN,
    REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_PATH, REMOTE_TMUX_MARK_SESSIONS_BEGIN, REMOTE_TMUX_MARK_SESSIONS_END,
    REMOTE_TMUX_MAX_PANES, REMOTE_TMUX_MAX_SESSIONS, REMOTE_TMUX_NOT_INSTALLED_MESSAGE, REMOTE_TMUX_OUTPUT_MAX_BYTES,
};
use vellis_lib::tmux::remote::{TmuxRemoteSessionRenamed, TMUX_REMOTE_SESSION_RENAMED_EVENT};
use vellis_lib::tmux::{
    format_age, OpenedWhere, TmuxPaneInfo, TmuxRootGroup, TmuxSessionInfo, TmuxState, LIST_PANES_FORMAT,
    LIST_SESSIONS_FORMAT,
};

// ---------------------------------------------------------------------------
// helpers(ソース走査)— acceptance_req95.rs と同じ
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

fn menu_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/menu.rs"))
}

fn lib_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/lib.rs"))
}

fn commands_tmux_code() -> String {
    strip_line_comments(&read_source_or_empty("src/commands/tmux.rs"))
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// `#[tauri::command]` の直後の `fn <name>(` の、引数の括弧の中。
fn command_params(code: &str, name: &str) -> String {
    let needle_fn = format!("fn {name}(");
    let at = code.find(&needle_fn).unwrap_or_else(|| panic!("commands/tmux.rs must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("the fn must follow #[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    let open = at + needle_fn.len() - 1;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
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

/// 関数の本体と、そこから呼ぶ同じファイル(と `extra` のファイル)の関数の本体を `depth` 段まで足したもの
/// (関数の分け方を縛らずに、呼ぶ名前を確かめるため)。
fn expanded_body(code: &str, extra: &[&str], name: &str, depth: usize) -> String {
    let mut out = fn_body(code, name);
    let mut frontier = out.clone();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    seen.insert(name.to_string());
    for _ in 0..depth {
        let mut next = String::new();
        let idents: Vec<String> = frontier
            .split(|c: char| !(c.is_alphanumeric() || c == '_'))
            .filter(|w| !w.is_empty() && !w.chars().next().unwrap().is_ascii_digit())
            .map(str::to_string)
            .collect();
        for ident in idents {
            if seen.contains(&ident) {
                continue;
            }
            seen.insert(ident.clone());
            for src in std::iter::once(code).chain(extra.iter().copied()) {
                if let Some(body) = fn_body_opt(src, &ident) {
                    next.push('\n');
                    next.push_str(&body);
                    break;
                }
            }
        }
        if next.is_empty() {
            break;
        }
        out.push_str(&next);
        frontier = next;
    }
    out
}

fn struct_body(code: &str, name: &str) -> String {
    let needle = format!("pub struct {name} {{");
    let at = code.find(&needle).unwrap_or_else(|| panic!("source must define `pub struct {name} {{`"));
    let open = at + needle.len() - 1;
    let close = matching_close(&code, open);
    code[open + 1..close].to_string()
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// 子を動かし、自分で終わるのを待って (終了コード, 標準出力, 標準エラー)。
fn run_to_end(mut command: Command, limit: Duration) -> (Option<i32>, String, String) {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().expect("spawn");
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let out_reader = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout.read_to_string(&mut buf);
        buf
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stderr.read_to_string(&mut buf);
        buf
    });
    let deadline = Instant::now() + limit;
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            panic!("the command must finish on its own within {limit:?}");
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    (status.code(), out_reader.join().unwrap(), err_reader.join().unwrap())
}

// ---------------------------------------------------------------------------
// 出力の作り方(AC-98-8 の材料)
// ---------------------------------------------------------------------------

fn session_line(id: &str, name: &str, path: &str, attached: u32, activity: i64) -> String {
    format!("{id}\t{name}\t{path}\t{attached}\t{activity}")
}

fn pane_line(id: &str, path: &str, window_active: bool, pane_active: bool, title: &str) -> String {
    format!("{id}\t{path}\t{}\t{}\t{title}", u8::from(window_active), u8::from(pane_active))
}

/// 決まった形の 1 回の出力(BEGIN の前と END の後にあいさつの行を付ける)。
fn output(tmux: &str, home: &str, sessions: &[String], panes: &[String]) -> String {
    let mut s = String::new();
    s.push_str("Last login: Thu Dec 10 09:00:00 2026\nWelcome to the remote host\n");
    s.push_str(&format!("{REMOTE_TMUX_MARK_BEGIN}\n{REMOTE_TMUX_MARK_PATH} {tmux}\n{REMOTE_TMUX_MARK_HOME} {home}\n"));
    s.push_str(&format!("{REMOTE_TMUX_MARK_SESSIONS_BEGIN}\n"));
    for line in sessions {
        s.push_str(line);
        s.push('\n');
    }
    s.push_str(&format!("{REMOTE_TMUX_MARK_SESSIONS_END}\n{REMOTE_TMUX_MARK_PANES_BEGIN}\n"));
    for line in panes {
        s.push_str(line);
        s.push('\n');
    }
    s.push_str(&format!("{REMOTE_TMUX_MARK_PANES_END}\n{REMOTE_TMUX_MARK_END}\n"));
    s.push_str("logout\n");
    s
}

fn good_output() -> String {
    output(
        "/opt/homebrew/bin/tmux",
        "/home/alice",
        &[
            session_line("$1", "main", "/home/alice/app", 1, 1_000),
            session_line("$4", "my work", "/home/alice", 0, 900),
            session_line("$7", "日本語", "/srv/data", 0, 800),
        ],
        &[
            pane_line("$1", "/home/alice/app/src", true, true, "vim\tmain.rs"),
            pane_line("$1", "/home/alice/app", true, false, "zsh"),
            pane_line("$4", "/home/alice/notes", true, true, "✳ claude"),
            pane_line("$7", "", true, true, ""),
        ],
    )
}

fn unreadable(result: Result<RemoteTmuxRead, RemoteFailure>, what: &str) {
    match result {
        Err(RemoteFailure::Unreadable(_)) => {}
        other => panic!("{what}: must be Unreadable, got {other:?}"),
    }
}

fn info(id: &str, name: &str, path: &str, attached: u32, activity: i64) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: PathBuf::from(path), attached, activity }
}

fn pane(session_id: &str, path: &str, title: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: session_id.into(), current_path: PathBuf::from(path), title: title.into(), active }
}

fn read_of(home: Option<&str>, sessions: Vec<TmuxSessionInfo>, panes: Vec<TmuxPaneInfo>) -> RemoteTmuxRead {
    RemoteTmuxRead { tmux_path: Some("/usr/bin/tmux".to_string()), home: home.map(str::to_string), sessions, panes }
}

fn roots_of(groups: &[TmuxRootGroup]) -> Vec<String> {
    groups.iter().map(|g| g.root.clone()).collect()
}

fn names_in<'a>(groups: &'a [TmuxRootGroup], root: &str) -> Vec<&'a str> {
    let group = groups.iter().find(|g| g.root == root).unwrap_or_else(|| panic!("a group for {root}: {:?}", roots_of(groups)));
    group.rows.iter().map(|r| r.name.as_str()).collect()
}

fn known(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs.iter().map(|(u, p)| (u.to_string(), p.to_string())).collect()
}

// ===========================================================================
// AC-98-7 マシンの一覧(契約10)と File ▸ SSH Machines…(契約11)
// ===========================================================================

/// 見張り(緑で始まる): 一覧は要件94 と同じ `agents.remoteHosts`。読み書きの関数も要件94 のもの(新しいキーを作らない)。
#[test]
fn ac98_7_the_machine_list_is_the_agents_remote_hosts_key() {
    assert_eq!(REMOTE_HOSTS_KEY, "agents.remoteHosts", "契約10: the same key as 要件94 (the name was not changed)");
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, "{\n  \"files.exclude\": { \"**/.git\": true },\n  \"appearance.theme\": \"dark\"\n}\n").unwrap();
    set_remote_hosts(&path, &["work".to_string(), "alice@nas:2222".to_string()]).unwrap();
    assert_eq!(read_remote_hosts(&path).hosts, ["work", "alice@nas:2222"], "the Dashboard and the Agents window read the same list");
    let text = std::fs::read_to_string(&path).unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["appearance.theme"], "dark", "the other keys stay");
    assert!(value.get(REMOTE_HOSTS_KEY).is_some());
    let keys: Vec<&str> = value.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys.iter().filter(|k| k.to_lowercase().contains("host")).count(), 1, "one list only (no second key): {keys:?}");
}

/// 見張り(緑で始まる): 書類の窓は `agents_ssh_hosts`・`agents_set_remote_hosts` をそのまま呼べる。Agents の窓は今のまま tmux を呼べない。
#[test]
fn ac98_7_document_windows_may_call_the_machine_list_commands() {
    for label in ["main", "vellis-2"] {
        assert!(app_command_allowed(label, "agents_ssh_hosts"), "{label}: the sheet in a document window reads the hosts");
        assert!(app_command_allowed(label, "agents_set_remote_hosts"), "{label}: … and saves them");
        assert!(app_command_allowed(label, "tmux_list"));
    }
    assert!(!app_command_allowed("agents", "tmux_list"), "the Agents window's gate is unchanged");
    assert!(!app_command_allowed("agents", "tmux_open"));
}

/// 見張り(緑で始まる): command を足さない(既存の tmux_list・tmux_open・tmux_reveal に省略できる host を足す)。
#[test]
fn ac98_7_no_new_command_is_registered() {
    let lists = generate_handler_lists(&lib_rs_code());
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for list in &lists {
        for name in list {
            let lower = name.to_lowercase();
            assert!(
                !(lower.contains("ssh_machine") || lower.contains("remote_tmux") || lower.contains("machines")),
                "no new command for the SSH machines: {name}"
            );
        }
        let tmux: Vec<&String> = list.iter().filter(|n| n.starts_with("tmux_")).collect();
        assert_eq!(
            tmux.iter().map(|s| s.as_str()).collect::<BTreeSet<_>>(),
            ["tmux_list", "tmux_new_session", "tmux_open", "tmux_kill_session", "tmux_scroll", "tmux_reveal", "tmux_rename_session", "tmux_pane_path"]
                .into_iter()
                .collect(),
            "the tmux commands stay the same eight"
        );
    }
}

#[test]
fn ac98_7_menu_constants_are_fixed_and_match_the_ts_side() {
    assert_eq!(SSH_MACHINES_ITEM_ID, "ssh-machines");
    assert_eq!(MENU_SSH_MACHINES_EVENT, "menu_ssh_machines");
    let code = menu_rs_code();
    for (name, value) in [("SSH_MACHINES_ITEM_ID", "ssh-machines"), ("MENU_SSH_MACHINES_EVENT", "menu_ssh_machines")] {
        assert_eq!(str_const(&code, name), Some(value), "menu.rs must declare `pub const {name}: &str = \"{value}\"`");
    }
    let ts = read_repo_or_empty("src/lib/dashboard-tmux.ts");
    assert_eq!(ts_string_const(&ts, "MENU_SSH_MACHINES_EVENT"), MENU_SSH_MACHINES_EVENT, "the page listens to the same spelling");
}

#[test]
fn ac98_7_menu_item_is_ssh_machines_without_a_shortcut() {
    let code = menu_rs_code();
    let call = item_call_using(&code, "MenuItem", "SSH_MACHINES_ITEM_ID").expect("menu.rs must build MenuItem::with_id(… SSH_MACHINES_ITEM_ID …)");
    assert!(call.starts_with("MenuItem::with_id("), "a plain MenuItem: {call}");
    assert_eq!(first_string_literal(call), Some("SSH Machines…"), "the English label with the ellipsis (it opens a sheet)");
    assert!(squash(call).contains(",true,"), "enabled: {call}");
    assert_eq!(squash(&last_argument(call)), "None::<&str>", "no shortcut (契約11 / (g)): {call}");
    assert_eq!(item_binding(&code, "MenuItem", "SSH_MACHINES_ITEM_ID"), "ssh_machines_item");
    assert_eq!(string_literals(&code).iter().filter(|s| s.as_str() == "SSH Machines…").count(), 1, "one label literal");
}

#[test]
fn ac98_7_file_menu_places_ssh_machines_right_after_new_agent_session() {
    let code = menu_rs_code();
    let file = submenu_call_with_label(&code, "File").expect("menu.rs must build a \"File\" submenu");
    let idents = submenu_item_idents(file);
    let tmux = idents.iter().position(|i| *i == "new_tmux_session_item").expect("new_tmux_session_item in File");
    // 2026-12-12 由谷承認: 要件102 の New Agent Session… が New tmux Session の直後にあるので、その直後(New tmux Session の近く)
    assert_eq!(idents.get(tmux + 1).copied(), Some("new_agent_session_item"), "New Agent Session… right after New tmux Session (要件102): {idents:?}");
    assert_eq!(idents.get(tmux + 2).copied(), Some("ssh_machines_item"), "SSH Machines… right after New Agent Session…: {idents:?}");
    assert_eq!(idents.iter().filter(|i| **i == "ssh_machines_item").count(), 1);
    for label in ["View", "Window", "Edit", "Go", "Format"] {
        if let Some(call) = submenu_call_with_label(&code, label) {
            assert!(!submenu_item_idents(call).contains(&"ssh_machines_item"), "{label} must not hold ssh_machines_item");
        }
    }
}

#[test]
fn ac98_7_lib_rs_dispatches_the_item_to_the_focused_window() {
    let lib = lib_rs_code();
    let block = on_menu_event_block(&lib);
    let body = menu_arm_body(block, "menu::SSH_MACHINES_ITEM_ID");
    assert!(
        squash(body).contains(&squash("menu::handle_menu_open_click(app_handle, menu::MENU_SSH_MACHINES_EVENT)")),
        "the arm sends MENU_SSH_MACHINES_EVENT to the window in front (that window opens the sheet): {body}"
    );
}

// ===========================================================================
// AC-98-8 リモートの 1 回の出力を読む(契約12・13・17)
// ===========================================================================

#[test]
fn ac98_8_marks_limits_and_wording_are_fixed() {
    assert_eq!(REMOTE_TMUX_MARK_BEGIN, "__VELLIS_TMUX_LIST_BEGIN__");
    assert_eq!(REMOTE_TMUX_MARK_PATH, "__VELLIS_TMUX_PATH__");
    assert_eq!(REMOTE_TMUX_MARK_HOME, "__VELLIS_TMUX_HOME__");
    assert_eq!(REMOTE_TMUX_MARK_SESSIONS_BEGIN, "__VELLIS_TMUX_SESSIONS_BEGIN__");
    assert_eq!(REMOTE_TMUX_MARK_SESSIONS_END, "__VELLIS_TMUX_SESSIONS_END__");
    assert_eq!(REMOTE_TMUX_MARK_PANES_BEGIN, "__VELLIS_TMUX_PANES_BEGIN__");
    assert_eq!(REMOTE_TMUX_MARK_PANES_END, "__VELLIS_TMUX_PANES_END__");
    assert_eq!(REMOTE_TMUX_MARK_END, "__VELLIS_TMUX_LIST_END__");
    assert!(REMOTE_TMUX_OUTPUT_MAX_BYTES >= 64 * 1024, "room for a real listing");
    assert!(REMOTE_TMUX_OUTPUT_MAX_BYTES <= REMOTE_OUTPUT_MAX_BYTES, "no more than 要件94's limit (契約17)");
    assert!(REMOTE_TMUX_MAX_SESSIONS >= 64);
    assert!(REMOTE_TMUX_MAX_PANES >= REMOTE_TMUX_MAX_SESSIONS);
    assert_eq!(REMOTE_TMUX_NOT_INSTALLED_MESSAGE, "tmux is not installed on this machine.");
    let ts = read_repo_or_empty("src/lib/dashboard-tmux.ts");
    assert_eq!(ts_string_const(&ts, "REMOTE_TMUX_NOT_INSTALLED_MESSAGE"), REMOTE_TMUX_NOT_INSTALLED_MESSAGE);
}

/// 契約12・17: 決まった 1 本のコマンド。一覧の 2 つの tmux の書式だけを使い、変える・付ける・終わらせるコマンドは含まない。
#[test]
fn ac98_8_the_command_is_one_fixed_listing() {
    let command: &'static str = REMOTE_TMUX_COMMAND;
    for mark in [
        REMOTE_TMUX_MARK_BEGIN,
        REMOTE_TMUX_MARK_PATH,
        REMOTE_TMUX_MARK_HOME,
        REMOTE_TMUX_MARK_SESSIONS_BEGIN,
        REMOTE_TMUX_MARK_SESSIONS_END,
        REMOTE_TMUX_MARK_PANES_BEGIN,
        REMOTE_TMUX_MARK_PANES_END,
        REMOTE_TMUX_MARK_END,
    ] {
        assert!(command.contains(mark), "the command prints {mark}");
    }
    assert!(command.contains(LIST_SESSIONS_FORMAT), "list-sessions with 要件95's format");
    assert!(command.contains(LIST_PANES_FORMAT), "list-panes -a with 要件95's format");
    assert!(command.contains("list-sessions") && command.contains("list-panes"));
    // "attach" だけでは LIST_SESSIONS_FORMAT の `#{session_attached}` に当たるので、コマンドの語で禁じる(周回1 の直し 2026-12-10)。
    for forbidden in [
        "kill-session", "kill-server", "new-session", "send-keys", "set-option", "attach-session", "detach-client", " attach ",
        " a -t", "rename-session", "rm -", "sudo",
    ] {
        assert!(!command.contains(forbidden), "the listing command never runs `{forbidden}`");
    }
    let remote = strip_line_comments(&read_source_or_empty("src/tmux/remote.rs"));
    assert!(!remote.is_empty(), "src/tmux/remote.rs exists");
    let mut search = 0;
    while let Some(rel) = remote[search..].find("format!(") {
        let at = search + rel;
        let end = matching_close(&remote, at + "format!".len());
        assert!(!remote[at..end].contains("REMOTE_TMUX_COMMAND"), "the command is not built with format!: {}", &remote[at..end]);
        search = end;
    }
}

#[test]
fn ac98_8_a_good_output_gives_the_sessions_and_panes() {
    let read = parse_remote_tmux_output(&good_output()).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(read.tmux_path.as_deref(), Some("/opt/homebrew/bin/tmux"));
    assert_eq!(read.home.as_deref(), Some("/home/alice"));
    assert_eq!(
        read.sessions,
        vec![
            info("$1", "main", "/home/alice/app", 1, 1_000),
            info("$4", "my work", "/home/alice", 0, 900),
            info("$7", "日本語", "/srv/data", 0, 800),
        ],
        "a name with a space and a Japanese name are tmux names"
    );
    assert_eq!(
        read.panes,
        vec![
            pane("$1", "/home/alice/app/src", "vim\tmain.rs", true),
            pane("$1", "/home/alice/app", "zsh", false),
            pane("$4", "/home/alice/notes", "✳ claude", true),
            pane("$7", "", "", true),
        ],
        "the title keeps its tabs (it comes last); active = window and pane active"
    );
}

#[test]
fn ac98_8_no_tmux_and_no_server_are_told_apart() {
    let none = parse_remote_tmux_output(&output("", "/home/alice", &[], &[])).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(none.tmux_path, None, "no tmux on that machine (→ tmux is not installed on this machine.)");
    assert!(none.sessions.is_empty());
    let idle = parse_remote_tmux_output(&output("/usr/bin/tmux", "/home/alice", &[], &[])).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(idle.tmux_path.as_deref(), Some("/usr/bin/tmux"), "tmux is there…");
    assert!(idle.sessions.is_empty() && idle.panes.is_empty(), "… and no server runs (→ No tmux sessions.)");
    let homeless = parse_remote_tmux_output(&output("/usr/bin/tmux", "", &[], &[])).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(homeless.home, None, "an empty $HOME is no home");
}

#[test]
fn ac98_8_blank_lines_inside_a_section_do_not_count() {
    let text = output("/usr/bin/tmux", "/h", &[String::new(), session_line("$1", "a", "/h", 0, 1), String::new()], &[String::new()]);
    let read = parse_remote_tmux_output(&text).unwrap_or_else(|e| panic!("{e:?}"));
    assert_eq!(read.sessions, vec![info("$1", "a", "/h", 0, 1)]);
    assert!(read.panes.is_empty());
}

#[test]
fn ac98_8_the_size_limit_is_checked_on_the_whole_output() {
    let base = good_output();
    assert!(base.len() < REMOTE_TMUX_OUTPUT_MAX_BYTES);
    // あいさつの行で埋めてちょうど上限 → 読める。1 バイト多い → 読めない(BEGIN の前の行も数える=届いた全部が上限の対象)
    let pad = |n: usize| format!("{}\n", "x".repeat(n - 1));
    let at_limit = format!("{}{base}", pad(REMOTE_TMUX_OUTPUT_MAX_BYTES - base.len()));
    assert_eq!(at_limit.len(), REMOTE_TMUX_OUTPUT_MAX_BYTES);
    assert!(parse_remote_tmux_output(&at_limit).is_ok(), "exactly at the limit is read");
    let over = format!("{}{base}", pad(REMOTE_TMUX_OUTPUT_MAX_BYTES - base.len() + 1));
    assert_eq!(over.len(), REMOTE_TMUX_OUTPUT_MAX_BYTES + 1);
    unreadable(parse_remote_tmux_output(&over), "one byte over the limit");
}

#[test]
fn ac98_8_too_many_sessions_or_panes_is_unreadable() {
    let sessions = |n: usize| (0..n).map(|i| session_line(&format!("${i}"), &format!("s{i}"), "/h", 0, i as i64)).collect::<Vec<_>>();
    let panes = |n: usize| (0..n).map(|i| pane_line(&format!("${}", i % 4), "/h", true, i % 4 == 0, "")).collect::<Vec<_>>();
    let ok = output("/usr/bin/tmux", "/h", &sessions(REMOTE_TMUX_MAX_SESSIONS), &panes(REMOTE_TMUX_MAX_PANES));
    assert!(ok.len() <= REMOTE_TMUX_OUTPUT_MAX_BYTES, "the fixture itself fits the byte limit ({} bytes)", ok.len());
    let read = parse_remote_tmux_output(&ok).unwrap_or_else(|e| panic!("at the limits: {e:?}"));
    assert_eq!(read.sessions.len(), REMOTE_TMUX_MAX_SESSIONS);
    assert_eq!(read.panes.len(), REMOTE_TMUX_MAX_PANES);
    let many_sessions = output("/usr/bin/tmux", "/h", &sessions(REMOTE_TMUX_MAX_SESSIONS + 1), &[]);
    assert!(many_sessions.len() <= REMOTE_TMUX_OUTPUT_MAX_BYTES);
    unreadable(parse_remote_tmux_output(&many_sessions), "one session over the limit");
    let many_panes = output("/usr/bin/tmux", "/h", &sessions(4), &panes(REMOTE_TMUX_MAX_PANES + 1));
    assert!(many_panes.len() <= REMOTE_TMUX_OUTPUT_MAX_BYTES);
    unreadable(parse_remote_tmux_output(&many_panes), "one pane over the limit");
}

#[test]
fn ac98_8_a_missing_or_misplaced_mark_is_unreadable() {
    let base = good_output();
    for mark in [
        REMOTE_TMUX_MARK_BEGIN,
        REMOTE_TMUX_MARK_SESSIONS_BEGIN,
        REMOTE_TMUX_MARK_SESSIONS_END,
        REMOTE_TMUX_MARK_PANES_BEGIN,
        REMOTE_TMUX_MARK_PANES_END,
        REMOTE_TMUX_MARK_END,
    ] {
        let without: String = base.lines().filter(|l| l.trim_end() != mark).map(|l| format!("{l}\n")).collect();
        assert_ne!(without, base);
        unreadable(parse_remote_tmux_output(&without), &format!("without {mark}"));
    }
    // 途中で切れた出力(exec の上限で切られた・接続が落ちた)
    let cut = &base[..base.find(REMOTE_TMUX_MARK_PANES_END).unwrap()];
    unreadable(parse_remote_tmux_output(cut), "cut before the panes end");
    // 順の乱れ: PANES の節が SESSIONS より前
    let swapped = base
        .replace(REMOTE_TMUX_MARK_SESSIONS_BEGIN, "@@S_BEGIN@@")
        .replace(REMOTE_TMUX_MARK_SESSIONS_END, "@@S_END@@")
        .replace(REMOTE_TMUX_MARK_PANES_BEGIN, REMOTE_TMUX_MARK_SESSIONS_BEGIN)
        .replace(REMOTE_TMUX_MARK_PANES_END, REMOTE_TMUX_MARK_SESSIONS_END)
        .replace("@@S_BEGIN@@", REMOTE_TMUX_MARK_PANES_BEGIN)
        .replace("@@S_END@@", REMOTE_TMUX_MARK_PANES_END);
    unreadable(parse_remote_tmux_output(&swapped), "sections out of order");
    // 2 回目の BEGIN(出力が混ざった)
    let doubled = base.replacen(REMOTE_TMUX_MARK_SESSIONS_END, &format!("{REMOTE_TMUX_MARK_BEGIN}\n{REMOTE_TMUX_MARK_SESSIONS_END}"), 1);
    unreadable(parse_remote_tmux_output(&doubled), "a second start mark inside");
    unreadable(parse_remote_tmux_output(""), "nothing at all");
    unreadable(parse_remote_tmux_output("bash: tmux: command not found\n"), "no marks at all");
}

#[test]
fn ac98_8_a_broken_session_line_is_unreadable() {
    let with = |line: String| output("/usr/bin/tmux", "/h", &[session_line("$1", "ok", "/h", 0, 1), line], &[]);
    for (what, line) in [
        ("four fields", "$2\tname\t/h\t0".to_string()),
        ("six fields", "$2\tname\t/h\t0\t1\textra".to_string()),
        ("an id without $", session_line("2", "name", "/h", 0, 1)),
        ("an id with letters", session_line("$2x", "name", "/h", 0, 1)),
        ("a bare $", session_line("$", "name", "/h", 0, 1)),
        ("attached not a number", "$2\tname\t/h\tyes\t1".to_string()),
        ("activity not a number", "$2\tname\t/h\t0\tsoon".to_string()),
        ("a relative session path", session_line("$2", "name", "srv/x", 0, 1)),
        ("a control character in the path", session_line("$2", "name", "/h/\u{1b}[31m", 0, 1)),
        ("not a session line at all", "garbage".to_string()),
    ] {
        unreadable(parse_remote_tmux_output(&with(line)), what);
    }
}

#[test]
fn ac98_8_names_against_tmux_rules_are_unreadable() {
    let with = |name: &str| output("/usr/bin/tmux", "/h", &[session_line("$1", name, "/h", 0, 1)], &[]);
    for name in ["", "a:b", "a.b", "bell\u{7}", "esc\u{1b}[0m", "del\u{7f}", &"x".repeat(257)] {
        unreadable(parse_remote_tmux_output(&with(name)), &format!("the name {name:?}"));
    }
    for name in ["main", "my work", "coo-2", "日本語", "✳ agent", &"x".repeat(256)] {
        assert!(parse_remote_tmux_output(&with(name)).is_ok(), "{name:?} is a tmux name");
    }
}

#[test]
fn ac98_8_is_tmux_session_name_follows_tmux() {
    for name in ["main", "my work", "coo-2", "日本語", "-lead", "trail-", "a_b"] {
        assert!(is_tmux_session_name(name), "{name:?}");
    }
    for name in ["", "a:b", "a.b", "tab\there", "nl\nx", "\u{7}", "x\u{7f}", "\u{1b}[0m"] {
        assert!(!is_tmux_session_name(name), "{name:?}");
    }
    assert!(is_tmux_session_name(&"é".repeat(128)), "256 bytes");
    assert!(!is_tmux_session_name(&format!("{}x", "é".repeat(128))), "257 bytes");
}

#[test]
fn ac98_8_a_broken_pane_line_is_unreadable() {
    let with = |line: String| output("/usr/bin/tmux", "/h", &[session_line("$1", "ok", "/h", 0, 1)], &[pane_line("$1", "/h", true, true, ""), line]);
    for (what, line) in [
        ("three fields", "$1\t/h\t1".to_string()),
        ("an id without $", pane_line("1", "/h", true, true, "")),
        ("a window flag that is not 0/1", "$1\t/h\t2\t1\ttitle".to_string()),
        ("a pane flag that is not 0/1", "$1\t/h\t1\tyes\ttitle".to_string()),
        ("a relative pane path", pane_line("$1", "rel/x", true, true, "")),
        ("a control character in the pane path", pane_line("$1", "/h/\u{7}", true, true, "")),
    ] {
        unreadable(parse_remote_tmux_output(&with(line)), what);
    }
}

#[test]
fn ac98_8_the_path_and_home_values_must_be_absolute() {
    unreadable(parse_remote_tmux_output(&output("tmux", "/h", &[], &[])), "a tmux path that is not absolute");
    unreadable(parse_remote_tmux_output(&output("/usr/bin/tmux\u{1b}", "/h", &[], &[])), "a control character in the tmux path");
    unreadable(parse_remote_tmux_output(&output("/usr/bin/tmux", "home", &[], &[])), "a home that is not absolute");
}

// ---------------------------------------------------------------------------
// 失敗の 1 行(契約13: 要件94 の文言にそろえる)
// ---------------------------------------------------------------------------

#[test]
fn ac98_8_connection_failures_read_like_the_agents_window() {
    for failure in [
        RemoteFailure::ConnectTimedOut,
        RemoteFailure::AuthFailed,
        RemoteFailure::HostKeyFailed,
        RemoteFailure::Unreachable("Connection refused (os error 61)".to_string()),
        RemoteFailure::TimedOut,
    ] {
        let words = remote_tmux_failure_message("work", &failure);
        assert_eq!(words, remote_failure_message("work", &failure), "the same line as 要件94 for {failure:?}");
        assert_eq!(remote_tmux_phase_of("work", &failure), RemotePhase::CantConnect { reason: words }, "Can't connect for {failure:?}");
    }
}

#[test]
fn ac98_8_an_unreadable_listing_says_tmux_sessions_and_drops_control_characters() {
    let failure = RemoteFailure::Unreadable("The output has no \u{1b}[31mend mark.".to_string());
    let words = remote_tmux_failure_message("alice@nas:2222", &failure);
    assert!(words.starts_with("Could not read tmux sessions on alice@nas:2222."), "{words}");
    assert!(words.contains("end mark."), "the reason follows: {words}");
    assert!(!words.contains('\u{1b}'), "control characters are dropped: {words:?}");
    assert!(!words.contains("Claude Code"), "not 要件94's Claude Code wording: {words}");
    assert_eq!(remote_tmux_phase_of("alice@nas:2222", &failure), RemotePhase::CantRead { reason: words.clone() });
    let json = serde_json::to_value(remote_tmux_phase_of("alice@nas:2222", &failure)).unwrap();
    assert_eq!(json, serde_json::json!({ "kind": "cant_read", "reason": words }), "the shape the TS side reads (要件94's RemotePhase)");
}

/// `tmux_list` の答えの形(TS の `RemoteTmuxListing`)。ローカルの答えは今のまま(home・remoteFailure の鍵を出さない)。
#[test]
fn ac98_8_the_listing_carries_home_and_the_failure_only_when_there_is_one() {
    let local = TmuxListing { available: true, remote: false, default_name: "x".into(), rows: vec![], groups: None, home: None, remote_failure: None };
    let json = serde_json::to_value(&local).unwrap();
    let keys: BTreeSet<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["available", "remote", "defaultName", "rows"].into_iter().collect(), "the panel's answer is unchanged");

    let failing = TmuxListing {
        available: true,
        remote: true,
        default_name: String::new(),
        rows: vec![],
        groups: None,
        home: None,
        remote_failure: Some(RemotePhase::CantConnect { reason: "Connection timed out.".into() }),
    };
    let json = serde_json::to_value(&failing).unwrap();
    assert_eq!(json["remoteFailure"], serde_json::json!({ "kind": "cant_connect", "reason": "Connection timed out." }));
    assert!(json.get("groups").is_none(), "no groups on a failure (the page keeps the last ones)");

    let good = TmuxListing { available: true, remote: true, default_name: String::new(), rows: vec![], groups: Some(vec![]), home: Some("/home/alice".into()), remote_failure: None };
    let json = serde_json::to_value(&good).unwrap();
    assert_eq!(json["home"], "/home/alice");
    assert_eq!(json["groups"], serde_json::json!([]));
    assert!(json.get("remoteFailure").is_none());
}

// ---------------------------------------------------------------------------
// 組(契約12: ルートへの寄せ方は契約3 と同じ・当てるのはそのマシンの ssh:// の Bookmarks・Recent Folders)
// ---------------------------------------------------------------------------

#[test]
fn ac98_8_known_roots_keep_this_hosts_ssh_uris_only() {
    let uris: Vec<String> = [
        "ssh://work/srv/app",
        "file:///Users/x/aurora",
        "ssh://other/srv/app",
        "ssh://alice@work/srv/app",
        "ssh://work:2222/srv/app",
        "ssh://work/home/me/",
        "ssh://work/a%20b",
        "ssh://work",
        "ssh://workshop/srv",
        "ssh://work/",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let got = remote_known_roots("work", &uris);
    assert_eq!(
        got,
        known(&[("ssh://work/srv/app", "/srv/app"), ("ssh://work/home/me/", "/home/me/"), ("ssh://work/a%20b", "/a%20b"), ("ssh://work/", "/")]),
        "the same authority only (not alice@work, work:2222, workshop), in order, as given, no percent decoding"
    );
    let got = remote_known_roots("alice@nas:2222", &["ssh://alice@nas:2222/home/alice/notes".to_string(), "ssh://nas/home/alice".to_string()]);
    assert_eq!(got, known(&[("ssh://alice@nas:2222/home/alice/notes", "/home/alice/notes")]));
    assert!(remote_known_roots("work", &[]).is_empty());
}

#[test]
fn ac98_8_remote_sessions_are_grouped_by_the_deepest_known_root() {
    let read = read_of(
        Some("/home/alice"),
        vec![
            info("$1", "main", "/srv/elsewhere", 1, 100),
            info("$2", "deep", "/home/alice", 0, 300),
            info("$3", "nopane", "/home/alice/notes", 0, 200),
            info("$4", "loose-a", "/opt/x", 0, 50),
            info("$5", "loose-b", "/opt/x", 0, 60),
            info("$6", "sibling", "/home/alice/notes-other", 0, 10),
        ],
        vec![
            pane("$1", "/home/alice/notes", "✳ work\u{7}", true),
            pane("$1", "/home/alice/notes/sub", "vim", false),
            pane("$2", "/home/alice/notes/sub/deeper", "zsh", true),
            pane("$3", "/elsewhere", "inactive", false),
            pane("$4", "/opt/x", "", true),
            pane("$5", "/opt/x", "", true),
            pane("$6", "", "", true),
        ],
    );
    let roots = known(&[("ssh://work/home/alice/notes", "/home/alice/notes"), ("ssh://work/home/alice/notes/sub/", "/home/alice/notes/sub/")]);
    let mut clients = HashMap::new();
    clients.insert("deep".to_string(), 1u32);
    let now = 300 + 180;
    let groups = build_remote_dashboard_groups("work", &read, &roots, now, &clients);
    assert_eq!(
        roots_of(&groups),
        vec![
            "ssh://work/home/alice/notes/sub/".to_string(),
            "ssh://work/home/alice/notes".to_string(),
            "ssh://work/opt/x".to_string(),
            "ssh://work/home/alice/notes-other".to_string(),
        ],
        "by newest activity (300, 200, 60, 10); unmatched → ssh://<host><working folder>"
    );
    assert_eq!(names_in(&groups, "ssh://work/home/alice/notes/sub/"), ["deep"]);
    assert_eq!(names_in(&groups, "ssh://work/home/alice/notes"), ["nopane", "main"], "rows newest first");
    assert_eq!(names_in(&groups, "ssh://work/opt/x"), ["loose-b", "loose-a"]);
    assert_eq!(names_in(&groups, "ssh://work/home/alice/notes-other"), ["sibling"], "/home/alice/notes is not an ancestor of notes-other");

    let notes = groups.iter().find(|g| g.root == "ssh://work/home/alice/notes").unwrap();
    assert_eq!(notes.name, "notes");
    assert_eq!(notes.path, "~/notes", "from the remote's home");
    let main = notes.rows.iter().find(|r| r.name == "main").unwrap();
    assert_eq!(main.id, "$1");
    assert_eq!(main.title.as_deref(), Some("✳ work"), "the active pane's title, control characters dropped");
    assert_eq!(main.folder, ".");
    assert_eq!(main.opened, OpenedWhere::Elsewhere);
    assert_eq!(main.age, format_age(now, 100));
    let nopane = notes.rows.iter().find(|r| r.name == "nopane").unwrap();
    assert_eq!(nopane.folder, ".", "no active pane → the session's own path");
    assert_eq!(nopane.opened, OpenedWhere::None);

    let sub = groups.iter().find(|g| g.root == "ssh://work/home/alice/notes/sub/").unwrap();
    assert_eq!(sub.name, "sub", "a trailing slash names the same folder");
    assert_eq!(sub.path, "~/notes/sub");
    assert_eq!(sub.rows[0].folder, "deeper");
    assert_eq!(sub.rows[0].opened, OpenedWhere::Here, "a Vellis tab on this host holds it (looked up by name)");
    assert_eq!(sub.rows[0].age, "3 min ago");

    let loose = groups.iter().find(|g| g.root == "ssh://work/opt/x").unwrap();
    assert_eq!(loose.name, "x");
    assert_eq!(loose.path, "/opt/x", "outside the remote's home: absolute");
}

#[test]
fn ac98_8_remote_roots_compare_by_components_and_never_match_dot_dot() {
    let read = read_of(Some("/home/a"), vec![info("$1", "s", "/srv/notes/../notes/x", 0, 1), info("$2", "t", "/srv/notes/x", 0, 2)], vec![]);
    let roots = known(&[("ssh://h/srv/notes", "/srv/notes")]);
    let groups = build_remote_dashboard_groups("h", &read, &roots, 2, &HashMap::new());
    assert_eq!(names_in(&groups, "ssh://h/srv/notes"), ["t"]);
    assert!(!names_in(&groups, "ssh://h/srv/notes").contains(&"s"), "a working folder with `..` is never matched");
    let skip = known(&[("ssh://h/srv/other/../notes", "/srv/other/../notes"), ("ssh://h/srv", "/srv")]);
    let groups = build_remote_dashboard_groups("h", &read_of(None, vec![info("$2", "t", "/srv/notes/x", 0, 2)], vec![]), &skip, 2, &HashMap::new());
    assert_eq!(roots_of(&groups), ["ssh://h/srv"], "a known root with `..` is skipped");
    assert_eq!(groups[0].rows[0].folder, "notes/x");
    assert_eq!(groups[0].path, "/srv", "no home known: absolute");
}

#[test]
fn ac98_8_remote_ties_keep_the_first_known_root_and_sort_like_stage_1() {
    let read = read_of(Some("/home/a"), vec![info("$1", "zz", "/w/p", 0, 100), info("$2", "aa", "/w/p", 0, 100), info("$3", "mm", "/w/q", 0, 100)], vec![]);
    let roots = known(&[("ssh://h/w/p/", "/w/p/"), ("ssh://h/w/p", "/w/p"), ("ssh://h/w/q", "/w/q")]);
    let groups = build_remote_dashboard_groups("h", &read, &roots, 100, &HashMap::new());
    let mut want = vec!["ssh://h/w/p/".to_string(), "ssh://h/w/q".to_string()];
    want.sort();
    assert_eq!(roots_of(&groups), want, "the same folder twice → the first; same activity → by the root's string");
    assert_eq!(names_in(&groups, "ssh://h/w/p/"), ["aa", "zz"]);
}

#[test]
fn ac98_8_the_home_folder_itself_reads_tilde_and_the_root_slash_reads_slash() {
    let read = read_of(Some("/home/a"), vec![info("$1", "home", "/home/a", 0, 2), info("$2", "top", "/", 0, 1)], vec![]);
    let groups = build_remote_dashboard_groups("h", &read, &[], 2, &HashMap::new());
    assert_eq!(roots_of(&groups), ["ssh://h/home/a", "ssh://h/"]);
    assert_eq!(groups[0].path, "~");
    assert_eq!(groups[0].name, "a");
    assert_eq!(groups[1].path, "/");
    assert_eq!(groups[1].name, "/");
}

#[test]
fn ac98_8_remote_groups_serialize_like_the_local_ones() {
    let read = read_of(Some("/h"), vec![info("$4", "vellis", "/h/n", 0, 10)], vec![]);
    let groups = build_remote_dashboard_groups("work", &read, &[], 10, &HashMap::new());
    let json = serde_json::to_value(&groups[0]).unwrap();
    let keys: BTreeSet<&str> = json.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["root", "name", "path", "rows"].into_iter().collect());
    let row_keys: BTreeSet<&str> = json["rows"][0].as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(row_keys, ["id", "name", "title", "folder", "opened", "activity", "age"].into_iter().collect());
    assert_eq!(json["root"], "ssh://work/h/n");
}

// ---------------------------------------------------------------------------
// 実機(sshd 無し): 決まったコマンドを /bin/sh -c で偽の tmux に対して動かす
// ---------------------------------------------------------------------------

/// 一時の HOME の `.local/bin` に偽の tmux を置き、`.profile` で PATH の先頭にする(acceptance_issue963.rs と同じ環境の作り方)。
/// `TMUX_TMPDIR` も一時フォルダにして、万一本物の tmux が見つかっても既定のサーバーに届かないようにする。
fn run_listing_with_fake_tmux(home: &Path, fake_tmux: &str) -> String {
    let bin = home.join(".local/bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("tmux"), fake_tmux).unwrap();
    make_executable(&bin.join("tmux"));
    std::fs::write(home.join(".profile"), "PATH=\"$HOME/.local/bin:$PATH\"\nexport PATH\n").unwrap();
    std::fs::write(home.join("sfmt"), LIST_SESSIONS_FORMAT).unwrap();
    std::fs::write(home.join("pfmt"), LIST_PANES_FORMAT).unwrap();
    let sock = home.join("sock");
    std::fs::create_dir_all(&sock).unwrap();
    let mut command = Command::new("/bin/sh");
    command
        .arg("-c")
        .arg(REMOTE_TMUX_COMMAND)
        .env_clear()
        .env("HOME", home)
        .env("ZDOTDIR", home)
        .env("SHELL", "/bin/sh")
        .env("PATH", "/usr/bin:/bin")
        .env("TERM", "dumb")
        .env("TMUX_TMPDIR", &sock)
        .current_dir(home);
    let (_, stdout, _) = run_to_end(command, Duration::from_secs(30));
    stdout
}

const FAKE_TMUX_LISTING: &str = r#"#!/bin/sh
[ "$1" = "-u" ] && shift
case "$1" in
  -V) echo "tmux 3.5a" ;;
  list-sessions)
    [ "$2" = "-F" ] && [ "$3" = "$(cat "$HOME/sfmt")" ] || { echo "unexpected list-sessions arguments" >&2; exit 2; }
    printf '$1\tmain\t%s/app\t1\t1700000000\n' "$HOME"
    printf '$3\tmy work\t%s\t0\t1700000100\n' "$HOME"
    ;;
  list-panes)
    [ "$2" = "-a" ] && [ "$3" = "-F" ] && [ "$4" = "$(cat "$HOME/pfmt")" ] || { echo "unexpected list-panes arguments" >&2; exit 2; }
    printf '$1\t%s/app/src\t1\t1\tvim\n' "$HOME"
    printf '$3\t%s/notes\t1\t1\t\n' "$HOME"
    ;;
  *) echo "the listing must not run: $*" >&2; exit 2 ;;
esac
"#;

const FAKE_TMUX_NO_SERVER: &str = r#"#!/bin/sh
[ "$1" = "-V" ] && { echo "tmux 3.5a"; exit 0; }
echo "no server running on /tmp/tmux-501/default" >&2
exit 1
"#;

#[test]
fn ac98_8_the_command_runs_under_sh_and_its_output_parses() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let stdout = run_listing_with_fake_tmux(&home, FAKE_TMUX_LISTING);
    let read = parse_remote_tmux_output(&stdout).unwrap_or_else(|e| panic!("{e:?}\n--- stdout ---\n{stdout}"));
    let h = home.to_str().unwrap();
    assert_eq!(read.tmux_path.as_deref(), Some(home.join(".local/bin/tmux").to_str().unwrap()), "the tmux found on the login shell's PATH");
    assert_eq!(read.home.as_deref(), Some(h));
    assert_eq!(
        read.sessions,
        vec![info("$1", "main", &format!("{h}/app"), 1, 1_700_000_000), info("$3", "my work", h, 0, 1_700_000_100)],
        "list-sessions with LIST_SESSIONS_FORMAT came through"
    );
    assert_eq!(
        read.panes,
        vec![pane("$1", &format!("{h}/app/src"), "vim", true), pane("$3", &format!("{h}/notes"), "", true)],
        "list-panes -a with LIST_PANES_FORMAT came through"
    );
}

#[test]
fn ac98_8_the_command_reads_no_server_as_no_sessions() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().canonicalize().unwrap();
    let stdout = run_listing_with_fake_tmux(&home, FAKE_TMUX_NO_SERVER);
    let read = parse_remote_tmux_output(&stdout).unwrap_or_else(|e| panic!("no server is not a failure: {e:?}\n--- stdout ---\n{stdout}"));
    assert!(read.tmux_path.is_some(), "tmux is there");
    assert!(read.sessions.is_empty() && read.panes.is_empty(), "no server → no sessions (No tmux sessions.)");
}

// ===========================================================================
// AC-98-9 押したときの起動(契約14・17)
// ===========================================================================

/// `remote_attach_args` の行を、偽の ssh(PATH はそれだけ)で実際に /bin/sh に通し、ssh が受けた引数を返す。
/// 偽の ssh は本物の ssh に届かないよう、行が `exec ssh ` で始まるときだけ動かす。
fn ssh_args_of(args: &[String], dir: &Path) -> Vec<String> {
    assert_eq!(args.len(), 3, "the login shell's arguments: -l -c <line>: {args:?}");
    assert_eq!(&args[..2], ["-l", "-c"], "{args:?}");
    let line = &args[2];
    assert!(line.starts_with("exec ssh "), "the line runs ssh from the login shell's PATH (`exec ssh -t …`): {line}");
    let bin = dir.join("ssh-bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("ssh"), "#!/bin/sh\nprintf '%s\\0' \"$@\" > \"$VL_SSH_ARGS\"\n").unwrap();
    make_executable(&bin.join("ssh"));
    let record = dir.join("ssh-args");
    let _ = std::fs::remove_file(&record);
    let mut command = Command::new("/bin/sh");
    command.arg("-c").arg(line).env_clear().env("PATH", &bin).env("VL_SSH_ARGS", &record);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    assert_eq!(code, Some(0), "the line ran the fake ssh: {stderr}");
    let raw = std::fs::read(&record).expect("the fake ssh recorded its arguments");
    let mut words: Vec<String> = raw.split(|b| *b == 0).map(|w| String::from_utf8(w.to_vec()).unwrap()).collect();
    if words.last().is_some_and(|w| w.is_empty()) {
        words.pop(); // the NUL after the last argument
    }
    words
}

/// ssh の後ろの語をリモートと同じく空白でつなぎ、/bin/sh -c に読ませて、偽の tmux が受けた引数を返す。
fn remote_tmux_args_of(remote_words: &[String], dir: &Path) -> Vec<String> {
    let joined = remote_words.join(" ");
    let record = dir.join("tmux-args");
    let _ = std::fs::remove_file(&record);
    let mut command = Command::new("/bin/sh");
    command.arg("-c").arg(&joined).env_clear().env("PATH", "/usr/bin:/bin").env("VL_TMUX_ARGS", &record);
    let (code, _, stderr) = run_to_end(command, Duration::from_secs(10));
    assert_eq!(code, Some(0), "the remote shell ran the fake tmux: {joined}: {stderr}");
    let raw = std::fs::read(&record).expect("the fake tmux recorded its arguments");
    let mut words: Vec<String> = raw.split(|b| *b == 0).map(|w| String::from_utf8(w.to_vec()).unwrap()).collect();
    if words.last().is_some_and(|w| w.is_empty()) {
        words.pop();
    }
    if words.first().is_some_and(|w| w == "-u") {
        words.remove(0); // -u(UTF-8 で描く)は付けてもよい
    }
    words
}

/// 空白と `'` を含むフォルダに置いた偽の tmux(引数を NUL 区切りで書く)。
fn fake_remote_tmux(dir: &Path) -> String {
    let odd = dir.join("bin dir 'q' $HOME");
    std::fs::create_dir_all(&odd).unwrap();
    let tmux = odd.join("tmux");
    std::fs::write(&tmux, "#!/bin/sh\nprintf '%s\\0' \"$@\" > \"$VL_TMUX_ARGS\"\n").unwrap();
    make_executable(&tmux);
    tmux.to_str().unwrap().to_string()
}

fn split_ssh(ssh: &[String], expected_prefix: &[&str]) -> Vec<String> {
    assert!(ssh.len() > expected_prefix.len(), "ssh got a remote command: {ssh:?}");
    assert_eq!(&ssh[..expected_prefix.len()], expected_prefix, "ssh's options and destination: {ssh:?}");
    ssh[expected_prefix.len()..].to_vec()
}

#[test]
fn ac98_9_the_attach_runs_ssh_t_host_and_tmux_attach_with_the_id_quoted_on_the_remote() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let tmux = fake_remote_tmux(dir.path());

    let args = remote_attach_args("work", &tmux, "$4", false).expect("a registered host, an id, an absolute tmux");
    let ssh = ssh_args_of(&args, dir.path());
    let remote = split_ssh(&ssh, &["-t", "work"]);
    assert!(remote.join(" ").contains("'$4'"), "the id is single-quoted for the remote shell too: {remote:?}");
    assert_eq!(remote_tmux_args_of(&remote, dir.path()), ["attach-session", "-t", "$4"], "the remote shell gives tmux the id as is");

    let args = remote_attach_args("work", &tmux, "$12", true).unwrap();
    let remote = split_ssh(&ssh_args_of(&args, dir.path()), &["-t", "work"]);
    assert_eq!(remote_tmux_args_of(&remote, dir.path()), ["attach-session", "-d", "-t", "$12"], "Open and Detach Others → -d");
}

#[test]
fn ac98_9_a_user_and_a_port_become_ssh_arguments() {
    if !Path::new("/bin/sh").exists() {
        eprintln!("skipped: no /bin/sh");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let tmux = fake_remote_tmux(dir.path());
    for (host, prefix) in [
        ("alice@nas", vec!["-t", "alice@nas"]),
        ("alice@nas:2222", vec!["-t", "-p", "2222", "alice@nas"]),
        ("nas:22", vec!["-t", "-p", "22", "nas"]),
        ("mac-mini.local", vec!["-t", "mac-mini.local"]),
    ] {
        let args = remote_attach_args(host, &tmux, "$1", false).unwrap_or_else(|e| panic!("{host}: {e}"));
        let remote = split_ssh(&ssh_args_of(&args, dir.path()), &prefix);
        assert_eq!(remote_tmux_args_of(&remote, dir.path()), ["attach-session", "-t", "$1"], "{host}");
    }
}

#[test]
fn ac98_9_bad_hosts_ids_and_tmux_paths_are_refused() {
    let tmux = "/usr/bin/tmux";
    for host in ["", "-oProxyCommand=touch", "-p", "-x@host", "a b", "a\nb", "bell\u{7}", "work/x", "a@b@c", "host:0", "host:99999", "*", "h?"] {
        assert!(remote_attach_args(host, tmux, "$1", false).is_err(), "host {host:?} must be refused");
    }
    for id in ["", "$", "4", "$4x", "$4; rm -rf ~", "'$4'", "main"] {
        assert!(remote_attach_args("work", tmux, id, false).is_err(), "session id {id:?} must be refused (an id only)");
    }
    for path in ["", "tmux", "bin/tmux", "/usr/bin/tmux\u{7}", "/usr/bin/tmux\n"] {
        assert!(remote_attach_args("work", path, "$1", false).is_err(), "tmux path {path:?} must be refused");
    }
}

#[test]
fn ac98_9_only_a_registered_and_valid_host_passes() {
    let registered: Vec<String> = ["work", "alice@nas:2222", "-oProxyCommand=touch"].iter().map(|s| s.to_string()).collect();
    assert!(remote_tmux_host_check("work", &registered).is_ok());
    assert!(remote_tmux_host_check("alice@nas:2222", &registered).is_ok());
    assert!(remote_tmux_host_check("other", &registered).is_err(), "not in agents.remoteHosts");
    assert!(remote_tmux_host_check("alice@nas", &registered).is_err(), "the string as registered, not a cousin of it");
    assert!(remote_tmux_host_check("-oProxyCommand=touch", &registered).is_err(), "a host starting with - is never passed, even if written in the settings");
    assert!(remote_tmux_host_check("work", &[]).is_err());
}

// ---------------------------------------------------------------------------
// TmuxState のリモートの控え(契約14 の「開いていればそのタブ」・ローカルの `$4` と取り違えない)
// ---------------------------------------------------------------------------

#[test]
fn ac98_9_remote_tabs_are_kept_apart_from_local_ones() {
    let state = TmuxState::default();
    state.register("main", 3, "$4");
    // 周回3(code-review 追記 3): 控えにリモートのセッションの ID も持つ(名前の変更に付いていくため)。
    state.register_remote("vellis-2", 9, "work", "$1", "main");
    state.register_remote("main", 5, "work", "$1", "main");
    state.register_remote("main", 6, "nas", "$1", "main");

    assert_eq!(state.locate_remote("work", "main"), Some(("main".to_string(), 5)), "the smallest (window, id)");
    assert_eq!(state.locate_remote("nas", "main"), Some(("main".to_string(), 6)), "the same name on another host is another session");
    assert_eq!(state.locate_remote("work", "other"), None);
    assert_eq!(state.locate("$4"), Some(("main".to_string(), 3)), "local lookups are unchanged");
    assert_eq!(state.session_of("main", 5), None, "a remote tab is not a local tmux session (tmux_scroll / tmux_pane_path never touch a local $N for it)");
    assert_eq!(state.clients_by_session().get("$4"), Some(&1), "only the local tab counts for the local $4");
    assert_eq!(state.clients_by_session().len(), 1);

    let work = state.remote_clients_by_name("work");
    assert_eq!(work.get("main"), Some(&2));
    assert_eq!(state.remote_clients_by_name("nas").get("main"), Some(&1));
    assert!(state.remote_clients_by_name("other").is_empty());

    state.forget_terminal("main", 5);
    assert_eq!(state.locate_remote("work", "main"), Some(("vellis-2".to_string(), 9)));
    state.forget_owner("vellis-2");
    assert_eq!(state.locate_remote("work", "main"), None);
    state.retain_terminals(|owner, id| !(owner == "main" && id == 6));
    assert_eq!(state.locate_remote("nas", "main"), None, "retain_terminals drops gone remote tabs too");
    assert_eq!(state.locate("$4"), Some(("main".to_string(), 3)));
}

// ---------------------------------------------------------------------------
// command の配線(走査)— command は足さず、省略できる `host` を足す
// ---------------------------------------------------------------------------

fn remote_rs_code() -> String {
    strip_line_comments(&read_source_or_empty("src/tmux/remote.rs"))
}

#[test]
fn ac98_9_tmux_list_takes_an_optional_host_and_lists_that_machine() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let params = command_params(&code, "tmux_list");
    assert!(params.contains("show_all: bool"), "{params}");
    assert!(squash(&params).contains("roots:Option<Vec<String>>"), "{params}");
    assert!(squash(&params).contains("host:Option<String>"), "tmux_list takes an optional host: {params}");
    let body = fn_body(&code, "tmux_list");
    let text = expanded_body(&code, &[&remote], "tmux_list", 3);
    // 周回3(reviewer の (a)): 1 回の上限 15 秒(REMOTE_RUN_TIMEOUT)は要件94 の run_fixed_command が持つ。host の道がそこを通ること。
    for needle in ["read_remote_hosts(", "remote_tmux_host_check(", "REMOTE_TMUX_COMMAND", "run_fixed_command(", "parse_remote_tmux_output(", "remote_known_roots(", "build_remote_dashboard_groups(", "remote_tmux_phase_of("] {
        assert!(text.contains(needle), "tmux_list with a host reaches `{needle}`");
    }
    let host_at = body.find("host").expect("tmux_list uses `host`");
    let client_at = body.find("client(&window").expect("tmux_list still finds this Mac's tmux for the panel");
    assert!(host_at < client_at, "the host's way is decided before this Mac's tmux is looked for (a Mac without tmux still lists the machines)");
}

#[test]
fn ac98_9_tmux_open_attaches_through_ssh_for_a_host() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let params = command_params(&code, "tmux_open");
    assert!(params.contains("session: String") && params.contains("detach_others: bool"), "{params}");
    assert!(squash(&params).contains("host:Option<String>"), "tmux_open takes an optional host: {params}");
    let text = expanded_body(&code, &[&remote], "tmux_open", 3);
    for needle in ["read_remote_hosts(", "remote_tmux_host_check(", "parse_remote_tmux_output(", "remote_attach_args(", "register_remote(", "exempt_from_busy(", "session_gone_message(", "REMOTE_TMUX_NOT_INSTALLED_MESSAGE"] {
        assert!(text.contains(needle), "tmux_open with a host reaches `{needle}`");
    }
    let body = fn_body(&code, "tmux_open");
    let host_at = body.find("host").expect("tmux_open uses `host`");
    let refuse_at = body.find("TMUX_REMOTE_ROOT_MESSAGE").unwrap_or(usize::MAX);
    assert!(host_at < refuse_at, "an ssh root's window may attach a remote session (the refusal is for a local session only)");
}

#[test]
fn ac98_9_tmux_reveal_finds_a_remote_tab_by_host_and_name() {
    let code = commands_tmux_code();
    let params = command_params(&code, "tmux_reveal");
    assert!(params.contains("session: String"), "{params}");
    assert!(squash(&params).contains("host:Option<String>"), "tmux_reveal takes an optional host: {params}");
    let text = expanded_body(&code, &[], "tmux_reveal", 2);
    assert!(text.contains("locate_remote("), "a remote session's tab is found in TmuxState's remote list");
    assert!(text.contains("TMUX_REVEAL_TAB_EVENT"), "the window holding it is told the same way as for a local tab");
}

/// 申し送り (o): ssh の root の窓の Dashboard からの End Session…(この Mac のセッション)を断らない。
#[test]
fn ac98_9_ending_a_listed_session_does_not_depend_on_the_windows_root() {
    let code = commands_tmux_code();
    let body = fn_body(&code, "tmux_kill_session");
    assert!(!body.contains("TMUX_REMOTE_ROOT_MESSAGE"), "the Dashboard lists This Mac whatever the window's root: {body}");
    assert!(body.contains("end_session("), "still only a listed session, named exactly (要件95 契約11 の 5)");
}

#[test]
fn ac98_9_the_listing_struct_has_home_and_remote_failure() {
    let code = commands_tmux_code();
    let listing = squash(&struct_body(&code, "TmuxListing"));
    assert!(listing.contains("#[serde(skip_serializing_if=\"Option::is_none\")]pubhome:Option<String>"), "{listing}");
    assert!(listing.contains("#[serde(skip_serializing_if=\"Option::is_none\")]pubremote_failure:Option<RemotePhase>"), "{listing}");
}

// ===========================================================================
// 周回3(code-review 追記 3)— リモートのセッションの名前の変更に付いていく
// ===========================================================================
//
// 契約(test-writer 決定 2026-12-10):
// - `TmuxState::register_remote(owner, terminal_id, host, session_id, session_name)`(ID も控える。open_remote は一覧で引いた ID を渡す)
// - `TmuxState::refresh_remote_names(&self, host: &str, sessions: &[TmuxSessionInfo]) -> Vec<(String, String)>`:
//   そのマシンの今の一覧(ID と名前)で控えの名前を直し、変わった (旧, 新) を重ねずに返す。ID が一覧に無い控えは触らない。
//   ほかのマシン・この Mac の控えは触らない
// - `tmux::remote::TMUX_REMOTE_SESSION_RENAMED_EVENT = "tmux_remote_session_renamed"`(TS の `$lib/tmux-panel` の同名の定数と同じ綴り)・
//   payload `TmuxRemoteSessionRenamed { host, from, to }`(要件95 の TMUX_SESSION_RENAMED_EVENT の host 付き)
// - `tmux_list` の host の道は、読めたら `refresh_remote_names(` で控えを直してから `remote_clients_by_name(` で数え(新しい名前に
//   「開いている」が付く)、変わった名前ごとに TMUX_REMOTE_SESSION_RENAMED_EVENT を全窓に出す
// - `open_remote` は `register_remote(` に一覧で引いた ID を渡す

fn info_of(id: &str, name: &str) -> TmuxSessionInfo {
    TmuxSessionInfo { id: id.into(), name: name.into(), path: PathBuf::from("/home/me"), attached: 1, activity: 1 }
}

#[test]
fn ac98_14_the_remote_list_follows_a_renamed_session_by_its_id() {
    let state = TmuxState::default();
    state.register("main", 3, "$1");
    state.register_remote("main", 5, "work", "$1", "a");
    state.register_remote("vellis-2", 7, "work", "$1", "a");
    state.register_remote("main", 6, "nas", "$1", "a");

    // work の $1 が a → b に変わり、新しく作られた a は $9
    let renamed = state.refresh_remote_names("work", &[info_of("$1", "b"), info_of("$9", "a")]);
    assert_eq!(renamed, vec![("a".to_string(), "b".to_string())], "one rename, told once even with two tabs on it");
    assert_eq!(state.locate_remote("work", "b"), Some(("main".to_string(), 5)), "reveal finds the tab by the new name");
    assert_eq!(state.locate_remote("work", "a"), None, "the new session named a ($9) is not the old tab's");
    let clients = state.remote_clients_by_name("work");
    assert_eq!(clients.get("b"), Some(&2), "the Dashboard marks b as open here");
    assert_eq!(clients.get("a"), None);

    // ほかのマシンとこの Mac の控えは触らない
    assert_eq!(state.locate_remote("nas", "a"), Some(("main".to_string(), 6)));
    assert_eq!(state.locate("$1"), Some(("main".to_string(), 3)));

    // 変わっていなければ何も返さない・ID が一覧に無い(サーバーが動き直した)控えは触らない
    assert!(state.refresh_remote_names("work", &[info_of("$1", "b")]).is_empty());
    assert!(state.refresh_remote_names("work", &[info_of("$2", "z")]).is_empty());
    assert_eq!(state.locate_remote("work", "b"), Some(("main".to_string(), 5)));
}

#[test]
fn ac98_14_the_rename_event_carries_the_host() {
    assert_eq!(TMUX_REMOTE_SESSION_RENAMED_EVENT, "tmux_remote_session_renamed");
    let ts = read_repo_or_empty("src/lib/tmux-panel.ts");
    assert_eq!(ts_string_const(&ts, "TMUX_REMOTE_SESSION_RENAMED_EVENT"), TMUX_REMOTE_SESSION_RENAMED_EVENT, "the page listens to the same spelling");
    let payload = TmuxRemoteSessionRenamed { host: "work".into(), from: "a".into(), to: "b".into() };
    assert_eq!(serde_json::to_value(&payload).unwrap(), serde_json::json!({ "host": "work", "from": "a", "to": "b" }));
}

#[test]
fn ac98_14_listing_a_host_fixes_the_names_before_counting_and_tells_the_windows() {
    let code = commands_tmux_code();
    let remote = remote_rs_code();
    let text = expanded_body(&code, &[&remote], "tmux_list", 3);
    let refresh = text.find("refresh_remote_names(").expect("the host's listing fixes the remote tabs' names by id");
    let count = text.find("remote_clients_by_name(").expect("the host's listing counts the remote tabs");
    assert!(refresh < count, "names are fixed before counting (a renamed session is marked open under its new name)");
    assert!(text.contains("TMUX_REMOTE_SESSION_RENAMED_EVENT"), "each rename is told to the windows");
    let open = expanded_body(&code, &[&remote], "tmux_open", 3);
    let at = open.find("register_remote(").expect("tmux_open registers the remote tab");
    let call = &open[at..open[at..].find(')').map(|i| at + i + 1).unwrap_or(open.len())];
    assert!(call.contains("session_id") || call.split(',').count() >= 5, "the id read from the listing is registered too: {call}");
}
