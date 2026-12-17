//! Issue #1048(窓のタイトル・ステータスバー・パネルの既定の名前が、root のフォルダ名を `sanitize_untrusted_text` に通さずに出す)の
//! 受け入れテスト — Rust 側。
//! 正本= GitHub Issue #1048 と、loop-item が推奨の案で決めた受け入れ基準 AC1〜AC7(下に写す)。
//! ページの側= `src/lib/untrusted-text.issue1048.acceptance.test.ts`(AC3 の TS の双子)・
//! `src/lib/layout/title-bar.issue1048.acceptance.test.ts`(AC3 の windowTitleFor)・`src/components/StatusBar.issue1048.wiring.test.ts`(AC4)。
//!
//! 起きていること: root のパスの最後の名前が、制御文字・向きを変える文字(U+202E など)・見えない文字(U+200B など)を含むと、
//! 窓のタイトル(Window メニューも)・タイトルバーの帯・ステータスバー・パネルの既定の名前にそのまま出る。#1047 で Agents の行の
//! root.path を生にしたので、行から開く窓でも出うる。期待=表示にだけ sanitize を通す。照合と開くパスは生のまま。
//!
//! ## 受け入れ基準(正本。loop-item の決定 2026-12-14)
//! - AC1 `derive_window_title` は、最後の名前を `sanitize_untrusted_text` に通した値を返す。通した結果が空なら `vellis`。普通の名前・
//!   ssh の authority を出さない規則・末尾の `/`・`.` を残すことなど、今までの答えは変わらない
//! - AC2 窓のタイトルを付ける経路は derive_window_title を通るので、window_title_for_root(・window_title_with_ssh との組み合わせ)・
//!   title_after_root_change も sanitize 済みの名前になる(root そのものは生のまま渡す)
//! - AC3 TS の `windowTitleFor` は、Rust と同じ答え(sanitize 済み)を返す。TS に `sanitize_untrusted_text` の双子を作り、Rust と規則が
//!   食い違わないことを機械で見る(同じ fixture を Rust と TS の両方が読む)
//! - AC4 ステータスバーは root のパスを sanitize した文字を出し、ツールチップも sanitize した文字にする。windowState.root は変えない(TS 側)
//! - AC5 パネルの既定の名前 `default_tmux_session_name` は、今までの規則(制御文字・空白・`:`・`.` → `-`、両端の `-` を落とす、空なら
//!   `tmux`、使われている名前なら `-2`・`-3`…)を保ったうえで、向きを変える文字・見えない文字を落とす。`sanitize_tmux_session_name`
//!   そのもの(利用者が打った名前の検査にも使う)の答えは変えない
//! - AC6 照合と開くパスは生のまま: 窓の root(window_manager)・set_root に渡す root・Agents の行の root.path は sanitize しない
//! - AC7 普通の名前では、窓のタイトル・帯・ステータスバー・既定の名前が今までと同じ
//! - AC8(loop-item の追加 2026-12-14。root のホストは窓のタイトルの表示にだけ使われ、照合には使われていないことを loop-item が
//!   確かめた) ssh の root から取るホスト(Rust の `root_ssh_host`、TS の `rootSshHost`)は、host を `sanitize_untrusted_text`
//!   (TS は `sanitizeUntrustedText`)に通した値にする。長さで切らない(clean_host_label の SSH_HOST_MAX_CHARS の切り詰めは足さない)。
//!   通した結果が空なら None / null(タイトルに ssh の部分を付けない)。user・port を落とす規則・IPv6 の角括弧は今までどおり。
//!   window_ssh_host・window_title_for_root・windowSshHost・windowTitleWithSsh の組み合わせで、例 `ssh://ev\u{202E}il/srv/docs` →
//!   `docs — ssh: evil`。フォーカスのタブのホスト(focused)は今までどおり(すでに clean_host_label 済み)
//!
//! ## fixture(Rust と TS が同じものを読む= `tests/fixtures/issue1048/`)
//! - `untrusted-text-cases.json`: sanitize の入力と期待の組(今の Rust の `sanitize_untrusted_text` の規則= #1046)
//! - `untrusted-text-classes.json`: 文字の分類の範囲(dropped = 1 文字だけの文字列で落ちる文字、joinable = may_be_joined)。全符号位置で見る
//! - `window-title-cases.json`: root → 窓のタイトル(unchanged = 今までの答え、sanitized = 今回変わる答え)
//! - `root-ssh-host-cases.json`: AC8 の root → ホスト(hosts)と root → 窓のタイトル(titles。フォーカスのタブに ssh が無いとき)
//!
//! ## 赤の源(実装の前)
//! コンパイルは通る(今ある公開の関数だけを使う)。値で赤になる:
//! - `derive_window_title` が最後の名前を生のまま返す(AC1 の sanitized の組・AC2)
//! - `default_tmux_session_name` が見えない文字・向きを変える文字を残す(AC5)
//! - `root_ssh_host` がホストを生のまま返す(見えない文字だけのホストでも Some)(AC8)
//! 実装の前から緑(変えない振る舞いと Rust 側の規則の守り)= `i1048_ac3_rust_*`(fixture が Rust の今の規則と合っていることの確かめ)・
//! `i1048_ac1_unchanged_*`・`i1048_ac5_sanitize_tmux_session_name_is_unchanged`・`i1048_ac5_unchanged_*`・
//! `i1048_ac6_window_manager_*`・`i1048_ac6_commands_*`・`i1048_ac7_*` の 8 本。`i1048_ac6_title_after_root_change_*` は
//! 生の root で比べる所は今も通るが、出す名前が sanitize されていない(AC1 の未実装)ので赤。
//! AC8 で実装の前から緑= `i1048_ac8_unchanged_*`・`i1048_ac8_focused_host_is_passed_through_as_it_is`。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 最後の名前は「生のパスで最後の区切りの後ろ」を取ってから sanitize する(AC1 の「最後の名前を通す」)。そのため
//!   `/Users/x/abc/\u{200B}` は親の `abc` ではなく `vellis`(本当のフォルダの名前は見えない文字だけなので、別の名前を出さない)
//! - `default_tmux_session_name` の U+2028/U+2029(空白でもあり見えない文字でもある)は `-` になるか落ちるかを固定しない
//!   (結果に U+2028/U+2029 が無いことだけを見る)。joiner は `sanitize_untrusted_text` と同じ規則(ラテン文字の間は落ちる・絵文字の ZWJ は残る)
//! - AC6 は、窓の root を登録して読む `WindowManager` の往復と、`title_after_root_change` が生の root で比べること、窓の root を
//!   扱う command のソースが root に `sanitize_untrusted_text` をかけないこと、の 3 つで見た(#1047 の照合のテストはそちらが守る)

