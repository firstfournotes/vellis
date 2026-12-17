//! Issue #1051(要件104 の試用: 全モデルの週の棒が出ない)の受け入れテスト(Rust の側)— `/cost` の枠の行の読み方。
//! 正本= Issue #1051 の本文「直し方」・docs/requirements/req-104.md 契約3 の 4(形の違う行は枠ではない)。
//!
//! 今の Claude Code の `/cost` は、全モデルの行だけ `used` と `resets` の間に `· day N of 7` を挟む(2026-12-15 実機):
//! ```text
//! Current week (all models): 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)
//! Current week (Fable): 78% used · resets Dec 18 at 12am (Asia/Tokyo)
//! ```
//!
//! ## 直す仕様(テストが固定するもの)
//! - `NN% used` の後に `· <何か>` の区切りが 0 個以上あっても、`· resets <文>` の区切りを見つけて読む
//! - 挟まった区切り(`day 5 of 7` など)は使わない。`resets` の文に含めない(`Dec 18 at 12am (Asia/Tokyo)` だけ)
//! - それ以外の「形の違う行は枠ではない」の厳しさは今のまま: `· resets` が無い・`resets` の後が空・`resets` の後に空白が無い・
//!   `used` の直後が区切りでない(`usedX`・`used day 5 of 7`)・`resets` が区切りの頭でない(`· day 5 of 7 resets …`)・
//!   名前が `Current ` で始まらない・% が 0〜100 の外、はどれも枠でない
//!
//! ## 赤の源
//! `limit_of_line`(src-tauri/src/agents/cost.rs)が `NN% used` の直後に `· resets` が来る形しか読まないので、挟まった区切りの
//! ある行(全モデルの行)を捨てる。守り(区切りが 0 個の形・枠でない行)のテストは今も緑で、直した後も緑のままであることを見る。
//!
//! ## 判断の記録(test-writer 2026-12-15)
//! - 別のファイル(`acceptance_issue1051.rs`)にした(Issue ごとのファイル= acceptance_issue*.rs の流儀。acceptance_req104.rs の
//!   既存のテストは変えない)。fixture は `tests/fixtures/issue1051/cost-result.json`(req104 の fixture の 2 行を実物に差し替えたもの)
//! - `resets <文>` の後ろにさらに区切りが付く形(`· resets Dec 18 … · day 5 of 7`)は、実物に無く Issue も決めていないので固定しない
//! - 中身の空の区切り(`used ·  · resets …`)も固定しない(実物に無い)

use std::path::PathBuf;

use vellis_lib::agents::cost::{check_cost_json, limits_snapshot, parse_cost_limits, CostLimit, CostState, CostTrigger};
use vellis_lib::agents::usage::UsageState;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const ALL_MODELS: &str = "Current week (all models)";
const FABLE: &str = "Current week (Fable)";
const RESETS: &str = "Dec 18 at 12am (Asia/Tokyo)";

/// 2026-12-15 の実物の 2 行(Issue #1051 の本文)。
const REAL_TWO_LINES: &str = "Current week (all models): 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n\
                              Current week (Fable): 78% used · resets Dec 18 at 12am (Asia/Tokyo)\n";

const T0: u64 = 1_797_400_000_000;

fn limit(name: &str, used: f64, resets: &str) -> CostLimit {
    CostLimit { name: name.to_string(), used_percentage: used, resets: resets.to_string() }
}

fn fixture_json() -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/issue1051/cost-result.json");
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("cannot read {}: {e}", path.display()))
}

fn the_two_limits() -> Vec<CostLimit> {
    vec![limit(ALL_MODELS, 100.0, RESETS), limit(FABLE, 78.0, RESETS)]
}

// ---------------------------------------------------------------------------
// 実物の 2 行
// ---------------------------------------------------------------------------

/// 1. 実物の 2 行から 2 本: 全モデル 100%・Fable 78%。リセットの文に `day 5 of 7` を含めない。
#[test]
fn issue1051_the_real_two_lines_give_both_limits() {
    assert_eq!(parse_cost_limits(REAL_TWO_LINES), the_two_limits());
}

/// 2. 実物の 2 行を含む `/cost` の JSON(fixture)が検査を通り、内訳の行は枠にならず、2 本だけが出た順に読める。
#[test]
fn issue1051_the_real_cost_result_passes_the_check_and_gives_both_limits() {
    let text = check_cost_json(&fixture_json()).expect("the fixture is a /cost result without a model call");
    assert!(text.contains("100% used · day 5 of 7 · resets"), "the fixture carries the real all-models line");
    assert_eq!(parse_cost_limits(&text), the_two_limits());
}

/// 3. 取り終えた CostState の答え(`usage_limits` の JSON の `cost.limits`)にも全モデルの枠がある。TS が読む形そのまま。
#[test]
fn issue1051_the_usage_limits_answer_carries_the_all_models_limit() {
    let mut state = CostState::default();
    assert!(state.begin(CostTrigger::AgentsShown, true, T0));
    let text = check_cost_json(&fixture_json()).expect("the fixture passes the check");
    state.finish(Ok(text), T0 + 4_000);
    assert_eq!(state.snapshot().limits, the_two_limits());

    let answer = serde_json::to_value(limits_snapshot(&UsageState::default(), &state)).expect("UsageLimits serializes");
    assert_eq!(
        answer["cost"]["limits"],
        serde_json::json!([
            { "name": ALL_MODELS, "used_percentage": 100.0, "resets": RESETS },
            { "name": FABLE, "used_percentage": 78.0, "resets": RESETS },
        ])
    );
    assert_eq!(answer["seven_day"], serde_json::Value::Null, "the relay's week did not come on this Mac");
}

