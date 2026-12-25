//! 要件103(Agents の窓の行を押すと、その root の Vellis の窓を開く・前に出す・セッションを Main Area に出す)周回1 の受け入れテスト — Rust の側・command の形・権限・配線・走査
//! (docs/requirements/req-103.md 契約1・4・5)。
//! 対象= AC-103-6(command は `key` だけ・`agents` の窓だけ・パスを Web から受けない)・AC-103-3・4・5 の command の側(先に決めてから動く・窓があれば前に出すだけ・
//! 無ければ root だけの新しい窓を 1 つ・行の key を行き先の窓へ渡すだけでセッションはここで開かない)・AC-103-7 の Rust の部分・AC-103-8 の Rust の部分。
//! 値で確かめる部分(`window_for_root`・`root_open_plan`・`keys_with_root_window`・`AgentRootPending`)は src-tauri/tests/acceptance_req103.rs。
//!
//! ここのテストはソースを読むだけ・mock の窓(`tauri::test`)を作るだけ。利用者の `~/.claude`・`~/.codex`・`~/.ssh/config`・`settings.json`・tmux のサーバーには触れない。
//! プロセスを起こさない。外部につながない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う。純関数と型は acceptance_req103.rs の冒頭)
//! ### `src-tauri/src/commands/agent_root.rs`(新しいファイル。`commands/mod.rs` に `pub mod agent_root;`)— `#[tauri::command]` はこの 3 つだけ
//! - `pub async fn agents_open_root(key: String, window: Window, …) -> Result<AgentRootOpen, String>`(Agents の窓が呼ぶ。Web から来る引数は `key` だけ)
//!   1. 最初の文は `agents_caller(&window)?;`(このファイルの `fn agents_caller(window: &Window) -> Result<(), String>`= `is_agents_window(` で見る。ほかの窓は Err)
//!   2. 窓の一覧と最後に使った順(`WindowManager::window_roots()`・`focus_order()`)と最新の一覧(`AgentsState` の `.snapshot(` か `.last_published(`)から
//!      `root_open_plan(` で決める。`None`(スナップショットに無い key・root の無い行)なら何もせず `AgentRootOpen::Nothing`
//!   3. この関数の本体の `match` に 3 つの腕をじかに書く(走査は `RootOpenPlan::<名前>` から次の `RootOpenPlan::` までをその腕として読む):
//!      - `RootOpenPlan::Terminal` → 要件94 の `agents_focus_session(` をそのまま呼ぶ → `AgentRootOpen::Terminal`
//!      - `RootOpenPlan::Focus` → `get_window(` でその窓を引き、`.unminimize(` と `.set_focus(`(このファイルの関数 1 つにまとめてもよい)。`session_key` があれば
//!        `emit_to(<その窓のラベル>, AGENTS_OPEN_ROW_EVENT, AgentsOpenRow { key })`。`create_window(` と引き渡しの `.set(` は呼ばない → `AgentRootOpen::Focused`
//!      - `RootOpenPlan::Open` → `create_window(&app, None, Some(root), Vec::new(), None)`(要件59 と同じ作り= path なし・root だけ・展開なし・Web なし。
//!        このファイルで `create_window(` を呼ぶのはここ 1 か所)。`session_key` があれば、返ったラベルで `AgentRootPending` に `.set(`。`emit_to(` は呼ばない → `AgentRootOpen::Opened`
//!   - `create_window` は中で `window_manager` のロックを取るので、ロックを持ったまま呼ばない
//! - `pub … fn agents_root_windows(window: Window, …) -> Result<Vec<String>, String>`(Agents の窓が呼ぶ。Web から来る引数は無い)
//!   = 最初の文は `agents_caller(&window)?;`。`keys_with_root_window(` の答え(押すと既にある窓が前に出る行の key)
//! - `pub … fn agent_root_pending(window: Window, …) -> Result<Option<String>, String>`(新しく開いた文書の窓が起動のときに 1 回呼ぶ。Web から来る引数は無い)
//!   = 最初の文は `let label = caller(&window)?;`(このファイルの `fn caller`= `terminal_allowed(` で見る。文書の窓だけ)。`AgentRootPending` の `.take(&label)`
//!   (自分のラベルの分だけ。受け取った窓は、その key で要件102 の `agent_panel_open` を呼ぶ=周回2)
//! - このファイルは、セッションを自分で開かない(`agent_panel`・`plan_for_key(`・tmux・`claude attach`・PTY に触れない)。ファイルを読まない・プロセスを起こさない・ネットワークに出ない
//! ### `src-tauri/src/commands/gate.rs`(名前を足すだけ)
//! - `AGENTS_WINDOW_COMMANDS` の末尾に `"agents_open_root"`・`"agents_root_windows"`(この順)。`agent_root_pending` は載せない(文書の窓の command)
//! ### `src-tauri/src/lib.rs`
//! - `pub mod agent_root;`・`.manage(agent_root::AgentRootPending::default())`
//! - `WindowEvent::Destroyed` で `AgentRootPending` の `.forget(window.label())`。`on_page_load` では忘れない(新しい窓の最初の読み込みで消えてしまう)
//! - 両方の `generate_handler!` に `commands::agent_root::agents_open_root`・`commands::agent_root::agents_root_windows`・`commands::agent_root::agent_root_pending` を
//!   この順で、`claude_attach_open` の直後(webdriver 版は `__test_list_windows` の前)に足す(92 / 91 → 95 / 94)
//! ### 追補(周回2b・2026-12-11): root を選んだ印を付ける所・消す所(契約2 の 6。関数の形と `window_roots()` の決まりは acceptance_req103.rs の冒頭)
//! 今ある行は消さない・書き換えない(要件48 追補m の `acceptance_req48m.rs` と要件92 の `acceptance_req92b.rs` が、`handle_switch_root` と `set_root` の本体の
//! `root_uri = Some(`・`root_watch = None`・`dir_watches.clear()` などを固定している)。1 行ずつ足す。
//! - `src-tauri/src/commands/root.rs` の `set_root`: `win_state.root_uri = Some(new_root.clone());` の直後(間に `.await` も `drop(` も挟まない=同じロックの中)に
//!   `win_state.mark_root_selected();` を 1 回
//! - `src-tauri/src/ipc/handler.rs` の `handle_switch_root`: 同じく `win_state.root_uri = Some(new_root.clone());` の直後に `win_state.mark_root_selected();` を 1 回。
//!   `handle_switch_root_request`(依頼を受けただけ)は印に触れない。`switch_root_confirmed` は今までどおり `handle_switch_root(` に任せる
//! - `src-tauri/src/commands/app.rs` の `init_window`: `win_state_mut.root_uri = Some(root_uri.clone());`(今のまま)と同じロックの中で
//!   `win_state_mut.clear_root_selected();` を 1 回。`mark_root_selected` は呼ばない(起動したフォルダは、利用者が選んだ root ではない)
//! - `mark_root_selected`・`clear_root_selected` の名前が出てくるのは、定義の `window/manager.rs` と上の 3 つのファイルだけ
//! ### 追補(周回3・2026-12-11): 確かめ 1 回目の指摘 1・3・5 の直し(値の側と `WindowState` の 2 つの関数の形は acceptance_req103.rs の冒頭)
//! **1. 同じ root の窓が 2 つ開かない(AC-103-3)** — `agents_open_root` は、窓の一覧を読む前に順番(`AgentRootPending::opening()`)を取り、答えるまで持つ
//! - 本体の 2 つ目の文(`agents_caller(&window)?;` の次)は `let _<名前> = <AgentRootPending の State の引数>.opening().await;`
//!   (名前は `_` で始めて 1 文字以上続ける=`let _ = …` はその場で順番を返してしまう)。その後に、窓の一覧・最後に使った順・スナップショットを読み、決め、動く
//! - その名前は本体でもう出てこない(`drop(…)` しない・動かさない・同じ名前で `let` しない)。本体のいちばん外の文なので、窓を作り(`create_window(`)、
//!   行の key を残す(`.set(`)まで持ったままになる。`.opening()` は本体で 1 回だけ(`Open` の腕ではもう取らない。tokio の `Mutex` は入れ子で取れない)
//! - `agent_root_pending` は今までどおり、`.take(&label)` の前に同じ順番を待つ(`let _<名前> = ….opening().await;`)。窓を作った押下が key を残し終えてから受け取る
//! **3. root を開けなかった窓(契約2 の 6・契約1 の 5)** — 今ある行は消さない・書き換えない・並べ替えない。行を足す
//! - `src-tauri/src/commands/app.rs` の `init_window`:
//!   - 窓の状態を引いた後(その `?` が、控えより前にある唯一の出口)・失敗しうる最初の手順(`Uri::parse(`・`current_dir`・`.resolve(`・`.list(`)より前に、
//!     その窓の状態に `.mark_root_failed()` を 1 回
//!   - root を書く行 `win_state_mut.root_uri = Some(root_uri.clone());` と同じ所(間に `.await` も `drop(` も挟まない)に `win_state_mut.clear_root_failed();` を 1 回。
//!     `.list(` より後
//!   - `.mark_root_failed()` から `.clear_root_failed()` までの間で `window_manager` のロックを放さない(`drop(` も、取り直しの `.lock(` も無い。今の作りのまま)
//! - `src-tauri/src/commands/root.rs` の `set_root`・`src-tauri/src/ipc/handler.rs` の `handle_switch_root`: `win_state.root_uri = Some(new_root.clone());` の後・
//!   同じロックの中(間に `.await` も `drop(` も挟まない)に `win_state.clear_root_failed();` を 1 回。`mark_root_failed` は呼ばない
//! - `mark_root_failed` の名前が出てくるのは、定義の `window/manager.rs` と `commands/app.rs` だけ。`clear_root_failed` は、定義と上の 3 つのファイルだけ
//! - `WindowState`・`WindowArgs`・`WindowRoot` に公開の欄を足さない(控えは `WindowState` の非公開の欄)
//! **5. root を実際のパスにそろえる所は async のワーカーで動かさない** — `canonicalize` は切れたネットワークのボリュームで長く止まりうる
//! - `root_open_plan(` は `agents_open_root` の本体に、`keys_with_root_window(` は `agents_root_windows` の本体に、今までどおり 1 回ずつ書く。ただしどちらも
//!   `spawn_blocking(move || …)`(`tauri::async_runtime::spawn_blocking`。型引数は書かない)に渡すクロージャの中に書く。または、渡された引数をそのまま
//!   `spawn_blocking(<引数>)` に渡す**このファイルの**関数(`commands/tmux.rs` の `blocking` と同じ形。名前は自由)に渡すクロージャの中に書く
//! - `commands/tmux.rs` の `blocking` は借りない(失敗の文が tmux のもの。このファイルは今までどおり `tmux` の名前を出さない)
//! - このファイルから `window_for_root(` をじかに呼ばない(実際のパスにそろえる所へは、上の 2 つを通ってだけ行く)。`canonicalize(` は今までどおり `window/for_root.rs` だけ
//! - 要件102 の `agent_panel_list`・`agent_panel/**` は変えない(このテストも求めない)
//!
//! ## 赤の源
//! `vellis_lib::agent_root` が無いのでコンパイルで赤。`AGENTS_WINDOW_COMMANDS` に 2 つが無く、`generate_handler!` に 3 つが無く、`commands/agent_root.rs` が無い。
//! 周回2b の追補: `set_root`・`handle_switch_root` に `.mark_root_selected()` が無く、`init_window` に `.clear_root_selected()` が無く、`window/manager.rs` に
//! 2 つの関数が無いので、末尾の 3 本が赤(このファイルはコンパイルは通る)。
//! 周回3 の追補(このファイルはコンパイルは通る。赤は走査):
//! - `ac103_3_a_press_takes_its_turn_before_it_reads_the_windows_…`: 今の `agents_open_root` は 2 つ目の文で窓の一覧を読み、`.opening()` は `Open` の腕の中
//! - `ac103_1_init_window_notes_a_root_it_has_not_opened_…`・`ac103_1_selecting_a_root_clears_the_note_…`・`ac103_1_the_note_is_made_by_init_window_only_…`:
//!   `mark_root_failed`・`clear_root_failed` がどこにも無い
//! - `ac103_8_the_real_path_lookups_run_on_a_blocking_thread_…`: `root_open_plan(`・`keys_with_root_window(` を async の本体からじかに呼んでいる
//!
//! ## 判断の記録(test-writer 2026-12-11 周回1)
//! - command は 3 つ: 押したとき(`agents_open_root`)・説明の出し分け(`agents_root_windows`)・新しい窓への引き渡し(`agent_root_pending`)。
//!   既にある窓へはイベント、新しい窓へは起動のときの引き渡し(前例= `branches_startup`)。`WindowArgs` には欄を足さない
//! - 契約4 の 3「足す command は agents の窓だけに通す」: gate は `agents` の窓に通す名前を決める所で、文書の窓は今までどおり全部通す(要件94 の作りを変えない)。
//!   そこで Agents の窓の 2 つは本体の最初の文でも呼び出し元を確かめる(文書の窓から呼んでも Err)。`agent_root_pending` は文書の窓の command なので gate に載せず、
//!   `agents` の窓からは呼べない(受け取るのは自分のラベルに渡された key だけで、引数は無い)
//! - 本物の command は `AppState`(`tauri::Wry`)が要るので mock では呼べない。gate は名前で決めるので、同じ名前の probe で通る・通らないを見る(要件94 ステージ2 と同じ流儀)
//! - セッションを出すところは「行き先の窓が要件102 の `agent_panel_open` を同じ key で呼ぶ」。Rust の新しいコードがセッションを開く道を持たないことを走査で固定する
//!   (同じ関数を通る=入口が 1 つ。Web の側の配線は周回2)
//! - `AgentRootPending` を受け取る前の窓が閉じたら忘れる。ページの読み込みでは忘れない(忘れると、開いたばかりの窓が受け取る前に消える)
//! - 依存・capability・CSP の固定は acceptance_req102.rs の `ac102_15_*`・acceptance_req94_safety.rs の `ac94_13_*`・acceptance_req74.rs / req76d.rs がそのまま見る
//!   (同じ表を 2 か所に持たない)。ここでは新しいコードの側(常に手前を触らない・窓を自分で作らない・前からある関数の形)だけを見る
//!
//! ## 判断の記録(test-writer 2026-12-11 周回2b の追補)
//! - 印を付ける所は「root を書く行の直後・同じロックの中」と固定した(`window_roots()` が、root だけ新しくて印の無い窓を見ないように)
//! - `init_window` の `root_uri` の代入は今の行のまま残す(選択画面の窓かどうかで分けない。窓自身の command が読む値を変えない=契約5 の 2)
//! - 印の名前が出てくるファイルを数えて固定した(印を付ける道が増えると、選んでいない窓が見つかるようになる。`register_window` や要件103 の command で付けない)
//!
//! ## 判断の記録(test-writer 2026-12-11 周回3=確かめ 1 回目の指摘 1・3・5 の直し)
//! - 周回1・2b の走査は 1 本も書き換えていない(3 つの直しの形は、今ある走査をそのまま通る: 最初の文は `agents_caller(&window)?;` のまま・`root_open_plan(` は
//!   3 つの腕より前の本体にある・`create_window(` は 1 か所・`.spawn(` は `spawn_blocking(` に当たらない・印の 2 つの名前の回数とファイルは変わらない)。足しただけ
//! - 指摘 1: 「順番を先に取る」を、本体の 2 つ目の文の形で固定した(位置で固定すれば、その前に窓の一覧やスナップショットを読む余地が無い)。持ち続けることは
//!   「名前がもう出てこない」で固定した(本体のいちばん外の `let` は、名前を書かない限り関数の終わりまで生きる)
//! - 指摘 3: `init_window` は「初めに控え、開けたら消す」(理由は acceptance_req103.rs の判断の記録)。控えより前の出口を数えて固定した(`?` と `return` で
//!   合わせて 1 つまで=窓の登録が無いとき)。後から失敗の道を足しても、控えより後ろなら漏れない
//! - 指摘 5: 「クロージャの中に書く」まで見る(`spawn_blocking(f(root_open_plan(…)))` のように引数を先に計算する形は、async のワーカーで動く)。
//!   包む関数をこのファイルのものに限ったのは、`commands/tmux.rs` の `blocking` の失敗の文が `tmux did not answer` だから
//! - 公開の欄を数えて固定した(`WindowState` 5 つ・`WindowArgs` 6 つ・`WindowRoot` 2 つ)。控えは関数 2 つで読み書きし、欄は外に出さない

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

