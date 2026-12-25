//! Issue #1101(不具合): Usage の窓の料金表に `claude-opus-5-6` と `claude-sonnet-5-6` が無く、費用が「—」になって合計から外れる。
//! 受け入れテスト。正本= Issue #1101 の本文。料金表と集計の決まりは要件104 の追補a の A6(`acceptance_req104_usage.rs`)のまま。
//!
//! 判定するもの:
//! - 2 つのモデルの価格(USD / 100 万トークン。5.5 と同じ): 入力・キャッシュの書き(5 分)・キャッシュの読み・出力。1 時間の書きは入力 × 2
//! - `[1m]` と日付の接尾辞を外した名前で引けること・完全一致のままであること(前方一致にしない)
//! - 集計(`aggregate`)でモデルの行・合計・プロバイダ・日ごとに費用が入り、「価格の無いモデルがある」の印が立たないこと
//!
//! 赤の源(実装の前): `agents/pricing.rs` の `PRICES` に 2 つの名前が無い(`price_of` が `None`)。
//!
//! `PRICES_AS_OF` は改めない(ほかのモデルの価格の確かめ直しは、この件の外)。日付は `acceptance_req104_usage.rs` が見る。

use vellis_lib::agents::pricing::{price_of, ModelPrice};
use vellis_lib::agents::usage_log::{parse_claude_lines, UsageEvent};
use vellis_lib::agents::usage_report::{aggregate, EnvironmentFilter, ProviderFilter, UsagePeriod, UsageQuery};

const OPUS: ModelPrice = ModelPrice { input: 4.0, cache_write_5m: 5.0, cache_read: 0.20, output: 20.0 };
const SONNET: ModelPrice = ModelPrice { input: 2.0, cache_write_5m: 2.5, cache_read: 0.10, output: 10.0 };

const TOKYO: i32 = 9 * 3600;
const M: u64 = 1_000_000;

fn approx(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

/// 2026-12-22 12:00 (Asia/Tokyo)。
fn now() -> u64 {
    chrono::DateTime::parse_from_rfc3339("2026-12-22T03:00:00Z").unwrap().timestamp_millis() as u64
}

/// `now` の 1 時間前の返答 1 つ。トークンは [入力, 書き 5 分, 書き 1 時間, 読み, 出力]。
fn event(model: &str, [input, write_5m, write_1h, read, output]: [u64; 5]) -> UsageEvent {
    let line = serde_json::json!({
        "type": "assistant",
        "sessionId": "s",
        "timestamp": "2026-12-22T02:00:00Z",
        "requestId": format!("r-{model}"),
        "message": {
            "id": format!("m-{model}"),
            "model": model,
            "usage": {
                "input_tokens": input,
                "cache_creation_input_tokens": write_5m + write_1h,
                "cache_creation": { "ephemeral_5m_input_tokens": write_5m, "ephemeral_1h_input_tokens": write_1h },
                "cache_read_input_tokens": read,
                "output_tokens": output,
            },
        },
    });
    let mut events = parse_claude_lines(&format!("{line}\n"));
    assert_eq!(events.len(), 1, "{model}");
    events.remove(0)
}

/// 1. 2 つのモデルの価格。1 時間の書きは入力 × 2。
#[test]
fn issue1101_opus_and_sonnet_5_6_have_prices() {
    for (model, expected, write_1h) in [("claude-opus-5-6", OPUS, 8.0), ("claude-sonnet-5-6", SONNET, 4.0)] {
        let price = price_of(model).unwrap_or_else(|| panic!("{model} is in the table"));
        assert_eq!(price, expected, "{model}");
        assert!(approx(price.cache_write_1h(), write_1h), "{model}: the 1-hour write is twice the input");
    }
}

/// 2. `[1m]` と日付の接尾辞(両方付いたものも)を外して引ける。
#[test]
fn issue1101_the_suffixes_are_dropped() {
    for (model, expected) in [
        ("claude-opus-5-6[1m]", OPUS),
        ("claude-opus-5-6-20261221", OPUS),
        ("claude-opus-5-6-20261221[1m]", OPUS),
        ("claude-sonnet-5-6[1m]", SONNET),
        ("claude-sonnet-5-6-20261221", SONNET),
        ("claude-sonnet-5-6-20261221[1m]", SONNET),
    ] {
        assert_eq!(price_of(model), Some(expected), "{model}");
    }
}

/// 3. 完全一致のまま: 名前の後ろに続きのあるもの・途中までのものには価格が付かない。
#[test]
fn issue1101_names_still_match_exactly() {
    for base in ["claude-opus-5-6", "claude-sonnet-5-6"] {
        assert!(price_of(base).is_some(), "{base} is in the table");
        for unknown in [format!("{base}-foo"), format!("{base}0"), format!("{base}-2026"), format!("x-{base}")] {
            assert_eq!(price_of(&unknown), None, "{unknown} has no price");
        }
    }
}

/// 4. 集計: 5.6 のモデルの行に費用が出て、合計・Cache savings・プロバイダ・日ごとの費用に入る。印は立たない。
/// 100 万トークンずつ: Opus 5.6= 4 + 5 + 8 + 0.20 + 20 = 37.2・Sonnet 5.6= 2 + 2.5 + 4 + 0.10 + 10 = 18.6。Opus 5.5 は入力だけで 4。
#[test]
fn issue1101_the_report_counts_their_cost() {
    let events = [
        event("claude-opus-5-6[1m]", [M; 5]),
        event("claude-sonnet-5-6-20261221", [M; 5]),
        event("claude-opus-5-5", [M, 0, 0, 0, 0]),
    ];
    let query = UsageQuery { period: UsagePeriod::Days7, provider: ProviderFilter::All, environment: EnvironmentFilter::All };
    let report = aggregate(&events, &query, now(), TOKYO);

    for (model, expected) in [("claude-opus-5-6", 37.2), ("claude-sonnet-5-6", 18.6), ("claude-opus-5-5", 4.0)] {
        let row = report.models.iter().find(|m| m.model == model).unwrap_or_else(|| panic!("a row of {model}"));
        let cost = row.cost_usd.unwrap_or_else(|| panic!("{model}: the cost is shown, not —"));
        assert!(approx(cost, expected), "{model}: {cost}");
    }
    assert_eq!(report.models.len(), 3);

    assert!(approx(report.total.cost_usd, 59.8), "the total has them: {}", report.total.cost_usd);
    assert!(approx(report.total.cache_savings_usd, 5.7), "3.8 + 1.9: {}", report.total.cache_savings_usd);
    assert!(!report.unpriced_models, "every model has a price");

    let claude = report.providers.iter().find(|p| p.sessions > 0).expect("Claude's part");
    assert!(approx(claude.cost_usd, 59.8), "{}", claude.cost_usd);
    assert!(!claude.unpriced);

    let days: f64 = report.series.iter().map(|p| p.cost_usd).sum();
    assert!(approx(days, 59.8), "the daily costs have them: {days}");
}
