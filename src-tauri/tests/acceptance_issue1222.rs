//! Issue #1222(tmux の行の Copy Folder Path に双方向の制御文字などが入る・sanitize が落とさない見えない文字)の受け入れテスト — Rust 側。
//! ページの側(sanitize の双子)= `src/lib/untrusted-text.issue1222.acceptance.test.ts`。
//!
//! ## 仕様(正本= Issue #1222 と、その判断の記録のコメント 2026-12-25)
//! - A `copyable_path`(tmux の行の `path`= Copy Folder Path に渡る値)は、今の制御文字に加えて、`sanitize_untrusted_text` が落とす文字を
//!   含むパス(= 通すと変わるパス)で空文字を返す。文字を落とした文字列は返さない(実在しないパスになる)。落とさない文字だけのパス
//!   (日本語・空白・絵文字の ZWJ の並び・ペルシア語の ZWNJ など)はそのまま。手元の行(`build_rows`)と ssh の行
//!   (`build_remote_rows`)の両方。`folder`(表示)は変えない
//! - B `sanitize_untrusted_text` が落とす文字に U+2061〜U+2064・U+180E・タグ文字 U+E0000〜U+E007F を足す(TS の双子も同じ集合)。
//!   タグ文字は全部落とす(地域の旗の絵文字は黒い旗 U+1F3F4 になる)。joiner の残し方の規則は変えない
//! - Issue の 7(同じ見た目の 2 行の見分け)は、この件では扱わない
//!
//! ## fixture
//! - `fixtures/issue1222/untrusted-text-cases.json`: B の入力と期待(Rust と TS が同じものを読む)
//! - `fixtures/issue1048/untrusted-text-cases.json`: 今までの入力と期待(A で「落とす文字を含むパス」の例に使う)
//! - 集合の範囲そのもの(全符号位置)は `fixtures/issue1048/untrusted-text-classes.json` を acceptance_issue1048.rs と TS の双子が見る
//!
//! ## 赤の源(実装の前)
//! コンパイルは通る。`copyable_path` が制御文字しか見ない(`i1222_a_*` の「空」)・`sanitize_untrusted_text` が足した文字を残す
//! (`i1222_b_*`)。最初から緑の見張り= `i1222_a_a_path_sanitize_leaves_alone_is_kept`・`i1222_a_only_the_copied_folder_decides`。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::Value;
use vellis_lib::agents::table::sanitize_untrusted_text;
use vellis_lib::tmux::remote::{build_remote_rows, RemoteTmuxRead};
use vellis_lib::tmux::{build_rows, TmuxPaneInfo, TmuxSessionInfo, TmuxSessionRow};

const LOCAL_HOME: &str = "/Users/someone";
const REMOTE_HOME: &str = "/home/alice";

/// `(note, input, expected)` of a fixture of sanitize_untrusted_text.
fn cases(rel: &str) -> Vec<(String, String, String)> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(rel);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let json: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let cases: Vec<_> = json["cases"]
        .as_array()
        .expect("cases")
        .iter()
        .map(|c| {
            let field = |name: &str| c[name].as_str().unwrap_or_else(|| panic!("{name}")).to_string();
            (field("note"), field("input"), field("expected"))
        })
        .collect();
    assert!(cases.len() >= 20, "{rel} has its cases");
    cases
}

fn added_cases() -> Vec<(String, String, String)> {
    cases("issue1222/untrusted-text-cases.json")
}

/// The characters B adds.
fn added_characters() -> Vec<char> {
    let added: Vec<char> = ('\u{2061}'..='\u{2064}').chain(['\u{180E}']).chain('\u{E0000}'..='\u{E007F}').collect();
    assert_eq!(added.len(), 4 + 1 + 128);
    added
}

// ---------------------------------------------------------------------------
// tmux の行
// ---------------------------------------------------------------------------

fn session(path: &str) -> TmuxSessionInfo {
    TmuxSessionInfo { id: "$1".into(), name: "s".into(), path: PathBuf::from(path), attached: 0, activity: 100 }
}

