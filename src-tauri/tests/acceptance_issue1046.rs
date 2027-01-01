//! Issue #1046(信頼できない文字列の掃除で、見えない文字が残る)の受け入れテスト — Rust 側。
//! 正本= GitHub Issue #1046 と、オーケストレーターが推奨の案で決めた受け入れ基準 AC1〜AC4。
//!
//! 起きていること: `sanitize_untrusted_text`(src-tauri/src/agents/table.rs)は制御文字と文字の向きを変える文字を落とすが、
//! U+2028/2029・U+200B〜200D・U+FEFF・U+00AD を落とさない。警告・タイトル・名前・作業フォルダの表示に見えない文字が残り、
//! 別の名前に見せかけられうる。
//!
//! - AC1: 今までの文字(制御文字・向きを変える文字)に加え、U+200B・U+FEFF・U+00AD・U+2028・U+2029・U+2060 を、位置によらず
//!   いつも落とす(印に置き換えない・空白にもしない)
//! - AC2: U+200C(ZWNJ)と U+200D(ZWJ)は、先に AC1 と今までの文字を落とした文字列の上で、直前と直後の文字がどちらも
//!   「joiner を使う文字」(下の `JOINING_RANGES`)のときだけ残す。それ以外(先頭・末尾・並んだ joiner・前後のどちらかが
//!   それ以外の文字)は落とす。前後の 2 文字が同じ側である必要はない(どちらもこの集合に入っていればよい)。
//!   「joiner を使う文字」=
//!   - 絵文字の側: U+1F000–U+1FAFF、U+2600–U+27BF、U+2300–U+23FF、U+2B00–U+2BFF、U+FE0F、U+00A9、U+00AE、U+203C、
//!     U+2049、U+2122、U+2139、U+2194–U+2199、U+21A9–U+21AA、U+3030、U+303D、U+3297、U+3299
//!   - joiner を使う文字体系: アラビア文字(U+0600–U+06FF・U+0750–U+077F・U+0870–U+08FF・U+FB50–U+FDFF・U+FE70–U+FEFE)、
//!     シリア文字(U+0700–U+074F)、ンコ文字(U+07C0–U+07FF)、マンダ文字(U+0840–U+085F)、インド系の文字(U+0900–U+0DFF)、
//!     チベット文字(U+0F00–U+0FFF)、ミャンマー文字(U+1000–U+109F)、クメール文字(U+1780–U+17FF)、モンゴル文字(U+1800–U+18AF)
//! - AC3: 今までの振る舞いは変わらない(ふつうの文字・日本語・アクセント・絵文字・U+FE0F・NBSP はそのまま。制御文字と
//!   向きを変える文字は落ちる)。何度通しても同じ結果(冪等)
//! - AC4: 呼び出し元(`display_name` の名前と cwd の 2 つの経路・`clean_host_label`・`normalize_remote_hosts` の Err の文・
//!   `status_from_record` の Error の文・`status_from_session` の Unknown の文)を通しても見えない文字が落ちる。
//!   `normalize_remote_hosts` は、ほかの理由で受け付けられないホストに見えない文字を混ぜた形(`["ho\u{200b}st/x"]`。`/` で Err)で、
//!   Err の文が `"host/x"` を引用し U+200B を含まないことだけを見る(U+200B 入りのホストが Err になることは確かめない)
//!
//! **実装の前に赤になる理由**: 今の `sanitize_untrusted_text` は `is_control()`(Cc だけ)と向きを変える文字しか落とさない。
//! U+200B・U+FEFF・U+00AD・U+2060(Cf)、U+2028(Zl)・U+2029(Zp)、U+200C/U+200D(Cf)は残るので、AC1・AC2 の落とす例と
//! AC4 の呼び出し元の例が、見えない文字が残ったまま返って赤になる。AC2 の残す例と AC3 は今も緑(振る舞いを守るためのテスト)。
//! (2026-12-14 に AC2 を狭めた後: 前後が「ASCII でない・空白でない」で残していた実装に対し、集合の外の文字
//! 〔CJK・キリル・ハングル・ラテンのアクセント付き・U+034F・U+2061 など〕の間の joiner を落とす例が、joiner が残って赤になる)
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - オーケストレーターの決定(2026-12-14): #1046 ではホストの受け付け(`is_valid_host_target`)を変えない(非 ASCII のホストを
//!   受け付けないのは #1038 が扱う)。なので `normalize_remote_hosts` は `/` で Err になるホスト `"ho\u{200b}st/x"` の Err の文で見る
//! - 同じ関数で U+2028 の例(`"ho\u{2028}st"`。U+2028 は空白なので今も Err)も足した。今は Err の文に U+2028 が残るので赤
//! - 呼び出し元の追加は、組み立てが簡単な `status_from_record`(Error の msg)と `status_from_session`(Unknown の状態)の 2 件
//! - 冪等は、共通の確かめ(`assert_sanitized`)の中で、このファイルで `sanitize_untrusted_text` に通す入力の全部
//!   (落とす例・残す例・今までの例)で確かめる。AC3 の冪等のテストは、ほかのテストに出ない入力だけを見る
//! - AC2 の「空白」は `char::is_whitespace`。ASCII でない空白(U+3000・U+00A0)の隣の joiner も落ちることを確かめる
//!   (2026-12-14 の狭めた規則でも、空白は「joiner を使う文字」に入らないので、同じ期待のまま)
//! - 2026-12-14 確かめ(/security-review・/code-review)の指摘で AC2 を狭めた(オーケストレーターの決定)。前の規則は
//!   「前後が ASCII でない・空白でない・joiner でない なら残す」。理由: CJK・キリル・ハングルの間の joiner は見せかけに使える
//!   ("東\u{200d}京" が「東京」と見分けられない)。また U+034F や U+2061 を前後に置けば ASCII の間にも joiner を残せた
//! - 集合の範囲は、各範囲の両端の文字で残ること、両端のすぐ外の文字(集合・空白・制御文字・いつも落とす文字・向きを変える
//!   文字に入らないもの)で落ちることを確かめる(範囲の取り違えを見つけるため。test-writer の追加)
//! - 指定の落とす例に加え、"東\u{200d}😀"(片側だけの逆向き)・ヘブライ文字・タイ文字・ギリシャ文字の間を足した(集合の外の
//!   文字体系の例。test-writer の追加)