use vellis_lib::agent_root::{
    AgentRootOpen, AGENTS_OPEN_ROOT_COMMAND, AGENTS_OPEN_ROW_EVENT, AGENTS_ROOT_WINDOWS_COMMAND, AGENT_ROOT_PENDING_COMMAND,
};
use vellis_lib::agents::{is_agents_window, AGENTS_WINDOW_LABEL};
use vellis_lib::commands::gate::{app_command_allowed, gated, AGENTS_WINDOW_COMMANDS, COMMAND_NOT_ALLOWED_PREFIX};
use vellis_lib::terminal::terminal_allowed;

/// 足す command(`generate_handler!` に並べる順)。
const ROOT_COMMANDS: [&str; 3] = ["agents_open_root", "agents_root_windows", "agent_root_pending"];
/// そのうち Agents の窓が呼ぶもの(`AGENTS_WINDOW_COMMANDS` の末尾にこの順)。
const AGENTS_SIDE: [&str; 2] = ["agents_open_root", "agents_root_windows"];

const COMMANDS_FILE: &str = "src/commands/agent_root.rs";
const PURE_FILE: &str = "src/agent_root.rs";
const FOR_ROOT_FILE: &str = "src/window/for_root.rs";

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req102b.rs と同じ流儀)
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

/// 新しい command のファイル(コメントの外)。無ければここで赤。
fn commands_code() -> String {
    let code = code_of(COMMANDS_FILE);
    assert!(!code.trim().is_empty(), "{COMMANDS_FILE} must exist (the three commands of 要件103 live in a file of their own)");
    code
}

/// 本要件で足す 3 つのファイル(コメントの外)。無ければここで赤。
fn new_sources() -> Vec<(&'static str, String)> {
    [COMMANDS_FILE, PURE_FILE, FOR_ROOT_FILE]
        .into_iter()
        .map(|rel| {
            let code = code_of(rel);
            assert!(!code.trim().is_empty(), "{rel} must exist");
            (rel, code)
        })
        .collect()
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

/// `fn <name>(`(型引数があれば `fn <name><…>(`)の `(` の位置。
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

/// `fn <name>(…) -> <ここ> {` の戻り値の型(空白を詰めたもの)。
fn fn_return(code: &str, name: &str) -> String {
    let params_close = matching_close(code, fn_params_open(code, name));
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    squash(code[params_close + 1..open].trim().trim_start_matches("->"))
}

/// `#[tauri::command]` の直後の `fn <name>(…)` の引数の文字面。
fn command_params(code: &str, name: &str) -> String {
    let at = code.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("{COMMANDS_FILE} must define `fn {name}(`"));
    let attr = code[..at].rfind("#[tauri::command]").unwrap_or_else(|| panic!("{name} must follow #[tauri::command]"));
    assert!(!code[attr..at].contains("fn "), "{name} must be the fn right after its #[tauri::command] attribute");
    fn_params(code, name)
}

/// かっこの外のカンマで分ける(`<…>` の中のカンマでも切らない)。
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

/// 引数を (名前, 型) に分ける。
fn param_list(params: &str) -> Vec<(String, String)> {
    split_top_level(params)
        .into_iter()
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (name, ty) = p.split_once(':').unwrap_or((p.as_str(), ""));
            (name.trim().trim_start_matches("mut ").to_string(), squash(ty))
        })
        .collect()
}

