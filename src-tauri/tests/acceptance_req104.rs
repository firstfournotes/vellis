//! 要件104 ステージ1 周回1 の受け入れテスト(Rust の側)— `/cost` の読み方・結果の検査・呼ぶ時・棒の元の生データ(docs/requirements/req-104.md
//! 契約1 の 1a・契約3・契約4・追補a の A9。AC-104-1・2・3 と、契約1 の 1a / 4 の Rust の半分)。
//! 記録の読み・集計・価格表(AC-104-11・12)は `acceptance_req104_usage.rs`、窓・gate・安全(AC-104-8・10 の Rust の側)は `acceptance_req104_window.rs`。
//!
//! ## 作りの形(テストが求める名前と形。test-writer 2026-12-13。周回2 の TS はこの JSON をそのまま使う)
//!
//! ```text
//! src-tauri/src/agents/claude_cli.rs(既存に足す)
//!   pub const COST_ARGS: &[&str] = &["-p", "/cost", "--no-session-persistence", "--output-format", "json"];
//!   pub fn run_cost_json(program: &Path, cwd: &Path, timeout: Duration, path_env: Option<&str>) -> Result<String, AgentsFailure>
//!     // シェルを介さず `program COST_ARGS…` を作業フォルダ cwd(呼ぶ側がホームを渡す)で実行し、標準出力を返す。
//!     // 上限を超えたら process group ごと殺して TimedOut・終了コードが 0 でなければ Failed(run_agents_json と同じ)
//! src-tauri/src/agents/cost.rs(新しいファイル。agents/mod.rs に `pub mod cost;`)
//!   pub const COST_COMMAND_TIMEOUT: Duration = 20 s;
//!   pub const COST_MIN_AGE_ON_AGENTS_SHOWN: Duration = 5 min;   // Agents の窓を出した時
//!   pub const COST_MIN_AGE_ON_LIMITS_SHOWN: Duration = 1 min;   // Usage の窓で Limits を出した時
//!   #[derive(Clone, Debug, PartialEq, Serialize)] pub struct CostLimit { pub name: String, pub used_percentage: f64, pub resets: String }
//!   pub fn parse_cost_limits(text: &str) -> Vec<CostLimit>
//!   #[derive(Debug, PartialEq)] pub enum CostFailure { Run(AgentsFailure), Unreadable(String), NotCostResult, ModelCalled }
//!   pub fn check_cost_json(stdout: &str) -> Result<String, CostFailure>          // Ok = `result` の文
//!   pub fn cost_failure_message(failure: &CostFailure, searched: &str) -> String // 英語の 1 行
//!   #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)] #[serde(rename_all = "snake_case")]
//!   pub enum CostTrigger { AgentsShown, LimitsShown, Refresh }                   // JSON: "agents_shown" / "limits_shown" / "refresh"
//!   #[derive(Default)] pub struct CostState { … }
//!   impl CostState {
//!     pub fn begin(&mut self, trigger: CostTrigger, window_visible: bool, now_ms: u64) -> bool  // 呼ぶなら in flight にして true
//!     pub fn finish(&mut self, outcome: Result<String, String>, now_ms: u64)  // Ok = 検査済みの result の文・Err = 英語の 1 行
//!     pub fn snapshot(&self) -> CostSnapshot
//!   }
//!   #[derive(Clone, Debug, PartialEq, Serialize)] pub struct CostSnapshot {
//!     pub limits: Vec<CostLimit>, pub full_text: Option<String>, pub fetched_at_ms: Option<u64>,
//!     pub failure: Option<CostFailureNote>, pub fetching: bool }
//!   #[derive(Clone, Debug, PartialEq, Serialize)] pub struct CostFailureNote { pub message: String, pub at_ms: u64 }
//!   #[derive(Clone, Debug, PartialEq, Serialize)] pub struct RelayWeek { pub used_percentage: Option<f64>, pub resets_at: Option<u64>, pub received_at_ms: u64 }
//!   #[derive(Clone, Debug, PartialEq, Serialize)] pub struct UsageLimits { pub seven_day: Option<RelayWeek>, pub cost: CostSnapshot }
//!   pub fn limits_snapshot(usage: &UsageState, cost: &CostState) -> UsageLimits
//! src-tauri/src/agents/usage.rs(既存に足す)
//!   UsageState に `pub seven_day_received_at_ms: Option<u64>`(中継の seven_day を受けた時刻。seven_day の無い報告では変えない)
//! src-tauri/src/commands/usage.rs(新しいファイル。中身の固定は acceptance_req104_window.rs)
//!   #[tauri::command] async fn usage_limits(trigger: Option<CostTrigger>, window: Window, …) -> Result<UsageLimits, String>
//! ```
//!
//! `usage_limits` の JSON(周回2 の TS が読む形):
//! ```text
//! { "seven_day": { "used_percentage": 67.0, "resets_at": 1796335200, "received_at_ms": 1796000000000 } | null,
//!   "cost": { "limits": [ { "name": "Current week (all models)", "used_percentage": 67.0, "resets": "Dec 11 at 12am (Asia/Tokyo)" }, … ],
//!             "full_text": "You are currently using …" | null, "fetched_at_ms": 1796000000000 | null,
//!             "failure": { "message": "…", "at_ms": 1796000000000 } | null, "fetching": false } }
//! ```
//! five_hour は返さない(帯で使わない=契約1 の 6・#987)。
//!
//! ## 赤の源
//! `vellis_lib::agents::cost` が無く、`claude_cli::{COST_ARGS, run_cost_json}` と `UsageState::seven_day_received_at_ms` が無いので、このバイナリは
//! コンパイルで赤。ほかの統合テストのバイナリは巻き込まない。
//!
//! ## 判断の記録(test-writer 2026-12-13)
//! - 「前に取ってから N 分」は、**前の試み(成功でも失敗でも)が終わった時刻**から数える(`finish` の now_ms)。失敗が続くときに窓を出すたびに
//!   起動しないため(由谷「無駄なことは出来るだけやりたくない」)。Refresh はいつでも(in flight と隠れている時を除く)呼ぶ
//! - 窓が隠れている間は、どの呼ぶ時(Refresh を含む)でも呼ばない(`begin` に呼んだ窓が出ているかを渡す)
//! - 枠の名前は `/cost` の行の `: ` の前をそのまま(`Current week (all models)`)。棒の 1 行目にそのまま出せる。`(…)` の中のモデル名は TS が取る
//! - 全文の制御文字(タブと改行のほか。`\r` も)は Rust で捨てる(契約2 の 3。TS で描くときも HTML として解釈しない)
//! - `num_turns` / `total_cost_usd` が無い JSON も失敗にする(0 であることを確かめられない=モデルを呼んでいないと言えない)
//! - 中継の seven_day を受けた時刻は `UsageState` の別の欄に持つ(`RateWindow` は中継の JSON の形なので変えない)

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use vellis_lib::agents::claude_cli::{run_cost_json, AgentsFailure, COST_ARGS};
use vellis_lib::agents::cost::{
    check_cost_json, cost_failure_message, limits_snapshot, parse_cost_limits, CostFailure, CostLimit, CostState,
    CostTrigger, COST_COMMAND_TIMEOUT, COST_MIN_AGE_ON_AGENTS_SHOWN, COST_MIN_AGE_ON_LIMITS_SHOWN,
};
use vellis_lib::agents::usage::{AgentStatusReport, RateWindow, UsageState};
use vellis_lib::agents::CLAUDE_NOT_FOUND_MESSAGE;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn manifest_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn fixture_json() -> String {
    std::fs::read_to_string(manifest_dir().join("tests/fixtures/req104/cost-result.json")).expect("fixture cost-result.json")
}

