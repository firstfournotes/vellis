//! 要件104 ステージ2(A7・AC-104-14 の 5)の受け入れテスト — この Mac とリモートのマシンの合算 `aggregate_with_remotes`。
//! 公開の形は acceptance_req104_remote_command.rs の先頭の「実装が持つべき公開インターフェース」(implementer はそれに従う)。
//!
//! 見ること: この Mac + リモート 2 台の合算(トークン・費用・Cache savings・セッション・provider ごと・series・Model)が手計算と一致する。
//! 1 台が失敗・まだでも、ほかのホストとこの Mac の数字は出し、失敗のホストは合計に入れず `failed` と文で返す。同じセッションの id でも
//! マシンが違えば別のセッション。環境(`all`・`local`・`ssh:<host>`)と provider の絞り。キャッシュの結果の spec が今の期間とずれていても
//! 行は時刻どおりの窓に入る。`report.remotes` の JSON の形。ステージ1 の `aggregate` は `remotes: []` を返す。
//!
//! ## 手計算(2026-12-10 12:00 Asia/Tokyo・7d・since = 2026-12-04 0:00 Asia/Tokyo。価格は USD / 100 万トークン)
//! - この Mac: claude s-1 claude-opus-5-5(12/09)input 1000・output 100 → 1100 トークン・$0.006(1000×4 + 100×20)
//! - alpha: idx 5(12/09)claude claude-opus-5-5 input 2000・output 200 → 2200・$0.012 / idx 6(12/10)codex gpt-5.5-codex input 500・
//!   cache read 300・output 50 → 850・費用なし(表に無い)。セッション claude s-1・codex cx-1
//! - beta: idx 0(12/04)claude claude-sonnet-5-5 input 1000・5 分書き 100・1 時間書き 100・cache read 1000・output 100 → 2300・
//!   $0.00375(1000×2 + 100×2.5 + 100×4 + 1000×0.1 + 100×10)・savings $0.0019(1000×(2 − 0.1))。セッション claude s-1
//! - gamma: 失敗(`Could not read gamma: Connection timed out.`)。delta: まだ(pending)
//! - 合計: 6450 トークン(input 4500・cache write 200・cache read 1300・output 450)・$0.02175・savings $0.0019・4 セッション
//!   (この Mac の s-1・alpha の s-1・beta の s-1 は別・alpha の cx-1)。claude 3 セッション 5600・$0.02175 / codex 1 セッション 850・unpriced
//! - series: 12/04 2300・$0.00375 / 12/09 3300・$0.018 / 12/10 850・$0 / ほかは 0。Model: opus 3300・$0.018 / sonnet 2300・$0.00375 / gpt 850・null
//!
//! ## 赤の源
//! `vellis_lib::agents::usage_remote` と `aggregate_with_remotes` が無いので、このバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 合算の関数は環境の絞りも自分でする(`local` → リモートを入れない・`ssh:<h>` → この Mac と h 以外を入れない)。どのホストを読むかは
//!   `read_remotes` が決め、状態はそのまま `report.remotes` に写す(合算の関数は状態を書き換えない)
//! - リモートの行の時刻 = その結果の spec の `since_ms + index × bucket_ms`(キャッシュの結果が少し前の期間でも、今の期間の窓に正しく入れる。外は捨てる)。
//!   brief の「行の idx は start_ms + idx*bucket の窓へ入れる」を、取った時の spec の start で読む案にした(今の start で読むと 24h では 1 時間ずれる)
//! - セッションの数は (ホスト, provider, id) で数える。この Mac の (provider, id) とも別
//! - (/code-review の見直し 6)リモートの数字は 1 つ 9007199254740991 まで・1 台 16384 行まで・ホストの数に決まった上限が無いので、u64 の和は
//!   あふれうる。合算(`TokenCounts` の `+=`・`processed()`・合計・provider ごと・series・Model)は飽和の和(u64::MAX で止まる)にし、パニックしない。
//!   テストは debug ビルド(あふれでパニックする)で走るので、ふつうの `+` ならパニックで赤になる

