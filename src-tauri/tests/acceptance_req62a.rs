//! 要件#62 追補a/b/c の受け入れテスト(docs/requirements/req-62.md)— Rust 層
//!
//! **要件92 第2段で改めた(2026-11-30 由谷承認・docs/requirements/req-92.md「要件側更新の承認」)**: 要件92 契約17 で macOS 標準の
//! ウィンドウタブをやめた。追補a(タブを隠して作る・`WindowKind` / `window_placement` / `TabWindowLabels`)、追補b(View ▸ Show Tab Bar /
//! Show All Tabs・Window ▸ Merge All Windows・objc2 のタブの action)、追補c(生成時の鍵 `tab_group_key`)の判定は撤去し、入れ替わりの
//! 判定(tabbingMode の禁止・鍵が無いこと・OS のタブの項目が無いこと・Move Tab to New Window が前面の窓へのイベントになったこと)は
//! `acceptance_req92b.rs` が持つ。ここに残るのは、要件92 でも変わらない 2 点:
//!
//! - AC-62-17(4): `lib.rs` の window-state プラグイン登録が `.with_filter(` を持つ(タブの除外から「最初の窓だけ」=要件12 追補b へ
//!   意味は移ったが、口は同じ)
//! - AC-62-20: `objc2-app-kit` の features を増やさない(タブの禁止 `setTabbingMode` も `NSWindow` の feature で足りる)。
//!   要件92 第2段で改めた: タブ群(`NSWindowTab` / `NSWindowTabGroup`)を使わなくなるので、2026-09-24 の集合の**部分集合**ならよい
//!   (減らすのは可・増やすのは不可=要件92 契約22「依存の追加はしない」)

use std::collections::BTreeSet;
use std::path::PathBuf;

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

fn lib_rs_code() -> String {
    strip_line_comments(include_str!("../src/lib.rs"))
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

/// `start` から始まるメソッド連鎖全体(`.ident(` が続く限り取り込む)。
fn method_chain(code: &str, start: usize) -> &str {
    let mut end = start + balanced_call(code, start).len();
    loop {
        let rest = &code[end..];
        let trimmed = rest.trim_start();
        let Some(after_dot) = trimmed.strip_prefix('.') else {
            break;
        };
        let ident_len = after_dot
            .char_indices()
            .find(|(_, c)| !(c.is_alphanumeric() || *c == '_'))
            .map(|(i, _)| i)
            .unwrap_or(after_dot.len());
        if ident_len == 0 || !after_dot[ident_len..].starts_with('(') {
            break;
        }
        let ws = rest.len() - trimmed.len();
        let call_start = end + ws + 1;
        let open = call_start + ident_len;
        end = matching_close(code, open) + 1;
    }
    &code[start..end]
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

// ---------------------------------------------------------------------------
// AC-62-17(4)— window-state プラグインの filter(ソース走査)
// ---------------------------------------------------------------------------

/// 1. `lib.rs` の window-state プラグイン登録が `.with_filter(` を呼び `.build(` で終わる。
#[test]
fn window_state_plugin_is_registered_with_a_filter() {
    let code = lib_rs_code();
    let start = code
        .find("tauri_plugin_window_state::Builder")
        .expect("lib.rs must register tauri_plugin_window_state::Builder");
    let chain = method_chain(&code, start);
    assert!(
        chain.contains(".with_filter("),
        "the window-state plugin registration must call .with_filter(...):\n{chain}"
    );
    assert!(
        chain.contains(".build("),
        "the window-state plugin registration must end with .build():\n{chain}"
    );
}

// ---------------------------------------------------------------------------
// AC-62-20 — objc2-app-kit の features(契約11・要件92 契約22)
// ---------------------------------------------------------------------------

/// Cargo.toml の `objc2-app-kit` の `features = [...]` の中身(コメント行を除く)。
fn objc2_app_kit_features() -> BTreeSet<String> {
    let src = read_source("Cargo.toml");
    let code = src
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n");
    let dep = code.find("objc2-app-kit").expect("Cargo.toml must declare objc2-app-kit");
    let features = code[dep..].find("features").expect("objc2-app-kit must list features") + dep;
    let open = code[features..].find('[').expect("features must be an array") + features;
    let close = code[open..].find(']').expect("features array must close") + open;
    string_literals(&code[open..=close]).into_iter().collect()
}

/// 2. `objc2-app-kit` の features は 2026-09-24 の集合の部分集合(増やさない)。`NSWindow` は要る(`setTabbingMode` の置き場)。
#[test]
fn objc2_app_kit_features_do_not_grow() {
    let allowed: BTreeSet<String> = ["std", "NSGraphics", "NSResponder", "NSWindow", "NSWindowTab", "NSWindowTabGroup"]
        .into_iter()
        .map(String::from)
        .collect();
    let actual = objc2_app_kit_features();
    let added: Vec<_> = actual.difference(&allowed).collect();
    assert!(added.is_empty(), "objc2-app-kit features must not grow beyond the 2026-09-24 set (added: {added:?})");
    assert!(actual.contains("NSWindow"), "NSWindow stays (setTabbingMode lives there)");
}