use vellis_lib::agents::claude_cli::{ClaudeSession, SessionKind, SessionStatus};
use vellis_lib::agents::program_status::{ProgramStatusRecord, RecordState};
use vellis_lib::agents::remote::normalize_remote_hosts;
use vellis_lib::agents::table::{display_name, sanitize_untrusted_text, status_from_record, status_from_session, RowStatus};
use vellis_lib::terminal::ssh_host::clean_host_label;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// 見えない文字を `\u{…}` で書いて、失敗の文で見えるようにする。
fn visible(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_ascii_graphic() || c == ' ' { c.to_string() } else { format!("\\u{{{:x}}}", c as u32) })
        .collect()
}

/// `once`(= `sanitize_untrusted_text(input)`)をもう一度通しても変わらないこと(AC3 の冪等)。
fn assert_idempotent(input: &str, once: &str) {
    let twice = sanitize_untrusted_text(once);
    assert_eq!(twice, once, "not idempotent for {}: {} then {}", visible(input), visible(once), visible(&twice));
}

/// 期待どおりに掃除され、その結果がもう一度通しても変わらないこと。
fn assert_sanitized(input: &str, expected: &str) {
    let got = sanitize_untrusted_text(input);
    assert_eq!(
        got,
        expected,
        "sanitize_untrusted_text({}) = {} (want {})",
        visible(input),
        visible(&got),
        visible(expected)
    );
    assert_idempotent(input, &got);
}

/// AC1 で落とす文字。
const ALWAYS_DROPPED: [char; 6] = ['\u{200B}', '\u{FEFF}', '\u{00AD}', '\u{2028}', '\u{2029}', '\u{2060}'];

