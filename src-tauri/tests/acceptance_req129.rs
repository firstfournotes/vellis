//! 要件129(ssh のマシンの Dashboard と、リモートのフォルダを選ぶ Select Folder…)の受け入れテスト — Rust の側
//! (docs/requirements/req-129.md 契約1・2・3・4)。
//! 対象= AC-129-1(開く窓を決める純関数・フロントから root やホストを受けない・マシンに結びついた窓の登録)・AC-129-3 の Rust の部分
//! (リモートのフォルダの一覧を読む command と、パスを決める・一覧を絞る純関数)・AC-129-4 の Rust の部分(区画だけが使う Rust のコードを外す=
//! 契約3 の 3)・AC-129-6(足したコードに要件94 AC-94-12 の禁止の文字列が無い・依存の集合が変わらない)。
//! 画面は src/components/Dashboard.req129.wiring.test.ts(シートも Dashboard を描いて見る)・
//! src/lib/remote-folders.req129.acceptance.test.ts(値と純関数)・src/lib/req129.page-wiring.acceptance.test.ts(ページの配線)。
//! AC-129-5(実機)はテストにしない。
//!
//! ここのテストは値の純関数を呼ぶ・ソースを読む・mock の窓(`tauri::test`)を作るだけ。利用者のファイル・ssh・tmux には触れない。プロセスを起こさない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::window::manager`(`src-tauri/src/window/manager.rs`)
//! - `#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)] pub struct DashboardMachine { pub host: String, pub home: Option<String> }`
//!   (マシンに結びついた Dashboard の窓のマシン。JSON は `{ "host": "...", "home": "..." | null }`)
//! - `WindowArgs` に `pub dashboard_machine: Option<DashboardMachine>`(`Default` は None。結びつきがあっても `needs_root_selection()` は true のまま)
//! - `WindowManager::register_new_window_on_machine(&mut self, machine: DashboardMachine) -> String`: 新しいラベルで、path なし・root なし・
//!   `dashboard_machine: Some(machine)` の窓を登録する(ほかは `register_new_window(None, None)` と同じ)
//! - `WindowManager::dashboard_machine(&self, label: &str) -> Option<DashboardMachine>`: その窓が今マシンに結びついていれば、そのマシン。
//!   `WindowState::mark_root_selected()`(set_root が root を開いたとき)で結びつきは消え、その後 `clear_root_selected()`(init_window の読み直し)
//!   を通っても戻らない(契約1 の 4: root を開いたら普通の窓・Go ▸ Dashboard の Dashboard は結びつかない)
//! ### `vellis_lib::agent_windows`(`src-tauri/src/agent_windows.rs`)
//! - `pub fn new_window_machine(machine: &str, known: &[(String, Option<String>)]) -> Result<Option<DashboardMachine>, String>`(契約1 の 1・2)
//!   - `THIS_MAC` → `Ok(None)`(Command + N と同じ窓。root なし・マシンなし)
//!   - `known` にある名前 → `Ok(Some(DashboardMachine { host: <名前>, home }))`。home は `known` のホームのうち、`/` で始まり・制御文字が無く・
//!     4096 バイト以下のものだけ(要件125 の security-review 所見1 と同じ決まり)。ほかは None(シートが「つないで読んだホーム」から始める)
//!   - ほか(一覧に無い名前・空・大文字と小文字の違い・前後の空白)→ `Err("This machine is not in the Agents list.")`(要件125 のままの文)
//!   - 要件125 の `new_window_root` は外す(リモートで root を作らない。契約1 の 1)
//! ### `src-tauri/src/commands/agent_windows.rs` の `agents_new_window`(引数は要件125 のまま `machine` だけ)
//! - 最初の文は `agents_caller(&window)?;`(要件125 のまま)。その時の一覧から `new_window_machine(` で決め直す
//! - None → 今の `create_window(&app, None, None, Vec::new(), None)`。Some → そのマシンに結びついた root の無い窓を開く
//!   (`register_new_window_on_machine(` で登録する道。作り方・置き場所・前面に出す動きは create_window と同じ=契約1 の 2。
//!   `commands/window.rs` に結びつきを受ける作り方を足してよい)
//! ### `src-tauri/src/commands/app.rs` の `init_window`
//! - `InitWindowResponse` に `pub dashboard_machine: Option<DashboardMachine>`(JSON のキー `dashboard_machine`)。中身は
//!   `WindowManager::dashboard_machine(label)` の答え(ページはこれで `on <host>` とリモートの Select Folder… を出す)
//! ### `vellis_lib::remote_folders`(新しい `src-tauri/src/remote_folders.rs`。lib.rs に `pub mod remote_folders;`)
//! - `pub const LIST_REMOTE_FOLDERS_COMMAND: &str = "list_remote_folders";`
//! - `#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)] pub struct RemoteFolders { pub path: String, pub folders: Vec<String> }`
//!   (`path`= 読んだフォルダの絶対パス・`folders`= その中のフォルダの名前。JSON のキーも `path`・`folders`)
//! - `pub fn remote_folder_path(input: &str, home: &str) -> Result<String, String>`(パスの欄・上へ・下へ・始めの `~` を 1 つの決まりで):
//!   - `""`・`"~"` → home。`"~/a/b"` → home の下の `a/b`。`/` で始まるものはそのまま
//!   - `//` を 1 つに・末尾の `/` を落とす(`/` そのものは `/`)・`.` と `..` を字面で解く(`/` より上には行かない)
//!   - `/` でも `~` でも始まらない(相対・`~user`)・制御文字を含む・結果が 4096 バイトを超える → Err(英語の短い文)。`~` を使うのに home が
//!     絶対パスでない → Err
//! - `pub fn remote_folder_names(entries: &[Entry]) -> Vec<String>`: `FileKind::Dir` の名前だけ(ファイル・シンボリックリンクは出さない)。
//!   `.` で始まる名前(隠しフォルダ)・制御文字を含む名前は出さない。並びは小文字にした名前の順、同じなら元の名前の順
//!   (仕上げで足した 2026-12-22: bidi の向き制御〔U+202A〜U+202E・U+2066〜U+2069・U+200E・U+200F・U+061C〕を含む名前も出さない。
//!   ZWNJ・ZWJ のような向き制御でない書式の文字を含む名前は出す。テスト 19b)
//! ### `src-tauri/src/commands/remote_folders.rs`(新しいファイル。`#[tauri::command]` は 1 つ)
//! - `pub async fn list_remote_folders(path: String, window: Window, state: State<'_, AppState>) -> Result<RemoteFolders, String>`
//!   - Web から受けるのは `path` だけ(ホストは受けない)。ホストとホームは呼び出した窓の結びつき(`dashboard_machine(`)から決める。結びつきの無い窓
//!     (普通の文書の窓・root を開いた窓)は Err(契約2 の 5「足すなら Dashboard の窓だけに通す」)
//!   - home が分からない(結びつきの home が None)ときは、その接続で読んだホーム(sftp の今のフォルダ。Explorer と同じ provider・接続の使い回し)
//!   - `remote_folder_path(` でパスを決め、Explorer と同じ provider(`fs_registry`)の `.list(` で `ssh://<host><path>` を読み、
//!     `remote_folder_names(` で絞る。書かない・プロセスを起こさない
//!   - つながらない・読めない・時間切れは Err(今の ssh の知らせの文= provider のエラーの文)
//! ### `src-tauri/src/lib.rs`
//! - 両方の `generate_handler!` に `list_remote_folders` を `list_dir` の直後に 1 つ(104 / 103)
//! ### 外す(契約3 の 3: 区画だけが使う Rust のコード)
//! - `tmux::{dashboard_root_index, dashboard_known_roots, build_dashboard_groups, TmuxRootGroup}`・
//!   `tmux::remote::{remote_known_roots, build_remote_dashboard_groups}`・`commands::tmux` の `list_remote`
//! - `tmux_list` の引数 `roots`・`host`(Web からの引数は `show_all` だけ)・`TmuxListing` の `groups`
//! - 残す: `tmux_list` のパネルの答え(要件95・108 の `home`・`remote_failure`)・`tmux_open` と `tmux_reveal` の `host`(Agents のパネルの
//!   リモートの tmux のタブ)・File ▸ SSH Machines…(要件98 契約10・11)
//!
//! ## 赤の源
//! `vellis_lib::window::manager::DashboardMachine`・`vellis_lib::agent_windows::new_window_machine`・`vellis_lib::remote_folders` が無いので
//! コンパイルで赤(未実装)。コンパイルが通った後も、command の登録・ソースの形・区画のコードの撤去が赤。
//!
//! ## 判断の記録(test-writer 2026-12-22)
//! - リモートのフォルダの一覧は新しい command `list_remote_folders` にした(契約2 の 5 は「実装で決める」)。今の `list_dir` だけでは、ホームが
//!   分からないマシン(要件124 の窓だけの見出し・まだ読めていないマシン)の「つないで読んだホーム」を得られない(ssh の root は `~` を展開しない=
//!   req-98.md 契約15 の注)。ホストを Web から受けず、窓の結びつきから決めるので、結びつきの無い窓からは読めない
//! - マシンの結びつきは Rust の窓の状態(`WindowArgs`・`WindowState`)に持たせ、`init_window` で渡す。ページの再読み込みでも結びつきが残る。
//!   set_root で消す(root を開いたら普通の窓)
//! - 結びつきの home は要件125 の `ssh://<host><home>` と同じ決まりで絞る(信頼しない入力)。絞れなければ None
//! - フォルダの名前の並びは「小文字にした名前の順」(Finder に近い)。制御文字を含む名前は出さない(契約4 の 1 の「信頼しない入力」)。
//!   シンボリックリンクは ssh の一覧では先が分からない(要件70 判断 (f))ので「フォルダだけ」に入れない
//! - 区画の撤去で、Rust の `tmux_list` の Dashboard の引数と組を作る関数も外す(契約3 の 3「使われなくなったコード」)。`tmux_reveal` の `host` は
//!   +page の `openRemoteTmuxTab`(Agents のパネルのリモートの行)が使うので残す

