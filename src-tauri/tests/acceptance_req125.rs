//! 要件125(Agents の窓のマシンの見出しから、新しい窓を開く)の受け入れテスト — Rust の側
//! (docs/requirements/req-125.md 契約2・3・5)。
//! 対象= AC-125-2(開く窓を決める純関数)・AC-125-3(command は Agents の窓のラベルだけに通り、文書の窓・印刷の窓・Usage の窓からは断られる=
//! `app_command_allowed` の表と mock の gate。Web から受けるのはマシンの名前だけ=引数の走査)・AC-125-1 の Rust の部分(マシンの名前で呼ぶ新しい command・
//! `generate_handler!` への登録)・AC-125-6(足したコードに要件94 AC-94-12 の禁止の文字列が無い・依存の集合が変わらない)。
//! 画面は src/components/agents/AgentsWindowView.req125.wiring.test.ts・AgentsWindowPage.req125.wiring.test.ts・
//! src/lib/agents/machine-actions.req125.acceptance.test.ts。AC-125-4(実機)はテストにしない(実機のゲートで確かめる)。
//!
//! ここのテストは値の純関数を呼ぶ・ソースを読む・mock の窓(`tauri::test`)を作るだけ。利用者のファイル・ssh・tmux には触れない。プロセスを起こさない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::agent_windows`(`src-tauri/src/agent_windows.rs` に足す)
//! - `pub const AGENTS_NEW_WINDOW_COMMAND: &str = "agents_new_window";`
//! - `pub fn new_window_root(machine: &str, known: &[(String, Option<String>)]) -> Result<Option<String>, String>`(契約2 の 1・2・契約3 の 2)
//!   - `known`= その時の Agents の一覧のリモートのマシン(Machines の登録のホストと、要件124 の登録の無い ssh のホストの見出し)の (名前, ホーム)
//!   - `machine == THIS_MAC`(`agents::table::THIS_MAC`= `This Mac`)→ `Ok(None)`(Command + N と同じ= `create_window(app, None, None, Vec::new(), None)`)
//!   - `known` にある名前 → ホームが `/` で始まれば `Ok(Some("ssh://<名前><ホーム>"))`、無い・空・`/` で始まらなければ `Ok(Some("ssh://<名前>/~"))`
//!     (Dashboard の `sshMachineHomeUri`= src/lib/dashboard-tmux.ts と同じ決まり)
//!   - ほか(一覧に無い名前・空・大文字と小文字の違い・前後の空白)→ `Err(<英語の短い文>)`
//! ### `src-tauri/src/commands/agent_windows.rs`(要件124 のファイルに足す。`#[tauri::command]` は 2 つになる)
//! - `pub async fn agents_new_window(machine: String, window: Window, app: AppHandle, …State…) -> Result<…, String>`
//!   (Web から来る引数は `machine` だけ。root の文字列を受けない=契約3 の 2)
//!   1. 最初の文は `agents_caller(&window)?;`(要件103 の `commands/agent_root.rs` の `agents_caller`。Agents の窓のほかは Err)
//!   2. その時の Agents の一覧(と Machines の登録)から `known` を作り、`new_window_root(` で root を決め直す(登録に無い名前は Err で返す)
//!   3. 今の `create_window(&app, None, <決めた root>, Vec::new(), None)` を呼ぶ(新しい作り方を足さない=契約3 の 3)。`window_manager` のロックを
//!      持ったまま呼ばない(本体で `window_manager.lock()` を取らない)。Agents の窓の常に手前を変えない(`set_always_on_top(` を呼ばない)
//!   - セッションに触れない・窓を探して前に出さない(`emit_to(`・`bring_to_front(`・`window_to_show(`・`agents_open_root(` を呼ばない)。
//!     プロセスを起こさない・ファイルを読み書きしない(契約5 の 1)
//! ### `src-tauri/src/commands/gate.rs`
//! - `AGENTS_WINDOW_COMMANDS` の `"agents_show_root_window"` の直後に `"agents_new_window"`(15 個になる)
//! - `app_command_allowed(label, "agents_new_window")` は Agents の窓のラベルだけ true。文書の窓(`main`・`vellis-<n>`)・印刷の窓(`print-<id>`)・
//!   Usage の窓・ほかのラベルは false(契約3 の 1。ほかの command の通り方は今のまま)
//! ### `src-tauri/src/lib.rs`
//! - 両方の `generate_handler!` に `commands::agent_windows::agents_new_window` を `commands::agent_windows::agents_show_root_window` の直後に 1 つ
//!   (webdriver 版は `__test_list_windows` の前。既定の一覧は `agents_new_window` で終わる。103 / 102)
//!
//! ## 既存のテストの変更(仕様の変更に合わせる変更。根拠= req-125.md 契約3 の 1(新しい command を Agents の窓に足す)。前後の期待は報告に書いた)
//! - `AGENTS_WINDOW_COMMANDS` の全体の並び(acceptance_req94_window.rs・acceptance_req104_window.rs・acceptance_req94_remote_wiring.rs)と数
//!   (acceptance_req103b.rs・acceptance_req124b.rs: 14 → 15)
//! - `generate_handler!` の数(102 / 101 → 103 / 102)と既定の一覧の終わり(acceptance_req103b.rs・acceptance_req104_window.rs・acceptance_req107.rs・
//!   acceptance_req124b.rs ほか)・`commands/agent_windows.rs` の command の数(acceptance_req124b.rs: 1 → 2)
//!
//! ## 赤の源
//! `vellis_lib::agent_windows::new_window_root`・`AGENTS_NEW_WINDOW_COMMAND` が無いのでコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-21)
//! - 純関数は要件124 の `agent_windows.rs` に置いた(Agents の窓の窓まわりの純関数のモジュール。lib.rs に `mod` を足さずに済む)
//! - 契約3 の 2 の「登録に無いマシンの名前は断る」の「登録」は、その時の Agents の一覧のマシン(Machines の登録のホスト+要件124 の登録の無い ssh の
//!   ホストの見出し)とした。契約1 の 4 で、要件124 の見出しにも同じボタンを置くと決めているため(押せるボタンが Err になるのは矛盾)
//! - ホームが `/` で始まらない値(例 `@other.example/x`)は「ホームが分からない」と同じ扱い(`/~`)にした。`ssh://<host>` の後ろにそのまま足すと
//!   ホストの部分が変わり得るため(リモートの `$HOME` は相手のマシンが返す値)。`/` で始まるホームの結果は Dashboard の `sshMachineHomeUri` と同じ
//! - 文書の窓からの呼び出しは、command の最初の文(`agents_caller`。要件124 と同じ)に加えて、gate(`app_command_allowed`)でも断る
//!   (AC-125-3 の「`app_command_allowed` の表」の字面。要件124 の `agents_show_root_window` は gate では文書の窓も通すが、本要件は契約3 の 1 で
//!   「文書の窓・印刷の窓からは断る」を `app_command_allowed` で行うと書いている)
//!
//! ## 見直しの直し(2 回目の test-writer・2026-12-21。根拠= req-125.md 契約2 の 2「分かっていれば ssh://<host><home>」・AC-125-2 の延長)
//! - code-review 指摘1: つながったが一覧を読めなかった回(claude が無い・`claude agents` が無い・失敗・JSON が読めない・セッション数の上限超え)も、
//!   その回の出力の `__VELLIS_HOME__` を New Window の root に使う。公開の形(実装役が守る):
//!   - `vellis_lib::agents::remote::remote_output_home(stdout: &str) -> Option<String>`= 出力の枠が読めれば(`split_remote_output` が Ok になる出力)、
//!     その `home`(`parse_remote_output` が Ok なら `RemoteRead::home` と同じ値)。claude の有無・終了コード・JSON・セッション数に関係しない。
//!     枠が読めない(BEGIN が無い・印の欠け・`REMOTE_OUTPUT_MAX_BYTES` 超え・`__VELLIS_TIMED_OUT__`)・ホームの行の値が空 → None
//!   - `AgentsState::apply_remote_home(&self, host: &str, home: Option<String>)`: Machines の登録のホストなら、Some のときその home を覚える
//!     (New Window の root に使う)。None は今の home を変えない。登録に無いホストは何もしない
//!   - `AgentsState::remote_machines_with_home` を `pub fn` にする(今は pub(crate)。テストから読むため。中身は今のまま)
//!   - 失敗(`apply_remote_result` に Err)は覚えた home を消さない。Ok は今のまま `read.home` で置き換える
//!   - 配線: `agents/remote.rs` のリモートの取り直しで、出力が読めたのに一覧が Err になった回も `remote_output_home(` で home を取り、
//!     `apply_remote_home(` に渡す(`RemoteFailure` の形は変えない=既存のテストに触らない)
//! - security-review 所見1: `new_window_root` は、ホームに制御文字(`char::is_control`)を含む・長さが 4096 バイトを超えるとき、
//!   「ホームが分からない」と同じ(`ssh://<host>/~`)。4096 バイトちょうどは使う
//!
//! ## reviewer の差し戻しの直し(test-writer 4回目・2026-12-21。根拠= req-125.md 契約1 の 4「要件124 の窓だけの ssh の見出し」・契約3 の 2)
//! - 窓だけの ssh の見出しでも New Window が Rust で通ることを固定する。組み立てを純関数に出す(実装役が守る形):
//!   - `vellis_lib::agent_windows::known_machines(registered: &[(String, Option<String>)], groups: &[WindowGroup]) -> Vec<(String, Option<String>)>`:
//!     `registered`(Machines のホストとその home)をその順のまま先に、続いて `groups` のうち `machine` が `THIS_MAC` でなく、
//!     まだ入っていない名前を `(名前, None)` で groups の順に(同じ名前は 1 回だけ。Machines にもある名前は Machines の側の home のまま)
//!   - `AgentsState::remote_machines_with_home` は、Machines の `(host, home)` を作って `known_machines(` を呼ぶだけ(自分で window_groups を回さない)

