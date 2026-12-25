//! 要件94 段階1(Agents の窓)の受け入れテスト — 窓の出し入れ・常に手前・控えて戻す・最後の窓・権限(契約1。AC-94-1・AC-94-2)。
//! docs/requirements/req-94.md 契約1。公開の形は docs/requirements/req-94-interfaces.md §1.8・§1.9・§2(implementer はこれに従う)。
//!
//! 判定するもの:
//! - AC-94-1: ラベル `agents` の窓はアプリ全体で 1 つ(無ければ作る・あれば出す=`get_webview_window` で引いてから作る)。Window ▸ Agents(CheckMenuItem・
//!   Shift + Command + A)で出す・隠す。閉じるボタンと Command + W は `CloseRequested` を `prevent_close` して隠す(壊さない)。印は出ている・隠れているに合う
//!   (`sync_agents_item`・クリックの反転は `revert_check_toggle` で戻す)
//! - AC-94-2: 常に手前(`set_always_on_top`)・控え(`agents-window.json` の読み書き・壊れたファイルは既定・位置と大きさは window-state のプラグイン=
//!   `tracks_window_state("agents")`)・画面の外の位置を戻す純関数・文書の窓の数に入れない(`should_exit_after_destroy` は今のまま・`WindowManager` に登録しない・
//!   `is_print_window("agents")` は偽)・Agents の窓からはターミナルの command も文書の command も呼べず本要件の command は呼べる(純関数+`invoke_handler` の
//!   包みの走査+`tauri::test` の mock で実際に拒否される)・文書の窓からは今と同じく全部呼べる
//!
//! 窓そのものの振る舞い(本物の窓が出る・前面になる・`NSFloatingWindowLevel`)は周回0 で確かめた(req-94.md「周回0 の結果」6)。ここは配線をソースで固定する。
//!
//! ## 赤の源
//! `vellis_lib::agents`・`vellis_lib::commands::gate` が無いのでこのバイナリはコンパイルで赤。ほかの統合テストのバイナリは巻き込まない。
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - 「何回出しても窓は 1 つ」は、`show_agents_window` の本体が `get_webview_window(` で引いてから `WebviewWindowBuilder::new(` に進む走査と、
//!   ラベルが定数 1 つであることで見る(本物の窓を 2 回出す試しは E2E の持ち場)
//! - 権限の mock は tauri の `assert_ipc_response` の手本どおり: このテストの中の command `probe` を `gated(generate_handler![probe])` で包み、
//!   ラベル `agents` の webview からは拒否・`main` からは "pong" が返る。アプリの ACL の manifest が無いので、包みが無ければ `agents` からも通る
//!   (周回0 の発見と同じ)=包みが働いていることを実際に見る
//! - 印刷窓の判定は固定しない(要件38 追補j の持ち場)

use std::path::{Path, PathBuf};
use std::str::FromStr;

use muda::accelerator::Accelerator;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{WebviewUrl, WebviewWindowBuilder};

use vellis_lib::agents::window_state::{
    agents_window_state_path, clamp_to_visible, parse_agents_window_state, read_agents_window_state,
    write_agents_window_state, AgentsWindowState, Rect, AGENTS_WINDOW_STATE_FILENAME, MIN_VISIBLE_PX,
};
use vellis_lib::agents::{is_agents_window, AGENTS_WINDOW_LABEL, AGENTS_WINDOW_ROUTE, AGENTS_WINDOW_TITLE};
use vellis_lib::commands::gate::{app_command_allowed, gated, AGENTS_WINDOW_COMMANDS, COMMAND_NOT_ALLOWED_PREFIX};
use vellis_lib::menu::{AGENTS_ACCELERATOR, AGENTS_ITEM_ID};
use vellis_lib::print::is_print_window;
use vellis_lib::terminal::terminal_allowed;
use vellis_lib::window::lifecycle::should_exit_after_destroy;
use vellis_lib::window::manager::{WindowArgs, WindowManager};
use vellis_lib::window::placement::tracks_window_state;

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req12b.rs / acceptance_req92b.rs と同じ流儀)
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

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

fn lib_rs_code() -> String {
    code_of("src/lib.rs")
}

fn menu_rs_code() -> String {
    code_of("src/menu.rs")
}

fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .unwrap_or_else(|e| panic!("cannot read {}: {}", dir.display(), e))
            .map(|e| e.expect("dir entry").path())
            .collect();
        entries.sort();
        for path in entries {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let rel = path.strip_prefix(base).expect("under src").to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).expect("read source"))));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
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

fn fn_decl_start(code: &str, name: &str) -> Option<usize> {
    let paren = format!("fn {name}(");
    let generic = format!("fn {name}<");
    code.find(&paren).or_else(|| code.find(&generic))
}

fn fn_body(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name).unwrap_or_else(|| panic!("source must define `fn {name}(` (or `fn {name}<`)"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open..=close].to_string()
}

fn no_ws(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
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

/// `Submenu::with_id_and_items(app, …, "<label>", …, &[ … ])` / `Submenu::with_items(app, "<label>", …)` の呼び出し全体。
fn submenu_call_with_label<'a>(code: &'a str, label: &str) -> Option<&'a str> {
    let needle = format!("\"{label}\"");
    let mut search_from = 0;
    while let Some(rel) = code[search_from..].find("Submenu::with") {
        let start = search_from + rel;
        let call = balanced_call(code, start);
        if call.contains(&needle) {
            return Some(call);
        }
        search_from = start + call.len();
    }
    None
}