use std::collections::BTreeSet;
use std::path::PathBuf;

use tauri::test::MockRuntime;
use vellis_lib::agent_windows::{known_machines, new_window_machine, WindowGroup};
use vellis_lib::agents::table::THIS_MAC;
use vellis_lib::commands::gate::{app_command_allowed, AGENTS_WINDOW_COMMANDS, USAGE_WINDOW_COMMANDS};
use vellis_lib::fs::entry::{Entry, FileKind};
use vellis_lib::remote_folders::{remote_folder_names, remote_folder_path, RemoteFolders, LIST_REMOTE_FOLDERS_COMMAND};
use vellis_lib::window::manager::{DashboardMachine, WindowArgs, WindowManager};

const COMMAND: &str = "list_remote_folders";
const COMMAND_FILE: &str = "src/commands/remote_folders.rs";
const PURE_FILE: &str = "src/remote_folders.rs";
const NEW_WINDOW_FILE: &str = "src/commands/agent_windows.rs";
const AGENT_WINDOWS_FILE: &str = "src/agent_windows.rs";
const CARGO_TOML: &str = include_str!("../Cargo.toml");
const PACKAGE_JSON: &str = include_str!("../../package.json");

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req125.rs と同じ流儀)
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
    assert!(!code.trim().is_empty(), "{rel} must exist (要件129)");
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