use std::collections::BTreeSet;
use std::path::PathBuf;

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

// 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1 の 1): new_window_root → new_window_machine(リモートは root なし・マシンに結びつく)。
use vellis_lib::agent_windows::{known_machines, new_window_machine, WindowGroup, AGENTS_NEW_WINDOW_COMMAND};
use vellis_lib::window::manager::DashboardMachine;
use vellis_lib::agents::table::THIS_MAC;
use vellis_lib::agents::remote::{
    parse_remote_output, remote_output_home, RemoteFailure, REMOTE_MARK_AGENTS_BEGIN, REMOTE_MARK_AGENTS_END, REMOTE_MARK_BEGIN,
    REMOTE_MARK_CLAUDE, REMOTE_MARK_END, REMOTE_MARK_HOME, REMOTE_MARK_PS_BEGIN, REMOTE_MARK_PS_END, REMOTE_MARK_SEARCHED,
    REMOTE_MARK_STDERR_BEGIN, REMOTE_MARK_STDERR_END, REMOTE_MARK_VERSION,
};
use vellis_lib::agents::{is_agents_window, AgentsState, AGENTS_WINDOW_LABEL, REMOTE_MAX_SESSIONS, REMOTE_OUTPUT_MAX_BYTES};
use vellis_lib::commands::gate::{app_command_allowed, gated, AGENTS_WINDOW_COMMANDS, COMMAND_NOT_ALLOWED_PREFIX, USAGE_WINDOW_COMMANDS};

const COMMAND: &str = "agents_new_window";
const COMMANDS_FILE: &str = "src/commands/agent_windows.rs";
const PURE_FILE: &str = "src/agent_windows.rs";
const CARGO_TOML: &str = include_str!("../Cargo.toml");
const PACKAGE_JSON: &str = include_str!("../../package.json");

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req124b.rs と同じ流儀)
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