/// 項目列(`&[ &a, &b, … ]`)の識別子。
fn submenu_item_idents(call: &str) -> Vec<&str> {
    let open = call.rfind("&[").expect("submenu call has an item list") + 1;
    let close = matching_close(call, open);
    call[open + 1..close]
        .split(',')
        .map(|s| s.trim().trim_start_matches('&').trim())
        .filter(|s| !s.is_empty())
        .collect()
}

/// `let <name> = <Kind>::with_id(app, <CONST>, …)` の呼び出し全体と束縛名。
fn item_call_using<'a>(code: &'a str, kind: &str, const_name: &str) -> Option<(&'a str, &'a str)> {
    let needle = format!("{kind}::with_id(");
    let mut from = 0;
    while let Some(rel) = code[from..].find(&needle) {
        let start = from + rel;
        let call = balanced_call(code, start);
        if call.contains(const_name) {
            let before = &code[..start];
            let let_at = before.rfind("let ").expect("binding");
            let binding = before[let_at + 4..].trim().trim_end_matches('=').trim();
            return Some((call, binding));
        }
        from = start + call.len();
    }
    None
}

// ---------------------------------------------------------------------------
// AC-94-1 — 1 つの窓・Window ▸ Agents・閉じるは隠す・印
// ---------------------------------------------------------------------------

/// 1. ラベル・題・経路は定数で 1 つ。`is_agents_window` は厳密一致。文書の窓(`terminal_allowed`)でも印刷窓でもない。
#[test]
fn ac94_1_the_agents_window_has_one_label_and_is_neither_a_document_nor_a_print_window() {
    assert_eq!(AGENTS_WINDOW_LABEL, "agents");
    assert_eq!(AGENTS_WINDOW_TITLE, "Agents");
    assert_eq!(AGENTS_WINDOW_ROUTE, "agents");
    assert!(is_agents_window("agents"));
    for other in ["main", "vellis-1", "Agents", "agents ", " agents", "agents-1", "print-01ARZ3NDEKTSV4RRFFQ69G5FAV", ""] {
        assert!(!is_agents_window(other), "{other:?}");
    }
    assert!(!terminal_allowed(AGENTS_WINDOW_LABEL), "the Agents window cannot use the terminal commands (契約1)");
    assert!(!is_print_window(AGENTS_WINDOW_LABEL));
}

/// 2. 出す: 無ければ作る(`WebviewWindowBuilder::new(…, AGENTS_WINDOW_LABEL, …)`・`WebviewUrl::App`・題 `AGENTS_WINDOW_TITLE`)、
///    あれば `get_webview_window` で引いて `unminimize` → `show` → `set_focus`。作るのは 1 か所(= 2 つ目が生まれない)。
#[test]
fn ac94_1_show_creates_the_window_once_and_otherwise_brings_it_to_the_front() {
    let code = code_of("src/agents/window.rs");
    assert!(!code.is_empty(), "src-tauri/src/agents/window.rs must exist");
    let body = fn_body(&code, "show_agents_window");
    let flat = no_ws(&body);
    // main の取り込み(2026-12-07・由谷承認): 要件93 契約13 の 4(print.rs 以外は `get_webview_window` を使わない)に合わせ、窓を引く呼び出しを `get_webview_window(` から `get_window(` に改めた(窓を探してから作る、は同じ)。
    assert!(flat.contains("get_window("), "looks the window up before creating one: {body}");
    assert!(body.contains("WebviewWindowBuilder::new("), "creates it when missing: {body}");
    assert!(body.contains("AGENTS_WINDOW_LABEL"), "the label is the constant: {body}");
    assert!(body.contains("WebviewUrl::App(") && body.contains("AGENTS_WINDOW_ROUTE"), "loads the agents route: {body}");
    assert!(body.contains("AGENTS_WINDOW_TITLE"), "titled Agents: {body}");
    for call in [".unminimize(", ".show(", ".set_focus("] {
        assert!(flat.contains(call), "{call} brings the existing window to the front: {body}");
    }
    assert!(flat.contains("set_always_on_top("), "re-applies the remembered always-on-top when showing: {body}");
    let creations = all_rust_sources()
        .into_iter()
        .filter(|(_, src)| src.contains("WebviewWindowBuilder::new(") && src.contains("AGENTS_WINDOW_LABEL"))
        .map(|(rel, _)| rel)
        .collect::<Vec<_>>();
    assert_eq!(creations, vec!["agents/window.rs".to_string()], "the Agents window is built in one place only");
}

/// 3. 隠す: `hide()`(`close` / `destroy` ではない)。切り替えは出ていれば隠す・隠れていれば出す。
#[test]
fn ac94_1_hide_hides_without_destroying_and_toggle_switches() {
    let code = code_of("src/agents/window.rs");
    let hide = no_ws(&fn_body(&code, "hide_agents_window"));
    assert!(hide.contains(".hide("), "hide_agents_window hides: {hide}");
    assert!(!hide.contains(".close(") && !hide.contains(".destroy("), "never closes or destroys the window: {hide}");
    let toggle = no_ws(&fn_body(&code, "toggle_agents_window"));
    assert!(toggle.contains("show_agents_window(") && toggle.contains("hide_agents_window("), "toggle uses both: {toggle}");
    assert!(toggle.contains("is_visible(") || toggle.contains("shown"), "toggle decides on whether the window is shown: {toggle}");
}