fn fixture_value() -> serde_json::Value {
    serde_json::from_str(&fixture_json()).expect("the fixture is JSON")
}

/// 実機の `/cost` の `result` の文(fixture)。
fn fixture_result_text() -> String {
    fixture_value()["result"].as_str().expect("result is a string").to_string()
}

/// fixture の JSON の 1 つの欄を差し替えた文字列(`None` = 欄を消す)。
fn fixture_with(key: &str, value: Option<serde_json::Value>) -> String {
    let mut doc = fixture_value();
    let obj = doc.as_object_mut().unwrap();
    match value {
        Some(v) => {
            obj.insert(key.to_string(), v);
        }
        None => {
            obj.remove(key);
        }
    }
    serde_json::to_string(&doc).unwrap()
}

fn limit(name: &str, used: f64, resets: &str) -> CostLimit {
    CostLimit { name: name.to_string(), used_percentage: used, resets: resets.to_string() }
}

fn strip_line_comments(src: &str) -> String {
    src.lines()
        .map(|line| {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i + 1 < bytes.len() {
                if bytes[i] == b'/' && bytes[i + 1] == b'/' && (i == 0 || bytes[i - 1] != b':') {
                    return &line[..i];
                }
                i += 1;
            }
            line
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn code_of(rel: &str) -> String {
    strip_line_comments(&std::fs::read_to_string(manifest_dir().join(rel)).unwrap_or_default())
}

fn matching_close(code: &str, open: usize) -> usize {
    let mut depth = 0usize;
    for (i, c) in code[open..].char_indices() {
        match c {
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return open + i;
                }
            }
            _ => {}
        }
    }
    panic!("unbalanced bracket starting at byte {open}");
}

fn fn_body(code: &str, name: &str) -> String {
    let at = [format!("fn {name}("), format!("fn {name}<")]
        .iter()
        .filter_map(|needle| code.find(needle.as_str()))
        .min()
        .unwrap_or_else(|| panic!("source must define `fn {name}`"));
    let params_open = code[at..].find('(').unwrap() + at;
    let params_close = matching_close(code, params_open);
    let open = code[params_close..].find('{').expect("fn must have a body") + params_close;
    let close = matching_close(code, open);
    code[open + 1..close].to_string()
}

fn all_rust_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, String)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut paths: Vec<_> = entries.flatten().map(|e| e.path()).collect();
        paths.sort();
        for path in paths {
            if path.is_dir() {
                walk(&path, base, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, strip_line_comments(&std::fs::read_to_string(&path).unwrap_or_default())));
            }
        }
    }
    let base = manifest_dir().join("src");
    let mut out = Vec::new();
    walk(&base, &base, &mut out);
    out
}

fn make_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