fn must_exist(rel: &str) -> String {
    let code = code_of(rel);
    assert!(!code.trim().is_empty(), "{rel} must exist (要件124・125)");
    code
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

fn fn_params_open(code: &str, name: &str) -> usize {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"));
    code[at..].find('(').expect("fn must take parameters") + at
}

fn has_fn(code: &str, name: &str) -> bool {
    code.contains(&format!("fn {name}(")) || code.contains(&format!("fn {name}<"))
}

fn fn_params(code: &str, name: &str) -> String {
    let open = fn_params_open(code, name);
    code[open + 1..matching_close(code, open)].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn fn_return(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    squash(code[params_close + 1..open].trim().trim_start_matches("->"))
}

fn split_top_level(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut cur = String::new();
    for c in text.chars() {
        match c {
            '<' | '(' | '[' | '{' => {
                depth += 1;
                cur.push(c);
            }
            '>' | ')' | ']' | '}' => {
                depth -= 1;
                cur.push(c);
            }
            ',' if depth == 0 => {
                out.push(cur.trim().to_string());
                cur.clear();
            }
            _ => cur.push(c),
        }
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数の (名前, 型)。
fn page_params(params: &str) -> Vec<(String, String)> {
    split_top_level(params)
        .into_iter()
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (name, ty) = p.split_once(':').unwrap_or((p.as_str(), ""));
            (name.trim().trim_start_matches("mut ").to_string(), squash(ty))
        })
        .filter(|(_, ty)| !(ty.starts_with("Window") || ty.starts_with("State<") || ty.starts_with("AppHandle") || ty.starts_with("tauri::")))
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

/// 語として `name(` を呼んでいるか(`agents_caller(` は `caller(` の呼び出しに数えない)。
fn calls(text: &str, name: &str) -> bool {
    text.match_indices(&format!("{name}("))
        .any(|(i, _)| !text[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_'))
}

fn local_fn_names(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    for (at, _) in code.match_indices("fn ") {
        if code[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let name: String = code[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
        if !name.is_empty() {
            out.push(name);
        }
    }
    out
}

/// `region` がじかに `needle` を含むか、`region` から呼ぶこのファイルの関数(1 段)の本体が含む。
fn reaches(code: &str, region: &str, needle: &str) -> bool {
    region.contains(needle)
        || local_fn_names(code)
            .iter()
            .any(|name| calls(region, name) && fn_body(code, name).contains(needle))
}

fn invoke_request(cmd: &str, body: serde_json::Value) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "http://tauri.localhost".parse().unwrap(),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    }
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF)
}

fn string_literals(code: &str) -> Vec<String> {
    let mut out = Vec::new();
    let bytes = code.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'"' && (i == 0 || bytes[i - 1] != b'\\') {
            let mut j = i + 1;
            while j < bytes.len() && !(bytes[j] == b'"' && bytes[j - 1] != b'\\') {
                j += 1;
            }
            if j < bytes.len() {
                out.push(code[i + 1..j].to_string());
            }
            i = j + 1;
        } else {
            i += 1;
        }
    }
    out
}

fn commands_code() -> String {
    must_exist(COMMANDS_FILE)
}

fn new_window_body() -> String {
    fn_body(&commands_code(), COMMAND)
}

/// 要件129 で足した(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1 の 1): リモートのマシンの New Window の答え= そのマシンに結びつく
/// root の無い窓(ホストと、使えるホーム)。要件125 の `ssh://<host><home>`・`ssh://<host>/~` の期待は、それぞれ home が Some・None の結びつきに改めた。
fn dm(host: &str, home: Option<&str>) -> DashboardMachine {
    DashboardMachine { host: host.to_string(), home: home.map(str::to_string) }
}

fn known(entries: &[(&str, Option<&str>)]) -> Vec<(String, Option<String>)> {
    entries.iter().map(|(name, home)| (name.to_string(), home.map(str::to_string))).collect()
}

/// Machines の登録の 3 台(ホームが分かる・分からない・user@host:port)と、要件124 の登録の無い ssh のホストの見出し。
fn the_list() -> Vec<(String, Option<String>)> {
    known(&[
        ("mac-mini", Some("/Users/me")),
        ("build-box", None),
        ("me@gpu.example:2222", Some("/home/me")),
        ("site-host", Some("/srv/home/deploy")),
    ])
}

// ---------------------------------------------------------------------------
// AC-125-2 — 開く窓を決める純関数(契約2 の 1・2・契約3 の 2)
// ---------------------------------------------------------------------------

/// 1. This Mac → root なし(Command + N と同じ引数)。一覧が空でも、リモートのマシンがあっても同じ。
#[test]
fn ac125_2_this_mac_opens_a_window_without_a_root() {
    assert_eq!(THIS_MAC, "This Mac");
    assert_eq!(new_window_machine(THIS_MAC, &the_list()), Ok(None), "This Mac: the window of Command + N (no root)");
    assert_eq!(new_window_machine("This Mac", &[]), Ok(None), "This Mac needs no entry in the list");
}

/// 2. リモート → ホームが分かれば `ssh://<host><home>`。
/// 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1 の 1): 前= `Ok(Some("ssh://<host><home>"))`・後= root なし・
/// そのマシンに結びつく `Ok(Some(DashboardMachine { host, home: Some(<home>) }))`。
#[test]
fn ac125_2_a_remote_machine_with_a_known_home_opens_its_home() {
    let list = the_list();
    assert_eq!(new_window_machine("mac-mini", &list), Ok(Some(dm("mac-mini", Some("/Users/me")))));
    assert_eq!(new_window_machine("me@gpu.example:2222", &list), Ok(Some(dm("me@gpu.example:2222", Some("/home/me")))), "the host as written in Machines (user@host:port)");
    assert_eq!(new_window_machine("site-host", &list), Ok(Some(dm("site-host", Some("/srv/home/deploy")))), "a host not in Machines (要件124 の見出し) the same way");
    // ホームの `/` もそのまま(要件125 は `ssh://mac-mini/`)
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some("/"))])), Ok(Some(dm("mac-mini", Some("/")))));
}

/// 3. リモート → ホームが分からなければ `ssh://<host>/~`(無い・空)。
/// 要件129 で改めた(同上): 前= `Ok(Some("ssh://<host>/~"))`・後= `Ok(Some(DashboardMachine { host, home: None }))`。
#[test]
fn ac125_2_a_remote_machine_without_a_home_opens_tilde() {
    let list = the_list();
    assert_eq!(new_window_machine("build-box", &list), Ok(Some(dm("build-box", None))));
    assert_eq!(new_window_machine("build-box", &known(&[("build-box", Some(""))])), Ok(Some(dm("build-box", None))), "an empty home is no home (Dashboard: `home ? … : …/~`)");
}

/// 4. ホームが `/` で始まらない値は分からないのと同じ(ホストの部分を変えさせない。判断の記録)。
/// 要件129 で改めた(同上): 前= `ssh://mac-mini/~`・後= home: None の結びつき。
#[test]
fn ac125_2_a_home_that_is_not_an_absolute_path_cannot_change_the_host() {
    for home in ["@other.example/x", "~", "home/me", ":2222/etc", ".evil/x"] {
        let root = new_window_machine("mac-mini", &known(&[("mac-mini", Some(home))]));
        assert_eq!(root, Ok(Some(dm("mac-mini", None))), "home {home:?} is not a path: the home is not known");
    }
}

/// 5. 一覧に無いマシンの名前 → 断る(Err)。名前はそのまま比べる(大文字と小文字・前後の空白・部分一致を同じにしない)。
#[test]
fn ac125_2_a_name_not_in_the_list_is_refused() {
    let list = the_list();
    for name in ["", "unknown-host", "Mac-Mini", "mac-mini ", " mac-mini", "mac", "mac-mini.local", "gpu.example", "this mac", "This Mac ", "ssh://mac-mini/~", "/Users/me"] {
        let answer = new_window_machine(name, &list);
        let err = answer.clone().expect_err(&format!("{name:?} is not a machine of the list: {answer:?}"));
        assert!(!err.trim().is_empty(), "{name:?}: the refusal says why");
        assert!(!err.chars().any(is_cjk), "{name:?}: the refusal is English: {err:?}");
    }
    assert!(new_window_machine("mac-mini", &[]).is_err(), "an empty list knows no remote machine");
}

/// 6. 同じ一覧で何度呼んでも同じ答え・一覧を変えない(純関数)。
#[test]
fn ac125_2_the_function_is_pure() {
    let list = the_list();
    let before = list.clone();
    for _ in 0..3 {
        assert_eq!(new_window_machine("mac-mini", &list), Ok(Some(dm("mac-mini", Some("/Users/me")))));
        assert_eq!(new_window_machine(THIS_MAC, &list), Ok(None));
    }
    assert_eq!(list, before);
}

/// 7a. security-review 所見1: 制御文字を含むホーム・4096 バイトを超えるホームは「分からない」と同じ(`/~`)。4096 バイトちょうどは使う。
/// 要件129 で改めた(同上): 前= `ssh://mac-mini/~`・`ssh://mac-mini<home>`・後= home: None・home: Some(<home>) の結びつき。
#[test]
fn ac125_2_a_home_with_control_characters_or_too_long_is_not_used() {
    for home in ["/home/me\u{7}", "/home/\u{1b}[31mme", "/home/me\tx", "/home/me\rx", "/home/me\nx", "/home/\u{0}me", "/home/me\u{85}", "/home/me\u{7f}"] {
        assert_eq!(
            new_window_machine("mac-mini", &known(&[("mac-mini", Some(home))])),
            Ok(Some(dm("mac-mini", None))),
            "a home with a control character ({home:?}) is not used"
        );
    }
    let exactly = format!("/{}", "a".repeat(4095));
    assert_eq!(exactly.len(), 4096);
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(exactly.as_str()))])), Ok(Some(dm("mac-mini", Some(exactly.as_str())))), "4096 bytes is used");
    let over = format!("/{}", "a".repeat(4096));
    assert_eq!(over.len(), 4097);
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(over.as_str()))])), Ok(Some(dm("mac-mini", None))), "over 4096 bytes is not used");
    // バイトで数える(文字数でない): 3 バイトの文字で 4096 バイトを超える
    let wide = format!("/{}", "あ".repeat(1366));
    assert!(wide.len() > 4096 && wide.chars().count() < 4096);
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(wide.as_str()))])), Ok(Some(dm("mac-mini", None))), "the limit is in bytes");
    // ふつうの日本語のホームは使う(制御文字でない)
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some("/Users/由谷"))])), Ok(Some(dm("mac-mini", Some("/Users/由谷")))));
}

