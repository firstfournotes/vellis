//! 要件104 ステージ1 仕上げの見直し(2026-12-14 loop-item が直すと決めた指摘 1)の受け入れテスト(Rust の側)—
//! **別の窓が始めた `/cost` の終わりが伝わらない**。
//!
//! 起きていたこと: Agents の窓の `usage_limits({trigger:'agents_shown'})` で `/cost` が走っている間に、Usage の窓が
//! `usage_limits({trigger:'limits_shown'})` を呼ぶと、`CostState::begin` が false(重ねない)で `fetching: true` の写しがすぐ返り、
//! そのあと誰も知らせないので Usage の窓が `Updating…` のまま・Refresh が灰色のまま残る(逆向きも同じ)。
//! Usage の窓は capability が無く `listen` できない(要件104 の決めたこと 1)ので、イベントでなく**待つ**形で直す。
//!
//! docs/requirements/req-104.md 契約3 の 2(重ねない)・7(結果は全部の窓で 1 つ)・追補a の (h)。AC-104-3 の続き。
//!
//! ## 作りの形(テストが求める名前と形。test-writer 2026-12-14。implementer はこれに従う)
//!
//! ```text
//! src-tauri/src/agents/cost.rs(既存に足す)
//!   /// 走っている `/cost` の終わりを待つ上限(見直し 2 回目 A で改め=走る側の全体より長く、有限)
//!   pub const COST_WAIT_LIMIT: Duration = COST_COMMAND_TIMEOUT + 探しの上限(2 × AGENTS_COMMAND_TIMEOUT)+ 余裕 5 秒;  // = 35 秒
//!   /// アプリ全体で 1 つの CostState と、実行が終わった知らせ(std の Mutex + Condvar)。Send + Sync(Arc で窓の command から共有する)
//!   #[derive(Default)] pub struct SharedCostState { … }
//!   impl SharedCostState {
//!     pub fn begin(&self, trigger: CostTrigger, window_visible: bool, now_ms: u64) -> bool  // 中の CostState::begin をそのまま
//!     pub fn finish(&self, outcome: Result<String, String>, now_ms: u64)                 // 中の CostState::finish のあと、待っている全員を起こす
//!     pub fn snapshot(&self) -> CostSnapshot
//!     /// 実行が走っている間は(ロックを放して)終わるか `limit` が過ぎるまで待ち、そのあとの CostState をロックして返す。
//!     /// 走っていなければすぐ返す。上限が過ぎたら fetching: true のまま返す(呼んだ窓は次の呼び出しでまた見る)
//!     pub fn wait_while_fetching(&self, limit: Duration) -> MutexGuard<'_, CostState>
//!   }
//!   時計は持たない(既存の走査 ac104_3_only_the_command_runs_cost: `Instant::now`・`sleep(`・`thread::spawn` を cost.rs に書かない)。
//!   上限は `Condvar::wait_timeout_while` に `limit` を渡す形でよい(時刻は引数で差し替えられる=テストは短い上限で確かめる)
//! src-tauri/src/commands/usage.rs(既存を改める)
//!   UsageCommandState の `/cost` は SharedCostState(Arc で包んでよい)。`usage_limits` は、trigger が何でも(null でも)、
//!   自分が始めた実行でなければ `wait_while_fetching(COST_WAIT_LIMIT)` で走っている実行の終わりを待ってから、
//!   終わったあとの写しで `limits_snapshot(…)` を返す。待つのは非同期の実行のスレッドの外(`blocking(…)` の中)で
//! ```
//!
//! ## 赤の源
//! `vellis_lib::agents::cost::{SharedCostState, COST_WAIT_LIMIT}` が無いので、このバイナリはコンパイルで赤(未実装)。
//! ほかの統合テストのバイナリは巻き込まない。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 待つ仕組みは `agents/cost.rs` に置く(CostState の隣。同期の部品で、tauri に触れずに統合テストから確かめられる。
//!   commands/usage.rs は呼ぶだけ)。`MutexGuard<CostState>` を返すのは、command が今までどおり `limits_snapshot(usage, &cost)` を
//!   呼べるようにするため(既存の ac104_8 の形の走査の `limits_snapshot(` をそのまま満たす)
//! - (当初)上限は 20 秒(= `/cost` 1 回の上限 COST_COMMAND_TIMEOUT)とした。上限が過ぎたら `fetching: true` の写しを返す(固まらないことを優先)
//! - (見直し 2 回目 A・2026-12-14 loop-item が決めた直し方)20 秒では短い。走る側は `begin` のあと `claude_lookup()`
//!   (まだ探していないとき・NotFound の探し直しで `login_shell_path` が `-ilc` と `-lc` の 2 回=最大 `AGENTS_COMMAND_TIMEOUT` の 2 倍)
//!   → `/cost`(最大 20 秒)→ kill と後始末 → `finish` なので、20 秒で待つ側が先にやめると `fetching: true` が返り Updating… が残る。
//!   上限 = `COST_COMMAND_TIMEOUT` + `2 × AGENTS_COMMAND_TIMEOUT` + 余裕 5 秒(今は 20 + 10 + 5 = 35 秒)。定義は数字でなく式で書く
//!   (どちらかの定数が変わっても追従する)。doc コメントの「never longer」(=走る側より長く待たない)は誤りなので書かない
//! - 待つのは `blocking(…)`(spawn_blocking)の中に限る。非同期の実行のスレッドを 20 秒ふさぐと、ほかの窓の command が止まるため