use std::path::PathBuf;

use serde_json::Value;
use tauri::test::MockRuntime;
use vellis_lib::agents::table::sanitize_untrusted_text;
use vellis_lib::terminal::ssh_host::{
    root_ssh_host, title_after_root_change, window_ssh_host, window_title_for_root, window_title_with_ssh, SshHost,
};
use vellis_lib::tmux::{default_tmux_session_name, sanitize_tmux_session_name};
use vellis_lib::window::manager::WindowManager;
use vellis_lib::window::title::derive_window_title;

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture(name: &str) -> Value {
    let path = manifest_dir().join("tests/fixtures/issue1048").join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

/// `(note, input, expected)` of `untrusted-text-cases.json`.
fn sanitize_cases() -> Vec<(String, String, String)> {
    fixture("untrusted-text-cases.json")["cases"]
        .as_array()
        .expect("cases")
        .iter()
        .map(|c| {
            (
                c["note"].as_str().expect("note").to_string(),
                c["input"].as_str().expect("input").to_string(),
                c["expected"].as_str().expect("expected").to_string(),
            )
        })
        .collect()
}

/// `(root, title)` of one group of `window-title-cases.json`.
fn title_cases(group: &str) -> Vec<(Option<String>, String)> {
    fixture("window-title-cases.json")[group]
        .as_array()
        .expect(group)
        .iter()
        .map(|c| (c["root"].as_str().map(str::to_string), c["title"].as_str().expect("title").to_string()))
        .collect()
}

/// The inclusive ranges of one class of `untrusted-text-classes.json`.
fn class_ranges(class: &str) -> Vec<(u32, u32)> {
    fixture("untrusted-text-classes.json")[class]
        .as_array()
        .expect(class)
        .iter()
        .map(|r| {
            let hex = |v: &Value| u32::from_str_radix(v.as_str().expect("hex"), 16).expect("hex");
            (hex(&r[0]), hex(&r[1]))
        })
        .collect()
}

fn in_ranges(ranges: &[(u32, u32)], c: u32) -> bool {
    ranges.iter().any(|&(lo, hi)| lo <= c && c <= hi)
}

/// The characters AC1・AC5 say are never shown: control characters, the
/// direction marks and the invisible marks of `sanitize_untrusted_text`.
fn is_never_shown(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{061C}'
                | '\u{200B}'
                | '\u{200E}'
                | '\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2066}'..='\u{2069}'
                | '\u{FEFF}'
                | '\u{00AD}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{2060}'
        )
}