// ---------------------------------------------------------------------------
// AC-125-2 の延長 — 一覧を読めなかった回のホーム(code-review 指摘1・契約2 の 2)
// ---------------------------------------------------------------------------

const SEARCHED: &str = "/usr/local/bin:/usr/bin:/bin:/home/x/.local/bin";
const PS_SMALL: &str = "    1     0 systemd         /sbin/init\n  100     1 bash            -bash\n  200   100 claude          claude\n";

fn remote_output(claude: &str, home: &str, version: &str, agents: &str, exit: &str, stderr: &str) -> String {
    format!(
        "{REMOTE_MARK_BEGIN}\n{REMOTE_MARK_CLAUDE} {claude}\n{REMOTE_MARK_SEARCHED} {SEARCHED}\n{REMOTE_MARK_HOME} {home}\n{REMOTE_MARK_VERSION} {version}\n\
         {REMOTE_MARK_AGENTS_BEGIN}\n{agents}\n{REMOTE_MARK_AGENTS_END} {exit}\n{REMOTE_MARK_STDERR_BEGIN}\n{stderr}\n{REMOTE_MARK_STDERR_END}\n\
         {REMOTE_MARK_PS_BEGIN}\n{PS_SMALL}\n{REMOTE_MARK_PS_END}\n{REMOTE_MARK_END}\n"
    )
}

