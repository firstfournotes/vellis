//! Issue #970 の受け入れテスト — ターミナルだけの配色(View ▸ Appearance ▸ Terminal ▸ Same as App / Light / Dark)
//! の Rust 側の純関数(AC-970-1 設定の読み・AC-970-2 設定の書き・AC-970-3 経路・AC-970-4 のうちメニューの純関数)。
//!
//! 仕様(由谷の決定 2026-12-08。Issue #970 の本文「決めたこと」): View ▸ Appearance の下に Terminal のサブメニューを足し、
//! Same as App(既定=今の動き)・Light・Dark の 3 つから選ぶ(チェックの付いたラジオの形)。Light か Dark を選ぶと、アプリの配色
//! とは関係なくターミナルだけその配色になる。全部の窓のターミナル(tmux のタブを含む)にすぐ効き、`~/.config/vellis/settings.json`
//! に保存して起動し直しても戻る。タブの周り(帯・パネル・検索バーなど)はアプリの配色のまま。
//!
//! 本ファイルは**実装の関数を呼ぶ**ので、関数・定数・`ResolvedTheme::terminal` が無い間はコンパイルが通らない(=未実装の赤)。
//! ソース走査(メニューの組み立て・lib.rs の振り分け・watcher の配線)は `acceptance_issue970_menu.rs` に分けてある
//! (`cargo test --test acceptance_issue970` / `--test acceptance_issue970_menu`)。
//!
//! 判定範囲:
//! - AC-970-1 `settings::terminal_theme_of`(settings.json のオブジェクト → "app" / "light" / "dark"。無い → "app"。
//!   文字列でない・3 つ以外(大文字小文字を区別)→ Err(英語の警告 1 件)= 呼ぶ側が "app" にする)
//! - AC-970-2 `theme::replace_terminal_theme`(文字列版)と `theme::set_terminal_theme`(ファイル版): そのキーだけ書き換え・
//!   ほかの鍵の並びを保つ・無ければ `appearance.theme` の直後(それも無ければ先頭)・JSON でない/オブジェクトでない → Err で
//!   書かない(ファイルはバイト単位で不変)・ファイルが無ければ `settings::default_settings_json()` にこのキーを足して作る。
//!   `default_settings_json()` 自体は変えない。**一時のフォルダだけを使う**(利用者の本物の settings.json に触れない)
//! - AC-970-3 `theme::resolve_theme` の結果に `terminal`(JSON の鍵 `terminal`)。terminal だけ違う 2 つの設定で
//!   `ResolvedTheme` が違う(=watcher が broadcast する)。テーマの値(light / dark / code / name)は terminal で変わらない。
//!   テーマの解決が Default に落ちる場面(テーマが無い・`appearance.theme` の型違い)でも terminal は読む
//! - AC-970-4(純関数の分) `menu` の項目 ID・ラベル・チェックの組。ID は `appearance-theme:` の接頭辞と重ならない
//!
//! 判定しないもの: メニューの実クリック・ダイアログ・watcher の実動作(AC-970-7 の実機で見る)。
//!
//! ## 確定契約(implementer はこれに従う=本テストと acceptance_issue970_menu.rs・フロントのテストが前提にする名前・公開パス)
//!
//! ```ignore
//! // --- src-tauri/src/settings.rs(既存)に追加 ---
//! /// ターミナルだけの配色の鍵(Issue #970)。
//! pub const APPEARANCE_TERMINAL_THEME_KEY: &str = "appearance.terminalTheme";
//! /// 取りうる値(この順= メニューの並び。フロント src/lib/terminal-theme.ts の TERMINAL_THEMES と同綴り・同順)。
//! pub const TERMINAL_THEMES: [&str; 3] = ["app", "light", "dark"];
//! /// settings のオブジェクトの `appearance.terminalTheme`: 無い → Ok("app")・3 つのどれか(小文字だけ)→ Ok(その値)・
//! /// 文字列でない / 3 つ以外 → Err(英語の警告。鍵の名前 `appearance.terminalTheme` を含む)。呼ぶ側は Err を "app" にする。
//! /// `appearance_theme_of` と同じ形(`appearance.theme` の型違いと同じ扱い)。
//! pub fn terminal_theme_of(object: &serde_json::Map<String, serde_json::Value>) -> Result<String, String>;
//! // `default_settings_json()` は変えない(appearance.terminalTheme を含めない)。`Settings` 構造体は変えなくてよい。
//!
//! // --- src-tauri/src/theme.rs(既存)に追加・変更 ---
//! pub struct ResolvedTheme {
//!     pub name: String, pub light: …, pub dark: …, pub code: (String, String), pub warnings: Vec<String>,
//!     /// "app" / "light" / "dark"(JSON の鍵 `terminal`)。`resolve_theme` が settings から入れる。壊れた・無い settings は "app"。
//!     pub terminal: String,
//! }
//! // resolve_theme: terminal は settings::terminal_theme_of で読み、Err の警告は warnings に 1 件足して "app"。
//! //   テーマの名前の解決(selected_theme)が Default に落ちても(早く return しても)terminal は読む。
//! /// `appearance.terminalTheme` だけを `mode` にした中身(replace_appearance_theme と同じ書き方: preserve_order・
//! /// 既にあれば値だけ・無ければ `appearance.theme` の直後・それも無ければ先頭・to_string_pretty + 改行)。
//! /// JSON でない・オブジェクトでない → Err(書かない)。
//! pub fn replace_terminal_theme(settings_text: &str, mode: &str) -> Result<String, String>;
//! /// 上のファイル版(set_appearance_theme と同じ形)。無ければ親ごと作り、default_settings_json() にこの鍵を足して書く
//! /// (create_new)。壊れていれば Err でバイト単位で不変。
//! pub fn set_terminal_theme(path: &std::path::Path, mode: &str) -> Result<(), String>;
//!
//! // --- src-tauri/src/menu.rs(既存)に追加 ---
//! pub const APPEARANCE_TERMINAL_MENU_ID: &str = "appearance-terminal-menu";       // View ▸ Appearance ▸ Terminal ▸
//! pub const APPEARANCE_TERMINAL_ITEM_ID_PREFIX: &str = "appearance-terminal-";    // 項目 ID = 接頭辞 + mode
//! /// "appearance-terminal-app" / "appearance-terminal-light" / "appearance-terminal-dark"。
//! pub fn terminal_theme_item_id(mode: &str) -> String;
//! /// 項目 ID → mode("app" / "light" / "dark")。ほかの ID(サブメニューの ID を含む)は None。
//! pub fn terminal_theme_of_item_id(id: &str) -> Option<&str>;
//! /// 英語のラベル: "app" → "Same as App"・"light" → "Light"・"dark" → "Dark"・ほか None。
//! pub fn terminal_theme_label(mode: &str) -> Option<&'static str>;
//! /// 3 項目(TERMINAL_THEMES の順)のチェック: 選んだ 1 つだけ true。知らない値は "app" と同じ。
//! pub fn terminal_theme_checks(mode: &str) -> [bool; 3];
//! // 組み立て・クリック・付け直しの関数(terminal_theme_item / handle_terminal_theme_click / sync_terminal_theme_checks)は
//! // acceptance_issue970_menu.rs の確定契約を見る。
//! ```
//!
//! ## 判断の記録(test-writer 2026-12-10)
//! - 読みの純関数は `appearance_theme_of` と同じ「オブジェクト → Result<値, 警告>」の形にした(鍵の読み方を 1 か所にする家風)。
//!   戻り値の Ok の型は String でも &'static str でも通るように `unwrap()` と文字列の比較で見る
//! - `parse_settings`(除外の一覧の読み)に terminalTheme の警告を足すことは求めない(AC-970-1 は「読みの純関数」と
//!   resolve_theme の警告で足りる。settings.json を Vellis で保存したときの警告は watcher の resolve_theme の警告で出る)
//! - 3 つ以外の mode を `replace_terminal_theme` に渡したときの扱いは仕様に無いので判定しない(メニューは 3 つしか渡さない)
//! - 壊れた settings.json(JSON でない・配列)のとき resolve_theme の警告は今と同じ 0 件(その警告は除外の一覧の持ち場)で、
//!   terminal は "app"
//!
//! ## 実装前の見立て(赤の理由)
//! - `settings::{APPEARANCE_TERMINAL_THEME_KEY, TERMINAL_THEMES, terminal_theme_of}`・`theme::{replace_terminal_theme,
//!   set_terminal_theme}`・`ResolvedTheme::terminal`・`menu::{APPEARANCE_TERMINAL_*, terminal_theme_*}` が無い → コンパイルできない