const MIN: u64 = 60_000;
const T0: u64 = 1_796_000_000_000;

/// 一度取り終えた CostState(T0 に Agents の窓を出して取り、T0 + 4 秒に終わった)。
fn fetched_once() -> CostState {
    let mut state = CostState::default();
    assert!(state.begin(CostTrigger::AgentsShown, true, T0), "nothing fetched yet: the first show fetches");
    state.finish(Ok(fixture_result_text()), T0 + 4_000);
    state
}

// ---------------------------------------------------------------------------
// AC-104-1 — parse_cost_limits(契約3 の 4)
// ---------------------------------------------------------------------------

/// 1. 実機の `/cost` の文(fixture)から 2 本: 名前・%・リセットの文。内訳の行(`43%  Start fresh …`)は枠にしない。
#[test]
fn ac104_1_parse_cost_limits_reads_the_two_bars_of_the_real_output() {
    let limits = parse_cost_limits(&fixture_result_text());
    assert_eq!(
        limits,
        vec![
            limit("Current week (all models)", 67.0, "Dec 11 at 12am (Asia/Tokyo)"),
            limit("Current week (Fable)", 18.0, "Dec 11 at 12am (Asia/Tokyo)"),
        ]
    );
}

/// 2. 小数の %(`67.5% used`)と、分のあるリセットの文。
#[test]
fn ac104_1_a_decimal_percentage_is_read() {
    let text = "Current week (all models): 67.5% used · resets Dec 11 at 3:30pm (Asia/Tokyo)\n";
    assert_eq!(parse_cost_limits(text), vec![limit("Current week (all models)", 67.5, "Dec 11 at 3:30pm (Asia/Tokyo)")]);
    let text = "Current week (Fable): 0.5% used · resets Dec 11 at 12am (Asia/Tokyo)";
    assert_eq!(parse_cost_limits(text), vec![limit("Current week (Fable)", 0.5, "Dec 11 at 12am (Asia/Tokyo)")], "no trailing newline");
}

/// 3. 3 本以上: 出た順のまま全部。
#[test]
fn ac104_1_three_or_more_limits_keep_their_order() {
    let text = "You are currently using your subscription to power your Claude Code usage\n\n\
                Current session: 12% used · resets 4pm (Asia/Tokyo)\n\
                Current week (all models): 67% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Fable): 18% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Sonnet): 5% used · resets Dec 12 at 9am (Asia/Tokyo)\n\n\
                What's contributing to your usage?\n";
    let limits = parse_cost_limits(text);
    let names: Vec<&str> = limits.iter().map(|l| l.name.as_str()).collect();
    assert_eq!(names, ["Current session", "Current week (all models)", "Current week (Fable)", "Current week (Sonnet)"]);
    assert_eq!(limits[0], limit("Current session", 12.0, "4pm (Asia/Tokyo)"));
    assert_eq!(limits[3], limit("Current week (Sonnet)", 5.0, "Dec 12 at 9am (Asia/Tokyo)"));
}

/// 4. 0 本: 形が違う(API キーの利用者・文言が変わった)なら空。全文は別に残る(契約3 の 5 は CostState の側)。
#[test]
fn ac104_1_no_limit_lines_give_an_empty_list() {
    assert!(parse_cost_limits("").is_empty());
    assert!(parse_cost_limits("You are currently using an API key.\nTotal cost: $1.23\n").is_empty());
    for changed in [
        "Current week (all models): 67 percent used · resets Dec 11 at 12am (Asia/Tokyo)",
        "Current week (all models) 67% used · resets Dec 11 at 12am (Asia/Tokyo)",
        "Current week (all models): 67% used",
        "Weekly (all models): 67% used · resets Dec 11 at 12am (Asia/Tokyo)",
        "  43%  Start fresh when you switch tasks · run /clear",
        "Last 24h · 9037 requests · 18 sessions",
    ] {
        assert!(parse_cost_limits(changed).is_empty(), "not a limit line: {changed:?}");
    }
}

/// 5. 範囲の外の %(100 を超える・負)は捨てる。0 と 100 は残す。ほかの行は読む。
#[test]
fn ac104_1_percentages_outside_0_to_100_are_dropped() {
    let text = "Current week (all models): 101% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Fable): 100% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Sonnet): 0% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Haiku): -3% used · resets Dec 11 at 12am (Asia/Tokyo)\n\
                Current week (Opus): 100.5% used · resets Dec 11 at 12am (Asia/Tokyo)\n";
    assert_eq!(
        parse_cost_limits(text),
        vec![
            limit("Current week (Fable)", 100.0, "Dec 11 at 12am (Asia/Tokyo)"),
            limit("Current week (Sonnet)", 0.0, "Dec 11 at 12am (Asia/Tokyo)"),
        ]
    );
}

/// 6. 改行が CRLF でも、リセットの文の末尾に `\r` が残らない。
#[test]
fn ac104_1_crlf_lines_leave_no_carriage_return() {
    let text = "Current week (all models): 67% used · resets Dec 11 at 12am (Asia/Tokyo)\r\nCurrent week (Fable): 18% used · resets Dec 11 at 12am (Asia/Tokyo)\r\n";
    assert_eq!(
        parse_cost_limits(text),
        vec![
            limit("Current week (all models)", 67.0, "Dec 11 at 12am (Asia/Tokyo)"),
            limit("Current week (Fable)", 18.0, "Dec 11 at 12am (Asia/Tokyo)"),
        ]
    );
}