/// 4. Window ▸ Agents: `CheckMenuItem::with_id(app, AGENTS_ITEM_ID, "Agents", true, false, Some(AGENTS_ACCELERATOR))` が Window メニューの
///    末尾に(区切り線を挟んで)ある。ショートカットは Shift + Command + A で、ほかと重ならない。
///    (main の取り込み(2026-12-07・由谷「最新のmainを取り込んでください」「メニューの一番下」): 要件92 第3段a が Move Tab の後に
///    Focus Group の項目を append するので、Agents は slice でなく、Focus Group の向きの項目の append の後に append する)
#[test]
fn ac94_1_window_menu_holds_a_check_item_agents_with_shift_command_a() {
    assert_eq!(AGENTS_ITEM_ID, "agents");
    assert_eq!(AGENTS_ACCELERATOR, "CmdOrCtrl+Shift+A");
    let expected = Accelerator::from_str("CmdOrCtrl+Shift+A").expect("parses");
    assert_eq!(Accelerator::from_str(AGENTS_ACCELERATOR).expect("the accelerator parses (tauri drops an unparseable one silently)"), expected);

    let code = menu_rs_code();
    let (call, binding) = item_call_using(&code, "CheckMenuItem", "AGENTS_ITEM_ID").expect("menu.rs builds CheckMenuItem::with_id(…AGENTS_ITEM_ID…)");
    assert!(call.contains("\"Agents\""), "labelled Agents (English): {call}");
    assert!(call.contains("AGENTS_ACCELERATOR"), "uses the accelerator constant: {call}");
    let flat = no_ws(call);
    assert!(flat.contains(",true,false,"), "enabled, unchecked at start (the check follows whether the window is shown): {call}");

    let window = submenu_call_with_label(&code, "Window").expect("menu.rs builds a \"Window\" submenu");
    let idents = submenu_item_idents(window);
    assert!(idents.iter().any(|i| *i == "move_tab_to_new_window_item"), "the Window slice holds Move Tab to New Window: {idents:?}");
    assert!(!idents.iter().any(|i| *i == binding), "Agents is appended after the Focus Group items, not in the slice: {idents:?}");
    let flat = no_ws(&code);
    let appends: Vec<&str> = flat.match_indices("window_menu.append_items(&[").map(|(at, _)| {
        let rest = &flat[at + "window_menu.append_items(&[".len()..];
        &rest[..rest.find(']').expect("append_items list closes")]
    }).collect();
    let last = appends.last().unwrap_or_else(|| panic!("menu.rs appends items to the Window menu"));
    let items: Vec<&str> = last.split(',').map(|i| i.trim_start_matches('&')).collect();
    assert_eq!(items.len(), 2, "the last append is a separator and Agents: {last}");
    assert_eq!(items[1], binding, "Agents is the last entry of the Window menu: {last}");
    assert!(code.contains(&format!("let {} = PredefinedMenuItem::separator(", items[0])), "`{}` is a separator", items[0]);
    let agents_at = flat.find(&format!("window_menu.append_items(&[&{},&{}])", items[0], binding)).expect("the Agents append");
    let groups_at = flat.find("window_menu.append_items(&[&direction_sep").expect("the Focus Group direction append (要件92 第3段a)");
    assert!(agents_at > groups_at, "Agents comes after the Focus Group items");
    assert!(!flat[agents_at..].contains("window_menu.append("), "nothing is appended to the Window menu after Agents");

    // No collision with any other accelerator in menu.rs (周回0 の 5 と同じ走査).
    let all: Vec<(String, Accelerator)> = string_literals(&code)
        .into_iter()
        .filter(|s| s.contains('+'))
        .filter_map(|s| Accelerator::from_str(&s).ok().map(|a| (s, a)))
        .collect();
    assert_eq!(all.iter().filter(|(_, a)| *a == expected).count(), 1, "Shift + Command + A exactly once in menu.rs");
    for (i, (raw_a, acc_a)) in all.iter().enumerate() {
        for (raw_b, acc_b) in all.iter().skip(i + 1) {
            assert!(acc_a != acc_b, "duplicate accelerator in menu.rs: '{raw_a}' collides with '{raw_b}'");
        }
    }
}

/// 5. クリックの dispatch(lib.rs の `on_menu_event`): AGENTS_ITEM_ID → muda の反転を戻してから `toggle_agents_window`。印は `sync_agents_item` が合わせる。
#[test]
fn ac94_1_the_menu_click_toggles_the_window_and_the_check_follows_the_window() {
    let lib = lib_rs_code();
    let at = lib.find("menu::AGENTS_ITEM_ID").expect("lib.rs dispatches menu::AGENTS_ITEM_ID");
    let arm = &lib[at..at + 400];
    assert!(arm.contains("toggle_agents_window("), "the arm toggles the window: {arm}");
    assert!(arm.contains("revert_check_toggle("), "muda's click flip is reverted; the check follows the window: {arm}");

    let menu = menu_rs_code();
    let sync = no_ws(&fn_body(&menu, "sync_agents_item"));
    assert!(sync.contains("AGENTS_ITEM_ID") && sync.contains("set_checked("), "sync_agents_item sets the check: {sync}");
    let window = code_of("src/agents/window.rs");
    assert!(window.contains("sync_agents_item("), "show / hide tell the menu");
}