fn has_fn(code: &str, name: &str) -> bool {
    code.contains(&format!("fn {name}(")) || code.contains(&format!("fn {name}<"))
}

fn fn_params_open(code: &str, name: &str) -> usize {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"));
    code[at..].find('(').expect("fn must take parameters") + at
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

fn struct_body(code: &str, name: &str) -> String {
    let at = code.find(&format!("struct {name} ")).or_else(|| code.find(&format!("struct {name}{{"))).unwrap_or_else(|| panic!("struct {name}"));
    let open = code[at..].find('{').expect("struct body") + at;
    code[open + 1..matching_close(code, open)].to_string()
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

/// 語として `name(` を呼んでいるか。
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
        if !name.is_empty() && !out.contains(&name) {
            out.push(name);
        }
    }
    out
}

/// `region` がじかに `needle` を含むか、`region` から呼ぶ `code` の関数の本体が含む(`depth` 段まで)。
fn reaches_within(code: &str, region: &str, needle: &str, depth: usize) -> bool {
    if region.contains(needle) {
        return true;
    }
    if depth == 0 {
        return false;
    }
    local_fn_names(code)
        .iter()
        .filter(|name| calls(region, name))
        .any(|name| reaches_within(code, &fn_body(code, name), needle, depth - 1))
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

fn machine(host: &str, home: Option<&str>) -> DashboardMachine {
    DashboardMachine { host: host.to_string(), home: home.map(str::to_string) }
}

fn bound(host: &str, home: Option<&str>) -> Result<Option<DashboardMachine>, String> {
    Ok(Some(machine(host, home)))
}

// ---------------------------------------------------------------------------
// AC-129-1 — 開く窓を決める純関数(契約1 の 1・2)
// ---------------------------------------------------------------------------

/// 1. This Mac → root なし・マシンなし(Command + N と同じ)。一覧が空でも、リモートのマシンがあっても同じ。
#[test]
fn ac129_1_this_mac_opens_the_window_of_command_n() {
    assert_eq!(new_window_machine(THIS_MAC, &the_list()), Ok(None), "This Mac: no machine (the window of Command + N)");
    assert_eq!(new_window_machine("This Mac", &[]), Ok(None), "This Mac needs no entry in the list");
}

/// 2. リモート → root なし・そのマシンに結びつく(ホストは一覧のとおり・ホームは分かれば)。
#[test]
fn ac129_1_a_remote_machine_opens_a_dashboard_bound_to_it() {
    let list = the_list();
    assert_eq!(new_window_machine("mac-mini", &list), bound("mac-mini", Some("/Users/me")));
    assert_eq!(new_window_machine("me@gpu.example:2222", &list), bound("me@gpu.example:2222", Some("/home/me")), "the host as written in Machines (user@host:port)");
    assert_eq!(new_window_machine("site-host", &list), bound("site-host", Some("/srv/home/deploy")), "a host not in Machines (要件124 の見出し) the same way");
    assert_eq!(new_window_machine("build-box", &list), bound("build-box", None), "no home known: the sheet starts from the home read over the connection");
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some("/"))])), bound("mac-mini", Some("/")), "`/` is an absolute home");
}

/// 3. ホームとして使えない値(空・絶対パスでない・制御文字・4096 バイト超え)は「分からない」と同じ(None)。4096 バイトちょうどは使う。
#[test]
fn ac129_1_a_home_that_cannot_be_used_is_not_known() {
    for home in ["", "~", "Users/me", "@other.example/x", ":2222/x", "?x", "#x", "/Users/me\n", "/Users/\u{7}me", "/a\u{0}b", "/a\rb", "/a\u{1b}[31mb", "/a\u{85}b"] {
        assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(home))])), bound("mac-mini", None), "home {home:?} is not used");
    }
    let exactly = format!("/{}", "a".repeat(4095));
    assert_eq!(exactly.len(), 4096);
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(exactly.as_str()))])), bound("mac-mini", Some(exactly.as_str())), "4096 bytes is used");
    let over = format!("/{}", "a".repeat(4096));
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(over.as_str()))])), bound("mac-mini", None), "over 4096 bytes is not used");
    let wide = format!("/{}", "あ".repeat(1366));
    assert!(wide.len() > 4096 && wide.chars().count() < 4096);
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some(wide.as_str()))])), bound("mac-mini", None), "the limit is in bytes");
    assert_eq!(new_window_machine("mac-mini", &known(&[("mac-mini", Some("/Users/由谷"))])), bound("mac-mini", Some("/Users/由谷")));
}

/// 4. 一覧に無い名前は断る(大文字と小文字・前後の空白・URI・パスも)。要件125 のままの文。
#[test]
fn ac129_1_a_name_not_in_the_list_is_refused() {
    let list = the_list();
    for name in ["", "unknown-host", "Mac-Mini", "mac-mini ", " mac-mini", "mac", "mac-mini.local", "gpu.example", "this mac", "This Mac ", "ssh://mac-mini/~", "/Users/me"] {
        let answer = new_window_machine(name, &list);
        let err = answer.clone().expect_err(&format!("{name:?} is not in the list: refused"));
        assert!(err.contains("not in the Agents list"), "the refusal says why (要件125 と同じ文): {err:?}");
        assert!(!err.chars().any(is_cjk), "the refusal is in English: {err:?}");
    }
    assert!(new_window_machine("mac-mini", &[]).is_err(), "an empty list knows no remote machine");
}

