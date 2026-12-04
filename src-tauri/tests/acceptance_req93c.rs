//! 要件93(リモートリポジトリの Web ページを Main Area のタブで表示する)段階1 の受け入れテスト — 照合の指摘で足した分
//! (docs/requirements/req-93.md・2026-12-04。reviewer の「受け入れ照合(段階1・2026-12-04)」への対応)。
//!
//! 見る AC: **AC-93-16**(custom protocol の門=契約11 の 4)・**AC-93-17** の Rust 側(URL とタイトルの追従=契約5 の 3・契約9 の 1・4。
//! 受け取る側の振る舞いは src/components/WebTabView.wiring.test.ts)・**契約9 の 3**(Move Tab to New Window: 新しい窓へ URL を渡す口)。
//! 流儀は acceptance_req93b.rs(コメントを落とし、括弧の対応で切り出す)。
//!
//! ## 実装が満たす口(test-writer 決定 2026-12-04)
//!
//! ```text
//! src-tauri/src/web_tab/mod.rs
//!   /// 契約11 の 4(AC-93-16): custom protocol の門。呼んだ Web ビューのラベルが `web-` で始まるなら Some(403・中身なし)。ほかは None(今どおり返す)。
//!   pub fn protocol_gate(webview_label: &str) -> Option<tauri::http::Response<Vec<u8>>>
//!     403 の応答: status 403・body 空・`Access-Control-Allow-Origin` を付けない(外の origin へ読ませない)
//!
//! src-tauri/src/lib.rs(全部の `register_uri_scheme_protocol(` / `register_asynchronous_uri_scheme_protocol(`)
//!   閉包の先頭で `if let Some(denied) = web_tab::protocol_gate(ctx.webview_label()) { return denied; / responder.respond(denied); return; }`
//!   = `protocol_gate(ctx.webview_label())` が、ハンドラ(`handle_asset_for_window(`・`handle_print_protocol(`)と `spawn(` より前にある
//!
//! AC-93-17(Rust 側。作りは 2 通りのどちらでもよい=作りの決め打ちにしない)
//!   (A) src/web_tab/native.rs が WKWebView の `URL`・`title`・`canGoBack`・`canGoForward` を KVO(`addObserver:forKeyPath:…` と
//!       `observeValueForKeyPath:…`)で見て、変わったら send_state する
//!   (B) src/web_tab/mod.rs に `pub const STATE_POLL_MS: u64 = <200〜2000>;` があり、`send_state(` を `STATE_POLL_MS` ごとに繰り返す
//!       ループ(loop / while)がある(表の間だけ回してよい)
//!   どちらでも: `on_page_load` と `on_document_title_changed` の send_state は残す(読み込みの完了は即時に反映)
//!
//! 契約9 の 3(Move Tab to New Window の Web のタブ)
//!   src-tauri/src/window/manager.rs
//!     pub struct WindowArgs { …, pub web_url: Option<String> }        // Default は None。新しい窓で最初に開く Web のタブの URL
//!     /// Move Tab to New Window(Web のタブ): root だけの窓に、`web_url` の Web のタブを 1 つ。path なし・展開なし。
//!     pub fn register_new_window_for_web(&mut self, root: Option<String>, web_url: String) -> String
//!   src-tauri/src/commands/window.rs
//!     #[tauri::command] pub async fn new_window(path, root, expanded_dirs, web_url: Option<String>, app) -> Result<String, String>
//!       (JS からは `webUrl`。Some なら register_new_window_for_web・None なら今どおり)
//!   src-tauri/src/commands/app.rs
//!     pub struct InitWindowResponse { …, pub web_url: Option<String> }   // init_window が initial_args.web_url をそのまま返す
//!   command の一覧は変えない(new_window の引数が増えるだけ。承認(案)2 の 64/63 のまま)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-04)
//! - 門の口は「ラベル → 403 の応答 or None」の純関数 1 つにし、登録の閉包がそれを**最初に**通ることを走査で見る(ハンドラの中に
//!   判定を分けて入れる案は、新しい protocol を足したとき漏れるので採らない)
//! - 403 に `Access-Control-Allow-Origin` を付けない(asset の応答は全部 `*` を付けるが、断る応答まで外の origin に読ませる理由が無い)
//! - AC-93-17 の Rust 側は KVO とポーリングのどちらでも通る走査にした(reviewer の案はポーリング。KVO は objc2 の observer の class が要る)
//! - 契約9 の 3 は新しい command を足さず `new_window` の引数 `web_url` と WindowArgs の欄で運ぶ(窓の作り方=位置・ラベル・履歴の記録を
//!   `create_window` 1 本に保つ)。既存の `register_new_window` / `register_new_window_with_dirs` の形は変えない(要件12・34 のテストに触れない)

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use tauri::test::MockRuntime;
use vellis_lib::web_tab::{is_web_tab_label, protocol_gate};
use vellis_lib::window::manager::{WindowArgs, WindowManager};

