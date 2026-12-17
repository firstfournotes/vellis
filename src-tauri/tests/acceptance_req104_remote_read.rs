//! 要件104 ステージ2(A7・AC-104-14 の 6・7)の受け入れテスト — 環境の選び(`all`・`local`・`ssh:<host>`)と、どのホストをいつ読むか
//! (`read_remotes` とメモリのキャッシュ)。ssh の代わりに関数 `run(host, command)` を注入して見る(本物の接続は 14-9 の実機のゲート)。
//! 公開の形は acceptance_req104_remote_command.rs の先頭の「実装が持つべき公開インターフェース」(implementer はそれに従う)。
//!
//! 見ること:
//! - 14-6: `EnvironmentFilter` の serde(文字列 `all`・`local`・`ssh:<host>`)。`local` はリモートを読まない(全部 skipped)・`ssh:<host>` はそのホストだけ・
//!   設定に無いホストはエラー(何も読まない)・`all` は設定の全部。読むときのコマンドは `usage_remote_command(spec)`(期間と今の時刻の spec)
//! - 14-7: `cached` は読まない(無ければ pending)・`fetch` は 5 分より新しい結果があれば読まない(失敗は 60 秒)・`refresh` は必ず読む・
//!   期間が違えば別のキャッシュ・設定から消えたホストのキャッシュは捨てる・ホストは並行に読む・同じホストを重ねて読まない・失敗の文
//!
//! ## 赤の源
//! `vellis_lib::agents::usage_remote` が無いので、このバイナリはコンパイルで赤。
//!
//! ## 判断の記録(test-writer 2026-12-14)
//! - 「ホストを読む」を `read_remotes(cache, configured, environment, period, mode, now_ms, offset, run)` の 1 つの関数にし、ssh の実行を `run` で
//!   注入できる形にした(brief の「偽のプールか関数の注入で」の後者)。command の側は `run` に shared_exec_pool の ExecPool::exec(90 秒)を渡す
//! - 新しさの境は「取った時刻からの経過が 5 分(失敗は 60 秒)未満なら読まない」。テストは境の両側に余裕を置く(299 秒 / 301 秒・59 秒 / 61 秒)
//! - `fetched_at_ms` は読むと決めた時の `now_ms`(注入した時計)。並行の確かめは run の中で 300 ミリ秒待ち、同時に走った数の最大を数える
//! - 失敗の文は `Could not read <host>: ` で始まる ASCII の 1 行(200 字まで)。読めない出力の中身(会話の目印)を文に入れない。1 回の上限の時間切れは 90 秒と書く
//! - (/code-review の見直し 5)キャッシュのキーは (ホスト, 期間, since_ms)。同じ期間でも時刻が進んで期間の始まり(24h は時・7d は Asia/Tokyo の日)が
//!   変わったら、前の始まりの結果は `cached` でも `fetch` でも使わない(cached → pending・fetch → 読む。5 分・60 秒の新しさに関係なく)。
//!   同じホスト・同じ期間の前の始まりの結果は、新しい結果を入れるときに捨てる: 外から見えるのは「時計が戻っても前の結果は出ない」ことなので、
//!   それで見る(実機で時計が戻ることは稀だが、捨てたことを確かめる唯一の振る舞い)。ほかの期間の結果は捨てない
//! - (/code-review の見直し 2 の 4)結果を入れるとき、同じ (ホスト, 期間) により新しい始まり(since_ms)の結果がすでにあれば入れない
//!   (古い方に戻さない・古い項目を残さない)。外から見えるのは「新しい始まりの結果がそのまま使える」と「古い始まりで cached すると pending」。
//!   見方は 2 つ: ① 順に呼ぶ(新しい始まりで読む → 時計が戻った古い始まりで refresh → 古い結果は入らない)。必ず赤になる形
//!   ② 遅れて終わる形(同じホストの別の期間の実行で同じホストの順番を塞ぎ、その間に新しい始まりの実行・古い始まりの実行の順で待たせてから放す)。
//!   ②の順番は同じホストの待ちの順(Mutex)に頼るので、今の実装で赤になるのは待った順に進んだときだけ(macOS の pthread の mutex はおおむね順)。
//!   正しい実装ならどの順でも緑
//! - (/code-review 3 回目の指摘 A)結果を入れるかどうかの基準を、始まり(since_ms)の大小から取った時刻(fetched_at_ms=その run が
//!   読むと決めた時の now_ms)に変える。UTC オフセットが増える(夏時間の開始・東へのタイムゾーンの変更)と同じ日のうちに since が下がるため。
//!   同じ (ホスト, 期間) に自分より新しい fetched_at の項目があれば入れない(始まりが大きくても小さくても同じでも)。入れるときは同じ
//!   (ホスト, 期間) の fetched_at が自分以下の項目を捨てる。オフセットの変更は read_remotes の offset 引数(+0 → +1 時間)で表す。
//!   今までの 14・15 は「新しい始まり=新しい取った時刻」なので期待はそのまま(変えない)。始まりが同じで時計が戻った場合(17 の c)も
//!   「新しい fetched_at があれば入れない」に含めた(brief の規則をそのまま当てた)
//! - (/code-review 4 回目の指摘 M1)取った時刻での新旧の判定をやめる。壁時計が大きく戻ると、戻る前の項目(fetched_at が未来側)が残り、
//!   その後の run が全部捨てられ(stale も未来の取得を新しい扱いにして fetch が読まない)、再起動まで更新されないため。新しい規則:
//!   run が読み終えたら、同じ (ホスト, 期間) の項目を始まりの違うものも含めて全部捨て、自分の結果を (ホスト, 期間, spec.since_ms) に入れる
//!   (最後に終わった run が勝つ)。stale は `fetched_at_ms > now_ms`(取得が未来=時計が戻った)なら古い扱い(fetch が読む)。
//!   遅れて終わった古い始まりの run が新しい項目を置き換えたときは、今の始まりの cached が pending になるが、fetch で読み直して直る(許容)。
//!   これに合わせて 14・15・17 の期待を書き換えた(本ブランチで足したテスト。仕様の変更に合わせる変更)。15 は順番を Mutex の待ちの順に
//!   頼らない形(新しい始まりの run が run の中で止まっている間に古い始まりの run を待たせる)に変え、「新しい → 古い」の順を必ず作る。
//!   16・18 と 11・12・13 は期待を変えない。19(時計が 1 日戻った後も入る)・20(取得が未来の項目は fetch が読む)を足した

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Barrier, Mutex};
use std::time::Duration;

use vellis_lib::agents::remote::RemoteFailure;
use vellis_lib::agents::usage_log::Provider;
use vellis_lib::agents::usage_remote::{
    read_remotes, usage_remote_command, usage_remote_failure_message, HostUsage, RemoteMode, RemoteState, RemoteUsageCache,
    RemoteUsageFailure, RemoteUsageSpec, REMOTE_USAGE_FAILED_FRESH_SECS, REMOTE_USAGE_FRESH_SECS,
};
use vellis_lib::agents::usage_report::{EnvironmentFilter, UsagePeriod};

const TOKYO: i32 = 9 * 3600;
const T0: u64 = 1_796_000_000_000;
const SEC: u64 = 1000;

fn hosts(names: &[&str]) -> Vec<String> {
    names.iter().map(|s| s.to_string()).collect()
}

fn good_output(model: &str) -> String {
    format!("__VELLIS_USAGE_BEGIN__\nb 0 claude {model} 1 0 0 0 1\ns claude s-1\nz\n__VELLIS_USAGE_END__\n")
}