/// AC1 の例(入力, 期待)。
const AC1_CASES: &[(&str, &str)] = &[
    ("ho\u{200b}st", "host"),
    ("\u{feff}name", "name"),
    ("pass\u{ad}word", "password"),
    ("a\u{2028}b\u{2029}c", "abc"),
    ("x\u{2060}y", "xy"),
];

/// AC2 の落とす例のうち、ASCII・先頭・末尾・並んだ joiner のもの(入力, 期待)。
const AC2_DROP_CASES: &[(&str, &str)] = &[
    ("a\u{200d}b", "ab"),
    ("ho\u{200c}st", "host"),
    ("\u{200d}abc", "abc"),
    ("abc\u{200d}", "abc"),
    ("x\u{200d}😀", "x😀"),
    ("😀\u{200d} x", "😀 x"),
    ("👨\u{200d}\u{200d}💻", "👨💻"),
];

/// AC2 の落とす例のうち、前後の一方か両方が「joiner を使う文字」の外のもの(入力, 期待)。
const AC2_DROP_OUTSIDE_SET_CASES: &[(&str, &str)] = &[
    ("東\u{200d}京", "東京"),
    ("日本\u{200c}語", "日本語"),
    ("а\u{200d}б", "аб"),
    ("한\u{200d}글", "한글"),
    ("ho\u{34f}\u{200d}\u{34f}st", "ho\u{34f}\u{34f}st"),
    // Issue #1222 で改めた(仕様の変更に合わせる): 前= U+2061 は残り joiner だけ落ちる("a\u{2061}\u{2061}b")・後= U+2061 も落ちる
    ("a\u{2061}\u{200d}\u{2061}b", "ab"),
    ("é\u{200d}é", "éé"),
    ("😀\u{200d}東", "😀東"),
    ("東\u{200d}😀", "東😀"),
    ("א\u{200d}ב", "אב"),
    ("ก\u{200d}ข", "กข"),
    ("α\u{200c}β", "αβ"),
];

/// AC2 の残す例(入力と同じ)。
const AC2_KEEP_CASES: &[&str] = &[
    "👨\u{200d}💻",
    "👩🏽\u{200d}💻",
    "🏳\u{fe0f}\u{200d}🌈",
    "👨\u{200d}👩\u{200d}👧",
    "क्\u{200d}ष",
    "می\u{200c}خواهم",
];

/// AC2 の残す例のうち、前後が別の側のもの(入力と同じ)。
const AC2_KEEP_MIXED_CASES: &[&str] = &["क\u{200d}😀", "😀\u{200d}ب", "ب\u{200c}क", "©\u{200d}ཀ"];

/// AC2 の「joiner を使う文字」(両端を含む範囲)。
const JOINING_RANGES: &[(u32, u32)] = &[
    // 絵文字の側
    (0x1F000, 0x1FAFF),
    (0x2600, 0x27BF),
    (0x2300, 0x23FF),
    (0x2B00, 0x2BFF),
    (0xFE0F, 0xFE0F),
    (0x00A9, 0x00A9),
    (0x00AE, 0x00AE),
    (0x203C, 0x203C),
    (0x2049, 0x2049),
    (0x2122, 0x2122),
    (0x2139, 0x2139),
    (0x2194, 0x2199),
    (0x21A9, 0x21AA),
    (0x3030, 0x3030),
    (0x303D, 0x303D),
    (0x3297, 0x3297),
    (0x3299, 0x3299),
    // アラビア文字
    (0x0600, 0x06FF),
    (0x0750, 0x077F),
    (0x0870, 0x08FF),
    (0xFB50, 0xFDFF),
    (0xFE70, 0xFEFE),
    // シリア文字・ンコ文字・マンダ文字
    (0x0700, 0x074F),
    (0x07C0, 0x07FF),
    (0x0840, 0x085F),
    // インド系の文字・チベット文字・ミャンマー文字・クメール文字・モンゴル文字
    (0x0900, 0x0DFF),
    (0x0F00, 0x0FFF),
    (0x1000, 0x109F),
    (0x1780, 0x17FF),
    (0x1800, 0x18AF),
];