/// Tauri が入れる引数(窓・状態・アプリ)を除いた、Web から来る引数の (名前, 型)。
fn page_params(params: &str) -> Vec<(String, String)> {
    param_list(params)
        .into_iter()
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

/// このファイルで定義している関数の名前。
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

/// `agents_open_root` の本体のうち、`RootOpenPlan::<name>` から次の `RootOpenPlan::`(無ければ本体の終わり)まで=その腕。
fn plan_arm(body: &str, name: &str) -> String {
    let marker = format!("RootOpenPlan::{name}");
    assert_eq!(
        body.matches(&marker).count(),
        1,
        "agents_open_root names `{marker}` once — the arm of its match (the three arms are written in the command's own body): {body}"
    );
    let rest = &body[body.find(&marker).unwrap() + marker.len()..];
    rest[..rest.find("RootOpenPlan::").unwrap_or(rest.len())].to_string()
}

fn open_root_body() -> String {
    fn_body(&commands_code(), "agents_open_root")
}

/// `marker` の後ろの最初の `{ … }`(`marker` が出るたびに 1 つ)。
fn blocks_after(code: &str, marker: &str) -> Vec<String> {
    code.match_indices(marker)
        .filter_map(|(at, _)| {
            let open = code[at..].find('{')? + at;
            Some(code[open..=matching_close(code, open)].to_string())
        })
        .collect()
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

// ---------------------------------------------------------------------------
// AC-103-6 安全: 名前・権限(契約4 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac103_6_the_names_of_the_commands_and_of_the_event_are_fixed() {
    assert_eq!(AGENTS_OPEN_ROOT_COMMAND, "agents_open_root");
    assert_eq!(AGENTS_ROOT_WINDOWS_COMMAND, "agents_root_windows");
    assert_eq!(AGENT_ROOT_PENDING_COMMAND, "agent_root_pending");
    assert_eq!(AGENTS_OPEN_ROW_EVENT, "agents_open_row");
    assert_eq!([AGENTS_OPEN_ROOT_COMMAND, AGENTS_ROOT_WINDOWS_COMMAND, AGENT_ROOT_PENDING_COMMAND], ROOT_COMMANDS);
    assert!(
        AGENTS_OPEN_ROW_EVENT.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'),
        "an event name Tauri accepts (letters, digits and _ like agents_show_terminal)"
    );
}

#[test]
fn ac103_6_the_agents_window_may_call_the_two_and_none_of_the_document_windows_commands() {
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): 末尾に要件104 の 2 つ(agents_open_usage・usage_limits)が続くので、
    // 「末尾の 2 つ」を「agents_set_remote_hosts の直後の 2 つ(=要件103 が足した時の末尾)」に改め、数を 9 → 11 にした。
    // 要件110 の main への取り込み(2026-12-15・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): agents_set_remote_hosts の直後に
    // 要件110 の agents_end_session が入ったので、2 つはその直後(要件94 の 7 つ + 要件110 の 1 つのあと)。並びは変えない。
    let after = AGENTS_WINDOW_COMMANDS.iter().position(|c| *c == "agents_set_remote_hosts").expect("agents_set_remote_hosts") + 1;
    assert_eq!(AGENTS_WINDOW_COMMANDS.get(after), Some(&"agents_end_session"), "要件110's command follows agents_set_remote_hosts");
    let tail = &AGENTS_WINDOW_COMMANDS[after + 1..after + 3];
    assert_eq!(tail, &AGENTS_SIDE, "the two joined the Agents window's own commands at the end of 要件94's, in this order");
    for cmd in AGENTS_SIDE {
        assert_eq!(AGENTS_WINDOW_COMMANDS.iter().filter(|c| **c == cmd).count(), 1, "{cmd} is listed once");
        assert!(app_command_allowed("agents", cmd), "{cmd} is callable from the Agents window (契約4 の 3)");
    }
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): Agents の窓の右クリックの End Session…(`agents_end_session`。agents_set_remote_hosts の直後)が入る。main への取り込み(2026-12-15)で要件104 の 2 つと合わせて 11 → 12。末尾の 2 つは変えない。
    // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1・2): Agents の窓の Rename Session… の tmux_rename_session を末尾に足して 12 → 13。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Show Window の agents_show_root_window を agents_root_windows の直後に足して 13 → 14(上の 2 つの並びは変えない)。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): New Window の agents_new_window を agents_show_root_window の直後に足して 14 → 15(上の 2 つの並びは変えない)。
    assert_eq!(AGENTS_WINDOW_COMMANDS.len(), 15, "要件94 の 7 つ + 要件103 の 2 つ + 要件104 の 2 つ + 要件110 の 1 つ + 要件116 の 1 つ + 要件124 の 1 つ + 要件125 の 1 つ — nothing else is opened to the Agents window");

    // 新しい窓への引き渡しは文書の窓の command。Agents の窓には開けない。
    assert!(!AGENTS_WINDOW_COMMANDS.contains(&"agent_root_pending"));
    assert!(!app_command_allowed("agents", "agent_root_pending"), "the hand-off of a new window is not the Agents window's to take");

    // 文書の窓の command は、本要件の後も Agents の窓に開いていない(新しい窓・root・文書・ターミナル・要件102 のパネル)。
    for cmd in [
        "new_window", "set_root", "switch_root_confirmed", "init_window", "open_document", "save_document", "list_dir", "list_history",
        "terminal_spawn", "terminal_write", "terminal_kill", "tmux_pane_path",
        "agent_panel_list", "agent_panel_set_shown", "agent_panel_open", "agent_panel_new_session", "claude_attach_open",
        "agents_report_records", "agents_terminal_shown", "agents_show_window", "branches_startup",
        // 似た名前も通らない(一覧にある名前だけ)。
        "agents_open_roots", "agent_open_root", "agents_open_root ", "agents_open", "open_root", "agents_root_window", "agents_root_pending", "",
    ] {
        assert!(!app_command_allowed("agents", cmd), "{cmd:?} must not be callable from the Agents window");
    }

    // gate のほかの窓への決まりは変えない(名前を足すだけ): 文書の窓は今までどおりどの command も gate を通る。
    for label in ["main", "vellis-1", "vellis-42"] {
        for cmd in ROOT_COMMANDS.iter().chain(["new_window", "agent_panel_open", "agents_snapshot", "get_theme"].iter()) {
            assert!(app_command_allowed(label, cmd), "{label}: {cmd} passes the gate like every app command (the gate only narrows the Agents window)");
        }
    }

    let gate = code_of("src/commands/gate.rs");
    for cmd in AGENTS_SIDE {
        assert_eq!(gate.matches(&format!("\"{cmd}\"")).count(), 1, "gate.rs lists \"{cmd}\" once");
    }
    assert!(!gate.contains("agent_root_pending"), "gate.rs does not name the document windows' hand-off");
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1・AC-125-3): gate.rs に Agents の窓の "agents_new_window" が入ったので、
    // 文書の窓の command `new_window` の判定を部分文字列から、引用符つきの名前そのもの("new_window")に改めた(ほかの 5 つは今までどおり部分文字列)。
    for cmd in ["agent_panel_list", "agent_panel_set_shown", "agent_panel_open", "agent_panel_new_session", "claude_attach_open"] {
        assert!(!gate.contains(cmd), "gate.rs still does not list {cmd} (要件102 契約11 の 5 のまま)");
    }
    assert!(!gate.contains("\"new_window\""), "gate.rs still does not list new_window (要件102 契約11 の 5 のまま)");
}

// mock の gate で通る・通らないを見るための、同じ名前の probe(本物の command は AppState が要るので mock では呼べない)。
#[tauri::command]
fn agents_open_root(key: String) -> String {
    format!("asked {key}")
}

#[tauri::command]
fn agents_root_windows() -> Vec<String> {
    vec!["pid:1".to_string()]
}

#[tauri::command]
fn agent_root_pending() -> Option<String> {
    Some("pid:1".to_string())
}

#[tauri::command]
fn probe_not_allowed() -> &'static str {
    "never"
}

#[test]
fn ac103_6_the_gate_lets_the_two_names_through_from_the_agents_window_and_refuses_the_hand_off() {
    let app = mock_builder()
        .invoke_handler(gated(tauri::generate_handler![agents_open_root, agents_root_windows, agent_root_pending, probe_not_allowed]))
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let agents = WebviewWindowBuilder::new(&app, AGENTS_WINDOW_LABEL, WebviewUrl::default()).build().expect("agents webview");

    let opened = get_ipc_response(&agents, invoke_request("agents_open_root", serde_json::json!({ "key": "pid:4101" })));
    assert_eq!(
        opened.map(|b| b.deserialize::<String>().unwrap()),
        Ok("asked pid:4101".to_string()),
        "agents_open_root passes the gate from `agents`, with its `key` argument"
    );
    let listed = get_ipc_response(&agents, invoke_request("agents_root_windows", serde_json::json!({})));
    assert_eq!(listed.map(|b| b.deserialize::<Vec<String>>().unwrap()), Ok(vec!["pid:1".to_string()]), "agents_root_windows passes too");

    for refused in ["agent_root_pending", "probe_not_allowed"] {
        let answer = get_ipc_response(&agents, invoke_request(refused, serde_json::json!({})));
        let error = answer.expect_err("a name outside AGENTS_WINDOW_COMMANDS is refused before its body runs");
        assert_eq!(
            error.as_str().unwrap_or_default(),
            format!("{COMMAND_NOT_ALLOWED_PREFIX}{refused}"),
            "{refused} from the Agents window"
        );
    }

    // 新しく開いた文書の窓は、引き渡しを受け取りに来られる。
    let document = WebviewWindowBuilder::new(&app, "vellis-1", WebviewUrl::default()).build().expect("document webview");
    let pending = get_ipc_response(&document, invoke_request("agent_root_pending", serde_json::json!({})));
    assert_eq!(
        pending.map(|b| b.deserialize::<Option<String>>().unwrap()),
        Ok(Some("pid:1".to_string())),
        "agent_root_pending passes the gate from a document window"
    );
}

