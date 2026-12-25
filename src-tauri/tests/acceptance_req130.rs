//! 要件130(ショートカットキーの一覧 Help ▸ Keyboard Shortcuts)の受け入れテスト — Rust の側(窓の選び方・command・配線・依存)
//! (docs/requirements/req-130.md 契約1・契約3 の 1・契約4 / AC-130-1・AC-130-2・AC-130-3・AC-130-7)。
//! 本物のメニュー(macOS の NSMenu)と一覧の一致・最上位の並び・Help の登録は src-tauri/tests/acceptance_req130_menu.rs。
//! 画面は src/components/KeyboardShortcutsView.req130.wiring.test.ts ほか(ファイルの名前に req130 を含むもの)。AC-130-6(実機)はテストにしない。
//!
//! ここのテストは純関数を呼ぶ・ソースを読む・mock の窓を作るだけ。利用者のファイルには触れない。
//!
//! ## 実装への約束(test-writer が決めた形。implementer はこれに従う)
//! ### `vellis_lib::menu`(`src-tauri/src/menu.rs`)
//! - `pub const HELP_MENU_ID: &str`・`pub const KEYBOARD_SHORTCUTS_ITEM_ID: &str`(ほかの id と重ならない)
//! - `pub const KEYBOARD_SHORTCUTS_ACCELERATOR: &str = "CmdOrCtrl+/";`
//! - `pub const MENU_KEYBOARD_SHORTCUTS_EVENT: &str = "menu_keyboard_shortcuts";`(payload 無し。フロントの
//!   `$lib/layout/tab-menu` の同名の定数と同じ綴り)
//! - `build` の中の Help のサブメニューの名前は `help_menu`(`Menu::with_items` の最後)
//! - `pub fn keyboard_shortcuts_target(windows: &[(&str, bool)], focus_order: &[String]) -> Option<String>`: 一覧のタブを開く窓
//!   1. 前面の窓が文書の窓なら、それ
//!   2. ほか(Agents・Usage・印刷の窓が前面・前面が無い)は、最後に使った文書の窓(`focus_order` の先頭から、`windows` にあるもの)
//!   3. `focus_order` に当たるものが無ければ、`windows` の最初の文書の窓。文書の窓が 1 つも無ければ None(何もしない)
//! - `pub fn handle_keyboard_shortcuts_click(app: &AppHandle<Wry>)`: 上で選んだ窓を前に出してから(前面でないとき)
//!   `MENU_KEYBOARD_SHORTCUTS_EVENT` を **その窓だけ** に送る
//! - `menu_shortcuts`・`MenuShortcutGroup`・`MenuShortcut`(serde::Serialize)・`attach_help_menu_to_nsapp` は acceptance_req130_menu.rs の冒頭
//! ### `src-tauri/src/commands/shortcuts.rs`(新しいファイル。`commands/mod.rs` に `pub mod shortcuts;`)
//! - `#[tauri::command] pub fn keyboard_shortcuts(app: AppHandle) -> …`(`async fn` でもよい。Web からの引数は無い): 今のメニュー(`app.menu()`)を
//!   `menu::menu_shortcuts` に渡した答えを返す。JSON は `[{ "title": "File", "items": [{ "label": "New Window", "accelerator": "CmdOrCtrl+N" }] }]`
//! ### `src-tauri/src/lib.rs`
//! - 両方の `generate_handler!` に `commands::shortcuts::keyboard_shortcuts` を `get_theme` の直後に 1 つ(115 / 114)
//! - `set_menu` の後に `menu::attach_help_menu_to_nsapp(`・`on_menu_event` の腕で `menu::handle_keyboard_shortcuts_click(`
//!
//! ## 判断の記録(test-writer 2026-12-22)
//! - 契約1 の 3(Agents の窓・印刷の窓での扱い)は「項目を薄くする」でなく **「文書の窓を前に出してから開く」** にした。理由: 一覧を見たいのは
//!   どの窓にいるときも同じ・薄くするには前面の窓が変わるたびに項目を書き換える仕組みが要る・文書の窓が隠れたまま中だけ変わる(要件104 追補a A3 で
//!   避けた形)のを防げる。Usage の窓も同じ扱いにした
//! - どの文書の窓かは「最後に使った順」(要件103 の `focus_order`)で決める。`app.windows()` の並びは HashMap で決まらないため
//! - command は `AGENTS_WINDOW_COMMANDS`・`USAGE_WINDOW_COMMANDS` に足さない(一覧のタブは文書の窓だけ)
//!
//! ## 赤の源
//! `menu::keyboard_shortcuts_target` ほかの名前が無いのでコンパイルで赤(未実装)。コンパイルが通った後も、command の登録・配線の走査が赤。
//! 依存の集合の判定は最初から満たしている(変えないことの見張り)。

