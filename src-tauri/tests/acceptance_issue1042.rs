//! Issue #1042(設定のファイルの `agents.remoteHosts` を読み飛ばすときの警告に、ホストの文字列を `sanitize_untrusted_text` に通さずに
//! 入れている。警告の文が #1038 の「ASCII だけ」の理由に触れていない)の受け入れテスト — Rust 側。
//! 正本= GitHub Issue #1042 と、オーケストレーターが推奨の案で決めた受け入れ基準 AC1〜AC4。
//!
//! 警告は Machines のシート(`MachinesSheet.svelte` の `machines-warning`)とログに出る。設定のファイルは信頼しない入力なので、
//! 引用する文字列から、制御文字と、文字の向きを変える見えない文字(U+061C・U+200E・U+200F・U+202A〜U+202E・U+2066〜U+2069)を落とす。
//! `agents::remote::normalize_remote_hosts` のエラーと同じ扱い(`clip_for_warning(&sanitize_untrusted_text(..))`)にそろえる。
//!
//! 判定するもの:
//! - AC1: 形の悪いホスト(`is_valid_host_target` が偽)の警告に引用するホストは、制御文字と向きを変える文字を落とし、残りの文字を順に
//!   残したもの。80 文字を超える部分の切りと `...` は今のまま(**落とした後で**数える)
//! - AC2: 文字列でない要素の警告 `ignoring {item}` も、要素の JSON の表記を同じく落として 80 文字で切ったもの。`42` のような短い
//!   要素は今と同じ形
//! - AC3: 形の悪いホストの警告の文は、正確に
//!   `Settings file has errors; ignoring "{host}" in agents.remoteHosts (a host is written [user@]host[:port] using only ASCII characters, at most 255 characters, without spaces or wildcards)`。
//!   ホストが ASCII なら、警告は全体として ASCII
//! - AC4: 受け付けたホスト・重複の警告・警告の件数と順番は変わらない。非 ASCII のホストは、形の悪いものと同じ文言(名前だけ違う)
//! - 3 つの入口(`parse_remote_hosts`・`remote_hosts_of`・`read_remote_hosts`)が同じ結果
//!
//! ## implementer への契約(方法は縛らない)
//! - `settings::remote_hosts_of` の 2 つの警告(文字列でない要素・形の悪いホスト)で、引用する文字列を
//!   `clip_for_warning(&sanitize_untrusted_text(..))` と同じものにする(`clip_for_warning` 自体を変えるか、呼ぶ側で通すかは縛らない)
//! - 形の悪いホストの警告の文を AC3 のとおりにする。ほかの警告(配列でない・重複・JSON でない・オブジェクトでない・読めない)の文は変えない
//!
//! ## 実装の前に赤になるテストと、今も緑の守り(直す前のコードで、このファイルを流して確かめた)
//! **赤(理由=未実装)**: 9 件。
//! - サニタイズ不足: `issue1042_ac1_direction_marks_are_dropped_from_the_quoted_host`(今の `clip_for_warning` は制御文字しか
//!   落とさず、U+202E などが警告に残る。文の照合の前に「落とす文字が残っていない」を見るので、AC3 と独立に赤)・
//!   `issue1042_ac1_the_80_character_cut_counts_after_dropping`(U+202E を数に入れて切る)・
//!   `issue1042_ac2_an_element_that_is_not_a_string_is_quoted_without_direction_marks`・`issue1042_ac2_a_long_element_is_cut_after_80_characters`
//!   (`{item}` をそのまま入れるので、U+202E などが残り、長さも切られない。文は今のままなので AC3 と独立に赤)
//! - 今の警告の文(`using only ASCII characters` が無い): `issue1042_ac1_control_characters_are_dropped_from_the_quoted_host`(制御文字は
//!   今も落ちる)・`issue1042_ac3_the_warning_of_a_bad_shape_names_the_ascii_rule`・`issue1042_ac4_a_host_that_is_not_ascii_gets_the_same_wording`
//! - 両方: `issue1042_ac4_hosts_repeats_and_order_are_kept`・`issue1042_the_three_readers_agree`
//! **今も緑(守り)**: `issue1042_the_key_and_the_length_in_the_wording`・
//! `issue1042_ac2_short_elements_and_escaped_control_characters_read_as_before`・`issue1042_ac4_the_other_warnings_keep_their_wording`。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 期待は文字列で直接書いた(`clip_for_warning` は `pub(crate)` でテストから呼べない)。文言の写し(AC3 の文)をこのファイルに持つ。
//!   AC3 で文を正確に決めたため
//! - serde_json の表記は、文字列の中の U+0000〜U+001F を `\uXXXX` の 6 文字の ASCII に書き換える(U+007F・U+0085 と向きを変える文字は
//!   そのまま出す)。`\u0007` のような書き換え後の ASCII は、落とさずに残るのを期待にした(AC2 は「JSON の表記を通したもの」なので)
//! - 制御文字だけのホスト(`"\u{0007}"` など)は、落とすと空になり、警告は `ignoring ""` になる。空のホストの警告と同じ文になるが、
//!   AC1 のとおりの結果なので、それを期待にした