// ---------------------------------------------------------------------------
// AC3(Rust の側): fixture が今の Rust の規則と合っている(TS の双子はこれと同じ fixture で見る)
// ---------------------------------------------------------------------------

#[test]
fn i1048_ac3_rust_sanitize_untrusted_text_gives_every_fixture_case() {
    let cases = sanitize_cases();
    assert!(cases.len() >= 30, "the fixture has its cases");
    for (note, input, expected) in cases {
        let got = sanitize_untrusted_text(&input);
        assert_eq!(got, expected, "{note}: {input:?}");
        assert_eq!(sanitize_untrusted_text(&got), got, "{note}: sanitizing twice gives the same text");
    }
}

#[test]
fn i1048_ac3_rust_character_classes_match_the_fixture_over_every_code_point() {
    let dropped = class_ranges("dropped");
    let joinable = class_ranges("joinable");
    let mut mismatches: Vec<String> = Vec::new();
    for cp in 0..=0x10FFFFu32 {
        let Some(c) = char::from_u32(cp) else { continue };
        let one = c.to_string();
        let alone = sanitize_untrusted_text(&one);
        if in_ranges(&dropped, cp) {
            if !alone.is_empty() {
                mismatches.push(format!("U+{cp:04X} should be dropped, got {alone:?}"));
            }
            continue;
        }
        if alone != one {
            mismatches.push(format!("U+{cp:04X} should stay, got {alone:?}"));
            continue;
        }
        let joined = sanitize_untrusted_text(&format!("{c}\u{200D}{c}"));
        let want = if in_ranges(&joinable, cp) { format!("{c}\u{200D}{c}") } else { format!("{c}{c}") };
        if joined != want {
            mismatches.push(format!("U+{cp:04X} joinable={} got {joined:?}", in_ranges(&joinable, cp)));
        }
        if mismatches.len() > 20 {
            break;
        }
    }
    assert!(mismatches.is_empty(), "the classes of the fixture differ from sanitize_untrusted_text: {mismatches:#?}");
}

// ---------------------------------------------------------------------------
// AC1: derive_window_title は最後の名前を sanitize する。空なら vellis
// ---------------------------------------------------------------------------

#[test]
fn i1048_ac1_window_title_is_the_sanitized_last_name() {
    let cases = title_cases("sanitized");
    assert!(!cases.is_empty());
    for (root, title) in cases {
        assert_eq!(derive_window_title(root.as_deref()), title, "derive_window_title({root:?})");
    }
}

#[test]
fn i1048_ac1_window_title_never_shows_control_direction_or_invisible_characters() {
    for (note, input, _) in sanitize_cases() {
        if input.contains('/') {
            continue;
        }
        for root in [format!("/Users/x/{input}"), format!("file:///Users/x/{input}/"), format!("ssh://mini/srv/{input}")] {
            let title = derive_window_title(Some(&root));
            assert!(!title.is_empty(), "{note}: {root:?}");
            assert!(!title.chars().any(is_never_shown), "{note}: {root:?} → {title:?}");
            assert_eq!(sanitize_untrusted_text(&title), title, "{note}: {root:?} → {title:?} is already sanitized");
        }
    }
}