fn many_sessions(n: usize) -> String {
    let items: Vec<String> = (0..n).map(|i| format!(r#"{{"id": "s{i}", "pid": {}, "cwd": "/home/x", "kind": "interactive", "status": "idle"}}"#, 100 + i)).collect();
    format!("[{}]", items.join(","))
}

/// 一覧を読めない回の出力(どれも `parse_remote_output` は Err)と、そのときの失敗の種類。
fn unreadable_runs(home: &str) -> Vec<(&'static str, String)> {
    let claude = "/home/x/.local/bin/claude";
    vec![
        ("ClaudeNotFound", remote_output("", home, "", "", "-", "")),
        ("NoAgentsCommand", remote_output(claude, home, "2.1.100 (Claude Code)", "", "1", "error: unknown command 'agents'")),
        ("Failed", remote_output(claude, home, "2.1.337", "", "2", "boom: something else")),
        ("Failed (no exit code)", remote_output(claude, home, "", "", "-", "")),
        ("Unreadable (JSON)", remote_output(claude, home, "", "not json at all", "0", "")),
        ("Unreadable (too many sessions)", remote_output(claude, home, "", &many_sessions(REMOTE_MAX_SESSIONS + 1), "0", "")),
    ]
}

/// 8a. 出力のホームは、一覧を読めたかどうかに関係なく取り出せる(claude が無い・agents が無い・失敗・JSON が読めない・上限超え)。
#[test]
fn ac125_2_the_home_of_a_run_is_read_even_when_its_list_is_not() {
    for (what, out) in unreadable_runs("/home/x") {
        assert!(parse_remote_output(&out).is_err(), "{what}: the list is not read");
        assert_eq!(remote_output_home(&out), Some("/home/x".to_string()), "{what}: the home the run printed is still read");
    }
    // 一覧を読めた回は RemoteRead::home と同じ値
    let ok = remote_output("/home/x/.local/bin/claude", "/home/x", "", "[]", "0", "");
    let read = parse_remote_output(&ok).expect("a good run");
    assert_eq!(remote_output_home(&ok), read.home);
    assert_eq!(remote_output_home(&ok), Some("/home/x".to_string()));
    // 前後の空白は落とす(ほかの印と同じ)
    assert_eq!(remote_output_home(&remote_output("", "  /home/y  ", "", "", "-", "")), Some("/home/y".to_string()));
}

/// 8b. 枠が読めない出力・ホームの行が空の出力からは取り出さない(None)。
#[test]
fn ac125_2_no_home_is_read_from_an_output_without_its_frame_or_value() {
    let ok = remote_output("/home/x/.local/bin/claude", "/home/x", "", "[]", "0", "");
    assert_eq!(remote_output_home(""), None);
    assert_eq!(remote_output_home("just a banner\n"), None);
    assert_eq!(remote_output_home(&format!("{REMOTE_MARK_HOME} /home/x\n")), None, "a home line without the start mark is not the run's");
    for missing in [REMOTE_MARK_BEGIN, REMOTE_MARK_END, REMOTE_MARK_AGENTS_BEGIN, REMOTE_MARK_AGENTS_END, REMOTE_MARK_STDERR_BEGIN, REMOTE_MARK_PS_BEGIN, REMOTE_MARK_PS_END] {
        assert_eq!(remote_output_home(&ok.replacen(missing, "__GONE__", 1)), None, "without {missing}: the frame is not read");
    }
    let padding = "x".repeat(REMOTE_OUTPUT_MAX_BYTES - ok.len() + 1);
    let over = format!("{padding}{ok}");
    assert!(over.len() > REMOTE_OUTPUT_MAX_BYTES);
    assert_eq!(remote_output_home(&over), None, "an output over the limit is thrown away whole");
    assert_eq!(remote_output_home(&remote_output("", "", "", "", "-", "")), None, "an empty home line is no home");
    // 前の行の印がホームの印に見えても(印の後ろに空白が無い)ホームにしない
    let lookalike = ok.replacen(&format!("{REMOTE_MARK_HOME} /home/x"), &format!("{REMOTE_MARK_HOME}X /home/x"), 1);
    assert_eq!(remote_output_home(&lookalike), None, "`__VELLIS_HOME__X` is not the mark");
}

fn two_hosts() -> AgentsState {
    let state = AgentsState::default();
    state.set_remote_hosts(&["mac-mini".to_string(), "gpu-1".to_string()]);
    state
}

fn home_of(state: &AgentsState, host: &str) -> Option<Option<String>> {
    state.remote_machines_with_home().into_iter().find(|(name, _)| name == host).map(|(_, home)| home)
}

/// 9a. 読めなかった回のホームを覚え、New Window の root が `ssh://<host><home>` になる(Can't read sessions のマシンでも開ける root)。
/// 要件129 で改めた(同上): 前= root `ssh://mac-mini/home/x`・後= 結びつきの home が `/home/x`(シートがそこから始まる)。
#[test]
fn ac125_2_a_host_whose_list_cannot_be_read_still_opens_its_home() {
    for (what, out) in unreadable_runs("/home/x") {
        let state = two_hosts();
        assert_eq!(home_of(&state, "mac-mini"), Some(None), "{what}: nothing read yet");
        let result = parse_remote_output(&out);
        assert!(result.is_err());
        state.apply_remote_result("mac-mini", result);
        state.apply_remote_home("mac-mini", remote_output_home(&out));
        assert_eq!(home_of(&state, "mac-mini"), Some(Some("/home/x".to_string())), "{what}: the home is kept for New Window");
        let known = state.remote_machines_with_home();
        assert_eq!(new_window_machine("mac-mini", &known), Ok(Some(dm("mac-mini", Some("/home/x")))), "{what}: New Window opens the home, not /~");
        assert_eq!(home_of(&state, "gpu-1"), Some(None), "{what}: the other host is not touched");
    }
}

/// 9b. 順番に関係しない・失敗は覚えたホームを消さない・None は今のホームを変えない・登録に無いホストは何もしない。
#[test]
fn ac125_2_a_failure_keeps_the_home_already_known() {
    // a good run, then a run that could not connect: the home stays
    let state = two_hosts();
    let ok = remote_output("/home/x/.local/bin/claude", "/home/y", "", "[]", "0", "");
    state.apply_remote_result("mac-mini", parse_remote_output(&ok));
    assert_eq!(home_of(&state, "mac-mini"), Some(Some("/home/y".to_string())), "a good run tells the home (as before)");
    state.apply_remote_result("mac-mini", Err(RemoteFailure::ConnectTimedOut));
    state.apply_remote_home("mac-mini", None);
    assert_eq!(home_of(&state, "mac-mini"), Some(Some("/home/y".to_string())), "a failure without a home keeps the home");

    // the home first, then the failure of the same run: the failure does not clear it
    let state = two_hosts();
    let out = remote_output("", "/home/x", "", "", "-", "");
    state.apply_remote_home("mac-mini", remote_output_home(&out));
    state.apply_remote_result("mac-mini", parse_remote_output(&out));
    assert_eq!(home_of(&state, "mac-mini"), Some(Some("/home/x".to_string())), "apply_remote_result(Err) does not clear the home");

    // a later run that reads the list tells the home again (as before)
    let ok = remote_output("/home/x/.local/bin/claude", "/home/z", "", "[]", "0", "");
    state.apply_remote_result("mac-mini", parse_remote_output(&ok));
    assert_eq!(home_of(&state, "mac-mini"), Some(Some("/home/z".to_string())));

    // a host not in Machines: nothing
    let state = two_hosts();
    state.apply_remote_home("build-box", Some("/home/b".to_string()));
    assert_eq!(home_of(&state, "build-box"), None, "a host not in Machines is not added");
    assert_eq!(state.remote_machines_with_home().len(), 2);

    // a host taken out of Machines forgets its home (as before)
    let state = two_hosts();
    state.apply_remote_home("mac-mini", Some("/home/x".to_string()));
    state.set_remote_hosts(&["gpu-1".to_string()]);
    state.set_remote_hosts(&["gpu-1".to_string(), "mac-mini".to_string()]);
    assert_eq!(home_of(&state, "mac-mini"), Some(None), "taken out and put back: read again");
}

/// 9c. 配線: リモートの取り直しは、一覧が Err の回も出力のホームを `remote_output_home(` で取り、`apply_remote_home(` に渡す。
///     `RemoteFailure` の形は変えない(既存のテストの値の比べ方を変えない)。
#[test]
fn ac125_2_the_remote_poll_hands_over_the_home_of_every_readable_run() {
    let remote = must_exist("src/agents/remote.rs");
    assert!(remote.contains("pub fn remote_output_home("), "agents/remote.rs defines pub fn remote_output_home(");
    // 取り直し(`host_loop`・`run_once`)が出力から home を取り、`host_loop` が AgentsState に渡す
    let poll = format!("{}\n{}", fn_body(&remote, "host_loop"), fn_body(&remote, "run_once"));
    assert!(calls(&poll, "remote_output_home"), "the remote poll (host_loop / run_once) calls remote_output_home( on the run's output");
    let host_loop = fn_body(&remote, "host_loop");
    assert!(calls(&host_loop, "apply_remote_home"), "host_loop hands the home to AgentsState::apply_remote_home");
    assert!(calls(&host_loop, "apply_remote_result"), "the list still goes through apply_remote_result (as before)");
    // RemoteFailure の形はそのまま(変種と欄)
    let enum_open = remote.find("pub enum RemoteFailure").expect("RemoteFailure");
    let open = remote[enum_open..].find('{').unwrap() + enum_open;
    let body = squash(&remote[open..=matching_close(&remote, open)]);
    for variant in ["ConnectTimedOut,", "AuthFailed,", "HostKeyFailed,", "Unreachable(String),", "TimedOut,", "ClaudeNotFound{searched:String},", "NoAgentsCommand{version:Option<String>},", "Failed{exit_code:Option<i32>,stderr_first_line:String},", "Unreadable(String),"] {
        assert!(body.contains(variant), "RemoteFailure keeps {variant}: {body}");
    }
    let state = must_exist("src/agents/state.rs");
    assert!(state.contains("pub fn apply_remote_home("), "agents/state.rs defines pub fn apply_remote_home(");
    assert!(state.contains("pub fn remote_machines_with_home("), "remote_machines_with_home is pub (read by the tests)");
    // 新しい読み書き・プロセスは無い(出力の文字列とメモリだけ)
    let home_fn = fn_body(&remote, "remote_output_home");
    for needle in ["std::fs", "fs::", "Command::new(", "read_to_string(", "env::var", "home_dir("] {
        assert!(!home_fn.contains(needle), "remote_output_home reads the output only: {needle:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-125-2 の延長 — 窓だけの ssh の見出し(契約1 の 4・契約3 の 2。reviewer の差し戻し)
// ---------------------------------------------------------------------------

fn group(label: &str, machine: &str, root: &str) -> WindowGroup {
    WindowGroup { label: label.to_string(), machine: machine.to_string(), root: root.to_string() }
}

fn owned(entries: &[(&str, Option<&str>)]) -> Vec<(String, Option<String>)> {
    known(entries)
}

/// 10a. ① Machines に無い ssh の窓のホストが (名前, None) で入り、New Window は `ssh://<名前>/~`。
/// 要件129 で改めた(同上): 前= `ssh://<名前>/~`・後= home: None の結びつき。
#[test]
fn ac125_2_a_host_with_only_windows_is_known_without_a_home() {
    let registered = owned(&[("mac-mini", Some("/Users/me"))]);
    let groups = vec![group("vellis-2", "build-box", "/srv/app")];
    let list = known_machines(&registered, &groups);
    assert_eq!(list, owned(&[("mac-mini", Some("/Users/me")), ("build-box", None)]), "Machines first, then the window-only host with no home");
    assert_eq!(new_window_machine("build-box", &list), Ok(Some(dm("build-box", None))), "a window-only host opens /~");
    assert_eq!(new_window_machine("mac-mini", &list), Ok(Some(dm("mac-mini", Some("/Users/me")))));
    // authority の形(user@host:port)のまま名前になる
    let list = known_machines(&[], &[group("vellis-3", "me@nas:2222", "/home/me/x")]);
    assert_eq!(list, owned(&[("me@nas:2222", None)]));
    assert_eq!(new_window_machine("me@nas:2222", &list), Ok(Some(dm("me@nas:2222", None))));
}

/// 10b. ② This Mac の窓の組は足さない(This Mac は一覧の外で `Ok(None)`)。
#[test]
fn ac125_2_this_mac_windows_are_not_added() {
    let registered = owned(&[("mac-mini", None)]);
    let groups = vec![group("main", THIS_MAC, "/Users/me/repo"), group("vellis-1", THIS_MAC, "/Users/me/other")];
    let list = known_machines(&registered, &groups);
    assert_eq!(list, owned(&[("mac-mini", None)]), "no This Mac entry");
    assert!(!list.iter().any(|(name, _)| name == THIS_MAC));
    assert_eq!(new_window_machine(THIS_MAC, &list), Ok(None));
    assert_eq!(known_machines(&[], &groups), Vec::<(String, Option<String>)>::new(), "only This Mac windows → empty");
}

/// 10c. ③ Machines にもあるホストは 1 回だけ・home は Machines の側。窓だけのホストも窓の数によらず 1 回、groups の順。
#[test]
fn ac125_2_a_host_is_listed_once_with_the_home_of_machines() {
    let registered = owned(&[("mac-mini", Some("/Users/me")), ("gpu-1", None)]);
    let groups = vec![
        group("vellis-1", "build-box", "/srv/a"),
        group("vellis-2", "mac-mini", "/Users/me/repo"),
        group("vellis-3", THIS_MAC, "/Users/me/x"),
        group("vellis-4", "build-box", "/srv/b"),
        group("vellis-5", "gpu-1", "/home/g"),
        group("vellis-6", "nas", "/volume1"),
    ];
    let list = known_machines(&registered, &groups);
    assert_eq!(
        list,
        owned(&[("mac-mini", Some("/Users/me")), ("gpu-1", None), ("build-box", None), ("nas", None)]),
        "Machines in their order (homes kept), then each window-only host once in the windows' order"
    );
    assert_eq!(new_window_machine("mac-mini", &list), Ok(Some(dm("mac-mini", Some("/Users/me")))), "the home of Machines, not the window's root");
    // 入力を変えない・同じ入力に同じ答え(純関数)
    assert_eq!(known_machines(&registered, &groups), list);
    assert_eq!(known_machines(&registered, &[]), registered, "no windows → Machines as they are");
}

/// 10d. ④ 窓が無くなれば(groups から消えれば)、その名前は New Window が Err。
#[test]
fn ac125_2_a_host_whose_windows_are_gone_is_refused() {
    let registered = owned(&[("mac-mini", None)]);
    let with = known_machines(&registered, &[group("vellis-2", "build-box", "/srv/app")]);
    assert!(new_window_machine("build-box", &with).is_ok());
    let without = known_machines(&registered, &[]);
    let refused = new_window_machine("build-box", &without);
    assert!(refused.is_err(), "the window-only host is gone with its windows: {refused:?}");
    assert!(refused.unwrap_err().is_ascii(), "English message");
    // This Mac の窓だけが残っても同じ
    let only_local = known_machines(&registered, &[group("main", THIS_MAC, "/Users/me/repo")]);
    assert!(new_window_machine("build-box", &only_local).is_err());
}

/// 10e. ⑤ 配線: `remote_machines_with_home` は `known_machines(` を通る(自分で window_groups を回して足さない)。`known_machines` は純関数。
#[test]
fn ac125_2_remote_machines_with_home_goes_through_known_machines() {
    let pure = must_exist(PURE_FILE);
    assert!(pure.contains("pub fn known_machines("), "{PURE_FILE} defines pub fn known_machines(");
    let body = fn_body(&pure, "known_machines");
    for needle in ["std::fs", "fs::", "Command::new(", "env::var", "lock()", "AppHandle", "Window", "now_ms(", "SystemTime"] {
        assert!(!body.contains(needle), "known_machines is pure: {needle:?}");
    }
    assert!(body.contains("THIS_MAC"), "known_machines leaves out This Mac by THIS_MAC");

    let state = must_exist("src/agents/state.rs");
    let with_home = fn_body(&state, "remote_machines_with_home");
    assert!(calls(&with_home, "known_machines"), "remote_machines_with_home calls known_machines(: {with_home}");
    assert!(with_home.contains("window_groups"), "it hands the window groups of the list to known_machines");
    assert!(!with_home.contains("THIS_MAC"), "the This Mac rule lives in known_machines only");
    assert!(!with_home.contains(".push("), "no entries are added outside known_machines");
}

// ---------------------------------------------------------------------------
// AC-125-3 — command と権限(契約3 の 1・2)
// ---------------------------------------------------------------------------

/// 7. 名前の定数と gate の一覧: `agents_new_window` は Agents の窓の一覧に 1 回(`agents_show_root_window` の直後)。15 個。
#[test]
fn ac125_3_the_agents_window_lists_the_new_command_once() {
    assert_eq!(AGENTS_NEW_WINDOW_COMMAND, COMMAND);
    assert_eq!(AGENTS_WINDOW_COMMANDS.iter().filter(|c| **c == COMMAND).count(), 1, "{COMMAND} is listed once");
    let at = AGENTS_WINDOW_COMMANDS.iter().position(|c| *c == COMMAND).unwrap();
    assert_eq!(AGENTS_WINDOW_COMMANDS.get(at.wrapping_sub(1)), Some(&"agents_show_root_window"), "it follows 要件124's agents_show_root_window");
    assert_eq!(AGENTS_WINDOW_COMMANDS.len(), 15, "14 (要件94・103・104・110・116・124) + 1 (要件125) — nothing else is opened to the Agents window");
    assert!(!USAGE_WINDOW_COMMANDS.contains(&COMMAND));
    let gate = code_of("src/commands/gate.rs");
    assert!(gate.matches(&format!("\"{COMMAND}\"")).count() >= 1, "gate.rs names \"{COMMAND}\"");
}

/// 8. `app_command_allowed` の表: Agents の窓のラベルだけが通る。文書の窓・印刷の窓・Usage の窓・ほかのラベルは断られる。
#[test]
fn ac125_3_app_command_allowed_lets_only_the_agents_window_call_it() {
    assert!(app_command_allowed(AGENTS_WINDOW_LABEL, COMMAND), "the Agents window may call {COMMAND}");
    assert!(app_command_allowed("agents", COMMAND));
    for label in ["main", "vellis-1", "vellis-2", "vellis-42", "print-1", "print-abc", "usage", "web-1", "Agents", "agents-2", ""] {
        assert!(!is_agents_window(label), "{label:?} is not the Agents window");
        assert!(!app_command_allowed(label, COMMAND), "{label:?} may not call {COMMAND} (契約3 の 1: 文書の窓・印刷の窓からは断る)");
    }
    for similar in ["agents_new_windows", "agents_new", "agent_new_window", "agents_new_window ", "new_window_agents"] {
        assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, similar), "{similar:?} is not opened to the Agents window");
    }
    // ほかの command の通り方は今のまま(文書の窓は今までどおり・Agents の窓は今までの一覧)
    for label in ["main", "vellis-1", "vellis-42"] {
        for cmd in ["new_window", "open_document", "set_root", "agents_show_root_window", "agents_snapshot", "terminal_spawn", "get_theme"] {
            assert!(app_command_allowed(label, cmd), "{label}: {cmd} is allowed as before");
        }
    }
    assert!(app_command_allowed("print-1", "print_html"), "a print window as before");
    assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, "new_window"), "the document windows' New Window is still not the Agents window's");
    assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, "agent_root_pending"));
    for cmd in USAGE_WINDOW_COMMANDS {
        assert!(app_command_allowed("usage", cmd), "the Usage window as before: {cmd}");
    }
}

