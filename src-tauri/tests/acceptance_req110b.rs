//! 要件110 ステージ1 周回2(画面の側)の受け入れテストのうち Rust の側 — Agents の窓の右クリックのメニュー(契約1 (h))の
//! `Open and Detach Others` を、行の root の窓まで届ける道と、Agents の窓の確かめのシート(契約2)のための capability。
//! 画面の側(メニュー・シート・灰色・取り直し)は vitest(src/lib/agents/agent-end.req110.acceptance.test.ts ほか)。
//!
//! ## 実装への契約(test-writer 2026-12-14 周回2。implementer はこれに従う)
//!
//! ### 1. 行を渡す値(`src-tauri/src/agent_root.rs`)
//! ```ignore
//! #[derive(Clone, Debug, PartialEq, Eq, Serialize)]
//! pub struct AgentsOpenRow {
//!     pub key: String,
//!     #[serde(rename = "detachOthers", skip_serializing_if = "<false のとき>")]
//!     pub detach_others: bool,
//! }
//! ```
//! - `detach_others` が false のときの JSON は今までどおり `{ "key": … }` だけ(要件103 の受け手はそのまま読める)。
//!   true のときだけ `{ "key": …, "detachOthers": true }`
//!
//! ### 2. 新しい窓への引き渡し(`AgentRootPending`)
//! - 今の `set(label, key)`・`take(label) -> Option<String>`・`forget(label)` は形も働きも変えない(`set` は `detach_others: false` で残す)
//! - 足す: `pub fn set_row(&self, label: &str, row: AgentsOpenRow)`・`pub fn take_row(&self, label: &str) -> Option<AgentsOpenRow>`
//!   (1 回だけ・後から残したものが勝つ・`forget` で消える=`set`/`take` と同じ箱)
//!
//! ### 3. command(`src-tauri/src/commands/agent_root.rs`)
//! - `agents_open_root(key: String, detach_others: Option<bool>, window: Window, …)`。ページから受けるのは `key` と省略できる
//!   `detachOthers` の 2 つだけ(`detachOthers` が無い・false = 今までどおりの押下)
//! - `Focus` の腕: `emit_to(<窓>, AGENTS_OPEN_ROW_EVENT, AgentsOpenRow { key, detach_others })`。`Open` の腕: 作った窓のラベルで
//!   `pending.set_row(&label, AgentsOpenRow { key, detach_others })`。`Terminal`(Vellis の行)は今のまま(detach は使わない)
//! - `agent_root_pending` は `.take_row(&label)` で受け取り、`Result<Option<AgentsOpenRow>, String>` を答える
//!   (文書の窓の `openPendingAgentRow` が `{ key, detachOthers? }` を受けて `openRowFromAgentsWindow(key, detachOthers)` に渡す)
//!
//! ### 4. capability(`src-tauri/capabilities/agents.json`)
//! - `permissions` に `"dialog:allow-message"` を 1 つだけ足す(確かめのシート= `@tauri-apps/plugin-dialog` の `message`)。
//!   ほかの `dialog:` の権限(`dialog:default`・`dialog:allow-open`・`dialog:allow-save`・`dialog:allow-ask` など)と
//!   `opener:`・`fs:`・`shell:` は足さない。`windows` は `["agents"]` のまま
//!
//! ## 赤の源
//! `AgentsOpenRow` に `detach_others` が無い・`set_row`/`take_row` が無いのでコンパイルで赤。`agents_open_root` が `detach_others` を
//! 受けない・agents.json に `dialog:allow-message` が無いので走査も赤。
//!
//! ## 判断の記録(test-writer 2026-12-14 周回2)
//! 1. 「Open and Detach Others」を Agents の窓から届ける道は、新しい command を作らず `agents_open_root` に省略できる `detachOthers` を
//!    足した(オーケストレーターの決めた形)。押下の引数は今までどおり `{ key }` だけ(要件103 の AC-103-6 はそのまま)
//! 2. `AgentRootPending` の `set`/`take` を変えずに `set_row`/`take_row` を足した(要件103 の値のテストは `set`/`take` を
//!    文字列で呼んでいるため。同じ箱を共有する)
//! 3. 引き渡しの値の JSON は、detach しないときは今までと同じ `{ key }`(`skip_serializing_if`)。受け手の型が変わっても、
//!    今まで送っていた形はそのまま届く

