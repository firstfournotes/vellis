//! 要件119(タブとペインの境目を見やすくする)の受け入れテスト(Rust の側)— 新しいトークン `color-tab-strip`
//! (docs/requirements/req-119.md 契約1・8・AC-119-1)。正本= req-119.md・docs/theme-architecture.md §3(名前の契約・
//! Default はすべての名前を持つ)。
//!
//! 判定するもの:
//! - Rust のトークンの一覧 `TOKENS` に `color-tab-strip` が色(`TokenType::Color`)として 1 行ある(利用者のテーマの値を色として検査する)
//! - Default を解決すると、ライトとダークの両方に `color-tab-strip` があり、値は `themes/default.json` の light / dark と同じで、
//!   契約1 の値(ライト #e6e8ec)と Issue #1091 の値(ダーク #26282e)。2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に
//!   合わせる。根拠= Issue #1091): 前はダーク #16171b(本文 #1b1c20 より暗い)。今はダーク #26282e(本文より明るい)
//! - 利用者のテーマが `light` に書いた `color-tab-strip` は、ほかの色と同じく効く(テーマの鍵として扱われる)。色でない値は Default に戻る
//!
//! 名前の集合と件数(98 → 99。Issue #1091 で 102)は acceptance_req56_theme.rs が見る。Issue #1091 で足した 3 つのトークンは
//! acceptance_issue1091.rs が見る。生成物の theme.css(明るい・暗い・OS に合わせる・印刷)は
//! src/styles/design-tokens-tab-strip.acceptance.test.ts が見る。
//!
//! 赤の源(実装の前): `TOKENS` と themes/default.json に `color-tab-strip` が無い。

use std::path::PathBuf;

use vellis_lib::theme::{resolve_theme, TokenType, TOKENS};

const KEY: &str = "color-tab-strip";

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
fn req119_tokens_has_the_tab_strip_as_a_colour() {
    let rows: Vec<_> = TOKENS.iter().filter(|(name, _)| *name == KEY).collect();
    assert_eq!(rows.len(), 1, "{KEY} is in TOKENS once");
    assert_eq!(rows[0].1, TokenType::Color, "{KEY} is a colour token");
}

/// 2. Default を解決すると、ライトとダークの両方にあり、値は themes/default.json の light / dark(=契約1・Issue #1091 の値)。
/// 2026-12-20 Issue #1091(由谷が案A を選んだ)で改めた(仕様の変更に合わせる。根拠= Issue #1091): 前はダーク #16171b。今はダーク #26282e
/// (暗いテーマと OS に合わせるテーマの暗い側。ライト #e6e8ec は今のまま)。
#[test]
fn req119_the_default_theme_resolves_it_in_both_modes() {
    let d = resolve_theme(None, none_reader);
    assert!(d.warnings.is_empty(), "Default must produce no warnings: {:?}", d.warnings);
    let json = default_json_from_disk();
    for (mode, resolved, contract) in [("light", &d.light, "#e6e8ec"), ("dark", &d.dark, "#26282e")] {
        let want = json[mode][KEY].as_str().unwrap_or_else(|| panic!("themes/default.json has {mode}.{KEY}"));
        assert_eq!(want.to_ascii_lowercase(), contract, "{mode}: the value of 契約1 (light) / Issue #1091 (dark)");
        assert_eq!(resolved.get(KEY).map(String::as_str), Some(want), "{mode}: {KEY}");
    }
    assert!(json["common"].get(KEY).is_none(), "{KEY} is not in common (like every other colour token)");
}

/// 3. 利用者のテーマが light に書いた値が効き、ダークは Default のまま。色でない値は Default に戻る(警告 1 件)。
#[test]
fn req119_a_user_theme_can_set_it() {
    let body = format!(r##"{{"version": 1, "light": {{"{KEY}": "#dddddd"}}}}"##);
    let t = resolve_theme(Some(r#"{"appearance.theme": "forest"}"#), move |name| (name == "forest").then(|| body.clone()));
    assert!(t.warnings.is_empty(), "{:?}", t.warnings);
    assert_eq!(t.light.get(KEY).map(String::as_str), Some("#dddddd"));
    let d = resolve_theme(None, none_reader);
    assert_eq!(t.dark.get(KEY), d.dark.get(KEY), "dark stays Default");
    assert!(d.dark.contains_key(KEY), "Default has a dark value");

    let bad = format!(r##"{{"version": 1, "light": {{"{KEY}": "12px"}}}}"##);
    let b = resolve_theme(Some(r#"{"appearance.theme": "forest"}"#), move |name| (name == "forest").then(|| bad.clone()));
    assert_eq!(b.light.get(KEY), d.light.get(KEY), "a value that is not a colour falls back to Default");
    assert_eq!(b.warnings.len(), 1, "{:?}", b.warnings);
}