/// 呼ばれた (host, command) を控え、ホストごとに決めた答えを返す偽の run。
#[derive(Default)]
struct FakeRun {
    calls: Mutex<Vec<(String, String)>>,
    answers: Mutex<HashMap<String, Result<String, RemoteFailure>>>,
}

impl FakeRun {
    fn answer(&self, host: &str, answer: Result<String, RemoteFailure>) {
        self.answers.lock().unwrap().insert(host.to_string(), answer);
    }

    fn run(&self, host: &str, command: &str) -> Result<String, RemoteFailure> {
        self.calls.lock().unwrap().push((host.to_string(), command.to_string()));
        self.answers.lock().unwrap().get(host).cloned().unwrap_or_else(|| Ok(good_output("claude-opus-5-5")))
    }

    fn hosts_called(&self) -> Vec<String> {
        let mut h: Vec<String> = self.calls.lock().unwrap().iter().map(|(h, _)| h.clone()).collect();
        h.sort();
        h
    }

    fn take(&self) -> Vec<String> {
        let h = self.hosts_called();
        self.calls.lock().unwrap().clear();
        h
    }
}

#[allow(clippy::too_many_arguments)]
fn read(
    cache: &Mutex<RemoteUsageCache>,
    configured: &[String],
    environment: &EnvironmentFilter,
    period: UsagePeriod,
    mode: RemoteMode,
    now: u64,
    fake: &FakeRun,
) -> Result<Vec<HostUsage>, String> {
    read_remotes(cache, configured, environment, period, mode, now, TOKYO, |host: &str, command: &str| fake.run(host, command))
}

fn states(result: &[HostUsage]) -> Vec<(String, RemoteState)> {
    result.iter().map(|h| (h.status.host.clone(), h.status.state)).collect()
}

fn st(pairs: &[(&str, RemoteState)]) -> Vec<(String, RemoteState)> {
    pairs.iter().map(|(h, s)| (h.to_string(), *s)).collect()
}

// ---------------------------------------------------------------------------
// AC-104-14 の 6 — 環境
// ---------------------------------------------------------------------------

/// 1. serde: `all`・`local`・`ssh:<host>` の文字列。`ssh:` の後が空・知らない名前は受けない。書くときも同じ文字列。
#[test]
fn ac104_14_6_environment_names_in_json() {
    for (text, env) in [
        ("all", EnvironmentFilter::All),
        ("local", EnvironmentFilter::Local),
        ("ssh:mini", EnvironmentFilter::Ssh("mini".to_string())),
        ("ssh:user@build-box.local:2222", EnvironmentFilter::Ssh("user@build-box.local:2222".to_string())),
    ] {
        assert_eq!(serde_json::from_str::<EnvironmentFilter>(&format!("\"{text}\"")).unwrap(), env, "{text}");
        assert_eq!(serde_json::to_value(&env).unwrap(), serde_json::json!(text));
    }
    for bad in ["\"ssh:\"", "\"mini\"", "\"SSH:mini\"", "\"remote\"", "\"\"", "7", "{\"Ssh\":\"mini\"}"] {
        assert!(serde_json::from_str::<EnvironmentFilter>(bad).is_err(), "{bad}");
    }
}

/// 2. `remote` の引数の serde: `cached`・`fetch`・`refresh`。省いたら `cached`。
#[test]
fn ac104_14_6_remote_mode_names_in_json() {
    for (text, mode) in [("cached", RemoteMode::Cached), ("fetch", RemoteMode::Fetch), ("refresh", RemoteMode::Refresh)] {
        assert_eq!(serde_json::from_str::<RemoteMode>(&format!("\"{text}\"")).unwrap(), mode);
        assert_eq!(serde_json::to_value(mode).unwrap(), serde_json::json!(text));
    }
    assert_eq!(RemoteMode::default(), RemoteMode::Cached);
    assert!(serde_json::from_str::<RemoteMode>("\"now\"").is_err());
    for (text, state) in [("ok", RemoteState::Ok), ("pending", RemoteState::Pending), ("failed", RemoteState::Failed), ("skipped", RemoteState::Skipped)] {
        assert_eq!(serde_json::to_value(state).unwrap(), serde_json::json!(text));
    }
}

/// 3. `local`: リモートを読まない(refresh でも)。設定のホストは全部 skipped で返る。
#[test]
fn ac104_14_6_local_runs_nothing_on_the_hosts() {
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);
    for mode in [RemoteMode::Cached, RemoteMode::Fetch, RemoteMode::Refresh] {
        let result = read(&cache, &configured, &EnvironmentFilter::Local, UsagePeriod::Days7, mode, T0, &fake).unwrap();
        assert_eq!(states(&result), st(&[("alpha", RemoteState::Skipped), ("beta", RemoteState::Skipped)]), "{mode:?}");
        assert!(result.iter().all(|h| h.usage.is_none()));
    }
    assert!(fake.hosts_called().is_empty(), "this Mac only: nothing runs on a host");
}

/// 4. `ssh:<host>`: そのホストだけ読み、ほかは skipped。設定に無いホストはエラーで、何も読まない。
#[test]
fn ac104_14_6_one_host_and_an_unknown_host() {
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);
    let result = read(&cache, &configured, &EnvironmentFilter::Ssh("beta".into()), UsagePeriod::Days7, RemoteMode::Refresh, T0, &fake).unwrap();
    assert_eq!(states(&result), st(&[("alpha", RemoteState::Skipped), ("beta", RemoteState::Ok)]));
    assert_eq!(fake.take(), hosts(&["beta"]));
    let usage = result[1].usage.as_ref().expect("beta's numbers");
    assert_eq!(usage.sessions, vec![(Provider::Claude, "s-1".to_string())]);
    assert_eq!(result[1].status.fetched_at_ms, Some(T0));
    assert_eq!(result[1].status.message, None);

    let unknown = read(&cache, &configured, &EnvironmentFilter::Ssh("gamma".into()), UsagePeriod::Days7, RemoteMode::Refresh, T0, &fake);
    assert!(unknown.is_err(), "a host not in agents.remoteHosts is refused");
    assert!(fake.hosts_called().is_empty(), "nothing runs for it");
    assert!(read(&cache, &[], &EnvironmentFilter::Ssh("alpha".into()), UsagePeriod::Days7, RemoteMode::Fetch, T0, &fake).is_err());
}

/// 5. `all`: 設定の全部を設定の順で返す。読むコマンドは期間と今の時刻の spec の `usage_remote_command`(ホストで変わらない)。設定が空なら空。
#[test]
fn ac104_14_6_all_reads_every_host_with_the_fixed_command() {
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["beta", "alpha"]);
    let result = read(&cache, &configured, &EnvironmentFilter::All, UsagePeriod::Hours24, RemoteMode::Refresh, T0, &fake).unwrap();
    assert_eq!(states(&result), st(&[("beta", RemoteState::Ok), ("alpha", RemoteState::Ok)]), "in the order of the setting");
    let expected = usage_remote_command(&RemoteUsageSpec::for_period(UsagePeriod::Hours24, T0, TOKYO));
    let calls = fake.calls.lock().unwrap().clone();
    assert_eq!(calls.len(), 2);
    for (host, command) in &calls {
        assert_eq!(command, &expected, "{host}: the fixed command, no host name in it");
    }
    assert_eq!(result[0].usage.as_ref().unwrap().spec, RemoteUsageSpec::for_period(UsagePeriod::Hours24, T0, TOKYO));
    assert!(read(&cache, &[], &EnvironmentFilter::All, UsagePeriod::Days7, RemoteMode::Refresh, T0, &fake).unwrap().is_empty());
}

