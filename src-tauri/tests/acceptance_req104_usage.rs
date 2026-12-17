//! 要件104 ステージ1 周回1 の受け入れテスト(Rust の側)— 記録の数字の読み・集計(AC-104-11)と価格表(AC-104-12)。
//! docs/requirements/req-104.md 追補a の A4・A5・A6・A8。`/cost` と棒の元は `acceptance_req104.rs`、窓・gate・安全は `acceptance_req104_window.rs`。
//!
//! ## 作りの形(テストが求める名前と形。test-writer 2026-12-13。周回2 の TS は `usage_report` の JSON をそのまま使う)
//!
//! ```text
//! src-tauri/src/agents/usage_log.rs(新しいファイル。`~/.claude` と `~/.codex` を読むのはこのファイルだけ)
//!   #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)] #[serde(rename_all = "lowercase")]
//!   pub enum Provider { Claude, Codex }
//!   #[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
//!   pub struct TokenCounts { pub input: u64, pub cache_write_5m: u64, pub cache_write_1h: u64, pub cache_read: u64, pub output: u64 }
//!   impl TokenCounts { pub fn processed(&self) -> u64 }        // 5 つの合計
//!   #[derive(Clone, Debug, PartialEq)]
//!   pub struct UsageEvent { pub provider: Provider, pub session_id: String, pub model: String /* 記録のまま */, pub timestamp_ms: u64, pub tokens: TokenCounts, … }
//!   pub fn parse_claude_lines(text: &str) -> Vec<UsageEvent>   // 1 ファイルぶん(同じファイルの中の重複は除く)
//!   pub fn parse_codex_lines(text: &str) -> Vec<UsageEvent>    // 1 ファイルぶん
//!   #[derive(Default)] pub struct UsageLogReader { … }         // (パス → 大きさ・mtime・取り出した数字) をメモリに控える
//!   impl UsageLogReader {
//!     pub fn scan(&mut self, home: &Path, since_ms: u64) -> Vec<UsageEvent>
//!       // <home>/.claude/projects/**/*.jsonl と <home>/.codex/sessions/**/*.jsonl。mtime が since_ms より前のファイルは開かない。
//!       // 大きさと mtime が控えと同じファイルは読み直さない。消えたファイルの数字は返さない。ファイルをまたいだ重複も除く
//!     pub fn files_read(&self) -> u64                          // これまでに開いて読んだファイルの数(控えから返したものは数えない)
//!   }
//! src-tauri/src/agents/pricing.rs(新しいファイル)
//!   pub const PRICES_AS_OF: &str = "2026-11-03";
//!   #[derive(Clone, Copy, Debug, PartialEq)]
//!   pub struct ModelPrice { pub input: f64, pub cache_write_5m: f64, pub cache_read: f64, pub output: f64 }   // USD / 100 万トークン
//!   impl ModelPrice { pub fn cache_write_1h(&self) -> f64 }    // input × 2
//!   pub fn normalize_model_name(model: &str) -> String         // 末尾の `-YYYYMMDD` と `[…]` を外す
//!   pub fn price_of(model: &str) -> Option<ModelPrice>         // 外した名前の完全一致だけ
//!   pub fn cost_usd(price: &ModelPrice, tokens: &TokenCounts) -> f64
//!   pub fn cache_savings_usd(price: &ModelPrice, tokens: &TokenCounts) -> f64   // cache_read × (input − cache_read の単価)
//! src-tauri/src/agents/usage_report.rs(新しいファイル)
//!   enum UsagePeriod { Hours24, Days7, Days30, Days90 }   // JSON "24h" / "7d" / "30d" / "90d"
//!   enum ProviderFilter { All, Claude, Codex }            // "all" / "claude" / "codex"
//!   enum EnvironmentFilter { All, Local }                 // "all" / "local"(ステージ1 は同じ中身)
//!   enum Bucket { Hour, Day }                             // "hour" / "day"
//!   pub struct UsageQuery { pub period: UsagePeriod, pub provider: ProviderFilter, pub environment: EnvironmentFilter }
//!   pub fn period_start_ms(period: UsagePeriod, now_ms: u64, utc_offset_secs: i32) -> u64
//!   pub fn aggregate(events: &[UsageEvent], query: &UsageQuery, now_ms: u64, utc_offset_secs: i32) -> UsageReport
//! src-tauri/src/commands/usage.rs
//!   #[tauri::command] async fn usage_report(period: UsagePeriod, provider: ProviderFilter, environment: EnvironmentFilter, window: Window, …)
//!     -> Result<UsageReport, String>          // Usage の窓だけ。この Mac の時間帯の今の差で aggregate
//! ```
//!
//! `usage_report` の JSON(周回2 の TS が読む形。割合は TS が Cost / Tokens の切り替えに合わせて計算する):
//! ```text
//! { "period": "7d", "provider": "all", "environment": "all", "start_ms": …, "end_ms": …, "bucket": "day",
//!   "total": { "sessions": 3, "input": …, "cache_write": …, "cache_read": …, "output": …,
//!              "processed": …, "cached_input": …, "uncached_input": …, "cost_usd": 0.09404, "cache_savings_usd": 0.192 },
//!   "providers": [ { "provider": "claude", "sessions": 2, "processed": …, "cost_usd": …, "unpriced": true }, … ],
//!   "series": [ { "start_ms": …, "processed": …, "cost_usd": … }, … ],     // 24h は 24 本の 1 時間・ほかは N 本の 1 日(古い順)
//!   "models": [ { "model": "claude-opus-5-5", "provider": "claude", "processed": …, "cost_usd": 0.0325 | null }, … ],
//!   "unpriced_models": true, "prices_as_of": "2026-11-03" }
//! ```
//!
//! ## 赤の源
//! `vellis_lib::agents::{usage_log, pricing, usage_report}` が無いので、このバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - fixture は作り物(実機の記録をコピーしない)。会話の中身の代わりに `SECRET-…` の目印を本文・ツールの入出力・cwd・ブランチ名・Codex の
//!   instructions に入れ、結果(Debug と JSON)と tracing の記録に出ないことを見る。`.claude` という名のフォルダをリポジトリに置かないため、
//!   fixture は `tests/fixtures/req104/logs/{claude,codex}` に置き、テストが一時フォルダの `<home>/.claude`・`<home>/.codex` へ写す
//! - `24h` は「今の時を含む、時の区切りの 24 本」(始まり=この Mac の時間帯で今の時の始まり − 23 時間)。グラフの 1 時間の棒と期間を揃えるため
//! - `7d`・`30d`・`90d` は「今日を含む N 日」(始まり=この Mac の時間帯の N−1 日前の 0 時)。時間帯は `utc_offset_secs` で渡す(テストは +9 時間)
//! - 割合(Share)は Rust では返さない(Cost と Tokens のどちらの割合かは画面の切り替えで決まるので TS が計算する)
//! - Breakdown の Day は `series` から TS が作る(24h のときは時の棒を日付でまとめる)
//! - モデルの集計は `normalize_model_name` の名前でまとめる(`claude-haiku-4-5-20251001` と `claude-haiku-4-5` は 1 行)
//! - 費用の分からないモデル: その行の `cost_usd` は null、合計・プロバイダ・日ごとの費用には入れず、`unpriced_models`(プロバイダごとは
//!   `unpriced`)を立てる。Cache savings にも入れない
//! - セッション数=期間の中に数字の行がある (プロバイダ, session_id) の数。サブエージェントの記録は親と同じ sessionId なので数を増やさない
//! - `scan` は期間で行を絞らない(mtime でファイルを絞るだけ)。行の時刻で絞るのは `aggregate`