use vellis_lib::menu::{
    terminal_theme_checks, terminal_theme_item_id, terminal_theme_label, terminal_theme_of_item_id,
    APPEARANCE_DARK_ITEM_ID, APPEARANCE_LIGHT_ITEM_ID, APPEARANCE_SYSTEM_ITEM_ID, APPEARANCE_TERMINAL_ITEM_ID_PREFIX,
    APPEARANCE_TERMINAL_MENU_ID, APPEARANCE_THEME_ITEM_PREFIX,
};
use vellis_lib::settings::{
    default_settings_json, parse_settings, terminal_theme_of, Settings, APPEARANCE_TERMINAL_THEME_KEY, TERMINAL_THEMES,
};
use vellis_lib::theme::{replace_terminal_theme, resolve_theme, set_terminal_theme, ResolvedTheme};

// ---------------------------------------------------------------------------
// ヘルパ
// ---------------------------------------------------------------------------

fn has_cjk(s: &str) -> bool {
    s.chars().any(|c| matches!(c as u32, 0x3000..=0x303F | 0x3040..=0x30FF | 0x4E00..=0x9FFF | 0xFF00..=0xFFEF))
}

fn none_reader(_: &str) -> Option<String> {
    None
}

fn object_of(json: &str) -> serde_json::Map<String, serde_json::Value> {
    match serde_json::from_str::<serde_json::Value>(json).expect("fixture is JSON") {
        serde_json::Value::Object(object) => object,
        other => panic!("fixture must be an object: {other}"),
    }
}

