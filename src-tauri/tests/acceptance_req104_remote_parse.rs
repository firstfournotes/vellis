//! 要件104 ステージ2(A7・AC-104-14 の 2)の受け入れテスト — リモートの集計の出力を読む純関数 `parse_usage_remote_output`。
//! 公開の形は acceptance_req104_remote_command.rs の先頭の「実装が持つべき公開インターフェース」(implementer はそれに従う)。
//!
//! ## 出力の文法(brief の決めたこと 3)
//! `__VELLIS_USAGE_BEGIN__` より前(rc ファイルの挨拶など)と `__VELLIS_USAGE_END__` より後は捨てる。間の行は次の 4 つだけ:
//! - `b <idx> <claude|codex> <model> <input> <cache_write_5m> <cache_write_1h> <cache_read> <output>`(idx < spec.count・数字は 10 進で
//!   9007199254740991 以下・同じ (idx, provider, model) は 1 回だけ・model は `-A-Za-z0-9._:/@+<>[]` の 1〜100 字)
//! - `s <claude|codex> <session>`(session は `-A-Za-z0-9_.:` の 1〜100 字・同じ組は 1 回だけ)
//! - `__VELLIS_USAGE_NO_TOOL__ <名前>` → NoTool(名前)・`__VELLIS_USAGE_TIMED_OUT__ <秒>` → TimedOut
//! - `z`(完了の印。/code-review の見直し 2: awk の END の最後・HOME が空の枝では sh が出す)。NO_TOOL・TIMED_OUT の印が無いときは、
//!   `z` が END の直前の最後の行に 1 回だけ無ければ全体を捨てる(awk が失敗したのを「0 件の成功」にしない)。行数の上限に `z` は数えない
//!
//! ほかの行(空の行も)・欄の数が違う・文字が決まりと違う行が 1 つでもあれば全体を捨てる(Unreadable。要件98 契約17)。印が欠けても Unreadable。
//! 上限: 出力全体 `REMOTE_OUTPUT_MAX_BYTES`(1 MiB)・BEGIN と END の間の行 `REMOTE_USAGE_MAX_LINES`(16384)。越えたら全体を捨てる。
//!
//! ## 赤の源
//! `vellis_lib::agents::usage_remote` が無いので、このバイナリはコンパイルで赤(ほかの統合テストのバイナリは巻き込まない)。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 数字の上限 9007199254740991(2^53 − 1)は JSON で TS に渡しても丸まらない最大(brief)。それを越えたら全体を捨てる。`+5`・`-1`・`1.5`・`1e3` も捨てる
//! - Unreadable の理由の文に出力の中身(会話が混ざった行)を入れない: `Debug` の文字に目印が出ないことを見る
//! - TIMED_OUT の前に b の行が来ても(見張りが止める前に出た分)、部分的に使わず TimedOut
//! - NO_TOOL の名前はコマンドが確かめる 7 つ(awk・find・grep・sort・head・pgrep・tr)のどれかだけ。ほかの文字は Unreadable(会話を名前として運ばせない)
//! - 行は切り詰めない(前後の空白・タブ・CR があれば形の違う行)。印の行も完全一致
//!
//! ## /code-review の見直し 2 の 2(test-writer 2026-12-14)
//! - 行数超過: コマンドの `head -n 16385` は 16385 行目までしか残さないので、b・s が 16385 行を越えると `z` が切り落とされ、BEGIN と END の間は
//!   「b・s が 16385 行・最後が `z` でない」形になる。このときの Unreadable の理由は「完了の印が無い」でなく行数超過の文(16385 行 + `z` のときと同じ
//!   固定の文)。16384 行で `z` が無いのは行数超過ではない(完了の印の文)
//! - 比べる文は、読み手が行数超過で返す文を 16385 行 + `z`(今までの行数超過のテスト 12 の形)から取る(文そのものは固定しない)