#[test]
fn i1048_ac1_window_title_is_the_sanitized_name_or_vellis_for_every_fixture_case() {
    for (note, input, expected) in sanitize_cases() {
        if input.contains('/') {
            continue;
        }
        let want = if expected.is_empty() { "vellis".to_string() } else { expected.clone() };
        assert_eq!(derive_window_title(Some(&format!("/Users/x/{input}"))), want, "{note}: {input:?}");
    }
}

#[test]
fn i1048_ac1_unchanged_window_titles_stay() {
    let cases = title_cases("unchanged");
    assert!(cases.len() >= 10);
    for (root, title) in cases {
        assert_eq!(derive_window_title(root.as_deref()), title, "derive_window_title({root:?})");
    }
}

// ---------------------------------------------------------------------------
// AC2: 窓のタイトルを付ける経路も sanitize 済みの名前
// ---------------------------------------------------------------------------

fn host(name: &str) -> SshHost {
    SshHost { host: name.to_string(), user: None }
}

#[test]
fn i1048_ac2_window_title_for_root_uses_the_sanitized_name() {
    assert_eq!(window_title_for_root(Some("/Users/x/my\u{200B}repo"), None), "myrepo");
    assert_eq!(window_title_for_root(Some("file:///Users/x/ev\u{202E}il"), None), "evil");
    assert_eq!(window_title_for_root(Some("/Users/x/\u{200B}"), None), "vellis");
    assert_eq!(
        window_title_for_root(Some("/Users/x/my\u{200B}repo"), Some(&host("mini"))),
        "myrepo \u{2014} ssh: mini",
        "the focused tab's ssh part follows the sanitized name"
    );
    assert_eq!(
        window_title_for_root(Some("ssh://mini/home/a/my\u{200B}repo"), None),
        "myrepo \u{2014} ssh: mini",
        "an ssh root: the sanitized name, then the root's host"
    );
    assert_eq!(
        window_title_with_ssh(&derive_window_title(Some("/Users/x/a\u{7}b")), Some(&host("mini"))),
        "ab \u{2014} ssh: mini",
        "terminal_ssh_status's expression"
    );
}

#[test]
fn i1048_ac2_title_after_root_change_uses_the_sanitized_name() {
    assert_eq!(
        title_after_root_change(Some("/Users/x/old"), Some("/Users/x/my\u{200B}repo"), None, Some("old")),
        Some("myrepo".to_string())
    );
    assert_eq!(
        title_after_root_change(Some("/Users/x/old"), Some("/Users/x/ev\u{202E}il"), Some(&host("mini")), None),
        Some("evil \u{2014} ssh: mini".to_string())
    );
    assert_eq!(
        title_after_root_change(Some("/Users/x/old"), Some("/Users/x/my\u{200B}repo"), None, Some("myrepo")),
        None,
        "the title already names the new root (its shown name)"
    );
}

// ---------------------------------------------------------------------------
// AC5: パネルの既定の名前は、見えない文字・向きを変える文字を落とす
// ---------------------------------------------------------------------------

#[test]
fn i1048_ac5_default_name_drops_invisible_and_direction_characters() {
    assert_eq!(default_tmux_session_name("my\u{200B}repo", &[]), "myrepo");
    assert_eq!(default_tmux_session_name("\u{202E}abc", &[]), "abc");
    assert_eq!(default_tmux_session_name("ev\u{202E}il", &[]), "evil");
    assert_eq!(default_tmux_session_name("\u{2066}notes\u{2069}", &[]), "notes");
    assert_eq!(default_tmux_session_name("\u{FEFF}soft\u{00AD}hy\u{2060}phen", &[]), "softhyphen");
    assert_eq!(default_tmux_session_name("\u{200E}ltr\u{200F}rtl\u{061C}", &[]), "ltrrtl");
    assert_eq!(default_tmux_session_name("a\u{200D}b", &[]), "ab", "a joiner between Latin letters goes (sanitize_untrusted_text's rule)");
    assert_eq!(default_tmux_session_name("\u{6F22}\u{200D}\u{5B57}", &[]), "\u{6F22}\u{5B57}");
}