use std::collections::BTreeMap;
use std::fmt::Debug;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, UNIX_EPOCH};

use tracing::field::{Field, Visit};
use tracing::{Event, Subscriber};
use tracing_subscriber::layer::{Context, Layer, SubscriberExt};

use vellis_lib::agents::pricing::{
    cache_savings_usd, cost_usd, normalize_model_name, price_of, ModelPrice, PRICES_AS_OF,
};
use vellis_lib::agents::usage_log::{
    parse_claude_lines, parse_codex_lines, Provider, TokenCounts, UsageEvent, UsageLogReader,
};
use vellis_lib::agents::usage_report::{
    aggregate, period_start_ms, Bucket, EnvironmentFilter, ProviderFilter, UsagePeriod, UsageQuery, UsageReport,
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/// 2026-12-10 12:00 (Asia/Tokyo)。
const NOW: &str = "2026-12-10T03:00:00Z";
const TOKYO: i32 = 9 * 3600;
const HOUR: u64 = 3_600_000;

fn ms(rfc3339: &str) -> u64 {
    chrono::DateTime::parse_from_rfc3339(rfc3339).expect(rfc3339).timestamp_millis() as u64
}

fn now() -> u64 {
    ms(NOW)
}

/// この Mac の時間帯が Asia/Tokyo のときの、その日の 0 時(UTC の ms)。
fn tokyo_midnight(date: &str) -> u64 {
    ms(&format!("{date}T00:00:00+09:00"))
}

fn approx(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

fn fixture_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/req104/logs")
}

fn fixture_text(rel: &str) -> String {
    std::fs::read_to_string(fixture_dir().join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

const SESS_A: &str = "claude/projects/-Users-u-w-proj/sess-a.jsonl";
const SESS_B: &str = "claude/projects/-Users-u-w-proj/sess-b.jsonl";
const CODEX: &str = "codex/sessions/2026/12/10/rollout-2026-12-10T09-00-00-cx1.jsonl";

fn copy_tree(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let path = entry.path();
        let target = to.join(entry.file_name());
        if path.is_dir() {
            copy_tree(&path, &target);
        } else {
            std::fs::copy(&path, &target).unwrap();
        }
    }
}

fn set_mtime(path: &Path, at_ms: u64) {
    let file = std::fs::File::options().write(true).open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    file.set_modified(UNIX_EPOCH + Duration::from_millis(at_ms)).unwrap();
}

fn files_under(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            files_under(&path, out);
        } else {
            out.push(path);
        }
    }
}

/// 一時フォルダのホーム: `<home>/.claude`(projects・todos・settings.json)と `<home>/.codex/sessions`。
/// ファイルの mtime は NOW − 1 時間。古い記録(`-Users-u-old/sess-old.jsonl`)だけ 2026-08-01。
fn home() -> tempfile::TempDir {
    let home = tempfile::tempdir().unwrap();
    copy_tree(&fixture_dir().join("claude"), &home.path().join(".claude"));
    copy_tree(&fixture_dir().join("codex"), &home.path().join(".codex"));
    let mut files = Vec::new();
    files_under(home.path(), &mut files);
    for file in files {
        let old = file.to_string_lossy().contains("sess-old");
        set_mtime(&file, if old { ms("2026-08-01T00:00:00Z") } else { now() - HOUR });
    }
    home
}

fn query(period: UsagePeriod, provider: ProviderFilter) -> UsageQuery {
    UsageQuery { period, provider, environment: EnvironmentFilter::All }
}

fn report(home: &Path, period: UsagePeriod, provider: ProviderFilter) -> UsageReport {
    let since = period_start_ms(period, now(), TOKYO);
    let events = UsageLogReader::default().scan(home, since);
    aggregate(&events, &query(period, provider), now(), TOKYO)
}

fn json(report: &UsageReport) -> serde_json::Value {
    serde_json::to_value(report).expect("the report serializes")
}

fn model_rows(report: &UsageReport) -> BTreeMap<String, (u64, Option<f64>)> {
    json(report)["models"]
        .as_array()
        .expect("models")
        .iter()
        .map(|m| (m["model"].as_str().unwrap().to_string(), (m["processed"].as_u64().unwrap(), m["cost_usd"].as_f64())))
        .collect()
}

fn tokens(input: u64, cache_write_5m: u64, cache_write_1h: u64, cache_read: u64, output: u64) -> TokenCounts {
    TokenCounts { input, cache_write_5m, cache_write_1h, cache_read, output }
}

fn find<'a>(events: &'a [UsageEvent], timestamp: &str) -> Vec<&'a UsageEvent> {
    let at = ms(timestamp);
    events.iter().filter(|e| e.timestamp_ms == at).collect()
}

// ---- tracing の記録を溜める(このバイナリ全体で 1 つ。読む側が別のスレッドを使っても拾う) ----

#[derive(Default)]
struct TextVisitor(String);