/// settings の本文だけで解決(テーマのファイルは無い)。
fn resolve(settings: &str) -> ResolvedTheme {
    resolve_theme(Some(settings), none_reader)
}

/// `appearance.theme = "forest"` で forest の本文があるときの解決。
fn resolve_with_forest(settings: &str) -> ResolvedTheme {
    resolve_theme(Some(settings), |name| {
        if name == "forest" {
            Some(r##"{"version": 1, "light": {"color-accent": "#1f7a4d"}, "dark": {"color-terminal-background": "#102030"}}"##.to_string())
        } else {
            None
        }
    })
}

fn key_position(text: &str, key: &str) -> usize {
    text.find(&format!("\"{key}\"")).unwrap_or_else(|| panic!("{key} must be present in {text}"))
}

fn keys_in_order(text: &str) -> Vec<String> {
    match serde_json::from_str::<serde_json::Value>(text).expect("output is JSON") {
        serde_json::Value::Object(object) => object.keys().cloned().collect(),
        other => panic!("output must be an object: {other}"),
    }
}

const TWO_KEY_SETTINGS: &str = r#"{
  "files.exclude": {
    "**/.*": true,
    "**/.git": true
  },
  "search.exclude": {
    "**/node_modules": true,
    "**/target": false
  }
}
"#;

const WITH_THEME_IN_THE_MIDDLE: &str = r#"{
  "files.exclude": {
    "**/.git": true
  },
  "appearance.theme": "forest",
  "search.exclude": {
    "**/dist": true
  },
  "agents.remoteHosts": ["mini.local"]
}
"#;

// ---------------------------------------------------------------------------
// AC-970-1 — 設定の読み(settings::terminal_theme_of)
// ---------------------------------------------------------------------------

/// 1. 鍵の名前と取りうる値は固定(フロントの TERMINAL_THEMES と同綴り・同順)。
#[test]
fn ac970_1_key_and_values_are_fixed() {
    assert_eq!(APPEARANCE_TERMINAL_THEME_KEY, "appearance.terminalTheme");
    assert_eq!(TERMINAL_THEMES, ["app", "light", "dark"]);
}