// ---------------------------------------------------------------------------
// AC-104-14 の 7 — キャッシュ
// ---------------------------------------------------------------------------

/// 6. `cached` は読まない(無ければ pending)・`fetch` は無いときと 5 分より古いときだけ読む・`refresh` は必ず読む。
#[test]
fn ac104_14_7_cached_fetch_and_refresh() {
    assert_eq!(REMOTE_USAGE_FRESH_SECS, 300);
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);
    let all = EnvironmentFilter::All;
    let p = UsagePeriod::Days7;

    let first = read(&cache, &configured, &all, p, RemoteMode::Cached, T0, &fake).unwrap();
    assert_eq!(states(&first), st(&[("alpha", RemoteState::Pending), ("beta", RemoteState::Pending)]));
    assert!(fake.take().is_empty(), "cached never runs");

    let fetched = read(&cache, &configured, &all, p, RemoteMode::Fetch, T0, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "nothing kept: fetch runs");
    assert_eq!(states(&fetched), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));

    let kept = read(&cache, &configured, &all, p, RemoteMode::Cached, T0 + 10 * SEC, &fake).unwrap();
    assert!(fake.take().is_empty());
    assert_eq!(states(&kept), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]), "cached answers what was kept");
    assert_eq!(kept[0].status.fetched_at_ms, Some(T0));
    assert_eq!(kept[0].usage, fetched[0].usage);

    read(&cache, &configured, &all, p, RemoteMode::Fetch, T0 + 299 * SEC, &fake).unwrap();
    assert!(fake.take().is_empty(), "fresher than 5 minutes: fetch does not run");
    let again = read(&cache, &configured, &all, p, RemoteMode::Fetch, T0 + 301 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "older than 5 minutes: fetch runs");
    assert_eq!(again[0].status.fetched_at_ms, Some(T0 + 301 * SEC));

    read(&cache, &configured, &all, p, RemoteMode::Refresh, T0 + 302 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "refresh always runs");
}

/// 7. 失敗は 60 秒で古くなる。失敗のホストは failed と文・ok のホストはそのまま。
#[test]
fn ac104_14_7_a_failure_is_kept_for_a_minute() {
    assert_eq!(REMOTE_USAGE_FAILED_FRESH_SECS, 60);
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    fake.answer("beta", Err(RemoteFailure::AuthFailed));
    let configured = hosts(&["alpha", "beta"]);
    let all = EnvironmentFilter::All;
    let p = UsagePeriod::Days7;

    let result = read(&cache, &configured, &all, p, RemoteMode::Fetch, T0, &fake).unwrap();
    fake.take();
    assert_eq!(states(&result), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Failed)]));
    let message = result[1].status.message.clone().expect("a failed host has its line");
    assert!(message.starts_with("Could not read beta: "), "{message}");
    assert_eq!(result[1].status.fetched_at_ms, Some(T0));
    assert!(result[1].usage.is_none());

    read(&cache, &configured, &all, p, RemoteMode::Fetch, T0 + 59 * SEC, &fake).unwrap();
    assert!(fake.take().is_empty(), "a failure fresher than a minute is not tried again by fetch");
    let kept = read(&cache, &configured, &all, p, RemoteMode::Cached, T0 + 59 * SEC, &fake).unwrap();
    assert_eq!(kept[1].status.state, RemoteState::Failed, "cached answers the kept failure");
    assert_eq!(kept[1].status.message.as_deref(), Some(message.as_str()));

    fake.answer("beta", Ok(good_output("claude-sonnet-5-5")));
    let retried = read(&cache, &configured, &all, p, RemoteMode::Fetch, T0 + 61 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["beta"]), "after a minute only the failed host is tried again");
    assert_eq!(states(&retried), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(retried[1].status.message, None);
}

/// 8. キャッシュのキーは (ホスト, 期間): 期間が違えば別。設定から消えたホストのキャッシュは捨てる。
#[test]
fn ac104_14_7_the_period_is_part_of_the_key_and_removed_hosts_are_forgotten() {
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let all = EnvironmentFilter::All;
    read(&cache, &hosts(&["alpha", "beta"]), &all, UsagePeriod::Days7, RemoteMode::Fetch, T0, &fake).unwrap();
    fake.take();

    let other = read(&cache, &hosts(&["alpha", "beta"]), &all, UsagePeriod::Days30, RemoteMode::Cached, T0 + SEC, &fake).unwrap();
    assert_eq!(states(&other), st(&[("alpha", RemoteState::Pending), ("beta", RemoteState::Pending)]), "30d has nothing kept");
    read(&cache, &hosts(&["alpha", "beta"]), &all, UsagePeriod::Hours24, RemoteMode::Fetch, T0 + SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "24h is another key: fetch runs");
    let week = read(&cache, &hosts(&["alpha", "beta"]), &all, UsagePeriod::Days7, RemoteMode::Cached, T0 + 2 * SEC, &fake).unwrap();
    assert_eq!(states(&week), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]), "7d is still kept");

    let without_beta = read(&cache, &hosts(&["alpha"]), &all, UsagePeriod::Days7, RemoteMode::Cached, T0 + 3 * SEC, &fake).unwrap();
    assert_eq!(states(&without_beta), st(&[("alpha", RemoteState::Ok)]), "only the hosts of the setting");
    let back = read(&cache, &hosts(&["alpha", "beta"]), &all, UsagePeriod::Days7, RemoteMode::Cached, T0 + 4 * SEC, &fake).unwrap();
    assert_eq!(states(&back), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Pending)]), "beta's numbers were dropped with it");
    assert!(fake.take().is_empty());
}

/// 9. 読めない出力・道具が無い・見張りが止めた・時間切れ: failed と文(`Could not read <host>: …`・ASCII・200 字まで)。中身(会話)は文に出ない。
#[test]
fn ac104_14_7_failure_lines() {
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    fake.answer("a", Ok("__VELLIS_USAGE_BEGIN__\nb 0 claude SECRET-CONVERSATION-TEXT{\"x\"} 1 0 0 0 0\n__VELLIS_USAGE_END__\n".to_string()));
    fake.answer("b", Ok("__VELLIS_USAGE_BEGIN__\n__VELLIS_USAGE_NO_TOOL__ awk\n__VELLIS_USAGE_END__\n".to_string()));
    fake.answer("c", Ok("__VELLIS_USAGE_BEGIN__\n__VELLIS_USAGE_TIMED_OUT__ 80\n__VELLIS_USAGE_END__\n".to_string()));
    fake.answer("d", Err(RemoteFailure::TimedOut));
    fake.answer("e", Err(RemoteFailure::HostKeyFailed));
    let configured = hosts(&["a", "b", "c", "d", "e"]);
    let result = read(&cache, &configured, &EnvironmentFilter::All, UsagePeriod::Days7, RemoteMode::Refresh, T0, &fake).unwrap();
    let mut lines = Vec::new();
    for h in &result {
        assert_eq!(h.status.state, RemoteState::Failed, "{}", h.status.host);
        let line = h.status.message.clone().unwrap_or_default();
        assert!(line.starts_with(&format!("Could not read {}: ", h.status.host)), "{line}");
        assert!(line.is_ascii() && line.len() <= 200 && !line.contains('\n'), "{line}");
        assert!(!line.contains("SECRET"), "the output is never repeated: {line}");
        lines.push(line);
    }
    assert!(lines[1].contains("awk"), "the missing tool is named: {}", lines[1]);
    assert!(lines[2].to_lowercase().contains("timed out"), "{}", lines[2]);
    assert!(lines[3].to_lowercase().contains("timed out") && lines[3].contains("90"), "the 90-second limit of this run: {}", lines[3]);
    assert_ne!(lines[3], lines[4], "connection failures are told apart");

    // 関数そのもの。
    for failure in [
        RemoteUsageFailure::Run(RemoteFailure::ConnectTimedOut),
        RemoteUsageFailure::Run(RemoteFailure::AuthFailed),
        RemoteUsageFailure::Run(RemoteFailure::Unreachable("no route to host".into())),
        RemoteUsageFailure::NoTool("pgrep".into()),
        RemoteUsageFailure::TimedOut,
        RemoteUsageFailure::Unreadable("the line 3 is not of the agreed form".into()),
    ] {
        let line = usage_remote_failure_message("mini", &failure);
        assert!(line.starts_with("Could not read mini: ") && line.is_ascii() && line.len() <= 200, "{failure:?}: {line}");
    }
}