use vellis_lib::agents::usage_log::{Provider, TokenCounts};
use vellis_lib::agents::usage_remote::{
    parse_usage_remote_output, RemoteUsage, RemoteUsageFailure, RemoteUsageRow, RemoteUsageSpec, REMOTE_USAGE_MAX_LINES,
};
use vellis_lib::agents::REMOTE_OUTPUT_MAX_BYTES;

const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;

/// 24h の spec(窓は 24 本)。
fn spec24() -> RemoteUsageSpec {
    RemoteUsageSpec { since_ms: 1_796_000_000_000 / HOUR * HOUR, bucket_ms: HOUR, count: 24, days: 3 }
}

fn spec7() -> RemoteUsageSpec {
    RemoteUsageSpec { since_ms: 1_795_900_000_000 / DAY * DAY, bucket_ms: DAY, count: 7, days: 9 }
}

/// 良い出力の形: 挨拶・BEGIN・行・完了の印 `z`・END。
fn wrap(lines: &[&str]) -> String {
    let mut with_z: Vec<&str> = lines.to_vec();
    with_z.push("z");
    wrap_without_z(&with_z)
}

/// 完了の印 `z` を足さずに BEGIN と END で囲む(`lines` をそのまま並べる)。
fn wrap_without_z(lines: &[&str]) -> String {
    let mut out = String::from("Last login: Mon Dec 14 09:00:00 on ttys001\nwelcome to the host\n__VELLIS_USAGE_BEGIN__\n");
    for line in lines {
        out.push_str(line);
        out.push('\n');
    }
    out.push_str("__VELLIS_USAGE_END__\n");
    out
}

fn tokens(input: u64, cache_write_5m: u64, cache_write_1h: u64, cache_read: u64, output: u64) -> TokenCounts {
    TokenCounts { input, cache_write_5m, cache_write_1h, cache_read, output }
}

fn row(index: u64, provider: Provider, model: &str, t: TokenCounts) -> RemoteUsageRow {
    RemoteUsageRow { index, provider, model: model.to_string(), tokens: t }
}

fn unreadable(stdout: &str, spec: &RemoteUsageSpec, why: &str) {
    match parse_usage_remote_output(stdout, spec) {
        Err(RemoteUsageFailure::Unreadable(reason)) => {
            assert!(!reason.contains("SECRET"), "{why}: the reason never repeats the output: {reason}");
        }
        other => panic!("{why}: the whole output is thrown away (Unreadable), got {other:?}"),
    }
}

const GOOD: [&str; 5] = [
    "b 0 claude claude-opus-5-5 1 2 3 4 5",
    "b 23 codex gpt-5.5-codex 400 0 0 600 50",
    "b 23 claude claude-opus-5-5[1m] 9007199254740991 0 0 0 0",
    "s claude 0a1b2c3d-4e5f-6789-abcd-ef0123456789",
    "s codex cx-sess-1",
];

// ---------------------------------------------------------------------------
// 良い出力
// ---------------------------------------------------------------------------

/// 1. 良い出力 → 行とセッション(出力の順のまま)。BEGIN の前の挨拶・END の後は捨てる。spec は読んだ時のもの。
#[test]
fn ac104_14_2_a_good_output_gives_rows_and_sessions() {
    let stdout = wrap(&GOOD) + "trailing noise after the end\n";
    let usage = parse_usage_remote_output(&stdout, &spec24()).expect("readable");
    assert_eq!(
        usage,
        RemoteUsage {
            spec: spec24(),
            rows: vec![
                row(0, Provider::Claude, "claude-opus-5-5", tokens(1, 2, 3, 4, 5)),
                row(23, Provider::Codex, "gpt-5.5-codex", tokens(400, 0, 0, 600, 50)),
                row(23, Provider::Claude, "claude-opus-5-5[1m]", tokens(9_007_199_254_740_991, 0, 0, 0, 0)),
            ],
            sessions: vec![
                (Provider::Claude, "0a1b2c3d-4e5f-6789-abcd-ef0123456789".to_string()),
                (Provider::Codex, "cx-sess-1".to_string()),
            ],
        }
    );
}