// mock の gate で通る・通らないを見るための、同じ名前の probe(本物の command は AppState が要るので mock では呼べない)。
#[tauri::command]
fn agents_new_window(machine: String) -> String {
    format!("new window on {machine}")
}

/// 9. mock の gate: Agents の窓からマシンの名前で通る。文書の窓・印刷の窓・Usage の窓からは本体が動く前に断られる。
#[test]
fn ac125_3_the_gate_lets_the_command_through_from_the_agents_window_only() {
    let app = mock_builder()
        .invoke_handler(gated(tauri::generate_handler![agents_new_window]))
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let agents = WebviewWindowBuilder::new(&app, AGENTS_WINDOW_LABEL, WebviewUrl::default()).build().expect("agents webview");
    let answer = get_ipc_response(&agents, invoke_request(COMMAND, serde_json::json!({ "machine": "This Mac" })));
    assert_eq!(answer.map(|b| b.deserialize::<String>().unwrap()), Ok("new window on This Mac".to_string()), "{COMMAND} passes the gate from `agents` with `machine`");

    for label in ["main", "vellis-1", "print-1", "usage"] {
        let window = WebviewWindowBuilder::new(&app, label, WebviewUrl::default()).build().expect("webview");
        let refused = get_ipc_response(&window, invoke_request(COMMAND, serde_json::json!({ "machine": "This Mac" })));
        assert_eq!(
            refused.expect_err(&format!("refused from {label}")).as_str().unwrap_or_default(),
            format!("{COMMAND_NOT_ALLOWED_PREFIX}{COMMAND}"),
            "{label}: {COMMAND} is refused by the gate"
        );
    }
}