/// 10. ホストは並行に読む(2 台が同時に走る)。同じホストは重ねて読まない(2 つの呼び出しが重なっても、そのホストで同時に走るのは 1 つ)。
#[test]
fn ac104_14_7_hosts_run_in_parallel_and_one_host_never_twice_at_once() {
    let running: Mutex<HashMap<String, usize>> = Mutex::new(HashMap::new());
    let most_at_once = AtomicUsize::new(0);
    let most_per_host = AtomicUsize::new(0);
    let total = AtomicUsize::new(0);
    let run = |host: &str, _command: &str| -> Result<String, RemoteFailure> {
        {
            let mut r = running.lock().unwrap();
            *r.entry(host.to_string()).or_default() += 1;
            let all: usize = r.values().sum();
            most_at_once.fetch_max(all, Ordering::SeqCst);
            most_per_host.fetch_max(r[host], Ordering::SeqCst);
            total.fetch_add(1, Ordering::SeqCst);
        }
        std::thread::sleep(Duration::from_millis(300));
        *running.lock().unwrap().get_mut(host).unwrap() -= 1;
        Ok(good_output("claude-opus-5-5"))
    };

    let cache = Mutex::new(RemoteUsageCache::default());
    read_remotes(&cache, &hosts(&["alpha", "beta"]), &EnvironmentFilter::All, UsagePeriod::Days7, RemoteMode::Refresh, T0, TOKYO, run).unwrap();
    assert_eq!(total.load(Ordering::SeqCst), 2);
    assert!(most_at_once.load(Ordering::SeqCst) >= 2, "the two hosts run at the same time");

    let cache = Arc::new(Mutex::new(RemoteUsageCache::default()));
    let barrier = Barrier::new(2);
    std::thread::scope(|s| {
        for _ in 0..2 {
            s.spawn(|| {
                barrier.wait();
                read_remotes(&cache, &hosts(&["alpha"]), &EnvironmentFilter::All, UsagePeriod::Days7, RemoteMode::Refresh, T0, TOKYO, run).unwrap();
            });
        }
    });
    assert_eq!(most_per_host.load(Ordering::SeqCst), 1, "one host never runs twice at once");
}

// ---------------------------------------------------------------------------
// AC-104-14 の 7 — キャッシュのキーに期間の始まり(/code-review の見直し 5)
// ---------------------------------------------------------------------------

const HOUR_MS: u64 = 3_600_000;
const DAY_MS: u64 = 24 * HOUR_MS;

/// T0 の次の時の始まり(UTC と Asia/Tokyo の時の区切りは同じ)。
fn next_hour() -> u64 {
    (T0 / HOUR_MS + 1) * HOUR_MS
}

/// T0 の次の Asia/Tokyo の 0 時。
fn next_tokyo_midnight() -> u64 {
    let off = TOKYO as u64 * 1000;
    ((T0 + off) / DAY_MS + 1) * DAY_MS - off
}

/// 11. 24h: 時の区切りをまたいで期間の始まりが変わると、5 分より新しい結果でも cached は pending・fetch は読む。同じ始まりの中では今まで通り。
#[test]
fn ac104_14_7_a_new_hour_starts_a_new_24h_cache() {
    let p = UsagePeriod::Hours24;
    let before = next_hour() - 10 * SEC;
    let after = next_hour() + 10 * SEC;
    assert_eq!(RemoteUsageSpec::for_period(p, before, TOKYO).since_ms + HOUR_MS, RemoteUsageSpec::for_period(p, after, TOKYO).since_ms);
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);
    let all = EnvironmentFilter::All;

    read(&cache, &configured, &all, p, RemoteMode::Fetch, before - 200 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));
    let same_hour = read(&cache, &configured, &all, p, RemoteMode::Fetch, before, &fake).unwrap();
    assert!(fake.take().is_empty(), "the same start of the period and fresher than 5 minutes: fetch does not run");
    assert_eq!(states(&same_hour), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));

    let cached = read(&cache, &configured, &all, p, RemoteMode::Cached, after, &fake).unwrap();
    assert!(fake.take().is_empty(), "cached never runs");
    assert_eq!(
        states(&cached),
        st(&[("alpha", RemoteState::Pending), ("beta", RemoteState::Pending)]),
        "the period starts an hour later: the numbers of the hour before are not shown (220 s old, but another start)"
    );
    let fetched = read(&cache, &configured, &all, p, RemoteMode::Fetch, after, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "another start of the period: fetch runs though the kept numbers are 220 s old");
    assert_eq!(states(&fetched), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(fetched[0].usage.as_ref().unwrap().spec, RemoteUsageSpec::for_period(p, after, TOKYO));
    assert_eq!(fetched[0].status.fetched_at_ms, Some(after));

    let calls_before = fake.calls.lock().unwrap().len();
    read(&cache, &configured, &all, p, RemoteMode::Fetch, after + 200 * SEC, &fake).unwrap();
    assert_eq!(fake.calls.lock().unwrap().len(), calls_before, "within the new hour the 5 minutes hold again");
}

/// 12. 7d: Asia/Tokyo の 0 時をまたいで期間の始まりが変わると、同じく cached は pending・fetch は読む。失敗(60 秒)も同じ。
#[test]
fn ac104_14_7_a_new_day_starts_a_new_7d_cache() {
    let p = UsagePeriod::Days7;
    let before = next_tokyo_midnight() - 10 * SEC;
    let after = next_tokyo_midnight() + 10 * SEC;
    assert_eq!(RemoteUsageSpec::for_period(p, before, TOKYO).since_ms + DAY_MS, RemoteUsageSpec::for_period(p, after, TOKYO).since_ms);
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    fake.answer("beta", Err(RemoteFailure::AuthFailed));
    let configured = hosts(&["alpha", "beta"]);
    let all = EnvironmentFilter::All;

    let first = read(&cache, &configured, &all, p, RemoteMode::Fetch, before - 30 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));
    assert_eq!(states(&first), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Failed)]));
    read(&cache, &configured, &all, p, RemoteMode::Fetch, before, &fake).unwrap();
    assert!(fake.take().is_empty(), "the same day: the numbers (5 minutes) and the failure (60 s) are fresh");

    let cached = read(&cache, &configured, &all, p, RemoteMode::Cached, after, &fake).unwrap();
    assert!(fake.take().is_empty());
    assert_eq!(
        states(&cached),
        st(&[("alpha", RemoteState::Pending), ("beta", RemoteState::Pending)]),
        "a new day: neither yesterday's numbers nor yesterday's failure are shown"
    );
    assert!(cached.iter().all(|h| h.usage.is_none() && h.status.message.is_none() && h.status.fetched_at_ms.is_none()));
    fake.answer("beta", Ok(good_output("claude-sonnet-5-5")));
    let fetched = read(&cache, &configured, &all, p, RemoteMode::Fetch, after, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "a new day: fetch runs for both (50 s old numbers, 50 s old failure)");
    assert_eq!(states(&fetched), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(fetched[1].usage.as_ref().unwrap().spec, RemoteUsageSpec::for_period(p, after, TOKYO));
}