impl Visit for TextVisitor {
    fn record_debug(&mut self, field: &Field, value: &dyn Debug) {
        self.0.push_str(&format!("{}={:?} ", field.name(), value));
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        self.0.push_str(&format!("{}={} ", field.name(), value));
    }
}

struct Collect(Arc<Mutex<Vec<String>>>);

impl<S: Subscriber> Layer<S> for Collect {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let mut visitor = TextVisitor::default();
        event.record(&mut visitor);
        self.0.lock().unwrap().push(visitor.0);
    }
    fn on_new_span(&self, attrs: &tracing::span::Attributes<'_>, _id: &tracing::span::Id, _ctx: Context<'_, S>) {
        let mut visitor = TextVisitor::default();
        attrs.record(&mut visitor);
        self.0.lock().unwrap().push(visitor.0);
    }
}

fn log_records() -> Arc<Mutex<Vec<String>>> {
    static STORE: OnceLock<Arc<Mutex<Vec<String>>>> = OnceLock::new();
    STORE
        .get_or_init(|| {
            let store = Arc::new(Mutex::new(Vec::new()));
            tracing::subscriber::set_global_default(tracing_subscriber::registry().with(Collect(store.clone())))
                .expect("this test binary installs its tracing subscriber once");
            store
        })
        .clone()
}

// ---------------------------------------------------------------------------
// AC-104-11 — 1 ファイルの読み(Claude Code・Codex)
// ---------------------------------------------------------------------------

/// 1. Claude Code の記録: `message.usage` のある行だけ。同じ (message.id, requestId) は 1 回・`<synthetic>` と全部 0 の行と壊れた行は数えない・
///    message.id の無い行はその行だけで数える。キャッシュ書きの内訳(5 分・1 時間)を分ける。
#[test]
fn ac104_11_claude_lines_give_one_event_per_response() {
    let events = parse_claude_lines(&fixture_text(SESS_A));
    assert_eq!(events.len(), 5, "A1 (once), A2, A5 and the two lines without message.id: {events:?}");
    assert!(events.iter().all(|e| e.provider == Provider::Claude && e.session_id == "sess-a"));

    let a1 = find(&events, "2026-12-10T01:00:05.000Z");
    assert_eq!(a1.len(), 1, "the tool_use line of the same response (01:00:06) is not counted again");
    assert!(find(&events, "2026-12-10T01:00:06.000Z").is_empty());
    assert_eq!(a1[0].model, "claude-opus-5-5");
    assert_eq!(a1[0].tokens, tokens(1000, 500, 1500, 30000, 400), "cache writes split by ephemeral_5m / ephemeral_1h");
    assert_eq!(a1[0].tokens.processed(), 33_400);

    let a2 = find(&events, "2026-12-09T16:00:00.000Z");
    assert_eq!(a2.len(), 1);
    assert_eq!(a2[0].model, "claude-haiku-4-5-20251001", "the model as recorded");
    assert_eq!(a2[0].tokens, tokens(200, 0, 0, 0, 100));

    assert_eq!(find(&events, "2026-12-10T02:00:00.000Z").len(), 2, "two lines without message.id: each counts");
    assert!(find(&events, "2026-12-10T01:10:00.000Z").is_empty(), "<synthetic> is not counted");
    assert!(find(&events, "2026-12-10T01:20:00.000Z").is_empty(), "all-zero tokens are not counted");
    assert_eq!(find(&events, "2026-12-01T00:00:00.000Z").len(), 1, "an old line in a new file is read (the period is cut by aggregate)");
}

/// 2. キャッシュ書きの内訳が無い行は、全部を 5 分の書きにする(`[1m]` の添え字のモデル名は記録のまま)。
#[test]
fn ac104_11_cache_writes_without_a_breakdown_are_five_minute_writes() {
    let events = parse_claude_lines(&fixture_text(SESS_B));
    let b1 = find(&events, "2026-12-09T03:00:00.000Z");
    assert_eq!(b1.len(), 1);
    assert_eq!(b1[0].model, "claude-fable-5-2[1m]");
    assert_eq!(b1[0].session_id, "sess-b");
    assert_eq!(b1[0].tokens, tokens(1000, 1000, 0, 10000, 1000));
    assert_eq!(events.len(), 3, "the copied A1, B1 and B2 (one file alone has no duplicate)");
}

/// 3. Codex の記録: session_meta の id がセッション・turn_context の model がそれ以降のモデル・token_count の last_token_usage が 1 回分。
///    info が null の行と、直前と total_token_usage が同じ行は捨てる。input は cached と cache_write を含むので引く。
#[test]
fn ac104_11_codex_token_counts_become_events() {
    let events = parse_codex_lines(&fixture_text(CODEX));
    assert_eq!(events.len(), 2, "info=null and the repeated total are dropped: {events:?}");
    let first = &events.iter().find(|e| e.timestamp_ms == ms("2026-12-10T00:01:00.000Z")).expect("the first token_count");
    assert_eq!(first.provider, Provider::Codex);
    assert_eq!(first.session_id, "cx-1");
    assert_eq!(first.model, "gpt-5.5");
    assert_eq!(first.tokens, tokens(300, 100, 0, 600, 200), "input 1000 − cached 600 − cache_write 100; output includes reasoning");
    let second = &events.iter().find(|e| e.timestamp_ms == ms("2026-12-10T00:05:00.000Z")).expect("the second token_count");
    assert_eq!(second.model, "gpt-5.5-codex", "the model of the turn_context before it");
    assert_eq!(second.tokens, tokens(500, 0, 0, 0, 100));
}

/// 4. 1 行目から読めない・途中が壊れている・空のファイルでも落ちない(読めた行だけ)。
#[test]
fn ac104_11_unreadable_lines_are_skipped() {
    assert!(parse_claude_lines("").is_empty());
    assert!(parse_codex_lines("").is_empty());
    assert!(parse_claude_lines("not json\n{\"message\": 1}\n[1,2]\n").is_empty());
    let codex = "{\"type\":\"event_msg\",\"timestamp\":\"2026-12-10T00:00:00Z\",\"payload\":{\"type\":\"token_count\",\"info\":{\"last_token_usage\":{\"input_tokens\":\"x\"}}}}\n";
    assert!(parse_codex_lines(codex).len() <= 1, "a malformed number does not panic");
    let negative = "{\"type\":\"event_msg\",\"timestamp\":\"2026-12-10T00:00:00Z\",\"payload\":{\"type\":\"token_count\",\"info\":{\"total_token_usage\":{\"input_tokens\":5},\"last_token_usage\":{\"input_tokens\":5,\"cached_input_tokens\":9,\"cache_write_input_tokens\":0,\"output_tokens\":1}}}}\n";
    for e in parse_codex_lines(negative) {
        assert_eq!(e.tokens.input, 0, "input − cached below 0 is 0");
        assert_eq!(e.tokens.cache_read, 9);
    }
}