#[test]
fn ac103_6_the_three_commands_follow_claude_attach_open_in_both_handler_lists() {
    let lib = code_of("src/lib.rs");
    let lists = generate_handler_lists(&lib);
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in ROOT_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once: {list:?}");
        }
        let anchor = list.iter().position(|n| n == "claude_attach_open").expect("claude_attach_open");
        assert_eq!(
            list.get(anchor + 1..anchor + 1 + ROOT_COMMANDS.len()),
            Some(&ROOT_COMMANDS.map(String::from)[..]),
            "{which}: the 3 follow claude_attach_open in this order"
        );
    }
    // main への取り込み(2026-12-12): #989 の terminal_set_clipboard が入って 96 / 95。
    // 要件107 で改めた(2026-12-12 由谷承認 R1): ssh の接続先を見る command `terminal_ssh_status` を両方の一覧の retain_documents の直後に 1 つ足して 97 / 96(並び・名前のほかの assert は変えない)。
    // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): Usage の窓の command 3 つ(agents_open_usage・usage_limits・usage_report)を両方の一覧の agent_root_pending の直後に足して 100 / 99(並び・名前のほかの assert は変えない)。
    // 要件120 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-120.md 契約1・2・9): リモートのターミナルへの落とし込みの command 2 つ(terminal_send_drop・terminal_send_local_drop)を両方の一覧の terminal_ssh_status の直後に足して 103 / 102(並び・名前のほかの assert は変えない)。
    // 要件121 で改めた(2026-12-20・仕様の変更に合わせる。根拠= req-121.md 契約3・5・6): Explorer の送りの command 8 つ(explorer_upload_conflicts・begin・make_dir・file_start・chunk・file_end・abort・finish)を両方の一覧の terminal_send_local_drop の直後に足して 111 / 110(並び・名前のほかの assert は変えない)。
    // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): agents_show_root_window を両方の一覧の agents_end_session の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 102 / 101。
    // 取り込み(2026-12-22): main(要件120・121)の固定に要件124 の agents_show_root_window の 1 本を合わせる。
    // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command `agents_new_window` を両方の一覧の agents_show_root_window の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 103 / 102。
    // 取り込み(2026-12-22): main(要件120・121・124)の固定に要件125 の agents_new_window の 1 本を合わせる。
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約2 の 5): リモートのフォルダの一覧の command `list_remote_folders` を両方の一覧の list_dir の直後に 1 つ足して 104 / 103(並び・名前のほかの assert は変えない)。
    // 取り込み(2026-12-22): main(要件120・121・124・125)の固定に要件129 の list_remote_folders の 1 本を合わせる。
    // 要件130 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-130.md 契約3 の 1): メニューの一覧を返す command(keyboard_shortcuts)が get_theme の直後に入り 115 / 114。
    assert_eq!(lists[0].len(), 115, "webdriver list: 92 + terminal_set_clipboard (#989) + 3 (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[1].len(), 114, "default list: 91 + terminal_set_clipboard (#989) + 3 (要件103) + 3 usage commands (要件104) + agents_end_session (要件110) + 2 remote drop commands (要件120) + 8 explorer upload commands (要件121) + keyboard_shortcuts (要件130)");
    assert_eq!(lists[0].last().map(String::as_str), Some("__test_list_windows"), "the webdriver helper stays last");
    // 要件104 で改めた(同上): 既定の一覧の最後は要件103 の 3 つでなく、その直後に続く要件104 の 3 つになる。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3)。main への取り込み(2026-12-15)で要件104 に合わせた: 行を終わらせる command `agents_end_session` を両方の一覧の要件104 の 3 つ(… usage_report)の直後(webdriver 版は __test_list_windows の前)に 1 つ足して 101 / 100(既定の一覧は要件104 の 3 つのあとに agents_end_session で終わる)。
    let pending = lists[1].iter().position(|n| n == "agent_root_pending").expect("agent_root_pending");
    assert_eq!(
        &lists[1][pending + 1..],
        // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): 要件110 の command の後に agents_show_root_window が続く。
        // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): その後に agents_new_window が続く。
        &["agents_open_usage", "usage_limits", "usage_report", "agents_end_session", "agents_show_root_window", "agents_new_window"].map(String::from),
        "the default list ends with the three, then 要件104's three, then 要件110's command, then 要件124's, then 要件125's"
    );

    assert_eq!(
        squash(&lib)
            .matches("commands::agent_root::agents_open_root,commands::agent_root::agents_root_windows,commands::agent_root::agent_root_pending,")
            .count(),
        2,
        "both lists register the three from commands::agent_root"
    );
    assert!(lib.contains("pub mod agent_root;"), "lib.rs declares `pub mod agent_root;`");
    assert!(code_of("src/commands/mod.rs").contains("pub mod agent_root;"), "commands/mod.rs declares `pub mod agent_root;`");
    assert!(code_of("src/window/mod.rs").contains("pub mod for_root;"), "window/mod.rs declares `pub mod for_root;`");
}

// ---------------------------------------------------------------------------
// AC-103-6 安全: command は key だけを受ける・呼び出し元を先に確かめる(契約4 の 1・2・3)
// ---------------------------------------------------------------------------

#[test]
fn ac103_6_the_commands_take_the_key_only_and_check_the_caller_first() {
    let code = commands_code();
    assert_eq!(code.matches("#[tauri::command]").count(), 3, "{COMMANDS_FILE} holds the three commands and no other");

    let wanted: [(&str, &[(&str, &str)], &str, &str); 3] = [
        // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の Open and Detach Others): 省略できる
        // `detach_others: Option<bool>`(ページの `detachOthers`)を足す。パスや窓を受けない・呼び出し元を先に確かめるのはそのまま
        ("agents_open_root", &[("key", "String"), ("detach_others", "Option<bool>")], "agents_caller(&window)?;", "Result<AgentRootOpen,String>"),
        // 要件106 の R2 の範囲(2026-12-12 オーケストレーター): 答えは key と名前の組の一覧(契約4 の 3)。key だけを受け・呼び出し元を先に確かめるのはそのまま
        ("agents_root_windows", &[], "agents_caller(&window)?;", "Result<Vec<RootWindowName>,String>"),
        // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): 新しい窓に渡すのは key だけでなく detach も
        // (`{ key, detachOthers? }`= AgentsOpenRow)。引数なし・呼び出し元を先に確かめるのはそのまま
        ("agent_root_pending", &[], "letlabel=caller(&window)?;", "Result<Option<AgentsOpenRow>,String>"),
    ];
    for (cmd, from_page, first_statement, answer) in wanted {
        let params = command_params(&code, cmd);
        assert!(squash(&params).contains("window:Window"), "{cmd} takes the calling Window: {params}");
        let page = page_params(&params);
        let wanted_page: Vec<(String, String)> = from_page.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect();
        assert_eq!(page, wanted_page, "{cmd} takes only {from_page:?} from the page (契約4 の 1): {params}");
        for (name, _) in &page {
            for forbidden in [
                "path", "root", "uri", "url", "dir", "folder", "cwd", "host", "machine", "label", "window_label", "target", "session", "session_id", "tty",
                "pid", "pane", "command", "program", "args", "name",
            ] {
                assert_ne!(name, forbidden, "{cmd} must not take `{forbidden}` from the page");
            }
        }
        assert!(
            squash(&fn_body(&code, cmd)).starts_with(first_statement),
            "{cmd} checks the caller before anything else (`{first_statement}`)"
        );
        assert_eq!(fn_return(&code, cmd), answer, "{cmd} answers {answer}");
    }
    assert!(code.contains("pub async fn agents_open_root("), "agents_open_root is async (create_window is)");
}

#[test]
fn ac103_6_the_callers_are_told_apart_by_the_exact_label() {
    let code = commands_code();
    let agents_caller = fn_body(&code, "agents_caller");
    assert!(calls(&agents_caller, "is_agents_window"), "agents_caller() lets the Agents window only (is_agents_window): {agents_caller}");
    assert!(agents_caller.contains("Err("), "… and refuses every other window: {agents_caller}");
    assert!(squash(&fn_params(&code, "agents_caller")).starts_with("window:&Window"), "agents_caller(window: &Window)");
    let caller = fn_body(&code, "caller");
    assert!(calls(&caller, "terminal_allowed"), "caller() lets the document windows only (terminal_allowed, as 要件76・95・102): {caller}");
    assert!(caller.contains("Err("), "… and refuses every other window: {caller}");

    // その 2 つの判定が分けるもの(値)。
    assert!(is_agents_window("agents"));
    for label in ["main", "vellis-1", "vellis-42", "print-1", "web-1", "agents-2", "Agents", "agents ", ""] {
        assert!(!is_agents_window(label), "{label:?} is not the Agents window: agents_open_root / agents_root_windows refuse it");
    }
    for label in ["main", "vellis-1", "vellis-42"] {
        assert!(terminal_allowed(label), "{label} is a document window: it may take its hand-off");
    }
    for label in ["agents", "print-1", "print-01ARZ3NDEKTSV4RRFFQ69G5FAV", "web-1", "vellis-", "vellis-x", ""] {
        assert!(!terminal_allowed(label), "{label:?} is not a document window: agent_root_pending refuses it");
    }
}

#[test]
fn ac103_6_nothing_but_the_key_reaches_the_new_code_from_the_page() {
    let sources = new_sources();
    for (rel, code) in &sources {
        if *rel != COMMANDS_FILE {
            assert!(!code.contains("#[tauri::command]"), "{rel}: no command outside {COMMANDS_FILE}");
            assert!(!code.contains("tauri::") && !code.contains("AppHandle"), "{rel}: decides from values only (no window, no app handle)");
        }
        // ページから来る値を受ける口は command の引数だけ: イベントを聞かない・ページの JSON を型に読まない。
        for needle in [".listen(", ".listen_any(", ".once(", ".once_any(", "Deserialize", "serde_json::from_", "InvokeBody", "Channel<"] {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (the page hands over the row's key and nothing else)");
        }
    }
    // 3 つの command 全部で、ページから来る引数は `key: String` の 1 つ。
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h): Agents の窓の Open and Detach Others): agents_open_root の
    // 省略できる `detach_others: Option<bool>` を足す(行を決めるのは今までどおり key だけ。パス・窓・ホストは受けない)。
    let code = commands_code();
    let all: Vec<(String, String)> = ROOT_COMMANDS.iter().flat_map(|cmd| page_params(&command_params(&code, cmd))).collect();
    assert_eq!(
        all,
        vec![("key".to_string(), "String".to_string()), ("detach_others".to_string(), "Option<bool>".to_string())],
        "what comes from the page in all: the row's key (契約4 の 1・2) and, for Open and Detach Others, the detach (要件110 契約1 (h))"
    );

    // 開く root・前に出す窓・渡す key は、決めた結果(RootOpenPlan)から取る。
    let body = fn_body(&code, "agents_open_root");
    assert!(calls(&body, "root_open_plan"), "the row is looked up again in Rust: {body}");
    assert!(code.contains(".snapshot(") || code.contains(".last_published("), "… in the list AgentsState holds (the latest snapshot)");
    assert!(
        reaches(&code, &body, ".window_roots(") && reaches(&code, &body, ".focus_order("),
        "… against the windows the WindowManager knows, and the order they were used in: {body}"
    );
    // 設定やホストの一覧を読み直して決めない(ホストはスナップショットのマシンの名前)。
    for needle in ["read_remote_hosts(", "default_settings_path(", "ssh_config", "settings.json", "remote_hosts"] {
        assert!(!code.contains(needle), "{COMMANDS_FILE}: must not contain {needle:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-103-3 窓があれば前に出す・無ければ新しい窓を 1 つ(契約1 の 2 の 1)
// ---------------------------------------------------------------------------

#[test]
fn ac103_3_the_open_command_decides_first_and_a_key_that_is_not_in_the_list_does_nothing() {
    let code = commands_code();
    let body = open_root_body();
    // 3 つの腕より前(=どの行かを決めるまで)には、窓にもセッションにも触れない。
    let first_arm = body.find("RootOpenPlan::").expect("agents_open_root matches on the RootOpenPlan");
    let before = &body[..first_arm];
    assert!(calls(before, "root_open_plan"), "the plan is made before any arm: {before}");
    for effect in ["create_window(", ".set_focus(", ".unminimize(", ".show(", "emit_to(", "agents_focus_session(", ".set(", "get_window("] {
        assert!(!reaches(&code, before, effect), "nothing is done before the plan is made: `{effect}` comes before the arms");
    }
    // 決まらなければ(スナップショットに無い key・root の無い行)何もしないで答える。
    assert!(body.contains("AgentRootOpen::Nothing"), "no plan (a key that is not in the snapshot, a row without a root): AgentRootOpen::Nothing");
    for effect in ["create_window(", "emit_to(", "agents_focus_session("] {
        assert_eq!(body.matches(effect).count(), 1, "`{effect}` is written once, in its arm");
    }
    for (arm, answer) in [("Terminal", "AgentRootOpen::Terminal"), ("Focus", "AgentRootOpen::Focused"), ("Open", "AgentRootOpen::Opened")] {
        assert!(plan_arm(&body, arm).contains(answer), "the {arm} arm answers {answer}");
    }
}

#[test]
fn ac103_3_a_window_with_the_root_is_brought_to_the_front_and_no_window_is_made() {
    let code = commands_code();
    let body = open_root_body();
    let focus = plan_arm(&body, "Focus");
    for call in ["get_window(", ".unminimize(", ".set_focus("] {
        assert!(
            reaches(&code, &focus, call),
            "the Focus arm calls `{call}` (the plan's window is looked up by its label; a minimised window comes back; another Space is moved to): {focus}"
        );
    }
    assert!(!focus.contains("create_window("), "a window with the root exists: no window is made: {focus}");
    assert!(!focus.contains("register_new_window"), "… and none is registered");

    // Vellis の組の行は要件94 のまま: その窓とタブへ。新しい窓も、root の窓への引き渡しも無い。
    let terminal = plan_arm(&body, "Terminal");
    assert!(calls(&terminal, "agents_focus_session"), "a Vellis row goes through agents_focus_session (要件94 契約7): {terminal}");
    for needle in ["create_window(", "emit_to(", ".set("] {
        assert!(!terminal.contains(needle), "the Terminal arm must not contain `{needle}`: {terminal}");
    }
}

#[test]
fn ac103_3_a_new_window_is_made_once_with_the_root_only() {
    let code = commands_code();
    assert!(!code.contains("fn create_window("), "the window is made by commands::window::create_window, not by a copy here");
    let at: Vec<usize> = code.match_indices("create_window(").map(|(i, _)| i).collect();
    assert_eq!(at.len(), 1, "{COMMANDS_FILE} calls create_window( in one place (one press, at most one new window)");
    let open = at[0] + "create_window".len();
    let args = split_top_level(&code[open + 1..matching_close(&code, open)]);
    let args: Vec<String> = args.iter().map(|a| squash(a)).collect();
    assert_eq!(args.len(), 5, "create_window(app, path, root, expanded_dirs, web_url): {args:?}");
    assert_eq!(args[1], "None", "no file is opened in the new window (root only, 契約1 の 2 の 1): {args:?}");
    assert!(args[2].starts_with("Some("), "the root of the plan: {args:?}");
    assert!(["Vec::new()", "vec![]", "Vec::default()", "Default::default()"].contains(&args[3].as_str()), "no expanded folders: {args:?}");
    assert_eq!(args[4], "None", "no Web tab: {args:?}");

    let open_arm = plan_arm(&open_root_body(), "Open");
    assert!(open_arm.contains("create_window("), "the one call is in the Open arm: {open_arm}");
    for needle in ["WebviewWindowBuilder", "register_new_window", "get_webview_window(", "webview_windows("] {
        assert!(!code.contains(needle), "{COMMANDS_FILE}: must not contain `{needle}` (windows are made by create_window only)");
    }
}

#[test]
fn ac103_3_the_answers_of_the_open_command_are_fixed_json() {
    for (answer, action) in [
        (AgentRootOpen::Terminal, "terminal"),
        (AgentRootOpen::Focused, "focused"),
        (AgentRootOpen::Opened, "opened"),
        (AgentRootOpen::Nothing, "nothing"),
    ] {
        assert_eq!(serde_json::to_value(&answer).unwrap(), serde_json::json!({ "action": action }), "{answer:?}");
    }
}

// ---------------------------------------------------------------------------
// AC-103-4 セッション: 行の key を行き先の窓へ渡すだけ(契約1 の 2 の 2・3、契約4 の 4)
// ---------------------------------------------------------------------------

#[test]
fn ac103_4_the_rows_key_goes_to_an_open_window_by_an_event_and_to_a_new_window_by_the_hand_off() {
    let code = commands_code();
    let body = open_root_body();

    let focus = plan_arm(&body, "Focus");
    assert!(focus.contains("emit_to("), "the open window is told which row to show: {focus}");
    assert!(focus.contains("AGENTS_OPEN_ROW_EVENT"), "… by the event of this requirement: {focus}");
    assert!(focus.contains("AgentsOpenRow"), "… whose payload is the row's key: {focus}");
    assert!(!focus.contains(".set("), "nothing is left for a later start of a window that is already open (a reload would open the row again): {focus}");
    // 要件110(2026-12-14・期待を変えない整理): 同じ理由で `.set_row(` も無い。
    assert!(!focus.contains(".set_row("), "nothing is left for a later start of a window that is already open: {focus}");

    let open = plan_arm(&body, "Open");
    let made = open.find("create_window(").expect("the Open arm makes the window");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): 残すのは detach も持った行(`.set_row(`)でもよい。
    let handed = open
        .find(".set_row(")
        .or_else(|| open.find(".set("))
        .expect("the Open arm leaves the row's key for the new window (AgentRootPending::set / set_row)");
    assert!(made < handed, "the key is left under the label create_window answered: {open}");
    assert!(!open.contains("emit_to("), "the new window's page is not listening yet: the key waits for it instead: {open}");

    // 送り先は 1 つの窓だけ(全部の窓へは流さない)。
    assert_eq!(code.matches("emit_to(").count(), 1, "one emit_to in {COMMANDS_FILE} (the Focus arm's)");
    assert!(!code.contains(".emit("), "no broadcast to every window");
    assert!(code.matches("AGENTS_OPEN_ROW_EVENT").count() >= 1 && !code.contains("\"agents_open_row\""), "the event's name comes from the constant");
}

#[test]
fn ac103_4_a_new_window_takes_the_key_left_for_its_own_label() {
    let code = commands_code();
    let body = squash(&fn_body(&code, "agent_root_pending"));
    assert!(body.starts_with("letlabel=caller(&window)?;"), "the label is the calling window's own: {body}");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): detach も受け取る `.take_row(&label)` でもよい。
    assert!(
        body.contains(".take(&label)") || body.contains(".take_row(&label)"),
        "it takes what was left for that label, once (AgentRootPending::take / take_row): {body}"
    );
    for needle in ["window_roots(", "focus_order(", "root_open_plan(", "create_window(", "emit_to(", ".set("] {
        assert!(!body.contains(needle), "agent_root_pending only hands over: no `{needle}`");
    }
}

#[test]
fn ac103_4_the_hand_off_is_managed_and_forgotten_with_its_window_but_not_on_page_load() {
    let lib = code_of("src/lib.rs");
    let squashed = squash(&lib);
    assert!(
        squashed.contains(".manage(agent_root::AgentRootPending::default())") || squashed.contains(".manage(crate::agent_root::AgentRootPending::default())"),
        "lib.rs manages AgentRootPending"
    );

    let destroyed = blocks_after(&lib, "WindowEvent::Destroyed");
    assert!(!destroyed.is_empty(), "lib.rs still handles WindowEvent::Destroyed");
    assert!(
        destroyed.iter().any(|block| {
            block.find("AgentRootPending").is_some_and(|at| {
                let rest = &block[at..];
                rest[..rest[1..].find("try_state").map(|i| i + 1).unwrap_or(rest.len())].contains(".forget(")
            })
        }),
        "a window closed before it asked leaves nothing behind: AgentRootPending's forget( in the Destroyed handler"
    );

    let at = lib.find(".on_page_load(").expect("lib.rs has on_page_load") + ".on_page_load".len();
    let page_load = &lib[at..=matching_close(&lib, at)];
    assert!(
        !page_load.contains("AgentRootPending") && !page_load.contains("agent_root"),
        "the key left for a new window survives that window's first page load (nothing forgets it there)"
    );
}

#[test]
fn ac103_4_the_new_code_opens_no_session_itself_and_the_panels_command_stays_the_only_door() {
    const FORBIDDEN: &[&str] = &[
        // 要件102 のパネルの中身(同じ関数を、行き先の窓が `agent_panel_open` として呼ぶ。ここからは呼ばない)。
        "agent_panel",
        "plan_for_key(",
        "panel_rows(",
        "PanelOpenPlan",
        "AgentPanelOpen",
        // tmux
        "TmuxClient",
        "TmuxState",
        "select_agent_pane(",
        "create_agent_session(",
        "attach-session",
        "select-pane",
        // claude attach / PTY
        "claude_attach",
        "ClaudeAttach",
        "SpawnSpec",
        "TerminalStarted",
        ".spawn(",
        "portable_pty",
        // 子プロセス
        "Command::new(",
        "process::Command",
    ];
    for (rel, code) in new_sources() {
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (the session is shown by the window, through 要件102's agent_panel_open)");
        }
    }

    // 入口は要件102 の command のまま: 文書の窓が、行の key だけを渡して呼ぶ。
    let panel = code_of("src/commands/agent_panel.rs");
    let params = command_params(&panel, "agent_panel_open");
    assert_eq!(page_params(&params), vec![("key".to_string(), "String".to_string())], "agent_panel_open still takes the row's key only: {params}");
    assert!(squash(&params).contains("window:Window"), "… and the calling window (the tab is made in the window that calls it)");
    let body = fn_body(&panel, "agent_panel_open");
    assert!(squash(&body).starts_with("letlabel=caller(&window)?;"), "… checked first, as before");
    // 要件111 で改めた(2026-12-18・仕様の変更に合わせる。根拠= req-111.md 契約6・14・(h)): Sessions のパネルの Show All で出た行も
    // 開けるよう、行はこの Mac の行(`local_rows(`)で引く。前の期待= `panel_rows(`(root の範囲)で引く。
    assert!(calls(&body, "plan_for_key") && calls(&body, "local_rows"), "… and decides with the panel's own plan, looking the key up in This Mac's rows");
}

// ---------------------------------------------------------------------------
// AC-103-5 リモートの行(契約1 の 3)
// ---------------------------------------------------------------------------

#[test]
fn ac103_5_a_remote_row_is_handled_by_the_same_plan_and_nothing_connects_from_here() {
    let code = commands_code();
    let body = open_root_body();
    // リモートかどうかで command の側は分けない: 決めるのは root_open_plan(`ssh://<host><root>` と session_key。要件108 契約12b で
    // リモートの行も Some(key)=承認済みの書き換え R5。もとは None)。
    for needle in ["ssh://", "remote:", ".remote", "RemoteMachine", "RemoteInfo"] {
        assert!(!code.contains(needle), "{COMMANDS_FILE}: must not contain {needle:?} (the ssh root is made by root_open_plan)");
    }
    // セッションの引き渡しは session_key のあるときだけ(要件108 契約12b でリモートの行も key を持つ=行き先の ssh の root の窓が
    // パネルと同じ関数でタブを作る。もとは None=タブを作らせない)。
    for arm in ["Focus", "Open"] {
        let region = plan_arm(&body, arm);
        assert!(region.contains("session_key"), "the {arm} arm hands a key over only when the plan carries one: {region}");
    }
    let pure = code_of(PURE_FILE);
    assert!(pure.contains("ssh://"), "{PURE_FILE} builds the ssh root of a remote row");
    // ssh でつなぐのは開いた窓の側(要件5)。ここからはつながない。
    for (rel, code) in new_sources() {
        for needle in ["russh", "SshPool", "ssh_pool", "fs::ssh", "SshProvider", "connect("] {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?}");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-103-7 の Rust の部分: 押すと既にある窓が前に出る行(契約3 の 2 の出し分けのもと)
// ---------------------------------------------------------------------------

#[test]
fn ac103_7_the_rows_whose_root_window_is_open_are_answered_to_the_agents_window() {
    let code = commands_code();
    let body = fn_body(&code, "agents_root_windows");
    // 承認済みの書き換え R2(要件106 契約4 の 3・由谷 2026-12-11 承認): 本体が呼ぶのは、key の一覧(`keys_with_root_window`)ではなく、
    // 行の key と前に出る窓の名前の組を返す関数(`RowWorktrees::root_window_names`。値のテストは acceptance_req106b.rs)。「何も変えない」の確かめはそのまま。
    assert!(
        calls(&body, "root_window_names"),
        "the same decision as the press, answered as the rows' keys with the names of the windows that come to the front (root_window_names): {body}"
    );
    assert!(reaches(&code, &body, ".window_roots("), "… against the windows the WindowManager knows: {body}");
    for needle in ["create_window(", ".set_focus(", ".unminimize(", "emit_to(", ".set(", "agents_focus_session(", ".show("] {
        assert!(!body.contains(needle), "asking changes nothing: no `{needle}` in agents_root_windows");
    }
}

// ---------------------------------------------------------------------------
// AC-103-8 不変(契約5): 新しいコードの側
// ---------------------------------------------------------------------------

#[test]
fn ac103_8_the_new_code_reads_no_files_starts_nothing_and_stays_off_the_network() {
    const FORBIDDEN: &[&str] = &[
        // エージェントのファイル・資格情報
        "\".claude",
        "/.claude",
        ".claude/",
        "\".codex",
        "/.codex",
        ".codex/",
        ".credentials",
        "credentials.json",
        "auth.json",
        "oauth",
        "keychain",
        "Keychain",
        // ファイルの中身・フォルダの一覧
        "read_to_string(",
        "fs::read(",
        "read_dir(",
        "File::open(",
        "File::create(",
        "fs::write(",
        // ネットワーク
        "reqwest",
        "TcpStream",
        "TcpListener",
        "UdpSocket",
        "http://",
        "https://",
        // 窓の作り・常に手前(契約5 の 3)
        "set_always_on_top",
        "always_on_top",
        "TitleBarStyle",
    ];
    for (rel, code) in new_sources() {
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?}");
        }
        assert!(code.is_ascii(), "{rel}: the words in the code are English (要件35)");
        // 実際のパスにそろえるのは window_for_root の中だけ。フォルダが無いときに知らせるのは開いた窓(契約1 の 5)。
        if rel != FOR_ROOT_FILE {
            for needle in ["canonicalize(", "std::fs", ".exists()", ".is_dir()", "metadata("] {
                assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (paths are resolved in {FOR_ROOT_FILE} only)");
            }
        }
    }
    assert!(code_of(FOR_ROOT_FILE).contains("canonicalize("), "{FOR_ROOT_FILE} compares real paths (契約2 の 1)");
}

#[test]
fn ac103_8_new_windows_and_the_older_commands_keep_their_shape() {
    let names = |params: &str| -> Vec<(String, String)> { param_list(params) };
    let pairs = |items: &[(&str, &str)]| -> Vec<(String, String)> { items.iter().map(|(n, t)| (n.to_string(), t.to_string())).collect() };

    // 要件59 の作り: 新しい窓は create_window が作る。形は変えない。
    let window = code_of("src/commands/window.rs");
    assert_eq!(
        names(&fn_params(&window, "create_window")),
        pairs(&[("app", "&AppHandle"), ("path", "Option<String>"), ("root", "Option<String>"), ("expanded_dirs", "Vec<String>"), ("web_url", "Option<String>")]),
        "create_window(app, path, root, expanded_dirs, web_url) as before"
    );
    assert_eq!(fn_return(&window, "create_window"), "Result<String,String>");
    let new_window: BTreeSet<String> = page_params(&fn_params(&window, "new_window")).into_iter().map(|(n, _)| n).collect();
    assert_eq!(
        new_window,
        ["path", "root", "expanded_dirs", "web_url", "branches"].iter().map(|s| s.to_string()).collect::<BTreeSet<_>>(),
        "new_window takes what it took (要件59・93・96)"
    );

    // 要件94 契約7 の command も形は変えない(Vellis の組の行はここを通る)。
    let agents = code_of("src/commands/agents.rs");
    let focus: Vec<String> = names(&fn_params(&agents, "agents_focus_session")).into_iter().map(|(n, _)| n).collect();
    assert_eq!(focus, ["session_id", "app", "terminals"], "agents_focus_session(session_id, app, terminals) as before");
    assert_eq!(fn_return(&agents, "agents_focus_session"), "Result<(),String>");
}

#[test]
fn ac103_8_the_code_of_req94_and_req102_does_not_learn_the_new_commands() {
    let mut older = sources_under("agents");
    older.extend(sources_under("agent_panel"));
    older.push(("commands/agents.rs".to_string(), code_of("src/commands/agents.rs")));
    older.push(("commands/agent_panel.rs".to_string(), code_of("src/commands/agent_panel.rs")));
    assert!(older.len() > 4, "test setup: the sources of 要件94・102 are read: {}", older.len());
    for (rel, code) in &older {
        assert!(!code.trim().is_empty(), "{rel} is read");
        for needle in ["agents_open_root", "agents_root_windows", "agent_root_pending", "agent_root", "AgentRootPending", "RootOpenPlan", "window_for_root", "agents_open_row"] {
            assert!(!code.contains(needle), "{rel}: must not contain {needle:?} (the commands of 要件103 live in files of their own)");
        }
    }
}

// ---------------------------------------------------------------------------
// AC-103-1 追補(周回2b): root を選んだ印を付ける所・消す所(契約2 の 6)。値の側は acceptance_req103.rs
// ---------------------------------------------------------------------------

/// 利用者が root を選ぶ 2 つの道(選択画面・Explorer・メニュー・Dashboard・読み直しの復元は `set_root`、窓が確かめた後の `vellis -r` は `handle_switch_root`)。
const ROOT_SELECTING: [(&str, &str); 2] = [("src/commands/root.rs", "set_root"), ("src/ipc/handler.rs", "handle_switch_root")];

#[test]
fn ac103_1_both_ways_of_selecting_a_root_mark_it_right_after_they_store_it() {
    for (rel, name) in ROOT_SELECTING {
        let code = code_of(rel);
        let body = fn_body(&code, name);
        assert!(
            squash(&body).contains(".root_uri=Some(new_root.clone());"),
            "{rel} {name}: the line that stores the new root stays as it is (`….root_uri = Some(new_root.clone());`)"
        );
        let stored = body.find("root_uri = Some(").unwrap_or_else(|| panic!("{rel} {name}: stores the new root with `root_uri = Some(`"));
        assert_eq!(body.matches("mark_root_selected").count(), 1, "{rel} {name}: marks the root as selected, in one place: {body}");
        let marked = body
            .find(".mark_root_selected()")
            .unwrap_or_else(|| panic!("{rel} {name}: calls `.mark_root_selected()` on the window's state (契約2 の 6)"));
        assert!(stored < marked, "{rel} {name}: the mark follows the root it is for");
        let between = &body[stored..marked];
        assert!(
            !between.contains(".await") && !between.contains("drop("),
            "{rel} {name}: the root and its mark are written under the same lock (window_roots() never sees one without the other): {between}"
        );
        assert!(!body.contains("clear_root_selected"), "{rel} {name}: selecting a root never clears the mark");
    }

    // 依頼を受けただけ(窓が確かめる前)では選んでいない。確かめた窓の command は、今までどおり切り替えの実体に任せる。
    let handler = code_of("src/ipc/handler.rs");
    let request = fn_body(&handler, "handle_switch_root_request");
    assert!(!request.contains("root_selected"), "asking the front window to switch selects nothing yet: {request}");
    let confirmed = fn_body(&code_of("src/commands/root.rs"), "switch_root_confirmed");
    assert!(calls(&confirmed, "handle_switch_root"), "switch_root_confirmed still switches through handle_switch_root: {confirmed}");
    assert!(!confirmed.contains("root_selected"), "… which is where the mark is made: {confirmed}");
}

#[test]
fn ac103_1_init_window_stores_its_root_without_marking_it_and_starts_the_selection_over() {
    let code = code_of("src/commands/app.rs");
    let body = fn_body(&code, "init_window");
    assert!(
        squash(&body).contains(".root_uri=Some(root_uri.clone());"),
        "init_window still stores the root it settled on, for every window (`….root_uri = Some(root_uri.clone());` — the window's own commands read it)"
    );
    assert!(
        !body.contains("mark_root_selected"),
        "the folder the app was started in is not a root the user selected: init_window never marks it (契約2 の 6)"
    );
    assert_eq!(body.matches("clear_root_selected").count(), 1, "init_window starts the selection over, in one place: {body}");
    let stored = body.find("root_uri = Some(").expect("init_window stores the root with `root_uri = Some(`");
    let cleared = body
        .find(".clear_root_selected()")
        .expect("init_window calls `.clear_root_selected()` on the window's state (the page started over: nothing is selected yet)");
    let between = &body[stored.min(cleared)..stored.max(cleared)];
    assert!(
        !between.contains(".await") && !between.contains("drop("),
        "the root and the cleared mark are written under the same lock: {between}"
    );
}

#[test]
fn ac103_1_the_mark_is_made_by_the_two_ways_of_selecting_and_cleared_by_init_window_only() {
    let all = sources_under("");
    assert!(
        all.len() > 60 && all.iter().any(|(rel, _)| rel == "lib.rs") && all.iter().any(|(rel, _)| rel == "commands/root.rs"),
        "test setup: every source under src-tauri/src is read: {}",
        all.len()
    );
    // 名前の出てくるファイル(定義のある window/manager.rs を除く)。
    let holders = |needle: &str| -> Vec<String> {
        all.iter()
            .filter(|(rel, code)| rel != "window/manager.rs" && code.contains(needle))
            .map(|(rel, _)| rel.clone())
            .collect()
    };
    assert_eq!(
        holders("mark_root_selected"),
        ["commands/root.rs", "ipc/handler.rs"],
        "a root is marked as selected by set_root and by the confirmed `vellis -r` switch, and by nothing else (not when a window is registered, not by init_window, not by the commands of 要件103)"
    );
    assert_eq!(holders("clear_root_selected"), ["commands/app.rs"], "the mark is cleared when the window's page starts (init_window), and by nothing else");

    let manager = squash(&code_of("src/window/manager.rs"));
    for name in ["mark_root_selected", "clear_root_selected"] {
        assert!(
            manager.contains(&format!("pubfn{name}(&mutself)")),
            "window/manager.rs defines `pub fn {name}(&mut self)` on WindowState"
        );
    }
}

// ---------------------------------------------------------------------------
// 周回3 の走査の道具
// ---------------------------------------------------------------------------

fn ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// 語としての `word` の位置(前後が名前の文字でない所)。
fn word_positions(text: &str, word: &str) -> Vec<usize> {
    text.match_indices(word)
        .filter(|(at, _)| {
            !text[..*at].chars().next_back().is_some_and(ident_char) && !text[at + word.len()..].chars().next().is_some_and(ident_char)
        })
        .map(|(at, _)| at)
        .collect()
}

/// 語として `name(` を呼んでいる所の位置。
fn call_positions(text: &str, name: &str) -> Vec<usize> {
    text.match_indices(&format!("{name}("))
        .filter(|(at, _)| !text[..*at].chars().next_back().is_some_and(ident_char))
        .map(|(at, _)| at)
        .collect()
}

/// `at` を囲んでいて、まだ閉じていない `(` の位置(内側から外側へ)。
fn open_parens_around(text: &str, at: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut closed = 0usize;
    for (i, c) in text[..at].char_indices().rev() {
        match c {
            ')' => closed += 1,
            '(' if closed == 0 => out.push(i),
            '(' => closed -= 1,
            _ => {}
        }
    }
    out
}

/// `(` の直前の名前(`tauri::async_runtime::spawn_blocking(` なら `spawn_blocking`。名前でなければ空)。
fn callee_before(text: &str, open: usize) -> String {
    let name: String = text[..open].trim_end().chars().rev().take_while(|c| ident_char(*c)).collect();
    name.chars().rev().collect()
}

/// このファイルの関数 `name` が、渡された引数をそのまま `spawn_blocking(<引数>)` に渡しているか(`commands/tmux.rs` の `blocking` と同じ形)。
fn hands_its_argument_to_spawn_blocking(code: &str, name: &str) -> bool {
    let Some(at) = [format!("fn {name}("), format!("fn {name}<")].iter().filter_map(|needle| code.find(needle.as_str())).min() else {
        return false;
    };
    let Some(body_open) = code[at..].find('{') else { return false };
    let signature = squash(&code[at..at + body_open]);
    let body = squash(&fn_body(code, name));
    body.match_indices("spawn_blocking(").any(|(i, needle)| {
        let rest = &body[i + needle.len()..];
        let arg: String = rest.chars().take_while(|c| ident_char(*c)).collect();
        !arg.is_empty() && rest[arg.len()..].starts_with(')') && (signature.contains(&format!("({arg}:")) || signature.contains(&format!(",{arg}:")))
    })
}

/// 文字列リテラルの外の `?` の数(`"{e:?}"` の `?` は数えない)。
fn try_marks(text: &str) -> usize {
    let mut count = 0;
    let mut in_string = false;
    let mut escaped = false;
    for c in text.chars() {
        if in_string {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
        } else if c == '"' {
            in_string = true;
        } else if c == '?' {
            count += 1;
        }
    }
    count
}

/// `pub struct <name>` の欄のうち、公開(`pub `)のものの名前。
fn pub_fields(code: &str, name: &str) -> Vec<String> {
    let at = code.find(&format!("pub struct {name}")).unwrap_or_else(|| panic!("the source defines `pub struct {name}`"));
    let open = code[at..].find('{').unwrap_or_else(|| panic!("`{name}` has named fields")) + at;
    split_top_level(&code[open + 1..matching_close(code, open)])
        .into_iter()
        .filter_map(|field| field.strip_prefix("pub ").map(|rest| rest.split(':').next().unwrap_or_default().trim().to_string()))
        .collect()
}

/// `let _<名前> = <式>.opening().await`(空白を詰めた 1 文。`;` は含まない)から (名前, 式) を取る。
fn turn_binding(statement: &str) -> Option<(String, String)> {
    let (name, holder) = statement.strip_prefix("let")?.strip_suffix(".opening().await")?.split_once('=')?;
    Some((name.to_string(), holder.to_string()))
}

/// 順番を持つ変数の名前として通るか: `_` で始まり、もう 1 文字以上続く(`_` だけなら、その場で順番を返してしまう)。
fn keeps_the_turn(name: &str) -> bool {
    name.len() > 1 && name.starts_with('_') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

// ---------------------------------------------------------------------------
// AC-103-3 追補(周回3): 同じ root の窓が 2 つ開かない — 窓の一覧を読む前に順番を取り、答えるまで持つ(確かめ 1 回目の指摘 1)
// ---------------------------------------------------------------------------

#[test]
fn ac103_3_a_press_takes_its_turn_before_it_reads_the_windows_and_keeps_it_until_it_answers() {
    let code = commands_code();
    let body = open_root_body();
    let squashed = squash(&body);
    let after_caller = squashed
        .strip_prefix("agents_caller(&window)?;")
        .expect("agents_open_root still checks the caller before anything else");
    let statement = &after_caller[..after_caller.find(';').expect("agents_open_root has a second statement")];
    let (guard, holder) = turn_binding(statement).unwrap_or_else(|| {
        panic!(
            "the second statement of agents_open_root takes the turn — `let _<name> = <AgentRootPending>.opening().await;` — before the windows and the \
             snapshot are read (two presses that both read first each open a window of the same root, AC-103-3). It is `{statement};`"
        )
    });
    assert!(keeps_the_turn(&guard), "the turn is bound to a name that keeps it (`let _ = …` gives it back at once): `{guard}`");
    let params = param_list(&command_params(&code, "agents_open_root"));
    assert!(
        params.iter().any(|(name, ty)| *name == holder && ty.starts_with("State<") && ty.contains("AgentRootPending")),
        "the turn is AgentRootPending's (the managed state the hand-off of a new window waits on): `{holder}` in {params:?}"
    );

    // 順番を取った後で読む(2 つ目の文なので、その前には呼び出し元の確かめしか無い)。
    let taken = body.find(".opening()").expect("agents_open_root takes the turn");
    for read in [".lock()", ".window_roots(", ".focus_order(", ".snapshot(", ".last_published(", "root_open_plan(", "spawn_blocking("] {
        if let Some(at) = body.find(read) {
            assert!(taken < at, "`{read}` comes after the turn is taken");
        }
    }

    // 答えるまで持つ: 1 回だけ取り、名前はもう出てこない(手で放さない・動かさない・同じ名前で取り直さない)。
    assert_eq!(body.matches(".opening()").count(), 1, "the turn is taken once (the Open arm does not take it again — tokio's Mutex is not reentrant): {body}");
    assert_eq!(
        word_positions(&body, &guard).len(),
        1,
        "`{guard}` is never named again, so the turn is held until the command answers: over create_window( and the key left for the new window: {body}"
    );
    let open = plan_arm(&body, "Open");
    assert!(!open.contains(".opening()"), "the Open arm makes the window under the turn taken at the top: {open}");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): 残すのは `.set_row(` でもよい。
    assert!(
        open.contains("create_window(") && (open.contains(".set(") || open.contains(".set_row(")),
        "… and leaves the row's key before the turn ends (unchanged): {open}"
    );

    // 新しい窓は、今までどおり同じ順番を待ってから受け取る(窓を作った押下が key を残し終えた後)。
    let take = squash(&fn_body(&code, "agent_root_pending"));
    let waited = take.find(".opening().await").expect("agent_root_pending waits for the press that is making its window");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)): `.take_row(&label)` でもよい。
    let taken = take
        .find(".take_row(&label)")
        .or_else(|| take.find(".take(&label)"))
        .expect("agent_root_pending takes the key left for its label");
    assert!(waited < taken, "the new window waits for the turn, then takes its key: {take}");
    let from = take[..waited].rfind("let").expect("the turn is bound with `let`");
    let until = waited + ".opening().await".len();
    let (name, _) = turn_binding(&take[from..until]).unwrap_or_else(|| panic!("agent_root_pending binds the turn: `let _<name> = ….opening().await;`: {take}"));
    assert!(keeps_the_turn(&name), "agent_root_pending keeps the turn while it takes the key: `{name}`");
}