/// 5. 要件124 の窓だけの ssh の見出し(Machines に無い)も、その時の一覧(`known_machines`)にあれば結びつく。窓が無くなれば断る。
#[test]
fn ac129_1_a_window_only_host_is_bound_while_its_window_is_there() {
    let registered = known(&[("mac-mini", Some("/Users/me"))]);
    let group = |label: &str, machine: &str, root: &str| WindowGroup { label: label.into(), machine: machine.into(), root: root.into() };
    let with = known_machines(&registered, &[group("vellis-2", "build-box", "/srv/app"), group("main", THIS_MAC, "/Users/me/x")]);
    assert_eq!(new_window_machine("build-box", &with), bound("build-box", None), "a window-only host: bound, no home");
    assert_eq!(new_window_machine("mac-mini", &with), bound("mac-mini", Some("/Users/me")), "Machines' home");
    let without = known_machines(&registered, &[]);
    assert!(new_window_machine("build-box", &without).is_err(), "its windows are gone: refused");
}

/// 6. 純関数: 何度呼んでも同じ。入力を変えない。
#[test]
fn ac129_1_the_function_is_pure() {
    let list = the_list();
    let before = list.clone();
    for _ in 0..3 {
        assert_eq!(new_window_machine("mac-mini", &list), bound("mac-mini", Some("/Users/me")));
        assert_eq!(new_window_machine(THIS_MAC, &list), Ok(None));
    }
    assert_eq!(list, before, "the list is not changed");
}

/// 7. 結びつきの JSON(init_window がページに渡す形)= `{ host, home }`(home は null になりうる)。
#[test]
fn ac129_1_the_machine_serializes_as_host_and_home() {
    assert_eq!(serde_json::to_value(machine("me@nas:2222", Some("/home/me"))).unwrap(), serde_json::json!({ "host": "me@nas:2222", "home": "/home/me" }));
    assert_eq!(serde_json::to_value(machine("build-box", None)).unwrap(), serde_json::json!({ "host": "build-box", "home": null }));
}

// ---------------------------------------------------------------------------
// AC-129-1 — マシンに結びついた窓の登録(契約1 の 1・4)
// ---------------------------------------------------------------------------

/// 8. `register_new_window_on_machine`: root なし・path なし・結びつきあり。`needs_root_selection()` は true(Dashboard が出る)。
#[test]
fn ac129_1_a_window_is_registered_bound_to_its_machine() {
    let mut wm = WindowManager::<MockRuntime>::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    let label = wm.register_new_window_on_machine(machine("mac-mini", Some("/Users/me")));
    assert_ne!(label, "main", "a new label");
    let state = wm.get(&label).expect("registered");
    assert_eq!(state.initial_args.root, None, "no root (契約1 の 1)");
    assert_eq!(state.initial_args.initial_path, None, "no document");
    assert!(state.initial_args.expanded_dirs.is_empty() && state.initial_args.web_url.is_none());
    assert!(state.initial_args.needs_root_selection(), "the window shows the Dashboard");
    assert_eq!(state.initial_args.dashboard_machine, Some(machine("mac-mini", Some("/Users/me"))));
    assert_eq!(wm.dashboard_machine(&label), Some(machine("mac-mini", Some("/Users/me"))), "the window is bound to mac-mini");
    assert_eq!(wm.active_label(), Some(label.as_str()), "the new window is the active one (as register_new_window)");
}

/// 9. ほかの窓は結びつかない(Command + N・New Window・起動の窓・知らないラベル)。`WindowArgs::default()` も None。
#[test]
fn ac129_1_other_windows_are_not_bound() {
    assert_eq!(WindowArgs::default().dashboard_machine, None);
    let mut wm = WindowManager::<MockRuntime>::new();
    wm.register_window("main".to_string(), WindowArgs::default());
    let plain = wm.register_new_window(None, None);
    let rooted = wm.register_new_window(None, Some("ssh://mac-mini/Users/me".into()));
    let bound_label = wm.register_new_window_on_machine(machine("build-box", None));
    for label in ["main", plain.as_str(), rooted.as_str(), "vellis-999", "agents"] {
        assert_eq!(wm.dashboard_machine(label), None, "{label}: not bound");
    }
    assert_eq!(wm.dashboard_machine(&bound_label), Some(machine("build-box", None)));
}

/// 10. 契約1 の 4: root を開いたら(set_root = mark_root_selected)結びつきは消え、init_window の読み直し(clear_root_selected)でも戻らない。
#[test]
fn ac129_1_opening_a_root_ends_the_binding_for_good() {
    let mut wm = WindowManager::<MockRuntime>::new();
    let label = wm.register_new_window_on_machine(machine("mac-mini", Some("/Users/me")));
    wm.get_mut(&label).unwrap().mark_root_failed();
    wm.get_mut(&label).unwrap().clear_root_selected();
    assert_eq!(wm.dashboard_machine(&label), Some(machine("mac-mini", Some("/Users/me"))), "a reload of the bound Dashboard keeps the binding");
    wm.get_mut(&label).unwrap().mark_root_selected();
    assert_eq!(wm.dashboard_machine(&label), None, "a root was opened: an ordinary window now");
    wm.get_mut(&label).unwrap().clear_root_selected();
    assert_eq!(wm.dashboard_machine(&label), None, "init_window again (a reload, Go ▸ Dashboard later) does not bring it back");
    wm.unregister_window(&label);
    assert_eq!(wm.dashboard_machine(&label), None, "a closed window is not bound");
}