// ---------------------------------------------------------------------------
// AC-104-11 — 走査(読む場所・重複・古いファイル・控え)
// ---------------------------------------------------------------------------

/// 5. 読むのは `<home>/.claude/projects/**/*.jsonl`(サブエージェントを含む)と `<home>/.codex/sessions/**/*.jsonl` だけ。
///    projects の外(todos)・.jsonl でないファイル・settings.json の数字は入らない。ファイルをまたいだ同じ応答は 1 回。
#[test]
fn ac104_11_scan_reads_only_the_session_records() {
    let home = home();
    let since = period_start_ms(UsagePeriod::Days7, now(), TOKYO);
    let mut reader = UsageLogReader::default();
    let events = reader.scan(home.path(), since);
    assert_eq!(reader.files_read(), 4, "sess-a, its subagent, sess-b and the Codex rollout (the old file is not opened)");
    for never in [77_777u64, 88_888, 99_999] {
        assert!(!events.iter().any(|e| e.tokens.input == never), "{never}: notes.txt / the old file / todos are not counted");
    }
    assert_eq!(find(&events, "2026-12-10T01:00:05.000Z").len(), 1, "the response copied into sess-b is counted once");
    assert_eq!(find(&events, "2026-12-10T02:30:00.000Z").len(), 1, "the subagent's record is read");
    assert_eq!(events.iter().filter(|e| e.provider == Provider::Codex).count(), 2);
    let in_period: u64 = events.iter().filter(|e| e.timestamp_ms >= since).map(|e| e.tokens.processed()).sum();
    assert_eq!(in_period, 48_840);
}

/// 6. 期間の始まりより前に変わったファイルは開かない(since を 0 にすれば同じファイルが読まれる=mtime で外している)。
#[test]
fn ac104_11_files_older_than_the_period_are_not_opened() {
    let home = home();
    let mut reader = UsageLogReader::default();
    let events = reader.scan(home.path(), period_start_ms(UsagePeriod::Days90, now(), TOKYO));
    assert_eq!(reader.files_read(), 4, "the file last changed on 2026-08-01 is older than 90 days: not opened");
    assert!(!events.iter().any(|e| e.tokens.input == 88_888));

    let mut all = UsageLogReader::default();
    let events = all.scan(home.path(), 0);
    assert_eq!(all.files_read(), 5, "with no lower bound the old file is read too");
    assert!(events.iter().any(|e| e.tokens.input == 88_888));
}

/// 7. 変わらないファイルは読み直さない。変わったファイルだけ読み直す。消えたファイルの数字は返さない。
#[test]
fn ac104_11_unchanged_files_are_not_read_again() {
    let home = home();
    let since = period_start_ms(UsagePeriod::Days7, now(), TOKYO);
    let mut reader = UsageLogReader::default();
    let first = reader.scan(home.path(), since);
    assert_eq!(reader.files_read(), 4);
    let second = reader.scan(home.path(), since);
    assert_eq!(reader.files_read(), 4, "nothing changed: nothing is read again");
    let total = |events: &[UsageEvent]| events.iter().map(|e| e.tokens.processed()).sum::<u64>();
    assert_eq!(total(&second), total(&first), "the same numbers come from memory");

    let sess_b = home.path().join(".claude/projects/-Users-u-w-proj/sess-b.jsonl");
    let line = "{\"type\":\"assistant\",\"sessionId\":\"sess-b\",\"timestamp\":\"2026-12-10T02:45:00.000Z\",\"requestId\":\"req_B3\",\"message\":{\"id\":\"msg_B3\",\"model\":\"claude-sonnet-5-5\",\"content\":[{\"type\":\"text\",\"text\":\"SECRET-CONVERSATION-TEXT\"}],\"usage\":{\"input_tokens\":3,\"cache_creation_input_tokens\":0,\"cache_read_input_tokens\":0,\"output_tokens\":4}}}\n";
    let mut text = std::fs::read_to_string(&sess_b).unwrap();
    text.push_str(line);
    std::fs::write(&sess_b, text).unwrap();
    set_mtime(&sess_b, now() - HOUR / 2);
    let third = reader.scan(home.path(), since);
    assert_eq!(reader.files_read(), 5, "only the changed file is read again");
    let b3 = find(&third, "2026-12-10T02:45:00.000Z");
    assert_eq!(b3.len(), 1);
    assert_eq!(b3[0].tokens, tokens(3, 0, 0, 0, 4));
    assert_eq!(find(&third, "2026-12-10T01:00:05.000Z").len(), 1, "re-reading sess-b does not count its copy of A1 again");

    std::fs::remove_file(home.path().join(".claude/projects/-Users-u-w-proj/sess-a/subagents/agent-1.jsonl")).unwrap();
    let fourth = reader.scan(home.path(), since);
    assert!(find(&fourth, "2026-12-10T02:30:00.000Z").is_empty(), "a removed file's numbers are gone");
    assert_eq!(reader.files_read(), 5, "removing a file reads nothing");
}

/// 8. フォルダが無いホーム(Codex を使わない・Claude Code を使わない)でも落ちず、空。
#[test]
fn ac104_11_a_home_without_records_gives_nothing() {
    let empty = tempfile::tempdir().unwrap();
    let mut reader = UsageLogReader::default();
    assert!(reader.scan(empty.path(), 0).is_empty());
    assert_eq!(reader.files_read(), 0);
    let report = aggregate(&[], &query(UsagePeriod::Days7, ProviderFilter::All), now(), TOKYO);
    let j = json(&report);
    assert_eq!(j["total"]["processed"], 0);
    assert_eq!(j["total"]["sessions"], 0);
    assert_eq!(j["series"].as_array().unwrap().len(), 7, "the days are there, with zeros");
    assert_eq!(j["unpriced_models"], false);
}