/// 6. 閉じるボタンと Command + W は隠す: `on_window_event` の `CloseRequested` で Agents の窓なら `prevent_close()` して隠す。
#[test]
fn ac94_1_close_requested_on_the_agents_window_hides_it() {
    let lib = lib_rs_code();
    let at = lib.find(".on_window_event(").expect("lib.rs has on_window_event");
    let handler = balanced_call(&lib, at);
    let close_at = handler.find("CloseRequested").expect("on_window_event handles WindowEvent::CloseRequested");
    let branch = &handler[close_at..];
    let branch = &branch[..branch.len().min(900)];
    assert!(branch.contains("prevent_close()"), "the close is prevented: {branch}");
    assert!(branch.contains("is_agents_window(") || branch.contains("AGENTS_WINDOW_LABEL"), "only for the Agents window: {branch}");
    assert!(branch.contains("hide_agents_window(") || branch.contains(".hide("), "and the window is hidden: {branch}");
}

// ---------------------------------------------------------------------------
// AC-94-2 — 常に手前・控えて戻す
// ---------------------------------------------------------------------------

/// 7. 常に手前: command `agents_set_always_on_top` が `set_always_on_top(` を呼び、控えを書く。
#[test]
fn ac94_2_always_on_top_is_set_through_the_window_and_remembered() {
    let code = code_of("src/commands/agents.rs");
    assert!(!code.is_empty(), "src-tauri/src/commands/agents.rs must exist");
    let body = no_ws(&fn_body(&code, "agents_set_always_on_top"));
    assert!(body.contains("set_always_on_top("), "{body}");
    assert!(body.contains("write_agents_window_state(") || body.contains("always_on_top"), "remembers the choice: {body}");
    let sources = all_rust_sources();
    let writers: Vec<&str> = sources.iter().filter(|(_, s)| s.contains("write_agents_window_state(")).map(|(r, _)| r.as_str()).collect();
    assert!(!writers.is_empty(), "something writes agents-window.json");
}