#[test]
fn i1048_ac5_default_name_falls_back_to_tmux_when_only_invisible_characters_are_left() {
    assert_eq!(default_tmux_session_name("\u{200B}", &[]), "tmux");
    assert_eq!(default_tmux_session_name("\u{202E}\u{2066}\u{200E}", &[]), "tmux");
    assert_eq!(default_tmux_session_name("\u{200B}", &["tmux"]), "tmux-2");
    assert_eq!(default_tmux_session_name("\u{200B}.\u{FEFF}", &["tmux", "tmux-2"]), "tmux-3");
}

#[test]
fn i1048_ac5_default_name_has_no_dash_at_the_ends_after_dropping() {
    assert_eq!(default_tmux_session_name("\u{200B}.abc", &[]), "abc");
    assert_eq!(default_tmux_session_name("abc:\u{202E}", &[]), "abc");
    assert_eq!(default_tmux_session_name("\u{200B}-abc-\u{FEFF}", &[]), "abc");
    assert_eq!(default_tmux_session_name("\u{202E} my notes \u{200B}", &[]), "my-notes");
}

#[test]
fn i1048_ac5_default_name_suffix_uses_the_dropped_name() {
    assert_eq!(default_tmux_session_name("my\u{200B}repo", &["myrepo"]), "myrepo-2");
    assert_eq!(default_tmux_session_name("my\u{200B}repo", &["myrepo", "myrepo-2"]), "myrepo-3");
    assert_eq!(default_tmux_session_name("my\u{200B}repo", &["my\u{200B}repo"]), "myrepo", "a raw name in use is not the shown one");
}

#[test]
fn i1048_ac5_default_name_shape_for_every_fixture_case() {
    for (note, input, _) in sanitize_cases() {
        let name = default_tmux_session_name(&input, &[]);
        assert!(!name.is_empty(), "{note}");
        assert!(!name.chars().any(is_never_shown), "{note}: {input:?} → {name:?}");
        assert!(!name.contains([':', '.']), "{note}: {input:?} → {name:?}");
        assert!(!name.chars().any(char::is_whitespace), "{note}: {input:?} → {name:?}");
        assert!(!name.starts_with('-') && !name.ends_with('-'), "{note}: {input:?} → {name:?}");
        assert_eq!(sanitize_untrusted_text(&name), name, "{note}: {input:?} → {name:?} is already sanitized");
    }
}

#[test]
fn i1048_ac5_unchanged_default_names_stay() {
    assert_eq!(default_tmux_session_name("tab\there", &[]), "tab-here");
    assert_eq!(default_tmux_session_name("ctl\u{7}x", &[]), "ctl-x");
    assert_eq!(default_tmux_session_name(".claude", &[]), "claude");
    assert_eq!(default_tmux_session_name("my notes", &[]), "my-notes");
    assert_eq!(default_tmux_session_name("coo:2", &[]), "coo-2");
    assert_eq!(default_tmux_session_name("", &[]), "tmux");
    assert_eq!(default_tmux_session_name("...", &["tmux", "tmux-2"]), "tmux-3");
    assert_eq!(default_tmux_session_name("product-vellis", &["product-vellis"]), "product-vellis-2");
    assert_eq!(default_tmux_session_name("\u{30CE}\u{30FC}\u{30C8}", &[]), "\u{30CE}\u{30FC}\u{30C8}");
    assert_eq!(default_tmux_session_name("\u{1F468}\u{200D}\u{1F469}", &[]), "\u{1F468}\u{200D}\u{1F469}", "an emoji ZWJ sequence stays");
}