use std::sync::mpsc;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use vellis_lib::agents::cost::{CostState, CostTrigger, SharedCostState, COST_COMMAND_TIMEOUT, COST_WAIT_LIMIT};
use vellis_lib::agents::AGENTS_COMMAND_TIMEOUT;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

fn manifest_dir() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

/// 実機の `/cost` の `result` の文(fixture。acceptance_req104.rs と同じもの)。
fn fixture_result_text() -> String {
    let json = std::fs::read_to_string(manifest_dir().join("tests/fixtures/req104/cost-result.json")).expect("fixture cost-result.json");
    let value: serde_json::Value = serde_json::from_str(&json).expect("the fixture is JSON");
    value["result"].as_str().expect("result is a string").to_string()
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

fn squash(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace()).collect()
}

const T0: u64 = 1_796_000_000_000;
/// 待つ側が待ちに入ってから、走っている側が終わるまでの間。
const RUN_TAKES: Duration = Duration::from_millis(300);
/// 「すぐ返った」とみなす上限(混んだ Mac でも余裕をみる)。
const PROMPT: Duration = Duration::from_secs(2);

/// Agents の窓が `agents_shown` で `/cost` を始めた(走っている)状態。
fn running() -> Arc<SharedCostState> {
    let shared = Arc::new(SharedCostState::default());
    assert!(shared.begin(CostTrigger::AgentsShown, true, T0), "nothing fetched yet: the first show runs /cost");
    assert!(shared.snapshot().fetching, "the run is going");
    shared
}

/// 別の窓の `usage_limits` の呼び出しをまねる: trigger があれば begin(走っているので false)→ 走っている実行の終わりを待つ。
/// 返すのは(待ったあとの写し・begin の答え・待った時間)。待ちに入る直前に `ready` を送る。
fn other_window_call(
    shared: Arc<SharedCostState>,
    trigger: Option<CostTrigger>,
    limit: Duration,
    ready: mpsc::Sender<()>,
) -> thread::JoinHandle<(vellis_lib::agents::cost::CostSnapshot, Option<bool>, Duration)> {
    thread::spawn(move || {
        let began = trigger.map(|t| shared.begin(t, true, T0 + 1_000));
        ready.send(()).unwrap();
        let start = Instant::now();
        let snapshot = shared.wait_while_fetching(limit).snapshot();
        (snapshot, began, start.elapsed())
    })
}

// ---------------------------------------------------------------------------
// 待つ上限
// ---------------------------------------------------------------------------