// ---------------------------------------------------------------------------
// 挟まった区切り
// ---------------------------------------------------------------------------

/// 4. 挟まった区切りが 1 つ: % と名前はそのまま、リセットの文は `resets ` の後ろだけ。
#[test]
fn issue1051_one_separator_between_used_and_resets_is_skipped() {
    let text = "Current week (all models): 67% used · day 3 of 7 · resets Dec 18 at 3:30pm (Asia/Tokyo)";
    assert_eq!(parse_cost_limits(text), vec![limit(ALL_MODELS, 67.0, "Dec 18 at 3:30pm (Asia/Tokyo)")]);
}

/// 5. 挟まった区切りが複数でも読む。小数の % も今までどおり。
#[test]
fn issue1051_several_separators_between_used_and_resets_are_skipped() {
    let text = "Current week (all models): 42.5% used · day 5 of 7 · ahead of pace · resets Dec 18 at 12am (Asia/Tokyo)";
    let limits = parse_cost_limits(text);
    assert_eq!(limits, vec![limit(ALL_MODELS, 42.5, RESETS)]);
    assert!(!limits[0].resets.contains("day") && !limits[0].resets.contains("pace"), "no separator in the reset words: {:?}", limits[0].resets);
}

/// 6. 区切りの挟まった行と挟まらない行が混ざっても、出た順のまま全部(セッションの行・モデルの行を含む)。
#[test]
fn issue1051_lines_with_and_without_separators_keep_their_order() {
    let text = "You are currently using your subscription to power your Claude Code usage\n\n\
                Current session: 12% used · resets 4pm (Asia/Tokyo)\n\
                Current week (all models): 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n\
                Current week (Fable): 78% used · resets Dec 18 at 12am (Asia/Tokyo)\n\
                Current week (Sonnet): 5% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n";
    assert_eq!(
        parse_cost_limits(text),
        vec![
            limit("Current session", 12.0, "4pm (Asia/Tokyo)"),
            limit(ALL_MODELS, 100.0, RESETS),
            limit(FABLE, 78.0, RESETS),
            limit("Current week (Sonnet)", 5.0, RESETS),
        ]
    );
}

/// 7. CRLF でも、挟まった区切りのある行のリセットの文の末尾に `\r` が残らない。
#[test]
fn issue1051_crlf_with_a_separator_leaves_no_carriage_return() {
    let text = "Current week (all models): 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\r\n\
                Current week (Fable): 78% used · resets Dec 18 at 12am (Asia/Tokyo)\r\n";
    assert_eq!(parse_cost_limits(text), the_two_limits());
}

// ---------------------------------------------------------------------------
// 守り: 今までの形と、枠でない行(契約3 の 4 の厳しさを、挟まった区切りの許容のほかはゆるめない)
// ---------------------------------------------------------------------------

/// 8. 区切りが 0 個の今までの形は変わらず読める。
#[test]
fn issue1051_the_form_without_separators_is_still_read() {
    let text = "Current week (all models): 67% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Fable): 18% used · resets Dec 11 at 12am (Asia/Tokyo)\n";
    assert_eq!(
        parse_cost_limits(text),
        vec![limit(ALL_MODELS, 67.0, "Dec 11 at 12am (Asia/Tokyo)"), limit(FABLE, 18.0, "Dec 11 at 12am (Asia/Tokyo)")]
    );
}

/// 9. 形の違う行は、区切りが挟まっていても枠ではない。
#[test]
fn issue1051_lines_of_another_form_are_still_not_limits() {
    for changed in [
        // `· resets` が無い
        "Current week (all models): 100% used · day 5 of 7",
        "Current week (all models): 100% used · day 5 of 7 · ahead of pace",
        // `resets` の後が空
        "Current week (all models): 100% used · day 5 of 7 · resets",
        "Current week (all models): 100% used · day 5 of 7 · resets   ",
        "Current week (all models): 100% used · resets",
        // `resets` の後に空白が無い
        "Current week (all models): 100% used · day 5 of 7 · resetsDec 18 at 12am (Asia/Tokyo)",
        // `used` の直後が区切りでない(ゴミ)
        "Current week (all models): 100% usedX · resets Dec 18 at 12am (Asia/Tokyo)",
        "Current week (all models): 100% usedX · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)",
        "Current week (all models): 100% used day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)",
        // `resets` が区切りの頭でない(区切りの中の言葉)
        "Current week (all models): 100% used · day 5 of 7 resets Dec 18 at 12am (Asia/Tokyo)",
        // % の形・名前の形が違う
        "Current week (all models): 100 percent used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)",
        "Current week (all models) 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)",
        "Weekly (all models): 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)",
        // 内訳の行
        "Last 24h · 9037 requests · 18 sessions",
        "Approximate · sessions on this machine only · shares overlap",
    ] {
        assert!(parse_cost_limits(changed).is_empty(), "not a limit line: {changed:?}");
    }
}

/// 10. 区切りが挟まっていても、範囲の外の %(100 を超える・負)は捨てる。0 と 100 は残す。
#[test]
fn issue1051_percentages_outside_0_to_100_are_dropped_with_separators_too() {
    let text = "Current week (all models): 101% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n\
                Current week (Fable): 100% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n\
                Current week (Sonnet): 0% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n\
                Current week (Haiku): -3% used · day 5 of 7 · resets Dec 18 at 12am (Asia/Tokyo)\n";
    assert_eq!(parse_cost_limits(text), vec![limit(FABLE, 100.0, RESETS), limit("Current week (Sonnet)", 0.0, RESETS)]);
}