/// 13. 新しい始まりの結果を入れたら、同じホスト・同じ期間の前の始まりの結果は捨てる(時計が戻っても出ない)。ほかの期間の結果は残る。
#[test]
fn ac104_14_7_the_older_start_is_dropped_when_the_new_one_is_kept() {
    let before = next_tokyo_midnight() - 10 * SEC;
    let after = next_tokyo_midnight() + 10 * SEC;
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha"]);
    let all = EnvironmentFilter::All;

    read(&cache, &configured, &all, UsagePeriod::Days7, RemoteMode::Fetch, before, &fake).unwrap();
    read(&cache, &configured, &all, UsagePeriod::Days30, RemoteMode::Fetch, before, &fake).unwrap();
    fake.take();
    // 7d だけ新しい始まりで読み直す。
    read(&cache, &configured, &all, UsagePeriod::Days7, RemoteMode::Fetch, after, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]));

    let back = read(&cache, &configured, &all, UsagePeriod::Days7, RemoteMode::Cached, before + SEC, &fake).unwrap();
    assert_eq!(states(&back), st(&[("alpha", RemoteState::Pending)]), "the 7d numbers of the day before were dropped");
    let month = read(&cache, &configured, &all, UsagePeriod::Days30, RemoteMode::Cached, before + SEC, &fake).unwrap();
    assert_eq!(states(&month), st(&[("alpha", RemoteState::Ok)]), "another period's numbers are not dropped");
    assert_eq!(month[0].status.fetched_at_ms, Some(before));
    assert!(fake.take().is_empty());
}

// ---------------------------------------------------------------------------
// AC-104-14 の 7 — 最後に終わった run が勝つ(/code-review 4 回目の指摘 M1。見直し 2 の 4 の「古い始まりを入れない」を置き換え)
// ---------------------------------------------------------------------------

/// 14. 新しい始まりの結果のあとに、時計が戻って古い始まりで refresh すると、古い始まりの結果が入る(最後の run が勝つ)。
///     新しい始まりの cached は pending・古い始まりの cached は ok。そのあと新しい始まりで fetch すると読み直して ok(直る)。失敗も同じ。
#[test]
fn ac104_14_7_the_last_run_wins_when_the_clock_goes_back_to_an_older_start() {
    let p = UsagePeriod::Days7;
    let before = next_tokyo_midnight() - 10 * SEC;
    let after = next_tokyo_midnight() + 10 * SEC;
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha"]);
    let all = EnvironmentFilter::All;

    fake.answer("alpha", Ok(good_output("claude-new")));
    read(&cache, &configured, &all, p, RemoteMode::Fetch, after, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]));

    // 時計が戻り、前の始まりで読む(refresh は必ず読む)。その結果が入る。
    fake.answer("alpha", Ok(good_output("claude-old")));
    let refreshed = read(&cache, &configured, &all, p, RemoteMode::Refresh, before, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]), "refresh always runs");
    assert_eq!(states(&refreshed), st(&[("alpha", RemoteState::Ok)]), "the last run goes in, though a later start was kept");

    let old = read(&cache, &configured, &all, p, RemoteMode::Cached, before, &fake).unwrap();
    assert_eq!(states(&old), st(&[("alpha", RemoteState::Ok)]), "the older start's result is kept (the last run wins)");
    assert_eq!(old[0].status.fetched_at_ms, Some(before));
    let usage = old[0].usage.as_ref().unwrap();
    assert_eq!(usage.spec, RemoteUsageSpec::for_period(p, before, TOKYO));
    assert_eq!(usage.rows[0].model, "claude-old");
    let new = read(&cache, &configured, &all, p, RemoteMode::Cached, after, &fake).unwrap();
    assert_eq!(states(&new), st(&[("alpha", RemoteState::Pending)]), "the newer start's item was replaced by the last run");
    assert!(new[0].usage.is_none() && new[0].status.fetched_at_ms.is_none());

    // 直る: 新しい始まりで fetch すると読み直す。
    fake.answer("alpha", Ok(good_output("claude-new-again")));
    let healed = read(&cache, &configured, &all, p, RemoteMode::Fetch, after + SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]), "nothing kept for the newer start: fetch runs");
    assert_eq!(states(&healed), st(&[("alpha", RemoteState::Ok)]));
    assert_eq!(healed[0].status.fetched_at_ms, Some(after + SEC));
    assert_eq!(healed[0].usage.as_ref().unwrap().rows[0].model, "claude-new-again");
    assert_eq!(
        states(&read(&cache, &configured, &all, p, RemoteMode::Cached, before, &fake).unwrap()),
        st(&[("alpha", RemoteState::Pending)]),
        "the older start's item was dropped by the run after it"
    );

    // 失敗も同じ: 時計が戻った古い始まりの失敗が入り、新しい始まりの数字は捨てる。新しい始まりの fetch で直る。
    fake.answer("alpha", Err(RemoteFailure::AuthFailed));
    read(&cache, &configured, &all, p, RemoteMode::Refresh, before + SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]));
    let failed = read(&cache, &configured, &all, p, RemoteMode::Cached, before + SEC, &fake).unwrap();
    assert_eq!(states(&failed), st(&[("alpha", RemoteState::Failed)]), "the last run's failure is kept");
    assert_eq!(failed[0].status.fetched_at_ms, Some(before + SEC));
    assert_eq!(
        states(&read(&cache, &configured, &all, p, RemoteMode::Cached, after + 2 * SEC, &fake).unwrap()),
        st(&[("alpha", RemoteState::Pending)])
    );
    fake.answer("alpha", Ok(good_output("claude-new-3")));
    let healed = read(&cache, &configured, &all, p, RemoteMode::Fetch, after + 2 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]));
    assert_eq!(states(&healed), st(&[("alpha", RemoteState::Ok)]));
    assert_eq!(healed[0].usage.as_ref().unwrap().rows[0].model, "claude-new-3");
}