// ---------------------------------------------------------------------------
// AC-104-2 — 結果の検査と、失敗のときに前の棒を残す(契約3 の 3・5・6・7)
// ---------------------------------------------------------------------------

/// 7. 実機の形(fixture)は通り、`result` の文が返る。
#[test]
fn ac104_2_the_real_result_passes_the_check() {
    assert_eq!(check_cost_json(&fixture_json()), Ok(fixture_result_text()));
}

/// 8. `/cost` の結果でない(`local_command` が `cost` でない・無い・`type` が `result` でない)は失敗。
#[test]
fn ac104_2_a_result_of_another_command_is_a_failure() {
    for (case, json) in [
        ("local_command=context", fixture_with("local_command", Some(serde_json::json!("context")))),
        ("no local_command", fixture_with("local_command", None)),
        ("type=assistant", fixture_with("type", Some(serde_json::json!("assistant")))),
        ("no type", fixture_with("type", None)),
    ] {
        assert_eq!(check_cost_json(&json), Err(CostFailure::NotCostResult), "{case}");
    }
}

/// 9. モデルを呼んだしるし(`num_turns` が 0 でない・`total_cost_usd` が 0 でない)は失敗。欄が無いのも失敗(0 と確かめられない)。
#[test]
fn ac104_2_signs_of_a_model_call_are_a_failure() {
    for (case, json) in [
        ("num_turns=1", fixture_with("num_turns", Some(serde_json::json!(1)))),
        ("total_cost_usd=0.0012", fixture_with("total_cost_usd", Some(serde_json::json!(0.0012)))),
        ("both", fixture_with("num_turns", Some(serde_json::json!(3))).replace("\"total_cost_usd\":0", "\"total_cost_usd\":0.5")),
    ] {
        assert_eq!(check_cost_json(&json), Err(CostFailure::ModelCalled), "{case}");
    }
    for (case, json) in [
        ("no num_turns", fixture_with("num_turns", None)),
        ("no total_cost_usd", fixture_with("total_cost_usd", None)),
        ("num_turns is text", fixture_with("num_turns", Some(serde_json::json!("0")))),
    ] {
        assert!(check_cost_json(&json).is_err(), "{case}: 0 cannot be confirmed, so it is not used");
    }
    assert_eq!(
        check_cost_json(&fixture_with("total_cost_usd", Some(serde_json::json!(0.0)))),
        Ok(fixture_result_text()),
        "0.0 is the same as 0"
    );
}

/// 10. JSON が壊れている・JSON の object でない・`result` が文でないは失敗。
#[test]
fn ac104_2_broken_json_is_a_failure() {
    for broken in ["", "{", "not json at all", "Error: something went wrong\n"] {
        assert!(matches!(check_cost_json(broken), Err(CostFailure::Unreadable(_))), "{broken:?}");
    }
    assert!(check_cost_json("[]").is_err(), "an array is not the result object");
    assert!(check_cost_json("null").is_err());
    assert!(check_cost_json(&fixture_with("result", Some(serde_json::json!(42)))).is_err(), "result must be text");
    assert!(check_cost_json(&fixture_with("result", None)).is_err(), "no result");
}

/// 11. 失敗したら前の棒・全文・取った時刻を残し、失敗の 1 行と時刻を付ける。次に取れたら失敗の印は消える。
#[test]
fn ac104_2_a_failure_keeps_the_previous_bars_and_marks_them_stale() {
    let mut state = fetched_once();
    let before = state.snapshot();
    assert_eq!(before.limits.len(), 2);
    assert_eq!(before.fetched_at_ms, Some(T0 + 4_000));
    assert_eq!(before.failure, None);
    assert!(!before.fetching);

    assert!(state.begin(CostTrigger::Refresh, true, T0 + 10 * MIN));
    state.finish(Err("Claude Code was not found.".to_string()), T0 + 10 * MIN + 100);
    let after = state.snapshot();
    assert_eq!(after.limits, before.limits, "the previous bars stay");
    assert_eq!(after.full_text, before.full_text, "the previous full text stays");
    assert_eq!(after.fetched_at_ms, Some(T0 + 4_000), "the time of the last good fetch stays (Updated … ago · failed)");
    let failure = after.failure.expect("the failure is marked");
    assert_eq!(failure.message, "Claude Code was not found.");
    assert_eq!(failure.at_ms, T0 + 10 * MIN + 100);
    assert!(!after.fetching);

    assert!(state.begin(CostTrigger::Refresh, true, T0 + 20 * MIN));
    let text = fixture_result_text().replace("67% used", "70% used");
    state.finish(Ok(text), T0 + 20 * MIN + 100);
    let again = state.snapshot();
    assert_eq!(again.failure, None, "a good fetch clears the failure");
    assert_eq!(again.limits[0].used_percentage, 70.0);
    assert_eq!(again.fetched_at_ms, Some(T0 + 20 * MIN + 100));
}