// ---------------------------------------------------------------------------
// AC-103-1 追補(周回3): root を開けなかった窓の控えを付ける所・消す所(契約2 の 6・契約1 の 5。確かめ 1 回目の指摘 3)。値の側は acceptance_req103.rs
// ---------------------------------------------------------------------------

#[test]
fn ac103_1_init_window_notes_a_root_it_has_not_opened_and_clears_the_note_when_it_has() {
    let code = code_of("src/commands/app.rs");
    let body = fn_body(&code, "init_window");
    assert_eq!(body.matches("mark_root_failed").count(), 1, "init_window notes the root as not opened, in one place: {body}");
    assert_eq!(body.matches("clear_root_failed").count(), 1, "init_window clears the note, in one place: {body}");
    let noted = body
        .find(".mark_root_failed()")
        .expect("init_window calls `.mark_root_failed()` on the window's state before it tries to open the root (契約2 の 6)");
    let cleared = body
        .find(".clear_root_failed()")
        .expect("init_window calls `.clear_root_failed()` on the window's state once the root is listed");

    // 控えは、失敗しうるどの手順よりも前(=どの失敗の道で返っても、控えが残る)。
    let before = &body[..noted];
    assert!(before.contains("&label"), "the note is made on the calling window's state, after it was looked up: {before}");
    for step in ["Uri::parse(", "current_dir", ".resolve(", ".list(", "filter_tree_entries("] {
        assert!(!before.contains(step), "`{step}` can fail (or follows a step that can): it comes after the note, so a failure there leaves the note");
        assert!(body[noted..].contains(step), "`{step}` is still in init_window, after the note (the existing lines stay)");
    }
    let ways_out = try_marks(before) + word_positions(before, "return").len();
    assert!(
        ways_out <= 1,
        "before the note init_window can only leave because the window is not registered (one `?` or `return`); it has {ways_out} ways out: {before}"
    );

    // 開けたら消す: root を書くのと同じ所(同じロックの中)。一覧が取れた後。
    let stored = body.find("root_uri = Some(").expect("init_window stores the root with `root_uri = Some(`");
    assert!(
        squash(&body).contains(".root_uri=Some(root_uri.clone());"),
        "init_window still stores the root it settled on (`….root_uri = Some(root_uri.clone());`)"
    );
    let listed = body.find(".list(").expect("init_window lists the root");
    assert!(noted < listed && listed < cleared, "noted, then listed, then — only when that worked — cleared");
    let together = &body[stored.min(cleared)..stored.max(cleared)];
    assert!(
        !together.contains(".await") && !together.contains("drop(") && try_marks(together) == 0 && word_positions(together, "return").is_empty(),
        "the root and the cleared note are written together under the same lock, with no way out between them: {together}"
    );

    // 控えてから消すまで、窓の一覧のロックを放さない(ほかの command が控えを見るのは、init_window が失敗して返ったときだけ)。
    let between = &body[noted..cleared];
    assert!(
        !between.contains("drop(") && !between.contains(".lock("),
        "init_window keeps the window manager's lock from the note to its clearing (a window that is still opening its root is never seen as failed): {between}"
    );
    assert!(!body[..noted].contains("drop("), "… the lock it took at the top");
    assert_eq!(body[..cleared].matches(".lock(").count(), 1, "… taken once before the root is stored");

    // 周回2b の決まりはそのまま。
    assert_eq!(body.matches("clear_root_selected").count(), 1, "the selection is still started over in one place (周回2b)");
    assert!(!body.contains("mark_root_selected"), "init_window still selects nothing (周回2b)");
}

