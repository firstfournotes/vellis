//! 要件92 追補a(docs/requirements/req-92.md「追補a タイトルバーの帯とサイドバーの切り替え」)— Rust の層: 契約1(窓の Overlay)・
//! 契約11 の一部(印刷窓は今のまま=要件38)。
//!
//! 窓のタイトルバーを Overlay にする(`titleBarStyle: "Overlay"`・`hiddenTitle: true`)。信号機ボタンは macOS のまま左上に残り、
//! その右から窓の右端までをアプリ(フロントの TitleBar.svelte)が描く帯にする。設定の窓(tauri.conf.json)だけでなく、Rust が作る
//! 文書の窓(File ▸ New Window / Duplicate Window = `commands/window.rs` の `create_window`・CLI / IPC で開く窓 = `ipc/handler.rs` の
//! `handle_open_path`)も同じ。印刷窓(`print.rs`)は標準のまま。
//!
//! muda / AppKit を要らないので、acceptance_req92b.rs と同じくソースを走査する(コメントを落とし、関数の本体を括弧の対応で切り出す)。
//!
//! ## 固定する契約(implementer はこれに従う=test-writer 決定 2026-12-01)
//!
//! ```text
//! // --- src-tauri/tauri.conf.json: app.windows[0](欄の並びもこのとおり。acceptance_req74.rs の ac74_23 が version 抜きの正規形の SHA を固定する)
//! { "title": "vellis", "width": 1280, "height": 800, "titleBarStyle": "Overlay", "hiddenTitle": true }
//! // --- src-tauri/src/commands/window.rs create_window・src-tauri/src/ipc/handler.rs handle_open_path: builder 連鎖に
//! //   .title_bar_style(tauri::TitleBarStyle::Overlay)   と   .hidden_title(true)
//! //   (`title_bar_style` / `hidden_title` は macOS 限定の API なので #[cfg(target_os = "macos")] で囲んでよい。本体の中にあればよい)
//! // --- src-tauri/src/print.rs(印刷窓=要件38)とその他の窓を作る箇所: .title_bar_style( / .hidden_title( は無い(今のまま)
//! // --- src-tauri/capabilities/default.json(契約11 の例外=2026-12-01 由谷決定): permissions の末尾 "core:window:allow-destroy" の後ろに
//! //   "core:window:allow-start-dragging" の 1 行だけを足す(帯の data-tauri-drag-region は start_dragging を呼ぶ。実機で無いと拒否された)。
//! //   他の window の許可(set-position・set-size・start-resize-dragging など)は足さない
//! // --- 不変: CSP・Entitlements・Cargo.toml の依存・メニュー(既存のテストが固定する)
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-01)
//! - `trafficLightPosition` は使わない(wry#1747=レイアウトで位置が戻ることがある=要件56 のスパイクの記録)。信号機ボタンは既定の位置に
//!   残し、帯の左の余白はフロントの純関数(`titleBarInset`)で詰める
//! - `TitleBarStyle::Transparent` ではなく `Overlay`(契約1 の明記どおり。Transparent は WebView が信号機ボタンの下に回らない)
//!
//! ## 実装前に赤になる理由
//! - tauri.conf.json の窓に titleBarStyle / hiddenTitle が無い・2 箇所の builder 連鎖に .title_bar_style( が無い

use std::path::{Path, PathBuf};

// ---------------------------------------------------------------------------
// helpers — acceptance_req92b.rs と同じ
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

/// `src-tauri/src/**/*.rs`(相対パス・ソート済み・コメントを落としたもの)。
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
                let rel = format!("src/{}", path.strip_prefix(base).expect("under src").to_string_lossy().replace('\\', "/"));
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
    code[open + 1..close].to_string()
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

/// 文書の窓を作る 2 箇所(要件56 AC-56-15 と同じ対象。print.rs は印刷用・self_check は自己点検用)。
const DOCUMENT_WINDOW_SITES: [(&str, &str); 2] =
    [("src/commands/window.rs", "create_window"), ("src/ipc/handler.rs", "handle_open_path")];

// ---------------------------------------------------------------------------
// 契約1 — tauri.conf.json の窓
// ---------------------------------------------------------------------------

/// 1. 設定の窓は 1 つで、title / width / height / titleBarStyle / hiddenTitle をこの並びで持つ(値も固定)。
#[test]
fn ac92a_1_tauri_conf_window_is_overlay_with_hidden_title() {
    let conf: serde_json::Value = serde_json::from_str(&read_source("tauri.conf.json")).expect("tauri.conf.json must be valid JSON");
    let windows = conf["app"]["windows"].as_array().expect("app.windows must be an array");
    assert_eq!(windows.len(), 1, "one configured window");
    let window = windows[0].as_object().expect("app.windows[0] is an object");
    let keys: Vec<&str> = window.keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        ["title", "width", "height", "titleBarStyle", "hiddenTitle"],
        "app.windows[0] holds exactly these five keys in this order (契約1; the order fixes ac74_23's canonical SHA)"
    );
    assert_eq!(window["title"], "vellis");
    assert_eq!(window["width"], 1280);
    assert_eq!(window["height"], 800);
    assert_eq!(window["titleBarStyle"], "Overlay", "契約1: titleBarStyle is Overlay");
    assert_eq!(window["hiddenTitle"], true, "契約1: hiddenTitle is true (the band draws the title)");
    assert!(window.get("trafficLightPosition").is_none(), "trafficLightPosition is not used (wry#1747)");
    assert!(window.get("decorations").is_none(), "decorations stay default (the traffic lights remain)");
}