/// 9. 会話の中身(本文・ツールの入出力・cwd・ブランチ名・instructions)が、結果にも tracing の記録にも出ない(走査)。
#[test]
fn ac104_11_conversation_text_never_reaches_the_results_or_the_logs() {
    let logs = log_records();
    tracing::warn!(probe = "req104-log-capture", "the capture works");
    let home = home();
    let mut reader = UsageLogReader::default();
    let events = reader.scan(home.path(), 0);
    let mut outputs = vec![format!("{events:?}")];
    for period in [UsagePeriod::Hours24, UsagePeriod::Days7, UsagePeriod::Days30, UsagePeriod::Days90] {
        for provider in [ProviderFilter::All, ProviderFilter::Claude, ProviderFilter::Codex] {
            let report = aggregate(&events, &query(period, provider), now(), TOKYO);
            outputs.push(format!("{report:?}"));
            outputs.push(serde_json::to_string(&report).unwrap());
        }
    }
    for output in &outputs {
        for secret in ["SECRET", "please refactor", "tool_use", "/Users/u/w", "Bash", "instructions"] {
            assert!(!output.contains(secret), "{secret:?} must not be in the results: {output}");
        }
    }
    let logs = logs.lock().unwrap().join("\n");
    assert!(logs.contains("req104-log-capture"), "precondition: the log capture works");
    assert!(!logs.contains("SECRET"), "no conversation text in the logs: {logs}");
}

// ---------------------------------------------------------------------------
// AC-104-11 — 集計(期間・プロバイダ・日ごと)
// ---------------------------------------------------------------------------

/// 10. 期間の始まり(この Mac の時間帯): 24h=今の時の始まり − 23 時間・7d/30d/90d=今日を含む N 日の最初の 0 時。
#[test]
fn ac104_11_period_starts_follow_the_local_day() {
    assert_eq!(period_start_ms(UsagePeriod::Hours24, now(), TOKYO), ms("2026-12-09T13:00:00+09:00"));
    assert_eq!(period_start_ms(UsagePeriod::Days7, now(), TOKYO), tokyo_midnight("2026-12-04"));
    assert_eq!(period_start_ms(UsagePeriod::Days30, now(), TOKYO), tokyo_midnight("2026-11-11"));
    assert_eq!(period_start_ms(UsagePeriod::Days90, now(), TOKYO), tokyo_midnight("2026-09-12"));
    // UTC では日付が変わる時刻: Tokyo の 2026-12-10 01:00 = UTC 2026-12-09 16:00。
    assert_eq!(period_start_ms(UsagePeriod::Days7, ms("2026-12-09T16:00:00Z"), TOKYO), tokyo_midnight("2026-12-04"));
    assert_eq!(period_start_ms(UsagePeriod::Days7, ms("2026-12-09T16:00:00Z"), 0), ms("2026-12-03T00:00:00Z"));
}

/// 11. 7 日・全部: 合計(処理したトークン・セッション数・推定費用)・Totals・Tokens by type。
#[test]
fn ac104_11_seven_days_of_all_providers() {
    let home = home();
    let report = report(home.path(), UsagePeriod::Days7, ProviderFilter::All);
    let j = json(&report);
    assert_eq!(j["period"], "7d");
    assert_eq!(j["provider"], "all");
    assert_eq!(j["environment"], "all");
    assert_eq!(j["bucket"], "day");
    assert_eq!(j["start_ms"], tokyo_midnight("2026-12-04"));
    assert_eq!(j["end_ms"], now());
    let t = &j["total"];
    assert_eq!(t["sessions"], 3, "sess-a, sess-b and cx-1 (the subagent belongs to sess-a)");
    assert_eq!(t["input"], 3_170);
    assert_eq!(t["cache_write"], 3_100);
    assert_eq!(t["cache_read"], 40_600);
    assert_eq!(t["output"], 1_970);
    assert_eq!(t["processed"], 48_840, "input + cache write + cache read + output");
    assert_eq!(t["cached_input"], 40_600, "= cache read");
    assert_eq!(t["uncached_input"], 6_270, "= input + cache write");
    assert!(approx(t["cost_usd"].as_f64().unwrap(), 0.09404), "priced models only: {}", t["cost_usd"]);
    assert!(approx(t["cache_savings_usd"].as_f64().unwrap(), 0.192), "{}", t["cache_savings_usd"]);
    assert_eq!(j["unpriced_models"], true, "claude-unknown-9 and the Codex models have no price");
    assert_eq!(j["prices_as_of"], PRICES_AS_OF);
}

/// 12. プロバイダごと: Claude Code と Codex のセッション数・トークン・費用(Codex は費用が分からない)。
#[test]
fn ac104_11_per_provider_totals() {
    let home = home();
    let j = json(&report(home.path(), UsagePeriod::Days7, ProviderFilter::All));
    let providers = j["providers"].as_array().unwrap();
    let get = |name: &str| providers.iter().find(|p| p["provider"] == name).unwrap_or_else(|| panic!("{name}: {providers:?}")).clone();
    let claude = get("claude");
    assert_eq!(claude["sessions"], 2);
    assert_eq!(claude["processed"], 47_040);
    assert!(approx(claude["cost_usd"].as_f64().unwrap(), 0.09404));
    assert_eq!(claude["unpriced"], true, "claude-unknown-9");
    let codex = get("codex");
    assert_eq!(codex["sessions"], 1);
    assert_eq!(codex["processed"], 1_800);
    assert!(approx(codex["cost_usd"].as_f64().unwrap(), 0.0));
    assert_eq!(codex["unpriced"], true);
}