#[test]
fn ac103_1_selecting_a_root_clears_the_note_of_a_root_that_could_not_be_opened() {
    for (rel, name) in ROOT_SELECTING {
        let code = code_of(rel);
        let body = fn_body(&code, name);
        assert_eq!(body.matches("clear_root_failed").count(), 1, "{rel} {name}: clears the note, in one place: {body}");
        let stored = body.find("root_uri = Some(").unwrap_or_else(|| panic!("{rel} {name}: stores the new root with `root_uri = Some(`"));
        let cleared = body.find(".clear_root_failed()").unwrap_or_else(|| {
            panic!("{rel} {name}: calls `.clear_root_failed()` on the window's state (a root selected on the picker that shows the note is that window's root)")
        });
        assert!(stored < cleared, "{rel} {name}: the note is cleared for the root that was just stored");
        let between = &body[stored..cleared];
        assert!(
            !between.contains(".await") && !between.contains("drop(") && try_marks(between) == 0 && word_positions(between, "return").is_empty(),
            "{rel} {name}: the root, its mark and the cleared note are written under the same lock, with no way out between them: {between}"
        );
        assert!(
            !body.contains("mark_root_failed"),
            "{rel} {name}: a root that could not be selected leaves the window as it was (only init_window notes a failure)"
        );
        // 周回2b の行はそのまま。
        assert!(squash(&body).contains(".root_uri=Some(new_root.clone());"), "{rel} {name}: the line that stores the new root stays");
        assert_eq!(body.matches(".mark_root_selected()").count(), 1, "{rel} {name}: the root is still marked as selected (周回2b)");
    }
    let handler = code_of("src/ipc/handler.rs");
    let request = fn_body(&handler, "handle_switch_root_request");
    assert!(!request.contains("root_failed"), "asking the front window to switch changes nothing yet: {request}");
    let confirmed = fn_body(&code_of("src/commands/root.rs"), "switch_root_confirmed");
    assert!(!confirmed.contains("root_failed"), "switch_root_confirmed leaves it to handle_switch_root: {confirmed}");
}