// ---------------------------------------------------------------------------
// 契約1 — Rust が作る文書の窓も Overlay(New Window / Duplicate Window / CLI・IPC)
// ---------------------------------------------------------------------------

/// 2. `create_window` と `handle_open_path` の本体の builder 連鎖に `.title_bar_style(…TitleBarStyle::Overlay)` と `.hidden_title(true)`。
#[test]
fn ac92a_2_document_window_builders_use_overlay_and_hidden_title() {
    for (rel, name) in DOCUMENT_WINDOW_SITES {
        let code = code_of(rel);
        let body = squash(&fn_body(&code, name));
        assert!(body.contains("WebviewWindowBuilder::new("), "{rel}::{name} still builds the window");
        assert!(
            body.contains(".title_bar_style(") && body.contains("TitleBarStyle::Overlay"),
            "{rel}::{name}: builder chain must call .title_bar_style(tauri::TitleBarStyle::Overlay) (契約1)"
        );
        assert!(body.contains(".hidden_title(true)"), "{rel}::{name}: builder chain must call .hidden_title(true) (契約1)");
        assert!(!body.contains("TitleBarStyle::Transparent"), "{rel}::{name}: Overlay, not Transparent (契約1)");
        assert!(!body.contains(".traffic_light_position("), "{rel}::{name}: traffic lights stay at the default position");
        // 要件12 追補b・要件74 第3段の並びは今のまま
        assert!(body.contains(".inner_size(1280.0,800.0)"), "{rel}::{name}: size unchanged");
        assert!(body.contains(".disable_drag_drop_handler()"), "{rel}::{name}: drag-drop handler setting unchanged (要件74)");
    }
}

/// 3. 文書の窓の 2 箇所以外に `WebviewWindowBuilder::new(` を持つ箇所(印刷窓=要件38 ほか)は標準のタイトルバーのまま。
#[test]
fn ac92a_3_other_window_builders_keep_the_standard_title_bar() {
    let mut print_seen = false;
    for (rel, code) in all_rust_sources() {
        if !code.contains("WebviewWindowBuilder::new(") {
            continue;
        }
        if DOCUMENT_WINDOW_SITES.iter().any(|(site, _)| *site == rel) {
            continue;
        }
        if rel == "src/print.rs" {
            print_seen = true;
        }
        assert!(!code.contains(".title_bar_style("), "{rel}: not a document window — no .title_bar_style( (印刷窓は今のまま=要件38)");
        assert!(!code.contains(".hidden_title("), "{rel}: not a document window — no .hidden_title(");
    }
    assert!(print_seen, "the scan still sees the print window builder (src/print.rs)");
}

// ---------------------------------------------------------------------------
// 契約11 の例外 — capability は以前の集合 + core:window:allow-start-dragging ちょうど 1 つ
// ---------------------------------------------------------------------------

/// 5. `capabilities/default.json` の permissions は以前の 7 つ(識別子の並びのまま)+ 末尾に `core:window:allow-start-dragging`。
///    他の `core:window:` の許可(set-position・set-size・start-resize-dragging …)は足していない。`windows` の対象も今のまま。
#[test]
fn ac92a_5_capability_adds_only_start_dragging() {
    let cap: serde_json::Value =
        serde_json::from_str(&read_source("capabilities/default.json")).expect("capabilities/default.json must be valid JSON");
    let permissions = cap["permissions"].as_array().expect("permissions must be an array");
    let identifiers: Vec<&str> = permissions
        .iter()
        .map(|p| match p {
            serde_json::Value::String(s) => s.as_str(),
            serde_json::Value::Object(o) => o.get("identifier").and_then(serde_json::Value::as_str).unwrap_or(""),
            _ => "",
        })
        .collect();
    assert_eq!(
        identifiers,
        [
            "core:default",
            "opener:allow-open-url",
            "opener:allow-reveal-item-in-dir",
            "opener:allow-open-path",
            "dialog:default",
            "window-state:default",
            "core:window:allow-destroy",
            "core:window:allow-start-dragging",
        ],
        "permissions = the pre-追補a seven + core:window:allow-start-dragging appended last (契約11 の例外・2026-12-01 由谷決定)"
    );
    // 足した 1 行は素の文字列(scope の無い許可)
    assert_eq!(permissions.last(), Some(&serde_json::Value::String("core:window:allow-start-dragging".to_string())));
    // 他の core:window の許可は増えていない
    let window_perms: Vec<&str> = identifiers.iter().copied().filter(|id| id.starts_with("core:window:")).collect();
    assert_eq!(window_perms, ["core:window:allow-destroy", "core:window:allow-start-dragging"]);
    for forbidden in ["allow-set-position", "allow-set-size", "allow-start-resize-dragging", "allow-set-fullscreen", "allow-toggle-maximize"] {
        assert!(!identifiers.iter().any(|id| id.ends_with(forbidden)), "no extra window permission: {forbidden}");
    }
    assert_eq!(cap["windows"], serde_json::json!(["main", "vellis-*"]), "the capability still covers the same windows");
}

/// 4. 2 箇所以外のどこにも `TitleBarStyle::Overlay` を書かない(Overlay の指定は文書の窓の生成だけ=見通しのため)。
#[test]
fn ac92a_4_overlay_is_named_only_at_the_two_document_window_sites() {
    for (rel, code) in all_rust_sources() {
        if DOCUMENT_WINDOW_SITES.iter().any(|(site, _)| *site == rel) {
            continue;
        }
        assert!(!code.contains("TitleBarStyle::"), "{rel}: TitleBarStyle is only used where document windows are built");
    }
}