fn pane(path: &str, active: bool) -> TmuxPaneInfo {
    TmuxPaneInfo { session_id: "$1".into(), current_path: PathBuf::from(path), title: "zsh".into(), active }
}

fn only_row(rows: Vec<TmuxSessionRow>) -> TmuxSessionRow {
    assert_eq!(rows.len(), 1, "the session keeps its row");
    rows.into_iter().next().expect("one row")
}

fn local_row(own: &str, panes: &[TmuxPaneInfo]) -> TmuxSessionRow {
    only_row(build_rows(&[session(own)], panes, None, Path::new(LOCAL_HOME), 200, true, &HashMap::new()))
}

fn remote_row(own: &str, panes: &[TmuxPaneInfo]) -> TmuxSessionRow {
    let read = RemoteTmuxRead {
        tmux_path: Some("/usr/bin/tmux".to_string()),
        home: Some(REMOTE_HOME.to_string()),
        sessions: vec![session(own)],
        panes: panes.to_vec(),
    };
    only_row(build_remote_rows(&read, REMOTE_HOME, true, 200, &HashMap::new()))
}

/// The row's `path` for a folder named `name`, for each way a row gets it:
/// this Mac's and an ssh machine's, from the front pane and (without a pane)
/// from the session's own folder. With the folder itself.
fn copied_paths(name: &str) -> Vec<(&'static str, String, String)> {
    let local = format!("{LOCAL_HOME}/w/{name}");
    let remote = format!("{REMOTE_HOME}/w/{name}");
    vec![
        ("local, front pane", local_row(LOCAL_HOME, &[pane(&local, true)]).path, local.clone()),
        ("local, no pane", local_row(&local, &[]).path, local),
        ("ssh, front pane", remote_row(REMOTE_HOME, &[pane(&remote, true)]).path, remote.clone()),
        ("ssh, no pane", remote_row(&remote, &[]).path, remote),
    ]
}

fn assert_not_copied(note: &str, name: &str) {
    for (row, path, folder) in copied_paths(name) {
        assert_eq!(path, "", "{note} ({row}): {folder:?} is not handed to Copy Folder Path, not even without the character");
    }
}

fn assert_copied_as_it_is(note: &str, name: &str) {
    for (row, path, folder) in copied_paths(name) {
        assert_eq!(path, folder, "{note} ({row}): the folder is handed to Copy Folder Path as tmux gave it");
    }
}

// ---------------------------------------------------------------------------
// A: sanitize_untrusted_text が落とす文字を含むパスは空
// ---------------------------------------------------------------------------

#[test]
fn i1222_a_a_direction_character_empties_the_path() {
    let marks = ['\u{061C}', '\u{200E}', '\u{200F}'].into_iter().chain('\u{202A}'..='\u{202E}').chain('\u{2066}'..='\u{2069}');
    for c in marks {
        assert_not_copied(&format!("U+{:04X}", c as u32), &format!("資料{c}fdp.exe"));
    }
}

#[test]
fn i1222_a_a_zero_width_or_invisible_character_empties_the_path() {
    for c in ['\u{200B}', '\u{2060}', '\u{FEFF}', '\u{00AD}', '\u{2028}', '\u{2029}'] {
        assert_not_copied(&format!("U+{:04X}", c as u32), &format!("議事録{c}2026"));
    }
}

#[test]
fn i1222_a_a_joiner_that_sanitize_drops_empties_the_path() {
    for name in ["東\u{200D}京", "日本\u{200C}語", "my\u{200D}repo", "\u{200D}repo", "repo\u{200C}", "👨\u{200D}\u{200D}👩"] {
        assert_not_copied("a joiner sanitize drops", name);
    }
}

#[test]
fn i1222_a_the_characters_added_by_b_empty_the_path() {
    for c in added_characters() {
        assert_not_copied(&format!("U+{:04X}", c as u32), &format!("日本{c}語"));
    }
    assert_not_copied("the flag of England (tag characters)", "旅行🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}");
}