/// 15. 遅れて終わる形: 新しい始まりの run が読んでいる間(同じホストの順番を持っている間)に、古い始まりの run が同じホストの順番を待つ。
///     新しい方が先に入り、そのあと古い方が終わって入る(最後に終わった run が勝つ)。新しい始まりの cached は pending・古い始まりは ok。
///     新しい始まりで fetch すると読み直して直る。
#[test]
fn ac104_14_7_a_late_run_of_the_older_start_goes_in_last() {
    let before = next_tokyo_midnight() - 10 * SEC;
    let after = next_tokyo_midnight() + 10 * SEC;
    let cmd_old = usage_remote_command(&RemoteUsageSpec::for_period(UsagePeriod::Days7, before, TOKYO));
    let cmd_new = usage_remote_command(&RemoteUsageSpec::for_period(UsagePeriod::Days7, after, TOKYO));
    assert_ne!(cmd_old, cmd_new);

    let (holding_tx, holding_rx) = std::sync::mpsc::channel::<()>();
    let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
    let holding_tx = Mutex::new(holding_tx);
    let release_rx = Mutex::new(release_rx);
    let order: Mutex<Vec<&'static str>> = Mutex::new(Vec::new());
    let run = |_host: &str, command: &str| -> Result<String, RemoteFailure> {
        if command == cmd_new {
            holding_tx.lock().unwrap().send(()).unwrap();
            // 放されるまで読んでいる(同じホストの順番を持ったまま。放されなくても 10 秒で抜ける)。
            let _ = release_rx.lock().unwrap().recv_timeout(Duration::from_secs(10));
            order.lock().unwrap().push("new");
            return Ok(good_output("claude-new"));
        }
        if command == cmd_old {
            order.lock().unwrap().push("old");
            return Ok(good_output("claude-old"));
        }
        panic!("an unexpected command");
    };

    let cache = Mutex::new(RemoteUsageCache::default());
    let configured = hosts(&["alpha"]);
    let all = EnvironmentFilter::All;
    std::thread::scope(|s| {
        let (cache, configured, all, run) = (&cache, &configured, &all, &run);
        s.spawn(move || read_remotes(cache, configured, all, UsagePeriod::Days7, RemoteMode::Refresh, after, TOKYO, run).unwrap());
        holding_rx.recv_timeout(Duration::from_secs(10)).expect("the newer start's run holds the host");
        // 古い始まりの run は、新しい方が順番を放すまで待つ(新しい方が先に入るのはどの待ちの順でも同じ)。
        s.spawn(move || read_remotes(cache, configured, all, UsagePeriod::Days7, RemoteMode::Refresh, before, TOKYO, run).unwrap());
        std::thread::sleep(Duration::from_millis(300));
        release_tx.send(()).unwrap();
    });
    assert_eq!(*order.lock().unwrap(), vec!["new", "old"], "the older start's run ends last");

    let fake = FakeRun::default();
    let old = read(&cache, &configured, &all, UsagePeriod::Days7, RemoteMode::Cached, before, &fake).unwrap();
    assert_eq!(states(&old), st(&[("alpha", RemoteState::Ok)]), "the run that ended last went in");
    assert_eq!(old[0].status.fetched_at_ms, Some(before));
    assert_eq!(old[0].usage.as_ref().unwrap().rows[0].model, "claude-old");
    let new = read(&cache, &configured, &all, UsagePeriod::Days7, RemoteMode::Cached, after, &fake).unwrap();
    assert_eq!(states(&new), st(&[("alpha", RemoteState::Pending)]), "the newer start's item was replaced by the run that ended last");
    assert!(fake.take().is_empty(), "cached never runs");

    // 直る: 新しい始まりで fetch すると読み直す。
    fake.answer("alpha", Ok(good_output("claude-new-again")));
    let healed = read(&cache, &configured, &all, UsagePeriod::Days7, RemoteMode::Fetch, after + SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha"]), "nothing kept for the newer start: fetch runs");
    assert_eq!(states(&healed), st(&[("alpha", RemoteState::Ok)]));
    assert_eq!(healed[0].status.fetched_at_ms, Some(after + SEC));
    assert_eq!(healed[0].usage.as_ref().unwrap().rows[0].model, "claude-new-again");
}

// ---------------------------------------------------------------------------
// AC-104-14 の 7 — 始まりが下がっても入る・最後に終わった run が勝つ(/code-review 3 回目の指摘 A・4 回目の指摘 M1)
// ---------------------------------------------------------------------------
//
// 期間の始まりは「今の UTC オフセット」で出すので、夏時間の開始やタイムゾーンを東へ変えたとき(オフセットが増える)は、同じ日のうちに
// since_ms が小さくなる。始まり(since)の大小で入れるかを決めると、変更の前の結果が残っている間、変更の後の結果は入らず、次の日まで
// pending のまま(窓を出すたびに ssh が走って捨てられる)。取った時刻(fetched_at)の大小で決めると、壁時計が大きく戻ったとき、戻る前の
// 項目(取った時刻が未来側)が残って後の run が全部捨てられる(M1)。だから新旧を比べない: run が読み終えたら、同じ (ホスト, 期間) の
// 項目を始まりの違うものも含めて全部捨て、自分の結果を (ホスト, 期間, spec.since_ms) に入れる(最後に終わった run が勝つ)。
// fetch の「古い」は、経過が 5 分(失敗は 60 秒)以上か、取った時刻が今より未来(時計が戻った)のとき。
// キーに since を含めること・始まりが今と違う項目を cached / fetch で使わないことは今まで通り。

/// UTC の 0 時。この日の 12 時を「前」の時刻にする(オフセット +0 と +1 時間で同じ日付になる)。
fn utc_midnight() -> u64 {
    (T0 / DAY_MS + 1) * DAY_MS
}

#[allow(clippy::too_many_arguments)]
fn read_at(
    cache: &Mutex<RemoteUsageCache>,
    configured: &[String],
    period: UsagePeriod,
    mode: RemoteMode,
    now: u64,
    offset: i32,
    fake: &FakeRun,
) -> Vec<HostUsage> {
    read_remotes(cache, configured, &EnvironmentFilter::All, period, mode, now, offset, |host: &str, command: &str| fake.run(host, command)).unwrap()
}

/// 「前」(オフセット +0・UTC 12:00)と「後」(10 秒後・オフセット +1 時間)。後の始まりは前より 1 時間小さい。
fn east_shift() -> (u64, i32, u64, i32) {
    let before = utc_midnight() + 12 * HOUR_MS;
    let after = before + 10 * SEC;
    let (off_before, off_after) = (0, 3600);
    let p = UsagePeriod::Days7;
    let since_before = RemoteUsageSpec::for_period(p, before, off_before).since_ms;
    let since_after = RemoteUsageSpec::for_period(p, after, off_after).since_ms;
    assert_eq!(since_before, utc_midnight() - 6 * DAY_MS);
    assert_eq!(since_after + HOUR_MS, since_before, "the UTC offset grew by an hour: the period starts an hour earlier");
    (before, off_before, after, off_after)
}

/// 16. オフセットが増えて始まりが下がったとき: 前の(始まりが大きく、取った時刻が古い)結果があっても、後の read は結果を入れる。
///     cached で同じ (時刻, オフセット) を読むと ok(pending のままにならない)。その後 5 分の間は fetch は読まない。
#[test]
fn ac104_14_7_a_start_that_moves_earlier_is_kept() {
    let (before, off_before, after, off_after) = east_shift();
    let p = UsagePeriod::Days7;
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);

    fake.answer("alpha", Ok(good_output("claude-before")));
    fake.answer("beta", Ok(good_output("claude-before")));
    let first = read_at(&cache, &configured, p, RemoteMode::Fetch, before, off_before, &fake);
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));
    assert_eq!(states(&first), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));

    fake.answer("alpha", Ok(good_output("claude-after")));
    fake.answer("beta", Ok(good_output("claude-after")));
    let fetched = read_at(&cache, &configured, p, RemoteMode::Fetch, after, off_after, &fake);
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "another start of the period: fetch runs");
    assert_eq!(
        states(&fetched),
        st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]),
        "the result read after the offset grew goes in, though the kept one has a later start"
    );
    assert_eq!(fetched[0].status.fetched_at_ms, Some(after));
    assert_eq!(fetched[0].usage.as_ref().unwrap().spec, RemoteUsageSpec::for_period(p, after, off_after));
    assert_eq!(fetched[0].usage.as_ref().unwrap().rows[0].model, "claude-after");

    let cached = read_at(&cache, &configured, p, RemoteMode::Cached, after, off_after, &fake);
    assert!(fake.take().is_empty(), "cached never runs");
    assert_eq!(states(&cached), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]), "not pending until the next day");
    assert_eq!(cached[1].status.fetched_at_ms, Some(after));
    assert_eq!(cached[1].usage.as_ref().unwrap().rows[0].model, "claude-after");

    let again = read_at(&cache, &configured, p, RemoteMode::Fetch, after + 200 * SEC, off_after, &fake);
    assert!(fake.take().is_empty(), "fresher than 5 minutes: fetch does not run (no ssh each time the window shows)");
    assert_eq!(states(&again), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(again[0].status.fetched_at_ms, Some(after));
}