/// 1. 待つ上限は、走る側の全体(`claude` の探し=最大 2 × AGENTS_COMMAND_TIMEOUT と `/cost` 1 回=COST_COMMAND_TIMEOUT)より長く、
///    余裕 5 秒を足した有限の長さ(見直し 2 回目 A で改め。前の期待= COST_COMMAND_TIMEOUT と同じ 20 秒)。
#[test]
fn review2_the_wait_limit_outlasts_a_whole_run_and_is_finite() {
    let search = AGENTS_COMMAND_TIMEOUT * 2;
    let whole_run = COST_COMMAND_TIMEOUT + search;
    assert_eq!(COST_WAIT_LIMIT, whole_run + Duration::from_secs(5), "COST_COMMAND_TIMEOUT + 2 × AGENTS_COMMAND_TIMEOUT + 5 s");
    assert_eq!(COST_WAIT_LIMIT, Duration::from_secs(35), "today: 20 + 10 + 5 seconds");
    assert!(COST_WAIT_LIMIT > whole_run, "a waiting call outlasts the lookup and the /cost run it waits for");
    assert!(COST_WAIT_LIMIT > COST_COMMAND_TIMEOUT, "longer than one /cost run alone (the old 20 s was too short)");
    assert!(COST_WAIT_LIMIT <= Duration::from_secs(60), "finite: no window waits much past a whole run");
}

/// 1b. 上限は数字でなく、2 つの定数からの式で書く(どちらが変わっても追従する)。doc コメントに「never longer」と書かない
///     (待つ側は走る側より長く待つので、その言い方は誤り)。
#[test]
fn review2_the_wait_limit_is_written_from_the_two_timeouts() {
    let raw = std::fs::read_to_string(manifest_dir().join("src/agents/cost.rs")).expect("cost.rs");
    let code = strip_line_comments(&raw);
    let at = code.find("pub const COST_WAIT_LIMIT").expect("cost.rs defines pub const COST_WAIT_LIMIT");
    let end = code[at..].find(';').expect("the const ends with ;") + at;
    let definition = &code[at..end];
    assert!(definition.contains("COST_COMMAND_TIMEOUT"), "built from COST_COMMAND_TIMEOUT: {definition}");
    assert!(definition.contains("AGENTS_COMMAND_TIMEOUT"), "built from AGENTS_COMMAND_TIMEOUT (the lookup): {definition}");

    // その定義の直前の doc コメント(続く `///` の行)
    let raw_at = raw.find("pub const COST_WAIT_LIMIT").unwrap();
    let doc: Vec<&str> = raw[..raw_at]
        .lines()
        .rev()
        .skip_while(|l| l.trim().is_empty())
        .take_while(|l| l.trim_start().starts_with("///") || l.trim_start().starts_with("#["))
        .collect();
    assert!(!doc.is_empty(), "COST_WAIT_LIMIT keeps a doc comment");
    let doc = doc.join(" ");
    assert!(!doc.contains("never longer"), "the doc comment must not say the wait is never longer than a run: {doc}");
}

/// 2. 走っていなければ待たない(一度も取っていない時も・取り終えた後も)。
#[test]
fn review1_nothing_running_returns_at_once() {
    let fresh = SharedCostState::default();
    let start = Instant::now();
    let state = fresh.wait_while_fetching(Duration::from_secs(10));
    assert!(!state.snapshot().fetching);
    assert!(state.snapshot().full_text.is_none());
    drop(state);
    assert!(start.elapsed() < PROMPT, "nothing is running: no wait ({:?})", start.elapsed());

    let done = running();
    done.finish(Ok(fixture_result_text()), T0 + 4_000);
    let start = Instant::now();
    let state = done.wait_while_fetching(Duration::from_secs(10));
    assert!(!state.snapshot().fetching);
    assert_eq!(state.snapshot().fetched_at_ms, Some(T0 + 4_000));
    drop(state);
    assert!(start.elapsed() < PROMPT, "the run is over: no wait ({:?})", start.elapsed());
}

// ---------------------------------------------------------------------------
// 走っている最中に来た呼び出しは、その実行の終わりを待つ
// ---------------------------------------------------------------------------