/// 11. 契約1 の 1・2: command は名前だけを受け(要件125 のまま)、`new_window_machine(` で決め直す。This Mac は今の create_window、
///     リモートは `register_new_window_on_machine(` で結びついた窓を開く(同じファイルか commands/window.rs の関数を通ってよい)。
#[test]
fn ac129_1_agents_new_window_decides_the_machine_again_and_opens_a_bound_window() {
    let code = must_exist(NEW_WINDOW_FILE);
    let both = format!("{code}\n{}", must_exist("src/commands/window.rs"));
    let body = fn_body(&code, "agents_new_window");
    let params = fn_params(&code, "agents_new_window");
    assert_eq!(page_params(&params), vec![("machine".to_string(), "String".to_string())], "only the machine's name comes from the page: {params}");
    assert!(squash(&body).starts_with("agents_caller(&window)?;"), "the caller is checked first (要件125 のまま)");
    assert!(calls(&body, "new_window_machine"), "the machine is decided again in Rust (new_window_machine): {body}");
    assert!(!body.contains("new_window_root"), "no root is made for a remote machine any more (契約1 の 1): {body}");
    assert!(squash(&body).contains("create_window(&app,None,None,Vec::new(),None)"), "This Mac: the window of Command + N as before: {body}");
    assert!(reaches_within(&both, &body, "register_new_window_on_machine(", 2), "a remote machine: a window registered bound to it: {body}");
    for never in ["window_manager.lock()", "set_always_on_top(", "bring_to_front(", "window_to_show(", "agents_open_root(", "ssh://"] {
        assert!(!body.contains(never), "agents_new_window opens a new window only: {never}");
    }
}

/// 12. 要件125 の `new_window_root` は外した(リモートで root を作る道を残さない)。純関数は agent_windows.rs の `new_window_machine`。
#[test]
fn ac129_1_new_window_root_is_gone() {
    let pure = must_exist(AGENT_WINDOWS_FILE);
    assert!(pure.contains("pub fn new_window_machine("), "{AGENT_WINDOWS_FILE} defines pub fn new_window_machine(");
    assert!(!has_fn(&pure, "new_window_root"), "{AGENT_WINDOWS_FILE} no longer has new_window_root");
    assert!(!has_fn(&code_of(NEW_WINDOW_FILE), "new_window_machine"), "the command uses agent_windows.rs's new_window_machine");
}

/// 13. init_window がページに結びつきを渡す(`InitWindowResponse.dashboard_machine`= `WindowManager::dashboard_machine(label)`)。
#[test]
fn ac129_1_init_window_hands_the_binding_to_the_page() {
    let app = must_exist("src/commands/app.rs");
    let body = squash(&struct_body(&app, "InitWindowResponse"));
    assert!(body.contains("pubdashboard_machine:Option<DashboardMachine>"), "InitWindowResponse.dashboard_machine: Option<DashboardMachine>: {body}");
    let init = fn_body(&app, "init_window");
    assert!(calls(&init, "dashboard_machine") || init.contains(".dashboard_machine"), "init_window reads the window's binding: {init}");
    let manager = must_exist("src/window/manager.rs");
    assert!(squash(&struct_body(&manager, "WindowArgs")).contains("pubdashboard_machine:Option<DashboardMachine>"), "WindowArgs.dashboard_machine");
}

// ---------------------------------------------------------------------------
// AC-129-3 — リモートのフォルダの一覧(契約2 の 2・3・5・6)
// ---------------------------------------------------------------------------

/// 14. パスの欄・始めの `~`: `~` と空はホーム、`~/x` はホームの下、`/` で始まるものはそのまま。
#[test]
fn ac129_3_tilde_is_the_home_and_absolute_paths_stay() {
    let home = "/Users/me";
    assert_eq!(remote_folder_path("~", home), Ok("/Users/me".to_string()));
    assert_eq!(remote_folder_path("", home), Ok("/Users/me".to_string()), "an empty field is the home");
    assert_eq!(remote_folder_path("~/", home), Ok("/Users/me".to_string()));
    assert_eq!(remote_folder_path("~/work/app", home), Ok("/Users/me/work/app".to_string()));
    assert_eq!(remote_folder_path("/srv/www", home), Ok("/srv/www".to_string()));
    assert_eq!(remote_folder_path("/", home), Ok("/".to_string()));
    assert_eq!(remote_folder_path("~/x", "/"), Ok("/x".to_string()), "a home of `/`");
    assert_eq!(remote_folder_path("~", "/home/由谷"), Ok("/home/由谷".to_string()));
    assert_eq!(remote_folder_path("/srv/プロジェクト", home), Ok("/srv/プロジェクト".to_string()), "names other than ASCII stay");
}

/// 15. 書き方をそろえる: `//` を 1 つに・末尾の `/` を落とす・`.` と `..` を字面で解く(`/` より上へは行かない)。
#[test]
fn ac129_3_the_path_is_normalised() {
    let home = "/Users/me";
    for (input, want) in [
        ("/srv/www/", "/srv/www"),
        ("//srv///www//", "/srv/www"),
        ("/srv/./www", "/srv/www"),
        ("/srv/www/..", "/srv"),
        ("/srv/www/../..", "/"),
        ("/..", "/"),
        ("/../../etc", "/etc"),
        ("~/../other", "/Users/other"),
        ("~/./a/../b/", "/Users/me/b"),
        ("/a/.../b", "/a/.../b"),
        ("/a/..b", "/a/..b"),
    ] {
        assert_eq!(remote_folder_path(input, home), Ok(want.to_string()), "{input:?}");
    }
}