/// 8. 控えの純関数: 既定は隠す・常に手前なし。壊れたファイルは既定。知らないキーは無視。bool でない値はその項目だけ既定。
#[test]
fn ac94_2_parsing_the_remembered_state_falls_back_to_defaults() {
    assert_eq!(AGENTS_WINDOW_STATE_FILENAME, "agents-window.json");
    assert_eq!(AgentsWindowState::default(), AgentsWindowState { shown: false, always_on_top: false });
    assert_eq!(
        parse_agents_window_state(r#"{"shown": true, "always_on_top": true}"#),
        AgentsWindowState { shown: true, always_on_top: true }
    );
    assert_eq!(
        parse_agents_window_state(r#"{"shown": true, "always_on_top": false, "x": 1, "y": 2}"#),
        AgentsWindowState { shown: true, always_on_top: false },
        "unknown keys are ignored"
    );
    assert_eq!(parse_agents_window_state(r#"{"shown": "yes", "always_on_top": true}"#), AgentsWindowState { shown: false, always_on_top: true });
    for broken in ["", "   ", "{", "not json", "[]", "42", "null", "\"shown\"", r#"{"shown": true"#] {
        assert_eq!(parse_agents_window_state(broken), AgentsWindowState::default(), "{broken:?} → defaults");
    }
}

/// 9. 置き場は settings.json と同じフォルダ。読む(無い・壊れた → 既定)・書く(親フォルダを作る)・書いたものが読める。
#[test]
fn ac94_2_the_state_file_lives_next_to_settings_and_round_trips() {
    assert_eq!(
        agents_window_state_path(Some("/xdg"), Some(Path::new("/home/u"))),
        Some(PathBuf::from("/xdg/vellis/agents-window.json"))
    );
    assert_eq!(
        agents_window_state_path(None, Some(Path::new("/home/u"))),
        Some(PathBuf::from("/home/u/.config/vellis/agents-window.json"))
    );
    assert_eq!(agents_window_state_path(Some(""), Some(Path::new("/home/u"))), Some(PathBuf::from("/home/u/.config/vellis/agents-window.json")), "an empty XDG value is ignored");
    assert_eq!(agents_window_state_path(None, None), None);

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("nested/vellis").join(AGENTS_WINDOW_STATE_FILENAME);
    assert_eq!(read_agents_window_state(&path), AgentsWindowState::default(), "missing file → defaults");
    let state = AgentsWindowState { shown: true, always_on_top: true };
    write_agents_window_state(&path, &state).expect("writes, creating the folder");
    assert_eq!(read_agents_window_state(&path), state);
    let text = std::fs::read_to_string(&path).unwrap();
    let json: serde_json::Value = serde_json::from_str(&text).expect("the file is JSON");
    assert_eq!(json, serde_json::json!({"shown": true, "always_on_top": true}), "only the two fields (position and size belong to the window-state plugin)");
    std::fs::write(&path, "{ this is broken").unwrap();
    assert_eq!(read_agents_window_state(&path), AgentsWindowState::default(), "broken file → defaults");
    std::fs::create_dir_all(dir.path().join("a-dir")).unwrap();
    assert_eq!(read_agents_window_state(&dir.path().join("a-dir")), AgentsWindowState::default(), "unreadable (a directory) → defaults");
}

/// 10. 位置と大きさは window-state のプラグイン: `tracks_window_state("agents")` が真。AC-12b の既存の判定(`main` だけ真・`vellis-N`・印刷窓は偽)は変わらない。
#[test]
fn ac94_2_window_state_plugin_tracks_the_agents_window_too() {
    assert!(tracks_window_state(AGENTS_WINDOW_LABEL));
    assert!(tracks_window_state("main"));
    for label in ["vellis-1", "vellis-10", "print-01ARZ3NDEKTSV4RRFFQ69G5FAV", "Agents", "agents-2", ""] {
        assert!(!tracks_window_state(label), "{label:?}");
    }
    let lib = lib_rs_code();
    let start = lib.find("tauri_plugin_window_state::Builder").expect("lib.rs registers the window-state plugin");
    let chain = &lib[start..start + 400];
    assert!(chain.contains("tracks_window_state"), "the filter still decides with tracks_window_state: {chain}");
}

/// 11. 画面の外の位置は見える位置に戻す(純関数)。
#[test]
fn ac94_2_positions_off_screen_are_clamped_back_into_a_screen() {
    assert_eq!(MIN_VISIBLE_PX, 64.0);
    let main = Rect { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };
    let left = Rect { x: -1440.0, y: 100.0, width: 1440.0, height: 900.0 };
    let screens = [main, left];
    let inside = Rect { x: 200.0, y: 300.0, width: 640.0, height: 480.0 };
    assert_eq!(clamp_to_visible(inside, &screens), inside, "a visible window is left alone");
    let on_left = Rect { x: -1000.0, y: 200.0, width: 640.0, height: 480.0 };
    assert_eq!(clamp_to_visible(on_left, &screens), on_left, "on the second display is visible too");
    let partly = Rect { x: 1920.0 - 80.0, y: 1080.0 - 80.0, width: 640.0, height: 480.0 };
    assert_eq!(clamp_to_visible(partly, &screens), partly, "80 × 80 px overlap is enough to grab");

    let far_right = Rect { x: 5000.0, y: 300.0, width: 640.0, height: 480.0 };
    let back = clamp_to_visible(far_right, &screens);
    assert_eq!((back.width, back.height), (640.0, 480.0), "size is kept");
    assert_eq!(back, Rect { x: 1920.0 - 640.0, y: 300.0, width: 640.0, height: 480.0 }, "moved to the nearest screen's edge");

    let above = Rect { x: 100.0, y: -2000.0, width: 640.0, height: 480.0 };
    assert_eq!(clamp_to_visible(above, &screens), Rect { x: 100.0, y: 0.0, width: 640.0, height: 480.0 });

    let sliver = Rect { x: 1920.0 - 10.0, y: 500.0, width: 640.0, height: 480.0 };
    assert_eq!(clamp_to_visible(sliver, &screens), Rect { x: 1920.0 - 640.0, y: 500.0, width: 640.0, height: 480.0 }, "10 px of overlap is not visible enough");

    let huge = Rect { x: 9000.0, y: 9000.0, width: 4000.0, height: 3000.0 };
    let shrunk = clamp_to_visible(huge, &screens);
    assert_eq!(shrunk, Rect { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 }, "larger than the screen: shrunk to fit, then placed inside");

    assert_eq!(clamp_to_visible(far_right, &[]), far_right, "no screen information: left alone");
}

/// 12. 起動時に戻す: `restore_agents_window_at_launch` が控えの `shown` を見て出し、`clamp_to_visible` で画面の中へ。`setup` から呼ばれる。
#[test]
fn ac94_2_launch_restores_the_window_when_it_was_shown_and_clamps_its_position() {
    let code = code_of("src/agents/window.rs");
    let body = no_ws(&fn_body(&code, "restore_agents_window_at_launch"));
    assert!(body.contains("read_agents_window_state(") || body.contains("shown"), "reads the remembered state: {body}");
    assert!(body.contains("show_agents_window("), "shows it when it was shown: {body}");
    assert!(body.contains("clamp_to_visible("), "moves an off-screen position back: {body}");
    let lib = lib_rs_code();
    assert!(lib.contains("restore_agents_window_at_launch("), "lib.rs setup restores the Agents window");
}

// ---------------------------------------------------------------------------
// AC-94-2 — 最後の窓(契約1 (a-4))
// ---------------------------------------------------------------------------

/// 13. 文書の窓と印刷の窓が 0 になるとアプリが終わる(今のまま)。Agents の窓はどちらの数にも入らない。
#[test]
fn ac94_2_the_agents_window_does_not_count_toward_the_last_window() {
    assert!(should_exit_after_destroy(0, 0), "no document and no print window → exit, Agents window or not");
    assert!(!should_exit_after_destroy(1, 0));
    assert!(!should_exit_after_destroy(0, 1));
    assert!(!is_print_window(AGENTS_WINDOW_LABEL), "the print count (is_print_window) never includes the Agents window");

    // The Destroyed handler is as before: document windows from the WindowManager, print windows by label.
    let lib = lib_rs_code();
    let at = lib.find(".on_window_event(").unwrap();
    let handler = balanced_call(&lib, at);
    let destroyed = &handler[handler.find("WindowEvent::Destroyed").expect("Destroyed branch")..];
    let flat = no_ws(destroyed);
    assert!(flat.contains("should_exit_after_destroy(document_windows,print_windows)"), "the exit decision is unchanged");
    assert!(flat.contains("is_print_window(other)"), "print windows are still counted by label");

    // The Agents window is never registered as a document window.
    for (rel, src) in all_rust_sources() {
        let flat = no_ws(&src);
        let mut from = 0;
        while let Some(rel_at) = flat[from..].find("register_window(") {
            let at = from + rel_at;
            let call = balanced_call(&flat, at);
            assert!(
                !call.contains("AGENTS_WINDOW_LABEL") && !call.contains("\"agents\""),
                "{rel}: the Agents window must not be registered in the WindowManager: {call}"
            );
            from = at + call.len();
        }
    }
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    wm.register_window("main".into(), WindowArgs::default());
    assert_eq!(wm.window_count(), 1);
    assert!(!wm.iter().any(|(label, _)| is_agents_window(label)));
}

// ---------------------------------------------------------------------------
// AC-94-2 — 権限(契約1)
// ---------------------------------------------------------------------------

/// 14. 純関数: `agents` は本要件の command と `get_theme` だけ。ターミナルと文書の command は偽。文書の窓は全部真。
#[test]
fn ac94_2_app_command_allowed_by_window_label() {
    // 要件94 段階2 で更新(2026-12-07 由谷承認): リモートのマシンの command 2 つ(agents_ssh_hosts / agents_set_remote_hosts)を末尾に足す(契約15 (s1))。
    // 要件103 で改めた(2026-12-10 由谷承認 3): 行から root の窓を開く command 2 つ(agents_open_root / agents_root_windows)を末尾に足す(要件103 契約4 の 3)。
    assert_eq!(
        AGENTS_WINDOW_COMMANDS,
        &[
            "agents_snapshot",
            "agents_focus_session",
            "agents_set_always_on_top",
            "agents_mark_read",
            "get_theme",
            "agents_ssh_hosts",
            "agents_set_remote_hosts",
            // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約3): 行を終わらせる command(Agents の窓の右クリックの End Session…)を agents_set_remote_hosts の直後に足す。
            "agents_end_session",
            "agents_open_root",
            "agents_root_windows",
            // 要件124 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-124.md 契約3 の 5): Agents の窓の Show Window の command を agents_root_windows の直後に足す。
            "agents_show_root_window",
            // 要件125 で改めた(2026-12-21・仕様の変更に合わせる。根拠= req-125.md 契約3 の 1): Agents の窓の New Window の command を agents_show_root_window の直後に足す。
            "agents_new_window",
            // 要件104 で改めた(2026-12-13・docs/requirements/req-104.md「要件側更新の承認」3): 帯の棒から Usage の窓を開く command と、棒の元を返す command を末尾に足す。
            "agents_open_usage",
            "usage_limits",
            // 要件116 で改めた(2026-12-16・仕様の変更に合わせる。根拠= req-116.md 起案時判断 (a)(f)・契約1・2): Agents の窓の行の Rename Session… は tmux のパネルと同じ tmux_rename_session を呼ぶので、末尾に 1 つ足す(ほかの tmux の command は足さない)。
            "tmux_rename_session",
        ]
    );
    for cmd in AGENTS_WINDOW_COMMANDS {
        assert!(app_command_allowed("agents", cmd), "{cmd} is the Agents window's own");
    }
    for cmd in [
        "terminal_spawn", "terminal_write", "terminal_resize", "terminal_ack", "terminal_busy", "terminal_kill",
        "open_document", "save_document", "save_document_as", "set_root", "switch_root_confirmed", "new_window", "list_dir",
        "subscribe_dir", "search_in_folder", "list_history", "list_recent_files", "list_bookmarks", "print_html",
        "agents_report_records", "agents_terminal_shown", "agents_show_window", "get_build_info", "init_window", "",
    ] {
        assert!(!app_command_allowed("agents", cmd), "{cmd} must not be callable from the Agents window");
    }
    for label in ["main", "vellis-1", "vellis-42"] {
        for cmd in ["terminal_spawn", "open_document", "set_root", "agents_snapshot", "agents_show_window", "agents_report_records", "get_theme"] {
            assert!(app_command_allowed(label, cmd), "{label}: {cmd} is allowed as before");
        }
    }
    assert!(COMMAND_NOT_ALLOWED_PREFIX.ends_with(": "));
    assert!(COMMAND_NOT_ALLOWED_PREFIX.is_ascii(), "English (要件35)");
}

/// 15. `invoke_handler` の包み(走査): 両方の cfg で `gated(tauri::generate_handler![…])`。`generate_handler![` は 2 つのまま。包みは `app_command_allowed` で決めて `reject` する。
///     main の取り込み(2026-12-07・由谷承認): 要件93 契約11 の 1 で `.invoke_handler(` の中身が `web_tab::admit` の包みになったので、`.invoke_handler(gated(` で始まる形の検査を、`let handler = web_tab::typed_handler(commands::gate::gated(tauri::generate_handler![…]));` に束ねて `.invoke_handler(…)` の中の `web_tab::admit` の後で呼ぶ形の検査に改めた(ゲートを通らない handler が無い=一覧は 2 つ・どちらも `gated` の中、は同じ)。
#[test]
fn ac94_2_invoke_handler_is_wrapped_by_the_gate_in_both_builds() {
    let lib = no_ws(&lib_rs_code());
    let tail = |s: &str| s.chars().rev().take(120).collect::<Vec<_>>().into_iter().rev().collect::<String>();
    let head = |s: &str| s.chars().take(200).collect::<String>();
    // 束ねた `handler` をじかに呼ぶ所(`.invoke_handler(` / `typed_handler(` / `x.handler(` / `m::handler(` は数えない)。
    let calls_handler = |text: &str| {
        text.match_indices("handler(")
            .any(|(i, _)| !text[..i].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_' || c == '.' || c == ':'))
    };

    assert_eq!(lib.matches("generate_handler![").count(), 2, "still exactly two handler lists");

    // どちらの一覧も `gated(…)` の引数で、`typed_handler(gated(generate_handler![…]))` だけを `handler` に束ねる。
    let mut bound = Vec::new();
    for (at, _) in lib.match_indices("generate_handler![") {
        let before = &lib[..at];
        let before = before.strip_suffix("tauri::").unwrap_or(before);
        let before = before
            .strip_suffix("gated(")
            .unwrap_or_else(|| panic!("the generated handler is the argument of commands::gate::gated(...): ...{}", tail(&lib[..at])));
        let before = before.strip_suffix("commands::gate::").unwrap_or(before);
        let before = before
            .strip_suffix("web_tab::typed_handler(")
            .unwrap_or_else(|| panic!("the gated handler is what web_tab::typed_handler(...) takes: ...{}", tail(&lib[..at])));
        assert!(before.ends_with("lethandler="), "the gated handler is bound as `let handler = ...`: ...{}", tail(&lib[..at]));
        let typed = balanced_call(&lib, before.len());
        assert!(typed.ends_with("]))"), "`handler` is the gated list and nothing else: ...{}", tail(typed));
        bound.push(before.len());
    }

    // `.invoke_handler(…)` は 2 つ。中で `web_tab::admit` を通してから、束ねた `handler` を呼ぶ(一覧をここで作らない)。
    let mut installed = Vec::new();
    for (at, _) in lib.match_indices(".invoke_handler(") {
        let call = balanced_call(&lib, at);
        let admit = call
            .find("web_tab::admit(")
            .unwrap_or_else(|| panic!("the invoke handler goes through web_tab::admit(...) first: {}", head(call)));
        assert!(!calls_handler(&call[..admit]), "the handler is not called before web_tab::admit: {}", head(call));
        assert!(calls_handler(&call[admit..]), "the gated `handler` is called after web_tab::admit: {}", head(call));
        assert!(!call.contains("generate_handler!["), "no handler list is built inside .invoke_handler(...): {}", head(call));
        installed.push(at);
    }
    assert_eq!(installed.len(), 2, "both the webdriver and the production builder install the handler");
    assert_eq!(bound.len(), 2, "both builds bind a gated handler");
    assert!(
        bound[0] < installed[0] && installed[0] < bound[1] && bound[1] < installed[1],
        "each build binds its gated handler and then installs it: bound at {bound:?}, installed at {installed:?}"
    );

    let gate = code_of("src/commands/gate.rs");
    let body = no_ws(&fn_body(&gate, "gated"));
    assert!(body.contains("app_command_allowed("), "the wrapper decides with the pure function: {body}");
    assert!(body.contains(".label()"), "by the calling webview's label: {body}");
    assert!(body.contains(".command()"), "and the command name: {body}");
    assert!(body.contains(".reject("), "a refused call is rejected (the body never runs): {body}");
    assert!(body.contains("COMMAND_NOT_ALLOWED_PREFIX"), "with the English message: {body}");
}

#[tauri::command]
fn probe() -> &'static str {
    "pong"
}

fn invoke_request(cmd: &str) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: "http://tauri.localhost".parse().unwrap(),
        body: InvokeBody::default(),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    }
}

/// 16. mock で実際に: `gated` に包んだ handler は、ラベル `agents` の webview からの(許可の無い)command を拒否し、`main` からは通す。
///     包みが無ければ `agents` からも通る(アプリの ACL の manifest が無い=周回0 の発見)ので、拒否は包みの働き。
#[test]
fn ac94_2_the_gate_rejects_from_the_agents_window_and_passes_from_a_document_window() {
    let app = mock_builder()
        .invoke_handler(gated(tauri::generate_handler![probe]))
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let main = WebviewWindowBuilder::new(&app, "main", WebviewUrl::default()).build().expect("main webview");
    let agents = WebviewWindowBuilder::new(&app, AGENTS_WINDOW_LABEL, WebviewUrl::default()).build().expect("agents webview");

    let from_main = get_ipc_response(&main, invoke_request("probe"));
    assert_eq!(from_main.map(|b| b.deserialize::<String>().unwrap()), Ok("pong".to_string()), "a document window calls everything as before");

    let from_agents = get_ipc_response(&agents, invoke_request("probe"));
    let error = from_agents.expect_err("the Agents window must be refused");
    let text = error.as_str().unwrap_or_default().to_string();
    assert!(text.starts_with(COMMAND_NOT_ALLOWED_PREFIX), "English refusal naming the command: {error}");
    assert!(text.contains("probe"), "{error}");

    // Control: without the gate the same call from `agents` succeeds (so the refusal above is the gate's doing).
    let ungated = mock_builder()
        .invoke_handler(tauri::generate_handler![probe])
        .build(mock_context(noop_assets()))
        .expect("mock app");
    let agents2 = WebviewWindowBuilder::new(&ungated, AGENTS_WINDOW_LABEL, WebviewUrl::default()).build().unwrap();
    assert_eq!(
        get_ipc_response(&agents2, invoke_request("probe")).map(|b| b.deserialize::<String>().unwrap()),
        Ok("pong".to_string()),
        "precondition: app commands are not ACL-checked without the gate"
    );
}

/// 17. プラグインと core の command: `agents` の窓のための別の capability(`capabilities/agents.json`)。`default.json` は `main` / `vellis-*` のまま。
///     `tauri.conf.json` の `app.windows` に Agents の窓は無い(実行時に作る)。
#[test]
fn ac94_2_the_agents_window_has_its_own_minimal_capability_and_is_not_in_tauri_conf() {
    let text = read_source_or_empty("capabilities/agents.json");
    assert!(!text.is_empty(), "src-tauri/capabilities/agents.json must exist");
    let cap: serde_json::Value = serde_json::from_str(&text).expect("agents.json is JSON");
    assert_eq!(cap["windows"], serde_json::json!(["agents"]), "only the Agents window");
    let permissions: Vec<String> = cap["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .map(|p| p.as_str().map(str::to_string).or_else(|| p["identifier"].as_str().map(str::to_string)).unwrap_or_default())
        .collect();
    assert!(permissions.iter().any(|p| p == "core:default"), "events need core:default: {permissions:?}");
    // 要件110 で改めた(2026-12-14・仕様の変更に合わせる。根拠= req-110.md 契約1 (h)・契約2: Agents の窓の End Session… の確かめのシート
    // = `message`): `dialog:` のうち `dialog:allow-message` だけを許す(前は `dialog:` を 1 つも許さなかった)。ほかの dialog の権限と
    // opener: / fs: / shell: は今までどおり禁じる。
    let dialog: Vec<&String> = permissions.iter().filter(|p| p.starts_with("dialog:")).collect();
    assert!(dialog.iter().all(|p| p.as_str() == "dialog:allow-message"), "only the message sheet of the dialog plugin for the Agents window: {permissions:?}");
    for forbidden_prefix in ["opener:", "fs:", "shell:"] {
        assert!(!permissions.iter().any(|p| p.starts_with(forbidden_prefix)), "no {forbidden_prefix} for the Agents window: {permissions:?}");
    }
    let default: serde_json::Value = serde_json::from_str(&read_source_or_empty("capabilities/default.json")).unwrap();
    assert_eq!(default["windows"], serde_json::json!(["main", "vellis-*"]), "default.json is unchanged (AC-74-23 fixes its SHA)");
    let conf: serde_json::Value = serde_json::from_str(&read_source_or_empty("tauri.conf.json")).unwrap();
    let windows = conf["app"]["windows"].as_array().unwrap();
    assert_eq!(windows.len(), 1, "no second window in tauri.conf.json; the Agents window is created at run time");
    assert!(windows.iter().all(|w| w.get("label").and_then(|l| l.as_str()) != Some("agents")));
}

/// 18. 本要件の command が両方の `generate_handler!` に 1 回ずつ、`branches_startup` の直後にこの順で登録される。
///     (main の取り込み(2026-12-07・由谷「最新のmainを取り込んでください」「末尾に並べる」): `terminal_kill` の直後は #908 の terminal_dropped_paths が固定したので、main の一覧の末尾へ移した)
#[test]
fn ac94_2_the_agents_commands_are_registered_once_in_both_handler_lists() {
    const AGENTS_COMMANDS: [&str; 7] = [
        "agents_snapshot",
        "agents_focus_session",
        "agents_set_always_on_top",
        "agents_mark_read",
        "agents_show_window",
        "agents_report_records",
        "agents_terminal_shown",
    ];
    let lib = lib_rs_code();
    let lists: Vec<Vec<String>> = lib
        .match_indices("generate_handler![")
        .map(|(at, needle)| {
            let start = at + needle.len();
            let end = lib[start..].find(']').expect("handler list must close") + start;
            lib[start..end]
                .split(',')
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.rsplit("::").next().unwrap().to_string())
                .collect()
        })
        .collect();
    assert_eq!(lists.len(), 2);
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        for cmd in AGENTS_COMMANDS {
            assert_eq!(list.iter().filter(|n| *n == cmd).count(), 1, "{which}: {cmd} registered once: {list:?}");
        }
        let anchor = list.iter().position(|n| n == "branches_startup").expect("branches_startup");
        assert_eq!(&list[anchor + 1..anchor + 1 + AGENTS_COMMANDS.len()], &AGENTS_COMMANDS.map(String::from), "{which}: the seven follow branches_startup in this order");
    }
    let commands_mod = code_of("src/commands/mod.rs");
    assert!(commands_mod.contains("pub mod agents;") && commands_mod.contains("pub mod gate;"), "commands/mod.rs declares agents and gate");
    assert!(lib.contains("pub mod agents;"), "lib.rs declares `pub mod agents;`");
}