/// 13. プロバイダを選ぶと、合計・グラフ・Breakdown がその分だけになる。
#[test]
fn ac104_11_the_provider_filter_narrows_everything() {
    let home = home();
    let claude = json(&report(home.path(), UsagePeriod::Days7, ProviderFilter::Claude));
    assert_eq!(claude["provider"], "claude");
    assert_eq!(claude["total"]["processed"], 47_040);
    assert_eq!(claude["total"]["sessions"], 2);
    assert!(approx(claude["total"]["cost_usd"].as_f64().unwrap(), 0.09404));
    assert_eq!(claude["providers"].as_array().unwrap().iter().map(|p| p["provider"].clone()).collect::<Vec<_>>(), [serde_json::json!("claude")]);
    let series: u64 = claude["series"].as_array().unwrap().iter().map(|p| p["processed"].as_u64().unwrap()).sum();
    assert_eq!(series, 47_040);
    assert!(claude["models"].as_array().unwrap().iter().all(|m| m["provider"] == "claude"));

    let codex_report = report(home.path(), UsagePeriod::Days7, ProviderFilter::Codex);
    let codex = json(&codex_report);
    assert_eq!(codex["total"]["processed"], 1_800);
    assert_eq!(codex["total"]["sessions"], 1);
    assert!(approx(codex["total"]["cost_usd"].as_f64().unwrap(), 0.0));
    assert!(approx(codex["total"]["cache_savings_usd"].as_f64().unwrap(), 0.0), "no price, no savings");
    assert_eq!(codex["total"]["cached_input"], 600);
    assert_eq!(codex["unpriced_models"], true);
    let models = model_rows(&codex_report);
    assert_eq!(models, BTreeMap::from([("gpt-5.5".to_string(), (1_200, None)), ("gpt-5.5-codex".to_string(), (600, None))]));
}

/// 14. 日ごと(7 日): この Mac の時間帯の 0 時で区切った 7 本(古い順)。UTC では前の日の行(Tokyo の 12-10 01:00)が 12-10 に入る。
#[test]
fn ac104_11_daily_series_use_local_days() {
    let home = home();
    let j = json(&report(home.path(), UsagePeriod::Days7, ProviderFilter::All));
    let series = j["series"].as_array().unwrap();
    assert_eq!(series.len(), 7);
    let starts: Vec<u64> = series.iter().map(|p| p["start_ms"].as_u64().unwrap()).collect();
    let days = ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];
    assert_eq!(starts, days.map(tokyo_midnight));
    let processed: Vec<u64> = series.iter().map(|p| p["processed"].as_u64().unwrap()).collect();
    assert_eq!(processed, [0, 0, 0, 0, 0, 13_000, 35_840]);
    assert!(approx(series[5]["cost_usd"].as_f64().unwrap(), 0.06));
    assert!(approx(series[6]["cost_usd"].as_f64().unwrap(), 0.03404));
}

/// 15. 24 時間: 1 時間ずつ 24 本(最後の 1 本が今の時)。期間より前の行(12-09 03:00Z)は入らない。
#[test]
fn ac104_11_twenty_four_hours_are_hourly() {
    let home = home();
    let j = json(&report(home.path(), UsagePeriod::Hours24, ProviderFilter::All));
    assert_eq!(j["period"], "24h");
    assert_eq!(j["bucket"], "hour");
    let series = j["series"].as_array().unwrap();
    assert_eq!(series.len(), 24);
    let start = ms("2026-12-09T04:00:00Z");
    for (i, point) in series.iter().enumerate() {
        assert_eq!(point["start_ms"].as_u64().unwrap(), start + i as u64 * HOUR, "hour {i}");
    }
    let mut expected = [0u64; 24];
    expected[12] = 300; // A2 2026-12-09T16:00Z
    expected[20] = 2_000; // B2 00:00Z + Codex 00:01Z・00:05Z
    expected[21] = 33_400; // A1 01:00:05Z
    expected[22] = 140; // N1・N2 02:00Z + S1 02:30Z
    let processed: Vec<u64> = series.iter().map(|p| p["processed"].as_u64().unwrap()).collect();
    assert_eq!(processed, expected);
    assert_eq!(j["total"]["processed"], 35_840, "B1 (2026-12-09T03:00Z) is before the 24 hours");
    assert_eq!(j["total"]["sessions"], 3);
}

/// 16. 30 日と 90 日: 古い行(12-01)が入る・本数が日数に合う。
#[test]
fn ac104_11_thirty_and_ninety_days() {
    let home = home();
    for (period, days, label) in [(UsagePeriod::Days30, 30usize, "30d"), (UsagePeriod::Days90, 90, "90d")] {
        let j = json(&report(home.path(), period, ProviderFilter::All));
        assert_eq!(j["period"], label);
        assert_eq!(j["series"].as_array().unwrap().len(), days, "{label}");
        assert_eq!(j["total"]["processed"], 49_040, "{label}: A5 (2026-12-01) is in");
        assert!(approx(j["total"]["cost_usd"].as_f64().unwrap(), 0.09644), "{label}: {}", j["total"]["cost_usd"]);
        let last = j["series"].as_array().unwrap().last().unwrap()["start_ms"].as_u64().unwrap();
        assert_eq!(last, tokyo_midnight("2026-12-10"), "{label}: the last day is today");
    }
}

/// 17. Breakdown(Model): モデルごとのトークンと費用。名前は日付と `[1m]` を外した名前でまとめる。費用の分からないモデルは null。
#[test]
fn ac104_11_per_model_breakdown() {
    let home = home();
    let report = report(home.path(), UsagePeriod::Days7, ProviderFilter::All);
    let rows = model_rows(&report);
    let names: Vec<&str> = rows.keys().map(String::as_str).collect();
    assert_eq!(
        names,
        ["claude-fable-5-2", "claude-haiku-4-5", "claude-opus-5-5", "claude-sonnet-5-5", "claude-unknown-9", "gpt-5.5", "gpt-5.5-codex"]
    );
    let check = |name: &str, processed: u64, cost: Option<f64>| {
        let (p, c) = rows[name];
        assert_eq!(p, processed, "{name}");
        match (c, cost) {
            (Some(a), Some(b)) => assert!(approx(a, b), "{name}: {a} vs {b}"),
            (None, None) => {}
            other => panic!("{name}: {other:?}"),
        }
    };
    check("claude-opus-5-5", 33_400, Some(0.0325));
    check("claude-haiku-4-5", 300, Some(0.0007));
    check("claude-sonnet-5-5", 140, Some(0.00084));
    check("claude-fable-5-2", 13_000, Some(0.06));
    check("claude-unknown-9", 200, None);
    check("gpt-5.5", 1_200, None);
    check("gpt-5.5-codex", 600, None);
    let j = json(&report);
    let gpt = j["models"].as_array().unwrap().iter().find(|m| m["model"] == "gpt-5.5").unwrap().clone();
    assert_eq!(gpt["provider"], "codex");
    assert_eq!(gpt["cost_usd"], serde_json::Value::Null, "shown as — (A6)");
}