/// 12. 一度も取れていないうちの失敗: 棒は無く、失敗の 1 行だけ(要件94 契約11 と同じ形の 1 行は TS が出す)。
#[test]
fn ac104_2_a_failure_before_any_fetch_has_no_bars() {
    let mut state = CostState::default();
    let empty = state.snapshot();
    assert!(empty.limits.is_empty() && empty.full_text.is_none() && empty.fetched_at_ms.is_none() && empty.failure.is_none());
    assert!(state.begin(CostTrigger::AgentsShown, true, T0));
    state.finish(Err("Could not read the plan limits.".to_string()), T0 + 1_000);
    let snap = state.snapshot();
    assert!(snap.limits.is_empty());
    assert_eq!(snap.full_text, None);
    assert_eq!(snap.fetched_at_ms, None);
    assert_eq!(snap.failure.map(|f| (f.message, f.at_ms)), Some(("Could not read the plan limits.".to_string(), T0 + 1_000)));
}

/// 13. 読めないとき(result はあるが枠の行が 0 本): 棒は出さず、全文は残す(契約3 の 5)。失敗ではない。
#[test]
fn ac104_2_a_result_without_limit_lines_keeps_the_full_text_and_no_bars() {
    let mut state = fetched_once();
    assert!(state.begin(CostTrigger::Refresh, true, T0 + 10 * MIN));
    let text = "You are currently using an API key.\nTotal cost: $1.23\n";
    state.finish(Ok(text.to_string()), T0 + 10 * MIN + 50);
    let snap = state.snapshot();
    assert!(snap.limits.is_empty(), "no bar from an output without limit lines");
    assert_eq!(snap.full_text.as_deref(), Some(text));
    assert_eq!(snap.failure, None, "the output was read; only its form has no limits");
    assert_eq!(snap.fetched_at_ms, Some(T0 + 10 * MIN + 50));
}

/// 14. 全文の制御文字はタブと改行のほか捨てる(`\r`・ESC・BEL)。中身はそのまま。
#[test]
fn ac104_2_control_characters_are_removed_from_the_full_text() {
    let mut state = CostState::default();
    assert!(state.begin(CostTrigger::Refresh, true, T0));
    state.finish(Ok("Current week (all models): 67% used · resets Dec 11 at 12am (Asia/Tokyo)\r\n\u{1b}[31mred\u{1b}[0m\tcol\u{7}\n<b>x</b>".to_string()), T0 + 1);
    let snap = state.snapshot();
    assert_eq!(
        snap.full_text.as_deref(),
        Some("Current week (all models): 67% used · resets Dec 11 at 12am (Asia/Tokyo)\n[31mred[0m\tcol\n<b>x</b>"),
        "control characters other than tab and newline are dropped; the text is kept as text"
    );
    assert_eq!(snap.limits, vec![limit("Current week (all models)", 67.0, "Dec 11 at 12am (Asia/Tokyo)")]);
}

/// 15. 失敗の 1 行は英語(要件35)。`claude` が無いときは要件94 契約11 と同じ書き出し。
#[test]
fn ac104_2_failure_messages_are_english_lines() {
    let not_found = cost_failure_message(&CostFailure::Run(AgentsFailure::NotFound), "/opt/homebrew/bin:/usr/local/bin");
    assert!(not_found.starts_with(CLAUDE_NOT_FOUND_MESSAGE), "{not_found}");
    assert!(not_found.contains("/opt/homebrew/bin:/usr/local/bin"), "says where it looked: {not_found}");
    for failure in [
        CostFailure::Run(AgentsFailure::TimedOut),
        CostFailure::Run(AgentsFailure::Failed { exit_code: Some(1), stderr_first_line: "error: x".into() }),
        CostFailure::Unreadable("expected value at line 1 column 1".into()),
        CostFailure::NotCostResult,
        CostFailure::ModelCalled,
    ] {
        let message = cost_failure_message(&failure, "/usr/bin");
        assert!(!message.trim().is_empty(), "{failure:?}");
        assert!(!message.contains('\n'), "one line: {message:?}");
        assert!(message.is_ascii(), "English (要件35): {message:?}");
    }
    let timed_out = cost_failure_message(&CostFailure::Run(AgentsFailure::TimedOut), "");
    assert!(timed_out.contains("/cost"), "names what timed out: {timed_out}");
}

// ---------------------------------------------------------------------------
// AC-104-3 — 呼び方(固定の引数・シェルなし・ホーム・20 秒)と呼ぶ時(契約3 の 1・2・5 の 1)
// ---------------------------------------------------------------------------

/// 16. 定数: 引数は固定・上限 20 秒・呼び直すまでの間は 5 分と 1 分。
#[test]
fn ac104_3_the_arguments_and_limits_are_fixed() {
    assert_eq!(COST_ARGS, &["-p", "/cost", "--no-session-persistence", "--output-format", "json"]);
    assert_eq!(COST_COMMAND_TIMEOUT, Duration::from_secs(20));
    assert_eq!(COST_MIN_AGE_ON_AGENTS_SHOWN, Duration::from_secs(5 * 60));
    assert_eq!(COST_MIN_AGE_ON_LIMITS_SHOWN, Duration::from_secs(60));
}