// ---------------------------------------------------------------------------
// helpers — acceptance_req93b.rs と同じ
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read_source(rel: &str) -> String {
    let path = manifest_dir().join(rel);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {}", path.display(), e))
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
    strip_line_comments(&read_source(rel))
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
                out.push((rel, std::fs::read_to_string(&path).expect("read source")));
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

fn fn_params(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name).unwrap_or_else(|| panic!("source must define `fn {name}(`"));
    let open = code[start..].find('(').expect("fn must take parameters") + start;
    let close = matching_close(code, open);
    code[open..=close].to_string()
}

fn fn_body(code: &str, name: &str) -> String {
    let start = fn_decl_start(code, name).unwrap_or_else(|| panic!("source must define `fn {name}(` (or `fn {name}<`)"));
    let params_open = code[start..].find('(').expect("fn must take parameters") + start;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn struct_body(code: &str, name: &str) -> String {
    let at = code.find(&format!("struct {name}")).unwrap_or_else(|| panic!("source must declare `struct {name}`"));
    let open = code[at..].find('{').expect("struct body") + at;
    let close = matching_close(code, open);
    code[open..=close].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

fn tokens(s: &str) -> Vec<&str> {
    s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|t| !t.is_empty()).collect()
}

fn has_word(code: &str, word: &str) -> bool {
    tokens(code).contains(&word)
}

// ---------------------------------------------------------------------------
// AC-93-16 custom protocol の門(契約11 の 4)
// ---------------------------------------------------------------------------

#[test]
fn ac93_16_the_gate_answers_403_without_a_body_to_web_tabs() {
    for label in ["web-1", "web-12", "web-999"] {
        assert!(is_web_tab_label(label));
        let denied = protocol_gate(label).unwrap_or_else(|| panic!("{label}: a Web tab must be refused"));
        assert_eq!(denied.status(), tauri::http::StatusCode::FORBIDDEN, "{label}");
        assert!(denied.body().is_empty(), "{label}: no content leaks in the refusal: {:?}", denied.body());
        assert!(
            denied.headers().get("Access-Control-Allow-Origin").is_none(),
            "{label}: the refusal is not readable by the outside origin either"
        );
        let content_type = denied.headers().get(tauri::http::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
        assert!(!content_type.contains("html"), "{label}: no document is served with the refusal: {content_type}");
    }
}

#[test]
fn ac93_16_the_gate_lets_the_app_windows_through_as_before() {
    for label in ["main", "vellis-1", "vellis-12", "print-1", "web", "webview-1", "xweb-1", ""] {
        assert!(protocol_gate(label).is_none(), "{label:?}: an app window / print window keeps its custom protocols");
    }
}

/// `register_uri_scheme_protocol(` と `register_asynchronous_uri_scheme_protocol(` の呼び出し(scheme・閉包の文)。
fn protocol_registrations(code: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for needle in [".register_asynchronous_uri_scheme_protocol(", ".register_uri_scheme_protocol("] {
        let mut search = 0;
        while let Some(rel) = code[search..].find(needle) {
            let at = search + rel;
            let call = balanced_call(code, at + 1);
            search = at + needle.len();
            let inner = &call[call.find('(').expect("(") + 1..call.len() - 1];
            let (scheme, closure) = inner.split_once(',').expect("scheme, closure");
            out.push((scheme.trim().to_string(), closure.to_string()));
        }
    }
    out
}

#[test]
fn ac93_16_every_registered_protocol_passes_the_gate_before_serving_anything() {
    let mut seen = BTreeSet::new();
    let mut total = 0;
    for (rel, src) in all_rust_sources() {
        let code = strip_line_comments(&src);
        for (scheme, closure) in protocol_registrations(&code) {
            total += 1;
            seen.insert(scheme.clone());
            let gate = closure
                .find("protocol_gate(")
                .unwrap_or_else(|| panic!("{rel}: the {scheme} protocol handler must call web_tab::protocol_gate(ctx.webview_label()) (契約11 の 4)"));
            let gate_call = balanced_call(&closure, gate);
            assert!(
                squash(gate_call).contains("ctx.webview_label()"),
                "{rel}: {scheme}: the gate decides by the asking webview's label: {gate_call}"
            );
            for serving in ["handle_", "spawn(", "state::<", ".state()"] {
                if let Some(p) = closure.find(serving) {
                    assert!(gate < p, "{rel}: {scheme}: the gate comes before `{serving}` (nothing is looked up or served first):\n{closure}");
                }
            }
            let after_gate = &closure[gate..];
            assert!(
                after_gate.contains("return") || after_gate.contains("respond("),
                "{rel}: {scheme}: a refused request is answered with the gate's 403 and the handler stops:\n{closure}"
            );
        }
    }
    assert!(total >= 2, "lib.rs registers at least vellis-asset and the print scheme (found {total})");
    assert!(seen.iter().any(|s| s.contains("vellis-asset")), "vellis-asset is registered: {seen:?}");
    assert!(seen.iter().any(|s| s.contains("PRINT_SCHEME")), "the print scheme is registered: {seen:?}");
}

#[test]
fn ac93_16_the_gate_is_defined_in_web_tab_and_decides_by_the_label_prefix() {
    let module = code_of("src/web_tab/mod.rs");
    assert!(module.contains("pub fn protocol_gate("), "web_tab/mod.rs defines pub fn protocol_gate(webview_label: &str) -> Option<tauri::http::Response<Vec<u8>>>");
    let body = fn_body(&module, "protocol_gate");
    assert!(body.contains("is_web_tab_label("), "the gate uses is_web_tab_label (one definition of what a Web tab is): {body}");
    assert!(has_word(&body, "FORBIDDEN") || body.contains("403"), "the gate answers 403: {body}");
}

// ---------------------------------------------------------------------------
// AC-93-17 URL とタイトルの追従(Rust 側=状態を送り続ける作りがある)
// ---------------------------------------------------------------------------

#[test]
fn ac93_17_the_state_is_followed_after_the_page_load_events_kvo_or_polling() {
    let module = code_of("src/web_tab/mod.rs");
    let native = code_of("src/web_tab/native.rs");

    let kvo = native.contains("addObserver")
        && native.contains("observeValueForKeyPath")
        && ["URL", "title", "canGoBack", "canGoForward"].iter().all(|k| native.contains(&format!("\"{k}\"")));

    let poll = {
        let marker = "pub const STATE_POLL_MS: u64 = ";
        match module.find(marker) {
            None => false,
            Some(at) => {
                let rest = &module[at + marker.len()..];
                let digits: String = rest.chars().take_while(|c| c.is_ascii_digit() || *c == '_').collect();
                let ms: u64 = digits.replace('_', "").parse().expect("STATE_POLL_MS is a number");
                assert!((200..=2000).contains(&ms), "STATE_POLL_MS must be 200..=2000 ms (snappy, but not busy): {ms}");
                // send_state を STATE_POLL_MS ごとに繰り返す関数が 1 つある。
                let mut found = false;
                let mut search = 0;
                while let Some(rel) = module[search..].find("fn ") {
                    let at = search + rel;
                    search = at + 3;
                    let name: String = module[at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
                    if name.is_empty() || fn_decl_start(&module, &name).is_none() {
                        continue;
                    }
                    let body = fn_body(&module, &name);
                    if body.contains("send_state(") && body.contains("STATE_POLL_MS") && (body.contains("loop") || body.contains("while ")) {
                        found = true;
                        break;
                    }
                }
                assert!(found, "a function must repeat send_state(…) every STATE_POLL_MS (loop / while)");
                true
            }
        }
    };

    assert!(
        kvo || poll,
        "AC-93-17: the WKWebView's URL / title / canGoBack / canGoForward must be followed after the load events too — \
         either KVO in native.rs (addObserver:forKeyPath: for \"URL\" \"title\" \"canGoBack\" \"canGoForward\" + observeValueForKeyPath) \
         or polling in mod.rs (pub const STATE_POLL_MS: u64 and a loop that calls send_state)"
    );
    // 読み込みの完了・タイトルの変化は今までどおり即時に。
    let create = fn_body(&module, "web_tab_create");
    assert!(create.contains(".on_page_load("), "on_page_load still sends the state");
    assert!(create.contains(".on_document_title_changed("), "on_document_title_changed still sends the state");
    assert!(module.contains("pub const STATE_EVENT: &str = \"web_tab_state\""), "the state event keeps its name (WebTabView listens to it)");
}

#[test]
fn ac93_17_the_native_state_carries_url_title_and_history_flags() {
    let module = code_of("src/web_tab/mod.rs");
    let fields = struct_body(&module, "NativeState");
    for field in ["url", "title", "loading", "can_go_back", "can_go_forward", "progress"] {
        assert!(has_word(&fields, field), "NativeState has `{field}`: {fields}");
    }
    let at = module.find("struct NativeState").expect("NativeState");
    let before = &module[..at];
    let derive = before.rfind("#[derive(").map(|p| &before[p..]).unwrap_or("");
    assert!(derive.contains("Serialize"), "NativeState is serialised to the page");
    assert!(before[before.rfind("#[derive(").unwrap_or(0)..].contains("rename_all = \"camelCase\""), "the page reads canGoBack / canGoForward");
}

// ---------------------------------------------------------------------------
// 契約9 の 3 Move Tab to New Window — 新しい窓へ URL を渡す口
// ---------------------------------------------------------------------------

#[test]
fn contract9_3_window_args_carry_the_web_url_and_default_to_none() {
    let args = WindowArgs::default();
    assert_eq!(args.web_url, None, "an ordinary window opens no Web tab");
    assert!(args.needs_root_selection(), "Default is still the argument-less launch");

    let with_web = WindowArgs { root: Some("file:///Users/x/repo".into()), web_url: Some("https://github.com/o/r".into()), ..WindowArgs::default() };
    assert!(!with_web.needs_root_selection(), "a root is given: no picker");
    assert_eq!(with_web.initial_path, None);
}

#[test]
fn contract9_3_register_new_window_for_web_registers_root_and_url_verbatim() {
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    let label = wm.register_new_window_for_web(Some("file:///Users/x/repo".into()), "https://github.com/o/r/issues?q=1#top".into());
    let state = wm.get(&label).expect("registered");
    assert_eq!(state.initial_args.root.as_deref(), Some("file:///Users/x/repo"), "the root travels verbatim");
    assert_eq!(state.initial_args.web_url.as_deref(), Some("https://github.com/o/r/issues?q=1#top"), "the URL travels verbatim (query and fragment too)");
    assert_eq!(state.initial_args.initial_path, None, "no document in the new window");
    assert!(state.initial_args.expanded_dirs.is_empty(), "no expansion is carried");
    assert!(!state.initial_args.show_marks && !state.initial_args.show_changed);
    assert!(!state.initial_args.needs_root_selection());

    // 今までの登録の口は Web の URL を持たない。
    let plain = wm.register_new_window(Some("file:///Users/x/repo/a.md".into()), Some("file:///Users/x/repo".into()));
    assert_eq!(wm.get(&plain).expect("registered").initial_args.web_url, None);
    let dup = wm.register_new_window_with_dirs(None, Some("file:///Users/x/repo".into()), vec!["file:///Users/x/repo/docs".into()]);
    assert_eq!(wm.get(&dup).expect("registered").initial_args.web_url, None);
    assert_ne!(label, plain);
    assert_ne!(plain, dup);
}

#[test]
fn contract9_3_new_window_takes_web_url_and_init_window_returns_it() {
    let window_rs = code_of("src/commands/window.rs");
    let params = fn_params(&window_rs, "new_window");
    assert!(squash(&params).contains("web_url:Option<String>"), "new_window(…, web_url: Option<String>, …): {params}");
    let create_params = fn_params(&window_rs, "create_window");
    assert!(squash(&create_params).contains("web_url:Option<String>"), "create_window carries it to the manager: {create_params}");
    let create = fn_body(&window_rs, "create_window");
    assert!(create.contains("register_new_window_for_web("), "a Web URL registers through register_new_window_for_web: {create}");
    assert!(create.contains("register_new_window_with_dirs("), "without one the window registers as before: {create}");

    let app_rs = code_of("src/commands/app.rs");
    let response = struct_body(&app_rs, "InitWindowResponse");
    assert!(squash(&response).contains("pubweb_url:Option<String>"), "InitWindowResponse.web_url: Option<String>: {response}");
    let init = fn_body(&app_rs, "init_window");
    assert!(init.contains("initial_args.web_url"), "init_window reads initial_args.web_url: {init}");
    assert!(has_word(&init, "web_url"), "init_window hands web_url to the page");

    let manager = code_of("src/window/manager.rs");
    assert!(manager.contains("pub fn register_new_window_for_web("), "manager.rs defines register_new_window_for_web(root, web_url)");
    assert!(squash(&struct_body(&manager, "WindowArgs")).contains("pubweb_url:Option<String>"), "WindowArgs.web_url: Option<String>");
}

#[test]
fn contract9_3_the_command_list_is_unchanged() {
    // new_window の引数が増えるだけ(承認(案)2 の 64/63 のまま=acceptance_req93b.rs が見る)。ここでは新しい command が増えていないことだけ。
    let lib = code_of("src/lib.rs");
    for forbidden in ["new_web_window", "new_window_with_web", "move_web_tab"] {
        assert!(!lib.contains(forbidden), "no new command for 契約9 の 3: {forbidden}");
    }
}