/// 18. 環境: ステージ1 は `all` と `local` が同じ中身(リモートはステージ2)。
#[test]
fn ac104_11_local_and_all_environments_are_the_same_in_stage_1() {
    let home = home();
    let events = UsageLogReader::default().scan(home.path(), 0);
    let all = aggregate(&events, &UsageQuery { period: UsagePeriod::Days7, provider: ProviderFilter::All, environment: EnvironmentFilter::All }, now(), TOKYO);
    let local = aggregate(&events, &UsageQuery { period: UsagePeriod::Days7, provider: ProviderFilter::All, environment: EnvironmentFilter::Local }, now(), TOKYO);
    let (mut a, mut l) = (json(&all), json(&local));
    assert_eq!(l["environment"], "local");
    a.as_object_mut().unwrap().remove("environment");
    l.as_object_mut().unwrap().remove("environment");
    assert_eq!(a, l);
}

/// 19. `usage_report` の引数の JSON の名前(周回2 の TS が送る)。ほかの名前は受けない。
#[test]
fn ac104_11_query_names_in_json() {
    for (name, period) in [("24h", UsagePeriod::Hours24), ("7d", UsagePeriod::Days7), ("30d", UsagePeriod::Days30), ("90d", UsagePeriod::Days90)] {
        assert_eq!(serde_json::from_str::<UsagePeriod>(&format!("\"{name}\"")).unwrap(), period);
        assert_eq!(serde_json::to_value(period).unwrap(), serde_json::json!(name));
    }
    for (name, provider) in [("all", ProviderFilter::All), ("claude", ProviderFilter::Claude), ("codex", ProviderFilter::Codex)] {
        assert_eq!(serde_json::from_str::<ProviderFilter>(&format!("\"{name}\"")).unwrap(), provider);
    }
    for (name, env) in [("all", EnvironmentFilter::All), ("local", EnvironmentFilter::Local)] {
        assert_eq!(serde_json::from_str::<EnvironmentFilter>(&format!("\"{name}\"")).unwrap(), env);
    }
    assert_eq!(serde_json::to_value(Bucket::Hour).unwrap(), serde_json::json!("hour"));
    assert_eq!(serde_json::to_value(Bucket::Day).unwrap(), serde_json::json!("day"));
    assert_eq!(serde_json::to_value(Provider::Claude).unwrap(), serde_json::json!("claude"));
    assert_eq!(serde_json::to_value(Provider::Codex).unwrap(), serde_json::json!("codex"));
    for bad in ["\"1y\"", "\"7D\"", "\"week\"", "7"] {
        assert!(serde_json::from_str::<UsagePeriod>(bad).is_err(), "{bad}");
    }
    assert!(serde_json::from_str::<ProviderFilter>("\"openai\"").is_err());
    assert!(serde_json::from_str::<EnvironmentFilter>("\"mini\"").is_err(), "remote machines come in stage 2");
}

/// 20. `usage_report` の JSON の欄の名前(周回2 の TS が読む形)。
#[test]
fn ac104_11_the_report_has_the_agreed_json_shape() {
    let home = home();
    let j = json(&report(home.path(), UsagePeriod::Days7, ProviderFilter::All));
    let keys = |v: &serde_json::Value| -> Vec<String> {
        let mut k: Vec<String> = v.as_object().unwrap_or_else(|| panic!("object: {v}")).keys().cloned().collect();
        k.sort();
        k
    };
    // 要件104 ステージ2 で改めた(2026-12-14・追補a の A7=仕様の変更に合わせる変更): リモートのマシンの状態の一覧 `remotes` を足す
    // (ステージ1 の `aggregate` は空の一覧。中身の形は acceptance_req104_remote_merge.rs)。前の期待=`remotes` の無い 12 の欄。
    assert_eq!(
        keys(&j),
        ["bucket", "end_ms", "environment", "models", "period", "prices_as_of", "provider", "providers", "remotes", "series", "start_ms", "total", "unpriced_models"]
    );
    assert_eq!(j["remotes"], serde_json::json!([]), "this Mac's numbers alone: no hosts");
    assert_eq!(
        keys(&j["total"]),
        ["cache_read", "cache_savings_usd", "cache_write", "cached_input", "cost_usd", "input", "output", "processed", "sessions", "uncached_input"]
    );
    assert_eq!(keys(&j["providers"][0]), ["cost_usd", "processed", "provider", "sessions", "unpriced"]);
    assert_eq!(keys(&j["series"][0]), ["cost_usd", "processed", "start_ms"]);
    assert_eq!(keys(&j["models"][0]), ["cost_usd", "model", "processed", "provider"]);
}

// ---------------------------------------------------------------------------
// AC-104-12 — 価格表(A6)
// ---------------------------------------------------------------------------

/// 21. 公開の API の価格(2026-11-03 時点・USD / 100 万トークン): 入力・キャッシュ書き 5 分・キャッシュ読み・出力。1 時間の書きは入力 × 2。
#[test]
fn ac104_12_the_price_table() {
    assert_eq!(PRICES_AS_OF, "2026-11-03");
    let table: &[(&[&str], [f64; 4])] = &[
        (&["claude-fable-5-2", "claude-mythos-5-2"], [8.0, 10.0, 0.20, 40.0]),
        (&["claude-fable-5-1", "claude-mythos-5-1"], [10.0, 12.5, 0.25, 50.0]),
        (&["claude-fable-5", "claude-mythos-5"], [10.0, 12.5, 1.00, 50.0]),
        (&["claude-opus-5-5"], [4.0, 5.0, 0.20, 20.0]),
        (&["claude-opus-5", "claude-opus-4-8", "claude-opus-4-7", "claude-opus-4-6"], [5.0, 6.25, 0.50, 25.0]),
        (&["claude-sonnet-5-5"], [2.0, 2.5, 0.10, 10.0]),
        (&["claude-sonnet-5"], [2.0, 2.5, 0.20, 10.0]),
        (&["claude-sonnet-4-6"], [3.0, 3.75, 0.30, 15.0]),
        (&["claude-haiku-5-5"], [0.10, 0.125, 0.01, 0.50]),
        (&["claude-haiku-4-5"], [1.0, 1.25, 0.10, 5.0]),
    ];
    for (models, [input, cache_write_5m, cache_read, output]) in table {
        for model in *models {
            let price = price_of(model).unwrap_or_else(|| panic!("{model} is in the table"));
            assert_eq!(price, ModelPrice { input: *input, cache_write_5m: *cache_write_5m, cache_read: *cache_read, output: *output }, "{model}");
            assert!(approx(price.cache_write_1h(), input * 2.0), "{model}: the 1-hour write is twice the input");
        }
    }
}