/// 16. 読めない書き方は断る(相対・`~user`・制御文字・4096 バイト超え・ホームが絶対パスでないのに `~`)。文は英語。
#[test]
fn ac129_3_paths_that_cannot_be_read_are_refused() {
    let home = "/Users/me";
    for input in ["docs", "./docs", "../x", "~other", "~other/x", "ssh://host/x", "C:\\x", "/a\nb", "/a\u{0}b", "/a\rb", "/a\u{1b}b", "~/\u{7}x"] {
        let err = remote_folder_path(input, home).expect_err(&format!("{input:?} is refused"));
        assert!(!err.is_empty() && !err.chars().any(is_cjk), "an English line: {err:?}");
    }
    let exactly = format!("/{}", "a".repeat(4095));
    assert_eq!(remote_folder_path(&exactly, home), Ok(exactly.clone()), "4096 bytes is read");
    assert!(remote_folder_path(&format!("/{}", "a".repeat(4096)), home).is_err(), "over 4096 bytes is refused");
    assert!(remote_folder_path(&format!("~/{}", "a".repeat(4096)), home).is_err(), "over 4096 bytes after the home is refused");
    for bad_home in ["", "Users/me", "~"] {
        assert!(remote_folder_path("~", bad_home).is_err(), "home {bad_home:?} is not a path: `~` cannot be read");
        assert_eq!(remote_folder_path("/srv", bad_home), Ok("/srv".to_string()), "an absolute path does not need the home");
    }
}

fn entry(dir: &str, name: &str, kind: FileKind) -> Entry {
    Entry { uri: format!("ssh://mac-mini{dir}/{name}"), name: name.to_string(), kind, size: None, modified: None, link: None }
}

/// 17. 一覧: フォルダだけ・名前の順・隠しフォルダは出さない(契約2 の 2)。
#[test]
fn ac129_3_folders_only_by_name_without_hidden_ones() {
    let entries = vec![
        entry("/Users/me", "zeta", FileKind::Dir),
        entry("/Users/me", "notes.md", FileKind::File),
        entry("/Users/me", ".ssh", FileKind::Dir),
        entry("/Users/me", "Alpha", FileKind::Dir),
        entry("/Users/me", "beta", FileKind::Dir),
        entry("/Users/me", ".bashrc", FileKind::File),
        entry("/Users/me", "link-to-src", FileKind::Symlink),
        entry("/Users/me", "Projects", FileKind::Dir),
        entry("/Users/me", "日本語", FileKind::Dir),
        entry("/Users/me", "a.b", FileKind::Dir),
    ];
    assert_eq!(remote_folder_names(&entries), vec!["a.b", "Alpha", "beta", "Projects", "zeta", "日本語"]);
}

/// 18. 並びの決まり: 小文字にした名前の順・同じなら元の名前の順。入力の並びに左右されない。
#[test]
fn ac129_3_the_order_ignores_case_and_ties_keep_a_fixed_order() {
    let names = ["b", "B", "a", "A", "10", "2", "_x", "C"];
    let forward: Vec<Entry> = names.iter().map(|n| entry("/", n, FileKind::Dir)).collect();
    let backward: Vec<Entry> = names.iter().rev().map(|n| entry("/", n, FileKind::Dir)).collect();
    // 小文字の字面の順(`_` は `a` の前)・同じなら元の字面の順(`A` は `a` の前)
    let want = vec!["10", "2", "_x", "A", "a", "B", "b", "C"];
    assert_eq!(remote_folder_names(&forward), want);
    assert_eq!(remote_folder_names(&backward), want, "the same whatever the listing's order");
}

/// 19. リモートの名前は信頼しない入力: 制御文字を含む名前は出さない。`.` で始まる名前は隠し。空の一覧は空。
#[test]
fn ac129_3_names_with_control_characters_are_not_listed() {
    let entries = vec![
        entry("/", "ok", FileKind::Dir),
        entry("/", "bad\nname", FileKind::Dir),
        entry("/", "esc\u{1b}[31m", FileKind::Dir),
        entry("/", "nul\u{0}", FileKind::Dir),
        entry("/", "..hidden", FileKind::Dir),
        entry("/", ".", FileKind::Dir),
        entry("/", "..", FileKind::Dir),
    ];
    assert_eq!(remote_folder_names(&entries), vec!["ok"]);
    assert!(remote_folder_names(&[]).is_empty());
}

/// 文字の向きを変える書式の文字(bidi の制御。Unicode の Cf のうち向きを決めるもの)。`char::is_control`(Cc)には入らない。
const BIDI_CONTROLS: [char; 12] = [
    '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', // LRE・RLE・PDF・LRO・RLO
    '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}', // LRI・RLI・FSI・PDI
    '\u{200E}', '\u{200F}', // LRM・RLM
    '\u{061C}', // ALM
];

/// 19b. 要件129 仕上げ(/security-review の指摘・オーケストレーターの決定 2026-12-22。契約4 の 1「リモートの名前は信頼しない
/// 入力」): bidi の向き制御を 1 つでも含む名前は出さない(`evil<RLO>gpj.exe` が `evilexe.jpg` に見えるような名前)。
/// 名前の先頭・途中・末尾・その文字だけ、のどれでも。向き制御でない書式の文字(ZWNJ U+200C・ZWJ U+200D)はふつうの名前の
/// 一部(ペルシア語の綴り・絵文字の並び)なので、それを含む名前は今までどおり出す(Cf を全部外すことはしない)。
#[test]
fn ac129_3_names_with_bidi_controls_are_not_listed() {
    let mut entries = vec![entry("/", "ok", FileKind::Dir)];
    for c in BIDI_CONTROLS {
        for name in [format!("evil{c}gpj.exe"), format!("{c}lead"), format!("trail{c}"), c.to_string()] {
            entries.push(entry("/", &name, FileKind::Dir));
        }
    }
    let zwnj = "می\u{200C}خواهم";
    let zwj = "👩\u{200D}💻";
    entries.push(entry("/", zwnj, FileKind::Dir));
    entries.push(entry("/", zwj, FileKind::Dir));
    let got = remote_folder_names(&entries);
    for c in BIDI_CONTROLS {
        assert!(
            !got.iter().any(|n| n.contains(c)),
            "a name with U+{:04X} is not listed (got {got:?})",
            c as u32
        );
    }
    assert_eq!(got, vec!["ok".to_string(), zwnj.to_string(), zwj.to_string()], "only the names without a bidi control, in name order");
}