/// 3. Agents の窓が始めた実行の最中に、Usage の窓が `limits_shown` で呼ぶ: 重ねて起動はせず(begin は false)、
///    終わるまで待って、終わった後の写し(棒・全文・取った時刻。fetching: false)を受ける。待っている間はロックを放している
///    (放さなければ finish が上限まで止まり、待つ側は fetching: true を受けて赤になる)。
#[test]
fn review1_a_call_during_a_run_waits_for_its_end_and_gets_the_result() {
    let shared = running();
    let (ready, go) = mpsc::channel();
    let waiter = other_window_call(shared.clone(), Some(CostTrigger::LimitsShown), Duration::from_secs(10), ready);
    go.recv().unwrap();
    thread::sleep(RUN_TAKES);
    shared.finish(Ok(fixture_result_text()), T0 + 4_000);

    let (snapshot, began, waited) = waiter.join().unwrap();
    assert_eq!(began, Some(false), "a second run is never started while one is going");
    assert!(!snapshot.fetching, "the answer is the state after the run ended, not `fetching: true`");
    assert_eq!(snapshot.fetched_at_ms, Some(T0 + 4_000));
    assert_eq!(snapshot.limits.len(), 2, "the bars of the run that ended");
    assert_eq!(snapshot.limits[0].name, "Current week (all models)");
    assert!(snapshot.full_text.is_some());
    assert!(waited >= RUN_TAKES - Duration::from_millis(100), "it waited for the run ({waited:?})");
    assert!(waited < Duration::from_secs(5), "woken by the end of the run, not by the limit ({waited:?})");
}

/// 4. trigger が何でも(null=今の写しだけを求める呼び出しも)同じく待つ。逆向き(Usage の窓が始め、Agents の窓が来る)も同じ。
#[test]
fn review1_every_trigger_and_none_waits() {
    for trigger in [None, Some(CostTrigger::AgentsShown), Some(CostTrigger::LimitsShown), Some(CostTrigger::Refresh)] {
        // 逆向き: Usage の窓が Limits で始めた実行。
        let shared = Arc::new(SharedCostState::default());
        assert!(shared.begin(CostTrigger::LimitsShown, true, T0));
        let (ready, go) = mpsc::channel();
        let waiter = other_window_call(shared.clone(), trigger, Duration::from_secs(10), ready);
        go.recv().unwrap();
        thread::sleep(RUN_TAKES);
        shared.finish(Ok(fixture_result_text()), T0 + 4_000);

        let (snapshot, began, waited) = waiter.join().unwrap();
        assert_ne!(began, Some(true), "{trigger:?}: no second run");
        assert!(!snapshot.fetching, "{trigger:?}: waited for the end");
        assert_eq!(snapshot.fetched_at_ms, Some(T0 + 4_000), "{trigger:?}");
        assert!(waited < Duration::from_secs(5), "{trigger:?}: woken by the end ({waited:?})");
    }
}

/// 5. 走っている実行が失敗で終わっても、待っていた呼び出しはその失敗の印を受ける(固まらない)。
#[test]
fn review1_a_failed_end_also_wakes_the_waiting_call() {
    let shared = running();
    let (ready, go) = mpsc::channel();
    let waiter = other_window_call(shared.clone(), Some(CostTrigger::Refresh), Duration::from_secs(10), ready);
    go.recv().unwrap();
    thread::sleep(RUN_TAKES);
    shared.finish(Err("Could not read the plan limits. (exit code 1)".to_string()), T0 + 4_000);

    let (snapshot, _, waited) = waiter.join().unwrap();
    assert!(!snapshot.fetching);
    let failure = snapshot.failure.expect("the failure of the run that ended");
    assert_eq!(failure.message, "Could not read the plan limits. (exit code 1)");
    assert_eq!(failure.at_ms, T0 + 4_000);
    assert!(waited < Duration::from_secs(5), "woken by the end ({waited:?})");
}

/// 6. 待っている呼び出しが何本あっても(Agents の窓と Usage の窓の両方から)、終わり 1 回で全部が起きる。
#[test]
fn review1_every_waiting_call_is_woken_by_one_end() {
    let shared = running();
    let (ready, go) = mpsc::channel();
    let waiters: Vec<_> = [None, Some(CostTrigger::LimitsShown), Some(CostTrigger::Refresh), Some(CostTrigger::AgentsShown)]
        .into_iter()
        .map(|trigger| other_window_call(shared.clone(), trigger, Duration::from_secs(10), ready.clone()))
        .collect();
    for _ in 0..waiters.len() {
        go.recv().unwrap();
    }
    thread::sleep(RUN_TAKES);
    shared.finish(Ok(fixture_result_text()), T0 + 4_000);
    for waiter in waiters {
        let (snapshot, _, waited) = waiter.join().unwrap();
        assert!(!snapshot.fetching);
        assert_eq!(snapshot.fetched_at_ms, Some(T0 + 4_000));
        assert!(waited < Duration::from_secs(5), "every waiter is woken by the one end ({waited:?})");
    }
}