/// 2. 3 つの値はそのまま読める。
#[test]
fn ac970_1_the_three_values_are_read_as_written() {
    for mode in ["app", "light", "dark"] {
        let object = object_of(&format!(r#"{{"appearance.terminalTheme": "{mode}"}}"#));
        let read = terminal_theme_of(&object);
        assert!(read.is_ok(), "{mode:?} must be accepted: {read:?}");
        assert_eq!(read.unwrap(), mode);
    }
}

/// 3. 鍵が無ければ "app"(警告なし=今の動き)。ほかの鍵があっても同じ。
#[test]
fn ac970_1_a_missing_key_is_app_without_a_warning() {
    for json in ["{}", r#"{"appearance.theme": "forest"}"#, TWO_KEY_SETTINGS] {
        let read = terminal_theme_of(&object_of(json));
        assert!(read.is_ok(), "a missing key is not an error: {json} → {read:?}");
        assert_eq!(read.unwrap(), "app", "{json}");
    }
}

/// 4. 文字列でない値は Err(英語の警告。鍵の名前を含む)。
#[test]
fn ac970_1_a_value_that_is_not_a_string_is_a_warning() {
    for value in ["42", "true", "null", r#"["dark"]"#, r#"{"mode": "dark"}"#] {
        let object = object_of(&format!(r#"{{"appearance.terminalTheme": {value}}}"#));
        let read = terminal_theme_of(&object);
        assert!(read.is_err(), "{value} must be refused: {read:?}");
        let warning = read.unwrap_err();
        assert!(!has_cjk(&warning), "warnings are English: {warning}");
        assert!(warning.contains("appearance.terminalTheme"), "the warning names the key: {warning}");
    }
}

/// 5. 3 つ以外の文字列(大文字小文字の違い・前後の空白・"system"・空)も Err(小文字の 3 つだけが有効)。
#[test]
fn ac970_1_an_unknown_value_is_a_warning_and_case_matters() {
    for value in ["Dark", "LIGHT", "App", " dark", "dark ", "system", "auto", "", "default"] {
        let object = object_of(&format!(r#"{{"appearance.terminalTheme": {}}}"#, serde_json::to_string(value).unwrap()));
        let read = terminal_theme_of(&object);
        assert!(read.is_err(), "{value:?} must be refused (only lowercase app / light / dark): {read:?}");
        let warning = read.unwrap_err();
        assert!(!has_cjk(&warning), "warnings are English: {warning}");
        assert!(warning.contains("appearance.terminalTheme"), "the warning names the key: {warning}");
    }
}

// ---------------------------------------------------------------------------
// AC-970-3 — 経路(resolve_theme の terminal・JSON の鍵 terminal)/ AC-970-1 の警告 1 件
// ---------------------------------------------------------------------------

/// 6. resolve_theme は settings の値を terminal に入れる。無い・settings が無い → "app"(警告 0)。
#[test]
fn ac970_3_resolve_theme_carries_the_terminal_mode() {
    for mode in ["app", "light", "dark"] {
        let t = resolve(&format!(r#"{{"appearance.terminalTheme": "{mode}"}}"#));
        assert_eq!(t.terminal, mode);
        assert!(t.warnings.is_empty(), "{mode}: {:?}", t.warnings);
        assert_eq!(t.name, "default");
    }
    let t = resolve_theme(None, none_reader);
    assert_eq!(t.terminal, "app", "no settings.json = the behaviour of today");
    assert!(t.warnings.is_empty(), "{:?}", t.warnings);
    let t = resolve("{}");
    assert_eq!(t.terminal, "app");
    assert!(t.warnings.is_empty(), "{:?}", t.warnings);
}

/// 7. 型違い・知らない値 → terminal は "app" で、警告がちょうど 1 件(英語・鍵の名前を含む)。テーマの値は Default のまま。
#[test]
fn ac970_1_resolve_theme_falls_back_to_app_with_one_warning() {
    let default = resolve_theme(None, none_reader);
    for value in ["42", "null", r#""Dark""#, r#""sepia""#, r#"["dark"]"#, r#""""#] {
        let t = resolve(&format!(r#"{{"appearance.terminalTheme": {value}}}"#));
        assert_eq!(t.terminal, "app", "{value}");
        assert_eq!(t.warnings.len(), 1, "{value}: exactly one warning: {:?}", t.warnings);
        assert!(!has_cjk(&t.warnings[0]), "English: {}", t.warnings[0]);
        assert!(t.warnings[0].contains("appearance.terminalTheme"), "names the key: {}", t.warnings[0]);
        assert_eq!(t.light, default.light, "{value}: the theme values stay Default");
        assert_eq!(t.dark, default.dark);
        assert_eq!(t.code, default.code);
        assert_eq!(t.name, "default");
    }
}

/// 8. テーマの解決が Default に落ちる場面でも terminal は読む(テーマの名前と terminal は別の軸)。
///    - `appearance.theme` が型違い → テーマの警告 1 件だけ・terminal はそのまま
///    - テーマのファイルが無い → not found の警告 1 件だけ・terminal はそのまま
///    - 両方壊れている → 警告 2 件(1 件ずつ)・terminal は "app"
#[test]
fn ac970_3_terminal_is_read_even_when_the_theme_falls_back_to_default() {
    let t = resolve(r#"{"appearance.theme": 42, "appearance.terminalTheme": "dark"}"#);
    assert_eq!(t.terminal, "dark", "a broken appearance.theme does not hide appearance.terminalTheme");
    assert_eq!(t.name, "default");
    assert_eq!(t.warnings.len(), 1, "only the appearance.theme warning: {:?}", t.warnings);

    let t = resolve(r#"{"appearance.theme": "missing", "appearance.terminalTheme": "light"}"#);
    assert_eq!(t.terminal, "light", "a missing theme file does not hide appearance.terminalTheme");
    assert_eq!(t.name, "default");
    assert_eq!(t.warnings.len(), 1, "only the not-found warning: {:?}", t.warnings);

    let t = resolve(r#"{"appearance.theme": 42, "appearance.terminalTheme": 42}"#);
    assert_eq!(t.terminal, "app");
    assert_eq!(t.warnings.len(), 2, "one warning for each broken key: {:?}", t.warnings);
    assert_eq!(
        t.warnings.iter().filter(|w| w.contains("appearance.terminalTheme")).count(),
        1,
        "one of them is about appearance.terminalTheme: {:?}",
        t.warnings
    );

    let t = resolve(r#"{"appearance.theme": "default", "appearance.terminalTheme": "dark"}"#);
    assert_eq!(t.terminal, "dark", "the built-in Default named explicitly");
    assert!(t.warnings.is_empty(), "{:?}", t.warnings);
}

/// 9. 利用者のテーマが効いていても terminal は settings の値。テーマの値(name / light / dark / code)は terminal で変わらない。
#[test]
fn ac970_3_the_theme_values_do_not_depend_on_the_terminal_mode() {
    let app = resolve_with_forest(r#"{"appearance.theme": "forest"}"#);
    let light = resolve_with_forest(r#"{"appearance.theme": "forest", "appearance.terminalTheme": "light"}"#);
    let dark = resolve_with_forest(r#"{"appearance.theme": "forest", "appearance.terminalTheme": "dark"}"#);
    assert_eq!(app.name, "forest");
    assert_eq!(app.terminal, "app");
    assert_eq!(light.terminal, "light");
    assert_eq!(dark.terminal, "dark");
    for (what, t) in [("light", &light), ("dark", &dark)] {
        assert_eq!(t.name, app.name, "{what}: name");
        assert_eq!(t.light, app.light, "{what}: the light values are the theme's, whatever the terminal mode");
        assert_eq!(t.dark, app.dark, "{what}: the dark values are the theme's, whatever the terminal mode");
        assert_eq!(t.code, app.code, "{what}: code");
        assert!(t.warnings.is_empty(), "{what}: {:?}", t.warnings);
    }
    assert_eq!(dark.dark.get("color-terminal-background").map(String::as_str), Some("#102030"), "the forest dark value is used");
}

/// 10. terminal だけ違う 2 つの設定の ResolvedTheme は違う(=watcher の `replace` が変化と見て `theme_changed` を配る)。
///     同じ設定なら等しい。
#[test]
fn ac970_3_a_terminal_only_change_makes_a_different_resolved_theme() {
    let app = resolve(r#"{"appearance.terminalTheme": "app"}"#);
    let light = resolve(r#"{"appearance.terminalTheme": "light"}"#);
    let dark = resolve(r#"{"appearance.terminalTheme": "dark"}"#);
    assert_ne!(app, light);
    assert_ne!(app, dark);
    assert_ne!(light, dark);
    assert_eq!(dark, resolve(r#"{"appearance.terminalTheme": "dark"}"#));
    assert_eq!(app, resolve_theme(None, none_reader), "\"app\" written = no key = no file");
}

/// 11. フロントへ渡す JSON に鍵 `terminal`(値は "app" / "light" / "dark")。既存の鍵はそのまま。
#[test]
fn ac970_3_the_json_sent_to_the_front_end_has_a_terminal_key() {
    for mode in ["app", "light", "dark"] {
        let t = resolve(&format!(r#"{{"appearance.terminalTheme": "{mode}"}}"#));
        let json = serde_json::to_value(&t).expect("ResolvedTheme serializes");
        assert_eq!(json["terminal"], serde_json::Value::from(mode), "{json}");
        for key in ["name", "light", "dark", "code", "warnings"] {
            assert!(json.get(key).is_some(), "the existing key {key} stays: {json}");
        }
    }
    let json = serde_json::to_value(resolve_theme(None, none_reader)).unwrap();
    assert_eq!(json["terminal"], serde_json::Value::from("app"));
}

/// 12. 壊れた settings.json(JSON でない・オブジェクトでない)でも terminal は "app"、警告は今と同じ 0 件
///     (その警告は除外の一覧の持ち場)。panic しない。
#[test]
fn ac970_3_a_broken_settings_file_means_app() {
    for settings in ["not json", "[]", "null", "42", "{\"appearance.terminalTheme\": ", ""] {
        let t = resolve(settings);
        assert_eq!(t.terminal, "app", "{settings:?}");
        assert!(t.warnings.is_empty(), "{settings:?}: {:?}", t.warnings);
    }
}

// ---------------------------------------------------------------------------
// AC-970-2 — 設定の書き(theme::replace_terminal_theme・文字列版)
// ---------------------------------------------------------------------------

/// 13. 鍵が無く appearance.theme も無い → 先頭に足す。ほかの鍵の並びと中身はそのまま。
#[test]
fn ac970_2_without_appearance_theme_the_key_is_added_first() {
    let out = replace_terminal_theme(TWO_KEY_SETTINGS, "dark").expect("valid JSON is rewritten");
    assert_eq!(keys_in_order(&out), vec!["appearance.terminalTheme", "files.exclude", "search.exclude"], "{out}");
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    let before: serde_json::Value = serde_json::from_str(TWO_KEY_SETTINGS).unwrap();
    assert_eq!(value["appearance.terminalTheme"], serde_json::Value::from("dark"));
    assert_eq!(value["files.exclude"], before["files.exclude"]);
    assert_eq!(value["search.exclude"], before["search.exclude"]);
    assert!(out.ends_with('\n'), "the file ends with a newline like replace_appearance_theme: {out:?}");
}

/// 14. 鍵が無く appearance.theme がある → appearance.theme の直後に足す(appearance.theme が途中にあっても)。
#[test]
fn ac970_2_the_key_is_added_right_after_appearance_theme() {
    let out = replace_terminal_theme(WITH_THEME_IN_THE_MIDDLE, "light").expect("valid JSON");
    assert_eq!(
        keys_in_order(&out),
        vec!["files.exclude", "appearance.theme", "appearance.terminalTheme", "search.exclude", "agents.remoteHosts"],
        "{out}"
    );
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    let before: serde_json::Value = serde_json::from_str(WITH_THEME_IN_THE_MIDDLE).unwrap();
    assert_eq!(value["appearance.terminalTheme"], serde_json::Value::from("light"));
    for key in ["files.exclude", "appearance.theme", "search.exclude", "agents.remoteHosts"] {
        assert_eq!(value[key], before[key], "{key} keeps its value");
    }

    let first = r#"{"appearance.theme": "default", "files.exclude": {"**/.git": true}}"#;
    let out = replace_terminal_theme(first, "dark").expect("valid JSON");
    assert_eq!(keys_in_order(&out), vec!["appearance.theme", "appearance.terminalTheme", "files.exclude"], "{out}");
}

/// 15. 鍵が既にあれば値だけ変わり、場所も鍵の数も変わらない(どこにあっても)。
#[test]
fn ac970_2_an_existing_key_is_replaced_in_place() {
    let middle = r#"{"files.exclude": {"**/.git": true}, "appearance.terminalTheme": "light", "appearance.theme": "forest", "search.exclude": {"**/dist": true}}"#;
    for mode in ["dark", "app", "light"] {
        let out = replace_terminal_theme(middle, mode).expect("valid JSON");
        assert_eq!(
            keys_in_order(&out),
            vec!["files.exclude", "appearance.terminalTheme", "appearance.theme", "search.exclude"],
            "the key keeps its place: {out}"
        );
        let value: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(value["appearance.terminalTheme"], serde_json::Value::from(mode));
        assert_eq!(value["appearance.theme"], serde_json::Value::from("forest"), "appearance.theme is untouched");
    }
}

/// 16. "app" も書く(鍵を消さない=選んだことが残る)。書いた結果を resolve_theme で読み戻せる。
#[test]
fn ac970_2_what_is_written_reads_back_through_resolve_theme() {
    for mode in ["app", "light", "dark"] {
        let out = replace_terminal_theme(TWO_KEY_SETTINGS, mode).expect("valid JSON");
        let value: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(value["appearance.terminalTheme"], serde_json::Value::from(mode), "{out}");
        let t = resolve_theme(Some(&out), none_reader);
        assert_eq!(t.terminal, mode);
        assert!(t.warnings.is_empty(), "{:?}", t.warnings);
        // 除外の一覧の読みは今のまま(鍵が増えても警告にならない)
        let loaded = parse_settings(&out);
        assert!(loaded.warnings.is_empty(), "{:?}", loaded.warnings);
    }
}

/// 17. 壊れた JSON(読めない・外がオブジェクトでない)は Err(書き直さない)。警告は英語。
#[test]
fn ac970_2_broken_json_is_refused() {
    for text in ["not json", "{\"files.exclude\": {", "[]", "", "42", "null", "\"dark\""] {
        let result = replace_terminal_theme(text, "dark");
        assert!(result.is_err(), "{text:?} must not be rewritten: {result:?}");
        assert!(!has_cjk(&result.unwrap_err()));
    }
}

// ---------------------------------------------------------------------------
// AC-970-2 — 設定の書き(theme::set_terminal_theme・ファイル版。一時のフォルダだけを使う)
// ---------------------------------------------------------------------------

/// 18. 壊れたファイルは Err でバイト単位で不変。
#[test]
fn ac970_2_a_broken_file_is_left_byte_for_byte() {
    let tmp = tempfile::TempDir::new().unwrap();
    let path = tmp.path().join("settings.json");
    for content in ["not json {{{", "", "[]", "// comment\n{}", "{\"appearance.terminalTheme\": "] {
        std::fs::write(&path, content).unwrap();
        let result = set_terminal_theme(&path, "dark");
        assert!(result.is_err(), "{content:?} must not be rewritten: {result:?}");
        assert!(!has_cjk(&result.unwrap_err()));
        assert_eq!(std::fs::read(&path).unwrap(), content.as_bytes(), "bytes must be untouched: {content:?}");
    }
}

/// 19. ファイルが無ければ親フォルダごと作り、Settings… の型(default_settings_json)にこの鍵を足して書く。
///     鍵は appearance.theme(型の先頭)の直後。型のほかの鍵と中身はそのまま。
#[test]
fn ac970_2_a_missing_file_is_created_from_the_settings_template_with_the_key() {
    let tmp = tempfile::TempDir::new().unwrap();
    let path = tmp.path().join("cfg").join("vellis").join("settings.json");
    assert!(!path.exists());
    set_terminal_theme(&path, "dark").expect("a missing file is created");
    assert!(path.is_file());
    let out = std::fs::read_to_string(&path).unwrap();
    let template: serde_json::Value = serde_json::from_str(&default_settings_json()).unwrap();
    let value: serde_json::Value = serde_json::from_str(&out).expect("the created file is JSON");
    assert_eq!(value["appearance.terminalTheme"], serde_json::Value::from("dark"));
    let mut expected_keys: Vec<String> = keys_in_order(&default_settings_json());
    let theme_at = expected_keys.iter().position(|k| k == "appearance.theme").expect("the template has appearance.theme");
    expected_keys.insert(theme_at + 1, "appearance.terminalTheme".to_string());
    assert_eq!(keys_in_order(&out), expected_keys, "the template's keys in order, the new key right after appearance.theme: {out}");
    for (key, v) in template.as_object().unwrap() {
        assert_eq!(&value[key], v, "{key} keeps the template's value");
    }
    let loaded = parse_settings(&out);
    assert!(loaded.warnings.is_empty(), "{:?}", loaded.warnings);
    assert_eq!(loaded.settings, Settings::default(), "the rest reads as the defaults");
    assert_eq!(resolve_theme(Some(&out), none_reader).terminal, "dark");
}

/// 20. 読める settings.json は appearance.terminalTheme だけ変わり、ほかの鍵の並びと中身は保たれる。2 回目の書き換えも同じ。
#[test]
fn ac970_2_a_valid_file_changes_only_the_terminal_key() {
    let tmp = tempfile::TempDir::new().unwrap();
    let path = tmp.path().join("settings.json");
    std::fs::write(&path, WITH_THEME_IN_THE_MIDDLE).unwrap();
    set_terminal_theme(&path, "light").expect("valid JSON is rewritten");
    let out = std::fs::read_to_string(&path).unwrap();
    assert_eq!(
        keys_in_order(&out),
        vec!["files.exclude", "appearance.theme", "appearance.terminalTheme", "search.exclude", "agents.remoteHosts"],
        "{out}"
    );
    let before: serde_json::Value = serde_json::from_str(WITH_THEME_IN_THE_MIDDLE).unwrap();
    let value: serde_json::Value = serde_json::from_str(&out).unwrap();
    for key in ["files.exclude", "appearance.theme", "search.exclude", "agents.remoteHosts"] {
        assert_eq!(value[key], before[key], "{key} keeps its value");
    }
    assert_eq!(value["appearance.terminalTheme"], serde_json::Value::from("light"));

    set_terminal_theme(&path, "app").expect("rewritten again");
    let again = std::fs::read_to_string(&path).unwrap();
    assert_eq!(keys_in_order(&again), keys_in_order(&out), "the order stays on the second write");
    let again: serde_json::Value = serde_json::from_str(&again).unwrap();
    assert_eq!(again["appearance.terminalTheme"], serde_json::Value::from("app"));
    assert_eq!(again.as_object().unwrap().len(), 5, "no key is added or lost");
}

/// 21. `default_settings_json()` 自体は変えない(terminalTheme を含めない=Settings… の型はそのまま)。
#[test]
fn ac970_2_the_settings_template_is_unchanged() {
    let json = default_settings_json();
    assert!(!json.contains("appearance.terminalTheme"), "default_settings_json() must stay as it is: {json}");
    assert!(key_position(&json, "appearance.theme") < key_position(&json, "files.exclude"));
}

// ---------------------------------------------------------------------------
// AC-970-4 — メニューの純関数(項目 ID・ラベル・チェックの組)
// ---------------------------------------------------------------------------

/// 22. サブメニューの ID・項目 ID の接頭辞は固定。項目 ID は接頭辞 + mode。
#[test]
fn ac970_4_item_ids_are_fixed() {
    assert_eq!(APPEARANCE_TERMINAL_MENU_ID, "appearance-terminal-menu");
    assert_eq!(APPEARANCE_TERMINAL_ITEM_ID_PREFIX, "appearance-terminal-");
    assert_eq!(terminal_theme_item_id("app"), "appearance-terminal-app");
    assert_eq!(terminal_theme_item_id("light"), "appearance-terminal-light");
    assert_eq!(terminal_theme_item_id("dark"), "appearance-terminal-dark");
}

/// 23. 項目 ID から mode に戻せる。ほかの ID(サブメニュー・モードの Light / Dark / System・テーマの項目)は None。
#[test]
fn ac970_4_item_ids_map_back_to_the_mode_and_nothing_else_does() {
    for mode in TERMINAL_THEMES {
        let id = terminal_theme_item_id(mode);
        assert_eq!(terminal_theme_of_item_id(&id), Some(mode), "{id}");
    }
    for id in [
        APPEARANCE_TERMINAL_MENU_ID,
        "appearance-terminal-",
        "appearance-terminal-system",
        "appearance-terminal-Dark",
        "appearance-terminal-dark ",
        APPEARANCE_LIGHT_ITEM_ID,
        APPEARANCE_DARK_ITEM_ID,
        APPEARANCE_SYSTEM_ITEM_ID,
        "appearance-theme:dark",
        "appearance-theme:default",
        "dark",
        "",
    ] {
        assert_eq!(terminal_theme_of_item_id(id), None, "{id:?} is not a Terminal item");
    }
}

/// 24. 項目 ID は View ▸ Appearance のほかの項目と重ならない(テーマの接頭辞 `appearance-theme:` で始まらない・モードの ID と違う)。
#[test]
fn ac970_4_item_ids_do_not_collide_with_the_other_appearance_items() {
    let mut ids: Vec<String> = TERMINAL_THEMES.iter().map(|m| terminal_theme_item_id(m).to_string()).collect();
    ids.push(APPEARANCE_TERMINAL_MENU_ID.to_string());
    for id in &ids {
        assert!(!id.starts_with(APPEARANCE_THEME_ITEM_PREFIX), "{id} must not look like a theme item");
        for other in [APPEARANCE_LIGHT_ITEM_ID, APPEARANCE_DARK_ITEM_ID, APPEARANCE_SYSTEM_ITEM_ID] {
            assert_ne!(id.as_str(), other);
        }
    }
    let unique: std::collections::BTreeSet<&String> = ids.iter().collect();
    assert_eq!(unique.len(), ids.len(), "the ids are distinct: {ids:?}");
}

/// 25. ラベルは英語: Same as App / Light / Dark。ほかは None。
#[test]
fn ac970_4_labels_are_english() {
    assert_eq!(terminal_theme_label("app"), Some("Same as App"));
    assert_eq!(terminal_theme_label("light"), Some("Light"));
    assert_eq!(terminal_theme_label("dark"), Some("Dark"));
    assert_eq!(terminal_theme_label("system"), None);
    assert_eq!(terminal_theme_label("Dark"), None);
    for mode in TERMINAL_THEMES {
        assert!(!has_cjk(terminal_theme_label(mode).unwrap()));
    }
}

/// 26. チェックは選んだ 1 つだけ(ラジオの形)。知らない値は Same as App。
#[test]
fn ac970_4_exactly_one_item_is_checked() {
    assert_eq!(terminal_theme_checks("app"), [true, false, false]);
    assert_eq!(terminal_theme_checks("light"), [false, true, false]);
    assert_eq!(terminal_theme_checks("dark"), [false, false, true]);
    for unknown in ["", "Dark", "system", "sepia"] {
        assert_eq!(terminal_theme_checks(unknown), [true, false, false], "{unknown:?} is shown as Same as App");
    }
}