#[test]
fn i1222_a_a_control_character_still_empties_the_path() {
    for name in ["資料\u{1B}[201~", "資料\r", "a\nb", "a\u{0}b", "a\u{7F}b", "a\u{9B}b"] {
        assert_not_copied("a control character", name);
    }
}

#[test]
fn i1222_a_a_character_in_a_parent_folder_empties_the_path_too() {
    assert_not_copied("in a folder above", "資\u{202E}料/2026/メモ");
}

#[test]
fn i1222_a_a_path_sanitize_leaves_alone_is_kept() {
    for name in [
        "notes",
        "my folder",
        "日本語の フォルダ",
        "全角\u{3000}空白",
        "か\u{3099}くふ\u{309A}", // NFD(濁点・半濁点が分かれた形)
        "家族👨\u{200D}👩\u{200D}👧",
        "旗🏳\u{FE0F}\u{200D}🌈",
        "می\u{200C}خواهم",
        "क्\u{200D}ष",
        "日本🇯🇵",
        "a'b\"c$(d)",
    ] {
        assert_copied_as_it_is("a name sanitize leaves alone", name);
    }
}

#[test]
fn i1222_a_every_fixture_case_is_copied_as_it_is_or_not_at_all() {
    let (mut kept, mut emptied) = (0, 0);
    for (note, input, expected) in cases("issue1048/untrusted-text-cases.json").into_iter().chain(added_cases()) {
        if input == expected {
            assert_copied_as_it_is(&note, &input);
            kept += 1;
        } else {
            assert_not_copied(&note, &input);
            emptied += 1;
        }
    }
    assert!(kept >= 10 && emptied >= 30, "both kinds are in the fixtures: {kept} kept, {emptied} emptied");
}

/// 見るのはコピーするフォルダ(前面のペインのもの)だけ。ほかのペイン・セッション自身のフォルダの文字では空にしない。
#[test]
fn i1222_a_only_the_copied_folder_decides() {
    let good = format!("{LOCAL_HOME}/w/日本語");
    let bad = format!("{LOCAL_HOME}/w/資\u{202E}料");
    let row = local_row(&bad, &[pane(&bad, false), pane(&good, true)]);
    assert_eq!(row.path, good);
}

/// 表示の `folder` は、パスを空にしても今までどおり出る(整えるのは画面の側= #1080・#1155)。
#[test]
fn i1222_a_the_shown_folder_is_not_changed() {
    let name = "資\u{202E}料";
    let local = local_row(&format!("{LOCAL_HOME}/w/{name}"), &[]);
    assert_eq!((local.path.as_str(), local.folder), ("", format!("~/w/{name}")));
    let remote = remote_row(&format!("{REMOTE_HOME}/w/{name}"), &[]);
    assert_eq!((remote.path.as_str(), remote.folder), ("", format!("w/{name}")));
}

// ---------------------------------------------------------------------------
// B: sanitize_untrusted_text が落とす文字の追加
// ---------------------------------------------------------------------------

#[test]
fn i1222_b_rust_sanitize_untrusted_text_gives_every_fixture_case() {
    for (note, input, expected) in added_cases() {
        let got = sanitize_untrusted_text(&input);
        assert_eq!(got, expected, "{note}: {input:?}");
        assert_eq!(sanitize_untrusted_text(&got), got, "{note}: sanitizing twice gives the same text");
    }
}

#[test]
fn i1222_b_each_added_character_is_dropped_at_the_start_middle_and_end() {
    for c in added_characters() {
        let cp = c as u32;
        assert_eq!(sanitize_untrusted_text(&format!("{c}日本{c}語{c}{c}")), "日本語", "U+{cp:04X} in a Japanese name");
        assert_eq!(sanitize_untrusted_text(&format!("na{c}me")), "name", "U+{cp:04X} in a Latin name");
        assert_eq!(sanitize_untrusted_text(&c.to_string()), "", "U+{cp:04X} alone");
    }
}