use std::collections::BTreeSet;
use std::path::PathBuf;

use vellis_lib::agents::{AGENTS_WINDOW_LABEL, USAGE_WINDOW_LABEL};
use vellis_lib::commands::gate::{app_command_allowed, AGENTS_WINDOW_COMMANDS, USAGE_WINDOW_COMMANDS};
use vellis_lib::menu::{
    keyboard_shortcuts_target, MenuShortcut, MenuShortcutGroup, HELP_MENU_ID, KEYBOARD_SHORTCUTS_ACCELERATOR, KEYBOARD_SHORTCUTS_ITEM_ID,
    MENU_KEYBOARD_SHORTCUTS_EVENT, WINDOW_MENU_ID,
};

const COMMAND: &str = "keyboard_shortcuts";
const COMMAND_FILE: &str = "src/commands/shortcuts.rs";
const CARGO_TOML: &str = include_str!("../Cargo.toml");
const PACKAGE_JSON: &str = include_str!("../../package.json");

// ---------------------------------------------------------------------------
// helpers(ソース走査。acceptance_req129.rs と同じ流儀)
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

fn must_exist(rel: &str) -> String {
    let code = code_of(rel);
    assert!(!code.trim().is_empty(), "{rel} must exist (要件130)");
    code
}

/// `name` の本文と、そこから呼ぶ同じファイルの関数の本文(`depth` 段まで)。
fn body_with_callees(code: &str, name: &str, depth: usize) -> String {
    let mut out = fn_body(code, name);
    let mut seen = BTreeSet::from([name.to_string()]);
    let mut frontier = out.clone();
    for _ in 0..depth {
        let mut next = String::new();
        for (at, _) in code.match_indices("fn ") {
            if code[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '_') {
                continue;
            }
            let callee: String = code[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            if callee.is_empty() || seen.contains(&callee) || !calls(&frontier, &callee) {
                continue;
            }
            seen.insert(callee.clone());
            next.push_str(&fn_body(code, &callee));
        }
        out.push_str(&next);
        frontier = next;
    }
    out
}

fn order(labels: &[&str]) -> Vec<String> {
    labels.iter().map(|s| s.to_string()).collect()
}

// ---------------------------------------------------------------------------
// AC-130-1 — 定数と配線
// ---------------------------------------------------------------------------

#[test]
fn ac130_1_the_item_is_command_slash_with_its_own_ids_and_event() {
    assert_eq!(KEYBOARD_SHORTCUTS_ACCELERATOR, "CmdOrCtrl+/");
    KEYBOARD_SHORTCUTS_ACCELERATOR
        .parse::<muda::accelerator::Accelerator>()
        .expect("Tauri drops an accelerator it cannot parse without an error");
    assert_eq!(MENU_KEYBOARD_SHORTCUTS_EVENT, "menu_keyboard_shortcuts");
    assert!(!HELP_MENU_ID.is_empty() && !KEYBOARD_SHORTCUTS_ITEM_ID.is_empty());
    assert_ne!(HELP_MENU_ID, KEYBOARD_SHORTCUTS_ITEM_ID);
    assert_ne!(HELP_MENU_ID, WINDOW_MENU_ID);
}

#[test]
fn ac130_1_the_page_listens_to_the_same_event_name() {
    let tab_menu = read_source_or_empty("../src/lib/layout/tab-menu.ts");
    assert!(
        tab_menu.contains(&format!("export const MENU_KEYBOARD_SHORTCUTS_EVENT = '{MENU_KEYBOARD_SHORTCUTS_EVENT}'")),
        "src/lib/layout/tab-menu.ts exports MENU_KEYBOARD_SHORTCUTS_EVENT with the spelling of menu.rs"
    );
}

/// Help は `set_menu` の後に macOS の Help のメニューにする(`set_as_help_menu_for_nsapp` は muda の `init_for_nsapp` の後でないと効かない)。
/// 押したら `handle_keyboard_shortcuts_click`。
#[test]
fn ac130_1_lib_rs_registers_the_help_menu_and_dispatches_the_item() {
    let lib = code_of("src/lib.rs");
    let set_menu = lib.find("app.set_menu(menu)?").expect("lib.rs installs the menu");
    let attach = lib.find("menu::attach_help_menu_to_nsapp(").expect("lib.rs hands the Help menu to NSApp");
    assert!(set_menu < attach, "attach_help_menu_to_nsapp comes after set_menu");

    let squashed = squash(&lib);
    let arm = squashed.find("menu::KEYBOARD_SHORTCUTS_ITEM_ID=>").expect("on_menu_event has an arm for the item");
    let rest = &squashed[arm..];
    let end = rest[1..].find("ifid==").map_or(rest.len(), |i| i + 1);
    assert!(rest[..end].contains("menu::handle_keyboard_shortcuts_click("), "the arm opens the list: {}", &rest[..end.min(200)]);
}

// ---------------------------------------------------------------------------
// AC-130-2・契約1 の 3 — どの窓に開くか
// ---------------------------------------------------------------------------

#[test]
fn ac130_2_the_focused_document_window_gets_the_tab() {
    let windows = [("main", false), ("vellis-1", true), (AGENTS_WINDOW_LABEL, false)];
    assert_eq!(keyboard_shortcuts_target(&windows, &order(&["main", "vellis-1"])).as_deref(), Some("vellis-1"), "the front window, not the order");
    assert_eq!(keyboard_shortcuts_target(&windows, &[]).as_deref(), Some("vellis-1"));
}

/// Agents・Usage・印刷の窓が前面なら、最後に使った文書の窓。
#[test]
fn ac130_2_with_another_kind_of_window_in_front_the_last_used_document_window_gets_it() {
    for front in [AGENTS_WINDOW_LABEL, USAGE_WINDOW_LABEL, "print-1"] {
        let windows = [("main", false), (front, true), ("vellis-1", false), ("vellis-2", false)];
        assert_eq!(keyboard_shortcuts_target(&windows, &order(&["vellis-2", "main", "vellis-1"])).as_deref(), Some("vellis-2"), "{front} in front");
        assert_eq!(keyboard_shortcuts_target(&windows, &order(&["vellis-9", "vellis-1"])).as_deref(), Some("vellis-1"), "{front}: a window that is gone is passed over");
        assert_eq!(keyboard_shortcuts_target(&windows, &[]).as_deref(), Some("main"), "{front}: no order known, the first document window");
        assert_eq!(keyboard_shortcuts_target(&windows, &order(&[front, "vellis-1"])).as_deref(), Some("vellis-1"), "{front} itself is never the answer");
    }
}

#[test]
fn ac130_2_nothing_in_front_goes_to_the_last_used_and_no_document_window_does_nothing() {
    let windows = [("main", false), ("vellis-1", false)];
    assert_eq!(keyboard_shortcuts_target(&windows, &order(&["vellis-1", "main"])).as_deref(), Some("vellis-1"));
    assert_eq!(keyboard_shortcuts_target(&[], &order(&["main"])), None);
    let others = [(AGENTS_WINDOW_LABEL, true), (USAGE_WINDOW_LABEL, false), ("print-1", false)];
    assert_eq!(keyboard_shortcuts_target(&others, &order(&["main"])), None);
}

/// 押したとき: すべての窓と最後に使った順から選び、その窓を前に出し、その窓だけに知らせる。
#[test]
fn ac130_2_the_click_brings_the_window_to_the_front_and_tells_it_alone() {
    let menu = must_exist("src/menu.rs");
    let own = fn_body(&menu, "handle_keyboard_shortcuts_click");
    assert!(calls(&own, "keyboard_shortcuts_target"), "the window is chosen by keyboard_shortcuts_target: {own}");
    let body = body_with_callees(&menu, "handle_keyboard_shortcuts_click", 2);
    assert!(calls(&body, "focus_order"), "the order of use comes from the window manager");
    assert!(calls(&body, "bring_to_front") || calls(&body, "set_focus"), "the window comes to the front");
    assert!(body.contains("MENU_KEYBOARD_SHORTCUTS_EVENT") && calls(&body, "emit_to"), "the event goes to that window alone");
    assert!(!body.contains(".emit("), "not to every window");
}

// ---------------------------------------------------------------------------
// AC-130-3 — 一覧を渡す command
// ---------------------------------------------------------------------------

#[test]
fn ac130_3_the_answer_as_json() {
    let groups = vec![MenuShortcutGroup {
        title: "View".to_string(),
        items: vec![MenuShortcut { label: "Alerts ▸ Show All Alerts".to_string(), accelerator: "CmdOrCtrl+Alt+A".to_string() }],
    }];
    assert_eq!(
        serde_json::to_value(&groups).expect("serialize"),
        serde_json::json!([{ "title": "View", "items": [{ "label": "Alerts ▸ Show All Alerts", "accelerator": "CmdOrCtrl+Alt+A" }] }])
    );
}

/// command は今のメニューから集めるだけ(手で書いた表・覚えておいた答えを返さない)。
#[test]
fn ac130_3_the_command_reads_the_menu_of_now() {
    let code = must_exist(COMMAND_FILE);
    assert_eq!(code.matches("#[tauri::command]").count(), 1, "{COMMAND_FILE} holds one command");
    assert_eq!(page_params(&fn_params(&code, COMMAND)), Vec::<(String, String)>::new(), "nothing comes from the page");
    let body = body_with_callees(&code, COMMAND, 1);
    assert!(calls(&body, "menu_shortcuts"), "it answers with menu::menu_shortcuts: {body}");
    assert!(squash(&body).contains(".menu()"), "of the app's menu: {body}");
    assert!(code_of("src/commands/mod.rs").contains("pub mod shortcuts;"), "commands/mod.rs declares it");
}

#[test]
fn ac130_3_the_command_is_registered_once_in_both_lists() {
    let lists = generate_handler_lists(&code_of("src/lib.rs"));
    assert_eq!(lists.len(), 2, "lib.rs builds the invoke handler twice (webdriver / not)");
    for (which, list) in [("webdriver", &lists[0]), ("default", &lists[1])] {
        assert_eq!(list.iter().filter(|n| *n == COMMAND).count(), 1, "{which}: {COMMAND} registered once");
        let at = list.iter().position(|n| n == COMMAND).unwrap();
        assert_eq!(list[at - 1], "get_theme", "{which}: {COMMAND} follows get_theme");
    }
    assert_eq!((lists[0].len(), lists[1].len()), (115, 114), "one command is added (要件130)");
}

/// 文書の窓は呼べる。Agents・Usage の窓の許す一覧には足さない。
#[test]
fn ac130_3_only_document_windows_may_call_it() {
    assert!(app_command_allowed("main", COMMAND) && app_command_allowed("vellis-1", COMMAND));
    assert!(!app_command_allowed(AGENTS_WINDOW_LABEL, COMMAND) && !AGENTS_WINDOW_COMMANDS.contains(&COMMAND));
    assert!(!app_command_allowed(USAGE_WINDOW_LABEL, COMMAND) && !USAGE_WINDOW_COMMANDS.contains(&COMMAND));
}

// ---------------------------------------------------------------------------
// AC-130-7 — 安全と不変(契約4)
// ---------------------------------------------------------------------------

/// 要件94 AC-94-12 の禁止の文字列が、足したコードに無い。ファイル・プロセス・ネットワークに触れない(契約4 の 1)。
#[test]
fn ac130_7_the_new_code_keeps_the_rules_of_ac94_12() {
    const FORBIDDEN: &[&str] = &[
        ".claude", ".codex", ".credentials", "oauth", "api.anthropic.com", "SecItemCopyMatching", "find-generic-password", "Security.framework",
        "keychain", "Keychain",
    ];
    const TOUCHES: &[&str] = &[
        "Command::new(", "std::process", "reqwest", "TcpStream", "http://", "https://", "std::fs", "fs::", "tokio::fs", "File::", "read_to_string(",
        "write_text(", "env::var",
    ];
    let menu = must_exist("src/menu.rs");
    let mut added = vec![(COMMAND_FILE.to_string(), must_exist(COMMAND_FILE))];
    for name in ["menu_shortcuts", "keyboard_shortcuts_target", "handle_keyboard_shortcuts_click", "attach_help_menu_to_nsapp"] {
        added.push((format!("menu.rs {name}"), body_with_callees(&menu, name, 1)));
    }
    for (what, code) in &added {
        for needle in FORBIDDEN {
            assert!(!code.contains(needle), "{what}: must not contain {needle:?} (要件94 契約12)");
        }
        for needle in TOUCHES {
            assert!(!code.contains(needle), "{what}: no file, no process, no network: {needle:?}");
        }
    }
}

/// 依存の集合が変わらない(要件130 の周回の開始時点=2026-12-22 の集合。acceptance_req129.rs と同じ)。
#[test]
fn ac130_7_the_dependency_sets_do_not_change() {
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