/// 2. 何も無い(記録が無い・HOME が無い)→ 空の結果。決まった文字の名前(`unknown`・`-`・`<synthetic>` に似た `<>`・`@`・`/`・`:`)は通る。
#[test]
fn ac104_14_2_empty_and_allowed_characters() {
    assert_eq!(
        parse_usage_remote_output(&wrap(&[]), &spec7()),
        Ok(RemoteUsage { spec: spec7(), rows: vec![], sessions: vec![] })
    );
    let usage = parse_usage_remote_output(
        &wrap(&[
            "b 6 claude unknown 1 0 0 0 0",
            "b 6 codex openai/gpt-5.5@2026:x+y<z> 1 0 0 0 0",
            "s claude -",
            "s codex a_b.c:d-e",
        ]),
        &spec7(),
    )
    .expect("readable");
    assert_eq!(usage.rows.len(), 2);
    assert_eq!(usage.rows[1].model, "openai/gpt-5.5@2026:x+y<z>");
    assert_eq!(usage.sessions, vec![(Provider::Claude, "-".to_string()), (Provider::Codex, "a_b.c:d-e".to_string())]);
    let long_model = "m".repeat(100);
    let long_session = "s".repeat(100);
    let usage = parse_usage_remote_output(
        &wrap(&[&format!("b 0 claude {long_model} 1 0 0 0 0"), &format!("s claude {long_session}")]),
        &spec7(),
    )
    .expect("100 characters are fine");
    assert_eq!(usage.rows[0].model, long_model);
}

/// 3. 道具が無い・見張りが止めた: それと分かる失敗(部分的に使わない)。この 2 つの印があるときは完了の印 `z` が無くてよい
///    (本体は道具が無ければ awk を動かさず、見張りが止めれば awk の END は出ない)。
#[test]
fn ac104_14_2_no_tool_and_timed_out_are_told_apart() {
    assert_eq!(
        parse_usage_remote_output(&wrap_without_z(&["__VELLIS_USAGE_NO_TOOL__ awk"]), &spec24()),
        Err(RemoteUsageFailure::NoTool("awk".to_string()))
    );
    assert_eq!(
        parse_usage_remote_output(&wrap_without_z(&["__VELLIS_USAGE_NO_TOOL__ pgrep"]), &spec24()),
        Err(RemoteUsageFailure::NoTool("pgrep".to_string()))
    );
    assert_eq!(
        parse_usage_remote_output(&wrap_without_z(&["__VELLIS_USAGE_TIMED_OUT__ 80"]), &spec24()),
        Err(RemoteUsageFailure::TimedOut)
    );
    assert_eq!(
        parse_usage_remote_output(
            &wrap_without_z(&["b 0 claude claude-opus-5-5 1 2 3 4 5", "s claude s-1", "__VELLIS_USAGE_TIMED_OUT__ 80"]),
            &spec24()
        ),
        Err(RemoteUsageFailure::TimedOut),
        "what came before the watchdog stopped it is not used"
    );
    // awk が終わったところで見張りも鳴った(z の後に TIMED_OUT): それでも TimedOut。
    assert_eq!(
        parse_usage_remote_output(&wrap_without_z(&["b 0 claude claude-opus-5-5 1 2 3 4 5", "z", "__VELLIS_USAGE_TIMED_OUT__ 80"]), &spec24()),
        Err(RemoteUsageFailure::TimedOut)
    );
}

// ---------------------------------------------------------------------------
// 形の違う出力は全体を捨てる
// ---------------------------------------------------------------------------