/// 17. 実プロセス: 偽の claude が受けた引数は 1 つずつ固定のまま(シェルが分けたり展開したりしない)・作業フォルダは渡したフォルダ・標準出力が返る。
#[test]
fn ac104_3_run_cost_json_passes_the_fixed_arguments_without_a_shell_in_the_given_folder() {
    let dir = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    let fake = dir.path().join("claude");
    let out = dir.path().join("out.json");
    std::fs::write(&out, fixture_json()).unwrap();
    std::fs::write(
        &fake,
        format!(
            "#!/bin/sh\nfor a in \"$@\"; do printf '%s\\n' \"$a\"; done > \"$0.args\"\npwd -P > \"$0.cwd\"\ncat '{}'\n",
            out.display()
        ),
    )
    .unwrap();
    make_executable(&fake);
    let stdout = run_cost_json(&fake, home.path(), Duration::from_secs(10), None).expect("exit 0");
    assert_eq!(check_cost_json(&stdout), Ok(fixture_result_text()));
    let args = std::fs::read_to_string(dir.path().join("claude.args")).unwrap();
    let args: Vec<&str> = args.lines().collect();
    assert_eq!(args, COST_ARGS, "each argument arrives as it is (`/cost` is not split or expanded)");
    let cwd = std::fs::read_to_string(dir.path().join("claude.cwd")).unwrap();
    assert_eq!(Path::new(cwd.trim()), home.path().canonicalize().unwrap(), "runs in the folder given (the home)");
}

/// 18. 実プロセス: 上限を超えたら終わらせて TimedOut(5 秒寝る偽の claude に 1 秒の上限)。
#[test]
fn ac104_3_a_run_over_the_limit_is_ended_as_timed_out() {
    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("claude");
    std::fs::write(&fake, "#!/bin/sh\nsleep 5\necho '{}'\n").unwrap();
    make_executable(&fake);
    let started = Instant::now();
    let result = run_cost_json(&fake, dir.path(), Duration::from_secs(1), None);
    assert_eq!(result, Err(AgentsFailure::TimedOut));
    assert!(started.elapsed() < Duration::from_secs(4), "returns soon after the limit: {:?}", started.elapsed());
}

/// 19. 実プロセス: 終了コードが 0 でなければ Failed(終了コードと標準エラーの先頭 1 行)。無い実行ファイルは NotFound。
#[test]
fn ac104_3_a_failing_or_missing_claude_is_reported() {
    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("claude");
    std::fs::write(&fake, "#!/bin/sh\necho 'error: not logged in' >&2\nexit 2\n").unwrap();
    make_executable(&fake);
    assert_eq!(
        run_cost_json(&fake, dir.path(), Duration::from_secs(5), None),
        Err(AgentsFailure::Failed { exit_code: Some(2), stderr_first_line: "error: not logged in".into() })
    );
    assert_eq!(
        run_cost_json(&dir.path().join("no-such-claude"), dir.path(), Duration::from_secs(5), None),
        Err(AgentsFailure::NotFound)
    );
}

/// 20. 走査: `run_cost_json` はシェルを介さない(`sh -c` も `/bin/` も無い)・引数は COST_ARGS だけ。
#[test]
fn ac104_3_run_cost_json_uses_no_shell() {
    let cli = code_of("src/agents/claude_cli.rs");
    let body = fn_body(&cli, "run_cost_json");
    assert!(body.contains("COST_ARGS"), "the arguments are the fixed list: {body}");
    for needle in ["\"sh\"", "\"-c\"", "/bin/", "zsh", "bash"] {
        assert!(!body.contains(needle), "no shell: {needle:?} in {body}");
    }
}

/// 21. 呼ぶ時(時計を差し替える): Agents の窓を出した時は前に取ってから 5 分以上・Limits を出した時は 1 分以上・Refresh はいつでも。
#[test]
fn ac104_3_when_to_fetch_follows_the_trigger_and_the_age() {
    // AgentsShown: 前の試みが終わった T0 + 4 秒から数えて 5 分。
    let mut state = fetched_once();
    let done = T0 + 4_000;
    assert!(!state.begin(CostTrigger::AgentsShown, true, done + 5 * MIN - 1), "shown again within 5 minutes: no run");
    assert!(state.begin(CostTrigger::AgentsShown, true, done + 5 * MIN), "5 minutes or more: run");
    state.finish(Ok(fixture_result_text()), done + 5 * MIN + 10);

    // LimitsShown: 1 分。
    let mut state = fetched_once();
    assert!(!state.begin(CostTrigger::LimitsShown, true, done + MIN - 1), "Limits shown within a minute: no run");
    assert!(state.begin(CostTrigger::LimitsShown, true, done + MIN), "a minute or more: run");
    state.finish(Ok(fixture_result_text()), done + MIN + 10);

    // Refresh: 取ったすぐ後でも呼ぶ。
    let mut state = fetched_once();
    assert!(state.begin(CostTrigger::Refresh, true, done + 1), "Refresh always runs");

    // まだ一度も取っていなければ、どの呼ぶ時でも呼ぶ。
    for trigger in [CostTrigger::AgentsShown, CostTrigger::LimitsShown, CostTrigger::Refresh] {
        let mut fresh = CostState::default();
        assert!(fresh.begin(trigger, true, T0), "{trigger:?}: nothing fetched yet");
    }
}