/// 10. 契約3 の 2: Web から受けるのはマシンの名前だけ(root・path・uri を受けない)。最初の文で呼び出し元を確かめる(Agents の窓のほかは Err)。
#[test]
fn ac125_3_the_command_takes_the_machine_only_and_checks_the_caller_first() {
    let code = commands_code();
    assert_eq!(code.matches("#[tauri::command]").count(), 2, "{COMMANDS_FILE} holds agents_show_root_window (要件124) and {COMMAND}");
    let at = code.find(&format!("fn {COMMAND}(")).unwrap_or_else(|| panic!("{COMMANDS_FILE} must define `fn {COMMAND}(`"));
    let attr = code[..at].rfind("#[tauri::command]").expect("#[tauri::command]");
    assert!(!code[attr..at].contains("fn "), "{COMMAND} is the fn right after #[tauri::command]");
    assert!(code.contains(&format!("pub async fn {COMMAND}(")), "{COMMAND} is pub async");
    let params = fn_params(&code, COMMAND);
    assert!(squash(&params).contains("window:Window"), "{COMMAND} takes the calling Window: {params}");
    assert!(squash(&params).contains(":AppHandle"), "{COMMAND} takes the AppHandle (create_window needs it): {params}");
    assert_eq!(
        page_params(&params),
        vec![("machine".to_string(), "String".to_string())],
        "only the machine's name comes from the page (契約3 の 2): {params}"
    );
    for word in ["root", "path", "uri", "home", "host"] {
        assert!(!page_params(&params).iter().any(|(name, _)| name.contains(word)), "no `{word}` from the page: {params}");
    }
    let body = new_window_body();
    assert!(squash(&body).starts_with("agents_caller(&window)?;"), "{COMMAND} checks the caller before anything else");
    let ret = fn_return(&code, COMMAND);
    assert!(ret.starts_with("Result<") && ret.ends_with(",String>"), "{COMMAND} returns Result<…, String>: {ret}");
    // agents_caller: 要件103 の commands/agent_root.rs のもの(このファイルに同じ形のものを置いてもよい)
    if has_fn(&code, "agents_caller") {
        let caller = fn_body(&code, "agents_caller");
        assert!(calls(&caller, "is_agents_window"), "agents_caller() lets the Agents window only: {caller}");
        assert!(caller.contains("Err("));
    } else {
        assert!(code.contains("agents_caller"), "{COMMANDS_FILE} uses commands/agent_root.rs's agents_caller");
        let agent_root = code_of("src/commands/agent_root.rs");
        let caller = fn_body(&agent_root, "agents_caller");
        assert!(calls(&caller, "is_agents_window") && caller.contains("Err("), "agent_root.rs agents_caller still refuses every other window");
    }
}

/// 11. 契約2 の 1・2・契約3 の 2・3: その時の一覧から決め直し、This Mac は今の `create_window(&app, None, None, Vec::new(), None)` で開く。
///     窓を探して前に出さない・セッションに触れない・Agents の窓の常に手前を変えない・window_manager を持ったまま開かない。
/// 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1 の 1・2): 前= `new_window_root(` で決めた root を
/// `create_window(&app, None, <root>, Vec::new(), None)` に渡す・後= `new_window_machine(` で決め直し、This Mac は root なしの create_window、
/// リモートはマシンに結びついた窓(その形は acceptance_req129.rs の ac129_1_agents_new_window_decides_the_machine_again_and_opens_a_bound_window)。
#[test]
fn ac125_3_the_command_decides_the_root_again_and_opens_it_with_create_window() {
    let code = commands_code();
    let body = new_window_body();
    assert!(reaches(&code, &body, "new_window_machine("), "{COMMAND} decides the machine again in Rust (new_window_machine): {body}");
    assert!(reaches(&code, &body, "create_window("), "{COMMAND} opens the window with create_window: {body}");
    let flat = squash(&body);
    let decided = flat.find("new_window_machine(");
    let opened = flat.find("create_window(");
    if let (Some(d), Some(o)) = (decided, opened) {
        assert!(d < o, "the machine is decided before the window is opened: {body}");
    }
    // This Mac: 今の create_window(app, path=None, root=None, expanded_dirs=Vec::new(), web_url=None)= Command + N と同じ
    let call_at = flat.find("create_window(").map(|at| at + "create_window(".len());
    if let Some(open) = call_at {
        let args_end = matching_close(&flat, open - 1);
        let args = split_top_level(&flat[open..args_end]);
        assert_eq!(args, vec!["&app", "None", "None", "Vec::new()", "None"], "This Mac: the window of Command + N: {args:?}");
    }
    // create_window は今の関数(新しい作り方を足さない=契約3 の 3)
    assert!(!has_fn(&code, "create_window"), "{COMMANDS_FILE} does not define its own create_window");
    assert!(
        code.contains("window::create_window") || code.contains("window::{create_window") || code.contains("create_window}") || code.contains("create_window,"),
        "{COMMANDS_FILE} uses commands/window.rs's create_window"
    );
    // 純関数は agent_windows.rs のもの(ここで決め直さない)
    assert!(!has_fn(&code, "new_window_machine"), "{COMMANDS_FILE} uses agent_windows.rs's new_window_machine");
    assert!(code_of(PURE_FILE).contains("pub fn new_window_machine("), "{PURE_FILE} defines pub fn new_window_machine(");
    for never in [
        "window_manager.lock()",
        "set_always_on_top(",
        "bring_to_front(",
        "window_to_show(",
        "emit_to(",
        "agents_focus_session(",
        "agents_open_root(",
        "root_open_plan(",
        "AGENTS_OPEN_ROW_EVENT",
    ] {
        assert!(!reaches(&code, &body, never), "{COMMAND} opens a new window only: {never}");
    }
}