/// 4. 印が欠ける: END が無い(途中で切れた)・BEGIN が無い・どちらも無い・END が BEGIN より前。
#[test]
fn ac104_14_2_missing_marks_are_unreadable() {
    let full = wrap(&GOOD);
    unreadable(&full.replace("__VELLIS_USAGE_END__\n", ""), &spec24(), "no END");
    unreadable(&full.replace("__VELLIS_USAGE_BEGIN__\n", ""), &spec24(), "no BEGIN");
    unreadable("b 0 claude claude-opus-5-5 1 2 3 4 5\n", &spec24(), "no marks");
    unreadable("", &spec24(), "nothing at all");
    unreadable("__VELLIS_USAGE_END__\n__VELLIS_USAGE_BEGIN__\nb 0 claude m 1 1 1 1 1\n", &spec24(), "END before BEGIN");
}

/// 5. 知らない行・空の行・欄の数の違い・provider の違い。1 行でもあれば全体を捨てる(良い行があっても使わない)。
#[test]
fn ac104_14_2_unknown_lines_and_wrong_fields_are_unreadable() {
    let cases: &[(&str, &str)] = &[
        ("x 0 claude m 1 2 3 4 5", "an unknown kind of line"),
        ("", "an empty line"),
        ("hello from .bashrc", "a stray line between the marks"),
        ("b 0 claude claude-opus-5-5 1 2 3 4", "eight fields"),
        ("b 0 claude claude-opus-5-5 1 2 3 4 5 6", "ten fields"),
        ("b 0 gemini gemini-3 1 2 3 4 5", "an unknown provider"),
        ("b 0 Claude claude-opus-5-5 1 2 3 4 5", "the provider is lowercase"),
        ("s claude", "a session line without the id"),
        ("s claude a b", "a session line with two ids"),
        ("s openai s-1", "an unknown provider for a session"),
        ("b  0 claude claude-opus-5-5 1 2 3 4 5", "two spaces"),
        ("b 0 claude claude-opus-5-5 1 2 3 4 5 ", "a trailing space"),
        ("\tb 0 claude claude-opus-5-5 1 2 3 4 5", "a leading tab"),
        ("__VELLIS_USAGE_BEGIN__", "a second BEGIN"),
        ("__VELLIS_USAGE_NO_TOOL__", "no tool without a name"),
        ("__VELLIS_USAGE_TIMED_OUT__ soon", "timed out without the seconds"),
    ];
    for (bad, why) in cases {
        let mut lines: Vec<&str> = GOOD.to_vec();
        lines.insert(2, bad);
        unreadable(&wrap(&lines), &spec24(), why);
    }
}

/// 6. 数字: idx は 0〜count−1・10 進の数字だけ・9007199254740991 以下。
#[test]
fn ac104_14_2_numbers_out_of_range_are_unreadable() {
    let cases: &[(&str, &str)] = &[
        ("b 24 claude claude-opus-5-5 1 2 3 4 5", "idx = count (24h has 24 windows)"),
        ("b 99 claude claude-opus-5-5 1 2 3 4 5", "idx past the windows"),
        ("b -1 claude claude-opus-5-5 1 2 3 4 5", "a negative idx"),
        ("b 1.5 claude claude-opus-5-5 1 2 3 4 5", "a fractional idx"),
        ("b x claude claude-opus-5-5 1 2 3 4 5", "idx not a number"),
        ("b 0 claude claude-opus-5-5 9007199254740992 0 0 0 0", "input above 2^53 - 1"),
        ("b 0 claude claude-opus-5-5 0 0 0 0 99999999999999999999999", "output far too large"),
        ("b 0 claude claude-opus-5-5 -5 0 0 0 0", "a negative count"),
        ("b 0 claude claude-opus-5-5 +5 0 0 0 0", "a plus sign"),
        ("b 0 claude claude-opus-5-5 1.0 0 0 0 0", "a fractional count"),
        ("b 0 claude claude-opus-5-5 1e3 0 0 0 0", "an exponent"),
        ("b 0 claude claude-opus-5-5 0x10 0 0 0 0", "hexadecimal"),
    ];
    for (bad, why) in cases {
        unreadable(&wrap(&[bad]), &spec24(), why);
    }
    // 7d の spec では idx 6 まで・7 は外。
    assert!(parse_usage_remote_output(&wrap(&["b 6 claude m 1 0 0 0 0"]), &spec7()).is_ok());
    unreadable(&wrap(&["b 7 claude m 1 0 0 0 0"]), &spec7(), "idx = count (7d has 7 windows)");
}