/// 22. 失敗した試みも「前に取った」に数える(失敗が続いても窓を出すたびには起動しない)。Refresh は呼ぶ。
#[test]
fn ac104_3_a_failed_attempt_also_counts_as_the_last_fetch() {
    let mut state = CostState::default();
    assert!(state.begin(CostTrigger::AgentsShown, true, T0));
    state.finish(Err("Could not read the plan limits.".to_string()), T0 + 1_000);
    assert!(!state.begin(CostTrigger::AgentsShown, true, T0 + 1_000 + 2 * MIN), "within 5 minutes of the failed attempt");
    assert!(state.begin(CostTrigger::Refresh, true, T0 + 1_000 + 2 * MIN), "the person can always retry");
}

/// 23. 重ねない: 前の実行が終わる前は、Refresh を含めて呼ばない(`fetching` が立つ)。終われば呼べる。
#[test]
fn ac104_3_a_run_in_flight_is_never_doubled() {
    let mut state = CostState::default();
    assert!(state.begin(CostTrigger::Refresh, true, T0));
    assert!(state.snapshot().fetching, "the snapshot says a run is going");
    for trigger in [CostTrigger::AgentsShown, CostTrigger::LimitsShown, CostTrigger::Refresh] {
        assert!(!state.begin(trigger, true, T0 + 30 * MIN), "{trigger:?}: the previous run has not finished");
    }
    state.finish(Ok(fixture_result_text()), T0 + 30 * MIN + 1);
    assert!(!state.snapshot().fetching);
    assert!(state.begin(CostTrigger::Refresh, true, T0 + 30 * MIN + 2));
}

/// 24. 窓が隠れている間は、どの呼ぶ時でも呼ばない。
#[test]
fn ac104_3_nothing_runs_while_the_window_is_hidden() {
    for trigger in [CostTrigger::AgentsShown, CostTrigger::LimitsShown, CostTrigger::Refresh] {
        let mut fresh = CostState::default();
        assert!(!fresh.begin(trigger, false, T0), "{trigger:?} from a hidden window: no run");
        assert!(!fresh.snapshot().fetching, "{trigger:?}: nothing was started");
        let mut state = fetched_once();
        assert!(!state.begin(trigger, false, T0 + 24 * 60 * MIN), "{trigger:?}: hidden, however old the bars are");
    }
}

/// 25. 時間がたつだけでは呼ばない: 呼ぶ時は 3 つだけ(JSON の名前も固定。ほかの名前は受けない)。
#[test]
fn ac104_3_there_are_only_three_triggers() {
    for (name, trigger) in [
        ("agents_shown", CostTrigger::AgentsShown),
        ("limits_shown", CostTrigger::LimitsShown),
        ("refresh", CostTrigger::Refresh),
    ] {
        assert_eq!(serde_json::from_str::<CostTrigger>(&format!("\"{name}\"")).unwrap(), trigger);
        assert_eq!(serde_json::to_string(&trigger).unwrap(), format!("\"{name}\""));
    }
    for other in ["\"timer\"", "\"interval\"", "\"poll\"", "\"shown\"", "\"\"", "1"] {
        assert!(serde_json::from_str::<CostTrigger>(other).is_err(), "{other} is not a trigger");
    }
    // 3 つで全部(4 つ目が足されたらここがコンパイルで落ちる)。
    let exhaustive = |t: CostTrigger| match t {
        CostTrigger::AgentsShown | CostTrigger::LimitsShown | CostTrigger::Refresh => (),
    };
    exhaustive(CostTrigger::Refresh);
}

/// 26. 走査: `/cost` を実行する関数を呼ぶのは command(`commands/usage.rs`)だけ。ポーラー(state.rs・poll.rs)や時間の繰り返しからは呼ばない。
#[test]
fn ac104_3_only_the_command_runs_cost() {
    let sources = all_rust_sources();
    let callers: Vec<&str> = sources
        .iter()
        .filter(|(rel, code)| rel != "agents/claude_cli.rs" && code.contains("run_cost_json("))
        .map(|(rel, _)| rel.as_str())
        .collect();
    assert_eq!(callers, ["commands/usage.rs"], "only the command (asked by a window) runs /cost");
    for rel in ["agents/state.rs", "agents/poll.rs"] {
        let code = &sources.iter().find(|(r, _)| r == rel).expect(rel).1;
        assert!(!code.contains("CostState") && !code.contains("COST_ARGS"), "{rel}: the pollers never touch /cost");
    }
    let cost = code_of("src/agents/cost.rs");
    for needle in ["thread::spawn", "sleep(", "interval(", "Instant::now", "SystemTime::now"] {
        assert!(!cost.contains(needle), "agents/cost.rs keeps no clock or timer of its own (the time is passed in): {needle:?}");
    }
}

// ---------------------------------------------------------------------------
// 契約1 の 1a・契約4 — 棒の元の生データ(中継の seven_day と時刻・/cost)
// ---------------------------------------------------------------------------

fn seven_day_report(used: f64, resets_at: u64) -> AgentStatusReport {
    AgentStatusReport {
        session_id: Some("s".into()),
        seven_day: Some(RateWindow { used_percentage: Some(used), resets_at: Some(resets_at) }),
        five_hour: Some(RateWindow { used_percentage: Some(99.0), resets_at: Some(1) }),
        ..Default::default()
    }
}