#[test]
fn i1048_ac5_sanitize_tmux_session_name_is_unchanged() {
    // The check of a name the user typed keeps its answers (AC5).
    assert_eq!(sanitize_tmux_session_name("my\u{200B}repo"), Some("my\u{200B}repo".to_string()));
    assert_eq!(sanitize_tmux_session_name("\u{202E}abc"), Some("\u{202E}abc".to_string()));
    assert_eq!(sanitize_tmux_session_name("\u{200B}"), Some("\u{200B}".to_string()));
    assert_eq!(sanitize_tmux_session_name("tab\there"), Some("tab-here".to_string()));
    assert_eq!(sanitize_tmux_session_name(".claude"), Some("claude".to_string()));
    assert_eq!(sanitize_tmux_session_name("..."), None);
}

// ---------------------------------------------------------------------------
// AC6: 照合と開くパスは生のまま
// ---------------------------------------------------------------------------

#[test]
fn i1048_ac6_window_manager_keeps_the_raw_root() {
    let raw = "file:///Users/x/my\u{200B}repo/ev\u{202E}il";
    let mut wm: WindowManager<MockRuntime> = WindowManager::new();
    let label = wm.register_new_window(None, Some(raw.to_string()));
    let roots = wm.window_roots();
    let root = roots.iter().find(|w| w.label == label).expect("the window");
    assert_eq!(root.root.as_deref(), Some(raw), "the window's root is matched and opened with the raw path");
}

#[test]
fn i1048_ac6_title_after_root_change_compares_the_raw_roots() {
    // Two roots that only differ by an invisible character are two roots.
    assert_eq!(
        title_after_root_change(Some("/Users/x/myrepo"), Some("/Users/x/my\u{200B}repo"), None, Some("other")),
        Some("myrepo".to_string())
    );
    assert_eq!(title_after_root_change(Some("/Users/x/my\u{200B}repo"), Some("/Users/x/my\u{200B}repo"), None, Some("x")), None);
}

#[test]
fn i1048_ac6_commands_that_handle_a_window_root_do_not_sanitize_it() {
    // The sanitizing of a title lives in derive_window_title; the commands
    // pass the raw root on (to the window manager, set_root, the title).
    for rel in [
        "src/window/manager.rs",
        "src/window/for_root.rs",
        "src/commands/root.rs",
        "src/commands/window.rs",
        "src/commands/app.rs",
        "src/commands/terminal_ssh.rs",
        "src/ipc/handler.rs",
    ] {
        let path = manifest_dir().join(rel);
        let src = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        assert!(!src.contains("sanitize_untrusted_text"), "{rel}: a window's root stays raw (Issue #1048 AC6)");
    }
}

// ---------------------------------------------------------------------------
// AC7: 普通の名前は今までと同じ
// ---------------------------------------------------------------------------

#[test]
fn i1048_ac7_plain_names_are_unchanged_everywhere_in_rust() {
    for (root, name) in [
        ("/Users/x/product-vellis", "product-vellis"),
        ("file:///Users/x/my.notes/", "my.notes"),
        ("ssh://alice@mini:2222/home/alice/notes", "notes"),
    ] {
        assert_eq!(derive_window_title(Some(root)), name);
        assert_eq!(title_after_root_change(Some("/old"), Some(root), None, None), Some(name.to_string()));
    }
    assert_eq!(window_title_for_root(Some("/Users/x/product-vellis"), None), "product-vellis");
    assert_eq!(window_title_for_root(Some("ssh://alice@mini:2222/home/alice/notes"), None), "notes \u{2014} ssh: mini");
    assert_eq!(window_title_for_root(None, None), "vellis");
    assert_eq!(default_tmux_session_name("product-vellis", &[]), "product-vellis");
}

// ---------------------------------------------------------------------------
// AC8: ssh の root から取るホストも sanitize する(長さで切らない・空なら None)
// ---------------------------------------------------------------------------

/// `(group, root, host)` of `root-ssh-host-cases.json`'s hosts.
fn root_host_cases() -> Vec<(String, Option<String>, Option<String>)> {
    fixture("root-ssh-host-cases.json")["hosts"]
        .as_array()
        .expect("hosts")
        .iter()
        .map(|c| {
            (
                c["group"].as_str().expect("group").to_string(),
                c["root"].as_str().map(str::to_string),
                c["host"].as_str().map(str::to_string),
            )
        })
        .collect()
}

