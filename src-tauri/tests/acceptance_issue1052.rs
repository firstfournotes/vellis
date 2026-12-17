//! Issue #1052(要件104 の試用: 使用量の棒の黄を明るい黄にする)の受け入れテスト(Rust の側)— 新しいトークン `color-usage-warning`。
//! 正本= Issue #1052 の本文「直し方」・docs/theme-architecture.md §3(名前の契約・Default はすべての名前を持つ)。
//!
//! 判定するもの:
//! - Rust のトークンの一覧 `TOKENS` に `color-usage-warning` が色(`TokenType::Color`)として 1 行ある(利用者のテーマの値を色として検査する)
//! - Default を解決すると、ライトとダークの両方に `color-usage-warning` があり、値は `themes/default.json` の light / dark と同じ
//! - 利用者のテーマが `light` に書いた `color-usage-warning` は、ほかの色と同じく効く(テーマの鍵として扱われる)
//!
//! 名前の集合と件数(97 → 98)は acceptance_req56_theme.rs が見る。明るい黄であること・生成物の theme.css は
//! src/styles/design-tokens-usage-warning.acceptance.test.ts が見る。
//!
//! 赤の源(実装の前): `TOKENS` と themes/default.json に `color-usage-warning` が無い。

use std::path::PathBuf;

use vellis_lib::theme::{resolve_theme, TokenType, TOKENS};

const KEY: &str = "color-usage-warning";

fn default_json_from_disk() -> serde_json::Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().expect("src-tauri has a parent").join("themes").join("default.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    serde_json::from_str(&text).expect("themes/default.json must be JSON")
}

fn none_reader(_: &str) -> Option<String> {
    None
}

/// 1. `TOKENS` に色として 1 行だけある。
#[test]
fn issue1052_tokens_has_the_usage_warning_as_a_colour() {
    let rows: Vec<_> = TOKENS.iter().filter(|(name, _)| *name == KEY).collect();
    assert_eq!(rows.len(), 1, "{KEY} is in TOKENS once");
    assert_eq!(rows[0].1, TokenType::Color, "{KEY} is a colour token");
}

/// 2. Default を解決すると、ライトとダークの両方にあり、値は themes/default.json の light / dark。
#[test]
fn issue1052_the_default_theme_resolves_it_in_both_modes() {
    let d = resolve_theme(None, none_reader);
    assert!(d.warnings.is_empty(), "Default must produce no warnings: {:?}", d.warnings);
    let json = default_json_from_disk();
    for (mode, resolved) in [("light", &d.light), ("dark", &d.dark)] {
        let want = json[mode][KEY].as_str().unwrap_or_else(|| panic!("themes/default.json has {mode}.{KEY}"));
        assert_eq!(resolved.get(KEY).map(String::as_str), Some(want), "{mode}: {KEY}");
    }
}

/// 3. 利用者のテーマが light に書いた値が効き、ダークは Default のまま。
#[test]
fn issue1052_a_user_theme_can_set_it() {
    let body = format!(r##"{{"version": 1, "light": {{"{KEY}": "#ffcc00"}}}}"##);
    let t = resolve_theme(Some(r#"{"appearance.theme": "forest"}"#), move |name| (name == "forest").then(|| body.clone()));
    assert!(t.warnings.is_empty(), "{:?}", t.warnings);
    assert_eq!(t.light.get(KEY).map(String::as_str), Some("#ffcc00"));
    let d = resolve_theme(None, none_reader);
    assert_eq!(t.dark.get(KEY), d.dark.get(KEY), "dark stays Default");
    assert!(d.dark.contains_key(KEY), "Default has a dark value");
}