/// 7. 重複: 同じ (idx, provider, model) の b・同じ (provider, session) の s は全体を捨てる。provider か idx が違えば別。
#[test]
fn ac104_14_2_repeated_keys_are_unreadable() {
    unreadable(&wrap(&["b 1 claude m 1 0 0 0 0", "b 1 claude m 2 0 0 0 0"]), &spec24(), "the same row twice");
    unreadable(&wrap(&["s claude s-1", "s claude s-1"]), &spec24(), "the same session twice");
    let usage = parse_usage_remote_output(
        &wrap(&["b 1 claude m 1 0 0 0 0", "b 1 codex m 1 0 0 0 0", "b 2 claude m 1 0 0 0 0", "s claude s-1", "s codex s-1"]),
        &spec24(),
    )
    .expect("different keys are fine");
    assert_eq!((usage.rows.len(), usage.sessions.len()), (3, 2));
}

/// 8. 文字の決まり: model・session に決まりの外の文字(会話が混ざった・制御文字・引用符・空白の代わりの記号)や 101 字以上があれば全体を捨てる。
///    理由の文に会話の目印は出ない。
#[test]
fn ac104_14_2_names_with_other_characters_are_unreadable() {
    let long_model = format!("b 0 claude {} 1 0 0 0 0", "m".repeat(101));
    let long_session = format!("s claude {}", "s".repeat(101));
    let cases: Vec<(String, &str)> = vec![
        ("b 0 claude SECRET-CONVERSATION-TEXT:\"hello\" 1 0 0 0 0".to_string(), "a quote in the model"),
        ("b 0 claude SECRET{\"text\":1} 1 0 0 0 0".to_string(), "braces in the model"),
        ("b 0 claude claude,opus 1 0 0 0 0".to_string(), "a comma in the model"),
        ("b 0 claude SECRET\u{1b}[31m 1 0 0 0 0".to_string(), "an escape in the model"),
        ("b 0 claude クロード 1 0 0 0 0".to_string(), "non-ASCII in the model"),
        ("b 0 claude claude;rm 1 0 0 0 0".to_string(), "a semicolon in the model"),
        (long_model, "a model of 101 characters"),
        ("s claude SECRET/CONVERSATION".to_string(), "a slash in the session"),
        ("s claude SECRET<x>".to_string(), "angle brackets in the session"),
        ("s claude 秘密".to_string(), "non-ASCII in the session"),
        ("s claude a@b".to_string(), "an at sign in the session"),
        (long_session, "a session of 101 characters"),
        ("__VELLIS_USAGE_NO_TOOL__ SECRET-CONVERSATION-TEXT;x".to_string(), "a tool name with other characters"),
    ];
    for (bad, why) in &cases {
        unreadable(&wrap(&["b 0 claude claude-opus-5-5 1 2 3 4 5", bad.as_str()]), &spec24(), why);
    }
}

/// 9. 上限: BEGIN と END の間の b・s の行が 16384 行までは読み(完了の印 `z` は数えない)、16385 行(コマンドの head が残す 1 行多い分)で
///    全体を捨てる。出力全体が 1 MiB を越えたら捨てる。
#[test]
fn ac104_14_2_too_many_lines_or_bytes_are_unreadable() {
    let sessions: Vec<String> = (0..=REMOTE_USAGE_MAX_LINES).map(|i| format!("s claude s{i}")).collect();
    let at_limit: Vec<&str> = sessions[..REMOTE_USAGE_MAX_LINES].iter().map(String::as_str).collect();
    let usage = parse_usage_remote_output(&wrap(&at_limit), &spec24()).expect("16384 lines are read");
    assert_eq!(usage.sessions.len(), REMOTE_USAGE_MAX_LINES);
    let over: Vec<&str> = sessions.iter().map(String::as_str).collect();
    unreadable(&wrap(&over), &spec24(), "16385 lines");

    let greeting = "x".repeat(REMOTE_OUTPUT_MAX_BYTES);
    let big = format!("{greeting}\n{}", wrap(&["s claude s-1"]));
    assert!(big.len() > REMOTE_OUTPUT_MAX_BYTES);
    unreadable(&big, &spec24(), "more than 1 MiB in all");
}