/// 22. 名前の合わせ方: 完全一致のほか、末尾の日付(`-YYYYMMDD`)と角括弧の添え字(`[1m]`)を外して一致。前方一致はしない。表に無いモデルは None。
#[test]
fn ac104_12_model_names_are_matched_after_dropping_the_date_and_brackets() {
    assert_eq!(normalize_model_name("claude-haiku-4-5-20251001"), "claude-haiku-4-5");
    assert_eq!(normalize_model_name("claude-opus-5-5[1m]"), "claude-opus-5-5");
    assert_eq!(normalize_model_name("claude-fable-5-2-20261101[1m]"), "claude-fable-5-2");
    assert_eq!(normalize_model_name("gpt-5.5"), "gpt-5.5");
    assert_eq!(price_of("claude-haiku-4-5-20251001"), price_of("claude-haiku-4-5"));
    assert_eq!(price_of("claude-opus-5-5[1m]"), price_of("claude-opus-5-5"));
    assert_eq!(price_of("claude-sonnet-4-6-20260115[1m]"), price_of("claude-sonnet-4-6"));
    assert_ne!(price_of("claude-opus-5"), price_of("claude-opus-5-5"), "claude-opus-5 is not claude-opus-5-5");
    assert_ne!(price_of("claude-fable-5"), price_of("claude-fable-5-2"));
    for unknown in ["claude-unknown-9", "gpt-5.5", "gpt-5.5-codex", "<synthetic>", "", "claude-opus-5-5-extra", "claude-opus", "claude-opus-5-5-2026", "opus-5-5"] {
        assert_eq!(price_of(unknown), None, "{unknown:?} has no price");
    }
}

/// 23. 費用: 100 万トークンずつで単価どおり。1 時間の書きは入力 × 2。Cache savings=キャッシュ読み × (入力 − キャッシュ読み の単価)。
#[test]
fn ac104_12_costs_and_cache_savings() {
    let opus = price_of("claude-opus-5-5").unwrap();
    let m = 1_000_000;
    assert!(approx(cost_usd(&opus, &tokens(m, 0, 0, 0, 0)), 4.0));
    assert!(approx(cost_usd(&opus, &tokens(0, m, 0, 0, 0)), 5.0));
    assert!(approx(cost_usd(&opus, &tokens(0, 0, m, 0, 0)), 8.0), "1-hour write = input × 2");
    assert!(approx(cost_usd(&opus, &tokens(0, 0, 0, m, 0)), 0.2));
    assert!(approx(cost_usd(&opus, &tokens(0, 0, 0, 0, m)), 20.0));
    assert!(approx(cost_usd(&opus, &tokens(1000, 500, 1500, 30000, 400)), 0.0325), "A1 of the fixture");
    assert!(approx(cache_savings_usd(&opus, &tokens(0, 0, 0, m, 0)), 3.8));
    assert!(approx(cache_savings_usd(&opus, &tokens(m, m, m, 0, m)), 0.0), "no cache read, no savings");
    let fable = price_of("claude-fable-5-2[1m]").unwrap();
    assert!(approx(cost_usd(&fable, &tokens(1000, 1000, 0, 10000, 1000)), 0.06), "B1 of the fixture");
    assert!(approx(cache_savings_usd(&fable, &tokens(1000, 1000, 0, 10000, 1000)), 0.078));
}

/// 24. 表に無いモデルは合計の費用に入れず、印を立てる(Cache savings にも入れない)。表にあるモデルだけなら印は立たない。
#[test]
fn ac104_12_unpriced_models_stay_out_of_the_totals() {
    let at = now() - HOUR;
    let event = |model: &str, t: TokenCounts| -> UsageEvent {
        let mut events = parse_claude_lines(&format!(
            "{{\"type\":\"assistant\",\"sessionId\":\"s\",\"timestamp\":\"{}\",\"requestId\":\"r-{model}\",\"message\":{{\"id\":\"m-{model}\",\"model\":\"{model}\",\"usage\":{{\"input_tokens\":{},\"cache_creation_input_tokens\":{},\"cache_read_input_tokens\":{},\"output_tokens\":{}}}}}}}\n",
            chrono::DateTime::<chrono::Utc>::from(UNIX_EPOCH + Duration::from_millis(at)).to_rfc3339(),
            t.input,
            t.cache_write_5m,
            t.cache_read,
            t.output
        ));
        assert_eq!(events.len(), 1, "{model}");
        events.remove(0)
    };
    let priced = event("claude-opus-5-5", tokens(1_000_000, 0, 0, 1_000_000, 0));
    let unpriced = event("claude-unknown-9", tokens(1_000_000, 0, 0, 1_000_000, 1_000_000));
    let q = query(UsagePeriod::Days7, ProviderFilter::All);

    let only_priced = json(&aggregate(std::slice::from_ref(&priced), &q, now(), TOKYO));
    assert_eq!(only_priced["unpriced_models"], false);
    assert!(approx(only_priced["total"]["cost_usd"].as_f64().unwrap(), 4.2));
    assert!(approx(only_priced["total"]["cache_savings_usd"].as_f64().unwrap(), 3.8));

    let both = json(&aggregate(&[priced, unpriced], &q, now(), TOKYO));
    assert_eq!(both["unpriced_models"], true, "Some models have no price");
    assert!(approx(both["total"]["cost_usd"].as_f64().unwrap(), 4.2), "the unpriced model adds nothing to the cost");
    assert!(approx(both["total"]["cache_savings_usd"].as_f64().unwrap(), 3.8), "…nor to the savings");
    assert_eq!(both["total"]["processed"], 5_000_000, "its tokens are still counted");
    let unknown = both["models"].as_array().unwrap().iter().find(|m| m["model"] == "claude-unknown-9").unwrap().clone();
    assert_eq!(unknown["cost_usd"], serde_json::Value::Null);
    let day_cost: f64 = both["series"].as_array().unwrap().iter().map(|p| p["cost_usd"].as_f64().unwrap()).sum();
    assert!(approx(day_cost, 4.2), "the daily costs leave it out too");
}