use vellis_lib::agents::table::sanitize_untrusted_text;
use vellis_lib::settings::{
    parse_remote_hosts, read_remote_hosts, remote_hosts_of, RemoteHostsSetting, MAX_REMOTE_HOST_LEN, REMOTE_HOSTS_KEY,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// AC3: 形の悪いホストの警告(`shown` = 落として切った後のホスト)。
fn bad_shape(shown: &str) -> String {
    format!(
        "Settings file has errors; ignoring \"{shown}\" in agents.remoteHosts (a host is written [user@]host[:port] using only ASCII characters, at most 255 characters, without spaces or wildcards)"
    )
}

/// 文字列でない要素の警告(今の文。`shown` = 落として切った後の JSON の表記)。
fn not_a_string(shown: &str) -> String {
    format!("Settings file has errors; ignoring {shown} in agents.remoteHosts (each host must be a string)")
}

/// 重複の警告(今の文)。
fn second(host: &str) -> String {
    format!("Settings file has errors; ignoring the second \"{host}\" in agents.remoteHosts")
}

/// `agents.remoteHosts` に `items` を持つ設定のテキスト。
fn settings_with(items: serde_json::Value) -> String {
    serde_json::json!({ "appearance.theme": "default", REMOTE_HOSTS_KEY: items }).to_string()
}

/// 1 要素だけの配列を読んで、受け付けたホストが無く、警告が 1 件であることを確かめ、その警告を返す。
fn only_warning_of(item: serde_json::Value) -> String {
    let read = parse_remote_hosts(&settings_with(serde_json::Value::Array(vec![item.clone()])));
    assert!(read.hosts.is_empty(), "{item:?} is not taken as a host: {:?}", read.hosts);
    assert_eq!(read.warnings.len(), 1, "{item:?} is dropped with one warning: {:?}", read.warnings);
    read.warnings[0].clone()
}

/// 落とす文字(制御文字・向きを変える文字)が 1 つも無いこと。
fn has_no_dropped_character(text: &str) -> bool {
    text.chars().all(|c| {
        !c.is_control()
            && !matches!(c, '\u{061C}' | '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
    })
}

fn strings(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

/// 定数の値(期待の文字列に書いた `agents.remoteHosts` と `255` の元)。
#[test]
fn issue1042_the_key_and_the_length_in_the_wording() {
    assert_eq!(REMOTE_HOSTS_KEY, "agents.remoteHosts");
    assert_eq!(MAX_REMOTE_HOST_LEN, 255);
    // sanitize_untrusted_text は、ここで使う落とし方そのもの(警告の期待はこれと同じ結果を文字列で書く)。
    assert_eq!(sanitize_untrusted_text("a\u{202E}b\u{0007}c"), "abc");
}

// ---------------------------------------------------------------------------
// AC1: 形の悪いホストの引用から、向きを変える文字と制御文字を落とす
// ---------------------------------------------------------------------------

/// AC1: 向きを変える文字(U+061C・U+200E・U+200F・U+202A〜U+202E・U+2066〜U+2069)は警告に残らず、残りの文字は順に残る。
#[test]
fn issue1042_ac1_direction_marks_are_dropped_from_the_quoted_host() {
    let cases: &[(&str, &str)] = &[
        ("ab\u{202E}cd", "abcd"),
        ("\u{2066}x\u{2069}", "x"),
        ("\u{061C}", ""),
        ("\u{200E}", ""),
        ("\u{200F}", ""),
        ("user@\u{202A}host\u{202C}:22", "user@host:22"),
        ("\u{202B}evil\u{202D}", "evil"),
        ("\u{2067}a\u{2068}b", "ab"),
        // 向きを変える文字のほかの非 ASCII(日本語)は落とさない。ゼロ幅スペース U+200B は落とす(#1046・2026-12-15 由谷の承認)
        ("自宅\u{202E}", "自宅"),
        ("ho\u{200B}st\u{200F}", "host"),
        (
            "a\u{202A}b\u{202B}c\u{202C}d\u{202D}e\u{202E}f\u{2066}g\u{2067}h\u{2068}i\u{2069}j\u{061C}k\u{200E}l\u{200F}m",
            "abcdefghijklm",
        ),
    ];
    for (host, shown) in cases {
        let warning = only_warning_of(serde_json::json!(host));
        assert!(has_no_dropped_character(&warning), "no direction mark is left in {warning:?}");
        assert_eq!(warning, bad_shape(shown), "the host {host:?} is quoted as {shown:?}");
    }
}

/// AC1: 制御文字(C0・DEL・C1)も警告に残らず、残りの文字は順に残る。向きを変える文字と混ざっていても同じ。
#[test]
fn issue1042_ac1_control_characters_are_dropped_from_the_quoted_host() {
    let cases: &[(&str, &str)] = &[
        ("\u{0007}", ""),
        ("\u{001b}[31m", "[31m"),
        ("\u{0085}", ""),
        ("bad\u{007f}host", "badhost"),
        ("a\u{0000}b\tc\nd\re", "abcde"),
        ("\u{001b}[31m\u{202E}red\u{001b}[0m", "[31mred[0m"),
        ("m\u{0007}n\u{001b}o\u{007f}p\u{0085}q\u{202E}r", "mnopqr"),
    ];
    for (host, shown) in cases {
        let warning = only_warning_of(serde_json::json!(host));
        assert_eq!(warning, bad_shape(shown), "the host {host:?} is quoted as {shown:?}");
        assert!(has_no_dropped_character(&warning), "no control character is left in {warning:?}");
    }
}

/// AC1: 80 文字を超える部分の切りと `...` は今のまま。数えるのは落とした後。
#[test]
fn issue1042_ac1_the_80_character_cut_counts_after_dropping() {
    // 落とすと 80 文字ちょうど → 切らない(`...` なし)
    let host = format!("{}{}", "\u{202E}".repeat(100), "h".repeat(80));
    assert_eq!(only_warning_of(serde_json::json!(host)), bad_shape(&"h".repeat(80)));

    // 落とすと 81 文字 → 80 文字と `...`
    let host = format!("{}{}{}", "h".repeat(40), "\u{2066}\u{0007}".repeat(50), "h".repeat(41));
    assert_eq!(only_warning_of(serde_json::json!(host)), bad_shape(&format!("{}...", "h".repeat(80))));

    // 落とすと空(向きを変える文字だけの長い文字列)
    let host = "\u{200F}".repeat(300);
    assert_eq!(only_warning_of(serde_json::json!(host)), bad_shape(""));

    // ASCII だけの長いホスト(255 文字超)は今のまま 80 文字と `...`
    let host = "h".repeat(MAX_REMOTE_HOST_LEN + 1);
    assert_eq!(only_warning_of(serde_json::json!(host)), bad_shape(&format!("{}...", "h".repeat(80))));

    // 非 ASCII の文字は 1 文字として数える(バイトでない)
    let host = format!("{}\u{202E}", "自".repeat(81));
    assert_eq!(only_warning_of(serde_json::json!(host)), bad_shape(&format!("{}...", "自".repeat(80))));
}

// ---------------------------------------------------------------------------
// AC2: 文字列でない要素の JSON の表記も同じく落として切る
// ---------------------------------------------------------------------------

/// AC2: 配列や object の中の文字列にある向きを変える文字は、`ignoring {item}` に残らない(serde_json はそのまま出すので、落とす)。
#[test]
fn issue1042_ac2_an_element_that_is_not_a_string_is_quoted_without_direction_marks() {
    let cases: Vec<(serde_json::Value, &str)> = vec![
        (serde_json::json!(["\u{202E}"]), r#"[""]"#),
        (serde_json::json!(["x\u{202E}y"]), r#"["xy"]"#),
        (serde_json::json!({ "k": "\u{2066}v\u{2069}" }), r#"{"k":"v"}"#),
        (serde_json::json!({ "\u{202E}key": 1 }), r#"{"key":1}"#),
        (serde_json::json!([["\u{061C}a\u{200E}b\u{200F}c"]]), r#"[["abc"]]"#),
        // U+007F と U+0085 は serde_json が書き換えずに出す制御文字。落とす(今も落ちる)
        (serde_json::json!(["a\u{0085}b\u{007f}c\u{202D}d"]), r#"["abcd"]"#),
    ];
    for (item, shown) in cases {
        let warning = only_warning_of(item.clone());
        assert_eq!(warning, not_a_string(shown), "the element {item} is quoted as {shown}");
        assert!(has_no_dropped_character(&warning), "no direction mark or control character is left in {warning:?}");
    }
}

/// AC2: 長い要素は、落とした後で 80 文字を超える部分を切って `...` を付ける。
#[test]
fn issue1042_ac2_a_long_element_is_cut_after_80_characters() {
    // `["abcd","abcd",…]`(30 個・211 文字)→ 先頭の 80 文字と `...`
    let item = serde_json::json!(vec!["abcd"; 30]);
    assert_eq!(item.to_string().chars().count(), 211, "fixture: the JSON of the element is long");
    let shown = format!("[{}\"a...", "\"abcd\",".repeat(11));
    assert_eq!(shown.chars().count(), 83, "fixture: 80 characters and ...");
    assert_eq!(only_warning_of(item), not_a_string(&shown));

    // 落とす前は長いが、落とすと短い要素は切らない
    let item = serde_json::json!(["\u{202E}".repeat(100)]);
    assert_eq!(only_warning_of(item), not_a_string(r#"[""]"#));

    // 長い数の配列
    let item = serde_json::json!((0..100).collect::<Vec<u32>>());
    let full = item.to_string();
    let shown = format!("{}...", &full[..80]);
    assert_eq!(&shown[..10], "[0,1,2,3,4", "fixture: the numbers in order");
    assert_eq!(only_warning_of(item), not_a_string(&shown));

    // 80 文字ちょうどの要素は切らない: `[` + `"` + 76 文字 + `"` + `]`
    let item = serde_json::json!(["h".repeat(76)]);
    assert_eq!(item.to_string().chars().count(), 80, "fixture: exactly 80 characters");
    assert_eq!(only_warning_of(item.clone()), not_a_string(&item.to_string()));
}

/// AC2(守り): `42` のような短い要素は今と同じ形。serde_json が `\uXXXX` に書き換えた制御文字(ASCII の 6 文字)はそのまま残る。
#[test]
fn issue1042_ac2_short_elements_and_escaped_control_characters_read_as_before() {
    let cases: Vec<(serde_json::Value, &str)> = vec![
        (serde_json::json!(42), "42"),
        (serde_json::json!(1.5), "1.5"),
        (serde_json::json!(true), "true"),
        (serde_json::json!(null), "null"),
        (serde_json::json!([]), "[]"),
        (serde_json::json!({}), "{}"),
        (serde_json::json!(["mac-mini"]), r#"["mac-mini"]"#),
        (serde_json::json!(["\u{0007}"]), r#"["\u0007"]"#),
        (serde_json::json!({ "a": "b\nc" }), r#"{"a":"b\nc"}"#),
    ];
    for (item, shown) in cases {
        assert_eq!(only_warning_of(item.clone()), not_a_string(shown), "the element {item} is quoted as {shown}");
    }
    // 今と同じ形の一例(文字列で)
    assert_eq!(
        only_warning_of(serde_json::json!(42)),
        "Settings file has errors; ignoring 42 in agents.remoteHosts (each host must be a string)"
    );
}

// ---------------------------------------------------------------------------
// AC3: 形の悪いホストの警告の文が、ASCII だけの理由に触れる
// ---------------------------------------------------------------------------

/// AC3: 文は正確に決めたとおり。ホストが ASCII なら、警告は全体として ASCII。
#[test]
fn issue1042_ac3_the_warning_of_a_bad_shape_names_the_ascii_rule() {
    assert_eq!(
        only_warning_of(serde_json::json!("bad host")),
        "Settings file has errors; ignoring \"bad host\" in agents.remoteHosts (a host is written [user@]host[:port] using only ASCII characters, at most 255 characters, without spaces or wildcards)"
    );
    let ascii_hosts = ["bad host", "a*b", "a?b", "!host", "", "user@", "@host", "host:0", "host:65536", "a/b", "user@host@x"];
    for host in ascii_hosts {
        let warning = only_warning_of(serde_json::json!(host));
        assert_eq!(warning, bad_shape(host), "the wording for {host:?}");
        assert!(warning.is_ascii(), "an ASCII host gives a plain ASCII warning: {warning}");
        assert!(warning.contains("using only ASCII characters"), "names the ASCII rule: {warning}");
    }
    // 長い ASCII のホストも ASCII の警告のまま
    let warning = only_warning_of(serde_json::json!("h".repeat(MAX_REMOTE_HOST_LEN + 1)));
    assert!(warning.is_ascii(), "{warning}");
}

// ---------------------------------------------------------------------------
// AC4: ホスト・重複・件数・順番は変わらない。非 ASCII は同じ文言
// ---------------------------------------------------------------------------

/// AC4: 受け付けたホスト・重複の警告・警告の件数と順番は変わらない(配列の順に 1 件ずつ)。
#[test]
fn issue1042_ac4_hosts_repeats_and_order_are_kept() {
    let items = serde_json::json!([
        "mac-mini",
        42,
        "ab\u{202E}cd",
        "nas",
        "mac-mini",
        "自宅",
        "\u{2066}x\u{2069}",
        ["\u{202E}"],
        "user@host:2222",
        "nas",
        "bad host"
    ]);
    let read = parse_remote_hosts(&settings_with(items));
    assert_eq!(read.hosts, strings(&["mac-mini", "nas", "user@host:2222"]), "the good ones, in the array's order");
    assert_eq!(
        read.warnings,
        vec![
            not_a_string("42"),
            bad_shape("abcd"),
            second("mac-mini"),
            bad_shape("自宅"),
            bad_shape("x"),
            not_a_string(r#"[""]"#),
            second("nas"),
            bad_shape("bad host"),
        ],
        "one warning for each dropped element, in the array's order"
    );
    for w in &read.warnings {
        assert!(has_no_dropped_character(w), "no direction mark or control character in {w:?}");
    }
}

/// AC4: 非 ASCII のホストは、形の悪いものと同じ文言(名前だけが違う)。
#[test]
fn issue1042_ac4_a_host_that_is_not_ascii_gets_the_same_wording() {
    for host in ["自宅", "user@自宅:2222", "ｈｏｓｔ", "café", "ユーザ@build", "host😀"] {
        let warning = only_warning_of(serde_json::json!(host));
        assert_eq!(warning, bad_shape(host), "the wording for {host:?}");
        assert_eq!(
            warning.replace(&format!("\"{host}\""), "\"bad host\""),
            only_warning_of(serde_json::json!("bad host")),
            "only the name differs from the warning for \"bad host\""
        );
    }
}

/// AC4(守り): ほかの警告(配列でない・JSON でない・オブジェクトでない)の文と件数は変わらない。キーが無ければ警告なし。
#[test]
fn issue1042_ac4_the_other_warnings_keep_their_wording() {
    let not_array = parse_remote_hosts(&serde_json::json!({ REMOTE_HOSTS_KEY: "mac-mini\u{202E}" }).to_string());
    assert_eq!(
        not_array,
        RemoteHostsSetting {
            hosts: vec![],
            warnings: strings(&[
                "Settings file has errors; ignoring agents.remoteHosts (the value must be an array of host names)"
            ]),
        }
    );
    assert_eq!(parse_remote_hosts(r#"{ "appearance.theme": "default" }"#), RemoteHostsSetting::default());
    let not_json = parse_remote_hosts("{ not json");
    assert!(not_json.hosts.is_empty());
    assert_eq!(not_json.warnings.len(), 1);
    let not_object = parse_remote_hosts("[1, 2]");
    assert!(not_object.hosts.is_empty());
    assert_eq!(
        not_object.warnings,
        strings(&["Settings file must be a JSON object; using no hosts for: agents.remoteHosts"])
    );
}

// ---------------------------------------------------------------------------
// 3 つの入口
// ---------------------------------------------------------------------------

/// `parse_remote_hosts`(テキスト)・`remote_hosts_of`(読んだ object)・`read_remote_hosts`(ファイル)が同じ結果。
#[test]
fn issue1042_the_three_readers_agree() {
    let items = serde_json::json!([
        "mac-mini",
        "ab\u{202E}cd",
        { "k": "\u{2066}v\u{2069}" },
        "\u{001b}[31m",
        "mac-mini",
        vec!["abcd"; 30],
        "自宅\u{200F}"
    ]);
    let text = settings_with(items);
    let read = parse_remote_hosts(&text);
    let expected = RemoteHostsSetting {
        hosts: strings(&["mac-mini"]),
        warnings: vec![
            bad_shape("abcd"),
            not_a_string(r#"{"k":"v"}"#),
            bad_shape("[31m"),
            second("mac-mini"),
            not_a_string(&format!("[{}\"a...", "\"abcd\",".repeat(11))),
            bad_shape("自宅"),
        ],
    };
    assert_eq!(read, expected, "parse_remote_hosts");

    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(remote_hosts_of(value.as_object().unwrap()), expected, "remote_hosts_of");

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings.json");
    std::fs::write(&path, &text).unwrap();
    assert_eq!(read_remote_hosts(&path), expected, "read_remote_hosts");
}