fn in_joining_set(c: char) -> bool {
    let u = c as u32;
    JOINING_RANGES.iter().any(|&(lo, hi)| lo <= u && u <= hi)
}

/// 前後を見る前に、それ自体が落ちる(か空白で集合に入らない)文字。範囲のすぐ外の確かめから外す。
fn dropped_or_white_space(c: char) -> bool {
    let u = c as u32;
    c.is_control()
        || c.is_whitespace()
        || ALWAYS_DROPPED.contains(&c)
        || matches!(u, 0x200C..=0x200F | 0x061C | 0x202A..=0x202E | 0x2066..=0x2069)
}

/// AC2 の落とした文字をはさむ例(入力, 期待)。
const AC2_BETWEEN_CASES: &[(&str, &str)] = &[
    ("😀\u{200b}\u{200d}💻", "😀\u{200d}💻"),
    ("a\u{200b}\u{200d}💻", "a💻"),
];

/// AC3 のそのままの例。
const AC3_UNCHANGED: &[&str] = &[
    "plain text",
    "<b>bold</b>",
    "日本語のテキスト",
    "café",
    "cafe\u{301}",
    "😀🎉",
    "❤\u{fe0f}",
    "a\u{a0}b",
];

// ---------------------------------------------------------------------------
// AC1: いつも落とす文字
// ---------------------------------------------------------------------------

#[test]
fn issue1046_ac1_examples_drop_the_invisible_characters() {
    for (input, expected) in AC1_CASES {
        assert_sanitized(input, expected);
    }
}

#[test]
fn issue1046_ac1_each_character_is_dropped_at_the_start_middle_and_end() {
    for c in ALWAYS_DROPPED {
        assert_sanitized(&format!("{c}name"), "name");
        assert_sanitized(&format!("na{c}me"), "name");
        assert_sanitized(&format!("name{c}"), "name");
        assert_sanitized(&format!("{c}{c}na{c}{c}me{c}{c}"), "name");
        assert_sanitized(&c.to_string(), "");
    }
}

#[test]
fn issue1046_ac1_dropped_not_replaced_by_a_mark_or_a_space() {
    let input: String = ALWAYS_DROPPED.iter().map(|c| format!("x{c}")).collect::<String>() + "x";
    // 等しさで見るので、空白や置き換えの印(U+FFFD)が入れば赤になる
    assert_sanitized(&input, "xxxxxxx");
}

#[test]
fn issue1046_ac1_dropped_next_to_non_ascii_too() {
    // 位置によらず: 前後が絵文字や日本語でも落ちる(ZWJ のように残すことはない)
    for c in ALWAYS_DROPPED {
        assert_sanitized(&format!("😀{c}💻"), "😀💻");
        assert_sanitized(&format!("日本{c}語"), "日本語");
    }
}

// ---------------------------------------------------------------------------
// AC2: ZWNJ・ZWJ
// ---------------------------------------------------------------------------

#[test]
fn issue1046_ac2_joiners_next_to_ascii_or_at_the_edges_are_dropped() {
    for (input, expected) in AC2_DROP_CASES {
        assert_sanitized(input, expected);
    }
}

#[test]
fn issue1046_ac2_zwnj_follows_the_same_rule_as_zwj() {
    assert_sanitized("\u{200c}abc", "abc");
    assert_sanitized("abc\u{200c}", "abc");
    assert_sanitized("x\u{200c}😀", "x😀");
    assert_sanitized("😀\u{200c}\u{200c}💻", "😀💻");
    assert_sanitized("😀\u{200c}\u{200d}💻", "😀💻");
    assert_sanitized("\u{200c}", "");
    assert_sanitized("\u{200d}", "");
}