// ---------------------------------------------------------------------------
// 完了の印 `z`(/code-review の見直し 2)
// ---------------------------------------------------------------------------

/// 10. `z` が無い(awk が失敗して END だけ出た・BEGIN と END だけの 0 件も)→ 全体を捨てる。理由は ASCII の固定の文。
#[test]
fn ac104_14_2_without_the_done_mark_is_unreadable() {
    for (stdout, why) in [
        (wrap_without_z(&GOOD), "good lines but no z"),
        (wrap_without_z(&[]), "BEGIN and END only (awk failed before printing anything)"),
        (wrap_without_z(&["s claude s-1"]), "a session line but no z"),
    ] {
        match parse_usage_remote_output(&stdout, &spec24()) {
            Err(RemoteUsageFailure::Unreadable(reason)) => {
                assert!(reason.is_ascii() && !reason.is_empty(), "{why}: a fixed ASCII reason: {reason}");
            }
            other => panic!("{why}: a run that did not finish is not an empty success (Unreadable), got {other:?}"),
        }
    }
    // `z` があれば同じ行が読める(0 件も)。
    assert_eq!(parse_usage_remote_output(&wrap(&GOOD), &spec24()).map(|u| (u.rows.len(), u.sessions.len())), Ok((3, 2)));
    assert_eq!(parse_usage_remote_output(&wrap(&[]), &spec24()), Ok(RemoteUsage { spec: spec24(), rows: vec![], sessions: vec![] }));
}

/// 11. `z` は 1 回だけ・ほかの行より後ろ(END の直前)。2 つ・途中・最初・形の違う `z`・BEGIN の前や END の後にだけある → 全体を捨てる。
#[test]
fn ac104_14_2_the_done_mark_is_once_and_last() {
    let cases: Vec<(String, &str)> = vec![
        (wrap_without_z(&[GOOD[0], GOOD[1], GOOD[2], GOOD[3], GOOD[4], "z", "z"]), "z twice at the end"),
        (wrap_without_z(&[GOOD[0], "z", GOOD[1], GOOD[2], GOOD[3], GOOD[4], "z"]), "z in the middle and at the end"),
        (wrap_without_z(&[GOOD[0], GOOD[1], "z", GOOD[2], GOOD[3], GOOD[4]]), "z in the middle only"),
        (wrap_without_z(&["z", GOOD[0], GOOD[1], GOOD[2], GOOD[3], GOOD[4]]), "z first"),
        (wrap_without_z(&[GOOD[0], "z "]), "z with a trailing space"),
        (wrap_without_z(&[GOOD[0], "z 0"]), "z with a field"),
        (wrap_without_z(&[GOOD[0], "Z"]), "an uppercase Z"),
        (wrap_without_z(&[GOOD[0], "zz"]), "zz"),
        (format!("z\n{}", wrap_without_z(&GOOD)), "z only before BEGIN (a greeting)"),
        (format!("{}z\n", wrap_without_z(&GOOD)), "z only after END"),
    ];
    for (stdout, why) in &cases {
        unreadable(stdout, &spec24(), why);
    }
}