/// 27. 中継の seven_day を受けた時刻を控える。seven_day の無い報告では変えない。
#[test]
fn ac104_4_the_relay_seven_day_keeps_the_time_it_came() {
    let mut usage = UsageState::default();
    assert_eq!(usage.seven_day_received_at_ms, None);
    usage.receive(seven_day_report(66.0, 1_796_335_200), 1_000);
    assert_eq!(usage.seven_day_received_at_ms, Some(1_000));
    usage.receive(AgentStatusReport { session_id: Some("t".into()), ..Default::default() }, 2_000);
    assert_eq!(usage.seven_day_received_at_ms, Some(1_000), "a report without seven_day leaves the time");
    usage.receive(seven_day_report(67.0, 1_796_335_200), 3_000);
    assert_eq!(usage.seven_day_received_at_ms, Some(3_000));
}

/// 28. `usage_limits` の JSON の形: seven_day(%・リセット・受けた時刻)と cost(枠の行・全文・取った時刻・失敗・取っている途中)。five_hour は無い。
#[test]
fn ac104_4_the_limits_snapshot_has_the_agreed_json_shape() {
    let mut usage = UsageState::default();
    usage.receive(seven_day_report(66.0, 1_796_335_200), T0 - 1_000);
    let cost = fetched_once();
    let snap = limits_snapshot(&usage, &cost);
    let json = serde_json::to_value(&snap).unwrap();
    let keys = |v: &serde_json::Value| -> Vec<String> {
        let mut k: Vec<String> = v.as_object().expect("object").keys().cloned().collect();
        k.sort();
        k
    };
    assert_eq!(keys(&json), ["cost", "seven_day"]);
    assert_eq!(json["seven_day"], serde_json::json!({ "used_percentage": 66.0, "resets_at": 1_796_335_200u64, "received_at_ms": T0 - 1_000 }));
    assert_eq!(keys(&json["cost"]), ["failure", "fetched_at_ms", "fetching", "full_text", "limits"]);
    assert_eq!(json["cost"]["limits"][0], serde_json::json!({ "name": "Current week (all models)", "used_percentage": 67.0, "resets": "Dec 11 at 12am (Asia/Tokyo)" }));
    assert_eq!(json["cost"]["limits"][1]["name"], "Current week (Fable)");
    assert_eq!(json["cost"]["full_text"], serde_json::json!(fixture_result_text()));
    assert_eq!(json["cost"]["fetched_at_ms"], serde_json::json!(T0 + 4_000));
    assert_eq!(json["cost"]["failure"], serde_json::Value::Null);
    assert_eq!(json["cost"]["fetching"], serde_json::json!(false));
    let text = json.to_string();
    assert!(!text.contains("five_hour"), "the five-hour window is not returned (契約1 の 6・#987): {text}");
    assert!(!text.contains("99.0"), "the relay's five_hour value is not in it: {text}");

    let mut failing = fetched_once();
    assert!(failing.begin(CostTrigger::Refresh, true, T0 + MIN));
    failing.finish(Err("Could not read the plan limits.".into()), T0 + MIN + 5);
    let json = serde_json::to_value(limits_snapshot(&usage, &failing)).unwrap();
    assert_eq!(json["cost"]["failure"], serde_json::json!({ "message": "Could not read the plan limits.", "at_ms": T0 + MIN + 5 }));
}

/// 29. 中継から seven_day を受けていなければ `seven_day` は null。`/cost` をまだ取っていなければ cost は空。
#[test]
fn ac104_4_nothing_received_gives_null_and_empty() {
    let usage = UsageState::default();
    let cost = CostState::default();
    let json = serde_json::to_value(limits_snapshot(&usage, &cost)).unwrap();
    assert_eq!(json["seven_day"], serde_json::Value::Null);
    assert_eq!(json["cost"]["limits"], serde_json::json!([]));
    assert_eq!(json["cost"]["full_text"], serde_json::Value::Null);
    assert_eq!(json["cost"]["fetched_at_ms"], serde_json::Value::Null);

    let mut only_five_hour = UsageState::default();
    only_five_hour.receive(
        AgentStatusReport { five_hour: Some(RateWindow { used_percentage: Some(10.0), resets_at: Some(5) }), ..Default::default() },
        10,
    );
    let json = serde_json::to_value(limits_snapshot(&only_five_hour, &cost)).unwrap();
    assert_eq!(json["seven_day"], serde_json::Value::Null, "five_hour alone does not make a week bar");
}

/// 30. 結果はメモリの中だけ(契約3 の 7): agents/cost.rs はファイルに書かない・読まない。
#[test]
fn ac104_4_the_cost_result_lives_in_memory_only() {
    let cost = code_of("src/agents/cost.rs");
    assert!(!cost.trim().is_empty(), "src-tauri/src/agents/cost.rs must exist");
    for needle in ["fs::write(", "File::create(", "OpenOptions", "read_to_string(", "fs::read(", "File::open(", "Command::new("] {
        assert!(!cost.contains(needle), "agents/cost.rs: {needle:?} — kept in memory, run only through claude_cli.rs");
    }
}