/// 17. 時計が戻った run(取った時刻が、入っている項目より前)の結果も入り、戻る前の項目は捨てる(最後に終わった run が勝つ)。
///     始まりが大きくても(a)・小さくても(b)・同じでも(c)。失敗も同じ。
#[test]
fn ac104_14_7_a_run_after_the_clock_went_back_goes_in() {
    let (before, off_before, after, off_after) = east_shift();
    let p = UsagePeriod::Days7;
    let configured = hosts(&["alpha"]);

    // (a) 始まりが大きい run: 入っている結果 = (後, +1 時間)。時計が戻って (前, +0) で refresh。
    {
        let cache = Mutex::new(RemoteUsageCache::default());
        let fake = FakeRun::default();
        fake.answer("alpha", Ok(good_output("claude-new")));
        read_at(&cache, &configured, p, RemoteMode::Fetch, after, off_after, &fake);
        assert_eq!(fake.take(), hosts(&["alpha"]));
        fake.answer("alpha", Ok(good_output("claude-old")));
        let refreshed = read_at(&cache, &configured, p, RemoteMode::Refresh, before, off_before, &fake);
        assert_eq!(fake.take(), hosts(&["alpha"]), "refresh always runs");
        assert_eq!(states(&refreshed), st(&[("alpha", RemoteState::Ok)]));

        let old = read_at(&cache, &configured, p, RemoteMode::Cached, before, off_before, &fake);
        assert_eq!(states(&old), st(&[("alpha", RemoteState::Ok)]), "(a) the run after the clock went back went in");
        assert_eq!(old[0].status.fetched_at_ms, Some(before));
        assert_eq!(old[0].usage.as_ref().unwrap().rows[0].model, "claude-old");
        let new = read_at(&cache, &configured, p, RemoteMode::Cached, after, off_after, &fake);
        assert_eq!(states(&new), st(&[("alpha", RemoteState::Pending)]), "(a) the item from before the clock went back was dropped");

        fake.answer("alpha", Err(RemoteFailure::AuthFailed));
        read_at(&cache, &configured, p, RemoteMode::Refresh, before + SEC, off_before, &fake);
        assert_eq!(fake.take(), hosts(&["alpha"]));
        let failed = read_at(&cache, &configured, p, RemoteMode::Cached, before + SEC, off_before, &fake);
        assert_eq!(states(&failed), st(&[("alpha", RemoteState::Failed)]), "(a) the last run's failure goes in as well");
        assert_eq!(failed[0].status.fetched_at_ms, Some(before + SEC));
        assert_eq!(states(&read_at(&cache, &configured, p, RemoteMode::Cached, after + SEC, off_after, &fake)), st(&[("alpha", RemoteState::Pending)]));
    }

    // (b) 始まりが小さい run: 入っている結果 = (後, +0)。時計が戻って (前, +1 時間) で refresh。
    {
        let cache = Mutex::new(RemoteUsageCache::default());
        let fake = FakeRun::default();
        assert!(RemoteUsageSpec::for_period(p, before, off_after).since_ms < RemoteUsageSpec::for_period(p, after, off_before).since_ms);
        fake.answer("alpha", Ok(good_output("claude-new")));
        read_at(&cache, &configured, p, RemoteMode::Fetch, after, off_before, &fake);
        fake.answer("alpha", Ok(good_output("claude-old")));
        read_at(&cache, &configured, p, RemoteMode::Refresh, before, off_after, &fake);
        assert_eq!(fake.take(), hosts(&["alpha", "alpha"]));

        let old = read_at(&cache, &configured, p, RemoteMode::Cached, before, off_after, &fake);
        assert_eq!(states(&old), st(&[("alpha", RemoteState::Ok)]), "(b) the run after the clock went back went in");
        assert_eq!(old[0].status.fetched_at_ms, Some(before));
        assert_eq!(old[0].usage.as_ref().unwrap().rows[0].model, "claude-old");
        let new = read_at(&cache, &configured, p, RemoteMode::Cached, after, off_before, &fake);
        assert_eq!(states(&new), st(&[("alpha", RemoteState::Pending)]), "(b) the item from before the clock went back was dropped");
    }

    // (c) 始まりが同じ run: 入っている結果 = (後, +0)。時計が 10 秒戻って (前, +0) で refresh(同じ日・同じ始まり)。
    {
        let cache = Mutex::new(RemoteUsageCache::default());
        let fake = FakeRun::default();
        assert_eq!(RemoteUsageSpec::for_period(p, before, off_before), RemoteUsageSpec::for_period(p, after, off_before));
        fake.answer("alpha", Ok(good_output("claude-new")));
        read_at(&cache, &configured, p, RemoteMode::Fetch, after, off_before, &fake);
        fake.answer("alpha", Ok(good_output("claude-old")));
        read_at(&cache, &configured, p, RemoteMode::Refresh, before, off_before, &fake);
        assert_eq!(fake.take(), hosts(&["alpha", "alpha"]));

        let kept = read_at(&cache, &configured, p, RemoteMode::Cached, after, off_before, &fake);
        assert_eq!(states(&kept), st(&[("alpha", RemoteState::Ok)]));
        assert_eq!(kept[0].status.fetched_at_ms, Some(before), "(c) the run after the clock went back replaced the item (its time is the time it was asked)");
        assert_eq!(kept[0].usage.as_ref().unwrap().rows[0].model, "claude-old");
    }
}

/// 18. 取った時刻が新しい結果を入れたら、同じホスト・同じ期間のほかの始まりの項目は(始まりが大きくても)捨てる:
///     古い (時刻, オフセット) で cached を読むと pending。失敗を入れたときも同じ。ほかの期間の結果は残る。
#[test]
fn ac104_14_7_the_other_start_is_dropped_when_a_newer_run_goes_in() {
    let (before, off_before, after, off_after) = east_shift();
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);

    read_at(&cache, &configured, UsagePeriod::Days7, RemoteMode::Fetch, before, off_before, &fake);
    read_at(&cache, &configured, UsagePeriod::Days30, RemoteMode::Fetch, before, off_before, &fake);
    assert_eq!(fake.take(), hosts(&["alpha", "alpha", "beta", "beta"]));

    // 7d だけ、オフセットが増えた後で読み直す(alpha は読めた・beta は失敗)。
    fake.answer("beta", Err(RemoteFailure::AuthFailed));
    let after_shift = read_at(&cache, &configured, UsagePeriod::Days7, RemoteMode::Fetch, after, off_after, &fake);
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));
    assert_eq!(states(&after_shift), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Failed)]));

    let back = read_at(&cache, &configured, UsagePeriod::Days7, RemoteMode::Cached, before, off_before, &fake);
    assert_eq!(
        states(&back),
        st(&[("alpha", RemoteState::Pending), ("beta", RemoteState::Pending)]),
        "the 7d items of the later start (read before the offset grew) were dropped, for the numbers and for the failure"
    );
    let month = read_at(&cache, &configured, UsagePeriod::Days30, RemoteMode::Cached, before, off_before, &fake);
    assert_eq!(states(&month), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]), "another period's numbers are not dropped");
    assert_eq!(month[0].status.fetched_at_ms, Some(before));
    assert!(fake.take().is_empty(), "cached never runs");
}

// ---------------------------------------------------------------------------
// AC-104-14 の 7 — 壁時計が大きく戻っても更新が止まらない(/code-review 4 回目の指摘 M1)
// ---------------------------------------------------------------------------