/// `(group, root, title)` of `root-ssh-host-cases.json`'s titles.
fn root_title_cases() -> Vec<(String, Option<String>, String)> {
    fixture("root-ssh-host-cases.json")["titles"]
        .as_array()
        .expect("titles")
        .iter()
        .map(|c| {
            (
                c["group"].as_str().expect("group").to_string(),
                c["root"].as_str().map(str::to_string),
                c["title"].as_str().expect("title").to_string(),
            )
        })
        .collect()
}

fn check_root_hosts(group: &str) {
    let cases: Vec<_> = root_host_cases().into_iter().filter(|(g, _, _)| g == group).collect();
    assert!(!cases.is_empty(), "the fixture has {group} cases");
    for (_, root, want) in cases {
        let want = want.map(|h| host(&h));
        assert_eq!(root_ssh_host(root.as_deref()), want, "root_ssh_host({root:?})");
        assert_eq!(window_ssh_host(root.as_deref(), None), want, "window_ssh_host({root:?}, None)");
    }
}

fn check_root_titles(group: &str) {
    let cases: Vec<_> = root_title_cases().into_iter().filter(|(g, _, _)| g == group).collect();
    assert!(!cases.is_empty(), "the fixture has {group} cases");
    for (_, root, want) in cases {
        assert_eq!(window_title_for_root(root.as_deref(), None), want, "window_title_for_root({root:?}, None)");
        assert_eq!(
            window_title_with_ssh(&derive_window_title(root.as_deref()), window_ssh_host(root.as_deref(), None).as_ref()),
            want,
            "terminal_ssh_status's expression for {root:?}"
        );
    }
}

#[test]
fn i1048_ac8_root_host_is_sanitized_and_none_when_nothing_is_left() {
    check_root_hosts("sanitized");
}

#[test]
fn i1048_ac8_window_title_names_the_sanitized_root_host() {
    assert_eq!(window_title_for_root(Some("ssh://ev\u{202E}il/srv/docs"), None), "docs \u{2014} ssh: evil");
    check_root_titles("sanitized");
}

#[test]
fn i1048_ac8_title_after_root_change_with_the_root_host_is_sanitized() {
    let root = "ssh://ev\u{202E}il/srv/docs";
    assert_eq!(
        title_after_root_change(Some("/Users/x/old"), Some(root), window_ssh_host(Some(root), None).as_ref(), Some("old")),
        Some("docs \u{2014} ssh: evil".to_string())
    );
}

#[test]
fn i1048_ac8_root_host_for_every_fixture_case() {
    for (note, input, expected) in sanitize_cases() {
        if input.contains(['/', '@', ':', '[', ']']) {
            continue;
        }
        let root = format!("ssh://{input}/srv/docs");
        let want = (!expected.is_empty()).then(|| host(&expected));
        assert_eq!(root_ssh_host(Some(&root)), want, "{note}: {root:?}");
        if let Some(h) = root_ssh_host(Some(&root)) {
            assert!(!h.host.chars().any(is_never_shown), "{note}: {root:?} → {:?}", h.host);
        }
    }
}

#[test]
fn i1048_ac8_unchanged_root_hosts_stay() {
    // user and port dropped, IPv6 in brackets, no cut at SSH_HOST_MAX_CHARS.
    check_root_hosts("unchanged");
    check_root_titles("unchanged");
}

#[test]
fn i1048_ac8_focused_host_is_passed_through_as_it_is() {
    // The focused tab's host is already clean_host_label's; window_ssh_host
    // gives it back as it is, before the root's.
    let focused = SshHost { host: "other".to_string(), user: Some("bob".to_string()) };
    assert_eq!(window_ssh_host(Some("ssh://ev\u{202E}il/srv/docs"), Some(&focused)), Some(focused.clone()));
    assert_eq!(window_ssh_host(Some("/Users/x/notes"), Some(&focused)), Some(focused.clone()));
    assert_eq!(window_title_for_root(Some("ssh://ev\u{202E}il/srv/docs"), Some(&focused)), "docs \u{2014} ssh: other");
}