use vellis_lib::agents::usage_log::{parse_claude_lines, Provider, TokenCounts, UsageEvent};
use vellis_lib::agents::usage_remote::{HostUsage, RemoteState, RemoteStatus, RemoteUsage, RemoteUsageRow, RemoteUsageSpec};
use vellis_lib::agents::usage_report::{
    aggregate, aggregate_with_remotes, period_start_ms, EnvironmentFilter, ProviderFilter, UsagePeriod, UsageQuery, UsageReport,
};

const NOW: &str = "2026-12-10T03:00:00Z";
const TOKYO: i32 = 9 * 3600;
const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;

fn ms(rfc3339: &str) -> u64 {
    chrono::DateTime::parse_from_rfc3339(rfc3339).expect(rfc3339).timestamp_millis() as u64
}

fn now() -> u64 {
    ms(NOW)
}

fn approx(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

fn tokens(input: u64, cache_write_5m: u64, cache_write_1h: u64, cache_read: u64, output: u64) -> TokenCounts {
    TokenCounts { input, cache_write_5m, cache_write_1h, cache_read, output }
}

/// この Mac: claude s-1 opus(12/09 10:00 Asia/Tokyo)1000 / 100。
fn local_events() -> Vec<UsageEvent> {
    let line = r#"{"message":{"model":"claude-opus-5-5","id":"msg_l1","usage":{"input_tokens":1000,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,"output_tokens":100}},"requestId":"req_l1","timestamp":"2026-12-09T10:00:00+09:00","sessionId":"s-1"}"#;
    let events = parse_claude_lines(line);
    assert_eq!(events.len(), 1);
    events
}

fn spec(period: UsagePeriod, at: u64) -> RemoteUsageSpec {
    RemoteUsageSpec::for_period(period, at, TOKYO)
}

fn row(index: u64, provider: Provider, model: &str, t: TokenCounts) -> RemoteUsageRow {
    RemoteUsageRow { index, provider, model: model.to_string(), tokens: t }
}

fn ok(host: &str, usage: RemoteUsage) -> HostUsage {
    HostUsage {
        status: RemoteStatus { host: host.to_string(), state: RemoteState::Ok, message: None, fetched_at_ms: Some(now() - 60_000) },
        usage: Some(usage),
    }
}

fn not_ok(host: &str, state: RemoteState, message: Option<&str>) -> HostUsage {
    HostUsage {
        status: RemoteStatus {
            host: host.to_string(),
            state,
            message: message.map(str::to_string),
            fetched_at_ms: if state == RemoteState::Failed { Some(now() - 30_000) } else { None },
        },
        usage: None,
    }
}

fn alpha() -> HostUsage {
    ok(
        "alpha",
        RemoteUsage {
            spec: spec(UsagePeriod::Days7, now()),
            rows: vec![
                row(5, Provider::Claude, "claude-opus-5-5", tokens(2000, 0, 0, 0, 200)),
                row(6, Provider::Codex, "gpt-5.5-codex", tokens(500, 0, 0, 300, 50)),
            ],
            sessions: vec![(Provider::Claude, "s-1".to_string()), (Provider::Codex, "cx-1".to_string())],
        },
    )
}

fn beta() -> HostUsage {
    ok(
        "beta",
        RemoteUsage {
            spec: spec(UsagePeriod::Days7, now()),
            rows: vec![row(0, Provider::Claude, "claude-sonnet-5-5", tokens(1000, 100, 100, 1000, 100))],
            sessions: vec![(Provider::Claude, "s-1".to_string())],
        },
    )
}

fn remotes() -> Vec<HostUsage> {
    vec![
        alpha(),
        beta(),
        not_ok("gamma", RemoteState::Failed, Some("Could not read gamma: Connection timed out.")),
        not_ok("delta", RemoteState::Pending, None),
    ]
}

fn query(environment: EnvironmentFilter, provider: ProviderFilter) -> UsageQuery {
    UsageQuery { period: UsagePeriod::Days7, provider, environment }
}

fn report(environment: EnvironmentFilter, provider: ProviderFilter) -> UsageReport {
    aggregate_with_remotes(&local_events(), &remotes(), &query(environment, provider), now(), TOKYO)
}

fn json(report: &UsageReport) -> serde_json::Value {
    serde_json::to_value(report).expect("the report serializes")
}

fn tokyo_midnight(date: &str) -> u64 {
    ms(&format!("{date}T00:00:00+09:00"))
}

// ---------------------------------------------------------------------------

/// 1. 全部の環境・全部の provider: 合計・provider ごと・series・Model が手計算と一致する。失敗・まだのホストは入らない。
#[test]
fn ac104_14_5_this_mac_and_two_hosts_add_up() {
    let r = report(EnvironmentFilter::All, ProviderFilter::All);
    let t = &r.total;
    assert_eq!((t.input, t.cache_write, t.cache_read, t.output, t.processed), (4500, 200, 1300, 450, 6450));
    assert_eq!((t.cached_input, t.uncached_input), (1300, 4700));
    assert!(approx(t.cost_usd, 0.02175), "{}", t.cost_usd);
    assert!(approx(t.cache_savings_usd, 0.0019), "{}", t.cache_savings_usd);
    assert_eq!(t.sessions, 4, "this Mac's s-1, alpha's s-1 and beta's s-1 are three sessions; alpha's cx-1 the fourth");
    assert!(r.unpriced_models, "gpt-5.5-codex has no price");

    let j = json(&r);
    let providers = j["providers"].as_array().unwrap();
    assert_eq!(providers.len(), 2);
    let claude = providers.iter().find(|p| p["provider"] == "claude").unwrap();
    assert_eq!((claude["sessions"].as_u64(), claude["processed"].as_u64(), claude["unpriced"].as_bool()), (Some(3), Some(5600), Some(false)));
    assert!(approx(claude["cost_usd"].as_f64().unwrap(), 0.02175));
    let codex = providers.iter().find(|p| p["provider"] == "codex").unwrap();
    assert_eq!((codex["sessions"].as_u64(), codex["processed"].as_u64(), codex["unpriced"].as_bool()), (Some(1), Some(850), Some(true)));
    assert!(approx(codex["cost_usd"].as_f64().unwrap(), 0.0));

    assert_eq!(r.start_ms, tokyo_midnight("2026-12-04"));
    assert_eq!(r.series.len(), 7);
    let processed: Vec<u64> = r.series.iter().map(|p| p.processed).collect();
    assert_eq!(processed, vec![2300, 0, 0, 0, 0, 3300, 850]);
    let cost: Vec<f64> = r.series.iter().map(|p| p.cost_usd).collect();
    for (got, want) in cost.iter().zip([0.00375, 0.0, 0.0, 0.0, 0.0, 0.018, 0.0]) {
        assert!(approx(*got, want), "{cost:?}");
    }
    for (i, p) in r.series.iter().enumerate() {
        assert_eq!(p.start_ms, tokyo_midnight("2026-12-04") + i as u64 * DAY);
    }

    let models: Vec<(String, u64, Option<f64>)> = j["models"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| (m["model"].as_str().unwrap().to_string(), m["processed"].as_u64().unwrap(), m["cost_usd"].as_f64()))
        .collect();
    assert_eq!(models.iter().map(|m| (m.0.as_str(), m.1)).collect::<Vec<_>>(), vec![("claude-opus-5-5", 3300), ("claude-sonnet-5-5", 2300), ("gpt-5.5-codex", 850)]);
    assert!(approx(models[0].2.unwrap(), 0.018));
    assert!(approx(models[1].2.unwrap(), 0.00375));
    assert_eq!(models[2].2, None, "no price: null (shown as —)");
}

/// 2. ホストの状態はそのまま並ぶ(設定の順): ok・ok・failed(文つき)・pending。1 台が失敗しても、ほかとこの Mac の数字は出る(上の 1 の合計)。
#[test]
fn ac104_14_5_failed_and_pending_hosts_are_listed_not_counted() {
    let r = report(EnvironmentFilter::All, ProviderFilter::All);
    let states: Vec<(&str, RemoteState)> = r.remotes.iter().map(|s| (s.host.as_str(), s.state)).collect();
    assert_eq!(
        states,
        vec![("alpha", RemoteState::Ok), ("beta", RemoteState::Ok), ("gamma", RemoteState::Failed), ("delta", RemoteState::Pending)]
    );
    assert_eq!(r.remotes[2].message.as_deref(), Some("Could not read gamma: Connection timed out."));
    assert_eq!(r.remotes[0].fetched_at_ms, Some(now() - 60_000));

    // 全部が失敗・まだでも、この Mac の数字は出る。
    let only_local = aggregate_with_remotes(
        &local_events(),
        &[not_ok("gamma", RemoteState::Failed, Some("Could not read gamma: Connection timed out.")), not_ok("delta", RemoteState::Pending, None)],
        &query(EnvironmentFilter::All, ProviderFilter::All),
        now(),
        TOKYO,
    );
    assert_eq!((only_local.total.processed, only_local.total.sessions), (1100, 1));
    assert_eq!(only_local.remotes.len(), 2);
}

/// 3. 環境の絞り: `local` はこの Mac だけ(ステージ1 の aggregate と同じ数字)・`ssh:alpha` は alpha だけ(この Mac も beta も入らない)。
#[test]
fn ac104_14_5_environments_choose_the_machines() {
    let local = report(EnvironmentFilter::Local, ProviderFilter::All);
    assert_eq!((local.total.processed, local.total.sessions), (1100, 1));
    let stage1 = aggregate(&local_events(), &query(EnvironmentFilter::Local, ProviderFilter::All), now(), TOKYO);
    assert_eq!(local.total, stage1.total, "local = this Mac alone, as in stage 1");
    assert_eq!(local.series, stage1.series);

    let alpha_only = report(EnvironmentFilter::Ssh("alpha".to_string()), ProviderFilter::All);
    assert_eq!((alpha_only.total.processed, alpha_only.total.sessions), (3050, 2));
    assert!(approx(alpha_only.total.cost_usd, 0.012));
    assert_eq!(alpha_only.series.iter().map(|p| p.processed).collect::<Vec<_>>(), vec![0, 0, 0, 0, 0, 2200, 850]);
    assert_eq!(json(&alpha_only)["environment"], "ssh:alpha");

    let beta_only = report(EnvironmentFilter::Ssh("beta".to_string()), ProviderFilter::All);
    assert_eq!((beta_only.total.processed, beta_only.total.sessions), (2300, 1));
    assert!(approx(beta_only.total.cache_savings_usd, 0.0019));

    let gamma_only = report(EnvironmentFilter::Ssh("gamma".to_string()), ProviderFilter::All);
    assert_eq!((gamma_only.total.processed, gamma_only.total.sessions), (0, 0), "a failed host gives no numbers");
}

/// 4. provider の絞りはリモートの行とセッションにも効く。
#[test]
fn ac104_14_5_the_provider_filter_applies_to_the_hosts() {
    let claude = report(EnvironmentFilter::All, ProviderFilter::Claude);
    assert_eq!((claude.total.processed, claude.total.sessions), (5600, 3));
    assert!(!claude.unpriced_models);
    assert_eq!(claude.providers.len(), 1);
    let codex = report(EnvironmentFilter::All, ProviderFilter::Codex);
    assert_eq!((codex.total.processed, codex.total.sessions), (850, 1));
    assert!(codex.unpriced_models);
    assert!(approx(codex.total.cost_usd, 0.0));
}

/// 5. 同じセッションの id: 同じホストの中なら 1 つ、ホストが違えば別(この Mac とも別)。
#[test]
fn ac104_14_5_the_same_session_id_on_two_machines_is_two_sessions() {
    let usage = |host: &str| {
        ok(
            host,
            RemoteUsage {
                spec: spec(UsagePeriod::Days7, now()),
                rows: vec![row(6, Provider::Claude, "claude-opus-5-5", tokens(1, 0, 0, 0, 1))],
                sessions: vec![(Provider::Claude, "s-1".to_string())],
            },
        )
    };
    let q = query(EnvironmentFilter::All, ProviderFilter::All);
    assert_eq!(aggregate_with_remotes(&[], &[usage("alpha")], &q, now(), TOKYO).total.sessions, 1);
    assert_eq!(aggregate_with_remotes(&[], &[usage("alpha"), usage("beta")], &q, now(), TOKYO).total.sessions, 2);
    assert_eq!(aggregate_with_remotes(&local_events(), &[usage("alpha"), usage("beta")], &q, now(), TOKYO).total.sessions, 3);
}

/// 6. キャッシュの結果の spec が今の期間とずれている(24h の結果を 1 時間前に取った): 行は取った spec の時刻で今の窓に入り、窓の外は捨てる。
#[test]
fn ac104_14_5_rows_of_an_older_spec_land_on_their_own_time() {
    let older = spec(UsagePeriod::Hours24, now() - HOUR);
    assert_eq!(older.since_ms + HOUR, period_start_ms(UsagePeriod::Hours24, now(), TOKYO));
    let host = ok(
        "alpha",
        RemoteUsage {
            spec: older,
            rows: vec![
                row(0, Provider::Claude, "claude-opus-5-5", tokens(100, 0, 0, 0, 0)),
                row(1, Provider::Claude, "claude-opus-5-5", tokens(200, 0, 0, 0, 0)),
                row(23, Provider::Claude, "claude-opus-5-5", tokens(300, 0, 0, 0, 0)),
            ],
            sessions: vec![(Provider::Claude, "s-9".to_string())],
        },
    );
    let q = UsageQuery { period: UsagePeriod::Hours24, provider: ProviderFilter::All, environment: EnvironmentFilter::All };
    let r = aggregate_with_remotes(&[], &[host], &q, now(), TOKYO);
    assert_eq!(r.series.len(), 24);
    assert_eq!(r.series[0].processed, 200, "the older spec's window 1 is now window 0");
    assert_eq!(r.series[22].processed, 300, "the older spec's window 23 is now window 22");
    assert_eq!(r.total.processed, 500, "the older spec's window 0 is before the period now");
}

/// 7. `report.remotes` の JSON(TS が読む形)と環境の文字列。ステージ1 の `aggregate` は `remotes: []`。
#[test]
fn ac104_14_5_the_json_of_the_hosts() {
    let j = json(&report(EnvironmentFilter::All, ProviderFilter::All));
    assert_eq!(j["environment"], "all");
    let remotes = j["remotes"].as_array().expect("remotes");
    let mut keys: Vec<String> = remotes[0].as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["fetched_at_ms", "host", "message", "state"]);
    assert_eq!(remotes[0], serde_json::json!({ "host": "alpha", "state": "ok", "message": null, "fetched_at_ms": now() - 60_000 }));
    assert_eq!(remotes[2]["state"], "failed");
    assert_eq!(remotes[2]["message"], "Could not read gamma: Connection timed out.");
    assert_eq!(remotes[3], serde_json::json!({ "host": "delta", "state": "pending", "message": null, "fetched_at_ms": null }));
    let skipped = aggregate_with_remotes(
        &[],
        &[not_ok("alpha", RemoteState::Skipped, None)],
        &query(EnvironmentFilter::Local, ProviderFilter::All),
        now(),
        TOKYO,
    );
    assert_eq!(json(&skipped)["remotes"][0]["state"], "skipped");
    assert_eq!(json(&skipped)["environment"], "local");

    let stage1 = aggregate(&local_events(), &query(EnvironmentFilter::All, ProviderFilter::All), now(), TOKYO);
    assert_eq!(json(&stage1)["remotes"], serde_json::json!([]));
}