/// 12. 行の上限に `z` は数えない: b・s が 16384 行 + `z` は読める・b・s が 16385 行 + `z` は捨てる(上の 9 と同じ境を `z` つきで)。
#[test]
fn ac104_14_2_the_done_mark_is_not_counted_in_the_line_limit() {
    let sessions: Vec<String> = (0..=REMOTE_USAGE_MAX_LINES).map(|i| format!("s codex c{i}")).collect();
    let mut at_limit: Vec<&str> = sessions[..REMOTE_USAGE_MAX_LINES].iter().map(String::as_str).collect();
    at_limit.push("z");
    let usage = parse_usage_remote_output(&wrap_without_z(&at_limit), &spec7()).expect("16384 lines and the done mark are read");
    assert_eq!(usage.sessions.len(), REMOTE_USAGE_MAX_LINES);
    let mut over: Vec<&str> = sessions.iter().map(String::as_str).collect();
    over.push("z");
    unreadable(&wrap_without_z(&over), &spec7(), "16385 lines and the done mark");
}

// ---------------------------------------------------------------------------
// 行数超過の理由の文(/code-review の見直し 2 の 2)
// ---------------------------------------------------------------------------

fn reason_of(stdout: &str, spec: &RemoteUsageSpec, why: &str) -> String {
    match parse_usage_remote_output(stdout, spec) {
        Err(RemoteUsageFailure::Unreadable(reason)) => reason,
        other => panic!("{why}: Unreadable, got {other:?}"),
    }
}

/// 13. `head -n 16385` が `z` を切り落とした出力(b・s が 16385 行・最後が `z` でない)→ 理由は行数超過の文(完了の印の文ではない)。
///     16384 行 + `z` は読める。16384 行で `z` が無い → 完了の印の文(行数超過ではない)。
#[test]
fn ac104_14_2_lines_cut_by_head_are_told_as_too_many() {
    let sessions: Vec<String> = (0..=REMOTE_USAGE_MAX_LINES).map(|i| format!("s claude t{i}")).collect();
    let all: Vec<&str> = sessions.iter().map(String::as_str).collect();
    let at_limit: Vec<&str> = all[..REMOTE_USAGE_MAX_LINES].to_vec();
    assert_eq!(all.len(), REMOTE_USAGE_MAX_LINES + 1);

    // 今までの行数超過(16385 行 + z)の文 = 行数超過の固定の文。
    let too_many = reason_of(&wrap(&all), &spec24(), "16385 lines and the done mark");
    // 完了の印が無いときの文(行数の内)。
    let no_done_mark = reason_of(&wrap_without_z(&GOOD), &spec24(), "good lines but no z");
    assert_ne!(too_many, no_done_mark, "the two reasons are told apart");

    // head が z を切り落とした形: b・s が 16385 行で最後が z でない。
    let cut = reason_of(&wrap_without_z(&all), &spec24(), "16385 lines cut by head (no z)");
    assert_eq!(cut, too_many, "the output was cut for having too many lines, not a run that did not finish");
    assert!(cut.is_ascii() && !cut.contains("SECRET"));

    // b の行が混ざっても同じ(b・s の行の数で決まる)。
    let mut mixed: Vec<String> = (0..24).map(|i| format!("b {i} claude m{i} 1 0 0 0 0")).collect();
    mixed.extend((0..=(REMOTE_USAGE_MAX_LINES - 24)).map(|i| format!("s codex u{i}")));
    let mixed: Vec<&str> = mixed.iter().map(String::as_str).collect();
    assert_eq!(mixed.len(), REMOTE_USAGE_MAX_LINES + 1);
    assert_eq!(reason_of(&wrap_without_z(&mixed), &spec24(), "b and s lines, 16385 in all, no z"), too_many);

    // 16384 行 + z は読める。
    let usage = parse_usage_remote_output(&wrap(&at_limit), &spec24()).expect("16384 lines and the done mark are read");
    assert_eq!(usage.sessions.len(), REMOTE_USAGE_MAX_LINES);

    // 16384 行で z が無い: 行数超過ではない(完了の印の文)。
    let short = reason_of(&wrap_without_z(&at_limit), &spec24(), "16384 lines and no z");
    assert_eq!(short, no_done_mark, "16384 lines are within the limit: the run did not finish");
    assert_ne!(short, too_many);
}