#[test]
fn ac103_1_the_note_is_made_by_init_window_only_and_no_public_field_is_added() {
    let all = sources_under("");
    assert!(
        all.len() > 60 && all.iter().any(|(rel, _)| rel == "lib.rs") && all.iter().any(|(rel, _)| rel == "commands/app.rs"),
        "test setup: every source under src-tauri/src is read: {}",
        all.len()
    );
    let holders = |needle: &str| -> Vec<String> {
        all.iter()
            .filter(|(rel, code)| rel != "window/manager.rs" && code.contains(needle))
            .map(|(rel, _)| rel.clone())
            .collect()
    };
    assert_eq!(
        holders("mark_root_failed"),
        ["commands/app.rs"],
        "a root is noted as not opened by init_window, and by nothing else (not when a window is registered, not by set_root, not by the commands of 要件103)"
    );
    assert_eq!(
        holders("clear_root_failed"),
        ["commands/app.rs", "commands/root.rs", "ipc/handler.rs"],
        "the note is cleared when the page opened its root (init_window) and when the user selected one (set_root, the confirmed `vellis -r`), and by nothing else"
    );

    let manager_code = code_of("src/window/manager.rs");
    let manager = squash(&manager_code);
    for name in ["mark_root_failed", "clear_root_failed"] {
        assert!(manager.contains(&format!("pubfn{name}(&mutself)")), "window/manager.rs defines `pub fn {name}(&mut self)` on WindowState");
    }
    let roots = fn_body(&manager_code, "window_roots");
    assert!(roots.contains("needs_root_selection()"), "window_roots() still leaves the history pickers out (周回2b)");

    // 控えは関数 2 つで読み書きする。構造体の公開の欄は増えない。
    assert_eq!(
        pub_fields(&manager_code, "WindowState"),
        ["sessions", "root_uri", "root_watch", "dir_watches", "initial_args"],
        "WindowState gets no new public field (the note is private, like the selected mark)"
    );
    // 要件129 で改めた(2026-12-22・仕様の変更に合わせる。根拠= req-129.md 契約1): マシンに結びついた Dashboard の窓のマシンを
    // `WindowArgs.dashboard_machine` に持つ(開いたときの引数。書き換えない)。前= 6 つの欄・後= 末尾に dashboard_machine を足した 7 つ。
    assert_eq!(
        pub_fields(&manager_code, "WindowArgs"),
        ["initial_path", "root", "show_marks", "show_changed", "expanded_dirs", "web_url", "dashboard_machine"],
        "WindowArgs is not touched (what a window was opened with is not rewritten)"
    );
    assert_eq!(pub_fields(&code_of(FOR_ROOT_FILE), "WindowRoot"), ["label", "root"], "WindowRoot stays a label and a root");
}