#[test]
fn issue1046_ac2_joiners_next_to_characters_outside_the_joining_set_are_dropped() {
    // CJK・キリル・ハングル・アクセント付きのラテン・U+034F・U+2061 など、集合の外の文字の隣の joiner は落とす
    // (U+034F 自体は落とさない。U+2061 は Issue #1222 から落とす)
    for (input, expected) in AC2_DROP_OUTSIDE_SET_CASES {
        assert_sanitized(input, expected);
    }
}

#[test]
fn issue1046_ac2_joining_set_ranges_keep_inside_and_drop_just_outside() {
    for &(lo, hi) in JOINING_RANGES {
        for u in [lo, hi] {
            let c = char::from_u32(u).expect("a range end is a char");
            for j in ['\u{200c}', '\u{200d}'] {
                let input = format!("{c}{j}{c}");
                assert_sanitized(&input, &input);
            }
        }
        for u in [lo - 1, hi + 1] {
            let c = char::from_u32(u).expect("next to a range end is a char");
            if in_joining_set(c) || dropped_or_white_space(c) {
                continue;
            }
            for j in ['\u{200c}', '\u{200d}'] {
                assert_sanitized(&format!("{c}{j}{c}"), &format!("{c}{c}"));
                assert_sanitized(&format!("😀{j}{c}"), &format!("😀{c}"));
            }
        }
    }
}

#[test]
fn issue1046_ac2_joiners_next_to_non_ascii_white_space_are_dropped() {
    // 空白= char::is_whitespace(ASCII でない空白も入る)。空白は「joiner を使う文字」に入らない
    assert_sanitized("😀\u{3000}\u{200d}💻", "😀\u{3000}💻");
    assert_sanitized("😀\u{200d}\u{3000}💻", "😀\u{3000}💻");
    assert_sanitized("😀\u{a0}\u{200d}💻", "😀\u{a0}💻");
    assert_sanitized("می\u{a0}\u{200c}خواهم", "می\u{a0}خواهم");
}

#[test]
fn issue1046_ac2_joiners_between_joining_characters_are_kept() {
    for input in AC2_KEEP_CASES {
        assert_sanitized(input, input);
    }
}

#[test]
fn issue1046_ac2_the_two_neighbours_may_be_on_different_sides_of_the_set() {
    for input in AC2_KEEP_MIXED_CASES {
        assert_sanitized(input, input);
    }
}

#[test]
fn issue1046_ac2_the_neighbours_are_looked_at_after_the_other_characters_are_dropped() {
    for (input, expected) in AC2_BETWEEN_CASES {
        assert_sanitized(input, expected);
    }
    // 今までの文字(制御文字・向きを変える文字)も先に落としてから前後を見る
    assert_sanitized("😀\u{202e}\u{200d}💻", "😀\u{200d}💻");
    assert_sanitized("😀\n\u{200d}💻", "😀\u{200d}💻");
    assert_sanitized("a\u{7}\u{200d}b", "ab");
    assert_sanitized("😀\u{200d}\u{2066}x", "😀x");
}

// ---------------------------------------------------------------------------
// AC3: 今までの振る舞い・冪等
// ---------------------------------------------------------------------------

#[test]
fn issue1046_ac3_ordinary_text_is_unchanged() {
    for input in AC3_UNCHANGED {
        assert_sanitized(input, input);
    }
}

#[test]
fn issue1046_ac3_control_and_direction_characters_are_still_dropped() {
    assert_sanitized("a\u{7}b\u{1b}[31mc\u{7f}d", "ab[31mcd");
    assert_sanitized("line1\nline2\r\tend", "line1line2end");
    assert_sanitized("evil\u{202e}gnp.exe", "evilgnp.exe");
    assert_sanitized("\u{200e}a\u{200f}b\u{61c}c\u{202a}d\u{202c}e\u{2066}f\u{2069}", "abcdef");
}