/// 12. 登録: 両方の `generate_handler!` に 1 回、`agents_show_root_window` の直後(webdriver 版は `__test_list_windows` の前)。103 / 102。
#[test]
fn ac125_3_the_command_is_registered_once_in_both_lists_after_agents_show_root_window() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered once: {list:?}");
        let anchor = list.iter().position(|n| n == "agents_show_root_window").expect("agents_show_root_window");
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows agents_show_root_window");
    }
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    assert_eq!(lists[1].last().map(String::as_str), Some(COMMAND), "the default list ends with {COMMAND}");
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-120.md 契約1・req-121.md 契約3): main の 2 本(要件120)と 8 本(要件121)を合わせて 113 / 112。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を
    // 両方の一覧の list_dir の直後に 1 つ足して 103 / 102 → 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "one command is added (要件125) to the 2 (要件120) and 8 (要件121) on main + keyboard_shortcuts (要件130)");
    assert_eq!(squash(&lib).matches(&format!("commands::agent_windows::{COMMAND}")).count(), 2, "both lists register commands::agent_windows::{COMMAND}");
}

// ---------------------------------------------------------------------------
// AC-125-6 — 触らないもの(契約5 の 1)
// ---------------------------------------------------------------------------

/// 13. 要件94 AC-94-12 の禁止の文字列が、足したコード(`agent_windows.rs`・`commands/agent_windows.rs`・`commands/gate.rs`)に無い。文言は英語。
///     プロセスを起こさない・ネットワークに出ない・ファイルを読み書きしない(新しく読む・書くファイルは無い)。
#[test]
fn ac125_6_the_new_code_keeps_the_rules_of_ac94_12() {
    const FORBIDDEN: &[&str] = &[
        ".claude",
        ".codex",
        ".credentials",
        "oauth",
        "api.anthropic.com",
        "SecItemCopyMatching",
        "find-generic-password",
        "Security.framework",
        "keychain",
        "Keychain",
    ];
    for rel in [PURE_FILE, COMMANDS_FILE, "src/commands/gate.rs"] {
        let code = must_exist(rel);
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (要件94 契約12)");
        }
        for needle in ["Command::new(", "std::process", "reqwest", "TcpStream", "http://", "https://", "write_text(", "read_dir("] {
            assert!(!code.contains(needle), "{rel}: no process, no network, no write, no listing: {needle:?}");
        }
        for literal in string_literals(&code) {
            assert!(!literal.chars().any(is_cjk), "{rel}: string literal contains CJK: {literal:?}");
        }
    }
    // 新しい純関数は何も読まない・書かない(値だけ)
    let pure = must_exist(PURE_FILE);
    // 要件129 で改めた(2026-12-22・期待を変えない整理。根拠= req-129.md 契約1 の 1): 見る関数の名前を new_window_root → new_window_machine。
    let body = fn_body(&pure, "new_window_machine");
    for needle in ["std::fs", "fs::", "read_to_string(", "read_range(", "read_git_entry", ".stat(", "fs::write", "write_text(", "File::create", "env::var", "home_dir(", "dirs::"] {
        assert!(!body.contains(needle), "new_window_machine reads and writes nothing: {needle:?}");
    }
    // command の本体も、新しく読む・書くファイルが無い
    let code = commands_code();
    let new_body = new_window_body();
    for needle in ["std::fs", "fs::", "read_to_string(", "write_text(", "read_git_entry", "Command::new("] {
        assert!(!reaches(&code, &new_body, needle), "{COMMAND} reads and writes no file: {needle:?}");
    }
}

/// 14. 依存の集合が変わらない(要件125 の周回の開始時点=2026-12-21 の集合。acceptance_req124b.rs と同じ)。
#[test]
fn ac125_6_the_dependency_sets_do_not_change() {
    fn section_keys(header: &str) -> BTreeSet<String> {
        let marker = format!("\n{header}\n");
        let start = CARGO_TOML.find(&marker).unwrap_or_else(|| panic!("Cargo.toml must have section {header}")) + marker.len();
        let body = &CARGO_TOML[start..];
        body.lines()
            .take_while(|l| !l.starts_with('['))
            .filter_map(|l| {
                let l = l.trim_start();
                if l.starts_with('#') {
                    return None;
                }
                let (key, _) = l.split_once('=')?;
                let key = key.trim().trim_matches('"');
                (!key.is_empty() && !key.contains(' ')).then(|| key.to_string())
            })
            .collect()
    }
    let set = |items: &[&str]| -> BTreeSet<String> { items.iter().map(|s| s.to_string()).collect() };
    assert_eq!(
        section_keys("[dependencies]"),
        set(&[
            "async-trait", "bytes", "chrono", "clap", "dirs", "hidapi", "http", "libc", "mime_guess", "notify", "percent-encoding", "portable-pty",
            "regex", "reqwest", "russh", "russh-sftp", "security-framework", "serde", "serde_json", "sha2", "similar", "strsim", "tauri",
            "tauri-plugin-dialog", "tauri-plugin-opener", "tauri-plugin-webdriver", "tauri-plugin-window-state", "thiserror", "tokio", "toml",
            "tracing", "tracing-subscriber", "ulid",
        ])
    );
    assert_eq!(section_keys("[target.'cfg(target_os = \"macos\")'.dependencies]"), set(&["objc2", "objc2-app-kit", "objc2-foundation"]));
    assert_eq!(section_keys("[dev-dependencies]"), set(&["tempfile", "tauri", "muda"]));
    assert_eq!(section_keys("[build-dependencies]"), set(&["tauri-build", "chrono"]));

    let json: serde_json::Value = serde_json::from_str(PACKAGE_JSON).expect("package.json is JSON");
    let keys = |section: &str| -> BTreeSet<String> { json[section].as_object().unwrap_or_else(|| panic!("{section}")).keys().cloned().collect() };
    assert_eq!(
        keys("dependencies"),
        set(&[
            "@codemirror/commands", "@codemirror/language", "@codemirror/language-data", "@codemirror/state", "@codemirror/view", "@lezer/highlight",
            "@shikijs/rehype", "@tauri-apps/api", "@tauri-apps/plugin-dialog", "@tauri-apps/plugin-opener", "@xterm/addon-fit", "@xterm/addon-search",
            "@xterm/addon-unicode11", "@xterm/addon-webgl", "@xterm/xterm", "mdast-util-to-markdown", "mdast-util-to-string", "mermaid",
            "prosemirror-commands", "prosemirror-dropcursor", "prosemirror-gapcursor", "prosemirror-history", "prosemirror-inputrules",
            "prosemirror-keymap", "prosemirror-model", "prosemirror-schema-list", "prosemirror-state", "prosemirror-tables", "prosemirror-transform",
            "prosemirror-view", "rehype-parse", "rehype-raw", "rehype-sanitize", "rehype-stringify", "remark-gfm", "remark-parse", "remark-rehype",
            "three", "unified", "unist-util-visit",
        ])
    );
    assert_eq!(
        keys("devDependencies"),
        set(&[
            "@sveltejs/adapter-static", "@sveltejs/kit", "@sveltejs/vite-plugin-svelte", "@tauri-apps/cli", "@testing-library/svelte",
            "@testing-library/user-event", "@types/hast", "@types/mdast", "@types/node", "@types/three", "@wdio/cli", "@wdio/globals",
            "@wdio/local-runner", "@wdio/mocha-framework", "@wdio/spec-reporter", "expect-webdriverio", "happy-dom", "jsdom", "shiki", "svelte",
            "svelte-check", "tsx", "typescript", "vite", "vitest", "webdriverio",
        ])
    );
}
