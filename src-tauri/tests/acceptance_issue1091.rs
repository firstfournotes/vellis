//! Issue #1091(要件119 の試用で出た改良。2026-12-20 由谷が案A を選んだ。モック= docs/mockups/pane-borders-1091.html の「案A」)の
//! 受け入れテスト(Rust の側)。正本= Issue #1091 の本文の「直すこと(由谷が選んだ案…)」・docs/requirements/req-119.md(契約1・4・5・8)。
//!
//! 判定するもの:
//! - トークン 3 つ(テーマの鍵。themes/default.json が正本で theme.css は生成物=AC-56-3・要件119 契約8)
//!   - `color-pane-border`(Main Area のグループの境目の線=帯の上端・下端・タブの右・左右と上下の境目。#1091 の 2): 色。
//!     ライト #cdd0d7(今の `color-border-strong` と同じ値=明るいテーマは今のまま)・ダーク #666b77
//!   - `color-tab-strip-focus`(フォーカス中のグループのタブの帯に足す青み。#1091 の 3): 色。ライト rgba(66,86,232,.11)・
//!     ダーク rgba(85,102,238,.22)
//!   - `opacity-pane-dimmed`(フォーカスしていないグループの本文の濃さ。#1091 の 4): 色でない。ライト 0.62・ダーク 0.75。
//!     利用者のテーマで 0〜1 の数を書けば効き、色・長さ・1 より大きい数・負の数は Default に戻る(警告 1 件)
//! - `color-tab-strip` のダークの値(#1091 の 1)は acceptance_req119.rs、名前の集合と件数(102)は acceptance_req56_theme.rs が見る
//! - Web のタブのページ(子の Web ビュー)を薄くする口(#1091 の 6): web_tab/ の `#[tauri::command]` のどれか 1 つが `opacity: f64`(か `Option<f64>`)を
//!   受け取り、本体でその値を使う。子の Web ビューの濃さはネイティブのビューで変える(web_tab/ のコードに `setAlphaValue` か
//!   `setOpacity` がある)。ページへスクリプトを入れない・新しい command を足さない・依存を足さないことは、今の
//!   acceptance_issue926b.rs・acceptance_req93b.rs・acceptance_req84.rs が見る(このテストでは重ねない)
//!
//! 赤の源(実装の前): `TOKENS` と themes/default.json に 3 つのトークンが無い・`opacity` を受け取る command が無い・
//! ネイティブの濃さを変えるコードが無い。
//!
//! ## 判断の記録(test-writer 2026-12-20)
//! - 境目の線を新しいトークンにした: 暗いテーマだけ #666b77 にしたいので、今の `color-border-strong`(ほかの部品も使う)の値は変えない
//!   (要件119 契約6 の範囲=サイドバーの境目・Agents の窓などは今のまま)。ライトの値は今の `color-border-strong` と同じ #cdd0d7
//! - 濃さもトークンにした: テーマごとに値が違い(62%/75%)、Web のページ(子の Web ビュー)に同じ値を渡すので、値の正本を 1 か所
//!   (themes/default.json)に置く。型(数 0〜1)の名前は実装の自由(テストは受け付ける値・断る値で見る)
//! - ページを薄くする口は、ページへスクリプトを入れずに済むネイティブのビューの濃さ(macOS の NSView の alphaValue か CALayer の
//!   opacity)にした。新しい command を足すと今の守りのテスト(command は 13 個のまま)が赤になるので、今の command に引数を足す形を
//!   推奨する(どの command かは実装の自由)

use std::path::{Path, PathBuf};