#[test]
fn issue1046_ac3_sanitizing_twice_gives_the_same_result() {
    // ほかのテストの入力の冪等は assert_sanitized の中で見ている。ここは、ほかに出ない入力
    // (落とすと joiner どうしが隣り合う形)だけを見る
    for input in ["\u{200d}\u{200b}\u{200d}", "👨\u{200d}\u{2028}\u{200d}💻"] {
        assert_idempotent(input, &sanitize_untrusted_text(input));
    }
}

// ---------------------------------------------------------------------------
// AC4: 呼び出し元
// ---------------------------------------------------------------------------

#[test]
fn issue1046_ac4_display_name_drops_invisible_characters_in_the_name() {
    assert_eq!(display_name(Some("ho\u{200b}st"), None), "host");
    assert_eq!(display_name(Some("\u{feff}my\u{2060} se\u{ad}ssion\u{2029}"), Some("/Users/someone/work/proj")), "my session");
}

#[test]
fn issue1046_ac4_display_name_drops_invisible_characters_in_the_cwd_folder() {
    assert_eq!(display_name(None, Some("/Users/someone/work/ho\u{200b}st")), "host");
    assert_eq!(display_name(None, Some("/Users/someone/work/ho\u{200d}st/")), "host");
}

#[test]
fn issue1046_ac4_display_name_keeps_emoji_zwj_sequences() {
    assert_eq!(display_name(Some("👨\u{200d}💻 dev"), None), "👨\u{200d}💻 dev");
    assert_eq!(display_name(Some("👨\u{200d}👩\u{200d}👧"), None), "👨\u{200d}👩\u{200d}👧");
    assert_eq!(display_name(None, Some("/Users/someone/work/👨\u{200d}💻")), "👨\u{200d}💻");
}

#[test]
fn issue1046_ac4_clean_host_label_drops_invisible_characters() {
    let got = clean_host_label("ho\u{200b}st\u{2028}");
    assert_eq!(got, "host", "clean_host_label -> {}", visible(&got));
}

#[test]
fn issue1046_ac4_normalize_remote_hosts_message_drops_a_zero_width_space() {
    // `/` があるので受け付けられない(U+200B のためではない)。その Err の文に U+200B が残らないことだけを見る
    let err = normalize_remote_hosts(&["ho\u{200b}st/x".to_string()]).expect_err("a `/` is not allowed in a host");
    assert!(err.contains("\"host/x\""), "the message quotes the host without the invisible character: {}", visible(&err));
    assert!(!err.contains('\u{200B}'), "no U+200B in the message: {}", visible(&err));
}

#[test]
fn issue1046_ac4_normalize_remote_hosts_message_drops_a_line_separator() {
    let err = normalize_remote_hosts(&["ho\u{2028}st".to_string()]).expect_err("U+2028 is white space: not a host");
    assert!(err.contains("\"host\""), "the message quotes the host without the invisible character: {}", visible(&err));
    assert!(!err.contains('\u{2028}'), "no U+2028 in the message: {}", visible(&err));
}

#[test]
fn issue1046_ac4_error_message_of_a_status_record_drops_invisible_characters() {
    let record = ProgramStatusRecord {
        id: None,
        state: RecordState::Error,
        kind: None,
        progress: None,
        app: Some("claude-code".into()),
        title: None,
        msg: Some("build\u{200b} fai\u{ad}led\u{2029}".into()),
        changed_at_ms: 1,
    };
    assert_eq!(status_from_record(&record, false), RowStatus::Error(Some("build failed".into())));
}

#[test]
fn issue1046_ac4_unknown_status_of_a_session_drops_invisible_characters() {
    let session = ClaudeSession {
        id: Some("id-x".into()),
        session_id: Some("sid-x".into()),
        pid: Some(4242),
        cwd: Some("/Users/someone/work/x".into()),
        kind: Some(SessionKind::Interactive),
        name: Some("x".into()),
        started_at_ms: Some(1),
        status: Some(SessionStatus::Unknown("\u{feff}sus\u{200c}pended\u{2060}".into())),
        waiting_for: None,
        state: None,
    };
    assert_eq!(status_from_session(&session, false), RowStatus::Unknown(Some("suspended".into())));
}