// ---------------------------------------------------------------------------
// AC-103-8 追補(周回3): root を実際のパスにそろえる所は async のワーカーで動かさない(確かめ 1 回目の指摘 5)
// ---------------------------------------------------------------------------

#[test]
fn ac103_8_the_real_path_lookups_run_on_a_blocking_thread_not_on_the_async_workers() {
    let code = commands_code();
    let wrappers: Vec<String> = local_fn_names(&code).into_iter().filter(|name| hands_its_argument_to_spawn_blocking(&code, name)).collect();
    // 要件106 の R2 の範囲(2026-12-12 オーケストレーター): agents_root_windows の本体が呼ぶのは root_window_names。blocking のスレッドで動く確かめはそのまま
    for (cmd, decide) in [("agents_open_root", "root_open_plan"), ("agents_root_windows", "root_window_names")] {
        let body = fn_body(&code, cmd);
        let at = call_positions(&body, decide);
        assert_eq!(at.len(), 1, "{cmd} calls {decide}( once, in its own body: {body}");
        let wrapped = open_parens_around(&body, at[0]).into_iter().any(|open| {
            let callee = callee_before(&body, open);
            let argument = squash(&body[open + 1..at[0]]);
            (callee == "spawn_blocking" || wrappers.contains(&callee)) && (argument.starts_with("move||") || argument.starts_with("||"))
        });
        assert!(
            wrapped,
            "{cmd}: {decide}( resolves real paths (canonicalize can hang on a dead network volume), so it is written inside the closure handed to \
             spawn_blocking( — directly, or through a function of this file that hands its argument to spawn_blocking( (found: {wrappers:?}) — and never \
             runs on an async worker: {body}"
        );
        assert_eq!(call_positions(&code, decide).len(), 1, "{COMMANDS_FILE} calls {decide}( nowhere else");
    }
    assert!(code.contains("spawn_blocking("), "{COMMANDS_FILE} hands the lookups to tauri::async_runtime::spawn_blocking");
    assert!(
        call_positions(&code, "window_for_root").is_empty() && !code.contains("local_key"),
        "{COMMANDS_FILE} reaches the real-path comparison through root_open_plan and root_window_names only"
    );
    assert!(!code.contains("tmux"), "{COMMANDS_FILE} does not borrow commands/tmux.rs's `blocking` (its failure speaks of tmux); the file still names no tmux");

    // 実際のパスにそろえる所は今までどおり 1 つのファイルだけ(ここは変えない)。別のスレッドに渡すのは command の側で、値で決める 2 つのファイルは tauri を知らないまま。
    assert!(code_of(FOR_ROOT_FILE).contains("canonicalize("), "{FOR_ROOT_FILE} still compares real paths (契約2 の 1)");
    for rel in [PURE_FILE, FOR_ROOT_FILE] {
        let pure = code_of(rel);
        assert!(!pure.contains("spawn_blocking") && !pure.contains("tauri::"), "{rel}: decides from values only; the thread is chosen by the command");
    }
    assert!(!code.contains("canonicalize("), "{COMMANDS_FILE} resolves no path itself");
}