use vellis_lib::theme::{resolve_theme, ResolvedTheme, TokenType, TOKENS};

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn default_json_from_disk() -> serde_json::Value {
    let path = manifest_dir().parent().expect("src-tauri has a parent").join("themes").join("default.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()));
    serde_json::from_str(&text).expect("themes/default.json must be JSON")
}

fn none_reader(_: &str) -> Option<String> {
    None
}

fn default_theme() -> ResolvedTheme {
    resolve_theme(None, none_reader)
}

fn with_forest_light(key: &str, value: &str) -> ResolvedTheme {
    let body = serde_json::json!({ "version": 1, "light": { key: value } }).to_string();
    resolve_theme(Some(r#"{"appearance.theme": "forest"}"#), move |name| (name == "forest").then(|| body.clone()))
}

const PANE_BORDER: &str = "color-pane-border";
const STRIP_FOCUS: &str = "color-tab-strip-focus";
const DIMMED: &str = "opacity-pane-dimmed";

/// 値の比べ方: 小文字・空白なし・`.11` を `0.11` に。
fn normalize(v: &str) -> String {
    let squashed: String = v.to_ascii_lowercase().chars().filter(|c| !c.is_whitespace()).collect();
    let mut out = String::new();
    let mut prev: Option<char> = None;
    for c in squashed.chars() {
        if c == '.' && !prev.is_some_and(|p| p.is_ascii_digit()) {
            out.push('0');
        }
        out.push(c);
        prev = Some(c);
    }
    out
}

// ---------------------------------------------------------------------------
// トークン
// ---------------------------------------------------------------------------

/// 1. `TOKENS` に 3 つが 1 行ずつある。線と青みは色、濃さは色でない。
#[test]
fn issue1091_tokens_has_the_three_names_with_their_types() {
    for key in [PANE_BORDER, STRIP_FOCUS, DIMMED] {
        let rows: Vec<_> = TOKENS.iter().filter(|(name, _)| *name == key).collect();
        assert_eq!(rows.len(), 1, "{key} is in TOKENS once");
    }
    for key in [PANE_BORDER, STRIP_FOCUS] {
        let row = TOKENS.iter().find(|(name, _)| *name == key).expect("in TOKENS");
        assert_eq!(row.1, TokenType::Color, "{key} is a colour token");
    }
    let dimmed = TOKENS.iter().find(|(name, _)| *name == DIMMED).expect("in TOKENS");
    assert_ne!(dimmed.1, TokenType::Color, "{DIMMED} is an opacity (a number), not a colour");
}

/// 2. Default を解決すると、ライトとダークの両方にあり、値は themes/default.json と同じで Issue #1091 の値。common には置かない。
#[test]
fn issue1091_the_default_theme_resolves_the_three_in_both_modes() {
    let d = default_theme();
    assert!(d.warnings.is_empty(), "Default must produce no warnings: {:?}", d.warnings);
    let json = default_json_from_disk();
    let want: [(&str, &str, &str); 3] = [
        (PANE_BORDER, "#cdd0d7", "#666b77"),
        (STRIP_FOCUS, "rgba(66,86,232,.11)", "rgba(85,102,238,.22)"),
        (DIMMED, "0.62", "0.75"),
    ];
    for (key, light, dark) in want {
        for (mode, resolved, contract) in [("light", &d.light, light), ("dark", &d.dark, dark)] {
            let in_json = json[mode][key].as_str().unwrap_or_else(|| panic!("themes/default.json has {mode}.{key}"));
            assert_eq!(normalize(in_json), normalize(contract), "{mode}.{key}: the value of Issue #1091");
            assert_eq!(resolved.get(key).map(String::as_str), Some(in_json), "{mode}: {key} resolves to the JSON value");
        }
        assert!(json["common"].get(key).is_none(), "{key} is not in common (its light and dark values differ)");
    }
}

/// 3. 明るいテーマの線は今の `color-border-strong` と同じ値(明るいテーマは今のまま)。暗いテーマの線は今の `color-border-strong`
///    より明るい(一段明るく)。`color-border-strong` そのものの値は変えない(ほかの部品の線は今のまま)。
#[test]
fn issue1091_the_pane_border_is_the_strong_border_in_light_and_a_step_lighter_in_dark() {
    let d = default_theme();
    assert_eq!(d.light.get(PANE_BORDER), d.light.get("color-border-strong"), "light: the same as --color-border-strong");
    assert_eq!(d.light.get("color-border-strong").map(|v| v.to_ascii_lowercase()), Some("#cdd0d7".to_string()), "light border-strong unchanged");
    assert_eq!(d.dark.get("color-border-strong").map(|v| v.to_ascii_lowercase()), Some("#545964".to_string()), "dark border-strong unchanged");
    let lum = |hex: &str| -> f64 {
        let h = hex.trim_start_matches('#');
        let ch = |i: usize| {
            let c = u8::from_str_radix(&h[i..i + 2], 16).expect("hex") as f64 / 255.0;
            if c <= 0.03928 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
        };
        0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4)
    };
    let pane = d.dark.get(PANE_BORDER).expect("dark pane border");
    let strong = d.dark.get("color-border-strong").expect("dark border-strong");
    assert!(lum(pane) > lum(strong), "dark: {pane} is lighter than --color-border-strong {strong}");
}

/// 4. 利用者のテーマ: 線と青みは色として、濃さは 0〜1 の数として効く。型に合わない値は Default に戻り、警告 1 件。
#[test]
fn issue1091_a_user_theme_can_set_the_three_and_bad_values_fall_back() {
    let d = default_theme();
    let good: &[(&str, &str)] = &[
        (PANE_BORDER, "#123456"),
        (STRIP_FOCUS, "rgba(1, 2, 3, .2)"),
        (DIMMED, "0.5"),
        (DIMMED, "0"),
        (DIMMED, "1"),
        (DIMMED, ".8"),
    ];
    for (key, value) in good {
        let t = with_forest_light(key, value);
        assert!(t.warnings.is_empty(), "{key}={value:?} must be accepted: {:?}", t.warnings);
        assert_eq!(t.light.get(key).map(String::as_str), Some(*value), "{key}={value:?}");
        assert_eq!(t.dark.get(key), d.dark.get(key), "{key}: dark stays Default");
    }
    let bad: &[(&str, &str)] = &[
        (PANE_BORDER, "12px"),
        (STRIP_FOCUS, "0.5"),
        (DIMMED, "#ffffff"),
        (DIMMED, "12px"),
        (DIMMED, "1.5"),
        (DIMMED, "-0.1"),
        (DIMMED, "var(--x)"),
    ];
    for (key, value) in bad {
        let t = with_forest_light(key, value);
        assert_eq!(t.light.get(key), d.light.get(key), "{key}={value:?} must fall back to Default");
        assert_eq!(t.warnings.len(), 1, "{key}={value:?}: {:?}", t.warnings);
        assert!(t.warnings[0].contains(key), "the warning names the token: {:?}", t.warnings);
    }
}

// ---------------------------------------------------------------------------
// Web のタブのページを薄くする口(#1091 の 6)
// ---------------------------------------------------------------------------

/// 文字列・文字のリテラルとコメントを空白にする(括弧を数え違えないため)。
fn bare(code: &str) -> String {
    let b: Vec<char> = code.chars().collect();
    let mut out = String::with_capacity(code.len());
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        // line comment
        if c == '/' && b.get(i + 1) == Some(&'/') {
            while i < b.len() && b[i] != '\n' {
                out.push(' ');
                i += 1;
            }
            continue;
        }
        // block comment
        if c == '/' && b.get(i + 1) == Some(&'*') {
            let mut depth = 0;
            while i < b.len() {
                if b[i] == '/' && b.get(i + 1) == Some(&'*') {
                    depth += 1;
                    out.push_str("  ");
                    i += 2;
                    continue;
                }
                if b[i] == '*' && b.get(i + 1) == Some(&'/') {
                    depth -= 1;
                    out.push_str("  ");
                    i += 2;
                    if depth == 0 {
                        break;
                    }
                    continue;
                }
                out.push(if b[i] == '\n' { '\n' } else { ' ' });
                i += 1;
            }
            continue;
        }
        // raw string r"…" / r#"…"#
        if c == 'r' && (b.get(i + 1) == Some(&'"') || b.get(i + 1) == Some(&'#')) && !(i > 0 && (b[i - 1].is_alphanumeric() || b[i - 1] == '_')) {
            let mut j = i + 1;
            let mut hashes = 0;
            while b.get(j) == Some(&'#') {
                hashes += 1;
                j += 1;
            }
            if b.get(j) == Some(&'"') {
                out.push('"');
                let mut k = j + 1;
                loop {
                    if k >= b.len() {
                        break;
                    }
                    if b[k] == '"' && (0..hashes).all(|h| b.get(k + 1 + h) == Some(&'#')) {
                        k += 1 + hashes;
                        break;
                    }
                    k += 1;
                }
                for _ in i + 1..k.saturating_sub(1) {
                    out.push(' ');
                }
                out.push('"');
                i = k;
                continue;
            }
        }
        // string "…"
        if c == '"' {
            out.push('"');
            i += 1;
            while i < b.len() && b[i] != '"' {
                if b[i] == '\\' {
                    out.push(' ');
                    i += 1;
                }
                if i < b.len() {
                    out.push(if b[i] == '\n' { '\n' } else { ' ' });
                    i += 1;
                }
            }
            out.push('"');
            i += 1;
            continue;
        }
        // char literal 'x' / '\x' (not a lifetime)
        if c == '\'' {
            if b.get(i + 1) == Some(&'\\') {
                if let Some(end) = (i + 2..b.len().min(i + 12)).find(|&k| b[k] == '\'') {
                    for _ in i..=end {
                        out.push(' ');
                    }
                    i = end + 1;
                    continue;
                }
            } else if b.get(i + 2) == Some(&'\'') {
                out.push_str("   ");
                i += 3;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

fn web_tab_sources() -> Vec<(String, String)> {
    let dir = manifest_dir().join("src").join("web_tab");
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&dir).unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display())) {
        let path = entry.expect("entry").path();
        if path.extension().and_then(|e| e.to_str()) == Some("rs") {
            let text = std::fs::read_to_string(&path).expect("read");
            out.push((rel(&path), bare(&text)));
        }
    }
    out.sort();
    out
}

fn rel(path: &Path) -> String {
    path.strip_prefix(manifest_dir()).unwrap_or(path).display().to_string()
}

/// `open` の位置の括弧に対応する閉じ括弧の次の位置。
fn matching(code: &str, open: usize, l: char, r: char) -> Option<usize> {
    let mut depth = 0;
    for (k, ch) in code[open..].char_indices() {
        if ch == l {
            depth += 1;
        } else if ch == r {
            depth -= 1;
            if depth == 0 {
                return Some(open + k + 1);
            }
        }
    }
    None
}

struct Command {
    file: String,
    name: String,
    params: String,
    body: String,
}

/// web_tab/ の `#[tauri::command]` の関数(名前・引数・本体)。
fn commands() -> Vec<Command> {
    let mut out = Vec::new();
    for (file, code) in web_tab_sources() {
        let mut from = 0;
        while let Some(at) = code[from..].find("#[tauri::command]") {
            let start = from + at;
            from = start + 1;
            let Some(fn_at) = code[start..].find("fn ").map(|k| start + k) else { continue };
            let name: String = code[fn_at + 3..].chars().take_while(|c| c.is_alphanumeric() || *c == '_').collect();
            let after_name = fn_at + 3 + name.len();
            let mut p = after_name;
            if code[p..].starts_with('<') {
                p = matching(&code, p, '<', '>').unwrap_or(p);
            }
            let Some(paren) = code[p..].find('(').map(|k| p + k) else { continue };
            let Some(params_end) = matching(&code, paren, '(', ')') else { continue };
            let Some(brace) = code[params_end..].find('{').map(|k| params_end + k) else { continue };
            let Some(body_end) = matching(&code, brace, '{', '}') else { continue };
            out.push(Command {
                file: file.clone(),
                name,
                params: code[paren + 1..params_end - 1].to_string(),
                body: code[brace + 1..body_end - 1].to_string(),
            });
        }
    }
    out
}

fn words(s: &str) -> Vec<&str> {
    s.split(|c: char| !(c.is_alphanumeric() || c == '_')).filter(|t| !t.is_empty()).collect()
}

/// 5. web_tab/ の command のどれか 1 つが `opacity: f64`(か `Option<f64>`)を受け取り、本体でその値を使う(ページの濃さをフロントから渡す口)。
#[test]
fn issue1091_one_web_tab_command_takes_the_page_opacity() {
    let all = commands();
    assert!(all.len() >= 13, "the web_tab commands are read: {:?}", all.iter().map(|c| &c.name).collect::<Vec<_>>());
    let takes: Vec<&Command> = all
        .iter()
        .filter(|c| {
            c.params.split(',').any(|p| {
                let p: String = p.chars().filter(|ch| !ch.is_whitespace()).collect();
                p == "opacity:f64" || p == "opacity:Option<f64>"
            })
        })
        .collect();
    assert_eq!(
        takes.iter().map(|c| format!("{}::{}", c.file, c.name)).collect::<Vec<_>>().len(),
        1,
        "exactly one web_tab command takes `opacity: f64` (or `Option<f64>`): {:?}",
        takes.iter().map(|c| format!("{}::{}", c.file, c.name)).collect::<Vec<_>>()
    );
    let cmd = takes[0];
    assert!(words(&cmd.body).contains(&"opacity"), "{}: the body uses the opacity it takes", cmd.name);
}

/// 6. 子の Web ビューの濃さはネイティブのビューで変える(ページへスクリプトを入れない。NSView の alphaValue か CALayer の opacity)。
#[test]
fn issue1091_the_child_webview_opacity_is_set_on_the_native_view() {
    let sources = web_tab_sources();
    let holders: Vec<&str> = sources
        .iter()
        .filter(|(_, code)| code.contains("setAlphaValue") || code.contains("setOpacity"))
        .map(|(f, _)| f.as_str())
        .collect();
    assert!(!holders.is_empty(), "web_tab/ sets the native view's alpha (setAlphaValue / setOpacity)");
}