use std::path::PathBuf;

use vellis_lib::agent_root::{AgentRootPending, AgentsOpenRow, AGENTS_OPEN_ROW_EVENT};

const COMMANDS_FILE: &str = "src/commands/agent_root.rs";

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

fn commands_code() -> String {
    let code = strip_line_comments(&read_source_or_empty(COMMANDS_FILE));
    assert!(!code.trim().is_empty(), "{COMMANDS_FILE} must exist");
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

/// `agents_open_root` の本体の `RootOpenPlan::<name>` の腕(次の `RootOpenPlan::` まで)。
fn plan_arm(body: &str, name: &str) -> String {
    let marker = format!("RootOpenPlan::{name}");
    assert_eq!(body.matches(&marker).count(), 1, "agents_open_root names `{marker}` once — the arm of its match: {body}");
    let rest = &body[body.find(&marker).unwrap() + marker.len()..];
    rest[..rest.find("RootOpenPlan::").unwrap_or(rest.len())].to_string()
}

fn open_row(key: &str, detach_others: bool) -> AgentsOpenRow {
    AgentsOpenRow { key: key.to_string(), detach_others }
}

// ---------------------------------------------------------------------------
// 契約1 (h): Open and Detach Others を行の root の窓まで届ける値
// ---------------------------------------------------------------------------

#[test]
fn req110_h_the_row_handed_to_a_window_carries_detach_others_only_when_it_is_asked_for() {
    assert_eq!(AGENTS_OPEN_ROW_EVENT, "agents_open_row", "the event is the one of 要件103");
    assert_eq!(
        serde_json::to_value(open_row("pid:4101", false)).unwrap(),
        serde_json::json!({ "key": "pid:4101" }),
        "a plain press (Open) sends what it sent before: the row's key only"
    );
    assert_eq!(
        serde_json::to_value(open_row("pid:4101", true)).unwrap(),
        serde_json::json!({ "key": "pid:4101", "detachOthers": true }),
        "Open and Detach Others adds detachOthers: true (camelCase, as the page reads it)"
    );
}

#[test]
fn req110_h_a_new_window_takes_the_row_with_its_detach_once() {
    let pending = AgentRootPending::default();
    assert_eq!(pending.take_row("vellis-3"), None, "nothing was left for this window");

    pending.set_row("vellis-3", open_row("pid:4101", true));
    assert_eq!(pending.take_row("vellis-3"), Some(open_row("pid:4101", true)), "the row and its detach are handed over");
    assert_eq!(pending.take_row("vellis-3"), None, "handed over once (a reload opens nothing again)");

    // `set` (要件103) is a row that detaches nobody; `take` still answers the key only (the same box).
    pending.set("vellis-4", "bg:d14cba8b");
    assert_eq!(pending.take_row("vellis-4"), Some(open_row("bg:d14cba8b", false)), "set(label, key) leaves a row with detach_others: false");
    pending.set_row("vellis-5", open_row("pid:7", true));
    assert_eq!(pending.take("vellis-5"), Some("pid:7".to_string()), "take(label) still answers the key of what set_row left");
    assert_eq!(pending.take_row("vellis-5"), None, "… and it was taken by that (one box, once)");

    pending.set_row("vellis-6", open_row("pid:1", true));
    pending.set_row("vellis-6", open_row("pid:2", false));
    assert_eq!(pending.take_row("vellis-6"), Some(open_row("pid:2", false)), "the later one replaces the earlier one");

    pending.set_row("vellis-7", open_row("pid:3", true));
    pending.forget("vellis-7");
    assert_eq!(pending.take_row("vellis-7"), None, "a window closed before it asked leaves nothing behind");

    pending.set_row("vellis-8", open_row("pid:8", true));
    pending.set_row("vellis-9", open_row("pid:9", false));
    assert_eq!(pending.take_row("vellis-9"), Some(open_row("pid:9", false)), "each window gets its own");
    assert_eq!(pending.take_row("vellis-8"), Some(open_row("pid:8", true)));
}

#[test]
fn req110_h_agents_open_root_takes_an_optional_detach_others_and_hands_it_to_the_window() {
    let code = commands_code();
    let at = code.find("fn agents_open_root(").expect("agents_open_root stays in commands/agent_root.rs");
    assert!(code[..at].rfind("#[tauri::command]").is_some(), "agents_open_root is a command");
    let page = page_params(&fn_params(&code, "agents_open_root"));
    assert_eq!(
        page,
        vec![("key".to_string(), "String".to_string()), ("detach_others".to_string(), "Option<bool>".to_string())],
        "the page sends the row's key and, optionally, detachOthers — nothing else (no session, pane, host or root)"
    );

    let body = fn_body(&code, "agents_open_root");
    let focus = squash(&plan_arm(&body, "Focus"));
    assert!(focus.contains("AGENTS_OPEN_ROW_EVENT"), "the open window is told by the event of 要件103: {focus}");
    assert!(focus.contains("AgentsOpenRow"), "… whose payload is an AgentsOpenRow: {focus}");
    assert!(focus.contains("detach_others"), "… carrying the detach the page asked for: {focus}");

    let open = squash(&plan_arm(&body, "Open"));
    let made = open.find("create_window(").expect("the Open arm makes the window");
    let left = open.find(".set_row(").expect("the Open arm leaves the row (with its detach) for the new window: pending.set_row(&label, AgentsOpenRow { … })");
    assert!(made < left, "the row is left under the label create_window answered: {open}");
    assert!(open.contains("detach_others"), "the row left for the new window carries the detach: {open}");
    assert!(!open.contains("emit_to("), "the new window's page is not listening yet: {open}");

    let terminal = squash(&plan_arm(&body, "Terminal"));
    for needle in ["emit_to(", ".set(", ".set_row(", "create_window("] {
        assert!(!terminal.contains(needle), "a Vellis row still goes to its own tab only (no `{needle}`): {terminal}");
    }
}

#[test]
fn req110_h_a_new_window_takes_its_row_with_the_detach() {
    let code = commands_code();
    let body = squash(&fn_body(&code, "agent_root_pending"));
    assert!(body.starts_with("letlabel=caller(&window)?;"), "the label is the calling window's own (unchanged): {body}");
    assert!(body.contains(".take_row(&label)"), "it takes the row left for that label, once, with its detach: {body}");
    assert_eq!(fn_return(&code, "agent_root_pending"), "Result<Option<AgentsOpenRow>,String>", "it answers {{ key, detachOthers? }} or null");
}

// ---------------------------------------------------------------------------
// 契約2: Agents の窓の確かめのシート(`message`)のための capability
// ---------------------------------------------------------------------------

#[test]
fn req110_2_the_agents_window_may_show_the_message_sheet_and_nothing_else_of_the_dialog_plugin() {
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
    assert!(permissions.iter().any(|p| p == "core:default"), "events still need core:default: {permissions:?}");
    let dialog: Vec<&String> = permissions.iter().filter(|p| p.starts_with("dialog:")).collect();
    assert_eq!(dialog, vec!["dialog:allow-message"], "the message sheet of End Session… only (no open / save / ask / default): {permissions:?}");
    for forbidden_prefix in ["opener:", "fs:", "shell:"] {
        assert!(!permissions.iter().any(|p| p.starts_with(forbidden_prefix)), "no {forbidden_prefix} for the Agents window: {permissions:?}");
    }
}