// ---------------------------------------------------------------------------
// u64 のあふれ(/code-review の見直し 6)
// ---------------------------------------------------------------------------

/// 読み手が通す最大の数字(2^53 − 1)。
const BIG: u64 = 9_007_199_254_740_991;

/// 8. `TokenCounts` の加算と `processed()` は飽和する(u64::MAX で止まり、パニックしない)。
#[test]
fn ac104_14_5_token_counts_saturate() {
    let max = tokens(u64::MAX, u64::MAX, u64::MAX, u64::MAX, u64::MAX);
    let mut t = max;
    t += tokens(1, 1, 1, 1, 1);
    assert_eq!(t, max, "adding to the largest stays the largest");
    let mut t = tokens(u64::MAX - 1, 0, 0, 0, 0);
    t += tokens(5, 0, 0, 0, 0);
    assert_eq!(t.input, u64::MAX);
    assert_eq!(max.processed(), u64::MAX, "the sum of five largest numbers stops at u64::MAX");
    assert_eq!(tokens(BIG, BIG, BIG, BIG, BIG).processed(), 5 * BIG, "below the limit the sum is exact");
}

/// 9. 1 台 16384 行・数字は全部 9007199254740991、と 300 台が同じモデルの 7 行ずつ: 合算してもパニックせず、合計・provider・series・Model は
///    u64::MAX で止まる。費用は有限の数。
#[test]
fn ac104_14_5_huge_remote_numbers_do_not_overflow() {
    let p = spec(UsagePeriod::Days7, now());
    let big = tokens(BIG, BIG, BIG, BIG, BIG);
    let rows: Vec<RemoteUsageRow> =
        (0..vellis_lib::agents::usage_remote::REMOTE_USAGE_MAX_LINES as u64).map(|i| row(i % 7, Provider::Claude, &format!("m{i}"), big)).collect();
    let mut remotes = vec![ok("alpha", RemoteUsage { spec: p, rows, sessions: vec![(Provider::Claude, "s-1".to_string())] })];
    for h in 0..300 {
        remotes.push(ok(
            &format!("h{h}"),
            RemoteUsage {
                spec: p,
                rows: (0..7).map(|i| row(i, Provider::Claude, "claude-opus-5-5", big)).collect(),
                sessions: vec![(Provider::Claude, "s-1".to_string())],
            },
        ));
    }

    let r = aggregate_with_remotes(&local_events(), &remotes, &query(EnvironmentFilter::All, ProviderFilter::All), now(), TOKYO);
    let t = &r.total;
    assert_eq!((t.input, t.cache_write, t.cache_read, t.output), (u64::MAX, u64::MAX, u64::MAX, u64::MAX));
    assert_eq!((t.processed, t.cached_input, t.uncached_input), (u64::MAX, u64::MAX, u64::MAX));
    assert_eq!(t.sessions, 302, "this Mac's s-1 and each host's s-1");
    assert!(t.cost_usd.is_finite() && t.cost_usd > 0.0, "{}", t.cost_usd);
    assert!(t.cache_savings_usd.is_finite());
    assert_eq!(r.series.len(), 7);
    for point in &r.series {
        assert_eq!(point.processed, u64::MAX, "every day holds more than u64::MAX: {point:?}");
        assert!(point.cost_usd.is_finite());
    }
    let claude = r.providers.iter().find(|p| p.provider == Provider::Claude).expect("claude");
    assert_eq!(claude.processed, u64::MAX);
    let opus = r.models.iter().find(|m| m.model == "claude-opus-5-5").expect("opus");
    assert_eq!(opus.processed, u64::MAX, "2100 rows of one model");
    assert!(opus.cost_usd.is_some_and(f64::is_finite));
    serde_json::to_value(&r).expect("the report still serializes");

    // 環境と provider の絞りの道でもパニックしない。
    let alpha = aggregate_with_remotes(&[], &remotes, &query(EnvironmentFilter::Ssh("alpha".into()), ProviderFilter::Claude), now(), TOKYO);
    assert_eq!(alpha.total.processed, u64::MAX);
    assert_eq!(alpha.total.sessions, 1);
}