/// T0 の次の Asia/Tokyo の 0 時から 12 時間後(前後 1 日・数分を動かしても日付の区切りに近づかない)。
fn tokyo_noon() -> u64 {
    next_tokyo_midnight() + 12 * HOUR_MS
}

/// 19. 時計が 1 日戻った後の fetch・refresh は結果を入れ、cached が ok になる(戻る前の、取った時刻が未来側の項目に捨てられない)。
///     その後は 5 分(失敗は 60 秒)の新しさが今まで通りに効き、古くなれば fetch が読んで入れる。
#[test]
fn ac104_14_7_runs_go_in_after_the_clock_went_back_a_day() {
    let p = UsagePeriod::Days7;
    let ahead = tokyo_noon();
    let back = ahead - DAY_MS;
    assert_eq!(RemoteUsageSpec::for_period(p, back, TOKYO).since_ms + DAY_MS, RemoteUsageSpec::for_period(p, ahead, TOKYO).since_ms);
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    let configured = hosts(&["alpha", "beta"]);
    let all = EnvironmentFilter::All;

    fake.answer("alpha", Ok(good_output("claude-ahead")));
    fake.answer("beta", Ok(good_output("claude-ahead")));
    read(&cache, &configured, &all, p, RemoteMode::Fetch, ahead, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));

    // 時計が 1 日戻る。始まりが違うので fetch は読み、その結果が入る。
    fake.answer("alpha", Ok(good_output("claude-back")));
    fake.answer("beta", Ok(good_output("claude-back")));
    let fetched = read(&cache, &configured, &all, p, RemoteMode::Fetch, back, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "another start of the period: fetch runs");
    assert_eq!(
        states(&fetched),
        st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]),
        "the result read after the clock went back a day goes in (not dropped for the item read a day ahead)"
    );
    assert_eq!(fetched[0].status.fetched_at_ms, Some(back));
    assert_eq!(fetched[0].usage.as_ref().unwrap().rows[0].model, "claude-back");

    let cached = read(&cache, &configured, &all, p, RemoteMode::Cached, back + 10 * SEC, &fake).unwrap();
    assert!(fake.take().is_empty(), "cached never runs");
    assert_eq!(states(&cached), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(cached[1].status.fetched_at_ms, Some(back));
    assert_eq!(cached[1].usage.as_ref().unwrap().rows[0].model, "claude-back");

    read(&cache, &configured, &all, p, RemoteMode::Fetch, back + 200 * SEC, &fake).unwrap();
    assert!(fake.take().is_empty(), "fresher than 5 minutes: fetch does not run");

    // refresh も入る(beta は失敗)。
    fake.answer("alpha", Ok(good_output("claude-refreshed")));
    fake.answer("beta", Err(RemoteFailure::AuthFailed));
    let refreshed = read(&cache, &configured, &all, p, RemoteMode::Refresh, back + 400 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));
    assert_eq!(states(&refreshed), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Failed)]), "refresh after the clock went back goes in");
    let cached = read(&cache, &configured, &all, p, RemoteMode::Cached, back + 401 * SEC, &fake).unwrap();
    assert_eq!(states(&cached), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Failed)]));
    assert_eq!(cached[0].status.fetched_at_ms, Some(back + 400 * SEC));
    assert_eq!(cached[0].usage.as_ref().unwrap().rows[0].model, "claude-refreshed");
    assert_eq!(cached[1].status.fetched_at_ms, Some(back + 400 * SEC));

    // 失敗が 60 秒より古くなれば fetch が読み直して入る(数字はまだ 5 分より新しいので読まない)。
    fake.answer("beta", Ok(good_output("claude-retried")));
    let retried = read(&cache, &configured, &all, p, RemoteMode::Fetch, back + 461 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["beta"]));
    assert_eq!(states(&retried), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(retried[1].status.fetched_at_ms, Some(back + 461 * SEC));
    assert_eq!(retried[1].usage.as_ref().unwrap().rows[0].model, "claude-retried");
}

/// 20. 取った時刻が今より未来の項目(時計が戻った。始まりは同じ)は古い扱い: fetch が読む(5 分・60 秒の新しさに関係なく)。
///     数字も失敗も同じ。読んだ結果が入り、その後は今まで通り新しい(fetch は読まない)。取った時刻が今と同じなら新しい(読まない)。
#[test]
fn ac104_14_7_fetch_runs_for_an_item_fetched_in_the_future() {
    let p = UsagePeriod::Days7;
    let ahead = tokyo_noon();
    let back = ahead - 120 * SEC;
    assert_eq!(RemoteUsageSpec::for_period(p, back, TOKYO), RemoteUsageSpec::for_period(p, ahead, TOKYO), "the same start of the period");
    let cache = Mutex::new(RemoteUsageCache::default());
    let fake = FakeRun::default();
    fake.answer("beta", Err(RemoteFailure::AuthFailed));
    let configured = hosts(&["alpha", "beta"]);
    let all = EnvironmentFilter::All;

    let first = read(&cache, &configured, &all, p, RemoteMode::Fetch, ahead, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]));
    assert_eq!(states(&first), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Failed)]));
    read(&cache, &configured, &all, p, RemoteMode::Fetch, ahead, &fake).unwrap();
    assert!(fake.take().is_empty(), "fetched at the same time as now: fresh, fetch does not run");

    // 時計が 2 分戻る(同じ始まり)。数字(ahead に取った)も失敗(ahead に取った)も未来の取得なので、fetch は両方を読む。
    fake.answer("alpha", Ok(good_output("claude-back")));
    fake.answer("beta", Ok(good_output("claude-back")));
    let fetched = read(&cache, &configured, &all, p, RemoteMode::Fetch, back, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["alpha", "beta"]), "an item fetched later than now is stale: fetch runs (the numbers and the failure)");
    assert_eq!(states(&fetched), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(fetched[0].status.fetched_at_ms, Some(back));
    assert_eq!(fetched[0].usage.as_ref().unwrap().rows[0].model, "claude-back");
    assert_eq!(fetched[1].status.fetched_at_ms, Some(back));

    let again = read(&cache, &configured, &all, p, RemoteMode::Fetch, back + 10 * SEC, &fake).unwrap();
    assert!(fake.take().is_empty(), "read after the clock went back and 10 s old: fresh again");
    assert_eq!(states(&again), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));

    // 失敗だけが未来の取得: beta だけ back + 30 秒に refresh して失敗 → 時計が back + 20 秒に戻って fetch。
    // alpha(back に取った・20 秒前)は新しいので読まない。beta の失敗(back + 30 秒に取った)は未来の取得なので読む。
    fake.answer("beta", Err(RemoteFailure::AuthFailed));
    let only_beta = EnvironmentFilter::Ssh("beta".to_string());
    read(&cache, &configured, &only_beta, p, RemoteMode::Refresh, back + 30 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["beta"]));
    fake.answer("beta", Ok(good_output("claude-back-2")));
    let healed = read(&cache, &configured, &all, p, RemoteMode::Fetch, back + 20 * SEC, &fake).unwrap();
    assert_eq!(fake.take(), hosts(&["beta"]), "a failure fetched later than now is stale: fetch runs for it only");
    assert_eq!(states(&healed), st(&[("alpha", RemoteState::Ok), ("beta", RemoteState::Ok)]));
    assert_eq!(healed[0].status.fetched_at_ms, Some(back));
    assert_eq!(healed[1].status.fetched_at_ms, Some(back + 20 * SEC));
    assert_eq!(healed[1].usage.as_ref().unwrap().rows[0].model, "claude-back-2");
}