/// 7. 上限を超えて待ち続けない: 終わりが来なければ、上限(ここでは短く差し替える)で `fetching: true` のまま返る。
///    そのあと終われば、次の呼び出しは結果を受ける。
#[test]
fn review1_the_wait_ends_at_the_limit() {
    let shared = running();
    let limit = Duration::from_millis(300);
    let start = Instant::now();
    let state = shared.wait_while_fetching(limit);
    let waited = start.elapsed();
    assert!(state.snapshot().fetching, "the run has not ended: the state as it stands");
    drop(state);
    assert!(waited >= limit - Duration::from_millis(50), "it waited up to the limit ({waited:?})");
    assert!(waited < Duration::from_secs(5), "and no longer ({waited:?})");

    shared.finish(Ok(fixture_result_text()), T0 + 25_000);
    let start = Instant::now();
    let state = shared.wait_while_fetching(Duration::from_secs(10));
    assert!(!state.snapshot().fetching);
    assert_eq!(state.snapshot().fetched_at_ms, Some(T0 + 25_000));
    drop(state);
    assert!(start.elapsed() < PROMPT);
}

/// 8. 待って返る CostState は今までのもの(`limits_snapshot(usage, &cost)` にそのまま渡せる)。呼ぶ時の規則は変わらない:
///    待ったあとに Limits を出した時の 1 分の規則で、すぐには走らせない。
#[test]
fn review1_the_rules_of_when_to_run_stay() {
    let shared = running();
    shared.finish(Ok(fixture_result_text()), T0 + 4_000);
    {
        let state = shared.wait_while_fetching(Duration::from_secs(1));
        let _: &CostState = &state;
    }
    assert!(!shared.begin(CostTrigger::LimitsShown, true, T0 + 4_000 + 59_999), "within a minute of the end: no run");
    assert!(!shared.begin(CostTrigger::AgentsShown, true, T0 + 4_000 + 60_000), "within 5 minutes: no run");
    assert!(!shared.begin(CostTrigger::Refresh, false, T0 + 4_000 + 60_000), "hidden: no run");
    assert!(shared.begin(CostTrigger::Refresh, true, T0 + 4_000 + 60_000), "Refresh runs");
    assert!(!shared.begin(CostTrigger::Refresh, true, T0 + 4_000 + 60_001), "never two at once");
}

// ---------------------------------------------------------------------------
// command の配線(走査)
// ---------------------------------------------------------------------------

/// 9. `usage_limits` は共有の SharedCostState を使い、走っている実行の終わりを上限つきで待ってから答える。
///    待つのは非同期の実行のスレッドの外(`blocking(…)` の中)。
#[test]
fn review1_usage_limits_waits_for_a_run_of_another_window() {
    let code = code_of("src/commands/usage.rs");
    assert!(code.contains("SharedCostState"), "the command state keeps /cost in SharedCostState");
    assert!(!squash(&code).contains("Mutex<CostState>"), "no bare Mutex<CostState> any more: the end of a run must be signalled");

    let body = fn_body(&code, "usage_limits");
    assert!(body.contains("wait_while_fetching("), "usage_limits waits for a run that is going: {body}");
    assert!(body.contains("COST_WAIT_LIMIT"), "… up to COST_WAIT_LIMIT: {body}");

    // `wait_while_fetching(` が `blocking(` の引数の中にあること。
    let mut inside_blocking = false;
    let mut from = 0;
    while let Some(i) = body[from..].find("blocking(") {
        let open = from + i + "blocking".len();
        let close = matching_close(&body, open);
        if body[open..close].contains("wait_while_fetching(") {
            inside_blocking = true;
        }
        from = open + 1;
    }
    assert!(inside_blocking, "the wait runs off the async runtime's threads (inside `blocking(…)`): {body}");

    let cost = code_of("src/agents/cost.rs");
    assert!(cost.contains("Condvar"), "agents/cost.rs signals the end of a run (Condvar)");
}