/// 20. command の答えの JSON = `{ path, folders }`。名前の定数。
#[test]
fn ac129_3_the_answer_serializes_as_path_and_folders() {
    assert_eq!(LIST_REMOTE_FOLDERS_COMMAND, COMMAND);
    let answer = RemoteFolders { path: "/Users/me".into(), folders: vec!["a".into(), "b".into()] };
    assert_eq!(serde_json::to_value(&answer).unwrap(), serde_json::json!({ "path": "/Users/me", "folders": ["a", "b"] }));
}

/// 21. 契約2 の 5: command は `path` だけを受け、ホストは窓の結びつきから決める。Explorer と同じ provider で読み、純関数で決めて絞る。
#[test]
fn ac129_3_the_command_reads_the_bound_machine_through_the_explorer_provider() {
    let code = must_exist(COMMAND_FILE);
    assert_eq!(code.matches("#[tauri::command]").count(), 1, "{COMMAND_FILE} holds {COMMAND} only");
    assert!(code.contains(&format!("pub async fn {COMMAND}(")), "{COMMAND} is pub async");
    let params = fn_params(&code, COMMAND);
    assert_eq!(page_params(&params), vec![("path".to_string(), "String".to_string())], "only the path comes from the page (no host): {params}");
    assert!(squash(&params).contains("window:Window"), "{COMMAND} takes the calling window: {params}");
    let ret = fn_return(&code, COMMAND);
    assert!(ret.starts_with("Result<") && ret.contains("RemoteFolders") && ret.ends_with(",String>"), "{COMMAND} returns Result<RemoteFolders, String>: {ret}");
    let body = fn_body(&code, COMMAND);
    assert!(reaches_within(&code, &body, "dashboard_machine(", 2), "the host comes from the calling window's binding: {body}");
    assert!(reaches_within(&code, &body, "remote_folder_path(", 2), "the path is decided by remote_folder_path: {body}");
    assert!(reaches_within(&code, &body, "remote_folder_names(", 2), "the folders are picked by remote_folder_names: {body}");
    assert!(reaches_within(&code, &body, "fs_registry", 2) && reaches_within(&code, &body, ".list(", 2), "the listing goes through the Explorer's provider (fs_registry … .list): {body}");
    let flat = squash(&body);
    if let (Some(bind), Some(list)) = (flat.find("dashboard_machine("), flat.find(".list(")) {
        assert!(bind < list, "the binding is checked before anything is read: {body}");
    }
    assert!(!has_fn(&code, "remote_folder_path") && !has_fn(&code, "remote_folder_names"), "the pure functions live in {PURE_FILE}");
}

/// 22. gate: 文書の窓(Dashboard の窓)から呼べる。Agents の窓・Usage の窓からは呼べない(それぞれの一覧に入れない)。
#[test]
fn ac129_3_the_command_is_not_opened_to_the_agents_or_usage_window() {
    assert!(!AGENTS_WINDOW_COMMANDS.contains(&COMMAND), "the Agents window does not list remote folders");
    assert!(!USAGE_WINDOW_COMMANDS.contains(&COMMAND));
    assert!(!app_command_allowed("agents", COMMAND));
    assert!(!app_command_allowed("usage", COMMAND));
    for label in ["main", "vellis-1", "vellis-42"] {
        assert!(app_command_allowed(label, COMMAND), "{label}: a document window (its Dashboard) may call {COMMAND}");
    }
}

/// 23. 登録: 両方の `generate_handler!` に 1 回、`list_dir` の直後。104 / 103。
#[test]
fn ac129_3_the_command_is_registered_once_in_both_lists_after_list_dir() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered once: {list:?}");
        let anchor = list.iter().position(|n| n == "list_dir").expect("list_dir");
        assert_eq!(list.get(anchor + 1).map(String::as_str), Some(COMMAND), "{which}: {COMMAND} follows list_dir");
    }
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    assert_eq!(lists[1].last().map(String::as_str), Some("agents_new_window"), "the default list still ends with 要件125's command");
    // 取り込み(2026-12-22・仕様の変更に合わせる。根拠= req-120.md 契約1・req-121.md 契約3): main の 2 本(要件120)と 8 本(要件121)を合わせて 114 / 113。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "one command is added (要件129) to the 2 (要件120) and 8 (要件121) on main + keyboard_shortcuts (要件130)");
    assert!(code_of("src/lib.rs").contains("pub mod remote_folders;"), "lib.rs declares the pure module");
}

// ---------------------------------------------------------------------------
// AC-129-4 — 区画だけが使う Rust のコードを外す(契約3 の 3)
// ---------------------------------------------------------------------------

/// 24. `tmux_list` は Web から `show_all` だけを受ける(Dashboard の `roots`・`host` を外す)。答えに組(`groups`)が無い。
#[test]
fn ac129_4_tmux_list_takes_show_all_only() {
    let code = must_exist("src/commands/tmux.rs");
    let params = fn_params(&code, "tmux_list");
    assert_eq!(page_params(&params), vec![("show_all".to_string(), "bool".to_string())], "the panel's argument only: {params}");
    let listing = squash(&struct_body(&code, "TmuxListing"));
    assert!(!listing.contains("groups:"), "TmuxListing has no Dashboard groups: {listing}");
    assert!(listing.contains("home:") && listing.contains("remote_failure:"), "the panel's home and remote_failure stay (要件108): {listing}");
    assert!(!has_fn(&code, "list_remote"), "the Dashboard's listing of an SSH machine is gone");
    // 残す: パネルの ssh の root の一覧(要件108)・Agents のパネルのリモートの tmux のタブ
    assert!(has_fn(&code, "list_ssh_root"), "the panel of an ssh root's window still lists that machine (要件108)");
    assert!(page_params(&fn_params(&code, "tmux_reveal")).iter().any(|(n, _)| n == "host"), "tmux_reveal keeps host (+page の openRemoteTmuxTab)");
    assert!(page_params(&fn_params(&code, "tmux_open")).iter().any(|(n, _)| n == "host"), "tmux_open keeps host");
}

/// 25. 組を作る純関数と型を外す(この Mac・SSH のマシンの両方)。
#[test]
fn ac129_4_the_dashboard_group_functions_are_gone() {
    let files = ["src/tmux/mod.rs", "src/tmux/remote.rs", "src/commands/tmux.rs"];
    let all: String = files.iter().map(|rel| must_exist(rel)).collect::<Vec<_>>().join("\n");
    for name in ["dashboard_root_index", "dashboard_known_roots", "build_dashboard_groups", "remote_known_roots", "build_remote_dashboard_groups"] {
        assert!(!has_fn(&all, name), "{name} is gone (契約3 の 3)");
    }
    assert!(!all.contains("struct TmuxRootGroup"), "TmuxRootGroup is gone");
    // 残す: リモートの一覧を読む決まった 1 本・attach の引数(Agents のパネル・ssh の root のパネルが使う)
    let remote = must_exist("src/tmux/remote.rs");
    for keep in ["parse_remote_tmux_output", "remote_attach_args", "remote_tmux_host_check"] {
        assert!(has_fn(&remote, keep), "{keep} stays");
    }
    assert!(remote.contains("REMOTE_TMUX_COMMAND"), "REMOTE_TMUX_COMMAND stays");
}

/// 26. File ▸ SSH Machines…(要件98 契約10・11)は残す: メニューの項目と前面の窓への合図。
#[test]
fn ac129_4_file_ssh_machines_stays() {
    let menu = must_exist("src/menu.rs");
    assert!(menu.contains("SSH_MACHINES_ITEM_ID") && menu.contains("MENU_SSH_MACHINES_EVENT"), "menu.rs keeps SSH Machines…");
    let lib = must_exist("src/lib.rs");
    assert!(lib.contains("SSH_MACHINES_ITEM_ID") || lib.contains("MENU_SSH_MACHINES_EVENT"), "lib.rs still dispatches the item");
}

// ---------------------------------------------------------------------------
// AC-129-6 — 安全と不変(契約4)
// ---------------------------------------------------------------------------

/// 27. 要件94 AC-94-12 の禁止の文字列が、足したコードに無い。プロセスを起こさない・ネットワークに出ない(provider を通すほか)・書かない。文言は英語。
#[test]
fn ac129_6_the_new_code_keeps_the_rules_of_ac94_12() {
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
    for rel in [PURE_FILE, COMMAND_FILE, AGENT_WINDOWS_FILE, NEW_WINDOW_FILE] {
        let code = must_exist(rel);
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (要件94 契約12)");
        }
        for needle in ["Command::new(", "std::process", "reqwest", "TcpStream", "http://", "https://", "write_text(", "fs::write", "File::create", "create_dir", "remove_file", "remove_dir", "rename("] {
            assert!(!code.contains(needle), "{rel}: no process, no network of its own, no write: {needle:?}");
        }
        for literal in string_literals(&code) {
            assert!(!literal.chars().any(is_cjk), "{rel}: string literal contains CJK: {literal:?}");
        }
    }
    // 純関数は何も読まない・書かない(値だけ)
    let pure = must_exist(PURE_FILE);
    for needle in ["std::fs", "tokio::fs", "read_to_string(", "read_dir(", "env::var", "home_dir(", "dirs::", "async fn"] {
        assert!(!pure.contains(needle), "{PURE_FILE} reads and writes nothing: {needle:?}");
    }
    let agent_windows = must_exist(AGENT_WINDOWS_FILE);
    let body = fn_body(&agent_windows, "new_window_machine");
    for needle in ["std::fs", "fs::", "read_to_string(", "read_range(", ".stat(", "env::var", "home_dir(", "dirs::"] {
        assert!(!body.contains(needle), "new_window_machine reads and writes nothing: {needle:?}");
    }
    // command はリモートから読むだけ(書く provider の口を呼ばない)
    let command = must_exist(COMMAND_FILE);
    for needle in [".write(", ".write_text(", ".rename(", ".remove(", ".delete(", ".create_dir(", ".mkdir("] {
        assert!(!command.contains(needle), "{COMMAND_FILE} only lists: {needle:?}");
    }
}

/// 28. 依存の集合が変わらない(要件129 の周回の開始時点=2026-12-22 の集合。acceptance_req125.rs と同じ)。
#[test]
fn ac129_6_the_dependency_sets_do_not_change() {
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
